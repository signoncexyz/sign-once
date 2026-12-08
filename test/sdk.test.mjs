import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { encodeFunctionData } from "viem";
import jsQR from "jsqr";
import * as S from "../sdk/src/index.ts";

const seed = new Uint8Array(32).map((_, i) => i + 1);
const ID0 = { account: 0, generation: 0 };
const digest = S.keccak(S.utf8("sign once test digest"));
const flip = (hex, bit) => {
  const b = S.fromHex(hex);
  b[bit >> 3] ^= 1 << (bit & 7);
  return S.toHex(b);
};

// ------------------------------------------------------------------ seed

test("24 words: pinned vector, round trip, every kind of mistake is caught", () => {
  const words = S.seedToWords(seed);
  assert.equal(words.join(" "), "absurd avoid scissors anxiety gather lottery category door army half long cage bachelor another expect people blade school educate curtain scrub monitor lady beyond");
  assert.deepEqual([...S.wordsToSeed(words)], [...seed]);
  assert.deepEqual([...S.wordsToSeed(words.join("  ").toUpperCase())], [...seed]);
  assert.throws(() => S.wordsToSeed(words.slice(1)), /24 words/);
  assert.throws(() => S.wordsToSeed([...words.slice(0, 23), "zzzz"]), /not in the word list/);
  const swapped = words.slice();
  [swapped[3], swapped[4]] = [swapped[4], swapped[3]];
  assert.throws(() => S.wordsToSeed(swapped), /checksum/);
  let caught = 0;
  for (let i = 0; i < 24; i++) {
    const w = words.slice();
    w[i] = w[i] === "abandon" ? "ability" : "abandon";
    try { S.wordsToSeed(w); } catch { caught++; }
  }
  assert.ok(caught >= 23, "an 8-bit checksum catches all but about 1 in 256 single-word mistakes");
});

test("key derivation is pinned and separates accounts, generations and leaves", () => {
  const key = S.deriveKey(seed, ID0, 300);
  assert.equal(S.toHex(key.pubSeed), "0x88d690f69d6f4a9e0d1da9d3edbc43b4e28bfb0fa6bc6862c8c3f8adfeb318a3");
  assert.equal(S.toHex(S.leafHashOf(key.pubSeed, S.publicKey(key))), "0x047fbb464f813a8a4b0422d2b6dc211c271c95b0c100fe54891530295484a5c3");
  assert.equal(S.fingerprint(seed), "0x00762180");
  const seen = new Set([key.sk[0], S.deriveKey(seed, ID0, 301).sk[0], S.deriveKey(seed, { account: 1, generation: 0 }, 300).sk[0], S.deriveKey(seed, { account: 0, generation: 1 }, 300).sk[0], S.deriveKey(seed, { ...ID0, chainId: 1 }, 300).sk[0]].map(S.toHex));
  assert.equal(seen.size, 5, "the chain id is part of the derivation: the same seed never makes the same key on two chains");
  assert.notEqual(S.toHex(S.pubSeedOf(seed, ID0)), S.toHex(S.pubSeedOf(seed, { ...ID0, chainId: 1 })));
  assert.equal(S.toHex(S.pubSeedOf(seed, ID0)), S.toHex(S.pubSeedOf(seed, { ...ID0, chainId: 4663 })));
});

// ------------------------------------------------------------------ WOTS+

const key300 = S.deriveKey(seed, ID0, 300);
const pk300 = S.publicKey(key300);
const leaf300 = S.leafHashOf(key300.pubSeed, pk300);
const sig300 = S.sign(digest, key300);

test("WOTS+: sign / verify round trip and pinned signature elements", () => {
  assert.equal(S.toHex(S.leafFromSig(digest, sig300, key300.pubSeed, 300)), S.toHex(leaf300));
  assert.equal(sig300[0], "0x6df8094ce074f2732e0a6663d961872a771465efc46d5a4a42fc159e59b66049");
  assert.equal(sig300[66], "0x54a3c2886fe2b738f0d5626ad59e79303c9ae75bee4dc200957e8b2d67c04446");
  assert.equal(S.toHex(digest), "0x8c747eeeb9c424fb2c26d805b603f4df342eafe74abaf1fe95849137e330fa9e");
});

