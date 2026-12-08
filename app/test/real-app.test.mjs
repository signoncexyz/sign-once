// Test 4: the REAL built app (src-tauri/target/release/sign-once.exe), driven over CDP. Skipped, loudly, if it is not built.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { launchApp, haveExe } from "../scripts/real-app.mjs";
import * as D from "../scripts/drive-lib.mjs";
import * as S from "../../sdk/src/index.ts";

const skip = haveExe() ? false : "the app is not built (run `npx tauri build` in app/)";
let app, page;
const DATA = mkdtempSync(join(tmpdir(), "signonce-vault-"));
const NOW = () => Math.floor(Date.now() / 1000);

test("the real app starts, in a secure context, with the tauri origin and the exact window size", { skip }, async () => {
  app = await launchApp({ demo: true, port: 9341, dataDir: DATA });
  page = app.page;
  await D.waitReady(page);
  const info = await page.evaluate(() => ({ origin: location.origin, secure: isSecureContext, subtle: Boolean(crypto.subtle), ipc: Boolean(window.__TAURI_INTERNALS__), global: typeof window.__TAURI__, w: innerWidth, h: innerHeight }));
  assert.equal(info.origin, "http://tauri.localhost");
  assert.ok(info.secure && info.subtle && info.ipc);
  assert.equal(info.global, "undefined", "withGlobalTauri is off");
  assert.deepEqual([info.w, info.h], [1100, 720]);
});

test("create from the demo seed: native tree build, root equals the SDK's, address from the factory", { skip }, async () => {
  const t0 = Date.now();
  await D.createDemoAccount(page);
  const ms = Date.now() - t0;
  console.log(`# create flow took ${ms} ms`);
  assert.ok(ms < 15000, "native build is fast");
  assert.ok(existsSync(join(app.data, "vault.once")), "vault file written");
  await D.setFactory(page);
  await D.go(page, "accounts");
  const addr = await page.innerText("#acct-address");
  assert.equal(addr, D.demoAccountAddress(), "the Rust tree (root, pubSeed) gives the same account as the SDK tree");
  assert.equal(await page.innerText("#keys-left"), "1,024");
});

test("the vault file is encrypted: magic header, no seed, no words", { skip }, async () => {
  const raw = readFileSync(join(app.data, "vault.once"));
  assert.equal(raw.subarray(0, 8).toString(), "ONCEVLT1");
  assert.ok(!raw.includes(Buffer.from(Buffer.from(D.DEMO_SEED).toString("hex"))));
  for (const w of D.DEMO_WORDS.slice(0, 5)) assert.ok(!raw.includes(Buffer.from(w)));
  assert.ok(readdirSync(app.data).every((f) => /^vault\.once(\.bak)?$/.test(f)), "only the vault and its backup are on disk");
});

