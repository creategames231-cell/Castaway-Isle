// ── The shape of the world: shared by the browser and the server ─────────────────────────────────────────────
// Pure maths only (no THREE, no DOM), so src/logic.js on the server can run exactly the same code as the client:
//   forestHeight / ruinsHeightAt   the natural ground height of each island (no levelled pads yet)
//   shuffleZoneSlots / zoneLayoutFor   which of the island's slots every named area stands on in a given game
// The SERVER decides the layout of a game (select_level) and sends it in the view; the client only builds what it is told.
import { BALANCE } from "../core/balance.js";
import { spotText, codeFor, singleCodeNote, sprayChargesFor, torchInHutFor } from "../core/difficulty.js";

const Z = BALANCE.zones;
const D2R = Math.PI / 180;

export const mkRand = (seed) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
// Where the huts, the spade and the torch are is decided by the run's seed (the server gives every run one), not by Math.random(): two players in the same run, or one player coming back with Continue, get the same island.
const worldRand = (salt) => mkRand((((TL && TL.G && TL.G.view && TL.G.view.seed) || 1) ^ salt) % 2147483647 || 1);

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

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
// PART 2 (client only, never called by the server): terrain, water and forest visuals. This used to be terrain.js
// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
// Terrain, water and forest visuals: ground shading, grass, dense Whispering Forest, ocean shader, shoreline limit, footsteps.
// Purely cosmetic. It never changes islandHeight(), the terrain heights, the seeded rnd() or any gameplay object,
// so every resource, monster, water spot and camp stays exactly where it was and stays grounded.
// client.js calls enhanceTerrain() once per buildWorld(), right after buildScatter().

const extras = []; // meshes from the previous build, removed on the next call
const atmoLight = { value: 1 }; // 0 at night .. 1 in full day, follows the sun intensity driven by the day/night code

// ── 1. Ground shader: world-space detail noise on the existing terrain material ──
// Adds colour variation (patchy grass, soil mottling) and a fine bump so slopes catch the light, fading out with distance.
const NOISE_GLSL = /* glsl */ `
varying vec3 vWPos;
uniform float uTime; uniform float uLight; uniform float uDapple;
float tvHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float tvNoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tvHash(i), tvHash(i + vec2(1.0, 0.0)), f.x), mix(tvHash(i + vec2(0.0, 1.0)), tvHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float tvDetail(vec2 p){ return tvNoise(p * 0.7) * 0.5 + tvNoise(p * 2.9) * 0.3 + tvNoise(p * 9.0) * 0.2; }
`;
// A real, seamless ground photo (Poly Haven, CC0, 512 px) laid over the procedural colour: it adds the grain of sand / leaf litter that the noise alone
// cannot. It multiplies the existing colour (so the paths, the biome tint and the day / night light all keep working) and fades to a soft
// large-scale pattern with distance, so it never shimmers. If the file is missing the ground simply stays as before.
// Three photos per island (all seamless, CC0, 512 px): the ground itself, steep rock (triplanar, on cliffs and terrace walls) and beach sand (the
// low strip by the water). Each is divided by its own average colour (linear), so it adds grain and structure without changing the brightness
// or the hue that the vertex colours already give. The waterline is also glossier (wet sand).
const GROUND_PHOTOS = {
  forest: { ground: ["/models/ground_forest.jpg", [0.288, 0.247, 0.116]], rock: ["/models/rock_forest.jpg", [0.170, 0.121, 0.050]], beach: ["/models/beach_forest.jpg", [0.227, 0.172, 0.108]], path: ["/models/path_forest.jpg", [0.296, 0.222, 0.150]] },
  ruins: { ground: ["/models/ground_sand.jpg", [0.351, 0.262, 0.223]], rock: ["/models/rock_ruins.jpg", [0.211, 0.091, 0.034]], beach: ["/models/beach_ruins.jpg", [0.289, 0.218, 0.130]], path: ["/models/path_ruins.jpg", [0.474, 0.260, 0.129]] },
};
const groundQ = { value: 1 }; // 0 on the Low quality setting: the rock and beach photos (the extra texture reads) are skipped there
function patchGround(material, ruins, THREE) {
  const photos = GROUND_PHOTOS[ruins ? "ruins" : "forest"], U = {};
  const load = (url, srgb, done) => { if (!THREE) return; new THREE.TextureLoader().load(url, (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true; done(t); }, undefined, () => { /* missing file: that detail simply stays off */ }); };
  for (const k of ["ground", "rock", "beach", "path"]) {
    const [url, m] = photos[k];
    U[k] = { tex: { value: null }, on: { value: 0 }, mean: { value: { x: m[0], y: m[1], z: m[2] } }, nrm: { value: null }, arm: { value: null }, det: { value: 0 } };
    load(url, true, (t) => { U[k].tex.value = t; U[k].on.value = 1; });
    if (k !== "beach") { // detail maps: used only when both arrived
      const need = () => { if (U[k].nrm.value && U[k].arm.value) U[k].det.value = 1; };
      load(url.replace(".jpg", "_n.jpg"), false, (t) => { U[k].nrm.value = t; need(); });
      load(url.replace(".jpg", "_arm.jpg"), false, (t) => { U[k].arm.value = t; need(); });
    }
  }
  const beachTop = { value: ruins ? 0.7 : 0.55 }; // height (m) up to which the shore strip is sand
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = atmoTime;
    shader.uniforms.uGround = U.ground.tex; shader.uniforms.uGroundOn = U.ground.on; shader.uniforms.uGroundMean = U.ground.mean;
    shader.uniforms.uRock = U.rock.tex; shader.uniforms.uRockOn = U.rock.on; shader.uniforms.uRockMean = U.rock.mean;
    shader.uniforms.uBeach = U.beach.tex; shader.uniforms.uBeachOn = U.beach.on; shader.uniforms.uBeachMean = U.beach.mean; shader.uniforms.uBeachTop = beachTop; shader.uniforms.uGroundQ = groundQ;
    shader.uniforms.uPath = U.path.tex; shader.uniforms.uPathOn = U.path.on; shader.uniforms.uPathMean = U.path.mean;
    shader.uniforms.uGroundN = U.ground.nrm; shader.uniforms.uGroundA = U.ground.arm; shader.uniforms.uGroundDetOn = U.ground.det;
    shader.uniforms.uRockN = U.rock.nrm; shader.uniforms.uRockA = U.rock.arm; shader.uniforms.uRockDetOn = U.rock.det;
    shader.uniforms.uPathN = U.path.nrm; shader.uniforms.uPathA = U.path.arm; shader.uniforms.uPathDetOn = U.path.det;
    shader.uniforms.uLight = atmoLight; shader.uniforms.uDapple = { value: ruins ? 0 : 1 };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos; attribute float aPath; varying float vPath;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vPath = aPath;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D uGround, uRock, uBeach, uPath; uniform float uGroundOn, uRockOn, uBeachOn, uBeachTop, uGroundQ, uPathOn; uniform vec3 uGroundMean, uRockMean, uBeachMean, uPathMean; varying float vPath;\nuniform sampler2D uGroundN, uGroundA, uRockN, uRockA, uPathN, uPathA; uniform float uGroundDetOn, uRockDetOn, uPathDetOn;\n" + NOISE_GLSL)
      .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
        float tvAO = 1.0, tvRough = -1.0, tvRockW = 0.0, tvPathW = 0.0; // set below, used by the roughness and normal stages
        {
          float dist = length(vViewPosition);
          float fade = 1.0 - smoothstep(35.0, 110.0, dist);
          float d = tvDetail(vWPos.xz);
          float patch_ = tvNoise(vWPos.xz * 0.16 + 7.0);
          float mott = (d - 0.5) * 0.36 * fade + (patch_ - 0.5) * 0.22;
          diffuseColor.rgb *= 1.0 + mott;
          { // real photos: ground grain, steep rock and beach sand (fine near, a soft large pattern far away)
            vec3 gm = vec3(1.0);
            if (uGroundOn > 0.5) {
              vec3 g1 = texture2D(uGround, vWPos.xz * 0.30).rgb / uGroundMean;
              vec3 g2 = texture2D(uGround, vWPos.xz * 0.043 + 0.37).rgb / uGroundMean;
              gm = mix(g1, vec3(dot(g2, vec3(0.3333))), smoothstep(28.0, 85.0, dist));
            }
            vec3 nW = normalize((vec4(vNormal, 0.0) * viewMatrix).xyz); // world-space surface normal
            float nearK = 1.0 - smoothstep(30.0, 90.0, dist);
            float rockW = smoothstep(0.035, 0.12, 1.0 - clamp(nW.y, 0.0, 1.0)) * uRockOn * uGroundQ * nearK; // from about a 17 degree slope: the same slopes the vertex colours already turn to rock
            float beachW = (1.0 - smoothstep(uBeachTop * 0.45, uBeachTop, vWPos.y)) * (1.0 - rockW) * uBeachOn * uGroundQ * nearK;
            if (rockW > 0.01) {
              vec3 an = pow(abs(nW), vec3(4.0)); an /= (an.x + an.y + an.z);
              vec3 r = (texture2D(uRock, vWPos.zy * 0.2).rgb * an.x + texture2D(uRock, vWPos.xz * 0.2).rgb * an.y + texture2D(uRock, vWPos.xy * 0.2).rgb * an.z) / uRockMean;
              gm = mix(gm, r, rockW);
            }
            if (beachW > 0.01) gm = mix(gm, texture2D(uBeach, vWPos.xz * 0.33).rgb / uBeachMean, beachW);
            float pathW = smoothstep(0.12, 0.65, vPath) * uPathOn * uGroundQ * (1.0 - rockW) * (1.0 - beachW); // the worn dirt tracks: real packed earth instead of the plain colour
            if (pathW > 0.01) {
              vec3 p1 = texture2D(uPath, vWPos.xz * 0.27).rgb / uPathMean;
              vec3 p2 = texture2D(uPath, vWPos.xz * 0.05 + 0.61).rgb / uPathMean;
              gm = mix(gm, mix(p1, vec3(dot(p2, vec3(0.3333))), smoothstep(30.0, 90.0, dist)), pathW);
            }
            tvRockW = rockW; tvPathW = pathW;
            if (uGroundQ > 0.5) { // ambient occlusion (R) and roughness (G) from the packed maps
              if (uGroundDetOn > 0.5) { vec3 a = texture2D(uGroundA, vWPos.xz * 0.30).rgb; tvAO = mix(1.0, a.r, 0.7 * nearK); tvRough = a.g; }
              if (rockW > 0.01 && uRockDetOn > 0.5) { vec3 a = texture2D(uRockA, vWPos.xz * 0.2).rgb; tvAO = mix(tvAO, a.r, rockW * 0.85); tvRough = tvRough < 0.0 ? a.g : mix(tvRough, a.g, rockW); }
              if (pathW > 0.01 && uPathDetOn > 0.5) { vec3 a = texture2D(uPathA, vWPos.xz * 0.27).rgb; tvAO = mix(tvAO, a.r, pathW * 0.7); tvRough = tvRough < 0.0 ? a.g : mix(tvRough, a.g, pathW); }
            }
            diffuseColor.rgb *= tvAO;
            float lum = dot(gm, vec3(0.3333)); gm = mix(vec3(lum), gm, 0.55); // keep the structure, not the photo's own colour cast
            diffuseColor.rgb *= mix(vec3(1.0), clamp(gm, 0.3, 1.9), 0.9);
          }
          // wet dark sand just above the waterline, and dappled sunlight falling through the canopy in the forest
          float dap = smoothstep(0.35, 0.7, tvNoise(vWPos.xz * 0.42 + vec2(uTime * 0.02, 0.0)));
          diffuseColor.rgb *= mix(1.0, 0.82 + 0.3 * dap, uDapple * uLight * (1.0 - smoothstep(60.0, 140.0, dist)));
          float wy = vWPos.y;
          diffuseColor.rgb *= mix(0.72, 1.0, smoothstep(-0.1, 0.5, wy));
          ${ruins ? "" : "diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.92, 1.1, 0.8), smoothstep(0.5, 0.8, patch_) * 0.5);"}
        }`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nif (tvRough >= 0.0) roughnessFactor = mix(roughnessFactor, clamp(tvRough, 0.25, 1.0), 0.85);\nroughnessFactor = mix(0.5, roughnessFactor, smoothstep(-0.1, 0.5, vWPos.y));") // wet sand at the waterline shines a little
      .replace("#include <normal_fragment_maps>", /* glsl */ `#include <normal_fragment_maps>
        {
          float fadeN = 1.0 - smoothstep(25.0, 80.0, length(vViewPosition));
          if (fadeN > 0.0) {
            vec2 q = vWPos.xz; float e = 0.12;
            float c0 = tvDetail(q);
            vec2 g = vec2(tvDetail(q + vec2(e, 0.0)) - c0, tvDetail(q + vec2(0.0, e)) - c0) / e;
            vec3 gw = vec3(-g.x, 0.0, -g.y) * 0.28 * fadeN;
            normal = normalize(normal + (viewMatrix * vec4(gw, 0.0)).xyz);
          }
        }
        {
          float kN = (1.0 - smoothstep(20.0, 65.0, length(vViewPosition))) * uGroundQ;
          if (kN > 0.0) {
            vec3 nWg = normalize((vec4(vNormal, 0.0) * viewMatrix).xyz), pert = vec3(0.0);
            if (uGroundDetOn > 0.5) { vec2 nm = texture2D(uGroundN, vWPos.xz * 0.30).xy * 2.0 - 1.0; pert += vec3(nm.x, 0.0, nm.y) * 0.55 * (1.0 - tvRockW); }
            if (tvRockW > 0.01 && uRockDetOn > 0.5) {
              vec3 an = pow(abs(nWg), vec3(4.0)); an /= (an.x + an.y + an.z);
              vec2 nx = texture2D(uRockN, vWPos.zy * 0.2).xy * 2.0 - 1.0, ny = texture2D(uRockN, vWPos.xz * 0.2).xy * 2.0 - 1.0, nz = texture2D(uRockN, vWPos.xy * 0.2).xy * 2.0 - 1.0;
              pert += (vec3(0.0, nx.y, nx.x) * an.x + vec3(ny.x, 0.0, ny.y) * an.y + vec3(nz.x, nz.y, 0.0) * an.z) * 0.8 * tvRockW;
            }
            if (tvPathW > 0.01 && uPathDetOn > 0.5) { vec2 nm = texture2D(uPathN, vWPos.xz * 0.27).xy * 2.0 - 1.0; pert += vec3(nm.x, 0.0, nm.y) * 0.6 * tvPathW; }
            normal = normalize(normal + (viewMatrix * vec4(pert * kN, 0.0)).xyz);
          }
        }`);
  };
  material.needsUpdate = true;
}

// ── 2. Grass clumps: a handful of tapered blades per instance, swaying in the wind ──
function makeClumpGeometry(THREE) {
  const pos = [], col = [], nor = [], idx = [];
  const blades = 7;
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI * 2 + (b % 2) * 0.4;
    const r = 0.03 + (b % 3) * 0.035;
    const ox = Math.cos(a) * r, oz = Math.sin(a) * r;
    const h = 0.34 + ((b * 37) % 10) / 10 * 0.3; // 0.34 .. 0.64
    const w = 0.028 + (b % 2) * 0.01;
    const lean = 0.1 + (b % 4) * 0.05;
    const dx = Math.cos(a + 1.57), dz = Math.sin(a + 1.57); // blade face direction (width axis)
    const lx = Math.cos(a) * lean, lz = Math.sin(a) * lean;
    const base = pos.length / 3;
    const ring = [[-1, 0, 0.0], [1, 0, 0.0], [-0.7, 0.5, 0.45], [0.7, 0.5, 0.45]];
    for (const [side, t, shade] of ring) {
      const hh = t * h, ww = w * (1 - t * 0.5) * side;
      pos.push(ox + dx * ww + lx * t * t, hh, oz + dz * ww + lz * t * t);
      const c = 0.45 + t * 1.1 + (b % 3) * 0.04; col.push(c, c, c);
      nor.push(0, 1, 0);
    }
    pos.push(ox + lx, h, oz + lz); col.push(1.35, 1.4, 1.2); nor.push(0, 1, 0);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}


// ── Atmosphere (built once): drifting clouds, sparkling water, floating pollen ──
let pollenMesh = null;
export function setOutdoorsVisible(on) { if (pollenMesh) pollenMesh.visible = on; } // underground there is no pollen floating about
let atmoDone = false;
const atmoTime = { value: 0 };
function enhanceAtmosphere(ctx) {
  if (atmoDone) return;
  const { THREE, scene, camera, ocean, sun } = ctx;
  if (!camera) return;
  atmoDone = true;
  if (sun && ctx.hemi) {
    lightRefs = { sun, hemi: ctx.hemi, sunBase: new THREE.Color(0xffe8c2), hemiBase: new THREE.Color(0xbfdcff), sunLow: new THREE.Color(0xff8040), hemiLow: new THREE.Color(0xffc9a0) };
    // golden hour: the sun and sky light warm up toward the horizon, then go back to the map's daytime colours
    globalTicks.push(() => {
      const L = lightRefs, top = curMap === "ruins" ? 27.5 : 50, t = sstep(0.05, 0.6, Math.max(0, L.sun.position.y / top));
      L.sun.color.copy(L.sunLow).lerp(L.sunBase, t); L.hemi.color.copy(L.hemiLow).lerp(L.hemiBase, t);
    });
  }
  addBirds(THREE, scene);
  if (sun && sun.shadow && sun.shadow.mapSize.x < 2048 && !sun.shadow.map) sun.shadow.mapSize.set(2048, 2048); // crisper shadows (applied before the first render)
  const light = atmoLight;
  const updateLight = () => { light.value = Math.min(1, Math.max(0.06, (sun ? sun.intensity : 1.2) / 1.1)); };

  // clouds: soft noise clouds on a dome just inside the sky dome
  const cloudMat = new THREE.ShaderMaterial({
    uniforms: { uTime: atmoTime, uLight: light },
    vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      varying vec3 vDir; uniform float uTime; uniform float uLight;
      float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += n(p) * a; p = p * 2.03 + 11.7; a *= 0.5; } return s; }
      void main(){
        float y = vDir.y; if (y < 0.03) discard;
        vec2 uv = vDir.xz / (y + 0.22) * 1.3 + vec2(uTime * 0.012, uTime * 0.005);
        float d = fbm(uv);
        float cov = smoothstep(0.5, 0.78, d);
        float shade = fbm(uv + vec2(0.35, 0.2));           // darker underside where the cloud is thick
        vec3 col = mix(vec3(1.0, 0.98, 0.94), vec3(0.62, 0.68, 0.78), clamp((d - shade) * 3.0 + 0.35, 0.0, 1.0) * 0.8);
        float a = cov * smoothstep(0.03, 0.3, y) * 0.9;
        gl_FragColor = vec4(col * (0.12 + 0.88 * uLight), a);
      }`,
    transparent: true, depthWrite: false, side: THREE.BackSide, fog: false,
  });
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), cloudMat);
  clouds.renderOrder = -9; clouds.frustumCulled = false; cloudsMesh = clouds;
  let lastT = performance.now() / 1000;
  clouds.onBeforeRender = (r, sc, cam) => {
    const now = performance.now() / 1000, dt = Math.min(0.1, now - lastT); lastT = now; atmoTime.value = now; updateLight(); clouds.position.copy(cam.position);
    for (const t of globalTicks) t(dt, cam);
    for (const t of forestTicks) t(dt, cam);
  };
  scene.add(clouds);

  // pollen / floating seeds drifting around the camera
  const N = 240, base = new Float32Array(N * 3), seedA = new Float32Array(N);
  for (let i = 0; i < N; i++) { base[i * 3] = Math.random() * 28; base[i * 3 + 1] = Math.random() * 28; base[i * 3 + 2] = Math.random() * 28; seedA[i] = Math.random() * 6.28; }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute("position", new THREE.BufferAttribute(base, 3)); pg.setAttribute("aSeed", new THREE.BufferAttribute(seedA, 1));
  const camU = { value: new THREE.Vector3() };
  const pollen = new THREE.Points(pg, new THREE.ShaderMaterial({
    uniforms: { uTime: atmoTime, uCam: camU, uLight: light },
    vertexShader: /* glsl */ `
      attribute float aSeed; uniform float uTime; uniform vec3 uCam; varying float vA;
      void main(){
        vec3 p = position + vec3(uTime * 0.25, uTime * 0.08, uTime * 0.18) + vec3(sin(uTime * 0.6 + aSeed) * 1.5, sin(uTime * 0.9 + aSeed * 2.0) * 0.8, cos(uTime * 0.5 + aSeed) * 1.5);
        p = mod(p - uCam, 28.0) - 14.0;
        vec4 mv = viewMatrix * vec4(p + uCam, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(60.0 / -mv.z, 1.5, 6.0);
        vA = (1.0 - smoothstep(6.0, 14.0, length(p))) * 0.8;
      }`,
    fragmentShader: "varying float vA; uniform float uLight; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(1.0, 0.96, 0.8, vA * smoothstep(0.5, 0.1, d) * uLight); }",
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  pollen.frustumCulled = false; pollen.renderOrder = 3; pollenMesh = pollen;
  pollen.onBeforeRender = (r, sc, cam) => { camU.value.copy(cam.position); };
  scene.add(pollen);
}


// ── Shoreline: soft push-back so the player can wade in but never walk out over open water ──
// Called every frame from the movement code. No hard wall: the deeper you wade, the more outward speed is cancelled
// and the more you are nudged back toward land.
export function shoreLimit(pos, vel, islandHeight, dt) {
  const h = islandHeight(pos.x, pos.z);
  if (h > -0.5) return;
  const k = Math.min(1, (-0.5 - h) / 0.55);
  let gx = islandHeight(pos.x + 0.5, pos.z) - islandHeight(pos.x - 0.5, pos.z);
  let gz = islandHeight(pos.x, pos.z + 0.5) - islandHeight(pos.x, pos.z - 0.5);
  const gl = Math.hypot(gx, gz);
  if (gl < 1e-4) return;
  gx /= gl; gz /= gl; // uphill = toward land
  const out = -(vel.x * gx + vel.z * gz);
  if (out > 0) { vel.x += gx * out * k * 0.9; vel.z += gz * out * k * 0.9; }
  pos.x += gx * k * k * 3.0 * dt; pos.z += gz * k * k * 3.0 * dt;
}

// ── Water: depth-based colour, fresnel, animated ripples, shore foam and sun glint (one material, both islands) ──
const WATER_Y = -0.35, WH_RES = 512, WH_SPAN = 150 * Math.max(...Object.values(BALANCE.map.scales)), // the water height map covers the biggest island; the shader bakes this number in once
   WH_LO = -1.8, WH_HI = 0.8;
let waterTex = null, waterMat = null;
function updateWaterHeights(THREE, islandHeight) {
  const data = new Uint8Array(WH_RES * WH_RES * 4);
  for (let j = 0; j < WH_RES; j++) for (let i = 0; i < WH_RES; i++) {
    const x = (i / (WH_RES - 1) - 0.5) * WH_SPAN, z = (j / (WH_RES - 1) - 0.5) * WH_SPAN;
    const v = Math.round(Math.min(1, Math.max(0, (islandHeight(x, z) - WH_LO) / (WH_HI - WH_LO))) * 255);
    const o = (j * WH_RES + i) * 4; data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
  }
  if (!waterTex) {
    waterTex = new THREE.DataTexture(data, WH_RES, WH_RES, THREE.RGBAFormat);
    waterTex.magFilter = waterTex.minFilter = THREE.LinearFilter;
    waterTex.wrapS = waterTex.wrapT = THREE.ClampToEdgeWrapping;
  } else waterTex.image.data.set(data);
  waterTex.needsUpdate = true;
}
function setupWater(ctx) {
  const { THREE, scene, ocean, sun, islandHeight } = ctx;
  if (!ocean) return;
  updateWaterHeights(THREE, islandHeight);
  if (waterMat) return;
  const U = {
    uTime: atmoTime, uLight: atmoLight, uH: { value: waterTex },
    uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) }, uFogColor: { value: new THREE.Color(0x9fd1ff) }, uFogDensity: { value: 0.01 },
    uShallow: { value: new THREE.Color(0x48d8c6) }, uDeep: { value: new THREE.Color(0x072a55) }, uSky: { value: new THREE.Color(0x8fc6ff) },
  };
  waterMat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false,
    vertexShader: "varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
    fragmentShader: /* glsl */ `
      varying vec3 vW; uniform float uTime, uLight, uFogDensity; uniform sampler2D uH;
      uniform vec3 uSunDir, uFogColor, uShallow, uDeep, uSky;
      float hs(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hs(i), hs(i + vec2(1.0, 0.0)), f.x), mix(hs(i + vec2(0.0, 1.0)), hs(i + vec2(1.0, 1.0)), f.x), f.y); }
      vec2 waveGrad(vec2 p, float t){
        float dx = cos(p.x * 0.9 + t * 1.3 + sin(p.y * 0.5)) * 0.9 + cos((p.x + p.y) * 2.1 - t * 1.9) * 0.45 + cos(p.x * 4.3 + t * 2.7) * 0.2;
        float dz = cos(p.y * 1.1 + t * 1.1 + sin(p.x * 0.4)) * 0.9 + cos((p.x - p.y) * 1.9 + t * 1.6) * 0.45 + cos(p.y * 3.9 - t * 2.3) * 0.2;
        return vec2(dx, dz);
      }
      void main(){
        vec2 uv = (vW.xz + ${(WH_SPAN / 2).toFixed(1)}) / ${WH_SPAN.toFixed(1)};
        float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
        float hh = mix(-1.8, 0.8, texture2D(uH, clamp(uv, 0.0, 1.0)).r);
        float depth = mix(1.6, max(${WATER_Y.toFixed(2)} - hh, 0.0), inside);   // outside the island map = open sea
        float dN = clamp(depth / 1.3, 0.0, 1.0);
        vec3 V = normalize(cameraPosition - vW);
        float dist = length(cameraPosition - vW);
        vec2 g = waveGrad(vW.xz, uTime);
        float fadeW = 1.0 - smoothstep(80.0, 300.0, dist);
        vec3 N = normalize(vec3(-g.x * 0.05 * fadeW, 1.0, -g.y * 0.05 * fadeW));
        float fres = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
        vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 0.85, dN));
        vec3 col = mix(body, uSky, fres * 0.85);
        vec3 L = normalize(uSunDir); vec3 Hh = normalize(L + V);
        float nh = max(dot(N, Hh), 0.0);
        col += vec3(1.0, 0.93, 0.75) * (pow(nh, 220.0) * 2.2 + pow(nh, 24.0) * 0.12) * smoothstep(0.0, 0.2, L.y);
        float n1 = ns(vW.xz * 2.0 + uTime * 0.15), n2 = ns(vW.xz * 6.0 - uTime * 0.3);
        float surge = 0.5 + 0.5 * sin(uTime * 0.9 + n1 * 5.0);
        float edge = depth + (n1 - 0.5) * 0.12;
        float foam = (1.0 - smoothstep(0.0, 0.20 + surge * 0.14, edge)) * (0.65 + 0.35 * n2);
        float line = smoothstep(0.05, 0.0, abs(edge - (0.16 + surge * 0.16))) * 0.5 * (1.0 - smoothstep(0.3, 0.5, edge));
        foam = clamp((foam + line) * inside, 0.0, 1.0);
        col = mix(col, vec3(0.95, 0.98, 1.0), foam);
        col *= 0.16 + 0.84 * uLight;
        float alpha = mix(0.35, 0.96, smoothstep(0.0, 0.5, dN));
        alpha = max(alpha, foam * 0.9);
        alpha = mix(alpha, 1.0, smoothstep(40.0, 200.0, dist) * 0.6);
        float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor, fogF);
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  ocean.material.dispose();
  ocean.material = waterMat;
  const sd = new THREE.Vector3();
  ocean.onBeforeRender = () => {
    if (sun) U.uSunDir.value.copy(sd.copy(sun.position).sub(sun.target.position).normalize());
    if (scene.fog) { U.uFogColor.value.copy(scene.fog.color); U.uFogDensity.value = scene.fog.density; }
    if (scene.background && scene.background.isColor) U.uSky.value.copy(scene.background);
  };
}

// ── Whispering Forest ──────────────────────────────────────────────────────
const forestTicks = [];   // per-frame callbacks, run from the cloud dome's render hook
const forestSpots = [];   // where the scenery trees stand (used by the watching eyes)

// groves and clearings: the spawn point stays open
function groveAt(ctx, x, z) {
  const d = Math.hypot(x - 10, z - 18);
  return ctx.smooth01(0.40, 0.58, ctx.fbm(x * 0.05 + 100, z * 0.05 - 50)) * ctx.smooth01(14, 32, d);
}
const _hv = (x, y, z) => { const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); };
function bakeColors(THREE, geo, fn) {
  const p = geo.attributes.position, n = geo.attributes.normal, c = new THREE.Color(), out = [];
  for (let i = 0; i < p.count; i++) { fn(c, p.getX(i), p.getY(i), p.getZ(i), n ? n.getY(i) : 0); out.push(c.r, c.g, c.b); }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(out, 3));
  return geo;
}
function mergeGeos(THREE, geos) {
  const parts = geos.map((g) => g.index ? g.toNonIndexed() : g);
  let tot = 0; for (const g of parts) tot += g.attributes.position.count;
  const P = new Float32Array(tot * 3), N = new Float32Array(tot * 3), C = new Float32Array(tot * 3), BK = new Float32Array(tot); let off = 0;
  for (const g of parts) {
    P.set(g.attributes.position.array, off * 3); N.set(g.attributes.normal.array, off * 3); C.set(g.attributes.color.array, off * 3);
    if (g.attributes.aBark) BK.set(g.attributes.aBark.array, off);
    off += g.attributes.position.count;
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute("position", new THREE.BufferAttribute(P, 3)); m.setAttribute("normal", new THREE.BufferAttribute(N, 3)); m.setAttribute("color", new THREE.BufferAttribute(C, 3));
  m.setAttribute("aBark", new THREE.BufferAttribute(BK, 1)); // 1 = trunk / roots (gets the bark photo), 0 = everything else
  return m;
}
// soft, slightly lumpy canopy blob (smooth shading, not faceted)
function canopyBlob(THREE, rx, ry, x, y, z, base, seg = 8) {
  const g = new THREE.SphereGeometry(1, seg, Math.max(5, seg - 2));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const k = 1 + (_hv(p.getX(i) * 3.1, p.getY(i) * 3.7, p.getZ(i) * 2.9 + x) - 0.5) * 0.3; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); }
  g.computeVertexNormals();
  g.scale(rx, ry, rx); g.translate(x, y, z);
  const top = y + ry, bot = y - ry;
  return bakeColors(THREE, g, (c, px, py) => { const t = (py - bot) / (top - bot); c.copy(base).multiplyScalar(0.45 + t * 0.75); });
}
function tagBark(THREE, g) { g.setAttribute("aBark", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(1), 1)); return g; }
function barkCylinder(THREE, rt, rb, h, seg, y, color) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1); g.translate(0, y, 0);
  return tagBark(THREE, bakeColors(THREE, g, (c, px, py) => c.copy(color).multiplyScalar(0.7 + Math.min(1, py / 3) * 0.35)));
}
// Leaf cards for the broadleaf tree: a few hundred alpha-cut quads set round the canopy blobs, each showing leaves from a real photo atlas
// (Poly Haven island_tree_02, CC0, models/leaves_broad.webp). The blobs stay as the dark mass inside, so the crown reads full but ragged.
function buildLeafCards(THREE) {
  const blobs = [[1.5, 1.1, 0, 3.6, 0], [1.15, 0.9, 0.9, 3.1, 0.3], [1.1, 0.85, -0.8, 3.2, -0.4], [1.0, 0.8, 0.1, 3.0, -0.95], [0.9, 0.75, 0.2, 4.3, 0.2]]; // rx, ry, x, y, z: the same as buildTreeGeos
  const RECTS = [[0.0, 0.5, 0.5, 1.0], [0.5, 0.5, 1.0, 1.0], [0.0, 0.0, 0.5, 0.5], [0.4, 0.0, 0.9, 0.5]]; // sub-rectangles of the atlas (u0, v0, u1, v1)
  const pos = [], nor = [], col = [], uv = [], idx = [];
  let seed = 11; const R = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (const [rx, ry, bx, by, bz] of blobs) {
    const N = 58;
    for (let i = 0; i < N; i++) {
      const ny = 1 - ((i + 0.5) / N) * 1.9 - 0.04, rr = Math.sqrt(Math.max(0, 1 - ny * ny)), th = i * 2.399963, nx = Math.cos(th) * rr, nz = Math.sin(th) * rr;
      const px = bx + nx * rx * 1.0, py = by + ny * ry * 1.0, pz = bz + nz * rx * 1.0;
      let ux = ny * 0 - nz * 1, uy = 0, uz = nx * 1 - ny * 0; // up x n
      if (Math.abs(ny) > 0.95) { ux = 1; uy = 0; uz = 0; }
      let ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
      const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux; // n x u
      const a = R() * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const Ux = ux * ca + vx * sa, Uy = uy * ca + vy * sa, Uz = uz * ca + vz * sa, Vx = -ux * sa + vx * ca, Vy = -uy * sa + vy * ca, Vz = -uz * sa + vz * ca;
      const w = (0.8 + R() * 0.55) * (0.75 + rx * 0.3) * 0.5;
      const rect = RECTS[i % RECTS.length], shade = (0.55 + (ny * 0.5 + 0.5) * 0.6) * (0.85 + R() * 0.25), base = pos.length / 3;
      for (const [cu, cv, uu, vv] of [[-1, -1, rect[0], rect[1]], [1, -1, rect[2], rect[1]], [1, 1, rect[2], rect[3]], [-1, 1, rect[0], rect[3]]]) {
        pos.push(px + (Ux * cu + Vx * cv) * w, py + (Uy * cu + Vy * cv) * w - 0.04 * Math.abs(cu), pz + (Uz * cu + Vz * cv) * w);
        nor.push(nx, ny, nz); col.push(shade * 0.95, shade, shade * 0.82); uv.push(uu, vv);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}
// Pine boughs: one drawn needle-branch spray (canvas, made once) set as drooping cards round each tier of the conifer, over the dark cone that
// stays as the mass inside. Needles are not photographed anywhere in the free libraries as flat cards, so this one is drawn.
function pineBoughTexture(THREE) {
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 128;
  const g = cv.getContext("2d"); let seed = 5; const R = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  g.clearRect(0, 0, 256, 128); g.lineCap = "round";
  g.strokeStyle = "#3a2a1a"; g.lineWidth = 3; g.beginPath(); g.moveTo(4, 64); g.lineTo(252, 64); g.stroke();
  const pal = ["#1d4a33", "#255a3d", "#16382a", "#2f6a46", "#1b4431"];
  for (let i = 0; i < 150; i++) {
    const t = i / 150, x = 8 + t * 232, len = (1 - 0.55 * t) * 54 + R() * 10, side = i % 2 ? 1 : -1, ang = (0.55 + R() * 0.45) * side; // radians off the stem, pointing to the tip
    g.strokeStyle = pal[Math.floor(R() * pal.length)]; g.lineWidth = 2.6;
    g.beginPath(); g.moveTo(x, 64); g.lineTo(x + Math.cos(ang) * len * 0.85, 64 + Math.sin(ang) * len); g.stroke();
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}
function buildPineCards(THREE) {
  const pos = [], nor = [], col = [], uv = [], idx = [];
  let seed = 23; const R = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (let tier = 0; tier < 4; tier++) { // the same tiers as the cones in buildTreeGeos
    const r = 1.65 - tier * 0.36, h = 2.0, yMid = 1.9 + tier * 1.05, yBase = yMid - h / 2, N = 20 - tier * 2;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2 + tier * 0.9 + (R() - 0.5) * 0.35, ca = Math.cos(a), sa = Math.sin(a);
      const L = r * (1.1 + R() * 0.3) + 0.3, W = 0.85 + r * 0.45, yAt = yBase + h * (0.15 + R() * 0.45);
      const px = ca * r * 0.18, pz = sa * r * 0.18, tx = -sa, tz = ca, dy = -0.42; // droops outward and down
      const dl = Math.hypot(1, dy), dx2 = ca / dl, dy2 = dy / dl, dz2 = sa / dl;
      const shade = 0.6 + (tier / 3) * 0.1 + R() * 0.3, base = pos.length / 3;
      for (const [u, v, sx, sy] of [[0, 0, -1, 0], [1, 0, -1, 1], [1, 1, 1, 1], [0, 1, 1, 0]]) { // u along the bough, v across
        const along = u * L, across = (v - 0.5) * W;
        pos.push(px + dx2 * along + tx * across, yAt + dy2 * along, pz + dz2 * along + tz * across);
        nor.push(ca * 0.5, 0.75, sa * 0.5); col.push(shade * 0.9, shade, shade * 0.85); uv.push(u, v);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}
// The tree material: vertex colours + a gentle sway + the bark photo on the trunk and roots (cylindrical mapping, so it wraps without a seam).
function makeTreeMat(THREE, barkUrl, mean) {
  const bark = { value: null }, on = { value: 0 };
  new THREE.TextureLoader().load(barkUrl, (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true; bark.value = t; on.value = 1; }, undefined, () => { /* no file: plain colours */ });
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = atmoTime; shader.uniforms.uBark = bark; shader.uniforms.uBarkOn = on; shader.uniforms.uBarkMean = { value: { x: mean[0], y: mean[1], z: mean[2] } };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime; attribute float aBark; varying float vBark; varying vec3 vOP, vON;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vBark = aBark; vOP = position; vON = normal;
        { float sw = smoothstep(1.8, 5.0, transformed.y); vec3 wp = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
          transformed.x += sin(uTime * 0.9 + wp.x * 0.21 + wp.z * 0.13) * 0.06 * sw; transformed.z += cos(uTime * 0.7 + wp.z * 0.19) * 0.045 * sw; }`);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D uBark; uniform float uBarkOn; uniform vec3 uBarkMean; varying float vBark; varying vec3 vOP, vON;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        if (vBark > 0.5 && uBarkOn > 0.5) { // bark: wraps once round the trunk, about 1.4 m tall per repeat
          vec3 an = pow(abs(normalize(vON)), vec3(3.0)); an /= (an.x + an.y + an.z + 1e-4);
          vec3 bk = texture2D(uBark, vec2(atan(vOP.z, vOP.x) * 0.15915, vOP.y * 0.7)).rgb * (an.x + an.z) + texture2D(uBark, vOP.xz * 1.1).rgb * an.y;
          diffuseColor.rgb *= clamp(bk / uBarkMean, 0.3, 2.0);
        }`);
  };
  return mat;
}
function buildTreeGeos(THREE) {
  const bark = new THREE.Color(0x4a3826);
  // broadleaf: trunk, flared roots, soft canopy of lumpy blobs
  const leaf = new THREE.Color(0x2c6e46);
  const roots = [];
  for (let i = 0; i < 4; i++) {
    const r = new THREE.CylinderGeometry(0.025, 0.11, 0.9, 5); r.translate(0, 0.45, 0); r.rotateZ(-1.82); r.rotateY((i / 4) * Math.PI * 2 + 0.5); r.translate(0, 0.28, 0);
    roots.push(bakeColors(THREE, r, (c) => c.copy(bark).multiplyScalar(0.8)));
  }
  const broad = mergeGeos(THREE, [
    barkCylinder(THREE, 0.11, 0.2, 2.8, 7, 1.4, bark), ...roots,
    canopyBlob(THREE, 1.5, 1.1, 0, 3.6, 0, leaf), canopyBlob(THREE, 1.15, 0.9, 0.9, 3.1, 0.3, leaf), canopyBlob(THREE, 1.1, 0.85, -0.8, 3.2, -0.4, leaf),
    canopyBlob(THREE, 1.0, 0.8, 0.1, 3.0, -0.95, leaf), canopyBlob(THREE, 0.9, 0.75, 0.2, 4.3, 0.2, leaf),
  ]);
  // conifer: dark teal tiers
  const pine = new THREE.Color(0x1d5240);
  const tiers = [barkCylinder(THREE, 0.1, 0.17, 3.6, 6, 1.8, bark)];
  for (let i = 0; i < 4; i++) {
    const r = 1.65 - i * 0.36, h = 2.0, y = 1.9 + i * 1.05;
    const g = new THREE.ConeGeometry(r * 0.6, h, 10, 1); g.translate(0, y, 0); // the cone is only the dark mass inside the boughs (buildPineCards)
    tiers.push(bakeColors(THREE, g, (c, px, py) => c.copy(pine).multiplyScalar(0.5 + ((py - (y - h / 2)) / h) * 0.7)));
  }
  return { broad, pine: mergeGeos(THREE, tiers) };
}

// darker, teal-green ground with mossy patches, leaf litter under the groves and mud on the paths and low ground
function gradeForestGround(ctx) {
  const { THREE, island, islandHeight, pathFactor, fbm, smooth01 } = ctx;
  if (!island) return;
  const col = island.geometry.attributes.color, pos = island.geometry.attributes.position;
  const c = new THREE.Color(), moss = new THREE.Color(0x2f5a3a), litter = new THREE.Color(0x5c3f22), mud = new THREE.Color(0x33271a), teal = new THREE.Color(0x1f4a44), rockC = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = pos.getY(i);
    c.fromBufferAttribute(col, i);
    if (h < 0.35) { c.multiplyScalar(0.68); c.lerp(new THREE.Color(0x9a8660), 0.25); col.setXYZ(i, c.r, c.g, c.b); continue; } // beach stays sandy, but not glaring white
    const gv = groveAt(ctx, x, z);
    c.multiplyScalar(0.9); c.lerp(teal, 0.18);
    c.lerp(moss, smooth01(0.5, 0.75, fbm(x * 0.22 + 9, z * 0.22 - 3)) * 0.55);
    c.lerp(litter, smooth01(0.45, 0.7, fbm(x * 0.5 - 40, z * 0.5 + 12)) * (0.25 + gv * 0.5));
    c.lerp(mud, Math.min(1, smooth01(1.2, 0.5, h) * 0.5 + pathFactor(x, z) * 0.5));
    const slope = Math.hypot(islandHeight(x + 0.8, z) - h, islandHeight(x, z + 0.8) - h); // steep faces (the cliffs) are bare rock
    if (slope > 0.6) c.lerp(rockC.set(0x7b7c78).multiplyScalar(0.85 + fbm(x * 0.5, z * 0.5) * 0.3), smooth01(0.6, 1.7, slope) * 0.92);
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

function buildForest(ctx, H) {
  const { THREE, scene, camera, islandHeight, pathFactor, fbm, smooth01, sun } = ctx;
  const { rnd, nearObject, m4, q, e, p, s, c, extras, contact } = H;
  forestTicks.length = 0; forestSpots.length = 0;
  const slopeAt = (x, z, h) => Math.hypot(islandHeight(x + 1, z) - h, islandHeight(x, z + 1) - h);
  const add = (m) => { scene.add(m); extras.push(m); return m; };

  // soften the sharp low-poly food bushes into rounded foliage
  for (const n of ctx.nodes || []) {
    if (n.type !== "food" || !n.mesh) continue;
    const b = n.mesh.children[0];
    if (b && b.geometry && b.geometry.type === "IcosahedronGeometry") {
      b.geometry = new THREE.SphereGeometry(0.5, 12, 9); b.material = b.material.clone(); b.material.color.setHex(0x2f6a3a); b.material.flatShading = false; b.material.needsUpdate = true;
    }
    if (n.mesh.children[1]) n.mesh.children[1].position.y = 1.05; // keep the apple / banana etc. sitting visibly on top of the bush
  }

  // ── dense instanced forest: groves and clearings, ~3x the old tree count ──
  const geos = buildTreeGeos(THREE);
  const treeMat = makeTreeMat(THREE, "/models/bark_broad.jpg", [0.126, 0.104, 0.063]), pineMat = makeTreeMat(THREE, "/models/bark_pine.jpg", [0.138, 0.089, 0.054]);
  const BROAD = Math.round(28 * BALANCE.map.scale), PINE = Math.round(30 * BALANCE.map.scale); // trees are the heavy instances: they grow with width, not area
  const broad = new THREE.InstancedMesh(geos.broad, treeMat, BROAD), pine = new THREE.InstancedMesh(geos.pine, pineMat, PINE);
  for (const m of [broad, pine]) { m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; }
  let nb = 0, np = 0;
  const taken = new Set();
  for (let tries = 0; (nb < BROAD || np < PINE) && tries < 60000; tries++) {
    const a = rnd() * Math.PI * 2, r = 5 + Math.sqrt(rnd()) * 62 * BALANCE.map.scale;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
    if (h < 0.9 || pathFactor(x, z) > 0.2) continue;
    if (rnd() > groveAt(ctx, x, z) * 0.95 + 0.015) continue;
    if (slopeAt(x, z, h) > 0.7 || nearObject(x, z, 3.2)) continue;
    const key = Math.floor(x / 1.7) + "," + Math.floor(z / 1.7); if (taken.has(key)) continue; taken.add(key);
    const isPine = rnd() < 0.37 ? np < PINE : nb >= BROAD;
    if (isPine ? np >= PINE : nb >= BROAD) continue;
    const sc = isPine ? 0.6 + rnd() * 0.4 : 0.55 + rnd() * 0.4;
    p.set(x, h - 0.08, z); e.set((rnd() - 0.5) * 0.06, rnd() * 6.28, (rnd() - 0.5) * 0.06); q.setFromEuler(e);
    s.set(sc * (0.9 + rnd() * 0.2), sc * (0.9 + rnd() * 0.25), sc * (0.9 + rnd() * 0.2));
    m4.compose(p, q, s); c.setRGB(0.82 + rnd() * 0.4, 0.88 + rnd() * 0.28, 0.8 + rnd() * 0.3);
    const m = isPine ? pine : broad, i = isPine ? np++ : nb++;
    m.setMatrixAt(i, m4); m.setColorAt(i, c);
    forestSpots.push({ x, z, y: h }); contact.push([x, h, z, 1.5 * sc, 1.5 * sc, 0, 0.5]);
  }
  for (const [m, n] of [[broad, nb], [pine, np]]) { m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; add(m); regQ(m, n, 0.6); }
  if (typeof location !== "undefined" && /[?&]debug=1/.test(location.search)) window.__forestSpots = forestSpots; // ?debug=1 only: where the trees stand (test tooling)
  { // real leaves on the broadleaf crowns (hidden until the photo has loaded, and on Low quality)
    const cardMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5, roughness: 0.85 });
    cardMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = atmoTime;
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          { float sw = smoothstep(1.8, 5.0, transformed.y); vec3 wp = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
            transformed.x += sin(uTime * 0.9 + wp.x * 0.21 + wp.z * 0.13 + position.y) * 0.07 * sw; transformed.z += cos(uTime * 0.7 + wp.z * 0.19 + position.x) * 0.055 * sw; }`);
    };
    const cards = new THREE.InstancedMesh(buildLeafCards(THREE), cardMat, BROAD);
    cards.instanceMatrix = broad.instanceMatrix; if (broad.instanceColor) cards.instanceColor = broad.instanceColor; // the very same buffers as the trunks
    cards.frustumCulled = false; cards.castShadow = false; cards.receiveShadow = false; cards.count = nb; cards.visible = false;
    treeCards = cards; add(cards); regQ(cards, nb, 0.6);
    if (typeof document !== "undefined") { // pine boughs over the cone tiers
      const boughMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.45, roughness: 0.9, map: pineBoughTexture(THREE) });
      boughMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = atmoTime;
        shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;")
          .replace("#include <begin_vertex>", `#include <begin_vertex>
            { float sw = smoothstep(1.8, 6.0, transformed.y); vec3 wp = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
              transformed.x += sin(uTime * 0.8 + wp.x * 0.21 + wp.z * 0.13 + position.y * 0.5) * 0.05 * sw; transformed.z += cos(uTime * 0.6 + wp.z * 0.19) * 0.04 * sw; }`);
      };
      const boughs = new THREE.InstancedMesh(buildPineCards(THREE), boughMat, PINE);
      boughs.instanceMatrix = pine.instanceMatrix; if (pine.instanceColor) boughs.instanceColor = pine.instanceColor;
      boughs.frustumCulled = false; boughs.castShadow = false; boughs.receiveShadow = false; boughs.count = np; boughs.visible = qLevelName !== "low";
      pineBoughs = boughs; add(boughs); regQ(boughs, np, 0.6);
    }
    new THREE.TextureLoader().load("/models/leaves_broad.webp", (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; cardMat.map = t; cardMat.needsUpdate = true; cards.visible = qLevelName !== "low"; }, undefined, () => { /* no file: the blob crowns stay as they were */ });
  }

  // ── undergrowth: ferns, mushrooms, fallen logs ──

  const MUSH = Math.round(260 * BALANCE.map.scale);
  const stems = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.02, 0.028, 0.1, 6).translate(0, 0.05, 0), new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.8 }), MUSH);
  const caps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.065, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.095, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }), MUSH);
  stems.frustumCulled = caps.frustumCulled = false;
  const capCols = [0xb83a2a, 0xb83a2a, 0x8a5a34, 0xd9a441, 0xe9e2d0, 0x7c4a8c];
  let nm = 0;
  for (let tries = 0; nm < MUSH && tries < 20000; tries++) {
    const a = rnd() * Math.PI * 2, r = 3 + Math.sqrt(rnd()) * 63 * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
    if (h < 0.8 || pathFactor(x, z) > 0.2 || groveAt(ctx, x, z) < 0.45 || nearObject(x, z, 1.0)) continue;
    const k = 3 + Math.floor(rnd() * 3), capHex = capCols[Math.floor(rnd() * capCols.length)];
    for (let j = 0; j < k && nm < MUSH; j++) {
      const mx = x + (rnd() - 0.5) * 0.6, mz = z + (rnd() - 0.5) * 0.6, sc = 0.9 + rnd() * 1.4;
      p.set(mx, islandHeight(mx, mz) - 0.01, mz); e.set((rnd() - 0.5) * 0.3, rnd() * 6.28, (rnd() - 0.5) * 0.3); q.setFromEuler(e); s.set(sc, sc * (0.8 + rnd() * 0.5), sc);
      m4.compose(p, q, s); stems.setMatrixAt(nm, m4); caps.setMatrixAt(nm, m4); caps.setColorAt(nm, c.setHex(capHex).multiplyScalar(0.85 + rnd() * 0.3)); nm++;
    }
  }
  for (const m of [stems, caps]) { m.count = nm; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; add(m); regQ(m, nm, 0.3); }

  // fallen logs: the first GATHER_LOGS are real wood nodes ("Gather Wood" works on them), the rest are scenery
  const LOGS = 56, GATHER_LOGS = LOGS; // every fallen log is a real wood node
  const logGeo = new THREE.CylinderGeometry(0.22, 0.25, 1, 8, 1);
  bakeColors(THREE, logGeo, (cc, px, py, pz, ny) => { if (Math.abs(ny) > 0.9) cc.setHex(0x9a7a52); else cc.setHex(0x4a3826).multiplyScalar(0.8 + _hv(px * 9, py * 4, pz * 9) * 0.4); });
  logGeo.rotateZ(Math.PI / 2); // lie along X
  const logMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const logs = new THREE.InstancedMesh(logGeo, logMat, LOGS);
  logs.frustumCulled = false; logs.castShadow = true; logs.receiveShadow = true;
  let nl = 0, ng = 0;
  for (let tries = 0; nl + ng < LOGS && tries < 8000; tries++) {
    const a = rnd() * Math.PI * 2, r = 6 + Math.sqrt(rnd()) * 58, x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
    if (h < 0.9 || pathFactor(x, z) > 0.15 || groveAt(ctx, x, z) < 0.35 || nearObject(x, z, 3.0) || slopeAt(x, z, h) > 0.5) continue;
    const yaw = rnd() * Math.PI, len = 2.4 + rnd() * 2.2, dx = Math.cos(yaw) * len / 2, dz = -Math.sin(yaw) * len / 2;
    const pitch = Math.atan2(islandHeight(x + dx, z + dz) - islandHeight(x - dx, z - dz), len);
    p.set(x, h + 0.1, z); e.set(0, yaw, pitch, "YXZ"); q.setFromEuler(e);
    const th = 0.8 + rnd() * 0.7; s.set(len, th, th);
    m4.compose(p, q, s); contact.push([x, h, z, len * 0.55, th * 0.7, yaw, 0.5]);
    if (ng < GATHER_LOGS && ctx.nodes) {
      const mesh = new THREE.Mesh(logGeo, logMat);
      mesh.position.copy(p); mesh.quaternion.copy(q); mesh.scale.copy(s); mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh); // removed with the other nodes by the game when it is used up or the world rebuilds
      ctx.nodes.push({ mesh, type: "wood", pos: new THREE.Vector3(x, h, z), charges: ctx.woodCharges || 3 });
      ng++;
    } else { logs.setMatrixAt(nl, m4); logs.setColorAt(nl, c.setRGB(0.85 + rnd() * 0.3, 0.95 + rnd() * 0.3, 0.8 + rnd() * 0.2)); nl++; }
  }
  logs.count = nl; logs.instanceMatrix.needsUpdate = true; if (logs.instanceColor) logs.instanceColor.needsUpdate = true; add(logs);

  // ── light shafts through the canopy (fake god rays) ──
  const SHAFTS = 0 /* light shafts turned off: they washed the screen out with haze; set back to 14 to re-enable */, shaftGeo = new THREE.CylinderGeometry(0.9, 1.6, 24, 12, 1, true);
  const shaftVS = "varying vec3 vN; varying vec3 vW; varying float vT; void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vT = position.y / 24.0 + 0.5; gl_Position = projectionMatrix * viewMatrix * w; }";
  const shaftFS = "varying vec3 vN; varying vec3 vW; varying float vT; uniform float uStrength; uniform float uSeed; uniform float uTime;" +
    "void main(){ float ndv = abs(dot(normalize(vN), normalize(cameraPosition - vW))); float along = smoothstep(0.0, 0.18, vT) * (1.0 - smoothstep(0.5, 1.0, vT));" +
    "float distF = 1.0 - smoothstep(30.0, 44.0, distance(cameraPosition, vW)); float flick = 0.7 + 0.3 * sin(uTime * 0.45 + uSeed);" +
    "float a = ndv * ndv * along * distF * uStrength * flick; gl_FragColor = vec4(vec3(1.0, 0.88, 0.6), a); }";
  const shafts = [];
  for (let i = 0; i < SHAFTS; i++) {
    const mat = new THREE.ShaderMaterial({ uniforms: { uStrength: { value: 0 }, uSeed: { value: rnd() * 20 }, uTime: atmoTime }, vertexShader: shaftVS, fragmentShader: shaftFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const m = new THREE.Mesh(shaftGeo, mat); m.frustumCulled = false; m.renderOrder = 2; m.visible = false; add(m); shafts.push(m);
  }
  const sunDir = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), sq = new THREE.Quaternion();
  let sunT = 0;
  const placeShaft = (m, cx, cz, rMin, rMax) => {
    for (let t = 0; t < 8; t++) {
      const a = Math.random() * Math.PI * 2, r = rMin + Math.random() * (rMax - rMin), x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r, h = islandHeight(x, z);
      if (h > 0.6) { m.userData.base = new THREE.Vector3(x, h, z); return true; }
    }
    return false;
  };
  forestTicks.push((dt, cam) => {
    const strength = Math.max(0, (atmoLight.value - 0.5) / 0.5) * 0.2;
    sunT -= dt;
    if (sunT <= 0 && sun) { sunT = 1; sunDir.copy(sun.position).sub(sun.target.position).normalize(); if (sunDir.y < 0.15) sunDir.y = 0.15; sunDir.normalize(); sq.setFromUnitVectors(up, sunDir); }
    for (const m of shafts) {
      const b = m.userData.base;
      if (!b || Math.hypot(b.x - cam.position.x, b.z - cam.position.z) > 44) { placeShaft(m, cam.position.x, cam.position.z, 8, 40); }
      const bb = m.userData.base; if (!bb) continue;
      m.visible = strength > 0.005;
      if (!m.visible) continue;
      m.material.uniforms.uStrength.value = strength;
      m.quaternion.copy(sq); m.position.copy(bb).addScaledVector(sunDir, 11);
    }
  });

  // ── fireflies at dusk and night ──
  const FF = 110, fb = new Float32Array(FF * 3), fs = new Float32Array(FF);
  for (let i = 0; i < FF; i++) { fb[i * 3] = Math.random() * 36; fb[i * 3 + 1] = Math.random() * 5; fb[i * 3 + 2] = Math.random() * 36; fs[i] = Math.random() * 6.28; }
  const fg = new THREE.BufferGeometry(); fg.setAttribute("position", new THREE.BufferAttribute(fb, 3)); fg.setAttribute("aSeed", new THREE.BufferAttribute(fs, 1));
  const camU = { value: new THREE.Vector3() };
  const flies = new THREE.Points(fg, new THREE.ShaderMaterial({
    uniforms: { uTime: atmoTime, uCam: camU, uLight: atmoLight },
    vertexShader: "attribute float aSeed; uniform float uTime; uniform vec3 uCam; uniform float uLight; varying float vA;" +
      "void main(){ vec3 p = position + vec3(sin(uTime * 0.3 + aSeed) * 2.0, sin(uTime * 0.5 + aSeed * 2.0) * 0.8, cos(uTime * 0.27 + aSeed) * 2.0);" +
      "p.xz = mod(p.xz - uCam.xz, 36.0) - 18.0; p.y = mod(p.y, 5.0) - 3.0; vec4 mv = viewMatrix * vec4(p.x + uCam.x, uCam.y + p.y, p.z + uCam.z, 1.0); gl_Position = projectionMatrix * mv;" +
      "gl_PointSize = clamp(110.0 / -mv.z, 2.0, 9.0); float bl = 0.5 + 0.5 * sin(uTime * (1.5 + fract(aSeed) * 2.0) + aSeed * 9.0);" +
      "vA = bl * bl * (1.0 - smoothstep(10.0, 18.0, length(p.xz))) * smoothstep(0.7, 0.3, uLight); }",
    fragmentShader: "varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(vec3(0.75, 1.0, 0.35) * 2.0, vA * smoothstep(0.5, 0.0, d)); }",
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  flies.frustumCulled = false; flies.renderOrder = 3; add(flies);
  forestTicks.push((dt, cam) => { camU.value.copy(cam.position); });

  // ── ground mist that builds up at night ──
  const mistMat = (alpha) => new THREE.ShaderMaterial({
    uniforms: { uTime: atmoTime, uCam: camU, uStrength: { value: 0 }, uA: { value: alpha } },
    vertexShader: "varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
    fragmentShader: "varying vec3 vW; uniform float uTime; uniform vec3 uCam; uniform float uStrength; uniform float uA;" +
      "float hs(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }" +
      "float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hs(i), hs(i + vec2(1.0, 0.0)), f.x), mix(hs(i + vec2(0.0, 1.0)), hs(i + vec2(1.0, 1.0)), f.x), f.y); }" +
      "void main(){ vec2 q = vW.xz * 0.07 + vec2(uTime * 0.02, uTime * 0.012); float n = ns(q) * 0.55 + ns(q * 2.3 + 5.0) * 0.3 + ns(q * 5.0 - 2.0) * 0.15;" +
      "float a = smoothstep(0.35, 0.75, n) * uStrength * uA * (1.0 - smoothstep(22.0, 55.0, length(vW.xz - uCam.xz))); gl_FragColor = vec4(0.42, 0.52, 0.6, a); }",
    transparent: true, depthWrite: false, fog: false,
  });
  const mistGeo = new THREE.PlaneGeometry(130, 130).rotateX(-Math.PI / 2);
  const mists = [[0.35, 0.55], [1.1, 0.35]].map(([dy, al]) => { const m = new THREE.Mesh(mistGeo, mistMat(al)); m.frustumCulled = false; m.renderOrder = 2; m.userData.dy = dy; add(m); return m; });
  forestTicks.push((dt, cam) => {
    const st = Math.max(0, (0.55 - atmoLight.value) / 0.5), gy = Math.max(islandHeight(cam.position.x, cam.position.z), 0);
    const MIST_ON = false; // night ground mist switched off: it washed the ground out pale instead of keeping the night dark
    for (const m of mists) { m.visible = MIST_ON && st > 0.01; m.material.uniforms.uStrength.value = Math.min(1, st); m.position.set(cam.position.x, gy + m.userData.dy, cam.position.z); }
  });

  // ── something is watching: rare pairs of glowing eyes between the trees, only at night, never for long ──
  const eyeGeo = new THREE.SphereGeometry(0.045, 6, 6);
  const pairs = [];
  for (let i = 0; i < 3; i++) {
    const mk = () => { const mt = new THREE.MeshBasicMaterial({ fog: false, toneMapped: false }); mt.color.setRGB(2.6, 1.1, 0.25); const m = new THREE.Mesh(eyeGeo, mt); m.visible = false; m.frustumCulled = false; add(m); return m; };
    pairs.push({ a: mk(), b: mk(), life: 0, age: 0, blinkAt: 0 });
  }
  let nextEyes = 8;
  const fwd = new THREE.Vector3();
  forestTicks.push((dt, cam) => {
    nextEyes -= dt;
    for (const pr of pairs) {
      if (pr.life <= 0) continue;
      pr.age += dt;
      const near = Math.hypot(pr.a.position.x - cam.position.x, pr.a.position.z - cam.position.z) < 12;
      if (pr.age > pr.life || near || atmoLight.value > 0.3) { pr.life = 0; pr.a.visible = pr.b.visible = false; continue; }
      if (pr.age > pr.blinkAt && pr.age < pr.blinkAt + 0.14) pr.a.visible = pr.b.visible = false;
      else { pr.a.visible = pr.b.visible = true; if (pr.age > pr.blinkAt + 0.14 && pr.blinkAt < pr.life) pr.blinkAt = pr.age + 0.8 + Math.random() * 1.6; }
    }
    if (nextEyes > 0 || atmoLight.value > 0.22 || !forestSpots.length) return;
    nextEyes = 12 + Math.random() * 25;
    const pr = pairs.find((x) => x.life <= 0); if (!pr) return;
    cam.getWorldDirection(fwd);
    for (let t = 0; t < 30; t++) {
      const sp = forestSpots[Math.floor(Math.random() * forestSpots.length)];
      const dx = sp.x - cam.position.x, dz = sp.z - cam.position.z, d = Math.hypot(dx, dz);
      if (d < 22 || d > 42 || (dx * fwd.x + dz * fwd.z) / d < 0.2) continue;
      const ux = -dx / d, uz = -dz / d, ex = sp.x + ux * 0.5, ez = sp.z + uz * 0.5, ey = islandHeight(ex, ez) + 1.5 + Math.random() * 0.7, sep = 0.11;
      pr.a.position.set(ex - uz * sep, ey, ez + ux * sep); pr.b.position.set(ex + uz * sep, ey, ez - ux * sep);
      pr.life = 2.5 + Math.random() * 2.5; pr.age = 0; pr.blinkAt = 1 + Math.random(); pr.a.visible = pr.b.visible = true;
      break;
    }
  });
}


// ── Real plants near the player: Poly Haven grass tufts and ferns (CC0, models/plants.glb) ─────────────────────────────────────
// Only the ground around you (about 25 m) gets real, textured plants; everything farther away keeps the cheap procedural grass. The plants are
// laid out on a hashed grid, so the same cell always gives the same plant (nothing flickers as you walk), they never stand on paths, steep
// slopes, the beach or inside the landmarks, they are purely visual (no collision, no gameplay), and the whole layer is off on Low quality.
const NP = { group: null, kinds: [], ready: false, cx: 1e9, cz: 1e9, token: 0, ctx: null, job: null };
let pineBoughs = null; // the drawn needle boughs of the pines (off on Low quality)
let treeCards = null; // the leaf-card crowns of the broadleaf trees (visible once the photo has loaded; off on Low quality)
function disposeNearPlants(scene) {
  if (NP.group) { scene.remove(NP.group); for (const k of NP.kinds) { k.mesh.geometry.dispose(); k.mesh.material.dispose(); k.mesh.dispose(); } }
  NP.group = null; NP.kinds = []; NP.ready = false; NP.cx = NP.cz = 1e9; NP.token++; NP.job = null;
}
function setupNearPlants(ctx) {
  const { THREE, scene, gltfLoader } = ctx; NP.ctx = ctx;
  if (!gltfLoader) return;
  const token = NP.token;
  gltfLoader.load("/models/plants.glb", (gltf) => {
    if (NP.token !== token) return; // the world was rebuilt while the file was loading
    const WANT = [ // [node name, kind, instances it may use, tuft width range in metres]
      ["grass_medium_02_a", "grass", 70, [0.45, 0.8]], ["grass_medium_02_b", "grass", 50, [0.5, 0.9]], ["grass_medium_02_c", "grass", 70, [0.55, 0.95]], ["grass_medium_02_e", "grass", 50, [0.6, 1.0]],
      ["fern_02_a", "fern", 36, [0.7, 1.2]], ["fern_02_d", "fern", 36, [0.7, 1.2]], ["fern_02_b", "fern", 18, [0.9, 1.5]],
    ];
    const group = new THREE.Group(); group.name = "nearPlants";
    const find = (name) => { let r = null; gltf.scene.traverse((o) => { if (!r && o.name === name) r = o; }); return r; };
    for (const [name, kind, cap, wr] of WANT) {
      const node = find(name); if (!node) continue;
      let src = null; node.traverse((o) => { if (!src && o.isMesh) src = o; });
      if (!src) continue;
      const geo = src.geometry.clone(); geo.computeBoundingBox();
      const bb = geo.boundingBox, c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
      geo.translate(-c.x, -bb.min.y, -c.z); // stands on the ground at its own centre
      const mat = src.material.clone(); mat.side = THREE.DoubleSide;
      mat.onBeforeCompile = (shader) => { // a gentle sway in the wind, strongest at the tips
        shader.uniforms.uTime = atmoTime;
        shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;")
          .replace("#include <begin_vertex>", `#include <begin_vertex>
            { float tip = clamp(position.y / ${(sz.y).toFixed(3)}, 0.0, 1.0); tip *= tip; vec3 wp = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
              transformed.x += sin(uTime * 1.3 + wp.x * 0.45 + wp.z * 0.3) * 0.07 * tip * ${(sz.x).toFixed(3)} * 3.0;
              transformed.z += cos(uTime * 1.1 + wp.z * 0.5 + wp.x * 0.25) * 0.05 * tip * ${(sz.x).toFixed(3)} * 3.0; }`);
      };
      const mesh = new THREE.InstancedMesh(geo, mat, cap); mesh.frustumCulled = false; mesh.count = 0; mesh.castShadow = false; mesh.receiveShadow = false;
      group.add(mesh);
      NP.kinds.push({ name, kind, cap, mesh, w: sz.x, wr, idx: 0 });
    }
    if (!NP.kinds.length) return;
    scene.add(group); NP.group = group; NP.ready = true; NP.cx = NP.cz = 1e9;
  }, undefined, () => { /* no file: the procedural grass stays on its own */ });
}
// The layouts of the plants, grass and litter around you are a lot of ground-height lookups. On a computer they are spread over a few frames (SLICE: one small time budget a frame,
// shared by all of them), so walking never stutters when one starts again; a phone does each in one go, exactly as before. A new layout is built apart (staging arrays) and put in
// place in one piece (putInstances), so the plants never show half old, half new.
const SLICE = { until: Infinity }; // a performance.now() value: the layout jobs of this frame stop there (set once a frame in updateNearPlants)
const sliceOver = () => performance.now() > SLICE.until;
const SLICE_MS = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches ? Infinity : 2;
function putInstances(mesh, mats, cols, count, tmpCol) { // the finished layout (matrices and colours, apart from the mesh) goes into the instanced mesh in one go
  mesh.instanceMatrix.array.set(mats.subarray(0, count * 16));
  if (!mesh.instanceColor) mesh.setColorAt(0, tmpCol.setRGB(1, 1, 1));
  mesh.instanceColor.array.set(cols.subarray(0, count * 3));
  mesh.count = count; mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
}
// The layout of the plants around you is a lot of ground-height lookups. On a computer it is spread over a few frames (a small slice of time each), so walking never stutters when it
// starts again; a phone does it in one go, exactly as before. The new layout is built apart and put in place in one piece, so the plants never show half old, half new.
const PLANT_GROUPS = { grass: { cell: 1.5, R: 24, p: 0.72 }, fern: { cell: 3.3, R: 30, p: 0.5 } };
function startPlantJob(px, pz) { // the cheap part (a hashed grid): the candidate spots near the player, nearest first
  const { THREE } = NP.ctx, kinds = [];
  for (const kind of ["grass", "fern"]) {
    const G = PLANT_GROUPS[kind], list = NP.kinds.filter((k) => k.kind === kind); if (!list.length) continue;
    const cand = [], i0 = Math.floor((px - G.R) / G.cell), i1 = Math.ceil((px + G.R) / G.cell), j0 = Math.floor((pz - G.R) / G.cell), j1 = Math.ceil((pz + G.R) / G.cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const h1 = _hv(i * 1.31, j * 0.77, kind === "grass" ? 3.1 : 7.7);
      if (h1 > G.p) continue;
      const x = (i + 0.15 + _hv(i, j, 11.3) * 0.7) * G.cell, z = (j + 0.15 + _hv(j, i, 5.9) * 0.7) * G.cell, d = Math.hypot(x - px, z - pz);
      if (d > G.R) continue;
      cand.push({ x, z, d, i, j });
    }
    cand.sort((a, b) => a.d - b.d);
    kinds.push({ kind, G, list, cand, ci: 0, vi: 0, stage: list.map((k) => ({ m: new Float32Array(16 * k.cap), c: new Float32Array(3 * k.cap), n: 0 })) });
  }
  return { kinds, ki: 0, m4: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), pos: new THREE.Vector3(), scl: new THREE.Vector3(), col: new THREE.Color() };
}
function stepPlantJob(job) { // the expensive part: returns true when the whole layout is done and in place
  const { islandHeight, pathFactor, zoneBlocked } = NP.ctx, { m4, q, e, pos, scl, col } = job;
  while (job.ki < job.kinds.length) {
    const K = job.kinds[job.ki], G = K.G, list = K.list; let n = 0;
    while (K.ci < K.cand.length) {
      if ((++n & 15) === 0 && sliceOver()) return false; // (the clock is looked at every 16 spots)
      const c = K.cand[K.ci++];
      const h = islandHeight(c.x, c.z);
      if (h < 0.7) continue; // the beach and the waterline
      if (Math.hypot(islandHeight(c.x + 0.8, c.z) - h, islandHeight(c.x, c.z + 0.8) - h) > 0.5) continue; // steep
      if (pathFactor(c.x, c.z) > 0.18) continue; // the dirt tracks stay bare
      if (zoneBlocked && zoneBlocked(c.x, c.z)) continue; // inside the landmarks
      let t0 = -1; for (let t = 0; t < list.length; t++) { const ti = (K.vi + t) % list.length; if (K.stage[ti].n < list[ti].cap) { t0 = ti; K.vi = (K.vi + t + 1) % list.length; break; } }
      if (t0 < 0) { K.ci = K.cand.length; break; } // every variant is full
      const k = list[t0], st = K.stage[t0];
      const r1 = _hv(c.i * 2.1, c.j * 1.7, 19.1), r2 = _hv(c.j * 0.9, c.i * 1.9, 23.3);
      const width = k.wr[0] + (k.wr[1] - k.wr[0]) * r1, fade = 1 - Math.min(1, Math.max(0, (c.d - G.R * 0.7) / (G.R * 0.3))), s = (width / k.w) * Math.max(0.05, fade);
      e.set((r2 - 0.5) * 0.18, r1 * Math.PI * 2, (r1 - 0.5) * 0.18); q.setFromEuler(e);
      pos.set(c.x, h - 0.02, c.z); scl.set(s, s * (0.85 + r2 * 0.35), s);
      m4.compose(pos, q, scl); m4.toArray(st.m, st.n * 16);
      const t = 0.85 + r2 * 0.3; col.setRGB(t * (0.62 + r1 * 0.14), t * 1.05, t * (0.5 + r1 * 0.12)); col.toArray(st.c, st.n * 3); // the photo is a dry, pale grass: tinted green for the forest
      st.n++;
    }
    list.forEach((k, ti) => { // this kind is done: put it in place in one piece
      const st = K.stage[ti];
      for (let i = 0; i < st.n; i++) { k.mesh.setMatrixAt(i, m4.fromArray(st.m, i * 16)); k.mesh.setColorAt(i, col.fromArray(st.c, i * 3)); }
      k.idx = st.n; k.mesh.count = st.n; k.mesh.instanceMatrix.needsUpdate = true; if (k.mesh.instanceColor) k.mesh.instanceColor.needsUpdate = true;
    });
    job.ki++;
  }
  return true;
}
export function updateNearPlants(px, pz, outdoors) {
  if (treeCards && treeCards.material.map) treeCards.visible = qLevelName !== "low";
  if (pineBoughs) pineBoughs.visible = qLevelName !== "low";
  SLICE.until = SLICE_MS === Infinity ? Infinity : performance.now() + SLICE_MS;
  const pl = plantLevel(); updateGrass(px, pz, outdoors, pl); updateDebris(px, pz, outdoors, pl); updateUndergrowth(px, pz, outdoors, pl);
  if (!NP.ready || !NP.group || !NP.ctx) return;
  const low = qLevelName === "low"; NP.group.visible = outdoors !== false && !low;
  if (low || outdoors === false) { NP.job = null; return; }
  if (!NP.job) {
    if (Math.hypot(px - NP.cx, pz - NP.cz) < 3) return; // lay the plants out again only after you moved a few metres
    NP.cx = px; NP.cz = pz; NP.job = startPlantJob(px, pz);
  }
  if (stepPlantJob(NP.job)) NP.job = null;
}

// ── Quality level (Low / Medium / High) ─────────────────────────────────────
let qK = 1;                 // detail multiplier for grass, undergrowth, vines...
const qReg = [];            // { mesh, n, floorK } instanced meshes whose visible count follows the quality level
let contactMesh = null, cloudsMesh = null, polishApi = null;
function regQ(mesh, n, floorK = 0) { qReg.push({ mesh, n, floorK }); mesh.count = Math.floor(n * (floorK + (1 - floorK) * qK)); }
function applyQK() { for (const r of qReg) r.mesh.count = Math.floor(r.n * (r.floorK + (1 - r.floorK) * qK)); }

// ── Lost Civilization: real terraces ────────────────────────────────────────
// Four stepped platforms (centre plaza on top). Three retaining-wall rings between them, with a stone stair on each of
// four axes. The same function drives the walkable ground, so players, props and walls always agree on the height.
const R_BOUND = [0, 0, 0]; // (R_LEVELS / R_STAIR0 live in terrain.js) // terrace rings grow with the island (syncMapScale); heights and stair widths stay
export function syncMapScale() { const s = BALANCE.map.scale; R_BOUND[0] = 13 * s; R_BOUND[1] = 27 * s; R_BOUND[2] = 41 * s; } // call whenever BALANCE.map.scale changes (a new world is built)
syncMapScale();
export function ruinsTerraceHeight(x, z) { return ruinsHeightAt(x, z, BALANCE.map.scale); } // the maths is shared with the server (terrain.js)

// warm weathered sandstone with moss in the low corners, darker stone on the risers, paved plaza on top
function gradeRuinsGround(ctx) {
  const { THREE, island, islandHeight, fbm, smooth01 } = ctx;
  if (!island) return;
  const col = island.geometry.attributes.color, pos = island.geometry.attributes.position;
  const c = new THREE.Color(), warm = new THREE.Color(0xe0bc7c), stone = new THREE.Color(0x9c7550), moss = new THREE.Color(0xa59557), paved = new THREE.Color(0xe8d6a8);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = pos.getY(i), d = Math.hypot(x, z);
    c.fromBufferAttribute(col, i);
    if (h < 0.35) { col.setXYZ(i, c.r * 0.9, c.g * 0.88, c.b * 0.82); continue; }
    const slope = Math.hypot(islandHeight(x + 0.8, z) - h, islandHeight(x, z + 0.8) - h);
    c.lerp(warm, 0.45);
    c.lerp(paved, (1 - smooth01(11, 14, d)) * 0.55 * (0.5 + fbm(x * 0.4, z * 0.4)));
    c.lerp(stone, smooth01(0.25, 0.7, slope) * 0.75);
    const mossy = smooth01(0.48, 0.72, fbm(x * 0.14 + 90, z * 0.14 + 33)) * (0.35 + smooth01(0.1, 0.5, slope) * 0.5) + smooth01(1.8, 1.0, h) * 0.18;
    c.lerp(moss, Math.min(0.75, mossy));
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

// ── small geometry helpers for the ruins ──
const SAND = [0xcdb084, 0xc2a273, 0xd6bd91, 0xb89a6c];
function sandBake(THREE, geo, mossBelow = 0.6, mossAmt = 0.55) {
  const sand = new THREE.Color(), moss = new THREE.Color(0xa8995e);
  return bakeColors(THREE, geo, (c, px, py, pz) => {
    const v = 0.82 + _hv(px * 5.3, py * 3.1, pz * 5.7) * 0.3 + Math.min(1, Math.max(0, py / 4)) * 0.12;
    c.setHex(0xcdb084).multiplyScalar(v);
    if (mossBelow > 0 && py < mossBelow) { const m = _hv(px * 2.3 + 4, py * 2.9, pz * 2.1) * mossAmt * (1 - py / mossBelow); c.lerp(moss.set(0xa8995e), m); }
  });
}
function put(THREE, geo, x, y, z, rx = 0, ry = 0, rz = 0) { // transform a geometry piece (rotate then move)
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(m); return geo;
}
function noiseTop(geo, topY, amt) { // jagged broken top
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > topY - 0.01) p.setY(i, p.getY(i) + (_hv(p.getX(i) * 7, 1.3, p.getZ(i) * 7) - 0.5) * amt);
  geo.computeVertexNormals(); return geo;
}
function glowTexture(THREE) {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.35, "rgba(255,255,255,0.35)"); r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}
let _glowTex = null;
function glowSprite(THREE, hex, size, opacity) {
  _glowTex = _glowTex || glowTexture(THREE);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: _glowTex, color: hex, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  sp.scale.setScalar(size); sp.renderOrder = 3; return sp;
}

// modular pillar pieces: base, shaft, capital, in five damage stages
function pillarStages(THREE) {
  const base = () => sandBake(THREE, put(THREE, new THREE.BoxGeometry(1.2, 0.4, 1.2), 0, 0.2, 0));
  const shaft = (h, y) => sandBake(THREE, put(THREE, new THREE.CylinderGeometry(0.36, 0.42, h, 12), 0, y, 0), 0.9, 0.6);
  const cap = () => [sandBake(THREE, put(THREE, new THREE.CylinderGeometry(0.52, 0.38, 0.35, 12), 0, 3.58, 0), 0, 0), sandBake(THREE, put(THREE, new THREE.BoxGeometry(1.15, 0.25, 1.15), 0, 3.88, 0), 0, 0)];
  const intact = mergeGeos(THREE, [base(), shaft(3.0, 1.9), ...cap()]);
  const cracked = mergeGeos(THREE, [base(), noiseTop(shaft(1.9, 1.35), 2.3, 0.6)]);
  const drum = (x, y, z, ry, rz, h) => put(THREE, sandBake(THREE, new THREE.CylinderGeometry(0.36, 0.42, h, 12).rotateZ(Math.PI / 2), 0.5, 0.4), x, y, z, 0, ry, rz);
  const fallen = mergeGeos(THREE, [
    sandBake(THREE, put(THREE, new THREE.BoxGeometry(1.2, 0.4, 1.2), -2.5, 0.2, 0.1, 0, 0.3, 0)), noiseTop(sandBake(THREE, put(THREE, new THREE.CylinderGeometry(0.36, 0.42, 0.7, 12), -2.5, 0.75, 0.1)), 1.1, 0.4),
    drum(-1.1, 0.4, 0.2, 0.1, 0, 1.0), drum(0.1, 0.38, -0.1, -0.15, 0, 1.0), drum(1.3, 0.4, 0.15, 0.2, 0, 0.9),
    sandBake(THREE, put(THREE, new THREE.BoxGeometry(1.15, 0.25, 1.15), 2.5, 0.13, -0.2, 0, 0.5, 0.05), 0, 0),
  ]);
  const chunks = [[0.5, 0.0, 0.0, 0.5], [-0.4, 0.1, 0.5, 0.4], [0.2, 0.0, -0.6, 0.45], [-0.7, 0.0, -0.3, 0.32], [0.8, 0.0, 0.6, 0.3], [0.0, 0.3, 0.1, 0.35], [-0.2, 0.0, 0.9, 0.25]];
  const rub = [sandBake(THREE, put(THREE, new THREE.BoxGeometry(1.2, 0.4, 1.2), 0, 0.12, 0, 0.2, 0.4, 0.25))];
  for (const [x, y, z, r] of chunks) rub.push(sandBake(THREE, put(THREE, new THREE.DodecahedronGeometry(r, 0).scale(1, 0.7, 1), x, y + r * 0.5, z, x * 3, z * 2, 0), 0.6, 0.5));
  return { intact, cracked, fallen, rubble: mergeGeos(THREE, rub) };
}
function archGeometries(THREE) {
  const pillar = (x, h) => [sandBake(THREE, put(THREE, new THREE.BoxGeometry(0.8, h, 0.8), x, h / 2, 0), 1.2, 0.5)];
  const capb = (x) => sandBake(THREE, put(THREE, new THREE.BoxGeometry(1.0, 0.3, 1.0), x, 3.05, 0), 0, 0);
  const arc = (a) => sandBake(THREE, put(THREE, new THREE.TorusGeometry(2.0, 0.38, 8, 22, a), 0, 3.1, 0), 0, 0);
  const whole = mergeGeos(THREE, [...pillar(-2, 2.9), ...pillar(2, 2.9), capb(-2), capb(2), arc(Math.PI)]);
  const broken = mergeGeos(THREE, [...pillar(2, 2.9), noiseTop(pillar(-2, 1.7)[0], 1.65, 0.5), capb(2), arc(Math.PI * 0.5)]);
  return { whole, broken };
}
function vineGeometry(THREE) {
  const pos = [], col = [], nor = [], idx = [], seg = 5;
  for (let i = 0; i <= seg; i++) { const t = i / seg, sway = Math.sin(t * 5) * 0.03;
    for (const sd of [-1, 1]) { pos.push(sway + sd * 0.012, -t, 0); nor.push(0, 0, 1); const v = 0.55 + (1 - t) * 0.3; col.push(v * 0.7, v, v * 0.6); }
    if (i < seg) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  }
  for (let i = 1; i < seg; i++) for (const sd of [-1, 1]) { // leaves
    const b = pos.length / 3, y = -i / seg, w = 0.09 * sd;
    pos.push(0, y, 0, w * 1.6, y - 0.05, 0.03, w, y - 0.11, 0); nor.push(0, 0, 1, 0, 0, 1, 0, 0, 1);
    col.push(0.3, 0.6, 0.25, 0.4, 0.75, 0.3, 0.3, 0.6, 0.25); idx.push(b, b + 1, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); return g;
}

function buildRuins(ctx, H) {
  const { THREE, scene, islandHeight, fbm, smooth01, sun } = ctx;
  const { rnd, nearObject, m4, q, e, p, s, c, extras, contact } = H;
  forestTicks.length = 0; forestSpots.length = 0;
  const add = (m) => { scene.add(m); extras.push(m); return m; };
  const sandMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  const inst = (geo, mat, n, shadow = true) => { const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.castShadow = shadow; m.receiveShadow = true; return m; };
  const done = (m, n, floorK = 0.4) => { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; m.userData.n = n; add(m); regQ(m, n, floorK); };
  const tint = (lo = 0.85, hi = 1.15, moss = 0.2) => { c.setRGB(lo + rnd() * (hi - lo), lo + rnd() * (hi - lo), lo + rnd() * (hi - lo) * 0.9); if (rnd() < moss) c.lerp(new THREE.Color(0x8aa05a), 0.35); return c; };

  const vines = [];           // anchor points for hanging vines
  const rubbleSpots = [];     // where fallen stone piles go

  // ── retaining walls (broken in places) and stairs ──
  const wallGeo = bakeColors(THREE, new THREE.BoxGeometry(1, 1, 1), (cc, px, py) => cc.setHex(0xcdb084).multiplyScalar(0.8 + (py + 0.5) * 0.3));
  const WALL_CAP = R_BOUND.reduce((a, B) => a + Math.floor((2 * Math.PI * B) / 2.3), 0) + 8; // one block per 2.3 m of every terrace ring: grows with the island (the cap was a fixed 520)
  const walls = inst(wallGeo, sandMat, WALL_CAP);
  let nw = 0;
  for (let ring = 0; ring < 3; ring++) {
    const B = R_BOUND[ring], n = Math.floor((2 * Math.PI * B) / 2.3);
    for (let j = 0; j < n && nw < WALL_CAP; j++) {
      const ang = (j + 0.5) / n * Math.PI * 2, cx = Math.cos(ang), cz = Math.sin(ang);
      if (stairFactor(cx * B, cz * B, B) > 0.02) continue;                  // leave the stair openings
      if (rnd() < 0.1) { rubbleSpots.push([cx * (B + 0.5), cz * (B + 0.5)]); continue; } // collapsed section
      const hUp = islandHeight(cx * (B - 1.4), cz * (B - 1.4)), hLow = islandHeight(cx * (B + 1.4), cz * (B + 1.4));
      let top = hUp + 0.3; if (rnd() < 0.3) top = hLow + (top - hLow) * (0.5 + rnd() * 0.4); // broken crown
      const bottom = hLow - 0.35, Hh = top - bottom;
      p.set(cx * (B + 0.2), (top + bottom) / 2, cz * (B + 0.2)); e.set((rnd() - 0.5) * 0.03, -(ang + Math.PI / 2), 0); q.setFromEuler(e); s.set(2.3, Hh, 0.7);
      m4.compose(p, q, s); walls.setMatrixAt(nw, m4); walls.setColorAt(nw, tint(0.82, 1.1, 0.3)); nw++;
      if (top > hUp && rnd() < 0.35) vines.push([cx * (B + 0.6), top, cz * (B + 0.6), 0.6 + rnd() * 1.4]);
    }
  }
  walls.count = nw; done(walls, nw, 0.7);

  const stepGeo = bakeColors(THREE, new THREE.BoxGeometry(1, 1, 1), (cc, px, py) => cc.setHex(0xd6bd91).multiplyScalar(0.85 + (py + 0.5) * 0.25));
  const steps = inst(stepGeo, sandMat, 80);
  let ns = 0;
  for (let ring = 0; ring < 3; ring++) for (let k = 0; k < 4; k++) {
    const a = R_STAIR0 + k * Math.PI / 2, B = R_BOUND[ring], ca = Math.cos(a), sa = Math.sin(a);
    for (let jj = 0; jj < 6; jj++) {
      const dOut = B + 2.4 - jj * 0.8, dMid = dOut - 0.4, dIn = dOut - 0.8;
      const hTop = islandHeight(ca * dIn, sa * dIn) + 0.02, hBot = islandHeight(ca * dOut, sa * dOut) - 0.25;
      p.set(ca * dMid, (hTop + hBot) / 2, sa * dMid); e.set(0, Math.PI / 2 - a, 0); q.setFromEuler(e); s.set(3.6, hTop - hBot, 0.8);
      m4.compose(p, q, s); steps.setMatrixAt(ns, m4); steps.setColorAt(ns, tint(0.85, 1.1, 0.1)); ns++;
    }
  }
  steps.count = ns; done(steps, ns, 1);

  // ── archways over the stairs: whole on the first ring, broken on the second ──
  const ag = archGeometries(THREE);
  const arches = inst(ag.whole, sandMat, 4), archesB = inst(ag.broken, sandMat, 4);
  const archPos = [];
  for (let k = 0; k < 4; k++) for (let ring = 0; ring < 2; ring++) {
    const a = R_STAIR0 + k * Math.PI / 2, d = R_BOUND[ring] - 3.6, x = Math.cos(a) * d, z = Math.sin(a) * d, h = islandHeight(x, z);
    p.set(x, h - 0.1, z); e.set(0, Math.PI / 2 - a, 0); q.setFromEuler(e); s.set(1, 1, 1); m4.compose(p, q, s);
    const m = ring === 0 ? arches : archesB, i = k;
    m.setMatrixAt(i, m4); m.setColorAt(i, tint(0.9, 1.1, 0.25));
    contact.push([x, h, z, 2.6, 1.1, Math.PI / 2 - a, 0.5]);
    vines.push([x, h + 4.7, z, 1.2 + rnd()], [x + Math.cos(a + 1.57) * 1.2, h + 4.4, z + Math.sin(a + 1.57) * 1.2, 0.8 + rnd()], [x - Math.cos(a + 1.57) * 1.8, h + 3.1, z - Math.sin(a + 1.57) * 1.8, 0.7 + rnd()]);
    if (ring === 0) archPos.push({ x, y: h, z, a });
    else rubbleSpots.push([x - Math.cos(a + 1.57) * 2.2, z - Math.sin(a + 1.57) * 2.2]);
  }
  arches.count = archesB.count = 4; done(arches, 4, 1); done(archesB, 4, 1);

  // ── modular pillars (replace the plain cylinders) in damage stages ──
  const ps = pillarStages(THREE), spots = ctx.pillarSpots || [];
  const stageOrder = ["i", "c", "c", "t", "f", "r", "i", "c", "t", "f", "r", "c", "i", "c", "t", "f", "r", "c", "t", "i", "c", "f"];
  const PCAP = Math.max(24, spots.length); // every damage stage can hold all the pillars (the cap was a fixed 24, which overflowed on the bigger island and blanked the frame)
  const pm = { i: inst(ps.intact, sandMat, PCAP), c: inst(ps.cracked, sandMat, PCAP), f: inst(ps.fallen, sandMat, PCAP), r: inst(ps.rubble, sandMat, PCAP) }, pc = { i: 0, c: 0, f: 0, r: 0 };
  pm.t = inst(ps.intact, sandMat, PCAP); pc.t = 0;
  spots.forEach((sp, idx) => {
    const st = stageOrder[idx % stageOrder.length], h = islandHeight(sp.x, sp.z), yaw = rnd() * 6.28;
    if (st === "t") { e.set((rnd() - 0.5) * 0.1, yaw, 0.17 + rnd() * 0.12); p.set(sp.x, h - 0.12, sp.z); }
    else { e.set(0, yaw, 0); p.set(sp.x, h - 0.04, sp.z); }
    q.setFromEuler(e); s.setScalar(st === "r" ? 1 : 0.95 + rnd() * 0.15); m4.compose(p, q, s);
    pm[st].setMatrixAt(pc[st], m4); pm[st].setColorAt(pc[st], tint(0.88, 1.1, 0.3)); pc[st]++;
    contact.push([sp.x, h, sp.z, st === "f" ? 3.0 : 1.2, st === "f" ? 1.2 : 1.2, yaw, 0.5]);
    if (st === "i" || st === "c") vines.push([sp.x + 0.3, h + (st === "i" ? 3.6 : 1.9), sp.z, 0.8 + rnd() * 1.2]);
  });
  for (const k of Object.keys(pm)) { pm[k].count = pc[k]; done(pm[k], pc[k], 1); }

  // ── rubble piles: fallen wall sections, broken arches ──
  const rubGeo = sandBake(THREE, new THREE.DodecahedronGeometry(0.4, 0).scale(1, 0.7, 1), 0.3, 0.3);
  const RUB_CAP = Math.max(260, rubbleSpots.length * 4 + 8);
  const rubble = inst(rubGeo, sandMat, RUB_CAP);
  let nr = 0;
  for (const [rx, rz] of rubbleSpots) for (let k = 0; k < 4 && nr < RUB_CAP; k++) {
    const x = rx + (rnd() - 0.5) * 2.2, z = rz + (rnd() - 0.5) * 2.2, sc = 0.5 + rnd() * 0.9;
    p.set(x, islandHeight(x, z) + 0.08 * sc, z); e.set(rnd() * 3, rnd() * 6, rnd() * 3); q.setFromEuler(e); s.set(sc, sc * 0.9, sc);
    m4.compose(p, q, s); rubble.setMatrixAt(nr, m4); rubble.setColorAt(nr, tint(0.8, 1.05, 0.3)); nr++;
  }
  rubble.count = nr; done(rubble, nr, 0.5);

  // ── hanging vines and moss caps ──
  const vineMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  vineMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = atmoTime;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;").replace("#include <begin_vertex>", `#include <begin_vertex>
      { vec3 wp = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]); transformed.x += sin(uTime * 1.3 + wp.x * 0.5 + wp.z * 0.4) * 0.07 * -transformed.y; }`);
  };
  const vm = inst(vineGeometry(THREE), vineMat, 260, false);
  let nv = 0;
  for (const [vx, vy, vz, len] of vines) for (let k = 0; k < 2 && nv < 260; k++) {
    p.set(vx + (rnd() - 0.5) * 0.9, vy, vz + (rnd() - 0.5) * 0.9); e.set(0, rnd() * 6.28, 0); q.setFromEuler(e); s.set(1, len * (0.8 + rnd() * 0.6), 1);
    m4.compose(p, q, s); vm.setMatrixAt(nv, m4); vm.setColorAt(nv, c.setRGB(0.8 + rnd() * 0.4, 0.85 + rnd() * 0.3, 0.7 + rnd() * 0.3)); nv++;
  }
  vm.count = nv; done(vm, nv, 0.3);

  const mossGeo = bakeColors(THREE, new THREE.SphereGeometry(0.5, 7, 4).scale(1, 0.28, 1), (cc, px, py) => cc.setHex(0x5f8a3c).multiplyScalar(0.8 + (py + 0.2) * 1.2));
  const mossCaps = inst(mossGeo, sandMat, 140, false);
  let nm = 0;
  for (let i = 0; i < 40 && nm < 140; i++) { // moss tufts along the wall crowns
    const ring = Math.floor(rnd() * 3), B = R_BOUND[ring], ang = rnd() * 6.28, cx = Math.cos(ang), cz = Math.sin(ang);
    if (stairFactor(cx * B, cz * B, B) > 0.02) continue;
    for (let k = 0; k < 3; k++) {
      const d = B + 0.2 + (rnd() - 0.5) * 0.4, x = cx * d - cz * (rnd() - 0.5) * 2, z = cz * d + cx * (rnd() - 0.5) * 2, sc = 0.5 + rnd() * 1.0;
      p.set(x, islandHeight(x, z) + 0.28, z); e.set(0, rnd() * 6.28, 0); q.setFromEuler(e); s.set(sc, sc, sc); m4.compose(p, q, s);
      mossCaps.setMatrixAt(nm, m4); mossCaps.setColorAt(nm, c.setRGB(0.8 + rnd() * 0.4, 0.9 + rnd() * 0.2, 0.7 + rnd() * 0.3)); nm++;
    }
  }
  mossCaps.count = nm; done(mossCaps, nm, 0.4);

  // ── unique props ──
  const free = (minR, maxR, clear = 2.0, minH = 0.8) => {
    for (let t = 0; t < 120; t++) {
      const a = rnd() * 6.28, r = minR + Math.sqrt(rnd()) * (maxR - minR), x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
      if (h < minH || nearObject(x, z, clear)) continue;
      // keep off the stairs and the wall lines
      const dd = Math.hypot(x, z); let onWall = false; for (const B of R_BOUND) if (Math.abs(dd - B) < 2.2) onWall = true;
      if (onWall) continue;
      return { x, z, h, yaw: rnd() * 6.28 };
    }
    return null;
  };
  const terracotta = new THREE.Color(0xb5653a);
  const lathe = (pts, phi = Math.PI * 2) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 14, 0, phi);
  const ampProfile = [[0.001, 0], [0.18, 0.02], [0.28, 0.25], [0.3, 0.45], [0.22, 0.7], [0.12, 0.85], [0.14, 0.95], [0.2, 1.0]];
  const clay = (g) => bakeColors(THREE, g, (cc, px, py, pz) => cc.copy(terracotta).multiplyScalar(0.75 + _hv(px * 9, py * 5, pz * 9) * 0.35 + py * 0.15));
  const amph = inst(clay(lathe(ampProfile)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), 6);
  const amphB = inst(clay(lathe(ampProfile, 4.3)), amph.material, 4);
  const placeProp = (mesh, count, minR, maxR, build) => {
    let n = 0; for (let i = 0; i < count; i++) { const f = free(minR, maxR); if (!f) continue; build(f, n); n++; }
    mesh.count = n; return n;
  };
  { let n = placeProp(amph, 6, 4, 58, (f, i) => { const sc = 0.9 + rnd() * 0.4; p.set(f.x, f.h, f.z); e.set(0, f.yaw, 0); q.setFromEuler(e); s.setScalar(sc); m4.compose(p, q, s); amph.setMatrixAt(i, m4); contact.push([f.x, f.h, f.z, 0.45, 0.45, 0, 0.5]); }); done(amph, n, 1); }
  { let n = placeProp(amphB, 4, 4, 58, (f, i) => { p.set(f.x, f.h + 0.25, f.z); e.set(1.4, f.yaw, 0.3); q.setFromEuler(e); s.setScalar(0.9 + rnd() * 0.3); m4.compose(p, q, s); amphB.setMatrixAt(i, m4); }); done(amphB, n, 1); }

  const tabGeo = bakeColors(THREE, new THREE.BoxGeometry(0.9, 1.4, 0.16).translate(0, 0.7, 0), (cc, px, py, pz) => {
    cc.setHex(0xbfae8c).multiplyScalar(0.85 + _hv(px * 6, py * 6, pz * 6) * 0.2);
    if (pz > 0.07 && py > 0.15 && py < 1.25 && Math.abs(px) < 0.35 && (py * 9) % 1 < 0.28) cc.multiplyScalar(0.55); // carved lines
  });
  const tablets = inst(tabGeo, sandMat, 8);
  { let n = placeProp(tablets, 8, 4, 58, (f, i) => { const down = i >= 5; p.set(f.x, f.h + (down ? 0.1 : -0.05), f.z); e.set(down ? -Math.PI / 2 + 0.15 : (rnd() - 0.5) * 0.15, f.yaw, 0); q.setFromEuler(e); s.setScalar(1); m4.compose(p, q, s); tablets.setMatrixAt(i, m4); tablets.setColorAt(i, tint(0.9, 1.05, 0.3)); contact.push([f.x, f.h, f.z, 0.7, 0.5, f.yaw, 0.45]); }); done(tablets, n, 1); }

  // glowing relics on pedestals: teal and gold
  const pedGeo = sandBake(THREE, mergeGeos(THREE, [sandBake(THREE, put(THREE, new THREE.BoxGeometry(0.8, 0.8, 0.8), 0, 0.4, 0), 0.5, 0.3), sandBake(THREE, put(THREE, new THREE.BoxGeometry(1.0, 0.14, 1.0), 0, 0.87, 0), 0, 0)]), 0, 0);
  const peds = inst(pedGeo, sandMat, 5);
  const tealM = new THREE.MeshStandardMaterial({ color: 0x2bd9c8, emissive: 0x2bd9c8, emissiveIntensity: 2.2, roughness: 0.3, metalness: 0.1 });
  const goldM = new THREE.MeshStandardMaterial({ color: 0xffb62e, emissive: 0xffb62e, emissiveIntensity: 2.0, roughness: 0.25, metalness: 0.6 });
  const crystals = inst(new THREE.OctahedronGeometry(0.28).scale(0.7, 1.7, 0.7).translate(0, 1.5, 0), tealM, 3, false);
  const orbs = inst(new THREE.IcosahedronGeometry(0.25, 1).translate(0, 1.25, 0), goldM, 2, false);
  { let n = 0, nc = 0, no = 0;
    for (let i = 0; i < 5; i++) {
      const f = free(3, 56, 2.4); if (!f) continue;
      p.set(f.x, f.h - 0.04, f.z); e.set(0, f.yaw, 0); q.setFromEuler(e); s.setScalar(1); m4.compose(p, q, s);
      peds.setMatrixAt(n++, m4);
      if (i < 3) crystals.setMatrixAt(nc++, m4); else orbs.setMatrixAt(no++, m4);
      const glow = glowSprite(THREE, i < 3 ? 0x2bd9c8 : 0xffb62e, 2.6, 0.5); glow.position.set(f.x, f.h + 1.4, f.z); add(glow);
      const base = 0.35 + rnd() * 0.2; forestTicks.push(() => { glow.material.opacity = base + Math.sin(performance.now() * 0.002 + i) * 0.12; });
      contact.push([f.x, f.h, f.z, 0.8, 0.8, 0, 0.5]);
    }
    peds.count = n; crystals.count = nc; orbs.count = no; done(peds, n, 1); done(crystals, nc, 1); done(orbs, no, 1); }

  // statue heads, stone bowls, shells
  const headGeo = mergeGeos(THREE, [
    sandBake(THREE, put(THREE, new THREE.BoxGeometry(0.7, 0.45, 0.7), 0, 0.22, 0), 0.4, 0.5),
    sandBake(THREE, put(THREE, new THREE.SphereGeometry(0.3, 10, 8).scale(0.9, 1.15, 1), 0, 0.82, 0), 0.9, 0.35),
    sandBake(THREE, put(THREE, new THREE.BoxGeometry(0.1, 0.22, 0.1), 0, 0.78, 0.3), 0, 0),
  ]);
  const heads = inst(headGeo, sandMat, 3);
  { let n = placeProp(heads, 3, 3, 40, (f, i) => { p.set(f.x, f.h - 0.03, f.z); e.set((rnd() - 0.5) * 0.2, f.yaw, (rnd() - 0.5) * 0.2); q.setFromEuler(e); s.setScalar(0.9 + rnd() * 0.4); m4.compose(p, q, s); heads.setMatrixAt(i, m4); contact.push([f.x, f.h, f.z, 0.7, 0.7, 0, 0.5]); }); done(heads, n, 1); }
  const bowlGeo = sandBake(THREE, lathe([[0.001, 0], [0.4, 0.02], [0.55, 0.2], [0.58, 0.28], [0.5, 0.28], [0.35, 0.12], [0.001, 0.1]]), 0.2, 0.5);
  const bowls = inst(bowlGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), 3);
  { let n = placeProp(bowls, 3, 3, 56, (f, i) => { p.set(f.x, f.h, f.z); e.set(0, f.yaw, 0); q.setFromEuler(e); s.setScalar(0.9 + rnd() * 0.5); m4.compose(p, q, s); bowls.setMatrixAt(i, m4); }); done(bowls, n, 1); }

  const shellGeo = (() => { const g = new THREE.SphereGeometry(0.1, 9, 6).scale(1, 0.55, 1.15), pa = g.attributes.position;
    for (let i = 0; i < pa.count; i++) { const a = Math.atan2(pa.getZ(i), pa.getX(i)), k = 1 + Math.sin(a * 8) * 0.14; pa.setX(i, pa.getX(i) * k); pa.setZ(i, pa.getZ(i) * k); }
    g.computeVertexNormals(); return g; })();
  const shells = inst(shellGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 }), 22, false);
  { let n = 0; const sc = [0xf6e7d4, 0xf3c6b8, 0xfff3e0, 0xe8cfa8];
    for (let t = 0; t < 600 && n < 22; t++) {
      const a = rnd() * 6.28, r = (61 + rnd() * 4) * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
      if (h < 0.0 || h > 0.55) continue;
      p.set(x, h + 0.03, z); e.set((rnd() - 0.5) * 0.4, rnd() * 6.28, (rnd() - 0.5) * 0.4); q.setFromEuler(e); s.setScalar(0.8 + rnd() * 1.1); m4.compose(p, q, s);
      shells.setMatrixAt(n, m4); shells.setColorAt(n, c.setHex(sc[Math.floor(rnd() * sc.length)])); n++;
    }
    done(shells, n, 1); }

  // warm light inside the ruins: hanging lanterns under the first-ring arches, and braziers on the plazas
  const lanternMat = new THREE.MeshStandardMaterial({ color: 0xffa13a, emissive: 0xff9a2e, emissiveIntensity: 2.4 });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x2a2420, roughness: 0.7, metalness: 0.5 });
  const addLantern = (x, y, z, chain) => {
    const chainM = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, chain, 4), ironMat); chainM.position.set(x, y + chain / 2, z);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.1, 0.3, 6), lanternMat); body.position.set(x, y, z);
    const lid = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.12, 6), ironMat); lid.position.set(x, y + 0.2, z);
    const glow = glowSprite(THREE, 0xffa13a, 2.4, 0.55); glow.position.set(x, y, z);
    for (const m of [chainM, body, lid, glow]) add(m);
    const ph = rnd() * 6; forestTicks.push(() => { const t = performance.now() * 0.004 + ph; glow.material.opacity = 0.5 + Math.sin(t) * 0.07 + Math.sin(t * 2.3) * 0.04; });
  };
  for (const ap of archPos) addLantern(ap.x, ap.y + 3.7, ap.z, 0.9);
  for (let i = 0; i < 4; i++) {
    const f = free(2, 40, 2.4); if (!f) continue;
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.18, 0.25, 10), ironMat); bowl.position.set(f.x, f.h + 0.95, f.z);
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.95, 6), ironMat); stand.position.set(f.x, f.h + 0.47, f.z);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.55, 7), new THREE.MeshBasicMaterial({ color: 0xff8a22, toneMapped: false })); flame.material.color.setRGB(2.4, 0.95, 0.2); flame.position.set(f.x, f.h + 1.3, f.z);
    const glow = glowSprite(THREE, 0xff8a22, 4.2, 0.6); glow.position.set(f.x, f.h + 1.3, f.z);
    for (const m of [bowl, stand, flame, glow]) add(m);
    contact.push([f.x, f.h, f.z, 0.7, 0.7, 0, 0.5]);
    const ph = rnd() * 6; forestTicks.push(() => { const t = performance.now() * 0.009 + ph, k = 1 + Math.sin(t) * 0.12 + Math.sin(t * 2.7) * 0.08; flame.scale.set(1, k, 1); glow.material.opacity = 0.5 + (k - 1) * 1.4; });
  }

  // golden dust motes hanging in the low sun
  const MOTES = 320, mb = new Float32Array(MOTES * 3), ms = new Float32Array(MOTES);
  for (let i = 0; i < MOTES; i++) { mb[i * 3] = Math.random() * 44; mb[i * 3 + 1] = Math.random() * 12; mb[i * 3 + 2] = Math.random() * 44; ms[i] = Math.random() * 6.28; }
  const mg = new THREE.BufferGeometry(); mg.setAttribute("position", new THREE.BufferAttribute(mb, 3)); mg.setAttribute("aSeed", new THREE.BufferAttribute(ms, 1));
  const mcam = { value: new THREE.Vector3() };
  const motes = new THREE.Points(mg, new THREE.ShaderMaterial({
    uniforms: { uTime: atmoTime, uCam: mcam, uLight: atmoLight },
    vertexShader: "attribute float aSeed; uniform float uTime; uniform vec3 uCam; uniform float uLight; varying float vA;" +
      "void main(){ vec3 p = position + vec3(uTime * 0.35, sin(uTime * 0.4 + aSeed) * 0.6, uTime * 0.12) + vec3(sin(uTime * 0.3 + aSeed) * 1.2, 0.0, cos(uTime * 0.25 + aSeed) * 1.2);" +
      "p.xz = mod(p.xz - uCam.xz, 44.0) - 22.0; p.y = mod(p.y, 12.0) - 3.0; vec4 mv = viewMatrix * vec4(p.x + uCam.x, uCam.y + p.y, p.z + uCam.z, 1.0); gl_Position = projectionMatrix * mv;" +
      "gl_PointSize = clamp(70.0 / -mv.z, 1.5, 5.5); vA = (1.0 - smoothstep(10.0, 22.0, length(p.xz))) * 0.55 * smoothstep(0.15, 0.6, uLight); }",
    fragmentShader: "varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(1.0, 0.82, 0.5, vA * smoothstep(0.5, 0.05, d)); }",
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  motes.frustumCulled = false; motes.renderOrder = 3; add(motes);
  forestTicks.push((dt, cam) => { mcam.value.copy(cam.position); });
}

// ── Contact shadows: cheap baked "ambient occlusion" blobs under trees, pillars, props (a full-screen SSAO pass is too heavy for an iGPU) ──
function buildContactShadows(ctx, H) {
  const { THREE, scene } = ctx;
  if (contactMesh) { scene.remove(contactMesh); contactMesh.geometry.dispose(); contactMesh.material.map.dispose(); contactMesh.material.dispose(); contactMesh = null; }
  const list = H.contact; if (!list.length) return;
  const cv = document.createElement("canvas"); cv.width = cv.height = 64;
  const g = cv.getContext("2d"), rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  rg.addColorStop(0, "rgba(0,0,0,0.62)"); rg.addColorStop(0.55, "rgba(0,0,0,0.3)"); rg.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const m = new THREE.InstancedMesh(geo, mat, list.length); m.frustumCulled = false; m.renderOrder = 1;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
  list.forEach(([x, y, z, rx, rz, yaw, a], i) => { p.set(x, y + 0.045, z); e.set(0, yaw || 0, 0); q.setFromEuler(e); s.set(rx * 2, 1, rz * 2); m4.compose(p, q, s); m.setMatrixAt(i, m4); });
  m.instanceMatrix.needsUpdate = true; m.visible = qLevelName !== "low";
  scene.add(m); contactMesh = m;
}
let qLevelName = "high";
const PHONE = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches; // phones / tablets: cheaper rendering (pixel ratio, shadow map, no bloom), but the SAME forest as on a big screen
const plantLevel = () => qLevelName;

// ── Global polish: light colour grading + vignette, and the Low / Medium / High quality switch ──
export function installPolish(ctx) {
  const { THREE, renderer, composer, bloomPass, scene, sun, scatter, ShaderPass } = ctx;
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uVig: { value: 0.3 }, uSat: { value: 1.08 }, uCon: { value: 1.06 }, uShadow: { value: new THREE.Vector3(0, 0.012, 0.012) }, uHigh: { value: new THREE.Vector3(0.012, 0.008, 0) } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "uniform sampler2D tDiffuse; uniform float uVig, uSat, uCon; uniform vec3 uShadow, uHigh; varying vec2 vUv;" +
      "void main(){ vec4 t = texture2D(tDiffuse, vUv); vec3 c = t.rgb; float l = dot(c, vec3(0.2126, 0.7152, 0.0722));" +
      "c = mix(vec3(l), c, uSat); c = (c - 0.18) * uCon + 0.18; c += uShadow * (1.0 - smoothstep(0.0, 0.5, l)) + uHigh * smoothstep(0.4, 1.4, l);" +
      "float d = distance(vUv, vec2(0.5)); c *= 1.0 - uVig * smoothstep(0.38, 0.9, d); gl_FragColor = vec4(max(c, 0.0), t.a); }",
  });
  composer.insertPass(grade, composer.passes.length - 1); // just before the output / tone-mapping pass
  const LEVELS = {
    low:    { pr: 1,    shadow: 0,    bloom: false, grade: false, k: 0.3,  contact: false, clouds: false },
    medium: { pr: 1.25, shadow: 1024, bloom: true,  grade: true,  k: 0.65, contact: true,  clouds: true },
    high:   { pr: 1.5,  shadow: 2048, bloom: true,  grade: true,  k: 1,    contact: true,  clouds: true },
  };
  // Phone tiers set the pixel cap, shadows, anti-aliasing, vegetation and draw distance. A phone starts at its detected tier and steps down if it stays below 45 fps.
  const PH = {
    low:    { cap: 1.5, shadow: 0,    msaa: 2, k: 0.3,  grade: false, clouds: false, far: 240, cull: 110 },
    medium: { cap: 2,   shadow: 512,  msaa: 4, k: 0.5,  grade: true,  clouds: false, far: 320, cull: 140 },
    high:   { cap: 2,   shadow: 1024, msaa: 4, k: 0.65, grade: true,  clouds: true,  far: 400, cull: 180 },
  };
  // "Light" mode on the low tier: no anti-aliasing samples or shadows, less vegetation, a nearer cut-off for small far objects, and a lower pixel cap on Android. The forest itself is the same.
  const PH_LITE = { cap: 1.25, shadow: 0, msaa: 0, k: 0.2, grade: false, clouds: false, far: 240, cull: 105 };
  const QKEY = PHONE ? "castaway.quality.phone.v1" : "castaway.quality.v5"; // (phones used to save "low" under the old key: that is ignored now; computers: a "low" saved by an old automatic step-down is ignored, they start on High)
  let current = null, cullDist = 0;
  function setQuality(name, noSave) { // noSave: the automatic step-down for a slow frame rate must not become the saved choice
    if (!LEVELS[name]) name = PHONE ? (ctx.tier || "medium") : "medium";
    const L = LEVELS[name], P = PHONE ? (name === "low" && ctx.lite && ctx.lite() ? PH_LITE : PH[name]) : null; current = name; qLevelName = name;
    const pr = Math.min(window.devicePixelRatio || 1, PHONE ? P.cap * (ctx.scale ? ctx.scale() : 1) : L.pr); // phones: up to 2 pixels per CSS pixel (1.5 on the low tier); ctx.scale (0.75 - 1): only when even the low tier is too slow
    renderer.setPixelRatio(pr); composer.setPixelRatio(pr); composer.setSize(innerWidth, innerHeight);
    const ms = renderer.capabilities.isWebGL2 && P ? P.msaa : 0; // (computers: no extra anti-aliasing samples, as before: the picture and the speed are the same as they always were)
    for (const rt of [composer.renderTarget1, composer.renderTarget2]) if (rt.samples !== ms) { rt.samples = ms; rt.dispose(); } // (re-created at the next frame)
    const dt_ = P && ctx.detail ? Math.min(3, ctx.detail() | 0) : 0; // (a phone that is still too slow on the low tier: every step simplifies the scenery a little, never the sharpness of the picture)
    if (P) { ctx.camera.far = P.far; ctx.camera.updateProjectionMatrix(); cullDist = Math.max(45, P.cull * (1 - 0.22 * dt_)); } else cullDist = 0;
    const wasShadow = renderer.shadowMap.enabled;
    const shadowSize = P ? P.shadow : L.shadow, shadowOn = shadowSize > 0;
    renderer.shadowMap.enabled = shadowOn; sun.castShadow = shadowOn;
    { const h = P ? 32 : 50, c = sun.shadow.camera; if (c.right !== h) { c.left = -h; c.right = h; c.top = h; c.bottom = -h; c.updateProjectionMatrix(); } } // phones: a tighter shadow box (fewer things drawn into the shadow map, and a sharper shadow for the same map size)
    if (shadowOn && sun.shadow.mapSize.x !== shadowSize) { sun.shadow.mapSize.set(shadowSize, shadowSize); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
    if (P && shadowOn) scene.traverse((o) => { // phones: only big things cast a shadow (trees, buildings, characters); the small ones (rocks, logs, bushes) would double the draw calls for a shadow nobody sees
      if (!o.isMesh || !o.castShadow || o.isInstancedMesh || o.isSkinnedMesh || !o.geometry) return;
      const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
      if (g.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis() < 1.2) o.castShadow = false;
    });
    if (wasShadow !== renderer.shadowMap.enabled) scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.needsUpdate = true; }); });
    bloomPass.enabled = L.bloom && !PHONE; grade.enabled = P ? P.grade : L.grade; groundQ.value = name === "low" ? 0 : 1; // bloom is several full-screen blur passes: off on phones
    qK = (P ? P.k * (1 - 0.3 * dt_) : L.k); applyQK(); if (scatter) scatter.low = name === "low"; if (ctx.applyScatterDetail) ctx.applyScatterDetail();
    if (contactMesh) contactMesh.visible = !PHONE && L.contact; if (cloudsMesh) cloudsMesh.visible = P ? P.clouds : L.clouds;
    if (!noSave) try { localStorage.setItem(QKEY, name); } catch { /* storage unavailable */ }
    for (const n of ["low", "medium", "high"]) { const b = document.getElementById("qual" + n[0].toUpperCase() + n.slice(1)); if (b) b.classList.toggle("selected", n === name); }
  }
  function setMap(mapId) { // map-specific grading
    if (mapId === "ruins") { grade.uniforms.uShadow.value.set(0.012, 0.004, 0.016); grade.uniforms.uHigh.value.set(0.02, 0.012, -0.004); grade.uniforms.uVig.value = 0.32; grade.uniforms.uSat.value = 0.97; }
    else { grade.uniforms.uShadow.value.set(0, 0.012, 0.014); grade.uniforms.uHigh.value.set(0.012, 0.008, 0); grade.uniforms.uVig.value = 0.3; grade.uniforms.uSat.value = 1.08; }
  }
  // optional FPS readout: add ?fps to the address
  if (/[?&]fps\b/.test(location.search)) {
    const el = document.createElement("div"); el.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:99;font:12px monospace;color:#9f9;background:rgba(0,0,0,.55);padding:3px 6px;border-radius:4px;pointer-events:none";
    document.body.appendChild(el); let n = 0, t0 = performance.now();
    const loop = () => { n++; const t = performance.now(); if (t - t0 >= 500) { el.textContent = Math.round(n * 1000 / (t - t0)) + " fps (" + current + ")"; n = 0; t0 = t; } requestAnimationFrame(loop); }; loop();
  }
  // debug: ?shot=x,y,z,lookX,lookY,lookZ renders from a fixed camera (used for screenshots)
  const sm = /[?&]shot=([-0-9.,]+)/.exec(location.search);
  if (sm) { const v = sm[1].split(",").map(Number), orig = renderer.render.bind(renderer); renderer.render = (sc, cam) => { if (cam === ctx.camera) { cam.position.set(v[0], v[1], v[2]); cam.lookAt(v[3], v[4], v[5]); cam.updateMatrixWorld(); } orig(sc, cam); }; }
  let saved = null; try { saved = localStorage.getItem(QKEY); } catch { /* ignore */ }
  const androidWeakDefault = PHONE && /android/i.test(navigator.userAgent) && ctx.tier === "low";
  setQuality(androidWeakDefault ? "low" : LEVELS[saved] ? saved : PHONE ? (ctx.tier || "medium") : "high"); // weak Android phones start on Low even if an older session saved Medium
  polishApi = { setQuality, setMap, get level() { return current; }, get cullDistance() { return cullDist; } };
  return polishApi;
}


// ── Life in the scene: birds, butterflies, falling leaves (all animated on the GPU, one draw call each) ──
const globalTicks = [];  // per-frame callbacks that run on every map
let lightRefs = null;    // sun / hemisphere light and their daytime base colours (for golden-hour tinting)
let curMap = "forest";
function makeFlyers(THREE, scene, o) {
  // o: { count, tris (array of 3-vertex arrays), color(i), shader pieces }
  const base = new THREE.BufferGeometry();
  const pos = []; for (const tri of o.tris) for (const v of tri) pos.push(...v);
  base.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const g = new THREE.InstancedBufferGeometry(); g.index = null; g.setAttribute("position", base.attributes.position); g.instanceCount = o.count;
  const seeds = new Float32Array(o.count), cols = new Float32Array(o.count * 3), c = new THREE.Color();
  for (let i = 0; i < o.count; i++) { seeds[i] = (i + Math.random() * 0.9) / o.count; o.color(c, i); cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; }
  g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 1)); g.setAttribute("aColor", new THREE.InstancedBufferAttribute(cols, 3));
  const camU = { value: new THREE.Vector3() };
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: atmoTime, uCam: camU, uLight: atmoLight },
    vertexShader: "attribute float aSeed; attribute vec3 aColor; uniform float uTime; uniform vec3 uCam; uniform float uLight; varying vec3 vC; varying float vA;\n" + o.vertex,
    fragmentShader: "varying vec3 vC; varying float vA; uniform float uLight; void main(){ if (vA < 0.01) discard; gl_FragColor = vec4(vC * (" + (o.nightDim || "0.3 + 0.7 * uLight") + "), vA); }",
    transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false,
  });
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 2; scene.add(m);
  return { mesh: m, camU };
}
function addBirds(THREE, scene) {
  const f = makeFlyers(THREE, scene, {
    count: 7,
    tris: [[[0, 0, 0.18], [-0.8, 0, -0.05], [0, 0, -0.18]], [[0, 0, 0.18], [0.8, 0, -0.05], [0, 0, -0.18]]],
    color: (c) => c.setRGB(0.05, 0.05, 0.06),
    nightDim: "1.0",
    vertex: `void main(){
      float t = uTime, a = t * (0.04 + fract(aSeed * 7.0) * 0.04) + aSeed * 6.28, R = 28.0 + fract(aSeed * 13.0) * 32.0, H = 34.0 + fract(aSeed * 5.0) * 22.0;
      vec3 c = vec3(sin(aSeed * 31.0) * 10.0, H + sin(t * 0.3 + aSeed * 9.0) * 2.0, cos(aSeed * 17.0) * 10.0);
      vec3 w = c + vec3(cos(a) * R, 0.0, sin(a) * R);
      float th = -a, cs = cos(th), sn = sin(th);
      vec3 l = position * 2.4; l.y += abs(l.x) * sin(t * 6.0 + aSeed * 40.0) * 0.45;
      vec3 r = vec3(l.x * cs + l.z * sn, l.y, -l.x * sn + l.z * cs);
      gl_Position = projectionMatrix * viewMatrix * vec4(w + r, 1.0);
      vC = aColor; vA = smoothstep(0.35, 0.7, uLight) * 0.9;
    }`,
  });
  return f;
}
function addButterfliesAndLeaves(THREE, scene, extras) {
  const wing = [[[0, 0, 0], [-0.09, 0, 0.06], [-0.09, 0, -0.05]], [[0, 0, 0], [0.09, 0, 0.06], [0.09, 0, -0.05]]];
  const bf = makeFlyers(THREE, scene, {
    count: 16, tris: wing,
    color: (c, i) => c.setHex([0xffd23f, 0xf4f4f4, 0xff8a3d, 0x7fd0ff, 0xffb3d1][i % 5]),
    nightDim: "1.0",
    vertex: `void main(){
      float t = uTime;
      vec3 b = vec3(fract(aSeed * 7.13), fract(aSeed * 3.77), fract(aSeed * 11.31)) * 40.0;
      vec2 xz = b.xz + vec2(sin(t * 0.3 + aSeed * 6.0) * 3.0 + t * 0.25, cos(t * 0.27 + aSeed * 4.0) * 3.0);
      xz = mod(xz - uCam.xz, 40.0) - 20.0;
      float y = uCam.y - 2.4 + 0.8 + fract(aSeed * 5.0) * 1.2 + sin(t * 0.9 + aSeed * 9.0) * 0.35;
      float ang = aSeed * 6.28 + t * 0.6, cs = cos(ang), sn = sin(ang);
      vec3 l = position * 1.0; l.y += abs(l.x) * sin(t * 16.0 + aSeed * 20.0) * 1.3;
      vec3 r = vec3(l.x * cs + l.z * sn, l.y, -l.x * sn + l.z * cs);
      gl_Position = projectionMatrix * viewMatrix * vec4(vec3(xz.x + uCam.x, y, xz.y + uCam.z) + r, 1.0);
      vC = aColor; vA = (1.0 - smoothstep(12.0, 20.0, length(xz))) * smoothstep(0.35, 0.7, uLight);
    }`,
  });
  const leaf = [[[-0.05, 0, -0.035], [0.05, 0, -0.035], [0, 0, 0.05]], [[-0.05, 0, -0.035], [0.05, 0, -0.035], [0, 0, -0.07]]];
  const lc = [0x4f8a38, 0x6aa045, 0xa8a03a, 0xc28a2f, 0x8a5a2a];
  const lf = makeFlyers(THREE, scene, {
    count: 70, tris: leaf,
    color: (c, i) => c.setHex(lc[i % lc.length]),
    vertex: `void main(){
      float t = uTime;
      vec3 b = vec3(fract(aSeed * 7.13), fract(aSeed * 3.77), fract(aSeed * 11.31)) * 40.0;
      vec2 xz = b.xz + vec2(sin(t * 0.8 + aSeed * 30.0) * 0.9 + t * 0.35, cos(t * 0.7 + aSeed * 20.0) * 0.9);
      xz = mod(xz - uCam.xz, 40.0) - 20.0;
      float y = uCam.y - 3.0 + mod(b.y * 0.23 - t * (0.35 + fract(aSeed * 9.0) * 0.3), 9.0);
      float ang = t * (1.0 + fract(aSeed * 4.0)) + aSeed * 40.0, cs = cos(ang), sn = sin(ang);
      vec3 l = position; float tilt = sin(t * 2.0 + aSeed * 50.0) * 0.8; l = vec3(l.x, l.z * sin(tilt), l.z * cos(tilt)) * 1.0 + vec3(0.0, 0.0, 0.0); l.x = position.x;
      vec3 r = vec3(l.x * cs + l.z * sn, l.y, -l.x * sn + l.z * cs);
      gl_Position = projectionMatrix * viewMatrix * vec4(vec3(xz.x + uCam.x, y, xz.y + uCam.z) + r, 1.0);
      vC = aColor; vA = (1.0 - smoothstep(10.0, 20.0, length(xz))) * 0.9;
    }`,
  });
  extras.push(bf.mesh, lf.mesh);
  forestTicks.push((dt, cam) => { bf.camU.value.copy(cam.position); lf.camU.value.copy(cam.position); });
}

// ── Forest ground details: leaf litter, stumps, mossy boulders; pond edges with cattails, lily pads and stones ──
function buildForestDetails(ctx, H, slopeAt) {
  const { THREE, scene, islandHeight, pathFactor, fbm, smooth01 } = ctx;
  const { rnd, nearObject, m4, q, e, p, s, c, extras, contact } = H;
  const add = (m) => { scene.add(m); extras.push(m); return m; };
  const finish = (m, n, floorK = 0.3) => { m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; add(m); regQ(m, n, floorK); };

  // leaf litter: flat scraps on the forest floor under the groves
  const LIT = Math.round(1600 * BALANCE.map.scale), litter = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.2, 0.13).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, side: THREE.DoubleSide }), LIT);
  litter.frustumCulled = false; litter.receiveShadow = true;
  const lcols = [0x8a5a2a, 0xa8742f, 0x6d4a22, 0x7a8a3a, 0x9a6a30];
  let nl = 0;
  for (let t = 0; nl < LIT && t < LIT * 12; t++) {
    const a = rnd() * 6.28, r = 3 + Math.sqrt(rnd()) * 63 * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
    if (h < 0.8 || pathFactor(x, z) > 0.3 || groveAt(ctx, x, z) < 0.35) continue;
    for (let k = 0; k < 4 && nl < LIT; k++) {
      const px = x + (rnd() - 0.5) * 1.8, pz = z + (rnd() - 0.5) * 1.8, sc = 0.7 + rnd() * 0.9;
      p.set(px, islandHeight(px, pz) + 0.03, pz); e.set((rnd() - 0.5) * 0.3, rnd() * 6.28, (rnd() - 0.5) * 0.3); q.setFromEuler(e); s.setScalar(sc); m4.compose(p, q, s);
      litter.setMatrixAt(nl, m4); litter.setColorAt(nl, c.setHex(lcols[Math.floor(rnd() * lcols.length)]).multiplyScalar(0.8 + rnd() * 0.4)); nl++;
    }
  }
  finish(litter, nl, 0.2);

  // stumps with visible growth rings
  const stumpGeo = bakeColors(THREE, new THREE.CylinderGeometry(0.3, 0.4, 0.5, 10).translate(0, 0.25, 0), (cc, px, py, pz, ny) => {
    if (ny > 0.9) { const r = Math.hypot(px, pz); cc.setHex(0xb8956a).multiplyScalar(0.8 + 0.2 * Math.sin(r * 38)); } else cc.setHex(0x4a3826).multiplyScalar(0.75 + _hv(px * 8, py * 2, pz * 8) * 0.4);
  });
  const stumps = new THREE.InstancedMesh(stumpGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), 10);
  stumps.frustumCulled = false; stumps.castShadow = true; stumps.receiveShadow = true;
  let ns = 0;
  for (let t = 0; ns < 10 && t < 4000; t++) {
    const a = rnd() * 6.28, r = 6 + Math.sqrt(rnd()) * 58, x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
    if (h < 0.9 || pathFactor(x, z) > 0.2 || groveAt(ctx, x, z) < 0.3 || nearObject(x, z, 2.5) || slopeAt(x, z, h) > 0.6) continue;
    const sc = 0.8 + rnd() * 0.9; p.set(x, h - 0.05, z); e.set(0, rnd() * 6.28, 0); q.setFromEuler(e); s.set(sc, sc * (0.7 + rnd() * 0.8), sc); m4.compose(p, q, s);
    stumps.setMatrixAt(ns++, m4); contact.push([x, h, z, 0.6 * sc, 0.6 * sc, 0, 0.5]);
  }
  stumps.count = ns; stumps.instanceMatrix.needsUpdate = true; add(stumps);

  // mossy boulders
  const bg = new THREE.SphereGeometry(0.5, 9, 7), bp = bg.attributes.position;
  for (let i = 0; i < bp.count; i++) { const k = 1 + (_hv(bp.getX(i) * 4, bp.getY(i) * 4, bp.getZ(i) * 4) - 0.5) * 0.45; bp.setXYZ(i, bp.getX(i) * k, bp.getY(i) * k * 0.8, bp.getZ(i) * k); }
  bg.computeVertexNormals();
  bakeColors(THREE, bg, (cc, px, py, pz, ny) => { cc.setHex(0x5f5c55).multiplyScalar(0.75 + _hv(px * 6, py * 6, pz * 6) * 0.3); if (ny > 0.35) cc.lerp(new THREE.Color(0x4d6e38), Math.min(0.85, (ny - 0.35) * 1.4)); });
  const boulders = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), 16);
  boulders.frustumCulled = false; boulders.castShadow = true; boulders.receiveShadow = true;
  let nb = 0;
  for (let t = 0; nb < 16 && t < 4000; t++) {
    const a = rnd() * 6.28, r = 8 + Math.sqrt(rnd()) * 56, x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
    if (h < 0.9 || pathFactor(x, z) > 0.2 || nearObject(x, z, 3.0)) continue;
    const sc = 1.0 + rnd() * rnd() * 2.4; p.set(x, h + sc * 0.12, z); e.set((rnd() - 0.5) * 0.3, rnd() * 6.28, (rnd() - 0.5) * 0.3); q.setFromEuler(e); s.set(sc * (0.9 + rnd() * 0.5), sc * (0.7 + rnd() * 0.4), sc * (0.9 + rnd() * 0.5)); m4.compose(p, q, s);
    boulders.setMatrixAt(nb++, m4); contact.push([x, h, z, sc * 0.8, sc * 0.8, 0, 0.5]);
  }
  boulders.count = nb; boulders.instanceMatrix.needsUpdate = true; add(boulders);

  // ponds: stones round the rim, cattails, lily pads and the odd lotus flower
  const ponds = (ctx.nodes || []).filter((n) => n.type === "water");
  const reedGeo = mergeGeos(THREE, [
    bakeColors(THREE, new THREE.CylinderGeometry(0.008, 0.016, 1.4, 4).translate(0, 0.7, 0), (cc, px, py) => cc.setHex(0x5b7d34).multiplyScalar(0.7 + py * 0.25)),
    bakeColors(THREE, new THREE.CylinderGeometry(0.04, 0.04, 0.24, 6).translate(0, 1.38, 0), (cc) => cc.setHex(0x4a2f1c)),
  ]);
  const reeds = new THREE.InstancedMesh(reedGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), ponds.length * 22 + 1);
  const padGeo = new THREE.CircleGeometry(0.24, 12, 0.3, Math.PI * 2 - 0.6).rotateX(-Math.PI / 2);
  const pads = new THREE.InstancedMesh(padGeo, new THREE.MeshStandardMaterial({ color: 0x3f8a3a, roughness: 0.6, side: THREE.DoubleSide }), ponds.length * 8 + 1);
  const lotus = new THREE.InstancedMesh(new THREE.ConeGeometry(0.1, 0.16, 7).translate(0, 0.08, 0), new THREE.MeshStandardMaterial({ color: 0xffd6ea, emissive: 0x442233, roughness: 0.5 }), ponds.length + 1);
  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.2, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), ponds.length * 12 + 1);
  for (const m of [reeds, pads, lotus, rocks]) { m.frustumCulled = false; m.receiveShadow = true; }
  let nr = 0, np = 0, nlo = 0, nro = 0;
  for (const pond of ponds) {
    const px = pond.pos.x, pz = pond.pos.z, py = pond.mesh.position.y;
    for (let i = 0; i < 12; i++) { // rim stones
      const a = (i / 12) * 6.28 + rnd() * 0.4, r = 1.45 + rnd() * 0.35, x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r, sc = 0.7 + rnd() * 1.0;
      p.set(x, islandHeight(x, z) + 0.05 * sc, z); e.set(rnd() * 3, rnd() * 6, rnd() * 3); q.setFromEuler(e); s.set(sc, sc * 0.7, sc); m4.compose(p, q, s);
      rocks.setMatrixAt(nro, m4); rocks.setColorAt(nro++, c.setHex(0x5f5c54).multiplyScalar(0.8 + rnd() * 0.4));
    }
    for (let i = 0; i < 22; i++) { // cattail clumps on the outside, leaving a gap on the player's side is not needed: they are thin
      const a = rnd() * 6.28, r = 1.9 + rnd() * 0.9, x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r, sc = 0.7 + rnd() * 0.7;
      p.set(x, islandHeight(x, z) - 0.02, z); e.set((rnd() - 0.5) * 0.25, rnd() * 6.28, (rnd() - 0.5) * 0.25); q.setFromEuler(e); s.set(1, sc, 1); m4.compose(p, q, s);
      reeds.setMatrixAt(nr++, m4);
    }
    for (let i = 0; i < 8; i++) { // lily pads floating on the water
      const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 1.05, sc = 0.7 + rnd() * 0.6;
      p.set(px + Math.cos(a) * r, py + 0.135, pz + Math.sin(a) * r); e.set(0, rnd() * 6.28, 0); q.setFromEuler(e); s.setScalar(sc); m4.compose(p, q, s);
      pads.setMatrixAt(np, m4); pads.setColorAt(np++, c.setHex(0x3f8a3a).multiplyScalar(0.8 + rnd() * 0.4));
    }
    if (rnd() < 0.7) { p.set(px + (rnd() - 0.5) * 1.2, py + 0.135, pz + (rnd() - 0.5) * 1.2); q.identity(); s.setScalar(1); m4.compose(p, q, s); lotus.setMatrixAt(nlo++, m4); }
  }
  for (const [m, n] of [[reeds, nr], [pads, np], [lotus, nlo], [rocks, nro]]) { m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; add(m); }

  // nicer pond water: smooth round surface, shallow turquoise rim fading to deep blue, drifting ripples, sun glint, soft foam edge, muddy bank
  const PW = { uTime: atmoTime, uLight: atmoLight, uSun: { value: new THREE.Vector3(0.3, 0.8, 0.2) }, uSky: { value: new THREE.Color(0x8fc6ff) }, uFogColor: { value: new THREE.Color(0x9fd1ff) }, uFogDensity: { value: 0.01 } };
  const pondMat = new THREE.ShaderMaterial({
    uniforms: PW, transparent: true, depthWrite: false,
    vertexShader: "varying vec3 vW; varying vec2 vL; void main(){ vL = position.xz; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
    fragmentShader: `
      varying vec3 vW; varying vec2 vL; uniform float uTime, uLight, uFogDensity; uniform vec3 uSun, uSky, uFogColor;
      float hs(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hs(i), hs(i + vec2(1.0, 0.0)), f.x), mix(hs(i + vec2(0.0, 1.0)), hs(i + vec2(1.0, 1.0)), f.x), f.y); }
      void main(){
        float r = length(vL) / 1.38, t = uTime;
        vec2 p = vW.xz;
        float gx = cos(p.x * 3.1 + t * 1.4 + sin(p.y * 1.7)) * 0.7 + cos((p.x + p.y) * 5.3 - t * 2.1) * 0.35;
        float gz = cos(p.y * 3.3 + t * 1.2 + sin(p.x * 1.9)) * 0.7 + cos((p.x - p.y) * 4.7 + t * 1.8) * 0.35;
        float ring = sin(r * 22.0 - t * 2.2) * 0.5 * (1.0 - r) * (0.5 + 0.5 * sin(t * 0.6));   // slow ripples spreading from the middle
        vec3 N = normalize(vec3(-gx * 0.07 - ring * 0.05 * normalize(vL + 1e-4).x, 1.0, -gz * 0.07 - ring * 0.05 * normalize(vL + 1e-4).y));
        vec3 V = normalize(cameraPosition - vW);
        float fres = 0.05 + 0.95 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
        float deep = smoothstep(0.9, 0.2, r);
        vec3 col = mix(vec3(0.1, 0.55, 0.55), vec3(0.015, 0.12, 0.28), deep);
        col += vec3(0.05, 0.12, 0.1) * ns(p * 2.5 + t * 0.1) * (1.0 - deep);     // sandy glow in the shallows
        col = mix(col, uSky, fres * 0.5);
        vec3 H = normalize(normalize(uSun) + V); float nh = max(dot(N, H), 0.0);
        col += vec3(1.0, 0.92, 0.75) * (pow(nh, 160.0) * 1.8 + pow(nh, 22.0) * 0.1) * smoothstep(0.0, 0.2, normalize(uSun).y);
        float edge = smoothstep(0.92, 1.0, r) * (0.5 + 0.5 * ns(p * 6.0 + t * 0.4));
        col = mix(col, vec3(0.9, 0.95, 0.92), edge * 0.45);
        col *= 0.2 + 0.8 * uLight;
        float alpha = mix(0.93, 0.62, smoothstep(0.55, 1.0, r)) * (1.0 - smoothstep(0.985, 1.0, r) * 0.0);
        float dist = length(cameraPosition - vW); float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        gl_FragColor = vec4(mix(col, uFogColor, fogF), alpha);
      }`,
  });
  const bankMat = new THREE.ShaderMaterial({
    uniforms: { uLight: atmoLight }, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: "varying vec2 vL; void main(){ vL = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "varying vec2 vL; uniform float uLight; void main(){ float r = length(vL); float a = smoothstep(2.15, 1.35, r) * 0.9; vec3 c = mix(vec3(0.16, 0.12, 0.08), vec3(0.09, 0.07, 0.05), smoothstep(1.9, 1.4, r)); gl_FragColor = vec4(c * (0.25 + 0.75 * uLight), a); }",
  });
  const surfGeo = new THREE.CircleGeometry(1.38, 48).rotateX(-Math.PI / 2), bankGeo = new THREE.CircleGeometry(2.15, 40).rotateX(-Math.PI / 2);
  for (const pond of ponds) {
    pond.mesh.traverse((o) => { if (o.isMesh) o.material.visible = false; }); // the old flat blue disc stays as the gameplay object, but is no longer drawn
    const bank = new THREE.Mesh(bankGeo, bankMat); bank.position.set(pond.pos.x, islandHeight(pond.pos.x, pond.pos.z) + 0.035, pond.pos.z); bank.renderOrder = 1; bank.frustumCulled = false; add(bank);
    const surf = new THREE.Mesh(surfGeo, pondMat); surf.position.set(pond.pos.x, pond.mesh.position.y + 0.082, pond.pos.z); surf.renderOrder = 2; surf.frustumCulled = false; add(surf);
  }
  const sd = new THREE.Vector3();
  forestTicks.push(() => {
    if (lightRefs) PW.uSun.value.copy(sd.copy(lightRefs.sun.position).sub(lightRefs.sun.target.position).normalize());
    if (scene.fog) { PW.uFogColor.value.copy(scene.fog.color); PW.uFogDensity.value = scene.fog.density; PW.uSky.value.copy(scene.fog.color).lerp(new THREE.Color(0x6fb4ff), 0.35); }
  });
}

// ── Lost Civilization: palms on the shore and sandstone boulders ──
function buildRuinsDetails(ctx, H) {
  const { THREE, scene, islandHeight, pathFactor } = ctx;
  const { rnd, nearObject, m4, q, e, p, s, c, extras, contact } = H;
  const add = (m) => { scene.add(m); extras.push(m); return m; };
  // palm: gently bent trunk + eight arching fronds
  const trunk = new THREE.CylinderGeometry(0.1, 0.19, 5, 7, 6).translate(0, 2.5, 0), tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) { const t = tp.getY(i) / 5; tp.setX(i, tp.getX(i) + t * t * 0.9); }
  trunk.computeVertexNormals();
  bakeColors(THREE, trunk, (cc, px, py) => cc.setHex(0x7a5c3a).multiplyScalar(0.7 + 0.25 * Math.abs(Math.sin(py * 7))));
  const fp = [], fn = [], fc = [], fi = [];
  for (let f = 0; f < 8; f++) {
    const a = (f / 8) * 6.28 + 0.2, dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx, base = fp.length / 3;
    for (let sgm = 0; sgm <= 5; sgm++) {
      const t = sgm / 5, r = t * 2.3, y = 5 + Math.sin(t * Math.PI * 0.9) * 0.9 - t * t * 1.3, w = 0.28 * Math.sin(Math.PI * (0.1 + t * 0.9)) + 0.02;
      for (const sd of [-1, 1]) { fp.push(0.9 + dx * r + px * w * sd, y - Math.abs(sd) * 0.06 * t, dz * r + pz * w * sd); fn.push(0, 1, 0); const v = 0.55 + t * 0.5; fc.push(v * 0.55, v, v * 0.45); }
    }
    for (let sgm = 0; sgm < 5; sgm++) { const i = base / 3 + sgm * 2; fi.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
  }
  const fronds = new THREE.BufferGeometry();
  fronds.setAttribute("position", new THREE.Float32BufferAttribute(fp, 3)); fronds.setAttribute("normal", new THREE.Float32BufferAttribute(fn, 3)); fronds.setAttribute("color", new THREE.Float32BufferAttribute(fc, 3)); fronds.setIndex(fi);
  const palmGeo = mergeGeos(THREE, [trunk, fronds]);
  const palms = new THREE.InstancedMesh(palmGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), 14);
  palms.frustumCulled = false; palms.castShadow = true; palms.receiveShadow = true;
  let n = 0;
  for (let t = 0; n < 14 && t < 3000; t++) {
    const a = rnd() * 6.28, r = (47 + rnd() * 15) * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
    if (h < 0.3 || h > 2.8 || nearObject(x, z, 3.0)) continue;
    const sc = 0.8 + rnd() * 0.5; p.set(x, h - 0.1, z); e.set(0, rnd() * 6.28, 0); q.setFromEuler(e); s.setScalar(sc); m4.compose(p, q, s);
    palms.setMatrixAt(n, m4); palms.setColorAt(n, c.setRGB(0.9 + rnd() * 0.2, 0.9 + rnd() * 0.2, 0.9 + rnd() * 0.15)); n++; contact.push([x, h, z, 0.9 * sc, 0.9 * sc, 0, 0.5]);
  }
  palms.count = n; palms.instanceMatrix.needsUpdate = true; if (palms.instanceColor) palms.instanceColor.needsUpdate = true; add(palms); regQ(palms, n, 0.6);

  // sandstone boulders
  const bg = new THREE.SphereGeometry(0.5, 9, 7), bp = bg.attributes.position;
  for (let i = 0; i < bp.count; i++) { const k = 1 + (_hv(bp.getX(i) * 4, bp.getY(i) * 4, bp.getZ(i) * 4) - 0.5) * 0.4; bp.setXYZ(i, bp.getX(i) * k, bp.getY(i) * k * 0.8, bp.getZ(i) * k); }
  bg.computeVertexNormals();
  bakeColors(THREE, bg, (cc, px, py, pz, ny) => { cc.setHex(0xb59d77).multiplyScalar(0.75 + _hv(px * 6, py * 6, pz * 6) * 0.35); if (ny > 0.5) cc.lerp(new THREE.Color(0xd9be82), Math.min(0.5, (ny - 0.5) * 0.9)); });
  const boulders = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), 18);
  boulders.frustumCulled = false; boulders.castShadow = true; boulders.receiveShadow = true;
  let nb = 0;
  for (let t = 0; nb < 18 && t < 4000; t++) {
    const a = rnd() * 6.28, r = (6 + Math.sqrt(rnd()) * 56) * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
    if (h < 0.9 || nearObject(x, z, 3.0)) continue;
    const dd = Math.hypot(x, z); let onWall = false; for (const B of R_BOUND) if (Math.abs(dd - B) < 2.5) onWall = true; if (onWall) continue;
    const sc = 0.9 + rnd() * rnd() * 2.0; p.set(x, h + sc * 0.1, z); e.set((rnd() - 0.5) * 0.3, rnd() * 6.28, (rnd() - 0.5) * 0.3); q.setFromEuler(e); s.set(sc * (0.9 + rnd() * 0.5), sc * (0.7 + rnd() * 0.4), sc * (0.9 + rnd() * 0.5)); m4.compose(p, q, s);
    boulders.setMatrixAt(nb++, m4); contact.push([x, h, z, sc * 0.8, sc * 0.8, 0, 0.5]);
  }
  boulders.count = nb; boulders.instanceMatrix.needsUpdate = true; add(boulders);
  buildDesertProps(ctx, H);
}

// ── Lost Civilization desert props: saguaro-style cacti, bleached dead trees, and sandstone stacks standing in the sea ──
function buildDesertProps(ctx, H) {
  const { THREE, scene, islandHeight } = ctx;
  const { rnd, nearObject, m4, q, e, p, s, c, extras, contact } = H;
  const MSc = BALANCE.map.scale;
  const add = (m) => { scene.add(m); extras.push(m); return m; };
  const spread = (name, geo, mat, count, place, tint) => { // one instanced mesh; place(i) -> [x, y, z, scale] or null
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true;
    let n = 0;
    for (let t = 0; n < count && t < count * 40; t++) {
      const spot = place(); if (!spot) continue;
      p.set(spot[0], spot[1], spot[2]); e.set((rnd() - 0.5) * 0.12, rnd() * 6.28, (rnd() - 0.5) * 0.12); q.setFromEuler(e); s.setScalar(spot[3]); m4.compose(p, q, s);
      mesh.setMatrixAt(n, m4); if (tint) mesh.setColorAt(n, tint(c)); n++;
      if (spot[4]) contact.push([spot[0], spot[1], spot[2], spot[3] * 0.6, spot[3] * 0.6, 0, 0.45]);
    }
    mesh.count = n; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    add(mesh); regQ(mesh, n, 0.5); return mesh;
  };
  const dry = (x, z, minH) => { const h = islandHeight(x, z); const dd = Math.hypot(x, z); if (h < minH || nearObject(x, z, 2.5)) return null; for (const Bd of R_BOUND) if (Math.abs(dd - Bd) < 2.6) return null; return h; };
  const ring = (a, b) => { const ang = rnd() * 6.28, r = (a + Math.sqrt(rnd()) * (b - a)) * MSc; return [Math.cos(ang) * r, Math.sin(ang) * r]; };

  // cactus: ribbed trunk with two arms and a rounded top
  const trunk = new THREE.CylinderGeometry(0.2, 0.26, 2.7, 9, 3).translate(0, 1.35, 0);
  const cap = new THREE.SphereGeometry(0.2, 9, 6).translate(0, 2.7, 0);
  const armH = (side, y, len) => new THREE.CylinderGeometry(0.13, 0.13, len, 8).rotateZ(Math.PI / 2).translate(side * (0.2 + len / 2), y, 0);
  const armV = (side, y, len, off) => new THREE.CylinderGeometry(0.12, 0.13, len, 8).translate(side * off, y + len / 2, 0);
  const armTop = (side, y, len, off) => new THREE.SphereGeometry(0.12, 8, 5).translate(side * off, y + len, 0);
  const cactusGeo = mergeGeos(THREE, [trunk, cap, armH(1, 1.35, 0.55), armV(1, 1.35, 0.9, 0.75), armTop(1, 1.35, 0.9, 0.75), armH(-1, 0.95, 0.45), armV(-1, 0.95, 0.65, 0.65), armTop(-1, 0.95, 0.65, 0.65)]
    .map((g) => bakeColors(THREE, g, (cc, px, py, pz) => { const a = Math.atan2(pz, px); cc.setHex(0x5a8447).multiplyScalar(0.8 + 0.3 * Math.abs(Math.sin(a * 6)) + _hv(px * 3, py * 3, pz * 3) * 0.1); })));
  spread("cacti", cactusGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), Math.round(26 * MSc * MSc), () => {
    const [x, z] = ring(8, 64); const h = dry(x, z, 0.5); return h === null ? null : [x, h - 0.05, z, 0.7 + rnd() * 0.9, true];
  }, (cc) => cc.setRGB(0.9 + rnd() * 0.2, 0.9 + rnd() * 0.15, 0.85 + rnd() * 0.15));

  // dead tree: a bleached, twisted trunk with a few bare branches
  const dt = [new THREE.CylinderGeometry(0.1, 0.22, 3.0, 7, 4).translate(0, 1.5, 0)];
  const tp0 = dt[0].attributes.position; for (let i = 0; i < tp0.count; i++) { const t = tp0.getY(i) / 3; tp0.setX(i, tp0.getX(i) + Math.sin(t * 4) * 0.25 * t); }
  dt[0].computeVertexNormals();
  for (const [y, rz, len, ry] of [[1.9, 0.9, 1.3, 0.3], [2.4, -0.8, 1.1, 1.9], [1.4, 1.0, 0.9, 3.6]]) {
    dt.push(new THREE.CylinderGeometry(0.04, 0.09, len, 5).translate(0, len / 2, 0).rotateZ(-rz).rotateY(ry).translate(0, y, 0));
  }
  const deadGeo = mergeGeos(THREE, dt.map((g) => bakeColors(THREE, g, (cc, px, py, pz) => cc.setHex(0x9b8a70).multiplyScalar(0.75 + _hv(px * 8, py * 4, pz * 8) * 0.35))));
  spread("deadtrees", deadGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), Math.round(14 * MSc * MSc), () => {
    const [x, z] = ring(10, 64); const h = dry(x, z, 0.4); return h === null ? null : [x, h - 0.05, z, 0.8 + rnd() * 0.8, true];
  }, null);

  // sandstone stacks in the sea around the island: layered red / ochre bands, a skyline instead of an empty horizon
  const bands = [0xb5683c, 0xd29a58, 0xa85a35, 0xdcae6e, 0xb06b3d];
  const stackParts = [];
  for (let i = 0; i < bands.length; i++) {
    const r0 = 1 - i * 0.06, r1 = 1 - (i + 1) * 0.06, g = new THREE.CylinderGeometry(r1 * 0.92, r0 * 0.98, 1, 11, 1).translate(0, i + 0.5, 0);
    const gp = g.attributes.position; for (let k = 0; k < gp.count; k++) { const j = 1 + (_hv(gp.getX(k) * 3, gp.getY(k) * 2, gp.getZ(k) * 3) - 0.5) * 0.28; gp.setX(k, gp.getX(k) * j); gp.setZ(k, gp.getZ(k) * j); }
    g.computeVertexNormals(); bakeColors(THREE, g, (cc, px, py, pz) => cc.setHex(bands[i]).multiplyScalar(0.8 + _hv(px * 5, py * 5, pz * 5) * 0.3)); stackParts.push(g);
  }
  const stackGeo = mergeGeos(THREE, stackParts);
  spread("stacks", stackGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), 12, () => {
    const ang = rnd() * 6.28, r = (66 + rnd() * 14) * MSc; const sc = 2.5 + rnd() * 4; return [Math.cos(ang) * r, -2, Math.sin(ang) * r, sc, false];
  }, null);
}

export function enhanceTerrain(ctx) {
  enhanceAtmosphere(ctx);
  setupWater(ctx);
  const { THREE, scene, island, islandHeight, pathFactor, fbm, smooth01, mapId, scatter } = ctx;
  for (const m of extras) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); m.dispose && m.dispose(); }
  extras.length = 0;
  disposeNearPlants(scene); disposeGrass(scene); disposeDebris(scene); disposeUndergrowth(scene);
  const ruins = mapId === "ruins";
  curMap = mapId;

  qReg.length = 0;
  if (ruins) gradeRuinsGround(ctx); else gradeForestGround(ctx);
  if (polishApi) polishApi.setMap(mapId);
  if (island && island.material) patchGround(island.material, ruins, THREE);

  // own RNG: never touches the game's seeded rnd()
  let seed = 90210;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();

  // keep tall grass and shrubs off gameplay objects so nothing is hidden or hard to see
  const keepClear = [];
  for (const o of [...(ctx.nodes || []), ...(ctx.artifacts || [])]) if (o.pos) keepClear.push(o.pos);
  for (const cs of ctx.campSpots || []) if (cs.pos) keepClear.push(cs.pos);
  if (ctx.extraClear) for (const pp of ctx.extraClear) keepClear.push(pp);
  const nearObject = (x, z, r) => { for (const k of keepClear) { const dx = k.x - x, dz = k.z - z; if (dx * dx + dz * dz < r * r) return true; } return false; };

  // lighting mood: warm sun, green bounce light from the grass (colours only; the day/night code still drives intensity)
  if (ctx.sun && ctx.hemi) {
    if (ruins) { ctx.sun.color.setHex(0xffd9a0); ctx.hemi.groundColor.setHex(0x6a4a2a); ctx.hemi.color.setHex(0xe6dcc8); }
    else { ctx.sun.color.setHex(0xffe8c2); ctx.hemi.groundColor.setHex(0x4a6a2a); ctx.hemi.color.setHex(0xbfdcff); }
    ctx.sun.shadow.radius = 3;
    if (lightRefs) { lightRefs.sunBase.copy(ctx.sun.color); lightRefs.hemiBase.copy(ctx.hemi.color); }
  }

  const greens = ruins ? [0x9a9058, 0x8b8450, 0xa89b63, 0x7d8148] : [0x23603a, 0x2c7040, 0x387f43, 0x2a6b55, 0x4a8f48, 0x5f9f4a];
  const timeU = { value: 0 };
  const grassMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeU;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace("#include <begin_vertex>", /* glsl */ `#include <begin_vertex>
        {
          vec3 wp = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
          float k = transformed.y * transformed.y * 1.6;
          float ph = uTime * 1.7 + wp.x * 0.35 + wp.z * 0.27;
          transformed.x += (sin(ph) * 0.07 + sin(ph * 2.3 + 1.3) * 0.025) * k;
          transformed.z += cos(ph * 0.8) * 0.045 * k;
        }`);
  };
  const clumpGeo = makeClumpGeometry(THREE);
  const layers = [];
  // one grass layer: `total` clumps, scale range, density threshold, minimum gap from gameplay objects
  const growGrass = (total, sMin, sMax, densMin, clearR, slopeMax) => {
    const mesh = new THREE.InstancedMesh(clumpGeo, grassMat, total);
    mesh.frustumCulled = false; mesh.receiveShadow = true;
    let n = 0;
    for (let tries = 0; n < total && tries < total * 10; tries++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 66 * BALANCE.map.scale;
      const x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
      if (h < 0.55 || pathFactor(x, z) > 0.3) continue;
      const dens = fbm(x * 0.1 + 21, z * 0.1 - 4);
      if (dens < densMin || rnd() > 0.35 + dens * 0.8) continue;
      const hx = islandHeight(x + 1, z) - h, hz = islandHeight(x, z + 1) - h;
      if (Math.hypot(hx, hz) > slopeMax) continue;
      if (clearR && nearObject(x, z, clearR)) continue;
      const sc = sMin + rnd() * (sMax - sMin);
      p.set(x, h - 0.02, z);
      e.set((rnd() - 0.5) * 0.2, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.2); q.setFromEuler(e);
      s.set(sc, sc * (0.8 + rnd() * 0.4), sc);
      m4.compose(p, q, s); mesh.setMatrixAt(n, m4);
      // sunlit yellow-green patches mixed with deep green, like the reference
      c.setHex(greens[Math.floor(rnd() * greens.length)]).multiplyScalar(0.85 + fbm(x * 0.2, z * 0.2) * 0.4);
      mesh.setColorAt(n, c);
      n++;
    }
    mesh.count = n; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    layers.push({ mesh, n });
    scene.add(mesh); extras.push(mesh);
  };
  growGrass(Math.round((ruins ? 2500 : 9000) * BALANCE.map.scale), 0.3, 0.6, ruins ? 0.5 : 0.18, 0, 0.75);          // short ground grass
  // (tall meadow grass layer removed: it looked too long)
  layers[0].mesh.onBeforeRender = () => {
    timeU.value = performance.now() / 1000;
    const k = qK;
    for (const l of layers) l.mesh.count = Math.floor(l.n * k);
  };

  if (!ruins) {
    // leafy shrubs: clusters of soft blobs, dark at the base and sunlit on top
    const blobs = [[0, 0.45, 0, 0.75, 0.55], [0.5, 0.35, 0.15, 0.5, 0.4], [-0.45, 0.35, -0.1, 0.55, 0.42], [0.1, 0.4, -0.5, 0.5, 0.4], [-0.1, 0.38, 0.5, 0.48, 0.38], [0.05, 0.85, 0.05, 0.45, 0.35]];
    const parts = blobs.map(([bx, by, bz, rx, ry]) => {
      const g = new THREE.IcosahedronGeometry(1, 1);
      g.scale(rx, ry, rx); g.translate(bx, by, bz);
      const pa = g.attributes.position, cols = [];
      for (let i = 0; i < pa.count; i++) { const t = Math.min(1, Math.max(0, pa.getY(i) / 1.1)); const v = 0.5 + t * 0.7; cols.push(v, v, v); }
      g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
      return g;
    });
    let tot = 0; for (const g of parts) tot += g.attributes.position.count;
    const P = new Float32Array(tot * 3), Cc = new Float32Array(tot * 3); let off = 0;
    for (const g of parts) { P.set(g.attributes.position.array, off * 3); Cc.set(g.attributes.color.array, off * 3); off += g.attributes.position.count; }
    const shrubGeo = new THREE.BufferGeometry();
    shrubGeo.setAttribute("position", new THREE.BufferAttribute(P, 3)); shrubGeo.setAttribute("color", new THREE.BufferAttribute(Cc, 3));
    shrubGeo.computeVertexNormals();
    const SHR = Math.round(60 * BALANCE.map.scale);
    const shrubs = new THREE.InstancedMesh(shrubGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), SHR);
    shrubs.frustumCulled = false; shrubs.castShadow = true; shrubs.receiveShadow = true;
    const shrubCols = [0x2f7a2c, 0x3f9235, 0x4f9a3a, 0x6aa83e, 0x2c6e30];
    let sn = 0;
    for (let tries = 0; sn < SHR && tries < 6000; tries++) {
      const a = rnd() * Math.PI * 2, r = 4 + Math.sqrt(rnd()) * 62 * BALANCE.map.scale;
      const x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
      if (h < 0.7 || pathFactor(x, z) > 0.2 || nearObject(x, z, 2.6)) continue;
      if (fbm(x * 0.08 - 13, z * 0.08 + 31) < 0.4) continue;
      const hx = islandHeight(x + 1, z) - h, hz = islandHeight(x, z + 1) - h;
      if (Math.hypot(hx, hz) > 0.6) continue;
      const sc = 0.7 + rnd() * rnd() * 1.4;
      p.set(x, h - 0.05, z); e.set(0, rnd() * 6.28, 0); q.setFromEuler(e);
      s.set(sc * (0.9 + rnd() * 0.3), sc * (0.8 + rnd() * 0.5), sc * (0.9 + rnd() * 0.3));
      m4.compose(p, q, s); shrubs.setMatrixAt(sn, m4);
      shrubs.setColorAt(sn, c.setHex(shrubCols[Math.floor(rnd() * shrubCols.length)]));
      sn++;
    }
    shrubs.count = sn; shrubs.instanceMatrix.needsUpdate = true; if (shrubs.instanceColor) shrubs.instanceColor.needsUpdate = true;
    scene.add(shrubs); extras.push(shrubs); regQ(shrubs, sn, 0.4);

    // tiny white and yellow wildflowers dotted through the grass
    const flowerN = Math.round(1800 * BALANCE.map.scale);
    const flowers = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.035, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, emissive: 0x555544 }), flowerN);
    flowers.frustumCulled = false;
    const fcols = [0xffffff, 0xffffff, 0xfff6d8, 0xffe27a, 0xf4b6d2];
    let fnn = 0;
    for (let tries = 0; fnn < flowerN && tries < flowerN * 12; tries++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 66 * BALANCE.map.scale;
      const x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
      if (h < 0.8 || pathFactor(x, z) > 0.25 || fbm(x * 0.14 + 70, z * 0.14 - 20) < 0.55) continue;
      for (let k = 0; k < 5 && fnn < flowerN; k++) {
        const fx = x + (rnd() - 0.5) * 1.6, fz = z + (rnd() - 0.5) * 1.6;
        p.set(fx, islandHeight(fx, fz) + 0.25 + rnd() * 0.3, fz); q.identity(); s.setScalar(0.8 + rnd() * 0.8);
        m4.compose(p, q, s); flowers.setMatrixAt(fnn, m4); flowers.setColorAt(fnn, c.setHex(fcols[Math.floor(rnd() * fcols.length)])); fnn++;
      }
    }
    flowers.count = fnn; flowers.instanceMatrix.needsUpdate = true; if (flowers.instanceColor) flowers.instanceColor.needsUpdate = true;
    scene.add(flowers); extras.push(flowers); regQ(flowers, fnn, 0.2);
  }


  const H = { rnd, nearObject, m4, q, e, p, s, c, extras, contact: [] };
  if (ruins) { buildRuins(ctx, H); buildRuinsDetails(ctx, H); }
  else {
    buildForest(ctx, H);
    setupNearPlants(ctx); // real grass tufts and ferns around the player (Whispering Forest only)
    setupUndergrowth(ctx, atmoTime); // leafy knee-high plants in loose clusters (models/shrub.glb)
    setupDebris(ctx); // fallen sticks, dead leaves and small stones on the forest floor (debris.js)
    setupGrass(ctx, atmoTime); // dense wind-blown meadow grass and wildflowers out to ~34 m (grass.js)
    addButterfliesAndLeaves(THREE, scene, extras);
    buildForestDetails(ctx, H, (x, z, hh) => Math.hypot(islandHeight(x + 1, z) - hh, islandHeight(x, z + 1) - hh));
  }

  // pebbles: tiny stones scattered over soil, paths and rocky ground
  const pebTotal = Math.round((ruins ? 1400 : 900) * BALANCE.map.scale);
  const pebbles = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.1, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), pebTotal);
  pebbles.frustumCulled = false; pebbles.receiveShadow = true;
  const stoneCols = [0x8a8a86, 0x9b9488, 0x76736d, 0xa39b88, 0x6d675c];
  let pn = 0;
  for (let tries = 0; pn < pebTotal && tries < pebTotal * 20; tries++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 66 * BALANCE.map.scale;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
    if (h < 0.25) continue;
    const rocky = Math.max(pathFactor(x, z), smooth01(0.6, 0.8, fbm(x * 0.3 + 50, z * 0.3 - 8)), ruins ? 0.5 : 0);
    if (rnd() > rocky * 0.9 + 0.04) continue;
    const sc = 0.35 + rnd() * rnd() * 1.1;
    p.set(x, h + 0.015, z); e.set(rnd() * 3, rnd() * 6, rnd() * 3); q.setFromEuler(e);
    s.set(sc * (0.9 + rnd() * 0.5), sc * (0.45 + rnd() * 0.3), sc * (0.9 + rnd() * 0.5));
    m4.compose(p, q, s); pebbles.setMatrixAt(pn, m4);
    pebbles.setColorAt(pn, c.setHex(stoneCols[Math.floor(rnd() * stoneCols.length)]));
    pn++;
  }
  pebbles.count = pn; pebbles.instanceMatrix.needsUpdate = true; if (pebbles.instanceColor) pebbles.instanceColor.needsUpdate = true;
  scene.add(pebbles); extras.push(pebbles); regQ(pebbles, pn, 0.3);
  buildContactShadows(ctx, H);
}

// ── Footsteps ───────────────────────────────────────────────────────────
// Footsteps: surface-aware step sounds (grass / dirt path / sand / rock / shallow water; walk vs sprint)
// plus footprints on the ground that fade away after a few seconds.
// Self-contained: client.js only calls footsteps.step(...) when a foot lands and footsteps.update(dt) every frame.

const SPRINT_PRINT_LIFE = 2, WALK_PRINT_LIFE = 2; // seconds before a footprint has fully faded
const POOL = 120;

function footTexture(THREE) {
  const c = document.createElement("canvas"); c.width = 64; c.height = 128;
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  const blob = (x, y, rx, ry) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fill(); };
  blob(32, 100, 13, 17);          // heel
  blob(32, 66, 17, 25);           // arch + ball
  blob(18, 30, 7, 9); blob(30, 22, 6.5, 8.5); blob(41, 22, 6, 8); blob(50, 28, 5.5, 7); blob(55, 38, 4.5, 6); // toes
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4;
  return t;
}

export function makeFootsteps(ctx) {
  const { THREE, scene, getAudio, islandHeight, pathFactor, getZone } = ctx;
  let foot = 0; // alternates left / right

  // ── footprints ──
  const tex = footTexture(THREE);
  const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
  const prints = [];
  for (let i = 0; i < POOL; i++) {
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0x3a2a18, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: true });
    const m = new THREE.Mesh(geo, mat);
    m.visible = false; m.renderOrder = 1; m.frustumCulled = false;
    scene.add(m);
    prints.push({ m, mat, age: 0, life: 1, base: 0 });
  }
  let next = 0;
  const ringGeo = new THREE.RingGeometry(0.1, 0.15, 28).rotateX(-Math.PI / 2), rings = [];
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    m.visible = false; m.frustumCulled = false; m.renderOrder = 2; m.userData.age = 0; scene.add(m); rings.push(m);
  }
  let ringNext = 0;
  const _n = new THREE.Vector3(), _q = new THREE.Quaternion(), _qy = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);

  function surfaceAt(x, z, h) {
    if (h < 0.0) return "water";
    const hx = islandHeight(x + 1, z) - h, hz = islandHeight(x, z + 1) - h;
    if (Math.hypot(hx, hz) > 0.6) return "rock";
    if (pathFactor(x, z) > 0.45) return "dirt";
    if (h < 0.55) return "sand";
    return "grass";
  }

  function leavePrint(x, z, h, yaw, side, sprinting, surface) {
    if (surface === "water" || surface === "rock" || surface === "ruins" || surface === "cave" || surface === "cavewet" || surface === "wood") return;
    const p = prints[next]; next = (next + 1) % POOL;
    const size = sprinting ? 0.4 : 0.36;
    p.m.scale.set(size * 0.55, 1, size);
    // lay it on the ground, tilted with the slope, pointing the way the foot is going
    const e = 0.4;
    _n.set(islandHeight(x - e, z) - islandHeight(x + e, z), 2 * e, islandHeight(x, z - e) - islandHeight(x, z + e)).normalize();
    _q.setFromUnitVectors(_up, _n); _qy.setFromAxisAngle(_up, yaw + Math.PI); // toes point along travel
    p.m.quaternion.copy(_q).multiply(_qy);
    const lat = side * 0.13, fx = Math.cos(yaw) * lat, fz = -Math.sin(yaw) * lat;
    p.m.position.set(x + fx, islandHeight(x + fx, z + fz) + 0.035, z + fz);
    p.mat.color.setHex(surface === "sand" ? 0x4e3f24 : surface === "dirt" ? 0x2a1a0a : 0x0f2a0a);
    p.base = surface === "sand" ? 0.85 : surface === "dirt" ? 0.85 : 0.6;
    p.age = 0; p.life = sprinting ? SPRINT_PRINT_LIFE : WALK_PRINT_LIFE;
    p.mat.opacity = p.base; p.m.visible = true;
  }

  // ── sound ──
  // Every footstep is one of several PRE-RENDERED variants per surface (rendered once, on first use, from layered filtered noise and short tones).
  // A step only picks a variant (never one of the last three), plays it with a little random pitch / level through the footsteps bus, and adds a
  // soft clothing swish (and now and then a backpack clink). No audio nodes are synthesised per step and no new buffers are created.
  const AU = BALANCE.audio, AS = AU.step;
  const rngOf = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const N = (o) => Object.assign({ k: "n", at: 0, dur: 0.1, lo: 0, hi: 4000, gain: 0.3, atk: 0.008 }, o);   // a layer of filtered noise (band lo..hi Hz)
  const T = (o) => Object.assign({ k: "t", at: 0, dur: 0.1, f0: 90, f1: 50, gain: 0.3, atk: 0.003 }, o);   // a short tone that slides f0 -> f1
  function mkBuf(a, secs, layers) {
    const sr = a.sampleRate, n = Math.floor(sr * secs), b = a.createBuffer(1, n, sr), d = b.getChannelData(0), rnd = rngOf(Math.floor(Math.random() * 1e9));
    for (const L of layers) {
      const i0 = Math.floor(L.at * sr), len = Math.min(Math.floor(L.dur * sr), n - i0); if (len <= 0) continue;
      const tmp = new Float32Array(len); let pk = 1e-9;
      if (L.k === "n") {
        const aH = 1 - Math.exp(-2 * Math.PI * Math.min(L.hi, sr * 0.45) / sr), aL = L.lo > 0 ? 1 - Math.exp(-2 * Math.PI * L.lo / sr) : 0; let y1 = 0, y2 = 0, hp = 0;
        for (let i = 0; i < len; i++) { y1 += aH * (rnd() * 2 - 1 - y1); y2 += aH * (y1 - y2); let s = y2; if (aL) { hp += aL * (s - hp); s -= hp; } tmp[i] = s; }
      } else {
        let ph = 0;
        for (let i = 0; i < len; i++) { const u = i / len, f = L.f0 * Math.pow(L.f1 / L.f0, u); ph += 2 * Math.PI * f / sr; tmp[i] = Math.sin(ph); }
      }
      for (let i = 0; i < len; i++) { const t = i / sr, e = (t < L.atk ? t / L.atk : 1) * Math.exp(-6.9 * Math.max(0, t - L.atk) / Math.max(0.01, L.dur - L.atk)); tmp[i] *= e; if (Math.abs(tmp[i]) > pk) pk = Math.abs(tmp[i]); }
      const g = L.gain / pk; for (let i = 0; i < len; i++) d[i0 + i] += tmp[i] * g;
    }
    let pk = 0; for (let i = 0; i < n; i++) if (Math.abs(d[i]) > pk) pk = Math.abs(d[i]);
    if (pk > 0) { const g = 0.9 / pk; for (let i = 0; i < n; i++) d[i] *= g; d[n - 1] = 0; }
    return b;
  }
  const J = (r, v) => v * (0.8 + r() * 0.4); // +-20 % so no two variants match
  const crackles = (r, count, lo, hi, gain, spread, dur = 0.03) => { const o = []; const c = Math.round(count[0] + r() * (count[1] - count[0])); for (let i = 0; i < c; i++) o.push(N({ at: 0.01 + r() * spread, dur, lo: lo * J(r, 1), hi: hi * J(r, 1), gain: gain * J(r, 1), atk: 0.002 })); return o; };
  const RECIPE = { // one function per surface: returns the layers of ONE variant
    forest: (r) => [N({ dur: 0.12, hi: J(r, 240), gain: 0.9, atk: 0.006 }), T({ f0: J(r, 95), f1: 55, dur: 0.12, gain: 0.3 }), N({ at: 0.012, dur: 0.2, lo: 1400, hi: J(r, 4200), gain: 0.3, atk: 0.025 }), ...crackles(r, [3, 6], 2500, 6500, 0.18, 0.15)],
    grass: (r) => [N({ dur: 0.11, hi: J(r, 220), gain: 0.85, atk: 0.006 }), T({ f0: J(r, 85), f1: 52, dur: 0.11, gain: 0.25 }), N({ at: 0.01, dur: 0.22, lo: 1000, hi: J(r, 3400), gain: 0.3, atk: 0.035 })],
    dirt: (r) => [N({ dur: 0.1, hi: J(r, 300), gain: 0.9, atk: 0.005 }), T({ f0: J(r, 110), f1: 60, dur: 0.1, gain: 0.3 }), N({ at: 0.004, dur: 0.1, lo: 600, hi: J(r, 1900), gain: 0.3, atk: 0.008 }), ...crackles(r, [4, 8], 1800, 6000, 0.22, 0.13, 0.025)], // soil + gravel crunch
    sand: (r) => [N({ dur: 0.13, hi: J(r, 190), gain: 0.55, atk: 0.01 }), N({ at: 0.005, dur: 0.28, lo: 700, hi: J(r, 3000), gain: 0.4, atk: 0.04 }), ...crackles(r, [3, 5], 3000, 7500, 0.08, 0.2, 0.05)],
    rock: (r) => [N({ dur: 0.075, hi: J(r, 340), gain: 0.9, atk: 0.003 }), T({ f0: J(r, 150), f1: 80, dur: 0.07, gain: 0.25, atk: 0.002 }), N({ at: 0.002, dur: 0.09, lo: 1300, hi: J(r, 4300), gain: 0.35, atk: 0.003 }), N({ at: 0.02, dur: 0.16, lo: J(r, 800), hi: J(r, 1500), gain: 0.07, atk: 0.005 })],
    ruins: (r) => [N({ dur: 0.08, hi: J(r, 300), gain: 0.85, atk: 0.003 }), T({ f0: J(r, 130), f1: 72, dur: 0.08, gain: 0.22 }), N({ at: 0.003, dur: 0.12, lo: 1100, hi: J(r, 3600), gain: 0.28, atk: 0.004 }), ...crackles(r, [2, 4], 3000, 7000, 0.07, 0.12, 0.04)], // stone with a little sand grit
    cave: (r) => [N({ dur: 0.08, hi: J(r, 330), gain: 0.85, atk: 0.003 }), N({ at: 0.002, dur: 0.1, lo: 1200, hi: J(r, 4000), gain: 0.3, atk: 0.003 }), N({ at: 0.015, dur: 0.22, lo: J(r, 700), hi: J(r, 1300), gain: 0.09, atk: 0.005 })],
    cavewet: (r) => [N({ dur: 0.09, hi: J(r, 300), gain: 0.8, atk: 0.003 }), N({ at: 0.004, dur: 0.12, lo: 350, hi: J(r, 1500), gain: 0.4, atk: 0.012 }), N({ at: 0.03 * r(), dur: 0.07, lo: 2200, hi: J(r, 6000), gain: 0.22, atk: 0.003 }), T({ f0: J(r, 700), f1: J(r, 1500), dur: 0.05, gain: 0.05 })], // wet stone: a slap and a drip
    water: (r) => [N({ dur: 0.15, hi: J(r, 520), gain: 0.7, atk: 0.01 }), T({ f0: J(r, 160), f1: 70, dur: 0.15, gain: 0.2 }), N({ at: 0.01, dur: 0.3, lo: 700, hi: J(r, 3600), gain: 0.45, atk: 0.02 }), ...crackles(r, [3, 6], 3000, 8500, 0.14, 0.3, 0.05)], // splash + droplets
    wood: (r) => [N({ dur: 0.065, hi: J(r, 400), gain: 0.85, atk: 0.003 }), T({ f0: J(r, 200), f1: J(r, 150), dur: 0.14, gain: 0.35, atk: 0.003 }), N({ at: 0.003, dur: 0.1, lo: 600, hi: J(r, 2400), gain: 0.3, atk: 0.004 }), T({ at: 0.01, f0: J(r, 330), f1: 280, dur: 0.12, gain: 0.12 })],
    mud: (r) => [N({ dur: 0.13, hi: J(r, 300), gain: 0.85, atk: 0.008 }), N({ at: 0.01, dur: 0.2, lo: 250, hi: J(r, 1200), gain: 0.5, atk: 0.04 }), N({ at: 0.08, dur: 0.07, lo: 400, hi: 1800, gain: 0.2, atk: 0.01 })],
  };
  const SG = { forest: 0.6, grass: 0.55, dirt: 0.65, sand: 0.55, rock: 0.62, ruins: 0.6, cave: 0.6, cavewet: 0.65, water: 0.7, wood: 0.65, mud: 0.65 }; // relative level per surface
  const EXTRA = { // movement sounds that are not footsteps: also pre-rendered variants
    cloth: [0.3, (r) => [N({ dur: 0.28, lo: 350, hi: J(r, 2400), gain: 0.5, atk: 0.09 })], 5],
    pack: [0.2, (r) => [T({ f0: J(r, 2300), f1: J(r, 2100), dur: 0.09, gain: 0.35, atk: 0.002 }), T({ at: 0.035, f0: J(r, 3100), f1: 2800, dur: 0.07, gain: 0.25, atk: 0.002 }), N({ dur: 0.06, hi: 220, gain: 0.5, atk: 0.003 })], 3],
    heavy: [0.22, (r) => [T({ f0: J(r, 80), f1: 40, dur: 0.2, gain: 0.8, atk: 0.003 }), N({ dur: 0.14, hi: J(r, 200), gain: 0.6, atk: 0.003 })], 3],
    jump: [0.3, (r) => [N({ dur: 0.3, lo: 300, hi: J(r, 2600), gain: 0.5, atk: 0.07 }), N({ at: 0.0, dur: 0.1, hi: 260, gain: 0.35, atk: 0.004 })], 3],
    land: [0.32, (r) => [T({ f0: J(r, 95), f1: 36, dur: 0.3, gain: 0.8, atk: 0.003 }), N({ dur: 0.2, hi: J(r, 260), gain: 0.7, atk: 0.003 }), N({ at: 0.01, dur: 0.25, lo: 500, hi: J(r, 2200), gain: 0.35, atk: 0.01 })], 3],
    breath: [1.9, (r) => [ // one breath: a soft inhale, then a longer exhale (two broad formant bands each)
      N({ at: 0.05, dur: 0.5, lo: 450, hi: J(r, 2300), gain: 0.5, atk: 0.22 }), N({ at: 0.05, dur: 0.5, lo: 800, hi: J(r, 1500), gain: 0.35, atk: 0.22 }),
      N({ at: 0.75, dur: 0.85, lo: 300, hi: J(r, 1700), gain: 0.55, atk: 0.2 }), N({ at: 0.75, dur: 0.85, lo: 600, hi: J(r, 1100), gain: 0.35, atk: 0.2 })], 4],
  };
  const pools = {}, lastPick = {};
  function poolOf(a, key) { // renders the variants of a surface / movement sound the first time they are needed
    if (pools[key] && pools[key].a === a) return pools[key].bufs;
    const base = key.split("#")[0], ex = EXTRA[base], bufs = [], n = ex ? ex[2] : AS.variants;
    for (let i = 0; i < n; i++) { let h = 0; for (let c = 0; c < key.length; c++) h = (h * 31 + key.charCodeAt(c)) | 0; const rnd = rngOf(1000 + i * 77 + (h >>> 0) % 100000); bufs.push(mkBuf(a, ex ? ex[0] : base === "water" ? 0.5 : 0.45, (ex ? ex[1] : RECIPE[base] || RECIPE.dirt)(rnd))); }
    pools[key] = { a, bufs }; return bufs;
  }
  function pick(a, key) { // random variant, never one of the last three
    const b = poolOf(a, key), last = lastPick[key] || (lastPick[key] = []); let i, g = 0;
    do { i = Math.floor(Math.random() * b.length); } while (last.includes(i) && b.length > 6 && ++g < 20);
    last.push(i); if (last.length > 5) last.shift(); return b[i]; // never one of the last five
  }
  function play(a, bus, buf, gain, rate = 1, pan = 0, lp = 0) {
    const src = a.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
    const g = a.createGain(); g.gain.value = gain;
    if (lp) { const f = a.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = lp; f.Q.value = 0.4; src.connect(f); f.connect(g); } else src.connect(g); // a different softness every step
    let tail = g; if (pan) { const p = a.createStereoPanner(); p.pan.value = pan; g.connect(p); tail = p; }
    tail.connect(bus); src.onended = () => { try { tail.disconnect(); g.disconnect(); } catch { /* gone */ } };
    src.start();
  }
  const buses = () => { const au = getAudio(); return au && au.actx && au.master ? { a: au.actx, foot: au.foot || au.master, sfx: au.master } : null; };
  let packIn = 6, breathLevel = 0, breathT = 0;
  function sound(surface, sprinting, side) {
    const b = buses(); if (!b) return;
    const night = ctx.getNight && ctx.getNight() ? AS.nightMult : 1, spr = sprinting ? AS.sprintMult : 1;
    const g = AS.gain * (SG[surface] || 0.6) * spr * night * (0.7 + Math.random() * 0.45);
    const rate = (1 + (Math.random() - 0.5) * 2 * AS.pitchJitter) * (sprinting ? 1.03 : 0.98);
    const soft = (sprinting ? 2200 : 3000) + Math.random() * 2000; // random low-pass: every step is a little duller or brighter
    play(b.a, b.foot, pick(b.a, surface + (side < 0 ? "#L" : "#R")), g, rate, side * 0.12, soft); // left and right foot use different sets of variants
    if (sprinting) play(b.a, b.foot, pick(b.a, "heavy"), g * 0.15, rate, side * 0.1, 800);   // sprinting lands a bit heavier
    play(b.a, b.foot, pick(b.a, "cloth"), AU.cloth.gain * (sprinting ? 1.6 : 1) * (0.7 + Math.random() * 0.6), 0.95 + Math.random() * 0.15);
    if (--packIn <= 0) { packIn = Math.round(AU.cloth.packEvery[0] + Math.random() * (AU.cloth.packEvery[1] - AU.cloth.packEvery[0])); play(b.a, b.foot, pick(b.a, "pack"), AU.cloth.gain * 0.7, 0.9 + Math.random() * 0.25); }
  }
  function surfaceNow(x, z) {
    const h = islandHeight(x, z); let surface = surfaceAt(x, z, h); const zone = getZone ? getZone(x, z) : null; // "cave" | "cavewet" | "ruins" | "forest" | "wood" (client.js)
    if (zone === "cave" || zone === "cavewet") surface = zone;
    else if (zone === "wood") surface = "wood";
    else if (zone === "mud") surface = "mud";
    else if (zone === "ruins" && surface !== "water" && surface !== "sand") surface = "ruins";
    else if (zone === "forest" && surface === "grass") surface = "forest";
    return { surface, h };
  }

  return {
    // Rendering a surface's variants takes a few ms each; done on first use it made the first steps / jumps / landings stutter. The loading
    // screen renders them all up front instead: warmKeys() lists the sound pools, warmOne(key) renders one (call in slices).
    warmKeys() {
      const keys = [];
      for (const k of Object.keys(RECIPE)) keys.push(k + "#L", k + "#R", k);
      for (const k of Object.keys(EXTRA)) keys.push(k);
      return keys;
    },
    warmOne(key) { const b = buses(); if (b) poolOf(b.a, key); },
    // call when a foot lands. x/z: position, vx/vz: velocity (gives the facing). side: -1 left foot / +1 right foot when the animation knows it
    step(x, z, vx, vz, sprinting, sideOverride) {
      const { surface, h } = surfaceNow(x, z);
      let side; if (sideOverride) side = sideOverride; else { foot ^= 1; side = foot ? 1 : -1; }
      sound(surface, sprinting, side);
      if (surface === "water") { const r = rings[ringNext++ % rings.length]; r.position.set(x, -0.33, z); r.userData.age = 0; r.visible = true; } // ripple on the surface
      leavePrint(x, z, h, Math.atan2(vx, vz), side, sprinting, surface);
    },
    jump(x, z) { // take-off: clothing swish and a push off the ground
      const b = buses(); if (!b) return; const { surface } = surfaceNow(x, z);
      play(b.a, b.foot, pick(b.a, "jump"), AU.jump.gain * (0.85 + Math.random() * 0.3), 0.95 + Math.random() * 0.12);
      play(b.a, b.foot, pick(b.a, surface), AS.gain * (SG[surface] || 0.6) * 0.6, 1.05);
    },
    land(power, x, z) { // landing: a step on the surface plus a thud that grows with how hard you came down; big falls add a heavy impact
      const b = buses(); if (!b) return; const { surface, h } = surfaceNow(x, z), p = Math.max(0.5, Math.min(2.4, power));
      play(b.a, b.foot, pick(b.a, surface), AU.jump.landGain * (SG[surface] || 0.6) * (0.6 + p * 0.5), 0.9 + Math.random() * 0.1);
      play(b.a, b.foot, pick(b.a, "land"), AU.jump.landGain * 0.45 * p, 0.95 + Math.random() * 0.1);
      play(b.a, b.foot, pick(b.a, "cloth"), AU.cloth.gain * 2 * p, 0.85);
      if (p > AU.jump.heavyFrom) play(b.a, b.foot, pick(b.a, "heavy"), AU.jump.landGain * 0.6 * (p - AU.jump.heavyFrom + 0.6), 0.8);
      if (surface === "water") { const r = rings[ringNext++ % rings.length]; r.position.set(x, -0.33, z); r.userData.age = 0; r.visible = true; }
      void h;
    },
    // fade footprints out over time; also the breathing (it starts when stamina is low and fades out slowly after you rest)
    update(dt) {
      for (const r of rings) {
        if (!r.visible) continue;
        r.userData.age += dt; const k = r.userData.age / 0.8;
        if (k >= 1) { r.visible = false; continue; }
        r.scale.setScalar(0.4 + k * 3.2); r.material.opacity = 0.55 * (1 - k);
      }
      for (const p of prints) {
        if (!p.m.visible) continue;
        p.age += dt;
        const k = p.age / p.life;
        if (k >= 1) { p.m.visible = false; continue; }
        p.mat.opacity = p.base * (k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4); // stays clear for most of its life, then fades out
      }
      const BR = AU.breath, st = ctx.getStamina ? ctx.getStamina() : 100, on = !ctx.breathOn || ctx.breathOn();
      const need = Math.pow(Math.max(0, Math.min(1, (BR.below - st) / BR.below)), 0.8);
      breathLevel = Math.max(need, breathLevel - dt / BR.recoverySecs); // rises with tiredness, falls slowly after resting
      if (!on || BR.gain <= 0 || breathLevel < 0.06) { breathT = 0.5; return; }
      breathT -= dt;
      if (breathT <= 0) {
        const b = buses(); if (!b) return;
        breathT = BR.periodSlow + (BR.periodFast - BR.periodSlow) * breathLevel + Math.random() * 0.3;
        play(b.a, b.foot, pick(b.a, "breath"), BR.gain * (0.25 + 0.75 * breathLevel) * (0.85 + Math.random() * 0.3), 0.92 + 0.2 * breathLevel + (Math.random() - 0.5) * 0.06);
      }
    },
    clear() { for (const p of prints) p.m.visible = false; },
  };
}

// ── 6. Night survival: a buried torch, a hidden digging tool ─────────────────────────────────────────────
// Nights are dark. Somewhere on the island the ground hides a torch; the player must find a spade lying about, then find the
// freshly disturbed earth and dig there (E). The torch is held in the left hand and lights the night, but a lit torch is also easier
// for the Day 7 Warden to spot. Pickups reuse the game's ammoBoxes list (hidden: true keeps them off the minimap; onTake / label are
// read by client.js). The one PointLight is created once at start and only its intensity changes (a new light would recompile shaders).
const TC = BALANCE.torch;
let TL = null; // ctx from client.js
let TS = null; // per-world state
let torchLight = null, torchHeld = null, torchFlame = null;
let _tv = null; // scratch vector, created with the light
const tblank = () => ({ placed: false, shovel: null, mound: null, torchItem: null, res: null, dig: null, hinted: false, light: 0 });

export function initTorch(ctx) {
  TL = ctx;
  const THREE = ctx.THREE;
  torchLight = new THREE.PointLight(TC.light.color, 0, TC.light.range, 2); ctx.scene.add(torchLight); _tv = new THREE.Vector3();
  torchHeld = new THREE.Group();
  const built = buildTorch(THREE, (m) => m, (g) => g);
  torchHeld.add(built.g); torchHeld.scale.setScalar(0.85); torchFlame = built.flame; torchHeld.visible = false; // client.js puts it in the left hand (grip space)
  resetTorch();
}
export function torchHeldObject() { return torchHeld; }
export function torchDebug() { return TS; } // ?debug=1 only: spade / mound positions for testing
function nearestThreat(p) { // metres to the closest creature, water guard or awake Warden
  let best = Infinity;
  for (const list of [TL.creatures, TL.guards, TL.radarExtra]) for (const c of list) { const d = Math.hypot(c.position.x - p.x, c.position.z - p.z); if (d < best) best = d; }
  return best;
}
export function createTorchStow(THREE) { const b = buildTorch(THREE, (m) => m, (g) => g); b.flame.visible = false; return b.g; } // the unlit torch carried on the rucksack
export function resetTorch() {
  if (TL && TS && TS.placed) {
    for (const k of ["shovel", "mound", "torchItem"]) {
      const e = TS[k]; if (!e) continue;
      TL.scene.remove(e.mesh);
      const i = TL.ammoBoxes.indexOf(e); if (i !== -1) TL.ammoBoxes.splice(i, 1);
    }
    if (TS.res) { for (const g of TS.res.geo) g.dispose(); for (const m of TS.res.mat) m.dispose(); }
  }
  TS = tblank();
  if (TL) { TL.G.hasShovel = false; TL.G.hasTorch = false; TL.G.torchStowed = false; TL.G.digging = false; }
  if (torchHeld) torchHeld.visible = false;
  if (torchLight) torchLight.intensity = 0;
}

function torchSites() {
  const P = TC.place, H = TL.islandHeight, far = (x, z, p, d) => !p || Math.hypot(x - p.x, z - p.z) >= d;
  const pickups = () => TL.ammoBoxes.map((a) => a.pos).concat(TL.campSpots.map((c) => c.pos), TL.artifacts.map((a) => a.pos), TL.boatSpot ? [TL.boatSpot.pos] : [], TL.gunPickup ? [TL.gunPickup.pos] : [], hutPositions());
  const RT = worldRand(0x71c3);
  const pick = (minSpawn, other, otherDist) => {
    for (let level = 0; level < 2; level++) {
      for (let i = 0; i < P.tries / 2; i++) {
        const a = RT() * Math.PI * 2, r = (14 + RT() * 44) * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (H(x, z) < P.minLandHeight || Math.hypot(x - 10, z - 18) < minSpawn) continue;
        if (other && !far(x, z, other, otherDist)) continue;
        if (level === 0 && !pickups().every((p) => far(x, z, p, P.clear))) continue;
        return { x, z };
      }
    }
    return null;
  };
  const shovel = pick(P.shovelFromSpawn, null, 0);
  const mound = pick(P.moundFromSpawn, shovel, P.moundFromShovel);
  return { shovel, mound };
}
// A hand-made torch in "grip space": +Y is along the handle, the origin sits where the fist closes (0.17 above the butt end).
// Wooden handle with a leather grip, a tar-soaked cloth head tied with rope inside a small iron cup, and a layered flame.
let _torchGlowTex = null;
function torchGlowTexture(THREE) {
  if (_torchGlowTex) return _torchGlowTex;
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const x = c.getContext("2d"), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,210,120,0.95)"); gr.addColorStop(0.35, "rgba(255,140,50,0.38)"); gr.addColorStop(1, "rgba(255,100,20,0)");
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  return (_torchGlowTex = new THREE.CanvasTexture(c));
}
function buildTorch(THREE, M, Ge) {
  const g = new THREE.Group(), noRay = () => { };
  const part = (geo, mat, x, y, z) => { const o = new THREE.Mesh(Ge(geo), M(mat)); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
  const wood = new THREE.MeshStandardMaterial({ color: 0x5b3b20, roughness: 0.9, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x24160c, roughness: 1, flatShading: true });
  const rope = new THREE.MeshStandardMaterial({ color: 0xa07c44, roughness: 1, flatShading: true });
  const iron = new THREE.MeshStandardMaterial({ color: 0x3a3a3e, roughness: 0.55, metalness: 0.7, flatShading: true });
  part(new THREE.CylinderGeometry(0.024, 0.019, 0.54, 8), wood, 0, 0.1, 0);                 // handle (butt at y = -0.17)
  part(new THREE.CylinderGeometry(0.029, 0.029, 0.15, 8), dark, 0, 0, 0);                  // leather grip
  part(new THREE.TorusGeometry(0.03, 0.006, 5, 10), rope, 0, 0.075, 0).rotation.x = Math.PI / 2;
  part(new THREE.TorusGeometry(0.03, 0.006, 5, 10), rope, 0, -0.075, 0).rotation.x = Math.PI / 2;
  part(new THREE.CylinderGeometry(0.056, 0.032, 0.13, 9), dark, 0, 0.4, 0);                 // oily cloth head
  part(new THREE.SphereGeometry(0.052, 8, 6), dark, 0, 0.47, 0).scale.y = 0.7;               // tar blob on top
  part(new THREE.TorusGeometry(0.047, 0.007, 5, 10), rope, 0, 0.37, 0).rotation.x = Math.PI / 2;
  part(new THREE.TorusGeometry(0.052, 0.007, 5, 10), rope, 0, 0.42, 0).rotation.x = Math.PI / 2;
  part(new THREE.TorusGeometry(0.058, 0.009, 5, 10), iron, 0, 0.455, 0).rotation.x = Math.PI / 2; // iron ring under the flame
  const flame = new THREE.Group(); flame.position.y = 0.47; g.add(flame);
  const fm = (c, o) => M(new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  for (const [r, h, c, o] of [[0.07, 0.3, 0xff5a10, 0.7], [0.048, 0.23, 0xff9a22, 0.8], [0.026, 0.15, 0xffe08a, 0.85]]) {
    const f = new THREE.Mesh(Ge(new THREE.ConeGeometry(r, h, 8)), fm(c, o)); f.position.y = h / 2 - 0.02; f.raycast = noRay; flame.add(f);
  }
  const glow = new THREE.Sprite(M(new THREE.SpriteMaterial({ map: torchGlowTexture(THREE), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })));
  glow.scale.set(0.5, 0.5, 1); glow.position.y = 0.12; glow.material.opacity = 0.55; glow.raycast = noRay; flame.add(glow);
  return { g, flame };
}
function tbuild(THREE, kind) { // small hand-made props; geometries / materials tracked for disposal
  const geo = TS.res.geo, mat = TS.res.mat, g = new THREE.Group();
  const M = (m) => { mat.push(m); return m; }, Ge = (x) => { geo.push(x); return x; };
  const mesh = (gg, mm, x, y, z) => { const o = new THREE.Mesh(Ge(gg), M(mm)); o.position.set(x, y, z); o.castShadow = false; g.add(o); return o; };
  if (kind === "shovel") {
    const o = mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.0, 6), new THREE.MeshStandardMaterial({ color: 0x5a4126, roughness: 0.9 }), 0, 0.06, 0); o.rotation.z = Math.PI / 2 - 0.1;
    const b = mesh(new THREE.BoxGeometry(0.22, 0.03, 0.28), new THREE.MeshStandardMaterial({ color: 0x6d7378, metalness: 0.6, roughness: 0.45 }), 0.58, 0.05, 0); b.rotation.z = -0.1;
    const sg = mesh(new THREE.SphereGeometry(0.28, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.1, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), 0.2, 0.3, 0);
    sg.raycast = () => { }; g.userData.glow = sg;
  } else if (kind === "mound") { // freshly turned earth with a leaning stick
    const m = mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0x3b2a1a, roughness: 1, flatShading: true }), 0, 0.12, 0); m.scale.set(0.9, 0.32, 0.8);
    for (let i = 0; i < 4; i++) { const s = mesh(new THREE.IcosahedronGeometry(0.1, 0), new THREE.MeshStandardMaterial({ color: 0x55493c, roughness: 1, flatShading: true }), Math.cos(i * 1.6) * 0.8, 0.05, Math.sin(i * 1.6) * 0.7); s.scale.y = 0.6; }
    const st = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 5), new THREE.MeshStandardMaterial({ color: 0x4a321c, roughness: 0.9 }), 0.55, 0.35, 0.1); st.rotation.z = 0.35;
    g.userData.hump = m;
  } else { // the dug-up torch lying in the hole
    const t = buildTorch(THREE, M, Ge), pivot = new THREE.Group();
    t.g.rotation.z = -1.2; t.g.position.set(0, 0.1, 0); t.g.scale.setScalar(1.35); // a little larger than the held one so it reads from a distance
    pivot.add(t.g); g.add(pivot); g.userData.flame = t.flame;
    mesh(new THREE.IcosahedronGeometry(0.1, 0), new THREE.MeshStandardMaterial({ color: 0x55493c, roughness: 1, flatShading: true }), 0.16, 0.04, 0.05).scale.y = 0.6; // a stone it leans on
  }
  return g;
}
function placeTorchItems() {
  TS.placed = true; TS.res = { geo: [], mat: [] };
  if (torchInHutFor(TL.G.difficulty) && HS.huts.length) { placeHutTorch(); return; } // Easy / Medium: no spade, no buried torch: it lies in a hut
  const sites = torchSites(), THREE = TL.THREE, H = TL.islandHeight;
  const add = (kind, site, entry) => {
    if (!site) return null;
    const g = tbuild(THREE, kind), h = H(site.x, site.z);
    g.position.set(site.x, h, site.z); g.rotation.y = Math.random() * 6; TL.scene.add(g);
    const e = Object.assign({ mesh: g, pos: new THREE.Vector3(site.x, h, site.z), taken: false, hidden: true }, entry);
    TL.ammoBoxes.push(e); return e;
  };
  TS.shovel = add("shovel", sites.shovel, { label: TC.text.shovelLabel, onTake: () => { TL.send({ type: "action", action: { type: "take_gear", item: "shovel" } }); if (TS.mound && !TS.mound.taken) { TS.mound.hidden = false; TS.mound.mapKind = "torch"; } // the buried torch now shows as a flame icon (named "Torch") on the map
       TL.playTone({ freq: 400, type: "triangle", duration: 0.3, gain: 0.3, slideTo: 800 }); TL.pushToast(TC.text.shovel, true); } });
  TS.mound = add("mound", sites.mound, { label: () => (TS.dig ? TC.text.digging : TL.G.hasShovel ? TC.text.digLabel : TC.text.needShovel), onTake: startDig });
  const own = TL.G.view || {}; // after a refresh the server still says what you carry: those things are not lying in the world again
  if (own.hasShovel && TS.shovel) { TS.shovel.taken = true; TS.shovel.mesh.visible = false; if (TS.mound) { TS.mound.hidden = false; TS.mound.mapKind = "torch"; } }
  if (own.hasTorch && TS.mound) {
    TS.mound.taken = true; TS.mound.mesh.userData.hump.scale.y = 0.06; // dug flat
    const it = makeTorchItem(TS.mound.pos); it.taken = true; TL.softHide(it.mesh); // kept out of sight, but remembered so that it can be put down again
    (TL.G.carried || (TL.G.carried = {})).torch = { mesh: it.mesh, dy: 0, item: it };
  }
}
// Easy / Medium: the torch lies on the floor of ONE hut (picked from the world seed, so both players have it in the same one) and shows as a flame on the map until it is taken.
function placeHutTorch() {
  const hut = HS.huts[Math.floor(worldRand(0x2e91)() * HS.huts.length) % HS.huts.length];
  hut.group.updateMatrixWorld(true);
  const it = makeTorchItem(new TL.THREE.Vector3(-0.7, 0.2, 0.9).applyMatrix4(hut.group.matrixWorld)); // (inside the door, beside where the fuel can / spray stand)
  if ((TL.G.view || {}).hasTorch) { it.taken = true; TL.softHide(it.mesh); (TL.G.carried || (TL.G.carried = {})).torch = { mesh: it.mesh, dy: 0, item: it }; } // after a refresh: already in the pack
  else { it.hidden = false; it.mapKind = "torch"; }
}
function startDig() {
  const G = TL.G;
  if (TS.dig) return false;
  if (!G.hasShovel) { TL.pushToast(TC.text.noShovel, true); TL.playTone({ freq: 180, type: "square", duration: 0.15, gain: 0.2, slideTo: 120 }); return false; }
  TS.dig = { until: performance.now() + TC.digSecs * 1000, nextTick: 0 };
  TL.pushToast(TC.text.digging, true);
  TL.G.digging = true;
  return false; // the pickup is completed by updateTorch() when the digging is done
}
function finishDig() {
  const m = TS.mound;
  TS.dig = null; m.taken = true; m.mesh.userData.hump.scale.y = 0.06; // the mound is dug flat
  makeTorchItem(m.pos);
  TL.pushToast(TC.text.dugUp, true);
}
function makeTorchItem(pos) { // the dug-up torch lying on the ground (a taken one is put back here when it is put down)
  const g = tbuild(TL.THREE, "torch"); g.position.copy(pos); TL.scene.add(g);
  TS.torchItem = { mesh: g, pos: pos.clone(), taken: false, hidden: true, label: TC.text.torchLabel, carry: "light", carryKey: "torch", onTake: () => { TL.send({ type: "action", action: { type: "take_gear", item: "torch" } }); TL.playTone({ freq: 300, type: "triangle", duration: 0.5, gain: 0.3, slideTo: 900 }); TL.pushToast(TC.text.torch, true); } };
  TL.ammoBoxes.push(TS.torchItem);
  return TS.torchItem;
}

export function updateTorch(dt) {
  if (!TL) return;
  const G = TL.G, v = G.view;
  if (!v || v.gameOver || v.win || G.menuMode) { if (TS.placed || G.hasTorch) resetTorch(); return; }
  if (G.paused || G.escaping || !TL.player) return;
  const now = performance.now();
  if (!TS.placed) placeTorchItems();
  if (!TS.hinted && !G.hasTorch && (v.isNight || (v.nightIn > 0 && v.nightIn <= BALANCE.time.duskWarnSecs))) { TS.hinted = true; TL.pushToast(torchInHutFor(G.difficulty) ? TC.text.hutHint : TC.text.hint, true); }
  if (TS.dig) { // digging: stay near the mound; thud + dirt sounds while it lasts
    const m = TS.mound, p = TL.player.position;
    if (Math.hypot(p.x - m.pos.x, p.z - m.pos.z) > TC.digCancelDist) { TS.dig = null; TL.pushToast(TC.text.digStopped, true); }
    else {
      if (now >= TS.dig.nextTick) { TS.dig.nextTick = now + TC.tickMs; TL.playNoiseBurst({ duration: 0.12, filterType: "lowpass", freq: 500, q: 0.6, gain: 0.3 }); TL.playTone({ freq: 90, type: "sine", duration: 0.1, gain: 0.2, slideTo: 60 }); TL.dust(m.pos.x, m.pos.y, m.pos.z, TC.dust.color, TC.dust.count); }
      const near = nearestThreat(p);
      if (near < TC.digCreatureDist) { // something is coming: drop the spade work, kick up dust, and the player can run or fight
        TS.dig = null; TL.pushToast(TC.text.digInterrupted, true);
        TL.playTone({ freq: 220, type: "sawtooth", duration: 0.25, gain: 0.25, slideTo: 90 }); TL.playNoiseBurst({ duration: 0.2, filterType: "bandpass", freq: 700, q: 0.8, gain: 0.3 });
        TL.dust(p.x, m.pos.y, p.z, TC.dust.color, TC.dust.count * 2); return;
      }
      m.mesh.userData.hump.position.x = (Math.random() - 0.5) * 0.04;
      if (now >= TS.dig.until) finishDig();
    }
  }
  const sh = TS.shovel;
  G.digging = !!TS.dig; // (client.js poses the body: kneeling, both hands on the spade)
  if (sh && !sh.taken) { // Hard: the spade is on the map from the start ("Spade"); once it is taken the buried torch shows where it is to be dug up
    sh.hidden = false; sh.mapKind = "spade";
    const u = 0.5 + 0.5 * Math.sin(now / 1000 * Math.PI * 2 * TC.spadeHint.pulseHz); sh.mesh.userData.glow.material.opacity = TC.spadeHint.glowMin + (TC.spadeHint.glowMax - TC.spadeHint.glowMin) * u;
  }
  const lying = TS.torchItem && !TS.torchItem.taken && TS.torchItem.mesh.userData.flame;
  if (lying) { const f = 1 + Math.sin(now / 1000 * 11) * 0.12 + Math.sin(now / 1000 * 17) * 0.08; TS.torchItem.mesh.userData.flame.scale.set(1, f, 1); }
  // held torch + its light
  const pl = TL.player;
  if (G.hasTorch && !G.torchStowed) { // put away (J) = no flame, no light
    torchHeld.visible = true;
    const t = now / 1000, flick = 1 + (Math.sin(t * 13) + Math.sin(t * 7.3 + 1)) * 0.25 * TC.light.flicker;
    torchFlame.scale.set(1 + (flick - 1) * 0.6, flick, 1 + (flick - 1) * 0.6);
    const dark = Math.min(1, Math.max(0, (TC.light.dayLevel - atmoLight.value) / (TC.light.dayLevel - TC.light.nightLevel)));
    const target = TC.light.intensity * dark * flick;
    TS.light += (target - TS.light) * Math.min(1, dt * 4);
    torchFlame.getWorldPosition(_tv); const yaw = pl.rotation.y; // the light sits ahead of the flame so the way in front is lit, not just the carrier
    torchLight.position.set(_tv.x + Math.sin(yaw) * TC.light.ahead, _tv.y + 0.2, _tv.z + Math.cos(yaw) * TC.light.ahead);
    torchLight.intensity = TS.light;
  } else { torchHeld.visible = false; torchLight.intensity = 0; }
}

// ── 7. Small huts ─────────────────────────────────────────────────────────────────────────────────────────────
// Two or three low-poly huts (primitives only), each with a job: a STORM hut (no storm damage while you stand inside), a SUPPLY hut
// (a crate of food + water, once) and a CACHE hut (ammo + a note that marks the spade on the minimap). Placed once per world on flat land,
// away from the spawn, other pickups, trees, rocks, ponds and shelters. The game has no collision for scenery, so huts get a tiny wall-push
// (hutCollide) with an open doorway; the roof hides while you are inside so the camera can see in.
const HC = BALANCE.huts;
let HS = { huts: [], res: null, meds: [] };
const hutRes = () => HS.res || (HS.res = { geo: [], mat: [] });
export function hutPositions() { return HS.huts.map((h) => h.pos); }
export function hutsInfo() { return HS.huts.map((h) => ({ kind: h.kind, x: h.pos.x, z: h.pos.z, h: h.pos.y, yaw: h.yaw, fuel: !!h.hasFuelCan })); } // minimap + ?debug=1
export function resetHuts() {
  if (TL) for (const m of HS.meds || []) { TL.scene.remove(m.mesh); const i = TL.ammoBoxes.indexOf(m.entry); if (i !== -1) TL.ammoBoxes.splice(i, 1); }
  if (TL) for (const h of HS.huts) { TL.scene.remove(h.group); for (const e of h.pickups) { const i = TL.ammoBoxes.indexOf(e); if (i !== -1) TL.ammoBoxes.splice(i, 1); } }
  if (HS.res) { for (const g of HS.res.geo) g.dispose(); for (const m of HS.res.mat) m.dispose(); }
  if (TL) TL.G.inStormHut = false;
  HS = { huts: [], res: null, meds: [] };
}

function buildHut(THREE, kind) {
  const R = hutRes(), M = (m) => { R.mat.push(m); return m; }, Ge = (g) => { R.geo.push(g); return g; };
  const Wd = HC.size.w, Dp = HC.size.d, Ht = HC.size.wallH, T = HC.size.wallT, DG = HC.size.door;
  const g = new THREE.Group(), roof = new THREE.Group(); g.add(roof);
  const col = kind === "storm" ? 0x77746c : kind === "supply" ? 0x7a5a36 : 0x5a4330, dcol = kind === "storm" ? 0x4f4d48 : 0x3a2a1a;
  const wallM = M(new THREE.MeshStandardMaterial({ color: col, roughness: 0.95, flatShading: true }));
  const darkM = M(new THREE.MeshStandardMaterial({ color: dcol, roughness: 1, flatShading: true }));
  const thatchM = M(new THREE.MeshStandardMaterial({ color: kind === "storm" ? 0x6b5a34 : 0x8a7240, roughness: 1, flatShading: true }));
  const floorM = M(new THREE.MeshStandardMaterial({ color: 0x6a5238, roughness: 1 }));
  const bx = (parent, w, h, d, m, x, y, z) => { const o = new THREE.Mesh(Ge(new THREE.BoxGeometry(w, h, d)), m); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; parent.add(o); return o; };
  bx(g, Wd + 0.5, 0.2, Dp + 0.5, darkM, 0, 0.05, 0); // raised stone / timber foundation (walkable: 0.2 m)
  bx(g, Wd - T, 0.05, Dp - T, floorM, 0, 0.17, 0);
  bx(g, Wd, Ht, T, wallM, 0, 0.15 + Ht / 2, -Dp / 2 + T / 2);                       // back wall
  bx(g, T, Ht, Dp, wallM, -Wd / 2 + T / 2, 0.15 + Ht / 2, 0);                         // left wall
  bx(g, T, Ht, Dp, wallM, Wd / 2 - T / 2, 0.15 + Ht / 2, 0);                          // right wall
  const seg = (Wd - DG) / 2;                                                          // front wall in two parts: the doorway is open
  bx(g, seg, Ht, T, wallM, -(DG / 2 + seg / 2), 0.15 + Ht / 2, Dp / 2 - T / 2); bx(g, seg, Ht, T, wallM, DG / 2 + seg / 2, 0.15 + Ht / 2, Dp / 2 - T / 2);
  bx(g, DG + 0.3, 0.3, T + 0.1, darkM, 0, 0.15 + Ht - 0.15, Dp / 2 - T / 2);          // lintel
  for (const sx of [-1, 1]) bx(g, 0.14, Ht, T + 0.1, darkM, sx * (DG / 2 + 0.07), 0.15 + Ht / 2, Dp / 2 - T / 2); // door posts
  for (const sx of [-1, 1]) bx(g, T + 0.05, 0.7, 0.9, M(new THREE.MeshStandardMaterial({ color: 0x0c0a08, roughness: 1 })), sx * (Wd / 2 - T / 2), 0.15 + Ht * 0.62, -0.4); // dark window slits
  // four-sided thatched roof + ridge beams (hides while the player is inside)
  const rr = (Math.max(Wd, Dp) / 2 + 0.7) * Math.SQRT2, rh = 1.7;
  const cone = new THREE.Mesh(Ge(new THREE.ConeGeometry(rr, rh, 4)), thatchM); cone.rotation.y = Math.PI / 4; cone.scale.set((Wd / 2 + 0.7) / (rr / Math.SQRT2), 1, (Dp / 2 + 0.7) / (rr / Math.SQRT2)); cone.position.y = 0.15 + Ht + rh / 2; cone.castShadow = true; roof.add(cone);
  bx(roof, 0.12, 0.12, Dp + 1.6, darkM, 0, 0.15 + Ht + 0.05, 0);
  // interior (+ pickups' meshes)
  const pickups = [];
  if (kind === "storm") { // bench along the back wall + a hanging lantern shape (emissive only: no extra lights)
    bx(g, Wd - 1.2, 0.12, 0.5, darkM, 0, 0.55, -Dp / 2 + 0.55); bx(g, 0.1, 0.4, 0.4, darkM, -(Wd / 2 - 0.9), 0.35, -Dp / 2 + 0.55); bx(g, 0.1, 0.4, 0.4, darkM, Wd / 2 - 0.9, 0.35, -Dp / 2 + 0.55);
    const lan = new THREE.Mesh(Ge(new THREE.CylinderGeometry(0.1, 0.12, 0.28, 8)), M(new THREE.MeshStandardMaterial({ color: 0xffc46a, emissive: 0xff9a30, emissiveIntensity: 1.6 }))); lan.position.set(0, 0.84, -Dp / 2 + 0.55); g.add(lan);
  } else if (kind === "supply") {
    const crate = new THREE.Group(); crate.position.set(-Wd / 2 + 0.9, 0.2, -Dp / 2 + 0.8); g.add(crate);
    bx(crate, 0.9, 0.55, 0.65, M(new THREE.MeshStandardMaterial({ color: 0x8a6a3a, roughness: 0.9, flatShading: true })), 0, 0.28, 0);
    bx(crate, 0.94, 0.06, 0.7, darkM, 0, 0.58, 0);
    for (const [x, c] of [[-0.18, 0xd24a3a], [0.12, 0x6fb5e8], [0.3, 0x8bd04a]]) { const o = new THREE.Mesh(Ge(new THREE.SphereGeometry(0.1, 8, 6)), M(new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }))); o.position.set(x, 0.66, 0.05); crate.add(o); }
    const barrel = new THREE.Mesh(Ge(new THREE.CylinderGeometry(0.28, 0.3, 0.7, 10)), M(new THREE.MeshStandardMaterial({ color: 0x5b4023, roughness: 0.9, flatShading: true }))); barrel.position.set(Wd / 2 - 0.8, 0.55, -Dp / 2 + 0.7); barrel.castShadow = true; g.add(barrel);
    bx(g, 0.62, 0.05, 0.62, darkM, Wd / 2 - 0.8, 0.9, -Dp / 2 + 0.7);
    pickups.push({ mesh: crate, at: new THREE.Vector3(-Wd / 2 + 0.9, 0.2, -Dp / 2 + 0.8) });
  } else { // cache: a table with an ammo crate and a pinned note
    bx(g, 1.5, 0.08, 0.8, darkM, 0, 0.78, -Dp / 2 + 0.8); for (const sx of [-1, 1]) for (const sz of [-1, 1]) bx(g, 0.08, 0.6, 0.08, darkM, sx * 0.65, 0.5, -Dp / 2 + 0.8 + sz * 0.3);
    const ammo = new THREE.Group(); ammo.position.set(-0.4, 0.86, -Dp / 2 + 0.8); g.add(ammo);
    bx(ammo, 0.42, 0.22, 0.3, M(new THREE.MeshStandardMaterial({ color: 0x5a4830, roughness: 0.85 })), 0, 0.11, 0);
    for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(Ge(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 6)), M(new THREE.MeshStandardMaterial({ color: 0xc79a3f, metalness: 0.7, roughness: 0.3 }))); b.position.set(-0.1 + i * 0.1, 0.27, 0); ammo.add(b); }
    const note = new THREE.Group(); note.position.set(0.45, 0.86, -Dp / 2 + 0.8); g.add(note);
    const paper = bx(note, 0.34, 0.02, 0.26, M(new THREE.MeshStandardMaterial({ color: 0xe8dcb4, roughness: 1 })), 0, 0.02, 0); paper.rotation.y = 0.3;
    const glow = new THREE.Mesh(Ge(new THREE.SphereGeometry(0.22, 8, 6)), M(new THREE.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }))); glow.position.y = 0.1; glow.raycast = () => { }; note.add(glow);
    pickups.push({ mesh: ammo, at: new THREE.Vector3(-0.4, 0.86, -Dp / 2 + 0.8), what: "ammo" }, { mesh: note, at: new THREE.Vector3(0.45, 0.86, -Dp / 2 + 0.8), what: "note" });
  }
  return { group: g, roof, pickups };
}

function hutSites() {
  const THREE = TL.THREE, H = TL.islandHeight, far = (x, z, p, d) => !p || Math.hypot(x - p.x, z - p.z) >= d;
  const hw = HC.size.w / 2 + 1.6, hd = HC.size.d / 2 + 1.6, foot = Math.hypot(hw, hd);
  const pts = [], trees = [], add = (list, to) => { for (const o of list) if (o && (o.pos || o.position)) to.push(o.pos || o.position); };
  add(TL.nodes, trees); add(TL.decor, trees); add(TL.artifacts, pts); add(TL.campSpots, pts); add(TL.ammoBoxes, pts);
  if (TL.boatSpot) pts.push(TL.boatSpot.pos); if (TL.gunPickup) pts.push(TL.gunPickup.pos);
  const rocks = TL.scatter && TL.scatter.full.rocks ? TL.scatter.full.rocks : null, ra = rocks ? rocks.mesh.instanceMatrix.array : null;
  const ok = (x, z, others) => {
    if (H(x, z) < HC.minLandHeight || Math.hypot(x - HC.spawn.x, z - HC.spawn.z) < HC.fromSpawn) return false;
    for (let k = 0; k < 8; k++) { // flat, dry ground under the whole footprint
      const a = (k / 8) * Math.PI * 2, hx = x + Math.cos(a) * foot, hz = z + Math.sin(a) * foot, hh = H(hx, hz);
      if (hh < HC.minLandHeight - 0.2 || Math.abs(hh - H(x, z)) > HC.maxSlope) return false;
    }
    for (const p of pts) if (!far(x, z, p, HC.fromPickups)) return false;
    for (const p of trees) if (!far(x, z, p, HC.fromTrees)) return false;
    for (const n of TL.nodes) if (n.type === "water" && !far(x, z, n.pos, HC.fromWater)) return false;
    for (const o of others) if (!far(x, z, o, HC.apart)) return false;
    for (const o of zc) if (!far(x, z, o, HC.fromZone)) return false;
    if (ra) for (let i = 0; i < rocks.mesh.count; i++) { const dx = ra[i * 16 + 12] - x, dz = ra[i * 16 + 14] - z; if (dx * dx + dz * dz < HC.fromRocks * HC.fromRocks) return false; }
    return true;
  };
  const zc = TL.zoneCentres ? TL.zoneCentres() : [];
  const out = [], RH = worldRand(0x4a77);
  for (let n = 0; n < HC.count; n++) {
    let best = null;
    for (let i = 0; i < HC.tries && !best; i++) {
      const a = RH() * Math.PI * 2, r = (HC.ringMin + RH() * (HC.ringMax - HC.ringMin)) * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (ok(x, z, out)) best = { x, z, yaw: RH() * Math.PI * 2 };
    }
    if (best) out.push(Object.assign(new THREE.Vector3(best.x, H(best.x, best.z), best.z), { yaw: best.yaw }));
  }
  return out;
}

// Medkits lying about on the land (BALANCE.huts.landMedkits; more when two play): a white case with a red cross. One-off, saved on the server like a crate (hut_supplies "med-N"), so the
// first player to reach one takes it and it is gone for both. Same spots on both screens (seeded by the world seed).
function placeLandMedkits(THREE) {
  const n = (TL.G.seats && TL.G.seats.length > 1 ? HC.landMedkits.two : HC.landMedkits.one) | 0, R = hutRes(), RM = worldRand(0x6d31), H = TL.islandHeight;
  const M = (m) => { R.mat.push(m); return m; }, Ge = (g) => { R.geo.push(g); return g; };
  const caseGeo = Ge(new THREE.BoxGeometry(0.46, 0.26, 0.32)), crossA = Ge(new THREE.BoxGeometry(0.26, 0.012, 0.07)), crossB = Ge(new THREE.BoxGeometry(0.07, 0.012, 0.26));
  const caseMat = M(new THREE.MeshStandardMaterial({ color: 0xe9e6dc, roughness: 0.7 })), red = M(new THREE.MeshBasicMaterial({ color: 0xc23a2a }));
  const taken = [...HS.huts.map((h) => h.pos), ...TL.ammoBoxes.map((a) => a.pos), ...HS.meds.map((m) => m.mesh.position)];
  for (let k = 0; k < n; k++) {
    for (let t = 0; t < 400; t++) {
      const a = RM() * Math.PI * 2, r = (8 + Math.sqrt(RM()) * 60) * BALANCE.map.scale, x = Math.cos(a) * r, z = Math.sin(a) * r, h = H(x, z);
      if (h < 0.8 || zoneBlocked(x, z) || Math.hypot(x - HC.spawn.x, z - HC.spawn.z) < 8) continue;
      if (taken.some((p) => p && Math.hypot(x - p.x, z - p.z) < 9)) continue;
      if (TL.nodes.some((nd) => nd.type === "water" && Math.hypot(x - nd.pos.x, z - nd.pos.z) < 6)) continue;
      const g = new THREE.Group(); g.position.set(x, h, z); g.rotation.y = RM() * 6.28;
      const c = new THREE.Mesh(caseGeo, caseMat); c.position.y = 0.14; c.castShadow = true; g.add(c);
      const a1 = new THREE.Mesh(crossA, red), b1 = new THREE.Mesh(crossB, red); a1.position.y = b1.position.y = 0.272; g.add(a1, b1);
      TL.scene.add(g);
      const id = "med-" + k, e = { mesh: g, pos: new THREE.Vector3(x, h + 0.2, z), taken: false, hidden: true, id, label: BALANCE.huts.text.medLabel,
        onTake: () => { if (TL.lootGate({ type: "hut_supplies", id })) return false; TL.send({ type: "action", action: { type: "hut_supplies", id } }); TL.pushToast(BALANCE.huts.text.medTaken, true); TL.playTone({ freq: 420, type: "triangle", duration: 0.25, gain: 0.22, slideTo: 700 }); } };
      TL.ammoBoxes.push(e); HS.meds.push({ mesh: g, entry: e }); break;
    }
  }
}
// Easy: the can of fuel (otherwise in the Hidden cave) stands in plain sight on the floor of ONE hut, a few steps inside the door (it used to be in the back corner, where the supply crate hides it). Which hut it is
// changes with every new game (picked from the world seed, so both players have it in the same one). It is the same find_fuel as the cave's can.
function placeHutFuelCan(THREE) {
  if (!(TL.G.map === "forest" && TL.G.difficulty === "easy")) return;
  if (!HS.huts.length) return;
  const hut = HS.huts[Math.floor(worldRand(0x7f3a)() * HS.huts.length) % HS.huts.length]; if (!hut) return; // (a different hut each new game)
  const R = hutRes(), M = (m) => { R.mat.push(m); return m; }, Ge = (g) => { R.geo.push(g); return g; }, g = hut.group, can = new THREE.Group();
  const red = M(new THREE.MeshStandardMaterial({ color: 0xb33a2a, roughness: 0.55 })), dark = M(new THREE.MeshStandardMaterial({ color: 0x2b2b2d, roughness: 0.6 })), gold = M(new THREE.MeshStandardMaterial({ color: 0xe3c13a, roughness: 0.5, metalness: 0.3 }));
  const body = new THREE.Mesh(Ge(new THREE.BoxGeometry(0.4, 0.5, 0.18)), red); body.position.y = 0.28; body.castShadow = true; can.add(body);
  const top = new THREE.Mesh(Ge(new THREE.BoxGeometry(0.22, 0.05, 0.19)), red); top.position.y = 0.55; can.add(top);
  const cap = new THREE.Mesh(Ge(new THREE.CylinderGeometry(0.04, 0.04, 0.08, 8)), gold); cap.position.set(-0.1, 0.62, 0); can.add(cap);
  const handle = new THREE.Mesh(Ge(new THREE.TorusGeometry(0.09, 0.016, 6, 10, Math.PI)), dark); handle.position.set(0.07, 0.6, 0); can.add(handle);
  can.position.set(0.25, 0.2, Math.min(0.7, HC.size.d / 2 - 1.1)); can.rotation.y = 0.4; g.add(can); // (the middle of the floor, in front of everything else in the hut: seen at once from the door)
  const glowM = M(new THREE.MeshBasicMaterial({ color: 0xff8a7a, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })), glow = new THREE.Mesh(Ge(new THREE.SphereGeometry(0.3, 8, 6)), glowM); glow.position.y = 0.32; glow.raycast = () => { }; can.add(glow); // (a faint red glow: it is easy to spot)
  g.updateMatrixWorld(true);
  const wp = new THREE.Vector3(0, 0.3, 0).applyMatrix4(can.matrixWorld), CT = BALANCE.caves.text;
  const e = { mesh: can, pos: wp, taken: false, hidden: true, label: CT.fuelcan,
    onTake: () => { TL.send({ type: "action", action: { type: "find_fuel" } }); TL.pushToast(CT.fuelcanTaken, true); TL.playTone({ freq: 300, type: "triangle", duration: 0.3, gain: 0.25, slideTo: 600 }); } };
  if (TL.G.view && TL.G.view.hasFuel) { e.taken = true; can.visible = false; }
  hut.hasFuelCan = true; // (the maps mark this hut with a fuel can until the fuel is found)
  hut.pickups.push(e); TL.ammoBoxes.push(e);
}
const medNote = (id) => (BALANCE.huts.medicineAt.includes(id) ? " And a medkit (G)." : ""); // the crates that also hold a medkit (BALANCE.huts.medicineAt)
export function placeHuts() {
  resetHuts();
  const THREE = TL.THREE, kinds = ["storm", "supply", "cache", "supply", "storm"], sites = hutSites(); // 5 huts on the bigger islands: two storm shelters, two supply huts, one cache
  for (let i = 0; i < sites.length; i++) {
    const s = sites[i], kind = kinds[i], b = buildHut(THREE, kind), g = b.group;
    g.position.copy(s); g.rotation.y = s.yaw; TL.scene.add(g);
    g.updateMatrixWorld(true);
    const hut = { kind, id: "hut-" + i, pos: s.clone(), yaw: s.yaw, group: g, roof: b.roof, pickups: [], entered: false };
    const world = (p) => p.clone().applyMatrix4(g.matrixWorld);
    for (const pk of b.pickups) {
      const wp = world(pk.at);
      if (pk.what === "note") { pk.mesh.visible = false; continue; } // no hut note any more: the spade is on the map from the start (Hard) or there is no spade at all (Easy / Medium)
      const e = { mesh: pk.mesh, pos: wp, taken: false, hidden: true };
      if (kind === "supply") {
        e.label = HC.text.supplyLabel;
        e.onTake = () => { if (TL.lootGate({ type: "hut_supplies", id: hut.id })) return false; TL.send({ type: "action", action: { type: "hut_supplies", id: hut.id } }); TL.pushToast(HC.text.supplyTaken + medNote(hut.id), true); TL.playTone({ freq: 360, type: "triangle", duration: 0.3, gain: 0.25, slideTo: 640 }); };
      } else { // the cache hut's ammo
        e.label = HC.text.ammoLabel;
        e.onTake = () => { TL.send({ type: "action", action: { type: "pickup_ammo", id: hut.id + "-ammo" } }); TL.pushToast(HC.text.ammoTaken, true); };
      }
      hut.pickups.push(e); TL.ammoBoxes.push(e);
    }
    HS.huts.push(hut);
  }
  if (HS.huts.length && sprayChargesFor(TL.G.difficulty)) addSprayToHut(THREE, HS.huts[Math.floor(worldRand(0x5b13)() * HS.huts.length)]); // the blinding spray lies in ONE of the huts, picked at random
  placeLandMedkits(TL.THREE);
  placeHutFuelCan(TL.THREE);
  return HS.huts.flatMap((h) => [h.pos, ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b2]) => ({ x: h.pos.x + a * 2.4, z: h.pos.z + b2 * 2.0 }))]); // keep grass / shrubs off the footprint
}

// The blinding spray (BALANCE.spray): a red can on a small crate in the front corner of one hut. Taking it gives the player the server's `sprays` charges (key R, client.js).
function addSprayToHut(THREE, hut) {
  const R = hutRes(), M = (m) => { R.mat.push(m); return m; }, Ge = (g) => { R.geo.push(g); return g; }, g = hut.group, Wd = HC.size.w, Dp = HC.size.d;
  const grp = new THREE.Group(); grp.position.set(Wd / 2 - 0.75, 0.2, Dp / 2 - 0.85); g.add(grp);
  const crate = new THREE.Mesh(Ge(new THREE.BoxGeometry(0.55, 0.4, 0.5)), M(new THREE.MeshStandardMaterial({ color: 0x6b4d2c, roughness: 0.9, flatShading: true }))); crate.position.y = 0.2; crate.castShadow = true; grp.add(crate);
  const can = new THREE.Mesh(Ge(new THREE.CylinderGeometry(0.07, 0.07, 0.26, 10)), M(new THREE.MeshStandardMaterial({ color: 0xc8372d, roughness: 0.45, metalness: 0.4 }))); can.position.y = 0.53; grp.add(can);
  const cap = new THREE.Mesh(Ge(new THREE.CylinderGeometry(0.035, 0.05, 0.07, 8)), M(new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.4 }))); cap.position.y = 0.69; grp.add(cap);
  const glow = new THREE.Mesh(Ge(new THREE.SphereGeometry(0.24, 8, 6)), M(new THREE.MeshBasicMaterial({ color: 0xff8a7a, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }))); glow.position.y = 0.55; glow.raycast = () => { }; grp.add(glow);
  g.updateMatrixWorld(true);
  const e = { mesh: grp, pos: new THREE.Vector3(0, 0.55, 0).applyMatrix4(grp.matrixWorld), taken: false, hidden: false, mapKind: "spray", isSpray: true, label: BALANCE.spray.text.label,
    onTake: () => { TL.send({ type: "action", action: { type: "take_spray" } }); TL.pushToast(BALANCE.spray.text.taken, true); TL.playTone({ freq: 420, type: "triangle", duration: 0.25, gain: 0.22, slideTo: 760 }); } };
  hut.pickups.push(e); TL.ammoBoxes.push(e); hut.spray = e;
}

// push the player out of the walls (the doorway stays open); skipped when above the roof line (jumping) or far away
const _hl = { x: 0, z: 0 };
export function hutCollide(pos, rad) {
  for (const h of HS.huts) {
    const dx = pos.x - h.pos.x, dz = pos.z - h.pos.z;
    if (dx * dx + dz * dz > 49) continue;
    if (pos.y > h.pos.y + HC.size.wallH + 0.4) continue;
    const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
    let lx = dx * c - dz * s, lz = dx * s + dz * c; // world -> hut-local (rotation about Y by yaw)
    const Wd = HC.size.w, Dp = HC.size.d, T = HC.size.wallT, DG = HC.size.door, seg = (Wd - DG) / 2;
    const rects = [[-Wd / 2, Wd / 2, -Dp / 2, -Dp / 2 + T], [-Wd / 2, -Wd / 2 + T, -Dp / 2, Dp / 2], [Wd / 2 - T, Wd / 2, -Dp / 2, Dp / 2], [-Wd / 2, -DG / 2, Dp / 2 - T, Dp / 2], [DG / 2, Wd / 2, Dp / 2 - T, Dp / 2]];
    for (const [x0, x1, z0, z1] of rects) {
      const ex0 = x0 - rad, ex1 = x1 + rad, ez0 = z0 - rad, ez1 = z1 + rad;
      if (lx > ex0 && lx < ex1 && lz > ez0 && lz < ez1) {
        const pxn = lx - ex0, pxp = ex1 - lx, pzn = lz - ez0, pzp = ez1 - lz, m = Math.min(pxn, pxp, pzn, pzp);
        if (m === pxn) lx = ex0; else if (m === pxp) lx = ex1; else if (m === pzn) lz = ez0; else lz = ez1;
      }
    }
    pos.x = h.pos.x + lx * c + lz * s; pos.z = h.pos.z - lx * s + lz * c; // hut-local -> world
  }
}

export function updateHuts() {
  if (!TL || !HS.huts.length) { if (TL) TL.G.inStormHut = false; return; }
  const G = TL.G, p = TL.player; if (!p) return;
  let inStorm = false;
  for (const h of HS.huts) {
    const dx = p.position.x - h.pos.x, dz = p.position.z - h.pos.z, c = Math.cos(h.yaw), s = Math.sin(h.yaw);
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    const inside = Math.abs(lx) < HC.size.w / 2 - 0.15 && Math.abs(lz) < HC.size.d / 2 - 0.15 && Math.abs(p.position.y - h.pos.y) < 2.2;
    if (h.roof.visible === inside) h.roof.visible = !inside; // see into the hut from the third-person camera
    if (inside && !h.entered) { h.entered = true; TL.pushToast(HC.text[h.kind + "Enter"], true); }
    if (inside && h.kind === "storm") inStorm = true;
    if (h.spray && !h.spray.taken && G.view && G.view.sprayTaken) { h.spray.taken = true; h.spray.mesh.visible = false; } // already picked up (before a refresh)
  }
  if (inStorm !== !!G.inStormHut) { G.inStormHut = inStorm; if (inStorm && G.view && G.view.weather === "storm") TL.pushToast(HC.text.stormSafe, true); }
}

// ── ground cover: undergrowth, litter and grass (was undergrowth.js, debris.js, grass.js) ──────────────────────────────────────────────────────────────────────────────────────────
const hv = (x, y, z) => { const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); };
// Knee-high leafy undergrowth for the Whispering Forest: real Poly Haven "shrub_03" plants (CC0, models/shrub.glb, four variants of ~2000
// triangles each, 1k colour + normal map) set in loose, uneven clusters around the player (about 28 m). One InstancedMesh per variant, so four
// draw calls. Purely visual: no collision, no gameplay. Cells are hashed, so the same cell always grows the same plant (nothing flickers as you
// walk). Nothing grows on dirt tracks, steep slopes, the beach, inside landmarks or on top of a pickup / resource node. Off on Low quality,
// about half as many on Medium.

const R_U = 28, CELL_U = 3.1, CAP_U = 34; // CAP_U: instances per variant
let U_U = null;

const posOf = (o) => (o && (o.pos || (o.mesh && o.mesh.position))) || null;

function setupUndergrowth(ctx, uTime) {
  const { THREE, scene, gltfLoader } = ctx;
  disposeUndergrowth(scene);
  if (!gltfLoader) return;
  const token = {}; U_U = { ctx, token, kinds: [], group: null, cx: 1e9, cz: 1e9, cache: new Map() };
  gltfLoader.load("/models/shrub.glb", (gltf) => {
    if (!U_U || U_U.token !== token) return; // the world was rebuilt while the file was loading
    const group = new THREE.Group(); group.name = "undergrowth";
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const geo = o.geometry.clone(); geo.computeBoundingBox();
      const bb = geo.boundingBox, c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
      geo.translate(-c.x, -bb.min.y, -c.z); // stands on the ground at its own centre
      const mat = o.material.clone(); mat.side = THREE.DoubleSide; mat.roughness = 0.88; mat.metalness = 0;
      mat.onBeforeCompile = (shader) => { // a slow sway in the wind, strongest at the top
        shader.uniforms.uTime = uTime;
        shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;")
          .replace("#include <begin_vertex>", `#include <begin_vertex>
            { float tip = clamp(position.y / ${sz.y.toFixed(3)}, 0.0, 1.0); tip *= tip; vec3 wp = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
              transformed.x += sin(uTime * 1.2 + wp.x * 0.4 + wp.z * 0.27) * 0.05 * tip * ${sz.y.toFixed(3)};
              transformed.z += cos(uTime * 0.95 + wp.z * 0.45 + wp.x * 0.2) * 0.035 * tip * ${sz.y.toFixed(3)}; }`);
      };
      const mesh = new THREE.InstancedMesh(geo, mat, CAP_U); mesh.frustumCulled = false; mesh.count = 0; mesh.castShadow = false; mesh.receiveShadow = true; mesh.raycast = () => { };
      group.add(mesh); U_U.kinds.push({ mesh, h: sz.y });
    });
    if (!U_U.kinds.length) return;
    scene.add(group); U_U.group = group; U_U.cx = U_U.cz = 1e9;
  }, undefined, () => { /* no file: the forest simply has no extra undergrowth */ });
}

function disposeUndergrowth(scene) {
  if (!U_U) return;
  if (U_U.group) { scene.remove(U_U.group); for (const k of U_U.kinds) { k.mesh.geometry.dispose(); const m = k.mesh.material; if (m.map) m.map.dispose(); if (m.normalMap) m.normalMap.dispose(); m.dispose(); k.mesh.dispose(); } }
  U_U = null;
}

function updateUndergrowth(px, pz, outdoors, level) {
  if (!U_U || !U_U.group) return;
  const off = outdoors === false;
  U_U.group.visible = !off;
  if (off) return;
  if (Math.hypot(px - U_U.cx, pz - U_U.cz) < 3) return;
  U_U.cx = px; U_U.cz = pz;
  const { THREE, islandHeight, pathFactor, zoneBlocked, nodes, artifacts } = U_U.ctx;
  const keep = level === "low" ? 0.25 : level === "medium" ? 0.5 : 1;
  if (U_U.cache.size > 20000) U_U.cache.clear();
  const blockers = []; for (const list of [nodes, artifacts]) if (list) for (const o of list) { const p = posOf(o); if (p) blockers.push(p); }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), col = new THREE.Color();
  const i0 = Math.floor((px - R_U) / CELL_U), i1 = Math.ceil((px + R_U) / CELL_U), j0 = Math.floor((pz - R_U) / CELL_U), j1 = Math.ceil((pz + R_U) / CELL_U), cand = [];
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const x = (i + 0.15 + hv(i, j, 6.1) * 0.7) * CELL_U, z = (j + 0.15 + hv(j, i, 2.9) * 0.7) * CELL_U, d = Math.hypot(x - px, z - pz);
    if (d > R_U) continue;
    const key = i * 100003 + j; let c = U_U.cache.get(key);
    if (c === undefined) {
      // clusters: the plants gather in loose patches with open ground between them
      const patch = 0.5 + 0.5 * Math.sin(x * 0.07 + Math.sin(z * 0.05) * 2.4) * Math.sin(z * 0.08 + Math.cos(x * 0.06) * 2.0), r0 = hv(i * 1.9, j * 0.7, 4.4);
      const h = islandHeight(x, z); let ok = r0 < 0.12 + 0.55 * patch * patch && h > 0.9 && !(zoneBlocked && zoneBlocked(x, z));
      if (ok && Math.hypot(islandHeight(x + 0.8, z) - h, islandHeight(x, z + 0.8) - h) > 0.6) ok = false;
      if (ok && pathFactor(x, z) > 0.1) ok = false;
      if (ok) for (const p of blockers) { const dx = p.x - x, dz = p.z - z; if (dx * dx + dz * dz < 4) { ok = false; break; } }
      c = ok ? { x, z, h, a: hv(i, j, 1.3), b: hv(j, i, 7.7), v: Math.floor(hv(i * 3.1, j * 1.3, 8.8) * 4) } : null;
      U_U.cache.set(key, c);
    }
    if (c) cand.push({ c, d });
  }
  cand.sort((a, b) => a.d - b.d);
  const n = U_U.kinds.map(() => 0), cap = Math.floor(CAP_U * keep);
  for (const { c, d } of cand) {
    const k = U_U.kinds[c.v % U_U.kinds.length], idx = U_U.kinds.indexOf(k); if (n[idx] >= cap) continue;
    const fade = 1 - Math.min(1, Math.max(0, (d - R_U * 0.75) / (R_U * 0.25))); if (fade <= 0.05) continue;
    const s = (1.5 + c.a * 1.3) * fade, hs = s * (0.85 + c.b * 0.35);
    e.set((c.b - 0.5) * 0.12, c.a * 6.28, (c.a - 0.5) * 0.12); q.setFromEuler(e); pos.set(c.x, c.h - 0.03, c.z); scl.set(s, hs, s);
    m4.compose(pos, q, scl); k.mesh.setMatrixAt(n[idx], m4);
    const t = 0.72 + c.b * 0.35; k.mesh.setColorAt(n[idx], col.setRGB(t * (0.9 + c.a * 0.12), t, t * 0.88)); n[idx]++;
  }
  U_U.kinds.forEach((k, i) => { k.mesh.count = n[i]; k.mesh.instanceMatrix.needsUpdate = true; if (k.mesh.instanceColor) k.mesh.instanceColor.needsUpdate = true; });
}

// ── forest-floor litter ──────────────────────────────────────────────────────────────────────────────────────────
// Forest-floor litter for the Whispering Forest: fallen sticks, dead leaves and small stones scattered on the ground around the player (about 22 m).
// Four draw calls in total (InstancedMesh). Purely visual: no collision, no gameplay. Cells are hashed, so the same cell always holds the same
// litter (nothing flickers as you walk). Nothing lies on steep slopes, the beach, inside landmarks or on top of a pickup / resource node.
// Sticks and leaves also gather along the dirt tracks (as in the reference), stones stay off them. Off on Low quality, half density on Medium.

const R_D = 22, CELL_D = 0.8, STICK_CAP = 520, LEAF_CAP = 1500, STONE_CAP = 320;
let D_D = null;


function stickGeometry(THREE) { // a slightly bent, tapering twig of unit length lying along +y (rotated flat per instance)
  const g = new THREE.CylinderGeometry(0.012, 0.024, 1, 5, 6); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) + Math.sin(y * 3.1) * 0.03); p.setZ(i, p.getZ(i) + Math.sin(y * 2.3 + 1) * 0.02); }
  g.computeVertexNormals(); return g;
}
function leafGeometry(THREE) { // a small curled leaf card
  const g = new THREE.PlaneGeometry(0.16, 0.22, 2, 3); g.rotateX(-Math.PI / 2); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, Math.abs(p.getX(i)) * 0.55 + p.getZ(i) * p.getZ(i) * 0.4);
  g.computeVertexNormals(); return g;
}
function stoneGeometry(THREE) { // an irregular pebble
  const g = new THREE.IcosahedronGeometry(1, 1); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.78 + 0.22 * Math.sin(x * 4.1 + y * 2.7) * Math.cos(z * 3.6 - y * 1.3) + 0.08 * Math.sin((x + z) * 7);
    p.setXYZ(i, x * k, y * k * 0.62, z * k);
  }
  g.computeVertexNormals(); return g;
}
function leafTexture(THREE) { // one drawn dead leaf (alpha-cut), tinted per instance
  const c = document.createElement("canvas"); c.width = 64; c.height = 96; const x = c.getContext("2d");
  x.translate(32, 90); x.fillStyle = "#b9a46a"; x.beginPath(); x.moveTo(0, 0);
  x.bezierCurveTo(30, -18, 34, -62, 0, -88); x.bezierCurveTo(-34, -62, -30, -18, 0, 0); x.fill();
  x.strokeStyle = "rgba(60,40,15,.75)"; x.lineWidth = 2; x.beginPath(); x.moveTo(0, 2); x.lineTo(0, -80); x.stroke();
  x.lineWidth = 1; for (let i = 1; i < 6; i++) { x.beginPath(); x.moveTo(0, -i * 13); x.lineTo(14, -i * 13 - 10); x.moveTo(0, -i * 13); x.lineTo(-14, -i * 13 - 10); x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 2; return t;
}

function setupDebris(ctx) {
  const { THREE, scene } = ctx;
  disposeDebris(scene);
  const loader = new THREE.TextureLoader(), tex = [];
  const load = (url, srgb, rep) => { const t = loader.load(url, undefined, undefined, () => { /* missing file: the plain colour stays */ }); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; tex.push(t); return t; };
  const bark = load("/models/bark_broad.jpg", true, 1), rock = load("/models/rock_forest.jpg", true, 1), rockN = load("/models/rock_forest_n.jpg", false, 1), leaf = leafTexture(THREE); tex.push(leaf);
  const geos = [stickGeometry(THREE), leafGeometry(THREE), stoneGeometry(THREE)];
  const mats = [
    new THREE.MeshStandardMaterial({ map: bark, roughness: 0.95, color: 0xd9c9a8 }),
    new THREE.MeshStandardMaterial({ map: leaf, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ map: rock, normalMap: rockN, roughness: 0.92, color: 0xcfc8bc }),
  ];
  const caps = [STICK_CAP, LEAF_CAP, STONE_CAP], meshes = geos.map((g, i) => { const m = new THREE.InstancedMesh(g, mats[i], caps[i]); m.frustumCulled = false; m.castShadow = false; m.receiveShadow = i !== 1; m.count = 0; m.raycast = () => { }; scene.add(m); return m; });
  D_D = { ctx, meshes, geos, mats, tex, cx: 1e9, cz: 1e9, cache: new Map() };
}

function disposeDebris(scene) {
  if (!D_D) return;
  for (const m of D_D.meshes) { scene.remove(m); m.dispose(); }
  for (const g of D_D.geos) g.dispose(); for (const m of D_D.mats) m.dispose(); for (const t of D_D.tex) t.dispose();
  D_D = null;
}

const LEAF_COLORS = [[0.36, 0.27, 0.14], [0.3, 0.22, 0.1], [0.42, 0.34, 0.16], [0.26, 0.29, 0.11], [0.34, 0.2, 0.1], [0.2, 0.15, 0.08]];

function updateDebris(px, pz, outdoors, level) {
  if (!D_D) return;
  const off = outdoors === false;
  for (const m of D_D.meshes) m.visible = !off;
  if (off) { D_D.job = null; return; }
  if (!D_D.job) {
    if (Math.hypot(px - D_D.cx, pz - D_D.cz) < 2) return;
    D_D.cx = px; D_D.cz = pz; D_D.job = layoutDebris(px, pz, level);
  }
  if (D_D.job.next().done) D_D.job = null;
}
function* layoutDebris(px, pz, level) { // a generator: it hands control back (yield) when this frame's time is used up and goes on in the next one; the result is built apart and put in place at the end
  const { THREE, islandHeight, pathFactor, zoneBlocked, nodes, artifacts } = D_D.ctx;
  const keep = level === "low" ? 0.25 : level === "medium" ? 0.5 : 1;
  if (D_D.cache.size > 60000) D_D.cache.clear();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), col = new THREE.Color();
  const blockers = []; for (const list of [nodes, artifacts]) if (list) for (const o of list) { const p = posOf(o); if (p) blockers.push(p); }
  const caps = [STICK_CAP, LEAF_CAP, STONE_CAP];
  if (!D_D.sM) { D_D.sM = caps.map((c) => new Float32Array(c * 16)); D_D.sC = caps.map((c) => new Float32Array(c * 3)); }
  const sM = D_D.sM, sC = D_D.sC;
  const i0 = Math.floor((px - R_D) / CELL_D), i1 = Math.ceil((px + R_D) / CELL_D), j0 = Math.floor((pz - R_D) / CELL_D), j1 = Math.ceil((pz + R_D) / CELL_D), cand = []; let work = 0;
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    if ((++work & 63) === 0 && sliceOver()) yield;
    const x = (i + 0.1 + hv(i, j, 3.3) * 0.8) * CELL_D, z = (j + 0.1 + hv(j, i, 8.1) * 0.8) * CELL_D, d = Math.hypot(x - px, z - pz);
    if (d > R_D) continue;
    const key = i * 100003 + j; let c = D_D.cache.get(key);
    if (c === undefined) {
      const h = islandHeight(x, z); let ok = h > 0.8 && !(zoneBlocked && zoneBlocked(x, z));
      if (ok && Math.hypot(islandHeight(x + 0.6, z) - h, islandHeight(x, z + 0.6) - h) > 0.7) ok = false;
      if (ok) for (const p of blockers) { const dx = p.x - x, dz = p.z - z; if (dx * dx + dz * dz < 1.3) { ok = false; break; } }
      const pf = ok ? pathFactor(x, z) : 0;
      const patch = 0.5 + 0.5 * Math.sin(x * 0.23 + Math.sin(z * 0.17) * 2) * Math.sin(z * 0.21 + Math.cos(x * 0.13) * 1.6); // litter gathers in drifts
      c = ok ? { x, z, h, pf, patch, a: hv(i, j, 1.1), b: hv(j, i, 5.7), c: hv(i * 1.7, j * 0.6, 9.3) } : null;
      D_D.cache.set(key, c);
    }
    if (c) cand.push({ c, d });
  }
  cand.sort((a, b) => a.d - b.d);
  const cap = [Math.floor(STICK_CAP * keep), Math.floor(LEAF_CAP * keep), Math.floor(STONE_CAP * keep)], n = [0, 0, 0];
  for (const { c, d } of cand) {
    if ((++work & 63) === 0 && sliceOver()) yield;
    const fade = 1 - Math.min(1, Math.max(0, (d - R_D * 0.75) / (R_D * 0.25))); if (fade <= 0.05) continue;
    const onPath = c.pf > 0.2;
    if (n[1] < cap[1] && c.a < (0.42 + 0.5 * c.patch) * (onPath ? 1.1 : 1)) { // dead leaves: several per cell in a drift
      for (let k = 0; k < 2 && n[1] < cap[1]; k++) {
        const rr = hv(c.a * 91 + k, c.b * 53, 2.2), ang = rr * 6.28, off2 = 0.1 + hv(k, c.c * 71, 4.1) * 0.35;
        e.set(0.1 * (rr - 0.5), ang, 0.12 * (c.b - 0.5)); q.setFromEuler(e);
        pos.set(c.x + Math.cos(ang) * off2, c.h + 0.012, c.z + Math.sin(ang) * off2); const s = (0.45 + rr * 0.5) * fade; scl.set(s, s, s);
        m4.compose(pos, q, scl); m4.toArray(sM[1], n[1] * 16);
        const lc = LEAF_COLORS[Math.floor(hv(c.b * 33 + k, rr * 17, 1.9) * LEAF_COLORS.length) % LEAF_COLORS.length], t = 0.8 + rr * 0.4; col.setRGB(lc[0] * t, lc[1] * t, lc[2] * t).toArray(sC[1], n[1] * 3); n[1]++;
      }
    }
    if (n[0] < cap[0] && c.b < (onPath ? 0.2 : 0.08) + 0.06 * c.patch) { // a fallen stick
      const len = (0.35 + c.c * 1.3) * fade, th = 0.8 + c.a * 1.2;
      e.set((c.a - 0.5) * 0.25, c.b * 62.8, Math.PI / 2 + (c.c - 0.5) * 0.2, "YXZ"); q.setFromEuler(e);
      pos.set(c.x, c.h + 0.012 + th * 0.012, c.z); scl.set(th, len, th);
      m4.compose(pos, q, scl); m4.toArray(sM[0], n[0] * 16); const t = 0.7 + c.a * 0.5; col.setRGB(t * (0.75 + c.c * 0.2), t * 0.78, t * 0.7).toArray(sC[0], n[0] * 3); n[0]++;
    }
    if (!onPath && n[2] < cap[2] && c.c < 0.12) { // a stone, sometimes in a small group
      const s = (0.05 + c.a * c.a * 0.2) * fade;
      e.set(c.b * 6, c.a * 6.28, c.c * 6); q.setFromEuler(e); pos.set(c.x, c.h + s * 0.15, c.z); scl.set(s * (1 + c.b * 0.6), s, s * (1 + c.a * 0.4));
      m4.compose(pos, q, scl); m4.toArray(sM[2], n[2] * 16); const t = 0.75 + c.b * 0.35; col.setRGB(t, t * 0.97, t * 0.93).toArray(sC[2], n[2] * 3); n[2]++;
    }
  }
  D_D.meshes.forEach((m, i) => putInstances(m, sM[i], sC[i], n[i], col));
}

// ── wind-blown grass and wildflowers ──────────────────────────────────────────────────────────────────────────────────────────
// Dense, wind-blown 3D grass for the Whispering Forest. About 8000 small clumps (7 curved blades each, ~60 triangles) are drawn in ONE draw call
// around the player, plus a sprinkle of wildflowers in a second one. The photo tufts in terrain.js (setupNearPlants) stay as the detailed layer
// right next to you; this layer fills the field out to ~30 m so the ground reads as a knee-high meadow instead of bare patches.
// Purely visual: no collision, no gameplay. Cells are hashed, so the same cell always grows the same clump (nothing flickers as you walk), and
// the blades never stand on paths, steep slopes, the beach or inside landmarks. Off on Low quality, half density on Medium.

const R_G = 30, CELL_G = 0.62, CAP_G = 3500, FLOWER_CAP = 300;
let G_G = null;


function clumpGeometry(THREE) {
  const pos = [], nor = [], col = [], idx = [];
  let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const BLADES = 11, SEG = 4;
  for (let b = 0; b < BLADES; b++) {
    const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * 0.2, ox = Math.cos(a) * rr, oz = Math.sin(a) * rr;
    const face = rnd() * Math.PI * 2, fx = Math.cos(face), fz = Math.sin(face), wx = -fz, wz = fx; // fx/fz: the way it leans, wx/wz: its width axis
    const h = 0.26 + rnd() * 0.3, w = 0.022 + rnd() * 0.022, lean = 0.3 + rnd() * 0.7, base = pos.length / 3; // short blades that arch over
    const shade = 0.7 + rnd() * 0.4, dry = rnd() < 0.18 ? 1 : 0; // a few straw-coloured blades in every clump
    for (let s = 0; s <= SEG; s++) {
      const t = s / SEG, y = t * h, bend = lean * Math.pow(t, 1.7) * h, half = w * (1 - t * 0.92) * 0.5 + (s === SEG ? 0 : 0);
      for (const side of s === SEG ? [0] : [-1, 1]) {
        pos.push(ox + fx * bend + wx * half * side, y, oz + fz * bend + wz * half * side);
        nor.push(0, 1, 0);
        const k = (0.3 + 0.7 * t) * shade; if (dry) col.push(0.34 * k + 0.12 * t, 0.3 * k + 0.1 * t, 0.12 * k); else col.push(0.12 * k + 0.1 * t, 0.3 * k + 0.2 * t, 0.07 * k + 0.03 * t); // dark root, softer tip
      }
    }
    for (let s = 0; s < SEG; s++) {
      const i = base + s * 2;
      if (s < SEG - 1) idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); else idx.push(i, i + 1, i + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return g;
}

function flowerGeometry(THREE) { // a thin stem and a small flat five-petal head
  const pos = [], col = [], idx = [], P = 5;
  const stemH = 0.34;
  pos.push(-0.006, 0, 0, 0.006, 0, 0, 0, stemH, 0); col.push(0.12, 0.3, 0.08, 0.12, 0.3, 0.08, 0.2, 0.42, 0.1); idx.push(0, 1, 2);
  const c = pos.length / 3; pos.push(0, stemH + 0.005, 0); col.push(1.0, 0.85, 0.3);
  for (let p = 0; p < P; p++) {
    const a0 = (p / P) * Math.PI * 2, a1 = ((p + 0.5) / P) * Math.PI * 2, a2 = ((p + 1) / P) * Math.PI * 2, i = pos.length / 3;
    pos.push(Math.cos(a0) * 0.02, stemH, Math.sin(a0) * 0.02, Math.cos(a1) * 0.06, stemH + 0.012, Math.sin(a1) * 0.06, Math.cos(a2) * 0.02, stemH, Math.sin(a2) * 0.02);
    col.push(1, 1, 1, 1, 1, 1, 1, 1, 1); idx.push(c, i, i + 1, c, i + 1, i + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  g.computeVertexNormals(); return g;
}

function windMaterial(THREE, uTime, extra) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        { float tip = clamp(position.y / ${extra.height}, 0.0, 1.0); tip *= tip;
          vec3 wp = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float gust = sin(uTime * 1.5 + wp.x * 0.33 + wp.z * 0.21) * 0.6 + sin(uTime * 2.9 + wp.x * 0.85 + wp.z * 0.62) * 0.25 + sin(uTime * 0.45 + wp.x * 0.06 + wp.z * 0.09) * 0.8;
          transformed.x += gust * 0.2 * tip * ${extra.sway}; transformed.z += (gust * 0.45 + sin(uTime * 2.1 + wp.z * 0.7) * 0.12) * 0.12 * tip * ${extra.sway}; }`);
    shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>", `#include <normal_fragment_begin>
      normal = normalize(normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz) * 0.8 + normal * 0.2); // lit like the ground: no dark back faces`);
  };
  return mat;
}

function setupGrass(ctx, uTime) {
  const { THREE, scene } = ctx;
  disposeGrass(scene);
  const geo = clumpGeometry(THREE), fgeo = flowerGeometry(THREE);
  const mat = windMaterial(THREE, uTime, { height: "0.55", sway: "0.6" }), fmat = windMaterial(THREE, uTime, { height: "0.34", sway: "0.5" });
  const mesh = new THREE.InstancedMesh(geo, mat, CAP_G), flowers = new THREE.InstancedMesh(fgeo, fmat, FLOWER_CAP);
  for (const m of [mesh, flowers]) { m.frustumCulled = false; m.castShadow = false; m.receiveShadow = true; m.count = 0; m.raycast = () => { }; scene.add(m); }
  G_G = { ctx, mesh, flowers, geo, fgeo, mat, fmat, cx: 1e9, cz: 1e9, cache: new Map(), ready: true };
}

function disposeGrass(scene) {
  if (!G_G) return;
  scene.remove(G_G.mesh); scene.remove(G_G.flowers);
  G_G.geo.dispose(); G_G.fgeo.dispose(); G_G.mat.dispose(); G_G.fmat.dispose(); G_G.mesh.dispose(); G_G.flowers.dispose();
  G_G = null;
}

const PALETTE_G = [[1.0, 1.0, 1.0], [0.85, 1.05, 0.7], [1.15, 1.0, 0.65], [0.7, 0.9, 0.7], [1.45, 1.1, 0.55]]; // lush, fresh, yellow-green, deep green, dry gold
const FLOWER_COLORS = [[0.95, 0.35, 0.55], [1.0, 1.0, 0.95], [1.0, 0.85, 0.2], [0.65, 0.45, 0.95], [1.0, 0.5, 0.25]];

// level: "low" | "medium" | "high" (the same names as the quality setting in terrain.js)
function updateGrass(px, pz, outdoors, level) {
  if (!G_G || !G_G.ready) return;
  const off = outdoors === false; // Low quality keeps a thin cover (a quarter), it is no longer switched off
  G_G.mesh.visible = G_G.flowers.visible = !off;
  if (off) { G_G.job = null; return; }
  if (!G_G.job) {
    if (Math.hypot(px - G_G.cx, pz - G_G.cz) < 2.5) return; // lay the clumps out again only after a few metres
    G_G.cx = px; G_G.cz = pz; G_G.job = layoutGrass(px, pz, level);
  }
  if (G_G.job.next().done) G_G.job = null;
}
function* layoutGrass(px, pz, level) { // a generator (see layoutDebris)
  const { THREE, islandHeight, pathFactor, zoneBlocked } = G_G.ctx;
  const keep = level === "low" ? 0.25 : level === "medium" ? 0.5 : 1, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), col = new THREE.Color();
  if (G_G.cache.size > 90000) G_G.cache.clear();
  if (!G_G.sM) { G_G.sM = new Float32Array(CAP_G * 16); G_G.sC = new Float32Array(CAP_G * 3); G_G.fM = new Float32Array(FLOWER_CAP * 16); G_G.fC = new Float32Array(FLOWER_CAP * 3); }
  const sM = G_G.sM, sC = G_G.sC, fM = G_G.fM, fC = G_G.fC;
  const i0 = Math.floor((px - R_G) / CELL_G), i1 = Math.ceil((px + R_G) / CELL_G), j0 = Math.floor((pz - R_G) / CELL_G), j1 = Math.ceil((pz + R_G) / CELL_G);
  const cand = []; let work = 0;
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    if ((++work & 63) === 0 && sliceOver()) yield;
    const x = (i + 0.1 + hv(i, j, 1.7) * 0.8) * CELL_G, z = (j + 0.1 + hv(j, i, 4.3) * 0.8) * CELL_G, d = Math.hypot(x - px, z - pz);
    if (d > R_G) continue;
    const key = i * 100003 + j;
    let c = G_G.cache.get(key);
    if (c === undefined) { // whether and how tall a clump grows here never changes: worked out once
      const h = islandHeight(x, z);
      let ok = h > 0.75 && !(zoneBlocked && zoneBlocked(x, z));
      if (ok && Math.hypot(islandHeight(x + 0.7, z) - h, islandHeight(x, z + 0.7) - h) > 0.55) ok = false; // steep
      const pf = ok ? pathFactor(x, z) : 1;
      const thin = pf > 0.45 ? 0 : 1 - Math.min(1, pf * 2.2); // grass thins out towards the dirt tracks and leaves them bare
      // meadow patches: some stretches grow thicker and taller than others
      const patch = 0.55 + 0.45 * Math.sin(x * 0.11 + Math.sin(z * 0.07) * 2.1) * Math.sin(z * 0.13 + Math.cos(x * 0.05) * 1.7);
      c = ok && thin > 0 ? { x, z, h, thin, patch, r1: hv(i, j, 9.1), r2: hv(j, i, 2.7), r3: hv(i * 1.3, j * 0.7, 6.2) } : null;
      G_G.cache.set(key, c);
    }
    if (c) cand.push({ c, d });
  }
  cand.sort((a, b) => a.d - b.d); // nearest first: when the cap is hit it is the far edge that thins out
  const cap = Math.floor(CAP_G * keep), fcap = Math.floor(FLOWER_CAP * keep);
  let n = 0, nf = 0;
  for (const { c, d } of cand) {
    if ((++work & 63) === 0 && sliceOver()) yield;
    if (n >= cap && nf >= fcap) break;
    const fade = 1 - Math.min(1, Math.max(0, (d - R_G * 0.72) / (R_G * 0.28)));
    if (fade <= 0.02) continue;
    if (c.r3 < 0.06 && nf < fcap) { // a wildflower
      e.set((c.r1 - 0.5) * 0.3, c.r2 * 6.28, (c.r2 - 0.5) * 0.3); q.setFromEuler(e); pos.set(c.x, c.h - 0.02, c.z); const fs = (0.8 + c.r1 * 0.7) * fade; scl.set(fs, fs, fs);
      m4.compose(pos, q, scl); m4.toArray(fM, nf * 16); const fc = FLOWER_COLORS[Math.floor(c.r2 * FLOWER_COLORS.length) % FLOWER_COLORS.length]; col.setRGB(fc[0], fc[1], fc[2]).toArray(fC, nf * 3); nf++;
      continue;
    }
    if (n >= cap || c.r3 > c.thin * (0.55 + 0.45 * c.patch) + 0.02) continue;
    let pi = Math.floor(c.r2 * PALETTE_G.length) % PALETTE_G.length; if (pi === 4 && c.r1 > 0.35) pi = 0; // dry gold is rare
    const pal = PALETTE_G[pi], t = 0.85 + c.r1 * 0.3;
    const hh = (0.6 + c.r1 * 0.55) * (0.75 + 0.3 * c.patch) * fade, ww = 0.85 + c.r2 * 0.6;
    e.set((c.r2 - 0.5) * 0.2, c.r1 * 6.28, (c.r1 - 0.5) * 0.2); q.setFromEuler(e); pos.set(c.x, c.h - 0.02, c.z); scl.set(ww, hh, ww);
    m4.compose(pos, q, scl); m4.toArray(sM, n * 16); col.setRGB(pal[0] * t, pal[1] * t, pal[2] * t).toArray(sC, n * 3); n++;
  }
  putInstances(G_G.mesh, sM, sC, n, col); putInstances(G_G.flowers, fM, fC, nf, col);
}

// ── Areas on both islands (was zones.js) ────────────────────────────────────────────────────────────────────────────────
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

export const ZN = { indoor: [], active: false, map: "", spots: {}, pads: [], cliffs: [], groups: [], res: { geo: [], mat: [] }, found: new Set(), anchors: {}, vehicle: null, entrances: [], gates: {}, anims: [], solids: [], river: null, lookoutTop: null, lookoutSeen: false };
let TLZ = null; // ctx from client.js
export function initZones(ctx) { TLZ = ctx; }

const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

// ── layout: where everything is (deterministic: same places every game) ─────────────────────────────────────
export function layoutZones(mapId, baseH, worldSeed, layout, partAt, caves) { // layout: { area: { a, r } } chosen by the server (zoneLayoutFor); without it the same shuffle is worked out here from the seed
  ZN.indoor = []; ZN.active = false; ZN.map = mapId; ZN.spots = {}; ZN.pads = []; ZN.cliffs = []; ZN.anchors = {}; ZN.found = new Set(); ZN.vehicle = null; ZN.entrances = []; ZN.gates = {}; ZN.anims = []; ZN.solids = []; ZN.river = null; ZN.lookoutTop = null; ZN.lookoutSeen = false; ZN.partAt = partAt || {};
  const S = BALANCE.map.scale, base0 = Z.maps[mapId] || Z.maps.forest;
  const defs = layout ? applyZoneLayout(base0, layout) : worldSeed && Z.shuffleAreas ? shuffleZoneSlots(base0, worldSeed, baseH, S) : base0; // no seed = the original fixed layout
  for (const [name, d] of Object.entries(defs)) {
    if (caves && ((name === "hidden" && caves.hidden === false) || (name === "sealed" && caves.sealed === false))) continue; // Easy / Medium: this cave does not exist (no entrance, no marker, no pad)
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
const TINT = { sealed: [0x3b4a34, 16], shipwreck: [0xd8c58e, 26], camp: [0x7a5c3a, 18], wreckage: [0x453d36, 16], settlement: [0x8a7050, 22], circle: [0x6d7868, 18], hidden: [0x34503a, 16], lumber: [0x6b5636, 16], station: [0x55604a, 14], cabin: [0x5a4a30, 13], swamp: [0x2b3626, 22], waterfall: [0x4a5a50, 14], tower: [0x7a7060, 12] }; // [colour, radius in metres]
const TINT_DESERT = { sealed: [0x8a7458, 16], shipwreck: [0xe8d6a0, 26], camp: [0xa8845a, 18], wreckage: [0x5a4a3a, 16], settlement: [0xb8946a, 22], hidden: [0x8a6a3e, 16], temple: [0xb89a68, 18], library: [0xc8a870, 16], quarry: [0x8a7a68, 20], watchtower: [0xa89060, 12], riverbed: [0xb0905c, 16], caravan: [0xa07a4a, 14] };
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
  for (const k in P) if (P[k] === partName && (ZN.anchors[k] || /^cave[1-4]$/.test(k))) return ZN.map === "ruins" ? spotText(k, "ruins") : (Z.text.partWhere[k] || spotText(k));
  return "somewhere out in the wild";
}

// slopes steeper than steepBlock cannot be walked up (the cliff face); sliding along the face still works
const _gH = (x, z) => TLZ.islandHeight(x, z);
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
// Props are modelled flat at the height of the spot, but a place whose ground is cut or uneven (the dry riverbed's channel) needs each prop on the ground under it, or it hangs in the air.
function groundSnap(g, s) { g.updateMatrixWorld(true); const v = new TLZ.THREE.Vector3(); for (const c of g.children) { c.getWorldPosition(v); c.position.y += TLZ.islandHeight(v.x, v.z) - s.h; } g.updateMatrixWorld(true); }
function placeGroup(g, s) { g.position.set(s.x, s.h, s.z); g.rotation.y = s.yaw; g.updateMatrixWorld(true); TLZ.scene.add(g); TLZ.decor.push(g); ZN.groups.push(g); }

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
  placeGroup(g, s); TLZ.scene.add(fl); ZN.groups.push(fl);
  TLZ.addPickupBeam(fl, 0x7dd9ff, true);
  const flItem = { mesh: fl, pos: new THREE.Vector3(fp.x, s.h + 0.8, fp.z), taken: false, hidden: true, label: Z.text.flashlightLabel, carry: "light", carryKey: "flashlight", onTake: () => { TLZ.send({ type: "action", action: { type: "take_gear", item: "flashlight" } }); TLZ.pushToast(Z.text.flashlight, true); TLZ.playTone({ freq: 520, type: "triangle", duration: 0.25, gain: 0.25, slideTo: 880 }); } };
  TLZ.ammoBoxes.push(flItem);
  if (TLZ.G.view && TLZ.G.view.hasFlashlight) { // after a refresh the server still says you carry it: it is not lying in the crate again
    flItem.taken = true; TLZ.softHide(fl); (TLZ.G.carried || (TLZ.G.carried = {})).flashlight = { mesh: fl, dy: fl.position.y - TLZ.islandHeight(fp.x, fp.z), item: flItem };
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
  TLZ.scene.add(g); TLZ.decor.push(g); ZN.groups.push(g);
  const open = new THREE.Mesh(K.geo("open", () => new THREE.BoxGeometry(1, 1, 1)), K.basic(0x000000, { transparent: true, opacity: 0 })); // invisible mesh for the pickup entry
  open.position.set(x + outX * (big ? 1.6 : 1.2), h + 1, z + outZ * (big ? 1.6 : 1.2)); TLZ.scene.add(open); ZN.groups.push(open);
  TLZ.ammoBoxes.push({ mesh: open, pos: new THREE.Vector3(x + outX * 1.8, h, z + outZ * 1.8), taken: false, hidden: true, label: TLZ.enterCave ? BALANCE.caves.text.enter : Z.text.sealedLabel, onTake: () => { if (TLZ.enterCave) { TLZ.enterCave(key); return false; } TLZ.pushToast(Z.text.sealed, true); TLZ.playTone({ freq: 140, type: "square", duration: 0.18, gain: 0.12, slideTo: 100 }); return false; } });
  ZN.entrances.push({ key, x, z, h, outX, outZ, big });
  return g;
}

// ── Phase 3 locations ───────────────────────────────────────────────────────────────────────────────────────────
// Six new places per island (BALANCE.zones.maps). Each one is built from primitives and has a purpose: a clue note (the parts list shows what it says),
// supplies, a key, a gated part, or a view. Anything the player takes is saved on the server (items / hutsLooted), never given twice.
// Gates: ZN.gates[key]() is true while that location's part is still locked. Solids: walls and doors the player cannot walk through.
export function setConfigNotes(n) { ZN.cfgNotes = n || {}; } // the difficulty's notes: the floating ones in the caves and what it changes in the existing ones (difficulty.js notesFor)
const LT = Z.text.loc, NOTES = () => { const base = Z.text.notes[ZN.map] || Z.text.notes.forest, cfg = ZN.cfgNotes || {}, out = {}; for (const id in base) out[id] = cfg[id] ? Object.assign({}, base[id], cfg[id]) : base[id]; for (const id in cfg) if (!out[id]) out[id] = cfg[id]; return out; };
const hasItem = (id) => !!(TLZ.G.view && (TLZ.G.view.items || []).includes(id));
const collect = (id) => { if (!hasItem(id)) TLZ.send({ type: "action", action: { type: "collect_item", id } }); };
const entryAt = (s, lx, lz, ly, label, onTake) => { // an interaction spot in a location's local frame (invisible mesh + the shared pickup list)
  const p = worldAt(s, lx, lz), h = TLZ.islandHeight(p.x, p.z) + ly;
  const mesh = new TLZ.THREE.Mesh(new TLZ.THREE.BoxGeometry(0.2, 0.2, 0.2), new TLZ.THREE.MeshBasicMaterial({ visible: false })); mesh.position.set(p.x, h, p.z); TLZ.scene.add(mesh); ZN.groups.push(mesh);
  const e = { mesh, pos: new TLZ.THREE.Vector3(p.x, h, p.z), taken: false, hidden: true, label, onTake }; TLZ.ammoBoxes.push(e); return e;
};
// A clue note: shows its text and saves it once. The digit in it ({d}) is picked by the server for this run and only arrives once the note is collected.
export function readNote(id) {
  const n = NOTES()[id]; if (!n) return;
  const show = () => { const d = TLZ.G.view && TLZ.G.view.noteDigits && TLZ.G.view.noteDigits[id]; TLZ.pushToast(n.text.replace("{d}", d ? d.digit : "?").replace("{where}", partWhere("Spark plugs")), true); };
  TLZ.playTone({ freq: 300, type: "sine", duration: 0.3, gain: 0.18, slideTo: 460 });
  if (hasItem(id)) show(); else { collect(id); setTimeout(show, 500); setTimeout(() => TLZ.pushToast(LT.noteSaved, true), 3300); }
}
// Medium: once the glowing cave note has told where the code is, a soft glow and a beam mark the note that holds it (until its digit is taken), so it is easy to find. Works for both players (G.view is the shared run state).
const codeGlow = (s, lx, lz, ly, id) => {
  const T = TLZ.THREE, p = worldAt(s, lx, lz), g = new T.Group(); g.position.set(p.x, TLZ.islandHeight(p.x, p.z) + ly - 0.6, p.z); g.visible = false;
  const add = { transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false };
  const halo = new T.Mesh(new T.SphereGeometry(0.6, 12, 10), new T.MeshBasicMaterial(Object.assign({ color: 0xffe9a8, opacity: 0.3 }, add))); halo.position.y = 0.6; halo.raycast = () => { };
  const beam = new T.Mesh(new T.CylinderGeometry(0.2, 0.4, 7, 12, 1, true), new T.MeshBasicMaterial(Object.assign({ color: 0xffe9a8, opacity: 0.16, side: T.DoubleSide }, add))); beam.position.y = 3.5; beam.raycast = () => { };
  g.add(halo, beam); TLZ.scene.add(g); ZN.groups.push(g);
  ZN.anims.push((t) => {
    const v = TLZ.G.view, cc = codeFor(TLZ.G.map, TLZ.G.difficulty), known = TLZ.G.difficulty === "medium" && cc.mode === "single" && singleCodeNote(cc) === id && !!v && (v.items || []).includes("n-hidden-parts");
    g.visible = known && !(v.noteDigits && v.noteDigits[id]); if (g.visible) halo.scale.setScalar(1 + Math.sin(t * 3) * 0.18);
  });
};
const noteEntry = (s, lx, lz, ly, id) => entryAt(s, lx, lz, ly, LT.noteLabel, () => { readNote(id); return false; });
const crateEntry = (s, lx, lz, ly, id) => entryAt(s, lx, lz, ly, LT.crate, () => { // food + water, once (server: hutsLooted)
  if (((TLZ.G.view && TLZ.G.view.hutsLooted) || []).includes(id)) { TLZ.pushToast(LT.crateEmpty, true); return false; }
  if (TLZ.lootGate({ type: "hut_supplies", id })) return false; // backpack full / only part fits: handled there, the crate stays
  TLZ.send({ type: "action", action: { type: "hut_supplies", id } }); TLZ.pushToast(LT.crateTaken + medNote(id), true); TLZ.playTone({ freq: 360, type: "triangle", duration: 0.3, gain: 0.25, slideTo: 640 });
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
function anchor(key, s, lx, lz, y = PART_Y) { const p = worldAt(s, lx, lz); ZN.anchors[key] = new TLZ.THREE.Vector3(p.x, TLZ.islandHeight(p.x, p.z) + y, p.z); }

// A building the player can walk into: W x D (inner size, metres), doorway in the +Z wall at x = 0. client.js uses it for the interior view:
// roofs (and dunes in front of it) are hidden while you are inside, the camera stays inside the walls and an EXIT arrow points at the door.
function indoor(s, W, D, roofs, hides) {
  const door = worldAt(s, 0, D / 2 + 0.2);
  ZN.indoor.push({ x: s.x, z: s.z, yaw: s.yaw, hw: W / 2, hd: D / 2, door: { x: door.x, z: door.z }, out: { x: Math.sin(s.yaw), z: Math.cos(s.yaw) }, roofs: roofs || [], hides: hides || [], name: s.name });
}
// code lock: a small keypad entry that opens the number prompt (client.js). Solving it saves "solved-<key>" on the server.
function keypad(s, key, lx, lz, ly) {
  entryAt(s, lx, lz, ly, () => (hasItem("solved-" + key) ? LT.codeSolvedLabel : LT.codeLabel), () => {
    if (hasItem("solved-" + key)) { TLZ.pushToast(LT.codeSolvedLabel, true); return false; }
    TLZ.openCode(LT.codeTitle, (code) => TLZ.trySolve(key, code), () => { TLZ.pushToast(LT.codeRight, true); TLZ.playTone({ freq: 520, type: "triangle", duration: 0.3, gain: 0.25, slideTo: 880 }); }, () => { TLZ.pushToast(LT.codeWrong, true); TLZ.playTone({ freq: 140, type: "square", duration: 0.2, gain: 0.15, slideTo: 90 }); });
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
  anchor("lumber", s, 3.4, 4.4, 1.0); // (Easy: a vehicle part can lie on the workbench)
  for (const [x, z, w, d] of [[-6, -3, 3.8, 2], [-6.6, 1.2, 3.8, 1.8], [5.5, -5, 3.8, 1.8]]) solidAt(s, x, z, w, d); // the log piles
  entryAt(s, 3.9, 4.5, 1.0, LT.keyLabel, () => { if (hasItem("key-cabin")) { TLZ.pushToast(LT.crateEmpty, true); return false; } collect("key-cabin"); TLZ.pushToast(LT.keyTaken, true); TLZ.playTone({ freq: 420, type: "triangle", duration: 0.25, gain: 0.22, slideTo: 700 }); return false; });
  noteEntry(s, 3.0, 4.9, 1.0, "n-lumber"); crateEntry(s, -3.6, 5.2, 0.7, "loc-lumber");
  if (TLZ.G.map === "forest" && TLZ.G.difficulty === "easy") return; // Easy: there is no cave to break open, so no Heavy Rock Breaker
  breakerItem(K, s, -0.9, 2.9, 0); // the Heavy Rock Breaker that opens the sealed cave
  if (TLZ.G.seats && TLZ.G.seats.length > 1 && !TLZ.G.spectator) breakerItem(K, s, 5.0, 4.6, 1); // two players: a second hammer a few steps away, on the ground beside the workbench with the red toolbox, one for each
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
    if (!hasItem("key-cabin")) { TLZ.pushToast(LT.cabinNeedKey, true); TLZ.playTone({ freq: 130, type: "square", duration: 0.2, gain: 0.14, slideTo: 90 }); return false; }
    collect("opened-cabin"); TLZ.pushToast(LT.cabinOpened, true); TLZ.playTone({ freq: 240, type: "triangle", duration: 0.35, gain: 0.25, slideTo: 420 }); return false;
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
  entryAt(s, 0, 2.4, 0.3, LT.waterfallWater, () => { // the pool at the foot of the falls: fresh water, same as a pond
    if (TLZ.G.view && TLZ.G.view.stamina < 12) { TLZ.pushToast(LT.waterfallExhausted, true); return false; }
    if (TLZ.startPickupAnim) TLZ.startPickupAnim(); // (bends down to the water, like picking up food)
    TLZ.send({ type: "action", action: { type: "gather", resource: "water" } }); TLZ.playTone({ freq: 500, duration: 0.18, gain: 0.2, slideTo: 700 }); return false;
  });
}
function buildTower(K, P, s) { // radio tower: a steel mast with a blinking light; the radio in the shed holds a code digit and reveals every place on the map
  const { THREE, box, cyl } = K, g = new THREE.Group(), steel = K.mat(0x8b9094, 0.5, 0.6), shed = K.mat(0x6a6e66, 0.9), red = K.basic(0xff2a1a);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) cyl(g, 0.06, 0.1, 18, steel, x * 1.1, 9, z * 1.1, -z * 0.04, 0, x * 0.04, 5);
  for (let y = 1.5; y < 17; y += 1.8) for (const [dx, dz, ry] of [[0, -1, 0], [0, 1, 0], [-1, 0, 1.57], [1, 0, 1.57]]) box(g, 2.2, 0.05, 0.05, steel, dx * 1.05, y, dz * 1.05, 0, ry, 0);
  box(g, 0.1, 6, 0.1, steel, 0, 19, 0);
  const beacon = new THREE.Mesh(K.geo("bcn", () => new THREE.SphereGeometry(0.25, 8, 6)), red); beacon.position.y = 22.3; g.add(beacon);
  box(g, 3.2, 2.4, 2.6, shed, 4, 1.2, 1); box(g, 3.4, 0.16, 2.8, K.mat(0x4a4e48, 0.9), 4, 2.5, 1); box(g, 0.6, 1.0, 0.4, K.mat(0x2a2d2f, 0.5, 0.4), 4, 1.0, 2.1); box(g, 0.3, 0.1, 0.05, K.basic(0x38ff7a), 4, 1.3, 2.32);
  placeGroup(g, s);
  anchor("tower", s, 6.6, 1, 0.75);
  ZN.anims.push((t) => { beacon.visible = Math.sin(t * 3.2) > 0; });
  solidAt(s, 4, 1, 3.2, 2.6); solidAt(s, 0, 0, 2.7, 2.7); // the shed and the mast
  codeGlow(s, 4, 3.0, 1.0, "n-tower");
  entryAt(s, 4, 3.0, 1.0, LT.radioLabel, () => {
    TLZ.pushToast(LT.radioText, true); setTimeout(() => readNote("n-tower"), 1800); // the radio log: its digit comes from the server like every other note
    if (!hasItem("n-tower")) { revealAllPlaces(); setTimeout(() => TLZ.pushToast(LT.lookoutMap, true), 6500); }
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
  for (let i = 0; i < 6; i++) { let dx, dz; do { dx = (R() - 0.5) * 11; dz = (R() - 0.5) * 10; } while (dz > 0 && Math.abs(dx) < 6.5); rock(g, 1.2 + R() * 1.4, sand, dx, 0.2, dz, 1.8, 0.6, 1.5, R() * 6); } // the dunes burying it (never in front of the door: the way in and out stays clear)
  const dunes = g.children.slice(dune0, dune0 + 6);
  const slab = new THREE.Group(); g.add(slab); box(slab, 1.6, H - 0.7, 0.3, sd, 0, (H - 0.7) / 2, D / 2); for (let i = 0; i < 3; i++) box(slab, 0.28, 0.28, 0.04, rune, -0.5 + i * 0.5, 1.4, D / 2 + 0.17);
  box(g, 0.6, 1.0, 0.5, sd, -1.4, 0.5, 1.8); box(g, 0.5, 0.05, 0.4, wood, -1.4, 1.02, 1.8, 0.3, 0, 0);                                                          // lectern with a page
  const kpKey = K.basic(0x59f0d0, { transparent: true, opacity: 0.95 }); // the keypad: a stone post beside the door with a panel of glowing keys (you see what you enter the code into)
  { const kp = new THREE.Group(); box(kp, 0.7, 1.3, 0.45, sd, 0, 0.65, 0); box(kp, 0.55, 0.5, 0.06, K.mat(0x1d1a16, 0.6), 0, 1.0, 0.24);
    for (let r = 0; r < 3; r++) for (let c2 = 0; c2 < 3; c2++) box(kp, 0.1, 0.1, 0.04, kpKey, -0.16 + c2 * 0.16, 0.86 + r * 0.14, 0.28);
    kp.position.set(2.0, 0, D / 2 + 0.5); g.add(kp); }
  placeGroup(g, s);
  indoor(s, W - t, D - t, g.children.filter((o) => o.position.y > H + 0.05), dunes);
  for (const [x, z, w, d] of [[0, -D / 2, W, t], [-W / 2, 0, t, D], [W / 2, 0, t, D], [-(W + 1.6) / 4, D / 2, (W - 1.6) / 2, t], [(W + 1.6) / 4, D / 2, (W - 1.6) / 2, t]]) solidAt(s, x, z, w, d);
  solidAt(s, 0, D / 2, 1.6, t, () => !hasItem("solved-library"));
  ZN.anims.push(() => { slab.visible = !hasItem("solved-library"); });
  anchor("library", s, 1.0, -1.6, 0.9);
  ZN.anims.push(() => { kpKey.color.setHex(hasItem("solved-library") ? 0x59ff7a : 0x59f0d0); });
  keypad(s, "library", 2.0, D / 2 + 1.3, 1.1);
  noteEntry(s, -1.4, 1.8, 1.1, "n-library");
}
function buildQuarry(K, P, s) { // quarry pit: cut stone blocks, a crane, carts; a foreman's note and a supply crate at the bottom
  const { THREE, box, cyl, rock } = K, g = new THREE.Group(), R = mkRand(115), st = K.mat(0xb09a76, 1), sd = K.mat(0x8c7a5c, 1), wood = K.mat(P.wood, 0.9), dk = K.mat(P.woodDark, 0.95);
  const blocks = []; // the cut stone blocks stand in a ring round the pit, low (below eye height), never over the note / crate / cart / tool in the middle, and you cannot walk into them (you used to get lost inside them)
  for (let i = 0; i < 9; i++) { const ang = (i / 9) * Math.PI * 2 + R() * 0.4, rad = 7 + R() * 2.5, bx = Math.cos(ang) * rad, bz = Math.sin(ang) * rad, bw = 1.6 + R() * 1.2, bh = 0.7 + R() * 0.5, bd = 1.2 + R() * 0.9; box(g, bw, bh, bd, i % 2 ? st : sd, bx, bh / 2, bz, 0, 0, 0); blocks.push([bx, bz, bw, bd]); }
  for (const [x, z] of [[-2.6, -2], [2.6, -2]]) cyl(g, 0.12, 0.16, 7, dk, x, 3.5, z, 0, 0, x * 0.03, 6); box(g, 6, 0.2, 0.2, dk, 0, 6.9, -2); cyl(g, 0.03, 0.03, 4, K.mat(0x6b5a45, 1), 0, 4.8, -2, 0, 0, 0, 5); box(g, 0.8, 0.8, 0.8, st, 0, 2.6, -2); // crane with a hanging block
  box(g, 1.6, 0.6, 0.9, wood, 4, 0.7, 3); for (const x of [3.4, 4.6]) cyl(g, 0.3, 0.3, 0.1, dk, x, 0.3, 3.5, Math.PI / 2, 0, 0, 10);                                                   // cart
  for (let i = 0; i < 8; i++) { const ang = R() * Math.PI * 2, rad = 6.5 + R() * 4.5; rock(g, 0.3 + R() * 0.5, sd, Math.cos(ang) * rad, 0.25, Math.sin(ang) * rad, 1, 0.8, 1, R() * 6); } // (rocks only out at the rim)
  box(g, 0.9, 0.7, 0.8, wood, -3.6, 0.35, 3.2, 0, 0.4, 0);
  placeGroup(g, s);
  for (const x of [-2.6, 2.6]) solidAt(s, x, -2, 0.5, 0.5); // the crane's legs
  for (const [bx, bz, bw, bd] of blocks) solidAt(s, bx, bz, bw, bd);
  noteEntry(s, -3.6, 2.4, 0.9, "n-quarry"); crateEntry(s, -3.6, 3.2, 0.7, "loc-quarry");
  if (ruinsMediumSealed()) { breakerItem(K, s, 0.4, 3.4, 0); if (TLZ.G.seats && TLZ.G.seats.length > 1 && !TLZ.G.spectator) breakerItem(K, s, 1.8, 4.6, 1); } // Medium: the Heavy Rock Breaker for the sealed Hidden cave (a second one for the second player)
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
      if (!ZN.lookoutSeen) { ZN.lookoutSeen = true; revealAllPlaces(); setTimeout(() => TLZ.pushToast(LT.lookoutMap, true), 1200); }
      if (!hasItem("n-watchtower")) setTimeout(() => readNote("n-watchtower"), 3200);
    } };
  entryAt(s, LAD.x, LAD.zFoot, 1.0, () => (TLZ.G.lookout ? LT.lookoutDown : LT.lookoutUp), () => { TLZ.lookout(); return false; });
  noteEntry(s, 2.8, 2.8, 0.9, "n-watchtower"); codeGlow(s, 2.8, 2.8, 0.9, "n-watchtower");
}
function buildRiverbed(K, P, s) { // dry riverbed: cracked mud, bones, a stranded boat; a buried stash under the sand and a carved note
  const { THREE, box, cyl, rock } = K, g = new THREE.Group(), R = mkRand(117), bone = K.mat(0xd8d0b8, 0.9), wood = K.mat(P.wood, 0.9), st = K.mat(0x9a8566, 1);
  for (let i = 0; i < 6; i++) cyl(g, 0.03, 0.03, 0.5 + R() * 0.5, bone, (R() - 0.5) * 8, 0.04, (R() - 0.5) * 8, 0, R() * 6, Math.PI / 2, 5);
  box(g, 3.2, 0.4, 1.1, wood, -2, 0.35, -1.5, 0.15, 0.6, 0.2); box(g, 3.0, 0.05, 0.9, K.mat(0x4a3b2a, 1), -2, 0.52, -1.5, 0.15, 0.6, 0.2); // stranded rowing boat
  for (let i = 0; i < 8; i++) rock(g, 0.2 + R() * 0.4, st, (R() - 0.5) * 9, 0.2, (R() - 0.5) * 9, 1, 0.7, 1, R() * 6);
  rock(g, 0.9, st, 2.4, 0.35, 1.2, 1.5, 0.5, 1.2); // the flat stone with the note
  placeGroup(g, s); groundSnap(g, s); // (the channel is cut into the ground: bones, boat and rocks lay in the air above it)
  noteEntry(s, 2.4, 1.9, 0.8, "n-riverbed");
  entryAt(s, -0.6, 2.4, 0.2, LT.dryLabel, () => { if (((TLZ.G.view && TLZ.G.view.hutsLooted) || []).includes("loc-riverbed")) { TLZ.pushToast(LT.crateEmpty, true); return false; } if (TLZ.lootGate({ type: "hut_supplies", id: "loc-riverbed" })) return false; TLZ.send({ type: "action", action: { type: "hut_supplies", id: "loc-riverbed" } }); TLZ.pushToast(LT.dugUp, true); TLZ.playTone({ freq: 300, type: "triangle", duration: 0.3, gain: 0.22, slideTo: 560 }); });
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
// ── the sealed caves (Whispering Forest): the new Sealed cave and the Hidden cave ──────────────────────────────────
// A rock face whose cave mouth is blocked by seven big boulders. With the Heavy Rock Breaker (a tool found in the lumber camp) E starts breaking them, one strike
// at a time, top boulders first; stepping away pauses it. Each boulder that falls stops blocking (ZN.solids), and when the last one is down the mouth is open, the
// server remembers it (open_sealed) and client.js is told (TLZ.sealed.opened) so the zombies can come out. client.js provides TLZ.sealed: strike / fall / opened / restore.
const SCS = {}; // site key ("sealed", "hidden") -> its state
const breakers = []; // the Heavy Rock Breaker(s) lying at the lumber camp: one in a one-player game, two in a two-player game (each hammer can be taken once; { g: group, entry, slot })
const siteKeys = { sealed: { open: "sealedOpen", event: "zombieEvent" }, hidden: { open: "hiddenOpen", event: "hiddenEvent" } };
function lumpyBoulder(THREE) {
  const geo = new THREE.IcosahedronGeometry(1, 2), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.8 + 0.2 * Math.sin(x * 3.1 + y * 2.3) * Math.cos(z * 2.7 - y * 1.7) + 0.1 * Math.sin((x + z) * 5.3 + y * 4.1); p.setXYZ(i, x * k, y * k * 0.92, z * k); }
  geo.computeVertexNormals(); return geo;
}
const scText = () => BALANCE.sealedCave.text;
const ruinsMediumSealed = () => ZN.map === "ruins" && !!TLZ.G && (TLZ.G.difficulty === "medium" || TLZ.G.difficulty === "hard"); // Lost Civilization, Medium and Hard: the Hidden cave is sealed with boulders too (the Heavy Rock Breaker lies in the quarry)
const noToolText = () => (ZN.map === "ruins" ? scText().noTool.replace("The old lumber camp might have a tool.", "The old quarry might have a tool.") : scText().noTool);
function sealedWorld(site, lx, ly, lz) { const s = site.info.s, p = worldAt(s, lx, lz); return { x: p.x, y: s.h + ly, z: p.z }; }
// ── the cave mound (the look of all three cave entrances, after public/assets/caves.jpg) ───────────────────────────
// A grassy, moss-covered hill of old rock with a dark arch cut into the front, ferns and hanging vines, and a muddy track with puddles
// leading up to it. The Sealed cave and the Hidden cave block the arch with boulders (see buildSealedSite); the cliff cave (the Deep cave) leaves it open.
const isDesert = () => ZN.map === "ruins"; // the Lost Civilization's caves look like the red sandstone ones: red rock, dry hanging roots, dry shrubs, a sandy track
function moundGeometry(THREE) { // a lumpy dome: weathered rock low down and on the steep sides, deep green moss and grass on top. The arch of the cave is CUT OUT of its front, so the way in is really open
  const src = new THREE.IcosahedronGeometry(1, 4), sp = src.attributes.position, pos = [], col = [], SX = 8.4, SY = 5.6, SZ = 5.6, CY = -0.1, CZ = -4.4; // (the mesh is placed with this scale and position)
  const sm = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const tv = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], tc = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let t = 0; t < sp.count; t += 3) {
    let cx = 0, cy = 0, cz = 0;
    for (let v = 0; v < 3; v++) {
      const x = sp.getX(t + v), y = sp.getY(t + v), z = sp.getZ(t + v), k = 1 + 0.1 * Math.sin(x * 3.3 + z * 2.1) * Math.cos(y * 2.7 + x) + 0.06 * Math.sin((x - z) * 6.3 + y * 3), yy = Math.max(y * k, -0.08);
      tv[v] = [x * k, yy, z * k]; cx += x * k * SX; cy += yy * SY + CY; cz += z * k * SZ + CZ;
      const top = sm(0.1, 0.45, y + 0.14 * Math.sin(x * 5.1) * Math.cos(z * 4.3)), patch = 0.5 + 0.5 * Math.sin(x * 9.1 + z * 7.3) * Math.cos(y * 8.7 - x * 3.1), rk = 0.62 + 0.1 * patch; // (multiplied with the rock texture, when it is loaded)
      tc[v] = isDesert() ? [rk * 1.3 * (1 - top) + 0.84 * top * (0.85 + 0.3 * patch), rk * 0.72 * (1 - top) + 0.56 * top * (0.85 + 0.3 * patch), rk * 0.5 * (1 - top) + 0.34 * top] : [rk * (1 - top) + 0.34 * top * (0.8 + 0.4 * patch), rk * 0.98 * (1 - top) + (0.56 + 0.12 * patch) * top, rk * 0.9 * (1 - top) + 0.24 * top];
    }
    cx /= 3; cy /= 3; cz /= 3;
    if (cz > -3.4 && Math.abs(cx) < 2.4 && cy > -0.25 && cy < 1.9 + Math.sqrt(Math.max(0, 2.4 * 2.4 - cx * cx))) continue; // inside the arch: no hill here
    for (let v = 0; v < 3; v++) { pos.push(tv[v][0], tv[v][1], tv[v][2]); col.push(tc[v][0], tc[v][1], tc[v][2]); }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  const uv = []; for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] * 1.75 + pos[i + 2] * 0.55, pos[i + 1] * 1.1 + pos[i + 2] * 0.75); // a simple projection so the rock texture can cover it
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); geo.computeVertexNormals(); return geo;
}
// Real stone for the cave mounds: two photoscanned rock formations (rock_face_01 / 02) and a mossy rock texture, both from Poly Haven (CC0), loaded by client.js (TLZ.caveAssets).
// Without them (not loaded yet) the mound falls back to the plain lumpy rocks, so a cave is never missing.
function caveStone(THREE) { // a mossy photo-textured material for the lumpy rocks and boulders (one per world, disposed with the zones)
  if (ZN.caveStone) return ZN.caveStone;
  const T = TLZ.caveAssets && TLZ.caveAssets.tex; if (!T) return null;
  const m = new THREE.MeshStandardMaterial({ map: T.rock.map, normalMap: T.rock.nor, roughnessMap: T.rock.rough, roughness: 1, color: isDesert() ? 0xe49a68 : 0xdfe8cc }); ZN.res.mat.push(m); ZN.caveStone = m; return m;
}
const FACE_CENTRE = { rock_face_01: [0.35, -1.55], rock_face_02: [-0.9, -0.12] }; // x / z middle of each formation's footprint (model units)
function placeFace(g, name, scale, cx, cz, ry, y) { // a clone of a real rock formation, standing with the middle of its footprint at (cx, cz) in the cave's frame
  const src = TLZ.caveAssets && TLZ.caveAssets.faces[name]; if (!src) return null;
  const o = src.clone(true), c = FACE_CENTRE[name], ox = c[0] * scale, oz = c[1] * scale, cs = Math.cos(ry), sn = Math.sin(ry);
  o.scale.setScalar(scale); o.rotation.y = ry; o.position.set(cx - (ox * cs + oz * sn), y || -0.03 * scale, cz - (-ox * sn + oz * cs)); g.add(o); return o;
}
// opts: { noHill: true } leaves the hill out (the cliff cave: the cliff is the hill)
function caveFacade(K, g, R, opts) {
  const { THREE, box, cyl } = K, o = opts || {}, stone = caveStone(THREE);
  const D = isDesert(); // desert: red sandstone, sand-coloured caps instead of moss, dry roots and dry yellow shrubs instead of green vines and ferns
  const rockA = (D ? [0xa65a34, 0x94502e, 0xb8683c, 0x8a4a2c, 0xc0763f] : [0x9a9486, 0x8b8678, 0x8a9272, 0x7a8466, 0xa49e8f]).map((c) => K.mat(c, 1, 0, { flatShading: true })), mossM = (D ? [0xc9a15a, 0xb88f4a, 0xd4ad66] : [0x5f8f3a, 0x4f7a32, 0x6fa043]).map((c) => K.mat(c, 1, 0, { flatShading: true }));
  const vineM = K.mat(D ? 0x8a6a3a : 0x4a7a30, 1, 0, { side: THREE.DoubleSide }), fernM = K.mat(D ? 0xb39a3a : 0x4b7d2c, 1, 0, { side: THREE.DoubleSide }), fern2 = K.mat(D ? 0xc8aa44 : 0x5f9a38, 1, 0, { side: THREE.DoubleSide }), rootM = K.mat(D ? 0x7a5a32 : 0x4a3622, 1);
  const lumpy = K.geo("sboulder", () => lumpyBoulder(THREE));
  const rock = (m, r, x, y, z, sx = 1, sy = 1, sz = 1) => K.put(g, lumpy, m, x, y, z, R() * 0.5, R() * 6, R() * 0.5, r * sx, r * sy, r * sz);
  const pick = () => stone || rockA[(R() * 5) | 0];
  // the hill behind everything (vertex-coloured, moss on top, the arch cut out of its front): it also closes every gap, so you never see sky or sea through the rocks
  if (!o.noHill) {
    if (!ZN.hillMat) { const T = TLZ.caveAssets && TLZ.caveAssets.tex; ZN.hillMat = T ? new THREE.MeshStandardMaterial({ map: T.rock.map, normalMap: T.rock.nor, roughnessMap: T.rock.rough, roughness: 1, vertexColors: true }) : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, vertexColors: true }); ZN.res.mat.push(ZN.hillMat); }
    const hill = K.put(g, K.geo("cmound", () => moundGeometry(THREE)), ZN.hillMat, 0, -0.1, -5.2, 0, 0, 0, 10.5, 6.6, 6.6); hill.castShadow = false;
  }
  // real rock formations: a wall on each side of the arch, a heavy brow above it, and a mass behind
  const real = !D && !!(TLZ.caveAssets && TLZ.caveAssets.faces.rock_face_01 && TLZ.caveAssets.faces.rock_face_02); // (the photo rock formations are grey and green: the desert caves use the red boulders instead)
  if (real) {
    placeFace(g, "rock_face_01", 1.5, -6.1, -1.7, 0.15); placeFace(g, "rock_face_02", 2.3, 5.9, -1.3, -0.25);
    placeFace(g, "rock_face_02", 1.55, 0, -1.9, 0.6, 3.75);
    if (!o.noHill) { placeFace(g, "rock_face_01", 2.1, 0, -6.4, 0.4); placeFace(g, "rock_face_01", 1.2, -8.6, -3.6, -0.6); placeFace(g, "rock_face_02", 1.9, 8.4, -3.8, 0.9); }
  }
  // arch stones and flank rocks (textured with the same mossy rock), each with a moss cap: the stacked, weathered look
  for (let a = 18; a <= 162; a += 18) { const rad = a * Math.PI / 180; rock(pick(), 0.62 + R() * 0.2, Math.cos(rad) * 2.75, 1.9 + Math.sin(rad) * 2.45, -0.15, 1.05, 0.95, 1); }
  for (const sg of [-1, 1]) for (const [x, y, z, r] of (real ? [[3.1, 0.7, 0.3, 0.9], [3.5, 1.9, 0.0, 0.8], [3.9, 3.1, -0.3, 0.8]] : [[3.9, 1.1, -0.4, 1.4], [5.1, 1.0, -0.8, 1.7], [4.4, 2.6, -0.9, 1.5], [6.3, 1.4, -1.6, 1.5], [3.6, 4.0, -1.5, 1.3], [5.4, 3.0, -1.7, 1.4], [7.2, 1.0, -2.2, 1.3]])) {
    const xx = sg * (x + (R() - 0.5) * 0.3); rock(pick(), r, xx, y, z, 1, 0.92, 1.05); if (y > 1.2 || R() < 0.8) rock(mossM[(R() * 3) | 0], r * 0.7, xx + (R() - 0.5) * 0.4, y + r * 0.7, z, 1.2, 0.34, 1.2);
  }
  if (!real) { rock(pick(), 1.9, 0, 5.3, -1.3, 1.9, 0.75, 1); rock(mossM[1], 1.3, 0, 6.0, -1.3, 1.8, 0.3, 1); for (const [x, y] of [[-1.8, 5.8], [1.9, 5.7]]) rock(mossM[(R() * 3) | 0], 1.0, x, y, -1.6, 1.2, 0.35, 1); }
  else for (const [x, y, z, s] of [[-5.5, 4.6, -1.7, 1.3], [5.8, 5.0, -1.4, 1.5], [0, 7.0, -2.0, 1.6], [-2.4, 6.2, -2.2, 1.0], [2.6, 6.4, -2.3, 1.1], [-7.4, 3.6, -2.4, 1.2], [7.6, 3.9, -2.5, 1.2]]) rock(mossM[(R() * 3) | 0], s, x, y, z, 1.2, 0.3, 1.2); // moss on top of the formations
  if (D) { // desert caves: big boulders pile up on both sides of the arch and behind and above it, so no daylight shows through gaps beside the opening (the wall used to have holes you could see through)
    for (const sg of [-1, 1]) for (const [x, y, z, r] of [[4.2, 3.2, -0.9, 1.6], [4.8, 1.2, -1.0, 1.5], [5.8, 2.8, -1.4, 1.9], [7.0, 1.2, -1.6, 1.8], [6.6, 4.4, -1.8, 1.8], [3.7, 5.0, -1.0, 1.3], [8.4, 2.8, -2.2, 2.0], [7.4, 0.8, -0.6, 1.2], [5.2, 0.7, 0.2, 1.1]]) rock(pick(), r, sg * (x + (R() - 0.5) * 0.3), y, z, 1.1, 1, 1.1);
    for (const [x, y, z, r] of [[0, 5.4, -2.2, 2.6], [-3.4, 4.6, -3, 2.7], [3.4, 4.6, -3, 2.7], [-6.4, 3.6, -3.2, 2.8], [6.4, 3.6, -3.2, 2.8], [0, 3.2, -4.2, 3.0], [-3.4, 2.0, -4, 2.4], [3.4, 2.0, -4, 2.4]]) rock(pick(), r, x, y, z, 1.2, 1, 1);
  }
  // the dark arch cut into the front: a flat arch-shaped plane, and an arch-shaped tunnel behind it
  const sh = new THREE.Shape(); sh.moveTo(-2.2, 0); sh.lineTo(-2.2, 1.9); sh.absarc(0, 1.9, 2.2, Math.PI, 0, true); sh.lineTo(2.2, 0); sh.lineTo(-2.2, 0);
  const archM = new THREE.Mesh(K.geo("carch", () => new THREE.ShapeGeometry(sh, 16)), K.basic(0x020202)); archM.position.set(0, 0, -0.4); g.add(archM);
  const tunnel = new THREE.Mesh(K.geo("ctunnel", () => new THREE.ExtrudeGeometry(sh, { depth: 3, bevelEnabled: false, curveSegments: 16 })), K.basic(0x030303)); tunnel.position.set(0, 0, -3.4); g.add(tunnel); // the dark behind it
  // growth: ferns and big leaves around the foot, vines and moss hanging off the arch and the rocks
  const vines = [];
  for (let i = 0; i < 18; i++) { const x = -3.2 + R() * 6.4, len = 0.9 + R() * 2.0, v = cyl(g, 0.015, 0.04, len, vineM, x, 4.7 - len / 2 - R() * 0.4, 0.2 + R() * 1.0, 0, 0, 0, 5); vines.push(v); }
  for (let i = 0; i < 6; i++) { const x = -3.8 + R() * 7.6, y = 1 + R() * 3.4; cyl(g, 0.05, 0.1, 0.8 + R() * 0.8, rootM, x, y, 0.5 + R() * 0.6, R() * 0.5, R() * 3, 0.5 + R() * 1.2, 5); }
  for (let c = 0; c < 18; c++) { // a fern: fronds fanning out from one point, low
    const a0 = R() * Math.PI * 2, rr = 3.2 + R() * 5.5, cx = Math.cos(a0) * rr, cz = Math.sin(a0) * rr * 0.55 + 0.8, n = 6 + ((R() * 4) | 0), mat = R() < 0.5 ? fernM : fern2;
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + R(), tilt = 0.9 + R() * 0.5; cyl(g, 0.0, 0.1, 1.1 + R() * 0.7, mat, cx + Math.cos(a) * 0.35, 0.45, cz + Math.sin(a) * 0.35, Math.sin(a) * tilt, 0, -Math.cos(a) * tilt, 4); }
  }
  for (let i = 0; i < 14; i++) { const x = -7 + R() * 14, z = -0.6 + R() * 2.4; K.plane(g, 0.55 + R() * 0.4, 1.0 + R() * 0.7, R() < 0.5 ? fernM : fern2, x, 0.6, z, -0.5 - R() * 0.7, R() * 6.28, 0); }
  // the muddy track out of the arch (Poly Haven mud, soft at the edges) and puddles
  const gradient = (hex, alpha, asAlphaMap) => K.geo("cgrad" + hex + alpha + asAlphaMap, () => { const cv = document.createElement("canvas"); cv.width = cv.height = 64; const x = cv.getContext("2d"), gr = x.createRadialGradient(32, 32, 2, 32, 32, 31), rgb = ((hex >> 16) & 255) + "," + ((hex >> 8) & 255) + "," + (hex & 255); if (asAlphaMap) { gr.addColorStop(0, "rgb(255,255,255)"); gr.addColorStop(0.55, "rgb(200,200,200)"); gr.addColorStop(1, "rgb(0,0,0)"); } else { gr.addColorStop(0, "rgba(" + rgb + "," + alpha + ")"); gr.addColorStop(0.55, "rgba(" + rgb + "," + alpha * 0.85 + ")"); gr.addColorStop(1, "rgba(" + rgb + ",0)"); } x.fillStyle = gr; x.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t; });
  const mudT = TLZ.caveAssets && TLZ.caveAssets.tex && TLZ.caveAssets.tex.mud;
  const patch = (hex, alpha, x, z, sx, sz, rough, rot, mud) => {
    const base = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
    const mat = mud && mudT ? new THREE.MeshStandardMaterial(Object.assign({ map: mudT.map, normalMap: mudT.nor, roughnessMap: mudT.rough, alphaMap: gradient(0xffffff, 1, true), roughness: 1 }, base)) : new THREE.MeshStandardMaterial(Object.assign({ map: gradient(hex, alpha, false), roughness: rough, metalness: rough < 0.3 ? 0.25 : 0 }, base));
    ZN.res.mat.push(mat);
    const m = new THREE.Mesh(K.geo("cpatch", () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), mat); m.position.set(x, 0.045, z); m.rotation.y = rot || 0; m.scale.set(sx, 1, sz); m.renderOrder = 1; g.add(m);
  };
  if (D) { patch(0xc99a5e, 0.85, 0, 5.2, 5.6, 11.5, 1, 0, false); patch(0xb4854c, 0.6, 0.3, 3.2, 4.4, 4.4, 1, 0.5, false); patch(0xd2a868, 0.7, -0.6, 9.4, 4.2, 5.2, 1, 0.9, false); } // a worn sandy track (no mud, no puddles in the desert)
  else {
  patch(0x5c4a34, 0.95, 0, 5.2, 5.6, 11.5, 1, 0, true); patch(0x4a3a28, 0.7, 0.3, 3.2, 4.4, 4.4, 1, 0.5, true); patch(0x6b5a40, 0.8, -0.6, 9.4, 4.2, 5.2, 1, 0.9, true); // the worn, muddy ground
  for (const [x, z, sx, sz, rot] of [[1.3, 4.6, 2.2, 1.4, 0.3], [-1.1, 7.4, 2.8, 1.8, -0.4], [0.7, 9.6, 2, 1.3, 0.8], [-1.7, 3.7, 1.5, 1.0, 0.1]]) patch(0x7fa2b4, 0.85, x, z, sx, sz, 0.12, rot, false); // the puddles
  }
  return { vines };
}

function buildSealedSite(K, P, s, key) {
  const { THREE } = K, g = new THREE.Group(), R = mkRand(key === "hidden" ? 137 : 131), C = BALANCE.sealedCave, site = SCS[key] = { key, boulders: [], order: [], work: false, nextAt: 0, struck: 0, state: "sealed", synced: false, lastT: 0, info: null, finishAt: 0, finishing: false, swingAt: 0, entry: null };
  const stone = caveStone(THREE), rockA = [0x9a9486, 0x8b8678, 0xa49e8f, 0x827d70].map((c) => K.mat(c, 1, 0, { flatShading: true })), mossM = K.mat(isDesert() ? 0xc9a15a : 0x5f8f3a, 1, 0, { flatShading: true }), lumpy = K.geo("sboulder", () => lumpyBoulder(THREE));
  const fc = caveFacade(K, g, R, null); // the hill, the arch, the runes, the growth, the muddy track
  // the boulders in the mouth: the bottom row of four, then two, then one on top. order = the way they come down (top first). Each wears a moss cap
  const spec = [[-1.8, 1.0, 0.5, 1.25], [-0.6, 1.0, 0.95, 1.3], [0.6, 1.0, 0.7, 1.25], [1.8, 1.0, 0.4, 1.2], [-1.1, 2.3, 0.55, 1.15], [1.1, 2.3, 0.5, 1.15], [0, 3.3, 0.4, 1.1]];
  site.boulders = spec.slice(0, C.boulders).map(([x, y, z, r], i) => {
    const m = K.put(g, lumpy, stone || rockA[i % 4], x, y, z, 0, 0, 0, r * 1.05, r * 0.9, r), b = { mesh: m, lx: x, ly: y, lz: z, r, alive: true, fall: null, s0: m.scale.clone() };
    K.put(m, lumpy, mossM, 0, 0.8, 0, 0, i, 0, 0.62, 0.3, 0.62); // the moss cap is a child mesh, so it falls with the boulder
    solidAt(s, x, z, r * 2, r * 1.8, () => b.alive); return b;
  });
  site.order = [6, 5, 4, 3, 2, 1, 0].filter((i) => i < site.boulders.length);
  // the hill and the arch can never be walked into, with or without the boulders
  solidAt(s, -5.4, -0.8, 6, 3.4); solidAt(s, 5.4, -0.8, 6, 3.4); solidAt(s, 0, -2.4, 6, 2);
  const vines = fc.vines;
  placeGroup(g, s);
  // where things are in the world (client.js uses it for the dust, the shaking, and to let the zombies out)
  const ox = Math.sin(s.yaw), oz = Math.cos(s.yaw);
  site.info = { key, s, outX: ox, outZ: oz, mouth: { x: s.x, z: s.z, h: s.h } };
  if (TLZ.sealed && TLZ.sealed.known) TLZ.sealed.known(site.info); // (client.js keeps it: the zombies of the other player's game are built from it)
  // the interaction spot in front of the boulders: examine / break / enter, depending on what is true now
  const hasBreaker = () => !!TLZ.G.hasBreaker;
  site.entry = entryAt(s, 0, 3.6, 1.0,
    () => (site.state === "open" ? BALANCE.caves.text.enter : site.work ? scText().breaking : hasBreaker() ? scText().breakLabel : scText().examine),
    () => {
      if (site.state === "open") { if (site.finishing || site.finishAt) return false; if (TLZ.enterCave) TLZ.enterCave(key); return false; }
      if (!hasBreaker()) { TLZ.pushToast(noToolText(), true); TLZ.playTone({ freq: 140, type: "square", duration: 0.18, gain: 0.12, slideTo: 100 }); return false; }
      if (site.work) return false; // already breaking: a second press never starts a second sequence
      site.work = true; site.nextAt = 0; site.swingAt = 0; return false;
    });
  ZN.entrances.push({ key, x: s.x + ox * 0.5, z: s.z + oz * 0.5, h: s.h, outX: ox, outZ: oz, big: true });
  ZN.anims.push((t) => { vines.forEach((v, i) => { v.rotation.z = Math.sin(t * 0.8 + i * 1.3) * 0.05; }); sealedTick(site, t); });
}
function buildCliffMouth(K, P, x, z, h, outX, outZ) { // the Deep cave: the same hill and arch as the sealed caves, but open (no boulders)
  const { THREE } = K, g = new THREE.Group(), R = mkRand(67), s = { x, z, h, yaw: Math.atan2(outX, outZ) }, fc = caveFacade(K, g, R, { noHill: true });
  placeGroup(g, s);
  // The mud, puddles and ferns in front of the arch are flat and sit at the height of the mouth, but the ground below the cliff slopes away: they hung in the air. Each one is put on the ground under it.
  for (const c of g.children) {
    if (c.position.z <= 1.0 || c.position.y >= 1.0) continue; // only what lies in front of the arch, low down (not the arch, rocks, vines)
    const w = c.getWorldPosition(new THREE.Vector3()); c.position.y += TLZ.islandHeight(w.x, w.z) - h;
  }
  solidAt(s, -5.4, -0.8, 6, 3.4); solidAt(s, 5.4, -0.8, 6, 3.4); solidAt(s, 0, -2.2, 5.2, 2.6);
  const open = new THREE.Mesh(K.geo("open", () => new THREE.BoxGeometry(1, 1, 1)), K.basic(0x000000, { transparent: true, opacity: 0 })); // invisible mesh for the pickup entry
  open.position.set(x + outX * 1.6, h + 1, z + outZ * 1.6); TLZ.scene.add(open); ZN.groups.push(open);
  TLZ.ammoBoxes.push({ mesh: open, pos: new THREE.Vector3(x + outX * 1.8, h, z + outZ * 1.8), taken: false, hidden: true, label: TLZ.enterCave ? BALANCE.caves.text.enter : Z.text.sealedLabel, onTake: () => { if (TLZ.enterCave) { TLZ.enterCave("cliffs"); return false; } TLZ.pushToast(Z.text.sealed, true); return false; } });
  ZN.entrances.push({ key: "cliffs", x, z, h, outX, outZ, big: true });
  ZN.anims.push((t) => { fc.vines.forEach((v, i) => { v.rotation.z = Math.sin(t * 0.8 + i * 1.3) * 0.05; }); });
}
function strikeSealed(site, t, remote) { // one blow of the Heavy Rock Breaker: shake the next boulder, dust, then it tumbles away (remote: the other player's blow, shown here too)
  const k = site.order[site.struck]; if (k === undefined) return;
  const b = site.boulders[k], last = site.struck === site.order.length - 1, w = sealedWorld(site, b.lx, b.ly, b.lz);
  b.alive = false; b.fall = { at: t + 0.32, vx: (Math.random() - 0.5) * 1.2, vy: 1.6, vz: 2.4 + Math.random() * 1.4, spin: (Math.random() - 0.5) * 4, bounced: 0, done: false };
  site.struck++; site.nextAt = t + Math.max(0.1, BALANCE.sealedCave.strikeSecs - BALANCE.sealedCave.impactSecs); // (the next swing starts now-ish: swing + recover = strikeSecs)
  if (TLZ.sealed) TLZ.sealed.strike(w, last, !!remote);
  if (!remote && TLZ.evt) TLZ.evt("sst", { s: site.key, n: site.struck }); // the other player sees the same stone come down
  if (last) {
    site.work = false; site.swingAt = 0; site.state = "open"; site.remoteLast = !!remote;
    if (!remote) TLZ.send({ type: "action", action: { type: "open_sealed", site: site.key } }); else if (TLZ.sealed) TLZ.sealed.stop(); // (their blow: they told the server, and my hammer, if it was up, comes down)
    site.finishing = true; // the cave only answers once the last boulder has finished falling (sealedTick)
  }
}
export function sealedRemoteStrike(key, n) { // the other player brought down stones: bring down the same ones here (a blow that was already shown is ignored)
  const site = SCS[key]; if (!site || !site.info || !(n > 0)) return;
  while (site.struck < n && site.state === "sealed" && site.struck < site.order.length) strikeSealed(site, site.lastT || 0, true);
}
function sealedTick(site, t) {
  if (!site.info) return;
  const dt = site.lastT ? Math.min(0.1, t - site.lastT) : 0; site.lastT = t;
  const v = TLZ.G.view, C = BALANCE.sealedCave, K = siteKeys[site.key];
  if (v && !site.synced) { // a saved game: the boulders are already gone
    site.synced = true;
    if (v[K.open] && site.state === "sealed") { for (const b of site.boulders) { b.alive = false; b.mesh.visible = false; } site.state = "open"; site.work = false; if (TLZ.sealed) TLZ.sealed.restore(site.info, !!v[K.event], false); }
  } else if (v && v[K.open] && site.state === "sealed") { // the other player opened it and their blows did not reach us in time (a lost message, a late join): after a few seconds it is simply open here too
    site.openSeenAt = site.openSeenAt || t;
    if (t - site.openSeenAt > 4) { for (const b of site.boulders) { b.alive = false; b.mesh.visible = false; } site.state = "open"; site.work = false; site.swingAt = 0; if (TLZ.sealed) TLZ.sealed.restore(site.info, !!v[K.event], true); }
  }
  if (v && breakers.length) { // a hammer that somebody has taken is gone for both players; once I hold one, the other hammer stays on the ground for my friend (no prompt for me)
    const gone = v.brkTaken || [];
    for (const b of breakers) {
      if (breakers.length === 1) { if (v.hasBreaker && b.g.visible) { b.g.visible = false; if (b.entry) b.entry.taken = true; } continue; } // (the tool is yours already: a saved game)
      if (gone.includes(b.slot) && b.g.visible) b.g.visible = false;
      if (b.entry) b.entry.taken = gone.includes(b.slot) || !!v.hasBreaker;
    }
  }
  if (site.work && TLZ.player) { // breaking: one blow every strikeSecs while you stay within reach. Each blow is a real swing: the hammer goes up, and comes down on the stone impactSecs later
    const m = site.info.mouth, d = Math.hypot(TLZ.player.position.x - m.x, TLZ.player.position.z - m.z);
    if (d > C.reach + 3) { site.work = false; site.swingAt = 0; TLZ.pushToast(scText().paused, true); if (TLZ.sealed) TLZ.sealed.stop(); }
    else if (!site.swingAt) { if (t >= site.nextAt) { site.swingAt = t; if (TLZ.sealed) TLZ.sealed.swing(site.info, C.impactSecs); } }
    else if (t >= site.swingAt + C.impactSecs) { site.swingAt = 0; strikeSealed(site, t); }
  }
  for (const b of site.boulders) { // a shake before the fall, then a tumble with a couple of bounces
    const f = b.fall; if (!f || f.done) continue;
    if (t < f.at) { const k = Math.max(0, (f.at - t) / 0.32); b.mesh.position.set(b.lx + (Math.random() - 0.5) * 0.14 * k, b.ly + (Math.random() - 0.5) * 0.08 * k, b.lz); continue; }
    f.vy -= 14 * dt; b.mesh.position.x += f.vx * dt; b.mesh.position.y += f.vy * dt; b.mesh.position.z += f.vz * dt; b.mesh.rotation.x += f.spin * dt; b.mesh.rotation.z += f.spin * 0.6 * dt;
    const ground = b.r * 0.62;
    if (b.mesh.position.y < ground) {
      b.mesh.position.y = ground;
      if (Math.abs(f.vy) > 2.2 && f.bounced < 2) { f.vy = -f.vy * 0.38; f.vz *= 0.6; f.bounced++; if (TLZ.sealed) TLZ.sealed.fall(sealedWorld(site, b.mesh.position.x, ground, b.mesh.position.z)); }
      else { const k60 = dt * 60; f.vy = 0; f.vz *= Math.pow(0.92, k60); f.vx *= Math.pow(0.92, k60); f.spin *= Math.pow(0.9, k60); } // (friction per second, not per frame: the same at any frame rate)
    }
    const rest = t - f.at; // once it has settled it sinks into the ground and is gone (it used to vanish in one frame)
    if (rest > 2.1) { const k = Math.max(0, 1 - (rest - 2.1) / 0.5); b.mesh.scale.copy(b.s0).multiplyScalar(k); if (k <= 0) { f.done = true; b.mesh.visible = false; } }
  }
  if (site.finishing && !site.finishAt && site.boulders.every((b) => !b.fall || b.fall.done)) site.finishAt = t + 0.5; // every boulder is down and out of the way: a short beat, then the cave answers
  if (site.finishAt && t >= site.finishAt) { site.finishAt = 0; site.finishing = false; if (TLZ.sealed) TLZ.sealed.opened(site.info, !(TLZ.G.view && TLZ.G.view[K.event]), !!site.remoteLast); }
}
// The Heavy Rock Breaker: lies by the stump in the lumber camp (built from buildLumber). The server keeps it (take_gear), like the spade.
function breakerItem(K, s, lx, lz, slot) {
  const { THREE, box, cyl } = K, g = new THREE.Group(), steel = K.mat(0x8b9094, 0.35, 0.75), wood = K.mat(0x6b4a2b, 0.9), dk = K.mat(0x3a3d40, 0.5, 0.6);
  cyl(g, 0.045, 0.05, 1.35, wood, 0, 0.1, 0, 0, 0, Math.PI / 2, 7);                    // the handle, lying on the ground
  box(g, 0.34, 0.3, 0.3, steel, 0.62, 0.22, 0); box(g, 0.1, 0.34, 0.34, dk, 0.82, 0.22, 0); box(g, 0.14, 0.1, 0.3, steel, 0.5, 0.42, 0); // the heavy head and a wedge
  box(g, 0.05, 0.05, 0.1, K.basic(0xffb04a), -0.6, 0.15, 0.06);                         // a spot of orange paint at the grip end
  const p = worldAt(s, lx, lz); g.position.set(p.x, TLZ.islandHeight(p.x, p.z), p.z); g.rotation.y = s.yaw + 0.6 + slot * 1.4; g.updateMatrixWorld(true);
  TLZ.scene.add(g); TLZ.decor.push(g); ZN.groups.push(g);
  const T = scText(), rec = { g, entry: null, slot };
  rec.entry = entryAt(s, lx, lz, 0.5, T.breakerLabel, () => {
    if (TLZ.G.hasBreaker) return false;
    const two = TLZ.G.seats && TLZ.G.seats.length > 1;
    if (two && (((TLZ.G.view && TLZ.G.view.brkTaken) || []).includes(slot))) { TLZ.pushToast("Your friend already took this one", true); return false; }
    TLZ.send({ type: "action", action: two ? { type: "take_gear", item: "breaker", slot } : { type: "take_gear", item: "breaker" } }); g.visible = false;
    TLZ.pushToast(T.breakerTaken, true);
  });
  breakers.push(rec);
  if (TLZ.addPickupBeam) TLZ.addPickupBeam(g, 0xffb04a, true);
}

const LOCATIONS = { sealed: (K, P, s) => buildSealedSite(K, P, s, "sealed"), lumber: buildLumber, station: buildStation, cabin: buildCabin, swamp: buildSwamp, waterfall: buildWaterfall, tower: buildTower, temple: buildTemple, library: buildLibrary, quarry: buildQuarry, watchtower: buildWatchtower, riverbed: buildRiverbed, caravan: buildCaravan };

export function resetZones() {
  for (const g of ZN.groups) { if (g.removeFromParent) g.removeFromParent(); }
  ZN.groups.length = 0;
  for (const g of ZN.res.geo) g.dispose(); for (const m of ZN.res.mat) m.dispose();
  ZN.res.geo.length = 0; ZN.res.mat.length = 0; ZN.entrances.length = 0; ZN.gates = {}; ZN.anims = []; ZN.solids = []; ZN.lookoutTop = null;
  for (const k in SCS) delete SCS[k]; breakers.length = 0; ZN.caveStone = null; ZN.hillMat = null;
}

export function buildZones(mapId) {
  resetZones();
  const THREE = TLZ.THREE, K = makeKit(THREE), P = palette(mapId), sp = ZN.spots;
  if (sp.shipwreck) buildShipwreck(K, P, sp.shipwreck);
  if (sp.camp) buildCamp(K, P, sp.camp);
  if (sp.wreckage) buildWreckage(K, P, sp.wreckage);
  if (sp.settlement) buildSettlement(K, P, sp.settlement, mapId);
  if (sp.circle) buildCircle(K, P, sp.circle);
  for (const k in LOCATIONS) if (sp[k]) LOCATIONS[k](K, P, sp[k], mapId); // the Phase 3 places
  if (sp.hidden) { if (mapId === "forest" || ruinsMediumSealed()) buildSealedSite(K, P, sp.hidden, "hidden"); else sealedEntrance(K, P, sp.hidden.x, sp.hidden.z, sp.hidden.h, sp.hidden.ix, sp.hidden.iz, false, "hidden"); } // the Whispering Forest's hidden cave is sealed with boulders too
  if (sp.cliffs && ZN.cliffs.length) { // big entrance at the foot of the cliff, on the side facing along the coast (90 degrees from the ramp)
    const c = ZN.cliffs[0], a = c.ra + Math.PI / 2, dx = Math.cos(a), dz = Math.sin(a), C = Z.cliff;
    let d = C.radius;
    for (; d < C.radius + C.edge + 12; d += 0.25) if (TLZ.islandHeight(c.x + dx * d, c.z + dz * d) < c.h + 0.5) break; // first point where the face reaches the ground
    const x = c.x + dx * (d - 0.4), z = c.z + dz * (d - 0.4), h = TLZ.islandHeight(x, z);
    buildCliffMouth(K, P, x, z, h, dx, dz); // both islands' Deep caves share one look (red sandstone on the Lost Civilization)
    const fp = worldAt({ x, z, yaw: Math.atan2(dx, dz) }, -3.2, 3.2); ZN.anchors.cliffs = new THREE.Vector3(fp.x, TLZ.islandHeight(fp.x, fp.z) + 0.05, fp.z); // the Fuel component lies at the foot, until Cave 2 exists
  }
}

// announce an area the first time the player walks up to it
export function updateZones() {
  if (!ZN.active || !TLZ.player) return;
  const tt = performance.now() / 1000; for (const f of ZN.anims) f(tt); // waterfall, beacon, doors that open
  const px = TLZ.player.position.x, pz = TLZ.player.position.z;
  for (const k in ZN.spots) {
    if (ZN.found.has(k)) continue;
    const s = ZN.spots[k];
    let dx = s.x - px, dz = s.z - pz;
    if (k === "cliffs") { const e = ZN.entrances.find((q) => q.key === "cliffs"); if (e) { dx = e.x - px; dz = e.z - pz; } }
    if (Math.hypot(dx, dz) < Z.discoverRadius) {
      ZN.found.add(k);
      TLZ.pushToast(Z.text.found[k] || k, true);
      TLZ.playTone({ freq: 392, type: "triangle", duration: 0.3, gain: 0.2, slideTo: 587 });
    }
  }
}
