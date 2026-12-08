// Dev helper: open the UI in Edge (same CSP header), walk the screens and save quick screenshots to app/.dev-shots.
// A persistent profile keeps the vault between runs, so the 25 s JavaScript tree build happens once.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serveUi } from "./serve-ui.mjs";
import * as D from "./drive-lib.mjs";
import * as S from "../../sdk/src/index.ts";

const dir = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = dir("../.dev-shots/");
mkdirSync(out, { recursive: true });
const { server, url } = await serveUi(5455);
const ctx = await chromium.launchPersistentContext(dir("../.dev-profile"), { channel: "msedge", headless: true, viewport: { width: 1100, height: 720 }, deviceScaleFactor: 1 });
const page = ctx.pages()[0] ?? (await ctx.newPage());
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
page.on("console", (m) => { if (m.type() === "error") console.log("CONSOLE", m.text()); });
const shot = async (n) => { await page.waitForTimeout(350); await page.screenshot({ path: `${out}${n}.png` }); };
try {
  await page.goto(url + "?demo");
  await D.waitReady(page);
  if (await page.$("#welcome-create")) {
    await shot("00-welcome");
    await D.createDemoAccount(page, { onStep: (s) => shot(`01-create-${s}`) });
  } else if (await page.$('input[type="password"]')) {
    await page.fill('input[type="password"]', D.DEMO_PASSWORD);
    await page.keyboard.press("Enter");
    await page.waitForSelector("#acct-name");
  }
  await D.setFactory(page);
  await D.go(page, "accounts");
  await shot("03-accounts");
  await D.go(page, "sign");
  await shot("03b-intake-scan");
  await page.click('.seg-btn[data-id="paste"]');
  const allFrames = S.toFrames(S.packRequest(D.makeRequest({ nonce: 17, nextLeaf: 711, action: D.ethSend(D.BOB, 5n * 10n ** 17n) })), 90); const partial = allFrames.slice(0, allFrames.length - 2).join(String.fromCharCode(10));
  await page.fill("#paste-box", partial);
  await page.click("#paste-go");
  await shot("03c-intake-partial");
  await page.click('.seg-btn[data-id="file"]');
  await shot("03d-intake-file");
  await page.click(`.seg-btn[data-id="paste"]`); await page.click("text=Clear");
  const req = D.makeRequest({ nonce: 17, nextLeaf: 711 });
  await D.pasteRequest(page, req);
  await shot("04-compose");
  await page.fill(".compose-form input >> nth=0", D.BOB);
  await page.fill(".compose-form input >> nth=1", "0.5");
  await page.click("#compose-review");
  await page.waitForSelector("#hold-sign");
  await shot("05-review");
  await D.holdToSign(page);
  await page.waitForSelector("#save-signed", { timeout: 15000 });
  await shot("06-qr");
  for (const r of ["agents", "guardians", "settings", "help"]) { await D.go(page, r); await shot(`07-${r}`); }
  await D.go(page, "settings");
  await page.click("#proof-run");
  await page.waitForTimeout(2500);
  await shot("09-proof");
} catch (e) { console.log("ERR", e.message); await shot("err"); }
await ctx.close();
server.close();
