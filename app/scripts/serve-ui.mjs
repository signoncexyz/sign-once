// Static server for app/ui with the SAME Content-Security-Policy header the Tauri build sends (read from
// tauri.conf.json). Used by the browser tests and for looking at the UI in a plain browser. Binds to 127.0.0.1 only.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const ui = join(app, "ui");
export const CSP = JSON.parse(readFileSync(join(app, "src-tauri/tauri.conf.json"), "utf8")).app.security.csp;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".json": "application/json" };

export function serveUi(port = 0) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      let rel = decodeURIComponent(url.pathname);
      if (rel === "/") rel = "/index.html";
      const file = normalize(join(ui, rel));
      if (file !== ui && !file.startsWith(ui + sep)) { res.writeHead(403).end("no"); return; }
      const body = await readFile(file);
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-security-policy": CSP, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, port: server.address().port, url: `http://127.0.0.1:${server.address().port}/` })));
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("serve-ui.mjs")) {
  const { url } = await serveUi(Number(process.env.PORT || 5455));
  console.log(`serving app/ui at ${url} with the app CSP`);
}