test("WOTS+: the checksum digits are right and cannot be gamed", () => {
  const d = S.digits(digest);
  assert.equal(d.length, 67);
  const csum = d.slice(0, 64).reduce((n, x) => n + 15 - x, 0);
  assert.equal((d[64] << 8) | (d[65] << 4) | d[66], csum);
  assert.deepEqual(S.digits(new Uint8Array(32)).slice(64), [3, 12, 0]); // all-zero message: csum = 960 = 0x3c0
  assert.deepEqual(S.digits(new Uint8Array(32).fill(255)).slice(64), [0, 0, 0]);
});

test("WOTS+: every element, several bits each, and the message all fail when flipped", () => {
  for (let i = 0; i < 67; i++) {
    for (const bit of [0, 7, 100, 255]) {
      const s = sig300.slice();
      s[i] = flip(s[i], bit);
      assert.notEqual(S.toHex(S.leafFromSig(digest, s, key300.pubSeed, 300)), S.toHex(leaf300), `element ${i} bit ${bit}`);
    }
  }
  for (let bit = 0; bit < 256; bit++) {
    const d2 = S.fromHex(flip(S.toHex(digest), bit));
    assert.notEqual(S.toHex(S.leafFromSig(d2, sig300, key300.pubSeed, 300)), S.toHex(leaf300), `message bit ${bit}`);
  }
});

test("WOTS+: the leaf number is bound into every mask, including leaf numbers above 255", () => {
  const hashes = new Set();
  for (const leaf of [0, 1, 255, 256, 257, 512, 768, 1023]) {
    const k = { pubSeed: key300.pubSeed, leaf, sk: key300.sk }; // same secret, different position in the tree
    hashes.add(S.toHex(S.leafHashOf(k.pubSeed, S.publicKey(k))));
  }
  assert.equal(hashes.size, 8);
  assert.notEqual(S.toHex(S.leafFromSig(digest, sig300, key300.pubSeed, 301)), S.toHex(leaf300));
  assert.notEqual(S.toHex(S.leafFromSig(digest, sig300, key300.pubSeed, 300 + 256)), S.toHex(leaf300));
});

// ------------------------------------------------------------------ Merkle tree (one full 1,024-key tree, about 20 s)

const tree = S.buildTree(seed, ID0);

test("tree: 1,024 leaves, a path for every leaf reaches the root, packing round-trips", () => {
  assert.equal(tree.levels[0].length, 1024);
  assert.equal(tree.levels[10].length, 1);
  assert.equal(S.toHex(tree.levels[0][300]), S.toHex(leaf300));
  for (let l = 0; l < 1024; l++) {
    const path = S.pathOf(tree, l).map(S.fromHex);
    assert.equal(S.toHex(S.rootFromPath(tree.levels[0][l], l, path)), tree.root);
  }
  const back = S.unpackTree(ID0, tree.pubSeed, S.packTree(tree));
  assert.equal(back.root, tree.root);
  assert.equal(S.packTree(tree).length, 2047 * 32);
  assert.notEqual(S.toHex(S.rootFromPath(tree.levels[0][5], 5, S.pathOf(tree, 6).map(S.fromHex))), tree.root);
});

// ------------------------------------------------------------------ actions

