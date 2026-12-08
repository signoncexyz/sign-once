// Bundles the CLI (SDK + viem + QR code included) into cli/dist/once.mjs: one file, no install-time dependencies.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
await build({ absWorkingDir: root,
  entryPoints: ["cli/bin/once.mjs"], bundle: true, platform: "node", format: "esm", target: "node20", outfile: "cli/dist/once.mjs", minify: true, legalComments: "none",
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module';const require = __cr(import.meta.url);" },
});
const src = fs.readFileSync("cli/dist/once.mjs", "utf8");
fs.writeFileSync("cli/dist/once.mjs", src.replace(/^#!.*\n(#!.*\n)?/, "#!/usr/bin/env node\n"));
console.log(`cli/dist/once.mjs ${(fs.statSync("cli/dist/once.mjs").size / 1024).toFixed(0)} KB`);
