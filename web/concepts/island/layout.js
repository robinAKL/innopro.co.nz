// Shared island layout. One source of truth for the WebGL scene (scene.js),
// the static SVG fallback (generated from the same primitives) and the labels.
// Pure data and maths: no DOM, no three.js.

export const C = {
  wall: '#fbf4e8', wall2: '#f1e3cf', wall3: '#e7d3b8',
  terra: '#d8745a', coral: '#e8937a', dusty: '#dba48f', slate: '#5c979b', brand: '#1b5b64',
  glass: '#a9d6d9', glassD: '#3c7c86', door: '#2f626b',
  timber: '#dcb684', timberD: '#b88d5e', trunk: '#8b6a53',
  road: '#d9cebf', pad: '#f6ebd7', mark: '#ffffff',
  grassA: '#b9d2a2', grassB: '#aecb99', grassC: '#c6dbae', hillA: '#9fc38f', hillB: '#acca97',
  sand: '#eedbb3', sandL: '#f4e6c6',
  sea: '#1f747c', seaD: '#165a62', shal: '#3c9b9c', shalL: '#74c0b7',
  treeA: '#3c8470', treeB: '#4f9b80', treeC: '#2e7266',
  rock: '#b9b0a5', rockD: '#a39a91', signal: '#ffc531', white: '#ffffff', dark: '#24474d',
  panel: '#2c5f74', rim: '#f3e6cf', rimD: '#e3d0b2', skin: '#e9c3a0', lamp: '#ffeeb8'
};

export const SEA_Y = -0.45, BOARD_R = 12.3, RING = 1.75, EL = 0.62;
export const HUB = { x: 0, z: -0.4 };
export const GATE = { x: 0, z: 3.3 };
export const STOP_Z = GATE.z - 0.55;
export const HILL = { x: -2.24, z: -4.8 };
const nrm = v => { const l = Math.hypot(...v); return v.map(a => a / l); };
export const LIGHT = nrm([0.74, 0.6, 0.32]);

export const coastR = t => 8.7 + 0.65 * Math.sin(2 * t + 0.6) + 0.4 * Math.sin(3 * t - 1.2) + 0.22 * Math.sin(5 * t + 2);
export const LIGHTHOUSE = (() => { const t = Math.PI / 3, r = coastR(t) * 0.86 - 0.25; return { x: r * Math.cos(t), z: r * Math.sin(t) }; })();

function mk(d, doorDist) {
  const dx = HUB.x - d.x, dz = HUB.z - d.z, l = Math.hypot(dx, dz);
  d.ux = dx / l; d.uz = dz / l; d.rot = Math.atan2(dx, dz); d.len = l;
  d.door = [d.x + d.ux * doorDist, d.z + d.uz * doorDist];
  d.phi = Math.atan2(-d.uz, -d.ux);
  d.ring = [HUB.x + RING * Math.cos(d.phi), HUB.z + RING * Math.sin(d.phi)];
  return d;
}

export const DISTRICTS = [
  { id: 'retail', name: 'Retail & supermarkets', short: 'Retail', x: -5.2, z: 3.0, cargo: 'Specials list', col: C.coral, top: 1.5 },
  { id: 'trades', name: 'Trades & installation', short: 'Trades', x: -5.6, z: -2.2, cargo: 'Quote', col: C.slate, top: 1.5 },
  { id: 'office', name: 'Office & accounts', short: 'Office', x: 1.6, z: -5.6, cargo: 'GST figures', col: C.brand, top: 2.7 },
  { id: 'harbour', name: 'Wholesale & hospitality', short: 'Wholesale', x: 5.6, z: -2.6, cargo: 'Order confirmation', col: C.terra, top: 1.5 },
  { id: 'studio', name: 'Software & product teams', short: 'Software', x: 5.6, z: 2.8, cargo: 'Release', col: C.dusty, top: 1.5 }
].map(d => mk(d, 1.65));

export const PRODUCTS = [
  { id: 'mail', n: 1, name: 'Mail Copilot', place: 'Post depot', x: -2.3, z: 3.0, top: 1.15 },
  { id: 'tax', n: 2, name: 'TaxTidy', place: 'Records office', x: 2.2, z: -3.4, top: 1.3 },
  { id: 'super', n: 3, name: 'Super Agent', place: 'Server station', x: -3.9, z: 0.2, top: 1.5 },
  { id: 'room', n: 4, name: 'Agent Room', place: 'Meeting hall', x: 3.7, z: 0.1, top: 1.35 }
].map(d => mk(d, 0.95));

// ---------------------------------------------------------------- roads
const arc = (a0, a1, step = 0.16) => { const o = []; const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / step)); for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; o.push([HUB.x + RING * Math.cos(a), HUB.z + RING * Math.sin(a)]); } return o; };
export const ROADS = [
  { id: 'ring', w: 0.52, pts: arc(0, Math.PI * 2, 0.14) },
  { id: 'exit', w: 0.52, pts: [[0, HUB.z + RING], [0, BOARD_R - 0.05]] },
  ...DISTRICTS.map(d => ({ id: 'spoke-' + d.id, w: 0.5, pts: [d.ring, d.door] })),
  ...PRODUCTS.filter(p => p.id !== 'mail').map(p => ({ id: 'lane-' + p.id, w: 0.32, pts: [p.ring, p.door] })),
  { id: 'lane-mail', w: 0.32, pts: [PRODUCTS[0].door, [0, 2.1]] }
];

// van route: district door -> spoke -> roundabout (clockwise, as in NZ) -> exit road -> stop line; then out over the bridge
export function vanPath(d) {
  let a1 = Math.PI / 2; while (a1 < d.phi) a1 += Math.PI * 2;
  const inPts = [d.door, ...arc(d.phi, a1, 0.14), [0, STOP_Z]];
  const outPts = [[0, STOP_Z], [0, BOARD_R - 0.4]];
  return { in: measure(inPts), out: measure(outPts) };
}
function measure(pts) { const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return { pts, cum, len: cum[cum.length - 1] }; }
export function posAt(path, s) {
  const { pts, cum } = path; s = Math.max(0, Math.min(path.len, s));
  let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
  const t = (s - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]);
  const a = pts[i - 1], b = pts[i];
  return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, dx: b[0] - a[0], dz: b[1] - a[1] };
}

