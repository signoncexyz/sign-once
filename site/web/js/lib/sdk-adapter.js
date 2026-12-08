// Loads sdk/dist/once-sdk.js (built by the product run) and gives the page one stable shape:
//
//   window.OnceSDK = {
//     newWords()                          -> string[24]
//     wordsToSeed(words)                  -> seed
//     buildTree(seed)                     -> { root, ... }          1,024 WOTS+ leaves
//     predictAccount(factory, root)       -> address
//     encodeCreate(factory, root)         -> { to?, data }          factory call
//     describe({ to, value, data })       -> { title, warning? }    plain words
//     sign({ seed, tree, chainId, account, nonce, leaf, deadline, to, target, value, data }) -> signed
//     relayTx(signed)                     -> { to?, data }          calldata for the account
//     frames(signed)                      -> string[]               animated QR frames
//   }
//
// BRIEF.md PART A.2 names the abilities, not the functions, so likely export names are accepted for each.
// Anything missing is reported on the page by name instead of being faked.

const NAMES = {
  newWords: ["newWords", "generateWords", "generateMnemonic", "newMnemonic"],
  wordsToSeed: ["wordsToSeed", "mnemonicToSeed", "seedFromWords"],
  buildTree: ["buildTree", "deriveTree", "createTree", "makeTree"],
  predictAccount: ["predictAccount", "predictAddress", "accountAddress"],
  encodeCreate: ["encodeCreate", "encodeCreateAccount", "createAccountTx"],
  describe: ["describe", "describeCall", "decodeCall", "decodeAction"],
  sign: ["sign", "signAction", "signExecute"],
  relayTx: ["relayTx", "encodeRelay", "encodeExecute", "toCalldata"],
  frames: ["frames", "toQrFrames", "encodeQrFrames", "qrChunks"],
};

export async function loadSdk(present) {
  let raw = window.OnceSDK;
  if (!raw) {
    if (!present) return { sdk: null, missing: [] };
    try {
      const mod = await import("/sdk/dist/once-sdk.js");
      raw = window.OnceSDK || mod.OnceSDK || mod.default || mod;
    } catch (e) {
      return { sdk: null, missing: [], error: e.message };
    }
  }
  const sdk = {}, missing = [];
  for (const [want, names] of Object.entries(NAMES)) {
    const found = names.find((n) => typeof raw[n] === "function");
    if (found) sdk[want] = raw[found].bind(raw);
    else missing.push(want);
  }
  // common shape in the PERMAFROST SDK: words come from random bytes
  if (!sdk.newWords && typeof raw.seedToWords === "function") {
    sdk.newWords = () => raw.seedToWords(crypto.getRandomValues(new Uint8Array(32)));
    missing.splice(missing.indexOf("newWords"), 1);
  }
  window.OnceSDK = raw;
  return { sdk, missing };
}
