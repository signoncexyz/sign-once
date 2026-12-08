// The signing transaction. Order matters:
//   1. plan again with the current ledger (rules may have changed since the review screen)
//   2. burn the key: write leaf + nonce into the vault on disk
//   3. only then derive the one-time key and sign
// A crash after step 2 wastes one key; it can never reuse one.
import * as S from "./sdk.js";
import { session, mutate, treeFor, addressOf, accounts } from "./state.js";
import { planSigning, recordSigned, noteSeenNext } from "./logic.js";

export function plan(request, action) {
  return planSigning({ accounts: accounts(), request, action, addressOf, now: Date.now() });
}

function detailOf(a) {
  switch (a.kind) {
    case "grant": return { agent: a.agent, token: a.token, dailyCap: a.dailyCap.toString(), endTime: Number(a.endTime), payees: a.payees };
    case "revoke": return { agent: a.agent, token: a.token };
    case "guardians": return { guardians: a.guardians };
    case "rotate": return { newRoot: a.newRoot, newPubSeed: a.newPubSeed };
    default: return null;
  }
}

/** Digest the one-time key will sign, for the short check code on the review screen. */
export function previewDigest(request, action, leaf) {
  return S.toHex(S.actionDigest({ ...request, action }, leaf));
}

export async function signNow(request, action, onChain) {
  const p = plan(request, action); // throws a Refusal if anything changed
  const full = { ...request, action };
  const digest = previewDigest(request, action, p.leaf);
  const described = S.describeAction(action);

  await mutate((v) => ({
    ...v,
    accounts: v.accounts.map((a) => {
      if (a.index !== p.account.index) return a;
      const seen = noteSeenNext(a.ledger, p.generation, request.nextLeaf);
      const ledger = recordSigned(seen, {
        generation: p.generation, leaf: p.leaf, nonce: request.nonce, nextLeaf: request.nextLeaf,
        title: described.title, kind: action.kind, digest, now: Date.now(), detail: detailOf(action),
      });
      return { ...a, generation: Math.max(a.generation, p.generation), ledger };
    }),
  }));

  const tree = treeFor(p.account, p.generation);
  const signed = S.signRequest(session.seed, { account: p.account.index, generation: p.generation }, tree, full, p.leaf, onChain);
  if (!S.verifySigned(signed, tree.pubSeed)) throw new Error("The signature did not verify against the tree. It was not released.");
  return { signed, plan: p, described, digest };
}

/** Remember what the chain reported even if the user walks away from the review screen. */
export async function noteRequest(request, generation, accountIndex) {
  await mutate((v) => ({
    ...v,
    accounts: v.accounts.map((a) => (a.index === accountIndex ? { ...a, ledger: noteSeenNext(a.ledger, generation, request.nextLeaf) } : a)),
  }));
}

export const signedFileName = (signed) => `once-signed-${signed.request.account.slice(2, 10).toLowerCase()}-n${signed.request.nonce}-k${signed.leaf}.json`;
export const signedFileBytes = (signed) => new TextEncoder().encode(S.toJson(signed));
export const signedFrames = (signed) => S.toFrames(S.packSigned(signed));