const ACCOUNT = "0x00000000000000000000000000000000000a11ce";
const AGENT = "0x00000000000000000000000000000000000a6e47";
const TSLA = S.tokenBySymbol("TSLA").address;
const USDG = S.tokenBySymbol("USDG").address;
const baseReq = { v: 1, chainId: 4663, account: ACCOUNT, root: tree.root, nonce: 0, nextLeaf: 0, deadline: 1_900_000_000 };
const ACTIONS = [
  { kind: "execute", target: "0x00000000000000000000000000000000000b0b00", value: 10n ** 18n, data: "0x", gasLimit: 200000n },
  { kind: "execute", target: TSLA, value: 0n, data: S.erc20TransferData("0x00000000000000000000000000000000000b0b00", 5n * 10n ** 18n), gasLimit: 200000n },
  { kind: "batch", gasLimit: 200000n, calls: [{ target: "0x00000000000000000000000000000000000b0b00", value: 1n, data: "0x" }, { target: USDG, value: 0n, data: S.erc20TransferData(AGENT, 10n) }] },
  { kind: "rotate", newRoot: "0x" + "11".repeat(32), newPubSeed: "0x" + "22".repeat(32) },
  { kind: "guardians", guardians: [AGENT, ACCOUNT, "0x00000000000000000000000000000000000b0b00"] },
  { kind: "grant", agent: AGENT, token: USDG, dailyCap: 100n * 10n ** 6n, endTime: 1_950_000_000n, payees: ["0x00000000000000000000000000000000000b0b00", ACCOUNT] },
  { kind: "revoke", agent: AGENT, token: S.ETH },
  { kind: "cancel" },
];

test("every action kind: sign, verify offline, tamper fails, bundle survives QR packing", () => {
  ACTIONS.forEach((action, i) => {
    const leaf = 17 + i * 130; // 17 ... 927: crosses the 256 / 512 / 768 boundaries
    const signed = S.signRequest(seed, ID0, tree, { ...baseReq, nonce: i, action }, leaf);
    assert.equal(S.verifySigned(signed, tree.pubSeed), true, action.kind);
    const bad = { ...signed, sig: signed.sig.slice() };
    bad.sig[40] = flip(bad.sig[40], 3);
    assert.equal(S.verifySigned(bad, tree.pubSeed), false);
    const moved = { ...signed, request: { ...signed.request, nonce: i + 1 } };
    assert.equal(S.verifySigned(moved, tree.pubSeed), false);
    const back = S.unpack(S.packSigned(signed));
    assert.equal(back.kind, "signed");
    assert.equal(S.verifySigned(back.signed, tree.pubSeed), true);
    assert.equal(S.relayCalldata(back.signed), S.relayCalldata(signed));
  });
});

test("the signer refuses a seed whose tree does not match the account root", () => {
  assert.throws(() => S.signRequest(seed, ID0, { ...tree, root: "0x" + "00".repeat(32) }, { ...baseReq, action: ACTIONS[0] }, 0), /does not match/);
});

test("relay calldata equals viem's encoding of the real contract ABI for all 7 actions", () => {
  const abi = JSON.parse(fs.readFileSync(new URL("../contracts/out/OnceAccount.sol/OnceAccount.json", import.meta.url), "utf8")).abi;
  ACTIONS.forEach((action, i) => {
    const signed = S.signRequest(seed, ID0, tree, { ...baseReq, nonce: i, action }, i);
    const auth = { leaf: BigInt(signed.leaf), sig: signed.sig, path: signed.path };
    const dl = BigInt(baseReq.deadline);
    const a = action;
    const expected = {
      execute: () => encodeFunctionData({ abi, functionName: "execute", args: [a.target, a.value, a.data, a.gasLimit, dl, auth] }),
      batch: () => encodeFunctionData({ abi, functionName: "executeBatch", args: [a.calls, a.gasLimit, dl, auth] }),
      rotate: () => encodeFunctionData({ abi, functionName: "rotateRoot", args: [a.newRoot, a.newPubSeed, dl, auth] }),
      guardians: () => encodeFunctionData({ abi, functionName: "setGuardians", args: [a.guardians, dl, auth] }),
      grant: () => encodeFunctionData({ abi, functionName: "grantAllowance", args: [a.agent, a.token, a.dailyCap, a.endTime, a.payees, dl, auth] }),
      revoke: () => encodeFunctionData({ abi, functionName: "revokeAllowance", args: [a.agent, a.token, dl, auth] }),
      cancel: () => encodeFunctionData({ abi, functionName: "cancelRecovery", args: [dl, auth] }),
    }[a.kind]();
    assert.equal(S.relayCalldata(signed).toLowerCase(), expected.toLowerCase(), a.kind);
  });
});

