// The browser signer (/app). Everything cryptographic is the SDK's; this file is screens and wiring.
// The seed and words live in module variables only: no storage, no request ever carries them.
import { loadData, short } from "./data.js";
import { loadSdk } from "./lib/sdk-adapter.js";
import { octagonRing } from "./lib/octagon.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const CHAIN_ID = 4663;

let sdk = null, fork = { up: false }, run = null;
let words = null, seed = null, tree = null, account = null, deployed = false;
let action = null, signed = null, stopFrames = null, relayed = false;

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const ORDER = ["seed", "account", "action", "sign", "relay"];
const NAMES = { seed: "Words", account: "Account", action: "Action", sign: "Sign", relay: "Relay" };
const retries = {};
const msg = (step, text, err) => {
  const el = $(`[data-msg="${step}"]`), note = el.closest(".note");
  el.textContent = text; el.classList.toggle("err", !!err);
  note?.classList.toggle("err", !!err);
  const b = $(".retry", note);
  if (b) b.hidden = !(err && retries[step]);
};
const busy = (on) => $("[data-device]").classList.toggle("busy", on);
document.addEventListener("click", (e) => {
  const b = e.target.closest(".retry");
  if (b) retries[b.closest(".note").dataset.note]?.();
});
// plain words for the errors a first-time visitor can hit
const friendly = (err) => {
  const m = err?.message || String(err);
  if (/Failed to fetch|NetworkError|load failed/i.test(m)) return "Could not reach the test chain. Check that it is running, then try again.";
  if (/historical state|not available|-32000|-32603/i.test(m)) return "The test chain cannot read that account right now. It may need a restart. Your words are fine; try again in a moment.";
  return m;
};
const guard = (step, fn) => async (e) => {
  e?.preventDefault?.();
  retries[step] = () => guard(step, fn)();
  busy(true);
  try { await fn(e); } catch (err) { msg(step, friendly(err), true); }
  finally { busy(false); }
};

