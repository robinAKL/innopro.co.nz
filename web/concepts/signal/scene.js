// INNOPRO "signal": an AI system with the INNOPRO mark at its core, and a gold seal only a person opens.
// mode "hero":    the whole system. Streams flow in from four products and the client's documents, pass
//                 through the gold mark, leave as one ordered stream and hold in front of the seal.
// mode "journey": scroll-scrubbed. One request passes three ring portals (read, draft, check) and stops at the seal.
// Lines + points + a few meshes. No post-processing.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

const C = { blue: 0x3b82ff, sky: 0x66b2ff, ice: 0xe6eeff, grey: 0x7f8aa3, teal: 0x5fd4c4, gold: 0xd6b574, goldHi: 0xe9d3a0, goldLo: 0xa7813d, bg: 0x05070c };
const css = (n) => '#' + n.toString(16).padStart(6, '0');

const GATES = [
  { x: 0, n: '01', t: 'Read' },
  { x: 6, n: '02', t: 'Draft' },
  { x: 12, n: '03', t: 'Check' },
];
const SEAL_X = 18;
const STOPS = [-5, 0.9, 6.9, 12.9, 15.9];
const STOPS_SENT = [-5, 0.9, 6.9, 12.9, 25];
const STATIONS = [
  { x: -3, name: 'Mail Copilot', kind: 'mail' },
  { x: 3, name: 'Super Agent', kind: 'super' },
  { x: 9, name: 'Agent Room', kind: 'room' },
  { x: 15, name: 'TaxTidy', kind: 'tax' },
];
const STATION_Z = -3.3;
const SRC = [
  { x: 0.7, name: 'Your documents', n: 9 },
  { x: 12.7, name: 'Your rules', n: 4, ordered: true },
];
const SRC_Z = 2.25;
const POLYS = [ // the five parallelograms of innopro-mark.svg
  [8, -265, 226, -140, 226, -10, 8, -135],
  [-228, -125, -112, -192, -112, 48, -228, -19],
  [-92, -115.6, 92, -9.4, 92, 115.6, -92, 9.4],
  [228, 125, 112, 192, 112, -48, 228, 19],
  [-8, 265, -226, 140, -226, 10, -8, 135],
];
const TICK = [[-0.374, 0.066], [-0.121, -0.187], [0.413, 0.365], [0.507, 0.275], [-0.119, -0.373], [-0.466, -0.026]];

const pz = (x) => 0.9 * Math.sin(x * 0.19);
const ang = (x) => Math.atan(0.9 * 0.19 * Math.cos(x * 0.19));
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const sm = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const along = (stops, p) => {
  const q = Math.min(Math.max(p, 0), 3.9999), i = Math.floor(q);
  return stops[i] + (stops[i + 1] - stops[i]) * sm(0.1, 0.9, q - i);
};

