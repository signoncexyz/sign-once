// Shared building blocks. Every screen is made from these, so spacing, radius and states stay one system.
import { h, icon, copyText } from "./dom.js";

export const em = (t) => h("em", {}, t);

export function pageHeader({ title, sub, actions }) {
  return h("header", { class: "page-head" },
    h("div", { class: "page-head-text" }, h("h1", { class: "display" }, ...title), sub ? h("p", { class: "lede" }, sub) : null),
    actions ? h("div", { class: "page-head-actions" }, actions) : null);
}

export function btn({ label, ic, variant = "ghost", size = "md", onClick, type = "button", disabled = false, ariaLabel, id, title }) {
  return h("button", { class: `btn btn-${variant} btn-${size}`, type, disabled, "aria-label": ariaLabel, id, title, onClick },
    ic ? icon(ic, size === "lg" ? 18 : 16) : null, label ? h("span", {}, label) : null);
}

export const iconBtn = (ic, label, onClick, extra = {}) =>
  h("button", { class: "icon-btn", type: "button", "aria-label": label, title: label, onClick, ...extra }, icon(ic, 16));

let uid = 0;
export const nextId = (p = "f") => `${p}-${++uid}`;

/** Labelled field. `control` is an input/select/textarea element; hint and error are linked with aria-describedby. */
export function field({ label, hint, control, error, grow = false }) {
  const id = control.id || (control.id = nextId());
  const hintId = hint ? `${id}-hint` : null;
  const errId = `${id}-err`;
  const err = h("p", { class: "field-error", id: errId, role: "alert" }, error ?? "");
  err.hidden = !error;
  const described = [hintId, errId].filter(Boolean).join(" ");
  control.setAttribute("aria-describedby", described);
  const el = h("div", { class: `field${grow ? " grow" : ""}` },
    h("label", { class: "field-label", for: id }, label),
    control,
    hint ? h("p", { class: "field-hint", id: hintId }, hint) : null,
    err);
  el.setError = (msg) => { err.textContent = msg ?? ""; err.hidden = !msg; control.toggleAttribute("aria-invalid", Boolean(msg)); };
  return el;
}

export function input({ value = "", placeholder = "", mono = false, type = "text", onInput, autocomplete = "off", inputmode, maxlength, name, spellcheck = false } = {}) {
  const el = h("input", { class: `input${mono ? " mono" : ""}`, type, placeholder, autocomplete, inputmode, maxlength, name, spellcheck: String(spellcheck), autocapitalize: "off", autocorrect: "off" });
  el.value = value;
  if (onInput) el.addEventListener("input", () => onInput(el.value));
  return el;
}

export function select({ options, value, onChange }) {
  const el = h("select", { class: "input select" }, options.map((o) => h("option", { value: o.value }, o.label)));
  el.value = value ?? options[0].value;
  if (onChange) el.addEventListener("change", () => onChange(el.value));
  return el;
}

export function textarea({ value = "", placeholder = "", rows = 6, mono = true, onInput } = {}) {
  const el = h("textarea", { class: `input textarea${mono ? " mono" : ""}`, rows, placeholder, spellcheck: "false", autocomplete: "off" });
  el.value = value;
  if (onInput) el.addEventListener("input", () => onInput(el.value));
  return el;
}

/** Address in mono with a copy control. `full` shows the whole address. */
export function addrChip(address, { full = false, label = "Copy address" } = {}) {
  const text = full ? address : `${address.slice(0, 8)}...${address.slice(-6)}`;
  return h("span", { class: "addr" },
    h("span", { class: "mono mono-val", title: address }, text),
    h("button", { class: "icon-btn tiny", type: "button", "aria-label": label, title: label, onClick: () => copyText(address, "Address copied") }, icon("copy", 14)));
}

export function emptyState({ art, title, text, action }) {
  return h("div", { class: "empty" }, art ?? null, h("h3", { class: "empty-title" }, title), h("p", { class: "empty-text" }, text), action ?? null);
}

/** Tablist with arrow-key navigation. items: [{id, label, ic}] */
export function segmented({ items, value, onChange, label }) {
  const wrap = h("div", { class: "seg", role: "tablist", "aria-label": label });
  const btns = items.map((it) => {
    const b = h("button", { class: "seg-btn", type: "button", role: "tab", "aria-selected": String(it.id === value), tabindex: it.id === value ? "0" : "-1", data: { id: it.id }, onClick: () => select(it.id) }, it.ic ? icon(it.ic, 16) : null, h("span", {}, it.label));
    return b;
  });
  btns.forEach((b) => wrap.append(b));
  function select(id) {
    btns.forEach((b) => { const on = b.dataset.id === id; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; });
    onChange(id);
  }
  wrap.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const i = btns.findIndex((b) => b.getAttribute("aria-selected") === "true");
    const n = e.key === "Home" ? 0 : e.key === "End" ? btns.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + btns.length) % btns.length;
    btns[n].focus();
    select(btns[n].dataset.id);
  });
  return wrap;
}

/** The one place the stepper in the sign flow and the create flow is drawn. */
export function stepper(steps, current) {
  return h("ol", { class: "stepper", "aria-label": "Progress" },
    steps.map((s, i) => h("li", { class: `step${i < current ? " done" : ""}${i === current ? " now" : ""}`, "aria-current": i === current ? "step" : null },
      h("span", { class: "step-n" }, i < current ? icon("check", 12) : String(i + 1)), h("span", { class: "step-l" }, s))));
}

export function notice(kind, ...children) {
  const ic = kind === "danger" ? "warn" : kind === "ok" ? "check" : kind === "warn" ? "warn" : "key";
  return h("div", { class: `notice notice-${kind}`, role: kind === "danger" ? "alert" : "note" }, icon(ic, 18), h("div", { class: "notice-body" }, ...children));
}

export function kv(rows) {
  return h("dl", { class: "kv" }, rows.flatMap(([k, v, cls]) => [h("dt", {}, k), h("dd", { class: cls ?? "" }, v)]));
}

/** Password forms want a username field next to the password (browsers and a11y checks expect one). Invisible, not focusable. */
export const hiddenUsername = () => h("input", { type: "text", name: "username", autocomplete: "username", value: "Sign Once vault", class: "sr-only", tabindex: "-1", "aria-hidden": "true", readonly: true });
