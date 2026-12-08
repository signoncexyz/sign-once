// Outsider test: headless Chrome against the local site, as a stranger would use it.  node test/outsider.mjs
// Needs `npm start` (port 5440). `npm run fork` too for the /rpc checks (they are SKIPPED, not passed, without it).
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { STUB_WORDS } from "./stub-sdk.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(HERE, "..", "shots", "outsider");
fs.mkdirSync(SHOTS, { recursive: true });
const BASE = process.env.BASE || "http://127.0.0.1:5440";
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PAGES = ["/", "/app", "/docs", "/docs/guide", "/docs/features", "/download", "/security", "/status"];

let failed = 0, passed = 0, skipped = 0;
const check = (name, ok, detail = "") => { ok ? passed++ : failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? "  " + detail : ""}`); };
const skip = (name, why) => { skipped++; console.log(`SKIP ${name}  (${why})`); };

const browser = await chromium.launch({ executablePath: CHROME, args: ["--enable-gpu", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
const requests = [];
function watch(page, errors) {
  page.on("request", (r) => requests.push({ url: r.url(), body: r.postData() || "", headers: JSON.stringify(r.headers()) }));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
}
async function open(ctx, url, wait = 1200) {
  const page = await ctx.newPage();
  const errors = [];
  watch(page, errors);
  const res = await page.goto(BASE + url, { waitUntil: "load" });
  await page.waitForTimeout(wait);
  return { page, errors, status: res.status() };
}
async function until(page, fn, arg, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(fn, arg).catch(() => false)) return true;
    await page.waitForTimeout(150);
  }
  return false;
}
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim());

const manifest = await (await fetch(BASE + "/api/manifest")).json();

// ------------------------------------------------------------------ 1. pages, 1440 and 390: load, errors, overflow, text size, screenshots
const links = new Map(); // href -> page it was found on
for (const [tag, width, height] of [["1440", 1440, 900], ["390", 390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: width < 700, hasTouch: width < 700 });
  for (const p of PAGES) {
    const { page, errors, status } = await open(ctx, p);
    // walk the page once so lazy parts load, then look at it
    const H = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < H; y += height) { await page.evaluate((v) => scrollTo({ top: v, behavior: "instant" }), y); await page.waitForTimeout(90); }
    await page.waitForTimeout(700);
    check(`${tag} ${p} loads with 0 console errors`, status === 200 && errors.length === 0, errors.join(" | ").slice(0, 240));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    check(`${tag} ${p} has no horizontal scroll`, wide <= width, `scrollWidth ${wide}`);
    const small = await page.evaluate(() => {
      const out = [];
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = walk.nextNode()); ) {
        const el = n.parentElement;
        if (!n.textContent.trim() || !el.getClientRects().length || el.closest("script,style,.sr,title")) continue;
        const size = el.closest("svg") ? parseFloat(getComputedStyle(el).fontSize) * (el.closest("svg").getBoundingClientRect().width / (el.closest("svg").viewBox.baseVal.width || 1)) : parseFloat(getComputedStyle(el).fontSize);
        if (size > 0 && size < 12.95) out.push(`${Math.round(size * 10) / 10}px "${n.textContent.trim().slice(0, 30)}"`);
      }
      return out;
    });
    check(`${tag} ${p} has no text under 13px`, small.length === 0, small.slice(0, 4).join("; "));
    for (const h of await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href")))) if (!links.has(h)) links.set(h, p);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(SHOTS, `${p === "/" ? "home" : p.slice(1)}-${tag}.png`), fullPage: true });
    await page.close();
  }
  await ctx.close();
}

// ------------------------------------------------------------------ 2. every link and CTA
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const internal = [...links].filter(([h]) => h.startsWith("/") || h.startsWith("#"));
  const bad = [];
  for (const [href, from] of internal) {
    const url = href.startsWith("#") ? from + href : href;
    if (/\.(exe|msi|txt|md|json|js)$|SHA256SUMS/i.test(url)) {
      if ((await fetch(BASE + url)).status !== 200) bad.push(url);
      continue;
    }
    // click the real element on the page it lives on
    const { page, errors } = await open(ctx, from, 500);
    const el = page.locator(`a[href="${href}"]:visible`).first();
    try {
      if (href.endsWith("#main")) { await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); } // skip link: keyboard only
      else if (await el.count()) await el.click({ timeout: 4000 });
      else await page.goto(BASE + url);
      await page.waitForLoadState("load");
      await page.waitForTimeout(350);
      const u = new URL(page.url());
      const hashOk = !u.hash || await page.evaluate((id) => !!document.getElementById(id), u.hash.slice(1));
      const status = (await fetch(BASE + u.pathname)).status;
      if (status !== 200 || !hashOk || errors.length) bad.push(`${url} (${status}${hashOk ? "" : ", missing anchor"}${errors.length ? ", " + errors[0] : ""})`);
    } catch (e) { bad.push(`${url} ${e.message.split("\n")[0]}`); }
    await page.close();
  }
  check(`every internal link and CTA lands (${internal.length} clicked)`, bad.length === 0, bad.join(", "));
  const external = [...links.keys()].filter((h) => /^https?:/.test(h));
  const ALLOWED = ["https://x.com/signonce", "https://github.com/signoncexyz"];
  check(`external links are only the brand's X and GitHub (${external.length})`, external.every((h) => ALLOWED.includes(h)), external.join(" "));
  const buy = await (await open(ctx, "/", 300)).page;
  check("Buy is disabled and the CA slot says it appears at launch", await buy.$eval("[data-buy]", (b) => b.disabled) && /appears here at launch|CA at launch/.test(await text(buy, "[data-ca]")));
  await buy.close();
  await ctx.close();
}

