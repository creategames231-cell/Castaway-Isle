// ── Caves ───────────────────────────────────────────────────────────────────────────────────────────────────
// Three dark caves under the island (BALANCE.caves): Cave 1 (small, safe), Cave 2 (deep: skeletons, big footprints, the Fuel component) and
// Cave 3 (ancient: stone halls, statues, a locked stone door). Each cave is its own level, built far away from the island; going in moves
// the player there (black fade) and going out moves the player back, so nothing about the island has to change.
//
// Each cave is a small grid plan (carved with tunnels and blobs, or rectangles for the ancient halls). From the plan we build merged floor / wall /
// ceiling meshes (rock is jittered, stone is straight), and the walkable cells double as collision (caveClamp) and as the minimap (drawCaveMap).
// Light: the world goes black inside (client.js updateSky), the flashlight (one SpotLight, key L) and the torch light the way.
import { BALANCE } from "/js/core/balance.js";
import { codeFor } from "/js/core/difficulty.js";
import { makeKit } from "/js/world/terrain.js";

const CV = BALANCE.caves;
const BOAT = () => !!(TL && TL.G && BALANCE.vehicle.boatMaps.includes(TL.G.map)); // the Lost Civilization builds a boat: the can is a can of pitch there
export const CAVE = { water: [], list: {}, current: null, groups: [], res: { geo: [], mat: [] }, anchors: {}, lamps: {}, busy: false, ret: null, mapId: "forest", door: null, debris: [], dust: null, floaters: [], codeMarks: [], partMap: null, notes: {} };
let TL = null, spot = null, spotTarget = null, fadeEl = null, nextDrip = 0, nextRumble = 0, lampLights = [];

export function initCaves(ctx) {
  TL = ctx;
  const THREE = ctx.THREE;
  spot = new THREE.SpotLight(CV.flash.color, 0, CV.flash.range, CV.flash.angle, CV.flash.penumbra, 2); // created once: adding / removing a light later would recompile every shader
  spotTarget = spot.target; ctx.scene.add(spot, spotTarget);
  for (let i = 0; i < CV.lamps.count; i++) { const l = new THREE.PointLight(CV.lamps.color, 0, CV.lamps.range, 2); ctx.scene.add(l); lampLights.push(l); } // lantern lights, also created once
  fadeEl = document.createElement("div");
  fadeEl.style.cssText = "position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;z-index:60;transition:opacity " + CV.fadeMs / 1000 + "s ease";
  document.body.appendChild(fadeEl);
}

// ── grid helpers ────────────────────────────────────────────────────────────────────────────────────────────
const mkRand = (seed) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const hv = (x, y, z) => { const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); };
const newGrid = (w, h) => ({ w, h, c: new Uint8Array(w * h) });
const setC = (g, x, y, v = 1) => { if (x > 0 && y > 0 && x < g.w - 1 && y < g.h - 1) g.c[y * g.w + x] = v; }; // the outermost ring always stays rock
function disk(g, cx, cy, r) { for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) if (Math.hypot(x - cx, y - cy) <= r) setC(g, x, y); }
function tunnel(g, pts, r) { for (let k = 0; k < pts.length - 1; k++) { const [ax, ay] = pts[k], [bx, by] = pts[k + 1], n = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.2); for (let i = 0; i <= n; i++) disk(g, ax + (bx - ax) * i / n, ay + (by - ay) * i / n, r); } }
function blob(g, R, cx, cy, r) { // a chamber with an irregular outline
  const p1 = R() * 6, p2 = R() * 6;
  for (let y = Math.floor(cy - r * 1.5); y <= Math.ceil(cy + r * 1.5); y++) for (let x = Math.floor(cx - r * 1.5); x <= Math.ceil(cx + r * 1.5); x++) {
    const a = Math.atan2(y - cy, x - cx), rr = r * (1 + 0.2 * Math.sin(a * 3 + p1) + 0.12 * Math.sin(a * 5 + p2));
    if (Math.hypot(x - cx, y - cy) <= rr) setC(g, x, y);
  }
}
function rect(g, x0, y0, x1, y1, v = 1) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setC(g, x, y, v); }

// ── the three plans (cell coordinates). marks: things placed in the cave ───────────────────────────────────────
function planCave1(R) {
  const g = newGrid(30, 24);
  tunnel(g, [[2, 12], [8, 12], [12, 11]], 0.9); blob(g, R, 14, 11, 3.6);
  tunnel(g, [[14, 11], [14, 5]], 0.7); blob(g, R, 14, 4, 2.8);
  tunnel(g, [[17, 12], [22, 15]], 0.8); blob(g, R, 24, 16, 3.2);
  tunnel(g, [[24, 16], [27, 20]], 0.6); blob(g, R, 27, 20, 1.8);
  return { g, H: 3.4, style: "rock", entrance: { c: [2, 12], dir: [1, 0] }, marks: [
    { t: "lamp", c: [5, 12] }, { t: "glyph", c: [9, 12] }, { t: "wood", c: [10, 13], id: "c1-wood" }, { t: "pool", c: [12, 13] }, { t: "lamp", c: [14, 9] },
    { t: "shroom", c: [13, 3] }, { t: "shroom", c: [16, 5] }, { t: "glyph", c: [14, 8] }, { t: "note", c: [24, 17], note: "cave1" }, { t: "lamp", c: [23, 15] },
    { t: "glyph", c: [23, 14] }, { t: "part", c: [25, 17] }, { t: "fnote", c: [13, 11], id: "n-hidden-parts" }, { t: "crate", c: [27, 21], id: "cave1-crate" }, { t: "medkit", c: [26, 20], id: "c1-med" }, { t: "fuelcan", c: [27, 20] }, { t: "glyph", c: [27, 19] },
  ] };
}
function planCave2(R) {
  const g = newGrid(46, 36);
  tunnel(g, [[2, 26], [7, 25], [9, 22], [13, 21]], 0.6); blob(g, R, 17, 21, 4.5);
  tunnel(g, [[17, 21], [17, 13]], 0.6); blob(g, R, 17, 9, 3.4);
  tunnel(g, [[21, 22], [26, 26], [29, 28]], 0.6); blob(g, R, 32, 29, 3.5);
  tunnel(g, [[21, 20], [30, 16]], 0.9); blob(g, R, 37, 15, 5.5);
  return { g, H: 4.2, style: "rock", entrance: { c: [2, 26], dir: [1, 0] }, marks: [
    { t: "lamp", c: [5, 25] }, { t: "glyph", c: [8, 24] }, { t: "lamp", c: [14, 21] }, { t: "skel", c: [15, 22] }, { t: "flaregun", c: [16, 23], id: "c2-gun" }, { t: "pack", c: [14, 24], id: "c2-pack" },
    { t: "skel", c: [19, 19] }, { t: "ammo", c: [18, 18], id: "c2-ammo" }, { t: "skel", c: [13, 20] }, { t: "tent", c: [13, 23] }, { t: "equip", c: [19, 23] }, { t: "wood", c: [20, 24], id: "c2-wood" },
    { t: "note", c: [16, 21], note: "cave2a" }, { t: "foot", c: [20, 21] }, { t: "foot", c: [24, 19] }, { t: "foot", c: [28, 17] }, { t: "foot", c: [33, 15] },
    { t: "foot", c: [17, 12] }, { t: "foot", c: [16, 8] }, { t: "lamp", c: [17, 10] }, { t: "equip", c: [18, 7] }, { t: "medkit", c: [16, 6], id: "c2-med" }, { t: "note", c: [17, 6], note: "cave2b" }, { t: "glyph", c: [14, 9] },
    { t: "lamp", c: [31, 28] }, { t: "fuel", c: [32, 29] }, { t: "pool", c: [30, 31] }, { t: "shroom", c: [34, 31] }, { t: "glyph", c: [30, 28] }, { t: "skel", c: [34, 28] },
    { t: "lamp", c: [36, 14] }, { t: "stairs", c: [41, 13], to: "cave3", label: "down" }, { t: "foot", c: [38, 13] }, { t: "glyph", c: [37, 10] },
  ] };
}
function planCave3(R) {
  const g = newGrid(46, 30);
  rect(g, 2, 13, 8, 17); rect(g, 8, 14, 14, 16);                       // arrival hall, corridor
  rect(g, 14, 8, 30, 22);                                              // the great hall
  for (const [x, y] of [[17, 11], [17, 19], [22, 11], [22, 19], [27, 11], [27, 19]]) setC(g, x, y, 0); // pillars: rock cells left standing
  rect(g, 19, 3, 25, 6); rect(g, 21, 6, 23, 8);                        // north chamber (statues)
  rect(g, 19, 24, 25, 27); rect(g, 21, 22, 23, 24);                    // south chamber (ruins)
  rect(g, 30, 14, 36, 16); rect(g, 36, 12, 40, 18);                    // corridor and the chamber of the stone door
  return { g, H: 4.8, style: "stone", entrance: { c: [3, 15], dir: [1, 0] }, marks: [
    { t: "stairs", c: [3, 15], to: "cave2", label: "up" }, { t: "lamp", c: [5, 14] }, { t: "glyph", c: [6, 13] }, { t: "glyph", c: [11, 14] }, { t: "lamp", c: [13, 15] },
    { t: "statue", c: [16, 9] }, { t: "statue", c: [16, 21] }, { t: "statue", c: [28, 9] }, { t: "statue", c: [28, 21] }, { t: "altar", c: [24, 15] }, { t: "starter", c: [24, 17] }, { t: "lamp", c: [20, 14] }, { t: "lamp", c: [28, 15] },
    { t: "statue", c: [20, 4] }, { t: "statue", c: [24, 4] }, { t: "note", c: [22, 4], note: "cave3" }, { t: "medkit", c: [23, 5], id: "c3-med" },
    { t: "rubble", c: [21, 26] }, { t: "rubble", c: [24, 25] }, { t: "pack", c: [22, 26], id: "c3-pack" }, { t: "ammo", c: [23, 26], id: "c3-ammo" }, { t: "glyph", c: [19, 26] },
    { t: "glyph", c: [32, 14] }, { t: "lamp", c: [35, 15] }, { t: "door", c: [40, 15], dir: [1, 0] },
  ] };
}
// Cave 4, the sealed cave (Whispering Forest only, opened with the Heavy Rock Breaker): a bone-strewn antechamber, a big main chamber, a small chamber with the cache,
// and a damp alcove with a pool. Whatever the zombies left behind is down here: supplies for the ones who fight, a way past for the ones who sneak.
function planCave4(R) {
  const g = newGrid(42, 32);
  tunnel(g, [[2, 15], [9, 15]], 0.9); blob(g, R, 12, 15, 3.4);
  tunnel(g, [[15, 15], [22, 13]], 0.9); blob(g, R, 28, 13, 5.6);
  tunnel(g, [[28, 17], [27, 23]], 0.8); blob(g, R, 27, 26, 3.0);
  tunnel(g, [[32, 11], [37, 7]], 0.7); blob(g, R, 38, 6, 2.6);
  return { g, H: 4.0, style: "rock", entrance: { c: [2, 15], dir: [1, 0] }, marks: [
    { t: "lamp", c: [5, 15] }, { t: "skel", c: [8, 16] }, { t: "ammo", c: [10, 13], id: "c4-ammo1" }, { t: "skel", c: [11, 17] }, { t: "tent", c: [13, 13] }, { t: "equip", c: [14, 16] }, { t: "medkit", c: [13, 17], id: "c4-med1" },
    { t: "lamp", c: [19, 14] }, { t: "skel", c: [18, 15] }, { t: "lamp", c: [25, 11] }, { t: "skel", c: [26, 15] }, { t: "equip", c: [30, 15] }, { t: "skel", c: [31, 12] }, { t: "glyph", c: [24, 10] },
    { t: "lamp", c: [26, 24] }, { t: "note", c: [24, 27], note: "cave4" }, { t: "pack", c: [26, 27], id: "c4-pack1" }, { t: "ammo", c: [28, 27], id: "c4-ammo2" }, { t: "medkit", c: [29, 26], id: "c4-med2" }, { t: "crate", c: [28, 24], id: "c4-crate" }, { t: "pack", c: [25, 25], id: "c4-pack2" },
    { t: "lamp", c: [35, 8] }, { t: "pool", c: [38, 7] }, { t: "shroom", c: [39, 5] }, { t: "flaregun", c: [37, 5], id: "c4-flares" }, { t: "skel", c: [36, 8] }, { t: "part", c: [28, 13] }, { t: "fnote", c: [12, 14], id: "n-sealed-parts" },
  ] };
}
const PLANS = { cave1: planCave1, cave2: planCave2, cave3: planCave3, cave4: planCave4 };

