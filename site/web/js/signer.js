// The browser signer (/app). Everything cryptographic is the SDK's; this file is screens and wiring.
// The seed and words live in module variables only: no storage, no request ever carries them.
import { loadData, short } from "./data.js";
import { loadSdk } from "./lib/sdk-adapter.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const CHAIN_ID = 4663;

let sdk = null, fork = { up: false }, run = null;
let words = null, seed = null, tree = null, account = null, deployed = false;
let action = null, signed = null, stopFrames = null, relayed = false;

const msg = (step, text, err) => { const el = $(`[data-msg="${step}"]`); el.textContent = text; el.classList.toggle("err", !!err); };
const rail = (name) => {
  const order = ["seed", "account", "action", "sign", "relay"];
  const at = order.indexOf(name);
  order.forEach((n, i) => { const li = $(`[data-rail="${n}"]`); li.classList.toggle("on", i === at); li.classList.toggle("done", i < at); });
};
const guard = (step, fn) => async (e) => {
  e?.preventDefault?.();
  try { await fn(e); } catch (err) { msg(step, err.message || String(err), true); }
};

async function rpc(method, params = []) {
  const r = await fetch("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
const post = async (url, body) => {
  const j = await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  if (!j.ok) throw new Error(j.error || "request failed");
  return j;
};

// ---------------------------------------------------------------- state of the world
function buttons() {
  const ready = !!sdk;
  $("[data-new]").disabled = !ready;
  $("[data-restore-toggle]").disabled = !ready;
  $("[data-create]").disabled = !(ready && tree && fork.up && run?.factory && !deployed);
  $("[data-fund]").disabled = !(ready && account && fork.up);
  $("[data-review]").disabled = !(ready && tree);
  $("[data-sign]").disabled = !(ready && action && !signed);
  $("[data-relay]").disabled = !(signed && fork.up && !relayed);
  $("[data-replay]").disabled = !(signed && fork.up && relayed);
}

async function start() {
  buttons();
  const data = await loadData();
  run = data.run.factory && data.run.implementation ? data.run : null; // the demo needs the factory and implementation addresses, not the list of steps
  const status = await fetch("/api/status").then((r) => r.json()).catch(() => ({ fork: { up: false } }));
  fork = status.fork;
  const f = $("[data-st-fork]");
  f.textContent = fork.up ? `Fork: chain ${fork.chainId}, block ${fork.block.toLocaleString("en-US")}` : "Fork: not running";
  f.className = fork.up ? "ok" : "bad";

  const loaded = await loadSdk(data.manifest.sdk);
  const s = $("[data-st-sdk]");
  if (loaded.sdk && !loaded.missing.length) {
    sdk = loaded.sdk;
    s.textContent = "SDK: loaded"; s.className = "ok";
    $("[data-missing]").classList.add("ready");
    $("[data-missing-title]").textContent = "Signing library loaded.";
    $("[data-missing-text]").textContent = "Keys are built and used in this tab, then forgotten when you close it.";
  } else {
    s.textContent = loaded.sdk ? "SDK: incomplete" : "SDK: not loaded"; s.className = "bad";
    $("[data-missing-title]").textContent = "SDK not loaded yet.";
    $("[data-missing-text]").textContent = "The signing library (sdk/dist/once-sdk.js) is not on this server. You can read every step below; nothing can be created or signed until it arrives.";
    if (loaded.sdk) {
      $("[data-missing-title]").textContent = "SDK loaded, but this page cannot use it yet.";
      $("[data-missing-text]").textContent = "It does not export: " + loaded.missing.join(", ") + ".";
    } else if (loaded.error) {
      $("[data-missing-text]").textContent = "sdk/dist/once-sdk.js failed to load: " + loaded.error;
    }
  }
  buttons();
}

// ---------------------------------------------------------------- 1. words
function showWords(list) {
  $$("[data-words] li").forEach((li, i) => { li.textContent = list ? list[i] : ""; });
}

async function build(list) {
  msg("seed", "Building 1,024 one-time keys. This takes a moment.");
  await new Promise((t) => setTimeout(t, 30));
  seed = await sdk.wordsToSeed(list);
  tree = await sdk.buildTree(seed);
  words = list;
  account = null; deployed = false; action = null; signed = null; relayed = false;
  $("[data-root]").textContent = tree.root;
  if (run?.factory) {
    account = await sdk.predictAccount(run.factory, run.implementation, tree);
    $("[data-address]").textContent = account;
    await refreshAccount();
  } else {
    $("[data-address]").textContent = "needs the factory address from a fork run";
    $("[data-deployed]").textContent = "no fork run on this server yet";
  }
  msg("seed", "Tree built. Root and address are below.");
  rail("account");
  buttons();
}

async function refreshAccount() {
  if (!account || !fork.up) { $("[data-deployed]").textContent = "fork not running"; return; }
  const factoryCode = await rpc("eth_getCode", [run.factory, "latest"]);
  if (factoryCode === "0x") { $("[data-deployed]").textContent = "contracts are not deployed on this fork"; fork.up = false; return; }
  const [code, bal] = await Promise.all([rpc("eth_getCode", [account, "latest"]), rpc("eth_getBalance", [account, "latest"])]);
  deployed = code !== "0x";
  const eth = Number(BigInt(bal) / 10n ** 12n) / 1e6;
  $("[data-deployed]").textContent = `${deployed ? "created" : "not created yet"}, ${eth} ETH`;
  if (deployed) {
    const used = await nextFreeLeaf();
    $("[data-keys]").textContent = `${(1024 - used).toLocaleString("en-US")} of 1,024`;
  }
}
const view = async (selector) => Number(BigInt(await rpc("eth_call", [{ to: account, data: selector }, "latest"])));
const nonce = async () => (deployed ? view("0xaffed0e0") : 0); // nonce(): owner actions so far
const nextFreeLeaf = async () => (deployed ? view("0x31b3fc54") : 0); // nextFreeLeaf(): lowest unused one-time key

$("[data-new]").addEventListener("click", guard("seed", async () => {
  const list = await sdk.newWords();
  showWords(list);
  const picks = [];
  while (picks.length < 3) { const i = crypto.getRandomValues(new Uint8Array(1))[0] % 24; if (!picks.includes(i)) picks.push(i); }
  picks.sort((a, b) => a - b);
  const fields = $("[data-check-fields]");
  fields.replaceChildren(...picks.map((i) => {
    const d = document.createElement("div");
    d.innerHTML = `<label for="w${i}">Word ${i + 1}</label><input id="w${i}" data-i="${i}" autocomplete="off" autocapitalize="off" spellcheck="false">`;
    return d;
  }));
  words = list; tree = null; account = null; action = null; signed = null;
  $("[data-check]").hidden = false;
  msg("seed", "Demo words. Write nothing real here.");
  buttons();
}));

$("[data-check]").addEventListener("submit", guard("seed", async () => {
  const wrong = $$("[data-check-fields] input").filter((el) => el.value.trim().toLowerCase() !== words[+el.dataset.i]);
  if (wrong.length) return msg("seed", `Word ${wrong.map((el) => +el.dataset.i + 1).join(", ")} does not match.`, true);
  $("[data-check]").hidden = true;
  await build(words);
}));

$("[data-restore-toggle]").addEventListener("click", (e) => {
  const box = $("[data-restore]");
  box.hidden = !box.hidden;
  e.currentTarget.setAttribute("aria-expanded", String(!box.hidden));
});
$("[data-restore-go]").addEventListener("click", guard("seed", async () => {
  const list = $("#restore").value.trim().toLowerCase().split(/\s+/);
  if (list.length !== 24) return msg("seed", `That is ${list.length} words. It needs 24.`, true);
  await build(list);
  showWords(list);
  $("#restore").value = "";
  $("[data-check]").hidden = true;
}));

// ---------------------------------------------------------------- 2. account
$("[data-create]").addEventListener("click", guard("account", async () => {
  const tx = await sdk.encodeCreate(run.factory, tree);
  const r = await post("/api/relay", { to: tx.to, data: tx.data });
  if (r.status !== 1) throw new Error("The factory refused: " + r.hash);
  await refreshAccount();
  msg("account", `Created on the fork. Gas ${r.gasUsed.toLocaleString("en-US")}, tx ${short(r.hash)}.`);
  buttons();
}));
$("[data-fund]").addEventListener("click", guard("account", async () => {
  await post("/api/faucet", { address: account });
  await refreshAccount();
  msg("account", "Balance set to 1 ETH on the local fork.");
}));

// ---------------------------------------------------------------- 3. action
function toWei(s) {
  if (!/^\d{1,9}(\.\d{1,18})?$/.test(s)) throw new Error("Amount must be a number, like 0.01.");
  const [a, b = ""] = s.split(".");
  return BigInt(a) * 10n ** 18n + BigInt(b.padEnd(18, "0"));
}
$("[data-action]").addEventListener("submit", guard("action", async () => {
  const to = $("#to").value.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error("The recipient is not an address.");
  const value = toWei($("#amount").value.trim());
  const [n, leaf] = account && fork.up ? await Promise.all([nonce(), nextFreeLeaf()]) : [0, 0];
  const deadline = Math.floor(Date.now() / 1000) + 3600;
  action = { chainId: CHAIN_ID, account, nonce: n, leaf, deadline, target: to, value, data: "0x" };
  signed = null; relayed = false; stopFrames?.(); $("[data-out]").hidden = true;
  const d = await sdk.describe({ to, value, data: "0x" });
  $("[data-d-title]").textContent = d.title;
  const rows = [
    ["To", to], ["Network", `Robinhood Chain fork, ${CHAIN_ID}`], ["From account", account || "unknown"],
    ["Expires", new Date(deadline * 1000).toISOString().slice(11, 16) + " UTC"], ["Key number", `${leaf + 1} of 1,024`],
  ];
  $("[data-d-lines]").replaceChildren(...rows.map(([k, v]) => {
    const div = document.createElement("div");
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = k; dd.textContent = v; if (/^0x/.test(v)) dd.className = "mono";
    div.append(dt, dd);
    return div;
  }));
  const warn = $("[data-d-warn]");
  warn.hidden = !d.warning; warn.textContent = d.warning || "";
  msg("action", "");
  msg("sign", account ? "" : "No account address yet, so a signature cannot be bound to one.");
  rail("sign");
  buttons();
  if (!account) $("[data-sign]").disabled = true;
}));

// ---------------------------------------------------------------- 4. sign
const usedLeaves = new Set();
$("[data-sign]").addEventListener("click", guard("sign", async () => {
  const id = `${account}:${action.leaf}`;
  if (usedLeaves.has(id)) throw new Error(`Key ${action.leaf + 1} already signed something in this tab. Relay it, then review a new action.`);
  signed = await sdk.sign({ seed, tree, ...action });
  usedLeaves.add(id);
  relayed = false;
  const frames = await sdk.frames(signed);
  const { animateQr } = await import("/vendor/qr.js");
  $("[data-out]").hidden = false;
  stopFrames?.();
  stopFrames = animateQr($("[data-frames]"), $("[data-frame-label]"), { frames, bytes: frames.join("").length });
  msg("sign", `Signed with key ${action.leaf + 1}. That key is spent.`);
  rail("relay");
  buttons();
}));
$("[data-save]").addEventListener("click", () => {
  const json = JSON.stringify(signed, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  a.download = "signed.json";
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------------------------------------------------------------- 5. relay
const sendSigned = async () => {
  const tx = await sdk.relayTx(signed);
  return post("/api/relay", { to: tx.to, data: tx.data });
};
$("[data-relay]").addEventListener("click", guard("relay", async () => {
  if (!deployed) throw new Error("Create the account on the fork first.");
  const r = await sendSigned();
  if (r.status !== 1) throw new Error(`The contract refused it. Tx ${short(r.hash)}.`);
  relayed = true;
  await refreshAccount();
  msg("relay", `Accepted. Gas ${r.gasUsed.toLocaleString("en-US")}, fork tx ${r.hash}.`);
  buttons();
}));
$("[data-replay]").addEventListener("click", guard("relay", async () => {
  let r;
  try { r = await sendSigned(); } catch (e) { return msg("relay", `Refused, as it should be: ${e.message}`); }
  msg("relay", r.status === 1 ? "The replay was accepted. That is a bug: report it." : `Refused, as it should be. Fork tx ${short(r.hash)} reverted.`, r.status === 1);
}));

start();
