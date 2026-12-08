// The fork run: on the local anvil fork of Robinhood Chain, create a Sign Once account, fund it, and walk the whole product
// with REAL one-time signatures from the SDK: send, batch, stock-token transfer, grant an allowance, agent pays twice, the
// third payment is refused, revoke, guardian recovery start + owner cancel, rotate. Every tx hash and gas used goes into
// data/fork-run.json (labelled "fork run" everywhere the website shows it). Run through `npm run fork` (first start) or
// directly with `node scripts/fork-run.mjs` while the fork is up (it then adds a second account; it never reuses leaves).
import fs from "node:fs";
import path from "node:path";
import { encodeFunctionData, formatEther } from "viem";
import * as F from "./lib/fork.mjs";
import * as S from "../sdk/src/index.ts";

const log = (m) => console.log(`[fork-run] ${m}`);
const U = (n) => BigInt(n) * 10n ** 6n; // USDG has 6 decimals
const E = (n) => BigInt(Math.round(n * 1e6)) * 10n ** 12n; // ether, to 6 decimals

/** Public demo tree (about 20 s to derive the first time, then cached in data/). */
export function demoTree(seed, id) {
  const file = path.join(F.DATA, `demo-tree-a${id.account}-g${id.generation}.bin`);
  const pubSeed = S.toHex(S.pubSeedOf(seed, id));
  if (fs.existsSync(file)) return S.unpackTree(id, pubSeed, new Uint8Array(fs.readFileSync(file)));
  log(`deriving 1,024 one-time keys for account ${id.account} generation ${id.generation} ...`);
  const tree = S.buildTree(seed, id);
  fs.writeFileSync(file, S.packTree(tree));
  return tree;
}

/** Gas of the contract's own execution (the delegatecall into the implementation), from a call trace; null if the node cannot trace. */
async function traceExecutionGas(hash) {
  try {
    const t = await F.rpc("debug_traceTransaction", [hash, { tracer: "callTracer" }]);
    const inner = t.calls?.find((c) => c.type === "DELEGATECALL");
    return inner ? Number(BigInt(inner.gasUsed)) : null;
  } catch {
    return null;
  }
}

