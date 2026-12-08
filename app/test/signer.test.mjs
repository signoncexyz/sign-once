// The signing core end to end in node (no browser): tree from the SDK matches the Rust pin, the key is burned on
// disk BEFORE the signature exists, stale nonces and key reuse are refused, files and QR frames round-trip.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Minimal browser shims: the UI modules only touch localStorage on the browser path.
const store = new Map();
let failSave = false;
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => { if (failSave) throw new Error("disk full"); store.set(k, v); },
  removeItem: (k) => store.delete(k),
};

const S = await import("../ui/js/sdk.js");
const L = await import("../ui/js/logic.js");
const V = await import("../ui/js/vault.js");
const P = await import("../ui/js/platform.js");
const state = await import("../ui/js/state.js");
const signing = await import("../ui/js/signing.js");
const { Intake } = await import("../ui/js/intake.js");

const SEED = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const BOB = "0x00000000000000000000000000000000000b0b00";
const FACTORY = "0x00000000000000000000000000000000000f4c70";
const IMPL = "0x00000000000000000000000000000000000a0001";

const rust = readFileSync(fileURLToPath(new URL("../src-tauri/core/src/tree.rs", import.meta.url)), "utf8");
const pinned = (name) => new RegExp(`const ${name}: &str = "([0-9a-f]{64})"`).exec(rust)[1];

// one 1,024-leaf tree for the whole file (about 25 s in JS)
const tree = S.buildTree(SEED, { account: 0, generation: 0 });

test("the JS tree equals the vector pinned in the Rust tests (same seed bytes 1..32)", () => {
  assert.equal(tree.root, "0x" + pinned("PIN_ROOT"));
  assert.equal(tree.pubSeed, "0x" + pinned("PIN_PUB_SEED"));
  assert.equal(S.toHex(tree.levels[0][0]), "0x" + pinned("PIN_LEAF_0"));
  assert.equal(S.toHex(tree.levels[0][1023]), "0x" + pinned("PIN_LEAF_1023"));
  assert.equal(S.toHex(S.keccak(S.packTree(tree))), "0x" + pinned("PIN_PACKED_KECCAK"));
});

// ---------------------------------------------------------------- a vault with that tree
const account = () => state.accounts()[0];
const ADDRESS = S.predictAccount(FACTORY, IMPL, tree.root, tree.pubSeed);
const NOW = Math.floor(Date.now() / 1000);
const req = (over = {}) => ({ v: 1, chainId: 4663, account: ADDRESS, root: tree.root, nonce: 3, nextLeaf: 40, deadline: NOW + 900, action: null, ...over });
const send = (wei = 10n ** 17n) => ({ kind: "execute", target: BOB, value: wei, data: "0x", gasLimit: 200000n });

test.before(async () => {
  const data = {
    v: 1, seedHex: Buffer.from(SEED).toString("hex"), createdAt: Date.now(), settings: { factory: FACTORY, implementation: IMPL },
    accounts: [{ index: 0, name: "Account 1", generation: 0, trees: { 0: { root: tree.root, pubSeed: tree.pubSeed, packed: P.b64enc(S.packTree(tree)) } }, ledger: L.emptyLedger() }],
  };
  const { session, blob } = await V.createVault("correct horse battery", data, 2000);
  await P.vaultSave(blob);
  Object.assign(state.session, { crypto: session, vault: data, seed: Uint8Array.from(SEED), unlocked: true, hasVault: true, blob });
});

test("signing burns the key on disk before the signature exists", async () => {
  let atFirstChain = null;
  const out = await signing.signNow(req(), send(), () => {
    if (atFirstChain === null) atFirstChain = JSON.parse(JSON.stringify(account().ledger));
  });
  assert.equal(out.signed.leaf, 40);
  assert.deepEqual(atFirstChain.gens[0].used, [40], "the ledger already held the leaf when the first chain was signed");
  assert.equal(atFirstChain.maxNonce, 3);
  // and the encrypted file on disk really holds it
  const onDisk = await V.openVault(await P.vaultLoad(), "correct horse battery");
  assert.deepEqual(onDisk.data.accounts[0].ledger.gens[0].used, [40]);
  assert.ok(S.verifySigned(out.signed, tree.pubSeed));
  assert.equal(out.described.title, "Send 0.1 ETH");
});

