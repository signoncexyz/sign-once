// Sign, steps 3 and 4: the signing progress (67 chains) and the hand-out (animated QR, saved file).
import { h, icon, toast, sleep, prefersReducedMotion } from "../dom.js";
import { btn, kv, notice } from "../kit.js";
import { qrPlayer } from "../qrplayer.js";
import { Refusal } from "../logic.js";
import { signNow, signedFileName, signedFileBytes, signedFrames } from "../signing.js";
import { saveFile } from "../platform.js";
import { session } from "../state.js";

export function signingView(api, flow) {
  const action = flow.request.action ?? flow.action;
  const bars = Array.from({ length: 67 }, () => h("i", {}));
  const status = h("p", { class: "signing-status mono", "aria-live": "polite" }, "Burning the key, then signing...");
  const verify = h("p", { class: "signing-verify" }, h("span", { class: "dim" }, "Verify against the tree root"));
  const view = h("section", { class: "panel signing", "aria-label": "Signing" },
    h("div", { class: "signing-top" }, h("span", { class: "section-label" }, "67 chains, one digit each"), status),
    h("div", { class: "chains", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "67", "aria-valuenow": "0", "aria-label": "Chains signed" }, bars),
    verify);
  const prog = view.querySelector(".chains");

  // One confirmation, one signing job. If the screen is drawn again while it runs, it re-attaches instead of signing twice.
  flow.job ??= (() => { const digits = []; return signNow(flow.request, action, (i, d) => { digits[i] = d; }).then((res) => ({ res, digits })); })();
  (async () => {
    try {
      const { res, digits } = await flow.job;
      const slow = !prefersReducedMotion();
      for (let i = 0; i < 67; i++) {
        bars[i].style.setProperty("transform", `scaleY(${(digits[i] + 1) / 16})`);
        bars[i].classList.add("on");
        prog.setAttribute("aria-valuenow", String(i + 1));
        status.textContent = `Chain ${i + 1} of 67 walked to step ${digits[i]}`;
        if (slow) await sleep(13);
      }
      status.textContent = "All 67 chains signed.";
      verify.replaceChildren(icon("check", 16), h("span", {}, "Signature verified offline: it reaches the tree root of this account."));
      verify.classList.add("ok");
      if (session.pendingAction && JSON.stringify(session.pendingAction.action, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) === JSON.stringify(action, (_k, v) => (typeof v === "bigint" ? v.toString() : v))) session.pendingAction = null;
      flow.result = res;
      await sleep(slow ? 650 : 0);
      flow.step = 3;
      api.draw();
    } catch (e) {
      if (e instanceof Refusal) return api.refuse(e);
      status.textContent = "Signing stopped.";
      view.append(notice("danger", h("strong", {}, "No signature was released. "), e.message), h("div", { class: "row", style: { "justify-content": "flex-start", "margin-top": "14px" } }, btn({ label: "Back", variant: "ghost", onClick: () => { flow.job = null; flow.step = 1; api.draw(); } })));
    }
  })();
  return view;
}

export function outputView(api, flow) {
  const { signed, described, digest, plan } = flow.result;
  const frames = signedFrames(signed);
  const name = signedFileName(signed);
  const saved = h("p", { class: "saved mono selectable", id: "saved-path", hidden: true });
  const player = qrPlayer({ frames, fps: 3, caption: `${frames.length} frames carry the signed action. Hold the other camera steady until every frame is read.` });
  const save = btn({ label: "Save signed file", variant: "primary", ic: "download", id: "save-signed", onClick: async () => {
    save.disabled = true;
    try {
      const path = await saveFile(name, signedFileBytes(signed));
      if (path) { saved.hidden = false; saved.textContent = path; toast("Signed file saved", "ok"); } else toast("Not saved: the dialog was closed.", "info");
    } catch (e) { toast(e.message, "danger", 6000); }
    save.disabled = false;
  } });
  const done = btn({ label: "Done", variant: "ghost", id: "sign-done", onClick: () => { player.stop?.(); api.reset(); api.ctx.go("accounts"); } });
  const again = btn({ label: "Sign another", variant: "quiet", onClick: () => { player.stop?.(); api.reset(); } });
  return h("div", { class: "output" },
    h("section", { class: "panel out-qr", "aria-label": "Signature as animated QR" }, player),
    h("section", { class: "out-info" },
      h("div", { class: "out-head" }, h("span", { class: "chip ok" }, icon("check", 14), "Verified offline"), h("span", { class: "chip" }, `Key #${signed.leaf} retired`)),
      h("h2", { class: "decoded-title" }, described.title),
      kv([
        ["Account", signed.request.account],
        ["Nonce", String(signed.request.nonce)],
        ["One-time key", `#${signed.leaf} of 1,024, tree ${plan.generation}`],
        ["Signed digest", digest],
      ]),
      h("div", { class: "row", style: { "justify-content": "flex-start", margin: "18px 0 6px" } }, save, done, again),
      saved,
      h("p", { class: "fine" }, "On the online computer, scan this QR or open the saved file with the relay command. If the signature gets lost, make a new request: it will use the next key.")));
}
