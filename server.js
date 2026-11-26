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
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import * as logic from "./src/logic.js";
import { isDifficulty, DEFAULT_DIFFICULTY } from "./public/js/core/difficulty.js";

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

// ── robustness: nothing a client does may take the server down ────────────────────────────────────────────────────────────────────────
const MAX_MSG_BYTES = 16 * 1024;      // a client message is a few hundred bytes; ws drops anything bigger before it is even parsed
const FAST = process.env.CASTAWAY_TEST_FAST === "1"; // tests only: short timers
const SEAT_GRACE_MS = FAST ? 2000 : 60 * 1000;      // a player who disconnects keeps their seat this long (a refresh, a Wi-Fi blip, a laptop waking up)
const EMPTY_ROOM_MS = FAST ? 2000 : 10 * 60 * 1000; // a room nobody is in, and that never started a game, is forgotten after this
const HEARTBEAT_MS = FAST ? 700 : 20 * 1000;       // every open socket is pinged; one that misses two rounds is dead (a closed laptop) and is dropped
const LIMITS = { pos: [15, 20], act: [20, 30], any: [60, 90], join: [3, 6], evt: [40, 80] }; // per socket: [messages per second, burst]
const logErr = (what, err) => console.error("[" + new Date().toISOString() + "] " + what + ":", err && err.stack ? err.stack.split("\n").slice(0, 4).join("\n") : err);
function safeSend(ws, text) { // a closed or broken socket must never throw into the game code
  try { if (ws.readyState === 1) ws.send(text); } catch (err) { logErr("send failed", err); try { ws.terminate(); } catch { /* gone */ } }
}
function allow(ws, kind) { // a token bucket per socket and kind; a socket that keeps hammering is dropped
  const lim = ws.rl || (ws.rl = { b: {}, strikes: 0, strikeAt: 0 }), [rate, burst] = LIMITS[kind], now = Date.now();
  const bk = lim.b[kind] || (lim.b[kind] = { t: burst, at: now });
  bk.t = Math.min(burst, bk.t + (now - bk.at) / 1000 * rate); bk.at = now;
  if (bk.t >= 1) { bk.t -= 1; return true; }
  if (now - lim.strikeAt > 10000) { lim.strikeAt = now; lim.strikes = 0; }
  if (++lim.strikes === 300) { logErr("rate limit", "dropping a connection that sends too many '" + kind + "' messages"); try { ws.close(1008, "too many messages"); } catch { /* gone */ } }
  return false;
}
let crashCount = 0, crashAt = 0;
process.on("uncaughtException", (err) => { // log it and keep serving (a run of many in a minute means something is badly wrong: save and stop)
  logErr("uncaughtException", err);
  if (Date.now() - crashAt > 60000) { crashAt = Date.now(); crashCount = 0; }
  if (++crashCount > 30) { saveRoomsNow(); process.exit(1); }
});
process.on("unhandledRejection", (err) => logErr("unhandledRejection", err));

function freshGame() {
  return { status: "waiting", seats: [], state: null, extra: {}, tokens: {}, result: null, conns: new Map(), lastActive: Date.now() };
}

function getRoom(name) {
  if (!rooms.has(name)) rooms.set(name, freshGame());
  return rooms.get(name);
}

