// ── The zombies' voice (made in the browser, nothing to download) ────────────────────────────────────────────────────────────────────
// Every zombie sound is the "Cave Moan": a hollow, low moan from deep in a throat. It is built like a throat: a pulse-train voice source (harmonics falling off like a real glottal
// pulse) with a little pitch jitter and vibrato, a slow wobble in loudness, three vowel formants that glide oo -> oh -> oo, a bed of breath noise, a dark low-pass and a short echo.
// The kinds only change how long and how high it is (a groan is a short moan, a cry a slightly higher one, "hurt" a very short one, "die" a long falling one) and every call is a
// little different (pitch and length vary by a few percent), so a crowd never sings in unison. client.js plays it through the creature bus, panned and quieter with distance.
// (The sounds were picked in the Monster Growl Lab: voice 7.)
const SPEC = {
  dur: 3.2, f0: [[0, 74], [0.4, 70], [1, 52]], jitter: 0.025, vib: [4, 0.018], vowels: [[0, [330, 780, 2300]], [0.5, [480, 880, 2400]], [1, [330, 780, 2300]]], q: [6, 7, 8],
  am: { hz: 6, depth: 0.3 }, noise: { gain: 0.2, lo: 200, hi: 1500 }, env: [[0, 0], [0.3, 1], [0.7, 0.9], [1, 0]], lp: 900, sat: 1.0, src: [[1, 1], [0.5, 0.2]], tilt: 1.05, fgain: 3.2, chest: 0.16, reverb: 0.55,
};
const KINDS = { // length (times the moan), pitch (times), loudness
  growl: { len: 1, pitch: 1, gain: 1 },      // coming out of the cave: the whole moan
  groan: { len: 0.5, pitch: 1, gain: 0.9 },  // a zombie that has noticed something, one that is walking
  snarl: { len: 0.3, pitch: 1.1, gain: 0.95 }, // a bite starting: short and sharp
  cry: { len: 0.9, pitch: 1.12, gain: 1 },   // behind the stones (a little higher)
  hurt: { len: 0.35, pitch: 1.18, gain: 0.9 },
  die: { len: 0.55, pitch: 0.9, gain: 1 },
};
const LEVEL = 0.6; // one moan about as loud (to the ear, rms about 0.07, peak 0.6) as the other sounds of the game as the other sounds of the game; measured offline against the lab's version
const PHONE = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches; // phones: no echo and fewer voices at once (the audio thread is the first thing a phone runs out of)
const shared = new WeakMap();
let echoBus = null; // where the echo goes (client.js: the creature bus, which already sits behind the game's world reverb)
export function setZombieEcho(bus) { echoBus = bus; }
let active = 0; // voices sounding right now: a horde must never pile up dozens of them (the quiet small ones give way first)
function resources(ctx) { // built once per audio context: the voice wave, the loudness-wobble curve, the echo
  let r = shared.get(ctx); if (r) return r;
  const n = 60, re = new Float32Array(n + 1), im = new Float32Array(n + 1); for (let k = 1; k <= n; k++) im[k] = 1 / Math.pow(k, SPEC.tilt);
  const sat = new Float32Array(2048); for (let i = 0; i < 2048; i++) { const x = i / 1024 - 1; sat[i] = Math.tanh(SPEC.sat * x) / Math.tanh(SPEC.sat); }
  const len = Math.floor(ctx.sampleRate * 1.0), ir = ctx.createBuffer(1, len, ctx.sampleRate), d = ir.getChannelData(0); // a dark, hollow echo
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.4) * (i < 600 ? i / 600 : 1);
  shared.set(ctx, (r = { wave: ctx.createPeriodicWave(re, im), sat, ir })); return r;
}
function echoOf(ctx, R) { // the shared echo, made the first time it is needed
  if (!R.echo) { R.echo = ctx.createConvolver(); R.echo.buffer = R.ir; const lpw = ctx.createBiquadFilter(); lpw.type = "lowpass"; lpw.frequency.value = 1400; R.echo.connect(lpw).connect(echoBus); }
  return R.echo;
}
// Called once when the audio graph is built (client.js): the voice wave, the echo and its impulse response are made now, not in the middle of the first zombie growl (that stalled the
// audio and the frame right when a zombie came out of its cave, and was heard as crackle).
export function prepareZombieVoice(ctx) { const R = resources(ctx); if (echoBus && !PHONE) echoOf(ctx, R); }
// ctx: the AudioContext, dest: where it goes (a panner / bus), noise: an AudioBuffer of white noise, vol: 0..~1.3, muffle: an extra low-pass cut-off in Hz for a voice heard through rock (0 = none)
export function zombieVoice(ctx, dest, noise, kind, vol, t0 = ctx.currentTime, muffle = 0) {
  const K = KINDS[kind] || KINDS.groan, R = resources(ctx), v = SPEC;
  if (active >= (kind === "groan" || kind === "hurt" || kind === "snarl" ? (PHONE ? 1 : 2) : (PHONE ? 2 : 3))) return; // (at most 3 long voices at once: a crowd coming out of a cave must not overload the audio thread)
  const dur = v.dur * K.len * (0.92 + Math.random() * 0.16), pm = K.pitch * (0.92 + Math.random() * 0.16), end = t0 + dur, f0avg = (v.f0.reduce((a, p) => a + p[1], 0) / v.f0.length) * pm;
  const ramp = (param, pts, scale) => { param.setValueAtTime(pts[0][1] * scale, t0); for (let i = 1; i < pts.length; i++) param.linearRampToValueAtTime(pts[i][1] * scale, t0 + dur * pts[i][0]); };
  const mix = ctx.createGain();
  const jit = ctx.createBufferSource(); jit.buffer = noise; jit.loop = true; const jlp = ctx.createBiquadFilter(); jlp.type = "lowpass"; jlp.frequency.value = 22; const jg = ctx.createGain(); jg.gain.value = f0avg * v.jitter * 2.5; jit.connect(jlp).connect(jg);
  const vib = ctx.createOscillator(), vg = ctx.createGain(); vib.frequency.value = v.vib[0]; vg.gain.value = f0avg * v.vib[1]; vib.connect(vg);
  const srcs = [vib, jit];
  for (const [mult, g] of v.src) { const o = ctx.createOscillator(); o.setPeriodicWave(R.wave); ramp(o.frequency, v.f0, mult * pm); jg.connect(o.frequency); vg.connect(o.frequency); const og = ctx.createGain(); og.gain.value = g; o.connect(og).connect(mix); srcs.push(o); }
  const sh = ctx.createWaveShaper(); sh.curve = R.sat; mix.connect(sh);
  const throat = ctx.createGain(), weights = [1, 0.75, 0.4];
  for (let i = 0; i < 3; i++) {
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.Q.value = v.q[i]; const fg = ctx.createGain(); fg.gain.value = weights[i] * v.fgain;
    f.frequency.setValueAtTime(v.vowels[0][1][i], t0); for (let k = 1; k < v.vowels.length; k++) f.frequency.linearRampToValueAtTime(v.vowels[k][1][i], t0 + dur * v.vowels[k][0]);
    sh.connect(f); f.connect(fg).connect(throat);
  }
  const chest = ctx.createBiquadFilter(); chest.type = "lowpass"; chest.frequency.value = 260; const cg = ctx.createGain(); cg.gain.value = v.chest; sh.connect(chest); chest.connect(cg).connect(throat);
  const am = ctx.createGain(); am.gain.value = 1 - v.am.depth / 2; throat.connect(am);
  const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = v.am.hz * (0.9 + Math.random() * 0.2); lg.gain.value = v.am.depth / 2; lfo.connect(lg).connect(am.gain); srcs.push(lfo);
  const ns = ctx.createBufferSource(); ns.buffer = noise; const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = v.noise.lo; const nl = ctx.createBiquadFilter(); nl.type = "lowpass"; nl.frequency.value = v.noise.hi; const ng = ctx.createGain(); ng.gain.value = v.noise.gain; ns.connect(hp).connect(nl).connect(ng).connect(am);
  const env = ctx.createGain(); env.gain.setValueAtTime(0.0001, t0); for (const [t, l] of v.env) env.gain.linearRampToValueAtTime(Math.max(0.0001, l), t0 + dur * t);
  am.connect(env);
  const fin = ctx.createBiquadFilter(); fin.type = "lowpass"; fin.frequency.value = muffle ? Math.min(v.lp, muffle) : v.lp; fin.Q.value = 0.5; env.connect(fin);
  const out = ctx.createGain(); out.gain.value = Math.max(0.0001, LEVEL * K.gain * vol); out.connect(dest);
  const dry = ctx.createGain(); dry.gain.value = 1 - v.reverb * 0.5; fin.connect(dry).connect(out);
  if (echoBus && !PHONE) { // one echo (a convolver) shared by every voice: a convolver per voice was far too heavy with a crowd groaning
    const send = ctx.createGain(); send.gain.value = v.reverb * LEVEL * K.gain * vol; fin.connect(send).connect(echoOf(ctx, R));
  }
  for (const o of srcs) { o.start(t0); o.stop(end + 0.1); } ns.start(t0, Math.random() * Math.max(0.1, noise.duration - dur - 0.2)); ns.stop(end + 0.1);
  active++; ns.onended = () => { active--; };
}
