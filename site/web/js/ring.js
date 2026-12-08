// The crystal ring: 8 keys, real geometry. One function of (cycle, phase) draws the product verb:
// the lit key lifts, burns out (retired), the ring turns one step, a fresh key slides in.
// Used by the hero (scroll + click) and the closing section (hold). Bundled to /vendor/ring.js.
import {
  AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, FrontSide, NeutralToneMapping,
  Group, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, PerspectiveCamera, PlaneGeometry, PMREMGenerator,
  PointLight, Points, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderer,
} from "three";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";

const N = 8, STEP = Math.PI / 4;
// positional hues from brand/logo/gen.py, one step deeper so the lit facets keep their colour after tone mapping
const HUES = ["#f6b878", "#ffe6cc", "#f4c4d2", "#e78bb4", "#b56ac6", "#8456cf", "#c486d4", "#f4ad7c"];
// [ri, rt2, rt1, ro] and the facet profile (r, z). 7 faces front to back.
const PROFILE = [[0.92, 0.05], [1.17, 0.27], [1.50, 0.27], [1.76, 0.05], [1.76, -0.05], [1.50, -0.22], [1.17, -0.22], [0.92, -0.05]];
const GAP = 0.021;
const REST_LIFT = 0.21;

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const span = (t, a, b) => clamp((t - a) / (b - a));
const inOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const out = (t) => 1 - Math.pow(1 - t, 3);
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------- geometry of one key (a mitred wedge of the octagon)
function wedge() {
  const half = STEP / 2;
  // cut lines are offset by GAP towards the segment centre (the segment is modelled around angle 0)
  const end = (side) => {
    const a = side * half, ux = Math.cos(a), uy = Math.sin(a), nx = side * uy, ny = -side * ux;
    return PROFILE.map(([r, z]) => [r * ux + GAP * nx, r * uy + GAP * ny, z]);
  };
  const A = end(-1), B = end(1);
  const pos = [], band = [], shade = [];
  const tri = (p, q, r, b, s1, s2, s3) => { pos.push(...p, ...q, ...r); band.push(b, b, b); shade.push(s1, s2, s3); };
  // bands: 0 inner slope, 1 table, 2 outer slope, 3 girdle, 4 back, 5 cut ends
  const bandOf = [0, 1, 2, 3, 4, 4, 4, 3];
  for (let i = 0; i < PROFILE.length; i++) {
    const j = (i + 1) % PROFILE.length;
    tri(A[i], B[j], B[i], bandOf[i], 0, 1, 1);
    tri(A[i], A[j], B[j], bandOf[i], 0, 0, 1);
  }
  for (const [E, flip] of [[A, false], [B, true]])
    for (let i = 1; i < PROFILE.length - 1; i++) {
      if (flip) tri(E[0], E[i + 1], E[i], 5, 0.2, 0.9, 0.6);
      else tri(E[0], E[i], E[i + 1], 5, 0.2, 0.6, 0.9);
    }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute("color", new BufferAttribute(new Float32Array(pos.length), 3));
  geo.computeVertexNormals(); // non-indexed: flat facets
  // drawn edges: the thin pearl lines of the logo, only on the front facets and the cuts
  const lines = [];
  const seg = (p, q) => lines.push(p[0], p[1], p[2] + 0.002, q[0], q[1], q[2] + 0.002);
  for (const i of [0, 1, 2, 3]) seg(A[i], B[i]);
  for (const E of [A, B]) for (let i = 0; i < 3; i++) seg(E[i], E[i + 1]);
  return { geo, band, shade, lines };
}

const C = (hex) => new Color(hex);
const WHITE = C("#fff8f0"), DEEP = C("#241236"), ASH = C("#2b211e"), ASH_HI = C("#5a4a43");
const EMBER = [C("#8a1a02"), C("#ff6a1c"), C("#ee3f05"), C("#ff8a34"), C("#8f2206"), C("#ff4a10")];
const EMBER_HI = [C("#e03c06"), C("#ffc27a"), C("#ff7418"), C("#ffd09a"), C("#b8300c"), C("#ff8a30")];

