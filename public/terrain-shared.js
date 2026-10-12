// ── The shape of the world: shared by the browser and the server ─────────────────────────────────────────────
// Pure maths only (no THREE, no DOM), so src/logic.js on the server can run exactly the same code as the client:
//   forestHeight / ruinsHeightAt   the natural ground height of each island (no levelled pads yet)
//   shuffleZoneSlots / zoneLayoutFor   which of the island's slots every named area stands on in a given game
// The SERVER decides the layout of a game (select_level) and sends it in the view; the client only builds what it is told.
import { BALANCE } from "./balance.js";

const Z = BALANCE.zones;
const D2R = Math.PI / 180;

export const mkRand = (seed) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

// ── Whispering Forest ground (in the original unscaled map units: the caller divides x / z by the island scale) ──
export function forestHeight(x, z) {
  const d = Math.sqrt(x * x + z * z);
  const base = Math.max(0, 9 - d * 0.09);
  const regional = Math.sin(x * 0.05) * Math.cos(z * 0.05) * 2.2;
  const hill = Math.sin(x * 0.22) * Math.cos(z * 0.22) * 1.1 + Math.sin(x * 0.07 + z * 0.1) * 1.4;
  let h = base + regional + hill * 0.5;
  if (d > 66) h -= (d - 66) * 0.6;
  return Math.max(h, -1.6);
}

// ── Lost Civilization ground: four stepped terraces, stairs on four axes, dunes outside ──
export const R_LEVELS = [4.6, 3.4, 2.2, 1.0], R_STAIR0 = 0.35; // heights and the angle of the first stair
export const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function stairFactor(x, z, d) {
  const ang = Math.atan2(z, x); let best = 0;
  for (let k = 0; k < 4; k++) {
    let da = ang - (R_STAIR0 + k * Math.PI / 2); da = Math.atan2(Math.sin(da), Math.cos(da));
    if (Math.abs(da) < 1.2) best = Math.max(best, 1 - sstep(1.6, 3.4, Math.abs(Math.sin(da)) * d));
  }
  return best;
}
export function ruinsHeightAt(x, z, S) { // S = the island scale (terrace rings grow with the island)
  const B0 = 13 * S, B1 = 27 * S, B2 = 41 * S;
  const d = Math.hypot(x, z), w = 0.9 + stairFactor(x, z, d) * 1.5; // risers are steep, but stretch into a gentle ramp on the stairs
  let h = R_LEVELS[3];
  h += (R_LEVELS[0] - R_LEVELS[1]) * (1 - sstep(B0 - w, B0 + w, d));
  h += (R_LEVELS[1] - R_LEVELS[2]) * (1 - sstep(B1 - w, B1 + w, d));
  h += (R_LEVELS[2] - R_LEVELS[3]) * (1 - sstep(B2 - w, B2 + w, d));
  h += Math.sin(x * 0.09) * Math.cos(z * 0.08) * 0.22 + Math.sin(x * 0.31 + z * 0.17) * 0.05;
  const dz = sstep(B2 + 5, B2 + 22, d); // desert dunes: long wind-blown ridges outside the terraces (plus a little drift on the lower terraces)
  const ridge = Math.sin(x * 0.052 + z * 0.021 + 1.7 * Math.sin(z * 0.038)) * 0.5 + Math.sin(z * 0.047 - x * 0.016 + 2.0) * 0.32 + Math.sin((x + z) * 0.11) * 0.1;
  h += dz * (0.55 + ridge * 1.15) + sstep(B1, B2, d) * (1 - dz) * Math.max(0, ridge) * 0.22;
  if (d > 62 * S) h -= (d - 62 * S) * 0.6;
  return Math.max(h, -1.6);
}
// the natural ground (before the areas' levelled pads) of a map at world coordinates
export function baseHeightFn(map, S) {
  return map === "ruins" ? (x, z) => ruinsHeightAt(x, z, S) : (x, z) => forestHeight(x / S, z / S);
}
export const mapScale = (map) => BALANCE.map.scales[map] || BALANCE.map.scales.forest;

