// Session state: what is unlocked, the decrypted vault (immutable snapshots), and every change that must be saved.
// Rule: anything that burns a key is written to disk BEFORE the signature exists (see signing.js).
import * as S from "./sdk.js";
import * as P from "./platform.js";
import { createVault, openVault, sealVault, passwordMatches } from "./vault.js";
import { emptyLedger, noteSeenNext } from "./logic.js";
import { NETWORKS } from "./vendor/networks.js";

export const IDLE_LOCK_MS = 10 * 60 * 1000;

export const session = {
  flags: { demo: false, version: "0.1.0", platform: "", data_dir: "" },
  hasVault: false,
  unlocked: false,
  vault: null, // decrypted data, replaced (never edited) on every change
  seed: null, // Uint8Array while unlocked
  crypto: null, // { key, salt, iterations }
  blob: null, // last bytes on disk, for password re-checks
  pendingAction: null, // an action composed on Agents / Guardians, waiting for a request
};

const listeners = new Set();
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const notify = () => listeners.forEach((fn) => fn());

export async function init() {
  session.flags = await P.flags();
  const blob = await P.vaultLoad();
  session.blob = blob;
  session.hasVault = Boolean(blob);
}

const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));

export const fingerprintOf = () => (session.seed ? S.fingerprint(session.seed).slice(2).toUpperCase() : "");

function accountRecord(index, tree, usedBefore = 0) {
  const ledger = usedBefore > 0 ? noteSeenNext(emptyLedger(), 0, usedBefore) : emptyLedger();
  return {
    index,
    name: `Account ${index + 1}`,
    generation: 0,
    trees: { 0: { root: tree.root, pubSeed: tree.pubSeed, packed: P.b64enc(tree.packed) } },
    ledger,
  };
}

async function persist(next) {
  const bytes = await sealVault(session.crypto, next);
  await P.vaultSave(bytes); // throws if the disk refuses: the caller must not go on to sign
  session.blob = bytes;
  session.vault = next;
}

/** Apply `fn(vault) -> newVault`, save it, tell the screens. Throws (and keeps the old state) if saving fails. */
export async function mutate(fn) {
  if (!session.unlocked) throw new Error("The vault is locked.");
  await persist(fn(session.vault));
  notify();
}

/** New vault from a seed: build the first tree, encrypt, save. `usedBefore` = keys already used (restore only). */
export async function createFromSeed(seed, password, onProgress, usedBefore = 0) {
  const tree = await P.buildTree(seed, 0, 0, onProgress);
  const data = {
    v: 1,
    seedHex: hex(seed),
    createdAt: Date.now(),
    settings: { network: "robinhood", factory: "", implementation: "" },
    accounts: [accountRecord(0, tree, usedBefore)],
  };
  const { session: cs, blob } = await createVault(password, data);
  await P.vaultSave(blob);
  Object.assign(session, { crypto: cs, blob, vault: data, seed: Uint8Array.from(seed), unlocked: true, hasVault: true });
  notify();
  return tree.engine;
}

export async function unlock(password) {
  const { session: cs, data } = await openVault(session.blob, password);
  Object.assign(session, { crypto: cs, vault: data, seed: unhex(data.seedHex), unlocked: true });
  notify();
}

export function lock() {
  session.seed?.fill(0);
  Object.assign(session, { unlocked: false, vault: null, seed: null, crypto: null, pendingAction: null });
  notify();
}

export async function wipe() {
  await P.vaultWipe();
  session.seed?.fill(0);
  Object.assign(session, { unlocked: false, vault: null, seed: null, crypto: null, blob: null, hasVault: false, pendingAction: null });
  notify();
}

export const checkPassword = (pw) => passwordMatches(session.blob, pw);

export async function addAccount(onProgress) {
  const index = session.vault.accounts.reduce((m, a) => Math.max(m, a.index), -1) + 1;
  const tree = await P.buildTree(session.seed, index, 0, onProgress);
  await mutate((v) => ({ ...v, accounts: [...v.accounts, accountRecord(index, tree)] }));
  return { index, engine: tree.engine };
}

/** Build the next tree of an account (generation + 1) and store it. The rotate action points at it. */
export async function prepareRotation(accountIndex, onProgress) {
  const acct = session.vault.accounts.find((a) => a.index === accountIndex);
  const gen = Math.max(...Object.keys(acct.trees).map(Number)) + 1;
  const have = acct.trees[gen];
  if (have) return { generation: gen, root: have.root, pubSeed: have.pubSeed, engine: "native" };
  const tree = await P.buildTree(session.seed, accountIndex, gen, onProgress);
  await mutate((v) => ({
    ...v,
    accounts: v.accounts.map((a) => (a.index === accountIndex ? { ...a, trees: { ...a.trees, [gen]: { root: tree.root, pubSeed: tree.pubSeed, packed: P.b64enc(tree.packed) } } } : a)),
  }));
  return { generation: gen, root: tree.root, pubSeed: tree.pubSeed, engine: tree.engine };
}

/** Public tree of one generation, ready for signing. */
export function treeFor(account, generation) {
  const t = account.trees[String(generation)];
  if (!t) throw new Error(`No tree for generation ${generation}.`);
  return S.unpackTree({ account: account.index, generation }, t.pubSeed, P.b64dec(t.packed));
}

/** The network in use: the chosen entry of config/networks.json, unless the user typed both custom addresses. */
export function activeNetwork() {
  const st = session.vault?.settings ?? {};
  const base = NETWORKS.find((n) => n.id === st.network) ?? NETWORKS[0];
  if (st.factory && st.implementation) return { ...base, id: "custom", name: "Custom addresses", factory: st.factory, implementation: st.implementation };
  return base;
}

export function addressOf(account) {
  const { factory, implementation } = activeNetwork();
  if (!factory || !implementation) return null;
  try {
    const t0 = account.trees["0"];
    return S.predictAccount(factory, implementation, t0.root, t0.pubSeed);
  } catch {
    return null;
  }
}

export const accounts = () => session.vault?.accounts ?? [];
export const accountByIndex = (i) => accounts().find((a) => a.index === i);

export const saveSettings = (patch) => mutate((v) => ({ ...v, settings: { ...v.settings, ...patch } }));

// ------------------------------------------------------------------ idle lock

let idleTimer = null;
export function armIdleLock() {
  const reset = () => {
    clearTimeout(idleTimer);
    if (session.unlocked && !session.flags.demo) idleTimer = setTimeout(() => lock(), IDLE_LOCK_MS);
  };
  for (const ev of ["pointerdown", "keydown", "wheel"]) globalThis.addEventListener(ev, reset, { passive: true });
  subscribe(reset);
  reset();
}
