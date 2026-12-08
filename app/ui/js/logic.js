// Pure rules of the signer: which request may be signed, which one-time key it gets, what the ledger remembers.
// No DOM, no network, no storage in here, so node can test every rule. Functions never mutate their arguments.

export const LEAVES = 1024;
export const RESERVED_LEAF = 1023; // only a rotate may use it
export const WARN_KEYS = 100;
export const HARD_WARN_KEYS = 20;
export const CHAIN_ID = 4663;
export const HISTORY_LIMIT = 200;

export const MSG_STALE = "This request is older than what this computer already signed. Signing again could reuse a one-time key.";

export class Refusal extends Error {
  constructor(code, message, offer = null) {
    super(message);
    this.name = "Refusal";
    this.code = code;
    this.offer = offer;
  }
}

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const WORD32 = /^0x[0-9a-fA-F]{64}$/;
export const isAddress = (s) => typeof s === "string" && ADDR.test(s);
export const isBytes32 = (s) => typeof s === "string" && WORD32.test(s);
export const sameHex = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

// ------------------------------------------------------------------ ledger

export const emptyGen = () => ({ used: [], maxLeaf: -1, seenNext: 0 });
export const emptyLedger = () => ({ maxNonce: -1, gens: {}, history: [] });

const genOf = (ledger, generation) => ledger.gens?.[String(generation)] ?? emptyGen();

/** First leaf nobody has used, as far as the chain (seenNext) and this computer (maxLeaf) know. */
export function frontier(ledger, generation) {
  const g = genOf(ledger, generation);
  return Math.max(g.maxLeaf + 1, g.seenNext, 0);
}

export const keysLeft = (ledger, generation) => Math.max(0, LEAVES - frontier(ledger, generation));

/** 'ok' | 'warn' (100 left or fewer) | 'hard' (20 or fewer) | 'out' (nothing left for ordinary actions). */
export function usageLevel(left) {
  if (left <= 1) return "out"; // leaf 1023 stays for rotate
  if (left <= HARD_WARN_KEYS) return "hard";
  if (left <= WARN_KEYS) return "warn";
  return "ok";
}

export function usageText(left) {
  const n = left.toLocaleString("en-US");
  return `${n} of 1,024 keys left`;
}

/**
 * The one-time key for this request: never below the chain's next leaf, never below what this computer used,
 * never a leaf in its own used-set. Only a rotate may take leaf 1023.
 */
export function allocateLeaf(nextLeaf, ledger, generation, isRotate) {
  const g = genOf(ledger, generation);
  const used = new Set(g.used);
  let leaf = Math.max(Number.isInteger(nextLeaf) ? nextLeaf : 0, g.maxLeaf + 1, 0);
  while (used.has(leaf)) leaf++;
  const limit = isRotate ? LEAVES - 1 : RESERVED_LEAF - 1;
  if (leaf > limit) {
    throw new Refusal(
      isRotate ? "TREE_EXHAUSTED" : "KEYS_RESERVED",
      isRotate
        ? "Every key in this tree is used. Only your guardians can move this account now."
        : "Only the last key of this tree is left, and it is kept for one thing: moving to a fresh tree. Rotate now.",
      isRotate ? null : "rotate"
    );
  }
  return leaf;
}

/** The ledger after signing: leaf burned, nonce recorded, one history row. */
export function recordSigned(ledger, { generation, leaf, nonce, nextLeaf, title, kind, digest, now, detail = null }) {
  const key = String(generation);
  const g = genOf(ledger, generation);
  const used = [...new Set([...g.used, leaf])].sort((a, b) => a - b);
  const gens = { ...ledger.gens, [key]: { used, maxLeaf: Math.max(g.maxLeaf, leaf), seenNext: Math.max(g.seenNext, nextLeaf ?? 0) } };
  const row = { at: now, nonce, leaf, generation, kind, title, digest, detail };
  return { maxNonce: Math.max(ledger.maxNonce, nonce), gens, history: [row, ...ledger.history].slice(0, HISTORY_LIMIT) };
}

/** Remember what the chain said without signing (a request that was read, then refused or abandoned). */
export function noteSeenNext(ledger, generation, nextLeaf) {
  const g = genOf(ledger, generation);
  if (!(nextLeaf > g.seenNext)) return ledger;
  return { ...ledger, gens: { ...ledger.gens, [String(generation)]: { ...g, seenNext: nextLeaf } } };
}

// ------------------------------------------------------------------ requests

/** Shape check at the boundary. Returns the request or throws a Refusal with a plain reason. */
export function validateRequest(r) {
  const bad = (why) => new Refusal("BAD_REQUEST", `This is not a request this app can read: ${why}.`);
  if (!r || typeof r !== "object") throw bad("it is empty");
  if (r.v !== 1) throw bad("unknown version");
  if (!Number.isInteger(r.chainId) || r.chainId <= 0) throw bad("chain id");
  if (!isAddress(r.account)) throw bad("account address");
  if (!isBytes32(r.root)) throw bad("tree root");
  if (!Number.isInteger(r.nonce) || r.nonce < 0) throw bad("nonce");
  if (!Number.isInteger(r.nextLeaf) || r.nextLeaf < 0 || r.nextLeaf > LEAVES) throw bad("next key");
  if (!Number.isInteger(r.deadline) || r.deadline <= 0) throw bad("deadline");
  if (r.action !== null && (typeof r.action !== "object" || typeof r.action.kind !== "string")) throw bad("action");
  return r;
}

