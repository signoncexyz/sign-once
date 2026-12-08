// Animated QR: one framed chunk at a time, about 3 frames a second, with pause, step and speed. The code is dark
// on warm pearl so a phone camera reads it from across a desk.
import * as S from "./sdk.js";
import { h, icon } from "./dom.js";

const DARK = "#0F0A08";
const LIGHT = "#FFF1E2";

export function qrPlayer({ frames, fps = 3, caption }) {
  let i = 0, playing = true, rate = fps, timer = 0;
  const svgs = frames.map((f) => S.qrSvg(f, { dark: DARK, light: LIGHT }));
  const stage = h("div", { class: "qr-stage", role: "img", "aria-label": "Animated QR code with the signed bundle" });
  const counter = h("span", { class: "qr-counter mono" });
  const dots = h("div", { class: "qr-dots", "aria-hidden": "true" }, frames.map(() => h("i", {})));
  const playBtn = h("button", { class: "icon-btn", type: "button", "aria-label": "Pause", onClick: () => toggle() }, icon("pause", 16));
  const prev = h("button", { class: "icon-btn flip", type: "button", "aria-label": "Previous frame", onClick: () => { pause(); go(i - 1); } }, icon("step", 16));
  const next = h("button", { class: "icon-btn", type: "button", "aria-label": "Next frame", onClick: () => { pause(); go(i + 1); } }, icon("step", 16));
  const speed = h("input", { class: "range", type: "range", min: "1", max: "8", step: "1", value: String(rate), "aria-label": "Frames per second" });
  const speedLabel = h("span", { class: "mono qr-fps" }, `${rate} fps`);
  speed.addEventListener("input", () => { rate = Number(speed.value); speedLabel.textContent = `${rate} fps`; restart(); });

  function go(n) {
    i = (n + frames.length) % frames.length;
    stage.innerHTML = svgs[i];
    counter.textContent = `${i + 1} / ${frames.length}`;
    [...dots.children].forEach((d, k) => d.classList.toggle("on", k === i));
  }
  function restart() { clearInterval(timer); if (playing) timer = setInterval(() => go(i + 1), 1000 / rate); }
  function pause() { playing = false; clearInterval(timer); playBtn.replaceChildren(icon("play", 16)); playBtn.setAttribute("aria-label", "Play"); }
  function toggle() { if (playing) return pause(); playing = true; playBtn.replaceChildren(icon("pause", 16)); playBtn.setAttribute("aria-label", "Pause"); restart(); }

  const root = h("div", { class: "qr-player" }, stage, h("div", { class: "qr-bar" }, prev, playBtn, next, counter, h("span", { class: "grow" }), speedLabel, speed), dots, caption ? h("p", { class: "qr-caption" }, caption) : null);
  root.addEventListener("keydown", (e) => {
    if (e.key === " " && e.target === root) { e.preventDefault(); toggle(); }
    if (e.key === "ArrowRight") { pause(); go(i + 1); }
    if (e.key === "ArrowLeft") { pause(); go(i - 1); }
  });
  root.tabIndex = 0;
  root.setAttribute("aria-label", "QR player. Space pauses, arrows step.");
  go(0);
  restart();
  const stop = () => clearInterval(timer);
  const mo = new MutationObserver(() => { if (!root.isConnected) { stop(); mo.disconnect(); } });
  queueMicrotask(() => mo.observe(document.body, { childList: true, subtree: true }));
  root.stop = stop;
  root.state = () => ({ index: i, playing, total: frames.length });
  return root;
}

/** One static QR (account address, a single frame). */
export function qrStatic(text, { label }) {
  const el = h("div", { class: "qr-stage static", role: "img", "aria-label": label });
  el.innerHTML = S.qrSvg(text, { dark: DARK, light: LIGHT });
  return el;
}
