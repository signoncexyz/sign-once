// Talking to the chain: JSON-RPC, account state, sending a transaction. Real-money networks need an explicit --yes-real.
import { decodeFunctionResult, encodeFunctionData, decodeErrorResult } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ACCOUNT_ABI, ERC20_ABI } from "./abi.mjs";
import networks from "../../config/networks.json" with { type: "json" };

// config/networks.json is the one place the network addresses live (the offline app reads the same file at build time).
const NET = Object.fromEntries(networks.networks.map((n) => [n.id, n]));
export const MAINNET_RPC = NET.robinhood.rpc;
export const FORK_RPC = NET.fork.rpc;
export const CHAIN_ID = NET.robinhood.chainId;

/** Factory address: --factory, then ONCE_FACTORY, then the network entry. Empty entry = not deployed yet. */
export function factoryFor(opts) {
  const given = opts.factory || process.env.ONCE_FACTORY;
  if (given) return given;
  const net = opts.fork ? NET.fork : NET.robinhood;
  if (!net.factory) throw new CliError(`${net.name}: not live yet. There is no Sign Once factory on this network (config/networks.json is empty). Use --fork for the local test network, or pass --factory.`);
  return net.factory;
}

export class CliError extends Error {}

export function connect(opts) {
  const url = opts.rpc || process.env.ONCE_RPC || (opts.fork ? FORK_RPC : MAINNET_RPC);
  const local = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(url);
  let id = 0;
  async function rpc(method, params = []) {
    let r;
    try {
      r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    } catch (e) {
      throw new CliError(`cannot reach ${url} (${e.cause?.code || e.message}). Start the fork with "npm run fork" or pass --rpc.`);
    }
    const j = await r.json();
    if (j.error) {
      const e = new Error(j.error.message || "rpc error");
      e.code = j.error.code;
      e.data = j.error.data;
      throw e;
    }
    return j.result;
  }
  const guardSend = () => {
    if (!local && !opts["yes-real"]) {
      throw new CliError(`${url} is not a local fork. Sending a real transaction needs --yes-real. Nothing was sent.`);
    }
  };
  async function view(to, abi, functionName, args = []) {
    const data = await rpc("eth_call", [{ to, data: encodeFunctionData({ abi, functionName, args }) }, "latest"]);
    return decodeFunctionResult({ abi, functionName, data });
  }
  const account = (a) => ({
    nonce: () => view(a, ACCOUNT_ABI, "nonce"),
    root: () => view(a, ACCOUNT_ABI, "root"),
    pubSeed: () => view(a, ACCOUNT_ABI, "pubSeed"),
    leavesLeft: () => view(a, ACCOUNT_ABI, "leavesLeft"),
    nextFreeLeaf: () => view(a, ACCOUNT_ABI, "nextFreeLeaf"),
  });
  async function state(address) {
    const code = await rpc("eth_getCode", [address, "latest"]);
    if (code === "0x") throw new CliError(`no Sign Once account at ${address} on ${url} (chain ${Number(await rpc("eth_chainId"))}).`);
    const a = account(address);
    const [root, pubSeed, nonce, leavesLeft, nextFreeLeaf, recoveryReadyAt, recoveryCollecting, recoveryEpoch, balance] = await Promise.all([
      a.root(), a.pubSeed(), a.nonce(), a.leavesLeft(), a.nextFreeLeaf(),
      view(address, ACCOUNT_ABI, "recoveryReadyAt"), view(address, ACCOUNT_ABI, "recoveryCollecting"), view(address, ACCOUNT_ABI, "recoveryEpoch"),
      rpc("eth_getBalance", [address, "latest"]),
    ]);
    const guardians = await Promise.all([0, 1, 2].map((i) => view(address, ACCOUNT_ABI, "guardians", [BigInt(i)])));
    return { address, root, pubSeed, nonce: Number(nonce), leavesLeft: Number(leavesLeft), nextFreeLeaf: Number(nextFreeLeaf), recoveryReadyAt: Number(recoveryReadyAt), recoveryCollecting, recoveryEpoch: Number(recoveryEpoch), guardians, balance: BigInt(balance) };
  }
  async function now() {
    return Number((await rpc("eth_getBlockByNumber", ["latest", false])).timestamp);
  }
  async function receipt(hash) {
    for (let i = 0; i < 600; i++) {
      const r = await rpc("eth_getTransactionReceipt", [hash]);
      if (r) return r;
      await new Promise((t) => setTimeout(t, local ? 50 : 1000));
    }
    throw new CliError("no receipt for " + hash);
  }
  /** Sign and send with a private key (ONCE_RELAYER_KEY, --key) or, on a local fork, from an unlocked account. */
  async function sendTx({ to, data, value = 0n, key, from, gas }) {
    guardSend();
    const params = { to, data, value: "0x" + value.toString(16) };
    if (key) {
      const acct = privateKeyToAccount(key);
      const estimate = gas ?? BigInt(await rpc("eth_estimateGas", [{ ...params, from: acct.address }])) * 12n / 10n;
      const nonce = Number(await rpc("eth_getTransactionCount", [acct.address, "pending"]));
      const gasPrice = BigInt(await rpc("eth_gasPrice"));
      const raw = await acct.signTransaction({ chainId: CHAIN_ID, to, data, value, gas: estimate, nonce, type: "eip1559", maxFeePerGas: gasPrice * 2n, maxPriorityFeePerGas: 0n });
      return { hash: await rpc("eth_sendRawTransaction", [raw]), from: acct.address };
    }
    if (!local) throw new CliError("set ONCE_RELAYER_KEY (a funded key that pays gas) or pass --key. Anyone can relay; the relayer only pays gas.");
    const sender = from || (await rpc("eth_accounts"))[0];
    if (!sender) throw new CliError("the fork has no unlocked account; pass --from <address> or --key");
    const gasHex = gas !== undefined ? "0x" + gas.toString(16) : "0x" + (6_000_000).toString(16);
    return { hash: await rpc("eth_sendTransaction", [{ ...params, from: sender, gas: gasHex }]), from: sender };
  }
  /** What the contract would answer to this call: null if it would succeed, else the custom error name. */
  async function revertName(from, to, data) {
    try {
      await rpc("eth_call", [{ from, to, data }, "latest"]);
      return null;
    } catch (e) {
      const hex = typeof e.data === "string" ? e.data : e.data?.data;
      if (hex && hex.length >= 10) {
        try { return decodeErrorResult({ abi: ACCOUNT_ABI, data: hex }).errorName; } catch { return hex.slice(0, 10); }
      }
      return e.message;
    }
  }
  return { url, local, rpc, view, account, state, now, receipt, sendTx, revertName, guardSend };
}

export function erc20(chain, token) {
  return { balanceOf: (who) => chain.view(token, ERC20_ABI, "balanceOf", [who]) };
}
