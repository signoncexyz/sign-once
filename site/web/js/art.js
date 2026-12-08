// The art panels move. Each panel ships a baked still (phones, reduced motion, no WebGL) and, on desktop, a small
// atlas (grayscale, depth, lit mask) that is dithered here at run time: mist drifts through the depth layers, the
// flame flickers, the light behind the gate breathes, petals cross, the picture shifts a few px under the pointer.
// One rAF loop for everything, 30 fps cap, one shared WebGL context, nothing drawn off screen or in a hidden tab.

import { petal, drawPetal, fit, rnd, TINTS } from "./lib/petals.js";

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const live = !reduced && matchMedia("(pointer: fine)").matches && innerWidth > 900
  && (navigator.hardwareConcurrency || 8) > 4 && !navigator.connection?.saveData;

// ---------------------------------------------------------------- ink-wash reveal, once per panel
if (!reduced && "IntersectionObserver" in window) {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const el = e.target, img = el.querySelector("img");
      const go = () => {
        el.classList.add("in");
        setTimeout(() => el.classList.remove("wipe", "in"), 900);
      };
      if (img && !img.complete) { img.addEventListener("load", go, { once: true }); img.addEventListener("error", go, { once: true }); }
      else requestAnimationFrame(go);
    }
  }, { threshold: 0.12 });
  for (const el of document.querySelectorAll(".art")) {
    if (el.getBoundingClientRect().top < innerHeight * 0.9) continue; // already on screen: leave it
    el.classList.add("wipe");
    io.observe(el);
  }
}

// ---------------------------------------------------------------- shared loop
const items = new Set();
let raf = 0, last = 0;
function tick(now) {
  raf = 0;
  if (document.hidden) return;
  let any = false;
  const due = now - last >= 32;
  const dt = Math.min(0.06, (now - last) / 1000);
  for (const it of items) {
    if (!it.visible()) continue;
    any = true;
    if (due) it.draw(now / 1000, dt);
  }
  if (due) last = now;
  if (any) raf = requestAnimationFrame(tick);
}
const wake = () => { if (!raf && !document.hidden) raf = requestAnimationFrame(tick); };
document.addEventListener("visibilitychange", wake);

