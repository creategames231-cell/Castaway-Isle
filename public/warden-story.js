// ── The Hollow Warden's story before it walks the island ────────────────────────────────────────────────────
// The Warden is sealed behind the stone door in the Ancient Cave (cave 3). The SERVER owns the story stage (src/logic.js: wardenStage =
// trapped | stirring | escaped, saved in the game state, so a refresh never resets it). This file only shows it:
//   trapped  (days 1-3)  growls and scratching near the caves, the stone door shaking, dust falling, claw marks, a red glow in the door's cracks
//   stirring (days 4-6)  huge footprints, broken branches and fences, dead animals, distant roars at night, birds going silent, eyes in the dark
//   escaped              a dramatic escape scene (shake, stone breaking, roar, music, banner), then warden.js lets the Warden walk out of the cave
// All numbers are in BALANCE.warden (atmosphere / escape). Timers run on a dt clock, so they stop while the game is paused.
import { BALANCE, wardenStageFor } from "/balance.js";
import { ZN } from "/zones.js";
import { CAVE, doorInfo, shakeDoor, setDoorGlow, breakDoor, caveDust } from "/caves.js";

const W = BALANCE.warden, A = W.atmosphere, E = W.escape, CT = BALANCE.caves.text;

let C = null; // ctx from client.js
let S = blank();

function blank() {
  return {
    clock: 0, stage: null, lastStage: null, free: false, cine: null, doorConfirm: 0, built: false, props: [], res: { geo: [], mat: [], tex: [] }, root: null,
    shownDay: 0, nextDoorShake: 0, nextDust: 0, nextScratch: 0, nextGrowl: 0, nextIsleGrowl: 0, nextIsleScratch: 0, nextRoar: 0,
    nextBird: 0, silentUntil: 0, nextSilence: 0, nextEyes: 0, eyes: null, lookT: 0, flash: null, banner: null, noise: null, noiseCtx: null,
  };
}
const mkRand = (seed) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const rnd = (a, b) => a + Math.random() * (b - a);
const rr = (pair) => rnd(pair[0], pair[1]);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

export function initWardenStory(ctx) { C = ctx; }

export function resetWardenStory() {
  if (C && S.root) { C.scene.remove(S.root); if (S.eyes) C.scene.remove(S.eyes.grp); }
  for (const g of S.res.geo) g.dispose();
  for (const m of S.res.mat) m.dispose();
  for (const t of S.res.tex) t.dispose();
  if (S.flash) S.flash.remove();
  if (S.banner) S.banner.remove();
  S = blank();
}

// ── stage helpers (the stage itself comes from the server view) ───────────────────────────────────────────
function stageNow() {
  const v = C && C.G.view; if (!v) return null;
  return v.wardenStage || wardenStageFor(v.day, false);
}
export function isWardenFree() { return S.stage === "escaped" && !S.cine; } // true once the escape scene is over (warden.js builds the Warden now)
export function wardenStageNow() { return S.stage; }
export function cliffsEntrance() { return ZN.entrances.find((e) => e.key === "cliffs") || null; }
export function emergeSpot() { // where the Warden walks out of the cave
  const en = cliffsEntrance(); if (!en) return null;
  return { x: en.x + en.outX * 5, z: en.z + en.outZ * 5, outX: en.outX, outZ: en.outZ };
}

