// End-to-end test of the REAL Windows installer (web/dl/*.msi), per-user, no administrator:
//   install -> start the installed app through tauri-driver + msedgedriver (WebDriver) -> create a seed, pass the three-word
//   check -> pick the fork network -> read the account -> `once create` + fund on the local fork -> `once nonce` request
//   pasted into the app -> sign an ETH send and an ERC-20 (TSLA) transfer -> save the signature file through the real
//   Windows Save dialog -> `once relay` on the fork -> balances changed and the key is marked used -> an older nonce is
//   refused -> "Prove it's offline" -> uninstall cleanly.
// Needs the fork (`npm run fork`), tauri-driver on PATH (~/.cargo/bin) and tools/edgedriver/msedgedriver.exe.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Driver } from "./wd.mjs";
import { main } from "../../cli/src/main.mjs";
import * as F from "../../scripts/lib/fork.mjs";
import * as S from "../../sdk/src/index.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MSI = path.join(ROOT, "web/dl/Sign-Once_0.1.0_x64_en-US.msi");
const SHOTS = path.join(ROOT, "web/img/app");
const PASSWORD = "e2e-installer-test-password";
const RECIPIENT = F.RECIPIENT;

const forkUp = await F.rpc("eth_chainId").then((c) => c === "0x1237", () => false);
const ready = forkUp && fs.existsSync(MSI) && fs.existsSync(path.join(ROOT, "tools/edgedriver/msedgedriver.exe"));
const skip = ready ? false : "needs the fork (npm run fork), the built msi in web/dl and tools/edgedriver";

const work = fs.mkdtempSync(path.join(os.tmpdir(), "signonce-e2e-"));
const installDir = path.join(work, "Sign Once");
const dataDir = path.join(work, "vault");
const outDir = path.join(work, "signed");
fs.mkdirSync(outDir);
const exe = path.join(installDir, "sign-once.exe");
const journalBefore = fs.existsSync(F.JOURNAL) ? fs.readFileSync(F.JOURNAL) : null;
const forkConfig = JSON.parse(fs.readFileSync(path.join(ROOT, "config/fork.json"), "utf8"));
const ctx = { d: new Driver(), driver: null, account: null, root: null, pubSeed: null };

const cli = async (...argv) => {
  const lines = [];
  const code = process.exitCode;
  await main(argv, (l) => lines.push(l));
  const failed = process.exitCode;
  process.exitCode = code;
  return { text: lines.join("\n"), failed };
};
// msiexec wants PROPERTY="value with spaces", which Node's argument quoting cannot produce: pass the line as it is.
const msiexec = (line) => spawnSync("msiexec", [line], { encoding: "utf8", windowsVerbatimArguments: true, timeout: 180000 });
const say = (m) => console.log(`# ${m}`);
const shot = (name) => ctx.d.screenshot(path.join(SHOTS, `e2e-${name}.png`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const balance = async (a) => BigInt(await F.rpc("eth_getBalance", [a, "latest"]));
const erc20 = (a) => F.call(F.TSLA, F.ERC20_ABI, "balanceOf", [a]);

async function go(route) {
  await ctx.d.click(`.nav-item[href="#/${route}"]`);
  await sleep(300);
}

async function pasteRequest(file) {
  const d = ctx.d;
  await go("sign");
  if (!(await d.exists(".seg-btn"))) {
    for (const sel of ["#refusal-again", "#sign-done"]) if (await d.exists(sel)) { await d.click(sel); break; }
  }
  await d.click('.seg-btn[data-id="paste"]');
  await d.wait("#paste-box");
  const text = fs.readFileSync(file, "utf8");
  // a paste, not keystrokes: the box fires the same input event
  await d.run("const b = document.querySelector('#paste-box'); b.value = arguments[0]; b.dispatchEvent(new Event('input', { bubbles: true }));", text);
  await d.click("#paste-go");
}

/** Hold the sign button, then save through the real Save dialog. Returns the parsed signed file. */
async function signAndSave(savePath) {
  const d = ctx.d;
  await d.wait("#hold-sign");
  await d.run("document.querySelector('#hold-sign').focus()");
  await d.hold(" ", 1800);
  await d.wait("#save-signed", 20000);
  const dialog = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(ROOT, "test/e2e-app/save-dialog.ps1"), "-ProcessName", "sign-once", "-Path", savePath], { stdio: ["ignore", "pipe", "pipe"] });
  let dialogOut = "";
  dialog.stdout.on("data", (b) => (dialogOut += b));
  dialog.stderr.on("data", (b) => (dialogOut += b));
  const closed = new Promise((r) => dialog.on("close", r));
  await d.click("#save-signed");
  const code = await closed;
  assert.equal(code, 0, `the Save dialog could not be driven: ${dialogOut}`);
  say(dialogOut.trim());
  for (let i = 0; i < 40 && !fs.existsSync(savePath); i++) await sleep(250);
  assert.ok(fs.existsSync(savePath), "the app wrote the signature file where the dialog said");
  const shown = await d.text("#saved-path");
  assert.equal(path.resolve(shown).toLowerCase(), path.resolve(savePath).toLowerCase(), "the app shows the saved path");
  return S.fromJson(fs.readFileSync(savePath, "utf8"));
}

