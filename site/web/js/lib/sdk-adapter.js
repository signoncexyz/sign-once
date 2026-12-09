// Loads sdk/dist/once-sdk.js (the real Sign Once SDK, built from sdk/src) and gives the /app page a small, fixed shape.
// Every function below is a thin call into the SDK: no cryptography is done here.
//
//   newWords()                                  -> string[24]               seedToWords(newSeed())
//   wordsToSeed(words)                          -> Uint8Array               wordsToSeed (BIP-39 checksum checked)
//   buildTree(seed)                             -> Tree                     buildTree(seed, { account: 0, generation: 0 })
//   predictAccount(factory, implementation, t)  -> address                  predictAccount(factory, impl, root, pubSeed)
//   encodeCreate(factory, t)                    -> { to, data }             OnceFactory.createAccount(root, pubSeed)
//   describe({ to, value, data })               -> { title, warning, lines } describeAction (execute)
//   sign({ seed, tree, ... })                   -> Signed                   signRequest
//   relayTx(signed)                             -> { to, data }             relayCalldata
//   frames(signed)                              -> string[]                 toFrames(packSigned(signed))
//
// If the bundle lacks one of the SDK functions used here, the page names it instead of faking it.

const TREE_ID = { account: 0, generation: 0 }; // the first tree of the first account for these words
export const GAS_LIMIT_ETH_SEND = 100000n; // same gas limit the CLI signs for a plain ETH send

const NEEDS = ["newSeed", "seedToWords", "wordsToSeed", "buildTree", "predictAccount", "encodeCall", "encBytes32",
  "describeAction", "signRequest", "relayCalldata", "packSigned", "toFrames"];

const executeAction = (target, value, data) => ({ kind: "execute", target, value: BigInt(value), data: data || "0x", gasLimit: GAS_LIMIT_ETH_SEND });

function adapt(S) {
  return {
    newWords: () => S.seedToWords(S.newSeed()),
    wordsToSeed: (words) => S.wordsToSeed(words),
    buildTree: (seed) => S.buildTree(seed, TREE_ID),
    predictAccount: (factory, implementation, tree) => S.predictAccount(factory, implementation, tree.root, tree.pubSeed),
    encodeCreate: (factory, tree) => ({
      to: factory,
      data: S.encodeCall("createAccount(bytes32,bytes32)", [S.encBytes32(tree.root), S.encBytes32(tree.pubSeed)]),
    }),
    describe: ({ to, value, data }) => {
      const d = S.describeAction(executeAction(to, value, data));
      const warning = d.warnings.join(" ") || (d.known ? "" : "Unknown call: check every field before you sign.");
      return { title: d.title, warning, lines: d.lines };
    },
    sign: ({ seed, tree, chainId, account, nonce, leaf, deadline, target, value, data }) => {
      const request = { v: 1, chainId, account, root: tree.root, nonce, nextLeaf: leaf, deadline, action: executeAction(target, value, data) };
      return S.signRequest(seed, tree.id, tree, request, leaf);
    },
    relayTx: (signed) => ({ to: signed.request.account, data: S.relayCalldata(signed) }),
    frames: (signed) => S.toFrames(S.packSigned(signed)),
  };
}

export async function loadSdk(present) {
  if (!present) return { sdk: null, missing: [] };
  let raw;
  try {
    raw = await import("/sdk/dist/once-sdk.js");
  } catch (e) {
    return { sdk: null, missing: [], error: e.message };
  }
  const missing = NEEDS.filter((n) => typeof raw[n] !== "function");
  return { sdk: missing.length ? raw : adapt(raw), missing };
}
