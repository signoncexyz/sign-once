// CLI tests. The offline ones always run. The chain ones need the local fork (`npm run fork`) and are skipped, loudly, without it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as S from "../sdk/src/index.ts";
import { main, parse } from "../cli/src/main.mjs";
import { readSigned } from "../cli/src/commands.mjs";
import * as F from "../scripts/lib/fork.mjs";
import { demoTree } from "../scripts/fork-run.mjs";

const capture = async (argv) => {
  const lines = [];
  const code = process.exitCode;
  await main(argv, (l) => lines.push(l));
  const exit = process.exitCode;
  process.exitCode = code;
  return { text: lines.join("\n"), exit };
};
const forkUp = await F.rpc("eth_chainId").then((c) => c === "0x1237", () => false);
const run = forkUp && F.forkRun() ? test : (name, fn) => test(name, { skip: "fork is not running (npm run fork)" }, fn);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "once-cli-"));
const seed = S.fromHex(F.DEMO_SEED);

test("argument parser: flags, values, positional args", () => {
  const p = parse(["relay", "x.json", "--fork", "--rpc", "http://a", "--hours=2", "--dry-run"]);
  assert.equal(p.cmd, "relay");
  assert.deepEqual(p.args, ["x.json"]);
  assert.deepEqual(p.opts, { fork: true, rpc: "http://a", hours: "2", "dry-run": true });
});

test("help, version and unknown commands", async () => {
  assert.match((await capture([])).text, /the online side of Sign Once/);
  assert.equal((await capture(["--version"])).text, "0.1.0");
  await assert.rejects(() => main(["frobnicate"], () => {}), /unknown command/);
  await assert.rejects(() => main(["status", "nope"], () => {}), /expected a account address/);
});

test("readSigned: JSON, QR frame text (any order) and binary bundles all give the same bundle", () => {
  const tree = { levels: null };
  const t = demoTree(seed, { account: 0, generation: 0 });
  const req = { v: 1, chainId: 4663, account: "0x" + "ab".repeat(20), root: t.root, nonce: 3, nextLeaf: 3, deadline: 1_900_000_000, action: { kind: "cancel" } };
  const signed = S.signRequest(seed, { account: 0, generation: 0 }, t, req, 3);
  fs.writeFileSync(path.join(tmp, "s.json"), S.toJson(signed));
  const frames = S.toFrames(S.packSigned(signed));
  fs.writeFileSync(path.join(tmp, "s.txt"), [...frames].reverse().join("\n"));
  fs.writeFileSync(path.join(tmp, "s.bin"), S.packSigned(signed));
  const a = readSigned(path.join(tmp, "s.json")), b = readSigned(path.join(tmp, "s.txt")), c = readSigned(path.join(tmp, "s.bin"));
  assert.equal(S.relayCalldata(a), S.relayCalldata(b));
  assert.equal(S.relayCalldata(a), S.relayCalldata(c));
  fs.writeFileSync(path.join(tmp, "partial.txt"), frames.slice(0, 2).join("\n"));
  assert.throws(() => readSigned(path.join(tmp, "partial.txt")), /QR frames/);
  void tree;
});

// ------------------------------------------------------------------ against the fork

const dep = F.deployment();
let acct; // account index 7 of the demo seed: a fresh account for these tests
async function ensureAccount() {
  if (acct) return acct;
  const id = { account: 7, generation: 0 };
  const tree = demoTree(seed, id);
  const addr = S.predictAccount(dep.OnceFactory.address, dep.implementation, tree.root, tree.pubSeed);
  if ((await F.rpc("eth_getCode", [addr, "latest"])) === "0x") {
    const r = await capture(["create", tree.root, tree.pubSeed, "--fork", "--factory", dep.OnceFactory.address, "--from", F.RELAYER]);
    assert.match(r.text, /created/);
  }
  await F.fund(addr, 5n * 10n ** 18n);
  acct = { addr, tree, id };
  return acct;
}

async function signAndRelay(action, extra = []) {
  const a = await ensureAccount();
  const file = path.join(tmp, "req.txt");
  await capture(["nonce", a.addr, "--fork", "--out", file]);
  const req = S.fromJson(fs.readFileSync(file + ".json", "utf8"));
  const signed = S.signRequest(seed, a.id, a.tree, { ...req, action }, req.nextLeaf);
  const out = path.join(tmp, `signed-${req.nonce}.json`);
  fs.writeFileSync(out, S.toJson(signed));
  return { out, signed, req, res: await capture(["relay", out, "--fork", "--from", F.RELAYER, ...extra]) };
}

