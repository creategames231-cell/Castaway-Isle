// ── Areas on both islands ───────────────────────────────────────────────────────────────────────────────────
// Fixed, named places the player discovers while exploring (BALANCE.zones): the wreck on the beach, an abandoned camp, wreckage in the
// forest, an old settlement, an ancient stone circle (forest), and cliffs / a mesa with a big cave entrance plus a small hidden one.
// The cave entrances lead into the caves (caves.js): E at an entrance enters it (needs a light).
//
// How it hooks into the game:
//   layoutZones(mapId, baseHeight)  before the terrain mesh is built: computes the fixed spots, levels pads and cliff plateaus (zoneHeightMod).
//   buildZones(mapId)               after the terrain exists: builds the landmarks from Three.js primitives (no model files).
//   updateZones(dt)                 announces an area the first time the player gets close.
//   cliffClamp(pos, prevX, prevZ)   stops the player from walking up a cliff face (only the long ramp is walkable).
// Pickups reuse the game's ammoBoxes list ({ mesh, pos, taken, hidden, label, onTake }); onTake returning false = "looked, nothing taken".
import { BALANCE } from "/balance.js";

const Z = BALANCE.zones;
const D2R = Math.PI / 180;
export const ZN = { active: false, map: "", spots: {}, pads: [], cliffs: [], groups: [], res: { geo: [], mat: [] }, found: new Set(), anchors: {}, vehicle: null, entrances: [] };
let TL = null; // ctx from client.js
export function initZones(ctx) { TL = ctx; }

const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const mkRand = (seed) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

// ── layout: where everything is (deterministic: same places every game) ─────────────────────────────────────
export function layoutZones(mapId, baseH) {
  ZN.active = false; ZN.map = mapId; ZN.spots = {}; ZN.pads = []; ZN.cliffs = []; ZN.anchors = {}; ZN.found = new Set(); ZN.vehicle = null; ZN.entrances = [];
  const S = BALANCE.map.scale, defs = Z.maps[mapId] || Z.maps.forest;
  for (const [name, d] of Object.entries(defs)) {
    const a = d.a * D2R;
    let x = Math.cos(a) * d.r * S, z = Math.sin(a) * d.r * S;
    if (d.shore !== undefined) { // walk in from the sea until the ground is dry
      for (let rr = (d.r + 16) * S; rr > (d.r - 28) * S; rr -= 0.5) { x = Math.cos(a) * rr; z = Math.sin(a) * rr; if (baseH(x, z) >= d.shore) break; }
    }
    const h = baseH(x, z), len = Math.hypot(x, z) || 1, ix = -x / len, iz = -z / len; // (ix, iz): unit vector pointing inland
    const spot = { name, x, z, h, ix, iz, yaw: Math.atan2(ix, iz), pad: d.pad || Z.pad.radius }; // yaw: local +Z of a landmark points inland
    ZN.spots[name] = spot;
    if (name === "cliffs") ZN.cliffs.push({ x, z, h, ra: Math.atan2(iz, ix) }); else ZN.pads.push({ x, z, h, r: spot.pad });
  }
  const sw = ZN.spots.shipwreck; // the broken vehicle (escape point) sits a little inland of the wreck
  if (sw) { // the broken vehicle stands beside the wreck (not in it): 13 m along the beach, on whichever side is dry land
    const px = -sw.iz, pz = sw.ix;
    for (const side of [1, -1]) { let ok = false; for (let inward = 0; inward <= 8 && !ok; inward += 2) { const x = sw.x + px * 13 * side + sw.ix * inward, z = sw.z + pz * 13 * side + sw.iz * inward; if (baseH(x, z) >= 0.3) { ZN.vehicle = { x, z }; ok = true; } } if (ok) break; }
    if (!ZN.vehicle) ZN.vehicle = { x: sw.x + sw.ix * 9, z: sw.z + sw.iz * 9 };
  }
  ZN.active = true;
}

// terrain modifier: flat pads under the areas, and a plateau with a steep face (one gentle ramp) for the cliffs / mesa
export function zoneHeightMod(x, z, h) {
  if (!ZN.active) return h;
  const B = Z.pad.blend;
  for (const p of ZN.pads) {
    const dx = x - p.x, dz = z - p.z, R = p.r + B, d2 = dx * dx + dz * dz;
    if (d2 < R * R) h += (p.h - h) * (1 - sm(p.r, R, Math.sqrt(d2)));
  }
  const C = Z.cliff;
  for (const c of ZN.cliffs) {
    const dx = x - c.x, dz = z - c.z, reach = C.radius + C.ramp + 8, d2 = dx * dx + dz * dz;
    if (d2 > reach * reach) continue;
    const d = Math.sqrt(d2), a = Math.atan2(dz, dx), da = wrap(a - c.ra);
    const edgeW = C.edge + (C.ramp - C.edge) * Math.exp(-(da / C.rampWidth) * (da / C.rampWidth)); // wide (gentle) towards the island centre, narrow (steep) elsewhere
    const dd = d + 2.0 * Math.sin(3 * a + 1) + 1.3 * Math.sin(7 * a + 2);                              // irregular outline
    const t = 1 - sm(C.radius, C.radius + edgeW, dd);
    if (t > 0) h += (c.h + C.height + Math.sin(x * 0.35 + z * 0.2) * 0.12 - h) * t;
  }
  return h;
}