// ---------------------------------------------------------------- the dither shader (same ramp and curve as dither.py)
const VS = "attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }";
const FS = `
precision mediump float;
uniform sampler2D uTex;
uniform vec2 uSize, uPar, uSpot;
uniform vec4 uCrop, uCur;   // uCur: xy = the pointer, zw = the lantern it kindles (picture coordinates)
uniform float uT, uRad, uMist, uFlick, uBreath, uSmoke, uWater, uSheen, uFloor, uDolly, uRise, uExpo;
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float b2(vec2 a){ a = floor(a); return fract(a.x / 2. + a.y * a.y * .75); }
float b8(vec2 a){ return b2(.25 * a) * .0625 + b2(.5 * a) * .25 + b2(a) + .0078125; }
vec4 layer(vec2 uv, float i){ return texture2D(uTex, vec2(uv.x, (clamp(uv.y, .002, .998) + i) / 3.)); }
void main(){
  vec2 cell = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 uv = uCrop.xy + cell / uSize * uCrop.zw;
  // the scroll is a slow camera move toward the lit detail: near things grow faster than far ones
  uv = uSpot + (uv - uSpot) / (1. + uDolly * (1.1 - layer(uv, 1.).r));
  float d0 = layer(uv, 1.).r;
  uv += uPar * (.65 - d0);
  float depth = layer(uv, 1.).r;
  if (uWater > 0.) uv.x += uWater * sin(uv.y * 420. + uT * 2.1) * smoothstep(.9, .97, uv.y);
  float L = layer(uv, 0.).r, m = layer(uv, 2.).r;
  // the closing ring rises: only sky and ring (farther than every ridge) move, so the mountains hide it
  if (uRise > 0. && depth > .9) { vec2 up = vec2(uv.x, abs(uv.y - uRise)); L = layer(up, 0.).r; m = layer(up, 2.).r; }   // abs: mirror the sky past the top edge
  // mist: two slow sheets, nearer ones travel faster
  if (uMist > 0.) {
    float n = noise(vec2(uv.x * 5. - uT * .16 * (1.2 - depth), uv.y * 19. + depth * 9.)) * .65
            + noise(vec2(uv.x * 13. - uT * .31 * (1.2 - depth), uv.y * 41.)) * .35;
    float band = smoothstep(uFloor, uFloor + .2, depth) * (1. - smoothstep(.9, .99, depth));
    float f = smoothstep(.5, .82, n) * band * uMist * (1. - m);
    L = mix(L, .74, f);
  }
  float d = length((uv - uSpot) * vec2(1., uCrop.w > 0. ? uSize.y / uSize.x * uCrop.z / uCrop.w : 1.));
  float halo = exp(-d * d / (uRad * uRad));
  if (uFlick > 0.) {
    float f = (noise(vec2(uT * 7., 1.)) - .5) + .6 * (noise(vec2(uT * 19., 5.)) - .5);
    L *= 1. + uFlick * f * m;
    L += uFlick * f * halo * .35;
  }
  L += uBreath * sin(uT * 1.25) * halo * (1. - m * .5);
  if (uSmoke > 0. && uv.y < uSpot.y) {
    float up = uSpot.y - uv.y;
    float x = uv.x - uSpot.x + .05 * sin(up * 17. - uT * 1.1) * up * 4. + (noise(vec2(up * 7. - uT * .45, 2.)) - .5) * up * .5;
    float w = exp(-x * x / (.0006 + up * up * .035)) * smoothstep(0., .05, up) * smoothstep(.44, .12, up);
    L += uSmoke * w * smoothstep(.3, .75, noise(vec2(x * 24., up * 13. - uT * .8)));
  }
  if (uSheen > 0.) {
    float s = uv.x * .8 + uv.y * .5 - (fract(uT * .085) * 2.6 - .5);
    L += uSheen * exp(-s * s * 90.) * (1. - m);
  }
  L *= uExpo;   // night behind the app windows
  // the pointer is a lantern: warmer dots in a soft radius, and the nearest stone lantern catches
  vec2 pq = (uv - uCur.xy) / uCrop.zw * uSize;
  float lamp = exp(-dot(pq, pq) / 4900.);
  L += lamp * (.06 + L * .42);
  vec2 kq = (uv - uCur.zw) / uCrop.zw * uSize;
  float kr = 8. + 30. * (1. - layer(uCur.zw, 1.).r);
  float kin = exp(-dot(kq, kq) / (kr * kr));
  L = mix(L, .97, kin * .85);
  m = max(m, kin);
  float v = clamp((L - .035) * 1.06, 0., 1.);
  v = v * .35 + v * v * (3. - 2. * v) * .65;
  float t = b8(cell);
  vec3 bg = vec3(.0588, .0392, .0314), deep = vec3(.7216, .1569, .0392), amber = vec3(.9647, .7686, .5569),
       ember = vec3(1., .3529, .1216), pearl = vec3(1., .9451, .8863);
  vec3 c;
  if (m > b8(cell + vec2(5., 3.))) {
    float x = v * 3.;
    float k = floor(min(x, 2.));
    float i = k + step(t, x - k);
    c = i < .5 ? bg : i < 1.5 ? ember : i < 2.5 ? amber : pearl;
  } else {
    float x = v * 2.;
    float k = floor(min(x, 1.));
    float i = k + step(t, x - k);
    c = i < .5 ? bg : i < 1.5 ? deep : amber;
  }
  gl_FragColor = vec4(c, 1.);
}`;

let GL = null;
function context() {
  if (GL !== null) return GL;
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true });
  if (!gl) return (GL = false);
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { console.warn("art shader:", gl.getProgramInfoLog(pr)); return (GL = false); }
  gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const u = {};
  for (const n of ["uSize", "uPar", "uSpot", "uCrop", "uT", "uRad", "uMist", "uFlick", "uBreath", "uSmoke", "uWater", "uSheen", "uFloor", "uCur", "uDolly", "uRise", "uExpo"]) u[n] = gl.getUniformLocation(pr, n);
  canvas.addEventListener("webglcontextlost", () => { GL = false; items.forEach((it) => it.lost?.()); });
  return (GL = { gl, canvas, u });
}

