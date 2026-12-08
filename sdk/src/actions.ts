// Owner actions: the digests OnceAccount checks, the request/signed-bundle formats that cross the air gap,
// signing, and the calldata that relays a signed bundle. Must match contracts/src/OnceAccount.sol exactly
// (cross-tested with vm.ffi in contracts/test/CrossSdk.t.sol).
import { addr32, b32, concat, fromHex, keccak, toHex, u256, utf8, type Hex } from "./bytes.ts";
import { digits, sign, leafFromSig } from "./wots.ts";
import { deriveKey, type TreeId } from "./seed.ts";
import { pathOf, rootFromPath, type Tree } from "./tree.ts";
import { encodeCall, selectorOf, encAddress, encUint, encBytes32, encBytes, encAddressArray, encStaticAddrArray3, encAuth, encCalls, dynamic } from "./abi.ts";

const th = (s: string): Uint8Array => keccak(utf8(s));
export const T = {
  DOMAIN: th("Once.Account(uint256 chainId,address account,bytes32 root)"),
  EXECUTE: th("Once.Execute(address target,uint256 value,bytes32 dataHash,uint256 gasLimit)"),
  BATCH: th("Once.Batch(bytes32 callsHash,uint256 gasLimit)"),
  ROTATE: th("Once.RotateRoot(bytes32 newRoot,bytes32 newPubSeed)"),
  GUARDIANS: th("Once.SetGuardians(address g0,address g1,address g2)"),
  GRANT: th("Once.GrantAllowance(address agent,address token,uint256 dailyCap,uint256 endTime,bytes32 payeesHash)"),
  REVOKE: th("Once.RevokeAllowance(address agent,address token)"),
  CANCEL: th("Once.CancelRecovery()"),
  ACTION: th("Once.Action(bytes32 typehash,bytes32 domain,uint256 nonce,uint256 deadline,uint256 leaf,bytes32 payload)"),
};
export const ETH: Hex = "0x0000000000000000000000000000000000000000";

export interface Call { target: string; value: bigint; data: string }

export type Action =
  | { kind: "execute"; target: string; value: bigint; data: string; gasLimit: bigint }
  | { kind: "batch"; calls: Call[]; gasLimit: bigint }
  | { kind: "rotate"; newRoot: string; newPubSeed: string }
  | { kind: "guardians"; guardians: [string, string, string] }
  | { kind: "grant"; agent: string; token: string; dailyCap: bigint; endTime: bigint; payees: string[] }
  | { kind: "revoke"; agent: string; token: string }
  | { kind: "cancel" };

/** What the online side hands to the offline signer. Numbers that can exceed 2^53 are decimal strings in JSON. */
export interface Request {
  v: 1;
  chainId: number;
  account: string;
  root: string;
  nonce: number;
  nextLeaf: number; // lowest unused leaf the chain reported
  deadline: number; // unix seconds
  action: Action | null; // null = state only (the app asks what to sign)
}

export interface Signed {
  v: 1;
  request: Request & { action: Action };
  leaf: number;
  digest: Hex;
  sig: Hex[];
  path: Hex[];
}

export function domainSeparator(chainId: bigint | number, account: string, root: string): Uint8Array {
  return keccak(concat(T.DOMAIN, u256(BigInt(chainId)), addr32(account), b32(root)));
}

export function callsHash(calls: Call[]): Uint8Array {
  let h: Uint8Array = new Uint8Array(32);
  for (const c of calls) h = keccak(concat(h, addr32(c.target), u256(c.value), keccak(fromHex(c.data))));
  return h;
}

export function payeesHash(payees: string[]): Uint8Array {
  return keccak(concat(...payees.map(addr32)));
}

/** typehash and payload hash of an action (the second half of the signed digest). */
export function payloadOf(a: Action): { typehash: Uint8Array; payload: Uint8Array } {
  switch (a.kind) {
    case "execute":
      return { typehash: T.EXECUTE, payload: keccak(concat(T.EXECUTE, addr32(a.target), u256(a.value), keccak(fromHex(a.data)), u256(a.gasLimit))) };
    case "batch":
      return { typehash: T.BATCH, payload: keccak(concat(T.BATCH, callsHash(a.calls), u256(a.gasLimit))) };
    case "rotate":
      return { typehash: T.ROTATE, payload: keccak(concat(T.ROTATE, b32(a.newRoot), b32(a.newPubSeed))) };
    case "guardians":
      return { typehash: T.GUARDIANS, payload: keccak(concat(T.GUARDIANS, ...a.guardians.map(addr32))) };
    case "grant":
      return { typehash: T.GRANT, payload: keccak(concat(T.GRANT, addr32(a.agent), addr32(a.token), u256(a.dailyCap), u256(a.endTime), payeesHash(a.payees))) };
    case "revoke":
      return { typehash: T.REVOKE, payload: keccak(concat(T.REVOKE, addr32(a.agent), addr32(a.token))) };
    case "cancel":
      return { typehash: T.CANCEL, payload: keccak(T.CANCEL) };
  }
}