/** colours of one key for lit (ember energy 0..1) and ash (0..1) */
function paint(k, lit, ash) {
  const { geo, band, shade } = k.w;
  const col = geo.attributes.color.array;
  const tint = C(HUES[k.hue]);
  // bands: inner slope, table, outer slope, girdle, back, cuts. [shadow end, light end]
  const base = [
    tint.clone().lerp(DEEP, 0.5), tint.clone().lerp(WHITE, 0.08), tint.clone().lerp(DEEP, 0.28),
    tint.clone().lerp(WHITE, 0.2), tint.clone().lerp(DEEP, 0.5), tint.clone().lerp(WHITE, 0.1),
  ];
  const hi = [
    tint.clone().lerp(DEEP, 0.14), tint.clone().lerp(WHITE, 0.62), tint.clone().lerp(WHITE, 0.06),
    WHITE.clone(), tint.clone().lerp(DEEP, 0.25), tint.clone().lerp(WHITE, 0.55),
  ];
  const c = new Color();
  for (let v = 0; v < band.length; v++) {
    const b = band[v], s = shade[v];
    c.copy(base[b]).lerp(hi[b], s);
    if (lit > 0) c.lerp(EMBER[b].clone().lerp(EMBER_HI[b], s), lit);
    if (ash > 0) c.lerp(ASH.clone().lerp(ASH_HI, s * (b === 1 ? 1 : 0.35)), ash);
    col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b;
  }
  geo.attributes.color.needsUpdate = true;
}

// ---------------------------------------------------------------- crystal: physical material plus what glass does inside
function crystal() {
  const mat = new MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.1, metalness: 0.2, ior: 1.7,
    iridescence: 0.9, iridescenceIOR: 1.34, iridescenceThicknessRange: [220, 560],
    clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.05, transparent: true, side: FrontSide,
  });
  const u = { uSelf: { value: 0.26 }, uFire: { value: 1 }, uAlpha: { value: 1 }, uSolid: { value: 0 } };
  mat.userData.u = u;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = "varying vec3 vObj;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vObj = position;");
    sh.fragmentShader = "varying vec3 vObj; uniform float uSelf, uFire, uAlpha, uSolid;\n" + sh.fragmentShader.replace(
      "#include <opaque_fragment>",
      `{
        vec3 V = normalize(vViewPosition);
        float nv = abs(dot(normal, V));
        float fres = pow(1.0 - nv, 2.2);
        vec3 R = reflect(-V, normal);
        vec3 spec = 0.5 + 0.5 * cos(6.2831 * (dot(R, vec3(0.62, 0.71, 0.33)) * 0.9 + length(vObj.xy) * 0.55 + vec3(0.0, 0.34, 0.67)));
        float band = dot(vObj.xy, vec2(0.86, 0.5)) * 4.2 + dot(R, vec3(2.6, -1.9, 0.7)) * 2.0;
        float glint = pow(max(0.0, sin(band)), 18.0) + 0.55 * pow(max(0.0, sin(band * 0.43 + 2.1)), 40.0);
        float depth = smoothstep(-1.0, 1.0, sin(dot(vObj, vec3(5.0, -7.0, 9.0)) + dot(V, vec3(7.0, 5.0, 0.0))));
        outgoingLight += vColor.rgb * uSelf * (0.82 + 0.36 * depth);
        outgoingLight += mix(vColor.rgb, spec, 0.55) * fres * 0.55 * uFire;
        outgoingLight += mix(vec3(1.0, 0.93, 0.86), spec, 0.35) * glint * 0.2 * uFire;
        diffuseColor.a = mix(clamp(0.8 + fres * 0.3 + glint * 0.2, 0.0, 1.0), 0.97, uSolid) * uAlpha;
      }
      #include <opaque_fragment>`);
  };
  return mat;
}

