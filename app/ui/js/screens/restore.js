// Restore: 24 words with BIP-39 autocomplete and a checksum check -> password -> key tree build.
import * as S from "../sdk.js";
import { h, clear } from "../dom.js";
import { btn, em, field, hiddenUsername, input, notice, stepper } from "../kit.js";
import { passwordStrength, MIN_PASSWORD } from "../vault.js";
import * as state from "../state.js";
import { gateShell } from "./gate.js";
import { buildStep } from "./build-step.js";

const STEPS = ["Words", "Password", "Keys"];
const LIST = S.WORDLIST;

export function restoreScreen(root, ctx) {
  let seed = null;
  let password = "";
  let usedBefore = 0;
  const slot = h("div", {});
  root.append(gateShell({ compact: true, children: [slot] }));
  ctx.holdFlow(true);
  const show = (n) => { clear(slot); slot.append(stepper(STEPS, n), [stepWords, stepPassword, stepBuild][n]()); };

  function stepWords() {
    const cells = Array.from({ length: 24 }, (_, i) => {
      const el = h("input", { class: "input mono word-in", type: "text", autocomplete: "off", spellcheck: "false", autocapitalize: "off", "aria-label": `Word ${i + 1}`, role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", id: `rw-${i}` });
      return el;
    });
    const sugg = h("ul", { class: "sugg", role: "listbox", hidden: true, "aria-label": "Word suggestions" });
    const status = h("p", { class: "restore-status", role: "status" }, "Type or paste your 24 words.");
    const next = btn({ label: "Continue", variant: "primary", size: "lg", id: "restore-next", disabled: true, onClick: () => show(1) });
    let activeIdx = -1, matches = [], owner = null;

    const wordOf = (el) => el.value.trim().toLowerCase();
    function validate() {
      const filled = cells.filter((c) => wordOf(c));
      cells.forEach((c) => { const w = wordOf(c); c.toggleAttribute("aria-invalid", Boolean(w) && !LIST.includes(w) && document.activeElement !== c); });
      next.disabled = true;
      seed = null;
      if (filled.length < 24) { status.className = "restore-status"; status.textContent = `${filled.length} of 24 words.`; return; }
      try {
        seed = S.wordsToSeed(cells.map(wordOf));
        status.className = "restore-status ok";
        status.textContent = `Checksum matches. Seed fingerprint ${S.fingerprint(seed).slice(2).toUpperCase()}.`;
        next.disabled = false;
      } catch (e) {
        status.className = "restore-status bad";
        status.textContent = e.message.startsWith("checksum") ? "The checksum does not match: a word is wrong or out of order. Check each word against your paper." : e.message[0].toUpperCase() + e.message.slice(1) + ".";
      }
    }
    function closeSugg() { sugg.hidden = true; owner?.setAttribute("aria-expanded", "false"); matches = []; activeIdx = -1; }
    function openSugg(el) {
      const q = wordOf(el);
      matches = q ? LIST.filter((w) => w.startsWith(q)).slice(0, 6) : [];
      if (!matches.length || (matches.length === 1 && matches[0] === q)) return closeSugg();
      owner = el; activeIdx = 0;
      clear(sugg).append(...matches.map((w, i) => h("li", { role: "option", class: i === 0 ? "on" : "", "aria-selected": String(i === 0), onMousedown: (e) => { e.preventDefault(); accept(el, w); } }, h("b", {}, w.slice(0, q.length)), w.slice(q.length))));
      const r = el.getBoundingClientRect(), pr = slot.getBoundingClientRect();
      sugg.style.setProperty("left", `${r.left - pr.left}px`);
      sugg.style.setProperty("top", `${r.bottom - pr.top + 4}px`);
      sugg.style.setProperty("min-width", `${r.width}px`);
      sugg.hidden = false;
      el.setAttribute("aria-expanded", "true");
    }
    function mark(i) { activeIdx = (i + matches.length) % matches.length; [...sugg.children].forEach((li, k) => { li.classList.toggle("on", k === activeIdx); li.setAttribute("aria-selected", String(k === activeIdx)); }); }
    function accept(el, w) {
      el.value = w;
      closeSugg();
      const i = cells.indexOf(el);
      if (i < 23) cells[i + 1].focus();
      validate();
    }
    cells.forEach((el, i) => {
      el.addEventListener("input", () => { openSugg(el); validate(); });
      el.addEventListener("blur", () => { setTimeout(() => { if (document.activeElement !== el) { closeSugg(); validate(); } }, 0); });
      el.addEventListener("paste", (e) => {
        const text = e.clipboardData?.getData("text") ?? "";
        const ws = text.trim().split(/\s+/).filter(Boolean);
        if (ws.length < 2) return;
        e.preventDefault();
        ws.slice(0, 24 - i).forEach((w, k) => { cells[i + k].value = w.toLowerCase().replace(/^\d+[.)]?$/, ""); });
        closeSugg();
        validate();
      });
      el.addEventListener("keydown", (e) => {
        const open = !sugg.hidden && owner === el;
        if (open && e.key === "ArrowDown") { e.preventDefault(); mark(activeIdx + 1); }
        else if (open && e.key === "ArrowUp") { e.preventDefault(); mark(activeIdx - 1); }
        else if (open && (e.key === "Enter" || e.key === "Tab") && !e.shiftKey) { e.preventDefault(); accept(el, matches[activeIdx]); }
        else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); closeSugg(); }
        else if (e.key === " " && wordOf(el)) { e.preventDefault(); if (i < 23) cells[i + 1].focus(); }
        else if (e.key === "Enter" && !next.disabled) { e.preventDefault(); show(1); }
      });
    });
    const grid = h("div", { class: "restore-grid" }, cells.map((c, i) => h("label", { class: "rw", for: `rw-${i}` }, h("span", { class: "n" }, String(i + 1).padStart(2, "0")), c)));
    queueMicrotask(() => cells[0].focus());
    return h("div", { class: "restore-wrap" },
      h("h1", { class: "display" }, "Restore from ", em("24"), " words."),
      h("p", { class: "lede" }, "Type each word, or paste all 24 into the first box. Suggestions come from the standard word list, offline."),
      grid, sugg, status,
      h("div", { class: "gate-actions", style: { margin: "14px 0 0" } }, next, btn({ label: "Back", variant: "quiet", onClick: () => { ctx.holdFlow(false); ctx.go("welcome"); } })));
  }

  function stepPassword() {
    const a = input({ type: "password", autocomplete: "new-password" });
    const b = input({ type: "password", autocomplete: "new-password" });
    const used = input({ type: "text", inputmode: "numeric", value: "0", mono: true });
    const fa = field({ label: "Password", hint: `At least ${MIN_PASSWORD} characters. It encrypts the vault file on this computer.`, control: a });
    const fb = field({ label: "Repeat the password", control: b });
    const fu = field({ label: "Keys already used (if you know)", hint: "A restored seed does not remember which keys were spent. Each request carries the chain's next key, so 0 is safe. A higher number only makes the app more careful.", control: used });
    const meter = h("div", { class: "pw-meter", "aria-hidden": "true" }, [0, 1, 2, 3].map(() => h("i", {})));
    a.addEventListener("input", () => { const s = passwordStrength(a.value); [...meter.children].forEach((c, i) => c.classList.toggle("on", i < s)); });
    const form = h("form", { class: "stack", onSubmit: (e) => {
      e.preventDefault();
      const n = Number(used.value.trim() || "0");
      fa.setError(a.value.length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters.` : "");
      fb.setError(a.value.length >= MIN_PASSWORD && a.value !== b.value ? "The two passwords differ." : "");
      fu.setError(Number.isInteger(n) && n >= 0 && n <= 1023 ? "" : "Enter a whole number from 0 to 1023.");
      if (a.value.length >= MIN_PASSWORD && a.value === b.value && Number.isInteger(n) && n >= 0 && n <= 1023) { password = a.value; usedBefore = n; show(2); }
    } }, hiddenUsername(), fa, meter, fb, fu,
      h("div", { class: "gate-actions", style: { margin: "6px 0 0" } }, btn({ label: "Rebuild my keys", variant: "primary", size: "lg", type: "submit", id: "restore-password-next" })));
    queueMicrotask(() => a.focus());
    return h("div", {}, h("h1", { class: "display" }, "Lock the ", em("vault"), "."), h("p", { class: "lede" }, "Choose a password for the vault on this computer."), h("div", { style: { height: "22px" } }), form);
  }

  function stepBuild() {
    return buildStep({
      title: [h("span", {}, "Rebuilding your "), em("keys"), "."],
      lede: "Deriving the same 1,024 one-time keys from your words. Same words, same keys, same root.",
      run: (onProgress) => state.createFromSeed(seed, password, onProgress, usedBefore),
      doneLabel: "Open my accounts",
      onDone: () => { seed?.fill(0); ctx.holdFlow(false); ctx.go("accounts"); },
    });
  }
  show(0);
  return () => { seed?.fill(0); };
}