// keep random scenery (trees, rocks, pickups) out of the areas
export function zoneBlocked(x, z) {
  if (!ZN.active) return false;
  for (const k in ZN.spots) {
    const s = ZN.spots[k], R = k === "cliffs" ? Z.cliff.radius + Z.cliff.ramp * 0.5 + 6 : s.pad + 4;
    if (Math.hypot(x - s.x, z - s.z) < R) return true;
  }
  return false;
}
export function zoneCentres() { return ZN.active ? Object.values(ZN.spots).map((s) => ({ x: s.x, z: s.z })) : []; }
export function zoneClearPoints() { // points the grass / shrub passes keep away from, so nothing grows through a landmark
  const out = [];
  for (const k in ZN.spots) {
    if (k === "cliffs") continue;
    const s = ZN.spots[k]; out.push({ x: s.x, z: s.z });
    for (const [rad, n] of [[3.5, 8], [7, 12], [10.5, 14]]) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push({ x: s.x + Math.cos(a) * rad, z: s.z + Math.sin(a) * rad }); }
  }
  return out;
}
// each area gets its own ground colour around it, so the places do not all look alike from a distance
const TINT = { shipwreck: [0xd8c58e, 26], camp: [0x7a5c3a, 18], wreckage: [0x453d36, 16], settlement: [0x8a7050, 22], circle: [0x6d7868, 18], hidden: [0x34503a, 16] }; // [colour, radius in metres]
const TINT_DESERT = { shipwreck: [0xe8d6a0, 26], camp: [0xa8845a, 18], wreckage: [0x5a4a3a, 16], settlement: [0xb8946a, 22], hidden: [0x8a6a3e, 16] };
export function zoneTintAt(x, z, out) { // returns the blend weight (0 = none) and sets out (a THREE.Color) to the tint
  if (!ZN.active) return 0;
  let best = 0;
  for (const k in ZN.spots) {
    const t = (ZN.map === "ruins" ? TINT_DESERT : TINT)[k]; if (!t) continue;
    const s = ZN.spots[k], d = Math.hypot(x - s.x, z - s.z); if (d > t[1] * 1.3) continue;
    const w = (1 - sm(t[1] * 0.55, t[1] * 1.3, d)) * 0.8; if (w > best) { best = w; out.setHex(t[0]); }
  }
  return best;
}
export function partSpot(partName) { // world position for a vehicle part that lives in an area, or null
  for (const k in Z.parts) if (Z.parts[k] === partName && ZN.anchors[k]) return ZN.anchors[k];
  return null;
}

// slopes steeper than steepBlock cannot be walked up (the cliff face); sliding along the face still works
const _gH = (x, z) => TL.islandHeight(x, z);
const steepUp = (nx, nz, px, pz) => {
  const g = Math.hypot(_gH(nx + 0.4, nz) - _gH(nx - 0.4, nz), _gH(nx, nz + 0.4) - _gH(nx, nz - 0.4)) / 0.8;
  return g > Z.cliff.steepBlock && _gH(nx, nz) > _gH(px, pz) + 0.004;
};
export function cliffClamp(pos, px, pz) { // returns true when the move was (partly) blocked
  if (!ZN.active || !ZN.cliffs.length) return false;
  const c = ZN.cliffs[0], near = Z.cliff.radius + Z.cliff.ramp + 10;
  if (Math.hypot(pos.x - c.x, pos.z - c.z) > near) return false;
  const nx = pos.x, nz = pos.z;
  if (!steepUp(nx, nz, px, pz)) return false;
  if (!steepUp(nx, pz, px, pz)) pos.z = pz; else if (!steepUp(px, nz, px, pz)) pos.x = px; else { pos.x = px; pos.z = pz; }
  return true;
}

