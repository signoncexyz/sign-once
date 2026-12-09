// Builds web/*.html from web/src/pages (shared head, header, footer, inlined CSS) and bundles web/js into web/vendor.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { FLAGS } from "../web/js/data.js";
import { render } from "./md.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "web");
const brand = JSON.parse(fs.readFileSync(path.join(ROOT, "brand.json"), "utf8"));
const read = (p) => fs.readFileSync(path.join(WEB, p), "utf8");
const minCss = (css) => esbuild.transformSync(css, { loader: "css", minify: true }).code.trim();

// Launch switches (web/js/data.js): with a CA and a buy link the header chip shows the address and Buy becomes a link.
let header = read("src/partials/header.html");
if (FLAGS.ca) header = header.replace(/<span class="mono" data-ca>.*<\/span><\/span>/, `<span class="mono" data-ca title="${FLAGS.ca}">CA ${FLAGS.ca.slice(0, 6)}…${FLAGS.ca.slice(-4)}</span>`).replaceAll("{{CA_LABEL}}. Buy opens then.", `CA ${FLAGS.ca}`);
if (FLAGS.ca && FLAGS.buyUrl) header = header.replace('<button class="btn small cut" type="button" data-buy disabled>Buy</button>', `<a class="btn small cut" data-buy href="${FLAGS.buyUrl}" rel="noopener" target="_blank">Buy</a>`);
const footer = read("src/partials/footer.html");
const vars = {
  CA_LABEL: brand.ca_label, X: `https://x.com/${brand.x_handle}`, GITHUB: brand.github_url || `https://github.com/${brand.github_org}`,
  EXPLORER: brand.chain.explorer, DOMAIN: brand.domain,
};
// the download button and the check-it steps are baked from web/dl/manifest.json, so they are right even before any script runs
try {
  const dl = JSON.parse(fs.readFileSync(path.join(WEB, "dl/manifest.json"), "utf8"));
  const list = Array.isArray(dl) ? dl : dl.files || [];
  const mb = (b) => (b / 1048576).toFixed(1) + " MB";
  const setup = list.find((f) => /setup\.exe$/i.test(f.file)) || list.find((f) => /\.msi$/i.test(f.file));
  const appimage = list.find((f) => /\.AppImage$/i.test(f.file));
  Object.assign(vars, {
    WIN_SETUP_FILE: setup?.file || "", WIN_SETUP_SIZE: setup ? mb(setup.bytes) : "", WIN_SETUP_SHA: setup?.sha256 || "", WIN_SETUP_SHA_UP: (setup?.sha256 || "").toUpperCase(),
    WIN_SETUP_BARE: (setup?.file || "").replace(/\.[a-z]+$/i, ""),
    LINUX_FILE: appimage?.file || "", LINUX_SIZE: appimage ? mb(appimage.bytes) : "", VERSION: setup?.version || "",
  });
} catch (e) { console.warn("no web/dl/manifest.json:", e.message); }
// the contracts on mainnet: baked from data/mainnet.json so the addresses are right before any script runs
try {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, "data/mainnet.json"), "utf8"));
  const ok = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || "");
  if (!ok(m.factory) || !ok(m.implementation)) throw new Error("data/mainnet.json has no valid addresses");
  const ex = /^https:[/][/][a-z0-9.-]+$/i.test(m.explorer || "") ? m.explorer : "https://robinhoodchain.blockscout.com";
  const d = m.deployedAt ? new Date(m.deployedAt).toISOString().slice(0, 10) : "";
  Object.assign(vars, {
    MN_FACTORY: m.factory, MN_IMPL: m.implementation, MN_TX: m.deployTx, MN_TX_SHORT: m.deployTx.slice(0, 10) + "…" + m.deployTx.slice(-6),
    MN_BLOCK: Number(m.block).toLocaleString("en-US"), MN_GAS: Number(m.gasUsed).toLocaleString("en-US"), MN_DATE: d, MN_EXPLORER: ex,
    MN_COMPILER: m.compiler || "", MN_OWNER: m.owner || "",
    MN_VERIFY: m.sourceVerified === true ? "Source verified on Blockscout" : "Source verification pending",
  });
} catch (e) { console.warn("no data/mainnet.json:", e.message); }
const fill = (s) => s.replace(/\{\{(\w+)\}\}/g, (m, k) => vars[k] ?? m);

const pages = fs.readdirSync(path.join(WEB, "src/pages")).filter((f) => f.endsWith(".html")).map((f) => [f, read("src/pages/" + f)]);

