// TEST ONLY. Stands in for sdk/dist/once-sdk.js inside the outsider test so the /app wiring can be exercised before
// the real SDK arrives. It does NO cryptography. The server never serves this file; the test injects it by routing.
const WORDS = "apple river stone amber cloud tiger maple ocean violet candle harbor meadow pepper saddle lantern walnut glacier orbit velvet copper summit pioneer thistle quartz".split(" ");
export const OnceSDK = {
  newWords: () => WORDS.slice(),
  wordsToSeed: (w) => new TextEncoder().encode("stubseed:" + w.join("-")),
  buildTree: () => ({ root: "0x" + "ab".repeat(32) }),
  predictAccount: () => "0x" + "cd".repeat(20),
  encodeCreate: () => ({ data: "0x12345678" }),
  describe: ({ value }) => ({ title: `Send ${Number(value) / 1e18} ETH` }),
  sign: ({ leaf, to }) => ({ stub: true, leaf, to, signature: "0x" + "00".repeat(64) }),
  relayTx: () => ({ data: "0x12345678" }),
  frames: (s) => ["stub:1/2:" + s.leaf, "stub:2/2:" + s.to],
};
export const STUB_WORDS = WORDS;