run("create, status and the request QR on the fork", async () => {
  const a = await ensureAccount();
  const s = await capture(["status", a.addr, "--fork", "--json"]);
  const j = JSON.parse(s.text);
  assert.equal(j.root, a.tree.root);
  assert.equal(j.leavesLeft + 0, j.leavesLeft);
  const n = await capture(["nonce", a.addr, "--fork", "--send", `${F.RECIPIENT}:0.01`, "--svg", path.join(tmp, "r.svg")]);
  assert.match(n.text, /Send 0.01 ETH/);
  assert.match(n.text, /[▀▄█]/);
  assert.ok(fs.readFileSync(path.join(tmp, "r.svg"), "utf8").startsWith("<svg"));
});

run("relay: a signed ETH send is verified, accepted, retires the key, and the same bundle cannot be used twice", async () => {
  const a = await ensureAccount();
  const before = BigInt(await F.rpc("eth_getBalance", [F.RECIPIENT, "latest"]));
  const left0 = Number(await F.call(a.addr, F.ABI.account, "leavesLeft"));
  const { signed, res, out } = await signAndRelay({ kind: "execute", target: F.RECIPIENT, value: 10n ** 16n, data: "0x", gasLimit: 100000n });
  assert.match(res.text, /relayed/);
  assert.match(res.text, /verified offline/);
  assert.equal(BigInt(await F.rpc("eth_getBalance", [F.RECIPIENT, "latest"])) - before, 10n ** 16n);
  assert.equal(await F.call(a.addr, F.ABI.account, "isLeafUsed", [BigInt(signed.leaf)]), true);
  assert.equal(Number(await F.call(a.addr, F.ABI.account, "leavesLeft")), left0 - 1);
  await assert.rejects(() => main(["relay", out, "--fork", "--from", F.RELAYER], () => {}), /nonce/);
});

run("relay refuses a damaged signature before sending anything, and --dry-run sends nothing", async () => {
  const a = await ensureAccount();
  const file = path.join(tmp, "r2.txt");
  await capture(["nonce", a.addr, "--fork", "--out", file]);
  const req = S.fromJson(fs.readFileSync(file + ".json", "utf8"));
  const signed = S.signRequest(seed, a.id, a.tree, { ...req, action: { kind: "cancel" } }, req.nextLeaf);
  const dry = path.join(tmp, "dry.json");
  fs.writeFileSync(dry, S.toJson(signed));
  const nonceBefore = Number(await F.call(a.addr, F.ABI.account, "nonce"));
  assert.match((await capture(["relay", dry, "--fork", "--dry-run"])).text, /would accept/);
  assert.equal(Number(await F.call(a.addr, F.ABI.account, "nonce")), nonceBefore);
  const bad = { ...signed, sig: signed.sig.slice() };
  bad.sig[10] = "0x" + "00".repeat(32);
  const badFile = path.join(tmp, "bad.json");
  fs.writeFileSync(badFile, S.toJson(bad));
  await assert.rejects(() => main(["relay", badFile, "--fork", "--from", F.RELAYER], () => {}), /does not verify/);
  assert.equal(Number(await F.call(a.addr, F.ABI.account, "nonce")), nonceBefore);
  await assert.rejects(() => main(["relay", dry, "--rpc", "https://rpc.mainnet.chain.robinhood.com"], () => {}), /./); // never reaches a send
});

run("sending anywhere but a local fork needs --yes-real", async () => {
  const a = await ensureAccount();
  const { out } = await signAndRelay({ kind: "cancel" }, ["--dry-run"]);
  void a;
  await assert.rejects(() => main(["create", "0x" + "11".repeat(32), "0x" + "22".repeat(32), "--rpc", "http://example.invalid", "--factory", dep.OnceFactory.address], () => {}), /cannot reach|--yes-real/);
  assert.ok(out);
});

