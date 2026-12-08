// First run (welcome) and the locked state (unlock). Also the shared gate layout used by create and restore.
import { h, icon, modal, toast } from "../dom.js";
import { btn, em, field, hiddenUsername, input, notice } from "../kit.js";
import * as state from "../state.js";

export function gateShell({ compact = false, children }) {
  return h("div", { class: `gate${compact ? " compact" : ""}` },
    h("div", { class: "gate-col" },
      h("div", { class: "gate-brand" }, h("img", { src: "img/ring-96.png", alt: "", width: 28, height: 28 }), h("span", {}, "Sign Once")),
      ...children),
    h("div", { class: "gate-art", "aria-hidden": "true" }, h("img", { src: "img/ring-1024.png", alt: "", width: 1024, height: 1024 })));
}

export function welcomeScreen(root, ctx) {
  root.append(gateShell({
    children: [
      h("h1", { class: "display" }, "Every key signs ", em("once"), "."),
      h("p", { class: "lede" }, "The offline signer for Sign Once accounts. It makes your 24 words and your key tree, shows each action in plain words, signs it, and hands the signature out as a QR code or a file."),
      h("div", { class: "gate-actions" },
        btn({ label: "Create a new seed", variant: "primary", size: "lg", ic: "plus", onClick: () => ctx.go("create"), id: "welcome-create" }),
        btn({ label: "Restore from 24 words", variant: "ghost", size: "lg", onClick: () => ctx.go("restore"), id: "welcome-restore" })),
      h("ul", { class: "gate-foot" },
        ...[
          "No network access. Not even to check for updates.",
          "Keys are made on this computer and never leave it.",
          "Open source, and the same signature scheme the contract checks.",
        ].map((t) => h("li", {}, icon("check", 16), h("span", {}, t)))),
    ],
  }));
}

export function unlockScreen(root, ctx) {
  const pw = input({ type: "password", autocomplete: "current-password", name: "vault-password" });
  const f = field({ label: "Password", control: pw });
  const go = btn({ label: "Unlock", variant: "primary", size: "lg", type: "submit", ic: "unlock" });
  const form = h("form", { class: "stack", style: { "max-width": "380px", "margin-top": "28px" }, onSubmit: async (e) => {
    e.preventDefault();
    f.setError("");
    go.disabled = true;
    try {
      await state.unlock(pw.value);
    } catch (err) {
      f.setError(err.message);
      go.disabled = false;
      pw.select();
    }
  } }, hiddenUsername(), f, go);
  root.append(gateShell({
    children: [
      h("h1", { class: "display" }, "Welcome ", em("back"), "."),
      h("p", { class: "lede" }, "Your vault is locked. It opens with the password you chose when you made it."),
      form,
      h("div", { class: "gate-actions" }, btn({ label: "I forgot the password", variant: "quiet", onClick: () => forgot(ctx) })),
    ],
  }));
  queueMicrotask(() => pw.focus());
}

function forgot(ctx) {
  const body = h("div", { class: "stack" },
    notice("warn", h("strong", {}, "There is no password reset."), " The vault cannot be opened without the password. Your 24 words can rebuild every key."),
    h("p", { class: "lede", style: { margin: "0" } }, "Restoring replaces this vault. The record of which keys this computer signed with is lost, so the app will follow the next-key number in each new request instead."),
    h("div", { class: "row", style: { "justify-content": "flex-end" } },
      btn({ label: "Cancel", variant: "ghost", onClick: () => m.close() }),
      btn({ label: "Erase vault and restore", variant: "danger", onClick: async () => { m.close(); await state.wipe(); toast("Vault erased", "info"); ctx.go("restore"); } })));
  const m = modal({ title: "Restore from your words", body });
}
