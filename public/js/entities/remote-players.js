// ── The other player in a two-player game ─────────────────────────────────────────────────────────────────────────────────────
// The server passes on the other player's position about 10 times a second ({type:"peer", id, x, y, z, yaw, sp, a, ch, c}; see server.js). Here it becomes a second castaway
// walking about the island: a copy of the boy's or the girl's model (what the other player chose), played with the same idle / walk / run animations as the local player.
//   * smooth: a position is never shown the moment it arrives. The avatar is drawn DELAY seconds in the past, sliding between the two updates around that moment,
//     so a gap or a late packet does not make it jump. (A jump of more than SNAP metres, a teleport or a cave, is shown at once.)
//   * the animation is chosen by the sender (a: 0 idle, 1 walk, 2 run, sp: its speed), so the legs always match how the other player really moves.
//   * a player in a different place (c: the cave they are in, "" = outside) is not drawn, their coordinates would be far away.
import * as THREE from "three";

const DELAY = 0.18, EXTRAP = 0.25, SMOOTH = 14, SNAP = 12, KEEP = 24, STALE = 6; // seconds behind / seconds it may carry on past the newest news / how fast the drawn avatar follows its target / metres / snapshots kept / seconds without news before the avatar is hidden

function drawTag(cv, text) { // the name, shrunk to fit if it is long
  const g = cv.getContext("2d"); g.clearRect(0, 0, cv.width, cv.height); g.textAlign = "center"; g.textBaseline = "middle";
  let size = 34; g.font = "700 " + size + "px 'Segoe UI', Arial, sans-serif"; while (size > 16 && g.measureText(text).width > 236) { size -= 2; g.font = "700 " + size + "px 'Segoe UI', Arial, sans-serif"; }
  g.lineWidth = 6; g.strokeStyle = "rgba(0,0,0,0.75)"; g.strokeText(text, 128, 34); g.fillStyle = "#bfe8ff"; g.fillText(text, 128, 34);
}
function nameTag(text) {
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 64; drawTag(cv, text);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false }));
  sp.scale.set(1.5, 0.375, 1); sp.renderOrder = 8; sp.raycast = () => { }; sp.userData.cv = cv; sp.userData.text = text;
  return sp;
}

