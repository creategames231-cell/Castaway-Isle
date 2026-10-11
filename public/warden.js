// ── Day 7: the Hollow Warden ─────────────────────────────────────────────────────────────────────────────
// One territorial guardian, built only from Three.js primitives (no model file). Everything Warden-specific lives in this file and in
// BALANCE.warden. client.js only: calls initWarden(ctx) once, updateWarden(dt) after updateCreatures(dt), resetWarden() wherever the
// world / creatures are cleared, and iterates ctx.radar next to creatures[] / guards[] for the minimap + threat arrow.
//
// The Warden is NOT in creatures[] / guards[]: those lists are one-hit-killable. It is in ctx.radar only while it is awake.
// The cache is pushed into the game's ammoBoxes list, so pickup, prompt, minimap icon and the +ammo reward all use the existing
// "pickup_ammo" action. All timing uses performance.now() timestamps checked in update (no setTimeout / setInterval to leak).
import { BALANCE } from "/balance.js";
import { ZN, solidAtPoint, solidBetween } from "/zones.js";
import { CAVE } from "/caves.js";
import { isWardenFree, emergeSpot, cliffsEntrance } from "/warden-story.js";

const W = BALANCE.warden;
// states: PATROL (roams the land along a waypoint loop, spots the player by sight / hearing), ALERT (spotted, grace period),
// STALK (hunts the player), WINDUP (900 ms telegraph), STRIKE (claw sweep, one hit check), COOLDOWN (backs away, no attacks), DEAD
const DEAD = "dead", PATROL = "patrol", ALERT = "alert", STALK = "stalk", WINDUP = "windup", STRIKE = "strike", COOLDOWN = "cooldown";
const SEARCH = "search", CHECK = "check", POUND = "pound", GUARD = "guard", EMERGE = "emerge"; // the hunt states: see the comment above updateWarden()

let C = null; // ctx from client.js
let S = blank(); // all mutable state; replaced wholesale by resetWarden()

function blank() {
  return {
    built: false, banner: false, state: PATROL, wps: [], wpi: 0, pauseUntil: 0, stuck: 0, lostTimer: 0, enterAt: 0, graceUntil: 0, nextAttackAt: 0, hitDone: false,
    cx: 0, cz: 0, root: null, rig: null, clues: null, cache: null, entry: null, res: null,
    posture: 0, postureTarget: 0, wind: 0, strike: 0, phase: 0, lastStep: 0, moving: false, curSpeed: 0, yaw: 0, eye: 0, red: 0,
    aura: null, dust: null, dustAcc: 0, heartCount: 0, nextHeartAt: 0, heartStage: 0, huntToasted: false,
    cacheDone: false, enraged: false, enrageUntil: 0, nextHumAt: 0, nextBeatAt: 0, beatStage: 0, inRadar: false,
    bane: null, baneRes: null, baneTried: false, hunting: false, hp: W.health, stagger: 0, shrugAt: 0, baneHinted: false,
    known: null, seenAt: -1e9, suspect: -1, checked: {}, searchPts: null, searchI: 0, searchEnd: 0, scanUntil: 0, roamT: null, nextRoamAt: 0, caveIgnore: false,
    guardUntil: 0, guardSpot: null, wasUnderground: false, checkSpot: null, inspectAt: 0, poundSpot: null, poundStart: 0, poundNext: 0, poundHits: 0, poundUp: false, tentUntil: 0,
    slowUntil: 0, blindUntil: 0, lure: null, lureToasted: false, flares: [], flareMat: null, flareTex: null, emerging: false, emergeUntil: 0,
    nextBreathAt: 0, exhaleAt: 0, exhaleV: 0, nextGrowlAt: 0, prevPx: null, prevPz: null, pspeed: 0, flinchAt: 0, D: null, sideSign: 1, stuckT: 0,
  };
}

export function initWarden(ctx) {
  C = ctx;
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
  if (C && S.bane) {
    C.scene.remove(S.bane.mesh);
    const j = C.ammoBoxes.indexOf(S.bane); if (j !== -1) C.ammoBoxes.splice(j, 1);
    for (const g of S.baneRes.geo) g.dispose();
    for (const m of S.baneRes.mat) m.dispose();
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
  }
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
  return { geo, mat, tex, groundG, g: { limb, claw, vine, torso, rib, ball, box, cyl, gemG }, m: { bark, dark, moss, lmoss, bone, vineM, eye, lantern, wood, metal, beamM, gemM, glow, auraM, groundM, dustM } };
}