// ---------------------------------------------------------------- one panel
// spot = the lit detail in scene coordinates (0..1 from the top left of the atlas picture)
// dolly = how far the camera travels while the panel crosses the screen; lanterns = the view the scene was rendered with
const FX = {
  lanterns: { spot: [0.73, 0.69], rad: 0.1, mist: 0.7, floor: 0.45, flick: 0.6, petals: 22, dolly: 0.34, expo: 0.56, lanterns: [1, 0, 0] },
  deep: { spot: [0.73, 0.69], rad: 0.1, mist: 0.85, floor: 0.45, flick: 0.6, petals: 18, dolly: 0.16, lanterns: [1.14, 0.05, 0.2] },
  "tile-agents": { spot: [0.66, 0.33], rad: 0.1, mist: 0.9, floor: 0.45, flick: 0.65, petals: 15, dolly: 0.1, lanterns: [1.5, 0.3, -0.92] },
  torii: { spot: [0.5, 0.52], rad: 0.14, mist: 0.4, floor: 0.2, breath: 0.12, petals: 26, dolly: 0.22, expo: 0.5 },
  "torii-wide": { spot: [0.286, 0.52], rad: 0.13, mist: 0.45, floor: 0.2, breath: 0.13, petals: 34, dolly: 0.26 },
  "tile-guard": { spot: [0.5, 0.28], rad: 0.17, mist: 0.45, floor: 0.2, breath: 0.14, petals: 15, dolly: 0.12 },
  seal: { spot: [0.39, 0.45], rad: 0.32, sheen: 0.3, flick: 0.5, breath: 0.06, petals: 16, dolly: 0.07 },
  "tile-signer": { spot: [0.38, 0.23], rad: 0.26, sheen: 0.3, flick: 0.5, breath: 0.07, petals: 16, dolly: 0.07 },
  kintsugi: { spot: [0.53, 0.27], rad: 0.26, smoke: 0.08, sheen: 0.22, flick: 0.42, petals: 12, dolly: 0.07 },
  horizon: { spot: [0.7, 0.47], rad: 0.2, mist: 0.6, floor: 0.12, breath: 0.08, water: 0.004, petals: 40, rise: 0.2 },
};

// where the lantern windows of scene 1 land in the picture: the same grid and camera as scripts/art/src/scenes.glsl
function lanternSpots([zoom, ox, oy], aspect) {
  const ro = [0, 2.5, -1.3], ta = [0.1, 1.25, 7], k = Math.tan((23 * Math.PI) / 180);
  const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => a.map((v) => v / Math.hypot(...a));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const f = norm(sub(ta, ro)), r = norm(cross([0, 1, 0], f)), u = cross(f, r), out = [];
  for (let iz = 0; iz < 7; iz++) {
    for (let ix = -7; ix < 7; ix++) {
      const d = sub([(ix + 0.5) * 2.3, 1.13, 3.3 + iz * 2.3], ro), z = dot(d, f);
      const x = (dot(d, r) / z / k - ox) / zoom, y = (dot(d, u) / z / k - oy) / zoom;
      const px = (x / aspect + 1) / 2, py = (1 - y) / 2;
      if (px > 0.02 && px < 0.98 && py > 0.02 && py < 0.98) out.push([px, py]);
    }
  }
  return out;
}