// ── geometry: merged floor / walls / ceiling ────────────────────────────────────────────────────────────────
function palette(mapId, style) { // earth and rock: warm browns (the desert island a little redder / yellower); the Whispering Forest: damp grey stone
  const des = mapId === "ruins";
  if (mapId === "forest") return style === "stone"
    ? { wall: 0x7d8081, floor: 0x55595a, ceil: 0x33373a }
    : { wall: 0x72767a, floor: 0x4c5052, ceil: 0x2a2e31 };
  return style === "stone"
    ? { wall: des ? 0x9a8260 : 0x8a7a64, floor: des ? 0x6c5a42 : 0x5c4f3e, ceil: des ? 0x483a2a : 0x40362b }
    : { wall: des ? 0x82664a : 0x6a5740, floor: des ? 0x6a5036 : 0x514132, ceil: des ? 0x3b2c20 : 0x31281f };
}
function buildMesh(THREE, def, mapId) {
  const g = def.g, W = g.w, Hh = g.h, CS = CV.cell, H = def.H, P = palette(mapId, def.style), rockStyle = def.style === "rock";
  const forest = mapId === "forest", mossC = new THREE.Color(0x3f5c33), col = new THREE.Color();
  const ex = def.ox + (def.entrance.c[0] + 0.5) * CS, ez = def.oz + (def.entrance.c[1] + 0.5) * CS; // lighter grey (and more moss) near the way out, darker deeper in
  const fp = [], fc = [], wpos = [], wcol = [], cpos = [], ccol = []; def.wallEdges = [];
  const tri = (pos, cols, a, b, c, ca, cb, cc) => { pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); cols.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]); };
  const quad = (pos, cols, a, b, c, d, cl) => { tri(pos, cols, a, b, c, cl, cl, cl); tri(pos, cols, a, c, d, cl, cl, cl); };
  const shade = (hex, k) => { col.setHex(hex).multiplyScalar(k); return [col.r, col.g, col.b]; };
  const isFloor = (i, j) => i >= 0 && j >= 0 && i < W && j < Hh && g.c[j * W + i] === 1;
  const N = forest && rockStyle ? 7 : 5; // wall subdivisions along and up (finer rock in the forest caves)
  const wall = (ax, az, bx, bz, nx, nz) => {
    const grid = [];
    for (let u = 0; u <= N; u++) { grid.push([]); for (let v = 0; v <= N; v++) {
      const t = u / N, x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = H * v / N;
      const edge = u === 0 || u === N || v === 0 || v === N;
      let d = rockStyle && !edge ? (0.1 + hv(x * 3.1, y * 2.3, z * 3.1) * 0.85) : 0; // pushed into the rock: lumpy walls
      if (forest && rockStyle && !edge) d = Math.min(1.0, 0.08 + 0.52 * hv(x * 2.7, y * 2.1, z * 2.7) + 0.3 * hv(x * 7.3 + 4, y * 5.1, z * 7.3 + 9) + (Math.sin(y * 3.3 + hv(Math.floor(x / 2), 1, Math.floor(z / 2)) * 6) > 0.82 ? 0.16 : 0)); // two octaves of lumps + ledges
      const strata = 0.92 + 0.14 * Math.sin(y * 2.6 + hv(Math.floor(x / 3), 0, Math.floor(z / 3)) * 6); // layers in the rock
      const k = (rockStyle ? 0.7 + hv(x * 5, y * 3, z * 5) * 0.55 : 0.85 + hv(Math.floor(x / 1.1), Math.floor(y / 0.8), Math.floor(z / 1.1)) * 0.25) * strata * (0.62 + 0.38 * Math.min(1, v / 2.5));
      let cc;
      if (forest) { // damp grey rock: lighter near the entrance, darker and wetter low down, moss on the lower and the upper part of the wall
        const near = Math.max(0, 1 - Math.hypot(x - ex, z - ez) / 18);
        const kk = (rockStyle ? 0.58 + hv(x * 5, y * 3, z * 5) * 0.5 : 0.8 + hv(Math.floor(x / 1.1), Math.floor(y / 0.8), Math.floor(z / 1.1)) * 0.25) * strata * (0.5 + 0.5 * Math.min(1, y / 1.6)) * (0.78 + 0.55 * near) * (1 - Math.max(0, 1 - y / 0.9) * 0.35);
        const w = Math.max(1 - y / 2.0, Math.min(1, Math.max(0, (y - (H - 1.4)) / 1.4))), moss = Math.min(0.55, Math.max(0, hv(x * 0.55 + 3, y * 0.35, z * 0.55 + 7) - 0.5) * 2.2 * (0.35 + 0.65 * w) * (0.5 + 0.8 * near) * (rockStyle ? 1 : 0.6));
        col.setHex(P.wall).multiplyScalar(kk).lerp(mossC, moss); cc = [col.r, col.g, col.b];
      } else cc = shade(P.wall, k);
      grid[u].push({ p: [x - nx * d, y, z - nz * d], c: cc });
    } }
    for (let u = 0; u < N; u++) for (let v = 0; v < N; v++) { const a = grid[u][v], b = grid[u + 1][v], c = grid[u + 1][v + 1], d = grid[u][v + 1]; tri(wpos, wcol, a.p, b.p, c.p, a.c, b.c, c.c); tri(wpos, wcol, a.p, c.p, d.p, a.c, c.c, d.c); }
    def.wallEdges.push({ x: (ax + bx) / 2, z: (az + bz) / 2, nx, nz });
  };
  for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
    if (!isFloor(i, j)) continue;
    const x0 = def.ox + i * CS, z0 = def.oz + j * CS, x1 = x0 + CS, z1 = z0 + CS;
    let tile = def.style === "stone" ? ((i + j) % 2 ? 1 : 0.86) * (0.9 + hv(i, j, 5) * 0.15) : 0.68 + hv(i * 1.7, j * 2.3, 1) * 0.5 + (hv(i * 0.4, j * 0.4, 9) > 0.72 ? 0.25 : 0);
    let floorCol = null;
    if (forest) { // wet dark patches and the odd mossy one on the grey floor
      if (def.style === "rock") tile = 0.62 + hv(i * 1.7, j * 2.3, 1) * 0.5 + (hv(i * 0.4, j * 0.4, 9) > 0.72 ? 0.2 : 0);
      if (hv(i * 0.55, j * 0.55, 3) > 0.7) tile *= 0.7;
      col.setHex(P.floor).multiplyScalar(tile); if (hv(i * 0.45, j * 0.45, 11) > 0.74) col.lerp(mossC, 0.4); floorCol = [col.r, col.g, col.b];
    } // dirt, with lighter dusty patches
    quad(fp, fc, [x0, 0, z0], [x0, 0, z1], [x1, 0, z1], [x1, 0, z0], floorCol || shade(P.floor, tile));
    quad(cpos, ccol, [x0, H, z0], [x1, H, z0], [x1, H, z1], [x0, H, z1], shade(P.ceil, 0.8 + hv(i * 3.3, j * 1.1, 2) * 0.35));
    if (!isFloor(i - 1, j)) wall(x0, z1, x0, z0, 1, 0);   // rock to the west: wall at x0, facing +x
    if (!isFloor(i + 1, j)) wall(x1, z0, x1, z1, -1, 0);  // east
    if (!isFloor(i, j - 1)) wall(x0, z0, x1, z0, 0, 1);   // north (z smaller)
    if (!isFloor(i, j + 1)) wall(x1, z1, x0, z1, 0, -1);  // south
  }
  const mk = (pos, cols, rough = 1) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3)); geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, side: THREE.DoubleSide }));
    m.receiveShadow = false; CAVE.res.geo.push(geo); CAVE.res.mat.push(m.material); return m;
  };
  return [mk(fp, fc, 0.95), mk(wpos, wcol), mk(cpos, ccol)];
}

// An uneven, chipped boulder (Whispering Forest caves): a subdivided icosahedron pushed in and out by a few overlapping waves, flat underneath, with the
// facets kept so it reads as real stone. Unit size; instances scale and tilt it.
function lumpyRock(THREE) {
  const g = new THREE.IcosahedronGeometry(1, 2), a = g.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i), y = a.getY(i), z = a.getZ(i);
    const k = 1 + 0.2 * Math.sin(x * 3.1 + y * 2.3 + z * 1.7) * Math.cos(z * 2.9 - x * 1.3) + 0.1 * Math.sin(x * 7.3 + z * 6.1 + y * 4.7) + 0.06 * Math.sin(y * 11.0 + x * 9.0);
    a.setXYZ(i, x * k, Math.max(-0.45, y * k), z * k);
  }
  g.computeVertexNormals();
  return g;
}

// loose rock, dust and growth that make the cave look lived-in: pebbles, boulders along the walls, stalagmites, hanging roots, puddles
function buildDecor(K, def, mapId, R, root) {
  const { THREE } = K, des = mapId === "ruins", stone = def.style === "stone", g = def.g, CS = CV.cell, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
  const browns = des ? [0x74583c, 0x86684a, 0x624a34, 0x9a7c5a] : mapId === "forest" ? [0x5f6366, 0x6e7275, 0x4a4e50, 0x7b7f80] : [0x5e4a36, 0x6a5740, 0x4f3f30, 0x7d6c58];
  const cells = []; for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) if (g.c[j * g.w + i]) cells.push([i, j]);
  const forestRock = mapId === "forest" && !stone; // grey mossy boulders instead of cones (matches the look of the Whispering Forest caves)
  const mossCols = [0x3d5a2e, 0x4a6b36, 0x2f4a26, 0x587a3e];
  const inst = (geo, n, place, mat, pal) => { const im = new THREE.InstancedMesh(geo, mat || K.mat(0xffffff, 1), n); im.castShadow = false; let k = 0; const cols = pal || browns; for (let t = 0; t < n * 4 && k < n; t++) { const r = place(); if (!r) continue; p.set(r[0], r[1], r[2]); e.set(r[3] || 0, r[4] || 0, r[5] || 0); q.setFromEuler(e); sc.set(r[6], r[7], r[8]); m4.compose(p, q, sc); im.setMatrixAt(k, m4); c.setHex(cols[Math.floor(R() * cols.length)]).multiplyScalar(0.7 + R() * 0.5); im.setColorAt(k, c); k++; } im.count = k; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; root.add(im); return im; };
  const rock = forestRock ? K.geo("dec-rock-lumpy", () => lumpyRock(THREE)) : K.geo("dec-rock", () => new THREE.DodecahedronGeometry(1, 0));
  const spot = () => { const [i, j] = cells[Math.floor(R() * cells.length)]; return [def.ox + (i + R()) * CS, def.oz + (j + R()) * CS]; };
  inst(rock, Math.min(320, cells.length * 2), () => { const [x, z] = spot(), s = 0.06 + R() * R() * 0.3; return [x, s * 0.4, z, R() * 3, R() * 6, R() * 3, s * (0.8 + R() * 0.6), s * 0.7, s * (0.8 + R() * 0.6)]; });          // pebbles and rubble on the floor
  const edges = def.wallEdges.filter(() => R() < (stone ? 0.12 : 0.4));
  let ei = 0; inst(rock, edges.length, () => { const w = edges[ei++ % edges.length], r = 0.35 + R() * 0.55; return [w.x + w.nx * r * 0.3, r * 0.4, w.z + w.nz * r * 0.3, R() * 3, R() * 6, R() * 3, r, r * 0.8, r]; }); // boulders heaped against the walls
  if (forestRock) { // low, mossy rock piles in place of the stalagmite cones: a big boulder, a smaller one leaning on it, a cap of moss
    const piles = Math.floor(cells.length / 7), pile = [];
    inst(rock, piles, () => { const [x, z] = spot(), s = 0.3 + R() * 0.45; pile.push([x, z, s]); return [x, s * 0.35, z, R() * 0.4, R() * 6, R() * 0.4, s * (1 + R() * 0.5), s * (0.7 + R() * 0.5), s * (0.9 + R() * 0.5)]; });
    inst(rock, pile.length, () => { const b = pile[Math.floor(R() * pile.length)]; if (!b) return null; const s = b[2] * (0.45 + R() * 0.25), a = R() * 6; return [b[0] + Math.cos(a) * b[2] * 0.9, s * 0.3, b[1] + Math.sin(a) * b[2] * 0.9, R() * 0.5, R() * 6, R() * 0.5, s * 1.2, s * 0.8, s]; });
    const moss = K.geo("dec-moss", () => new THREE.DodecahedronGeometry(1, 0));
    inst(moss, pile.length, () => { const b = pile[Math.floor(R() * pile.length)]; if (!b) return null; const s = b[2] * (0.5 + R() * 0.3); return [b[0], b[2] * 0.62, b[1], 0, R() * 6, 0, s * 1.1, s * 0.22, s]; }, null, mossCols); // moss on top
    const root_ = K.geo("dec-root", () => new THREE.CylinderGeometry(0.015, 0.04, 1, 5));
    inst(root_, Math.floor(cells.length / 9), () => { const [x, z] = spot(), h = 0.6 + R() * 1.8; return [x, def.H - h / 2, z, (R() - 0.5) * 0.3, 0, (R() - 0.5) * 0.3, 1, h, 1]; }, K.mat(0x4a331e, 1));
  } else if (!stone) {
    const cone = K.geo("dec-stag", () => new THREE.ConeGeometry(0.22, 1, 6));
    inst(cone, Math.floor(cells.length / 7), () => { const [x, z] = spot(), h = 0.4 + R() * 1.1; return [x, h / 2, z, 0, R() * 6, 0, 0.7 + R() * 0.6, h, 0.7 + R() * 0.6]; });                    // stalagmites
    const root_ = K.geo("dec-root", () => new THREE.CylinderGeometry(0.015, 0.04, 1, 5));
    inst(root_, Math.floor(cells.length / 9), () => { const [x, z] = spot(), h = 0.6 + R() * 1.8; return [x, def.H - h / 2, z, (R() - 0.5) * 0.3, 0, (R() - 0.5) * 0.3, 1, h, 1]; }, K.mat(0x4a331e, 1));  // roots hanging from the ceiling
  }
  const pud = K.geo("dec-pud", () => new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2)), pm = K.mat(mapId === "forest" ? 0x1a262c : 0x1d2024, 0.12, 0.35, { transparent: true, opacity: 0.9 });
  for (let k = 0; k < Math.floor(cells.length / 12); k++) { const [x, z] = spot(), s = 0.4 + R() * 0.8, pu = new THREE.Mesh(pud, pm); pu.position.set(x, 0.012, z); pu.scale.set(s, 1, s * (0.7 + R() * 0.5)); pu.rotation.y = R() * 6; root.add(pu); } // shallow puddles
}

