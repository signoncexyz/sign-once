// "How it works": on a desktop the four steps are pinned and the scroll plays one key's life. The petals that left the
// hero ring land on the first window, the last step burns a segment of the same ring into the same petals.
// Phones and reduced motion keep a plain list with every picture in place.
import { loadData, mark, fmt, short } from "./data.js";
import { octagonRing } from "./lib/octagon.js";
import { drawPetal, fit, TINTS } from "./lib/petals.js";

const root = document.querySelector("#how");
const $ = (s) => root.querySelector(s), $$ = (s) => [...root.querySelectorAll(s)];
const clamp = (v) => Math.min(1, Math.max(0, v));

// ---------------------------------------------------------------- the numbers of the first signature (fork run)
loadData().then((d) => {
  const t = d.run.txs.find((x) => x.leaf === 0 && x.hash && !x.refused);
  const put = (k, v) => { const e = $(`[data-run="${k}"]`); e.textContent = v ?? "pending"; mark(e, v == null, "fork-run.json pending"); return e; };
  put("label", t?.label);
  put("block", t?.block != null ? fmt(t.block) : null);
  put("gas", t?.gas ? fmt(t.gas) : null);
  const h = put("hash", t ? short(t.hash) : null);
  if (t) h.title = t.hash;
  put("leaf", t?.leaf);
  put("left", t?.leavesLeft != null ? fmt(t.leavesLeft) : null);
});

const ring = octagonRing();
$("[data-how-ring]").appendChild(ring.svg);

// ---------------------------------------------------------------- pinned story
const wanted = matchMedia("(pointer: fine)").matches && innerWidth > 900 && innerHeight > 560
  && !matchMedia("(prefers-reduced-motion: reduce)").matches && !navigator.connection?.saveData;

if (!wanted) {
  ring.set(0, 0.9); // static picture: one segment spent, the next one lit
} else {
  ring.set(0, 0);
  root.classList.add("pinned");
  if (window.gsap && window.ScrollTrigger) play();
  else addEventListener("once:motion", play, { once: true });
}

