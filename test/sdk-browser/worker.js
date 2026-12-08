// The key tree is built off the main thread (20 to 30 s in JavaScript), reporting progress.
import { buildTree, packTree } from "/sdk/dist/once-sdk.js";
self.onmessage = (e) => {
  const { seed, account, generation } = e.data;
  let last = 0;
  try {
    const t = buildTree(new Uint8Array(seed), { account, generation }, (done) => { if (done - last >= 16) { last = done; self.postMessage({ type: "progress", done }); } });
    const packed = packTree(t);
    self.postMessage({ type: "done", root: t.root, pubSeed: t.pubSeed, packed: packed.buffer }, [packed.buffer]);
  } catch (err) {
    self.postMessage({ type: "error", message: String(err?.message ?? err) });
  }
};
