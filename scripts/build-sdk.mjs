// Bundles the SDK for the browser and the desktop app: sdk/dist/once-sdk.js (ESM, no network code, no eval).
import { build } from "esbuild";
import fs from "node:fs";
fs.mkdirSync("sdk/dist", { recursive: true });
await build({ entryPoints: ["sdk/src/index.ts"], bundle: true, format: "esm", platform: "browser", target: "es2022", outfile: "sdk/dist/once-sdk.js", minify: true, legalComments: "none", sourcemap: false });
const size = fs.statSync("sdk/dist/once-sdk.js").size;
const src = fs.readFileSync("sdk/dist/once-sdk.js", "utf8");
for (const bad of [/\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /sendBeacon/, /\beval\s*\(/, /new Function/]) {
  if (bad.test(src)) throw new Error("bundle contains forbidden API " + bad);
}
console.log(`sdk/dist/once-sdk.js ${(size / 1024).toFixed(1)} KB, no fetch / XHR / WebSocket / beacon / eval`);
