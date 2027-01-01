// INNOPRO "signal".
// mode "hero":  the gold INNOPRO mark alone. Its five pieces come together, then it turns slowly and catches light.
// mode "story": scroll-scrubbed. A scattered operation (loose fragments) is mapped, designed into a lattice,
//               built into one lit structure, then laid flat as a task board that a person signs off.
// Instanced boxes + lines + points + a few meshes. No physics, no post-processing.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

const C = { blue: 0x3b82ff, sky: 0x66b2ff, ice: 0xe6eeff, gold: 0xd6b574, goldHi: 0xe9d3a0, bg: 0x05070c };
const POLYS = [ // the five parallelograms of innopro-mark.svg
  [8, -265, 226, -140, 226, -10, 8, -135],
  [-228, -125, -112, -192, -112, 48, -228, -19],
  [-92, -115.6, 92, -9.4, 92, 115.6, -92, 9.4],
  [228, 125, 112, 192, 112, -48, 228, 19],
  [-8, 265, -226, 140, -226, 10, -8, 135],
];

const clamp01 = (t) => Math.min(1, Math.max(0, t));
const sm = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeOut = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeIO = (t) => { t = clamp01(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const back = (t) => { t = clamp01(t); const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

const UV_VS = `varying vec2 vUv; varying float vD;
void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
// the discovery scan: one soft sheet of light with a bright rim
const SCAN_FS = `uniform vec3 uColor; uniform float uA; varying vec2 vUv;
void main(){
  vec2 d = min(vUv, 1.0 - vUv); float m = min(d.x, d.y);
  float a = (0.05 + 0.6 * (1.0 - smoothstep(0.0, 0.02, m)) + 0.08 * (1.0 - smoothstep(0.0, 0.25, m))) * uA;
  gl_FragColor = vec4(uColor * a, a);
}`;

export function createScene({ canvas, labels, stage, phone, mode = 'story' }) {
  const hero = mode === 'hero';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, phone ? (hero ? 1.25 : 2) : 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(C.bg, hero ? 9 : 13, hero ? 24 : 34);
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);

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
    panel(0xfff3d6, 7, 5, 5, [0, 6, -3], [Math.PI / 2.5, 0, 0]);
    panel(0xffe9bd, 5, 12, 1.4, [-6, 1.6, 0], [0, Math.PI / 2, 0]);
    panel(0xd6b574, 3.5, 12, 1.2, [-6, -1.4, 0], [0, Math.PI / 2, 0]);
    panel(0xffffff, 4.5, 12, 2, [7, 0.6, 0], [0, -Math.PI / 2, 0]);
    panel(0xf3d9a4, 1.5, 3, 7, [-3, 1, 8], [0, Math.PI, 0]);
    panel(0xfff6e0, 2.6, 1.2, 7, [3.4, 1, 8], [0, Math.PI, 0]);
    panel(0x3b82ff, 3.2, 9, 2.5, [2, -5, 4], [-Math.PI / 2.4, 0, 0]);
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(env, 0.04).texture; pm.dispose();
  }
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xcfa862, metalness: 0.96, roughness: 0.3, envMapIntensity: 1.45, emissive: 0x1c1408 });

  // ── helpers ──
  const basic = (color, opacity = 1, extra = {}) =>
    new THREE.MeshBasicMaterial({ color, toneMapped: false, ...extra, transparent: opacity < 1 || !!extra.transparent, opacity });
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
  const premul = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
  const pointsMat = (size, extra = {}) => new THREE.PointsMaterial({ map: glowTex, size, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, ...extra });
  const lineMatV = (opacity = 1) => new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const dynGeo = (n, color = true) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    if (color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    return g;
  };
  const tc = new THREE.Color();
  const addDust = (n, cx, cy, cz, sx, sy, sz, size, palette) => {
    const g = dynGeo(n), pos = g.attributes.position.array, col = g.attributes.color.array;
    for (let i = 0; i < n; i++) {
      pos.set([cx + jit(sx), cy + jit(sy), cz + jit(sz)], i * 3);
      tc.set(palette[Math.floor(rnd() * palette.length)]); const b = 0.2 + rnd() * 0.7; col.set([tc.r * b, tc.g * b, tc.b * b], i * 3);
    }
    const p = new THREE.Points(g, pointsMat(size)); p.frustumCulled = false; scene.add(p); return p;
  };

  // ── HTML labels projected from 3D points (story only) ──
  const L = [];
  const label = (cls, html, pos) => {
    const el = document.createElement('span'); el.className = 'l3d ' + cls; el.innerHTML = html; el.style.opacity = '0'; labels.appendChild(el);
    const o = { el, pos, shown: -1, tf: '', hw: 0, vis: 0 }; L.push(o); return o;
  };

  // ── shared state ──
  let p = 0, pSm = 0, rounds = 0, instant = false;
  let W = 1, H = 1, running = false, raf = 0, last = 0, time = 0, rendered = false, readyCb = null;
  let px = 0, py = 0, pxS = 0, pyS = 0;
  const look = new THREE.Vector3(), v = new THREE.Vector3();
  let update = () => {}, fit = () => 36, setScale = () => {};

  if (hero) {
    // ═════════ HERO: the mark alone ═════════
    const CAM_D = 10.5, K = 1 / 265, SC = 1.5;
    const sweep = { value: -9 };
    const mat = goldMat.clone(); mat.roughness = 0.26; mat.envMapIntensity = 1.6;
    mat.onBeforeCompile = (sh) => { // one soft band of light that crosses the faces now and then
      sh.uniforms.uSweep = sweep;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vSweep;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vec4 swp = modelMatrix * vec4(transformed, 1.0); vSweep = swp.x + swp.y * 0.55;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSweep; uniform float uSweep;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vec3(1.0, 0.86, 0.58) * exp(-pow((vSweep - uSweep) * 1.9, 2.0)) * 0.5;');
    };
    const core = new THREE.Group(); core.scale.setScalar(SC); scene.add(core);
    const pieces = POLYS.map((P, i) => {
      const s = new THREE.Shape(); s.moveTo(P[0] * K, -P[1] * K);
      for (let k = 2; k < P.length; k += 2) s.lineTo(P[k] * K, -P[k + 1] * K);
      s.closePath();
      const geo = new THREE.ExtrudeGeometry(s, { depth: 0.34, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.03, bevelSegments: 4, curveSegments: 1 });
      geo.translate(0, 0, -0.17); geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat); core.add(m);
      let cx = 0, cy = 0; for (let k = 0; k < P.length; k += 2) { cx += P[k] * K / 4; cy -= P[k + 1] * K / 4; }
      const d = Math.hypot(cx, cy) || 1;
      return { m, dir: i === 2 ? V(0, 0, 1.5) : V(cx / d * 1.1, cy / d * 1.1, jit(0.8)), rot: V(jit(0.9), jit(1.1), jit(0.5)), delay: [0.15, 0.3, 0.0, 0.45, 0.6][i] };
    });
    const gGold = glow(C.gold, 8.5, 0.3); gGold.position.set(-0.4, 0.3, -1.6); scene.add(gGold);
    const gBlue = glow(C.blue, 14, 0.24); gBlue.position.set(1.8, -1.2, -3); scene.add(gBlue);
    const gFlash = glow(0xfff0cc, 7, 0); gFlash.position.z = 0.6; scene.add(gFlash);
    const key = new THREE.DirectionalLight(0xfff1d6, 2.0); key.position.set(-3, 4, 6); scene.add(key);
    const rim = new THREE.PointLight(0x3b82ff, 60, 18); rim.position.set(4.2, -2.4, -2.2); scene.add(rim);
    const dust = addDust(phone ? 90 : 190, 0, 0, -1.5, 6.5, 4.2, 5, 0.06, [C.gold, C.goldHi, C.gold, 0x8a6a2c]);
    const dust2 = addDust(phone ? 30 : 60, 0, 0, 2.5, 5, 3.4, 1.6, 0.045, [C.goldHi, C.ice]);

    const T_IN = 2.0, T_LOCK = 0.35 + 0.6 + T_IN, CYCLE = 26;
    update = (dt) => {
      pxS += (px - pxS) * (1 - Math.exp(-dt * 2.2)); pyS += (py - pyS) * (1 - Math.exp(-dt * 2.2));
      // the pieces come together on load; rarely afterwards they ease apart a little and lock again
      let out = 0, flash = time > T_LOCK ? Math.exp(-(time - T_LOCK) * 2.6) : 0;
      const tcy = time > T_LOCK + 10 ? (time - T_LOCK - 10) % CYCLE : -1;
      if (tcy >= 0 && tcy < 3.2) { out = 0.24 * (tcy < 1.5 ? easeIO(tcy / 1.5) : 1 - easeOut((tcy - 1.5) / 1.1)); if (tcy > 2.5) flash = Math.max(flash, 0.5 * Math.exp(-(tcy - 2.5) * 3)); }
      for (const q of pieces) {
        const a = easeOut((time - 0.35 - q.delay) / T_IN) * (1 - out), b = 1 - a;
        q.m.position.set(q.dir.x * b, q.dir.y * b, q.dir.z * b);
        q.m.rotation.set(q.rot.x * b, q.rot.y * b, q.rot.z * b);
      }
      gFlash.material.opacity = flash * 0.55;
      gGold.material.opacity = 0.28 + 0.05 * Math.sin(time * 0.8) + flash * 0.25;
      mat.emissiveIntensity = 1 + flash * 5;
      const ts = time > T_LOCK + 1.2 ? (time - T_LOCK - 1.2) % 7.5 : 99;
      sweep.value = ts < 1.8 ? -3.8 + ts / 1.8 * 7.6 : -9;
      core.rotation.set(Math.sin(time * 0.21 + 1) * 0.1 - pyS * 0.1, Math.sin(time * 0.26) * 0.38 - 0.1 + pxS * 0.22, Math.sin(time * 0.15) * 0.035);
      core.position.y = Math.sin(time * 0.55) * 0.07;
      dust.rotation.y = time * 0.012; dust.position.y = Math.sin(time * 0.1) * 0.25;
      dust2.rotation.y = -time * 0.02; dust2.position.y = Math.cos(time * 0.13) * 0.2;
      camera.position.set(pxS * 0.5, -pyS * 0.3, CAM_D); look.set(0, 0, 0); camera.lookAt(look);
    };
    fit = (a) => THREE.MathUtils.radToDeg(2 * Math.atan(Math.max(2.45, 2.75 / a) / CAM_D));
  } else {
    // ═════════ STORY: scattered operation → one running system ═════════
    const MAX = phone ? 170 : 300;
    const SCALES = phone ? [[4, 3, 3], [8, 4, 4]] : [[4, 3, 3], [8, 6, 5]];
    const B = [];
    let N = 0, sp = 0.66, cube = 0.45, ext = [1, 1, 1], nLat = 0, nSlot = 0, nLink = 0, loops = [];
    scene.add(new THREE.HemisphereLight(0x9db8ff, 0x0b1020, 1.5));
    { const d = new THREE.DirectionalLight(0xffffff, 2.3); d.position.set(-4, 7, 6); scene.add(d); }

    const blocks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX);
    blocks.instanceMatrix.setUsage(THREE.DynamicDrawUsage); blocks.frustumCulled = false;
    blocks.setColorAt(0, tc.set(0xffffff)); blocks.instanceColor.setUsage(THREE.DynamicDrawUsage); scene.add(blocks);

    const latGeo = dynGeo(MAX * 6, false), latMat = new THREE.LineBasicMaterial({ color: C.sky, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const lat = new THREE.LineSegments(latGeo, latMat); lat.frustumCulled = false; scene.add(lat);
    const slotGeo = dynGeo(110 * 24, false), slotMat = new THREE.LineBasicMaterial({ color: C.sky, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    const slots = new THREE.LineSegments(slotGeo, slotMat); slots.frustumCulled = false; scene.add(slots);
    const linkGeo = dynGeo(MAX * 2), links = new THREE.LineSegments(linkGeo, lineMatV(0.9)); links.frustumCulled = false; scene.add(links);
    const tagGeo = dynGeo(MAX), tags = new THREE.Points(tagGeo, pointsMat(0.26, { depthTest: false })); tags.frustumCulled = false; scene.add(tags);
    const pulseGeo = dynGeo(64), pulsePts = new THREE.Points(pulseGeo, pointsMat(0.34)); pulsePts.frustumCulled = false; scene.add(pulsePts);

    const scan = new THREE.Mesh(new THREE.PlaneGeometry(7.4, 7.4), new THREE.ShaderMaterial({ vertexShader: UV_VS, fragmentShader: SCAN_FS, ...premul, uniforms: { uColor: { value: new THREE.Color(C.sky) }, uA: { value: 0 } } }));
    scan.rotation.y = Math.PI / 2; scene.add(scan);
    const testRing = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 8, 120), basic(C.ice, 0, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    testRing.rotation.y = Math.PI / 2; scene.add(testRing);
    const testGlow = glow(C.sky, 6, 0); scene.add(testGlow);
    const under = glow(C.blue, 12, 0); under.position.y = -1.2; scene.add(under);
    const liveGlow = glow(C.gold, 9, 0); scene.add(liveGlow);

    // the task board: the finished blocks lie flat as cards in four columns
    const COLW = 1.92, colX = (c) => (c - 1.5) * COLW, TOP = 1.95, BOARD_H = 4.0;
    // each row is a kind of work AI takes on, each card an industry; three per column: industry, then the task
    const TASKS = [
      ['Hair & beauty', 'Booking', 'assistant'], ['Property', 'Contract', 'review'], ['Hospitality', 'Stock', 'forecast'],
      ['Online stores', 'Smart', 'suggestions'], ['Construction', 'Invoice', 'matching'], ['Manufacturing', 'Photo', 'inspection'],
      ['Supermarkets', 'AI shopping', 'guide'], ['Accounting', 'Smart data', 'entry'], ['Blinds & floors', 'Remote', 'measuring'],
      ['Trades', 'Instant', 'quotes'], ['Wholesale', 'Order', 'reading'], ['Transport', 'Route', 'planning'],
    ];
    const TICKED = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2.5 8.5l3.6 3.6 7.4-8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>Done';
    const colLabels = (phone ? ['To do', 'Doing', 'You', TICKED] : ['To do', 'In progress', 'You sign off', TICKED]).map((t, c) => label('l3d--col' + (c === 2 ? ' is-you' : c === 3 ? ' is-done' : ''), t, V(colX(c), TOP + 0.3, 0)));
    const rowLabels = ['Sales', 'Admin', phone ? 'Ops' : 'Operations'].map((t, i) => label('l3d--row', t, V(phone ? -4.02 : -4.34, TOP - (i + 0.5) * BOARD_H / 3, 0)));
    const board = new THREE.Group(); scene.add(board);
    const panelMats = [0, 1, 2, 3].map((c) => {
      const gold = c === 2, w = COLW - 0.1, h = BOARD_H + 0.16;
      const fill = basic(gold ? C.gold : C.sky, 0, { transparent: true, depthWrite: false }), edge = new THREE.LineBasicMaterial({ color: gold ? C.gold : C.sky, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
      const g = new THREE.PlaneGeometry(w, h), m = new THREE.Mesh(g, fill), e = new THREE.LineSegments(new THREE.EdgesGeometry(g), edge);
      m.position.set(colX(c), TOP - BOARD_H / 2, -0.14); e.position.copy(m.position); board.add(m, e);
      return [fill, edge, gold ? 0.09 : 0.045, gold ? 0.75 : 0.28];
    });
    const faceTex = (lines) => {
      const c = document.createElement('canvas'); c.width = 320; c.height = 200; const g = c.getContext('2d'); g.fillStyle = '#fff';
      if (lines) { g.textBaseline = 'middle'; g.globalAlpha = 0.82; g.font = `500 ${phone ? 37 : 31}px Geist, Inter, system-ui, sans-serif`; g.fillText(lines[0], 24, 32, 284); g.globalAlpha = 1; g.font = `600 ${phone ? 49 : 45}px Geist, Inter, system-ui, sans-serif`; g.fillText(lines[1], 24, 78, 280); g.fillText(lines[2], 24, 124, 280); }
      else { g.globalAlpha = 0.9; g.fillRect(36, 56, 190, 26); g.globalAlpha = 0.5; g.fillRect(36, 112, 120, 22); }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
    };
    const blank = faceTex(null), faceGeo = new THREE.PlaneGeometry(1, 1), faces = [];
    for (let i = 0; i < 48; i++) { const m = new THREE.Mesh(faceGeo, basic(0xffffff, 0, { transparent: true, depthWrite: false, map: blank })); m.visible = false; m.renderOrder = 3; scene.add(m); faces.push(m); }
    // the green "Done" stamp, pressed onto a card once it has been signed off
    const stampTex = (word) => {
      const c = document.createElement('canvas'); c.width = word ? 256 : 128; c.height = word ? 80 : 128; const g = c.getContext('2d'), k = word ? 1 : 2, oy = word ? 40 : 64;
      g.strokeStyle = g.fillStyle = '#4ade80'; g.lineWidth = 10 * k; g.lineCap = g.lineJoin = 'round';
      g.beginPath(); g.moveTo(12 * k, oy + 2 * k); g.lineTo(26 * k, oy + 16 * k); g.lineTo(52 * k, oy - 16 * k); g.stroke();
      if (word) { g.font = '600 48px Geist, Inter, system-ui, sans-serif'; g.textBaseline = 'middle'; g.fillText('Done', 72, 43); }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
    };
    const stampMat = [basic(0xffffff, 1, { transparent: true, depthWrite: false, map: stampTex(true) }), basic(0xffffff, 1, { transparent: true, depthWrite: false, map: stampTex(false) })];
    const stamps = faces.map(() => { const m = new THREE.Mesh(faceGeo, stampMat[0]); m.visible = false; m.renderOrder = 4; scene.add(m); return m; });
    let taskTex = null; // drawn once the web font is in
    (document.fonts ? document.fonts.load('600 48px Geist').catch(() => {}) : Promise.resolve()).then(() => { taskTex = TASKS.map(faceTex); stampMat[0].map = stampTex(true); dressFaces(); });
    let sub = 1, rowsN = 3, cardW = 1, cardH = 1, pitch = 1;
    function dressFaces() {
      for (const m of faces) m.visible = false;
      for (const m of stamps) { m.visible = false; m.material = stampMat[sub === 1 ? 0 : 1]; }
      for (const b of B) if (b.face !== undefined) { const mt = faces[b.face].material; mt.map = sub === 1 && taskTex ? taskTex[b.bc * 3 + b.br] : blank; mt.needsUpdate = true; }
    }

    // what the blocks stand for: the client's scattered pieces, then the parts we add
    const OLD = (phone ? ['Spreadsheet', 'Inbox', 'Old system'] : ['Spreadsheet', 'Inbox', 'Paper form', 'Old system', 'Typed twice']).map((t) => label('l3d--old', t, V(0, 0, 0)));
    const ADD = (phone ? ['AI agent', 'Integration'] : ['AI agent', 'Integration', 'Exact rules']).map((t) => label('l3d--new', t, V(0, 0, 0)));
    const oldAt = [], newAt = [];

    const ident = new THREE.Quaternion(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), eu = new THREE.Euler();
    const dummy = new THREE.Object3D();
    const G0 = new THREE.Color(0x5b6272), G1 = new THREE.Color(0x66769a), LIT = new THREE.Color(0x8a9cc0), NEW = new THREE.Color(0x2f7dff), col = new THREE.Color(), cb = new THREE.Color();
    const COLS = [new THREE.Color(0x44527a), new THREE.Color(0x2f7dff), new THREE.Color(0xd9b268), new THREE.Color(0x1d4a3a)], WHITE = new THREE.Color(0xffffff), INK = new THREE.Color(0x1a1203);
    const tmp = new THREE.Vector3(), TINY = new THREE.Vector3(0.0001, 0.0001, 0.0001);

    function layout(dims) {
      seed = 11; B.length = 0;
      const [nx, ny, nz] = dims;
      sp = Math.min(1.02, 5 / nx); cube = sp * 0.7;
      ext = [(nx - 1) * sp / 2, (ny - 1) * sp / 2, (nz - 1) * sp / 2];
      const grid = [], lp = latGeo.attributes.position.array, slp = slotGeo.attributes.position.array; nLat = 0; nSlot = 0;
      const at = (x, y, z) => [x * sp - ext[0], y * sp - ext[1], z * sp - ext[2]];
      const seg = (arr, n, a, b) => { arr.set(a, n * 6); arr.set(b, n * 6 + 3); };
      for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
        const l = at(x, y, z), pick = rnd() < 0.24, isNew = (nx === 4 && z === nz - 1 ? (x + 2 * y) % 4 === 1 : pick) && nSlot < 108 * 12;
        const b = { k: isNew ? 2 : 0, l, c: [0, 0, 0], s: [cube, cube, cube], q: new THREE.Quaternion(), ax: V(jit(1), jit(1), jit(1)).normalize(), spin: jit(0.25), r: rnd(), ph: rnd() * 6.28, g: [x, y, z] };
        if (!isNew) {
          const far = rnd() < 0.1 ? 1.45 : 1, rr = Math.cbrt(rnd()) * far, th = rnd() * 6.283, cz = jit(1);
          const sxy = Math.sqrt(1 - cz * cz);
          b.c = [rr * 4.5 * sxy * Math.cos(th), rr * 2.7 * sxy * Math.sin(th), rr * 2.5 * cz];
          b.s = [cube * (0.45 + rnd() * 1.1), cube * (0.4 + rnd() * 0.95), cube * (0.35 + rnd() * 1.0)];
          b.q.setFromEuler(eu.set(jit(3.1), jit(3.1), jit(3.1)));
        } else { // an empty slot, outlined until we build what fills it
          const h = cube / 2, cx = l[0], cy = l[1], cz = l[2];
          for (const [a, b2] of [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) {
            const P = (n) => [cx + (n & 1 ? h : -h), cy + (n & 2 ? h : -h), cz + (n & 4 ? h : -h)];
            seg(slp, nSlot++, P(a), P(b2));
          }
        }
        grid[x * 100 + y * 10 + z] = B.length; B.push(b);
        if (x < nx - 1) seg(lp, nLat++, l, at(x + 1, y, z));
        if (y < ny - 1) seg(lp, nLat++, l, at(x, y + 1, z));
        if (z < nz - 1) seg(lp, nLat++, l, at(x, y, z + 1));
      }
      // relations found in discovery: each fragment and the one that will sit beside it
      nLink = 0; const S = B.length;
      // label the blocks that sit furthest apart, so the words never collide
      const spread = (out, n, ok, pos) => {
        const c = []; for (let i = 0; i < S; i++) if (ok(B[i])) c.push(i);
        out.length = 0; if (c.length) out.push(c.reduce((m, i) => (pos(B[i])[1] > pos(B[m])[1] ? i : m), c[0]));
        while (out.length < Math.min(n, c.length)) {
          let best = -1, bd = -1;
          for (const i of c) { const d = Math.min(...out.map((o) => Math.hypot((pos(B[i])[0] - pos(B[o])[0]) * 0.7, (pos(B[i])[1] - pos(B[o])[1]) * 1.6))); if (d > bd) { bd = d; best = i; } }
          out.push(best);
        }
      };
      spread(oldAt, OLD.length, (b) => !b.k && Math.abs(b.c[0]) < 3.6 && Math.abs(b.c[1]) < 2.5, (b) => b.c);
      const edge = Math.max(...B.filter((b) => b.k === 2).map((b) => b.g[2]));
      spread(newAt, ADD.length, (b) => b.k === 2 && b.g[2] === edge, (b) => b.l);
      for (let i = 0; i < S; i++) { const b = B[i]; if (b.k) continue; const j = grid[(b.g[0] + 1) * 100 + b.g[1] * 10 + b.g[2]]; if (j !== undefined && !B[j].k) { b.link = j; nLink++; } }
      // duplicates: the same work done twice; they merge in design
      for (let i = 0; i < S && B.length < MAX; i++) {
        const t = B[i]; if (t.k || rnd() > 0.14) continue;
        B.push({ ...t, k: 1, c: [t.c[0] + jit(0.3), t.c[1] + 0.32, t.c[2] + jit(0.3)], q: t.q.clone(), r: t.r * 0.8, ph: t.ph + 0.4, link: undefined });
      }
      N = B.length; blocks.count = N;
      // where each block lies on the board: a stack of depth nz becomes one card
      sub = nx / 4; rowsN = ny; pitch = BOARD_H / ny; cardH = pitch - 0.14; cardW = (COLW - 0.24 - (sub - 1) * 0.1) / sub;
      let fi = 0;
      for (const b of B) { const [x, y, z] = b.g; b.bc = Math.floor(x / sub); b.bs = x % sub; b.br = ny - 1 - y; b.face = !(b.k === 1) && z === nz - 1 ? fi++ : undefined; }
      dressFaces();
      latGeo.attributes.position.needsUpdate = true; latGeo.setDrawRange(0, nLat * 2);
      slotGeo.attributes.position.needsUpdate = true; slotGeo.setDrawRange(0, nSlot * 2);
      linkGeo.setDrawRange(0, nLink * 2); tagGeo.setDrawRange(0, N);
      // circuits: pulses run round the structure, one loop per level
      loops = []; for (let y = 0; y < ny; y++) loops.push(y * sp - ext[1]);
      pulseGeo.setDrawRange(0, Math.min(64, loops.length * 4));
      const rr = Math.hypot(ext[1], ext[2]) + sp * 1.25; testRing.scale.setScalar(rr);
    }
    layout(SCALES[0]);
    setScale = (i) => layout(SCALES[i] || SCALES[0]);

    const P = []; for (let i = 0; i < MAX; i++) P.push([0, 0, 0, 0]); // live positions + tag, for links and tag points
    let flow = 0, R = 0;

    update = (dt) => {
      const k = 1 - Math.exp(-dt * 4.2);
      pSm += (p - pSm) * k;
      pxS += (px - pxS) * (1 - Math.exp(-dt * 2.5)); pyS += (py - pyS) * (1 - Math.exp(-dt * 2.5));
      const q = pSm;

      // the board: every sign-off moves the work on by one column
      const open = sm(3.15, 3.8, q);
      R = instant ? rounds : Math.min(rounds, R + dt / 1.25); instant = false;
      const fr = R % 1, built = sm(2.55, 3, q);

      // camera: a slow orbit that closes in as the work takes shape
      const a = W / H, th = -0.6 + 0.2 * q + Math.sin(time * 0.07) * 0.06 + pxS * 0.1, D = (16 - 3.6 * sm(1.15, 2.1, q) - (phone ? 1.9 : 0.4) * open) * (a < 1.1 ? 1.02 : 1);
      camera.position.set(Math.sin(th) * D, 3.4 - 0.3 * q - 0.5 * open - pyS * 0.5, Math.cos(th) * D);
      look.set(0, -0.1 + 0.55 * open, 0); camera.lookAt(look);

      // discovery: a sheet of light sweeps the cloud, tagging what it passes
      const scanX = -6.6 + 13.2 * clamp01((q - 0.32) / 0.72);
      scan.position.x = scanX; scan.material.uniforms.uA.value = sm(0.3, 0.42, q) * (1 - sm(0.98, 1.08, q));
      scan.visible = scan.material.uniforms.uA.value > 0.01;

      for (let i = 0; i < N; i++) {
        const b = B[i];
        let s0 = 1;
        if (b.k === 2) {
          const inn = back((q - 2.2 - 0.45 * b.r) / 0.32);
          dummy.position.set(b.l[0], b.l[1], b.l[2]); dummy.quaternion.copy(ident); dummy.scale.setScalar(Math.max(0.0001, cube * inn));
          col.copy(NEW); P[i][3] = 0;
        } else {
          const tag = sm(0, 0.9, scanX - b.c[0]), g = easeIO((q - 1.1 - 0.42 * b.r) / 0.46), u = 1 - g, lit = sm(2.1 + 0.45 * b.r, 2.45 + 0.45 * b.r, q);
          const x = b.c[0] + Math.sin(time * 0.33 + b.ph) * 0.3, y = b.c[1] + Math.cos(time * 0.27 + b.ph * 1.7) * 0.24, z = b.c[2] + Math.sin(time * 0.22 + b.ph * 0.6) * 0.26;
          dummy.position.set(x * u + b.l[0] * g, y * u + b.l[1] * g, z * u + b.l[2] * g);
          qa.setFromAxisAngle(b.ax, time * b.spin); qb.copy(b.q).multiply(qa).slerp(ident, g); dummy.quaternion.copy(qb);
          if (b.k === 1) s0 = 1 - sm(0.5, 1, g); // a duplicate merges into its twin
          dummy.scale.set(Math.max(0.0001, (b.s[0] * u + cube * g) * s0), Math.max(0.0001, (b.s[1] * u + cube * g) * s0), Math.max(0.0001, (b.s[2] * u + cube * g) * s0));
          col.copy(G0).lerp(G1, tag * 0.85).lerp(LIT, lit);
          P[i][0] = dummy.position.x; P[i][1] = dummy.position.y; P[i][2] = dummy.position.z; P[i][3] = tag * s0;
        }
        // lie flat as a card, in the column this task has reached
        const w = easeIO((q - 3.1 - 0.2 * b.r) / 0.5);
        if (w > 0 && b.k !== 1) {
          const at = (b.bc + R) % 4, c = Math.floor(at), t = easeIO((fr * 1.45 - 0.45 * b.br / rowsN)), wrap = c === 3 && fr > 0;
          const k0 = wrap ? (t < 0.5 ? 3 : 0) : c + t, pop = wrap ? Math.abs(1 - 2 * t) : 1, top = b.face !== undefined;
          const ox = (b.bs - (sub - 1) / 2) * (cardW + 0.1), lift = wrap ? 0 : Math.sin(Math.PI * t) * 0.55;
          const e = top ? 1 : 0.9 * (1 - sm(0.8, 1, w));
          tmp.set(colX(k0) + ox, TOP - (b.br + 0.5) * pitch, top ? lift : -0.06);
          dummy.position.lerp(tmp, w); dummy.quaternion.slerp(ident, w);
          tmp.set(cardW * e * pop, cardH * e * pop, 0.1).max(TINY); dummy.scale.lerp(tmp, w);
          const a0 = wrap ? (t < 0.5 ? 3 : 0) : c, a1 = wrap ? a0 : c + 1;
          cb.copy(COLS[a0]).lerp(COLS[Math.min(3, a1)], t);
          if (a0 === 1) cb.multiplyScalar(1 + 0.12 * Math.sin(time * 2.4 + b.ph) * (1 - t));
          col.lerp(cb, w);
          if (top) {
            const f = faces[b.face], on = sm(0.75, 1, w) * pop; f.visible = on > 0.02; f.material.opacity = on;
            f.position.copy(dummy.position); f.position.z += 0.056; f.scale.set(dummy.scale.x, dummy.scale.y, 1);
            const st = stamps[b.face], sa = on * (a0 === 3 ? 1 : a1 === 3 && !wrap ? back((t - 0.72) / 0.28) * (t > 0.72 ? 1 : 0) : 0), sx = dummy.scale.x, sy = dummy.scale.y;
            st.visible = sa > 0.02;
            if (sub === 1) { const h = sy * 0.25 * sa, wd = h * 3.2; st.position.set(f.position.x - sx * 0.43 + sy * 0.4, f.position.y - sy * 0.355, f.position.z + 0.004); st.scale.set(wd, h, 1); }
            else { const h = sy * 0.62 * sa; st.position.set(f.position.x + sx * 0.27, f.position.y - sy * 0.14, f.position.z + 0.004); st.scale.set(h, h, 1); }
            f.material.color.copy(WHITE).lerp(INK, a0 === 2 ? 1 - t : a1 === 2 && !wrap ? t : 0);
          }
        } else if (b.face !== undefined) faces[b.face].visible = stamps[b.face].visible = false;
        dummy.updateMatrix(); blocks.setMatrixAt(i, dummy.matrix);
        blocks.setColorAt(i, col);
      }
      blocks.instanceMatrix.needsUpdate = true; blocks.instanceColor.needsUpdate = true;

      const oldVis = 1 - sm(1.0, 1.3, q), newVis = sm(2.72, 2.95, q) * (1 - sm(3.15, 3.4, q));
      OLD.forEach((o, i) => { const e = P[oldAt[i]]; if (e) o.pos.set(e[0], e[1] + cube * 0.95, e[2]); o.vis = e ? oldVis : 0; });
      ADD.forEach((o, i) => { const b = B[newAt[i]]; if (b) o.pos.set(b.l[0], b.l[1], b.l[2] + cube * 0.6); o.vis = b ? newVis : 0; });

      // tags and links (discover), fading once the design is in place
      const mapFade = sm(0.35, 0.6, q) * (1 - sm(1.75, 2.25, q));
      tags.visible = links.visible = mapFade > 0.01;
      if (mapFade > 0.01) {
        const tp = tagGeo.attributes.position.array, tcl = tagGeo.attributes.color.array, lp = linkGeo.attributes.position.array, lc = linkGeo.attributes.color.array;
        let n = 0;
        for (let i = 0; i < N; i++) {
          const b = B[i], e = P[i], t = e[3] * mapFade;
          tp[i * 3] = e[0]; tp[i * 3 + 1] = e[1] + 0.02; tp[i * 3 + 2] = e[2];
          tcl[i * 3] = 0.55 * t; tcl[i * 3 + 1] = 0.8 * t; tcl[i * 3 + 2] = 1.0 * t;
          if (b.link !== undefined && !b.k) {
            const f = P[b.link], w = Math.min(e[3], f[3]) * mapFade * 0.5;
            lp.set([e[0], e[1], e[2], f[0], f[1], f[2]], n * 6); lc.set([0.3 * w, 0.6 * w, 1.0 * w, 0.3 * w, 0.6 * w, 1.0 * w], n * 6); n++;
          }
        }
        tagGeo.attributes.position.needsUpdate = tagGeo.attributes.color.needsUpdate = true;
        linkGeo.attributes.position.needsUpdate = linkGeo.attributes.color.needsUpdate = true;
      }

      // design: the blueprint lattice and the empty slots
      latMat.opacity = sm(1.2, 1.9, q) * (0.42 - 0.26 * sm(2.3, 3, q)) * (1 - open);
      slotMat.opacity = sm(1.55, 2.0, q) * (1 - sm(2.25, 2.85, q)) * 0.85;

      // build: a ring of light tests the structure
      const tr = clamp01((q - 2.55) / 0.42), trA = Math.sin(Math.PI * tr) * (q > 2.55 && q < 2.97 ? 1 : 0);
      testRing.position.x = testGlow.position.x = (tr * 2 - 1) * (ext[0] + 0.9); testRing.material.opacity = trA; testRing.visible = trA > 0.01; testGlow.material.opacity = trA * 0.16;

      // circuits: a test run in build, idle while waiting for sign-off, steady once live
      const want = sm(2.7, 2.98, q) * (1 - sm(3.05, 3.3, q));
      flow += want * dt * 0.11;
      const pa = pulseGeo.attributes.position.array, pc = pulseGeo.attributes.color.array, hx = ext[0] + sp * 0.62, hz = ext[2] + sp * 0.62, per = 4 * (hx + hz);
      const bright = want;
      for (let l = 0, n = 0; l < loops.length && n < 64; l++) for (let j = 0; j < 4 && n < 64; j++, n++) {
        let d = ((flow * (l % 2 ? 1.12 : 1) + j / 4 + l * 0.13) % 1) * per, x, z;
        if (d < 2 * hx) { x = -hx + d; z = hz; } else if ((d -= 2 * hx) < 2 * hz) { x = hx; z = hz - d; } else if ((d -= 2 * hz) < 2 * hx) { x = hx - d; z = -hz; } else { d -= 2 * hx; x = -hx; z = -hz + d; }
        pa[n * 3] = x; pa[n * 3 + 1] = loops[l]; pa[n * 3 + 2] = z;
        pc[n * 3] = 0.75 * bright; pc[n * 3 + 1] = 0.88 * bright; pc[n * 3 + 2] = bright;
      }
      pulseGeo.attributes.position.needsUpdate = pulseGeo.attributes.color.needsUpdate = true;
      pulsePts.visible = bright > 0.01;
      under.material.opacity = 0.1 * built;
      liveGlow.position.set(colX(2), 0, -0.6); liveGlow.material.opacity = open * (0.07 + 0.02 * Math.sin(time * 1.6) + 0.16 * Math.sin(Math.PI * fr));

      const bo = sm(3.45, 3.85, q); board.visible = bo > 0.01;
      for (const [fill, edge, f0, e0] of panelMats) { fill.opacity = f0 * bo; edge.opacity = e0 * bo; }
      for (const o of colLabels) o.vis = bo;
      for (const o of rowLabels) o.vis = rowsN % 3 ? 0 : bo;
    };
    fit = (a) => THREE.MathUtils.radToDeg(2 * Math.atan(Math.max(4.3, 6.1 / a) / 16));
  }

  function resize() {
    W = stage.clientWidth || 1; H = stage.clientHeight || 1;
    renderer.setSize(W, H, false);
    camera.aspect = W / H; camera.fov = fit(W / H);
    if (hero && !phone) camera.setViewOffset(W, H, -0.05 * W, 0, W, H); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  function project() {
    for (const o of L) {
      let op = 0;
      if (o.vis > 0.02) {
        v.copy(o.pos).project(camera);
        const sx = (v.x * 0.5 + 0.5) * W, sy = (-v.y * 0.5 + 0.5) * H;
        if (!o.hw) o.hw = o.el.offsetWidth / 2 || 60;
        op = Math.round(o.vis * sm(-6, 20, Math.min(sx - o.hw, W - sx - o.hw)) * 20) / 20;
        if (op > 0) { const tf = `translate(-50%,-50%) translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`; if (tf !== o.tf) { o.tf = tf; o.el.style.transform = tf; } }
      }
      if (op !== o.shown) { o.shown = op; o.el.style.opacity = op; }
    }
  }

  function frame(now) {
    raf = running ? requestAnimationFrame(frame) : 0;
    const dt = Math.min(hero ? 0.25 : 0.1, (now - last) / 1000 || 0.016); last = now; time += dt;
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

  return {
    setProgress(np, immediate) { p = np; if (immediate) pSm = p; },
    signOff(n, immediate) { rounds = n; instant = !!immediate; },
    setScale(i) { setScale(i); },
    onReady(cb) { rendered ? cb() : (readyCb = cb); },
  };
}