// ── landmarks ────────────────────────────────────────────────────────────────────────────────────────────────
export function makeKit(THREE, res = ZN.res) { // res: where the geometries / materials are collected for disposal
  const mats = new Map(), geos = new Map();
  const mat = (c, r = 0.9, m = 0, extra) => { const k = c + "|" + r + "|" + m + (extra ? JSON.stringify(extra) : ""); if (!mats.has(k)) { const o = new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: r, metalness: m }, extra || {})); res.mat.push(o); mats.set(k, o); } return mats.get(k); };
  const basic = (c, extra) => { const o = new THREE.MeshBasicMaterial(Object.assign({ color: c }, extra || {})); res.mat.push(o); return o; };
  const geo = (key, fn) => { if (!geos.has(key)) { const g = fn(); res.geo.push(g); geos.set(key, g); } return geos.get(key); };
  const put = (g, geometry, m, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => { const o = new THREE.Mesh(geometry, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(sx, sy, sz); o.castShadow = true; o.receiveShadow = true; g.add(o); return o; };
  return {
    THREE, mat, basic, geo, put,
    box: (g, w, h, d, m, x, y, z, rx, ry, rz) => put(g, geo("b" + w + "," + h + "," + d, () => new THREE.BoxGeometry(w, h, d)), m, x, y, z, rx, ry, rz),
    cyl: (g, rt, rb, h, m, x, y, z, rx, ry, rz, seg = 10) => put(g, geo("c" + rt + "," + rb + "," + h + "," + seg, () => new THREE.CylinderGeometry(rt, rb, h, seg)), m, x, y, z, rx, ry, rz),
    rock: (g, r, m, x, y, z, sx = 1, sy = 1, sz = 1, ry = 0) => put(g, geo("r" + r, () => new THREE.DodecahedronGeometry(r, 0)), m, x, y, z, 0, ry, 0, sx, sy, sz),
    torus: (g, r, t, m, x, y, z, rx, ry, rz, arc = Math.PI * 2) => put(g, geo("t" + r + "," + t + "," + arc, () => new THREE.TorusGeometry(r, t, 6, 14, arc)), m, x, y, z, rx, ry, rz),
    plane: (g, w, h, m, x, y, z, rx, ry, rz) => put(g, geo("p" + w + "," + h, () => new THREE.PlaneGeometry(w, h)), m, x, y, z, rx, ry, rz),
  };
}
const worldAt = (s, lx, lz) => ({ x: s.x + lx * Math.cos(s.yaw) + lz * Math.sin(s.yaw), z: s.z - lx * Math.sin(s.yaw) + lz * Math.cos(s.yaw) });
function palette(mapId) {
  return mapId === "ruins"
    ? { wood: 0xb59a72, woodDark: 0x8a7350, cloth: 0xcdbf98, cloth2: 0xa99a6e, stone: 0xb9a077, stoneDark: 0x8c7650, adobe: 0xcfae78, rust: 0x8a4b2a, moss: 0xa8995e, rock: 0xa8825a }
    : { wood: 0x6b4a2b, woodDark: 0x4a331d, cloth: 0x6e7550, cloth2: 0xb0a27a, stone: 0xa3a59d, stoneDark: 0x80827c, adobe: 0x7a6244, rust: 0x80452a, moss: 0x5f8a3f, rock: 0x85888a };
}
function placeGroup(g, s) { g.position.set(s.x, s.h, s.z); g.rotation.y = s.yaw; g.updateMatrixWorld(true); TL.scene.add(g); TL.decor.push(g); ZN.groups.push(g); }

// the wreck on the beach: ribs of a hull, a snapped mast and sail, barrels, crates, and the crate with the flashlight
function buildShipwreck(K, P, s) {
  const { THREE, box, cyl, torus, plane } = K, g = new THREE.Group(), R = mkRand(11);
  const wood = K.mat(P.wood, 0.9), dk = K.mat(P.woodDark, 0.95), steel = K.mat(0x7a7f85, 0.4, 0.7), cloth = K.mat(0xd8cfb4, 1, 0, { side: THREE.DoubleSide });
  const hull = new THREE.Group(); hull.position.set(-3, 0.1, -3.5); hull.rotation.set(0, 0.55, 0.12); g.add(hull);
  box(hull, 0.28, 0.28, 7.2, dk, 0, 0.2, 0);
  for (let i = 0; i < 8; i++) { // ribs: the starboard side is partly broken away
    const z = (i - 3.5) * 0.95, k = 1 - Math.abs(i - 3.5) * 0.07;
    box(hull, 0.14, 2.4 * k, 0.14, dk, -1.15 * k, 1.15 * k, z, 0, 0, -0.32);
    if (i % 3 !== 2) box(hull, 0.14, 2.4 * k * (i % 2 ? 0.7 : 1), 0.14, dk, 1.15 * k, 1.15 * k * (i % 2 ? 0.7 : 1), z, 0, 0, 0.32);
  }
  for (let k = 0; k < 4; k++) box(hull, 0.07, 0.34, 6.2 - k * 0.6, wood, -(0.5 + k * 0.33), 0.5 + k * 0.5, 0, 0, 0, -0.32); // planking on the port side
  box(hull, 1.9, 0.08, 6.4, wood, 0, 0.28, 0); for (let k = 0; k < 3; k++) box(hull, 0.07, 0.34, 3.6 - k * 0.9, wood, 0.55 + k * 0.33, 0.5 + k * 0.5, -1.4, 0, 0, 0.32); // deck + a few starboard planks
  box(hull, 0.3, 1.8, 0.3, dk, 0, 1.0, 3.6, 0.5, 0, 0);                                                      // bow post
  cyl(g, 0.12, 0.17, 5, dk, 2.6, 0.9, 2.2, 0, 0.5, 1.35, 8);                                                    // snapped mast lying across the sand
  plane(g, 2.6, 3.2, cloth, 3.7, 1.15, 1.7, 1.25, 0.5, 0.15);                                                    // torn sail
  for (let i = 0; i < 7; i++) box(g, 1.6 + R() * 1.4, 0.06, 0.25, i % 2 ? wood : dk, -6 + R() * 12, 0.04, -6 + R() * 9, 0, R() * 6.28, 0.02); // planks washed up
  for (const [x, z] of [[2.2, -4.2], [3.1, -3.6], [-6, 1.5]]) cyl(g, 0.38, 0.38, 0.9, dk, x, 0.45, z, 0, 0, 0, 10);  // barrels
  for (const [x, z, ry] of [[5.2, 0.8, 0.4], [-5, -5.5, 1.1], [0.5, 4.2, 0.2]]) box(g, 0.85, 0.7, 0.85, wood, x, 0.35, z, 0, ry, 0);      // crates
  torus(g, 0.34, 0.1, K.mat(0xc23a2a, 0.7), -1.5, 0.12, 4.5, Math.PI / 2, 0, 0);                                // lifebuoy
  torus(g, 0.5, 0.06, K.mat(0xb08a4c, 1), 4.6, 0.07, -2.2, Math.PI / 2, 0, 0);                                  // coil of rope
  // the flashlight crate: open lid, steel straps, the flashlight lying on top
  const cx = 2.8, cz = -1.4;
  box(g, 0.95, 0.7, 0.75, wood, cx, 0.35, cz, 0, 0.3, 0); box(g, 0.98, 0.05, 0.8, steel, cx, 0.72, cz, 0, 0.3, 0);
  box(g, 0.98, 0.7, 0.07, steel, cx, 0.35, cz + 0.1, 0, 0.3, 0); box(g, 0.98, 0.7, 0.07, steel, cx, 0.35, cz - 0.1, 0, 0.3, 0);
  box(g, 0.9, 0.06, 0.7, dk, cx - 0.35, 0.95, cz - 0.1, 0.5, 0.3, 0.25);
  const fl = new THREE.Group(); // flashlight
  K.cyl(fl, 0.04, 0.04, 0.3, K.mat(0x2b2f33, 0.4, 0.6), 0, 0, 0, 0, 0, Math.PI / 2, 10);
  K.cyl(fl, 0.075, 0.045, 0.1, K.mat(0xd9d2a0, 0.3, 0.7), 0.2, 0, 0, 0, 0, Math.PI / 2, 12);
  K.cyl(fl, 0.06, 0.06, 0.02, K.basic(0xfff3b0), 0.255, 0, 0, 0, 0, Math.PI / 2, 12);
  const fp = worldAt(s, cx, cz); fl.position.set(fp.x, s.h + 0.82, fp.z); fl.rotation.y = 0.5;
  placeGroup(g, s); TL.scene.add(fl); ZN.groups.push(fl);
  TL.addPickupBeam(fl, 0x7dd9ff, true);
  TL.ammoBoxes.push({ mesh: fl, pos: new THREE.Vector3(fp.x, s.h + 0.8, fp.z), taken: false, hidden: true, label: Z.text.flashlightLabel, onTake: () => { TL.G.hasFlashlight = true; TL.pushToast(Z.text.flashlight, true); TL.playTone({ freq: 520, type: "triangle", duration: 0.25, gain: 0.25, slideTo: 880 }); } });
}

// an abandoned expedition camp: two tents, a collapsed one, a cold fire, a table with papers (the Battery), crates, a tattered flag
function buildCamp(K, P, s) {
  const { THREE, box, cyl, rock, plane } = K, g = new THREE.Group(), R = mkRand(23);
  const c1 = K.mat(P.cloth, 1, 0, { side: THREE.DoubleSide }), c2 = K.mat(P.cloth2, 1, 0, { side: THREE.DoubleSide }), wood = K.mat(P.wood, 0.9), dk = K.mat(P.woodDark, 0.95), stone = K.mat(P.stoneDark, 1), char = K.mat(0x1b1713, 1);
  const shape = new THREE.Shape(); shape.moveTo(-1.25, 0); shape.lineTo(1.25, 0); shape.lineTo(0, 1.5); shape.closePath();
  const prism = K.geo("prism", () => { const gg = new THREE.ExtrudeGeometry(shape, { depth: 2.6, bevelEnabled: false }); gg.translate(0, 0, -1.3); return gg; });
  K.put(g, prism, c1, -4.2, 0, 1.2, 0, 0.5, 0); K.put(g, prism, c2, 4.4, 0, 1.8, 0, -0.4, 0);
  K.put(g, prism, c1, -1.5, 0, -5.2, 0.05, 0.1, 0.45, 1, 0.45, 1);                  // the third tent has collapsed
  for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.28; rock(g, 0.2, stone, Math.cos(a) * 0.75, 0.12, 1.5 + Math.sin(a) * 0.75, 1, 0.8, 1); } // cold fire ring
  for (const [x, z, ry] of [[-0.25, 1.4, 0.4], [0.25, 1.6, -0.5], [0, 1.9, 1.5]]) cyl(g, 0.07, 0.07, 0.8, char, x, 0.1, z, 0, ry, Math.PI / 2, 7);
  const tx = -0.2, tz = -1.6; // table
  box(g, 1.7, 0.07, 0.95, wood, tx, 0.82, tz); for (const [dx, dz] of [[-0.75, -0.4], [0.75, -0.4], [-0.75, 0.4], [0.75, 0.4]]) box(g, 0.08, 0.8, 0.08, dk, tx + dx, 0.4, tz + dz);
  for (let i = 0; i < 4; i++) plane(g, 0.3, 0.22, K.mat(0xe8e0c8, 1, 0, { side: THREE.DoubleSide }), tx + (R() - 0.5) * 1.1, 0.87, tz + (R() - 0.5) * 0.6, -Math.PI / 2, R() * 6, 0);
  cyl(g, 0.07, 0.09, 0.2, K.mat(0x8a8f96, 0.4, 0.7), tx + 0.55, 0.97, tz - 0.2, 0, 0, 0, 8);   // lantern
  for (const [x, z, ry] of [[3, -2.5, 0.3], [3.8, -3, 0.9], [-5.5, -2.5, 0.1]]) box(g, 0.9, 0.7, 0.8, wood, x, 0.35, z, 0, ry, 0);
  cyl(g, 0.38, 0.38, 0.9, dk, -3, 0.45, -3.4, 0, 0, 0, 10);
  cyl(g, 0.07, 0.07, 3.2, dk, 5.8, 1.6, -3.8, 0, 0, 0.05, 6); plane(g, 0.9, 0.55, K.mat(0x9a3a2a, 1, 0, { side: THREE.DoubleSide }), 6.3, 2.7, -3.8, 0, 0.1, -0.15); // flag pole + tattered banner
  cyl(g, 0.17, 0.17, 1.0, K.mat(0x6b5a45, 1), 0.2, 0.17, 3.6, 0, 0.4, Math.PI / 2, 8);                    // bedroll
  const bp = worldAt(s, tx + 0.15, tz); ZN.anchors.camp = new THREE.Vector3(bp.x, s.h + 0.86, bp.z);
  placeGroup(g, s);
}