// ------------------------------------------------------------------ 3. home: every interaction
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const { page, errors } = await open(ctx, "/", 1000);
  const gl = await until(page, () => !!document.querySelector(".stage.on canvas"), null, 12000);
  check("hero: three.js ring comes up on desktop", gl);
  if (gl) {
    await page.waitForTimeout(1500);
    await page.click(".retire-btn");
    check("hero: pressing the ring retires key 1 and arms key 2", await until(page, () => /Key 2 of 1,024 armed\. 1 retired/.test(document.querySelector("[data-tape-state]").textContent)), await text(page, "[data-tape-state]"));
    const states = [];
    for (const f of [0.1, 0.45, 0.97]) {
      await page.evaluate((v) => { const t = document.querySelector(".hero-track"); scrollTo({ top: (t.offsetHeight - document.querySelector(".hero").offsetHeight) * v, behavior: "instant" }); }, f);
      await page.waitForTimeout(600);
      states.push(await text(page, "[data-tape-state]"));
    }
    check("hero: scrolling goes signing, retired, next armed", /signing/.test(states[0]) && /retired/.test(states[1]) && /Key 3 of 1,024 armed/.test(states[2]), states.join(" / "));
  }
  await page.click("[data-sign]");
  check("signer card: signing spends the key and starts frames", /Key 312 is spent/.test(await text(page, "[data-sign-out]")) && await until(page, () => document.querySelector("[data-sign-qr]").classList.contains("on")));
  await page.click("[data-sign]");
  check("signer card: the next action uses key 313", /key 313/.test(await text(page, "[data-sign]")));
  await page.click('[data-pay="12"]');
  check("agent card: 18 + 12 is refused at the cap of 25", /Refused/.test(await text(page, "[data-verdict]")) && (await text(page, "[data-used]")) === "18");
  await page.click('[data-pay="5"]');
  check("agent card: 5 is paid", (await text(page, "[data-used]")) === "23");
  await page.click("[data-revoke]");
  await page.click('[data-pay="5"]');
  check("agent card: after revoke every payment is refused", /revoked/.test(await text(page, "[data-verdict]")));
  await page.click(".g >> nth=0");
  check("guardians: one approval starts nothing", /Nothing is pending/.test(await text(page, "[data-g-state]")));
  await page.click(".g >> nth=2");
  check("guardians: two approvals start the 7-day wait", /day 0 of 7/.test(await text(page, "[data-g-state]")));
  await page.focus("#gday");
  await page.keyboard.press("End");
  check("guardians: day 7 can finish", /can finish/.test(await text(page, "[data-g-state]")));
  await page.click("[data-g-cancel]");
  check("guardians: owner cancels", /Cancelled/.test(await text(page, "[data-g-state]")));
  await page.focus("#t-acc");
  await page.keyboard.press("ArrowRight");
  check("tabs: arrow key moves to Agents", await page.$eval("#p-agt", (e) => !e.hidden) && await page.$eval("#p-acc", (e) => e.hidden));
  await page.keyboard.press("End");
  check("tabs: End moves to Recovery", await page.$eval("#p-rec", (e) => !e.hidden));
  await page.click("#op-t-verify");
  check("the two tab sets do not touch each other", await page.$eval("#p-rec", (e) => !e.hidden) && await page.$eval("#op-verify", (e) => !e.hidden));
  await page.click("[data-quantum]");
  check("quantum switch changes both wallets", /signs as you/.test(await text(page, "[data-a-out]")) && /spent keys only/.test(await text(page, "[data-b-out]")));
  await page.click('[data-mode="holder"]');
  check("holders: preview says it is off today", /off today/.test(await text(page, "[data-relay-note]")));
  await page.hover(".marq");
  check("marquee pauses on hover", (await page.$eval(".marq ul", (e) => getComputedStyle(e).animationPlayState)) === "paused");
  const hold = page.locator("[data-hold]");
  await hold.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1800);
  const box = await hold.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await page.waitForTimeout(400); await page.mouse.up();
  await page.waitForTimeout(700);
  check("hold: letting go early spends nothing", /^0 keys/.test(await text(page, "[data-hold-state]")));
  await page.mouse.down(); await page.waitForTimeout(2700); await page.mouse.up();
  check("hold: a full hold retires one key", await until(page, () => /^1 key retired/.test(document.querySelector("[data-hold-state]").textContent)), await text(page, "[data-hold-state]"));
  check("home: 0 errors after all interactions", errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}

