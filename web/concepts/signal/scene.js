// One request, four stages, one human approval.
// mode "journey": scroll-scrubbed, the camera follows the request.
// mode "hero":    establishing view of the whole pipeline, request loops and always stops at the approval gate.
// Unlit materials + two tiny shaders (glass pane, grid floor). No post-processing.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

const C = { blue: 0x3b82ff, sky: 0x66b2ff, ice: 0xe6eeff, grey: 0x7f8aa3, teal: 0x5fd4c4, amber: 0xffb454, wire: 0x8497ba, fill: 0x0a0f19, bg: 0x05070c };
const css = (n) => '#' + n.toString(16).padStart(6, '0');

const GATES = [
  { x: 0, c: C.sky, n: '01', t: 'Read' },
  { x: 6, c: C.sky, n: '02', t: 'Draft' },
  { x: 12, c: C.sky, n: '03', t: 'Check' },
  { x: 18, c: C.amber, n: '04', t: 'Approve', closed: true },
];
const STOPS = [-5, 0.9, 6.9, 12.9, 16.3];
const STOPS_SENT = [-5, 0.9, 6.9, 12.9, 25];
const STATIONS = [
  { x: -3, name: 'Mail Copilot', kind: 'mail' },
  { x: 3, name: 'Super Agent', kind: 'rack' },
  { x: 9, name: 'Agent Room', kind: 'room' },
  { x: 15, name: 'TaxTidy', kind: 'ledger' },
];
const STATION_Z = -3.4;
const SRC = [
  { x: 0.7, name: 'Your documents', kind: 'docs' },
  { x: 12.7, name: 'Your rules', kind: 'rules' },
];
const SRC_Z = 2.25;

const pz = (x) => 0.9 * Math.sin(x * 0.19);
const ang = (x) => Math.atan(0.9 * 0.19 * Math.cos(x * 0.19));
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const sm = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const along = (stops, p) => {
  const q = Math.min(Math.max(p, 0), 3.9999), i = Math.floor(q);
  return stops[i] + (stops[i + 1] - stops[i]) * sm(0.1, 0.9, q - i);
};

const PANE_VS = `varying vec2 vUv; varying float vD;
void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
const PANE_FS = `uniform vec3 uColor; uniform float uScan; uniform float uPulse; uniform float uClosed; uniform float uAlpha;
varying vec2 vUv; varying float vD;
void main(){
  vec2 d = min(vUv, 1.0 - vUv);
  float edge = 1.0 - smoothstep(0.0, 0.2, min(d.x, d.y * 1.2));
  float a = 0.03 + 0.26 * edge * edge;
  a += exp(-pow((vUv.y - uScan) * 30.0, 2.0)) * uPulse * 0.6 + uPulse * 0.05;
  float bars = smoothstep(0.40, 0.47, abs(fract(vUv.y * 8.0) - 0.5));
  a += uClosed * (0.09 + 0.42 * bars);
  a *= uAlpha * (1.0 - smoothstep(17.0, 40.0, vD));
  gl_FragColor = vec4(uColor * a, a);
}`;
const FLOOR_VS = `varying vec3 vW; varying float vD;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mv = viewMatrix * w; vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
const FLOOR_FS = `uniform vec3 uBase; uniform vec3 uLine; uniform vec3 uFog; varying vec3 vW; varying float vD;
float grid(vec2 p){ vec2 g = abs(fract(p - 0.5) - 0.5) / fwidth(p); return 1.0 - min(min(g.x, g.y), 1.0); }
void main(){
  float g = grid(vW.xz) * 0.3 + grid(vW.xz / 4.0) * 0.55;
  g *= 1.0 - smoothstep(8.0, 34.0, vD);
  vec3 c = mix(uBase, uLine, g);
  c = mix(c, uFog, smoothstep(14.0, 40.0, vD));
  gl_FragColor = vec4(c, 1.0);
}`;

