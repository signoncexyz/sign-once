// /dl/ module: headers, Range, 404s, no listing, path traversal. Runs against a fixture folder and against the real web/dl.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDlHandler, parseRange } from "../server/dl.mjs";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const parent = fs.mkdtempSync(path.join(os.tmpdir(), "once-dl-"));
const dir = path.join(parent, "dl");
fs.mkdirSync(dir);
const body = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
fs.writeFileSync(path.join(dir, "Sign-Once_9.9.9_x64_en-US.msi"), body);
fs.writeFileSync(path.join(dir, "Sign-Once_9.9.9_amd64.AppImage"), body);
fs.writeFileSync(path.join(dir, "secret.txt"), "not in the manifest");
fs.writeFileSync(path.join(dir, "SHA256SUMS"), `${sha(body)}  Sign-Once_9.9.9_x64_en-US.msi\n`);
fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify([
  { file: "Sign-Once_9.9.9_x64_en-US.msi", os: "windows", arch: "x64", bytes: 1000, sha256: sha(body), version: "9.9.9" },
  { file: "Sign-Once_9.9.9_amd64.AppImage", os: "linux", arch: "x64", bytes: 1000, sha256: sha(body), version: "9.9.9" },
]));
fs.mkdirSync(path.join(dir, "sub"));
fs.writeFileSync(path.join(parent, "outside.txt"), "outside the folder");

const handler = createDlHandler({ dir });
const server = http.createServer((req, res) => { if (!handler(req, res)) { res.writeHead(404); res.end("other\n"); } });
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => { server.close(); fs.rmSync(parent, { recursive: true, force: true }); });

const get = (p, headers = {}, method = "GET") => fetch(base + p, { method, headers, redirect: "manual" });
/** A raw request line, so paths like /dl/../x reach the server unnormalised (fetch would clean them up). */
const raw = (requestLine) => new Promise((resolve) => {
  const s = net.connect(server.address().port, "127.0.0.1", () => s.write(`${requestLine}\r\nHost: x\r\nConnection: close\r\n\r\n`));
  let data = "";
  s.on("data", (d) => (data += d));
  s.on("close", () => resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(data)?.[1]), data }));
});

test("a manifest file: 200, exact bytes, Content-Type, Content-Length, attachment, ETag = sha256", async () => {
  const r = await get("/dl/Sign-Once_9.9.9_x64_en-US.msi");
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), body);
  assert.equal(r.headers.get("content-type"), "application/x-msi");
  assert.equal(r.headers.get("content-length"), "1000");
  assert.equal(r.headers.get("content-disposition"), 'attachment; filename="Sign-Once_9.9.9_x64_en-US.msi"');
  assert.equal(r.headers.get("etag"), `"${sha(body)}"`);
  assert.equal(r.headers.get("accept-ranges"), "bytes");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
});

test("content types: AppImage, SHA256SUMS (text), manifest.json (json)", async () => {
  assert.equal((await get("/dl/Sign-Once_9.9.9_amd64.AppImage")).headers.get("content-type"), "application/octet-stream");
  const sums = await get("/dl/SHA256SUMS");
  assert.equal(sums.status, 200);
  assert.match(sums.headers.get("content-type"), /^text\/plain/);
  assert.match(await sums.text(), /^[0-9a-f]{64} {2}Sign-Once_9\.9\.9_x64_en-US\.msi\n$/);
  const man = await get("/dl/manifest.json");
  assert.match(man.headers.get("content-type"), /^application\/json/);
  assert.equal(JSON.parse(await man.text()).length, 2);
});

test("HEAD: same headers, no body", async () => {
  const r = await get("/dl/Sign-Once_9.9.9_x64_en-US.msi", {}, "HEAD");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-length"), "1000");
  assert.equal((await r.arrayBuffer()).byteLength, 0);
});

test("Range: first bytes, open end, suffix, middle; and resume after a cut connection", async () => {
  const f = "/dl/Sign-Once_9.9.9_x64_en-US.msi";
  let r = await get(f, { range: "bytes=0-99" });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get("content-range"), "bytes 0-99/1000");
  assert.equal(r.headers.get("content-length"), "100");
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), body.subarray(0, 100));
  r = await get(f, { range: "bytes=900-" });
  assert.equal(r.headers.get("content-range"), "bytes 900-999/1000");
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), body.subarray(900));
  r = await get(f, { range: "bytes=-10" });
  assert.equal(r.headers.get("content-range"), "bytes 990-999/1000");
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), body.subarray(990));
  r = await get(f, { range: "bytes=500-5000" });
  assert.equal(r.headers.get("content-range"), "bytes 500-999/1000");
  const first = await (await get(f, { range: "bytes=0-399" })).arrayBuffer();
  const rest = await (await get(f, { range: "bytes=400-" })).arrayBuffer();
  assert.deepEqual(Buffer.concat([Buffer.from(first), Buffer.from(rest)]), body, "two ranges make the whole file");
});