// ---------------------------------------------------------------- primitives
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

function frame(list, tag, x, z, r = 0, y0 = 0, extra = {}) {
  const s = Math.sin(r), c = Math.cos(r);
  const W = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  const add = (k, lx, ly, lz, o) => { const [wx, wz] = W(lx, lz); const p = { ...extra, ...o, k, x: wx, y: y0 + ly, z: wz, r: r + (o.r || 0), tag: o.tag || tag }; list.push(p); return p; };
  return {
    W,
    box: (lx, ly, lz, w, h, d, c, o = {}) => add('box', lx, ly, lz, { ...o, w, h, d, c }),
    gable: (lx, ly, lz, w, h, d, c, o = {}) => add('gable', lx, ly, lz, { ...o, w, h, d, c }),
    mono: (lx, ly, lz, w, h, d, c, o = {}) => add('mono', lx, ly, lz, { ...o, w, h, d, c }),
    cyl: (lx, ly, lz, r1, r2, h, n, c, o = {}) => add('cyl', lx, ly, lz, { ...o, r1, r2, h, n, c }),
    ico: (lx, ly, lz, rad, c, o = {}) => add('ico', lx, ly, lz, { ...o, rad, c })
  };
}

const T = (1 + Math.sqrt(5)) / 2;
const ICO_V = [[-1, T, 0], [1, T, 0], [-1, -T, 0], [1, -T, 0], [0, -1, T], [0, 1, T], [0, -1, -T], [0, 1, -T], [T, 0, -1], [T, 0, 1], [-T, 0, -1], [-T, 0, 1]].map(nrm);
const ICO_F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];

// Returns the outward-facing polygons of a primitive in world space.
export function primFaces(p) {
  let lf = [];
  const w = p.w / 2, d = p.d / 2, h = p.h;
  if (p.k === 'box') {
    const a = [-w, 0, -d], b = [w, 0, -d], c = [w, 0, d], e = [-w, 0, d], A = [-w, h, -d], B = [w, h, -d], Cc = [w, h, d], E = [-w, h, d];
    lf = [[A, E, Cc, B], [e, c, Cc, E], [b, a, A, B], [c, b, B, Cc], [a, e, E, A]];
  } else if (p.k === 'gable') {
    const A = [-w, 0, d], B = [w, 0, d], R1 = [w, h, 0], R0 = [-w, h, 0], Cc = [w, 0, -d], D = [-w, 0, -d];
    lf = [[A, B, R1, R0], [Cc, D, R0, R1], [B, Cc, R1], [D, A, R0]];
  } else if (p.k === 'mono') {
    const A = [-w, 0, d], B = [w, 0, d], Ct = [w, h, -d], Dt = [-w, h, -d], Cb = [w, 0, -d], Db = [-w, 0, -d];
    lf = [[A, B, Ct, Dt], [Cb, Db, Dt, Ct], [B, Cb, Ct], [Db, A, Dt]];
  } else if (p.k === 'cyl') {
    const n = p.n, a0 = p.a0 || 0, bot = [], top = [];
    for (let i = 0; i < n; i++) { const a = a0 + i / n * Math.PI * 2; bot.push([Math.cos(a) * p.r1, 0, Math.sin(a) * p.r1]); top.push([Math.cos(a) * p.r2, h, Math.sin(a) * p.r2]); }
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; lf.push(p.r2 > 0.001 ? [bot[i], bot[j], top[j], top[i]] : [bot[i], bot[j], [0, h, 0]]); }
    if (p.r2 > 0.001) lf.push(top.slice().reverse());
  } else if (p.k === 'ico') {
    const sc = p.s || [1, 1, 1];
    const v = ICO_V.map(q => [q[0] * p.rad * sc[0], q[1] * p.rad * sc[1], q[2] * p.rad * sc[2]]);
    lf = ICO_F.map(f => f.map(i => v[i]));
  }
  const s = Math.sin(p.r || 0), c = Math.cos(p.r || 0);
  const tr = q => [p.x + q[0] * c + q[2] * s, p.y + q[1], p.z - q[0] * s + q[2] * c];
  const faces = lf.map(f => f.map(tr));
  // make every face wind counter-clockwise seen from outside
  let cx = 0, cy = 0, cz = 0, cn = 0;
  for (const f of faces) for (const q of f) { cx += q[0]; cy += q[1]; cz += q[2]; cn++; }
  cx /= cn; cy /= cn; cz /= cn;
  return faces.map(f => {
    const n = faceNormal(f); let fx = 0, fy = 0, fz = 0;
    for (const q of f) { fx += q[0]; fy += q[1]; fz += q[2]; }
    fx = fx / f.length - cx; fy = fy / f.length - cy; fz = fz / f.length - cz;
    const flat = p.k === 'box' && p.h < 0.001;
    if (!flat && n[0] * fx + n[1] * fy + n[2] * fz < 0) f.reverse();
    return { pts: f, c: p.c };
  });
}
export function faceNormal(f) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length]; nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]); }
  const l = Math.hypot(nx, ny, nz) || 1; return [nx / l, ny / l, nz / l];
}