// ------------------------------------------------------------------ 4. phones and reduced motion never download three.js
for (const [name, opts] of [["phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ["reduced motion", { viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" }]]) {
  const ctx = await browser.newContext(opts);
  const mark = requests.length;
  const { page, errors } = await open(ctx, "/", 1500);
  await page.evaluate(() => document.querySelector("#retire").scrollIntoView());
  await page.waitForTimeout(1200);
  check(`${name}: no WebGL bundle, still image and flat ring instead`, !requests.slice(mark).some((r) => r.url.includes("/vendor/ring.js")) && (await page.$(".last-stage svg")) !== null && errors.length === 0);
  await ctx.close();
}

// ------------------------------------------------------------------ 5. /app without and with an SDK
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (!manifest.sdk) {
    const { page } = await open(ctx, "/app", 900);
    check("/app without the SDK says so and disables signing", await page.$eval("[data-missing]", (e) => !e.hidden && /SDK not loaded yet/.test(e.textContent)) && await page.$eval("[data-new]", (b) => b.disabled) && await page.$eval("[data-sign]", (b) => b.disabled));
    await page.close();
  } else skip("/app without the SDK", "the real SDK is on this server");
  await ctx.close();
}
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const stub = fs.readFileSync(path.join(HERE, "stub-sdk.js"), "utf8");
  await ctx.route("**/sdk/dist/once-sdk.js", (r) => r.fulfill({ contentType: "text/javascript", body: stub }));
  await ctx.route("**/api/manifest", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...manifest, sdk: true, forkRun: true }) }));
  await ctx.route("**/data/fork-run.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ chainId: 4663, factory: "0x" + "12".repeat(20), txs: [] }) }));
  const mark = requests.length;
  const { page, errors } = await open(ctx, "/app", 900);
  await page.click("[data-new]");
  const shown = await page.$$eval("[data-words] li", (l) => l.map((e) => e.textContent));
  check("/app (stub SDK): 24 words are shown", shown.join(" ") === STUB_WORDS.join(" "));
  await page.$$eval("[data-check-fields] input", (els) => els.forEach((e) => (e.value = "wrong")));
  await page.click("[data-check] button");
  check("/app (stub SDK): a wrong word is refused", /does not match/.test(await text(page, '[data-msg="seed"]')));
  await page.$$eval("[data-check-fields] input", (els, words) => els.forEach((e) => (e.value = words[+e.dataset.i])), STUB_WORDS);
  await page.click("[data-check] button");
  check("/app (stub SDK): the three-word check builds the tree", await until(page, () => /^0xabab/.test(document.querySelector("[data-root]").textContent)));
  await page.fill("#amount", "0.01");
  await page.click("[data-review]");
  check("/app (stub SDK): the action is shown in words before signing", await until(page, () => /Send 0\.01 ETH/.test(document.querySelector("[data-d-title]").textContent)));
  await page.click("[data-sign]");
  check("/app (stub SDK): signing shows frames and disables the button", await until(page, () => !document.querySelector("[data-out]").hidden) && await page.$eval("[data-sign]", (b) => b.disabled));
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("[data-save]")]);
  check("/app (stub SDK): signed.json can be saved", download.suggestedFilename() === "signed.json");
  await page.fill("#amount", "0.02");
  await page.click("[data-review]");
  await page.click("[data-sign]");
  check("/app (stub SDK): the same key number will not sign twice in a tab", /already signed/.test(await text(page, '[data-msg="sign"]')), await text(page, '[data-msg="sign"]'));
  // restore path
  await page.click("[data-restore-toggle]");
  await page.fill("#restore", STUB_WORDS.join(" "));
  await page.click("[data-restore-go]");
  check("/app (stub SDK): restore clears the typed words from the field", await until(page, () => document.querySelector("#restore").value === ""));

  const seedHex = Buffer.from("stubseed:" + STUB_WORDS.join("-")).toString("hex");
  const triples = STUB_WORDS.slice(0, -2).map((_, i) => STUB_WORDS.slice(i, i + 3));
  const sent = requests.slice(mark);
  const leaks = sent.filter((r) => {
    const hay = decodeURIComponent(r.url) + " " + r.body + " " + r.headers;
    return hay.includes(seedHex) || hay.includes("stubseed") || triples.some((t) => hay.includes(t.join(" ")) || hay.includes(t.join("+")) || hay.includes(t.join("-")) || hay.includes(t.join('","')));
  });
  check(`/app (stub SDK): no request carries words or seed (${sent.length} requests checked)`, leaks.length === 0, leaks.map((r) => r.url).join(" "));
  const stored = await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage) + document.cookie);
  check("/app (stub SDK): nothing stored in localStorage, sessionStorage or cookies", stored === "{}{}", stored.slice(0, 80));
  check("/app (stub SDK): only same-origin requests", sent.every((r) => r.url.startsWith(BASE) || r.url.startsWith("blob:") || r.url.startsWith("data:")));
  check("/app (stub SDK): 0 console errors", errors.length === 0, errors.join(" | ").slice(0, 200));
  await ctx.close();
}

