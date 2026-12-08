// The ring as flat SVG, same geometry and hues as brand/logo/gen.py. Used where WebGL is not worth it.
const NS = "http://www.w3.org/2000/svg";
const HUES = ["#f6c48e", "#fff1e2", "#f3d2da", "#e7a3c0", "#b77ac6", "#8f68c9", "#c89ad0", "#f2b98a"];
const mix = (a, b, t) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");

export function segmentColours(i, lit) {
  if (lit) return ["#ff8a45", "#ffd2a6", "#d63c0c"];
  const t = HUES[i % 8];
  return [mix(t, "#2b1440", 0.24), mix(t, "#ffffff", 0.3), mix(t, "#2b1440", 0.4)];
}

export function octagonRing() {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 400 400");
  svg.setAttribute("aria-hidden", "true");
  const R = [176, 150, 118, 92], C = 200, off = Math.PI / 8;
  const pt = (r, a) => `${(C + r * Math.cos(a)).toFixed(1)},${(C + r * Math.sin(a)).toFixed(1)}`;
  const segs = [];
  for (let i = 0; i < 8; i++) {
    const a0 = off + (i * Math.PI) / 4 - Math.PI / 2 + 0.012, a1 = a0 + Math.PI / 4 - 0.024, am = (a0 + a1) / 2;
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "seg");
    const polys = [[R[0], R[1]], [R[1], R[2]], [R[2], R[3]]].map(([r1, r2]) => {
      const p = document.createElementNS(NS, "polygon");
      p.setAttribute("points", [pt(r1, a0), pt(r1, a1), pt(r2, a1), pt(r2, a0)].join(" "));
      p.setAttribute("stroke", "rgba(255,246,236,.55)");
      p.setAttribute("stroke-width", "1");
      g.appendChild(p);
      return p;
    });
    svg.appendChild(g);
    segs.push({ g, polys, dir: [Math.cos(am), Math.sin(am)] });
  }
  const paint = (i, lit, ash) => {
    const c = ash ? ["#2f2522", "#43342e", "#241c1a"] : segmentColours(i, lit);
    segs[i].polys.forEach((p, k) => p.setAttribute("fill", c[k]));
  };
  /** cycle = keys retired so far, phase 0..1 of the current one (same story as the 3D ring) */
  const set = (cycle, phase) => {
    const k = cycle % 8, next = (k + 1) % 8;
    const burnt = phase > 0.45, turned = phase > 0.72;
    svg.style.transform = `rotate(${-(cycle + Math.max(0, Math.min(1, (phase - 0.6) / 0.25))) * 45}deg)`;
    segs.forEach((s, i) => {
      let d = 0, o = 1;
      const lit = (i === k && !burnt) || (i === next && turned);
      const ash = i === k && burnt && !turned;
      if (i === k) { d = turned ? 0 : 13 + Math.min(phase, 0.3) * 90 + (burnt ? 30 : 0); o = !turned && phase > 0.62 ? 0.25 : 1; }
      if (i === next && turned) d = 13;
      paint(i, lit, ash);
      s.g.style.transform = `translate(${s.dir[0] * d}px, ${s.dir[1] * d}px)`;
      s.g.style.opacity = o;
    });
  };
  set(0, 0);
  return { svg, set };
}