// local-space kits reused by the scene (dynamic) and the static illustration (placed)
export function vanPrims(col) {
  const l = []; const f = frame(l, 'van', 0, 0, 0);
  f.box(0, 0.02, 0, 0.27, 0.07, 0.5, C.dark);
  f.box(0, 0.07, -0.04, 0.29, 0.2, 0.42, C.white);
  f.box(0, 0.07, 0.2, 0.29, 0.12, 0.1, C.white);
  f.box(0, 0.16, 0.185, 0.27, 0.09, 0.09, C.glassD);
  f.box(0, 0.27, -0.06, 0.2, 0.09, 0.26, col);
  return l;
}
export function armPrims() {
  const l = []; const f = frame(l, 'arm', 0, 0, 0);
  for (let i = 0; i < 5; i++) f.box(-0.1 - i * 0.19, -0.03, 0, 0.19, 0.06, 0.06, i % 2 ? C.white : C.signal);
  f.box(0.06, -0.05, 0, 0.14, 0.1, 0.09, C.dark);
  return l;
}
export const ARM_PIVOT = [GATE.x + 0.46, 0.36, GATE.z];
export const LAMP_POS = [GATE.x - 0.52, 0.62, GATE.z - 0.28];
export function place(prims, x, y, z, r, extra = {}) {
  const s = Math.sin(r), c = Math.cos(r);
  return prims.map(p => ({ ...p, ...extra, x: x + p.x * c + p.z * s, y: y + p.y, z: z - p.x * s + p.z * c, r: (p.r || 0) + r }));
}

function tree(list, rnd, x, z, s = 1, kind = 'bush', tag = 'trees') {
  const f = frame(list, tag, x, z, rnd() * 6.28);
  if (kind === 'pine') {
    f.cyl(0, 0, 0, 0.05 * s, 0.035 * s, 0.5 * s, 5, C.trunk);
    for (let i = 0; i < 4; i++) f.cyl(0, (0.28 + i * 0.27) * s, 0, (0.36 - i * 0.075) * s, 0, 0.34 * s, 6, i % 2 ? C.treeA : C.treeC, { a0: i * 0.5 });
  } else {
    const col = [C.treeA, C.treeB, C.treeC][Math.floor(rnd() * 3)];
    f.cyl(0, 0, 0, 0.055 * s, 0.04 * s, 0.3 * s, 5, C.trunk);
    f.ico(0, 0.52 * s, 0, 0.34 * s, col, { s: [1, 0.86, 1] });
    f.ico(0.16 * s, 0.38 * s, 0.1 * s, 0.22 * s, col === C.treeB ? C.treeA : C.treeB, { s: [1, 0.85, 1], nosvg: 1 });
  }
}