test("Prove it's offline in the real app: all three attempts BLOCKED by the CSP", { skip }, async () => {
  await D.go(page, "settings");
  await page.click("#proof-run");
  for (let i = 0; i < 60 && (await page.locator(".proof-row.blocked").count()) < 3; i++) await page.waitForTimeout(250);
  assert.equal(await page.locator(".proof-row.blocked").count(), 3);
  // The web view reports the policy it actually enforced in the violation event (the page cannot fetch its own headers:
  // connect-src has no 'self'). That string is what is checked here.
  const header = await page.getAttribute("#csp-string", "data-raw");
  const d = Object.fromEntries(header.split(";").map((x) => x.trim()).filter(Boolean).map((x) => { const [k, ...v] = x.split(/\s+/); return [k, v]; }));
  assert.deepEqual(d["connect-src"], ["ipc:", "http://ipc.localhost"]);
  assert.deepEqual(d["default-src"], ["'self'"]);
  assert.deepEqual(d["frame-ancestors"], ["'none'"]);
  assert.ok(!d["script-src"].some((x) => /unsafe/.test(x)), "no unsafe script source");
  assert.ok(d["script-src"].every((x) => x === "'self'" || x.startsWith("'sha256-")), "script-src: self plus Tauri's own hashes only");
  assert.ok(!/https?:\/\/(?!ipc\.localhost)/.test(header));
  console.log("# effective CSP:", header.replace(/'sha256-[^']+'/g, "'sha256-...'"));
  const text = await page.innerText("#proof");
  assert.match(text, /BLOCKED by the CSP/);
  assert.ok(!/REACHED THE NETWORK/.test(text));
  assert.match(await page.innerText("#csp-string"), /connect-src ipc: http:\/\/ipc\.localhost/);
  const caps = await page.innerText("#caps-list");
  assert.match(caps, /core:default/);
  assert.ok(!/http|shell|opener|updater/.test(caps.replace(/allow-/g, "")), "capability list shows no network-capable permission");
});

test("sign an ETH send: decoded in words, hold to confirm, QR + file, signature verifies, key burned once", { skip }, async () => {
  const wei = 5n * 10n ** 17n;
  await D.pasteRequest(page, D.makeRequest({ nonce: 17, nextLeaf: 711 }));
  await page.waitForSelector("#compose-review");
  await page.fill(".compose-form input >> nth=0", D.BOB);
  await page.fill(".compose-form input >> nth=1", "0.5");
  await page.click("#compose-review");
  await page.waitForSelector("#hold-sign");
  assert.equal(await page.innerText("#decoded-title"), "Send 0.5 ETH");
  assert.match(await page.innerText(".decoded"), /0x0{34}0[bB]0[bB]00/);
  await D.holdToSign(page);
  await page.waitForSelector("#save-signed", { timeout: 15000 });
  const signedText = await page.evaluate(async () => { const m = await import("./js/screens/sign.js"); const s = await import("./js/sdk.js"); return s.toJson(m.flow.result.signed); });
  const signed = S.fromJson(signedText);
  assert.equal(signed.leaf, 711);
  const tree0 = { pubSeed: "0x88d690f69d6f4a9e0d1da9d3edbc43b4e28bfb0fa6bc6862c8c3f8adfeb318a3" };
  assert.ok(S.verifySigned(signed, tree0.pubSeed), "signature made inside the real app verifies against the SDK tree");
  assert.equal(signed.request.action.value, wei);
  const frames = await page.$$eval(".qr-dots i", (e) => e.length);
  assert.ok(frames >= 8, "animated QR has several frames");
  const frame1 = await page.innerHTML(".qr-stage");
  await page.waitForTimeout(700);
  assert.notEqual(await page.innerHTML(".qr-stage"), frame1, "the QR animates");
  await page.click('button[aria-label="Pause"]');
  const hist = await page.evaluate(async () => { const s = await import("./js/state.js"); return s.accounts()[0].ledger.history.length; });
  assert.equal(hist, 1, "one confirmation, one signature, one burned key");
});

test("an older nonce is refused with the exact message; nothing is signed", { skip }, async () => {
  await D.pasteRequest(page, D.makeRequest({ nonce: 16, nextLeaf: 711, action: D.ethSend(D.BOB, 1n) }));
  await page.waitForSelector("#refusal-msg");
  assert.equal(await page.innerText("#refusal-msg"), "This request is older than what this computer already signed. Signing again could reuse a one-time key.");
});

test("same nonce is accepted but takes a NEW key (712)", { skip }, async () => {
  await D.pasteRequest(page, D.makeRequest({ nonce: 17, nextLeaf: 711, action: D.ethSend(D.BOB, 2n * 10n ** 17n) }));
  await page.waitForSelector("#hold-sign");
  assert.match(await page.innerText(".checks"), /#712 of 1,024/);
});

test("an unknown call is shown in red and needs a typed SIGN", { skip }, async () => {
  const bad = { kind: "execute", target: D.AGENT, value: 0n, data: "0xdeadbeef00", gasLimit: 200000n };
  await D.pasteRequest(page, D.makeRequest({ nonce: 18, nextLeaf: 711, action: bad }));
  await page.waitForSelector("#hold-sign");
  assert.equal(await page.innerText("#decoded-title"), "Unknown call");
  assert.equal(await page.locator(".notice-danger").count() >= 1, true);
  assert.equal(await page.isDisabled("#hold-sign"), true);
  await page.fill("#sign-typed", "sign");
  assert.equal(await page.isDisabled("#hold-sign"), false);
});

test("a request for another tree is refused and offers a way forward", { skip }, async () => {
  await D.pasteRequest(page, D.makeRequest({ nonce: 30, root: "0x" + "cd".repeat(32), action: D.ethSend(D.BOB, 1n) }));
  await page.waitForSelector("#refusal-msg");
  assert.match(await page.innerText("#refusal-msg"), /moved to a tree this computer has not built/);
  assert.ok(await page.$("#look-ahead"));
});

test("keyboard only: Tab reaches every control on Accounts and each one shows a focus ring", { skip }, async () => {
  await D.go(page, "accounts");
  await page.evaluate(() => document.activeElement?.blur());
  const stops = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    stops.push(await page.evaluate(() => { const e = document.activeElement; const cs = getComputedStyle(e); return { tag: e.tagName, label: (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 40), outline: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0 }; }));
  }
  const real = stops.filter((s) => s.tag !== "BODY");
  console.log("# tab stops:", [...new Set(real.map((s) => s.label))].join(" | "));
  const labels = real.map((s) => s.label).join("|");
  for (const want of ["Skip to content", "Accounts", "Sign", "Agents", "Guardians", "Settings", "Help", "Lock now", "New account", "Copy address", "Show account QR code", "Sign a request", "Rotate keys"]) assert.ok(labels.includes(want), `Tab never reached: ${want}`);
  assert.ok(real.every((s) => s.outline), "every focused control shows the ring: " + JSON.stringify(real.filter((s) => !s.outline)));
});

test("restart: the vault asks for the password and remembers what was signed", { skip }, async () => {
  const dataDir = DATA;
  await page.click('button[aria-label="Lock now"]');
  await page.waitForSelector('input[type="password"]');
  await page.fill('input[type="password"]', "not the password");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".field-error:not([hidden])");
  assert.match(await page.innerText(".field-error:not([hidden])"), /Wrong password/);
  await app.close();
  app = await launchApp({ demo: true, port: 9342, dataDir });
  page = app.page;
  await D.waitReady(page);
  assert.ok(await page.$('input[type="password"]'), "locked on start");
  await page.fill('input[type="password"]', D.DEMO_PASSWORD);
  await page.keyboard.press("Enter");
  await page.waitForSelector("#acct-name");
  assert.equal(await page.innerText("#keys-left"), "312", "712 used or skipped, 312 left");
  assert.match(await page.innerText("#history"), /Send 0\.5 ETH/);
});

