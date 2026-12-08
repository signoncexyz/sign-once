// once status | nonce | relay | create | predict : the online side of the air gap.
import fs from "node:fs";
import { encodeFunctionData, formatEther } from "viem";
import * as S from "../../sdk/src/index.ts";
import { ACCOUNT_ABI, FACTORY_ABI } from "./abi.mjs";
import { CliError, connect, factoryFor } from "./chain.mjs";

const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || "");
export function needAddress(a, what = "account address") {
  if (!isAddr(a)) throw new CliError(`expected a ${what} (0x and 40 hex characters), got "${a ?? ""}"`);
  return a;
}
const when = (t) => new Date(t * 1000).toISOString().replace(".000Z", "Z").replace("T", " ") + " UTC";

export async function status(args, opts, out) {
  const chain = connect(opts);
  const s = await chain.state(needAddress(args[0]));
  const dead = s.guardians.every((g) => /^0x0{40}$/.test(g));
  const lines = [
    `account        ${s.address}`,
    `network        ${chain.url}${chain.local ? "  (local fork)" : ""}`,
    `balance        ${formatEther(s.balance)} ETH`,
    `keys           ${s.leavesLeft} of 1,024 left in the current tree${s.leavesLeft <= 20 ? "  <- rotate soon" : ""}`,
    `next free key  ${s.nextFreeLeaf >= 1024 ? "none (tree is full: only guardian recovery can move control)" : s.nextFreeLeaf}`,
    `nonce          ${s.nonce}  (owner actions so far)`,
    `tree root      ${s.root}`,
    `guardians      ${dead ? "off" : s.guardians.join(", ") + "  (2 of 3, 7-day wait)"}`,
    `recovery       ${s.recoveryReadyAt ? `STARTED, can finish at ${when(s.recoveryReadyAt)}` : s.recoveryCollecting ? "a guardian has approved, waiting for a second one" : "none"}`,
  ];
  if (opts.json) out(JSON.stringify({ ...s, balance: s.balance.toString() }, null, 2));
  else out(lines.join("\n"));
  if (s.recoveryReadyAt) process.exitCode = 3; // scripts can alarm on this
  return s;
}

function parseActionOpts(opts) {
  if (opts.action) return S.fromJson(fs.readFileSync(opts.action, "utf8")); // an Action as JSON ({"$big":"1"} for big numbers)
  if (opts.send) {
    const [to, amount] = String(opts.send).split(":");
    return { kind: "execute", target: needAddress(to, "recipient"), value: S.parseUnits(amount, 18), data: "0x", gasLimit: 100000n };
  }
  if (opts.token) {
    const [sym, to, amount] = String(opts.token).split(":");
    const t = S.tokenBySymbol(sym);
    if (!t) throw new CliError(`unknown token ${sym}; known: ${S.TOKENS.map((x) => x.symbol).join(" ")}`);
    return { kind: "execute", target: t.address, value: 0n, data: S.erc20TransferData(needAddress(to, "recipient"), S.parseUnits(amount, t.decimals)), gasLimit: 200000n };
  }
  return null;
}

/** Prints the Request the offline app reads: the account's next free key and nonce, optionally with the action already filled in. */
export async function nonce(args, opts, out) {
  const chain = connect(opts);
  const s = await chain.state(needAddress(args[0]));
  const hours = Number(opts.hours || 24);
  const action = parseActionOpts(opts);
  const req = { v: 1, chainId: 4663, account: s.address, root: s.root, nonce: s.nonce, nextLeaf: s.nextFreeLeaf, deadline: (await chain.now()) + Math.round(hours * 3600), action };
  const frames = S.toFrames(S.packRequest(req));
  out(`next key ${s.nextFreeLeaf}, nonce ${s.nonce}, valid ${hours} h${action ? ", action: " + S.describeAction(action).title : ", the app asks what to sign"}`);
  if (opts.out) {
    fs.writeFileSync(opts.out, frames.join("\n") + "\n");
    fs.writeFileSync(opts.out + ".json", S.toJson(req));
    out(`wrote ${opts.out} (QR frames, one per line) and ${opts.out}.json`);
  }
  if (opts.svg) fs.writeFileSync(opts.svg, S.qrSvg(frames[0], { dark: "#0F0A08", light: "#FFF1E2" }));
  if (opts.animate && frames.length > 1) {
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < frames.length; i++) {
        out("\x1bc" + S.qrTerminal(frames[i]) + `\nframe ${i + 1} of ${frames.length}`);
        await new Promise((t) => setTimeout(t, 700));
      }
    }
  } else {
    frames.forEach((f, i) => out(S.qrTerminal(f) + (frames.length > 1 ? `\nframe ${i + 1} of ${frames.length}` : "")));
  }
  return req;
}