function panel(el) {
  const scene = el.dataset.art, fx = FX[scene];
  const [fxX, fxY] = (el.dataset.focus || "0.5 0.5").split(" ").map(Number);
  let canvas, g, tex, img, near = false, seen = false, dead = false;
  let W = 0, H = 0, crop = [0, 0, 1, 1], petals = [], lanterns = [];
  const par = [0, 0], aim = [0, 0], cur = [-9, -9, -9, -9];
  let pointer = null;

  const size = () => {
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h || !img) return;
    [W, H] = fit(canvas, w, h);
    const iw = img.naturalWidth, ih = img.naturalHeight / 3;
    const s = Math.max(w / iw, h / ih), cw = w / s / iw / 1.025, ch = h / s / ih / 1.025; // a little spare for parallax
    crop = [(1 - cw) * fxX, (1 - ch) * fxY, cw, ch];
    petals = Array.from({ length: fx.petals }, () => petal(W, H, true));
    if (fx.lanterns) lanterns = lanternSpots(fx.lanterns, iw / ih);
  };
  // 0 as the panel enters from below, 1 as it leaves at the top; the pinned story hands in its own progress
  const travel = () => {
    if (el.dataset.z) return +el.dataset.z;
    const r = el.getBoundingClientRect();
    return Math.min(1, Math.max(0, (innerHeight - r.top) / (innerHeight + r.height)));
  };

  const item = {
    visible: () => seen && !!tex && !dead && W > 0,
    lost() { dead = true; canvas?.remove(); },
    draw(t, dt) {
      const c = context();
      if (!c) return;
      const { gl, u } = c;
      if (c.canvas.width < W) c.canvas.width = W;
      if (c.canvas.height < H) c.canvas.height = H;
      par[0] += (aim[0] - par[0]) * 0.12; par[1] += (aim[1] - par[1]) * 0.12;
      gl.viewport(0, 0, W, H);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform2f(u.uSize, W, H);
      gl.uniform4f(u.uCrop, ...crop);
      gl.uniform2f(u.uPar, par[0], par[1]);
      gl.uniform2f(u.uSpot, ...fx.spot);
      gl.uniform1f(u.uT, t % 600);
      gl.uniform1f(u.uRad, fx.rad);
      gl.uniform1f(u.uMist, fx.mist || 0);
      gl.uniform1f(u.uFloor, fx.floor || 0);
      gl.uniform1f(u.uFlick, fx.flick || 0);
      gl.uniform1f(u.uBreath, fx.breath || 0);
      gl.uniform1f(u.uSmoke, fx.smoke || 0);
      gl.uniform1f(u.uWater, fx.water || 0);
      gl.uniform1f(u.uSheen, fx.sheen || 0);
      const z = travel();
      gl.uniform1f(u.uExpo, fx.expo || 1);
      gl.uniform1f(u.uDolly, (fx.dolly || 0) * z);
      // the ring is fully up a little before the closing scene is centred
      gl.uniform1f(u.uRise, (fx.rise || 0) * Math.max(0, 1 - z / 0.62) ** 1.6);
      cur.fill(-9);
      if (pointer) {
        const r = el.getBoundingClientRect();
        const x = crop[0] + ((pointer[0] - r.left) / r.width) * crop[2], y = crop[1] + ((pointer[1] - r.top) / r.height) * crop[3];
        cur[0] = x; cur[1] = y;
        let best = 0.14;
        for (const [lx, ly] of lanterns) {
          const d = Math.hypot(lx - x, (ly - y) * (img.naturalHeight / 3 / img.naturalWidth));
          if (d < best) { best = d; cur[2] = lx; cur[3] = ly; }
        }
      }
      gl.uniform4f(u.uCur, ...cur);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      g.drawImage(c.canvas, 0, c.canvas.height - H, W, H, 0, 0, W, H);
      for (const q of petals) {
        q.x += q.vx * dt; q.y += q.vy * dt;
        if (q.x > W + 4 || q.y > H + 4) Object.assign(q, petal(W, H, false));
        drawPetal(g, q, t);
      }
      if (!canvas.classList.contains("on")) canvas.classList.add("on");
    },
  };

  const load = async () => {
    const c = context();
    if (!c) return;
    img = new Image();
    img.src = `/img/art/${scene}-src.webp`;
    await img.decode();
    const { gl } = c;
    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, gl.LUMINANCE, gl.UNSIGNED_BYTE, img);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    g = canvas.getContext("2d");
    el.appendChild(canvas);
    size();
    new ResizeObserver(size).observe(el);
    items.add(item);
    wake();
  };

  new IntersectionObserver((e) => {
    if (e[0].isIntersecting && !near) { near = true; load().catch((err) => console.warn("art:", scene, err.message)); }
  }, { rootMargin: "240px" }).observe(el);
  new IntersectionObserver((e) => { seen = e[0].isIntersecting; if (seen) wake(); }).observe(el);

  // a few px of depth under the pointer; the UI card above the art counts as the panel too
  const host = el.closest("[data-art-host]") || el.parentElement;
  host.addEventListener("pointermove", (e) => {
    const r = el.getBoundingClientRect();
    aim[0] = ((e.clientX - r.left) / r.width - 0.5) * 0.022;
    aim[1] = ((e.clientY - r.top) / r.height - 0.5) * 0.016;
    pointer = [e.clientX, e.clientY];
  }, { passive: true });
  host.addEventListener("pointerleave", () => { aim[0] = aim[1] = 0; pointer = null; });
}