test("fork: re-fork at the newest mainnet block (the node only serves recent state) and replay the journal", { skip }, async () => {
  const r = await F.refresh(say);
  assert.ok(r.block > 0);
});

test("install the .msi silently, per user, into a temp folder (no administrator)", { skip }, async () => {
  const r = msiexec(`/i "${MSI}" /qn INSTALLDIR="${installDir}" /l*v "${path.join(work, "install.log")}"`);
  assert.equal(r.status, 0, "msiexec exit code (1603 would mean it needed administrator)");
  assert.ok(fs.existsSync(exe), "sign-once.exe is in the install folder");
  say(`installed: ${exe} (${fs.statSync(exe).size} bytes)`);
  assert.ok(!fs.existsSync(path.join(installDir, "sign_once_lib.dll")), "no stray dll");
});

test("start the installed app with tauri-driver + msedgedriver and see the welcome screen", { skip }, async () => {
  const bin = path.join(os.homedir(), ".cargo", "bin", "tauri-driver.exe");
  ctx.driver = spawn(bin, ["--native-driver", path.join(ROOT, "tools/edgedriver/msedgedriver.exe")], { env: { ...process.env, SIGNONCE_DATA_DIR: dataDir }, stdio: "ignore" });
  await sleep(1500);
  await ctx.d.start(exe.replaceAll("\\", "/"));
  await ctx.d.wait('#app[data-ready="1"]');
  const [w, h, secure, origin] = await ctx.d.size();
  assert.equal(origin, "http://tauri.localhost");
  assert.equal(secure, true);
  assert.deepEqual([w, h], [1100, 720]);
  assert.ok(await ctx.d.exists("#welcome-create"), "the welcome screen offers Create");
  assert.ok(!(await ctx.d.run("return Boolean(window.__TAURI__)")), "withGlobalTauri is off in the installed app");
  assert.equal(await ctx.d.run("return document.body.innerText.includes('Demo')"), false, "not a demo run");
});

test("create a seed: 24 words, three-word check, password, native key tree", { skip }, async () => {
  const d = ctx.d;
  await d.click("#welcome-create");
  await d.wait("#words-next");
  const words = await d.run("return [...document.querySelectorAll('.words-grid .t')].map((e) => e.textContent.trim())");
  assert.equal(words.length, 24);
  assert.equal(new Set(words).size > 12, true);
  ctx.words = words;
  await d.click("#words-next");
  await d.wait("#check-next");
  const wrong = await d.run("return [...document.querySelectorAll('.field-label')].map((e) => Number(/(\\d+)$/.exec(e.textContent)[1]))");
  assert.equal(wrong.length, 3);
  const inputs = await d.findAll(".check-grid input");
  // first a wrong word: the check must refuse it
  await d.typeInto(inputs[0], words[wrong[0] === 1 ? 1 : 0]);
  await d.typeInto(inputs[1], words[wrong[1] - 1]);
  await d.typeInto(inputs[2], words[wrong[2] - 1]);
  await d.click("#check-next");
  assert.match(await d.text(".field-error:not([hidden])"), /does not match|not the word/);
  for (let i = 0; i < 3; i++) await d.typeInto(inputs[i], words[wrong[i] - 1]);
  await d.click("#check-next");
  await d.wait("#password-next");
  const pw = await d.findAll('input[type="password"]');
  await d.typeInto(pw[0], PASSWORD);
  await d.typeInto(pw[1], PASSWORD);
  await d.click("#password-next");
  const t0 = Date.now();
  await d.wait("#build-done", 120000);
  say(`key tree built in ${Date.now() - t0} ms`);
  await d.click("#build-done");
  await d.wait("#acct-name");
  assert.ok(fs.existsSync(path.join(dataDir, "vault.once")), "the encrypted vault is on disk");
  const raw = fs.readFileSync(path.join(dataDir, "vault.once"));
  assert.equal(raw.subarray(0, 8).toString(), "ONCEVLT1");
  for (const w of words.slice(0, 6)) assert.ok(!raw.includes(Buffer.from(w)), "no recovery word in the vault file");
});