// ── Per-game shuffle of the named areas ─────────────────────────────────────────────────────────────
// Every area keeps its own look and size, but WHICH of the island's slots it stands on depends on the world seed, so the parts, notes
// and keys are in different places every game. The beach (vehicle + spawn), the cliffs (Warden's cave) and the collapsed temple next to
// them never move. A shuffle is only used when every area still sits on dry land with room around it (else the next try).
export const FIXED_AREAS = new Set(["shipwreck", "cliffs", "temple"]);
export function shuffleZoneSlots(defs, seed, baseH, S) {
  const names = Object.keys(defs).filter((n) => !FIXED_AREAS.has(n));
  const slots = names.map((n) => ({ a: defs[n].a, r: defs[n].r }));
  const padOf = (n, d) => (n === "cliffs" ? Z.cliff.radius : d.pad || Z.pad.radius);
  const at = (s) => ({ x: Math.cos(s.a * D2R) * s.r * S, z: Math.sin(s.a * D2R) * s.r * S });
  const slack = (placed) => { // smallest gap between two areas' levelled pads (metres)
    let m = Infinity;
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) m = Math.min(m, Math.hypot(placed[i].x - placed[j].x, placed[i].z - placed[j].z) - placed[i].pad - placed[j].pad);
    return m;
  };
  const place = (assign) => Object.keys(defs).map((n) => {
    const idx = names.indexOf(n), s = idx < 0 ? defs[n] : assign[idx], p = at(s), d = defs[n];
    let low = Infinity; // the dry riverbed is a 90 m long channel cut 1.2 m into the ground: all of it must stay above the sea
    if (n === "riverbed") { const len = Math.hypot(p.x, p.z) || 1; for (let t = -45; t <= 45; t += 9) low = Math.min(low, baseH(p.x - (p.x / len) * t, p.z - (p.z / len) * t) - 1.2); }
    return { n, x: p.x, z: p.z, pad: padOf(n, d), h: baseH(p.x, p.z), low, shore: d.shore !== undefined };
  });
  const base = place(slots), baseSlack = slack(base);
  const needSlack = Math.min(8, baseSlack), needH = Math.min(0.5, Math.min(...base.filter((b) => !b.shore).map((b) => b.h)));
  const R = mkRand((seed >>> 0) % 2147483647 || 1);
  for (let i = 0; i < 6; i++) R(); // the first LCG outputs are too alike for neighbouring seeds
  for (let attempt = 0; attempt < 80; attempt++) {
    const perm = slots.slice();
    for (let i = perm.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    const placed = place(perm);
    if (slack(placed) < needSlack) continue;
    if (placed.some((p) => !p.shore && (p.h < needH || p.low < 0.15))) continue;
    const out = {};
    for (const n of Object.keys(defs)) { const idx = names.indexOf(n); out[n] = idx < 0 ? defs[n] : Object.assign({}, defs[n], { a: perm[idx].a, r: perm[idx].r }); }
    return out;
  }
  return defs; // no valid shuffle found: the original layout
}

// The layout a game uses, as plain data { areaName: { a, r } } for the areas that moved. seed 0 / missing = the original fixed layout.
export function zoneLayoutFor(map, seed) {
  const defs = Z.maps[map] || Z.maps.forest;
  if (!seed || !Z.shuffleAreas) return {}; // the named areas stay where they are; only the parts move (partLayoutFor)
  const S = mapScale(map), shuffled = shuffleZoneSlots(defs, seed, baseHeightFn(map, S), S), out = {};
  for (const n of Object.keys(shuffled)) if (shuffled[n] !== defs[n]) out[n] = { a: shuffled[n].a, r: shuffled[n].r };
  return out;
}
// Which part sits in which area this game: { area: partName } for the shuffled parts (BALANCE.zones.movableParts). Never the same as the default
// arrangement. Pure and seeded, so the server and any client work out the same answer.
export function partLayoutFor(map, seed) {
  const M = (Z.movableParts || {})[map];
  if (!M || !seed) return {};
  const R = mkRand(((seed >>> 0) ^ 0x2f6e2b1) % 2147483647 || 1);
  for (let i = 0; i < 6; i++) R();
  const parts = M.parts.slice();
  for (let i = parts.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [parts[i], parts[j]] = [parts[j], parts[i]]; }
  if (parts.every((p, i) => Z.parts[M.areas[i]] === p)) parts.push(parts.shift()); // identical to the default: rotate by one
  const out = {};
  M.areas.forEach((a, i) => { out[a] = parts[i]; });
  return out;
}
// apply a layout (from zoneLayoutFor / the server) to the area definitions
export function applyZoneLayout(defs, layout) {
  if (!layout) return defs;
  const out = {};
  for (const n of Object.keys(defs)) out[n] = layout[n] ? Object.assign({}, defs[n], { a: layout[n].a, r: layout[n].r }) : defs[n];
  return out;
}