export async function runForkRun() {
  const dep = F.deployment();
  if (!dep) throw new Error("no deployment: start the fork first (npm run fork)");
  const factory = dep.OnceFactory.address;
  const seed = S.fromHex(F.DEMO_SEED);
  const forkBlock = Number(await F.rpc("eth_blockNumber"));
  await F.fund(F.RELAYER);
  await F.fund(F.AGENT.address, 10n ** 18n);
  for (const g of F.GUARDIANS) await F.fund(g, 10n ** 18n);

  const steps = [];
  const refusals = [];

  async function newAccount(accountIndex) {
    const id = { account: accountIndex, generation: 0 };
    const tree = demoTree(seed, id);
    const predicted = S.predictAccount(factory, dep.implementation, tree.root, tree.pubSeed);
    const t0 = performance.now();
    const rc = await F.write(F.RELAYER, factory, F.ABI.factory, "createAccount", [tree.root, tree.pubSeed], `createAccount (demo ${accountIndex})`);
    const address = await F.call(factory, F.ABI.factory, "predict", [tree.root, tree.pubSeed]);
    if (address.toLowerCase() !== predicted.toLowerCase()) throw new Error("SDK predicted a different CREATE2 address than the factory");
    steps.push({ id: `create-${accountIndex}`, kind: "create_account", title: "Create the account (CREATE2, address known before deployment)", account: address, tx: rc.transactionHash, block: Number(BigInt(rc.blockNumber)), gasUsed: Number(BigInt(rc.gasUsed)), calldataBytes: 68, predictedBySdk: predicted, ms: Math.round(performance.now() - t0) });
    log(`account ${accountIndex}: ${address} (SDK predicted the same before deployment), gas ${Number(BigInt(rc.gasUsed))}`);
    return { id, tree, address };
  }

  /** Sign the next action with the next free one-time key and relay it from the relayer. */
  async function act(acc, kind, title, action, extra = {}) {
    const root = await F.call(acc.address, F.ABI.account, "root");
    const nonce = Number(await F.call(acc.address, F.ABI.account, "nonce"));
    const leaf = Number(await F.call(acc.address, F.ABI.account, "nextFreeLeaf"));
    const deadline = (await F.now()) + 3600;
    const tree = acc.tree.root === root ? acc.tree : acc.next;
    const req = { v: 1, chainId: 4663, account: acc.address, root, nonce, nextLeaf: leaf, deadline, action };
    const t0 = performance.now();
    const signed = S.signRequest(seed, tree.id, tree, req, leaf);
    const signMs = performance.now() - t0;
    if (!S.verifySigned(signed, tree.pubSeed)) throw new Error("offline verification failed");
    const data = S.relayCalldata(signed);
    const rc = await F.send(F.RELAYER, acc.address, data, { label: `${kind} (nonce ${nonce}, leaf ${leaf})` });
    const executionGas = await traceExecutionGas(rc.transactionHash);
    const left = Number(await F.call(acc.address, F.ABI.account, "leavesLeft"));
    const step = {
      id: `${kind}-${nonce}`, kind, title, account: acc.address, nonceBefore: nonce, nonceAfter: Number(await F.call(acc.address, F.ABI.account, "nonce")), leaf, leavesLeft: left,
      digest: signed.digest, tx: rc.transactionHash, block: Number(BigInt(rc.blockNumber)), gasUsed: Number(BigInt(rc.gasUsed)), calldataBytes: (data.length - 2) / 2,
      executionGas, signMsNode: Math.round(signMs), submittedBy: F.RELAYER, described: S.describeAction(action).title, ...extra,
    };
    steps.push(step);
    log(`${kind}: nonce ${nonce} -> ${step.nonceAfter}, leaf ${leaf} retired, ${left} of 1,024 keys left, gas ${step.gasUsed}`);
    return step;
  }

  async function refuse(what, expected, from, to, data, sendIt) {
    const observed = await F.revertName(from, to, data);
    const entry = { what, expected, observed, refused: observed === expected };
    if (sendIt) {
      const rc = sendIt === "agent"
        ? await F.sendSigned(F.AGENT, to, data, { label: `refused: ${what}`, allowRevert: true })
        : await F.send(from, to, data, { label: `refused: ${what}`, allowRevert: true });
      entry.tx = rc.transactionHash;
      entry.status = rc.status === "0x1" ? "success" : "reverted";
      entry.gasUsed = Number(BigInt(rc.gasUsed));
    }
    if (!entry.refused) throw new Error(`expected ${expected} for "${what}", got ${observed}`);
    refusals.push(entry);
    log(`refused (${expected}): ${what}`);
    return entry;
  }

  // ---------------------------------------------------------------- account 0: the whole product
  const A = await newAccount(0);
  const acct = A.address;
  const tokenBal = async (t, who) => F.call(t, F.ERC20_ABI, "balanceOf", [who]);
  const depositRc = await F.send(F.RELAYER, acct, "0x", { value: 5n * 10n ** 18n, label: "deposit 5 ETH (demo)" });
  steps.push({ id: "deposit-eth", kind: "deposit", title: "Anyone can fund the address, before or after it exists", account: acct, tx: depositRc.transactionHash, block: Number(BigInt(depositRc.blockNumber)), gasUsed: Number(BigInt(depositRc.gasUsed)), calldataBytes: 0 });
  await F.faucetToken(F.USDG, acct, U(1000));
  await F.faucetToken(F.TSLA, acct, 20n * 10n ** 18n);
  const before = { eth: formatEther(BigInt(await F.rpc("eth_getBalance", [acct, "latest"]))), usdg: String(await tokenBal(F.USDG, acct)), tsla: String(await tokenBal(F.TSLA, acct)) };

  await act(A, "execute_eth", "Send 0.25 ETH", { kind: "execute", target: F.RECIPIENT, value: E(0.25), data: "0x", gasLimit: 100000n });
  await act(A, "execute_stock", "Send 2 TSLA (a Robinhood stock token)", { kind: "execute", target: F.TSLA, value: 0n, data: S.erc20TransferData(F.RECIPIENT, 2n * 10n ** 18n), gasLimit: 200000n });
  await act(A, "batch_3", "Batch of 3, all or nothing: ETH + USDG + TSLA", {
    kind: "batch", gasLimit: 200000n,
    calls: [{ target: F.RECIPIENT, value: E(0.1), data: "0x" }, { target: F.USDG, value: 0n, data: S.erc20TransferData(F.RECIPIENT, U(25)) }, { target: F.TSLA, value: 0n, data: S.erc20TransferData(F.RECIPIENT, 10n ** 18n) }],
  });

  // ---- agent allowance (x402): the agent has an ordinary secp256k1 key, the cap is enforced by the contract
  const end = BigInt((await F.now()) + 30 * 86400);
  await act(A, "grant_allowance", "Let an agent spend up to 50 USDG a day, only to one payee, for 30 days", { kind: "grant", agent: F.AGENT.address, token: F.USDG, dailyCap: U(50), endTime: end, payees: [F.MERCHANT] });
  const pay = (to, amount) => encodeFunctionData({ abi: F.ABI.account, functionName: "agentPay", args: [F.USDG, to, amount] });
  for (const n of [1, 2]) {
    const rc = await F.sendSigned(F.AGENT, acct, pay(F.MERCHANT, U(20)), { label: `agent pays 20 USDG (${n})` });
    steps.push({ id: `agent-pay-${n}`, kind: "agent_pay", title: `Agent pays 20 USDG to the shop (payment ${n} of 2 inside the 50 USDG daily cap)`, account: acct, tx: rc.transactionHash, block: Number(BigInt(rc.blockNumber)), gasUsed: Number(BigInt(rc.gasUsed)), calldataBytes: 100, submittedBy: F.AGENT.address, signedWith: "ordinary secp256k1 key (no one-time key used)" });
    log(`agent_pay ${n}: 20 USDG, gas ${Number(BigInt(rc.gasUsed))}`);
  }
  await refuse("third payment of 20 USDG would pass the 50 USDG daily cap", "OverDailyCap", F.AGENT.address, acct, pay(F.MERCHANT, U(20)), "agent");
  await refuse("agent pays a payee that is not on the list", "PayeeNotListed", F.AGENT.address, acct, pay(F.RECIPIENT, U(1)), "agent");
  await refuse("someone else's key tries to use the agent allowance", "AllowanceInactive", F.RECIPIENT, acct, pay(F.MERCHANT, U(1)), null);
  await act(A, "revoke_allowance", "Revoke the agent with one signature", { kind: "revoke", agent: F.AGENT.address, token: F.USDG });
  await refuse("agent tries again after the revoke", "AllowanceInactive", F.AGENT.address, acct, pay(F.MERCHANT, U(1)), "agent");

  // ---- guardians: 2 of 3, 7-day timelock, owner cancels
  await act(A, "set_guardians", "Set 3 recovery guardians (2 of 3, 7-day wait)", { kind: "guardians", guardians: F.GUARDIANS });
  const proposalRoot = S.toHex(S.keccak(S.utf8("guardians propose this tree (demo)")));
  const proposalSeed = S.toHex(S.keccak(S.utf8("guardians propose this seed (demo)")));
  const approve = (r, ps) => encodeFunctionData({ abi: F.ABI.account, functionName: "approveRecovery", args: [r, ps] });
  for (const [i, g] of F.GUARDIANS.slice(0, 2).entries()) {
    const rc = await F.send(g, acct, approve(proposalRoot, proposalSeed), { label: `guardian ${i + 1} approves recovery` });
    steps.push({ id: `guardian-approve-${i + 1}`, kind: "approve_recovery", title: `Guardian ${i + 1} backs a new key tree`, account: acct, tx: rc.transactionHash, block: Number(BigInt(rc.blockNumber)), gasUsed: Number(BigInt(rc.gasUsed)), calldataBytes: 68, submittedBy: g });
  }
  const readyAt = Number(await F.call(acct, F.ABI.account, "recoveryReadyAt"));
  log(`recovery started, can finish at ${new Date(readyAt * 1000).toISOString()} (7 days)`);
  await refuse("finishing the recovery before the 7 days are over", "RecoveryNotReady", F.RELAYER, acct, encodeFunctionData({ abi: F.ABI.account, functionName: "finishRecovery", args: [proposalRoot, proposalSeed] }), null);
  await act(A, "cancel_recovery", "Owner cancels the recovery with any valid one-time signature", { kind: "cancel" }, { recoveryReadyAtBefore: readyAt });
  const after = {
    recoveryReadyAt: Number(await F.call(acct, F.ABI.account, "recoveryReadyAt")), recoveryEpoch: Number(await F.call(acct, F.ABI.account, "recoveryEpoch")),
    eth: formatEther(BigInt(await F.rpc("eth_getBalance", [acct, "latest"]))), usdg: String(await tokenBal(F.USDG, acct)), tsla: String(await tokenBal(F.TSLA, acct)),
    merchantUsdg: String(await tokenBal(F.USDG, F.MERCHANT)),
  };
  if (after.recoveryReadyAt !== 0) throw new Error("recovery was not cancelled");
  await refuse("replaying an old signed bundle", "BadSignature", F.RELAYER, acct, S.relayCalldata(S.signRequest(seed, A.id, A.tree, { v: 1, chainId: 4663, account: acct, root: A.tree.root, nonce: 0, nextLeaf: 0, deadline: (await F.now()) + 3600, action: { kind: "cancel" } }, 0)), null);

  // ---------------------------------------------------------------- account 1: rotate to a fresh key tree
  const B = await newAccount(1);
  B.next = demoTree(seed, { account: 1, generation: 1 });
  const rootBefore = await F.call(B.address, F.ABI.account, "root");
  await act(B, "rotate_root", "Move to a fresh tree of 1,024 keys", { kind: "rotate", newRoot: B.next.root, newPubSeed: B.next.pubSeed }, { rootBefore, rootAfter: B.next.root });
  if ((await F.call(B.address, F.ABI.account, "root")) !== B.next.root) throw new Error("rotate did not take");
  await F.send(F.RELAYER, B.address, "0x", { value: 10n ** 18n, label: "deposit 1 ETH (demo B)" });
  await act(B, "execute_eth_after_rotate", "Send 0.1 ETH from the fresh tree (leaf 0 of tree 2)", { kind: "execute", target: F.RECIPIENT, value: E(0.1), data: "0x", gasLimit: 100000n });

  const gasByKind = {};
  for (const s of steps) if (s.gasUsed !== undefined) gasByKind[s.kind] = s.gasUsed;
  const run = {
    label: "fork run",
    note: "Local anvil fork of Robinhood Chain mainnet (chain id 4663). Demo accounts from a PUBLIC fork-only seed. Not mainnet, no real funds.",
    at: new Date().toISOString(), forkBlock, chainId: 4663, factory, implementation: dep.implementation,
    account: acct, accountTree: { root: A.tree.root, pubSeed: A.tree.pubSeed, leaves: 1024 },
    rotateDemoAccount: B.address, agent: F.AGENT.address, merchant: F.MERCHANT, recipient: F.RECIPIENT, guardians: F.GUARDIANS, relayer: F.RELAYER,
    balances: { before, after }, steps, refusals, gasByKind,
    keysRetiredOnDemoAccount: steps.filter((s) => s.account === acct && s.leaf !== undefined).length,
  };
  fs.writeFileSync(F.FORK_RUN_FILE, JSON.stringify(run, null, 2));
  log(`written ${path.relative(F.ROOT, F.FORK_RUN_FILE)}: ${steps.length} transactions, ${refusals.length} refusals`);
  return run;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
  await runForkRun();
}