// ── stats (optional): who plays, from where, single or co-op. Rows go to Supabase (table game_events) and /stats?key=... shows them. ──
// Needs SUPABASE_URL, SUPABASE_SERVICE_KEY and STATS_KEY (set them in the host's environment, never in the code); without them nothing is stored and /stats stays closed.
// Stored: event, anonymous player id (a hash), the typed name, country, co-op room code, difficulty, time. Never the IP: it is used for the country lookup and thrown away.
// Supabase being down or slow never touches the game: every write is fire-and-forget and its errors are ignored.
const SB_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, ""), SB_KEY = (process.env.SUPABASE_SERVICE_KEY || "").trim(), STATS_KEY = (process.env.STATS_KEY || "").trim(); // (trimmed: a space pasted with the value must not break it)
let geoLookup = null;
try { const m = await import("geoip-lite"); geoLookup = (m.default || m).lookup; } catch { /* not installed: no country */ }
const isCoop = (roomName) => !/^g-/.test(roomName) && roomName !== "main"; // a browser's own room is g-xxxx; a co-op room is its code (?room=K7Q2M)
const anonId = (id) => crypto.createHash("sha256").update((process.env.STATS_SALT || "castaway") + "|" + id).digest("hex").slice(0, 12);
function countryOf(req) { try { const ip = (String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || (req.socket && req.socket.remoteAddress) || "").replace(/^::ffff:/, ""); const g = geoLookup && geoLookup(ip); return g && g.country ? g.country : null; } catch { return null; } }
function sbFetch(pathAndQuery, init) { return fetch(SB_URL + "/rest/v1/" + pathAndQuery, { ...init, headers: { apikey: SB_KEY, ...(SB_KEY.startsWith("eyJ") ? { Authorization: "Bearer " + SB_KEY } : {}), "Content-Type": "application/json", ...((init && init.headers) || {}) }, signal: AbortSignal.timeout(5000) }); }
function logEvent(event, room, ws, playerId, extra) { // event: join | session_start | close | room_created
  if (!SB_URL || !SB_KEY || !room || !room.name) return;
  try {
    const coop = isCoop(room.name), name = (playerId && room.names && room.names[playerId]) || "Guest";
    sbFetch("game_events", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ event, mode: coop ? "coop" : "single", room: coop ? room.name.slice(0, 12) : null, player: playerId ? anonId(playerId) : null, name, country: (ws && ws.country) || null, difficulty: room.difficulty || (room.state && room.state.difficulty) || null, players: room.seats ? room.seats.length : null, ...extra }) }).catch(() => { });
  } catch { /* never break the game */ }
}
function liveStats() { // straight from the rooms in memory: who is connected right now
  const now = Date.now(), rms = [], single = [];
  for (const [name, r] of rooms) {
    if (!r.conns.size) continue;
    const online = new Set(r.conns.values()), who = r.seats.filter((id) => online.has(id)); if (!who.length) continue;
    const mins = Math.max(0, Math.round((now - (r.startedAt || r.lastActive || now)) / 60000)), nm = (id) => (r.names && r.names[id]) || "Guest", dif = (r.state && r.state.difficulty) || r.difficulty || null;
    if (isCoop(name)) rms.push({ code: name.slice(0, 12), difficulty: dif, mins, lobby: !(r.state && r.state.levelLocked), players: who.map((id) => ({ name: nm(id), host: id === r.seats[0] })) });
    else single.push({ name: nm(who[0]), difficulty: dif, mins });
  }
  return { rooms: rms, single };
}
let histCache = { at: 0, data: null };
async function statsData() {
  const live = liveStats();
  if (!SB_URL || !SB_KEY) return { live, history: null };
  if (histCache.data && Date.now() - histCache.at < 8000) return { live, history: histCache.data };
  try {
    const get = async (v) => { const r = await sbFetch(v); if (!r.ok) throw new Error("supabase " + r.status); return r.json(); };
    const [t, d, m, c, rm] = await Promise.all(["stats_totals", "stats_daily", "stats_modes", "stats_countries", "stats_rooms"].map(get));
    histCache = { at: Date.now(), data: { totals: t[0] || {}, daily: d, modes: m, countries: c, rooms: rm } };
    return { live, history: histCache.data };
  } catch (err) { logErr("stats history", err.message || err); return { live, history: null }; }
}
const sha = (x) => crypto.createHash("sha256").update(String(x)).digest();
const statsKeyOk = (given) => !!STATS_KEY && crypto.timingSafeEqual(sha(given), sha(STATS_KEY));
const STATS_PAGE = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>Castaway Stats</title>
<style>
:root{--bg:#0c1714;--panel:#13241f;--panel2:#182d27;--line:#244036;--fg:#e6f0ea;--muted:#8fa89d;--sand:#e8c987;--sea:#4fc3b0;--ember:#e8845a;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;padding:28px 16px 48px}
.wrap{max-width:1040px;margin:0 auto;display:flex;flex-direction:column;gap:20px}
header{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;justify-content:space-between}
h1{font-size:28px;margin:0;letter-spacing:-.01em}h1 span{color:var(--sand)}
.sub{color:var(--muted);margin:2px 0 0}
.badge{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ember);border:1px solid var(--ember);padding:4px 10px;border-radius:99px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.kpi,.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:16px;min-width:0}
.kpi .l{color:var(--muted);font-size:12px;letter-spacing:.06em;text-transform:uppercase}
.kpi .v{font-size:34px;font-weight:600;font-variant-numeric:tabular-nums;margin-top:4px}
.kpi .d{color:var(--sea);font-size:12px}
.row{display:grid;grid-template-columns:2fr 1fr;gap:12px}
@media(max-width:760px){.row,.live-grid{grid-template-columns:1fr}}
.card h2{font-size:15px;margin:0 0 12px;font-weight:600}
svg{width:100%;height:auto;display:block}
.split{display:flex;height:14px;border-radius:7px;overflow:hidden;margin:8px 0 12px;background:var(--panel2)}
.split i{display:block}
.leg{display:flex;justify-content:space-between;font-variant-numeric:tabular-nums}
.leg b{font-size:20px;display:block}.leg small{color:var(--muted)}
.c{display:grid;grid-template-columns:90px 1fr 44px;gap:8px;align-items:center;margin:7px 0;font-variant-numeric:tabular-nums}
.c .bar{height:8px;background:var(--panel2);border-radius:4px;overflow:hidden}
.c .bar i{display:block;height:100%;background:var(--sea)}
.c span:last-child{text-align:right;color:var(--muted)}
.tw{overflow-x:auto}
table{width:100%;border-collapse:collapse;min-width:560px}
th{text-align:left;color:var(--muted);font-weight:500;font-size:12px;letter-spacing:.06em;text-transform:uppercase;padding:8px 10px;border-bottom:1px solid var(--line)}
td{padding:10px;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}
tr:last-child td{border-bottom:0}
.code{font-family:ui-monospace,Consolas,monospace;color:var(--sand);letter-spacing:.08em}
.pill{font-size:11px;padding:2px 9px;border-radius:99px;border:1px solid}
.live{color:var(--sea);border-color:var(--sea)}.done{color:var(--muted);border-color:var(--line)}
.m{color:var(--sea)}.s{color:var(--sand)}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--sea);margin-right:8px;box-shadow:0 0 0 4px rgba(79,195,176,.2)}
.hint{color:var(--muted);font-weight:400;font-size:12px;margin-left:8px}
.live-grid{display:grid;grid-template-columns:3fr 2fr;gap:20px}
.lh{color:var(--muted);font-size:12px;letter-spacing:.06em;text-transform:uppercase;margin-bottom:8px}.lh b{color:var(--fg);font-size:14px;margin-left:6px}
.room{background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:8px}
.room .top{display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:6px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{font-size:12px;padding:3px 10px;border-radius:99px;background:var(--bg);border:1px solid var(--line)}
.chip.host{border-color:var(--sand);color:var(--sand)}
.sp{display:flex;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid var(--line)}
.sp:last-child{border-bottom:0}.sp span:last-child{color:var(--muted);white-space:nowrap}
.muted{color:var(--muted)}
</style></head><body>
<div class="wrap">
  <header><div><h1>Castaway <span>Stats</span></h1><p class="sub">Secret admin page. Only opens with your key.</p></div><span class="badge" id="state">loading...</span></header>
  <section class="kpis" id="kpis"></section>
  <section class="card">
    <h2><span class="dot"></span>Abhi live <small class="hint">auto-refresh har 10 second</small></h2>
    <div class="live-grid">
      <div><div class="lh">Multiplayer rooms <b id="nrooms"></b></div><div id="liverooms"></div></div>
      <div><div class="lh">Single player <b id="nsingle"></b></div><div id="livesingle"></div></div>
    </div>
  </section>
  <section class="row">
    <div class="card"><h2>Sessions per day, last 14 days</h2><div id="chart"></div></div>
    <div class="card">
      <h2>Single player vs multiplayer</h2>
      <div class="split" id="split"></div>
      <div class="leg" id="leg"></div>
      <h2 style="margin-top:22px">Players by country</h2>
      <div id="countries"></div>
    </div>
  </section>
  <section class="card">
    <h2>Latest rooms</h2>
    <div class="tw"><table>
      <thead><tr><th>Room code</th><th>Created by</th><th>Difficulty</th><th>Players</th><th>Country</th><th>Status</th><th>Created</th></tr></thead>
      <tbody id="rooms"></tbody>
    </table></div>
  </section>
</div>
<script>
var KEY = new URLSearchParams(location.search).get("key") || "";
var $ = function (id) { return document.getElementById(id); };
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function num(n) { return Number(n || 0).toLocaleString(); }
function ago(t) { var m = Math.max(0, Math.round((Date.now() - new Date(t).getTime()) / 60000)); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " hr ago" : Math.round(m / 1440) + " d ago"; }
var DN = null; try { DN = new Intl.DisplayNames(["en"], { type: "region" }); } catch (e) { }
function cname(c) { try { return DN ? DN.of(c) : c; } catch (e) { return c; } }
function diff(d) { return d ? String(d).charAt(0).toUpperCase() + String(d).slice(1) : "-"; }

function render(d) {
  var live = d.live || { rooms: [], single: [] }, h = d.history, t = (h && h.totals) || {};
  var nOnline = live.single.length + live.rooms.reduce(function (a, r) { return a + r.players.length; }, 0);
  $("state").textContent = h ? "Live data" : "History unavailable";
  var k = [["Players so far", h ? num(t.players) : "-", h ? "+" + num(t.players_week) + " this week" : ""], ["Sessions", h ? num(t.sessions) : "-", h ? "+" + num(t.sessions_week) + " this week" : ""], ["Room codes created", h ? num(t.rooms) : "-", h ? "+" + num(t.rooms_week) + " this week" : ""], ["Online now", num(nOnline), live.rooms.length + " co-op rooms, " + live.single.length + " single"]];
  $("kpis").innerHTML = k.map(function (x) { return '<div class="kpi"><div class="l">' + x[0] + '</div><div class="v">' + x[1] + '</div><div class="d">' + esc(x[2]) + '</div></div>'; }).join("");

  $("nrooms").textContent = live.rooms.length + " rooms, " + live.rooms.reduce(function (a, r) { return a + r.players.length; }, 0) + " players";
  $("liverooms").innerHTML = live.rooms.length ? live.rooms.map(function (r) {
    return '<div class="room"><div class="top"><span><span class="code">' + esc(r.code) + '</span> <small class="muted">' + esc(diff(r.difficulty)) + (r.lobby ? ", lobby" : "") + '</small></span><small class="muted">' + r.players.length + '/2 players, ' + r.mins + ' min</small></div><div class="chips">' +
      r.players.map(function (p) { return '<span class="chip' + (p.host ? " host" : "") + '">' + esc(p.name) + (p.host ? " (host)" : "") + '</span>'; }).join("") + '</div></div>';
  }).join("") : '<div class="muted">Koi room nahi</div>';
  $("nsingle").textContent = live.single.length + " players";
  $("livesingle").innerHTML = live.single.length ? live.single.map(function (p) { return '<div class="sp"><span>' + esc(p.name) + ' <small class="muted">' + esc(diff(p.difficulty)) + '</small></span><span>' + p.mins + ' min</span></div>'; }).join("") : '<div class="muted">Koi nahi</div>';

  if (!h) { $("chart").innerHTML = '<div class="muted">Supabase se history nahi aa rahi.</div>'; return; }
  var days = h.daily || [], W = 640, H = 220, pl = 34, pb = 26, max = Math.max(4, Math.max.apply(null, days.map(function (x) { return x.sessions; }))), bw = (W - pl) / Math.max(1, days.length), s = "";
  [0, 1, 2, 3, 4].forEach(function (i) { var v = Math.round(max * i / 4), y = H - pb - (v / max) * (H - pb - 8); s += '<line x1="' + pl + '" x2="' + W + '" y1="' + y + '" y2="' + y + '" stroke="#244036"/><text x="' + (pl - 6) + '" y="' + (y + 4) + '" text-anchor="end" font-size="11" fill="#8fa89d">' + v + '</text>'; });
  days.forEach(function (x, i) { var hh = (x.sessions / max) * (H - pb - 8), px = pl + i * bw + bw * .18, y = H - pb - hh, dt = new Date(x.day + "T00:00:00Z");
    s += '<rect x="' + px + '" y="' + y + '" width="' + (bw * .64) + '" height="' + hh + '" rx="3" fill="' + (i === days.length - 1 ? "#e8c987" : "#4fc3b0") + '"/>';
    if (i % 3 === 0 || i === days.length - 1) s += '<text x="' + (px + bw * .32) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="11" fill="#8fa89d">' + dt.getUTCDate() + " " + dt.toLocaleString("en", { month: "short", timeZone: "UTC" }) + '</text>'; });
  $("chart").innerHTML = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Sessions per day">' + s + '</svg>';

  var ms = { single: 0, coop: 0 }; (h.modes || []).forEach(function (m) { ms[m.mode] = Number(m.sessions); });
  var tot = ms.single + ms.coop || 1, ps = Math.round(ms.single / tot * 100);
  $("split").innerHTML = '<i style="width:' + ps + '%;background:var(--sand)"></i><i style="width:' + (100 - ps) + '%;background:var(--sea)"></i>';
  $("leg").innerHTML = '<div><b class="s">' + num(ms.single) + '</b><small>Single player (' + ps + '%)</small></div><div style="text-align:right"><b class="m">' + num(ms.coop) + '</b><small>Multiplayer (' + (100 - ps) + '%)</small></div>';
  var cs = h.countries || [], cmax = Math.max(1, cs.length ? Number(cs[0].players) : 1);
  $("countries").innerHTML = cs.length ? cs.map(function (c) { return '<div class="c"><span>' + esc(cname(c.country)) + '</span><div class="bar"><i style="width:' + (c.players / cmax * 100) + '%"></i></div><span>' + num(c.players) + '</span></div>'; }).join("") : '<div class="muted">Abhi data nahi</div>';

  var liveCodes = {}; live.rooms.forEach(function (r) { liveCodes[r.code] = r; });
  $("rooms").innerHTML = (h.rooms || []).length ? h.rooms.map(function (r) { var lv = liveCodes[r.room];
    return '<tr><td class="code">' + esc(r.room) + '</td><td>' + esc(r.created_by || "Guest") + '</td><td class="m">' + esc(diff(lv ? lv.difficulty : r.difficulty)) + '</td><td>' + (lv ? lv.players.length : (r.players || "-")) + '/2</td><td>' + esc(r.country ? cname(r.country) : "-") + '</td><td><span class="pill ' + (lv ? "live" : "done") + '">' + (lv ? "Playing" : "Ended") + '</span></td><td>' + ago(r.created_at) + '</td></tr>'; }).join("") : '<tr><td colspan="7" class="muted">Abhi koi room nahi</td></tr>';
}
function load() { fetch("/stats/data?key=" + encodeURIComponent(KEY), { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(render).catch(function () { $("state").textContent = "Connection problem"; }); }
load(); setInterval(load, 10000);
</script></body></html>
`;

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
    out[name] = { status: r.status, seats: r.seats, state: r.state, extra: r.extra || {}, corpses: r.corpses || {}, tokens: r.tokens || {}, result: r.result, lastActive: r.lastActive };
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
      for (const e of Object.values(r.extra && typeof r.extra === "object" ? r.extra : {})) if (e && typeof e === "object") e.reloading = null; // (a reload that was running when the server stopped is simply over: press Q again)
      rooms.set(name, { status: r.status || "playing", seats: Array.isArray(r.seats) ? r.seats : [], state: { ...logic.rerollParts(r.state), reloading: null, debugEnabled: DEBUG_ACTIONS }, extra: r.extra && typeof r.extra === "object" ? r.extra : {}, corpses: r.corpses && typeof r.corpses === "object" ? r.corpses : {}, tokens: r.tokens && typeof r.tokens === "object" ? r.tokens : {}, result: r.result || null, conns: new Map(), lastActive: r.lastActive || now });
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
  const connected = room.conns.size, onlineIds = [...new Set(room.conns.values())];
  for (const [ws, playerId] of room.conns) {
    if (ws.readyState !== ws.OPEN) continue;
    try {
      safeSend(ws, JSON.stringify({
        type: "state",
        status: room.status,
        seats: room.seats,
        you: playerId,
        connected,
        chars: room.chars || {}, // which castaway each player chose (the lobby shows it)
        names: room.names || {}, // the names the players typed in (the lobby, the tag over the other player, the map)
        onlineIds, // who is connected right now
        ready: room.ready || {}, // who pressed Ready in the lobby (the host's Start waits for the friend)
        view: room.state ? logic.viewFor(stateFor(room, playerId), playerId) : null, // (this player's body and pack inside the shared world)
        partner: partnerOf(room, playerId), // the other player's health and needs
        corpses: corpsesOut(room), carry: carryOut(room), ground: groundOut(room),
        difficulty: difficultyOut(room), // Easy / Medium / Hard: what the host picked (the joiners' lobby shows it, read-only), and what the run uses once it has started // a fallen player lies where they fell (or is carried): the same on both screens
        result: room.result,
        meta: logic.meta,
      }));
    } catch (err) { logErr("broadcast to one player failed", err); }
  }
}

// ── two-player co-op ──────────────────────────────────────────────────────
// Both players act on ONE shared run (src/logic.js has a single survivor, so health / food / water / backpack are shared for now). Two things need care:
//  * the clock: every client sends a "tick" with the time that passed, and the server adds it to the day clock, so two ticking players would make the day run twice as fast.
//    Only the clock owner's ticks are used: the first seated player who is connected (if they leave, the other one takes over).
//  * where the other player is: clients send {type:"pos"} about 10 times a second; the server does not keep it, it only passes it on to the other players of the room.
// ── the difficulty (Easy / Medium / Hard, Whispering Forest only) ─────────────────────────────────────────────────────────────────────────────
// The host (the first seat) picks it, before the game starts ({type:"difficulty", value}) or with select_level. Nobody else can change it, a spectator least of all. Once the run has started it
// lives in the run's state (state.difficulty) and cannot change. A game without one (an old save, the Lost Civilization) is Hard, which is the game as it always was.
const difficultyOut = (room) => (room.state && room.state.levelLocked ? room.state.difficulty : room.difficulty) || DEFAULT_DIFFICULTY;
function clockOwner(room) {
  const online = new Set(room.conns.values());
  return room.seats.find((id) => online.has(id) && !isDead(room, id)) || room.seats.find((id) => online.has(id)) || room.seats[0]; // (a fallen player does not tick: the world's clock is the living one's)
}
// ── a fallen player (co-op) ───────────────────────────────────────────────────────────────────────────────────────────────────
// In a two-player run a death does not end the game while the other player is alive and connected: the fallen one is marked `dead` (a personal flag, see PERSONAL_KEYS) and lies where
// they fell (room.corpses). The living player can pick the body up (room.carry = { carrier, body }) and carries on; the game is over when the second player dies too.
const isDead = (room, id) => { const s = room.state && stateFor(room, id); return !!(s && s.dead); };
const CARRY_REACH = 4.5; // metres from the body to pick it up
const nameOfSeat = (room, id) => (room.names && room.names[id]) || "Your friend";
function corpsesOut(room) { const out = {}, now = Date.now(); for (const [id, c] of Object.entries(room.corpses || {})) out[id] = { x: c.x, y: c.y, z: c.z, yaw: c.yaw, c: c.c, ch: c.ch, ago: Math.max(0, now - (c.at || now)) }; return out; }
function carryOut(room) { return room.carry ? { carrier: room.carry.carrier, body: room.carry.body, ago: Math.max(0, Date.now() - room.carry.at) } : null; }
function handleCarry(room, playerId, action) { // pick the fallen teammate up / put them down; → an error text, or null when it worked
  const mem = room.mem && room.mem[playerId], pos = mem && mem.pos, now = Date.now();
  if (room.seats.length < 2 || isDead(room, playerId)) return "cannot carry";
  if (!pos || now - pos.t > 15000) return "position unknown";
  if (action.type === "drop_body") {
    if (!room.carry || room.carry.carrier !== playerId) return "not carrying";
    const c = room.corpses[room.carry.body]; if (c) { c.x = pos.x; c.y = pos.y; c.z = pos.z; c.yaw = pos.yaw || 0; c.c = pos.c || ""; c.at = now; }
    room.carry = null; return null;
  }
  if (room.carry) return "already carrying";
  const body = room.seats.find((id) => id !== playerId && isDead(room, id)), c = body && room.corpses && room.corpses[body];
  if (!c) return "nobody to carry";
  if ((c.c || "") !== (pos.c || "") || Math.hypot(c.x - pos.x, c.z - pos.z) > CARRY_REACH) return "too far";
  room.carry = { carrier: playerId, body, at: now }; return null;
}
// ── sharing between the two players ──────────────────────────────────────────────────────────────────────────────────────────────
// Giving (wood, food, water, medkits, flares, shells, the flare gun / spear / shotgun) and pooling wood for a shelter both need the friend alive, online and standing close (same place, GIVE_REACH m).
const GIVE_REACH = 12;
function nearbyFriend(room, id, now) { // → the other player's id when they are alive, online and close to `id`; else null
  if (room.seats.length < 2 || !room.state || isDead(room, id)) return null;
  const oid = room.seats.find((x) => x !== id); if (!oid || isDead(room, oid) || !new Set(room.conns.values()).has(oid)) return null;
  const a = room.mem && room.mem[id] && room.mem[id].pos, b = room.mem && room.mem[oid] && room.mem[oid].pos;
  if (!a || !b || now - a.t > 15000 || now - b.t > 15000) return null;
  return (a.c || "") === (b.c || "") && Math.hypot(a.x - b.x, a.z - b.z) <= GIVE_REACH ? oid : null;
}
function handleGive(room, playerId, action, now) { // → an error text, or null when it worked
  const oid = nearbyFriend(room, playerId, now); if (!oid) return "your friend is too far away";
  const res = logic.giveItem(stateFor(room, playerId), stateFor(room, oid), action.item, action.qty);
  if (res.error) return res.error;
  commitFor(room, playerId, res.from, false); commitFor(room, oid, res.to, false); return null;
}
// ── things lying on the ground (co-op) ───────────────────────────────────────────────────────────────────────────────────────────
// A player can drop part of their pack where they stand; it lies there (room.ground) until somebody picks it up, and both screens draw it from the same list.
const GROUND_MAX = 40, PICKUP_REACH = 4;
const groundOut = (room) => (room.ground || []).map((g) => ({ id: g.id, item: g.item, qty: g.qty, x: g.x, y: g.y, z: g.z, c: g.c }));
function freshPos(room, id, now) { const p = room.mem && room.mem[id] && room.mem[id].pos; return p && now - p.t <= 15000 ? p : null; }
function actPos(room, id, now, a) { if (room.seats.length > 1) return freshPos(room, id, now); const n = (v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 5000; return a && n(a.x) && n(a.y) && n(a.z) ? { x: a.x, y: a.y, z: a.z, c: typeof a.c === "string" ? a.c.slice(0, 12) : "" } : null; } // one player sends no positions: the action carries it
function handleDrop(room, playerId, action, now) { // → an error text, or null when it worked
  if (!room.state || isDead(room, playerId)) return "cannot drop";
  const pos = actPos(room, playerId, now, action); if (!pos) return "position unknown";
  const ground = room.ground || (room.ground = []); if (ground.length >= GROUND_MAX) return "too many things on the ground";
  const res = logic.takeFromPack(stateFor(room, playerId), action.item, action.qty); if (res.error) return res.error;
  const near = ground.find((g) => g.item === action.item && g.c === (pos.c || "") && Math.hypot(g.x - pos.x, g.z - pos.z) < 1.5 && !logic.SINGLE_ITEMS.includes(g.item));
  if (near) near.qty += res.n; else ground.push({ id: "g" + (room.groundSeq = (room.groundSeq || 0) + 1), item: action.item, qty: res.n, x: pos.x, y: pos.y, z: pos.z, c: pos.c || "" });
  commitFor(room, playerId, { ...res.state, message: "You dropped " + (res.n > 1 ? res.n + " " : "") + logic.ITEM_NAMES[action.item] + "." }, false); return null;
}
function handlePickup(room, playerId, action, now) { // → an error text, or null when it worked
  if (!room.state || isDead(room, playerId)) return "cannot pick up";
  const pos = actPos(room, playerId, now, action); if (!pos) return "position unknown";
  const g = typeof action.id === "string" && (room.ground || []).find((q) => q.id === action.id); if (!g) return "already gone";
  if (g.c !== (pos.c || "") || Math.hypot(g.x - pos.x, g.z - pos.z) > PICKUP_REACH) return "too far";
  const res = logic.addToPack(stateFor(room, playerId), g.item, g.qty); if (res.error) return res.error;
  g.qty -= res.n; if (g.qty <= 0) room.ground = room.ground.filter((q) => q !== g);
  commitFor(room, playerId, { ...res.state, message: "You picked up " + (res.n > 1 ? res.n + " " : "") + logic.ITEM_NAMES[g.item] + (g.qty > 0 ? " (the rest did not fit)." : ".") }, false); return null;
}
// ── two players: each one has their own body and pack ────────────────────────────────────────────────────────────────────────────
// The world (day, weather, shelters, parts found, looted containers, the Warden...) is shared; health, hunger, thirst, stamina, the pack, the gear and the wallet are personal.
// src/logic.js is written for one survivor and is not touched: for the player who acts, the rules run on "the shared world + that player's personal part", and the result is split
// back (see PERSONAL_KEYS in src/logic.js). Seat 0's personal part lives in room.state itself, so a one-player game is exactly what it always was; seats 1.. use room.extra[playerId].
function ensureExtra(room) {
  if (!room.state) return;
  room.extra = room.extra || {};
  room.seats.forEach((id, i) => { if (i > 0 && !room.extra[id]) room.extra[id] = logic.freshPersonal(); }); // a second player starts as a survivor who has just washed ashore
}
function stateFor(room, id) { // the state as ONE survivor sees it
  const i = room.seats.indexOf(id);
  if (!room.state || i <= 0 || !room.extra || !room.extra[id]) return room.state;
  return logic.mergePersonal(room.state, room.extra[id]);
}
function commitFor(room, id, flat, sharedWrites) { // sharedWrites false: only this player's body changes (the other player's tick must not move the world's clock)
  const i = room.seats.indexOf(id);
  if (i <= 0 || !room.extra || !room.extra[id]) { room.state = flat; return; }
  const personal = {}, shared = { ...room.state };
  for (const k of Object.keys(flat)) {
    if (logic.isPersonalKey(k)) personal[k] = flat[k];
    else if (sharedWrites || k === "gameOver" || k === "win") shared[k] = flat[k]; // (a death ends the run for both, whoever's tick it was)
  }
  room.extra[id] = { ...room.extra[id], ...personal }; room.state = shared;
}
function finishReload(room, id) { // RELOAD_MS after a valid reload: move min(max - magazine, reserve) rounds into the magazine and tell everybody
  try {
    if (!room.state || room.status !== "playing") return;
    const flat = stateFor(room, id); if (!flat || !flat.reloading) return;
    commitFor(room, id, logic.applyAction(flat, id, { type: "reload_done" }), false);
    broadcast(room);
  } catch (err) { logErr("finish reload", err); }
}
function shareMessage(room, fromId, text) { // a message about the world (a storm coming) is for everybody, the ones about my own pack are not
  if (!room.state) return;
  for (const id of room.seats) {
    if (id === fromId) continue;
    if (room.seats.indexOf(id) === 0) room.state = { ...room.state, message: text }; else if (room.extra && room.extra[id]) room.extra[id] = { ...room.extra[id], message: text };
  }
}
function partnerOf(room, id) { // what the other player's HUD line needs
  if (!room.state || room.seats.length < 2 || !room.seats.includes(id)) return null;
  const oid = room.seats.find((x) => x !== id), o = oid && stateFor(room, oid); if (!o) return null;
  return { id: oid, dead: !!o.dead, health: Math.round(o.health), hunger: Math.round(o.hunger), thirst: Math.round(o.thirst), stamina: Math.round(o.stamina), wood: o.wood | 0 };
}
function relayToOthers(room, from, payload) {
  const text = JSON.stringify(payload);
  for (const [other, id] of room.conns) if (other !== from && id !== payload.id) safeSend(other, text);
}
// What happens in the shared world and has to look the same to both players (the stones coming down, the zombies and where they are, a hit on a zombie) is passed from one player
// to the other as {type:"evt", k, d}: k = what it is (a few letters), d = its small payload. Like the positions the server does not keep it and does not decide anything with it.
const EVT_KIND = /^[a-z]{1,8}$/;
function handleEvt(room, ws, playerId, msg) {
  if (!room.seats.includes(playerId) || room.seats.length < 2 || room.status !== "playing") return;
  if (!allow(ws, "evt")) return;
  if (typeof msg.k !== "string" || !EVT_KIND.test(msg.k)) return;
  const text = JSON.stringify({ type: "evt", from: playerId, k: msg.k, d: msg.d });
  for (const [other, id] of room.conns) if (other !== ws && id !== playerId && room.seats.includes(id)) safeSend(other, text); // (the players only, not a spectator)
}
const POS_FIELDS = ["x", "y", "z", "yaw", "sp"];
const cleanName = (s) => String(s).normalize("NFC").replace(/[^\p{L}\p{N} _.'-]/gu, "").replace(/\s+/g, " ").slice(0, 16).trim(); // a short, plain name: letters, digits, space and _ . ' -
const smallInt = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : 0);
const MAX_SPEED = 40, POS_SLACK = 20, TP_GAP_MS = 8000; // m/s (the fastest thing in the game is the car, 24), metres of slack, and how often a "teleport" (a start, an escape drive) is believed
function handlePos(room, ws, playerId, msg) {
  if (!room.seats.includes(playerId)) return; // spectators are not in the game
  if (!allow(ws, "pos")) return; // at most ~15 a second per connection
  if (room.seats.length > 1 && isDead(room, playerId)) return; // a fallen player's body is placed by the server (room.corpses), not by what their screen says
  for (const k of POS_FIELDS) if (typeof msg[k] !== "number" || !Number.isFinite(msg[k])) return;
  if (Math.abs(msg.x) > 5000 || Math.abs(msg.z) > 5000 || Math.abs(msg.y) > 500 || Math.abs(msg.sp) > 200) return;
  const now = Date.now(), mem = (room.mem || (room.mem = {}))[playerId] || (room.mem[playerId] = {}), c = typeof msg.c === "string" ? msg.c.slice(0, 12) : "", last = mem.pos;
  if (last && last.c === c && !(room.state && room.state.debugEnabled)) { // too fast to be walking, running or driving: ignored (not shown to the friend, not remembered); a few in a row put the player back where they were
    const dt = Math.min(5, Math.max(0.02, (now - last.t) / 1000)), moved = Math.hypot(msg.x - last.x, msg.z - last.z);
    if (moved > MAX_SPEED * dt + POS_SLACK) {
      if (msg.tp === 1 && now - (mem.lastTpAt || 0) > TP_GAP_MS) mem.lastTpAt = now; // a jump the client says it made on purpose (a cave, the drive out): believed, but not often
      else { mem.posBad = (mem.posBad || 0) + 1; if (mem.posBad >= 5) { mem.posBad = 0; safeSend(ws, JSON.stringify({ type: "snap", x: last.x, y: last.y, z: last.z, c: last.c })); } return; }
    }
  }
  mem.posBad = 0; mem.pos = { x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, c, t: now };
  relayToOthers(room, ws, {
    type: "peer", id: playerId, x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, sp: msg.sp,
    a: msg.a === 1 || msg.a === 2 ? msg.a : 0, // 0 idle, 1 walk, 2 run
    ch: msg.ch === "castaway2" ? "castaway2" : "castaway", c,
    g: smallInt(msg.g, 63), h: smallInt(msg.h, 5), t: smallInt(msg.t, 2), f: smallInt(msg.f, 1), act: smallInt(msg.act, 15), j: smallInt(msg.j, 3), jv: Number.isFinite(msg.jv) ? Math.max(0, Math.min(3, msg.jv)) : 0, cl: smallInt(msg.cl, 1), // (j / jv: take-off, in the air, landing and its clock; cl: on a ladder) what they carry and hold (their avatar shows it): bits of owned gear, the item in the hand, the torch, the flashlight
  });
}

// ── who is who ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// A playerId is public (the other player sees it in "seats"), so it proves nothing. The first time a playerId joins a room the server issues a secret token for it ({type:"welcome"});
// only its hash is kept. Joining as that playerId again needs the token, so nobody can take someone else's seat just by sending their id. (A room saved before tokens existed has seated
// ids without a token: the first join with such an id gets a token, from then on it is protected.)
const MAX_IDENTITIES = 12; // players + spectators a room remembers
const hashToken = (t) => crypto.createHash("sha256").update(t).digest("hex");
const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
function authenticate(room, id, token) { // → { ok, issued } ; issued = a new secret to hand to this client
  const known = room.tokens && room.tokens[id];
  if (known) {
    if (typeof token !== "string" || !TOKEN_RE.test(token)) return { ok: false };
    const a = Buffer.from(hashToken(token)), b = Buffer.from(known);
    return { ok: a.length === b.length && crypto.timingSafeEqual(a, b) };
  }
  room.tokens = room.tokens || {};
  if (Object.keys(room.tokens).length >= MAX_IDENTITIES && !room.seats.includes(id)) return { ok: false, full: true };
  const t = crypto.randomBytes(24).toString("base64url");
  room.tokens[id] = hashToken(t);
  return { ok: true, issued: t };
}

// ── what a client may claim ───────────────────────────────────────────────────────────────────────────────────────────────────
// The rules in src/logic.js check costs, limits and "once only". These checks add what only the server's own clock can know: how often an action may happen, and how much time a tick
// may report. (They are written to be generous: a normal player never meets them.)
const ACTION_GAP_MS = { gather: 350, fire_gun: 400, fire_shotgun: 700, reload: 300, warden_hit: 350, use_medkit: 500, consume: 250, craft_spear: 500, dodge: 300, use_spray: 400, carry_body: 600, drop_body: 600, give_item: 300, drop_item: 300, pickup_item: 300 }; // the shortest time between two of the same action, per player
const CODE_TRIES = 5, CODE_LOCK_MS = 30 * 1000; // a 3-digit keypad code must not be guessed by trying all 1000: after 5 wrong tries the player waits 30 s
function guardAction(room, id, action, now) { // → { error } to refuse, or { action } (possibly rewritten) to go on
  const mem = (room.mem || (room.mem = {}))[id] || (room.mem[id] = {}), type = action.type;
  if (type === "tick" && typeof action.dt === "number" && Number.isFinite(action.dt) && action.dt > 0 && action.dt <= 3) {
    // A tick reports the time that has passed. The time it may report is paid for by real time: every tick earns the seconds since the player's last tick (a little extra, for a laggy
    // moment), up to a few seconds saved up, and spends what it reports. A client cannot fast-forward hunger, stamina, the storm or the day by sending ticks faster or with bigger numbers.
    const el = mem.lastTickAt ? Math.min(10, (now - mem.lastTickAt) / 1000) : 1.5;
    mem.lastTickAt = now; mem.tickBudget = Math.min(4, (mem.tickBudget === undefined ? 0 : mem.tickBudget) + el * 1.25);
    const dt = Math.min(action.dt, mem.tickBudget); mem.tickBudget -= dt;
    if (dt < 0.02) return { quiet: true }; // (nothing to add: a burst of ticks)
    action = { ...action, dt };
  }
  const gap = ACTION_GAP_MS[type];
  if (gap) { if (mem[type] && now - mem[type] < gap) return { error: "too fast" }; mem[type] = now; }
  if (type === "solve_code" && mem.codeLockUntil > now) return { error: "too many tries" };
  return { action };
}
function checkPresence(room, id, action, flat, now) { // in a two-player game a player who claims to open a crate, take a part or enter a code must have been near it a moment ago
  if (room.seats.length < 2 || !logic.presenceNeeded(action)) return null; // (a one-player game sends no positions and has nobody to cheat)
  const mem = room.mem && room.mem[id], pos = mem && mem.pos;
  if (!pos || now - pos.t > 15000) return "position unknown";
  return logic.presenceError(flat, action, pos);
}
function noteVerdict(room, id, action, verdict, now) { // wrong keypad codes are counted
  if (action.type !== "solve_code") return;
  const mem = (room.mem || (room.mem = {}))[id] || (room.mem[id] = {});
  if (verdict.ok) { mem.codeFails = 0; return; }
  mem.codeFails = mem.codeFails || 0;
  if (verdict.error === "wrong code" && ++mem.codeFails >= CODE_TRIES) { mem.codeFails = 0; mem.codeLockUntil = now + CODE_LOCK_MS; }
}

function sendError(ws, error) {
  safeSend(ws, JSON.stringify({ type: "error", error }));
}

function handleMessage(room, ws, raw) {
  if (!allow(ws, "any")) return;
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return sendError(ws, "invalid json");
  }
  if (!msg || typeof msg !== "object" || Array.isArray(msg) || typeof msg.type !== "string" || msg.type.length > 24) return sendError(ws, "invalid message");

  if (msg.type === "join") {
    if (!allow(ws, "join")) return;
    if (typeof msg.playerId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(msg.playerId)) return sendError(ws, "playerId required");
    if (room.conns.has(ws) && room.conns.get(ws) !== msg.playerId) return sendError(ws, "already joined"); // a connection cannot turn into somebody else
    const auth = authenticate(room, msg.playerId, msg.token);
    if (!auth.ok) return sendError(ws, auth.full ? "room full" : "bad token"); // (the connection stays unregistered: it cannot act, relay positions or take a seat)
    if (auth.issued) safeSend(ws, JSON.stringify({ type: "welcome", playerId: msg.playerId, token: auth.issued }));
    room.conns.set(ws, msg.playerId);
    const firstSeat = room.seats.length === 0;
    if (room.away) delete room.away[msg.playerId]; // back within the grace time: the seat was kept
    if (msg.ch === "castaway" || msg.ch === "castaway2") (room.chars || (room.chars = {}))[msg.playerId] = msg.ch;
    if (typeof msg.name === "string") { const n = cleanName(msg.name); if (n) (room.names || (room.names = {}))[msg.playerId] = n; else if (room.names) delete room.names[msg.playerId]; } // the name a player typed in the lobby ("Guest" for nobody)
    if (!room.seats.includes(msg.playerId)) {
      if (room.seats.length < logic.meta.maxPlayers) {
        room.seats.push(msg.playerId);
      } else {
        // Every seat is taken: a seat whose player has been gone for longer than SEAT_GRACE_MS (a stale tab, another browser, a friend who left) is handed to the newest player, so nobody can be
        // locked out of the game. A player who just dropped keeps their seat for the grace time. When every seat is in use, the newcomer watches.
        const online = new Set(room.conns.values()), now = Date.now(), away = room.away || {};
        const free = room.seats.findIndex((id) => !online.has(id) && now - (away[id] || 0) > SEAT_GRACE_MS);
        if (free !== -1 || logic.meta.maxPlayers === 1) {
          const at = free !== -1 ? free : 0, old = room.seats[at];
          room.seats[at] = msg.playerId;
          if (at > 0 && room.extra && room.extra[old]) { room.extra[msg.playerId] = room.extra[old]; delete room.extra[old]; } // the newcomer carries on with the pack of the player who left
          if (at === 0 && room.state) room.state = { ...room.state, playerId: msg.playerId };
        }
      }
    }
    if (room.status === "waiting" && room.seats.length >= logic.meta.minPlayers) {
      room.state = newState(room.seats);
      room.status = "playing";
    }
    ensureExtra(room);
    if (!ws.joinedAt) { ws.joinedAt = Date.now(); logEvent("join", room, ws, msg.playerId); if (firstSeat && isCoop(room.name)) logEvent("room_created", room, ws, msg.playerId); }
    return broadcast(room);
  }

  const playerId = room.conns.get(ws);
  if (!playerId) return sendError(ws, "join first");

  if (msg.type === "difficulty") { // the host's pick, before the game starts
    if (playerId !== room.seats[0] || !isDifficulty(msg.value) || (room.state && room.state.levelLocked && !room.state.gameOver)) return;
    room.difficulty = msg.value; return broadcast(room);
  }
  if (msg.type === "ready") { // the joined friend presses Ready in the lobby: the host is told "your friend is ready"
    if (playerId === room.seats[0] || !room.seats.includes(playerId) || (room.state && room.state.levelLocked && !room.state.gameOver)) return;
    (room.ready || (room.ready = {}))[playerId] = !!msg.value; return broadcast(room);
  }
  if (msg.type === "pos") return handlePos(room, ws, playerId, msg);
  if (msg.type === "evt") return handleEvt(room, ws, playerId, msg);

  if (msg.type === "action") {
    if (!allow(ws, "act")) return sendError(ws, "slow down");
    if (!msg.action || typeof msg.action !== "object" || Array.isArray(msg.action)) return sendError(ws, "invalid action");
    if (room.status !== "playing") return sendError(ws, "game is not in progress");
    if (!room.seats.includes(playerId)) return sendError(ws, "spectators cannot act");
    // every player's tick drains their OWN hunger / thirst / stamina, but only the clock owner's tick moves the world (two ticking players would make the day run twice as fast)
    const worldTick = !(msg.action.type === "tick" && room.seats.length > 1 && playerId !== clockOwner(room));
    ensureExtra(room);
    const now = Date.now(), guard = guardAction(room, playerId, msg.action, now);
    if (guard.error) return sendError(ws, guard.error);
    if (guard.quiet) return;
    let action = guard.action;
    if (action.type === "select_level") { // only the host's pick counts; anybody else's request gets the host's choice (or Hard)
      if (playerId === room.seats[0] && isDifficulty(action.difficulty)) room.difficulty = action.difficulty;
      action = { ...action, difficulty: isDifficulty(room.difficulty) ? room.difficulty : DEFAULT_DIFFICULTY };
    }
    let flat = stateFor(room, playerId);
    if (action.type === "reload_done") return sendError(ws, "unknown action type"); // (only the server finishes a reload, after RELOAD_MS)
    if (action.type === "drop_item" || action.type === "pickup_item") { // co-op: put something on the ground / pick it up from there
      const err = action.type === "drop_item" ? handleDrop(room, playerId, action, now) : handlePickup(room, playerId, action, now);
      return err ? sendError(ws, err) : broadcast(room);
    }
    if (action.type === "give_item") { // co-op: hand something from my pack to the friend
      const err = handleGive(room, playerId, action, now);
      return err ? sendError(ws, err) : broadcast(room);
    }
    let pooled = null; // a shelter that needs more wood than I carry: the friend standing next to me adds the rest
    if (action.type === "build_shelter" && flat.wood < logic.SHELTER_WOOD_COST && !flat.dead) {
      const oid = nearbyFriend(room, playerId, now), o = oid && stateFor(room, oid), need = logic.SHELTER_WOOD_COST - flat.wood;
      if (o && o.wood >= need) { pooled = { oid, o, need }; flat = { ...flat, wood: logic.SHELTER_WOOD_COST }; }
    }
    if (action.type === "carry_body" || action.type === "drop_body") { // co-op: pick the fallen teammate up / put them down
      const err = handleCarry(room, playerId, action);
      return err ? sendError(ws, err) : broadcast(room);
    }
    if (room.seats.length > 1 && flat.dead) return; // a fallen player can do nothing (their screen is only watching); their ticks do not move anything either
    const away = checkPresence(room, playerId, action, flat, now);
    if (away) return sendError(ws, away);
    let verdict;
    try {
      verdict = logic.validateAction(flat, playerId, action);
    } catch (err) {
      console.error("validateAction threw:", err);
      return sendError(ws, "server error");
    }
    noteVerdict(room, playerId, action, verdict, now);
    if (!verdict.ok) return sendError(ws, verdict.error || "invalid action");
    let next;
    try {
      next = logic.applyAction(flat, playerId, action);
    } catch (err) {
      console.error("applyAction threw:", err);
      return sendError(ws, "server error");
    }
    if (pooled) { // (the shelter stands: the friend's share of the wood is taken now)
      commitFor(room, pooled.oid, { ...pooled.o, wood: pooled.o.wood - pooled.need, message: nameOfSeat(room, playerId) + " used " + pooled.need + " of your wood for a shelter." }, false);
      next = { ...next, message: "Shelter built with " + pooled.need + " wood from " + nameOfSeat(room, pooled.oid) + " (" + next.shelters.length + " total)." };
    }
    const weatherBefore = flat.weather;
    if (next.gameOver && !next.win && !flat.gameOver && room.seats.length > 1) { // a death in co-op: the run goes on while the other player is alive (and here)
      const online = new Set(room.conns.values()), other = room.seats.find((id) => id !== playerId);
      if (other && online.has(other) && !isDead(room, other)) {
        const pos = room.mem && room.mem[playerId] && room.mem[playerId].pos;
        (room.corpses || (room.corpses = {}))[playerId] = { x: pos ? pos.x : 0, y: pos ? pos.y : 0, z: pos ? pos.z : 0, yaw: pos && Number.isFinite(pos.yaw) ? pos.yaw : 0, c: pos ? pos.c : "", ch: (room.chars || {})[playerId] || "castaway", at: now };
        next = { ...next, gameOver: false, win: false, dead: true, health: 0, message: "You fell. " + nameOfSeat(room, other) + " can carry you." };
        shareMessage(room, playerId, nameOfSeat(room, playerId) + " fell. Go to them and press E to carry them.");
      }
    }
    commitFor(room, playerId, next, worldTick);
    if (action.type === "select_level" && next.levelLocked && !flat.levelLocked) { room.startedAt = Date.now(); logEvent("session_start", { ...room, difficulty: next.difficulty || room.difficulty }, ws, playerId); }
    if (action.type === "reload") { // the rounds move from the reserve into the magazine when the reload time is over (this player's own weapon: a reload is never shared)
      const t = setTimeout(() => finishReload(room, playerId), logic.RELOAD_MS); t.unref();
    }
    if (worldTick && msg.action.type === "tick" && next.weather !== weatherBefore) shareMessage(room, playerId, next.message); // "dark clouds gather", "the storm hits": both players are told
    const end = logic.isGameOver(room.state);
    if (end.over) {
      room.status = "over";
      room.result = end;
    }
    return broadcast(room);
  }

  if (msg.type === "reset") {
    if (!room.seats.includes(playerId)) return sendError(ws, "spectators cannot reset");
    const running = room.state && room.state.levelLocked && !room.state.gameOver, hostOnline = new Set(room.conns.values()).has(room.seats[0]);
    if (running && room.seats.length > 1 && playerId !== room.seats[0] && hostOnline) return sendError(ws, "only the host can restart the shared game"); // (a guest must not wipe a running co-op game)
    const enough = room.seats.length >= logic.meta.minPlayers;
    room.state = enough ? newState(room.seats) : null;
    room.status = enough ? "playing" : "waiting";
    room.result = null;
    room.extra = {}; room.corpses = {}; room.carry = null; room.ground = []; ensureExtra(room); // a new run: every player starts again as a survivor who has just washed ashore
    return broadcast(room);
  }

  // (any other message type is ignored)
}

// ── static file server ──────────────────────────────────────────────────
const server = http.createServer((req, res) => {
  let reqPath;
  try { reqPath = decodeURIComponent(String(req.url || "/").split("?")[0]); } catch { res.writeHead(400); return res.end("bad request"); } // (a broken %-escape used to throw here)
  if (reqPath.includes("\0")) { res.writeHead(400); return res.end("bad request"); }
  if (reqPath === "/") reqPath = "/index.html";
  if (reqPath === "/api/lan") { // the addresses of this computer on its network: a friend on the same Wi-Fi opens http://<address>:<port> (localhost only works on this computer)
    const addrs = [];
    for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === "IPv4" && !a.internal) addrs.push(a.address);
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ port: Number(PORT), addrs }));
  }
  if (reqPath === "/stats" || reqPath === "/stats/data") { // secret page: without the right ?key= it does not even admit to existing
    let given = ""; try { given = new URL(req.url, "http://x").searchParams.get("key") || ""; } catch { /* no key */ }
    const hdr = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
    if (!statsKeyOk(given)) { res.writeHead(404, { "Content-Type": "text/plain", ...hdr }); return res.end("not found: " + reqPath); }
    if (reqPath === "/stats") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", ...hdr }); return res.end(STATS_PAGE); }
    statsData().then((d) => { res.writeHead(200, { "Content-Type": "application/json", ...hdr }); res.end(JSON.stringify(d)); }).catch(() => { res.writeHead(500, hdr); res.end("error"); });
    return;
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
    // the page, scripts and styles are re-checked on every load, so a friend never plays on a stale copy after an update (big models and images may still be cached)
    const h = { "Content-Type": MIME[ext] || "application/octet-stream" };
    if (ext === ".html" || ext === ".js" || ext === ".css" || ext === ".json") h["Cache-Control"] = "no-cache, must-revalidate";
    res.writeHead(200, h);
    res.end(data);
  });
});

// ── websocket server, routed like the hosted Worker: /ws/<room> ─────────
// maxPayload: ws closes a connection that sends a frame bigger than this. The 'error' listeners matter most: an 'error' event with no listener (a broken frame, a reset connection)
// is thrown by Node and used to stop the whole server for everybody.
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MSG_BYTES });
wss.on("error", (err) => logErr("websocket server error", err));
server.on("clientError", (err, socket) => { try { socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"); } catch { /* gone */ } });
server.on("upgrade", (req, socket, head) => {
  socket.on("error", () => { /* a socket that breaks during the handshake */ });
  let roomName;
  try {
    const url = new URL(req.url, "http://localhost"), match = url.pathname.match(/^\/ws\/(.+)$/);
    if (!match) { socket.destroy(); return; }
    roomName = decodeURIComponent(match[1]);
  } catch { socket.destroy(); return; }
  if (roomName.length > 80 || (!rooms.has(roomName) && rooms.size >= MAX_ROOMS)) { // too long a name, or the server is full
    socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const room = getRoom(roomName); room.name = roomName;
    ws.country = countryOf(req); // (the country only: the IP is not kept)
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });
    ws.on("error", (err) => logErr("socket error", err.message || err)); // (ws closes the connection itself after an error: 1009 for a message that is too big, 1002 for a broken frame)
    ws.on("message", (raw, isBinary) => {
      try {
        if (isBinary) return;
        const text = raw.toString();
        if (text === "__ping") { ws.isAlive = true; return safeSend(ws, "__pong"); }
        handleMessage(room, ws, text);
      } catch (err) { logErr("message handler", err); }
    });
    ws.on("close", () => {
      try {
        const id = room.conns.get(ws);
        if (ws.joinedAt) logEvent("close", room, ws, id, { duration_s: Math.round((Date.now() - ws.joinedAt) / 1000) });
        room.conns.delete(ws);
        if (id && !new Set(room.conns.values()).has(id)) { // (not when the same player still has another tab open)
          (room.away || (room.away = {}))[id] = Date.now(); // the seat is kept for SEAT_GRACE_MS
          if (room.ready) delete room.ready[id]; // a friend who left is not "ready" any more: they press Ready again when they are back
          for (const other of room.conns.keys()) safeSend(other, JSON.stringify({ type: "peer_left", id }));
        }
        broadcast(room);
      } catch (err) { logErr("close handler", err); }
    });
  });
});

setInterval(() => { // a socket that did not answer the last ping is dead (laptop closed, Wi-Fi gone): drop it so its seat and the clock are not stuck on it
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { try { ws.terminate(); } catch { /* gone */ } continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch { /* gone */ }
  }
}, HEARTBEAT_MS).unref();

setInterval(() => { // forget rooms nobody is connected to any more: quickly when no game was ever started in them, after ROOM_IDLE_MS when a run is saved there
  const now = Date.now();
  for (const [name, r] of rooms) {
    if (r.conns.size) continue;
    const hasRun = !!(r.state && r.state.levelLocked), idle = now - r.lastActive;
    if (idle > ROOM_IDLE_MS || (!hasRun && idle > EMPTY_ROOM_MS)) { rooms.delete(name); scheduleSave(); }
  }
}, FAST ? 500 : 60 * 1000).unref();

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
