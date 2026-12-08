// Regenerates web/dl/SHA256SUMS and web/dl/manifest.json from the files that are really in web/dl.
// The website reads manifest.json for names, sizes and hashes; nothing about a download is typed by hand.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = join(root, "web", "dl");
const version = JSON.parse(readFileSync(join(root, "app/src-tauri/tauri.conf.json"), "utf8")).version;

// file name pattern -> what the file is. Anything not matching is left out (and never served).
const KINDS = [
  [/_x64_en-US\.msi$/, { os: "windows", arch: "x64", kind: "installer (MSI)" }],
  [/_x64-setup\.exe$/, { os: "windows", arch: "x64", kind: "installer (NSIS setup)" }],
  [/_x64-portable\.exe$/, { os: "windows", arch: "x64", kind: "portable exe (needs the WebView2 runtime, already on Windows 11)" }],
  [/_amd64\.AppImage$/, { os: "linux", arch: "x64", kind: "AppImage (any distribution)" }],
  [/_amd64\.deb$/, { os: "linux", arch: "x64", kind: "Debian/Ubuntu package (.deb)" }],
  [/_universal\.dmg$/, { os: "macos", arch: "universal", kind: "disk image (.dmg)" }],
];

const rows = readdirSync(dir).sort().flatMap((file) => {
  const hit = KINDS.find(([re]) => re.test(file));
  if (!hit) return [];
  const bytes = readFileSync(join(dir, file));
  return [{ file, ...hit[1], bytes: statSync(join(dir, file)).size, sha256: createHash("sha256").update(bytes).digest("hex"), version }];
});
writeFileSync(join(dir, "SHA256SUMS"), rows.map((r) => `${r.sha256}  ${r.file}`).join("\n") + "\n");
writeFileSync(join(dir, "manifest.json"), JSON.stringify(rows, null, 2) + "\n");
console.log(`build-dl: ${rows.length} files in web/dl\n` + rows.map((r) => `${r.sha256}  ${r.file}  ${r.bytes}`).join("\n"));
