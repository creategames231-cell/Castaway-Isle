// ── Day 7: the Hollow Warden ─────────────────────────────────────────────────────────────────────────────
// One territorial guardian, built only from Three.js primitives (no model file). Everything Warden-specific lives in this file and in
// BALANCE.warden. client.js only: calls initWarden(ctx) once, updateWarden(dt) after updateCreatures(dt), resetWarden() wherever the
// world / creatures are cleared, and iterates ctx.radar next to creatures[] / guards[] for the minimap + threat arrow.
//
// The Warden is NOT in creatures[] / guards[]: those lists are one-hit-killable. It is in ctx.radar only while it is awake.
// The cache is pushed into the game's ammoBoxes list, so pickup, prompt, minimap icon and the +ammo reward all use the existing
// "pickup_ammo" action. All timing uses performance.now() timestamps checked in update (no setTimeout / setInterval to leak).
import * as THREE_NS from "three";
import { BALANCE, wardenStageFor } from "/js/core/balance.js";
import { ZN, solidAtPoint, solidBetween } from "/js/world/terrain.js";
import { CAVE, doorInfo, shakeDoor, setDoorGlow, breakDoor, caveDust, cavePoint } from "/js/world/caves.js";
import { GLTFLoader } from "https://unpkg.com/three@0.160.0/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "https://unpkg.com/three@0.160.0/examples/jsm/utils/SkeletonUtils.js";
import { createHealthBar } from "/js/entities/healthbar.js";
import { PHONE, shrinkTextures } from "/js/entities/zombie-models.js";

const W = BALANCE.warden;
// The Warden's body is the zombie boss model (public/models/zombies/boss.glb, a Mixamo-rigged mesh with one walking clip). It walks with that clip (the clip time follows the
// walking phase, so the stomps land on its footfalls) and the wind-up / strike / stagger / fall are bones turned on top of it. Until the file has loaded (or if it cannot be
// loaded) the old primitive body below is used, so the Warden always exists.
const BOSS = { url: "/models/zombies/boss.glb", height: 5.0, step: 0.74, t0: 0.5, passing: 0.51, naturalSpeed: 2.0, maxRate: 2.3, bright: 1.5, glowSelf: 0.18, windArm: 2.5, strikeArm: 0.9, tpl: null, failed: false, started: false }; // (step / t0 / passing: the clip has a footfall every 0.74 s, the first at 0.5 s, and its legs pass each other half a step later)
function loadBoss(THREE) {
  if (BOSS.started) return; BOSS.started = true;
  new GLTFLoader().load(PHONE ? "/models/zombies/lite/boss.glb" : BOSS.url, async (g) => {
    if (PHONE) await shrinkTextures(g.scene, 512); // (phones: a quarter of the texture memory)
    g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false; for (const m of [].concat(o.material)) { m.metalness = 0; m.metalnessMap = null; m.roughness = Math.max(m.roughness, 0.85); m.roughnessMap = null; m.color.setScalar(BOSS.bright); if (m.map) { m.emissiveMap = m.map; m.emissive.setScalar(BOSS.glowSelf); } } } }); // (no environment map in the game: a metallic material would render black; the texture is lifted so it reads as it does in a viewer)
    BOSS.tpl = { scene: g.scene, clip: g.animations[0] || null }; void THREE;
  }, undefined, () => { BOSS.failed = true; });
}
// The boss, far below the world: client.js puts it in the scene during the loading screen's warm-up (shader compile + one throw-away frame), so the first frame it is really drawn,
// when it walks out of the cave, does not stall the game. Its materials are shared with the real one and never disposed here, so the programs stay.
export function wardenWarmGroup() {
  if (!BOSS.tpl) return null;
  const hold = new THREE_NS.Group(); hold.position.set(0, -4000, 0); hold.add(SkeletonUtils.clone(BOSS.tpl.scene)); return hold;
}
// A standing copy of the boss for the ending: the Hollow Warden watching the car drive away. null until the model has arrived (the caller leaves it out). Posed with its legs passing, no animation.
export function wardenWatcherModel() {
  if (!BOSS.tpl) return null;
  const model = SkeletonUtils.clone(BOSS.tpl.scene); model.scale.setScalar(BOSS.height); // (the model is one unit tall: the root of the real Warden is scaled by BOSS.height / k and then by k)
  if (BOSS.tpl.clip) { const mixer = new THREE_NS.AnimationMixer(model), act = mixer.clipAction(BOSS.tpl.clip); act.play(); act.time = BOSS.passing; act.timeScale = 0; mixer.update(0); }
  const g = new THREE_NS.Group(); g.add(model); g.userData.noCull = true; return g;
}
// states: PATROL (roams the land along a waypoint loop, spots the player by sight / hearing), ALERT (spotted, grace period),
// STALK (hunts the player), WINDUP (900 ms telegraph), STRIKE (claw sweep, one hit check), COOLDOWN (backs away, no attacks), DEAD
const DEAD = "dead", PATROL = "patrol", ALERT = "alert", STALK = "stalk", WINDUP = "windup", STRIKE = "strike", COOLDOWN = "cooldown";
const THROW = "throw"; // it winds up and throws a spike trap from its hand (see "the spike trap" below)
const SEARCH = "search", CHECK = "check", POUND = "pound", GUARD = "guard", EMERGE = "emerge", GRAB = "grab"; // GRAB: it holds the player in its hand, lifts, and throws // the hunt states: see the comment above updateWarden()

let C = null; // ctx from client.js
let S = blank(); // all mutable state; replaced wholesale by resetWarden()

function blank() {
  return {
    built: false, banner: false, state: PATROL, wps: [], wpi: 0, pauseUntil: 0, stuck: 0, lostTimer: 0, enterAt: 0, graceUntil: 0, nextAttackAt: 0, hitDone: false, atk: "slam", forceAtk: null, grabbing: false, released: false, gl: 0, gt: 0, vs: 0, dy: 0, prevYaw: undefined, hitAt: -1e9, playerNeck: null, bar: null,
    cx: 0, cz: 0, root: null, rig: null, clues: null, cache: null, entry: null, res: null,
    posture: 0, postureTarget: 0, wind: 0, strike: 0, phase: 0, lastStep: 0, moving: false, curSpeed: 0, yaw: 0, eye: 0, red: 0,
    aura: null, dust: null, dustAcc: 0, heartCount: 0, nextHeartAt: 0, heartStage: 0, huntToasted: false,
    cacheDone: false, enraged: false, enrageUntil: 0, nextHumAt: 0, nextBeatAt: 0, beatStage: 0, inRadar: false,
    bane: null, baneRes: null, baneTried: false, hunting: false, hp: W.health, stagger: 0, shrugAt: 0, baneHinted: false,
    known: null, seenAt: -1e9, suspect: -1, checked: {}, searchPts: null, searchI: 0, searchEnd: 0, scanUntil: 0, roamT: null, nextRoamAt: 0, caveIgnore: false,
    guardUntil: 0, guardSpot: null, wasUnderground: false, checkSpot: null, inspectAt: 0, poundSpot: null, poundStart: 0, poundNext: 0, poundHits: 0, poundUp: false, tentUntil: 0,
    slowUntil: 0, blindUntil: 0, lure: null, lureToasted: false, flares: [], flareMat: null, flareTex: null, emerging: false, emergeUntil: 0,
    nextBreathAt: 0, exhaleAt: 0, exhaleV: 0, nextGrowlAt: 0, prevPx: null, prevPz: null, pspeed: 0, flinchAt: 0, D: null, sideSign: 1, stuckT: 0,
    nextTrapAt: 0, nextTrapRoll: 0, nextSpotAt: 0, trapReleased: false, throwAim: null, seenSpots: [], trapQueue: [], queueUntil: 0, proj: [], traps: [], held: null, trapSeq: 0,
  };
}

export function initWarden(ctx) {
  C = ctx;
  loadBoss(C.THREE);
  resetWarden();
  // ?warden=1 (client-side test only): the view the game sees says Day 7 + night. The server's day, timers and win rule are untouched.
  let flag = false;
  try { flag = new URLSearchParams(location.search).get(W.testParam) === "1"; } catch { /* no location */ }
  if (flag) {
    let cur = C.G.view;
    Object.defineProperty(C.G, "view", {
      configurable: true, enumerable: true, get() { return cur; },
      set(v) { cur = v ? Object.assign({}, v, { day: W.day, isNight: true, time: W.testTime, wardenStage: "escaped" }) : v; },
    });
    C.G.view = cur;
  }
}

export function resetWarden() {
  if (C) clearTraps(); // (thrown traps, the one in its hand, and a player caught in one)
  if (C && S.bane) {
    for (const b of [S.bane, S.bane2]) { if (!b) continue; C.scene.remove(b.mesh); const j = C.ammoBoxes.indexOf(b); if (j !== -1) C.ammoBoxes.splice(j, 1); }
    for (const R of S.baneRess || [S.baneRes]) { for (const g of R.geo) g.dispose(); for (const m of R.mat) m.dispose(); }
    S.baneRess = null; S.bane2 = null;
  }
  if (C) { C.G.hasBane = false; if (C.G.weapon === "bane") C.G.weapon = "gun"; C.G.wardenFear = 0; C.G.wardenAtmos = 0; C.G.shakeW = false; }
  if (C) for (const f of S.flares) { C.scene.remove(f.sp); f.sp.material.dispose(); }
  if (C && S.flareTex) { S.flareTex.dispose(); S.flareMat.dispose(); }
  if (C && S.dust) { C.scene.remove(S.dust.pts); }
  if (C && S.built) {
    C.scene.remove(S.root); C.scene.remove(S.clues); C.scene.remove(S.cache);
    removeFromRadar();
    const i = C.ammoBoxes.indexOf(S.entry); if (i !== -1) C.ammoBoxes.splice(i, 1);
    for (const g of S.res.geo) g.dispose();
    for (const m of S.res.mat) m.dispose();
    for (const t of S.res.tex) t.dispose();
    if (S.rig && S.rig.boss) { S.rig.boss.mixer.stopAllAction(); S.rig.boss.model.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) o.skeleton.dispose(); }); } // (the boss model's own bone texture; its geometry and textures are shared with the next one)
  }
  if (S.bar) { S.bar.dispose(); }
  if (C && S.grabbing) C.endSeize(); // (a new game / game over while it holds you)
  S = blank();
}

// ── shared geometries + materials (created once per spawn, disposed in resetWarden) ──────────────────────
function makeResources(THREE) {
  const geo = [], mat = [], tex = [];
  const Gm = (g) => { geo.push(g); return g; }, M = (m) => { mat.push(m); return m; };
  const limb = Gm(new THREE.CylinderGeometry(0.5, 0.34, 1, 6, 1)); limb.translate(0, -0.5, 0); // tapered, hangs down from its pivot
  const claw = Gm(new THREE.ConeGeometry(0.5, 1, 5)); claw.rotateX(Math.PI); claw.translate(0, -0.5, 0); // base at the pivot, tip down
  const vine = Gm(new THREE.PlaneGeometry(1, 1, 1, 2)); vine.translate(0, -0.5, 0);
  { const p = vine.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) * (y < -0.9 ? 0.3 : y < -0.4 ? 0.65 : 1)); } }
  const torso = Gm(new THREE.CylinderGeometry(0.34, 0.22, 1, 8, 4)); torso.translate(0, 0.5, 0);
  { const p = torso.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), z = p.getZ(i); if (z > 0) p.setZ(i, z * (1 - 0.3 * Math.exp(-((y - 0.45) * (y - 0.45)) / 0.06))); } torso.computeVertexNormals(); } // concave chest
  const rib = Gm(new THREE.TorusGeometry(0.3, 0.022, 4, 10, Math.PI)); rib.rotateX(Math.PI / 2); // half ring on the front
  const ball = Gm(new THREE.IcosahedronGeometry(1, 0)), box = Gm(new THREE.BoxGeometry(1, 1, 1)), cyl = Gm(new THREE.CylinderGeometry(0.22, 0.22, 7, 10, 1, true));
  const gemG = Gm(new THREE.OctahedronGeometry(0.12, 0)), groundG = Gm(new THREE.PlaneGeometry(1, 1));
  const bark = M(new THREE.MeshStandardMaterial({ color: 0x2a2418, roughness: 0.62, metalness: 0.06, flatShading: true })); // slightly wet sheen
  const dark = M(new THREE.MeshStandardMaterial({ color: 0x1c1810, roughness: 0.8, flatShading: true }));
  const moss = M(new THREE.MeshStandardMaterial({ color: 0x5a6b1f, roughness: 1, flatShading: true }));
  const lmoss = M(new THREE.MeshStandardMaterial({ color: 0x7d8c2a, roughness: 1, flatShading: true }));
  const bone = M(new THREE.MeshStandardMaterial({ color: 0xc9bc8a, roughness: 0.5, flatShading: true }));
  const vineM = M(new THREE.MeshStandardMaterial({ color: 0x4d5f1c, roughness: 0.9, side: THREE.DoubleSide }));
  const eye = M(new THREE.MeshBasicMaterial({ color: 0xff8020, fog: false }));
  const lantern = M(new THREE.MeshBasicMaterial({ color: 0x8a1c12 }));
  const wood = M(new THREE.MeshStandardMaterial({ color: 0x3d2f1e, roughness: 0.9, flatShading: true }));
  const metal = M(new THREE.MeshStandardMaterial({ color: 0x2a2a2a, metalness: 0.6, roughness: 0.5 }));
  const beamM = M(new THREE.MeshBasicMaterial({ color: 0x9dff4a, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide }));
  const gemM = M(new THREE.MeshBasicMaterial({ color: 0x9dff4a, fog: false }));
  const cv = document.createElement("canvas"); cv.width = cv.height = 64;
  const g2 = cv.getContext("2d"), gr = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.3, "rgba(255,200,150,0.6)"); gr.addColorStop(1, "rgba(255,120,60,0)"); // white-hot core; the sprite colour tints it amber / red
  g2.fillStyle = gr; g2.fillRect(0, 0, 64, 64);
  const glowTex = new THREE.CanvasTexture(cv); tex.push(glowTex);
  const glow = M(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true, color: 0xff8020 }));
  const soft = (inner, outer) => { const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"), q = x.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, inner); q.addColorStop(1, outer); x.fillStyle = q; x.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(c); tex.push(t); return t; };
  const auraM = M(new THREE.SpriteMaterial({ map: soft("rgba(4,3,5,0.95)", "rgba(4,3,5,0)"), transparent: true, depthWrite: false, opacity: W.aura.opacity }));
  const groundM = M(new THREE.MeshBasicMaterial({ map: soft("rgba(0,0,0,0.9)", "rgba(0,0,0,0)"), transparent: true, depthWrite: false, opacity: W.aura.groundOpacity }));
  const dustM = M(new THREE.PointsMaterial({ map: soft("rgba(255,255,255,1)", "rgba(255,255,255,0)"), size: W.dust.size, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
  const X = makeWardenAssets(THREE, { Gm, M, tex }); // textures + shared geometry for the creature body (the creature's look section below)
  return { geo, mat, tex, groundG, g: { limb, claw, vine, torso, rib, ball, box, cyl, gemG, ...X.g }, m: { bark, dark, moss, lmoss, bone, vineM, eye, lantern, wood, metal, beamM, gemM, glow, auraM, groundM, dustM, ...X.m } };
}

// ── the creature's look (was warden-model.js) ────────────────────────────────────────────────────────────────────────────────
// The Hollow Warden's look: bark-scaled hide, reptilian skull with an open fanged maw, twig crown, mossy shoulders, long clawed arms.
// Modelled on public/assets/hallow warden.png. Pure visuals: warden.js owns the rig animation (pose), AI, sounds and hit tests, and this file only
// fills the same pivots (hips, torso, neck, legs[].thigh/knee, arms[].sh/el, vines, eyes, glows) with detailed meshes. Textures are drawn on small
// canvases (no downloads); geometry is shared and lumpy (noise-displaced) so it reads as organic from every angle.

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const canvas = (w, h = w) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

// ── textures ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function skinTextures(THREE, tex) {
  const N = 256, r = rng(7), alb = canvas(N), hgt = canvas(N), a = alb.getContext("2d"), h = hgt.getContext("2d");
  a.fillStyle = "#1d1912"; a.fillRect(0, 0, N, N); h.fillStyle = "#1c1c1c"; h.fillRect(0, 0, N, N);
  const offs = [-N, 0, N];
  const wrap = (x, y, rad, fn) => { for (const dx of offs) for (const dy of offs) { const X = x + dx, Y = y + dy; if (X > -rad && X < N + rad && Y > -rad && Y < N + rad) fn(X, Y); } };
  const poly = (c, x, y, rad, jit) => { c.beginPath(); jit.forEach((j, i) => { const an = (i / jit.length) * 6.2832, rr = rad * j; const px = x + Math.cos(an) * rr, py = y + Math.sin(an) * rr * 0.8; if (i) c.lineTo(px, py); else c.moveTo(px, py); }); c.closePath(); };
  for (let i = 0; i < 300; i++) { // cracked scale plates
    const x = r() * N, y = r() * N, rad = 6 + r() * 15, tone = r(), jit = Array.from({ length: 6 + ((r() * 3) | 0) }, () => 0.75 + r() * 0.35);
    wrap(x, y, rad * 1.2, (X, Y) => {
      a.fillStyle = "hsl(" + (28 + tone * 22) + "," + (16 + tone * 16) + "%," + (17 + tone * 20) + "%)"; poly(a, X, Y, rad, jit); a.fill();
      a.strokeStyle = "rgba(5,4,2,.85)"; a.lineWidth = 2; a.stroke();
      a.strokeStyle = "rgba(160,140,100,.10)"; a.lineWidth = 1; poly(a, X - 1, Y - 1, rad * 0.85, jit); a.stroke();
      h.fillStyle = "rgb(" + (95 + tone * 90) + "," + (95 + tone * 90) + "," + (95 + tone * 90) + ")"; poly(h, X, Y, rad, jit); h.fill();
      h.strokeStyle = "#000"; h.lineWidth = 3; h.stroke();
    });
  }
  for (let i = 0; i < 16; i++) { const x = r() * N, y = r() * N, rad = 12 + r() * 26; wrap(x, y, rad, (X, Y) => { const g = a.createRadialGradient(X, Y, 0, X, Y, rad); g.addColorStop(0, "rgba(86,112,34,.62)"); g.addColorStop(1, "rgba(86,112,34,0)"); a.fillStyle = g; a.fillRect(X - rad, Y - rad, rad * 2, rad * 2); }); } // moss in the creases
  for (let i = 0; i < 46; i++) { // fine cracks
    let x = r() * N, y = r() * N, an = r() * 6.28; a.strokeStyle = "rgba(0,0,0,.6)"; h.strokeStyle = "#000"; a.lineWidth = 1; h.lineWidth = 1.5; a.beginPath(); h.beginPath(); a.moveTo(x, y); h.moveTo(x, y);
    for (let k = 0; k < 7; k++) { an += (r() - 0.5) * 1.2; x += Math.cos(an) * 7; y += Math.sin(an) * 7; a.lineTo(x, y); h.lineTo(x, y); } a.stroke(); h.stroke();
  }
  for (let i = 0; i < 2600; i++) { a.fillStyle = "rgba(" + (r() < 0.5 ? "0,0,0" : "150,130,90") + "," + (0.04 + r() * 0.1) + ")"; a.fillRect(r() * N, r() * N, 1 + r() * 1.5, 1 + r() * 1.5); }
  const hd = h.getImageData(0, 0, N, N).data, nrm = canvas(N), rgh = canvas(N), nc = nrm.getContext("2d"), rc = rgh.getContext("2d");
  const ni = nc.createImageData(N, N), ri = rc.createImageData(N, N), H = (x, y) => hd[(((y + N) % N) * N + ((x + N) % N)) * 4];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) / 255, dy = (H(x, y + 1) - H(x, y - 1)) / 255, k = 2.6, l = Math.hypot(dx * k, dy * k, 1), o = (y * N + x) * 4;
    ni.data[o] = (-dx * k / l * 0.5 + 0.5) * 255; ni.data[o + 1] = (dy * k / l * 0.5 + 0.5) * 255; ni.data[o + 2] = (1 / l * 0.5 + 0.5) * 255; ni.data[o + 3] = 255;
    const rv = 235 - H(x, y) * 0.45; ri.data[o] = ri.data[o + 1] = ri.data[o + 2] = rv; ri.data[o + 3] = 255;
  }
  nc.putImageData(ni, 0, 0); rc.putImageData(ri, 0, 0);
  const mk = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; tex.push(t); return t; };
  return { map: mk(alb, true), normalMap: mk(nrm, false), roughnessMap: mk(rgh, false) };
}
function mossTexture(THREE, tex) {
  const N = 128, r = rng(21), c = canvas(N), x = c.getContext("2d");
  x.fillStyle = "#4b5e1a"; x.fillRect(0, 0, N, N);
  for (let i = 0; i < 260; i++) { x.fillStyle = "hsla(" + (68 + r() * 28) + "," + (38 + r() * 30) + "%," + (14 + r() * 26) + "%," + (0.25 + r() * 0.5) + ")"; x.beginPath(); x.arc(r() * N, r() * N, 2 + r() * 7, 0, 6.28); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; tex.push(t); return t;
}
function vineTexture(THREE, tex) { // hanging moss strands on a transparent card (alpha-tested)
  const W = 64, Hh = 128, r = rng(33), c = canvas(W, Hh), x = c.getContext("2d");
  for (let s = 0; s < 7; s++) {
    const bx = 6 + s * 8.5 + r() * 3, len = 60 + r() * 62; x.strokeStyle = "hsl(" + (74 + r() * 18) + ",45%," + (18 + r() * 14) + "%)"; x.lineCap = "round";
    for (let y = 0; y < len; y += 3) { x.lineWidth = Math.max(1.2, 4.2 * (1 - y / len)); x.beginPath(); x.moveTo(bx + Math.sin(y * 0.09 + s) * 2, y); x.lineTo(bx + Math.sin((y + 3) * 0.09 + s) * 2, y + 3.5); x.stroke(); }
    for (let k = 0; k < 6; k++) { const y = r() * len, px = bx + Math.sin(y * 0.09 + s) * 2; x.fillStyle = "hsl(" + (78 + r() * 20) + ",50%," + (22 + r() * 16) + "%)"; x.beginPath(); x.ellipse(px + (r() - 0.5) * 6, y, 3, 2 + r() * 2, r() * 3, 0, 6.28); x.fill(); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; tex.push(t); return t;
}

// ── geometry helpers ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function lumpy(geo, amp, f, seed) { // push every vertex along its normal by a smooth pseudo-noise (same position = same push, so seams stay closed)
  geo.computeVertexNormals();
  const p = geo.attributes.position, n = geo.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = Math.sin(x * f + seed) * Math.sin(y * f * 1.3 + seed * 2) + Math.sin(z * f * 1.1 + seed * 3) * Math.sin(x * f * 0.7 + y * f * 0.5) + 0.5 * Math.sin((x + y + z) * f * 2.3 + seed);
    p.setXYZ(i, x + n.getX(i) * d * amp, y + n.getY(i) * d * amp, z + n.getZ(i) * d * amp);
  }
  geo.computeVertexNormals(); return geo;
}
function tint(THREE, geo, stops, tOf) { // vertex colours: stops = [[t, hex], ...]
  const p = geo.attributes.position, col = new Float32Array(p.count * 3), a = new THREE.Color(), b = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const t = clamp01(tOf(p.getX(i), p.getY(i), p.getZ(i)));
    let k = 0; while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const u = clamp01((t - stops[k][0]) / (stops[k + 1][0] - stops[k][0])); a.set(stops[k][1]); b.set(stops[k + 1][1]); a.lerp(b, u);
    col[i * 3] = a.r; col[i * 3 + 1] = a.g; col[i * 3 + 2] = a.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3)); return geo;
}