test("the digest binds chain, account, nonce, deadline and leaf", () => {
  const r = { ...baseReq, action: ACTIONS[0] };
  const d0 = S.toHex(S.actionDigest(r, 5));
  assert.notEqual(S.toHex(S.actionDigest({ ...r, chainId: 1 }, 5)), d0);
  assert.notEqual(S.toHex(S.actionDigest({ ...r, account: AGENT }, 5)), d0);
  assert.notEqual(S.toHex(S.actionDigest({ ...r, nonce: 1 }, 5)), d0);
  assert.notEqual(S.toHex(S.actionDigest({ ...r, deadline: r.deadline + 1 }, 5)), d0);
  assert.notEqual(S.toHex(S.actionDigest(r, 6)), d0);
  assert.notEqual(S.toHex(S.actionDigest({ ...r, root: "0x" + "ab".repeat(32) }, 5)), d0);
});

test("CREATE2 prediction is deterministic and depends on root and public seed", () => {
  const f = "0x" + "fa".repeat(20), impl = "0x" + "1c".repeat(20);
  const a = S.predictAccount(f, impl, tree.root, tree.pubSeed);
  assert.match(a, /^0x[0-9a-fA-F]{40}$/);
  assert.equal(a, S.predictAccount(f, impl, tree.root, tree.pubSeed));
  assert.notEqual(a, S.predictAccount(f, impl, flip(tree.root, 1), tree.pubSeed));
  assert.notEqual(a, S.predictAccount(f, impl, tree.root, flip(tree.pubSeed, 1)));
});

// ------------------------------------------------------------------ plain words

test("describe: known actions are plain words, anything else is an unknown call with a warning", () => {
  const send = S.describeAction(ACTIONS[0]);
  assert.equal(send.title, "Send 1 ETH");
  assert.equal(send.known, true);
  const tsla = S.describeAction(ACTIONS[1]);
  assert.equal(tsla.title, "Send 5 TSLA");
  const usdg = S.describeAction({ kind: "execute", target: USDG, value: 0n, data: S.erc20TransferData(AGENT, 12_340_000n), gasLimit: 1n });
  assert.equal(usdg.title, "Send 12.34 USDG");
  const unlimited = S.describeAction({ kind: "execute", target: TSLA, value: 0n, data: S.erc20ApproveData(AGENT, (1n << 256n) - 1n), gasLimit: 1n });
  assert.match(unlimited.title, /unlimited TSLA/);
  assert.ok(unlimited.warnings.some((w) => /Unlimited approval/.test(w)));
  const unknown = S.describeAction({ kind: "execute", target: AGENT, value: 5n, data: "0xdeadbeef00", gasLimit: 1n });
  assert.equal(unknown.known, false);
  assert.equal(unknown.title, "Unknown call");
  assert.ok(unknown.warnings.length > 0);
  const stranger = S.describeAction({ kind: "execute", target: AGENT, value: 0n, data: S.erc20TransferData(ACCOUNT, 1n), gasLimit: 1n });
  assert.ok(stranger.warnings.some((w) => /not one of the 14/.test(w)));
  const batch = S.describeAction(ACTIONS[2]);
  assert.match(batch.title, /Batch of 2 calls/);
  assert.equal(S.describeAction(ACTIONS[5]).title, "Let an agent spend up to 100 USDG a day");
  assert.equal(S.describeAction({ kind: "guardians", guardians: [S.ETH, S.ETH, S.ETH] }).title, "Turn guardians off");
  assert.equal(S.describeAction(ACTIONS[7]).title, "Cancel the guardian recovery");
  assert.equal(S.parseUnits("12.34", 6), 12_340_000n);
  assert.throws(() => S.parseUnits("1.1234567", 6));
});