// ------------------------------------------------------------------ 6. server: rpc proxy and its refusals
{
  const rpc = async (method, params = []) => (await (await fetch(BASE + "/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json());
  for (const m of ["eth_sendTransaction", "anvil_setBalance", "eth_sign", "personal_sign", "eth_accounts"]) {
    check(`/rpc refuses ${m}`, /not available/.test((await rpc(m)).error?.message || ""));
  }
  const chain = await rpc("eth_chainId");
  if (chain.result) check("/rpc reaches the local fork, chain 4663", Number(chain.result) === 4663, chain.result);
  else skip("/rpc reaches the local fork", "no fork running");
  const cross = await fetch(BASE + "/api/relay", { method: "POST", headers: { "content-type": "application/json", origin: "https://example.com" }, body: "{}" });
  check("/api/relay refuses another origin", cross.status === 403);
  for (const p of ["/..%2fbrand.json", "/%2e%2e/server/serve.mjs", "/src/pages/index.html", "/data/..%2fbrand.json"]) {
    const r = await fetch(BASE + p);
    check(`server does not hand out ${p}`, r.status === 404, String(r.status));
  }
}
// ------------------------------------------------------------------ 7. the one thing still waiting
if (manifest.sdk) skip("sign on the fork with the real SDK", "SDK present: run the /app flow by hand and extend this test");
else skip("sign on the fork with the real SDK", "sdk/dist/once-sdk.js has not been handed over");

// ------------------------------------------------------------------ 8. every download button hands over the real file
const files = await (await fetch(BASE + "/dl/manifest.json")).json();
// Playwright's own Chromium: branded Chrome cancels .exe/.msi downloads when nobody is there to press Keep
const saver = await chromium.launch();
for (const p of ["/dl", "/dl/", "/dl/..%2f..%2fbrand.json", "/dl/%2e%2e%2fjs%2fdata.js", "/dl/..%5c..%5cbrand.json", "/dl/.hidden", "/dl/nope.exe"]) {
  const res = await fetch(BASE + p);
  check(`/dl refuses ${p}`, res.status === 404 && !(await res.text()).includes('"ticker"'), String(res.status));
}
for (const url of ["/", "/download"]) {
  const ctx = await saver.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, reducedMotion: "reduce" });
  const { page, errors } = await open(ctx, url, 1500);
  const links = page.locator('a[download][href^="/dl/"]');
  const total = await links.count();
  let clicked = 0;
  const bad = [], got = new Set();
  for (let i = 0; i < total; i++) {
    const a = links.nth(i);
    if (!(await a.isVisible())) continue;
    const name = decodeURIComponent((await a.getAttribute("href")).slice(4));
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 8000 }), a.click()]).catch(() => [null]);
    if (!download) { bad.push(name + " no download"); continue; }
    const body = fs.readFileSync(await download.path());
    const want = files.find((f) => f.file === name);
    if (want && (body.length !== want.bytes || createHash("sha256").update(body).digest("hex") !== want.sha256)) bad.push(name + " differs from the manifest");
    clicked++; got.add(name);
  }
  check(`${url}: all ${clicked} visible download links save the real file`, bad.length === 0 && files.every((f) => got.has(f.file)) && errors.length === 0, bad.concat(errors).join(", "));
  for (const f of files) {
    const r = await fetch(BASE + "/dl/" + f.file, { method: "HEAD" });
    if (url === "/") check(`/dl/${f.file}: 200, attachment, ${f.bytes} bytes`, r.status === 200 && /^attachment/.test(r.headers.get("content-disposition") || "") && +r.headers.get("content-length") === f.bytes);
  }
  await ctx.close();
}

