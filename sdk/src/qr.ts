// Air-gap transport: bytes <-> numbered text frames (for animated QR) <-> QR matrix / SVG, and back from camera pixels.
// Frame text: ONCE1|<id>|<index>|<total>|<base64url chunk>. id = first 8 hex of sha256(payload), checked on assembly.
import qrcode from "qrcode-generator";
import { concat, fromHex, sha256, toHex, u256, utf8 } from "./bytes.ts";
import { fromJson, toJson, type Request, type Signed } from "./actions.ts";

export const FRAME_PREFIX = "ONCE1";
export const DEFAULT_CHUNK = 360; // base64 characters per frame: scans reliably at QR version ~14, ECC L

const b64 = (b: Uint8Array): string => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64 = (s: string): Uint8Array => {
  const p = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(p + "=".repeat((4 - (p.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < out.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export function idOf(payload: Uint8Array): string {
  return toHex(sha256(payload).slice(0, 4)).slice(2);
}

/** Split a payload into frames. A payload that fits in one frame still gets one framed QR. */
export function toFrames(payload: Uint8Array, chunk = DEFAULT_CHUNK): string[] {
  const text = b64(payload);
  const id = idOf(payload);
  const total = Math.max(1, Math.ceil(text.length / chunk));
  const frames: string[] = [];
  for (let i = 0; i < total; i++) frames.push([FRAME_PREFIX, id, i, total, text.slice(i * chunk, (i + 1) * chunk)].join("|"));
  return frames;
}

export interface Assembly {
  id: string;
  total: number;
  have: number;
  done: boolean;
  payload?: Uint8Array;
}

/** Collects frames in any order, ignores duplicates, refuses frames of another payload, verifies the hash at the end. */
export class FrameAssembler {
  private id = "";
  private total = 0;
  private parts = new Map<number, string>();

  add(frame: string): Assembly {
    const f = frame.trim().split("|");
    if (f.length !== 5 || f[0] !== FRAME_PREFIX) throw new Error("not a Sign Once frame");
    const [, id, iS, nS, data] = f;
    const i = Number(iS);
    const n = Number(nS);
    if (!/^[0-9a-f]{8}$/.test(id) || !Number.isInteger(i) || !Number.isInteger(n) || n < 1 || n > 200 || i < 0 || i >= n) throw new Error("damaged frame header");
    if (this.id && (this.id !== id || this.total !== n)) throw new Error("this frame belongs to a different transfer; reset and scan again");
    this.id = id;
    this.total = n;
    this.parts.set(i, data);
    const done = this.parts.size === n;
    if (!done) return { id, total: n, have: this.parts.size, done: false };
    const payload = unb64(Array.from({ length: n }, (_, k) => this.parts.get(k)!).join(""));
    if (idOf(payload) !== id) throw new Error("frames assembled but the checksum does not match; rescan");
    return { id, total: n, have: n, done: true, payload };
  }

  reset(): void {
    this.id = "";
    this.total = 0;
    this.parts.clear();
  }
}

/** Matrix of dark modules for a text (byte mode, ECC L). */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, "L");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** Crisp SVG (one path, 4-module quiet zone). */
export function qrSvg(text: string, { dark = "#000", light = "#fff", px = 0 }: { dark?: string; light?: string; px?: number } = {}): string {
  const m = qrMatrix(text);
  const n = m.length;
  const q = 4;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!m[r][c]) continue;
      let k = c;
      while (k < n && m[r][k]) k++;
      d += `M${c + q} ${r + q}h${k - c}v1h${-(k - c)}z`;
      c = k;
    }
  }
  const size = n + 2 * q;
  const wh = px ? ` width="${px}" height="${px}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"${wh} shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="${light}"/><path d="${d}" fill="${dark}"/></svg>`;
}

/** Terminal rendering with half blocks (two rows per line). */
export function qrTerminal(text: string): string {
  const m = qrMatrix(text);
  const n = m.length;
  const q = 2;
  const at = (r: number, c: number): boolean => r >= 0 && c >= 0 && r < n && c < n && m[r][c];
  const lines: string[] = [];
  for (let r = -q; r < n + q; r += 2) {
    let line = "";
    for (let c = -q; c < n + q; c++) {
      const top = at(r, c), bot = at(r + 1, c);
      line += top && bot ? "█" : top ? "▀" : bot ? "▄" : " ";
    }
    lines.push(line);
  }
  return lines.join("\n");
}

// ------------------------------------------------------------------ payload packing

const MAGIC_REQ = 0x01;
const MAGIC_SIGNED = 0x02;

export const packRequest = (r: Request): Uint8Array => concat(new Uint8Array([MAGIC_REQ]), utf8(toJson(r)));

/** Signed bundle: [0x02][u32 jsonLen][request+leaf+digest as JSON][67 x 32 sig][10 x 32 path]. Raw hashes, no hex doubling. */
export function packSigned(s: Signed): Uint8Array {
  const meta = utf8(toJson({ v: s.v, request: s.request, leaf: s.leaf, digest: s.digest }));
  return concat(new Uint8Array([MAGIC_SIGNED]), u256(meta.length).slice(28), meta, ...s.sig.map(fromHex), ...s.path.map(fromHex));
}

export function unpack(payload: Uint8Array): { kind: "request"; request: Request } | { kind: "signed"; signed: Signed } {
  if (payload[0] === MAGIC_REQ) return { kind: "request", request: fromJson<Request>(new TextDecoder().decode(payload.slice(1))) };
  if (payload[0] === MAGIC_SIGNED) {
    const len = (payload[1] << 24) | (payload[2] << 16) | (payload[3] << 8) | payload[4];
    const meta = fromJson<{ v: 1; request: Signed["request"]; leaf: number; digest: Signed["digest"] }>(new TextDecoder().decode(payload.slice(5, 5 + len)));
    let o = 5 + len;
    const take = (n: number): Signed["sig"] => {
      const out = [];
      for (let i = 0; i < n; i++, o += 32) out.push(toHex(payload.slice(o, o + 32)));
      return out;
    };
    const sig = take(67);
    const path = take(10);
    if (o !== payload.length) throw new Error("signed bundle has the wrong length");
    return { kind: "signed", signed: { ...meta, sig, path } };
  }
  throw new Error("unknown payload type");
}
