// REAL screenshots: runs the built exe (demo flag, throwaway data), drives the real UI over CDP and saves 2x PNGs
// to web/img/app/. Re-runnable. Usage: node scripts/screenshots.mjs [--out <dir>]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { launchApp } from "./real-app.mjs";
import * as D from "./drive-lib.mjs";
import * as S from "../../sdk/src/index.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const outArg = process.argv.indexOf("--out");
const OUT = outArg > 0 ? process.argv[outArg + 1] : join(root, "web/img/app");
const QA = fileURLToPath(new URL("../.dev-shots/", import.meta.url));
mkdirSync(OUT, { recursive: true });
mkdirSync(QA, { recursive: true });

// Demo data: the lead's fork run (factory, implementation, agent, guardians, payees) when it exists.
const fork = existsSync(join(root, "data/fork-run.json")) ? JSON.parse(readFileSync(join(root, "data/fork-run.json"), "utf8")) : null;
const FACTORY = fork?.factory ?? D.DEMO_FACTORY;
const IMPL = fork?.implementation ?? D.DEMO_IMPL;
const AGENT = fork?.agent ?? D.AGENT;
const PAYEE = fork?.merchant ?? D.BOB;
const RECIPIENT = fork?.recipient ?? D.BOB;
const GUARDIANS = fork?.guardians ?? [D.BOB, D.AGENT, "0x00000000000000000000000000000000000c0c0c"];
console.log(fork ? `using data/fork-run.json (${fork.label}, ${fork.at})` : "no fork-run.json: invented fake addresses");

const publicSeed = fork ? Buffer.from(S.keccak(new TextEncoder().encode("once.fork.demo-seed.public"))).toString("hex") : "";
if (publicSeed) process.env.SIGNONCE_DEMO_SEED = publicSeed; // same public fork-only seed as the fork run
const DEMO_SEED = process.env.SIGNONCE_DEMO_SEED ? Uint8Array.from(process.env.SIGNONCE_DEMO_SEED.match(/../g), (x) => parseInt(x, 16)) : D.DEMO_SEED;
const WORDS = S.seedToWords(DEMO_SEED);

const app = await launchApp({ demo: true, port: 9333, extraEnv: publicSeed ? { SIGNONCE_DEMO_SEED: publicSeed } : {} });
const { page } = app;
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
const cdp = await page.context().newCDPSession(page);
let view = { w: 1100, h: 720, dsf: 2 };
// One CDP override fixes size and pixel ratio, so the PNG is exactly 2x (2200x1440) whatever display scaling this PC uses.
const size = async (w, h, dsf = 2) => { view = { w, h, dsf }; await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dsf, mobile: false }); await page.waitForTimeout(250); };
await size(1100, 720, 2);

const shot = async (name, { qa = false } = {}) => {
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.mouse.move(120, 520); // parked over the sidebar: no hover state, no scrollbar thumb on the content
  await page.waitForTimeout(500);
  // Page.captureScreenshot with clip.scale renders the page at exactly 2x (2200x1440 for the 1100x720 window),
  // whatever the display scaling of this PC is.
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: view.w, height: view.h, scale: 1 }, captureBeyondViewport: false });
  writeFileSync(join(qa ? QA : OUT, `${name}.png`), Buffer.from(data, "base64"));
  console.log("saved", name);
};
const settle = (ms = 400) => page.waitForTimeout(ms);