function makeWardenAssets(THREE, reg) {
  const { Gm, M, tex } = reg;
  const skinT = skinTextures(THREE, tex), mossT = mossTexture(THREE, tex), vineT = vineTexture(THREE, tex);
  skinT.map.repeat.set(1.6, 1.6); skinT.normalMap.repeat.set(1.6, 1.6); skinT.roughnessMap.repeat.set(1.6, 1.6);
  const skin = M(new THREE.MeshStandardMaterial({ map: skinT.map, normalMap: skinT.normalMap, normalScale: new THREE.Vector2(1.3, 1.3), roughnessMap: skinT.roughnessMap, roughness: 1, metalness: 0.04, color: 0xffffff }));
  const skinDk = M(new THREE.MeshStandardMaterial({ map: skinT.map, normalMap: skinT.normalMap, roughnessMap: skinT.roughnessMap, roughness: 1, metalness: 0.02, color: 0xb4ab98 })); // joints, plates in shadow
  const mossM = M(new THREE.MeshStandardMaterial({ map: mossT, roughness: 1, metalness: 0, color: 0xbfd070 }));
  const twig = M(new THREE.MeshStandardMaterial({ map: skinT.map, normalMap: skinT.normalMap, roughness: 0.9, color: 0xf2dfb0 }));
  const fang = M(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.05 }));
  const clawM = M(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.12 }));
  const mouth = M(new THREE.MeshStandardMaterial({ color: 0x3a0c0e, roughness: 0.35, metalness: 0, emissive: 0x120203 }));
  const socket = M(new THREE.MeshStandardMaterial({ color: 0x0b0906, roughness: 1 }));
  const vineM2 = M(new THREE.MeshStandardMaterial({ map: vineT, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 1, color: 0xc8d68a }));
  const sph = (rx, amp, f, seed, w = 18, hh = 13) => Gm(lumpy(new THREE.SphereGeometry(rx, w, hh), amp, f, seed));
  const lathe = (prof, amp, f, seed, seg = 14) => Gm(lumpy(new THREE.LatheGeometry(prof.map(([t, r]) => new THREE.Vector2(r, -t)).reverse(), seg), amp, f, seed)); // hangs down from its pivot
  const g = {
    lump: sph(1, 0.13, 4.5, 1), rock: sph(1, 0.24, 3, 4, 14, 10), skull: sph(1, 0.07, 6, 9, 22, 16),
    thigh: lathe([[0, 0.78], [0.12, 1], [0.35, 0.92], [0.6, 0.62], [1, 0.5]], 0.07, 4, 2), shin: lathe([[0, 0.8], [0.18, 0.7], [0.45, 0.48], [0.8, 0.55], [1, 0.6]], 0.06, 5, 3),
    arm: lathe([[0, 0.85], [0.14, 1], [0.4, 0.8], [0.75, 0.58], [1, 0.6]], 0.07, 4, 5), fore: lathe([[0, 0.75], [0.15, 0.95], [0.5, 0.7], [0.85, 0.52], [1, 0.62]], 0.06, 5, 6),
    finger: lathe([[0, 1], [0.5, 0.82], [1, 0.7]], 0.04, 6, 7, 8),
    claw: Gm(tint(THREE, (() => { const c = new THREE.ConeGeometry(0.075, 1, 7, 7); c.rotateX(Math.PI); c.translate(0, -0.5, 0); const p = c.attributes.position; for (let i = 0; i < p.count; i++) { const t = -p.getY(i); p.setZ(i, p.getZ(i) + 0.34 * t * t); p.setX(i, p.getX(i) * (1 + 0.5 * Math.sin(t * 3))); } c.computeVertexNormals(); return c; })(), [[0, 0x3d2018], [0.45, 0x7c5640], [0.8, 0xc4b08a], [1, 0xefe6c8]], (x, y) => -y)),
    fang: Gm(tint(THREE, (() => { const c = new THREE.ConeGeometry(0.085, 1, 6, 4); c.rotateX(Math.PI); c.translate(0, -0.5, 0); const p = c.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + 0.12 * p.getY(i) * p.getY(i)); c.computeVertexNormals(); return c; })(), [[0, 0x6a4a30], [0.35, 0xd2c08a], [1, 0xf6efd2]], (x, y) => -y)),
    twig: Gm((() => { const c = new THREE.ConeGeometry(0.5, 1, 5, 3); c.translate(0, 0.5, 0); const p = c.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) + 0.12 * Math.sin(y * 4)); } return lumpy(c, 0.05, 7, 8); })()),
    vineCard: Gm((() => { const c = new THREE.PlaneGeometry(1, 1, 1, 2); c.translate(0, -0.5, 0); return c; })()),
  };
  return { g, m: { skin, skinDk, mossM, twig, fang, clawM, mouth, socket, vineM2 } };
}

// ── the body ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Fills `rig` (hips, torso, neck, jaw, legs, arms, vines, eyes, glows, eyeBase) and attaches everything under `body`. Front is +z. Leg and arm
// segment lengths are the ones pose() relies on (0.8 each; arms 0.8 x the length multiplier).
function buildWardenBody(THREE, R, W, body, rig) {
  const { g, m } = R;
  const mk = (parent, geo, mat, x, y, z, sx, sy, sz) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.castShadow = true; o.receiveShadow = true; parent.add(o); return o; };
  const grp = (parent, x, y, z) => { const o = new THREE.Group(); o.position.set(x, y, z); parent.add(o); return o; };
  const rot = (o, x, y, z) => { o.rotation.set(x, y, z); return o; };
  const r = rng(99);
  const claw = (parent, x, y, z, len, rx, rz, ry = 0) => rot(mk(parent, g.claw, m.clawM, x, y, z, len, len, len), rx, ry, rz);
  const tooth = (parent, x, y, z, len, up, rz = 0) => { const t = mk(parent, g.fang, m.fang, x, y, z, len, len, len); t.rotation.set(up ? Math.PI : 0, 0, rz); return t; };
  const twigTree = (parent, x, y, z, rx, rz, len, thick, depth) => { // a branching twig; children sprout from the group, so the taper does not squash them
    const grpT = grp(parent, x, y, z); grpT.rotation.set(rx, 0, rz);
    mk(grpT, g.twig, m.twig, 0, 0, 0, thick, len, thick);
    if (depth > 0) for (const s of [-1, 1]) twigTree(grpT, 0, len * (0.5 + r() * 0.25), 0, (r() - 0.5) * 0.8, s * (0.5 + r() * 0.5), len * (0.6 + r() * 0.2), thick * 0.7, depth - 1);
    return grpT;
  };
  const mossAt = (parent, x, y, z, sx, sy, sz) => { const o = mk(parent, g.lump, m.mossM, x, y, z, sx, sy, sz); o.rotation.set(r() * 3, r() * 3, r() * 3); return o; };
  const vine = (parent, x, y, z, w, len, ph) => { const o = mk(parent, g.vineCard, m.vineM2, x, y, z, w, len, 1); o.userData.ph = ph; o.castShadow = false; rig.vines.push(o); return o; };

  // hips + legs: heavy thighs, bony knees, digitigrade clawed feet
  const hips = grp(body, 0, 1.4, 0); rig.hips = hips;
  mk(hips, g.lump, m.skin, 0, 0, 0, 0.36, 0.22, 0.27);
  for (const sx of [-1, 1]) {
    const thigh = grp(hips, sx * 0.27, -0.02, 0); mk(thigh, g.thigh, m.skin, 0, 0, 0, 0.27, 0.8, 0.29);
    mk(thigh, g.lump, m.skin, sx * 0.04, -0.2, 0.1, 0.17, 0.26, 0.17); // quad bulge
    mossAt(thigh, sx * 0.05, -0.12, -0.12, 0.13, 0.08, 0.1);
    const knee = grp(thigh, 0, -0.8, 0); mk(knee, g.lump, m.skinDk, 0, 0, 0.05, 0.14, 0.13, 0.15);
    const kspike = mk(knee, g.twig, m.twig, 0, 0.0, 0.1, 0.05, 0.16, 0.05); kspike.rotation.x = 1.2;
    mk(knee, g.shin, m.skin, 0, 0, 0, 0.17, 0.8, 0.19);
    const foot = grp(knee, 0, -0.8, 0); mk(foot, g.lump, m.skinDk, 0, 0.06, -0.02, 0.15, 0.1, 0.17); // heel
    mk(foot, g.lump, m.skin, 0, 0.04, 0.17, 0.15, 0.065, 0.24);
    for (let i = -1; i <= 1; i++) { mk(foot, g.lump, m.skin, i * 0.085, 0.035, 0.38, 0.045, 0.04, 0.12); claw(foot, i * 0.085, 0.04, 0.48, 0.3, -1.45, -i * 0.1); }
    claw(foot, 0, 0.1, -0.1, 0.24, 1.9, 0); // heel claw
    mossAt(foot, 0.0, 0.12, 0.08, 0.1, 0.05, 0.12);
    rig.legs.push({ thigh, knee, sx });
  }
  // torso: hunched, deep chest, visible ribs, spine ridge, big back hump
  const torso = grp(hips, 0, 0.1, 0); rig.torso = torso;
  mk(torso, g.lump, m.skin, 0, 0.33, 0.02, 0.32, 0.4, 0.26); // belly
  mk(torso, g.lump, m.skin, 0, 0.86, 0.02, 0.58, 0.4, 0.38); // chest
  mk(torso, g.rock, m.skinDk, 0, 1.0, -0.22, 0.46, 0.3, 0.3); // hump
  for (let i = 0; i < 4; i++) mk(torso, g.lump, m.skinDk, 0, 0.18 + i * 0.12, 0.2, 0.2 - i * 0.01, 0.026, 0.07).rotation.x = 0.15; // rib ridges on the belly
  for (const sx of [-1, 1]) { mk(torso, g.lump, m.skinDk, sx * 0.22, 0.88, 0.28, 0.2, 0.15, 0.1); } // pecs
  for (let i = 0; i < 8; i++) twigTree(torso, (r() - 0.5) * 0.14, 0.25 + i * 0.12, -0.2 - (i > 3 ? 0.1 : 0), -0.6 - i * 0.04, (r() - 0.5) * 0.4, 0.18 + (i > 3 ? 0.16 : 0.06) * r() + 0.04 * i, 0.1, i > 4 ? 1 : 0); // back spikes and twigs
  mossAt(torso, -0.3, 1.1, -0.1, 0.24, 0.1, 0.2); mossAt(torso, 0.34, 1.12, -0.05, 0.2, 0.09, 0.18); mossAt(torso, 0, 1.2, -0.25, 0.26, 0.1, 0.2);
  mossAt(torso, -0.25, 0.7, 0.3, 0.16, 0.1, 0.1); mossAt(torso, 0.2, 0.35, 0.22, 0.14, 0.08, 0.1);
  // arms: huge shoulders, long uneven limbs, big hands with four long curved claws
  for (const sx of [-1, 1]) {
    const L = sx < 0 ? W.arms.left : W.arms.right;
    mk(torso, g.rock, m.skinDk, sx * 0.62, 1.07, -0.02, 0.3, 0.22, 0.27); // pauldron
    mk(torso, g.lump, m.skin, sx * 0.6, 1.17, -0.02, 0.2, 0.12, 0.2);
    twigTree(torso, sx * 0.66, 1.2, -0.05, -0.3, sx * 0.55, 0.3, 0.06, 1);
    mossAt(torso, sx * 0.6, 1.2, 0.04, 0.24, 0.09, 0.2);
    const sh = grp(torso, sx * 0.64, 1.05, 0); mk(sh, g.arm, m.skin, 0, 0, 0, 0.21, 0.8 * L, 0.21);
    mk(sh, g.lump, m.skin, sx * 0.03, -0.25 * L, 0.04, 0.18, 0.22 * L, 0.18); // bicep
    const el = grp(sh, 0, -0.8 * L, 0); mk(el, g.lump, m.skinDk, 0, 0, -0.02, 0.15, 0.14, 0.15);
    const es = mk(el, g.twig, m.twig, 0, 0, -0.1, 0.05, 0.2, 0.05); es.rotation.x = -1.4;
    mk(el, g.fore, m.skin, 0, 0, 0, 0.15, 0.8 * L, 0.15);
    const hand = grp(el, 0, -0.8 * L, 0); mk(hand, g.lump, m.skinDk, 0, -0.04, 0, 0.19, 0.15, 0.12);
    for (let i = 0; i < 4; i++) {
      const fx = (i - 1.5) * 0.075, fl = 0.2 + (i === 1 || i === 2 ? 0.05 : 0);
      const f = mk(hand, g.finger, m.skinDk, fx, -0.07, 0.03, 0.04, fl, 0.04); f.rotation.set(-0.35, 0, (i - 1.5) * -0.08);
      const tipY = -0.07 - fl * Math.cos(0.35), tipZ = 0.03 + fl * Math.sin(0.35);
      claw(hand, fx, tipY, tipZ, 0.42 * W.arms.claw * (i === 1 || i === 2 ? 1.1 : 0.95), -0.25, (i - 1.5) * -0.08);
    }
    mk(hand, g.finger, m.skinDk, sx * 0.14, -0.04, 0.05, 0.04, 0.16, 0.04).rotation.set(-0.5, 0, sx * -0.9); // thumb
    claw(hand, sx * 0.2, -0.17, 0.12, 0.3, -0.6, sx * -0.9);
    mossAt(sh, sx * 0.04, -0.3 * L, -0.1, 0.13, 0.17, 0.11);
    rig.arms.push({ sh, el, sx });
  }
  // head: bony skull, long snout, open jaw full of fangs, antler-like twig crown, amber eyes
  const neck = grp(torso, 0, 1.14, 0.08); rig.neck = neck;
  mk(neck, g.lump, m.skin, 0, 0.0, -0.06, 0.2, 0.26, 0.22); // thick neck
  const head = grp(neck, 0, 0.16, 0.02); head.scale.setScalar(1.3);
  mk(head, g.skull, m.skin, 0, 0.2, -0.02, 0.22, 0.2, 0.27); // cranium
  mk(head, g.lump, m.skin, 0, 0.1, -0.16, 0.2, 0.17, 0.2); // back of the skull
  mk(head, g.skull, m.skin, 0, 0.14, 0.3, 0.13, 0.09, 0.3); // upper snout
  mk(head, g.lump, m.skinDk, 0, 0.19, 0.57, 0.1, 0.06, 0.07); // nose
  for (const sx of [-1, 1]) {
    mk(head, g.lump, m.socket, sx * 0.045, 0.2, 0.62, 0.02, 0.014, 0.014); // nostril
    mk(head, g.lump, m.skin, sx * 0.15, 0.09, 0.0, 0.08, 0.11, 0.16); // cheek
    mk(head, g.lump, m.skinDk, sx * 0.11, 0.29, 0.16, 0.1, 0.05, 0.13).rotation.z = -sx * 0.35; // heavy brow
    mk(head, g.lump, m.socket, sx * 0.115, 0.235, 0.2, 0.066, 0.06, 0.055); // eye socket
    const e = mk(head, g.lump, R.m.eye, sx * 0.122, 0.235, 0.228, W.eye.size * 0.55, W.eye.size * 0.42, W.eye.size * 0.55); e.castShadow = false; rig.eyes.push(e);
    const s = new THREE.Sprite(R.m.glow); s.position.copy(e.position).multiplyScalar(1.3).add(head.position); s.raycast = () => { }; s.renderOrder = 4; neck.add(s); // on the neck, not the head: the head is scaled up and the glow size is set in pose()
     rig.glows.push(s);
    for (let i = 0; i < 3; i++) mk(head, g.lump, m.skinDk, sx * (0.05 + i * 0.005), 0.21, 0.28 + i * 0.12, 0.03, 0.025, 0.04); // snout studs
  }
  mk(head, g.lump, m.mouth, 0, 0.065, 0.3, 0.1, 0.05, 0.29); // palate
  for (let i = 0; i < 8; i++) for (const sx of [-1, 1]) { const big = i === 4; tooth(head, sx * (0.097 - i * 0.002), 0.07, 0.1 + i * 0.062, big ? 0.24 : 0.09 + (i % 3) * 0.025, false, sx * 0.08); }
  for (let i = -2; i <= 2; i++) tooth(head, i * 0.034, 0.075, 0.585, 0.09 + (i === 0 ? 0.02 : 0), false);
  const jaw = grp(head, 0, 0.065, 0.0); rig.jaw = jaw;
  mk(jaw, g.skull, m.skin, 0, -0.045, 0.26, 0.1, 0.05, 0.28); // lower jaw
  mk(jaw, g.lump, m.skinDk, 0, -0.06, 0.5, 0.06, 0.045, 0.08); // chin
  mk(jaw, g.lump, m.mouth, 0, -0.012, 0.26, 0.065, 0.026, 0.2).rotation.x = 0.0; // tongue
  for (let i = 0; i < 7; i++) for (const sx of [-1, 1]) { const big = i === 5; tooth(jaw, sx * (0.075 - i * 0.002), -0.025, 0.14 + i * 0.054, big ? 0.21 : 0.075 + (i % 2) * 0.03, true, sx * -0.06); }
  for (let i = 0; i < 4; i++) twigTree(jaw, (i - 1.5) * 0.04, -0.1, 0.34 + i * 0.05, 2.4 + r() * 0.4, (r() - 0.5) * 0.5, 0.12, 0.05, 0); // thorny chin
  vine(jaw, 0.04, -0.06, 0.42, 0.1, 0.55, 2.0); vine(jaw, -0.05, -0.06, 0.3, 0.09, 0.45, 5.0);
  for (let i = 0; i < 11; i++) { // crown of twigs and branches
    const a = (i / 11) * 2 - 1, back = i % 2;
    twigTree(head, a * 0.17, 0.34 + 0.02 * back, -0.14 + 0.1 * (1 - Math.abs(a)), -0.4 - 0.3 * back - r() * 0.3, -a * (0.5 + r() * 0.6), 0.34 + 0.2 * r(), 0.11, 2);
  }
  mossAt(head, 0, 0.4, -0.05, 0.2, 0.08, 0.2); mossAt(head, -0.12, 0.34, -0.12, 0.13, 0.07, 0.12); mossAt(head, 0.13, 0.36, 0.0, 0.1, 0.06, 0.1); mossAt(head, 0, 0.32, -0.22, 0.17, 0.09, 0.14);
  vine(head, -0.2, 0.18, -0.12, 0.1, 0.7, 3.8); vine(head, 0.2, 0.2, -0.1, 0.09, 0.62, 1.3); vine(head, 0, 0.3, -0.25, 0.12, 0.8, 0.4);
  // dripping moss and tattered strands
  vine(torso, -0.3, 1.0, 0.3, 0.12, 0.9, 0.0); vine(torso, 0.25, 0.95, 0.3, 0.1, 0.75, 1.7); vine(torso, 0, 0.5, 0.26, 0.1, 0.7, 3.1); vine(torso, 0.1, 1.15, -0.4, 0.14, 1.0, 5.9); vine(torso, -0.2, 1.1, -0.4, 0.12, 0.9, 6.3);
  for (let i = 0; i < 5; i++) vine(hips, -0.3 + i * 0.15, 0.02, 0.2 - Math.abs(i - 2) * 0.03, 0.1, 0.55 + 0.1 * (i % 2), 4.4 + i * 0.9); // loincloth of moss
  vine(rig.arms[0].sh, -0.05, -0.2, 0.12, 0.12, 1.1, 5.2); vine(rig.arms[1].sh, 0.05, -0.15, 0.12, 0.1, 0.9, 0.9); vine(rig.arms[0].sh, 0.05, -0.8, -0.12, 0.1, 0.8, 2.7);
  rig.body = body;
}

// ── the creature: one Group, 55 meshes, ~3 m tall when upright (player ~1.8 m); front is +z ───────────────
function buildCreature(THREE, R) {
  const { g, m } = R;
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const rig = { legs: [], arms: [], vines: [], eyes: [], glows: [], eyeBase: m.eye.color.clone() };
  if (BOSS.tpl) buildBossBody(THREE, R, body, rig); // the boss model (above); the primitive body below is only the fallback when it could not be loaded
  else buildWardenBody(THREE, R, W, body, rig); // the detailed look lives in the creature's look section; the rig pivots below are what pose() animates
  // dark fog: soft black sprites orbiting the body + a pool of shadow on the ground (all in root space, so they scale with it)
  const aura = [];
  if (!rig.boss) for (let i = 0; i < W.aura.count; i++) { const s = new THREE.Sprite(m.auraM); s.raycast = () => { }; s.renderOrder = 1; root.add(s); aura.push({ s, a: (i / W.aura.count) * Math.PI * 2, r: 0.5 + (i % 3) * 0.28, y: 0.3 + (i * 0.37) % 2.9 }); }
  if (!rig.boss) { const ground = new THREE.Mesh(R.groundG, m.groundM); ground.rotation.x = -Math.PI / 2; ground.position.y = 0.04; ground.scale.setScalar(W.aura.groundSize); ground.renderOrder = 1; ground.raycast = () => { }; root.add(ground); } // (the boss keeps the model's own look: no dark fog, no pool of shadow, no glowing eyes)
  rig.aura = aura;
  return { root, rig };
}

function buildCache(THREE, R) {
  const { g, m } = R, c = new THREE.Group();
  const mk = (geo, mat, x, y, z, sx, sy, sz) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.scale.set(sx, sy, sz); c.add(o); return o; };
  mk(g.box, m.wood, 0, 0.2, 0, 0.7, 0.4, 0.46); mk(g.box, m.wood, 0, 0.45, 0, 0.74, 0.1, 0.5); mk(g.box, m.metal, 0, 0.3, 0, 0.76, 0.05, 0.52);
  mk(g.ball, m.moss, 0.15, 0.52, 0.05, 0.2, 0.08, 0.17);
  const beam = mk(g.cyl, m.beamM, 0, 3.6, 0, 1, 1, 1); beam.renderOrder = 2; beam.raycast = () => { };
  const gem = mk(g.gemG, m.gemM, 0, 1.4, 0, 1, 1, 1);
  c.userData.pickupGem = gem; c.userData.pickupBeam = beam; // client.js animatePickupBeam() animates these for every ammo box
  return c;
}

// the territory ring: a stake with a bone charm and a dim red lantern, every few metres around the edge
function buildClues(THREE, R, T) {
  const { g, m } = R, grp = new THREE.Group(), n = W.clues.count, H = W.clues.poleHeight, rad = W.territory.radius - W.clues.ringInset;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, x = T.cx + Math.cos(a) * rad, z = T.cz + Math.sin(a) * rad, h = C.islandHeight(x, z);
    if (h < W.territory.minLandHeight) continue;
    const s = new THREE.Group(); s.position.set(x, h, z); s.rotation.set((Math.random() - 0.5) * 0.2, 0, (Math.random() - 0.5) * 0.2);
    const pole = new THREE.Mesh(g.box, m.wood); pole.scale.set(0.07, H, 0.07); pole.position.y = H / 2; s.add(pole);
    const bn = new THREE.Mesh(g.claw, m.bone); bn.scale.set(0.05, 0.3, 0.05); bn.position.set(0.06, H - 0.15, 0); bn.rotation.z = 0.3; s.add(bn);
    const lt = new THREE.Mesh(g.ball, m.lantern); lt.scale.setScalar(0.06); lt.position.set(-0.07, H - 0.35, 0); s.add(lt);
    grp.add(s);
  }
  return grp;
}

