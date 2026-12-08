// Desktop motion: smooth scroll (Lenis), headlines that soak in line by line, and GSAP ScrollTrigger for the
// pinned story. Loaded after first paint. Phones and reduced motion never download any of it, and
// nothing is hidden unless these files have arrived.
const wanted = matchMedia("(pointer: fine)").matches && innerWidth > 900
  && !matchMedia("(prefers-reduced-motion: reduce)").matches && !navigator.connection?.saveData;

const load = (name) => new Promise((ok, no) => {
  const s = document.createElement("script");
  s.src = `/vendor/lib/${name}`; s.onload = ok; s.onerror = no;
  document.head.appendChild(s);
});

// each line of a headline soaks in like ink on paper, one after the other. One mask image, one layer per line.
function bleed(h) {
  const lh = parseFloat(getComputedStyle(h).lineHeight) || h.offsetHeight;
  const lines = Math.max(1, Math.round(h.offsetHeight / lh)), pad = lh * 0.18;
  const layers = (fn) => Array.from({ length: lines }, (_, i) => fn(i)).join(", ");
  const place = (progress) => layers((i) => {
    const t = Math.min(1, Math.max(0, (progress * (1 + (lines - 1) * 0.3)) - i * 0.3));
    return `${(100 - 100 * (1 - (1 - t) ** 3)).toFixed(1)}% ${(i * lh - (i ? 0 : pad)).toFixed(1)}px`;
  });
  const set = (k, v) => { h.style.setProperty("-webkit-" + k, v); h.style.setProperty(k, v); };
  set("mask-image", layers(() => 'url("/img/art/ink.webp")'));
  set("mask-repeat", "no-repeat");
  set("mask-size", layers((i) => `320% ${(lh + (i === 0 || i === lines - 1 ? pad : 0) + 0.5).toFixed(1)}px`));
  set("mask-position", place(0));
  return () => {
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / (650 + lines * 220));
      if (p < 1) { set("mask-position", place(p)); requestAnimationFrame(step); }
      else for (const k of ["mask-image", "mask-repeat", "mask-size", "mask-position"]) { h.style.removeProperty("-webkit-" + k); h.style.removeProperty(k); }
    };
    requestAnimationFrame(step);
  };
}

async function start() {
  await Promise.all([load("gsap.min.js"), load("lenis.min.js")]);
  await load("ScrollTrigger.min.js");
  const { gsap, ScrollTrigger, Lenis } = window;
  gsap.registerPlugin(ScrollTrigger);

  const lenis = new Lenis({ anchors: { offset: -64 }, allowNestedScroll: true });
  window.lenis = lenis;
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((t) => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0); // otherwise a slow frame lets Lenis and ScrollTrigger drift apart
  gsap.ticker.lagSmoothing(0);

  await document.fonts.ready;
  for (const h of document.querySelectorAll("main section h2:not(.poster)")) {
    if (h.closest("[hidden]") || h.getBoundingClientRect().top < innerHeight) continue; // already read: leave it
    const run = bleed(h);
    ScrollTrigger.create({ trigger: h, start: "top 88%", once: true, onEnter: run });
  }
  dispatchEvent(new Event("once:motion"));
  addEventListener("load", () => ScrollTrigger.refresh());
}

if (wanted) {
  const go = () => start().catch(() => {}); // the page is complete without it
  const later = () => (window.requestIdleCallback || ((f) => setTimeout(f, 300)))(go, { timeout: 2000 });
  if (document.readyState === "complete") later(); else addEventListener("load", later);
}
