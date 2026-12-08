// Hold-to-confirm. Pointer: press and hold. Keyboard: hold Space or Enter. Letting go early cancels and the fill drains.
import { h, icon, prefersReducedMotion } from "./dom.js";

export function holdButton({ label, holdLabel = "Keep holding", ms = 1100, onConfirm, ic = "sign", disabled = false }) {
  const fill = h("span", { class: "hold-fill", "aria-hidden": "true" });
  const text = h("span", { class: "hold-text" }, label);
  const el = h("button", { class: "hold", type: "button", disabled, "aria-label": `${label}. Press and hold for ${(ms / 1000).toFixed(1)} seconds.` }, fill, icon(ic, 18), text);
  let raf = 0, start = 0, done = false;
  const duration = prefersReducedMotion() ? Math.min(ms, 700) : ms;

  const set = (p) => fill.style.setProperty("transform", `scaleX(${p})`);
  function tick(t) {
    const p = Math.min(1, (t - start) / duration);
    set(p);
    if (p >= 1) return finish();
    raf = requestAnimationFrame(tick);
  }
  function begin() {
    if (done || el.disabled || raf) return;
    el.classList.add("holding");
    text.textContent = holdLabel;
    start = performance.now();
    raf = requestAnimationFrame(tick);
  }
  function cancel() {
    if (done) return;
    cancelAnimationFrame(raf);
    raf = 0;
    el.classList.remove("holding");
    text.textContent = label;
    set(0);
  }
  function finish() {
    done = true;
    cancelAnimationFrame(raf);
    raf = 0;
    el.classList.remove("holding");
    el.classList.add("done");
    text.textContent = "Signing...";
    el.disabled = true;
    onConfirm();
  }
  el.addEventListener("pointerdown", (e) => { if (e.button === 0) { el.setPointerCapture?.(e.pointerId); begin(); } });
  for (const ev of ["pointerup", "pointercancel", "pointerleave", "blur"]) el.addEventListener(ev, cancel);
  el.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); begin(); } });
  el.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") cancel(); });
  el.reset = () => { done = false; el.disabled = false; el.classList.remove("done"); cancel(); };
  return el;
}