const UV_VS = `varying vec2 vUv; varying float vD;
void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
// a ring portal: a halo of light around a thin ring, a faint film inside, a ripple when work passes through
const HALO_FS = `uniform vec3 uColor; uniform float uPulse; uniform float uRip; varying vec2 vUv; varying float vD;
void main(){
  float r = length(vUv - 0.5) * 3.0;
  float ring = exp(-pow((r - 1.0) * 9.0, 2.0)) * 0.34 + exp(-pow((r - 1.0) * 2.6, 2.0)) * 0.07;
  float inside = 1.0 - smoothstep(0.9, 1.0, r);
  float film = inside * (0.022 + uPulse * 0.06);
  float rip = exp(-pow((r - uRip) * 9.0, 2.0)) * uPulse * 0.45 * inside;
  float a = (ring * (1.0 + uPulse * 1.6) + film + rip) * (1.0 - smoothstep(17.0, 40.0, vD));
  gl_FragColor = vec4(uColor * a, a);
}`;
// the seal: a solid gold disc that closes the ring; it dissolves outward from the centre when a person approves
const SEAL_FS = `uniform float uOpen; uniform float uTime; varying vec2 vUv; varying float vD;
void main(){
  vec2 p = (vUv - 0.5) * 2.0; float r = length(p);
  float hole = uOpen * 1.3;
  float vis = smoothstep(hole - 0.22, hole, r);
  float sheen = 0.5 + 0.5 * sin(dot(p, vec2(0.7, 0.7)) * 1.5 + 0.7 + sin(uTime * 0.45) * 0.6);
  vec3 lo = vec3(0.60, 0.46, 0.21), mid = vec3(0.839, 0.710, 0.455), hi = vec3(0.925, 0.84, 0.65);
  vec3 c = mix(lo, mid, smoothstep(0.0, 0.55, sheen)); c = mix(c, hi, smoothstep(0.55, 1.0, sheen));
  c *= 0.84 + 0.16 * (1.0 - r);
  c = mix(c, lo * 0.62, smoothstep(0.014, 0.0, abs(r - 0.86)) * 0.85);
  c *= 0.93 + 0.07 * sin(uTime * 1.3);
  c += vec3(1.0, 0.95, 0.8) * exp(-pow((r - hole) * 8.0, 2.0)) * uOpen * (1.0 - uOpen) * 4.0;
  float a = vis * 0.97 * (1.0 - smoothstep(22.0, 46.0, vD));
  gl_FragColor = vec4(c * a, a);
}`;

export function createScene({ canvas, labels, stage, phone, mode = 'journey' }) {
  const hero = mode === 'hero';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, phone ? 1.25 : 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; // only the gold reacts to it; everything else is unlit and opts out
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(C.bg, hero ? 12.5 : 14, hero ? 27 : 40);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);

  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, jit = (k) => (rnd() - 0.5) * 2 * k;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  // ── a small baked studio, so the gold has something to reflect ──
  {
    const env = new THREE.Scene();
    const panel = (color, k, w, h, pos, rot) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide }));
      m.position.set(...pos); m.rotation.set(...rot); env.add(m);
    };
    panel(0xfff3d6, 6, 5, 5, [0, 6, -3], [Math.PI / 2.5, 0, 0]);
    panel(0xe9d3a0, 4, 12, 1.4, [-6, 1.2, 0], [0, Math.PI / 2, 0]);
    panel(0xd6b574, 3.5, 12, 1.2, [-6, -1.4, 0], [0, Math.PI / 2, 0]);
    panel(0xffffff, 3.5, 12, 2, [7, 0.6, 0], [0, -Math.PI / 2, 0]);
    panel(0xf3d9a4, 1.1, 7, 5, [0, 1, 8], [0, Math.PI, 0]);
    panel(0x3b82ff, 3, 9, 2.5, [2, -5, 4], [-Math.PI / 2.4, 0, 0]);
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(env, 0.04).texture; pm.dispose();
  }
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xcfa862, metalness: 0.95, roughness: 0.32, envMapIntensity: 1.45, emissive: 0x1c1408 });

  // ── helpers ──
  const basic = (color, opacity = 1, extra = {}) =>
    new THREE.MeshBasicMaterial({ color, toneMapped: false, ...extra, transparent: opacity < 1 || !!extra.transparent, opacity });
  const lineMat = (color, opacity = 1) => new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity, toneMapped: false });
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.2, 'rgba(255,255,255,.38)'); r.addColorStop(0.5, 'rgba(255,255,255,.09)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const glow = (color, scale, opacity) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, toneMapped: false, fog: false }));
    s.scale.setScalar(scale); return s;
  };
  const pool = (color, w, d, opacity) => { // soft light on the ground
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: glowTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.012; return m;
  };
  const premul = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };

  // the mark, extruded
  const buildMark = () => {
    const k = 1 / 265;
    const shapes = POLYS.map((p) => {
      const s = new THREE.Shape(); s.moveTo(p[0] * k, -p[1] * k);
      for (let i = 2; i < p.length; i += 2) s.lineTo(p[i] * k, -p[i + 1] * k);
      s.closePath(); return s;
    });
    const geo = new THREE.ExtrudeGeometry(shapes, { depth: 0.34, bevelEnabled: true, bevelThickness: 0.055, bevelSize: 0.028, bevelSegments: 3, curveSegments: 1 });
    geo.center(); geo.computeVertexNormals();
    return new THREE.Mesh(geo, goldMat);
  };

  // the seal: gold ring, solid disc, engraved check
  const buildSeal = (R) => {
    const g = new THREE.Group();
    const halo = glow(C.gold, R * 5.2, 0.2); g.add(halo);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R, R * 0.05, 14, 96), goldMat); g.add(ring);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(R * 0.97, 72), new THREE.ShaderMaterial({ vertexShader: UV_VS, fragmentShader: SEAL_FS, ...premul, uniforms: { uOpen: { value: 0 }, uTime: { value: 0 } } }));
    disc.renderOrder = 6; g.add(disc);
    const shape = new THREE.Shape(); TICK.forEach((p, i) => (i ? shape.lineTo(p[0], p[1]) : shape.moveTo(p[0], p[1]))); shape.closePath();
    const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape), basic(0xfff4d8, 0, { transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    fill.scale.setScalar(R * 0.92); fill.position.z = 0.012; fill.renderOrder = 8; g.add(fill);
    const outMat = new THREE.LineBasicMaterial({ color: 0x4a3612, transparent: true, depthWrite: false, toneMapped: false });
    const pts = TICK.map((p) => V(p[0], p[1], 0));
    for (const k of [1, 0.965]) { // two passes, so the engraved line reads at small sizes
      const o = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), outMat);
      o.scale.setScalar(R * 0.92 * k); o.position.set((1 - k) * -0.02 * R, (1 - k) * -0.02 * R, 0.01); o.renderOrder = 7; g.add(o);
    }
    return {
      g,
      set(open, fillAmt, pulse, time, dim = 1) {
        disc.material.uniforms.uOpen.value = open; disc.material.uniforms.uTime.value = time; disc.visible = open < 0.995;
        fill.material.opacity = fillAmt * (1 - sm(0.25, 0.8, open)); fill.visible = fill.material.opacity > 0.01;
        outMat.opacity = 1 - sm(0.1, 0.6, open);
        ring.scale.setScalar(1 + 0.07 * pulse);
        halo.material.opacity = (0.16 + 0.05 * Math.sin(time * 1.3) + 0.3 * pulse + 0.06 * open) * dim;
      },
    };
  };

  // product nodes: small orbital glyphs of light
  const spinners = [];
  const buildNode = (kind, s = 1) => {
    const g = new THREE.Group(), tilt = new THREE.Group(); g.add(tilt);
    g.add(glow(C.blue, 1.9 * s, 0.5));
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.065 * s, 16, 12), basic(C.ice)); g.add(core);
    const ring = (r, op = 0.9, col = C.sky) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r * s, 0.0065 * s, 6, 72), basic(col, op)); tilt.add(m); return m; };
    const dot = (a, r, col = C.sky, size = 0.034) => { const m = new THREE.Mesh(new THREE.SphereGeometry(size * s, 12, 10), basic(col)); m.position.set(Math.cos(a) * r * s, Math.sin(a) * r * s, 0); tilt.add(m); };
    if (kind === 'super') { ring(0.3); for (let i = 0; i < 4; i++) dot(i / 4 * Math.PI * 2 + 0.4, 0.3); }
    else if (kind === 'room') { ring(0.3); ring(0.17, 0.45); for (let i = 0; i < 3; i++) dot(i / 4 * Math.PI * 2 + 1.1, 0.3); dot(3 / 4 * Math.PI * 2 + 1.1, 0.3, C.gold, 0.04); }
    else if (kind === 'mail') { ring(0.3); const r2 = ring(0.3, 0.55); r2.rotation.x = 1.15; dot(0.5, 0.3); }
    else { ring(0.3); ring(0.21, 0.6); ring(0.12, 0.4); dot(2.2, 0.21); }
    tilt.rotation.set(-0.35, 0.3, 0);
    spinners.push({ o: tilt, v: 0.12 + rnd() * 0.1, ph: rnd() * 6 });
    return g;
  };

  // a small constellation: the client's own documents or rules
  const buildCluster = (n, ordered, s = 1) => {
    const g = new THREE.Group(), P = [];
    for (let i = 0; i < n; i++) P.push(ordered ? V(jit(0.03), (i - (n - 1) / 2) * 0.24, 0) : V(jit(0.42), jit(0.3), jit(0.3)));
    const seg = [];
    for (let i = 1; i < n; i++) { const j = ordered ? i - 1 : Math.floor(rnd() * i); seg.push(P[i], P[j]); }
    const ls = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg), lineMat(C.teal, 0.32)); g.add(ls);
    const pts = new THREE.Points(new THREE.BufferGeometry().setFromPoints(P), new THREE.PointsMaterial({ map: glowTex, color: C.teal, size: 0.2, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })); g.add(pts);
    g.add(glow(C.teal, 1.8, 0.22));
    g.scale.setScalar(s);
    return g;
  };

  // streams: fine lines with light travelling along them
  const streams = [], pulses = [];
  const streamMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const tc = new THREE.Color();
  const addStream = (pts, color, a0 = 0.08, a1 = 0.75, seg = 40) => {
    const P = new THREE.CatmullRomCurve3(pts).getSpacedPoints(seg);
    const pos = new Float32Array((seg + 1) * 3), col = new Float32Array((seg + 1) * 3);
    tc.set(color);
    P.forEach((q, i) => { const b = a0 + (a1 - a0) * i / seg; pos.set([q.x, q.y, q.z], i * 3); col.set([tc.r * b, tc.g * b, tc.b * b], i * 3); });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const l = new THREE.Line(g, streamMat); l.frustumCulled = false; scene.add(l);
    streams.push({ pos, seg }); return streams.length - 1;
  };
  const addPulse = (si, u, v, color, k = 1, fn = null, i = 0) => pulses.push({ si, u, v, c: new THREE.Color(color), k, fn, i, t: 0, b: 0 });
  let pulseGeo = null;
  const finishPulses = (size) => {
    pulseGeo = new THREE.BufferGeometry();
    pulseGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pulses.length * 3), 3));
    pulseGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pulses.length * 3), 3));
    const p = new THREE.Points(pulseGeo, new THREE.PointsMaterial({ map: glowTex, size, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    p.frustumCulled = false; scene.add(p);
  };
  const samp = (si, t, out) => {
    const S = streams[si], f = clamp01(t) * S.seg, i = Math.min(S.seg - 1, Math.floor(f)), r = f - i, a = S.pos, k = i * 3;
    return out.set(a[k] + (a[k + 3] - a[k]) * r, a[k + 1] + (a[k + 4] - a[k + 1]) * r, a[k + 2] + (a[k + 5] - a[k + 2]) * r);
  };
  const v = new THREE.Vector3();
  const updatePulses = (time) => {
    if (!pulseGeo) return;
    const pa = pulseGeo.attributes.position.array, ca = pulseGeo.attributes.color.array;
    for (let i = 0; i < pulses.length; i++) {
      const q = pulses[i]; q.t = (q.u + time * q.v) % 1; q.b = Math.sqrt(Math.sin(Math.PI * q.t));
      if (q.fn) q.fn(q, time);
      samp(q.si, q.t, v); pa[i * 3] = v.x; pa[i * 3 + 1] = v.y; pa[i * 3 + 2] = v.z;
      const b = q.b * q.k; ca[i * 3] = q.c.r * b; ca[i * 3 + 1] = q.c.g * b; ca[i * 3 + 2] = q.c.b * b;
    }
    pulseGeo.attributes.position.needsUpdate = true; pulseGeo.attributes.color.needsUpdate = true;
  };

  // depth: sparse drifting points
  const addDust = (n, cx, cy, cz, sx, sy, sz, size) => {
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos.set([cx + jit(sx), cy + jit(sy), cz + jit(sz)], i * 3);
      tc.set(rnd() < 0.12 ? C.gold : rnd() < 0.5 ? C.sky : C.blue); const b = 0.25 + rnd() * 0.6; col.set([tc.r * b, tc.g * b, tc.b * b], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTex, size, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    p.frustumCulled = false; scene.add(p); return p;
  };

  // ── HTML labels projected from 3D points ──
  const L = [];
  const label = (cls, html, pos, color, far) => {
    const el = document.createElement('span'); el.className = 'l3d ' + cls; el.innerHTML = html;
    if (color) el.style.color = color; el.style.opacity = '0'; labels.appendChild(el);
    const pri = cls.includes('card') ? 0 : cls.includes('gate') ? 1 : cls.includes('src') ? 2 : 3;
    const o = { el, pos, shown: -1, tf: '', far: far || [17, 25], hw: 0, pri, d: 0, sx: 0, sy: 0, op: 0 }; L.push(o); return o;
  };

  // ── shared state ──
  let p = 0, pSm = 0, camX = STOPS[0], cardX = STOPS[0];
  let approved = false, handed = false, since = 0, flyFrom = 0, door = 0, sealAmt = 0, cardAlpha = 1;
  let W = 1, H = 1, running = false, raf = 0, last = 0, time = 0, rendered = false, readyCb = null;
  let px = 0, py = 0, pxS = 0, pyS = 0;
  const look = new THREE.Vector3(), col = new THREE.Color(), tmp = new THREE.Color();
  let update = () => {}, cardLabel = null, cardText = '', sealLabel = null;

  if (hero) {
    // ═════════ HERO: the whole system ═════════
    const CAM_D = 12.4;
    const core = new THREE.Group(); scene.add(core);
    const mark = buildMark(); mark.scale.setScalar(1.55); core.add(mark);
    const g1 = glow(C.gold, 6.5, 0.26); g1.position.z = -1.2; scene.add(g1);
    const g2 = glow(C.blue, 13, 0.2); g2.position.set(-0.6, 0, -2.5); scene.add(g2);
    const ground = pool(C.blue, 17, 9, 0.12); ground.position.set(0.4, -3.9, 0); scene.add(ground);

    // two faint orbits, so the core reads as the centre of a system
    const orbits = [[2.55, 0.3, C.sky, [1.25, 0.2, 0.3]], [3.3, 0.16, C.gold, [1.05, -0.35, -0.2]]].map(([r, op, c, rot]) => {
      const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.006, 6, 160), basic(c, op, { blending: THREE.AdditiveBlending, depthWrite: false }));
      m.rotation.set(...rot); scene.add(m); return m;
    });

    const NODES = [
      { name: 'Agent Room', kind: 'room', p: [-0.3, 3.3, -2.0] },
      { name: 'Super Agent', kind: 'super', p: [-2.75, 2.65, -0.4] },
      { name: 'TaxTidy', kind: 'tax', p: [2.65, 2.55, -1.6] },
      { name: 'Mail Copilot', kind: 'mail', p: [-2.75, -2.85, -0.8] },
    ];
    const DOCS = [-0.2, -3.05, -0.9];
    const feed = (P, color, n, pulsesPer, dy) => {
      for (let i = 0; i < n; i++) {
        const a = V(P[0] + jit(0.1), P[1] + jit(0.1), P[2] + jit(0.1));
        const e = V(Math.sign(P[0]) * 0.2 + jit(0.5), jit(0.7) + Math.sign(P[1]) * 0.25, -0.32);
        const m = a.clone().lerp(e, 0.5).add(V(jit(0.5), jit(0.5) + dy, jit(0.6)));
        const si = addStream([a, m, e], color, 0.1, 0.8);
        for (let k = 0; k < pulsesPer; k++) addPulse(si, rnd(), 0.1 + rnd() * 0.09, i % 2 ? C.ice : color, 0.6);
      }
    };
    const nLines = phone ? 5 : 7;
    for (const N of NODES) {
      const g = buildNode(N.kind, 1.15); g.position.set(...N.p); scene.add(g);
      feed(N.p, C.sky, nLines, 2, 0);
      label('l3d--station', N.name, V(N.p[0], N.p[1] + 0.62, N.p[2]), null, [30, 44]);
    }
    { const g = buildCluster(11, false, 1.5); g.position.set(...DOCS); scene.add(g); spinners.push({ o: g, v: 0.1, ph: 1, y: true });
      feed(DOCS, C.teal, nLines - 1, 2, 0);
      label('l3d--src', 'Your documents', V(DOCS[0] + 0.1, DOCS[1] - 0.72, DOCS[2]), css(C.teal), [30, 44]); }

    // one ordered stream out of the core, to the seal
    const SEAL_P = V(3.25, -1.95, 0.4), OUT0 = V(1.1, -0.62, 0.12);
    const END = SEAL_P.clone().add(OUT0.clone().sub(SEAL_P).normalize().multiplyScalar(0.8));
    const outMain = addStream([OUT0, OUT0.clone().lerp(END, 0.5).add(V(0.08, 0.08, 0.1)), END], C.ice, 0.6, 1, 48);
    for (const s of [-1, 1]) {
      const pts = []; for (let i = 0; i <= 8; i++) { const t = i / 8, q = OUT0.clone().lerp(END, t); q.y += Math.sin(t * Math.PI * 3) * 0.07 * s * (1 - t); q.z += Math.cos(t * Math.PI * 3) * 0.07 * s * (1 - t); pts.push(q); }
      addStream(pts, C.sky, 0.3, 0.5, 48);
    }
    addStream([SEAL_P.clone().add(V(0.45, -0.25, -0.4)), V(4.9, -2.7, -1.2), V(7.5, -3.6, -3)], C.gold, 0.24, 0.0, 24); // where it goes once approved
    const HOLD = 0.97; // the stream stops short of the seal
    const travel = (q) => { const t = q.t; q.t = HOLD * (1 - Math.pow(1 - t, 2.4)); q.b = Math.min(1, t * 8) * (1 - sm(0.62, 0.95, t)); };
    for (let i = 0; i < 8; i++) addPulse(outMain, i / 8, 0.085, C.ice, 1.15, travel);
    const parked = (q, time) => { q.t = q.u; q.b = 0.62 + 0.38 * Math.sin(time * 2.1 - q.i * 0.85); };
    for (let i = 0; i < 6; i++) addPulse(outMain, HOLD - i * 0.075, 0, i === 0 ? C.goldHi : C.ice, 1.25, parked, i);
    finishPulses(phone ? 0.3 : 0.26);

    const seal = buildSeal(0.76); seal.g.position.copy(SEAL_P); seal.g.rotation.set(0.18, -0.6, 0); scene.add(seal.g);
    sealLabel = label('l3d--gate is-you', 'Awaiting approval', V(SEAL_P.x, SEAL_P.y - 1.3, SEAL_P.z), null, [30, 44]);

    const dust = addDust(phone ? 110 : 220, 0.4, 0, -1.5, 7.5, 4.6, 5.5, 0.075);

    update = (dt) => {
      pxS += (px - pxS) * (1 - Math.exp(-dt * 2.2)); pyS += (py - pyS) * (1 - Math.exp(-dt * 2.2));
      core.rotation.set(Math.sin(time * 0.19 + 1) * 0.09 - pyS * 0.06, Math.sin(time * 0.23) * 0.3 - 0.08 + pxS * 0.14, Math.sin(time * 0.13) * 0.03);
      core.position.y = Math.sin(time * 0.55) * 0.07;
      g1.material.opacity = 0.24 + 0.05 * Math.sin(time * 0.9);
      orbits[0].rotation.z = time * 0.05; orbits[1].rotation.z = -time * 0.035;
      for (const s of spinners) { if (s.y) s.o.rotation.y = time * s.v; else s.o.rotation.z = time * s.v + s.ph; }
      dust.rotation.y = Math.sin(time * 0.05) * 0.08;
      seal.set(0, 0, 0, time);
      updatePulses(time);
      camera.position.set(0.3 + Math.sin(time * 0.1) * 0.5 + pxS * 0.55, 0.3 + Math.sin(time * 0.08 + 1) * 0.2 - pyS * 0.3, CAM_D);
      look.set(0.3, 0, 0); camera.lookAt(look);
    };
    var fit = (a) => THREE.MathUtils.radToDeg(2 * Math.atan(Math.max(4.75, 5.1 / a) / CAM_D));
  } else {
    // ═════════ JOURNEY: one request through the pipeline ═════════
    const RR = 1.55, RY = 1.66;
    const ribbon = (x0, x1, width, y) => {
      const pos = [], idx = [], n = Math.ceil((x1 - x0) / 0.25);
      for (let i = 0; i <= n; i++) {
        const x = x0 + (x1 - x0) * i / n, a = ang(x), nx = -Math.sin(a), nz = Math.cos(a);
        pos.push(x + nx * width / 2, y, pz(x) + nz * width / 2, x - nx * width / 2, y, pz(x) - nz * width / 2);
        if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
    };
    // the path: a curved line of light on soft ground glow
    scene.add(new THREE.Mesh(ribbon(-9.5, SEAL_X, 0.05, 0.02), basic(C.sky, 0.9, { side: THREE.DoubleSide })));
    scene.add(new THREE.Mesh(ribbon(-9.5, SEAL_X, 0.36, 0.014), basic(C.blue, 0.12, { blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })));
    const exitMat = basic(C.gold, 0.12, { side: THREE.DoubleSide });
    scene.add(new THREE.Mesh(ribbon(SEAL_X, 31, 0.05, 0.02), exitMat));
    for (const x of [-6, 3, 9, 15, 22]) { const g = pool(C.blue, 11, 8, 0.07); g.position.set(x, 0.008, pz(x) - 0.6); scene.add(g); }

    // the core the request comes from
    const MARK_P = V(-6.1, 2.7, pz(-6.1) - 3.3);
    const mark = buildMark(); mark.scale.setScalar(1.05); mark.position.copy(MARK_P); scene.add(mark);
    const mg = glow(C.gold, 5, 0.22); mg.position.copy(MARK_P).add(V(0, 0, -0.6)); scene.add(mg);
    for (let i = 0; i < 5; i++) {
      const x = -4.6 + i * 0.7, si = addStream([MARK_P.clone().add(V(0.3, jit(0.5), 0.25)), V(-6.1 + jit(0.4), 0.9 + jit(0.3), pz(-6) - 1.2 + jit(0.3)), V(x, 0.03, pz(x))], C.sky, 0.55, 0.12, 30);
      addPulse(si, rnd(), 0.13 + rnd() * 0.06, C.ice, 0.8);
    }

    // ring portals
    const gates = GATES.map((G) => {
      const g = new THREE.Group(); g.position.set(G.x, RY, pz(G.x)); g.rotation.y = Math.PI / 2 - ang(G.x);
      g.add(new THREE.Mesh(new THREE.TorusGeometry(RR, 0.016, 8, 112), basic(C.sky, 0.95)));
      g.add(new THREE.Mesh(new THREE.TorusGeometry(RR * 1.08, 0.006, 6, 112), basic(C.sky, 0.3)));
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(RR * 3, RR * 3), new THREE.ShaderMaterial({ vertexShader: UV_VS, fragmentShader: HALO_FS, ...premul, uniforms: { uColor: { value: new THREE.Color(C.sky) }, uPulse: { value: 0 }, uRip: { value: 0 } } }));
      g.add(halo); scene.add(g);
      const pl = pool(C.sky, 5.2, 3.6, 0.26); pl.position.set(G.x, 0.012, pz(G.x)); pl.rotation.z = ang(G.x); scene.add(pl);
      label('l3d--gate', `<b>${G.n}</b> ${G.t}`, V(G.x, RY + RR + 0.5, pz(G.x)));
      return { G, halo };
    });
    const seal = buildSeal(RR * 0.96); seal.g.position.set(SEAL_X, RY, pz(SEAL_X)); seal.g.rotation.y = -Math.PI / 2 - ang(SEAL_X); scene.add(seal.g);
    { const pl = pool(C.gold, 5.6, 3.8, 0.3); pl.position.set(SEAL_X, 0.012, pz(SEAL_X)); scene.add(pl); }
    sealLabel = label('l3d--gate is-you', '<b>04</b> Approve', V(SEAL_X, RY + RR + 0.5, pz(SEAL_X)));

    // product nodes behind the path, each feeding it
    for (const S of STATIONS) {
      const P = V(S.x, 2.5, pz(S.x) + STATION_Z);
      const g = buildNode(S.kind, 1.5); g.position.copy(P); scene.add(g);
      for (let i = 0; i < 3; i++) {
        const x = S.x + 0.6 + i * 0.45, si = addStream([P.clone().add(V(jit(0.08), jit(0.08), 0)), V(S.x + 0.2 + jit(0.3), 1.0 + jit(0.3), pz(S.x) + STATION_Z * 0.5 + jit(0.2)), V(x, 0.03, pz(x))], C.sky, 0.6, 0.1, 26);
        addPulse(si, rnd(), 0.16 + rnd() * 0.08, C.ice, 0.75);
      }
      label('l3d--station', S.name, V(P.x, P.y + 0.8, P.z), null, [10.5, 15.5]);
    }
    finishPulses(0.16);

    // the client's own sources, in front of the path: documents feed READ, rules feed CHECK
    const srcTop = SRC.map((S) => {
      const P = V(S.x, 0.75, pz(S.x) + SRC_Z);
      const g = buildCluster(S.n, S.ordered, 1.25); g.position.copy(P); scene.add(g);
      if (!S.ordered) spinners.push({ o: g, v: 0.12, ph: 0, y: true });
      const pl = pool(C.teal, 2.6, 2.6, 0.1); pl.position.set(P.x, 0.01, P.z); scene.add(pl);
      label('l3d--src', S.name, V(P.x, 0.12, P.z + 0.2), css(C.teal), [9, 13]);
      return P;
    });
    const makeThreads = (n) => {
      const SEG = 18, mat = new THREE.LineBasicMaterial({ color: C.teal, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
      const geos = [], dots = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEG + 1) * 3), 3));
        const l = new THREE.Line(g, mat); l.frustumCulled = false; scene.add(l); geos.push(g);
      }
      const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dots, 3));
      const dm = new THREE.PointsMaterial({ map: glowTex, color: C.teal, size: 0.2, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
      const dp = new THREE.Points(dg, dm); dp.frustumCulled = false; scene.add(dp);
      const a = new THREE.Vector3(), b = new THREE.Vector3(), m = new THREE.Vector3(), t3 = new THREE.Vector3();
      const at = (t, out) => { const u = 1 - t; out.set(u * u * a.x + 2 * u * t * m.x + t * t * b.x, u * u * a.y + 2 * u * t * m.y + t * t * b.y, u * u * a.z + 2 * u * t * m.z + t * t * b.z); return out; };
      return (from, targets, alpha, time) => {
        mat.opacity = 0.6 * alpha; dm.opacity = alpha;
        if (alpha < 0.01) return;
        for (let i = 0; i < n; i++) {
          a.copy(from); a.x += (i - (n - 1) / 2) * 0.16; b.copy(targets[i]); m.addVectors(a, b).multiplyScalar(0.5); m.y += 0.9; m.z += 0.5;
          const arr = geos[i].attributes.position.array;
          for (let s = 0; s <= SEG; s++) { at(s / SEG, t3); arr[s * 3] = t3.x; arr[s * 3 + 1] = t3.y; arr[s * 3 + 2] = t3.z; }
          geos[i].attributes.position.needsUpdate = true;
          at((time * 0.7 + i * 0.27) % 1, t3); dots[i * 3] = t3.x; dots[i * 3 + 1] = t3.y; dots[i * 3 + 2] = t3.z;
        }
        dg.attributes.position.needsUpdate = true;
      };
    };
    const docThreads = makeThreads(4), ruleThreads = makeThreads(3);

    // sparse data flowing along the path; it holds in front of the seal
    const NP = phone ? 34 : 64, pSeed = [], pArr = new Float32Array(NP * 3);
    for (let i = 0; i < NP; i++) pSeed.push([rnd(), jit(0.75), 0.08 + rnd() * 0.5, 0.6 + rnd() * 0.7]);
    const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    const flow = new THREE.Points(pGeo, new THREE.PointsMaterial({ map: glowTex, color: C.sky, size: 0.13, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    flow.frustumCulled = false; scene.add(flow);
    addDust(phone ? 90 : 170, 6, 2.6, -3.5, 18, 2.6, 4.5, 0.09);

    // the request (a card)
    const card = new THREE.Group(); scene.add(card);
    const cardMats = [];
    const cm = (mat, base = 1) => { mat.transparent = true; mat.toneMapped = false; mat.userData.base = base; mat.depthWrite = false; cardMats.push(mat); return mat; };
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
    { const f = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(-0.8, 0.525, Z), V(0, 0.02, Z), V(0.8, 0.525, Z)]), flapMat); f.renderOrder = 12; card.add(f); }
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
    const stamp = new THREE.Mesh(new THREE.RingGeometry(0.085, 0.115, 40), cm(new THREE.MeshBasicMaterial({ color: C.gold })));
    stamp.position.set(0.56, 0.28, Z + 0.002); stamp.renderOrder = 15; card.add(stamp);
    const mailAnchor = [V(-0.5, 0.34, Z), V(0.0, 0.34, Z), V(-0.3, 0.22, Z), V(-0.45, 0.1, Z)];
    const ruleAnchor = [V(0.6, -0.18, Z), V(0.6, -0.32, Z), V(0.56, 0.28, Z)];
    const mailW = mailAnchor.map(() => V(0, 0, 0)), ruleW = ruleAnchor.map(() => V(0, 0, 0));
    cardLabel = label('l3d--card', 'Incoming', V(0, 0, 0));

    update = (dt) => {
      const k = 1 - Math.exp(-dt * 4.2);
      pSm += (p - pSm) * k;
      camX += (along(STOPS, p) - camX) * k;

      let fillAmt = 0, pulse = 0;
      if (approved && !handed) { // check fills, the disc dissolves from the centre, the ring pulses once, the work passes
        since += dt; sealAmt = sm(0.1, 0.5, since);
        fillAmt = sm(0, 0.3, since); door = sm(0.35, 1.2, since); pulse = Math.sin(Math.PI * sm(0.3, 1.0, since));
        const f = clamp01((since - 0.6) / 1.5);
        cardX = flyFrom + 13.5 * f * f * f; cardAlpha = 1 - sm(0.7, 1, f);
        if (f >= 1) handed = true;
      } else if (approved) { // already sent: scrolling back replays it, and it leaves through the open ring
        door += (1 - door) * k;
        cardX += (along(STOPS_SENT, p) - cardX) * k; sealAmt = sm(15.0, 16.4, cardX);
        cardAlpha += ((1 - sm(17.5, 21.5, cardX)) - cardAlpha) * (1 - Math.exp(-dt * 8));
      } else {
        door += (0 - door) * (1 - Math.exp(-dt * 6));
        cardX = camX; sealAmt += (0 - sealAmt) * k; cardAlpha += (1 - cardAlpha) * k;
      }
      seal.set(door, fillAmt, pulse, time);

      // what has been done to the request
      const read = sm(-1.2, 0.9, cardX), dr = sm(4.8, 6.9, cardX), check = sm(10.8, 12.9, cardX);
      card.visible = cardAlpha > 0.01;
      card.position.set(cardX, RY - 0.12 + Math.sin(time * 1.3) * 0.03, pz(cardX));
      card.rotation.set(-0.06, -ang(cardX) - 0.62, 0);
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
      stamp.scale.setScalar(Math.max(0.001, sealAmt));
      col.set(0x9fc0ff).lerp(tmp.set(C.gold), sealAmt); edgeMat.color.copy(col);
      cardGlow.material.color.set(C.blue).lerp(tmp.set(C.gold), sealAmt * 0.8); cardGlow.material.opacity = 0.26 * cardAlpha;
      for (const m of cardMats) m.opacity = m.userData.base * cardAlpha;

      // retrieval threads: documents while reading, rules while checking
      const readAct = sm(-0.9, -0.2, cardX) * (1 - sm(1.8, 3.2, cardX)) * cardAlpha;
      const checkAct = sm(11.0, 11.7, cardX) * (1 - sm(13.8, 15.0, cardX)) * cardAlpha;
      if (readAct > 0.01) mailAnchor.forEach((a, i) => card.localToWorld(mailW[i].copy(a)));
      if (checkAct > 0.01) ruleAnchor.forEach((a, i) => card.localToWorld(ruleW[i].copy(a)));
      docThreads(srcTop[0], mailW, readAct, time); ruleThreads(srcTop[1], ruleW, checkAct, time);

      // ring portals answer the request as it passes
      for (const g of gates) {
        const dx = cardX - g.G.x, u = g.halo.material.uniforms;
        u.uPulse.value = Math.exp(-dx * dx / 1.6) * cardAlpha; u.uRip.value = clamp01(0.5 + dx / 2.6);
      }
      exitMat.opacity = 0.12 + 0.8 * door;
      mark.rotation.set(Math.sin(time * 0.19) * 0.08, -0.55 + Math.sin(time * 0.23) * 0.22, 0);
      for (const s of spinners) { if (s.y) s.o.rotation.y = time * s.v; else s.o.rotation.z = time * s.v + s.ph; }
      updatePulses(time);

      // data particles
      const end = SEAL_X - 0.9 + 13 * sm(0.3, 1, door), span = end + 9.5;
      for (let i = 0; i < NP; i++) {
        const s = pSeed[i], x = -9.5 + ((s[0] + time * 0.035 * s[3]) % 1) * span, a = ang(x);
        pArr[i * 3] = x - Math.sin(a) * s[1]; pArr[i * 3 + 1] = s[2]; pArr[i * 3 + 2] = pz(x) + Math.cos(a) * s[1];
      }
      pGeo.attributes.position.needsUpdate = true;

      // camera
      pxS += (px - pxS) * (1 - Math.exp(-dt * 2.5)); pyS += (py - pyS) * (1 - Math.exp(-dt * 2.5));
      const wideA = 1 - sm(0, 1, pSm), push = sm(3, 4, pSm), s = W / H < 1.15 ? 1.08 : 1;
      camera.position.set(camX - 5.9 * s + 2.5 * push - 2.8 * wideA + pxS * 0.45, 2.8 * s + 1.7 * wideA - pyS * 0.25, pz(camX) + 5.2 * s - 0.3 * push + 2.4 * wideA);
      look.set(camX + 3.1 - 0.9 * push - 2.2 * wideA, 1.6 + 0.3 * wideA, pz(camX + 3.1) * 0.6 - 0.35);
      camera.lookAt(look);

      // card label
      let text = 'Incoming', you = false;
      if (approved) { text = cardX > 17 ? '' : cardX > 15.2 || !handed ? 'Approved' : check > 0.6 ? 'Verified' : dr > 0.6 ? 'Drafted' : read > 0.6 ? 'Read' : 'Incoming'; you = text === 'Approved'; }
      else if (cardX > 15.3) { text = 'Awaiting approval'; you = true; }
      else if (check > 0.85) text = 'Verified';
      else if (check > 0.05) text = 'Checking rules';
      else if (dr > 0.9) text = 'Drafted';
      else if (dr > 0.05) text = 'Drafting';
      else if (read > 0.85) text = 'Read';
      else if (read > 0.08) text = 'Retrieving';
      if (text !== cardText) { cardText = text; cardLabel.el.textContent = text; cardLabel.el.classList.toggle('is-you', you); }
      cardLabel.pos.set(cardX, RY + 0.78, pz(cardX));
    };
  }

  function resize() {
    W = stage.clientWidth || 1; H = stage.clientHeight || 1;
    renderer.setSize(W, H, false);
    const a = W / H; camera.aspect = a;
    camera.fov = hero ? fit(a) : a < 1.15 ? Math.min(66, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(23)) / a))) : 40;
    if (hero && !phone) camera.setViewOffset(W, H, -0.07 * W, 0, W, H); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  const padL = hero && !phone ? 40 : 0;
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

  const setSealLabel = () => { if (hero) return; sealLabel.el.innerHTML = approved ? '<b>04</b> Approved · sent' : '<b>04</b> Approve'; sealLabel.hw = 0; };

  return {
    setProgress(np, immediate) { p = np; if (immediate) { pSm = p; camX = along(STOPS, p); } },
    approve(immediate) {
      if (approved) return;
      approved = true; since = 0; flyFrom = cardX; setSealLabel();
      if (immediate) { handed = true; door = 1; cardX = along(STOPS_SENT, p); cardAlpha = 0; }
    },
    reset() { approved = false; handed = false; since = 0; cardAlpha = 0; setSealLabel(); },
    onReady(cb) { rendered ? cb() : (readyCb = cb); },
  };
}
