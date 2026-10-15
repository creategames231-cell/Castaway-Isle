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
import { shuffleZoneSlots, applyZoneLayout } from "/terrain.js";

const Z = BALANCE.zones;
const D2R = Math.PI / 180;
export const ZN = { indoor: [], active: false, map: "", spots: {}, pads: [], cliffs: [], groups: [], res: { geo: [], mat: [] }, found: new Set(), anchors: {}, vehicle: null, entrances: [], gates: {}, anims: [], solids: [], river: null, lookoutTop: null, lookoutSeen: false };
let TL = null; // ctx from client.js
export function initZones(ctx) { TL = ctx; }

const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const mkRand = (seed) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

// ── layout: where everything is (deterministic: same places every game) ─────────────────────────────────────
export function layoutZones(mapId, baseH, worldSeed, layout, partAt) { // layout: { area: { a, r } } chosen by the server (zoneLayoutFor); without it the same shuffle is worked out here from the seed
  ZN.indoor = []; ZN.active = false; ZN.map = mapId; ZN.spots = {}; ZN.pads = []; ZN.cliffs = []; ZN.anchors = {}; ZN.found = new Set(); ZN.vehicle = null; ZN.entrances = []; ZN.gates = {}; ZN.anims = []; ZN.solids = []; ZN.river = null; ZN.lookoutTop = null; ZN.lookoutSeen = false; ZN.partAt = partAt || {};
  const S = BALANCE.map.scale, base0 = Z.maps[mapId] || Z.maps.forest;
  const defs = layout ? applyZoneLayout(base0, layout) : worldSeed && Z.shuffleAreas ? shuffleZoneSlots(base0, worldSeed, baseH, S) : base0; // no seed = the original fixed layout
  for (const [name, d] of Object.entries(defs)) {
    const a = d.a * D2R;
    let x = Math.cos(a) * d.r * S, z = Math.sin(a) * d.r * S;
    if (d.shore !== undefined) { // walk in from the sea until the ground is dry
      for (let rr = (d.r + 16) * S; rr > (d.r - 28) * S; rr -= 0.5) { x = Math.cos(a) * rr; z = Math.sin(a) * rr; if (baseH(x, z) >= d.shore) break; }
    }
    let h = baseH(x, z); const len = Math.hypot(x, z) || 1, ix = -x / len, iz = -z / len; // (ix, iz): unit vector pointing inland
    if (d.dh) h = Math.max(0.12, h + d.dh); // a pad lower (swamp, quarry) than the land around it
    const spot = { name, x, z, h, ix, iz, yaw: Math.atan2(ix, iz), pad: d.pad || Z.pad.radius }; // yaw: local +Z of a landmark points inland
    ZN.spots[name] = spot;
    if (name === "cliffs") ZN.cliffs.push({ x, z, h, ra: Math.atan2(iz, ix) }); else ZN.pads.push({ x, z, h, r: spot.pad });
  }
  const rb = ZN.spots.riverbed; // the dry river: a winding channel running inland along the riverbed's local +Z
  if (rb) { const pts = []; for (let i = -5; i <= 5; i++) { const t = i * 9, lat = Math.sin(i * 0.8) * 4; pts.push({ x: rb.x + rb.ix * t - rb.iz * lat, z: rb.z + rb.iz * t + rb.ix * lat }); } ZN.river = { pts, w: 3.6, depth: 1.2, cx: rb.x, cz: rb.z, reach: 62 }; }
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
  const RV = ZN.river;
  if (RV && Math.abs(x - RV.cx) < RV.reach && Math.abs(z - RV.cz) < RV.reach) { // the dry riverbed: a channel cut into the ground
    let dmin = 1e9;
    for (let i = 0; i < RV.pts.length - 1; i++) { const a = RV.pts[i], b = RV.pts[i + 1], abx = b.x - a.x, abz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz))), d = Math.hypot(x - a.x - abx * t, z - a.z - abz * t); if (d < dmin) dmin = d; }
    if (dmin < RV.w * 1.7) h -= RV.depth * (1 - sm(RV.w * 0.5, RV.w * 1.7, dmin));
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
const TINT = { shipwreck: [0xd8c58e, 26], camp: [0x7a5c3a, 18], wreckage: [0x453d36, 16], settlement: [0x8a7050, 22], circle: [0x6d7868, 18], hidden: [0x34503a, 16], lumber: [0x6b5636, 16], station: [0x55604a, 14], cabin: [0x5a4a30, 13], swamp: [0x2b3626, 22], waterfall: [0x4a5a50, 14], tower: [0x7a7060, 12] }; // [colour, radius in metres]
const TINT_DESERT = { shipwreck: [0xe8d6a0, 26], camp: [0xa8845a, 18], wreckage: [0x5a4a3a, 16], settlement: [0xb8946a, 22], hidden: [0x8a6a3e, 16], temple: [0xb89a68, 18], library: [0xc8a870, 16], quarry: [0x8a7a68, 20], watchtower: [0xa89060, 12], riverbed: [0xb0905c, 16], caravan: [0xa07a4a, 14] };
export function zoneTintAt(x, z, out) { // returns the blend weight (0 = none) and sets out (a THREE.Color) to the tint
  if (!ZN.active) return 0;
  let best = 0;
  for (const k in ZN.spots) {
    const t = (ZN.map === "ruins" ? TINT_DESERT : TINT)[k]; if (!t) continue;
    const s = ZN.spots[k], dx = x - s.x, dz = z - s.z, d2 = dx * dx + dz * dz, lim = t[1] * 1.3; if (d2 > lim * lim) continue; const d = Math.sqrt(d2);
    const w = (1 - sm(t[1] * 0.55, t[1] * 1.3, d)) * 0.8; if (w > best) { best = w; out.setHex(t[0]); }
  }
  return best;
}
const partsHere = () => Object.assign({}, Z.parts, ZN.partAt || {}); // area -> part for THIS game (the server shuffled some of them)
export function partSpot(partName) { // world position for a vehicle part that lives in an area, or null
  const P = partsHere();
  for (const k in P) if (P[k] === partName && ZN.anchors[k]) return ZN.anchors[k];
  return null;
}
export function partWhere(partName) { // "in the abandoned expedition camp": where a part is this game, for the notes
  const P = partsHere();
  for (const k in P) if (P[k] === partName && ZN.anchors[k]) return Z.text.partWhere[k] || "somewhere out in the wild";
  return "somewhere out in the wild";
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
  const flItem = { mesh: fl, pos: new THREE.Vector3(fp.x, s.h + 0.8, fp.z), taken: false, hidden: true, label: Z.text.flashlightLabel, carry: "light", carryKey: "flashlight", onTake: () => { TL.send({ type: "action", action: { type: "take_gear", item: "flashlight" } }); TL.pushToast(Z.text.flashlight, true); TL.playTone({ freq: 520, type: "triangle", duration: 0.25, gain: 0.25, slideTo: 880 }); } };
  TL.ammoBoxes.push(flItem);
  if (TL.G.view && TL.G.view.hasFlashlight) { // after a refresh the server still says you carry it: it is not lying in the crate again
    flItem.taken = true; TL.softHide(fl); (TL.G.carried || (TL.G.carried = {})).flashlight = { mesh: fl, dy: fl.position.y - TL.islandHeight(fp.x, fp.z), item: flItem };
  }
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

// ── Phase 3 locations ───────────────────────────────────────────────────────────────────────────────────────────
// Six new places per island (BALANCE.zones.maps). Each one is built from primitives and has a purpose: a clue note (the parts list shows what it says),
// supplies, a key, a gated part, or a view. Anything the player takes is saved on the server (items / hutsLooted), never given twice.
// Gates: ZN.gates[key]() is true while that location's part is still locked. Solids: walls and doors the player cannot walk through.
const LT = Z.text.loc, NOTES = () => (Z.text.notes[ZN.map] || Z.text.notes.forest);
const hasItem = (id) => !!(TL.G.view && (TL.G.view.items || []).includes(id));
const collect = (id) => { if (!hasItem(id)) TL.send({ type: "action", action: { type: "collect_item", id } }); };
const entryAt = (s, lx, lz, ly, label, onTake) => { // an interaction spot in a location's local frame (invisible mesh + the shared pickup list)
  const p = worldAt(s, lx, lz), h = TL.islandHeight(p.x, p.z) + ly;
  const mesh = new TL.THREE.Mesh(new TL.THREE.BoxGeometry(0.2, 0.2, 0.2), new TL.THREE.MeshBasicMaterial({ visible: false })); mesh.position.set(p.x, h, p.z); TL.scene.add(mesh); ZN.groups.push(mesh);
  const e = { mesh, pos: new TL.THREE.Vector3(p.x, h, p.z), taken: false, hidden: true, label, onTake }; TL.ammoBoxes.push(e); return e;
};
// A clue note: shows its text and saves it once. The digit in it ({d}) is picked by the server for this run and only arrives once the note is collected.
export function readNote(id) {
  const n = NOTES()[id]; if (!n) return;
  const show = () => { const d = TL.G.view && TL.G.view.noteDigits && TL.G.view.noteDigits[id]; TL.pushToast(n.text.replace("{d}", d ? d.digit : "?").replace("{where}", partWhere("Spark plugs")), true); };
  TL.playTone({ freq: 300, type: "sine", duration: 0.3, gain: 0.18, slideTo: 460 });
  if (hasItem(id)) show(); else { collect(id); setTimeout(show, 500); setTimeout(() => TL.pushToast(LT.noteSaved, true), 3300); }
}
const noteEntry = (s, lx, lz, ly, id) => entryAt(s, lx, lz, ly, LT.noteLabel, () => { readNote(id); return false; });
const crateEntry = (s, lx, lz, ly, id) => entryAt(s, lx, lz, ly, LT.crate, () => { // food + water, once (server: hutsLooted)
  if (((TL.G.view && TL.G.view.hutsLooted) || []).includes(id)) { TL.pushToast(LT.crateEmpty, true); return false; }
  if (TL.lootGate({ type: "hut_supplies", id })) return false; // backpack full / only part fits: handled there, the crate stays
  TL.send({ type: "action", action: { type: "hut_supplies", id } }); TL.pushToast(LT.crateTaken, true); TL.playTone({ freq: 360, type: "triangle", duration: 0.3, gain: 0.25, slideTo: 640 });
});
function solidAt(s, lx, lz, w, d, active) { // a wall the player cannot walk through: w x d metres in the location's local frame
  const p = worldAt(s, lx, lz); ZN.solids.push({ x: p.x, z: p.z, hw: w / 2, hd: d / 2, yaw: s.yaw, active: active || (() => true) });
}
export function zoneCollide(pos, px, pz) { // keeps the player out of the solids (walls, locked doors); returns true when the move was blocked
  if (!ZN.solids.length) return false;
  const inside = (x, z) => { for (const o of ZN.solids) { if (!o.active()) continue; const dx = x - o.x, dz = z - o.z, c = Math.cos(o.yaw), sn = Math.sin(o.yaw), lx = dx * c - dz * sn, lz = dx * sn + dz * c; if (Math.abs(lx) < o.hw + 0.3 && Math.abs(lz) < o.hd + 0.3) return true; } return false; };
  if (!inside(pos.x, pos.z)) return false;
  if (!inside(pos.x, pz)) pos.z = pz; else if (!inside(px, pos.z)) pos.x = px; else { pos.x = px; pos.z = pz; }
  return true;
}
export function solidAtPoint(x, z, margin = 0.6) { // true when (x, z) is inside an active wall / locked door (the Warden uses it so it cannot walk through the cabin, the station, the library...)
  for (const o of ZN.solids) { if (!o.active()) continue; const dx = x - o.x, dz = z - o.z, c = Math.cos(o.yaw), sn = Math.sin(o.yaw), lx = dx * c - dz * sn, lz = dx * sn + dz * c; if (Math.abs(lx) < o.hw + margin && Math.abs(lz) < o.hd + margin) return true; }
  return false;
}
export function solidBetween(x0, z0, x1, z1) { // a wall or locked door on the straight line between two points
  if (!ZN.solids.length) return false;
  const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.6));
  for (let i = 1; i < n; i++) { const t = i / n; if (solidAtPoint(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, 0.05)) return true; }
  return false;
}
export function inSwamp(x, z) { const s = ZN.spots.swamp; return !!s && Math.hypot(x - s.x, z - s.z) < s.pad * 0.8; }
export function partGate(name) { const P = partsHere(); for (const k in P) if (P[k] === name && ZN.anchors[k]) return ZN.gates[k] || null; return null; } // () => true while that part is still locked away
export function revealAllPlaces() { for (const k in ZN.spots) ZN.found.add(k); }