// ── audio toolkit: positional (distance + pan + muffling) one-shots built straight on the game's audio graph ──
function noiseBuf(a) {
  if (S.noiseCtx === a) return S.noise;
  const n = a.sampleRate * 4, b = a.createBuffer(1, n, a.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  S.noise = b; S.noiseCtx = a; return b;
}
function nz(a, out, t, { type = "bandpass", freq = 800, q = 1, dur = 0.2, gain = 0.2, attack = 0.01, freqTo }) {
  const src = a.createBufferSource(); src.buffer = noiseBuf(a);
  const f = a.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); if (freqTo) f.frequency.linearRampToValueAtTime(freqTo, t + dur); f.Q.value = q;
  const g = a.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
  src.connect(f).connect(g).connect(out); src.start(t, Math.random() * 1.5, dur + 0.05);
}
function tn(a, out, t, { type = "sine", freq = 80, to, dur = 0.5, gain = 0.2, attack = 0.02, vib = 0 }) {
  const o = a.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  if (vib) { const l = a.createOscillator(), lg = a.createGain(); l.frequency.value = 6.5; lg.gain.value = vib; l.connect(lg).connect(o.frequency); l.start(t); l.stop(t + dur + 0.05); }
  const g = a.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
  o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
}
// play fn(a, out, t) as if it came from (x, z): quieter and duller the further away, panned to where it is. range = metres where it fades out.
function emit(x, z, range, gain, fn, secs = 3) {
  const au = C.getAudio(); if (!au.actx || !au.master || !C.player) return;
  const a = au.actx, p = C.player.position, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
  if (d >= range) return;
  const vol = Math.pow(1 - d / range, 1.4) * gain;
  const out = a.createGain(); out.gain.value = vol;
  const lp = a.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500 + 5500 * Math.pow(1 - d / range, 1.5); lp.Q.value = 0.3;
  const yaw = C.G.yaw, pn = a.createStereoPanner(); pn.pan.value = d < 1.5 ? 0 : Math.max(-1, Math.min(1, Math.sin(Math.atan2(dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw))) * 0.9));
  out.connect(lp).connect(pn).connect(au.creatures || au.master);
  fn(a, out, a.currentTime + 0.005);
  setTimeout(() => { try { out.disconnect(); } catch { /* gone */ } }, secs * 1000 + 300);
}
function sGrowl(a, out, t, k = 1) {
  tn(a, out, t, { type: "sawtooth", freq: 78, to: 52, dur: 1.1, gain: 0.3 * k, attack: 0.15, vib: 7 });
  tn(a, out, t, { type: "square", freq: 118, to: 70, dur: 0.9, gain: 0.08 * k, attack: 0.12, vib: 9 });
  nz(a, out, t, { type: "lowpass", freq: 320, q: 0.6, dur: 1.1, gain: 0.3 * k, attack: 0.2 });
}
function sRoar(a, out, t, k = 1) {
  tn(a, out, t, { type: "sawtooth", freq: 60, to: 140, dur: 0.8, gain: 0.4 * k, attack: 0.08, vib: 10 });
  tn(a, out, t + 0.7, { type: "sawtooth", freq: 140, to: 44, dur: 1.5, gain: 0.4 * k, attack: 0.02, vib: 12 });
  tn(a, out, t, { type: "square", freq: 90, to: 200, dur: 0.9, gain: 0.1 * k, attack: 0.1, vib: 14 });
  nz(a, out, t, { type: "bandpass", freq: 300, freqTo: 1000, q: 0.7, dur: 0.9, gain: 0.4 * k, attack: 0.08 });
  nz(a, out, t + 0.8, { type: "lowpass", freq: 700, freqTo: 220, q: 0.5, dur: 1.5, gain: 0.35 * k, attack: 0.02 });
  tn(a, out, t, { type: "sine", freq: 36, to: 28, dur: 2.2, gain: 0.5 * k, attack: 0.1 });
}
function sScratch(a, out, t, k = 1) { // claws dragged across stone: a few short, dry scrapes
  const n = 3 + Math.floor(Math.random() * 4);
  for (let i = 0; i < n; i++) nz(a, out, t + i * rnd(0.09, 0.2), { type: "bandpass", freq: rnd(2200, 4200), q: 2.5, dur: rnd(0.08, 0.16), gain: 0.22 * k, attack: 0.01 });
}
function sThump(a, out, t, k = 1) { tn(a, out, t, { freq: 72, to: 34, dur: 0.45, gain: 0.55 * k, attack: 0.004 }); nz(a, out, t, { type: "lowpass", freq: 260, q: 0.5, dur: 0.35, gain: 0.35 * k, attack: 0.004 }); }
function sCrack(a, out, t, k = 1) { nz(a, out, t, { type: "bandpass", freq: rnd(500, 1700), q: 1.4, dur: rnd(0.08, 0.3), gain: 0.5 * k, attack: 0.003 }); nz(a, out, t + 0.03, { type: "highpass", freq: 2500, q: 0.7, dur: 0.12, gain: 0.2 * k, attack: 0.003 }); }
function sBird(a, out, t, k = 1) {
  const notes = 1 + Math.floor(Math.random() * 3), base = rnd(2300, 3800);
  for (let i = 0; i < notes; i++) tn(a, out, t + i * 0.13, { freq: base * rnd(0.9, 1.15), to: base * rnd(1.15, 1.5), dur: 0.09, gain: 0.5 * k, attack: 0.008 });
}
const camShake = (mag, ms) => { const now = performance.now(); if (mag >= (C.G.shakeMag || 0) || now >= (C.G.shakeUntil || 0)) { C.G.shakeW = false; C.G.shakeMag = mag; C.G.shakeUntil = now + ms; } };

