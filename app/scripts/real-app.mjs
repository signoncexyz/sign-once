// Launches the BUILT Sign Once exe with a remote debugging port, throwaway data folders and (optionally) the demo flag,
// and connects Playwright to its web view over CDP. Used by the real-app test and the screenshot run.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

export const EXE = fileURLToPath(new URL("../src-tauri/target/release/sign-once.exe", import.meta.url));
export const haveExe = () => existsSync(EXE);

async function waitForCdp(port, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("the app web view did not open its debugging port");
}

export async function launchApp({ demo = true, port = 9333, exe = EXE, dataDir, extraEnv = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), "signonce-run-"));
  const data = dataDir ?? join(root, "data");
  const env = {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    WEBVIEW2_USER_DATA_FOLDER: join(root, "webview"),
    SIGNONCE_DATA_DIR: data,
    ...(demo ? { SIGNONCE_DEMO: "1" } : {}),
    ...extraEnv,
  };
  const child = spawn(exe, [], { env, stdio: "ignore", windowsHide: false });
  child.on("error", (e) => { throw e; });
  await waitForCdp(port);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  let page;
  for (let i = 0; i < 50 && !page; i++) {
    page = browser.contexts().flatMap((c) => c.pages()).find((p) => /localhost/.test(p.url()));
    if (!page) await new Promise((r) => setTimeout(r, 200));
  }
  if (!page) throw new Error("no page in the app web view");
  const close = async () => {
    try { await browser.close(); } catch { /* already gone */ }
    if (child.pid) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 800));
    try { rmSync(root, { recursive: true, force: true }); } catch { /* webview still releasing files */ }
  };
  return { page, browser, child, close, data, root };
}

const EDGE_PATHS = [process.env.SIGNONCE_BROWSER, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe"];

/**
 * Edge (Chromium) started by us with a debugging port and connected over CDP. Closing = killing the process tree,
 * which avoids a teardown rejection inside Playwright 1.49 when pages with downloads or workers are closed.
 * Returns { browser, newContext(opts), close() }.
 */
export async function launchEdge({ port = 9350 } = {}) {
  const exe = EDGE_PATHS.filter(Boolean).find((p) => existsSync(p));
  if (!exe) throw new Error("No Chrome or Edge found on this PC (set SIGNONCE_BROWSER to a chromium exe)");
  const root = mkdtempSync(join(tmpdir(), "signonce-edge-"));
  const child = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${join(root, "profile")}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-component-extensions-with-background-pages", "--disable-background-networking", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  await waitForCdp(port);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const close = async () => {
    if (child.pid) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 800));
    try { rmSync(root, { recursive: true, force: true }); } catch { /* released later */ }
  };
  return { browser, close };
}
