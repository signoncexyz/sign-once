// Builds docs/gas.md from the Foundry gas tests (data/gas/*.json, cold account) and the fork run (real receipts in data/fork-run.json).
import fs from "node:fs";
const forge = {};
for (const f of fs.readdirSync("data/gas")) if (f.endsWith(".json")) forge[f.replace(".json", "")] = JSON.parse(fs.readFileSync(`data/gas/${f}`, "utf8"));
const run = fs.existsSync("data/fork-run.json") ? JSON.parse(fs.readFileSync("data/fork-run.json", "utf8")) : null;
const fmt = (n) => (n === undefined ? "n/a" : Number(n).toLocaleString("en-US"));
const rows = [
  ["execute_eth", "execute: send ETH", "execute_eth"],
  ["execute_erc20", "execute: ERC-20 transfer (mock token)", null],
  ["execute_stock", "execute: transfer a Robinhood stock token (TSLA)", "execute_stock"],
  ["batch_of_3", "batch of 3 calls, one signature", "batch_3"],
  ["rotate_root", "rotate to a fresh tree of 1,024 keys", "rotate_root"],
  ["set_guardians", "set 3 guardians", "set_guardians"],
  ["grant_allowance", "grant an agent allowance (1 payee)", "grant_allowance"],
  ["revoke_allowance", "revoke an allowance", "revoke_allowance"],
  ["cancel_recovery", "cancel a guardian recovery", "cancel_recovery"],
  ["agent_pay", "agent pays (ordinary key, no one-time signature)", "agent_pay"],
  ["create_account", "create the account (factory, once)", "create_account"],
];
const forkGas = (kind) => run?.steps.find((s) => s.kind === kind);
const lines = [];
lines.push("# Gas per action", "");
lines.push("Two measurements, both reproducible. Gas is EVM execution gas on a local anvil fork of Robinhood Chain (chain id 4663).", "Robinhood Chain is an Arbitrum-based chain: its fee also includes a charge for posting calldata to Ethereum, which anvil does not model, so read these as EVM gas, not as a fee quote.", "");
lines.push("- **forge** (`contracts/test/Gas.t.sol`, one test per action, cold account and cold storage): what a transaction doing this uses, including the 21,000 base cost and the calldata (Foundry charges a top-level call the intrinsic cost).");
lines.push("- **fork run** (`scripts/fork-run.mjs`, labelled \"fork run\" on the site): `gasUsed` of the real mined receipt (tx hashes in `data/fork-run.json`) and, from a call trace, the gas of the contract's own execution without the base and calldata part.", "");
lines.push("| action | fork run: tx gasUsed | fork run: contract execution only | forge: tx gasUsed | calldata bytes |", "|---|---:|---:|---:|---:|");
for (const [k, label, fk] of rows) {
  const g = forge[k];
  const f = fk ? forkGas(fk) : null;
  lines.push(`| ${label} | ${fmt(f?.gasUsed)} | ${fmt(f?.executionGas ?? undefined)} | ${fmt(g?.gasUsed)} | ${fmt(g?.calldataBytes ?? f?.calldataBytes)} |`);
}
const e = forge.execute_eth;
const fe = forkGas("execute_eth");
lines.push("", "## Reading the numbers", "");
if (e) lines.push(`- A single \`execute\` (send ETH) uses **${fmt(fe?.gasUsed ?? e.gasUsed)}** gas as a whole transaction on the fork (${fmt(e.gasUsed)} in the cold-account forge test)${fe?.executionGas ? `; the contract's own execution is ${fmt(fe.executionGas)} of that, the rest is the 21,000 base cost and about 2.7 KB of calldata` : ""}. The target was about 300k per action; every owner action lands between about 215k and 330k.`);
lines.push("- Most of it is the signature check: 67 hash chains walked to their end (on average about half of 15 steps each, two keccak256 per step), then 10 Merkle hashes.");
lines.push("- About 2.7 KB of calldata (the 67-element signature plus the 10-hash path) is paid for on every owner action. That is the price of a post-quantum signature; the agent path (`agentPay`) is a normal transaction and costs about 70k to 90k.");
lines.push("- A batch of 3 costs far less than 3 separate executes: one signature authorises all calls.");
lines.push("- The cost moves by roughly +/-30k from one signature to the next: the verifier walks each of the 67 chains from the digit the message reveals to the end, so a digest with small digits costs more than one with large digits.");
lines.push("- Warm-account numbers (a second action in the same block) are lower; the table is the cold, worst case.", "");
if (run) lines.push(`Fork run: ${run.at}, fork block ${fmt(run.forkBlock)}, account ${run.account}.`);
fs.writeFileSync("docs/gas.md", lines.join("\n") + "\n");
console.log("docs/gas.md written");
