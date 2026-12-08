// What happens when the product build hands its files over: do real files replace every placeholder, and do the
// download cards turn into working links? The sample files below exist only inside the test browser (request
// interception). Their numbers are made up and never touch disk or the server. node test/handover.mjs (needs npm start)
import { chromium } from "playwright-core";

const BASE = process.env.BASE || "http://127.0.0.1:5440";
const manifest = await (await fetch(BASE + "/api/manifest")).json();
const full = { ...manifest, forkRun: true, abi: true, gas: true, testForge: true, testNpm: true, dlManifest: true, guide: true, downloads: [{ name: "SHA256SUMS", size: 200 }] };
const run = { chainId: 4663, forkBlock: 1, factory: "0x" + "11".repeat(20), account: "0x" + "22".repeat(20), txs: [
  { id: "create-0", step: "createAccount", hash: "0x" + "a1".repeat(32), gas: 111111, status: "success", leaf: 0, block: 2, leavesLeft: 1023 },
  { id: "agent-pay-1", step: "agentPayRefused", hash: "0x" + "b2".repeat(32), gas: 22222, status: "reverted", reason: "over cap" },
] };
const gas = "| action | gas |\n|---|---|\n| execute: ETH transfer | 301,001 |\n| execute: ERC-20 transfer | 302,002 |\n| executeBatch: 3 calls | 403,003 |\n| rotateRoot | 304,004 |\n";
const entry = (file, os, hex) => ({ file, os, arch: "x64", bytes: 5_000_000, sha256: hex.repeat(32), version: "0.1.0" });
const winOnly = [entry("Sign-Once_0.1.0_x64-setup.exe", "windows", "ab"), entry("Sign-Once_0.1.0_x64_en-US.msi", "windows", "cd"), entry("listed-but-missing.exe", "windows", "ef"), entry("../escape.exe", "windows", "01")];
const allThree = [...winOnly.slice(0, 2), entry("Sign-Once_0.1.0_universal.dmg", "darwin", "12"), entry("Sign-Once_0.1.0_amd64.AppImage", "linux", "34")];

let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? "  " + detail : ""}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe" });

async function open(url, dlList, userAgent) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", ...(userAgent ? { userAgent } : {}) });
  await ctx.route("**/api/manifest", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(full) }));
  await ctx.route("**/data/fork-run.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(run) }));
  await ctx.route("**/docs/gas.md", (r) => r.fulfill({ contentType: "text/markdown", body: gas }));
  await ctx.route("**/docs/test-output-*.txt", (r) => r.fulfill({ contentType: "text/plain", body: "sample" }));
  await ctx.route("**/dl/*", (r) => {
    const name = decodeURIComponent(new URL(r.request().url()).pathname.slice(4));
    if (name === "manifest.json") return r.fulfill({ contentType: "application/json", body: JSON.stringify(dlList) });
    return r.fulfill({ status: name === "listed-but-missing.exe" ? 404 : 200, body: "" });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + url, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  return { ctx, page, errors };
}
const hrefs = (page, os) => page.$$eval(`[data-get="${os}"] a`, (e) => e.map((a) => a.getAttribute("href")));
const yours = (page) => page.$$eval(".plats li.yours", (e) => e.map((x) => x.dataset.os).join(","));

{
  const { ctx, page, errors } = await open("/", winOnly);
  const nums = await page.$$eval("[data-gnum]", (e) => e.map((x) => x.textContent.trim()));
  check("gas numbers come from docs/gas.md", ["301,001", "302,002", "403,003", "304,004"].every((n) => nums.join(" ").includes(n)), nums.join(" "));
  const ledger = await page.$eval("[data-ledger]", (e) => e.textContent.replace(/\s+/g, " "));
  check("ledger shows the run's gas and refusal", ledger.includes("111,111") && /refused/i.test(ledger) && !/pending/.test(ledger), ledger.slice(0, 100));
  const win = await hrefs(page, "win");
  check("home: one link per listed file that answers, each to /dl/<file>", win.join(" ") === "/dl/Sign-Once_0.1.0_x64_en-US.msi /dl/Sign-Once_0.1.0_x64-setup.exe", win.join(" "));
  check("home: the file's SHA256 is shown short, with the full value on Copy", (await page.$eval('[data-get="win"]', (e) => e.textContent)).includes("SHA256 abababab") && (await page.$(`[data-get="win"] [data-copy="${"ab".repeat(32)}"]`)) !== null);
  check("release pill says free download", /0\.1\.0, free download/.test(await page.$eval("[data-release]", (e) => e.textContent)));
  check("macOS card without a file: wording, build guide link, no button", /From source now, signed download at public release/.test(await page.$eval('[data-os="mac"]', (e) => e.textContent)) && (await page.$$('[data-os="mac"] .btn, [data-os="mac"] button')).length === 0 && (await page.$('[data-os="mac"] a[href="/docs/guide#2-install"]')) !== null);
  check("user guide link appears in the download section", (await page.$('#download a[data-guide][href="/docs/guide"]')) !== null);
  const left = await page.$$eval("[data-fixture]", (e) => e.map((x) => x.dataset.fixture));
  check("no placeholder is left once every file is there", left.length === 0, [...new Set(left)].join(", "));
  check("home: 0 errors", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
for (const [os, ua] of [
  ["win", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36"],
  ["mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18 Safari/605.1.15"],
  ["linux", "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0"],
]) {
  const { ctx, page, errors } = await open("/download", allThree, ua);
  const got = await yours(page);
  const link = await hrefs(page, os);
  const primary = await page.$$eval(".plats .btn.primary", (e) => e.map((a) => a.closest("li").dataset.os).join(","));
  check(`/download on ${os}: that card is highlighted and has the light button`, got === os && primary === os && link.length > 0 && link.every((h) => h.startsWith("/dl/")) && errors.length === 0, `yours=${got} primary=${primary} ${link[0] || ""}`);
  await ctx.close();
}
{
  const { ctx, page } = await open("/download", allThree, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148");
  check("/download on a phone: no card claims to be your system", (await yours(page)) === "");
  await ctx.close();
}
await browser.close();
console.log(failed ? `${failed} failed` : "handover paths ok");
process.exit(failed ? 1 : 0);