const PART_Y = 0.35;
function anchor(key, s, lx, lz, y = PART_Y) { const p = worldAt(s, lx, lz); ZN.anchors[key] = new TL.THREE.Vector3(p.x, TL.islandHeight(p.x, p.z) + y, p.z); }

// A building the player can walk into: W x D (inner size, metres), doorway in the +Z wall at x = 0. client.js uses it for the interior view:
// roofs (and dunes in front of it) are hidden while you are inside, the camera stays inside the walls and an EXIT arrow points at the door.
function indoor(s, W, D, roofs, hides) {
  const door = worldAt(s, 0, D / 2 + 0.2);
  ZN.indoor.push({ x: s.x, z: s.z, yaw: s.yaw, hw: W / 2, hd: D / 2, door: { x: door.x, z: door.z }, out: { x: Math.sin(s.yaw), z: Math.cos(s.yaw) }, roofs: roofs || [], hides: hides || [], name: s.name });
}
// code lock: a small keypad entry that opens the number prompt (client.js). Solving it saves "solved-<key>" on the server.
function keypad(s, key, lx, lz, ly) {
  entryAt(s, lx, lz, ly, () => (hasItem("solved-" + key) ? LT.codeSolvedLabel : LT.codeLabel), () => {
    if (hasItem("solved-" + key)) { TL.pushToast(LT.codeSolvedLabel, true); return false; }
    TL.openCode(LT.codeTitle, (code) => TL.trySolve(key, code), () => { TL.pushToast(LT.codeRight, true); TL.playTone({ freq: 520, type: "triangle", duration: 0.3, gain: 0.25, slideTo: 880 }); }, () => { TL.pushToast(LT.codeWrong, true); TL.playTone({ freq: 140, type: "square", duration: 0.2, gain: 0.15, slideTo: 90 }); });
    return false;
  });
  ZN.gates[key] = () => !hasItem("solved-" + key);
}

