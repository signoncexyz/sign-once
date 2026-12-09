// Sign Once website server on 127.0.0.1:5440.
//   /, /app, /docs, /download, /security, /status   pages from web/
//   /dl/<file>                           installers, through server/dl.mjs (manifest names only)
//   /data/*, /docs/*.md|txt, /sdk/dist/* files handed over by the product build (project root), when they exist
//   /api/manifest                        which of those files exist (web/js/data.js reads it)
//   /api/status                          health of the local fork, read through the same RPC the browser uses
//   /api/mainnet-code                    eth_getCode of the two mainnet contracts on the public RPC (read-only, cached 60 s)
//   /rpc                                 same-origin JSON-RPC to the local anvil fork (never to mainnet)
//   /api/faucet, /api/relay              fork only: refused unless the node behind /rpc says it is anvil on 127.0.0.1
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { createDlHandler } from "./dl.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "web");
const brand = JSON.parse(fs.readFileSync(path.join(ROOT, "brand.json"), "utf8"));
const PORT = +(process.env.PORT || brand.ports.web);
const FORK_URL = process.env.FORK_RPC || `http://127.0.0.1:${brand.ports.fork_anvil}`;

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".sol": "text/plain; charset=utf-8",
  ".yml": "text/plain; charset=utf-8", ".exe": "application/octet-stream", ".msi": "application/octet-stream",
};
const PAGES = { "/": "index.html", "/app": "app.html", "/docs": "docs.html", "/docs/guide": "guide.html", "/docs/features": "features.html", "/download": "download.html", "/security": "security.html", "/status": "status.html" };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'";

// files the product build hands over (BRIEF.md SPLIT note). Only these leave the project root.
const HANDOVER = [
  /^\/data\/[\w.-]+\.json$/,
  /^\/docs\/[\w.-]+\.(md|txt)$/,
  /^\/sdk\/dist\/[\w.-]+\.(js|mjs|map)$/,
];
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const list = (rel) => {
  try {
    return fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true }).filter((d) => d.isFile())
      .map((d) => ({ name: d.name, size: fs.statSync(path.join(ROOT, rel, d.name)).size }));
  } catch { return []; }
};

function manifest() {
  return {
    forkRun: exists("data/fork-run.json"),
    mainnet: exists("data/mainnet.json"),
    abi: exists("data/abi.json"),
    gas: exists("docs/gas.md"),
    testForge: exists("docs/test-output-forge.txt"),
    testNpm: exists("docs/test-output-npm.txt"),
    sdk: exists("sdk/dist/once-sdk.js"),
    appShots: list("web/img/app").filter((f) => /\.(png|webp|jpg)$/i.test(f.name)).map((f) => f.name),
    downloads: list("web/dl").filter((f) => !f.name.startsWith(".")),
    dlManifest: exists("web/dl/manifest.json"),
    dlHandler: exists("server/dl.mjs"),
    guide: exists("docs/GUIDE.md"),
  };
}

async function forkCall(method, params = []) {
  const r = await fetch(FORK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(4000) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

async function status() {
  const out = { readAt: new Date().toISOString(), fork: { up: false }, files: manifest() };
  try {
    const [chain, head] = await Promise.all([forkCall("eth_chainId"), forkCall("eth_getBlockByNumber", ["latest", false])]);
    out.fork = { up: true, chainId: Number(chain), block: Number(head.number), blockTime: Number(head.timestamp) };
  } catch (e) {
    out.fork = { up: false, error: "no local fork is answering" };
  }
  return out;
}

// ---------------------------------------------------------------- mainnet, read-only
// One fixed method (eth_getCode) on two addresses taken from data/mainnet.json. Nothing from the request reaches the RPC.
const MAINNET_RPC = process.env.MAINNET_RPC || "https://rpc.mainnet.chain.robinhood.com";
let codeCache = { at: 0, body: null };
async function mainnetCode() {
  if (codeCache.body && Date.now() - codeCache.at < 60_000) return codeCache.body;
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(ROOT, "data/mainnet.json"), "utf8")); } catch { return { ok: false, error: "data/mainnet.json is missing" }; }
  const out = { ok: false, readAt: new Date().toISOString(), chainId: m.chainId, contracts: {} };
  try {
    const call = async (method, params) => {
      const r = await fetch(MAINNET_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(6000) });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    };
    const chain = Number(await call("eth_chainId", []));
    out.chainId = chain;
    for (const k of ["factory", "implementation"]) {
      if (!isAddr(m[k])) continue;
      const code = await call("eth_getCode", [m[k], "latest"]);
      out.contracts[k] = { address: m[k], bytes: code === "0x" ? 0 : (code.length - 2) / 2 };
    }
    out.ok = chain === m.chainId && Object.keys(out.contracts).length === 2;
    if (!out.ok) out.error = chain !== m.chainId ? `the RPC answered chain ${chain}, not ${m.chainId}` : "an address is missing";
  } catch (e) {
    out.error = "the public mainnet RPC did not answer";
  }
  if (out.ok) codeCache = { at: Date.now(), body: out };
  return out;
}

// ---------------------------------------------------------------- fork-only helpers for the browser signer
async function assertLocalAnvil() {
  const host = new URL(FORK_URL).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error("the fork RPC is not on this machine");
  const v = await forkCall("web3_clientVersion").catch(() => { throw new Error("no local fork is answering"); });
  if (!/anvil/i.test(v)) throw new Error("the node behind /rpc is not anvil");
}
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || "");

