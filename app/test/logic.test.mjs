// Pure rules of the signer: stale nonce, leaf allocation, used-set persistence, reserved leaf, root match.
import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../ui/js/logic.js";
import { openVault, createVault, sealVault } from "../ui/js/vault.js";

const ACCT = "0x00000000000000000000000000000000000a11ce";
const ROOT0 = "0x" + "11".repeat(32);
const ROOT1 = "0x" + "22".repeat(32);
const NOW = 1_800_000_000_000;

const account = (over = {}) => ({
  index: 0,
  name: "Account 1",
  generation: 0,
  trees: { 0: { root: ROOT0, pubSeed: "0x" + "aa".repeat(32) } },
  ledger: L.emptyLedger(),
  ...over,
});
const request = (over = {}) => ({ v: 1, chainId: 4663, account: ACCT, root: ROOT0, nonce: 5, nextLeaf: 10, deadline: NOW / 1000 + 900, action: { kind: "cancel" }, ...over });
const plan = (accounts, req, action = null) => L.planSigning({ accounts, request: req, action, addressOf: () => ACCT, now: NOW });
const refusal = (fn) => { try { fn(); } catch (e) { return e; } assert.fail("expected a refusal"); };

test("refuses a request whose nonce is lower than the highest nonce already signed", () => {
  const led = L.recordSigned(L.emptyLedger(), { generation: 0, leaf: 10, nonce: 5, nextLeaf: 10, title: "t", kind: "cancel", digest: "0x00", now: NOW });
  const e = refusal(() => plan([account({ ledger: led })], request({ nonce: 4 })));
  assert.equal(e.code, "STALE_NONCE");
  assert.equal(e.message, "This request is older than what this computer already signed. Signing again could reuse a one-time key.");
});

test("a request with the same nonce is allowed but must use a NEW leaf", () => {
  const led = L.recordSigned(L.emptyLedger(), { generation: 0, leaf: 10, nonce: 5, nextLeaf: 10, title: "t", kind: "cancel", digest: "0x00", now: NOW });
  const p = plan([account({ ledger: led })], request({ nonce: 5, nextLeaf: 10 }));
  assert.equal(p.leaf, 11, "leaf 10 is in the used-set, so the same request gets the next one");
});

test("a higher nonce signed elsewhere is fine", () => {
  assert.equal(plan([account()], request({ nonce: 99 })).leaf, 10);
});

test("leaf = max(request.nextLeaf, highest signed + 1), and never a leaf in the used-set", () => {
  const ledger = { ...L.emptyLedger(), gens: { 0: { used: [3, 4, 20, 21], maxLeaf: 21, seenNext: 0 } } };
  assert.equal(L.allocateLeaf(0, ledger, 0, false), 22, "highest signed + 1 beats a low nextLeaf");
  assert.equal(L.allocateLeaf(30, ledger, 0, false), 30, "the chain's nextLeaf wins when it is higher");
  const gap = { ...L.emptyLedger(), gens: { 0: { used: [5, 6, 7], maxLeaf: 4, seenNext: 0 } } };
  assert.equal(L.allocateLeaf(5, gap, 0, false), 8, "skips leaves that are already in the used-set");
});

test("used-set persists through recordSigned and a JSON round trip", () => {
  let led = L.emptyLedger();
  for (const [leaf, nonce] of [[10, 5], [11, 5], [12, 6]]) {
    led = L.recordSigned(led, { generation: 0, leaf, nonce, nextLeaf: 10, title: "t", kind: "execute", digest: "0x00", now: NOW + leaf });
  }
  const back = JSON.parse(JSON.stringify(led));
  assert.deepEqual(back.gens[0].used, [10, 11, 12]);
  assert.equal(back.maxNonce, 6);
  assert.equal(L.allocateLeaf(0, back, 0, false), 13);
  assert.equal(back.history.length, 3);
  assert.equal(back.history[0].leaf, 12, "newest first");
});

test("recordSigned does not mutate the old ledger", () => {
  const before = L.emptyLedger();
  const frozen = JSON.stringify(before);
  L.recordSigned(before, { generation: 0, leaf: 1, nonce: 1, nextLeaf: 1, title: "t", kind: "cancel", digest: "0x00", now: NOW });
  assert.equal(JSON.stringify(before), frozen);
});

test("leaf 1023 is reserved for rotate", () => {
  const ledger = { ...L.emptyLedger(), gens: { 0: { used: [], maxLeaf: 1021, seenNext: 1022 } } };
  assert.equal(L.allocateLeaf(0, ledger, 0, false), 1022, "the second to last key still works for ordinary actions");
  const last = { ...L.emptyLedger(), gens: { 0: { used: [], maxLeaf: 1022, seenNext: 1023 } } };
  const e = refusal(() => L.allocateLeaf(1023, last, 0, false));
  assert.equal(e.code, "KEYS_RESERVED");
  assert.equal(e.offer, "rotate");
  assert.equal(L.allocateLeaf(1023, last, 0, true), 1023, "a rotate may take it");
  const gone = { ...L.emptyLedger(), gens: { 0: { used: [], maxLeaf: 1023, seenNext: 1024 } } };
  assert.equal(refusal(() => L.allocateLeaf(1024, gone, 0, true)).code, "TREE_EXHAUSTED");
});

test("refuses when the request root matches no tree of the account, and offers rotate/restore", () => {
  const e = refusal(() => L.planSigning({ accounts: [account()], request: request({ root: ROOT1 }), action: null, addressOf: () => null, now: NOW }));
  assert.equal(e.code, "UNKNOWN_ACCOUNT");
  const e2 = refusal(() => L.planSigning({ accounts: [account()], request: request({ root: ROOT1 }), action: null, addressOf: () => ACCT, now: NOW }));
  assert.equal(e2.code, "ROOT_MISMATCH", "the address is ours but the root is a tree we have not built");
  assert.equal(e2.offer, "restore");
});

