// npm run fork: read-only mainnet proxy (:8591) + anvil fork of Robinhood Chain mainnet (:8590), then
//   - first run: deploy OnceFactory and record the "fork run" (scripts/fork-run.mjs) into data/fork-run.json
//   - later runs: re-fork at the newest mainnet block and replay data/journal.jsonl (same addresses, same history)
// Never touches mainnet state. `--fresh` wipes the journal and deploys again.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startMainnetProxy } from "./rpc-proxy.mjs";
import * as F from "./lib/fork.mjs";
import { runForkRun } from "./fork-run.mjs";

const ANVIL = process.env.ANVIL || path.join(os.homedir(), ".foundry", "bin", "anvil.exe");
const fresh = process.argv.includes("--fresh");
const log = (m) => console.log(`[fork] ${m}`);

await startMainnetProxy(F.PORTS.fork_proxy);
log(`mainnet proxy (read-only) on :${F.PORTS.fork_proxy}`);
const anvil = spawn(ANVIL, ["--fork-url", F.MAINNET_PROXY, "--port", String(F.PORTS.fork_anvil), "--chain-id", "4663", "--auto-impersonate", "--silent", "--timeout", "60000", "--no-rate-limit", "--code-size-limit", "100000", ...(process.env.ANVIL_ARGS || "").split(" ").filter(Boolean)], { stdio: "inherit" });
process.on("SIGINT", () => { anvil.kill(); process.exit(0); });
process.on("exit", () => anvil.kill());
for (let i = 0; ; i++) {
  try { await F.rpc("eth_chainId"); break; } catch { if (i > 240) throw new Error("anvil did not start"); await new Promise((t) => setTimeout(t, 500)); }
}
log(`anvil fork on :${F.PORTS.fork_anvil} at block ${Number(await F.rpc("eth_blockNumber"))}`);
F.writeAbiJson();

if (fresh) for (const f of [F.JOURNAL, F.FORK_RUN_FILE, F.DEPLOY_FILE]) if (fs.existsSync(f)) fs.rmSync(f);
if (fs.existsSync(F.JOURNAL) && F.deployment() && F.forkRun()) {
  await F.refresh(log);
} else {
  if (fs.existsSync(F.JOURNAL)) fs.rmSync(F.JOURNAL);
  F.writeForkState({ forkBlock: Number(await F.rpc("eth_blockNumber")), seededAt: Math.floor(Date.now() / 1000), replayed: 0 });
  const dep = await F.deploy();
  log(`deployed OnceFactory ${dep.OnceFactory.address}, implementation ${dep.implementation}, gas ${dep.OnceFactory.gasUsed}`);
  await runForkRun();
}
log(`ready: OnceFactory ${F.deployment().OnceFactory.address}`);
fs.writeFileSync(path.join(F.DATA, "fork.pid"), String(process.pid));