test("rotate: builds the next tree natively, signs the rotate action, then switches to the new generation", { skip }, async () => {
  await D.go(page, "accounts");
  const used0 = await page.evaluate(async () => { const s = await import("./js/state.js"); return Object.keys(s.accounts()[0].trees).length; });
  assert.equal(used0, 1);
  await page.click("#rotate-keys");
  const t0 = Date.now();
  await page.click("#rotate-go");
  await page.waitForSelector("#build-done", { timeout: 30000 });
  console.log(`# next tree built in ${Date.now() - t0} ms`);
  await page.click("#build-done");
  await page.waitForSelector(".seg-btn");
  const newTree = await page.evaluate(async () => { const s = await import("./js/state.js"); const t = s.accounts()[0].trees["1"]; return { root: t.root, pubSeed: t.pubSeed }; });
  await page.click('.seg-btn[data-id="paste"]');
  await page.fill("#paste-box", D.framesText(D.makeRequest({ nonce: 40, nextLeaf: 800 })));
  await page.click("#paste-go");
  await page.waitForSelector("#hold-sign");
  assert.equal(await page.innerText("#decoded-title"), "Move to a fresh key tree");
  assert.match(await page.innerText(".decoded"), new RegExp(newTree.root.slice(2, 14)));
  await page.fill("#sign-typed", "SIGN");
  await D.holdToSign(page);
  await page.waitForSelector("#save-signed", { timeout: 15000 });
  const signed = S.fromJson(await page.evaluate(async () => { const m = await import("./js/screens/sign.js"); const s = await import("./js/sdk.js"); return s.toJson(m.flow.result.signed); }));
  assert.equal(signed.request.action.kind, "rotate");
  assert.equal(signed.request.action.newRoot, newTree.root);
  assert.equal(signed.leaf, 800, "the rotate takes the next key");
  // the chain rotated: the next request names the new root, and the app signs under generation 1
  await D.pasteRequest(page, { ...D.makeRequest({ nonce: 41, nextLeaf: 0, action: D.ethSend(D.BOB, 1n) }), root: newTree.root });
  await page.waitForSelector("#hold-sign");
  assert.match(await page.innerText(".checks"), /generation 1/);
  assert.match(await page.innerText(".checks"), /#0 of 1,024/);
  await D.holdToSign(page);
  await page.waitForSelector("#save-signed", { timeout: 15000 });
  const gen = await page.evaluate(async () => { const s = await import("./js/state.js"); return s.accounts()[0].generation; });
  assert.equal(gen, 1);
  const s1 = S.fromJson(await page.evaluate(async () => { const m = await import("./js/screens/sign.js"); const s = await import("./js/sdk.js"); return s.toJson(m.flow.result.signed); }));
  assert.ok(S.verifySigned(s1, newTree.pubSeed), "a signature under the new tree verifies against the new public seed");
});

test("min window size 960x640: no horizontal overflow on any screen", { skip }, async () => {
  await page.setViewportSize({ width: 960, height: 640 });
  for (const r of ["accounts", "sign", "agents", "guardians", "settings", "help"]) {
    await D.go(page, r);
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, main: document.getElementById("main").scrollWidth, cw: document.getElementById("main").clientWidth }));
    assert.ok(o.sw <= 960 && o.main <= o.cw + 1, `${r} overflows horizontally: ${JSON.stringify(o)}`);
  }
  await page.setViewportSize({ width: 1100, height: 720 });
});

test.after(async () => { await app?.close(); try { rmSync(DATA, { recursive: true, force: true }); } catch { /* released later */ } });