const _gq = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _rq = new THREE.Quaternion(), _ax = new THREE.Vector3();
export function createRemotePlayers({ scene, SkeletonUtils, getTemplate, phone, gearKit, getName }) {
  const peers = new Map(), pool = {}; // pool: avatars built ahead of time (prebuild), so the first sight of the other player does not stall a frame

  function buildModel(ch, bare) { // → { group, mixer, acts } or null while the character file has not arrived (bare: no rucksack, no name: a fallen player's body)
    const tpl = getTemplate(ch);
    if (!tpl || !tpl.scene || !tpl.acts || !tpl.acts.walk || !tpl.acts.idle) return null;
    const clone = SkeletonUtils.clone(tpl.scene);
    clone.rotation.x = 0; // (the local player's sprint lean is on the shared model: the copy stands upright)
    clone.traverse((o) => { if (o.isBone) for (const c of o.children.slice()) if (!c.isBone) o.remove(c); }); // no weapon, torch or backpack of the local player
    clone.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false; } }); // (a cloned skinned mesh is culled by its bind-pose bounds and vanishes: the zombies do the same)
    const group = new THREE.Group(); group.userData.noCull = true; group.add(clone);
    const mixer = new THREE.AnimationMixer(clone), acts = {};
    acts.walk = mixer.clipAction(tpl.acts.walk.getClip());
    acts.idle = mixer.clipAction(tpl.acts.idle.getClip());
    acts.run = tpl.acts.run ? mixer.clipAction(tpl.acts.run.getClip()) : null; // (the girl without a run clip: a fast walk)
    for (const k in acts) if (acts[k]) { acts[k].play(); acts[k].enabled = k === "idle"; }
    acts.idle.time = tpl.acts.idle.time; acts.idle.paused = true; // idle = the walk frozen at its legs-together frame (the same trick as the local player)
    mixer.update(0); // (posed at idle now: the rucksack below is placed against the shoulder blades of that pose, as it is on the local player)
    if (bare) return { group, mixer, acts, clone };
    let gear = null; try { gear = gearKit ? gearKit(clone, group, ch) : null; } catch { gear = null; } // the rucksack, the weapons, the torch: what the other player carries
    group.updateMatrixWorld(true);
    const top = new THREE.Box3().setFromObject(clone).max.y; // (the name floats a little above the head, whatever size the model has)
    const tag = nameTag("Friend"); tag.position.set(0, (top > 0 ? top : 1) * 1.25, 0); group.add(tag);
    const bones = []; // the spine and the head, for the action poses (the whole model is never tilted: it only bends at the back, like a person)
    for (const [re, w, isHold] of [[/Spine$/, 0.3], [/Spine(1|01)$/, 0.35], [/Spine(2|02)$/, 0.35], [/Head$/, -0.3], [/LeftArm$/, 0.25, 1], [/RightArm$/, 0.7, 1], [/LeftForeArm$/, 0.8, 1], [/RightForeArm$/, 0.9, 1]]) { let f = null; clone.traverse((o) => { if (!f && o.isBone && re.test(o.name)) f = o; }); if (f) bones.push({ b: f, w, c: isHold ? 1 : 0, d: null, dInv: new THREE.Quaternion(), after: new THREE.Quaternion() }); }
    return { group, mixer, acts, state: "idle", tag, gear, body: clone, bones };
  }

  function dispose(p) {
    if (p.model) { if (p.model.gear) p.model.gear.dispose(); scene.remove(p.model.group); p.model.mixer.stopAllAction(); p.model.tag.material.map.dispose(); p.model.tag.material.dispose(); p.model = null; }
  }

  function onPeer(msg) {
    let p = peers.get(msg.id);
    if (!p) { p = { id: msg.id, snaps: [], model: null, ch: msg.ch, c: "", a: 0, sp: 0, lastAt: 0 }; peers.set(msg.id, p); }
    if (msg.ch !== p.ch) { dispose(p); p.ch = msg.ch; }
    const t = performance.now() / 1000, last = p.snaps[p.snaps.length - 1];
    if (last && Math.hypot(msg.x - last.x, msg.z - last.z) > SNAP) p.snaps.length = 0; // a teleport / a cave: no sliding across the island
    if (p.lastAt) { const gap = t - p.lastAt; p.maxGap = Math.max(gap, (p.maxGap || 0.1) * 0.985); } // how late the news can be on this connection: the avatar is drawn that far in the past, so a slow or jumpy link (another network) still looks smooth
    p.snaps.push({ t, x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw });
    if (p.snaps.length > KEEP) p.snaps.shift();
    p.c = msg.c || ""; p.a = msg.a; p.sp = msg.sp; p.lastAt = t;
    p.carry = { g: msg.g | 0, h: msg.h | 0, t: msg.t | 0, f: msg.f | 0 }; p.act = msg.act | 0; // act: 0 none, 1 gather, 2 search / pick up, 3 dig, 4 eat / drink
  }
  function onLeft(id) { const p = peers.get(id); if (p) { dispose(p); peers.delete(id); } }
  function clear() { for (const c of corpses.values()) disposeCorpse(c); corpses.clear(); for (const p of peers.values()) dispose(p); peers.clear(); for (const k in pool) { const m = pool[k]; if (m.gear) m.gear.dispose(); m.mixer.stopAllAction(); m.tag.material.map.dispose(); m.tag.material.dispose(); delete pool[k]; } }
  function prebuild(ch) { // build the avatar of that castaway now (behind the loading screen); false while its model file has not arrived
    if (pool[ch]) return true; const m = buildModel(ch); if (!m) return false; m.group.visible = false; pool[ch] = m; return true;
  }
  const takeModel = (ch) => { const m = pool[ch]; if (m) { delete pool[ch]; return m; } return buildModel(ch); };

  // ── a fallen player ───────────────────────────────────────────────────────────────────────────────────────────────────────
  // The server keeps where a player fell (state.corpses) and who carries them (state.carry); every screen draws the same body from that. The body is a copy of the fallen player's model,
  // frozen in a pose: it falls onto its back (FALL_SECS), lies there with the arms and legs loose, is lifted onto the carrier's shoulder (LIFT_SECS) and rides there (it is positioned from
  // the carrier's own position, yaw and speed every frame, so it cannot shake or slide), and is laid down again when the carrier puts it down (PUT_SECS). Nothing here is simulated: a pose is
  // a blend between bone rotations worked out once when the body is built.
  const FALL_SECS = 1.1, LIFT_SECS = 1.15, PUT_SECS = 0.9;
  const CARRY = { x: 0.04, y: 1.03, z: 0.03, yaw: 0, tilt: 0.2 }; // a fireman's carry: the body lies across the carrier's shoulders (belly down, head to the carrier's left, legs to the right). Place of the body's hips, in fractions of the body's height: sideways, up, forward; turned from the carrier's facing; how far the head end sags
  const BONES = { sp: /Spine$/, s1: /Spine(1|01)$/, s2: /Spine(2|02)$/, hd: /Head$/, aL: /LeftArm$/, aR: /RightArm$/, eL: /LeftForeArm$/, eR: /RightForeArm$/, uL: /LeftUpLeg$/, uR: /RightUpLeg$/, kL: /LeftLeg$/, kR: /RightLeg$/, hp: /Hips$/ };
  const POSES = { // [axis, angle (side: sign of which side of the body the bone is on, so + opens outward)] in model axes, standing frame
    lie: { aL: [["z", 0.34, 1]], aR: [["z", 0.58, 1]], eL: [["x", -0.3]], eR: [["x", -0.12]], uL: [["z", 0.1, 1]], uR: [["z", 0.2, 1]], hd: [["z", 0.3], ["y", 0.38]], s1: [["y", 0.1]], sp: [["z", -0.05]] },
    carry: { aL: [["x", -1.3]], aR: [["x", -1.4]], eL: [["x", -0.25]], eR: [["x", -0.2]], uL: [["x", -0.8]], uR: [["x", -0.95]], kL: [["x", 0.12]], kR: [["x", 0.2]], hd: [["x", 0.55], ["z", 0.15]], s1: [["x", 0.18]], s2: [["x", 0.18]] },
  };
  const corpses = new Map(); // playerId -> { id, ch, root, body, m, rec, fall, k, goal, ... }
  const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
  const _m4 = new THREE.Matrix4(), _bx = new THREE.Vector3(0, 0, -1), _by = new THREE.Vector3(1, 0, 0), _bz = new THREE.Vector3(0, -1, 0); // the body's own x / y / z axes, seen from the carrier: x -> back, y (head) -> left, z (face) -> down
  const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _bp = new THREE.Vector3();
  const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

  function buildCorpse(c) { // false while the character file has not arrived
    const m = buildModel(c.rec.ch, true); if (!m) return false;
    const root = new THREE.Group(), body = new THREE.Group(); root.add(body); body.add(m.group); root.userData.noCull = true; root.visible = false;
    const clone = m.clone, bones = {}; clone.traverse((o) => { if (o.isBone) for (const k in BONES) if (!bones[k] && BONES[k].test(o.name)) bones[k] = o; });
    m.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone), H = Math.max(1, box.max.y - box.min.y) || 1.7; // (a skinned model's box is its bind pose: good enough for the size)
    const hipY = bones.hp ? bones.hp.getWorldPosition(_bp).y : H * 0.52;
    body.position.y = -hipY; // the body turns about its hips
    const keys = Object.keys(bones).filter((k) => k !== "hp"), base = {}, pose = { lie: {}, carry: {} };
    for (const k of keys) base[k] = bones[k].quaternion.clone();
    const order = keys.slice().sort((a, b) => { let da = 0, db = 0; for (let o = bones[a]; o; o = o.parent) da++; for (let o = bones[b]; o; o = o.parent) db++; return da - db; }); // parents first
    for (const name of ["lie", "carry"]) { // work out the bone rotations of each pose once
      for (const k of keys) bones[k].quaternion.copy(base[k]);
      m.group.updateMatrixWorld(true);
      for (const k of order) {
        const b = bones[k], list = POSES[name][k]; if (list && b.parent) {
          for (const [axis, ang, side] of list) {
            b.parent.updateWorldMatrix(true, false); b.parent.getWorldQuaternion(_q1); b.getWorldPosition(_v); const s = side ? (_v.x >= 0 ? 1 : -1) : 1; // (the model's left-right axis)
            _q2.setFromAxisAngle(AX[axis], ang * s); b.quaternion.premultiply(_q3.copy(_q1).invert().multiply(_q2).multiply(_q1));
          }
        }
        b.updateMatrixWorld(true);
        pose[name][k] = b.quaternion.clone();
      }
    }
    for (const k of keys) bones[k].quaternion.copy(base[k]); m.group.updateMatrixWorld(true);
    const minZ = new THREE.Box3().setFromObject(clone).min.z;
    return Object.assign(c, { root, body, m, bones, keys, base, pose, H, hipY, lift: Math.max(0.1, -minZ * 0.9) + 0.03 });
  }
  function disposeCorpse(c) { if (c.root) { if (c.root.parent) c.root.parent.remove(c.root); if (c.m) c.m.mixer.stopAllAction(); } }
  function syncCorpses(map, carry) { // the server's news (every state message): who lies where, who carries whom
    const seen = new Set();
    for (const id in map || {}) {
      const r = map[id]; seen.add(id);
      let c = corpses.get(id);
      if (!c) { c = { id, rec: r, fall: r.ago < 1500 ? Math.min(1, r.ago / 1000 / FALL_SECS) : 1, k: 0, goal: 0, built: false }; corpses.set(id, c); }
      else if (c.rec.ch !== r.ch) { disposeCorpse(c); c.built = false; }
      c.rec = r;
    }
    for (const id of [...corpses.keys()]) if (!seen.has(id)) { disposeCorpse(corpses.get(id)); corpses.delete(id); }
    for (const c of corpses.values()) {
      const mine = carry && carry.body === c.id, was = c.goal;
      c.carrier = mine ? carry.carrier : null; c.goal = mine ? 1 : 0;
      if (mine) c.lastCarrier = carry.carrier;
      if (mine && !was) c.k = Math.max(c.k, Math.min(1, carry.ago / 1000 / LIFT_SECS)); // (a pick-up seen late is shown from where it would be)
    }
  }
  const carrierOf = (c, ctx) => { // → { x, y, z, yaw, speed } of whoever carries (or has just put down) this body, drawn where that player is drawn; null when they are not in sight
    const who = c.carrier || c.lastCarrier; if (!who) return null;
    if (who === ctx.me) return ctx.mePos ? { x: ctx.mePos.x, y: ctx.mePos.y, z: ctx.mePos.z, yaw: ctx.meYaw, speed: ctx.meSpeed || 0 } : null;
    const p = peers.get(who), M = p && p.model; if (!M || !M.group.visible) return null;
    return { x: M.group.position.x, y: M.group.position.y, z: M.group.position.z, yaw: M.group.rotation.y, speed: p.sp || 0 };
  };
  const cp = { pos: new THREE.Vector3(), q: new THREE.Quaternion() };
  function carriedPose(c, car, t, out) { // the body's world position and rotation while it rides on `car`
    const H = c.H, T = (typeof window !== "undefined" && window.__carryTune) || CARRY, mv = Math.min(1, car.speed / 4);
    const bob = Math.sin(t * 7.5) * 0.018 * H * mv, sway = Math.sin(t * 3.75) * 0.035 * mv; // a step-by-step rise and fall and a slow sway; none when standing still
    _v.set(T.x * H, T.y * H + bob, T.z * H).applyAxisAngle(AX.y, car.yaw);
    out.pos.set(car.x + _v.x, car.y + _v.y, car.z + _v.z);
    _q1.setFromRotationMatrix(_m4.makeBasis(_bx, _by, _bz)); // lying across the shoulders, belly down, head on the carrier's left
    _q2.setFromAxisAngle(AX.z, -T.tilt + sway); _q1.premultiply(_q2); // the head end sags a little, and sways with the steps
    _q2.setFromAxisAngle(AX.y, car.yaw + (T.yaw || 0)); out.q.copy(_q2).multiply(_q1);
  }
  function updateCorpses(dt, ctx) {
    const t = performance.now() / 1000;
    for (const c of corpses.values()) {
      if (!c.built) { c.built = !!buildCorpse(c); if (!c.built) continue; }
      const car = carrierOf(c, ctx), r = c.rec, here = (r.c || "") === ctx.here;
      if (c.goal === 1 && c.k < 1) c.k = Math.min(1, c.k + dt / LIFT_SECS); else if (c.goal === 0 && c.k > 0) c.k = Math.max(0, c.k - dt / PUT_SECS);
      if (c.fall < 1) c.fall = Math.min(1, c.fall + dt / FALL_SECS);
      const show = c.k > 0 ? !!car : here; // (in the air between the ground and the shoulder, or on it: only while the carrier is in sight)
      if (!show) { c.root.visible = false; continue; }
      if (!c.root.parent) scene.add(c.root);
      c.root.visible = true;
      // lying: where the body fell, on its back (the fall is a collapse onto the back: the hips drop, the body turns flat)
      const ground = ctx.ground ? ctx.ground(r.x, r.z, r.c || "", r.y) : r.y, fe = ease(c.fall), yawL = (r.yaw || 0) + 0.5;
      const lyingY = ground + c.hipY + (c.lift - c.hipY) * fe;
      _e.set(-Math.PI / 2 * fe, yawL, 0, "YXZ"); const lyQ = _q3.setFromEuler(_e).clone();
      const lyP = _w.set(r.x, lyingY, r.z).clone();
      let k = ease(c.k);
      if (car && c.k > 0) {
        carriedPose(c, car, t, cp);
        const arc = Math.sin(Math.PI * k) * 0.3 * (c.H / 1.7);
        c.root.position.lerpVectors(lyP, cp.pos, k); c.root.position.y += arc * (k < 1 ? 1 : 0);
        c.root.quaternion.copy(lyQ).slerp(cp.q, k);
      } else { c.root.position.copy(lyP); c.root.quaternion.copy(lyQ); k = 0; }
      // the bones: standing -> loose on the ground (while it falls) -> hanging over the shoulder (while it is lifted)
      for (const key of c.keys) { const b = c.bones[key]; b.quaternion.copy(c.base[key]).slerp(c.pose.lie[key], fe).slerp(c.pose.carry[key], k); }
    }
  }
  const carrierPose = (id, ctx) => { const c = corpses.get(id); return c && c.carrier ? carrierOf(c, ctx) : null; }; // where the body of `id` is being carried (that screen's camera follows it)

  const shortest = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2; return d; };
  const tgt = { x: 0, y: 0, z: 0, yaw: 0 };
  function update(dt, here, viewer, ctx) { // here: where the local player is ("" outside, or the cave they are in); viewer: their position (the avatar of a far friend is drawn more cheaply on a phone); ctx: the fallen players' bodies (me, mePos, meYaw, meSpeed, ground)
    const now = performance.now() / 1000, sm = 1 - Math.exp(-SMOOTH * Math.min(dt, 0.1));
    for (const p of peers.values()) {
      const S = p.snaps; if (!S.length) continue;
      const wantD = Math.min(0.6, Math.max(DELAY, (p.maxGap || 0.1) * 1.25)); p.delay = (p.delay || DELAY) + (wantD - (p.delay || DELAY)) * Math.min(1, dt * 1.2); const tt = now - p.delay;
      if (!p.model) { p.model = takeModel(p.ch); if (!p.model) continue; scene.add(p.model.group); p.model.group.visible = false; }
      const seated = !!p.seat, M = p.model, show = seated || (p.c === here && now - p.lastAt < STALE && !corpses.has(p.id)); // (a fallen player is drawn as a body, not as a walking avatar; a player sitting in the escape car is drawn where the car puts them)
      if (M.group.visible !== show) { M.group.visible = show; if (!show) p.disp = null; }
      if (!show) continue;
      // where the avatar should be: between the two news items around "now minus DELAY"; when the news is late it carries on at the last speed for a moment (a late packet must not freeze it)
      const last = S[S.length - 1];
      if (tt <= S[0].t) { tgt.x = S[0].x; tgt.y = S[0].y; tgt.z = S[0].z; tgt.yaw = S[0].yaw; }
      else if (tt >= last.t) {
        tgt.x = last.x; tgt.y = last.y; tgt.z = last.z; tgt.yaw = last.yaw;
        const prev = S.length > 1 ? S[S.length - 2] : null;
        if (prev && last.t > prev.t) {
          const over = Math.min(tt - last.t, EXTRAP), f = over * (1 - 0.5 * over / EXTRAP), dtn = last.t - prev.t; let vx = (last.x - prev.x) / dtn, vz = (last.z - prev.z) / dtn, vy = (last.y - prev.y) / dtn; const sp = Math.hypot(vx, vz);
          if (sp > 14) { vx *= 14 / sp; vz *= 14 / sp; } // (never run off after a jump)
          tgt.x += vx * f; tgt.z += vz * f; tgt.y += Math.max(-3, Math.min(3, vy)) * f;
        }
      } else {
        for (let i = 0; i < S.length - 1; i++) if (S[i].t <= tt && tt <= S[i + 1].t) {
          const a = S[i], b = S[i + 1], k = b.t > a.t ? (tt - a.t) / (b.t - a.t) : 1;
          tgt.x = a.x + (b.x - a.x) * k; tgt.y = a.y + (b.y - a.y) * k; tgt.z = a.z + (b.z - a.z) * k; tgt.yaw = a.yaw + shortest(a.yaw, b.yaw) * k; break;
        }
      }
      // the drawn avatar eases towards that target (a little network jitter never shows); a jump (a teleport, a cave) is shown at once
      if (!p.disp || Math.hypot(tgt.x - p.disp.x, tgt.z - p.disp.z) > SNAP) p.disp = { x: tgt.x, y: tgt.y, z: tgt.z, yaw: tgt.yaw };
      else { const d = p.disp; d.x += (tgt.x - d.x) * sm; d.y += (tgt.y - d.y) * sm; d.z += (tgt.z - d.z) * sm; d.yaw += shortest(d.yaw, tgt.yaw) * sm; }
      M.group.position.set(p.disp.x, p.disp.y, p.disp.z); M.group.rotation.y = p.disp.yaw;
      if (seated) { const st = p.seat(); if (st) { M.group.position.set(st.x, st.y, st.z); M.group.rotation.y = st.yaw; } } // in the car: exactly where the car's seat is this frame (no smoothing, so it never lags behind the car)
      { const nm = (getName && getName(p.id)) || "Friend", tg = M.tag.userData; if (tg.text !== nm) { tg.text = nm; drawTag(tg.cv, nm); M.tag.material.map.needsUpdate = true; } } // (their name, as they typed it in the lobby)
      if (M.gear && p.carry) M.gear.apply(p.carry); // (only changes when they pick something up, put it away or switch)
      const far = phone && viewer ? Math.hypot(p.disp.x - viewer.x, p.disp.z - viewer.z) : 0; // (phones only: a friend more than 20 m away is animated every other frame, and 35 m away has no name tag)
      if (phone && M.tag.visible !== far < 35) M.tag.visible = far < 35;
      if (viewer) { const dd = Math.hypot(p.disp.x - viewer.x, p.disp.z - viewer.z), k = Math.min(1, Math.max(0.35, dd / 7)); M.tag.scale.set(1.5 * k, 0.375 * k, 1); } // (a friend standing close gets a small name tag: it stays inside the screen and off the panels instead of growing huge)
      if (seated) M.tag.visible = false; else if (!M.tag.visible && !phone) M.tag.visible = true; // (no floating name inside the car)
      // animation: idle / walk / run, cross-faded like the local player's; without a run clip a run is a faster walk
      const pa = seated ? 0 : p.a, sprintFx = pa === 2 && !M.acts.run, want = sprintFx ? "walk" : pa === 2 ? "run" : pa === 1 ? "walk" : "idle";
      if (want !== M.state) { const from = M.acts[M.state], to = M.acts[want]; if (from && to) { to.enabled = true; from.crossFadeTo(to, 0.2, false); } M.state = want; }
      if (M.acts.walk) M.acts.walk.setEffectiveTimeScale(sprintFx ? 1.7 : THREE.MathUtils.clamp(p.sp / 3.6, 0.55, 1.4));
      if (M.acts.run) M.acts.run.setEffectiveTimeScale(THREE.MathUtils.clamp(p.sp / 7, 0.7, 1.25));
      { // the target of the action pose (a hinge at the back, 0 = standing): bend to gather, search and dig; a small lift of the head to eat; a swing with the hammer while they break stone
        const ph = performance.now() / 1000, act = p.act | 0;
        let lean = 0;
        if (act === 1) lean = 0.55 + Math.sin(ph * 6) * 0.06;
        else if (act === 2) lean = 0.6;
        else if (act === 3) lean = 0.55 + Math.sin(ph * 8) * 0.12;
        else if (act === 4) lean = -0.12;
        else if (act === 5) lean = -0.25 + (Math.sin(ph * 4.5) * 0.5 + 0.5) * 0.85;
        else if (act === 6) lean = 0.2; // carrying a fallen teammate: a little forward under the weight
        M.lean = (M.lean || 0) + (lean - (M.lean || 0)) * Math.min(1, dt * 10);
        let hold = 0; for (const c of corpses.values()) if ((c.carrier || c.lastCarrier) === p.id && c.k > 0) { hold = 1; break; } // carrying a fallen teammate: both hands up to hold the body
        M.cw = (M.cw || 0) + (hold - (M.cw || 0)) * Math.min(1, dt * 4);
      }
      p.accDt = (p.accDt || 0) + dt;
      if (phone && far > 20 && ((p.fr = (p.fr || 0) + 1) & 1)) continue; // (phones: the skeleton of a far friend is posed every other frame)
      M.mixer.update(p.accDt); p.accDt = 0;
      // The bend is laid on the bones AFTER the clip has posed them. A still pose (the frozen idle) is NOT written again by the mixer, so the bend of the last frame is still on the
      // bone: it is taken off first (unless the mixer did write the bone since: then the bone is fresh), and the new one is put on. Without this it would add up frame after frame.
      for (const e of M.bones) { if (e.d && e.b.quaternion.equals(e.after)) e.b.quaternion.premultiply(e.dInv); e.d = null; }
      if ((Math.abs(M.lean || 0) > 0.01 || (M.cw || 0) > 0.01) && M.bones.length) {
        M.group.updateMatrixWorld(true); M.group.getWorldQuaternion(_gq); _ax.set(1, 0, 0).applyQuaternion(_gq); // the model's left-right axis
        for (const e of M.bones) {
          const b = e.b; if (!b.parent) continue;
          b.parent.updateWorldMatrix(true, false); b.parent.getWorldQuaternion(_pq);
          _rq.setFromAxisAngle(_ax, -(e.c ? (M.cw || 0) : (M.lean || 0)) * e.w); // local' = P^-1 * R * P * local
          e.d = _pq.clone().invert().multiply(_rq).multiply(_pq); e.dInv.copy(e.d).invert();
          b.quaternion.premultiply(e.d); e.after.copy(b.quaternion); b.updateMatrixWorld(true);
        }
      }
    }
    if (ctx) updateCorpses(dt, ctx);
  }
  function partner() { // where the other player is right now (the newest news, not the smoothed avatar): the minimap, the compass and the big map point at it. c = the cave they are in ("" outside)
    const now = performance.now() / 1000;
    for (const p of peers.values()) { const l = p.snaps[p.snaps.length - 1]; if (l && now - p.lastAt < STALE * 3) return { id: p.id, x: l.x, y: l.y, z: l.z, c: p.c, ch: p.ch, a: p.a | 0, sp: +p.sp || 0, t: p.carry ? p.carry.t : 0, f: p.carry ? p.carry.f : 0, act: p.act | 0, h: p.carry ? p.carry.h : 0 }; }
    return null;
  }
  const debug = () => [...peers.values()].map((p) => { const m = p.model, l = p.snaps[p.snaps.length - 1] || {}; return { id: p.id, seated: !!p.seat, grp: m && m.group.position.toArray().map((n) => +n.toFixed(2)), grpVis: m && m.group.visible, act: p.act, lean: m && +(m.lean || 0).toFixed(2), nBones: m && m.bones.length, tag: m && m.tag.userData.text, q1: m && m.bones[1] && m.bones[1].b.quaternion.toArray().map((v) => +v.toFixed(3)), ch: p.ch, c: p.c, built: !!m, visible: !!(m && m.group.visible), state: m && m.state, size: m && (() => { const b = new THREE.Box3().setFromObject(m.group), v = new THREE.Vector3(); b.getSize(v); let meshes = 0, vis = 0; m.group.traverse((o) => { if (o.isMesh) { meshes++; if (o.visible) vis++; } }); return { h: +v.y.toFixed(3), w: +v.x.toFixed(3), meshes, vis, scale: +m.group.children[0].scale.x.toFixed(4) }; })(), gear: m && m.gear && m.gear.state(), shown: m && [+m.group.position.x.toFixed(2), +m.group.position.y.toFixed(2), +m.group.position.z.toFixed(2)], latest: [l.x, l.y, l.z], snaps: p.snaps.length }; });
  const bodyDebug = () => [...corpses.values()].map((c) => ({ id: c.id, built: !!c.built, visible: !!(c.root && c.root.visible), k: +(c.k || 0).toFixed(2), fall: +(c.fall || 0).toFixed(2), carrier: c.carrier || null, H: c.H, pos: c.root && c.root.position.toArray().map((v) => +v.toFixed(2)), rec: c.rec }));
  function seat(id, fn) { const p = peers.get(id); if (p) { p.seat = fn || null; if (!fn) p.disp = null; } } // fn() -> { x, y, z, yaw } puts that player in the escape car (null: they walk about again)
  return { onPeer, onLeft, update, clear, prebuild, partner, seat, syncCorpses, carrierPose, hasBody: (id) => corpses.has(id), count: () => peers.size, debug, bodyDebug };
}