test("before a network is chosen: 'Robinhood Chain: not live yet', no address", { skip }, async () => {
  const d = ctx.d;
  await go("accounts");
  assert.match(await d.text("#acct-not-live"), /Robinhood Chain: not live yet/);
  assert.equal(await d.exists("#acct-address"), false);
  await shot("01-not-live");
  await go("settings");
  await d.wait("#net-status");
  assert.match(await d.text("#net-status"), /Robinhood Chain: not live yet/);
});

test("choose the local test fork; the account address appears and matches the SDK", { skip }, async () => {
  const d = ctx.d;
  await go("settings");
  await d.click('.seg-btn[data-id="fork"]');
  await d.wait("#net-status");
  assert.match(await d.text("#net-status"), /Local fork \(test only\) is live/);
  await go("accounts");
  ctx.account = await d.text("#acct-address");
  const facts = await d.run("return Object.fromEntries([...document.querySelectorAll('dl.kv')].flatMap((dl) => [...dl.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling.textContent])))");
  ctx.root = facts["Tree root"];
  ctx.pubSeed = facts["Public seed"];
  assert.match(ctx.root, /^0x[0-9a-f]{64}$/);
  const predicted = S.predictAccount(forkConfig.OnceFactory.address, forkConfig.implementation, ctx.root, ctx.pubSeed);
  assert.equal(ctx.account.toLowerCase(), predicted.toLowerCase());
  assert.equal(await d.text("#keys-left"), "1,024");
  say(`account ${ctx.account}`);
  await shot("02-accounts-fork");
});

test("online side: once create on the fork, then fund the account with ETH and TSLA (fork faucet)", { skip }, async () => {
  await F.rpc("anvil_setBalance", [F.RELAYER, "0x" + (10n ** 20n).toString(16)]);
  const created = await cli("create", ctx.root, ctx.pubSeed, "--fork", "--from", F.RELAYER);
  assert.match(created.text, /created/);
  await F.rpc("anvil_setBalance", [ctx.account, "0x" + (3n * 10n ** 18n).toString(16)]);
  await F.faucetToken(F.TSLA, ctx.account, 10n * 10n ** 18n);
  const st = await cli("status", ctx.account, "--fork");
  assert.match(st.text, /keys\s+1024 of 1,024 left|keys\s+1,?024 of 1,024 left/);
  say(st.text.split("\n").slice(2, 6).join(" | "));
  assert.equal(await balance(ctx.account), 3n * 10n ** 18n);
});

test("sign an ETH send: once nonce request pasted in, decoded in words, held, saved via the Save dialog", { skip }, async () => {
  const d = ctx.d;
  const req = path.join(outDir, "request-1.txt");
  const nonce = await cli("nonce", ctx.account, "--fork", "--send", `${RECIPIENT}:0.5`, "--out", req);
  assert.match(nonce.text, /next key 0, nonce 0/);
  ctx.request1 = req;
  await pasteRequest(req);
  await d.wait("#hold-sign");
  assert.equal(await d.text("#decoded-title"), "Send 0.5 ETH");
  assert.match((await d.text(".decoded")).toLowerCase(), new RegExp(RECIPIENT.slice(2, 12)));
  await shot("03-sign-review");
  const signed = await signAndSave(path.join(outDir, "signed-eth.json"));
  ctx.signedEth = path.join(outDir, "signed-eth.json");
  assert.equal(signed.leaf, 0);
  assert.equal(signed.request.nonce, 0);
  assert.equal(signed.request.action.value, 5n * 10n ** 17n);
  assert.ok(S.verifySigned(signed, ctx.pubSeed), "the signature made in the installed app verifies against the account's tree");
  await shot("04-sign-saved");
});

test("relay the ETH send on the fork: balances change and key 0 is marked used", { skip }, async () => {
  const before = { acct: await balance(ctx.account), to: await balance(RECIPIENT) };
  const r = await cli("relay", ctx.signedEth, "--fork", "--from", F.RELAYER);
  assert.match(r.text, /relayed/);
  assert.equal(await balance(RECIPIENT), before.to + 5n * 10n ** 17n);
  assert.equal(await balance(ctx.account), before.acct - 5n * 10n ** 17n);
  assert.equal(await F.call(ctx.account, F.ABI.account, "isLeafUsed", [0n]), true, "key 0 is used on chain");
  assert.equal(await F.call(ctx.account, F.ABI.account, "isLeafUsed", [1n]), false);
  const st = await cli("status", ctx.account, "--fork");
  assert.match(st.text, /nonce\s+1/);
});