// ── Whispering Forest caves: damp grey rock, hanging vines and grass, daylight shafts, a waterfall ─────────────────────────────
// Only the LOOK is added here. The plan, the collision grid, the marks / pickups and the entrances are untouched, everything below hangs from
// the ceiling, lies flat on the floor or stands against a wall, and no light is added (three.js recompiles every shader when the light count
// changes): the daylight is made of additive shafts, the water of animated transparent strips.
let streakTex = null, rippleTex = null;
function streakTexture(THREE) { // vertical white streaks: the falling water (scrolled in updateForestWater)
  if (streakTex) return streakTex;
  const c = document.createElement("canvas"); c.width = 64; c.height = 256; const x = c.getContext("2d"), r = mkRand(77);
  for (let i = 0; i < 46; i++) {
    const px = r() * 64, w = 0.8 + r() * 2.4, a = 0.25 + r() * 0.55, y0 = r() * 256, len = 40 + r() * 150, gr = x.createLinearGradient(0, y0, 0, y0 + len);
    gr.addColorStop(0, "rgba(220,238,248,0)"); gr.addColorStop(0.5, "rgba(236,247,252," + a + ")"); gr.addColorStop(1, "rgba(220,238,248,0)");
    x.fillStyle = gr; x.fillRect(px, y0, w, len); x.fillRect(px, y0 - 256, w, len); // (wraps round)
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return (streakTex = t);
}
function rippleTexture(THREE) { // the pool: deep blue-grey, lighter at the edge, faint rings
  if (rippleTex) return rippleTex;
  const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"), gr = x.createRadialGradient(64, 64, 4, 64, 64, 64);
  gr.addColorStop(0, "#1c2f38"); gr.addColorStop(0.75, "#2a4350"); gr.addColorStop(1, "#4d6a72"); x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  x.strokeStyle = "rgba(190,215,225,0.22)"; x.lineWidth = 1.2; for (const rr of [14, 26, 38, 50]) { x.beginPath(); x.arc(64, 64, rr, 0, Math.PI * 2); x.stroke(); }
  return (rippleTex = new THREE.CanvasTexture(c));
}
function buildForestWaterfall(K, def, pc, pp, root) {
  const THREE = K.THREE, g = def.g, W = g.w, CS = CV.cell, FL = CV.forestLife, R = mkRand(4100 + (def.key === "cave2" ? 17 : 0));
  // a floor cell near the pool with solid rock behind it: the water comes out of that wall
  let best = null, bd = 1e9;
  for (let dy = -9; dy <= 9; dy++) for (let dx = -9; dx <= 9; dx++) {
    const x = pc[0] + dx, y = pc[1] + dy; if (x < 3 || y < 3 || x >= g.w - 3 || y >= g.h - 3 || !g.c[y * W + x]) continue;
    for (const [wx, wz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      if (g.c[(y + wz) * W + x + wx] || g.c[(y + 2 * wz) * W + x + 2 * wx]) continue;           // two cells of rock behind
      if (!g.c[(y - wz) * W + x - wx] || !g.c[(y - 2 * wz) * W + x - 2 * wx]) continue;         // and room to stand in front
      const d = dx * dx + dy * dy; if (d < bd && d >= 4) { bd = d; best = { x, y, wx, wz }; }
    }
  }
  if (!best) return;
  const cp = cellPos(def, [best.x, best.y]), fx = cp.x + best.wx * (CS / 2 - 0.12), fz = cp.z + best.wz * (CS / 2 - 0.12), rotY = Math.atan2(-best.wx, -best.wz);
  const grp = new THREE.Group(); grp.position.set(fx, 0, fz); grp.rotation.y = rotY; root.add(grp);
  const topY = Math.min(def.H - 0.7, 3.4), wet = K.mat(0x1b2225, 0.35, 0.1), rock = K.mat(0x4c5154, 1), dark = K.basic(0x090c0e);
  const add = (geo, mat, x, y, z, parent = grp) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.raycast = () => { }; parent.add(o); return o; };
  // dark wet rock behind the water, the opening between two elevated rocks, loose boulders round the source
  add(K.geo("wf-back", () => new THREE.PlaneGeometry(1.9, 1)), wet, 0, (topY + 0.7) / 2, -0.02).scale.set(1, topY + 0.7, 1);
  add(K.geo("wf-hole", () => new THREE.BoxGeometry(1, 1, 1)), dark, 0, topY + 0.12, -0.05).scale.set(0.95, 0.5, 0.4);
  for (const [x, y, z, r] of [[-0.75, topY - 0.05, 0.1, 0.42], [0.8, topY + 0.02, 0.05, 0.38], [-0.3, topY + 0.62, -0.02, 0.45], [0.35, topY + 0.55, 0, 0.34], [-1.1, topY - 0.7, 0.05, 0.3], [1.15, topY - 0.8, 0.02, 0.28]]) {
    const o = add(K.geo("wf-rock", () => new THREE.DodecahedronGeometry(1, 0)), rock, x, y, z); o.scale.set(r * 1.2, r, r); o.rotation.set(R() * 3, R() * 3, 0);
  }
  // the falling water: two scrolling strip layers
  const baseT = streakTexture(THREE), layers = [];
  for (const [w, z, alpha, sp] of [[FL.fallWidth, 0.07, 0.8, 1.7], [FL.fallWidth * 0.7, 0.14, 0.65, 2.4]]) {
    const t = baseT.clone(); t.needsUpdate = true; t.repeat.set(1, 1.5); CAVE.res.geo.push(t);
    const m = new THREE.MeshBasicMaterial({ map: t, color: 0xcfe3ee, transparent: true, opacity: alpha, depthWrite: false, side: THREE.DoubleSide }); CAVE.res.mat.push(m);
    add(K.geo("wf-sheet" + w, () => new THREE.PlaneGeometry(w, 1)), m, 0, (topY + 0.15) / 2, z).scale.set(1, topY - 0.1, 1);
    layers.push({ t, sp });
  }
  // the pool it falls into: a basin with rings that spread, foam, wet dark rocks, mist
  const bm = new THREE.MeshBasicMaterial({ map: rippleTexture(THREE), transparent: true, opacity: 0.93, depthWrite: false }); CAVE.res.mat.push(bm);
  const basin = add(K.geo("wf-basin", () => new THREE.CircleGeometry(1.6, 28).rotateX(-Math.PI / 2)), bm, 0, 0.03, 1.15); basin.renderOrder = 1;
  const rings = [];
  for (let i = 0; i < 3; i++) {
    const rm = new THREE.MeshBasicMaterial({ color: 0xdff0f6, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }); CAVE.res.mat.push(rm);
    const rg = add(K.geo("wf-ring", () => new THREE.RingGeometry(0.88, 1, 28).rotateX(-Math.PI / 2)), rm, 0, 0.045, 0.7); rg.renderOrder = 2; rings.push({ m: rg, mat: rm, ph: i / 3 });
  }
  const foam = K.basic(0xe9f4f7, { transparent: true, opacity: 0.6, depthWrite: false });
  for (let i = 0; i < 5; i++) { const o = add(K.geo("wf-foam", () => new THREE.SphereGeometry(1, 6, 4)), foam, (R() - 0.5) * 0.9, 0.06, 0.45 + R() * 0.5); o.scale.set(0.2 + R() * 0.2, 0.07, 0.2 + R() * 0.2); }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * 6.28 + R() * 0.4, rr = 1.55 + R() * 0.25, o = add(K.geo("wf-rock", () => new THREE.DodecahedronGeometry(1, 0)), i % 2 ? wet : rock, Math.cos(a) * rr, 0.08, 1.15 + Math.sin(a) * rr * 0.85);
    const s2 = 0.16 + R() * 0.2; o.scale.set(s2 * 1.2, s2 * 0.7, s2); o.rotation.set(0, R() * 6, 0);
  }
  const mist = [];
  for (let i = 0; i < 3; i++) {
    const mm = new THREE.SpriteMaterial({ map: glowTexture(THREE), color: 0xbfd2dc, transparent: true, opacity: 0.16, depthWrite: false, fog: false }); CAVE.res.mat.push(mm);
    const sp = new THREE.Sprite(mm); sp.position.set((i - 1) * 0.7, 0.7 + i * 0.35, 0.8 + i * 0.25); sp.scale.set(2.6, 2.2, 1); sp.raycast = () => { }; grp.add(sp); mist.push({ sp, mat: mm, ph: i * 2.1 });
  }
  // a thin stream from the basin to the pool you can drink from
  const dxw = pp.x - grp.position.x, dzw = pp.z - grp.position.z, c = Math.cos(rotY), sn = Math.sin(rotY);
  const lx = dxw * c - dzw * sn, lz = dxw * sn + dzw * c, bx = 0, bz = 1.15, vx = lx - bx, vz = lz - bz, dist = Math.hypot(vx, vz), len = dist - 1.7 - 1.0;
  if (len > 0.6) {
    const sm = new THREE.MeshBasicMaterial({ color: 0x2c4a56, transparent: true, opacity: 0.88, depthWrite: false }); CAVE.res.mat.push(sm);
    const st = add(K.geo("wf-stream", () => new THREE.PlaneGeometry(0.55, 1).rotateX(-Math.PI / 2)), sm, bx + vx / dist * (1.7 + len / 2), 0.026, bz + vz / dist * (1.7 + len / 2));
    st.scale.set(1, 1, len); st.rotation.y = Math.atan2(vx, vz); st.renderOrder = 1;
  }
  CAVE.water.push({ key: def.key, x: fx, z: fz + 0, layers, rings, mist, next: 0 });
}
function buildForestLife(K, def, root) {
  const THREE = K.THREE, FL = CV.forestLife, CS = CV.cell, H = def.H, R = mkRand(5200 + def.key.charCodeAt(def.key.length - 1) * 13), stone = def.style === "stone";
  const edges = def.wallEdges, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
  if (!edges.length) return;
  const mats = K.mat(0xffffff, 1);
  const greens = [0x3d5a2e, 0x4a6b36, 0x2f4a26, 0x587a3e, 0x35512b], lights = [0x6f9444, 0x7aa24a, 0x5d8a3a], darks = [0x28402a, 0x24381f, 0x2f4a2c];
  const pick = (a) => a[Math.floor(R() * a.length)];
  const inst = (geo, n, place, palette, mat) => { // place() -> [x, y, z, rx, ry, rz, sx, sy, sz] or null
    const im = new THREE.InstancedMesh(geo, mat || mats, Math.max(1, n)); im.castShadow = false; im.frustumCulled = false; let k = 0;
    for (let t = 0; t < n * 3 && k < n; t++) { const r = place(); if (!r) continue; p.set(r[0], r[1], r[2]); e.set(r[3] || 0, r[4] || 0, r[5] || 0); q.setFromEuler(e); sc.set(r[6], r[7], r[8]); m4.compose(p, q, sc); im.setMatrixAt(k, m4); c.setHex(pick(palette)).multiplyScalar(0.8 + R() * 0.4); im.setColorAt(k, c); k++; }
    im.count = k; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; im.raycast = () => { }; root.add(im); return im;
  };
  const edge = () => edges[Math.floor(R() * edges.length)];
  const inward = (w, lo, hi) => { const o = lo + R() * (hi - lo); return [w.x + w.nx * o + (R() - 0.5) * 0.4, w.z + w.nz * o + (R() - 0.5) * 0.4]; };
  const scale = stone ? 0.35 : 1; // the ancient hall (built stone) only gets a little growth
  // hanging vines and roots from the ceiling edges (thin, tapered: top thick, tip fine)
  const vine = K.geo("fvine", () => new THREE.CylinderGeometry(0.028, 0.007, 1, 4).translate(0, -0.5, 0));
  const nv = Math.min(520, Math.floor(edges.length * FL.vines * 3 * scale)); const tips = [];
  inst(vine, nv, () => { const w = edge(), [x, z] = inward(w, 0.1, 0.9), len = 0.5 + R() * R() * Math.min(2.4, H - 0.6); tips.push([x, H - len, z]); return [x, H - 0.02, z, (R() - 0.5) * 0.25, 0, (R() - 0.5) * 0.25, 1, len, 1]; }, greens);
  const leaf = K.geo("fleaf", () => new THREE.SphereGeometry(1, 5, 4));
  inst(leaf, Math.floor(tips.length / 2), () => { const t = tips[Math.floor(R() * tips.length)]; if (!t) return null; const s2 = 0.07 + R() * 0.09; return [t[0], t[1] + 0.05, t[2], R() * 3, R() * 6, 0, s2 * 1.2, s2 * 0.6, s2]; }, lights);
  // hanging grass: short blades from the rock above
  const blade = K.geo("fblade", () => new THREE.ConeGeometry(0.035, 1, 3).rotateX(Math.PI).translate(0, -0.5, 0));
  inst(blade, Math.min(700, Math.floor(edges.length * FL.hangGrass * 4 * scale)), () => { const w = edge(), [x, z] = inward(w, 0.05, 0.6), len = 0.22 + R() * 0.55; return [x, H - 0.02, z, (R() - 0.5) * 0.5, R() * 6, (R() - 0.5) * 0.5, 1, len, 1]; }, lights.concat(greens));
  // grass between the rocks along the floor edge, ferns and moss clumps near the water
  const gb = K.geo("fgrass", () => new THREE.ConeGeometry(0.045, 1, 3).translate(0, 0.5, 0));
  inst(gb, Math.min(900, Math.floor(edges.length * FL.floorGrass * 5 * scale)), () => { const w = edge(), [x, z] = inward(w, 0.15, 1.0); return [x, 0.02, z, (R() - 0.5) * 0.6, R() * 6, (R() - 0.5) * 0.6, 1, 0.2 + R() * 0.38, 1]; }, greens.concat(lights));
  const frond = K.geo("ffern", () => new THREE.ConeGeometry(0.1, 1, 4).translate(0, 0.5, 0));
  const fx = []; for (let i = 0; i < Math.floor(FL.ferns * scale); i++) { const w = edge(), [x, z] = inward(w, 0.25, 1.0); fx.push([x, z]); }
  let fi = 0; inst(frond, fx.length * 6, () => { const f = fx[Math.floor(fi++ / 6) % fx.length], a = (fi % 6) * 1.05 + R() * 0.3, s2 = 0.45 + R() * 0.4; return [f[0], 0.03, f[1], 1.15, a, 0, 0.9, s2, 0.35]; }, darks.concat(greens));
  // shrubs (jhariyan): a low cluster of leafy blobs against the rock, fuller than the grass and ferns
  { const blob = K.geo("fbush", () => new THREE.IcosahedronGeometry(1, 1)), bx = [];
    for (let i = 0; i < Math.floor((FL.bushes || 0) * scale); i++) { const w = edge(), [x, z] = inward(w, 0.3, 1.2); bx.push([x, z, 0.28 + R() * 0.3]); }
    let bi = 0; inst(blob, bx.length * 5, () => { const b = bx[Math.floor(bi++ / 5) % bx.length], a = R() * 6.28, d = R() * b[2] * 0.9, s2 = b[2] * (0.45 + R() * 0.4); return [b[0] + Math.cos(a) * d, s2 * 0.55, b[1] + Math.sin(a) * d, R() * 3, R() * 6, 0, s2 * 1.15, s2 * 0.8, s2]; }, greens.concat(lights, darks)); }
  const clump = K.geo("fmoss", () => new THREE.DodecahedronGeometry(1, 0));
  inst(clump, Math.floor(edges.length * FL.moss * scale), () => { const w = edge(), [x, z] = inward(w, 0.1, 0.8), s2 = 0.12 + R() * 0.25; return [x, s2 * 0.15, z, 0, R() * 6, 0, s2 * 1.3, s2 * 0.35, s2 * 1.1]; }, darks.concat(greens));
  // shafts of daylight through cracks in the roof (the two rock caves only): additive, no light
  if (!stone) {
    const cells = []; for (let j = 0; j < def.g.h; j++) for (let i = 0; i < def.g.w; i++) if (def.g.c[j * def.g.w + i]) cells.push([i, j]);
    const ent = cellPos(def, def.entrance.c), crack = K.geo("fcrack", () => new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2)), shaft = K.geo("fshaft", () => new THREE.CylinderGeometry(0.5, 1, 1, 14, 1, true));
    const cm = new THREE.MeshBasicMaterial({ color: 0xeef6f2, fog: false, toneMapped: false }), sm = new THREE.MeshBasicMaterial({ color: 0xbfd9e8, transparent: true, opacity: 0.085, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
    CAVE.res.mat.push(cm, sm);
    for (let n = 0, tries = 0; n < FL.shafts && tries < 80 && cells.length; tries++) {
      const [i, j] = cells[Math.floor(R() * cells.length)], x = def.ox + (i + 0.5) * CS, z = def.oz + (j + 0.5) * CS;
      if (Math.hypot(x - ent.x, z - ent.z) < 9) continue;
      const cr = new THREE.Mesh(crack, cm); cr.position.set(x, H - 0.03, z); cr.scale.set(1.2 + R() * 0.9, 1, 0.45 + R() * 0.3); cr.rotation.y = R() * 3; cr.raycast = () => { }; root.add(cr);
      const sh = new THREE.Mesh(shaft, sm); sh.position.set(x, (H - 0.1) / 2, z); sh.scale.set(0.8 + R() * 0.4, H - 0.1, 0.8 + R() * 0.4); sh.renderOrder = 3; sh.raycast = () => { }; root.add(sh);
      n++;
    }
  }
}
function updateForestWater(dt) {
  if (!CAVE.current || !CAVE.water.length) return;
  const now = performance.now() / 1000, pl = TL.player;
  for (const w of CAVE.water) {
    if (w.key !== CAVE.current.key) continue;
    for (const l of w.layers) l.t.offset.y -= l.sp * dt;                                    // the water runs down
    for (const r of w.rings) { const f = (now * 0.55 + r.ph) % 1, s2 = 0.25 + f * 1.25; r.m.scale.set(s2, 1, s2 * 0.9); r.mat.opacity = (1 - f) * 0.5; }
    for (const m of w.mist) { m.mat.opacity = 0.13 + Math.sin(now * 0.7 + m.ph) * 0.04; m.sp.position.y += Math.sin(now * 0.5 + m.ph) * dt * 0.05; }
    if (pl && now > w.next) { // the rush of the water, louder the closer you are
      w.next = now + 0.5; const d = Math.hypot(pl.position.x - w.x, pl.position.z - w.z);
      if (d < 16) TL.playNoiseBurst({ duration: 0.7, filterType: "bandpass", freq: 1300 + Math.random() * 400, q: 0.35, gain: 0.05 * (1 - d / 16) * (1 - d / 16) });
    }
  }
}

// ── props ───────────────────────────────────────────────────────────────────────────────────────────────────
const cellPos = (def, c) => ({ x: def.ox + (c[0] + 0.5) * CV.cell, z: def.oz + (c[1] + 0.5) * CV.cell });
function snapFloor(def, c) { // nearest floor cell to a planned mark position
  const g = def.g;
  for (let r = 0; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; const x = c[0] + dx, y = c[1] + dy; if (x > 0 && y > 0 && x < g.w && y < g.h && g.c[y * g.w + x]) return [x, y]; }
  return c;
}
function wallDir(def, c) { // direction (dx, dz) of the nearest rock neighbour, for things that hang on a wall
  const g = def.g; let best = [0, -1];
  for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) if (!g.c[(c[1] + dz) * g.w + c[0] + dx]) { best = [dx, dz]; break; }
  return best;
}
function addEntry(e) { const o = Object.assign({ taken: false, hidden: true }, e); TL.ammoBoxes.push(o); return o; }
function invisible(K, x, y, z) { const m = new K.THREE.Mesh(K.geo("inv", () => new K.THREE.BoxGeometry(0.3, 0.3, 0.3)), K.basic(0x000000, { transparent: true, opacity: 0 })); m.position.set(x, y, z); TL.scene.add(m); CAVE.groups.push(m); return m; }


