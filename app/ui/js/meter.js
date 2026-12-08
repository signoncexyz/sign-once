// Key-usage meter: 1,024 cells in a 32x32 grid, leaf 0 top-left. Used keys are dim, the next key glows ember,
// keys still to come are faint outlines, and leaf 1023 (kept for rotate) is marked with an amber corner.
import { h, prefersReducedMotion } from "./dom.js";

const N = 32;

export function keyMeter({ nextLeaf, size = 288, label }) {
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  const canvas = h("canvas", { class: "meter", role: "img", "aria-label": label, width: Math.round(size * dpr), height: Math.round(size * dpr) });
  canvas.style.setProperty("width", `${size}px`);
  canvas.style.setProperty("height", `${size}px`);
  const tip = h("div", { class: "meter-tip", "aria-hidden": "true", hidden: true });
  const gap = Math.max(1.5, size / 150);
  const cell = (size - gap * (N - 1)) / N;
  const ruler = h("div", { class: "meter-ruler", "aria-hidden": "true" }, [[0, "0"], [8, "256"], [16, "512"], [24, "768"], [31, "1,023"]].map(([row, text]) => h("span", { style: { top: `${row * (cell + gap) + cell / 2 - 8}px` } }, text)));
  const wrap = h("div", { class: "meter-wrap" }, ruler, canvas, tip);
  const ctx = canvas.getContext("2d");
  let pulse = 1;

  const pos = (i) => ({ x: (i % N) * (cell + gap), y: Math.floor(i / N) * (cell + gap) });

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    for (let i = 0; i < N * N; i++) {
      const { x, y } = pos(i);
      if (i < nextLeaf) {
        ctx.fillStyle = "rgba(255, 240, 226, 0.16)";
        ctx.fillRect(x, y, cell, cell);
      } else if (i === nextLeaf) {
        continue;
      } else {
        ctx.fillStyle = "rgba(255, 240, 226, 0.045)";
        ctx.fillRect(x, y, cell, cell);
        ctx.strokeStyle = "rgba(255, 240, 226, 0.12)";
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
      }
    }
    // leaf 1023: reserved for rotate
    if (nextLeaf <= 1023) {
      const { x, y } = pos(1023);
      ctx.strokeStyle = "#F6C48E";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.75, y + 0.75, cell - 1.5, cell - 1.5);
    }
    if (nextLeaf >= 0 && nextLeaf < N * N) {
      const { x, y } = pos(nextLeaf);
      ctx.save();
      ctx.shadowColor = `rgba(255, 90, 31, ${0.85 * pulse})`;
      ctx.shadowBlur = 14;
      ctx.fillStyle = "#FF5A1F";
      ctx.fillRect(x, y, cell, cell);
      ctx.restore();
      ctx.fillStyle = "#FF5A1F";
      ctx.fillRect(x, y, cell, cell);
    }
  }
  draw();

  // A slow, small pulse on the lit cell only. Stops when the canvas leaves the page or motion is reduced.
  if (!prefersReducedMotion()) {
    let t0 = performance.now();
    const loop = (t) => {
      if (!canvas.isConnected) { if (t - t0 > 2000) return; requestAnimationFrame(loop); return; }
      t0 = t;
      pulse = 0.65 + 0.35 * Math.sin(t / 700);
      draw();
      setTimeout(() => requestAnimationFrame(loop), 50);
    };
    requestAnimationFrame(loop);
  }

  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    const col = Math.floor(((e.clientX - r.left) / r.width) * N);
    const row = Math.floor(((e.clientY - r.top) / r.height) * N);
    if (col < 0 || row < 0 || col >= N || row >= N) return (tip.hidden = true);
    const i = row * N + col;
    tip.textContent = `Key ${i}  ${i < nextLeaf ? "used" : i === nextLeaf ? "next" : i === 1023 ? "kept for rotate" : "unused"}`;
    tip.hidden = false;
    tip.style.setProperty("left", `${Math.min(e.clientX - r.left + 12, size - 120) + 38}px`);
    tip.style.setProperty("top", `${e.clientY - r.top - 30}px`);
  });
  canvas.addEventListener("pointerleave", () => { tip.hidden = true; });
  return wrap;
}
