// The 1,024-leaf Merkle tree over WOTS+ leaf hashes (XMSS-style). node = keccak256(left ++ right).
import { concat, keccak, toHex, type Hex } from "./bytes.ts";
import { HEIGHT, LEAVES, leafHashOf, publicKey } from "./wots.ts";
import { deriveKey, pubSeedOf, type TreeId } from "./seed.ts";

export interface Tree {
  id: TreeId;
  pubSeed: Hex;
  root: Hex;
  /** levels[0] = 1024 leaf hashes ... levels[10] = [root]; every entry 32 bytes. Public data, safe to store. */
  levels: Uint8Array[][];
}

export function leafHash(seed: Uint8Array, t: TreeId, leaf: number): Uint8Array {
  const key = deriveKey(seed, t, leaf);
  const h = leafHashOf(key.pubSeed, publicKey(key));
  key.sk.forEach((s) => s.fill(0));
  return h;
}

export function buildLevels(leaves: Uint8Array[]): Uint8Array[][] {
  if (leaves.length !== LEAVES) throw new Error("a tree has exactly 1024 leaves");
  const levels = [leaves];
  for (let h = 0; h < HEIGHT; h++) {
    const prev = levels[h];
    const next: Uint8Array[] = [];
    for (let i = 0; i < prev.length; i += 2) next.push(keccak(concat(prev[i], prev[i + 1])));
    levels.push(next);
  }
  return levels;
}

/** Derive all 1,024 one-time public keys and the tree over them. About 2 million keccak calls; `onLeaf` reports progress. */
export function buildTree(seed: Uint8Array, id: TreeId, onLeaf?: (done: number) => void): Tree {
  const leaves: Uint8Array[] = [];
  for (let l = 0; l < LEAVES; l++) {
    leaves.push(leafHash(seed, id, l));
    onLeaf?.(l + 1);
  }
  const levels = buildLevels(leaves);
  return { id, pubSeed: toHex(pubSeedOf(seed, id)), root: toHex(levels[HEIGHT][0]), levels };
}

/** Merkle path of a leaf, leaf level first (10 siblings). */
export function pathOf(tree: Pick<Tree, "levels">, leaf: number): Hex[] {
  const out: Hex[] = [];
  let i = leaf;
  for (let h = 0; h < HEIGHT; h++) {
    out.push(toHex(tree.levels[h][i ^ 1]));
    i >>= 1;
  }
  return out;
}

export function rootFromPath(leafH: Uint8Array, leaf: number, path: Uint8Array[]): Uint8Array {
  let node = leafH;
  for (let h = 0; h < HEIGHT; h++) node = (leaf >> h) & 1 ? keccak(concat(path[h], node)) : keccak(concat(node, path[h]));
  return node;
}

/** Compact storage of a tree (2,047 nodes x 32 bytes) for the app: public data only. */
export function packTree(tree: Tree): Uint8Array {
  return concat(...tree.levels.flat());
}

export function unpackTree(id: TreeId, pubSeed: Hex, packed: Uint8Array): Tree {
  const levels: Uint8Array[][] = [];
  let o = 0;
  for (let h = 0, n = LEAVES; h <= HEIGHT; h++, n >>= 1) {
    const lv: Uint8Array[] = [];
    for (let i = 0; i < n; i++, o += 32) lv.push(packed.slice(o, o + 32));
    levels.push(lv);
  }
  return { id, pubSeed, root: toHex(levels[HEIGHT][0]), levels };
}
