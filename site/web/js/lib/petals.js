// Small hard-edged petals, no smoothing. Shared by the art panels, the hero and the story section, so the speck that
// leaves the ring is the same speck that lands further down.
const SHAPES = [
  [[1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [3, 1], [1, 2], [2, 2]],
  [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2]],
  [[0, 1], [1, 0], [1, 1], [2, 0]],
  [[0, 0], [1, 1]],
  // a near petal, long and slanted (a symmetric notched shape reads as a pixel heart at this size)
  [[3, 0], [4, 0], [1, 1], [2, 1], [3, 1], [4, 1], [0, 2], [1, 2], [2, 2], [3, 2], [0, 3], [1, 3]],
];
export const TINTS = ["#ff5a1f", "#ff5a1f", "#f6c48e", "#b8280a", "#fff1e2"];
export const rnd = (a, b) => a + Math.random() * (b - a);

export function petal(w, h, fresh) {
  return {
    x: fresh ? rnd(-w * 0.1, w) : rnd(-12, w * 0.7), y: fresh ? rnd(0, h) : rnd(-14, h * 0.5),
    vx: rnd(5, 17), vy: rnd(5, 15), p: rnd(0, 6.28), f: rnd(1.2, 3), c: TINTS[(Math.random() * TINTS.length) | 0], big: Math.random() < 0.45,
  };
}

export function drawPetal(g, q, t) {
  const turn = Math.sin(t * q.f + q.p);
  const shape = SHAPES[q.near ? (turn > 0.1 ? 4 : turn > -0.5 ? 0 : 1) : q.big ? (turn > 0.3 ? 0 : turn > -0.4 ? 1 : 2) : (turn > 0 ? 2 : 3)];
  const x = Math.round(q.x + turn * 3), y = Math.round(q.y);
  g.fillStyle = q.c;
  for (const [dx, dy] of shape) g.fillRect(x + dx, y + dy, 1, 1);
}

/** canvas whose pixels are exact blocks of device pixels, about 2 css px each */
export function fit(canvas, w, h) {
  const dpr = window.devicePixelRatio || 1, cell = Math.max(2, Math.round(2 * Math.min(dpr, 1.5)));
  const cw = Math.ceil((w * dpr) / cell), ch = Math.ceil((h * dpr) / cell);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  canvas.style.width = (cw * cell) / dpr + "px";
  canvas.style.height = (ch * cell) / dpr + "px";
  return [cw, ch];
}