function build() {
  const L = []; const rnd = rng(20270101);
  const D = Object.fromEntries(DISTRICTS.map(d => [d.id, d])), P = Object.fromEntries(PRODUCTS.map(d => [d.id, d]));
  const flat = { flat: 1 };

  // ---- INNOPRO works (centre)
  { const f = frame(L, 'hub', HUB.x, HUB.z, 0);
    f.cyl(0, 0, 0, 1.42, 1.42, 0.05, 28, C.pad, flat);
    f.box(0, 0.05, -0.1, 1.5, 0.72, 1.15, C.wall);
    for (let i = 0; i < 3; i++) f.mono(-0.5 + i * 0.5, 0.77, -0.1, 1.15, 0.3, 0.5, C.brand, { r: -Math.PI / 2 });
    f.box(0, 0.05, 0.49, 0.5, 0.42, 0.04, C.door);
    f.box(-0.5, 0.3, 0.485, 0.3, 0.22, 0.03, C.glass, { nosvg: 1 }); f.box(0.5, 0.3, 0.485, 0.3, 0.22, 0.03, C.glass, { nosvg: 1 });
    f.box(0.62, 0.05, -0.82, 0.44, 1.55, 0.44, C.wall2);
    f.box(0.62, 1.6, -0.82, 0.54, 0.09, 0.54, C.brand);
    f.box(0.62, 1.69, -0.82, 0.035, 0.75, 0.035, C.white);
    f.box(0.84, 2.16, -0.82, 0.42, 0.26, 0.025, C.brand);
    f.box(-0.75, 0.05, 0.75, 0.3, 0.16, 0.3, C.timber, { nosvg: 1 }); f.box(-0.45, 0.05, 0.8, 0.22, 0.12, 0.22, C.timberD, { nosvg: 1 });
  }

  // ---- Retail: supermarket, small shop, car park
  { const d = D.retail, f = frame(L, 'retail', d.x, d.z, d.rot);
    f.box(0, 0, 0.1, 3.7, 0.04, 3.2, C.pad, flat);
    f.box(0.35, 0.04, -0.55, 2.4, 0.85, 1.5, C.wall);
    f.box(0.35, 0.89, -0.55, 2.52, 0.11, 1.62, C.coral);
    f.box(0.35, 1.0, -0.55, 2.2, 0.025, 1.3, C.wall2);
    f.box(0.35, 0.1, 0.21, 2.0, 0.42, 0.04, C.glass);
    f.box(0.35, 0.56, 0.42, 2.2, 0.05, 0.42, C.slate);
    f.box(0.35, 1.0, 0.1, 1.25, 0.34, 0.08, C.terra);
    f.box(0.35, 1.1, 0.145, 0.85, 0.12, 0.02, C.white, { nosvg: 1 });
    f.box(0.9, 1.02, -0.9, 0.5, 0.16, 0.4, C.wall3, { nosvg: 1 });
    f.box(-1.42, 0.04, -0.6, 0.8, 0.55, 0.85, C.wall2);
    f.gable(-1.42, 0.59, -0.6, 0.86, 0.36, 0.98, C.terra, { r: Math.PI / 2 });
    f.box(-1.42, 0.38, -0.1, 0.8, 0.04, 0.24, C.coral, { nosvg: 1 });
    [[-1.2, 1.05, C.slate], [-0.6, 1.05, C.coral], [0.55, 1.05, C.wall3], [1.15, 1.05, C.dusty]].forEach(([x, z, c]) => { f.box(x, 0.04, z, 0.24, 0.13, 0.46, c); f.box(x, 0.17, z - 0.03, 0.22, 0.09, 0.24, C.glassD, { nosvg: 1 }); });
    for (let i = 0; i < 5; i++) f.box(-1.5 + i * 0.6 + 0.3, 0.041, 1.05, 0.03, 0.004, 0.55, C.mark, { nosvg: 1, flat: 1 });
  }

  // ---- Trades: workshop, lean-to, timber
  { const d = D.trades, f = frame(L, 'trades', d.x, d.z, d.rot);
    f.box(0, 0, 0.1, 3.5, 0.04, 3.1, C.pad, flat);
    f.box(0.35, 0.04, -0.6, 2.0, 0.78, 1.4, C.wall2);
    f.gable(0.35, 0.82, -0.6, 2.14, 0.46, 1.6, C.slate);
    f.box(-0.12, 0.04, 0.11, 0.62, 0.56, 0.04, C.door); f.box(0.82, 0.04, 0.11, 0.62, 0.56, 0.04, C.door);
    f.box(-1.2, 0.04, -0.75, 0.9, 0.5, 1.0, C.wall3);
    f.mono(-1.2, 0.54, -0.75, 0.98, 0.26, 1.1, C.terra, { r: Math.PI });
    f.box(-1.15, 0.04, 0.72, 0.85, 0.12, 0.3, C.timber); f.box(-1.2, 0.16, 0.72, 0.7, 0.1, 0.26, C.timberD);
    f.box(-1.1, 0.26, 0.72, 0.6, 0.08, 0.22, C.timber, { nosvg: 1 });
    f.box(1.45, 0.04, 0.55, 0.5, 0.05, 0.9, C.timberD, { nosvg: 1 });
    f.box(1.45, 0.09, 0.55, 0.06, 0.55, 0.8, C.glass); f.box(1.58, 0.09, 0.55, 0.05, 0.48, 0.7, C.wall);
    f.box(0.1, 0.04, 1.0, 0.08, 0.3, 0.5, C.timber, { nosvg: 1, r: 0.5 }); f.box(0.5, 0.04, 1.0, 0.08, 0.3, 0.5, C.timber, { nosvg: 1, r: -0.5 });
    f.box(0.3, 0.32, 1.0, 0.8, 0.04, 0.34, C.timber);
  }

  // ---- Office & accounts: tower and wing
  { const d = D.office, f = frame(L, 'office', d.x, d.z, d.rot);
    f.box(0, 0, 0.15, 3.3, 0.04, 2.9, C.pad, flat);
    f.box(-0.55, 0.04, -0.4, 1.3, 2.3, 1.2, C.wall);
    for (let i = 0; i < 4; i++) f.box(-0.55, 0.36 + i * 0.5, -0.4, 1.33, 0.2, 1.23, C.glassD);
    f.box(-0.55, 2.34, -0.4, 1.4, 0.08, 1.3, C.terra);
    f.box(-0.75, 2.42, -0.55, 0.42, 0.2, 0.42, C.wall3);
    f.box(0.72, 0.04, -0.3, 1.2, 1.1, 1.0, C.wall2);
    for (let i = 0; i < 2; i++) f.box(0.72, 0.34 + i * 0.45, -0.3, 1.23, 0.18, 1.03, C.glassD);
    f.box(0.72, 1.14, -0.3, 1.3, 0.07, 1.1, C.coral);
    f.ico(0.95, 1.36, -0.35, 0.2, C.treeB, { s: [1, 0.8, 1], nosvg: 1 });
    f.box(-0.55, 0.5, 0.36, 0.7, 0.05, 0.34, C.terra);
    f.box(-0.55, 0.04, 0.21, 0.4, 0.42, 0.03, C.door, { nosvg: 1 });
    tree(L, rnd, ...f.W(1.25, 0.75), 0.75); tree(L, rnd, ...f.W(-1.35, 0.8), 0.7);
  }

  // ---- Wholesale & hospitality: warehouse, cafe, quay
  { const d = D.harbour, f = frame(L, 'harbour', d.x, d.z, d.rot);
    f.box(0, 0, -0.1, 3.8, 0.04, 3.5, C.pad, flat);
    f.box(-0.8, 0.04, -0.25, 1.7, 0.74, 1.25, C.wall2);
    f.gable(-0.8, 0.78, -0.25, 1.82, 0.44, 1.42, C.coral);
    f.box(-0.8, 0.04, 0.385, 0.75, 0.52, 0.04, C.door);
    f.box(1.05, 0.04, 0.3, 0.95, 0.55, 0.8, C.wall);
    f.box(1.05, 0.59, 0.3, 1.05, 0.08, 0.9, C.terra);
    f.box(1.05, 0.44, 0.86, 0.95, 0.04, 0.36, C.coral);
    [[0.75, 1.32], [1.35, 1.3]].forEach(([x, z]) => { f.cyl(x, 0.04, z, 0.015, 0.015, 0.34, 4, C.dark, { nosvg: 1 }); f.cyl(x, 0.32, z, 0.2, 0, 0.12, 6, C.wall); f.cyl(x, 0.04, z, 0.1, 0.1, 0.14, 6, C.timber, { nosvg: 1 }); });
    f.box(0.55, 0.04, -1.3, 0.72, 0.28, 0.3, C.slate); f.box(1.35, 0.04, -1.3, 0.72, 0.28, 0.3, C.coral); f.box(0.95, 0.32, -1.3, 0.72, 0.28, 0.3, C.dusty);
    // wharf, crane, ship, tank: the harbour crew's kit
    const g = frame(L, 'crew', d.x, d.z, d.rot);
    g.box(0.3, -0.1, -3.45, 0.95, 0.12, 3.7, C.timber, flat);
    for (let i = 0; i < 5; i++) for (const sx of [-0.12, 0.72]) g.cyl(sx, -0.8, -2.2 - i * 0.75, 0.05, 0.05, 0.72, 5, C.timberD, { nosvg: i % 2 });
    g.box(0.0, 0.02, -3.9, 0.08, 1.35, 0.08, C.slate); g.box(0.6, 0.02, -3.9, 0.08, 1.35, 0.08, C.slate);
    g.box(0.0, 0.02, -3.5, 0.08, 1.35, 0.08, C.slate, { nosvg: 1 }); g.box(0.6, 0.02, -3.5, 0.08, 1.35, 0.08, C.slate, { nosvg: 1 });
    g.box(0.3, 1.37, -3.7, 0.8, 0.1, 0.55, C.slate);
    g.box(0.95, 1.47, -3.7, 2.5, 0.09, 0.12, C.brand);
    g.box(0.3, 1.47, -3.7, 0.34, 0.24, 0.3, C.wall);
    g.box(1.7, 0.9, -3.7, 0.02, 0.57, 0.02, C.dark, { nosvg: 1 });
    g.box(1.7, 0.68, -3.7, 0.42, 0.22, 0.24, C.coral);
    g.box(1.7, -0.5, -3.6, 0.6, 0.34, 2.0, C.brand);
    g.box(1.7, -0.16, -4.3, 0.5, 0.36, 0.4, C.wall); g.box(1.7, 0.2, -4.3, 0.3, 0.12, 0.25, C.terra, { nosvg: 1 });
    g.box(1.7, -0.16, -3.35, 0.44, 0.2, 0.8, C.dusty);
    g.cyl(-1.45, 0.04, -1.3, 0.32, 0.32, 0.5, 8, C.wall); g.cyl(-1.45, 0.54, -1.3, 0.32, 0.1, 0.12, 8, C.coral);
    g.box(-0.9, 0.1, -1.55, 1.1, 0.05, 0.05, C.slate, { nosvg: 1 }); g.box(-0.1, 0.02, -2.6, 0.05, 0.05, 2.1, C.slate, { nosvg: 1 });
  }

  // ---- Software & product teams: studio
  { const d = D.studio, f = frame(L, 'studio', d.x, d.z, d.rot);
    f.box(0, 0, 0.15, 3.2, 0.04, 2.9, C.pad, flat);
    f.box(0.2, 0.04, -0.35, 1.9, 0.7, 1.1, C.wall);
    f.mono(0.2, 0.74, -0.35, 2.0, 0.42, 1.22, C.slate);
    f.box(0.2, 0.1, 0.205, 1.55, 0.5, 0.04, C.glass);
    f.box(-1.05, 0.04, 0.25, 0.85, 0.5, 0.85, C.wall2, { r: 0.28 });
    f.box(-1.05, 0.54, 0.25, 0.93, 0.07, 0.93, C.coral, { r: 0.28 });
    f.box(-1.05, 0.12, 0.69, 0.5, 0.3, 0.03, C.glass, { r: 0.28, nosvg: 1 });
    f.box(0.95, 0.9, -0.6, 0.03, 0.8, 0.03, C.dark, { nosvg: 1 }); f.ico(0.95, 1.72, -0.6, 0.06, C.coral, { nosvg: 1 });
    f.cyl(-0.45, 1.0, -0.6, 0.02, 0.18, 0.1, 6, C.wall, { nosvg: 1 });
    f.box(0.9, 0.04, 0.85, 1.0, 0.05, 0.6, C.timber); f.box(0.9, 0.09, 0.85, 0.5, 0.2, 0.08, C.glassD, { nosvg: 1 });
    tree(L, rnd, ...f.W(-1.3, -0.85), 0.8); tree(L, rnd, ...f.W(1.4, -0.9), 0.7);
  }

  // ---- Mail Copilot: post depot
  { const d = P.mail, f = frame(L, 'mail', d.x, d.z, d.rot);
    f.box(0, 0, 0.05, 1.9, 0.04, 1.7, C.pad, flat);
    f.box(0, 0.04, -0.2, 1.3, 0.6, 0.85, C.wall);
    f.gable(0, 0.64, -0.2, 1.42, 0.36, 1.0, C.terra);
    f.box(-0.25, 0.04, 0.235, 0.36, 0.4, 0.03, C.door);
    f.box(0.28, 0.25, 0.235, 0.42, 0.24, 0.03, C.glass, { nosvg: 1 });
    f.box(0.75, 0.04, 0.62, 0.17, 0.32, 0.17, C.terra); f.box(0.75, 0.36, 0.62, 0.21, 0.05, 0.21, C.coral, { nosvg: 1 });
    f.box(-0.62, 0.04, 0.55, 0.26, 0.2, 0.26, C.timber); f.box(-0.38, 0.04, 0.62, 0.2, 0.14, 0.2, C.timberD, { nosvg: 1 }); f.box(-0.6, 0.24, 0.55, 0.18, 0.13, 0.18, C.timberD, { nosvg: 1 });
    f.box(0, 0.66, 0.29, 0.5, 0.26, 0.03, C.white);
  }

  // ---- TaxTidy: records office
  { const d = P.tax, f = frame(L, 'tax', d.x, d.z, d.rot);
    f.box(0, 0, 0.05, 1.9, 0.04, 1.7, C.pad, flat);
    f.box(0, 0.04, 0, 1.5, 0.09, 1.25, C.wall3);
    f.box(0, 0.13, -0.15, 1.2, 0.62, 0.8, C.wall);
    for (let i = 0; i < 4; i++) f.cyl(-0.48 + i * 0.32, 0.13, 0.42, 0.055, 0.055, 0.62, 6, C.white);
    f.box(0, 0.75, 0, 1.36, 0.07, 1.12, C.wall2);
    f.gable(0, 0.82, 0, 1.12, 0.3, 1.36, C.slate, { r: Math.PI / 2 });
    f.box(0, 0.13, 0.255, 0.3, 0.42, 0.03, C.door, { nosvg: 1 });
  }

  // ---- Super Agent: the island's own server and power station
  { const d = P.super, f = frame(L, 'super', d.x, d.z, d.rot);
    f.box(0, 0, 0.05, 2.0, 0.04, 1.8, C.pad, flat);
    f.box(-0.45, 0.04, -0.25, 0.75, 0.6, 0.75, C.wall);
    f.box(-0.45, 0.64, -0.25, 0.85, 0.08, 0.85, C.brand);
    for (let i = 0; i < 3; i++) f.box(-0.45, 0.16 + i * 0.14, 0.13, 0.5, 0.05, 0.03, C.dark, { nosvg: 1 });
    for (let i = 0; i < 3; i++) f.mono(0.5, 0.04, -0.55 + i * 0.46, 0.7, 0.2, 0.36, C.panel);
    f.box(-0.55, 0.04, 0.55, 0.22, 0.3, 0.2, C.white); f.box(-0.28, 0.04, 0.55, 0.22, 0.3, 0.2, C.white, { nosvg: 1 });
    f.box(-0.78, 0.72, -0.5, 0.04, 0.85, 0.04, C.dark); f.ico(-0.78, 1.6, -0.5, 0.06, C.coral);
    f.box(-0.78, 1.25, -0.5, 0.26, 0.03, 0.03, C.dark, { nosvg: 1 });
  }

  // ---- Agent Room: meeting hall
  { const d = P.room, f = frame(L, 'room', d.x, d.z, d.rot);
    f.cyl(0, 0, 0, 1.0, 1.0, 0.04, 20, C.pad, flat);
    f.cyl(0, 0.04, -0.1, 0.62, 0.62, 0.55, 8, C.wall, { a0: Math.PI / 8 });
    f.cyl(0, 0.59, -0.1, 0.76, 0.16, 0.4, 8, C.terra, { a0: Math.PI / 8 });
    f.cyl(0, 0.99, -0.1, 0.13, 0.13, 0.12, 8, C.wall, { a0: Math.PI / 8 });
    f.cyl(0, 1.11, -0.1, 0.18, 0, 0.16, 8, C.coral, { a0: Math.PI / 8 });
    f.box(0, 0.04, 0.47, 0.26, 0.38, 0.04, C.door);
    [[-0.7, 0.45, 0.6], [0.7, 0.45, -0.6], [0, 0.82, 0]].forEach(([x, z, r]) => f.box(x, 0.04, z, 0.36, 0.08, 0.12, C.timber, { r, nosvg: 1 }));
  }

  // ---- The checkpoint: booth, person, flag (barrier arm and lamp are dynamic in 3D)
  { const f = frame(L, 'gate', GATE.x, GATE.z, 0);
    f.box(0, 0.021, 0, 1.9, 0.02, 1.5, C.pad, flat);
    f.box(0, 0.045, -0.42, 0.52, 0.006, 0.08, C.signal, flat);
    f.box(0.86, 0.04, 0, 0.5, 0.56, 0.5, C.wall);
    f.box(0.86, 0.3, 0, 0.52, 0.17, 0.52, C.glassD);
    f.box(0.86, 0.6, 0, 0.66, 0.08, 0.66, C.signal);
    f.box(0.46, 0.04, 0, 0.1, 0.36, 0.1, C.white);
    f.box(-0.48, 0.04, 0, 0.07, 0.28, 0.07, C.white);
    f.box(-0.52, 0.04, -0.28, 0.04, 0.54, 0.04, C.dark);
    // the person who approves
    f.cyl(0.5, 0.04, 0.34, 0.05, 0.05, 0.14, 6, C.dark);
    f.cyl(0.5, 0.18, 0.34, 0.075, 0.06, 0.17, 6, C.signal);
    f.ico(0.5, 0.41, 0.34, 0.06, C.skin);
    f.box(1.28, 0.04, -0.3, 0.04, 1.55, 0.04, C.white);
    f.box(1.52, 1.27, -0.3, 0.44, 0.27, 0.025, C.signal);
    L.push(...place(armPrims(), ARM_PIVOT[0], ARM_PIVOT[1], ARM_PIVOT[2], 0, { tag: 'gate', stat: 1 }));
    L.push({ k: 'ico', x: LAMP_POS[0], y: LAMP_POS[1], z: LAMP_POS[2], r: 0, rad: 0.07, c: C.signal, tag: 'gate', stat: 1 });
  }

  // ---- bridge off the island
  { const f = frame(L, 'roads', 0, 0, 0); const z0 = 7.5, z1 = BOARD_R - 0.05, zm = (z0 + z1) / 2, len = z1 - z0;
    f.box(0, -0.1, zm, 0.74, 0.115, len, C.wall3, flat);
    f.box(-0.39, 0.0, zm, 0.05, 0.14, len, C.wall); f.box(0.39, 0.0, zm, 0.05, 0.14, len, C.wall);
    for (let z = 8.9; z < z1 - 0.5; z += 1.25) f.box(0, -0.85, z, 0.55, 0.75, 0.22, C.wall2);
  }

  // ---- lighthouse on the cape
  { const f = frame(L, 'light', LIGHTHOUSE.x, LIGHTHOUSE.z, 0.4);
    f.ico(-0.1, 0.02, 0, 0.62, C.rock, { s: [1.2, 0.35, 1.1] }); f.ico(0.55, -0.05, 0.35, 0.4, C.rockD, { s: [1, 0.5, 1] }); f.ico(-0.6, -0.1, 0.5, 0.35, C.rockD, { s: [1, 0.5, 1], nosvg: 1 });
    const seg = (y, h, c) => { const r = yy => 0.3 - yy * 0.06; f.cyl(0, y, 0, r(y), r(y + h), h, 8, c); };
    seg(0.15, 0.55, C.white); seg(0.7, 0.4, C.terra); seg(1.1, 0.55, C.white);
    f.cyl(0, 1.65, 0, 0.3, 0.3, 0.06, 8, C.dark);
    f.cyl(0, 1.71, 0, 0.15, 0.15, 0.22, 8, C.lamp);
    f.cyl(0, 1.93, 0, 0.22, 0, 0.2, 8, C.terra);
    f.box(0.65, 0.04, -0.55, 0.5, 0.34, 0.42, C.wall); f.gable(0.65, 0.38, -0.55, 0.58, 0.2, 0.5, C.coral);
  }

  // ---- the hill and its survey point
  { const f = frame(L, 'hill', HILL.x, HILL.z, 0.3);
    f.cyl(0, 0, 0, 1.7, 1.05, 0.75, 9, C.hillA);
    f.cyl(0.1, 0.75, 0.05, 1.05, 0.5, 0.5, 8, C.hillB, { a0: 0.3 });
    f.box(0.1, 1.25, 0.05, 0.03, 0.3, 0.03, C.dark, { nosvg: 1 });
    f.cyl(0.1, 1.43, 0.05, 0.16, 0, 0.26, 4, C.white);
    f.cyl(0.1, 1.25, 0.05, 0.22, 0.12, 0.05, 4, C.dark, { nosvg: 1 });
    tree(L, rnd, ...f.W(-0.9, 0.9), 0.7, 'bush', 'hill'); tree(L, rnd, ...f.W(1.15, -0.5), 0.6, 'bush', 'hill');
  }

  // ---- power and network: poles beside every district road
  { DISTRICTS.forEach(d => {
      const px = -d.uz, pz = d.ux; const pts = [];
      [0.3, 0.55, 0.8].forEach(t => { const x = d.ring[0] + (d.door[0] - d.ring[0]) * t + px * 0.5, z = d.ring[1] + (d.door[1] - d.ring[1]) * t + pz * 0.5; pts.push([x, z]);
        const f = frame(L, 'power', x, z, d.rot); f.box(0, 0, 0, 0.05, 0.8, 0.05, C.timberD); f.box(0, 0.7, 0, 0.32, 0.04, 0.04, C.timberD, { nosvg: 1 }); });
      for (let i = 0; i < 2; i++) { const a = pts[i], b = pts[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (const off of [-0.13, 0.13]) { const f = frame(L, 'power', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d.rot); f.box(off, 0.73, 0, 0.014, 0.014, len, C.dark, { nosvg: 1 }); } }
    });
  }

  // ---- routes: signposts at the roundabout, centre lines
  { DISTRICTS.forEach(d => {
      const px = d.uz, pz = -d.ux; const x = d.ring[0] - d.ux * 0.55 + px * 0.42, z = d.ring[1] - d.uz * 0.55 + pz * 0.42;
      const f = frame(L, 'routes', x, z, d.rot);
      f.box(0, 0, 0, 0.04, 0.55, 0.04, C.dark); f.box(0.1, 0.4, 0, 0.34, 0.12, 0.03, C.brand); f.box(-0.08, 0.26, 0, 0.3, 0.1, 0.03, C.white, { nosvg: 1 });
      const n = Math.floor((d.len - RING - 1.65) / 0.55);
      for (let i = 0; i < n; i++) { const t = 0.5 + i * 0.55; const g = frame(L, 'routes', d.ring[0] - d.ux * t, d.ring[1] - d.uz * t, d.rot); g.box(0, 0.024, 0, 0.035, 0.004, 0.26, C.mark, { nosvg: 1, flat: 1 }); }
    });
    for (let z = HUB.z + RING + 0.45; z < BOARD_R - 0.4; z += 0.55) { if (Math.abs(z - GATE.z) < 0.7) continue; const g = frame(L, 'routes', 0, z, 0); g.box(0, 0.024, 0, 0.035, 0.004, 0.26, C.mark, { nosvg: 1, flat: 1 }); }
  }

  // ---- Norfolk pines along the front and a small park
  { [[3.0, 5.9, 1.25], [3.75, 5.3, 1.05], [2.6, 6.6, 0.9]].forEach(([x, z, s]) => tree(L, rnd, x, z, s, 'pine'));
    for (let i = 0; i < 4; i++) { const t = 1.92 + i * 0.12, r = coastR(t) * 0.79; tree(L, rnd, r * Math.cos(t), r * Math.sin(t), 1.0 + (i % 2) * 0.15, 'pine'); }
    const f = frame(L, 'trees', 3.1, 5.0, 0.6); f.box(0, 0.02, 0, 0.5, 0.09, 0.14, C.timber, { nosvg: 1 });
  }

  // ---- scattered bush
  { const keep = [...DISTRICTS.map(d => [d.x, d.z, 2.45]), ...PRODUCTS.map(p => [p.x, p.z, 1.45]), [HUB.x, HUB.z, 2.5], [HILL.x, HILL.z, 2.0], [GATE.x, GATE.z, 2.1], [GATE.x, GATE.z + 2, 1.6], [GATE.x, GATE.z + 4, 1.3], [LIGHTHOUSE.x, LIGHTHOUSE.z, 1.2], [3.2, 5.8, 1.4], [-2.9, 6.4, 1.7]];
    const segs = []; ROADS.forEach(r => { for (let i = 1; i < r.pts.length; i++) segs.push([r.pts[i - 1], r.pts[i]]); });
    const dseg = (x, z, a, b) => { const vx = b[0] - a[0], vz = b[1] - a[1]; const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (z - a[1]) * vz) / (vx * vx + vz * vz || 1))); return Math.hypot(x - a[0] - vx * t, z - a[1] - vz * t); };
    const placed = [];
    for (let i = 0; i < 900 && placed.length < 30; i++) {
      const a = rnd() * 6.283, rr = Math.sqrt(rnd()) * (coastR(a) * 0.8 - 0.35), x = rr * Math.cos(a), z = rr * Math.sin(a);
      if (keep.some(k => Math.hypot(x - k[0], z - k[1]) < k[2])) continue;
      if (segs.some(s => dseg(x, z, s[0], s[1]) < 0.75)) continue;
      if (placed.some(p => Math.hypot(x - p[0], z - p[1]) < 0.8)) continue;
      placed.push([x, z]); tree(L, rnd, x, z, 0.7 + rnd() * 0.45);
    }
    // a few rocks offshore
    [[2.45, 0.93], [2.62, 0.97], [4.05, 0.95], [5.5, 0.96], [0.2, 0.96]].forEach(([t, k], i) => { const r = coastR(t) * k; const f = frame(L, 'trees', r * Math.cos(t), r * Math.sin(t), i); f.ico(0, -0.3, 0, 0.3 + (i % 3) * 0.08, i % 2 ? C.rock : C.rockD, { s: [1.1, 0.6, 0.9] }); });
  }

  // ---- static-only: parked vans and the van waiting at the gate
  DISTRICTS.forEach(d => { if (d.id !== 'office') L.push(...place(vanPrims(d.col), d.door[0], 0.02, d.door[1], d.rot, { stat: 1, tag: 'van' })); });
  L.push(...place(vanPrims(C.brand), 0, 0.02, STOP_Z, 0, { stat: 1, tag: 'van' }));
  return L;
}
export const PRIMS = build();

