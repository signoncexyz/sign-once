// The download cards (home section and /download) and the user-guide link. A button exists only for a file that
// is listed in web/dl/manifest.json AND answers at /dl/<file>: never a dead or fake button.
import { loadData, mark, size, FLAGS } from "../data.js";

const LABEL = { exe: "Setup .exe", msi: ".msi", portable: "Portable .exe", dmg: ".dmg", appimage: "AppImage", deb: ".deb", tgz: "CLI .tgz" };
const ORDER = ["msi", "exe", "portable"];
const variant = (f) => (/portable/i.test(f.file) ? "portable" : f.kind);

// copy buttons anywhere on the page: <button data-copy="text">
let copyBound = false;
function bindCopy() {
  if (copyBound) return;
  copyBound = true;
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copy]");
    if (!b?.dataset.copy) return;
    const was = b.dataset.was || (b.dataset.was = b.textContent);
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = "Copied"; }
    catch { b.textContent = "Copy blocked"; }
    clearTimeout(b._t);
    b._t = setTimeout(() => { b.textContent = was; }, 1600);
  });
}

export function visitorOs(ua = navigator.userAgent) {
  if (/Android|iPhone|iPad|iPod/.test(ua)) return "";
  if (/Windows/.test(ua)) return "win";
  if (/Mac OS|Macintosh/.test(ua)) return "mac";
  return /Linux/.test(ua) ? "linux" : "";
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

export function bindGuide(d, root = document) {
  for (const a of root.querySelectorAll("[data-guide]")) {
    if (d.manifest.guide) { a.href = "/docs/guide"; mark(a, false); }
    else { a.href = "/docs#start"; a.textContent = "Quick start in the docs"; mark(a, true, "user guide pending"); }
  }
}

export async function bindDownloads(root = document) {
  const os = visitorOs();
  if (os) root.querySelector(`[data-os="${os}"]`)?.classList.add("yours");
  const d = await loadData();
  const { files, sums } = d.downloads;

  bindCopy();
  for (const card of ["win", "mac", "linux", "cli"]) {
    const box = root.querySelector(`[data-get="${card}"]`);
    if (!box) continue;
    const mine = files.filter((f) => f.os === card).sort((a, b) => ORDER.indexOf(variant(a)) - ORDER.indexOf(variant(b)));
    box.replaceChildren(...mine.map((f, i) => {
      const wrap = el("div", "file");
      // the one light button on the page is the visitor's own first file (Windows when we cannot tell)
      const a = el("a", `btn small cut${i === 0 && card === (os || "win") ? " primary" : ""}`, LABEL[variant(f)] || f.file);
      a.href = "/dl/" + encodeURIComponent(f.file);
      a.setAttribute("download", "");
      a.dataset.dl = variant(f);
      a.title = f.file;
      const meta = el("p", "meta mono", [f.bytes ? size(f.bytes) : "", f.version ? "v" + f.version : "", f.arch].filter(Boolean).join(", "));
      wrap.append(a, meta);
      if (f.sha256) {
        const sha = el("p", "sha mono");
        const code = el("code", "", `SHA256 ${f.sha256.slice(0, 8)}…${f.sha256.slice(-6)}`);
        code.title = f.sha256;
        const copy = el("button", "copy", "Copy");
        copy.type = "button";
        copy.dataset.copy = f.sha256;
        copy.setAttribute("aria-label", `Copy the SHA256 of ${f.file}`);
        sha.append(code, copy);
        wrap.append(sha);
      }
      return wrap;
    }));
  }

  const state = root.querySelector('[data-state="win"]');
  if (state) {
    const there = files.some((f) => f.os === "win");
    state.hidden = there;
    mark(state, !there, "installer pending");
  }
  for (const [card, text] of [["mac", "Download for macOS, or build it from source."], ["linux", "AppImage and .deb for 64-bit Linux."]]) {
    const lead = root.querySelector(`[data-lead="${card}"]`);
    if (lead && files.some((f) => f.os === card)) lead.textContent = text;
  }
  const sumsA = root.querySelector("[data-sums]");
  if (sumsA) {
    if (sums) sumsA.href = "/dl/SHA256SUMS"; else mark(sumsA, true, "SHA256SUMS pending");
  }
  const npm = root.querySelector("[data-npm]");
  if (npm && FLAGS.npmPublished) npm.textContent = "from the npm registry";
  bindGuide(d, root);
}
