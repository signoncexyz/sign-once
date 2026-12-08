// Browser client: sdk/dist/once-sdk.js drives the /app page flow (create, sign, QR out) in a real browser (Edge over CDP
// through playwright-core), against a static page served here (the website itself is built on another PC).
// The page runs under a strict CSP with no connect-src at all: the flow must work with the network closed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchEdge } from "../../app/scripts/real-app.mjs";
import * as S from "../../sdk/src/index.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FILES = {
  "/": ["test/sdk-browser/index.html", "text/html; charset=utf-8"],
  "/page.js": ["test/sdk-browser/page.js", "text/javascript"],
  "/worker.js": ["test/sdk-browser/worker.js", "text/javascript"],
  "/sdk/dist/once-sdk.js": ["sdk/dist/once-sdk.js", "text/javascript"],
  "/vendor/jsQR.js": ["node_modules/jsqr/dist/jsQR.js", "text/javascript"],
};
const CSP = "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const requested = [];
const server = http.createServer((req, res) => {
  requested.push(req.url);
  const hit = FILES[req.url.split("?")[0]];
  if (!hit) { res.writeHead(404); return res.end("not found"); }
  res.writeHead(200, { "content-type": hit[1], "content-security-policy": CSP, "cache-control": "no-store" });
  res.end(fs.readFileSync(path.join(ROOT, hit[0])));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

let edge, page;
const problems = [];
const account = "0x00000000000000000000000000000000000a11ce";
const recipient = "0x00000000000000000000000000000000000b0b00";
const state = {};

// page.waitForFunction evaluates a string, which this page's CSP (no unsafe-eval) forbids: poll with evaluate instead.
const until = async (fn, timeout = 30000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (await page.evaluate(fn)) return; await new Promise((r) => setTimeout(r, 200)); }
  throw new Error("timed out: " + fn);
};
const requestFor = (over = {}) => ({
  v: 1, chainId: 4663, account, root: state.root, nonce: 0, nextLeaf: 0, deadline: Math.floor(Date.now() / 1000) + 3600,
  action: { kind: "execute", target: recipient, value: 5n * 10n ** 17n, data: "0x", gasLimit: 100000n }, ...over,
});
const paste = async (req) => {
  await page.fill("#request-box", S.toFrames(S.packRequest(req)).join("\n"));
  await page.click("#sign");
};

test.before(async () => {
  edge = await launchEdge({ port: 9351 });
  const ctx = edge.browser.contexts()[0];
  for (let i = 0; i < 25 && !ctx.pages().length; i++) await new Promise((r) => setTimeout(r, 200));
  page = ctx.pages()[0];
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") problems.push("console: " + m.text()); });
  await page.addInitScript(() => { window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.effectiveDirective + " " + e.blockedURI)); });
  await page.goto(origin + "/");
});

test.after(async () => { await edge?.close(); server.close(); });

test("create: 24 valid words, a fingerprint, and the seed they encode matches the SDK", async () => {
  await page.click("#create");
  const words = await page.$$eval("#words li", (li) => li.map((e) => e.textContent));
  assert.equal(words.length, 24);
  state.seed = S.wordsToSeed(words); // throws if the checksum word is wrong
  assert.equal(await page.textContent("#fingerprint"), S.fingerprint(state.seed));
  assert.ok(await page.isEnabled("#build"));
});