// ── the Warden's stone door (cave 3) ────────────────────────────────────────────────────────────────────────
// Behind the door is the Warden's cell (carved in buildCaves, def.prison). The door has cracks that glow red, can shake, and can break apart. The story
// (public/js/entities/warden.js) drives all of it through the exports at the bottom of this file; src/logic.js decides when the Warden is free.
let glowTex = null;
function glowTexture(THREE) {
  if (glowTex) return glowTex;
  const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"), q = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  q.addColorStop(0, "rgba(255,255,255,1)"); q.addColorStop(0.35, "rgba(255,255,255,0.45)"); q.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = q; x.fillRect(0, 0, 64, 64);
  return (glowTex = new THREE.CanvasTexture(c));
}
function buildDoor(K, def, mk, p, R, root) {
  const { THREE, box, torus } = K, glyphM = K.basic(0x59f0d0), [dx] = mk.dir, CS = CV.cell, WC = BALANCE.warden.atmosphere.cave;
  const dg = new THREE.Group(); dg.position.set(p.x + dx * (CS / 2 - 0.2), 0, p.z); dg.rotation.y = -Math.PI / 2 * dx; root.add(dg);
  const slab = new THREE.Group(); dg.add(slab);
  box(slab, 4.4, 4.2, 0.4, K.mat(0x8b8678, 1), 0, 2.1, 0); torus(slab, 1.1, 0.06, glyphM, 0, 2.3, 0.22, 0, 0, 0); box(slab, 0.08, 2.0, 0.03, glyphM, 0, 2.3, 0.22); box(slab, 2.0, 0.08, 0.03, glyphM, 0, 2.3, 0.22);
  for (const s2 of [-1.7, 1.7]) box(slab, 0.5, 4.4, 0.5, K.mat(0x6e6a60, 1), s2, 2.2, 0.1);
  const crackM = new THREE.MeshBasicMaterial({ color: 0xff2a10, transparent: true, opacity: 0, depthWrite: false, fog: false }); CAVE.res.mat.push(crackM); // cracks that glow red from behind
  for (const [x, y, h, t] of [[-1.3, 0.9, 0.9, 0.3], [-1.1, 1.7, 0.7, -0.2], [-0.5, 2.9, 1.0, 0.15], [0.2, 0.7, 0.8, -0.35], [0.6, 1.9, 1.1, 0.25], [1.2, 3.0, 0.8, -0.1], [1.5, 1.2, 0.6, 0.4], [-0.2, 3.6, 0.5, 0.3]]) box(slab, 0.045, h, 0.02, crackM, x, y, 0.215, 0, 0, t);
  const spillM = new THREE.MeshBasicMaterial({ map: glowTexture(THREE), color: 0xff3010, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }); CAVE.res.mat.push(spillM);
  const spill = new THREE.Mesh(K.geo("spill", () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), spillM); spill.scale.set(7, 1, 7); spill.position.set(0, 0.05, 2.4); spill.raycast = () => { }; dg.add(spill); // red light on the floor in front of the door
  const innerM = new THREE.SpriteMaterial({ map: glowTexture(THREE), color: 0xff2a10, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }); CAVE.res.mat.push(innerM);
  const dbgGroup = new THREE.Group(); TL.scene.add(dbgGroup); CAVE.groups.push(dbgGroup);
  const m = invisible(K, p.x + dx * 1.2, 0.8, p.z);
  const ent = addEntry({ mesh: m, pos: new THREE.Vector3(p.x + dx * 0.2, 0, p.z), label: () => TL.doorLabel(), onTake: () => { TL.doorInteract(); return false; } });
  const d = CAVE.door = { def, group: dg, slab, crackM, spillM, innerM, debrisGroup: dbgGroup, glow: 0, glowT: WC.redGlow.base, phase: R() * 6, shakeUntil: 0, shakeMag: 0, broken: false, entry: ent, x: dg.position.x, z: dg.position.z, dx };
  def.door = d;
  if (def.prison) {
    const P = def.prison, cx = def.ox + (P.x0 + 6) * CS, cz = def.oz + (P.y + 0.5) * CS, bone = K.mat(0xd8d0b8, 0.9), iron = K.mat(0x2b2b2d, 0.6, 0.5), g = new THREE.Group(); g.position.set(cx, 0, cz); root.add(g);
    const sp = new THREE.Sprite(innerM); sp.scale.set(10, 6, 1); sp.position.set(2.5, 1.6, 0); sp.raycast = () => { }; g.add(sp);   // the red glow deep in the cell
    K.cyl(g, 0.35, 0.45, 0.35, K.mat(0x3a3530, 1), 0.6, 0.18, 0, 0, 0, 0, 8);                                                // the ring the chains are fixed to
    for (let i = 0; i < 4; i++) { const a = i * 1.7 + 0.4, r = 1.4 + R() * 1.2; K.cyl(g, 0.05, 0.04, 1.6 + R(), iron, Math.cos(a) * r, Math.min(def.H - 0.8, 3.1), Math.sin(a) * r, 0, 0, (R() - 0.5) * 0.1, 5); } // chains from the ceiling
    for (let i = 0; i < 14; i++) K.cyl(g, 0.03, 0.03, 0.4 + R() * 0.7, bone, (R() - 0.5) * 7, 0.05, (R() - 0.5) * 7, 0, R() * 6, Math.PI / 2, 5); // old bones
    for (let i = 0; i < 3; i++) K.rock(g, 0.13, bone, (R() - 0.5) * 5, 0.1, (R() - 0.5) * 6, 1, 1.1, 1);                       // skulls
    for (let i = 0; i < 3; i++) K.torus(g, 0.2, 0.03, iron, 0.4 + i * 0.35, 0.04, (i - 1) * 0.5, Math.PI / 2, 0, 0);          // manacles on the floor
  }
  if (TL.wardenFree && TL.wardenFree()) applyBroken(d, false);
}
function applyBroken(d, animate) { // the door breaks apart (animate) or is simply already in pieces (a world built after the escape)
  if (d.broken) return; d.broken = true; d.slab.visible = false; d.crackM.opacity = 0; d.glowT = 0; d.shakeUntil = 0;
  if (d.entry) d.entry.taken = true;
  const THREE = TL.THREE, geo = new THREE.BoxGeometry(1, 1, 1), mat = new THREE.MeshStandardMaterial({ color: 0x8b8678, roughness: 1 }); CAVE.res.geo.push(geo); CAVE.res.mat.push(mat);
  const n = animate ? BALANCE.warden.escape.cine.debris : 9, dx = d.dx;
  for (let i = 0; i < n; i++) {
    const s = 0.25 + Math.random() * 0.8, m = new THREE.Mesh(geo, mat); m.scale.set(s, s * (0.5 + Math.random() * 0.6), s * (0.6 + Math.random() * 0.7));
    const z = d.z + (Math.random() - 0.5) * 4, y = animate ? 0.4 + Math.random() * 3.6 : s * 0.3;
    m.position.set(d.x - dx * (animate ? 0.3 : 0.4 + Math.random() * 3.5), y, z); m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    d.debrisGroup.add(m);
    CAVE.debris.push({ m, vx: animate ? -dx * (2 + Math.random() * 5) : 0, vy: animate ? 1 + Math.random() * 4 : 0, vz: animate ? (Math.random() - 0.5) * 4 : 0, sx: (Math.random() - 0.5) * 6, sy: (Math.random() - 0.5) * 6, rest: !animate, h: s * 0.3 });
  }
  if (!animate) return;
  if (d.def === CAVE.current) caveDust(70, d.x - dx * 3, d.z, 4); // a cloud of stone dust over the broken door
}
function placeClaws(K, def, R, root) { // claw marks gouged into the walls: caves 2 and 3, mostly around the stone door
  const WC = BALANCE.warden.atmosphere.cave, n = def.key === "cave3" ? WC.claws : def.key === "cave2" ? Math.floor(WC.claws / 2) : 0; if (!n || !def.wallEdges.length) return;
  const door = def.marks.find((m) => m.t === "door"), dp = door ? cellPos(def, door.c) : null;
  const pool = def.key === "cave3" && dp ? def.wallEdges.filter((w) => Math.hypot(w.x - dp.x, w.z - dp.z) < 34) : def.wallEdges;
  if (!pool.length) return;
  const rock = def.style === "rock", gm = K.basic(0x0b0806);
  for (let i = 0; i < n; i++) {
    const w = pool[Math.floor(R() * pool.length)], g = new K.THREE.Group(), lean = (R() - 0.5) * 0.5 + 0.25;
    g.position.set(w.x + w.nx * (rock ? -0.3 : 0.03), 1.3 + R() * 1.1, w.z + w.nz * (rock ? -0.3 : 0.03)); g.rotation.y = Math.atan2(w.nx, w.nz);
    for (let k = 0; k < 4; k++) K.box(g, 0.05, 0.9 + R() * 0.6, rock ? 0.7 : 0.03, gm, (k - 1.5) * 0.17, (R() - 0.5) * 0.1, 0, 0, 0, lean);
    root.add(g);
  }
}

