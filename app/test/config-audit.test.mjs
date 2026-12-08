// "No network" audit of the configuration and the sources: CSP string, capabilities, crates, no remote URLs,
// and no code that could open a connection except the offline-proof panel that is meant to try (and fail).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";

const app = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(app, p), "utf8");
const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
const csp = conf.app.security.csp;
const directives = Object.fromEntries(csp.split(";").map((d) => d.trim()).filter(Boolean).map((d) => { const [k, ...v] = d.split(/\s+/); return [k, v]; }));

const EXPECTED_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; connect-src ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

function walk(dir, skip = []) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (skip.includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, skip));
    else out.push(p);
  }
  return out;
}
const TEXT = new Set([".js", ".mjs", ".css", ".html", ".json", ".rs", ".toml", ".md"]);
const sourceFiles = (dir) => walk(join(app, dir), ["target", "gen", "icons", "node_modules"]).filter((f) => TEXT.has(extname(f)));

test("tauri.conf.json carries exactly the required CSP", () => {
  assert.equal(csp, EXPECTED_CSP);
});

test("connect-src is exactly the two IPC values and nothing else", () => {
  assert.deepEqual(directives["connect-src"], ["ipc:", "http://ipc.localhost"]);
  assert.deepEqual(directives["default-src"], ["'self'"]);
  assert.deepEqual(directives["script-src"], ["'self'"], "no unsafe-inline or unsafe-eval scripts");
  for (const d of ["object-src", "base-uri", "form-action", "frame-ancestors"]) assert.deepEqual(directives[d], ["'none'"], d);
  assert.ok(!/\*/.test(csp), "no wildcard anywhere");
  assert.ok(!/(?:^|[\s;])(?:https?|wss?):\/\/(?!ipc\.localhost)/i.test(csp), "no remote origin in the CSP");
});

test("the window config has no remote loading, no global Tauri object, no dangerous switches", () => {
  assert.equal(conf.app.withGlobalTauri, false);
  assert.equal(conf.build.frontendDist, "../ui", "the UI is the local folder");
  assert.equal(conf.build.devUrl, undefined);
  assert.equal(conf.plugins, undefined, "no plugin configuration at all");
  const text = JSON.stringify(conf);
  assert.ok(!/dangerous/i.test(text), "no dangerous* switches");
  assert.ok(!/updater|\"endpoints\"|createUpdaterArtifacts/i.test(text), "no updater");
  assert.equal(conf.identifier, "xyz.signonce.app");
  assert.equal(conf.productName, "Sign Once");
  assert.equal(conf.version, "0.1.0");
  assert.deepEqual(conf.app.windows.map((w) => [w.width, w.height, w.minWidth, w.minHeight]), [[1100, 720, 960, 640]]);
});

test("capabilities: core:default plus the app's own commands, no network-capable plugin", () => {
  const dir = join(app, "src-tauri/capabilities");
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 1);
  const own = ["app-flags", "build-tree", "tree-progress", "vault-load", "vault-save", "vault-wipe", "save-file"].map((c) => `allow-${c}`);
  for (const f of files) {
    const cap = JSON.parse(readFileSync(join(dir, f), "utf8"));
    assert.equal(cap.remote, undefined, `${f}: no remote URLs may call commands`);
    assert.deepEqual(cap.windows, ["main"]);
    assert.ok(cap.permissions.includes("core:default"));
    for (const p of cap.permissions) assert.ok(p === "core:default" || own.includes(p), `${f}: unexpected permission ${p}`);
    assert.ok(!cap.permissions.some((p) => /http|shell|opener|updater|process|fs:|dialog|websocket|os:|global-shortcut|clipboard/i.test(p)));
  }
  const build = read("src-tauri/build.rs");
  for (const c of ["app_flags", "build_tree", "tree_progress", "vault_load", "vault_save", "vault_wipe", "save_file"]) assert.ok(build.includes(`"${c}"`), `build.rs declares ${c}`);
});

