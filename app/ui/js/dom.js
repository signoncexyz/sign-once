// Tiny DOM toolkit: hyperscript, icons, toasts, modal, clipboard. Style is only ever set through the CSSOM
// (el.style.setProperty), never through style="" attributes, because the CSP does not allow inline style attributes.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "style") for (const [p, val] of Object.entries(v)) el.style.setProperty(p, String(val));
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "data") for (const [d, val] of Object.entries(v)) el.dataset[d] = String(val);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const clear = (el) => { el.replaceChildren(); return el; };

const ICONS = {
  accounts: '<rect x="2.5" y="4" width="15" height="12" rx="1.5"/><path d="M2.5 8h15M6 12.5h3"/>',
  sign: '<path d="M3 15.5l1-3.5L13.5 2.5l3 3L7 15l-4 .5zM11.5 4.5l3 3"/>',
  agents: '<circle cx="10" cy="7" r="3"/><path d="M4 16c.8-3 3-4.5 6-4.5s5.2 1.5 6 4.5M14.5 3.5l1.5-1.5M5.5 3.5L4 2"/>',
  guardians: '<path d="M10 2.5l6 2.2v4.6c0 3.6-2.4 6.2-6 8-3.6-1.8-6-4.4-6-8V4.7l6-2.2z"/><path d="M7.5 9.8l1.8 1.8 3.4-3.6"/>',
  settings: '<path d="M3 6h8M15 6h2M3 14h2M9 14h8"/><circle cx="13" cy="6" r="2"/><circle cx="7" cy="14" r="2"/>',
  help: '<circle cx="10" cy="10" r="7.5"/><path d="M7.8 8a2.3 2.3 0 114 1.5c-.8.8-1.8 1.2-1.8 2.5M10 14.3v.2"/>',
  lock: '<rect x="4" y="9" width="12" height="8" rx="1.5"/><path d="M6.5 9V6.5a3.5 3.5 0 017 0V9"/>',
  unlock: '<rect x="4" y="9" width="12" height="8" rx="1.5"/><path d="M6.5 9V6.5a3.5 3.5 0 016.8-1.2"/>',
  copy: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M13 7V4.5A1.5 1.5 0 0011.5 3h-7A1.5 1.5 0 003 4.5v7A1.5 1.5 0 004.5 13H7"/>',
  qr: '<path d="M3 3h5v5H3zM12 3h5v5h-5zM3 12h5v5H3zM12 12h2v2h-2zM16 12h1v1M12 16h1v1h4v-3"/>',
  check: '<path d="M4 10.5l4 4 8-9"/>',
  x: '<path d="M5 5l10 10M15 5L5 15"/>',
  plus: '<path d="M10 4v12M4 10h12"/>',
  arrow: '<path d="M4 10h12M11 5l5 5-5 5"/>',
  back: '<path d="M16 10H4M9 5l-5 5 5 5"/>',
  camera: '<path d="M2.5 6.5h3l1.2-2h6.6l1.2 2h3v9h-15z"/><circle cx="10" cy="10.8" r="3"/>',
  file: '<path d="M5 2.5h7l3.5 3.5v11.5h-10.5z"/><path d="M12 2.5V6h3.5"/>',
  paste: '<rect x="4" y="4" width="12" height="13" rx="1.5"/><path d="M7.5 4V3h5v1M7 9h6M7 12.5h4"/>',
  play: '<path d="M6 4l10 6-10 6z"/>',
  pause: '<path d="M6.5 4v12M13.5 4v12"/>',
  step: '<path d="M5 4l8 6-8 6zM15 4v12"/>',
  eye: '<path d="M1.5 10S5 4.5 10 4.5 18.5 10 18.5 10 15 15.5 10 15.5 1.5 10 1.5 10z"/><circle cx="10" cy="10" r="2.5"/>',
  warn: '<path d="M10 3l8 14H2z"/><path d="M10 8v4M10 14.2v.2"/>',
  wifi: '<path d="M2.5 8a10 10 0 0115 0M5 11a6.5 6.5 0 0110 0M7.6 14a3 3 0 014.8 0M10 16.6v.1"/><path d="M3 3l14 14"/>',
  key: '<circle cx="6.5" cy="13.5" r="3.5"/><path d="M9 11l7-7M13.5 6.5l2 2M11.5 8.5l1.5 1.5"/>',
  refresh: '<path d="M16 8A6.5 6.5 0 004.5 6M4 12a6.5 6.5 0 0011.5 2M4 3v3.5h3.5M16 17v-3.5h-3.5"/>',
  trash: '<path d="M4 6h12M8 6V4h4v2M5.5 6l.8 10.5h7.4L14.5 6"/>',
  download: '<path d="M10 3v10M5.5 9L10 13.5 14.5 9M3.5 16.5h13"/>',
};

export function icon(name, size = 18, cls = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  if (cls) svg.setAttribute("class", cls);
  svg.innerHTML = ICONS[name] ?? "";
  return svg;
}

export function toast(message, kind = "info", ms = 3200) {
  const root = document.getElementById("toasts");
  const t = h("div", { class: `toast toast-${kind}` }, message);
  root.append(t);
  requestAnimationFrame(() => t.classList.add("in"));
  setTimeout(() => { t.classList.remove("in"); setTimeout(() => t.remove(), 220); }, ms);
}

export async function copyText(text, label = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h("textarea", { class: "sr-only", "aria-hidden": "true" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  toast(label, "ok", 1600);
}

/** Modal with focus trap and Escape. Returns {close}. `body` is a node; the dialog is labelled by `title`. */
export function modal({ title, body, onClose, wide = false }) {
  const root = document.getElementById("modal-root");
  const prev = document.activeElement;
  const closeBtn = h("button", { class: "icon-btn", "aria-label": "Close", type: "button", onClick: () => close() }, icon("x", 16));
  const dlg = h("div", { class: `modal${wide ? " wide" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": title }, h("header", { class: "modal-head" }, h("h2", { class: "modal-title" }, title), closeBtn), h("div", { class: "modal-body" }, body));
  const scrim = h("div", { class: "scrim" }, dlg);
  scrim.addEventListener("mousedown", (e) => { if (e.target === scrim) close(); });
  const onKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key !== "Tab") return;
    const f = [...dlg.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])')].filter((n) => n.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener("keydown", onKey, true);
  root.append(scrim);
  requestAnimationFrame(() => { scrim.classList.add("in"); (dlg.querySelector("[data-autofocus]") ?? closeBtn).focus(); });
  function close() {
    document.removeEventListener("keydown", onKey, true);
    scrim.classList.remove("in");
    setTimeout(() => scrim.remove(), 180);
    prev?.focus?.();
    onClose?.();
  }
  return { close };
}

const pad = (n) => String(n).padStart(2, "0");
export const fmtUtc = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`; };
export function fmtAgo(ms, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const prefersReducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
