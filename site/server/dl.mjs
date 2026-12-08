// /dl/ : serves the files listed in web/dl/manifest.json, and nothing else.
//   - only names that appear in the manifest (plus SHA256SUMS and manifest.json) exist; everything else is a 404
//   - no directory listing, no path tricks: the requested name must equal a manifest name exactly
//   - correct Content-Type, Content-Length, Content-Disposition: attachment, ETag (= the file's sha256), Range (single range)
// Usage in the website server:   import { createDlHandler } from "./server/dl.mjs";
//                                const dl = createDlHandler({ dir: "web/dl" });
//                                if (dl(req, res)) return;          // true = the request was for /dl/ and is answered
// Standalone (for testing):      node server/dl.mjs [port]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TYPES = new Map([
  [".msi", "application/x-msi"],
  [".exe", "application/vnd.microsoft.portable-executable"],
  [".appimage", "application/octet-stream"],
  [".deb", "application/vnd.debian.binary-package"],
  [".dmg", "application/x-apple-diskimage"],
  [".json", "application/json; charset=utf-8"],
]);
const META_FILES = new Set(["SHA256SUMS", "manifest.json"]);
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function contentTypeOf(name) {
  if (name === "SHA256SUMS") return "text/plain; charset=utf-8";
  return TYPES.get(path.extname(name).toLowerCase()) ?? "application/octet-stream";
}

/** Parses a Range header for one range. Returns {start,end}, "unsatisfiable", or null (no usable range: serve the whole file). */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? "").trim());
  if (!m || (m[1] === "" && m[2] === "")) return null; // not a single byte range (multi-range is ignored, which RFC 9110 allows)
  let start, end;
  if (m[1] === "") { // suffix: the last n bytes
    const n = Number(m[2]);
    if (n === 0) return "unsatisfiable";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (start >= size || (m[2] !== "" && Number(m[2]) < start)) return "unsatisfiable";
  }
  return { start, end };
}

export function createDlHandler({ dir = fileURLToPath(new URL("../web/dl", import.meta.url)), prefix = "/dl/" } = {}) {
  let cache = { mtime: 0, files: new Map() };

  function files() {
    const manifestPath = path.join(dir, "manifest.json");
    let st;
    try { st = fs.statSync(manifestPath); } catch { return new Map(); }
    if (st.mtimeMs !== cache.mtime) {
      const next = new Map();
      try {
        for (const f of JSON.parse(fs.readFileSync(manifestPath, "utf8"))) {
          if (SAFE_NAME.test(f.file) && /^[0-9a-f]{64}$/.test(f.sha256)) next.set(f.file, { sha256: f.sha256, bytes: f.bytes });
        }
      } catch { /* a broken manifest serves nothing */ }
      cache = { mtime: st.mtimeMs, files: next };
    }
    return cache.files;
  }

  function reply(res, code, headers = {}, body = "") {
    res.writeHead(code, { "x-content-type-options": "nosniff", "content-type": "text/plain; charset=utf-8", ...headers });
    res.end(body);
    return true;
  }

  return function handle(req, res) {
    const rawPath = (req.url ?? "").split("?")[0];
    if (rawPath !== prefix.slice(0, -1) && !rawPath.startsWith(prefix)) return false;
    if (req.method !== "GET" && req.method !== "HEAD") return reply(res, 405, { allow: "GET, HEAD" }, "method not allowed\n");

    let name;
    try { name = decodeURIComponent(rawPath.slice(prefix.length)); } catch { return reply(res, 404, {}, "not found\n"); }
    const known = files();
    const isMeta = META_FILES.has(name);
    if (!name || !(known.has(name) || isMeta)) return reply(res, 404, {}, "not found\n");

    const file = path.join(dir, name);
    let st;
    try { st = fs.statSync(file); } catch { return reply(res, 404, {}, "not found\n"); }
    if (!st.isFile()) return reply(res, 404, {}, "not found\n");

    const size = st.size;
    const etag = known.has(name) ? `"${known.get(name).sha256}"` : `"${st.size}-${Math.floor(st.mtimeMs)}"`;
    const headers = {
      "content-type": contentTypeOf(name),
      "accept-ranges": "bytes",
      etag,
      "cache-control": "public, max-age=300",
      "content-disposition": `${isMeta ? "inline" : "attachment"}; filename="${name}"`,
      "last-modified": st.mtime.toUTCString(),
    };

    if (req.headers["if-none-match"] === etag) return reply(res, 304, headers);
    // If-Range: honour the range only when the validator still matches
    const ifRange = req.headers["if-range"];
    const range = req.headers.range && (!ifRange || ifRange === etag) ? parseRange(req.headers.range, size) : null;
    if (range === "unsatisfiable") return reply(res, 416, { "content-range": `bytes */${size}` }, "range not satisfiable\n");

    const part = range ?? { start: 0, end: size - 1 };
    const length = size === 0 ? 0 : part.end - part.start + 1;
    res.writeHead(range ? 206 : 200, { "x-content-type-options": "nosniff", ...headers, "content-length": String(length), ...(range ? { "content-range": `bytes ${part.start}-${part.end}/${size}` } : {}) });
    if (req.method === "HEAD" || length === 0) { res.end(); return true; }
    const stream = fs.createReadStream(file, { start: part.start, end: part.end });
    stream.on("error", () => res.destroy());
    stream.pipe(res);
    return true;
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { createServer } = await import("node:http");
  const dl = createDlHandler();
  const port = Number(process.argv[2] ?? 8600);
  createServer((req, res) => { if (!dl(req, res)) { res.writeHead(404); res.end("not found\n"); } }).listen(port, "127.0.0.1", () => console.log(`dl on http://127.0.0.1:${port}/dl/`));
}