// ---------------------------------------------------------------- labels, stops, focus
export const ANCHOR = {
  hub: [HUB.x + 0.3, 2.1, HUB.z - 0.4], gate: [GATE.x + 0.86, 0.95, GATE.z],
  ...Object.fromEntries(DISTRICTS.map(d => [d.id, [d.x, d.top, d.z]])),
  ...Object.fromEntries(PRODUCTS.map(p => [p.id, [p.x, p.top, p.z]]))
};
const byId = Object.fromEntries(DISTRICTS.map(d => [d.id, d]));
const crane = (() => { const d = byId.harbour, s = Math.sin(d.rot), c = Math.cos(d.rot); return [d.x + 0.3 * c - 3.7 * s, d.z - 0.3 * s - 3.7 * c]; })();
const mid = (d, t) => [d.ring[0] + (d.door[0] - d.ring[0]) * t, d.ring[1] + (d.door[1] - d.ring[1]) * t];

export const FOCUS = {
  fleet: { letter: 'A', crew: 'The fleet', tags: ['van'], view: { t: [0, 1.4], r: 5.4, az: 0.5 }, pins: [] },
  routes: { letter: 'B', crew: 'Route planners', tags: ['routes'], view: { t: [HUB.x, HUB.z + 0.3], r: 4.3, az: 0.35 }, pins: [{ at: [HUB.x - 1.2, 0.5, HUB.z + 1.3], text: 'Roundabout and signposts' }] },
  roads: { letter: 'C', crew: 'Road crew', tags: ['roads'], view: { t: [0, 1.6], r: 9.3, az: 0.55 }, pins: [{ at: [mid(byId.trades, 0.55)[0], 0.3, mid(byId.trades, 0.55)[1]], text: 'Roads' }, { at: [0, 0.4, 9.4], text: 'Bridge' }] },
  power: { letter: 'D', crew: 'Power and network crew', tags: ['power', 'super'], view: { t: [-1.6, 0.2], r: 6.0, az: 0.75 }, pins: [{ at: [-3.9, 1.6, 0.2], text: 'Server station' }, { at: [mid(byId.retail, 0.55)[0], 0.95, mid(byId.retail, 0.55)[1] + 0.5], text: 'Power and network lines' }] },
  crew: { letter: 'E', crew: 'Harbour crew', tags: ['crew', 'light'], view: { t: [5.6, 1.4], r: 7.0, az: 0.95 }, pins: [{ at: [crane[0], 1.8, crane[1]], text: 'Crane, wharf and pipeline' }, { at: [LIGHTHOUSE.x, 2.25, LIGHTHOUSE.z], text: 'Lighthouse watch' }] },
  survey: { letter: 'F', crew: 'Surveyors', tags: ['hill'], view: { t: [HILL.x + 0.6, HILL.z + 1.2], r: 4.2, az: 0.2 }, pins: [{ at: [HILL.x + 0.1, 1.85, HILL.z], text: 'Survey point' }] }
};
// kit-view pin positions for the six crews (letter badges on the map)
export const CREW_PIN = {
  fleet: [0, 0.5, HUB.z + RING + 0.5], routes: [HUB.x - 1.5, 0.6, HUB.z + 1.1], roads: [mid(byId.trades, 0.6)[0], 0.3, mid(byId.trades, 0.6)[1]],
  power: [mid(byId.retail, 0.55)[0] + 0.3, 0.95, mid(byId.retail, 0.55)[1] + 0.45], crew: [crane[0], 1.8, crane[1]], survey: [HILL.x + 0.1, 1.85, HILL.z]
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const STOPS = {
  hero: { t: [0, 0.5], r: 12.7, rm: 9.6, az: 0.5, spin: 1 },
  kit: { t: [0, 0.5], r: 12.2, rm: 10.3, az: 0.42 },
  gate: { t: [GATE.x + 0.3, GATE.z - 0.1], r: 3.9, rm: 3.2, az: 0.75 },
  ...Object.fromEntries(DISTRICTS.map(d => {
    const gx = GATE.x - d.x, gz = GATE.z - d.z, dist = Math.hypot(gx, gz);
    return [d.id, { t: [d.x + gx * 0.4, d.z + gz * 0.4], r: dist * 0.5 + 2.5, rm: dist * 0.5 + 2.1, az: clamp(Math.atan2(gx, gz), -0.45, 1.45), sway: 1 }];
  }))
};

// ---------------------------------------------------------------- static projection (SVG fallback and its labels)
export const STATIC = { az: 0.5, el: EL, scale: 37.5, W: 1000, H: 700, cx: 500, cy: 340, tx: 0, tz: 0.8 };
export function projectStatic(x, y, z, S = STATIC) {
  const ca = Math.cos(S.az), sa = Math.sin(S.az), ce = Math.cos(S.el), se = Math.sin(S.el);
  const X = x - S.tx, Z = z - S.tz;
  return {
    x: S.cx + (X * ca - Z * sa) * S.scale,
    y: S.cy - (-X * sa * se + y * ce - Z * ca * se) * S.scale,
    depth: X * sa * ce + y * se + Z * ca * ce
  };
}