// ── the hidden weapon: the Warden's Bane ──────────────────────────────────────────────────────────────────
// A pale-green blade stuck in the ground somewhere on the island. Not on the minimap and with no beam until the Warden starts
// hunting; then a beam + minimap icon appear so the player can still find it. Only this weapon can hurt the Warden.
let heldRes = null; // shared by the held blade and the one in the ground (never disposed: tiny, and reused across restarts)
export function createBaneHeld(THREE) {
  if (!heldRes) heldRes = {
    blade: new THREE.MeshStandardMaterial({ color: 0xdfffd0, emissive: 0x55ff33, emissiveIntensity: 0.9, roughness: 0.3, metalness: 0.4 }),
    hilt: new THREE.MeshStandardMaterial({ color: 0x2a2418, roughness: 0.8 }),
    bg: new THREE.BoxGeometry(0.07, 1.1, 0.02), hg: new THREE.BoxGeometry(0.05, 0.3, 0.05), gg: new THREE.BoxGeometry(0.3, 0.05, 0.06),
  };
  const g = new THREE.Group();
  const blade = new THREE.Mesh(heldRes.bg, heldRes.blade); blade.position.y = 0.85;
  const guard = new THREE.Mesh(heldRes.gg, heldRes.hilt); guard.position.y = 0.28;
  const hilt = new THREE.Mesh(heldRes.hg, heldRes.hilt); hilt.position.y = 0.1;
  g.add(blade, guard, hilt);
  return g;
}
function buildBane(THREE) {
  const geo = [], mat = [];
  const g = new THREE.Group();
  const blade = createBaneHeld(THREE); blade.rotation.z = 0.35; blade.position.y = -0.1; g.add(blade);
  const rockG = new THREE.IcosahedronGeometry(1, 0); geo.push(rockG);
  const rockM = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 1, flatShading: true }); mat.push(rockM);
  const rock = new THREE.Mesh(rockG, rockM); rock.scale.set(0.35, 0.18, 0.3); g.add(rock);
  const glowG = new THREE.SphereGeometry(0.3, 8, 6); geo.push(glowG);
  const glowM = new THREE.MeshBasicMaterial({ color: 0x66ff33, transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }); mat.push(glowM);
  const glow = new THREE.Mesh(glowG, glowM); glow.position.y = 0.5; glow.raycast = () => { }; g.add(glow);
  const beamG = new THREE.CylinderGeometry(0.2, 0.2, 7, 10, 1, true); geo.push(beamG);
  const beamM = new THREE.MeshBasicMaterial({ color: 0x66ff33, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide }); mat.push(beamM);
  const beam = new THREE.Mesh(beamG, beamM); beam.position.y = 3.6; beam.renderOrder = 2; beam.raycast = () => { }; beam.visible = false; g.add(beam);
  const gemG = new THREE.OctahedronGeometry(0.12, 0); geo.push(gemG);
  const gemM = new THREE.MeshBasicMaterial({ color: 0x66ff33, fog: false }); mat.push(gemM);
  const gem = new THREE.Mesh(gemG, gemM); gem.position.y = 1.7; gem.visible = false; g.add(gem);
  g.userData.pickupGem = gem; g.userData.pickupBeam = beam; // client animatePickupBeam() bobs / pulses them once revealed
  return { group: g, geo, mat };
}
const worldRng = (salt) => rng(((C.G.worldSeed | 0) ^ salt) | 0); // the same dice on both computers of a shared game (the world seed is the same)
function findBaneSite() {
  const B = W.bane, H = C.islandHeight, T = W.territory, rnd = worldRng(0x1b3a7c5);
  const far = (x, z, p, d) => !p || Math.hypot(x - p.x, z - p.z) >= d;
  const exit = C.boatSpot ? C.boatSpot.pos : null;
  for (let level = 0; level < 2; level++) {
    for (let i = 0; i < B.tries / 2; i++) {
      const a = rnd() * Math.PI * 2, r = (15 + rnd() * 43) * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (H(x, z) < T.minLandHeight) continue;
      if (Math.hypot(x - T.spawnX, z - T.spawnZ) < B.minFromSpawn) continue;
      if (level === 0) {
        let ok = true;
        for (const s of C.campSpots) if (!far(x, z, s.pos, B.campClear)) { ok = false; break; }
        if (ok) for (const ab of C.ammoBoxes) if (!far(x, z, ab.pos, B.itemClear)) { ok = false; break; }
        if (ok) for (const ar of C.artifacts) if (!far(x, z, ar.pos, B.relicClear)) { ok = false; break; }
        if (ok && (!far(x, z, exit, B.itemClear) || !far(x, z, C.gunPickup && C.gunPickup.pos, B.itemClear))) ok = false;
        if (!ok) continue;
      }
      return { x, z };
    }
  }
  return null;
}
// The Bane lies in ONE fixed place, the same in every game, one player or two: deep in the Hidden cave (the small cave behind the boulders; it takes the Heavy Rock Breaker to get in), in its north chamber.
const BANE_SPOT = { cave: "cave1", cell: [14, 3], entrance: "hidden", cell2: [17, 6] }; // (two players: a second Bane lies a little way off at cell2, one for each of them)
function baneInCave(slot = 0) { // → { x, z, mark } or null when this map has no Hidden cave (then it lies out in the open, as before)
  const p = cavePoint(BANE_SPOT.cave, slot ? BANE_SPOT.cell2 : BANE_SPOT.cell), en = ZN.entrances.find((e) => e.key === BANE_SPOT.entrance);
  return p && en ? { x: p.x, z: p.z, mark: { x: en.x + en.outX * 3, z: en.z + en.outZ * 3 } } : null; // (mark: where the map points once the hunt has started: the mouth of that cave)
}
// Easy has no Hidden cave: the Bane lies at the foot of the radio tower (the notes say so), a few steps to the side of the pad; a second one for the second player.
function baneByTower(slot) {
  const s = ZN.spots && ZN.spots.tower; if (!s) return null;
  const k = slot ? -1 : 1, x = s.x - s.iz * 5.5 * k, z = s.z + s.ix * 5.5 * k;
  return C.islandHeight(x, z) < W.territory.minLandHeight ? null : { x, z };
}
function spawnBane() {
  S.baneTried = true;
  spawnBaneAt(0);
  if (S.bane && C.G.seats && C.G.seats.length > 1 && !C.G.spectator) { const first = S.bane; spawnBaneAt(1); S.bane2 = S.bane; S.bane = first; } // two players: two Banes in the Hidden cave
}
function spawnBaneAt(slot) {
  const cave = baneInCave(slot), site = cave || baneByTower(slot) || findBaneSite(); if (!site) return;
  const R = buildBane(C.THREE), h = cave ? 0 : C.islandHeight(site.x, site.z);
  R.group.position.set(site.x, h, site.z); C.scene.add(R.group);
  if (cave) { const bm = R.group.userData.pickupBeam; bm.scale.y = 0.4; bm.position.y = 1.4; R.group.visible = false; } // (a shorter beam under the cave roof; it is drawn only while you are in that cave)
  (S.baneRess || (S.baneRess = [])).push(R); S.baneRes = R;
  S.bane = { mesh: R.group, pos: new C.THREE.Vector3(site.x, h, site.z), markAt: cave ? cave.mark : null, inCave: cave ? BANE_SPOT.cave : null, slot, taken: false, hidden: true, isBane: true, carry: "weapon", carryKey: "bane", label: W.bane.label, onTake: () => takeBane(slot) };
  C.ammoBoxes.push(S.bane); // existing pickup / prompt code handles it; hidden:true keeps it off the minimap until the hunt starts
  const owners = (C.G.view && C.G.view.baneTaken) || {};
  if (C.G.view && C.G.view.hasBane && (owners[slot] ? owners[slot] === C.G.you : slot === 0)) { // after a refresh the server still says you carry it: it is not lying out there again
    S.bane.taken = true; C.softHide(R.group); (C.G.carried || (C.G.carried = {})).bane = { mesh: R.group, dy: 0, item: S.bane };
  }
}
function takeBane(slot) {
  const two = C.G.seats && C.G.seats.length > 1 && !C.G.spectator;
  if (two && (((C.G.view && C.G.view.baneTaken) || {})[slot])) { C.pushToast("Your friend already took this one", true); return false; }
  C.send({ type: "action", action: two ? { type: "take_gear", item: "bane", slot } : { type: "take_gear", item: "bane" } }); C.G.weapon = "bane"; // the server keeps it (hasBane); the client mirrors it every frame
  C.playTone({ freq: 330, type: "triangle", duration: 0.5, gain: 0.3, slideTo: 880 });
  C.pushToast(W.bane.tookText, true);
}
function revealBane() {
  if (!S.bane || S.bane.taken || !S.bane.hidden) return;
  for (const b of [S.bane, S.bane2]) { if (!b) continue; b.hidden = false; b.mesh.userData.pickupBeam.visible = true; b.mesh.userData.pickupGem.visible = true; }
}

// called by client.js meleeAttack(): only the Bane hurts the Warden; spear / others just get a message
export function hitWarden(kind, fx, fz) {
  if (!C || !S.built || S.state === DEAD) return;
  const pl = C.player.position, rp = S.root.position, dx = rp.x - pl.x, dz = rp.z - pl.z, d = Math.hypot(dx, dz);
  if (d > W.bane.reach || d < 0.001 || (dx * fx + dz * fz) / d < W.bane.dot) return;
  const now = performance.now();
  if (kind !== "bane") { if (now - S.shrugAt > 2500) { S.shrugAt = now; C.pushToast(W.bane.shrugText, true); } return; }
  if (C.pair && C.pair.on() && !C.pair.owner()) { // the friend's computer runs the Warden: tell it, and show the blow here at once
    S.hitAt = now; C.floatText("-" + W.bane.damage, "#9dff4a", rp); C.playTone({ freq: 220, type: "square", duration: 0.1, gain: 0.3, slideTo: 90 });
    C.pair.evt("wh", { x: +pl.x.toFixed(1), z: +pl.z.toFixed(1) }); return;
  }
  S.hp = Math.max(0, S.hp - W.bane.damage); S.hitAt = now; S.stagger = now + W.bane.staggerMs; C.send({ type: "action", action: { type: "warden_hit" } }); // the server keeps its hp / death, so a refresh does not heal it
  C.floatText("-" + W.bane.damage, "#9dff4a", rp);
  C.playTone({ freq: 220, type: "square", duration: 0.1, gain: 0.3, slideTo: 90 });
  if (S.hp <= 0) { die(now); return; }
  if (!S.hunting) startHunt();
  if (S.state === PATROL || S.state === ALERT || S.state === WINDUP || S.state === SEARCH || S.state === CHECK || S.state === POUND) { shakeTent(S.poundSpot, false); S.known = { x: C.player.position.x, z: C.player.position.z, t: now }; S.seenAt = now; enter(STALK, now); } // a hit wakes it / breaks its attack
  S.nextAttackAt = Math.max(S.nextAttackAt, now + W.bane.rearmGraceMs);
}
export function friendHitWarden(x, z) { // (the computer that runs the Warden) the friend hit it with the Bane
  if (!C || !S.built || S.state === DEAD || !(x === x) || !(z === z)) return;
  const now = performance.now(), rp = S.root.position;
  S.hp = Math.max(0, S.hp - W.bane.damage); S.hitAt = now; S.stagger = now + W.bane.staggerMs; C.send({ type: "action", action: { type: "warden_hit" } });
  C.floatText("-" + W.bane.damage, "#9dff4a", rp);
  if (S.hp <= 0) { die(now); return; }
  if (!S.hunting) startHunt();
  if (S.state === PATROL || S.state === ALERT || S.state === WINDUP || S.state === SEARCH || S.state === CHECK || S.state === POUND) { shakeTent(S.poundSpot, false); S.known = { x, z, t: now }; S.seenAt = now; enter(STALK, now); }
  S.nextAttackAt = Math.max(S.nextAttackAt, now + W.bane.rearmGraceMs);
}
export function friendTookCache() { // (the computer that runs the Warden) the friend opened the cache: the same enraged chase as when it is opened here
  if (!C || !S.built || !S.entry || S.entry.taken) return;
  S.entry.taken = true; C.softHide(S.cache);
}
// ── the death cry (about 5 s): a loud roar that shakes with pain and falls away, a last breath, then the body hits the ground (stone, earth and grit). Built from the throat model below:
// a pulsed source with a little pitch jitter and a sub-octave, four moving formants (the mouth opening and closing), a breath of air and a chest thump; no clipping. Louder the closer you are.
let DEATHIR = null;
function sfxWardenDeath() {
  const au = C.getAudio && C.getAudio(); if (!au || !au.actx || !au.master || !au.noise) return;
  const c = au.actx, sr = c.sampleRate, rp = S.root ? S.root.position : null, pl = C.player;
  const dist = rp && pl ? Math.hypot(pl.position.x - rp.x, pl.position.z - rp.z) : 20, level = 0.3 + 0.7 * vol(dist, 110);
  if (!DEATHIR || DEATHIR.sr !== sr) { const n = Math.floor(sr * 3.4), ir = c.createBuffer(2, n, sr); for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); let lp = 0; for (let i = 0; i < n; i++) { const t = i / n, k = 0.9 - 0.78 * Math.min(1, t * 1.6), x = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.2); lp += (x - lp) * k; d[i] = lp * 1.6; } for (const [tm, a] of [[0.011, 0.5], [0.019, -0.4], [0.031, 0.35], [0.047, -0.3], [0.071, 0.25]]) d[Math.floor((tm + ch * 0.004) * sr)] += a; } const re = new Float32Array(48), im = new Float32Array(48); for (let h = 1; h < 48; h++) im[h] = 1 / Math.pow(h, 1.9); DEATHIR = { sr, ir, wave: c.createPeriodicWave(re, im) }; }
  const out = c.createGain(); out.gain.value = 0.7 * level; out.connect(au.master);
  const bus = c.createGain(); bus.connect(out); const wet = c.createGain(), rev = c.createConvolver(), vg = c.createGain(); wet.gain.value = 0.42; rev.buffer = DEATHIR.ir; vg.gain.value = 0.5; bus.connect(wet).connect(rev).connect(vg).connect(out);
  const now = c.currentTime, rnd = (a, b) => a + Math.random() * (b - a);
  const env = (pts, dest) => { const g = c.createGain(); g.gain.setValueAtTime(Math.max(pts[0][1], 0.0001), now + pts[0][0]); for (let i = 1; i < pts.length; i++) g.gain.linearRampToValueAtTime(Math.max(pts[i][1], 0.0001), now + pts[i][0]); g.connect(dest || bus); return g; };
  const nz = (type, f, f2, q, t, d, dest) => { const s = c.createBufferSource(), fl = c.createBiquadFilter(), t0 = now + t; s.buffer = au.noise; s.loop = true; fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f, t0); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t0 + d); s.connect(fl).connect(dest); s.start(t0, Math.random() * 2); s.stop(t0 + d + 0.1); return fl; };
  const osc = (type, f, f2, t, d, dest) => { const o = c.createOscillator(), t0 = now + t; o.type = type; o.frequency.setValueAtTime(f, t0); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + d); o.connect(dest); o.start(t0); o.stop(t0 + d + 0.1); };
  const pn = (p) => { const s = c.createStereoPanner(); s.pan.value = p; s.connect(bus); return s; };
  const hit = (t, d, type, f, f2, q, v, p) => nz(type, f, f2, q, t, d, env([[t, 0.0001], [t + 0.004, v], [t + d, 0.0001]], p === undefined ? bus : pn(p)));
  const voice = (t, d, f0, f1, v, o) => { // the throat
    const T0 = now + t, size = o.size || 1, out2 = env([[t, 0.0001], [t + d * (o.att || 0.14), v], [t + d * 0.62, v * 0.85], [t + d, 0.0001]]);
    const s = c.createOscillator(); s.setPeriodicWave(DEATHIR.wave); s.frequency.setValueAtTime(f0, T0); s.frequency.exponentialRampToValueAtTime(Math.max(20, f1), T0 + d);
    const sub = c.createOscillator(); sub.type = "triangle"; sub.frequency.setValueAtTime(f0 / 2, T0); sub.frequency.exponentialRampToValueAtTime(Math.max(10, f1 / 2), T0 + d);
    const mix = c.createGain(); s.connect(mix); const subg = c.createGain(); subg.gain.value = 0.45; sub.connect(subg).connect(mix);
    const jit = Math.min(o.jit === undefined ? 9 : o.jit, 25), ls = [s, sub];
    for (const r of [3.3, 7.9, 13.1, 5.2]) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = r * rnd(0.8, 1.25); lg.gain.value = jit * rnd(0.5, 1); l.connect(lg); lg.connect(s.detune); lg.connect(sub.detune); ls.push(l); }
    const gate = c.createGain(); gate.gain.value = 0.85; mix.connect(gate);
    for (const [r, dp] of [[o.rough, 0.09], [o.rough * 1.37, 0.05], [o.rough * 0.61, 0.04]]) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = r * rnd(0.9, 1.1); lg.gain.value = dp; l.connect(lg).connect(gate.gain); ls.push(l); }
    const ws = c.createWaveShaper(), cv = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; cv[i] = Math.tanh(x * 0.6) / Math.tanh(0.6); } ws.curve = cv; gate.connect(ws);
    const fm = 1 / size;
    for (const [a, b, q, gn] of [[380, 700, 9, 1.0], [820, 1150, 10, 0.75], [2400, 2000, 12, 0.1], [3300, 3000, 14, 0.04]]) { const bp = c.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = q; bp.frequency.setValueAtTime(a * fm, T0); bp.frequency.linearRampToValueAtTime(b * fm, T0 + d * 0.5); bp.frequency.linearRampToValueAtTime(a * fm * 1.05, T0 + d); const g = c.createGain(); g.gain.value = gn; ws.connect(bp).connect(g).connect(out2); }
    nz("bandpass", 1100 * fm, 0, 0.6, t, d, env([[t, 0.0001], [t + d * 0.2, v * 0.28 * Math.min(o.air, 1.2)], [t + d, 0.0001]]));
    const ch = c.createOscillator(); ch.type = "sine"; ch.frequency.setValueAtTime(f0 * 0.5, T0); ch.frequency.exponentialRampToValueAtTime(Math.max(12, f1 * 0.5), T0 + d); ch.connect(env([[t, 0.0001], [t + d * 0.15, v * 0.5], [t + d, 0.0001]])); ls.push(ch);
    for (const x of ls) { x.start(T0); x.stop(T0 + d + 0.1); }
  };
  voice(0, 1.0, 96, 70, 0.9, { size: 1.3, att: 0.05, rough: 30, air: 1.3 }); // the roar
  voice(0.95, 1.6, 74, 34, 0.65, { size: 1.35, rough: 20, jit: 55, air: 0.9 }); // it shakes and falls away
  nz("bandpass", 700, 1900, 0.7, 2.4, 0.5, env([[2.4, 0.0001], [2.75, 0.1], [2.9, 0.0001]])); // the last breath
  { // the body hits the ground: a knock that sets stone-like resonances ringing, a deep drop, grit and stones
    const t = 2.9; hit(t, 0.03, "lowpass", 2200, 300, 0.7, 0.8);
    for (const [f, q, dec, gn] of [[46, 32, 1.1, 1.0], [72, 30, 0.8, 0.85], [110, 28, 0.55, 0.6], [168, 24, 0.38, 0.4], [260, 20, 0.25, 0.25]]) nz("bandpass", f, 0, q, t, dec, env([[t, 0.0001], [t + 0.004, gn], [t + dec, 0.0001]]));
    osc("sine", 70, 20, t, 1.4, env([[t, 0.0001], [t + 0.008, 0.85], [t + 1.4, 0.0001]]));
    for (let i = 0; i < 22; i++) hit(t + 0.06 + rnd(0, 1.6), 0.05, "bandpass", rnd(500, 3200), 0, 4, rnd(0.04, 0.14), rnd(-0.8, 0.8));
    nz("bandpass", 1200, 250, 0.9, t + 0.05, 2.0, env([[t + 0.05, 0.0001], [t + 0.95, 0.14], [t + 2.05, 0.0001]]));
  }
  setTimeout(() => { try { out.disconnect(); } catch { /* already gone */ } }, 9000);
}
function die(now) {
  if (S.grabbing) { S.grabbing = false; C.endSeize(); } // it lets go: you fall
  S.state = DEAD; S.enterAt = now; S.hunting = false; S.enraged = false; S.root.userData.windupAt = 0; removeFromRadar();
  sfxWardenDeath();
  C.pushToast(W.bane.fallenText, true);
  C.registerKill();
}
function startHunt() { // from now on it chases the player anywhere on land; the Bane (beam + minimap icon) is revealed
  if (S.hunting || !W.hunt.enabled) return;
  S.hunting = true; revealBane();
  if (!S.huntToasted) { S.huntToasted = true; C.pushToast(W.huntText, true); }
  if (!C.G.hasBane && !S.baneHinted) { S.baneHinted = true; C.pushToast(S.bane && !S.bane.inCave && W.bane.hintOpen ? W.bane.hintOpen : W.bane.hint, true); }
}

// ── placement: one territory on the far side of the island, near the exit / relics, never on water or inside a shelter ring ──
function findTerritory() {
  const T = W.territory, R = T.radius, H = C.islandHeight, pl = C.player, rnd = worldRng(0x4d2e9f1);
  const land = (x, z) => H(x, z) >= T.minLandHeight;
  const far = (x, z, p, d) => !p || Math.hypot(x - p.x, z - p.z) >= d;
  const exit = C.boatSpot ? C.boatSpot.pos : null;
  let best = null, bestScore = Infinity;
  for (let level = 0; level < 4 && !best; level++) { // relax items -> relics -> exit standoff -> spawn distance, never the shelter / land rules
    for (let i = 0; i < T.tries / 4; i++) {
      const a = rnd() * Math.PI * 2, r = (22 + rnd() * 36) * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (!land(x, z)) continue;
      let ring = 0; for (let k = 0; k < T.ringSamples; k++) { const b = (k / T.ringSamples) * Math.PI * 2; if (land(x + Math.cos(b) * R, z + Math.sin(b) * R)) ring++; }
      if (ring < T.ringLandMin) continue;
      if (Math.hypot(x - T.spawnX, z - T.spawnZ) < (level < 3 ? T.minFromSpawn : R + 12)) continue;
      if (pl && !far(x, z, pl.position, T.minFromPlayer)) continue;
      let ok = true;
      for (const s of C.campSpots) if (!far(x, z, s.pos, R + C.SAFE_RADIUS)) { ok = false; break; } // every shelter ring stays outside the territory
      if (!ok) continue;
      if (S.bane && !far(x, z, S.bane.pos, R + W.bane.territoryClear)) continue; // the Bane never ends up inside the Warden's territory
      if (level < 2 && exit && !far(x, z, exit, R + T.exitStandoff)) continue;
      if (level >= 2 && exit && !far(x, z, exit, R * 0.6)) continue;
      if (level < 1) {
        for (const ab of C.ammoBoxes) if (!far(x, z, ab.pos, R + T.itemStandoff)) { ok = false; break; }
        if (ok && C.gunPickup && !far(x, z, C.gunPickup.pos, R + T.itemStandoff)) ok = false;
        if (!ok) continue;
      }
      if (level < 2) { for (const ar of C.artifacts) if (!far(x, z, ar.pos, R + T.relicStandoff)) { ok = false; break; } if (!ok) continue; }
      const score = exit ? Math.hypot(x - exit.x, z - exit.z) : -Math.hypot(x - T.spawnX, z - T.spawnZ); // as close to the exit as the rules allow
      if (score < bestScore) { bestScore = score; best = { cx: x, cz: z }; }
    }
  }
  return best;
}

// the patrol loop: land points around the island (roughly a ring), starting with the Warden's home
function buildWaypoints(T) {
  const P = W.patrol, H = C.islandHeight, out = [{ x: T.cx, z: T.cz }];
  const a0 = Math.atan2(T.cz, T.cx);
  for (let i = 1; i < P.waypoints; i++) {
    const a = a0 + (i / P.waypoints) * Math.PI * 2;
    for (let k = 0; k < 20; k++) {
      const r = (P.ringMin + Math.random() * (P.ringMax - P.ringMin)) * BALANCE.map.scale, x = Math.cos(a + (Math.random() - 0.5) * 0.3) * r, z = Math.sin(a + (Math.random() - 0.5) * 0.3) * r;
      if (H(x, z) >= W.territory.minLandHeight) { out.push({ x, z }); break; }
    }
  }
  return out;
}
function trySpawn() {
  if (!C.player) return false;
  const sp = S.forceT ? null : emergeSpot(); // freed: it walks out of the cliffs cave (this file owns the escape scene)
  const T = S.forceT || (sp ? { cx: sp.x, cz: sp.z } : findTerritory());
  if (!T) return false; // no safe land found: no Warden, rather than a guess
  if (!BOSS.tpl && !BOSS.failed) return false; // the boss model is still downloading: it appears as soon as it has arrived
  const THREE = C.THREE, R = makeResources(THREE), H = C.islandHeight;
  const { root, rig } = buildCreature(THREE, R);
  root.userData.noCull = true; S.res = R; S.rig = rig; S.root = root; S.cx = T.cx; S.cz = T.cz;
  S.bar = createHealthBar({ label: "HOLLOW WARDEN", width: 2.7 }); S.bar.sprite.position.set(0, (BOSS.height + 0.6) / W.body.scaleX, 0); root.add(S.bar.sprite); // over its head: its health, and how many hits of the Bane that is
  root.position.set(T.cx, H(T.cx, T.cz) + 0.02, T.cz);
  if (rig.boss) root.scale.setScalar(W.body.scaleX); else root.scale.set(W.body.scaleX, W.body.scaleY, W.body.scaleX); // taller and much bulkier (the boss model keeps its own proportions: uniform)
  C.scene.add(root);
  const crnd = worldRng(0x6a1d3b7); let ca = crnd() * Math.PI * 2, cxp = T.cx, czp = T.cz;
  for (let i = 0; i < 40; i++) { // the cache: inside the territory, a few metres from the Warden, on land
    const d = W.cache.offsetMin + crnd() * (W.cache.offsetMax - W.cache.offsetMin);
    ca += 0.7; const x = T.cx + Math.cos(ca) * d, z = T.cz + Math.sin(ca) * d;
    if (H(x, z) >= W.territory.minLandHeight) { cxp = x; czp = z; break; }
  }
  S.cache = buildCache(THREE, R);
  const ch = H(cxp, czp); S.cache.position.set(cxp, ch, czp); C.scene.add(S.cache);
  S.entry = { mesh: S.cache, pos: new THREE.Vector3(cxp, ch, czp), taken: false, amount: W.cache.ammo, isWardenCache: true };
  C.ammoBoxes.push(S.entry);
  S.clues = buildClues(THREE, R, T); C.scene.add(S.clues);
  { // dust: a small pool of additive points, re-used forever (no allocation after this)
    const N = W.dust.count, pos = new Float32Array(N * 3), col = new Float32Array(N * 3), g = new THREE.BufferGeometry(); R.geo.push(g);
    for (let i = 0; i < N; i++) pos[i * 3 + 1] = -1000; // parked far below the world until emitted
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(g, R.m.dustM); pts.frustumCulled = false; pts.raycast = () => { }; C.scene.add(pts);
    S.dust = { pts, pos, col, vx: new Float32Array(N), vy: new Float32Array(N), vz: new Float32Array(N), age: new Float32Array(N).fill(1e9), next: 0 };
  }
  S.built = true; S.hp = C.G.view && typeof C.G.view.wardenHp === "number" ? C.G.view.wardenHp : W.health; // the server keeps its hp across a refresh
  S.wps = buildWaypoints(T); S.wpi = 0;
  pose(0.0001, performance.now()); S.posture = 0.9; pose(0.0001, performance.now()); // starts upright, patrolling
  addToRadar();
  if (sp) { // starts inside the cave mouth and walks out
    const en = cliffsEntrance(), now = performance.now();
    root.position.set(en.x, H(en.x, en.z) + 0.02, en.z); S.yaw = Math.atan2(sp.outX, sp.outZ); root.rotation.y = S.yaw;
    S.emerging = true; S.emergeUntil = now + 4500; S.state = EMERGE; S.enterAt = now;
  }
  if (W.hunt.persistent) startHunt();
  return true;
}