// ── dust falling from the cave ceiling (a small pool of points, created once per world) ──
const DUST_N = 140;
function ensureDust() {
  if (CAVE.dust) return CAVE.dust;
  const THREE = TL.THREE, pos = new Float32Array(DUST_N * 3).fill(-1000), g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ color: 0xcdb892, size: 0.11, transparent: true, opacity: 0.8, depthWrite: false, sizeAttenuation: true });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.raycast = () => { }; TL.scene.add(pts); CAVE.groups.push(pts); CAVE.res.geo.push(g); CAVE.res.mat.push(m);
  return (CAVE.dust = { pts, pos, vy: new Float32Array(DUST_N), next: 0 });
}
export function caveDust(n, cx, cz, spread = 5) { // dust falls from the ceiling around (cx, cz)
  if (!CAVE.current) return; const D = ensureDust(), H = CAVE.current.H;
  for (let k = 0; k < n; k++) { const i = D.next; D.next = (D.next + 1) % DUST_N; D.pos[i * 3] = cx + (Math.random() - 0.5) * spread * 2; D.pos[i * 3 + 1] = H - 0.1 - Math.random() * 0.6; D.pos[i * 3 + 2] = cz + (Math.random() - 0.5) * spread * 2; D.vy[i] = -(0.5 + Math.random() * 1.6); }
  D.pts.geometry.attributes.position.needsUpdate = true;
}
function updateDust(dt) {
  const D = CAVE.dust; if (!D) return; let live = false;
  for (let i = 0; i < DUST_N; i++) { if (D.pos[i * 3 + 1] < -500) continue; live = true; D.pos[i * 3 + 1] += D.vy[i] * dt; D.pos[i * 3] += Math.sin(i + performance.now() / 700) * dt * 0.1; if (D.pos[i * 3 + 1] < 0.02) D.pos[i * 3 + 1] = -1000; }
  if (live) D.pts.geometry.attributes.position.needsUpdate = true;
}
function updateDoor(dt) {
  const d = CAVE.door; if (!d) return;
  const t = performance.now() / 1000, now = performance.now();
  d.glow += (d.glowT - d.glow) * Math.min(1, dt * 1.5);
  const pulse = 1 + Math.sin(t * 1.7 + d.phase) * 0.3 + Math.sin(t * 4.3 + d.phase) * 0.1;
  d.crackM.opacity = d.broken ? 0 : Math.min(1, d.glow * pulse * 2.2);
  d.spillM.opacity = Math.min(0.9, d.glow * pulse * 1.3);
  d.innerM.opacity = Math.min(0.9, d.glow * pulse * 1.1);
  if (!d.broken) {
    if (now < d.shakeUntil) { const k = Math.min(1, (d.shakeUntil - now) / 400); d.slab.position.set((Math.random() - 0.5) * d.shakeMag * k, 0, (Math.random() - 0.5) * d.shakeMag * 0.4 * k); d.slab.rotation.z = (Math.random() - 0.5) * d.shakeMag * 0.25 * k; }
    else { d.slab.position.set(0, 0, 0); d.slab.rotation.z = 0; }
  }
  for (const p of CAVE.debris) { // broken stone: thrown out, bounces, settles
    if (p.rest) continue;
    p.vy -= 14 * dt; p.m.position.x += p.vx * dt; p.m.position.y += p.vy * dt; p.m.position.z += p.vz * dt; p.m.rotation.x += p.sx * dt; p.m.rotation.z += p.sy * dt;
    if (p.m.position.y < p.h) { p.m.position.y = p.h; if (Math.abs(p.vy) > 1.2) { p.vy = -p.vy * 0.3; p.vx *= 0.6; p.vz *= 0.6; p.sx *= 0.5; p.sy *= 0.5; } else { p.rest = true; } }
  }
}
// ── Warden story API (used by public/js/entities/warden.js) ──
export function doorInfo() { const d = CAVE.door; return d ? { broken: d.broken, x: d.x, z: d.z, cave: d.def.key, inside: CAVE.current === d.def } : null; }
export function shakeDoor(secs, mag) { const d = CAVE.door; if (d && !d.broken) { d.shakeUntil = performance.now() + secs * 1000; d.shakeMag = mag; } }
export function setDoorGlow(k) { if (CAVE.door && !CAVE.door.broken) CAVE.door.glowT = k; }
export function breakDoor(animate = true) { if (CAVE.door) applyBroken(CAVE.door, animate); }
export function debugGoto(id) { // ?debug=1 only: jump straight into a cave
  const def = CAVE.list[id]; if (!def || !TL.player) return false;
  const en = TL.entrance(id === "cave1" ? "hidden" : id === "cave4" ? "sealed" : "cliffs"), door = def.marks.find((m) => m.t === "door");
  CAVE.ret = { x: en ? en.x + en.outX * 3.6 : 0, z: en ? en.z + en.outZ * 3.6 : 0, yaw: en ? Math.atan2(en.outX, en.outZ) : 0 };
  CAVE.current = def; TL.G.inCave = id; CAVE.busy = false; if (TL.G.hasFlashlight) TL.G.flashOn = true;
  place(def, id === "cave3" && door ? [door.c[0] - 6, door.c[1]] : [def.entrance.c[0] + 2, def.entrance.c[1]], id === "cave3" ? [1, 0] : def.entrance.dir); return true;
}