// ---------------------------------------------------------------- the device: one step at a time
let at = 0, reach = 0; // reach = furthest step opened
const canNext = () => (at === 0 || at === 1 ? !!tree : at === 3 ? !!signed : false);
function paintNav() {
  ORDER.forEach((n, i) => {
    const li = $(`[data-rail="${n}"]`), b = $("button", li);
    li.classList.toggle("on", i === at);
    li.classList.toggle("done", i < at || (i < reach && i !== at));
    b.disabled = i > reach;
    if (i === at) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
  });
  const cnt = $("[data-count]");
  cnt.textContent = `Step ${at + 1} of 5`;
  const nm = document.createElement("span"); nm.className = "nm"; nm.textContent = ` · ${NAMES[ORDER[at]]}`; cnt.append(nm);
  $("[data-back]").disabled = at === 0;
  const next = $("[data-next]");
  next.hidden = at === 2 || at === 4; // these steps have their own main button
  next.disabled = !canNext();
  next.textContent = at === 3 ? "Continue to relay" : "Continue";
}
function go(name, opts = {}) {
  const to = ORDER.indexOf(name);
  if (to < 0 || to === at) { paintNav(); return; }
  const from = $(`[data-step="${ORDER[at]}"]`), dest = $(`[data-step="${name}"]`);
  const dir = to > at ? "in-r" : "in-l";
  at = to; reach = Math.max(reach, to);
  const swap = () => {
    $$(".step").forEach((el) => { el.hidden = el !== dest; el.classList.remove("out", "in-r", "in-l"); });
    if (!calm.matches) dest.classList.add(dir);
    const h = $("h2", dest); h.tabIndex = -1; h.focus({ preventScroll: true });
    if ($("[data-device]").getBoundingClientRect().top < 56) $("[data-device]").scrollIntoView({ block: "start", behavior: calm.matches ? "auto" : "smooth" });
    paintNav();
  };
  if (calm.matches) swap(); else { from.classList.add("out"); setTimeout(swap, 140); }
  paintNav();
  if (name === "account") paintMeter();
  if (name === "sign") paintKeys();
}
const rail = (name) => go(name);
$$("[data-rail-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.railGo)));
$("[data-back]").addEventListener("click", () => go(ORDER[Math.max(0, at - 1)]));
$("[data-next]").addEventListener("click", () => go(ORDER[Math.min(4, at + 1)]));

// ---------------------------------------------------------------- the ring in the hero strip: live 3D on a fast desktop, flat SVG elsewhere
let ringApi = null, ringCycle = 0;
async function startRing() {
  const host = $("[data-ring]");
  const live = !calm.matches && matchMedia("(pointer: fine)").matches && innerWidth > 900 && (navigator.hardwareConcurrency || 8) > 4 && !navigator.connection?.saveData && !!document.createElement("canvas").getContext("webgl2");
  if (live) {
    try {
      const { createRing } = await import("/vendor/ring.js");
      ringApi = createRing(host, { alpha: true, place: (w, h) => ({ cx: w / 2, cy: h / 2, d: Math.min(w, h) * 0.66 }) });
      await ringApi.ready;
      return;
    } catch (e) { console.warn("ring unavailable, drawing it flat:", e.message); host.replaceChildren(); ringApi = null; }
  }
  const flat = octagonRing();
  host.appendChild(flat.svg);
  ringApi = flat;
}
const ringTo = (cycle, phase) => ringApi?.set?.(cycle, phase);
// the used key burns and the ring turns one step
function burnRing() {
  if (!ringApi) return;
  if (calm.matches) { ringCycle++; ringTo(ringCycle, 0); return; }
  const t0 = performance.now(), c = ringCycle;
  const step = (now) => {
    const p = Math.min(1, (now - t0) / 2600);
    ringTo(c, p);
    if (p < 1) requestAnimationFrame(step); else { ringCycle = c + 1; ringTo(ringCycle, 0); }
  };
  requestAnimationFrame(step);
}

// ---------------------------------------------------------------- small views: identicon, key meter, key strip
function identicon(addr) {
  const h = (addr || "").toLowerCase().replace(/^0x/, "").padEnd(40, "0");
  const n = (i) => parseInt(h.slice(i, i + 2), 16) || 0;
  const hues = ["#f6c48e", "#e7a3c0", "#8f68c9", "#ff5a1f", "#fff1e2"];
  const a = hues[n(0) % 5], b = hues[(n(2) % 4 + 1 + n(0) % 5) % 5];
  let cells = "";
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
    if (n(4 + y * 3 + x) % 2) continue;
    const c = n(20 + y) % 3 === 0 ? b : a;
    cells += `<rect x="${x * 6 + 3}" y="${y * 6 + 3}" width="6" height="6" fill="${c}"/>` + (x < 2 ? `<rect x="${(4 - x) * 6 + 3}" y="${y * 6 + 3}" width="6" height="6" fill="${c}"/>` : "");
  }
  return `<svg viewBox="0 0 36 36">${cells}</svg>`;
}
let usedKeys = 0;
function paintMeter() {
  const used = Math.min(1024, usedKeys);
  $("[data-meter]").style.strokeDasharray = `${used ? Math.max(used, 4) : 0} 1024`;
  $("[data-keyno]").textContent = `Key ${Math.min(1024, used + 1).toLocaleString("en-US")}`;
}
// eight keys around the current one: spent = ash, current = ember, next = waiting
function paintKeys(after) {
  const strip = $("[data-keystrip]");
  const cur = action ? action.leaf : usedKeys;
  const first = Math.max(0, Math.min(cur - 2, 1024 - 8));
  const classes = Array.from({ length: 8 }, (_, i) => {
    const k = first + i;
    return after ? (k < cur ? "ash" : k === cur ? "burn" : k === cur + 1 ? "light" : "next") : k < cur ? "ash" : k === cur ? "cur" : "next";
  });
  if (strip.children.length !== 8 || +strip.dataset.first !== first) {
    strip.dataset.first = first;
    strip.innerHTML = classes.map((c, i) => `<i class="${c}">${first + i + 1}</i>`).join("");
  } else classes.forEach((c, i) => { strip.children[i].className = c; }); // same cells: the colours transition, ember to ash
}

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
  paintNav();
}

