// Pre-renders the ring (same geometry and materials as the live hero) to a transparent still for phones and reduced motion.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "web");
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const page = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#0F0A08}#s{width:1440px;height:1440px;position:relative}</style><div id="s"></div>
<script type="module">import {createRing} from "/vendor/ring.js";
createRing(document.getElementById("s"), { still: { cycle: 0, phase: 0 }, tilt: false, place: (w, h) => ({ cx: w / 2, cy: h / 2, d: w / 1.5 }) });
window.__done = true;</script>`;
const server = http.createServer((q, r) => {
  const u = q.url.split("?")[0];
  if (u === "/") return r.writeHead(200, { "content-type": "text/html" }).end(page);
  const f = path.join(WEB, u);
  if (!f.startsWith(WEB) || !fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { "content-type": "text/javascript" }).end(fs.readFileSync(f));
}).listen(5449);
const browser = await chromium.launch({ executablePath: CHROME, args: ["--enable-gpu", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
const p = await browser.newPage({ viewport: { width: 1440, height: 1440 }, deviceScaleFactor: 1 });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await p.goto("http://127.0.0.1:5449/");
await p.waitForFunction("window.__done === true", null, { timeout: 60000 });
await p.waitForTimeout(500);
const png = path.join(ROOT, "shots", "ring-still.png");
await p.screenshot({ path: png });
await browser.close();
server.close();
if (errors.length) console.log("errors", errors);
// feather to the page colour at the edges, then webp
execFileSync("python", ["-I", path.join(ROOT, "scripts", "still-post.py"), png, path.join(WEB, "img")], { stdio: "inherit" });
