// One-off: print the pinned tree vector (seed bytes 1..32, account 0, generation 0) from the SDK sources.
import { buildTree, packTree, pathOf } from "../../sdk/src/index.ts";
import { keccak_256 } from "@noble/hashes/sha3";
const seed = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const t = buildTree(seed, { account: 0, generation: 0 });
const packed = packTree(t);
console.log(JSON.stringify({ root: t.root, pubSeed: t.pubSeed, packedKeccak: "0x" + Buffer.from(keccak_256(packed)).toString("hex"), leaf0: Buffer.from(t.levels[0][0]).toString("hex"), leaf1023: Buffer.from(t.levels[0][1023]).toString("hex"), path1023: pathOf(t, 1023).slice(0, 2) }, null, 1));
