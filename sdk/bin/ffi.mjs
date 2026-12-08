// vm.ffi bridge for contracts/test/CrossSdk.t.sol: the Solidity tests ask the TypeScript SDK for keys, roots and signed
// actions, then the contracts verify them. Output is ABI-encoded hex on stdout. Trees are cached in sdk/.cache.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeAbiParameters, parseAbiParameters } from "viem";
import * as S from "../src/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(here, "..", ".cache");
fs.mkdirSync(CACHE, { recursive: true });

function treeFor(seedHex, generation) {
  const seed = S.fromHex(seedHex);
  const id = { account: 0, generation: Number(generation) };
  const file = path.join(CACHE, `tree-${S.fingerprint(seed).slice(2)}-g${generation}.bin`);
  const pubSeed = S.toHex(S.pubSeedOf(seed, id));
  if (fs.existsSync(file)) return { seed, id, tree: S.unpackTree(id, pubSeed, new Uint8Array(fs.readFileSync(file))) };
  const tree = S.buildTree(seed, id);
  fs.writeFileSync(file, S.packTree(tree));
  return { seed, id, tree };
}

// JSON from Solidity side: every integer is a decimal string.
function reviveAction(a) {
  const big = (x) => BigInt(x);
  switch (a.kind) {
    case "execute": return { ...a, value: big(a.value), gasLimit: big(a.gasLimit) };
    case "batch": return { ...a, gasLimit: big(a.gasLimit), calls: a.calls.map((c) => ({ ...c, value: big(c.value) })) };
    case "grant": return { ...a, dailyCap: big(a.dailyCap), endTime: big(a.endTime) };
    default: return a;
  }
}

const [cmd, ...args] = process.argv.slice(2);
let out;
if (cmd === "tree") {
  const [seedHex, generation] = args;
  const { tree } = treeFor(seedHex, generation);
  out = encodeAbiParameters(parseAbiParameters("bytes32 pubSeed, bytes32 root"), [tree.pubSeed, tree.root]);
} else if (cmd === "sign") {
  // sign <seed> <generation> <request-json> <leaf>
  const [seedHex, generation, json, leafS] = args;
  const { seed, id, tree } = treeFor(seedHex, generation);
  const j = JSON.parse(json);
  const req = { ...j, action: reviveAction(j.action) };
  const signed = S.signRequest(seed, id, tree, req, Number(leafS));
  out = encodeAbiParameters(parseAbiParameters("bytes32 digest, bytes32[67] sig, bytes32[10] path, bytes callData"), [signed.digest, signed.sig, signed.path, S.relayCalldata(signed)]);
} else if (cmd === "wots") {
  // wots <seed> <generation> <leaf> <digest>: the raw signature and leaf hash, to compare with the Solidity reference signer
  const [seedHex, generation, leafS, digestHex] = args;
  const seed = S.fromHex(seedHex);
  const id = { account: 0, generation: Number(generation) };
  const key = S.deriveKey(seed, id, Number(leafS));
  const sig = S.sign(S.fromHex(digestHex), key);
  const leaf = S.toHex(S.leafHashOf(key.pubSeed, S.publicKey(key)));
  out = encodeAbiParameters(parseAbiParameters("bytes32 leafHash, bytes32[67] sig"), [leaf, sig]);
} else if (cmd === "predict") {
  const [factory, impl, root, pubSeed] = args;
  out = encodeAbiParameters(parseAbiParameters("address"), [S.predictAccount(factory, impl, root, pubSeed)]);
} else if (cmd === "describe") {
  const [json] = args;
  const j = JSON.parse(json);
  out = encodeAbiParameters(parseAbiParameters("string"), [S.describeAction(reviveAction(j)).title]);
} else {
  console.error("unknown ffi command " + cmd);
  process.exit(2);
}
process.stdout.write(out);
