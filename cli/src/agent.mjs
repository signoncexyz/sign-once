// once agent: an x402 demo. A local server answers "402 Payment Required"; the agent pays from its Sign Once allowance with
// its ordinary secp256k1 key and retries with the payment proof. Past the daily cap the CONTRACT refuses, not the CLI.
import http from "node:http";
import { encodeFunctionData, decodeEventLog, formatUnits, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import * as S from "../../sdk/src/index.ts";
import { ACCOUNT_ABI } from "./abi.mjs";
import { CliError, CHAIN_ID, connect } from "./chain.mjs";
import { needAddress } from "./commands.mjs";

const RESOURCE = "/premium-data";

/** The "shop": 402 without a payment, 200 once a mined AgentPaid event proves the right amount went to payTo. */
function startShop(chain, { account, token, payTo, price }) {
  const used = new Set();
  const server = http.createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url !== RESOURCE) return send(404, { error: "not found" });
    const proof = req.headers["x-payment"];
    if (!proof) {
      return send(402, { x402Version: 1, error: "payment required", accepts: [{ scheme: "exact", network: `robinhood-chain-${CHAIN_ID}`, asset: token, payTo, maxAmountRequired: price.toString(), resource: RESOURCE, description: "one premium data point", extra: { account } }] });
    }
    try {
      const { tx } = JSON.parse(Buffer.from(String(proof), "base64").toString());
      if (used.has(tx)) return send(402, { error: "this payment was already used" });
      const rc = await chain.receipt(tx);
      const paid = rc.status === "0x1" && rc.logs.some((l) => {
        if (l.address.toLowerCase() !== account.toLowerCase()) return false;
        try {
          const ev = decodeEventLog({ abi: ACCOUNT_ABI, data: l.data, topics: l.topics });
          return ev.eventName === "AgentPaid" && ev.args.to.toLowerCase() === payTo.toLowerCase() && ev.args.token.toLowerCase() === token.toLowerCase() && ev.args.amount >= price;
        } catch { return false; }
      });
      if (!paid) return send(402, { error: "no matching payment in that transaction" });
      used.add(tx);
      return send(200, { data: { value: Math.round(Math.random() * 1e6) / 100, note: "premium data point" } });
    } catch (e) {
      return send(402, { error: "bad payment proof: " + e.message });
    }
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

export async function agent(args, opts, out) {
  const account = needAddress(args[0]);
  const keyHex = opts.key || process.env.ONCE_AGENT_KEY;
  if (!keyHex) throw new CliError("the agent needs its own key: --key 0x... or ONCE_AGENT_KEY (a normal secp256k1 key; the account only trusts it inside the allowance)");
  const agentAcct = privateKeyToAccount(keyHex);
  const chain = connect(opts);
  chain.guardSend();
  const sym = opts.token || "USDG";
  const tok = S.tokenBySymbol(sym);
  if (!tok) throw new CliError(`unknown token ${sym}`);
  const price = parseUnits(String(opts.price || "20"), tok.decimals);
  const payTo = needAddress(opts.payee, "payee address (--payee)");
  const count = Number(opts.count || 3);
  const shop = await startShop(chain, { account, token: tok.address, payTo, price });
  const base = `http://127.0.0.1:${shop.address().port}`;
  out(`agent ${agentAcct.address} pays from ${account}`);
  out(`shop   ${base}${RESOURCE}  (x402: price ${formatUnits(price, tok.decimals)} ${tok.symbol} per request)\n`);
  let paid = 0n;
  try {
    for (let i = 1; i <= count; i++) {
      out(`request ${i}: GET ${RESOURCE}`);
      let r = await fetch(base + RESOURCE);
      if (r.status !== 402) throw new CliError("expected 402 from the shop, got " + r.status);
      const terms = (await r.json()).accepts[0];
      out(`  402 payment required: ${formatUnits(BigInt(terms.maxAmountRequired), tok.decimals)} ${tok.symbol} to ${terms.payTo}`);
      const data = encodeFunctionData({ abi: ACCOUNT_ABI, functionName: "agentPay", args: [terms.asset, terms.payTo, BigInt(terms.maxAmountRequired)] });
      const why = await chain.revertName(agentAcct.address, account, data);
      if (why) {
        out(`  REFUSED by the contract: ${why}${why === "OverDailyCap" ? ` (already paid ${formatUnits(paid, tok.decimals)} ${tok.symbol} today; the cap is in the signed allowance)` : ""}`);
        continue;
      }
      const sent = await chain.sendTx({ to: account, data, key: keyHex, gas: 300_000n });
      const rc = await chain.receipt(sent.hash);
      if (rc.status !== "0x1") { out("  payment transaction failed"); continue; }
      paid += BigInt(terms.maxAmountRequired);
      out(`  paid, tx ${sent.hash}  gas ${Number(BigInt(rc.gasUsed))}`);
      r = await fetch(base + RESOURCE, { headers: { "x-payment": Buffer.from(JSON.stringify({ tx: sent.hash, account })).toString("base64") } });
      out(`  retry with proof: ${r.status} ${JSON.stringify((await r.json()).data ?? {})}`);
    }
  } finally {
    shop.close();
  }
  out(`\ntotal paid by the agent: ${formatUnits(paid, tok.decimals)} ${tok.symbol}`);
  return paid;
}
