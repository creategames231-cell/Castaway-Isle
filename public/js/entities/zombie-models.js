// ── The zombies' bodies (public/models/zombies/z1..z6.glb) ──────────────────────────────────────────────────────────────────────────
// Every file is one zombie of unit height (feet on y = 0, facing +z). They have no animation of their own, so the walk and the bite are made here:
//   "bones"   (z1, z6)      a rigged body: the legs, spine, arms and head bones are turned each frame (rotations given in the model's own world axes, whatever each bone's local axes are)
//   "shader"  (z2, z3, z4)  a model without a skeleton: the vertex shader swings the legs and arms around the hip / shoulder heights, so it still walks and reaches
// Both lean, bob and sway as a whole, rear back during the 500 ms wind-up of a bite and lunge when it lands. BALANCE.sealedCave.bodies has the numbers; client.js calls
// preloadZombieModels() when a forest game starts, buildZombieBody() instead of the survivor body once the files have arrived, and animateZombieBody() every frame.
import * as THREE from "three";
import { GLTFLoader } from "https://unpkg.com/three@0.160.0/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "https://unpkg.com/three@0.160.0/examples/jsm/utils/SkeletonUtils.js";
import { BALANCE } from "/js/core/balance.js";

const SC = BALANCE.sealedCave, TPL = {}; // id -> { scene, cfg }
let started = false;

// The lighter bodies (models/zombies/lite, a quarter of the triangles) are used on every device: up to 15 zombies at once were too much for most GPUs.
// Phones (a coarse pointer, the same test as the graphics preset in terrain.js): the zombie and boss textures are shrunk when they arrive, so the whole cast costs a quarter of the video
// memory (and loads and uploads faster): a phone that runs out of memory does not slow down, it reloads the page.
export const PHONE = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
export async function shrinkTextures(scene, maxSize) {
  if (typeof createImageBitmap !== "function") return;
  const done = new Set(), jobs = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) for (const k of ["map", "normalMap", "emissiveMap", "aoMap", "metalnessMap", "roughnessMap"]) {
      const t = m[k]; if (!t || done.has(t) || !t.image) continue; done.add(t);
      const w = t.image.width, h = t.image.height, big = Math.max(w, h); if (!(big > maxSize)) continue;
      const sc = maxSize / big;
      jobs.push(createImageBitmap(t.image, { resizeWidth: Math.max(1, Math.round(w * sc)), resizeHeight: Math.max(1, Math.round(h * sc)), resizeQuality: "high" }).then((bmp) => { t.image = bmp; t.needsUpdate = true; }).catch(() => { /* it keeps its full size */ }));
    }
  });
  await Promise.all(jobs);
}
let loading = null;
export function preloadZombieModels() { // → a promise that settles once every file has either arrived or failed (a body that fails is simply not used: the survivor body is the fallback)
  if (started) return loading; started = true;
  const loader = new GLTFLoader();
  loading = Promise.all(Object.keys(SC.bodies).map((id) => new Promise((done) => loader.load(`/models/zombies/lite/${id}.glb`, async (g) => { if (PHONE) await shrinkTextures(g.scene, SC.bodies[id].phoneTex || 512); TPL[id] = { scene: prepare(g.scene, SC.bodies[id]), cfg: SC.bodies[id] }; done(); }, undefined, () => done()))));
  return loading;
}
// Compile every zombie shader and upload every zombie texture now, in the background, instead of in the middle of the cave sequence when the first zombie of each body walks
// out (that first draw used to stall the game for a moment per body). The bodies wait out of sight, far below the world, only for the compile.
let warmKeep = null;
export function zombieWarmGroup() { // → one of every body, far below the world, or null. client.js puts it in the scene for the loading screen's warm-up (compile + one throw-away frame through the post-processing chain) and takes it out again
  if (!zombieBodiesReady()) return null;
  const hold = new THREE.Group(); hold.position.set(0, -4000, 0);
  for (const id in TPL) hold.add(makeBody(id).group);
  warmKeep = hold; // (never disposed: the shader programs it made stay alive for the real zombies, which compile to the very same programs)
  return hold;
}
// A zombie that is gone for good gives back what it owns (its own materials and bone textures; the geometry and the textures are shared by all the zombies of a body).
export function disposeZombieBody(root) {
  root.traverse((o) => { if (o.isSprite && o.userData.dispose === undefined && o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } if (o.isSkinnedMesh && o.skeleton) o.skeleton.dispose(); if (o.isMesh) for (const m of [].concat(o.material)) if (m.userData.zombieOwn) m.dispose(); });
}
export function zombieBodiesReady() { return Object.keys(TPL).length > 0; }

