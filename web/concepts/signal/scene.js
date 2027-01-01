// The path: one card of work, four gates, four product stations, one base platform.
// Simple unlit materials, no post-processing; glow is a few additive sprites.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

const C = { cyan: 0x5fe3ff, azure: 0x62a8ff, indigo: 0x8190ff, violet: 0xb593ff, amber: 0xffb454, ink: 0xdfe6ff, fill: 0x0c1434, bg: 0x070b1a };
const css = (n) => '#' + n.toString(16).padStart(6, '0');

const GATES = [
  { x: 0, c: C.cyan, n: '01', t: 'Read' },
  { x: 6, c: C.indigo, n: '02', t: 'Draft' },
  { x: 12, c: C.violet, n: '03', t: 'Check' },
  { x: 18, c: C.amber, n: '04', t: 'You decide', closed: true },
];
const STOPS = [-5, 0.9, 6.9, 12.9, 16.3];
const STATIONS = [
  { x: -3, name: 'Mail Copilot', c: C.cyan, kind: 'mail' },
  { x: 3, name: 'Super Agent', c: C.azure, kind: 'rack' },
  { x: 9, name: 'Agent Room', c: C.indigo, kind: 'room' },
  { x: 15, name: 'TaxTidy', c: C.violet, kind: 'ledger' },
];
const STATION_Z = -3.3;

const pz = (x) => 0.9 * Math.sin(x * 0.19);
const ang = (x) => Math.atan(0.9 * 0.19 * Math.cos(x * 0.19));
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const sm = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const cardXFromP = (p) => {
  const q = Math.min(Math.max(p, 0), 3.9999), i = Math.floor(q);
  return STOPS[i] + (STOPS[i + 1] - STOPS[i]) * sm(0.1, 0.9, q - i);
};