/** Reads a signed bundle from a JSON file, a text file of QR frames (one per line, any order), or a binary bundle. */
export function readSigned(file) {
  const raw = file === "-" ? fs.readFileSync(0) : fs.readFileSync(file);
  const text = raw.toString("utf8").trim();
  if (text.startsWith("{")) return S.fromJson(text);
  if (text.startsWith(S.FRAME_PREFIX)) {
    const asm = new S.FrameAssembler();
    let res;
    for (const line of text.split(/\s+/).filter(Boolean)) res = asm.add(line);
    if (!res?.done) throw new CliError(`only ${res?.have ?? 0} of ${res?.total ?? "?"} QR frames in ${file}; scan the rest and run again`);
    return S.unpack(res.payload).signed;
  }
  const u = S.unpack(new Uint8Array(raw));
  if (u.kind !== "signed") throw new CliError("this file is a request, not a signed bundle");
  return u.signed;
}

export async function relay(args, opts, out) {
  if (!args[0]) throw new CliError("usage: once relay <signed.json | frames.txt | signed.bin | ->");
  const signed = readSigned(args[0]);
  const chain = connect(opts);
  const acct = needAddress(signed.request.account);
  const s = await chain.state(acct);
  const d = S.describeAction(signed.request.action);
  out(`action     ${d.title}`);
  d.warnings.forEach((w) => out(`warning    ${w}`));
  const pubSeed = s.pubSeed;
  if (!S.verifySigned(signed, pubSeed)) throw new CliError("the signature does not verify against this account's key tree. Nothing was sent.");
  out(`signature  verified offline: key ${signed.leaf} is in the tree of ${acct}`);
  if (signed.request.nonce !== s.nonce) throw new CliError(`this bundle was made for nonce ${signed.request.nonce} but the account is at nonce ${s.nonce}. Sign again. Nothing was sent.`);
  if (signed.request.root.toLowerCase() !== s.root.toLowerCase()) throw new CliError("the account moved to a different key tree since this was signed. Nothing was sent.");
  const left = await chain.now();
  if (left > signed.request.deadline) throw new CliError(`expired at ${when(signed.request.deadline)}. Sign again. Nothing was sent.`);
  const data = S.relayCalldata(signed);
  const err = await chain.revertName(undefined, acct, data);
  if (err) throw new CliError(`the contract would refuse this (${err}). Nothing was sent.`);
  if (opts["dry-run"]) return out("dry run: the contract would accept it. Nothing sent.");
  const key = opts.key || process.env.ONCE_RELAYER_KEY;
  const sent = await chain.sendTx({ to: acct, data, key, from: opts.from, gas: 1_500_000n });
  const rc = await chain.receipt(sent.hash);
  out(`${rc.status === "0x1" ? "relayed" : "FAILED"}    tx ${sent.hash}  gas ${Number(BigInt(rc.gasUsed))}  block ${Number(BigInt(rc.blockNumber))}`);
  if (rc.status !== "0x1") process.exitCode = 1;
  return rc;
}

export async function predict(args, opts, out) {
  const [root, pubSeed] = args;
  const chain = connect(opts);
  const factory = needAddress(factoryFor(opts), "factory address (--factory)");
  const impl = (await chain.view(factory, FACTORY_ABI, "implementation"));
  const addr = S.predictAccount(factory, impl, root, pubSeed);
  out(addr);
  return addr;
}

/** Create the account at its predicted address (anyone can send this; the relayer only pays gas). */
export async function create(args, opts, out) {
  const [root, pubSeed] = args;
  if (!root || !pubSeed) throw new CliError("usage: once create <root> <pubSeed> --factory <address>   (the offline app shows both)");
  const chain = connect(opts);
  const factory = needAddress(factoryFor(opts), "factory address (--factory)");
  const addr = await predict(args, opts, () => {});
  if ((await chain.rpc("eth_getCode", [addr, "latest"])) !== "0x") return out(`already exists: ${addr}`);
  const data = encodeFunctionData({ abi: FACTORY_ABI, functionName: "createAccount", args: [root, pubSeed] });
  const sent = await chain.sendTx({ to: factory, data, key: opts.key || process.env.ONCE_RELAYER_KEY, from: opts.from, gas: 1_000_000n });
  const rc = await chain.receipt(sent.hash);
  out(`${rc.status === "0x1" ? "created" : "FAILED"}  ${addr}  tx ${sent.hash}  gas ${Number(BigInt(rc.gasUsed))}`);
  return addr;
}

export { ACCOUNT_ABI };