async function readJson(req) {
  if (!/^application\/json/.test(req.headers["content-type"] || "")) throw new Error("send json");
  let body = "";
  for await (const d of req) { body += d; if (body.length > 64_000) throw new Error("too large"); }
  return JSON.parse(body);
}
async function faucet(req, res) {
  const { address } = await readJson(req);
  if (!isAddr(address)) return json(res, 400, { ok: false, error: "bad address" });
  await assertLocalAnvil();
  await forkCall("anvil_setBalance", [address, "0xde0b6b3a7640000"]); // 1 fork ETH
  json(res, 200, { ok: true, note: "1 ETH on the local fork" });
}
async function relay(req, res) {
  const { to, data } = await readJson(req);
  if (!isAddr(to) || !/^0x([0-9a-fA-F]{2})+$/.test(data || "")) return json(res, 400, { ok: false, error: "bad transaction" });
  await assertLocalAnvil();
  const [from] = await forkCall("eth_accounts"); // anvil's own unlocked test account pays gas
  const hash = await forkCall("eth_sendTransaction", [{ from, to, data }]);
  let receipt = null;
  for (let i = 0; i < 100 && !receipt; i++) {
    receipt = await forkCall("eth_getTransactionReceipt", [hash]);
    if (!receipt) await new Promise((t) => setTimeout(t, 100));
  }
  json(res, 200, { ok: true, hash, status: receipt ? Number(receipt.status) : null, gasUsed: receipt ? Number(receipt.gasUsed) : null });
}

// reads, estimates and signed raw transactions only; the node never signs anything for the page
const RPC_ALLOW = /^(eth_(chainId|blockNumber|getBalance|getCode|call|estimateGas|gasPrice|maxPriorityFeePerGas|feeHistory|getBlockByNumber|getTransactionByHash|getTransactionReceipt|getTransactionCount|getLogs|sendRawTransaction)|net_version)$/;

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...headers });
  res.end(body);
}
const json = (res, status, v) => send(res, status, JSON.stringify(v), { "content-type": TYPES[".json"], "cache-control": "no-store" });

async function handleRpc(req, res) {
  let body = "";
  for await (const d of req) { body += d; if (body.length > 512_000) return send(res, 413, "too large"); }
  let msg;
  try { msg = JSON.parse(body); } catch { return send(res, 400, "bad json"); }
  for (const m of Array.isArray(msg) ? msg : [msg]) {
    if (!RPC_ALLOW.test(m?.method || ""))
      return json(res, 200, { jsonrpc: "2.0", id: m?.id ?? null, error: { code: -32601, message: `method ${m?.method} is not available on /rpc` } });
  }
  try {
    const r = await fetch(FORK_URL, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(30000) });
    send(res, 200, await r.text(), { "content-type": TYPES[".json"], "cache-control": "no-store" });
  } catch {
    json(res, 200, { jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32603, message: "no local fork is answering" } });
  }
}

function serveFile(req, res, file, code = 200) {
  const ext = path.extname(file).toLowerCase();
  const rel = file.replace(/\\/g, "/");
  const headers = {
    "content-type": TYPES[ext] || "application/octet-stream",
    "cache-control": /\/web\/(fonts|img)\//.test(rel) && !rel.includes("/img/app/") ? "public, max-age=604800" : "no-cache",
  };
  if (ext === ".html") headers["content-security-policy"] = CSP;
  let data = fs.readFileSync(file);
  if (/^\.(html|css|js|mjs|json|svg|txt|md)$/.test(ext) && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
    data = zlib.gzipSync(data);
    headers["content-encoding"] = "gzip";
    headers.vary = "accept-encoding";
  }
  headers["content-length"] = data.length;
  send(res, code, req.method === "HEAD" ? undefined : data, headers);
}

const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };

// ---------------------------------------------------------------- /dl/
// server/dl.mjs (from the product build): only files named in web/dl/manifest.json exist, sent as attachments.
const dl = createDlHandler({ dir: path.join(WEB, "dl") });

function serveStatic(req, res, pathname) {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (PAGES[clean]) {
    const f = path.join(WEB, PAGES[clean]);
    if (isFile(f)) return serveFile(req, res, f);
  }
  const handed = HANDOVER.some((re) => re.test(pathname));
  const base = handed ? ROOT : WEB;
  const file = path.normalize(path.join(base, pathname));
  if (file.startsWith(base + path.sep) && isFile(file) && !file.startsWith(path.join(WEB, "src") + path.sep))
    return serveFile(req, res, file);
  const nf = path.join(WEB, "404.html");
  if (isFile(nf)) return serveFile(req, res, nf, 404);
  send(res, 404, "not found");
}

http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    if (pathname === "/rpc" && req.method === "POST") return await handleRpc(req, res);
    if (req.method === "POST" && (pathname === "/api/faucet" || pathname === "/api/relay")) {
      // same-origin pages only: another site in this browser must not drive the fork
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) return json(res, 403, { ok: false, error: "cross-origin" });
      try { return await (pathname === "/api/faucet" ? faucet(req, res) : relay(req, res)); }
      catch (e) { return json(res, 200, { ok: false, error: String(e.message).slice(0, 200) }); }
    }
    if (dl(req, res)) return;
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "method not allowed");
    if (pathname === "/api/manifest") return json(res, 200, manifest());
    if (pathname === "/api/status") return json(res, 200, await status());
    if (pathname === "/api/mainnet-code") return json(res, 200, await mainnetCode());
    return serveStatic(req, res, pathname);
  } catch (e) {
    console.error(new Date().toISOString(), e.message);
    if (!res.headersSent) send(res, 500, "server error");
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Sign Once site on http://127.0.0.1:${PORT}  (fork RPC ${FORK_URL})`));