// a crashed vehicle in the forest: tilted body, open hood, missing wheel, scorch mark, tracks leading in (the Engine part)
function buildWreckage(K, P, s) {
  const { THREE, box, cyl } = K, g = new THREE.Group(), R = mkRand(37);
  const rust = K.mat(P.rust, 0.7, 0.3), dk = K.mat(0x2a2b2e, 0.9), glass = K.mat(0x9fc4d4, 0.2, 0.1, { transparent: true, opacity: 0.35 }), tyre = K.mat(0x1d1d1f, 0.95), rim = K.mat(0xa7adb3, 0.4, 0.6);
  const scorch = new THREE.Mesh(K.geo("scorch", () => new THREE.CircleGeometry(4.4, 24).rotateX(-Math.PI / 2)), K.basic(0x14110f, { transparent: true, opacity: 0.55, depthWrite: false })); scorch.position.y = 0.03; g.add(scorch);
  const body = new THREE.Group(); body.position.set(0, 0.15, 0); body.rotation.set(0, 0.35, 0.14); g.add(body);
  box(body, 3.7, 0.55, 1.75, rust, 0, 0.7, 0); box(body, 1.7, 0.95, 1.65, rust, -0.45, 1.5, 0);
  box(body, 1.65, 0.05, 1.6, glass, -0.45, 1.97, 0); box(body, 0.05, 0.7, 1.5, glass, 0.38, 1.55, 0, 0, 0, 0.35);
  box(body, 1.3, 0.1, 1.7, rust, 1.6, 1.25, 0, 0, 0, 0.95);                           // hood, propped open
  box(body, 0.2, 0.3, 1.9, dk, 1.95, 0.5, 0); box(body, 0.2, 0.3, 1.9, dk, -1.95, 0.5, 0);
  for (const [x, z] of [[-1.2, 0.95], [-1.2, -0.95], [1.2, 0.95]]) { cyl(body, 0.45, 0.45, 0.32, tyre, x, 0.42, z, Math.PI / 2, 0, 0, 14); cyl(body, 0.25, 0.25, 0.34, rim, x, 0.42, z, Math.PI / 2, 0, 0, 10); } // one wheel missing
  cyl(g, 0.45, 0.45, 0.32, tyre, 3.6, 0.2, 2.3, 0.2, 0, 1.4, 14);                       // the wheel that came off
  for (let i = 0; i < 6; i++) box(g, 0.25 + R() * 0.3, 0.04, 0.2, rust, 2 + R() * 3, 0.03, -2 + R() * 4, 0, R() * 6, 0); // scattered plates
  for (const x of [-0.7, 0.7]) box(g, 0.28, 0.02, 9, K.mat(0x2b241c, 1), x - 7.5, 0.02, 0, 0, 0.35, 0); // tracks
  const ep = worldAt(s, 3.1, -0.3); ZN.anchors.wreckage = new THREE.Vector3(ep.x, s.h + 0.1, ep.z);
  placeGroup(g, s);
}