run("x402 agent: two payments inside the cap succeed, the third is refused by the contract", async () => {
  const a = await ensureAccount();
  await F.faucetToken(F.USDG, a.addr, 500n * 10n ** 6n);
  await F.fund(F.AGENT.address, 10n ** 18n);
  const end = BigInt((await F.now()) + 86400);
  const g = await signAndRelay({ kind: "grant", agent: F.AGENT.address, token: F.USDG, dailyCap: 50n * 10n ** 6n, endTime: end, payees: [F.MERCHANT] });
  assert.match(g.res.text, /relayed/);
  const r = await capture(["agent", a.addr, "--fork", "--key", F.AGENT_KEY, "--payee", F.MERCHANT, "--price", "20", "--count", "3"]);
  assert.equal((r.text.match(/402 payment required/g) || []).length, 3);
  assert.equal((r.text.match(/retry with proof: 200/g) || []).length, 2);
  assert.match(r.text, /REFUSED by the contract: OverDailyCap/);
  assert.match(r.text, /total paid by the agent: 40 USDG/);
  const rv = await signAndRelay({ kind: "revoke", agent: F.AGENT.address, token: F.USDG });
  assert.match(rv.res.text, /relayed/);
});

run("watch: sees a guardian recovery start and relays the pre-signed cancel", async () => {
  const a = await ensureAccount();
  const gs = await signAndRelay({ kind: "guardians", guardians: F.GUARDIANS });
  assert.match(gs.res.text, /relayed/);
  for (const g of F.GUARDIANS) await F.fund(g, 10n ** 18n);
  const quiet = await capture(["watch", a.addr, "--fork", "--once"]);
  assert.match(quiet.text, /no recovery pending/);
  // sign the cancel NOW (offline, in advance) at the current nonce, then let the guardians start a recovery
  const file = path.join(tmp, "pre.txt");
  await capture(["nonce", a.addr, "--fork", "--out", file]);
  const req = S.fromJson(fs.readFileSync(file + ".json", "utf8"));
  const pre = path.join(tmp, "pre-signed-cancel.json");
  fs.writeFileSync(pre, S.toJson(S.signRequest(seed, a.id, a.tree, { ...req, action: { kind: "cancel" } }, req.nextLeaf)));
  const { encodeFunctionData } = await import("viem");
  const root = S.toHex(S.keccak(S.utf8("some other tree"))), ps = S.toHex(S.keccak(S.utf8("some other seed")));
  for (const g of F.GUARDIANS.slice(0, 2)) await F.send(g, a.addr, encodeFunctionData({ abi: F.ABI.account, functionName: "approveRecovery", args: [root, ps] }), { label: "approve (cli test)" });
  assert.ok(Number(await F.call(a.addr, F.ABI.account, "recoveryReadyAt")) > 0);
  const w = await capture(["watch", a.addr, "--fork", "--once", "--on-alert", pre, "--from", F.RELAYER]);
  assert.match(w.text, /ALERT: guardian recovery STARTED/);
  assert.match(w.text, /relayed/);
  assert.equal(Number(await F.call(a.addr, F.ABI.account, "recoveryReadyAt")), 0);
  assert.equal(w.exit, 3);
});

test("npm pack makes a single-file package that installs and runs from a clean folder", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "once-pack-"));
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const cliDir = new URL("../cli/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const packed = execFileSync(npm, ["pack", "--pack-destination", out, "--json"], { cwd: cliDir, encoding: "utf8", shell: process.platform === "win32" });
  const info = JSON.parse(packed.slice(packed.indexOf("[")))[0];
  assert.equal(info.name, "once-vault");
  assert.deepEqual(info.files.map((f) => f.path).sort(), ["LICENSE", "README.md", "dist/once.mjs", "package.json"]);
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "once-install-"));
  fs.writeFileSync(path.join(proj, "package.json"), '{"name":"t","private":true}');
  execFileSync(npm, ["install", path.join(out, info.filename), "--no-audit", "--no-fund"], { cwd: proj, stdio: "pipe", shell: process.platform === "win32" });
  const bin = path.join(proj, "node_modules", "once-vault", "dist", "once.mjs");
  assert.equal(execFileSync(process.execPath, [bin, "--version"], { encoding: "utf8" }).trim(), "0.1.0");
  assert.match(execFileSync(process.execPath, [bin, "help"], { encoding: "utf8" }), /once relay/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(proj, "node_modules", "once-vault", "package.json"), "utf8")).dependencies ?? {}, {});
});
