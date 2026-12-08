// Test 3: serve app/ui with the SAME CSP header as the app and prove, in a real browser (Edge via playwright-core),
// that fetch, WebSocket, XHR and beacon to external hosts are blocked, that the page itself still works, and that
// the in-app "Prove it's offline" panel reports all three attempts BLOCKED. Also: browser-level flows of the UI.
import test from "node:test";
import assert from "node:assert/strict";
import { launchEdge } from "../scripts/real-app.mjs";
import { serveUi, CSP } from "../scripts/serve-ui.mjs";
import * as D from "../scripts/drive-lib.mjs";
import * as S from "../../sdk/src/index.ts";
import { readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let server, url, edge, browser, ctx, page;
const violations = [];

async function startBrowser() {
  ({ server, url } = await serveUi(0));
  edge = await launchEdge({ port: 9350 });
  browser = edge.browser;
  ctx = browser.contexts()[0];
  for (let i = 0; i < 25 && !ctx.pages().length; i++) await new Promise((r) => setTimeout(r, 200));
  page = ctx.pages()[0];
  await page.setViewportSize({ width: 1100, height: 720 });
  page.on("pageerror", (e) => violations.push("pageerror: " + e.message));
  await page.goto(url);
  await D.waitReady(page);
}

test("the page is served with exactly the app's CSP header", async () => {
  await startBrowser();
  const res = await page.request.get(url);
  assert.equal(res.headers()["content-security-policy"], CSP);
});

test("fetch, WebSocket, XMLHttpRequest and sendBeacon to external hosts are all blocked", async () => {
  const r = await page.evaluate(async () => {
    const seen = [];
    document.addEventListener("securitypolicyviolation", (e) => seen.push({ uri: e.blockedURI, dir: e.effectiveDirective }));
    const out = {};
    out.fetch = await fetch("https://example.com/", { mode: "no-cors" }).then(() => "reached", (e) => e.name);
    out.ws = await new Promise((res) => { try { const w = new WebSocket("wss://example.com/"); w.onopen = () => res("reached"); w.onerror = () => res("error"); } catch (e) { res(e.name); } });
    out.xhr = await new Promise((res) => { const x = new XMLHttpRequest(); x.onload = () => res("reached"); x.onerror = () => res("error"); x.open("GET", "https://example.com/"); x.send(); });
    navigator.sendBeacon("https://example.com/beacon", "x");
    out.sameOrigin = await fetch("/index.html").then(() => "reached", () => "blocked");
    out.img = await new Promise((res) => { const i = new Image(); i.onload = () => res("reached"); i.onerror = () => res("blocked"); i.src = "https://example.com/x.png"; });
    out.script = await new Promise((res) => { const s = document.createElement("script"); s.src = "https://example.com/x.js"; s.onload = () => res("reached"); s.onerror = () => res("blocked"); document.head.append(s); });
    out.frame = await new Promise((res) => { const f = document.createElement("iframe"); f.src = "https://example.com/"; f.onload = () => res("loaded?"); f.onerror = () => res("blocked"); document.body.append(f); setTimeout(() => res("blocked"), 800); });
    await new Promise((r) => setTimeout(r, 300));
    out.seen = seen.map((s) => `${s.dir}:${s.uri}`);
    return out;
  });
  assert.equal(r.fetch, "TypeError");
  assert.notEqual(r.fetch, "reached");
  assert.equal(r.ws, "error");
  assert.equal(r.xhr, "error");
  assert.equal(r.sameOrigin, "blocked", "even the page's own origin is closed to scripts: connect-src has only the IPC values");
  assert.equal(r.img, "blocked");
  assert.equal(r.script, "blocked");
  for (const needle of ["connect-src:https://example.com/", "connect-src:wss://example.com/", "connect-src:https://example.com/beacon", "img-src:https://example.com/x.png", "script-src-elem:https://example.com/x.js"]) {
    assert.ok(r.seen.some((s) => s.startsWith(needle.split(":")[0]) && s.endsWith(needle.slice(needle.indexOf(":") + 1))), `violation event for ${needle}; saw ${r.seen}`);
  }
});

test("inline script injection is refused by script-src", async () => {
  const r = await page.evaluate(() => {
    window.__pwn = 0;
    const s = document.createElement("script");
    s.textContent = "window.__pwn = 1";
    document.head.append(s);
    return { pwn: window.__pwn };
  });
  assert.equal(r.pwn, 0);
});

test("create flow in a browser: 24 words, three-word check rejects a wrong word, then builds the tree", async () => {
  await page.click("#welcome-create");
  await page.waitForSelector("#words-next");
  const words = await page.$$eval(".words-grid .t", (e) => e.map((x) => x.textContent));
  assert.equal(words.length, 24);
  await page.click("#words-next");
  await page.waitForSelector("#check-next");
  const labels = await page.$$eval(".check-grid .field-label", (e) => e.map((x) => Number(/(\d+)$/.exec(x.textContent)[1])));
  assert.equal(labels.length, 3);
  assert.ok(new Set(labels).size === 3 && labels.every((n) => n >= 1 && n <= 24));
  const inputs = await page.$$(".check-grid input");
  for (let i = 0; i < 3; i++) await inputs[i].fill(i === 1 ? "wrongword" : words[labels[i] - 1]);
  await page.click("#check-next");
  assert.match(await page.innerText(".check-grid"), /This is not the word/);
  await inputs[1].fill(words[labels[1] - 1]);
  await page.click("#check-next");
  await page.waitForSelector("#password-next");
  const pw = await page.$$('input[type="password"]');
  await pw[0].fill("short");
  await pw[1].fill("short");
  await page.click("#password-next");
  assert.match(await page.innerText("form"), /at least 10 characters/);
  await pw[0].fill("a long enough password");
  await pw[1].fill("a different password!");
  await page.click("#password-next");
  assert.match(await page.innerText("form"), /two passwords differ/);
  await pw[1].fill("a long enough password");
  await page.click("#password-next");
  await page.waitForSelector("#build-done", { timeout: 120000 });
  assert.match(await page.innerText(".build-status"), /JavaScript fallback/, "browser uses the Worker fallback");
  await page.click("#build-done");
  await page.waitForSelector("#acct-name");
  assert.equal(await page.innerText("#keys-left"), "1,024");
});

test("Prove it's offline in the browser: three BLOCKED rows, the CSP string and the capability list", async () => {
  await D.go(page, "settings");
  await page.click("#proof-run");
  for (let i = 0; i < 60 && (await page.locator(".proof-row.blocked").count()) < 3; i++) await page.waitForTimeout(250);
  assert.equal(await page.locator(".proof-row.blocked").count(), 3);
  assert.equal(await page.locator(".proof-row.reached, .proof-row.failed").count(), 0);
  assert.match(await page.innerText(".proof-summary"), /All 3 attempts were stopped/);
  assert.match(await page.innerText("#csp-string"), /connect-src ipc: http:\/\/ipc\.localhost;/);
  assert.match(await page.innerText("#caps-list"), /allow-vault-save/);
});

test("lock and unlock; wrong password is refused with a clear message", async () => {
  await page.click("#lock-now");
  await page.waitForSelector('input[type="password"]');
  await page.fill('input[type="password"]', "wrong wrong wrong");
  await page.keyboard.press("Enter");
  assert.match(await page.innerText(".field-error:not([hidden])"), /Wrong password/);
  await page.fill('input[type="password"]', "a long enough password");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#lock-now");
});

test("settings: show the 24 words (password first), export an encrypted seed file that decrypts, then wipe", async () => {
  await D.go(page, "settings");
  await page.click("#show-words");
  await page.fill('.modal input[type="password"]', "wrong wrong wrong");
  await page.keyboard.press("Enter");
  assert.match(await page.innerText(".modal .field-error:not([hidden])"), /Wrong password/);
  await page.fill('.modal input[type="password"]', "a long enough password");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".modal .words-grid");
  const words = await page.$$eval(".modal .words-grid .t", (e) => e.map((x) => x.textContent));
  assert.equal(words.length, 24);
  const seed = S.wordsToSeed(words);
  await page.keyboard.press("Escape");
  await page.click("#export-seed");
  await page.fill('.modal input[type="password"]', "too short");
  const [bad] = await Promise.all([page.waitForSelector(".modal .field-error:not([hidden])"), page.click("#export-go")]);
  assert.match(await bad.innerText(), /at least 10 characters/);
  await page.fill('.modal input[type="password"]', "seed file password");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export-go")]);
  const tmpPath = join(tmpdir(), `signonce-seed-${process.pid}.json`);
  await dl.saveAs(tmpPath);
  const file = JSON.parse(readFileSync(tmpPath, "utf8"));
  unlinkSync(tmpPath);
  assert.equal(file.format, "sign-once-seed");
  assert.equal(file.cipher.name, "AES-256-GCM");
  assert.deepEqual(await S.decryptSeed(file, "seed file password"), seed, "the exported file decrypts to the same seed");
  await assert.rejects(S.decryptSeed(file, "not the password!"), /wrong password/);
  assert.ok(!JSON.stringify(file).includes(Buffer.from(seed).toString("hex")));
});