// ---------------------------------------------------------------- studio the crystal reflects
function studio(renderer) {
  const env = new Scene();
  env.background = C("#120b09");
  const card = (hex, power, w, h, x, y, z) => {
    const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: C(hex).multiplyScalar(power), side: DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m);
  };
  card("#ffc489", 4.2, 3.2, 9, -9, 1.5, 3);      // warm window left
  card("#ee8fb4", 3.0, 3.0, 8, 9, -1, 2);        // rose window right
  card("#fff3e4", 5.5, 9, 1.4, -1, 8, 4);        // pearl strip above
  card("#8f68c9", 2.6, 10, 2.5, 1, -8, 2);       // violet floor
  card("#ffd9c4", 1.15, 5, 5, 4.5, 4, 9);         // soft card behind the camera
  card("#f6c48e", 0.9, 12, 2, -2, -2.5, 10);
  card("#ffffff", 7.0, 0.35, 7, 3.5, 2, 8);      // two thin glints
  card("#ffffff", 5.0, 7, 0.25, -3, 3.5, 8);
  card("#b77ac6", 1.4, 4, 4, -5, -4, -6);
  const pm = new PMREMGenerator(renderer);
  const tex = pm.fromScene(env, 0.02).texture;
  pm.dispose();
  return tex;
}

// ---------------------------------------------------------------- the backdrop: page colour + one glow pair + ember spill
const backdropMat = () => new ShaderMaterial({
  depthWrite: false, depthTest: false, toneMapped: false,
  uniforms: {
    uBg: { value: C("#0F0A08") }, uAmber: { value: C("#f0a25a") }, uRose: { value: C("#c2527a") }, uEmber: { value: C("#ff5a1f") },
    uC: { value: new Vector2(0.68, 0.5) }, uR: { value: 0.4 }, uAspect: { value: 1.6 }, uLit: { value: new Vector2(0.75, 0.65) },
    uE: { value: 1 }, uGlow: { value: 1 },
  },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }",
  fragmentShader: `
    uniform vec3 uBg, uAmber, uRose, uEmber; uniform vec2 uC, uLit; uniform float uR, uAspect, uE, uGlow;
    varying vec2 vUv;
    float blob(vec2 p, vec2 c, vec2 r){ vec2 d = (p - c) / r; return exp(-dot(d, d) * 2.2); }
    void main(){
      vec2 p = vec2(vUv.x * uAspect, vUv.y);
      vec2 c = vec2(uC.x * uAspect, uC.y);
      vec3 col = uBg;
      col += uAmber * blob(p, c + vec2(-uR * 1.12, uR * 0.12), vec2(uR * 0.55, uR * 0.85)) * 0.16 * uGlow;
      col += uRose  * blob(p, c + vec2( uR * 1.15, -uR * 0.2), vec2(uR * 0.62, uR * 0.9)) * 0.14 * uGlow;
      col += uAmber * blob(p, c, vec2(uR * 1.5, uR * 1.25)) * 0.022 * uGlow;
      col += uEmber * blob(p, vec2(uLit.x * uAspect, uLit.y), vec2(uR * 0.5)) * 0.16 * uE;
      float floorY = uC.y - uR * 1.22;
      col += mix(uAmber, uRose, smoothstep(c.x - uR, c.x + uR, p.x)) * blob(p, vec2(c.x, floorY), vec2(uR * 0.95, uR * 0.05)) * 0.11 * uGlow;
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    }`,
});

/**
 * @param {HTMLElement} host  element the canvas fills
 * @param {object} o  { place(w,h) -> {cx, cy, d}  ring centre and diameter in css px, still, onProject, tilt }
 */