/** The trees an account knows, newest first: [{generation, root}]. */
const treesOf = (account) =>
  Object.keys(account.trees ?? {})
    .map((g) => ({ generation: Number(g), root: account.trees[g].root }))
    .sort((a, b) => b.generation - a.generation);

/**
 * Which of this computer's accounts is the request for? By address when the factory is set, otherwise by a root
 * the account has built. Returns {account, generation|null}; generation is the tree whose root matches.
 */
export function findAccount(accounts, request, addressOf = () => null) {
  for (const account of accounts) {
    const addr = addressOf(account);
    if (addr && sameHex(addr, request.account)) {
      const hit = treesOf(account).find((t) => sameHex(t.root, request.root));
      return { account, generation: hit ? hit.generation : null };
    }
  }
  for (const account of accounts) {
    const hit = treesOf(account).find((t) => sameHex(t.root, request.root));
    if (hit) return { account, generation: hit.generation };
  }
  return null;
}

/**
 * Every rule a request must pass before this app signs it. Throws a Refusal, or returns the plan:
 * { account, generation, leaf, rotate, checks: [{id, label, value, state}], warnings: [] }.
 */
export function planSigning({ accounts, request, action, addressOf, now }) {
  validateRequest(request);
  const found = findAccount(accounts, request, addressOf);
  if (!found) {
    throw new Refusal("UNKNOWN_ACCOUNT", "No account on this computer belongs to this request. Check that it is for a seed you restored or created here.", "restore");
  }
  const { account } = found;
  let { generation } = found;
  const known = treesOf(account);
  if (generation === null) {
    throw new Refusal("ROOT_MISMATCH", "This account moved to a tree this computer has not built. Rotate here first, or restore the newer tree from your seed.", "restore");
  }
  const current = account.generation;
  const promoted = generation > current; // the chain rotated onto a tree we had prepared
  if (generation < current && !promoted) {
    // The request still names an older root: the rotation we signed has not been relayed yet. Keep signing under the old tree.
  }
  if (!action && !request.action) throw new Refusal("NO_ACTION", "This request carries no action yet. Choose what to sign.");
  const todo = request.action ?? action;
  if (request.deadline * 1000 < now) {
    throw new Refusal("EXPIRED", "This request has expired. Ask the online computer for a new one with `once nonce`.");
  }
  const ledger = account.ledger ?? emptyLedger();
  if (request.nonce < ledger.maxNonce) throw new Refusal("STALE_NONCE", MSG_STALE);

  const rotate = todo.kind === "rotate";
  const leaf = allocateLeaf(request.nextLeaf, ledger, generation, rotate);
  const left = LEAVES - (leaf + 1);
  const warnings = [];
  if (request.chainId !== CHAIN_ID) warnings.push(`Chain id ${request.chainId} is not Robinhood Chain (${CHAIN_ID}). Fine on a test fork, wrong on the real network.`);
  if (!rotate) {
    if (left <= HARD_WARN_KEYS) warnings.push(`Only ${left + 1} keys are left in this tree. Rotate now, before the last key is gone.`);
    else if (left <= WARN_KEYS) warnings.push(`${left + 1} keys are left in this tree. Plan a rotation soon.`);
  }
  if (known.length === 0) warnings.push("This account has no tree stored.");

  const minutes = Math.max(0, Math.round((request.deadline * 1000 - now) / 60000));
  const checks = [
    { id: "account", label: `Account on chain ${request.chainId}`, value: shortAddr(request.account, 10, 8), state: request.chainId === CHAIN_ID ? "ok" : "warn" },
    { id: "root", label: "Tree root matches", value: `generation ${generation}`, state: "ok" },
    { id: "nonce", label: "Nonce", value: ledger.maxNonce < 0 ? `${request.nonce} (first on this computer)` : `${request.nonce}, last signed here ${ledger.maxNonce}`, state: "ok" },
    { id: "leaf", label: "One-time key", value: `#${leaf} of ${LEAVES.toLocaleString("en-US")}, ${(LEAVES - leaf - 1).toLocaleString("en-US")} left after`, state: left <= HARD_WARN_KEYS ? "bad" : left <= WARN_KEYS ? "warn" : "ok" },
    { id: "deadline", label: "Valid for", value: minutes >= 120 ? `${Math.round(minutes / 60)} hours` : `${minutes} minutes`, state: minutes < 3 ? "warn" : "ok" },
  ];
  return { account, generation, promoted, leaf, rotate, checks, warnings };
}

// ------------------------------------------------------------------ small helpers shared by screens

export const shortAddr = (a, head = 6, tail = 4) => (a && a.length > head + tail + 2 ? `${a.slice(0, head)}...${a.slice(-tail)}` : a ?? "");

/** Active agent allowances this computer signed: last grant per (agent, token) unless a later revoke exists. */
export function activeAllowances(history) {
  const seen = new Map();
  for (const row of [...history].reverse()) {
    if (row.kind !== "grant" && row.kind !== "revoke") continue;
    const d = row.detail;
    if (!d) continue;
    const key = `${d.agent.toLowerCase()}:${d.token.toLowerCase()}`;
    if (row.kind === "revoke") seen.delete(key);
    else seen.set(key, row);
  }
  return [...seen.values()].reverse();
}

export const lastOfKind = (history, kind) => history.find((r) => r.kind === kind) ?? null;

/** Three distinct random positions 1..24, sorted, for the "write it down" check. */
export function pickCheckWords(random = Math.random) {
  const picks = new Set();
  while (picks.size < 3) picks.add(1 + Math.floor(random() * 24));
  return [...picks].sort((a, b) => a - b);
}
