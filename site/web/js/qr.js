// Animated QR frames, the way a signature leaves a computer with no network.
// Draws demo bytes unless real frames are passed (the /app signer passes the SDK's own frames).
import qrcode from "qrcode-generator";

export function drawQr(canvas, text, { dark = "#0f0a08", light = "#f4ece3" } = {}) {
  const q = qrcode(0, "L");
  q.addData(text, "Byte");
  q.make();
  const n = q.getModuleCount(), quiet = 2;
  const scale = Math.max(1, Math.floor(canvas.width / (n + quiet * 2)));
  const off = Math.floor((canvas.width - n * scale) / 2);
  const g = canvas.getContext("2d");
  g.fillStyle = light; g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = dark;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect(off + c * scale, off + r * scale, scale, scale);
}

function demoFrames(bytes, chunk) {
  const data = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i++) { const h = Math.sin((i + 1) * 78.233) * 43758.5453; data[i] = Math.floor((h - Math.floor(h)) * 256); }
  const total = Math.ceil(bytes / chunk);
  return Array.from({ length: total }, (_, i) => `once-demo:${i + 1}/${total}:` + btoa(String.fromCharCode(...data.subarray(i * chunk, (i + 1) * chunk))));
}

/** returns stop(). Only animates while the canvas is on screen; one still frame with reduced motion. */
export function animateQr(canvas, label, { bytes = 2464, chunk = 154, frames, fps = 5 } = {}) {
  const list = frames || demoFrames(bytes, chunk);
  let i = 0, timer = 0, visible = true;
  const show = () => {
    drawQr(canvas, list[i]);
    if (label) label.textContent = `frame ${i + 1} / ${list.length}, ${(bytes / 1024).toFixed(1)} KB`;
  };
  show();
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tick = () => { if (!visible || document.hidden) return; i = (i + 1) % list.length; show(); };
  if (!still && list.length > 1) timer = setInterval(tick, 1000 / fps);
  const io = new IntersectionObserver((e) => { visible = e[0].isIntersecting; });
  io.observe(canvas);
  return () => { clearInterval(timer); io.disconnect(); };
}