// ── forest ──
function buildLumber(K, P, s) { // abandoned lumber camp: the hunter's cabin key, a foreman's note, a supply crate
  const { THREE, box, cyl } = K, g = new THREE.Group(), R = mkRand(101), wood = K.mat(P.wood, 0.9), dk = K.mat(P.woodDark, 0.95), bark = K.mat(0x5a4128, 1), steel = K.mat(0x7a7f85, 0.4, 0.7);
  for (const [x, z, n] of [[-6, -3, 5], [-6.6, 1.2, 4], [5.5, -5, 4]]) for (let i = 0; i < n; i++) cyl(g, 0.3, 0.3, 3.4, bark, x + (i % 3) * 0.62 - 0.6, 0.3 + Math.floor(i / 3) * 0.55, z, 0, 0.1, Math.PI / 2, 8); // log piles
  box(g, 4.2, 0.1, 3.2, dk, 3.6, 2.2, 3.6); for (const [x, z] of [[1.7, 2.2], [5.5, 2.2], [1.7, 5], [5.5, 5]]) box(g, 0.2, 2.2, 0.2, wood, x, 1.1, z); // open shed
  box(g, 4.3, 0.12, 3.4, wood, 3.6, 2.35, 3.6, 0.12, 0, 0.1);
  box(g, 1.7, 0.1, 0.8, wood, 3.4, 0.85, 4.4); for (const [x, z] of [[2.7, 4.1], [4.1, 4.1], [2.7, 4.7], [4.1, 4.7]]) box(g, 0.1, 0.8, 0.1, dk, x, 0.4, z); // workbench
  box(g, 0.9, 0.04, 0.12, steel, 3.0, 0.92, 4.6, 0, 0.3, 0);
  cyl(g, 0.4, 0.45, 0.5, bark, -2.2, 0.25, 4.2, 0, 0, 0, 9); box(g, 0.08, 0.9, 0.08, wood, -2.2, 0.85, 4.2, 0, 0, 0.5); box(g, 0.3, 0.2, 0.06, steel, -1.95, 1.25, 4.2, 0, 0, 0.5); // stump with an axe
  box(g, 0.55, 0.3, 0.32, K.mat(0xa33a2a, 0.6), 3.9, 1.05, 4.5); box(g, 0.2, 0.04, 0.1, steel, 3.9, 1.22, 4.5); // red toolbox
  for (let i = 0; i < 4; i++) cyl(g, 0.22, 0.28, 2.6 + R(), bark, -1.5 + R() * 6, 0.25, -8 + R() * 3, 0.1, R() * 6, Math.PI / 2, 7);
  box(g, 0.9, 0.7, 0.8, wood, -3.6, 0.35, 5.2, 0, 0.4, 0);
  placeGroup(g, s);
  for (const [x, z, w, d] of [[-6, -3, 3.8, 2], [-6.6, 1.2, 3.8, 1.8], [5.5, -5, 3.8, 1.8]]) solidAt(s, x, z, w, d); // the log piles
  entryAt(s, 3.9, 4.5, 1.0, LT.keyLabel, () => { if (hasItem("key-cabin")) { TL.pushToast(LT.crateEmpty, true); return false; } collect("key-cabin"); TL.pushToast(LT.keyTaken, true); TL.playTone({ freq: 420, type: "triangle", duration: 0.25, gain: 0.22, slideTo: 700 }); return false; });
  noteEntry(s, 3.0, 4.9, 1.0, "n-lumber"); crateEntry(s, -3.6, 5.2, 0.7, "loc-lumber");
}
function buildStation(K, P, s) { // overgrown research station: a code-locked locker with the Toolkit, a desk with notes
  const { THREE, box, cyl, plane } = K, g = new THREE.Group(), R = mkRand(103), wall = K.mat(0x7d8479, 0.95), roof = K.mat(0x4b5446, 0.95), moss = K.mat(P.moss, 1), vine = K.mat(0x3f6a2e, 1, 0, { side: THREE.DoubleSide }), led = K.basic(0x38ff7a), dark = K.mat(0x2a2d2f, 0.6, 0.4);
  const W = 5.2, D = 4.2, H = 2.6, t = 0.25;
  box(g, W, H, t, wall, 0, H / 2, -D / 2); box(g, t, H, D, wall, -W / 2, H / 2, 0); box(g, t, H, D, wall, W / 2, H / 2, 0);
  box(g, (W - 1.3) / 2, H, t, wall, -(W + 1.3) / 4, H / 2, D / 2); box(g, (W - 1.3) / 2, H, t, wall, (W + 1.3) / 4, H / 2, D / 2); box(g, 1.3, 0.6, t, wall, 0, H - 0.3, D / 2); // front with a doorway
  box(g, W + 0.5, 0.3, D + 0.5, roof, 0, H + 0.15, 0); for (let i = 0; i < 6; i++) box(g, 0.8 + R(), 0.12, 0.8 + R(), moss, (R() - 0.5) * W, H + 0.34, (R() - 0.5) * D, 0, R() * 6, 0); // overgrown roof
  cyl(g, 0.05, 0.05, 1.6, dark, 1.5, H + 1.1, -1, 0, 0, 0.1, 6); cyl(g, 0.6, 0.1, 0.2, K.mat(0xbfc4c8, 0.4, 0.5), 1.5, H + 1.9, -1, 0.9, 0, 0, 12); // dish
  for (let i = 0; i < 9; i++) plane(g, 0.35, 1.2 + R() * 1.2, vine, (R() - 0.5) * W, H - 0.8, D / 2 + 0.14 * (R() > 0.5 ? 1 : -1) * 0 + 0.02, 0, 0, 0);
  box(g, 1.6, 0.08, 0.7, K.mat(P.wood, 0.9), -1.2, 0.8, -1.4); for (const x of [-1.9, -0.5]) box(g, 0.08, 0.8, 0.08, K.mat(P.woodDark, 0.95), x, 0.4, -1.4);   // desk
  box(g, 0.9, 1.9, 0.6, dark, 1.8, 0.95, -1.6); box(g, 0.04, 1.6, 0.02, K.mat(0x8b9094, 0.4, 0.6), 1.8, 0.95, -1.29);                                     // the locker
  box(g, 0.34, 0.5, 0.1, dark, W / 2 + 0.2, 1.2, 1.2); box(g, 0.2, 0.1, 0.04, led, W / 2 + 0.28, 1.35, 1.2);                                              // keypad on the wall outside
  box(g, 0.35, 0.5, 0.08, K.mat(0x3a3f44, 0.5, 0.4), -2.3, 1.2, -1.9); // radio set
  placeGroup(g, s);
  indoor(s, W - t, D - t, g.children.filter((o) => o.position.y > H + 0.05));
  for (const [x, z, w, d] of [[0, -D / 2, W, t], [-W / 2, 0, t, D], [W / 2, 0, t, D], [-(W + 1.3) / 4, D / 2, (W - 1.3) / 2, t], [(W + 1.3) / 4, D / 2, (W - 1.3) / 2, t]]) solidAt(s, x, z, w, d);
  anchor("station", s, 1.8, -1.0, 1.0);
  keypad(s, "station", W / 2 + 0.7, 1.2, 1.1);
  noteEntry(s, -1.2, -1.0, 1.0, "n-station");
}
function buildCabin(K, P, s) { // hunter's cabin: a locked door (the key is in the lumber camp); the Rudder and supplies inside
  const { THREE, box, cyl } = K, g = new THREE.Group(), wood = K.mat(P.wood, 0.9), dk = K.mat(P.woodDark, 0.95), roof = K.mat(0x4a3b2a, 0.95);
  const W = 5, D = 4, H = 2.4, t = 0.28;
  for (let i = 0; i < 8; i++) { const y = 0.15 + i * 0.3; box(g, W, 0.3, t, i % 2 ? wood : dk, 0, y, -D / 2); box(g, t, 0.3, D, i % 2 ? wood : dk, -W / 2, y, 0); box(g, t, 0.3, D, i % 2 ? dk : wood, W / 2, y, 0); box(g, (W - 1.2) / 2, 0.3, t, i % 2 ? wood : dk, -(W + 1.2) / 4, y, D / 2); box(g, (W - 1.2) / 2, 0.3, t, i % 2 ? dk : wood, (W + 1.2) / 4, y, D / 2); }
  box(g, W + 0.8, 0.12, D / 2 + 0.7, roof, 0, H + 0.7, -D / 4 - 0.1, 0.55, 0, 0); box(g, W + 0.8, 0.12, D / 2 + 0.7, roof, 0, H + 0.7, D / 4 + 0.1, -0.55, 0, 0);
  const door = new THREE.Group(); g.add(door); box(door, 1.2, H - 0.1, 0.14, dk, 0, (H - 0.1) / 2, D / 2); box(door, 0.2, 0.26, 0.1, K.mat(0xb08a4c, 0.4, 0.7), 0.4, 1.2, D / 2 + 0.1); // the locked door and its padlock
  box(g, 1.8, 0.3, 0.9, wood, -1.4, 0.4, -1.2); box(g, 1.8, 0.12, 0.9, K.mat(0x8a7a60, 1), -1.4, 0.62, -1.2);                                 // a bed
  box(g, 0.8, 0.6, 0.6, wood, 1.6, 0.3, -1.4);                                                                                              // crate
  cyl(g, 0.1, 0.1, 1.2, dk, -2.2, 1.9, -1.9, 0, 0, Math.PI / 2, 6);
  placeGroup(g, s);
  indoor(s, W - t, D - t, g.children.filter((o) => o.position.y > H + 0.2));
  for (const [x, z, w, d] of [[0, -D / 2, W, t], [-W / 2, 0, t, D], [W / 2, 0, t, D], [-(W + 1.2) / 4, D / 2, (W - 1.2) / 2, t], [(W + 1.2) / 4, D / 2, (W - 1.2) / 2, t]]) solidAt(s, x, z, w, d);
  const open = () => hasItem("opened-cabin");
  solidAt(s, 0, D / 2, 1.2, t, () => !open());
  ZN.gates.cabin = () => !open(); ZN.anims.push(() => { door.visible = !open(); });
  anchor("cabin", s, 1.6, -1.4, 0.8);
  entryAt(s, 0, D / 2 + 0.9, 1.0, () => (open() ? LT.crateEmpty : hasItem("key-cabin") ? LT.cabinUnlock : LT.cabinLocked), () => {
    if (open()) return false;
    if (!hasItem("key-cabin")) { TL.pushToast(LT.cabinNeedKey, true); TL.playTone({ freq: 130, type: "square", duration: 0.2, gain: 0.14, slideTo: 90 }); return false; }
    collect("opened-cabin"); TL.pushToast(LT.cabinOpened, true); TL.playTone({ freq: 240, type: "triangle", duration: 0.35, gain: 0.25, slideTo: 420 }); return false;
  });
  crateEntry(s, 1.6, -1.4 + 0.8, 0.9, "loc-cabin");
}
function buildSwamp(K, P, s) { // swamp: dark water and mud (slow, tiring), dead trees, reeds; the Spark plugs lie in a crate on a mound
  const { THREE, box, cyl, rock } = K, g = new THREE.Group(), R = mkRand(107), mud = K.basic(0x2a2a1c, { transparent: true, opacity: 0.92 }), water = K.basic(0x1d2d26, { transparent: true, opacity: 0.88 }), dead = K.mat(0x3a3128, 1), reed = K.mat(0x6d7a3a, 1);
  const pool = (r, y, m, x = 0, z = 0) => { const o = new THREE.Mesh(K.geo("pool" + r, () => new THREE.CircleGeometry(r, 24).rotateX(-Math.PI / 2)), m); o.position.set(x, y, z); o.renderOrder = 1; g.add(o); };
  pool(s.pad * 0.85, 0.05, mud); for (let i = 0; i < 5; i++) pool(2 + R() * 3, 0.08, water, (R() - 0.5) * s.pad, (R() - 0.5) * s.pad);
  for (let i = 0; i < 9; i++) { const a = R() * 6.28, d = 3 + R() * (s.pad * 0.7), h = 2.5 + R() * 3; cyl(g, 0.12, 0.28, h, dead, Math.cos(a) * d, h / 2, Math.sin(a) * d, (R() - 0.5) * 0.3, 0, (R() - 0.5) * 0.3, 6); for (let b = 0; b < 3; b++) cyl(g, 0.03, 0.08, 1.2, dead, Math.cos(a) * d, h * (0.5 + b * 0.15), Math.sin(a) * d, 0.5, R() * 6, 0.8, 5); } // dead trees
  for (let i = 0; i < 40; i++) { const a = R() * 6.28, d = R() * s.pad * 0.9; cyl(g, 0.0, 0.05, 0.9 + R() * 0.8, reed, Math.cos(a) * d, 0.5, Math.sin(a) * d, (R() - 0.5) * 0.3, 0, (R() - 0.5) * 0.3, 4); } // reeds
  rock(g, 1.1, K.mat(0x4a4538, 1), 4, 0.15, -3, 1.4, 0.4, 1.2); box(g, 0.8, 0.5, 0.6, K.mat(P.wood, 0.9), 4, 0.5, -3, 0, 0.5, 0); box(g, 0.84, 0.06, 0.64, K.mat(0x7a7f85, 0.5, 0.5), 4, 0.78, -3, 0, 0.5, 0); // the crate on its mound
  placeGroup(g, s);
  anchor("swamp", s, 4, -3, 0.95);
}
function buildWaterfall(K, P, s) { // waterfall: a rock face with falling water and a pool; a note and a supply crate in the dry alcove behind it
  const { THREE, box, rock, plane } = K, g = new THREE.Group(), R = mkRand(109), rk = K.mat(0x6b6e68, 1), rk2 = K.mat(0x585a55, 1);
  box(g, 3.2, 8, 3, rk, -4.4, 4, -1.5, 0, 0.1, 0.02); box(g, 3.2, 7.5, 3, rk2, 4.4, 3.75, -1.5, 0, -0.1, -0.02); box(g, 12, 2.4, 3.2, rk, 0, 7.4, -1.5);
  for (let i = 0; i < 7; i++) rock(g, 0.5 + R() * 0.9, i % 2 ? rk : rk2, (R() - 0.5) * 11, 0.4, 0.6 + R() * 3, 1, 0.7, 1, R() * 6);
  box(g, 5.6, 6.2, 0.4, rk2, 0, 3.1, -3.0); // back wall of the alcove
  const fall = K.basic(0xcfeaff, { transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }), falls = [];
  for (const dx of [-1.6, 0, 1.6]) { const p = plane(g, 1.5, 7.6, fall, dx, 3.8, 0.1); p.renderOrder = 2; falls.push(p); }
  const pool = new THREE.Mesh(K.geo("wpool", () => new THREE.CircleGeometry(4.2, 24).rotateX(-Math.PI / 2)), K.basic(0x2c6f93, { transparent: true, opacity: 0.85 })); pool.position.set(0, 0.06, 2.4); g.add(pool);
  const mist = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false })); mist.scale.set(6, 3, 1); mist.position.set(0, 0.9, 0.9); g.add(mist);
  box(g, 0.9, 0.7, 0.8, K.mat(P.wood, 0.9), 1.7, 0.35, -2.2, 0, 0.3, 0);
  placeGroup(g, s);
  ZN.anims.push((t) => { falls.forEach((f, i) => { f.material.opacity = 0.42 + Math.sin(t * 6 + i) * 0.1; f.scale.x = 1 + Math.sin(t * 5 + i * 2) * 0.05; }); mist.material.opacity = 0.2 + Math.sin(t * 2) * 0.05; });
  noteEntry(s, -1.4, -2.2, 0.6, "n-waterfall"); crateEntry(s, 1.7, -2.2, 0.6, "loc-waterfall");
}
function buildTower(K, P, s) { // radio tower: a steel mast with a blinking light; the radio in the shed holds a code digit and reveals every place on the map
  const { THREE, box, cyl } = K, g = new THREE.Group(), steel = K.mat(0x8b9094, 0.5, 0.6), shed = K.mat(0x6a6e66, 0.9), red = K.basic(0xff2a1a);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) cyl(g, 0.06, 0.1, 18, steel, x * 1.1, 9, z * 1.1, -z * 0.04, 0, x * 0.04, 5);
  for (let y = 1.5; y < 17; y += 1.8) for (const [dx, dz, ry] of [[0, -1, 0], [0, 1, 0], [-1, 0, 1.57], [1, 0, 1.57]]) box(g, 2.2, 0.05, 0.05, steel, dx * 1.05, y, dz * 1.05, 0, ry, 0);
  box(g, 0.1, 6, 0.1, steel, 0, 19, 0);
  const beacon = new THREE.Mesh(K.geo("bcn", () => new THREE.SphereGeometry(0.25, 8, 6)), red); beacon.position.y = 22.3; g.add(beacon);
  box(g, 3.2, 2.4, 2.6, shed, 4, 1.2, 1); box(g, 3.4, 0.16, 2.8, K.mat(0x4a4e48, 0.9), 4, 2.5, 1); box(g, 0.6, 1.0, 0.4, K.mat(0x2a2d2f, 0.5, 0.4), 4, 1.0, 2.1); box(g, 0.3, 0.1, 0.05, K.basic(0x38ff7a), 4, 1.3, 2.32);
  placeGroup(g, s);
  ZN.anims.push((t) => { beacon.visible = Math.sin(t * 3.2) > 0; });
  solidAt(s, 4, 1, 3.2, 2.6); solidAt(s, 0, 0, 2.7, 2.7); // the shed and the mast
  entryAt(s, 4, 3.0, 1.0, LT.radioLabel, () => {
    TL.pushToast(LT.radioText, true); setTimeout(() => readNote("n-tower"), 1800); // the radio log: its digit comes from the server like every other note
    if (!hasItem("n-tower")) { revealAllPlaces(); setTimeout(() => TL.pushToast(LT.lookoutMap, true), 6500); }
    return false;
  });
}