export function createScene({ canvas, labels, stage, phone, mode = 'journey' }) {
  const hero = mode === 'hero';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, phone ? 1.25 : 1.5));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(C.bg, 14, 40);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);

  // ── helpers ──
  const basic = (color, opacity = 1, extra = {}) =>
    new THREE.MeshBasicMaterial({ color, ...extra, transparent: opacity < 1 || !!extra.transparent, opacity });
  const lineMat = (color, opacity = 1) => new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
  const wireBox = (w, h, d, color = C.wire, fill = C.fill, lo = 0.9) => {
    const g = new THREE.Group(), geo = new THREE.BoxGeometry(w, h, d);
    g.add(new THREE.Mesh(geo, basic(fill)));
    g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), lineMat(color, lo)));
    return g;
  };
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.2, 'rgba(255,255,255,.38)'); r.addColorStop(0.5, 'rgba(255,255,255,.09)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const glow = (color, scale, opacity) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    s.scale.setScalar(scale); return s;
  };
  const pool = (color, w, d, opacity) => { // soft light on the floor
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: glowTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.012; return m;
  };
  const ribbon = (x0, x1, width, y) => {
    const pos = [], idx = [], n = Math.ceil((x1 - x0) / 0.25);
    for (let i = 0; i <= n; i++) {
      const x = x0 + (x1 - x0) * i / n, a = ang(x), nx = -Math.sin(a), nz = Math.cos(a);
      pos.push(x + nx * width / 2, y, pz(x) + nz * width / 2, x - nx * width / 2, y, pz(x) - nz * width / 2);
      if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
  };

  // ── base platform (services & engineering) with a faint grid ──
  {
    const geo = new THREE.BoxGeometry(42, 0.4, 12.5);
    const slab = new THREE.Mesh(geo, basic(0x070a11)); slab.position.set(10.5, -0.2, -0.9); scene.add(slab);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), lineMat(0x34415e, 0.9)); e.position.copy(slab.position); scene.add(e);
    const top = new THREE.Mesh(new THREE.PlaneGeometry(42, 12.5), new THREE.ShaderMaterial({
      vertexShader: FLOOR_VS, fragmentShader: FLOOR_FS,
      uniforms: { uBase: { value: new THREE.Color(0x090d17) }, uLine: { value: new THREE.Color(0x4c66a0) }, uFog: { value: new THREE.Color(C.bg) } },
    }));
    top.rotation.x = -Math.PI / 2; top.position.set(10.5, 0.002, -0.9); scene.add(top);
  }

  // ── the path ──
  scene.add(new THREE.Mesh(ribbon(-9.5, 18, 0.05, 0.02), basic(C.sky, 0.9)));
  scene.add(new THREE.Mesh(ribbon(-9.5, 18, 0.8, 0.014), basic(C.blue, 0.07, { blending: THREE.AdditiveBlending, depthWrite: false })));
  const exitMat = basic(C.amber, 0.1);
  scene.add(new THREE.Mesh(ribbon(18, 31, 0.05, 0.02), exitMat));

  // ── gates: glass planes ──
  const paneMat = (color, closed) => new THREE.ShaderMaterial({
    vertexShader: PANE_VS, fragmentShader: PANE_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { uColor: { value: new THREE.Color(color) }, uScan: { value: 0.5 }, uPulse: { value: 0 }, uClosed: { value: closed ? 1 : 0 }, uAlpha: { value: 1 } },
  });
  const GW = 2.7, GH = 3.1;
  const gates = GATES.map((G) => {
    const g = new THREE.Group(); g.position.set(G.x, 0, pz(G.x)); g.rotation.y = -ang(G.x);
    const t = G.closed ? 0.045 : 0.022, fm = basic(G.c, G.closed ? 1 : 0.85);
    for (const s of [-1, 1]) { const post = new THREE.Mesh(new THREE.BoxGeometry(t, GH, t), fm); post.position.set(0, GH / 2, s * GW / 2); g.add(post); }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(t, t, GW + t), fm); lintel.position.y = GH; g.add(lintel);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(t, t, GW + t), fm); sill.position.y = t / 2; g.add(sill);
    g.add(Object.assign(pool(G.c, 5.6, 3.8, G.closed ? 0.34 : 0.3), { renderOrder: 1 }));
    const halo = glow(G.c, 3.6, 0.1); halo.position.y = 1.7; g.add(halo);
    const panes = [], leaves = [];
    if (G.closed) {
      for (const s of [-1, 1]) {
        const leaf = new THREE.Group(); leaf.position.z = s * GW / 2;
        const pane = new THREE.Mesh(new THREE.PlaneGeometry(GW / 2, GH), paneMat(G.c, true));
        pane.rotation.y = Math.PI / 2; pane.position.set(0, GH / 2, -s * GW / 4); leaf.add(pane); panes.push(pane);
        const stile = new THREE.Mesh(new THREE.BoxGeometry(0.03, GH, 0.03), fm); stile.position.set(0, GH / 2, -s * (GW / 2 - 0.02)); leaf.add(stile);
        g.add(leaf); leaves.push(leaf);
      }
      const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, GW * 0.62), fm); bolt.position.y = GH * 0.48; g.add(bolt);
      g.userData.bolt = bolt;
    } else {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(GW, GH), paneMat(G.c, false));
      pane.rotation.y = Math.PI / 2; pane.position.y = GH / 2; g.add(pane); panes.push(pane);
    }
    scene.add(g);
    return { G, g, panes, leaves, halo };
  });

  // ── product stations (behind the path) ──
  for (const S of STATIONS) {
    const g = new THREE.Group(); g.position.set(S.x, 0, pz(S.x) + STATION_Z); g.rotation.y = 0.3;
    const pad = wireBox(1.8, 0.05, 1.8, 0x3a4a6c, 0x0b111d, 0.9); pad.position.y = 0.025; g.add(pad);
    if (S.kind === 'mail') {
      for (let i = 0; i < 3; i++) {
        const env = wireBox(1.0, 0.66, 0.03); env.position.set(-0.12 + i * 0.12, 0.58 + i * 0.15, 0.3 - i * 0.3); g.add(env);
        if (i === 0) env.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.5, 0.33, 0.02), new THREE.Vector3(0, -0.02, 0.02), new THREE.Vector3(0.5, 0.33, 0.02)]), lineMat(C.sky)));
      }
    } else if (S.kind === 'rack') {
      const rack = wireBox(0.9, 1.55, 0.9); rack.position.y = 0.83; g.add(rack);
      for (let i = 0; i < 4; i++) { const slit = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.035), basic(C.sky)); slit.position.set(0, 0.4 + i * 0.31, 0.456); g.add(slit); }
      for (const [dx, dz] of [[-0.74, 0.74], [0.74, 0.74], [-0.74, -0.74], [0.74, -0.74]]) { const a = wireBox(0.2, 0.2, 0.2); a.position.set(dx, 0.15, dz); g.add(a); }
    } else if (S.kind === 'room') {
      const table = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.04, 32), basic(0x101828)); table.position.y = 0.6; g.add(table);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.012, 8, 56), basic(C.wire)); ring.rotation.x = Math.PI / 2; ring.position.y = 0.6; g.add(ring);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.56, 8), basic(C.wire, 0.5)); stem.position.y = 0.32; g.add(stem);
      for (let i = 0; i < 5; i++) {
        const a = i / 5 * Math.PI * 2 + 0.3;
        const seat = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 12), basic(i === 0 ? C.amber : C.sky)); seat.position.set(Math.cos(a) * 0.76, 0.7, Math.sin(a) * 0.76); g.add(seat);
      }
    } else {
      for (let i = 0; i < 4; i++) { const sheet = wireBox(1.1, 0.045, 0.86, C.wire, C.fill, 0.8); sheet.position.set(i * 0.03, 0.11 + i * 0.1, 0); sheet.rotation.y = i * 0.05; g.add(sheet); }
      [0.3, 0.56, 0.42, 0.78].forEach((h, i) => { const bar = wireBox(0.14, h, 0.14, C.sky, 0x101a30); bar.position.set(-0.36 + i * 0.24, 0.46 + h / 2, 0.1); g.add(bar); });
    }
    scene.add(g);
    const spur = new THREE.Mesh(new THREE.PlaneGeometry(0.03, -STATION_Z - 1), basic(C.wire, 0.4)); spur.rotation.x = -Math.PI / 2;
    spur.position.set(S.x, 0.015, pz(S.x) + (STATION_Z + 1) / 2 - 0.02); scene.add(spur);
  }

  // ── the client's own sources (in front of the path): documents feed READ, rules feed CHECK ──
  const srcTop = SRC.map((S) => {
    const g = new THREE.Group(); g.position.set(S.x, 0, pz(S.x) + SRC_Z); g.rotation.y = -0.25;
    if (S.kind === 'docs') {
      for (let i = 0; i < 6; i++) { const d = wireBox(0.86, 0.04, 0.62, C.teal, 0x0a1517, 0.75); d.position.set((i % 2) * 0.05, 0.05 + i * 0.075, (i % 3) * 0.03); d.rotation.y = (i % 2 ? 0.08 : -0.05); g.add(d); }
    } else {
      const slab = wireBox(0.95, 0.62, 0.04, C.teal, 0x0a1517, 0.8); slab.position.set(0, 0.42, 0); slab.rotation.x = -0.35; g.add(slab);
      for (let i = 0; i < 3; i++) { const r = new THREE.Mesh(new THREE.PlaneGeometry(0.6 - i * 0.12, 0.035), basic(C.teal, 0.9)); r.position.set(-0.06 - i * 0.06, 0.16 - i * 0.16, 0.025); slab.add(r); }
    }
    g.add(Object.assign(pool(C.teal, 2.6, 2.6, 0.1), {}));
    scene.add(g);
    return new THREE.Vector3(S.x, 0.55, pz(S.x) + SRC_Z);
  });

  // threads from a source to the card
  const makeThreads = (n) => {
    const SEG = 18, mat = new THREE.LineBasicMaterial({ color: C.teal, transparent: true, opacity: 0, depthWrite: false });
    const geos = [], dots = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEG + 1) * 3), 3));
      const l = new THREE.Line(g, mat); l.frustumCulled = false; scene.add(l); geos.push(g);
    }
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dots, 3));
    const dm = new THREE.PointsMaterial({ color: C.teal, size: 0.09, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    const dp = new THREE.Points(dg, dm); dp.frustumCulled = false; scene.add(dp);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), m = new THREE.Vector3();
    const at = (t, out) => { const u = 1 - t; out.set(u * u * a.x + 2 * u * t * m.x + t * t * b.x, u * u * a.y + 2 * u * t * m.y + t * t * b.y, u * u * a.z + 2 * u * t * m.z + t * t * b.z); return out; };
    const tmp = new THREE.Vector3();
    return (from, targets, alpha, time) => {
      mat.opacity = 0.55 * alpha; dm.opacity = alpha;
      if (alpha < 0.01) return;
      for (let i = 0; i < n; i++) {
        a.copy(from); a.x += (i - (n - 1) / 2) * 0.16; b.copy(targets[i]); m.addVectors(a, b).multiplyScalar(0.5); m.y += 0.9; m.z += 0.5;
        const arr = geos[i].attributes.position.array;
        for (let s = 0; s <= SEG; s++) { at(s / SEG, tmp); arr[s * 3] = tmp.x; arr[s * 3 + 1] = tmp.y; arr[s * 3 + 2] = tmp.z; }
        geos[i].attributes.position.needsUpdate = true;
        at((time * 0.7 + i * 0.27) % 1, tmp); dots[i * 3] = tmp.x; dots[i * 3 + 1] = tmp.y; dots[i * 3 + 2] = tmp.z;
      }
      dg.attributes.position.needsUpdate = true;
    };
  };
  const docThreads = makeThreads(4), ruleThreads = makeThreads(3);

  // ── sparse data particles flowing along the path; they stop at the approval gate ──
  const NP = phone ? 34 : 64, pSeed = [], pArr = new Float32Array(NP * 3);
  { let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < NP; i++) pSeed.push([rnd(), (rnd() - 0.5) * 1.5, 0.08 + rnd() * 0.5, 0.6 + rnd() * 0.7]); }
  const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
  const flow = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: C.sky, size: 0.055, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending }));
  flow.frustumCulled = false; scene.add(flow);

  // ── the request (card) ──
  const card = new THREE.Group(); scene.add(card);
  const cardMats = [];
  const cm = (mat, base = 1) => { mat.transparent = true; mat.userData.base = base; mat.depthWrite = false; cardMats.push(mat); return mat; };
  const Z = 0.02;
  const bodyGeo = new THREE.BoxGeometry(1.6, 1.05, 0.025);
  { const body = new THREE.Mesh(bodyGeo, cm(new THREE.MeshBasicMaterial({ color: 0x0d1524 }), 0.95)); body.renderOrder = 10; card.add(body); }
  const edgeMat = cm(new THREE.LineBasicMaterial({ color: 0x9fc0ff }));
  { const e = new THREE.LineSegments(new THREE.EdgesGeometry(bodyGeo), edgeMat); e.renderOrder = 11; card.add(e); }
  const cardGlow = glow(C.blue, 4.2, 0.26); cardGlow.position.z = -0.1; card.add(cardGlow);
  const quad = (w, h, x, y, color, base = 1, order = 12, z = Z) => {
    const geo = new THREE.PlaneGeometry(w, h); geo.translate(w / 2, 0, 0);
    const m = new THREE.Mesh(geo, cm(new THREE.MeshBasicMaterial({ color }), base)); m.position.set(x, y, z); m.renderOrder = order; card.add(m); return m;
  };
  const row = (x, y, widths, color, out) => { for (const w of widths) { out.push(quad(w, 0.05, x, y, color, 1, 13)); x += w + 0.04; } };
  const flapMat = cm(new THREE.LineBasicMaterial({ color: 0x9fc0ff }));
  { const f = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.8, 0.525, Z), new THREE.Vector3(0, 0.02, Z), new THREE.Vector3(0.8, 0.525, Z)]), flapMat); f.renderOrder = 12; card.add(f); }
  const mail = [];
  row(-0.66, 0.34, [0.22, 0.16, 0.3, 0.12, 0.2], C.grey, mail);
  row(-0.66, 0.22, [0.3, 0.14, 0.24, 0.18], C.grey, mail);
  row(-0.66, 0.10, [0.18, 0.26, 0.14], C.grey, mail);
  const draftBg = quad(1.1, 0.36, -0.68, -0.26, C.blue, 0.2);
  const draftBar = quad(0.025, 0.36, -0.72, -0.26, C.sky, 1);
  const draft = [];
  row(-0.62, -0.18, [0.2, 0.28, 0.14, 0.2], C.ice, draft);
  row(-0.62, -0.32, [0.26, 0.16, 0.22], C.ice, draft);
  const caret = quad(0.02, 0.09, 0, -0.18, C.sky, 1, 14);
  const scan = quad(1.5, 0.018, -0.75, 0, C.teal, 1, 15); scan.material.blending = THREE.AdditiveBlending;
  const tickShape = (size, color, order = 14) => {
    const g = new THREE.Group(), m = cm(new THREE.MeshBasicMaterial({ color }));
    const a = new THREE.Mesh(new THREE.PlaneGeometry(0.5 * size, 0.16 * size), m); a.rotation.z = -Math.PI / 4; a.position.set(-0.28 * size, -0.12 * size, 0); a.renderOrder = order; g.add(a);
    const b = new THREE.Mesh(new THREE.PlaneGeometry(1.0 * size, 0.16 * size), m); b.rotation.z = Math.PI / 3.4; b.position.set(0.17 * size, 0.1 * size, 0); b.renderOrder = order; g.add(b);
    card.add(g); return g;
  };
  const ticks = [tickShape(0.1, C.teal), tickShape(0.1, C.teal)];
  ticks[0].position.set(0.55, -0.18, Z); ticks[1].position.set(0.55, -0.32, Z);
  const badge = tickShape(0.2, C.teal); badge.position.set(0.56, 0.28, Z);
  const seal = new THREE.Mesh(new THREE.RingGeometry(0.085, 0.115, 40), cm(new THREE.MeshBasicMaterial({ color: C.amber })));
  seal.position.set(0.56, 0.28, Z + 0.002); seal.renderOrder = 15; card.add(seal);
  const mailAnchor = [new THREE.Vector3(-0.5, 0.34, Z), new THREE.Vector3(0.0, 0.34, Z), new THREE.Vector3(-0.3, 0.22, Z), new THREE.Vector3(-0.45, 0.1, Z)];
  const ruleAnchor = [new THREE.Vector3(0.6, -0.18, Z), new THREE.Vector3(0.6, -0.32, Z), new THREE.Vector3(0.56, 0.28, Z)];
  const mailW = mailAnchor.map(() => new THREE.Vector3()), ruleW = ruleAnchor.map(() => new THREE.Vector3());

  // ── HTML labels projected from 3D points ──
  const L = [];
  const label = (cls, html, pos, color, far) => {
    const el = document.createElement('span'); el.className = 'l3d ' + cls; el.innerHTML = html;
    if (color) el.style.color = color; el.style.opacity = '0'; labels.appendChild(el);
    const pri = cls.includes('card') ? 0 : cls.includes('gate') ? 1 : cls.includes('src') ? 2 : cls.includes('station') ? 3 : 4;
    const o = { el, pos, shown: -1, tf: '', far: far || [17, 25], hw: 0, pri, d: 0, sx: 0, sy: 0, op: 0 }; L.push(o); return o;
  };
  const wide = hero ? [30, 44] : null;
  const gateLabels = GATES.map((G) => label('l3d--gate' + (G.closed ? ' is-you' : ''), `<b>${G.n}</b> ${G.t}`, new THREE.Vector3(G.x, GH + 0.55, pz(G.x)), null, wide));
  SRC.forEach((S, i) => { if (!hero || i === 0) label('l3d--src', S.name, new THREE.Vector3(S.x, 1.05, pz(S.x) + SRC_Z), css(C.teal), hero ? [20, 30] : [9, 13]); });
  if (!hero) STATIONS.forEach((S) => label('l3d--station', S.name, new THREE.Vector3(S.x, 2.4, pz(S.x) + STATION_Z), null, [10, 15]));
  if (!hero) [-2.5, 6.2, 15.2].forEach((x) => label('l3d--base', 'Services &amp; engineering', new THREE.Vector3(x, 0.02, pz(x) + 4.1)));
  const cardLabel = label('l3d--card', 'Incoming', new THREE.Vector3(), null, wide);
  let cardText = '';

  // ── state ──
  let p = 0, pSm = 0, camX = STOPS[0], cardX = STOPS[0];
  let approved = false, handed = false, since = 0, flyFrom = 0, door = 0, sealAmt = 0, cardAlpha = 1;
  let W = 1, H = 1, running = false, raf = 0, last = 0, time = 0, rendered = false, readyCb = null;
  let px = 0, py = 0, pxS = 0, pyS = 0, loopT = 0;
  const v = new THREE.Vector3(), look = new THREE.Vector3(), col = new THREE.Color(), tmp = new THREE.Color();

  function resize() {
    W = stage.clientWidth || 1; H = stage.clientHeight || 1;
    renderer.setSize(W, H, false);
    const a = W / H; camera.aspect = a;
    const hf = hero ? 29 : 23;
    camera.fov = (hero || a < 1.15) ? Math.min(66, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(hf)) / a))) : (hero ? 36 : 40);
    if (hero && !phone) camera.setViewOffset(W, H, -0.1 * W, -0.03 * H, W, H); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  function update(dt) {
    const k = 1 - Math.exp(-dt * 4.2);
    if (hero) { // self-running loop: arrive → read → draft → check → wait at the gate → next request
      loopT = (loopT + dt) % 17;
      p = loopT < 11 ? loopT / 11 * 4 : 4;
      cardAlpha = Math.min(sm(0, 0.8, loopT), 1 - sm(15.6, 16.8, loopT));
    }
    pSm += (p - pSm) * k;
    const follow = along(STOPS, p);
    camX += (follow - camX) * k;

    door += ((approved ? 1 : 0) - door) * (1 - Math.exp(-dt * (approved ? 3.2 : 6)));
    if (hero) { cardX = along(STOPS, p); }
    else if (approved && !handed) {
      since += dt; sealAmt = sm(0, 0.35, since);
      const f = clamp01((since - 0.55) / 1.5);
      cardX = flyFrom + 13.5 * f * f * f; cardAlpha = 1 - sm(0.7, 1, f);
      if (f >= 1) handed = true;
    } else if (approved) { // already sent: scrolling back replays it, and it leaves through the open gate
      const target = along(STOPS_SENT, p);
      cardX += (target - cardX) * k; sealAmt = sm(15.4, 16.6, cardX);
      cardAlpha += ((1 - sm(17.5, 21.5, cardX)) - cardAlpha) * (1 - Math.exp(-dt * 8));
    } else {
      cardX = camX; sealAmt += (0 - sealAmt) * k; cardAlpha += (1 - cardAlpha) * k;
    }

    // what has been done to the request
    const read = sm(-1.2, 0.9, cardX), dr = sm(4.8, 6.9, cardX), check = sm(10.8, 12.9, cardX);
    card.visible = cardAlpha > 0.01;
    card.position.set(cardX, 1.34 + Math.sin(time * 1.3) * 0.03, pz(cardX));
    card.rotation.set(-0.06, -ang(cardX) - (hero ? 0.75 : 0.62), 0);
    card.updateMatrixWorld();
    flapMat.userData.base = 0.8 * (1 - sm(0, 0.45, read));
    mail.forEach((m, i) => {
      const a = i / mail.length * 0.75, lit = sm(a, a + 0.22, read), flash = lit * (1 - lit) * 4;
      m.material.userData.base = 0.3 + 0.6 * lit;
      m.material.color.set(C.grey).lerp(tmp.set(C.ice), lit).lerp(tmp.set(C.teal), flash * 0.9);
    });
    draftBg.material.userData.base = 0.2 * sm(0, 0.25, dr); draftBar.material.userData.base = sm(0, 0.25, dr);
    let caretX = -0.62, caretY = -0.18;
    draft.forEach((m, i) => {
      const a = 0.15 + i / draft.length * 0.75, on = sm(a, a + 0.1, dr);
      m.scale.x = Math.max(0.001, on); m.material.userData.base = on > 0.01 ? 1 : 0;
      if (on > 0.02) { caretX = m.position.x + m.geometry.parameters.width * on + 0.02; caretY = m.position.y; }
    });
    caret.position.set(caretX, caretY, Z); caret.material.userData.base = dr > 0.05 && dr < 0.97 ? 0.5 + 0.5 * Math.sin(time * 9) : 0;
    scan.position.y = 0.46 - 0.92 * sm(0.05, 0.7, check); scan.material.userData.base = sm(0.02, 0.12, check) * (1 - sm(0.62, 0.74, check));
    ticks.forEach((t, i) => t.scale.setScalar(Math.max(0.001, sm(0.45 + i * 0.13, 0.6 + i * 0.13, check))));
    badge.scale.setScalar(Math.max(0.001, sm(0.78, 1, check) * (1 - sealAmt)));
    seal.scale.setScalar(Math.max(0.001, sealAmt));
    col.set(0x9fc0ff).lerp(tmp.set(C.amber), sealAmt); edgeMat.color.copy(col);
    cardGlow.material.color.set(C.blue).lerp(tmp.set(C.amber), sealAmt * 0.8); cardGlow.material.opacity = 0.26 * cardAlpha;
    for (const m of cardMats) m.opacity = m.userData.base * cardAlpha;

    // retrieval threads: documents while reading, rules while checking
    const readAct = sm(-0.9, -0.2, cardX) * (1 - sm(1.8, 3.2, cardX)) * cardAlpha;
    const checkAct = sm(11.0, 11.7, cardX) * (1 - sm(13.8, 15.0, cardX)) * cardAlpha;
    if (readAct > 0.01) mailAnchor.forEach((a, i) => card.localToWorld(mailW[i].copy(a)));
    if (checkAct > 0.01) ruleAnchor.forEach((a, i) => card.localToWorld(ruleW[i].copy(a)));
    docThreads(srcTop[0], mailW, readAct, time); ruleThreads(srcTop[1], ruleW, checkAct, time);

    // gates
    for (const g of gates) {
      const dx = cardX - g.G.x, near = Math.exp(-dx * dx / 1.6) * cardAlpha;
      for (const pane of g.panes) {
        const u = pane.material.uniforms;
        u.uScan.value = g.G.closed ? 0.5 + 0.45 * Math.sin(time * 0.9) : clamp01(0.5 + dx / 2.6);
        u.uPulse.value = g.G.closed ? 0.25 * (1 - door) : near;
        u.uAlpha.value = g.G.closed ? 1 - door * 0.55 : 1;
      }
      g.halo.material.opacity = 0.08 + 0.14 * near + (g.G.closed ? 0.05 * (1 + Math.sin(time * 1.5)) * (1 - door) : 0);
      for (const leaf of g.leaves) leaf.scale.z = Math.max(0.04, 1 - door * 0.96);
      if (g.g.userData.bolt) g.g.userData.bolt.scale.z = Math.max(0.001, 1 - sm(0, 0.5, door));
    }
    exitMat.opacity = 0.1 + 0.8 * door;

    // data particles
    const end = 17.5 + 13 * sm(0.3, 1, door), span = end + 9.5;
    for (let i = 0; i < NP; i++) {
      const s = pSeed[i], x = -9.5 + ((s[0] + time * 0.035 * s[3]) % 1) * span, a = ang(x);
      pArr[i * 3] = x - Math.sin(a) * s[1]; pArr[i * 3 + 1] = s[2]; pArr[i * 3 + 2] = pz(x) + Math.cos(a) * s[1];
    }
    pGeo.attributes.position.needsUpdate = true;

    // camera
    pxS += (px - pxS) * (1 - Math.exp(-dt * 2.5)); pyS += (py - pyS) * (1 - Math.exp(-dt * 2.5));
    if (hero) {
      const tall = phone, s = 1, dxr = Math.sin(time * 0.11) * 0.9, dyr = Math.sin(time * 0.08 + 1) * 0.25;
      camera.position.set(-6.4 * s + dxr + pxS * 0.7, 2.75 * s + dyr - pyS * 0.35, 6.9 * s);
      look.set(7.4, tall ? 1.15 : 1.5, -0.9);
    } else {
      const wideA = 1 - sm(0, 1, pSm), push = sm(3, 4, pSm), s = W / H < 1.15 ? 1.08 : 1;
      camera.position.set(camX - 5.9 * s + 2.7 * push - 2.8 * wideA + pxS * 0.45, 2.8 * s + 1.7 * wideA - pyS * 0.25, pz(camX) + 5.2 * s - 0.5 * push + 2.4 * wideA);
      look.set(camX + 3.1 - 1.0 * push, 1.6, pz(camX + 3.1) * 0.6 - 0.35);
    }
    camera.lookAt(look);

    // card label
    let text = 'Incoming', you = false;
    if (approved && !hero) { text = cardX > 17 ? '' : cardX > 15.2 || !handed ? 'Approved' : check > 0.6 ? 'Verified' : dr > 0.6 ? 'Drafted' : read > 0.6 ? 'Read' : 'Incoming'; you = text === 'Approved'; }
    else if (cardX > 15.6) { text = 'Awaiting approval'; you = true; }
    else if (check > 0.85) text = 'Verified';
    else if (check > 0.05) text = 'Checking rules';
    else if (dr > 0.9) text = 'Drafted';
    else if (dr > 0.05) text = 'Drafting';
    else if (read > 0.85) text = 'Read';
    else if (read > 0.08) text = 'Retrieving';
    if (text !== cardText) { cardText = text; cardLabel.el.textContent = text; cardLabel.el.classList.toggle('is-you', you); }
    cardLabel.pos.set(cardX, 2.22, pz(cardX));
  }

  const padL = hero && !phone ? 60 : 0;
  const placed = [];
  function project() {
    for (const o of L) {
      v.copy(o.pos).project(camera);
      o.d = camera.position.distanceTo(o.pos);
      o.sx = (v.x * 0.5 + 0.5) * W; o.sy = (-v.y * 0.5 + 0.5) * H;
      if (!o.hw) o.hw = o.el.offsetWidth / 2 || 40;
      let op = (v.z > 1 || Math.abs(v.y) > 1.02) ? 0
        : (1 - sm(o.far[0], o.far[1], o.d)) * sm(2.5, 4.5, o.d) * sm(-6, 26, Math.min(o.sx - o.hw - padL, W - o.sx - o.hw));
      if (o === cardLabel) op = cardText ? Math.min(op, cardAlpha) : 0;
      o.op = op;
    }
    L.sort((m, n) => m.pri - n.pri || m.d - n.d);
    placed.length = 0;
    for (const o of L) {
      let op = o.op;
      if (op > 0.05) {
        const x0 = o.sx - o.hw - 8, x1 = o.sx + o.hw + 8, y0 = o.sy - 17, y1 = o.sy + 17;
        if (placed.some((r) => x0 < r[1] && x1 > r[0] && y0 < r[3] && y1 > r[2])) op = 0; else placed.push([x0, x1, y0, y1]);
      }
      op = Math.round(op * 20) / 20;
      if (op > 0) {
        const tf = `translate(-50%,-50%) translate(${o.sx.toFixed(1)}px,${o.sy.toFixed(1)}px)`;
        if (tf !== o.tf) { o.tf = tf; o.el.style.transform = tf; }
      }
      if (op !== o.shown) { o.shown = op; o.el.style.opacity = op; }
    }
  }

  function frame(now) {
    raf = running ? requestAnimationFrame(frame) : 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now; time += dt;
    update(dt); renderer.render(scene, camera); project();
    if (!rendered) { rendered = true; readyCb && readyCb(); }
  }

  // render only while on screen and the tab is visible
  let onScreen = false;
  const sync = () => {
    const want = onScreen && !document.hidden;
    if (want && !running) { running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
    else if (!want && running) { running = false; cancelAnimationFrame(raf); }
  };
  new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; sync(); }, { rootMargin: '80px' }).observe(stage);
  document.addEventListener('visibilitychange', sync);
  new ResizeObserver(resize).observe(stage);
  resize();
  if (!phone && matchMedia('(pointer: fine)').matches) {
    addEventListener('pointermove', (e) => { px = e.clientX / innerWidth * 2 - 1; py = e.clientY / innerHeight * 2 - 1; }, { passive: true });
  }

  const setGateLabel = () => { gateLabels[3].el.innerHTML = approved ? '<b>04</b> Approved · sent' : '<b>04</b> Approve'; gateLabels[3].hw = 0; };

  return {
    setProgress(np, immediate) { p = np; if (immediate) { pSm = p; camX = along(STOPS, p); } },
    approve(immediate) {
      if (approved) return;
      approved = true; since = 0; flyFrom = cardX; setGateLabel();
      if (immediate) { handed = true; door = 1; cardX = along(STOPS_SENT, p); cardAlpha = 0; }
    },
    reset() { approved = false; handed = false; since = 0; cardAlpha = 0; setGateLabel(); },
    onReady(cb) { rendered ? cb() : (readyCb = cb); },
  };
}