/** The 32-byte digest the one-time key signs: binds chain, account, root, nonce, deadline, leaf and the action. */
export function actionDigest(r: Request & { action: Action }, leaf: number): Uint8Array {
  const { typehash, payload } = payloadOf(r.action);
  const dom = domainSeparator(r.chainId, r.account, r.root);
  return keccak(concat(T.ACTION, typehash, dom, u256(r.nonce), u256(r.deadline), u256(leaf), payload));
}

/** Sign a request with the key of `leaf`. `tree` is the public tree of the account's current generation. */
export function signRequest(seed: Uint8Array, id: TreeId, tree: Pick<Tree, "levels" | "root">, req: Request & { action: Action }, leaf: number, onChain?: (i: number, d: number) => void): Signed {
  if (tree.root.toLowerCase() !== req.root.toLowerCase()) throw new Error("this seed's tree does not match the account root");
  const digest = actionDigest(req, leaf);
  const key = deriveKey(seed, id, leaf);
  const sig = sign(digest, key, onChain);
  key.sk.forEach((s) => s.fill(0));
  return { v: 1, request: req, leaf, digest: toHex(digest), sig, path: pathOf(tree, leaf) };
}

/** Offline check of a signed bundle: does the signature + path reach the account root? */
export function verifySigned(s: Signed, pubSeed: string): boolean {
  const digest = actionDigest(s.request, s.leaf);
  if (toHex(digest) !== s.digest.toLowerCase()) return false;
  const leafH = leafFromSig(digest, s.sig, fromHex(pubSeed), s.leaf);
  return toHex(rootFromPath(leafH, s.leaf, s.path.map(fromHex))) === s.request.root.toLowerCase();
}

export { digits };

// ------------------------------------------------------------------ relay calldata

/** The transaction data that submits a signed bundle to the account. Anyone can send it. */
export function relayCalldata(s: Signed): Hex {
  const a = s.request.action;
  const auth = encAuth(s.leaf, s.sig, s.path);
  const dl = encUint(s.request.deadline);
  switch (a.kind) {
    case "execute":
      return encodeCall("execute(address,uint256,bytes,uint256,uint256,(uint256,bytes32[67],bytes32[10]))", [encAddress(a.target), encUint(a.value), dynamic(encBytes(a.data)), encUint(a.gasLimit), dl, auth]);
    case "batch":
      return encodeCall("executeBatch((address,uint256,bytes)[],uint256,uint256,(uint256,bytes32[67],bytes32[10]))", [dynamic(encCalls(a.calls)), encUint(a.gasLimit), dl, auth]);
    case "rotate":
      return encodeCall("rotateRoot(bytes32,bytes32,uint256,(uint256,bytes32[67],bytes32[10]))", [encBytes32(a.newRoot), encBytes32(a.newPubSeed), dl, auth]);
    case "guardians":
      return encodeCall("setGuardians(address[3],uint256,(uint256,bytes32[67],bytes32[10]))", [encStaticAddrArray3(a.guardians), dl, auth]);
    case "grant":
      return encodeCall("grantAllowance(address,address,uint256,uint256,address[],uint256,(uint256,bytes32[67],bytes32[10]))", [encAddress(a.agent), encAddress(a.token), encUint(a.dailyCap), encUint(a.endTime), dynamic(encAddressArray(a.payees)), dl, auth]);
    case "revoke":
      return encodeCall("revokeAllowance(address,address,uint256,(uint256,bytes32[67],bytes32[10]))", [encAddress(a.agent), encAddress(a.token), dl, auth]);
    case "cancel":
      return encodeCall("cancelRecovery(uint256,(uint256,bytes32[67],bytes32[10]))", [dl, auth]);
  }
}

export { selectorOf };

// ------------------------------------------------------------------ JSON (bigint-safe)

export function toJson(x: unknown): string {
  return JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? { $big: v.toString() } : v));
}
export function fromJson<T>(s: string): T {
  return JSON.parse(s, (_k, v) => (v && typeof v === "object" && "$big" in v ? BigInt(v.$big) : v)) as T;
}