// ── ruins ──
function buildTemple(K, P, s) { // collapsed temple near the mesa: broken columns and slabs; the Steering wheel lies in the rubble (the Warden comes out of the cave close by)
  const { THREE, box, cyl, rock } = K, g = new THREE.Group(), R = mkRand(111), st = K.mat(P.stone, 1), sd = K.mat(P.stoneDark, 1), rune = K.basic(0x59f0d0, { transparent: true, opacity: 0.8 });
  box(g, 14, 0.3, 11, sd, 0, 0.15, 0);
  for (let i = 0; i < 8; i++) { const x = -5.5 + (i % 4) * 3.7, z = i < 4 ? -4 : 4, h = i % 3 === 0 ? 1.2 : 4.4; cyl(g, 0.5, 0.6, h, i % 2 ? st : sd, x, 0.3 + h / 2, z, 0, 0, 0, 9); if (h > 3) box(g, 1.3, 0.3, 1.3, st, x, 0.3 + h + 0.15, z); }
  for (let i = 0; i < 4; i++) cyl(g, 0.5, 0.55, 3.2, st, -3 + i * 2.4 + R(), 0.55, 1.5 + R() * 2.5, 0, R() * 3, Math.PI / 2 - 0.1, 9);        // fallen columns
  for (let i = 0; i < 5; i++) box(g, 2.5 + R() * 1.5, 0.35, 1.8 + R(), st, -4 + R() * 8, 0.5 + R() * 0.6, -2 + R() * 4, (R() - 0.5) * 0.5, R() * 3, (R() - 0.5) * 0.4); // collapsed roof slabs
  for (let i = 0; i < 6; i++) rock(g, 0.3 + R() * 0.5, sd, (R() - 0.5) * 12, 0.3, (R() - 0.5) * 9, 1, 0.7, 1, R() * 6);
  box(g, 2.2, 0.9, 1.1, sd, 0, 0.75, -3.4); for (let i = -2; i <= 2; i++) box(g, 0.05, 0.02, 0.8, rune, i * 0.3, 1.22, -3.4);                                        // altar with faint runes
  box(g, 0.1, 0.5, 0.04, K.mat(0x14110f, 1), 5.5, 1.0, 3.2); // claw gouges in a column
  placeGroup(g, s);
  for (let i = 0; i < 8; i++) { if (i % 3 === 0) continue; solidAt(s, -5.5 + (i % 4) * 3.7, i < 4 ? -4 : 4, 1.2, 1.2); } // the standing columns (the short stumps can be stepped over)
  anchor("temple", s, 2.4, 1.4, 0.7);
}
function buildLibrary(K, P, s) { // buried library: a sandstone facade half in the dunes, a door with a 3-number lock; the Toolkit on a lectern inside
  const { THREE, box, rock } = K, g = new THREE.Group(), R = mkRand(113), sand = K.mat(0xc9ab72, 1), st = K.mat(P.stone, 1), sd = K.mat(P.stoneDark, 1), rune = K.basic(0x59f0d0, { transparent: true, opacity: 0.85 }), wood = K.mat(P.wood, 0.9);
  const W = 6, D = 5, H = 3.2, t = 0.4;
  box(g, W, H, t, st, 0, H / 2, -D / 2); box(g, t, H, D, st, -W / 2, H / 2, 0); box(g, t, H, D, st, W / 2, H / 2, 0);
  box(g, (W - 1.6) / 2, H, t, st, -(W + 1.6) / 4, H / 2, D / 2); box(g, (W - 1.6) / 2, H, t, st, (W + 1.6) / 4, H / 2, D / 2); box(g, 1.6, 0.7, t, sd, 0, H - 0.35, D / 2);
  box(g, W + 0.6, 0.35, D + 0.6, sd, 0, H + 0.17, 0);
  for (const x of [-2, 0, 2]) { box(g, 0.5, 2.4, 1.6, wood, x, 1.2, -1.4); for (const y of [0.6, 1.2, 1.8]) box(g, 0.45, 0.06, 1.4, K.mat(0x8a6a40, 1), x, y, -1.4); } // shelves
  const dune0 = g.children.length;
  for (let i = 0; i < 6; i++) rock(g, 1.2 + R() * 1.4, sand, (R() - 0.5) * 11, 0.2, (R() - 0.5) * 10, 1.8, 0.6, 1.5, R() * 6);                                     // the dunes burying it
  const dunes = g.children.slice(dune0, dune0 + 6);
  const slab = new THREE.Group(); g.add(slab); box(slab, 1.6, H - 0.7, 0.3, sd, 0, (H - 0.7) / 2, D / 2); for (let i = 0; i < 3; i++) box(slab, 0.28, 0.28, 0.04, rune, -0.5 + i * 0.5, 1.4, D / 2 + 0.17);
  box(g, 0.6, 1.0, 0.5, sd, -1.4, 0.5, 1.8); box(g, 0.5, 0.05, 0.4, wood, -1.4, 1.02, 1.8, 0.3, 0, 0);                                                          // lectern with a page
  placeGroup(g, s);
  indoor(s, W - t, D - t, g.children.filter((o) => o.position.y > H + 0.05), dunes);
  for (const [x, z, w, d] of [[0, -D / 2, W, t], [-W / 2, 0, t, D], [W / 2, 0, t, D], [-(W + 1.6) / 4, D / 2, (W - 1.6) / 2, t], [(W + 1.6) / 4, D / 2, (W - 1.6) / 2, t]]) solidAt(s, x, z, w, d);
  solidAt(s, 0, D / 2, 1.6, t, () => !hasItem("solved-library"));
  ZN.anims.push(() => { slab.visible = !hasItem("solved-library"); });
  anchor("library", s, 1.0, -1.6, 0.9);
  keypad(s, "library", 2.0, D / 2 + 0.9, 1.1);
  noteEntry(s, -1.4, 1.8, 1.1, "n-library");
}
function buildQuarry(K, P, s) { // quarry pit: cut stone blocks, a crane, carts; a foreman's note and a supply crate at the bottom
  const { THREE, box, cyl, rock } = K, g = new THREE.Group(), R = mkRand(115), st = K.mat(0xb09a76, 1), sd = K.mat(0x8c7a5c, 1), wood = K.mat(P.wood, 0.9), dk = K.mat(P.woodDark, 0.95);
  for (let i = 0; i < 9; i++) box(g, 1.6 + R() * 1.4, 1 + R() * 0.8, 1.2 + R(), i % 2 ? st : sd, (R() - 0.5) * 10, 0.6, (R() - 0.5) * 10, 0, R() * 3, 0);
  for (const [x, z] of [[-2.6, -2], [2.6, -2]]) cyl(g, 0.12, 0.16, 7, dk, x, 3.5, z, 0, 0, x * 0.03, 6); box(g, 6, 0.2, 0.2, dk, 0, 6.9, -2); cyl(g, 0.03, 0.03, 4, K.mat(0x6b5a45, 1), 0, 4.8, -2, 0, 0, 0, 5); box(g, 0.8, 0.8, 0.8, st, 0, 2.6, -2); // crane with a hanging block
  box(g, 1.6, 0.6, 0.9, wood, 4, 0.7, 3); for (const x of [3.4, 4.6]) cyl(g, 0.3, 0.3, 0.1, dk, x, 0.3, 3.5, Math.PI / 2, 0, 0, 10);                                                   // cart
  for (let i = 0; i < 8; i++) rock(g, 0.3 + R() * 0.5, sd, (R() - 0.5) * 12, 0.25, (R() - 0.5) * 12, 1, 0.8, 1, R() * 6);
  box(g, 0.9, 0.7, 0.8, wood, -3.6, 0.35, 3.2, 0, 0.4, 0);
  placeGroup(g, s);
  for (const x of [-2.6, 2.6]) solidAt(s, x, -2, 0.5, 0.5); // the crane's legs
  noteEntry(s, -3.6, 2.4, 0.9, "n-quarry"); crateEntry(s, -3.6, 3.2, 0.7, "loc-quarry");
}
function buildWatchtower(K, P, s) { // ancient watchtower: climb to the lookout to see every place on the island; a note at its foot
  const { THREE, box } = K, g = new THREE.Group(), st = K.mat(P.stone, 1), sd = K.mat(P.stoneDark, 1);
  const H = 13; for (let i = 0; i < 13; i++) box(g, 3.4 - i * 0.07, 1, 3.4 - i * 0.07, i % 2 ? st : sd, 0, 0.5 + i, 0);
  box(g, 4.4, 0.5, 4.4, sd, 0, H + 0.25, 0); for (const [x, z] of [[-1.9, -1.9], [1.9, -1.9], [-1.9, 1.9], [1.9, 1.9], [0, -1.9], [0, 1.9], [-1.9, 0], [1.9, 0]]) box(g, 0.6, 0.7, 0.6, st, x, H + 0.85, z);
  box(g, 1.1, 2.2, 0.3, K.basic(0x080808), 0, 1.1, 1.75); // door (dark)
  // the way up: a wooden ladder on the door side, standing past the lip of the platform. The climb itself (client.js startClimb) follows it:
  // x = where it stands, zClimb = where the climber's body is, zFoot = where the prompt is, zStep = where they step in over the lip.
  const LAD = { x: 0.95, zRail: 2.35, zClimb: 2.62, zFoot: 3.05, zStep: 1.5 }, wd = K.mat(P.wood, 0.9), LH = H + 1.2;
  box(g, 0.09, LH, 0.09, wd, LAD.x - 0.28, LH / 2, LAD.zRail); box(g, 0.09, LH, 0.09, wd, LAD.x + 0.28, LH / 2, LAD.zRail);
  for (let y = 0.35; y < LH - 0.3; y += 0.42) box(g, 0.56, 0.06, 0.07, wd, LAD.x, y, LAD.zRail);
  box(g, 0.1, 0.1, 0.55, wd, LAD.x - 0.28, H + 0.05, LAD.zRail - 0.2); box(g, 0.1, 0.1, 0.55, wd, LAD.x + 0.28, H + 0.05, LAD.zRail - 0.2); // brackets onto the platform
  box(g, 0.7, 0.55, 0.5, sd, 2.8, 0.275, 2.8); box(g, 0.5, 0.03, 0.36, K.basic(0xf1e4bd), 2.8, 0.58, 2.8, -0.25, 0.3, 0); // the lookout's note: a sheet on a stone slab at the foot (it used to be an invisible spot)
  placeGroup(g, s);
  solidAt(s, 0, 0, 3.4, 3.4);
  ZN.lookoutTop = { s, h: H + 0.6, ladder: LAD, at: (lx, lz) => worldAt(s, lx, lz), // onTop: called when the climber reaches the top for the first time
    onTop: () => { // the first time up: the places appear on the map, and the lookout's note (the second lock digit) is read, so it is not missed at the foot
      if (!ZN.lookoutSeen) { ZN.lookoutSeen = true; revealAllPlaces(); setTimeout(() => TL.pushToast(LT.lookoutMap, true), 1200); }
      if (!hasItem("n-watchtower")) setTimeout(() => readNote("n-watchtower"), 3200);
    } };
  entryAt(s, LAD.x, LAD.zFoot, 1.0, () => (TL.G.lookout ? LT.lookoutDown : LT.lookoutUp), () => { TL.lookout(); return false; });
  noteEntry(s, 2.8, 2.8, 0.9, "n-watchtower");
}
function buildRiverbed(K, P, s) { // dry riverbed: cracked mud, bones, a stranded boat; a buried stash under the sand and a carved note
  const { THREE, box, cyl, rock } = K, g = new THREE.Group(), R = mkRand(117), bone = K.mat(0xd8d0b8, 0.9), wood = K.mat(P.wood, 0.9), st = K.mat(0x9a8566, 1);
  for (let i = 0; i < 6; i++) cyl(g, 0.03, 0.03, 0.5 + R() * 0.5, bone, (R() - 0.5) * 8, 0.04, (R() - 0.5) * 8, 0, R() * 6, Math.PI / 2, 5);
  box(g, 3.2, 0.4, 1.1, wood, -2, 0.35, -1.5, 0.15, 0.6, 0.2); box(g, 3.0, 0.05, 0.9, K.mat(0x4a3b2a, 1), -2, 0.52, -1.5, 0.15, 0.6, 0.2); // stranded rowing boat
  for (let i = 0; i < 8; i++) rock(g, 0.2 + R() * 0.4, st, (R() - 0.5) * 9, 0.2, (R() - 0.5) * 9, 1, 0.7, 1, R() * 6);
  rock(g, 0.9, st, 2.4, 0.35, 1.2, 1.5, 0.5, 1.2); // the flat stone with the note
  placeGroup(g, s);
  noteEntry(s, 2.4, 1.9, 0.8, "n-riverbed");
  entryAt(s, -0.6, 2.4, 0.2, LT.dryLabel, () => { if (((TL.G.view && TL.G.view.hutsLooted) || []).includes("loc-riverbed")) { TL.pushToast(LT.crateEmpty, true); return false; } if (TL.lootGate({ type: "hut_supplies", id: "loc-riverbed" })) return false; TL.send({ type: "action", action: { type: "hut_supplies", id: "loc-riverbed" } }); TL.pushToast(LT.dugUp, true); TL.playTone({ freq: 300, type: "triangle", duration: 0.3, gain: 0.22, slideTo: 560 }); });
}
function buildCaravan(K, P, s) { // wrecked caravan, far out: a broken wagon, torn canvas, crates and a skeleton; the Spark plugs in a toolbox
  const { THREE, box, cyl, torus, plane } = K, g = new THREE.Group(), R = mkRand(119), wood = K.mat(P.wood, 0.9), dk = K.mat(P.woodDark, 0.95), bone = K.mat(0xd8d0b8, 0.9), cloth = K.mat(0xd8cfb4, 1, 0, { side: THREE.DoubleSide });
  box(g, 3.6, 0.2, 1.7, wood, 0, 0.9, 0, 0.05, 0.4, 0.22); for (const [x, z] of [[-1.2, 1], [1.2, 1], [-1.2, -1]]) torus(g, 0.55, 0.08, dk, x, 0.55, z, 0, 0.4, 0);
  torus(g, 0.55, 0.08, dk, 3, 0.2, 2.4, 1.4, 0.2, 0);                                                                               // the wheel that came off
  for (let i = 0; i < 4; i++) cyl(g, 0.04, 0.04, 1.8, dk, -1.4 + i * 0.9, 1.7, 0, 0, 0, 0.1 * i, 5);                                // bare hoops
  plane(g, 3.2, 1.8, cloth, 0.4, 1.7, -0.6, 0.2, 0.4, 0.3); plane(g, 2.6, 1.2, cloth, 3, 0.25, -1.5, -1.3, 0.2, 0);
  for (const [x, z, ry] of [[3, -1, 0.3], [-2.6, 2.3, 0.9], [4.2, 1.2, 0.1]]) box(g, 0.8, 0.6, 0.7, wood, x, 0.3, z, 0, ry, 0);
  cyl(g, 0.13, 0.13, 0.25, bone, -3.4, 0.14, -0.4, 0, 0, 0, 7); for (let i = 0; i < 5; i++) cyl(g, 0.02, 0.02, 0.5, bone, -3.6 + i * 0.12, 0.05, -0.2 - R() * 0.4, 0, 0.3, Math.PI / 2, 5);
  box(g, 0.7, 0.4, 0.4, K.mat(0x3b4a3a, 0.7), 1.2, 0.45, 2.8, 0, 0.5, 0);                                                           // the toolbox
  placeGroup(g, s);
  solidAt(s, 0, 0, 3.8, 2.0); for (const [x, z] of [[3, -1], [-2.6, 2.3], [4.2, 1.2]]) solidAt(s, x, z, 0.9, 0.8); // the wagon and the crates
  anchor("caravan", s, 1.2, 2.8, 0.85);
  crateEntry(s, 4.2, 1.2, 0.7, "loc-caravan");
}
const LOCATIONS = { lumber: buildLumber, station: buildStation, cabin: buildCabin, swamp: buildSwamp, waterfall: buildWaterfall, tower: buildTower, temple: buildTemple, library: buildLibrary, quarry: buildQuarry, watchtower: buildWatchtower, riverbed: buildRiverbed, caravan: buildCaravan };

export function resetZones() {
  for (const g of ZN.groups) { if (g.removeFromParent) g.removeFromParent(); }
  ZN.groups.length = 0;
  for (const g of ZN.res.geo) g.dispose(); for (const m of ZN.res.mat) m.dispose();
  ZN.res.geo.length = 0; ZN.res.mat.length = 0; ZN.entrances.length = 0; ZN.gates = {}; ZN.anims = []; ZN.solids = []; ZN.lookoutTop = null;
}

export function buildZones(mapId) {
  resetZones();
  const THREE = TL.THREE, K = makeKit(THREE), P = palette(mapId), sp = ZN.spots;
  if (sp.shipwreck) buildShipwreck(K, P, sp.shipwreck);
  if (sp.camp) buildCamp(K, P, sp.camp);
  if (sp.wreckage) buildWreckage(K, P, sp.wreckage);
  if (sp.settlement) buildSettlement(K, P, sp.settlement, mapId);
  if (sp.circle) buildCircle(K, P, sp.circle);
  for (const k in LOCATIONS) if (sp[k]) LOCATIONS[k](K, P, sp[k], mapId); // the Phase 3 places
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
  const tt = performance.now() / 1000; for (const f of ZN.anims) f(tt); // waterfall, beacon, doors that open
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
