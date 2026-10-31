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

  function buildModel(ch) { // → { group, mixer, acts } or null while the character file has not arrived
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
    let gear = null; try { gear = gearKit ? gearKit(clone, group, ch) : null; } catch { gear = null; } // the rucksack, the weapons, the torch: what the other player carries
    group.updateMatrixWorld(true);
    const top = new THREE.Box3().setFromObject(clone).max.y; // (the name floats a little above the head, whatever size the model has)
    const tag = nameTag("Friend"); tag.position.set(0, (top > 0 ? top : 1) * 1.25, 0); group.add(tag);
    const bones = []; // the spine and the head, for the action poses (the whole model is never tilted: it only bends at the back, like a person)
    for (const [re, w] of [[/Spine$/, 0.3], [/Spine(1|01)$/, 0.35], [/Spine(2|02)$/, 0.35], [/Head$/, -0.3]]) { let f = null; clone.traverse((o) => { if (!f && o.isBone && re.test(o.name)) f = o; }); if (f) bones.push({ b: f, w, d: null, dInv: new THREE.Quaternion(), after: new THREE.Quaternion() }); }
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
    p.snaps.push({ t, x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw });
    if (p.snaps.length > KEEP) p.snaps.shift();
    p.c = msg.c || ""; p.a = msg.a; p.sp = msg.sp; p.lastAt = t;
    p.carry = { g: msg.g | 0, h: msg.h | 0, t: msg.t | 0, f: msg.f | 0 }; p.act = msg.act | 0; // act: 0 none, 1 gather, 2 search / pick up, 3 dig, 4 eat / drink
  }
  function onLeft(id) { const p = peers.get(id); if (p) { dispose(p); peers.delete(id); } }
  function clear() { for (const p of peers.values()) dispose(p); peers.clear(); for (const k in pool) { const m = pool[k]; if (m.gear) m.gear.dispose(); m.mixer.stopAllAction(); m.tag.material.map.dispose(); m.tag.material.dispose(); delete pool[k]; } }
  function prebuild(ch) { // build the avatar of that castaway now (behind the loading screen); false while its model file has not arrived
    if (pool[ch]) return true; const m = buildModel(ch); if (!m) return false; m.group.visible = false; pool[ch] = m; return true;
  }
  const takeModel = (ch) => { const m = pool[ch]; if (m) { delete pool[ch]; return m; } return buildModel(ch); };

  const shortest = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2; return d; };
  const tgt = { x: 0, y: 0, z: 0, yaw: 0 };
  function update(dt, here, viewer) { // here: where the local player is ("" outside, or the cave they are in); viewer: their position (the avatar of a far friend is drawn more cheaply on a phone)
    const now = performance.now() / 1000, tt = now - DELAY, sm = 1 - Math.exp(-SMOOTH * Math.min(dt, 0.1));
    for (const p of peers.values()) {
      const S = p.snaps; if (!S.length) continue;
      if (!p.model) { p.model = takeModel(p.ch); if (!p.model) continue; scene.add(p.model.group); p.model.group.visible = false; }
      const M = p.model, show = p.c === here && now - p.lastAt < STALE;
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
      { const nm = (getName && getName(p.id)) || "Friend", tg = M.tag.userData; if (tg.text !== nm) { tg.text = nm; drawTag(tg.cv, nm); M.tag.material.map.needsUpdate = true; } } // (their name, as they typed it in the lobby)
      if (M.gear && p.carry) M.gear.apply(p.carry); // (only changes when they pick something up, put it away or switch)
      const far = phone && viewer ? Math.hypot(p.disp.x - viewer.x, p.disp.z - viewer.z) : 0; // (phones only: a friend more than 20 m away is animated every other frame, and 35 m away has no name tag)
      if (phone && M.tag.visible !== far < 35) M.tag.visible = far < 35;
      // animation: idle / walk / run, cross-faded like the local player's; without a run clip a run is a faster walk
      const sprintFx = p.a === 2 && !M.acts.run, want = sprintFx ? "walk" : p.a === 2 ? "run" : p.a === 1 ? "walk" : "idle";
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
        M.lean = (M.lean || 0) + (lean - (M.lean || 0)) * Math.min(1, dt * 10);
      }
      p.accDt = (p.accDt || 0) + dt;
      if (phone && far > 20 && ((p.fr = (p.fr || 0) + 1) & 1)) continue; // (phones: the skeleton of a far friend is posed every other frame)
      M.mixer.update(p.accDt); p.accDt = 0;
      // The bend is laid on the bones AFTER the clip has posed them. A still pose (the frozen idle) is NOT written again by the mixer, so the bend of the last frame is still on the
      // bone: it is taken off first (unless the mixer did write the bone since: then the bone is fresh), and the new one is put on. Without this it would add up frame after frame.
      for (const e of M.bones) { if (e.d && e.b.quaternion.equals(e.after)) e.b.quaternion.premultiply(e.dInv); e.d = null; }
      if (Math.abs(M.lean || 0) > 0.01 && M.bones.length) {
        M.group.updateMatrixWorld(true); M.group.getWorldQuaternion(_gq); _ax.set(1, 0, 0).applyQuaternion(_gq); // the model's left-right axis
        for (const e of M.bones) {
          const b = e.b; if (!b.parent) continue;
          b.parent.updateWorldMatrix(true, false); b.parent.getWorldQuaternion(_pq);
          _rq.setFromAxisAngle(_ax, -M.lean * e.w); // local' = P^-1 * R * P * local
          e.d = _pq.clone().invert().multiply(_rq).multiply(_pq); e.dInv.copy(e.d).invert();
          b.quaternion.premultiply(e.d); e.after.copy(b.quaternion); b.updateMatrixWorld(true);
        }
      }
    }
  }
  function partner() { // where the other player is right now (the newest news, not the smoothed avatar): the minimap, the compass and the big map point at it. c = the cave they are in ("" outside)
    const now = performance.now() / 1000;
    for (const p of peers.values()) { const l = p.snaps[p.snaps.length - 1]; if (l && now - p.lastAt < STALE * 3) return { id: p.id, x: l.x, y: l.y, z: l.z, c: p.c, ch: p.ch, a: p.a | 0, sp: +p.sp || 0, t: p.carry ? p.carry.t : 0, f: p.carry ? p.carry.f : 0, act: p.act | 0, h: p.carry ? p.carry.h : 0 }; }
    return null;
  }
  const debug = () => [...peers.values()].map((p) => { const m = p.model, l = p.snaps[p.snaps.length - 1] || {}; return { id: p.id, act: p.act, lean: m && +(m.lean || 0).toFixed(2), nBones: m && m.bones.length, tag: m && m.tag.userData.text, q1: m && m.bones[1] && m.bones[1].b.quaternion.toArray().map((v) => +v.toFixed(3)), ch: p.ch, c: p.c, built: !!m, visible: !!(m && m.group.visible), state: m && m.state, size: m && (() => { const b = new THREE.Box3().setFromObject(m.group), v = new THREE.Vector3(); b.getSize(v); let meshes = 0, vis = 0; m.group.traverse((o) => { if (o.isMesh) { meshes++; if (o.visible) vis++; } }); return { h: +v.y.toFixed(3), w: +v.x.toFixed(3), meshes, vis, scale: +m.group.children[0].scale.x.toFixed(4) }; })(), gear: m && m.gear && m.gear.state(), shown: m && [+m.group.position.x.toFixed(2), +m.group.position.y.toFixed(2), +m.group.position.z.toFixed(2)], latest: [l.x, l.y, l.z], snaps: p.snaps.length }; });
  return { onPeer, onLeft, update, clear, prebuild, partner, count: () => peers.size, debug };
}