function play() {
  const { gsap, ScrollTrigger } = window;
  const stage = $(".how-stage"), items = $$(".how-steps > li"), art = $(".how-art");
  let on = -1;
  const select = (i) => {
    if (i === on) return;
    on = i;
    items.forEach((li, k) => {
      li.classList.toggle("on", k === i);
      li.querySelector(".how-text").setAttribute("aria-current", k === i ? "step" : "false");
    });
  };

  // ---- petals: scroll decides where each one is, so nothing runs while the page is still
  const fall = $(".how-fall"), fg = fall.getContext("2d");
  const burn = $(".burn"), bg = burn.getContext("2d");
  const seeds = Array.from({ length: 46 }, (_, i) => ({
    a: (i * 0.618034) % 1, b: (i * 0.754877) % 1, c: TINTS[i % TINTS.length], p: i * 2.4, f: 2 + (i % 5) * 0.4, big: true, near: i % 6 === 0,
  }));
  let FW = 0, FH = 0, land = { x: 0, y: 0, w: 0 }, arrive = 0, gone = 0;
  const measure = () => {
    [FW, FH] = fit(fall, stage.clientWidth, stage.clientHeight);
    const s = stage.getBoundingClientRect(), w = $(".v1 .swin").getBoundingClientRect(), k = FW / s.width;
    land = { x: (w.left - s.left) * k, y: (w.top - s.top) * k, w: w.width * k };
    fit(burn, burn.parentElement.clientWidth, burn.parentElement.clientHeight);
    drawFall();
  };
  const drawFall = () => {
    fg.clearRect(0, 0, FW, FH);
    if (gone >= 1) return;
    seeds.forEach((s, i) => {
      const t = clamp((arrive - s.b * 0.4) / 0.6);
      if (!t) return;
      const x1 = land.x + s.a * land.w, y1 = land.y - 3 - (i % 3);
      const x0 = FW * (0.55 + s.b * 0.45), y0 = -8 - s.a * 40;
      const e = 1 - (1 - t) ** 2;
      // once the story moves on, what had landed slides off the edge
      fg.globalAlpha = 1 - gone;
      drawPetal(fg, { ...s, x: x0 + (x1 - x0) * e + Math.sin(t * 9 + s.p) * 7 * (1 - t), y: y0 + (y1 - y0) * e + gone * 40 * s.a }, t < 1 ? t * 5 : 1);
    });
    fg.globalAlpha = 1;
  };
  const drawBurn = (phase) => {
    const W = burn.width, H = burn.height;
    bg.clearRect(0, 0, W, H);
    const t = clamp((phase - 0.4) / 0.6);
    if (!t) return;
    for (const [i, s] of seeds.entries()) {
      const life = clamp((t - s.b * 0.25) / 0.75);
      if (!life || life >= 1) continue;
      const angle = -0.8 + (s.a - 0.5) * 3, speed = 0.18 + s.b * 0.34;
      bg.globalAlpha = 1 - life * life;
      drawPetal(bg, { ...s, near: i % 3 === 0, x: W * 0.68 + Math.cos(angle) * speed * W * life, y: H * 0.26 + Math.sin(angle) * speed * H * life + H * 0.45 * life * life }, life * 4);
    }
    bg.globalAlpha = 1;
  };

  // ---- one timeline, four units long: one unit per step
  const state = { phase: 0 };
  const tl = gsap.timeline({
    defaults: { ease: "none" },
    scrollTrigger: {
      trigger: $(".how-track"), start: "top 64px", end: "bottom bottom", scrub: 0.4,
      onUpdate: (st) => {
        select(Math.min(3, Math.floor(st.progress * 4)));
        art.dataset.z = st.progress.toFixed(3);
        // the screen swap is a state, not a scrub: stopping the scroll never leaves two screens printed over each other
        $(".v2 .s-b").classList.toggle("on", st.progress > 1.5 / 4);
        const g = clamp((st.progress - 0.2) / 0.05);
        if (g !== gone) { gone = g; drawFall(); }
      },
    },
  });
  tl.fromTo($(".v1 .scan"), { yPercent: 0, opacity: 0 }, { yPercent: 500, opacity: 1, duration: 0.7 }, 0.12)
    // three frames of the code lift off the screen and leave past the right edge of the window
    .fromTo($$(".qr-out i"), { xPercent: 40, yPercent: -30, opacity: 0, scale: 0.42 }, { xPercent: 250, yPercent: -92, opacity: 0.9, scale: 0.16, duration: 0.24, stagger: 0.09, ease: "power1.out" }, 1.58)
    .to($$(".qr-out i"), { opacity: 0, duration: 0.06, stagger: 0.09 }, 1.82)
    .fromTo($(".v3 .ink"), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.45 }, 2.08)
    .fromTo($(".v3 .hit"), { fillOpacity: 0 }, { fillOpacity: 1, duration: 0.06 }, 2.53)
    .fromTo($$(".v3 .tx > div"), { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.12, stagger: 0.05, ease: "power2.out" }, 2.5)
    .fromTo($(".v3 .leaf"), { opacity: 0 }, { opacity: 1, duration: 0.1 }, 2.78)
    .fromTo(state, { phase: 0 }, { phase: 1, duration: 0.7, onUpdate: () => { ring.set(0, state.phase); drawBurn(state.phase); } }, 3.12)
    .fromTo($(".counter .roll i"), { yPercent: 0 }, { yPercent: -50, duration: 0.08, ease: "power2.out" }, 3.6)
    .set({}, {}, 4);
  select(0);

  ScrollTrigger.create({
    trigger: root, start: "top bottom", end: "top 64px",
    onUpdate: (st) => { arrive = st.progress; drawFall(); },
    onRefresh: (st) => { arrive = st.progress; measure(); },
  });
  addEventListener("resize", () => requestAnimationFrame(measure));

  for (const b of $$("[data-how]")) b.addEventListener("click", () => {
    const st = tl.scrollTrigger, y = st.start + ((+b.dataset.how + 0.85) / 4) * (st.end - st.start);
    window.lenis ? window.lenis.scrollTo(y) : scrollTo({ top: y, behavior: "smooth" });
  });
  ScrollTrigger.refresh();
}