test("Range: unsatisfiable gives 416 with the size; garbage and multi-range fall back to the whole file", async () => {
  const f = "/dl/Sign-Once_9.9.9_x64_en-US.msi";
  let r = await get(f, { range: "bytes=1000-" });
  assert.equal(r.status, 416);
  assert.equal(r.headers.get("content-range"), "bytes */1000");
  r = await get(f, { range: "bytes=50-10" });
  assert.equal(r.status, 416);
  for (const bad of ["bytes=0-1,5-9", "items=0-5", "bytes=abc", "bytes=-"]) {
    r = await get(f, { range: bad });
    assert.equal(r.status, 200, bad);
    assert.equal((await r.arrayBuffer()).byteLength, 1000);
  }
  assert.equal(parseRange("bytes=0-0", 1000).end, 0);
});

test("If-None-Match gives 304; If-Range with a stale validator ignores the range", async () => {
  const f = "/dl/Sign-Once_9.9.9_x64_en-US.msi";
  assert.equal((await get(f, { "if-none-match": `"${sha(body)}"` })).status, 304);
  const r = await get(f, { range: "bytes=0-9", "if-range": '"stale"' });
  assert.equal(r.status, 200);
  assert.equal((await r.arrayBuffer()).byteLength, 1000);
});

test("unknown names are 404: not in the manifest, on disk or not", async () => {
  for (const p of ["/dl/nope.msi", "/dl/secret.txt", "/dl/sub", "/dl/sub/", "/dl/Sign-Once_9.9.9_x64_en-US.MSI"]) {
    const r = await get(p);
    assert.equal(r.status, 404, p);
    assert.ok(!(await r.text()).includes("not in the manifest"), "never leaks file content");
  }
});

test("no directory listing: /dl and /dl/ are 404", async () => {
  for (const p of ["/dl", "/dl/", "/dl/?C=M;O=A", "/dl//"]) assert.equal((await get(p)).status, 404, p);
});

test("path traversal is blocked (plain, encoded, double-encoded, backslash, NUL, absolute)", async () => {
  const attempts = [
    "/dl/../outside.txt", "/dl/..%2foutside.txt", "/dl/%2e%2e/outside.txt", "/dl/%2e%2e%2foutside.txt",
    "/dl/..%5coutside.txt", "/dl/..\\outside.txt", "/dl/%252e%252e%252foutside.txt", "/dl/sub/../secret.txt",
    "/dl/Sign-Once_9.9.9_x64_en-US.msi%00.txt", "/dl/%00", "/dl/C:%5cWindows%5cwin.ini", "/dl/C:/Windows/win.ini", "/dl//etc/passwd",
    "/dl/./secret.txt", "/dl/manifest.json/../secret.txt", "/dl/%c0%ae%c0%ae/outside.txt", "/dl/%",
  ];
  for (const p of attempts) {
    const r = await raw(`GET ${p} HTTP/1.1`);
    assert.equal(r.status, 404, `${p} -> ${r.status}`);
    assert.ok(!r.data.includes("outside the folder") && !r.data.includes("not in the manifest"), `${p} leaked a file`);
  }
});

test("other methods are 405; other prefixes are not handled", async () => {
  for (const m of ["POST", "PUT", "DELETE"]) {
    const r = await get("/dl/Sign-Once_9.9.9_x64_en-US.msi", {}, m);
    assert.equal(r.status, 405);
    assert.equal(r.headers.get("allow"), "GET, HEAD");
  }
  const other = await get("/downloads/x");
  assert.equal(await other.text(), "other\n", "returns false for other paths so the site can answer them");
  assert.equal(await (await get("/dlx/file")).text(), "other\n");
});

test("a broken or missing manifest serves nothing", async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "once-dl-empty-"));
  fs.writeFileSync(path.join(empty, "a.msi"), "x");
  const h = createDlHandler({ dir: empty });
  const s = http.createServer((q, r) => { if (!h(q, r)) r.end("other"); });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  assert.equal((await fetch(`http://127.0.0.1:${s.address().port}/dl/a.msi`)).status, 404);
  fs.writeFileSync(path.join(empty, "manifest.json"), "{ not json");
  assert.equal((await fetch(`http://127.0.0.1:${s.address().port}/dl/a.msi`)).status, 404);
  s.close();
  fs.rmSync(empty, { recursive: true, force: true });
});

// the real folder: every manifest entry is served, byte for byte, and its sha256 matches
const real = fileURLToPath(new URL("../web/dl", import.meta.url));
test("web/dl: every file in manifest.json downloads with the recorded size and sha256, and SHA256SUMS agrees", async () => {
  const h = createDlHandler({ dir: real });
  const s = http.createServer((q, r) => { if (!h(q, r)) { r.writeHead(404); r.end(); } });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${s.address().port}/dl/`;
  const manifest = JSON.parse(fs.readFileSync(path.join(real, "manifest.json"), "utf8"));
  assert.ok(manifest.length >= 3);
  const sums = new Map((await (await fetch(url + "SHA256SUMS")).text()).trim().split("\n").map((l) => l.split(/\s+/).reverse()));
  for (const f of manifest) {
    const r = await fetch(url + encodeURIComponent(f.file));
    const buf = Buffer.from(await r.arrayBuffer());
    assert.equal(r.status, 200, f.file);
    assert.equal(buf.length, f.bytes, `${f.file} size`);
    assert.equal(sha(buf), f.sha256, `${f.file} sha256`);
    assert.equal(sums.get(f.file), f.sha256, `${f.file} in SHA256SUMS`);
    assert.equal(r.headers.get("content-length"), String(f.bytes));
  }
  assert.equal(sums.size, manifest.length);
  s.close();
});