function buildProps(K, def, mapId, R) {
  const { THREE, box, cyl, rock, torus, plane } = K, root = new THREE.Group(); TL.scene.add(root); CAVE.groups.push(root);
  const des = mapId === "ruins", rk = K.mat(des ? 0x8c6a46 : 0x5d5b58, 1), bone = K.mat(0xd8d0b8, 0.9), wood = K.mat(des ? 0xb59a72 : 0x6b4a2b, 0.9), dk = K.mat(0x3a2a18, 0.95);
  const glyphM = K.basic(def.style === "stone" ? 0x59f0d0 : 0xffb15a), steel = K.mat(0x7a7f85, 0.4, 0.7);
  const place = (g, c, y = 0) => { const p = cellPos(def, c); g.position.set(p.x, y, p.z); root.add(g); return p; };
  for (const mk of def.marks) {
    const c = snapFloor(def, mk.c), p = cellPos(def, c), g = new THREE.Group(); g.position.set(p.x, 0, p.z); g.rotation.y = R() * 6.28;
    const loot = (mesh, kind, label, text) => { addEntry({ mesh, pos: new THREE.Vector3(p.x, 0, p.z), label, onTake: () => { if (TL.lootGate({ type: "cave_loot", id: mk.id, kind })) return false; TL.send({ type: "action", action: { type: "cave_loot", id: mk.id, kind } }); TL.pushToast(text, true); TL.playTone({ freq: 420, type: "triangle", duration: 0.25, gain: 0.22, slideTo: 700 }); } }); };
    if (mk.t === "lamp") { // an old lantern standing on a rock: the nearest ones really light the cave (a small pool of lights, see updateCaves)
      rock(g, 0.28, rk, 0, 0.12, 0, 1.3, 0.6, 1.3); cyl(g, 0.1, 0.12, 0.05, steel, 0, 0.3, 0, 0, 0, 0, 8); cyl(g, 0.085, 0.085, 0.24, K.basic(0xffc46a), 0, 0.44, 0, 0, 0, 0, 8); cyl(g, 0.11, 0.07, 0.05, steel, 0, 0.6, 0, 0, 0, 0, 8); torus(g, 0.07, 0.01, steel, 0, 0.68, 0, 0, 0, 0, Math.PI); root.add(g);
      (CAVE.lamps[def.key] = CAVE.lamps[def.key] || []).push(new THREE.Vector3(p.x, 0.85, p.z));
    }
    else if (mk.t === "medkit") { box(g, 0.44, 0.26, 0.32, K.mat(0xe9e6dc, 0.7), 0, 0.14, 0); box(g, 0.26, 0.012, 0.07, K.basic(0xc23a2a), 0, 0.282, 0); box(g, 0.07, 0.012, 0.26, K.basic(0xc23a2a), 0, 0.282, 0); box(g, 0.46, 0.04, 0.34, K.mat(0x9aa0a6, 0.5, 0.5), 0, 0.27, 0); root.add(g); loot(g, "medkit", CV.text.medkit, CV.text.medkitTaken); }
    else if (mk.t === "fuelcan") { // the can of fuel the escape car needs
      if (BOAT()) { // the Lost Civilization: a can of pitch (a tar bucket with a rope handle and a brush), not a red jerry can
        cyl(g, 0.2, 0.26, 0.42, K.mat(0x4a3a28, 0.8), 0, 0.21, 0, 0, 0, 0, 12); cyl(g, 0.19, 0.19, 0.02, K.mat(0x14110e, 0.35), 0, 0.43, 0, 0, 0, 0, 12); torus(g, 0.2, 0.015, K.mat(0x2b2b2d, 0.6), 0, 0.42, 0, Math.PI / 2, 0, 0, Math.PI); cyl(g, 0.012, 0.012, 0.4, K.mat(0x6e5133, 0.9), 0.2, 0.5, 0, 0, 0, 0.5, 5); root.add(g);
      } else { box(g, 0.4, 0.5, 0.18, K.mat(0xb33a2a, 0.55), 0, 0.28, 0); box(g, 0.22, 0.05, 0.19, K.mat(0x8f2b1f, 0.6), 0, 0.55, 0); cyl(g, 0.04, 0.04, 0.08, K.mat(0xe3c13a, 0.5, 0.3), -0.1, 0.62, 0, 0, 0, 0, 8); torus(g, 0.09, 0.016, K.mat(0x2b2b2d, 0.6), 0.07, 0.6, 0, 0, 0, 0, Math.PI); root.add(g); }
      addEntry({ mesh: g, pos: new THREE.Vector3(p.x, 0, p.z), label: BOAT() ? BALANCE.vehicle.boatText.fuelcan : CV.text.fuelcan, onTake: () => { TL.send({ type: "action", action: { type: "find_fuel" } }); TL.pushToast(BOAT() ? BALANCE.vehicle.boatText.fuelcanTaken : CV.text.fuelcanTaken, true); TL.playTone({ freq: 300, type: "triangle", duration: 0.3, gain: 0.25, slideTo: 600 }); } });
    }
    else if (mk.t === "wood") { for (let i = 0; i < 5; i++) box(g, 1.1, 0.08, 0.14, i % 2 ? wood : dk, (R() - 0.5) * 0.1, 0.06 + Math.floor(i / 2) * 0.09, (i % 2 - 0.5) * 0.18, 0, (R() - 0.5) * 0.2, 0); torus(g, 0.12, 0.02, K.mat(0xb08a4c, 1), 0.2, 0.14, 0, 0, Math.PI / 2, 0); root.add(g); loot(g, "wood", CV.text.wood, CV.text.woodTaken); }
    else if (mk.t === "ammo") { box(g, 0.42, 0.22, 0.28, K.mat(0x5c6b3a, 0.8), 0, 0.12, 0); box(g, 0.43, 0.05, 0.29, K.mat(0xe3c13a, 0.7), 0, 0.2, 0); box(g, 0.1, 0.05, 0.04, steel, 0.15, 0.25, 0); root.add(g); loot(g, "ammo", CV.text.ammo, CV.text.ammoTaken); }
    else if (mk.t === "pack") { box(g, 0.55, 0.5, 0.3, K.mat(des ? 0x8c7a52 : 0x6e6046, 1), 0, 0.27, 0, 0.1, 0, 0.12); box(g, 0.5, 0.18, 0.32, K.mat(0x5a4a30, 1), 0, 0.5, 0.02, 0.1, 0, 0.12); box(g, 0.05, 0.3, 0.02, dk, -0.12, 0.3, 0.16, 0.1, 0, 0.12); box(g, 0.05, 0.3, 0.02, dk, 0.12, 0.3, 0.16, 0.1, 0, 0.12); cyl(g, 0.1, 0.1, 0.5, K.mat(0x6b5a45, 1), 0.45, 0.12, 0.05, 0, 0.3, Math.PI / 2, 8); root.add(g); loot(g, "supplies", CV.text.pack, CV.text.packTaken); }
    else if (mk.t === "flaregun") { // an old flare gun next to a skeleton: gives the gun if you have none, otherwise spare flares
      box(g, 0.34, 0.06, 0.07, K.mat(0x2b2f33, 0.5, 0.5), 0.08, 0.05, 0); box(g, 0.07, 0.16, 0.06, K.mat(0x5a3a1e, 0.8), -0.1, 0.0, 0, 0, 0, 0.3); box(g, 0.05, 0.065, 0.075, K.basic(0xff7a2b), 0.26, 0.05, 0); root.add(g);
      addEntry({ mesh: g, pos: new THREE.Vector3(p.x, 0, p.z), label: () => (TL.G.view && TL.G.view.hasGun ? CV.text.gunAmmo : CV.text.gun), onTake: () => {
        if (TL.G.view && TL.G.view.hasGun) TL.send({ type: "action", action: { type: "cave_loot", id: mk.id, kind: "ammo" } }); else TL.send({ type: "action", action: { type: "pickup_gun" } });
        TL.pushToast(CV.text.gunTaken, true); TL.playTone({ freq: 420, type: "triangle", duration: 0.25, gain: 0.22, slideTo: 700 }); } });
    }
    else if (mk.t === "glyph") { // runes on the nearest wall
      const [dx, dz] = wallDir(def, c), wx = p.x + dx * (CV.cell / 2 - 0.04), wz = p.z + dz * (CV.cell / 2 - 0.04), gg = new THREE.Group(); gg.position.set(wx, 1.7, wz); gg.rotation.y = Math.atan2(-dx, -dz);
      box(gg, 0.07, 0.8, 0.03, glyphM, 0, 0, 0); box(gg, 0.07, 0.5, 0.03, glyphM, -0.22, 0.12, 0, 0, 0, 0.8); box(gg, 0.07, 0.5, 0.03, glyphM, 0.22, 0.12, 0, 0, 0, -0.8); torus(gg, 0.42, 0.025, glyphM, 0, 0, 0, 0, 0, 0); root.add(gg);
    } else if (mk.t === "pool") {
      cyl(g, 1.0, 1.0, 0.06, K.basic(mapId === "forest" ? 0x27424c : 0x153a52), 0, 0.03, 0, 0, 0, 0, 16); for (let i = 0; i < 8; i++) { const a = i / 8 * 6.28; rock(g, 0.22 + R() * 0.12, rk, Math.cos(a) * 1.05, 0.1, Math.sin(a) * 1.05, 1, 0.7, 1); } root.add(g);
      if (mapId === "forest" && def.style === "rock") buildForestWaterfall(K, def, c, p, root);
      const m = invisible(K, p.x, 0.5, p.z); addEntry({ mesh: m, pos: new THREE.Vector3(p.x, 0, p.z), label: CV.text.pool, onTake: () => {
        if (TL.G.view && TL.G.view.stamina < 12) { TL.pushToast(CV.text.exhausted, true); return false; }
        if (TL.startPickupAnim) TL.startPickupAnim(); // (bends down to the water, like picking up food)
        TL.send({ type: "action", action: { type: "gather", resource: "water" } }); TL.playTone({ freq: 500, duration: 0.18, gain: 0.2, slideTo: 700 }); return false; } });
    } else if (mk.t === "shroom") {
      for (let i = 0; i < 6; i++) { const x = (R() - 0.5) * 0.9, z = (R() - 0.5) * 0.9, h = 0.2 + R() * 0.25; cyl(g, 0.03, 0.04, h, K.mat(0xd9d4c0, 1), x, h / 2, z, 0, 0, 0, 6); rock(g, 0.11 + R() * 0.05, K.mat(0x6dd5c0, 0.8, 0, { emissive: 0x2f8f7c, emissiveIntensity: 0.9 }), x, h + 0.04, z, 1, 0.55, 1); }
      root.add(g); addEntry({ mesh: g, pos: new THREE.Vector3(p.x, 0, p.z), label: CV.text.mushroom, onTake: () => {
        if (TL.G.view && TL.G.view.stamina < 12) { TL.pushToast(CV.text.exhausted, true); return false; }
        TL.send({ type: "action", action: { type: "gather", resource: "food" } }); TL.pushToast(CV.text.mushroomTaken, true); } });
    } else if (mk.t === "note") {
      plane(g, 0.36, 0.26, K.basic(0xf2e8c8, { side: THREE.DoubleSide }), 0, 0.03, 0, -Math.PI / 2, R() * 6, 0); root.add(g);
      if (mk.note === "cave1") { // the Hidden cave's code digit: once you know where the code is (a glowing note read) and have not taken this digit yet, a soft glow marks the note (see updateCaves)
        const mg = new THREE.Group(); mg.position.set(p.x, 0, p.z); mg.visible = false;
        const mat = K.basic(0xffe9a8, { transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
        const halo = new THREE.Mesh(K.geo("cn-halo", () => new THREE.SphereGeometry(0.45, 12, 10)), mat); halo.position.y = 0.3; halo.raycast = () => {};
        const beam = new THREE.Mesh(K.geo("cn-beam", () => new THREE.CylinderGeometry(0.16, 0.3, 2.6, 12, 1, true)), K.basic(0xffe9a8, { transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false })); beam.position.y = 1.3; beam.raycast = () => {};
        mg.add(halo, beam); root.add(mg); CAVE.codeMarks.push({ g: mg, halo, id: "n-cave" });
      }
      addEntry({ mesh: g, pos: new THREE.Vector3(p.x, 0, p.z), label: CV.text.note, onTake: () => { if (mk.note === "cave1" && TL.readNote) { TL.readNote("n-cave"); return; } TL.pushToast(CV.text.notes[mk.note] || "", true); TL.playTone({ freq: 300, type: "sine", duration: 0.3, gain: 0.18, slideTo: 460 }); } });
    } else if (mk.t === "crate") {
      box(g, 0.9, 0.65, 0.7, wood, 0, 0.33, 0); box(g, 0.95, 0.05, 0.75, steel, 0, 0.68, 0); root.add(g);
      addEntry({ mesh: g, pos: new THREE.Vector3(p.x, 0, p.z), label: CV.text.crate, onTake: () => { if (TL.lootGate({ type: "hut_supplies", id: mk.id })) return false; TL.send({ type: "action", action: { type: "hut_supplies", id: mk.id } }); TL.pushToast(CV.text.crateTaken, true); TL.playTone({ freq: 360, type: "triangle", duration: 0.3, gain: 0.25, slideTo: 640 }); } });
    } else if (mk.t === "skel") {
      rock(g, 0.13, bone, 0, 0.13, 0, 1, 1.1, 1); for (let i = 0; i < 5; i++) { const a = i * 0.34; cyl(g, 0.018, 0.018, 0.5, bone, -0.2 - i * 0.08, 0.07, (i - 2) * 0.07, 0, 0, Math.PI / 2, 5); void a; }
      cyl(g, 0.02, 0.02, 0.9, bone, -0.7, 0.04, 0, 0, 0.1, Math.PI / 2, 5); for (const z of [-0.25, 0.25]) cyl(g, 0.025, 0.025, 0.5, bone, -0.2, 0.03, z, 0, 1.2 * Math.sign(z), Math.PI / 2, 5); root.add(g);
    } else if (mk.t === "equip") {
      box(g, 0.8, 0.6, 0.7, wood, 0, 0.3, 0); box(g, 0.7, 0.55, 0.65, dk, 1.0, 0.27, 0.3, 0, 0.5, 0); cyl(g, 0.3, 0.3, 0.7, dk, -0.9, 0.35, 0.2, 0, 0, 0, 10); cyl(g, 0.15, 0.15, 0.9, K.mat(0x6b5a45, 1), 0.3, 0.15, -0.9, 0, 0.4, Math.PI / 2, 8);
      cyl(g, 0.025, 0.025, 1.2, wood, -0.3, 0.05, 0.9, 0, 0.8, Math.PI / 2, 5); box(g, 0.35, 0.06, 0.06, steel, 0.0, 0.07, 1.2, 0, 0.8, 0); root.add(g);
    } else if (mk.t === "tent") {
      box(g, 2.2, 0.08, 1.8, K.mat(0x6e7550, 1), 0, 0.05, 0, 0.05, 0.3, 0.06); box(g, 0.05, 1.3, 0.05, wood, -0.9, 0.55, 0.3, 0, 0, 0.5); box(g, 0.05, 1.0, 0.05, wood, 0.7, 0.4, -0.4, 0, 0, -0.9); root.add(g);
    } else if (mk.t === "foot") { // very large footprints: dark, slightly wet looking
      const big = def.style === "rock", fm = K.basic(0x1b1612, { transparent: true, opacity: 0.6, depthWrite: false });
      for (let k = 0; k < 3; k++) { const fg = new THREE.Group(); fg.position.set(k * 1.7 - 1.7, 0.02, (k % 2 ? 0.45 : -0.45)); fg.rotation.y = 0.3; const geo = K.geo("fp", () => new THREE.CircleGeometry(0.5, 14).rotateX(-Math.PI / 2));
        const sole = new THREE.Mesh(geo, fm); sole.scale.set(0.9, 1, 1.6); fg.add(sole); for (let t = 0; t < 4; t++) { const toe = new THREE.Mesh(geo, fm); toe.scale.set(0.22, 1, 0.34); toe.position.set(-0.36 + t * 0.24, 0, 0.95); fg.add(toe); } g.add(fg); void big; }
      root.add(g);
    } else if (mk.t === "stairs") { // a stair down into the dark / the way back up
      const down = mk.label === "down"; for (let i = 0; i < 6; i++) box(g, 2.6, 0.18, 0.5, K.mat(0x8f8a7a, 1), 0, 0.09 - (down ? i * 0.1 : -i * 0.0), i * 0.5 - 1.3, 0, 0, 0);
      box(g, 2.6, 0.02, 3.0, K.basic(0x010101), 0, 0.03, 0.2); root.add(g);
      const m = invisible(K, p.x, 0.5, p.z);
      addEntry({ mesh: m, pos: new THREE.Vector3(p.x, 0, p.z), label: down ? CV.text.down : CV.text.up, onTake: () => { travel(mk.to, down ? "up" : "down"); return false; } });
    } else if (mk.t === "statue") {
      cyl(g, 0.55, 0.65, 0.5, K.mat(0x6e6a60, 1), 0, 0.25, 0, 0, 0, 0, 8); box(g, 0.7, 1.5, 0.45, K.mat(0x827d70, 1), 0, 1.25, 0); rock(g, 0.3, K.mat(0x827d70, 1), 0, 2.2, 0, 1, 1.1, 1);
      box(g, 0.2, 0.9, 0.2, K.mat(0x827d70, 1), 0.5, 1.5, 0.1, 0, 0, -0.5); box(g, 0.2, 0.5, 0.2, K.mat(0x827d70, 1), -0.5, 1.9, 0.1, 0, 0, 1.0);
      box(g, 0.1, 0.04, 0.02, glyphM, 0, 1.7, 0.24); root.add(g);
    } else if (mk.t === "altar") {
      box(g, 2.2, 0.5, 1.2, K.mat(0x6e6a60, 1), 0, 0.25, 0); box(g, 1.9, 0.18, 1.0, K.mat(0x827d70, 1), 0, 0.59, 0); for (let i = -2; i <= 2; i++) box(g, 0.05, 0.02, 0.8, glyphM, i * 0.3, 0.7, 0); root.add(g);
    } else if (mk.t === "rubble") {
      for (let i = 0; i < 7; i++) rock(g, 0.2 + R() * 0.35, K.mat(0x76716a, 1), (R() - 0.5) * 2, 0.15, (R() - 0.5) * 2, 1, 0.7, 1, R() * 6); box(g, 0.5, 2.2, 0.5, K.mat(0x827d70, 1), 1.1, 0.4, 0.4, 1.3, 0.4, 0.1); root.add(g);
    } else if (mk.t === "door") { // the stone door at the end of the ancient hall: the Hollow Warden is sealed behind it
      buildDoor(K, def, mk, p, R, root);
    } else if (mk.t === "fuel" || mk.t === "starter" || mk.t === "part") { CAVE.anchors[def.key] = new THREE.Vector3(p.x, 0.05, p.z);
    } else if (mk.t === "fnote") { // a floating note (Easy has none, Medium one in the Hidden cave, Hard one in the Hidden and one in the Sealed cave): it bobs, turns slowly and glows; reading it fills in the parts list
      const cn = CAVE.notes[mk.id]; if (!cn || !cn.floating) continue;
      const fg = new THREE.Group(); fg.position.set(p.x, 1.25, p.z);
      plane(fg, 0.36, 0.26, K.basic(0xf2e8c8, { side: THREE.DoubleSide }), 0, 0, 0, 0, 0, 0.12);
      const glow = new THREE.Mesh(K.geo("fn-glow", () => new THREE.SphereGeometry(0.34, 10, 8)), K.basic(0xffe9a8, { transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending })); glow.raycast = () => {}; fg.add(glow);
      root.add(fg); CAVE.floaters.push({ g: fg, y0: 1.25, ph: R() * 6.28 });
      addEntry({ mesh: fg, pos: new THREE.Vector3(p.x, 0, p.z), label: CV.text.floatNote || "[E] Read the glowing note", onTake: () => { if (TL.readNote) TL.readNote(mk.id); return false; } });
    }
  }
  buildDecor(K, def, mapId, R, root);
  if (mapId === "forest") buildForestLife(K, def, root);
  placeClaws(K, def, R, root);
  // the way out: an arch with daylight behind it, at the entrance cell
  const e = def.entrance, ep = cellPos(def, e.c), back = [-e.dir[0], -e.dir[1]];
  if (def.key !== "cave3") {
    const eg = new THREE.Group(); eg.position.set(ep.x + back[0] * (CV.cell / 2 - 0.1), 0, ep.z + back[1] * (CV.cell / 2 - 0.1)); eg.rotation.y = Math.atan2(e.dir[0], e.dir[1]);
    for (const s2 of [-1.5, 1.5]) box(eg, 0.5, 3.2, 0.6, rk, s2, 1.6, 0); box(eg, 3.6, 0.6, 0.6, rk, 0, 3.3, 0); box(eg, 2.6, 3.0, 0.05, K.basic(mapId === "forest" ? 0xe4f1e6 : 0xfff1c8), 0, 1.5, -0.35); root.add(eg);
    const m = invisible(K, ep.x + back[0] * 0.8, 0.8, ep.z + back[1] * 0.8);
    addEntry({ mesh: m, pos: new THREE.Vector3(ep.x + back[0] * 0.6, 0, ep.z + back[1] * 0.6), label: CV.text.exit, onTake: () => { exitCave(); return false; }, caveKey: def.key, isExit: true });
  }
  // stalactites hanging from the rock ceiling
  if (def.style === "rock") {
    const geo = mapId === "forest" ? K.geo("stal-lumpy", () => lumpyRock(THREE)) : K.geo("stal", () => new THREE.ConeGeometry(0.22, 1, 6).rotateX(Math.PI)), n = 60, inst = new THREE.InstancedMesh(geo, K.mat(des ? 0x7a5c3c : mapId === "forest" ? 0x5a5e60 : 0x4d4b48, 1), n); /* forest: a hanging, uneven lump of grey rock, not a cone */ const m4 = new THREE.Matrix4(); let k = 0;
    const cells = []; for (let j = 0; j < def.g.h; j++) for (let i = 0; i < def.g.w; i++) if (def.g.c[j * def.g.w + i]) cells.push([i, j]);
    for (; k < n && cells.length; k++) { const [i, j] = cells[Math.floor(R() * cells.length)], s2 = 0.5 + R() * 1.2; const fr = mapId === "forest", w2 = fr ? 0.14 + R() * 0.16 : 1, h2 = fr ? s2 * 0.45 : s2; m4.compose(new THREE.Vector3(def.ox + (i + R()) * CV.cell, def.H - (fr ? h2 * 0.5 : s2 / 2), def.oz + (j + R()) * CV.cell), new THREE.Quaternion(), new THREE.Vector3(w2, h2, w2)); inst.setMatrixAt(k, m4); }
    inst.count = k; root.add(inst);
  }
}

// ── building / resetting ────────────────────────────────────────────────────────────────────────────────────
export function resetCaves() {
  for (const g of CAVE.groups) if (g.removeFromParent) g.removeFromParent();
  CAVE.door = null; CAVE.debris.length = 0; CAVE.dust = null; CAVE.water = [];
  CAVE.groups.length = 0; for (const g of CAVE.res.geo) g.dispose(); for (const m of CAVE.res.mat) m.dispose();
  CAVE.floaters = []; CAVE.codeMarks = []; CAVE.res.geo.length = 0; CAVE.res.mat.length = 0; CAVE.list = {}; CAVE.anchors = {}; CAVE.lamps = {}; CAVE.current = null; CAVE.busy = false; CAVE.ret = null;
  if (spot) spot.intensity = 0;
  for (const l of lampLights) l.intensity = 0;
}
function connectAll(g, start) { // every floor cell must be reachable from the way in: join any cut-off chamber to the nearest reachable cell with a tunnel
  for (let guard = 0; guard < 12; guard++) {
    const W = g.w, seen = new Uint8Array(g.c.length), q = [start[1] * W + start[0]]; seen[q[0]] = 1;
    while (q.length) { const c = q.pop(), x = c % W, y = (c - x) / W; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, i = ny * W + nx; if (nx >= 0 && ny >= 0 && nx < W && ny < g.h && g.c[i] && !seen[i]) { seen[i] = 1; q.push(i); } } }
    const reached = [], lost = []; for (let i = 0; i < g.c.length; i++) if (g.c[i]) (seen[i] ? reached : lost).push(i);
    if (!lost.length || !reached.length) return;
    let a = null, b = null, best = 1e9;
    for (const u of lost) { const ux = u % W, uy = (u - ux) / W; for (const v of reached) { const vx = v % W, vy = (v - vx) / W, d = (ux - vx) * (ux - vx) + (uy - vy) * (uy - vy); if (d < best) { best = d; a = [ux, uy]; b = [vx, vy]; } } }
    tunnel(g, [a, b], 0.9);
  }
}
function finalizePlan(def) { // joins cells that only touch diagonally, then makes every plan cell k x k cells (wide tunnels, big chambers), and opens up the way in
  const k = CV.scale, g = def.g;
  connectAll(g, def.entrance.c);
  for (let y = 1; y < g.h - 2; y++) for (let x = 1; x < g.w - 2; x++) {
    const a = g.c[y * g.w + x], b = g.c[y * g.w + x + 1], c = g.c[(y + 1) * g.w + x], d = g.c[(y + 1) * g.w + x + 1];
    if (a && d && !b && !c) g.c[y * g.w + x + 1] = 1; else if (b && c && !a && !d) g.c[y * g.w + x] = 1;
  }
  const g2 = newGrid(g.w * k, g.h * k);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (g.c[y * g.w + x]) for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) g2.c[(y * k + dy) * g2.w + x * k + dx] = 1;
  const sc = (c) => [c[0] * k + (k >> 1), c[1] * k + (k >> 1)];
  def.g = g2; def.H = def.H * 1.12;
  def.entrance = { c: [def.entrance.c[0] * k, def.entrance.c[1] * k + (k >> 1)], dir: def.entrance.dir }; // the westmost floor cell: the arch sits in the wall right behind it
  def.marks = def.marks.map((m) => Object.assign({}, m, { c: sc(m.c) }));
  disk(g2, def.entrance.c[0] + 1, def.entrance.c[1], 2.6);
  for (const m of def.marks) if (m.t === "stairs") disk(g2, m.c[0], m.c[1], 2.4);
}
function carvePrison(def) { // the Warden's cell behind the stone door: a short corridor the width of the door, then a chamber (sealed by the door until it breaks)
  const door = def.marks.find((m) => m.t === "door"); if (!door) return;
  const g = def.g, x0 = door.c[0] + 1, y = door.c[1];
  rect(g, x0, y - 1, x0 + 2, y + 1); rect(g, x0 + 3, y - 4, x0 + 8, y + 4);
  def.prison = { x0, y, edgeX: def.ox + x0 * CV.cell };
}
export function setCavePartMap(m) { CAVE.partMap = m || null; } // { cave1: "Wheel", ... } for a difficulty's layout; null = the original (BALANCE.caves.parts)
export function buildCaves(mapId, caves, notes) {
  CAVE.notes = notes || {}; // caves: { sealed, hidden } false = that cave is not built this game (Easy / Medium, difficulty.js)
  resetCaves(); CAVE.mapId = mapId;
  const THREE = TL.THREE, K = makeKit(THREE, CAVE.res); let idx = 0;
  for (const key of Object.keys(PLANS)) {
    if (key === "cave4" && !BALANCE.zones.maps[mapId].sealed) continue; // the sealed cave exists on the Whispering Forest only
    if (caves && ((key === "cave1" && caves.hidden === false) || (key === "cave4" && caves.sealed === false))) continue; // not part of this difficulty
    const R = mkRand(900 + idx * 31 + (mapId === "ruins" ? 7 : 0)), def = Object.assign({ key, ox: CV.origin.x + idx * CV.origin.gap, oz: CV.origin.z }, PLANS[key](R));
    finalizePlan(def); if (key === "cave3") carvePrison(def); CAVE.list[key] = def;
    for (const m of buildMesh(THREE, def, mapId)) { TL.scene.add(m); CAVE.groups.push(m); }
    buildProps(K, def, mapId, R); idx++;
  }
}
export function cavePoint(key, planCell) { // world position of a cell of a cave plan (the zombies inside the Hidden cave stand on these)
  const def = CAVE.list[key]; if (!def) return null; const k = CV.scale, p = cellPos(def, snapFloor(def, [planCell[0] * k + (k >> 1), planCell[1] * k + (k >> 1)])); return { x: p.x, z: p.z };
}
export function randomCavePoint(key, rnd = Math.random) { // a random walkable spot of a cave (a zombie that comes back stands here); null when that cave is not built
  const def = CAVE.list[key]; if (!def) return null;
  for (let t = 0; t < 60; t++) { const i = 2 + Math.floor(rnd() * (def.g.w - 4)), j = 2 + Math.floor(rnd() * (def.g.h - 4)); if (def.g.c[j * def.g.w + i] === 1) { const p = cellPos(def, [i, j]); return { x: p.x, z: p.z }; } }
  return null;
}
export function cavePartSpot(partName) { const M = CAVE.partMap || CV.parts; for (const k in M) if (M[k] === partName && CAVE.anchors[k]) return CAVE.anchors[k]; return null; }

