// The browser flow of the /app page, with nothing but once-sdk.js: create a seed, show 24 words, build the key tree in a
// Worker, take a pasted request, decode it in words, sign it with a fresh one-time key, show the signature as QR frames,
// and read the frames back from the pixels (jsQR) to prove the QR carries the whole signature.
import * as S from "/sdk/dist/once-sdk.js";

const $ = (id) => document.getElementById(id);
const state = { seed: null, tree: null, usedLeaves: new Set(), maxNonce: -1, frames: [] };
window.__state = state;

$("create").addEventListener("click", () => {
  state.seed = S.newSeed();
  const words = S.seedToWords(state.seed);
  $("words").replaceChildren(...words.map((w) => Object.assign(document.createElement("li"), { textContent: w })));
  $("fingerprint").textContent = S.fingerprint(state.seed);
  $("build").disabled = false;
});

$("build").addEventListener("click", () => {
  $("build").disabled = true;
  const worker = new Worker("./worker.js", { type: "module" });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === "progress") $("progress").value = m.done;
    if (m.type === "done") {
      state.tree = S.unpackTree({ account: 0, generation: 0 }, m.pubSeed, new Uint8Array(m.packed));
      state.pubSeed = m.pubSeed;
      $("root").textContent = m.root;
      $("pubseed").textContent = m.pubSeed;
      $("progress").value = 1024;
      $("sign").disabled = false;
      worker.terminate();
    }
    if (m.type === "error") $("root").textContent = "ERROR " + m.message;
  };
  worker.postMessage({ seed: state.seed.buffer.slice(0), account: 0, generation: 0 });
});

function readRequest(text) {
  const asm = new S.FrameAssembler();
  let res;
  for (const line of text.trim().split(/\s+/)) res = asm.add(line);
  if (!res?.done) throw new Error("not all frames of the request were pasted");
  const u = S.unpack(res.payload);
  if (u.kind !== "request") throw new Error("this is a signature, not a request");
  return u.request;
}

$("sign").addEventListener("click", () => {
  $("refusal").hidden = true;
  try {
    const req = readRequest($("request-box").value);
    if (req.root.toLowerCase() !== state.tree.root.toLowerCase()) throw new Error("this request is for another key tree");
    if (req.nonce < state.maxNonce) throw new Error("This request is older than what this computer already signed. Signing again could reuse a one-time key.");
    if (!req.action) throw new Error("the request holds no action to sign");
    $("decoded").textContent = S.describeAction(req.action).title;
    let leaf = Math.max(req.nextLeaf, ...[...state.usedLeaves].map((l) => l + 1), 0);
    if (leaf >= 1023) throw new Error("only the reserved key is left");
    state.usedLeaves.add(leaf); // a key is spent when it is signed with, before the signature leaves
    state.maxNonce = Math.max(state.maxNonce, req.nonce);
    const signed = S.signRequest(state.seed, { account: 0, generation: 0 }, state.tree, req, leaf);
    state.signed = signed;
    state.frames = S.toFrames(S.packSigned(signed));
    $("digest").textContent = signed.digest;
    $("leaf").textContent = String(signed.leaf);
    $("qr-stage").innerHTML = state.frames.map((f, i) => `<div class="qr-frame" data-i="${i}">${S.qrSvg(f, { dark: "#000000", light: "#ffffff" })}</div>`).join("");
    $("readback").disabled = false;
  } catch (e) {
    $("refusal").hidden = false;
    $("refusal").textContent = e.message;
  }
});

$("readback").addEventListener("click", async () => {
  const jsQR = window.jsQR;
  const texts = [];
  for (const el of document.querySelectorAll(".qr-frame")) {
    const svg = el.querySelector("svg");
    const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    const size = 600;
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, size, size);
    g.drawImage(img, 0, 0, size, size);
    const code = jsQR(g.getImageData(0, 0, size, size).data, size, size);
    texts.push(code ? code.data : null);
  }
  state.readback = texts;
  $("readback-status").textContent = texts.every(Boolean) ? `read ${texts.length} of ${texts.length} frames` : "some frames could not be read";
});