// ---------------------------------------------------------------- hero: petals cross the ring; a retired key scatters
function hero(stage) {
  const canvas = document.createElement("canvas");
  canvas.className = "petals";
  canvas.setAttribute("aria-hidden", "true");
  stage.appendChild(canvas);
  const g = canvas.getContext("2d");
  let W = 0, H = 0, scale = 1, seen = true, drift = [], burst = [], lastPhase = 0, lastCycle = 0, owed = 0;
  const size = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    [W, H] = fit(canvas, w, h);
    scale = W / w;
    drift = Array.from({ length: 22 }, (_, i) => ({ ...petal(W, H, true), x: rnd(W * 0.38, W), near: i < 7, big: true, c: TINTS[i % 3] }));
  };
  new ResizeObserver(size).observe(stage);
  new IntersectionObserver((e) => { seen = e[0].isIntersecting; if (seen) wake(); }).observe(stage);
  addEventListener("once:key", ({ detail: { x, y, phase, cycle } }) => {
    if (cycle === lastCycle && phase > lastPhase && phase > 0.33 && lastPhase < 0.68) {
      owed += (Math.min(phase, 0.68) - Math.max(lastPhase, 0.33)) * 230;
      for (; owed >= 1 && burst.length < 130; owed--) {
        const a = rnd(0, 6.28), s = rnd(8, 52);
        burst.push({ x: x * scale + rnd(-26, 14), y: y * scale + rnd(-14, 22), vx: Math.cos(a) * s + 14, vy: Math.sin(a) * s - 16, p: rnd(0, 6.28), f: rnd(2, 6), c: TINTS[(Math.random() * 4) | 0], big: true, near: Math.random() < 0.22, life: rnd(1.4, 3.4) });
      }
      owed = Math.min(owed, 1);
      wake();
    }
    lastPhase = phase; lastCycle = cycle;
  });
  items.add({
    visible: () => seen && W > 0,
    draw(t, dt) {
      g.clearRect(0, 0, W, H);
      for (const q of drift) {
        q.x += q.vx * dt; q.y += q.vy * dt;
        if (q.x > W + 4 || q.y > H * 0.86) Object.assign(q, petal(W, H, false), { x: rnd(W * 0.3, W * 0.85), y: rnd(0, H * 0.3), big: true, c: q.c });
        drawPetal(g, q, t);
      }
      burst = burst.filter((q) => (q.life -= dt) > 0);
      for (const q of burst) {
        q.vx *= 0.97; q.vy = q.vy * 0.97 + 22 * dt;
        q.x += q.vx * dt; q.y += q.vy * dt;
        if (q.life > 0.5 || Math.sin(q.life * 40) > 0) drawPetal(g, q, t);
      }
    },
  });
  size();
  wake();
}

if (live) {
  const start = () => {
    for (const el of document.querySelectorAll(".art[data-art]")) panel(el);
    const stage = document.querySelector(".hero .stage");
    if (stage) hero(stage);
  };
  const later = () => (window.requestIdleCallback || ((f) => setTimeout(f, 300)))(start, { timeout: 1500 });
  if (document.readyState === "complete") later(); else addEventListener("load", later);
}
