// Fallback tree builder (JS, about 20 to 30 seconds). The app uses the native Rust build; this runs only in a browser.
import { buildTree, packTree } from "./vendor/once-sdk.js";

self.onmessage = (e) => {
  try {
    const { seed, account, generation } = e.data;
    let last = 0;
    const t = buildTree(new Uint8Array(seed), { account, generation }, (done) => {
      if (done - last >= 8 || done === 1024) {
        last = done;
        self.postMessage({ type: "progress", done });
      }
    });
    const packed = packTree(t);
    self.postMessage({ type: "done", root: t.root, pubSeed: t.pubSeed, packed: packed.buffer }, [packed.buffer]);
  } catch (err) {
    self.postMessage({ type: "error", message: String(err?.message ?? err) });
  }
};