test("build the 1,024-key tree in a Worker with progress; the root equals the one the SDK computes in Node", async () => {
  const t0 = Date.now();
  await page.click("#build");
  await until(() => Number(document.querySelector("#progress").value) > 0, 60000);
  await page.waitForSelector("#sign:not([disabled])", { timeout: 180000 });
  console.log(`# browser tree build: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  state.root = await page.textContent("#root");
  state.pubSeed = await page.textContent("#pubseed");
  assert.match(state.root, /^0x[0-9a-f]{64}$/);
  const tree = S.buildTree(state.seed, { account: 0, generation: 0 });
  assert.equal(state.root, tree.root, "browser root == Node root");
  assert.equal(state.pubSeed, tree.pubSeed, "browser public seed == Node public seed");
});

test("sign an ETH send pasted as request frames: decoded in words, key #0, signature verifies against the tree", async () => {
  await paste(requestFor());
  await until(() => document.querySelector("#digest").textContent.startsWith("0x"));
  assert.equal(await page.textContent("#decoded"), "Send 0.5 ETH");
  assert.equal(await page.textContent("#leaf"), "0");
  const frames = await page.$$eval(".qr-frame svg", (s) => s.length);
  assert.ok(frames >= 8, `the signature needs several QR frames (${frames})`);
});

test("QR out: every frame is read back from its pixels, and the frames rebuild a signature that verifies in Node", async () => {
  await page.click("#readback");
  await until(() => document.querySelector("#readback-status").textContent.startsWith("read "), 60000);
  const texts = await page.evaluate(() => window.__state.readback);
  assert.ok(texts.every(Boolean), "no unreadable frame");
  const asm = new S.FrameAssembler();
  let res;
  for (const t of texts) res = asm.add(t);
  assert.ok(res.done, "all frames present");
  const u = S.unpack(res.payload);
  assert.equal(u.kind, "signed");
  assert.ok(S.verifySigned(u.signed, state.pubSeed), "the signature read back from the QR verifies");
  assert.equal(u.signed.digest, await page.textContent("#digest"));
  assert.equal(u.signed.leaf, 0);
  assert.equal(u.signed.request.action.value, 5n * 10n ** 17n);
  assert.ok(S.relayCalldata(u.signed).startsWith("0x"), "the same bundle becomes relay calldata");
});

test("same nonce again takes a NEW key (1); then an older nonce is refused with the exact message", async () => {
  await paste(requestFor({ action: { kind: "execute", target: recipient, value: 10n ** 17n, data: "0x", gasLimit: 100000n } }));
  await until(() => document.querySelector("#leaf").textContent === "1");
  await paste(requestFor({ nonce: 5, nextLeaf: 2 }));
  await until(() => document.querySelector("#leaf").textContent === "2");
  await paste(requestFor({ nonce: 4 }));
  await page.waitForSelector("#refusal:not([hidden])");
  assert.equal(await page.textContent("#refusal"), "This request is older than what this computer already signed. Signing again could reuse a one-time key.");
  assert.equal(await page.textContent("#leaf"), "2", "nothing new was signed");
});

test("a request for another tree is refused", async () => {
  await paste(requestFor({ root: "0x" + "cd".repeat(32) }));
  await page.waitForSelector("#refusal:not([hidden])");
  assert.match(await page.textContent("#refusal"), /another key tree/);
});

test("the network is closed: external fetch fails under the CSP, the page loaded only its own 5 files, no errors", async () => {
  const r = await page.evaluate(async () => ({
    fetch: await fetch("https://example.com/", { mode: "no-cors" }).then(() => "reached", (e) => e.name),
    ws: await new Promise((res) => { try { const w = new WebSocket("wss://example.com/"); w.onopen = () => res("reached"); w.onerror = () => res("error"); } catch (e) { res(e.name); } }),
  }));
  assert.equal(r.fetch, "TypeError");
  assert.equal(r.ws, "error");
  const own = requested.filter((u) => u !== "/favicon.ico");
  assert.deepEqual([...new Set(own)].sort(), ["/", "/page.js", "/sdk/dist/once-sdk.js", "/vendor/jsQR.js", "/worker.js"].sort());
  const csp = await page.evaluate(() => window.__csp);
  assert.ok(csp.every((c) => /^connect-src (https|wss):\/\/example\.com/.test(c)), "the only CSP violations are my two external attempts: " + csp.join(", "));
  const ours = problems.filter((p) => !/example\.com|Content Security Policy|WebSocket|Failed to load resource|favicon/.test(p));
  assert.deepEqual(ours, [], "no page error");
});