// ── collision, camera, map ──────────────────────────────────────────────────────────────────────────────────
const cellAt = (def, x, z) => { const i = Math.floor((x - def.ox) / CV.cell), j = Math.floor((z - def.oz) / CV.cell); return i >= 0 && j >= 0 && i < def.g.w && j < def.g.h ? def.g.c[j * def.g.w + i] === 1 : false; };
const walk = (def, x, z, r) => (!def.door || def.door.broken || !def.prison || x + r <= def.prison.edgeX) && cellAt(def, x - r, z - r) && cellAt(def, x + r, z - r) && cellAt(def, x - r, z + r) && cellAt(def, x + r, z + r);
export function caveClamp(pos, px, pz) { // returns true when the move was (partly) blocked
  const def = CAVE.current; if (!def || walk(def, pos.x, pos.z, CV.radius)) return false;
  if (walk(def, pos.x, pz, CV.radius)) pos.z = pz; else if (walk(def, px, pos.z, CV.radius)) pos.x = px; else { pos.x = px; pos.z = pz; }
  return true;
}
export function caveCameraPull(px, pz, cx, cz) { // pull the camera towards the player until it is inside the cave
  const def = CAVE.current; if (!def) return [cx, cz];
  for (let t = 1; t > 0.1; t -= 0.07) { const x = px + (cx - px) * t, z = pz + (cz - pz) * t; if (walk(def, x, z, 0.28)) return [x, z]; }
  return [px, pz];
}
export const caveHeight = () => (CAVE.current ? CAVE.current.H : 99);
const cname = (k) => (CAVE.mapId === "ruins" && CV.namesRuins && CV.namesRuins[k]) || CV.names[k]; // (the Lost Civilization names its caves after its own map)
export const caveName = () => (CAVE.current ? cname(CAVE.current.key) : "");
export function drawCaveMap(ctx, px, pz, scale, cx, cy, plot) {
  const def = CAVE.current; if (!def) return;
  const s = CV.cell * scale; ctx.fillStyle = "rgba(214,200,160,0.22)";
  for (let j = 0; j < def.g.h; j++) for (let i = 0; i < def.g.w; i++) {
    if (!def.g.c[j * def.g.w + i]) continue;
    if (def.prison && def.door && !def.door.broken && i >= def.prison.x0) continue; // the Warden's cell stays off the map until the door breaks
    const dx = (def.ox + (i + 0.5) * CV.cell - px) * scale, dz = (def.oz + (j + 0.5) * CV.cell - pz) * scale;
    if (dx * dx + dz * dz > 74 * 74) continue; ctx.fillRect(cx + dx - s / 2, cy + dz - s / 2, s + 0.7, s + 0.7);
  }
  for (const e of TL.ammoBoxes) if (e.caveKey === def.key && e.isExit) plot("zone", e.pos.x, e.pos.z, 4.5, true, "Exit"); // the way out stays on the map
}

