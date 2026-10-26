// ── The other player in a two-player game ─────────────────────────────────────────────────────────────────────────────────────
// The server passes on the other player's position about 10 times a second ({type:"peer", id, x, y, z, yaw, sp, a, ch, c}; see server.js). Here it becomes a second castaway
// walking about the island: a copy of the boy's or the girl's model (what the other player chose), played with the same idle / walk / run animations as the local player.
//   * smooth: a position is never shown the moment it arrives. The avatar is drawn DELAY seconds in the past, sliding between the two updates around that moment,
//     so a gap or a late packet does not make it jump. (A jump of more than SNAP metres, a teleport or a cave, is shown at once.)
//   * the animation is chosen by the sender (a: 0 idle, 1 walk, 2 run, sp: its speed), so the legs always match how the other player really moves.
//   * a player in a different place (c: the cave they are in, "" = outside) is not drawn, their coordinates would be far away.
import * as THREE from "three";

const DELAY = 0.12, SNAP = 12, KEEP = 24, STALE = 6; // seconds behind / metres / snapshots kept / seconds without news before the avatar is hidden

function nameTag(text) {
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 64;
  const g = cv.getContext("2d"); g.font = "700 34px 'Segoe UI', Arial, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
  g.lineWidth = 6; g.strokeStyle = "rgba(0,0,0,0.75)"; g.strokeText(text, 128, 34); g.fillStyle = "#bfe8ff"; g.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false }));
  sp.scale.set(1.5, 0.375, 1); sp.renderOrder = 8; sp.raycast = () => { };
  return sp;
}

export function createRemotePlayers({ scene, SkeletonUtils, getTemplate }) {
  const peers = new Map();

  function buildModel(ch) { // → { group, mixer, acts } or null while the character file has not arrived
    const tpl = getTemplate(ch);
    if (!tpl || !tpl.scene || !tpl.acts || !tpl.acts.walk || !tpl.acts.idle) return null;
    const clone = SkeletonUtils.clone(tpl.scene);
    clone.rotation.x = 0; // (the local player's sprint lean is on the shared model: the copy stands upright)
    clone.traverse((o) => { if (o.isBone) for (const c of o.children.slice()) if (!c.isBone) o.remove(c); }); // no weapon, torch or backpack of the local player
    clone.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false; } }); // (a cloned skinned mesh is culled by its bind-pose bounds and vanishes: the zombies do the same)
    const group = new THREE.Group(); group.add(clone);
    const mixer = new THREE.AnimationMixer(clone), acts = {};
    acts.walk = mixer.clipAction(tpl.acts.walk.getClip());
    acts.idle = mixer.clipAction(tpl.acts.idle.getClip());
    acts.run = tpl.acts.run ? mixer.clipAction(tpl.acts.run.getClip()) : null; // (the girl without a run clip: a fast walk)
    for (const k in acts) if (acts[k]) { acts[k].play(); acts[k].enabled = k === "idle"; }
    acts.idle.time = tpl.acts.idle.time; acts.idle.paused = true; // idle = the walk frozen at its legs-together frame (the same trick as the local player)
    group.updateMatrixWorld(true);
    const top = new THREE.Box3().setFromObject(clone).max.y; // (the name floats a little above the head, whatever size the model has)
    const tag = nameTag("Friend"); tag.position.set(0, (top > 0 ? top : 1) * 1.25, 0); group.add(tag);
    return { group, mixer, acts, state: "idle", tag };
  }

  function dispose(p) {
    if (p.model) { scene.remove(p.model.group); p.model.mixer.stopAllAction(); p.model.tag.material.map.dispose(); p.model.tag.material.dispose(); p.model = null; }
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
  }
  function onLeft(id) { const p = peers.get(id); if (p) { dispose(p); peers.delete(id); } }
  function clear() { for (const p of peers.values()) dispose(p); peers.clear(); }

  const shortest = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2; return d; };
  function update(dt, here) { // here: where the local player is ("" outside, or the cave they are in)
    const now = performance.now() / 1000, tt = now - DELAY;
    for (const p of peers.values()) {
      const S = p.snaps; if (!S.length) continue;
      if (!p.model) { p.model = buildModel(p.ch); if (!p.model) continue; scene.add(p.model.group); p.model.group.visible = false; }
      const M = p.model, show = p.c === here && now - p.lastAt < STALE;
      if (M.group.visible !== show) M.group.visible = show;
      if (!show) continue;
      let a = S[0], b = S[0];
      if (tt >= S[S.length - 1].t) a = b = S[S.length - 1]; // no newer news yet: stay on the latest position
      else if (tt > S[0].t) for (let i = 0; i < S.length - 1; i++) if (S[i].t <= tt && tt <= S[i + 1].t) { a = S[i]; b = S[i + 1]; break; }
      const k = b.t > a.t ? Math.min(1, Math.max(0, (tt - a.t) / (b.t - a.t))) : 1;
      M.group.position.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
      M.group.rotation.y = a.yaw + shortest(a.yaw, b.yaw) * k;
      // animation: idle / walk / run, cross-faded like the local player's; without a run clip a run is a faster walk
      const sprintFx = p.a === 2 && !M.acts.run, want = sprintFx ? "walk" : p.a === 2 ? "run" : p.a === 1 ? "walk" : "idle";
      if (want !== M.state) { const from = M.acts[M.state], to = M.acts[want]; if (from && to) { to.enabled = true; from.crossFadeTo(to, 0.2, false); } M.state = want; }
      if (M.acts.walk) M.acts.walk.setEffectiveTimeScale(sprintFx ? 1.7 : THREE.MathUtils.clamp(p.sp / 3.6, 0.55, 1.4));
      if (M.acts.run) M.acts.run.setEffectiveTimeScale(THREE.MathUtils.clamp(p.sp / 7, 0.7, 1.25));
      M.mixer.update(dt);
    }
  }
  function partner() { // where the other player is right now (the newest news, not the smoothed avatar): the minimap, the compass and the big map point at it. c = the cave they are in ("" outside)
    const now = performance.now() / 1000;
    for (const p of peers.values()) { const l = p.snaps[p.snaps.length - 1]; if (l && now - p.lastAt < STALE * 3) return { id: p.id, x: l.x, y: l.y, z: l.z, c: p.c, ch: p.ch }; }
    return null;
  }
  const debug = () => [...peers.values()].map((p) => { const m = p.model, l = p.snaps[p.snaps.length - 1] || {}; return { id: p.id, ch: p.ch, c: p.c, built: !!m, visible: !!(m && m.group.visible), state: m && m.state, size: m && (() => { const b = new THREE.Box3().setFromObject(m.group), v = new THREE.Vector3(); b.getSize(v); let meshes = 0, vis = 0; m.group.traverse((o) => { if (o.isMesh) { meshes++; if (o.visible) vis++; } }); return { h: +v.y.toFixed(3), w: +v.x.toFixed(3), meshes, vis, scale: +m.group.children[0].scale.x.toFixed(4) }; })(), shown: m && [+m.group.position.x.toFixed(2), +m.group.position.y.toFixed(2), +m.group.position.z.toFixed(2)], latest: [l.x, l.y, l.z], snaps: p.snaps.length }; });
  return { onPeer, onLeft, update, clear, partner, count: () => peers.size, debug };
}
