// Hero: lazy-loads the ring after first paint, drives it from scroll and click, keeps the callout,
// the three verbs and the key tape in step with it. Phones and reduced motion never download three.js.
const $ = (s, r = document) => r.querySelector(s);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const TREE = 1024;

const track = $(".hero-track");
const stage = $(".stage");
const callout = $(".callout");
const plate = $(".plate"), path = $(".callout path"), dot = $(".callout rect");
const verbs = [...document.querySelectorAll(".verbs li")];
const tape = $(".tape canvas");
const tapeState = $("[data-tape-state]");
const btn = $(".retire-btn");

let clicks = 0;      // keys retired by hand
let scrollPhase = 0; // 0..1 from the pinned track
let auto = -1;       // click animation progress

function facts() {
  const phase = auto >= 0 ? auto : scrollPhase;
  const key = clicks + 1;
  if (phase < 0.03) return { key, retired: clicks, word: "armed", line: "ready to sign one action", verb: 0, phase };
  if (phase < 0.3) return { key, retired: clicks, word: "signing", line: "one action, then never again", verb: 0, phase };
  if (phase < 0.74) return { key, retired: clicks + (phase > 0.42 ? 1 : 0), word: "retired", line: "the contract refuses it from now on", verb: 1, phase };
  return { key: key + 1, retired: clicks + 1, word: "armed", line: "the next leaf of the same tree", verb: 2, phase };
}

let tapeKey = "";
function drawTape(f) {
  const w = tape.clientWidth, h = tape.clientHeight || 26, dpr = Math.min(devicePixelRatio || 1, 2);
  const stamp = `${w}:${f.key}:${f.retired}:${f.word}`;
  if (!w || stamp === tapeKey) return;
  tapeKey = stamp;
  tape.width = w * dpr; tape.height = h * dpr;
  const g = tape.getContext("2d");
  g.scale(dpr, dpr);
  // 1,024 keys. Wide screens: one row. Narrow: four rows of 256 so every key still has its own tick.
  const rows = w < 700 ? 8 : 4, per = TREE / rows, rh = h / rows, step = w / per;
  const bar = Math.max(1, step * 0.56);
  // filled down each column first, so key 1, 2, 3 read downwards then across
  for (let i = 0; i < TREE; i++) {
    const row = i % rows, x = Math.floor(i / rows) * step, y = row * rh;
    const retired = i < f.retired, current = i === f.key - 1 && f.word !== "retired";
    g.fillStyle = current ? "#ff5a1f" : retired ? "#6b5a52" : "rgba(244,236,227,.34)";
    g.fillRect(x, y, current ? Math.max(3, bar) : bar, rh - (rows > 4 ? 1 : 2));
  }
}

function paintFacts() {
  const f = facts();
  verbs.forEach((li, i) => li.classList.toggle("on", i === f.verb));
  callout.dataset.s = f.word;
  const strong = $("strong", callout), span = $("span", callout);
  const title = `Key ${f.key} ${f.word}`;
  if (strong.textContent !== title) { strong.textContent = title; span.textContent = f.line; }
  tapeState.textContent = `Key ${f.key} of 1,024 ${f.word}. ${f.retired} retired.`;
  drawTape(f);
}

let ring = null;
function onScroll() {
  if (ring && track.classList.contains("gl")) {
    const total = track.offsetHeight - $(".hero").offsetHeight;
    const p = total > 0 ? clamp((64 - track.getBoundingClientRect().top) / total + 0) : 0;
    scrollPhase = clamp((p - 0.05) / 0.85);
    if (auto < 0) ring.set(clicks, scrollPhase);
    btn.style.visibility = p > 0.04 ? "hidden" : "";
  }
  paintFacts();
}

function retireByHand() {
  if (!ring || auto >= 0 || scrollPhase > 0) return;
  const t0 = performance.now();
  btn.disabled = true;
  const step = (now) => {
    auto = clamp((now - t0) / 2600);
    ring.set(clicks, auto);
    paintFacts();
    if (auto < 1) requestAnimationFrame(step);
    else { clicks++; auto = -1; ring.set(clicks, 0); paintFacts(); btn.disabled = false; }
  };
  requestAnimationFrame(step);
}

// where the ring sits for a given stage size (also used for the CSS still, so they line up)
function place(w, h) {
  // h includes the 44px standards row on top and the 84px tape at the bottom
  const free = h - 44 - 84;
  const d = Math.min(free * 0.8, w * 0.45, 700);
  const cx = Math.max(w * 0.69, w - d * 0.9);
  return { cx, cy: 44 + free * 0.54, d };
}
function syncPlace() {
  if (innerWidth <= 900) return; // before any size read: phones need no layout work here
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w) return;
  const p = place(w, h);
  const root = $(".hero").style;
  root.setProperty("--ring-x", p.cx + "px");
  root.setProperty("--ring-y", p.cy + "px");
  root.setProperty("--ring-d", p.d + "px");
}

function webglWanted() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  if (!matchMedia("(pointer: fine)").matches || innerWidth <= 900) return false;
  if ((navigator.hardwareConcurrency || 8) <= 4 || navigator.connection?.saveData) return false;
  const c = document.createElement("canvas");
  return !!c.getContext("webgl2");
}

async function boot() {
  const { createRing } = await import("/vendor/ring.js");
  await new Promise((r) => setTimeout(r));
  ring = createRing(stage, {
    alpha: true, // owner: horizon art shows behind the hero ring
    place,
    onProject: ({ at, w, phase, cycle }) => {
      dispatchEvent(new CustomEvent("once:key", { detail: { x: at.x, y: at.y, phase, cycle } })); // art.js scatters petals
      // plate sits up and to the left of the live key, never over it, never under the standards row
      const pw = plate.offsetWidth, ph = plate.offsetHeight;
      const px = Math.round(Math.min(w - pw - 16, at.x - pw - 150));
      const py = Math.round(Math.max(54, at.y - ph - 56));
      plate.style.transform = `translate(${px}px, ${py}px)`;
      const x1 = px + pw, y1 = py + ph / 2;
      path.setAttribute("d", `M${at.x.toFixed(1)} ${at.y.toFixed(1)} L${(x1 + 34).toFixed(1)} ${y1} L${x1} ${y1}`);
      dot.setAttribute("transform", `translate(${at.x.toFixed(1)} ${at.y.toFixed(1)}) rotate(45)`);
    },
  });
  onScroll();
  await ring.ready;
  stage.classList.add("on");
  window.__ring = ring;
}

syncPlace();
if (webglWanted()) {
  track.classList.add("gl"); // reserve the scroll story before anything loads, so nothing jumps
  const go = () => boot().catch((e) => { console.warn("ring unavailable, keeping the still:", e.message); track.classList.remove("gl"); });
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
  requestAnimationFrame(() => requestAnimationFrame(() => idle(go, { timeout: 900 })));
  btn.addEventListener("click", retireByHand);
}
let ticking = false;
addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; onScroll(); }); } }, { passive: true });
addEventListener("resize", () => { syncPlace(); tapeKey = ""; onScroll(); });
requestAnimationFrame(() => setTimeout(paintFacts)); // after the first frame, when sizes are already known
