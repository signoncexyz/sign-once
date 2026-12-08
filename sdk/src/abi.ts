// A deliberately tiny ABI encoder: only the shapes OnceAccount and ERC-20 need. Parts are either static (a fixed
// number of 32-byte words) or dynamic (offset in the head, body in the tail). Cross-tested against forge.
import { concat, fromHex, keccak, toHex, u256, utf8, addr32, b32, type Hex } from "./bytes.ts";
import type { Call } from "./actions.ts";

export interface Part { head: Uint8Array; tail?: Uint8Array }

export const selectorOf = (sig: string): Uint8Array => keccak(utf8(sig)).slice(0, 4);

export const encAddress = (a: string): Part => ({ head: addr32(a) });
export const encUint = (v: bigint | number): Part => ({ head: u256(v) });
export const encBytes32 = (h: string): Part => ({ head: b32(h) });
export const encStaticAddrArray3 = (a: string[]): Part => ({ head: concat(...a.map(addr32)) });
export const dynamic = (tail: Uint8Array): Part => ({ head: new Uint8Array(0), tail });

function pad32(b: Uint8Array): Uint8Array {
  const rem = b.length % 32;
  return rem ? concat(b, new Uint8Array(32 - rem)) : b;
}

/** bytes body: length word + padded data. Use with dynamic(). */
export function encBytes(data: string | Uint8Array): Uint8Array {
  const b = typeof data === "string" ? fromHex(data) : data;
  return concat(u256(b.length), pad32(b));
}

export function encAddressArray(a: string[]): Uint8Array {
  return concat(u256(a.length), ...a.map(addr32));
}

/** Auth = (uint256 leaf, bytes32[67] sig, bytes32[10] path): fully static, 78 words. */
export function encAuth(leaf: number, sig: string[], path: string[]): Part {
  if (sig.length !== 67 || path.length !== 10) throw new Error("bad auth shape");
  return { head: concat(u256(leaf), ...sig.map(b32), ...path.map(b32)) };
}

/** Call[] body: count, offsets, then each (address,uint256,bytes) tuple. */
export function encCalls(calls: Call[]): Uint8Array {
  const items = calls.map((c) => concat(addr32(c.target), u256(c.value), u256(96), encBytes(c.data)));
  let off = calls.length * 32;
  const offsets: Uint8Array[] = [];
  for (const it of items) {
    offsets.push(u256(off));
    off += it.length;
  }
  return concat(u256(calls.length), ...offsets, ...items);
}

export function encodeCall(signature: string, parts: Part[]): Hex {
  // Static tuple inputs (Auth) sit inline in the head; dynamic parts get an offset word in the head.
  const headLen = parts.reduce((n, p) => n + (p.tail ? 32 : p.head.length), 0);
  let off = headLen;
  const heads: Uint8Array[] = [];
  const tails: Uint8Array[] = [];
  for (const p of parts) {
    if (p.tail) {
      heads.push(u256(off));
      tails.push(p.tail);
      off += p.tail.length;
    } else heads.push(p.head);
  }
  return toHex(concat(selectorOf(signature), ...heads, ...tails));
}

// ------------------------------------------------------------------ small encoders for display and tests

export const erc20TransferData = (to: string, amount: bigint): Hex => encodeCall("transfer(address,uint256)", [encAddress(to), encUint(amount)]);
export const erc20ApproveData = (spender: string, amount: bigint): Hex => encodeCall("approve(address,uint256)", [encAddress(spender), encUint(amount)]);
