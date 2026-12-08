// Shared helpers that drive the Sign Once UI through a Playwright page. The same code runs against the UI in a
// browser (tests) and against the built app over CDP (screenshots), because the page is the same page.
import * as S from "../../sdk/src/index.ts";

const hexSeed = process.env.SIGNONCE_DEMO_SEED;
export const DEMO_SEED = hexSeed ? Uint8Array.from(hexSeed.match(/../g), (x) => parseInt(x, 16)) : Uint8Array.from({ length: 32 }, (_, i) => i + 1);
export const DEMO_WORDS = S.seedToWords(DEMO_SEED);
export const DEMO_PASSWORD = "demo-vault-password";

// Clearly fake contract addresses for the demo run (a fork-run.json overrides them when it exists).
export const DEMO_FACTORY = "0x00000000000000000000000000000000000f4c70";
export const DEMO_IMPL = "0x00000000000000000000000000000000000a0001";
export const BOB = "0x00000000000000000000000000000000000b0b00";
export const AGENT = "0x000000000000000000000000000000000a6e0f01";
export const TOKENS = Object.fromEntries(S.TOKENS.map((t) => [t.symbol, t]));

export async function waitReady(page) {
  await page.waitForSelector('#app[data-ready="1"]', { timeout: 20000 });
}

export async function createDemoAccount(page, { password = DEMO_PASSWORD, onStep = async () => {} } = {}) {
  await page.click("#welcome-create");
  await page.waitForSelector("#words-next");
  await onStep("words");
  await page.click("#words-next");
  await page.waitForSelector("#check-next");
  const labels = await page.$$eval(".field-label", (els) => els.map((e) => e.textContent));
  const nums = labels.map((t) => Number(/(\d+)$/.exec(t)[1]));
  const inputs = await page.$$(".check-grid input");
  for (let i = 0; i < inputs.length; i++) await inputs[i].fill(DEMO_WORDS[nums[i] - 1]);
  await onStep("check");
  await page.click("#check-next");
  await page.waitForSelector("#password-next");
  const pw = await page.$$('input[type="password"]');
  await pw[0].fill(password);
  await pw[1].fill(password);
  await onStep("password");
  await page.click("#password-next");
  await page.waitForSelector("#build-done", { timeout: 120000 });
  await onStep("built");
  await page.click("#build-done");
  await page.waitForSelector("#acct-name");
}

export async function setFactory(page, factory = DEMO_FACTORY, implementation = DEMO_IMPL) {
  await page.goto(await baseUrl(page) + "#/settings");
  await page.waitForSelector("#net-save");
  await page.click("#net-adv summary");
  const ins = await page.$$(".set-sec input");
  await ins[0].fill(factory);
  await ins[1].fill(implementation);
  await page.click("#net-save");
}

export const baseUrl = async (page) => page.url().split("#")[0];
/** Open a screen the way a user does: click its sidebar item (works when already on it, too). */
export const go = async (page, route) => {
  const link = await page.$(`.nav-item[href="#/${route}"]`);
  if (link) await link.click();
  else await page.evaluate((r) => { location.hash = `#/${r}`; }, route);
  await page.waitForTimeout(250);
};

/** The account address the app derives for the demo seed with the given factory/implementation. */
export function demoAccountAddress(factory = DEMO_FACTORY, impl = DEMO_IMPL) {
  const tree0 = { root: "0xee29445b8582fdaebee08b264be93887e7502e223c3c14824b5aa714a8676807", pubSeed: "0x88d690f69d6f4a9e0d1da9d3edbc43b4e28bfb0fa6bc6862c8c3f8adfeb318a3" };
  return S.predictAccount(factory, impl, tree0.root, tree0.pubSeed);
}
export const DEMO_ROOT = "0xee29445b8582fdaebee08b264be93887e7502e223c3c14824b5aa714a8676807";

const current = { account: demoAccountAddress(), root: DEMO_ROOT };
/** Read the account the app really built (root, address) so requests match it, whatever the demo seed is. */
export async function syncAccount(page) {
  const info = await page.evaluate(async () => { const s = await import("./js/state.js"); const a = s.accounts()[0]; return { root: a.trees["0"].root, address: s.addressOf(a) }; });
  current.root = info.root;
  if (info.address) current.account = info.address;
  return { ...current };
}
export function makeRequest(over = {}) {
  return { v: 1, chainId: 4663, account: current.account, root: current.root, nonce: 0, nextLeaf: 0, deadline: Math.floor(Date.now() / 1000) + 1800, action: null, ...over };
}
export const framesText = (request) => S.toFrames(S.packRequest(request)).join("\n");
export const ethSend = (to, wei) => ({ kind: "execute", target: to, value: wei, data: "0x", gasLimit: 200000n });
export const tokenSend = (sym, to, amount) => ({ kind: "execute", target: TOKENS[sym].address, value: 0n, data: S.erc20TransferData(to, S.parseUnits(amount, TOKENS[sym].decimals)), gasLimit: 200000n });

/** Paste a request into the Sign screen and read it. */
export async function pasteRequest(page, request) {
  await go(page, "sign");
  // a request left in review or a refusal on screen: start over, as a user would
  if (!(await page.$(".seg-btn"))) {
    const again = (await page.$("#refusal-again")) ?? (await page.$("text=Start over")) ?? (await page.$("#sign-done"));
    if (again) await again.click();
  }
  await page.waitForSelector(".seg-btn");
  await page.click('.seg-btn[data-id="paste"]');
  await page.waitForSelector("#paste-box");
  await page.fill("#paste-box", framesText(request));
  await page.click("#paste-go");
}

/** Hold the sign button until it fires (keyboard hold, like a real user can). */
export async function holdToSign(page) {
  await page.focus("#hold-sign");
  await page.keyboard.down("Space");
  await page.waitForTimeout(1500);
  await page.keyboard.up("Space");
}
