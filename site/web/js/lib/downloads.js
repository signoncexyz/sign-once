// The download cards (home section and /download) and the user-guide link. A button exists only for a file that
// is listed in web/dl/manifest.json AND answers at /dl/<file>: never a dead or fake button.
import { loadData, mark, size, FLAGS } from "../data.js";

const variant = (f) => (/portable/i.test(f.file) ? "portable" : f.kind);

// copy buttons anywhere on the page: <button data-copy="text">
let copyBound = false;
export function bindCopy() {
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

// What each file is, in plain words. The visitor never needs this unless they open "Other versions and file checks".
const WHAT = {
  exe: ["Windows installer", "Double-click to install. This is the main download."],
  msi: ["Windows installer, MSI", "Installs for your user, without admin rights. Handy for IT teams."],
  portable: ["Windows, no install", "Runs from any folder. Needs WebView2, already on Windows 11."],
  appimage: ["Linux, AppImage", "Any distribution, 64-bit. Allow it to run as a program, then open it."],
  deb: ["Linux, .deb", "Debian and Ubuntu, 64-bit. Needs WebKitGTK 4.1."],
};
const SORT = ["exe", "msi", "portable", "appimage", "deb"];

export async function bindDownloads(root = document) {
  bindCopy();
  const d = await loadData();
  const { files, sums } = d.downloads;
  const $ = (s) => root.querySelector(s), $$ = (s) => [...root.querySelectorAll(s)];
  const phone = /Android|iPhone|iPad|iPod/.test(navigator.userAgent);
  const groups = $$("[data-getit]");
  const winMain = files.find((f) => f.os === "win" && variant(f) === "exe") || files.find((f) => f.os === "win" && f.kind === "msi") || files.find((f) => f.os === "win");
  const linuxMain = files.find((f) => f.os === "linux" && f.kind === "appimage") || files.find((f) => f.os === "linux");
  const href = (f) => "/dl/" + encodeURIComponent(f.file);

  const btn = $("[data-gi-btn]"), label = $("[data-gi-label]"), sub = $("[data-gi-sub]"), note = $("[data-gi-note]");
  function apply(os) {
    for (const g of groups) g.dataset.os = os;
    for (const b of $$("[data-gi-os]")) b.setAttribute("aria-pressed", String(b.dataset.giOs === os));
    if (!btn) return;
    const ico = $(".gi-ico svg");
    const ICON = { down: "M12 3v12M7 11l5 5 5-5M5 20h14", go: "M5 12h14M13 6l6 6-6 6" };
    const toBrowser = (why) => { btn.href = "/app"; btn.removeAttribute("download"); label.textContent = "Try it in the browser"; sub.textContent = why; ico.firstElementChild.setAttribute("d", ICON.go); };
    ico.firstElementChild.setAttribute("d", ICON.down);
    const file = os === "win" ? winMain : os === "linux" ? linuxMain : null;
    note.hidden = true; note.replaceChildren();
    if (file) {
      btn.href = href(file); btn.setAttribute("download", "");
      label.textContent = os === "win" ? "Download for Windows" : "Download for Linux";
      sub.textContent = ["Free", size(file.bytes), os === "win" ? "Windows 10 and 11" : "64-bit Linux"].join(" · ");
    } else if (os === "mac") {
      toBrowser("Mac version coming soon");
      note.append("Or ");
      const a = el("a", "textlink", "build it from source"); a.href = "/docs/guide#2-install"; note.append(a, " on your Mac.");
      note.hidden = false;
    } else if (os === "phone") {
      toBrowser("The app installs on a computer");
      note.append("Sign Once installs on a Windows or Linux computer. ");
      if (winMain) { const a = el("a", "textlink", "Get the Windows file for later"); a.href = href(winMain); a.setAttribute("download", ""); note.append(a, "."); }
      note.hidden = false;
    } else toBrowser(os === "linux" ? "Linux version coming soon" : "Windows download not published yet");
  }
  for (const b of $$("[data-gi-os]")) b.addEventListener("click", () => apply(b.dataset.giOs));
  apply(phone ? "phone" : visitorOs() || "win");

  // the closed disclosure: every file with its size and SHA256, in plain words
  const list = $("[data-gm-files]");
  if (list) {
    const rows = files.slice().sort((a, b) => SORT.indexOf(variant(a)) - SORT.indexOf(variant(b))).map((f) => {
      const [name, what] = WHAT[variant(f)] || [f.file, ""];
      const li = el("li");
      const n = el("div", "gm-n");
      n.append(el("b", "", name), el("span", "", [what, size(f.bytes), f.version ? "v" + f.version : ""].filter(Boolean).join(" · ")));
      const a = el("a", "btn small cut", "Download");
      a.href = href(f); a.setAttribute("download", ""); a.dataset.dl = variant(f); a.title = f.file;
      li.append(n, a);
      if (f.sha256) {
        const sha = el("p", "sha mono");
        const code = el("code", "", `SHA256 ${f.sha256.slice(0, 8)}…${f.sha256.slice(-6)}`);
        code.title = f.sha256;
        const copy = el("button", "copy", "Copy");
        copy.type = "button"; copy.dataset.copy = f.sha256;
        copy.setAttribute("aria-label", `Copy the SHA256 of ${f.file}`);
        sha.append(code, copy); li.append(sha);
      }
      return li;
    });
    if (!files.some((f) => f.os === "mac")) {
      const li = el("li"), n = el("div", "gm-n");
      n.append(el("b", "", "macOS"));
      const w = el("p", "gm-w", "No download yet. "); const a = el("a", "textlink", "Build it from source on a Mac"); a.href = "/docs/guide#2-install"; w.append(a, ".");
      li.append(n, w); rows.push(li);
    }
    list.replaceChildren(...rows);
  }
  const ver = $("[data-gm-version]");
  if (ver && d.downloads.version) ver.textContent = d.downloads.version;

  const sumsA = $("[data-sums]");
  if (sumsA) { if (sums) sumsA.href = "/dl/SHA256SUMS"; else mark(sumsA, true, "SHA256SUMS pending"); }
  const npm = $("[data-npm]");
  if (npm && FLAGS.npmPublished) npm.textContent = "from the npm registry";
  bindGuide(d, root);

  // the picture steps play once they are on screen (reduced motion: the global rule stops them)
  const steps = $("[data-gi-steps]");
  if (steps && "IntersectionObserver" in window) new IntersectionObserver((e, io) => { if (e[0].isIntersecting) { steps.classList.add("go"); io.disconnect(); } }, { threshold: 0.3 }).observe(steps);
}
