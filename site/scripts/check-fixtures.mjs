// Lists everything on the site that is still backed by a fixture. Must print 0 before launch.
// node scripts/check-fixtures.mjs   (needs `npm start`). Exit code 1 while any fixture remains.
import { chromium } from "playwright-core";
import { FLAGS } from "../web/js/data.js";

const BASE = process.env.BASE || "http://127.0.0.1:5440";
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const manifest = await (await fetch(BASE + "/api/manifest")).json();

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
let total = 0;
for (const url of ["/", "/app", "/docs", "/download", "/security", "/status"]) {
  const page = await ctx.newPage();
  await page.goto(BASE + url, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  const found = await page.$$eval("[data-fixture]", (els) => els.map((e) => {
    const ids = Object.keys(e.dataset).filter((k) => k !== "fixture").map((k) => `data-${k}${e.dataset[k] ? "=" + e.dataset[k] : ""}`);
    return `${e.tagName.toLowerCase()} ${ids.join(" ") || e.className || ""}: ${e.dataset.fixture}`;
  }));
  console.log(`\n${url}  ${found.length}`);
  for (const f of found) console.log("  " + f);
  total += found.length;
  await page.close();
}
await browser.close();

const files = {
  "data/fork-run.json": manifest.forkRun, "data/abi.json": manifest.abi, "docs/gas.md": manifest.gas,
  "docs/test-output-forge.txt": manifest.testForge, "docs/test-output-npm.txt": manifest.testNpm,
  "sdk/dist/once-sdk.js": manifest.sdk, "web/img/app/*.png": manifest.appShots.length > 0,
  "web/dl/*.exe": manifest.downloads.some((f) => /\.exe$/i.test(f.name)), "web/dl/*.msi": manifest.downloads.some((f) => /\.msi$/i.test(f.name)),
  "web/dl/SHA256SUMS": manifest.downloads.some((f) => /^sha256sums/i.test(f.name)),
  "web/dl/manifest.json": manifest.dlManifest, "server/dl.mjs": manifest.dlHandler, "docs/GUIDE.md": manifest.guide,
};
console.log("\nHandover files");
for (const [f, ok] of Object.entries(files)) console.log(`  ${ok ? "here   " : "MISSING"} ${f}`);
console.log("\nLaunch switches in web/js/data.js (not fixtures, but check them at launch)");
for (const [k, v] of Object.entries(FLAGS)) console.log(`  ${k} = ${JSON.stringify(v)}`);
console.log(`\nfixture-backed elements: ${total}`);
process.exit(total ? 1 : 0);
