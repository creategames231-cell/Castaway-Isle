// ── A health bar that floats over a creature's head (zombies, the Hollow Warden) ─────────────────────────────────────────────────────
// One camera-facing sprite per creature, drawn on a canvas: a dark rounded panel, a red diamond with a skull, the name, how many hits are left (with the weapon in your hand), a bar of
// red cells with the health as "48 / 100" beside it, and a small red pointer under the panel that touches the creature. It is a 3D sprite, so rocks and hills hide it like anything
// else; redrawn only when the numbers change. Used by client.js (zombies) and warden.js (the Hollow Warden).
import * as THREE from "three";

const W = 640, H = 172, TIP = 8; // canvas size; the pointer's tip is TIP px above the bottom edge
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function skull(g, cx, cy, s) { // a white skull in a box of about s px
  g.fillStyle = "#ffffff"; g.beginPath(); g.arc(cx, cy - s * 0.08, s * 0.46, Math.PI, 0); g.lineTo(cx + s * 0.3, cy + s * 0.22); g.lineTo(cx + s * 0.3, cy + s * 0.46); g.lineTo(cx - s * 0.3, cy + s * 0.46); g.lineTo(cx - s * 0.3, cy + s * 0.22); g.closePath(); g.fill();
  g.fillStyle = "#b8231d"; for (const sx of [-1, 1]) { g.beginPath(); g.arc(cx + sx * s * 0.19, cy - s * 0.04, s * 0.12, 0, Math.PI * 2); g.fill(); }
  g.beginPath(); g.moveTo(cx, cy + s * 0.08); g.lineTo(cx - s * 0.05, cy + s * 0.19); g.lineTo(cx + s * 0.05, cy + s * 0.19); g.closePath(); g.fill();
  g.fillRect(cx - s * 0.12, cy + s * 0.31, s * 0.03, s * 0.15); g.fillRect(cx + s * 0.09, cy + s * 0.31, s * 0.03, s * 0.15);
}
export function createHealthBar({ label, width }) {
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d"), tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, toneMapped: false }); // (toneMapped: false: the grading of the scene must not wash the colours out)
  const sprite = new THREE.Sprite(mat); sprite.center.set(0.5, TIP / H); sprite.renderOrder = 6; sprite.raycast = () => { };
  const bar = { sprite, w: width, h: width * H / W, key: "", dispose() { tex.dispose(); mat.dispose(); } };
  sprite.scale.set(bar.w, bar.h, 1);
  // hp / max: the health (the number shown is hp out of max, as a percentage unless `num` is given), hits: the text on the right of the name ("2 HITS"), or "" when the weapon in hand cannot hurt it
  bar.set = (hp, max, hits, num) => {
    const frac = Math.max(0, Math.min(1, hp / Math.max(1, max))), px = 44, py = 8, pw = W - px - 8, ph = 112;
    g.clearRect(0, 0, W, H);
    g.shadowColor = "rgba(0,0,0,0.55)"; g.shadowBlur = 10; g.shadowOffsetY = 3;
    roundRect(g, px, py, pw, ph, 16); const grad = g.createLinearGradient(0, py, 0, py + ph); grad.addColorStop(0, "rgba(48,60,76,0.95)"); grad.addColorStop(1, "rgba(28,36,48,0.95)"); g.fillStyle = grad; g.fill();
    g.shadowColor = "transparent"; g.shadowBlur = 0; g.shadowOffsetY = 0; g.strokeStyle = "rgba(130,148,170,0.9)"; g.lineWidth = 3; g.stroke();
    // the diamond with the skull
    const dx = 50, dy = py + ph / 2, dr = 46; g.lineJoin = "round"; g.beginPath(); g.moveTo(dx, dy - dr); g.lineTo(dx + dr, dy); g.lineTo(dx, dy + dr); g.lineTo(dx - dr, dy); g.closePath();
    const dg = g.createLinearGradient(0, dy - dr, 0, dy + dr); dg.addColorStop(0, "#f2453d"); dg.addColorStop(1, "#a51d18"); g.fillStyle = dg; g.fill(); g.strokeStyle = "#ffffff"; g.lineWidth = 4; g.stroke();
    skull(g, dx, dy, 44);
    // the name and the hits left
    g.textBaseline = "middle"; g.shadowColor = "rgba(0,0,0,0.85)"; g.shadowBlur = 4; g.fillStyle = "#ffffff"; g.textAlign = "left"; g.font = "700 40px 'Segoe UI', 'Arial Narrow', sans-serif"; g.fillText(label, 112, py + 32);
    if (hits) { g.textAlign = "right"; g.fillStyle = "#ffd9a0"; g.font = "600 30px 'Segoe UI', 'Arial Narrow', sans-serif"; g.fillText(hits, W - 30, py + 32); }
    g.shadowBlur = 0;
    // the bar: one rounded cell per health point (at most 10), the last one part-filled
    const cells = max <= 10 ? Math.max(1, Math.round(max)) : 10, bx = 112, by = py + 62, bw = 318, bh = 32, gap = 5, cw = (bw - gap * (cells - 1)) / cells, filled = frac * cells;
    roundRect(g, bx - 5, by - 5, bw + 10, bh + 10, 12); g.fillStyle = "rgba(12,16,22,0.9)"; g.fill();
    for (let i = 0; i < cells; i++) {
      const x = bx + i * (cw + gap), f = Math.max(0, Math.min(1, filled - i));
      roundRect(g, x, by, cw, bh, 7); g.fillStyle = "#2a323d"; g.fill();
      if (f > 0) { g.save(); roundRect(g, x, by, cw, bh, 7); g.clip(); const cg = g.createLinearGradient(0, by, 0, by + bh); cg.addColorStop(0, "#ff5a4a"); cg.addColorStop(1, "#c71f19"); g.fillStyle = cg; g.fillRect(x, by, cw * f, bh); g.restore(); }
    }
    g.textAlign = "right"; g.fillStyle = "#e8eef6"; g.font = "600 30px 'Segoe UI', 'Arial Narrow', sans-serif"; g.fillText(num || Math.round(frac * 100) + " / 100", W - 30, by + bh / 2);
    // the pointer under the panel
    g.fillStyle = "#ff5a50"; g.beginPath(); g.moveTo(W / 2 - 18, py + ph + 10); g.lineTo(W / 2 + 18, py + ph + 10); g.lineTo(W / 2, H - TIP); g.closePath(); g.fill();
    tex.needsUpdate = true;
  };
  bar.set(1, 1, "");
  return bar;
}