function paintChain(down) {
  const f = $("[data-st-fork]");
  f.textContent = fork.up ? `Test chain, block ${fork.block.toLocaleString("en-US")}` : fork.block ? "Test chain not ready" : "Test chain not running";
  f.className = fork.up ? "chip ok" : "chip bad";
}
async function start() {
  buttons();
  const data = await loadData();
  run = data.run.factory && data.run.implementation ? data.run : null; // the demo needs the factory and implementation addresses, not the list of steps
  const status = await fetch("/api/status").then((r) => r.json()).catch(() => ({ fork: { up: false } }));
  fork = status.fork;
  paintChain();

  const loaded = await loadSdk(data.manifest.sdk);
  const s = $("[data-st-sdk]");
  if (loaded.sdk && !loaded.missing.length) {
    sdk = loaded.sdk;
    s.textContent = "SDK loaded"; s.className = "chip ok";
    $("[data-missing]").classList.add("ready");
    $("[data-missing-title]").textContent = "Signing library loaded.";
    $("[data-missing-text]").textContent = "Keys are built and used in this tab, then forgotten when you close it.";
  } else {
    s.textContent = loaded.sdk ? "SDK incomplete" : "SDK not loaded"; s.className = "chip bad";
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
  const grid = $("[data-words]");
  grid.hidden = !list;
  $("[data-wtools]").hidden = !list;
  grid.classList.remove("veil");
  $("[data-toggle-words]").textContent = "Hide words";
  $("[data-toggle-words]").setAttribute("aria-pressed", "false");
  $$("li", grid).forEach((li, i) => {
    li.textContent = list ? list[i] : "";
    li.classList.remove("pop");
    if (list && !calm.matches) { li.style.setProperty("--i", i); void li.offsetWidth; li.classList.add("pop"); }
  });
}
$("[data-toggle-words]").addEventListener("click", (e) => {
  const veil = $("[data-words]").classList.toggle("veil");
  e.currentTarget.textContent = veil ? "Show words" : "Hide words";
  e.currentTarget.setAttribute("aria-pressed", String(veil));
});
const flash = (btn, text) => { const was = btn.dataset.was || (btn.dataset.was = btn.textContent); btn.textContent = text; clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = was; }, 1600); };
async function copyText(btn, text) {
  try { await navigator.clipboard.writeText(text); flash(btn, "Copied"); } catch { flash(btn, "Copy blocked"); }
}
$("[data-copy-words]").addEventListener("click", (e) => { if (words) copyText(e.currentTarget, words.join(" ")); });
$("[data-copy-addr]").addEventListener("click", (e) => { if (account) copyText(e.currentTarget, account); });

// restore: 24 numbered inputs. Typing a space moves on, pasting many words spreads them over the tiles.
const tiles = $("[data-words-in]");
for (let i = 0; i < 24; i++) {
  const li = document.createElement("li"), inp = document.createElement("input");
  inp.setAttribute("aria-label", `Word ${i + 1}`); inp.autocomplete = "off"; inp.autocapitalize = "off"; inp.spellcheck = false; inp.dataset.n = i;
  li.append(inp); tiles.append(li);
}
const tileInputs = () => $$("input", tiles);
function spread(list, from = 0) {
  const inputs = tileInputs();
  list.slice(0, 24 - from).forEach((w, k) => { inputs[from + k].value = w; });
  countTiles();
  inputs[Math.min(23, from + list.length)]?.focus();
}
function countTiles() {
  const filled = tileInputs().filter((el) => el.value.trim());
  tileInputs().forEach((el) => el.parentElement.classList.toggle("filled", !!el.value.trim()));
  $("[data-restore-count]").textContent = `${filled.length} of 24`;
}
tiles.addEventListener("input", (e) => {
  const el = e.target, parts = el.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (/\s/.test(el.value) && parts.length) { el.value = parts[0]; if (parts.length > 1) spread(parts.slice(1), +el.dataset.n + 1); else tileInputs()[+el.dataset.n + 1]?.focus(); }
  countTiles();
});
tiles.addEventListener("keydown", (e) => {
  const i = +e.target.dataset.n;
  if (e.key === "Enter") { e.preventDefault(); tileInputs()[i + 1]?.focus(); }
  if (e.key === "Backspace" && !e.target.value) tileInputs()[i - 1]?.focus();
});
$("#restore").addEventListener("input", (e) => {
  const list = e.target.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  tileInputs().forEach((el, i) => { el.value = list[i] || ""; });
  countTiles();
});

async function build(list) {
  msg("seed", "Building 1,024 one-time keys. This takes a moment.");
  $("[data-step='seed']").classList.add("is-busy");
  await new Promise((t) => setTimeout(t, 30));
  seed = await sdk.wordsToSeed(list);
  tree = await sdk.buildTree(seed);
  words = list;
  account = null; deployed = false; action = null; signed = null; relayed = false;
  $("[data-root]").textContent = tree.root;
  usedKeys = 0; ringCycle = 0; ringTo(0, 0);
  if (run?.factory) {
    account = await sdk.predictAccount(run.factory, run.implementation, tree);
    $("[data-address]").textContent = account;
    $("[data-ident]").innerHTML = identicon(account);
    await refreshAccount();
  } else {
    $("[data-address]").textContent = "needs the factory address from a fork run";
    $("[data-deployed]").textContent = "no fork run on this server yet";
  }
  $("[data-step='seed']").classList.remove("is-busy");
  msg("seed", "Tree built. Your account is ready.");
  paintMeter();
  reach = 2; // with a tree you can review an action even before the account is created on the chain
  rail("account");
  buttons();
}

