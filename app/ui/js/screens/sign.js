// Sign: the whole path of one action. Request -> Review -> Sign -> Hand out. State lives in `flow` so leaving the
// screen (to copy an address, say) does not lose a request that was already read.
import * as S from "../sdk.js";
import { h, icon, clear, toast } from "../dom.js";
import { btn, em, pageHeader, stepper, notice, segmented, textarea } from "../kit.js";
import { Intake } from "../intake.js";
import { startCamera } from "../scan.js";
import { Refusal } from "../logic.js";
import { plan, noteRequest } from "../signing.js";
import { session } from "../state.js";
import { reviewView, composeView } from "./sign-review.js";
import { signingView, outputView } from "./sign-output.js";
import { refusalView } from "./sign-refusal.js";

const STEPS = ["Request", "Review", "Sign", "Hand out"];

export const flow = { job: null, step: 0, intake: new Intake(), tab: "scan", request: null, action: null, refusal: null, result: null, composing: false };

export function resetFlow() {
  Object.assign(flow, { job: null, step: 0, intake: new Intake(), request: null, action: null, refusal: null, result: null, composing: false });
}

export function signScreen(root, ctx) {
  // A finished or refused request is not resumed when you come back; only a request waiting for review is.
  if (flow.step >= 2 || flow.refusal) resetFlow();
  const page = h("div", { class: "page sign" });
  root.append(page);
  let stopCamera = null;
  const api = {
    ctx,
    draw,
    reset() { stopCam(); resetFlow(); session.pendingAction = null; draw(); },
    refuse(r) { flow.refusal = r; flow.step = 1; draw(); },
    accept: (r) => accept(r),
    flowRequest: () => flow.request,
  };

  function stopCam() { stopCamera?.(); stopCamera = null; }

  function draw() {
    stopCam();
    clear(page);
    const title = flow.step === 3 ? ["Signed, and ", em("retired"), "."] : flow.step === 2 ? ["Signing ", em("once"), "."] : flow.refusal ? ["Not ", em("this one"), "."] : flow.step === 1 ? ["Check it, then ", em("sign"), "."] : ["Bring a ", em("request"), "."];
    const sub = { 0: "Scan, paste or open the request from the online computer. Nothing is signed until you confirm.", 1: "Read every line. This is what the one-time key will put its name to.", 2: "A fresh key is derived, used once and discarded.", 3: "Move the signature to the online computer. The key it used is now retired." }[flow.step];
    page.append(pageHeader({ title, sub: flow.refusal ? "This app checks every request against what it has already signed." : sub }), stepper(STEPS, flow.refusal ? 1 : flow.step));
    if (flow.refusal) page.append(refusalView(flow.refusal, api));
    else if (flow.step === 0) page.append(intakeView());
    else if (flow.step === 1) page.append(flow.composing ? composeView(api, flow) : reviewView(api, flow));
    else if (flow.step === 2) page.append(signingView(api, flow));
    else page.append(outputView(api, flow));
  }

  // ---------------------------------------------------------------- step 0: intake
  function pendingNotice() {
    const p = session.pendingAction;
    if (!p) return null;
    return notice("info", h("strong", {}, "An action is ready to sign: "), S.describeAction(p.action).title + ". Bring a request and it will be attached.");
  }

  async function accept(request) {
    stopCam();
    flow.request = request;
    flow.refusal = null;
    const pending = session.pendingAction?.action ?? null;
    flow.action = request.action ? null : pending;
    try {
      plan(request, request.action ?? flow.action ?? { kind: "cancel" }); // probe: any refusal shows before the user composes anything
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      flow.step = 1;
      flow.refusal = e;
      return draw();
    }
    flow.step = 1;
    flow.composing = !request.action && !flow.action;
    draw();
  }

  const feed = (fn) => { try { const r = fn(); if (r.request) accept(r.request); else updateProgress(); } catch (e) { toast(e.message, "danger", 5000); flow.intake.reset(); updateProgress(); } };
  let progressEls = [];
  function updateProgress() {
    const { have, total } = flow.intake.progress;
    progressEls.forEach((el) => {
      el.replaceChildren(h("span", { class: "mono" }, total ? `${have} of ${total} frames` : "No frames yet"), h("div", { class: "frames", "aria-hidden": "true" }, Array.from({ length: total || 12 }, (_, i) => h("i", { class: flow.intake.have.has(i) ? "on" : "" }))));
    });
  }
  const progressBox = () => { const el = h("div", { class: "intake-progress", role: "status" }); progressEls.push(el); return el; };

  function scanTab() {
    progressEls = [];
    const video = h("video", { class: "cam", muted: true, playsinline: true, "aria-label": "Camera view" });
    const veil = h("div", { class: "cam-veil" }, icon("camera", 28), h("p", {}, "Point the camera at the animated QR on the online computer."));
    const err = h("p", { class: "field-error", role: "alert" });
    err.hidden = true;
    const start = btn({ label: "Start camera", variant: "primary", ic: "camera", id: "cam-start", onClick: async () => {
      start.disabled = true; err.hidden = true;
      try {
        stopCamera = await startCamera(video, (t) => feed(() => flow.intake.feedText(t)), (e) => toast(e.message, "danger"));
        veil.hidden = true; start.hidden = true;
        stopBtn.hidden = false;
      } catch (e) { err.hidden = false; err.textContent = e.message; start.disabled = false; }
    } });
    const stopBtn = btn({ label: "Stop camera", variant: "ghost", onClick: () => { stopCam(); veil.hidden = false; start.hidden = false; start.disabled = false; stopBtn.hidden = true; } });
    stopBtn.hidden = true;
    const el = h("div", { class: "stack" }, h("div", { class: "cam-frame" }, video, veil, h("span", { class: "corner tl" }), h("span", { class: "corner tr" }), h("span", { class: "corner bl" }), h("span", { class: "corner br" })), progressBox(), err, h("div", { class: "row", style: { "justify-content": "flex-start" } }, start, stopBtn));
    updateProgress();
    return el;
  }

  function pasteTab() {
    progressEls = [];
    const ta = textarea({ rows: 7, placeholder: "ONCE1|...  (one frame per line)  or the request as JSON" });
    ta.id = "paste-box";
    ta.setAttribute("aria-label", "Request text");
    const go = btn({ label: "Read request", variant: "primary", ic: "arrow", id: "paste-go", onClick: () => { feed(() => flow.intake.feedText(ta.value)); } });
    const el = h("div", { class: "stack" }, ta, progressBox(), h("div", { class: "row", style: { "justify-content": "flex-start" } }, go, btn({ label: "Clear", variant: "quiet", onClick: () => { ta.value = ""; flow.intake.reset(); updateProgress(); } })));
    updateProgress();
    return el;
  }

  function fileTab() {
    progressEls = [];
    const pick = h("input", { type: "file", class: "sr-only", id: "file-pick", accept: ".json,.txt,.once,.bin,application/json,text/plain", "aria-label": "Choose a request file" });
    pick.addEventListener("change", async () => {
      const f = pick.files?.[0];
      if (!f) return;
      if (f.size > 2_000_000) return toast("This file is too big to be a request.", "danger");
      const bytes = new Uint8Array(await f.arrayBuffer());
      feed(() => flow.intake.feedBytes(bytes));
    });
    const drop = h("label", { class: "drop", for: "file-pick" }, icon("file", 28), h("strong", {}, "Choose a request file"), h("span", {}, "A .json or text file saved by the online computer."));
    for (const ev of ["dragover", "drop"]) drop.addEventListener(ev, async (e) => {
      e.preventDefault();
      if (ev === "drop") { const f = e.dataTransfer?.files?.[0]; if (f) { const bytes = new Uint8Array(await f.arrayBuffer()); feed(() => flow.intake.feedBytes(bytes)); } }
    });
    return h("div", { class: "stack" }, drop, pick, progressBox());
  }

  function intakeView() {
    const body = h("div", { class: "intake-body" });
    const tabs = segmented({ label: "How to bring the request", value: flow.tab, items: [{ id: "scan", label: "Scan", ic: "camera" }, { id: "paste", label: "Paste", ic: "paste" }, { id: "file", label: "Open file", ic: "file" }], onChange: (id) => { flow.tab = id; stopCam(); show(); } });
    function show() { clear(body).append(flow.tab === "scan" ? scanTab() : flow.tab === "paste" ? pasteTab() : fileTab()); }
    show();
    return h("div", { class: "intake" },
      h("aside", { class: "intake-how" },
        h("h3", { class: "panel-title" }, "On the online computer"),
        h("ol", { class: "how" },
          h("li", {}, h("span", {}, "Run "), h("code", {}, "once nonce <account>"), h("span", {}, ".")),
          h("li", {}, "It shows an animated QR with the account's next nonce and key."),
          h("li", {}, "Scan it here, or paste its text, or open the file it saved.")),
        pendingNotice(),
        h("p", { class: "fine" }, "The request holds no secret. It only says what the chain expects next.")),
      h("section", { class: "panel intake-panel", "aria-label": "Bring the request" }, tabs, body));
  }

  draw();
  return () => stopCam();
}
