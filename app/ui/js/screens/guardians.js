// Guardians: three people who can start a recovery (2 of 3, 7-day wait), and cancelling a recovery you did not ask for.
import { h, fmtUtc } from "../dom.js";
import { btn, em, pageHeader, segmented, addrChip } from "../kit.js";
import { guardiansForm, cancelForm } from "../forms.js";
import { lastOfKind } from "../logic.js";
import { session } from "../state.js";
import * as state from "../state.js";

let tab = "set";

export function guardiansScreen(root, ctx) {
  const last = state.accounts().map((a) => lastOfKind(a.ledger.history, "guardians")).filter(Boolean).sort((a, b) => b.at - a.at)[0] ?? null;
  const slot = h("div", {});
  let form;
  const cta = btn({ label: "Prepare", variant: "primary", size: "lg", ic: "arrow", id: "guardians-prepare", onClick: () => {
    const action = form.getAction();
    if (!action) return;
    session.pendingAction = { action };
    ctx.go("sign");
  } });
  const draw = () => {
    form = tab === "set" ? guardiansForm({ defaults: last?.detail?.guardians?.every((g) => /^0x0+$/.test(g)) ? [] : last?.detail?.guardians ?? [] }) : cancelForm();
    slot.replaceChildren(form.el);
    cta.querySelector("span").textContent = tab === "set" ? "Prepare the guardians" : "Prepare the cancellation";
  };
  const tabs = segmented({ label: "Guardian actions", value: tab, items: [{ id: "set", label: "Set guardians" }, { id: "cancel", label: "Cancel a recovery" }], onChange: (id) => { tab = id; draw(); } });

  root.append(h("div", { class: "page" },
    pageHeader({ title: ["Your way ", em("back"), "."], sub: "If you lose your seed, two of three people you trust can start a recovery. It waits seven days, and you can stop it any day with one signature." }),
    h("div", { class: "two-col" },
      h("section", { class: "panel" }, tabs, h("div", { style: { height: "20px" } }), slot,
        h("div", { class: "row", style: { "justify-content": "flex-end", "margin-top": "22px" } }, cta),
        last ? h("p", { class: "fine" }, `Last set from this computer on ${fmtUtc(last.at)}.`) : null),
      h("aside", { class: "stack" }, diagram(), lastPanel(last)))));
  draw();
}

function node(label, lit) {
  return h("div", { class: `g-node${lit ? " lit" : ""}` }, h("span", { class: "g-dot" }), h("span", { class: "g-label" }, label));
}

function diagram() {
  return h("section", { class: "panel recovery", "aria-labelledby": "rec-h" },
    h("h3", { class: "panel-title", id: "rec-h" }, "How a recovery runs"),
    h("div", { class: "g-row" }, node("Guardian 1", true), node("Guardian 2", true), node("Guardian 3", false)),
    h("p", { class: "g-cap" }, h("strong", {}, "2 of 3"), " start a recovery."),
    h("div", { class: "g-days", role: "img", "aria-label": "A seven day wait" }, [1, 2, 3, 4, 5, 6, 7].map((d) => h("div", { class: `d${d === 7 ? " last" : ""}` }, h("i", {}), h("span", {}, String(d))))),
    h("p", { class: "g-cap" }, h("strong", {}, "7-day wait."), " Any valid one-time signature from you cancels it."),
    h("p", { class: "fine" }, "Day 8: the guardians finish it and the account moves to a new key tree."));
}

function lastPanel(last) {
  const gs = last?.detail?.guardians;
  return h("section", { class: "panel", "aria-labelledby": "lg-h" },
    h("h3", { class: "panel-title", id: "lg-h" }, "Set from this computer"),
    gs && !gs.every((g) => /^0x0+$/.test(g))
      ? h("ul", { class: "ledger" }, gs.map((g, i) => h("li", {}, h("span", { class: "l-title" }, `Guardian ${i + 1}`), h("span", { class: "l-meta" }, addrChip(g)))))
      : h("p", { class: "empty-text" }, gs ? "Guardians were turned off." : "No guardians set from here yet. Without them, a lost seed cannot be recovered."));
}