// ------------------------------------------------------------------ 9. the download stepper: every tab, every step, pause, paste-and-compare
for (const url of ["/", "/download"]) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
  const { page, errors } = await open(ctx, url, 1500);
  await page.locator("[data-stepper]").scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  const bad = [];
  let steps = 0;
  for (const tab of ["win", "verify", "linux", "mac"]) {
    await page.click(`#op-t-${tab}`);
    if (!(await page.locator(`#op-${tab}`).isVisible())) bad.push(tab + " tab");
    const n = await page.locator(`#op-${tab} .op-steps > li`).count();
    for (let i = 0; i < n; i++, steps++) {
      await page.locator(`#op-${tab} .op-t`).nth(i).click();
      await page.waitForTimeout(450);
      if (!(await page.locator(`#op-${tab} .op-steps > li`).nth(i).locator(".op-pic").isVisible())) bad.push(`${tab} step ${i + 1} has no picture`);
    }
  }
  check(`${url}: stepper, 4 tabs and ${steps} steps all show their picture`, bad.length === 0 && steps === 7, bad.join(", "));
  await page.click("#op-t-win");
  await page.click("[data-op-pause]");
  check(`${url}: stepper pause button toggles`, (await text(page, "[data-op-pause]")) === "Play steps");
  await page.click("#op-t-verify");
  const msi = files.find((f) => f.file.endsWith(".msi"));
  await page.locator("#op-verify .op-t").nth(0).click();
  await page.click("[data-op-copy]");
  check(`${url}: Copy SHA256 puts the manifest hash on the clipboard`, (await page.evaluate(() => navigator.clipboard.readText())) === msi.sha256);
  await page.locator("#op-verify .op-t").nth(2).click();
  await page.fill("#op-paste", msi.sha256.toUpperCase());
  const yes = await text(page, "[data-op-match]");
  await page.fill("#op-paste", "0".repeat(64));
  check(`${url}: paste-and-compare says match, then no match`, /^Match/.test(yes) && /^No match/.test(await text(page, "[data-op-match]")), yes);
  check(`${url}: 0 errors in the stepper`, errors.length === 0, errors.join(" | "));
  await ctx.close();
}

await saver.close();
await browser.close();
console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
process.exit(failed ? 1 : 0);