// ── helpers ───────────────────────────────────────────────────────────────────────────────────────────────
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
function addToRadar() { if (!S.inRadar) { C.radar.push(S.root); S.inRadar = true; } }
function removeFromRadar() { if (S.inRadar) { const i = C.radar.indexOf(S.root); if (i !== -1) C.radar.splice(i, 1); S.inRadar = false; } }
function inBuiltShelterRing(x, z, pad) { // same rule the creatures use: built shelter + SAFE_RADIUS
  const ids = C.G.view.shelters || [];
  for (const s of C.campSpots) if (ids.includes(s.id) && Math.hypot(x - s.pos.x, z - s.pos.z) < C.SAFE_RADIUS + pad) return true;
  return false;
}
const vol = (distance, range) => clamp01(1 - distance / range);

// Who hears a fight: the player the Warden is attacking, and anyone standing within 14 m of it; a friend who is being attacked far away is not heard on this screen
const HEAR_FIGHT = 14;
const hearsFight = () => S.tgtLocal !== false || (!!C.player && Math.hypot(C.player.position.x - S.root.position.x, C.player.position.z - S.root.position.z) < HEAR_FIGHT);
function enter(state, now) {
  S.state = state; S.enterAt = now; S.hitDone = false; S.stuck = 0; if (state !== EMERGE) S.emerging = false; if (state !== POUND) S.poundUp = false;
  if (state === WINDUP) S.atk = pickAttack();
  if (state === THROW) { S.atk = "throw"; S.trapReleased = false; }
  S.root.userData.windupAt = state === WINDUP && S.tgtLocal !== false ? now : 0; // client.js updateThreat() reads windupAt for the red screen-edge arrow / vignette (not when it is winding up at the friend)
  addToRadar(); // the Warden is on the danger radar (within radar range) whenever it is alive
  const A = W.audio;
  if (state === ALERT) {
    S.graceUntil = now + W.detect.graceSecs * 1000; S.beatStage = 0; S.nextBeatAt = now;
    if (S.tgtLocal !== false) C.pushToast(W.hintText, true); // (a friend it has spotted: only the friend is told)
    if (hearsFight()) {
      C.playTone({ freq: 140, type: "sawtooth", duration: 0.7, gain: A.creakGain, slideTo: 90 }); // wood creak
      C.playNoiseBurst({ duration: 0.5, filterType: "highpass", freq: 3000, q: 0.5, gain: A.rustleGain }); // wet leaves
    }
  } else if (state === WINDUP) {
    if (hearsFight()) {
      C.sfxGrowlAt(S.root, A.growl);
      C.playTone({ freq: 48, type: "sawtooth", duration: 0.9, gain: 0.3, slideTo: 30 }); // low sub-growl
    }
  } else if (state === STRIKE) {
    if (hearsFight()) {
      C.playNoiseBurst({ duration: 0.22, filterType: "bandpass", freq: 900, q: 0.7, gain: A.whooshGain });
      C.playTone({ freq: 420, type: "sawtooth", duration: 0.2, gain: 0.2, slideTo: 120 });
    }
    if (S.tgtLocal !== false) { C.G.shakeW = false; C.G.shakeMag = 0.3; C.G.shakeUntil = now + 420; } // existing camera shake (full strength for the strike): only for the one it hits
  }
}
// slam (both arms over the head, then down), swipe (a backhand that throws you sideways) or grab (it seizes you, lifts you and throws you away): by weight; only the model's body can grab and swipe
function updateBar() { // the bar over the head: visible while it lives and you are within 90 m, a little bigger the further away so it can still be read
  const b = S.bar; if (!b) return;
  if (S.state === DEAD || !C.player || C.G.inCave) { b.sprite.visible = false; return; }
  const d = Math.hypot(C.player.position.x - S.root.position.x, C.player.position.z - S.root.position.z); b.sprite.visible = d < 90;
  const k = Math.min(1.6, Math.max(1, d / 14)) / S.root.scale.x; b.sprite.scale.set(b.w * k, b.h * k, 1);
  if (b.key !== S.hp) { b.key = S.hp; const hits = Math.ceil(S.hp / W.bane.damage); b.set(S.hp, W.health, hits + (hits === 1 ? " HIT" : " HITS"), Math.round(S.hp) + " / " + W.health); }
}
function pickAttack() {
  if (S.forceAtk) return S.forceAtk;
  if (!S.rig || !S.rig.boss) return "slam";
  const K = W.attack.kinds; let r = Math.random() * (K.slam.weight + K.swipe.weight + K.grab.weight);
  if ((r -= K.slam.weight) < 0) return "slam"; if ((r -= K.swipe.weight) < 0) return "swipe"; return "grab";
}
const _hand = new THREE_NS.Vector3(), _neck = new THREE_NS.Vector3();
function handHold() { // keep the Warden's palm at the player's neck; the player root is offset by its live animated neck-bone position
  const h = S.rig.boss.bones.handR; h.getWorldPosition(_hand);
  if (!S.playerNeck) {
    let head = null;
    C.player.traverse((o) => { if (!o.isBone) return; if (/(^|:)Neck$/i.test(o.name)) S.playerNeck = o; else if (!head && /(^|:)Head$/i.test(o.name)) head = o; });
    if (!S.playerNeck) S.playerNeck = head;
  }
  if (S.playerNeck) { C.player.updateMatrixWorld(true); S.playerNeck.getWorldPosition(_neck); _neck.sub(C.player.position); _hand.sub(_neck); }
  else _hand.y -= W.attack.kinds.grab.handDrop;
  const g = C.islandHeight(_hand.x, _hand.z); if (_hand.y < g) _hand.y = g; return _hand;
}
function disengage(now) { if (S.hunting) return; enter(PATROL, now); }

// walk toward (tx,tz): on land, off steep steps, out of built shelter rings; slides along the obstacle if the straight line is blocked
function stepOk(x, z, p, free) {
  const H = C.islandHeight;
  if (!S.emerging) for (const en of ZN.entrances) { const nd = Math.hypot(x - en.x, z - en.z); if (nd < W.cave.keepOut && nd < Math.hypot(p.x - en.x, p.z - en.z)) return false; } // it never walks into a cave mouth (it can always walk away from one)
  if (solidAtPoint(x, z, 0.7)) return false; // walls and locked doors of the new places
  // (a Warden that is already inside a shelter's ring - after looking the shelter over, or when one was built round it - may always walk OUT of it: every step is judged by whether it goes deeper in, otherwise it stood wedged there for good)
  return H(x, z) >= W.territory.minLandHeight * 0.6 && Math.abs(H(x, z) - H(p.x, p.z)) <= W.territory.maxStepHeight && (free || !inBuiltShelterRing(x, z, 1) || shelterRingGap(x, z, 1) >= shelterRingGap(p.x, p.z, 1) - 0.001);
}
function shelterRingGap(x, z, pad) { // metres from the nearest built shelter's protected ring (negative: inside it)
  const ids = C.G.view.shelters || []; let g = 1e9;
  for (const s of C.campSpots) if (ids.includes(s.id)) g = Math.min(g, Math.hypot(x - s.pos.x, z - s.pos.z) - (C.SAFE_RADIUS + pad));
  return g;
}
// slow-downs: trees / rubble in the way (narrow passages), the mouth of any cave, a flare that hit it
function moveMult(p, now) {
  const Q = W.squeeze, r2 = Q.radius * Q.radius; let cnt = 0, m = 1;
  for (const n of C.nodes) { const dx = n.pos.x - p.x, dz = n.pos.z - p.z; if (dx * dx + dz * dz < r2) cnt++; }
  for (const d of C.decor) { const dx = d.position.x - p.x, dz = d.position.z - p.z; if (dx * dx + dz * dz < r2) cnt++; }
  m *= 1 - Math.min(Q.maxSlow, cnt * Q.perObstacle);
  for (const en of ZN.entrances) { const d = Math.hypot(p.x - en.x, p.z - en.z); if (d < W.cave.slowRadius) m *= W.cave.slowMult + (1 - W.cave.slowMult) * (d / W.cave.slowRadius); }
  if (now < S.slowUntil) m *= W.defend.flare.slowMult;
  return m;
}
function step(tx, tz, speed, dt) {
  const p = S.root.position, dx = tx - p.x, dz = tz - p.z, l = Math.hypot(dx, dz);
  if (l < 0.02) return;
  speed *= moveMult(p, performance.now());
  const free = S.state === CHECK || S.state === POUND; // up to a shelter's door: the protected ring only keeps it out while it is not checking / breaking that shelter
  const ux = dx / l, uz = dz / l, sl = Math.min(speed * dt, l);
  // straight ahead if it can; otherwise steer round the obstacle (a wall, a cliff, the water's edge), preferring the side it went last time so it does not dither
  const order = S.sideSign >= 0 ? [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6, 2.3, -2.3] : [0, -0.5, 0.5, -1.0, 1.0, -1.6, 1.6, -2.3, 2.3];
  let moved = false;
  for (const a of order) {
    const c = Math.cos(a), sn = Math.sin(a), nx = p.x + (ux * c - uz * sn) * sl, nz = p.z + (ux * sn + uz * c) * sl;
    if (stepOk(nx, nz, p, free)) { p.x = nx; p.z = nz; if (a) S.sideSign = Math.sign(a); moved = true; break; }
  }
  if (!moved) return;
  S.moving = true; S.curSpeed = speed;
}

// ── audio (one-shots through the game's own helpers, scheduled by timestamp) ──────────────────────────────
function stomp(distance) {
  const v = vol(distance, W.audio.stompRange); if (v <= 0) return;
  C.playTone({ freq: 62, type: "sine", duration: 0.22, gain: W.audio.stompGain * v, slideTo: 36 });
  C.playNoiseBurst({ duration: 0.12, filterType: "lowpass", freq: 260, q: 0.5, gain: 0.18 * v });
  const F = W.fxHunt.footShake, sk = vol(distance, F.range), G = C.G, now = performance.now(); // every heavy step jolts the camera a little when it is close
  if (sk > 0 && !G.inCave && (now >= (G.shakeUntil || 0) || F.mag * sk * 1.6 > (G.shakeMag || 0))) { G.shakeW = false; G.shakeMag = F.mag * sk * 1.6; G.shakeUntil = now + 260; }
}
// deep, wet breathing and the odd growl while it is near (it is hunting you the whole time)
function huntAudio(now, dist) {
  const F = W.fxHunt;
  if (S.exhaleAt && now >= S.exhaleAt) { S.exhaleAt = 0; C.playNoiseBurst({ duration: 0.8, filterType: "lowpass", freq: 260, q: 0.6, gain: 0.2 * S.exhaleV }); }
  if (dist < F.breath.range && now >= S.nextBreathAt) {
    S.nextBreathAt = now + F.breath.everySecs * 1000 * (0.8 + Math.random() * 0.4); const v = vol(dist, F.breath.range) * F.breath.gain; S.exhaleV = v; S.exhaleAt = now + 650;
    C.playNoiseBurst({ duration: 0.6, filterType: "lowpass", freq: 420, q: 0.6, gain: 0.2 * v }); C.playTone({ freq: 62, type: "sawtooth", duration: 1.1, gain: 0.06 * v, slideTo: 48 });
  }
  if (dist < F.growl.range && now >= S.nextGrowlAt) { S.nextGrowlAt = now + rrange(F.growl.everySecs) * 1000; C.sfxGrowlAt(S.root, F.growl.gain); C.playTone({ freq: 46, type: "sawtooth", duration: 0.9, gain: 0.16 * vol(dist, F.growl.range), slideTo: 34 }); }
}
function ambientAudio(now, homeDist, playerDist) {
  const A = W.audio, hv = vol(homeDist, A.humRange); // faint hum that grows toward the territory centre
  if (hv > 0 && now >= S.nextHumAt) { S.nextHumAt = now + A.humPeriodSecs * 1000; C.playTone({ freq: A.humFreq, type: "sine", duration: A.humPeriodSecs * 1.2, gain: A.humGain * hv * hv, slideTo: A.humFreq * 0.9 }); }
  if ((S.state === ALERT || S.state === STALK) && now >= S.nextBeatAt) { // soft heartbeat, louder when the Warden is near
    const v = 0.4 + 0.6 * vol(playerDist, W.detect.alertRadius * 1.5);
    C.playTone({ freq: 60, type: "sine", duration: 0.13, gain: A.beatGain * v * (S.beatStage ? 0.6 : 1), slideTo: 38 });
    S.nextBeatAt = now + (S.beatStage ? (60 / A.beatBpm - 0.2) * 1000 : 200); S.beatStage ^= 1;
  }
}

// ── animation: scalar maths only, no allocations ──────────────────────────────────────────────────────────
function pose(dt, now) {
  const A = W.anim, rg = S.rig, E = W.eye, st = S.state;
  S.postureTarget = st === DEAD ? 0 : st === PATROL || st === GUARD || st === EMERGE ? 0.9 : st === COOLDOWN ? 0.55 : 1;
  S.posture += (S.postureTarget - S.posture) * Math.min(1, dt * A.postureRate);
  if (st === THROW) { const t = (now - S.enterAt) / 1000, TT = W.trap; S.wind = clamp01(t / (TT.swingAt * 0.8)); S.strike = Math.sin(clamp01((t - TT.swingAt) / 0.3) * Math.PI * 0.5); } // the arm goes back and up (wind stays full), then whips forward (strike)
  else if (st === STRIKE) { const t = clamp01((now - S.enterAt) / W.attack.strikeMs); S.strike = Math.sin(t * Math.PI * 0.5); S.wind = 1 - S.strike; }
  else { S.strike += (0 - S.strike) * Math.min(1, dt * A.windRate * 0.5); S.wind += (((st === WINDUP || (st === POUND && S.poundUp)) ? 1 : 0) - S.wind) * Math.min(1, dt * A.windRate); }
  const p = S.posture, w = S.wind, s = S.strike, tm = now / 1000;
  if (st !== GRAB) { S.gl += (0 - S.gl) * Math.min(1, dt * 6); S.gt += (0 - S.gt) * Math.min(1, dt * 6); }
  updateBar();
  if (rg.boss) { bossBody(rg.boss, dt, now, w, s); updateHeldTrap(now); } // (after the bones: the trap sits in the hand wherever the hand is)
  else {
  if (S.moving) S.phase += dt * A.phaseRate * (S.curSpeed / W.move.stalkSpeed); else S.phase += dt * 0.5;
  const sw = S.moving ? Math.sin(S.phase) * A.stepSwing : 0, cs = Math.cos(S.phase);
  const a = lerp(A.crouchThigh, A.uprightThigh, p), k = lerp(A.crouchKnee, A.uprightKnee, p);
  rg.hips.position.y = 0.8 * (Math.cos(a) + Math.cos(k - a)) + 0.06; // feet stay on the ground whatever the posture
  const L = rg.legs[0], Rg = rg.legs[1];
  L.thigh.rotation.x = -a - sw; Rg.thigh.rotation.x = -(a + A.legUneven) + sw; // uneven legs
  L.knee.rotation.x = k + (S.moving ? A.kneeLift * Math.max(0, cs) : 0); Rg.knee.rotation.x = k + A.legUneven + (S.moving ? A.kneeLift * Math.max(0, -cs) : 0);
  rg.torso.scale.y = 1 + Math.sin(tm * Math.PI * 2 * A.breatheHz) * A.breatheAmp * (0.4 + 0.6 * p);
  let lean = lerp(lerp(A.crouchLean, A.uprightLean, p), A.windLean, w); lean = lerp(lean, A.strikeLean, s) + (st === COOLDOWN ? A.cooldownSlump : 0) + (st === DEAD ? 0.5 : 0) - (now < S.stagger ? 0.35 : 0);
  rg.torso.rotation.x = lean;
  let arm = lerp(-A.armHidden, -A.armAlive, p); arm = lerp(arm, -A.windArm, w); arm = lerp(arm, -A.strikeArm, s);
  const swing = S.moving ? Math.sin(S.phase) * A.armSwing : Math.sin(tm * 0.9) * 0.015;
  const AL = rg.arms[0], AR = rg.arms[1];
  AL.sh.rotation.x = arm + swing - lean; AR.sh.rotation.x = arm - swing - lean; // minus lean: arms hang from the world, not from the leaning chest
  AL.sh.rotation.z = -(0.1 + 0.25 * w); AR.sh.rotation.z = 0.1 + 0.25 * w;
  AL.el.rotation.x = AR.el.rotation.x = lerp(-0.35, -0.15, s) - 0.15 * w;
  rg.neck.rotation.x = lerp(A.headDown, A.headUp, p) + 0.2 * w; rg.neck.rotation.z = A.windHeadTilt * w;
  rg.body.position.z = A.lunge * s;
  for (let i = 0; i < rg.vines.length; i++) { // vines sway; a little more while the Warden moves
    const v = rg.vines[i], ph = v.userData.ph, amp = A.vineAmp + (S.moving ? A.vineMoveBoost : 0);
    v.rotation.z = Math.sin(tm * A.vineHz + ph) * amp; v.rotation.x = Math.sin(tm * A.vineHz * 0.7 + ph * 1.3) * amp * 0.6;
  }
  }
  // eyes: dark while hidden, brighter with each state, a little brighter at night
  const target = (st === PATROL ? E.patrol : st === ALERT || st === EMERGE ? E.alert : st === STALK || st === SEARCH || st === CHECK || st === GUARD ? E.stalk : st === WINDUP || st === POUND || st === THROW ? E.windup : st === STRIKE ? E.strike : st === COOLDOWN ? E.cooldown : E.hidden)
    * (C.G.view && C.G.view.isNight ? E.nightMult : 1);
  S.eye += (target - S.eye) * Math.min(1, dt * E.fadeRate);
  const g = S.eye, on = g > 0.05, EC = W.eyeColor;
  const redT = st === DEAD ? 0 : (S.hunting || st === ALERT || st === WINDUP || st === STRIKE || st === THROW || st === STALK || st === SEARCH || st === POUND) ? 1 : 0;
  S.red += (redT - S.red) * Math.min(1, dt * EC.redRate);
  const er = EC.calm[0] + (EC.hunting[0] - EC.calm[0]) * S.red, eg = EC.calm[1] + (EC.hunting[1] - EC.calm[1]) * S.red, eb = EC.calm[2] + (EC.hunting[2] - EC.calm[2]) * S.red;
  S.res.m.eye.color.setRGB(er * g, eg * g, eb * g);
  S.res.m.glow.color.setRGB(er, eg, eb);
  { // fog + dust ride along with the pose update
    const aura = rg.aura, t2 = now / 1000, orbit = (Math.PI * 2) / W.aura.orbitSecs;
    for (let i = 0; i < aura.length; i++) { const a = aura[i], ang = a.a + t2 * orbit * (i % 2 ? 1 : -1); a.s.position.set(Math.cos(ang) * a.r, a.y + Math.sin(t2 * 0.7 + i) * 0.15, Math.sin(ang) * a.r); a.s.scale.setScalar(W.aura.size * (0.8 + 0.2 * Math.sin(t2 * 0.9 + i * 1.7))); }
    dustStep(dt);
  }
  if (rg.jaw) rg.jaw.rotation.x = lerp(0.4, 0.72, Math.max(w, s)) + (st === DEAD ? -0.2 : 0) + Math.sin(tm * 1.7) * 0.03 + (S.moving ? 0.1 : 0); // maw: ajar, wide open when it winds up or strikes
  for (let i = 0; i < rg.eyes.length; i++) { rg.eyes[i].visible = on; rg.glows[i].visible = on; rg.glows[i].scale.setScalar(E.spriteSize * (0.4 + g)); }
}

// ── the boss body: the clip walks it, bones turned on top of the clip do the rest ────────────────────────────
const _qa = new THREE_NS.Quaternion(), _qp = new THREE_NS.Quaternion(), _qi = new THREE_NS.Quaternion(), _m4 = new THREE_NS.Matrix4(), _ax = new THREE_NS.Vector3(1, 0, 0), _wp = new THREE_NS.Vector3(), _ws = new THREE_NS.Vector3();
const _ay = new THREE_NS.Vector3(0, 1, 0);
function bossTurn(B, bone, angle, axis) { // turn `bone` by `angle` (radians, right-hand rule) about the model's own left-right axis (or `axis`), whatever its animated pose is
  if (!bone || !angle) return;
  bone.parent.updateWorldMatrix(true, false);
  _m4.copy(B.inv).multiply(bone.parent.matrixWorld).decompose(_wp, _qp, _ws); // the parent's orientation in model space
  _qi.copy(_qp).invert(); _qa.setFromAxisAngle(axis || _ax, angle).premultiply(_qi).multiply(_qp); // P^-1 * R * P
  bone.quaternion.premultiply(_qa);
  // (remembered, so the next frame can take it off again: see bossUndo)
  const bt = bone.userData.bt || (bone.userData.bt = { d: new THREE_NS.Quaternion(), dInv: new THREE_NS.Quaternion(), after: new THREE_NS.Quaternion(), on: false });
  if (!bt.on) { bt.d.identity(); bt.on = true; }
  bt.d.premultiply(_qa); bt.dInv.copy(bt.d).invert(); bt.after.copy(bone.quaternion);
}
// The turns above are laid on the bones AFTER the clip has posed them. The animation mixer only writes a bone when the clip value changed; a still pose (a Warden that stands or lies dead) is NOT
// written again, so the turns of the last frame would still be on the bone and a new one added every frame: the body twisted further and further until it spread over the whole sky.
// So the last frame's turns are taken off first (unless the mixer did write the bone since: then it is fresh).
function bossUndo(B) {
  for (const k in B.bones) {
    const b = B.bones[k], bt = b && b.userData.bt; if (!bt || !bt.on) continue;
    if (b.quaternion.equals(bt.after)) b.quaternion.premultiply(bt.dInv);
    bt.on = false;
  }
}
function bossBody(B, dt, now, w, s) {
  const st = S.state, rg = S.rig;
  // phase: one step is a half turn; the clip's footfalls (hips lowest) are at clip time t0 + k * step, so the stomps in updateWarden() land on them
  // the pace the legs see is smoothed (it eases into a walk and out of it instead of switching), and a turn on the spot shuffles the feet a little
  S.vs += ((S.moving && st !== DEAD ? S.curSpeed : 0) - S.vs) * Math.min(1, dt * 4);
  { let d = S.yaw - (S.prevYaw === undefined ? S.yaw : S.prevYaw); d = Math.atan2(Math.sin(d), Math.cos(d)); S.dy += (d / Math.max(dt, 1e-3) - S.dy) * Math.min(1, dt * 6); S.prevYaw = S.yaw; } // (S.dy: how fast it is turning, rad/s)
  const walking = S.vs > 0.25, shuffle = !walking && Math.abs(S.dy) > 0.6 && st !== DEAD;
  if (walking || shuffle) S.phase += dt * (walking ? Math.min(BOSS.maxRate, Math.max(0.4, S.vs / BOSS.naturalSpeed)) : 0.55) * Math.PI / BOSS.step;
  else { const tgt = (Math.round(S.phase / Math.PI - BOSS.passing) + BOSS.passing) * Math.PI; S.phase += (tgt - S.phase) * Math.min(1, dt * 5); } // stands in the passing pose
  bossUndo(B);
  if (B.act) { const dur = B.act.getClip().duration; B.act.time = (((S.phase / Math.PI) * BOSS.step + BOSS.t0) % dur + dur) % dur; B.mixer.update(0); }
  // fall: it topples backwards over its heels once it is dead
  if (st === DEAD) S.fall = Math.min(1, (S.fall || 0) + dt * 0.8); else S.fall = 0;
  const f = 1 - Math.pow(1 - S.fall, 2);
  rg.body.rotation.x = -Math.PI / 2 * 0.96 * f; rg.body.position.y = 0.25 * f;
  rg.body.position.z = W.anim.lunge * s;
  rg.root.updateMatrixWorld(true); B.inv.copy(B.model.matrixWorld).invert();
  const staggerK = now < S.stagger ? 1 : 0, atk = S.atk, gl = S.gl, gt = S.gt, both = Math.max(w, s);
  let lean = -0.35 * staggerK + (st === COOLDOWN ? W.anim.cooldownSlump : 0), twist = 0, aR = 0, aL = 0, yawR = 0, fR = 0, fL = 0, neck = 0;
  if (atk === "swipe") { lean += -0.15 * w + 0.3 * s; twist = -0.5 * w + 0.45 * s; aR = 1.35 * both; yawR = -1.25 * w + 0.95 * s; aL = -0.3 * both; fR = 0.2 * both; neck = -0.1 * w; } // the right arm out to the side and back, then across: a backhand
  else if (atk === "grab") { // reach to the neck, hold the grip, lift the player, then swing the arm forward to throw
    const holding = st === GRAB;
    lean += 0.25 * w + 0.45 * s - 0.3 * gl + 0.8 * gt;
    aR = holding ? 1.5 + 1.0 * gl - 2.0 * gt : gl > 0.001 || gt > 0.001 ? 1.5 + 1.0 * gl - 2.0 * gt : 1.5 * both;
    yawR = 0.2 * both * (1 - gl); aL = -0.5 * Math.max(both, gl); fR = holding ? 0.55 * (1 - gt) : gl > 0.001 ? 0.6 * gl * (1 - gt) : 0; neck = -0.2 * gl + 0.2 * gt;
  } else if (atk === "throw") { // a one-armed overhand throw: the right arm goes back and up with the trap in the hand, the body leans back, then the arm whips forward and down and the trap leaves the hand
    lean += -0.3 * w + 0.6 * s; twist = -0.4 * w + 0.55 * s; aR = lerp(2.7 * w, 0.3, s); yawR = -0.5 * w + 0.45 * s; fR = 0.9 * s + 0.2 * w * (1 - s); aL = -0.4 * Math.max(w, s); neck = -0.2 * w + 0.2 * s;
  } else { lean += -0.4 * w + 0.6 * s; aR = aL = lerp(lerp(0, BOSS.windArm, w), BOSS.strikeArm, s); fR = fL = 0.5 * s; neck = -0.35 * w + 0.15 * s; } // both arms over the head, then down in front
  // what makes it move like something heavy and alive: it leans into a run, the shoulders lead a turn and the body banks into it, it breathes and looks about while it is not hunting,
  // and a hit of the Bane throws its head and arms back for a moment
  const runK = clamp01((S.vs - 2.6) / 2.2), hk = clamp01(1 - (now - S.hitAt) / 500), calm = st === PATROL || st === SEARCH || st === GUARD || st === ALERT, busy = both > 0.05 || gl > 0.001 || gt > 0.001;
  lean += 0.32 * runK - 0.5 * hk; neck += -0.12 * runK - 0.45 * hk; aL += 0.5 * hk; aR += 0.5 * hk; rg.body.position.z -= 0.3 * hk;
  if (!busy) twist += Math.max(-0.3, Math.min(0.3, S.dy * 0.2));
  rg.body.rotation.z = lerp(rg.body.rotation.z, Math.max(-0.1, Math.min(0.1, -S.dy * 0.05 * clamp01(S.vs / 3))), Math.min(1, dt * 5));
  const neckYaw = Math.sin(now / 1000 * 0.5) * (calm ? 0.35 : 0.08), breathe = Math.sin(now / 1000 * 1.4) * 0.02;
  bossTurn(B, B.bones.spine, lean * 0.3); bossTurn(B, B.bones.spine1, lean * 0.35); bossTurn(B, B.bones.spine2, lean * 0.35 + breathe);
  if (twist) { bossTurn(B, B.bones.spine1, twist * 0.5, _ay); bossTurn(B, B.bones.spine2, twist * 0.5, _ay); }
  rg.root.updateMatrixWorld(true);
  bossTurn(B, B.bones.armL, -aL); bossTurn(B, B.bones.armR, -aR); if (yawR) bossTurn(B, B.bones.armR, yawR, _ay);
  bossTurn(B, B.bones.foreL, -fL); bossTurn(B, B.bones.foreR, -fR); bossTurn(B, B.bones.neck, neck); if (neckYaw) bossTurn(B, B.bones.neck, neckYaw, _ay);
  rg.root.updateMatrixWorld(true);
  // safety net: if the body ever spreads (a hand flung far from the body, or a broken number in a bone), every bone goes back to its first pose and the clip poses it again: it can never stay stretched
  if (B.bones.handR) { B.bones.handR.getWorldPosition(_wp); const rp = S.root.position; if (!(Math.hypot(_wp.x - rp.x, _wp.y - rp.y, _wp.z - rp.z) < 9)) bossReset(B); }
}
function bossReset(B) {
  if (!B.rest) return;
  for (const [bone, r] of B.rest) { bone.position.copy(r.p); bone.quaternion.copy(r.q); bone.scale.copy(r.s); const bt = bone.userData.bt; if (bt) bt.on = false; }
  if (B.act) { const dur = B.act.getClip().duration; B.act.time = (B.act.time + dur * 0.37) % dur; B.mixer.update(0); }
  S.rig.root.updateMatrixWorld(true);
}
function buildBossBody(THREE, R, body, rig) {
  const k = W.body.scaleX; // the root is scaled uniformly by this (see trySpawn), so the model is sized to give BOSS.height in the world
  const model = SkeletonUtils.clone(BOSS.tpl.scene); model.scale.setScalar(BOSS.height / k); body.add(model); model.updateMatrixWorld(true);
  const want = { spine: /Spine$/, spine1: /Spine1$/, spine2: /Spine2$/, neck: /Neck$/, head: /Head$/, headTop: /HeadTop_End$/, armL: /LeftArm$/, armR: /RightArm$/, foreL: /LeftForeArm$/, foreR: /RightForeArm$/, handR: /RightHand$/ }, bones = {};
  model.traverse((o) => { if (o.isBone) for (const n in want) if (!bones[n] && want[n].test(o.name)) bones[n] = o; });
  const mixer = new THREE.AnimationMixer(model); let act = null;
  if (BOSS.tpl.clip) { act = mixer.clipAction(BOSS.tpl.clip); act.play(); act.timeScale = 0; }
  rig.eyes = []; rig.glows = [];
  const rest = new Map(); model.traverse((o) => { if (o.isBone) rest.set(o, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }); }); // (the first pose of every bone: what the safety net in bossBody puts back)
  rig.boss = { model, mixer, act, bones, inv: new THREE.Matrix4(), rest };
  rig.body = body; rig.root = body.parent;
}