test("wipe: needs the typed word, then the vault is gone and the app is back at the welcome screen", async () => {
  await D.go(page, "settings");
  await page.click("#wipe");
  assert.equal(await page.isDisabled("#wipe-go"), true);
  await page.fill('.modal input[type="text"], .modal input:not([type])', "WIPE");
  await page.click("#wipe-go");
  await page.waitForSelector("#welcome-create");
  assert.equal(await page.evaluate(() => localStorage.getItem("signonce.vault")), null);
});

test("restore: autocomplete suggests words, a wrong order shows the checksum error, the right words are accepted", async () => {
  const q = page; // after the wipe test the app is back at the welcome screen
  assert.equal(await page.evaluate(() => localStorage.getItem("signonce.vault")), null);
  await q.click("#welcome-restore");
  await q.waitForSelector("#rw-0");
  await q.focus("#rw-0");
  await q.keyboard.type("aban");
  assert.equal(await q.innerText(".sugg li >> nth=0"), "abandon");
  await q.keyboard.press("Tab");
  assert.equal(await q.inputValue("#rw-0"), "abandon");
  await q.fill("#rw-0", "");
  await q.fill("#rw-0", D.DEMO_WORDS.join(" ")); // paste-like fill goes through input, so use the clipboard path below
  await q.evaluate((text) => {
    const el = document.getElementById("rw-0");
    const dt = new DataTransfer();
    dt.setData("text", text);
    el.value = "";
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, [...D.DEMO_WORDS].reverse().join(" "));
  assert.match(await q.innerText(".restore-status"), /checksum does not match/);
  assert.equal(await q.isDisabled("#restore-next"), true);
  await q.evaluate((text) => {
    const el = document.getElementById("rw-0");
    const dt = new DataTransfer();
    dt.setData("text", text);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, D.DEMO_WORDS.join(" "));
  assert.match(await q.innerText(".restore-status"), /Checksum matches. Seed fingerprint 00762180/);
  assert.equal(await q.isDisabled("#restore-next"), false);
  await q.fill("#rw-5", "notaword");
  assert.match(await q.innerText(".restore-status"), /does not match|not in the word list|checksum/i);
});

test("no JavaScript errors were raised during the run", async () => {
  assert.deepEqual(violations, []);
  // closing is part of the last test, so nothing is left running after the suite
  server.close();
  await edge.close();
  await new Promise((r) => setTimeout(r, 1500));
});
