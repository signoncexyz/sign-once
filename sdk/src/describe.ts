// Turn an action into plain words for the offline signer's review screen. Anything the decoder does not
// recognise is shown as "unknown call" with a warning, never as a friendly sentence.
import { fromHex, toHex, checksumAddress } from "./bytes.ts";
import { selectorOf, erc20TransferData } from "./abi.ts";
import { ETH, type Action } from "./actions.ts";
import { tokenByAddress } from "./tokens.ts";

export interface Described {
  title: string;
  lines: { label: string; value: string }[];
  warnings: string[];
  known: boolean;
}

const hex = (b: Uint8Array): string => toHex(b).slice(2);
const SEL_TRANSFER = hex(selectorOf("transfer(address,uint256)"));
const SEL_APPROVE = hex(selectorOf("approve(address,uint256)"));
const MAX = (1n << 256n) - 1n;

export function formatUnits(v: bigint, decimals: number): string {
  const s = v.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

export function parseUnits(s: string, decimals: number): bigint {
  const m = /^(\d+)(?:\.(\d*))?$/.exec(s.trim());
  if (!m) throw new Error("not a number: " + s);
  const frac = (m[2] ?? "").padEnd(decimals, "0");
  if (frac.length > decimals) throw new Error("too many decimals");
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt(frac || "0");
}

const short = (a: string): string => {
  const c = checksumAddress(a);
  return c.slice(0, 8) + "..." + c.slice(-6);
};
const who = (a: string): string => {
  const t = tokenByAddress(a);
  return t ? `${t.symbol} token` : checksumAddress(a);
};

function describeCall(target: string, value: bigint, data: string): Described {
  const d = data.startsWith("0x") ? data.slice(2).toLowerCase() : data.toLowerCase();
  const warnings: string[] = [];
  if (d.length === 0) {
    return { title: `Send ${formatUnits(value, 18)} ETH`, known: true, warnings, lines: [{ label: "To", value: checksumAddress(target) }, { label: "Amount", value: `${formatUnits(value, 18)} ETH` }] };
  }
  const token = tokenByAddress(target);
  const isErc = d.length === 8 + 128 && (d.startsWith(SEL_TRANSFER) || d.startsWith(SEL_APPROVE));
  if (isErc && value === 0n) {
    const who32 = d.slice(8, 72);
    const amt = BigInt("0x" + d.slice(72, 136));
    const addr = "0x" + who32.slice(24);
    if (who32.slice(0, 24) !== "0".repeat(24)) warnings.push("The address field has junk in its upper bytes.");
    const sym = token ? token.symbol : "tokens";
    const amtText = token ? `${formatUnits(amt, token.decimals)} ${token.symbol}` : `${amt} base units (unknown token)`;
    if (!token) warnings.push("This token contract is not one of the 14 Sign Once knows by name. Check the address.");
    if (d.startsWith(SEL_TRANSFER)) {
      return { title: `Send ${amtText}`, known: true, warnings, lines: [{ label: "Token", value: token ? `${token.symbol} (${checksumAddress(target)})` : checksumAddress(target) }, { label: "To", value: checksumAddress(addr) }, { label: "Amount", value: amtText }] };
    }
    if (amt === MAX) warnings.push("Unlimited approval: the spender can take every " + sym + " this account ever holds.");
    return { title: `Let ${short(addr)} spend ${amt === MAX ? "unlimited " + sym : amtText}`, known: true, warnings, lines: [{ label: "Token", value: token ? `${token.symbol} (${checksumAddress(target)})` : checksumAddress(target) }, { label: "Spender", value: checksumAddress(addr) }, { label: "Allowance", value: amt === MAX ? "unlimited" : amtText }] };
  }
  warnings.push("Unknown call. Sign Once cannot explain this. Only sign it if you built it yourself.");
  return {
    title: "Unknown call",
    known: false,
    warnings,
    lines: [{ label: "Contract", value: who(target) === checksumAddress(target) ? checksumAddress(target) : `${who(target)} (${checksumAddress(target)})` }, { label: "ETH sent", value: `${formatUnits(value, 18)} ETH` }, { label: "Selector", value: "0x" + d.slice(0, 8) }, { label: "Data", value: `${d.length / 2} bytes` }],
  };
}

const when = (t: bigint | number): string => new Date(Number(t) * 1000).toISOString().replace(".000Z", " UTC").replace("T", " ");

export function describeAction(a: Action): Described {
  switch (a.kind) {
    case "execute":
      return describeCall(a.target, a.value, a.data);
    case "batch": {
      const parts = a.calls.map((c) => describeCall(c.target, c.value, c.data));
      return {
        title: `Batch of ${a.calls.length} calls, all or nothing`,
        known: parts.every((p) => p.known),
        warnings: parts.flatMap((p, i) => p.warnings.map((w) => `Call ${i + 1}: ${w}`)),
        lines: parts.map((p, i) => ({ label: `Call ${i + 1}`, value: p.title })),
      };
    }
    case "rotate":
      return { title: "Move to a fresh key tree", known: true, warnings: ["After this the old tree can no longer sign. Make sure your seed also covers the new tree."], lines: [{ label: "New root", value: a.newRoot }, { label: "New public seed", value: a.newPubSeed }] };
    case "guardians": {
      const off = a.guardians.every((g) => /^0x0{40}$/.test(g));
      return off
        ? { title: "Turn guardians off", known: true, warnings: ["Without guardians, a lost seed cannot be recovered."], lines: [] }
        : { title: "Set 3 recovery guardians (2 of 3, 7-day wait)", known: true, warnings: [], lines: a.guardians.map((g, i) => ({ label: `Guardian ${i + 1}`, value: checksumAddress(g) })) };
    }
    case "grant": {
      const t = a.token === ETH ? undefined : tokenByAddress(a.token);
      const sym = a.token === ETH ? "ETH" : t ? t.symbol : "tokens";
      const dec = a.token === ETH ? 18 : t ? t.decimals : 0;
      const warnings: string[] = [];
      if (!t && a.token !== ETH) warnings.push("Unknown token: the cap is in base units.");
      return {
        title: `Let an agent spend up to ${formatUnits(a.dailyCap, dec)} ${sym} a day`,
        known: true,
        warnings,
        lines: [{ label: "Agent key", value: checksumAddress(a.agent) }, { label: "Daily cap", value: `${formatUnits(a.dailyCap, dec)} ${sym}` }, { label: "Ends", value: when(a.endTime) }, ...a.payees.map((p, i) => ({ label: `Payee ${i + 1}`, value: checksumAddress(p) }))],
      };
    }
    case "revoke":
      return { title: "Stop an agent", known: true, warnings: [], lines: [{ label: "Agent key", value: checksumAddress(a.agent) }, { label: "Token", value: a.token === ETH ? "ETH" : who(a.token) }] };
    case "cancel":
      return { title: "Cancel the guardian recovery", known: true, warnings: [], lines: [] };
  }
}

export { erc20TransferData, fromHex };
