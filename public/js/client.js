import * as THREE from "three";
import { DEFAULT_DIFFICULTY, DIFFICULTIES, DIFFICULTY_CONFIG, blurbFor, gateFor, isDifficulty, cavesFor, zombieSettingsFor, notesFor, codeFor, singleCodeNote, spotOfPart } from "/js/core/difficulty.js";
import { GLTFLoader } from "https://unpkg.com/three@0.160.0/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "https://unpkg.com/three@0.160.0/examples/jsm/utils/SkeletonUtils.js";
import { EffectComposer } from "https://unpkg.com/three@0.160.0/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "https://unpkg.com/three@0.160.0/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "https://unpkg.com/three@0.160.0/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "https://unpkg.com/three@0.160.0/examples/jsm/postprocessing/OutputPass.js";
import { BALANCE as B } from "/js/core/balance.js";
let MAP_S = B.map.scale; // island size multiplier: set per map in buildWorld (balance.js map.scales)
import { ShaderPass } from "https://unpkg.com/three@0.160.0/examples/jsm/postprocessing/ShaderPass.js";
import { initCaves, buildCaves, cavePoint, randomCavePoint, resetCaves, enterCave, exitCave, caveClamp, caveCameraPull, caveHeight, caveName, drawCaveMap, cavePartSpot, setCavePartMap, updateCaves, toggleFlashlight, debugGoto, CAVE } from "/js/world/caves.js";
import { initZones, layoutZones, zoneHeightMod, buildZones, resetZones, updateZones, cliffClamp, zoneBlocked, zoneCentres, zoneClearPoints, partSpot, partWhere, setConfigNotes, zoneTintAt, zoneCollide, inSwamp, partGate, readNote, ZN } from "/js/world/terrain.js";
import { setOutdoorsVisible, updateNearPlants, syncMapScale, enhanceTerrain, makeFootsteps, shoreLimit, installPolish, ruinsTerraceHeight, initTorch, updateTorch, resetTorch, torchHeldObject, createTorchStow, torchDebug, placeHuts, resetHuts, updateHuts, hutCollide, hutsInfo } from "/js/world/terrain.js";
import { forestHeight, solidBetween, sealedRemoteStrike } from "/js/world/terrain.js";
import { debugForceAttack, wardenWarmGroup, wardenWatcherModel, initWarden, updateWarden, resetWarden, hitWarden, flareShot, applyWardenSnapshot, applyTrapEvt, friendHitWarden, friendTookCache, createBaneHeld, debugPlaceWarden, wardenDebug, initWardenStory, resetWardenStory, buildStoryWorld, updateWardenStory, doorLabel, doorInteract, skipCine, storyDebug, debugStoryTrigger } from "/js/entities/warden.js";
import { wardenStageFor } from "/js/core/balance.js";
import { zombieVoice, setZombieEcho, prepareZombieVoice } from "/js/entities/zombie-voice.js";
import { createHealthBar } from "/js/entities/healthbar.js";
import { PHONE, shrinkTextures, preloadZombieModels, zombieWarmGroup, buildZombieBody, animateZombieBody, disposeZombieBody, setZombieBlind } from "/js/entities/zombie-models.js";
import { createRemotePlayers } from "/js/entities/remote-players.js";
import { capacityOf, roomFor, lootContents, planLoot, nextLevelOf, stateKeyOf, shopPrice, shopBlock, weaponCapOf, lightCapOf } from "/js/core/backpack.js";

const LEVEL_SPEED = { 1: 0.9, 2: 1.0, 3: 1.4 };
const LEVEL_COUNT = { 1: 2, 2: 3, 3: 6 };
const SAFE_RADIUS = 4.5;
const MODEL_YAW_OFFSET = 0;
const MODEL_TARGET_HEIGHT = 0.32;
const GATHER_STAMINA_COST = 12;
// a phone / tablet (a finger is the main pointer). A laptop with a touch screen has a mouse as its main pointer and keeps mouse + keyboard.
const isTouch = (("ontouchstart" in window) || navigator.maxTouchPoints > 0) && !(window.matchMedia && window.matchMedia("(pointer: fine)").matches && window.matchMedia("(hover: hover)").matches);
const joystickVec = { x: 0, y: 0 };
if (isTouch) document.documentElement.classList.add("touch"); // lets CSS adapt the HUD for touch layouts
if (isTouch) { // --vh = 1% of the VISIBLE height (browser toolbars shrink it), so the touch HUD scales with the real screen
  const setVh = () => {
    const vv = window.visualViewport;
    const h = vv && vv.height ? vv.height : window.innerHeight;
    document.documentElement.style.setProperty("--vh", h / 100 + "px");
  };
  setVh();
  window.addEventListener("resize", setVh);
  window.addEventListener("orientationchange", () => setTimeout(setVh, 250));
  if (window.visualViewport) window.visualViewport.addEventListener("resize", setVh);
}

const G = {
  view: null, status: "connecting", level: 1, map: "forest",
  keys: {}, sprint: false, resting: false, sitting: false,
  pointerLocked: false, yaw: 0, pitch: 0,
  lastSync: performance.now(), lastFrame: performance.now(),
  pickT: 0, nearNode: null, nearCampSpot: null, nearArtifact: null, nearGun: null, accumDt: 0,
  character: "castaway",
  masterVolume: 1, sensitivity: 1,
};

const app = document.getElementById("app");
const renderer = new THREE.WebGLRenderer({ antialias: !isTouch }); // the post-processing composer does not use the screen MSAA anyway, so on phones it would only cost memory
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
THREE.Texture.DEFAULT_ANISOTROPY = Math.min(renderer.capabilities.getMaxAnisotropy(), 4); // every texture made from now on is sharp at a slant (the ground, far away): 4x anisotropic filtering
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.domElement.style.position = "absolute";
renderer.domElement.style.inset = "0";
app.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x9fd1ff, 0.01);
let composer;
function viewportSize() {
  const vv = window.visualViewport;
  return { w: Math.max(1, Math.round(vv && vv.width ? vv.width : window.innerWidth)), h: Math.max(1, Math.round(vv && vv.height ? vv.height : window.innerHeight)) };
}
const vp0 = viewportSize();
const camera = new THREE.PerspectiveCamera(62, vp0.w / vp0.h, 0.1, PHONE ? 320 : 600); // phones stop drawing past 320 m (hidden by fog anyway)
function resizeRenderer() {
  const { w, h } = viewportSize();
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  if (composer) composer.setSize(w, h);
}
window.addEventListener("resize", resizeRenderer);
for (const ev of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(ev, (e) => e.preventDefault()); // (iOS Safari: no pinch zoom of the page)
{ let lastTouchEnd = 0; document.addEventListener("touchend", (e) => { const t = performance.now(); if (t - lastTouchEnd < 350 && e.target && e.target.tagName !== "INPUT") e.preventDefault(); lastTouchEnd = t; }, { passive: false }); } // (no double-tap zoom)
window.addEventListener("orientationchange", () => { setTimeout(resizeRenderer, 120); setTimeout(resizeRenderer, 500); }); // (the size is final a moment after the phone has turned)
if (window.visualViewport) window.visualViewport.addEventListener("resize", resizeRenderer);
composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(vp0.w, vp0.h), 0.55, 0.45, 0.82);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());
resizeRenderer();

const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x35291c, 0.8);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff3e0, 1.3);
sun.castShadow = true;
sun.shadow.mapSize.set(1536, 1536);
sun.shadow.camera.left = -50; sun.shadow.camera.right = 50;
sun.shadow.camera.top = 50; sun.shadow.camera.bottom = -50;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 160;
sun.shadow.bias = -0.0015;
scene.add(sun, sun.target);
const fill = new THREE.DirectionalLight(0x88aaff, 0.3);
fill.position.set(-25, 18, -18);
scene.add(fill);

function ruinsHeight(x, z) { return ruinsTerraceHeight(x, z); } // stepped terraces, stairs and walls: see terrain.js
function islandHeight(x, z) { if (G.inCave) return 0; return zoneHeightMod(x, z, baseIslandHeight(x, z)); } // the natural terrain plus the levelled pads under the areas and the cliff plateau (terrain.js)
function baseIslandHeight(x, z) { return G.map === "ruins" ? ruinsHeight(x, z) : forestHeight(x / MAP_S, z / MAP_S); } // forest: the same island shape, stretched. ruins: terrace radii are scaled inside terrain.js
// Deterministic value noise (does NOT touch the seeded rnd() used for object placement,
// so adding terrain variety never shifts where trees/water/parts spawn).
function hash2(ix, iz) {

  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;

}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z) { return vnoise(x, z) * 0.6 + vnoise(x * 2.3 + 11, z * 2.3 + 7) * 0.3 + vnoise(x * 5.1 + 3, z * 5.1 + 19) * 0.1; }
function smooth01(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
// Winding dirt tracks radiating from the island centre. Returns 0..1.
function pathFactor(x, z) {
  x /= MAP_S; z /= MAP_S; // tracks are drawn in the original (unscaled) map and stretched with it
  const r = Math.hypot(x, z);
  if (r < 4 || r > 63) return 0;
  const ang = Math.atan2(z, x);
  let m = 0;
  for (let i = 0; i < 4; i++) {
    const d = Math.abs(wrapAngle(ang - (i * Math.PI) / 2 - 0.5 - 0.35 * Math.sin(r * 0.07 + i * 1.7)));
    m = Math.max(m, 1 - smooth01(0.9, 1.9, d * r));
  }
  return m * smooth01(4, 9, r) * (1 - smooth01(56, 63, r));
}
function wrapAngle(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }
const _tc = { a: new THREE.Color(), b: new THREE.Color(), out: new THREE.Color() }, _zt = new THREE.Color();
const FOREST_PAL = {
  sand: new THREE.Color(0xe6d699), wet: new THREE.Color(0xb9a671),
  g1: new THREE.Color(0x66b24e), g2: new THREE.Color(0x4e9a3e), g3: new THREE.Color(0x3d8535), dry: new THREE.Color(0x86ad50), deep: new THREE.Color(0x3f8a38),
  dirt: new THREE.Color(0x8d6b45), dirt2: new THREE.Color(0x7a5a3a), rock: new THREE.Color(0x85888a), rock2: new THREE.Color(0x9a9588),
};
const RUINS_PAL = {
  c1: new THREE.Color(0xecd199), c2: new THREE.Color(0xdbb06d), c3: new THREE.Color(0xb98a52),
  paved: new THREE.Color(0xe6d2a2), rock: new THREE.Color(0x9a7a55), moss: new THREE.Color(0xa59557), wet: new THREE.Color(0xc9b07a),
};
// Allocation-free (reuses module colours); returns a shared Color — copy it out immediately.
function terrainColor(mapId, h, x, z) {
  const { a, b, out } = _tc;
  const n = fbm(x * 0.09, z * 0.09), n2 = fbm(x * 0.21 + 40, z * 0.21 - 17), detail = vnoise(x * 1.7, z * 1.7);
  const hx = islandHeight(x + 1, z) - h, hz = islandHeight(x, z + 1) - h;
  const slope = Math.hypot(hx, hz);
  const path = pathFactor(x, z);
  if (mapId === "ruins") {
    const P = RUINS_PAL;
    out.copy(P.c1).lerp(P.c2, THREE.MathUtils.clamp(h / 1.2, 0, 1));
    if (h >= 1.2) out.copy(P.c2).lerp(P.c3, THREE.MathUtils.clamp((h - 1.2) / 3, 0, 1));
    out.multiplyScalar(0.88 + n * 0.24 + (detail - 0.5) * 0.08);
    if (h < 0.15) out.lerp(P.wet, 0.55);
    out.lerp(P.paved, path * 0.75);
    out.lerp(P.rock, Math.max(smooth01(0.66, 0.8, n2) * 0.8, smooth01(0.5, 0.9, slope) * 0.7));
    out.lerp(P.moss, smooth01(0.74, 0.88, fbm(x * 0.15 + 90, z * 0.15 + 33)) * 0.55 * (1 - path));
    { const zw = zoneTintAt(x, z, _zt); if (zw > 0) out.lerp(_zt, zw); } // each area has its own ground colour
    return out;
  }
  const P = FOREST_PAL;
  a.copy(P.g1).lerp(P.g2, smooth01(0.3, 0.7, n)).lerp(P.g3, smooth01(0.55, 0.85, n2) * 0.7);
  a.lerp(P.dry, smooth01(0.66, 0.8, fbm(x * 0.13 - 60, z * 0.13 + 25)) * 0.7);
  a.lerp(P.deep, smooth01(2.6, 7, h) * 0.55);
  a.multiplyScalar(0.94 + detail * 0.12);
  if (h < 0.55) { // shore: wet sand blending into dry sand then grass
    b.copy(P.wet).lerp(P.sand, smooth01(0, 0.3, h));
    out.copy(b).lerp(a, smooth01(0.3, 0.55, h));
  } else out.copy(a);
  out.lerp(detail > 0.5 ? P.dirt : P.dirt2, path * 0.85);
  const rockness = Math.max(smooth01(0.66, 0.8, fbm(x * 0.3 + 50, z * 0.3 - 8)) * smooth01(0.6, 1.4, h), smooth01(0.45, 0.85, slope) * 0.9);
  out.lerp(detail > 0.55 ? P.rock2 : P.rock, rockness * (1 - path));
  { const zw = zoneTintAt(x, z, _zt); if (zw > 0) out.lerp(_zt, zw); } // each area has its own ground colour
  return out;
}

const ocean = new THREE.Mesh(
  new THREE.PlaneGeometry(700, 700),
  new THREE.MeshStandardMaterial({ color: 0x1c5c86, transparent: true, opacity: 0.88, roughness: 0.35 })
);
ocean.rotation.x = -Math.PI / 2;
ocean.position.y = -0.35;
scene.add(ocean);

let seed = 1337;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
// three.js recompiles every shader (~2s freeze) whenever the number of lights in the scene changes,
// so objects that own a PointLight must never be hidden/removed/added mid-run. Zero the light instead.
function softHide(obj) {
  if (obj.userData.softHidden) return;
  obj.userData.softHidden = true;
  obj.traverse((o) => { if (o.isLight) { o.userData.hiddenIntensity = o.intensity; o.intensity = 0; } else if (o.isMesh) { o.userData.hiddenVisible = o.visible; o.visible = false; } });
}
function softShow(obj) { // undoes softHide (a dropped pickup lies on the ground again)
  if (!obj.userData.softHidden) return;
  obj.userData.softHidden = false;
  obj.traverse((o) => { if (o.isLight) o.intensity = o.userData.hiddenIntensity || 0; else if (o.isMesh) o.visible = o.userData.hiddenVisible !== false; });
}
// A soft additive halo for pickups. It used to be a PointLight: the whole scene then carried ~38 point lights (every lit pixel pays for
// every light, so weak GPUs crawled) and showing / hiding a part behind a lock (the research station locker) changed the light count, which
// makes three.js recompile EVERY shader: a freeze of seconds ("Page unresponsive"). A halo is just a cheap transparent mesh.
const _haloGeo = new THREE.SphereGeometry(1, 12, 8);
function glowHalo(color, radius, y, opacity) {
  const m = new THREE.Mesh(_haloGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  m.scale.setScalar(radius); m.position.y = y; m.raycast = () => { };
  return m;
}
function shadowify(g) { g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } }); return g; }

let actx = null, masterGain = null, ambientGain = null, tensionGain = null, stormGain = null;
// Audio graph (built on the first user interaction, see initAudioGraph): every bus goes through worldLP (muffles the outside world inside a shelter) and a limiter.
//   masterGain = SFX bus (every playTone / playNoiseBurst), footBus, creatureBus (creatures + the Warden), ambBus (wind, crickets, storm), musicBus (score drone, tension, stings)
let outGain = null, worldLP = null, footBus = null, creatureBus = null, ambBus = null, musicBus = null, revIn = null, revLP = null, windGain = null, windFilter = null, cricketGain = null;
const AUDIO_KEY = "hf:audio";
const audioPrefs = (() => { const d = Object.assign({}, B.audio.defaults); try { const sv = JSON.parse(localStorage.getItem(AUDIO_KEY) || "{}"); if (sv.version === d.version) Object.assign(d, sv); } catch { /* no storage */ } return d; })(); // saved sliders are kept only for the same defaults version, so a retune of the defaults reaches everyone
G.masterVolume = audioPrefs.master;
function saveAudioPrefs() { try { localStorage.setItem(AUDIO_KEY, JSON.stringify(audioPrefs)); } catch { /* no storage */ } }
function applyAudioPrefs() {
  if (!masterGain) return;
  outGain.gain.value = 0.55 * audioPrefs.master; masterGain.gain.value = audioPrefs.sfx; creatureBus.gain.value = audioPrefs.sfx; ambBus.gain.value = audioPrefs.sfx;
  footBus.gain.value = audioPrefs.foot; musicBus.gain.value = audioPrefs.music;
}
function ensureAudio() {
  if (!actx) { // "playback": a bigger audio buffer, so a busy moment (a zombie coming out of its cave, a crowd, a second player) does not make the sound crackle
    const AC = window.AudioContext || window.webkitAudioContext;
    try { actx = new AC({ latencyHint: "playback" }); } catch { actx = new AC(); }
  }
  if (actx.state === "suspended") actx.resume();
  return actx;
}
function makeNoiseBuffer(seconds) {
  const ctx = ensureAudio();
  const buffer = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * seconds)), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}
let _sn = null, _snCtx = null;
function sharedNoise() { if (!_sn || _snCtx !== actx) { _sn = makeNoiseBuffer(4); _snCtx = actx; } return _sn; } // one noise buffer for every burst (no new buffer per sound)
function playNoiseBurst(opts) {
  if (!actx || !masterGain) return; // (the audio graph is built on the first click or key: a game that started by itself, a friend's lobby, has the context but no buses yet)
  const ctx = actx;
  const duration = Math.min(opts.duration || 0.15, 3.5);
  const src = ctx.createBufferSource(); src.buffer = sharedNoise();
  const filt = ctx.createBiquadFilter(); filt.type = opts.filterType || "bandpass"; filt.frequency.value = opts.freq || 800; filt.Q.value = opts.q || 1;
  const g = ctx.createGain();
  g.gain.setValueAtTime(opts.gain || 0.3, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
  src.connect(filt).connect(g).connect(opts.destination || masterGain);
  src.start(ctx.currentTime, Math.random() * (3.9 - duration)); src.stop(ctx.currentTime + duration + 0.02);
}
function playTone(opts) {
  if (!actx || !masterGain) return; // (see playNoiseBurst)
  const ctx = actx;
  const duration = opts.duration || 0.2;
  const osc = ctx.createOscillator(); osc.type = opts.type || "sine"; osc.frequency.setValueAtTime(opts.freq || 440, ctx.currentTime);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, ctx.currentTime + duration);
  const g = ctx.createGain();
  g.gain.setValueAtTime(opts.gain || 0.25, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
  osc.connect(g).connect(opts.destination || masterGain);
  osc.start(); osc.stop(ctx.currentTime + duration + 0.02);
}
function startAmbientLoop() {
  const ctx = actx;
  const freqs = [98, 123.47, 146.83];
  for (const f of freqs) {
    const osc = ctx.createOscillator(); osc.type = "sine"; osc.frequency.value = f;
    const g = ctx.createGain(); g.gain.value = 0.05;
    osc.connect(g).connect(ambientGain); osc.start();
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.05 + Math.random() * 0.03;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.04;
    lfo.connect(lfoGain).connect(g.gain); lfo.start();
  }
  const noiseSrc = ctx.createBufferSource(); noiseSrc.buffer = makeNoiseBuffer(2); noiseSrc.loop = true;
  const noiseFilter = ctx.createBiquadFilter(); noiseFilter.type = "lowpass"; noiseFilter.frequency.value = 500;
  const noiseGain = ctx.createGain(); noiseGain.gain.value = 0.05;
  noiseSrc.connect(noiseFilter).connect(noiseGain).connect(ambientGain); noiseSrc.start();
}
function startTensionLoop() {
  const ctx = actx;
  const osc = ctx.createOscillator(); osc.type = "sawtooth"; osc.frequency.value = 55;
  const filt = ctx.createBiquadFilter(); filt.type = "lowpass"; filt.frequency.value = 300;
  const trem = ctx.createOscillator(); trem.frequency.value = 5.5;
  const tremGain = ctx.createGain(); tremGain.gain.value = 0.5;
  const g = ctx.createGain(); g.gain.value = 0.5;
  trem.connect(tremGain).connect(g.gain);
  osc.connect(filt).connect(g).connect(tensionGain);
  osc.start(); trem.start();
}
function startStormLoop() {
  const ctx = actx;
  const noiseSrc = ctx.createBufferSource(); noiseSrc.buffer = makeNoiseBuffer(3); noiseSrc.loop = true;
  const filt = ctx.createBiquadFilter(); filt.type = "lowpass"; filt.frequency.value = 220;
  noiseSrc.connect(filt).connect(stormGain); noiseSrc.start();
}
function sfxThunder() {
  playNoiseBurst({ duration: 0.9, filterType: "lowpass", freq: 400, q: 0.4, gain: 0.4 });
  playTone({ freq: 70, type: "sawtooth", duration: 0.9, gain: 0.25, slideTo: 30 });
}
function sfxHeartbeat(urgency) {
  playTone({ freq: 60, type: "sine", duration: 0.12, gain: 0.25 + urgency * 0.15 });
  setTimeout(() => playTone({ freq: 50, type: "sine", duration: 0.14, gain: 0.2 + urgency * 0.15 }), 140);
}
function sfxHurtTick() { playNoiseBurst({ duration: 0.12, filterType: "lowpass", freq: 500, q: 0.5, gain: 0.22 }); }
function initAudioGraph() {
  const ctx = ensureAudio();
  if (masterGain) return;
  const A = B.audio, g = () => ctx.createGain();
  const lim = ctx.createDynamicsCompressor(); // keeps overlapping sounds from clipping
  lim.threshold.value = A.limiter.threshold; lim.knee.value = A.limiter.knee; lim.ratio.value = A.limiter.ratio; lim.attack.value = A.limiter.attack; lim.release.value = A.limiter.release;
  { // a last safety stage: below 0.8 the sound passes untouched, above it bends smoothly towards 1 (so a loud pile-up of sounds is never hard-clipped by the sound card, which is the harsh "khar khar")
    const n = 1025, curve = new Float32Array(n); for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.8 ? a : 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2)); }
    const soft = ctx.createWaveShaper(); soft.curve = curve; lim.connect(soft); soft.connect(ctx.destination);
  }
  outGain = g(); outGain.connect(lim);
  worldLP = ctx.createBiquadFilter(); worldLP.type = "lowpass"; worldLP.frequency.value = 20000; worldLP.Q.value = 0.5; worldLP.connect(outGain);
  masterGain = g(); footBus = g(); creatureBus = g(); ambBus = g(); musicBus = g();
  setZombieEcho(creatureBus); // the zombie voice's echo
  try { prepareZombieVoice(ctx); } catch { /* it is made on the first growl instead */ }
  for (const b of [masterGain, footBus, creatureBus, ambBus]) b.connect(worldLP);
  musicBus.connect(outGain);
  { // cave echo: one convolver fed by every world bus; the send level and brightness change per cave (updateEnvAudio)
    const conv = ctx.createConvolver(), n = Math.floor(ctx.sampleRate * A.reverb.secs), ir = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) { const t = i / n; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6) * (i < ctx.sampleRate * 0.012 ? i / (ctx.sampleRate * 0.012) : 1); } }
    conv.buffer = ir; revIn = g(); revIn.gain.value = 0; revLP = ctx.createBiquadFilter(); revLP.type = "lowpass"; revLP.frequency.value = 3000;
    for (const b of [masterGain, footBus, creatureBus]) b.connect(revIn);
    revIn.connect(conv); conv.connect(revLP); revLP.connect(worldLP);
  }
  ambientGain = g(); ambientGain.gain.value = 0.5; ambientGain.connect(musicBus);
  tensionGain = g(); tensionGain.gain.value = 0; tensionGain.connect(musicBus);
  stormGain = g(); stormGain.gain.value = 0; stormGain.connect(ambBus);
  { // wind: looped noise through a band-pass, with a slow gust swell
    const src = ctx.createBufferSource(); src.buffer = makeNoiseBuffer(4); src.loop = true;
    windFilter = ctx.createBiquadFilter(); windFilter.type = "bandpass"; windFilter.frequency.value = 650; windFilter.Q.value = 0.5;
    const gust = g(); gust.gain.value = 0.6; const lfo = ctx.createOscillator(), lg = g(); lfo.frequency.value = 0.09; lg.gain.value = 0.4; lfo.connect(lg).connect(gust.gain);
    windGain = g(); windGain.gain.value = 0; src.connect(windFilter).connect(gust).connect(windGain).connect(ambBus); src.start(); lfo.start();
  }
  { // crickets (forest nights): a looping trill, three voices, every frequency a whole number of cycles in 2 s so it loops cleanly
    const n = ctx.sampleRate * 2, buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    const voices = [[4300, 27, 0], [4650, 31, 1.3], [5000, 24, 2.1]];
    for (let i = 0; i < n; i++) { const t = i / ctx.sampleRate; let s = 0; for (const [f, r, ph] of voices) { const gate = Math.max(0, Math.min(1, (Math.sin(2 * Math.PI * r * t + ph) - 0.2) * 3)), slow = 0.55 + 0.45 * Math.sin(2 * Math.PI * t * (r % 3 + 1) / 2 + ph); s += Math.sin(2 * Math.PI * f * t) * gate * slow * 0.12; } d[i] = s; }
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true; cricketGain = g(); cricketGain.gain.value = 0; src.connect(cricketGain).connect(ambBus); src.start();
  }
  applyAudioPrefs();
  loadPickupSound();
  startAmbientLoop();
  startTensionLoop();
  startStormLoop();
}
function footZone(x, z) { // what is under the player's feet, for the footstep sounds
  if (G.inCave) return G.inCave === "cave3" ? "cave" : "cavewet"; // the ancient hall is dry stone; the two rock caves are damp
  if (inSwamp(x, z)) return "mud";
  const r = Math.min(B.huts.size.w, B.huts.size.d) / 2 + 0.2;
  for (const h of hutsInfo()) if (Math.hypot(x - h.x, z - h.z) < r) return "wood"; // plank floor inside a hut
  return G.map === "ruins" ? "ruins" : "forest";
}
const footsteps = makeFootsteps({
  THREE, scene, getAudio: () => ({ actx, master: masterGain, foot: footBus, creatures: creatureBus, music: musicBus }), islandHeight, pathFactor, getZone: footZone,
  getStamina: () => (G.view ? G.view.stamina : 100), getNight: () => !!(G.view && G.view.isNight), breathOn: () => audioPrefs.breath,
});
function sfxJump() { playNoiseBurst({ duration: 0.12, filterType: "bandpass", freq: 700, q: 0.8, gain: 0.12 }); playTone({ freq: 260, type: "sine", duration: 0.14, gain: 0.08, slideTo: 430 }); }
function sfxFootstep(sprinting) { playNoiseBurst({ duration: 0.08, filterType: "bandpass", freq: sprinting ? 500 : 350, q: 1.2, gain: sprinting ? 0.22 : 0.16 }); }
function sfxDrink() { playTone({ freq: 500, duration: 0.18, gain: 0.25, slideTo: 700 }); playTone({ freq: 350, duration: 0.22, gain: 0.15, slideTo: 550 }); }
function sfxEat() { playNoiseBurst({ duration: 0.09, filterType: "highpass", freq: 1800, q: 0.7, gain: 0.3 }); playNoiseBurst({ duration: 0.09, filterType: "highpass", freq: 2200, q: 0.7, gain: 0.25 }); }
function sfxPickup() { playTone({ freq: 660, type: "triangle", duration: 0.12, gain: 0.3, slideTo: 990 }); setTimeout(() => playTone({ freq: 990, type: "triangle", duration: 0.15, gain: 0.25, slideTo: 1320 }), 90); }
// Item pickup: a real recording (public/assets/audio/item-pickup.mp3) played on the effects bus, so the Sound effects slider and the limiter apply.
// Until the file is there (or if it fails to load) a soft synthesised rustle is used instead. One sound per 160 ms, however many gains arrive together.
const PICKUP_SRCS = ["/assets/audio/item-pickup.wav", "/assets/audio/item-pickup.mp3", "/assets/audio/item-pickup.ogg"], PICKUP_GAIN = 0.6; // the first file that exists is used
let pickupBuf = null, pickupLoad = null, pickupLastAt = -1e9;
function loadPickupSound() { // called once the audio graph exists (first click / key), so the file is decoded long before the first pickup
  if (pickupLoad || !actx) return;
  const tryAt = (i) => (i >= PICKUP_SRCS.length ? Promise.reject(new Error("no item-pickup file in public/assets/audio/")) : fetch(PICKUP_SRCS[i]).then((r) => (r.ok ? r.arrayBuffer() : tryAt(i + 1))));
  pickupLoad = tryAt(0).then((ab) => actx.decodeAudioData(ab)).then((buf) => { pickupBuf = buf; }).catch((err) => console.warn("item pickup sound: using the built-in fallback (" + err.message + ")"));
}
function sfxItemPickupSoon() { setTimeout(sfxItemPickup, G.pickT > 0 ? Math.max(0, (G.pickT - PICK_SECS * (1 - PICK_GRAB_AT)) * 1000) : 0); } // with the pick-up animation, the sound lands when the hand closes on the item
function sfxItemPickup() {
  const now = performance.now(); if (now - pickupLastAt < 160) return; pickupLastAt = now;
  ensureAudio(); if (!actx || !masterGain) return;
  if (!pickupLoad) loadPickupSound();
  if (pickupBuf) {
    const src = actx.createBufferSource(), g = actx.createGain(); src.buffer = pickupBuf; g.gain.value = PICKUP_GAIN;
    src.connect(g).connect(masterGain); src.start(); return;
  }
  // fallback in the style of a shooter's loot pickup: a short crisp gear "tick", a solid "thock" as it lands in the pack, and a quick strap / cloth rustle. Quick (about 0.15 s), dry, nothing musical.
  playNoiseBurst({ duration: 0.025, filterType: "highpass", freq: 4500, q: 1.5, gain: 0.55 }); // tick
  playTone({ freq: 190, type: "triangle", duration: 0.07, gain: 0.32, slideTo: 85 }); // thock
  playNoiseBurst({ duration: 0.05, filterType: "bandpass", freq: 1100, q: 1.4, gain: 0.4 });
  setTimeout(() => playNoiseBurst({ duration: 0.09, filterType: "bandpass", freq: 2800, q: 0.8, gain: 0.22 }), 60); // rustle
  setTimeout(() => playNoiseBurst({ duration: 0.02, filterType: "highpass", freq: 5000, q: 1.5, gain: 0.3 }), 105); // closing click
}
function sfxHurt() { if (creatureHush()) return; playNoiseBurst({ duration: 0.22, filterType: "lowpass", freq: 700, q: 0.6, gain: 0.5 }); playTone({ freq: 180, type: "sawtooth", duration: 0.25, gain: 0.3, slideTo: 60 }); }
function sfxBuild() { for (let i = 0; i < 4; i++) setTimeout(() => playNoiseBurst({ duration: 0.06, filterType: "bandpass", freq: 900, q: 3, gain: 0.35 }), i * 180); }
// Once the end screen is up and the run was lost, nothing from the creatures is heard any more (they used to keep growling and biting behind the "Killed by a creature" screen)
const creatureHush = () => !!(G.view && G.view.gameOver && !G.view.win);
function sfxGrowl(intensity) {
  if (creatureHush()) return;
  playNoiseBurst({ duration: 0.5, filterType: "lowpass", freq: 220 + Math.random() * 80, q: 0.5, gain: 0.18 * intensity, destination: creatureBus });
  playTone({ freq: 90 + Math.random() * 20, type: "sawtooth", duration: 0.5, gain: 0.12 * intensity, slideTo: 60, destination: creatureBus });
}
function sfxGrowlAt(c, intensity) {
  if (creatureHush()) return; // growl panned to where the creature actually is
  if (!actx || !player) return sfxGrowl(intensity);
  const dx = c.position.x - player.position.x, dz = c.position.z - player.position.z, d = Math.hypot(dx, dz) || 1;
  const rel = Math.atan2(dx * Math.cos(G.yaw) - dz * Math.sin(G.yaw), dx * Math.sin(G.yaw) + dz * Math.cos(G.yaw)); // 0 = ahead, +ve = right
  const pn = actx.createStereoPanner(); pn.pan.value = Math.max(-1, Math.min(1, Math.sin(rel) * 0.95)); pn.connect(creatureBus || masterGain);
  const vol = intensity * Math.max(0, 1 - d / 40); // (silent from 40 m on: a growl far away on the other side of the island must not be heard)
  if (vol < 0.04) { try { pn.disconnect(); } catch { /* gone */ } return; }
  playNoiseBurst({ duration: 0.5, filterType: "lowpass", freq: 220 + Math.random() * 80, q: 0.5, gain: 0.2 * vol, destination: pn });
  playTone({ freq: 90 + Math.random() * 20, type: "sawtooth", duration: 0.5, gain: 0.13 * vol, slideTo: 60, destination: pn });
}
function sfxDeath() { playTone({ freq: 220, type: "sawtooth", duration: 2.2, gain: 0.35, slideTo: 40 }); playNoiseBurst({ duration: 2.2, filterType: "lowpass", freq: 300, q: 0.4, gain: 0.25 }); }

let escapeIR = null; // reverb impulse for the escape cue, built once
function sfxEscape() { // cinematic "you made it": a slow warm D-major swell that blooms (no struck-bell attack), a soft rising two-note voice, airy shimmer, long reverb tail and fade
  if (!actx || !masterGain) return;
  const t = actx.currentTime, END = 3.4;
  if (!escapeIR) {
    const n = Math.floor(actx.sampleRate * 2.6); escapeIR = actx.createBuffer(2, n, actx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = escapeIR.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.6); }
  }
  const bus = actx.createGain(), wet = actx.createGain(), rev = actx.createConvolver(); rev.buffer = escapeIR; wet.gain.value = 0.55;
  bus.gain.setValueAtTime(1, t); bus.gain.setValueAtTime(1, t + 2.0); bus.gain.linearRampToValueAtTime(0.0001, t + END);
  bus.connect(masterGain); bus.connect(rev); rev.connect(wet); wet.connect(masterGain);
  const swell = (o, g, peak, at, rise, fall) => { g.gain.setValueAtTime(0.0001, t + at); g.gain.linearRampToValueAtTime(peak, t + at + rise); g.gain.exponentialRampToValueAtTime(0.0001, t + at + rise + fall); o.start(t + at); o.stop(t + at + rise + fall + 0.1); };
  { // pad: D major add9, each voice two slightly detuned triangles through a lowpass that opens as it blooms
    const lp = actx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.5; lp.frequency.setValueAtTime(350, t); lp.frequency.linearRampToValueAtTime(2200, t + 1.3); lp.frequency.linearRampToValueAtTime(900, t + END); lp.connect(bus);
    [[73.42, 0.09], [146.83, 0.07], [220.0, 0.05], [293.66, 0.05], [369.99, 0.04], [440.0, 0.035], [659.25, 0.02]].forEach(([f, gain]) => {
      for (const det of [-6, 6]) { const o = actx.createOscillator(), g = actx.createGain(); o.type = "triangle"; o.frequency.value = f; o.detune.value = det; o.connect(g).connect(lp); swell(o, g, gain, 0, 1.0, END - 1.0); }
    });
  }
  [[739.99, 0.45, 0.05, 0.6], [880.0, 0.95, 0.045, 0.7]].forEach(([f, at, gain, rise]) => { // soft rising voice: F#5 -> A5, slow attack, vibrato-free, like a held choir/glass note
    for (const [m, a] of [[1, 1], [2, 0.18]]) { const o = actx.createOscillator(), g = actx.createGain(); o.type = "sine"; o.frequency.value = f * m; o.connect(g).connect(bus); swell(o, g, gain * a, at, rise, 1.9); }
  });
  [[1479.98, 1.3], [1760.0, 1.5], [2217.46, 1.7], [1975.53, 1.9], [2637.02, 2.1]].forEach(([f, at], i) => { // shimmer: sparse airy glints, panned apart, getting quieter
    const o = actx.createOscillator(), g = actx.createGain(), p = actx.createStereoPanner ? actx.createStereoPanner() : null; o.type = "sine"; o.frequency.value = f;
    if (p) { p.pan.value = i % 2 ? 0.5 : -0.5; o.connect(g).connect(p).connect(bus); } else o.connect(g).connect(bus);
    swell(o, g, 0.02 * (1 - i * 0.14), at, 0.25, 0.9);
  });
}
// the car's engine: a continuous low rumble whose pitch and brightness follow the speed (started in startDrive, stopped in endDrive)
let carEng = null;
// The opening scene's score (Whispering Forest car, 9 s, in time with the camera: 1.8 s the horde, 4.6 s pushing in, 6.6 s the Warden): a dark film-string pad that swells, a riser into one big low hit at the Warden, wind.
let introScore = null, introIR = null;
function stopIntroScore() { // a quick fade (the scene was left early)
  const s = introScore; if (!s) return; introScore = null;
  try { s.out.gain.cancelScheduledValues(actx.currentTime); s.out.gain.setValueAtTime(s.out.gain.value, actx.currentTime); s.out.gain.linearRampToValueAtTime(0.0001, actx.currentTime + 0.3); } catch { /* the context is gone */ }
  setTimeout(() => { try { s.out.disconnect(); } catch { /* already gone */ } }, 500);
}
function sfxIntroScore() {
  if (!actx || !masterGain) return; stopIntroScore();
  const c = actx, T = 9, now = c.currentTime;
  if (!introIR) { const n = Math.floor(c.sampleRate * 3.2); introIR = c.createBuffer(2, n, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const d = introIR.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.4); } }
  const out = c.createGain(); out.gain.value = 0.7; out.connect(masterGain);
  const bus = c.createGain(); bus.connect(out); const wet = c.createGain(), rev = c.createConvolver(), vg = c.createGain(); wet.gain.value = 0.6; rev.buffer = introIR; vg.gain.value = 0.55; bus.connect(wet).connect(rev).connect(vg).connect(out);
  introScore = { out };
  const env = (pts, dest) => { const g = c.createGain(); g.gain.setValueAtTime(Math.max(pts[0][1], 0.0001), now + pts[0][0]); for (let i = 1; i < pts.length; i++) g.gain.linearRampToValueAtTime(Math.max(pts[i][1], 0.0001), now + pts[i][0]); g.connect(dest || bus); return g; };
  const osc = (type, f, f2, t, d, dest, detune) => { const o = c.createOscillator(), t0 = now + t; o.type = type; o.frequency.setValueAtTime(f, t0); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + d); if (detune) o.detune.value = detune; o.connect(dest); o.start(t0); o.stop(t0 + d + 0.1); };
  const nz = (type, f, f2, q, t, d, dest) => { const s = c.createBufferSource(), fl = c.createBiquadFilter(), t0 = now + t; s.buffer = sharedNoise(); s.loop = true; fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f, t0); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t0 + d); s.connect(fl).connect(dest); s.start(t0, Math.random() * 2); s.stop(t0 + d + 0.1); return fl; };
  const padNote = (f, t, d, vol, lo, hi) => { const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.6; lp.frequency.setValueAtTime(lo, now + t); lp.frequency.linearRampToValueAtTime(hi, now + t + d * 0.7); lp.frequency.linearRampToValueAtTime(lo * 1.4, now + t + d); lp.connect(env([[t, 0.0001], [t + d * 0.45, vol], [t + d * 0.8, vol], [t + d, 0.0001]])); for (const det of [-7, 7]) osc("sawtooth", f, 0, t, d, lp, det); };
  [[73.4, 0.07], [110, 0.06], [116.5, 0.05], [146.8, 0.05], [174.6, 0.04], [220, 0.025]].forEach(([f, v], i) => padNote(f, i * 0.12, T - 0.4, v, 220, 1500));
  nz("bandpass", 260, 3200, 1.2, 4.0, 2.6, env([[4.0, 0.0001], [6.55, 0.12], [6.6, 0.0001]])); // the riser
  { const g = env([[6.6, 0.0001], [6.62, 1.0], [9.2, 0.0001]]); osc("sine", 78, 24, 6.6, 2.4, g); const g2 = env([[6.6, 0.0001], [6.61, 0.7], [7.8, 0.0001]]); nz("lowpass", 380, 70, 0.7, 6.6, 1.2, g2); } // the big low hit
  { const hit = env([[6.6, 0.0001], [6.62, 0.16], [8.4, 0.0001]]); for (const f of [73.4, 110, 146.8]) { osc("sawtooth", f, 0, 6.6, 1.8, hit); osc("sawtooth", f * 1.005, 0, 6.6, 1.8, hit); } }
  { const g = env([[0, 0.0001], [1.5, 0.05], [T - 1.5, 0.05], [T, 0.0001]]); const f = nz("bandpass", 500, 0, 1.4, 0, T, g); const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = 0.18; lg.gain.value = 225; l.connect(lg).connect(f.frequency); l.start(now); l.stop(now + T + 0.1); } // wind
}
function startCarEngine() {
  if (!actx || !masterGain || carEng) return;
  const c = actx, t = c.currentTime, out = c.createGain(); out.gain.value = 0.0001; out.gain.linearRampToValueAtTime(0.5, t + 0.8); out.connect(masterGain);
  const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 260; lp.Q.value = 1.2; lp.connect(out);
  const o1 = c.createOscillator(), o2 = c.createOscillator(), sub = c.createOscillator(), og = c.createGain(), sg = c.createGain();
  o1.type = "sawtooth"; o2.type = "triangle"; sub.type = "sine"; og.gain.value = 0.22; sg.gain.value = 0.3;
  o1.connect(og); o2.connect(og); og.connect(lp); sub.connect(sg).connect(out);
  const wob = c.createOscillator(), wg = c.createGain(); wob.frequency.value = 13; wg.gain.value = 2.2; wob.connect(wg); wg.connect(o1.frequency); // engine chug
  const rn = c.createBufferSource(); rn.buffer = sharedNoise(); rn.loop = true;
  const rf = c.createBiquadFilter(); rf.type = "bandpass"; rf.frequency.value = 400; rf.Q.value = 0.6; const rg = c.createGain(); rg.gain.value = 0; rn.connect(rf).connect(rg).connect(out); // tyres on the road
  for (const o of [o1, o2, sub, wob]) o.start(); rn.start();
  carEng = { out, lp, o1, o2, sub, wob, rn, rg, rf };
  carEngineUpdate(0);
}
function carEngineUpdate(speed01) { // 0 = idle, 1 = full speed
  if (!carEng || !actx) return;
  const t = actx.currentTime, f = 42 + speed01 * 78;
  carEng.o1.frequency.setTargetAtTime(f, t, 0.12); carEng.o2.frequency.setTargetAtTime(f * 0.5, t, 0.12); carEng.sub.frequency.setTargetAtTime(f * 0.5, t, 0.12);
  carEng.lp.frequency.setTargetAtTime(240 + speed01 * 900, t, 0.15);
  carEng.rg.gain.setTargetAtTime(speed01 * 0.16, t, 0.2); carEng.rf.frequency.setTargetAtTime(300 + speed01 * 500, t, 0.2);
}
function stopCarEngine() {
  if (!carEng || !actx) return;
  const e = carEng, t = actx.currentTime; carEng = null;
  e.out.gain.cancelScheduledValues(t); e.out.gain.setValueAtTime(e.out.gain.value, t); e.out.gain.linearRampToValueAtTime(0.0001, t + 0.7);
  setTimeout(() => { for (const o of [e.o1, e.o2, e.sub, e.wob]) { try { o.stop(); } catch { /* already stopped */ } } try { e.rn.stop(); } catch { /* already stopped */ } }, 900);
}
{ // the browser only allows audio after a gesture: the first click, key press or touch starts it (and a tab that was backgrounded resumes)
  const evs = ["pointerdown", "keydown", "touchstart", "touchend", "click"]; // iOS only unlocks audio on touchend
  const unlock = () => { initAudioGraph(); if (actx && actx.state === "suspended") actx.resume(); if (actx && actx.state === "running") for (const e of evs) window.removeEventListener(e, unlock, true); };
  for (const e of evs) window.addEventListener(e, unlock, true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && actx && actx.state === "suspended") actx.resume(); });
}

let nearestThreatDist = Infinity, zombieNearDist = Infinity; // (zombieNearDist: the same, for the zombies alone: they have their own voices)
const gltfLoader = new GLTFLoader();
// Light models (index.html asks a slow phone, Settings > 3D Models switches): the big character / tree / pillar / creature files are swapped for their light copies in /models/lite (same shapes, smaller textures). Desktop: standard.
const LIGHT_MODELS = (await (window.__modelsChoice || Promise.resolve("standard"))) === "light";
const LITE_RE = /^\/models\/(castaway|castaway2|castaway-running|tree|pillar|creature)\.glb$/;
// Game models (~45 MB) are queued until the menu characters are on screen (or 3s pass / New Game is opened),
// so the first paint is never stuck behind them.
const deferredGameLoads = [];
let gameAssetsReleased = false;
const _gltfLoad = gltfLoader.load.bind(gltfLoader);
gltfLoader.load = (url, ...rest) => {
  if (LIGHT_MODELS) url = url.replace(LITE_RE, "/models/lite/$1.glb");
  if (gameAssetsReleased || url.indexOf("/menu-") !== -1) return _gltfLoad(url, ...rest);
  deferredGameLoads.push(() => _gltfLoad(url, ...rest));
};
function releaseGameAssets() {
  if (gameAssetsReleased) return;
  gameAssetsReleased = true;
  for (const run of deferredGameLoads) run();
  deferredGameLoads.length = 0;
}
setTimeout(releaseGameAssets, 3000);
let playerMixer = null, playerWalkAction = null;

const characterTemplates = {};
function loadCharacterTemplate(name, path) {
  gltfLoader.load(
    path,
    async (gltf) => {
      try { if (PHONE) await shrinkTextures(gltf.scene, 1024); } catch (err) { console.warn(name + ": texture shrink failed, keeping full size", err); } // (the character's skin is a 4096 photo: a quarter of the memory at 2048, a sixteenth at 1024: it is a small figure on a phone. If a phone browser cannot do it, the model must still appear, never the placeholder capsule)
      try {
      const model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3(); box.getSize(size);
      const dim = Math.max(size.y || 0, size.x || 0, size.z || 0, 0.001);
      const scale = MODEL_TARGET_HEIGHT / dim;
      model.scale.setScalar(scale);
      const box2 = new THREE.Box3().setFromObject(model);
      model.position.y -= box2.min.y;
      model.rotation.y = MODEL_YAW_OFFSET;
      model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      const tpl = { scene: model, mixer: null, action: null, acts: null, state: "idle", lean: 0, spine: null };
      tpl.rest = snapshotRestPose(model); // untouched bind pose, used to retarget the male run cycle onto this rig
      model.traverse((o) => { if (!tpl.spine && /spine$/i.test(o.name)) tpl.spine = o; if (!tpl.head && /head$/i.test(o.name)) tpl.head = o; });
      if (gltf.animations && gltf.animations.length) buildLocomotion(tpl, gltf.animations[0]);
      characterTemplates[name] = tpl; window.__charsReady = true; // (index.html: the "loading slowly?" offer is not needed any more)
      addRunClips();
      } catch (err) { console.warn(name + " character could not be set up, trying again", err); charTrouble(name, path, err); }
    },
    undefined,
    (err) => { console.warn(name + " character failed to preload, using placeholder", err); charTrouble(name, path, err); } // (a slow phone connection: another try)
  );
  if (PHONE) setTimeout(() => { if (!characterTemplates[name] && !characterRetry[name + "t"]) { characterRetry[name + "t"] = true; if (G.character === name || (!G.character && name === "castaway")) pushToast("Character model still loading... (" + name + ")", true); } }, 30000);
}
const characterRetry = {};
function charTrouble(name, path, err) { // the character did not load: try again (up to 3 times), and on a phone say why on screen (so it can be reported)
  characterRetry[name] = (characterRetry[name] || 0) + 1;
  if (PHONE && (G.character === name || (!G.character && name === "castaway"))) pushToast("Character failed (" + characterRetry[name] + "): " + String((err && (err.message || err.type)) || err).slice(0, 80), true);
  if (characterRetry[name] <= 3) setTimeout(() => loadCharacterTemplate(name, path), 2000 * characterRetry[name]);
}
loadCharacterTemplate("castaway", "/models/castaway.glb");
loadCharacterTemplate("castaway2", "/models/castaway2.glb");
const remote = createRemotePlayers({ scene, SkeletonUtils, getTemplate: (k) => characterTemplates[k], phone: PHONE, gearKit: buildAvatarGear, getName: (id) => nameOf(id) }); // the other player of a two-player game (public/js/entities/remote-players.js)
// The male run cycle lives in castaway-running.glb. It shares the castaway skeleton, so the clip is bound straight onto the
// castaway model: no model swap while sprinting (no flicker, the held weapon stays attached).
let maleRunClip = null, maleRunScene = null;
gltfLoader.load("/models/castaway-running.glb", (gltf) => {
  maleRunClip = gltf.animations.find((a) => /run/i.test(a.name)) || null;
  maleRunScene = gltf.scene;
  addRunClips();
}, undefined, (err) => console.warn("run animation failed to load", err));
// ── Female run cycle ──────────────────────────────────────────────────────────────────────────────────
// castaway2 has no run clip of her own. The male run (castaway-running.glb) is retargeted onto her skeleton once, at load time:
//  * limbs follow the male's limb DIRECTIONS (so arms and legs end up in the same running pose even though the rigs have different rest poses),
//  * hips, spine, neck and head copy the male's world-space rotation change,
//  * the hips bob is copied and scaled to her proportions.
// The result is a normal AnimationClip, played through the same cross-fade as the male's run.
function snapshotRestPose(root) {
  const m = new Map();
  root.traverse((o) => m.set(o, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }));
  return m;
}
function retargetRunClip(srcRoot, srcClip, dstRoot, dstRest) {
  const KEY = (n) => n.replace(/^mixamorig:?/, ""), RENAME = { Spine1: "Spine01", Spine2: "Spine02", Neck: "neck" };
  const dname = (n) => RENAME[KEY(n)] || KEY(n);
  const LIMB = {
    LeftUpLeg: "LeftLeg", LeftLeg: "LeftFoot", LeftFoot: "LeftToeBase", RightUpLeg: "RightLeg", RightLeg: "RightFoot", RightFoot: "RightToeBase",
    LeftArm: "LeftForeArm", LeftForeArm: "LeftHand", RightArm: "RightForeArm", RightForeArm: "RightHand"
  };
  const sb = new Map(); srcRoot.traverse((o) => { if (o.isBone) sb.set(dname(o.name), o); });
  const db = new Map(); dstRoot.traverse((o) => { if (o.isBone) db.set(o.name, o); });
  for (const k of ["Hips", "LeftUpLeg", "RightUpLeg", "Head", "LeftFoot"]) if (!sb.has(k) || !db.has(k)) return null;
  // world rotations / positions relative to each root (so the model's own scale, yaw and parent never matter)
  const snap = (root) => {
    root.updateMatrixWorld(true);
    const inv = root.getWorldQuaternion(new THREE.Quaternion()).invert(), q = new Map(), p = new Map();
    root.traverse((o) => { q.set(o, o.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv)); p.set(o, root.worldToLocal(o.getWorldPosition(new THREE.Vector3()))); });
    return { q, p };
  };
  const s0 = snap(srcRoot);
  // destination at its rest pose
  const keep = new Map(); dstRoot.traverse((o) => keep.set(o, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }));
  dstRoot.traverse((o) => { const r = dstRest.get(o); if (r) { o.position.copy(r.p); o.quaternion.copy(r.q); o.scale.copy(r.s); } });
  const d0 = snap(dstRoot);
  const hipsParentRel = new THREE.Matrix4().copy(dstRoot.matrixWorld).invert().multiply(db.get("Hips").parent.matrixWorld);
  dstRoot.traverse((o) => { const r = keep.get(o); o.position.copy(r.p); o.quaternion.copy(r.q); o.scale.copy(r.s); });
  dstRoot.updateMatrixWorld(true);
  // alignment between the two rigs' body frames (lateral axis and up axis)
  const basis = (pm, bones) => {
    const x = new THREE.Vector3().subVectors(pm.get(bones.get("RightUpLeg")), pm.get(bones.get("LeftUpLeg"))).normalize();
    const up = new THREE.Vector3().subVectors(pm.get(bones.get("Head")), pm.get(bones.get("Hips"))).normalize();
    const z = new THREE.Vector3().crossVectors(x, up).normalize(), y = new THREE.Vector3().crossVectors(z, x).normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  };
  const A = basis(d0.p, db).multiply(basis(s0.p, sb).invert()), Ainv = A.clone().invert();
  const height = (pm, bones) => Math.abs(pm.get(bones.get("Hips")).y - pm.get(bones.get("LeftFoot")).y);
  const scaleRatio = height(d0.p, db) / Math.max(1e-6, height(s0.p, sb));
  // sample the source run
  const FPS = 30, N = Math.max(8, Math.round(srcClip.duration * FPS)), mixer = new THREE.AnimationMixer(srcRoot), act = mixer.clipAction(srcClip); act.play();
  const times = [], frames = [];
  for (let i = 0; i <= N; i++) { const t = srcClip.duration * i / N; mixer.setTime(t); frames.push(snap(srcRoot)); times.push(t); }
  mixer.stopAllAction();
  const hipsS = sb.get("Hips"), hipMean = new THREE.Vector3();
  for (const f of frames) hipMean.add(f.p.get(hipsS)); hipMean.multiplyScalar(1 / frames.length);
  // walk the destination hierarchy (parents first) for every frame
  const objs = []; dstRoot.traverse((o) => objs.push(o));
  const qTrack = new Map(), posVals = [], prev = new Map();
  for (const f of frames) {
    const Wa = new Map();
    for (const o of objs) {
      const Wp = o.parent && Wa.get(o.parent) ? Wa.get(o.parent) : new THREE.Quaternion();
      const src = o.isBone ? sb.get(o.name) : null;
      if (!src) { Wa.set(o, Wp.clone().multiply(dstRest.get(o).q)); continue; }
      let Wt;
      const child = LIMB[o.name];
      if (child && sb.has(child) && db.has(child)) {
        const want = new THREE.Vector3().subVectors(f.p.get(sb.get(child)), f.p.get(src)).normalize().applyQuaternion(A);
        const was = new THREE.Vector3().subVectors(d0.p.get(db.get(child)), d0.p.get(o)).normalize();
        Wt = new THREE.Quaternion().setFromUnitVectors(was, want).multiply(d0.q.get(o));
      } else {
        const ds = f.q.get(src).clone().multiply(s0.q.get(src).clone().invert());
        Wt = A.clone().multiply(ds).multiply(Ainv).multiply(d0.q.get(o));
      }
      const local = Wp.clone().invert().multiply(Wt);
      const pq = prev.get(o); if (pq && pq.dot(local) < 0) { local.x = -local.x; local.y = -local.y; local.z = -local.z; local.w = -local.w; } // keep slerp on the short way round
      prev.set(o, local.clone());
      if (!qTrack.has(o)) qTrack.set(o, []);
      qTrack.get(o).push(local.x, local.y, local.z, local.w);
      Wa.set(o, Wt);
    }
    // hips bob, in the destination's own units
    const disp = new THREE.Vector3().subVectors(f.p.get(hipsS), hipMean).multiplyScalar(scaleRatio).applyQuaternion(A);
    const inv = hipsParentRel.clone().invert(), a = disp.clone().applyMatrix4(inv), b = new THREE.Vector3().applyMatrix4(inv);
    const hr = dstRest.get(db.get("Hips")).p;
    posVals.push(hr.x + a.x - b.x, hr.y + a.y - b.y, hr.z + a.z - b.z);
  }
  const tracks = [];
  for (const [o, vals] of qTrack) tracks.push(new THREE.QuaternionKeyframeTrack(o.name + ".quaternion", times, vals));
  tracks.push(new THREE.VectorKeyframeTrack(db.get("Hips").name + ".position", times, posVals));
  return new THREE.AnimationClip("run_retargeted", srcClip.duration, tracks);
}
function addFemaleRunClip() {
  const tpl = characterTemplates["castaway2"];
  if (!maleRunClip || !maleRunScene || !tpl || !tpl.acts || tpl.acts.run || tpl.runTried || !tpl.rest) return;
  tpl.runTried = true;
  try {
    const clip = retargetRunClip(maleRunScene, maleRunClip, tpl.scene, tpl.rest);
    if (!clip) return;
    const run = tpl.mixer.clipAction(clip);
    run.play(); run.enabled = false;
    tpl.acts.run = run;
  } catch (err) { console.warn("female run retarget failed, keeping the sprint fallback", err); }
}
function addRunClips() {
  addFemaleRunClip();
  const tpl = characterTemplates["castaway"];
  if (!maleRunClip || !tpl || !tpl.acts || tpl.acts.run) return;
  const run = tpl.mixer.clipAction(maleRunClip);
  run.play(); run.enabled = false;
  tpl.acts.run = run;
}
// Idle = the walk clip frozen at its legs-together "passing" frame. Idle / walk / run are cross-faded (0.2s) instead of pausing the walk.
function buildLocomotion(tpl, walkClip) {
  const mixer = tpl.mixer = new THREE.AnimationMixer(tpl.scene);
  const walk = mixer.clipAction(walkClip);
  walk.play();
  let footL = null, footR = null, handL = null, handR = null, hips = null;
  tpl.scene.traverse((o) => {
    if (/LeftFoot$/.test(o.name)) footL = o; else if (/RightFoot$/.test(o.name)) footR = o;
    else if (/LeftHand$/.test(o.name)) handL = o; else if (/RightHand$/.test(o.name)) handR = o;
    else if (/Hips$/.test(o.name)) hips = o;
  });
  let tPass = 0;
  if (footL && footR) {
    let best = Infinity; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), hp = new THREE.Vector3();
    for (let i = 0; i < 48; i++) {
      const t = (i / 48) * walkClip.duration;
      mixer.setTime(t); tpl.scene.updateMatrixWorld(true);
      footL.getWorldPosition(a); footR.getWorldPosition(b);
      let d = a.distanceTo(b); // legs together...
      if (handL && handR && hips) { hips.getWorldPosition(hp); handL.getWorldPosition(c); d += hp.distanceTo(c); handR.getWorldPosition(c); d += hp.distanceTo(c); } // ...and arms by the body
      if (d < best) { best = d; tPass = t; }
    }
  }
  const idle = mixer.clipAction(walkClip.clone());
  idle.play();
  mixer.setTime(0);
  idle.time = tPass; idle.paused = true;
  // actions keep weight 1; crossFadeTo ramps their influence. Inactive ones are simply disabled.
  walk.enabled = false; idle.enabled = true;
  tpl.action = walk;
  tpl.footL = footL; tpl.footR = footR; // the foot bones: footContacts() hears a step when a foot comes down
  tpl.acts = { idle, walk, run: null };
  tpl.state = "idle";
}
// state: "idle" | "walk" | "run". Without a run clip (female) run = fast walk + forward lean + bigger arm swing.
function setLocomotion(tpl, want, speed) {
  const acts = tpl.acts; if (!acts) return;
  const sprintFx = want === "run" && !acts.run;
  const state = sprintFx ? "walk" : want;
  if (state !== tpl.state) {
    const from = acts[tpl.state], to = acts[state];
    if (from && to) { to.enabled = true; from.crossFadeTo(to, 0.2, false); }
    tpl.state = state;
  }
  if (acts.walk) acts.walk.setEffectiveTimeScale(sprintFx ? 1.7 : THREE.MathUtils.clamp(speed / 3.6, 0.55, 1.4));
  if (acts.run) acts.run.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 7, 0.7, 1.25));
  tpl.sprintFx = sprintFx;
}
// Footsteps follow the walking / running animation itself: a foot "lands" when its bone comes down to the lowest part of its own cycle.
// Returns -1 / +1 (left / right foot just landed), 0 (none) or null (this model has no foot bones: the caller falls back to a timer).
const _fp = new THREE.Vector3();
function footContacts(tpl, groundY, dt) {
  if (!tpl.footL || !tpl.footR) return null;
  const feet = tpl.feet || (tpl.feet = [{ b: tpl.footL, side: -1, lo: 0, hi: 0, low: false, init: false }, { b: tpl.footR, side: 1, lo: 0, hi: 0, low: false, init: false }]);
  tpl.scene.updateMatrixWorld(true);
  let hit = 0;
  for (const f of feet) {
    f.b.getWorldPosition(_fp); const y = _fp.y - groundY;
    if (!f.init) { f.lo = f.hi = y; f.init = true; }
    if (y < f.lo) f.lo = y; else f.lo += (y - f.lo) * Math.min(1, dt * 0.3); // old extremes fade, so the range follows the current gait
    if (y > f.hi) f.hi = y; else f.hi -= (f.hi - y) * Math.min(1, dt * 0.3);
    const amp = f.hi - f.lo;
    if (amp > 0.05) { if (!f.low && y < f.lo + amp * 0.25) { f.low = true; hit = f.side; } else if (f.low && y > f.lo + amp * 0.5) f.low = false; }
  }
  return hit;
}
function footReset(tpl) { if (tpl && tpl.feet) for (const f of tpl.feet) { f.low = false; f.init = false; } }
const STRETCH_SECS = 2.2;
// The mixer only rewrites a bone when its animated value changes, so a held idle pose is never reset for us: an extra rotation has to
// be removed explicitly (unless the mixer has already overwritten the bone, which we detect by comparing quaternions).
function setBoneOffset(bone, ox, oz) {
  setBoneQ(bone, null); // the jump / pick-up / rowing pose is laid on top of this one (applyJumpPose, later in the frame): it comes off first, or this stretch offset is never taken off (the bone no longer matches) and adds up each time, twisting the body
  const u = bone.userData.off || (bone.userData.off = { x: 0, z: 0, q: new THREE.Quaternion() });
  if (u.x || u.z) {
    if (bone.quaternion.equals(u.q)) { bone.rotation.x -= u.x; bone.rotation.z -= u.z; }
    u.x = u.z = 0;
  }
  if (ox || oz) { bone.rotation.x += ox; bone.rotation.z += oz; u.x = ox; u.z = oz; }
  u.q.copy(bone.quaternion);
}
function updateLocomotionFx(tpl, dt) {
  if (!tpl.acts) return;
  // While the hammer swings the body is posed by applyJumpPose (spine, head): the idle stretch below removes its own offset by comparing quaternions, and that fails when other offsets sit on the
  // same bones, so the stretch would stay on them for good. It waits until the hammer is down, and one that is under way is taken off before the hammer's pose starts.
  const hammer = gear.wB > 0.01 || (G.hasBreaker && performance.now() < gear.breakUntil);
  if (hammer) {
    if (!tpl.hammerOn) { tpl.hammerOn = true; for (const b of [tpl.spine, tpl.head]) { const o = b && b.userData.off; if (o && (o.x || o.z)) { b.rotation.x -= o.x; b.rotation.z -= o.z; o.x = o.z = 0; } } }
    tpl.idleT = 0; tpl.stretchT = -1;
  } else tpl.hammerOn = false;
  const target = tpl.sprintFx ? 0.12 : 0;
  tpl.lean += (target - tpl.lean) * (1 - Math.exp(-8 * dt));
  tpl.scene.rotation.x = tpl.lean;
  // Standing still is a still pose. After a few idle seconds the character stretches once, then goes still again.
  const idleW = tpl.acts.idle.getEffectiveWeight(), t = performance.now() / 1000;
  if (tpl.state === "idle" && idleW > 0.99) tpl.idleT = (tpl.idleT || 0) + dt; else { tpl.idleT = 0; tpl.stretchT = -1; }
  if (!(tpl.stretchT >= 0) && tpl.idleT > (tpl.nextStretch || (tpl.nextStretch = 6 + Math.random() * 5))) { tpl.stretchT = 0; tpl.idleT = 0; tpl.nextStretch = 8 + Math.random() * 6; }
  let bell = 0, twist = 0;
  if (tpl.stretchT >= 0) {
    tpl.stretchT += dt;
    const u = tpl.stretchT / STRETCH_SECS;
    if (u >= 1) tpl.stretchT = -1;
    else { bell = Math.pow(Math.sin(Math.PI * u), 2) * idleW; twist = Math.sin(u * Math.PI * 2); } // eases in and out, ends exactly at the idle pose
  }
  if (tpl.spine) setBoneOffset(tpl.spine, -bell * 0.3, bell * twist * 0.08);
  if (tpl.head) setBoneOffset(tpl.head, -bell * 0.25, 0);
  if (tpl.armSwing) tpl.armSwing(tpl.lean / 0.12, t);
}
// Jump pose, layered on top of whatever the mixer left on the bones: knees up and bent, arms thrown up while airborne,
// then a quick knees-bent crouch on landing. Offsets are removed again as soon as the pose ends (same trick as setBoneOffset).
const _jqE = new THREE.Euler(), _jqQ = new THREE.Quaternion();
function setBoneQ(bone, off) { // off: a Quaternion (or null) multiplied onto the bone's local rotation this frame; our previous offset is removed first
  const u = bone.userData.jq || (bone.userData.jq = { off: new THREE.Quaternion(), out: new THREE.Quaternion(), has: false });
  if (u.has && bone.quaternion.equals(u.out)) bone.quaternion.multiply(_jqQ.copy(u.off).invert()); // the mixer did not overwrite it: take our last offset off first
  u.has = false;
  if (off) { u.off.copy(off); bone.quaternion.multiply(u.off); u.out.copy(bone.quaternion); u.has = true; }
}
function setBoneRot(bone, x, y, z) { setBoneQ(bone, x || y || z ? _jqQ2.setFromEuler(_jqE.set(x, y, z)) : null); }
const _jqQ2 = new THREE.Quaternion(), _jqA = new THREE.Quaternion(), _jqB = new THREE.Quaternion(), _jqC = new THREE.Quaternion();
// The two survivors are Mixamo-style rigs whose bones have different local axes (on 'castaway' the bone's local X is the character's forward axis, so rotating
// about local X rolls a leg sideways). Bones are therefore posed about the MODEL's own axes: X = left-right (pitch), Z = forward (roll). The matching local
// axis of every bone is read once from the skeleton's bind pose (see applyJumpPose). Positive pitch about +X swings the limb's tip toward -Z (backwards).
function boneAxisQ(out, bone, axis, angle) { const ax = bone.userData.mAx; return out.setFromAxisAngle(ax[axis], angle); }
// Per-rig tweaks: the two survivors use different skeletons, so every axis sign / strength can be set per character.
const JUMP_RIGS = {
  castaway: { thigh: 1, knee: -1, ankle: 1, spine: 1, arm: 1, armSide: 0.4, lean: 1 },
  castaway2: { thigh: 1, knee: -1, ankle: 1, spine: 1, arm: 1, armSide: 0.4, lean: 1 },
};
// Picking something up (G.pickT counts down from PICK_SECS), in three beats like a real person: squat and hinge forward from the hips while the head stays up on the item and the
// right hand reaches down for it (0 - 0.34), a short pause as the fingers close (to 0.46), then straighten up with the item drawn in to the chest (to 1).
const PICK_SECS = 0.95;
const PICK_GRAB_AT = 0.34; // the moment the hand reaches the item (the pickup sound waits for it)
function startPickupAnim() {
  G.actK = 2; G.actUntil = performance.now() + 1200; // (the friend sees you bend down)
  if (G.pickT > 0 || G.sitting || G.climb || G.lookout || G.jumpY > 0 || G.jumpWind > 0 || G.landT > 0 || (G.rowPose && G.rowPose.amt > 0.01)) return;
  G.pickT = PICK_SECS;
}
const EAT_ANIM_MS = 1500; // how long G.actK 4 (eat / drink) lasts: the hand goes up to the mouth and comes down again
const mouthAt = (u) => jStep(u, 0.1, 0.35) * (1 - jStep(u, 0.75, 0.95)); // 0 -> 1 -> 0 over an eat / drink (u 0..1)
const jEase = (x) => x * x * (3 - 2 * x);
const jStep = (x, a, b) => jEase(Math.min(1, Math.max(0, (x - a) / (b - a))));
function ensureJb(tpl) { // the pose bones of a skeleton (the local player's, or a copy of it that is the other player's avatar) and their model axes
  if (!tpl.jb) {
    const jb = tpl.jb = {};
    const names = { s1: /Spine(1|01)$/, s2: /Spine(2|02)$/, hd: /Head$/, uL: /LeftUpLeg$/, uR: /RightUpLeg$/, kL: /LeftLeg$/, kR: /RightLeg$/, fL: /LeftFoot$/, fR: /RightFoot$/, aL: /LeftArm$/, aR: /RightArm$/, eL: /LeftForeArm$/, eR: /RightForeArm$/, sp: /Spine$/, nk: /(Neck|neck)$/ };
    tpl.scene.traverse((o) => { for (const k in names) if (!jb[k] && names[k].test(o.name)) jb[k] = o; });
    tpl.baseY = tpl.scene.position.y;
    const skins = []; tpl.scene.traverse((o) => { if (o.isSkinnedMesh) skins.push(o); });
    const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion();
    for (const k in jb) {
      const bone = jb[k];
      for (const sk of skins) {
        const i = sk.skeleton.bones.indexOf(bone); if (i < 0) continue;
        _m.copy(sk.skeleton.boneInverses[i]).invert().decompose(_p, _q, _s); _q.invert(); // bind-pose orientation of the bone, inverted: model axes -> bone-local axes
        bone.userData.mAx = { x: new THREE.Vector3(1, 0, 0).applyQuaternion(_q).normalize(), y: new THREE.Vector3(0, 1, 0).applyQuaternion(_q).normalize(), z: new THREE.Vector3(0, 0, 1).applyQuaternion(_q).normalize() };
        break;
      }
      if (!bone.userData.mAx) delete jb[k]; // not part of a skin: leave this bone alone
    }
  }
  return tpl.jb;
}
// The body channels of a jump: j 1 = the take-off crouch (v: seconds left of it), 2 = airborne (v: seconds in the air), 3 = the landing (v: seconds left). The local player and the other player's avatar both use it.
function jumpChannels(j, v, c) {
  if (j === 1) {
    const u = jEase(1 - v / WIND_SECS);
    c.crouch = u; c.lean = 0.9 * u; c.armsBack = u; c.brace = 0;
  } else if (j === 2) {
    const a = v, p = Math.min(1, a / AIR_SECS);
    const fromCrouch = 1 - jStep(a, 0, 0.09);             // the crouch springs open at take-off
    c.crouch = fromCrouch; c.armsBack = fromCrouch * 0.8;
    c.point = (1 - jStep(a, 0.05, 0.2)) * jStep(a, 0, 0.04); // toes point as the legs push off
    c.tuck = jStep(a, 0.05, 0.26) * (1 - 0.7 * jStep(p, 0.55, 1)); // knees come up, stay bent at the top, then straighten on the way down
    c.reach = jStep(p, 0.6, 1);                              // legs stretch toward the ground, feet flex ready to land
    c.lean = 0.6 + 0.2 * Math.sin(Math.PI * p);
    c.armsUp = jStep(a, 0.02, 0.2) * (1 - 0.65 * jStep(p, 0.45, 1));
    c.armsOut = jStep(a, 0.15, 0.35) * (1 - jStep(p, 0.7, 1)) * 0.8;
  } else if (j === 3) {
    const u = 1 - v / LAND_SECS, s = Math.sin(Math.PI * Math.pow(u, 0.7));
    c.crouch = s * 1.05; c.lean = s; c.armsUp = s * 0.45; c.brace = s;
  }
}
function applyJumpPose(tpl, dt) {
  ensureJb(tpl);
  const rig = JUMP_RIGS[attachedCharacterKey] || JUMP_RIGS.castaway;
  // channels, 0..1: crouch (knees bent, hips low), tuck (knees drawn up in the air), reach (legs stretching toward the ground),
  // lean (torso forward), armsBack / armsUp (arm swing)
  const jc = { crouch: 0, tuck: 0, point: 0, reach: 0, lean: 0, armsBack: 0, armsUp: 0, armsOut: 0, brace: 0 };
  if (G.jumpWind > 0) jumpChannels(1, G.jumpWind, jc);   // A. take-off crouch
  else if (G.jumpY > 0) jumpChannels(2, G.jumpAir || 0, jc); // B. airborne
  else if (G.landT > 0) { G.landT = Math.max(0, G.landT - dt); jumpChannels(3, G.landT, jc); } // C. landing: absorb the impact, then recover
  let { crouch, tuck, point, reach, lean, armsBack, armsUp, armsOut, brace } = jc;
  G.carryW = (G.carryW || 0) + (((G.carry && G.carry.carrier === G.you) ? 1 : 0) - (G.carryW || 0)) * Math.min(1, dt * 4); const cw = G.carryW; // carrying a fallen teammate: both hands come up to hold the body on the shoulder
  let pb = 0, pcarry = 0; // pb: how far down the body is (0..1), pcarry: the item is being drawn in to the chest
  if (G.pickT > 0) { // D. pick-up
    G.pickT = Math.max(0, G.pickT - dt);
    const u = 1 - G.pickT / PICK_SECS;
    pb = jStep(u, 0, PICK_GRAB_AT) * (1 - jStep(u, 0.46, 1)); pcarry = jStep(u, 0.5, 0.72) * (1 - jStep(u, 0.88, 1));
    crouch += 0.85 * pb;
  }
  { const du = G.actK === 4 ? 1 - Math.max(0, (G.actUntil || 0) - performance.now()) / EAT_ANIM_MS : 1; G.mouthK = du < 1 ? mouthAt(du) : 0; } // eating / drinking: the hand comes up to the mouth
  holdPoseStep(dt); // (the weapon / hammer / spade pose first: its body channels (lean, twist, knees) join the jump ones in layerPose)
  const rp = G.rowPose && G.rowPose.amt > 0.01 ? G.rowPose : null, cp = G.climbPose && G.climbPose.amt > 0.01 ? G.climbPose : null;
  layerPose(tpl, rig, { crouch, tuck, point, reach, lean, armsBack, armsUp, armsOut, brace, pb, pcarry, cw, rp, cp, bk: gear.body, hp: gear.pose, mouth: G.mouthK || 0, tool: gear.wB > 0.02 ? (gear.spade && gear.spade.visible ? gear.spade : gear.breaker) : null, wTool: gear.wB });
}
// Lays a body pose, given as channels (C), on the bones of a skeleton: the local player's every frame (applyJumpPose), and the other player's avatar (buildAvatarGear.pose), so that both look the same.
function layerPose(tpl, rig, C) {
  const jb = tpl.jb, R_ = rig, { tuck, point, reach, brace, armsBack, pb, pcarry, cw, rp, cp, bk, hp } = C, mouth = C.mouth || 0; // mouth: the right hand brought up to the mouth (eating / drinking)
  let crouch = C.crouch + bk.crouch, lean = C.lean, armsUp = C.armsUp, armsOut = C.armsOut;
  // angles in radians about the model's left-right axis: thighs swing forward (negative), knees bend so the heel goes back (positive), toes up (positive)
  // rowing (G.rowPose): seated, leaning back and forward with the stroke, the arms reaching for the catch and pulling in
  if (rp) { const cph = Math.cos(rp.phase); lean += 0.1 + 0.55 * (0.5 - 0.5 * cph) * (0.35 + 0.65 * rp.amt); armsUp += 0.5 + 0.55 * (0.5 - 0.5 * cph) * rp.amt; armsOut += 2.2 * Math.min(1, rp.amt * 2); } // (sitting is set below: hips on the thwart, thighs level, shins down; the hips are put on the seat by poseBoat)
  lean += 0.15 * cw;
  crouch = Math.min(crouch, 1.15); lean = Math.min(lean, 1); // a pick-up, a held weapon / hammer and a jump together must not add up to a deep hunch
  let thighL = 0.8 * crouch + 1.05 * tuck - 0.25 * reach;
  let thighR = 0.8 * crouch + 0.7 * tuck - 0.25 * reach;
  let kneeL = 1.3 * crouch + 1.55 * tuck + 0.1 * point, kneeR = 1.3 * crouch + 1.1 * tuck + 0.1 * point;
  // climbing a ladder (G.climbPose): the legs lift one after the other, the opposite arm reaches up, the body leans in
  const sn = cp ? Math.sin(cp.phase) : 0;
  const stepL = cp ? cp.amt * Math.max(0, sn) : 0, stepR = cp ? cp.amt * Math.max(0, -sn) : 0;
  const reachL = cp ? cp.amt * (0.5 - 0.5 * sn) : 0, reachR = cp ? cp.amt * (0.5 + 0.5 * sn) : 0; // left arm reaches while the right leg steps
  if (cp) { thighL += 1.15 * stepL; thighR += 1.15 * stepR; kneeL += 1.35 * stepL; kneeR += 1.35 * stepR; lean += 0.3 * cp.amt; }
  if (rp) { const brace = 0.12 * (0.5 - 0.5 * Math.cos(rp.phase)) * rp.amt; thighL = thighR = 1.35 - brace; kneeL = kneeR = 1.15 - brace * 2; } // sitting on the thwart, the feet braced against the boards in front
  const ankle = (0.45 * crouch - 0.6 * point + 0.35 * tuck + 0.45 * reach + 0.25 * brace) + (rp ? 0.3 : 0);
  const pitch = (k, a, tw) => { // a: about the left-right axis, tw: a twist about the vertical (the hammer swing turns the shoulders)
    const b = jb[k]; if (!b) return; if (!a && !tw) { setBoneQ(b, null); return; }
    const q = boneAxisQ(_jqA, b, "x", a || 0); if (tw && b.userData.mAx.y) q.multiply(boneAxisQ(_jqB, b, "y", tw)); setBoneQ(b, q);
  };
  pitch("uL", -thighL); pitch("uR", -thighR);
  pitch("kL", kneeL); pitch("kR", kneeR);
  pitch("fL", ankle); pitch("fR", ankle);
  pitch("sp", R_.lean * 0.3 * lean + 0.33 * pb + 0.4 * bk.lean);          // torso leans forward (the pick-up hinge is shared by the three spine bones)
  pitch("s1", 0.33 * pb + 0.35 * bk.lean, 0.5 * bk.twist); pitch("s2", 0.29 * pb + 0.25 * bk.lean, 0.5 * bk.twist); pitch("hd", -0.3 * pb + bk.head - 0.3 * mouth); // ...and the head tips back up so the eyes stay on the item (and back to drink)
  const armX = R_.arm * (1.7 * armsUp - 0.9 * armsBack);  // + = swing forward / up, - = back
  const side = R_.armSide * 0.55 * armsOut;               // arms open outwards a little at the top of the jump
  const arm = (k, sgn, hpa, climbUp, pickAdd, sideAdd) => { // pitch about the left-right axis, abduct about the forward axis, then the hold-pose offset (gun / torch arm)
    const b = jb[k]; if (!b) return;
    const q = boneAxisQ(_jqA, b, "x", -(armX + R_.arm * (2.1 * climbUp + (pickAdd || 0)))).multiply(boneAxisQ(_jqB, b, "z", sgn * (side + (sideAdd || 0)))).multiply(_jqC.setFromEuler(_jqE.set(hpa[0], hpa[1], hpa[2])));
    setBoneQ(b, q);
  };
  arm("aL", 1, hp.l, reachL, 0.75 * pb); arm("aR", -1, hp.r, reachR, 1.3 * pb - 0.55 * pcarry + 0.45 * cw + 0.8 * mouth, 0.4 * cw); // the right hand does the reaching, the left swings a little for balance                // left arm opens towards +X (the character's left), right towards -X
  const elbow = (k, hpf, climbUp) => { const b = jb[k]; if (!b) return; setBoneQ(b, boneAxisQ(_jqA, b, "x", -(0.5 * armsUp + 0.2 * crouch + 0.7 * climbUp + (k === "eR" ? 0.3 * pb + 0.9 * pcarry + 1.5 * mouth : 0.55 * pb) + (k === "eR" ? 1.25 : 0.1) * cw)).multiply(_jqC.setFromEuler(_jqE.set(hpf[0], hpf[1], hpf[2])))); };
  elbow("eL", hp.lf, reachL); elbow("eR", hp.rf, reachR);
  tpl.scene.position.y = tpl.baseY - 0.28 * crouch;       // the hips sink with the crouch
  if (C.tool) twoHandGrip(jb, C.tool, C.wTool, tpl.scene); // the hammer / spade: the left hand goes to the handle too
}
// Both hands on the Heavy Rock Breaker: the right hand holds the end of the handle (the grip it is built around); the left arm is solved to reach a point higher up the handle,
// wherever the swing has put it (two-bone reach with the elbow pointing down and out). The result is mixed in by gear.wB, so the hand comes to the handle and leaves it smoothly.
const GRIP2_Y = 0.3;
const _ikV = { S: new THREE.Vector3(), E: new THREE.Vector3(), H: new THREE.Vector3(), T: new THREE.Vector3(), D: new THREE.Vector3(), Rs: new THREE.Vector3(), P: new THREE.Vector3(), E2: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), down: new THREE.Vector3(0, -1, 0) };
const _ikQ = { r: new THREE.Quaternion(), p: new THREE.Quaternion(), f: new THREE.Quaternion(), g: new THREE.Quaternion(), off: new THREE.Quaternion() };
function setBoneFinal(bone, qFinal) { setBoneQ(bone, null); bone.quaternion.normalize(); setBoneQ(bone, _ikQ.off.copy(bone.quaternion).invert().multiply(qFinal.normalize()).normalize()); } // pose exactly qFinal, in the way the other layered offsets are (so they are taken off again next frame)
function turnBone(bone, from, to, w) { // turn the bone (and everything on it) so the world direction `from` becomes `to`, w = how far
  _ikQ.r.setFromUnitVectors(from, to); bone.parent.getWorldQuaternion(_ikQ.p);
  _ikQ.f.copy(_ikQ.p).invert().multiply(_ikQ.r).multiply(_ikQ.p).multiply(bone.quaternion); // local' = P^-1 * R * P * local
  if (w < 1) _ikQ.f.copy(_ikQ.g.copy(bone.quaternion).slerp(_ikQ.f, w));
  setBoneFinal(bone, _ikQ.f); bone.updateMatrixWorld(true);
}
function twoHandGrip(jb, br, wt, root) { // br: the tool in the right hand (the hammer or the spade), wt: how far the left hand is on it, root: the skeleton's model (the local player's or the other player's avatar)
  const aL = jb.aL, eL = jb.eL, aR = jb.aR; if (!aL || !eL || !aR || !br || !br.visible) return;
  const hand = eL.children.find((c) => c.isBone); if (!hand || !root) return;
  const V = _ikV, w = Math.min(1, wt);
  root.updateWorldMatrix(true, true);
  aL.getWorldPosition(V.S); eL.getWorldPosition(V.E); hand.getWorldPosition(V.H); br.localToWorld(V.T.set(0, GRIP2_Y, 0));
  const L1 = V.S.distanceTo(V.E), L2 = V.E.distanceTo(V.H); V.D.subVectors(V.T, V.S); let d = V.D.length(); if (d < 1e-3) return;
  V.D.normalize(); d = Math.min(d, L1 + L2 - 1e-3);
  const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L1 * L1 - x * x));
  aR.getWorldPosition(V.Rs); V.P.subVectors(V.S, V.Rs).normalize().multiplyScalar(0.8).addScaledVector(V.down, 0.9); // the character's left, and down
  V.P.addScaledVector(V.D, -V.P.dot(V.D)).normalize();
  V.E2.copy(V.S).addScaledVector(V.D, x).addScaledVector(V.P, h);
  turnBone(aL, V.a.subVectors(V.E, V.S).normalize(), V.b.subVectors(V.E2, V.S).normalize(), w);
  eL.getWorldPosition(V.E); hand.getWorldPosition(V.H);
  turnBone(eL, V.a.subVectors(V.H, V.E).normalize(), V.b.subVectors(V.T, V.E).normalize(), w);
}
let pendingCharacterKey = null;
let attachedCharacterKey = null;
function attachCharacterModel(g, key) {
  const tpl = characterTemplates[key];
  if (!tpl) return false;
  while (g.children.length) g.remove(g.children[0]);
  g.add(tpl.scene);
  playerMixer = tpl.mixer;
  playerWalkAction = tpl.action;
  if (tpl.acts) { // start every (re)attach from a clean idle pose
    tpl.state = "idle";
    for (const k of ["idle", "walk", "run"]) {
      const a = tpl.acts[k]; if (!a) continue;
      a.stopFading(); a.weight = 1; a.enabled = k === "idle";
    }
  }
  const ud = { legL: null, legR: null, armL: null, armR: null, leftArm: null, leftForeArm: null, leftHand: null };
  const armBoneNames = ["LeftArm", "LeftForeArm", "LeftHand", "RightArm", "RightForeArm", "RightHand"];
  tpl.scene.traverse((o) => {
    if (armBoneNames.indexOf(o.name) !== -1) {
      if (!o.userData.restRot) o.userData.restRot = o.rotation.clone();
      o.rotation.copy(o.userData.restRot);
      if (o.name === "LeftArm") ud.leftArm = o;
      else if (o.name === "LeftForeArm") ud.leftForeArm = o;
      else if (o.name === "LeftHand") ud.leftHand = o;
    }
  });
  g.userData = ud;
  resetGear();
  attachedCharacterKey = key;
  return true;
}
function createPlayer() {
  const g = new THREE.Group();
  const key = G.character || "castaway";
  if (attachCharacterModel(g, key)) {
    pendingCharacterKey = null;
    return g;
  }
  const h = MODEL_TARGET_HEIGHT;
  const placeholder = new THREE.Mesh(new THREE.CapsuleGeometry(h * 0.2, h * 0.6, 4, 10), new THREE.MeshStandardMaterial({ color: 0xcf9a68, roughness: 0.75 }));
  placeholder.position.y = h * 0.5;
  g.add(placeholder);
  g.userData = { legL: null, legR: null, armL: null, armR: null };
  pendingCharacterKey = key;
  return shadowify(g);
}

const propTemplates = {};
const modelsLoading = []; // one promise per big model (tree, pillar, creature); a new game waits for them so it never starts with fallback trees / black box creatures
function loadPropTemplate(name, path, targetSize) {
  let done; modelsLoading.push(new Promise((r) => { done = r; }));
  gltfLoader.load(
    path,
    async (gltf) => {
      if (PHONE) await shrinkTextures(gltf.scene, 1024);
      const box = new THREE.Box3().setFromObject(gltf.scene);
      const size = new THREE.Vector3(); box.getSize(size);
      const dim = Math.max(size.x || 0, size.y || 0, size.z || 0, 0.001);
      const scale = targetSize / dim;
      gltf.scene.scale.setScalar(scale);
      const box2 = new THREE.Box3().setFromObject(gltf.scene);
      gltf.scene.position.y -= box2.min.y;
      gltf.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      propTemplates[name] = gltf.scene;
      done();
    },
    undefined,
    (err) => { console.warn(name + " prop model failed to load, using procedural fallback", err); done(); }
  );
}
loadPropTemplate("tree", "/models/tree.glb", 3.1);
loadPropTemplate("pillar", "/models/pillar.glb", 2.7);
function createTreeReal() {
  if (propTemplates.tree) {
    const g = propTemplates.tree.clone(true);
    g.rotation.y = Math.random() * Math.PI * 2;
    const s = 0.85 + Math.random() * 0.3;
    g.scale.multiplyScalar(s);
    return g;
  }
  return createTree();
}
function createPillarReal() {
  if (propTemplates.pillar) {
    const g = propTemplates.pillar.clone(true);
    g.rotation.y = Math.random() * Math.PI * 2;
    if (Math.random() < 0.3) g.rotation.z = (Math.random() - 0.5) * 0.25;
    return g;
  }
  return createPillar();
}
let creatureTemplate = null;
let creatureDone; modelsLoading.push(new Promise((r) => { creatureDone = r; }));
gltfLoader.load(
  "/models/creature.glb",
  async (gltf) => {
    if (PHONE) await shrinkTextures(gltf.scene, 1024);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const size = new THREE.Vector3(); box.getSize(size);
    const dim = Math.max(size.x || 0, size.y || 0, size.z || 0, 0.001);
    const scale = 0.95 / dim;
    gltf.scene.scale.setScalar(scale);
    const box2 = new THREE.Box3().setFromObject(gltf.scene);
    gltf.scene.position.y -= box2.min.y;
    gltf.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    creatureTemplate = gltf.scene;
    creatureDone();
  },
  undefined,
  (err) => { console.warn("creature model failed to load, using primitive fallback", err); creatureDone(); }
);
// The cave entrances use two real rock formations and a few textures from Poly Haven (CC0), public/models/cave/. A new game waits for them (modelsLoading), like the tree and the creature.
const caveAssets = { faces: {}, tex: null };
{
  const tl = new THREE.TextureLoader();
  const tex = (path, srgb, rx, ry) => new Promise((res) => tl.load(path, (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; res(t); }, undefined, () => res(null)));
  const set = (dir, id, rx, ry) => Promise.all([tex("/models/cave/" + dir + "/" + id + "_diff_1k.jpg", true, rx, ry), tex("/models/cave/" + dir + "/" + id + "_nor_1k.jpg", false, rx, ry), tex("/models/cave/" + dir + "/" + id + "_rough_1k.jpg", false, rx, ry)]).then(([map, nor, rough]) => (map ? { map, nor, rough } : null));
  modelsLoading.push(Promise.all([set("mossy_rock", "mossy_rock", 2, 2), set("brown_mud_leaves_01", "brown_mud_leaves_01", 2, 3)]).then(([rock, mud]) => { if (rock) caveAssets.tex = { rock, mud }; }));
  for (const n of ["rock_face_01", "rock_face_02"]) {
    let done; modelsLoading.push(new Promise((r) => { done = r; }));
    gltfLoader.load("/models/cave/" + n + "/" + n + ".gltf", (g) => { g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; o.material = o.material.clone(); o.material.color.setHex(0xb2b8a2); } }); caveAssets.faces[n] = g.scene; done(); } /* the grey-green tint takes some of the red out of the photographed rock so it sits with the forest */, undefined, (err) => { console.warn(n + " failed to load, using plain rocks", err); done(); });
  }
}
const EYE_GEO = new THREE.SphereGeometry(0.05, 8, 6);
function createCreaturePrimitive() {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c1c1f, roughness: 0.95 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.6, 1.5), dark);
  body.position.y = 0.5;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.6, 6), dark);
  head.rotation.x = Math.PI / 2; head.position.set(0, 0.55, 0.9);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff2b2b, fog: false });
  const eyeL = new THREE.Mesh(EYE_GEO, eyeMat); eyeL.position.set(-0.13, 0.62, 1.15);
  const eyeR = eyeL.clone(); eyeR.position.x = 0.13;
  g.add(body, head, eyeL, eyeR);
  g.userData.eyeMat = eyeMat; g.userData.eyes = [eyeL, eyeR];
  return shadowify(g);
}
// Soft red glow around a creature's eyes so it can be spotted in the dark from afar. One shared material (opacity set per frame).
let creatureGlowMat = null;
function getCreatureGlowMat() {
  if (!creatureGlowMat) {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,70,50,1)"); gr.addColorStop(0.3, "rgba(255,30,20,0.55)"); gr.addColorStop(1, "rgba(255,0,0,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    creatureGlowMat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  }
  return creatureGlowMat;
}
function addCreatureGlow(parent, x, y, z) {
  const s = new THREE.Sprite(getCreatureGlowMat());
  s.position.set(x, y, z); s.renderOrder = 3;
  s.raycast = () => { }; // the glow is only decoration: gun shots must ignore it (and Sprite.raycast throws without raycaster.camera)
  parent.add(s);
  return s;
}
function createCreature(kind) {
  const k = kind || "brute";
  const wrapper = new THREE.Group();
  let visual;
  if (creatureTemplate) {
    visual = creatureTemplate.clone(true);
    const isStalker = k === "stalker";
    if (isStalker) {
      visual.scale.multiplyScalar(0.72);
      visual.traverse((o) => {
        if (o.isMesh && o.material) {
          o.material = o.material.clone();
          o.material.color = o.material.color.clone().lerp(new THREE.Color(0xbfd0ff), 0.35);
        }
      });
    }
  } else {
    visual = createCreaturePrimitive();
  }
  wrapper.add(visual);
  if (visual.userData.eyeMat) { // primitive fallback already has eyes
    wrapper.userData.eyeMat = visual.userData.eyeMat; wrapper.userData.eyes = visual.userData.eyes;
    wrapper.userData.glow = addCreatureGlow(visual, 0, 0.62, 1.15);
  } else { // GLB creature: glowing eyes at the head (model faces +z, head is low and forward)
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff2b2b, fog: false });
    // eyes live on a rig in wrapper space (the GLB's own scale would distort them); the rig copies the visual's pose each frame
    const sc = k === "stalker" ? 0.72 : 1;
    const rig = new THREE.Group();
    const eyeL = new THREE.Mesh(EYE_GEO, eyeMat), eyeR = new THREE.Mesh(EYE_GEO, eyeMat);
    eyeL.position.set(-0.07 * sc, 0.34 * sc, 0.42 * sc); eyeR.position.set(0.07 * sc, 0.34 * sc, 0.42 * sc);
    rig.add(eyeL, eyeR); wrapper.add(rig);
    wrapper.userData.glow = addCreatureGlow(rig, 0, 0.34 * sc, 0.42 * sc);
    wrapper.userData.eyeMat = eyeMat; wrapper.userData.eyes = [eyeL, eyeR]; wrapper.userData.eyeRig = rig; wrapper.userData.eyeBase = sc;
  }
  const isStalker2 = k === "stalker";
  wrapper.userData.kind = k; 
  wrapper.userData.speed = (2.6 + Math.random() * 1.0) * (isStalker2 ? 1.45 : 1);
  wrapper.userData.health = isStalker2 ? 8 : 4;
  wrapper.userData.visual = visual;
  wrapper.userData.bobPhase = Math.random() * 10;
  return wrapper;
}
function animateCreatureBob(c, dt, moving) {
  const visual = c.userData.visual;
  if (!visual) return;
  c.userData.bobPhase = (c.userData.bobPhase || 0) + dt * (moving ? 10 : 2.2);
  const amt = moving ? 0.055 : 0.015;
  visual.position.y = Math.abs(Math.sin(c.userData.bobPhase)) * amt;
  visual.rotation.z = Math.sin(c.userData.bobPhase * 0.5) * (moving ? 0.07 : 0.02);
  visual.rotation.x = moving ? Math.sin(c.userData.bobPhase) * 0.035 : 0;
  // attack telegraph: rear back during the wind-up, snap forward on the lunge, eyes flare
  const ud = c.userData, now = performance.now();
  let flare = 0;
  if (ud.windupAt) {
    const p = Math.min(1, (now - ud.windupAt) / WINDUP_MS);
    visual.rotation.x = -0.55 * p; visual.position.y += 0.05 * p; visual.position.z = -0.12 * p;
    flare = p;
  } else {
    visual.position.z = 0;
    if (ud.lungeAt && now - ud.lungeAt < 180) { visual.rotation.x = 0.3; visual.position.z = 0.3; flare = 1; }
  }
  if (ud.eyeMat) {
    const base = G.view && G.view.isNight ? 1.7 : 1.0, glow = base + flare * 2.2;
    ud.eyeMat.color.setRGB(glow, glow * 0.04, glow * 0.03);
    const s = (1 + flare * 0.7) * (ud.eyeBase || 1);
    for (const e of ud.eyes) e.scale.setScalar(s);
    if (ud.glow) { const gs = (G.view && G.view.isNight ? B.creatureGlow.nightSize : B.creatureGlow.daySize) * (1 + flare * 0.9) * (ud.eyeBase || 1); ud.glow.scale.set(gs, gs, 1); }
    if (ud.eyeRig) { ud.eyeRig.position.copy(visual.position); ud.eyeRig.rotation.x = visual.rotation.x; ud.eyeRig.rotation.z = visual.rotation.z; }
  }
}
// ── attack telegraph: growl + rear back (WINDUP_MS) before the bite lands ──
const WINDUP_MS = 450, ATTACK_COOLDOWN_MS = 2200;
function tickAttack(c, dist, playerInShelter, now, tg) { // tg: who it goes for ({ x, z, local }), default: this player
  const ud = c.userData; if (!tg) tg = TG_ME;
  if (ud.windupAt) {
    if (playerInShelter || dist > 3.4) { ud.windupAt = 0; return; } // player slipped away
    if (now - ud.windupAt >= WINDUP_MS) {
      ud.windupAt = 0; ud.nextAttackAt = now + ATTACK_COOLDOWN_MS; ud.lungeAt = now;
      if (dist < 2.6) {
        const dx = tg.x - c.position.x, dz = tg.z - c.position.z, l = Math.hypot(dx, dz) || 1;
        c.position.x += (dx / l) * 0.8; c.position.z += (dz / l) * 0.8; // lunge
        if (tg.local) sendDamage(ud.kind, c.position);
        else { // the friend is bitten: their computer takes the damage
          const range = ud.kind === "stalker" ? [6, 12] : [10, 20]; let amount = range[0] + Math.random() * (range[1] - range[0]); if (G.level === 1) amount *= B.calmShoresDamageMult;
          sendEvt("zbite", { a: +amount.toFixed(1), n: ud.kind, x: +c.position.x.toFixed(1), z: +c.position.z.toFixed(1) });
        }
      }
    }
    return;
  }
  if (dist < 2.3 && !playerInShelter && now >= (ud.nextAttackAt || 0)) {
    ud.windupAt = now;
    if (tg.local) sfxGrowlAt(c, 1);
  }
}

function createApple() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), new THREE.MeshStandardMaterial({ color: 0xc23b2e, roughness: 0.5 }));
  body.scale.set(1, 1.08, 1);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.06, 5), new THREE.MeshStandardMaterial({ color: 0x4a2f1a }));
  stem.position.y = 0.15;
  g.add(body, stem);
  return g;
}
function createBanana() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.22, 4, 8), new THREE.MeshStandardMaterial({ color: 0xe8c93a, roughness: 0.55 }));
  body.rotation.z = Math.PI / 2.6;
  g.add(body);
  return g;
}
function createChickenThigh() {
  const g = new THREE.Group();
  const meat = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshStandardMaterial({ color: 0xa5652f, roughness: 0.6 }));
  meat.scale.set(1, 0.85, 1);
  const bone = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.16, 6), new THREE.MeshStandardMaterial({ color: 0xefe6d0 }));
  bone.position.set(0.1, -0.05, 0); bone.rotation.z = Math.PI / 3;
  g.add(meat, bone);
  return g;
}
function createCoconutFood() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), new THREE.MeshStandardMaterial({ color: 0x5a4128, roughness: 0.85 }));
  g.add(body);
  return g;
}
function createFishFood() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.28, 8), new THREE.MeshStandardMaterial({ color: 0x6f93a8, roughness: 0.4, metalness: 0.2 }));
  body.rotation.z = Math.PI / 2;
  g.add(body);
  return g;
}
const FOOD_ITEMS = [createApple, createBanana, createChickenThigh, createCoconutFood, createFishFood];
function randomFoodItem() { return FOOD_ITEMS[Math.floor(Math.random() * FOOD_ITEMS.length)](); }

function createTree() {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 1.6, 6), new THREE.MeshStandardMaterial({ color: 0x6b4a2f }));
  trunk.position.y = 0.8;
  const leaves = new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.2, 7), new THREE.MeshStandardMaterial({ color: 0x2f6b33 }));
  leaves.position.y = 2.2;
  g.add(trunk, leaves);
  return shadowify(g);
}
function createBush() {
  const g = new THREE.Group();
  const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 0), new THREE.MeshStandardMaterial({ color: 0x3d7a3f }));
  bush.position.y = 0.5;
  const food = randomFoodItem();
  food.position.y = 0.85;
  food.scale.setScalar(1.4);
  g.add(bush, food);
  return shadowify(g);
}
function createWaterMarker() {
  const pool = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 0.15, 16), new THREE.MeshStandardMaterial({ color: 0x2a6fa8, transparent: true, opacity: 0.88 }));
  pool.receiveShadow = true;
  return pool;
}
function createRubble() {
  const g = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ color: 0x9c8f74, roughness: 0.95 });
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 2.2, 10), stone);
  col.rotation.z = Math.PI / 2.1; col.position.y = 0.35;
  const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(0.4, 0), stone);
  chunk.position.set(0.9, 0.25, 0.3);
  g.add(col, chunk);
  return shadowify(g);
}
function createVineCluster() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.7), new THREE.MeshStandardMaterial({ color: 0x8a7a5c, roughness: 0.9 }));
  base.position.y = 0.25;
  const vine = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 0), new THREE.MeshStandardMaterial({ color: 0x3f7d3a }));
  vine.position.set(0, 0.65, 0);
  const food = randomFoodItem();
  food.position.set(0.12, 0.85, 0.1);
  food.scale.setScalar(1.2);
  g.add(base, vine, food);
  return shadowify(g);
}
function createFountain() {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.5, 0.5, 14), new THREE.MeshStandardMaterial({ color: 0x9c8f74 }));
  ring.position.y = 0.25;
  const water = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.12, 14), new THREE.MeshStandardMaterial({ color: 0x2a6fa8, transparent: true, opacity: 0.88 }));
  water.position.y = 0.52;
  g.add(ring, water);
  return shadowify(g);
}
function createPillar() {
  const stone = new THREE.MeshStandardMaterial({ color: 0xb7ab8d, roughness: 0.9 });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.4, 2.6 + Math.random() * 1.2, 10), stone);
  shaft.position.y = shaft.geometry.parameters.height / 2;
  if (Math.random() < 0.3) shaft.rotation.z = (Math.random() - 0.5) * 0.5;
  return shadowify(shaft);
}
function createStatue() {
  const g = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ color: 0x9d9484, roughness: 0.85 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 1.6, 10), stone);
  body.position.y = 0.8;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), stone);
  head.position.y = 1.75;
  g.add(body, head);
  return shadowify(g);
}
function createWallChunk() {
  const stone = new THREE.MeshStandardMaterial({ color: 0xa89572, roughness: 0.9 });
  const h = 0.9 + Math.random() * 0.6;
  const wall = new THREE.Mesh(new THREE.BoxGeometry(1.8, h, 0.35), stone);
  wall.position.y = h / 2;
  wall.rotation.y = Math.random() * Math.PI;
  return shadowify(wall);
}
function createArtifact() {
  const g = new THREE.Group();
  const gemMat = new THREE.MeshStandardMaterial({ color: 0xd8ad4a, emissive: 0x8a5f16, emissiveIntensity: 0.6, roughness: 0.25, metalness: 0.7 });
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x2c2620, roughness: 0.85 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.08, 8), baseMat);
  base.position.y = 0.06;
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), gemMat);
  core.position.y = 0.55;
  const shardA = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0), gemMat);
  shardA.position.set(0.16, 0.42, 0.05); shardA.rotation.set(0.4, 0.6, 0.2);
  const shardB = new THREE.Mesh(new THREE.OctahedronGeometry(0.1, 0), gemMat);
  shardB.position.set(-0.14, 0.68, -0.06); shardB.rotation.set(-0.3, 0.9, 0.4);
  const glow = glowHalo(0xffcf6b, 0.7, 0.55, 0.22);
  g.add(base, core, shardA, shardB, glow);
  g.userData.gem = core;
  return g;
}
// The 5 vehicle parts (BALANCE.parts): battery, engine part, wheel, fuel can, starter / alternator. Same models on both islands.
function createVehiclePart(idx) {
  const g = new THREE.Group();
  const M = (c, r = 0.6, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); g.add(o); return o; };
  let gem;
  const kind = B.parts[idx] ? (isBoatMap() && B.parts[idx].boat ? B.parts[idx].boat.short : B.parts[idx].short) : "battery";
  const wd = M(0x7a5a3a, 0.85), wdD = M(0x4a321c, 0.9), wdL = M(0x9a7a50, 0.85), fe = M(0x3a3d42, 0.5, 0.7);
  if (kind === "oarL" || kind === "oarR") { // an oar: a long shaft, a flat blade, a thicker grip
    const sg = kind === "oarL" ? 1 : -1;
    gem = add(new THREE.CylinderGeometry(0.03, 0.03, 1.5, 8), wd, 0, 0.24, 0, 0, 0, Math.PI / 2);
    add(new THREE.BoxGeometry(0.42, 0.035, 0.17), wdL, 0.7 * sg, 0.24, 0); add(new THREE.CylinderGeometry(0.045, 0.045, 0.2, 8), wdD, -0.68 * sg, 0.24, 0, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.04, 0.04, 0.06, 8), fe, 0.2 * sg, 0.24, 0, 0, 0, Math.PI / 2);
  } else if (kind === "oarlocks") { // two U-shaped iron oarlocks on their pins
    for (const x of [-0.14, 0.14]) { add(new THREE.CylinderGeometry(0.018, 0.018, 0.16, 6), fe, x, 0.2, 0); gem = add(new THREE.TorusGeometry(0.07, 0.014, 6, 12, Math.PI), fe, x, 0.32, 0, 0, 0, 0); add(new THREE.BoxGeometry(0.09, 0.02, 0.06), fe, x, 0.12, 0); }
  } else if (kind === "planks") { // a stack of hull planks
    for (let i = 0; i < 4; i++) { const p = add(new THREE.BoxGeometry(0.95, 0.045, 0.17), i % 2 ? wd : wdL, 0.02 * i, 0.14 + i * 0.05, (i - 1.5) * 0.02, 0, 0.07 * (i - 1.5), 0); if (i === 3) gem = p; }
    add(new THREE.BoxGeometry(0.05, 0.03, 0.2), wdD, 0.3, 0.37, 0);
  } else if (kind === "keel") { // the keel beam: one heavy oak timber with notches
    gem = add(new THREE.BoxGeometry(1.25, 0.11, 0.14), wdD, 0, 0.2, 0);
    for (const x of [-0.35, 0, 0.35]) add(new THREE.BoxGeometry(0.05, 0.05, 0.16), wd, x, 0.27, 0);
    add(new THREE.BoxGeometry(0.3, 0.11, 0.1), wd, 0.55, 0.2, 0.0);
  } else if (kind === "rope") { // a coil of mooring rope
    for (let i = 0; i < 3; i++) { const t = add(new THREE.TorusGeometry(0.17 - i * 0.012, 0.035, 6, 16), M(0xb59a68, 0.95), 0, 0.1 + i * 0.07, 0, Math.PI / 2, 0, 0); if (i === 1) gem = t; }
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 6), M(0xb59a68, 0.95), 0.22, 0.12, 0.06, 0, 0, Math.PI / 2.4);
  } else if (kind === "thwart") { // a seat plank (thwart) with two knees
    gem = add(new THREE.BoxGeometry(0.85, 0.05, 0.3), wdL, 0, 0.3, 0);
    for (const x of [-0.34, 0.34]) add(new THREE.BoxGeometry(0.06, 0.2, 0.06), wd, x, 0.2, 0);
  } else if (kind === "caulk") { // a mallet, a wad of oakum and a pot of tar
    gem = add(new THREE.CylinderGeometry(0.12, 0.1, 0.17, 12), M(0x1a1612, 0.6), -0.12, 0.2, 0);
    add(new THREE.TorusGeometry(0.115, 0.012, 5, 12), fe, -0.12, 0.29, 0, Math.PI / 2, 0, 0);
    add(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 6), wd, 0.16, 0.15, 0, 0, 0, Math.PI / 2.8); add(new THREE.BoxGeometry(0.1, 0.1, 0.08), wdD, 0.3, 0.3, 0, 0, 0, Math.PI / 2.8);
    add(new THREE.IcosahedronGeometry(0.07, 0), M(0xc9b88a, 1), 0.05, 0.1, 0.14);
  } else if (kind === "battery") { // dark box, two terminals, a yellow label
    gem = add(new THREE.BoxGeometry(0.42, 0.26, 0.24), M(0x23272b, 0.7), 0, 0.3, 0);
    add(new THREE.BoxGeometry(0.43, 0.06, 0.25), M(0x3a4046, 0.7), 0, 0.2, 0);
    add(new THREE.BoxGeometry(0.2, 0.02, 0.1), M(0xe3c13a, 0.8), 0, 0.434, 0);
    add(new THREE.CylinderGeometry(0.035, 0.035, 0.07, 8), M(0xc23a2a, 0.4, 0.5), -0.13, 0.46, 0.06);
    add(new THREE.CylinderGeometry(0.035, 0.035, 0.07, 8), M(0x9aa0a6, 0.4, 0.6), 0.13, 0.46, 0.06);
  } else if (kind === "engine") { // engine block with fins, two pistons and an exhaust pipe
    gem = add(new THREE.BoxGeometry(0.46, 0.28, 0.3), M(0x5b6168, 0.5, 0.6), 0, 0.32, 0);
    for (const x of [-0.12, 0.12]) add(new THREE.CylinderGeometry(0.075, 0.075, 0.22, 10), M(0x3d4349, 0.5, 0.7), x, 0.56, 0);
    for (let i = -2; i <= 2; i++) add(new THREE.BoxGeometry(0.02, 0.2, 0.34), M(0x7c838a, 0.5, 0.6), i * 0.085, 0.3, 0);
    add(new THREE.CylinderGeometry(0.04, 0.04, 0.38, 8), M(0x6b4a3a, 0.7, 0.4), 0.2, 0.52, 0.05, 0, 0, Math.PI / 2.4);
  } else if (kind === "wheel") { // upright tyre with a metal rim and hub
    gem = add(new THREE.TorusGeometry(0.26, 0.1, 8, 20), M(0x1d1d1f, 0.95), 0, 0.38, 0);
    add(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 16), M(0xa7adb3, 0.35, 0.7), 0, 0.38, 0, Math.PI / 2, 0, 0);
    add(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 8), M(0x5b6168, 0.5, 0.6), 0, 0.38, 0, Math.PI / 2, 0, 0);
  } else if (kind === "fuel") { // red jerry can
    gem = add(new THREE.BoxGeometry(0.34, 0.42, 0.15), M(0xb33a2a, 0.55), 0, 0.31, 0);
    add(new THREE.BoxGeometry(0.2, 0.05, 0.16), M(0x8f2b1f, 0.6), 0.0, 0.53, 0);
    add(new THREE.CylinderGeometry(0.035, 0.035, 0.09, 8), M(0xe3c13a, 0.5, 0.3), -0.1, 0.58, 0);
    add(new THREE.TorusGeometry(0.07, 0.014, 5, 10, Math.PI), M(0x2b2b2d, 0.6), 0.07, 0.56, 0);
    add(new THREE.BoxGeometry(0.2, 0.012, 0.152), M(0xd9d2c0, 0.8), 0, 0.3, 0);
  } else if (kind === "plugs") { // four spark plugs standing in a tray
    gem = add(new THREE.BoxGeometry(0.42, 0.05, 0.16), M(0x3a3f44, 0.6, 0.4), 0, 0.2, 0);
    for (const x of [-0.15, -0.05, 0.05, 0.15]) { add(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 8), M(0xe9e6dc, 0.4), x, 0.33, 0); add(new THREE.CylinderGeometry(0.02, 0.02, 0.08, 6), M(0xb8bcc2, 0.3, 0.8), x, 0.47, 0); add(new THREE.CylinderGeometry(0.036, 0.036, 0.05, 6), M(0x8a8f96, 0.4, 0.6), x, 0.24, 0); }
  } else if (kind === "steering") { // steering wheel: a ring, three spokes and a hub
    gem = add(new THREE.TorusGeometry(0.24, 0.035, 8, 22), M(0x1f1f21, 0.8), 0, 0.42, 0, Math.PI / 2.3, 0, 0);
    for (let i = 0; i < 3; i++) add(new THREE.BoxGeometry(0.26, 0.03, 0.03), M(0x2a2a2d, 0.7), Math.cos(i * 2.09) * 0.12, 0.42 + Math.sin(i * 2.09) * 0.05, Math.sin(i * 2.09) * 0.12, Math.PI / 2.3, i * 2.09, 0);
    add(new THREE.CylinderGeometry(0.06, 0.06, 0.07, 10), M(0x9aa0a6, 0.4, 0.6), 0, 0.42, 0, Math.PI / 2.3, 0, 0);
  } else if (kind === "toolkit") { // red metal toolbox with a handle
    gem = add(new THREE.BoxGeometry(0.5, 0.26, 0.24), M(0xb33a2a, 0.5, 0.3), 0, 0.3, 0);
    add(new THREE.BoxGeometry(0.52, 0.04, 0.26), M(0x8f2b1f, 0.5, 0.3), 0, 0.44, 0); add(new THREE.TorusGeometry(0.1, 0.014, 5, 10, Math.PI), M(0x2b2b2d, 0.5, 0.5), 0, 0.46, 0);
    add(new THREE.BoxGeometry(0.1, 0.05, 0.02), M(0xb8bcc2, 0.3, 0.8), 0, 0.34, 0.13);
  } else { // starter / alternator: copper-wound cylinder with end caps, bracket and wire
    gem = add(new THREE.CylinderGeometry(0.13, 0.13, 0.34, 12), M(0x8a8f96, 0.4, 0.7), 0, 0.32, 0, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.14, 0.14, 0.05, 12), M(0x3d4349, 0.5, 0.6), -0.19, 0.32, 0, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.14, 0.14, 0.05, 12), M(0x3d4349, 0.5, 0.6), 0.19, 0.32, 0, 0, 0, Math.PI / 2);
    add(new THREE.TorusGeometry(0.135, 0.025, 6, 14), M(0xc4743a, 0.4, 0.7), 0, 0.32, 0, 0, Math.PI / 2, 0);
    add(new THREE.BoxGeometry(0.2, 0.05, 0.22), M(0x3d4349, 0.6, 0.5), 0, 0.17, 0);
    add(new THREE.CylinderGeometry(0.02, 0.02, 0.18, 6), M(0x1d1d1f, 0.8), 0.22, 0.4, 0, 0, 0, 0.6);
  }
  const glow = glowHalo(0xfff0c0, 0.55, 0.4, 0.22);
  g.add(glow);
  g.userData.gem = gem;
  g.scale.setScalar(1.35); // a little bigger so a part is easy to spot on the ground
  return g;
}
const partName = (id) => { const i = parseInt(String(id).split("-")[1], 10); return B.parts[i] ? partLabel(i) : "Part"; };
const partLabel = (i) => (isBoatMap() && B.parts[i].boat ? B.parts[i].boat.name : B.parts[i].name); // the Lost Civilization builds a rowing boat: oars, planks...
function createTentFlag() {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2, 6), new THREE.MeshStandardMaterial({ color: 0x8a8a8a }));
  pole.position.y = 1;
  const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.3), new THREE.MeshStandardMaterial({ color: 0xc8fa4b, side: THREE.DoubleSide }));
  cloth.position.set(0.25, 1.7, 0);
  g.add(pole, cloth);
  return g;
}
function createTent(isRuins) {
  const g = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ color: isRuins ? 0x8a8368 : 0x6b4e30, roughness: 0.92 });
  const wallMesh = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.48, 1.25, 12), wallMat);
  wallMesh.position.y = 0.63;
  const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(1.52, 1.55, 0.14, 12), new THREE.MeshStandardMaterial({ color: 0x3a2a18, roughness: 0.9 }));
  baseRing.position.y = 0.05;
  const roofMat = new THREE.MeshStandardMaterial({ color: isRuins ? 0x6b6450 : 0x4a3620, roughness: 0.96 });
  const roofMesh = new THREE.Mesh(new THREE.ConeGeometry(1.85, 1.05, 12), roofMat);
  roofMesh.position.y = 1.75;
  const roofCap = new THREE.Mesh(new THREE.ConeGeometry(1.4, 0.7, 12), new THREE.MeshStandardMaterial({ color: isRuins ? 0x5c5648 : 0x3a2a16, roughness: 0.96 }));
  roofCap.position.y = 2.15;
  const eave = new THREE.Mesh(new THREE.TorusGeometry(1.85, 0.05, 6, 12), roofMat);
  eave.position.y = 1.28; eave.rotation.x = Math.PI / 2;
  const beamMat = new THREE.MeshStandardMaterial({ color: 0x2a1c0e, roughness: 0.9 });
  const beams = new THREE.Group();
  for (let i = 0; i < 7; i++) {
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.28, 5), beamMat);
    const a = (i / 7) * Math.PI * 2 + 0.3;
    beam.position.set(Math.cos(a) * 1.42, 0.66, Math.sin(a) * 1.42);
    beams.add(beam);
  }
  const doorPivot = new THREE.Group();
  doorPivot.position.set(-0.32, 0, 1.32);
  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 1.05, 0.06),
    new THREE.MeshStandardMaterial({ color: isRuins ? 0x5c5648 : 0x3d2a18, roughness: 0.85 })
  );
  door.position.set(0.3, 0.55, 0);
  doorPivot.add(door);
  const windowGlow = new THREE.Mesh(
    new THREE.CircleGeometry(0.22, 10),
    new THREE.MeshStandardMaterial({ color: 0xffcf7a, emissive: 0xffb347, emissiveIntensity: 0, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
  );
  windowGlow.position.set(-1.34, 0.85, 0.5);
  windowGlow.rotation.y = Math.atan2(0.5, -1.34) + Math.PI / 2;
  const lanternGroup = new THREE.Group();
  const lanternBody = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.17, 8), new THREE.MeshStandardMaterial({ color: 0x2a2a2a, metalness: 0.6, roughness: 0.4 }));
  const lanternGlass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.075, 0.08, 0.14, 8),
    new THREE.MeshStandardMaterial({ color: 0x5a4326, emissive: 0xffaa33, emissiveIntensity: 0, transparent: true, opacity: 0.9 })
  );
  lanternGlass.position.y = -0.005;
  const hook = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 6, 8), new THREE.MeshStandardMaterial({ color: 0x333333 }));
  hook.position.y = 0.12;
  lanternGroup.add(lanternBody, lanternGlass, hook);
  lanternGroup.position.set(0.15, 1.05, -0.25);
  g.add(baseRing, wallMesh, roofMesh, roofCap, eave, beams, doorPivot, windowGlow, lanternGroup);
  g.userData.doorPivot = doorPivot;
  g.userData.lanternGlass = lanternGlass;
  g.userData.lanternGroup = lanternGroup;
  g.userData.windowGlow = windowGlow;
  return g;
}

function createBoatFrame() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.85 });
  for (let i = 0; i < 4; i++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.06, 6, 8, Math.PI), wood);
    rib.rotation.z = Math.PI;
    rib.position.set(-1.2 + i * 0.8, 0.5, 0);
    g.add(rib);
  }
  const keel = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.1, 0.2), wood);
  keel.position.y = 0.05;
  g.add(keel);
  return g;
}

function createBoat() {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x7a5a3a, roughness: 0.8 });
  const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.1, 3.4, 8, 1, false, 0, Math.PI), hullMat);
  hull.rotation.z = Math.PI / 2; hull.rotation.y = Math.PI / 2;
  hull.position.y = 0.5;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 6), new THREE.MeshStandardMaterial({ color: 0x4a2f1a }));
  mast.position.y = 1.6;
  const sail = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.5), new THREE.MeshStandardMaterial({ color: 0xe8e0c8, side: THREE.DoubleSide }));
  sail.position.set(0.3, 1.7, 0);
  g.add(hull, mast, sail);
  return g;
}
function createSpearIcon() {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.6, 6), new THREE.MeshStandardMaterial({ color: 0x5a3a22 }));
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 6), new THREE.MeshStandardMaterial({ color: 0xb8b8b8, metalness: 0.6, roughness: 0.4 }));
  tip.position.y = 0.37;
  g.add(shaft, tip);
  return g;
}
function createAmmoBox() {
  const g = new THREE.Group();
  const crateMat = new THREE.MeshStandardMaterial({ color: 0x5a4830, roughness: 0.85 });
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.2, 0.24), crateMat);
  crate.position.y = 0.14;
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, metalness: 0.5, roughness: 0.5 });
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.04, 0.26), bandMat);
  band.position.y = 0.14;
  const bulletMat = new THREE.MeshStandardMaterial({ color: 0xc79a3f, metalness: 0.7, roughness: 0.3 });
  for (let i = 0; i < 3; i++) {
    const bullet = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 6), bulletMat);
    bullet.position.set(-0.08 + i * 0.08, 0.27, 0);
    g.add(bullet);
  }
  const glow = glowHalo(0xffcf6b, 0.45, 0.2, 0.2);
  g.add(crate, band, glow);
  g.userData.gem = crate;
  return shadowify(g);
}
function createGunPickup() {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x555a5e, roughness: 0.4, metalness: 0.8 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.7 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.5, 8), metal);
  barrel.rotation.z = Math.PI / 2; barrel.position.set(0.15, 0.25, 0);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.06), wood);
  grip.position.set(-0.12, 0.14, 0);
  g.add(barrel, grip);
  g.rotation.y = Math.random() * Math.PI;
  return shadowify(g);
}

const scars = [];
function createScarMark() {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0x8a1414, transparent: true, opacity: 0.9, depthWrite: false });
  const n = 2 + Math.floor(Math.random() * 2);
  for (let i = 0; i < n; i++) {
    const slash = new THREE.Mesh(new THREE.PlaneGeometry(0.025, 0.16 + Math.random() * 0.08), mat);
    slash.position.set((Math.random() - 0.5) * 0.1, (Math.random() - 0.5) * 0.1, 0.001 * i);
    slash.rotation.z = (Math.random() - 0.5) * 1.3;
    g.add(slash);
  }
  return g;
}

const nodes = [], artifacts = [], creatures = [], decor = [], campSpots = [], guards = [];
let pillarSpots = [];
let island = null, player = null, gunPickup = null, boatSpot = null;
const ammoBoxes = [];

function placeNode(type, radiusMin, radiusMax, factory) {
  for (let tries = 0; tries < 50; tries++) {
    const a = rnd() * Math.PI * 2, r = radiusMin + rnd() * (radiusMax - radiusMin);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = islandHeight(x, z);
    if (h < 0.15 || zoneBlocked(x, z)) continue;
    const mesh = factory();
    mesh.position.set(x, h, z);
    scene.add(mesh);
    nodes.push({ mesh, type, pos: new THREE.Vector3(x, h, z), charges: type === "wood" ? B.wood.chargesPerTree : 1 });
    return;
  }
}
function placeDecor(radiusMin, radiusMax, factory) {
  for (let tries = 0; tries < 50; tries++) {
    const a = rnd() * Math.PI * 2, r = radiusMin + rnd() * (radiusMax - radiusMin);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = islandHeight(x, z);
    if (h < 0.1 || zoneBlocked(x, z)) continue;
    const mesh = factory();
    mesh.position.set(x, h, z);
    scene.add(mesh); decor.push(mesh);
    return;
  }
}
function placeArtifact(id, factory, sector) { // sector: {a0, a1, r0, r1} (angle range, radius range in unscaled metres); omitted = anywhere
  for (let tries = 0; tries < 60; tries++) {
    const a = sector ? sector.a0 + rnd() * (sector.a1 - sector.a0) : rnd() * Math.PI * 2, r = (sector ? sector.r0 + rnd() * (sector.r1 - sector.r0) : 6 + rnd() * 58) * MAP_S;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = islandHeight(x, z);
    if (h < 0.15 || zoneBlocked(x, z)) continue;
    const mesh = (factory || createArtifact)();
    mesh.position.set(x, h, z);
    scene.add(mesh);
    artifacts.push({ mesh, id, pos: new THREE.Vector3(x, h, z) });
    return;
  }
  if (sector) placeArtifact(id, factory); // that sector was all water: place it anywhere on land instead
}

// ── Ground scatter: grass tufts, rocks, flowers (InstancedMesh: one draw call each) ──
// Uses its own RNG so it never disturbs the seeded rnd() that places gameplay objects.
const scatter = { meshes: [], full: {}, low: false };
let scatterSeed = 4242;
function srnd() { scatterSeed = (Math.imul(scatterSeed, 1103515245) + 12345) & 0x7fffffff; return scatterSeed / 0x7fffffff; }
const _sm = new THREE.Matrix4(), _sq = new THREE.Quaternion(), _sp = new THREE.Vector3(), _ss = new THREE.Vector3(), _se = new THREE.Euler(), _sc = new THREE.Color();
function clearScatter() {
  for (const m of scatter.meshes) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); m.dispose(); }
  scatter.meshes.length = 0; scatter.full = {};
}
function addScatter(name, geo, mat, count, place, tint) {
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  let n = 0;
  for (let tries = 0; n < count && tries < count * 14; tries++) {
    const a = srnd() * Math.PI * 2, r = Math.sqrt(srnd()) * 66 * MAP_S;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
    if (Math.hypot(islandHeight(x + 1, z) - h, islandHeight(x, z + 1) - h) > 1.1 || (name === "rocks" && zoneBlocked(x, z))) continue; // nothing grows on a cliff face; no loose rocks inside the landmarks
    const spec = place(x, z, h);
    if (!spec) continue;
    const k = spec.cluster || 1;
    for (let c = 0; c < k && n < count; c++) {
      const ox = c ? (srnd() - 0.5) * 2 * spec.jitter : 0, oz = c ? (srnd() - 0.5) * 2 * spec.jitter : 0;
      _sp.set(x + ox, islandHeight(x + ox, z + oz) + (spec.lift || 0), z + oz);
      _se.set((spec.tiltX || 0) * (c ? srnd() * 2 - 1 : 1), srnd() * Math.PI * 2, (spec.tiltZ || 0) * (c ? srnd() * 2 - 1 : 1));
      _sq.setFromEuler(_se);
      _ss.set(spec.sx, spec.sy * (c ? 0.7 + srnd() * 0.6 : 1), spec.sz);
      _sm.compose(_sp, _sq, _ss);
      mesh.setMatrixAt(n, _sm);
      if (tint) mesh.setColorAt(n, c ? _sc : tint(_sc, x, z)); // blades in a clump share the tuft's colour
      n++;
    }
  }
  mesh.count = n; mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  scatter.meshes.push(mesh); scatter.full[name] = { mesh, n };
}
// Swaps a scatter's stand-in shape for a real, low-poly model (same instances, same placement, nothing else changes). It falls back to the stand-in
// if the file is missing. size = the model's widest side in game metres (the stand-in rocks are about 0.8 wide).
function loadScatterAsset(name, url, size) {
  const entry = scatter.full[name]; if (!entry) return;
  gltfLoader.load(url, (gltf) => {
    if (scatter.full[name] !== entry) return; // the world was rebuilt while the file was loading
    let src = null; gltf.scene.traverse((o) => { if (!src && o.isMesh) src = o; });
    if (!src) return;
    const geo = src.geometry.clone(); geo.computeBoundingBox();
    const c = geo.boundingBox.getCenter(new THREE.Vector3()), sz = geo.boundingBox.getSize(new THREE.Vector3());
    geo.translate(-c.x, -c.y, -c.z); const k = size / Math.max(sz.x, sz.z, 1e-4); geo.scale(k, k, k);
    const mesh = entry.mesh, oldGeo = mesh.geometry, oldMat = mesh.material;
    mesh.geometry = geo; mesh.material = src.material.clone(); // its textures; the instance colours still tint it per rock
    oldGeo.dispose(); oldMat.dispose();
  }, undefined, () => { /* no file: keep the stand-in */ });
}
function buildScatter(mapId) {
  clearScatter();
  const ruins = mapId === "ruins";
  const notPath = (x, z) => pathFactor(x, z) < 0.35;
  const tuftGeo = new THREE.ConeGeometry(0.035, 0.42, 3, 1); tuftGeo.translate(0, 0.21, 0);
  const tuftMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  const grassTints = ruins ? [0xa89a62, 0x93894f, 0xb5a56f, 0x7d8548] : [0x5ca845, 0x4a9a3a, 0x7ab24c, 0x3f8a36, 0x9bb850];
  addScatter("tufts", tuftGeo, tuftMat, Math.round((ruins ? 1800 : 9000) * MAP_S),
    (x, z, h) => {
      if (h < 0.5 || !notPath(x, z)) return null;
      if (fbm(x * 0.12 + 5, z * 0.12 - 9) < (ruins ? 0.5 : 0.28)) return null; // clumpy, not uniform
      const s = 0.7 + srnd() * 0.7;
      return { sx: s, sy: s * (0.7 + srnd() * 0.8), sz: s, tiltX: (srnd() - 0.5) * 0.5, tiltZ: (srnd() - 0.5) * 0.5, cluster: 4, jitter: 0.22 };
    },
    (c) => c.setHex(grassTints[Math.floor(srnd() * grassTints.length)]));
  const rockGeo = new THREE.DodecahedronGeometry(0.4, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
  addScatter("rocks", rockGeo, rockMat, Math.round((ruins ? 260 : 150) * MAP_S),
    (x, z, h) => {
      if (h < 0.3 || Math.hypot(x, z) < 6) return null;
      const s = 0.25 + srnd() * srnd() * 1.1;
      return { sx: s * (0.9 + srnd() * 0.6), sy: s * (0.5 + srnd() * 0.4), sz: s * (0.9 + srnd() * 0.6), lift: -0.05 * s, tiltX: (srnd() - 0.5) * 0.5, tiltZ: (srnd() - 0.5) * 0.5 };
    },
    (c) => c.setHex(ruins ? [0x8f866f, 0x7b735f, 0xa39a80][Math.floor(srnd() * 3)] : [0x7d8082, 0x8c8c86, 0x6f7375][Math.floor(srnd() * 3)]));
  loadScatterAsset("rocks", "/models/rock_stone.glb", 0.9); // real stones (Poly Haven stone_01, CC0, reduced to ~640 triangles)
  if (!ruins) {
    const flowerGeo = new THREE.SphereGeometry(0.075, 6, 4);
    const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
    const petals = [0xffffff, 0xffd84a, 0xff7eb6, 0xb58bff, 0xff8a4a];
    addScatter("flowers", flowerGeo, flowerMat, Math.round(380 * MAP_S),
      (x, z, h) => {
        if (h < 0.7 || !notPath(x, z) || fbm(x * 0.1 - 30, z * 0.1 + 12) < 0.62) return null; // flowers grow in patches
        const s = 0.8 + srnd() * 0.6;
        return { sx: s, sy: s, sz: s, lift: 0.22 + srnd() * 0.12 };
      },
      (c) => c.setHex(petals[Math.floor(srnd() * petals.length)]));
  }
  applyScatterDetail();
}
// Graphics setting: low keeps rocks but thins tufts and drops flowers.
function applyScatterDetail() {
  const f = scatter.full;
  if (f.tufts) f.tufts.mesh.count = Math.floor(f.tufts.n * (scatter.low ? 0.3 : 1));
  if (f.flowers) f.flowers.mesh.count = scatter.low ? 0 : f.flowers.n;
  if (f.rocks) f.rocks.mesh.count = f.rocks.n;
}

// ── Sky dome (gradient) ──
const skyUniforms = { top: { value: new THREE.Color(0x2f6fd0) }, horizon: { value: new THREE.Color(0x9fd1ff) } };
const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(420, 24, 16),
  new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: "varying float vY; void main(){ vY = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "uniform vec3 top; uniform vec3 horizon; varying float vY; void main(){ float t = smoothstep(0.0, 0.7, max(vY, 0.0)); gl_FragColor = vec4(mix(horizon, top, t), 1.0); }",
    side: THREE.BackSide, depthWrite: false, fog: false,
  })
);
skyDome.renderOrder = -10; skyDome.frustumCulled = false;
scene.add(skyDome);
const ZEN_DAY = new THREE.Color(0x2f6fd0), ZEN_DUSK = new THREE.Color(0x5b3f7a), ZEN_NIGHT = new THREE.Color(0x02030a), ZEN_STORM = new THREE.Color(0x1a1d22);
// same time-of-day phases as updateSky(), but writes into `out` instead of allocating
function phaseColor(out, time, night, dusk, day) {
  if (time < 0.18) return out.copy(night).lerp(dusk, time / 0.18);
  if (time < 0.28) return out.copy(dusk).lerp(day, (time - 0.18) / 0.1);
  if (time < 0.68) return out.copy(day);
  if (time < 0.78) return out.copy(day).lerp(dusk, (time - 0.68) / 0.1);
  if (time < 0.9) return out.copy(dusk).lerp(night, (time - 0.78) / 0.12);
  return out.copy(night);
}

// The server decides a game's world seed and the layout of its areas (select_level). ?seed=N is only a request that a server started in
// debug mode honours (tests).
function testSeed() {
  const q = parseInt(new URLSearchParams(location.search).get("seed"), 10);
  return q > 0 ? q : undefined;
}
// wait until the server has started a fresh run (reset + select_level answered); null if it did not answer in time
function waitForNewRun(map, ms = 10000) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const iv = setInterval(() => {
      const v = G.view;
      if (v && v.levelLocked && v.seed > 0 && v.clock === 0 && v.map === map && !v.gameOver) { clearInterval(iv); resolve(v); }
      else if (performance.now() - t0 > ms) { clearInterval(iv); resolve(null); }
    }, 40);
  });
}
// Building the island is a lot of work. It is done in stages and the browser gets a breath between them (stage()), so the page never
// freezes long enough for "Page unresponsive" and the loading spinner keeps turning. The game loop does nothing while G.menuMode is on.
async function buildWorld(mapId, worldSeed, zoneLayout, partAt) { // zoneLayout: where the server put the areas of this game
  const bwT0 = performance.now();
  const stage = (label) => { if (DEBUG) console.log("[build] " + label + " +" + Math.round(performance.now() - bwT0) + "ms"); return new Promise((r) => setTimeout(r, 0)); };
  resetIndoor();
  G.introSeen = false; G.bodyAboard = false; DRV.intro = null; G.escaping = false; G.driving = false; escapeState = null; escapeWatchers.length = 0; rideCleanup(); // (a run that ended in the car must not leave the next one driving)
  { const eb = document.getElementById("escapeBanner"); if (eb) eb.classList.remove("show"); document.body.classList.remove("ending"); camera.fov = 62; camera.updateProjectionMatrix(); }
  G.worldSeed = worldSeed > 0 ? Math.floor(worldSeed) : 0;
  G.map = mapId; seed = G.worldSeed || 1337;
  zombieModelsReady = false; if (mapId === "forest") preloadZombieModels().then(() => { zombieModelsReady = true; }, () => { zombieModelsReady = true; }); else zombieModelsReady = true;
  if (false) preloadZombieModels(); // the sealed cave's zombies (public/js/entities/zombie-models.js): their bodies download in the background while the world is built (warmUp() waits for them)
  MAP_S = B.map.scale = B.map.scales[mapId] || B.map.scales.forest; syncMapScale(); // the desert island is bigger than the forest one
  for (const n of nodes) scene.remove(n.mesh); nodes.length = 0;
  for (const a of artifacts) scene.remove(a.mesh); artifacts.length = 0;
  for (const c of creatures) scene.remove(c); creatures.length = 0;
  for (const d of decor) scene.remove(d); decor.length = 0;
  for (const spot of campSpots) { scene.remove(spot.flag); scene.remove(spot.tent); if (spot.fire) scene.remove(spot.fire); }
  campSpots.length = 0; builtSpotsKey = null;
  for (const gd of guards) scene.remove(gd);
  guards.length = 0;
  clearZombies(); // the sealed cave's zombies (a new game or another map starts without them)
  remote.clear(); // the other player's avatar (the next update from them builds it again)
  resetWarden();
  resetWardenStory();
  resetTorch();
  resetHuts();
  resetZones();
  resetCaves(); G.inCave = null; G.hasFlashlight = false; G.flashOn = false; bigTerrain = null; G.mapOpen = false; if (bigEl) bigEl.style.display = "none"; G.shopOpen = false; if (shopEl) shopEl.style.display = "none"; G.tipsOpen = false; if (tipsEl) tipsEl.style.display = "none"; G.packOpen = false; if (packEl) packEl.style.display = "none"; G.lookout = null; G.climb = null; G.climbPose = null; G.rowPose = null; G.carried = {}; G.dropping = {}; closeSwap(); closeWheel(false);
  scars.length = 0;
  if (island) scene.remove(island);
  if (player) scene.remove(player);
  if (gunPickup) scene.remove(gunPickup.mesh);
  gunPickup = null;
  for (const ab of ammoBoxes) scene.remove(ab.mesh);
  ammoBoxes.length = 0;
  if (boatSpot) { if (boatSpot.bridge) scene.remove(boatSpot.bridge.group); scene.remove(boatSpot.frame); scene.remove(boatSpot.boat); if (boatSpot.beacon) scene.remove(boatSpot.beacon); if (boatSpot.pillar) scene.remove(boatSpot.pillar); }
  boatSpot = null;

  zidIdx = null; zsitesKey = ""; respawnSeq = 0; for (const k in respawnClock) delete respawnClock[k]; for (const k in sealedInfos) delete sealedInfos[k]; // (a new world: the zombie roster of THIS difficulty is worked out again)
  layoutZones(mapId, baseIslandHeight, G.worldSeed, zoneLayout, partAt, cavesFor(mapId, G.difficulty)); // fixed areas + levelled pads + the cliff plateau: before the terrain mesh is built (islandHeight includes them from here on)
  const size = 150 * MAP_S, seg = Math.round(190 * MAP_S * 0.9 * (PHONE ? 0.55 : 1)); // ~1 m vertex spacing (was 0.83 m; finer mesh = smoother slopes; phones draw about half the triangles)
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const posAttr = geo.attributes.position;
  await stage("layout");
  const colArr = new Float32Array(posAttr.count * 3), pathArr = new Float32Array(posAttr.count), CHUNK = 6000; // the ground: ~300 000 points, each needs its height and colour (and how much of a path it is: only the shader reads that)
  for (let i0 = 0; i0 < posAttr.count; i0 += CHUNK) {
    const i1 = Math.min(posAttr.count, i0 + CHUNK);
    for (let i = i0; i < i1; i++) {
      const x = posAttr.getX(i), z = posAttr.getZ(i);
      const h = islandHeight(x, z);
      posAttr.setY(i, h);
      const col = terrainColor(mapId, h, x, z);
      colArr[i * 3] = col.r; colArr[i * 3 + 1] = col.g; colArr[i * 3 + 2] = col.b;
      pathArr[i] = pathFactor(x, z);
    }
    await stage("ground " + i1);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colArr, 3));
  geo.setAttribute("aPath", new THREE.Float32BufferAttribute(pathArr, 1)); // read by the ground shader (terrain.js patchGround) to lay the dirt-path photo
  geo.computeVertexNormals();
  island = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  island.receiveShadow = true;
  scene.add(island);

  const isRuins = mapId === "ruins";
  for (let i = 0; i < B.map.shelterSpots; i++) { // the camp spots where shelters can be built (more on the bigger islands)
    const baseAngle = (i / B.map.shelterSpots) * Math.PI * 2;
    let x = 0, z = 0, h = 0;
    for (let tries = 0; tries < 30; tries++) {
      const a = baseAngle + (rnd() - 0.5) * 0.6;
      const r = (28 + rnd() * 22) * MAP_S;
      x = Math.cos(a) * r; z = Math.sin(a) * r;
      h = islandHeight(x, z);
      if (h > 0.3 && !zoneBlocked(x, z)) break;
    }
    const pos = new THREE.Vector3(x, h, z);
    const flagMesh = createTentFlag(); flagMesh.position.copy(pos); scene.add(shadowify(flagMesh));
    const tentMesh = createTent(isRuins); tentMesh.position.copy(pos); tentMesh.visible = false; scene.add(shadowify(tentMesh));
    const fireLight = new THREE.PointLight(0xffab54, 0, 6.5, 2);
    const lantern = tentMesh.userData.lanternGroup;
    fireLight.position.copy(pos).add(lantern ? lantern.position : new THREE.Vector3(0.15, 1.05, -0.25));
    scene.add(fireLight);
    campSpots.push({ id: i, pos, flag: flagMesh, tent: tentMesh, fire: fireLight });
  }
  { // one more shelter spot in the middle of the lumber camp (the server accepts spot ids up to 39)
    const lc = ZN.active && ZN.spots && ZN.spots.lumber;
    if (lc) {
      let x = lc.x, z = lc.z, h = 0; // a little way outside the camp (its pad is 11 m wide): first free spot on a ring of 15 m, starting inland
      const base = Math.atan2(lc.iz || 0, lc.ix || 1);
      for (const k of [0, 1, -1, 2, -2, 3, -3, 4]) {
        const a = base + k * Math.PI / 4, tx = lc.x + Math.cos(a) * 15, tz = lc.z + Math.sin(a) * 15, th = islandHeight(tx, tz);
        const clash = Object.entries(ZN.spots).some(([name, s]) => name !== "lumber" && Math.hypot(tx - s.x, tz - s.z) < (name === "cliffs" ? 30 : s.pad + 4));
        if (th > 0.3 && !clash) { x = tx; z = tz; h = th; break; }
      }
      if (!h) { x = lc.x - (lc.ix || 0) * 3; z = lc.z - (lc.iz || 0) * 3; h = islandHeight(x, z); } // (no free place around it: the edge of the pad)
      const pos = new THREE.Vector3(x, h, z);
      const flagMesh = createTentFlag(); flagMesh.position.copy(pos); scene.add(shadowify(flagMesh));
      const tentMesh = createTent(isRuins); tentMesh.position.copy(pos); tentMesh.visible = false; scene.add(shadowify(tentMesh));
      const fireLight = new THREE.PointLight(0xffab54, 0, 6.5, 2);
      const lantern = tentMesh.userData.lanternGroup;
      fireLight.position.copy(pos).add(lantern ? lantern.position : new THREE.Vector3(0.15, 1.05, -0.25));
      scene.add(fireLight);
      campSpots.push({ id: B.map.shelterSpots, pos, flag: flagMesh, tent: tentMesh, fire: fireLight });
    }
  }

  await stage("camps");
  { // the difficulty's notes and part layout (the Forest only; a run saved before the modes existed has neither and plays as it always did)
    const made = !!(partAt && partAt._d), cn = made || mapId === "ruins" ? notesFor(mapId, G.difficulty, partAt) : {}, cm = {}; // (the Lost Civilization on Medium has the glowing Hidden-cave note too: it keeps its own part layout, so only the notes come from the difficulty)
    if (made) for (const k in partAt) if (/^cave[1-4]$/.test(k) && partAt[k]) cm[k] = partAt[k];
    G.cfgNotes = cn; setConfigNotes(cn); setCavePartMap(made ? cm : null);
    buildCaves(mapId, cavesFor(mapId, G.difficulty), cn); // the caves of this difficulty, far from the island
  }
  await stage("caves");
  buildZones(mapId); // landmarks: wreck, camp, wreckage, settlement, stone circle, sealed cave entrances
  await stage("areas");
  player = createPlayer(); player.rotation.order = "YXZ"; // (turn round first, then lean: thrown / sitting / carrying tilt the body forwards or back along the way it faces, never sideways or twisted)
  const startH = islandHeight(10, 18);
  { // two players: they do not start inside each other, a few steps apart side by side (the same spot for one player, as always)
    const two = G.seats && G.seats.length > 1 && !G.spectator, side = two ? (Math.max(0, G.seats.indexOf(G.you)) === 0 ? -1.6 : 1.6) : 0;
    player.position.set(10 + side, islandHeight(10 + side, 18), 18);
  }
  scene.add(player);

  const woodFactory = isRuins ? createRubble : createTreeReal;
  const foodFactory = isRuins ? createVineCluster : createBush;
  const waterFactory = isRuins ? createFountain : createWaterMarker;
  const CNT = (n) => Math.round(n * MAP_S * Math.sqrt(MAP_S / (B.map.baseScales[mapId] || MAP_S))); // object counts grow a little faster than the island's width (the bigger islands keep most of their density)
  for (let i = 0; i < CNT(isRuins ? 70 : 90); i++) {
    const before = nodes.length;
    placeNode("wood", 5 * MAP_S, 70 * MAP_S, woodFactory);
    void before; // (every tree and every fallen log can be gathered: no wood that only looks like wood)
  }
  for (let i = 0; i < CNT(isRuins ? 24 : 28); i++) placeNode("food", 4 * MAP_S, 62 * MAP_S, foodFactory);
  for (let i = 0; i < 4; i++) {
    let a = (i / 4) * Math.PI * 2 + 0.4, r = 55 * MAP_S;
    // a pond must never sit under a landmark (the hidden cave used to bury one): slide it round the island until it is clear of every area
    for (let k = 0; k < 60 && zoneBlocked(Math.cos(a) * r, Math.sin(a) * r); k++) a += 0.06;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = Math.max(islandHeight(x, z), 0);
    const mesh = waterFactory(); mesh.position.set(x, h + 0.05, z);
    scene.add(mesh); nodes.push({ mesh, type: "water", pos: new THREE.Vector3(x, h, z) });
  }
  await stage("resources");
  spawnGuards();
  if (isRuins) {
    const decor0 = decor.length;
    for (let i = 0; i < CNT(22); i++) placeDecor(5 * MAP_S, 70 * MAP_S, createPillarReal);
    // the plain pillars are swapped for modular, damaged ones (same spots, same random sequence)
    pillarSpots = decor.splice(decor0).map((m) => { scene.remove(m); return m.position.clone(); });
    for (let i = 0; i < CNT(13); i++) placeDecor(6 * MAP_S, 65 * MAP_S, createStatue);
    for (let i = 0; i < CNT(20); i++) placeDecor(5 * MAP_S, 68 * MAP_S, createWallChunk);
  } else {
  }
  await stage("scenery");
  const sectorOffset = rnd() * Math.PI * 2; // the five parts sit in five different directions, from near the start (battery) to far away (starter)
  for (let i = 0; i < B.parts.length; i++) {
    const pd = B.parts[i], ring = isRuins && pd.ringRuins ? pd.ringRuins : pd.ring, a0 = sectorOffset + (i / B.parts.length) * Math.PI * 2;
    const at = partSpot(pd.name) || cavePartSpot(pd.name); // Battery: abandoned camp, Engine part: wreckage, Wheel: settlement, Fuel component: cliffs, Starter: stone circle (forest)
    if (at) { const mesh = createVehiclePart(i), pg = partGate(pd.name); mesh.position.copy(at); scene.add(mesh); artifacts.push({ mesh, id: "part-" + i, pos: at.clone(), locked: () => partNoteGated(i) || !!(pg && pg()) }); } // locked: a gate (cabin door, keypad) keeps it out of reach until it is opened; Medium / Hard: the part does not even appear until its note is picked up
    else placeArtifact("part-" + i, () => createVehiclePart(i), { a0, a1: a0 + (Math.PI * 2) / B.parts.length * 0.8, r0: ring[0], r1: ring[1] });
  }

  for (let tries = 0; tries < 60; tries++) {
    const a = rnd() * Math.PI * 2, r = (8 + rnd() * 55) * MAP_S;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = islandHeight(x, z);
    if (h < 0.15 || zoneBlocked(x, z)) continue;
    const mesh = createGunPickup();
    mesh.position.set(x, h, z);
    addPickupBeam(mesh, 0xff9f43);
    scene.add(mesh);
    gunPickup = { mesh, pos: new THREE.Vector3(x, h, z) };
    break;
  }
  if (!gunPickup) {
    const fx = 14, fz = 20, fh = islandHeight(fx, fz);
    const mesh = createGunPickup();
    mesh.position.set(fx, fh, fz);
    addPickupBeam(mesh, 0xff9f43);
    scene.add(mesh);
    gunPickup = { mesh, pos: new THREE.Vector3(fx, fh, fz) };
  }

  for (let i = 0; i < CNT(4); i++) {
    for (let tries = 0; tries < 40; tries++) {
      const a = rnd() * Math.PI * 2, r = (6 + rnd() * 56) * MAP_S;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const h = islandHeight(x, z);
      if (h < 0.15 || zoneBlocked(x, z)) continue;
      const mesh = createAmmoBox();
      mesh.position.set(x, h, z);
      addPickupBeam(mesh, 0x7dff6b, true);
      scene.add(mesh);
      ammoBoxes.push({ mesh, pos: new THREE.Vector3(x, h, z), taken: false, id: "ab-" + i }); // (the id tells the server which box it is: a box can be taken once, and it decides the rounds)
      break;
    }
  }

  await stage("pickups");
  buildStoryWorld(mapId); // days 4-6 clues (footprints, branches, fences, carcasses): shown day by day
  let bx = 0, bz = 60 * MAP_S, bFound = false;
  if (ZN.vehicle) { bx = ZN.vehicle.x; bz = ZN.vehicle.z; bFound = true; }
  for (let tries = 0; tries < 60 && !bFound; tries++) {
    const a = rnd() * Math.PI * 2, r = (56 + rnd() * 8) * MAP_S;
    bx = Math.cos(a) * r; bz = Math.sin(a) * r;
    const bh2 = islandHeight(bx, bz);
    if (bh2 > 0.2 && bh2 < 3) { bFound = true; break; }
  }
  const bh = bFound ? islandHeight(bx, bz) : Math.max(islandHeight(bx, bz), 0.3);
  const bPos = new THREE.Vector3(bx, bh, bz);
  const sea = B.vehicle.boatMaps.includes(mapId); // the Lost Civilization has a boat that sails to another land; the forest island keeps the car on the causeway
  const frameFactory = sea ? () => buildEscapeBoat(false) : createCarFrame, vehicleFactory = sea ? () => buildEscapeBoat(true) : createCar;
  const bFrame = frameFactory(); bFrame.position.copy(bPos); scene.add(shadowify(bFrame));
  const bBoat = vehicleFactory(); bBoat.position.copy(bPos); bBoat.visible = false; scene.add(shadowify(bBoat));
  const bBeacon = createBoatBeacon();
  bBeacon.position.set(bPos.x, bPos.y, bPos.z);
  setBeaconShown(bBeacon, false);
  scene.add(bBeacon);
  const bPillar = createExitPillar(); bPillar.position.copy(bPos); scene.add(bPillar);
  boatSpot = { pos: bPos, frame: bFrame, boat: bBoat, beacon: bBeacon, pillar: bPillar };
  boatSpot.bridge = sea ? buildSeaRoute(bPos) : buildCauseway(bPos); // the road out of the island, or the open water and the far island
  await stage("vehicle");
  buildScatter(mapId);
  await stage("rocks and grass");
  const hutClear = placeHuts();
  await stage("huts"); // after the rocks exist (so huts avoid them), before the grass pass (so it keeps off the footprints)
  enhanceTerrain({
    THREE, scene, island, islandHeight, pathFactor, fbm, smooth01, mapId, scatter, sun, hemi, camera, ocean, nodes, pillarSpots, woodCharges: B.wood.chargesPerTree, artifacts, campSpots, gltfLoader, zoneBlocked,
    extraClear: [gunPickup && gunPickup.pos, ...ammoBoxes.map((a) => a.pos), boatSpot && boatSpot.pos, ...hutClear, ...zoneClearPoints()].filter(Boolean)
  });
}

// Glowing beam + floating diamond on weapon pickups, visible from far away. Child of the pickup mesh, so it goes when the pickup does.
const PICKUP_BEAM_GEO = new THREE.CylinderGeometry(0.22, 0.22, 60, 10, 1, true); // tall: flare gun only
const AMMO_BEAM_GEO = new THREE.CylinderGeometry(0.12, 0.12, 4, 8, 1, true);
const PICKUP_GEM_GEO = new THREE.OctahedronGeometry(0.28);
function addPickupBeam(mesh, color, short) {
  const beam = new THREE.Mesh(short ? AMMO_BEAM_GEO : PICKUP_BEAM_GEO, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  beam.position.y = short ? 2 : 30; beam.renderOrder = 2;
  const gem = new THREE.Mesh(PICKUP_GEM_GEO, new THREE.MeshBasicMaterial({ color, fog: false }));
  gem.position.y = 1.7;
  mesh.add(beam, gem);
  mesh.userData.pickupGem = gem; mesh.userData.pickupBeam = beam;
}
function animatePickupBeam(mesh, t) {
  const gem = mesh.userData.pickupGem; if (!gem) return;
  gem.position.y = 1.7 + Math.sin(t * 2.4) * 0.15; gem.rotation.y = t * 2;
  mesh.userData.pickupBeam.material.opacity = 0.26 + Math.sin(t * 3) * 0.08;
}
// A very tall, faint pillar of light on the exit: visible from anywhere on the island, brighter once every part is found.
function createExitPillar() {
  const geo = new THREE.CylinderGeometry(B.exit.pillarRadius, B.exit.pillarRadius * 1.6, B.exit.pillarHeight, 16, 1, true);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: B.exit.pillarOpacityIdle, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide }));
  m.position.y = B.exit.pillarHeight / 2; m.renderOrder = 1; m.frustumCulled = false;
  const g = new THREE.Group(); g.add(m); g.userData.shaft = m;
  return g;
}
function setBeaconShown(beacon, show) {
  const ud = beacon.userData;
  ud.arrow.visible = ud.beam.visible = ud.halo.visible = show;
  if (!show) ud.light.intensity = 0;
}
function createBoatBeacon() {
  const g = new THREE.Group();
  const color = 0xffcf6b;
  const beamMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 40, 12, 1, true), beamMat);
  beam.position.y = 20;
  beam.renderOrder = 2;
  g.add(beam);
  const haloMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false });
  const halo = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 40, 16, 1, true), haloMat);
  halo.position.y = 20;
  halo.renderOrder = 1;
  g.add(halo);
  const arrowMat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.2, roughness: 0.3, metalness: 0.1 });
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.2, 6), arrowMat);
  arrow.rotation.x = Math.PI;
  arrow.position.y = 3.2;
  g.add(arrow);
  const light = new THREE.PointLight(color, 1.2, 8, 2);
  light.position.y = 2.8;
  g.add(light);
  g.userData = { arrow, light, beam, halo, arrowBaseY: 3.2 };
  return g;
}

// A point on land B.map.spawnRing metres from the player (the old fixed 20-38 m ring around the island centre would leave a player at the far edge of the bigger island alone).
function placeCreatureNear(c, at) { // at: { x, z } the player it is placed near (default: this one)
  const R = B.map.spawnRing, px = at ? at.x : player ? player.position.x : 10, pz = at ? at.z : player ? player.position.z : 18;
  let x = px, z = pz + R[0];
  for (let tries = 0; tries < 40; tries++) {
    const a = Math.random() * Math.PI * 2, r = R[0] + Math.random() * (R[1] - R[0]);
    x = px + Math.cos(a) * r; z = pz + Math.sin(a) * r;
    if (islandHeight(x, z) > 0.3) break;
  }
  c.position.set(x, islandHeight(x, z) + 0.02, z);
}
let creatureSeq = 0;
function spawnCreatures(friend) { // friend: the other player when they are outside too (every player outside is hunted by the full number)
  if (creatures.length) return;
  const n = LEVEL_COUNT[G.level] || 3, hunted = [G.inCave ? null : "me", friend ? "friend" : null].filter(Boolean);
  for (const who of hunted) for (let i = 0; i < n; i++) {
    const kind = Math.random() < 0.4 ? "stalker" : "brute";
    const c = createCreature(kind);
    c.userData.hunts = who; c.userData.nid = ++creatureSeq;
    placeCreatureNear(c, who === "friend" ? friend : null);
    scene.add(c); creatures.push(c);
  }
}
function despawnCreatures() {
  for (const c of creatures) scene.remove(c);
  creatures.length = 0;
}
function spawnGuards() {
  for (const gd of guards) scene.remove(gd);
  guards.length = 0;
  for (const n of nodes) {
    if (n.type !== "water") continue;
    const gd = createCreature(); gd.userData.gid = guards.length;
    const a = Math.random() * Math.PI * 2;
    gd.position.set(n.pos.x + Math.cos(a) * 3, islandHeight(n.pos.x, n.pos.z) + 0.02, n.pos.z + Math.sin(a) * 3);
    gd.userData.speed = 2.0 + Math.random() * 0.6;
    gd.userData.home = n.pos.clone();
    scene.add(gd);
    guards.push(gd);
  }
}
function updateGuards(dt) {
  if (pairOn() && !simOwner()) { const nowP = performance.now(); for (const gd of guards) glideMob(gd, dt, nowP, true); return; } // the other computer runs the guards
  const v = G.view;
  const friend0 = pairOn() ? partnerPos() : null, friend = friend0 && friend0.c === "" ? friend0 : null, meOut = !G.inCave;
  if (!meOut && !friend) return;
  const builtIds = (v && v.shelters) || [];
  const builtSpots = campSpots.filter((s) => builtIds.includes(s.id));
  let playerInShelter0 = false;
  for (const spot of builtSpots) if (player.position.distanceTo(spot.pos) < SAFE_RADIUS) { playerInShelter0 = true; break; }
  TG_ME.shelter = playerInShelter0; TG_FRIEND.shelter = !!friend && shelterNear(builtSpots, friend.x, friend.z);
  const now = performance.now();
  for (const gd of guards) {
    const tg = mobTarget(gd.position, meOut, friend), playerInShelter = tg.shelter;
    const toPlayer = new THREE.Vector3(tg.x - gd.position.x, 0, tg.z - gd.position.z);
    const dist = toPlayer.length();
    const distFromHome = gd.position.distanceTo(gd.userData.home);
    if (meOut) nearestThreatDist = Math.min(nearestThreatDist, Math.hypot(player.position.x - gd.position.x, player.position.z - gd.position.z));
    const disengaged = gd.userData.disengageUntil && now < gd.userData.disengageUntil;
    if (disengaged) {
      if (distFromHome > 1) {
        const toHome = new THREE.Vector3().subVectors(gd.userData.home, gd.position); toHome.y = 0;
        if (toHome.lengthSq() > 0) toHome.normalize();
        gd.position.addScaledVector(toHome, gd.userData.speed * 0.6 * dt);
      }
    } else {
      if (gd.userData.disengageUntil) gd.userData.disengageUntil = 0;
      if (gd.userData.windupAt) {
        /* winding up: hold position */
      } else if (dist < 9 && distFromHome < 13) {
        toPlayer.normalize();
        gd.position.addScaledVector(toPlayer, gd.userData.speed * dt);
      } else if (distFromHome > 1) {
        const toHome = new THREE.Vector3().subVectors(gd.userData.home, gd.position); toHome.y = 0;
        if (toHome.lengthSq() > 0) toHome.normalize();
        gd.position.addScaledVector(toHome, gd.userData.speed * 0.7 * dt);
      } else {
        gd.userData.patrolAngle = (gd.userData.patrolAngle || Math.random() * Math.PI * 2) + dt * 0.35;
        const pr = 2.4;
        const tx = gd.userData.home.x + Math.cos(gd.userData.patrolAngle) * pr;
        const tz = gd.userData.home.z + Math.sin(gd.userData.patrolAngle) * pr;
        const toPatrol = new THREE.Vector3(tx - gd.position.x, 0, tz - gd.position.z);
        if (toPatrol.lengthSq() > 0.01) {
          toPatrol.normalize();
          gd.position.addScaledVector(toPatrol, gd.userData.speed * 0.4 * dt);
        }
      }
    }
    let blocked = false;
    for (const spot of builtSpots) {
      const fromSpot = new THREE.Vector3(gd.position.x - spot.pos.x, 0, gd.position.z - spot.pos.z);
      const dSpot = fromSpot.length();
      if (dSpot < SAFE_RADIUS) {
        fromSpot.normalize();
        gd.position.x = spot.pos.x + fromSpot.x * SAFE_RADIUS;
        gd.position.z = spot.pos.z + fromSpot.z * SAFE_RADIUS;
        blocked = true;
      }
    }
    if (blocked && playerInShelter && !disengaged) {
      gd.userData.blockedTimer = (gd.userData.blockedTimer || 0) + dt;
      if (gd.userData.blockedTimer >= 8) {
        gd.userData.disengageUntil = now + 12000 + Math.random() * 8000;
        gd.userData.blockedTimer = 0;
      }
    } else if (!blocked) {
      gd.userData.blockedTimer = 0;
    }
    gd.position.y = islandHeight(gd.position.x, gd.position.z) + 0.02;
    gd.lookAt(tg.x, gd.position.y, tg.z);
    const gmoving = disengaged ? distFromHome > 1 : true; gd.userData.netMoving = gmoving;
    animateCreatureBob(gd, dt, gmoving);
    tickAttack(gd, dist, playerInShelter, now, tg);
  }
}

// Day 7 Hollow Warden (public/js/entities/warden.js). radarExtra holds the Warden only while it is awake; the minimap and threat arrow read it like guards[].
// Getters because player / boatSpot / gunPickup are re-assigned on every world rebuild.
const radarExtra = [];
initTorch({ // buried torch + hidden spade (terrain.js)
  THREE, scene, G, islandHeight, campSpots, ammoBoxes, artifacts, creatures, guards, radarExtra, nodes, decor, scatter, send, zoneCentres, softHide,
  get player() { return player; }, get boatSpot() { return boatSpot; }, get gunPickup() { return gunPickup; },
  pushToast, playTone, playNoiseBurst, dust: (x, y, z, hex, n) => burst(x, y, z, hex, n), lootGate,
});
initZones({ // fixed areas (terrain.js)
  THREE, scene, G, islandHeight, ammoBoxes, decor, pushToast, playTone, addPickupBeam, enterCave, send, startPickupAnim: () => startPickupAnim(), evt: (k, d) => sendEvt(k, d), lootGate, softHide, get sealed() { return sealedHooks; }, get caveAssets() { return caveAssets; }, openCode: (...a) => openCode(...a), trySolve: (...a) => trySolve(...a), lookout: () => toggleLookout(),
  get player() { return player; },
});
initCaves({ // the three caves (caves.js)
  THREE, scene, G, ammoBoxes, pushToast, playTone, playNoiseBurst, send, islandHeight, lootGate, startPickupAnim: () => startPickupAnim(),
  readNote, doorLabel, doorInteract, wardenFree: () => !!(G.view && G.view.wardenStage === "escaped"), // the Warden's stone door (warden.js)
  entrance: (k) => ZN.entrances.find((e) => e.key === k),
  get player() { return player; },
});
initWarden({
  getAudio: () => ({ actx, master: masterGain, noise: actx ? sharedNoise() : null }), // (the Warden's death cry is synthesised in warden.js)
  THREE, scene, G, camera, SAFE_RADIUS, seizePlayer, throwPlayer, endSeize, islandHeight, campSpots, ammoBoxes, artifacts, radar: radarExtra, softHide,
  get player() { return player; }, get boatSpot() { return boatSpot; }, get gunPickup() { return gunPickup; },
  sendDamage, sfxGrowlAt, playTone: (o) => playTone(Object.assign({ destination: creatureBus }, o)), playNoiseBurst: (o) => playNoiseBurst(Object.assign({ destination: creatureBus }, o)), pushToast, isInShelter: isNearAnyShelter, send, burst, nodes, decor,
  threat: (d) => { nearestThreatDist = Math.min(nearestThreatDist, d); },
  floatText, registerKill,
  pair: { on: () => pairOn(), owner: () => simOwner(), friend: () => partnerPos(), online: () => (G.onlineIds || []).length > 1, evt: (k, d) => sendEvt(k, d) }, // two players: who runs the Warden, and the other player
});
initWardenStory({ // the Warden's story before it walks the island: signs, clues, the escape scene (warden.js)
  THREE, scene, G, islandHeight, nodes, decor, send, pushToast, playTone, playNoiseBurst, burst,
  getAudio: () => ({ actx, master: masterGain, creatures: creatureBus, music: musicBus }),
  get player() { return player; },
});

const RAIN_COUNT = 700;
const rainPos = new Float32Array(RAIN_COUNT * 3);
for (let i = 0; i < RAIN_COUNT; i++) {
  rainPos[i * 3] = (Math.random() - 0.5) * 44;
  rainPos[i * 3 + 1] = Math.random() * 20;
  rainPos[i * 3 + 2] = (Math.random() - 0.5) * 44;
}
const rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
const rain = new THREE.Points(rainGeo, new THREE.PointsMaterial({ color: 0xaad4ff, size: 0.13, transparent: true, opacity: 0.65 }));
rain.visible = false;
scene.add(rain);

// The red claw-mark decals used to be stuck to the player group, so they floated in mid-air and swung around the legs whenever the
// body turned. The hit flash, screen shake and vignette already show damage, so the floating marks are switched off.
const SHOW_SCARS = false;
function addScar() {
  if (!player || !SHOW_SCARS) return;
  const scar = createScarMark();
  const h = MODEL_TARGET_HEIGHT;
  scar.position.set((Math.random() - 0.5) * 0.22, h * 0.32 + Math.random() * h * 0.4, 0.13);
  scar.rotation.y = (Math.random() - 0.5) * 1.4;
  player.add(scar);
  scars.push(scar);
  if (scars.length > 6) { const old = scars.shift(); player.remove(old); }
}
let lastStormPulseAt = 0;
const SHELTER_DOOR_OFFSET = new THREE.Vector3(-0.32, 0, 1.32);
const SHELTER_DOOR_DIR = SHELTER_DOOR_OFFSET.clone().normalize();
function isNearShelterEntrance(spot, radius) {
  const dx = (player.position.x - spot.pos.x) - SHELTER_DOOR_OFFSET.x;
  const dz = (player.position.z - spot.pos.z) - SHELTER_DOOR_OFFSET.z;
  const distFromDoor = Math.sqrt(dx * dx + dz * dz);
  const doorRadius = radius <= 2 ? 1.3 : 2.4;
  return distFromDoor < doorRadius;
}
function updateStormFeedback(exposed) {
  if (!exposed) return;
  const now = performance.now();
  if (now - lastStormPulseAt < 1500) return;
  lastStormPulseAt = now;
  triggerHitFeedback();
  sfxHurt();
}
function triggerHitFeedback(amount) {
  G.shakeUntil = performance.now() + 420;
  G.shakeMag = 0.2 + Math.min(1, (amount || 12) / 20) * 0.35;
  const flash = document.getElementById("hitFlash");
  if (flash) {
    flash.style.transition = "none";
    flash.style.opacity = "1";
    requestAnimationFrame(() => { flash.style.transition = "opacity 0.65s ease"; flash.style.opacity = "0"; });
  }
  addScar();
}

const AIM_SHOULDER = 0.75, AIM_RISE = 0.45, AIM_LOOK_UP = 0.5; // metres
const LOOK_ABOVE_HEAD = 0.4; // metres: the camera aims this much higher, so the centre dot sits above the character's head (lower = dot nearer the head, 0 = how it was)
// ── Interior view ─────────────────────────────────────────────────────────────────────────────────────────
// Inside a hut, the research station, the hunter's cabin or the buried library the third-person camera used to hang outside the walls
// (all you saw was the outside of a wall). Now the camera is kept inside the room and raised so the whole room can be seen, the roof is
// hidden, and an EXIT arrow marks the doorway.
function indoorAt(px, pz, py) {
  for (const b of ZN.indoor) {
    const dx = px - b.x, dz = pz - b.z, c = Math.cos(b.yaw), sn = Math.sin(b.yaw), lx = dx * c - dz * sn, lz = dx * sn + dz * c;
    if (Math.abs(lx) < b.hw - 0.05 && lz > -b.hd + 0.05 && lz < b.hd - 0.25 && Math.abs(py - islandHeight(b.x, b.z)) < 3) return b;
  }
  const HZ = B.huts.size;
  for (const h of hutsInfo()) {
    const dx = px - h.x, dz = pz - h.z, c = Math.cos(h.yaw), sn = Math.sin(h.yaw), lx = dx * c - dz * sn, lz = dx * sn + dz * c;
    if (Math.abs(lx) < HZ.w / 2 - 0.15 && lz > -HZ.d / 2 + 0.05 && lz < HZ.d / 2 - 0.3 && Math.abs(py - h.h) < 2.2) {
      const door = { x: h.x + Math.sin(h.yaw) * (HZ.d / 2 + 0.2), z: h.z + Math.cos(h.yaw) * (HZ.d / 2 + 0.2) };
      return { x: h.x, z: h.z, yaw: h.yaw, hw: HZ.w / 2 - 0.2, hd: HZ.d / 2 - 0.2, door, out: { x: Math.sin(h.yaw), z: Math.cos(h.yaw) }, roofs: [], hides: [] };
    }
  }
  return null;
}
const INDOOR = { cur: null, blend: 0, shown: null };
function updateIndoor(dt) { // called once a frame before the camera: who we are inside of, the blend factor, roofs
  const p = player.position, now = (!G.inCave && !G.escaping) ? indoorAt(p.x, p.z, p.y) : null;
  if (now) INDOOR.cur = now;
  INDOOR.blend += ((now ? 1 : 0) - INDOOR.blend) * (1 - Math.exp(-9 * Math.min(dt, 0.1)));
  if (INDOOR.blend < 0.01 && !now) INDOOR.blend = 0;
  const shown = now || (INDOOR.blend > 0.3 ? INDOOR.cur : null); // roofs come back only once the camera has left the room
  if (INDOOR.shown !== shown) {
    if (INDOOR.shown) { for (const o of INDOOR.shown.roofs) o.visible = true; for (const o of INDOOR.shown.hides) o.visible = true; }
    if (shown) { for (const o of shown.roofs) o.visible = false; for (const o of shown.hides) o.visible = false; }
    INDOOR.shown = shown;
  }
  return now;
}
function resetIndoor() {
  if (INDOOR.shown) { for (const o of INDOOR.shown.roofs) o.visible = true; for (const o of INDOOR.shown.hides) o.visible = true; }
  INDOOR.cur = null; INDOOR.blend = 0; INDOOR.shown = null;
  const e = document.getElementById("exitHint"); if (e) e.style.display = "none";
}
const _exitV = new THREE.Vector3();
function updateExitHint(now) {
  const el = document.getElementById("exitHint"); if (!el) return;
  if (!now || INDOOR.blend < 0.5 || !player) { if (el.style.display !== "none") el.style.display = "none"; return; }
  const d = now.door, w = innerWidth, h = innerHeight;
  _exitV.set(d.x, player.position.y + 1.6, d.z).project(camera);
  let sx = (_exitV.x * 0.5 + 0.5) * w, sy = (-_exitV.y * 0.5 + 0.5) * h, arrow = "\u25BC ", tail = "";
  const behind = _exitV.z > 1 || _exitV.z < -1;
  if (behind) { sx = w - sx; sy = h * 0.5; }
  const padX = 70, padY = 90;
  if (behind || sx < padX || sx > w - padX || sy < padY || sy > h - padY) { // off screen: stick to the edge it lies beyond
    const left = sx < w * 0.5;
    sx = Math.min(w - padX, Math.max(padX, sx)); sy = Math.min(h - padY, Math.max(padY, sy));
    arrow = ""; tail = ""; el.textContent = (left ? "\u25C0 " : "") + "EXIT" + (left ? "" : " \u25B6"); el.style.left = sx + "px"; el.style.top = sy + "px"; el.style.transform = "translate(-50%, -50%)"; el.style.display = "block"; return;
  }
  el.textContent = arrow + "EXIT" + tail; el.style.left = sx + "px"; el.style.top = (sy - 18) + "px"; el.style.transform = "translate(-50%, -50%)"; el.style.display = "block";
}
function updateCamera() {
  const targetFov = G.sprintingNow ? 70 : 62;
  const nowF = performance.now(), dtF = Math.min(0.1, (nowF - (G.fovT || nowF)) / 1000); G.fovT = nowF;
  if (Math.abs(camera.fov - targetFov) > 0.02) { camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-5 * dtF)); camera.updateProjectionMatrix(); }
  const spec = spectateFocus(dtF), P = spec ? spec.pos : player.position; // (a fallen player's camera looks at the friend / the body instead of the avatar, which must not move: the server checks it)
  const distance = spec ? spec.dist : 3.5, height = 0.75;
  let camX = P.x - Math.sin(G.yaw) * Math.cos(G.pitch) * distance;
  let camZ = P.z - Math.cos(G.yaw) * Math.cos(G.pitch) * distance;
  let camY = P.y - (G.jumpY || 0) * 0.6 + height + Math.sin(G.pitch) * distance * 0.6 + 1.2;
  { // indoors: keep the camera inside the walls, a little higher, looking down into the room
    const inNow = updateIndoor(dtF), b = INDOOR.cur;
    if (b && INDOOR.blend > 0.001) {
      const c = Math.cos(b.yaw), sn = Math.sin(b.yaw), dx = camX - b.x, dz = camZ - b.z, lx = dx * c - dz * sn, lz = dx * sn + dz * c, m = 0.45;
      const cx = Math.max(-b.hw + m, Math.min(b.hw - m, lx)), cz = Math.max(-b.hd + m, Math.min(b.hd - m, lz));
      const wx = b.x + cx * c + cz * sn, wz = b.z - cx * sn + cz * c, wy = Math.max(camY, P.y + 2.7);
      camX += (wx - camX) * INDOOR.blend; camZ += (wz - camZ) * INDOOR.blend; camY += (wy - camY) * INDOOR.blend;
    }
    updateExitHint(inNow);
  }
  if (G.inCave) { const pc = caveCameraPull(P.x, P.z, camX, camZ); camX = pc[0]; camZ = pc[1]; camY = Math.min(camY, caveHeight() - 0.3); } // tunnels are tight: pull the camera in, keep it under the ceiling
  const now = performance.now();
  if (G.shakeUntil && now < G.shakeUntil) {
    const remain = (G.shakeUntil - now) / 420;
    const mag = (G.shakeMag || 0.3) * remain;
    camX += (Math.random() - 0.5) * mag;
    camY += (Math.random() - 0.5) * mag;
    camZ += (Math.random() - 0.5) * mag;
  }
  // Aim view: with the flare gun equipped the camera slides over the right shoulder and rises a little, so the character is no
  // longer under the crosshair and the view past it stays clear for shooting. Eased in/out.
  const aimTarget = activeWeapon(G.view) === "gun" || activeWeapon(G.view) === "shotgun" ? 1 : 0;
  G.aimBlend = (G.aimBlend || 0) + (aimTarget - (G.aimBlend || 0)) * (1 - Math.exp(-6 * dtF));
  const ab = G.aimBlend, offX = -Math.cos(G.yaw) * AIM_SHOULDER * ab, offZ = Math.sin(G.yaw) * AIM_SHOULDER * ab;
  camera.position.set(camX + offX, camY + AIM_RISE * ab, camZ + offZ);
  camera.lookAt(P.x + offX, P.y - (G.jumpY || 0) * 0.6 + 1.3 + LOOK_ABOVE_HEAD + AIM_LOOK_UP * ab, P.z + offZ);
  player.rotation.y = G.yaw + (G.relYaw || 0);
  if (DEBUG && G.dbgCam) G.dbgCam(camera, player); // ?debug=1 only: test camera
}

let sitSeat = null;
function createSitSeat() {
  const log = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.75, 9), new THREE.MeshStandardMaterial({ color: 0x5a3d24, roughness: 0.88 }));
  log.rotation.z = Math.PI / 2;
  log.position.y = 0.2;
  return shadowify(log);
}
const JUMP_SPEED = 6.2, JUMP_GRAVITY = 18, LAND_SECS = 0.26, AIR_SECS = 2 * 6.2 / 18, WIND_SECS = 0.11;
const WALK_SPEED = 4.0, SPRINT_SPEED = 7.5, MOVE_ACCEL = 12, MOVE_DECEL = 16, TURN_RATE = 12;
// The body turns toward where it is actually travelling (relative to the camera yaw) at TURN_RATE, instead of always facing the camera.
// While idle, or just after an attack, it eases back to facing the camera so aiming and the held weapon stay lined up.
function updateFacing(dt, vel) {
  const spd = Math.hypot(vel.x, vel.z), now = performance.now();
  const attacking = now < (gear.swingAt + 490) || now < (gear.kickAt + 350);
  let target = 0;
  if (spd > 0.6 && !attacking) target = wrapPi(Math.atan2(vel.x, vel.z) - G.yaw);
  const cur = G.relYaw || 0, diff = wrapPi(target - cur);
  G.relYaw = wrapPi(cur + diff * (1 - Math.exp(-TURN_RATE * dt)));
}
// The Warden's grip (warden.js): seized, the player hangs in its hand and is carried; thrown, the player flies on a ballistic arc and lands (onLand: the damage). Nothing can be done meanwhile.
function seizePlayer(handFn) {
  G.seized = { held: true, hand: handFn, from: player.position.clone(), vx: 0, vy: 0, vz: 0, g: 16, onLand: null, t: 0 };
  if (G.vel) G.vel.x = G.vel.z = 0; G.jumpWind = 0; G.jumpReq = false; G.dodgeUntil = 0; G.dodgeDir = null; G.sprint = false; G.lungeUntil = 0; G.jumpAir = 0.25;
}
function throwPlayer(vx, vy, vz, gravity, onLand) { // (also used on its own for a knock-back)
  const z = G.seized || (G.seized = { held: false, hand: null, t: 0 });
  z.held = false; z.vx = vx; z.vy = vy; z.vz = vz; z.g = gravity || 16; z.onLand = onLand || null; z.t = 0;
  if (G.vel) G.vel.x = G.vel.z = 0; G.jumpWind = 0; G.jumpReq = false; G.dodgeUntil = 0; G.dodgeDir = null; G.jumpAir = 0.25;
}
function endSeize() { const z = G.seized; if (z && z.held) throwPlayer(0, 0, 0, 16, null); else G.seized = null; } // let go in the air: it simply falls
const SEIZE_POSE = 0.4; // how high the airborne pose (arms thrown up, knees drawn up) is held while seized
function stepSeized(dt) {
  const z = G.seized, px = player.position.x, pz = player.position.z;
  if (G.view && G.view.gameOver) { G.seized = null; G.jumpY = 0; G.jumpVy = 0; return { sprinting: false, resting: true, sitting: false }; }
  z.t += dt; if (G.vel) G.vel.x = G.vel.z = 0; G.jumpWind = 0; G.landT = 0; G.jumpY = SEIZE_POSE; G.jumpVy = 0; G.jumpAir = 0.25; // (the airborne pose of the jump animation: it is how a person dangles and flies)
  let landed = false;
  if (z.held) { const hp = z.hand(), k = Math.min(1, z.t / 0.25), e = k * k * (3 - 2 * k); player.position.set(z.from.x + (hp.x - z.from.x) * e, z.from.y + (hp.y - z.from.y) * e, z.from.z + (hp.z - z.from.z) * e); player.rotation.x = THREE.MathUtils.lerp(player.rotation.x, 0.3, Math.min(1, dt * 8)); } // (it is pulled into the hand, not snapped)
  else {
    z.vy -= z.g * dt; player.position.x += z.vx * dt; player.position.z += z.vz * dt; player.position.y += z.vy * dt;
    if (!G.inCave) { cliffClamp(player.position, px, pz); hutCollide(player.position, 0.35); zoneCollide(player.position, px, pz); }
    const ground = islandHeight(player.position.x, player.position.z);
    if (ground < -0.4) { player.position.x = px; player.position.z = pz; z.vx = z.vz = 0; } // never into the sea
    player.rotation.x = THREE.MathUtils.lerp(player.rotation.x, -0.95, Math.min(1, dt * 7)); // thrown on its back
    if (player.position.y <= Math.max(ground, -0.3)) { player.position.y = Math.max(ground, -0.3); landed = true; }
  }
  const curTpl = characterTemplates[attachedCharacterKey];
  if (playerMixer && curTpl && curTpl.acts) { setLocomotion(curTpl, "idle", 0); playerMixer.update(dt); updateLocomotionFx(curTpl, dt); applyJumpPose(curTpl, dt); }
  if (landed) {
    const cb = z.onLand, vy = -z.vy; G.seized = null; G.jumpY = 0; G.jumpVy = 0; G.landT = LAND_SECS;
    footsteps.land(Math.min(1.4, Math.abs(vy) / 8), player.position.x, player.position.z);
    burst(player.position.x, player.position.y, player.position.z, 0x9a8c6a, 14); G.shakeW = false; G.shakeMag = 0.4; G.shakeUntil = performance.now() + 420;
    if (cb) cb();
  }
  return { sprinting: false, resting: false, sitting: false };
}
function stepTrapped(dt) { // caught in a spike trap: no walking, running, jumping or rolling; freeing yourself (hold E) is warden.js's updateTrapped
  if (G.vel) G.vel.x = G.vel.z = 0; G.jumpReq = false; G.jumpWind = 0; G.sprint = false; G.dodgeUntil = 0; G.dodgeDir = null; G.lungeUntil = 0;
  const tpl = characterTemplates[attachedCharacterKey];
  if (playerMixer && tpl && tpl.acts) { setLocomotion(tpl, "idle", 0); playerMixer.update(dt); updateLocomotionFx(tpl, dt); }
  return { sprinting: false, resting: false, sitting: false };
}
function updateMovement(dt) {
  if (G.wheelOpen) { G.sprint = false; joystickVec.x = joystickVec.y = 0; } // the action wheel is open: no walking (keys were cleared when it opened)
  if (G.keys["r"]) G.yaw -= B.camera.keyTurnRate * dt;
  if (G.view && G.view.dead) return stepFallen(dt); // co-op: I have fallen (my teammate may carry me): no controls
  if (G.climb) return stepClimb(dt); // climbing the watchtower ladder (up or down)
  if (G.seized) return stepSeized(dt); // in the Warden's hand, or thrown by it
  if (G.trapped) return stepTrapped(dt); // a foot in the Warden's spike trap
  if (performance.now() < (G.carryLockUntil || 0)) return stepCarryLift(dt); // lifting my fallen teammate onto my shoulder
  if (G.lookout) { // standing on top of the watchtower: frozen, looking around; E climbs down
    player.position.set(G.lookout.x, G.lookout.y, G.lookout.z); if (G.vel) G.vel.x = G.vel.z = 0; updateFacing(dt, { x: 0, z: 0 });
    return { sprinting: false, resting: true, sitting: false };
  }
  if (G.sitting) {
    if (G.vel) G.vel.x = G.vel.z = 0;
    updateFacing(dt, { x: 0, z: 0 });
    player.scale.y = THREE.MathUtils.lerp(player.scale.y, 0.82, 0.18);
    player.rotation.x = THREE.MathUtils.lerp(player.rotation.x, 0.26, 0.18);
    if (!sitSeat) {
      sitSeat = createSitSeat();
      sitSeat.position.copy(player.position);
      sitSeat.rotation.y = G.yaw;
      scene.add(sitSeat);
    }
    const sitTpl = characterTemplates[attachedCharacterKey];
    if (sitTpl && sitTpl.acts) { setLocomotion(sitTpl, "idle", 0); playerMixer.update(dt); updateLocomotionFx(sitTpl, dt); }
    return { sprinting: false, resting: false, sitting: true };
  }
  if (sitSeat) { scene.remove(sitSeat); sitSeat = null; }
  player.rotation.x = THREE.MathUtils.lerp(player.rotation.x, G.carry && G.carry.carrier === G.you ? 0.1 : 0, 0.18); // (a little forward under the weight of a carried teammate)
  player.scale.y = THREE.MathUtils.lerp(player.scale.y, 1, 0.25);
  const forward = new THREE.Vector3(Math.sin(G.yaw), 0, Math.cos(G.yaw));
  const right = new THREE.Vector3(-forward.z, 0, forward.x);
  const move = new THREE.Vector3();
  if (G.keys["w"] || G.keys["arrowup"]) move.add(forward);
  if (G.keys["s"] || G.keys["arrowdown"]) move.sub(forward);
  if (G.keys["d"] || G.keys["arrowright"]) move.add(right);
  if (G.keys["a"] || G.keys["arrowleft"]) move.sub(right);
  if (isTouch) {
    move.addScaledVector(forward, -joystickVec.y);
    move.addScaledVector(right, joystickVec.x);
  }
  const moving = move.lengthSq() > 0.04;
  if (moving) move.normalize();
  const stamina = G.view ? G.view.stamina : 100;
  const hunger = G.view ? G.view.hunger : 100;
  const thirst = G.view ? G.view.thirst : 100;
  const weak = Math.min(hunger, thirst);
  const weaknessMult = weak < 15 ? 0.45 : weak < 35 ? 0.72 : 1;
  const canSprint = G.sprint && stamina > 1 && moving && weak > 10;
  G.inMud = !G.inCave && inSwamp(player.position.x, player.position.z); // the swamp: slower, and it tires you (the server drains the stamina)
  const speed = (canSprint ? SPRINT_SPEED : WALK_SPEED) * weaknessMult * (G.inMud ? B.zones.text.swamp.slow : 1);
  // accelerate / decelerate toward the wanted velocity instead of snapping to it
  const vel = G.vel || (G.vel = { x: 0, z: 0 });
  const wantX = moving ? move.x * speed : 0, wantZ = moving ? move.z * speed : 0;
  const dvx = wantX - vel.x, dvz = wantZ - vel.z, dv = Math.hypot(dvx, dvz);
  if (dv > 1e-6) {
    const braking = Math.hypot(wantX, wantZ) < Math.hypot(vel.x, vel.z);
    const step = Math.min(dv, (braking ? MOVE_DECEL : MOVE_ACCEL) * dt);
    vel.x += (dvx / dv) * step; vel.z += (dvz / dv) * step;
  }
  if (performance.now() < (G.dodgeUntil || 0) && G.dodgeDir) {
    const nx = player.position.x + G.dodgeDir.x * DODGE_SPEED * dt, nz = player.position.z + G.dodgeDir.z * DODGE_SPEED * dt;
    if (islandHeight(nx, nz) > -0.4) { vel.x = G.dodgeDir.x * DODGE_SPEED; vel.z = G.dodgeDir.z * DODGE_SPEED; }
    else { vel.x = vel.z = 0; G.dodgeUntil = 0; }
  } else if (G.dodgeDir) { // dash over: drop back to normal speed so it doesn't slide on
    G.dodgeDir = null;
    const sp = Math.hypot(vel.x, vel.z);
    if (sp > speed * 0.5) { vel.x *= speed * 0.5 / sp; vel.z *= speed * 0.5 / sp; }
  }
  const prevX = player.position.x, prevZ = player.position.z;
  player.position.x += vel.x * dt; player.position.z += vel.z * dt;
  if (cliffClamp(player.position, prevX, prevZ)) { vel.x = (player.position.x - prevX) / Math.max(dt, 1e-3); vel.z = (player.position.z - prevZ) / Math.max(dt, 1e-3); } // cliff face: only the ramp is walkable
  if (G.inCave && caveClamp(player.position, prevX, prevZ)) { vel.x = vel.z = 0; } // cave walls
  hutCollide(player.position, 0.35); // hut walls (the doorway is open)
  if (!G.inCave && zoneCollide(player.position, prevX, prevZ)) { vel.x *= 0.2; vel.z *= 0.2; } // cabin / station / library walls and locked doors
  if (performance.now() < (G.lungeUntil || 0)) {
    const lx = player.position.x + forward.x * 6 * dt, lz = player.position.z + forward.z * 6 * dt;
    if (islandHeight(lx, lz) > -0.4) { player.position.x = lx; player.position.z = lz; }
  }
  shoreLimit(player.position, vel, islandHeight, dt); // soft push-back at the waterline
  if (G.inCave) caveClamp(player.position, prevX, prevZ);
  const h = islandHeight(player.position.x, player.position.z);
  if (h < -1.1) player.position.multiplyScalar(0.985);
  // jump: simple ballistic arc on top of the ground height (about 1 m high, 0.7 s in the air)
  {
    const ground = islandHeight(player.position.x, player.position.z);
    const dead = G.view && G.view.gameOver;
    // A. wind-up: a short crouch before take-off (the jump itself, height and air time, is unchanged)
    // (a jump pressed a moment too early, still in the air or in the take-off crouch, is kept for 0.2 s and happens as soon as it can: running and jumping one after another never loses a press)
    if (G.jumpReq && !(G.jumpY > 0) && !(G.jumpWind > 0) && !dead && ground > -0.6) { G.jumpWind = WIND_SECS; G.landT = 0; G.jumpReq = false; }
    else if (G.jumpReq && (dead || performance.now() - (G.jumpReqAt || 0) > 200)) G.jumpReq = false;
    if (G.jumpWind > 0) {
      G.jumpWind -= dt;
      if (G.jumpWind <= 0) { G.jumpWind = 0; G.jumpVy = JUMP_SPEED; G.jumpY = 0.001; G.jumpAir = 0; footsteps.jump(player.position.x, player.position.z); } // B. take-off
    }
    if (G.jumpY > 0) {
      G.jumpVy -= JUMP_GRAVITY * dt; G.jumpY += G.jumpVy * dt; G.jumpAir += dt;
      if (G.jumpY <= 0) { const vy = -G.jumpVy; G.jumpY = 0; G.jumpVy = 0; G.landT = LAND_SECS; if (vy > 1.5) footsteps.land(vy / JUMP_SPEED, player.position.x, player.position.z); } // landing: step + thud (heavier the harder you land)
    }
    player.position.y = ground + (G.jumpY || 0);
  }
  const speedFrac = moving ? (canSprint ? 1.6 : 1) : 0;
  if (player.userData.legL) {
    const t = performance.now() / 1000;
    const swing = Math.sin(t * 8 * Math.max(speedFrac, 0.001)) * 0.5 * speedFrac;
    player.userData.legL.rotation.x = swing; player.userData.legR.rotation.x = -swing;
    player.userData.armL.rotation.x = -swing; player.userData.armR.rotation.x = swing;
  }
  updateFacing(dt, vel);
  const curTpl = characterTemplates[attachedCharacterKey];
  if (playerMixer && curTpl && curTpl.acts) {
    const spd = Math.hypot(vel.x, vel.z);
    const want = (G.jumpY > 0 || G.jumpWind > 0) ? "idle" : canSprint && spd > 4.2 ? "run" : (moving || spd > 0.9) ? "walk" : "idle"; // in the air the legs hold the jump pose instead of the walk cycle
    setLocomotion(curTpl, want, spd);
    playerMixer.update(dt);
    updateLocomotionFx(curTpl, dt);
    applyJumpPose(curTpl, dt);
  } else if (playerMixer) {
    playerMixer.update(dt);
  }
  footsteps.update(dt);
  if (moving && !(G.jumpY > 0) && !(G.jumpWind > 0)) { // only while walking / running on the ground
    G.stepTimer = (G.stepTimer || 0) + dt;
    const nominal = canSprint ? 0.26 : 0.42, AS = B.audio.step;
    let hit = 0, known = false;
    if (playerMixer && curTpl && curTpl.acts) { const c = footContacts(curTpl, player.position.y, dt); if (c !== null) { known = true; hit = c; } }
    if (hit && G.stepTimer >= AS.minGap) { G.stepTimer = 0; footsteps.step(player.position.x, player.position.z, vel.x, vel.z, canSprint, hit); } // the foot just came down in the animation
    else if (G.stepTimer > nominal * (known ? AS.fallbackMult : 1)) { G.stepTimer = 0; footsteps.step(player.position.x, player.position.z, vel.x, vel.z, canSprint); } // no animation data: timer
  } else {
    G.stepTimer = 0; footReset(curTpl);
  }
  return { sprinting: canSprint, resting: !moving && !G.sprint, sitting: false };
}

function updateInteraction() {
  let nearest = null, nd = Infinity;
  for (const n of nodes) {
    const dx = n.pos.x - player.position.x, dz = n.pos.z - player.position.z;
    const d = dx * dx + dz * dz;
    if (d < nd) { nd = d; nearest = n; }
  }
  G.nearNode = nearest && nd < 2.8 * 2.8 ? nearest : null;

  let nearestSpot = null, nsd = Infinity;
  const builtIds = (G.view && G.view.shelters) || [];
  for (const spot of campSpots) {
    if (builtIds.includes(spot.id)) continue;
    const d = player.position.distanceTo(spot.pos);
    if (d < nsd) { nsd = d; nearestSpot = spot; }
  }
  G.nearCampSpot = nearestSpot && nsd < 3 ? nearestSpot : null;

  if (gunPickup && !(G.view && G.view.hasGun)) {
    const gdx = gunPickup.pos.x - player.position.x, gdz = gunPickup.pos.z - player.position.z;
    G.nearGun = (gdx * gdx + gdz * gdz) < 2.2 * 2.2 ? gunPickup : null;
  } else {
    G.nearGun = null;
  }

  G.nearAmmo = null;
  {
    let bestD = 2.0 * 2.0; // the NEAREST pickup within reach (it used to be the first one in the list, which made two close pickups, like a note beside a toolbox, hard to choose)
    for (const ab of ammoBoxes) {
      if (ab.taken) continue;
      const adx = ab.pos.x - player.position.x, adz = ab.pos.z - player.position.z, d2 = adx * adx + adz * adz;
      if (d2 < bestD) { bestD = d2; G.nearAmmo = ab; }
    }
  }

  const foundIds = (G.view && G.view.foundArtifactIds) || [];
  let nearestArt = null, nad = Infinity;
  for (const a of artifacts) {
    if (foundIds.includes(a.id)) { softHide(a.mesh); continue; }
    if (a.locked && a.locked()) { a.mesh.visible = false; a.hiddenByLock = true; continue; } // behind a locked door / keypad
    if (a.hiddenByLock) { a.mesh.visible = true; a.hiddenByLock = false; }
    const dx = a.pos.x - player.position.x, dz = a.pos.z - player.position.z;
    const d = dx * dx + dz * dz;
    if (d < nad) { nad = d; nearestArt = a; }
  }
  G.nearArtifact = nearestArt && nad < 1.7 * 1.7 ? nearestArt : null;

  G.nearBoat = null; G.nearBoatSpot = null;
  if (boatSpot) {
    const bd = player.position.distanceTo(boatSpot.pos);
    if (G.view && G.view.boatBuilt) { if (bd < (friendInCar() ? 9 : 5)) G.nearBoat = boatSpot; } // (the friend is already at the wheel: the passenger seat can be reached from a little further)
    else if (bd < 5.5) G.nearBoatSpot = boatSpot;
  }

  G.nearCorpse = null; // co-op: the fallen teammate close enough to pick up (the server allows a little more than this)
  if (pairOn() && !(G.view && G.view.dead) && !G.carry && G.corpses && player && !G.deadSeatedId) {
    for (const id in G.corpses) { const c = G.corpses[id]; if (id !== G.you && (c.c || "") === (G.inCave || "") && Math.hypot(c.x - player.position.x, c.z - player.position.z) < 3.2) { G.nearCorpse = id; break; } }
  }
  const promptEl = document.getElementById("prompt");
  if (G.view && G.view.gameOver) { promptEl.style.display = "none"; return; }
  if (G.view && G.view.dead) { promptEl.style.display = "none"; return; }
  if (G.nearCorpse && !G.climb && !G.lookout) { promptEl.textContent = isTouch ? "Tap E (or the body button) to Carry Teammate" : "Press E or X to Carry Teammate"; promptEl.style.display = "block"; return; }
  if (G.climb) { promptEl.style.display = "none"; return; }
  if (G.lookout) { promptEl.textContent = isTouch ? "Tap E to climb down" : B.zones.text.lookoutDown; promptEl.style.display = "block"; return; } // on top of the watchtower: the pickup list is out of reach
  if (G.nearArtifact) {
    const found = G.view ? G.view.artifactsFound : 0, total = G.view ? G.view.artifactsTotal : B.parts.length;
    promptEl.textContent = "[E] Take the " + partName(G.nearArtifact.id) + " (" + found + "/" + total + ")";
    promptEl.style.display = "block";
  } else if (G.nearGun) {
    promptEl.textContent = "[E] Pick Up Flare Gun";
    promptEl.style.display = "block";
  } else if (G.nearAmmo) {
    promptEl.textContent = G.nearAmmo.label ? (typeof G.nearAmmo.label === "function" ? G.nearAmmo.label() : G.nearAmmo.label) : G.nearAmmo.isWardenCache ? "[E] Open Warden's Cache (+" + G.nearAmmo.amount + ")" : "[E] Pick Up Ammo (+5)";
    promptEl.style.display = "block";
  } else if (G.nearBoat) {
    promptEl.textContent = isBoatMap() && !pairOn() ? (isTouch ? B.vehicle.boatText.pressTouch : B.vehicle.boatText.press) : pairOn() ? (friendInCar() && isBoatMap() ? (isTouch ? "Tap E to sit in the boat" : "[E] Sit in the boat") : isBoatMap() ? (isTouch ? "Tap E to row the boat out" : "[E] Row the boat out") : friendInCar() ? (isTouch ? "Tap E to sit in the passenger seat" : "[E] Sit in the passenger seat") : (isTouch ? "Tap E to drive the car" : "[E] Drive the car")) : isTouch ? "Tap E to get in and drive out" : "[E] Get in and drive out";
    promptEl.style.display = "block";
  } else if (G.nearNode) {
    const label = { wood: "Gather Wood", food: "Gather Food", water: "Collect Water" }[G.nearNode.type];
    const nd = G.nearNode;
    promptEl.textContent = "[E] " + label + (nd.type === "wood" ? " (" + nd.charges + " left) \u00b7 wood " + ((G.view && G.view.wood) || 0) + "/" + SHELTER_WOOD : "") + (G.view && roomFor(G.view, nd.type) <= 0 ? " \u00b7 pack full" : "");
    promptEl.style.display = "block";
  } else if (G.nearCampSpot && G.view) {
    promptEl.textContent = "[B] Build Shelter Here (wood " + pooledWood(G.view) + "/" + SHELTER_WOOD + (pooledWood(G.view) > (G.view.wood || 0) ? ", with your friend's" : "") + ")";
    promptEl.style.display = "block";
  } else if (G.nearBoatSpot && G.view) {
    const found = G.view.artifactsFound, total = G.view.artifactsTotal;
    const ready = found >= total && G.view.hasFuel;
    const key = isTouch ? "Tap E" : "[E]";
    const veh = isBoatMap() ? "boat" : "car", fuelWord = isBoatMap() ? "pitch" : "fuel";
    const needBody = pairOn() && !G.view.dead && G.partner && G.partner.dead && !G.bodyAboard && !bodyAtVehicle(); // the friend has fallen and their body is not here yet
    promptEl.textContent = needBody ? (ready || G.view.boatBuilt ? "Go and carry your friend: you cannot escape without him or her." : "The " + veh + " needs: parts " + found + "/" + total + ", " + fuelWord + " " + (G.view.hasFuel ? 1 : 0) + "/1. Remember: you cannot escape without your friend's body.") : ready ? key + " Build the " + veh + " \u2014 everything is here!" : "The " + veh + " needs: parts " + found + "/" + total + ", " + fuelWord + " " + (G.view.hasFuel ? 1 : 0) + "/1";
    promptEl.style.display = "block";
  } else if (G.carry && G.carry.carrier === G.you) {
    promptEl.textContent = isTouch ? "Tap E to Put Teammate Down" : "Press E to Put Teammate Down"; promptEl.style.display = "block";
  } else {
    promptEl.style.display = "none";
  }
}

let lastDamageSent = 0;
function sendDamage(kind, from, fixedAmount) {
  if (G.view && G.view.dead) return; // a fallen player is not hurt any more (and the server ignores it)
  const now = performance.now();
  if (G.climb) cancelClimb(); // hit while climbing: you drop off the ladder
  else if (G.lookout) startClimb(false); // hit while standing on the watchtower: you climb back down
  if (now < (G.dodgeSafeUntil || 0)) { floatText("Dodged!", "#9be7ff"); return; }
  if (now - lastDamageSent < 2000) return;
  lastDamageSent = now;
  if (from) { G.hitX = from.x; G.hitZ = from.z; G.hitUntil = now + 1400; }
  const range = kind === "stalker" ? [6, 12] : [10, 20];
  G.lastHitKind = kind; G.lastHitAtMs = now; // who landed the latest bite (the end screen explains a Warden death)
  let amount = fixedAmount !== undefined ? fixedAmount : range[0] + Math.random() * (range[1] - range[0]); // the Warden passes its own bounded amount
  if (G.level === 1 && fixedAmount === undefined) amount *= B.calmShoresDamageMult; // Calm Shores: gentler bites
  send({ type: "action", action: { type: "take_damage", amount, kind: typeof kind === "string" ? kind.slice(0, 16) : "" } }); // (the server bounds the bite by who bit)
  triggerHitFeedback(amount);
  sfxHurt();
}
function sfxCraft() {
  playNoiseBurst({ duration: 0.05, filterType: "bandpass", freq: 1400, q: 4, gain: 0.3 });
  setTimeout(() => playNoiseBurst({ duration: 0.05, filterType: "bandpass", freq: 1100, q: 4, gain: 0.28 }), 90);
  setTimeout(() => playTone({ freq: 500, type: "triangle", duration: 0.2, gain: 0.25, slideTo: 750 }), 180);
}
function sfxGunFire() {
  playNoiseBurst({ duration: 0.045, filterType: "highpass", freq: 3600, q: 0.3, gain: 0.55 });
  playNoiseBurst({ duration: 0.09, filterType: "bandpass", freq: 900, q: 0.8, gain: 0.5 });
  playTone({ freq: 130, type: "sine", duration: 0.12, gain: 0.35, slideTo: 42 });
  playNoiseBurst({ duration: 0.22, filterType: "lowpass", freq: 450, q: 0.4, gain: 0.12 });
}
function sfxEmptyGun() { // dry "click-click"
  playNoiseBurst({ duration: 0.04, filterType: "highpass", freq: 2200, q: 2, gain: 0.45 });
  playTone({ freq: 900, type: "square", duration: 0.04, gain: 0.18, slideTo: 600 });
  setTimeout(() => { playNoiseBurst({ duration: 0.04, filterType: "highpass", freq: 2200, q: 2, gain: 0.45 }); playTone({ freq: 700, type: "square", duration: 0.05, gain: 0.18, slideTo: 450 }); }, 110);
}
function sfxMiss() { playTone({ freq: 520, type: "triangle", duration: 0.16, gain: 0.2, slideTo: 260 }); }
function sfxHit() { playTone({ freq: 880, type: "square", duration: 0.07, gain: 0.2, slideTo: 1320 }); }
function sfxFleshHit() { if (creatureHush()) return; playNoiseBurst({ duration: 0.12, filterType: "lowpass", freq: 900, q: 0.7, gain: 0.4 }); playTone({ freq: 140, type: "sine", duration: 0.14, gain: 0.3, slideTo: 70 }); }
function sfxMelee() {
  playNoiseBurst({ duration: 0.1, filterType: "highpass", freq: 1200, q: 0.6, gain: 0.35 });
  playTone({ freq: 300, type: "sawtooth", duration: 0.12, gain: 0.2, slideTo: 150 });
}
// ── The sealed cave's zombies (BALANCE.sealedCave) ─────────────────────────────────────────────────────────────────
// Eight zombies live behind the boulders of the sealed cave (terrain.js). When the last boulder falls they come out of the cave mouth one after another (the roster in
// balance.js says when, what kind, and whether they go for you, linger at the mouth or wander off into the forest). They walk on the same ground rules as the player
// (cliffs, huts, zone walls, the waterline, shelters), die to the same weapons (the flare gun, the spear, the Warden's Bane) and bite with the same sendDamage() as every creature.
// The server remembers that the cave was opened (sealedOpen), that the escape already happened (zombieEvent) and which zombies died (zombiesDead): after a refresh the survivors
// are put back around the cave mouth (their exact spots are not saved) and the event never plays twice. A zombie that has left the cave stays where it is, day and night.
// ── Two players and the zombies ──────────────────────────────────────────────────────────────────────────────────
// One player's computer RUNS the zombies (the sim owner: the same rule as the server's day clock, the first seated player who is connected). It lets them out, moves them, bites whoever
// is nearest (a bite on the friend is sent to the friend's computer) and ten times a second tells the other computer where they all are and how they are ("zs"). The other computer only
// shows them (puppets: the same bodies, gliding to the news) and tells the owner what it did to them (a shot or a spear hit "zh", the spray "zb"). The stones are shown on both:
// every blow is passed on ("sst", terrain.js). Alone (or with the friend away) everything is exactly as in a one-player game.
const pairOn = () => !!(G.seats && G.seats.length > 1 && !G.spectator);
function simOwner() {
  if (!pairOn()) return true;
  const online = new Set(G.onlineIds || []), who = G.seats.find((id) => online.has(id) && !isFallen(id)) || G.seats.find((id) => online.has(id)) || G.seats[0]; // (a fallen player does not run the zombies and the Warden)
  return who === G.you;
}
const isFallen = (id) => id === G.you ? !!(G.view && G.view.dead) : !!(G.partner && G.partner.id === id && G.partner.dead); // co-op: lying dead, waiting to be carried (the run goes on)
function partnerPos() { // { x, z, c } the newest news of the friend (c = the cave they are in, "" outside); nobody once they have left the game (or fallen: a body is not hunted)
  if (!pairOn()) return null;
  const p = remote.partner();
  return p && (G.onlineIds || []).includes(p.id) && !isFallen(p.id) ? p : null;
}
function sendEvt(k, d) { if (pairOn()) send({ type: "evt", k, d }); }
const sealedInfos = {}; // site key -> where its cave mouth is (terrain.js tells us when the site is built)
let zidIdx = null, zsitesKey = "", zsitesVal = null, respawnSeq = 0;
const respawnClock = {}; // site key -> seconds of "somebody is near" since its last respawn
function zombieHp(K) { return Math.max(K.health, zombieSettingsFor((G.view && G.view.map) || G.map, G.difficulty).minHealth || 0); } // Medium / Hard: every zombie takes at least 4 spear hits (spear = 2 damage)
function zsites() { // BALANCE.sealedCave.sites with this difficulty's zombie counts: outsideMult for the ones that come out of the cave, caveMult for the ones that live inside (Hard: all of them, as always)
  const map = (G.view && G.view.map) || G.map || "forest", key = map + ":" + G.difficulty;
  if (zsitesKey === key && zsitesVal) return zsitesVal;
  const set = zombieSettingsFor(map, G.difficulty), cut = (list, m) => (m >= 1 ? list : list.slice(0, m <= 0 ? 0 : Math.max(1, Math.round(list.length * m))));
  const mine = (e) => !e.m || e.m === map, out = {}; for (const k in B.sealedCave.sites) { const S = B.sealedCave.sites[k]; out[k] = Object.assign({}, S, { zombies: cut(S.zombies.filter(mine), set.outsideMult), inside: cut((S.inside || []).filter(mine), set.caveMult) }); } // (entries marked m: "ruins" are the Lost Civilization's extra zombies)
  zsitesKey = key; return (zsitesVal = out);
}
const isRespawnId = (id) => typeof id === "string" && /^r[0-9]{1,5}$/.test(id);
function zombieIds() { // every zombie of the game in one fixed order (the same on both computers), so a snapshot can name them by number
  if (!zidIdx) { const list = [], S = zsites(); for (const key of Object.keys(S).sort()) { for (const e of S[key].zombies) list.push(e.id); for (const e of S[key].inside || []) list.push(e.id); } zidIdx = { list, at: new Map(list.map((id, i) => [id, i])) }; }
  return zidIdx;
}
const zombieById = (id) => zombies.find((q) => q.userData.id === id);
let zsSentAt = 0, zombiesPuppet = false;
const pendingSnap = new Map(); // zombie id -> its newest snapshot entry, for a zombie that could not be built yet (retried every frame, never dropped)
const warnedPuppet = new Set();
function sendZombieSnapshot(now) { // (owner → friend, ten times a second)
  if (now - zsSentAt < 100) return; zsSentAt = now;
  if (!G.onlineIds || G.onlineIds.length < 2) return; // nobody to tell
  const out = [];
  for (const z of zombies) {
    const ud = z.userData, i = zombieIndexOf(ud.id); if (i === undefined) continue;
    const st = ud.state === "dead" ? 3 : ud.state === "emerge" ? 2 : ud.state === "chase" ? 1 : 0;
    const fl = (ud.netMoving ? 1 : 0) | (ud.windupAt ? 2 : 0) | (now < (ud.blindUntil || 0) ? 4 : 0) | (now < ud.stunUntil ? 8 : 0);
    out.push([i, +z.position.x.toFixed(2), +z.position.z.toFixed(2), +z.rotation.y.toFixed(2), st, Math.max(0, Math.round(ud.health)), fl, +(ud.netSpd || 0).toFixed(1)]);
  }
  if (out.length) send({ type: "evt", k: "zs", d: out });
}
// A zombie that came back (Hard) has the id "r<N>" and snapshot number (roster size + N): both computers work that out the same way. Its birth is announced once ("zr").
const zombieIndexOf = (id) => (isRespawnId(id) ? zombieIds().list.length + (+id.slice(1)) : zombieIds().at.get(id));
const zombieIdOf = (i) => { const L = zombieIds().list; return i < L.length ? L[i] : "r" + (i - L.length); };
function makePuppet(id) { // a zombie the friend's computer runs, built here from the same roster entry
  if (isRespawnId(id)) return null; // (a respawned zombie is built when its birth is announced)
  const S = zsites();
  for (const key in S) {
    let info = sealedInfos[key];
    if (!info) { // the cave site is not built here (yet): its mouth is still known from the map's entrances, so the zombie can be built all the same
      const en = ZN.entrances.find((e) => e.key === key); if (!en) continue;
      info = { key, s: { x: en.x, z: en.z, h: 0 }, outX: en.outX, outZ: en.outZ, mouth: { x: en.x, z: en.z, h: 0 } };
    }
    const ei = S[key].zombies.findIndex((e) => e.id === id);
    if (ei >= 0) return spawnZombie(S[key].zombies[ei], info, false, ei);
    const ins = (S[key].inside || []).find((e) => e.id === id);
    if (ins) {
      const p = cavePoint(S[key].cave, ins.cell); if (!p) return null;
      const z = createZombie(ins.kind, ins.id), ud = z.userData; ud.site = key; ud.inCave = S[key].cave; ud.role = "inside"; ud.state = "wander"; ud.home.set(p.x, 0, p.z);
      z.position.set(p.x, 0.02, p.z); z.visible = false; scene.add(z); zombies.push(z); return z;
    }
  }
  return null;
}
function applyZombieSnapshot(list) { // (friend → me) where every zombie is and how it is
  if (!Array.isArray(list) || !player) return;
  const dead = (G.view && G.view.zombiesDead) || [], now = performance.now();
  for (const it of list) {
    if (!Array.isArray(it) || it.length < 8) continue;
    const id = zombieIdOf(it[0]); if (!id || !(it[1] === it[1]) || !(it[2] === it[2])) continue;
    let z = zombieById(id);
    if (!z) {
      if (it[4] === 3 || dead.includes(id)) continue;
      z = makePuppet(id);
      if (!z) { pendingSnap.set(id, it); if (!warnedPuppet.has(id)) { warnedPuppet.add(id); console.warn("[co-op] cannot build zombie " + id + " yet; retrying"); } continue; }
      pendingSnap.delete(id);
      z.position.set(it[1], islandHeight(it[1], it[2]) + 0.02, it[2]); z.rotation.y = it[3];
      if (it[4] === 2) sfxZombieEmerge(z);
    }
    const ud = z.userData; if (ud.state === "dead") continue;
    ud.net = { x: it[1], z: it[2], yaw: it[3], fl: it[6] | 0, sp: +it[7] || 0 };
    if (it[4] === 3) { ud.health = 0; ud.state = "dead"; ud.deadAt = now; ud.windupAt = 0; if (ud.bar) ud.bar.sprite.visible = false; if (ud.blindOn) { ud.blindOn = false; setZombieBlind(z, false); } sfxZombieDie(z); continue; }
    if (it[5] < ud.health) { // somebody hit it
      ud.hitFlash = 0.2;
      if (now - (ud.localHitAt || 0) > 800) floatText("-" + (ud.health - it[5]), "#ff8a4a", z.position);
      sfxZombieHurt(z);
    }
    ud.health = it[5]; ud.netState = it[4]; ud.state = it[4] === 1 ? "chase" : "wander"; ud.dispersing = it[4] === 2;
  }
}
function adoptZombies() { // the friend left and this computer runs the zombies from now on: they carry on from where they were
  for (const z of zombies) { const ud = z.userData; delete ud.net; ud.target = null; ud.windupAt = 0; if (ud.netState === 2) { ud.state = "wander"; ud.dispersing = true; } }
}
function onEvt(msg) { // the friend's news
  const d = msg.d;
  try {
    if (msg.k === "zr") { if (d && pairOn() && !simOwner()) buildRespawned(d); } // a zombie came back in a cave (the computer that runs the zombies tells us)
    else if (msg.k === "car") onCarEvt(msg.from, d); // the escape car: who drives, who sits beside them, where the car is
    else if (msg.k === "sst") { if (d && typeof d.s === "string" && Number.isInteger(d.n)) sealedRemoteStrike(d.s, d.n); }
    else if (msg.k === "nm") { if (typeof msg.from === "string" && d && typeof d.n === "string") (G.evtNames || (G.evtNames = {}))[msg.from] = cleanPlayerName(d.n); } // the friend tells us their name
    else if (msg.k === "nd") { if (d && typeof d.id === "string" && Number.isFinite(d.c)) { const n = nodes.find((q) => nodeId(q) === d.id); if (n) nodeLeft(n, Math.min(n.type === "wood" ? n.charges : 1, d.c)); } } // the friend gathered it
    else if (msg.k === "pk") { if (d && typeof d.key === "string") { const e = ammoBoxes.find((q) => !q.taken && pickKey(q) === d.key); if (e) { e.taken = true; softHide(e.mesh); if (G.nearAmmo === e) G.nearAmmo = null; } } } // the friend took it
    else if (msg.k === "zs") { if (pairOn() && !simOwner()) applyZombieSnapshot(d); }
    else if (msg.k === "ms") { if (pairOn() && !simOwner()) applyMobSnapshot(d); }
    else if (msg.k === "ws") { if (pairOn() && !simOwner()) applyWardenSnapshot(d); }
    else if (msg.k === "wtrap" || msg.k === "wtspr" || msg.k === "wtx") { if (pairOn()) applyTrapEvt(msg.k, d); } // the Warden's spike trap: thrown / stepped on / freed (warden.js)
    else if (msg.k === "wh") { if (d && simOwner() && typeof d.x === "number" && typeof d.z === "number") friendHitWarden(d.x, d.z); } // the friend hit the Warden with the Bane
    else if (msg.k === "wf") { if (d && simOwner() && [d.ox, d.oy, d.oz, d.dx, d.dy, d.dz].every((n) => typeof n === "number" && Math.abs(n) < 1e5)) flareShot(d.ox, d.oy, d.oz, d.dx, d.dy, d.dz); } // the friend fired a flare
    else if (msg.k === "wc") { if (simOwner()) friendTookCache(); } // the friend opened the Warden's cache
    else if (msg.k === "wdmg") { // the Warden (run by the friend's computer) hit me
      if (d && typeof d.a === "number" && d.a > 0 && d.a <= 60 && player && !G.spectator && started) sendDamage("warden", { x: +d.x || 0, z: +d.z || 0 }, d.a);
    } else if (msg.k === "wthrow") { // ... and its backhand throws me
      if (d && [d.vx, d.vy, d.vz].every((n) => typeof n === "number" && Math.abs(n) <= 40) && player && started && !G.seized && performance.now() >= (G.dodgeSafeUntil || 0)) throwPlayer(d.vx, d.vy, d.vz, 16, null);
    }
    else if (msg.k === "ch") { // the friend hit a creature (m: with the spear, which kills it) / a guard (g)
      if (d && simOwner()) {
        const c = d.g !== undefined ? guards.find((q) => q.userData.gid === d.g) : creatures.find((q) => q.userData.nid === d.n);
        if (c) { const ud = c.userData; ud.health = d.m ? 0 : (ud.health || 1) - 1; if (ud.health <= 0) { scene.remove(c); const list = d.g !== undefined ? guards : creatures; list.splice(list.indexOf(c), 1); registerKill(); } }
      }
    }
    else if (msg.k === "zh") { // a hit the friend landed on a zombie
      if (d && simOwner() && typeof d.a === "number" && d.a > 0 && d.a <= 100) { const z = zombieById(d.id); if (z) damageZombie(z, d.a, +d.x || 0, +d.z || 0); }
    } else if (msg.k === "zb") { // the friend blinded a zombie
      if (d && simOwner() && typeof d.ms === "number") { const z = zombieById(d.id); if (z && z.userData.state !== "dead") { const ud = z.userData; ud.blindUntil = performance.now() + Math.min(10000, Math.max(0, d.ms)); ud.windupAt = 0; ud.blindOn = true; setZombieBlind(z, true); } }
    } else if (msg.k === "zbite") { // a zombie the friend's computer runs bit me
      if (d && typeof d.a === "number" && d.a > 0 && d.a <= 40 && player && !G.spectator && started) sendDamage(typeof d.n === "string" ? d.n.slice(0, 16) : "zombie", { x: +d.x || 0, z: +d.z || 0 }, d.a);
    }
  } catch (err) { console.warn("evt failed:", err); }
}
// ── the night creatures and the water guards, the same two ways ───────────────────────────────────────────────────
function mobTarget(pos, meOut, friend) { // the nearer of the players who are outside: a shared { x, z, local, shelter, d } (shelter flags are set by the caller)
  let tg = null, d = Infinity;
  if (meOut) { TG_ME.x = player.position.x; TG_ME.z = player.position.z; d = Math.hypot(TG_ME.x - pos.x, TG_ME.z - pos.z); tg = TG_ME; }
  if (friend) { const dp = Math.hypot(friend.x - pos.x, friend.z - pos.z); if (dp < d) { TG_FRIEND.x = friend.x; TG_FRIEND.z = friend.z; d = dp; tg = TG_FRIEND; } }
  if (tg) tg.d = d;
  return tg;
}
function shelterNear(builtSpots, x, z) { for (const spot of builtSpots) if (Math.hypot(spot.pos.x - x, spot.pos.z - z) < SAFE_RADIUS) return true; return false; }
const deadNids = new Map(); // creatures this player has shot that the other computer has not removed yet (a snapshot must not bring them back)
let msSentAt = 0;
function sendMobSnapshot(now) { // (owner → friend, ten times a second): the night creatures and the water guards
  if (now - msSentAt < 100) return; msSentAt = now;
  if (!G.onlineIds || G.onlineIds.length < 2) return;
  const fl = (c) => (c.userData.netMoving ? 1 : 0) | (c.userData.windupAt ? 2 : 0) | (c.userData.lungeAt && now - c.userData.lungeAt < 180 ? 4 : 0);
  send({
    type: "evt", k: "ms", d: {
      c: creatures.map((c) => [c.userData.nid, c.userData.kind === "stalker" ? 1 : 0, +c.position.x.toFixed(2), +c.position.z.toFixed(2), +c.rotation.y.toFixed(2), fl(c), +c.scale.x.toFixed(2)]),
      g: guards.map((g) => [g.userData.gid, +g.position.x.toFixed(2), +g.position.z.toFixed(2), +g.rotation.y.toFixed(2), fl(g)]),
    }
  });
}
function applyMobSnapshot(d) { // (friend → me)
  if (!d || !Array.isArray(d.c) || !Array.isArray(d.g) || !player) return;
  const now = performance.now(); for (const [k, t] of deadNids) if (now - t > 4000) deadNids.delete(k);
  const seen = new Set();
  for (const it of d.c) {
    if (!Array.isArray(it) || it.length < 7 || !(it[2] === it[2]) || !(it[3] === it[3])) continue;
    const nid = it[0]; seen.add(nid); if (deadNids.has(nid)) continue;
    let c = creatures.find((q) => q.userData.nid === nid);
    if (!c) { c = createCreature(it[1] ? "stalker" : "brute"); c.userData.nid = nid; c.position.set(it[2], islandHeight(it[2], it[3]) + 0.02, it[3]); c.rotation.y = it[4]; scene.add(c); creatures.push(c); }
    c.userData.net = { x: it[2], z: it[3], yaw: it[4], fl: it[5], s: it[6] };
  }
  for (let i = creatures.length - 1; i >= 0; i--) if (!seen.has(creatures[i].userData.nid)) { scene.remove(creatures[i]); creatures.splice(i, 1); } // gone on the other computer (day came, shot, ...)
  for (const it of d.g) { if (!Array.isArray(it) || it.length < 5) continue; const g = guards.find((q) => q.userData.gid === it[0]); if (g) g.userData.net = { x: it[1], z: it[2], yaw: it[3], fl: it[4], s: 1 }; }
  const gseen = new Set(d.g.map((it) => it[0])); for (let i = guards.length - 1; i >= 0; i--) if (!gseen.has(guards[i].userData.gid)) { scene.remove(guards[i]); guards.splice(i, 1); }
}
function glideMob(c, dt, now, isGuard) { // a creature or guard the other computer runs: glide to the news, show what it is doing
  const ud = c.userData, n = ud.net, k = 1 - Math.exp(-14 * dt);
  if (n) {
    const ex = n.x - c.position.x, ez = n.z - c.position.z;
    if (Math.hypot(ex, ez) > 8) { c.position.x = n.x; c.position.z = n.z; } else { c.position.x += ex * k; c.position.z += ez * k; }
    c.rotation.y += wrapAngle(n.yaw - c.rotation.y) * Math.min(1, dt * 10);
    if (n.s && Math.abs(c.scale.x - n.s) > 0.001) c.scale.setScalar(n.s);
    if (n.fl & 2) { if (!ud.windupAt) { ud.windupAt = now; if (Math.hypot(player.position.x - c.position.x, player.position.z - c.position.z) < 14) sfxGrowlAt(c, 1); } } else { if (ud.windupAt) ud.lungeAt = now; ud.windupAt = 0; }
  }
  c.position.y = islandHeight(c.position.x, c.position.z) + 0.02;
  animateCreatureBob(c, dt, !!(n && (n.fl & 1)));
  const dx = player.position.x - c.position.x, dz = player.position.z - c.position.z, dist = Math.hypot(dx, dz);
  nearestThreatDist = Math.min(nearestThreatDist, dist);
  if (!isGuard && !ud.warned && dist < B.radar.warnGrowlRange) { ud.warned = true; sfxGrowlAt(c, 0.85); }
}
const zombies = [];
const zombieEvents = {}; // site key ("sealed" / "hidden") -> { t0, info, growled }
const insideDue = {}; // site key -> info: the zombies that live inside its cave are built one per frame once you walk in (not all at once, and not while the crowd is coming out)
const ZOMBIE_GEO = {};
function zombieKit() {
  if (ZOMBIE_GEO.torso) return ZOMBIE_GEO;
  Object.assign(ZOMBIE_GEO, {
    torso: new THREE.BoxGeometry(0.5, 0.62, 0.27), head: new THREE.SphereGeometry(0.17, 10, 8), jaw: new THREE.BoxGeometry(0.17, 0.07, 0.15),
    upper: new THREE.BoxGeometry(0.12, 0.46, 0.12), fore: new THREE.BoxGeometry(0.1, 0.44, 0.1), thigh: new THREE.BoxGeometry(0.17, 0.5, 0.17), shin: new THREE.BoxGeometry(0.14, 0.48, 0.14),
    eye: new THREE.SphereGeometry(0.03, 6, 5),
  });
  return ZOMBIE_GEO;
}
function createZombiePrimitive(kindName, id) { // the simple figure, used only while the survivor model is not loaded
  const K = B.sealedCave.kinds[kindName] || B.sealedCave.kinds.walker, g = zombieKit();
  const skin = new THREE.MeshStandardMaterial({ color: K.tint, roughness: 0.95 }), cloth = new THREE.MeshStandardMaterial({ color: 0x4a4036, roughness: 1 }), pants = new THREE.MeshStandardMaterial({ color: 0x35363b, roughness: 1 });
  const eyeM = new THREE.MeshBasicMaterial({ color: 0xe8ff7a, fog: false });
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const add = (parent, geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  const hips = new THREE.Group(); hips.position.y = 0.95; body.add(hips);
  const torso = new THREE.Group(); torso.position.y = 0.05; hips.add(torso); torso.rotation.x = 0.3; // hunched
  add(torso, g.torso, cloth, 0, 0.33, 0);
  const head = new THREE.Group(); head.position.set(0, 0.8, 0.07); torso.add(head); head.rotation.x = 0.25; add(head, g.head, skin, 0, 0, 0); add(head, g.jaw, skin, 0, -0.16, 0.05);
  add(head, g.eye, eyeM, -0.07, 0.03, 0.15); add(head, g.eye, eyeM, 0.07, 0.03, 0.15);
  const arms = [-1, 1].map((sg) => { // each arm: shoulder pivot, upper arm, elbow pivot, forearm
    const sh = new THREE.Group(); sh.position.set(sg * 0.34, 0.6, 0); torso.add(sh); add(sh, g.upper, cloth, 0, -0.22, 0);
    const el = new THREE.Group(); el.position.y = -0.45; sh.add(el); add(el, g.fore, skin, 0, -0.21, 0); return { sh, el };
  });
  const legs = [-1, 1].map((sg) => {
    const hp = new THREE.Group(); hp.position.set(sg * 0.14, 0, 0); hips.add(hp); add(hp, g.thigh, pants, 0, -0.25, 0);
    const kn = new THREE.Group(); kn.position.y = -0.5; hp.add(kn); add(kn, g.shin, skin, 0, -0.24, 0); return { hp, kn };
  });
  root.scale.setScalar(K.scale);
  root.userData = { isZombie: true, id, kind: kindName, health: zombieHp(K), maxHealth: zombieHp(K), speed: K.speed * (0.9 + Math.random() * 0.2), bite: K.bite, state: "wander", role: "door", home: new THREE.Vector3(), phase: Math.random() * 6, rig: { body, hips, torso, head, arms, legs }, eyeM, windupAt: 0, nextAttackAt: 0, stunUntil: 0, nextWanderAt: 0, target: null, growlAt: 0, side: 0, stuckT: 0, hitFlash: 0 };
  return root;
}
// The zombies wear the survivor's own body (the castaway rig, cloned per zombie, so they walk with the same animation) but look like public/assets/zombie.png: pale grey-green skin,
// a torn grey-beige shirt, dark ragged jeans, dried blood and grime, pale cloudy eyes, hunched with the arms reaching out. The look is made once, from the survivor's colour map:
// the three colour families of that map (blue shirt, tan trousers, orange skin) are recoloured and blood / dirt are added from noise (zombieSkinTexture).
let zombieSkinTex = null, zombieMats = {};
function zombieSkinTexture(srcMap) {
  const N = 1024, cv = document.createElement("canvas"); cv.width = cv.height = N; const cx = cv.getContext("2d", { willReadFrequently: true });
  cx.drawImage(srcMap.image, 0, 0, N, N);
  const im = cx.getImageData(0, 0, N, N), d = im.data;
  const hash = (i, j, s) => { const h = Math.sin(i * 127.1 + j * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); };
  const vn = (x, y, cell, s) => { const gx = x / cell, gy = y / cell, i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy); return (hash(i, j, s) * (1 - ux) + hash(i + 1, j, s) * ux) * (1 - uy) + (hash(i, j + 1, s) * (1 - ux) + hash(i + 1, j + 1, s) * ux) * uy; };
  const ss = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let p = 0, k = 0; p < d.length; p += 4, k++) {
    const x = k % N, y = (k / N) | 0, r = d[p] / 255, g = d[p + 1] / 255, b = d[p + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), lum = 0.3 * r + 0.59 * g + 0.11 * b;
    if (mx < 0.03) continue; // the black gutters between the pieces
    let R, G, B, cloth = true;
    if (b > r * 1.02 && b > g * 0.93 && mx - mn > 0.035) { const q = 0.42 + lum * 0.8; R = 0.64 * q; G = 0.6 * q; B = 0.5 * q; }                  // blue shirt -> grey-beige rags
    else if (r > b * 1.3 && r > g * 1.12) { cloth = false; const q = 0.5 + lum * 0.85; R = 0.6 * q + 0.03; G = 0.58 * q + 0.03; B = 0.48 * q; }                      // orange skin -> pale, sickly
    else if (mx < 0.2) { cloth = false; R = r * 0.8; G = g * 0.8; B = b * 0.8; }                                                                                       // hair, shadows
    else { const q = 0.18 + lum * 0.5; R = 0.2 * q * 1.6; G = 0.2 * q * 1.6; B = 0.24 * q * 1.6; }                                                     // tan trousers and boots -> dark, dirty denim
    const f1 = 0.55 * vn(x, y, 150, 1) + 0.3 * vn(x, y, 55, 2) + 0.15 * vn(x, y, 19, 3), f2 = 0.6 * vn(x, y, 110, 4) + 0.4 * vn(x, y, 33, 5);
    if (cloth) { const tear = ss(0.7, 0.745, 0.55 * vn(x, y, 46, 9) + 0.45 * vn(x, y, 17, 10)); if (tear > 0.02) { const q = 0.5 + lum * 0.7; R += (0.56 * q - R) * tear; G += (0.4 * q - G) * tear; B += (0.36 * q - B) * tear; } } // rips: the cloth is gone, wounded skin shows through
    const bl = ss(0.6, 0.7, f1) * (0.75 + 0.25 * vn(x, y, 7, 6)), dirt = ss(0.5, 0.78, f2) * 0.4;                                                       // blood, and grime
    R *= 1 - dirt; G *= 1 - dirt; B *= 1 - dirt;
    const bk = 0.55 + 0.6 * lum; R += (0.42 * bk - R) * bl; G += (0.035 * bk - G) * bl; B += (0.035 * bk - B) * bl;
    d[p] = Math.min(255, R * 255); d[p + 1] = Math.min(255, G * 255); d[p + 2] = Math.min(255, B * 255);
  }
  cx.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.flipY = srcMap.flipY; t.colorSpace = srcMap.colorSpace; t.wrapS = srcMap.wrapS; t.wrapT = srcMap.wrapT; t.anisotropy = 4; return t;
}
function zombieMaterial(srcMat, kind) { // one material per kind: the shared zombie colour map, a slightly different tint
  if (!zombieSkinTex && srcMat.map && srcMat.map.image) zombieSkinTex = zombieSkinTexture(srcMat.map);
  const key = kind; if (zombieMats[key]) return zombieMats[key];
  const m = srcMat.clone(); if (zombieSkinTex) m.map = zombieSkinTex;
  m.color.setHex(kind === "runner" ? 0xe6e2da : kind === "heavy" ? 0xa9a39a : 0xcfcabf); m.roughness = 1; m.metalness = 0; m.metalnessMap = null; m.emissive.setHex(DEBUG && window.__zlit ? 0x3d3b36 : 0x1c1b18); // never pure black in the shade
  zombieMats[key] = m; return m;
}
// The zombie face, painted once on a canvas and laid over the survivor's face as a soft, slightly curved decal: sunken dark eye sockets, clouded dead eyes with blood running down the
// cheeks, a wide open mouth with big yellowed teeth, blood around the mouth and chin. (Poly Haven has no faces or blood, so this is drawn here.)
let zombieFace = null;
function zombieFaceAssets() {
  if (zombieFace) return zombieFace;
  const N = 512, cv = document.createElement("canvas"); cv.width = cv.height = N; const x = cv.getContext("2d");
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const blob = (cx, cy, rx, ry, c0, c1) => { x.save(); x.translate(cx, cy); x.scale(1, ry / rx); const g = x.createRadialGradient(0, 0, 0, 0, 0, rx); g.addColorStop(0, c0); g.addColorStop(1, c1); x.fillStyle = g; x.beginPath(); x.arc(0, 0, rx, 0, Math.PI * 2); x.fill(); x.restore(); };
  // 1. sunken, dark-ringed eye sockets
  for (const ex of [162, 350]) { blob(ex, 158, 66, 52, "rgba(28,8,8,0.9)", "rgba(28,8,8,0)"); blob(ex, 150, 40, 26, "rgba(10,2,2,0.95)", "rgba(10,2,2,0)"); }
  // 2. clouded dead eyes with red veins, a tiny dark pupil, and bloodshot rims
  for (const [ex, sg] of [[162, -1], [350, 1]]) {
    blob(ex, 154, 30, 20, "rgba(236,232,214,1)", "rgba(214,206,182,1)");
    x.strokeStyle = "rgba(170,20,20,0.75)"; x.lineWidth = 1.6; for (let i = 0; i < 9; i++) { const a = rnd() * 6.28; x.beginPath(); x.moveTo(ex + Math.cos(a) * 28, 154 + Math.sin(a) * 18); x.lineTo(ex + Math.cos(a) * (10 + rnd() * 6), 154 + Math.sin(a) * (6 + rnd() * 4)); x.stroke(); }
    blob(ex + sg * 2, 156, 8, 8, "rgba(30,20,20,0.95)", "rgba(30,20,20,0.9)"); blob(ex, 154, 33, 23, "rgba(190,20,20,0)", "rgba(160,15,15,0.55)");
    // 3. blood running down the cheek from the eye: a few wavy streaks that thin out, each ending in a drop
    for (let k = 0; k < 4; k++) {
      const sx = ex + sg * (6 + k * 7) + (rnd() - 0.5) * 6, len = 90 + rnd() * 150, w = 5 + rnd() * 5; x.lineCap = "round";
      for (let s = 0; s < 14; s++) { const t0 = s / 14, t1 = (s + 1) / 14, wob = Math.sin(t0 * 5 + k) * 5; x.strokeStyle = "rgba(145,8,8," + (0.92 - t0 * 0.35).toFixed(2) + ")"; x.lineWidth = w * (1 - t0 * 0.6); x.beginPath(); x.moveTo(sx + wob, 170 + len * t0); x.lineTo(sx + Math.sin(t1 * 5 + k) * 5, 170 + len * t1); x.stroke(); }
      blob(sx + Math.sin(5 + k) * 5, 170 + len, 6, 8, "rgba(130,6,6,0.95)", "rgba(130,6,6,0.7)");
    }
  }
  // 4. a wide open mouth: dark inside, dark red gums, big yellowed teeth top and bottom (the corner ones are fangs)
  const mx = 256, my = 372;
  blob(mx, my, 124, 66, "rgba(40,4,6,1)", "rgba(52,6,8,0.96)");
  x.fillStyle = "rgba(96,14,18,0.95)"; x.beginPath(); x.ellipse(mx, my - 44, 108, 18, 0, Math.PI, 0, true); x.fill(); x.beginPath(); x.ellipse(mx, my + 46, 92, 15, 0, 0, Math.PI, false); x.fill(); // gums
  const tooth = (px, py, w, h, up) => { const g = x.createLinearGradient(px, py, px, py + (up ? h : -h)); g.addColorStop(0, "rgba(246,236,190,1)"); g.addColorStop(1, "rgba(206,184,124,1)"); x.fillStyle = g; x.strokeStyle = "rgba(60,36,20,0.85)"; x.lineWidth = 1.5; x.beginPath(); if (up) { x.moveTo(px - w / 2, py); x.lineTo(px - w / 2 + 2, py + h * 0.86); x.quadraticCurveTo(px, py + h * 1.08, px + w / 2 - 2, py + h * 0.86); x.lineTo(px + w / 2, py); } else { x.moveTo(px - w / 2, py); x.lineTo(px - w / 2 + 2, py - h * 0.86); x.quadraticCurveTo(px, py - h * 1.08, px + w / 2 - 2, py - h * 0.86); x.lineTo(px + w / 2, py); } x.closePath(); x.fill(); x.stroke(); };
  for (let i = -4; i <= 4; i++) { const fang = Math.abs(i) === 3 ? 1.35 : 1; tooth(mx + i * 25, my - 50 + Math.abs(i) * 1.6, 25, 52 * fang, true); }
  for (let i = -3; i <= 3; i++) tooth(mx + i * 26, my + 50 - Math.abs(i) * 1.4, 25, 34, false);
  // 5. blood: pooled in the mouth, over the lips and down the chin, with drips
  blob(mx, my + 16, 96, 34, "rgba(150,8,8,0.75)", "rgba(150,8,8,0)"); blob(mx, my + 78, 74, 46, "rgba(140,8,8,0.9)", "rgba(140,8,8,0)");
  for (let k = 0; k < 6; k++) { const px = mx - 60 + k * 24 + (rnd() - 0.5) * 12, len = 40 + rnd() * 70; x.strokeStyle = "rgba(140,8,8,0.9)"; x.lineWidth = 5 + rnd() * 4; x.lineCap = "round"; x.beginPath(); x.moveTo(px, my + 52); x.lineTo(px + (rnd() - 0.5) * 6, my + 52 + len); x.stroke(); blob(px, my + 54 + len, 6, 8, "rgba(120,5,5,0.95)", "rgba(120,5,5,0.8)"); }
  // 6. a few scratches and the grey, bruised look around the face
  x.strokeStyle = "rgba(120,10,10,0.7)"; x.lineWidth = 2.5; for (let i = 0; i < 5; i++) { const sx = 90 + rnd() * 330, sy = 240 + rnd() * 90; x.beginPath(); x.moveTo(sx, sy); x.lineTo(sx + 30 + rnd() * 40, sy + (rnd() - 0.5) * 30); x.stroke(); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const geo = new THREE.PlaneGeometry(1, 1, 12, 12), p = geo.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, -p.getX(i) * p.getX(i) * 0.5 - Math.max(0, -p.getY(i)) * 0.18); // wraps around the face a little (and under the chin)
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: 0.9, emissive: 0x1a0a0a, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  zombieFace = { geo, mat }; return zombieFace;
}
function zombieBoneAxes(clone) { // the model's own left-right / forward axes in every bone's local frame (same trick as applyJumpPose)
  const names = { sp: /Spine$/, s1: /Spine(1|01)$/, s2: /Spine(2|02)$/, hd: /Head$/, aL: /LeftArm$/, aR: /RightArm$/, eL: /LeftForeArm$/, eR: /RightForeArm$/, nk: /(Neck|neck)$/ };
  const jb = {}; clone.traverse((o) => { if (!o.isBone) return; for (const k in names) if (!jb[k] && names[k].test(o.name)) jb[k] = o; });
  const skins = []; clone.traverse((o) => { if (o.isSkinnedMesh) skins.push(o); });
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3(), q = new THREE.Quaternion();
  for (const k in jb) {
    for (const sk of skins) { const i = sk.skeleton.bones.indexOf(jb[k]); if (i < 0) continue; m.copy(sk.skeleton.boneInverses[i]).invert().decompose(p, q, s); q.invert(); jb[k].userData.zAx = { x: new THREE.Vector3(1, 0, 0).applyQuaternion(q).normalize(), z: new THREE.Vector3(0, 0, 1).applyQuaternion(q).normalize() }; break; }
    if (!jb[k].userData.zAx) delete jb[k];
  }
  return jb;
}
function createZombie(kindName, id) { // (the body, then its health bar over the head)
  const z = createZombieBody(kindName, id), K = B.sealedCave.kinds[kindName] || B.sealedCave.kinds.walker, ud = z.userData;
  const bar = createHealthBar({ label: ZOMBIE_LABEL[kindName] || "ZOMBIE", width: 1.25 }); bar.sprite.position.set(0, (ud.body ? ud.body.cfg.height : 1.9) + 0.4, 0); bar.k = K.scale; z.add(bar.sprite); ud.bar = bar;
  return z;
}
const ZOMBIE_LABEL = { walker: "ZOMBIE", runner: "RUNNER", heavy: "BRUTE" };
function weaponHitDamage() { const w = activeWeapon(G.view), H = B.sealedCave.hit; return w === "gun" ? H.gun : w === "shotgun" ? B.shotgun.zombieDamage : w === "bane" ? H.bane : w === "spear" ? H.melee : 0; } // what one hit of the weapon in your hand does to a zombie (0: nothing to hit with)
function updateZombieBar(z, dist) { // over its head while it lives: the health left, and how many hits that is with what is in your hand
  const ud = z.userData, b = ud.bar; if (!b) return;
  const show = ud.state !== "dead" && dist < (PHONE ? 32 : 50); b.sprite.visible = show; if (!show) return;
  const k = THREE.MathUtils.clamp(dist / 9, 1, 1.6) / b.k; b.sprite.scale.set(b.w * k, b.h * k, 1); // keep the small label readable without letting distant bars dominate the view
  const dmg = weaponHitDamage(), key = ud.health + "|" + dmg; if (b.key === key) return; b.key = key;
  const hits = dmg ? Math.ceil(ud.health / dmg) : 0; b.set(ud.health, ud.maxHealth, hits ? hits + (hits === 1 ? " HIT" : " HITS") : "");
}
function createZombieBody(kindName, id) {
  const zb = buildZombieBody(kindName, id); // one of the zombie bodies (public/js/entities/zombie-models.js), once they have arrived
  if (zb) {
    const K = B.sealedCave.kinds[kindName] || B.sealedCave.kinds.walker, root = new THREE.Group(); root.add(zb.group); root.scale.setScalar(K.scale);
    root.userData = { isZombie: true, id, kind: kindName, health: zombieHp(K), maxHealth: zombieHp(K), speed: K.speed * (0.9 + Math.random() * 0.2), bite: K.bite, state: "wander", role: "door", home: new THREE.Vector3(), phase: Math.random() * 6, body: zb.rig, windupAt: 0, nextAttackAt: 0, stunUntil: 0, nextWanderAt: 0, target: null, growlAt: 0, side: 0, stuckT: 0, hitFlash: 0 };
    return root;
  }
  const tpl = characterTemplates.castaway;
  if (!tpl || !tpl.acts || !tpl.acts.walk) return createZombiePrimitive(kindName, id); // the survivor model is not loaded: the simple figure
  const K = B.sealedCave.kinds[kindName] || B.sealedCave.kinds.walker;
  const clone = SkeletonUtils.clone(tpl.scene); clone.updateMatrixWorld(true);
  const srcMat = (() => { let m = null; tpl.scene.traverse((o) => { if (!m && o.isMesh && o.material) m = Array.isArray(o.material) ? o.material[0] : o.material; }); return m; })();
  const mat = srcMat ? zombieMaterial(srcMat, kindName) : null;
  clone.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false; if (mat) o.material = mat; } });
  clone.traverse((o) => { if (o.isBone) for (const c of o.children.slice()) if (!c.isBone) o.remove(c); }); // no rucksack, no weapon, no torch
  const jb = zombieBoneAxes(clone);
  const mixer = new THREE.AnimationMixer(clone), walk = mixer.clipAction(tpl.acts.walk.getClip()); walk.play(); walk.time = Math.random() * walk.getClip().duration;
  if (jb.hd) { // the painted zombie face, sized from the head bone to the top of the head so it fits whatever the model's scale is
    let top = null; clone.traverse((o) => { if (!top && o.isBone && /HeadTop_End$/.test(o.name)) top = o; });
    const hw = new THREE.Vector3(), tw = new THREE.Vector3(); jb.hd.getWorldPosition(hw);
    const H = top ? top.getWorldPosition(tw).distanceTo(hw) : 0.05, hq = jb.hd.getWorldQuaternion(new THREE.Quaternion()).invert(), hs = jb.hd.getWorldScale(new THREE.Vector3()).x || 1, F = zombieFaceAssets();
    const face = new THREE.Mesh(F.geo, F.mat); face.position.copy(jb.hd.worldToLocal(hw.clone().add(new THREE.Vector3(0, 0.36 * H, 0.475 * H)))); face.quaternion.copy(hq); face.scale.setScalar(1.08 * H / hs); face.frustumCulled = false; jb.hd.add(face);
  }
  const root = new THREE.Group(); root.add(clone); root.scale.set(K.scale, K.scale, K.scale);
  root.userData = { isZombie: true, id, kind: kindName, health: zombieHp(K), maxHealth: zombieHp(K), speed: K.speed * (0.9 + Math.random() * 0.2), bite: K.bite, state: "wander", role: "door", home: new THREE.Vector3(), phase: Math.random() * 6, skinned: { mixer, walk, jb, tPass: tpl.acts.idle ? tpl.acts.idle.time : 0, dur: walk.getClip().duration }, windupAt: 0, nextAttackAt: 0, stunUntil: 0, nextWanderAt: 0, target: null, growlAt: 0, side: 0, stuckT: 0, hitFlash: 0 };
  return root;
}
const _zq = new THREE.Quaternion();
function zombiePitch(b, axis, a) { if (b && a) b.quaternion.multiply(_zq.setFromAxisAngle(b.userData.zAx[axis], a)); }
function animateZombie(z, dt, moving, speedNow, now) {
  if (PHONE && z.userData.body && z.position.distanceToSquared(camera.position) > 625) { // on a phone a zombie more than 25 m away is posed every other frame (it moves on every frame; only its limbs update less often)
    const ud0 = z.userData; ud0.skipPose = !ud0.skipPose; ud0.pendDt = (ud0.pendDt || 0) + dt; if (ud0.skipPose) return; dt = ud0.pendDt; ud0.pendDt = 0;
  }
  if (z.userData.body) return animateZombieBody(z, dt, moving, speedNow, now);
  const ud = z.userData, S = ud.skinned; if (!S) return animateZombiePrimitive(z, dt, moving, speedNow, now);
  const walk = S.walk;
  if (moving) walk.timeScale = Math.min(1.6, 0.35 + speedNow * 0.38); else { walk.timeScale = 0; let dt2 = S.tPass - (walk.time % S.dur); if (dt2 > S.dur / 2) dt2 -= S.dur; else if (dt2 < -S.dur / 2) dt2 += S.dur; walk.time += dt2 * Math.min(1, dt * 6); } // stands in the passing pose
  S.mixer.update(dt);
  ud.phase += dt * (moving ? 3 : 1.2);
  const wu = ud.windupAt ? Math.min(1, (now - ud.windupAt) / 500) : 0, jb = S.jb, sway = Math.sin(ud.phase * 0.5);
  const lean = 0.22 - 0.4 * wu;                                                    // hunched forward, rearing back at the wind-up
  zombiePitch(jb.sp, "x", lean * 0.45); zombiePitch(jb.s1, "x", lean * 0.35); zombiePitch(jb.s2, "x", lean * 0.3);
  zombiePitch(jb.hd, "x", 0.28 - 0.5 * wu + Math.sin(ud.phase * 0.7) * 0.06); if (jb.hd) jb.hd.quaternion.multiply(_zq.setFromAxisAngle(jb.hd.userData.zAx.z, Math.sin(ud.phase * 0.4) * 0.18)); // the head droops and lolls
  const up = -(0.95 + 0.9 * wu) + sway * 0.08;                                     // both arms reaching out in front (higher at the wind-up)
  zombiePitch(jb.aL, "x", up); zombiePitch(jb.aR, "x", up * 0.9 - 0.1);
  zombiePitch(jb.eL, "x", -0.5 - 0.2 * wu); zombiePitch(jb.eR, "x", -0.65 - 0.2 * wu);
}
function zombieAlive(z) { return z.userData.state !== "dead"; }
function zombieTargets() { return zombies.filter(zombieAlive); }
function zombieHome(entry, info, idx) { // where a zombie of this roster entry belongs: near the mouth, or out in the forest
  const sc = B.sealedCave, m = info.mouth, a0 = Math.atan2(info.outX, info.outZ);
  // every zombie ends up out in the forest, on its own: the ones that are not placed there by the roster (door / chase) get a direction of their own and 30 to 60 m out, so the crowd that
  // comes out of the cave spreads through the woods instead of standing at the mouth
  const ang = entry.role === "forest" ? a0 + (entry.ang || 0) * Math.PI / 180 : a0 + (((idx * 137.5) % 300) - 150) * Math.PI / 180;
  let d = entry.role === "forest" ? entry.dist : 30 + (idx * 11) % 31; void sc;
  for (; d > 3; d -= 3) { const x = m.x + Math.sin(ang) * d, z = m.z + Math.cos(ang) * d; if (islandHeight(x, z) > 0.8) return new THREE.Vector3(x, 0, z); }
  return new THREE.Vector3(m.x + info.outX * 9, 0, m.z + info.outZ * 9);
}
function spawnZombie(entry, info, emerge, idx) {
  if (zombies.some((q) => q.userData.id === entry.id)) return null;
  const z = createZombie(entry.kind, entry.id), ud = z.userData, m = info.mouth;
  ud.role = entry.role; ud.site = info.key; ud.home.copy(zombieHome(entry, info, idx));
  if (emerge) { // starts in the dark of the cave mouth and walks out through it (the way the player will walk in)
    ud.state = "emerge"; ud.from = new THREE.Vector3(m.x - info.outX * 1.1, 0, m.z - info.outZ * 1.1); ud.to = new THREE.Vector3(m.x + info.outX * 5.5, 0, m.z + info.outZ * 5.5);
    z.position.set(ud.from.x, m.h, ud.from.z); ud.emD = 0; ud.emLen = ud.from.distanceTo(ud.to); ud.dispersing = true; // (once out it walks on, steadily, to its own spot in the forest)
  } else { ud.state = "wander"; const sx = ud.home.x + (Math.random() - 0.5) * 4, sz = ud.home.z + (Math.random() - 0.5) * 4; z.position.set(sx, islandHeight(sx, sz) + 0.02, sz); }
  z.rotation.y = Math.atan2(info.outX, info.outZ); scene.add(z); zombies.push(z); return z;
}
function clearZombies() { for (const z of zombies) { scene.remove(z); disposeZombieBody(z); } zombies.length = 0; for (const k in zombieEvents) delete zombieEvents[k]; for (const k in insideDue) delete insideDue[k]; }
function rosterEntries(info) { // the zombies that are still alive (the server keeps the dead ones)
  const dead = (G.view && G.view.zombiesDead) || [];
  return zsites()[info.key].zombies.map((e, i) => ({ e, i })).filter((o) => !dead.includes(o.e.id));
}
// the zombies that live inside the Hidden cave itself: they stand on cells of the cave plan and only wake while you are in that cave
function spawnInside(info) { // builds ONE missing zombie of that cave per call → how many are still missing afterwards
  const S = zsites()[info.key], dead = (G.view && G.view.zombiesDead) || [];
  let made = false, left = 0;
  for (const e of S.inside || []) {
    if (dead.includes(e.id) || zombies.some((q) => q.userData.id === e.id)) continue;
    const p = cavePoint(S.cave, e.cell); if (!p) continue; // (S.cave: the cave this site's zombies live in, BALANCE.sealedCave.sites)
    if (made) { left++; continue; }
    const z = createZombie(e.kind, e.id), ud = z.userData; made = true; ud.site = info.key; ud.inCave = S.cave; ud.role = "inside"; ud.state = "wander"; ud.home.set(p.x, 0, p.z);
    z.position.set(p.x, 0.02, p.z); z.rotation.y = Math.random() * 6.28; z.visible = false; scene.add(z); zombies.push(z);
  }
  return left;
}
// The boulders came down for good (terrain.js calls this): rumble, dust, a growl from inside, then the zombies come out one after another
function startZombieEvent(info, quiet) { // quiet: the server was already told (by the player who made the last blow)
  if (zombieEvents[info.key]) return;
  const now = performance.now(); zombieEvents[info.key] = { t0: now, info, growled: false };
  if (!quiet) send({ type: "action", action: { type: "zombie_event", site: info.key } });
  insideDue[info.key] = info; // (the ones inside the cave are built when you walk in)
  const m = info.mouth;
  for (let i = 0; i < 4; i++) setTimeout(() => { burst(m.x + (Math.random() - 0.5) * 4, m.h + 0.3, m.z + (Math.random() - 0.5) * 4, 0x9a9288, 14); }, i * 260);
  sfxCollapse(); shakeCamera(1.4, 0.45);
  if (performance.now() - lastStoneAt > 15000) showHint(B.sealedCave.text.opened); // (when the stones were just broken the server has already shown this very message at the last strike: not twice)
}
let lastStoneAt = -1e9;
let zombieEventAt = 0, zombieModelsReady = true; // (the zombie bodies have arrived: the escape does not start before, so the owner never gets ahead of the friend)
function updateZombieEvent(spawn = true) { // spawn false: the other computer runs the zombies, this one only hears the cave
  const nowE = performance.now(); if (nowE - zombieEventAt < 100) return; zombieEventAt = nowE; // (ten times a second is plenty: the roster is searched and arrays are built on every call)
  for (const key in zombieEvents) {
    const ev = zombieEvents[key]; if (ev.done) continue; // (it used to go on for the rest of the session: arrays built and the roster searched every frame)
    const t = (performance.now() - ev.t0) / 1000;
    if (!ev.growled && t > 0.9) { ev.growled = true; sfxZombieGrowlFar(ev.info.mouth); }
    let pending = 0;
    for (const { e, i } of rosterEntries(ev.info)) {
      if (zombies.some((q) => q.userData.id === e.id)) continue;
      if (t >= e.at) { if (spawn && zombieModelsReady) { const z = spawnZombie(e, ev.info, true, i); if (z) sfxZombieEmerge(z); } } else pending++;
    }
    if (!pending && t > 40) ev.done = true; // everyone is out (kept in the table so the same event cannot start again this session)
  }
}
const sealedHooks = {
  known(info) { sealedInfos[info.key] = info; },
  strike(w, last, remote) { // remote: the friend's blow (the hammer is theirs, the stone and the noise are shared)
    if (!remote || !player || Math.hypot(player.position.x - w.x, player.position.z - w.z) < 70) { sfxRockStrike(); burst(w.x, w.y, w.z, 0x8c8f90, last ? 20 : 12); shakeCamera(0.5, 0.2); }
    if (!remote) gear.breakUntil = performance.now() + (last ? 900 : B.sealedCave.strikeSecs * 1000 + 700);
    if (last) lastStoneAt = performance.now();
  },
  swing() { // the hammer goes up (terrain.js: the blow lands impactSecs later)
    const now = performance.now(); gear.breakAt = now; gear.breakUntil = now + B.sealedCave.strikeSecs * 1000 + 700;
    setTimeout(() => playNoiseBurst({ duration: 0.22, filterType: "bandpass", freq: 650, q: 0.7, gain: 0.22 }), B.sealedCave.impactSecs * 1000 - 170); // the whoosh of the hammer coming down
  },
  stop() { gear.breakUntil = Math.min(gear.breakUntil, performance.now() + 350); }, // you stepped away: the hammer comes down again
  fall(w) { if (player && Math.hypot(player.position.x - w.x, player.position.z - w.z) > 70) return; sfxRockFall(); burst(w.x, w.y + 0.2, w.z, 0x8c8f90, 8); shakeCamera(0.3, 0.12); },
  opened(info, first, byPartner) {
    if (!pairOn()) { if (first) startZombieEvent(info); return; }
    // two players: both computers show the cave opening; whoever made the last blow tells the server (it checks that they are there); the zombies are let out by the one that runs them
    if (!byPartner) send({ type: "action", action: { type: "zombie_event", site: info.key } });
    startZombieEvent(info, true);
  },
  restore(info, eventDone, late) { // a saved game where the cave is already open (late: the friend opened it and we only heard from the server)
    sealedInfos[info.key] = info;
    if (pairOn() && !simOwner()) return; // the friend's computer runs the zombies: they arrive here as news
    if (!eventDone) { startZombieEvent(info, !!late && pairOn()); return; }
    for (const { e, i } of rosterEntries(info)) spawnZombie(e, info, false, i);
    insideDue[info.key] = info;
  },
};
function shakeCamera(secs, mag) { // the camera shake of the game lasts 0.42 s: a longer rumble is a few of them in a row, fading
  const kick = (m) => { G.shakeUntil = performance.now() + 420; G.shakeMag = m; };
  kick(mag); for (let t = 0.4; t < secs; t += 0.4) setTimeout(() => kick(mag * (1 - t / secs)), t * 1000);
}

function damageZombie(z, amount, fromX, fromZ) {
  const ud = z.userData; if (ud.state === "dead") return;
  if (pairOn() && !simOwner()) { // the friend's computer runs this zombie: tell it, and show the blow here at once
    sendEvt("zh", { id: ud.id, a: amount, x: +fromX.toFixed(1), z: +fromZ.toFixed(1) });
    ud.hitFlash = 0.2; ud.localHitAt = performance.now(); floatText(ud.health - amount > 0 ? "-" + amount : "Down!", "#ff8a4a", z.position);
    return;
  }
  ud.health -= amount; ud.stunUntil = performance.now() + 380; ud.windupAt = 0; ud.hitFlash = 0.2;
  const dx = z.position.x - fromX, dz = z.position.z - fromZ, l = Math.hypot(dx, dz) || 1; z.position.x += dx / l * 0.55; z.position.z += dz / l * 0.55; // a short stagger back
  floatText(ud.health > 0 ? "-" + amount : "Down!", "#ff8a4a", z.position);
  if (ud.state === "emerge") { ud.state = "chase"; }
  if (ud.health <= 0) killZombie(z); else sfxZombieHurt(z);
}
function killZombie(z) {
  const ud = z.userData; ud.state = "dead"; ud.deadAt = performance.now(); ud.windupAt = 0; if (ud.bar) ud.bar.sprite.visible = false;
  if (ud.blindOn) { ud.blindOn = false; setZombieBlind(z, false); }
  if (!isRespawnId(ud.id)) send({ type: "action", action: { type: "zombie_dead", id: ud.id } }); // (a zombie that came back is not part of the saved roster)
  registerKill(); sfxZombieDie(z);
}
// Zombies do not stand inside each other: each one is pushed away from any zombie closer than ZOMBIE_GAP (they used to all walk to the same spot and pile up in one line).
const ZOMBIE_GAP = 1.15;
function zombieSeparate(z, dt) {
  const ud = z.userData, p = z.position; let pxs = 0, pzs = 0;
  for (const o of zombies) {
    if (o === z || o.userData.state === "dead" || o.userData.state === "emerge" || o.userData.inCave !== ud.inCave) continue;
    const sx = p.x - o.position.x, sz = p.z - o.position.z, d2 = sx * sx + sz * sz; if (d2 >= ZOMBIE_GAP * ZOMBIE_GAP) continue;
    if (d2 < 1e-4) { const a = Math.random() * 6.283; pxs += Math.cos(a); pzs += Math.sin(a); continue; } // exactly on top of each other: any direction
    const d = Math.sqrt(d2), k = (ZOMBIE_GAP - d) / ZOMBIE_GAP; pxs += sx / d * k; pzs += sz / d * k;
  }
  const m = Math.hypot(pxs, pzs); if (m < 1e-3) return;
  const step = Math.min(2.2 * dt, 0.12) * Math.min(1, m), ox = p.x, oz = p.z;
  p.x += pxs / m * step; p.z += pzs / m * step;
  if (ud.inCave) caveClamp(p, ox, oz); else { cliffClamp(p, ox, oz); hutCollide(p, 0.4); zoneCollide(p, ox, oz); if (islandHeight(p.x, p.z) < 0.3) { p.x = ox; p.z = oz; } }
}
function zombieStep(z, tx, tz, spd, dt) { // one step towards (tx, tz) under the same ground rules as the player: cliffs, huts, zone walls, the waterline, shelters
  const ud = z.userData, p = z.position, px = p.x, pz = p.z, dx = tx - px, dz = tz - pz, l = Math.hypot(dx, dz);
  if (l < 0.05) return 0;
  let a = Math.atan2(dx, dz) + ud.side; const step = spd * dt;
  p.x += Math.sin(a) * step; p.z += Math.cos(a) * step;
  if (ud.inCave) caveClamp(p, px, pz); // inside a cave the cave walls are the only limit
  else { cliffClamp(p, px, pz); hutCollide(p, 0.4); zoneCollide(p, px, pz); if (islandHeight(p.x, p.z) < 0.3) { p.x = px; p.z = pz; } } // never into the sea
  const moved = Math.hypot(p.x - px, p.z - pz);
  if (moved < step * 0.35) { ud.stuckT += dt; if (ud.stuckT > 0.45) { ud.side = (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 0.8); ud.sideUntil = performance.now() + 1100; ud.stuckT = 0; } }
  else ud.stuckT = 0;
  if (ud.side && performance.now() > (ud.sideUntil || 0)) ud.side = 0;
  return moved;
}
function animateZombiePrimitive(z, dt, moving, speedNow, now) {
  const ud = z.userData, r = ud.rig; ud.phase += dt * (moving ? 3.2 + speedNow * 1.8 : 1.3);
  const sw = moving ? Math.sin(ud.phase) : 0, bob = Math.abs(Math.sin(ud.phase));
  r.legs[0].hp.rotation.x = sw * 0.7 * Math.min(1, speedNow / 2); r.legs[1].hp.rotation.x = -sw * 0.7 * Math.min(1, speedNow / 2);
  r.legs[0].kn.rotation.x = Math.max(0, -sw) * 0.8; r.legs[1].kn.rotation.x = Math.max(0, sw) * 0.8;
  r.hips.position.y = 0.95 - (moving ? bob * 0.05 : 0.02 * Math.sin(ud.phase)); r.hips.rotation.z = moving ? Math.sin(ud.phase) * 0.06 : 0;
  let armUp = -1.15 + (moving ? Math.sin(ud.phase * 0.5) * 0.12 : Math.sin(ud.phase) * 0.06); // arms held out in front, swaying
  if (ud.windupAt) { const u = Math.min(1, (now - ud.windupAt) / 500); armUp = -1.15 - 1.2 * u; r.torso.rotation.x = 0.3 - 0.35 * u; r.head.rotation.x = 0.25 - 0.4 * u; }
  else { r.torso.rotation.x = 0.3 + (moving ? 0.08 : 0); r.head.rotation.x = 0.25 + Math.sin(ud.phase * 0.7) * 0.12; r.head.rotation.z = Math.sin(ud.phase * 0.4) * 0.14; }
  r.arms[0].sh.rotation.x = armUp; r.arms[1].sh.rotation.x = armUp * 0.92; r.arms[0].el.rotation.x = -0.45; r.arms[1].el.rotation.x = -0.5;
  r.arms[0].sh.rotation.z = 0.12; r.arms[1].sh.rotation.z = -0.12;
}
let builtSpotsKey = null, builtSpotsList = [];
function zombieDeadStep(z, i, now) { // fall over, lie there a while, then sink away
  const ud = z.userData, u = Math.min(1, (now - ud.deadAt) / 700); z.rotation.x = -Math.PI / 2 * (1 - Math.pow(1 - u, 2)); z.position.y = islandHeight(z.position.x, z.position.z) + 0.14 * u;
  if (now - ud.deadAt > 9000) { z.scale.multiplyScalar(0.96); if (z.scale.x < 0.1) { scene.remove(z); disposeZombieBody(z); zombies.splice(i, 1); } }
}
// The zombies the other computer runs: the same bodies and voices, gliding to the news about where they are (applyZombieSnapshot) instead of thinking for themselves.
function updateZombiePuppets(dt) {
  updateZombieEvent(false);
  if (pendingSnap.size) { const items = [...pendingSnap.values()]; pendingSnap.clear(); applyZombieSnapshot(items); } // zombies that could not be built yet: try again
  if (!zombies.length || !player) return;
  const now = performance.now(), inCave = !!G.inCave, k = 1 - Math.exp(-14 * dt);
  for (let i = zombies.length - 1; i >= 0; i--) {
    const z = zombies[i], ud = z.userData, isIn = !!ud.inCave;
    if (isIn && G.inCave !== ud.inCave) { z.visible = false; continue; }
    if (!isIn && inCave) continue;
    if (ud.state === "dead") { zombieDeadStep(z, i, now); continue; }
    const dist = Math.hypot(player.position.x - z.position.x, player.position.z - z.position.z);
    nearestThreatDist = Math.min(nearestThreatDist, dist); zombieNearDist = Math.min(zombieNearDist, dist);
    z.visible = isIn || dist < (PHONE ? 45 : 60); if (!z.visible) continue; updateZombieBar(z, dist);
    if (ud.hitFlash > 0) ud.hitFlash -= dt;
    const n = ud.net;
    if (n) {
      const ex = n.x - z.position.x, ez = n.z - z.position.z;
      if (Math.hypot(ex, ez) > 6) { z.position.x = n.x; z.position.z = n.z; } else { z.position.x += ex * k; z.position.z += ez * k; }
      z.rotation.y += wrapAngle(n.yaw - z.rotation.y) * Math.min(1, dt * 10);
    }
    z.position.y += (islandHeight(z.position.x, z.position.z) + 0.02 - z.position.y) * Math.min(1, dt * 12);
    const blind = !!(n && (n.fl & 4)) || now < (ud.blindUntil || 0);
    if (blind !== !!ud.blindOn) { ud.blindOn = blind; setZombieBlind(z, blind); }
    if (n && (n.fl & 2)) { if (!ud.windupAt) { ud.windupAt = now; if (Math.hypot(player.position.x - z.position.x, player.position.z - z.position.z) < 14) sfxZombieSnarl(z); } } else ud.windupAt = 0;
    const moving = !!(n && (n.fl & 1)) && !(n.fl & 8), spd = n ? n.sp : 0;
    animateZombie(z, dt, moving, moving ? spd : 0, now);
    if (ud.netState === 2 && now - ud.growlAt > 1500 + (ud.phase % 1) * 700) { ud.growlAt = now; sfxZombieGrowlAt(z, 0.85); }
    else if (ud.state === "chase" && !ud.sawAt) { ud.sawAt = now; if (now - ud.growlAt > 5000) { ud.growlAt = now; sfxZombieGrowlAt(z, 1); } }
    else if (ud.state !== "chase") { ud.sawAt = 0; if (!inCave && dist < 30 && now - ud.growlAt > 9000 + (ud.phase % 1) * 6000) { ud.growlAt = now; sfxZombieGrowlAt(z, 0.55); } }
  }
}
const TG_ME = { x: 0, z: 0, local: true, shelter: false }, TG_FRIEND = { x: 0, z: 0, local: false, shelter: false }; // who a zombie goes for (reused every frame)
// ── Hard: the zombies of an opened cave slowly come back (difficulty.js zombies.respawn) ──────────────────────────────────────────────────
// Only the computer that runs the zombies decides (so there are no duplicates); the friend is told ("zr") and builds the same one. A timer per cave only counts while somebody is in that cave or close to
// its mouth; a new zombie needs room under the caps (alive in total, alive in that cave) and a spot far enough from everybody in the cave. Its body, wake-up and attack are the existing inside-zombie code.
const RESPAWN_KINDS = [["walker", 0.6], ["runner", 0.25], ["heavy", 0.15]];
function respawnKind() { let r = Math.random(); for (const [k, w] of RESPAWN_KINDS) { if ((r -= w) < 0) return k; } return "walker"; }
function standInCave(kind, id, key, cave, x, z, yaw) { // one zombie of the inside kind, standing at (x, z) of that cave
  const q = createZombie(kind, id), ud = q.userData; ud.site = key; ud.inCave = cave; ud.role = "inside"; ud.state = "wander"; ud.home.set(x, 0, z);
  q.position.set(x, 0.02, z); q.rotation.y = yaw; q.visible = false; scene.add(q); zombies.push(q); return q;
}
function buildRespawned(d) { // the friend's computer: the same zombie, from its birth announcement
  if (typeof d.id !== "string" || !isRespawnId(d.id) || zombieById(d.id) || typeof d.key !== "string" || !B.sealedCave.sites[d.key] || !["walker", "runner", "heavy"].includes(d.kind) || !Number.isFinite(d.x) || !Number.isFinite(d.z)) return;
  standInCave(d.kind, d.id, d.key, B.sealedCave.sites[d.key].cave, d.x, d.z, 0); respawnSeq = Math.max(respawnSeq, +d.id.slice(1));
}
function tickRespawn(dt) {
  const set = zombieSettingsFor((G.view && G.view.map) || G.map, G.difficulty).respawn, v = G.view; if (!set || !set.enabled || !v || !player) return;
  const partner = partnerPos(), flags = { sealed: v.sealedOpen, hidden: v.hiddenOpen };
  let alive = 0; for (const q of zombies) if (q.userData.state !== "dead") alive++;
  for (const key in sealedInfos) {
    if (!flags[key]) continue; // the cave has not been opened: nothing inside has been woken
    const site = B.sealedCave.sites[key], cave = site.cave, info = sealedInfos[key];
    const here = G.inCave === cave, friendHere = !!partner && partner.c === cave;
    const near = here || friendHere || (!G.inCave && Math.hypot(player.position.x - info.mouth.x, player.position.z - info.mouth.z) < set.nearRadius) || (!!partner && partner.c === "" && Math.hypot(partner.x - info.mouth.x, partner.z - info.mouth.z) < set.nearRadius);
    if (!near) continue; // (the timer waits while nobody is near)
    respawnClock[key] = (respawnClock[key] || 0) + dt; if (respawnClock[key] < set.intervalSec) continue;
    let inCave = 0; for (const q of zombies) if (q.userData.site === key && q.userData.state !== "dead") inCave++;
    if (alive >= set.maxAlive || inCave >= set.perCaveCap) { respawnClock[key] = set.intervalSec; continue; } // (full: try again as soon as one dies)
    let spot = null;
    for (let t = 0; t < 12 && !spot; t++) {
      const p = randomCavePoint(cave); if (!p) break;
      const far = (here ? Math.hypot(player.position.x - p.x, player.position.z - p.z) : Infinity) >= set.minDistFromPlayer && (friendHere ? Math.hypot(partner.x - p.x, partner.z - p.z) : Infinity) >= set.minDistFromPlayer;
      if (far) spot = p;
    }
    if (!spot) continue; // (nowhere far enough from you: try again next frame)
    respawnClock[key] = 0; const id = "r" + (++respawnSeq), kind = respawnKind(); alive++;
    standInCave(kind, id, key, cave, spot.x, spot.z, Math.random() * 6.28);
    sendEvt("zr", { id, key, kind, x: +spot.x.toFixed(2), z: +spot.z.toFixed(2) });
  }
}
function updateZombies(dt) {
  const puppet = pairOn() && !simOwner();
  if (puppet !== zombiesPuppet) { zombiesPuppet = puppet; if (!puppet) adoptZombies(); }
  if (puppet) { updateZombiePuppets(dt); return; }
  updateZombieEvent();
  const partner = partnerPos(); // the friend (when they are in the game): the zombies go for whoever of the two is nearer
  tickRespawn(dt);
  for (const key in insideDue) { const cave = B.sealedCave.sites[key].cave; if ((G.inCave === cave || (partner && partner.c === cave)) && spawnInside(insideDue[key]) === 0) delete insideDue[key]; } // one per frame while somebody is in that cave
  if (!zombies.length || !player) return;
  const v = G.view, now = performance.now(), sc = B.sealedCave, mult = LEVEL_SPEED[G.level] || 1, inCave = !!G.inCave;
  const builtIds = (v && v.shelters) || [], builtKey = builtIds.join(",");
  if (builtKey !== builtSpotsKey) { builtSpotsKey = builtKey; builtSpotsList = campSpots.filter((s) => builtIds.includes(s.id)); } // (rebuilt only when a shelter is added, not every frame)
  const builtSpots = builtSpotsList;
  let inShelter = false; for (const spot of builtSpots) if (player.position.distanceTo(spot.pos) < SAFE_RADIUS) { inShelter = true; break; }
  let friendShelter = false; if (partner) for (const spot of builtSpots) if (Math.hypot(spot.pos.x - partner.x, spot.pos.z - partner.z) < SAFE_RADIUS) { friendShelter = true; break; }
  TG_ME.shelter = inShelter; TG_FRIEND.shelter = friendShelter;
  const seen = PHONE ? 45 : 60;
  for (let i = zombies.length - 1; i >= 0; i--) {
    const z = zombies[i], ud = z.userData, isIn = !!ud.inCave, place = ud.inCave || "";
    const mine = (G.inCave || "") === place, theirs = !!partner && partner.c === place; // who is in the place where this zombie is
    if (!mine && !theirs) { if (isIn) z.visible = false; continue; } // a zombie inside a cave sleeps unless somebody is in that cave, and the ones outside stand still while everybody is underground
    if (ud.state === "dead") { zombieDeadStep(z, i, now); continue; }
    const dLocal = mine ? Math.hypot(player.position.x - z.position.x, player.position.z - z.position.z) : Infinity;
    let tg = null, dist = Infinity;
    if (mine) { TG_ME.x = player.position.x; TG_ME.z = player.position.z; tg = TG_ME; dist = dLocal; }
    if (theirs) { const dp = Math.hypot(partner.x - z.position.x, partner.z - z.position.z); if (dp < dist) { TG_FRIEND.x = partner.x; TG_FRIEND.z = partner.z; tg = TG_FRIEND; dist = dp; } }
    const inShelter = tg.shelter, dx = tg.x - z.position.x, dz = tg.z - z.position.z; // (from here on: the one it goes for)
    if (mine) { nearestThreatDist = Math.min(nearestThreatDist, dLocal); zombieNearDist = Math.min(zombieNearDist, dLocal); }
    z.visible = mine && (isIn || dLocal < seen);
    if (!z.visible && !(theirs && dist < seen)) continue; // far zombies are neither drawn nor animated (the skinned bodies are the costly part)
    if (z.visible) updateZombieBar(z, dLocal);
    if (ud.hitFlash > 0) ud.hitFlash -= dt;
    if (ud.state === "emerge") { // the scripted walk out of the cave mouth
      // it walks out at the pace of its own walk cycle (it used to cover the distance faster than its legs moved, so it slid) and sets off gently instead of at full speed from the first frame
      const v = ud.speed * Math.min(1, 0.4 + ud.emD * 0.5); ud.emD = Math.min(ud.emLen, ud.emD + v * dt);
      const u = ud.emD / ud.emLen, x = ud.from.x + (ud.to.x - ud.from.x) * u, zz = ud.from.z + (ud.to.z - ud.from.z) * u;
      z.position.set(x, islandHeight(x, zz) + 0.02, zz); z.rotation.y = Math.atan2(ud.to.x - ud.from.x, ud.to.z - ud.from.z);
      animateZombie(z, dt, true, v, now); ud.netMoving = true; ud.netSpd = v;
      if (z.visible && now - ud.growlAt > 1500 + (ud.phase % 1) * 700) { ud.growlAt = now; sfxZombieGrowlAt(z, 0.85); } // it groans all the way out (one at a time across the whole crowd, see zombieSoundAt)
      if (u >= 1) ud.state = "wander"; // (one that sees you still turns on you at once: the detection below)
      continue;
    }
    if (ud.blindOn && now >= ud.blindUntil) { ud.blindOn = false; setZombieBlind(z, false); } // it can see again
    if (now < ud.stunUntil) { animateZombie(z, dt, false, 0, now); ud.netMoving = false; ud.netSpd = 0; continue; }
    if (now < (ud.blindUntil || 0)) { // blinded by the spray: it cannot see you, so it stumbles about, never follows and never bites until it recovers
      ud.windupAt = 0; if (ud.state === "chase") { ud.state = "wander"; ud.target = null; }
      if (!ud.target || now > ud.nextWanderAt) { const a = Math.random() * 6.28, r = 1.5 + Math.random() * 3; ud.target = new THREE.Vector3(z.position.x + Math.cos(a) * r, 0, z.position.z + Math.sin(a) * r); ud.nextWanderAt = now + 1200 + Math.random() * 1800; }
      const bs = ud.speed * 0.4; zombieStep(z, ud.target.x, ud.target.z, bs, dt);
      z.rotation.y += (wrapAngle(Math.atan2(ud.target.x - z.position.x, ud.target.z - z.position.z) - z.rotation.y)) * Math.min(1, dt * 3);
      z.position.y += (islandHeight(z.position.x, z.position.z) + 0.02 - z.position.y) * Math.min(1, dt * 12);
      animateZombie(z, dt, true, bs, now); ud.netMoving = true; ud.netSpd = bs; continue;
    }
    const detect = isIn ? 13 : sc.detect * (v && v.isNight ? 1.15 : 1), homeD = Math.hypot(z.position.x - ud.home.x, z.position.z - ud.home.z);
    if (ud.state === "wander" && dist < detect && !inShelter && !(!ud.dispersing && ud.role !== "chase" && homeD > sc.giveUp)) { ud.state = "chase"; ud.sawAt = now; if (z.visible && now - ud.growlAt > 5000) { ud.growlAt = now; sfxZombieGrowlAt(z, 1); } }
    if (ud.state === "chase" && (dist > sc.giveUp || (inShelter && now - (ud.shelterSince = ud.shelterSince || now) > 6000))) { ud.state = "wander"; ud.shelterSince = 0; if (ud.role === "chase") ud.home.copy(z.position); }
    if (!inShelter) ud.shelterSince = 0;
    let moving = false, spd = 0;
    if (ud.state === "chase") {
      if (dist > 1.5 && !ud.windupAt) {
        spd = ud.speed * mult; let ax = tg.x, az = tg.z;
        if (dist > 3.5) { // far away each zombie comes in from its own side (its own angle round the player), so they fan out and surround instead of marching in one line
          if (ud.flank === undefined) ud.flank = Math.random() * 6.283;
          const off = Math.min(7, (dist - 3) * 0.45); ax += Math.cos(ud.flank) * off; az += Math.sin(ud.flank) * off;
        }
        zombieStep(z, ax, az, spd, dt); moving = true;
      }
      zombieSeparate(z, dt);
      for (const spot of builtSpots) { const fx = z.position.x - spot.pos.x, fz = z.position.z - spot.pos.z, d = Math.hypot(fx, fz); if (d < SAFE_RADIUS && d > 1e-3) { z.position.x = spot.pos.x + fx / d * SAFE_RADIUS; z.position.z = spot.pos.z + fz / d * SAFE_RADIUS; } } // never into a shelter
      z.rotation.y += (wrapAngle(Math.atan2(dx, dz) - z.rotation.y)) * Math.min(1, dt * 7);
      tickZombieAttack(z, dist, inShelter, now, tg);
    } else { // wander near home, slowly, with pauses
      if (ud.dispersing) { // just out of the cave: straight to its own spot in the forest first
        if (homeD < 4) { ud.dispersing = false; ud.target = null; ud.nextWanderAt = 0; }
        else if (ud.target !== ud.home) { ud.target = ud.home; ud.nextWanderAt = now + 1e9; }
      }
      if (!ud.target || now > ud.nextWanderAt) {
        if (Math.random() < 0.4) { ud.target = null; ud.nextWanderAt = now + 1500 + Math.random() * 3500; }
        else { const a = Math.random() * 6.28, r = 2 + Math.random() * 6; ud.target = new THREE.Vector3(ud.home.x + Math.cos(a) * r, 0, ud.home.z + Math.sin(a) * r); ud.nextWanderAt = now + 3500 + Math.random() * 4500; }
      }
      if (ud.target && Math.hypot(ud.target.x - z.position.x, ud.target.z - z.position.z) > 0.8) {
        spd = ud.speed * (ud.dispersing ? 0.8 : 0.42); zombieStep(z, ud.target.x, ud.target.z, spd, dt); moving = true;
        z.rotation.y += (wrapAngle(Math.atan2(ud.target.x - z.position.x, ud.target.z - z.position.z) - z.rotation.y)) * Math.min(1, dt * 4);
        if (!ud.dispersing && homeD > sc.giveUp * 0.6) ud.target = null; // drifted too far: next time pick a spot near home again
      }
    }
    if (ud.state !== "chase") zombieSeparate(z, dt); // (wandering ones keep their distance too)
    z.position.y += (islandHeight(z.position.x, z.position.z) + 0.02 - z.position.y) * Math.min(1, dt * 12);
    animateZombie(z, dt, moving, spd, now); ud.netMoving = moving; ud.netSpd = spd;
    if (z.visible && !inCave && ud.state === "wander" && dLocal < 30 && now - ud.growlAt > 9000 + (ud.phase % 1) * 6000) { ud.growlAt = now; sfxZombieGrowlAt(z, 0.55); } // an occasional groan, never a constant one
  }
  if (pairOn()) sendZombieSnapshot(now); // (the friend's computer shows them)
}
function tickZombieAttack(z, dist, inShelter, now, tg) { // tg: who it goes for ({ x, z, local })
  const ud = z.userData;
  if (ud.windupAt) {
    if (inShelter || dist > 3.2) { ud.windupAt = 0; return; }
    if (now - ud.windupAt >= 500) {
      ud.windupAt = 0; ud.nextAttackAt = now + 1900;
      if (dist < 2.3 && !solidBetween(z.position.x, z.position.z, tg.x, tg.z)) { // a wall or a locked door in the way: the swing hits nothing
        let amount = ud.bite[0] + Math.random() * (ud.bite[1] - ud.bite[0]); if (G.level === 1) amount *= B.calmShoresDamageMult;
        if (tg.local) sendDamage("zombie", z.position, amount);
        else sendEvt("zbite", { a: +amount.toFixed(1), x: +z.position.x.toFixed(1), z: +z.position.z.toFixed(1) }); // the friend is bitten: their computer takes the damage
      }
    }
    return;
  }
  if (dist < 1.9 && !inShelter && now >= ud.nextAttackAt && !(now < ud.stunUntil)) { ud.windupAt = now; if (z.visible && (tg.local !== false || Math.hypot(player.position.x - z.position.x, player.position.z - z.position.z) < 14)) sfxZombieSnarl(z); }
}

// Sounds (all made in the browser, nothing to download): rock strikes and falls, the collapse, and the zombies. One growl per zombie per few seconds, so it never turns into a drone.
function sfxRockStrike() {
  playNoiseBurst({ duration: 0.05, filterType: "highpass", freq: 2600, q: 0.8, gain: 0.5 }); playNoiseBurst({ duration: 0.18, filterType: "bandpass", freq: 700, q: 1, gain: 0.45 });
  playTone({ freq: 120, type: "sine", duration: 0.22, gain: 0.35, slideTo: 55 });
  setTimeout(() => playNoiseBurst({ duration: 0.12, filterType: "bandpass", freq: 1800, q: 3, gain: 0.2 }), 70); // a stone clack
}
function sfxRockFall() { playNoiseBurst({ duration: 0.35, filterType: "lowpass", freq: 500, q: 0.6, gain: 0.5 }); playTone({ freq: 70, type: "sine", duration: 0.3, gain: 0.4, slideTo: 38 }); }
function sfxCollapse() { // the rumble when the last rock goes: low noise and thumps only (a pitched tone sliding down sounds like a whistle)
  playNoiseBurst({ duration: 2.0, filterType: "lowpass", freq: 240, q: 0.5, gain: 0.4 });
  for (let i = 0; i < 5; i++) setTimeout(() => playNoiseBurst({ duration: 0.3, filterType: "lowpass", freq: 380 - i * 30, q: 0.5, gain: 0.3 }), 150 + i * 230);
}
function sfxZombieGrowlFar(mouth) {
  if (creatureHush()) return; // from deep inside the cave: a long growl, muffled by the rock
  if (mouth) voiceAt(mouth.x, mouth.z, "growl", 1, 900);
}
let zombieSoundAt = 0;
function panBus(x, z) { // a stereo panner at the world spot (x, z), seen from where the player looks, and the distance to it
  if (!actx || !player) return null;
  const dx = x - player.position.x, dz = z - player.position.z, d = Math.hypot(dx, dz) || 1;
  const rel = Math.atan2(dx * Math.cos(G.yaw) - dz * Math.sin(G.yaw), dx * Math.sin(G.yaw) + dz * Math.cos(G.yaw));
  const pn = actx.createStereoPanner(); pn.pan.value = Math.max(-1, Math.min(1, Math.sin(rel) * 0.95)); pn.connect(creatureBus || masterGain);
  setTimeout(() => { try { pn.disconnect(); } catch { /* gone already */ } }, 6000); // (a voice lasts 3.6 s at most: the panner must not stay in the audio graph for ever)
  return { pn, d };
}
function zombieBus(z) { // panned to where the zombie is, quieter with distance
  const b = panBus(z.position.x, z.position.z); if (!b) return null;
  const vol = Math.max(0, 1 - b.d / 38); if (vol < 0.05) { try { b.pn.disconnect(); } catch { /* gone */ } return null; } // (silent from about 38 m on)
  return { pn: b.pn, vol };
}
function voiceAt(x, z, kind, vol, muffle) { // a zombie voice from a spot in the world, quieter with distance (audible up to about 80 m)
  const b = panBus(x, z); if (!b) return;
  zombieVoice(actx, b.pn, sharedNoise(), kind, Math.min(1.3, vol * Math.max(0.08, 1 - b.d / 80)), actx.currentTime, muffle || 0);
}
function sfxZombieEmerge(z) {
  if (creatureHush()) return; // a zombie coming out of the dark: a long, deep, snarling growl
  const b = zombieBus(z); if (!b) return; zombieVoice(actx, b.pn, sharedNoise(), "growl", Math.min(1.3, b.vol * 1.2));
}
function sfxZombieGrowlAt(z, intensity, force) {
  if (creatureHush()) return;
  const now = performance.now(); if (!force && now - zombieSoundAt < 1700) return; zombieSoundAt = now; // overlapping voices from a crowd would just be a mush: one at a time, with a breath between
  const b = zombieBus(z); if (!b) return; zombieVoice(actx, b.pn, sharedNoise(), "groan", Math.min(1.3, intensity * b.vol * 1.1));
}
function sfxZombieSnarl(z) {
  if (creatureHush()) return; // the short, sharp snarl of a bite starting (the same voice, cut short)
  const now = performance.now(); if (now - zombieSoundAt < 1100) return; zombieSoundAt = now;
  const b = zombieBus(z); if (b) zombieVoice(actx, b.pn, sharedNoise(), "snarl", Math.min(1.3, b.vol * 1.1));
}
function sfxZombieHurt(z) { if (creatureHush()) return; const b = zombieBus(z); if (b) zombieVoice(actx, b.pn, sharedNoise(), "hurt", b.vol); }
function sfxZombieDie(z) { if (creatureHush()) return; const b = zombieBus(z); if (b) zombieVoice(actx, b.pn, sharedNoise(), "die", b.vol); }
// The zombies behind the stones: while a cave is still sealed you hear them from the outside (muffled by the rock): screams and growls from inside every few seconds when you
// are near, and much more often, and louder, while you are breaking the stones (they know you are there).
const caveCry = {};
function updateCaveCries() {
  if (!actx || !player || G.inCave || !G.view) return;
  const now = performance.now();
  for (const key of ["sealed", "hidden"]) {
    const en = ZN.entrances.find((e) => e.key === key); if (!en || G.view[key + "Open"]) continue; // (no such cave on this map, or its zombies are out)
    const d = Math.hypot(player.position.x - en.x, player.position.z - en.z); if (d > 80) continue;
    const breaking = now < gear.breakUntil && d < 16;
    if (breaking && (caveCry[key] || 0) - now > 2200) caveCry[key] = now + 300 + Math.random() * 1200; // the first blow: they answer at once, not after the quiet spell that was running
    if (now < (caveCry[key] || 0)) continue;
    caveCry[key] = now + (breaking ? 1300 + Math.random() * 1500 : 4500 + Math.random() * 6500);
    voiceAt(en.x - en.outX * 1.8, en.z - en.outZ * 1.8, Math.random() < (breaking ? 0.55 : 0.4) ? "cry" : "groan", breaking ? 1.25 : 1, 700);
  }
}

function updateCreatures(dt) {
  const v = G.view;
  const isNight = v ? v.isNight : false;
  const weather = v ? v.weather : "clear";
  const puppet = pairOn() && !simOwner(); // the other computer runs the creatures: here they are only shown
  if (puppet) {
    G.prevWeather = weather;
    getCreatureGlowMat().opacity = isNight ? B.creatureGlow.nightOpacity : B.creatureGlow.dayOpacity;
    const nowP = performance.now(); for (const c of creatures) glideMob(c, dt, nowP, false);
    return;
  }
  if (G.prevWeather === "storm" && weather !== "storm") {
    const now0 = performance.now();
    for (const c of creatures) {
      c.userData.retreatUntil = now0 + 1800;
    }
  }
  G.prevWeather = weather;
  const friend = pairOn() ? partnerPos() : null, friendOut = !!friend && friend.c === "", meOut = !G.inCave;
  if (isNight && (meOut || friendOut)) spawnCreatures(friendOut ? friend : null); else if (!isNight) despawnCreatures();
  if (!creatures.length) { if (pairOn()) sendMobSnapshot(performance.now()); return; }
  const builtIds = (v && v.shelters) || [];
  const builtSpots = campSpots.filter((s) => builtIds.includes(s.id));
  let playerInShelter = false;
  for (const spot of builtSpots) if (player.position.distanceTo(spot.pos) < SAFE_RADIUS) { playerInShelter = true; break; }
  TG_ME.shelter = playerInShelter; TG_FRIEND.shelter = !!friend && shelterNear(builtSpots, friend.x, friend.z);
  const speedMult = LEVEL_SPEED[G.level] || 1;
  const now = performance.now();
  getCreatureGlowMat().opacity = isNight ? B.creatureGlow.nightOpacity : B.creatureGlow.dayOpacity;
  for (let i = creatures.length - 1; i >= 0; i--) {
    const c = creatures[i];
    if (!meOut && !friendOut) break; // everybody is underground: nothing hunts
    let tg = mobTarget(c.position, meOut, friendOut ? friend : null);
    const hunted = c.userData.hunts === "friend" ? (friendOut ? friend : null) : (meOut ? player.position : null) || (friendOut ? friend : null); // the player whose spot it is kept near
    const toPlayer = new THREE.Vector3(tg.x - c.position.x, 0, tg.z - c.position.z);
    let dist = toPlayer.length();
    if (hunted && Math.hypot(hunted.x - c.position.x, hunted.z - c.position.z) > B.map.creatureLeash) { placeCreatureNear(c, hunted); c.userData.warned = false; tg = mobTarget(c.position, meOut, friendOut ? friend : null); toPlayer.set(tg.x - c.position.x, 0, tg.z - c.position.z); dist = toPlayer.length(); } // outran it on the big map: it turns up again near you
    const playerInShelter = tg.shelter;
    if (meOut) { const dMe = Math.hypot(player.position.x - c.position.x, player.position.z - c.position.z); nearestThreatDist = Math.min(nearestThreatDist, dMe); if (!c.userData.warned && dMe < B.radar.warnGrowlRange) { c.userData.warned = true; sfxGrowlAt(c, 0.85); } } // short warning before it ever strikes
    if (c.userData.retreatUntil && now < c.userData.retreatUntil) {
      const away = toPlayer.clone().negate();
      if (away.lengthSq() > 0.001) { away.normalize(); c.position.addScaledVector(away, (c.userData.speed || 2) * 1.8 * dt); }
      c.scale.multiplyScalar(0.97);
      c.position.y = islandHeight(c.position.x, c.position.z) + 0.02;
      if (c.scale.x < 0.05) { scene.remove(c); creatures.splice(i, 1); }
      continue;
    }
    const disengaged = c.userData.disengageUntil && now < c.userData.disengageUntil;
    if (disengaged) {
      let nearestSpot = null, nsd = Infinity;
      for (const spot of builtSpots) { const d2 = c.position.distanceTo(spot.pos); if (d2 < nsd) { nsd = d2; nearestSpot = spot; } }
      if (nearestSpot) {
        const away = new THREE.Vector3(c.position.x - nearestSpot.pos.x, 0, c.position.z - nearestSpot.pos.z);
        if (away.lengthSq() > 0.001) { away.normalize(); c.position.addScaledVector(away, c.userData.speed * 0.6 * dt); }
      }
    } else {
      if (c.userData.disengageUntil) c.userData.disengageUntil = 0;
      if (dist < 20 && dist > 0.6 && !c.userData.windupAt) {
        toPlayer.normalize();
        c.position.addScaledVector(toPlayer, c.userData.speed * speedMult * dt);
      }
    }
    let blocked = false;
    for (const spot of builtSpots) {
      const fromSpot = new THREE.Vector3(c.position.x - spot.pos.x, 0, c.position.z - spot.pos.z);
      const dSpot = fromSpot.length();
      if (dSpot < SAFE_RADIUS) {
        fromSpot.normalize();
        c.position.x = spot.pos.x + fromSpot.x * SAFE_RADIUS;
        c.position.z = spot.pos.z + fromSpot.z * SAFE_RADIUS;
        blocked = true;
      }
    }
    if (blocked && playerInShelter && !disengaged) {
      c.userData.blockedTimer = (c.userData.blockedTimer || 0) + dt;
      if (c.userData.blockedTimer >= 8) {
        c.userData.disengageUntil = now + 12000 + Math.random() * 8000;
        c.userData.blockedTimer = 0;
      }
    } else if (!blocked) {
      c.userData.blockedTimer = 0;
    }
    c.position.y = islandHeight(c.position.x, c.position.z) + 0.02;
    c.lookAt(tg.x, c.position.y, tg.z);
    const moving = disengaged ? true : (dist < 20 && dist > 0.6 && !c.userData.windupAt); c.userData.netMoving = moving;
    animateCreatureBob(c, dt, moving);
    tickAttack(c, dist, playerInShelter, now, tg);
  }
  if (pairOn()) sendMobSnapshot(now); // (the friend's computer shows them)
}

// Which weapon is in hand. With both, the player picks with [X] (G.weapon); with only one it is that one.
function ownedWeapons(v) {
  const o = [];
  if (v && v.hasGun) o.push("gun");
  if (v && v.hasSpear) o.push("spear");
  if (v && v.hasShotgun) o.push("shotgun");
  if (G.hasBane) o.push("bane"); // the Warden's Bane (public/js/entities/warden.js)
  return o;
}
function activeWeapon(v) {
  const o = ownedWeapons(v);
  if (G.holstered) return null; // put away with [H]: hands free, nothing to attack with
  return !o.length ? null : o.includes(G.weapon) ? G.weapon : o[0];
}
const WEAPON_NAMES = { gun: "\u{1F52B} Flare Gun", shotgun: "\u{1F4A5} Shotgun", spear: "\u{1F5E1} Spear", bane: "\u2694 Warden's Bane" };
// [H] puts the weapon in the hand into the rucksack (or draws it again), [J] does the same for the torch.
function toggleHolster() {
  const v = G.view, o = ownedWeapons(v);
  if (!v || !o.length || G.paused || G.sitting || gear.swap) return;
  G.holstered = !G.holstered;
  if (!G.holstered && !o.includes(G.weapon)) G.weapon = o[0];
  playTone({ freq: G.holstered ? 420 : 560, type: "triangle", duration: 0.08, gain: 0.2, slideTo: G.holstered ? 300 : 760 });
  showHint(G.holstered ? "Weapon put away \u2014 [H] to draw" : WEAPON_NAMES[activeWeapon(v)] + " in hand");
}
let lastSprayAt = 0;
function useSpray() { // key R: blind the zombies in the cone in front of you (BALANCE.spray); the server keeps the charges
  const v = G.view; if (!v || v.gameOver || G.spectator || !player) return;
  const S = B.spray, now = performance.now();
  if (!v.sprayTaken) { pushToast(S.text.noneYet, true); sfxDenied(); return; }
  if (!(v.sprays > 0)) { pushToast(S.text.none, true); sfxDenied(); return; }
  if (now - lastSprayAt < S.cooldownSecs * 1000) return;
  lastSprayAt = now;
  send({ type: "action", action: { type: "use_spray" } });
  const fx = Math.sin(G.yaw), fz = Math.cos(G.yaw), cosMin = Math.cos(S.halfAngle * Math.PI / 180);
  let hit = 0;
  for (const z of zombies) {
    const ud = z.userData; if (ud.state === "dead" || (ud.inCave || null) !== (G.inCave || null)) continue; // only the zombies in the place you are in
    const dx = z.position.x - player.position.x, dz = z.position.z - player.position.z, d = Math.hypot(dx, dz);
    if (d > S.range || d < 0.001 || (dx * fx + dz * fz) / d < cosMin) continue;
    ud.blindUntil = now + S.blindSecs * 1000; ud.windupAt = 0; ud.blindOn = true; setZombieBlind(z, true); floatText("Blind!", "#cfe8ff", z.position); hit++; if (pairOn() && !simOwner()) sendEvt("zb", { id: ud.id, ms: S.blindSecs * 1000 }); // (white eyes while it is blind)
  }
  burst(player.position.x + fx * 2, player.position.y + 1.2, player.position.z + fz * 2, 0xdfe8ff, 18);
  playNoiseBurst({ duration: 0.55, filterType: "highpass", freq: 3200, q: 0.7, gain: 0.25 });
  pushToast(hit ? S.text.used : S.text.missed, true);
}
function useMedkit() { // key G: heal with a medkit from the backpack
  const v = G.view; if (!v || v.gameOver) return;
  if (!(v.medkits > 0)) { pushToast(B.caves.text.medkitNone, true); sfxDenied(); return; }
  if (v.health >= 100) { pushToast(B.caves.text.medkitFull, true); return; }
  send({ type: "action", action: { type: "use_medkit" } }); pushToast(B.caves.text.medkitUsed, true); playTone({ freq: 520, type: "triangle", duration: 0.3, gain: 0.25, slideTo: 880 });
}
// ── Big map: key M, or click the minimap ───────────────────────────────────────────────────────────────────────
const bigEl = document.getElementById("bigmap"), bigCv = document.getElementById("bigmapCanvas"), bigCtx = bigCv ? bigCv.getContext("2d") : null;
let bigTerrain = null;
function buildBigTerrain() { // the whole island painted once (height shading + the same ground colours as the world)
  const N = 400, cv = document.createElement("canvas"); cv.width = cv.height = N; const forest = G.map !== "ruins";
  const c = cv.getContext("2d"), img = c.createImageData(N, N), half = 75 * MAP_S, sv = G.inCave; G.inCave = null;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i / (N - 1) - 0.5) * 2 * half, z = (j / (N - 1) - 0.5) * 2 * half, h = islandHeight(x, z), o = (j * N + i) * 4;
    let r, g, b;
    if (h < -0.2) { const d = Math.min(1, (-0.2 - h) / 1.4); r = 26 - 10 * d; g = 86 - 24 * d; b = 128 - 24 * d; }
    else { const col = terrainColor(G.map, h, x, z), sh = THREE.MathUtils.clamp(1 + (islandHeight(x - 2, z - 2) - islandHeight(x + 2, z + 2)) * 0.11, 0.72, 1.3); r = Math.min(255, col.r * 255 * sh); g = Math.min(255, col.g * 255 * sh); b = Math.min(255, col.b * 255 * sh); }
    if (forest && h > 0.9 && pathFactor(x, z) < 0.15) { // forest floor: mottled canopy light and shade, a little greener
      const n1 = Math.sin(i * 0.9 + Math.sin(j * 0.7) * 2) * Math.sin(j * 0.8 + Math.cos(i * 0.6) * 2), n2 = Math.sin(i * 2.3 + j * 1.7) * Math.sin(j * 2.1 - i * 1.3), k = 0.82 + 0.16 * n1 + 0.08 * n2;
      r = r * k * 0.9; g = g * (k + 0.06); b = b * k * 0.85;
    }
    img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  if (forest) { // treetops: small round crowns scattered over the land, away from the dirt tracks
    let sd = 12345; const rnd = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
    for (let t = 0; t < 3800; t++) {
      const i = rnd() * N, j = rnd() * N, x = (i / (N - 1) - 0.5) * 2 * half, z = (j / (N - 1) - 0.5) * 2 * half;
      if (islandHeight(x, z) < 1.1 || pathFactor(x, z) > 0.12) continue;
      const rad = 2 + rnd() * 2.2, tone = rnd();
      c.fillStyle = "rgba(8,22,8,0.35)"; c.beginPath(); c.arc(i + 1, j + 1.5, rad, 0, 6.283); c.fill();
      c.fillStyle = "rgb(" + (24 + tone * 22) + "," + (62 + tone * 40) + "," + (22 + tone * 14) + ")"; c.beginPath(); c.arc(i, j, rad, 0, 6.283); c.fill();
      c.fillStyle = "rgba(150,200,90,0.28)"; c.beginPath(); c.arc(i - rad * 0.3, j - rad * 0.3, rad * 0.5, 0, 6.283); c.fill();
    }
  }
  G.inCave = sv; bigTerrain = cv;
}
let _lblRects = []; // labels already placed on the big map this frame (cleared at the start of drawBigMap)
const labelFree = (rects, r) => !rects.some((o) => r.x0 < o.x1 && r.x1 > o.x0 && r.y0 < o.y1 && r.y1 > o.y0);
function mapLabel(ctx, text, x, y, color) { // a name under its icon; if it would cover another name it moves above / further away, and is skipped when there is no room
  ctx.font = "bold 15px ui-sans-serif, system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "top";
  const w = ctx.measureText(text).width + 4, h = 17; let ty = null;
  for (const t of [y, y - 30, y + 18, y - 48]) { const r = { x0: x - w / 2, x1: x + w / 2, y0: t, y1: t + h }; if (labelFree(_lblRects, r)) { ty = t; _lblRects.push(r); break; } }
  if (ty === null) return;
  ctx.lineWidth = 4; ctx.strokeStyle = "rgba(0,0,0,0.85)"; ctx.fillStyle = color || "#fff3d2"; ctx.strokeText(text, x, ty); ctx.fillText(text, x, ty);
}
function drawBigMap() {
  if (!bigCtx || !player) return;
  const ctx = bigCtx, W = bigCv.width, px = player.position.x, pz = player.position.z;
  const arrow = (x, y) => { ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI - G.yaw); ctx.fillStyle = "#c8fa4b"; ctx.strokeStyle = "rgba(0,0,0,0.8)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(9, 10); ctx.lineTo(-9, 10); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore(); };
  ctx.clearRect(0, 0, W, W); _lblRects = [];
  if (G.inCave) { // underground: the plan of the cave you are in
    const def = CAVE.current; ctx.fillStyle = "#120d09"; ctx.fillRect(0, 0, W, W); if (!def) return;
    const cs = W / Math.max(def.g.w, def.g.h), sc = cs / B.caves.cell; ctx.fillStyle = "rgba(214,190,150,0.55)";
    for (let j = 0; j < def.g.h; j++) for (let i = 0; i < def.g.w; i++) if (def.g.c[j * def.g.w + i] && !(def.prison && def.door && !def.door.broken && i >= def.prison.x0)) ctx.fillRect(i * cs, j * cs, cs + 0.6, cs + 0.6); // (the Warden's cell stays off the map until its door breaks)
    for (const e of ammoBoxes) if (e.caveKey === def.key && e.isExit) { const ex = (e.pos.x - def.ox) * sc, ez = (e.pos.z - def.oz) * sc; drawIcon(ctx, "zone", ex, ez, 9); mapLabel(ctx, "Exit", ex, ez + 11); }
    { const f = friendOnMap(); if (f) { const fx = (f.x - def.ox) * sc, fz = (f.z - def.oz) * sc; drawIcon(ctx, f.fallen ? "body" : "friend", fx, fz, 8); mapLabel(ctx, friendName() + (f.fallen ? " (fallen)" : ""), fx, fz + 10, f.fallen ? "#ff9a9a" : "#bfeaff"); } }
    arrow((px - def.ox) * sc, (pz - def.oz) * sc); mapLabel(ctx, caveName(), W / 2, 8); return;
  }
  if (!bigTerrain) buildBigTerrain();
  ctx.drawImage(bigTerrain, 0, 0, W, W);
  const half = 75 * MAP_S, tx = (x) => (x / half * 0.5 + 0.5) * W, tz = (z) => (z / half * 0.5 + 0.5) * W;
  for (const n of nodes) if (n.type === "water") drawIcon(ctx, "water", tx(n.pos.x), tz(n.pos.z), 7);
  for (const k in ZN.spots) { // named places
    if (k === "shipwreck" || false) continue;
    const s = ZN.spots[k]; drawIcon(ctx, "zone", tx(s.x), tz(s.z), 9); mapLabel(ctx, zoneName(k), tx(s.x), tz(s.z) + 11);
  }
  if (boatSpot) { drawIcon(ctx, "exit", tx(boatSpot.pos.x), tz(boatSpot.pos.z), 12); mapLabel(ctx, B.zones.exitName, tx(boatSpot.pos.x), tz(boatSpot.pos.z) + 13, "#ffd9a0"); }
  const fm = fuelMark();
  for (const h of hutsInfo()) { drawIcon(ctx, "hut", tx(h.x), tz(h.z), 8); if (h.fuel && fm) { drawIcon(ctx, "fuel", tx(h.x) + 15, tz(h.z) - 4, 8); mapLabel(ctx, isBoatMap() ? "Hut: pitch" : "Hut: fuel can", tx(h.x), tz(h.z) + 9, "#ff9a8a"); } else mapLabel(ctx, "Hut", tx(h.x), tz(h.z) + 9); } // after
  for (const p of EX.foundParts) drawIcon(ctx, "part", tx(p.x), tz(p.z), 8);
  const built = (G.view && G.view.shelters) || [];
  for (const sp of campSpots) {
    if (built.includes(sp.id)) drawIcon(ctx, "shelter", tx(sp.pos.x), tz(sp.pos.z), 8);
    else { ctx.fillStyle = "rgba(160,175,190,0.28)"; ctx.strokeStyle = "#a9b8c6"; ctx.lineWidth = 2; ctx.fillRect(tx(sp.pos.x) - 6, tz(sp.pos.z) - 6, 12, 12); ctx.strokeRect(tx(sp.pos.x) - 6, tz(sp.pos.z) - 6, 12, 12); mapLabel(ctx, "Shelter spot", tx(sp.pos.x), tz(sp.pos.z) + 15, "#c4d0dc"); } // a free place to build a shelter (the same grey square as on the minimap)
  }
  for (const ab of ammoBoxes) if (!ab.taken && !ab.hidden && ab.mapKind === "torch") { drawIcon(ctx, "torch", tx(ab.pos.x), tz(ab.pos.z), 10); mapLabel(ctx, "Torch", tx(ab.pos.x), tz(ab.pos.z) + 12, "#ffd9a0"); }
  for (const ab of ammoBoxes) if (!ab.taken && !ab.hidden && ab.mapKind === "spade") { drawIcon(ctx, "spade", tx(ab.pos.x), tz(ab.pos.z), 10); mapLabel(ctx, "Spade", tx(ab.pos.x), tz(ab.pos.z) + 12, "#dfe6ec"); }
  for (const ab of ammoBoxes) if (!ab.taken && !ab.hidden && ab.mapKind === "spray") { drawIcon(ctx, "spray", tx(ab.pos.x), tz(ab.pos.z), 10); mapLabel(ctx, "Spray", tx(ab.pos.x), tz(ab.pos.z) + 12, "#ffb0a8"); }
  { const f = friendOnMap(); if (f) { drawIcon(ctx, f.fallen ? "body" : f.inCave ? "friendCave" : "friend", tx(f.x), tz(f.z), 9); mapLabel(ctx, f.fallen ? friendName() + " (fallen" + (f.inCave ? ", in a cave" : "") + ")" : (f.inCave ? friendName() + " (in a cave)" : friendName()) + (G.partner ? "  ♥" + G.partner.health : ""), tx(f.x), tz(f.z) + 11, f.fallen ? "#ff9a9a" : "#bfeaff"); } }
  arrow(tx(px), tz(pz));
}
function toggleBigMap(force) {
  const open = force !== undefined ? force : !G.mapOpen;
  if (open && (!G.view || !player || G.paused || G.escaping)) return;
  G.mapOpen = open; if (bigEl) bigEl.style.display = open ? "flex" : "none";
  if (open) { if (document.exitPointerLock) document.exitPointerLock(); drawBigMap(); }
}
if (bigEl) bigEl.addEventListener("click", () => toggleBigMap(false));
{ const mm = document.getElementById("minimap"); if (mm) { mm.addEventListener("click", (e) => { e.stopPropagation(); toggleBigMap(); }); mm.addEventListener("mousedown", (e) => e.stopPropagation()); } }
function toggleTorchStow() {
  if (!G.view || !G.hasTorch || G.paused || G.sitting) return;
  G.torchStowed = !G.torchStowed;
  playTone({ freq: G.torchStowed ? 380 : 520, type: "triangle", duration: 0.08, gain: 0.2, slideTo: G.torchStowed ? 280 : 700 });
  showHint(G.torchStowed ? "Torch put away \u2014 [J] to take it out" : "Torch in hand");
}
function switchWeapon() {
  const v = G.view, o = ownedWeapons(v);
  if (!v || o.length < 2 || G.paused || G.sitting) return;
  G.holstered = false;
  G.weapon = o[(o.indexOf(activeWeapon(v)) + 1) % o.length];
  playTone({ freq: 520, type: "triangle", duration: 0.08, gain: 0.2, slideTo: 760 });
  showHint(WEAPON_NAMES[G.weapon] + " equipped");
}
// ── Held gear ──────────────────────────────────────────────────────────────────────────────────────────────
// The weapon is held in the RIGHT hand and the torch in the LEFT hand (both parented to the hand bones, so they move with the
// walk / run / jump animation). A rucksack on the back carries the weapons that are not in use. Pressing [X] plays a short
// "reach over the shoulder" draw animation; the swap happens when the hand is behind the shoulder.
// Items are built in "grip space": +Y runs along the handle, +Z is the way the weapon points, the origin is the closed fist.
const gear = { tpl: null, rGrip: null, lGrip: null, bag: null, items: {}, stow: {}, shown: null, swap: null, wR: 0, wL: 0, swingAt: -1e9, kickAt: -1e9, breaker: null, breakAt: -1e9, breakUntil: 0, wB: 0, spade: null, digUntil: 0, digPhase: 0, body: { lean: 0, twist: 0, crouch: 0, head: 0 }, pose: { r: [0, 0, 0], rf: [0, 0, 0], l: [0, 0, 0], lf: [0, 0, 0] } };
const SWAP_SECS = 0.55;
// Per-rig hand rotation (quaternion x, y, z, w) that turns grip space into the bone's local space, so the item points up/forward in the idle pose.
const GRIP_Q = {
  castaway: { gun: [-0.6331, -0.2644, -0.3598, 0.6323], melee: [-0.436, -0.3617, -0.4528, 0.6885], torch: [-0.1289, -0.9344, -0.1926, 0.2707] },
  castaway2: { gun: [-0.8423, -0.0818, 0.2423, 0.4745], melee: [-0.778, -0.0627, 0.1428, 0.6086], torch: [-0.4467, 0.0727, -0.0763, 0.8885] },
};
const gripClass = (k) => (k === "gun" || k === "shotgun" ? "gun" : "melee");
const isGunLike = (k) => k === "gun" || k === "shotgun"; // held at the shoulder and aimed with the camera
// Arm offsets (x, y, z radians) layered on the animation. +x on the upper arm raises it forward.
const HOLD = {
  gun: { r: [-1.15, 0, -0.45], rf: [-0.1, 0, 0] },
  melee: { r: [-0.7, 0, -0.4], rf: [-0.3, 0, 0] },
  spade: { r: [-0.9, 0, -0.35], rf: [-0.35, 0, 0] }, // the spade while the torch is dug up (holdPoseStep: the dig cycle)
  breaker: { r: [-0.9, 0, -0.35], rf: [-0.35, 0, 0] }, // the Heavy Rock Breaker carried in the hand while the stones are being broken (see holdPoseStep for the swing)
  reach: { r: [-1.5, 0, 0.5], rf: [-1.1, 0, 0] },
  torch: { l: [0.8, 0, -0.65], lf: [1.1, 0, 0] },
};
// castaway2 has its left arm axes mirrored compared with castaway: the torch pose is negated (x, z) for it
const LEFT_FLIP = { castaway2: [-1, 1, -1] };
const _gv = new THREE.Vector3(), _gv2 = new THREE.Vector3(), _gUp = new THREE.Vector3(0, 1, 0);

function createSpearHeld() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x6a4526, roughness: 0.85, flatShading: true });
  const steel = new THREE.MeshStandardMaterial({ color: 0xc4c8cc, metalness: 0.7, roughness: 0.35, flatShading: true });
  const wrap = new THREE.MeshStandardMaterial({ color: 0x2a1c10, roughness: 1 });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.019, 0.95, 7), wood); shaft.position.y = 0.175; // butt at -0.3, tip end at 0.65
  const blade = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.19, 5), steel); blade.position.y = 0.745; blade.scale.z = 0.4;
  const bind = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.06, 7), wrap); bind.position.y = 0.64;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.14, 7), wrap);
  g.add(shaft, blade, bind, grip);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
function createGunHeld() { // a chunky flare pistol: wooden handle, dark body, barrel along +Z with an orange muzzle
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.75, flatShading: true });
  const metal = new THREE.MeshStandardMaterial({ color: 0x4a4f54, roughness: 0.4, metalness: 0.8, flatShading: true });
  const flare = new THREE.MeshStandardMaterial({ color: 0xff7a2a, emissive: 0xff5a10, emissiveIntensity: 0.9, roughness: 0.5 });
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.115, 0.05), wood); handle.position.set(0, -0.01, -0.005); handle.rotation.x = 0.12;
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.055, 0.15), metal); body.position.set(0, 0.07, 0.04);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.026, 0.17, 8), metal); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.073, 0.15);
  const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.025, 0.035, 8), flare); muzzle.rotation.x = Math.PI / 2; muzzle.position.set(0, 0.073, 0.245);
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.005, 4, 8, Math.PI), metal); guard.position.set(0, 0.035, 0.03); guard.rotation.z = Math.PI;
  const hammer = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.03, 0.02), metal); hammer.position.set(0, 0.11, -0.03);
  g.add(handle, body, barrel, muzzle, guard, hammer);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
function createShotgunHeld() { // a pump shotgun: long dark barrel along +Z, wooden stock behind the fist, a pump grip under the barrel
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4426, roughness: 0.8, flatShading: true });
  const metal = new THREE.MeshStandardMaterial({ color: 0x33373b, roughness: 0.4, metalness: 0.8, flatShading: true });
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.1, 0.045), wood); grip.position.set(0, -0.02, -0.01); grip.rotation.x = 0.15;
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.085, 0.24), wood); stock.position.set(0, 0.0, -0.17); stock.rotation.x = -0.08;
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.065, 0.17), metal); receiver.position.set(0, 0.05, 0.02);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.5, 8), metal); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.065, 0.36);
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.36, 8), metal); tube.rotation.x = Math.PI / 2; tube.position.set(0, 0.03, 0.29);
  const pump = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.04, 0.12), wood); pump.position.set(0, 0.025, 0.3);
  g.add(grip, stock, receiver, barrel, tube, pump);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
function createShotgunStow() { // slung across the rucksack, barrel up
  const inner = createShotgunHeld(); inner.rotation.x = -Math.PI / 2;
  const g = new THREE.Group(); g.add(inner); g.scale.setScalar(0.62); g.position.set(0.02, 0.0, -0.05).multiplyScalar(RUCKSACK_SCALE); g.rotation.set(0.05, 0, 0.5);
  return g;
}
function createBreakerHeld() { // a long wooden handle with a heavy iron head; the handle runs along +Y from the fist, the head's two faces point along +Z / -Z
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.9, flatShading: true });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8b9094, metalness: 0.7, roughness: 0.4, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a3d40, metalness: 0.6, roughness: 0.5, flatShading: true });
  const wrap = new THREE.MeshStandardMaterial({ color: 0x2a1c10, roughness: 1 });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 1.0, 7), wood); shaft.position.y = 0.3;     // butt at -0.2, top at 0.8
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.16, 7), wrap);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.14, 0.36), steel); head.position.y = 0.82;
  const faceA = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.16, 0.05), dark); faceA.position.set(0, 0.82, 0.19);
  const faceB = faceA.clone(); faceB.position.z = -0.19;
  const eye = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.1), dark); eye.position.set(0, 0.9, 0);
  g.add(shaft, grip, head, faceA, faceB, eye);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
function createSpadeHeld() { // a digging spade in grip space like the breaker: wooden shaft along +Y from the fist (butt at -0.2, top at 0.65), a small D-grip at the butt, the flat steel blade beyond the top (the blade's faces point along +Z / -Z)
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5530, roughness: 0.9, flatShading: true });
  const steel = new THREE.MeshStandardMaterial({ color: 0xaab1b6, metalness: 0.65, roughness: 0.4, flatShading: true });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.85, 7), wood); shaft.position.y = 0.225;
  const dgrip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 6), wood); dgrip.rotation.z = Math.PI / 2; dgrip.position.y = -0.2;
  const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.1, 7), steel); socket.position.y = 0.67;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.02), steel); blade.position.y = 0.87;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.12, 4), steel); tip.rotation.y = Math.PI / 4; tip.scale.set(1, 1, 0.2); tip.position.y = 1.08; // the pointed edge of the blade
  g.add(shaft, dgrip, socket, blade, tip);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
function createBaneGrip() { const g = new THREE.Group(), b = createBaneHeld(THREE); b.scale.setScalar(0.55); b.position.y = -0.055; g.add(b); return g; }
const RUCKSACK_OFFSET = [0, 0.04, -0.14]; // pack position behind the upper-back bone, in player space (x, y up, z back is negative); raise y to wear it higher
const RUCKSACK_SCALE = 0.7; // overall size of the pack on the player's back (stowed-weapon offsets in ensureGear are scaled by the same factor)
function createRucksack() { // olive canvas pack with a brown leather flap + back pocket, two metal flasks and a bedroll underneath (modelled on a reference photo)
  const g = new THREE.Group();
  const mat = (c, r = 0.85, extra) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: r }, extra || {}));
  const canvas = mat(0x7b7448, 1), leather = mat(0x6b3a22, 0.8), dark = mat(0x3f2815, 0.9), roll = mat(0x6e6650, 1), tan = mat(0xa8803f, 0.9);
  const brass = mat(0xc9a24a, 0.35, { metalness: 0.8 }), steel = mat(0x8d9096, 0.4, { metalness: 0.7 });
  const add = (geo, m, x, y, z, sx, sy, sz) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); if (sx) o.scale.set(sx, sy, sz); o.castShadow = true; g.add(o); return o; };
  add(new THREE.CapsuleGeometry(0.12, 0.2, 6, 14), canvas, 0, -0.01, 0, 1.05, 1, 0.7);                // tall canvas body
  const flap = add(new THREE.SphereGeometry(0.135, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), canvas, 0, 0.13, 0.0, 1.02, 0.75, 0.72); // flap over the top
  flap.rotation.x = -0.12;
  add(new THREE.BoxGeometry(0.28, 0.025, 0.1), leather, 0, 0.1, -0.005).rotation.x = -0.1;            // leather trim under the flap
  add(new THREE.CapsuleGeometry(0.06, 0.09, 4, 10), leather, 0, -0.07, -0.088, 1.5, 1, 0.45);         // leather pocket on the back
  add(new THREE.BoxGeometry(0.09, 0.012, 0.012), dark, 0, -0.045, -0.104);                            // its slot
  add(new THREE.CylinderGeometry(0.115, 0.125, 0.03, 14), leather, 0, -0.19, 0, 1.05, 1, 0.7);        // leather base
  for (const x of [-0.065, 0.065]) {                                                                 // two long straps down the back with buckles
    add(new THREE.BoxGeometry(0.026, 0.3, 0.01), leather, x, -0.02, -0.09);
    add(new THREE.BoxGeometry(0.03, 0.02, 0.014), steel, x, 0.04, -0.097);
    add(new THREE.BoxGeometry(0.03, 0.02, 0.014), steel, x, -0.1, -0.097);
  }
  for (const x of [-0.17, 0.17]) {                                                                   // metal flasks on both sides
    add(new THREE.CylinderGeometry(0.04, 0.04, 0.16, 12), steel, x, -0.06, 0.0);
    add(new THREE.CylinderGeometry(0.03, 0.036, 0.04, 12), brass, x, 0.04, 0.0);
  }
  const bed = add(new THREE.CylinderGeometry(0.058, 0.058, 0.36, 14), roll, 0, -0.25, 0.0); bed.rotation.z = Math.PI / 2; // bedroll
  for (const x of [-0.19, 0.19]) add(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 14), dark, x, -0.25, 0.0).rotation.z = Math.PI / 2;
  for (const x of [-0.1, 0.1]) { const r = add(new THREE.TorusGeometry(0.06, 0.009, 5, 14), tan, x, -0.25, 0.0); r.rotation.y = Math.PI / 2; }
  for (const x of [-0.1, 0.1]) {                                                                    // wide flat shoulder straps: up from the pack top, over the shoulder, a short drop on the chest hugging the body
    add(new THREE.BoxGeometry(0.06, 0.022, 0.26), dark, x, 0.19, 0.07).rotation.x = 0.06;
    add(new THREE.BoxGeometry(0.06, 0.022, 0.12), dark, x, 0.2, 0.24);
    const d = add(new THREE.BoxGeometry(0.06, 0.2, 0.014), dark, x, 0.11, 0.305); d.rotation.x = 0.05;
    add(new THREE.BoxGeometry(0.05, 0.026, 0.02), steel, x, 0.02, 0.31);
  }
  g.scale.setScalar(RUCKSACK_SCALE);
  return g;
}
function resetGear() {
  for (const k of ["rGrip", "lGrip", "bag"]) if (gear[k]) gear[k].removeFromParent();
  const th = torchHeldObject(); if (th) th.removeFromParent();
  G.holstered = false; G.torchStowed = false;
  Object.assign(gear, { tpl: null, rGrip: null, lGrip: null, bag: null, breaker: null, spade: null, items: {}, stow: {}, shown: null, swap: null, wR: 0, wL: 0 });
}
function ensureGear(tpl) {
  if (gear.tpl === tpl && gear.rGrip) return true;
  resetGear();
  let hR = null, hL = null, sp = null;
  tpl.scene.traverse((o) => { if (/RightHand$/.test(o.name)) hR = o; else if (/LeftHand$/.test(o.name)) hL = o; else if (/Spine0?2$/.test(o.name)) sp = o; });
  if (!hR || !hL || !player) return false;
  player.updateMatrixWorld(true);
  const q = GRIP_Q[attachedCharacterKey] || GRIP_Q.castaway;
  const mkGrip = (hand, qq) => {
    const w = new THREE.Group(), s = hand.getWorldScale(_gv).x || 1;
    w.scale.setScalar(1 / s);                                  // so items are sized in world units
    const finger = hand.children.find((c) => c.isBone && c.position.length() > 0.001);
    if (finger) w.position.copy(finger.position).multiplyScalar(0.55); // the closed fist sits at the palm
    w.quaternion.fromArray(qq); hand.add(w); return w;
  };
  gear.rGrip = mkGrip(hR, q.melee); gear.lGrip = mkGrip(hL, q.torch);
  const make = { gun: createGunHeld, shotgun: createShotgunHeld, spear: createSpearHeld, bane: createBaneGrip };
  for (const k in make) { gear.items[k] = make[k](); gear.items[k].visible = false; gear.rGrip.add(gear.items[k]); }
  gear.breaker = createBreakerHeld(); gear.breaker.visible = false; gear.rGrip.add(gear.breaker); // (not a weapon of the backpack: it is in the hand only while the stones are being broken)
  gear.spade = createSpadeHeld(); gear.spade.visible = false; gear.rGrip.add(gear.spade); // (likewise: only while digging up the torch)
  // rucksack: parented to the upper-back bone (so it follows the run cycle's body motion), placed once behind the shoulder blades
  const bag = new THREE.Group(), host = sp || tpl.scene;
  const qp = player.getWorldQuaternion(new THREE.Quaternion()), qh = host.getWorldQuaternion(new THREE.Quaternion());
  const at = host.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(...RUCKSACK_OFFSET).applyQuaternion(qp));
  bag.scale.setScalar(1 / (host.getWorldScale(_gv).x || 1));
  bag.quaternion.copy(qh).invert().multiply(qp);              // keep it upright and facing like the player at idle
  bag.position.copy(host.worldToLocal(at));
  bag.add(createRucksack());
  // weapons that are not in hand stick out of the bag
  const sp0 = createSpearHeld(); sp0.scale.setScalar(0.75); sp0.position.set(0.1, -0.04, -0.02).multiplyScalar(RUCKSACK_SCALE); sp0.rotation.set(0.05, 0, -0.3);
  const bn0 = createBaneGrip(); bn0.scale.setScalar(0.8); bn0.position.set(-0.08, 0.02, -0.02).multiplyScalar(RUCKSACK_SCALE); bn0.rotation.set(0.05, 0, 0.26);
  const gun0 = createGunHeld(); gun0.rotation.x = Math.PI / 2 - 0.3; const gn0 = new THREE.Group(); gn0.add(gun0); gn0.rotation.y = Math.PI; gn0.position.set(-0.09, 0.0, -0.1).multiplyScalar(RUCKSACK_SCALE); // holstered barrel-down in the back pocket, handle out
  const tr0 = createTorchStow(THREE); tr0.scale.setScalar(0.85); tr0.position.set(0.19, -0.02, -0.03).multiplyScalar(RUCKSACK_SCALE); tr0.rotation.set(0, 0, -0.12);
  gear.stow = { spear: sp0, bane: bn0, gun: gn0, shotgun: createShotgunStow(), torch: tr0 };
  for (const k in gear.stow) { bag.add(gear.stow[k]); gear.stow[k].visible = false; }
  host.add(bag); gear.bag = bag; gear.tpl = tpl;
  return true;
}
// The OTHER player's gear (public/js/entities/remote-players.js calls this for their avatar): the same rucksack, the same weapons on the back or in the hand, the torch and the flashlight as on
// us (ensureGear), mounted on the avatar's own skeleton. apply({ g, h, t, f }) shows what they carry: g = bits of what they own (1 gun, 2 spear, 4 Bane, 8 torch, 16 flashlight),
// h = what is in the hand (0 nothing, 1 gun, 2 spear, 3 Bane, 4 the hammer), t = the torch (0 none, 1 on the pack, 2 in the hand), f = the flashlight is on.
function buildAvatarGear(root, holder, key) {
  let hR = null, hL = null, sp = null;
  root.traverse((o) => { if (/RightHand$/.test(o.name)) hR = o; else if (/LeftHand$/.test(o.name)) hL = o; else if (/Spine0?2$/.test(o.name)) sp = o; });
  if (!hR || !hL) return null;
  holder.updateMatrixWorld(true);
  const q = GRIP_Q[key] || GRIP_Q.castaway, mkGrip = (hand, qq) => {
    const w = new THREE.Group(), s = hand.getWorldScale(new THREE.Vector3()).x || 1;
    w.scale.setScalar(1 / s);
    const finger = hand.children.find((c) => c.isBone && c.position.length() > 0.001);
    if (finger) w.position.copy(finger.position).multiplyScalar(0.55);
    w.quaternion.fromArray(qq); hand.add(w); return w;
  };
  const rGrip = mkGrip(hR, q.melee), lGrip = mkGrip(hL, q.torch), items = {}, make = { gun: createGunHeld, shotgun: createShotgunHeld, spear: createSpearHeld, bane: createBaneGrip };
  for (const k in make) { items[k] = make[k](); items[k].visible = false; rGrip.add(items[k]); }
  const breaker = createBreakerHeld(); breaker.visible = false; rGrip.add(breaker);
  const spade = createSpadeHeld(); spade.visible = false; rGrip.add(spade);
  const bag = new THREE.Group(), host = sp || root, qp = holder.getWorldQuaternion(new THREE.Quaternion()), qh = host.getWorldQuaternion(new THREE.Quaternion());
  const at = host.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(...RUCKSACK_OFFSET).applyQuaternion(qp));
  bag.scale.setScalar(1 / (host.getWorldScale(new THREE.Vector3()).x || 1));
  bag.quaternion.copy(qh).invert().multiply(qp);
  bag.position.copy(host.worldToLocal(at));
  bag.add(createRucksack());
  const sp0 = createSpearHeld(); sp0.scale.setScalar(0.75); sp0.position.set(0.1, -0.04, -0.02).multiplyScalar(RUCKSACK_SCALE); sp0.rotation.set(0.05, 0, -0.3);
  const bn0 = createBaneGrip(); bn0.scale.setScalar(0.8); bn0.position.set(-0.08, 0.02, -0.02).multiplyScalar(RUCKSACK_SCALE); bn0.rotation.set(0.05, 0, 0.26);
  const gun0 = createGunHeld(); gun0.rotation.x = Math.PI / 2 - 0.3; const gn0 = new THREE.Group(); gn0.add(gun0); gn0.rotation.y = Math.PI; gn0.position.set(-0.09, 0.0, -0.1).multiplyScalar(RUCKSACK_SCALE);
  const tr0 = createTorchStow(THREE); tr0.scale.setScalar(0.85); tr0.position.set(0.19, -0.02, -0.03).multiplyScalar(RUCKSACK_SCALE); tr0.rotation.set(0, 0, -0.12);
  const stow = { spear: sp0, bane: bn0, gun: gn0, shotgun: createShotgunStow(), torch: tr0 };
  for (const k in stow) { bag.add(stow[k]); stow[k].visible = false; }
  host.add(bag);
  // a torch in the hand: the unlit torch with a small flame on top (no light of its own: the avatar must not cost a point light); a flashlight: a small tube with a bright lens
  const torchH = new THREE.Group(); const tm = createTorchStow(THREE); tm.scale.setScalar(0.85); torchH.add(tm);
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 7), new THREE.MeshBasicMaterial({ color: 0xffa23c, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); flame.position.set(0, 0.62, 0); torchH.add(flame);
  torchH.visible = false; lGrip.add(torchH);
  const flash = new THREE.Group(); flash.add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.026, 0.17, 8), new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.5, metalness: 0.5 })));
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.03, 0.025, 8), new THREE.MeshBasicMaterial({ color: 0xfff2b0, fog: false })); lens.position.y = 0.095; flash.add(lens); flash.position.set(0, 0.06, 0); flash.visible = false; lGrip.add(flash);
  let lastKey = "";
  const av = { scene: root, A: { key, pose: { r: [0, 0, 0], rf: [0, 0, 0], l: [0, 0, 0], lf: [0, 0, 0] }, body: { lean: 0, twist: 0, crouch: 0, head: 0 }, shown: null, swap: null, wR: 0, wL: 0, wB: 0, swingAt: -1e9, kickAt: -1e9, breakAt: 0, dbgU: null, digPhase: 0, cl: 0, cp: { amt: 0, phase: 0 } } }; // the avatar's skeleton and its own pose state (like the local `gear`)
  return {
    apply(b) {
      const k = b.g + "|" + b.h + "|" + b.t + "|" + b.f + "|" + (b.d | 0); if (k === lastKey) return; lastKey = k;
      const owned = { gun: !!(b.g & 1), spear: !!(b.g & 2), bane: !!(b.g & 4), shotgun: !!(b.g & 32) }, hold = b.h === 1 ? "gun" : b.h === 2 ? "spear" : b.h === 3 ? "bane" : b.h === 5 ? "shotgun" : null, hammer = b.h === 4, dig = !!b.d && !hammer; // dig: they are digging up the torch (the spade is in their hands)
      if (hold || hammer || dig) rGrip.quaternion.fromArray(q[hammer || dig ? "melee" : gripClass(hold)]);
      for (const n in items) { items[n].visible = !hammer && !dig && hold === n; stow[n].visible = owned[n] && (hammer || dig || hold !== n); }
      breaker.visible = hammer; spade.visible = dig;
      stow.torch.visible = !!(b.g & 8) && b.t === 1;
      torchH.visible = !!(b.g & 8) && b.t === 2 && !dig;
      flash.visible = !!(b.g & 16) && b.f === 1 && !torchH.visible;
    },
    // The body pose of the other player (their screen sends what they are doing: S = { act, h, torch, swingAt, kickAt, cw, actAt, j, jv, cl, y }). The same channels and the same numbers as the local player's (holdPoseStep, layerPose),
    // so the pick-up, the drink, the dig and the hammer blows look on their screen as they do on the player's own.
    pose(S, dt) {
      ensureJb(av);
      const A = av.A, now = performance.now(), act = S.act | 0, h = S.h | 0, since = (now - (S.actAt || now)) / 1000;
      A.shown = h === 1 ? "gun" : h === 2 ? "spear" : h === 3 ? "bane" : h === 5 ? "shotgun" : null; A.swingAt = S.swingAt; A.kickAt = S.kickAt;
      const breaking = h === 4; A.dbgU = act === 5 ? since % B.sealedCave.strikeSecs : 0; // (the hammer: a blow after blow while they break stone, held ready when they only carry it)
      holdPoseStep(dt, A, { breaking, digging: act === 3, torch: !!S.torch });
      let pb = 0, pcarry = 0, crouch = 0, mouth = 0;
      const jc = { crouch: 0, tuck: 0, point: 0, reach: 0, lean: 0, armsBack: 0, armsUp: 0, armsOut: 0, brace: 0 };
      if (S.j) jumpChannels(S.j, S.jv || 0, jc); // in the air: the same jump as the player's own
      A.cl += ((S.cl ? 1 : 0) - A.cl) * (1 - Math.exp(-12 * dt)); A.cp.amt = A.cl; A.cp.phase = (S.y || 0) / CLIMB_RUNG * Math.PI; // on a ladder: one limb per rung, from how high they are
      if (act === 1 || act === 2) { const u = Math.min(1, since / PICK_SECS); pb = jStep(u, 0, PICK_GRAB_AT) * (1 - jStep(u, 0.46, 1)); pcarry = jStep(u, 0.5, 0.72) * (1 - jStep(u, 0.88, 1)); crouch = 0.85 * pb; } // gather / pick up: squat, reach, straighten up
      else if (act === 4) { const u = since * 1000 / EAT_ANIM_MS; mouth = u < 1 ? mouthAt(u) : 0; } // eat / drink
      layerPose(av, JUMP_RIGS[key] || JUMP_RIGS.castaway, { crouch: crouch + jc.crouch, tuck: jc.tuck, point: jc.point, reach: jc.reach, lean: jc.lean, armsBack: jc.armsBack, armsUp: jc.armsUp, armsOut: jc.armsOut, brace: jc.brace, pb, pcarry, cw: S.cw || 0, rp: null, cp: A.cl > 0.01 ? A.cp : null, bk: A.body, hp: A.pose, mouth, tool: A.wB > 0.02 ? (spade.visible ? spade : breaker) : null, wTool: A.wB });
    },
    state: () => ({ bag: bag.visible, held: Object.keys(items).filter((n) => items[n].visible), stowed: Object.keys(stow).filter((n) => stow[n].visible), hammer: breaker.visible, torch: torchH.visible, flash: flash.visible }),
    dispose() { for (const o of [rGrip, lGrip, bag]) { o.traverse((n) => { if (n.isMesh && n.geometry) n.geometry.dispose(); }); o.removeFromParent(); } },
  };
}
function updateHeldWeapon(v) {
  if (!player) return;
  const tpl = characterTemplates[attachedCharacterKey];
  if (!tpl || !tpl.scene || !ensureGear(tpl)) return;
  const now = performance.now(), desired = activeWeapon(v), owned = ownedWeapons(v);
  const th = torchHeldObject();
  if (th && G.hasTorch && th.parent !== gear.lGrip) gear.lGrip.add(th);
  if (gear.swap) {
    const u = (now - gear.swap.t0) / (SWAP_SECS * 1000);
    if (u >= 0.45 && !gear.swap.done) { gear.swap.done = true; gear.shown = desired; }
    if (u >= 1) gear.swap = null;
  } else if (desired !== gear.shown) {
    if (!owned.length) gear.shown = null;
    else gear.swap = { t0: now, done: false }; // draw / put away / switch: the hand goes over the shoulder to the rucksack
  }
  if (!owned.length) gear.shown = null;
  const breaking = now < gear.breakUntil && !!G.hasBreaker; // the hammer is in the hand (and the weapon goes back to the pack) from the first swing until a moment after the last
  if (G.digging) gear.digUntil = now + 250;
  const digging = !breaking && now < gear.digUntil, tool = breaking || digging; // digging up the torch: the spade is in both hands (the weapon goes back to the pack, like with the hammer)
  if (gear.shown || tool) gear.rGrip.quaternion.fromArray((GRIP_Q[attachedCharacterKey] || GRIP_Q.castaway)[tool ? "melee" : gripClass(gear.shown)]);
  for (const k in gear.items) { gear.items[k].visible = !tool && gear.shown === k; gear.stow[k].visible = owned.includes(k) && (tool || gear.shown !== k); }
  if (gear.breaker) gear.breaker.visible = breaking;
  if (gear.spade) gear.spade.visible = digging;
  gear.stow.torch.visible = !!G.hasTorch && !!G.torchStowed;
}
// Arm offsets for this frame, eased in and out; called from applyJumpPose so they combine with the jump pose. A = whose pose it is: the local player's `gear`, or the state of the other player's avatar
// (F then says what that player is doing: { breaking, digging, torch }, as the local game works it out from its own state). Same numbers for both, so the friend's screen shows what you see.
function holdPoseStep(dt, A = gear, F = null) {
  const P = A.pose, now = performance.now(), k = 1 - Math.exp(-9 * dt);
  const breaking = F ? F.breaking : now < A.breakUntil && !!G.hasBreaker, bd = A.body;
  const digging = F ? F.digging && !breaking : !breaking && now < A.digUntil, tool = breaking || digging; // digging: both hands on the spade, kneeling over the disturbed earth
  const torchOn = F ? F.torch : !!G.hasTorch && !G.torchStowed;
  bd.lean = bd.twist = bd.crouch = bd.head = 0;
  A.wR += (((A.shown || tool) ? 1 : 0) - A.wR) * k;
  A.wB += ((tool ? 1 : 0) - A.wB) * (1 - Math.exp(-12 * dt)); // how far both hands are on the handle (the left hand follows the shaft: twoHandGrip)
  A.wL += ((torchOn ? 1 : 0) - A.wL) * k;
  const base = breaking ? HOLD.breaker : digging ? HOLD.spade : isGunLike(A.shown) ? HOLD.gun : HOLD.melee;
  const swapS = A.swap && !tool ? Math.sin(Math.PI * Math.min(1, (now - A.swap.t0) / (SWAP_SECS * 1000))) : 0; // 0 -> 1 -> 0: reach for the bag and come back
  for (let i = 0; i < 3; i++) {
    P.r[i] = base.r[i] * A.wR * (1 - swapS) + HOLD.reach.r[i] * swapS;
    P.rf[i] = base.rf[i] * A.wR * (1 - swapS) + HOLD.reach.rf[i] * swapS;
    const fl = (LEFT_FLIP[A.key || attachedCharacterKey] || [1, 1, 1])[i];
    P.l[i] = HOLD.torch.l[i] * fl * A.wL; P.lf[i] = HOLD.torch.lf[i] * fl * A.wL;
  }
  const w = A.wR * (1 - swapS);
  if (isGunLike(A.shown)) P.r[0] += w * Math.max(-0.8, Math.min(0.8, F ? 0 : G.pitch || 0)) * 0.9;            // the gun follows where the camera looks
  const ku = (now - A.kickAt) / 170; if (ku >= 0 && ku < 1) { P.r[0] += 0.4 * (1 - ku) * w; P.rf[0] -= 0.25 * (1 - ku) * w; } // recoil
  const su = (now - A.swingAt) / 300;
  if (breaking) { // a heavy swing: the hammer rises over the shoulder, hangs for a breath, then comes down hard exactly when the stone is struck (impactSecs), and rebounds
    const I = B.sealedCave.impactSecs, u = A.dbgU != null ? A.dbgU : (now - A.breakAt) / 1000; // (dbgU: ?debug=1 freezes the swing at one moment; an avatar repeats the swing with it)
    let a = 0; // 0 = carried (the head up), +0.8 = the hammer over the shoulder, -0.85 = driven down in front of the player, its head forward and low
    if (u >= 0 && u < I * 0.7) { const x = u / (I * 0.7); a = 0.8 * x * x * (3 - 2 * x); }
    else if (u >= I * 0.7 && u < I) { const x = (u - I * 0.7) / (I * 0.3); a = 0.8 - 1.65 * x * x; }
    else if (u >= I && u < B.sealedCave.strikeSecs + 0.25) { const x = Math.min(1, (u - I) / 0.35); a = -0.85 * (1 - x) * (1 - x); }
    P.r[0] += -1.7 * a * w; P.rf[0] += -0.5 * Math.max(0, a) * w;
    const upK = Math.max(0, a) / 0.8, downK = Math.max(0, -a) / 0.85; // the whole body puts its weight into the blow: it leans back and turns the shoulders for the wind-up, then drops into the knees and throws its weight forward on the hit
    bd.lean = (-0.3 * upK + 0.55 * downK) * w; bd.twist = (0.4 * upK - 0.3 * downK) * w; bd.crouch = (0.1 * upK + 0.45 * downK) * w; bd.head = -0.4 * bd.lean;
  }
  if (digging) { // dig, lift, dig: the blade is driven into the earth (a = -1), levered up and brought back (a = -0.45) while the body kneels low over it, rocking forward with every thrust
    A.digPhase = (A.digPhase + dt / 1.05) % 1;
    const u = A.digPhase, d = u < 0.3 ? jEase(u / 0.3) : 1 - jEase((u - 0.3) / 0.7), a = -0.45 - 0.55 * d, wd = Math.min(1, A.wB);
    P.r[0] += -1.7 * a * wd; P.rf[0] += 0.15 * d * wd;
    bd.crouch = (0.8 + 0.12 * d) * wd; bd.lean = (0.45 + 0.3 * d) * wd; bd.twist = 0.12 * (d - 0.5) * wd; bd.head = -0.4 * bd.lean;
  } else A.digPhase = 0;
  if (su >= 0 && su < 1 && A.shown && !isGunLike(A.shown) && !tool) {                                         // melee: wind up, strike, recover
    const a = su < 0.3 ? su / 0.3 : su < 0.55 ? 1 - ((su - 0.3) / 0.25) * 2.4 : -1.4 + ((su - 0.55) / 0.45) * 1.4;
    P.r[0] += a * 0.9 * w; P.rf[0] += a * 0.5 * w;
  }
}
function kickWeapon() { gear.kickAt = performance.now(); G.actK = 8; G.actUntil = gear.kickAt + 350; } // (the friend sees the shot: act 8 / 7 in the next position messages)
function swingWeapon() { gear.swingAt = performance.now(); G.actK = 7; G.actUntil = gear.swingAt + 450; }

const _waypointTmp = new THREE.Vector3();
function updateBoatWaypoint() {
  const hudEl = document.getElementById("boatWaypoint");
  if (!hudEl) return;
  if (G.inCave) { hudEl.style.display = "none"; return; }
  const v = G.view;
  if (!boatSpot || !player || !v) { hudEl.style.display = "none"; if (boatSpot && boatSpot.beacon) setBeaconShown(boatSpot.beacon, false); return; }
  const allParts = v.artifactsFound >= v.artifactsTotal;
  const show = allParts && !v.boatBuilt;
  if (boatSpot.beacon) {
    setBeaconShown(boatSpot.beacon, show);
    if (show) {
      const t = performance.now() * 0.003;
      const ud = boatSpot.beacon.userData;
      ud.arrow.position.y = ud.arrowBaseY + Math.sin(t) * 0.25;
      ud.arrow.rotation.z = t * 0.6;
      const pulse = 0.75 + Math.sin(t * 1.3) * 0.25;
      ud.light.intensity = 1.0 + pulse * 0.8;
      ud.beam.material.opacity = 0.25 + pulse * 0.15;
      ud.halo.material.opacity = 0.12 + pulse * 0.08;
    }
  }
  if (!show) { hudEl.style.display = "none"; return; }
  _waypointTmp.copy(boatSpot.pos);
  _waypointTmp.y += 2.8;
  const target = _waypointTmp.clone();
  const projected = target.clone().project(camera);
  const dx = boatSpot.pos.x - player.position.x;
  const dz = boatSpot.pos.z - player.position.z;
  const dist = Math.sqrt(dx * dx + dz * dz);
  const w = window.innerWidth, h = window.innerHeight;
  const onScreen = projected.z < 1 && projected.x > -1 && projected.x < 1 && projected.y > -1 && projected.y < 1;
  let sx, sy, rot = 0;
  if (onScreen) {
    sx = (projected.x * 0.5 + 0.5) * w;
    sy = (-projected.y * 0.5 + 0.5) * h;
    rot = 0;
  } else {
    const camForward = new THREE.Vector3(); camera.getWorldDirection(camForward); camForward.y = 0; camForward.normalize();
    const toTarget = new THREE.Vector3(dx, 0, dz).normalize();
    const camRight = new THREE.Vector3().crossVectors(camForward, new THREE.Vector3(0, 1, 0));
    const sideSign = toTarget.dot(camRight) >= 0 ? 1 : -1;
    const edgePad = 60;
    sx = sideSign > 0 ? w - edgePad : edgePad;
    sy = h * 0.5;
    rot = sideSign > 0 ? 90 : -90;
  }
  hudEl.style.display = "block";
  hudEl.style.left = (sx - 36) + "px";
  hudEl.style.top = (sy - 36) + "px";
  hudEl.style.margin = "0";
  const svg = hudEl.querySelector("svg");
  if (svg) svg.style.transform = "rotate(" + rot + "deg)";
  const distEl = hudEl.querySelector(".dist");
  if (distEl) distEl.textContent = Math.round(dist) + "m to Exit";
}
// ── Action feedback: particle bursts, ring flash, floating "+N" text ─────────
// Particles live in one pooled Points object and rings in 3 pooled meshes (no per-event allocation,
// and no lights, so the scene's light count never changes).
const FX_MAX = 200;
const fx = {
  pos: new Float32Array(FX_MAX * 3), col: new Float32Array(FX_MAX * 3), base: new Float32Array(FX_MAX * 3), vel: new Float32Array(FX_MAX * 3),
  life: new Float32Array(FX_MAX), max: new Float32Array(FX_MAX), next: 0, dirty: false,
};
const fxGeo = new THREE.BufferGeometry();
fxGeo.setAttribute("position", new THREE.BufferAttribute(fx.pos, 3).setUsage(THREE.DynamicDrawUsage));
fxGeo.setAttribute("color", new THREE.BufferAttribute(fx.col, 3).setUsage(THREE.DynamicDrawUsage));
for (let i = 0; i < FX_MAX; i++) fx.pos[i * 3 + 1] = -999;
function makeDotTexture() { // soft round glow instead of a hard square point
  const c = document.createElement("canvas"); c.width = c.height = 32;
  const g = c.getContext("2d"), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.4, "rgba(255,255,255,0.55)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}
const fxPoints = new THREE.Points(fxGeo, new THREE.PointsMaterial({ size: 0.26, map: makeDotTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
fxPoints.frustumCulled = false;
scene.add(fxPoints);
const _fxc = new THREE.Color();
const FX_COLORS = { wood: 0xffb347, food: 0xff6b6b, water: 0x4bc3fa, part: 0xffe066, ammo: 0xffe066, gun: 0xdddddd, build: 0xc8fa4b };
function burst(x, y, z, hex, n) {
  n = scatter.low ? Math.ceil(n * 0.4) : n;
  _fxc.setHex(hex);
  for (let i = 0; i < n; i++) {
    const k = fx.next; fx.next = (fx.next + 1) % FX_MAX;
    const a = Math.random() * Math.PI * 2, sp = 0.8 + Math.random() * 1.8;
    fx.pos[k * 3] = x; fx.pos[k * 3 + 1] = y + 0.25 + Math.random() * 0.3; fx.pos[k * 3 + 2] = z;
    fx.vel[k * 3] = Math.cos(a) * sp; fx.vel[k * 3 + 1] = 1.6 + Math.random() * 2.2; fx.vel[k * 3 + 2] = Math.sin(a) * sp;
    fx.base[k * 3] = _fxc.r; fx.base[k * 3 + 1] = _fxc.g; fx.base[k * 3 + 2] = _fxc.b;
    fx.life[k] = fx.max[k] = 0.55 + Math.random() * 0.45;
  }
  fx.dirty = true;
}
const rings = [];
for (let i = 0; i < 3; i++) {
  const m = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.5, 28), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }));
  m.rotation.x = -Math.PI / 2; m.visible = false; m.userData.life = 0;
  scene.add(m); rings.push(m);
}
let ringNext = 0;
function pickupFx(x, y, z, hex) {
  burst(x, y, z, hex, 16);
  const m = rings[ringNext++ % rings.length];
  m.position.set(x, y + 0.12, z); m.material.color.setHex(hex); m.userData.life = 0.5; m.visible = true;
}
function updateFx(dt) {
  if (fx.dirty) {
    let any = false;
    for (let k = 0; k < FX_MAX; k++) {
      if (fx.life[k] <= 0) continue;
      fx.life[k] -= dt;
      const i3 = k * 3;
      if (fx.life[k] <= 0) { fx.pos[i3 + 1] = -999; fx.col[i3] = fx.col[i3 + 1] = fx.col[i3 + 2] = 0; continue; }
      any = true;
      fx.vel[i3 + 1] -= 5 * dt;
      fx.pos[i3] += fx.vel[i3] * dt; fx.pos[i3 + 1] += fx.vel[i3 + 1] * dt; fx.pos[i3 + 2] += fx.vel[i3 + 2] * dt;
      const f = fx.life[k] / fx.max[k];
      fx.col[i3] = fx.base[i3] * f; fx.col[i3 + 1] = fx.base[i3 + 1] * f; fx.col[i3 + 2] = fx.base[i3 + 2] * f;
    }
    fxGeo.attributes.position.needsUpdate = true; fxGeo.attributes.color.needsUpdate = true;
    fx.dirty = any;
  }
  for (const m of rings) {
    if (m.userData.life <= 0) continue;
    m.userData.life -= dt;
    if (m.userData.life <= 0) { m.visible = false; continue; }
    const t = 1 - m.userData.life / 0.5;
    m.scale.setScalar(0.6 + t * 2.4); m.material.opacity = 0.8 * (1 - t);
  }
}
// floating text: DOM pool anchored above the player's head at spawn time
const floatersEl = document.getElementById("floaters");
const floaters = [];
for (let i = 0; i < 10; i++) { const el = document.createElement("div"); el.className = "floater"; floatersEl.appendChild(el); floaters.push(el); }
let floatNext = 0, lastFloatAt = 0, floatStack = 0;
const _fv = new THREE.Vector3();
function floatText(text, color, at) {
  if (!player) return;
  const now = performance.now();
  floatStack = now - lastFloatAt < 350 ? floatStack + 1 : 0; lastFloatAt = now;
  if (at) _fv.set(at.x, at.y + 1.8, at.z); else _fv.set(player.position.x, player.position.y + 2.1, player.position.z);
  _fv.project(camera);
  const el = floaters[floatNext++ % floaters.length];
  el.textContent = text; el.style.color = color;
  el.style.left = (_fv.x * 0.5 + 0.5) * innerWidth + "px";
  el.style.top = (-_fv.y * 0.5 + 0.5) * innerHeight - floatStack * 26 + "px";
  el.classList.remove("go"); void el.offsetWidth; el.classList.add("go");
}
// Server-confirmed gains only (a rejected action never shows a "+N").
// Two players: a node (tree, bush, spring...) has the same id on both computers (the world is the same), `type_x_z`. What one player gathers goes to the other as "nd" (the charges
// that are left), and the server keeps the count (state.nodesUsed) so a rejoin, a refresh and a gather of something already taken all agree.
const nodeId = (n) => n.type + "_" + Math.round(n.pos.x * 10) + "_" + Math.round(n.pos.z * 10);
function nodeLeft(n, left) { // the node has `left` gathers left: shrink the tree / take it away
  if (n.type === "wood") {
    while (n.charges > Math.max(left, 0)) { n.charges--; if (n.charges > 0) n.mesh.scale.multiplyScalar(B.wood.shrinkPerGather); }
    if (n.charges > 0) return;
  } else if (left > 0) return;
  scene.remove(n.mesh);
  const idx = nodes.indexOf(n); if (idx !== -1) nodes.splice(idx, 1);
  if (G.nearNode === n) G.nearNode = null;
  if (G.pendingNode === n) G.pendingNode = null;
}
let nodeSig = "";
function syncNodes() { // the server's list of emptied nodes → this screen (a late joiner, a refresh, or the friend's gather that this screen has not heard of)
  const used = G.view && G.view.nodesUsed; if (!used || !nodes.length) return;
  let sum = 0; for (const k in used) sum += used[k];
  const sig = sum + ":" + nodes.length; if (sig === nodeSig) return; nodeSig = sig;
  const cap = (n) => (n.type === "wood" ? B.wood.chargesPerTree : 1);
  for (let i = nodes.length - 1; i >= 0; i--) { const n = nodes[i], u = used[nodeId(n)]; if (u) nodeLeft(n, cap(n) - u); }
}
function removePendingNode() {
  const node = G.pendingNode;
  G.pendingNode = null;
  if (!node) return;
  nodeLeft(node, node.type === "wood" ? node.charges - 1 : 0);
  if (pairOn()) sendEvt("nd", { id: nodeId(node), c: node.type === "wood" ? Math.max(0, node.charges) : 0 });
}
function trackGains() {
  const v = G.view; if (!v) return;
  if (G.pendingNode && performance.now() - G.pendingAt > 1500) G.pendingNode = null; // server never confirmed: keep the node
  const p = G.inv;
  if (p) {
    const lg = v.lastGather;
    if (G.pendingNode && lg && lg.seq > (p.gatherSeq || 0) && lg.resource === G.pendingNode.type) {
      if (lg.granted < lg.requested) { G.pendingNode.left = lg.requested - lg.granted; G.pendingNode = null; } // the pack was full: the rest stays in the node
      else { G.pendingNode.left = 0; removePendingNode(); }
    }
    if (v.wood > p.wood) { floatText("+" + (v.wood - p.wood) + " wood", "#ffb347"); addGain("wood", v.wood - p.wood); }
    if (v.food > p.food) { floatText("+" + (v.food - p.food) + " food", "#ff8f8f"); addGain("food", v.food - p.food); }
    if (v.water > p.water) { floatText("+" + (v.water - p.water) + " water", "#6fd0ff"); addGain("water", v.water - p.water); }
    if (v.ammo > p.ammo) floatText("+" + (v.ammo - p.ammo) + " ammo", "#ffe066");
    if (v.artifactsFound > p.parts) floatText("+ " + (v.foundArtifactIds.length ? partName(v.foundArtifactIds[v.foundArtifactIds.length - 1]) : "part") + " (" + v.artifactsFound + "/" + v.artifactsTotal + ")", "#ffe066");
    if (v.hasGun && !p.gun) { floatText("Flare gun!", "#ffffff"); G.wpnHintUntil = performance.now() + 4000; }
    if (v.hasSpear && !p.spear) { floatText("Spear crafted!", "#ffffff"); G.wpnHintUntil = performance.now() + 4000; }
    if (v.shelters.length > p.shelters) { floatText("Shelter built!", "#c8fa4b"); RUN.shelters++; }
    const gained = v.wood > p.wood || v.food > p.food || v.water > p.water || v.ammo > p.ammo || v.artifactsFound > p.parts || (v.hasGun && !p.gun) || (v.medkits || 0) > (p.medkits || 0);
    if (gained && performance.now() - (G.shopBuyAt || -1e9) > 2000) sfxItemPickupSoon(); // only a real gain from the server (a refused or full-pack pickup changes nothing); buying has its own sound
  }
  G.inv = { gatherSeq: (v.lastGather && v.lastGather.seq) || 0, wood: v.wood, food: v.food, water: v.water, ammo: v.ammo, medkits: v.medkits || 0, parts: v.artifactsFound, gun: v.hasGun, spear: v.hasSpear, shelters: v.shelters.length };
}
// brief flash on the stamina bar when a sprint starts
const staminaBarEl = document.getElementById("stamina");
function flashStamina() { staminaBarEl.classList.remove("flash"); void staminaBarEl.offsetWidth; staminaBarEl.classList.add("flash"); }
function sfxDenied() { playTone({ freq: 210, type: "square", duration: 0.12, gain: 0.12, slideTo: 150 }); }

// ── Backpack limits (the server enforces them in src/logic.js; limits live in BALANCE.backpack) ──
const fullNotifiedAt = {};
function notifyPackFull(res) { // one "storage is full" notice per resource per cooldown, so holding E or standing at a pickup never spams
  const now = performance.now();
  if (now - (fullNotifiedAt[res] || -1e9) < B.backpack.notifyCooldownSecs * 1000) return;
  fullNotifiedAt[res] = now;
  showHint(B.backpack.fullText[res]); sfxDenied();
}
// For one-off pickups (crates, cave finds). Returns true when it dealt with the pickup itself, so the caller must leave it in the world:
// nothing fits (notice, nothing sent) or only part fits (the server takes what fits and keeps the rest of the crate).
function lootGate(action) {
  const v = G.view; if (!v) return false;
  const c = lootContents(v, action); if (!c) return false;
  const p = planLoot(v, c);
  if (!p.any) { notifyPackFull(Object.keys(c).find((r) => roomFor(v, r) <= 0) || Object.keys(c)[0]); return true; }
  startPickupAnim(); // crates and cave finds: the pack takes at least part of it
  if (p.rest) { send({ type: "action", action }); pushToast("Your pack is full: you took what fits. The rest stays here.", true); return true; }
  return false;
}
// ── UC shop (key U / the cart in the HUD). Items and prices: BALANCE.uc.shop. The server re-checks every purchase (buy_item). ──
var shopEl = document.createElement("div"); // var: the world reset (defined earlier in this file) may run before this line
shopEl.id = "shop";
document.getElementById("app").appendChild(shopEl);
let shopSig = "";
function renderShop(v, force) {
  const sig = [v.uc, v.backpackLevel, v.food, v.water, v.wood, v.medkits, v.hasShotgun, v.shells, v.hasTorch, v.hasFlashlight, v.hasGun, v.hasSpear, v.hasBane, v.debugEnabled].join("|");
  if (!force && sig === shopSig) return;
  shopSig = sig;
  const nx = nextLevelOf(v);
  const rows = B.uc.shop.filter((item) => !item.hidden).map((item) => { // hidden: still known to the server rules, just not listed in the shop
    const price = shopPrice(v, item), why = shopBlock(v, item);
    let desc;
    if (item.kind === "backpack") desc = nx === null ? "You own it: nothing is limited any more" : item.desc;
    else if (item.kind === "weapon" || item.kind === "gear") desc = item.desc;
    else if (item.kind === "shells") desc = "You have " + (v.shells || 0) + " shells";
    else { const cap = capacityOf(v, item.resource); desc = "You have " + (v[stateKeyOf(item.resource)] || 0) + (cap === Infinity ? "" : " (limit " + cap + ")"); }
    const label = why === "Max level" || why === "Owned" ? "Owned" : (price === null || price === undefined ? "—" : price + " " + B.uc.name);
    return '<div class="shop-item"><div class="shop-icon">' + item.icon + '</div><div class="shop-info"><b>' + item.name + "</b><small>" + desc + (why && why !== "Max level" && why !== "Owned" ? " · " + why : "") + '</small></div>' +
      '<button data-buy="' + item.id + '"' + (why ? " disabled" : "") + ">" + label + "</button></div>";
  }).join("");
  const note = v.debugEnabled ? "Test server: you can add test UC below." : (B.uc.enabled ? "" : "UC cannot be bought yet — payments are not connected.");
  shopEl.innerHTML = '<div class="shop-box"><h3><span>\u{1F6D2} Shop</span><span class="shop-uc">' + (v.uc || 0) + " " + B.uc.name + "</span></h3>" +
    (note ? '<div class="shop-note">' + note + "</div>" : "") + rows +
    '<div class="shop-foot">' + (v.debugEnabled ? '<button data-testuc="1">+100 ' + B.uc.name + " (test)</button>" : "<span></span>") + '<button data-close="1">Close</button></div></div>';
}
function toggleShop(force) {
  const open = force !== undefined ? force : !G.shopOpen;
  if (open && (!G.view || !player || G.paused || G.escaping || G.view.gameOver)) return;
  G.shopOpen = open; shopEl.style.display = open ? "flex" : "none";
  if (open) { if (G.mapOpen) toggleBigMap(false); if (document.exitPointerLock) document.exitPointerLock(); renderShop(G.view, true); }
}
shopEl.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) { if (e.target === shopEl) toggleShop(false); return; }
  if (b.dataset.close) return toggleShop(false);
  if (b.dataset.testuc) return send({ type: "action", action: { type: "credit_uc", amount: 100 } });
  if (b.dataset.buy && !b.disabled) { send({ type: "action", action: { type: "buy_item", itemId: b.dataset.buy } }); G.shopBuyAt = performance.now(); sfxPickup(); }
});
{ const sb = document.getElementById("shopBtn"); if (sb) sb.addEventListener("click", (e) => { e.stopPropagation(); toggleShop(); }); }
// ── Winning strategies (key H / the bulb in the HUD). The text is the "Winning strategies" list of the How to Play page, so there is one copy. ──
// Short per-mode tips (max 2 lines each): used by the H panel and by the How to Play page.
const K = (s) => "<kbd>" + s + "</kbd>";
const MODE_TIPS = { // short per-mode tips (max 2 lines each)
  easy: [
    "<strong>1. Wood, then shelter.</strong> Build a shelter (" + K("B") + ", 10 wood) before dusk: it keeps you safe from storms.",
    "<strong>2. Get a light.</strong> Take the torch from a hut (marked on the map) or find the flashlight for the night.",
    "<strong>3. Arm yourself.</strong> Craft a spear (" + K("V") + ") or find the flare gun to kill creatures and zombies. " + K("Z") + " reloads.",
    "<strong>4. Collect the parts.</strong> Find all 8 parts and the fuel. Check the map and compass.",
    "<strong>5. Watch the Warden.</strong> The 3rd part wakes it, so be ready first.",
    "<strong>6. Kill the Warden.</strong> Collect the <strong>Warden's Bane</strong> (lying at the foot of the radio tower). Only that blade hurts it."
  ],
  medium: [
    "<strong>1. Wood, then shelter.</strong> Build a shelter (" + K("B") + ", 10 wood) before dusk: it keeps you safe from storms.",
    "<strong>2. Get a light.</strong> Carry a torch or flashlight for the caves. Collect a flare gun or spear to kill creatures and zombies.",
    "<strong>3. Find the cave note.</strong> The glowing note in the <strong>Hidden cave</strong> shows where all parts are.",
    "<strong>4. Prepare for the caves.</strong> Take the Heavy Rock Breaker from the <strong>lumber camp</strong> (by the stump), plus flares and a medkit.",
    "<strong>5. Watch the Warden.</strong> The 3rd part wakes it. The hidden Bane kills it.",
    "<strong>6. Kill the Warden.</strong> Collect the <strong>Warden's Bane</strong> (in the Hidden cave). Only that blade hurts it."
  ],
  hard: [
    "<strong>1. Wood, then shelter.</strong> Build a shelter (" + K("B") + ", 10 wood) before dusk: it keeps you safe from storms.",
    "<strong>2. Get a light and a weapon.</strong> Torch or flashlight, plus a spear, flare gun or shotgun to kill creatures and zombies.",
    "<strong>3. Find both cave notes.</strong> <strong>Hidden cave</strong> = 4 parts, <strong>Sealed cave</strong> = the other 4.",
    "<strong>4. Prepare for the caves.</strong> Heavy Rock Breaker (<strong>lumber camp</strong>, by the stump), flares, spray and a medkit.",
    "<strong>5. Watch the Warden.</strong> The 3rd part wakes it. Only the hidden Bane kills it.",
    "<strong>6. Kill the Warden.</strong> Collect the <strong>Warden's Bane</strong> (in the Hidden cave). Only that blade hurts it."
  ],
  ruinsMedium: [
    "<strong>1. Shelter and light.</strong> Build a shelter (" + K("B") + ") to survive storms, and carry a torch or flashlight.",
    "<strong>2. Take the Heavy Rock Breaker.</strong> It lies in the <strong>quarry</strong>. It opens the Hidden cave and the Sealed cave.",
    "<strong>3. Find the cave note.</strong> The glowing note in the <strong>Hidden cave</strong> shows where all 8 parts are.",
    "<strong>4. Arm yourself.</strong> Zombies come out when the cave opens. Collect a spear, flare gun or shotgun (" + K("Z") + " reloads) to kill them.",
    "<strong>5. Build the boat.</strong> Put all 8 parts on the hull and sail to the other land.",
    "<strong>6. Kill the Warden.</strong> Collect the <strong>Warden's Bane</strong> (in the Hidden cave). Only that blade hurts it."
  ],
  ruinsHard: [
    "<strong>1. Shelter and light.</strong> Build a shelter (" + K("B") + ") to survive storms, and carry a torch or flashlight.",
    "<strong>2. Take the Heavy Rock Breaker.</strong> It lies in the <strong>quarry</strong>. It opens the Hidden cave and the Sealed cave.",
    "<strong>3. Find both cave notes.</strong> <strong>Hidden cave</strong> = 4 parts, <strong>Sealed cave</strong> = the other 4.",
    "<strong>4. Prepare for the caves.</strong> Flares, blinding spray, a medkit and a weapon that kills zombies (" + K("Z") + " reloads).",
    "<strong>5. Watch the Warden.</strong> The 3rd part wakes it. Only the hidden Bane kills it.",
    "<strong>6. Kill the Warden.</strong> Collect the <strong>Warden's Bane</strong> (in the Hidden cave). Only that blade hurts it."
  ],
  ruins: [
    "<strong>1. Shelter and light.</strong> Build a shelter (" + K("B") + ") to survive storms, and carry a torch or flashlight.",
    "<strong>2. Arm yourself.</strong> Collect a spear, flare gun or shotgun to kill creatures and zombies. " + K("Z") + " reloads.",
    "<strong>3. Read the notes.</strong> Quarry, Riverbed, Watchtower and Library notes show where parts are.",
    "<strong>4. Open the Hidden cave.</strong> Take the Heavy Rock Breaker from the <strong>quarry</strong>. Its note has the last code number.",
    "<strong>5. Build the boat.</strong> Put all 8 parts on the hull and sail to the other land.",
    "<strong>6. Kill the Warden.</strong> Collect the <strong>Warden's Bane</strong> (in the Hidden cave). Only that blade hurts it."
  ]
};
var tipsEl = document.createElement("div");
tipsEl.id = "tips";
document.getElementById("app").appendChild(tipsEl);
function toggleTips(force) {
  const open = force !== undefined ? force : !G.tipsOpen;
  if (open && (!G.view || !player || G.paused || G.escaping || G.view.gameOver)) return;
  G.tipsOpen = open; tipsEl.style.display = open ? "flex" : "none";
  if (open) {
    if (G.mapOpen) toggleBigMap(false);
    if (document.exitPointerLock) document.exitPointerLock();
    const co = "<strong>Co-op:</strong> One of you guards, the other collects parts. If a teammate falls, press " + K("E") + " on them to carry them. <strong>If your friend died, you have to carry his or her body to the vehicle: without the body you can't escape.</strong> And if both of you are alive, the vehicle waits until your friend sits beside you: nobody escapes alone.";
    const mode = G.map === "ruins" ? (G.difficulty === "medium" ? "ruinsMedium" : G.difficulty === "hard" ? "ruinsHard" : "ruins") : (G.difficulty === "hard" ? "hard" : G.difficulty === "medium" ? "medium" : "easy");
    const wheelTip = "<strong>Press " + K("Q") + " for the action wheel.</strong> Eat food, drink water, use a medkit, switch / holster / reload weapons, flashlight, torch, blinding spray, craft a spear, build a shelter or the vehicle, open the backpack. Move with the arrow keys and press " + K("Enter") + " (or click).";
    const listHtml = "<li>" + wheelTip + "</li>" + MODE_TIPS[mode].map((t) => "<li>" + t + "</li>").join("") + (pairOn() ? "<li>" + co + "</li>" : "");
    tipsEl.innerHTML = '<div class="tips-box"><h3>\u{1F4A1} Winning strategies</h3><ul>' + listHtml + '</ul><button data-close="1">Close</button></div>';
  }
}
tipsEl.addEventListener("click", (e) => { if (e.target === tipsEl || e.target.closest("button")) toggleTips(false); });
{ const tb = document.getElementById("tipsBtn"); if (tb) tb.addEventListener("click", (e) => { e.stopPropagation(); toggleTips(); }); }
// ── Backpack inventory panel (key I / the pack button in the HUD). Read-only view of the real game state (G.view, capacities from /backpack.js);
// Eat / Drink / Medkit reuse triggerEat / triggerDrink / useMedkit, so nothing here has its own counts or rules. ──
var packEl = document.createElement("div"); // var: the world reset (defined earlier in this file) may run before this line
packEl.id = "pack";
document.getElementById("app").appendChild(packEl);
let packSig = "", packSel = "", packActs = {}; // packSel: the row or card you tapped, e.g. "i:food" / "g:gun"; packActs: id -> what its button does (rebuilt on every draw)
const PACK_ITEMS = [ // supplies: count from the game state, limit from the backpack level
  { id: "food", res: "food", key: "food", icon: "\u{1F34E}", name: "Food", desc: "Wild fruit and rations. Eating restores hunger.", use: { label: "Eat", hint: "[1]", fn: () => triggerEat() } },
  { id: "water", res: "water", key: "water", icon: "\u{1F4A7}", name: "Water", desc: "Fresh water. Drinking restores thirst.", use: { label: "Drink", hint: "[2]", fn: () => triggerDrink() } },
  { id: "medkit", res: "medicine", key: "medkits", icon: "\u{1FA79}", name: "Medkit", desc: "Heals you when you are hurt.", use: { label: "Use", hint: "", fn: () => useMedkit() } },
  { id: "wood", res: "wood", key: "wood", icon: "\u{1FAB5}", name: "Wood", desc: "Needed for shelters and for crafting a spear.", use: { label: "Craft spear", hint: "", fn: () => triggerCraftSpear() } },
  { id: "stone", res: "stone", key: "stone", icon: "\u{1FAA8}", name: "Stone", desc: "Rough stone gathered on the island." },
  { id: "ammo", res: null, key: "ammo", icon: "\u{1F525}", name: "Flares", desc: "Rounds for the flare gun." },
  { id: "shells", res: null, key: "shells", icon: "\u{1F4A5}", name: "Shells", desc: "Shells for the shotgun. The shop sells more." },
];
const PACK_ACTIONS = [ // phones only: they replace the build / sit / craft / parts buttons on the game screen
  { id: "build", icon: "🏕", name: "Build shelter", fn: () => triggerBuild() },
  { id: "craft", icon: "🔨", name: "Craft spear", fn: () => triggerCraftSpear() },
  { id: "sit", icon: "🪑", name: "Rest", fn: () => { G.sitting = !G.sitting; } },
  { id: "parts", icon: "📋", name: "Vehicle parts", fn: () => { G.partsOpen = true; } },
];
function packGear(v) { // single items you carry (not counted): weapons first, then lights and tools. tag = a small badge, use = the button on its card
  const out = [], wpn = activeWeapon(v), eq = (k) => wpn === k && !G.holstered;
  const weapon = (id, icon, name, desc) => out.push({ id, icon, name, desc, tag: eq(id) ? "Equipped" : "", use: eq(id) ? { label: "Put away", hint: "[H]", fn: () => toggleHolster() } : { label: "Equip", hint: "", fn: () => { G.weapon = id; G.holstered = false; } } });
  if (v.hasGun) weapon("gun", "\u{1F52B}", "Flare gun", "Fires a flare. Loaded: " + (v.mag || 0) + ", reserve: " + (v.ammo || 0) + ". [Z] reloads.");
  if (v.hasShotgun) weapon("shotgun", "\u{1F4A5}", "Shotgun", "Hits every zombie in front of you. Loaded: " + (v.magS || 0) + ", reserve: " + (v.shells || 0) + ". [Z] reloads.");
  if (v.hasSpear) weapon("spear", "\u{1F531}", "Spear", "A crafted melee weapon.");
  if (v.hasBane) weapon("bane", "⚔️", "Warden's Bane", "A weapon made to fight the Warden.");
  if (v.hasTorch) out.push({ id: "torch", icon: "\u{1F526}", name: "Torch", desc: "A light. You can carry a torch or a flashlight, not both.", tag: G.torchStowed ? "" : "In hand", use: { label: G.torchStowed ? "Take out" : "Put away", hint: "[J]", fn: () => toggleTorchStow() } });
  if (v.hasFlashlight) out.push({ id: "flashlight", icon: "\u{1F4A1}", name: "Flashlight", desc: "A light for caves and the night.", tag: G.flashOn ? "On" : "", use: { label: G.flashOn ? "Turn off" : "Turn on", hint: "[L]", fn: () => toggleFlashlight() } });
  if (v.hasShovel) out.push({ id: "shovel", icon: "⛏️", name: "Shovel", desc: "Digs up what is buried." });
  if (v.hasBreaker) out.push({ id: "breaker", icon: "🔨", name: B.sealedCave.text.breakerName, desc: B.sealedCave.text.breakerDesc });
  if (v.sprayTaken) out.push({ id: "spray", icon: "🧴", name: B.spray.text.name, desc: B.spray.text.desc + " Puffs left: " + (v.sprays || 0) + ".", use: { label: "Spray", hint: "[R]", fn: () => useSpray() } });
  return out;
}
function packTotals(v) { // what the header shows: everything counted against the backpack, and its limit ("Unlimited" once the top level is reached)
  let used = 0, cap = 0, inf = false;
  for (const it of PACK_ITEMS) { if (!it.res) continue; used += Math.max(0, Math.floor(Number(v[it.key]) || 0)); const c = capacityOf(v, it.res); if (c === Infinity) inf = true; else cap += c; }
  return { used, cap, inf };
}
const posNow = () => (player ? { x: +player.position.x.toFixed(2), y: +(player.position.y - (G.jumpY || 0)).toFixed(2), z: +player.position.z.toFixed(2), c: G.inCave || "" } : {}); // where I stand (a one-player game sends no positions, so drops / pickups carry it)
const SHARE_IDS = ["food", "water", "medkit", "wood", "ammo", "shells"]; // what can be handed to the friend (the weapons are in packGear)
function friendNear() { // co-op: the friend is alive and close enough to hand things over (the server allows a little more)
  if (!pairOn() || !player || !G.partner || G.partner.dead || (G.view && G.view.dead)) return false;
  const f = remote.partner(); return !!f && (f.c || "") === (G.inCave || "") && Math.hypot(f.x - player.position.x, f.z - player.position.z) <= 10;
}
const pooledWood = (v) => (v.wood || 0) + (friendNear() ? (G.partner.wood || 0) : 0); // wood for a shelter: mine plus the friend's, when they stand next to me
function renderPack(v, force) {
  const sig = [v.backpackLevel, v.food, v.water, v.wood, v.stone, v.medkits, v.ammo, v.shells, v.mag, v.magS, v.hasGun, v.hasShotgun, v.hasSpear, v.hasBane, v.hasTorch, v.hasFlashlight, v.hasShovel, v.hasBreaker, G.weapon, G.holstered, G.flashOn, G.torchStowed, packSel, friendNear(), JSON.stringify(G.giveQty || {})].join("|");
  if (!force && sig === packSig) return;
  packSig = sig; packActs = {};
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const near = friendNear();
  const giveHtml = (item, n, weapon) => { // co-op: put it on the ground where you stand, for anybody (the friend) to pick up; how many: the − / + buttons
    if (!item || n <= 0 || (!pairOn() && !weapon)) return ""; // one player can only put down weapons / lights, not supplies
    const q = weapon ? 1 : Math.max(1, Math.min(n, G.giveQty && G.giveQty[item] || 1));
    const step = weapon ? "" : '<div class="pk-step"><button type="button" class="pk-sb" data-gstep="' + item + ':-1" aria-label="Less">−</button><b>' + q + '</b><button type="button" class="pk-sb" data-gstep="' + item + ':1" aria-label="More">+</button><button type="button" class="pk-sb pk-max" data-gstep="' + item + ':max">Max</button></div>';
    const what = weapon ? "" : " " + q;
    return step + '<div class="pk-btns"><button type="button" class="pk-btn" data-dropitem="' + item + ":" + q + '">Drop' + what + "</button></div>";
  };
  const detail = (id, desc, use, give) => { // what opens under the row / card you tapped: the description and its Use button
    let btn = ""; if (use) { packActs[id] = use.fn; btn = '<div class="pk-btns"><button type="button" class="pk-btn" data-use="' + id + '">' + esc(use.label) + (use.hint && !isTouch ? " <small>" + esc(use.hint) + "</small>" : "") + "</button></div>"; }
    return '<div class="pk-detail"><p>' + esc(desc) + "</p>" + btn + (give || "") + "</div>";
  };
  const t = packTotals(v);
  const rows = PACK_ITEMS.map((it) => {
    const id = "i:" + it.id, n = Math.max(0, Math.floor(Number(v[it.key]) || 0)), cap = it.res ? capacityOf(v, it.res) : Infinity, inf = cap === Infinity, sel = packSel === id;
    return '<div class="pk-item' + (sel ? " sel" : "") + (n <= 0 ? " empty" : "") + (!inf && n >= cap ? " full" : "") + '"><button type="button" class="pk-row" data-sel="' + id + '"><span class="pk-tile">' + it.icon + '</span><span class="pk-meta"><span class="pk-nm">' + esc(it.name) + '</span><span class="pk-bar"><span style="width:' + (inf ? Math.min(100, n) : Math.min(100, n / cap * 100)) + '%"></span></span></span><span class="pk-q">' + n + "<i>" + (inf ? "" : "/" + cap) + "</i></span></button>" + (sel ? detail(id, it.desc, it.use && n > 0 ? it.use : null, giveHtml(SHARE_IDS.includes(it.id) ? it.id : "", n, false)) : "") + "</div>";
  }).join("");
  const gear = packGear(v);
  const cards = gear.length ? gear.map((g) => {
    const id = "g:" + g.id, sel = packSel === id;
    return '<div class="pk-item pk-gearitem' + (sel ? " sel" : "") + (g.tag === "Equipped" || g.tag === "In hand" || g.tag === "On" ? " eq" : "") + '"><button type="button" class="pk-row" data-sel="' + id + '"><span class="pk-tile">' + g.icon + '</span><span class="pk-meta"><span class="pk-nm">' + esc(g.name) + '</span>' + (g.tag ? '<span class="pk-tag">' + esc(g.tag) + "</span>" : "") + "</span></button>" + (sel ? detail(id, g.desc, g.use, ["gun", "spear", "shotgun", "torch", "flashlight"].includes(g.id) ? giveHtml(g.id, 1, true) : (!pairOn() && CARRY_DEFS[g.id] ? '<div class="pk-btns"><button type="button" class="pk-btn" data-dropcarry="' + g.id + '">Drop</button></div>' : "")) : "") + "</div>";
  }).join("") : '<div class="pk-none">Nothing equipped yet. Find a weapon or a light.</div>';
  const actions = isTouch ? '<div class="pk-footbar">' + PACK_ACTIONS.map((a) => '<button type="button" class="pk-act" data-act="' + a.id + '"><span>' + a.icon + "</span>" + a.name + "</button>").join("") + "</div>" : ""; // phones: the less used actions sit in a bar at the bottom, always in reach, not on the game screen
  packEl.innerHTML = '<div class="pk-box"><div class="pk-head"><h3>BACKPACK</h3><span class="pk-level">' + (nextLevelOf(v) === null ? "Unlimited Backpack" : "Survival Pack") + '</span><span class="pk-cap"><b>' + t.used + "</b> / " + (t.inf ? "&infin;" : t.cap) + '</span><button type="button" class="pk-x" data-close="1" aria-label="Close">✕</button></div>' +
    '<div class="pk-body"><div class="pk-left"><div class="pk-sec">Equipment</div><div class="pk-list">' + cards + '</div></div><div class="pk-right"><div class="pk-sec">Supplies</div><div class="pk-list">' + rows + "</div></div></div>" + actions +
    (isTouch ? "" : '<div class="pk-foot">Click an item to see what it does &middot; [I] or [Esc] to close</div>') + "</div>";
}
function togglePack(force) {
  const open = force !== undefined ? force : !G.packOpen;
  if (open && (!G.view || !player || G.paused || G.escaping || G.view.gameOver || G.shopOpen || G.swapOpen)) return;
  G.packOpen = open; packEl.style.display = open ? "flex" : "none";
  if (open) { if (G.mapOpen) toggleBigMap(false); G.keys = {}; G.sprint = false; if (document.exitPointerLock) document.exitPointerLock(); packSel = ""; renderPack(G.view, true); }
}
packEl.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) { if (e.target === packEl) togglePack(false); return; }
  if (b.dataset.close) return togglePack(false);
  if (b.dataset.act) { const a = PACK_ACTIONS.find((x) => x.id === b.dataset.act); togglePack(false); if (a) a.fn(); return; } // an action closes the backpack, then does it
  if (b.dataset.sel !== undefined) { packSel = packSel === b.dataset.sel ? "" : b.dataset.sel; renderPack(G.view, true); return; } // tap a row: it opens (a second tap closes it) and shows what it does
  if (b.dataset.gstep) { // the − / + / Max next to "Give"
    const [item, how] = b.dataset.gstep.split(":"), v = G.view, key = item === "medkit" ? "medkits" : item, have = Math.max(1, Math.floor(Number(v && v[key]) || 1)), cur = (G.giveQty && G.giveQty[item]) || 1;
    (G.giveQty || (G.giveQty = {}))[item] = how === "max" ? have : Math.max(1, Math.min(have, cur + +how)); renderPack(v, true); return;
  }
  if (b.dataset.dropcarry) { dropCarried(b.dataset.dropcarry); packSel = ""; renderPack(G.view, true); return; } // one player: the weapon / light goes on the ground next to you
  if (b.dataset.dropitem) { const [item, q] = b.dataset.dropitem.split(":"); G.lastShareAt = performance.now(); send({ type: "action", action: { type: "drop_item", item, qty: +q, ...posNow() } }); playTone({ freq: 360, type: "triangle", duration: 0.12, gain: 0.2, slideTo: 220 }); return; }
  if (b.dataset.give) { const [item, q] = b.dataset.give.split(":"); if (!friendNear()) { showHint("Stand next to your friend first"); sfxDenied(); return; } send({ type: "action", action: { type: "give_item", item, qty: +q } }); sfxPickup(); return; }
  if (b.dataset.use !== undefined) { const fn = packActs[b.dataset.use]; if (fn) fn(); renderPack(G.view, true); } // the Use button; the counts redraw from the server view as they change
});
{ const pb = document.getElementById("packBtn"); if (pb) pb.addEventListener("click", (e) => { e.stopPropagation(); togglePack(); }); }
// Weapon / light carrying limits (BALANCE.backpack): returns why a pickup of this kind is refused right now, or null. "weapon" = flare gun, spear,
// Warden's Bane; "light" = torch, flashlight. The Unlimited Backpack lifts the weapon limit; you can only ever carry one light.
const CARRY_DEFS = {
  gun: { kind: "weapon", name: "Flare gun", has: (v) => !!v.hasGun },
  spear: { kind: "weapon", name: "Spear", note: "you can craft it again with wood", has: (v) => !!v.hasSpear },
  bane: { kind: "weapon", name: "Warden's Bane", has: (v) => !!v.hasBane },
  shotgun: { kind: "weapon", name: "Shotgun", note: "bought with UC: it is gone once you put it down", has: (v) => !!v.hasShotgun },
  torch: { kind: "light", name: "Torch", has: (v) => !!v.hasTorch },
  flashlight: { kind: "light", name: "Flashlight", has: (v) => !!v.hasFlashlight },
};
// What you carry of this kind right now. A gun / spear that was just dropped still shows in the server view for a moment: it no longer counts.
function heldKeys(kind) {
  const v = G.view, now = performance.now(), dr = G.dropping || {};
  return v ? Object.keys(CARRY_DEFS).filter((k) => CARRY_DEFS[k].kind === kind && CARRY_DEFS[k].has(v) && !(now - (dr[k] || -1e9) < 3000)) : [];
}
function carryBlock(kind) {
  const v = G.view; if (!v) return null;
  return heldKeys(kind).length >= (kind === "weapon" ? weaponCapOf(v) : lightCapOf(v)) ? B.backpack.carryText[kind === "weapon" ? "weapons" : "lights"] : null;
}
// Swapping: when your hands are full the pickup asks which carried item to put down; it goes back on the ground next to you (the spear is just left
// behind), and the new one is taken straight away.
function rememberCarried(key, mesh, item) { // called when a pickup is taken, so that it can be put back on the ground later (item = its ammoBoxes entry, null for the gun)
  const m = G.carried || (G.carried = {});
  if (!m[key]) m[key] = { mesh, dy: mesh.position.y - islandHeight(mesh.position.x, mesh.position.z), item }; // dy: how high it lies above the ground (kept from the first time)
  m[key].item = item;
  if (G.dropping) delete G.dropping[key];
}
function dropCarried(key) {
  const def = CARRY_DEFS[key]; if (!def || !player) return;
  const c = (G.carried || {})[key], x = player.position.x + 0.8, z = player.position.z, ground = player.position.y - (G.jumpY || 0);
  (G.dropping || (G.dropping = {}))[key] = performance.now();
  if (key === "gun" || key === "spear" || key === "shotgun") send({ type: "action", action: { type: key === "gun" ? "drop_gun" : key === "shotgun" ? "drop_shotgun" : "drop_spear" } });
  else send({ type: "action", action: { type: "drop_gear", item: key } }); // bane / torch / flashlight
  if (c && key === "gun") { c.mesh.position.set(x, ground, z); scene.add(c.mesh); gunPickup = { mesh: c.mesh, pos: new THREE.Vector3(x, ground, z) }; }
  else if (c && c.item) { c.mesh.position.set(x, ground + c.dy, z); c.item.pos.set(x, ground + c.dy, z); softShow(c.mesh); c.item.taken = false; }
  playTone({ freq: 360, type: "triangle", duration: 0.12, gain: 0.2, slideTo: 220 });
  showHint(def.name + " put down");
}
var swapEl = document.createElement("div"); // var: the world reset may run before this line
swapEl.id = "swap";
document.getElementById("app").appendChild(swapEl);
let swapNext = null;
function closeSwap() { G.swapOpen = false; swapNext = null; if (swapEl) swapEl.style.display = "none"; }
function openSwap(kind, newName, takeNew) {
  if (!G.view || !player || G.paused || G.escaping || G.view.gameOver) return;
  swapNext = takeNew; G.swapOpen = true;
  const rows = heldKeys(kind).map((k) => '<div class="shop-item"><div class="shop-info"><b>' + CARRY_DEFS[k].name + "</b>" + (CARRY_DEFS[k].note ? "<small>" + CARRY_DEFS[k].note + "</small>" : "") + '</div><button data-drop="' + k + '">Put down</button></div>').join("");
  swapEl.innerHTML = '<div class="shop-box"><h3><span>Hands full</span></h3><div class="shop-note">' + B.backpack.carryText[kind === "weapon" ? "weapons" : "lights"] + " Put one down to take the " + newName + ".</div>" + rows +
    '<div class="shop-foot"><span></span><button data-close="1">Cancel</button></div></div>';
  swapEl.style.display = "flex"; if (document.exitPointerLock) document.exitPointerLock();
}
swapEl.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) { if (e.target === swapEl) closeSwap(); return; }
  if (b.dataset.close) return closeSwap();
  if (b.dataset.drop) { const next = swapNext; dropCarried(b.dataset.drop); closeSwap(); if (next) next(); }
});
// The torch, flashlight, Bane and shovel are kept by the server (state.hasTorch ...): the client mirrors them every frame, so a refresh or a
// reconnect gives them back. The on / off switches (flashlight lit, torch put away) stay on the client.
function syncGear() {
  const v = G.view; if (!v) return;
  const live = !(G.menuMode || v.gameOver || v.win); // on the menu and on the end screens you carry nothing (as before)
  G.hasTorch = live && !!v.hasTorch; G.hasFlashlight = live && !!v.hasFlashlight; G.hasBane = live && !!v.hasBane; G.hasShovel = live && !!v.hasShovel; G.hasBreaker = live && !!v.hasBreaker;
  if (!G.hasFlashlight) G.flashOn = false;
  if (!G.hasTorch) G.torchStowed = false;
}
function updateBackpackHud(v) {
  if (G.wheelOpen) wheelTick(v);
  if (G.swapOpen && (v.gameOver || G.paused || G.escaping)) closeSwap();
  if (G.tipsOpen && (v.gameOver || G.paused || G.escaping)) toggleTips(false);
  if (G.shopOpen && (v.gameOver || G.paused || G.escaping)) toggleShop(false); // never leave the shop on top of the end screen / pause menu
  if (G.shopOpen) renderShop(v);
  if (G.packOpen && (v.gameOver || G.paused || G.escaping)) togglePack(false); // never leave the pack on top of the end screen / pause menu
  if (G.packOpen) renderPack(v);
  for (const [id, key, res] of [["inv-wood", "wood", "wood"], ["inv-food", "food", "food"], ["inv-water", "water", "water"], ["inv-medkit", "medkits", "medicine"]]) {
    const el = document.getElementById(id); if (!el) continue;
    const n = v[key] || 0, cap = capacityOf(v, res), text = String(n); // the limit is enforced silently; only the count is shown (amber when at the limit)
    if (el.textContent !== text) el.textContent = text;
    el.parentElement.classList.toggle("full", n >= cap);
  }
}

// ── Action wheel: key Q (or the 🧭 button on a phone) ──────────────────────────────────────────────────────────
// A ring of the everyday actions for new players. It only CALLS the functions the keys already call (triggerEat, useMedkit, ...), so no rules, no
// server messages and no multiplayer state are new. While it is open the game keys are swallowed and walking stops (like the backpack); the world
// itself keeps running, so a friend's game is never frozen. Slices that cannot be used right now stay in place but are greyed out.
var wheelEl = document.createElement("div"); // var: the world reset may run before this line
wheelEl.id = "wheel";
document.getElementById("app").appendChild(wheelEl);
const wheel = { page: "main", hover: -1, msg: "", cave: null, built: "", labels: [] };
function wheelRelock() { if (!isTouch && started && !G.paused && !G.packOpen && !G.swapOpen && !G.shopOpen) lockPointer(); }
function wheelItems(v) {
  const o = ownedWeapons(v), CT = B.caves.text, ST = B.spray.text;
  if (wheel.page === "weapons") {
    const aw = activeWeapon(v);
    return [
      { icon: "\u{1F501}", label: "Switch", tip: "Next weapon", key: "X", ok: o.length > 1, why: "You need two weapons to switch.", run: switchWeapon },
      { icon: "✋", label: G.holstered ? "Draw" : "Holster", tip: G.holstered ? "Take the weapon out" : "Put the weapon away", key: "H", ok: o.length > 0, why: "You have no weapon yet.", run: toggleHolster },
      { icon: "\u{1F504}", label: "Reload", tip: "Reload the gun in your hand", key: "Z", ok: aw === "gun" || aw === "shotgun", why: "Take the flare gun or the shotgun in your hand to reload.", run: reloadGun },
      { icon: "◀", label: "Back", tip: "Back to the wheel", key: "", ok: true, page: "main" },
    ];
  }
  const wood = pooledWood(v), food = v.food || 0, water = v.water || 0, meds = v.medkits || 0, sprays = v.sprays || 0;
  const camp = !!G.nearCampSpot, boat = !camp && !!G.nearBoatSpot;
  let buildOk = false, buildWhy = "Go to a shelter spot to build one.";
  if (camp) { buildOk = wood >= SHELTER_WOOD; buildWhy = "Need " + SHELTER_WOOD + " wood to build a shelter (" + wood + "/" + SHELTER_WOOD + ")."; }
  else if (boat) { const found = v.artifactsFound || 0, total = v.artifactsTotal || 5; buildOk = !v.boatBuilt && found >= total && !!v.hasFuel; buildWhy = v.boatBuilt ? "It is already built." : found < total ? vehicleText("needParts") + " (" + found + "/" + total + ")." : vehicleText("needFuel"); }
  return [
    { icon: "\u{1F34E}", label: "Food", tip: "Eat (" + food + " in reserve)", key: "", ok: food >= EAT_NEED, why: "Need " + EAT_NEED + " food in reserve (" + food + "/" + EAT_NEED + ").", run: triggerEat },
    { icon: "\u{1F4A7}", label: "Water", tip: "Drink (" + water + " in reserve)", key: "", ok: water >= DRINK_NEED, why: "Need " + DRINK_NEED + " water in reserve (" + water + "/" + DRINK_NEED + ").", run: triggerDrink },
    { icon: "\u{1FA79}", label: "Medkit", tip: "Heal (" + meds + " left)", key: "", ok: meds > 0 && v.health < 100, why: meds > 0 ? CT.medkitFull : CT.medkitNone, run: useMedkit },
    { icon: "\u{1F52B}", label: "Weapons", tip: "Switch, holster, reload", key: "", ok: o.length > 0, why: "You have no weapon yet. Craft a spear first.", page: "weapons" },
    { icon: "\u{1F526}", label: "Flashlight", tip: G.flashOn ? "Turn it off" : "Turn it on", key: B.caves.flash.key.toUpperCase(), ok: !!G.hasFlashlight, why: CT.noFlash, run: toggleFlashlight },
    { icon: "\u{1F525}", label: "Torch", tip: G.torchStowed ? "Take the torch out" : "Put the torch away", key: "J", ok: !!G.hasTorch, why: "You have not found a torch yet.", run: toggleTorchStow },
    { icon: "\u{1F9F4}", label: "Spray", tip: "Blind zombies in front (" + sprays + " left)", key: B.spray.key.toUpperCase(), ok: !!v.sprayTaken && sprays > 0, why: !v.sprayTaken ? ST.noneYet : ST.none, run: useSpray },
    { icon: "\u{1F528}", label: "Craft Spear", tip: "Craft a spear (15 wood)", key: "", ok: !v.hasSpear && (v.wood || 0) >= 15, why: v.hasSpear ? "You already have a spear." : "Need 15 wood to craft a spear (" + (v.wood || 0) + "/15).", run: triggerCraftSpear },
    { icon: "\u{1F3D5}", label: boat ? "Build Vehicle" : "Build Shelter", tip: boat ? "Build the escape vehicle" : "Build a shelter here", key: "B", ok: buildOk, why: buildWhy, run: triggerBuild },
    { icon: "\u{1F392}", label: "Backpack", tip: "Open your backpack", key: "I", ok: true, run: () => togglePack(true) },
  ];
}
function wheelBuild() { // draws the ring for the current page (once; wheelRefresh only flips classes / texts, so a click is never lost to a redraw)
  const items = wheelItems(G.view), n = items.length, R = 190, r = 76, gap = 2.6, step = 360 / n;
  const pt = (rad, deg) => { const a = deg * Math.PI / 180; return (rad * Math.cos(a)).toFixed(2) + " " + (rad * Math.sin(a)).toFixed(2); };
  let s = "";
  items.forEach((it, i) => {
    const a0 = -90 - step / 2 + i * step + gap / 2, a1 = a0 + step - gap, mid = (a0 + a1) / 2 * Math.PI / 180, mr = (R + r) / 2 + 2, cx = (mr * Math.cos(mid)).toFixed(1), cy = (mr * Math.sin(mid)).toFixed(1), big = step - gap > 180 ? 1 : 0;
    s += '<g class="wh-s" data-i="' + i + '"><path d="M' + pt(R, a0) + " A" + R + " " + R + " 0 " + big + " 1 " + pt(R, a1) + " L" + pt(r, a1) + " A" + r + " " + r + " 0 " + big + " 0 " + pt(r, a0) + ' Z"/>' +
      '<text class="wh-ic" x="' + cx + '" y="' + (+cy - 6) + '"></text><text class="wh-lb" x="' + cx + '" y="' + (+cy + 14) + '"></text></g>';
  });
  wheelEl.innerHTML = '<button type="button" class="wh-x" aria-label="Close">✕</button><div class="wh-box"><svg viewBox="-205 -205 410 410" xmlns="http://www.w3.org/2000/svg"><circle class="wh-ring" r="199"/>' + s + '<circle class="wh-hubc" r="68"/></svg><div class="wh-hub"><b></b><span></span></div></div>';
  wheel.built = wheel.page; wheel.labels = [];
  wheelEl.querySelectorAll(".wh-ic").forEach((el, i) => { el.textContent = items[i].icon; });
  wheelRefresh(G.view);
}
function wheelRefresh(v) {
  if (!v) return;
  const items = wheelItems(v), groups = wheelEl.querySelectorAll(".wh-s");
  if (groups.length !== items.length || wheel.built !== wheel.page) { wheelBuild(); return; }
  groups.forEach((g, i) => {
    const it = items[i];
    g.classList.toggle("dis", !it.ok);
    g.classList.toggle("hov", i === wheel.hover);
    if (wheel.labels[i] !== it.label) { // "Build Shelter" is two lines
      wheel.labels[i] = it.label; const lb = g.querySelector(".wh-lb"), w = it.label.split(" ");
      lb.innerHTML = w.length > 1 ? "<tspan x=\"" + lb.getAttribute("x") + "\">" + w[0] + "</tspan><tspan x=\"" + lb.getAttribute("x") + "\" dy=\"13\">" + w.slice(1).join(" ") + "</tspan>" : w[0];
    }
  });
  const hubB = wheelEl.querySelector(".wh-hub b"), hubS = wheelEl.querySelector(".wh-hub span"), hv = items[wheel.hover];
  let t, sub, bad = false;
  if (hv) { t = hv.label; sub = hv.ok ? hv.tip + (hv.key ? "  [" + hv.key + "]" : "") : hv.why; bad = !hv.ok; }
  else if (wheel.msg) { t = "Not now"; sub = wheel.msg; bad = true; }
  else { t = wheel.page === "weapons" ? "Weapons" : "Action wheel"; sub = isTouch ? "Tap an action" : "Pick an action · [Q] or [Esc] closes"; }
  if (hubB.textContent !== t) hubB.textContent = t;
  if (hubS.textContent !== sub) hubS.textContent = sub;
  hubS.classList.toggle("bad", bad);
}
function wheelPick(i) {
  const it = wheelItems(G.view)[i]; if (!it) return;
  if (!it.ok) { wheel.msg = it.why; wheel.hover = i; wheelRefresh(G.view); sfxDenied(); return; }
  if (it.page) { wheel.page = it.page; wheel.hover = -1; wheel.msg = ""; wheelBuild(); return; }
  closeWheel(false); it.run(); wheelRelock(); // (the backpack / swap panel that an action opens releases the mouse itself: wheelRelock skips then)
}
function openWheel() {
  const v = G.view;
  if (!v || !player || !started || G.paused || G.escaping || G.menuMode || v.gameOver || v.win || v.dead || G.spectator || G.wheelOpen || G.codeOpen || G.shopOpen || G.swapOpen || G.packOpen || G.tipsOpen) return;
  if (G.mapOpen) toggleBigMap(false);
  G.wheelOpen = true; G.keys = {}; G.sprint = false; joystickVec.x = joystickVec.y = 0;
  wheel.page = "main"; wheel.hover = -1; wheel.msg = ""; wheel.cave = G.inCave || null;
  wheelBuild(); wheelEl.style.display = "flex";
  if (document.exitPointerLock) document.exitPointerLock(); // the cursor comes back
}
function closeWheel(relock) {
  if (!G.wheelOpen) return;
  G.wheelOpen = false; G.wheelClosedAt = performance.now(); wheelEl.style.display = "none";
  if (relock) wheelRelock();
}
function wheelTick(v) { // every frame while open: shut it when something else takes over (death, end screen, pause, a cave door, the car or boat) and keep the slices up to date
  const cave = (G.inCave || null) !== wheel.cave;
  if (!started || G.paused || G.escaping || G.menuMode || v.gameOver || v.win || v.dead || G.spectator || G.packOpen || G.shopOpen || G.swapOpen || G.tipsOpen || G.mapOpen || G.codeOpen || cave) { closeWheel(cave); return; }
  wheelRefresh(v);
}
wheelEl.addEventListener("pointerover", (e) => { const s = e.target.closest(".wh-s"), i = s ? +s.dataset.i : -1; if (i !== wheel.hover) { wheel.hover = i; wheel.msg = ""; wheelRefresh(G.view); } });
wheelEl.addEventListener("pointerleave", () => { if (wheel.hover !== -1) { wheel.hover = -1; wheelRefresh(G.view); } });
wheelEl.addEventListener("click", (e) => { // (the overlay covers the game, so a click here can never reach the attack handler)
  e.stopPropagation();
  const s = e.target.closest(".wh-s"); if (s) { wheelPick(+s.dataset.i); return; }
  closeWheel(true); // the hub, the X or the dark background
});
wheelEl.addEventListener("contextmenu", (e) => e.preventDefault());

// ── Run stats, day summary card, end screen, best run ──────────────────────
// All client-side bookkeeping (the authoritative game rules in src/logic.js are untouched).
const BEST_KEY = "castaway.best";
const TOTAL_DAYS = 7;
function loadBest() {
  try {
    const b = JSON.parse(localStorage.getItem(BEST_KEY));
    if (b && typeof b === "object") return { days: +b.days || 0, parts: +b.parts || 0, runs: +b.runs || 0, wins: +b.wins || 0 };
  } catch { /* storage unavailable or corrupt: fall through */ }
  return { days: 0, parts: 0, runs: 0, wins: 0 };
}
function saveBest(b) { try { localStorage.setItem(BEST_KEY, JSON.stringify(b)); } catch { /* storage unavailable: skip */ } }
const RUN = { wood: 0, food: 0, water: 0, kills: 0, dist: 0, shelters: 0 };
const DAYSTATS = { wood: 0, food: 0, water: 0, kills: 0, dist: 0 };
const _lastPos = { x: 0, z: 0, set: false };
let lastDay = null, runSaved = false, daySummaryTimer = 0;
function resetRunStats() {
  for (const k in RUN) RUN[k] = 0;
  for (const k in DAYSTATS) DAYSTATS[k] = 0;
  _lastPos.set = false; lastDay = null; runSaved = false;
  clearTimeout(daySummaryTimer);
  document.getElementById("daySummary").classList.remove("show"); document.documentElement.classList.remove("daybanner");
}
function addGain(kind, n) { RUN[kind] += n; DAYSTATS[kind] += n; }
function registerKill() { RUN.kills++; DAYSTATS.kills++; }
function trackDistance() {
  if (!player) return;
  const x = player.position.x, z = player.position.z;
  if (_lastPos.set) {
    const d = Math.hypot(x - _lastPos.x, z - _lastPos.z);
    if (d < 3) { RUN.dist += d; DAYSTATS.dist += d; } // ignore teleports / respawns
  }
  _lastPos.x = x; _lastPos.z = z; _lastPos.set = true;
}
const daySummaryEl = document.getElementById("daySummary");
function showDaySummary(done) { // a short banner when a day ends (the day's counters start again)
  daySummaryEl.innerHTML = '<svg class="ds-icon" viewBox="0 0 24 24" fill="none" stroke="#ffb534" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4.6" fill="#ffc94d"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.9 1.9M16.8 16.8l1.9 1.9M18.7 5.3l-1.9 1.9M7.2 16.8l-1.9 1.9"/></svg>' +
    '<div><div class="ds-title">Day ' + done + ' complete</div><div class="ds-foot">A new day begins</div></div>';
  daySummaryEl.classList.add("show"); document.documentElement.classList.add("daybanner");
  clearTimeout(daySummaryTimer);
  daySummaryTimer = setTimeout(() => { daySummaryEl.classList.remove("show"); document.documentElement.classList.remove("daybanner"); }, 4500);
  for (const k in DAYSTATS) DAYSTATS[k] = 0;
}
function trackDay() {
  const v = G.view;
  if (!v || v.gameOver) return;
  if (lastDay !== null && v.day > lastDay && performance.now() > (G.dbgSkipUntil || 0)) showDaySummary(lastDay);
  lastDay = v.day;
}
function refreshMenuBest() {
  const b = loadBest(), el = document.getElementById("menuBest");
  const ic = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + "</svg>";
  el.innerHTML = b.runs
    ? '<span class="mb">' + ic('<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10 H20.5 M8 3 V7 M16 3 V7"/>') + "Best run: " + b.days + " day" + (b.days === 1 ? "" : "s") + " survived</span><i></i>" +
    '<span class="mb">' + ic('<path d="M4 20 L13 11 M15 4 L20 9 L17 12 L12 7 Z M5 5 L11 11"/>') + b.parts + "/" + B.parts.length + " parts</span><i></i>" +
    '<span class="mb">' + ic('<circle cx="14" cy="5" r="2"/><path d="M10 21 L12 14 L9 12 L11 8 L15 10 L18 13 M12 14 L15 21 M8 9 L5 12"/>') + b.runs + " run" + (b.runs === 1 ? "" : "s") + "</span>"
    : "";
}
// why the run ended (for the defeat screen): the Warden / a creature (it bit us in the last few seconds), the storm, or the body giving out (thirst, hunger, or nothing in particular)
function deathCauseOf(v) {
  const bit = performance.now() - (G.lastHitAtMs || 0) < 6000, kind = G.lastHitKind;
  if (bit && kind === "warden") return { title: "KILLED BY THE HOLLOW WARDEN", why: B.warden.deathText };
  if (bit) return { title: "KILLED BY A CREATURE", why: "A creature caught you." };
  if (v.weather === "storm") return { title: "KILLED BY THE STORM", why: "The storm was too much for you. Find shelter next time." };
  if (v.thirst <= 0) return { title: "YOU DIED", why: "You died of thirst." };
  if (v.hunger <= 0) return { title: "YOU DIED", why: "You starved." };
  return { title: "YOU DIED", why: "Your health ran out." };
}
function finishRun(v) {
  if (runSaved) return;
  runSaved = true;
  const daysSurvived = v.win ? v.day : Math.max(0, v.day - 1);
  const prev = loadBest();
  const newDays = daysSurvived > prev.days, newParts = v.artifactsFound > prev.parts;
  saveBest({ days: Math.max(prev.days, daysSurvived), parts: Math.max(prev.parts, v.artifactsFound), runs: prev.runs + 1, wins: prev.wins + (v.win ? 1 : 0) });
  const result = v.win ? "Escaped the island" : "Did not survive";
  const tile = (label, value, isNew) => '<div class="stat-tile' + (isNew ? " new" : "") + '"><b>' + value + "</b><span>" + label + (isNew ? " · NEW BEST" : "") + "</span></div>";
  document.getElementById("finalStats").innerHTML =
    tile("Result", result) +
    tile("Days survived", daysSurvived, newDays) +
    tile("Parts found", v.artifactsFound + "/" + v.artifactsTotal, newParts) +
    tile("Wood · food · water", RUN.wood + " · " + RUN.food + " · " + RUN.water) +
    tile("Creatures defeated", RUN.kills) +
    tile("Distance travelled", Math.round(RUN.dist) + " m") +
    tile("Shelters built", RUN.shelters);
  { // the winners' board ("Escape achieved!"): the same numbers, shown as a summary
    const two = (G.seats || []).length > 1, row = (l, val, yes) => '<div class="row"><span>' + l + "</span><b" + (yes ? ' class="yes"' : "") + ">" + val + "</b></div>";
    const wm = document.getElementById("winRows"), ws = document.getElementById("winSub");
    const win = !!v.win, dc = G.deathCause || { title: "YOU DIED", why: "" }, sw = document.getElementById("screen-win"), wc = document.getElementById("winCause");
    if (sw) sw.classList.toggle("lose", !win);
    document.getElementById("winTitle").textContent = win ? "ESCAPE ACHIEVED!" : dc.title;
    if (wc) { wc.textContent = win ? "" : dc.why; wc.style.display = win ? "none" : "block"; }
    document.getElementById("winContinue").innerHTML = win ? "CONTINUE &#9654;" : "RETRY &#9654;"; document.getElementById("winMenu").style.display = win ? "none" : "";
    if (ws) ws.textContent = win ? (two ? "Great work, Survivors! You built your way home!" : "Great work, Survivor! You built your way home!") : (two ? "Great effort, Survivors! Try again to conquer the island!" : "Great effort, Survivor! Try again to conquer the island!");
    const ok = (yes, text) => '<div class="row"><span>' + text[0] + "</span><b" + (yes ? ' class="yes"' : ' class="no"') + ">" + text[1] + "</b></div>";
    if (wm) wm.innerHTML = row("Total days survived", daysSurvived + (daysSurvived === 1 ? " Day" : " Days")) + (win ? row("Vehicle parts found", v.artifactsFound + "/" + v.artifactsTotal, v.artifactsFound >= v.artifactsTotal) : ok(v.artifactsFound >= v.artifactsTotal, ["Vehicle parts found", v.artifactsFound + "/" + v.artifactsTotal])) + row("Resources stockpiled", RUN.wood + RUN.food + RUN.water) + (win ? row(isBoatMap() ? "Boat completed" : "Vehicle repaired", "✓ Yes", true) : ok(false, [isBoatMap() ? "Boat completed" : "Vehicle repaired", "No ✗"])) + row("Survivors escaped", win ? (two ? 2 : 1) : 0) + row("Creatures defeated", RUN.kills);
  }
  const best = loadBest();
  document.getElementById("bestRun").textContent = "Best so far: " + best.days + " day" + (best.days === 1 ? "" : "s") + " · " + best.parts + "/" + v.artifactsTotal + " parts";
  refreshMenuBest();
}
// ── Threat feedback: red edge indicator, fear vignette, heartbeat ────────────
const threatEl = document.getElementById("threat");
const threatWedge = document.getElementById("threatWedge");
const fearEl = document.getElementById("fearVignette");
G.threatI = 0; G.threatRel = 0; G.fear = 0;
// Points a red chevron at the screen edge toward the nearest winding-up / close creature, or the last attacker.
function updateThreat(dt, now) {
  const shelter = isNearAnyShelter();
  const fx = Math.sin(G.yaw), fz = Math.cos(G.yaw);
  let best = 0, bdx = 0, bdz = 0;
  const px = player.position.x, pz = player.position.z;
  const consider = (c) => {
    const dx = c.position.x - px, dz = c.position.z - pz, d = Math.hypot(dx, dz);
    const i = c.userData.windupAt ? 1 : d < B.radar.range ? (0.25 + (1 - d / B.radar.range) * 0.5) : 0;
    if (i > best) { best = i; bdx = dx; bdz = dz; }
  };
  for (const c of creatures) consider(c);
  for (const c of guards) consider(c);
  for (const c of radarExtra) consider(c);
  for (const c of zombies) if (zombieAlive(c)) consider(c);
  if (G.hitUntil && now < G.hitUntil) {
    const i = (G.hitUntil - now) / 1400;
    if (i > best) { best = i; bdx = G.hitX - px; bdz = G.hitZ - pz; }
  }
  if (shelter) best = 0;
  if (best > 0) G.threatRel = Math.atan2(-bdx * fz + bdz * fx, bdx * fx + bdz * fz);
  G.threatI += (best - G.threatI) * Math.min(1, dt * 10);
  if (G.threatI < 0.03) { if (threatEl.style.display !== "none") threatEl.style.display = "none"; return; }
  threatEl.style.display = "block";
  const x = innerWidth / 2 + Math.sin(G.threatRel) * innerWidth * 0.42, y = innerHeight / 2 - Math.cos(G.threatRel) * innerHeight * 0.4;
  threatWedge.style.transform = "translate(" + x.toFixed(0) + "px," + y.toFixed(0) + "px) translate(-50%,-50%) rotate(" + G.threatRel.toFixed(3) + "rad)";
  threatWedge.style.opacity = Math.min(1, 0.4 + G.threatI * 0.8).toFixed(2);
}
// Screen vignette (and the heartbeat in updateAudio) ramps up as threats close in; calmer inside a shelter.
function updateFear(dt) {
  const near = Math.max(0, Math.min(1, 1 - nearestThreatDist / 14));
  let target = near * (isNearAnyShelter() ? 0.25 : G.view && G.view.isNight ? 1 : 0.7);
  if (G.wardenFear > target) target = G.wardenFear; // the Hollow Warden within vignetteRange (public/js/entities/warden.js)
  G.fear += (target - G.fear) * Math.min(1, dt * 3);
  const o = G.fear < 0.02 ? "0" : G.fear.toFixed(2);
  if (fearEl.dataset.o !== o) { fearEl.dataset.o = o; fearEl.style.opacity = o; }
}
// ── Guided start / tutorial ──────────────────────────────────────────────
// Client-side only: derives progress from the server view plus a few latched flags,
// so the authoritative game logic (src/logic.js) is untouched.
const TUT_KEY = "castaway.tutorial";
const SHELTER_WOOD = 10, EAT_NEED = 3, DRINK_NEED = 8;
function loadTutorialPref() { try { return localStorage.getItem(TUT_KEY) !== "off"; } catch { return true; } }
function saveTutorialPref(on) { try { localStorage.setItem(TUT_KEY, on ? "on" : "off"); } catch { /* storage unavailable */ } }
const T = { enabled: loadTutorialPref(), active: false, gotWood: false, drank: false, ate: false, doneAt: 0, scanAt: 0, sig: "" };
const TUT_COLORS = { wood: 0xffb347, water: 0x4bc3fa, food: 0xff6b6b, camp: 0xc8fa4b };
const tutMarkers = {};
function createTutMarker(color) {
  const g = new THREE.Group();
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.28, 14, 10, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })
  );
  beam.position.y = 7;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.0, 1.25, 28),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false })
  );
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.3;
  const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), new THREE.MeshBasicMaterial({ color, fog: false }));
  orb.position.y = 3.2;
  g.add(beam, ring, orb);
  g.userData = { beam, ring, orb, emph: 0, target: null };
  g.visible = false;
  scene.add(g);
  return g;
}
function tutMarker(kind) {
  if (!tutMarkers[kind]) {
    const m = tutMarkers[kind] = createTutMarker(TUT_COLORS[kind]);
    m.userData.beam.visible = m.userData.ring.visible = m.userData.orb.visible = false; // no glow / ground circle on any objective target: the shelter flag and the [B] prompt stay, the wood / food / water nodes are found by eye
  }
  return tutMarkers[kind];
}
function nearestNodeOfType(type) {
  let best = null, bd = Infinity;
  for (const n of nodes) {
    if (n.type !== type) continue;
    const dx = n.pos.x - player.position.x, dz = n.pos.z - player.position.z;
    const d = dx * dx + dz * dz;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}
function nearestFreeCampSpot() {
  const built = (G.view && G.view.shelters) || [];
  let best = null, bd = Infinity;
  for (const s of campSpots) {
    if (built.includes(s.id)) continue;
    const d = player.position.distanceTo(s.pos);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
function startTutorial() {
  T.gotWood = T.drank = T.ate = false; T.doneAt = 0; T.sig = ""; T.scanAt = 0;
  T.active = T.enabled;
  for (const k in tutMarkers) tutMarkers[k].visible = false;
}
function endTutorial(persistSkip) {
  T.active = false;
  for (const k in tutMarkers) tutMarkers[k].visible = false;
  document.getElementById("objective").style.display = "none";
  document.getElementById("tutHint").style.display = "none";
  if (persistSkip) { T.enabled = false; saveTutorialPref(false); syncTutorialToggle(); }
}
function syncTutorialToggle() {
  document.getElementById("tutOn").classList.toggle("selected", T.enabled);
  document.getElementById("tutOff").classList.toggle("selected", !T.enabled);
}
// Returns the single hint to show right now and which markers to emphasise.
function tutorialState(v) {
  const tap = isTouch ? "Tap" : "Press";
  const key = isTouch ? { E: "E", 1: "🍎", 2: "💧", B: "🏕" } : { E: "E", 1: "1", 2: "2", B: "B" };
  const woodName = G.map === "ruins" ? "rubble" : "tree";
  const night = v.time > 0.6 && !v.isNight;
  const nearType = G.nearNode ? G.nearNode.type : null;
  let hint, emph = null;
  if (!T.gotWood) {
    emph = "wood";
    // far-away "Walk to the glowing tree..." line switched off for now (only the marker circle shows); the near hint stays
    hint = nearType === "wood" ? tap + " " + key.E + " to gather wood" : ""; // : "Walk to the glowing " + woodName + " to gather wood";
  } else if (!T.drank) {
    emph = "water";
    if (v.water >= DRINK_NEED) hint = isTouch ? "Open your backpack and tap Drink" : tap + " " + key[2] + " to drink";
    else if (nearType === "water") hint = tap + " " + key.E + " to collect water (" + v.water + "/" + DRINK_NEED + ")";
    else hint = ""; // "Walk to the blue glow and collect water (" + v.water + "/" + DRINK_NEED + ") — creatures guard it!";
  } else if (!T.ate) {
    emph = "food";
    if (v.food >= EAT_NEED) hint = isTouch ? "Open your backpack and tap Eat" : tap + " " + key[1] + " to eat";
    else if (nearType === "food") hint = tap + " " + key.E + " to gather food (" + v.food + "/" + EAT_NEED + ")";
    else hint = ""; // "Walk to the red glow and gather food (" + v.food + "/" + EAT_NEED + ")";
  } else if (v.shelters.length === 0) {
    const pre = night ? "Night is falling! " : "";
    if (v.wood < SHELTER_WOOD) {
      emph = "wood";
      hint = pre + (nearType === "wood" ? tap + " " + key.E + " to gather wood" : "") + (nearType === "wood" ? " (" + v.wood + "/" + SHELTER_WOOD + ")" : ""); // far: "Gather wood for your shelter" switched off
    } else {
      emph = "camp";
      hint = G.nearCampSpot ? pre + tap + " " + key.B + " to build your shelter" : ""; // far: pre + "Walk to the green flag, then " + tap.toLowerCase() + " " + key.B + " to build";
    }
  }
  return { hint, emph };
}
const TUT_LABELS = ["Gather wood", "Collect water and drink", "Find food and eat", "Build a shelter before night"];
function updateTutorial(dt, now) {
  const hintEl = document.getElementById("tutHint");
  const objEl = document.getElementById("objective");
  const v = G.view;
  const playing = app.classList.contains("playing");
  if (!T.active || !v || !player || !playing || v.gameOver) {
    if (T.active && !playing) for (const k in tutMarkers) tutMarkers[k].visible = false;
    hintEl.style.display = "none";
    return;
  }
  if (v.wood > 0) T.gotWood = true;
  const done = [T.gotWood, T.drank, T.ate, v.shelters.length > 0];
  const allDone = done.every(Boolean);
  if (allDone && !T.doneAt) {
    T.doneAt = now;
    showHint("Tutorial complete — find all " + v.artifactsTotal + " parts and a can of fuel, repair the vehicle and escape!");
  }
  if (allDone && now - T.doneAt > 4500) { endTutorial(false); return; }

  // tracker (only touch the DOM when something changed)
  const cur = done.indexOf(false);
  const extra = [null, v.water < DRINK_NEED && cur === 1 ? " (" + v.water + "/" + DRINK_NEED + ")" : "", v.food < EAT_NEED && cur === 2 ? " (" + v.food + "/" + EAT_NEED + ")" : "", cur === 3 ? " (wood " + v.wood + "/" + SHELTER_WOOD + ")" : ""];
  const sig = done.join() + "|" + cur + "|" + extra.join();
  if (sig !== T.sig) {
    T.sig = sig;
    document.getElementById("objTitle").textContent = allDone ? "Tutorial complete!" : "Objectives";
    document.getElementById("objList").innerHTML = TUT_LABELS.map((l, i) =>
      '<li class="' + (done[i] ? "done" : i === cur ? "current" : "") + '">' + (done[i] ? "✔ " : "☐ ") + l + (i === cur ? (extra[i] || "") : "") + "</li>").join("");
  }
  objEl.style.display = "block";

  const st = allDone ? { hint: "", emph: null } : tutorialState(v);
  let hintText = st.hint;
  if (hintText) { hintEl.textContent = hintText; hintEl.style.display = "block"; } else hintEl.style.display = "none";

  // markers: re-target a few times a second, animate every frame
  if (now - T.scanAt > 300) {
    T.scanAt = now;
    const targets = { wood: nearestNodeOfType("wood"), water: nearestNodeOfType("water"), food: nearestNodeOfType("food"), camp: cur === 3 ? nearestFreeCampSpot() : null };
    for (const kind of ["wood", "water", "food", "camp"]) {
      const m = tutMarker(kind), t = targets[kind];
      m.userData.target = t;
      if (t) m.position.set(t.pos.x, t.pos.y, t.pos.z);
      m.visible = !!t && (kind !== "camp" || cur === 3) && !(kind === "water" && T.drank) && !(kind === "food" && T.ate) && !(kind === "wood" && cur > 3);
    }
  }
  const pulse = 0.5 + 0.5 * Math.sin(now * 0.004);
  for (const kind in tutMarkers) {
    const m = tutMarkers[kind], ud = m.userData;
    if (!m.visible) continue;
    ud.emph += ((st.emph === kind ? 1 : 0) - ud.emph) * Math.min(1, dt * 6);
    const s = 0.55 + ud.emph * 0.45;
    m.scale.set(s, 1, s);
    ud.beam.material.opacity = (0.15 + ud.emph * 0.3) * (0.7 + pulse * 0.3);
    ud.ring.material.opacity = 0.3 + ud.emph * 0.5;
    ud.ring.scale.setScalar(1 + pulse * 0.25);
    ud.orb.position.y = 3.2 + Math.sin(now * 0.003) * 0.25;
    ud.orb.rotation.y = now * 0.002;
  }
}
let lastDoorHintAt = 0;
function checkWrongSideShelter(now) {
  if (now - lastDoorHintAt < 6000) return;
  const built = (G.view && G.view.shelters) || [];
  for (const spot of campSpots) {
    if (!built.includes(spot.id)) continue;
    const dx = player.position.x - spot.pos.x, dz = player.position.z - spot.pos.z;
    if (dx * dx + dz * dz < 3.4 * 3.4 && !isNearShelterEntrance(spot, SAFE_RADIUS)) {
      lastDoorHintAt = now;
      showHint("Enter through the door side");
      return;
    }
  }
}

// Crosshair: a thin white dot; a + while the flare gun is equipped. Flashes red on a gun hit.
const crosshairEl = document.getElementById("crosshair");
let crosshairHitUntil = 0;
function updateCrosshair() {
  const aw = activeWeapon(G.view);
  crosshairEl.classList.toggle("gun", aw === "gun" || aw === "shotgun"); // + while the flare gun or the shotgun is equipped, otherwise the dot
  crosshairEl.classList.toggle("hit", performance.now() < crosshairHitUntil);
}
function flashCrosshair() { crosshairHitUntil = performance.now() + 180; }
// Creatures killed by the spear get shoved back for a moment before they vanish.
const knockbacks = [];
function updateKnockbacks(dt) {
  const now = performance.now();
  for (let i = knockbacks.length - 1; i >= 0; i--) {
    const k = knockbacks[i], left = (k.until - now) / 250;
    if (left <= 0) { scene.remove(k.obj); knockbacks.splice(i, 1); continue; }
    k.obj.position.x += k.vx * dt * left; k.obj.position.z += k.vz * dt * left;
    k.obj.scale.setScalar(Math.max(0.05, k.s * (0.55 + 0.45 * left)));
  }
}
const MELEE_RANGE = 3.2;
const raycaster = new THREE.Raycaster();
let lastShotAt = 0;
// Reload [Z]: the client only ASKS (action "reload") and shows what the server says: v.mag / v.magS = loaded, v.ammo / v.shells = reserve, v.reloading = busy. The server moves the rounds
// after B.weaponMag.reloadMs and answers with the new counts; nothing is counted here.
let reloadPendingUntil = 0; // (a moment right after pressing Z, until the server's state says "reloading")
function isReloading() { return !!(G.view && G.view.reloading) || performance.now() < reloadPendingUntil; }
function sfxReload() { // click... clack ... click
  playNoiseBurst({ duration: 0.05, filterType: "bandpass", freq: 1800, q: 2, gain: 0.4 }); playTone({ freq: 320, type: "square", duration: 0.05, gain: 0.14, slideTo: 200 });
  setTimeout(() => { playNoiseBurst({ duration: 0.07, filterType: "bandpass", freq: 700, q: 1.5, gain: 0.5 }); playTone({ freq: 160, type: "square", duration: 0.08, gain: 0.2, slideTo: 90 }); }, 650);
  setTimeout(() => { playNoiseBurst({ duration: 0.05, filterType: "highpass", freq: 2600, q: 2, gain: 0.45 }); playTone({ freq: 520, type: "square", duration: 0.05, gain: 0.16, slideTo: 380 }); }, 1250);
}
const SERVER_OLD = "The game server is out of date (no magazines). Stop it (Ctrl+C), run npm start again, then refresh the page.";
function reloadGun() {
  const v = G.view; if (!v || !started || G.paused || G.dead || G.spectator || isReloading()) return;
  if (v.mag === undefined) { showHint(SERVER_OLD); return; } // (a server that was started before the magazines were added sends no v.mag at all)
  const aw = activeWeapon(v);
  if (aw !== "gun" && aw !== "shotgun") { showHint("Take the flare gun or the shotgun in your hand to reload."); return; }
  const mag = aw === "gun" ? v.mag || 0 : v.magS || 0, reserve = aw === "gun" ? v.ammo || 0 : v.shells || 0, max = aw === "gun" ? B.weaponMag.gun : B.weaponMag.shotgun;
  if (mag >= max) { showHint("Magazine is already full."); return; }
  if (reserve <= 0) { sfxEmptyGun(); showHint(aw === "gun" ? "No ammo to reload — find more!" : "No shells to reload — buy more in the shop [U]"); return; }
  reloadPendingUntil = performance.now() + 400;
  sfxReload(); kickWeapon(); setTimeout(kickWeapon, 650);
  send({ type: "action", action: { type: "reload", weapon: aw } }); // (the server checks it again, and moves the rounds when the time is over)
}
function fireGun() {
  const now = performance.now();
  if (now - lastShotAt < 600) return;
  if (isReloading()) { showHint("Reloading..."); return; }
  if (G.view && G.view.mag === undefined) { showHint(SERVER_OLD); return; }
  if (!G.view || !(G.view.mag > 0)) { sfxEmptyGun(); showHint(G.view && G.view.ammo > 0 ? "Press Z to reload" : "Out of ammo — find more!"); G.wpnHintUntil = 0; return; }
  lastShotAt = now;
  sfxGunFire();
  kickWeapon();
  send({ type: "action", action: { type: "fire_gun" } });
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  flareShot(camera.position.x, camera.position.y, camera.position.z, dir.x, dir.y, dir.z); // a flare burns / lures the Hollow Warden (warden.js)
  if (pairOn() && !simOwner()) sendEvt("wf", { ox: +camera.position.x.toFixed(2), oy: +camera.position.y.toFixed(2), oz: +camera.position.z.toFixed(2), dx: +dir.x.toFixed(3), dy: +dir.y.toFixed(3), dz: +dir.z.toFixed(3) }); // the computer that runs the Warden sees the flare too
  raycaster.set(camera.position, dir);
  raycaster.far = 26;
  const targets = creatures.concat(guards, zombieTargets());
  const hits = raycaster.intersectObjects(targets, true);
  let landed = false;
  let target = null;
  if (hits.length) {
    let obj = hits[0].object;
    while (obj.parent && targets.indexOf(obj) === -1) obj = obj.parent;
    if (targets.indexOf(obj) !== -1) target = obj;
  }
  if (!target) target = aimAssistTarget(dir, targets); // creatures are low and small: the thin mesh ray often passes over them
  if (target) landed = shotHit(target, B.sealedCave.hit.gun);
  if (!landed) { sfxMiss(); showHint("Missed!"); }
  muzzleFlash();
}
function muzzleFlash() {
  const flash = document.getElementById("gunFlash");
  if (flash) {
    flash.style.transition = "none";
    flash.style.opacity = "0.9";
    requestAnimationFrame(() => { flash.style.transition = "opacity 0.15s ease"; flash.style.opacity = "0"; });
  }
}
function shotHit(obj, zombieDamage) { // one shot (or one pellet blast) landed on obj: a zombie takes zombieDamage, a creature or guard dies, a creature the friend's computer runs is told
  if (obj.userData.isZombie) { flashCrosshair(); sfxHit(); damageZombie(obj, zombieDamage, player.position.x, player.position.z); }
  else if (pairOn() && !simOwner() && (obj.userData.nid || obj.userData.gid !== undefined)) { // a creature the friend's computer runs: tell it
    flashCrosshair(); sfxHit(); floatText("Hit!", "#ffd24a", obj.position); sendEvt("ch", obj.userData.nid ? { n: obj.userData.nid } : { g: obj.userData.gid });
  } else {
    flashCrosshair(); sfxHit(); floatText("Hit!", "#ffd24a", obj.position);
    obj.userData.health = (obj.userData.health || 1) - 1;
    if (obj.userData.health <= 0) {
      let idx = creatures.indexOf(obj);
      if (idx !== -1) { scene.remove(obj); creatures.splice(idx, 1); registerKill(); }
      else {
        idx = guards.indexOf(obj);
        if (idx !== -1) { scene.remove(obj); guards.splice(idx, 1); registerKill(); }
      }
    }
  }
  return true;
}
// The shotgun (bought with UC): one shot hits everything in a cone in front of you, up to B.shotgun.range metres. The server keeps the shells (fire_shotgun).
let lastShotgunAt = 0;
function fireShotgun() {
  const now = performance.now(), S = B.shotgun;
  if (now - lastShotgunAt < S.cooldownSecs * 1000) return;
  if (isReloading()) { showHint("Reloading..."); return; }
  if (!G.view || !(G.view.magS > 0)) { sfxEmptyGun(); showHint(G.view && G.view.shells > 0 ? "Press Z to reload" : "Out of shells — buy more in the shop [U]"); return; }
  lastShotgunAt = now;
  sfxGunFire(); sfxGunFire(); kickWeapon(); // (two layers of the gun sound: it is louder than the flare gun)
  send({ type: "action", action: { type: "fire_shotgun" } });
  const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
  const fx = Math.sin(G.yaw), fz = Math.cos(G.yaw), cosMin = Math.cos(S.halfAngle * Math.PI / 180);
  let landed = 0;
  for (const t of creatures.concat(guards, zombieTargets())) {
    const dx = t.position.x - player.position.x, dz = t.position.z - player.position.z, d = Math.hypot(dx, dz);
    if (d > S.range || d < 0.001 || (dx * fx + dz * fz) / d < cosMin) continue;
    if (t.userData.isZombie && t.userData.state === "dead") continue;
    shotHit(t, S.zombieDamage); landed++;
  }
  burst(camera.position.x + dir.x * 1.2, camera.position.y + dir.y * 1.2 - 0.2, camera.position.z + dir.z * 1.2, 0xffc060, 14);
  if (!landed) { sfxMiss(); showHint("Missed!"); }
  muzzleFlash();
}
// Aim assist: the creature counts as hit when the crosshair ray passes within a generous sphere around its body
// (radius grows slightly with distance), so a shot that visibly lines up with a monster actually lands.
const AIM_RANGE = 26;
const _aimV = new THREE.Vector3();
function aimAssistTarget(dir, targets) {
  let best = null, bestT = Infinity;
  for (const c of targets) {
    _aimV.set(c.position.x, c.position.y + 0.6, c.position.z).sub(camera.position);
    const along = _aimV.dot(dir);
    if (along < 1 || along > AIM_RANGE) continue;
    const perp = Math.sqrt(Math.max(0, _aimV.lengthSq() - along * along));
    const radius = Math.min(2.2, 0.85 + along * 0.05);
    if (perp <= radius && along < bestT) { bestT = along; best = c; }
  }
  return best;
}
let lastMeleeAt = 0;
function meleeAttack() {
  const now = performance.now();
  if (now - lastMeleeAt < 700) return;
  lastMeleeAt = now;
  const forward = new THREE.Vector3(Math.sin(G.yaw), 0, Math.cos(G.yaw));
  hitWarden(activeWeapon(G.view) === "bane" ? "bane" : "spear", forward.x, forward.z); // only the Warden's Bane hurts the Day 7 Warden
  const targets = creatures.concat(guards, zombieTargets());
  let hit = null, bestD = MELEE_RANGE;
  for (const t of targets) {
    const toT = new THREE.Vector3(t.position.x - player.position.x, 0, t.position.z - player.position.z);
    const d = toT.length();
    if (d < bestD && d > 0.001) {
      toT.normalize();
      if (toT.dot(forward) > 0.4) { hit = t; bestD = d; }
    }
  }
  if (hit && !hit.userData.isZombie && pairOn() && !simOwner() && (hit.userData.nid || hit.userData.gid !== undefined)) { // a creature the friend's computer runs: tell it (the spear kills), and let it go here at once
    sendEvt("ch", hit.userData.nid ? { n: hit.userData.nid, m: 1 } : { g: hit.userData.gid, m: 1 });
    if (hit.userData.nid) deadNids.set(hit.userData.nid, now);
    let ix = creatures.indexOf(hit); if (ix !== -1) creatures.splice(ix, 1); else { ix = guards.indexOf(hit); if (ix !== -1) guards.splice(ix, 1); }
    scene.remove(hit); sfxHit(); floatText("-1 HP", "#ff8a4a", hit.position);
  } else if (hit && hit.userData.isZombie) { // a zombie takes damage (spear / Bane) instead of dying outright
    damageZombie(hit, activeWeapon(G.view) === "bane" ? B.sealedCave.hit.bane : B.sealedCave.hit.melee, player.position.x, player.position.z);
    sfxFleshHit(); G.lungeUntil = now + 250; // (a dull thud: the tinny ping of sfxHit is for the creatures)
  } else if (hit) {
    let idx = creatures.indexOf(hit), gone = false;
    if (idx !== -1) { creatures.splice(idx, 1); gone = true; }
    else {
      idx = guards.indexOf(hit);
      if (idx !== -1) { guards.splice(idx, 1); gone = true; }
    }
    if (gone) {
      registerKill();
      const dx = hit.position.x - player.position.x, dz = hit.position.z - player.position.z, l = Math.hypot(dx, dz) || 1;
      knockbacks.push({ obj: hit, vx: dx / l * 14, vz: dz / l * 14, until: now + 250, s: hit.scale.x || 1 });
    }
    sfxHit();
    floatText("-1 HP", "#ff8a4a", hit.position);
    G.lungeUntil = now + 250; // step into the strike
  }
  sfxMelee();
  swingWeapon();
}

const DESERT_HAZE = new THREE.Color(0xe8cfa2), DAY_COL = new THREE.Color(0x9fd1ff), DUSK_COL = new THREE.Color(0xf0955c), NIGHT_COL = new THREE.Color(0x050914), STORM_COL = new THREE.Color(0x2b3038);
const CAVE_BG = new THREE.Color(B.caves.sky.fogColor), CAVE_BG_FOREST = new THREE.Color(B.caves.skyForest.fogColor);
const WARDEN_TINT = new THREE.Color(...B.warden.fxHunt.atmos.tint);
function caveSky() { // inside a cave: no sky, no sun, a little ambient so the walls are barely there; the flashlight and torch do the rest
  const SKY = G.map === "forest" ? B.caves.skyForest : B.caves.sky, BG = G.map === "forest" ? CAVE_BG_FOREST : CAVE_BG;
  scene.background = BG; scene.fog.color.copy(BG); scene.fog.density = SKY.fogDensity;
  skyDome.visible = false; rain.visible = false; setOutdoorsVisible(false);
  sun.intensity = 0; fill.intensity = 0; hemi.intensity = SKY.hemi; sun.position.set(0, -50, 12); sun.target.position.copy(player.position);
}
function updateSky(dt) {
  if (G.inCave && player) { caveSky(); return; }
  skyDome.visible = true; setOutdoorsVisible(true);
  const v = G.view;
  const time = v ? v.time : 0.3;
  let sky;
  if (time < 0.18) sky = NIGHT_COL.clone().lerp(DUSK_COL, time / 0.18);
  else if (time < 0.28) sky = DUSK_COL.clone().lerp(DAY_COL, (time - 0.18) / 0.1);
  else if (time < 0.68) sky = DAY_COL;
  else if (time < 0.78) sky = DAY_COL.clone().lerp(DUSK_COL, (time - 0.68) / 0.1);
  else if (time < 0.9) sky = DUSK_COL.clone().lerp(NIGHT_COL, (time - 0.78) / 0.12);
  else sky = NIGHT_COL;
  const stormy = v && v.weather === "storm";
  if (G.map === "ruins") sky = sky.clone().lerp(DESERT_HAZE, 0.55 * Math.min(1, (sky.r + sky.g + sky.b) / 1.6)); // dusty warm horizon, strongest in daylight
  if (stormy) sky = sky.clone().lerp(STORM_COL, 0.7);
  const wa = G.wardenAtmos || 0; // the Hollow Warden close by: the air thickens and turns a sick red-black
  if (wa > 0.02) sky = sky.clone().lerp(WARDEN_TINT, 0.5 * wa);
  scene.background = sky; scene.fog.color = sky;
  skyUniforms.horizon.value.copy(sky);
  phaseColor(skyUniforms.top.value, time, ZEN_NIGHT, ZEN_DUSK, ZEN_DAY);
  if (stormy) skyUniforms.top.value.lerp(ZEN_STORM, 0.7);
  skyDome.position.copy(camera.position);
  const fogTarget = (stormy ? 0.02 : v && v.isNight ? 0.014 : time > 0.68 || time < 0.28 ? 0.0115 : 0.0085) * (G.map === "ruins" ? 1.1 : 1.0); // a little more haze over the desert
  const clearDay = PHONE && !stormy && !(v && v.isNight) ? 0.6 : 1; // phones: a clearer day and dusk (the far land is not milky); night, storms and the Warden's air stay as thick as ever
  scene.fog.density += (fogTarget * clearDay * (1 + B.warden.fxHunt.atmos.fog * wa) - scene.fog.density) * Math.min(1, dt * 0.8);
  const angle = time * Math.PI * 2 - Math.PI / 2;
  sun.position.set(Math.cos(angle) * 50, Math.sin(angle) * 50 * (G.map === "ruins" ? 0.55 : 1), 12); // lower sun on the ruins = long shadows
  sun.target.position.copy(player.position);
  const alt = Math.max(0, Math.sin(angle));
  const lightBoost = Math.min(1, alt * 3);
  sun.intensity = (0.12 + lightBoost * 0.33 + alt * 1.2) * (stormy ? 0.4 : 1); // night is darker now: the torch matters
  hemi.intensity = (0.2 + lightBoost * 0.45 + alt * 0.5) * (stormy ? 0.6 : 1);
  fill.intensity = (0.16 + lightBoost * 0.14) * (stormy ? 0.5 : 1);

  rain.visible = !!stormy;
  if (stormy) {
    rain.position.set(player.position.x, 0, player.position.z);
    const arr = rain.geometry.attributes.position.array;
    for (let i = 0; i < RAIN_COUNT; i++) {
      arr[i * 3 + 1] -= dt * 22;
      if (arr[i * 3 + 1] < 0) arr[i * 3 + 1] = 18 + Math.random() * 4;
    }
    rain.geometry.attributes.position.needsUpdate = true;
  }

  const builtIds = (v && v.shelters) || [];
  const isNightNow = !!(v && v.isNight);
  for (const spot of campSpots) {
    const built = builtIds.includes(spot.id);
    spot.tent.visible = built;
    if (built) {
      const targetIntensity = isNightNow ? 1.1 + Math.sin(performance.now() / 110 + spot.id) * 0.18 + Math.random() * 0.05 : 0;
      spot.fire.intensity = THREE.MathUtils.lerp(spot.fire.intensity, targetIntensity, 0.06);
      const glowAmount = isNightNow ? 1.3 : 0;
      if (spot.tent.userData.lanternGlass) spot.tent.userData.lanternGlass.material.emissiveIntensity = THREE.MathUtils.lerp(spot.tent.userData.lanternGlass.material.emissiveIntensity, glowAmount, 0.06);
      if (spot.tent.userData.windowGlow) spot.tent.userData.windowGlow.material.emissiveIntensity = THREE.MathUtils.lerp(spot.tent.userData.windowGlow.material.emissiveIntensity, isNightNow ? 0.9 : 0, 0.06);
      const doorPivot = spot.tent.userData.doorPivot;
      if (doorPivot && player) {
        const nearDoor = isNearShelterEntrance(spot, 3.2);
        const targetAngle = nearDoor ? -2 : 0;
        doorPivot.rotation.y = THREE.MathUtils.lerp(doorPivot.rotation.y, targetAngle, 0.09);
      }
    } else if (spot.fire) {
      spot.fire.intensity = 0;
    }
  }
  for (const a of artifacts) if (a.mesh.visible) a.mesh.rotation.y += dt * 0.6;
  if (gunPickup) gunPickup.mesh.rotation.y += dt * 0.8;
  { const t = performance.now() / 1000; if (gunPickup) animatePickupBeam(gunPickup.mesh, t); for (const ab of ammoBoxes) if (!ab.taken) animatePickupBeam(ab.mesh, t + 1.3); }
}

// Environment audio: wind, crickets, leaf gusts, ruin creaks, cave echo / far-off creatures, and the shelter muffle. Called from updateAudio.
const ENV = { gustT: 6, creakT: 12, creatureT: 15, dripT: 3, wasCave: null };
function sfxDistantCreature() {
  if (creatureHush()) return; // something big, far away in the dark (it gets the cave echo through the creature bus)
  const gn = B.audio.ambience.cave.gain;
  playTone({ freq: 66 + Math.random() * 24, type: "sawtooth", duration: 1.9, gain: gn * 0.3, slideTo: 40, destination: creatureBus });
  playNoiseBurst({ duration: 1.4, filterType: "lowpass", freq: 240, q: 0.5, gain: gn * 0.5, destination: creatureBus });
}
function updateEnvAudio(dt) {
  if (!windGain) return;
  const A = B.audio, v = G.view, now = actx.currentTime, cave = G.inCave, ruins = G.map === "ruins", night = !!(v && v.isNight), storm = !!(v && v.weather === "storm");
  if (!!cave !== ENV.wasCave) { // stepping into (or out of) a cave
    ENV.wasCave = !!cave;
    if (cave) { pushToast(B.caves.text.echo, true); ENV.dripT = 1.5; playTone({ freq: 300, type: "sine", duration: 0.5, gain: 0.07, slideTo: 180, destination: creatureBus }); playNoiseBurst({ duration: 0.25, filterType: "bandpass", freq: 900, q: 0.8, gain: 0.05, destination: creatureBus }); } // a soft cue that goes through the cave echo
  }
  const E = ruins ? A.ambience.ruins : A.ambience.forest, mm = G.audioMuffle ? A.muffle.ambienceMult : 1;
  windGain.gain.setTargetAtTime(cave ? 0 : E.wind * (storm ? 0.4 : 1) * mm, now, 0.8);
  windFilter.frequency.setTargetAtTime(E.windHz * (night ? 0.8 : 1), now, 1.5);
  cricketGain.gain.setTargetAtTime(!cave && night && !storm && !ruins ? A.ambience.forest.crickets * mm : 0, now, 1.2);
  worldLP.frequency.setTargetAtTime(G.audioMuffle ? A.muffle.hz : cave ? A.ambience.cave.hushHz : 20000, now, cave ? 0.6 : A.muffle.rampSecs / 3); // caves: dull, close, quiet
  const send = cave && A.reverb.send[cave] ? A.reverb.send[cave] : 0;
  revIn.gain.setTargetAtTime(send, now, 0.25); if (cave) revLP.frequency.setTargetAtTime(A.reverb.tone[cave] || 3000, now, 0.2);
  const rr = (p) => p[0] + Math.random() * (p[1] - p[0]);
  ENV.gustT -= dt; ENV.creakT -= dt; ENV.creatureT -= dt; ENV.dripT -= dt;
  if (cave && ENV.dripT <= 0) { // a drop of water somewhere in the dark: short, high, and it rings in the echo
    ENV.dripT = rr(A.ambience.cave.dripEvery); const f = 1300 + Math.random() * 1100;
    playTone({ freq: f, type: "sine", duration: 0.16, gain: A.ambience.cave.dripGain, slideTo: f * 0.62, destination: creatureBus });
  }
  if (E.wind > 0 && !cave && !storm && !ruins && ENV.gustT <= 0) { ENV.gustT = rr(A.ambience.forest.leavesEvery); playNoiseBurst({ duration: 1.5, filterType: "bandpass", freq: 2100 + Math.random() * 800, q: 0.5, gain: 0.02 * mm, destination: ambBus }); } // a gust through the leaves
  if (!cave && ruins && ENV.creakT <= 0) { ENV.creakT = rr(A.ambience.ruins.creakEvery); playTone({ freq: 150 + Math.random() * 40, type: "sawtooth", duration: 1.2, gain: 0.012 * mm, slideTo: 85, destination: ambBus }); playNoiseBurst({ duration: 0.9, filterType: "lowpass", freq: 320, q: 0.5, gain: 0.018 * mm, destination: ambBus }); } // old stone settling
  if ((cave === "cave2" || cave === "cave3") && ENV.creatureT <= 0) { ENV.creatureT = rr(A.ambience.cave.creatureEvery); sfxDistantCreature(); }
}
function updateAudio(dt) {
  if (!actx || !tensionGain || !ambientGain) return;
  const now = actx.currentTime;
  updateEnvAudio(dt);
  const chaseRange = 16;
  const zombiesNearest = zombieNearDist <= nearestThreatDist + 0.01; // when the nearest danger is a zombie its own voice is the sound: the old creature growl and most of the throbbing drone would only muddy it
  const intensity = (nearestThreatDist < chaseRange ? THREE.MathUtils.clamp(1 - nearestThreatDist / chaseRange, 0, 1) : 0) * (zombiesNearest ? 0.4 : 1);
  tensionGain.gain.linearRampToValueAtTime(intensity * 0.6, now + 0.4);
  ambientGain.gain.linearRampToValueAtTime((0.5 - intensity * 0.25) * (G.inCave ? B.audio.ambience.cave.musicMult : 1) * (G.driving ? 0.2 : 1), now + 0.4); // the drone steps back while you drive
  G.growlTimer = (G.growlTimer || 0) - dt;
  if (nearestThreatDist < 22 && G.growlTimer <= 0) {
    if (!zombiesNearest) sfxGrowl(THREE.MathUtils.clamp(1 - nearestThreatDist / 22, 0.15, 1));
    G.growlTimer = 2 + Math.random() * 3;
  }
  const v = G.view;
  const stormy = v && v.weather === "storm";
  if (stormGain) stormGain.gain.linearRampToValueAtTime(stormy ? 0.55 : 0, now + 0.6);
  if (stormy) {
    G.thunderTimer = (G.thunderTimer || 0) - dt;
    if (G.thunderTimer <= 0) { sfxThunder(); G.thunderTimer = 4 + Math.random() * 6; }
  } else {
    G.thunderTimer = 0;
  }
  if (v) {
    // heartbeat: low health OR a creature closing in (G.fear, ~0 when safe)
    const urgency = Math.max(v.health < 35 ? 1 - v.health / 35 : 0, G.fear > 0.12 ? G.fear : 0);
    if (urgency > 0.05) {
      G.heartbeatTimer = (G.heartbeatTimer || 0) - dt;
      if (G.heartbeatTimer <= 0) {
        sfxHeartbeat(urgency);
        G.heartbeatTimer = Math.max(0.4, 1.3 - urgency * 0.9);
      }
    } else {
      G.heartbeatTimer = 0;
    }
    if (typeof G.lastHealth === "number" && v.health < G.lastHealth - 2) sfxHurtTick();
    G.lastHealth = v.health;
  }
}

// ── Phase 3 UI: the parts list (what you have, and the clues you found for the rest) and the code keypad ──────────────────────────
const partsPanel = document.createElement("div"); partsPanel.id = "partsPanel";
partsPanel.style.cssText = "position:fixed;right:12px;top:172px;width:208px;padding:8px 10px;border-radius:10px;background:rgba(10,14,12,.62);border:1px solid rgba(200,250,75,.25);color:#e8efe0;font:12px/1.35 ui-sans-serif,system-ui,sans-serif;z-index:12;pointer-events:none;display:none";
document.body.appendChild(partsPanel);
let partsPanelKey = "";
try { G.partsHidden = localStorage.getItem("hf:partsHidden") === "1"; } catch { /* storage blocked: the list just starts open */ }
function togglePartsPanel() { // P on a keyboard: fold the vehicle-parts list to a one-line reminder and bring it back
  G.partsHidden = !G.partsHidden;
  try { localStorage.setItem("hf:partsHidden", G.partsHidden ? "1" : "0"); } catch { /* not saved */ }
}
// A shuffled part nobody has explained yet: only a direction and a rough distance from the wreck, so it still has to be searched for.
function partVagueHint(name) {
  const at = partSpot(name), o = ZN.spots.shipwreck; if (!at || !o) return "";
  const dx = at.x - o.x, dz = at.z - o.z;
  return B.zones.text.partVague.replace("{dir}", EX_SECTORS[sectorOf(bearingOf(dx, dz))]).replace("{m}", String(Math.max(10, Math.round(Math.hypot(dx, dz) / 10) * 10)));
}
// Medium / Hard: a part is not on the land (not seen, not to be taken) until the floating note that tells where it lies has been picked up (the Hidden cave's note, and on Hard the Sealed cave's note for the other four)
function partNoteGated(i) {
  if (!gateFor(G.map, G.difficulty)) return false;
  const items = (G.view && G.view.items) || [], cfgN = G.cfgNotes || {};
  return !Object.keys(cfgN).some((id) => cfgN[id].floating && items.includes(id) && (cfgN[id].part || []).includes(i));
}
// The whole list and the lock code must always be seen: the panel is shown in full and, when the window is not tall enough, shrunk to fit (the mouse is locked to the game, so it cannot be scrolled).
function fitPartsPanel() {
  if (isTouch) return;
  const top = parseFloat(partsPanel.style.top) || 0;
  partsPanel.style.maxHeight = "none"; partsPanel.style.overflow = "visible"; partsPanel.style.transformOrigin = "top left"; partsPanel.style.transform = "";
  const h = partsPanel.offsetHeight; partsPanel._fitted = h > 0; if (!h) return;
  const avail = innerHeight - top - 64, k = h > avail ? Math.max(0.45, avail / h) : 1; // (64 px: the Menu button under it)
  if (k < 1) partsPanel.style.transform = "scale(" + k.toFixed(3) + ")";
}
function updatePartsPanel() {
  const v = G.view; if (!v || G.menuMode || v.gameOver || !document.getElementById("app").classList.contains("playing") || (isTouch && !G.partsOpen)) { if (partsPanel.style.display !== "none") partsPanel.style.display = "none"; return; }
  if (isTouch) { // phones: the list is a centred card opened with the 📋 button (it used to sit over the joystick); it stays open until its X is pressed (or 📋 again), so it can be scrolled and read
    Object.assign(partsPanel.style, { left: "50%", right: "auto", top: "8px", transform: "translateX(-50%)", width: "min(340px, 90vw)", maxHeight: "calc(100vh - 16px)", overflowY: "auto", overflowX: "hidden", touchAction: "pan-y", overscrollBehavior: "contain", webkitOverflowScrolling: "touch", pointerEvents: "auto", zIndex: "40", background: "rgba(10,14,12,.94)", paddingTop: "0" }); // (scrolls up and down inside itself; it only closes with its X button)
  } else { // on the left, right under the health / stamina / hunger / thirst box (or under the tutorial objectives while they are showing)
    const nowMs = performance.now(); if (nowMs - (partsPanel._posAt || 0) < 300) { /* position refreshed 3x a second is plenty */ } else {
      partsPanel._posAt = nowMs;
      const obj = document.getElementById("objective"), anchor = obj && obj.style.display !== "none" && obj.getBoundingClientRect().height > 0 ? obj : document.getElementById("stats");
      if (anchor) { const r = anchor.getBoundingClientRect(); partsPanel.style.left = Math.round(r.left) + "px"; partsPanel.style.right = "auto"; partsPanel.style.width = Math.round(r.width) + "px"; partsPanel.style.top = Math.round(r.bottom + 10) + "px"; fitPartsPanel(); }
    }
  }
  const items = v.items || [], found = v.foundArtifactIds || [], baseNotes = (B.zones.text.notes[G.map] || {}), cfgN = G.cfgNotes || {}, notes = {};
  for (const id in baseNotes) notes[id] = cfgN[id] ? Object.assign({}, baseNotes[id], cfgN[id]) : baseNotes[id]; for (const id in cfgN) if (!notes[id]) notes[id] = cfgN[id]; // (the difficulty's own notes, and what it changes in the old ones)
  const showAll = !!(G.map === "forest" && isDifficulty(G.difficulty) && DIFFICULTY_CONFIG[G.difficulty].showAllHints);
  const gate = gateFor(G.map, G.difficulty), gatedIds = gate ? Object.keys(cfgN).filter((id) => cfgN[id].floating && items.includes(id)).join(",") : ""; // Medium / Hard: a part is "???" until the floating note that explains it is picked up
  const collapsed = !isTouch && !!G.partsHidden;
  const key = (collapsed ? "folded|" : "") + (v.hasFuel ? "F|" : "") + hutsInfo().length + "|" + found.join(",") + "|" + items.join(",") + "|" + v.artifactsTotal + "|" + JSON.stringify(v.noteDigits || {}) + "|" + gatedIds + "|" + G.worldSeed + "|" + JSON.stringify(ZN.partAt || {}); // a new game (new seed / part layout) must redraw the hints
  if (key === partsPanelKey) { partsPanel.style.display = "block"; if (!partsPanel._fitted) fitPartsPanel(); return; } // (position above is refreshed every call)
  partsPanelKey = key;
  if (collapsed) { partsPanel.innerHTML = '<div style="font-weight:700;letter-spacing:.04em;color:#c8fa4b">📋 VEHICLE PARTS ' + found.length + "/" + B.parts.length + ' <span style="font-weight:400;opacity:.7">· press P to show</span></div>'; partsPanel.style.display = "block"; return; }
  let html = isTouch
    ? '<div style="position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 -10px 4px;padding:6px 6px 6px 10px;background:rgba(10,14,12,.98);border-bottom:1px solid rgba(200,250,75,.25)"><span style="font-weight:700;letter-spacing:.04em;color:#c8fa4b">VEHICLE PARTS ' + found.length + "/" + B.parts.length + '</span><button data-pclose="1" aria-label="Close" style="flex:none;width:34px;height:34px;border-radius:50%;border:1px solid rgba(200,250,75,.5);background:rgba(255,255,255,.08);color:#e8efe0;font:700 18px/1 system-ui,sans-serif;cursor:pointer;padding:0">×</button></div>'
    : '<div style="font-weight:700;letter-spacing:.04em;margin-bottom:4px;color:#c8fa4b">VEHICLE PARTS ' + found.length + "/" + B.parts.length + ' <span style="font-weight:400;opacity:.6">· P to hide</span></div>';
  B.parts.forEach((p, i) => {
    const got = found.includes("part-" + i);
    let hint = "";
    const open = !gate || Object.keys(cfgN).some((id) => cfgN[id].floating && items.includes(id) && (cfgN[id].part || []).includes(i)); // (Medium / Hard: only a floating note tells where a part is)
    if (!got && open) { if (showAll && partSpot(p.name)) hint = "This part is " + partWhere(p.name) + "."; else if (i < 3 || showAll) hint = partVagueHint(p.name) || (/^cave/.test(spotOfPart(ZN.partAt, p.name) || "") ? "" : (i < 3 ? p.hint : "")); for (const id in notes) { const n = notes[id]; if (items.includes(id) && n.hints && n.hints[i]) hint = n.hints[i].replace("{where}", partWhere(p.name)); } if (hint && spotOfPart(ZN.partAt, p.name) === "cabin" && !/key/i.test(hint)) hint += " Take the cabin key first: it is in the toolbox at the lumber camp."; }
    html += '<div style="opacity:' + (got ? 1 : 0.85) + '">' + (got ? '<span style="color:#7dff6b">\u2713</span> ' + partLabel(i) : '<span style="opacity:.6">\u25A1</span> ' + (hint ? partLabel(i) : "???")) + (hint ? '<div style="margin:0 0 3px 16px;font-size:11px;opacity:.7">' + hint + "</div>" : "") + "</div>";
  });
  {
    const fm = fuelMark(), fw = isBoatMap() ? "pitch" : "fuel can"; // where the fuel is: Easy a supply hut, Medium / Hard the Hidden cave
    if (fm) html += '<div style="margin-top:4px;opacity:.85"><span style="opacity:.6">□</span> ' + fw[0].toUpperCase() + fw.slice(1) + '<div style="margin:0 0 3px 16px;font-size:11px;opacity:.7">The ' + fw + " is in " + fm.where + ": look for the " + (isBoatMap() ? "bucket of pitch" : "red can") + " marked on the map (M).</div></div>";
    else if (v.hasFuel) html += '<div style="margin-top:4px"><span style="color:#7dff6b">✓</span> ' + fw[0].toUpperCase() + fw.slice(1) + "</div>";
  }
  { // the lock code: the digits you have found so far (a new random code every run)
    const nd = v.noteDigits || {}, cc = codeFor(G.map, G.difficulty);
    const shown = cc.mode === "single" ? (nd[singleCodeNote(cc)] ? String(nd[singleCodeNote(cc)].digit).split("").join(" ") : "? ? ?") : (B.zones.text.codeSlots[G.map] || []).map((id) => (nd[id] ? nd[id].digit : "?")).join(" ");
    const where = G.map === "ruins" ? (cc.mode === "single" ? (G.difficulty === "easy" || items.includes("n-hidden-parts") ? "The code is written in the watchtower." : "") : items.includes("n-hidden-parts") ? "One number at the dry riverbed, one at the watchtower, one in the Hidden cave." : "") : G.map === "forest" && (G.difficulty === "easy" || items.includes("n-hidden-parts") || items.includes("n-sealed-parts")) // Easy: always told; Medium / Hard: the glowing cave note says where the code is, shown here as a hint
      ? (cc.mode === "single" ? (cc.location === "tower" ? "The code is in the radio log at the radio tower." : cc.location === "waterfall" ? "The code is at the waterfall: take the note scratched in the rock behind the falling water." : "The code is at the " + cc.location + ".") : "One digit at the waterfall, one in the radio log at the radio tower, one in the Hidden cave.") : "";
    html += '<div style="margin-top:6px;padding-top:5px;border-top:1px solid rgba(255,255,255,.15)">LOCK CODE <b style="letter-spacing:.15em;color:#ffd24a">' + shown + "</b>" + (where ? '<div style="margin:2px 0 0;font-size:11px;opacity:.7">' + where + "</div>" : "") + "</div>";
  }
  partsPanel.innerHTML = html; partsPanel.style.display = "block"; fitPartsPanel();
}
// a 3-digit code lock (the research station / buried library keypad): up / down on each digit, Enter to try, Esc to leave
function trySolve(key, code) { // the SERVER checks the code: wait (up to 1.4 s) for "solved-<key>" to appear, or for its "wrong code" answer
  return new Promise((res) => {
    const t0 = performance.now(); G.lastError = null; send({ type: "action", action: { type: "solve_code", key, code } });
    const iv = setInterval(() => {
      const ok = G.view && (G.view.items || []).includes("solved-" + key);
      if (ok || (G.lastError && G.lastError.at > t0) || performance.now() - t0 > 6000) { clearInterval(iv); res(!!ok); }
    }, 40);
  });
}
function openCode(title, check, onOk, onBad) {
  if (G.codeOpen) return;
  G.codeOpen = true; for (const k in G.keys) G.keys[k] = false; if (document.pointerLockElement) document.exitPointerLock();
  const ov = document.createElement("div");
  ov.style.cssText = "position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);z-index:80;font:16px ui-sans-serif,system-ui,sans-serif;color:#eee";
  const box = document.createElement("div"); box.style.cssText = "background:#15191a;border:2px solid #c8fa4b;border-radius:14px;padding:20px 26px;text-align:center;min-width:240px";
  box.innerHTML = '<div style="font-weight:700;margin-bottom:12px">' + title + "</div>";
  const row = document.createElement("div"); row.style.cssText = "display:flex;gap:10px;justify-content:center;margin-bottom:14px"; box.appendChild(row);
  const digits = [0, 0, 0], els = [];
  const btn = (txt, fn) => { const b = document.createElement("button"); b.textContent = txt; b.style.cssText = "background:#222a2c;color:#eee;border:1px solid #556;border-radius:8px;padding:6px 14px;font-size:16px;cursor:pointer"; b.addEventListener("click", fn); return b; };
  for (let i = 0; i < 3; i++) { const col = document.createElement("div"); const num = document.createElement("div"); num.style.cssText = "font:700 34px ui-monospace,monospace;margin:4px 0"; num.textContent = "0"; els.push(num); col.append(btn("\u25B2", () => { digits[i] = (digits[i] + 1) % 10; num.textContent = digits[i]; }), num, btn("\u25BC", () => { digits[i] = (digits[i] + 9) % 10; num.textContent = digits[i]; })); row.appendChild(col); }
  const close = () => { G.codeOpen = false; ov.remove(); window.removeEventListener("keydown", onKey, true); if (!isTouch && !G.paused) lockPointer(); };
  let busy = false, enterBtn = null;
  const submit = async () => {
    if (busy) return; busy = true;
    if (enterBtn) { enterBtn.textContent = "Checking…"; enterBtn.disabled = true; } // the server is asked: show that something is happening
    const ok = await check(digits.join("")); busy = false;
    if (enterBtn) { enterBtn.textContent = "Enter"; enterBtn.disabled = false; }
    if (ok) { close(); onOk(); } else { onBad(); box.animate([{ transform: "translateX(-8px)" }, { transform: "translateX(8px)" }, { transform: "translateX(0)" }], { duration: 220 }); }
  };
  const act = document.createElement("div"); act.style.cssText = "display:flex;gap:10px;justify-content:center"; enterBtn = btn("Enter", submit); act.append(enterBtn, btn("Close", close)); box.appendChild(act); ov.appendChild(box); document.body.appendChild(ov);
  let cur = 0;
  const onKey = (e) => { // number keys type digits in order; arrows change the selected digit
    e.stopPropagation(); e.preventDefault(); const k = e.key;
    if (k === "Escape") close(); else if (k === "Enter") submit();
    else if (/^[0-9]$/.test(k)) { digits[cur] = +k; els[cur].textContent = k; cur = (cur + 1) % 3; }
    else if (k === "ArrowLeft") cur = (cur + 2) % 3; else if (k === "ArrowRight") cur = (cur + 1) % 3;
    else if (k === "ArrowUp") { digits[cur] = (digits[cur] + 1) % 10; els[cur].textContent = digits[cur]; } else if (k === "ArrowDown") { digits[cur] = (digits[cur] + 9) % 10; els[cur].textContent = digits[cur]; }
  };
  window.addEventListener("keydown", onKey, true);
}
// the watchtower lookout: E climbs up (you stand on the top, frozen), E again climbs down
function toggleLookout() {
  if (!ZN.lookoutTop || !player || G.climb) return;
  startClimb(!G.lookout);
}
// The climb: you walk to the foot of the ladder, climb it rung by rung (arms and legs alternate, the camera swings behind you), step in over the
// lip of the platform and walk to the middle; coming down is the same the other way round (you turn around at the lip and climb down facing the
// ladder). It is a timeline of straight segments: { a, b } points, how long it takes, which pose, and which way the body faces.
const CLIMB_UP = 2.4, CLIMB_DOWN = 3.0, CLIMB_RUNG = 0.42; // m/s going up, m/s going down, metres per step
function startClimb(up) {
  const L = ZN.lookoutTop; if (!L || !player || G.climb) return;
  const A = L.ladder, p = (lx, lz, y) => { const w = L.at(lx, lz); return { x: w.x, z: w.z, y }; };
  const base = L.at(A.x, A.zClimb), y0 = islandHeight(base.x, base.z), yT = y0 + L.h;
  const foot = p(A.x, A.zFoot, y0), on = p(A.x, A.zClimb, y0), onTop = p(A.x, A.zClimb, yT), inn = p(A.x, A.zStep, yT), ctr = p(0, 0, yT);
  const wall = Math.atan2(inn.x - onTop.x, inn.z - onTop.z); // facing the ladder / the tower
  const dist = (a, b) => Math.hypot(b.x - a.x, b.z - a.z, b.y - a.y);
  const walk = (a, b, h1, h0 = null) => ({ a, b, pose: "walk", h0, h1, secs: Math.max(0.35, dist(a, b) / 1.7) });
  const climb = (a, b, speed) => ({ a, b, pose: "climb", h0: wall, h1: wall, secs: dist(a, b) / speed });
  let segs;
  if (up) {
    const here = { x: player.position.x, z: player.position.z, y: player.position.y - (G.jumpY || 0) };
    segs = [walk(here, foot, wall), walk(foot, on, wall, wall), climb(on, onTop, CLIMB_UP), walk(onTop, inn, wall, wall), walk(inn, ctr, wall, wall)];
  } else {
    segs = [walk(ctr, inn, null), walk(inn, onTop, wall), climb(onTop, on, CLIMB_DOWN)];
    G.lookout = null;
  }
  G.climb = { up, segs, i: 0, t: 0, head: player.rotation.y, y0, yT, lastRung: -1 };
  if (G.vel) G.vel.x = G.vel.z = 0;
}
function cancelClimb() { // hit on the ladder: you let go and are on the ground at the foot of the tower
  const c = G.climb, L = ZN.lookoutTop; if (!c) return;
  const w = L && L.at(L.ladder.x, L.ladder.zFoot);
  if (w) player.position.set(w.x, islandHeight(w.x, w.z), w.z);
  G.climb = null; G.climbPose = null; G.lookout = null;
}
function stepClimb(dt) {
  const c = G.climb, L = ZN.lookoutTop;
  if (!c || !L) { G.climb = null; return { sprinting: false, resting: true, sitting: false }; }
  let seg = c.segs[c.i];
  c.t += dt;
  while (seg && c.t >= seg.secs) { c.t -= seg.secs; c.i++; seg = c.segs[c.i]; }
  if (!seg) { // arrived
    const last = c.segs[c.segs.length - 1].b;
    player.position.set(last.x, last.y, last.z);
    if (c.up) { G.lookout = { x: last.x, y: last.y, z: last.z }; if (L.onTop) L.onTop(); }
    G.climb = null; G.climbPose = null;
    return { sprinting: false, resting: true, sitting: false };
  }
  const u = Math.min(1, c.t / seg.secs), e = seg.pose === "climb" ? u : u * u * (3 - 2 * u); // steady on the ladder, eased when walking
  const x = seg.a.x + (seg.b.x - seg.a.x) * e, y = seg.a.y + (seg.b.y - seg.a.y) * e, z = seg.a.z + (seg.b.z - seg.a.z) * e;
  player.position.set(x, y, z);
  const move = Math.hypot(seg.b.x - seg.a.x, seg.b.z - seg.a.z);
  const hMove = move > 0.05 ? Math.atan2(seg.b.x - seg.a.x, seg.b.z - seg.a.z) : c.head;
  const h0 = seg.h0 === null ? hMove : seg.h0, h1 = seg.h1 === null ? hMove : seg.h1;
  c.head = h0 + wrapPi(h1 - h0) * Math.min(1, u * 1.6); // turns in the first part of the segment
  G.relYaw = wrapPi(c.head - G.yaw);
  const onLadder = seg.pose === "climb";
  if (onLadder) G.yaw += wrapPi(c.head - G.yaw) * (1 - Math.exp(-2.5 * dt)); // the camera swings behind you, looking at the ladder
  const phase = (y - c.y0) / CLIMB_RUNG * Math.PI; // one limb per rung
  const cp = G.climbPose || (G.climbPose = { phase: 0, amt: 0 });
  cp.phase = phase; cp.amt += ((onLadder ? 1 : 0) - cp.amt) * (1 - Math.exp(-12 * dt));
  if (onLadder) { const r = Math.floor(phase / Math.PI); if (r !== c.lastRung) { c.lastRung = r; playNoiseBurst({ duration: 0.07, filterType: "bandpass", freq: 600 + Math.random() * 200, q: 1.2, gain: 0.07 }); } } // a hand / foot taps the wood
  const curTpl = characterTemplates[attachedCharacterKey];
  if (playerMixer && curTpl && curTpl.acts) {
    setLocomotion(curTpl, onLadder ? "idle" : "walk", onLadder ? 0 : 1.7);
    playerMixer.update(dt);
    updateLocomotionFx(curTpl, dt);
    applyJumpPose(curTpl, dt);
  } else if (playerMixer) {
    playerMixer.update(dt);
  } else if (player.userData.legL) { // the plain stand-in character: legs and arms swing
    const sw = Math.sin(phase) * (onLadder ? 0.9 : 0.5);
    player.userData.legL.rotation.x = sw; player.userData.legR.rotation.x = -sw; player.userData.armL.rotation.x = -sw; player.userData.armR.rotation.x = sw;
  }
  return { sprinting: false, resting: false, sitting: false };
}
// Weapon panel: current weapon + rounds, red at 0, craft hint when unarmed, and a 4s "how to attack" line on pickup.
const wpnPanel = document.getElementById("gunIndicator");
const wpnMain = document.getElementById("wpnMain");
const wpnHint = document.getElementById("wpnHint");
const wpnCache = { text: "", empty: false, none: false, hint: false };
function updateWeaponPanel(v) {
  let text, empty = false, none = false;
  const aw = activeWeapon(v), owned = ownedWeapons(v);
  // ammo shows as "magazine / reserve" exactly as the server sent it (nothing is counted here); "reloading..." while the server is busy with a reload
  const cnt = (n) => Math.max(0, Math.floor(Number(n) || 0)), busy = v.reloading ? " (reloading...)" : "";
  const lab = (k) => k === "gun" ? WEAPON_NAMES.gun + " " + cnt(v.mag) + "/" + cnt(v.ammo) + (v.reloading === "gun" ? busy : "") : k === "shotgun" ? WEAPON_NAMES.shotgun + " " + cnt(v.magS) + "/" + cnt(v.shells) + " shells" + (v.reloading === "shotgun" ? busy : "") : WEAPON_NAMES[k];
  if (aw) {
    text = aw === "spear" && owned.length === 1 ? "🗡 Spear (unlimited)" : lab(aw);
    for (const k of owned) if (k !== aw) text += "  ·  " + lab(k);
    if (owned.length > 1 && !isTouch) text += "  ·  [X] switch";
    empty = (aw === "gun" && !(v.mag > 0)) || (aw === "shotgun" && !(v.magS > 0)); // (magazine empty: "Press Z to reload", or out of ammo)
  } else if (owned.length) {
    text = "Weapon put away \u2014 [H] draw"; // holstered: not the "no weapon" warning
  } else {
    text = !isTouch ? "No weapon — press V to craft spear (15 wood)" : (innerWidth <= 700 && innerHeight <= 700) ? "No weapon — 🔨 craft spear (15 wood)" : "No weapon — tap 🔨 to craft a spear (15 wood)";
    none = true;
  }
  if (text !== wpnCache.text) { wpnCache.text = text; wpnMain.textContent = text; }
  if (empty !== wpnCache.empty) { wpnCache.empty = empty; wpnPanel.classList.toggle("empty", empty); }
  if (none !== wpnCache.none) { wpnCache.none = none; wpnPanel.classList.toggle("none", none); }
  const showHint = performance.now() < (G.wpnHintUntil || 0);
  if (showHint !== wpnCache.hint) {
    wpnCache.hint = showHint;
    wpnHint.style.display = showHint ? "block" : "none";
    wpnPanel.classList.toggle("fresh", showHint);
    if (showHint) wpnHint.textContent = isTouch ? "Tap the 🔫 button = Attack" : (ownedWeapons(G.view).length > 1 ? "[F] = Attack  ·  [Z] = Reload  ·  [X] = Switch weapon" : "[F] or [Space] = Attack  ·  [Z] = Reload");
  }
}
const LOW_STAT = 25;
const statRows = ["health", "stamina", "hunger", "thirst"].map((stat) => ({ stat, el: document.querySelector('.bar-row[data-stat="' + stat + '"]'), low: false }));
const spectatorEl = document.getElementById("spectatorBanner");
let spectatorShown = false;
function updateHud() {
  const v = G.view; if (!v) return;
  if (v.gameOver || v.win) { deadBanner.style.display = "none"; if (btnCarry && !btnCarry.classList.contains("hidden")) btnCarry.classList.add("hidden"); } // (no "Carrying ..." over the end screen)
  if ((v.gameOver || v.win || G.menuMode) && deathShownAt) hideDeathNow(); // the run is over (you died, the friend escaped): the end screen alone is shown
  if (!!G.spectator !== spectatorShown) { spectatorShown = !!G.spectator; spectatorEl.style.display = spectatorShown ? "block" : "none"; }
  const hv = v.dead && !v.gameOver && pairOn() && G.partner && !G.partner.dead && !G.escaping ? G.partner : v; // (always the friend's bars while I am fallen, whichever view I have: my own are empty) // a fallen player who is watching the friend sees the friend's bars (and name), not their own empty ones
  { const pn = pairOn() ? (hv !== v ? friendName() : G.myName || "Guest") : "", el = document.getElementById("playerName"); if (el && el.textContent !== pn) { el.textContent = pn; el.style.display = pn ? "block" : "none"; } } // two players: your own name over the bars (nothing in a one-player game)
  document.querySelector("#health>span").style.width = hv.health + "%";
  document.querySelector("#stamina>span").style.width = hv.stamina + "%";
  document.querySelector("#hunger>span").style.width = hv.hunger + "%";
  document.querySelector("#thirst>span").style.width = hv.thirst + "%";
  for (const row of statRows) {
    const low = hv[row.stat] < LOW_STAT;
    if (low !== row.low) { row.low = low; row.el.classList.toggle("low", low); }
  }
  document.getElementById("health-num").textContent = Math.round(hv.health);
  document.getElementById("stamina-num").textContent = Math.round(hv.stamina);
  document.getElementById("hunger-num").textContent = Math.round(hv.hunger);
  document.getElementById("thirst-num").textContent = Math.round(hv.thirst);
  updateBackpackHud(v);
  let exitLine = "";
  if (G.inCave) exitLine = "  \u00b7  \u{1F573} " + caveName();
  else if (boatSpot && player) {
    const ex = boatSpot.pos.x - player.position.x, ez = boatSpot.pos.z - player.position.z;
    exitLine = "  \u00b7  \u{1F6A9} Exit: " + Math.round(Math.hypot(ex, ez)) + " m " + EX_SECTORS[sectorOf(bearingOf(ex, ez))];
  }
  document.getElementById("relics").textContent = "Parts " + v.artifactsFound + "/" + v.artifactsTotal + "  \u00b7  " + (isBoatMap() ? "\u{1F6E2} " + B.vehicle.boatText.fuelWord + " " : "\u26FD Fuel ") + (v.hasFuel ? "\u2713" : "0/1") + exitLine;
  updateHeldWeapon(v);
  updateWeaponPanel(v);
  updatePartsPanel();
  if (isTouch) {
    const show = (id, on) => document.getElementById(id).classList.toggle("hidden", !on), nw = ownedWeapons(v).length;
    const armed = !!(v.hasGun || v.hasSpear || v.hasShotgun || G.hasBane);
    show("btnFire", armed); show("btnCraft", !armed); // the tool button: attack when armed, otherwise craft a spear
    show("btnFlash", !!G.hasFlashlight); show("btnTorch", !!G.hasTorch); show("btnMed", (v.medkits || 0) > 0); show("btnSpray", (v.sprays || 0) > 0);
    show("btnSwitch", nw > 1); show("btnHolster", nw > 0);
  }
  if (boatSpot) {
    boatSpot.frame.visible = !v.boatBuilt; boatSpot.boat.visible = !!v.boatBuilt; refreshCarParts(v); syncDeadSeat(v);
    if (G.sitAfterBuild) { // co-op: the one who built the car sits down at the wheel at once (the friend has to walk to it and press E)
      if (performance.now() - G.sitAfterBuild > 8000) G.sitAfterBuild = 0;
      else if (v.boatBuilt && !G.escaping && !G.inCave && !v.dead && !v.gameOver) { G.sitAfterBuild = 0; if (friendInCar()) startRide(); else startDrive(); }
    }
    if (boatSpot.pillar) { const ready = v.artifactsFound >= v.artifactsTotal; boatSpot.pillar.userData.shaft.material.opacity = (ready ? B.exit.pillarOpacityReady : B.exit.pillarOpacityIdle) * (0.85 + 0.15 * Math.sin(performance.now() * 0.003)); }
  }
  const phase = v.isNight ? "Night" : v.time < 0.3 ? "Morning" : v.time < 0.6 ? "Midday" : "Evening";
  document.getElementById("daynight").textContent = "Day " + v.day + " — " + phase;
  updateToasts(v);

  const banner = document.getElementById("weatherBanner");
  if (v.weather === "warning") { banner.textContent = "⚠ Storm approaching — take shelter!"; banner.className = "hud warn"; banner.style.display = "block"; }
  else if (v.weather === "storm") { banner.textContent = "⛈ Storm raging!"; banner.className = "hud storm"; banner.style.display = "block"; }
  else if (!v.isNight && v.nightIn > 0 && v.nightIn <= B.time.duskWarnSecs) {
    banner.textContent = "\u{1F305} Night falls in " + Math.ceil(v.nightIn) + "s \u2014 " + (v.shelters.length ? "get to your shelter!" : "build a shelter!");
    banner.className = "hud warn"; banner.style.display = "block";
    if (G.duskWarnDay !== v.day) { G.duskWarnDay = v.day; G.duskBannerAt = performance.now(); if (!isTouch) showHint("Dusk is coming \u2014 night falls in " + Math.ceil(v.nightIn) + "s"); }
    if (isTouch && performance.now() - (G.duskBannerAt || 0) > 7000) banner.style.display = "none"; // phones: the dusk notice lasts a few seconds, it is not a permanent banner
  }
  else { banner.style.display = "none"; }

  if (v.dead && !G.deadFx) { G.deadFx = true; sfxDeath(); } else if (!v.dead) G.deadFx = false; // co-op: I fell, the game goes on
  const overlay = document.getElementById("overlay");
  if (v.gameOver) {
    if (!deathSoundPlayed) { G.deathByWarden = !v.win && G.lastHitKind === "warden" && performance.now() - (G.lastHitAtMs || 0) < 6000; deathSoundPlayed = true; if (!v.win) { sfxDeath(); G.deathCause = deathCauseOf(v); } } // (a win has no sound: the escape banner is the notification)
    finishRun(v);
    app.classList.remove("playing"); // hide the in-game HUD behind the end screen
    overlay.classList.remove("hidden");
    showScreen("screen-win");
    const titleEl = document.getElementById("overlayTitle");
    const byWarden = G.deathByWarden; // latched on the first game-over frame
    titleEl.textContent = v.win ? "You Escaped the Island!" : byWarden ? "Killed by the Hollow Warden" : "Game Over";
    titleEl.style.color = v.win ? "var(--accent)" : "var(--danger)";
    document.getElementById("overlayText").textContent = v.win
      ? (v.message || "You made it off Castaway Isle.")
      : byWarden ? B.warden.deathText : "You were unable to survive. " + (v.message || "");
    document.getElementById("winMenu").onclick = () => { send({ type: "reset" }); selectedMap = null; selectedLevel = DEFAULT_LEVEL; resetDifficultyPick(); document.getElementById("begin").disabled = true; showScreen("screen-menu"); document.getElementById("app").classList.remove("playing"); };
    document.getElementById("winContinue").onclick = () => document.getElementById("playAgain").click(); // (Continue: the same as Play again)
    document.getElementById("playAgain").onclick = () => {
      send({ type: "reset" });
      document.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("selected"));
      selectedMap = null; selectedLevel = DEFAULT_LEVEL; resetDifficultyPick();
      document.getElementById("begin").disabled = true;
      showScreen(COOP_ROOM ? "screen-lobby" : "screen-menu");
      document.getElementById("app").classList.remove("playing");
    };
  }
}

// ── Exploration, compass & minimap ───────────────────────────────────────
// Markers only show what the player has discovered: the exit spot (marked from the start),
// parts already collected, shelters they built and water they have walked up to.
// World convention: north = -z (top of the minimap), east = +x.
const EX_CELL = 6;
let EX_HALF = 75 * MAP_S, EX_N = Math.ceil((EX_HALF * 2) / EX_CELL); // recomputed per world in resetExploration
const EX_SECTORS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const EX_HINT_AFTER = 75; // seconds of play before we start pointing at unexplored ground
const EX = {
  visited: new Uint8Array(EX_N * EX_N), land: new Uint8Array(EX_N * EX_N),
  landPerSector: new Array(8).fill(0), visitedPerSector: new Array(8).fill(0),
  time: 0, lastCell: -1, lastFound: -1, scanAt: 0, knownWater: new Set(), foundIds: new Set(), foundParts: [],
  target: null, sector: "",
};
function bearingOf(dx, dz) { return Math.atan2(dx, -dz); }
function wrapPi(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }
function sectorOf(b) { return ((Math.round(b / (Math.PI / 4)) % 8) + 8) % 8; }
function cellCenter(i) { return { x: (i % EX_N) * EX_CELL - EX_HALF + EX_CELL / 2, z: Math.floor(i / EX_N) * EX_CELL - EX_HALF + EX_CELL / 2 }; }
function resetExploration() {
  EX_HALF = 75 * MAP_S; EX_N = Math.ceil((EX_HALF * 2) / EX_CELL);
  EX.visited = new Uint8Array(EX_N * EX_N); EX.land = new Uint8Array(EX_N * EX_N);
  EX.visited.fill(0); EX.land.fill(0); EX.landPerSector.fill(0); EX.visitedPerSector.fill(0);
  EX.time = 0; EX.lastCell = -1; EX.scanAt = 0; EX.knownWater.clear(); EX.foundIds.clear(); EX.foundParts.length = 0; EX.target = null;
  for (let i = 0; i < EX.land.length; i++) {
    const c = cellCenter(i);
    if (Math.hypot(c.x, c.z) <= 66 * MAP_S && islandHeight(c.x, c.z) > 0.2) { EX.land[i] = 1; EX.landPerSector[sectorOf(bearingOf(c.x, c.z))]++; }
  }
}
function updateExploration(dt) {
  if (!player || !G.view || G.inCave) return;
  EX.time += dt;
  const px = player.position.x, pz = player.position.z;
  const ci = Math.floor((px + EX_HALF) / EX_CELL), cj = Math.floor((pz + EX_HALF) / EX_CELL);
  const idx = cj * EX_N + ci;
  if (idx !== EX.lastCell && ci >= 0 && cj >= 0 && ci < EX_N && cj < EX_N) {
    EX.lastCell = idx;
    for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) {
      if (i < 0 || j < 0 || i >= EX_N || j >= EX_N) continue;
      const k = j * EX_N + i;
      if (EX.visited[k]) continue;
      const c = cellCenter(k);
      if ((c.x - px) * (c.x - px) + (c.z - pz) * (c.z - pz) > 13 * 13) continue;
      EX.visited[k] = 1;
      if (EX.land[k]) EX.visitedPerSector[sectorOf(bearingOf(c.x, c.z))]++;
    }
  }
  const now = performance.now();
  if (G.view.artifactsFound !== EX.lastFound) { EX.lastFound = G.view.artifactsFound; EX.scanAt = 0; } // re-evaluate straight away when a part is picked up
  if (now - EX.scanAt < 800) return;
  EX.scanAt = now;
  for (const n of nodes) {
    if (n.type !== "water" || EX.knownWater.has(n)) continue;
    if ((n.pos.x - px) * (n.pos.x - px) + (n.pos.z - pz) * (n.pos.z - pz) < 28 * 28) EX.knownWater.add(n);
  }
  const foundIds = G.view.foundArtifactIds || [];
  for (const a of artifacts) if (foundIds.includes(a.id) && !EX.foundIds.has(a.id)) { EX.foundIds.add(a.id); EX.foundParts.push(a.pos); }
  // least-explored sector -> where to look next for parts
  EX.target = null;
  if (EX.time >= EX_HINT_AFTER && G.view.artifactsFound < G.view.artifactsTotal) {
    let best = -1, bestFrac = 0.65;
    for (let s = 0; s < 8; s++) {
      if (EX.landPerSector[s] < 6) continue;
      const frac = EX.visitedPerSector[s] / EX.landPerSector[s];
      if (frac < bestFrac) { bestFrac = frac; best = s; }
    }
    if (best >= 0) {
      let sx = 0, sz = 0, n = 0;
      for (let k = 0; k < EX.land.length; k++) {
        if (!EX.land[k] || EX.visited[k]) continue;
        const c = cellCenter(k);
        if (sectorOf(bearingOf(c.x, c.z)) !== best) continue;
        sx += c.x; sz += c.z; n++;
      }
      if (n) { EX.target = { x: sx / n, z: sz / n }; EX.sector = EX_SECTORS[best]; }
    }
  }
}
const exploreHintEl = document.getElementById("exploreHint");
const exArrowEl = document.getElementById("exArrow");
const exTextEl = document.getElementById("exText");
let exHintShown = false;
function updateExploreHint() {
  if (G.inCave) { if (exHintShown) { exploreHintEl.style.display = "none"; exHintShown = false; } return; }
  const t = EX.target;
  if (!t || !player) { if (exHintShown) { exploreHintEl.style.display = "none"; exHintShown = false; } return; }
  const dx = t.x - player.position.x, dz = t.z - player.position.z;
  const rel = wrapPi(bearingOf(dx, dz) - (Math.PI - G.yaw));
  exArrowEl.style.transform = "rotate(" + Math.round((rel * 180) / Math.PI) + "deg)";
  const txt = "Unexplored: " + EX.sector + " · " + Math.round(Math.hypot(dx, dz)) + "m";
  if (exTextEl.textContent !== txt) exTextEl.textContent = txt;
  if (!exHintShown) { exploreHintEl.style.display = "block"; exHintShown = true; }
}

const MARK = { friend: "#4cc9ff", body: "#ff4d4d", spray: "#ff6a5a", torch: "#ffb13d", spade: "#c9d2d9", zone: "#ffd27a", hut: "#d9b27a", hint: "rgba(255,226,150,0.8)", exit: "#ff9f43", shelter: "#8affa0", water: "#4bc3fa", part: "#ffe066", gun: "#ff9f43", fuel: "#ff3b2f", ammo: "#7dff6b", dig: "rgba(214,176,112,0.7)" };
// Where the can of fuel (boat maps: the pitch) is: Easy = one supply hut, otherwise the Hidden cave (its entrance on the island). null once it is found.
function fuelMark() {
  if (G.view && G.view.hasFuel) return null;
  const h = hutsInfo().find((x) => x.fuel); if (h) return { x: h.x, z: h.z, hut: true, where: "a supply hut" };
  const s = ZN.spots && ZN.spots.hidden; return s ? { x: s.x, z: s.z, hut: false, where: "the Hidden cave" } : null;
}
function drawIcon(ctx, kind, x, y, s) {
  if (kind === "hint") { // a faint "?" (the unfound spade is somewhere close)
    ctx.fillStyle = MARK.hint; ctx.strokeStyle = "rgba(0,0,0,0.65)"; ctx.lineWidth = 2.5; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = "bold " + Math.round(s * 2.6) + "px ui-sans-serif, system-ui, sans-serif"; ctx.strokeText("?", x, y); ctx.fillText("?", x, y); return;
  }
  ctx.fillStyle = kind === "fuel" && isBoatMap() ? "#9a7b3c" : MARK[kind]; ctx.strokeStyle = "rgba(0,0,0,0.7)"; ctx.lineWidth = Math.max(1, s * 0.18); // (the Lost Civilization's "fuel" is a can of pitch: a tar-coloured bucket, not a red jerry can)
  ctx.beginPath();
  if (kind === "exit") { // flag
    ctx.moveTo(x - s * 0.5, y + s); ctx.lineTo(x - s * 0.5, y - s); ctx.lineTo(x + s, y - s * 0.4); ctx.lineTo(x - s * 0.5, y + s * 0.15);
  } else if (kind === "shelter" || kind === "hut") { // house
    ctx.moveTo(x - s, y + s * 0.8); ctx.lineTo(x - s, y - s * 0.1); ctx.lineTo(x, y - s); ctx.lineTo(x + s, y - s * 0.1); ctx.lineTo(x + s, y + s * 0.8);
  } else if (kind === "water") { // drop
    ctx.moveTo(x, y - s); ctx.quadraticCurveTo(x + s, y + s * 0.2, x, y + s); ctx.quadraticCurveTo(x - s, y + s * 0.2, x, y - s);
  } else if (kind === "gun") { // triangle
    ctx.moveTo(x, y - s); ctx.lineTo(x + s, y + s * 0.8); ctx.lineTo(x - s, y + s * 0.8);
  } else if (kind === "friend") { // the other player: a cyan dot (monsters are red, you are the green arrow)
    ctx.arc(x, y, s * 0.9, 0, Math.PI * 2);
  } else if (kind === "body") { // the fallen teammate waiting to be carried: a red cross
    const t = s * 0.38; ctx.moveTo(x - t, y - s); ctx.lineTo(x + t, y - s); ctx.lineTo(x + t, y - t); ctx.lineTo(x + s, y - t); ctx.lineTo(x + s, y + t); ctx.lineTo(x + t, y + t); ctx.lineTo(x + t, y + s); ctx.lineTo(x - t, y + s); ctx.lineTo(x - t, y + t); ctx.lineTo(x - s, y + t); ctx.lineTo(x - s, y - t); ctx.lineTo(x - t, y - t);
  } else if (kind === "friendCave") { // the other player is inside a cave: an arch at its entrance
    ctx.moveTo(x - s, y + s); ctx.lineTo(x - s, y - s * 0.1); ctx.quadraticCurveTo(x - s, y - s * 1.25, x, y - s * 1.25); ctx.quadraticCurveTo(x + s, y - s * 1.25, x + s, y - s * 0.1); ctx.lineTo(x + s, y + s);
  } else if (kind === "spray") { // the blinding spray can lying in one of the huts: a round dot with a cap
    ctx.arc(x, y + s * 0.15, s * 0.7, 0, Math.PI * 2); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.rect(x - s * 0.25, y - s * 0.95, s * 0.5, s * 0.4);
  } else if (kind === "spade") { // the spade lying on the ground (Hard): a blade with a short handle
    ctx.moveTo(x - s * 0.2, y - s); ctx.lineTo(x + s * 0.2, y - s); ctx.lineTo(x + s * 0.2, y - s * 0.1); ctx.lineTo(x + s * 0.7, y - s * 0.1); ctx.lineTo(x + s * 0.7, y + s * 0.25); ctx.lineTo(x, y + s); ctx.lineTo(x - s * 0.7, y + s * 0.25); ctx.lineTo(x - s * 0.7, y - s * 0.1); ctx.lineTo(x - s * 0.2, y - s * 0.1);
  } else if (kind === "dig") { // faint ring: disturbed earth (shown once the player has a spade)
    ctx.arc(x, y, s * 0.7, 0, Math.PI * 2);
  } else if (kind === "torch") { // a flame: the buried torch (shown once the player has a spade)
    ctx.moveTo(x, y - s * 1.3); ctx.quadraticCurveTo(x + s * 1.0, y - s * 0.1, x, y + s * 0.95); ctx.quadraticCurveTo(x - s * 1.0, y - s * 0.1, x, y - s * 1.3);
  } else if (kind === "zone") { // a discovered area: ring with a dot
    ctx.arc(x, y, s * 0.85, 0, Math.PI * 2); ctx.closePath(); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, s * 0.3, 0, Math.PI * 2);
  } else if (kind === "fuel" && isBoatMap()) { // a bucket of pitch: wider at the top, a handle arc over it
    ctx.moveTo(x - s * 0.85, y - s * 0.6); ctx.lineTo(x + s * 0.85, y - s * 0.6); ctx.lineTo(x + s * 0.6, y + s); ctx.lineTo(x - s * 0.6, y + s); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y - s * 0.6, s * 0.7, Math.PI, 0); ctx.fill();
  } else if (kind === "fuel") { // the red jerry can of fuel (Easy: it lies in one supply hut): a can with a spout and a handle notch
    ctx.moveTo(x - s * 0.7, y + s); ctx.lineTo(x - s * 0.7, y - s * 0.55); ctx.lineTo(x - s * 0.15, y - s * 0.55); ctx.lineTo(x + s * 0.05, y - s); ctx.lineTo(x + s * 0.35, y - s); ctx.lineTo(x + s * 0.35, y - s * 0.55); ctx.lineTo(x + s * 0.7, y - s * 0.55); ctx.lineTo(x + s * 0.7, y + s);
  } else if (kind === "ammo") { // square
    ctx.rect(x - s * 0.7, y - s * 0.7, s * 1.4, s * 1.4);
  } else { // part: diamond
    ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.8, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s * 0.8, y);
  }
  ctx.closePath(); ctx.stroke(); ctx.fill();
}
const CAVE_ENTRANCE = { cave1: "hidden", cave4: "sealed", cave2: "cliffs", cave3: "cliffs" }; // which cave entrance on the island leads to each cave
function friendOnMap() { // → { x, z, inCave } in the coordinates of the map you are looking at, or null when there is nothing to show (no friend, or they are in a cave you cannot see into)
  if (G.corpses) for (const id in G.corpses) { // the fallen teammate lies where they fell until somebody carries them: show that spot (in a cave: only inside that cave, on the island: at its entrance)
    if (id === G.you || (G.carry && G.carry.body === id)) continue;
    const b = G.corpses[id], bc = b.c || "";
    if (G.inCave) return bc === G.inCave ? { x: b.x, z: b.z, inCave: true, fallen: true } : null;
    if (!bc) return { x: b.x, z: b.z, inCave: false, fallen: true };
    const en = ZN.entrances.find((e) => e.key === CAVE_ENTRANCE[bc]); return en ? { x: en.x, z: en.z, inCave: true, fallen: true } : null;
  }
  const f = remote.partner(); if (!f) return null;
  if (G.inCave) return f.c === G.inCave ? { x: f.x, z: f.z, inCave: true } : null; // underground: only a friend in the very same cave
  if (!f.c) return { x: f.x, z: f.z, inCave: false };
  const en = ZN.entrances.find((e) => e.key === CAVE_ENTRANCE[f.c]); // on the island map: an arch at the entrance of the cave they are in
  return en ? { x: en.x, z: en.z, inCave: true } : null;
}
const zoneName = (k) => (B.zones.names[G.map] || B.zones.names.forest)[k] || k;
const compassCanvas = document.getElementById("compass");
const cmpCtx = compassCanvas ? compassCanvas.getContext("2d") : null;
const CMP_W = 840, CMP_H = 60, CMP_SPAN = (Math.PI * 2) / 3; // 120 degree window
function compassX(bearing, heading, clamp) {
  const d = wrapPi(bearing - heading);
  if (Math.abs(d) <= CMP_SPAN / 2) return CMP_W / 2 + (d / CMP_SPAN) * CMP_W;
  if (!clamp) return null;
  return d > 0 ? CMP_W - 18 : 18;
}
function drawCompass() {
  if (!cmpCtx || !player) return;
  const ctx = cmpCtx, heading = Math.PI - G.yaw;
  ctx.clearRect(0, 0, CMP_W, CMP_H);
  ctx.fillStyle = "rgba(0,0,0,0.42)";
  ctx.fillRect(0, 0, CMP_W, CMP_H);
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  for (let deg = 0; deg < 360; deg += 15) {
    const x = compassX((deg * Math.PI) / 180, heading, false);
    if (x === null) continue;
    const card = deg % 90 === 0, mid = deg % 45 === 0;
    ctx.strokeStyle = card ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.4)";
    ctx.lineWidth = card ? 3 : 2;
    ctx.beginPath(); ctx.moveTo(x, CMP_H - 1); ctx.lineTo(x, CMP_H - (card ? 13 : mid ? 10 : 7)); ctx.stroke();
    if (mid) {
      ctx.fillStyle = card ? (deg === 0 ? "#ff6b6b" : "#f4f4f5") : "rgba(244,244,245,0.7)";
      ctx.font = (card ? "bold 26px" : "19px") + " ui-sans-serif, system-ui, sans-serif";
      ctx.fillText(EX_SECTORS[deg / 45], x, CMP_H - 15);
    }
  }
  if (G.inCave) { // underground: no places to point at, just the way you face and where you are
    ctx.fillStyle = "#f6edcf"; ctx.font = "bold 22px ui-sans-serif, system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillText(caveName(), CMP_W / 2, 30);
    ctx.fillStyle = "#c8fa4b"; ctx.beginPath(); ctx.moveTo(CMP_W / 2 - 8, 0); ctx.lineTo(CMP_W / 2 + 8, 0); ctx.lineTo(CMP_W / 2, 11); ctx.closePath(); ctx.fill(); return;
  }
  const px = player.position.x, pz = player.position.z, v = G.view;
  const icon = (kind, wx, wz, clamp) => {
    const x = compassX(bearingOf(wx - px, wz - pz), heading, clamp);
    if (x !== null) drawIcon(ctx, kind, x, 15, 11);
  };
  for (const n of EX.knownWater) icon("water", n.pos.x, n.pos.z, false);
  const built = (v && v.shelters) || [];
  for (const s of campSpots) if (built.includes(s.id)) icon("shelter", s.pos.x, s.pos.z, false);
  for (const k in ZN.spots) { // named areas (places only)
    if (k === "shipwreck" || false) continue;
    const zx = compassX(bearingOf(ZN.spots[k].x - px, ZN.spots[k].z - pz), heading, false);
    if (zx === null) continue;
    drawIcon(ctx, "zone", zx, 15, 9);
    ctx.font = "bold 17px ui-sans-serif, system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,0.85)"; ctx.fillStyle = "#f6edcf";
    ctx.strokeText(zoneName(k), zx + 14, 21); ctx.fillText(zoneName(k), zx + 14, 21); ctx.textAlign = "center";
  }
  for (const p of EX.foundParts) icon("part", p.x, p.z, false);
  { const f = friendOnMap(); if (f) { const fx = compassX(bearingOf(f.x - px, f.z - pz), heading, true); if (fx !== null) { drawIcon(ctx, f.fallen ? "body" : f.inCave ? "friendCave" : "friend", fx, 15, 10); ctx.font = "bold 15px ui-sans-serif, system-ui, sans-serif"; ctx.textAlign = "left"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,0.85)"; ctx.fillStyle = "#bfeaff"; ctx.strokeText(friendName(), fx + 13, 21); ctx.fillText(friendName(), fx + 13, 21); ctx.textAlign = "center"; } } }
  if (gunPickup && !(v && v.hasGun)) icon("gun", gunPickup.pos.x, gunPickup.pos.z, false);
  for (const ab of ammoBoxes) if (!ab.taken && !ab.hidden && !(ab.inCave && !ab.markAt)) {
    icon(ab.mapKind || "ammo", ab.markAt ? ab.markAt.x : ab.pos.x, ab.markAt ? ab.markAt.z : ab.pos.z, false); // (markAt: a pickup inside a cave is shown at the mouth of that cave)
    if (ab.mapKind === "torch" || ab.mapKind === "spade") { const nm = ab.mapKind === "torch" ? "Torch" : "Spade", tx = compassX(bearingOf(ab.pos.x - px, ab.pos.z - pz), heading, false); if (tx !== null) { ctx.font = "bold 17px ui-sans-serif, system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,0.85)"; ctx.fillStyle = ab.mapKind === "torch" ? "#ffd9a0" : "#dfe6ec"; ctx.strokeText(nm, tx + 14, 21); ctx.fillText(nm, tx + 14, 21); ctx.textAlign = "center"; } }
  }
  if (boatSpot) { // big, glowing exit marker
    const ex = compassX(bearingOf(boatSpot.pos.x - px, boatSpot.pos.z - pz), heading, true);
    if (ex !== null) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.005);
      ctx.fillStyle = "rgba(255,159,67," + (0.25 + 0.2 * pulse).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(ex, 24, B.exit.compassIconSize + 5 + pulse * 3, 0, Math.PI * 2); ctx.fill();
      drawIcon(ctx, "exit", ex, 24, B.exit.compassIconSize);
      ctx.font = "bold 17px ui-sans-serif, system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,0.85)"; ctx.fillStyle = "#ffd9a0";
      ctx.strokeText(B.zones.exitName, ex + B.exit.compassIconSize + 6, 30); ctx.fillText(B.zones.exitName, ex + B.exit.compassIconSize + 6, 30); ctx.textAlign = "center";
    }
  }
  ctx.fillStyle = "#c8fa4b";
  ctx.beginPath(); ctx.moveTo(CMP_W / 2 - 8, 0); ctx.lineTo(CMP_W / 2 + 8, 0); ctx.lineTo(CMP_W / 2, 11); ctx.closePath(); ctx.fill();
}

const minimapCanvas = document.getElementById("minimap");
const mmCtx = minimapCanvas ? minimapCanvas.getContext("2d") : null;
const MM_RANGE = B.map.minimapRange, MM_R = 72;
function updateMinimap() {
  if (!mmCtx || !player) return;
  const ctx = mmCtx;
  ctx.clearRect(0, 0, 160, 160);
  ctx.save();
  ctx.beginPath(); ctx.arc(80, 80, 76, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = "rgba(10,14,10,0.55)";
  ctx.fillRect(0, 0, 160, 160);
  if (!G.inCave && bigTerrain) { // the real ground (forest floor, canopy, water) around you, darkened a little so the icons stay readable
    const half2 = 75 * MAP_S, sw = (2 * MM_RANGE) * bigTerrain.width / (2 * half2), sx = (player.position.x / (2 * half2) + 0.5) * bigTerrain.width - sw / 2, sy = (player.position.z / (2 * half2) + 0.5) * bigTerrain.width - sw / 2;
    ctx.drawImage(bigTerrain, sx, sy, sw, sw, 80 - MM_R, 80 - MM_R, MM_R * 2, MM_R * 2);
    ctx.fillStyle = "rgba(6,12,6,0.14)"; ctx.fillRect(0, 0, 160, 160);
  }
  ctx.strokeStyle = "rgba(255,255,255,0.08)"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(80, 80, MM_R / 2, 0, Math.PI * 2); ctx.moveTo(4, 80); ctx.lineTo(156, 80); ctx.moveTo(80, 4); ctx.lineTo(80, 156); ctx.stroke();
  const scale = MM_R / MM_RANGE, px = player.position.x, pz = player.position.z, placed = []; // placed: label boxes already drawn (no two names on top of each other)
  // out-of-range markers are pinned to the rim so they still point the way
  function plot(kind, wx, wz, s, pin, label) {
    let dx = (wx - px) * scale, dz = (wz - pz) * scale;
    const len = Math.hypot(dx, dz);
    if (len > MM_R) { if (!pin) return; dx = (dx / len) * MM_R; dz = (dz / len) * MM_R; }
    drawIcon(ctx, kind, 80 + dx, 80 + dz, s);
    if (label && !isTouch) { // names are only for places (areas, the vehicle), never for food / water / weapons
      ctx.font = "bold 9px ui-sans-serif, system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "top"; ctx.lineWidth = 2.5; ctx.strokeStyle = "rgba(0,0,0,0.85)"; ctx.fillStyle = "#f6edcf";
      const hw = ctx.measureText(label).width / 2;
      for (const off of [s + 1, -s - 11, s + 11, -s - 21]) { // under the icon, above it, then further away; skipped when there is no room
        const ty = Math.max(12, Math.min(146, 80 + dz + off)), half = Math.sqrt(Math.max(0, 74 * 74 - (ty + 5 - 80) * (ty + 5 - 80))); // keep the whole word inside the round map
        const tx = Math.max(80 - half + hw + 1, Math.min(80 + half - hw - 1, 80 + dx)), r = { x0: tx - hw - 1, x1: tx + hw + 1, y0: ty, y1: ty + 10 };
        if (!labelFree(placed, r)) continue;
        placed.push(r); ctx.strokeText(label, tx, ty); ctx.fillText(label, tx, ty); break;
      }
    }
  }
  if (G.inCave) { drawCaveMap(ctx, px, pz, scale, 80, 80, plot); { const f = friendOnMap(); if (f) plot(f.fallen ? "body" : "friend", f.x, f.z, 5.5, true, friendName()); } } else {
    { const f = friendOnMap(); if (f) plot(f.fallen ? "body" : f.inCave ? "friendCave" : "friend", f.x, f.z, 5.5, true, friendName()); }
    for (const n of nodes) if (n.type === "water") plot("water", n.pos.x, n.pos.z, 5, true); // all ponds always shown (was: only discovered ones, EX.knownWater)
    const builtIds = (G.view && G.view.shelters) || [];
    for (const spot of campSpots) {
      if (builtIds.includes(spot.id)) plot("shelter", spot.pos.x, spot.pos.z, 5, true);
      else {
        const dx = (spot.pos.x - px) * scale, dz = (spot.pos.z - pz) * scale;
        if (dx * dx + dz * dz <= MM_R * MM_R) { ctx.strokeStyle = "#7a8a99"; ctx.lineWidth = 1.5; ctx.strokeRect(80 + dx - 3, 80 + dz - 3, 6, 6); }
      }
    }
    for (const p of EX.foundParts) plot("part", p.x, p.z, 5, false);
    for (const k of Object.keys(ZN.spots).sort((a, b) => Math.hypot(ZN.spots[a].x - px, ZN.spots[a].z - pz) - Math.hypot(ZN.spots[b].x - px, ZN.spots[b].z - pz))) { // named areas, nearest first so the close ones win the label room
      if (k === "shipwreck" || false) continue;
      plot("zone", ZN.spots[k].x, ZN.spots[k].z, 4.5, true, zoneName(k));
    }
    { const fm = fuelMark(); if (fm && !fm.hut) plot("fuel", fm.x, fm.z + 3, 5.5, true, isBoatMap() ? "Pitch" : "Fuel"); } // Medium / Hard: the Hidden cave entrance
    for (const h of hutsInfo()) { if (h.fuel && !(G.view && G.view.hasFuel)) plot("fuel", h.x, h.z, 5.5, true, isBoatMap() ? "Pitch" : "Fuel"); else if (Math.hypot(h.x - px, h.z - pz) < 40) plot("hut", h.x, h.z, 4.5, false); } // huts show up on the map only when you are close (the hut with the fuel can always, until the fuel is found)
    if (gunPickup && !(G.view && G.view.hasGun)) plot("gun", gunPickup.pos.x, gunPickup.pos.z, 6, true);
    for (const ab of ammoBoxes) if (!ab.taken && !ab.hidden && !(ab.inCave && !ab.markAt)) plot(ab.mapKind || "ammo", ab.markAt ? ab.markAt.x : ab.pos.x, ab.markAt ? ab.markAt.z : ab.pos.z, ab.mapKind === "torch" ? 5.5 : ab.mapKind === "spray" || ab.mapKind === "spade" ? 5 : ab.mapKind ? 3.6 : 4.5, true, ab.mapKind === "torch" ? "Torch" : ab.mapKind === "spray" ? "Spray" : ab.mapKind === "spade" ? "Spade" : undefined);
    if (boatSpot) plot("exit", boatSpot.pos.x, boatSpot.pos.z, B.exit.minimapIconSize, true, B.zones.exitName);
  }
  { // danger radar: any creature inside B.radar.range is a pulsing red dot; nothing beyond it
    const pulse = 0.5 + 0.5 * Math.sin((performance.now() / 1000) * Math.PI * 2 * B.radar.dotPulseHz);
    for (const c of creatures.concat(guards, radarExtra, zombieTargets())) {
      const wx = c.position.x - px, wz = c.position.z - pz;
      if (Math.hypot(wx, wz) > B.radar.range) continue;
      const cx = 80 + wx * scale, cy = 80 + wz * scale;
      ctx.fillStyle = "rgba(255,40,40," + (0.2 + 0.25 * pulse).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(cx, cy, 5 + pulse * 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(255,70,60," + (0.75 + 0.25 * pulse).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
  ctx.strokeStyle = "rgba(255,255,255,0.25)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(80, 80, 76, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.8)"; ctx.font = "bold 11px ui-sans-serif, system-ui, sans-serif"; ctx.textAlign = "center";
  ctx.fillText("N", 80, 14);
  ctx.save();
  ctx.translate(80, 80); ctx.rotate(Math.PI - G.yaw);
  ctx.fillStyle = "#c8fa4b";
  ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(6, 7); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function isNearAnyShelter() {
  const builtIds = (G.view && G.view.shelters) || [];
  for (const spot of campSpots) {
    if (builtIds.includes(spot.id) && player.position.distanceTo(spot.pos) < SAFE_RADIUS) return true;
  }
  return false;
}
function takeGun(gp) {
  startPickupAnim();
  send({ type: "action", action: { type: "pickup_gun" } });
  pickupFx(gp.pos.x, gp.pos.y, gp.pos.z, FX_COLORS.gun);
  rememberCarried("gun", gp.mesh, null);
  scene.remove(gp.mesh);
  if (gunPickup === gp) gunPickup = null;
  if (G.nearGun === gp) G.nearGun = null; // the pickup sound plays in trackGains once the server confirms the gun
}
let pickSig = "";
function syncPickups() { // the server's lists of what is already taken (shared by both players) → this screen: a refresh, a late join, or a take this screen has not heard of
  const v = G.view; if (!v || !ammoBoxes.length) return;
  const gone = [...(v.ammoLooted || []), ...(v.hutsLooted || []), ...(v.caveLooted || [])];
  const sig = gone.length + ":" + ammoBoxes.length; if (sig === pickSig) return; pickSig = sig;
  for (const ab of ammoBoxes) if (!ab.taken && ab.id && !ab.carryKey && gone.includes(ab.id)) { ab.taken = true; softHide(ab.mesh); if (G.nearAmmo === ab) G.nearAmmo = null; }
}
// ── things lying on the ground (co-op): the server keeps the list (G.ground); each one is a small coloured case with a glow, and E picks it up ──
const GROUND_DEF = { wood: ["wood", 0x8a5a2b], food: ["food", 0xd9483b], water: ["water", 0x3aa7e8], medkit: ["medkit", 0xe9e6dc], ammo: ["flares", 0xff8a2b], shells: ["shells", 0xc9a227], gun: ["flare gun", 0x6b7078], spear: ["spear", 0xb59a72], shotgun: ["shotgun", 0x4a4f55], torch: ["torch", 0xff9a3c], flashlight: ["flashlight", 0xe8e2b0] };
const groundShown = new Map(); // server id -> { entry, mesh, qty }
let groundSig = "", groundGeo = null;
function syncGround() {
  const list = G.ground || [];
  const sig = list.map((g) => g.id + ":" + g.qty).join(",") + "|" + ammoBoxes.length; if (sig === groundSig) return; groundSig = sig;
  const want = new Set(list.map((g) => g.id));
  for (const [id, s] of groundShown) { if (want.has(id) && ammoBoxes.includes(s.entry)) continue; const i = ammoBoxes.indexOf(s.entry); if (i !== -1) ammoBoxes.splice(i, 1); scene.remove(s.mesh); groundShown.delete(id); if (G.nearAmmo === s.entry) G.nearAmmo = null; }
  if (!groundGeo) groundGeo = { box: new THREE.BoxGeometry(0.42, 0.26, 0.34), glow: new THREE.SphereGeometry(0.4, 10, 8), mats: {} };
  for (const g of list) {
    const def = GROUND_DEF[g.item]; if (!def) continue;
    const old = groundShown.get(g.id);
    if (old) { old.entry.pos.set(old.entry.pos.x, old.entry.pos.y, old.entry.pos.z); old.qty = g.qty; continue; }
    const mm = groundGeo.mats[g.item] || (groundGeo.mats[g.item] = { box: new THREE.MeshStandardMaterial({ color: def[1], roughness: 0.7 }), glow: new THREE.MeshBasicMaterial({ color: def[1], transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }) });
    const y = g.c ? g.y : islandHeight(g.x, g.z), mesh = new THREE.Group(); mesh.position.set(g.x, y, g.z); mesh.rotation.y = (g.x * 7.3 + g.z * 3.1) % 6.28;
    const box = new THREE.Mesh(groundGeo.box, mm.box); box.position.y = 0.15; box.castShadow = true; mesh.add(box);
    const glow = new THREE.Mesh(groundGeo.glow, mm.glow); glow.position.y = 0.3; glow.raycast = () => { }; mesh.add(glow);
    scene.add(mesh);
    const s = { mesh, qty: g.qty, entry: null };
    s.entry = { mesh, pos: new THREE.Vector3(g.x, y + 0.2, g.z), taken: false, hidden: true, label: () => "[E] Pick up " + (s.qty > 1 ? s.qty + " " : "") + def[0], onTake: () => { G.lastShareAt = performance.now(); send({ type: "action", action: { type: "pickup_item", id: g.id, ...posNow() } }); return false; } };
    ammoBoxes.push(s.entry); groundShown.set(g.id, s);
  }
}
const pickKey = (ab) => ab.id || ("p" + Math.round(ab.pos.x * 10) + "_" + Math.round(ab.pos.z * 10));
function takeAmmoItem(ab) {
  if (ab.onTake && ab.onTake() === false) return;
  startPickupAnim(); // hidden pickups (Bane, spade, torch) have their own action; false = not taken yet (e.g. still digging)
  if (!ab.onTake) send({ type: "action", action: { type: "pickup_ammo", id: ab.id || (ab.isWardenCache ? "warden-cache" : undefined) } });
  if (ab.isWardenCache && pairOn() && !simOwner()) sendEvt("wc", {}); // the cache is open: the computer that runs the Warden knows
  pickupFx(ab.pos.x, ab.pos.y, ab.pos.z, FX_COLORS.ammo);
  softHide(ab.mesh);
  ab.taken = true;
  if (pairOn() && !ab.onTake && ab.id && !ab.carryKey) sendEvt("pk", { key: pickKey(ab) }); // a plain box of rounds: gone for the friend too. Everything with its own take (the Heavy Rock Breaker, torch, spade, Bane, cache) is each player's own copy and stays for the friend
  if (ab.carryKey) rememberCarried(ab.carryKey, ab.mesh, ab);
  if (G.nearAmmo === ab) G.nearAmmo = null;
  if (ab.onTake) sfxItemPickupSoon(); // torch / spade / Bane: taken for sure (ammo boxes play it in trackGains, once the pack really took the rounds)
}
function triggerInteract() {
  if (G.climb || G.seized) return; // busy climbing (or in the Warden's grip)
  if (G.trapped) return; // caught in a spike trap: E is held to pull it off (warden.js), not pressed to interact
  if (G.view && G.view.dead) return; // a fallen player cannot do anything
  if ((G.driving || G.riding) && !DRV.done) { leaveVehicle(); return; } // E again gets you out of the car / boat (to go back for a friend who fell behind)
  if (G.nearCorpse && !G.carry) { carryBody(); return; } // the fallen teammate lies at my feet: pick them up
  if (G.lookout) { toggleLookout(); return; } // on top of the watchtower: E climbs down
  if (G.nearArtifact) {
    startPickupAnim();
    send({ type: "action", action: { type: "find_artifact", id: G.nearArtifact.id } });
    pickupFx(G.nearArtifact.pos.x, G.nearArtifact.pos.y, G.nearArtifact.pos.z, FX_COLORS.part); // the pickup sound plays in trackGains once the server counts the part
  } else if (G.nearGun) {
    const gp = G.nearGun;
    if (carryBlock("weapon")) { openSwap("weapon", "flare gun", () => takeGun(gp)); sfxDenied(); return; } // already carrying the most weapons the backpack allows
    takeGun(gp);
  } else if (G.nearAmmo) {
    const ab = G.nearAmmo;
    if (ab.carry && carryBlock(ab.carry)) { openSwap(ab.carry, CARRY_DEFS[ab.carryKey].name.toLowerCase(), () => takeAmmoItem(ab)); sfxDenied(); return; } // weapon / light limit: swap or leave it
    takeAmmoItem(ab);
  } else if (G.nearBoat) {
    if (friendInCar()) startRide(); else startDrive(); // co-op: the friend is already driving, so I sit beside them
  } else if (G.nearBoatSpot) {
    triggerBuild();
  } else if (G.nearNode) {
    const node = G.nearNode;
    const stamina = G.view ? G.view.stamina : 100;
    if (G.view && roomFor(G.view, node.type) <= 0) { notifyPackFull(node.type); return; } // full pack: nothing is spent, the node stays
    if (stamina < GATHER_STAMINA_COST) { showHint("Too exhausted to gather — rest a moment"); sfxDenied(); return; }
    if (G.spectator) { showHint("Another session holds this game — see the red notice"); sfxDenied(); return; }
    if (G.pendingNode === node && performance.now() - G.pendingAt < 1500) return; // already waiting on the server
    startPickupAnim();
    const gact = node.left > 0 ? { type: "gather", resource: node.type, want: node.left } : { type: "gather", resource: node.type };
    if (pairOn() && node.type !== "water") gact.node = nodeId(node); // (the server counts it for both players)
    send({ type: "action", action: gact });
    G.actK = 1; G.actUntil = performance.now() + 1400; // node.left: what a node I could only partly empty still holds
    pickupFx(node.pos.x, node.pos.y, node.pos.z, FX_COLORS[node.type]);
    if (node.type !== "water") { G.pendingNode = node; G.pendingAt = performance.now(); } // removed in trackGains once the gain arrives (which also plays the pickup sound)
  } else if (G.carry && G.carry.carrier === G.you) {
    dropBody(); // nothing else is in reach: E puts the teammate down
  }
}
// ── carrying a fallen teammate (co-op) ── the server decides (carry_body / drop_body), both screens draw the body from its state (remote-players.js)
function triggerCarryKey() { // X (or the body button on a phone): pick the fallen teammate up when close, put them down wherever you stand (E does it too, unless a pickup or door is closer)
  if (!pairOn() || G.climb || G.seized || G.lookout || (G.view && G.view.dead)) return;
  if (G.carry && G.carry.carrier === G.you) dropBody(); else if (G.nearCorpse) carryBody();
}
function carryBody() { const now = performance.now(); if (now - (G.carrySentAt || 0) < 800) return; G.carrySentAt = now; send({ type: "action", action: { type: "carry_body" } }); }
function dropBody() { const now = performance.now(); if (now - (G.carrySentAt || 0) < 800) return; G.carrySentAt = now; send({ type: "action", action: { type: "drop_body" } }); }
function onCarryStart(ago) { // the server says I now carry my teammate: the lift (bend down, stand up with the body) happens now
  if (ago < 1500) { startPickupAnim(); G.carryLockUntil = performance.now() + Math.max(200, 1150 - ago); sfxPickup(); }
}
const _chestV = new THREE.Vector3(); // where my own chest is this frame (a body I carry is attached to it: remote-players.js carriedPose)
function myChestPos() {
  const tpl = characterTemplates[attachedCharacterKey]; if (!tpl || !tpl.scene || !player) return null;
  if (tpl.chest === undefined) { tpl.chest = null; tpl.scene.traverse((o) => { if (!tpl.chest && o.isBone && /Spine(2|02)$/.test(o.name)) tpl.chest = o; }); }
  if (!tpl.chest) return null;
  tpl.chest.updateWorldMatrix(true, false); return tpl.chest.getWorldPosition(_chestV);
}
const bodyCtx = () => ({ me: G.you, mePos: player && player.position, meYaw: player ? player.rotation.y : 0, meSpeed: G.vel ? Math.hypot(G.vel.x, G.vel.z) : 0, meChest: myChestPos(), here: G.inCave || "", ground: (x, z, c, y) => (c ? y : islandHeight(x, z)) });
function stepFallen(dt) { // I am the fallen one: no movement, no controls; the camera stays with my body (on the ground, or on my teammate's shoulder)
  if (G.vel) G.vel.x = G.vel.z = 0; G.jumpWind = 0; G.jumpY = 0; G.jumpVy = 0; G.sitting = false; G.jumpReq = false; G.seized = null; G.climb = null; G.lookout = null;
  const car = remote.carrierPose(G.you, bodyCtx()), rec = G.corpses && G.corpses[G.you];
  const seat = G.deadSeatedIdSelf && !G.escaping ? carSeatPose(-1) : null; // (my car is built: I sit in its passenger seat)
  if (car) player.position.set(car.x, car.y + 0.4, car.z); else if (seat) player.position.set(seat.x, seat.y, seat.z); else if (rec) { player.position.set(rec.x, rec.y, rec.z); }
  return { sprinting: false, resting: true, sitting: false };
}
function stepCarryLift(dt) { // I am bending down to lift my teammate: I stay put until I stand up with them
  if (G.vel) G.vel.x = G.vel.z = 0; G.jumpWind = 0; G.jumpReq = false; updateFacing(dt, { x: 0, z: 0 });
  const curTpl = characterTemplates[attachedCharacterKey];
  if (playerMixer && curTpl && curTpl.acts) { setLocomotion(curTpl, "idle", 0); playerMixer.update(dt); updateLocomotionFx(curTpl, dt); applyJumpPose(curTpl, dt); }
  return { sprinting: false, resting: true, sitting: false };
}
const deadBanner = document.createElement("div"); // "You fell..." for the fallen player, "Carrying ..." for the carrier
deadBanner.style.cssText = "position:absolute;left:50%;bottom:12%;transform:translateX(-50%);z-index:20;pointer-events:none;display:none;padding:8px 18px;border-radius:12px;background:rgba(10,8,6,.72);border:1px solid rgba(255,255,255,.18);color:#f4efe2;font:700 15px system-ui,sans-serif;text-align:center;max-width:90vw";
document.getElementById("app").appendChild(deadBanner);
var btnCarry = document.getElementById("btnCarry");
if (btnCarry) btnCarry.addEventListener("touchstart", (e) => { e.preventDefault(); triggerCarryKey(); });
function updateDeadBanner() {
  const v = G.view; let text = "";
  if (v && !v.gameOver && !G.menuMode && pairOn()) {
    if (v.dead) text = ""; // (the death overlay below says it: YOU DIED / SPECTATING / who is being watched)
    else if (G.carry && G.carry.carrier === G.you) text = "Carrying " + friendName() + (isTouch ? " · tap the body button to put them down" : " · press X to put them down");
  }
  if (deadBanner.textContent !== text) deadBanner.textContent = text;
  if (btnCarry) { const show = !!(v && !v.dead && pairOn() && ((G.carry && G.carry.carrier === G.you) || G.nearCorpse)); if (btnCarry.classList.contains("hidden") === show) btnCarry.classList.toggle("hidden", !show); btnCarry.textContent = G.carry && G.carry.carrier === G.you ? "⬇" : "⬆"; }
  const want = text ? "block" : "none"; if (deadBanner.style.display !== want) deadBanner.style.display = want;
}
// ── Death spectator (co-op): a fallen player watches the friend who is still alive, and sees their own body when it is carried ──────────────────────────────────────────────────────────────
// Only this screen changes: the camera flies to a focus point (never the avatar: the server checks where it is), the game goes on for the other player. The first seconds show the fall itself, then the camera
// glides to the friend; whenever the friend carries the fallen body, the camera goes to that body (and the carrier) and stays with it until it is put down. Tab / arrows / the Switch button change the view.
const specV = new THREE.Vector3(), SPEC = { on: false, dist: 3.5, since: 0, pick: "friend", want: "body", carried: false, friendOk: false };
function spectateTarget(now) { // → { x, y, z, dist } where a fallen player's camera should look (null: not spectating)
  const v = G.view; if (!v || !v.dead || v.gameOver || G.menuMode || !pairOn() || !player) return null;
  let f = remote.partner(); const here = G.inCave || "";
  if (f) { SPEC.lf = f; SPEC.lfAt = now; } else if (SPEC.lf && now - SPEC.lfAt < 90000) f = SPEC.lf; // (the friend's game has stalled for a moment: the camera stays where they were, it does not fly to my own body)
  SPEC.carried = !!(G.carry && G.carry.body === G.you);
  SPEC.friendOk = !!f && !(G.partner && G.partner.dead) && (f.c || "") === here; // (a friend in a cave while I am outside cannot be watched)
  SPEC.want = SPEC.carried || SPEC.pick === "body" || !SPEC.friendOk || now - SPEC.since < 2200 ? "body" : "friend";
  if (SPEC.want === "friend") return { x: f.x, y: f.y, z: f.z, dist: 3.5, yaw: f.yaw }; // (3.5 m: the friend's own camera distance)
  const car = SPEC.carried ? remote.carrierPose(G.you, bodyCtx()) : null, rec = G.corpses && G.corpses[G.you];
  if (car) return { x: car.x, y: car.y, z: car.z, dist: 5.4 }; // the carrier with the body on the shoulders: far enough to see the whole carry
  if (rec) return { x: rec.x, y: rec.y - 0.5, z: rec.z, dist: 4.2 }; // (looking a little lower: the body lies on the ground)
  return { x: player.position.x, y: player.position.y - 0.5, z: player.position.z, dist: 4.2 };
}
function spectateFocus(dt) { // → { pos, dist } for updateCamera, or null while this player is not spectating
  const now = performance.now(), t = spectateTarget(now);
  if (!t) { SPEC.on = false; return null; }
  if (!SPEC.on) { SPEC.on = true; SPEC.since = now; SPEC.pick = "friend"; specV.copy(player.position); SPEC.dist = 3.5; }
  const k = 1 - Math.exp(-4.5 * Math.min(0.1, dt)); // eased: about half a second to arrive
  specV.x += (t.x - specV.x) * k; specV.y += (t.y - specV.y) * k; specV.z += (t.z - specV.z) * k; SPEC.dist += (t.dist - SPEC.dist) * k;
  if (t.yaw !== undefined && Number.isFinite(t.yaw)) { // watching the friend: the view turns behind them, the way they face, as they see their own game (turning it by hand takes over for a few seconds)
    if (SPEC.autoYaw !== undefined && Math.abs(wrapPi(G.yaw - SPEC.autoYaw)) > 0.002) SPEC.manualAt = performance.now();
    if (performance.now() - (SPEC.manualAt || 0) > 2500) { // (slowly, and not for small turns: a friend who strafes, steps back or turns on the spot must not swing the camera round them)
      const dy = wrapPi(t.yaw - G.yaw), ky = 1 - Math.exp(-1.1 * Math.min(0.1, dt));
      if (Math.abs(dy) > 0.35) G.yaw = wrapPi(G.yaw + (dy - Math.sign(dy) * 0.35) * ky);
      G.pitch += (0.16 - G.pitch) * ky;
    }
    SPEC.autoYaw = G.yaw;
  } else SPEC.autoYaw = undefined;
  return { pos: specV, dist: SPEC.dist };
}
const specViewer = () => (SPEC.on && !G.escaping && G.view && G.view.dead ? camera.position : player && player.position); // who the friend's avatar is sized for (its name tag, how cheaply it is drawn): the camera of a spectator, not their body lying far away
function cycleSpectate() { // Tab / arrows / the Switch button: the friend <-> my own body
  if (!SPEC.on || !G.view || !G.view.dead) return false;
  SPEC.pick = SPEC.want === "friend" ? "body" : "friend"; SPEC.since = -1e9; return true;
}
const deathEl = document.createElement("div");
{
  const st = document.createElement("style");
  st.textContent = "#deathFx{position:absolute;inset:0;z-index:19;pointer-events:none;display:none;opacity:0;transition:opacity .9s ease;overflow:hidden;font-family:Georgia,'Times New Roman',serif;color:#e8ded0;text-align:center}" +
    "#deathFx .dxv{position:absolute;inset:0;background:radial-gradient(ellipse at center,rgba(0,0,0,0) 38%,rgba(70,0,0,.55) 100%)}" +
    "#deathFx .dxv{transition:opacity 1.4s ease}#deathFx.settled .dxv{opacity:0}" + // (no black bars: the whole screen shows the game; the red edge fades once the scene has settled)
    "#deathFx .dxn{position:absolute;left:0;right:0;top:40%;font-size:min(11vw,84px);letter-spacing:.22em;font-weight:700;color:#b3201a;text-shadow:0 0 28px rgba(160,0,0,.7);transition:top 1.2s ease,font-size 1.2s ease,opacity 1.2s ease}" +
    "#deathFx.settled .dxn{top:max(25%,118px);font-size:min(5vw,30px);opacity:0}" + // (below the day / parts chips at the top of the screen)
    "#deathFx .dxs{position:absolute;left:0;right:0;top:calc(40% + min(13vw,100px));font:600 min(4vw,22px)/1.2 system-ui,sans-serif;letter-spacing:.5em;opacity:0;transition:opacity 1.2s ease .8s,top 1.2s ease}" +
    "#deathFx.settled .dxs{opacity:.9;top:max(25%,118px)}" +
    "#deathFx .dxw{position:absolute;left:0;right:0;bottom:13%;font:600 15px/1.4 system-ui,sans-serif;opacity:0;transition:opacity 1s ease 1.4s;padding:0 14px;text-shadow:0 1px 6px #000}#deathFx.settled .dxw{opacity:1}" +
    "#deathFx .dxw button{pointer-events:auto;margin-top:8px;padding:9px 18px;border-radius:10px;border:1px solid rgba(255,255,255,.35);background:rgba(20,14,10,.7);color:#f4efe2;font:700 14px system-ui,sans-serif;cursor:pointer}";
  document.head.appendChild(st);
  deathEl.id = "deathFx";
  deathEl.innerHTML = '<div class="dxv"></div><div class="dxn">YOU DIED</div><div class="dxs">SPECTATING</div><div class="dxw"><div class="dxl"></div><div class="dxk"></div><button type="button" class="dxbtn">Switch view</button></div>';
  document.getElementById("app").appendChild(deathEl);
  const btn = deathEl.querySelector(".dxbtn");
  btn.addEventListener("touchstart", (e) => { e.preventDefault(); e.stopPropagation(); cycleSpectate(); }, { passive: false });
  btn.addEventListener("click", () => cycleSpectate());
}
let deathShownAt = 0, deathTxt = "", deathNote = "", deathBtn = true;
function hideDeathNow() { deathShownAt = 0; deathEl.classList.remove("on", "settled"); deathEl.style.opacity = "0"; deathEl.style.display = "none"; } // (at once: the end screen is coming up, nothing may be written over it)
function updateDeathOverlay() {
  const v = G.view, show = !!(v && v.dead && !v.gameOver && !G.menuMode && !G.escaping && pairOn() && SPEC.on), now = performance.now(); // (not while the ending plays: then the camera is in the car)
  if (!show) { if (deathShownAt) { deathShownAt = 0; deathEl.classList.remove("on", "settled"); deathEl.style.opacity = "0"; setTimeout(() => { if (!deathShownAt) deathEl.style.display = "none"; }, 950); } return; }
  if (!deathShownAt) { deathShownAt = now; deathEl.style.display = "block"; void deathEl.offsetWidth; deathEl.classList.add("on"); deathEl.style.opacity = "1"; }
  const settled = now - deathShownAt > 2400; if (settled !== deathEl.classList.contains("settled")) deathEl.classList.toggle("settled", settled);
  const nm = friendName(), txt = SPEC.want === "friend" ? "Watching: " + nm : SPEC.carried ? "Watching: your own body, carried by " + nm : "Watching: your own body";
  const note = SPEC.carried ? "" : nm + " can come and carry you. The game goes on.";
  if (txt !== deathTxt) { deathTxt = txt; deathEl.querySelector(".dxl").textContent = txt; }
  if (note !== deathNote) { deathNote = note; deathEl.querySelector(".dxk").textContent = note; }
  const btnOn = SPEC.friendOk && !SPEC.carried; if (btnOn !== deathBtn) { deathBtn = btnOn; deathEl.querySelector(".dxbtn").style.display = btnOn ? "" : "none"; }
}
function triggerEat() {
  if (!G.view) return;
  if (G.view.food < EAT_NEED) { showHint("Need " + EAT_NEED + " food in reserve (" + G.view.food + "/" + EAT_NEED + ")"); sfxDenied(); return; }
  send({ type: "action", action: { type: "consume", resource: "food", nearFire: isNearAnyShelter() } });
  sfxEat();
  G.actK = 4; G.actUntil = performance.now() + EAT_ANIM_MS;
  T.ate = true;
}
function triggerDrink() {
  if (!G.view) return;
  if (G.view.water < DRINK_NEED) { showHint("Need " + DRINK_NEED + " water in reserve (" + G.view.water + "/" + DRINK_NEED + ")"); sfxDenied(); return; }
  send({ type: "action", action: { type: "consume", resource: "water", nearFire: isNearAnyShelter() } });
  sfxDrink();
  G.actK = 4; G.actUntil = performance.now() + EAT_ANIM_MS;
  T.drank = true;
}
function triggerBuild() {
  if (G.nearCampSpot) {
    const wood = G.view ? pooledWood(G.view) : 0;
    if (wood < SHELTER_WOOD) { showHint("Need " + SHELTER_WOOD + " wood to build a shelter (" + wood + "/" + SHELTER_WOOD + ")"); sfxDenied(); return; }
    send({ type: "action", action: { type: "build_shelter", spotId: G.nearCampSpot.id } });
    pickupFx(G.nearCampSpot.pos.x, G.nearCampSpot.pos.y, G.nearCampSpot.pos.z, FX_COLORS.build);
    sfxBuild();
    return;
  }
  if (G.nearBoatSpot) {
    const total = G.view ? G.view.artifactsTotal : 5, found = G.view ? G.view.artifactsFound : 0;
    if (found < total) { showHint(vehicleText("needParts") + " (" + found + "/" + total + ")."); sfxDenied(); return; }
    if (!(G.view && G.view.hasFuel)) { showHint(vehicleText("needFuel")); sfxDenied(); return; }
    send({ type: "action", action: { type: "build_boat" } });
    if (pairOn()) G.sitAfterBuild = performance.now(); // (two players: the builder takes the driver's seat as soon as the car stands)
    sfxBuild();
  }
}
// ── The escape car ─────────────────────────────────────────────────────────────────────────────────────────────
// buildCar(false): a rusty shell on the beach that fills up as parts are found (wheels, engine, battery, starter, fuel tank, can of fuel);
// buildCar(true): the finished red car with lights, which is what you drive. Forward is +Z.
function buildCar(built) {
  const g = new THREE.Group(), U = { wheelSpin: [], groups: {} };
  const M = (c, r = 0.6, m = 0, extra) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: r, metalness: m }, extra || {}));
  const paint = M(built ? 0x9b2f22 : 0x6a4a3a, built ? 0.38 : 0.95, built ? 0.4 : 0.1), dark = M(0x1b1c1e, 0.8), chrome = M(0xb8bcc2, 0.25, 0.8), glass = M(0x9fc4d4, 0.12, 0.2, { transparent: true, opacity: 0.42 });
  const add = (geo, mat, x, y, z, parent) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; (parent || g).add(o); return o; };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d), cyl = (r, h, s) => new THREE.CylinderGeometry(r, r, h, s || 14);
  add(box(1.7, 0.22, 4.0), dark, 0, 0.5, 0);                    // chassis
  add(box(1.95, 0.62, 4.3), paint, 0, 0.98, 0);                 // lower body
  add(box(1.85, 0.75, 1.95), paint, 0, 1.64, -0.35);            // cabin
  if (built) add(box(1.87, 0.42, 1.7), glass, 0, 1.7, -0.35);   // windows
  else for (const x of [-0.93, 0.93]) add(box(0.04, 0.4, 1.6), dark, x, 1.7, -0.35);
  add(box(1.9, 0.07, 2.0), paint, 0, 2.05, -0.35);              // roof
  for (const x of [-0.8, 0.8]) add(box(0.05, 0.05, 1.8), chrome, x, 2.17, -0.35);                        // roof rails
  add(box(1.8, 0.05, 0.05), chrome, 0, 2.17, 0.4); add(box(1.8, 0.05, 0.05), chrome, 0, 2.17, -1.1);
  for (const x of [-0.93, 0.93]) { add(box(0.025, 0.5, 0.85), dark, x, 1.55, 0.12); add(box(0.025, 0.5, 0.85), dark, x, 1.55, -0.85); add(box(0.04, 0.05, 0.2), chrome, x, 1.75, -0.2); } // doors
  const hood = new THREE.Group(); hood.position.set(0, 1.3, 0.78); hood.rotation.x = built ? 0 : -1.0; g.add(hood); add(box(1.85, 0.1, 1.35), paint, 0, 0, 0.68, hood); // the hood stands open until the car is built
  add(box(1.5, 0.4, 0.06), dark, 0, 0.98, 2.16);               // grille
  for (const x of [-0.65, 0.65]) { add(new THREE.SphereGeometry(0.17, 12, 8), built ? new THREE.MeshBasicMaterial({ color: 0xfff1c0 }) : M(0x24262a, 0.3), x, 1.05, 2.12); add(box(0.3, 0.12, 0.05), built ? new THREE.MeshBasicMaterial({ color: 0xff2a1a }) : M(0x3a1a18), x * 1.15, 1.12, -2.17); }
  add(box(2.05, 0.2, 0.25), dark, 0, 0.6, 2.22); add(box(2.05, 0.2, 0.25), dark, 0, 0.6, -2.22);    // bumpers
  add(box(1.9, 0.04, 0.25), chrome, 0, 0.72, 2.24);
  const wheels = new THREE.Group(); g.add(wheels); U.groups.wheels = wheels;
  for (const [x, z] of [[-1.02, 1.35], [1.02, 1.35], [-1.02, -1.35], [1.02, -1.35]]) {
    const w = new THREE.Group(); w.position.set(x, 0.43, z); wheels.add(w);
    const t = add(cyl(0.43, 0.32, 16), dark, 0, 0, 0, w); t.rotation.z = Math.PI / 2; const r = add(cyl(0.26, 0.34, 10), chrome, 0, 0, 0, w); r.rotation.z = Math.PI / 2; const h = add(cyl(0.08, 0.36, 8), dark, 0, 0, 0, w); h.rotation.z = Math.PI / 2;
    U.wheelSpin.push(w);
  }
  const spare = new THREE.Group(); spare.position.set(0, 1.2, -2.38); g.add(spare); U.groups.spare = spare; const sw = add(cyl(0.4, 0.28, 16), dark, 0, 0, 0, spare); sw.rotation.x = Math.PI / 2; const sr = add(cyl(0.22, 0.3, 10), chrome, 0, 0, 0, spare); sr.rotation.x = Math.PI / 2;
  const engine = new THREE.Group(); g.add(engine); U.groups.engine = engine; add(box(0.95, 0.5, 0.85), M(0x5b6168, 0.5, 0.6), 0, 0.98, 1.45, engine); for (const x of [-0.25, 0.25]) add(cyl(0.11, 0.3, 10), M(0x3d4349, 0.5, 0.7), x, 1.32, 1.45, engine); add(cyl(0.05, 0.9, 6), M(0x6b4a3a, 0.7, 0.4), 0.5, 1.15, 1.2, engine);
  const battery = new THREE.Group(); g.add(battery); U.groups.battery = battery; add(box(0.42, 0.26, 0.28), M(0x23272b, 0.7), -0.6, 1.1, 1.9, battery); add(cyl(0.035, 0.06, 8), M(0xc23a2a, 0.4, 0.5), -0.7, 1.28, 1.9, battery); add(cyl(0.035, 0.06, 8), chrome, -0.5, 1.28, 1.9, battery);
  const starter = new THREE.Group(); g.add(starter); U.groups.starter = starter; const sm = add(cyl(0.1, 0.32, 10), M(0x8a8f96, 0.4, 0.7), 0.55, 0.85, 1.05, starter); sm.rotation.z = Math.PI / 2; add(cyl(0.012, 0.5, 5), dark, 0.3, 0.9, 1.2, starter);
  const tank = new THREE.Group(); g.add(tank); U.groups.fuel = tank; add(box(1.1, 0.3, 0.75), M(0x7a7f85, 0.45, 0.6), 0, 0.33, -1.15, tank); add(cyl(0.05, 0.25, 8), dark, 0.6, 0.55, -1.15, tank);
  const can = new THREE.Group(); can.position.set(0.3, 2.35, -0.3); g.add(can); U.groups.can = can; add(box(0.34, 0.44, 0.15), M(0xb33a2a, 0.55), 0, 0, 0, can); add(cyl(0.035, 0.07, 8), M(0xe3c13a, 0.5, 0.3), -0.08, 0.27, 0, can);
  const plugs = new THREE.Group(); g.add(plugs); U.groups.plugs = plugs; for (const x of [-0.3, -0.1, 0.1, 0.3]) { add(cyl(0.035, 0.2, 8), M(0xe9e6dc, 0.4), x, 1.33, 1.2, plugs); add(cyl(0.02, 0.08, 6), M(0xb8bcc2, 0.3, 0.8), x, 1.46, 1.2, plugs); } // spark plugs standing in the engine
  const steer = new THREE.Group(); g.add(steer); U.groups.steering = steer; { const ring = add(new THREE.TorusGeometry(0.22, 0.03, 8, 20), M(0x1f1f21, 0.8), -0.45, 1.62, 0.5, steer); ring.rotation.x = 1.0; add(cyl(0.05, 0.08, 8), M(0x9aa0a6, 0.4, 0.6), -0.45, 1.62, 0.5, steer); } // the steering wheel in the cabin
  const toolkit = new THREE.Group(); g.add(toolkit); U.groups.toolkit = toolkit; add(box(0.5, 0.26, 0.24), M(0xb33a2a, 0.5, 0.3), 0.55, 1.15, -1.95, toolkit); add(box(0.52, 0.04, 0.26), M(0x8f2b1f, 0.5, 0.3), 0.55, 1.3, -1.95, toolkit); // the toolbox in the back
  if (built) for (const k in U.groups) U.groups[k].visible = true; else for (const k of ["wheels", "spare", "engine", "battery", "starter", "fuel", "can", "plugs", "steering", "toolkit"]) U.groups[k].visible = false;
  g.userData.car = U;
  return g;
}
function createCarFrame() { return buildCar(false); }
function createCar() { return buildCar(true); }
function refreshCarParts(v) { // the shell on the beach gets each part as you find it
  const U = boatSpot && boatSpot.frame.userData.car; if (!U) return;
  const has = (id) => (v.foundArtifactIds || []).includes(id);
  U.groups.battery.visible = has("part-0"); U.groups.engine.visible = has("part-1"); U.groups.wheels.visible = U.groups.spare.visible = has("part-2");
  U.groups.fuel.visible = has("part-3"); U.groups.starter.visible = has("part-4"); U.groups.can.visible = !!v.hasFuel;
  U.groups.plugs.visible = has("part-5"); U.groups.steering.visible = has("part-6"); U.groups.toolkit.visible = has("part-7");
}
// a long road out over the water, starting at the car and pointing away from the island: the way out
function buildCauseway(pos) {
  const L = B.vehicle.bridgeLength, W = B.vehicle.bridgeWidth, dir = new THREE.Vector3(pos.x, 0, pos.z);
  if (dir.lengthSq() < 0.01) dir.set(0, 0, 1); else dir.normalize();
  const g = new THREE.Group(), M = (c, r = 0.9, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m }), deck = M(0x8a8478), pier = M(0x6b665c, 1), curb = M(0xa59e8e), post = M(0x3a3a3c, 0.6, 0.5);
  const add = (geo, mat, x, y, z) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; g.add(o); return o; };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  g.position.set(pos.x, 0, pos.z); g.rotation.y = Math.atan2(dir.x, dir.z);        // local +Z points away from the island
  add(box(W, 0.5, L + 10), deck, 0, 0.2, L / 2 - 2);                                 // the road
  for (const s of [-1, 1]) add(box(0.3, 0.36, L + 10), curb, s * (W / 2 - 0.15), 0.55, L / 2 - 2);
  const dash = box(0.18, 0.02, 2.2), dashM = new THREE.MeshBasicMaterial({ color: 0xe9e2c0 });
  for (let z = 4; z < L; z += 7) { const d = new THREE.Mesh(dash, dashM); d.position.set(0, 0.46, z); g.add(d); }
  for (let z = 6; z < L; z += 14) for (const s of [-1, 1]) add(box(1.3, 4.2, 1.3), pier, s * (W / 2 - 0.7), -1.9, z); // piers standing in the water
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe2a0 }));
  for (let z = 14; z < L; z += 28) for (const s of [-1, 1]) { add(box(0.12, 3.0, 0.12), post, s * (W / 2 - 0.1), 2.0, z); const b = bulb.clone(); b.position.set(s * (W / 2 - 0.1), 3.6, z); g.add(b); }
  const wallS = L - B.vehicle.wallBefore, wall = buildBarrier(g, W, wallS), R = B.vehicle.landRadius;
  buildSafeLand(g, L + R - 6, R);
  scene.add(g);
  return { group: g, dir, length: L, width: W, start: pos.clone(), wallS, wall, endS: L + 30, landS: L - 4 };
}
// the barrier across the road: stone blocks with glowing cracks. The car has to hit it fast enough; then every block flies apart.
function buildBarrier(g, W, z) {
  const stoneA = new THREE.MeshStandardMaterial({ color: 0x7a746a, roughness: 1 }), stoneB = new THREE.MeshStandardMaterial({ color: 0x5c5850, roughness: 1 });
  const glow = new THREE.MeshBasicMaterial({ color: 0xff8a2a }), red = new THREE.MeshBasicMaterial({ color: 0xd8342a }), white = new THREE.MeshBasicMaterial({ color: 0xf1ede2 });
  const cols = 8, rows = 6, bw = (W + 2.2) / cols, bh = 1.15, bd = 1.4, bricks = [];
  const geo = new THREE.BoxGeometry(bw * 0.96, bh * 0.95, bd);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const m = new THREE.Mesh(geo, (r + c) % 2 ? stoneA : stoneB);
    m.position.set((c - (cols - 1) / 2) * bw, 0.45 + bh / 2 + r * bh, z); m.castShadow = true; m.receiveShadow = true; g.add(m);
    bricks.push({ mesh: m, vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0, gone: false });
  }
  const crack = new THREE.BoxGeometry(0.1, 1.7, 0.06); // glowing cracks on the face the car sees (local -Z side)
  const cracks = [];
  for (let i = 0; i < 9; i++) { const m = new THREE.Mesh(crack, glow); m.position.set(-(W / 2) + 0.4 + i * ((W - 0.8) / 8), 1.2 + (i % 3) * 1.8, z - bd / 2 - 0.04); m.rotation.z = (i % 2 ? 0.35 : -0.3); g.add(m); cracks.push(m); }
  const sign = new THREE.Mesh(new THREE.BoxGeometry(W * 0.7, 0.9, 0.1), red); sign.position.set(0, rows * bh + 1.1, z - bd / 2 - 0.1); g.add(sign); // a red band on top
  for (const s of [-1, 1]) for (let k = 0; k < 6; k++) { const cone = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.0, 8), k % 2 ? red : white); cone.position.set(s * (W / 2 - 0.5), 0.95, z - 6 - k * 5); g.add(cone); } // warning cones along the last stretch
  return { z, bricks, cracks, broken: false, hintAt: 0, bd };
}
// the safe island at the end of the road: sand, grass, palms, rocks, a campfire and a beacon
function buildSafeLand(g, zc, R) {
  const M = (c, r = 1) => new THREE.MeshStandardMaterial({ color: c, roughness: r, flatShading: true });
  const sand = M(0xe6d699), grass = M(0x5aa845), trunk = M(0x7a5a36), leaf = M(0x3f9a3a), rock = M(0x8c8f8a);
  const add = (geo, mat, x, y, z, parent = g) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; parent.add(o); return o; };
  add(new THREE.CylinderGeometry(R, R + 3, 2.4, 32), sand, 0, -0.7, zc);          // top at y = 0.5, a little above the road
  add(new THREE.CylinderGeometry(R * 0.7, R * 0.78, 0.12, 28), grass, 0, 0.5, zc);
  for (let i = 0; i < 10; i++) { // palms around the edge (the road side stays open)
    const a = Math.PI * 0.18 + (i / 9) * Math.PI * 1.64, rr = R * (0.55 + (i % 3) * 0.1), x = Math.sin(a) * rr, z = zc + Math.cos(a) * rr * 0.9 + 6;
    const t = add(new THREE.CylinderGeometry(0.16, 0.26, 4.6, 7), trunk, x, 2.8, z); t.rotation.z = (i % 2 ? 0.18 : -0.18);
    for (let k = 0; k < 6; k++) { const l = add(new THREE.ConeGeometry(0.5, 3.0, 5), leaf, x + Math.cos(k) * 1.1, 5.1, z + Math.sin(k) * 1.1); l.rotation.set(Math.sin(k) * 1.2, 0, Math.cos(k) * 1.2); }
  }
  for (let i = 0; i < 7; i++) { const a = i * 2.3, o = add(new THREE.DodecahedronGeometry(0.7 + (i % 3) * 0.35, 0), rock, Math.sin(a) * R * 0.62, 0.8, zc + Math.cos(a) * R * 0.62 + 4); o.rotation.set(i, i * 2, 0); }
  const fire = new THREE.Group(); fire.position.set(R * 0.28, 0.55, zc + 6); g.add(fire); // a campfire: logs and flames (no light, so nothing recompiles)
  for (let i = 0; i < 4; i++) add(new THREE.CylinderGeometry(0.1, 0.12, 1.3, 6), trunk, Math.cos(i * 1.6) * 0.35, 0.15, Math.sin(i * 1.6) * 0.35, fire).rotation.set(1.2, i * 1.6, 0);
  for (const [r, h, c] of [[0.45, 1.3, 0xff5a1a], [0.3, 1.0, 0xff9a2a], [0.17, 0.7, 0xffe08a]]) add(new THREE.ConeGeometry(r, h, 8), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85 }), 0, 0.35 + h / 2, 0, fire);
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 60, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
  beacon.position.set(0, 30, zc); g.add(beacon); // a light you can see from the road
  add(new THREE.BoxGeometry(2.4, 1.3, 0.05), new THREE.MeshBasicMaterial({ color: 0x4bd0ff }), -R * 0.25 + 1.2, 6.4, zc + 5);
  add(new THREE.CylinderGeometry(0.06, 0.06, 7, 6), trunk, -R * 0.25, 3.5, zc + 5);
}
// ── The boat (Lost Civilization): the 8 parts go onto the hull, then you sail it over open water to another land ──────────────────────────
const isBoatMap = () => B.vehicle.boatMaps.includes(G.map);
const vehicleText = (key) => (isBoatMap() && B.vehicle.boatText[key]) || B.vehicle.text[key];
// built = false: the bare hull on the beach (ribs and keel; the parts show up on it as you find them); true: the finished boat.
// It has the same part groups as the car (battery, engine, wheels, spare, fuel, starter, can, plugs, steering, toolkit) so refreshCarParts() fills it.
function buildEscapeBoat(built) {
  const g = new THREE.Group(), U = { wheelSpin: [], groups: {}, oarL: null, oarR: null, seat: null };
  const M = (c, r = 0.85, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
  const woodD = M(0x4a321c, 0.9), woodM = M(0x6e5133, 0.9), woodL = M(0x9a7a50, 0.85), iron = M(0x3a3d42, 0.5, 0.7), cord = M(0xb59a68, 0.95), tar = M(0x1a1612, 0.6);
  const add = (geo, mat, x, y, z, parent) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; (parent || g).add(o); return o; };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d), cyl = (r, h, s) => new THREE.CylinderGeometry(r, r, h, s || 8);
  // the hull: a clinker-style rowing boat, stern at z = -2.5 and a pointed bow at z = +2.9. t = 0 (stern) .. 1 (bow), v = 0 (keel) .. 1 (gunwale)
  const LEN = 5.4, Z0 = -2.5, T = (t) => Z0 + t * LEN;
  const half = (t) => 0.92 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.55) + 0.36 * Math.pow(1 - t, 3);
  const topY = (t) => 1.0 + 0.32 * Math.pow(t, 3) + 0.08 * Math.pow(1 - t, 2), keelY = (t) => 0.12 + 0.3 * Math.pow(t, 4);
  const sec = (t, v) => { const h = half(t), yk = keelY(t), yt = topY(t); return { x: h * Math.sin(v * Math.PI / 2 * 0.98), y: yk + (yt - yk) * (1 - Math.cos(v * Math.PI / 2)) }; };
  const NT = 20, NS = 6, tones = [0x7a5a3a, 0x6a4c30, 0x85653d, 0x5f4429, 0x7a5a3a, 0x6a4c30];
  const hullGeo = (() => { // planks (strakes) as coloured strips, flat shaded
    const pos = [], col = [], c = new THREE.Color();
    for (const sd of [-1, 1]) for (let j = 0; j < NS; j++) for (let i = 0; i < NT; i++) {
      const t0 = i / NT, t1 = (i + 1) / NT, v0 = j / NS, v1 = (j + 1) / NS;
      const P = (t, v) => { const q = sec(t, v); return [sd * q.x, q.y, T(t)]; };
      const a = P(t0, v0), b = P(t1, v0), d = P(t1, v1), e = P(t0, v1);
      const tone = new THREE.Color(tones[j]).multiplyScalar(0.9 + ((i * 7 + j * 3) % 5) * 0.04);
      for (const p of [a, b, d, a, d, e]) { pos.push(p[0], p[1], p[2]); c.copy(tone); col.push(c.r, c.g, c.b); }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); geo.computeVertexNormals();
    return geo;
  })();
  const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, flatShading: true });
  const hull = new THREE.Group(); // planks + transom + stem post
  { const m = new THREE.Mesh(hullGeo, hullMat); m.castShadow = true; hull.add(m); }
  add(box(0.8, topY(0) - keelY(0), 0.08), woodM, 0, (topY(0) + keelY(0)) / 2, Z0 - 0.02, hull);
  add(box(0.1, topY(1) - keelY(1) + 0.25, 0.14), woodD, 0, (topY(1) + keelY(1)) / 2 + 0.1, T(1) - 0.03, hull).rotation.x = -0.12;
  const railPts = (sd) => { const p = []; for (let i = 0; i <= 16; i++) { const t = i / 16; p.push(new THREE.Vector3(sd * half(t), topY(t) + 0.02, T(t))); } return p; };
  for (const sd of [-1, 1]) { const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts(sd)), 24, 0.045, 6), woodD); m.castShadow = true; hull.add(m); }
  // the thwarts (seat planks): the middle one is a part (the rower sits on it)
  const thwartAt = (t, parent) => { const w = 2 * half(t) - 0.02, y = topY(t) - 0.34, o = add(box(w, 0.05, 0.3), woodL, 0, y, T(t), parent); for (const sd of [-1, 1]) add(box(0.07, 0.24, 0.07), woodM, sd * (w / 2 - 0.1), y - 0.12, T(t), parent); return o; };
  const T_ROW = 0.5;
  if (built) {
    g.add(hull); thwartAt(0.26, g); thwartAt(0.74, g);
    add(cyl(0.025, 0.6, 6), woodD, 0, topY(0.9) + 0.25, T(0.9)); add(new THREE.SphereGeometry(0.1, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffd9a0 }), 0, topY(0.9) + 0.6, T(0.9)); // a bow lantern: it shines on its own in the dark
  } else {
    // the bare frame on trestles: ribs only; the planks (part), the keel beam (part) and the rest appear as the parts are found
    for (let i = 1; i < 10; i++) {
      const t = i / 10, pts = [];
      for (let k = -6; k <= 6; k++) { const q = sec(t, Math.abs(k) / 6); pts.push(new THREE.Vector3(Math.sign(k) * q.x, q.y, T(t))); }
      const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.032, 5), woodM); m.castShadow = true; g.add(m);
    }
    for (const t of [0.22, 0.74]) { add(box(1.7, 0.1, 0.16), woodD, 0, 0.02, T(t)); for (const sd of [-1, 1]) add(box(0.1, 0.55, 0.1), woodD, sd * 0.55, -0.22, T(t)).rotation.z = sd * 0.25; }
  }
  const G_ = (name) => { const gr = new THREE.Group(); g.add(gr); U.groups[name] = gr; return gr; };
  // part 0 / 1: the oars, resting in their oarlocks; they swing while rowing (updateSail)
  const lockT = T_ROW, lockY = topY(T_ROW) + 0.03, lockX = half(T_ROW) + 0.02;
  const oar = (name, sg) => {
    const gr = G_(name); gr.position.set(sg * lockX, lockY, T(lockT) + 0.05);
    add(cyl(0.032, 2.9, 8), woodM, sg * 0.75, 0, 0, gr).rotation.z = Math.PI / 2;     // shaft from the grip (inboard) to the blade (outboard)
    add(box(0.7, 0.035, 0.19), woodL, sg * 2.25, 0, 0, gr);                              // the blade
    add(cyl(0.05, 0.28, 8), woodD, -sg * 0.55, 0, 0, gr).rotation.z = Math.PI / 2;      // the grip
    add(cyl(0.045, 0.1, 8), cord, sg * 0.0, 0, 0, gr).rotation.z = Math.PI / 2;         // the leather where it rubs in the lock
    return gr;
  };
  U.oarL = oar("battery", 1); U.oarR = oar("engine", -1);
  // part 2: the two oarlocks (iron U on a pin, bolted to the gunwale)
  for (const [name, sg] of [["wheels", 1], ["spare", -1]]) {
    const gr = G_(name);
    add(cyl(0.02, 0.2, 6), iron, sg * lockX, lockY + 0.02, T(lockT) + 0.05, gr);
    add(new THREE.TorusGeometry(0.075, 0.015, 6, 12, Math.PI), iron, sg * lockX, lockY + 0.17, T(lockT) + 0.05, gr).rotation.y = Math.PI / 2;
    add(box(0.1, 0.03, 0.14), iron, sg * lockX, lockY - 0.01, T(lockT) + 0.05, gr);
  }
  // part 3: the hull planks (the whole planking: until it is found you only see the ribs)
  { const gr = G_("fuel"); if (!built) gr.add(hull); }
  // part 4: the keel beam, along the bottom
  { const gr = G_("starter"); if (!built) for (let i = 0; i < 8; i++) { const t0 = i / 8, t1 = (i + 1) / 8, a = T(t0), b = T(t1), y0 = keelY(t0) - 0.02, y1 = keelY(t1) - 0.02; const seg = add(box(0.14, 0.12, Math.hypot(b - a, y1 - y0) + 0.02), woodD, 0, (y0 + y1) / 2, (a + b) / 2, gr); seg.rotation.x = -Math.atan2(y1 - y0, b - a); } }
  // part 5: the mooring rope: coiled on the floor at the bow, one end made fast to the stem
  { const gr = G_("plugs"); for (let i = 0; i < 3; i++) add(new THREE.TorusGeometry(0.2 - i * 0.015, 0.04, 6, 16), cord, 0.15, keelY(0.85) + 0.18 + i * 0.07, T(0.85), gr).rotation.x = Math.PI / 2; add(cyl(0.025, 0.7, 6), cord, 0.15, keelY(0.9) + 0.45, T(0.96), gr).rotation.x = 0.6; }
  // part 6: the seat plank (the rower's thwart)
  { const gr = G_("steering"); thwartAt(T_ROW, gr); U.seat = { t: T_ROW, y: topY(T_ROW) - 0.34 + 0.05, z: T(T_ROW) }; }
  // part 7: the caulking kit: a mallet and a wad of oakum at the stern
  { const gr = G_("toolkit"); add(cyl(0.022, 0.4, 6), woodM, -0.25, keelY(0.15) + 0.12, T(0.15), gr).rotation.set(0, 0.5, Math.PI / 2.6); add(box(0.12, 0.12, 0.09), woodD, -0.42, keelY(0.15) + 0.22, T(0.15) + 0.04, gr); add(new THREE.IcosahedronGeometry(0.1, 0), M(0xc9b88a, 1), -0.05, keelY(0.15) + 0.12, T(0.12), gr); }
  // the can of pitch (found in the cave): a tar bucket with a brush
  { const gr = G_("can"); add(cyl(0.16, 0.26, 12), tar, 0.45, keelY(0.2) + 0.18, T(0.18), gr); add(new THREE.TorusGeometry(0.155, 0.014, 5, 12), iron, 0.45, keelY(0.2) + 0.32, T(0.18), gr).rotation.x = Math.PI / 2; add(cyl(0.012, 0.35, 5), woodM, 0.5, keelY(0.2) + 0.42, T(0.18), gr).rotation.z = 0.5; }
  if (built) for (const k in U.groups) U.groups[k].visible = true; else for (const k in U.groups) U.groups[k].visible = false;
  g.userData.car = U; // same slot as the car: refreshCarParts() and the drive code read it
  g.rotation.order = "YXZ";
  return g;
}
// the sea route: open water out to a different land. g sits at the world origin so its pieces use world coordinates.
function buildSeaRoute(pos) {
  const S = B.vehicle.sea, dir = new THREE.Vector3(pos.x, 0, pos.z);
  if (dir.lengthSq() < 0.01) dir.set(0, 0, 1); else dir.normalize();
  const g = new THREE.Group(), R = S.landRadius;
  const center = new THREE.Vector3(pos.x + dir.x * S.distance, 0, pos.z + dir.z * S.distance);
  // the ocean plane stops 350 m from the middle: more sea out beyond it (the far island is out there)
  const ring = new THREE.Mesh(new THREE.RingGeometry(330, 1100, 72, 1), new THREE.MeshStandardMaterial({ color: 0x1c5c86, transparent: true, opacity: 0.88, roughness: 0.35 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = -0.37; g.add(ring);
  const pier = buildHarborIsland(g, center, R, dir);
  // snow drifting down over the far island (a few hundred points, only moved while you are near)
  const N = 240, sp = new Float32Array(N * 3), sv = new Float32Array(N), spread = R * 1.4, top = 28;
  for (let i = 0; i < N; i++) { sp[i * 3] = center.x + (Math.random() * 2 - 1) * spread; sp[i * 3 + 1] = Math.random() * top; sp[i * 3 + 2] = center.z + (Math.random() * 2 - 1) * spread; sv[i] = 1.1 + Math.random() * 1.4; }
  const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(sp, 3));
  const snowPts = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 0.4, transparent: true, opacity: 0.85, depthWrite: false })); snowPts.frustumCulled = false; g.add(snowPts);
  // the foam / waterline under the boat: a soft white oval that follows it; and rings that spread from the oars
  const cv = document.createElement("canvas"); cv.width = 64; cv.height = 128; { const c2 = cv.getContext("2d"), gr = c2.createRadialGradient(32, 64, 6, 32, 64, 62); gr.addColorStop(0, "rgba(255,255,255,0.0)"); gr.addColorStop(0.55, "rgba(255,255,255,0.55)"); gr.addColorStop(1, "rgba(255,255,255,0)"); c2.fillStyle = gr; c2.fillRect(0, 0, 64, 128); }
  const foamG = new THREE.Group(), foam = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 9.2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, opacity: 0, depthWrite: false })); foam.rotation.x = -Math.PI / 2; foamG.add(foam); foamG.position.y = -0.33; foamG.visible = false; g.add(foamG);
  const ripples = []; for (let i = 0; i < 6; i++) { const r = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.7, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })); r.rotation.x = -Math.PI / 2; r.visible = false; g.add(r); ripples.push({ mesh: r, age: 9 }); }
  scene.add(g);
  return { group: g, sea: true, dir, start: pos.clone(), center, radius: R, length: S.distance, pierTip: pier.tip, land: pier.land, sweep: pier.sweep, snow: { pts: snowPts, pos: sp, vel: sv, N, c: center, spread, top }, foamG, foam, ripples, rippleAt: 0 };
}
// the far island: snow, dark rock, pines, a red and white lighthouse and a wooden pier on the side you arrive from. Nothing like the palm island.
function buildHarborIsland(g, c, R, dir) {
  const M = (col, r = 1) => new THREE.MeshStandardMaterial({ color: col, roughness: r, flatShading: true });
  const snow = M(0xe9eff5), rockD = M(0x58636f), rockL = M(0x8793a0), pine = M(0x2a5a48), wood = M(0x6b4a2f), plank = M(0x8a6a44), red = M(0xc4372b), white = M(0xf1ede2), ice = M(0xbfe3f2, 0.4);
  const add = (geo, mat, x, y, z, parent) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; (parent || g).add(o); return o; };
  let sd = 4177; const rr = () => ((sd = (Math.imul(sd, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
  const side = new THREE.Vector3(-dir.z, 0, dir.x); // across the route
  add(new THREE.CylinderGeometry(R * 1.05, R * 1.3, 5, 36), rockD, c.x, -2.9, c.z);          // dark rock under the waterline
  add(new THREE.CylinderGeometry(R * 0.9, R * 1.04, 2.4, 36), snow, c.x, 0.1, c.z);          // the snowy shore, top at y = 1.3
  const hill = add(new THREE.ConeGeometry(R * 0.55, 11, 7), rockL, c.x + dir.x * R * 0.25, 6.5, c.z + dir.z * R * 0.25); hill.rotation.y = 0.4;
  add(new THREE.ConeGeometry(R * 0.28, 4.2, 7), snow, c.x + dir.x * R * 0.25, 10.4, c.z + dir.z * R * 0.25).rotation.y = 0.4; // snow cap
  for (let i = 0; i < 26; i++) { // pines with snow on top, everywhere except the landing side
    const a = rr() * Math.PI * 2, rad = R * (0.25 + rr() * 0.62), x = c.x + Math.cos(a) * rad, z = c.z + Math.sin(a) * rad;
    if ((x - c.x) * -dir.x + (z - c.z) * -dir.z > R * 0.45) continue; // keep the approach side open
    const h = 3.2 + rr() * 2.6;
    add(new THREE.CylinderGeometry(0.14, 0.2, 1.2, 6), wood, x, 1.9, z);
    add(new THREE.ConeGeometry(1.25, h, 7), pine, x, 1.4 + h / 2 + 0.6, z);
    add(new THREE.ConeGeometry(0.75, h * 0.45, 7), snow, x, 1.4 + h + 0.35, z);
  }
  for (let i = 0; i < 12; i++) { const a = rr() * Math.PI * 2, rad = R * (0.35 + rr() * 0.6); add(new THREE.IcosahedronGeometry(0.6 + rr() * 1.1, 0), i % 3 ? rockL : ice, c.x + Math.cos(a) * rad, 1.5, c.z + Math.sin(a) * rad).rotation.set(i, i * 2, 0); } // rocks and ice
  // the lighthouse, on the left of the landing as you arrive
  const lx = c.x + side.x * R * 0.42 - dir.x * R * 0.2, lz = c.z + side.z * R * 0.42 - dir.z * R * 0.2;
  for (let i = 0; i < 6; i++) add(new THREE.CylinderGeometry(1.45 - i * 0.1, 1.55 - i * 0.1, 2.4, 14), i % 2 ? white : red, lx, 2.5 + i * 2.4, lz);
  add(new THREE.CylinderGeometry(1.7, 1.55, 0.4, 14), rockD, lx, 2.5 + 6 * 2.4 - 0.9, lz);
  const lamp = add(new THREE.SphereGeometry(0.9, 12, 10), new THREE.MeshBasicMaterial({ color: 0xfff1c0 }), lx, 2.5 + 6 * 2.4 + 0.4, lz);
  add(new THREE.ConeGeometry(1.3, 1.2, 12), red, lx, 2.5 + 6 * 2.4 + 1.8, lz);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 80, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  beam.position.set(lx, 40, lz); g.add(beam); // a light you can see from the beach
  const sweep = new THREE.Group(); sweep.position.set(lx, 2.5 + 6 * 2.4 + 0.4, lz); g.add(sweep); // the lamp's two arms of light, turning (updateSeaRoute)
  for (const sgn of [1, -1]) { const arm = new THREE.Mesh(new THREE.PlaneGeometry(70, 2.6), new THREE.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })); arm.rotation.x = -Math.PI / 2; arm.position.x = sgn * 35; sweep.add(arm); }
  // the pier: planks and posts reaching out to sea on the side the boat comes from
  const land = new THREE.Vector3(c.x - dir.x * (R * 0.95), 0, c.z - dir.z * (R * 0.95)), tip = new THREE.Vector3(c.x - dir.x * (R + 14), 0, c.z - dir.z * (R + 14));
  const len = land.distanceTo(tip) + 6, mid = land.clone().add(tip).multiplyScalar(0.5), yaw = Math.atan2(dir.x, dir.z);
  const pierG = new THREE.Group(); pierG.position.set(mid.x, 0, mid.z); pierG.rotation.y = yaw; g.add(pierG);
  add(new THREE.BoxGeometry(3.2, 0.25, len), plank, 0, 0.55, 0, pierG);
  for (let z = -len / 2 + 1; z <= len / 2; z += 3.2) for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.28, 3.4, 0.28), wood, s * 1.5, -0.6, z, pierG);
    if (((z + len) | 0) % 2 === 0) { add(new THREE.BoxGeometry(0.1, 1.6, 0.1), wood, s * 1.5, 1.7, z, pierG); add(new THREE.SphereGeometry(0.18, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe2a0 }), s * 1.5, 2.6, z, pierG); }
  }
  return { tip: new THREE.Vector3(tip.x, 0, tip.z), land, sweep };
}
// the sea route's own life: the lighthouse lamp turns, snow falls on the far island, rings from the oars spread and fade
function updateSeaRoute(dt) {
  const br = boatSpot && boatSpot.bridge; if (!br || !br.sea) return;
  const now = performance.now() / 1000;
  if (br.sweep) br.sweep.rotation.y = now * 0.7;
  for (const r of br.ripples) { if (r.age > 4) continue; r.age += dt; const u = r.age / 1.4; if (u >= 1) { r.mesh.visible = false; r.age = 9; continue; } r.mesh.scale.setScalar(1 + u * 5); r.mesh.material.opacity = (1 - u) * 0.55; }
  const near = camera.position.distanceTo(br.center) < 330;
  if (near) { // snow only moves while you can see the island
    const sn = br.snow, p = sn.pos;
    for (let i = 0; i < sn.N; i++) {
      p[i * 3 + 1] -= sn.vel[i] * dt; p[i * 3] += Math.sin(now * 0.8 + i) * 0.35 * dt;
      if (p[i * 3 + 1] < 0) { p[i * 3 + 1] = sn.top; p[i * 3] = sn.c.x + (Math.random() * 2 - 1) * sn.spread; p[i * 3 + 2] = sn.c.z + (Math.random() * 2 - 1) * sn.spread; }
    }
    sn.pts.geometry.attributes.position.needsUpdate = true;
  }
  br.foamG.visible = !!G.driving && br.foamG.visible;
}
// rowing: W / S pull forward / back on the oars, A / D turn. The boat is free on the water; the island's shore and the far island stop it.
function startSail(br) {
  const sp = boatSpot.pos;
  let wx = sp.x, wz = sp.z; // the first point out in deep water, straight out from the boat
  for (let i = 0; i < 90; i++) { wx = sp.x + br.dir.x * i; wz = sp.z + br.dir.z * i; if (islandHeight(wx, wz) < -0.65) break; }
  Object.assign(DRV, { sail: true, x: sp.x, z: sp.z, h: Math.atan2(br.dir.x, br.dir.z), launchT: 0, launchFrom: { x: sp.x, z: sp.z }, launchTo: { x: wx, z: wz }, wake: 0, hintAt: 0, rollK: 0, row: 0, rowAmt: 0, lastCatch: 0 });
  G.rowPose = { phase: 0, amt: 0 };
  if (player) player.visible = !(G.view && G.view.dead); // you sit on the middle seat and row (a fallen player watching the ending has no avatar in the boat)
  sfxBuild();
}
function updateSail(dt, br) {
  const S = B.vehicle.sea, V = S, k = G.keys, boat = boatSpot.boat, U = boat.userData.car, tNow = performance.now() / 1000;
  let fwd = k["w"] || k["arrowup"], back = k["s"] || k["arrowdown"], steer = (k["d"] || k["arrowright"] ? 1 : 0) - (k["a"] || k["arrowleft"] ? 1 : 0);
  if (isTouch) { if (-joystickVec.y > 0.3) fwd = true; if (-joystickVec.y < -0.3) back = true; if (Math.abs(joystickVec.x) > 0.2) steer = Math.sign(joystickVec.x); }
  const waiting = driveWaiting(); if (waiting) { fwd = false; back = false; steer = 0; } // co-op: the boat waits on the beach for the friend
  if (!waiting && crowd.on && performance.now() - crowd.t0 < CINE_HOLD_MS + CINE_SWEEP_MS * 0.6) { fwd = true; back = false; steer = 0; } // the cinematic: the boat rows itself straight out to sea while the camera shows the horde on the shore
  const toTip = Math.hypot(br.pierTip.x - DRV.x, br.pierTip.z - DRV.z);
  const launching = DRV.launchT < S.launchSecs;
  const arriving = !DRV.done && !launching && toTip < 16; // close to the pier: you ship the oars and glide in
  if (launching && waiting) { /* still on the beach */ } else if (launching) { // the boat slides down the beach into the water
    DRV.launchT += dt; const u = Math.min(1, DRV.launchT / S.launchSecs), e = u * u * (3 - 2 * u);
    DRV.x = DRV.launchFrom.x + (DRV.launchTo.x - DRV.launchFrom.x) * e; DRV.z = DRV.launchFrom.z + (DRV.launchTo.z - DRV.launchFrom.z) * e; DRV.v = 1.5 + 2.5 * e;
    if (u > 0.55 && DRV.launchT - dt <= S.launchSecs * 0.55) playNoiseBurst({ duration: 0.6, filterType: "lowpass", freq: 1400, q: 0.5, gain: 0.3 });
  } else {
    if (arriving) { fwd = false; back = false; steer = 0; DRV.v = Math.max(0, DRV.v - 1.6 * dt); }
    if (fwd) DRV.v += V.accel * dt; else if (back) DRV.v -= V.brake * dt; else DRV.v -= Math.sign(DRV.v) * Math.min(Math.abs(DRV.v), 0.7 * dt); // the water drags a little
    DRV.v = THREE.MathUtils.clamp(DRV.v, -2.2, V.maxSpeed);
    DRV.h -= steer * V.turn * THREE.MathUtils.clamp(0.35 + Math.abs(DRV.v) / 3, 0, 1) * dt; // D = right = a smaller heading (+Z is forward, +X is to the left); you can turn on the spot with one oar
    const px = DRV.x, pz = DRV.z;
    DRV.x += Math.sin(DRV.h) * DRV.v * dt; DRV.z += Math.cos(DRV.h) * DRV.v * dt;
    const now = performance.now(), say = (t) => { if (now > DRV.hintAt) { DRV.hintAt = now + 2600; showHint(t); sfxDenied(); } };
    if (islandHeight(DRV.x, DRV.z) > -0.55) { DRV.x = px; DRV.z = pz; if (DRV.v > 2) DRV.shake = 0.3; DRV.v = -Math.abs(DRV.v) * 0.3; say(B.vehicle.boatText.land); } // the shore of the home island
    const cx = DRV.x - br.center.x, cz = DRV.z - br.center.z, cd = Math.hypot(cx, cz), lim = br.radius + 3;
    if (cd < lim && toTip > 7) { const nx = cx / (cd || 1), nz = cz / (cd || 1); DRV.x = br.center.x + nx * lim; DRV.z = br.center.z + nz * lim; if (DRV.v > 2) DRV.shake = 0.3; DRV.v *= 0.5; say(B.vehicle.boatText.island); } // the far island's rocks (the pier side stays open)
    const ax = DRV.x - br.start.x, az = DRV.z - br.start.z, along = ax * br.dir.x + az * br.dir.z, side = ax * -br.dir.z + az * br.dir.x;
    if (Math.abs(side) > V.half || along > br.length + br.radius + 90) { // the open sea beyond the route: you are turned back
      const kx = Math.max(-V.half, Math.min(V.half, side)), ka = Math.min(along, br.length + br.radius + 90);
      DRV.x = br.start.x + br.dir.x * ka + -br.dir.z * kx; DRV.z = br.start.z + br.dir.z * ka + br.dir.x * kx; DRV.v *= 0.6; say(B.vehicle.boatText.sea);
    }
  }
  // the stroke: the phase runs while you pull (forwards for W, backwards for S); the oars rest raised otherwise
  const pulling = !launching && !arriving && (fwd || back || Math.abs(steer) > 0);
  DRV.rowAmt += ((pulling ? 1 : 0) - DRV.rowAmt) * Math.min(1, dt * 5);
  if (pulling) DRV.row += dt * Math.PI * 2 * 0.75 * (back && !fwd ? -0.8 : 1);
  const ph = DRV.row, th = 0.5 * Math.cos(ph) * DRV.rowAmt + 0.15 * (1 - DRV.rowAmt), al = (0.22 * Math.sin(ph)) * DRV.rowAmt + 0.14 * (1 - DRV.rowAmt);
  if (U && U.oarL) { U.oarL.rotation.set(0, th, al); U.oarR.rotation.set(0, -th, -al); }
  if (pulling) {
    const c = Math.floor((ph - Math.PI / 2) / (Math.PI * 2)); if (c !== DRV.lastCatch) {
      DRV.lastCatch = c; // the blades dip: a splash and a creak
      playNoiseBurst({ duration: 0.22, filterType: "lowpass", freq: 900, q: 0.5, gain: 0.14 });
      playTone({ freq: 190, type: "sawtooth", duration: 0.16, gain: 0.045, slideTo: 140 }); // the oarlock creaks
      { const cs2 = Math.cos(DRV.h), sn2 = Math.sin(DRV.h); for (const sg2 of [1, -1]) { const rp = br.ripples.reduce((a, b) => (b.age > a.age ? b : a)); rp.age = 0; rp.mesh.position.set(DRV.x + (-cs2 * sg2) * 2.4, -0.32, DRV.z + (sn2 * sg2) * 2.4); rp.mesh.visible = true; } } // a ring spreads from each blade
      const cs = Math.cos(DRV.h), sn = Math.sin(DRV.h); for (const sg of [1, -1]) burst(DRV.x + (-cs * sg) * 2.3 + sn * -0.3, -0.3, DRV.z + (sn * sg) * 2.3 + cs * -0.3, 0xdff6ff, 2);
    }
  }
  const rollTo = launching ? 0 : -steer * 0.07 * THREE.MathUtils.clamp(0.4 + DRV.v / V.maxSpeed, 0, 1);
  DRV.rollK += (rollTo - DRV.rollK) * Math.min(1, dt * 2.5);
  poseBoat(dt, br, launching, toTip, true);
  if (G.rideRole === "driver" && pairOn()) { // co-op: tell the passenger where the boat is and how the oars move (about ten times a second)
    const nowS = performance.now();
    if (nowS - (DRV.snapAt || 0) > 90) { DRV.snapAt = nowS; sendEvt("car", { t: "s", x: +DRV.x.toFixed(2), z: +DRV.z.toFixed(2), h: +DRV.h.toFixed(3), v: +DRV.v.toFixed(2), ra: +DRV.rowAmt.toFixed(2), rk: +DRV.rollK.toFixed(3), lt: +DRV.launchT.toFixed(2), d: DRV.done ? 1 : 0 }); }
  }
  if (!DRV.done && !launching && toTip < S.mooredAt && DRV.v <= 0.5) finishEscape(); // tied up at the pier: you made it
}
function swingOars() { // the oars at the stroke DRV.row / DRV.rowAmt (the passenger's screen: the same swing as the rower's)
  const U = boatSpot.boat.userData.car, ph = DRV.row, th = 0.5 * Math.cos(ph) * DRV.rowAmt + 0.15 * (1 - DRV.rowAmt), al = (0.22 * Math.sin(ph)) * DRV.rowAmt + 0.14 * (1 - DRV.rowAmt);
  if (U && U.oarL) { U.oarL.rotation.set(0, th, al); U.oarR.rotation.set(0, -th, -al); }
}
// The boat on the water, the oars' foam and the chase camera for the current DRV (the rower's own numbers, or the rower's numbers as the passenger gets them). driver: false = the passenger on the stern thwart.
const _seatV = new THREE.Vector3();
const CINE_HOLD_MS = 5500, CINE_SWEEP_MS = 2800; // the escape cinematic: how long the camera stays on the crowd, then how long it takes to swing round to the boat (the boat rows itself away meanwhile)
function poseBoat(dt, br, launching, toTip, driver) {
  const S = B.vehicle.sea, V = S, boat = boatSpot.boat, U = boat.userData.car, tNow = performance.now() / 1000;
  const sink = -0.73, bob = Math.sin(tNow * 1.5) * 0.06 + Math.sin(tNow * 2.6 + 1) * 0.03;
  const y = launching ? THREE.MathUtils.lerp(boatSpot.pos.y + 0.15, sink, THREE.MathUtils.clamp(DRV.launchT / S.launchSecs * 1.4, 0, 1)) + bob : sink + bob;
  boat.visible = true; boatSpot.frame.visible = false;
  boat.position.set(DRV.x, y, DRV.z);
  { // foam on the water under the hull (stronger when you move), rings from the oars
    const fg = br.foamG; fg.visible = true; fg.position.set(DRV.x, -0.33, DRV.z); fg.rotation.y = DRV.h;
    br.foam.material.opacity = THREE.MathUtils.clamp(0.22 + Math.abs(DRV.v) / V.maxSpeed * 0.5, 0, 0.75);
    const nowS = performance.now();
    if (nowS > (DRV.lapAt || 0)) { DRV.lapAt = nowS + 900 + Math.random() * 800; playNoiseBurst({ duration: 0.9, filterType: "lowpass", freq: 360 + Math.abs(DRV.v) * 30, q: 0.4, gain: 0.035 + Math.abs(DRV.v) / V.maxSpeed * 0.04 }); } // water lapping at the hull
    if (toTip < 190 && nowS > (DRV.gullAt || 0)) { DRV.gullAt = nowS + 8000 + Math.random() * 9000; playTone({ freq: 1500, type: "sine", duration: 0.13, gain: 0.05, slideTo: 1000 }); setTimeout(() => playTone({ freq: 1350, type: "sine", duration: 0.16, gain: 0.045, slideTo: 880 }), 170); } // a gull near the island
  }
  boat.rotation.set(-THREE.MathUtils.clamp(DRV.v / V.maxSpeed, 0, 1) * 0.03 + Math.sin(tNow * 1.7) * 0.012, DRV.h, DRV.rollK + Math.sin(tNow * 1.2) * 0.025);
  const fx_ = Math.sin(DRV.h), fz_ = Math.cos(DRV.h);
  // you: sitting on the middle seat, facing the stern, pulling the oars
  if (player && U && U.seat) {
    const sx = 0, sz = driver ? U.seat.z + 0.02 : -1.1, c = Math.cos(DRV.h), s = Math.sin(DRV.h);
    player.position.set(DRV.x + sx * c + sz * s, y + 0.3, DRV.z - sx * s + sz * c);
    player.rotation.set(0, driver ? DRV.h + Math.PI : DRV.h, 0); // (the rower faces the stern, the passenger faces the bow)
    G.rowPose.phase = DRV.row; G.rowPose.amt = driver ? DRV.rowAmt * 0.8 + 0.2 : 0.2;
    const curTpl = characterTemplates[attachedCharacterKey];
    if (playerMixer && curTpl && curTpl.acts) { setLocomotion(curTpl, "idle", 0); playerMixer.update(dt); updateLocomotionFx(curTpl, dt); applyJumpPose(curTpl, dt); }
    else if (playerMixer) playerMixer.update(dt);
    if (curTpl) { // sit exactly on the thwart whatever the body's size: the hips (the pelvis bone) are put on the seat plank, the feet follow from the sitting pose
      const hips = curTpl.hipsBone || (curTpl.hipsBone = (() => { let f = null; curTpl.scene.traverse((o) => { if (!f && /Hips$/.test(o.name)) f = o; }); return f; })());
      if (hips) { player.updateMatrixWorld(true); hips.getWorldPosition(_seatV); player.position.y += boat.position.y + U.seat.y + 0.04 - _seatV.y; }
    }
  }
  DRV.wake -= dt; if (DRV.wake <= 0 && Math.abs(DRV.v) > 1.0) { DRV.wake = 0.12; burst(DRV.x - fx_ * 2.9, -0.3, DRV.z - fz_ * 2.9, 0xdff6ff, 1); if (DRV.v > 4.5) burst(DRV.x + fx_ * 2.9, -0.3, DRV.z + fz_ * 2.9, 0xffffff, 1); } // the wake and a little bow spray
  if (!crowd.on && !G.driveWait) spawnEscapeCrowd(br); // the moment the boat sets off (not while it waits for the friend) every zombie, creature and the Warden crowd the beach behind it
  { // the cinematic: first the camera shows the whole horde on the shore (a slow push in, then up to the Warden at the back), then it sweeps round to the rower and follows the boat out to sea
    const ms = performance.now() - crowd.t0, L = THREE.MathUtils.lerp;
    const a = crowd.on ? 1 - easeK(THREE.MathUtils.clamp((ms - CINE_HOLD_MS) / CINE_SWEEP_MS, 0, 1)) : 0; // a = 1: the crowd shot, 0: the chase camera
    const cx = DRV.x - fx_ * 9.5, cy = y + 4.0 + Math.sin(tNow * 1.1) * 0.05, cz = DRV.z - fz_ * 9.5, lx = DRV.x + fx_ * 6, ly = y + 1.2, lz = DRV.z + fz_ * 6;
    if (a > 0) {
      const push = easeK(THREE.MathUtils.clamp(ms / CINE_HOLD_MS, 0, 1)), look = easeK(THREE.MathUtils.clamp((ms - 1600) / 2600, 0, 1)); // push: the dolly towards the crowd; look: from the front rows up to the Warden
      const ax = L(crowd.camA.x, crowd.camB.x, push), ay = L(crowd.camA.y, crowd.camB.y, push), az = L(crowd.camA.z, crowd.camB.z, push);
      const tx = L(crowd.cx, crowd.wx, look), ty = L(crowd.cy, crowd.wy, look), tz = L(crowd.cz, crowd.wz, look);
      camera.position.set(L(cx, ax, a), L(cy, ay, a), L(cz, az, a)); camera.lookAt(L(lx, tx, a), L(ly, ty, a), L(lz, tz, a));
    } else { camera.position.set(cx, cy, cz); camera.lookAt(lx, ly, lz); }
  }
  updateEscapeCrowd(dt, boat.position);
  camera.rotateZ(Math.sin(tNow * 0.9) * 0.01 + DRV.rollK * 0.4); // a slight sway with the swell
  if (DRV.shake > 0) { DRV.shake = Math.max(0, DRV.shake - dt); const a = DRV.shake * 1.0; camera.position.x += (Math.random() - 0.5) * a; camera.position.y += (Math.random() - 0.5) * a; }
  const fov = 62 + Math.abs(DRV.v) * 0.3; if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix(); }
}
// driving out: W / S accelerate and brake, A / D steer, along the causeway to the gate
const DRV = { s: 0, lat: 0, v: 0, yawOff: 0, done: false, nextSnd: 0, fov: 62, shake: 0 };
// The friend has fallen: they escape too, only if their body is brought to the vehicle (carried to it, or lying beside it). → "carried" | "near" | "" (not yet)
function bodyAtVehicle() {
  if (!boatSpot || !pairOn() || !G.partner || !G.partner.dead) return "";
  const fid = G.partner.id, c = G.corpses && G.corpses[fid];
  if (G.carry && G.carry.carrier === G.you && G.carry.body === fid) return "carried";
  return c && Math.hypot(c.x - boatSpot.pos.x, c.z - boatSpot.pos.z) < 7 ? "near" : "";
}
function startDrive() {
  if (!boatSpot || !boatSpot.bridge || G.escaping) return;
  if (pairOn() && G.partner && G.partner.dead && !G.bodyAboard) {
    const at = bodyAtVehicle(), carried = at === "carried";
    if (at) { G.bodyAboard = true; if (carried) dropBody(); showHint(friendName() + " is aboard. " + vehicleText("drive")); }
    else { showHint("Go and carry your friend (" + friendName() + "): you cannot escape without him or her. Go to their body and press E, bring them to the " + (isBoatMap() ? "boat" : "car") + ", then sit."); sfxDenied(); return; }
  }
  G.seatedAt = performance.now(); G.escaping = true; G.driving = true; Object.assign(DRV, { s: 0, lat: 0, v: 0, yawOff: 0, done: false, nextSnd: 0, fov: camera.fov, shake: 0, intro: null });
  if (player) player.visible = false; if (boatSpot.pillar) boatSpot.pillar.visible = false; // the exit light would blind the camera
  showHint(vehicleText("drive") + " (Press E to get out again.)"); sfxBuild();
  if (boatSpot.bridge.sea) startSail(boatSpot.bridge);
  if (pairOn()) { // co-op: I am the driver; the car (boat) waits for the friend to get in (if they are around) so they are not left behind
    G.rideRole = "driver"; G.friendSeated = false; G.rideTgt = null; DRV.snapAt = 0;
    sendEvt("car", { t: "d", b: G.bodyAboard ? 1 : 0 });
    // the friend is NOT put in the seat: however far away they are, they walk to the car and press E themselves (then they are seated, here and on their screen). The car waits for them.
    if (partnerPos()) { G.driveWait = { until: performance.now() + 240000, hintAt: 0 }; showHint("Waiting for your friend: they walk to the " + (isBoatMap() ? "boat" : "car") + " and press E..."); }
  }
}
function driveWaiting() { // co-op: true while the vehicle holds for the friend: they must get in the passenger seat first, however long it takes (nobody escapes alone); only a friend who has left the game is not waited for
  const nowW = performance.now(), what = isBoatMap() ? "boat" : "car";
  if (pairOn() && DRV.s < 1 && G.partner && G.partner.dead && !G.bodyAboard) { if (nowW > (G.deadWaitAt || 0)) { G.deadWaitAt = nowW + 5000; showHint(friendName() + " has fallen: press E to get out, carry them to the " + what + ", then drive. You can only escape together."); } return true; }
  if (!G.driveWait) return false;
  if (G.friendSeated || !partnerPos()) { const seated = G.friendSeated; G.driveWait = null; showHint(seated ? "Your friend is seated. " + vehicleText("drive") : vehicleText("drive")); return false; }
  if (nowW > (G.driveWait.callAt || 0)) { G.driveWait.callAt = nowW + 2000; sendEvt("car", { t: "d", b: G.bodyAboard ? 1 : 0 }); } // (asked again every two seconds: a friend who comes near is seated at once)
  if (nowW > G.driveWait.hintAt) { G.driveWait.hintAt = nowW + 5000; showHint("Waiting for your friend to get in the " + what + " (they walk to it and press E). You can only escape together."); }
  return true;
}
function updateDrive(dt) {
  const br = boatSpot && boatSpot.bridge; if (!br) { G.escaping = false; G.driving = false; return; }
  if (br.sea) return updateSail(dt, br); // the boat: open water instead of the causeway
  const V = B.vehicle, k = G.keys, car = boatSpot.boat, d = br.dir;
  let fwd = k["w"] || k["arrowup"], back = k["s"] || k["arrowdown"], steer = (k["d"] || k["arrowright"] ? 1 : 0) - (k["a"] || k["arrowleft"] ? 1 : 0);
  if (isTouch) { if (-joystickVec.y > 0.3) fwd = true; if (-joystickVec.y < -0.3) back = true; if (Math.abs(joystickVec.x) > 0.2) steer = Math.sign(joystickVec.x); }
  const waiting = driveWaiting();
  if (waiting) { fwd = false; back = false; steer = 0; } // co-op: the car waits for the friend
  if (!waiting && !G.introSeen && !DRV.intro && !br.sea && DRV.s >= INTRO_AT) startDriveIntro(br, DRV.s); // you are driving: out on the causeway the car brakes and the camera shows the horde on the road behind you
  if (DRV.intro) { fwd = false; back = false; steer = 0; }
  const arriving = DRV.s >= br.landS; // on the safe island: the car brakes by itself and the game ends when it has stopped
  if (arriving) { fwd = false; back = false; steer = 0; DRV.v = Math.max(0, DRV.v - 10 * dt); }
  if (fwd) DRV.v += V.accel * dt; else if (back) DRV.v -= V.brake * dt; else DRV.v -= Math.sign(DRV.v) * Math.min(Math.abs(DRV.v), 3 * dt);
  DRV.v = THREE.MathUtils.clamp(DRV.v, -4, V.maxSpeed);
  if (DRV.intro) DRV.v += Math.sign(INTRO_CRUISE - DRV.v) * Math.min(Math.abs(INTRO_CRUISE - DRV.v), 7 * dt); // the scene: the car does not stop: it eases to a steady cruise and drives straight on while the camera looks at the horde
  const lim = br.width / 2 - 1.25; DRV.lat = THREE.MathUtils.clamp(DRV.lat + steer * THREE.MathUtils.clamp(DRV.v / 6, 0, 1) * V.steer * dt, -lim, lim);
  DRV.yawOff += (steer * 0.2 * THREE.MathUtils.clamp(DRV.v / 8, 0, 1) - DRV.yawOff) * Math.min(1, dt * 5);
  DRV.s = Math.max(0, DRV.s + DRV.v * dt);
  const wall = br.wall, front = 2.4; // the car's nose is about 2.4 m ahead of its centre
  if (!wall.broken && DRV.s + front >= wall.z - wall.bd / 2) {
    if (DRV.v >= V.breakSpeed) breakBarrier(br);
    else { // too slow: it stops against the wall
      DRV.s = wall.z - wall.bd / 2 - front; if (DRV.v > 0) DRV.v = -1.5;
      const nowH = performance.now(); if (nowH > wall.hintAt) { wall.hintAt = nowH + 2500; showHint(V.text.wall); sfxDenied(); }
    }
  }
  updateBarrierDebris(wall, dt);
  poseCar(br, dt);
  if (!carEng && !DRV.done) startCarEngine(); carEngineUpdate(THREE.MathUtils.clamp(Math.abs(DRV.v) / V.maxSpeed, 0, 1)); // (it idles while the scene plays)
  if (DRV.intro) updateDriveIntro(dt, br);
  if (G.rideRole === "driver" && pairOn()) { // co-op: tell the passenger where the car is (about ten times a second); the same few numbers put the car and the camera in the same place on their screen
    const nowS = performance.now();
    if (nowS - (DRV.snapAt || 0) > 90) { DRV.snapAt = nowS; sendEvt("car", { t: "s", s: +DRV.s.toFixed(2), l: +DRV.lat.toFixed(2), y: +DRV.yawOff.toFixed(3), v: +DRV.v.toFixed(2), w: wall.broken ? 1 : 0, d: DRV.done ? 1 : 0 }); }
  }
  if (!DRV.done && arriving && DRV.v <= 0.15) finishEscape(); // stopped on safe land: you made it
}
// The scene on the way to the barrier (Whispering Forest, the first time you drive): 40 m out on the causeway, while the car keeps driving (it only eases to a steady speed, it never stops), the camera flies back to show the whole horde, the creatures
// and the Hollow Warden standing on the causeway behind you, growling. It pushes in on the front rows, drops low among the zombies, then looks up at the Warden as it roars, and finally flies back to the car, which has driven on all the while.
// Then you drive on, break through the barrier and reach the safe land; the horde stays on the causeway behind you. Nothing here hunts or counts. In co-op both screens run it (the passenger's from the driver's numbers).
const INTRO_AT = 40, INTRO_SECS = 11.2, INTRO_CRUISE = 10; // metres along the causeway where it starts (the horde then stands on the road behind), the whole scene in seconds, the speed (m/s) the car keeps while it plays
const INTRO_GROWLS = [[1.6, 0.7], [2.6, 0.9], [3.6, 1.1], [4.4, 1.3], [5.0, 1.2], [5.8, 1.4], [6.4, 1.5], [7.6, 2.0], [8.6, 2.4], [9.0, 2.0], [10.2, 1.0]]; // [seconds into the scene, loudness]
function startDriveIntro(br, atS) {
  const sT = typeof atS === "number" ? atS : DRV.s;
  DRV.intro = { t0: performance.now(), sT, br, score: false, gi: 0, cam0: null }; clearEscapeCrowd(); spawnEscapeCrowd(br, true, sT); showHint("They are coming...");
}
function endDriveIntro() {
  DRV.intro = null; G.introSeen = true; stopIntroScore(); // (the horde stays standing on the causeway, turned to the car)
  camera.fov = DRV.fov; camera.updateProjectionMatrix();
  if (G.rideRole === "driver") showHint(vehicleText("drive") + " (Press E to get out again.)");
}
function updateDriveIntro(dt, br) {
  const I = DRV.intro, tau = (performance.now() - I.t0) / 1000;
  if (tau >= INTRO_SECS) { endDriveIntro(); return; }
  const d = br.dir, rx = -d.z, rz = d.x, cy = boatSpot.boat.position.y, cs = DRV.s; // (cs: where the car is right now: it keeps driving the whole time)
  if (!I.cam0) { I.cam0 = camera.position.clone(); I.wp = crowd.list.find((m) => m.type === "w"); }
  const wo = I.wp && I.wp.obj, wp = wo ? wo.position : null, sW = wp ? (wp.x - br.start.x) * d.x + (wp.z - br.start.z) * d.z : I.sT - 40;
  const cf = I.sT - 22 - 8; // the middle of the front rows
  const P = (s, lat, h) => ({ x: br.start.x + d.x * s + rx * lat, y: cy + h, z: br.start.z + d.z * s + rz * lat });
  const wl = wp ? { x: wp.x, y: wp.y + 3.4, z: wp.z } : P(sW, 0, 3.6);
  const KF = [ // seconds, camera, target (the first and the last are the chase view behind the car, wherever it is by then)
    { t: 0, p: { x: I.cam0.x, y: I.cam0.y, z: I.cam0.z }, l: P(cs + 6, DRV.lat, 1.2) },  // the chase view behind the driving car
    { t: 1.8, p: P(cs - 16, 9, 5.5), l: P(cf, 0, 1.5) },                                  // up and back, looking down the road at the horde far behind
    { t: 3.6, p: P(cf + 22, 7, 3.2), l: P(cf - 3, 0, 1.2) },                              // closer, from the side: the whole crowd
    { t: 5.2, p: P(cf + 6, 4.4, 1.6), l: P(cf - 8, 0, 1.2) },                             // pushing in on the front rows
    { t: 6.6, p: P(cf + 2.5, 2.6, 0.9), l: P(cf - 4, 1.0, 1.5) },                         // down among them: the faces of the zombies and the creatures
    { t: 8.0, p: P(sW + 10, 3.2, 1.0), l: wl },                                           // low, and up at the Hollow Warden
    { t: 9.4, p: P(sW + 9, 3.0, 1.0), l: wl },                                            // (it roars)
    { t: INTRO_SECS, p: P(cs - 9, DRV.lat * 1.4, 3.5), l: P(cs + 6, DRV.lat, 1.2) },     // and back to the car, which has driven on all the while
  ];
  let i = 0; while (i < KF.length - 2 && tau > KF[i + 1].t) i++;
  const a = KF[i], b = KF[i + 1], k = easeK(THREE.MathUtils.clamp((tau - a.t) / (b.t - a.t), 0, 1)), L = THREE.MathUtils.lerp;
  camera.position.set(L(a.p.x, b.p.x, k), L(a.p.y, b.p.y, k), L(a.p.z, b.p.z, k));
  const roar = THREE.MathUtils.clamp((tau - 7.6) / 0.6, 0, 1) * (1 - THREE.MathUtils.clamp((tau - 9.6) / 0.8, 0, 1)); // the Warden's roar shakes the shot
  if (roar > 0) { const m = 0.06 * roar; camera.position.x += (Math.random() - 0.5) * m; camera.position.y += (Math.random() - 0.5) * m; camera.position.z += (Math.random() - 0.5) * m; }
  camera.lookAt(L(a.l.x, b.l.x, k), L(a.l.y, b.l.y, k), L(a.l.z, b.l.z, k));
  const fov = 62 - 13 * Math.sin(Math.PI * THREE.MathUtils.clamp(tau / INTRO_SECS, 0, 1)); if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); } // a tighter lens in the middle of the scene
  if (!I.score && tau > 1.0) { I.score = true; sfxIntroScore(); } // (the score's big low hit lands 6.6 s in: that is the Warden shot, 7.6 s into the scene)
  while (I.gi < INTRO_GROWLS.length && tau >= INTRO_GROWLS[I.gi][0]) { const g = INTRO_GROWLS[I.gi++]; sfxGrowl(g[1]); setTimeout(() => sfxGrowl(g[1] * 0.8), 170); if (g[1] >= 2) setTimeout(() => playTone({ freq: 52, type: "sawtooth", duration: 1.1, gain: 0.3, slideTo: 30 }), 60); }
}
// The car and the chase camera for the current DRV (s: how far along the causeway, lat: sideways, yawOff: the turn of the nose, v: speed). The driver's own numbers, or the driver's numbers as the passenger gets them.
function poseCar(br, dt) {
  const car = boatSpot.boat, d = br.dir;
  const rx = -d.z, rz = d.x, x = br.start.x + d.x * DRV.s + rx * DRV.lat, z = br.start.z + d.z * DRV.s + rz * DRV.lat;
  const bump = Math.sin(performance.now() / 1000 * 22) * 0.015 * THREE.MathUtils.clamp(DRV.v / 10, 0, 1), y = (DRV.s > br.length - 8 ? 0.6 : Math.max(0.45, islandHeight(x, z))) + bump; // the road is flat; on the beach follow the ground; the safe island is a little higher
  car.visible = true; boatSpot.frame.visible = false; car.position.set(x, y, z); car.rotation.y = Math.atan2(d.x, d.z) + DRV.yawOff;
  for (const w of car.userData.car.wheelSpin) w.rotation.x += DRV.v * dt / 0.43;
  if (player && G.view && G.view.dead) player.visible = false; // (a fallen player watching the ending: only the camera is in the car)
  else if (player) { const st = carSeatPose(G.rideRole === "passenger" ? -1 : 1); if (st) { player.visible = true; player.position.set(st.x, st.y, st.z); player.rotation.set(0, st.yaw, 0); } } // you are seen in your seat too: the driver at the wheel, the passenger on the right (in every mode)
  { // the chase camera; once the barrier is down and the crowd stands behind, it swings round in front of the car and looks back at them
    const k = crowd.on && !crowd.scene ? easeK(THREE.MathUtils.clamp((performance.now() - crowd.t0 - 700) / 1600, 0, 1)) : 0, L = THREE.MathUtils.lerp;
    const cx = x - d.x * 9 + rx * DRV.lat * 0.4, cy = y + 3.5, cz = z - d.z * 9 + rz * DRV.lat * 0.4, lx = x + d.x * 6, ly = y + 1.2, lz = z + d.z * 6;
    if (k > 0) { camera.position.set(L(cx, x + d.x * 10 + rx * DRV.lat * 0.4, k), L(cy, y + 3.2, k), L(cz, z + d.z * 10 + rz * DRV.lat * 0.4, k)); camera.lookAt(L(lx, crowd.cx, k), L(ly, 2.4, k), L(lz, crowd.cz, k)); }
    else { camera.position.set(cx, cy, cz); camera.lookAt(lx, ly, lz); }
  }
  updateEscapeCrowd(dt, car.position);
  if (DRV.shake > 0) { DRV.shake = Math.max(0, DRV.shake - dt); const a = DRV.shake * 1.1; camera.position.x += (Math.random() - 0.5) * a; camera.position.y += (Math.random() - 0.5) * a; } // the crash shakes the view
  const fov = 62 + Math.abs(DRV.v) * 0.45; if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix(); }
}
// ── Co-op: two players in the escape car ─────────────────────────────────────────────────────────────────────
// The first one to press E drives. The car waits a little for the friend (who is offered "Sit in the passenger seat"); the friend's screen then follows the very same car: the driver tells the numbers
// above ten times a second ("car" / "s"), the barrier breaks on both screens, and both see the ending together (the driver's board_boat ends the run for both). Each avatar sits in its seat on the other's screen.
var rideBanner = document.createElement("div"); rideBanner.id = "rideBanner";
rideBanner.style.cssText = "position:fixed;left:50%;bottom:12%;transform:translateX(-50%);padding:10px 22px;border-radius:12px;background:rgba(10,14,12,.72);border:1px solid rgba(200,250,75,.35);color:#e8efe0;font:600 17px/1.3 ui-sans-serif,system-ui,sans-serif;z-index:30;pointer-events:none;display:none;text-align:center";
document.body.appendChild(rideBanner);
function carSeatPose(side) { // side +1: the driver's seat (left; the boat: the rowing thwart), -1: the passenger's (right; the boat: the stern thwart). The avatar sits low so that only the head and shoulders show
  const car = boatSpot && boatSpot.boat; if (!car) return null;
  if (isBoatMap()) { const yaw = car.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw), lz = side > 0 ? 0.22 : -1.1; return { x: car.position.x + lz * s, y: car.position.y - 0.1, z: car.position.z + lz * c, yaw: side > 0 ? yaw + Math.PI : yaw }; }
  const yaw = car.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw), lx = side * 0.45, lz = -0.3;
  return { x: car.position.x + lx * c + lz * s, y: car.position.y + 0.12, z: car.position.z - lx * s + lz * c, yaw };
}
// The game is about two survivors who escape together: a fallen friend (or I, if I have fallen) is seated in the passenger seat once their body has been brought to the vehicle (carried to it: see startDrive); the ride
// and the ending are then the same for both (the fallen one only watches). The body that lay on the ground is not drawn any more, and a body that was being carried is put down first.
function syncDeadSeat(v) {
  const fr = G.partner && G.partner.dead ? G.partner.id : null, want = !!(boatSpot && v.boatBuilt && !v.gameOver && !v.win && pairOn() && G.bodyAboard), mineId = G.you, me = !!v.dead;
  const wantId = want ? (me ? mineId : fr) : null;
  if (wantId === (G.deadSeatedId || null)) return;
  if (G.deadSeatedId) { if (G.deadSeatedId !== G.you) remote.seat(G.deadSeatedId, null); remote.hideBody(G.deadSeatedId, false); G.deadSeatedIdSelf = false; }
  G.deadSeatedId = wantId;
  if (!wantId) return;
  remote.hideBody(wantId, true);
  if (wantId === G.you) G.deadSeatedIdSelf = true; else remote.seat(wantId, () => carSeatPose(-1));
  if (G.carry && G.carry.carrier === G.you && G.carry.body === wantId) dropBody(); // (the carrier puts the body down: the seat is its place now)
}
function seatAvatar(id, side) { if (!id) return; remote.seat(id, () => carSeatPose(side)); (G.seatedIds || (G.seatedIds = [])).push(id); }
function rideCleanup() { G.deadSeatedId = null; stopIntroScore(); clearEscapeCrowd(); for (const id of G.seatedIds || []) remote.seat(id, null); G.seatedIds = []; G.riding = false; G.rideRole = null; G.driveWait = null; G.friendDriving = false; G.friendSeated = false; G.rideTgt = null; if (rideBanner) rideBanner.style.display = "none"; }
const friendInCar = () => pairOn() && !!G.friendDriving && (G.onlineIds || []).length > 1; // the friend is the driver (the car is a car, not the boat of the Lost Civilization)
function startRide() { // the passenger seat
  if (!boatSpot || !boatSpot.bridge || G.escaping || !friendInCar()) return;
  G.seatedAt = performance.now(); G.escaping = true; G.riding = true; G.rideRole = "passenger"; G.rideLast = performance.now();
  Object.assign(DRV, { s: 0, lat: 0, v: 0, yawOff: 0, done: false, nextSnd: 0, fov: camera.fov, shake: 0, snapAt: 0, doneAt: 0, rideInit: false });
  if (player) player.visible = false; if (boatSpot.pillar) boatSpot.pillar.visible = false;
  boatSpot.boat.position.copy(boatSpot.pos); boatSpot.boat.rotation.y = 0;
  if (boatSpot.bridge.sea) startSail(boatSpot.bridge); // the boat: the same start as the rower's (the passenger is seen on the stern thwart)
  seatAvatar(G.driverId, 1);
  rideBanner.textContent = (isBoatMap() ? "You are seated in the boat" : "You are seated in the car") + " (E: get out)"; rideBanner.style.display = "block";
  sendEvt("car", { t: "p" }); sfxBuild();
}
function leaveVehicle() { // co-op: press E in the seat to get out again (the driver tells the passenger "x"; a passenger tells the driver "o")
  if (performance.now() - (G.seatedAt || 0) < 800) return; // (the E that sat you down must not also get you out)
  const what = isBoatMap() ? "boat" : "car";
  if (G.driving) { endDrive(); }
  else { sendEvt("car", { t: "o" }); endRide(); }
  showHint("You got out of the " + what + ". Press E at the " + what + " to get back in.");
}
function endRide(msg) { // the driver left, or went quiet: back on the beach
  const was = G.riding; rideCleanup(); if (was) { endDrive(true); if (msg) showHint(msg); }
}
function updateRideSea(dt, br) { // the passenger in the boat: the rower's numbers (position, heading, oars) as the news comes in
  const S = B.vehicle.sea, T = G.rideTgt, now = performance.now();
  if (T) {
    const k = 1 - Math.exp(-10 * dt), age = Math.min(0.3, (now - T.at) / 1000), px = T.x + Math.sin(T.h) * T.v * age, pz = T.z + Math.cos(T.h) * T.v * age;
    let dh = (T.h - DRV.h) % (Math.PI * 2); if (dh > Math.PI) dh -= Math.PI * 2; else if (dh < -Math.PI) dh += Math.PI * 2;
    if (!DRV.rideInit || Math.hypot(px - DRV.x, pz - DRV.z) > 25) { DRV.x = px; DRV.z = pz; DRV.h = T.h; DRV.rideInit = true; } else { DRV.x += (px - DRV.x) * k; DRV.z += (pz - DRV.z) * k; DRV.h += dh * k; }
    DRV.v += (T.v - DRV.v) * k; DRV.rowAmt += (T.ra - DRV.rowAmt) * k; DRV.rollK += (T.rk - DRV.rollK) * k;
    DRV.launchT = T.lt >= S.launchSecs ? T.lt : DRV.launchT + (T.lt - DRV.launchT) * k;
    if (T.d && !DRV.done) { DRV.done = true; DRV.doneAt = now; showEscapeEnding(); rideBanner.style.display = "none"; }
  }
  DRV.row += dt * Math.PI * 2 * 0.75 * (DRV.rowAmt > 0.08 ? 1 : 0); swingOars(); // the oars keep the rower's stroke
  poseBoat(dt, br, DRV.launchT < S.launchSecs, Math.hypot(br.pierTip.x - DRV.x, br.pierTip.z - DRV.z), false);
  if (DRV.done && now - DRV.doneAt > 9000 && !(G.view && G.view.gameOver)) { const el = document.getElementById("escapeBanner"); if (el) el.classList.remove("show"); document.body.classList.remove("ending"); endRide("Could not finish the escape. Try again."); }
}
function updateRide(dt) {
  const br = boatSpot && boatSpot.bridge, now = performance.now(); if (!br) { endRide(); return; }
  if (br.sea) { if (!DRV.done && now - G.rideLast > 6000) { endRide("Your friend left the boat."); return; } return updateRideSea(dt, br); }
  const T = G.rideTgt, V = B.vehicle;
  if (!DRV.done && now - G.rideLast > 6000) { endRide("Your friend left the car."); return; } // no news from the driver: they are gone
  if (T) {
    const age = Math.min(0.3, (now - T.at) / 1000), pred = T.s + T.v * age, k = 1 - Math.exp(-12 * dt), jump = Math.abs(pred - DRV.s) > 15;
    DRV.s = jump ? pred : DRV.s + (pred - DRV.s) * k; DRV.lat += (T.l - DRV.lat) * k; DRV.yawOff += (T.y - DRV.yawOff) * k; DRV.v += (T.v - DRV.v) * k;
    if (T.w && !br.wall.broken) breakBarrier(br); // the driver hit the barrier: it flies apart here too
    if (T.d && !DRV.done) { DRV.done = true; DRV.doneAt = now; showEscapeEnding(); rideBanner.style.display = "none"; }
  }
  updateBarrierDebris(br.wall, dt);
  poseCar(br, dt);
  if (!G.introSeen && !DRV.intro && !br.sea && DRV.s >= INTRO_AT) startDriveIntro(br, DRV.s); // the passenger sees the same scene, from the driver's numbers
  if (DRV.intro) updateDriveIntro(dt, br);
  if (!carEng && !DRV.done) startCarEngine(); if (!DRV.done) carEngineUpdate(THREE.MathUtils.clamp(Math.abs(DRV.v) / V.maxSpeed, 0, 1));
  if (DRV.done && now - DRV.doneAt > 9000 && !(G.view && G.view.gameOver)) { const el = document.getElementById("escapeBanner"); if (el) el.classList.remove("show"); document.body.classList.remove("ending"); endRide("Could not finish the escape. Try again."); } // the end never came
}
function onCarEvt(from, d) { // the friend's news about the car
  if (!d || typeof d.t !== "string" || !pairOn() || typeof from !== "string") return;
  if (d.t === "d") { // the friend sits down to drive
    if (G.rideRole === "driver") { // both pressed E at once: the one with the smaller id keeps the wheel, the other becomes the passenger
      if (from < G.you && G.driveWait) { endDrive(true); G.friendDriving = true; G.driverId = from; startRide(); }
      return;
    }
    if (d.b) G.bodyAboard = true; // (the driver has brought my body to the vehicle: I sit in it)
    G.friendDriving = true; G.driverId = from; if (!(G.seatedIds || []).includes(from)) seatAvatar(from, 1);
    if (!G.escaping) showHint("Your friend is in the " + (isBoatMap() ? "boat" : "car") + "! Go to it and press E to sit beside them."); // (never seated automatically, however near: you walk to it and press E yourself)
  } else if (d.t === "p") { // the friend took the passenger seat
    G.friendSeated = true;
    if (G.rideRole === "driver") { seatAvatar(from, -1); showHint("Your friend is seated beside you."); }
  } else if (d.t === "s") { // where the car is
    const sea = isBoatMap(), nums = sea ? [d.x, d.z, d.h, d.v, d.ra, d.rk, d.lt] : [d.s, d.l, d.y, d.v];
    if (!nums.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 1e5)) return;
    G.rideTgt = sea ? { x: d.x, z: d.z, h: d.h, v: d.v, ra: d.ra, rk: d.rk, lt: d.lt, d: d.d ? 1 : 0, at: performance.now() } : { s: d.s, l: d.l, y: d.y, v: d.v, w: d.w ? 1 : 0, d: d.d ? 1 : 0, at: performance.now() }; G.rideLast = performance.now();
    if (!G.friendDriving) { G.friendDriving = true; G.driverId = from; }
    if (!G.riding && !G.escaping && !G.inCave && (sea ? d.lt > 0.3 : d.s > 0.5) && !(G.view && G.view.gameOver)) startRide(); // (a fallen player, who is only watching, sees the ending too) // the car has left with the friend at the wheel: you are in it, so you see the same ending
  } else if (d.t === "o") { // the passenger got out again: the seat is free, the car waits for them once more
    G.friendSeated = false; for (const id of G.seatedIds || []) if (id === from) remote.seat(id, null); G.seatedIds = (G.seatedIds || []).filter((id) => id !== from);
    if (G.rideRole === "driver") { if (partnerPos()) G.driveWait = { until: performance.now() + 240000, hintAt: 0 }; showHint("Your friend got out of the " + (isBoatMap() ? "boat" : "car") + "."); }
  } else if (d.t === "x") { // the driver got out again
    G.friendDriving = false; G.friendSeated = false;
    for (const id of G.seatedIds || []) remote.seat(id, null); G.seatedIds = [];
    if (G.riding) endRide(isBoatMap() ? "Your friend left the boat." : "Your friend left the car.");
  }
}
function breakBarrier(br) { // the car hits the barrier fast enough: every block flies apart
  const wall = br.wall; wall.broken = true;
  for (const b of wall.bricks) {
    const p = b.mesh.position, sp = Math.max(DRV.v, 12);
    b.vz = sp * (0.7 + Math.random() * 0.6); b.vx = p.x * 1.4 + (Math.random() - 0.5) * 6; b.vy = 3 + Math.random() * 7 + Math.max(0, p.y - 0.45) * 0.8;
    b.sx = (Math.random() - 0.5) * 12; b.sy = (Math.random() - 0.5) * 12; b.sz = (Math.random() - 0.5) * 12;
  }
  for (const c of wall.cracks) c.visible = false;
  DRV.v *= 0.8; DRV.shake = 0.7; pulseHitFlash(0.55, 450);
  playNoiseBurst({ duration: 0.7, filterType: "lowpass", freq: 900, q: 0.6, gain: 0.55 }); playTone({ freq: 140, type: "sawtooth", duration: 0.6, gain: 0.35, slideTo: 40 });
  showHint(B.vehicle.text.crash);
  // (no second look back at the horde when the wall breaks: the scene of the horde plays earlier, out on the causeway)
}
// ── The crowd that watches the car leave ─────────────────────────────────────────────────────────────────────────
// The moment the barrier is down every zombie, creature and the Hollow Warden stand on the road behind the car, turned towards it, growling; the camera swings in front of the car to show them. It is laid out from fixed numbers
// (no dice), so both players in a co-op game see the same crowd in the same places. They are only shown: nothing here hunts, bites or counts.
var crowd = { list: [], on: false, t0: 0, nextGrowl: 0, cx: 0, cz: 0, cy: 1, wx: 0, wy: 3, wz: 0, camA: { x: 0, y: 2, z: 0 }, camB: { x: 0, y: 2, z: 0 }, far: 1e9 };
function easeK(u) { return u * u * (3 - 2 * u); }
function clearEscapeCrowd() { if (!crowd) return; for (const m of crowd.list) if (m.obj.parent) m.obj.parent.remove(m.obj); crowd.list.length = 0; crowd.on = false; crowd.scene = false; }
function spawnEscapeCrowd(br, intro, carS) { // intro: the cinematic scene: the horde stands on the causeway 22 m behind carS (the point the scene is laid out from), the width of the road
  if (crowd.on) return;
  const sea = !!br.sea, d = br.dir, rx = -d.z, rz = d.x, half = sea ? 9 : B.vehicle.bridgeWidth / 2 - 1.4, s0 = intro ? (typeof carS === "number" ? carS : 0) - 22 : sea ? 0 : br.wallS, at = (s, lat) => ({ x: br.start.x + d.x * s + rx * lat, z: br.start.z + d.z * s + rz * lat });
  crowd.on = true; crowd.t0 = performance.now(); crowd.nextGrowl = crowd.t0 + 600;
  crowd.far = sea ? 140 : intro ? 140 : 1e9; crowd.scene = !!intro; // (the growls fade out once the car is far away; the scene keeps the camera behind the car afterwards)
  const kinds = ["walker", "stalker", "runner", "brute", "heavy", "stalker", "walker", "runner"], N = PHONE ? 10 : sea ? 25 : 15, ROAD_Y = 0.47, rows = Math.ceil(N / 5); // (the boat's beach is wide: five rows of them, zombies and creatures)
  const gy = (x, z) => (intro ? Math.max(ROAD_Y, islandHeight(x, z)) : sea ? Math.max(islandHeight(x, z), boatSpot.pos.y - 0.3) : ROAD_Y); // the road is flat; on the beach the crowd stands on the ground
  for (let i = 0; i < N; i++) {
    const row = Math.floor(i / 5), col = i % 5, kind = kinds[i % kinds.length], isC = kind === "stalker" || kind === "brute";
    const lat = THREE.MathUtils.clamp((col - 2) * (half / 2.1) + (row % 2 ? half / 4.2 : 0), -half, half), p = at(s0 - 5 - row * 3.6 - (col % 2) * 0.9, lat), py = gy(p.x, p.z);
    let o, type;
    if (isC) { o = createCreature(kind); type = "c"; o.userData.baseY = py + 0.02; o.userData.bobPhase = i * 1.3; }
    else { o = createZombie(kind, "esc" + i); type = "z"; if (o.userData.bar) o.userData.bar.sprite.visible = false; o.userData.phase = i * 0.9; }
    o.position.set(p.x, py + 0.02, p.z); scene.add(o); crowd.list.push({ obj: o, type });
  }
  const wm = wardenWatcherModel(), wp = at(s0 - 8 - rows * 3.6, 0), wy = gy(wp.x, wp.z); // the Hollow Warden stands behind them all, head and shoulders above the rest
  if (wm) { wm.position.set(wp.x, wy, wp.z); scene.add(wm); crowd.list.push({ obj: wm, type: "w" }); }
  else { const o = createCreature("brute"); o.scale.setScalar(2.2); o.position.set(wp.x, wy, wp.z); o.userData.baseY = wy; scene.add(o); crowd.list.push({ obj: o, type: "c" }); }
  const mid = at(s0 - 10, 0); crowd.cx = mid.x; crowd.cz = mid.z;
  { // the cinematic shots (the boat's escape): the camera stands on the water side of the crowd, a little to the side and low, and pushes in; it looks at the front rows, then up at the Warden at the back
    const ay0 = gy(mid.x, mid.z), c0 = at(s0 + 14, 9), c1 = at(s0 + 6, 5);
    crowd.cy = ay0 + 0.8; crowd.wx = wp.x; crowd.wy = wy + 2.4; crowd.wz = wp.z;
    crowd.camA = { x: c0.x, y: Math.max(gy(c0.x, c0.z), boatSpot.pos.y - 0.3) + 1.9, z: c0.z }; crowd.camB = { x: c1.x, y: Math.max(gy(c1.x, c1.z), boatSpot.pos.y - 0.3) + 1.3, z: c1.z };
  }
  if (!intro) sfxEscapeGrowls(300); // the first chorus (the opening scene has its own score instead)
}
function updateEscapeCrowd(dt, carPos) { // everyone turned to the car, standing (the zombies reach out for it), the creatures breathing, and a growl every so often
  if (!crowd.on) return;
  const now = performance.now();
  for (const m of crowd.list) {
    const o = m.obj; o.rotation.y = Math.atan2(carPos.x - o.position.x, carPos.z - o.position.z);
    if (m.type === "z") animateZombie(o, dt, false, 0, now);
    else if (m.type === "c") { const ud = o.userData, ph = ud.bobPhase || 0; o.position.y = (ud.baseY || o.position.y) + Math.sin(now * 0.004 + ph) * 0.04; }
  }
  if (now > crowd.nextGrowl && !DRV.intro && Math.hypot(carPos.x - crowd.cx, carPos.z - crowd.cz) < crowd.far) {
    crowd.nextGrowl = now + 550 + Math.random() * 800;
    const pick = crowd.list[(Math.random() * crowd.list.length) | 0];
    const near = crowd.scene ? Math.max(0.15, 1 - Math.hypot(carPos.x - crowd.cx, carPos.z - crowd.cz) / crowd.far) : 1; // (after the scene the growls grow fainter as the car leaves them behind)
    sfxGrowl((pick && pick.type === "w" ? 1.7 : 0.9) * near); if (Math.random() < 0.4) setTimeout(() => sfxGrowl((0.7 + Math.random() * 0.5) * near), 140);
  }
}
function updateBarrierDebris(wall, dt) {
  if (!wall.broken) return;
  for (const b of wall.bricks) {
    if (b.gone) continue;
    const m = b.mesh; b.vy -= 22 * dt;
    m.position.x += b.vx * dt; m.position.y += b.vy * dt; m.position.z += b.vz * dt;
    m.rotation.x += b.sx * dt; m.rotation.y += b.sy * dt; m.rotation.z += b.sz * dt;
    if (m.position.y < 0.9 && b.vy < 0 && Math.abs(m.position.x) < B.vehicle.bridgeWidth / 2 + 0.3) { m.position.y = 0.9; b.vy *= -0.3; b.vx *= 0.7; b.vz *= 0.7; b.sx *= 0.5; b.sy *= 0.5; b.sz *= 0.5; } // bounce on the road
    if (m.position.y < -8) { m.visible = false; b.gone = true; }
  }
}
// the ending: the car has stopped on safe land
function showEscapeEnding() { // the flash, the music and the banner (the driver and the passenger both play it)
  pulseHitFlash(0.35, 900); stopCarEngine(); sfxEscape(); hideDeathNow(); deadBanner.style.display = "none"; if (btnCarry) btnCarry.classList.add("hidden");
  document.body.classList.add("ending"); // the HUD panels fade away behind the message
  const el = document.getElementById("escapeBanner"); if (el) el.classList.add("show");
  { const sub = el && el.querySelector("p"); if (sub) sub.textContent = isBoatMap() ? B.vehicle.boatText.escapedSub : "Safe at last."; }
  return el;
}
function finishEscape() {
  DRV.done = true; const el = showEscapeEnding();
  setTimeout(() => {
    send({ type: "action", action: { type: "board_boat" } });
    setTimeout(() => { // the server did not end the game: try once more, then bring you back to the car (so the game can never hang on the road)
      if (G.view && G.view.gameOver) return;
      send({ type: "action", action: { type: "board_boat" } });
      setTimeout(() => {
        if (G.view && G.view.gameOver) return;
        if (el) el.classList.remove("show");
        document.body.classList.remove("ending");
        endDrive(); showHint(G.spectator ? "Another tab holds this game: use Play in this tab instead." : "Could not finish the escape. Try again.");
      }, 1500);
    }, 1500);
  }, 2600);
}
function endDrive(quiet) {
  if (!quiet && G.rideRole === "driver") sendEvt("car", { t: "x" }); // co-op: the passenger is told the driver got out
  rideCleanup();
  G.escaping = false; G.driving = false; stopCarEngine(); camera.fov = DRV.fov; camera.updateProjectionMatrix(); G.rowPose = null; DRV.sail = false;
  if (player) player.rotation.set(0, player.rotation.y, 0);
  if (boatSpot) { boatSpot.boat.position.copy(boatSpot.pos); boatSpot.boat.rotation.set(0, 0, 0); if (player) player.position.set(boatSpot.pos.x + 3, islandHeight(boatSpot.pos.x + 3, boatSpot.pos.z), boatSpot.pos.z); }
  if (player) player.visible = true; if (boatSpot && boatSpot.pillar) boatSpot.pillar.visible = true;
}
const escapeWatchers = [];
let escapeState = null;
function sfxEscapeGrowls(delayMs) {
  const d = delayMs || 0;
  for (let i = 0; i < 6; i++) setTimeout(() => sfxGrowl(0.7 + Math.random() * 0.4), d + i * 320 + Math.random() * 180);
}
function pulseHitFlash(opacity, fadeMs) {
  const flash = document.getElementById("hitFlash");
  if (!flash) return;
  flash.style.transition = "none";
  flash.style.opacity = String(opacity);
  requestAnimationFrame(() => { flash.style.transition = "opacity " + fadeMs + "ms ease"; flash.style.opacity = "0"; });
}
function startEscapeSequence() {
  if (!boatSpot || G.escaping) return;
  G.escaping = true;
  const dir = new THREE.Vector3(boatSpot.pos.x, 0, boatSpot.pos.z);
  if (dir.lengthSq() < 0.01) dir.set(0, 0, 1); else dir.normalize();
  const inland = dir.clone().negate();
  const lateral = new THREE.Vector3(-dir.z, 0, dir.x);
  const originalFov = camera.fov;
  escapeState = { startTime: performance.now(), duration: 6000, dir, inland, lateral, originalFov, growlAt: 0 };
  const n = 6;
  for (let i = 0; i < n; i++) {
    const kind = i % 2 === 0 ? "stalker" : "brute";
    const c = createCreature(kind);
    const spread = (i - (n - 1) / 2) * 1.1;
    const depth = 3 + (i % 3) * 0.7;
    const wx = boatSpot.pos.x + inland.x * depth + lateral.x * spread;
    const wz = boatSpot.pos.z + inland.z * depth + lateral.z * spread;
    c.position.set(wx, islandHeight(wx, wz) + 0.02, wz);
    c.userData.bobPhase = Math.random() * Math.PI * 2;
    c.userData.baseY = c.position.y;
    scene.add(c);
    escapeWatchers.push(c);
  }
  sfxEscapeGrowls(3600);
  player.visible = false;
  send({ type: "action", action: { type: "board_boat" } });
}
function updateEscapeSequence() {
  if (!escapeState || !boatSpot) return;
  const t = Math.min(1, (performance.now() - escapeState.startTime) / escapeState.duration);
  const dir = escapeState.dir;
  const inland = escapeState.inland;
  const bx0 = boatSpot.pos.x, bz0 = boatSpot.pos.z;
  const PHASE_A = 0.60;
  const BOAT_TRAVEL = 22;
  const travelT = Math.min(1, t / PHASE_A) * PHASE_A + Math.max(0, t - PHASE_A) * 0.5;
  const dist = travelT * BOAT_TRAVEL;
  const bx = bx0 + dir.x * dist, bz = bz0 + dir.z * dist;
  const by = Math.sin(t * 14) * 0.08 - 0.15;
  boatSpot.boat.position.set(bx, by, bz);
  boatSpot.boat.rotation.y = Math.atan2(dir.x, dir.z);
  const now = performance.now();
  const clusterX = bx0 + inland.x * 4;
  const clusterZ = bz0 + inland.z * 4;
  for (let i = 0; i < escapeWatchers.length; i++) {
    const w = escapeWatchers[i];
    const phase = w.userData.bobPhase || 0;
    const bob = Math.sin(now * 0.008 + phase) * 0.06;
    const pulse = 1 + Math.sin(now * 0.012 + phase) * 0.05;
    w.position.y = (w.userData.baseY || w.position.y) + bob;
    w.scale.setScalar(pulse);
    w.lookAt(camera.position.x, w.position.y, camera.position.z);
  }
  if (t < PHASE_A) {
    const a = t / PHASE_A;
    const camDist = 7 + a * 3;
    const camHeight = 3.2 + a * 1.8;
    camera.position.set(bx - dir.x * camDist, by + camHeight, bz - dir.z * camDist);
    camera.lookAt(bx, by + 0.4, bz);
    camera.fov = escapeState.originalFov;
    camera.updateProjectionMatrix();
  } else {
    if (!escapeState.phaseBStarted) {
      escapeState.phaseBStarted = true;
      pulseHitFlash(0.4, 900);
    }
    const b = (t - PHASE_A) / (1 - PHASE_A);
    camera.position.set(bx + dir.x * 0.25, by + 0.95, bz + dir.z * 0.25);
    camera.lookAt(clusterX, 1.3, clusterZ);
    const targetFov = 22;
    const easeB = Math.min(1, b * 2.5);
    camera.fov = escapeState.originalFov + (targetFov - escapeState.originalFov) * easeB;
    camera.updateProjectionMatrix();
    if (now - escapeState.growlAt > 500) {
      escapeState.growlAt = now;
      pulseHitFlash(0.22, 700);
    }
  }
  if (t >= 1) {
    camera.fov = escapeState.originalFov;
    camera.updateProjectionMatrix();
    G.escaping = false;
    escapeState = null;
    for (const w of escapeWatchers) scene.remove(w);
    escapeWatchers.length = 0;
    if (!(G.view && G.view.gameOver)) {
      player.position.copy(boatSpot.pos);
      player.visible = true;
      boatSpot.boat.position.copy(boatSpot.pos);
      boatSpot.boat.rotation.y = 0;
      showHint("The storm drags you back to shore...");
    }
  }
}
// Toasts: every on-screen message (server messages and local hints) goes through one queue. None stays longer than B.toast.maxSecs,
// repeats are merged into "text x N", and an urgent hint replaces whatever is showing.
const toastEl = document.getElementById("message");
const TOAST = { queue: [], cur: null, until: 0, key: undefined };
function renderToast() {
  const c = TOAST.cur;
  const s = c ? c.text + (c.n > 1 ? "  \u00d7" + c.n : "") : "";
  if (toastEl.textContent !== s) toastEl.textContent = s;
  toastEl.style.visibility = c ? "visible" : "hidden";
}
function pushToast(text, urgent) {
  if (!text) return;
  const now = performance.now(), ms = B.toast.maxSecs * 1000;
  if (TOAST.cur && TOAST.cur.text === text) { TOAST.cur.n++; TOAST.until = now + ms; renderToast(); return; }
  const queued = TOAST.queue.find((q) => q.text === text);
  if (queued) { queued.n++; return; }
  const item = { text, n: 1 };
  if (urgent || !TOAST.cur) { TOAST.cur = item; TOAST.until = now + ms; renderToast(); return; }
  TOAST.queue.push(item);
  while (TOAST.queue.length > B.toast.queueMax) TOAST.queue.shift();
}
function updateToasts(v) {
  const now = performance.now();
  // the server keeps one "message" until it changes; a creature hit re-sends the same text, so key it on the hit time as well
  const key = (v.message || "") + (v.message === "A creature attacked you!" ? "|" + v.lastHitAt : "");
  if (key !== TOAST.key) { TOAST.key = key; pushToast(v.message); }
  if (TOAST.cur && now >= TOAST.until) {
    TOAST.cur = TOAST.queue.shift() || null;
    if (TOAST.cur) TOAST.until = now + B.toast.maxSecs * 1000;
    renderToast();
  }
}
function showHint(text) { pushToast(text, true); }
function triggerCraftSpear() {
  if (!G.view) return;
  if (G.view.hasSpear) { showHint("You already have a spear."); return; }
  if (G.view.wood >= 15 && carryBlock("weapon")) { openSwap("weapon", "spear (15 wood)", triggerCraftSpear); sfxDenied(); return; } // would be a 3rd weapon without the Unlimited Backpack: put one down first
  if (G.view.wood < 15) { showHint("Need 15 wood to craft a spear (" + G.view.wood + "/15)."); sfxDenied(); return; }
  send({ type: "action", action: { type: "craft_spear" } });
  sfxCraft();
}
// Dodge: 0.3s forward dash, costs 15 stamina (server-checked), 1.2s cooldown, no damage while dashing.
const DODGE_MS = 300, DODGE_COOLDOWN_MS = 1200, DODGE_STAMINA = 15, DODGE_SPEED = 13;
function sfxDodge() { playNoiseBurst({ duration: 0.22, filterType: "bandpass", freq: 700, q: 0.8, gain: 0.3 }); playTone({ freq: 400, type: "sine", duration: 0.18, gain: 0.12, slideTo: 200 }); }
function triggerDodge() {
  const now = performance.now(), v = G.view;
  if (!v || !player || G.paused || G.sitting || G.escaping || v.gameOver) return;
  if (now - (G.lastDodgeAt || -1e9) < DODGE_COOLDOWN_MS) return;
  if (v.stamina < DODGE_STAMINA) { sfxDenied(); showHint("Too tired to dodge"); return; }
  G.lastDodgeAt = now; G.dodgeUntil = now + DODGE_MS; G.dodgeSafeUntil = now + DODGE_MS + 120; // small grace so a laggy frame can't eat the i-frames
  const f = new THREE.Vector3(Math.sin(G.yaw), 0, Math.cos(G.yaw)), r = new THREE.Vector3(-f.z, 0, f.x), m = new THREE.Vector3();
  if (G.keys["w"] || G.keys["arrowup"]) m.add(f);
  if (G.keys["s"] || G.keys["arrowdown"]) m.sub(f);
  if (G.keys["d"] || G.keys["arrowright"]) m.add(r);
  if (G.keys["a"] || G.keys["arrowleft"]) m.sub(r);
  if (isTouch) { m.addScaledVector(f, -joystickVec.y); m.addScaledVector(r, joystickVec.x); }
  m.y = 0;
  if (m.lengthSq() < 0.04) m.copy(f); else m.normalize();
  G.dodgeDir = { x: m.x, z: m.z };
  send({ type: "action", action: { type: "dodge" } });
  sfxDodge();
}
function triggerAttack() {
  const v = G.view;
  if (!v || G.seized || v.dead) return;
  const w = activeWeapon(v);
  if (w === "shotgun" && (v.magS > 0 || v.shells > 0 || !v.hasSpear)) fireShotgun(); // out of shells + spear: fall through to the spear
  else if (w === "gun" && (v.mag > 0 || v.ammo > 0 || !v.hasSpear)) fireGun(); // empty gun + spear: fall through to the spear
  else if (w === "bane" || v.hasSpear) meleeAttack();
}
window.addEventListener("keydown", (e) => {
  if (G.codeOpen) return;
  if (G.wheelOpen) {
    if (e.key === "Escape" || e.key.toLowerCase() === "q") { e.preventDefault(); closeWheel(true); }
    else if (e.key.startsWith("Arrow")) { // arrows step round the ring (clockwise: right / down, anticlockwise: left / up)
      e.preventDefault();
      const n = wheelItems(G.view).length, fwd = e.key === "ArrowRight" || e.key === "ArrowDown";
      wheel.hover = wheel.hover < 0 ? (fwd ? 0 : n - 1) : (wheel.hover + (fwd ? 1 : n - 1)) % n;
      wheel.msg = ""; wheelRefresh(G.view);
    } else if (e.key === "Enter") { e.preventDefault(); if (wheel.hover >= 0 && !e.repeat) wheelPick(wheel.hover); }
    return;
  } // the action wheel swallows the game keys while it is open: Q / Esc close it
  if (G.swapOpen) { if (e.key === "Escape") { e.preventDefault(); closeSwap(); } return; } // the swap panel swallows the game keys too
  if (G.packOpen) { if (e.key === "Escape" || e.key.toLowerCase() === "i") { e.preventDefault(); togglePack(false); } return; } // the backpack panel swallows the game keys too
  if (G.shopOpen) { if (e.key === "Escape" || e.key.toLowerCase() === "u") { e.preventDefault(); toggleShop(false); } return; } // the shop swallows the game keys while it is open
  if (G.tipsOpen) { if (e.key === "Escape" || e.key.toLowerCase() === "k") { e.preventDefault(); toggleTips(false); } return; } // so does the strategies panel
  if (e.key.toLowerCase() === "k" && !e.repeat && started && !G.paused) { toggleTips(true); return; }
  if (G.view && G.view.dead && started) { // a fallen player: only the pause menu, the map and the spectator view
    if ((e.key === "Tab" || e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.repeat && !G.paused) { if (cycleSpectate()) e.preventDefault(); return; }
    if (e.key === "Escape") { if (G.mapOpen) toggleBigMap(false); else if (!G.escaping) togglePauseMenu(); } else if (e.key.toLowerCase() === "m" && !e.repeat && !G.paused) toggleBigMap();
    return;
  }
  if (e.key.toLowerCase() === "q" && !e.repeat && started && !G.paused) { openWheel(); return; } // Q = the action wheel (reload moved to Z)
  if (e.key.toLowerCase() === "u" && !e.repeat && started && !G.paused) { toggleShop(true); return; }
  if (e.key.toLowerCase() === "i" && !e.repeat && started && !G.paused) { togglePack(true); return; }
  G.keys[e.key.toLowerCase()] = true;
  if (e.key === "Shift") G.sprint = true;
  if (e.key.toLowerCase() === "e") triggerInteract();
  if (e.key.toLowerCase() === "x" && !e.repeat) triggerCarryKey();
  if (e.key.toLowerCase() === "b") triggerBuild();
  if (e.key.toLowerCase() === "c") G.sitting = !G.sitting;
  if (e.key.toLowerCase() === "h" && !e.repeat && started) toggleHolster();
  if (e.key.toLowerCase() === "j" && !e.repeat && started) toggleTorchStow();
  if (e.key.toLowerCase() === B.caves.flash.key && !e.repeat && started && !G.paused) toggleFlashlight();
  if (e.key.toLowerCase() === B.spray.key && !e.repeat && started && !G.paused) useSpray();
  if (e.key.toLowerCase() === "m" && !e.repeat && started && !G.paused) toggleBigMap();
  if (e.key.toLowerCase() === "p" && !e.repeat && started && !G.paused) togglePartsPanel();
  if (e.key.toLowerCase() === "x" && !e.repeat && started) switchWeapon(); // gun <-> spear when both are owned
  if (e.key.toLowerCase() === "z" && !e.repeat && started && !G.paused) reloadGun();
  if (e.key.toLowerCase() === "t" && T.active && !G.paused) endTutorial(true);
  if (e.key.toLowerCase() === "f" && G.view && ownedWeapons(G.view).length) { e.preventDefault(); triggerAttack(); }
  if ((e.code === "Space" || e.key === " ") && started && !e.repeat && !G.paused) { e.preventDefault(); G.jumpReq = true; G.jumpReqAt = performance.now(); } // Space = jump (also while running with Shift held; e.code works with any keyboard layout / input method, e.key may not)
  if ((e.key === "Control" || e.key === "Alt") && !e.repeat && started) { e.preventDefault(); triggerDodge(); }
  if (e.key === "Escape" && G.mapOpen) { toggleBigMap(false); }
  else if (e.key === "Escape" && started && !G.escaping) { togglePauseMenu(); }
});
window.addEventListener("keyup", (e) => { G.keys[e.key.toLowerCase()] = false; if (e.key === "Shift") G.sprint = false; });
renderer.domElement.addEventListener("click", () => {
  if (isTouch) return;
  if (G.wheelOpen || performance.now() - (G.wheelClosedAt || 0) < 300) return; // a click that closes / picks from the action wheel never attacks
  if (!G.pointerLocked) { lockPointer(); return; }
  triggerAttack();
});
if (isTouch) {
  document.getElementById("touchJoystick").classList.add("active");
  document.getElementById("touchButtons").classList.add("active");
  document.getElementById("touchSecondary").classList.add("active");
  let joyId = null;
  const joyBase = document.getElementById("joystickBase");
  const joyKnob = document.getElementById("joystickKnob");
  function joyUpdate(t) {
    const r = joyBase.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = t.clientX - cx, dy = t.clientY - cy;
    const max = r.width / 2, len = Math.hypot(dx, dy);
    if (len > max) { dx = (dx / len) * max; dy = (dy / len) * max; }
    joystickVec.x = dx / max; joystickVec.y = dy / max;
    joyKnob.style.transform = "translate(" + dx + "px," + dy + "px)";
  }
  function joyReset() { joyId = null; joystickVec.x = 0; joystickVec.y = 0; joyKnob.style.transform = "translate(0,0)"; }
  joyBase.addEventListener("touchstart", (e) => { e.preventDefault(); joyId = e.changedTouches[0].identifier; joyUpdate(e.changedTouches[0]); }, { passive: false });
  joyBase.addEventListener("touchmove", (e) => { for (const t of e.changedTouches) if (t.identifier === joyId) { joyUpdate(t); e.preventDefault(); } }, { passive: false });
  joyBase.addEventListener("touchend", (e) => { for (const t of e.changedTouches) if (t.identifier === joyId) joyReset(); });
  joyBase.addEventListener("touchcancel", (e) => { for (const t of e.changedTouches) if (t.identifier === joyId) joyReset(); });

  let lookId = null, lastLookX = 0, lastLookY = 0;
  renderer.domElement.addEventListener("touchstart", (e) => {
    for (const t of e.changedTouches) {
      if (lookId === null) { lookId = t.identifier; lastLookX = t.clientX; lastLookY = t.clientY; }
    }
  }, { passive: true });
  renderer.domElement.addEventListener("touchmove", (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === lookId) {
        G.yaw -= (t.clientX - lastLookX) * 0.0045 * G.sensitivity;
        G.pitch = THREE.MathUtils.clamp(G.pitch + (t.clientY - lastLookY) * 0.0045 * G.sensitivity, -0.5, 0.9);
        lastLookX = t.clientX; lastLookY = t.clientY;
      }
    }
  }, { passive: true });
  renderer.domElement.addEventListener("touchend", (e) => { for (const t of e.changedTouches) if (t.identifier === lookId) lookId = null; });
  renderer.domElement.addEventListener("touchcancel", (e) => { for (const t of e.changedTouches) if (t.identifier === lookId) lookId = null; });

  document.getElementById("btnInteract").addEventListener("touchstart", (e) => { e.preventDefault(); G.keys["e"] = true; triggerInteract(); }); // (held: pulls a spike trap off your foot)
  for (const ev of ["touchend", "touchcancel"]) document.getElementById("btnInteract").addEventListener(ev, () => { G.keys["e"] = false; });
  document.getElementById("btnSprint").addEventListener("touchstart", (e) => { e.preventDefault(); G.sprint = true; });
  document.getElementById("btnSprint").addEventListener("touchend", (e) => { e.preventDefault(); G.sprint = false; });
  document.getElementById("btnFire").addEventListener("touchstart", (e) => { e.preventDefault(); triggerAttack(); });
  document.getElementById("btnEat").addEventListener("touchstart", (e) => { e.preventDefault(); triggerEat(); });
  document.getElementById("btnDrink").addEventListener("touchstart", (e) => { e.preventDefault(); triggerDrink(); });
  document.getElementById("btnBuild").addEventListener("touchstart", (e) => { e.preventDefault(); triggerBuild(); });
  document.getElementById("btnCraft").addEventListener("touchstart", (e) => { e.preventDefault(); triggerCraftSpear(); });
  document.getElementById("btnSit").addEventListener("touchstart", (e) => { e.preventDefault(); G.sitting = !G.sitting; });
  document.getElementById("btnParts").addEventListener("touchstart", (e) => { e.preventDefault(); G.partsOpen = !G.partsOpen; });
  partsPanel.addEventListener("click", (e) => { if (e.target.closest("[data-pclose]")) G.partsOpen = false; });
  partsPanel.addEventListener("touchstart", (e) => { if (e.target.closest("[data-pclose]")) { e.preventDefault(); G.partsOpen = false; } }, { passive: false }); // only the X closes it: a touch anywhere else is a scroll
  document.getElementById("btnJump").addEventListener("touchstart", (e) => { e.preventDefault(); if (started && !G.paused) { G.jumpReq = true; G.jumpReqAt = performance.now(); } });
  document.getElementById("btnDodge").addEventListener("touchstart", (e) => { e.preventDefault(); if (started) triggerDodge(); });
  document.getElementById("btnFlash").addEventListener("touchstart", (e) => { e.preventDefault(); if (started && !G.paused) toggleFlashlight(); });
  document.getElementById("btnTorch").addEventListener("touchstart", (e) => { e.preventDefault(); if (started) toggleTorchStow(); });
  document.getElementById("btnMed").addEventListener("touchstart", (e) => { e.preventDefault(); if (started && !G.paused) useMedkit(); });
  document.getElementById("btnSpray").addEventListener("touchstart", (e) => { e.preventDefault(); if (started && !G.paused) useSpray(); });
  document.getElementById("btnSwitch").addEventListener("touchstart", (e) => { e.preventDefault(); if (started) switchWeapon(); });
  document.getElementById("btnHolster").addEventListener("touchstart", (e) => { e.preventDefault(); if (started) toggleHolster(); });
  document.getElementById("btnWheel").addEventListener("touchstart", (e) => { e.preventDefault(); if (started && !G.paused) openWheel(); });
}
// Browsers sometimes report one huge mouse jump right after the pointer is locked, the window gets focus back or a frame stalls (a friend joining, a model loading): it would throw the view up into the sky.
// A real hand never moves 200+ px in a single event, so such an event is dropped, and so are the ones in the first moments after the lock / focus changes.
let lookQuietUntil = 0;
const quietLook = (ms) => { lookQuietUntil = Math.max(lookQuietUntil, performance.now() + ms); };
const MAX_LOOK_STEP = 200; // px in one event
const lookStep = (v) => (Math.abs(v) > MAX_LOOK_STEP ? 0 : v);
document.addEventListener("pointerlockchange", () => { G.pointerLocked = document.pointerLockElement === renderer.domElement; quietLook(250); });
window.addEventListener("focus", () => quietLook(250));
document.addEventListener("visibilitychange", () => quietLook(400));
document.addEventListener("mousemove", (e) => {
  if (performance.now() < lookQuietUntil) return;
  if (!G.pointerLocked) {
    if (G.mouseDrag && app.classList.contains("playing") && !G.paused) { // fallback look: hold a mouse button and drag when pointer lock is refused
      G.yaw -= lookStep(e.movementX) * B.camera.dragSensitivity * G.sensitivity;
      G.pitch = THREE.MathUtils.clamp(G.pitch + lookStep(e.movementY) * B.camera.dragSensitivity * G.sensitivity, -0.5, 0.9);
    }
    return;
  }
  G.yaw -= lookStep(e.movementX) * 0.0022 * G.sensitivity;
  G.pitch = THREE.MathUtils.clamp(G.pitch + lookStep(e.movementY) * 0.0022 * G.sensitivity, -0.5, 0.9);
});
renderer.domElement.addEventListener("mousedown", (e) => { if (e.button === 2 || e.button === 0) G.mouseDrag = true; });
window.addEventListener("mouseup", () => { G.mouseDrag = false; });
renderer.domElement.addEventListener("contextmenu", (e) => e.preventDefault());

function showScreen(id) {
  setMenuMode(MENU_SCREENS.has(id));
  if (id === "screen-newgame") releaseGameAssets(); // the player is about to start: make sure the game models are on their way
  document.querySelectorAll("#overlay > .screen").forEach((el) => el.classList.add("hidden"));
  const el = document.getElementById(id);
  if (el) el.classList.remove("hidden");
}
document.getElementById("menuNewGame").addEventListener("click", () => showScreen("screen-newgame"));
// Continue: the server keeps the run (day, parts, items, Warden stage), so a refresh / a new tab / a dropped connection can pick it up again.
// The world is rebuilt the same way for the same map; things that only live in the browser (flashlight, torch, spade) have to be found again.
function continueRun() {
  const v = G.view; if (!v || !v.levelLocked || v.gameOver || G.spectator || loadingBusy) return;
  if (!isTouch) { try { lockPointer(); } catch { /* started by itself (a friend's lobby), not by a click: the first click on the game captures the mouse */ } }
  runWithLoader(async () => {
    deathSoundPlayed = false; G.level = v.level; G.difficulty = isDifficulty(v.difficulty) ? v.difficulty : DEFAULT_DIFFICULTY;
    await buildWorld(v.map, v.seed, v.layout, v.partAt); setMenuMode(false); resetExploration();
    G.inv = null; G.sprintingNow = false; G.vel = null; G.relYaw = 0; resetRunStats();
    document.getElementById("overlay").classList.add("hidden"); document.getElementById("app").classList.add("playing");
    if (!started) { started = true; animate(); }
    lastDay = v.day;
    if (!isTouch && !G.pointerLocked) setTimeout(() => { if (!G.pointerLocked) showHint("Click the game once to look around with the mouse"); }, 2500);
    if (!isTouch) setTimeout(() => { if (started && !G.paused) showHint("Just press Q: eat food, drink water, use a medkit, weapons, torch, spray, craft, build, backpack"); }, 5500);
  });
}
function takeSeat() { send(joinMsg()); } // the newest join takes the single player seat, so this tab becomes the player
const continueBtn = document.getElementById("menuContinue");
continueBtn.addEventListener("click", () => {
  if (G.spectator) { takeSeat(); setTimeout(continueRun, 500); } else continueRun();
});
document.getElementById("takeSeatBtn").addEventListener("click", takeSeat);
setInterval(() => { // show Continue only when the server holds a running game
  const v = G.view, can = !!(v && v.levelLocked && !v.gameOver && G.status === "playing");
  continueBtn.style.display = can ? "" : "none";
  continueBtn.textContent = G.spectator ? "Take over the running game" : "Continue (day " + (v ? v.day : 1) + ")";
}, 700);
// ── Play with a friend: a shared game code is the room name (?room=CODE). The first player in the room is the host, the second one joins; the host starts the game for both. ──
const COOP_ROOM = new URLSearchParams(location.search).get("room"); // set: this tab is in a shared two-player game
{
  const L = (id) => document.getElementById(id), codeEl = L("coopCode"), statusEl = L("coopStatus");
  const cleanCode = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  const NAMES = { castaway: "The boy", castaway2: "The girl" };
  const pickChar = (key) => { G.character = key; try { localStorage.setItem("hf:coop:char", key); } catch { /* private mode */ } for (const sel of ["#coopChar .pick-btn", "#charPick .pick-btn"]) document.querySelectorAll(sel).forEach((b) => b.classList.toggle("selected", b.dataset.char === key)); };
  document.querySelectorAll("#coopChar .pick-btn").forEach((btn) => btn.addEventListener("click", () => pickChar(btn.dataset.char)));
  { // the name: one box in the co-op menu (before making or joining a game) and one in the lobby; both are the same name, kept on this device
    const boxes = [L("ngName"), L("coopName"), L("lobbyName")]; let t = 0; try { G.myName = cleanPlayerName(localStorage.getItem("hf:coop:name")); } catch { G.myName = ""; }
    for (const el of boxes) {
      el.value = G.myName || ""; el.addEventListener("input", () => {
        const v = cleanPlayerName(el.value); G.myName = v; for (const o of boxes) if (o !== el) o.value = v;
        try { localStorage.setItem("hf:coop:name", v); } catch { /* private mode */ }
        clearTimeout(t); t = setTimeout(() => { if (COOP_ROOM) send(joinMsg()); }, 500); // (the other player sees the new name a moment later)
      }); el.addEventListener("keydown", (e) => e.stopPropagation()); el.addEventListener("keyup", (e) => e.stopPropagation());
    }
  }
  if (COOP_ROOM) { let saved = null; try { saved = localStorage.getItem("hf:coop:char"); } catch { /* none */ } if (saved === "castaway" || saved === "castaway2") pickChar(saved); codeEl.value = cleanCode(COOP_ROOM); }
  L("menuCoop").addEventListener("click", () => showScreen(COOP_ROOM ? "screen-lobby" : "screen-coop"));
  L("backFromCoop").addEventListener("click", () => showScreen("screen-menu"));
  codeEl.addEventListener("input", () => { const c = cleanCode(codeEl.value); if (c !== codeEl.value) codeEl.value = c; });
  const goRoom = (c) => { location.href = location.pathname + "?room=" + encodeURIComponent(c); }; // (the page reloads inside that room, and opens its lobby)
  L("coopMake").addEventListener("click", () => { const abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; let c = ""; for (let i = 0; i < 5; i++) c += abc[Math.floor(Math.random() * abc.length)]; goRoom(c); });
  L("coopJoin").addEventListener("click", () => {
    const c = cleanCode(codeEl.value); if (c.length < 3) { statusEl.textContent = "Type the code your friend sent you (at least 3 letters or numbers)."; return; }
    goRoom(c);
  });
  // The link for the friend. "localhost" only opens on this very computer, so there the server is asked for this computer's address on the Wi-Fi (/api/lan). Players on another network need the game on a public server.
  const isLocal = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname);
  const inviteLink = async () => {
    let origin = location.origin;
    if (isLocal) { try { const lan = await (await fetch("/api/lan")).json(); if (lan.addrs && lan.addrs.length) origin = "http://" + lan.addrs[0] + ":" + lan.port; } catch { /* keep localhost */ } }
    return origin + location.pathname + "?room=" + encodeURIComponent(cleanCode(COOP_ROOM));
  };
  if (COOP_ROOM) {
    // ── the lobby: who is here, and the host's Start button ──
    L("lobbyCode").textContent = cleanCode(COOP_ROOM);
    inviteLink().then((l) => { L("lobbyLink").value = l; });
    L("lobbyLink").addEventListener("focus", (e) => e.target.select());
    L("lobbyCopy").addEventListener("click", async () => { const link = await inviteLink(); L("lobbyLink").value = link; try { await navigator.clipboard.writeText(link); L("lobbyMsg").textContent = "Invite link copied. Send it to your friend." + (isLocal ? " (It works on the same Wi-Fi only.)" : ""); } catch { L("lobbyLink").select(); } });
    L("lobbyLeave").addEventListener("click", () => { location.href = location.pathname; });
    const lobbyPick = (sel, set) => document.querySelectorAll(sel + " .pick-btn").forEach((btn) => btn.addEventListener("click", () => { set(btn); document.querySelectorAll(sel + " .pick-btn").forEach((b) => b.classList.toggle("selected", b === btn)); }));
    lobbyPick("#lobbyMap", (b) => { selectedMap = b.dataset.map; syncDiffCards(); });
    L("lobbyStart").addEventListener("click", () => { if (!selectedMap || !selectedLevel || loadingBusy) return; refreshBeginState(); L("begin").click(); }); // the same start as New Game; the guest's lobby starts by itself
    L("lobbyReady").addEventListener("click", () => { const on = !(G.readyMap && G.readyMap[G.you]); send({ type: "ready", value: on }); G.readyMap = Object.assign({}, G.readyMap, { [G.you]: on }); }); // the friend tells the host "I am ready"
    let lobbyInit = false, hadSecond = false, flipped = false;
    const row = (title, sub, state, good) => '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 14px;border-radius:12px;background:rgba(0,0,0,.38);border:1px solid ' + (good ? "#9fd45a" : "#5d4a2a") + '"><span><strong>' + title + '</strong><br><span style="opacity:.8;font-size:13px">' + sub + '</span></span><span style="font-weight:700;color:' + (good ? "#d9f26a" : "#c9b48a") + '">' + state + '</span></div>';
    setInterval(() => {
      if (L("screen-lobby").classList.contains("hidden")) return; // (not while the game is loading or running)
      if (!lobbyInit) { // the host starts on the Whispering Forest / Calm Shores unless they choose otherwise
        lobbyInit = true; selectedMap = selectedMap || "forest"; selectedLevel = selectedLevel || DEFAULT_LEVEL;
        document.querySelectorAll("#lobbyMap .pick-btn").forEach((b) => b.classList.toggle("selected", b.dataset.map === selectedMap));
        syncDiffCards(); if (COOP_ROOM) send({ type: "difficulty", value: selectedDifficulty }); // (the server only listens to the host: the joiner's lobby shows what the host has)
      }
      const v = G.view, seats = G.seats || [], me = G.you, idx = seats.indexOf(me), online = new Set(G.onlineIds || []), chars = G.chars || {}, msgEl = L("lobbyMsg"), start = L("lobbyStart");
      const who = (i) => { const id = seats[i], c = NAMES[chars[id]] || "Castaway"; return id ? { name: (nameOf(id) || "Guest").replace(/[<>&"]/g, "") + (i === 0 ? " (host)" : "") + (id === me ? " (you)" : ""), sub: c, on: online.has(id) } : null; };
      const p1 = who(0), p2 = who(1);
      {
        const showInvite = idx === 0 ? "" : "none"; // the game code and the invite link are for the host to send; the friend who joined does not need them
        if (L("lobbyCodeRow").style.display !== showInvite) { L("lobbyCodeRow").style.display = showInvite; L("lobbyInvite").style.display = showInvite; }
      }
      L("lobbyPlayers").innerHTML = (p1 ? row(p1.name, p1.sub, p1.on ? "ready" : "offline", p1.on) : row("Player 1 (host)", "&nbsp;", "connecting...", false)) + (p2 ? row(p2.name, p2.sub, p2.on ? (G.readyMap && G.readyMap[seats[1]] ? "ready ✓" : "joined") : "offline", p2.on) : row("Player 2", "&nbsp;", "waiting for your friend...", false));
      const runActive = !!(v && v.levelLocked && !v.gameOver && G.status === "playing");
      if (!me || !G.seats) { msgEl.textContent = "Connecting..."; start.style.display = "none"; L("lobbyHost").style.display = "none"; return; }
      if (idx === -1) { msgEl.textContent = "This game already has two players."; start.style.display = "none"; L("lobbyHost").style.display = "none"; return; }
      if (runActive) { msgEl.textContent = "Joining the game..."; start.style.display = "none"; L("lobbyHost").style.display = "none"; if (!loadingBusy) continueRun(); return; } // a game is running (the host started it, or you came back): go straight in
      if (idx === 1 && !flipped && chars[seats[0]] && chars[seats[0]] === chars[me]) { flipped = true; pickChar(chars[me] === "castaway" ? "castaway2" : "castaway"); send(joinMsg()); return; } // both chose the same castaway: the second player gets the other one
      const host = idx === 0, second = !!(p2 && p2.on);
      start.style.display = host ? "" : "none"; L("lobbyHost").style.display = host ? "" : "none";
      {
        const ro = L("lobbyDiffRO"), d = isDifficulty(G.lobbyDifficulty) ? G.lobbyDifficulty : DEFAULT_DIFFICULTY; // the joiner sees the host's difficulty, read-only
        ro.style.display = host ? "none" : ""; L("lobbyDiffROName").textContent = DIFFICULTY_CONFIG[d].label; L("lobbyDiffROBlurb").textContent = blurbFor(selectedMap, d);
      }
      if (host) {
        const friendReady = second && !!(G.readyMap && G.readyMap[seats[1]]);
        start.disabled = !friendReady; L("lobbyReady").style.display = "none";
        msgEl.style.color = second ? "#d9f26a" : "";
        msgEl.textContent = friendReady ? "Your friend is ready. You can start the game now." : second ? "Your friend joined. Waiting for them to press Ready..." : (p2 ? "Your friend left the game." : "Waiting for Player 2 to join. Send them the invite link.");
        if (p2 && !second) msgEl.style.color = "#ffb347";
        if (second !== hadSecond && hadSecond && !second) showHint("Your friend left the game"); // (also as a pop-up, in case the host looks elsewhere)
      } else {
        const iAmReady = !!(G.readyMap && G.readyMap[me]), rb = L("lobbyReady");
        rb.style.display = ""; rb.textContent = iAmReady ? "Ready ✓ (click to cancel)" : "Ready";
        msgEl.style.color = "#d9f26a"; msgEl.textContent = iAmReady ? (nameOf(me) || "Guest") + ", you are ready. Waiting for the host to start the game." : (nameOf(me) || "Guest") + ", you joined the game. Press Ready when you are set.";
      }
      hadSecond = second;
    }, 500);
    void hadSecond;
  }
}
// The "Play with a friend" and lobby panels never scroll: when the window is too short the whole panel is shrunk (zoom) until it fits.
{
  const fit = () => {
    for (const id of ["screen-coop", "screen-lobby"]) {
      const el = document.getElementById(id); if (!el || el.classList.contains("hidden")) continue;
      el.style.zoom = "1"; const h = el.scrollHeight, room = window.innerHeight * 0.97;
      el.style.zoom = h > room ? String(Math.max(0.4, room / h)) : "1";
    }
  };
  setInterval(fit, 400); window.addEventListener("resize", fit);
}
document.getElementById("menuStory").addEventListener("click", () => showScreen("screen-story"));
document.getElementById("backFromNewGame").addEventListener("click", () => showScreen("screen-menu"));
// How to Play is per mode: from the main menu you pick Easy / Medium / Hard / Lost Civilization; from the pause menu it shows the mode you are playing.
let howToMap = "forest", howToDiff = "easy";
function setHowToMode(map, diff) {
  howToMap = map; howToDiff = diff;
  const keys = map === "ruins" ? ["ruins", "ruins-" + diff] : [diff];
  document.querySelectorAll("#howtoBody > section[data-modes]").forEach((el) => el.classList.toggle("hidden", !el.dataset.modes.split(" ").some((m) => keys.includes(m))));
  document.querySelectorAll("#howtoTabs .howto-tab").forEach((t) => { t.classList.toggle("on", t.dataset.mode === diff); const sm = t.querySelector("small"); if (sm) sm.textContent = map === "ruins" ? "Ruins" : "Forest"; });
  const ul = document.querySelector("#howtoStrategies ul"); if (ul) ul.innerHTML = MODE_TIPS[map === "ruins" ? (diff === "medium" ? "ruinsMedium" : diff === "hard" ? "ruinsHard" : "ruins") : diff].map((t) => "<li>" + t + "</li>").join("");
}
let howToFromPick = false; // main menu: How to Play > pick the island > pick Easy / Medium / Hard. Pause menu: straight to the mode you are playing.
function openHowTo(inGame, map) {
  howToFromPick = !inGame;
  const tabs = document.getElementById("howtoTabs"); tabs.classList.toggle("locked", inGame);
  const m = inGame ? G.map : map, d = inGame ? (isDifficulty(G.difficulty) ? G.difficulty : "easy") : (tabs.dataset.last || "easy");
  setHowToMode(m === "ruins" ? "ruins" : "forest", d);
  showScreen("screen-instructions");
}
document.getElementById("howtoTabs").addEventListener("click", (e) => { const t = e.target.closest(".howto-tab"); if (!t) return; e.currentTarget.dataset.last = t.dataset.mode; setHowToMode(howToMap, t.dataset.mode); });
document.getElementById("menuHowTo").addEventListener("click", () => showScreen("screen-howto-pick"));
document.querySelectorAll(".howto-card").forEach((c) => c.addEventListener("click", () => openHowTo(false, c.dataset.map)));
document.getElementById("backFromInstructions").addEventListener("click", () => showScreen(G.paused ? "screen-pause" : howToFromPick ? "screen-howto-pick" : "screen-menu"));
document.getElementById("backFromHowToPick").addEventListener("click", () => showScreen("screen-menu"));
document.getElementById("btnPauseHowTo").addEventListener("click", () => openHowTo(true));
document.getElementById("backFromStory").addEventListener("click", () => showScreen("screen-menu"));
document.getElementById("menuSettings").addEventListener("click", () => showScreen("screen-settings"));
// Full screen (phones / tablets): hides the browser bars. Android Chrome and iPad can do it from a button; an iPhone cannot, there the game has to be
// added to the Home Screen (the manifest and the apple meta tags in index.html make that launch full screen).
{
  const btn = document.getElementById("fsBtn"), label = document.getElementById("fsLabel"), tip = document.getElementById("fsTip");
  const root = document.documentElement, canFs = !!(root.requestFullscreen || root.webkitRequestFullscreen);
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const standalone = () => window.navigator.standalone === true || (window.matchMedia && window.matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches);
  const sync = () => { if (label) label.textContent = isFs() ? "Exit full screen" : "Full screen"; if (btn && standalone()) btn.style.display = "none"; };
  let tipTimer = 0;
  const showTip = (text) => { if (!tip) return; tip.textContent = text; tip.classList.add("show"); clearTimeout(tipTimer); tipTimer = setTimeout(() => tip.classList.remove("show"), 9000); };
  if (btn) btn.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (isFs()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    if (!canFs) { showTip("To play full screen on iPhone: tap the Share button in Safari, choose Add to Home Screen, then open Castaway Isle from the new icon."); return; }
    try { await (root.requestFullscreen ? root.requestFullscreen({ navigationUI: "hide" }) : root.webkitRequestFullscreen()); }
    catch { showTip("Your browser did not allow full screen. Try the browser menu: Add to Home screen."); return; }
    try { if (screen.orientation && screen.orientation.lock) await screen.orientation.lock("landscape"); } catch { /* not allowed on this device: the player can still rotate it */ }
  });
  document.addEventListener("fullscreenchange", sync); document.addEventListener("webkitfullscreenchange", sync); sync();
}
function openPauseMenu() {
  if (!started || G.escaping || (G.view && G.view.gameOver)) return;
  closeWheel(false);
  G.paused = true;
  document.getElementById("overlay").classList.remove("hidden");
  document.getElementById("app").classList.remove("playing");
  const skipBtn = document.getElementById("btnPauseSkipTut"); if (skipBtn) skipBtn.style.display = isTouch && T.active ? "" : "none"; // phones: the tutorial can be skipped from here
  showScreen("screen-pause");
}
function closePauseMenu() {
  G.paused = false;
  document.getElementById("overlay").classList.add("hidden");
  document.getElementById("app").classList.add("playing");
  if (!isTouch) lockPointer();
}
function togglePauseMenu() { if (G.paused) closePauseMenu(); else openPauseMenu(); }
document.getElementById("btnPauseMenu").addEventListener("click", togglePauseMenu);
document.getElementById("btnPauseMenu").addEventListener("touchstart", (e) => { e.preventDefault(); togglePauseMenu(); });
document.getElementById("btnResume").addEventListener("click", closePauseMenu);
document.getElementById("btnRestartRun").addEventListener("click", () => {
  send({ type: "reset" });
  G.paused = false;
  document.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("selected"));
  selectedMap = null; selectedLevel = DEFAULT_LEVEL; resetDifficultyPick();
  document.getElementById("begin").disabled = true;
  deathSoundPlayed = false;
  showScreen("screen-newgame");
});
document.getElementById("btnQuitToMenu").addEventListener("click", () => {
  if (COOP_ROOM) { location.href = location.pathname; return; } // a shared game: leave it, the other player carries on (a reset would wipe the run for both)
  send({ type: "reset" });
  G.paused = false;
  document.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("selected"));
  selectedMap = null; selectedLevel = DEFAULT_LEVEL; resetDifficultyPick();
  document.getElementById("begin").disabled = true;
  deathSoundPlayed = false;
  showScreen("screen-menu");
  document.getElementById("app").classList.remove("playing");
});
document.getElementById("backFromSettings").addEventListener("click", () => showScreen("screen-menu"));
document.getElementById("tutSkip").addEventListener("click", () => endTutorial(true));
{ const b = document.getElementById("btnPauseSkipTut"); if (b) b.addEventListener("click", () => { endTutorial(true); closePauseMenu(); }); }
document.getElementById("tutOn").addEventListener("click", () => { T.enabled = true; saveTutorialPref(true); syncTutorialToggle(); });
document.getElementById("tutOff").addEventListener("click", () => { T.enabled = false; saveTutorialPref(false); syncTutorialToggle(); if (T.active) endTutorial(false); });
syncTutorialToggle();
refreshMenuBest();
for (const [id, key] of [["volSlider", "master"], ["musicSlider", "music"], ["sfxSlider", "sfx"], ["footSlider", "foot"]]) { // master / music / sound effects / footsteps (saved)
  const el = document.getElementById(id); if (!el) continue;
  el.value = Math.round(audioPrefs[key] * 100);
  el.addEventListener("input", (e) => { audioPrefs[key] = e.target.value / 100; if (key === "master") G.masterVolume = audioPrefs.master; applyAudioPrefs(); saveAudioPrefs(); });
}
function syncBreathToggle() { document.getElementById("breathOn").classList.toggle("selected", audioPrefs.breath); document.getElementById("breathOff").classList.toggle("selected", !audioPrefs.breath); }
document.getElementById("breathOn").addEventListener("click", () => { audioPrefs.breath = true; saveAudioPrefs(); syncBreathToggle(); });
document.getElementById("breathOff").addEventListener("click", () => { audioPrefs.breath = false; saveAudioPrefs(); syncBreathToggle(); });
syncBreathToggle();
// Look sensitivity: each player sets their own (it is kept on this device): Low / Medium / High, or anything in between with the slider (main menu settings and the pause menu).
function setSensitivity(v, save = true) {
  v = Math.min(2.5, Math.max(0.3, +v || 1)); G.sensitivity = v;
  for (const el of document.querySelectorAll(".sensRange")) el.value = String(Math.round(v * 100));
  for (const b of document.querySelectorAll(".sensPresets [data-sens]")) b.classList.toggle("selected", Math.abs(+b.dataset.sens - v) < 0.03);
  if (save) try { localStorage.setItem("castaway.sens", String(v)); } catch { /* storage unavailable */ }
}
for (const el of document.querySelectorAll(".sensRange")) el.addEventListener("input", (e) => setSensitivity(e.target.value / 100));
for (const b of document.querySelectorAll(".sensPresets [data-sens]")) b.addEventListener("click", () => setSensitivity(+b.dataset.sens));
{ let saved = null; try { saved = localStorage.getItem("castaway.sens"); } catch { /* ignore */ } setSensitivity(saved ? +saved : 1, false); }
// Which graphics tier a phone starts on (low / medium / high), from its GPU name, memory and cores. It steps down one tier if it runs under 40 fps for 3 seconds (below), and never goes back up by itself; Settings > Graphics changes it by hand.
function detectPhoneTier() {
  if (!PHONE) return "high";
  let gpu = ""; try { const gl = renderer.getContext(), ext = gl.getExtension("WEBGL_debug_renderer_info"); gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ""; } catch { /* unknown */ }
  const cores = navigator.hardwareConcurrency || 0, mem = navigator.deviceMemory || 0; let t = 1; // 0 low, 1 medium, 2 high
  if (/swiftshader|software|llvmpipe|basic render/i.test(gpu)) t = 0;
  else if (/apple/i.test(gpu)) t = cores >= 6 ? 2 : cores >= 4 ? 1 : 0; // iPhones: the A12 and newer have 6 cores, the old ones 2
  else {
    const ad = /adreno.*?(\d{3})/i.exec(gpu), ma = /mali-g(\d+)/i.exec(gpu);
    if (ad) t = +ad[1] >= 730 ? 2 : +ad[1] >= 700 ? 1 : 0; // common midrange Adreno 6xx chips (such as 619) start on Low to avoid stutter
    else if (/immortalis/i.test(gpu)) t = 2;
    else if (ma) { const n = +ma[1]; t = n >= 710 || (n >= 78 && n < 100) ? 2 : n >= 72 && n < 100 ? 1 : n >= 52 && n < 100 ? 0 : 1; }
    else if (/mali-t|powervr|videocore|vivante/i.test(gpu)) t = 0;
    else t = cores >= 8 ? 1 : 0;
  }
  if (cores && cores <= 2) t = 0; else if (cores && cores <= 4) t = Math.min(t, 1);
  if (mem && mem <= 2) t = 0; else if (mem && mem <= 3) t = Math.min(t, 1); else if (mem && mem <= 4 && /android/i.test(navigator.userAgent)) t = 0;
  return ["low", "medium", "high"][t];
}
G.phoneAdj = 1; // (the share of the tier's pixels: always 1 now, a slow phone loses scenery detail (G.detail) instead of sharpness)
G.tier = detectPhoneTier();
if (LIGHT_MODELS && PHONE) G.tier = "low"; // a phone on the light models is a slow one: it starts on the lowest tier (Settings > Graphics still changes it)
G.lite = () => PHONE && (LIGHT_MODELS || ((G.tier !== "high") && ((navigator.deviceMemory || 4) <= 3 || /android/i.test(navigator.userAgent)))); // Android phones use the lighter vegetation and zero-MSAA profile when on Low
const polish = installPolish({ THREE, camera, renderer, composer, bloomPass, scene, sun, scatter, ShaderPass, applyScatterDetail, scale: () => G.phoneAdj || 1, tier: G.tier, lite: () => G.lite(), detail: () => G.detail || 0 });
try { // is the browser drawing with the CPU? (hardware acceleration switched off, or no usable GPU driver)
  const gl = renderer.getContext(), ext = gl.getExtension("WEBGL_debug_renderer_info");
  G.gpuName = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
  if (/swiftshader|software|llvmpipe|basic render|microsoft basic/i.test(G.gpuName)) {
    G.softwareGL = true;
    if (polish.level !== "low") polish.setQuality("low", true); // (not saved: once the browser uses the graphics card again, the game is on High again)
    console.warn("[castaway] software rendering detected (" + G.gpuName + "): graphics set to Low. Turn on hardware acceleration in the browser for a smooth game.");
  }
} catch { /* no renderer info: the frame-time watcher still lowers the graphics when needed */ }
for (const lv of ["Low", "Medium", "High"]) document.getElementById("qual" + lv).addEventListener("click", () => polish.setQuality(lv.toLowerCase()));
{ // Settings > 3D Models: Standard / Light (kept in localStorage, the page reloads so the other files are fetched)
  const std = document.getElementById("modelsStd"), lite = document.getElementById("modelsLite");
  std.classList.toggle("selected", !LIGHT_MODELS); lite.classList.toggle("selected", LIGHT_MODELS);
  for (const [btn, want] of [[std, false], [lite, true]]) btn.addEventListener("click", () => { if (want === LIGHT_MODELS) return; try { localStorage.setItem("castaway.models", want ? "light" : "standard"); } catch { /* storage unavailable */ } location.reload(); });
}

const DEFAULT_LEVEL = 1; // the difficulty picker is gone: every game is played on Calm Shores' rules (change this number to retune: 1 calm, 2 restless, 3 storm)
let selectedDifficulty = DEFAULT_DIFFICULTY; // Easy / Medium / Hard (Whispering Forest only): the host's pick, sent with the new game; the picker itself comes in phase 4
function pickDifficulty(v) { if (!isDifficulty(v)) return; selectedDifficulty = v; if (COOP_ROOM) send({ type: "difficulty", value: v }); } // (the server only listens to the host)
let selectedMap = null, selectedLevel = DEFAULT_LEVEL, started = false, deathSoundPlayed = false;
document.querySelectorAll("#charPick .pick-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    G.character = btn.dataset.char;
    document.querySelectorAll("#charPick .pick-btn").forEach((b) => b.classList.toggle("selected", b === btn));
  });
});
function refreshBeginState() { document.getElementById("begin").disabled = !(selectedMap && selectedLevel); }
document.querySelectorAll("#mapPick .pick-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedMap = btn.dataset.map;
    document.querySelectorAll("#mapPick .pick-btn").forEach((b) => b.classList.toggle("selected", b === btn));
    syncDiffCards(); refreshBeginState();
  });
});
// ── Easy / Medium / Hard: the cards are made from DIFFICULTY_CONFIG (the texts live there); on the Lost Civilization the modes only change the zombies (blurbFor) ──
function syncDiffCards() {
  for (const id of ["diffBox", "lobbyDiffBox"]) { const el = document.getElementById(id); if (el) el.style.display = ""; }
  document.querySelectorAll("#levels .pick-btn").forEach((b) => { const sp = b.querySelector("span"); if (sp) sp.textContent = blurbFor(selectedMap, b.dataset.diff); });
  for (const sel of ["#levels .pick-btn", "#lobbyLevel .pick-btn"]) document.querySelectorAll(sel).forEach((b) => b.classList.toggle("selected", b.dataset.diff === selectedDifficulty));
  const bl = document.getElementById("lobbyDiffBlurb"); if (bl) bl.textContent = blurbFor(selectedMap, selectedDifficulty);
}
function resetDifficultyPick() { selectedDifficulty = DEFAULT_DIFFICULTY; syncDiffCards(); }
{
  const lv = document.getElementById("levels"), ll = document.getElementById("lobbyLevel");
  if (lv) lv.innerHTML = DIFFICULTIES.map((d) => '<button class="pick-btn" data-diff="' + d + '"><strong>' + DIFFICULTY_CONFIG[d].label + "</strong><span>" + DIFFICULTY_CONFIG[d].blurb + "</span></button>").join("");
  if (ll) ll.innerHTML = DIFFICULTIES.map((d) => '<button class="pick-btn" data-diff="' + d + '"><strong>' + DIFFICULTY_CONFIG[d].label + "</strong></button>").join("");
  for (const sel of ["#levels .pick-btn", "#lobbyLevel .pick-btn"]) document.querySelectorAll(sel).forEach((btn) => btn.addEventListener("click", () => { pickDifficulty(btn.dataset.diff); syncDiffCards(); refreshBeginState(); }));
  syncDiffCards();
}
// Building the island blocks the browser for a moment, so a spinner is painted FIRST (over the menu picture, dimmed), then the world is
// built, the shaders are compiled while the spinner is still up, and the spinner fades out once the first frames are on screen.
// Things that would otherwise be prepared the first time they are needed (a hitch in the middle of play): every footstep / jump sound,
// the shaders and textures of objects that are hidden until something happens (the opened locker, pickups, night creatures, the
// Warden...), and the first frame of the post-processing chain. It all happens here, behind the loading spinner.
async function warmUp() {
  const yieldUi = () => new Promise((r) => setTimeout(r, 0));
  if (DEBUG && new URLSearchParams(location.search).get("nowarm") === "1") return; // tests: compare with / without the warm-up
  try { for (const k of footsteps.warmKeys()) { footsteps.warmOne(k); await yieldUi(); } } catch { /* no audio yet: they render on first use */ }
  try { if (!bigTerrain) buildBigTerrain(); } catch { /* drawn on first use instead */ } // the big map's ground (half a second of work) is drawn now, not when M is first pressed
  await yieldUi();
  if (G.map === "forest" || (G.map === "ruins" && (G.difficulty === "medium" || G.difficulty === "hard"))) await Promise.race([preloadZombieModels(), new Promise((r) => setTimeout(r, 6000))]); // the sealed cave's zombie bodies (a slow connection: they simply load later)
  const hidden = [];
  scene.traverse((o) => { if (!o.visible && !o.isLight) hidden.push(o); });
  for (const o of hidden) o.visible = true; // three only prepares what is visible
  const waiting = [zombieWarmGroup(), wardenWarmGroup()].filter(Boolean); // the zombies' and the boss's bodies are not in the world until they appear: they wait below it for this warm-up only
  for (const g of waiting) scene.add(g);
  try {
    if (renderer.compileAsync) await renderer.compileAsync(scene, camera); else renderer.compile(scene, camera);
    await yieldUi();
    composer.render(); // one throw-away frame: uploads geometry / textures and builds the post-processing shaders
  } catch { /* the first real frame does it instead */ }
  finally { for (const o of hidden) o.visible = false; for (const g of waiting) scene.remove(g); }
}
let loadingBusy = false;
function runWithLoader(work) {
  if (loadingBusy) return;
  loadingBusy = true;
  const el = document.getElementById("loading");
  document.querySelectorAll("#overlay > .screen").forEach((sc) => sc.classList.add("hidden")); // only the background picture stays
  el.classList.add("show");
  requestAnimationFrame(() => setTimeout(async () => { // let the spinner paint before the heavy work starts
    try {
      await Promise.race([Promise.all(modelsLoading), new Promise((r) => setTimeout(r, 15000))]); // wait for the tree / creature models (but never hang on a slow connection)
      await work();
      await warmUp();
      try { const other = (G.seats || []).find((id) => id !== G.you), ch = other && (G.chars || {})[other]; if (ch) remote.prebuild(ch); } catch { /* it is built when they first appear */ } // (the friend's castaway is built now, not in the middle of a frame)
    } catch (err) {
      console.error("starting the game failed:", err);
      try { // never leave the player on a blank dimmed picture: say so, then back to the new-game screen
        const msg = el.querySelector(".msg"), keep = msg.textContent;
        msg.textContent = "Could not start the game. Check the connection and try again.";
        await new Promise((r) => setTimeout(r, 2200));
        msg.textContent = keep;
        document.getElementById("app").classList.remove("playing");
        document.getElementById("overlay").classList.remove("hidden");
        showScreen("screen-newgame");
      } catch { /* nothing more to do */ }
    } finally {
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => { el.classList.remove("show"); loadingBusy = false; }, 250)));
    }
  }, 60));
}
document.getElementById("begin").addEventListener("click", () => {
  if (!selectedMap || !selectedLevel || loadingBusy) return;
  if (new URLSearchParams(location.search).get("room") && G.seats && G.seats.length > 1 && G.view && G.view.levelLocked && !G.view.gameOver && !confirm("A shared game is already running. A new expedition restarts it for BOTH players. Start a new one?")) return;
  if (!isTouch) lockPointer(); // asked now, while the click still counts as a user gesture
  runWithLoader(async () => {
    deathSoundPlayed = false;
    G.level = selectedLevel;
    send(joinMsg()); // (the name typed after the page opened has not reached the server yet in a one-player game; it goes with the start, so the stats show it)
    send({ type: "reset" });
    send({ type: "action", action: { type: "select_level", level: selectedLevel, difficulty: selectedDifficulty, map: selectedMap, seed: testSeed() } });
    const run = await waitForNewRun(selectedMap); // the server chooses the seed and where everything is
    if (!run) throw new Error("the game server did not start a new run");
    await buildWorld(selectedMap, run.seed, run.layout, run.partAt);
    setMenuMode(false);
    startTutorial();
    resetExploration();
    G.inv = null; G.sprintingNow = false; G.vel = null; G.relYaw = 0;
    resetRunStats();
    document.getElementById("overlay").classList.add("hidden");
    document.getElementById("app").classList.add("playing");
    if (!started) { started = true; animate(); }
    if (G.softwareGL && !G.softwareGLTold) { G.softwareGLTold = true; setTimeout(() => showHint("Your browser is drawing with the CPU (hardware acceleration is off). Turn it on in the browser settings > System for a smooth game."), 1500); }
  });
});

// every browser plays in its own room (kept in localStorage so Continue / refresh finds the same game), so several people can use one
// server at the same time without taking each other's seat. ?room=name still picks a shared room on purpose.
const room = new URLSearchParams(location.search).get("room") || (() => {
  try {
    let r = localStorage.getItem("hf:game:room");
    if (!r) { r = "g-" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); localStorage.setItem("hf:game:room", r); }
    return r;
  } catch { return "main"; }
})();
// The server issues a secret token the first time this browser joins a room ({type:"welcome"}); joining that room again needs it, so nobody can take this seat by sending our playerId.
function roomToken(set) {
  try { const all = JSON.parse(localStorage.getItem("hf:game:tokens") || "{}"); if (set !== undefined) { if (set) all[room] = set; else delete all[room]; localStorage.setItem("hf:game:tokens", JSON.stringify(all)); } return all[room] || ""; } catch { return ""; }
}
const joinMsg = () => ({ type: "join", playerId: playerId(), token: roomToken(), ch: G.character || "castaway", name: G.myName || "" });
// The names of the two players (typed in the co-op menu or the lobby; nobody typed one: "Guest" for you, "Friend" for the other player).
function lockPointer() { // asks for the mouse; skipped quietly when the page is in a background tab / not focused / not allowed (WrongDocumentError, SecurityError), the next click on the game captures it
  try { if (document.pointerLockElement === renderer.domElement || !document.hasFocus() || document.visibilityState !== "visible") return; const r = renderer.domElement.requestPointerLock(); if (r && r.catch) r.catch(() => { }); } catch { /* not allowed right now */ }
}
function cleanPlayerName(s) { return String(s || "").normalize("NFC").replace(/[^\p{L}\p{N} _.'-]/gu, "").replace(/\s+/g, " ").slice(0, 16).trim(); }
try { G.myName = cleanPlayerName(localStorage.getItem("hf:coop:name")); } catch { G.myName = ""; }
// a player's name: from the server's list, or (when the server is older and does not keep names) from the player's own message in the game ("nm")
function nameOf(id) { if (id && id === G.you) return G.myName || ""; return (G.names || {})[id] || (G.evtNames || {})[id] || ""; } // (our own name is always what is typed in the box right now, not the server's older copy)
function friendName() { const other = (G.seats || []).find((id) => id !== G.you); return (other && nameOf(other)) || "Friend"; }
function playerId() {
  const key = "hf:game:playerId";
  let id = localStorage.getItem(key);
  if (!id) { id = Math.random().toString(36).slice(2, 10); localStorage.setItem(key, id); }
  return id;
}
const PING = "__ping", PONG = "__pong";
let socket = null, retry = 0, wasOpen = false;
// A small banner for the connection: yours ("Connection lost, reconnecting...") or your friend's ("Friend disconnected, waiting...").
const netBannerEl = document.getElementById("netBanner");
function setNetBanner(text) { if (!netBannerEl) return; if (text) { netBannerEl.textContent = text; netBannerEl.style.display = ""; } else netBannerEl.style.display = "none"; }
let partnerGoneAt = 0;
function updatePartnerBanner() { // two seats, and the other one is not connected: tell the player, the game goes on
  const me = G.you, seats = G.seats || [];
  if (!socket || socket.readyState !== WebSocket.OPEN) return; // (our own banner is showing)
  const other = seats.find((id) => id !== me), gone = seats.length > 1 && me && seats.includes(me) && other && !(G.onlineIds || []).includes(other);
  if (!gone) { partnerGoneAt = 0; setNetBanner(""); return; }
  if (!partnerGoneAt) partnerGoneAt = performance.now();
  setNetBanner(performance.now() - partnerGoneAt < 60000 ? friendName() + " disconnected, waiting for them to come back..." : friendName() + " left. You can keep playing; they can still rejoin with the link.");
}
function connect() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(proto + "//" + location.host + "/ws/" + encodeURIComponent(room));
  socket.addEventListener("open", () => { retry = 0; wasOpen = true; setNetBanner(""); send(joinMsg()); });
  socket.addEventListener("message", (ev) => {
    if (ev.data === PONG) return;
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === "state") {
      G.view = dbgView(msg.view); G.status = msg.status;
      G.spectator = !!(msg.you && Array.isArray(msg.seats) && !msg.seats.includes(msg.you));
      G.seats = Array.isArray(msg.seats) ? msg.seats : []; G.you = msg.you; G.online = msg.connected || 0; G.chars = msg.chars || {}; G.names = msg.names || {}; G.onlineIds = msg.onlineIds || []; G.readyMap = msg.ready || {};
      if (started && G.prevOnline && G.seats.length > 1) { if (G.online > G.prevOnline) showHint(friendName() + " joined the game"); else if (G.online < G.prevOnline) showHint("Your friend left the game"); }
      G.prevOnline = G.online; G.partner = msg.partner || null; updatePartnerBanner();
      G.ground = msg.ground || [];
      G.lobbyDifficulty = isDifficulty(msg.difficulty) ? msg.difficulty : DEFAULT_DIFFICULTY; if (G.view && G.view.levelLocked) G.difficulty = isDifficulty(G.view.difficulty) ? G.view.difficulty : DEFAULT_DIFFICULTY;
      {
        const had = G.carry; G.corpses = msg.corpses || {}; G.carry = msg.carry || null; remote.syncCorpses(G.corpses, G.carry); // a fallen player's body, and who carries it (the same on both screens)
        if (G.carry && G.carry.carrier === G.you && !(had && had.carrier === G.you && had.body === G.carry.body)) onCarryStart(G.carry.ago);
      }
    }
    else if (msg.type === "welcome") { if (msg.playerId === playerId() && typeof msg.token === "string") roomToken(msg.token); }
    else if (msg.type === "snap") { // the server did not believe a position (too fast): back to the last one it accepted
      if (player && typeof msg.x === "number" && typeof msg.z === "number" && (msg.c || "") === (G.inCave || "")) { player.position.set(msg.x, msg.y, msg.z); if (G.vel) { G.vel.x = 0; G.vel.z = 0; } }
    }
    else if (msg.type === "evt") onEvt(msg);
    else if (msg.type === "peer") remote.onPeer(msg);
    else if (msg.type === "peer_left") remote.onLeft(msg.id);
    else if (msg.type === "error" && msg.error === "bad token") { // this id belongs to somebody else here (the saved token is gone or wrong): start over as a new player
      try { localStorage.removeItem("hf:game:playerId"); } catch { /* none */ } roomToken(null); send(joinMsg());
    }
    else if (msg.type === "error" && performance.now() - (G.lastShareAt || -1e9) < 2000) { // a drop / pick-up the server refused: say why (an old server does not know the action at all)
      showHint(msg.error === "unknown action type" ? "The game server is out of date: close it and start it again" : "Could not do that: " + msg.error); sfxDenied(); console.warn("game error:", msg.error);
    }
    else if (msg.type === "error") { G.lastError = { error: msg.error, at: performance.now() }; if (pairOn() && (msg.error === "already taken" || msg.error === "already looted")) { showHint("Your friend already took this"); syncNodes(); } console.warn("game error:", msg.error); }
  });
  socket.addEventListener("close", () => {
    retry = Math.min(retry + 1, 6);
    if (wasOpen) setNetBanner("Connection lost. Reconnecting..."); // (the game keeps running here; your seat is kept for a minute)
    else if (retry >= 2) setNetBanner("Cannot reach the game server. Trying again...");
    setTimeout(connect, 500 * 2 ** (retry - 1) + Math.random() * 400); // backoff with a little jitter, so two players do not retry in lockstep
  });
  socket.addEventListener("error", () => { /* the close event follows and does the retrying */ });
}
function send(msg) { if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg)); }
// Two-player game: where I am, about ten times a second, for the other player's screen (server.js passes it on, remote-players.js draws it).
const posSent = { t: 0, x: 0, z: 0 };
function sendPos(now) {
  const dtS = Math.max(0.05, (now - posSent.t) / 1000), tpl = characterTemplates[attachedCharacterKey], p = player.position;
  const sp = posSent.t ? Math.hypot(p.x - posSent.x, p.z - posSent.z) / dtS : 0;
  posSent.t = now; posSent.x = p.x; posSent.z = p.z;
  const a = tpl ? (tpl.sprintFx || tpl.state === "run" ? 2 : tpl.state === "walk" ? 1 : 0) : 0;
  const jumped = posSent.t && Math.hypot(p.x - posSent.px, p.z - posSent.pz) > 30 * dtS + 4; // a deliberate teleport (the drive out, a cave stair): the server believes it, once in a while
  posSent.px = p.x; posSent.pz = p.z;
  const v = G.view, now2 = performance.now();
  if (G.hasBreaker && !G.hadBreaker) { G.actK = 2; G.actUntil = now2 + 1800; G.hammerShowUntil = now2 + 3200; } // I have just taken a hammer: the friend sees me bend down and then hold it a moment
  G.hadBreaker = !!G.hasBreaker;
  const hammer = !!G.hasBreaker && (now2 < gear.breakUntil || now2 < (G.hammerShowUntil || 0));
  const gb = v ? (v.hasGun ? 1 : 0) | (v.hasSpear ? 2 : 0) | (G.hasBane ? 4 : 0) | (G.hasTorch ? 8 : 0) | (G.hasFlashlight ? 16 : 0) | (v.hasShotgun ? 32 : 0) : 0, hb = hammer ? 4 : gear.shown === "gun" ? 1 : gear.shown === "spear" ? 2 : gear.shown === "bane" ? 3 : gear.shown === "shotgun" ? 5 : 0;
  if (pairOn()) { syncNodes(); syncPickups(); if (now2 - (G.nmAt || 0) > 4000) { G.nmAt = now2; sendEvt("nm", { n: G.myName || "" }); } } // (and our own name, now and then: the friend may have joined a moment ago)
  const act = G.hasBreaker && now2 < gear.breakUntil ? 5 : G.digging ? 3 : now2 < (G.actUntil || 0) ? G.actK | 0 : G.carry && G.carry.carrier === G.you ? 6 : 0; // 6: carrying a fallen teammate // 5: really swinging the hammer at the stones (holding it is not a swing)
  const jmp = G.jumpWind > 0 ? 1 : G.jumpY > 0 ? 2 : G.landT > 0 ? 3 : 0, jv = jmp === 1 ? G.jumpWind : jmp === 2 ? G.jumpAir || 0 : jmp === 3 ? G.landT : 0, onLadder = !!(G.climbPose && G.climbPose.amt > 0.5); // the friend's avatar jumps and climbs like I do: j 1 take-off / 2 in the air / 3 landing (jv: its clock), cl on a ladder
  send({ type: "pos", act, j: jmp, jv: +jv.toFixed(2), cl: onLadder ? 1 : 0, g: gb, h: hb, t: G.hasTorch ? (G.torchStowed ? 1 : 2) : 0, f: G.flashOn ? 1 : 0, tp: jumped ? 1 : 0, x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3), yaw: +player.rotation.y.toFixed(3), sp: +Math.min(sp, 20).toFixed(2), a, ch: attachedCharacterKey || G.character || "castaway", c: G.inCave || "" });
}
setInterval(() => { if (socket && socket.readyState === WebSocket.OPEN) socket.send(PING); }, 30000);

// ── Main menu scene: sunset beach with the two castaways ─────────────────────
// A separate Scene rendered with the same renderer while a menu screen is showing (before the first run and
// after quitting to the menu). Nothing here touches the game scene, its lights or its RNG.
const MENU_SCREENS = new Set(["screen-menu", "screen-coop", "screen-lobby", "screen-newgame", "screen-instructions", "screen-howto-pick", "screen-story", "screen-settings"]);
const menu = { scene: new THREE.Scene(), cam: new THREE.PerspectiveCamera(36, 1, 0.1, 600), t: 0, chars: [], water: null, waterBase: null, glitter: null, dust: null, trees: 0, ready: false };
const MENU_CHAR_HEIGHT = 2.8;
function menuGradientTexture(inner, outer) {
  const c = document.createElement("canvas"); c.width = 128; c.height = 128;
  const g = c.getContext("2d"), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, inner); gr.addColorStop(1, outer);
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
// ── golden-hour props around the castaways: campfire + pack + spear (left), chest + lantern (right), palms, cliffs, far island ──
function addMenuProps() {
  const sc = menu.scene;
  const mat = (c, r = 0.9, extra) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: r, flatShading: true }, extra || {}));
  const wood = mat(0x4a3220), darkWood = mat(0x2c1c0e), stone = mat(0x5d5852), leafMat = mat(0x2f6b2a, 0.8, { side: THREE.DoubleSide });
  const add = (parent, geo, m, x, y, z, rx, ry, rz) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx || 0, ry || 0, rz || 0); o.castShadow = true; parent.add(o); return o; };
  // campfire
  const left = new THREE.Group(), right = new THREE.Group(); sc.add(left, right); menu.propsL = left; menu.propsR = right; // placed at the screen edges by layoutMenu()
  const fire = new THREE.Group(); left.add(fire);
  for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; add(fire, new THREE.DodecahedronGeometry(0.2 + (i % 3) * 0.04, 0), stone, Math.cos(a) * 0.78, 0.1, Math.sin(a) * 0.78, i, i * 2, 0); }
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2 + 0.4; add(fire, new THREE.CylinderGeometry(0.09, 0.11, 1.25, 6), i % 2 ? wood : darkWood, Math.cos(a) * 0.32, 0.3, Math.sin(a) * 0.32, Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9); }
  const flames = [];
  for (const [r, h, c, o] of [[0.4, 1.2, 0xff4d10, 0.6], [0.3, 1.0, 0xff8a22, 0.65], [0.18, 0.75, 0xffd45a, 0.75]]) {
    const f = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    f.position.y = 0.35 + h / 2; fire.add(f); flames.push(f);
  }
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: menuGradientTexture("rgba(255,170,60,0.9)", "rgba(255,100,20,0)"), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  glow.scale.set(2.2, 2.2, 1); glow.position.y = 0.8; glow.material.opacity = 0.7; fire.add(glow);
  const light = new THREE.PointLight(0xff8a3c, 26, 14, 2); light.position.set(0, 1.0, 0.4); fire.add(light);
  const N = 36, sp = new Float32Array(N * 3), sv = new Float32Array(N);
  for (let i = 0; i < N; i++) { sp[i * 3] = (Math.random() - 0.5) * 0.5; sp[i * 3 + 1] = Math.random() * 3; sp[i * 3 + 2] = (Math.random() - 0.5) * 0.5; sv[i] = 0.5 + Math.random(); }
  const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(sp, 3));
  const sparks = new THREE.Points(sg, new THREE.PointsMaterial({ size: 0.09, map: makeDotTexture(), color: 0xffa23c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  sparks.position.y = 0.5; fire.add(sparks);
  menu.fire = { flames, glow, light, sparks, sv };
  // backpack + spear next to the fire
  const pack = new THREE.Group(); pack.position.set(-1.5, 0, -1.4); pack.rotation.y = 0.5; left.add(pack);
  const body = add(pack, new THREE.SphereGeometry(0.5, 10, 8), mat(0x6a4a2a, 0.95), 0, 0.5, 0); body.scale.set(0.95, 1.1, 0.7);
  add(pack, new THREE.BoxGeometry(0.9, 0.12, 0.08), darkWood, 0, 0.5, 0.35); add(pack, new THREE.BoxGeometry(0.12, 0.8, 0.08), darkWood, 0, 0.5, 0.33);
  const spear = new THREE.Group(); spear.position.set(-2.1, 0, -1.7); spear.rotation.set(0.15, 0.4, -0.2); left.add(spear);
  add(spear, new THREE.CylinderGeometry(0.03, 0.03, 2.7, 6), wood, 0, 1.35, 0); add(spear, new THREE.ConeGeometry(0.07, 0.3, 5), mat(0xc9bc8a, 0.5), 0, 2.85, 0);
  // chest + lantern on the right
  const chest = new THREE.Group(); chest.rotation.y = -0.35; right.add(chest);
  add(chest, new THREE.BoxGeometry(1.2, 0.6, 0.78), wood, 0, 0.3, 0); add(chest, new THREE.BoxGeometry(1.24, 0.14, 0.82), darkWood, 0, 0.66, 0);
  for (const x of [-0.45, 0.45]) add(chest, new THREE.BoxGeometry(0.08, 0.7, 0.84), mat(0x2a2a2a, 0.5, { metalness: 0.6 }), x, 0.33, 0);
  const cloth = add(chest, new THREE.PlaneGeometry(0.9, 0.6), mat(0xd9c9a0, 1), -0.2, 0.74, 0.1, -Math.PI / 2, 0.3, 0); cloth.material.side = THREE.DoubleSide;
  const lantern = new THREE.Group(); lantern.position.set(0.35, 0.73, -0.05); chest.add(lantern);
  add(lantern, new THREE.CylinderGeometry(0.15, 0.17, 0.5, 8), new THREE.MeshStandardMaterial({ color: 0xffb347, emissive: 0xffa23c, emissiveIntensity: 2.2, transparent: true, opacity: 0.92 }), 0, 0.3, 0);
  add(lantern, new THREE.CylinderGeometry(0.19, 0.19, 0.06, 8), darkWood, 0, 0.03, 0); add(lantern, new THREE.CylinderGeometry(0.1, 0.19, 0.1, 8), darkWood, 0, 0.58, 0);
  const lg = new THREE.Sprite(new THREE.SpriteMaterial({ map: menuGradientTexture("rgba(255,190,90,0.85)", "rgba(255,140,40,0)"), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); lg.scale.set(1.8, 1.8, 1); lg.position.y = 0.3; lantern.add(lg);
  const ll = new THREE.PointLight(0xffa24a, 10, 8, 2); ll.position.set(0, 0.4, 0.3); lantern.add(ll);
  menu.lantern = { glow: lg, light: ll };
  // palms framing the top corners
  const palm = (x, z, lean, s) => {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(s); sc.add(g);
    let px = 0, py = 0, ang = lean;
    for (let k = 0; k < 7; k++) { const len = 1.1; add(g, new THREE.CylinderGeometry(0.2 - k * 0.012, 0.22 - k * 0.012, len, 7), mat(0x5a4330, 1), px + Math.sin(ang) * len / 2, py + Math.cos(ang) * len / 2, 0, 0, 0, -ang); px += Math.sin(ang) * len; py += Math.cos(ang) * len; ang += 0.045 * Math.sign(lean); }
    const crown = new THREE.Group(); crown.position.set(px, py, 0); g.add(crown);
    for (let f = 0; f < 9; f++) {
      const geo = new THREE.PlaneGeometry(0.75, 3.4, 1, 6); geo.translate(0, 1.7, 0);
      const p = geo.attributes.position; for (let i = 0; i < p.count; i++) { const yy = p.getY(i); p.setZ(i, -0.1 * yy * yy); p.setX(i, p.getX(i) * (1 - yy / 4.4)); }
      geo.computeVertexNormals();
      const leaf = new THREE.Mesh(geo, leafMat); leaf.rotation.set(-(Math.PI / 2 - 0.55 + (f % 2) * 0.25), 0, 0);
      const pivot = new THREE.Group(); pivot.rotation.y = (f / 9) * Math.PI * 2; pivot.add(leaf); crown.add(pivot);
    }
    return g;
  };
  palm(-8.2, -3.0, 0.3, 0.95); palm(-10.2, -6.0, 0.2, 0.85); palm(8.6, -3.5, -0.3, 0.9); palm(10.8, -6.5, -0.2, 0.8);
  // cliffs on the left, a far island on the right
  const cliff = mat(0x6a5440, 1), moss = mat(0x3d6b2f, 1);
  for (const [x, y, z, sx, sy, sz] of [[-30, 4, -40, 6, 6, 5], [-38, 2, -34, 5, 5, 5], [-24, 2, -48, 6, 5, 5]]) {
    const c = add(sc, new THREE.DodecahedronGeometry(1, 0), cliff, x, y, z); c.scale.set(sx, sy, sz); c.castShadow = false;
    const m2 = add(sc, new THREE.IcosahedronGeometry(1, 0), moss, x, y + sy * 0.85, z); m2.scale.set(sx * 0.85, sy * 0.35, sz * 0.85); m2.castShadow = false;
  }
  const island = new THREE.Mesh(new THREE.ConeGeometry(34, 9, 10), new THREE.MeshStandardMaterial({ color: 0x7f78a4, roughness: 1, flatShading: true })); island.position.set(85, 3.2, -120); sc.add(island);
}
function buildMenuScene() {
  const sc = menu.scene;
  sc.fog = new THREE.FogExp2(0xf0a878, 0.011);
  // gradient sky with a setting sun
  const sunDir = new THREE.Vector3(0.5, 0.1, -1).normalize(); // sun low on the right, like the key art
  const sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 20), new THREE.ShaderMaterial({
    uniforms: {
      top: { value: new THREE.Color(0x2d3f7a) }, mid: { value: new THREE.Color(0xe2889a) }, horizon: { value: new THREE.Color(0xffb054) },
      sea: { value: new THREE.Color(0x2a4a6a) }, sunCol: { value: new THREE.Color(0xffd9a0) }, sunDir: { value: sunDir },
    },
    vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 sea; uniform vec3 sunCol; uniform vec3 sunDir; varying vec3 vDir;" +
      "void main(){ float h = clamp(vDir.y, -0.2, 1.0); vec3 col = mix(horizon, mid, smoothstep(0.0, 0.22, h)); col = mix(col, top, smoothstep(0.18, 0.75, h));" +
      "float s = max(dot(normalize(vDir), sunDir), 0.0); col += sunCol * (pow(s, 900.0) * 3.0 + pow(s, 40.0) * 0.55 + pow(s, 6.0) * 0.18);" +
      "col = mix(col, sea, smoothstep(0.0, -0.06, vDir.y)); gl_FragColor = vec4(col, 1.0);\n" +
      "#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}",
    side: THREE.BackSide, depthWrite: false, fog: false,
  }));
  sky.renderOrder = -10; sc.add(sky);
  // light: warm low sun from behind-left, soft blue sky fill, warm key from the camera side
  sc.add(new THREE.HemisphereLight(0xffc9a0, 0x1b3550, 0.85));
  const rim = new THREE.DirectionalLight(0xffa050, 2.8); rim.position.set(14, 6, -20); sc.add(rim);
  const key = new THREE.DirectionalLight(0xffe0c0, 1.5); key.position.set(4, 5, 10); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = -8; key.shadow.camera.right = 8; key.shadow.camera.top = 6; key.shadow.camera.bottom = -4; key.shadow.camera.far = 40; key.shadow.bias = -0.0008;
  sc.add(key);
  // sea (gently animated) + sun glitter
  const wg = new THREE.PlaneGeometry(240, 240, 72, 72); wg.rotateX(-Math.PI / 2);
  menu.waterBase = Float32Array.from(wg.attributes.position.array);
  menu.water = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x174f72, roughness: 0.28, metalness: 0.25, flatShading: true }));
  menu.water.position.y = -0.55; menu.water.receiveShadow = true; sc.add(menu.water);
  menu.glitter = new THREE.Mesh(new THREE.PlaneGeometry(26, 150), new THREE.MeshBasicMaterial({ map: menuGradientTexture("rgba(255,214,150,0.9)", "rgba(255,170,90,0)"), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.8 }));
  menu.glitter.rotation.x = -Math.PI / 2; menu.glitter.position.set(sunDir.x * 70, -0.5, -75); sc.add(menu.glitter);
  // beach
  const sand = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 11.5, 1.0, 56), new THREE.MeshStandardMaterial({ color: 0xe9cf98, roughness: 1 }));
  sand.position.set(0, -0.5, -1.2); sand.scale.set(1.3, 1, 0.62); sand.receiveShadow = true; sc.add(sand);
  const wet = new THREE.Mesh(new THREE.RingGeometry(9.4, 10.6, 56), new THREE.MeshBasicMaterial({ color: 0xffe8c8, transparent: true, opacity: 0.35, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
  wet.rotation.x = -Math.PI / 2; wet.position.set(0, -0.04, -1.2); wet.scale.set(1.3, 0.62, 1); sc.add(wet);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6f6a66, roughness: 0.95, flatShading: true });
  for (const [x, z, s] of [[-6.2, 1.6, 0.7], [6.8, 2.2, 0.9], [-3.4, 4.2, 0.4], [3.9, 4.6, 0.5], [-7.8, -2.5, 1.1], [8.2, -2, 1.0]]) {
    const r = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), rockMat); r.position.set(x, s * 0.25, z); r.rotation.set(x, z, 0); r.scale.y = 0.65; r.castShadow = r.receiveShadow = true; sc.add(r);
  }
  // fireflies / dust motes
  const N = 140, pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { pos[i * 3] = (Math.random() - 0.5) * 20; pos[i * 3 + 1] = Math.random() * 6; pos[i * 3 + 2] = -6 + Math.random() * 12; }
  const dg = new THREE.BufferGeometry(); dg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  menu.dust = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.16, map: makeDotTexture(), color: 0xffd79a, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  sc.add(menu.dust);
  // a wrecked ship out on the water and a jagged mountain behind it (as in the key art)
  {
    const hullM = new THREE.MeshStandardMaterial({ color: 0x2c241c, roughness: 1, flatShading: true }), woodM = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 1, flatShading: true });
    const ship = new THREE.Group(); ship.position.set(-2, -0.4, -62); ship.rotation.set(0.05, 0.55, 0.32); ship.scale.setScalar(0.85); sc.add(ship);
    const hull = new THREE.Mesh(new THREE.BoxGeometry(11, 2.4, 3.4), hullM); hull.position.y = 1; ship.add(hull);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(1.9, 4, 4), hullM); bow.rotation.set(0, Math.PI / 4, -Math.PI / 2); bow.position.set(7.2, 1.1, 0); bow.scale.set(1, 1, 0.8); ship.add(bow);
    for (const [x, h, lean] of [[-1.5, 8, 0.12], [2.4, 5.5, -0.4]]) { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, h, 5), woodM); m.position.set(x, 2 + h / 2 - 0.4, 0); m.rotation.z = lean; ship.add(m); }
    const sail = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 4.2), new THREE.MeshStandardMaterial({ color: 0x6b5f4c, roughness: 1, side: THREE.DoubleSide })); sail.position.set(-1.1, 6.2, 0.1); sail.rotation.set(0.1, 0.3, 0.15); ship.add(sail);
    const peak = new THREE.MeshStandardMaterial({ color: 0x5c5a66, roughness: 1, flatShading: true });
    for (const [x, z, r, h] of [[-30, -150, 20, 44], [-12, -158, 14, 62], [-46, -146, 16, 30], [-20, -144, 10, 34]]) { const p = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6), peak); p.position.set(x, h / 2 - 1, z); p.rotation.y = x; sc.add(p); }
  }
  addMenuProps();
  menu.cam.position.set(0, 1.7, 10);
  menu.ready = true;
}
// the two castaways: small (~1-2 MB) menu copies of the game models, loaded first and popped in when ready
const MENU_MODELS = [["castaway2", -1, "/models/menu-castaway2.glb"], ["castaway", 1, "/models/menu-castaway.glb"]];
function addMenuCharacter(gltf, key, side) {
  const model = gltf.scene, wrap = new THREE.Group();
  wrap.add(model);
  model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
  if (gltf.animations && gltf.animations.length) { // hold the first frame of the clip as a relaxed standing pose
    const m = new THREE.AnimationMixer(model), a = m.clipAction(gltf.animations[0]);
    a.play(); a.paused = true; a.time = 0; m.update(0);
  }
  // skinned meshes: the plain bounding box ignores the skeleton, so measure the real (precise) posed size
  wrap.updateMatrixWorld(true);
  const size0 = new THREE.Box3().setFromObject(wrap, true).getSize(new THREE.Vector3());
  model.scale.multiplyScalar(MENU_CHAR_HEIGHT / Math.max(size0.y, 0.0001));
  wrap.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrap, true), ctr = box.getCenter(new THREE.Vector3());
  wrap.position.set(-ctr.x, -box.min.y, -ctr.z);
  const holder = new THREE.Group();
  holder.add(wrap);
  holder.userData = { side, key, s: 1, appear: 0, phase: Math.random() * 6 };
  holder.scale.setScalar(0.001);
  menu.scene.add(holder);
  menu.chars.push(holder);
  layoutMenu();
  if (menu.chars.length >= 2) releaseGameAssets();
}
function loadMenuCharacters() {
  for (const [key, side, url] of MENU_MODELS) {
    gltfLoader.load(url, (gltf) => addMenuCharacter(gltf, key, side), undefined, (err) => { console.warn(key + " menu model failed to load", err); releaseGameAssets(); });
  }
}
function addMenuTrees() {
  if (menu.trees || !propTemplates.tree) return;
  menu.trees = 1;
  for (const [x, z, s] of [[-8.5, -5.5, 0.9], [7.8, -6.5, 1.0], [-12, -3.5, 0.8], [12.5, -4, 0.85], [-4.8, -9, 1.2], [4.2, -10, 1.25]]) {
    const t = propTemplates.tree.clone(true);
    t.position.set(x, 0, z); t.rotation.y = x; t.scale.multiplyScalar(s);
    t.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    menu.scene.add(t);
  }
}
// responsive: characters flank the menu on wide screens, stand low behind it on narrow ones
function layoutMenu() {
  const w = innerWidth, h = innerHeight, aspect = w / h;
  menu.cam.aspect = aspect; menu.cam.updateProjectionMatrix();
  const portrait = aspect < 1;
  const halfW = Math.tan((menu.cam.fov * Math.PI) / 360) * 10 * aspect;
  const xOff = portrait ? Math.max(0.9, halfW * 0.5) : Math.min(4.4, Math.max(1.6, halfW * 0.62));
  const s = portrait ? Math.min(1, aspect * 1.7) : 1;
  for (const c of menu.chars) {
    if (!portrait) { // wide: the title block is on the left, so both castaways stand on the right by the sunset (the man in front, the woman behind him), looking out to sea
      const man = c.userData.side > 0;
      c.userData.baseX = halfW * (man ? 0.4 : 0.72); c.userData.s = man ? 1 : 0.92;
      c.position.set(c.userData.baseX, 0, man ? 0.8 : -1.5); c.rotation.y = -0.42;
      continue;
    }
    c.userData.baseX = c.userData.side * xOff;
    c.userData.s = s;
    c.position.set(c.userData.baseX, 0, 1.5);
    c.rotation.y = -c.userData.side * 0.42;
  }
  if (menu.propsL) { // campfire camp at the left edge, chest + lantern at the right edge (closer to the camera than the castaways)
    const halfAt = Math.tan((menu.cam.fov * Math.PI) / 360) * 7 * aspect, X = portrait ? halfAt * 0.55 : halfAt * 0.9;
    if (portrait) menu.propsL.position.set(-X, 0, 3); else menu.propsL.position.set(halfW * 1.12, 0, -3.5); // wide: the campfire camp moves to the right, behind the woman
    menu.propsR.position.set(X, 0, 2.6);
    menu.propsL.visible = menu.propsR.visible = !portrait || aspect > 0.7;
  }
  menu.camY = portrait ? 2.9 : 2.0;
  menu.camLookY = portrait ? 2.6 : 1.55;
}
function menuFrame(dt) {
  if (!menu.ready) return;
  menu.t += dt;
  const t = menu.t;
  addMenuTrees();
  if (!menu.shown) { menu.shown = true; renderer.domElement.style.opacity = "1"; } // fade the 3D scene in over the CSS sunset
  // waves
  const pa = menu.water.geometry.attributes.position, base = menu.waterBase;
  for (let i = 0; i < pa.count; i++) {
    const x = base[i * 3], z = base[i * 3 + 2];
    pa.array[i * 3 + 1] = Math.sin(x * 0.18 + t * 0.9) * 0.18 + Math.cos(z * 0.23 + t * 0.7) * 0.15 + Math.sin((x + z) * 0.08 + t * 0.4) * 0.25;
  }
  pa.needsUpdate = true; menu.water.geometry.computeVertexNormals();
  menu.glitter.material.opacity = 0.65 + Math.sin(t * 1.7) * 0.15;
  // fireflies drift
  const dp = menu.dust.geometry.attributes.position;
  for (let i = 0; i < dp.count; i++) {
    dp.array[i * 3] += Math.sin(t * 0.5 + i) * dt * 0.25;
    dp.array[i * 3 + 1] += (0.12 + (i % 5) * 0.03) * dt;
    if (dp.array[i * 3 + 1] > 6) dp.array[i * 3 + 1] = 0;
  }
  dp.needsUpdate = true;
  if (menu.fire) { // campfire flicker, rising sparks, lantern pulse
    const f = menu.fire;
    f.flames.forEach((m, i) => { const k = 1 + Math.sin(t * (9 + i * 3) + i * 2) * 0.12 + Math.sin(t * 17 + i) * 0.06; m.scale.set(k, 1 + Math.sin(t * (7 + i * 2.3) + i) * 0.18, k); m.rotation.y = t * (1 + i); });
    f.light.intensity = 26 + Math.sin(t * 11) * 4 + Math.sin(t * 23) * 3; f.glow.material.opacity = 0.6 + Math.sin(t * 9) * 0.1;
    const sp = f.sparks.geometry.attributes.position;
    for (let i = 0; i < sp.count; i++) { sp.array[i * 3 + 1] += f.sv[i] * dt * 1.1; sp.array[i * 3] += Math.sin(t * 2 + i) * dt * 0.15; if (sp.array[i * 3 + 1] > 3.2) { sp.array[i * 3 + 1] = 0; sp.array[i * 3] = (Math.random() - 0.5) * 0.5; } }
    sp.needsUpdate = true;
    menu.lantern.light.intensity = 10 + Math.sin(t * 4.2) * 1.2; menu.lantern.glow.material.opacity = 0.85 + Math.sin(t * 4.2) * 0.1;
  }
  // characters pop in, then breathe + sway a little
  for (const c of menu.chars) {
    const u = c.userData, b = Math.sin(t * 1.6 + u.phase);
    u.appear = Math.min(1, u.appear + dt / 0.8);
    const e = 1 - Math.pow(1 - u.appear, 3), sc = u.s * (0.55 + 0.45 * e) * Math.max(e, 0.001);
    c.scale.set(sc, sc * (1 + b * 0.006), sc);
    c.rotation.z = Math.sin(t * 0.7 + u.phase) * 0.012;
  }
  // camera drifts slowly
  menu.cam.position.set(Math.sin(t * 0.12) * 0.9, menu.camY + Math.sin(t * 0.17) * 0.12, 10);
  menu.cam.lookAt(0, menu.camLookY, 0);
  renderer.render(menu.scene, menu.cam);
}
function setMenuMode(on) {
  G.menuMode = on;
  if (on) { resetWarden(); resetWardenStory(); resetTorch(); }
  app.classList.toggle("menu-bg", on);
  if (on) { partsPanel.style.display = "none"; partsPanelKey = ""; G.partsOpen = false; } // the vehicle-parts list lives outside #app and the HUD update does not run on the menu screens: hide it here, or it stays on top of the menu after you leave a game
  if (!on) renderer.domElement.style.opacity = "1";
}
renderer.domElement.style.opacity = "0"; // no black WebGL flash: the CSS sunset shows until the first menu frame
renderer.domElement.style.transition = "opacity .7s ease";
buildMenuScene();
window.addEventListener("resize", layoutMenu);
layoutMenu();
let menuLast = performance.now();
function menuLoop() { // runs until the first game starts; animate() takes over afterwards
  if (started) return;
  requestAnimationFrame(menuLoop);
  const now = performance.now(), dt = Math.min((now - menuLast) / 1000, 0.1);
  menuLast = now;
  if (G.menuMode) menuFrame(dt);
}
// A machine that cannot keep up (frames of 100+ ms for several seconds, or hangs of seconds: Chrome then shows "Page unresponsive")
// gets cheaper graphics automatically: High -> Medium -> Low (pixel ratio, shadows, bloom). The Settings screen can raise it again.
const PERF = { slow: 0, ignoreUntil: 0, fsum: 0, fn: 0, fstart: 0, arm: 0, hs: 0, hn: 0 };
document.addEventListener("visibilitychange", () => { PERF.ignoreUntil = performance.now() + 2000; PERF.slow = 0; }); // the first frames after a hidden tab are always long
function watchFrameTime(rawMs, now) {
  if (document.hidden || window.__noWatch || loadingBusy || G.paused || now < PERF.ignoreUntil || !polish) return; // window.__noWatch: set by test tooling only
  if (!PHONE && G.seats && G.seats.length > 1) { PERF.slow = 0; return; } // a desktop in a shared game keeps its graphics: a second window on the same computer, or a friend joining, must not make it drop to Medium / Low (phones are on Low already)
  if (PHONE) {
    if (!PERF.arm) PERF.arm = now + 5000; // let the world settle, then adapt sooner on slower Android phones
    if (now < PERF.arm || rawMs > 400) { PERF.fstart = 0; return; } // (a hitch of a texture upload, a screen change: not the speed of the game)
    if (!PERF.fstart) { PERF.fstart = now; PERF.fsum = 0; PERF.fn = 0; }
    PERF.fsum += rawMs; PERF.fn++;
    if (now - PERF.fstart < 2000) return;
    const fps = 1000 * PERF.fn / PERF.fsum; PERF.fstart = 0;
    if (fps >= 45) return;
    PERF.ignoreUntil = now + 4000; PERF.arm = now + 4000;
    const order = ["high", "medium", "low"], at = order.indexOf(polish.level);
    if (at >= 0 && at < order.length - 1) { polish.setQuality(order[at + 1], true); showHint("Graphics lowered to keep the game smooth (Settings > Graphics)."); }
    else if ((G.detail || 0) < 3) { G.detail = (G.detail || 0) + 1; polish.setQuality("low", true); if (G.detail === 1) showHint("Scenery simplified a little to keep the game running smoothly."); } // already on the low tier: a bit less far scenery and vegetation each time (the picture stays sharp: the pixels are never reduced)
    else if (!LIGHT_MODELS && !PERF.tipped) { PERF.tipped = true; showHint("Still slow? Settings > 3D Models > Light makes the game much lighter."); }
    return;
  }
  PERF.slow = 0; // computers (desktop, laptop) keep the graphics they have: a hitch or a busy moment never switches them to Medium / Low; Settings > Graphics is the only way to change them
}
// ── Far small objects (phones): a mesh past the tier's distance is not drawn. The scene has thousands of small separate meshes (rocks, logs, parts of landmarks, bushes); most of the draw calls in a frame were
// things 160 m and more away, which the fog already almost covers. Only what this code hid is shown again, and never a pick-up, a creature, a zombie, a player or the Warden, nor anything in a cave.
const FC = { list: [], builtAt: -1e9, tickAt: 0, flagged: new Set() };
function farCullRebuild() {
  const ex = new Set([player, ...zombies, ...creatures, ...guards, ...ammoBoxes.map((a) => a.mesh), ...artifacts.map((a) => a.mesh)]), list = [];
  scene.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || !o.geometry) return;
    for (let q = o; q; q = q.parent) if (ex.has(q) || (q.userData && (q.userData.noCull || q.userData.softHidden))) return;
    const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
    const e = o.matrixWorld.elements, r = g.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis();
    if (r > 12 || Math.abs(e[12]) > 1200 || Math.abs(e[14]) > 1200) return; // (big things: towers, the island, the sky stay; the caves are far away from the island)
    list.push(o);
  });
  FC.list = list; FC.builtAt = performance.now();
}
function updateFarCull(now) {
  const far = PHONE && polish ? polish.cullDistance : 0;
  if (!far || G.inCave || G.menuMode || !player) { if (FC.flagged.size) { for (const o of FC.flagged) if (o.userData.hiddenVisible === undefined) o.visible = true; FC.flagged.clear(); } return; }
  if (now - FC.tickAt < 250) return; FC.tickAt = now;
  if (now - FC.builtAt > 4000) farCullRebuild();
  const cx = camera.position.x, cz = camera.position.z, R2 = far * far, S2 = (far - 20) * (far - 20);
  for (const o of FC.list) {
    if (!o.parent) continue;
    const e = o.matrixWorld.elements, dx = e[12] - cx, dz = e[14] - cz, d2 = dx * dx + dz * dz;
    if (d2 > R2) { if (o.visible) { o.visible = false; FC.flagged.add(o); } }
    else if (d2 < S2 && FC.flagged.has(o)) { FC.flagged.delete(o); if (o.userData.hiddenVisible === undefined) o.visible = true; }
  }
}
// ?perf=1 on the link: a small readout over the game (frames per second, the picture's sharpness, how much is drawn), to see why a phone is slow.
const PERFHUD = new URLSearchParams(location.search).get("perf") === "1";
if (PERFHUD) {
  renderer.info.autoReset = false;
  const el = document.createElement("div"); el.style.cssText = "position:fixed;left:50%;bottom:6px;transform:translateX(-50%);z-index:99999;font:700 12px ui-monospace,Consolas,monospace;color:#fff;background:rgba(0,0,0,.6);padding:3px 8px;border-radius:6px;pointer-events:none;white-space:nowrap";
  document.body.appendChild(el);
  setInterval(() => { const r = renderer.info.render, m = renderer.info.memory, ms = PERF.hn ? PERF.hs / PERF.hn : 0; PERF.hs = 0; PERF.hn = 0; el.textContent = (ms ? Math.round(1000 / ms) : 0) + " fps (" + ms.toFixed(0) + " ms) · pixels x" + renderer.getPixelRatio().toFixed(2) + " · " + polish.level + " · calls " + r.calls + " · tris " + Math.round(r.triangles / 1000) + "k · geo " + m.geometries + " · tex " + m.textures; }, 700);
}
function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  const rawMs = now - G.lastFrame;
  const dt = Math.min(rawMs / 1000, 0.1);
  G.lastFrame = now;
  if (PERFHUD) { renderer.info.reset(); if (rawMs < 1000) { PERF.hs += rawMs; PERF.hn++; } }
  if (!G.menuMode) watchFrameTime(rawMs, now);
  if (G.menuMode) { menuFrame(dt); return; } // menu screens show the beach scene instead of the game world
  if (pendingCharacterKey && player && characterTemplates[pendingCharacterKey]) {
    attachCharacterModel(player, pendingCharacterKey);
    pendingCharacterKey = null;
  }
  if (G.paused) { composer.render(); return; }
  if (G.escaping) {
    if (G.driving) updateDrive(dt); else if (G.riding) updateRide(dt); else updateEscapeSequence();
    updateSky(dt);
    updateWardenStory(dt); // its banner / flash timers must keep running (and are cleared when the game is over)
    { const pe = document.getElementById("prompt"); if (pe && pe.style.display !== "none") pe.style.display = "none"; } // no stale "[E] get in" while driving
    if (G.view) updateToasts(G.view); // hints and toasts keep fading while you drive
    if (pairOn()) remote.update(dt, G.inCave || "", specViewer(), bodyCtx()); // the friend is drawn too (in the car's seat), not left standing where they were
    if (G.view && G.view.gameOver) { // the server ended the game (you escaped): show the end screen over the last view
      const eb = document.getElementById("escapeBanner"); if (eb) eb.classList.remove("show");
      updateHud();
    }
    composer.render();
    return;
  }
  syncGear();
  const flags = updateMovement(dt);
  updateInteraction();
  nearestThreatDist = Infinity; zombieNearDist = Infinity;
  if (!G.inCave || pairOn()) updateCreatures(dt); // nothing hunts you underground (yet); with a friend outside the creatures still hunt them
  updateWardenStory(dt); updateWarden(dt); // the Warden's signs / escape scene, then the Warden itself (it only waits outside a cave you are in)
  updateTorch(dt);
  { const th = torchHeldObject(); if (th && ((G.hasBreaker && performance.now() < gear.breakUntil) || performance.now() < gear.digUntil)) th.visible = false; } // both hands are on the hammer: the torch is not in the left hand
  updateSeaRoute(dt);
  if (player) updateNearPlants(player.position.x, player.position.z, !G.inCave); // real grass tufts and ferns around you (forest)
  updateCaves(dt);
  if (!G.inCave) { updateHuts(); updateZones(); }
  updateKnockbacks(dt);
  updateCrosshair();
  if (!G.inCave || pairOn()) updateGuards(dt);
  updateZombies(dt);
  updateCaveCries();
  updateFear(dt);
  updateAudio(dt);
  updateSky(dt);
  updateCamera();
  if (!PHONE || now - (G.hudAt || 0) >= 66) { G.hudAt = now; updateHud(); updateMinimap(); drawCompass(); } // (phones: the bars, the minimap and the compass about 15 times a second)
  updateExploration(dt);
  if (G.mapOpen) drawBigMap();
  updateFarCull(now);
  updateExploreHint();
  updateBoatWaypoint();
  updateTutorial(dt, now);
  checkWrongSideShelter(now);
  trackGains();
  trackDay();
  trackDistance();
  updateFx(dt);
  updateThreat(dt, now);
  if (flags.sprinting && !G.sprintingNow) flashStamina();
  G.sprintingNow = flags.sprinting;
  const builtIds = (G.view && G.view.shelters) || [];
  let hideChar = false, inShelterNow = false;
  for (const spot of campSpots) {
    if (!builtIds.includes(spot.id)) continue;
    if (isNearShelterEntrance(spot, 1.6)) hideChar = true;
    if (isNearShelterEntrance(spot, SAFE_RADIUS)) inShelterNow = true;
  }
  if (G.inStormHut || G.inCave) inShelterNow = true; // the storm hut shelters from storms only (not from creatures)
  G.audioMuffle = inShelterNow && !G.inCave; // inside a shelter or hut the outside world sounds dull and quieter (caves have their own echo instead)
  if (player) player.visible = !hideChar && !(G.view && G.view.dead); // (a fallen player is drawn as a body, by remote-players.js)
  if (player && G.deadSeatedIdSelf && G.view && G.view.dead && !G.escaping) { const st = carSeatPose(-1); if (st) { player.visible = true; player.rotation.set(0, st.yaw, 0); } } // (a fallen player whose car is built: their avatar sits in the passenger seat; stepFallen puts it there)
  updateDeadBanner(); updateDeathOverlay();
  const stormyNow = !!(G.view && G.view.weather === "storm");
  updateStormFeedback(stormyNow && !inShelterNow);
  if (G.codeOpen) { G.codeSkip = (G.codeSkip || 0) + 1; }
  G.accumDt = (G.accumDt || 0) + dt;
  if (now - G.lastSync > 1000) {
    G.lastSync = now;
    if (!G.spectator) send({ type: "action", action: { type: "tick", dt: G.accumDt, sprinting: flags.sprinting, resting: flags.resting, sitting: flags.sitting, inShelter: inShelterNow, inSwamp: !!G.inMud } });
    G.accumDt = 0;
  }
  syncGround(); // (things lying on the ground: one player too, so it is not inside sendPos)
  if (G.seats && G.seats.length > 1 && !G.spectator && player && now - posSent.t > 100) sendPos(now); // (only with a second player in the room)
  remote.update(dt, G.inCave || "", specViewer(), bodyCtx());
  if (!G.codeOpen || G.codeSkip % 4 === 0) composer.render(); // (keypad open: a quarter of the frames, so the panel and the keys never wait for the GPU)
}

connect();
showScreen(COOP_ROOM ? "screen-lobby" : "screen-menu"); // a shared game opens in its lobby
menuLoop();
loadMenuCharacters();


// ── ?debug=1: test hooks (window.__dbg). Nothing below exists in normal play. ──────────────────────────────────
// The server stays authoritative; skipToDay only changes what the client sees (same trick as ?warden=1), so no multiplayer / server code is touched.
const DEBUG = new URLSearchParams(location.search).get("debug") === "1";
function dbgView(v) { return DEBUG && v && G.dbg ? Object.assign({}, v, G.dbg) : v; }
if (DEBUG) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__dbg = {
    caveKeys: () => Object.keys(CAVE.list), floaters: () => CAVE.floaters.length, cfgNotes: () => G.cfgNotes, zsites: () => { const z = zsites(), o = {}; for (const k in z) o[k] = { out: z[k].zombies.length, inside: (z[k].inside || []).length }; return o; }, // tests: the caves built, the floating notes, the difficulty's notes, the zombie counts
    respawn: { tick: (dt) => tickRespawn(dt), clock: () => ({ ...respawnClock }), seq: () => respawnSeq }, partsText: () => partsPanel.innerText, // tests: the Hard cave respawn and the parts list
    difficulty: (v) => { if (v !== undefined) pickDifficulty(v); return { picked: selectedDifficulty, lobby: G.lobbyDifficulty, run: G.difficulty }; }, // tests: pick (host) and read the difficulty
    renderer, scene, composer,
    noRender(on) { if (!composer._r0) composer._r0 = composer.render.bind(composer); composer.render = on ? () => { } : composer._r0; return !!on; }, // ?debug=1 only: skip drawing so the game logic runs at full speed in headless tests
    footsteps, audioDebug: () => actx && { state: actx.state, lp: worldLP && Math.round(worldLP.frequency.value), rev: revIn && +revIn.gain.value.toFixed(3), revTone: revLP && Math.round(revLP.frequency.value), wind: windGain && +windGain.gain.value.toFixed(3), crickets: cricketGain && +cricketGain.gain.value.toFixed(3), muffle: !!G.audioMuffle, prefs: audioPrefs, buses: { sfx: masterGain.gain.value, foot: footBus.gain.value, creat: creatureBus.gain.value, music: musicBus.gain.value, out: outGain.gain.value } },
    zombies: () => zombies.map((z) => ({ id: z.userData.id, kind: z.userData.kind, state: z.userData.state, hp: z.userData.health, yaw: z.rotation.y, x: +z.position.x.toFixed(2), z: +z.position.z.toFixed(2), home: [Math.round(z.userData.home.x), Math.round(z.userData.home.z)] })),
    killZombie: (id) => { const z = zombies.find((q) => q.userData.id === id); if (z) damageZombie(z, 99, player.position.x, player.position.z); return !!z; },
    G, THREE, torch: () => { const t = torchDebug(); return t && { shovel: t.shovel && t.shovel.pos.toArray(), mound: t.mound && t.mound.pos.toArray(), torchItem: !!t.torchItem, dig: !!t.dig, hasShovel: !!G.hasShovel, hasTorch: !!G.hasTorch, spadeHint: !!t.shovel && !t.shovel.hidden && t.shovel.mapKind === "spade", moundMap: t.mound && !t.mound.hidden ? t.mound.mapKind : null, light: +t.light.toFixed(2), heldVisible: !!(torchHeldObject() && torchHeldObject().visible) }; },
    zonesFound: () => ZN.found,
    clamp: (x0, z0, x1, z1) => { const p = { x: x1, z: z1 }; const blocked = cliffClamp(p, x0, z0); return { blocked, x: p.x, z: p.z, h: islandHeight(p.x, p.z) }; },
    height2: islandHeight,
    CAVE, vehicle: () => ({ driving: !!G.driving, s: DRV.s, v: DRV.v, done: DRV.done, pos: boatSpot && boatSpot.pos.toArray(), bridge: boatSpot && boatSpot.bridge && { dir: boatSpot.bridge.dir.toArray(), len: boatSpot.bridge.length } }),
    caves: () => ({ cave: G.inCave, flash: !!G.flashOn, has: !!G.hasFlashlight }),
    enterCave, exitCave, giveFlashlight() { send({ type: "action", action: { type: "debug", gear: { flashlight: true } } }); G.flashOn = true; },
    async rebuild(map, wseed) { await buildWorld(map, wseed); return G.worldSeed; },
    indoor: () => ({ inside: !!(player && indoorAt(player.position.x, player.position.z, player.position.y)), blend: INDOOR.blend, cam: camera.position.toArray(), door: INDOOR.cur && INDOOR.cur.door, roofsHidden: INDOOR.shown ? INDOOR.shown.roofs.length : 0, exitHint: document.getElementById("exitHint").style.display, count: ZN.indoor.length }),
    setState(o) { send({ type: "action", action: Object.assign({ type: "debug" }, o) }); },
    setDrive(sv, vv) { Object.assign(DRV, { s: sv, v: vv || 0 }); const br = boatSpot && boatSpot.bridge; if (br && sv > br.wallS) { br.wall.broken = true; for (const b of br.wall.bricks) b.mesh.visible = false; for (const c of br.wall.cracks) c.visible = false; } },
    drv: () => ({ s: DRV.s, v: DRV.v, done: DRV.done, wallBroken: !!(boatSpot && boatSpot.bridge && boatSpot.bridge.wall.broken), escaping: !!G.escaping, gameOver: !!(G.view && G.view.gameOver), win: !!(G.view && G.view.win), len: boatSpot && boatSpot.bridge && boatSpot.bridge.length, wallS: boatSpot && boatSpot.bridge && boatSpot.bridge.wallS, bx: boatSpot && boatSpot.pos.x, bz: boatSpot && boatSpot.pos.z }),
    zones: () => JSON.stringify({ spots: ZN.spots, entrances: ZN.entrances, anchors: Object.fromEntries(Object.entries(ZN.anchors).map(([k, v]) => [k, v.toArray()])), vehicle: ZN.vehicle }),
    parts: () => artifacts.map((a) => ({ id: a.id, name: partName(a.id), pos: a.pos.toArray(), d: Math.round(Math.hypot(a.pos.x, a.pos.z)) })),
    height: islandHeight, exit: () => boatSpot && boatSpot.pos.toArray(), nodes: () => nodes.map((n) => ({ t: n.type, x: n.pos.x, z: n.pos.z })), camps: () => campSpots.map((c) => c.pos.toArray()), pos: () => player.position.toArray(), huts: hutsInfo, pickups: () => ammoBoxes.map((a) => ({ label: typeof a.label === "function" ? a.label() : a.label, pos: a.pos.toArray(), taken: a.taken })), warden: () => radarExtra[0], wardenState: wardenDebug, send, creatures: () => creatures, guards: () => guards, camera: () => camera, setCam(fn) { G.dbgCam = fn; }, key(k) { window.dispatchEvent(new KeyboardEvent("keydown", { key: k })); window.dispatchEvent(new KeyboardEvent("keyup", { key: k })); },
    skipToDay(n, night = false) {
      G.dbgSkipUntil = performance.now() + 4000; // show day n (optionally at night). With the server started as CASTAWAY_DEBUG=1 this changes the real server state (the Warden stage follows the rules); otherwise it only changes what this client shows
      if (G.view && G.view.debugEnabled) { lastDay = n; send({ type: "action", action: { type: "debug", day: n, time: night ? 0.95 : 0.3 } }); return n; }
      G.dbg = Object.assign({ day: n, wardenStage: n >= B.warden.escape.rules.day ? "escaped" : wardenStageFor(n, false) }, night ? { time: 0.95, isNight: true, nightIn: 0 } : {});
      lastDay = n; G.view = dbgView(G.view); return G.view && G.view.day; // lastDay: no "Day complete" popup for the jump
    },
    // ── Warden story test hooks ──
    stage: () => G.view && { day: G.view.day, stage: G.view.wardenStage, reason: G.view.wardenEscapeReason, hp: G.view.wardenHp, dead: G.view.wardenDead, debug: !!G.view.debugEnabled },
    view: () => G.view, act: (action) => send({ type: "action", action }), // tests: the server's state, and any action
    story: storyDebug, storyTrigger: debugStoryTrigger, skipCine,
    sound: { carStart() { initAudioGraph(); startCarEngine(); }, carSpeed: carEngineUpdate, carStop: stopCarEngine, escape() { initAudioGraph(); sfxEscape(); } }, // replaces the old sound-test.html: __dbg.sound.carStart(), .carSpeed(0..1), .carStop(), .escape()
    escape(reason = "door") { send({ type: "action", action: reason === "door" ? { type: "warden_door" } : { type: "debug", parts: 3 } }); }, // frees the Warden through the real server rules
    collectParts(n = 5) { for (let i = 0; i < n; i++) send({ type: "action", action: { type: "find_artifact", id: "part-" + i } }); return n; },
    resetWardenStage() { send({ type: "action", action: { type: "debug", day: 1, time: 0.3, parts: 0, resetWarden: true } }); G.dbg = null; },
    tpCave(n = 3) { if (!player) return false; send({ type: "action", action: { type: "debug", gear: { flashlight: true } } }); G.hasFlashlight = true; G.flashOn = true; return debugGoto("cave" + n); },
    shelters: () => campSpots.map((s) => ({ id: s.id, x: +s.pos.x.toFixed(1), z: +s.pos.z.toFixed(1), built: !!(G.view && G.view.shelters.includes(s.id)) })),
    entrances: () => ZN.entrances.map((e) => ({ key: e.key, x: +e.x.toFixed(1), z: +e.z.toFixed(1), outX: +e.outX.toFixed(2), outZ: +e.outZ.toFixed(2) })),
    scene: () => scene, player: () => player, three: THREE, remote: () => remote.debug(), seats: () => ({ seats: G.seats, you: G.you, online: G.online, spectator: G.spectator }),
    tpTo(x, z) { if (!player) return false; player.position.set(x, islandHeight(x, z), z); return true; },
    async giveAll() { // gun + ammo + spear + wood through real actions, plus the client-side items (spade, torch, Bane)
      send({ type: "action", action: { type: "pickup_gun" } }); send({ type: "action", action: { type: "pickup_ammo", amount: 40 } });
      for (let i = 0; i < 30 && (!G.view || G.view.wood < 40); i++) { if (G.view && G.view.stamina >= 12) send({ type: "action", action: { type: "gather", resource: "wood" } }); await sleep(450); if (G.view && G.view.wood >= 15 && !G.view.hasSpear) send({ type: "action", action: { type: "craft_spear" } }); }
      send({ type: "action", action: { type: "debug", gear: { shovel: true, torch: true, bane: true } } }); G.hasShovel = true; G.hasTorch = true; G.hasBane = true; return G.view && { wood: G.view.wood, ammo: G.view.ammo, gun: G.view.hasGun, spear: G.view.hasSpear };
    },
    rinfo: () => ({ progNames: renderer.info.programs.slice(-3).map((p) => p.name + " " + p.cacheKey.slice(0, 400)), programs: renderer.info.programs.length, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }), // what the renderer holds (a leak shows as these growing)
    async drawStats() { // draw calls / triangles / objects of ONE whole frame (all the passes of the composer together)
      renderer.info.autoReset = false; renderer.info.reset(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const i = renderer.info.render; const o = { calls: i.calls, triangles: i.triangles, frames: i.frame }; renderer.info.autoReset = true;
      let objs = 0, meshes = 0, inst = 0, vis = 0; scene.traverse((q) => { objs++; if (q.isMesh) { meshes++; if (q.isInstancedMesh) inst++; if (q.visible) vis++; } });
      return JSON.stringify({ ...o, sceneObjects: objs, meshes, instanced: inst, visibleMeshes: vis });
    },
    programs: () => renderer.info.programs.map((p) => ({ n: p.name, k: p.cacheKey, u: p.usedTimes })), // every compiled shader program
    swingPose(u) { gear.dbgU = u == null ? null : u; gear.breakUntil = u == null ? 0 : performance.now() + 3e6; return JSON.stringify({ body: gear.body, wB: gear.wB, wR: gear.wR }); }, // hold the Heavy Rock Breaker in the hand, frozen u seconds into a swing (null: back to normal)
    wardenAtk: (kind) => debugForceAttack(kind), // every attack of the Warden is this kind from now on ("slam", "swipe", "grab"; nothing: by chance)
    seized: () => !!G.seized, // the Warden is holding / has thrown the player
    friend: () => remote.partner(),
    bodies: () => remote.bodyDebug(),
    setQuality: (n) => polish.setQuality(n, true),
    gfx: () => ({ pr: renderer.getPixelRatio(), shadow: renderer.shadowMap.enabled, level: polish.level, scale: G.phoneScale, bloom: bloomPass.enabled }),
    boxes: () => ammoBoxes.map((b) => ({ id: b.id || null, x: +b.pos.x.toFixed(1), z: +b.pos.z.toFixed(1), taken: !!b.taken, carry: !!b.carryKey, label: typeof b.label === "string" ? b.label : "" })),
    zombies: () => zombies, // the sealed cave's zombies
    spawnZombie(kind = "walker", id = "dbg" + zombies.length, dist = 9, state = "wander") { // one zombie `dist` metres in front of the player, outside the sealed-cave event
      const a = G.yaw, x = player.position.x + Math.sin(a) * dist, zz = player.position.z + Math.cos(a) * dist, z = createZombie(kind, id), ud = z.userData;
      ud.home.set(x, 0, zz); ud.state = state; ud.role = "chase"; z.position.set(x, islandHeight(x, zz) + 0.02, zz); z.rotation.y = a + Math.PI; scene.add(z); zombies.push(z); return id;
    },
    spawnWarden(dist = 22) { // Day 7 + night, Warden home `dist` metres in front of the player (it patrols from there). No escape scene.
      this.skipToDay(7, true); skipCine();
      const a = G.yaw, x = player.position.x + Math.sin(a) * dist, z = player.position.z + Math.cos(a) * dist;
      debugPlaceWarden(x, z); return { x, z };
    },
  };
}