// the game has no environment map, so a metallic material would render black: every body is plain, rough cloth and skin. cfg.bright lifts a dark texture (and a little of it glows by itself, so the zombie still reads in the shade and at night)
function matte(scene, cfg) { scene.traverse((o) => { if (!o.isMesh) return; for (const m of [].concat(o.material)) { m.metalness = 0; m.metalnessMap = null; m.roughness = Math.max(m.roughness, 0.85); m.roughnessMap = null; m.color.setScalar(cfg.bright || 1); if (m.map) { m.emissiveMap = m.map; m.emissive.setScalar(0.1); } } }); }
function prepare(scene, cfg) {
  matte(scene, cfg);
  if (cfg.rig === "bones") { scene.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false; } }); return scene; }
  // a body without a skeleton: bake every mesh's node transform into its geometry, then stand it on y = 0, centred, one unit tall
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const fit = new THREE.Matrix4().makeScale(1 / size.y, 1 / size.y, 1 / size.y).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z));
  const out = new THREE.Group();
  scene.traverse((m) => {
    if (!m.isMesh) return;
    const g = m.geometry.clone(); g.applyMatrix4(m.matrixWorld); g.applyMatrix4(fit);
    const nm = new THREE.Mesh(g, m.material); nm.frustumCulled = false; nm.castShadow = false; nm.receiveShadow = false; out.add(nm);
  });
  return out;
}

// which body a roster entry gets: a stable pick from the kind's list (the same zombie id is always the same body)
export function zombieBodyId(kindName, id) {
  const list = (SC.models[kindName] || SC.models.walker).filter((m) => TPL[m]); if (!list.length) return null;
  let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return list[h % list.length];
}

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const qx = new THREE.Quaternion(), qy = new THREE.Quaternion(), qz = new THREE.Quaternion(), qr = new THREE.Quaternion(), qt = new THREE.Quaternion(), m4 = new THREE.Matrix4(), v3 = new THREE.Vector3(), sc3 = new THREE.Vector3();
const BONES = { hip: /^Pelvis$/, waist: /^Waist$/, sp1: /^Spine01$/, sp2: /^Spine02$/, head: /^Head$/, tL: /^L_Thigh$/, tR: /^R_Thigh$/, cL: /^L_Calf$/, cR: /^R_Calf$/, uL: /^L_Upperarm$/, uR: /^R_Upperarm$/, fL: /^L_Forearm$/, fR: /^R_Forearm$/ };

function boneRig(model) { // every posed bone remembers its rest pose and its rest orientation in model space
  model.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(model.matrixWorld).invert(), b = {};
  model.traverse((o) => { if (o.isBone) for (const k in BONES) if (!b[k] && BONES[k].test(o.name)) b[k] = o; });
  for (const k in b) {
    const o = b[k]; m4.copy(inv).multiply(o.matrixWorld).decompose(v3, qt, sc3);
    o.userData.rest = o.quaternion.clone(); o.userData.wq = qt.clone(); o.userData.wqi = qt.clone().invert();
  }
  const side = (u, f) => { if (!u || !f) return 1; m4.copy(inv).multiply(f.matrixWorld); const a = v3.setFromMatrixPosition(m4).x; m4.copy(inv).multiply(u.matrixWorld); return Math.sign(a - v3.setFromMatrixPosition(m4).x) || 1; };
  b.sideL = side(b.uL, b.fL); b.sideR = side(b.uR, b.fR); // +1: that arm lies towards +x in the rest pose (matters for a T-pose, whose arms have to come down)
  return b;
}
function turn(o, R) { if (o) o.quaternion.copy(o.userData.rest).multiply(qt.copy(o.userData.wqi).multiply(R).multiply(o.userData.wq)); } // rest * (W^-1 R W): R acts in model space