test("after a rotation the request names the new root and the prepared tree is picked", () => {
  const acc = account({ trees: { 0: { root: ROOT0, pubSeed: "0x" + "aa".repeat(32) }, 1: { root: ROOT1, pubSeed: "0x" + "bb".repeat(32) } } });
  const p = plan([acc], request({ root: ROOT1, nextLeaf: 0 }));
  assert.equal(p.generation, 1);
  assert.equal(p.promoted, true);
  assert.equal(p.leaf, 0);
  const still = plan([acc], request({ root: ROOT0 }));
  assert.equal(still.generation, 0);
  assert.equal(still.promoted, false);
});

test("expired and malformed requests are refused", () => {
  assert.equal(refusal(() => plan([account()], request({ deadline: NOW / 1000 - 5 }))).code, "EXPIRED");
  assert.equal(refusal(() => plan([account()], request({ account: "nope" }))).code, "BAD_REQUEST");
  assert.equal(refusal(() => plan([account()], request({ nonce: -1 }))).code, "BAD_REQUEST");
  assert.equal(refusal(() => plan([account()], request({ v: 2 }))).code, "BAD_REQUEST");
  assert.equal(refusal(() => plan([account()], null)).code, "BAD_REQUEST");
});

test("an action-less request needs an action from the user", () => {
  assert.equal(refusal(() => plan([account()], request({ action: null }))).code, "NO_ACTION");
  assert.equal(plan([account()], request({ action: null }), { kind: "cancel" }).leaf, 10);
});

test("100 keys left warns, 20 left warns hard, rotate is not nagged", () => {
  assert.equal(L.usageLevel(500), "ok");
  assert.equal(L.usageLevel(100), "warn");
  assert.equal(L.usageLevel(21), "warn");
  assert.equal(L.usageLevel(20), "hard");
  assert.equal(L.usageLevel(1), "out");
  const p100 = plan([account()], request({ nextLeaf: 1024 - 101 }));
  assert.ok(p100.warnings.some((w) => /Plan a rotation/.test(w)));
  const p20 = plan([account()], request({ nextLeaf: 1024 - 21 }));
  assert.ok(p20.warnings.some((w) => /Rotate now/.test(w)));
  const rot = plan([account()], request({ nextLeaf: 1024 - 21, action: { kind: "rotate" } }));
  assert.equal(rot.warnings.filter((w) => /Rotate now/.test(w)).length, 0);
});

test("key counts: '312 of 1,024 keys left' wording and the frontier", () => {
  const ledger = { ...L.emptyLedger(), gens: { 0: { used: [], maxLeaf: -1, seenNext: 712 } } };
  assert.equal(L.keysLeft(ledger, 0), 312);
  assert.equal(L.usageText(312), "312 of 1,024 keys left");
  assert.equal(L.usageText(1024), "1,024 of 1,024 keys left");
});

test("finds the account by address, else by root", () => {
  const a = account();
  assert.equal(L.findAccount([a], request(), () => ACCT).generation, 0);
  assert.equal(L.findAccount([a], request(), () => null).generation, 0);
  assert.equal(L.findAccount([a], request({ account: "0x" + "9".repeat(40) }), () => ACCT).generation, 0, "a foreign address with a root we know falls through to the root match");
});

test("active allowances: grant then revoke removes it", () => {
  const g = { kind: "grant", at: 1, detail: { agent: "0xA", token: "0xB" } };
  const r = { kind: "revoke", at: 2, detail: { agent: "0xa", token: "0xb" } };
  assert.equal(L.activeAllowances([r, g]).length, 0);
  assert.equal(L.activeAllowances([g]).length, 1);
});

test("check words are three distinct sorted positions in 1..24", () => {
  for (let i = 0; i < 200; i++) {
    const p = L.pickCheckWords();
    assert.equal(new Set(p).size, 3);
    assert.deepEqual([...p].sort((a, b) => a - b), p);
    assert.ok(p.every((n) => n >= 1 && n <= 24));
  }
});

test("vault: encrypt then decrypt round trip, wrong password and tampering fail", async () => {
  const data = { v: 1, seedHex: "ab".repeat(32), ledger: L.emptyLedger() };
  const { blob, session } = await createVault("correct horse battery", data, 2000);
  assert.deepEqual(Array.from(blob.slice(0, 8)), Array.from(new TextEncoder().encode("ONCEVLT1")));
  const opened = await openVault(blob, "correct horse battery");
  assert.deepEqual(opened.data, data);
  await assert.rejects(openVault(blob, "wrong password!!"), /Wrong password/);
  const bad = blob.slice();
  bad[bad.length - 1] ^= 1;
  await assert.rejects(openVault(bad, "correct horse battery"), /Wrong password, or the vault file is damaged/);
  const hdr = blob.slice();
  hdr[10] ^= 1; // salt
  await assert.rejects(openVault(hdr, "correct horse battery"));
  // the same session seals again with a fresh IV and still opens
  const again = await sealVault(session, { ...data, extra: 1 });
  assert.notDeepEqual(Array.from(again.slice(28, 40)), Array.from(blob.slice(28, 40)));
  assert.equal((await openVault(again, "correct horse battery")).data.extra, 1);
  assert.ok(!Buffer.from(blob).includes(Buffer.from(data.seedHex)), "the seed is not in the file in clear");
  await assert.rejects(createVault("short", data, 2000), /at least 10/);
  await assert.rejects(openVault(new Uint8Array(10), "x"), /not a Sign Once vault/);
});