// ── the creature: one Group, 55 meshes, ~3 m tall when upright (player ~1.8 m); front is +z ───────────────
function buildCreature(THREE, R) {
  const { g, m } = R;
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const rig = { legs: [], arms: [], vines: [], eyes: [], glows: [], eyeBase: m.eye.color.clone() };
  const mk = (parent, geo, mat, x, y, z, sx, sy, sz) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.scale.set(sx, sy, sz); parent.add(o); return o; };
  const grp = (parent, x, y, z) => { const o = new THREE.Group(); o.position.set(x, y, z); parent.add(o); return o; };

  const hips = grp(body, 0, 1.4, 0); rig.hips = hips;
  mk(hips, g.ball, m.bark, 0, 0, 0, 0.3, 0.17, 0.2);
  for (const sx of [-1, 1]) { // long, bent legs with knobbly knees and three-toed clawed feet
    const thigh = grp(hips, sx * 0.22, -0.02, 0); mk(thigh, g.limb, m.bark, 0, 0, 0, 0.17, 0.8, 0.17);
    const knee = grp(thigh, 0, -0.8, 0); mk(knee, g.ball, m.dark, 0, 0, 0.02, 0.11, 0.1, 0.11); mk(knee, g.limb, m.bark, 0, 0, 0, 0.13, 0.8, 0.13);
    const foot = grp(knee, 0, -0.8, 0); mk(foot, g.box, m.dark, 0, 0.04, 0.1, 0.22, 0.1, 0.4);
    for (let i = -1; i <= 1; i++) { const c = mk(foot, g.claw, m.bone, i * 0.07, 0.05, 0.3, 0.04, 0.2, 0.04); c.rotation.x = -Math.PI / 2; }
    rig.legs.push({ thigh, knee, sx });
  }
  const torso = grp(hips, 0, 0.1, 0); rig.torso = torso; // thin, hunched, ribbed, concave
  mk(torso, g.torso, m.bark, 0, 0, 0, 1.15, 1.1, 0.95);
  for (let i = 0; i < 3; i++) mk(torso, g.rib, m.dark, 0, 0.3 + i * 0.2, 0, 1.15, 1, 0.98);
  for (const sx of [-1, 1]) { // wide knobbly shoulders, very long arms, oversized hands with three long claws
    const L = sx < 0 ? W.arms.left : W.arms.right; // the left arm hangs much longer than the right
    mk(torso, g.ball, m.bark, sx * 0.5, 1.05, 0, 0.28, 0.2, 0.22);
    const sh = grp(torso, sx * 0.56, 1.05, 0); mk(sh, g.limb, m.bark, 0, 0, 0, 0.14, 0.8 * L, 0.14);
    const el = grp(sh, 0, -0.8 * L, 0); mk(el, g.limb, m.bark, 0, 0, 0, 0.12, 0.8 * L, 0.12); mk(el, g.ball, m.dark, 0, 0, 0.01, 0.09, 0.08, 0.09); // knobbly elbow
    const hand = grp(el, 0, -0.8 * L, 0); mk(hand, g.ball, m.dark, 0, 0, 0, 0.2, 0.14, 0.14);
    for (let i = -1; i <= 1; i++) { const c = mk(hand, g.claw, m.bone, i * 0.08, -0.02, 0.03, 0.045, 0.58 * W.arms.claw, 0.045); c.rotation.z = -i * 0.12; c.rotation.x = -0.25; }
    rig.arms.push({ sh, el, sx });
  }
  const neck = grp(torso, 0, 1.12, 0.05); rig.neck = neck; // hooded, narrow, faceless
  mk(neck, g.ball, m.bark, 0, 0.18, 0, 0.2, 0.28, 0.24);
  mk(neck, g.ball, m.dark, 0, 0.15, 0.14, 0.1, 0.14, 0.08);
  for (const sx of [-1, 1]) {
    const e = mk(neck, g.ball, m.eye, sx * 0.055, 0.19, 0.235, W.eye.size, W.eye.size * 0.8, W.eye.size); rig.eyes.push(e);
    const s = new THREE.Sprite(m.glow); s.position.copy(e.position); s.raycast = () => { }; s.renderOrder = 4; neck.add(s); rig.glows.push(s);
  }
  for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) { // antlers: bone-coloured spikes branching up and out of the hood
    const c = mk(neck, g.claw, m.bone, sx * (0.1 + i * 0.05), 0.36 + i * 0.04, -0.02, 0.035, 0.4 - i * 0.07, 0.035); c.rotation.set(Math.PI, 0, sx * (0.45 + i * 0.3));
  }
  for (let i = -2; i <= 2; i++) mk(neck, g.claw, m.bone, i * 0.036, 0.075, 0.235, 0.014, 0.09, 0.014); // a row of teeth in the dark mouth
  mk(neck, g.box, m.dark, 0, 0.275, 0.205, 0.26, 0.04, 0.07); // heavy brow over the eyes
  const mossAt = (parent, mat, x, y, z, sx, sy, sz) => { const o = mk(parent, g.ball, mat, x, y, z, sx, sy, sz); o.rotation.set(0.6, 0.9, 0.2); };
  mossAt(neck, m.moss, 0, 0.38, 0, 0.17, 0.07, 0.17); mossAt(neck, m.lmoss, 0.06, 0.34, -0.08, 0.1, 0.05, 0.1);
  mossAt(torso, m.moss, -0.45, 1.13, 0, 0.17, 0.07, 0.15); mossAt(torso, m.lmoss, 0.45, 1.13, 0, 0.15, 0.06, 0.14);
  mossAt(torso, m.moss, -0.1, 0.85, -0.2, 0.2, 0.12, 0.1); mossAt(torso, m.lmoss, 0.12, 0.6, -0.2, 0.16, 0.1, 0.09);
  mossAt(rig.arms[0].sh, m.moss, -0.08, -0.3, 0, 0.1, 0.16, 0.1); mossAt(rig.arms[1].sh, m.lmoss, 0.08, -0.45, 0, 0.09, 0.14, 0.09);
  const vine = (parent, x, y, z, w, len, ph) => { const o = mk(parent, g.vine, m.vineM, x, y, z, w, len, 1); o.userData.ph = ph; rig.vines.push(o); };
  vine(torso, -0.2, 0.95, 0.2, 0.07, 0.8, 0.0); vine(torso, 0.15, 0.9, 0.2, 0.06, 0.65, 1.7); vine(torso, 0, 0.75, 0.17, 0.05, 0.7, 3.1);
  vine(hips, -0.2, 0.02, 0.12, 0.07, 0.7, 4.4); vine(hips, 0.22, 0.02, 0.1, 0.06, 0.6, 2.2);
  vine(rig.arms[0].sh, -0.08, -0.2, 0.05, 0.07, 0.9, 5.2); vine(rig.arms[1].sh, 0.08, -0.15, 0.05, 0.06, 0.8, 0.9); vine(neck, 0, 0.3, -0.12, 0.06, 0.6, 3.8);
  rig.body = body;
  // dark fog: soft black sprites orbiting the body + a pool of shadow on the ground (all in root space, so they scale with it)
  const aura = [];
  for (let i = 0; i < W.aura.count; i++) { const s = new THREE.Sprite(m.auraM); s.raycast = () => { }; s.renderOrder = 1; root.add(s); aura.push({ s, a: (i / W.aura.count) * Math.PI * 2, r: 0.5 + (i % 3) * 0.28, y: 0.3 + (i * 0.37) % 2.9 }); }
  const ground = new THREE.Mesh(R.groundG, m.groundM); ground.rotation.x = -Math.PI / 2; ground.position.y = 0.04; ground.scale.setScalar(W.aura.groundSize); ground.renderOrder = 1; ground.raycast = () => { }; root.add(ground);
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
function findBaneSite() {
  const B = W.bane, H = C.islandHeight, T = W.territory;
  const far = (x, z, p, d) => !p || Math.hypot(x - p.x, z - p.z) >= d;
  const exit = C.boatSpot ? C.boatSpot.pos : null;
  for (let level = 0; level < 2; level++) {
    for (let i = 0; i < B.tries / 2; i++) {
      const a = Math.random() * Math.PI * 2, r = (15 + Math.random() * 43) * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r;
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
function spawnBane() {
  S.baneTried = true;
  const site = findBaneSite(); if (!site) return;
  const R = buildBane(C.THREE), h = C.islandHeight(site.x, site.z);
  R.group.position.set(site.x, h, site.z); C.scene.add(R.group);
  S.baneRes = R;
  S.bane = { mesh: R.group, pos: new C.THREE.Vector3(site.x, h, site.z), taken: false, hidden: true, isBane: true, label: W.bane.label, onTake: takeBane };
  C.ammoBoxes.push(S.bane); // existing pickup / prompt code handles it; hidden:true keeps it off the minimap until the hunt starts
}
function takeBane() {
  C.G.hasBane = true; C.G.weapon = "bane";
  C.playTone({ freq: 330, type: "triangle", duration: 0.5, gain: 0.3, slideTo: 880 });
  C.pushToast(W.bane.tookText, true);
}
function revealBane() {
  if (!S.bane || S.bane.taken || !S.bane.hidden) return;
  S.bane.hidden = false; S.bane.mesh.userData.pickupBeam.visible = true; S.bane.mesh.userData.pickupGem.visible = true;
}

// called by client.js meleeAttack(): only the Bane hurts the Warden; spear / others just get a message
export function hitWarden(kind, fx, fz) {
  if (!C || !S.built || S.state === DEAD) return;
  const pl = C.player.position, rp = S.root.position, dx = rp.x - pl.x, dz = rp.z - pl.z, d = Math.hypot(dx, dz);
  if (d > W.bane.reach || d < 0.001 || (dx * fx + dz * fz) / d < W.bane.dot) return;
  const now = performance.now();
  if (kind !== "bane") { if (now - S.shrugAt > 2500) { S.shrugAt = now; C.pushToast(W.bane.shrugText, true); } return; }
  S.hp -= 1; S.stagger = now + W.bane.staggerMs; C.send({ type: "action", action: { type: "warden_hit" } }); // the server keeps its hp / death, so a refresh does not heal it
  C.floatText("-1", "#9dff4a", rp);
  C.playTone({ freq: 220, type: "square", duration: 0.1, gain: 0.3, slideTo: 90 });
  if (S.hp <= 0) { die(now); return; }
  if (!S.hunting) startHunt();
  if (S.state === PATROL || S.state === ALERT || S.state === WINDUP || S.state === STRIKE || S.state === SEARCH || S.state === CHECK || S.state === POUND) { shakeTent(S.poundSpot, false); S.known = { x: C.player.position.x, z: C.player.position.z, t: now }; S.seenAt = now; enter(STALK, now); } // a hit wakes it / breaks its attack
  S.nextAttackAt = Math.max(S.nextAttackAt, now + W.bane.rearmGraceMs);
}
function die(now) {
  S.state = DEAD; S.enterAt = now; S.hunting = false; S.enraged = false; S.root.userData.windupAt = 0; removeFromRadar();
  C.playTone({ freq: 70, type: "sawtooth", duration: 1.6, gain: 0.35, slideTo: 25 });
  C.playNoiseBurst({ duration: 1.2, filterType: "lowpass", freq: 200, q: 0.5, gain: 0.25 });
  C.pushToast(W.bane.fallenText, true);
  C.registerKill();
}
function startHunt() { // from now on it chases the player anywhere on land; the Bane (beam + minimap icon) is revealed
  if (S.hunting || !W.hunt.enabled) return;
  S.hunting = true; revealBane();
  if (!S.huntToasted) { S.huntToasted = true; C.pushToast(W.huntText, true); }
  if (!C.G.hasBane && !S.baneHinted) { S.baneHinted = true; C.pushToast(W.bane.hint, true); }
}

// ── placement: one territory on the far side of the island, near the exit / relics, never on water or inside a shelter ring ──
function findTerritory() {
  const T = W.territory, R = T.radius, H = C.islandHeight, pl = C.player;
  const land = (x, z) => H(x, z) >= T.minLandHeight;
  const far = (x, z, p, d) => !p || Math.hypot(x - p.x, z - p.z) >= d;
  const exit = C.boatSpot ? C.boatSpot.pos : null;
  let best = null, bestScore = Infinity;
  for (let level = 0; level < 4 && !best; level++) { // relax items -> relics -> exit standoff -> spawn distance, never the shelter / land rules
    for (let i = 0; i < T.tries / 4; i++) {
      const a = Math.random() * Math.PI * 2, r = (22 + Math.random() * 36) * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r;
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
  const sp = S.forceT ? null : emergeSpot(); // freed: it walks out of the cliffs cave (warden-story.js owns the escape scene)
  const T = S.forceT || (sp ? { cx: sp.x, cz: sp.z } : findTerritory());
  if (!T) return false; // no safe land found: no Warden, rather than a guess
  const THREE = C.THREE, R = makeResources(THREE), H = C.islandHeight;
  const { root, rig } = buildCreature(THREE, R);
  S.res = R; S.rig = rig; S.root = root; S.cx = T.cx; S.cz = T.cz;
  root.position.set(T.cx, H(T.cx, T.cz) + 0.02, T.cz);
  root.scale.set(W.body.scaleX, W.body.scaleY, W.body.scaleX); // taller and much bulkier
  C.scene.add(root);
  let ca = Math.random() * Math.PI * 2, cxp = T.cx, czp = T.cz;
  for (let i = 0; i < 40; i++) { // the cache: inside the territory, a few metres from the Warden, on land
    const d = W.cache.offsetMin + Math.random() * (W.cache.offsetMax - W.cache.offsetMin);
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

function enter(state, now) {
  S.state = state; S.enterAt = now; S.hitDone = false; S.stuck = 0; if (state !== EMERGE) S.emerging = false; if (state !== POUND) S.poundUp = false;
  S.root.userData.windupAt = state === WINDUP ? now : 0; // client.js updateThreat() reads windupAt for the red screen-edge arrow / vignette
  addToRadar(); // the Warden is on the danger radar (within radar range) whenever it is alive
  const A = W.audio;
  if (state === ALERT) {
    S.graceUntil = now + W.detect.graceSecs * 1000; S.beatStage = 0; S.nextBeatAt = now;
    C.pushToast(W.hintText, true);
    C.playTone({ freq: 140, type: "sawtooth", duration: 0.7, gain: A.creakGain, slideTo: 90 }); // wood creak
    C.playNoiseBurst({ duration: 0.5, filterType: "highpass", freq: 3000, q: 0.5, gain: A.rustleGain }); // wet leaves
  } else if (state === WINDUP) {
    C.sfxGrowlAt(S.root, A.growl);
    C.playTone({ freq: 48, type: "sawtooth", duration: 0.9, gain: 0.3, slideTo: 30 }); // low sub-growl
  } else if (state === STRIKE) {
    C.playNoiseBurst({ duration: 0.22, filterType: "bandpass", freq: 900, q: 0.7, gain: A.whooshGain });
    C.playTone({ freq: 420, type: "sawtooth", duration: 0.2, gain: 0.2, slideTo: 120 });
    C.G.shakeW = false; C.G.shakeMag = 0.3; C.G.shakeUntil = now + 420; // existing camera shake (full strength for the strike)
  }
}
function disengage(now) { if (S.hunting) return; enter(PATROL, now); }

// walk toward (tx,tz): on land, off steep steps, out of built shelter rings; slides along the obstacle if the straight line is blocked
function stepOk(x, z, p, free) {
  const H = C.islandHeight;
  if (!S.emerging) for (const en of ZN.entrances) { const nd = Math.hypot(x - en.x, z - en.z); if (nd < W.cave.keepOut && nd < Math.hypot(p.x - en.x, p.z - en.z)) return false; } // it never walks into a cave mouth (it can always walk away from one)
  if (solidAtPoint(x, z, 0.7)) return false; // walls and locked doors of the new places
  return H(x, z) >= W.territory.minLandHeight * 0.6 && Math.abs(H(x, z) - H(p.x, p.z)) <= W.territory.maxStepHeight && (free || !inBuiltShelterRing(x, z, 1));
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
  if (st === STRIKE) { const t = clamp01((now - S.enterAt) / W.attack.strikeMs); S.strike = Math.sin(t * Math.PI * 0.5); S.wind = 1 - S.strike; }
  else { S.strike += (0 - S.strike) * Math.min(1, dt * A.windRate * 0.5); S.wind += (((st === WINDUP || (st === POUND && S.poundUp)) ? 1 : 0) - S.wind) * Math.min(1, dt * A.windRate); }
  const p = S.posture, w = S.wind, s = S.strike, tm = now / 1000;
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
  // eyes: dark while hidden, brighter with each state, a little brighter at night
  const target = (st === PATROL ? E.patrol : st === ALERT || st === EMERGE ? E.alert : st === STALK || st === SEARCH || st === CHECK || st === GUARD ? E.stalk : st === WINDUP || st === POUND ? E.windup : st === STRIKE ? E.strike : st === COOLDOWN ? E.cooldown : E.hidden)
    * (C.G.view && C.G.view.isNight ? E.nightMult : 1);
  S.eye += (target - S.eye) * Math.min(1, dt * E.fadeRate);
  const g = S.eye, on = g > 0.05, EC = W.eyeColor;
  const redT = st === DEAD ? 0 : (S.hunting || st === ALERT || st === WINDUP || st === STRIKE || st === STALK || st === SEARCH || st === POUND) ? 1 : 0;
  S.red += (redT - S.red) * Math.min(1, dt * EC.redRate);
  const er = EC.calm[0] + (EC.hunting[0] - EC.calm[0]) * S.red, eg = EC.calm[1] + (EC.hunting[1] - EC.calm[1]) * S.red, eb = EC.calm[2] + (EC.hunting[2] - EC.calm[2]) * S.red;
  S.res.m.eye.color.setRGB(er * g, eg * g, eb * g);
  S.res.m.glow.color.setRGB(er, eg, eb);
  { // fog + dust ride along with the pose update
    const aura = rg.aura, t2 = now / 1000, orbit = (Math.PI * 2) / W.aura.orbitSecs;
    for (let i = 0; i < aura.length; i++) { const a = aura[i], ang = a.a + t2 * orbit * (i % 2 ? 1 : -1); a.s.position.set(Math.cos(ang) * a.r, a.y + Math.sin(t2 * 0.7 + i) * 0.15, Math.sin(ang) * a.r); a.s.scale.setScalar(W.aura.size * (0.8 + 0.2 * Math.sin(t2 * 0.9 + i * 1.7))); }
    dustStep(dt);
  }
  for (let i = 0; i < 2; i++) { rg.eyes[i].visible = on; rg.glows[i].visible = on; rg.glows[i].scale.setScalar(E.spriteSize * (0.4 + g)); }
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

export function updateWarden(dt) {
  if (!C) return;
  const G = C.G, v = G.view;
  if (!v || v.gameOver || v.win || G.menuMode) { if (S.built || S.bane || S.flares.length) resetWarden(); return; } // over / won / menu: everything is torn down
  if (G.paused || G.escaping) return;
  if (!S.baneTried && C.player) spawnBane(); // the hidden weapon exists from the start of a run, so it can be found before the Warden is free
  if (!isWardenFree()) { G.wardenAtmos = 0; return; } // still sealed behind the stone door (stage trapped / stirring), or the escape scene is playing
  if (v.wardenDead && !S.built) return; // killed before a refresh: it stays dead
  const now = performance.now();
  if (!S.banner) { S.banner = true; if (v.day >= W.day) C.pushToast(W.bannerText); }
  if (!S.built && !trySpawn()) return;
  if (dt > 0.1) dt = 0.1;
  updateFlares(dt, now);
  if (S.state === DEAD) { pose(dt, now); G.wardenFear = 0; G.shakeW = false; G.wardenAtmos = 0; return; }

  const D = W.difficulty[G.level] || W.difficulty[2], K = earlyK(v), pl = C.player, r = S.root, rp = r.position;
  S.D = D;
  const px = pl.position.x, pz = pl.position.z, under = !!G.inCave;
  if (under) S.prevPx = null; else { if (S.prevPx !== null) S.pspeed = Math.hypot(px - S.prevPx, pz - S.prevPz) / Math.max(dt, 0.001); S.prevPx = px; S.prevPz = pz; }
  const dx = under ? 0 : px - rp.x, dz = under ? 0 : pz - rp.z, dist = under ? 999 : Math.hypot(dx, dz);
  const homeDist = under ? 999 : Math.hypot(px - S.cx, pz - S.cz);
  const inShelter = !under && C.isInShelter();
  const torchLit = !!G.hasTorch && !G.torchStowed && !!v.isNight; // a lit torch makes you easier to spot, but keeps it back when it gets close
  const SS = W.senses.sight, HR = W.senses.hearing;
  let sightR = SS.range * D.detect * K.sense * (v.isNight ? SS.nightMult : 1) * (v.weather === "storm" ? SS.stormMult : 1);
  if (torchLit) sightR *= SS.torchMult; if (G.hasFlashlight && G.flashOn) sightR *= SS.flashlightMult;
  const staggered = now < S.stagger, blind = now < S.blindUntil;
  const facing = dist > 0.01 ? (dx * Math.sin(S.yaw) + dz * Math.cos(S.yaw)) / dist : 1;
  const seen = !under && !inShelter && !blind && dist < sightR && (dist < SS.nearRadius * K.sense || facing > SS.fovDot);
  const noiseR = (G.sprintingNow ? HR.sprint : S.pspeed > 0.6 ? HR.walk : 0) * D.sense * K.sense * (inShelter ? 0.35 : 1);
  const heard = !under && !seen && dist < noiseR;
  S.moving = false;
  let faceX = 0, faceZ = 0, lookAtPlayer = false;

  if (seen) { S.known = { x: px, z: pz, t: now }; S.seenAt = now; }
  else if (heard) { const e = W.senses.noiseError; S.known = { x: px + (Math.random() - 0.5) * e, z: pz + (Math.random() - 0.5) * e, t: now, heard: true }; }
  if (inShelter && now - S.seenAt < 4000) { let bd = 1e9; for (const sp of builtSpots()) { const d = sp.pos.distanceTo(pl.position); if (d < bd) { bd = d; S.suspect = sp.id; } } } // it saw you duck into a shelter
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
  if (under) {
    if (!S.wasUnderground) {
      S.wasUnderground = true; S.guardUntil = now + W.cave.guardSecs * 1000; S.known = null; S.suspect = -1; shakeTent(S.checkSpot, false);
      const ret = CAVE.ret, out = ret ? { x: Math.sin(ret.yaw), z: Math.cos(ret.yaw) } : null;
      S.guardSpot = ret ? { x: ret.x + out.x * Math.max(0, W.cave.standoff - 3.6), z: ret.z + out.z * Math.max(0, W.cave.standoff - 3.6), lx: ret.x, lz: ret.z } : null;
      if (S.state !== DEAD && S.guardSpot) enter(GUARD, now); else enter(PATROL, now);
    }
  } else if (S.wasUnderground) { S.wasUnderground = false; S.caveIgnore = false; S.guardSpot = null; if (S.state === GUARD) enter(PATROL, now); }

  const spdBase = W.hunt.speed * D.stalk * K.speed;
  switch (S.state) {
    case EMERGE: { // walking out of the cave mouth (the roar and dust were played by warden-story.js)
      step(S.cx, S.cz, W.move.emergeSpeed * K.speed, dt); faceX = S.cx - rp.x; faceZ = S.cz - rp.z;
      if (Math.hypot(S.cx - rp.x, S.cz - rp.z) < 1.5 || now > S.emergeUntil) { S.emerging = false; S.roamT = null; if (seen) enter(ALERT, now); else { S.known = { x: px, z: pz, t: now }; S.seenAt = now - 1500; enter(STALK, now); } } // it knows you are out there
      break;
    }
    case PATROL: { // roams the island, pulled towards where you are; notices you by sight (cone in front) or hearing
      if (!under && seen) { enter(ALERT, now); break; }
      if (!under && (heard || S.lure)) { if (S.lure) S.known = { x: S.lure.x, z: S.lure.z, t: now }; startSearch(now); break; }
      if (now < S.pauseUntil) { S.yaw += dt * W.patrol.scanRate; r.rotation.y = S.yaw; break; }
      if (!S.roamT || now > S.nextRoamAt || Math.hypot(S.roamT.x - rp.x, S.roamT.z - rp.z) < W.patrol.arrive) {
        if (S.roamT && Math.hypot(S.roamT.x - rp.x, S.roamT.z - rp.z) < W.patrol.arrive) { S.roamT = null; S.pauseUntil = now + W.patrol.pauseSecs * 1000 * 0.5; break; }
        S.roamT = pickRoam(under || S.caveIgnore ? null : pl.position, W.hunt.persistent && !under); S.nextRoamAt = now + W.track.retargetSecs * 1000;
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
      if (!seen && now - S.seenAt > W.senses.sightLostSecs * 1000) { startSearch(now); break; }
      if (!W.hunt.persistent && dist > W.hunt.loseRange) { S.lostTimer += dt; if (S.lostTimer > W.hunt.loseSecs) { S.hunting = false; S.enraged = false; S.lostTimer = 0; S.huntToasted = false; enter(PATROL, now); break; } } else S.lostTimer = 0;
      const tgt = seen ? { x: px, z: pz } : S.known || { x: px, z: pz };
      lookAtPlayer = seen;
      const attackOk = seen && dist < W.detect.windupRadius && !solidBetween(rp.x, rp.z, px, pz) && now >= S.graceUntil && now >= S.nextAttackAt && !inShelter && !staggered && !blind;
      if (attackOk) { enter(WINDUP, now); break; }
      let sp = spdBase * (S.enraged ? W.enrage.speedMult : 1);
      if (dist < W.hunt.closeRange) sp *= lerp1(1, W.hunt.closeBoost, 1 - dist / W.hunt.closeRange); // more dangerous the closer it gets
      const TR = W.defend.torch;
      if (torchLit && seen && dist < TR.range) { // a lit torch held close: it slows, flinches, and hesitates before attacking
        sp *= TR.speedMult;
        if (now - S.flinchAt > 2500) { S.flinchAt = now; S.stagger = now + TR.flinchSecs * 1000; S.nextAttackAt = Math.max(S.nextAttackAt, now + TR.cooldownAdd * 1000); C.playNoiseBurst({ duration: 0.4, filterType: "highpass", freq: 2500, q: 0.6, gain: 0.25 }); C.playTone({ freq: 160, type: "sawtooth", duration: 0.35, gain: 0.18, slideTo: 90 }); }
      }
      if (!staggered && Math.hypot(tgt.x - rp.x, tgt.z - rp.z) > (seen ? W.detect.minApproach : 1.5)) { step(tgt.x, tgt.z, sp, dt); faceX = tgt.x - rp.x; faceZ = tgt.z - rp.z; }
      else if (!seen && Math.hypot(tgt.x - rp.x, tgt.z - rp.z) <= 1.5) startSearch(now);
      break;
    }
    case SEARCH: { // at the last known spot, then a few points around it, looking about
      if (!under && seen) { enter(STALK, now); break; }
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
        const inside = playerInSpot(sp), suspects = S.suspect === sp.id && now - S.seenAt < 9000;
        if (W.shelter.canBreak && (inside || suspects)) { S.poundStart = now; S.poundNext = now + 300; S.poundHits = 0; S.poundSpot = sp; enter(POUND, now); }
        else { S.checked[sp.id] = now + 45000; S.checkSpot = null; S.suspect = -1; startSearch(now); }
      }
      break;
    }
    case POUND: { // tearing at the shelter: it holds for a while (weaker shelters give way sooner), then collapses
      const sp = S.poundSpot;
      if (!sp || !builtSpots().includes(sp)) { shakeTent(sp, false); S.poundSpot = null; enter(PATROL, now); break; }
      faceX = sp.pos.x - rp.x; faceZ = sp.pos.z - rp.z;
      if (seen && !playerInSpot(sp)) { shakeTent(sp, false); enter(STALK, now); break; } // you came out: it goes for you
      if (now >= S.poundNext) {
        S.poundNext = now + W.shelter.hitEverySecs * 1000; S.poundHits++; S.strike = 1; S.wind = 0;
        S.tentUntil = now + 140;
        C.playNoiseBurst({ duration: 0.18, filterType: "bandpass", freq: 700, q: 1.2, gain: 0.5 }); C.playTone({ freq: 80, type: "sine", duration: 0.25, gain: 0.5, slideTo: 38 });
        C.burst(sp.pos.x, sp.pos.y + 0.6, sp.pos.z, 0x7a6548, 6);
        if (playerInSpot(sp)) { G.shakeW = false; G.shakeMag = 0.22; G.shakeUntil = now + 300; if (S.poundHits === 1) C.pushToast(W.shelter.poundText, true); }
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
    case WINDUP: // rears back, arms up, eyes flare: a readable 900 ms telegraph, no damage
      lookAtPlayer = true;
      if (under) enter(GUARD, now);
      else if (dist > W.detect.windupRadius + 2.5 || blind) enter(STALK, now);
      else if (now - S.enterAt >= W.attack.windupMs * D.windup) enter(STRIKE, now);
      break;
    case STRIKE: // fast long-armed sweep; exactly one hit check, through the game's own sendDamage (dodge + throttle + server clamp)
      lookAtPlayer = true;
      if (!S.hitDone && now - S.enterAt >= W.attack.strikeMs * W.attack.hitAt) {
        S.hitDone = true;
        if (!under && !inShelter && dist < W.attack.reach && !solidBetween(rp.x, rp.z, px, pz)) { // (a wall between you and it stops the claw)
          const amt = Math.min(W.attack.damageCap, (W.attack.damageMin + Math.random() * (W.attack.damageMax - W.attack.damageMin)) * D.damage);
          C.sendDamage("warden", rp, amt);
        }
      }
      if (now - S.enterAt >= W.attack.strikeMs) { S.nextAttackAt = now + W.attack.cooldownSecs * 1000 * D.cooldown; enter(COOLDOWN, now); }
      break;
    case COOLDOWN: // backs off from the player, eyes dim, no attacks until the timer is up
      lookAtPlayer = !under;
      if (!under) step(rp.x - dx, rp.z - dz, W.move.cooldownBackSpeed, dt);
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
  if (S.moving) { const st = Math.floor(S.phase / Math.PI); if (st !== S.lastStep) { S.lastStep = st; stomp(dist); } }
  pose(dt, now);
  if (under) { G.wardenFear = 0; G.shakeW = false; G.wardenAtmos = 0; return; }
  fearFx(now, dist, inShelter);
  ambientAudio(now, homeDist, dist);
  huntAudio(now, dist);
  if (S.state !== PATROL && S.state !== GUARD) C.threat(dist); // adds to the shared fear / growl system once it has noticed the player
}

// ?debug=1 only (client.js __dbg.spawnWarden): put the Warden's home at (x, z). Builds it now if it is not built yet, otherwise moves it.
export function debugPlaceWarden(x, z) {
  S.forceT = { cx: x, cz: z };
  if (S.built) { S.root.position.set(x, C.islandHeight(x, z) + 0.02, z); S.cx = x; S.cz = z; if (S.state === DEAD) return; S.emerging = false; S.roamT = null; enter(PATROL, performance.now()); }
}
export function wardenDebug() { return { built: S.built, state: S.state, hunting: S.hunting, red: +S.red.toFixed(2), eye: +S.eye.toFixed(2), hp: S.hp, yaw: +S.yaw.toFixed(2), enraged: S.enraged, known: S.known && { x: Math.round(S.known.x), z: Math.round(S.known.z), heard: !!S.known.heard }, suspect: S.suspect, check: S.checkSpot && S.checkSpot.id, pound: S.poundSpot && { id: S.poundSpot.id, hits: S.poundHits, secs: +((performance.now() - S.poundStart) / 1000).toFixed(1) }, guard: S.guardSpot && { x: Math.round(S.guardSpot.x), z: Math.round(S.guardSpot.z) }, slow: performance.now() < S.slowUntil, blind: performance.now() < S.blindUntil, lure: !!S.lure, flares: S.flares.length, pos: S.root && [+S.root.position.x.toFixed(1), +S.root.position.z.toFixed(1)], speedNow: +S.curSpeed.toFixed(2), heartStage: S.heartStage, heartCount: S.heartCount, heartIn: Math.round(S.nextHeartAt - performance.now()), dust: S.dust ? Array.from(S.dust.age).filter((a) => a < W.dust.life).length : -1 }; } // ?debug=1 only
