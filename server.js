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
import os from "node:os";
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
  ".mp3": "audio/mpeg",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".json": "application/json",
  ".css": "text/css",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
};

/** One in-memory room per name (this whole server is one process, that's fine
 * for local single-player use — there is no persistence across restarts). */
const rooms = new Map(); // roomName -> { status, seats, state, result, conns: Map<ws, playerId> }

// Every browser plays in its own room, so a public server collects many of them: rooms nobody is connected to are dropped after a while
// (a run that was left for ROOM_IDLE_MS cannot be continued), and the number of rooms is capped.
const ROOM_IDLE_MS = 6 * 60 * 60 * 1000;
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 2000;

function freshGame() {
  return { status: "waiting", seats: [], state: null, result: null, conns: new Map(), lastActive: Date.now() };
}

function getRoom(name) {
  if (!rooms.has(name)) rooms.set(name, freshGame());
  return rooms.get(name);
}

// ── persistence: a run survives a server restart ──────────────────────────────────────────────────────────
// Every room that holds a game is written to DATA_DIR/rooms.json (a few seconds after a change, and on shutdown). On start it is read
// back, so a browser that reconnects with the same playerId finds its run (day, parts, items, seed, layout) exactly where it was.
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "rooms.json");
let saveTimer = null, saveDirty = false;
function snapshotRooms() {
  const out = {};
  for (const [name, r] of rooms) {
    if (!r.state) continue;
    out[name] = { status: r.status, seats: r.seats, state: r.state, result: r.result, lastActive: r.lastActive };
  }
  return JSON.stringify({ version: 1, savedAt: Date.now(), rooms: out });
}
function saveRoomsNow() {
  saveDirty = false;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + ".tmp";
    fs.writeFileSync(tmp, snapshotRooms());
    fs.renameSync(tmp, DATA_FILE); // never leave a half-written file behind
  } catch (err) {
    console.error("could not save the rooms:", err.message);
  }
}
function scheduleSave() {
  saveDirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; if (saveDirty) saveRoomsNow(); }, 3000);
  saveTimer.unref();
}
function loadRooms() {
  let n = 0;
  try {
    const data = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    const now = Date.now();
    for (const [name, r] of Object.entries(data.rooms || {})) {
      if (!r || !r.state || typeof name !== "string" || now - (r.lastActive || 0) > ROOM_IDLE_MS) continue;
      rooms.set(name, { status: r.status || "playing", seats: Array.isArray(r.seats) ? r.seats : [], state: { ...logic.rerollParts(r.state), debugEnabled: DEBUG_ACTIONS }, result: r.result || null, conns: new Map(), lastActive: r.lastActive || now });
      n++;
    }
  } catch (err) {
    if (err.code !== "ENOENT") console.error("could not read the saved rooms:", err.message);
  }
  return n;
}
function shutdown() { saveRoomsNow(); process.exit(0); }
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function broadcast(room) {
  room.lastActive = Date.now();
  scheduleSave();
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
        chars: room.chars || {}, // which castaway each player chose (the lobby shows it)
        onlineIds: [...new Set(room.conns.values())], // who is connected right now
        view: room.state ? logic.viewFor(room.state, playerId) : null,
        result: room.result,
        meta: logic.meta,
      })
    );
  }
}

