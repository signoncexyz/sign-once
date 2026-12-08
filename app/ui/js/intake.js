// Getting a Request into the app: QR frames (camera or pasted text), a JSON request, or a binary payload from a file.
import * as S from "./sdk.js";
import { Refusal, validateRequest } from "./logic.js";

/** Accumulates frames from any source; reports progress; yields a validated request when complete. */
export class Intake {
  constructor() { this.asm = new S.FrameAssembler(); this.progress = { have: 0, total: 0, id: "" }; this.have = new Set(); }
  reset() { this.asm.reset(); this.progress = { have: 0, total: 0, id: "" }; this.have = new Set(); }

  /** Feed any text. Returns {request} when done, else {progress}. Throws Refusal with a plain message. */
  feedText(text) {
    const t = text.trim();
    if (!t) throw new Refusal("BAD_REQUEST", "Nothing to read. Paste the text from the online computer.");
    if (t.startsWith("{")) return { request: parseJsonRequest(t) };
    let last = null;
    for (const line of t.split(/\s+/).filter(Boolean)) {
      if (!line.startsWith(S.FRAME_PREFIX + "|")) continue;
      last = this.feedFrame(line);
      if (last.request) return last;
    }
    if (!last) throw new Refusal("BAD_REQUEST", "This is not a Sign Once request. It should start with ONCE1| or {.");
    return last;
  }

  feedFrame(frame) {
    let a;
    try {
      a = this.asm.add(frame);
    } catch (e) {
      throw new Refusal("BAD_REQUEST", e.message[0].toUpperCase() + e.message.slice(1) + ".");
    }
    const idx = Number(frame.split("|")[2]);
    this.have.add(idx);
    this.progress = { have: a.have, total: a.total, id: a.id };
    if (!a.done) return { progress: this.progress };
    return { request: requestFromPayload(a.payload), progress: this.progress };
  }

  /** From a file: text frames, JSON, or the raw packed payload. */
  feedBytes(bytes) {
    if (bytes[0] === 0x01 || bytes[0] === 0x02) return { request: requestFromPayload(bytes) };
    return this.feedText(new TextDecoder().decode(bytes));
  }
}

function parseJsonRequest(text) {
  let obj;
  try { obj = S.fromJson(text); } catch { throw new Refusal("BAD_REQUEST", "This text is not valid JSON."); }
  if (obj?.sig) throw new Refusal("BAD_REQUEST", "This is a signed file, not a request. It goes to the online computer.");
  return validateRequest(obj);
}

function requestFromPayload(payload) {
  let u;
  try { u = S.unpack(payload); } catch { throw new Refusal("BAD_REQUEST", "This is not a request this app can read."); }
  if (u.kind !== "request") throw new Refusal("BAD_REQUEST", "This is a signed file, not a request. It goes to the online computer.");
  return validateRequest(u.request);
}