// an old settlement: ruined houses around a well, fence posts, a cart (the Wheel)
function buildSettlement(K, P, s, mapId) {
  const { THREE, box, cyl, torus, rock } = K, g = new THREE.Group(), R = mkRand(41);
  const wall = K.mat(P.adobe, 1), wood = K.mat(P.wood, 0.9), dk = K.mat(P.woodDark, 0.95), stone = K.mat(P.stone, 1), moss = K.mat(P.moss, 1);
  const house = (cx, cz, ry, w, d) => {
    const h = new THREE.Group(); h.position.set(cx, 0, cz); h.rotation.y = ry; g.add(h);
    const t = 0.28, H = 1.9;
    box(h, w, H, t, wall, 0, H / 2, -d / 2); box(h, t, H * 0.85, d, wall, -w / 2, H * 0.42, 0);
    box(h, w * 0.35, H * 0.7, t, wall, -w * 0.32, H * 0.35, d / 2); box(h, w * 0.3, H, t, wall, w * 0.35, H / 2, d / 2); // front wall with a doorway
    box(h, t, H * 0.45, d * 0.55, wall, w / 2, H * 0.22, -d * 0.2);                                                       // the other side has fallen
    box(h, w * 0.9, 0.12, 0.2, dk, 0, H * 0.78, -d * 0.1, 0.25, 0, 0.1); box(h, w * 0.7, 0.1, 0.2, dk, 0.2, H * 0.55, d * 0.2, -0.3, 0.3, -0.2); // fallen roof beams
    rock(h, 0.45, moss, -w / 2 + 0.3, 0.2, d / 2 - 0.3, 1.4, 0.5, 1);
  };
  house(-6.5, -3, 0.2, 4.2, 3.6); house(6.5, -4, -0.25, 3.8, 3.4); house(-5.5, 6, 3.4, 4.4, 3.2); house(5.8, 5.5, 2.8, 3.6, 3.6);
  torus(g, 0.95, 0.2, stone, 0, 0.42, 0, Math.PI / 2, 0, 0); cyl(g, 0.85, 0.85, 0.2, K.mat(0x0e1418, 1), 0, 0.2, 0, 0, 0, 0, 14); // well
  box(g, 0.14, 1.6, 0.14, dk, -1.05, 0.9, 0); box(g, 0.14, 1.6, 0.14, dk, 1.05, 0.9, 0); box(g, 2.3, 0.12, 0.14, dk, 0, 1.7, 0);
  for (let i = 0; i < 12; i++) { const a = 0.6 + i * 0.22; box(g, 0.1, 0.9 - R() * 0.3, 0.1, dk, Math.cos(a) * 9.5, 0.4, Math.sin(a) * 9.5, 0, 0, (R() - 0.5) * 0.3); } // broken fence
  const cx = 1.5, cz = 3.2; // cart
  box(g, 1.6, 0.12, 0.9, wood, cx, 0.7, cz, 0, 0.5, 0.08); for (const o of [-0.55, 0.55]) torus(g, 0.4, 0.07, dk, cx + o * Math.cos(0.5), 0.4, cz - o * Math.sin(0.5), 0, 0.5 + Math.PI / 2, 0);
  box(g, 1.3, 0.05, 0.06, dk, cx - 1.3, 0.6, cz + 0.7, 0, 0.5, 0.1);
  const wp = worldAt(s, cx + 0.9, cz + 1.3); ZN.anchors.settlement = new THREE.Vector3(wp.x, s.h + 0.1, wp.z);
  placeGroup(g, s);
}

