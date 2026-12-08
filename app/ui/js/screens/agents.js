// Agents: grant or stop a capped allowance. This screen only composes the action; Sign checks and signs it.
import * as S from "../sdk.js";
import { h, icon, fmtUtc } from "../dom.js";
import { btn, em, pageHeader, segmented, emptyState, addrChip } from "../kit.js";
import { grantForm, revokeForm } from "../forms.js";
import { activeAllowances } from "../logic.js";
import { session } from "../state.js";
import * as state from "../state.js";

let tab = "grant";
let revokeDefaults = {};

export function agentsScreen(root, ctx) {
  const formSlot = h("div", {});
  let form;
  const draw = () => {
    form = tab === "grant" ? grantForm() : revokeForm({ defaults: revokeDefaults });
    formSlot.replaceChildren(form.el);
    cta.querySelector("span").textContent = tab === "grant" ? "Prepare the allowance" : "Prepare the stop";
  };
  const cta = btn({ label: "Prepare", variant: "primary", size: "lg", ic: "arrow", id: "agents-prepare", onClick: () => {
    const action = form.getAction();
    if (!action) return;
    session.pendingAction = { action };
    ctx.go("sign");
  } });
  const tabs = segmented({ label: "Agent actions", value: tab, items: [{ id: "grant", label: "Give an allowance" }, { id: "revoke", label: "Stop an agent" }], onChange: (id) => { tab = id; revokeDefaults = {}; draw(); } });

  root.append(h("div", { class: "page" },
    pageHeader({ title: ["Hand an agent a ", em("budget"), "."], sub: "An allowance lets a program pay for things from this account without ever holding your key. It has a daily cap, an end date and a list of who it may pay." }),
    h("div", { class: "two-col" },
      h("section", { class: "panel" }, tabs, h("div", { style: { height: "20px" } }), formSlot,
        h("div", { class: "row", style: { "justify-content": "flex-end", "margin-top": "22px" } }, cta),
        h("p", { class: "fine", style: { "text-align": "right" } }, "Nothing is signed yet. The next screen asks for a request, then shows the allowance in plain words.")),
      h("aside", { class: "stack" }, activePanel(ctx, (a) => { tab = "revoke"; revokeDefaults = a; ctx.rerender(); }), howPanel()))));
  draw();
}

function describeRow(r) {
  const d = r.detail;
  const tok = d.token.toLowerCase() === S.ETH ? { symbol: "ETH", decimals: 18 } : S.tokenByAddress(d.token) ?? { symbol: "tokens", decimals: 0 };
  return { cap: `${S.formatUnits(BigInt(d.dailyCap), tok.decimals)} ${tok.symbol}`, end: d.endTime * 1000 };
}

function activePanel(ctx, onStop) {
  const rows = state.accounts().flatMap((a) => activeAllowances(a.ledger.history).map((r) => ({ r, a })));
  return h("section", { class: "panel", "aria-labelledby": "allow-h" },
    h("h3", { class: "panel-title", id: "allow-h" }, "Signed from this computer"),
    rows.length
      ? h("ul", { class: "ledger", id: "allowances" }, rows.map(({ r }) => {
        const x = describeRow(r), now = Date.now();
        const pct = Math.max(0, Math.min(1, (now - r.at) / Math.max(1, x.end - r.at)));
        const ended = x.end < now;
        return h("li", { class: "allow" },
          h("span", { class: "l-title" }, `${x.cap} a day`),
          h("span", { class: "l-time" }, ended ? "ended" : `ends ${fmtUtc(x.end).slice(0, 10)}`),
          h("span", { class: "l-meta" }, addrChip(r.detail.agent)),
          h("div", { class: "timebar", role: "img", "aria-label": `${Math.round(pct * 100)} percent of the allowance period has passed` }, h("i", { style: { transform: `scaleX(${pct})` } })),
          h("div", { class: "allow-actions" }, btn({ label: "Stop this agent", variant: "quiet", size: "sm", onClick: () => onStop({ agent: r.detail.agent, token: r.detail.token }) })));
      }))
      : emptyState({ title: "No allowances yet.", text: "When you sign one it is listed here, with the time left on it. The cap is enforced by the contract, not by this app." }));
}

function howPanel() {
  return h("section", { class: "panel", "aria-labelledby": "how-allow" },
    h("h3", { class: "panel-title", id: "how-allow" }, "How it stays safe"),
    h("ol", { class: "how small" },
      h("li", {}, "You sign the allowance once, here, offline."),
      h("li", {}, "The agent pays with its own ordinary key, inside the cap and only to the listed payees."),
      h("li", {}, "One signature from you stops it at any time. After the end date it stops by itself.")));
}
