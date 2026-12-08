// Account-side math the SDK needs without a node: the CREATE2 address of an account.
// Must match OnceFactory.predict exactly (cross-tested against the fork).
import { b32, concat, fromHex, keccak, toHex, checksumAddress, type Hex } from "./bytes.ts";

export function saltOf(root: string, pubSeed: string): Uint8Array {
  return keccak(concat(b32(root), b32(pubSeed)));
}

/** Address of the EIP-1167 clone the factory creates for the first tree (root, pubSeed). */
export function predictAccount(factory: string, implementation: string, root: string, pubSeed: string): Hex {
  const init = concat(fromHex("0x3d602d80600a3d3981f3363d3d373d3d3d363d73"), fromHex(implementation), fromHex("0x5af43d82803e903d91602b57fd5bf3"));
  const h = keccak(concat(fromHex("0xff"), fromHex(factory), saltOf(root, pubSeed), keccak(init)));
  return checksumAddress(toHex(h.slice(12)));
}
