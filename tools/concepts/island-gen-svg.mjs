import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
const dir = process.argv[2];
const L = await import(pathToFileURL(dir + '/layout.js').href + '?t=' + Date.now());
const { C, PRIMS, primFaces, faceNormal, projectStatic: P, LIGHT, SEA_Y, BOARD_R, coastR, ROADS, STATIC: S } = L;
const f1 = n => Math.round(n * 2) / 2 + '';
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const toHex = a => '#' + a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
function shade(col, n) {
  const lit = Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
  const sky = 0.5 + 0.5 * n[1];
  const c = hex(col);
  const amb = [0.60 + 0.10 * sky, 0.64 + 0.10 * sky, 0.68 + 0.10 * sky];
  const sun = [0.44, 0.38, 0.30];
  return toHex(c.map((v, i) => v * (amb[i] + sun[i] * lit * 1.15)));
}
const camDir = [Math.sin(S.az) * Math.cos(S.el), Math.sin(S.el), Math.cos(S.az) * Math.cos(S.el)];
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(p => f1(p.x) + ' ' + f1(p.y)).join('L')}Z" fill="${fill}"${extra}/>`;
const out = [];
// board
const c0 = P(0, SEA_Y, 0), rx = BOARD_R * S.scale, ry = rx * Math.sin(S.el), wall = 1.0 * Math.cos(S.el) * S.scale;
const rimx = (BOARD_R + 0.35) * S.scale, rimy = rimx * Math.sin(S.el);
out.push(`<ellipse cx="${f1(c0.x)}" cy="${f1(c0.y + wall + 16)}" rx="${f1(rimx * 0.98)}" ry="${f1(rimy * 0.98)}" fill="#0d3b41" opacity=".10"/>`);
out.push(`<path d="M${f1(c0.x - rimx)} ${f1(c0.y)}v${f1(wall)}a${f1(rimx)} ${f1(rimy)} 0 0 0 ${f1(rimx * 2)} 0v${f1(-wall)}z" fill="${C.rimD}"/>`);
out.push(`<ellipse cx="${f1(c0.x)}" cy="${f1(c0.y)}" rx="${f1(rimx)}" ry="${f1(rimy)}" fill="${C.rim}"/>`);
out.push(`<ellipse cx="${f1(c0.x)}" cy="${f1(c0.y)}" rx="${f1(rx)}" ry="${f1(ry)}" fill="${C.sea}"/>`);
// a few facet highlights on the sea
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let i = 0; i < 26; i++) { const a = rnd() * 6.283, r = 9.6 + rnd() * 1.9, x = r * Math.cos(a), z = r * Math.sin(a); const w = 0.5 + rnd() * 0.7; const pts = [[x - w, z], [x, z - 0.28], [x + w, z + 0.05], [x + 0.1, z + 0.3]].map(q => P(q[0], SEA_Y, q[1])); out.push(poly(pts, i % 2 ? '#2a838a' : '#1b6a72')); }
const coast = (k, y, n = 72) => { const pts = []; for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2, r = coastR(t) * k; pts.push(P(r * Math.cos(t), y, r * Math.sin(t))); } return pts; };
out.push(poly(coast(1.2, SEA_Y, 40), C.shal), poly(coast(1.09, SEA_Y, 48), C.shalL));
out.push(poly(coast(1.0, SEA_Y), C.sandL), poly(coast(0.93, -0.2), C.sand), poly(coast(0.835, 0, 60), C.grassA));
// grass facets
for (let i = 0; i < 46; i++) { const a = rnd() * 6.283, r = Math.sqrt(rnd()) * coastR(a) * 0.74, x = r * Math.cos(a), z = r * Math.sin(a); const w = 0.7 + rnd() * 0.9; const pts = [[x - w, z - 0.2], [x + 0.1, z - w * 0.7], [x + w, z + 0.2], [x - 0.1, z + w * 0.7]].map(q => P(q[0], 0, q[1])); out.push(poly(pts, i % 2 ? C.grassB : C.grassC)); }
// roads
for (const r of ROADS) { const pts = r.pts.map(q => P(q[0], 0.02, q[1])); out.push(`<path d="M${pts.map(p => f1(p.x) + ' ' + f1(p.y)).join('L')}" fill="none" stroke="${C.road}" stroke-width="${f1(r.w * S.scale * 0.82)}" stroke-linecap="round" stroke-linejoin="round"/>`); }
// prims
const prims = PRIMS.filter(p => !p.nosvg);
const flats = [], solids = [], shadows = [];
const hull = pts => { pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const lo = [], up = []; for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); } for (const p of pts.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); } return lo.slice(0, -1).concat(up.slice(0, -1)); };
let nf = 0;
for (const p of prims) {
  const faces = primFaces(p);
  let cx = 0, cy = 0, cz = 0, n = 0; for (const f of faces) for (const q of f.pts) { cx += q[0]; cy += q[1]; cz += q[2]; n++; }
  cx /= n; cy /= n; cz /= n;
  const depth = P(cx, cy, cz).depth;
  const drawn = [];
  if (p.k === 'ico') {
    const sc = p.s || [1, 1, 1], c = P(p.x, p.y, p.z), rx = p.rad * sc[0] * S.scale, ry = p.rad * S.scale * Math.hypot(sc[1] * Math.cos(S.el), Math.sin(S.el)) * 0.98;
    const oct = (k, dx, dy, n = 7, a0 = 0.3) => { const o = []; for (let i = 0; i < n; i++) { const a = a0 + i / n * 6.283; o.push({ x: c.x + dx + Math.cos(a) * rx * k, y: c.y + dy + Math.sin(a) * ry * k }); } return o; };
    drawn.push({ d: 0, s: poly(oct(1, 0, 0), shade(p.c, [-0.5, 0.2, -0.3])) + (rx > 5 ? poly(oct(0.62, rx * 0.28, -ry * 0.26, 5, 0.9), shade(p.c, [0.6, 0.7, 0.3])) : '') }); nf += 2;
  } else
  for (const f of faces) {
    const nn = faceNormal(f.pts);
    if (nn[0] * camDir[0] + nn[1] * camDir[1] + nn[2] * camDir[2] <= 0.02) continue;
    const pp = f.pts.map(q => P(q[0], q[1], q[2]));
    let area = 0; for (let i = 0; i < pp.length; i++) { const a = pp[i], b = pp[(i + 1) % pp.length]; area += a.x * b.y - b.x * a.y; }
    if (Math.abs(area) / 2 < 2.4) continue;
    const fd = pp.reduce((s, q) => s + q.depth, 0) / pp.length;
    drawn.push({ d: fd, s: poly(pp, shade(f.c, nn)) }); nf++;
  }
  drawn.sort((a, b) => a.d - b.d);
  (p.flat ? flats : solids).push({ depth, s: drawn.map(d => d.s).join('') });
  if (!p.flat && p.y > -0.2 && p.y < 2.6 && Math.hypot(cx, cz) < coastR(Math.atan2(cz, cx)) * 0.9 && p.tag !== 'power' && p.tag !== 'routes') {
    const g = []; for (const f of faces) for (const q of f.pts) { const k = Math.max(0, q[1]) / LIGHT[1]; g.push([q[0] - LIGHT[0] * k, q[2] - LIGHT[2] * k]); }
    const h = hull(g).map(q => P(q[0], 0.03, q[1]));
    let area = 0; for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; area += a.x * b.y - b.x * a.y; }
    if (Math.abs(area) / 2 > 14) shadows.push(poly(h, '#1d5058'));
  }
}
flats.sort((a, b) => a.depth - b.depth); solids.sort((a, b) => a.depth - b.depth);
out.push(flats.map(f => f.s).join(''));
out.push(`<g opacity=".17">${shadows.join('')}</g>`);
out.push(solids.map(f => f.s).join(''));
const svg = `<svg class="fallback__svg" viewBox="0 0 ${S.W} ${S.H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">${out.join('')}</svg>`;
const idx = dir + '/index.html';
if (fs.existsSync(idx)) {
  let h = fs.readFileSync(idx, 'utf8');
  const a = '<!--ISLAND-SVG-START-->', b = '<!--ISLAND-SVG-END-->';
  if (h.includes(a)) { h = h.slice(0, h.indexOf(a) + a.length) + svg + h.slice(h.indexOf(b)); fs.writeFileSync(idx, h); console.log('injected'); }
}
fs.writeFileSync(process.argv[3] || 'fallback.svg', svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" style="background:#e9eee6" '));
console.log('prims', PRIMS.length, 'svg prims', prims.length, 'faces', nf, 'bytes', svg.length);