test("Cargo.toml lists only the allowed crates", () => {
  const toml = (read("src-tauri/Cargo.toml") + read("src-tauri/core/Cargo.toml")).replace(/#.*$/gm, "");
  const deps = [...toml.matchAll(/^([a-z0-9_-]+)\s*=\s*[{"]/gm)].map((m) => m[1]).filter((k) => !["name", "version", "description", "authors", "license", "edition", "rust-version", "resolver", "members", "crate-type", "opt-level", "lto", "codegen-units", "panic", "strip"].includes(k));
  const allowed = new Set(["tauri", "tauri-build", "serde", "serde_json", "sha3", "rfd", "sign-once-core"]);
  for (const d of deps) assert.ok(allowed.has(d), `unexpected crate ${d}`);
  assert.ok(!/(tauri-plugin|reqwest|hyper|ureq|tungstenite|isahc|curl|surf|attohttpc|websocket|tokio)/.test(toml));
});

test("the compiled dependency tree has no HTTP client, websocket, TLS or socket crate on Windows, macOS or Linux", () => {
  // Cargo.lock lists reqwest because Tauri uses it on Android and iOS only; `cargo tree` per desktop target shows what is really built.
  const cargo = join(homedir(), ".cargo", "bin", process.platform === "win32" ? "cargo.exe" : "cargo");
  const BANNED = /^(reqwest|hyper|hyper-util|hyper-tls|hyper-rustls|ureq|tungstenite|tokio-tungstenite|isahc|curl|curl-sys|surf|attohttpc|native-tls|openssl|openssl-sys|rustls|h2|tiny_http|mio|socket2|zbus|ashpd|websocket.*|tauri-plugin-.*)$/;
  for (const target of ["x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu", "aarch64-apple-darwin"]) {
    const r = spawnSync(cargo, ["tree", "--locked", "-e", "normal", "--target", target, "--prefix", "none", "--format", "{p}"], { cwd: join(app, "src-tauri"), encoding: "utf8", maxBuffer: 1 << 26 });
    assert.equal(r.status, 0, `cargo tree failed for ${target}: ${r.stderr}`);
    const names = new Set(r.stdout.split(/\r?\n/).map((l) => l.trim().split(" ")[0]).filter(Boolean));
    assert.ok(names.size > 100, "the tree was read");
    assert.deepEqual([...names].filter((n) => BANNED.test(n)), [], `${target}: networking crate in the build`);
    assert.ok(!names.has("tokio") || !names.has("mio"), "tokio is used without its net feature");
  }
});

test("no remote URL anywhere in app/ui or app/src-tauri", () => {
  const ALLOWED = [/^http:\/\/www\.w3\.org\/2000\/svg$/, /^https:\/\/schema\.tauri\.app\/config\/2$/, /^http:\/\/ipc\.localhost$/];
  const bad = [];
  for (const dir of ["ui", "src-tauri"]) {
    for (const f of sourceFiles(dir)) {
      if (f.endsWith("Cargo.lock")) continue;
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/(?:https?|wss?|ftp):\/\/[^\s"'`)\\<>]+/g)) {
        const url = m[0].replace(/[.,;]+$/, "");
        if (ALLOWED.some((r) => r.test(url))) continue;
        if (f.endsWith("jsQR.js") && /wikipedia\.org\/wiki\/Bresenham/.test(url)) continue; // a comment in the vendored library
        // offline-proof.js names example.com on purpose: it is the target of the failing attempts
        if (f.endsWith("offline-proof.js") && /example\.com/.test(url)) continue;
        if (f.endsWith("offline-proof.js") && url.includes("${HOST}")) continue;
        bad.push(`${relative(app, f)}: ${url}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("only offline-proof.js can open a connection; nothing uses inline style attributes or remote imports", () => {
  const files = sourceFiles("ui").filter((f) => f.includes(join("ui", "js")) && !f.includes("vendor"));
  const NET = /\b(fetch\s*\(|XMLHttpRequest|new\s+WebSocket|sendBeacon|EventSource|importScripts|navigator\.connection)/;
  const offenders = files.filter((f) => !f.endsWith("offline-proof.js") && NET.test(readFileSync(f, "utf8"))).map((f) => relative(app, f));
  assert.deepEqual(offenders, []);
  assert.ok(NET.test(read("ui/js/offline-proof.js")), "the proof panel really tries");
  for (const f of files) {
    const t = readFileSync(f, "utf8");
    assert.ok(!/setAttribute\(\s*["']style["']/.test(t), `${relative(app, f)}: inline style attribute`);
    assert.ok(!/import\(\s*["'`]https?:/.test(t), `${relative(app, f)}: remote import`);
    assert.ok(!/\beval\s*\(|new Function\(/.test(t), `${relative(app, f)}: eval`);
  }
  const html = read("ui/index.html");
  assert.ok(!/ style=|<style|<script(?![^>]*\bsrc=)/i.test(html), "index.html: no inline style or inline script");
  assert.ok(!/<link[^>]+href="https?:/.test(html) && !/<script[^>]+src="https?:/.test(html));
});

test("fonts are bundled locally", () => {
  const css = read("ui/css/tokens.css");
  const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 4);
  for (const u of urls) { assert.ok(u.startsWith("../fonts/")); statSync(join(app, "ui/css", u)); }
});

test("every UI source file stays under 800 lines", () => {
  for (const f of sourceFiles("ui").filter((x) => !x.includes("vendor"))) {
    assert.ok(readFileSync(f, "utf8").split("\n").length < 800, relative(app, f));
  }
});
