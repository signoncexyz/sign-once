// Local anvil fork of Robinhood Chain for the website: `npm run fork`.
//   :8591  read-only pass-through to the public RPC (some networks block the host by DNS, so it is resolved over
//          DNS-over-HTTPS and called by IP with the right SNI; same approach as PERMAFROST server/rpc.mjs)
//   :8590  anvil, forking from :8591. Everything the site or the browser signer sends goes here and nowhere else.
// Nothing is ever sent to mainnet: the pass-through refuses every method that could write.
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const brand = JSON.parse(fs.readFileSync(path.join(ROOT, "brand.json"), "utf8"));
const RPC = new URL(process.env.MAINNET_RPC || "https://rpc.mainnet.chain.robinhood.com");
const ANVIL = process.env.ANVIL || [path.join(os.homedir(), ".foundry", "bin", "anvil.exe"), "anvil"].find((p) => fs.existsSync(p)) || "anvil";
const READ_ONLY = /^(eth_(chainId|blockNumber|getBalance|getCode|getStorageAt|getTransactionCount|getBlockByNumber|getBlockByHash|call|gasPrice|getLogs|getTransactionByHash|getTransactionReceipt|feeHistory|maxPriorityFeePerGas|estimateGas|getProof)|net_version|web3_clientVersion)$/;

async function lookup(host) {
  try {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${host}&type=A`, { headers: { accept: "application/dns-json" } });
    return (await r.json()).Answer?.filter((x) => x.type === 1).at(-1)?.data || null;
  } catch { return null; }
}
const ip = await lookup(RPC.hostname);

http.createServer(async (req, res) => {
  let body = "";
  for await (const d of req) body += d;
  let msg;
  try { msg = JSON.parse(body); } catch { return res.writeHead(400).end(); }
  if ([msg].flat().some((m) => !READ_ONLY.test(m.method || "")))
    return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32601, message: "read-only pass-through" } }));
  const up = https.request({ host: ip || RPC.hostname, servername: RPC.hostname, port: 443, path: RPC.pathname || "/", method: "POST", timeout: 25_000, headers: { host: RPC.host, "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, (r) => {
    res.writeHead(r.statusCode, { "content-type": "application/json" });
    r.pipe(res);
  });
  up.on("timeout", () => up.destroy(new Error("rpc timeout")));
  up.on("error", (e) => { if (!res.headersSent) res.writeHead(502); res.end(e.message); });
  up.end(body);
}).listen(brand.ports.fork_proxy, "127.0.0.1", () => {
  const anvil = spawn(ANVIL, ["--fork-url", `http://127.0.0.1:${brand.ports.fork_proxy}`, "--port", String(brand.ports.fork_anvil), "--host", "127.0.0.1", "--chain-id", String(brand.chain.id), "--silent"], { stdio: "inherit" });
  anvil.on("exit", (code) => process.exit(code ?? 1));
  anvil.on("error", (e) => { console.error("anvil did not start:", e.message); process.exit(1); });
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { anvil.kill(); process.exit(0); });
  console.log(`fork: anvil :${brand.ports.fork_anvil} from read-only pass-through :${brand.ports.fork_proxy}`);
});