// ── dust kicked up by the feet: emit while it walks, drift up and fade (additive points: colour fades to black = invisible) ──────────
function dustStep(dt) {
  const D = S.dust, cfg = W.dust; if (!D) return;
  const rp = S.root.position;
  if (S.moving && S.state !== DEAD) {
    S.dustAcc += dt * cfg.ratePerSec * (S.curSpeed > 3 ? 1.6 : 1);
    while (S.dustAcc >= 1) {
      S.dustAcc -= 1;
      const i = D.next; D.next = (D.next + 1) % cfg.count; const a = Math.random() * 6.283, r = Math.random() * 0.9;
      D.pos[i * 3] = rp.x + Math.cos(a) * r; D.pos[i * 3 + 1] = rp.y + 0.1; D.pos[i * 3 + 2] = rp.z + Math.sin(a) * r;
      D.vx[i] = Math.cos(a) * cfg.spread * 0.5; D.vy[i] = cfg.rise * (0.5 + Math.random() * 0.7); D.vz[i] = Math.sin(a) * cfg.spread * 0.5; D.age[i] = 0;
    }
  }
  const cr = ((cfg.color >> 16) & 255) / 255, cg = ((cfg.color >> 8) & 255) / 255, cb = (cfg.color & 255) / 255;
  for (let i = 0; i < cfg.count; i++) {
    if (D.age[i] >= cfg.life) { D.col[i * 3] = D.col[i * 3 + 1] = D.col[i * 3 + 2] = 0; continue; }
    D.age[i] += dt; const u = 1 - D.age[i] / cfg.life, f = u * u * 0.8;
    D.pos[i * 3] += D.vx[i] * dt; D.pos[i * 3 + 1] += D.vy[i] * dt; D.pos[i * 3 + 2] += D.vz[i] * dt; D.vy[i] *= 1 - dt * 0.8;
    D.col[i * 3] = cr * f; D.col[i * 3 + 1] = cg * f; D.col[i * 3 + 2] = cb * f;
  }
  D.pts.geometry.attributes.position.needsUpdate = true; D.pts.geometry.attributes.color.needsUpdate = true;
}

// ── fear: heartbeat from 30 m, screen vignette from 15 m, light camera shake when close. Runs whenever it is alive (patrolling too) ──────
function fearFx(now, dist, inShelter) {
  const F = W.fear, G = C.G;
  const hb = vol(dist, F.heartbeatRange);
  if (hb > 0 && now >= S.nextHeartAt) { // lub-dub: tempo and loudness both rise as it gets closer
    const bpm = F.bpmFar + (F.bpmNear - F.bpmFar) * hb * hb, beat = 60000 / bpm, g = F.heartbeatGain * (0.3 + 0.7 * hb) * (inShelter ? 0.5 : 1);
    C.playTone({ freq: S.heartStage ? 52 : 64, type: "sine", duration: S.heartStage ? 0.14 : 0.17, gain: g * (S.heartStage ? 0.7 : 1), slideTo: 34 });
    S.nextHeartAt = now + (S.heartStage ? beat - 190 : 190); S.heartStage ^= 1; S.heartCount++;
  }
  const vt = vol(dist, F.vignetteRange);
  G.wardenFear = vt > 0 ? F.vignetteMax * (0.15 + 0.85 * Math.pow(vt, 1.2)) * (inShelter ? 0.4 : 1) : 0; // visible from the first metre inside the range // client.js updateFear() mixes this into the red screen edge
  G.wardenAtmos = vol(dist, W.fxHunt.atmos.range) * (S.hunting ? 1 : 0.5); // client.js updateSky() fogs and reddens the air around it
  const sk = vol(dist, F.shakeRange);
  if (sk > 0 && !inShelter) { if (G.shakeW || now >= (G.shakeUntil || 0)) { G.shakeW = true; G.shakeMag = F.shakeMag * sk * 1.2; G.shakeUntil = now + 420; } }
  else if (G.shakeW) G.shakeW = false;
}

// ── the hunt (called every frame; also while you are in a cave, when it only waits outside) ─────────────────────
// Once freed (server stage "escaped" and the escape scene is over) it hunts for good. How it finds you:
//   SIGHT   a cone in front of it, shorter at night / in a storm, longer if you carry a lit torch or the flashlight   (BALANCE.warden.senses.sight)
//   HEARING walking is quiet, sprinting is loud, shooting a flare is loud (where the flare lands)                     (senses.hearing)
//   MEMORY  it chases your real position while it sees you, then walks to the last place it saw / heard you
// States: EMERGE (walks out of the cave) -> PATROL (roams, biased towards you) / ALERT -> STALK -> WINDUP -> STRIKE -> COOLDOWN
//         STALK loses you -> SEARCH (last known spot, then a few points around it) -> CHECK (a shelter near there) -> POUND (breaks it) -> PATROL
//         you go into a cave -> GUARD (waits outside the entrance for a while, never goes in)
const lerp1 = (a, b, t) => a + (b - a) * t;
function earlyK(v) { // freed before Day 7: slower and half-blind at first, growing to full strength by Day 7
  const R = BALANCE.warden.escape;
  if (v.day >= R.rules.day) return { speed: 1, sense: 1 };
  const f = clamp01((v.day - 1) / Math.max(1, R.earlyScale.daysToFull - 1));
  return { speed: lerp1(R.earlyScale.speed, 1, f), sense: lerp1(R.earlyScale.sense, 1, f) };
}
const rrange = (p) => p[0] + Math.random() * (p[1] - p[0]);
function builtSpots() { const ids = C.G.view.shelters || []; return C.campSpots.filter((s) => ids.includes(s.id)); }
function playerInSpot(spot) { return C.player.position.distanceTo(spot.pos) < C.SAFE_RADIUS; }
function weakFactor(id) { const h = Math.sin((id + 1) * 91.7) * 10000; return lerp1(W.shelter.weakMin, W.shelter.weakMax, h - Math.floor(h)); } // some shelters are simply weaker than others
function shakeTent(spot, on) { if (!spot || !spot.tent) return; const p = spot.pos; if (on) spot.tent.position.set(p.x + (Math.random() - 0.5) * 0.12, p.y, p.z + (Math.random() - 0.5) * 0.12); else spot.tent.position.copy(p); }

function startSearch(now) {
  const rp = S.root.position, K = S.known || { x: rp.x, z: rp.z }, pts = [{ x: K.x, z: K.z }], P = W.search, D = S.D || W.difficulty[2];
  for (let i = 0; i < P.points; i++) {
    for (let t = 0; t < 12; t++) {
      const a = Math.random() * 6.283, d = P.radius * (0.4 + Math.random() * 0.6), x = K.x + Math.cos(a) * d, z = K.z + Math.sin(a) * d;
      if (C.islandHeight(x, z) >= W.territory.minLandHeight) { pts.push({ x, z }); break; }
    }
  }
  const travel = Math.hypot(K.x - rp.x, K.z - rp.z) / (W.hunt.speed * D.stalk * 0.7); // the search clock starts once it can get there
  S.searchPts = pts; S.searchI = 0; S.scanUntil = 0; S.searchEnd = now + (P.secs * D.search + travel) * 1000;
  enter(SEARCH, now);
}
function pickShelterToCheck(now) { // a built shelter near the last known spot (the one it saw you go into comes first)
  const K = S.known || { x: S.root.position.x, z: S.root.position.z };
  let best = null, bd = W.shelter.checkRange;
  for (const sp of builtSpots()) {
    if ((S.checked[sp.id] || 0) > now) continue;
    const d = Math.hypot(sp.pos.x - K.x, sp.pos.z - K.z) - (sp.id === S.suspect ? 100 : 0);
    if (d < bd) { bd = d; best = sp; }
  }
  return best;
}
function afterSearch(now) {
  S.lure = null;
  const sp = pickShelterToCheck(now);
  if (sp) { S.checkSpot = sp; S.inspectAt = 0; enter(CHECK, now); } else { S.known = null; S.suspect = -1; enter(PATROL, now); }
}
function pickRoam(playerPos, track) { // a wandering target: a waypoint of the island loop, pulled part-way towards the player (with error) while it is hunting
  const wp = S.wps[S.wpi]; S.wpi = (S.wpi + 1) % S.wps.length;
  let x = wp.x, z = wp.z;
  if (track && playerPos) { const b = W.track.bias; x = lerp1(x, playerPos.x, b) + (Math.random() - 0.5) * W.track.jitter; z = lerp1(z, playerPos.z, b) + (Math.random() - 0.5) * W.track.jitter; }
  return { x, z };
}
function collapseShelter(spot, now) {
  C.send({ type: "action", action: { type: "destroy_shelter", spotId: spot.id } });
  shakeTent(spot, false);
  C.burst(spot.pos.x, spot.pos.y + 0.8, spot.pos.z, 0x6b4e30, 36);
  C.playNoiseBurst({ duration: 0.8, filterType: "lowpass", freq: 600, q: 0.5, gain: 0.5 });
  C.playTone({ freq: 90, type: "sawtooth", duration: 0.9, gain: 0.3, slideTo: 35 });
  C.pushToast(W.shelter.collapseText, true);
  C.G.shakeW = false; C.G.shakeMag = 0.45; C.G.shakeUntil = performance.now() + 500;
  S.checked[spot.id] = now + 60000; S.suspect = -1; S.checkSpot = null;
}

function flareFx(x, z, now) { // a burning flare lying on the ground: an orange glow for a few seconds
  const THREE = C.THREE;
  if (!S.flareMat) { const cv = document.createElement("canvas"); cv.width = cv.height = 32; const g = cv.getContext("2d"), q = g.createRadialGradient(16, 16, 0, 16, 16, 16); q.addColorStop(0, "rgba(255,255,255,1)"); q.addColorStop(0.3, "rgba(255,170,70,0.8)"); q.addColorStop(1, "rgba(255,90,20,0)"); g.fillStyle = q; g.fillRect(0, 0, 32, 32); S.flareTex = new THREE.CanvasTexture(cv); S.flareMat = new THREE.SpriteMaterial({ map: S.flareTex, color: 0xff7a30, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }); }
  const sp = new THREE.Sprite(S.flareMat.clone()); sp.scale.setScalar(3.2); sp.position.set(x, C.islandHeight(x, z) + 0.6, z); sp.raycast = () => { }; C.scene.add(sp);
  S.flares.push({ sp, until: now + W.defend.flare.flameSecs * 1000, born: now });
}
function updateFlares(dt, now) {
  for (let i = S.flares.length - 1; i >= 0; i--) {
    const f = S.flares[i], left = f.until - now;
    if (left <= 0) { C.scene.remove(f.sp); f.sp.material.dispose(); S.flares.splice(i, 1); continue; }
    f.sp.material.opacity = Math.min(1, left / 800) * (0.75 + 0.25 * Math.sin(now / 55 + i)); f.sp.scale.setScalar(2.6 + Math.sin(now / 80) * 0.5);
  }
}
// called by client.js when a flare is fired (origin / unit direction of the shot): a direct hit slows and blinds it, a flare landing near it lures it away
export function flareShot(ox, oy, oz, dx, dy, dz) {
  if (!C || !S.built || S.state === DEAD) return null;
  const F = W.defend.flare, now = performance.now(), rp = S.root.position;
  const cx = rp.x - ox, cy = rp.y + 1.8 - oy, cz = rp.z - oz, along = cx * dx + cy * dy + cz * dz;
  const perp = Math.sqrt(Math.max(0, cx * cx + cy * cy + cz * cz - along * along));
  if (along > 1 && along < F.range + 6 && perp < F.hitRadius && !C.G.inCave) {
    S.slowUntil = now + F.slowSecs * 1000; S.blindUntil = now + F.blindSecs * 1000; S.stagger = now + 700; S.nextAttackAt = Math.max(S.nextAttackAt, now + F.blindSecs * 1000);
    C.floatText("\u{1F525}", "#ffb84a", rp); C.pushToast(F.hitText, true);
    if (S.state === WINDUP || S.state === STRIKE) enter(STALK, now);
    flareFx(rp.x, rp.z, now);
    return { hit: true };
  }
  let t = 3, lx = ox + dx * t, lz = oz + dz * t;
  for (; t < F.range; t += 1.5) { lx = ox + dx * t; lz = oz + dz * t; if (oy + dy * t <= C.islandHeight(lx, lz) + 0.1) break; } // where the flare comes down
  flareFx(lx, lz, now);
  if (!C.G.inCave) {
    const d = Math.hypot(lx - rp.x, lz - rp.z);
    if (d < F.lureRange && ![WINDUP, STRIKE, ALERT, POUND, EMERGE].includes(S.state)) { S.lure = { x: lx, z: lz, until: now + F.lureSecs * 1000 }; S.known = { x: lx, z: lz, t: now, lure: true }; if (S.state !== SEARCH || !S.lureToasted) { S.lureToasted = true; C.pushToast(F.lureText, true); } startSearch(now); }
  }
  return { hit: false, x: lx, z: lz };
}
// any other loud noise at (x, z) (radius in metres)
export function noteNoise(x, z, radius) {
  if (!C || !S.built || S.state === DEAD || C.G.inCave || !C.G.view) return;
  const now = performance.now(), rp = S.root.position, k = earlyK(C.G.view);
  if (Math.hypot(x - rp.x, z - rp.z) > radius * k.sense) return;
  if ([WINDUP, STRIKE, COOLDOWN, ALERT, POUND, EMERGE].includes(S.state) || (S.state === STALK && now - S.seenAt < 4000)) return;
  S.known = { x, z, t: now, heard: true }; startSearch(now);
}