// the ancient stone circle (forest): standing stones, an altar with faintly glowing runes (the Starter / alternator), an obelisk
function buildCircle(K, P, s) {
  const { THREE, box, cyl } = K, g = new THREE.Group(), R = mkRand(53);
  const stone = K.mat(P.stone, 1), dark = K.mat(P.stoneDark, 1), rune = K.basic(0x59f0d0, { transparent: true, opacity: 0.85 });
  for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.28, r = 6.2, hh = 2.2 + R() * 1.4; box(g, 0.9, hh, 0.55, i % 2 ? stone : dark, Math.cos(a) * r, hh / 2, Math.sin(a) * r, (R() - 0.5) * 0.12, -a + Math.PI / 2, (R() - 0.5) * 0.14); box(g, 0.5, 0.04, 0.02, rune, Math.cos(a) * (r - 0.3), hh * 0.65, Math.sin(a) * (r - 0.3), 0, -a + Math.PI / 2, 0); }
  box(g, 2.6, 0.55, 1.5, dark, 0, 0.28, 0); box(g, 2.2, 0.22, 1.2, stone, 0, 0.66, 0);
  for (let i = -2; i <= 2; i++) box(g, 0.06, 0.02, 0.9, rune, i * 0.34, 0.78, 0);          // glowing lines on the altar
  box(g, 1.6, 0.02, 0.06, rune, 0, 0.78, 0.35); box(g, 1.2, 0.02, 0.06, rune, 0, 0.78, -0.35);
  box(g, 0.8, 5, 0.8, dark, -3.4, 2.5, -2.4, 0, 0.4, 0.04); for (let i = 0; i < 5; i++) box(g, 0.5, 0.05, 0.02, rune, -3.4, 1 + i * 0.8, -2.0, 0, 0.4, 0); // obelisk with runes
  for (let i = 0; i < 6; i++) cyl(g, 0.5 + R() * 0.3, 0.6, 0.15, stone, (R() - 0.5) * 12, 0.05, (R() - 0.5) * 12, 0, R() * 6, 0, 7); // paving stones
  const ap = worldAt(s, 0, 0); ZN.anchors.circle = new THREE.Vector3(ap.x, s.h + 0.78, ap.z);
  placeGroup(g, s);
}