// ── two-player co-op ──────────────────────────────────────────────────────
// Both players act on ONE shared run (src/logic.js has a single survivor, so health / food / water / backpack are shared for now). Two things need care:
//  * the clock: every client sends a "tick" with the time that passed, and the server adds it to the day clock, so two ticking players would make the day run twice as fast.
//    Only the clock owner's ticks are used: the first seated player who is connected (if they leave, the other one takes over).
//  * where the other player is: clients send {type:"pos"} about 10 times a second; the server does not keep it, it only passes it on to the other players of the room.
function clockOwner(room) {
  const online = new Set(room.conns.values());
  return room.seats.find((id) => online.has(id)) || room.seats[0];
}
function relayToOthers(room, from, payload) {
  const text = JSON.stringify(payload);
  for (const [other, id] of room.conns) if (other !== from && other.readyState === other.OPEN && id !== payload.id) other.send(text);
}
const POS_FIELDS = ["x", "y", "z", "yaw", "sp"];
function handlePos(room, ws, playerId, msg) {
  if (!room.seats.includes(playerId)) return; // spectators are not in the game
  const now = Date.now();
  if (ws.lastPosAt && now - ws.lastPosAt < 40) return; // at most ~25 a second per connection
  ws.lastPosAt = now;
  for (const k of POS_FIELDS) if (typeof msg[k] !== "number" || !Number.isFinite(msg[k])) return;
  if (Math.abs(msg.x) > 5000 || Math.abs(msg.z) > 5000) return;
  relayToOthers(room, ws, {
    type: "peer", id: playerId, x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, sp: msg.sp,
    a: msg.a === 1 || msg.a === 2 ? msg.a : 0, // 0 idle, 1 walk, 2 run
    ch: msg.ch === "castaway2" ? "castaway2" : "castaway", c: typeof msg.c === "string" ? msg.c.slice(0, 12) : "",
  });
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
    if (msg.ch === "castaway" || msg.ch === "castaway2") (room.chars || (room.chars = {}))[msg.playerId] = msg.ch;
    if (!room.seats.includes(msg.playerId)) {
      if (room.seats.length < logic.meta.maxPlayers) {
        room.seats.push(msg.playerId);
      } else {
        // Every seat is taken: a seat whose player is not connected any more (a stale tab, another browser, a friend who left) is handed to the newest player, so nobody can be locked out
        // of the game. (With one seat this is the old "the newest tab takes over" rule.) When every seated player is online, the newcomer watches.
        const online = new Set(room.conns.values()), free = room.seats.findIndex((id) => !online.has(id));
        if (free !== -1 || logic.meta.maxPlayers === 1) {
          const at = free !== -1 ? free : 0;
          room.seats[at] = msg.playerId;
          if (at === 0 && room.state) room.state = { ...room.state, playerId: msg.playerId };
        }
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

  if (msg.type === "pos") return handlePos(room, ws, playerId, msg);

  if (msg.type === "action") {
    if (room.status !== "playing") return sendError(ws, "game is not in progress");
    if (!room.seats.includes(playerId)) return sendError(ws, "spectators cannot act");
    if (msg.action && msg.action.type === "tick" && room.seats.length > 1 && playerId !== clockOwner(room)) return; // the other player's ticks would double the clock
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
  if (reqPath === "/api/lan") { // the addresses of this computer on its network: a friend on the same Wi-Fi opens http://<address>:<port> (localhost only works on this computer)
    const addrs = [];
    for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === "IPv4" && !a.internal) addrs.push(a.address);
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ port: Number(PORT), addrs }));
  }
  if (reqPath === "/favicon.ico") { res.writeHead(204); return res.end(); } // no icon file: answer quietly instead of a 404 in the console
  // The local asset previewer reads the GLB files from the project's ZOMBIES folder.
  // Keep this alias limited to direct .glb children of that folder.
  if (reqPath.startsWith("/zombie-files/")) {
    const name = path.basename(reqPath.slice("/zombie-files/".length));
    if (!name.toLowerCase().endsWith(".glb")) { res.writeHead(404); return res.end("not found"); }
    const filePath = path.join(__dirname, "ZOMBIES", name);
    fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("not found"); }
      res.writeHead(200, { "Content-Type": MIME[".glb"] });
      res.end(data);
    });
    return;
  }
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
  if (roomName.length > 80 || (!rooms.has(roomName) && rooms.size >= MAX_ROOMS)) { // too long a name, or the server is full
    socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const room = getRoom(roomName);
    ws.on("message", (raw) => {
      const text = raw.toString();
      if (text === "__ping") return ws.send("__pong");
      handleMessage(room, ws, text);
    });
    ws.on("close", () => {
      const id = room.conns.get(ws);
      room.conns.delete(ws);
      if (id && !new Set(room.conns.values()).has(id)) for (const other of room.conns.keys()) if (other.readyState === other.OPEN) other.send(JSON.stringify({ type: "peer_left", id })); // (not when the same player still has another tab open)
      broadcast(room);
    });
  });
});

setInterval(() => { // forget rooms nobody is connected to any more
  const now = Date.now();
  for (const [name, r] of rooms) if (r.conns.size === 0 && now - r.lastActive > ROOM_IDLE_MS) { rooms.delete(name); scheduleSave(); }
}, 10 * 60 * 1000).unref();

const restored = loadRooms();
server.on("error", (err) => { // the usual cause: a previous run of the game is still open in another terminal
  if (err.code === "EADDRINUSE") { console.error("\n  Port " + PORT + " is already in use: the game is probably already running.\n  Open http://localhost:" + PORT + " or close the other terminal (Ctrl+C) and try again.\n"); process.exit(1); }
  throw err;
});
server.listen(PORT, () => {
  console.log("");
  console.log("  Castaway Isle — running locally");
  if (restored) console.log("  Restored " + restored + " saved game" + (restored === 1 ? "" : "s") + " from " + DATA_FILE);
  console.log("  Open: http://localhost:" + PORT);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === "IPv4" && !a.internal) console.log("  A friend on the same Wi-Fi opens: http://" + a.address + ":" + PORT);
  console.log("");
  if (!fs.existsSync(path.join(PUBLIC_DIR, "models", "castaway.glb"))) {
    console.log("  ⚠  3D model files are missing from public/models/.");
    console.log("     Run the fetch-models script in the README first.");
    console.log("");
  }
});