test("a failed disk write means no signature is produced and no key is spent", async () => {
  const before = JSON.stringify(account().ledger);
  failSave = true;
  let chains = 0;
  await assert.rejects(signing.signNow(req({ nonce: 4 }), send(), () => { chains++; }), /disk full/);
  failSave = false;
  assert.equal(chains, 0, "nothing was signed");
  assert.equal(JSON.stringify(account().ledger), before, "memory state unchanged");
});

test("the same nonce signs again but with a NEW key; an older nonce is refused", async () => {
  const again = await signing.signNow(req({ nonce: 3, nextLeaf: 40 }), send(2n * 10n ** 17n));
  assert.equal(again.signed.leaf, 41, "leaf 40 is in the used-set");
  await signing.signNow(req({ nonce: 5, nextLeaf: 40 }), send());
  await assert.rejects(signing.signNow(req({ nonce: 4 }), send()), (e) => e instanceof L.Refusal && e.code === "STALE_NONCE" && /older than what this computer already signed/.test(e.message));
  assert.deepEqual(account().ledger.gens[0].used, [40, 41, 42]);
  assert.equal(account().ledger.maxNonce, 5);
});

test("a request for a tree this computer never built is refused", async () => {
  await assert.rejects(signing.signNow(req({ root: "0x" + "ab".repeat(32) }), send()), (e) => e instanceof L.Refusal && ["UNKNOWN_ACCOUNT", "ROOT_MISMATCH"].includes(e.code));
});

test("the signed file and the QR frames round-trip and still verify", async () => {
  const out = await signing.signNow(req({ nonce: 6, nextLeaf: 0, action: { kind: "cancel" } }), { kind: "cancel" });
  const fromFile = S.fromJson(new TextDecoder().decode(signing.signedFileBytes(out.signed)));
  assert.ok(S.verifySigned(fromFile, tree.pubSeed));
  const asm = new S.FrameAssembler();
  let done;
  for (const f of signing.signedFrames(out.signed)) done = asm.add(f);
  const u = S.unpack(done.payload);
  assert.equal(u.kind, "signed");
  assert.ok(S.verifySigned(u.signed, tree.pubSeed));
  assert.match(signing.signedFileName(out.signed), /^once-signed-[0-9a-f]{8}-n6-k\d+\.json$/);
});

test("intake reads frames in any order, JSON, a binary payload, and refuses a signed file", () => {
  const r = req({ action: send() });
  const frames = S.toFrames(S.packRequest(r), 120);
  assert.ok(frames.length > 2);
  const shuffled = [...frames].reverse();
  const a = new Intake();
  let res;
  for (const f of shuffled) res = a.feedFrame(f);
  assert.deepEqual(S.toJson(res.request), S.toJson(r));
  assert.equal(new Intake().feedText(S.toJson(r)).request.nonce, 3);
  assert.equal(new Intake().feedText(frames.join("\n")).request.account, ADDRESS);
  assert.equal(new Intake().feedBytes(S.packRequest(r)).request.nextLeaf, 40);
  assert.throws(() => new Intake().feedText("hello"), /not a Sign Once request/);
  assert.throws(() => new Intake().feedText("{nope"), /not valid JSON/);
  assert.throws(() => new Intake().feedText(S.toJson({ sig: [], request: r })), /signed file/);
  const partial = new Intake();
  partial.feedFrame(frames[0]);
  assert.equal(partial.progress.have, 1);
  assert.equal(partial.progress.total, frames.length);
  assert.throws(() => partial.feedFrame(S.toFrames(S.packRequest(req({ nonce: 9 })), 120)[1]), /different transfer/);
});

test("the vault on disk never holds the seed or words in clear", async () => {
  const raw = Buffer.from(await P.vaultLoad());
  assert.ok(!raw.includes(Buffer.from(Buffer.from(SEED).toString("hex"))));
  for (const w of S.seedToWords(SEED).slice(0, 3)) assert.ok(!raw.includes(Buffer.from(w)));
});