// ── going in and out ────────────────────────────────────────────────────────────────────────────────────────
function fadeTo(black, then) { if (!fadeEl) { then(); return; } fadeEl.style.opacity = black ? "1" : "0"; if (then) setTimeout(then, black ? CV.fadeMs + 40 : 0); }
function place(def, c, dir) { // put the player in a cave cell, facing along dir
  const p = cellPos(def, snapFloor(def, c)), pl = TL.player, G = TL.G;
  pl.position.set(p.x, 0, p.z); G.yaw = Math.atan2(dir[0], dir[1]); G.pitch = 0.1; if (G.vel) { G.vel.x = 0; G.vel.z = 0; } G.jumpY = 0; G.jumpVy = 0; G.dodgeUntil = 0;
}
export function enterCave(entranceKey) {
  const G = TL.G, id = CV.entrances[entranceKey], def = CAVE.list[id]; if (!def || CAVE.busy || !TL.player) return;
  if (!G.hasFlashlight && !(G.hasTorch && !G.torchStowed)) { TL.pushToast(CV.text.needLight, true); TL.playTone({ freq: 140, type: "square", duration: 0.18, gain: 0.12, slideTo: 100 }); return; }
  const en = TL.entrance(entranceKey); CAVE.busy = true;
  fadeTo(true, () => {
    CAVE.ret = { x: en ? en.x + en.outX * 3.6 : TL.player.position.x, z: en ? en.z + en.outZ * 3.6 : TL.player.position.z, yaw: en ? Math.atan2(en.outX, en.outZ) : G.yaw };
    CAVE.current = def; G.inCave = id; if (G.hasFlashlight) G.flashOn = true;
    place(def, [def.entrance.c[0] + 2, def.entrance.c[1]], def.entrance.dir); // a couple of cells in, clear of the arch and the walls
    TL.pushToast(cname(id), true); nextDrip = performance.now() + 1500; nextRumble = performance.now() + 9000;
    fadeTo(false); setTimeout(() => { CAVE.busy = false; }, CV.fadeMs);
  });
}
export function exitCave() {
  const G = TL.G; if (!CAVE.current || CAVE.busy) return; CAVE.busy = true;
  fadeTo(true, () => {
    const r = CAVE.ret || { x: 0, z: 0, yaw: 0 }; CAVE.current = null; G.inCave = null;
    TL.player.position.set(r.x, TL.islandHeight(r.x, r.z), r.z); G.yaw = r.yaw; G.pitch = 0.1; if (G.vel) { G.vel.x = 0; G.vel.z = 0; }
    fadeTo(false); setTimeout(() => { CAVE.busy = false; }, CV.fadeMs);
  });
}
function travel(toId, arrive) { // stairs between caves: arrive next to the matching stairs
  const def = CAVE.list[toId], G = TL.G; if (!def || CAVE.busy) return; CAVE.busy = true;
  fadeTo(true, () => {
    const st = def.marks.find((m) => m.t === "stairs" && m.label === arrive), c = st ? snapFloor(def, st.c) : def.entrance.c;
    CAVE.current = def; G.inCave = toId; place(def, [c[0] + (arrive === "down" ? -2 : 2), c[1]], [arrive === "down" ? -1 : 1, 0]);
    TL.pushToast(cname(toId), true); fadeTo(false); setTimeout(() => { CAVE.busy = false; }, CV.fadeMs);
  });
}

// the flashlight (key L), cave sounds; called every frame
export function toggleFlashlight() {
  const G = TL.G; if (!G.hasFlashlight) { TL.pushToast(CV.text.noFlash, true); return; }
  G.flashOn = !G.flashOn; TL.pushToast(G.flashOn ? CV.text.flashOn : CV.text.flashOff, true); TL.playTone({ freq: 900, type: "square", duration: 0.04, gain: 0.08 });
}
export function updateCaves(dt) {
  if (!TL || !spot) return;
  updateDoor(dt); updateDust(dt); updateForestWater(dt);
  if (CAVE.floaters.length) { const tt = performance.now() / 1000; for (const f of CAVE.floaters) { f.g.position.y = f.y0 + Math.sin(tt * 1.6 + f.ph) * 0.08; f.g.rotation.y += dt * 0.6; } } // the floating notes bob and turn
  if (CAVE.codeMarks.length) { // the code note glows once the player knows where the code is (Hidden / Sealed cave note read) and has not got that digit yet; only on levels where a digit lies in this cave
    const v = TL.G.view, items = (v && v.items) || [], known = codeFor(TL.G.map, TL.G.difficulty).mode === "three" && (items.includes("n-hidden-parts") || items.includes("n-sealed-parts")), tt = performance.now() / 1000;
    for (const m of CAVE.codeMarks) { const got = !!(v && v.noteDigits && v.noteDigits[m.id]); m.g.visible = known && !got; if (m.g.visible) m.halo.scale.setScalar(1 + Math.sin(tt * 3) * 0.18); }
  }
  const G = TL.G, pl = TL.player, on =!!(G.hasFlashlight && G.flashOn && pl && G.view && !G.view.gameOver);
  spot.intensity += ((on ? CV.flash.intensity : 0) - spot.intensity) * Math.min(1, dt * 12);
  if (pl && spot.intensity > 0.5) {
    const cp = Math.cos(G.pitch), dirx = Math.sin(G.yaw) * cp, diry = -Math.sin(G.pitch), dirz = Math.cos(G.yaw) * cp;
    spot.position.set(pl.position.x + dirx * 0.3, pl.position.y + 1.5, pl.position.z + dirz * 0.3);
    spotTarget.position.set(pl.position.x + dirx * 10, pl.position.y + 1.5 + diry * 10, pl.position.z + dirz * 10); spotTarget.updateMatrixWorld();
  }
  { // the nearest lanterns glow
    const lamps = CAVE.current ? CAVE.lamps[CAVE.current.key] || [] : [], px = pl ? pl.position.x : 0, pz = pl ? pl.position.z : 0;
    const near = lamps.map((v) => ({ v, d: Math.hypot(v.x - px, v.z - pz) })).filter((o) => o.d < CV.lamps.near).sort((a, b) => a.d - b.d);
    for (let i = 0; i < lampLights.length; i++) { const o = near[i], l = lampLights[i], target = o ? CV.lamps.intensity * (0.92 + Math.sin(performance.now() / 1000 * 9 + i * 2) * 0.08) : 0; if (o) l.position.copy(o.v); l.intensity += (target - l.intensity) * Math.min(1, dt * 6); }
  }
  if (!CAVE.current) return;
  const now = performance.now();
  if (now > nextDrip) { nextDrip = now + (CV.drip.minSecs + Math.random() * (CV.drip.maxSecs - CV.drip.minSecs)) * 1000; TL.playTone({ freq: 1300 + Math.random() * 700, type: "sine", duration: 0.07, gain: 0.07, slideTo: 800 }); }
  if (CAVE.current.key === "cave2" && now > nextRumble) {
    nextRumble = now + (CV.rumble.minSecs + Math.random() * (CV.rumble.maxSecs - CV.rumble.minSecs)) * 1000;
    TL.playTone({ freq: 62, type: "sawtooth", duration: 1.6, gain: 0.16, slideTo: 40 }); TL.playNoiseBurst({ duration: 0.9, filterType: "lowpass", freq: 200, q: 0.5, gain: 0.12 });
    if (!CAVE.rumbled) { CAVE.rumbled = true; TL.pushToast(CV.text.rumble, true); }
  }
}