// ── the world props for days 4-6 (built once per world; shown as the days pass) ───────────────────────────────
function printTexture(THREE) {
  const c = document.createElement("canvas"); c.width = 64; c.height = 128; const g = c.getContext("2d"); g.fillStyle = "#fff";
  g.beginPath(); g.ellipse(32, 92, 20, 26, 0, 0, Math.PI * 2); g.fill();                            // heel / sole
  for (const [x, w] of [[14, 8], [32, 9], [50, 8]]) { g.beginPath(); g.ellipse(x, 40, w, 17, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.moveTo(x - 4, 26); g.lineTo(x, 2); g.lineTo(x + 4, 26); g.fill(); } // three toes with claws
  const t = new THREE.CanvasTexture(c); S.res.tex.push(t); return t;
}
export function buildStoryWorld(mapId) {
  const THREE = C.THREE, H = C.islandHeight, R = mkRand(4242 + (mapId === "ruins" ? 17 : 0));
  S.built = true; S.root = new THREE.Group(); C.scene.add(S.root);
  const Gm = (g) => { S.res.geo.push(g); return g; }, M = (m) => { S.res.mat.push(m); return m; };
  const land = (x, z) => H(x, z) >= 0.9;
  const en = cliffsEntrance(), spawn = { x: 10, z: 18 };
  const add = (obj, minDay, kind, extra) => { S.root.add(obj); S.props.push(Object.assign({ obj, minDay, kind }, extra || {})); return obj; };
  const slope = (x, z, q, up) => { const e = 0.4; const nx = H(x - e, z) - H(x + e, z), nz = H(x, z - e) - H(x, z + e), l = Math.hypot(nx, 2 * e, nz); q.setFromUnitVectors(up, new THREE.Vector3(nx / l, 2 * e / l, nz / l)); };
  const up = new THREE.Vector3(0, 1, 0), qa = new THREE.Quaternion(), qy = new THREE.Quaternion();

  // 1. huge footprints: a trail from the cave to the player's side of the island that creeps closer every day, plus prints beside the landmarks
  const printGeo = Gm(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), printMat = M(new THREE.MeshBasicMaterial({ map: printTexture(THREE), color: 0x120d08, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  const fp = A.island.footprints, size = fp.size;
  const printAt = (x, z, yaw, minDay) => {
    if (!land(x, z)) return false;
    const m = new THREE.Mesh(printGeo, printMat); m.scale.set(size * 0.62, 1, size * 1.4); slope(x, z, qa, up); qy.setFromAxisAngle(up, yaw); m.quaternion.copy(qa).multiply(qy);
    m.position.set(x, H(x, z) + 0.04, z); m.renderOrder = 1; m.raycast = () => { }; add(m, minDay, "print"); return true;
  };
  if (en) {
    const sx = en.x + en.outX * 5, sz = en.z + en.outZ * 5, ex = spawn.x - 12 * Math.sign(spawn.x - sx), ez = spawn.z - 14 * Math.sign(spawn.z - sz);
    const len = Math.hypot(ex - sx, ez - sz), dirx = (ex - sx) / len, dirz = (ez - sz) / len, perpx = -dirz, perpz = dirx, yaw = Math.atan2(dirx, dirz);
    const stride = 2.7, steps = Math.floor(len / stride), per = fp.perDay;
    for (let i = 0; i < steps; i++) {
      const t = i / steps, day = 4 + Math.min(2, Math.floor(t * 3)), side = i % 2 ? 1 : -1, wob = Math.sin(i * 0.7) * 1.8;
      printAt(sx + dirx * i * stride + perpx * (side * 0.55 + wob), sz + dirz * i * stride + perpz * (side * 0.55 + wob), yaw + (R() - 0.5) * 0.3, day);
    }
    void per;
  }
  for (const key of ["camp", "settlement", "wreckage"]) { // prints right beside the old camps: closer and closer
    const an = ZN.anchors[key]; if (!an) continue;
    for (let i = 0; i < 3; i++) { const a = R() * 6.28, d = 7 + R() * 5; printAt(an.x + Math.cos(a) * d, an.z + Math.sin(a) * d, a + Math.PI * (R() - 0.5), key === "camp" ? 5 : 6); }
  }

  // 2. broken branches and gouged trunks around some trees
  const stickG = Gm(new THREE.CylinderGeometry(0.035, 0.05, 1, 5)), tipG = Gm(new THREE.ConeGeometry(0.05, 0.22, 5)), slashG = Gm(new THREE.BoxGeometry(0.05, 0.9, 0.03));
  const stickM = M(new THREE.MeshStandardMaterial({ color: 0x5a4126, roughness: 1 })), tipM = M(new THREE.MeshStandardMaterial({ color: 0xcdb98a, roughness: 0.9 })), slashM = M(new THREE.MeshStandardMaterial({ color: 0xcdb98a, roughness: 1 }));
  const trees = C.nodes.filter((n) => n.type === "wood").map((n) => n.pos).concat(C.decor.map((d) => d.position)).filter((p) => land(p.x, p.z));
  for (let k = 0; k < A.island.branches.perDay * 3 && trees.length; k++) {
    const n = trees.splice(Math.floor(R() * trees.length), 1)[0], g = new THREE.Group(), minDay = 4 + (k % 3);
    g.position.set(n.x, H(n.x, n.z), n.z);
    for (let i = 0; i < 3; i++) { const l = 0.7 + R() * 0.9, s = new THREE.Mesh(stickG, stickM), a = R() * 6.28, d = 0.9 + R() * 1.5; s.scale.set(1, l, 1); s.rotation.set(Math.PI / 2, 0, a); s.position.set(Math.cos(a) * d, 0.06, Math.sin(a) * d); g.add(s); const tip = new THREE.Mesh(tipG, tipM); tip.rotation.set(Math.PI / 2, 0, a); tip.position.set(s.position.x + Math.sin(a) * l / 2, 0.06, s.position.z - Math.cos(a) * l / 2); g.add(tip); }
    const a = R() * 6.28; for (let i = 0; i < 3; i++) { const sl = new THREE.Mesh(slashG, slashM); sl.position.set(Math.cos(a) * 0.4 + (i - 1) * 0.11 * Math.sin(a), 1.4, Math.sin(a) * 0.4 - (i - 1) * 0.11 * Math.cos(a)); sl.rotation.y = -a + Math.PI / 2; sl.rotation.z = 0.25; g.add(sl); } // gouges on the trunk
    add(g, minDay, "branches");
  }

  // 3. fences near the old landmarks: whole at first, smashed from day 4
  const postG = Gm(new THREE.CylinderGeometry(0.06, 0.08, 1.15, 6)), railG = Gm(new THREE.BoxGeometry(1.6, 0.07, 0.05));
  const woodM = M(new THREE.MeshStandardMaterial({ color: ZN.map === "ruins" ? 0xb59a72 : 0x6b4a2b, roughness: 0.95 }));
  let placed = 0;
  for (const key of ["camp", "settlement", "wreckage", "circle"]) {
    if (placed >= A.island.fences.count) break;
    const an = ZN.anchors[key]; if (!an) continue;
    for (let tries = 0; tries < 12; tries++) {
      const a = R() * 6.28, d = 11 + R() * 4, cx = an.x + Math.cos(a) * d, cz = an.z + Math.sin(a) * d; if (!land(cx, cz)) continue;
      const yaw = R() * 3, dx = Math.cos(yaw), dz = Math.sin(yaw), n = 5;
      let ok = true; for (let i = 0; i < n; i++) if (!land(cx + dx * (i - 2) * 1.6, cz + dz * (i - 2) * 1.6)) ok = false; if (!ok) continue;
      const whole = new THREE.Group(), broken = new THREE.Group();
      for (let i = 0; i < n; i++) {
        const x = cx + dx * (i - 2) * 1.6, z = cz + dz * (i - 2) * 1.6, h = H(x, z);
        const p1 = new THREE.Mesh(postG, woodM); p1.position.set(x, h + 0.55, z); whole.add(p1);
        const p2 = new THREE.Mesh(postG, woodM); p2.position.set(x, h + 0.55, z);
        if (i === 1 || i === 3) { p2.scale.y = 0.45; p2.position.y = h + 0.25; p2.rotation.set((R() - 0.5) * 0.6, 0, (R() - 0.5) * 0.6); }           // snapped posts
        else p2.rotation.set((R() - 0.5) * 0.25, 0, (R() - 0.5) * 0.25);
        broken.add(p2);
        if (i < n - 1) {
          const mx = x + dx * 0.8, mz = z + dz * 0.8, rh = H(mx, mz);
          for (const y of [0.45, 0.85]) { const r1 = new THREE.Mesh(railG, woodM); r1.position.set(mx, rh + y, mz); r1.rotation.y = -yaw; whole.add(r1); }
          if (i === 0 || i === 3) { const r2 = new THREE.Mesh(railG, woodM); r2.position.set(mx, rh + 0.45, mz); r2.rotation.y = -yaw; broken.add(r2); }                       // one rail left
          else { const r2 = new THREE.Mesh(railG, woodM); r2.position.set(mx + (R() - 0.5), rh + 0.05, mz + (R() - 0.5)); r2.rotation.set(0, R() * 3, (R() - 0.5) * 0.3); broken.add(r2); } // rails lying in the grass
        }
      }
      add(whole, 1, "fence-whole", { maxDay: 3 }); add(broken, 4, "fence-broken"); placed++; break;
    }
  }

  // 4. dead animals: a boar-like carcass for each of the days 4, 5 and 6
  const bodyG = Gm(new THREE.IcosahedronGeometry(1, 1)), legG = Gm(new THREE.CylinderGeometry(0.05, 0.035, 1, 5)), ribG = Gm(new THREE.TorusGeometry(0.3, 0.018, 4, 10, Math.PI)), bloodG = Gm(new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2));
  const furM = M(new THREE.MeshStandardMaterial({ color: ZN.map === "ruins" ? 0x6a5a44 : 0x4a3d2e, roughness: 1, flatShading: true })), boneM = M(new THREE.MeshStandardMaterial({ color: 0xd8d0b8, roughness: 0.9 })), bloodM = M(new THREE.MeshBasicMaterial({ color: 0x3a0707, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
  const carcass = (x, z, minDay) => {
    const g = new THREE.Group(), h = H(x, z); g.position.set(x, h, z); g.rotation.y = R() * 6.28;
    const bl = new THREE.Mesh(bloodG, bloodM); bl.scale.set(1.5, 1, 1.1); bl.position.y = 0.04; g.add(bl);
    const b = new THREE.Mesh(bodyG, furM); b.scale.set(0.8, 0.34, 0.4); b.position.y = 0.3; g.add(b);
    const hd = new THREE.Mesh(bodyG, furM); hd.scale.set(0.28, 0.2, 0.22); hd.position.set(0.95, 0.22, 0.1); g.add(hd);
    for (const [lx, lz, a] of [[0.45, 0.25, 1.1], [0.45, -0.25, -0.9], [-0.45, 0.28, 1.4], [-0.45, -0.3, -1.2]]) { const l = new THREE.Mesh(legG, furM); l.scale.set(1, 0.6, 1); l.position.set(lx, 0.24, lz); l.rotation.set(a, 0, 0.5 * (lx > 0 ? 1 : -1)); g.add(l); }
    for (let i = 0; i < 3; i++) { const rb = new THREE.Mesh(ribG, boneM); rb.position.set(-0.2 + i * 0.25, 0.42, 0.0); rb.rotation.set(0, Math.PI / 2, 0); g.add(rb); } // exposed ribs
    add(g, minDay, "carcass");
  };
  if (en) {
    const sx = en.x + en.outX * 6, sz = en.z + en.outZ * 6;
    for (let i = 0; i < 3; i++) for (let tries = 0; tries < 20; tries++) {
      const t = 0.18 + i * 0.22, x = sx + (spawn.x - sx) * t + (R() - 0.5) * 22, z = sz + (spawn.z - sz) * t + (R() - 0.5) * 22; if (!land(x, z)) continue;
      carcass(x, z, 4 + i); break;
    }
  }
  S.shownDay = -1;
}
function showProps(day, escaped) { // clues appear day by day (and stay once the Warden is out)
  const d = escaped ? 99 : day;
  if (d === S.shownDay) return; S.shownDay = d;
  for (const p of S.props) p.obj.visible = d >= p.minDay && (p.maxDay === undefined || (!escaped && d <= p.maxDay));
}

// ── glimpses of eyes in the dark (two small glowing dots, gone almost at once) ───────────────────────────────
function ensureEyes() {
  if (S.eyes) return S.eyes;
  const THREE = C.THREE, grp = new THREE.Group(), geo = new THREE.SphereGeometry(0.05, 8, 6), mat = new THREE.MeshBasicMaterial({ color: 0xff5a1a, fog: false, transparent: true, opacity: 0 });
  const cv = document.createElement("canvas"); cv.width = cv.height = 32; const x = cv.getContext("2d"), q = x.createRadialGradient(16, 16, 0, 16, 16, 16); q.addColorStop(0, "rgba(255,255,255,1)"); q.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = q; x.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(cv), sm = new THREE.SpriteMaterial({ map: tex, color: 0xff3a10, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  S.res.geo.push(geo); S.res.mat.push(mat, sm); S.res.tex.push(tex);
  const sprites = [];
  for (const sx of [-1, 1]) { const m = new THREE.Mesh(geo, mat); m.position.x = sx * 0.13; m.raycast = () => { }; grp.add(m); const s = new THREE.Sprite(sm); s.scale.setScalar(0.5); s.position.x = sx * 0.13; s.raycast = () => { }; grp.add(s); sprites.push(s); }
  grp.visible = false; C.scene.add(grp);
  return (S.eyes = { grp, mat, sm, until: 0, born: 0, show: 0, lookT: 0 });
}
function updateEyes(dt, v) {
  const e = S.eyes, G = C.G, pl = C.player;
  if (e && e.grp.visible) {
    const age = S.clock - e.born, left = e.until - S.clock;
    const o = Math.min(1, age / 0.12, Math.max(0, left / 0.18)); e.mat.opacity = o; e.sm.opacity = o * 0.9;
    const dx = e.grp.position.x - pl.position.x, dz = e.grp.position.z - pl.position.z, d = Math.hypot(dx, dz), look = (dx * Math.sin(G.yaw) + dz * Math.cos(G.yaw)) / (d || 1);
    e.lookT = look > 0.96 ? e.lookT + dt : 0; // staring straight at it makes it vanish
    if (left <= 0 || d < 12 || e.lookT > 0.5) { e.grp.visible = false; e.mat.opacity = 0; e.sm.opacity = 0; }
    return;
  }
  const dark = v.isNight || G.inCave;
  if (G.inCave || !dark || S.stage !== "stirring" || v.day < A.island.eyes.fromDay || S.clock < S.nextEyes) return;
  S.nextEyes = S.clock + rr(A.island.eyes.everySecs);
  const ey = ensureEyes();
  for (let tries = 0; tries < 14; tries++) {
    const a = G.yaw + (Math.random() - 0.5) * 1.7, d = rr(A.island.eyes.range), x = pl.position.x + Math.sin(a) * d, z = pl.position.z + Math.cos(a) * d, h = C.islandHeight(x, z);
    if (h < 0.9) continue;
    ey.grp.position.set(x, h + 1.3 + Math.random() * 0.5, z); ey.grp.visible = true; ey.born = S.clock; ey.until = S.clock + rr(A.island.eyes.showSecs); ey.lookT = 0; return;
  }
}

// ── cinematic: the escape ────────────────────────────────────────────────────────────────────────────────
function overlay() {
  if (S.flash) return;
  S.flash = document.createElement("div"); S.flash.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:68;opacity:0;background:radial-gradient(ellipse at center,rgba(255,60,20,0.55) 0%,rgba(120,0,0,0.75) 100%);transition:opacity .08s ease-out";
  S.banner = document.createElement("div"); S.banner.style.cssText = "position:fixed;left:0;right:0;top:20%;text-align:center;pointer-events:none;z-index:69;opacity:0;transition:opacity .6s ease;color:#ff4a2a;font:800 clamp(26px,4.4vw,56px)/1.15 ui-sans-serif,system-ui,sans-serif;letter-spacing:.14em;text-shadow:0 0 22px #ff1a00,0 0 60px #7a0000,0 3px 0 #000;padding:0 16px";
  document.body.append(S.flash, S.banner);
}
function music(a, master) { // a low, rising drone with a dissonant tremolo and three heavy hits
  const t = a.currentTime + 0.05, out = a.createGain(); out.gain.value = 0.9; const lp = a.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(240, t); lp.frequency.linearRampToValueAtTime(900, t + 5.5); out.connect(lp).connect(master);
  for (const f of [55, 82.4, 116.5, 123.5]) tn(a, out, t, { type: "sawtooth", freq: f, to: f * 0.97, dur: 7, gain: 0.11, attack: 3.2 });
  for (const f of [466, 493]) tn(a, out, t + 0.6, { type: "sawtooth", freq: f, to: f * 0.92, dur: 5.2, gain: 0.025, attack: 2.2, vib: 8 });
  for (const dt of [2.5, 3.5, 4.5]) { tn(a, out, t + dt, { freq: 95, to: 30, dur: 1.2, gain: 0.7, attack: 0.004 }); nz(a, out, t + dt, { type: "lowpass", freq: 300, q: 0.5, dur: 0.9, gain: 0.35, attack: 0.004 }); }
  setTimeout(() => { try { out.disconnect(); lp.disconnect(); } catch { /* gone */ } }, 9000);
}
function startCine(reason) {
  const en = cliffsEntrance(), di = doorInfo(), G = C.G;
  S.cine = { t: 0, reason, roared: 0, cracks: 0, broke: false, banner: false, music: false, flashed: false, en, di };
  overlay();
  if (!(di && di.inside)) breakDoor(false); // not in the cave: the door simply breaks while you are away
  C.pushToast(E.text.banner, true);
  void G;
}
function updateCine(dt) {
  const c = S.cine, G = C.G, T = E.cine, au = C.getAudio(), pl = C.player; c.t += dt;
  const t = c.t, ramp = clamp01(t / 1.2) * (1 - clamp01((t - T.totalSecs + 2.5) / 2.5));
  camShake(T.shakeMag * ramp, 420);
  const inCave3 = G.inCave === "cave3", src = inCave3 && c.di ? { x: c.di.x, z: c.di.z } : c.en ? { x: c.en.x, z: c.en.z } : { x: pl.position.x, z: pl.position.z + 30 };
  if (!c.flashed) { c.flashed = true; S.flash.style.opacity = "1"; setTimeout(() => { if (S.flash) { S.flash.style.transition = "opacity 1.2s ease-out"; S.flash.style.opacity = "0"; } }, T.flashMs * 0.25); emit(pl.position.x, pl.position.z, 5, 1, (a, o, tt) => { sThump(a, o, tt, 1.6); sCrack(a, o, tt, 1.2); }, 2); }
  if (!c.music && au.actx && au.master) { c.music = true; music(au.actx, au.music || au.master); }
  if (t > 0.1 && t < T.totalSecs - 1.5 && t > c.cracks * 0.2) { c.cracks++; emit(src.x, src.z, 140, 1.0, (a, o, tt) => { sCrack(a, o, tt, 1); if (Math.random() < 0.4) sThump(a, o, tt + 0.05, 0.8); }, 1); }
  if (!c.broke && t > 1.0) {
    c.broke = true;
    if (c.di && c.di.inside) breakDoor(true); // the door flies apart in front of you
    if (G.inCave) caveDust(120, pl.position.x, pl.position.z, 7);
    emit(src.x, src.z, 160, 1.3, (a, o, tt) => { for (let i = 0; i < 6; i++) sCrack(a, o, tt + i * 0.05, 1.3); sThump(a, o, tt, 2); }, 2);
  }
  if (G.inCave && Math.random() < dt * 5) caveDust(6, pl.position.x, pl.position.z, 6);
  if (c.roared < T.roarAtSecs.length && t >= T.roarAtSecs[c.roared]) { const big = c.roared === 0; c.roared++; emit(src.x, src.z, 220, big ? 2 : 1.5, (a, o, tt) => sRoar(a, o, tt, 1.2), 4); }
  if (!c.banner && t > 0.5) {
    c.banner = true; const sub = E.text.sub[c.reason] || E.text.sub.debug;
    S.banner.innerHTML = E.text.banner + '<div style="font:600 clamp(14px,1.7vw,22px)/1.4 ui-sans-serif,system-ui,sans-serif;letter-spacing:.06em;color:#ffd0c0;text-shadow:0 2px 6px #000;margin-top:14px">' + sub + "<br>" + E.text.where + "</div>"; S.banner.style.opacity = "1";
  }
  if (c.banner && t > T.bannerSecs && S.banner.style.opacity === "1") S.banner.style.opacity = "0";
  if (t >= E.emergeDelaySecs) { // the Warden walks out of the cave now: warden.js builds it (isWardenFree), here is the sound and dust at the cave mouth
    S.cine = null; const sp = emergeSpot();
    if (sp) { emit(sp.x, sp.z, 200, 1.8, (a, o, tt) => sRoar(a, o, tt, 1), 4); C.burst(sp.x, C.islandHeight(sp.x, sp.z) + 1, sp.z, 0x7a6548, 40); }
  }
}

// ── the stone door ───────────────────────────────────────────────────────────────────────────────────────
export function doorLabel() {
  if (S.stage === "escaped") return E.text.doorBroken;
  if (!E.rules.onDoor) return CT.door;
  return S.doorConfirm > S.clock ? E.text.doorForce : E.text.doorLabel;
}
export function doorInteract() {
  const G = C.G;
  if (S.stage === "escaped") { C.pushToast(E.text.doorBroken, true); return; }
  if (!E.rules.onDoor) { C.pushToast(CT.doorText, true); C.playTone({ freq: 120, type: "square", duration: 0.2, gain: 0.12, slideTo: 90 }); return; }
  if (S.doorConfirm > S.clock) { // second press: force it
    S.doorConfirm = 0; G.dbgReason = "door";
    C.send({ type: "action", action: { type: "warden_door" } });
    shakeDoor(1.2, 0.12); C.playNoiseBurst({ duration: 0.4, filterType: "lowpass", freq: 300, q: 0.5, gain: 0.3 });
    return;
  }
  S.doorConfirm = S.clock + E.doorConfirmSecs; C.pushToast(E.text.doorWarn, true);
  shakeDoor(1.0, 0.07); setDoorGlow(0.9); emit(C.player.position.x, C.player.position.z, 5, 1, (a, o, t) => { sGrowl(a, o, t, 1.2); sThump(a, o, t, 1.1); }, 2);
  camShake(0.12, 500);
}

// ── per frame ────────────────────────────────────────────────────────────────────────────────────────────
export function updateWardenStory(dt) {
  if (!C) return;
  const G = C.G, v = G.view;
  if (!v) return; // no state from the server yet
  if (v.gameOver || v.win || G.menuMode) { if (S.built || S.cine || S.flash) resetWardenStory(); return; }
  if (G.paused || G.escaping) return;
  if (dt > 0.1) dt = 0.1;
  S.clock += dt;
  const stage = stageNow(), pl = C.player; if (!pl) return;
  // stage changes: the escape scene plays only when the stage turns to "escaped" while you are playing (never on a refresh / new game)
  if (stage !== S.stage) {
    const prev = S.stage; S.lastStage = prev; S.stage = stage;
    if (stage === "escaped" && prev && prev !== "escaped" && !S.noCine) startCine(v.wardenEscapeReason || G.dbgReason || "debug");
    else if (stage === "escaped") breakDoor(false);
    if (stage !== "escaped") { S.noCine = false; S.cine = null; if (S.flash) S.flash.style.opacity = "0"; if (S.banner) S.banner.style.opacity = "0"; }
  }
  if (S.built) showProps(v.day, S.stage === "escaped");
  if (S.cine) updateCine(dt);
  if (S.stage === "escaped") { if (S.eyes && S.eyes.grp.visible) S.eyes.grp.visible = false; return; } // the Warden itself (warden.js) takes over
  updateCaveSigns(dt, v);
  if (!G.inCave) updateIsland(dt, v);
  updateEyes(dt, v);
}

function dayK(v) { return 1 + 0.3 * (Math.min(v.day, 6) - 1); } // everything gets more frequent and louder as the days pass
function updateCaveSigns(dt, v) {
  const G = C.G, pl = C.player, CA = A.cave, di = doorInfo(), k = dayK(v), px = pl.position.x, pz = pl.position.z;
  if (di && !di.broken) setDoorGlow(Math.min(0.85, CA.redGlow.base + CA.redGlow.strengthPerDay * (v.day - 1)));
  if (G.inCave) {
    const at3 = G.inCave === "cave3", dd = di && at3 ? Math.hypot(di.x - px, di.z - pz) : 999;
    if (at3 && di && !di.broken) {
      if (S.clock >= S.nextDoorShake) { // the door shakes, dust falls, something thumps behind it
        S.nextDoorShake = S.clock + rr(CA.doorShakeEverySecs) / k;
        shakeDoor(CA.doorShakeSecs, CA.doorShakeMag * (0.8 + 0.25 * v.day));
        emit(di.x, di.z, 70, 0.9, (a, o, t) => { sThump(a, o, t, 1); if (Math.random() < 0.5) sThump(a, o, t + 0.42, 0.7); }, 2);
        if (dd < 40) { camShake(0.07 * clamp01(1 - dd / 40) + 0.015, 450); caveDust(CA.dustCount, px, pz, 5); }
      }
      if (S.clock >= S.nextScratch) { S.nextScratch = S.clock + rr(CA.scratchEverySecs) / k; emit(di.x, di.z, 60, 0.7, (a, o, t) => sScratch(a, o, t, 1), 2); }
      if (S.clock >= S.nextGrowl) { S.nextGrowl = S.clock + rr(CA.growlEverySecs) / k; emit(di.x, di.z, 80, 0.8 + 0.1 * v.day, (a, o, t) => sGrowl(a, o, t, 1), 3); }
    } else if (G.inCave === "cave2") { // the deep cave: far-off knocking and scratching, now and then a little dust
      if (S.clock >= S.nextScratch) { S.nextScratch = S.clock + rr(CA.scratchEverySecs) * 1.4 / k; emit(px + 20, pz, 60, 0.55, (a, o, t) => { sScratch(a, o, t, 1); }, 2); }
      if (S.clock >= S.nextDust) { S.nextDust = S.clock + rr(CA.dustEverySecs) / k; caveDust(Math.floor(CA.dustCount * 0.6), px, pz, 5); emit(px, pz, 30, 0.35, (a, o, t) => sThump(a, o, t, 0.6), 1); }
    }
  } else {
    // on the island near a cave mouth: growls and scratching drifting out of the rock
    for (const en of ZN.entrances) {
      const d = Math.hypot(en.x - px, en.z - pz); if (d > CA.island.range) continue;
      const cliffs = en.key === "cliffs";
      if (cliffs && S.clock >= S.nextIsleGrowl) { S.nextIsleGrowl = S.clock + rr(CA.island.growlEverySecs) / k; emit(en.x, en.z, CA.island.range, 0.75 + 0.08 * v.day, (a, o, t) => sGrowl(a, o, t, 0.9), 3); }
      if (S.clock >= S.nextIsleScratch) { S.nextIsleScratch = S.clock + rr(CA.island.scratchEverySecs) / k; emit(en.x, en.z, CA.island.range * 0.7, 0.5, (a, o, t) => sScratch(a, o, t, 0.8), 2); }
    }
  }
}
function updateIsland(dt, v) {
  const pl = C.player, I = A.island, G = C.G, en = cliffsEntrance();
  // distant roars on the stirring nights
  if (S.stage === "stirring" && v.isNight && en && S.clock >= S.nextRoar) {
    S.nextRoar = S.clock + rr(I.roars.everySecs) / (1 + 0.1 * (v.day - 4));
    if (S.clock > 8) emit(en.x, en.z, 240, I.roars.gain * (0.8 + 0.1 * (v.day - 4)), (a, o, t) => sRoar(a, o, t, 0.8), 4);
  }
  // birdsong by day; from day 4 it dies away suddenly, now and then
  const daylight = !v.isNight && v.weather !== "storm";
  if (S.nextSilence === 0) S.nextSilence = S.clock + rr(I.birds.silentEverySecs);
  if (S.stage === "stirring" && v.day >= I.birds.silentAfterDay && S.clock >= S.nextSilence && S.clock >= S.silentUntil) {
    S.silentUntil = S.clock + rr(I.birds.silentSecs); S.nextSilence = S.silentUntil + rr(I.birds.silentEverySecs);
    if (daylight) emit(pl.position.x, pl.position.z, 5, 0.6, (a, o, t) => { for (let i = 0; i < 7; i++) nz(a, o, t + i * 0.07, { type: "highpass", freq: 1800, q: 0.7, dur: 0.12, gain: 0.25, attack: 0.01 }); }, 1); // a flurry of wings, then nothing
  }
  if (daylight && S.clock >= S.silentUntil && S.clock >= S.nextBird) {
    S.nextBird = S.clock + rr(I.birds.everySecs);
    const a = Math.random() * 6.28, d = rnd(12, 40);
    emit(pl.position.x + Math.cos(a) * d, pl.position.z + Math.sin(a) * d, 60, 1, (au, o, t) => sBird(au, o, t, I.birds.gain / 0.05 * 0.35), 1);
  }
  void dt; void G;
}

export function skipCine() { // ?debug=1 only: no escape scene for the next escape (and end the one that is playing)
  S.noCine = true; S.cine = null; if (S.flash) S.flash.style.opacity = "0"; if (S.banner) S.banner.style.opacity = "0";
}
export function storyDebug() {
  return { stage: S.stage, free: isWardenFree(), cine: S.cine ? +S.cine.t.toFixed(1) : null, props: S.props.length, visible: S.props.filter((p) => p.obj.visible).length, byKind: S.props.reduce((o, p) => { o[p.kind] = (o[p.kind] || 0) + (p.obj.visible ? 1 : 0); return o; }, {}), silentLeft: Math.max(0, +(S.silentUntil - S.clock).toFixed(1)), eyes: !!(S.eyes && S.eyes.grp.visible) };
}
export function debugStoryTrigger(what) { // ?debug=1 only
  const v = C.G.view, en = cliffsEntrance(), pl = C.player;
  if (what === "roar" && en) emit(en.x, en.z, 400, 2, (a, o, t) => sRoar(a, o, t, 1.2), 4);
  else if (what === "growl" && en) emit(pl.position.x + 4, pl.position.z, 100, 1.5, (a, o, t) => sGrowl(a, o, t, 1.2), 3);
  else if (what === "eyes") { S.nextEyes = 0; const keep = S.stage; S.stage = "stirring"; const day = v.day; v.day = Math.max(day, 5); const nt = v.isNight; v.isNight = true; updateEyes(0.016, v); v.isNight = nt; v.day = day; S.stage = keep; }
  else if (what === "silence") { S.silentUntil = S.clock + 30; }
  else if (what === "shake") shakeDoor(1.5, 0.1);
  return storyDebug();
}
