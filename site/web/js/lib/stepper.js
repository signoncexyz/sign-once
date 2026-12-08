// "Open it the first time": tabs per system, steps that advance on their own while on screen, pausable, clickable.
// Phones and reduced motion keep the plain list with every picture in place. Hashes and names come from data.js.
import { loadData, size, FLAGS } from "../data.js";
import { visitorOs } from "./downloads.js";

const STEP_MS = 5200;

export function bindStepper(root) {
  if (!root) return;
  const $ = (s, r = root) => r.querySelector(s), $$ = (s, r = root) => [...r.querySelectorAll(s)];
  const tabs = $$('[role="tab"]');
  const pauseBtn = $("[data-op-pause]");
  const wide = matchMedia("(min-width: 901px)"), calm = matchMedia("(prefers-reduced-motion: reduce)");
  let panel = $(".op-panel:not([hidden])"), at = 0, left = STEP_MS, last = 0, timer = 0;
  let seen = false, hover = false, stopped = false;

  const steps = () => $$(".op-steps > li", panel);
  const live = () => wide.matches && !calm.matches;
  const show = (i) => {
    const list = steps();
    if (!list.length) return;
    at = (i + list.length) % list.length;
    left = STEP_MS;
    list.forEach((li, k) => {
      li.classList.toggle("on", k === at);
      li.classList.toggle("done", k < at);
      li.querySelector(".op-t").setAttribute("aria-current", k === at ? "step" : "false");
      li.querySelector("i").style.transform = `scaleX(${k < at ? 1 : 0})`;
    });
  };
  const tick = () => {
    const now = performance.now(), dt = now - last;
    last = now;
    if (!seen || hover || stopped || document.hidden || !live() || !steps().length || root.contains(document.activeElement) && document.activeElement.matches("input")) return;
    left -= Math.min(dt, 200);
    steps()[at].querySelector("i").style.transform = `scaleX(${Math.min(1, 1 - left / STEP_MS)})`;
    if (left <= 0) show(at + 1);
  };
  const run = () => {
    clearInterval(timer);
    root.classList.toggle("live", live());
    pauseBtn.hidden = !live() || !steps().length;
    if (live()) { last = performance.now(); timer = setInterval(tick, 100); }
  };

  const select = (tab, focus) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", on);
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    panel = document.getElementById(tab.getAttribute("aria-controls"));
    show(0);
    pauseBtn.hidden = !live() || !steps().length;
    if (focus) tab.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(t));
    t.addEventListener("keydown", (e) => {
      const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (j === undefined) return;
      e.preventDefault();
      select(tabs[(j + tabs.length) % tabs.length], true);
    });
  });
  for (const p of $$(".op-panel")) $$(".op-t", p).forEach((b, i) => b.addEventListener("click", () => { show(i); }));
  pauseBtn.addEventListener("click", () => {
    stopped = !stopped;
    pauseBtn.setAttribute("aria-pressed", stopped);
    pauseBtn.textContent = stopped ? "Play steps" : "Pause steps";
  });
  root.addEventListener("pointerenter", () => { hover = true; });
  root.addEventListener("pointerleave", () => { hover = false; });
  new IntersectionObserver((e) => { seen = e[0].isIntersecting; }, { threshold: 0.35 }).observe(root);
  wide.addEventListener("change", run);
  calm.addEventListener("change", run);
  run();
  const os = visitorOs();
  if (os === "mac" || os === "linux") select($(`#op-t-${os}`));
  else show(0);
  fill($, $$);
}

async function fill($, $$) {
  const d = await loadData();
  const win = d.downloads.files.filter((f) => f.os === "win");
  const msi = win.find((f) => f.kind === "msi"), portable = win.find((f) => /portable/i.test(f.file));
  for (const [key, f] of [["msi", msi], ["portable", portable]]) {
    const a = $(`[data-op-file="${key}"]`);
    if (!f) { a.remove(); continue; }
    a.href = "/dl/" + encodeURIComponent(f.file);
    a.querySelector("[data-op-name]").textContent = f.file;
    a.querySelector("[data-op-meta]").textContent = `${size(f.bytes)}, version ${f.version}`;
  }
  if (FLAGS.repoPublic) $("[data-repo-note]").textContent = "";

  const out = $("[data-op-match]"), input = $("#op-paste"), copy = $("[data-op-copy]");
  if (!msi?.sha256) {
    for (const e of $$("[data-op-hash], [data-op-hash-up]")) e.textContent = "not published yet";
    copy.hidden = true; input.disabled = true;
    return;
  }
  for (const e of $$("[data-op-hash]")) e.textContent = msi.sha256;
  for (const e of $$("[data-op-hash-up]")) e.textContent = msi.sha256.toUpperCase();
  copy.dataset.copy = msi.sha256;
  const idle = out.textContent;
  input.addEventListener("input", () => {
    const hex = input.value.toLowerCase().match(/[0-9a-f]{64}/)?.[0];
    const hit = hex && win.find((f) => f.sha256 === hex);
    out.className = "m-out" + (hit ? " yes" : hex ? " no" : "");
    out.textContent = hit ? `Match: all 64 characters equal the hash of ${hit.file}.`
      : hex ? "No match. Do not run that file."
      : input.value.trim() ? "Not 64 hex characters yet." : idle;
  });
}
