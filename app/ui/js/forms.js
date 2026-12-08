// Action forms: each returns { el, getAction() }. getAction() validates, marks the fields, and returns an SDK Action
// or null. Used by the Sign screen (compose step), Agents and Guardians.
import * as S from "./sdk.js";
import { h, icon } from "./dom.js";
import { btn, field, input, select, notice } from "./kit.js";
import { isAddress } from "./logic.js";

export const GAS_EXECUTE = 200_000n;
export const GAS_PER_BATCH_CALL = 150_000n;
const ZERO = "0x0000000000000000000000000000000000000000";

const tokenOptions = (withEth) => [
  ...(withEth ? [{ value: "ETH", label: "ETH" }] : []),
  ...S.TOKENS.map((t) => ({ value: t.address, label: `${t.symbol}  ${t.name}` })),
];
const decimalsOf = (v) => (v === "ETH" ? 18 : S.tokenByAddress(v)?.decimals ?? 18);
const symbolOf = (v) => (v === "ETH" ? "ETH" : S.tokenByAddress(v)?.symbol ?? "tokens");

/** Address input with EIP-55 checking: all-lowercase is accepted, mixed case must carry a valid checksum. */
function addressField(label, { hint, placeholder = "0x..." } = {}) {
  const control = input({ mono: true, placeholder, spellcheck: false });
  const f = field({ label, hint, control });
  const read = () => {
    const v = control.value.trim();
    if (!isAddress(v)) { f.setError("Enter a full address: 0x and 40 hex characters."); return null; }
    const mixed = v.slice(2) !== v.slice(2).toLowerCase() && v.slice(2) !== v.slice(2).toUpperCase();
    if (mixed && S.checksumAddress(v) !== v) { f.setError("The capital letters do not match: the address was mistyped or damaged."); return null; }
    f.setError("");
    return v.toLowerCase();
  };
  return { el: f, read, control };
}

function amountField(label, decimals = () => 18) {
  const control = input({ mono: true, placeholder: "0.0", inputmode: "decimal" });
  const f = field({ label, control });
  const read = () => {
    try {
      const v = S.parseUnits(control.value.replace(/,/g, ""), decimals());
      if (v <= 0n) throw new Error("Enter an amount above zero.");
      f.setError("");
      return v;
    } catch (e) {
      f.setError(/too many decimals/.test(e.message) ? "Too many decimal places for this token." : /above zero/.test(e.message) ? e.message : "Enter a plain number, like 0.25.");
      return null;
    }
  };
  return { el: f, read, control };
}

function sendCall(withToken) {
  const token = withToken ? select({ options: tokenOptions(false), value: S.TOKENS.find((t) => t.symbol === "USDG")?.address }) : null;
  const to = addressField("Send to", { hint: "Check it twice. Sign Once cannot undo a send." });
  const amt = amountField(withToken ? "Amount" : "Amount in ETH", () => (token ? decimalsOf(token.value) : 18));
  const tokenField = token ? field({ label: "Token", control: token }) : null;
  const call = () => {
    const a = to.read(), v = amt.read();
    if (!a || v === null) return null;
    if (!token) return { target: a, value: v, data: "0x" };
    return { target: token.value, value: 0n, data: S.erc20TransferData(a, v) };
  };
  return { els: [tokenField, to.el, amt.el], call };
}

export function sendForm(kind) {
  const c = sendCall(kind === "token");
  return { el: h("div", { class: "stack" }, ...c.els), getAction() { const x = c.call(); return x && { kind: "execute", ...x, gasLimit: GAS_EXECUTE }; } };
}

export function batchForm() {
  const rows = h("div", { class: "stack" });
  const calls = [];
  const err = h("p", { class: "field-error", role: "alert" });
  err.hidden = true;
  function add() {
    const typeSel = select({ options: [{ value: "eth", label: "Send ETH" }, { value: "token", label: "Send a token" }], value: "eth" });
    const holder = h("div", { class: "stack" });
    const entry = { sel: typeSel, c: sendCall(false) };
    const swap = () => { entry.c = sendCall(typeSel.value === "token"); holder.replaceChildren(...entry.c.els.filter(Boolean)); };
    typeSel.addEventListener("change", swap);
    swap();
    const row = h("fieldset", { class: "batch-row" },
      h("legend", {}, `Call ${calls.length + 1}`),
      h("div", { class: "batch-head" }, field({ label: "Type", control: typeSel }), h("button", { class: "icon-btn", type: "button", "aria-label": "Remove this call", onClick: () => { calls.splice(calls.indexOf(entry), 1); row.remove(); [...rows.children].forEach((r, i) => (r.querySelector("legend").textContent = `Call ${i + 1}`)); } }, icon("trash", 16))),
      holder);
    entry.row = row;
    calls.push(entry);
    rows.append(row);
  }
  add();
  add();
  return {
    el: h("div", { class: "stack" }, notice("info", "All calls run together, or none of them do."), rows, btn({ label: "Add another call", ic: "plus", variant: "ghost", onClick: add, id: "batch-add" }), err),
    getAction() {
      const built = calls.map((e) => e.c.call());
      if (built.some((x) => !x)) return null;
      if (built.length < 2) { err.hidden = false; err.textContent = "A batch needs at least two calls. For one call, use a single send."; return null; }
      err.hidden = true;
      return { kind: "batch", calls: built, gasLimit: GAS_EXECUTE + GAS_PER_BATCH_CALL * BigInt(built.length - 1) };
    },
  };
}