test("sign an ERC-20 stock token (TSLA) transfer and relay it", { skip }, async () => {
  const d = ctx.d;
  const req = path.join(outDir, "request-2.txt");
  const nonce = await cli("nonce", ctx.account, "--fork", "--token", `TSLA:${RECIPIENT}:2.5`, "--out", req);
  assert.match(nonce.text, /next key 1, nonce 1/);
  await pasteRequest(req);
  await d.wait("#hold-sign");
  assert.match(await d.text("#decoded-title"), /TSLA/);
  assert.match(await d.text("#decoded-title"), /2\.5/);
  await shot("05-sign-token-review");
  const file = path.join(outDir, "signed-tsla.json");
  const signed = await signAndSave(file);
  assert.equal(signed.leaf, 1, "the app took the next fresh key");
  assert.ok(S.verifySigned(signed, ctx.pubSeed));
  const before = { acct: await erc20(ctx.account), to: await erc20(RECIPIENT) };
  const r = await cli("relay", file, "--fork", "--from", F.RELAYER);
  assert.match(r.text, /relayed/);
  assert.equal(await erc20(RECIPIENT), before.to + 25n * 10n ** 17n);
  assert.equal(await erc20(ctx.account), before.acct - 25n * 10n ** 17n);
  assert.equal(await F.call(ctx.account, F.ABI.account, "isLeafUsed", [1n]), true, "key 1 is used on chain");
});

test("an older nonce is refused by the installed app and nothing is signed", { skip }, async () => {
  const d = ctx.d;
  await pasteRequest(ctx.request1); // nonce 0, but this computer has signed nonce 1
  await d.wait("#refusal-msg");
  assert.equal(await d.text("#refusal-msg"), "This request is older than what this computer already signed. Signing again could reuse a one-time key.");
  assert.equal(await d.exists("#hold-sign"), false, "no sign button on a refused request");
  await shot("06-refused-older-nonce");
  const burned = await d.runAsync("const done = arguments[arguments.length - 1]; import('./js/state.js').then((s) => done(s.accounts()[0].ledger.history.length));");
  assert.equal(burned, 2, "exactly two signatures were made in this run");
});

test("the app and the chain agree afterwards: 1,022 keys left (2 used, 1 reserved)", { skip }, async () => {
  await go("accounts");
  assert.equal(await ctx.d.text("#keys-left"), "1,022");
  assert.match(await ctx.d.text("#history"), /Send 0\.5 ETH/);
  await shot("07-accounts-after");
});

test("Prove it's offline in the installed app: 3 attempts, 3 blocked", { skip }, async () => {
  const d = ctx.d;
  await go("settings");
  await d.click("#proof-run");
  for (let i = 0; i < 80; i++) { if ((await d.findAll(".proof-row.blocked")).length >= 3) break; await sleep(250); }
  assert.equal((await d.findAll(".proof-row.blocked")).length, 3);
  const text = await d.text("#proof");
  assert.match(text, /BLOCKED by the CSP/);
  assert.ok(!/REACHED THE NETWORK/.test(text));
  const csp = await d.attr("#csp-string", "data-raw");
  assert.match(csp, /connect-src ipc: http:\/\/ipc\.localhost/);
  await d.run("document.querySelector('#proof').scrollIntoView()");
  await shot("08-prove-offline");
});

test("close the app and uninstall: the install folder and the registry key are gone", { skip }, async () => {
  await ctx.d.quit();
  ctx.driver?.kill();
  spawnSync("taskkill", ["/IM", "sign-once.exe", "/F"], { stdio: "ignore" });
  await sleep(1500);
  const r = msiexec(`/x "${MSI}" /qn /l*v "${path.join(work, "uninstall.log")}"`);
  assert.equal(r.status, 0, "uninstall exit code");
  for (let i = 0; i < 20 && fs.existsSync(exe); i++) await sleep(250);
  assert.equal(fs.existsSync(exe), false, "sign-once.exe removed");
  assert.equal(fs.existsSync(installDir), false, "the install folder is removed");
  const reg = spawnSync("reg", ["query", "HKCU\\Software\\signonce\\Sign Once"], { encoding: "utf8" });
  assert.notEqual(reg.status, 0, "the install registry key is removed");
  assert.ok(fs.existsSync(path.join(dataDir, "vault.once")), "the user's vault is NOT deleted by uninstalling (it holds their keys)");
});

test.after(async () => {
  await ctx.d.quit();
  ctx.driver?.kill();
  spawnSync("taskkill", ["/IM", "sign-once.exe", "/F"], { stdio: "ignore" });
  if (skip === false) {
    // the fork faucet and funding write replay entries; this run's account is throwaway, so put the journal back
    if (journalBefore) fs.writeFileSync(F.JOURNAL, journalBefore);
    msiexec(`/x "${MSI}" /qn`); // no-op when already removed
  }
  await sleep(500);
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* webview still releasing files */ }
  try { fs.rmSync(path.join(process.env.LOCALAPPDATA ?? "", "xyz.signonce.app"), { recursive: true, force: true }); } catch { /* none */ }
});