const VERT = `
vec3 transformed = vec3( position );
{
  float hipY = uZC.x, kneeY = uZC.y, shY = uZC.z, armX = uZC.w;
  float s = sin( uZP.x ), c = cos( uZP.x ), ax = abs( transformed.x );
  float side = clamp( transformed.x / 0.035, -1.0, 1.0 );
  float legW = ( 1.0 - smoothstep( hipY - 0.06, hipY + 0.02, transformed.y ) ) * ( 1.0 - smoothstep( armX - 0.015, armX + 0.015, ax ) );
  float kneeW = 1.0 - smoothstep( kneeY - 0.05, kneeY + 0.03, transformed.y );
  float armW = smoothstep( armX - 0.01, armX + 0.025, ax ) * ( 1.0 - smoothstep( shY - 0.015, shY + 0.06, transformed.y ) ) * smoothstep( kneeY + 0.02, kneeY + 0.12, transformed.y );
  float a = uZP.y * 1.2 * max( 0.0, side * c ) * kneeW * legW;               // the shin folds back as the leg swings forward
  vec2 q = transformed.yz - vec2( kneeY, 0.0 );
  transformed.yz = vec2( q.x * cos( a ) - q.y * sin( a ), q.x * sin( a ) + q.y * cos( a ) ) + vec2( kneeY, 0.0 );
  a = -uZP.y * s * side * legW;                                              // the whole leg swings about the hip
  q = transformed.yz - vec2( hipY, 0.0 );
  transformed.yz = vec2( q.x * cos( a ) - q.y * sin( a ), q.x * sin( a ) + q.y * cos( a ) ) + vec2( hipY, 0.0 );
  a = ( -uZP.z + uZP.w * s * side ) * armW;                                  // the arms reach forward (swinging a little against the legs)
  q = transformed.yz - vec2( shY, 0.0 );
  transformed.yz = vec2( q.x * cos( a ) - q.y * sin( a ), q.x * sin( a ) + q.y * cos( a ) ) + vec2( shY, 0.0 );
}`;
function shaderMaterial(src, u) {
  const m = src.clone();
  m.onBeforeCompile = (sh) => { sh.uniforms.uZP = u.uZP; sh.uniforms.uZC = u.uZC; sh.vertexShader = "uniform vec4 uZP;\nuniform vec4 uZC;\n" + sh.vertexShader.replace("#include <begin_vertex>", VERT); };
  m.customProgramCacheKey = () => "zombieWalk"; m.userData.zombieOwn = true; // (a clone per zombie: disposeZombieBody() frees it)
  return m;
}

// → { group, rig } for a roster entry, or null while no body has arrived yet. `group` stands on the ground with its feet at the origin, `height` metres tall.
export function buildZombieBody(kindName, id) { const bid = zombieBodyId(kindName, id); return bid ? makeBody(bid) : null; }
function makeBody(bid) {
  const t = TPL[bid], cfg = t.cfg, model = cfg.rig === "bones" ? SkeletonUtils.clone(t.scene) : t.scene.clone(), group = new THREE.Group(), wrap = new THREE.Group(), pivot = new THREE.Group();
  model.scale.setScalar(cfg.height); pivot.add(model); wrap.add(pivot); group.add(wrap);
  const rig = { id: bid, cfg, wrap, pivot, amp: 0, bones: null, u: null };
  if (cfg.rig === "bones") rig.bones = boneRig(model);
  else {
    rig.u = { uZP: { value: new THREE.Vector4() }, uZC: { value: new THREE.Vector4(cfg.hip, cfg.knee, cfg.shoulder, cfg.armX) } };
    model.traverse((o) => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map((m) => shaderMaterial(m, rig.u)) : shaderMaterial(o.material, rig.u); });
  }
  return { group, rig };
}