try {
  await D.waitReady(page);
  // ---- 01, 02: create flow, with the demo words
  await page.click("#welcome-create");
  await page.waitForSelector("#words-next");
  const shownWords = await page.$$eval(".words-grid .t", (e) => e.map((x) => x.textContent));
  if (shownWords.join(" ") !== WORDS.join(" ")) throw new Error("the demo seed words differ from the expected ones");
  await shot("01-create");
  await page.click("#words-next");
  await page.waitForSelector("#check-next");
  const nums = (await page.$$eval(".check-grid .field-label", (e) => e.map((x) => Number(/(\d+)$/.exec(x.textContent)[1]))));
  const ins = await page.$$(".check-grid input");
  for (let i = 0; i < 3; i++) await ins[i].fill(WORDS[nums[i] - 1]);
  await page.focus("body");
  await shot("02-words-check");
  await page.click("#check-next");
  await page.waitForSelector("#password-next");
  const pw = await page.$$('input[type="password"]');
  await pw[0].fill(D.DEMO_PASSWORD);
  await pw[1].fill(D.DEMO_PASSWORD);
  await page.click("#password-next");
  const t0 = Date.now();
  await page.waitForSelector("#build-done", { timeout: 60000 });
  console.log("native build + vault ms:", Date.now() - t0);
  await shot("qa-built", { qa: true });
  await page.click("#build-done");
  await page.waitForSelector("#acct-name");

  await D.setFactory(page, FACTORY, IMPL);
  await page.waitForTimeout(3600); // let the "Saved" toast leave
  const acct = await D.syncAccount(page);
  console.log("account", acct.address, "root", acct.root);
  if (fork?.accountTree?.root && fork.accountTree.root.toLowerCase() !== acct.root.toLowerCase()) console.log("NOTE: fork-run.json accountTree.root differs from this app's tree (the lead's file predates the chain-id key derivation?)");

  // ---- sign a few real actions so the screens hold real records (fork demo values only)
  const signFlow = async (request, { composeSend } = {}) => {
    await D.pasteRequest(page, request);
    if (composeSend) await composeSend();
    await page.waitForSelector("#hold-sign");
    return;
  };
  const finish = async () => { await D.holdToSign(page); await page.waitForSelector("#save-signed", { timeout: 20000 }); };

  // nonce 17: ETH send, composed in the app (request has no action)
  await signFlow(D.makeRequest({ nonce: 17, nextLeaf: 711 }), { composeSend: async () => {
    await page.waitForSelector("#compose-review");
    await page.fill(".compose-form input >> nth=0", RECIPIENT);
    await page.fill(".compose-form input >> nth=1", "0.25");
    await page.click("#compose-review");
  } });
  await finish();
  // nonce 18: USDG transfer (decoded token) -> screens 04..06 come from here
  const req18 = D.makeRequest({ nonce: 18, nextLeaf: 711, action: D.tokenSend("USDG", PAYEE, "120") });
  // 04: the intake with a partly received request
  await D.go(page, "sign");
  await page.click("#sign-done").catch(() => {});
  await page.click('.seg-btn[data-id="paste"]');
  const frames = S.toFrames(S.packRequest(req18), 100);
  await page.fill("#paste-box", frames.slice(0, Math.max(1, frames.length - 2)).join(String.fromCharCode(10)));
  await page.click("#paste-go");
  await page.focus("body");
  await shot("04-sign-request");
  await page.fill("#paste-box", frames.join(String.fromCharCode(10)));
  await page.click("#paste-go");
  await page.waitForSelector("#hold-sign");
  await shot("05-sign-decoded");
  await finish();
  // QR on frame 1, paused
  await page.click('button[aria-label="Pause"]');
  for (let i = 0; i < 40 && !/^1 \//.test(await page.innerText(".qr-counter")); i++) await page.click('button[aria-label="Next frame"]');
  await shot("06-sign-qr");

  // nonce 19: agent allowance, prepared on the Agents screen
  await D.go(page, "agents");
  await page.waitForSelector("#agents-prepare");
  const agentInputs = await page.$$(".panel .input.mono");
  await agentInputs[0].fill(AGENT);
  await page.selectOption(".panel select", D.TOKENS.USDG.address);
  await page.fill(".panel .unit-wrap input", "25");
  await agentInputs[agentInputs.length - 1].fill(PAYEE);
  await page.click("#agents-prepare");
  await D.pasteRequest(page, D.makeRequest({ nonce: 19, nextLeaf: 711 }));
  await page.waitForSelector("#hold-sign");
  await finish();
  // nonce 20: guardians
  await D.go(page, "guardians");
  await page.waitForSelector("#guardians-prepare");
  const gi = await page.$$(".panel .input.mono");
  for (let i = 0; i < 3; i++) await gi[i].fill(GUARDIANS[i]);
  await page.click("#guardians-prepare");
  await D.pasteRequest(page, D.makeRequest({ nonce: 20, nextLeaf: 711 }));
  await page.waitForSelector("#hold-sign");
  await finish();

  // ---- 07, 08
  await D.go(page, "agents");
  await page.waitForSelector("#allowances");
  // a second allowance being prepared (raising the cap), so the form is not an empty box
  const next = await page.$$(".panel .input.mono");
  await next[0].fill(AGENT);
  await page.selectOption(".panel select", D.TOKENS.USDG.address);
  await page.fill(".panel .unit-wrap input", "40");
  await next[next.length - 1].fill(PAYEE);
  await page.focus("body");
  await shot("07-agents");
  await D.go(page, "guardians");
  await settle();
  await shot("08-guardians");

  // ---- accounts (hero) and 03
  await D.go(page, "accounts");
  await page.waitForSelector("#history");
  await shot("03-accounts");
  await shot("hero-window");

  // ---- 09, 10
  await D.go(page, "settings");
  await page.click("#proof-run");
  for (let i = 0; i < 60 && (await page.locator(".proof-row.blocked").count()) < 3; i++) await page.waitForTimeout(250);
  if ((await page.locator(".proof-row.blocked").count()) !== 3) throw new Error("the offline proof did not show 3 blocked rows");
  await page.focus("body");
  await shot("09-prove-offline");
  await page.evaluate(() => { const m = document.getElementById("main"); const h = document.getElementById("net-h"); m.scrollTop = h.getBoundingClientRect().top - m.getBoundingClientRect().top + m.scrollTop - 24; });
  await shot("10-settings");

  // ---- 11
  await D.go(page, "help");
  await shot("11-help");

  // ---- extras for the site: a refusal and an unknown call
  await D.pasteRequest(page, D.makeRequest({ nonce: 16, nextLeaf: 711, action: D.ethSend(RECIPIENT, 1n) }));
  await page.waitForSelector("#refusal-msg");
  await shot("12-refused-stale");
  await D.pasteRequest(page, D.makeRequest({ nonce: 21, nextLeaf: 711, action: { kind: "execute", target: AGENT, value: 0n, data: "0xdeadbeef00", gasLimit: 200000n } }));
  await page.waitForSelector("#hold-sign");
  await shot("13-unknown-call");

  // ---- QA at the minimum size and with the lock screen
  await size(960, 640, 1);
  for (const r of ["accounts", "agents", "guardians", "settings", "help"]) { await D.go(page, r); await shot(`qa-min-${r}`, { qa: true }); }
  await D.go(page, "sign");
  await shot("qa-min-sign", { qa: true });
  await size(1100, 720, 2);
  await page.click('button[aria-label="Lock now"]');
  await page.waitForSelector('input[type="password"]');
  await shot("qa-locked", { qa: true });
} catch (e) {
  console.log("ERR", e.stack ?? e.message);
  await page.screenshot({ path: join(QA, "screenshots-error.png") }).catch(() => {});
  process.exitCode = 1;
}
await app.close();