// ── the spike trap ───────────────────────────────────────────────────────────────────────────────────────────────
// The Warden throws it with its own hand: state THROW. It winds up with the trap in its right hand (a copy sits on the hand bone), swings, and at W.trap.releaseAt the trap leaves the hand
// (the hand bone's world position) on a real arc to where it aims: your PREDICTED position (your walking, a little ahead of you) while it can see you, or the last place it SAW you
// once it cannot (behind a tree, round a wall, out of sight): it never follows you through anything. The trap flies spinning, lands, opens, and is armed. Step on it (on foot: a jump clears it)
// and it snaps shut on your foot: you cannot move; hold E while looking at it to free yourself; stuck too long and it keeps hurting you.
// Two players: the computer that runs the Warden sends the throw ("wtrap": where the trap leaves the hand and how fast); both computers then fly the same arc and land the same trap. A player
// stepping on one tells the other ("wtspr"), freeing it too ("wtx"). The damage goes through the game's own sendDamage (the server bounds it like any Warden hit).
const _hp = new THREE_NS.Vector3(), _cf = new THREE_NS.Vector3(), _ct = new THREE_NS.Vector3();
let TRAPRES = null, TRAPUI = null;
function trapRes() {
  if (TRAPRES) return TRAPRES;
  const THREE = C.THREE;
  TRAPRES = { base: new THREE.CylinderGeometry(0.55, 0.6, 0.07, 10), pad: new THREE.CylinderGeometry(0.15, 0.15, 0.05, 8), jaw: new THREE.BoxGeometry(0.62, 0.05, 0.95), spike: new THREE.ConeGeometry(0.04, 0.17, 5),
    metal: new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.5, metalness: 0.6 }), rust: new THREE.MeshStandardMaterial({ color: 0x7a4426, roughness: 0.8, metalness: 0.3 }), tip: new THREE.MeshStandardMaterial({ color: 0xc9c6b4, roughness: 0.35, metalness: 0.7 }) };
  return TRAPRES;
}
function setJaws(g, k) { for (const j of g.userData.jaws) j.rotation.z = j.userData.sx * (-0.06 - 1.2 * k); } // k: 0 shut, 1 wide open
function buildTrapMesh(open) { // a round plate with a trigger pad and two toothed jaws
  const THREE = C.THREE, R = trapRes(), g = new THREE.Group(), jaws = [];
  const base = new THREE.Mesh(R.base, R.metal); base.position.y = 0.035; g.add(base);
  const pad = new THREE.Mesh(R.pad, R.rust); pad.position.y = 0.09; g.add(pad);
  for (const sx of [-1, 1]) {
    const j = new THREE.Group(); j.position.set(sx * 0.55, 0.09, 0); j.userData.sx = sx;
    const arm = new THREE.Mesh(R.jaw, R.rust); arm.position.x = -sx * 0.31; j.add(arm);
    for (let i = 0; i < 5; i++) { const sp = new THREE.Mesh(R.spike, R.tip); sp.position.set(-sx * 0.55, 0.09, -0.36 + i * 0.18); j.add(sp); }
    g.add(j); jaws.push(j);
  }
  g.userData.jaws = jaws; setJaws(g, open ? 1 : 0);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; o.raycast = () => { }; } });
  return g;
}
function handWorld(v) { // where the Warden's right hand is
  const b = S.rig && S.rig.boss && S.rig.boss.bones.handR, rp = S.root.position;
  if (b) b.getWorldPosition(v); else v.set(rp.x + Math.sin(S.yaw) * 0.8, rp.y + 2.6, rp.z + Math.cos(S.yaw) * 0.8);
  return v;
}
function updateHeldTrap(now) { // the trap it carries: in its hand from the start of the throw until it lets go
  const T = W.trap, carrying = S.state === THROW && (now - S.enterAt) / 1000 < T.releaseAt;
  if (!S.held) { if (!carrying) return; S.held = buildTrapMesh(false); S.held.scale.setScalar(1.5); C.scene.add(S.held); }
  S.held.visible = carrying; if (!carrying) return;
  handWorld(_hp); S.held.position.copy(_hp); S.held.rotation.set(0.7, S.yaw, 0.5);
}
function maybeThrow(now) { // it has lost you and has places in mind (where it SAW you while it chased you): throw a trap at the next one; true = the throw has begun
  const T = W.trap;
  if (now > S.queueUntil) S.trapQueue.length = 0;
  if (!T.enabled || !S.trapQueue.length || now < S.nextTrapAt || now < S.nextTrapRoll || S.grabbing || now < S.stagger || now < S.blindUntil) return false;
  S.nextTrapRoll = now + T.rollSecs * 1000;
  const rp = S.root.position;
  while (S.trapQueue.length) {
    const s = S.trapQueue.shift(), kd = Math.hypot(s.x - rp.x, s.z - rp.z);
    if (kd < T.minDist || kd > T.maxDist || C.islandHeight(s.x, s.z) < W.territory.minLandHeight * 0.6) continue; // too close, too far (it throws from where it stands) or out at sea: that place is skipped
    const a = Math.random() * Math.PI * 2, r = Math.random() * T.scatter; // a little off, so the traps lie around the place, not exactly on it
    S.throwAim = { x: s.x + Math.cos(a) * r, z: s.z + Math.sin(a) * r };
    enter(THROW, now); return true;
  }
  return false;
}
function releaseTrap(now) { // the trap leaves the hand and flies to the place it has in mind (never to where you are now: it cannot see you)
  S.trapReleased = true;
  const T = W.trap, D = S.D || W.difficulty[2], rp = S.root.position;
  handWorld(_hp); const hx = _hp.x, hy = _hp.y, hz = _hp.z;
  let { x: tx, z: tz } = S.throwAim || { x: rp.x + Math.sin(S.yaw) * 12, z: rp.z + Math.cos(S.yaw) * 12 };
  if (C.islandHeight(tx, tz) < W.territory.minLandHeight * 0.6) { tx = rp.x + (tx - rp.x) * 0.5; tz = rp.z + (tz - rp.z) * 0.5; } // (never out to sea: half way)
  const dist = Math.hypot(tx - hx, tz - hz), tf = Math.min(1.7, Math.max(0.55, dist / T.speed)), gy = C.islandHeight(tx, tz) + 0.05;
  const d = { id: "w" + (++S.trapSeq) + Math.random().toString(36).slice(2, 6), x: +hx.toFixed(2), y: +hy.toFixed(2), z: +hz.toFixed(2), vx: +((tx - hx) / tf).toFixed(2), vy: +((gy - hy + 0.5 * T.gravity * tf * tf) / tf).toFixed(2), vz: +((tz - hz) / tf).toFixed(2) };
  spawnProjectile(d);
  if (C.pair && C.pair.on() && C.pair.online()) C.pair.evt("wtrap", d);
  S.nextTrapAt = now + (S.trapQueue.length ? T.gapSecs : T.cooldownSecs) * 1000 * D.cooldown; // the next trap of this batch soon, the next batch much later
}
let TRAPMSG = null, trapMsgTimer = 0;
function showTrapMsg() { // a soft line low on the screen: "The Warden throws a trap for you"
  if (!TRAPMSG) {
    TRAPMSG = document.createElement("div");
    TRAPMSG.style.cssText = "position:fixed;left:50%;bottom:11%;transform:translateX(-50%);padding:6px 16px;border-radius:10px;background:rgba(10,14,12,.5);color:#f1e4d2;font:600 14px/1.3 ui-sans-serif,system-ui,sans-serif;letter-spacing:.02em;z-index:29;pointer-events:none;opacity:0;transition:opacity .4s";
    TRAPMSG.textContent = "The Warden throws a trap for you"; document.body.appendChild(TRAPMSG);
  }
  TRAPMSG.style.opacity = "1"; clearTimeout(trapMsgTimer); trapMsgTimer = setTimeout(() => { if (TRAPMSG) TRAPMSG.style.opacity = "0"; }, 2600);
}
function spawnProjectile(d) { // a trap in the air (here, and on the friend's computer: the same arc)
  if (C.player && !C.G.inCave && Math.hypot(C.player.position.x - d.x, C.player.position.z - d.z) < 90) showTrapMsg();
  const mesh = buildTrapMesh(false); mesh.scale.setScalar(1.15); mesh.position.set(d.x, d.y, d.z); C.scene.add(mesh);
  S.proj.push({ id: d.id, mesh, x: d.x, y: d.y, z: d.z, vx: d.vx, vy: d.vy, vz: d.vz, t: 0, sx: 7 + Math.random() * 4, sz: 5 + Math.random() * 4 });
}
function removeTrapObj(tr) { if (tr.mesh.parent) tr.mesh.parent.remove(tr.mesh); const i = S.traps.indexOf(tr); if (i !== -1) S.traps.splice(i, 1); if (C.G.trapped && C.G.trapped.trap === tr) { C.G.trapped = null; trapUiHide(); } }
function landProjectile(p, gy, now) {
  const T = W.trap, pl = C.player, dP = pl ? Math.hypot(pl.position.x - p.x, pl.position.z - p.z) : 99, v = vol(dP, 70);
  if (gy < 0.3) { // into the sea: it sinks
    p.mesh.parent.remove(p.mesh); C.burst(p.x, 0.1, p.z, 0xcfe8ff, 10); if (v > 0) C.playNoiseBurst({ duration: 0.3, filterType: "lowpass", freq: 900, q: 0.5, gain: 0.3 * v }); return;
  }
  p.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0); p.mesh.scale.setScalar(1); p.mesh.position.set(p.x, gy, p.z);
  const tr = { id: p.id, mesh: p.mesh, x: p.x, z: p.z, y: gy, born: now, armedAt: now + 500, open: 0, sprung: false, closeAt: 0 };
  S.traps.push(tr);
  while (S.traps.length > T.maxTraps) removeTrapObj(S.traps[0]);
  C.burst(p.x, gy + 0.2, p.z, 0x7a6548, 14);
  if (v > 0) { C.playNoiseBurst({ duration: 0.12, filterType: "bandpass", freq: 1700, q: 1.2, gain: 0.45 * v }); C.playTone({ freq: 95, type: "sine", duration: 0.25, gain: 0.4 * v, slideTo: 40 }); setTimeout(() => { if (S.traps.includes(tr)) C.playNoiseBurst({ duration: 0.08, filterType: "highpass", freq: 3200, q: 0.8, gain: 0.3 * v }); }, 260); } // the thud, then the jaws clacking open
}
function trapUi() {
  if (TRAPUI) return TRAPUI;
  const box = document.createElement("div"), msg = document.createElement("div"), sub = document.createElement("div"), bar = document.createElement("div"), fill = document.createElement("i");
  box.style.cssText = "position:fixed;left:50%;bottom:22%;transform:translateX(-50%);min-width:290px;padding:12px 22px;border-radius:12px;background:rgba(10,14,12,.8);border:1px solid rgba(255,90,60,.6);color:#f3e9dc;font:700 18px/1.3 ui-sans-serif,system-ui,sans-serif;z-index:31;pointer-events:none;display:none;text-align:center";
  sub.style.cssText = "font:600 12px/1.3 ui-sans-serif,system-ui,sans-serif;opacity:.75;margin-top:4px;min-height:16px";
  bar.style.cssText = "position:relative;height:9px;border-radius:5px;background:rgba(255,255,255,.14);margin-top:8px;overflow:hidden";
  fill.style.cssText = "position:absolute;left:0;top:0;bottom:0;width:0;background:#ff7a3c";
  msg.textContent = "HOLD E TO REMOVE TRAP"; bar.appendChild(fill); box.append(msg, bar, sub); document.body.appendChild(box);
  TRAPUI = { box, sub, fill }; return TRAPUI;
}
function trapUiHide() { if (TRAPUI) TRAPUI.box.style.display = "none"; }
function springTrap(tr, now, mine) { // a foot in it (mine: it is this player's foot; otherwise the friend's, only the jaws close here)
  tr.sprung = true; tr.closeAt = now;
  const pl = C.player, dP = pl ? Math.hypot(pl.position.x - tr.x, pl.position.z - tr.z) : 99, v = vol(dP, 60);
  if (v > 0) { C.playNoiseBurst({ duration: 0.1, filterType: "bandpass", freq: 2200, q: 1.5, gain: 0.6 * v }); C.playTone({ freq: 160, type: "square", duration: 0.12, gain: 0.3 * v, slideTo: 60 }); }
  if (S.built && S.state !== DEAD && (!C.pair || !C.pair.on() || C.pair.owner())) { // the Warden (on the computer that runs it) knows at once: it comes for whoever is caught, but gives them time to get free (see STALK)
    S.caught = { trap: tr, x: tr.x, z: tr.z, at: now };
    if ([PATROL, ALERT, SEARCH, CHECK, GUARD].includes(S.state) && !C.G.inCave) { S.known = { x: tr.x, z: tr.z, t: now }; S.seenAt = now; S.roamT = null; enter(STALK, now); }
  }
  if (!mine) return;
  const G = C.G, T = W.trap;
  G.trapped = { trap: tr, progress: 0, since: now, nextTick: now + T.graceSecs * 1000 };
  pl.position.x = tr.x; pl.position.z = tr.z; // the foot is in it
  G.shakeW = false; G.shakeMag = 0.35; G.shakeUntil = now + 320;
  C.pushToast("A trap snaps shut on your foot! Hold E to pull free - the Warden is coming!", true);
  if (C.pair && C.pair.on() && C.pair.online()) C.pair.evt("wtspr", { id: tr.id });
  C.sendDamage("warden", { x: tr.x, z: tr.z }, T.snapDamage);
}
function updateTrapped(dt, now) { // caught: hold E while looking at the trap; letting go starts again; stuck for long and it keeps hurting
  const G = C.G, tr = G.trapped, T = W.trap, ui = trapUi(), cam = C.camera;
  cam.getWorldDirection(_cf); _ct.set(tr.trap.x - cam.position.x, tr.trap.y + 0.15 - cam.position.y, tr.trap.z - cam.position.z).normalize();
  const ang = Math.acos(Math.max(-1, Math.min(1, _cf.dot(_ct)))) * 57.2958, aimed = ang <= T.aimDeg, holding = !!(G.keys && G.keys["e"]);
  if (holding && aimed) tr.progress = Math.min(1, tr.progress + dt / T.removeSecs); else if (!holding) tr.progress = 0;
  ui.box.style.display = "block"; ui.fill.style.width = Math.round(tr.progress * 100) + "%";
  ui.sub.textContent = !aimed ? "Look at the trap (aim the camera down at your foot)" : holding ? "Keep holding..." : "";
  if (tr.progress >= 1) { // free
    const t = tr.trap; G.trapped = null; trapUiHide();
    if (C.pair && C.pair.on() && C.pair.online()) C.pair.evt("wtx", { id: t.id });
    removeTrapObj(t); C.burst(t.x, t.y + 0.3, t.z, 0x7a6548, 12);
    C.playNoiseBurst({ duration: 0.12, filterType: "bandpass", freq: 1500, q: 1.2, gain: 0.4 }); C.playTone({ freq: 260, type: "triangle", duration: 0.2, gain: 0.2, slideTo: 420 });
    C.pushToast("You pulled yourself free.", true); return;
  }
  if (now >= tr.nextTick) { tr.nextTick = now + T.tickSecs * 1000; C.sendDamage("warden", { x: tr.trap.x, z: tr.trap.z }, T.tickDamage); } // stuck too long: the wound gets worse (and can kill)
}
function updateTraps(dt, now) { // flying traps, landed traps, and the player caught in one (every frame, whether or not the Warden is awake)
  if (!C || !S.proj) return;
  const G = C.G, v = G.view, T = W.trap;
  if (G.trapped && (!v || v.dead || v.gameOver || G.inCave || !S.traps.includes(G.trapped.trap))) { G.trapped = null; trapUiHide(); } // (it was freed by the friend, or the run is over)
  if (!S.proj.length && !S.traps.length) return;
  for (let i = S.proj.length - 1; i >= 0; i--) {
    const p = S.proj[i]; p.t += dt; p.vy -= T.gravity * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.mesh.position.set(p.x, p.y, p.z); p.mesh.rotation.x += p.sx * dt; p.mesh.rotation.z += p.sz * dt; // it tumbles through the air
    const gy = C.islandHeight(p.x, p.z);
    if (p.t > 0.12 && p.vy < 0 && p.y <= gy + 0.06) { S.proj.splice(i, 1); landProjectile(p, gy, now); }
    else if (p.t > 6) { S.proj.splice(i, 1); if (p.mesh.parent) p.mesh.parent.remove(p.mesh); }
  }
  const pl = C.player;
  for (let i = S.traps.length - 1; i >= 0; i--) {
    const tr = S.traps[i];
    if (now - tr.born > T.lifeSecs * 1000) { removeTrapObj(tr); continue; }
    if (tr.sprung) setJaws(tr.mesh, Math.max(0, 1 - (now - tr.closeAt) / 120)); // the jaws snap shut
    else { tr.open = Math.min(1, tr.open + dt / 0.35); setJaws(tr.mesh, 1 - (1 - tr.open) * (1 - tr.open)); } // opening after the landing
    if (!tr.sprung && pl && now >= tr.armedAt && tr.open >= 1 && !G.trapped && v && !v.dead && !v.gameOver && !G.inCave && !G.seized && !G.spectator && !G.escaping
      && Math.hypot(pl.position.x - tr.x, pl.position.z - tr.z) < T.triggerRadius && pl.position.y - tr.y < 0.7 && (G.jumpY || 0) < 0.5) springTrap(tr, now, true); // (jumping over it is safe)
  }
  if (G.trapped) updateTrapped(dt, now);
}
function clearTraps() {
  const G = C.G; if (G) G.trapped = null; trapUiHide();
  for (const p of S.proj || []) if (p.mesh.parent) p.mesh.parent.remove(p.mesh);
  for (const t of S.traps || []) if (t.mesh.parent) t.mesh.parent.remove(t.mesh);
  if (S.held && S.held.parent) S.held.parent.remove(S.held);
}
export function applyTrapEvt(k, d) { // the friend's news about a trap (they run the Warden, or one of them stepped on / freed one)
  if (!C || !d || typeof d.id !== "string" || d.id.length > 24) return;
  if (k === "wtrap") {
    if (![d.x, d.y, d.z, d.vx, d.vy, d.vz].every((n) => typeof n === "number" && Math.abs(n) < 1e4) || S.proj.some((p) => p.id === d.id) || S.traps.some((t) => t.id === d.id)) return;
    spawnProjectile(d);
  } else if (k === "wtspr") { const t = S.traps.find((q) => q.id === d.id); if (t && !t.sprung) springTrap(t, performance.now(), false); }
  else if (k === "wtx") { const t = S.traps.find((q) => q.id === d.id); if (t) { C.burst(t.x, t.y + 0.3, t.z, 0x7a6548, 10); removeTrapObj(t); } }
}
export function updateWarden(dt) {
  updateWardenCore(dt);
  sendWardenSnapshot();
  updateTraps(dt, performance.now());
}
const STATE_LIST = [DEAD, PATROL, ALERT, STALK, WINDUP, STRIKE, COOLDOWN, SEARCH, CHECK, POUND, GUARD, EMERGE, GRAB, THROW], ATK_LIST = ["slam", "swipe", "grab", "throw"];
let wsSentAt = 0;
function sendWardenSnapshot() { // (the computer that runs the Warden → the friend's, ten times a second)
  if (!C || !C.pair || !C.pair.on() || !C.pair.owner() || !S.built || !C.pair.online()) return;
  const now = performance.now(); if (now - wsSentAt < 100) return; wsSentAt = now;
  const rp = S.root.position, fl = (S.moving ? 1 : 0) | (S.hunting ? 2 : 0) | (now < S.stagger ? 4 : 0) | (now - S.hitAt < 140 ? 8 : 0) | (S.tgtLocal === false ? 16 : 0);
  C.pair.evt("ws", [+rp.x.toFixed(2), +rp.z.toFixed(2), +S.yaw.toFixed(2), STATE_LIST.indexOf(S.state), Math.round(S.hp), fl, +S.curSpeed.toFixed(1), Math.max(0, ATK_LIST.indexOf(S.atk)), +S.gl.toFixed(2), +S.gt.toFixed(2)]);
}
export function applyWardenSnapshot(d) { // (the friend's computer → this one) where the Warden is and what it is doing
  if (!Array.isArray(d) || d.length < 10 || !d.every((n) => typeof n === "number" && n === n)) return;
  S.net = { x: d[0], z: d[1], yaw: d[2], st: STATE_LIST[d[3]] || PATROL, hp: d[4], fl: d[5], sp: d[6], atk: ATK_LIST[d[7]] || "slam", gl: d[8], gt: d[9], at: performance.now() };
}
// The Warden the other computer runs: the same body, gliding to the news, posed from what it is doing; the fear, the heartbeat and the stomps are this player's own.
function updateWardenPuppet(dt, now) {
  const n = S.net, G = C.G, v = G.view, pl = C.player, r = S.root, rp = r.position;
  if (n) {
    const ex = n.x - rp.x, ez = n.z - rp.z, k = 1 - Math.exp(-14 * dt);
    if (Math.hypot(ex, ez) > 10) { rp.x = n.x; rp.z = n.z; } else { rp.x += ex * k; rp.z += ez * k; }
    let d = n.yaw - S.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); S.yaw += d * Math.min(1, dt * 10); r.rotation.y = S.yaw;
    S.moving = !!(n.fl & 1); S.curSpeed = n.sp; S.atk = n.atk; S.gl = n.gl; S.gt = n.gt; S.hp = n.hp; S.tgtLocal = !!(n.fl & 16); // (16: it is aimed at this player)
    if ((n.fl & 2) && !S.hunting) startHunt();
    S.hunting = !!(n.fl & 2);
    if (n.fl & 4) S.stagger = now + 250;
    if ((n.fl & 8) && now - S.hitAt > 300) S.hitAt = now;
    if (n.st !== S.state) {
      const old = S.state; S.state = n.st; S.enterAt = now; S.hitDone = false; if (n.st !== EMERGE) S.emerging = false; if (n.st !== POUND) S.poundUp = false;
      S.root.userData.windupAt = n.st === WINDUP && S.tgtLocal ? now : 0; addToRadar();
      const dMe = Math.hypot(pl.position.x - rp.x, pl.position.z - rp.z), A = W.audio;
      if (n.st === DEAD && old !== DEAD) {
        if (S.grabbing) { S.grabbing = false; C.endSeize(); }
        S.hunting = false; removeFromRadar();
        sfxWardenDeath(); C.pushToast(W.bane.fallenText, true);
      } else if (n.st === ALERT && S.tgtLocal) { C.pushToast(W.hintText, true); C.playTone({ freq: 140, type: "sawtooth", duration: 0.7, gain: A.creakGain, slideTo: 90 }); S.beatStage = 0; S.nextBeatAt = now; }
      else if (n.st === WINDUP && ((S.tgtLocal && dMe < 40) || dMe < HEAR_FIGHT)) { C.sfxGrowlAt(S.root, A.growl); C.playTone({ freq: 48, type: "sawtooth", duration: 0.9, gain: 0.3, slideTo: 30 }); }
      else if (n.st === STRIKE && ((S.tgtLocal && dMe < 30) || dMe < HEAR_FIGHT)) { C.playNoiseBurst({ duration: 0.22, filterType: "bandpass", freq: 900, q: 0.7, gain: A.whooshGain }); C.playTone({ freq: 420, type: "sawtooth", duration: 0.2, gain: 0.2, slideTo: 120 }); if (S.tgtLocal) { G.shakeW = false; G.shakeMag = 0.3; G.shakeUntil = now + 420; } }
    }
  }
  rp.y = C.islandHeight(rp.x, rp.z) + 0.02;
  const dx = pl.position.x - rp.x, dz = pl.position.z - rp.z, dist = Math.hypot(dx, dz), under = !!G.inCave;
  if (S.moving) { const st = Math.floor(S.phase / Math.PI); if (st !== S.lastStep) { S.lastStep = st; stomp(dist); } }
  pose(dt, now);
  if (under || S.state === DEAD) { G.wardenFear = 0; G.shakeW = false; G.wardenAtmos = 0; return; }
  const inShelter = C.isInShelter();
  fearFx(now, dist, inShelter); ambientAudio(now, Math.hypot(pl.position.x - S.cx, pl.position.z - S.cz), dist); huntAudio(now, dist);
  if (S.state !== PATROL && S.state !== GUARD) C.threat(dist);
}
// The claw sweeps everyone in its reach, not just the one it aimed at: two players standing together are both hit (the same damage rules, each on their own computer), so both of them see and feel the attack.
function hitTheOther(kind, KD, tgt, friend, friendOut, now) {
  const rp = S.root.position, G = C.G, reach = KD.reach || W.attack.reach, D = S.D || W.difficulty[2];
  const lo = KD.damageMin !== undefined ? KD.damageMin : W.attack.damageMin, hi = KD.damageMax !== undefined ? KD.damageMax : W.attack.damageMax;
  const amount = () => Math.min(W.attack.damageCap, (lo + Math.random() * (hi - lo)) * D.damage);
  const fx = Math.sin(S.yaw), fz = Math.cos(S.yaw), lx = Math.cos(S.yaw), lz = -Math.sin(S.yaw);
  if (tgt.local) { // it aimed at me: the friend, if they stand within reach too (on land, not behind a wall, not in a shelter), is hit as well
    if (!friendOut || !C.pair || !C.pair.on() || !C.pair.online()) return;
    if (Math.hypot(friend.x - rp.x, friend.z - rp.z) >= reach || solidBetween(rp.x, rp.z, friend.x, friend.z) || builtSpots().some((sp) => Math.hypot(sp.pos.x - friend.x, sp.pos.z - friend.z) < C.SAFE_RADIUS)) return;
    C.pair.evt("wdmg", { a: +amount().toFixed(1), x: +rp.x.toFixed(1), z: +rp.z.toFixed(1) });
    if (kind === "swipe") C.pair.evt("wthrow", { vx: +(lx * KD.knockSpeed + fx * KD.knockSpeed * 0.5).toFixed(2), vy: KD.knockUp, vz: +(lz * KD.knockSpeed + fz * KD.knockSpeed * 0.5).toFixed(2) });
  } else { // it aimed at the friend: I am hit as well if I stand within reach
    if (G.inCave || C.isInShelter() || Math.hypot(C.player.position.x - rp.x, C.player.position.z - rp.z) >= reach || solidBetween(rp.x, rp.z, C.player.position.x, C.player.position.z)) return;
    const dodged = now < (G.dodgeSafeUntil || 0);
    C.sendDamage("warden", rp, amount());
    if (kind === "swipe" && !dodged) { C.throwPlayer(lx * KD.knockSpeed + fx * KD.knockSpeed * 0.5, KD.knockUp, lz * KD.knockSpeed + fz * KD.knockSpeed * 0.5, 16, null); C.playNoiseBurst({ duration: 0.3, filterType: "bandpass", freq: 600, q: 0.7, gain: 0.4 }); }
  }
}
function updateWardenCore(dt) {
  if (!C) return;
  const G = C.G, v = G.view;
  if (!v || v.gameOver || v.win || G.menuMode) { if (S.built || S.bane || S.flares.length) resetWarden(); return; } // over / won / menu: everything is torn down
  if (G.paused || G.escaping) return;
  if (!S.baneTried && C.player) spawnBane(); // the hidden weapon exists from the start of a run, so it can be found before the Warden is free
  if (S.bane && S.bane.inCave) { // (it lies in a cave: only there)
    const owners = v.baneTaken || {}, two = !!S.bane2;
    for (const b of [S.bane, S.bane2]) {
      if (!b) continue;
      const owner = owners[b.slot], theirs = !!owner && owner !== G.you;
      if (two) { // two players, two Banes: the one the friend holds is gone here; once I hold one, the other is left lying for the friend (no prompt for me)
        if (theirs) { if (!b.friend) { b.friend = true; b.taken = true; } }
        else { if (b.friend) { b.friend = false; b.taken = false; } if (b.lock && !v.hasBane) { b.lock = false; b.taken = false; } if (v.hasBane && !b.taken) { b.lock = true; b.taken = true; } }
      }
      if (!b.taken || b.lock) b.mesh.visible = !b.friend && G.inCave === b.inCave;
      else if (b.friend) b.mesh.visible = false;
    }
  }
  if (!isWardenFree()) { G.wardenAtmos = 0; return; } // still sealed behind the stone door (stage trapped / stirring), or the escape scene is playing
  if (v.wardenDead && !S.built) return; // killed before a refresh: it stays dead
  const now = performance.now();
  if (!S.banner) { S.banner = true; if (v.day >= W.day) C.pushToast(W.bannerText); }
  if (!S.built && !trySpawn()) return;
  if (dt > 0.1) dt = 0.1;
  updateFlares(dt, now);
  const pairing = !!(C.pair && C.pair.on()), friend = pairing ? C.pair.friend() : null;
  if (pairing && !C.pair.owner()) { S.wasPuppet = true; updateWardenPuppet(dt, now); return; } // the friend's computer runs the Warden
  if (S.wasPuppet) { S.wasPuppet = false; S.net = null; S.roamT = null; S.known = null; S.moving = false; if (S.state !== DEAD) enter(PATROL, now); } // the friend left: this computer runs it from here
  if (S.state === DEAD) { pose(dt, now); G.wardenFear = 0; G.shakeW = false; G.wardenAtmos = 0; return; }

  const D = W.difficulty[G.level] || W.difficulty[2], K = earlyK(v), pl = C.player, r = S.root, rp = r.position;
  S.D = D;
  const meUnder = !!G.inCave, meX = pl.position.x, meZ = pl.position.z;
  if (meUnder) S.prevPx = null; else { if (S.prevPx !== null) S.pspeed = Math.hypot(meX - S.prevPx, meZ - S.prevPz) / Math.max(dt, 0.001); S.prevPx = meX; S.prevPz = meZ; }
  // who it goes for: the nearer of the players on land (the friend only counts while they are in the game); underground nobody can be reached
  const friendOut = !!friend && friend.c === "", me = { x: meX, z: meZ, local: true };
  let tgt = me;
  if (friendOut && (meUnder || Math.hypot(friend.x - rp.x, friend.z - rp.z) < Math.hypot(meX - rp.x, meZ - rp.z))) tgt = { x: friend.x, z: friend.z, local: false };
  S.tgtLocal = tgt.local;
  const px = tgt.x, pz = tgt.z, under = tgt.local ? meUnder : false;  const dMe = meUnder ? 999 : Math.hypot(meX - rp.x, meZ - rp.z), homeMe = meUnder ? 999 : Math.hypot(meX - S.cx, meZ - S.cz);
  const dx = under ? 0 : px - rp.x, dz = under ? 0 : pz - rp.z, dist = under ? 999 : Math.hypot(dx, dz);
  const homeDist = under ? 999 : Math.hypot(px - S.cx, pz - S.cz);
  const tpos = { x: px, z: pz }, inSpotT = (sp) => (tgt.local ? playerInSpot(sp) : Math.hypot(sp.pos.x - px, sp.pos.z - pz) < C.SAFE_RADIUS);
  const inShelter = !under && (tgt.local ? C.isInShelter() : builtSpots().some((sp) => inSpotT(sp)));
  const torchLit = tgt.local ? !!G.hasTorch && !G.torchStowed && !!v.isNight : friend.t === 2 && !!v.isNight; // a lit torch makes you easier to spot, but keeps it back when it gets close
  const flashOn = tgt.local ? !!(G.hasFlashlight && G.flashOn) : friend.f === 1, sprinting = tgt.local ? !!G.sprintingNow : friend.a === 2, pspeed = tgt.local ? S.pspeed : friend.sp || 0;
  const SS = W.senses.sight, HR = W.senses.hearing;
  let sightR = SS.range * D.detect * K.sense * (v.isNight ? SS.nightMult : 1) * (v.weather === "storm" ? SS.stormMult : 1);
  if (torchLit) sightR *= SS.torchMult; if (flashOn) sightR *= SS.flashlightMult;
  const staggered = now < S.stagger, blind = now < S.blindUntil;
  const facing = dist > 0.01 ? (dx * Math.sin(S.yaw) + dz * Math.cos(S.yaw)) / dist : 1;
  const seen = !under && !inShelter && !blind && dist < sightR && (dist < SS.nearRadius * K.sense || facing > SS.fovDot);
  const noiseR = (sprinting ? HR.sprint : pspeed > 0.6 ? HR.walk : 0) * D.sense * K.sense * (inShelter ? 0.35 : 1);
  const heard = !under && !seen && dist < noiseR;
  S.moving = false;
  let faceX = 0, faceZ = 0, lookAtPlayer = false;

  if (seen) { S.known = { x: px, z: pz, t: now }; S.seenAt = now; }
  else if (heard) { const e = W.senses.noiseError; S.known = { x: px + (Math.random() - 0.5) * e, z: pz + (Math.random() - 0.5) * e, t: now, heard: true }; }
  { // the places it really SAW you while it chased you; once you are out of its sight for a moment it throws spike traps at a few of them (see maybeThrow)
    const TQ = W.trap;
    if (seen && !inShelter && !under && now >= S.nextSpotAt) { S.nextSpotAt = now + TQ.spotEverySecs * 1000; if (!S.seenSpots.some((s) => Math.hypot(s.x - px, s.z - pz) < TQ.spotGap)) { S.seenSpots.push({ x: px, z: pz }); if (S.seenSpots.length > TQ.maxSpots) S.seenSpots.shift(); } }
    if (!seen && !under && S.seenSpots.length && now - S.seenAt > TQ.escapeSecs * 1000) { S.trapQueue = TQ.enabled && now >= S.nextTrapAt ? S.seenSpots.slice(-TQ.batch) : []; S.queueUntil = now + TQ.queueSecs * 1000; S.seenSpots = []; }
  }
  if (inShelter && now - S.seenAt < 4000) { let bd = 1e9; for (const sp of builtSpots()) { const d = Math.hypot(sp.pos.x - px, sp.pos.z - pz); if (d < bd) { bd = d; S.suspect = sp.id; } } } // it saw you duck into a shelter
  if (S.lure && now > S.lure.until) S.lure = null;
  // shelter safety has priority over everything: no attack ever starts or lands while the player is protected
  if (inShelter && (S.state === WINDUP || S.state === STRIKE)) enter(STALK, now);
  // cache taken (the existing pickup code flips entry.taken): one short enraged chase, once, if the Warden is anywhere near
  if (S.entry.taken && !S.cacheDone) {
    S.cacheDone = true;
    if (!under && !inShelter && dist < W.enrage.range) {
      S.enraged = true; S.enrageUntil = now + W.enrage.secs * 1000; S.graceUntil = 0; S.known = { x: px, z: pz, t: now }; S.seenAt = now;
      if ([PATROL, ALERT, SEARCH, CHECK, GUARD].includes(S.state)) { enter(STALK, now); C.playNoiseBurst({ duration: 0.5, filterType: "highpass", freq: 3000, q: 0.5, gain: W.audio.rustleGain }); }
    }
  }
  if (S.enraged && now > S.enrageUntil) S.enraged = false;

  // you went into a cave: it cannot follow. It waits outside the entrance for a while, then wanders off
  if (under) { // (both players underground: it waits outside the cave you went into)
    if (!S.wasUnderground) {
      S.wasUnderground = true; S.guardUntil = now + W.cave.guardSecs * 1000; S.known = null; S.suspect = -1; shakeTent(S.checkSpot, false);
      const ret = CAVE.ret, out = ret ? { x: Math.sin(ret.yaw), z: Math.cos(ret.yaw) } : null;
      S.guardSpot = ret ? { x: ret.x + out.x * Math.max(0, W.cave.standoff - 3.6), z: ret.z + out.z * Math.max(0, W.cave.standoff - 3.6), lx: ret.x, lz: ret.z } : null;
      if (S.state !== DEAD && S.guardSpot) enter(GUARD, now); else enter(PATROL, now);
    }
  } else if (S.wasUnderground) { S.wasUnderground = false; S.caveIgnore = false; S.guardSpot = null; if (S.state === GUARD) enter(PATROL, now); }

  const spdBase = W.hunt.speed * D.stalk * K.speed;
  switch (S.state) {
    case EMERGE: { // walking out of the cave mouth (the roar and dust were played by warden.js)
      step(S.cx, S.cz, W.move.emergeSpeed * K.speed, dt); faceX = S.cx - rp.x; faceZ = S.cz - rp.z;
      if (Math.hypot(S.cx - rp.x, S.cz - rp.z) < 1.5 || now > S.emergeUntil) { S.emerging = false; S.roamT = null; if (seen) enter(ALERT, now); else { S.known = { x: px, z: pz, t: now }; S.seenAt = now - 1500; enter(STALK, now); } } // it knows you are out there
      break;
    }
    case PATROL: { // roams the island, pulled towards where you are; notices you by sight (cone in front) or hearing
      if (!under && seen) { enter(ALERT, now); break; }
      if (!inShelter && !under && maybeThrow(now)) break; // (it keeps laying its traps while it roams, if it still has places in mind)
      if (!under && (heard || S.lure)) { if (S.lure) S.known = { x: S.lure.x, z: S.lure.z, t: now }; startSearch(now); break; }
      if (now < S.pauseUntil) { S.yaw += dt * W.patrol.scanRate; r.rotation.y = S.yaw; break; }
      if (!S.roamT || now > S.nextRoamAt || Math.hypot(S.roamT.x - rp.x, S.roamT.z - rp.z) < W.patrol.arrive) {
        if (S.roamT && Math.hypot(S.roamT.x - rp.x, S.roamT.z - rp.z) < W.patrol.arrive) { S.roamT = null; S.pauseUntil = now + W.patrol.pauseSecs * 1000 * 0.5; break; }
        S.roamT = pickRoam(under || S.caveIgnore ? null : tpos, W.hunt.persistent && !under); S.nextRoamAt = now + W.track.retargetSecs * 1000;
      }
      step(S.roamT.x, S.roamT.z, spdBase * W.track.speedMult, dt);
      if (S.moving) { S.stuck = 0; faceX = S.roamT.x - rp.x; faceZ = S.roamT.z - rp.z; } else { S.stuck += dt; if (S.stuck > W.patrol.stuckSecs) { S.roamT = null; S.stuck = 0; } }
      break;
    }
    case ALERT: // spotted the player: eyes flare, hint + heartbeat; the player gets the grace period to break line of sight
      lookAtPlayer = true;
      if (under || inShelter || (!seen && now - S.seenAt > W.senses.sightLostSecs * 1000)) startSearch(now);
      else if (now >= S.graceUntil) { startHunt(); enter(dist < W.detect.windupRadius && now >= S.nextAttackAt ? WINDUP : STALK, now); }
      break;
    case STALK: { // chasing: your real position while it sees you, otherwise the last place it saw / heard you
      const cg0 = S.caught, holdsMe = !!cg0 && !!C.G.trapped && C.G.trapped.trap === cg0.trap, holdsFriend = !!cg0 && !!friend && friend.c === "" && Math.hypot(friend.x - cg0.x, friend.z - cg0.z) < 3.5;
      const cg = cg0 && S.traps.includes(cg0.trap) && cg0.trap.sprung && (holdsMe || holdsFriend) && now - cg0.at < 90000 ? cg0 : (S.caught = null); // someone is really stuck in a trap: it knows exactly where (if they got away, or left, it forgets)
      if (cg) { S.seenAt = now; S.known = { x: cg.x, z: cg.z, t: now }; }
      const cgWait = !!cg && now < cg.at + W.trap.catchDelaySecs * 1000; // ...but it lets them struggle for a while before it strikes
      if (!seen && now - S.seenAt > W.senses.sightLostSecs * 1000) { startSearch(now); break; }
      if (!W.hunt.persistent && dist > W.hunt.loseRange) { S.lostTimer += dt; if (S.lostTimer > W.hunt.loseSecs) { S.hunting = false; S.enraged = false; S.lostTimer = 0; S.huntToasted = false; enter(PATROL, now); break; } } else S.lostTimer = 0;
      const tgt = cg ? { x: cg.x, z: cg.z } : seen ? { x: px, z: pz } : S.known || { x: px, z: pz };
      lookAtPlayer = seen;
      const attackOk = seen && !cgWait &&dist < W.detect.windupRadius && !solidBetween(rp.x, rp.z, px, pz) && now >= S.graceUntil && now >= S.nextAttackAt && !inShelter && !staggered && !blind;
      if (attackOk) { enter(WINDUP, now); break; }
      if (!seen && !cg && !inShelter && !under && maybeThrow(now)) break; // it has just lost you: it starts throwing traps at the places it saw you
      let sp = spdBase * (S.enraged ? W.enrage.speedMult : 1);
      if (dist < W.hunt.closeRange) sp *= lerp1(1, W.hunt.closeBoost, 1 - dist / W.hunt.closeRange); // more dangerous the closer it gets
      const TR = W.defend.torch;
      if (torchLit && seen && dist < TR.range) { // a lit torch held close: it slows, flinches, and hesitates before attacking
        sp *= TR.speedMult;
        if (now - S.flinchAt > 2500) { S.flinchAt = now; S.stagger = now + TR.flinchSecs * 1000; S.nextAttackAt = Math.max(S.nextAttackAt, now + TR.cooldownAdd * 1000); C.playNoiseBurst({ duration: 0.4, filterType: "highpass", freq: 2500, q: 0.6, gain: 0.25 }); C.playTone({ freq: 160, type: "sawtooth", duration: 0.35, gain: 0.18, slideTo: 90 }); }
      }
      if (cgWait && Math.hypot(tgt.x - rp.x, tgt.z - rp.z) < W.trap.catchHold) { faceX = tgt.x - rp.x; faceZ = tgt.z - rp.z; lookAtPlayer = true; } // it stands over there, watching you wriggle
      else if (!staggered && Math.hypot(tgt.x - rp.x, tgt.z - rp.z) > (seen ? W.detect.minApproach : 1.5)) { step(tgt.x, tgt.z, sp, dt); faceX = tgt.x - rp.x; faceZ = tgt.z - rp.z; }
      else if (!seen && Math.hypot(tgt.x - rp.x, tgt.z - rp.z) <= 1.5) startSearch(now);
      break;
    }
    case SEARCH: { // at the last known spot, then a few points around it, looking about
      if (!under && seen) { enter(STALK, now); break; }
      if (!inShelter && !under && maybeThrow(now)) break; // you got away: it throws traps at the places it saw you
      if (!under && heard && S.known) { S.searchPts[0] = { x: S.known.x, z: S.known.z }; S.searchI = 0; S.searchEnd = Math.max(S.searchEnd, now + 5000); }
      if (now >= S.searchEnd) { afterSearch(now); break; }
      if (now < S.scanUntil) { S.yaw += dt * W.search.scanRate * (S.searchI % 2 ? 1 : -1); r.rotation.y = S.yaw; break; }
      const pt = S.searchPts[S.searchI];
      if (!pt) { afterSearch(now); break; }
      step(pt.x, pt.z, spdBase * W.search.speedMult, dt); faceX = pt.x - rp.x; faceZ = pt.z - rp.z;
      if (Math.hypot(pt.x - rp.x, pt.z - rp.z) < 1.8 || (!S.moving && (S.stuck += dt) > 1.2)) { S.stuck = 0; S.searchI++; S.scanUntil = now + 1300; }
      break;
    }
    case CHECK: { // walks up to a shelter and looks it over; if it thinks you are inside, it starts tearing it down
      const sp = S.checkSpot;
      if (!sp || !builtSpots().includes(sp)) { S.checkSpot = null; enter(PATROL, now); break; }
      if (!under && seen) { enter(STALK, now); break; }
      const sd = Math.hypot(sp.pos.x - rp.x, sp.pos.z - rp.z);
      if (sd > 4.4) { step(sp.pos.x, sp.pos.z, spdBase * 0.9, dt); faceX = sp.pos.x - rp.x; faceZ = sp.pos.z - rp.z; if (!S.moving && (S.stuck += dt) > 1.5) { S.stuck = 0; S.checked[sp.id] = now + 30000; S.checkSpot = null; enter(PATROL, now); } break; }
      faceX = sp.pos.x - rp.x; faceZ = sp.pos.z - rp.z;
      if (!S.inspectAt) S.inspectAt = now;
      if (now - S.inspectAt >= W.shelter.inspectSecs * 1000) {
        const inside = inSpotT(sp), suspects = S.suspect === sp.id && now - S.seenAt < 9000;
        if (W.shelter.canBreak && (inside || suspects)) { S.poundStart = now; S.poundNext = now + 300; S.poundHits = 0; S.poundSpot = sp; enter(POUND, now); }
        else { S.checked[sp.id] = now + 45000; S.checkSpot = null; S.suspect = -1; startSearch(now); }
      }
      break;
    }
    case POUND: { // tearing at the shelter: it holds for a while (weaker shelters give way sooner), then collapses
      const sp = S.poundSpot;
      if (!sp || !builtSpots().includes(sp)) { shakeTent(sp, false); S.poundSpot = null; enter(PATROL, now); break; }
      faceX = sp.pos.x - rp.x; faceZ = sp.pos.z - rp.z;
      if (seen && !inSpotT(sp)) { shakeTent(sp, false); enter(STALK, now); break; } // you came out: it goes for you
      if (now >= S.poundNext) {
        S.poundNext = now + W.shelter.hitEverySecs * 1000; S.poundHits++; S.strike = 1; S.wind = 0;
        S.tentUntil = now + 140;
        C.playNoiseBurst({ duration: 0.18, filterType: "bandpass", freq: 700, q: 1.2, gain: 0.5 }); C.playTone({ freq: 80, type: "sine", duration: 0.25, gain: 0.5, slideTo: 38 });
        C.burst(sp.pos.x, sp.pos.y + 0.6, sp.pos.z, 0x7a6548, 6);
        if (playerInSpot(sp)) { G.shakeW = false; G.shakeMag = 0.22; G.shakeUntil = now + 300; if (S.poundHits === 1) C.pushToast(W.shelter.poundText, true); } // (my own shelter shaking round me)
      }
      shakeTent(sp, now < S.tentUntil);
      S.poundUp = (S.poundNext - now) < W.shelter.hitEverySecs * 1000 * 0.45;
      if ((now - S.poundStart) / 1000 >= W.shelter.breakSecs * D.breakMul * weakFactor(sp.id)) { collapseShelter(sp, now); S.poundSpot = null; S.known = { x: px, z: pz, t: now }; S.seenAt = now; enter(STALK, now); }
      break;
    }
    case GUARD: { // you are underground: it waits outside the entrance, never goes in
      const gs = S.guardSpot;
      if (!gs || now > S.guardUntil) { S.known = null; S.caveIgnore = true; S.roamT = null; enter(PATROL, now); break; }
      if (Math.hypot(gs.x - rp.x, gs.z - rp.z) > 1.5) { step(gs.x, gs.z, spdBase, dt); faceX = gs.x - rp.x; faceZ = gs.z - rp.z; }
      else { faceX = gs.lx - rp.x; faceZ = gs.lz - rp.z; }
      break;
    }
    case THROW: { // stops, winds up with the trap in its right hand, swings and lets go (the trap flies; see releaseTrap)
      const TT = W.trap, t = (now - S.enterAt) / 1000;
      if (under || inShelter || staggered || blind) { S.nextTrapAt = Math.max(S.nextTrapAt, now + 3000); enter(STALK, now); break; } // (hit, blinded or you ducked into shelter: the throw is off)
      if (seen && !S.trapReleased) { S.trapQueue.length = 0; enter(ALERT, now); break; } // it sees you again before the trap has left its hand: it goes for you instead (traps are for when you got away)
      const aim = S.throwAim || { x: px, z: pz };
      lookAtPlayer = false; faceX = aim.x - rp.x; faceZ = aim.z - rp.z;
      if (!S.trapReleased && t >= TT.releaseAt) releaseTrap(now);
      if (t >= TT.total) enter(STALK, now);
      break;
    }
    case WINDUP: // rears back, arms up, eyes flare: a readable 900 ms telegraph, no damage
      lookAtPlayer = true;
      if (!tgt.local && S.atk === "grab") S.atk = "slam"; // (the friend is never grabbed: the grab ties the player to this computer's Warden)
      if (under) enter(GUARD, now);
      else if (dist > W.detect.windupRadius + 2.5 || blind) enter(STALK, now);
      else if (now - S.enterAt >= W.attack.windupMs * D.windup * (S.atk === "grab" ? W.attack.kinds.grab.windupMult : 1)) enter(STRIKE, now);
      break;
    case STRIKE: { // fast long-armed attack; exactly one hit check, through the game's own sendDamage (dodge + throttle + server clamp)
      lookAtPlayer = true;
      const kind = S.atk || "slam", KD = W.attack.kinds[kind] || {};
      if (!S.hitDone && now - S.enterAt >= W.attack.strikeMs * W.attack.hitAt) {
        S.hitDone = true;
        if (kind !== "grab" && !under) hitTheOther(kind, KD, tgt, friend, friendOut, now); // two players standing together: the claw hits both of them, and both see it
        if (!under && !inShelter && dist < (KD.reach || W.attack.reach) && !solidBetween(rp.x, rp.z, px, pz)) { // (a wall between you and it stops the claw)
          const dodged = tgt.local && now < (C.G.dodgeSafeUntil || 0);
          if (!tgt.local) { // the friend: their computer takes the damage (and the throw)
            const lo = KD.damageMin !== undefined ? KD.damageMin : W.attack.damageMin, hi = KD.damageMax !== undefined ? KD.damageMax : W.attack.damageMax;
            C.pair.evt("wdmg", { a: +Math.min(W.attack.damageCap, (lo + Math.random() * (hi - lo)) * D.damage).toFixed(1), x: +rp.x.toFixed(1), z: +rp.z.toFixed(1) });
            if (kind === "swipe") { const fx = Math.sin(S.yaw), fz = Math.cos(S.yaw), lx = Math.cos(S.yaw), lz = -Math.sin(S.yaw); C.pair.evt("wthrow", { vx: +(lx * KD.knockSpeed + fx * KD.knockSpeed * 0.5).toFixed(2), vy: KD.knockUp, vz: +(lz * KD.knockSpeed + fz * KD.knockSpeed * 0.5).toFixed(2) }); }
          } else if (kind === "grab") { if (!dodged) { S.grabbing = true; S.released = false; C.seizePlayer(handHold); C.sfxGrowlAt(S.root, W.audio.growl); enter(GRAB, now); break; } }
          else {
            const lo = KD.damageMin !== undefined ? KD.damageMin : W.attack.damageMin, hi = KD.damageMax !== undefined ? KD.damageMax : W.attack.damageMax;
            C.sendDamage("warden", rp, Math.min(W.attack.damageCap, (lo + Math.random() * (hi - lo)) * D.damage));
            if (kind === "swipe" && !dodged) { // the backhand throws you sideways (to its left, the way the arm swings) and away
              const fx = Math.sin(S.yaw), fz = Math.cos(S.yaw), lx = Math.cos(S.yaw), lz = -Math.sin(S.yaw);
              C.throwPlayer(lx * KD.knockSpeed + fx * KD.knockSpeed * 0.5, KD.knockUp, lz * KD.knockSpeed + fz * KD.knockSpeed * 0.5, 16, null);
              C.playNoiseBurst({ duration: 0.3, filterType: "bandpass", freq: 600, q: 0.7, gain: 0.4 });
            }
          }
        }
      }
      if (now - S.enterAt >= W.attack.strikeMs) { S.nextAttackAt = now + W.attack.cooldownSecs * 1000 * D.cooldown; enter(COOLDOWN, now); }
      break;
    }
    case GRAB: { // the player hangs in its right hand: the arm rises (the lift), then swings down and forward and lets go (the throw); the damage is the landing
      lookAtPlayer = false; // it keeps facing the way it caught you: that is the way you are thrown
      const K = W.attack.kinds.grab, t = (now - S.enterAt) / 1000, catchSecs = Math.min(0.18, K.liftSecs * 0.2);
      S.gl = clamp01((t - catchSecs) / (K.liftSecs - catchSecs)); S.gt = clamp01((t - K.liftSecs) / K.throwSecs);
      if (!S.released && t >= K.liftSecs + K.releaseAt * K.throwSecs) {
        S.released = true; S.grabbing = false;
        const amt = Math.min(W.attack.damageCap, (K.damageMin + Math.random() * (K.damageMax - K.damageMin)) * D.damage), at = S.root.position;
        C.throwPlayer(Math.sin(S.yaw) * K.throwSpeed, K.throwUp, Math.cos(S.yaw) * K.throwSpeed, K.gravity, () => { if (C.G.view && !C.G.view.gameOver) C.sendDamage("warden", at, amt); });
        C.playNoiseBurst({ duration: 0.4, filterType: "bandpass", freq: 700, q: 0.7, gain: 0.5 }); C.playTone({ freq: 90, type: "sine", duration: 0.4, gain: 0.3, slideTo: 45 });
        C.G.shakeW = false; C.G.shakeMag = 0.35; C.G.shakeUntil = now + 380;
      }
      if (t >= K.liftSecs + K.throwSecs) { S.grabbing = false; S.playerNeck = null; S.nextAttackAt = now + W.attack.cooldownSecs * 1000 * D.cooldown; enter(COOLDOWN, now); }
      break;
    }
    case COOLDOWN: // backs off from the player, eyes dim, no attacks until the timer is up
      lookAtPlayer = !under;
      if (!under && !staggered && dist > W.detect.minApproach + 0.3) { step(px, pz, spdBase * 0.9, dt); faceX = px - rp.x; faceZ = pz - rp.z; } // (it does not back away after a blow: it keeps coming at you and strikes again as soon as it can)
      if (now >= S.nextAttackAt) enter(under ? GUARD : STALK, now);
      break;
  }

  { // wedged against something it cannot get round: after a few seconds it gives up that target and wanders elsewhere
    const wantsMove = (S.state === STALK && dist > W.detect.minApproach + 0.6) || (S.state === SEARCH && now >= S.scanUntil) || (S.state === CHECK && S.checkSpot && Math.hypot(S.checkSpot.pos.x - rp.x, S.checkSpot.pos.z - rp.z) > 4.8);
    if (wantsMove && !S.moving && !staggered && !under) S.stuckT += dt; else S.stuckT = Math.max(0, S.stuckT - dt);
    if (S.stuckT > 3) { S.stuckT = 0; S.roamT = null; S.known = null; S.pauseUntil = 0; enter(PATROL, now); }
  }
  // turn: toward the player while engaged, toward where it walks otherwise
  const tx = lookAtPlayer && !under ? dx : faceX, tz = lookAtPlayer && !under ? dz : faceZ;
  if (tx || tz) {
    let d = Math.atan2(tx, tz) - S.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    S.yaw += d * Math.min(1, dt * W.move.turnRate); r.rotation.y = S.yaw;
  }
  rp.y = C.islandHeight(rp.x, rp.z) + 0.02;
  if (S.moving) { const st = Math.floor(S.phase / Math.PI); if (st !== S.lastStep) { S.lastStep = st; stomp(dMe); } }
  pose(dt, now);
  if (meUnder) { G.wardenFear = 0; G.shakeW = false; G.wardenAtmos = 0; return; }
  fearFx(now, dMe, C.isInShelter());
  ambientAudio(now, homeMe, dMe);
  huntAudio(now, dMe);
  if (S.state !== PATROL && S.state !== GUARD) C.threat(dMe); // adds to the shared fear / growl system once it has noticed the player
}