export function createScene({ canvas, labels, stage, phone }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, phone ? 1.25 : 1.5));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(C.bg, 15, 40);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);

  // ── helpers ──
  const basic = (color, opacity = 1, extra = {}) =>
    new THREE.MeshBasicMaterial({ color, ...extra, transparent: opacity < 1 || !!extra.transparent, opacity });
  const edgeBox = (w, h, d, color, fill = C.fill, lineOpacity = 0.95) => {
    const g = new THREE.Group(), geo = new THREE.BoxGeometry(w, h, d);
    g.add(new THREE.Mesh(geo, basic(fill)));
    g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color, transparent: true, opacity: lineOpacity })));
    return g;
  };
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.2, 'rgba(255,255,255,.4)'); r.addColorStop(0.5, 'rgba(255,255,255,.1)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const glow = (color, scale, opacity) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    s.scale.setScalar(scale); return s;
  };
  const ribbon = (x0, x1, width, y, colorAt) => {
    const pos = [], col = [], idx = [], c = new THREE.Color();
    const n = Math.ceil((x1 - x0) / 0.25);
    for (let i = 0; i <= n; i++) {
      const x = x0 + (x1 - x0) * i / n, a = ang(x), nx = -Math.sin(a), nz = Math.cos(a);
      pos.push(x + nx * width / 2, y, pz(x) + nz * width / 2, x - nx * width / 2, y, pz(x) - nz * width / 2);
      c.set(colorAt(x)); col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    return g;
  };

  // ── base platform: consulting & engineering ──
  {
    const geo = new THREE.BoxGeometry(40, 0.5, 11.5);
    const slab = new THREE.Mesh(geo, basic(0x0a1130));
    slab.position.set(10.5, -0.25, -1.1);
    scene.add(slab);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x4a63c8, transparent: true, opacity: 0.8 }));
    e.position.copy(slab.position); scene.add(e);
    const pts = [];
    for (let x = -9.5; x <= 30.5; x += 2) pts.push(x, 0.005, -6.85, x, 0.005, 4.65);
    for (let z = -6.85; z <= 4.66; z += 2.3) pts.push(-9.5, 0.005, z, 30.5, 0.005, z);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    scene.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x1b2964, transparent: true, opacity: 0.7 })));
  }

  // ── the path ──
  const pathColor = (x) => {
    const c = new THREE.Color();
    if (x < 6) return c.set(C.cyan).lerp(new THREE.Color(C.indigo), sm(-2, 6, x));
    if (x < 12) return c.set(C.indigo).lerp(new THREE.Color(C.violet), sm(6, 12, x));
    return c.set(C.violet).lerp(new THREE.Color(C.amber), sm(15.5, 17.8, x));
  };
  scene.add(new THREE.Mesh(ribbon(-9, 18, 0.09, 0.02, pathColor), new THREE.MeshBasicMaterial({ vertexColors: true })));
  scene.add(new THREE.Mesh(ribbon(-9, 18, 0.7, 0.015, pathColor), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false })));
  const exitMat = new THREE.MeshBasicMaterial({ color: C.amber, transparent: true, opacity: 0.14 });
  scene.add(new THREE.Mesh(ribbon(18, 30, 0.09, 0.02, () => 0xffffff), exitMat));

  // ── gates ──
  const gates = GATES.map((G) => {
    const g = new THREE.Group();
    g.position.set(G.x, 0, pz(G.x)); g.rotation.y = -ang(G.x);
    const m = basic(G.c);
    for (const s of [-1, 1]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, 3.1, 0.07), m); post.position.set(0, 1.55, s * 1.35); g.add(post); }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 2.77), m); lintel.position.y = 3.1; g.add(lintel);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.02, 2.6), basic(G.c, 0.35)); sill.position.y = 0.012; g.add(sill);
    const veil = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 3.05), basic(G.c, 0.05, { transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    veil.rotation.y = Math.PI / 2; veil.position.y = 1.525; g.add(veil);
    const halo = glow(G.c, 4.2, 0.16); halo.position.y = 2.1; g.add(halo);
    const leaves = [];
    if (G.closed) {
      for (const s of [-1, 1]) {
        const leaf = new THREE.Group(); leaf.position.z = s * 1.3;
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 3.05), basic(C.amber, 0.16, { transparent: true, side: THREE.DoubleSide, depthWrite: false }));
        panel.rotation.y = Math.PI / 2; panel.position.set(0, 1.525, -s * 0.65); leaf.add(panel);
        for (let i = 0; i < 6; i++) { const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.035, 1.3), m); bar.position.set(0, 0.42 + i * 0.47, -s * 0.65); leaf.add(bar); }
        const stile = new THREE.Mesh(new THREE.BoxGeometry(0.06, 3.05, 0.05), m); stile.position.set(0, 1.525, -s * 1.275); leaf.add(stile);
        g.add(leaf); leaves.push(leaf);
      }
    }
    scene.add(g);
    return { G, veil, halo, leaves };
  });

  // ── product stations ──
  for (const S of STATIONS) {
    const g = new THREE.Group(); g.position.set(S.x, 0, pz(S.x) + STATION_Z); g.rotation.y = 0.35;
    const pad = edgeBox(1.9, 0.08, 1.9, S.c, 0x0d1538, 0.55); pad.position.y = 0.04; g.add(pad);
    if (S.kind === 'mail') {
      for (let i = 0; i < 3; i++) {
        const env = edgeBox(1.05, 0.7, 0.04, S.c); env.position.set(-0.12 + i * 0.12, 0.62 + i * 0.16, 0.3 - i * 0.3); g.add(env);
        if (i === 0) {
          const v = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.525, 0.35, 0.025), new THREE.Vector3(0, -0.02, 0.025), new THREE.Vector3(0.525, 0.35, 0.025)]), new THREE.LineBasicMaterial({ color: S.c }));
          env.add(v);
        }
      }
    } else if (S.kind === 'rack') {
      const rack = edgeBox(0.95, 1.6, 0.95, S.c); rack.position.y = 0.88; g.add(rack);
      for (let i = 0; i < 4; i++) { const slit = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.05), basic(S.c)); slit.position.set(0, 0.42 + i * 0.32, 0.48); g.add(slit); }
      for (const [dx, dz] of [[-0.78, 0.78], [0.78, 0.78], [-0.78, -0.78], [0.78, -0.78]]) { const a = edgeBox(0.24, 0.24, 0.24, S.c); a.position.set(dx, 0.2, dz); g.add(a); }
    } else if (S.kind === 'room') {
      const table = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.06, 32), basic(0x121c4a)); table.position.y = 0.62; g.add(table);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.018, 8, 48), basic(S.c)); ring.rotation.x = Math.PI / 2; ring.position.y = 0.62; g.add(ring);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.56, 8), basic(S.c, 0.5)); stem.position.y = 0.34; g.add(stem);
      for (let i = 0; i < 5; i++) {
        const a = i / 5 * Math.PI * 2 + 0.3, person = i === 0;
        const seat = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), basic(person ? C.amber : S.c)); seat.position.set(Math.cos(a) * 0.78, 0.72, Math.sin(a) * 0.78); g.add(seat);
      }
    } else {
      for (let i = 0; i < 4; i++) { const sheet = edgeBox(1.15, 0.06, 0.9, S.c, C.fill, 0.8); sheet.position.set(i * 0.03, 0.14 + i * 0.11, 0); sheet.rotation.y = i * 0.05; g.add(sheet); }
      [0.32, 0.6, 0.46, 0.82].forEach((h, i) => { const bar = edgeBox(0.16, h, 0.16, S.c, 0x151f55); bar.position.set(-0.36 + i * 0.25, 0.5 + h / 2, 0.1); g.add(bar); });
    }
    const halo = glow(S.c, 3.4, 0.13); halo.position.y = 0.9; g.add(halo);
    scene.add(g);
    // spur from the station to the path
    const geo = new THREE.PlaneGeometry(0.05, -STATION_Z - 1);
    const spur = new THREE.Mesh(geo, basic(S.c, 0.45)); spur.rotation.x = -Math.PI / 2;
    spur.position.set(S.x, 0.015, pz(S.x) + (STATION_Z + 1) / 2 - 0.02); scene.add(spur);
  }

  // ── far points of light, for depth when the camera moves ──
  {
    const n = phone ? 140 : 260, pos = new Float32Array(n * 3);
    let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < n; i++) { pos[i * 3] = -25 + rnd() * 80; pos[i * 3 + 1] = 2 + rnd() * 26; pos[i * 3 + 2] = -55 + rnd() * 40; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xbdd0ff, size: 0.14, transparent: true, opacity: 0.5, fog: false, depthWrite: false })));
  }

  // ── the piece of work ──
  const card = new THREE.Group(); scene.add(card);
  const cardMats = [];
  const cm = (mat, base = 1) => { mat.transparent = true; mat.userData.base = base; mat.depthWrite = false; cardMats.push(mat); return mat; };
  const bodyGeo = new THREE.BoxGeometry(1.6, 1.05, 0.03);
  const bodyMat = cm(new THREE.MeshBasicMaterial({ color: 0x131f58 }), 0.96);
  { const body = new THREE.Mesh(bodyGeo, bodyMat); body.renderOrder = 10; card.add(body); }
  const edgeMat = cm(new THREE.LineBasicMaterial({ color: C.cyan }));
  { const e = new THREE.LineSegments(new THREE.EdgesGeometry(bodyGeo), edgeMat); e.renderOrder = 11; card.add(e); }
  const cardGlow = glow(C.cyan, 4.4, 0.3); cardGlow.position.z = -0.1; card.add(cardGlow);
  const Z = 0.02;
  const bar = (w, h, x, y, color, base = 1, z = Z) => {
    const geo = new THREE.PlaneGeometry(w, h); geo.translate(w / 2, 0, 0);
    const m = new THREE.Mesh(geo, cm(new THREE.MeshBasicMaterial({ color }), base)); m.position.set(x, y, z); m.renderOrder = z > Z ? 13 : 12; card.add(m); return m;
  };
  const flapMat = cm(new THREE.LineBasicMaterial({ color: C.cyan }));
  { const f = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.8, 0.525, Z), new THREE.Vector3(0, 0.0, Z), new THREE.Vector3(0.8, 0.525, Z)]), flapMat); f.renderOrder = 12; card.add(f); }
  const lines = [bar(0.95, 0.05, -0.62, 0.3, C.ink, 0.9), bar(1.15, 0.05, -0.62, 0.17, C.ink, 0.9), bar(0.7, 0.05, -0.62, 0.04, C.ink, 0.9)];
  const draftBlock = bar(1.0, 0.36, -0.62, -0.27, C.indigo, 0.3);
  const draftStripe = bar(0.05, 0.36, -0.71, -0.27, C.indigo, 1);
  const draftLines = [bar(0.8, 0.045, -0.54, -0.2, C.ink, 0.9, Z + 0.004), bar(0.5, 0.045, -0.54, -0.33, C.ink, 0.9, Z + 0.004)];
  const tick = new THREE.Group(); tick.position.set(0.5, 0.24, Z); card.add(tick);
  { const m = cm(new THREE.MeshBasicMaterial({ color: C.cyan }));
    const a = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.05), m); a.rotation.z = -Math.PI / 4; a.position.set(-0.085, -0.035, 0); a.renderOrder = 13; tick.add(a);
    const b = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.05), m); b.rotation.z = Math.PI / 3.4; b.position.set(0.05, 0.03, 0); b.renderOrder = 13; tick.add(b); }
  const seal = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.14, 40), cm(new THREE.MeshBasicMaterial({ color: C.amber })));
  seal.position.set(0.58, -0.27, Z); seal.renderOrder = 13; card.add(seal);

  // ── HTML labels projected from 3D points ──
  const L = [];
  const label = (cls, html, pos, color) => {
    const el = document.createElement('span'); el.className = 'l3d ' + cls; el.innerHTML = html;
    if (color) el.style.color = color; el.style.opacity = '0';
    labels.appendChild(el);
    const o = { el, pos, shown: -1, tf: '', far: cls === 'l3d--station' ? [10, 15] : [17, 25], hw: 0, pri: cls === 'l3d--card' ? 0 : cls === 'l3d--gate' ? 1 : cls === 'l3d--station' ? 2 : 3, d: 0, sx: 0, sy: 0, op: 0 }; L.push(o); return o;
  };
  const gateLabels = GATES.map((G) => label('l3d--gate', `<b>${G.n}</b> ${G.t}`, new THREE.Vector3(G.x, 3.75, pz(G.x)), css(G.c)));
  STATIONS.forEach((S) => label('l3d--station', S.name, new THREE.Vector3(S.x, 2.55, pz(S.x) + STATION_Z), css(S.c)));
  [-2.5, 6.2, 15.2].forEach((x) => label('l3d--base', 'Consulting &amp; engineering', new THREE.Vector3(x, 0.02, pz(x) + 2.7)));
  const cardLabel = label('l3d--card', 'Incoming', new THREE.Vector3());
  let cardText = '';

  // ── state ──
  let p = 0, camX = STOPS[0], pSm = 0, cardX = STOPS[0];
  let approved = false, since = 0, flyFrom = 0, door = 0, sealAmt = 0, cardAlpha = 1, sent = false;
  let W = 1, H = 1, running = false, raf = 0, last = 0, time = 0, rendered = false, readyCb = null;
  const v = new THREE.Vector3(), look = new THREE.Vector3(), col = new THREE.Color(), tmp = new THREE.Color();

  function resize() {
    W = stage.clientWidth || 1; H = stage.clientHeight || 1;
    renderer.setSize(W, H, false);
    const a = W / H;
    camera.aspect = a;
    camera.fov = a < 1.15 ? Math.min(64, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(23)) / a))) : 40;
    camera.updateProjectionMatrix();
  }

  function update(dt) {
    const k = 1 - Math.exp(-dt * 4.5);
    pSm += (p - pSm) * k;
    camX += (cardXFromP(p) - camX) * k;

    // doors + approval
    door += ((approved ? 1 : 0) - door) * (1 - Math.exp(-dt * (approved ? 3.2 : 6)));
    if (approved) {
      since += dt;
      sealAmt = sm(0, 0.35, since);
      const f = clamp01((since - 0.55) / 1.5);
      cardX = flyFrom + 13.5 * f * f * f;
      cardAlpha = 1 - sm(0.7, 1, f);
      sent = f >= 1;
    } else {
      cardX = camX; sealAmt += (0 - sealAmt) * k; cardAlpha += (1 - cardAlpha) * k; sent = false;
    }

    // card pose + what has been done to it
    const read = sm(-1.0, 0.9, cardX), draft = sm(5.0, 6.9, cardX), check = sm(11.0, 12.9, cardX);
    card.visible = cardAlpha > 0.01;
    card.position.set(cardX, 1.32 + Math.sin(time * 1.3) * 0.035, pz(cardX));
    card.rotation.set(-0.06, -ang(cardX) - 0.62, 0);
    lines.forEach((m, i) => { m.scale.x = Math.max(0.001, sm(i * 0.22, i * 0.22 + 0.5, read)); });
    flapMat.userData.base = 1 - sm(0, 0.5, read);
    draftBlock.material.userData.base = 0.3 * draft; draftStripe.material.userData.base = draft;
    draftLines.forEach((m, i) => { m.scale.x = Math.max(0.001, sm(0.3 + i * 0.25, 0.75 + i * 0.25, draft)); });
    tick.scale.setScalar(Math.max(0.001, check * (1 + 0.25 * Math.sin(check * Math.PI))));
    seal.scale.setScalar(Math.max(0.001, sealAmt));
    col.set(C.cyan).lerp(tmp.set(C.indigo), draft).lerp(tmp.set(C.violet), check).lerp(tmp.set(C.amber), sealAmt);
    edgeMat.color.copy(col); cardGlow.material.color.copy(col);
    cardGlow.material.opacity = 0.3 * cardAlpha;
    for (const m of cardMats) m.opacity = m.userData.base * cardAlpha;

    // gates respond as the card passes
    for (const g of gates) {
      const near = Math.exp(-Math.pow(cardX - g.G.x, 2) / 1.4) * cardAlpha;
      g.veil.material.opacity = (g.G.closed ? 0.03 : 0.05) + 0.22 * near;
      g.halo.material.opacity = 0.14 + 0.16 * near + (g.G.closed ? 0.06 * Math.sin(time * 1.6) * (1 - door) : 0);
      for (const leaf of g.leaves) leaf.scale.z = Math.max(0.03, 1 - door * 0.97);
    }
    exitMat.opacity = 0.14 + 0.8 * door;

    // camera follows the work; opens wide at the start
    const wide = 1 - sm(0, 1, pSm), push = sm(3, 4, pSm), s = W / H < 1.15 ? 1.08 : 1;
    camera.position.set(camX - 5.9 * s + 2.7 * push - 2.8 * wide, 2.8 * s + 1.7 * wide, pz(camX) + 5.2 * s - 0.5 * push + 2.4 * wide);
    look.set(camX + 3.1 - 1.0 * push, 1.6, pz(camX + 3.1) * 0.6 - 0.35);
    camera.lookAt(look);

    // card label
    let text = 'Incoming', you = false;
    if (approved) { text = sent ? '' : 'Approved'; you = true; }
    else if (cardX > 15.6) { text = 'Waiting for you'; you = true; }
    else if (check > 0.6) text = 'Checked';
    else if (draft > 0.6) text = 'Drafted';
    else if (read > 0.6) text = 'Read';
    if (text !== cardText) { cardText = text; cardLabel.el.textContent = text; cardLabel.el.classList.toggle('is-you', you); }
    cardLabel.pos.set(cardX, 2.22, pz(cardX));
  }

  const placed = [];
  function project() {
    for (const o of L) {
      v.copy(o.pos).project(camera);
      o.d = camera.position.distanceTo(o.pos);
      o.sx = (v.x * 0.5 + 0.5) * W; o.sy = (-v.y * 0.5 + 0.5) * H;
      if (!o.hw) o.hw = o.el.offsetWidth / 2 || 40;
      let op = (v.z > 1 || Math.abs(v.y) > 1.02) ? 0
        : (1 - sm(o.far[0], o.far[1], o.d)) * sm(2.5, 4.5, o.d) * sm(-6, 26, Math.min(o.sx - o.hw, W - o.sx - o.hw));
      if (o === cardLabel) op = cardText ? Math.min(op, cardAlpha) : 0;
      o.op = op;
    }
    // nearer and more important labels win; anything they would touch steps back
    L.sort((m, n) => m.pri - n.pri || m.d - n.d);
    placed.length = 0;
    for (const o of L) {
      let op = o.op;
      if (op > 0.05) {
        const x0 = o.sx - o.hw - 8, x1 = o.sx + o.hw + 8, y0 = o.sy - 18, y1 = o.sy + 18;
        if (placed.some((r) => x0 < r[1] && x1 > r[0] && y0 < r[3] && y1 > r[2])) op = 0;
        else placed.push([x0, x1, y0, y1]);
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
    update(dt);
    renderer.render(scene, camera);
    project();
    if (!rendered) { rendered = true; readyCb && readyCb(); }
  }

  // render only while on screen and the tab is visible
  let onScreen = false;
  const sync = () => {
    const want = onScreen && !document.hidden;
    if (want && !running) { running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
    else if (!want && running) { running = false; cancelAnimationFrame(raf); }
  };
  new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; sync(); }, { rootMargin: '120px' }).observe(stage);
  document.addEventListener('visibilitychange', sync);
  new ResizeObserver(resize).observe(stage);
  resize();

  const setGateLabel = () => { gateLabels[3].el.innerHTML = approved ? '<b>04</b> Sent' : '<b>04</b> You decide'; };

  return {
    setProgress(np, immediate) {
      p = np;
      if (immediate) { pSm = p; camX = cardXFromP(p); }
    },
    approve(immediate) {
      if (approved) return;
      approved = true; since = immediate ? 10 : 0; flyFrom = cardX; if (immediate) door = 1; setGateLabel();
    },
    reset() { approved = false; since = 0; cardAlpha = 0; setGateLabel(); },
    onReady(cb) { rendered ? cb() : (readyCb = cb); },
  };
}
