// Sign: the refusal screen. A refusal is a feature, so it is drawn as carefully as the success path.
import { h, icon } from "../dom.js";
import { btn, em } from "../kit.js";
import { findAccount, sameHex } from "../logic.js";
import * as state from "../state.js";
import { buildStep } from "./build-step.js";

const TITLES = {
  STALE_NONCE: "Older than what this computer already signed",
  ROOT_MISMATCH: "This account moved to a new tree",
  UNKNOWN_ACCOUNT: "Not an account on this computer",
  EXPIRED: "This request has expired",
  KEYS_RESERVED: "Time to rotate",
  TREE_EXHAUSTED: "Every key in this tree is used",
  BAD_REQUEST: "This request cannot be read",
  NO_ACTION: "Nothing to sign yet",
};

export function refusalView(r, api) {
  const slot = h("div", { class: "refusal-actions" });
  const draw = () => {
    slot.replaceChildren(...[
      btn({ label: "Try another request", variant: "primary", id: "refusal-again", onClick: () => api.reset() }),
      r.offer === "rotate" ? btn({ label: "Rotate keys", ic: "refresh", variant: "ghost", onClick: () => api.ctx.go("accounts") }) : null,
      r.code === "ROOT_MISMATCH" ? btn({ label: "Look in newer trees", ic: "key", variant: "ghost", id: "look-ahead", onClick: () => lookAhead() }) : null].filter(Boolean));
  };
  function lookAhead() {
    const request = api.flowRequest();
    const found = findAccount(state.accounts(), request, state.addressOf);
    if (!found) return;
    slot.replaceChildren(buildStep({
      title: [h("span", {}, "Looking in "), em("newer"), " trees."],
      lede: "Building up to three more trees from your seed to find the one this request names.",
      run: async (p) => {
        for (let k = 0; k < 3; k++) {
          const t = await state.prepareRotation(found.account.index, p);
          if (sameHex(t.root, request.root)) return t.engine;
        }
        throw new Error("None of the next three trees of this seed has that root. The request may belong to another seed.");
      },
      doneLabel: "Check the request again",
      onDone: () => api.accept(request),
    }));
  }
  draw();
  return h("section", { class: "refusal", role: "alert", "aria-labelledby": "refusal-title" },
    h("div", { class: "refusal-ic" }, icon("warn", 26)),
    h("div", { class: "refusal-body" },
      h("h2", { class: "refusal-title", id: "refusal-title" }, TITLES[r.code] ?? "Cannot sign this"),
      h("p", { class: "refusal-msg selectable", id: "refusal-msg" }, r.message),
      h("p", { class: "fine" }, "Nothing was signed and no key was used."),
      slot));
}
