// After `tauri build`: copy the installers (and the plain exe) to app/dist and web/dl, write SHA256SUMS
// (format "sha256  filename", LF endings) next to them and a manifest.json (file, os, arch, bytes, sha256, version).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("..", import.meta.url));
const root = join(app, "..");
const rel = join(app, "src-tauri/target/release");
const version = JSON.parse(readFileSync(join(app, "src-tauri/tauri.conf.json"), "utf8")).version;

const pick = (dir, ext) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => join(dir, f)) : []);
const sources = [
  ...pick(join(rel, "bundle/msi"), ".msi").map((p) => ({ p, name: `Sign-Once_${version}_x64_en-US.msi`, kind: "installer (MSI)" })),
  ...pick(join(rel, "bundle/nsis"), ".exe").map((p) => ({ p, name: `Sign-Once_${version}_x64-setup.exe`, kind: "installer (NSIS setup)" })),
  { p: join(rel, "sign-once.exe"), name: `Sign-Once_${version}_x64-portable.exe`, kind: "portable exe (needs the WebView2 runtime, already on Windows 11)" },
].filter((s) => existsSync(s.p));
if (!sources.length) throw new Error("nothing built: run `npx tauri build` in app/ first");

const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
for (const dir of [join(app, "dist"), join(root, "web/dl")]) {
  mkdirSync(dir, { recursive: true });
  const manifest = [];
  const lines = [];
  for (const s of sources) {
    copyFileSync(s.p, join(dir, s.name));
    const digest = sha(join(dir, s.name));
    lines.push(`${digest}  ${s.name}`);
    manifest.push({ file: s.name, os: "windows", arch: "x64", kind: s.kind, bytes: statSync(join(dir, s.name)).size, sha256: digest, version });
  }
  writeFileSync(join(dir, "SHA256SUMS"), lines.join("\n") + "\n", { encoding: "utf8" });
  if (dir === join(app, "dist")) writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`${dir}\n${lines.join("\n")}`);
}

const { spawnSync } = await import("node:child_process");
spawnSync(process.execPath, [join(root, "scripts/build-dl.mjs")], { stdio: "inherit" });
