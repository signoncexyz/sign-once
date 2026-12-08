// Sign, step 2: compose (when the request carries no action) and review (the action in plain words + every check).
import * as S from "../sdk.js";
import { h, icon } from "../dom.js";
import { btn, field, input, kv, notice } from "../kit.js";
import { holdButton } from "../hold.js";
import { Refusal } from "../logic.js";
import { plan, previewDigest } from "../signing.js";
import { formForKind, COMPOSE_KINDS } from "../forms.js";
import { refusalView } from "./sign-refusal.js";

const checkIcon = { ok: ["check", "ok"], warn: ["warn", "warn"], bad: ["x", "bad"] };

export function composeView(api, flow) {
  let kind = flow.composeKind ?? "eth";
  let form = formForKind(kind);
  const formSlot = h("div", { class: "compose-form" });
  const err = h("p", { class: "field-error", role: "alert" });
  err.hidden = true;
  const list = h("div", { class: "kinds", role: "group", "aria-label": "What to sign" });
  const draw = () => {
    formSlot.replaceChildren(form.el);
    [...list.children].forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.id === kind)));
  };
  COMPOSE_KINDS.forEach((k) => list.append(h("button", { class: "kind", type: "button", data: { id: k.id }, "aria-pressed": String(k.id === kind), onClick: () => { kind = k.id; flow.composeKind = k.id; form = formForKind(kind); draw(); } }, k.label)));
  draw();
  const review = btn({ label: "Review", variant: "primary", size: "lg", ic: "arrow", id: "compose-review", onClick: () => {
    const action = form.getAction();
    if (!action) return;
    flow.action = action;
    try { plan(flow.request, action); } catch (e) { if (e instanceof Refusal) return api.refuse(e); throw e; }
    flow.composing = false;
    api.draw();
  } });
  return h("div", { class: "compose" },
    h("aside", { class: "compose-kinds" }, h("h3", { class: "panel-title" }, "What should it sign?"), h("p", { class: "fine" }, "This request carries no action yet. Choose one."), list),
    h("section", { class: "panel compose-panel" }, formSlot, err, h("div", { class: "row", style: { "justify-content": "flex-end", "margin-top": "20px" } }, btn({ label: "Start over", variant: "quiet", onClick: () => api.reset() }), review)));
}

export function reviewView(api, flow) {
  const action = flow.request.action ?? flow.action;
  let p;
  try { p = plan(flow.request, action); } catch (e) { if (e instanceof Refusal) { flow.refusal = e; return refusalView(e, api); } throw e; }
  const d = S.describeAction(action);
  const code = previewDigest(flow.request, action, p.leaf).slice(2, 10).toUpperCase();
  const danger = !d.known || d.warnings.length > 0;

  const typed = input({ mono: true, placeholder: "SIGN", autocomplete: "off" });
  typed.id = "sign-typed";
  const hold = holdButton({ label: "Hold to sign", ms: 1100, disabled: danger, onConfirm: () => { flow.step = 2; api.draw(); } });
  hold.id = "hold-sign";
  typed.addEventListener("input", () => { hold.disabled = typed.value.trim().toUpperCase() !== "SIGN"; });

  const warnings = [...d.warnings.map((w) => notice(d.known ? "warn" : "danger", w)), ...p.warnings.map((w) => notice("warn", w))];
  const decoded = h("section", { class: `panel decoded${d.known ? "" : " unknown"}`, "aria-labelledby": "decoded-title" },
    h("div", { class: "decoded-top" }, h("span", { class: "section-label" }, "You are about to sign"), h("span", { class: "chip" }, `Check code ${code}`)),
    h("h2", { class: "decoded-title", id: "decoded-title" }, d.title),
    d.lines.length ? kv(d.lines.map((l) => [l.label, l.value])) : null,
    warnings.length ? h("div", { class: "stack-sm", style: { margin: "18px 0 0" } }, ...warnings) : null,
    h("div", { class: "confirm" },
      danger ? field({ label: "Type SIGN to unlock the button", hint: d.known ? "There are warnings above. Read them first." : "Sign Once cannot explain this call. Only continue if you built it yourself.", control: typed }) : null,
      hold,
      h("p", { class: "fine", style: { margin: "-4px 0 0", "text-align": "center" } }, "Hold for about a second. Let go early and nothing is signed."),
      h("div", { class: "row", style: { "justify-content": "space-between", "margin-top": "4px" } },
        btn({ label: "Start over", variant: "quiet", onClick: () => api.reset() }),
        flow.action && !flow.request.action ? btn({ label: "Change the action", variant: "quiet", onClick: () => { flow.composing = true; api.draw(); } }) : null)));

  const checks = h("section", { class: "panel checks", "aria-labelledby": "checks-h" },
    h("h3", { class: "panel-title", id: "checks-h" }, "What this computer checked"),
    h("ul", { class: "check-list" }, p.checks.map((c) => { const [ic, cls] = checkIcon[c.state]; return h("li", { class: `ck ${cls}` }, h("span", { class: "ck-ic" }, icon(ic, 14)), h("div", {}, h("span", { class: "ck-l" }, c.label), h("span", { class: "ck-v mono selectable" }, c.value))); })),
    h("p", { class: "fine" }, `Key #${p.leaf} will be burned before the signature leaves this screen.`));
  return h("div", { class: "review" }, decoded, checks);
}