export function createRing(host, o = {}) {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: !!o.still, alpha: !!o.alpha });
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(dpr);
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  host.appendChild(canvas);

  const scene = new Scene();
  const camera = new PerspectiveCamera(24, 1, 0.1, 60);
  camera.position.set(0, 0, 12);

  const back = new Mesh(new PlaneGeometry(2, 2), backdropMat());
  back.renderOrder = -10; back.frustumCulled = false;
  if (!o.alpha) scene.add(back);

  const key = new DirectionalLight("#ffe3c6", 1.5); key.position.set(-3, 4, 5); scene.add(key);
  const rim = new DirectionalLight("#d28ad0", 1.2); rim.position.set(5, -1, 1.5); scene.add(rim);
  const emberLight = new PointLight("#ff5a1f", 5, 4.5, 1.6); scene.add(emberLight);

  const tilt = new Group(); scene.add(tilt);   // pose + pointer
  const ring = new Group(); tilt.add(ring);    // steps
  const lineMat = new LineMaterial({ color: C("#fff4e8"), linewidth: 1.1, transparent: true, opacity: 0.6, depthWrite: false });

  const keys = [];
  for (let i = 0; i < N; i++) {
    const w = wedge();
    const mat = crystal();
    const mesh = new Mesh(w.geo, mat);
    mesh.renderOrder = 2;
    // back shell: the far facets seen through the near ones
    const inner = new Mesh(w.geo, new MeshBasicMaterial({ vertexColors: true, side: BackSide, transparent: true }));
    inner.renderOrder = 1; inner.scale.set(1, 1, 0.9);
    mesh.add(inner);
    const lg = new LineSegmentsGeometry(); lg.setPositions(w.lines);
    const edges = new LineSegments2(lg, lineMat.clone());
    edges.renderOrder = 3; mesh.add(edges);
    const deep = new LineSegments2(lg, lineMat.clone());
    deep.scale.set(0.99, 1, -0.7); deep.renderOrder = 1; mesh.add(deep);
    const angle = Math.PI / 2 - STEP * (i + 1); // i = 0 sits top right, like the logo
    const holder = new Group(); holder.rotation.z = angle; holder.add(mesh); ring.add(holder);
    keys.push({ w, mesh, mat, inner, deep, edges, holder, angle, hue: i, state: "" });
  }

  // halo: the live key is a light source
  const haloMat = new ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending, toneMapped: false,
    uniforms: { uI: { value: 1 } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "uniform float uI; varying vec2 vUv; void main(){ vec2 d = vUv - 0.5; float r = dot(d, d) * 4.0; float a = (exp(-r * 5.0) * 0.5 + exp(-r * 22.0) * 0.35) * (1.0 - smoothstep(0.7, 1.0, r)); gl_FragColor = vec4(1.0, 0.36, 0.1, a * uI * 0.62); }",
  });
  const halo = new Mesh(new PlaneGeometry(2.7, 2.7), haloMat); halo.renderOrder = 6; scene.add(halo);

  // embers that leave a burning key
  const NP = 90;
  const seeds = new Float32Array(NP * 4);
  for (let i = 0; i < NP * 4; i++) { const h = Math.sin((i + 1) * 12.9898) * 43758.5453; seeds[i] = h - Math.floor(h); }
  const pGeo = new BufferGeometry();
  pGeo.setAttribute("position", new BufferAttribute(new Float32Array(NP * 3), 3));
  pGeo.setAttribute("aSeed", new BufferAttribute(seeds, 4));
  const pMat = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false,
    uniforms: { uT: { value: 0 }, uPx: { value: 1 } },
    vertexShader: `attribute vec4 aSeed; uniform float uT, uPx; varying float vA;
      void main(){ float t = clamp((uT - aSeed.w * 0.35) / 0.65, 0.0, 1.0);
        vec3 p = position + vec3((aSeed.x - 0.5) * 1.0 + t * (aSeed.y - 0.3) * 1.3, (aSeed.y - 0.5) * 0.6 + t * (0.4 + aSeed.z * 1.0), (aSeed.x - 0.5) * 0.5);
        vA = step(0.001, t) * (1.0 - t);
        vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
        gl_PointSize = (4.0 + aSeed.z * 7.0) * uPx * (1.0 - t * 0.55); }`,
    fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
      gl_FragColor = vec4(1.0, 0.45 + 0.3 * vA, 0.18, vA * (1.0 - d * 2.0) * 1.4); }`,
  });
  const sparks = new Points(pGeo, pMat); sparks.frustumCulled = false; tilt.add(sparks);

  // ---------------------------------------------------------------- state
  const S = { cycle: 0, phase: 0, intro: o.still ? 1 : 0, px: 0, py: 0, tx: 0, ty: 0, time: 0 };
  const BASE = { x: -0.34, y: -0.4 };
  let W = 1, H = 1, place = { cx: 0, cy: 0, d: 1 };

  const v = new Vector3();
  function project(obj, local) {
    v.copy(local); obj.localToWorld(v); v.project(camera);
    return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H };
  }

  function pose() {
    const k = ((S.cycle % N) + N) % N, t = S.phase;
    const lift = out(span(t, 0.02, 0.28));
    const burn = inOut(span(t, 0.3, 0.55));
    const exit = inOut(span(t, 0.54, 0.7));
    const turn = inOut(span(t, 0.6, 0.84));
    const ignite = inOut(span(t, 0.72, 0.88));
    const fresh = out(span(t, 0.76, 1));

    ring.rotation.z = (S.cycle + turn) * STEP;

    keys.forEach((key, i) => {
      let r = 0, z = 0, lit = 0, ash = 0, alpha = 1, rx = 0, ry = 0, drop = 0;
      if (i === k) {
        if (t < 0.73) {                // the key that signs
          r = REST_LIFT + lift * 0.1 + exit * 0.3;
          z = lift * 0.72 - exit * 1.9;
          drop = exit * exit * 1.15;
          lit = 1 - burn; ash = burn;
          alpha = 1 - exit;
          rx = lift * 0.32 + exit * 0.9; ry = -lift * 0.3 - exit * 0.7;
        } else {                       // the same mesh returns as a fresh key, in its own colour
          r = (1 - fresh) * 0.5; z = -(1 - fresh) * 2.6;
          alpha = out(span(t, 0.76, 0.93));
          rx = -(1 - fresh) * 0.55;
        }
      } else if (i === (k + 1) % N) {  // next in line
        lit = ignite; r = ignite * REST_LIFT; z = ignite * 0.04;
      }
      // load: keys slide home one after another
      const arrive = out(span(S.intro, i * 0.065, 0.45 + i * 0.065));
      r += (1 - arrive) * 1.5; alpha *= arrive; rx += (1 - arrive) * 0.8;

      const breathe = lit > 0 ? Math.sin(S.time * 1.7) * 0.012 * lit : 0;
      const phi = key.angle + ring.rotation.z; // gravity in the key's own frame
      key.mesh.position.set(r + breathe - Math.sin(phi) * drop, -Math.cos(phi) * drop, z);
      key.mesh.rotation.set(rx, ry, 0);
      const stamp = `${Math.round(lit * 60)}:${Math.round(ash * 60)}`;
      if (key.state !== stamp) { paint(key, lit, ash); key.state = stamp; }
      const u = key.mat.userData.u;
      u.uSelf.value = lerp(lerp(0.36, 1.05, lit), 0.04, ash);
      u.uFire.value = 1 - Math.max(ash * 0.9, lit * 0.6);
      u.uAlpha.value = alpha;
      key.mat.roughness = lerp(0.1, 0.62, ash);
      key.mat.iridescence = 0.9 * (1 - Math.max(ash, lit * 0.8));
      key.mat.envMapIntensity = lerp(lerp(0.95, 0.22, lit), 0.45, ash);
      key.mat.metalness = lerp(0.2, 0.0, lit);
      key.mat.clearcoat = lerp(1, 0.35, lit);
      key.mat.color.setScalar(lerp(lerp(1, 0.42, lit), 0.55, ash));
      u.uSolid.value = ash;
      key.inner.material.opacity = 0.75 * alpha;
      key.inner.material.color.setScalar(lerp(lerp(0.5, 0.95, lit), 0.5, ash));
      key.mesh.visible = alpha > 0.01;
      key.edges.material.opacity = 0.74 * alpha * (1 - ash * 0.72);
      key.deep.material.opacity = 0.2 * alpha * (1 - ash * 0.6);
    });

    // light of the lit key
    const energy = Math.max((1 - burn) * (t < 0.73 ? 1 : 0), ignite) * span(S.intro, 0.5, 1);
    const src = t < 0.66 ? keys[k] : keys[(k + 1) % N];
    ring.updateMatrixWorld(true);
    src.mesh.getWorldPosition(v);
    const dir = v.set(Math.cos(src.angle), Math.sin(src.angle), 0);
    const local = dir.clone().multiplyScalar(1.36 + src.mesh.position.x);
    local.z = src.mesh.position.z * 0.25 + 0.34;
    ring.localToWorld(local);
    emberLight.position.copy(local);
    emberLight.intensity = 1.5 + energy * 3.5;
    halo.position.copy(local); halo.position.z += 0.1;
    haloMat.uniforms.uI.value = energy * (0.93 + Math.sin(S.time * 2.3) * 0.07);

    // sparks start at the burning key
    const burning = t > 0.3 && t < 0.99;
    sparks.visible = burning;
    if (burning) {
      const kk = keys[k];
      const a = kk.angle + (S.cycle + Math.min(turn, 0)) * STEP;
      const rr = 1.36 + REST_LIFT + 0.2;
      sparks.position.set(Math.cos(a) * rr, Math.sin(a) * rr, 1.05);
      pMat.uniforms.uT.value = span(t, 0.32, 0.95);
    }
    return { energy, src, k, burn, exit, turn };
  }

  function frame() {
    if (!W) return;
    S.px += (S.tx - S.px) * 0.09; S.py += (S.ty - S.py) * 0.09;
    tilt.rotation.x = BASE.x + S.py * 0.2 + Math.sin(S.time * 0.45) * 0.018;
    tilt.rotation.y = BASE.y + S.px * 0.3 + Math.sin(S.time * 0.31) * 0.035;
    const p = pose();
    tilt.updateMatrixWorld(true);

    // lit key position in screen space drives the ember spill and the callout
    const src = p.src;
    const mid = new Vector3(1.62, 0.12, 0.16);
    const at = project(src.mesh, mid);
    const u = back.material.uniforms;
    u.uLit.value.set(at.x / W, 1 - at.y / H);
    u.uE.value = p.energy;
    u.uGlow.value = 0.35 + 0.65 * S.intro;
    renderer.render(scene, camera);
    o.onProject?.({ at, w: W, h: H, phase: S.phase, cycle: S.cycle, centre: place });
  }

  function resize() {
    W = host.clientWidth; H = host.clientHeight;
    if (!W || !H) return;
    place = o.place ? o.place(W, H) : { cx: W / 2, cy: H / 2, d: Math.min(W, H) * 0.8 };
    renderer.setSize(W, H, false);
    canvas.style.width = W + "px"; canvas.style.height = H + "px";
    camera.aspect = W / H;
    // distance so that the ring (diameter about 3.6) covers `d` css px, then shift the frustum so it sits at (cx, cy)
    const visibleH = 3.62 * (H / place.d);
    camera.position.z = visibleH / (2 * Math.tan((camera.fov * Math.PI) / 360));
    camera.setViewOffset(W, H, W / 2 - place.cx, H / 2 - place.cy, W, H);
    camera.updateProjectionMatrix();
    lineMat.resolution.set(W, H);
    for (const k of keys) {
      for (const m of [k.edges.material, k.deep.material]) m.resolution.set(W, H);
      k.edges.material.linewidth = place.d > 480 ? 1.3 : 0.9; k.deep.material.linewidth = 0.8;
    }
    pMat.uniforms.uPx.value = dpr * (place.d / 600);
    const u = back.material.uniforms;
    u.uAspect.value = W / H;
    u.uC.value.set(place.cx / W, 1 - place.cy / H);
    u.uR.value = place.d / 2 / H;
    dirty = true; kick();
  }

  // ---------------------------------------------------------------- render on demand: 30 fps idle, full rate while the hand or scroll moves
  let dirty = true, running = false, visible = true, lastDraw = 0, lastInput = performance.now(), prev = performance.now(), slow = 0;
  let anim = null, ready = false;
  const moving = () => dirty || anim || S.intro < 1 || Math.abs(S.tx - S.px) + Math.abs(S.ty - S.py) > 0.002;
  function loop(now) {
    if (!visible || document.hidden) { running = false; return; }
    const idle = !moving();
    if (idle && now - lastInput > 20000) { running = false; return; }  // sleep after 20 s of nothing
    requestAnimationFrame(loop);
    if (idle && now - lastDraw < 32) return;
    const dt = Math.min(0.05, (now - prev) / 1000); prev = now; lastDraw = now;
    S.time += dt;
    if (S.intro < 1) S.intro = Math.min(1, S.intro + dt / 1.5);
    anim?.(now);
    dirty = false;
    const t0 = performance.now();
    frame();
    // drop resolution when frames are expensive
    if (performance.now() - t0 > 20) { if (++slow > 20 && dpr > 1) { dpr = 1; renderer.setPixelRatio(1); slow = 0; resize(); } } else slow = Math.max(0, slow - 1);
  }
  function kick() {
    lastInput = performance.now();
    if (ready && !running && visible && !document.hidden && !o.still) { running = true; prev = performance.now(); requestAnimationFrame(loop); }
  }

  const io = new IntersectionObserver((e) => { visible = e[0].isIntersecting; if (visible) { dirty = true; kick(); } }, { rootMargin: "-1px" });
  io.observe(host);
  document.addEventListener("visibilitychange", () => !document.hidden && kick());
  new ResizeObserver(resize).observe(host);
  if (o.tilt !== false && matchMedia("(pointer: fine)").matches && !o.still) {
    addEventListener("pointermove", (e) => {
      if (!visible) return;
      S.tx = (e.clientX / innerWidth) * 2 - 1; S.ty = (e.clientY / innerHeight) * 2 - 1; kick();
    }, { passive: true });
  }
  resize();

  // the reflections and the shaders are built in separate tasks (and compiled off the main thread where the GPU
  // allows it), so loading the ring never blocks input for long
  const tick = () => new Promise((r) => setTimeout(r));
  const warm = async () => {
    await tick(); scene.environment = studio(renderer);
    await tick(); await renderer.compileAsync(scene, camera).catch(() => {});
    ready = true; dirty = true; kick();
  };

  const api = {
    canvas,
    /** continuous position in the story: cycle (int) + phase 0..1 */
    set(cycle, phase) {
      if (cycle === S.cycle && Math.abs(phase - S.phase) < 1e-4) return;
      S.cycle = cycle; S.phase = phase; dirty = true; kick();
    },
    get state() { return { cycle: S.cycle, phase: S.phase }; },
    wake: kick,
    renderNow() { frame(); },
    pose(x, y) { BASE.x = x; BASE.y = y; dirty = true; kick(); },
  };
  if (o.still) { scene.environment = studio(renderer); S.cycle = o.still.cycle || 0; S.phase = o.still.phase || 0; frame(); }
  api.ready = o.still ? Promise.resolve() : warm();
  return api;
}
