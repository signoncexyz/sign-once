// The only file that knows whether the app runs inside Tauri or in a plain browser (tests, development).
// Inside Tauri every call is a local IPC command; in a browser the vault lives in localStorage and the tree
// is built by a Web Worker. Neither path can reach the network.
import { VAULT_MAGIC } from "./vault.js";

const T = globalThis.__TAURI_INTERNALS__;
/** Keys are made for Robinhood Chain; the id is part of the key derivation (see sdk/src/seed.ts). */
export const KEY_CHAIN_ID = 4663;
export const isTauri = Boolean(T);

const b64enc = (u8) => {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const b64dec = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export { b64enc, b64dec };

const toU8 = (x) => (x instanceof Uint8Array ? x : new Uint8Array(x));

export async function flags() {
  if (isTauri) return T.invoke("app_flags");
  const q = new URLSearchParams(globalThis.location.search);
  return { demo: q.has("demo"), version: "0.1.0", platform: "browser", data_dir: "browser storage" };
}

const LS_KEY = "signonce.vault";

export async function vaultLoad() {
  if (isTauri) {
    const bytes = toU8(await T.invoke("vault_load"));
    return bytes.length ? bytes : null;
  }
  const s = globalThis.localStorage.getItem(LS_KEY);
  return s ? b64dec(s) : null;
}

export async function vaultSave(bytes) {
  if (!VAULT_MAGIC.every((b, i) => bytes[i] === b)) throw new Error("refusing to save something that is not a vault");
  if (isTauri) return T.invoke("vault_save", bytes);
  globalThis.localStorage.setItem(LS_KEY, b64enc(bytes));
}

export async function vaultWipe() {
  if (isTauri) return T.invoke("vault_wipe");
  globalThis.localStorage.removeItem(LS_KEY);
}

/** Build the public key tree. Resolves {root, pubSeed, packed} (hex strings, 2,047 x 32 bytes). `onProgress(0..1)`. */
export async function buildTree(seed, account, generation, onProgress = () => {}) {
  const seedHex = Array.from(seed, (b) => b.toString(16).padStart(2, "0")).join("");
  if (isTauri) {
    let alive = true;
    const poll = async () => {
      while (alive) {
        try { onProgress(Math.min(1, Number(await T.invoke("tree_progress")) / 1024)); } catch { /* the build owns the truth */ }
        await new Promise((r) => setTimeout(r, 60));
      }
    };
    poll();
    try {
      const wire = toU8(await T.invoke("build_tree", { seedHex, chainId: KEY_CHAIN_ID, account, generation }));
      onProgress(1);
      const hex = (u8) => "0x" + Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
      return { root: hex(wire.slice(0, 32)), pubSeed: hex(wire.slice(32, 64)), packed: wire.slice(64), engine: "native" };
    } finally {
      alive = false;
    }
  }
  return buildTreeInWorker(seed, account, generation, onProgress);
}

function buildTreeInWorker(seed, account, generation, onProgress) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./tree-worker.js", import.meta.url), { type: "module" });
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") onProgress(m.done / 1024);
      else if (m.type === "done") { w.terminate(); resolve({ root: m.root, pubSeed: m.pubSeed, packed: new Uint8Array(m.packed), engine: "worker" }); }
      else if (m.type === "error") { w.terminate(); reject(new Error(m.message)); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "the key worker failed")); };
    w.postMessage({ seed, account, generation });
  });
}

/**
 * Save bytes to a file. In the app: a native "Save as" dialog (or Documents\SignOnce when asked).
 * Resolves the path, "" if the user closed the dialog, or "(downloaded)" in a browser.
 */
export async function saveFile(name, bytes, { mode = "dialog" } = {}) {
  if (isTauri) {
    return T.invoke("save_file", bytes, { headers: { "x-file-name": encodeURIComponent(name), "x-save-mode": mode } });
  }
  const url = URL.createObjectURL(new Blob([bytes]));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return "(downloaded)";
}