// /docs/guide is docs/GUIDE.md, rendered
const guideFile = path.join(ROOT, "docs/GUIDE.md");
if (fs.existsSync(guideFile)) {
  const { html, toc } = render(fs.readFileSync(guideFile, "utf8"));
  const meta = { title: "Sign Once user guide: install, verify, sign, recover", desc: "From download to a recovered account: install, verify the file, write the words, sign by QR, relay, agents and guardians.", css: ["doc"], js: ["docs"], current: "/docs", body: "docpage guidepage" };
  const body = html
    .replace(/<h1[^>]*>[\s\S]*?<\/h1>/, '<h1>The user <em>guide</em>.</h1>\n<p class="guide">As handed over with version 0.1.0. One difference today: <strong>no Linux download is on this site yet</strong>, AppImage and .deb come with the next build. <a class="textlink" href="/download">Get the Windows files</a></p>')
    .replace(/<h2 id="contents">[\s\S]*?<\/ol>/, "");
  const outline = toc.filter((t) => t.id !== "contents").map((t) => `<a href="#${t.id}">${t.text.replace(/^\d+\. /, "").replace(/:.*/, "")}</a>`).join("");
  pages.push(["guide.html", `<!--page ${JSON.stringify(meta)} -->\n<div class="wrap doc">\n<nav class="outline" aria-label="On this page">${outline}</nav>\n<article class="md">\n${body}\n</article>\n</div>`]);
}

for (const [file, src] of pages) {
  const meta = JSON.parse(src.match(/<!--page\s+(\{[\s\S]*?\})\s*-->/)[1]);
  let body = src.replace(/<!--page[\s\S]*?-->/, "").trim();
  // everything below the hero lives in web/src/sections.html
  if (body.includes("<!--sections-->")) body = body.split("<!--sections-->")[0] + "<!--sections-->\n" + read("src/sections.html").trim();
  for (const part of ["how", "features", "downloads", "steps"]) body = body.replaceAll(`<!--${part}-->`, () => read(`src/partials/${part}.html`).trim());
  const css = minCss(["site", ...(meta.css || [])].map((n) => read(`css/${n}.css`)).join("\n"));
  let head = header;
  if (meta.current) head = head.replaceAll(`href="${meta.current}"`, `href="${meta.current}" aria-current="page"`);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${meta.title}</title>
<meta name="description" content="${meta.desc}">
<meta property="og:title" content="${meta.title}">
<meta property="og:description" content="${meta.desc}">
<meta property="og:type" content="website">
<meta property="og:image" content="https://${brand.domain}/img/og.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="${brand.palette.bg}">
<link rel="icon" href="/img/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
<link rel="preload" href="/fonts/instrument.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/geist.woff2" as="font" type="font/woff2" crossorigin>
${meta.preload || ""}
<style>${css}</style>
<script src="/vendor/boot.js"></script>
</head>
<body class="${meta.body || ""}">
<a class="skip" href="#main">Skip to content</a>
${head}
<main id="main">
${body}
</main>
${footer}
${(meta.js || []).map((j) => `<script type="module" src="/vendor/${j}.js"></script>`).join("\n")}
</body>
</html>
`;
  fs.writeFileSync(path.join(WEB, file), fill(html));
}

fs.mkdirSync(path.join(WEB, "vendor"), { recursive: true });
fs.writeFileSync(path.join(WEB, "vendor/boot.js"), 'document.documentElement.classList.add("js");\n');
// classic builds, fetched by web/js/scroll.js on desktop only
fs.mkdirSync(path.join(WEB, "vendor/lib"), { recursive: true });
for (const f of ["gsap/dist/gsap.min.js", "gsap/dist/ScrollTrigger.min.js", "lenis/dist/lenis.min.js"])
  fs.writeFileSync(path.join(WEB, "vendor/lib", path.basename(f)), fs.readFileSync(path.join(ROOT, "node_modules", f), "utf8").replace(/^\/\/# sourceMappingURL=.*$/m, ""));
const entries = fs.readdirSync(path.join(WEB, "js")).filter((f) => f.endsWith(".js") && f !== "data.js").map((f) => path.join(WEB, "js", f));
await esbuild.build({
  entryPoints: entries, outdir: path.join(WEB, "vendor"), bundle: true, format: "esm", minify: true,
  target: "es2022", external: ["/vendor/*", "/sdk/*"], legalComments: "none", logLevel: "warning",
});
console.log("built", pages.length, "pages,", entries.length, "scripts");
