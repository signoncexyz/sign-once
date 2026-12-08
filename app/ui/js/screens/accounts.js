// Accounts: address, key-usage meter, nonce record, what this computer signed, rotate.
import { h, icon, modal, toast, fmtAgo, fmtUtc } from "../dom.js";
import { btn, em, pageHeader, segmented, kv, addrChip, emptyState, notice } from "../kit.js";
import { keyMeter } from "../meter.js";
import { qrStatic } from "../qrplayer.js";
import { frontier, keysLeft, usageLevel, usageText } from "../logic.js";
import * as state from "../state.js";
import { session } from "../state.js";
import { buildStep } from "./build-step.js";

let selected = 0; // account index kept across visits

export function accountsScreen(root, ctx) {
  const list = state.accounts();
  const account = list.find((a) => a.index === selected) ?? list[0];
  selected = account.index;

  const addBtn = btn({ label: "New account", ic: "plus", onClick: () => addAccount(ctx), id: "add-account" });
  const tabs = list.length > 1 ? segmented({ label: "Accounts", items: list.map((a) => ({ id: String(a.index), label: a.name })), value: String(selected), onChange: (id) => { selected = Number(id); ctx.rerender(); } }) : null;

  root.append(h("div", { class: "page" },
    pageHeader({ title: ["Your ", em("accounts")], sub: "One seed, as many accounts as you like. Each has its own tree of 1,024 one-time keys.", actions: addBtn }),
    tabs ? h("div", { class: "tabs-row" }, tabs) : null,
    accountPanel(account, ctx),
    h("div", { class: "acct-grid" }, historyPanel(account, ctx), detailPanel(account))));
}

function accountPanel(account, ctx) {
  const gen = account.generation;
  const left = keysLeft(account.ledger, gen);
  const next = frontier(account.ledger, gen);
  const level = usageLevel(left);
  const address = state.addressOf(account);
  const lastNonce = account.ledger.maxNonce;

  const addrBlock = address
    ? h("div", { class: "acct-addr" }, h("span", { class: "mono mono-val selectable acct-addr-text", id: "acct-address" }, address),
        h("div", { class: "acct-addr-tools" }, h("button", { class: "icon-btn", type: "button", "aria-label": "Copy address", title: "Copy address", onClick: () => import("../dom.js").then((d) => d.copyText(address, "Address copied")) }, icon("copy", 16)),
          h("button", { class: "icon-btn", type: "button", "aria-label": "Show account QR code", title: "Show QR code", id: "show-qr", onClick: () => showQr(account, address) }, icon("qr", 16))))
    : h("div", { class: "acct-addr pending" }, h("span", { class: "acct-addr-text muted", id: "acct-not-live" }, `${state.activeNetwork().name}: not live yet. The address appears once a network with a factory is chosen.`), btn({ label: "Choose network", variant: "quiet", size: "sm", onClick: () => ctx.go("settings") }));

  const levelChip = level === "ok" ? null : h("span", { class: `chip ${level === "warn" ? "warn" : "bad"}` }, h("span", { class: "dot" }), level === "warn" ? "Rotate soon" : level === "hard" ? "Rotate now" : "Rotate only");
  const words = { ok: "One key is kept back for moving to a fresh tree.", warn: "Plan a rotation soon, before the tree runs low.", hard: "Rotate now. Only a few keys remain.", out: "Only the reserved key is left. It can rotate and nothing else." }[level];

  const stats = h("div", { class: "acct-stats" },
    h("div", { class: "bignum-row" }, h("span", { class: "bignum", id: "keys-left" }, left.toLocaleString("en-US")), h("span", { class: "bignum-unit" }, "keys left", h("br"), "of 1,024")),
    h("p", { class: "acct-note" }, words),
    kv([
      ["Next key", next <= 1023 ? `#${next} (${next.toLocaleString("en-US")} used or skipped)` : "none"],
      ["Nonce record", lastNonce < 0 ? "Nothing signed here yet" : `Last signed nonce ${lastNonce}`],
    ]),
    h("div", { class: "acct-actions" },
      btn({ label: "Sign a request", variant: "primary", ic: "sign", onClick: () => ctx.go("sign"), id: "go-sign" }),
      btn({ label: "Rotate keys", ic: "refresh", onClick: () => rotate(account, ctx), id: "rotate-keys" })));

  return h("section", { class: "acct-panel", "aria-labelledby": "acct-name" },
    h("div", { class: "acct-top" },
      h("div", { class: "acct-id" }, h("h2", { class: "acct-name", id: "acct-name" }, account.name),
        h("span", { class: "chip" }, `Generation ${gen}`), h("span", { class: "chip", title: "Fingerprint of the seed" }, state.fingerprintOf()), levelChip),
      addrBlock),
    h("div", { class: "acct-body" },
      h("div", { class: "acct-meter" }, keyMeter({ nextLeaf: next, size: 280, label: `${usageText(left)}. ${next} keys used, next key number ${next}.` }),
        h("ul", { class: "legend" }, h("li", {}, h("i", { class: "sw used" }), "used"), h("li", {}, h("i", { class: "sw next" }), "next"), h("li", {}, h("i", { class: "sw free" }), "unused"), h("li", {}, h("i", { class: "sw rot" }), "kept for rotate"))),
      stats));
}