test("the 14 known tokens match config/tokens.json", () => {
  const cfg = JSON.parse(fs.readFileSync(new URL("../config/tokens.json", import.meta.url), "utf8")).tokens;
  assert.equal(S.TOKENS.length, 14);
  for (const t of cfg) {
    const mine = S.tokenBySymbol(t.symbol);
    assert.equal(mine.address, t.address.toLowerCase());
    assert.equal(mine.decimals, t.decimals);
  }
});

// ------------------------------------------------------------------ air-gap transport

test("QR frames: any order, duplicates ignored, foreign or damaged frames refused", () => {
  const signed = S.signRequest(seed, ID0, tree, { ...baseReq, action: ACTIONS[0] }, 9);
  const payload = S.packSigned(signed);
  const frames = S.toFrames(payload);
  assert.ok(frames.length > 4 && frames.length < 20, "frames: " + frames.length);
  const asm = new S.FrameAssembler();
  const order = frames.map((_, i) => i).sort((a, b) => ((a * 7919) % 31) - ((b * 7919) % 31));
  let res;
  for (const i of [...order, order[0], order[1]]) res = asm.add(frames[i]);
  assert.equal(res.done, true);
  assert.deepEqual([...res.payload], [...payload]);
  assert.equal(S.verifySigned(S.unpack(res.payload).signed, tree.pubSeed), true);
  const other = S.toFrames(S.utf8("something else entirely"));
  const asm2 = new S.FrameAssembler();
  asm2.add(frames[0]);
  assert.throws(() => asm2.add(other[0]), /different transfer/);
  assert.throws(() => new S.FrameAssembler().add("hello"), /not a Sign Once frame/);
  const broken = frames.slice();
  const parts = broken[1].split("|");
  parts[4] = parts[4].slice(0, -2) + (parts[4].endsWith("AA") ? "BB" : "AA");
  broken[1] = parts.join("|");
  const asm3 = new S.FrameAssembler();
  assert.throws(() => broken.forEach((f) => asm3.add(f)), /checksum/);
});

test("a request survives packing and a QR image decodes with a camera-style reader (jsQR)", () => {
  const req = { ...baseReq, nextLeaf: 312, nonce: 312, action: null };
  const frames = S.toFrames(S.packRequest(req));
  assert.equal(frames.length, 1);
  const m = S.qrMatrix(frames[0]);
  const scale = 6, q = 4, size = (m.length + 2 * q) * scale;
  const rgba = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < m.length; r++) for (let c = 0; c < m.length; c++) if (m[r][c]) {
    for (let y = 0; y < scale; y++) for (let x = 0; x < scale; x++) {
      const o = (((r + q) * scale + y) * size + (c + q) * scale + x) * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = 0;
    }
  }
  const got = jsQR(rgba, size, size);
  assert.equal(got.data, frames[0]);
  const asm = new S.FrameAssembler();
  const out = S.unpack(asm.add(got.data).payload);
  assert.equal(out.request.nextLeaf, 312);
  assert.equal(S.qrSvg(frames[0]).startsWith("<svg"), true);
  assert.ok(S.qrTerminal(frames[0]).split("\n").length > 10);
});

// ------------------------------------------------------------------ encrypted seed export

test("seed export: AES-256-GCM, wrong password and damage are refused", async () => {
  const file = await S.encryptSeed(seed, "correct horse battery", S.fingerprint(seed), 1000);
  assert.equal(file.format, "sign-once-seed");
  assert.deepEqual([...(await S.decryptSeed(file, "correct horse battery"))], [...seed]);
  await assert.rejects(() => S.decryptSeed(file, "wrong password here"), /wrong password/);
  const damaged = { ...file, data: flip(file.data, 5) };
  await assert.rejects(() => S.decryptSeed(damaged, "correct horse battery"), /wrong password or damaged/);
  await assert.rejects(() => S.encryptSeed(seed, "short", "0x00", 1000), /at least 10/);
});
