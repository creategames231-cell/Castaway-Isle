// Castaway Isle — local single-player server.
//
// This replaces the Cloudflare Worker + Durable Object "Room" that the hosted
// version runs on, with a plain Node.js process, so the game can run entirely
// on your machine with no cloud dependency. It speaks the exact same wire
// protocol the client already expects:
//   in:  {type:"join", playerId} | {type:"action", action} | {type:"reset"}
//   out: {type:"state", status, seats, you, connected, view, result, meta}
//        {type:"error", error}
// and delegates every game decision to src/logic.js — the same six pure
// functions the hosted version uses. Editing the game means editing
// src/logic.js; this file should rarely need to change.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import * as logic from "./src/logic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = process.env.PORT || 8787;
const DEBUG_ACTIONS = process.env.CASTAWAY_DEBUG === "1"; // allows the {type:"debug"} test action (skip days, set parts, reset the Warden)
const newState = (seats) => ({ ...logic.setup(seats), debugEnabled: DEBUG_ACTIONS });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".json": "application/json",
  ".css": "text/css",
};

/** One in-memory room per name (this whole server is one process, that's fine
 * for local single-player use — there is no persistence across restarts). */
const rooms = new Map(); // roomName -> { status, seats, state, result, conns: Map<ws, playerId> }

function freshGame() {
  return { status: "waiting", seats: [], state: null, result: null, conns: new Map() };
}

function getRoom(name) {
  if (!rooms.has(name)) rooms.set(name, freshGame());
  return rooms.get(name);
}

function broadcast(room) {
  const connected = room.conns.size;
  for (const [ws, playerId] of room.conns) {
    if (ws.readyState !== ws.OPEN) continue;
    ws.send(
      JSON.stringify({
        type: "state",
        status: room.status,
        seats: room.seats,
        you: playerId,
        connected,
        view: room.state ? logic.viewFor(room.state, playerId) : null,
        result: room.result,
        meta: logic.meta,
      })
    );
  }
}

function sendError(ws, error) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "error", error }));
}

function handleMessage(room, ws, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return sendError(ws, "invalid json");
  }
  if (!msg || typeof msg.type !== "string") return sendError(ws, "invalid message");

  if (msg.type === "join") {
    if (typeof msg.playerId !== "string" || !msg.playerId) return sendError(ws, "playerId required");
    room.conns.set(ws, msg.playerId);
    if (!room.seats.includes(msg.playerId)) {
      if (room.seats.length < logic.meta.maxPlayers) {
        room.seats.push(msg.playerId);
      } else if (logic.meta.maxPlayers === 1) {
        // Single-player game: the newest tab/browser takes over the seat (the old one becomes a spectator),
        // so a stale tab or another browser can never lock you out of your own game.
        room.seats[0] = msg.playerId;
        if (room.state) room.state = { ...room.state, playerId: msg.playerId };
      }
    }
    if (room.status === "waiting" && room.seats.length >= logic.meta.minPlayers) {
      room.state = newState(room.seats);
      room.status = "playing";
    }
    return broadcast(room);
  }

  const playerId = room.conns.get(ws);
  if (!playerId) return sendError(ws, "join first");

  if (msg.type === "action") {
    if (room.status !== "playing") return sendError(ws, "game is not in progress");
    if (!room.seats.includes(playerId)) return sendError(ws, "spectators cannot act");
    let verdict;
    try {
      verdict = logic.validateAction(room.state, playerId, msg.action);
    } catch (err) {
      console.error("validateAction threw:", err);
      return sendError(ws, "server error");
    }
    if (!verdict.ok) return sendError(ws, verdict.error || "invalid action");
    try {
      room.state = logic.applyAction(room.state, playerId, msg.action);
    } catch (err) {
      console.error("applyAction threw:", err);
      return sendError(ws, "server error");
    }
    const end = logic.isGameOver(room.state);
    if (end.over) {
      room.status = "over";
      room.result = end;
    }
    return broadcast(room);
  }

  if (msg.type === "reset") {
    if (!room.seats.includes(playerId)) return sendError(ws, "spectators cannot reset");
    const enough = room.seats.length >= logic.meta.minPlayers;
    room.state = enough ? newState(room.seats) : null;
    room.status = enough ? "playing" : "waiting";
    room.result = null;
    return broadcast(room);
  }

  return sendError(ws, "unknown message type");
}

// ── static file server ──────────────────────────────────────────────────
const server = http.createServer((req, res) => {
  let reqPath = decodeURIComponent(req.url.split("?")[0]);
  if (reqPath === "/") reqPath = "/index.html";
  const filePath = path.join(PUBLIC_DIR, reqPath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("forbidden");
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("not found: " + reqPath);
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  });
});

// ── websocket server, routed like the hosted Worker: /ws/<room> ─────────
const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://localhost");
  const match = url.pathname.match(/^\/ws\/(.+)$/);
  if (!match) {
    socket.destroy();
    return;
  }
  const roomName = decodeURIComponent(match[1]);
  wss.handleUpgrade(req, socket, head, (ws) => {
    const room = getRoom(roomName);
    ws.on("message", (raw) => {
      const text = raw.toString();
      if (text === "__ping") return ws.send("__pong");
      handleMessage(room, ws, text);
    });
    ws.on("close", () => {
      room.conns.delete(ws);
      broadcast(room);
    });
  });
});

server.listen(PORT, () => {
  console.log("");
  console.log("  Castaway Isle — running locally");
  console.log("  Open: http://localhost:" + PORT);
  console.log("");
  if (!fs.existsSync(path.join(PUBLIC_DIR, "models", "castaway.glb"))) {
    console.log("  ⚠  3D model files are missing from public/models/.");
    console.log("     Run the fetch-models script in the README first.");
    console.log("");
  }
});
