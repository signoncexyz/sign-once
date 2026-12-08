// Renders web/img/og.jpg (1200x630) from the ring still and the site's own fonts. Needs `npm start`.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const browser = await chromium.launch({ executablePath: process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 }, bypassCSP: true });
const page = await ctx.newPage();
await page.goto("http://127.0.0.1:5440/", { waitUntil: "load" });
await page.evaluate(async () => {
  document.querySelectorAll("script").forEach((s) => s.remove());
  document.documentElement.className = "";
  document.body.className = "";
  document.body.innerHTML = `
    <div style="position:relative;width:1200px;height:630px;overflow:hidden;background:radial-gradient(60% 80% at 74% 50%,#2a1710 0%,#0F0A08 70%)">
      <img src="/img/ring-still.webp" alt="" style="position:absolute;right:-30px;top:5px;height:620px;width:auto;max-width:none;-webkit-mask-image:radial-gradient(closest-side,#000 74%,transparent 100%)">
      <div style="position:absolute;left:72px;top:64px;display:flex;gap:12px;align-items:center;font:600 24px Geist,sans-serif;color:#F4EDE6"><img src="/img/mark.svg" alt="" style="width:34px;height:34px">Sign Once</div>
      <div style="position:absolute;left:68px;top:196px;font:400 104px/.98 'Instrument Serif',serif;letter-spacing:-.01em;color:#F4EDE6">Every key<br>signs <i style="color:#FF5A1F">once.</i></div>
      <div style="position:absolute;left:72px;bottom:64px;font:400 24px/1.4 Geist,sans-serif;color:#B9ABA0">A post-quantum smart account<br>on Robinhood Chain</div>
    </div>`;
  await Promise.all([...document.images].map((i) => i.decode()));
  await document.fonts.ready;
});
await page.waitForTimeout(600);
await page.screenshot({ path: path.join(ROOT, "web/img/og.jpg"), type: "jpeg", quality: 88 });
await browser.close();
console.log("web/img/og.jpg written");