// ?debug=1 only (client.js __dbg.spawnWarden): put the Warden's home at (x, z). Builds it now if it is not built yet, otherwise moves it.
export function debugPlaceWarden(x, z) {
  S.forceT = { cx: x, cz: z };
  if (S.built) { S.root.position.set(x, C.islandHeight(x, z) + 0.02, z); S.cx = x; S.cz = z; if (S.state === DEAD) return; S.emerging = false; S.roamT = null; enter(PATROL, performance.now()); }
}
// ?debug=1 (client.js __dbg.wardenAtk): from now on every attack is this kind ("slam", "swipe", "grab"; null = by chance again)
export function debugForceAttack(kind) { S.forceAtk = kind || null; return S.forceAtk; }
export function wardenDebug() { return { built: S.built, state: S.state, hunting: S.hunting, red: +S.red.toFixed(2), eye: +S.eye.toFixed(2), hp: S.hp, yaw: +S.yaw.toFixed(2), enraged: S.enraged, known: S.known && { x: Math.round(S.known.x), z: Math.round(S.known.z), heard: !!S.known.heard }, suspect: S.suspect, check: S.checkSpot && S.checkSpot.id, pound: S.poundSpot && { id: S.poundSpot.id, hits: S.poundHits, secs: +((performance.now() - S.poundStart) / 1000).toFixed(1) }, guard: S.guardSpot && { x: Math.round(S.guardSpot.x), z: Math.round(S.guardSpot.z) }, slow: performance.now() < S.slowUntil, blind: performance.now() < S.blindUntil, lure: !!S.lure, flares: S.flares.length, pos: S.root && [+S.root.position.x.toFixed(1), +S.root.position.z.toFixed(1)], speedNow: +S.curSpeed.toFixed(2), heartStage: S.heartStage, heartCount: S.heartCount, heartIn: Math.round(S.nextHeartAt - performance.now()), dust: S.dust ? Array.from(S.dust.age).filter((a) => a < W.dust.life).length : -1 }; } // ?debug=1 only


