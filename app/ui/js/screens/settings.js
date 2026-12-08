// Settings: Prove it's offline, network addresses, seed export and recovery words, lock and wipe.
import * as S from "../sdk.js";
import { h, icon, modal, toast, copyText } from "../dom.js";
import { btn, em, field, hiddenUsername, input, kv, notice, pageHeader, segmented } from "../kit.js";
import { NETWORKS } from "../vendor/networks.js";
import { isAddress } from "../logic.js";
import { MIN_PASSWORD } from "../vault.js";
import { runOfflineProof, TESTS } from "../offline-proof.js";
import { CSP, PERMISSIONS } from "../vendor/policy.js";
import { saveFile } from "../platform.js";

/** Tauri adds one sha256 hash per script it injects to script-src. Show them as a count so the policy stays readable. */
export function shortenHashes(policy) {
  const hashes = policy.match(/'sha256-[^']+'/g) ?? [];
  if (hashes.length < 3) return policy;
  return policy.replace(/('sha256-[^']+'\s*)+/, `'sha256-...' (x${hashes.length}, hashes of the scripts Tauri injects) `).replace(/\s+;/g, ";");
}
import * as state from "../state.js";
import { session } from "../state.js";

const COMMAND_WORDS = {
  "core:default": "Window basics: size, title, theme. No network, no files.",
  "allow-app-flags": "Tell the page whether this is a demo run, and the app version.",
  "allow-build-tree": "Build the 1,024-key tree in Rust (keccak), faster than JavaScript.",
  "allow-tree-progress": "Report how far the tree build is.",
  "allow-vault-load": "Read the one encrypted vault file.",
  "allow-vault-save": "Write the one encrypted vault file, atomically.",
  "allow-vault-wipe": "Delete the vault file when you ask.",
  "allow-save-file": "Write a file you chose in the Save dialog (or to Documents\\SignOnce).",
};
const CANNOT = ["Open any network connection", "Run another program", "Open a web page or a link", "Read or write other files", "Check for updates", "Send anything anywhere"];

export function settingsScreen(root, ctx) {
  const page = h("div", { class: "page settings" },
    pageHeader({ title: ["Settings and ", em("proof")], sub: "The claims of this app, checked from inside it." }),
    proofSection(), networkSection(ctx), seedSection(ctx), computerSection(ctx));
  root.append(page);
  if (location.hash.includes("proof")) queueMicrotask(() => page.querySelector("#proof-run")?.focus());
}

// ------------------------------------------------------------------ proof

function proofSection() {
  const rows = TESTS.map((t) => ({ t, el: h("li", { class: "proof-row idle", id: `proof-${t.id}`, "aria-live": "polite" }) }));
  const paint = (row, r) => {
    const { t, el } = row;
    el.className = `proof-row ${r ? r.state : "idle"}`;
    const label = !r ? "Not tried yet" : r.state === "blocked" ? "BLOCKED by the CSP" : r.state === "reached" ? "REACHED THE NETWORK" : "Failed, but not reported by the CSP";
    const ic = !r ? "wifi" : r.state === "blocked" ? "check" : "warn";
    el.replaceChildren(
      h("span", { class: "proof-ic" }, icon(ic, 16)),
      h("div", { class: "proof-main" }, h("span", { class: "proof-name" }, t.name), h("span", { class: "mono proof-url" }, t.url)),
      h("div", { class: "proof-state" }, h("strong", {}, label), r ? h("span", { class: "mono" }, r.state === "blocked" ? `directive ${r.directive}` : r.state === "reached" ? "this must never happen" : "no violation event") : null));
  };
  rows.forEach((row) => paint(row, null));
  const run = btn({ label: "Run the check", variant: "primary", ic: "wifi", id: "proof-run", onClick: async () => {
    run.disabled = true;
    const results = await runOfflineProof({
      onStart: (t) => { const row = rows.find((r) => r.t.id === t.id); row.el.className = "proof-row running"; row.el.querySelector(".proof-state").replaceChildren(h("strong", {}, "Trying...")); },
      onResult: (r) => paint(rows.find((x) => x.t.id === r.id), r),
    });
    const ok = results.every((r) => r.state === "blocked");
    summary.className = `proof-summary ${ok ? "ok" : "bad"}`;
    summary.replaceChildren(icon(ok ? "check" : "warn", 18), h("span", {}, ok ? `All ${results.length} attempts were stopped by the web view's own policy. No packet left this window.` : "At least one attempt was not confirmed as blocked. Do not use this build."));
    const pol = results.find((r) => r.policy)?.policy;
    if (pol) { enforced.textContent = shortenHashes(pol); enforced.dataset.raw = pol; enforcedLabel.textContent = "Policy the web view reported while blocking"; }
    run.disabled = false;
    run.querySelector("span").textContent = "Run it again";
  } });
  const summary = h("div", { class: "proof-summary", role: "status" });
  const enforced = h("pre", { class: "csp mono selectable", id: "csp-string" }, CSP);
  const enforcedLabel = h("span", { class: "section-label" }, "Content security policy");
  return h("section", { class: "panel proof", id: "proof", "aria-labelledby": "proof-h" },
    h("div", { class: "proof-head" },
      h("div", {}, h("h2", { class: "proof-title", id: "proof-h" }, "Don't trust the label. ", em("Check"), " it."), h("p", { class: "lede", style: { "margin-top": "8px" } }, "The app tries three real connections to the internet right now. Each one should be refused before anything is sent.")),
      run),
    h("ul", { class: "proof-list" }, rows.map((r) => r.el)), summary,
    h("div", { class: "proof-cols" },
      h("div", {}, enforcedLabel, enforced),
      h("div", {}, h("span", { class: "section-label" }, "What this app is allowed to do"),
        h("ul", { class: "caps", id: "caps-list" }, PERMISSIONS.map((p) => h("li", {}, h("code", {}, p), h("span", {}, COMMAND_WORDS[p] ?? ""))))),
      h("div", {}, h("span", { class: "section-label" }, "What it cannot do"), h("ul", { class: "cant" }, CANNOT.map((c) => h("li", {}, icon("x", 14), c))))));
}

// ------------------------------------------------------------------ network

function networkSection(ctx) {
  const s = session.vault.settings;
  const net = state.activeNetwork();
  const live = Boolean(net.factory && net.implementation);
  const fa = input({ mono: true, value: s.factory, placeholder: "Leave empty to use the network above" });
  const ia = input({ mono: true, value: s.implementation, placeholder: "Leave empty to use the network above" });
  const ff = field({ label: "Custom factory address", hint: "Only for an advanced setup. The OnceFactory contract that creates accounts.", control: fa });
  const fi = field({ label: "Custom implementation address", hint: "The OnceAccount implementation the factory clones. Both fields are needed.", control: ia });
  const save = btn({ label: "Save", variant: "primary", id: "net-save", onClick: async () => {
    const f = fa.value.trim(), i = ia.value.trim();
    ff.setError(f && !isAddress(f) ? "Enter a full address, or leave it empty." : "");
    fi.setError(i && !isAddress(i) ? "Enter a full address, or leave it empty." : "");
    if ((f && !isAddress(f)) || (i && !isAddress(i))) return;
    await state.saveSettings({ factory: f, implementation: i });
    toast("Saved", "ok", 1600);
  } });
  const choice = segmented({ label: "Network", value: s.network ?? "robinhood", items: NETWORKS.map((n) => ({ id: n.id, label: n.name })), onChange: async (id) => {
    await state.saveSettings({ network: id, factory: "", implementation: "" });
    ctx.rerender();
  } });
  const status = live
    ? h("p", { class: "lede", id: "net-status" }, `${net.name} is live: factory ${net.factory}.`)
    : notice("info", h("strong", { id: "net-status" }, `${net.name}: not live yet. `), "There is no Sign Once factory on this network, so no account address can be shown. You can still create and back up your seed.");
  const testNote = net.test ? notice("warn", h("strong", {}, "Test network. "), "This is a local copy of the chain used for testing. Never use a seed that holds real money here.") : null;
  return h("section", { class: "set-sec", "aria-labelledby": "net-h" },
    h("div", { class: "set-head" }, h("h2", { class: "set-title", id: "net-h" }, "Network"), h("span", { class: `chip ${live ? "ok" : ""}`, id: "net-chip" }, `${net.name}  ${net.chainId}`)),
    h("p", { class: "lede" }, "Account addresses are worked out from the network's factory address and your first key tree. They are not looked up: this app never goes online. The addresses come from the app's own config file."),
    h("div", { class: "stack", style: { "max-width": "620px", "margin-top": "16px" } }, choice, status, testNote,
      h("details", { class: "adv", id: "net-adv" }, h("summary", {}, "Custom addresses"), h("div", { class: "stack", style: { "margin-top": "12px" } }, ff, fi, h("div", { class: "row", style: { "justify-content": "flex-start" } }, save)))));
}

// ------------------------------------------------------------------ seed

function seedSection() {
  const fp = state.fingerprintOf();
  return h("section", { class: "set-sec", "aria-labelledby": "seed-h" },
    h("div", { class: "set-head" }, h("h2", { class: "set-title", id: "seed-h" }, "Seed"), h("span", { class: "chip" }, `Fingerprint ${fp}`)),
    h("p", { class: "lede" }, "Your 24 words are the master. An encrypted file is a convenience copy, protected by its own password."),
    h("div", { class: "row", style: { "justify-content": "flex-start", "margin-top": "16px" } },
      btn({ label: "Show my 24 words", ic: "eye", id: "show-words", onClick: showWords }),
      btn({ label: "Export encrypted seed file", ic: "download", id: "export-seed", onClick: exportSeed })));
}

async function askPassword(title, why) {
  return new Promise((resolve) => {
    const pw = input({ type: "password", autocomplete: "current-password" });
    pw.setAttribute("data-autofocus", "");
    const f = field({ label: "Vault password", hint: why, control: pw });
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const form = h("form", { class: "stack", onSubmit: async (e) => {
      e.preventDefault();
      if (await state.checkPassword(pw.value)) { finish(true); m.close(); } else f.setError("Wrong password.");
    } }, hiddenUsername(), f, h("div", { class: "row", style: { "justify-content": "flex-end" } }, btn({ label: "Cancel", variant: "ghost", onClick: () => m.close() }), btn({ label: "Continue", variant: "primary", type: "submit" })));
    const m = modal({ title, body: form, onClose: () => finish(false) });
  });
}

async function showWords() {
  if (!(await askPassword("Show recovery words", "Asked again, in case someone else is at this screen."))) return;
  const words = S.seedToWords(session.seed);
  const body = h("div", { class: "stack" },
    h("ol", { class: "words-grid tight", "aria-label": "Your 24 recovery words" }, words.map((w, i) => h("li", { class: "w" }, h("span", { class: "n" }, String(i + 1).padStart(2, "0")), h("span", { class: "t" }, w)))),
    notice("warn", "Anyone who sees these can control the account. They hide again in 60 seconds."));
  const m = modal({ title: "Your 24 words", body, wide: true });
  setTimeout(() => m.close(), 60_000);
}

async function exportSeed() {
  const pw = input({ type: "password", autocomplete: "new-password" });
  pw.setAttribute("data-autofocus", "");
  const f = field({ label: "Password for the file", hint: `At least ${MIN_PASSWORD} characters. Use a different one from the vault password if you like.`, control: pw });
  const form = h("form", { class: "stack", onSubmit: async (e) => {
    e.preventDefault();
    try {
      const file = await S.encryptSeed(session.seed, pw.value, state.fingerprintOf());
      const path = await saveFile(`sign-once-seed-${state.fingerprintOf().toLowerCase()}.json`, new TextEncoder().encode(JSON.stringify(file, null, 2)));
      m.close();
      toast(path ? `Saved ${path}` : "Not saved: the dialog was closed.", path ? "ok" : "info", 4200);
    } catch (err) { f.setError(err.message); }
  } }, hiddenUsername(), f, notice("info", "The file is AES-256-GCM encrypted with a key from your password (PBKDF2, 600,000 rounds). Keep it off the online computer."),
  h("div", { class: "row", style: { "justify-content": "flex-end" } }, btn({ label: "Cancel", variant: "ghost", onClick: () => m.close() }), btn({ label: "Encrypt and save", variant: "primary", type: "submit", id: "export-go" })));
  const m = modal({ title: "Export encrypted seed", body: form });
}

// ------------------------------------------------------------------ this computer

function computerSection(ctx) {
  return h("section", { class: "set-sec", "aria-labelledby": "pc-h" },
    h("div", { class: "set-head" }, h("h2", { class: "set-title", id: "pc-h" }, "This computer")),
    kv([["Version", session.flags.version], ["Vault location", session.flags.demo ? "A throwaway folder (demo run)" : session.flags.data_dir || "browser storage"], ["Auto-lock", session.flags.demo ? "off in demo runs" : "after 10 minutes without use"]]),
    h("div", { class: "row", style: { "justify-content": "flex-start", "margin-top": "16px" } },
      btn({ label: "Lock now", ic: "lock", id: "lock-now", onClick: () => state.lock() }),
      btn({ label: "Wipe this computer", ic: "trash", variant: "danger", id: "wipe", onClick: () => wipe(ctx) })));
}

function wipe(ctx) {
  const t = input({ mono: true, placeholder: "WIPE" });
  t.setAttribute("data-autofocus", "");
  const go = btn({ label: "Erase everything", variant: "danger", id: "wipe-go", disabled: true, onClick: async () => { await state.wipe(); m.close(); toast("Vault erased", "info"); ctx.go("welcome"); } });
  t.addEventListener("input", () => { go.disabled = t.value.trim() !== "WIPE"; });
  const body = h("div", { class: "stack" },
    notice("danger", h("strong", {}, "This deletes the vault, the trees and the record of signed keys."), " Your 24 words can rebuild the keys, but not the record of which ones were used."),
    field({ label: "Type WIPE to confirm", control: t }),
    h("div", { class: "row", style: { "justify-content": "flex-end" } }, btn({ label: "Cancel", variant: "ghost", onClick: () => m.close() }), go));
  const m = modal({ title: "Wipe this computer", body });
}
