// Create: 24 words (shown once) -> three-word check -> password for the local vault -> key tree build.
import * as S from "../sdk.js";
import { h, icon, clear } from "../dom.js";
import { btn, em, field, hiddenUsername, input, notice, stepper } from "../kit.js";
import { passwordStrength, MIN_PASSWORD } from "../vault.js";
import { pickCheckWords } from "../logic.js";
import { session } from "../state.js";
import * as state from "../state.js";
import { gateShell } from "./gate.js";
import { buildStep } from "./build-step.js";

const STEPS = ["Words", "Check", "Password", "Keys"];

/** Demo runs only (SIGNONCE_DEMO=1 or ?demo): a fixed public seed, so screenshots are reproducible. */
export function demoSeed() {
  const hex = session.flags.demo_seed;
  if (hex) return Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16));
  return Uint8Array.from({ length: 32 }, (_, i) => i + 1);
}

export function createScreen(root, ctx) {
  const seed = session.flags.demo ? demoSeed() : S.newSeed();
  const words = S.seedToWords(seed);
  const positions = pickCheckWords();
  let password = "";
  const slot = h("div", {});
  const col = gateShell({ compact: true, children: [slot] });
  root.append(col);
  ctx.holdFlow(true);

  const show = (n) => { clear(slot); slot.append(stepper(STEPS, n), [stepWords, stepCheck, stepPassword, stepBuild][n]()); };

  function stepWords() {
    const grid = h("ol", { class: "words-grid", "aria-label": "Your 24 recovery words" }, words.map((w, i) => h("li", { class: "w" }, h("span", { class: "n" }, String(i + 1).padStart(2, "0")), h("span", { class: "t" }, w))));
    return h("div", {},
      h("h1", { class: "display" }, "Write down your ", em("words"), "."),
      h("p", { class: "lede" }, "These 24 words are the only way back to your keys. Write them on paper, in order. They are shown once and never stored in readable form."),
      grid,
      notice("warn", h("strong", {}, "Never type them anywhere else."), " Whoever has these words controls the account."),
      h("div", { class: "gate-actions" },
        btn({ label: "I have written them down", variant: "primary", size: "lg", id: "words-next", onClick: () => show(1) }),
        btn({ label: "Cancel", variant: "quiet", onClick: () => { ctx.holdFlow(false); ctx.go("welcome"); } })));
  }

  function stepCheck() {
    const inputs = positions.map((p) => input({ placeholder: `Word ${p}`, mono: true, autocomplete: "off" }));
    const fields = positions.map((p, i) => field({ label: `Word number ${p}`, control: inputs[i] }));
    const err = h("p", { class: "field-error", role: "alert" });
    err.hidden = true;
    const form = h("form", { class: "stack", onSubmit: (e) => {
      e.preventDefault();
      const bad = positions.filter((p, i) => inputs[i].value.trim().toLowerCase() !== words[p - 1]);
      fields.forEach((f, i) => f.setError(bad.includes(positions[i]) ? "This is not the word." : ""));
      err.hidden = bad.length === 0;
      err.textContent = bad.length ? `Word ${bad.join(" and ")} does not match. Look at your paper, or go back to see the words again.` : "";
      if (!bad.length) show(2);
    } },
      h("div", { class: "check-grid" }, fields),
      err,
      h("div", { class: "gate-actions", style: { margin: "6px 0 0" } },
        btn({ label: "Check", variant: "primary", size: "lg", type: "submit", id: "check-next" }),
        btn({ label: "Show the words again", variant: "quiet", onClick: () => show(0) })));
    queueMicrotask(() => inputs[0].focus());
    return h("div", {},
      h("h1", { class: "display" }, "Prove you ", em("wrote"), " them."),
      h("p", { class: "lede" }, `Type the words you wrote at positions ${positions.join(", ")}.`),
      h("div", { style: { height: "22px" } }), form);
  }

  function stepPassword() {
    const a = input({ type: "password", autocomplete: "new-password", name: "new-password" });
    const b = input({ type: "password", autocomplete: "new-password", name: "confirm-password" });
    const fa = field({ label: "Password", hint: `At least ${MIN_PASSWORD} characters. It encrypts the vault file on this computer.`, control: a });
    const fb = field({ label: "Repeat the password", control: b });
    const meter = h("div", { class: "pw-meter", "aria-hidden": "true" }, [0, 1, 2, 3].map(() => h("i", {})));
    a.addEventListener("input", () => { const s = passwordStrength(a.value); [...meter.children].forEach((c, i) => c.classList.toggle("on", i < s)); });
    const form = h("form", { class: "stack", onSubmit: (e) => {
      e.preventDefault();
      fa.setError(a.value.length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters.` : "");
      fb.setError(a.value.length >= MIN_PASSWORD && a.value !== b.value ? "The two passwords differ." : "");
      if (a.value.length >= MIN_PASSWORD && a.value === b.value) { password = a.value; show(3); }
    } }, hiddenUsername(), fa, meter, fb,
      notice("info", "The password protects the file, not the account. If you forget it, your 24 words still restore everything."),
      h("div", { class: "gate-actions", style: { margin: "6px 0 0" } }, btn({ label: "Make my keys", variant: "primary", size: "lg", type: "submit", id: "password-next" })));
    queueMicrotask(() => a.focus());
    return h("div", {},
      h("h1", { class: "display" }, "Lock the ", em("vault"), "."),
      h("p", { class: "lede" }, "Choose a password for the vault on this computer."),
      h("div", { style: { height: "22px" } }), form);
  }

  function stepBuild() {
    return buildStep({
      title: [h("span", {}, "Making your "), em("keys"), "."],
      lede: "Deriving 1,024 one-time keys and the tree that ties them to one root. This stays on this computer.",
      run: (onProgress) => state.createFromSeed(seed, password, onProgress),
      doneLabel: "Open my accounts",
      onDone: () => { seed.fill(0); ctx.holdFlow(false); ctx.go("accounts"); },
    });
  }

  show(0);
  return () => { seed.fill(0); };
}