const todayPlus = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

export function grantForm({ defaults = {} } = {}) {
  const agent = addressField("Agent key", { hint: "The agent's own address. It spends with its normal key, inside the limits below." });
  const token = select({ options: tokenOptions(true), value: defaults.token ?? "ETH" });
  const cap = amountField("Daily cap", () => decimalsOf(token.value));
  const end = input({ type: "date", value: todayPlus(30) });
  const endField = field({ label: "Ends on (UTC)", hint: "The allowance stops at the end of this day.", control: end });
  const payeeRows = h("div", { class: "stack-sm" });
  const payees = [];
  const payeeErr = h("p", { class: "field-error", role: "alert" });
  payeeErr.hidden = true;
  function addPayee() {
    const p = addressField(`Payee ${payees.length + 1}`);
    payees.push(p);
    payeeRows.append(p.el);
  }
  addPayee();
  const capHint = h("span", { class: "unit mono" }, symbolOf(token.value));
  token.addEventListener("change", () => { capHint.textContent = symbolOf(token.value); });
  return {
    el: h("div", { class: "stack" },
      agent.el,
      h("div", { class: "row" }, field({ label: "Token", control: token }), h("div", { class: "field grow" }, h("div", { class: "unit-wrap" }, cap.el, capHint))),
      endField,
      h("div", { class: "stack-sm" }, h("span", { class: "field-label" }, "Who the agent may pay"), payeeRows, payeeErr,
        btn({ label: "Add a payee", ic: "plus", variant: "quiet", size: "sm", onClick: addPayee, id: "payee-add" }))),
    getAction() {
      const a = agent.read(), c = cap.read();
      const day = /^\d{4}-\d{2}-\d{2}$/.test(end.value) ? Date.parse(end.value + "T23:59:59Z") / 1000 : NaN;
      endField.setError(Number.isFinite(day) && day * 1000 > Date.now() ? "" : "Choose a day in the future.");
      const ps = payees.map((p) => p.read());
      const bad = ps.some((x) => !x);
      payeeErr.hidden = !(ps.length && new Set(ps).size !== ps.length);
      payeeErr.textContent = payeeErr.hidden ? "" : "Each payee can be listed once.";
      if (!a || c === null || !Number.isFinite(day) || day * 1000 <= Date.now() || bad || !payeeErr.hidden) return null;
      return { kind: "grant", agent: a, token: token.value === "ETH" ? S.ETH : token.value, dailyCap: c, endTime: BigInt(day), payees: ps };
    },
  };
}

export function revokeForm({ defaults = {} } = {}) {
  const agent = addressField("Agent key");
  if (defaults.agent) agent.control.value = defaults.agent;
  const token = select({ options: tokenOptions(true), value: defaults.token ? (defaults.token === S.ETH ? "ETH" : defaults.token) : "ETH" });
  return {
    el: h("div", { class: "stack" }, agent.el, field({ label: "Token of the allowance", control: token })),
    getAction() { const a = agent.read(); return a && { kind: "revoke", agent: a, token: token.value === "ETH" ? S.ETH : token.value }; },
  };
}

export function guardiansForm({ defaults = [] } = {}) {
  const gs = [0, 1, 2].map((i) => { const g = addressField(`Guardian ${i + 1}`); if (defaults[i]) g.control.value = defaults[i]; return g; });
  const off = h("input", { type: "checkbox", id: "guardians-off" });
  off.addEventListener("change", () => gs.forEach((g) => { g.control.disabled = off.checked; }));
  const err = h("p", { class: "field-error", role: "alert" });
  err.hidden = true;
  return {
    el: h("div", { class: "stack" }, ...gs.map((g) => g.el), err,
      h("label", { class: "check", for: "guardians-off" }, off, h("span", {}, "Turn guardians off. A lost seed then cannot be recovered."))),
    getAction() {
      if (off.checked) return { kind: "guardians", guardians: [ZERO, ZERO, ZERO] };
      const vals = gs.map((g) => g.read());
      if (vals.some((v) => !v)) return null;
      if (new Set(vals).size !== 3) { err.hidden = false; err.textContent = "The three guardians must be three different addresses."; return null; }
      if (vals.includes(ZERO)) { err.hidden = false; err.textContent = "The zero address cannot be a guardian."; return null; }
      err.hidden = true;
      return { kind: "guardians", guardians: vals };
    },
  };
}

export function cancelForm() {
  return { el: notice("info", "This cancels a guardian recovery that someone started. Use it if you did not ask for one. Any valid one-time signature from you stops it during the 7-day wait."), getAction: () => ({ kind: "cancel" }) };
}

export const COMPOSE_KINDS = [
  { id: "eth", label: "Send ETH" },
  { id: "token", label: "Send a token" },
  { id: "batch", label: "Batch" },
  { id: "grant", label: "Agent allowance" },
  { id: "revoke", label: "Stop an agent" },
  { id: "guardians", label: "Guardians" },
  { id: "cancel", label: "Cancel recovery" },
];

export function formForKind(kind) {
  switch (kind) {
    case "eth": return sendForm("eth");
    case "token": return sendForm("token");
    case "batch": return batchForm();
    case "grant": return grantForm();
    case "revoke": return revokeForm();
    case "guardians": return guardiansForm();
    default: return cancelForm();
  }
}