async function refreshAccount() {
  if (!account || !fork.up) { $("[data-deployed]").textContent = "test chain not running"; return; }
  let factoryCode, code, bal;
  try {
    factoryCode = await rpc("eth_getCode", [run.factory, "latest"]);
    if (factoryCode !== "0x") [code, bal] = await Promise.all([rpc("eth_getCode", [account, "latest"]), rpc("eth_getBalance", [account, "latest"])]);
  } catch (e) {
    // the words and the address are fine; only the chain read failed. Say so, keep going.
    $("[data-deployed]").textContent = "test chain cannot read it right now";
    fork.up = false; paintChain();
    retries.account = async () => { const st = await fetch("/api/status").then((r) => r.json()).catch(() => null); if (st?.fork) fork = st.fork; await refreshAccount(); paintChain(); buttons(); };
    msg("account", friendly(e), true);
    return;
  }
  if (factoryCode === "0x") { $("[data-deployed]").textContent = "contracts are missing on this test chain"; fork.up = false; paintChain(); return; }
  if ($("[data-note='account']").classList.contains("err")) msg("account", "");
  deployed = code !== "0x";
  const eth = Number(BigInt(bal) / 10n ** 12n) / 1e6;
  $("[data-deployed]").textContent = `${deployed ? "created on the test chain" : "not created yet"}, ${eth} ETH`;
  usedKeys = 0;
  if (deployed) {
    usedKeys = await nextFreeLeaf();
    $("[data-keys]").textContent = `${(1024 - usedKeys).toLocaleString("en-US")} of 1,024`;
  }
  paintMeter();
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
  $("[data-restore]").hidden = true;
  $("[data-restore-toggle]").setAttribute("aria-expanded", "false");
  $("[data-restore-toggle]").classList.remove("on"); $("[data-new]").classList.add("on");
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
  e.currentTarget.classList.toggle("on", !box.hidden);
  $("[data-new]").classList.toggle("on", box.hidden);
  if (!box.hidden) { showWords(null); $("[data-check]").hidden = true; tileInputs()[0].focus(); }
});
$("[data-restore-go]").addEventListener("click", guard("seed", async () => {
  const typed = tileInputs().map((el) => el.value.trim().toLowerCase()).filter(Boolean);
  const list = typed.length ? typed : $("#restore").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (list.length !== 24) return msg("seed", `That is ${list.length} words. It needs 24.`, true);
  await build(list);
  showWords(list);
  $("#restore").value = ""; tileInputs().forEach((el) => { el.value = ""; }); countTiles();
  $("[data-restore]").hidden = true;
  $("[data-restore-toggle]").setAttribute("aria-expanded", "false");
  $("[data-restore-toggle]").classList.remove("on");
  $("[data-check]").hidden = true;
}));

// ---------------------------------------------------------------- 2. account
$("[data-create]").addEventListener("click", guard("account", async () => {
  const tx = await sdk.encodeCreate(run.factory, tree);
  const r = await post("/api/relay", { to: tx.to, data: tx.data });
  if (r.status !== 1) throw new Error("The factory refused: " + r.hash);
  await refreshAccount();
  msg("account", `Created on the test chain. Gas ${r.gasUsed.toLocaleString("en-US")}, tx ${short(r.hash)}.`);
  buttons();
}));
$("[data-fund]").addEventListener("click", guard("account", async () => {
  await post("/api/faucet", { address: account });
  await refreshAccount();
  msg("account", "Balance set to 1 ETH on the local test chain.");
}));