// a sealed cave entrance. big: a rock portal in the cliff face, planks nailed across, painted marks, climbing gear. small: a crevice between boulders
function sealedEntrance(K, P, x, z, h, outX, outZ, big, key) {
  const { THREE, box, cyl, rock, torus } = K, g = new THREE.Group(), R = mkRand(big ? 67 : 71);
  const rk = K.mat(P.rock, 1), rk2 = K.mat(P.stoneDark, 1), dk = K.mat(P.woodDark, 0.95), wood = K.mat(P.wood, 0.9), black = K.basic(0x030303), mark = K.basic(0xc23a2a, { transparent: true, opacity: 0.8 });
  const sc = big ? 1 : 0.55;
  if (big) {
    box(g, 1.5, 4.4, 1.9, rk, -2.2, 2.2, -0.2, 0, 0.1, 0.03); box(g, 1.5, 4.0, 1.9, rk2, 2.2, 2.0, -0.2, 0, -0.1, -0.03); box(g, 6.2, 1.2, 2.0, rk, 0, 4.5, -0.2, 0, 0, 0.02);
    for (let i = 0; i < 7; i++) rock(g, 0.5 + R() * 0.7, i % 2 ? rk : rk2, (R() - 0.5) * 7.5, 0.35, 0.8 + R() * 2, 1, 0.7, 1, R() * 6);
    box(g, 2.9, 3.7, 0.3, black, 0, 1.85, -0.9);                                                                 // the dark opening
    for (const [x2, rz] of [[-0.5, 0.75], [0.5, -0.75]]) box(g, 0.28, 3.6, 0.1, wood, x2, 1.8, 0.1, 0, 0, rz);   // planks across the opening
    for (const y of [0.7, 1.6, 2.5]) box(g, 3.1, 0.24, 0.1, dk, 0, y, 0.15, 0, 0, (R() - 0.5) * 0.06);
    box(g, 0.5, 0.06, 0.02, mark, -1.9, 3.0, 0.8); box(g, 0.06, 0.5, 0.02, mark, -1.9, 3.0, 0.8); box(g, 0.45, 0.06, 0.02, mark, 1.9, 2.5, 0.8, 0, 0, 0.8); box(g, 0.45, 0.06, 0.02, mark, 1.9, 2.5, 0.8, 0, 0, -0.8);
    torus(g, 0.4, 0.07, K.mat(0xb08a4c, 1), 4.2, 0.1, 1.8, Math.PI / 2, 0, 0); for (const x2 of [-4.4, -3.9]) cyl(g, 0.05, 0.05, 0.6, K.mat(0x7a7f85, 0.4, 0.7), x2, 0.3, 2.0, 0, 0, 0.1, 6); // rope coil + iron pegs
    for (const x2 of [-0.22, 0.22]) box(g, 0.07, 3.2, 0.07, wood, 5 + x2, 1.5, 1.0, 0.0, 0, -0.3);                 // a ladder leaning on the rock
    for (let i = 0; i < 6; i++) box(g, 0.5, 0.05, 0.05, wood, 5.5 - i * 0.18, 0.5 + i * 0.5, 1.0, 0, 0, 0);
  } else {
    for (const [dx, dy, r, a] of [[-1.1, 0.7, 0.9, 0], [1.1, 0.6, 0.8, 1], [0, 1.5, 0.8, 2], [-0.6, 0.3, 0.6, 3], [0.7, 0.3, 0.6, 4]]) rock(g, r, a % 2 ? rk : rk2, dx, dy, 0, 1.2, 1, 1, a);
    box(g, 0.7, 1.2, 0.3, black, 0, 0.6, -0.2);
    for (let i = 0; i < 5; i++) cyl(g, 0.0, 0.13, 0.8 + R() * 0.4, K.mat(P.moss, 1), (R() - 0.5) * 1.8, 0.4, 0.6 + R() * 0.5, (R() - 0.5) * 0.3, 0, (R() - 0.5) * 0.6, 5); // brush half-hiding it
    cyl(g, 0.04, 0.05, 1.3, dk, 1.8, 0.65, 1.4, 0, 0, 0.1, 6); box(g, 0.4, 0.4, 0.04, wood, 1.8, 1.25, 1.4); box(g, 0.25, 0.04, 0.02, mark, 1.8, 1.27, 1.43, 0, 0, 0.7); box(g, 0.25, 0.04, 0.02, mark, 1.8, 1.27, 1.43, 0, 0, -0.7); // carved marker
  }
  g.scale.setScalar(1); g.position.set(x, h, z); g.rotation.y = Math.atan2(outX, outZ); g.updateMatrixWorld(true);
  TL.scene.add(g); TL.decor.push(g); ZN.groups.push(g);
  const open = new THREE.Mesh(K.geo("open", () => new THREE.BoxGeometry(1, 1, 1)), K.basic(0x000000, { transparent: true, opacity: 0 })); // invisible mesh for the pickup entry
  open.position.set(x + outX * (big ? 1.6 : 1.2), h + 1, z + outZ * (big ? 1.6 : 1.2)); TL.scene.add(open); ZN.groups.push(open);
  TL.ammoBoxes.push({ mesh: open, pos: new THREE.Vector3(x + outX * 1.8, h, z + outZ * 1.8), taken: false, hidden: true, label: TL.enterCave ? BALANCE.caves.text.enter : Z.text.sealedLabel, onTake: () => { if (TL.enterCave) { TL.enterCave(key); return false; } TL.pushToast(Z.text.sealed, true); TL.playTone({ freq: 140, type: "square", duration: 0.18, gain: 0.12, slideTo: 100 }); return false; } });
  ZN.entrances.push({ key, x, z, h, outX, outZ, big });
  return g;
}