const cl = (x, a, b) => (x < a ? a : x > b ? b : x);
export function animateZombieBody(z, dt, moving, speedNow, now) {
  const ud = z.userData, R = ud.body, cfg = R.cfg, B = R.bones;
  ud.phase += dt * (moving ? 2.2 + speedNow * 1.5 : 1.1);
  R.amp += ((moving ? cl(speedNow / 2.2, 0.35, 1) : 0) - R.amp) * Math.min(1, dt * 6);
  const ph = ud.phase, s = Math.sin(ph), c = Math.cos(ph), amp = R.amp;
  const wu = ud.windupAt ? cl((now - ud.windupAt) / 500, 0, 1) : 0;                                   // the bite: 500 ms of rearing back…
  const ta = now - (ud.nextAttackAt - 1900), L = ta >= 0 && ta < 320 ? Math.sin((ta / 320) * Math.PI) : 0; // …then a lunge as it lands
  const fl = ud.hitFlash > 0 ? ud.hitFlash / 0.2 : 0;                                                   // knocked back when hit
  const lean = cfg.lean + 0.06 * amp - 0.4 * wu + 0.55 * L - 0.35 * fl;
  R.wrap.position.y = -Math.abs(s) * 0.03 * amp - 0.03 * wu; R.wrap.rotation.z = s * 0.05 * amp + Math.sin(ph * 0.4) * 0.02;
  R.pivot.rotation.x = cfg.rig === "bones" ? lean * 0.3 : lean; R.pivot.position.z = 0.55 * L;
  const up = 0.95 + 0.9 * wu + 0.3 * L + Math.sin(ph * 0.5) * 0.08;                                       // both arms held out in front, higher for the bite
  if (!B) { R.u.uZP.value.set(ph, cfg.legs * amp, up, 0.3 * amp); return; }
  const rx = (a) => qx.setFromAxisAngle(X, a), rz = (a) => qz.setFromAxisAngle(Z, a), ry = (a) => qy.setFromAxisAngle(Y, a);
  const sp = lean * 0.7 / 3, tw = s * 0.1 * amp;
  turn(B.waist, qr.copy(rx(sp)).multiply(ry(tw))); turn(B.sp1, qr.copy(rx(sp)).multiply(ry(tw * 0.5))); turn(B.sp2, qr.copy(rx(sp)).multiply(ry(-tw * 0.5)));
  turn(B.hip, rz(s * 0.06 * amp));
  turn(B.head, qr.copy(rx(0.22 - 0.5 * wu + Math.sin(ph * 0.7) * 0.06)).multiply(rz(Math.sin(ph * 0.4) * 0.18)));
  turn(B.tL, rx(-s * cfg.legs * amp)); turn(B.tR, rx(s * cfg.legs * amp));
  turn(B.cL, rx(Math.max(0, c) * 1.3 * cfg.legs * amp)); turn(B.cR, rx(Math.max(0, -c) * 1.3 * cfg.legs * amp));
  const low = cfg.armDown || 0; // a T-pose body lowers its arms first (about the model's forward axis), then raises them forward
  turn(B.uL, qr.copy(rx(-up - 0.1 * s * amp)).multiply(rz(-B.sideL * low))); turn(B.uR, qr.copy(rx(-up + 0.1 * s * amp)).multiply(rz(-B.sideR * low)));
  if (cfg.elbows) { turn(B.fL, rx(-0.5 - 0.2 * wu)); turn(B.fR, rx(-0.65 - 0.2 * wu)); }
}

// ── Blind eyes (the blinding spray, BALANCE.spray): while a zombie is blind its eyes turn white ──────────────────────────────────────────────────
// Two small glowing white eyeballs are set into the face of the body. Every body has its own head, so where the face is comes from the model itself (once per body): the eyes sit a little
// below the top of the head, ±0.022 either side of its middle, at the front-most point of the face there (the bodies face +z).
const EYE_CACHE = {};
let eyeGeo = null, eyeMat = null;
function eyeSpot(bid) {
  if (EYE_CACHE[bid]) return EYE_CACHE[bid];
  const scene = TPL[bid].scene, p = new THREE.Vector3(), pts = [];
  scene.updateMatrixWorld(true);
  let top = -Infinity;
  scene.traverse((o) => {
    if (!o.isMesh || !o.geometry.attributes.position) return;
    const a = o.geometry.attributes.position;
    for (let i = 0; i < a.count; i += 2) { p.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); pts.push(p.x, p.y, p.z); if (p.y > top) top = p.y; }
  });
  const eyeY = top - 0.065 * top, band = 0.03 * top; let cx = 0, n = 0, zf = -Infinity;
  for (let i = 0; i < pts.length; i += 3) if (pts[i + 1] > top - 0.1 * top) { cx += pts[i]; n++; }
  cx = n ? cx / n : 0;
  for (let i = 0; i < pts.length; i += 3) if (Math.abs(pts[i + 1] - eyeY) < band && Math.abs(pts[i] - cx) < 0.06 * top && pts[i + 2] > zf) zf = pts[i + 2];
  return (EYE_CACHE[bid] = { x: cx, y: eyeY, z: zf > -Infinity ? zf : 0.05 * top, k: top });
}
export function setZombieBlind(root, on) { // → nothing; the zombies without one of these bodies (the survivor-model fallback) simply show no change
  const R = root.userData.body; if (!R) return;
  if (!R.eyes) {
    if (!on || !TPL[R.id]) return;
    if (!eyeGeo) { eyeGeo = new THREE.SphereGeometry(1, 10, 8); eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false }); }
    const s = eyeSpot(R.id), g = new THREE.Group(), r = 0.014 * s.k;
    for (const sx of [-1, 1]) { const e = new THREE.Mesh(eyeGeo, eyeMat); e.scale.set(r, r * 0.9, r * 0.6); e.position.set(s.x + sx * 0.022 * s.k, s.y, s.z - r * 0.15); e.frustumCulled = false; g.add(e); }
    g.scale.setScalar(R.cfg.height); R.pivot.add(g); R.eyes = g;
  }
  R.eyes.visible = !!on;
}