// ── The Hollow Warden's story before it walks the island ────────────────────────────────────────────────────
// The Warden is sealed behind the stone door in the Ancient Cave (cave 3). The SERVER owns the story stage (src/logic.js: wardenStage =
// trapped | stirring | escaped, saved in the game state, so a refresh never resets it). This file only shows it:
//   trapped  (days 1-3)  growls and scratching near the caves, the stone door shaking, dust falling, claw marks, a red glow in the door's cracks
//   stirring (days 4-6)  huge footprints, broken branches and fences, dead animals, distant roars at night, birds going silent, eyes in the dark
//   escaped              a dramatic escape scene (shake, stone breaking, roar, music, banner), then warden.js lets the Warden walk out of the cave
// All numbers are in BALANCE.warden (atmosphere / escape). Timers run on a dt clock, so they stop while the game is paused.
const A = W.atmosphere, E = W.escape, CT = BALANCE.caves.text;

let SC = null; // ctx from client.js (the story's own ctx, see initWardenStory)
let SS = blankStory();

function blankStory() {
  return {
    clock: 0, stage: null, lastStage: null, free: false, cine: null, doorConfirm: 0, built: false, props: [], res: { geo: [], mat: [], tex: [] }, root: null,
    shownDay: 0, nextDoorShake: 0, nextDust: 0, nextScratch: 0, nextGrowl: 0, nextIsleGrowl: 0, nextIsleScratch: 0, nextRoar: 0,
    nextBird: 0, silentUntil: 0, nextSilence: 0, nextEyes: 0, eyes: null, lookT: 0, flash: null, banner: null, noise: null, noiseCtx: null,
  };
}
const mkRand = (seed) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const rnd = (a, b) => a + Math.random() * (b - a);
const rr = (pair) => rnd(pair[0], pair[1]);

export function initWardenStory(ctx) { SC = ctx; }

export function resetWardenStory() {
  if (SC && SS.root) { SC.scene.remove(SS.root); if (SS.eyes) SC.scene.remove(SS.eyes.grp); }
  for (const g of SS.res.geo) g.dispose();
  for (const m of SS.res.mat) m.dispose();
  for (const t of SS.res.tex) t.dispose();
  if (SS.flash) SS.flash.remove();
  if (SS.banner) SS.banner.remove();
  SS = blankStory();
}

// ── stage helpers (the stage itself comes from the server view) ───────────────────────────────────────────
function stageNow() {
  const v = SC && SC.G.view; if (!v) return null;
  return v.wardenStage || wardenStageFor(v.day, false);
}
export function isWardenFree() { return SS.stage === "escaped" && !SS.cine; } // true once the escape scene is over (warden.js builds the Warden now)
export function wardenStageNow() { return SS.stage; }
export function cliffsEntrance() { return ZN.entrances.find((e) => e.key === "cliffs") || null; }
export function emergeSpot() { // where the Warden walks out of the cave
  const en = cliffsEntrance(); if (!en) return null;
  return { x: en.x + en.outX * 5, z: en.z + en.outZ * 5, outX: en.outX, outZ: en.outZ };
}

// ── audio toolkit: positional (distance + pan + muffling) one-shots built straight on the game's audio graph ──
function noiseBuf(a) {
  if (SS.noiseCtx === a) return SS.noise;
  const n = a.sampleRate * 4, b = a.createBuffer(1, n, a.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  SS.noise = b; SS.noiseCtx = a; return b;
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
  const au = SC.getAudio(); if (!au.actx || !au.master || !SC.player) return;
  const a = au.actx, p = SC.player.position, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
  if (d >= range) return;
  const vol = Math.pow(1 - d / range, 1.4) * gain;
  const out = a.createGain(); out.gain.value = vol;
  const lp = a.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500 + 5500 * Math.pow(1 - d / range, 1.5); lp.Q.value = 0.3;
  const yaw = SC.G.yaw, pn = a.createStereoPanner(); pn.pan.value = d < 1.5 ? 0 : Math.max(-1, Math.min(1, Math.sin(Math.atan2(dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw))) * 0.9));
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
const camShake = (mag, ms) => { const now = performance.now(); if (mag >= (SC.G.shakeMag || 0) || now >= (SC.G.shakeUntil || 0)) { SC.G.shakeW = false; SC.G.shakeMag = mag; SC.G.shakeUntil = now + ms; } };

// ── the world props for days 4-6 (built once per world; shown as the days pass) ───────────────────────────────
function printTexture(THREE) {
  const c = document.createElement("canvas"); c.width = 64; c.height = 128; const g = c.getContext("2d"); g.fillStyle = "#fff";
  g.beginPath(); g.ellipse(32, 92, 20, 26, 0, 0, Math.PI * 2); g.fill();                            // heel / sole
  for (const [x, w] of [[14, 8], [32, 9], [50, 8]]) { g.beginPath(); g.ellipse(x, 40, w, 17, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.moveTo(x - 4, 26); g.lineTo(x, 2); g.lineTo(x + 4, 26); g.fill(); } // three toes with claws
  const t = new THREE.CanvasTexture(c); SS.res.tex.push(t); return t;
}
export function buildStoryWorld(mapId) {
  const THREE = SC.THREE, H = SC.islandHeight, R = mkRand(4242 + (mapId === "ruins" ? 17 : 0));
  SS.built = true; SS.root = new THREE.Group(); SC.scene.add(SS.root);
  const Gm = (g) => { SS.res.geo.push(g); return g; }, M = (m) => { SS.res.mat.push(m); return m; };
  const land = (x, z) => H(x, z) >= 0.9;
  const en = cliffsEntrance(), spawn = { x: 10, z: 18 };
  const add = (obj, minDay, kind, extra) => { SS.root.add(obj); SS.props.push(Object.assign({ obj, minDay, kind }, extra || {})); return obj; };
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
  const trees = SC.nodes.filter((n) => n.type === "wood").map((n) => n.pos).concat(SC.decor.map((d) => d.position)).filter((p) => land(p.x, p.z));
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
  SS.shownDay = -1;
}
function showProps(day, escaped) { // clues appear day by day (and stay once the Warden is out)
  const d = escaped ? 99 : day;
  if (d === SS.shownDay) return; SS.shownDay = d;
  for (const p of SS.props) p.obj.visible = d >= p.minDay && (p.maxDay === undefined || (!escaped && d <= p.maxDay));
}

// ── glimpses of eyes in the dark (two small glowing dots, gone almost at once) ───────────────────────────────
function ensureEyes() {
  if (SS.eyes) return SS.eyes;
  const THREE = SC.THREE, grp = new THREE.Group(), geo = new THREE.SphereGeometry(0.05, 8, 6), mat = new THREE.MeshBasicMaterial({ color: 0xff5a1a, fog: false, transparent: true, opacity: 0 });
  const cv = document.createElement("canvas"); cv.width = cv.height = 32; const x = cv.getContext("2d"), q = x.createRadialGradient(16, 16, 0, 16, 16, 16); q.addColorStop(0, "rgba(255,255,255,1)"); q.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = q; x.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(cv), sm = new THREE.SpriteMaterial({ map: tex, color: 0xff3a10, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  SS.res.geo.push(geo); SS.res.mat.push(mat, sm); SS.res.tex.push(tex);
  const sprites = [];
  for (const sx of [-1, 1]) { const m = new THREE.Mesh(geo, mat); m.position.x = sx * 0.13; m.raycast = () => { }; grp.add(m); const s = new THREE.Sprite(sm); s.scale.setScalar(0.5); s.position.x = sx * 0.13; s.raycast = () => { }; grp.add(s); sprites.push(s); }
  grp.visible = false; SC.scene.add(grp);
  return (SS.eyes = { grp, mat, sm, until: 0, born: 0, show: 0, lookT: 0 });
}
function updateEyes(dt, v) {
  const e = SS.eyes, G = SC.G, pl = SC.player;
  if (e && e.grp.visible) {
    const age = SS.clock - e.born, left = e.until - SS.clock;
    const o = Math.min(1, age / 0.12, Math.max(0, left / 0.18)); e.mat.opacity = o; e.sm.opacity = o * 0.9;
    const dx = e.grp.position.x - pl.position.x, dz = e.grp.position.z - pl.position.z, d = Math.hypot(dx, dz), look = (dx * Math.sin(G.yaw) + dz * Math.cos(G.yaw)) / (d || 1);
    e.lookT = look > 0.96 ? e.lookT + dt : 0; // staring straight at it makes it vanish
    if (left <= 0 || d < 12 || e.lookT > 0.5) { e.grp.visible = false; e.mat.opacity = 0; e.sm.opacity = 0; }
    return;
  }
  const dark = v.isNight || G.inCave;
  if (G.inCave || !dark || SS.stage !== "stirring" || v.day < A.island.eyes.fromDay || SS.clock < SS.nextEyes) return;
  SS.nextEyes = SS.clock + rr(A.island.eyes.everySecs);
  const ey = ensureEyes();
  for (let tries = 0; tries < 14; tries++) {
    const a = G.yaw + (Math.random() - 0.5) * 1.7, d = rr(A.island.eyes.range), x = pl.position.x + Math.sin(a) * d, z = pl.position.z + Math.cos(a) * d, h = SC.islandHeight(x, z);
    if (h < 0.9) continue;
    ey.grp.position.set(x, h + 1.3 + Math.random() * 0.5, z); ey.grp.visible = true; ey.born = SS.clock; ey.until = SS.clock + rr(A.island.eyes.showSecs); ey.lookT = 0; return;
  }
}

// ── cinematic: the escape ────────────────────────────────────────────────────────────────────────────────
function overlay() {
  if (SS.flash) return;
  SS.flash = document.createElement("div"); SS.flash.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:68;opacity:0;background:radial-gradient(ellipse at center,rgba(255,60,20,0.55) 0%,rgba(120,0,0,0.75) 100%);transition:opacity .08s ease-out";
  SS.banner = document.createElement("div"); SS.banner.style.cssText = "position:fixed;left:0;right:0;top:20%;text-align:center;pointer-events:none;z-index:69;opacity:0;transition:opacity .6s ease;color:#ff4a2a;font:800 clamp(26px,4.4vw,56px)/1.15 ui-sans-serif,system-ui,sans-serif;letter-spacing:.14em;text-shadow:0 0 22px #ff1a00,0 0 60px #7a0000,0 3px 0 #000;padding:0 16px";
  document.body.append(SS.flash, SS.banner);
}
function music(a, master) { // a low, rising drone with a dissonant tremolo and three heavy hits
  const t = a.currentTime + 0.05, out = a.createGain(); out.gain.value = 0.9; const lp = a.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(240, t); lp.frequency.linearRampToValueAtTime(900, t + 5.5); out.connect(lp).connect(master);
  for (const f of [55, 82.4, 116.5, 123.5]) tn(a, out, t, { type: "sawtooth", freq: f, to: f * 0.97, dur: 7, gain: 0.11, attack: 3.2 });
  for (const f of [466, 493]) tn(a, out, t + 0.6, { type: "sawtooth", freq: f, to: f * 0.92, dur: 5.2, gain: 0.025, attack: 2.2, vib: 8 });
  for (const dt of [2.5, 3.5, 4.5]) { tn(a, out, t + dt, { freq: 95, to: 30, dur: 1.2, gain: 0.7, attack: 0.004 }); nz(a, out, t + dt, { type: "lowpass", freq: 300, q: 0.5, dur: 0.9, gain: 0.35, attack: 0.004 }); }
  setTimeout(() => { try { out.disconnect(); lp.disconnect(); } catch { /* gone */ } }, 9000);
}
function startCine(reason) {
  const en = cliffsEntrance(), di = doorInfo(), G = SC.G;
  SS.cine = { t: 0, reason, roared: 0, cracks: 0, broke: false, banner: false, music: false, flashed: false, en, di };
  overlay();
  if (!(di && di.inside)) breakDoor(false); // not in the cave: the door simply breaks while you are away
  SC.pushToast(E.text.banner, true);
  void G;
}
function updateCine(dt) {
  const c = SS.cine, G = SC.G, T = E.cine, au = SC.getAudio(), pl = SC.player; c.t += dt;
  const t = c.t, ramp = clamp01(t / 1.2) * (1 - clamp01((t - T.totalSecs + 2.5) / 2.5));
  camShake(T.shakeMag * ramp, 420);
  const inCave3 = G.inCave === "cave3", src = inCave3 && c.di ? { x: c.di.x, z: c.di.z } : c.en ? { x: c.en.x, z: c.en.z } : { x: pl.position.x, z: pl.position.z + 30 };
  if (!c.flashed) { c.flashed = true; SS.flash.style.opacity = "1"; setTimeout(() => { if (SS.flash) { SS.flash.style.transition = "opacity 1.2s ease-out"; SS.flash.style.opacity = "0"; } }, T.flashMs * 0.25); emit(pl.position.x, pl.position.z, 5, 1, (a, o, tt) => { sThump(a, o, tt, 1.6); sCrack(a, o, tt, 1.2); }, 2); }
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
    SS.banner.innerHTML = E.text.banner + '<div style="font:600 clamp(14px,1.7vw,22px)/1.4 ui-sans-serif,system-ui,sans-serif;letter-spacing:.06em;color:#ffd0c0;text-shadow:0 2px 6px #000;margin-top:14px">' + sub + "<br>" + E.text.where + "</div>"; SS.banner.style.opacity = "1";
  }
  if (c.banner && t > T.bannerSecs && SS.banner.style.opacity === "1") SS.banner.style.opacity = "0";
  if (t >= E.emergeDelaySecs) { // the Warden walks out of the cave now: warden.js builds it (isWardenFree), here is the sound and dust at the cave mouth
    SS.cine = null; const sp = emergeSpot();
    if (sp) { emit(sp.x, sp.z, 200, 1.8, (a, o, tt) => sRoar(a, o, tt, 1), 4); SC.burst(sp.x, SC.islandHeight(sp.x, sp.z) + 1, sp.z, 0x7a6548, 40); }
  }
}

// ── the stone door ───────────────────────────────────────────────────────────────────────────────────────
export function doorLabel() {
  if (SS.stage === "escaped") return E.text.doorBroken;
  if (!E.rules.onDoor) return CT.door;
  return SS.doorConfirm > SS.clock ? E.text.doorForce : E.text.doorLabel;
}
export function doorInteract() {
  const G = SC.G;
  if (SS.stage === "escaped") { SC.pushToast(E.text.doorBroken, true); return; }
  if (!E.rules.onDoor) { SC.pushToast(CT.doorText, true); SC.playTone({ freq: 120, type: "square", duration: 0.2, gain: 0.12, slideTo: 90 }); return; }
  if (SS.doorConfirm > SS.clock) { // second press: force it
    SS.doorConfirm = 0; G.dbgReason = "door";
    SC.send({ type: "action", action: { type: "warden_door" } });
    shakeDoor(1.2, 0.12); SC.playNoiseBurst({ duration: 0.4, filterType: "lowpass", freq: 300, q: 0.5, gain: 0.3 });
    return;
  }
  SS.doorConfirm = SS.clock + E.doorConfirmSecs; SC.pushToast(E.text.doorWarn, true);
  shakeDoor(1.0, 0.07); setDoorGlow(0.9); emit(SC.player.position.x, SC.player.position.z, 5, 1, (a, o, t) => { sGrowl(a, o, t, 1.2); sThump(a, o, t, 1.1); }, 2);
  camShake(0.12, 500);
}

// ── per frame ────────────────────────────────────────────────────────────────────────────────────────────
export function updateWardenStory(dt) {
  if (!SC) return;
  const G = SC.G, v = G.view;
  if (!v) return; // no state from the server yet
  if (v.gameOver || v.win || G.menuMode) { if (SS.built || SS.cine || SS.flash) resetWardenStory(); return; }
  if (G.paused) return;
  if (G.escaping) { // the car / boat is leaving: the Warden's escape scene must not hang on the screen (its banner is only faded by the scene's own clock, which does not run now)
    if (SS.cine) { SS.cine = null; breakDoor(false); }
    if (SS.banner && SS.banner.style.opacity !== "0") SS.banner.style.opacity = "0";
    if (SS.flash && SS.flash.style.opacity !== "0") SS.flash.style.opacity = "0";
    return;
  }
  if (dt > 0.1) dt = 0.1;
  SS.clock += dt;
  const stage = stageNow(), pl = SC.player; if (!pl) return;
  // stage changes: the escape scene plays only when the stage turns to "escaped" while you are playing (never on a refresh / new game)
  if (stage !== SS.stage) {
    const prev = SS.stage; SS.lastStage = prev; SS.stage = stage;
    if (stage === "escaped" && prev && prev !== "escaped" && !SS.noCine) startCine(v.wardenEscapeReason || G.dbgReason || "debug");
    else if (stage === "escaped") breakDoor(false);
    if (stage !== "escaped") { SS.noCine = false; SS.cine = null; if (SS.flash) SS.flash.style.opacity = "0"; if (SS.banner) SS.banner.style.opacity = "0"; }
  }
  if (SS.built) showProps(v.day, SS.stage === "escaped");
  if (SS.cine) updateCine(dt);
  if (SS.stage === "escaped") { if (SS.eyes && SS.eyes.grp.visible) SS.eyes.grp.visible = false; return; } // the Warden itself (warden.js) takes over
  updateCaveSigns(dt, v);
  if (!G.inCave) updateIsland(dt, v);
  updateEyes(dt, v);
}

function dayK(v) { return 1 + 0.3 * (Math.min(v.day, 6) - 1); } // everything gets more frequent and louder as the days pass
function updateCaveSigns(dt, v) {
  const G = SC.G, pl = SC.player, CA = A.cave, di = doorInfo(), k = dayK(v), px = pl.position.x, pz = pl.position.z;
  if (di && !di.broken) setDoorGlow(Math.min(0.85, CA.redGlow.base + CA.redGlow.strengthPerDay * (v.day - 1)));
  if (G.inCave) {
    const at3 = G.inCave === "cave3", dd = di && at3 ? Math.hypot(di.x - px, di.z - pz) : 999;
    if (at3 && di && !di.broken) {
      if (SS.clock >= SS.nextDoorShake) { // the door shakes, dust falls, something thumps behind it
        SS.nextDoorShake = SS.clock + rr(CA.doorShakeEverySecs) / k;
        shakeDoor(CA.doorShakeSecs, CA.doorShakeMag * (0.8 + 0.25 * v.day));
        emit(di.x, di.z, 70, 0.9, (a, o, t) => { sThump(a, o, t, 1); if (Math.random() < 0.5) sThump(a, o, t + 0.42, 0.7); }, 2);
        if (dd < 40) { camShake(0.07 * clamp01(1 - dd / 40) + 0.015, 450); caveDust(CA.dustCount, px, pz, 5); }
      }
      if (SS.clock >= SS.nextScratch) { SS.nextScratch = SS.clock + rr(CA.scratchEverySecs) / k; emit(di.x, di.z, 60, 0.7, (a, o, t) => sScratch(a, o, t, 1), 2); }
      if (SS.clock >= SS.nextGrowl) { SS.nextGrowl = SS.clock + rr(CA.growlEverySecs) / k; emit(di.x, di.z, 80, 0.8 + 0.1 * v.day, (a, o, t) => sGrowl(a, o, t, 1), 3); }
    } else if (G.inCave === "cave2") { // the deep cave: far-off knocking and scratching, now and then a little dust
      if (SS.clock >= SS.nextScratch) { SS.nextScratch = SS.clock + rr(CA.scratchEverySecs) * 1.4 / k; emit(px + 20, pz, 60, 0.55, (a, o, t) => { sScratch(a, o, t, 1); }, 2); }
      if (SS.clock >= SS.nextDust) { SS.nextDust = SS.clock + rr(CA.dustEverySecs) / k; caveDust(Math.floor(CA.dustCount * 0.6), px, pz, 5); emit(px, pz, 30, 0.35, (a, o, t) => sThump(a, o, t, 0.6), 1); }
    }
  } else {
    // on the island near a cave mouth: growls and scratching drifting out of the rock
    for (const en of ZN.entrances) {
      const d = Math.hypot(en.x - px, en.z - pz); if (d > CA.island.range) continue;
      const cliffs = en.key === "cliffs";
      if (cliffs && SS.clock >= SS.nextIsleGrowl) { SS.nextIsleGrowl = SS.clock + rr(CA.island.growlEverySecs) / k; emit(en.x, en.z, CA.island.range, 0.75 + 0.08 * v.day, (a, o, t) => sGrowl(a, o, t, 0.9), 3); }
      if (SS.clock >= SS.nextIsleScratch) { SS.nextIsleScratch = SS.clock + rr(CA.island.scratchEverySecs) / k; emit(en.x, en.z, CA.island.range * 0.7, 0.5, (a, o, t) => sScratch(a, o, t, 0.8), 2); }
    }
  }
}
function updateIsland(dt, v) {
  const pl = SC.player, I = A.island, G = SC.G, en = cliffsEntrance();
  // distant roars on the stirring nights
  if (SS.stage === "stirring" && v.isNight && en && SS.clock >= SS.nextRoar) {
    SS.nextRoar = SS.clock + rr(I.roars.everySecs) / (1 + 0.1 * (v.day - 4));
    if (SS.clock > 8) emit(en.x, en.z, 240, I.roars.gain * (0.8 + 0.1 * (v.day - 4)), (a, o, t) => sRoar(a, o, t, 0.8), 4);
  }
  // birdsong by day; from day 4 it dies away suddenly, now and then
  const daylight = !v.isNight && v.weather !== "storm";
  if (SS.nextSilence === 0) SS.nextSilence = SS.clock + rr(I.birds.silentEverySecs);
  if (SS.stage === "stirring" && v.day >= I.birds.silentAfterDay && SS.clock >= SS.nextSilence && SS.clock >= SS.silentUntil) {
    SS.silentUntil = SS.clock + rr(I.birds.silentSecs); SS.nextSilence = SS.silentUntil + rr(I.birds.silentEverySecs);
    if (daylight) emit(pl.position.x, pl.position.z, 5, 0.6, (a, o, t) => { for (let i = 0; i < 7; i++) nz(a, o, t + i * 0.07, { type: "highpass", freq: 1800, q: 0.7, dur: 0.12, gain: 0.25, attack: 0.01 }); }, 1); // a flurry of wings, then nothing
  }
  if (daylight && SS.clock >= SS.silentUntil && SS.clock >= SS.nextBird) {
    SS.nextBird = SS.clock + rr(I.birds.everySecs);
    const a = Math.random() * 6.28, d = rnd(12, 40);
    emit(pl.position.x + Math.cos(a) * d, pl.position.z + Math.sin(a) * d, 60, 1, (au, o, t) => sBird(au, o, t, I.birds.gain / 0.05 * 0.35), 1);
  }
  void dt; void G;
}

export function skipCine() { // ?debug=1 only: no escape scene for the next escape (and end the one that is playing)
  SS.noCine = true; SS.cine = null; if (SS.flash) SS.flash.style.opacity = "0"; if (SS.banner) SS.banner.style.opacity = "0";
}
export function storyDebug() {
  return { stage: SS.stage, free: isWardenFree(), cine: SS.cine ? +SS.cine.t.toFixed(1) : null, props: SS.props.length, visible: SS.props.filter((p) => p.obj.visible).length, byKind: SS.props.reduce((o, p) => { o[p.kind] = (o[p.kind] || 0) + (p.obj.visible ? 1 : 0); return o; }, {}), silentLeft: Math.max(0, +(SS.silentUntil - SS.clock).toFixed(1)), eyes: !!(SS.eyes && SS.eyes.grp.visible) };
}
export function debugStoryTrigger(what) { // ?debug=1 only
  const v = SC.G.view, en = cliffsEntrance(), pl = SC.player;
  if (what === "roar" && en) emit(en.x, en.z, 400, 2, (a, o, t) => sRoar(a, o, t, 1.2), 4);
  else if (what === "growl" && en) emit(pl.position.x + 4, pl.position.z, 100, 1.5, (a, o, t) => sGrowl(a, o, t, 1.2), 3);
  else if (what === "eyes") { SS.nextEyes = 0; const keep = SS.stage; SS.stage = "stirring"; const day = v.day; v.day = Math.max(day, 5); const nt = v.isNight; v.isNight = true; updateEyes(0.016, v); v.isNight = nt; v.day = day; SS.stage = keep; }
  else if (what === "silence") { SS.silentUntil = SS.clock + 30; }
  else if (what === "shake") shakeDoor(1.5, 0.1);
  return storyDebug();
}