export function resetZones() {
  for (const g of ZN.groups) { if (g.removeFromParent) g.removeFromParent(); }
  ZN.groups.length = 0;
  for (const g of ZN.res.geo) g.dispose(); for (const m of ZN.res.mat) m.dispose();
  ZN.res.geo.length = 0; ZN.res.mat.length = 0; ZN.entrances.length = 0;
}

export function buildZones(mapId) {
  resetZones();
  const THREE = TL.THREE, K = makeKit(THREE), P = palette(mapId), sp = ZN.spots;
  if (sp.shipwreck) buildShipwreck(K, P, sp.shipwreck);
  if (sp.camp) buildCamp(K, P, sp.camp);
  if (sp.wreckage) buildWreckage(K, P, sp.wreckage);
  if (sp.settlement) buildSettlement(K, P, sp.settlement, mapId);
  if (sp.circle) buildCircle(K, P, sp.circle);
  if (sp.hidden) sealedEntrance(K, P, sp.hidden.x, sp.hidden.z, sp.hidden.h, sp.hidden.ix, sp.hidden.iz, false, "hidden");
  if (sp.cliffs && ZN.cliffs.length) { // big entrance at the foot of the cliff, on the side facing along the coast (90 degrees from the ramp)
    const c = ZN.cliffs[0], a = c.ra + Math.PI / 2, dx = Math.cos(a), dz = Math.sin(a), C = Z.cliff;
    let d = C.radius;
    for (; d < C.radius + C.edge + 12; d += 0.25) if (TL.islandHeight(c.x + dx * d, c.z + dz * d) < c.h + 0.5) break; // first point where the face reaches the ground
    const x = c.x + dx * (d - 0.4), z = c.z + dz * (d - 0.4), h = TL.islandHeight(x, z);
    sealedEntrance(K, P, x, z, h, dx, dz, true, "cliffs");
    const fp = worldAt({ x, z, yaw: Math.atan2(dx, dz) }, -3.2, 3.2); ZN.anchors.cliffs = new THREE.Vector3(fp.x, TL.islandHeight(fp.x, fp.z) + 0.05, fp.z); // the Fuel component lies at the foot, until Cave 2 exists
  }
}

// announce an area the first time the player walks up to it
export function updateZones() {
  if (!ZN.active || !TL.player) return;
  const px = TL.player.position.x, pz = TL.player.position.z;
  for (const k in ZN.spots) {
    if (ZN.found.has(k)) continue;
    const s = ZN.spots[k];
    let dx = s.x - px, dz = s.z - pz;
    if (k === "cliffs") { const e = ZN.entrances.find((q) => q.key === "cliffs"); if (e) { dx = e.x - px; dz = e.z - pz; } }
    if (Math.hypot(dx, dz) < Z.discoverRadius) {
      ZN.found.add(k);
      TL.pushToast(Z.text.found[k] || k, true);
      TL.playTone({ freq: 392, type: "triangle", duration: 0.3, gain: 0.2, slideTo: 587 });
    }
  }
}