function historyPanel(account) {
  const rows = account.ledger.history.slice(0, 6);
  return h("section", { class: "panel", "aria-labelledby": "hist-h" },
    h("h3", { class: "panel-title", id: "hist-h" }, "Signed on this computer"),
    rows.length
      ? h("ul", { class: "ledger", id: "history" }, rows.map((r) => h("li", {},
          h("span", { class: "l-title" }, r.title),
          h("span", { class: "l-time", title: fmtUtc(r.at) }, fmtAgo(r.at)),
          h("span", { class: "l-meta" }, `nonce ${r.nonce}  key #${r.leaf}  tree ${r.generation}`))))
      : emptyState({ title: "Nothing signed yet.", text: "When you sign, each action is listed here with the key it burned. Start by bringing a request from the online computer.", action: btn({ label: "Open Sign", ic: "arrow", onClick: () => (location.hash = "#/sign") }) }));
}

function detailPanel(account) {
  const t = account.trees[String(account.generation)];
  return h("section", { class: "panel", "aria-labelledby": "det-h" },
    h("h3", { class: "panel-title", id: "det-h" }, "Tree"),
    kv([
      ["Tree root", t.root],
      ["Public seed", t.pubSeed],
      ["Account index", String(account.index)],
      ["Trees built", Object.keys(account.trees).length.toLocaleString("en-US")],
    ]),
    h("p", { class: "fine" }, "The root and public seed are public. Neither can sign anything."));
}

function showQr(account, address) {
  const body = h("div", { class: "qr-modal" }, qrStatic(address, { label: `QR code of the address of ${account.name}` }), h("p", { class: "mono mono-val selectable", style: { "word-break": "break-all", "text-align": "center" } }, address),
    h("p", { class: "fine" }, "Scan it on the online computer to check the address, or to fund this account."));
  modal({ title: account.name, body });
}

async function addAccount(ctx) {
  const body = h("div", { class: "stack" });
  const m = modal({ title: "New account", body });
  const step = buildStep({
    title: [h("span", {}, "Making "), em("another"), " tree."],
    lede: "A new account from the same seed: its own 1,024 keys, its own address.",
    run: async (p) => { const r = await state.addAccount(p); selected = r.index; return r.engine; },
    doneLabel: "Show it",
    onDone: () => { m.close(); ctx.rerender(); },
  });
  body.append(step);
}

function rotate(account, ctx) {
  const body = h("div", { class: "stack" });
  const m = modal({ title: `Rotate keys for ${account.name}`, body, wide: true });
  const go = btn({ label: "Build the next tree", variant: "primary", id: "rotate-go", onClick: () => run() });
  body.append(
    notice("warn", h("strong", {}, "Rotating moves the account to a fresh tree of 1,024 keys."), " Once it is relayed, the old tree can no longer sign. The next tree comes from the same seed, so your 24 words still cover it."),
    h("p", { class: "lede", style: { margin: "0" } }, "This builds the next tree here, then prepares the rotate action. You still need to bring a request, check it and sign it like any other action."),
    h("div", { class: "row", style: { "justify-content": "flex-end" } }, btn({ label: "Cancel", variant: "ghost", onClick: () => m.close() }), go));
  function run() {
    body.replaceChildren(buildStep({
      title: [h("span", {}, "Building the "), em("next"), " tree."],
      lede: `Generation ${account.generation + 1} of ${account.name}.`,
      run: async (p) => {
        const r = await state.prepareRotation(account.index, p);
        session.pendingAction = { accountIndex: account.index, action: { kind: "rotate", newRoot: r.root, newPubSeed: r.pubSeed } };
        return r.engine;
      },
      doneLabel: "Continue to sign",
      onDone: () => { m.close(); toast("Rotate action ready. Bring a request to sign it.", "ok", 4200); ctx.go("sign"); },
    }));
  }
}