// ---------------------------------------------------------------- 3. action
const data0 = () => "Plain transfer, no data";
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
  $("[data-receipt]").classList.remove("signed"); $("[data-r-state]").textContent = "not signed";
  const d = await sdk.describe({ to, value, data: "0x" });
  $("[data-d-title]").textContent = d.title;
  const eth = $("#amount").value.trim().replace(/^0+(?=\d)/, "");
  const rows = [
    ["To", to], ["Amount", `${eth} ETH`], ["Call", data0(to)], ["Nonce", String(n)],
    ["Network", `Robinhood Chain test chain, ${CHAIN_ID}`], ["From account", account || "unknown"],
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
  paintKeys();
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
  $("[data-receipt]").classList.add("signed"); $("[data-r-state]").textContent = "signed";
  paintKeys(true);
  burnRing();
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
const tl = (k, state, text) => { const li = $(`[data-tl="${k}"]`); li.className = state || ""; if (text != null) $(`[data-tl-${k}]`).textContent = text; };
const pause = (ms) => (calm.matches ? Promise.resolve() : new Promise((t) => setTimeout(t, ms)));
$("[data-relay]").addEventListener("click", guard("relay", async () => {
  if (!deployed) throw new Error("Create the account on the test chain first.");
  tl("sent", "now", "sending"); tl("in", "", "waiting"); tl("ret", "", "waiting");
  let r;
  try { r = await sendSigned(); } catch (e) { tl("sent", "bad", "failed"); throw e; }
  tl("sent", "ok", short(r.hash)); tl("in", "now", "waiting for a block");
  await pause(450);
  if (r.status !== 1) { tl("in", "bad", "refused"); throw new Error(`The contract refused it. Tx ${short(r.hash)}.`); }
  const rc = await rpc("eth_getTransactionReceipt", [r.hash]).catch(() => null);
  const block = rc?.blockNumber ? Number(BigInt(rc.blockNumber)) : null;
  tl("in", "ok", block ? `block ${block.toLocaleString("en-US")}` : "included");
  await pause(450);
  relayed = true;
  tl("ret", "now", "retiring");
  await refreshAccount();
  tl("ret", "ok", `key ${action.leaf + 1} retired`);
  $("[data-tx-hash]").textContent = r.hash;
  $("[data-tx-gas]").textContent = r.gasUsed.toLocaleString("en-US");
  $("[data-tx-block]").textContent = block ? block.toLocaleString("en-US") : "not read";
  $("[data-tx]").hidden = false;
  msg("relay", `Accepted. Gas ${r.gasUsed.toLocaleString("en-US")}, test chain tx ${r.hash}.`);
  confetti();
  buttons();
}));
$("[data-replay]").addEventListener("click", guard("relay", async () => {
  let r;
  try { r = await sendSigned(); } catch (e) { return msg("relay", `Refused, as it should be: ${e.message}`); }
  msg("relay", r.status === 1 ? "The replay was accepted. That is a bug: report it." : `Refused, as it should be. Test chain tx ${short(r.hash)} reverted.`, r.status === 1);
}));

// ring fragments burst from the "Key retired" row. Reduced motion: nothing moves.
function confetti() {
  if (calm.matches) return;
  const cv = $("[data-confetti]"), host = cv.parentElement.closest(".dv-stage") || cv.parentElement;
  const dpr = Math.min(devicePixelRatio || 1, 1.5), W = host.clientWidth, H = host.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext("2d");
  g.scale(dpr, dpr);
  const o = $("[data-tl='ret'] i").getBoundingClientRect(), hb = host.getBoundingClientRect();
  const ox = o.left - hb.left + o.width / 2, oy = o.top - hb.top + o.height / 2;
  const cols = ["#ff5a1f", "#f6c48e", "#e7a3c0", "#8f68c9", "#fff1e2", "#ff5a1f"];
  const bits = Array.from({ length: 34 }, (_, i) => {
    const a = (Math.PI * 2 * i) / 34 + Math.random() * 0.5, v = 120 + Math.random() * 260;
    return { x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, r: 3 + Math.random() * 5, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 9, c: cols[i % cols.length] };
  });
  const t0 = performance.now();
  let last = t0;
  const frame = (now) => {
    const dt = Math.min(0.04, (now - last) / 1000), age = (now - t0) / 1400;
    last = now;
    g.clearRect(0, 0, W, H);
    for (const b of bits) {
      b.vy += 620 * dt; b.vx *= 0.985; b.x += b.vx * dt; b.y += b.vy * dt; b.rot += b.vr * dt;
      g.save(); g.translate(b.x, b.y); g.rotate(b.rot); g.globalAlpha = Math.max(0, 1 - age * age);
      g.fillStyle = b.c; g.beginPath();
      for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2; g.lineTo(Math.cos(a) * b.r * (k % 2 ? 0.7 : 1.5), Math.sin(a) * b.r * (k % 2 ? 0.7 : 0.8)); }
      g.closePath(); g.fill(); g.restore();
    }
    if (age < 1) requestAnimationFrame(frame); else g.clearRect(0, 0, W, H);
  };
  requestAnimationFrame(frame);
}

paintNav();
paintKeys();
// the ring is decoration: it starts after the page is interactive, so it never counts against load
addEventListener("load", () => setTimeout(() => (window.requestIdleCallback || ((f) => f()))(() => startRing()), 1500), { once: true });
start();
