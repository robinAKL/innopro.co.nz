// Generates the two network maps (full desktop map + phone strip) and injects them
// into web/concepts/lines/index.html between <!--MAP:x--> markers.
import fs from 'node:fs';
const target = process.argv[2];

const INK = '#1b2430';
const LINES = {
  1: { name: 'AI Solutions', c: '#d81e5b' },
  2: { name: 'AI Workflow Optimisation', c: '#f08a00' },
  3: { name: 'Software & Integration', c: '#1463db' },
  4: { name: 'IT Services', c: '#0b7f3c' },
  5: { name: 'DevOps & Cloud', c: '#7a3fd0' },
  6: { name: 'Strategy & Advisory', c: '#00a3be' },
};
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (h, k) => '#' + hex(h).map(v => Math.round(v * k).toString(16).padStart(2, '0')).join('');
const lum = h => { const [r, g, b] = hex(h).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
for (const k in LINES) { const l = LINES[k]; l.dark = mix(l.c, .62); const w = contrast(l.c, '#ffffff'), i = contrast(l.c, INK); l.on = w >= 4.5 ? '#fff' : INK; console.log(k, l.c, 'white', w.toFixed(2), 'ink', i.toFixed(2), '->', l.on); }

const f = n => +n.toFixed(1);
// rounded polyline
function roundPath(pts, r = 30) {
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [p0, p, p1] = [pts[i - 1], pts[i], pts[i + 1]];
    const u = [p[0] - p0[0], p[1] - p0[1]], v = [p1[0] - p[0], p1[1] - p[1]];
    const lu = Math.hypot(...u), lv = Math.hypot(...v);
    const un = [u[0] / lu, u[1] / lu], vn = [v[0] / lv, v[1] / lv];
    const cross = un[0] * vn[1] - un[1] * vn[0];
    const ang = Math.acos(Math.max(-1, Math.min(1, un[0] * vn[0] + un[1] * vn[1])));
    if (ang < 1e-3) { d += `L${f(p[0])} ${f(p[1])}`; continue; }
    let t = r * Math.tan(ang / 2); t = Math.min(t, lu / 2, lv / 2); const rr = t / Math.tan(ang / 2);
    const a = [p[0] - un[0] * t, p[1] - un[1] * t], b = [p[0] + vn[0] * t, p[1] + vn[1] * t];
    d += `L${f(a[0])} ${f(a[1])}A${f(rr)} ${f(rr)} 0 0 ${cross > 0 ? 1 : 0} ${f(b[0])} ${f(b[1])}`;
  }
  const e = pts[pts.length - 1]; d += `L${f(e[0])} ${f(e[1])}`;
  return d;
}
// horizontal / 45deg segment spec -> points
function hv(x0, x1, segs) {
  const pts = [[x0, segs[0][1]]];
  for (let i = 0; i < segs.length - 1; i++) {
    const [a, b] = [segs[i], segs[i + 1]];
    const h = a[0] === 'h' ? a : b, dg = a[0] === 'h' ? b : a;
    const y = h[1], x = dg[0] === 'se' ? dg[1] + y : dg[1] - y;
    pts.push([x, y]);
  }
  pts.push([x1, segs[segs.length - 1][1]]);
  return pts;
}

// ---------- drawing primitives (faux extrusion: height is drawn as a sweep towards -y) ----------
const lineGroup = (n, d, extra = '') => { const L = LINES[n]; return `<g class="ln ln-${n}" data-line="${n}">` +
  `<path class="ln__sh" d="${d}" transform="translate(5 10)"/>` +
  `<path class="ln__case" d="${d}"/>` +
  `<path class="ln__side" d="${d}" transform="translate(0 3.5)" stroke="${L.dark}"/>` +
  `<path class="ln__top" d="${d}" stroke="${L.c}"/>${extra}</g>`; };
const stop = (x, y, n, d = 8, r = 6.5) => `<g class="st">` +
  `<ellipse cx="${x + 4}" cy="${y + 6}" rx="${r + 2}" ry="${r}" class="sh"/>` +
  `<line x1="${x}" y1="${y}" x2="${x}" y2="${y - d}" stroke="${mix(INK, 1)}" stroke-width="${2 * r + 3}" stroke-linecap="round"/>` +
  `<circle cx="${x}" cy="${y - d}" r="${r}" fill="#fff" stroke="${n ? LINES[n].c : INK}" stroke-width="3.5"/></g>`;
// vertical capsule across lanes
const vcap = (x, y1, y2, lanes, d, cls, r = 10, id = '') => `<g class="st ${cls}" data-st="${id}">` +
  `<line x1="${x + 5}" y1="${y1 + 8}" x2="${x + 5}" y2="${y2 + 8}" class="sh-l" stroke-width="${2 * r + 4}" stroke-linecap="round"/>` +
  `<line x1="${x}" y1="${y1 - d}" x2="${x}" y2="${y2}" stroke="${cls === 'st--x' ? '#5a6675' : '#0b1118'}" stroke-width="${2 * r}" stroke-linecap="round"/>` +
  `<line x1="${x}" y1="${y1 - d}" x2="${x}" y2="${y2 - d}" stroke="${INK}" stroke-width="${2 * r}" stroke-linecap="round"/>` +
  `<line x1="${x}" y1="${y1 - d}" x2="${x}" y2="${y2 - d}" stroke="#fff" stroke-width="${2 * r - (cls === 'st--x' ? 6 : 7)}" stroke-linecap="round"/>` +
  lanes.map(([n, y]) => `<circle cx="${x}" cy="${y - d}" r="3.6" fill="${LINES[n].c}"/>`).join('') + `</g>`;
// horizontal capsule (strip map)
const hcap = (x1, x2, y, lanes, d, cls, r = 10) => `<g class="st ${cls}">` +
  `<line x1="${x1 + 5}" y1="${y + 9}" x2="${x2 + 5}" y2="${y + 9}" class="sh-l" stroke-width="${2 * r + 3}" stroke-linecap="round"/>` +
  `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${cls === 'st--x' ? '#5a6675' : '#0b1118'}" stroke-width="${2 * r}" stroke-linecap="round"/>` +
  `<rect x="${x1 - r}" y="${y - d}" width="${x2 - x1 + 2 * r}" height="${d}" fill="${cls === 'st--x' ? '#5a6675' : '#0b1118'}"/>` +
  `<line x1="${x1}" y1="${y - d}" x2="${x2}" y2="${y - d}" stroke="${INK}" stroke-width="${2 * r}" stroke-linecap="round"/>` +
  `<line x1="${x1}" y1="${y - d}" x2="${x2}" y2="${y - d}" stroke="#fff" stroke-width="${2 * r - (cls === 'st--x' ? 6 : 7)}" stroke-linecap="round"/>` +
  lanes.map(([n, x]) => `<circle cx="${x}" cy="${y - d}" r="3.6" fill="${LINES[n].c}"/>`).join('') + `</g>`;
const approve = (x, y, w, h, d, rx = 16) => `<g class="st st--ap">` +
  `<rect x="${x + 7}" y="${y + 12}" width="${w}" height="${h}" rx="${rx}" class="sh"/>` +
  `<rect x="${x}" y="${y - d}" width="${w}" height="${h + d}" rx="${rx}" fill="#a88700"/>` +
  `<rect x="${x}" y="${y - d}" width="${w}" height="${h}" rx="${rx}" fill="#ffd400" stroke="${INK}" stroke-width="4"/>` +
  `<path d="M${x + w / 2 - 15} ${y - d + h / 2 + 1}l10 11 21 -24" fill="none" stroke="${INK}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></g>`;
const plate = (x, y, w, h, label, lx, ly, key) => `<g class="pl" data-d="${key}"><rect x="${x}" y="${y}" width="${w}" height="${h + 5}" rx="16" fill="#c3ccd6"/>` +
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="#e9eef3" stroke="#d3dbe3" stroke-width="1.5"/>` +
  `<text x="${lx}" y="${ly}" class="pl__t">${label}</text></g>`;
const train = (n, d) => `<g class="train" data-line="${n}">` +
  [0, -2.5, -5].map(o => `<path d="${d}" transform="translate(0 ${o})" class="train__side"/>`).join('') +
  `<g transform="translate(0 -7.5)"><path d="${d}" class="train__case"/><path d="${d}" class="train__stripe" stroke="${LINES[n].c}"/><path d="${d}" class="train__body"/></g></g>`;
const rn = n => `<i class="rn rn-${n}">${n}</i>`;

function flagHTML(F, cfg) {
  const k = (1 + (cfg.H / 2 - F.y) / cfg.W * Math.sin(cfg.tilt * Math.PI / 180) * 100 * cfg.ps / cfg.P) / cfg.ps;
  const st = `--x:${f(F.x / cfg.W * 100)}%;--y:${f(F.y / cfg.H * 100)}%;--p:${F.pole ?? 14}px;--k:${k.toFixed(3)}`;
  const lines = F.lines ? ` data-lines="${F.lines.join(' ')}"` : '';
  const id = (F.id ? ` data-st="${F.id}"` : '') + ` data-x="${F.x}" data-y="${F.y}"`;
  let sign;
  if (F.type === 'product') sign = `<b>${F.label}</b><span class="flag__rn">${F.lines.map(rn).join('')}</span>`;
  else if (F.type === 'approve') sign = `<b>You approve</b><small>Terminus &middot; all lines</small>`;
  else if (F.type === 'rn') sign = rn(F.lines[0]);
  else sign = `${F.label}`;
  return `<span class="flag flag--${F.type} flag--${F.align || 'c'}" style="${st}"${id}${lines}><span class="flag__pole"></span><span class="flag__sign">${sign}</span></span>`;
}

// ================= FULL MAP =================
function full() {
  const W = 1400, H = 680, cfg = { W, H, tilt: 54, P: 180, ps: .9 };
  const X1 = 1290;
  const spec = {
    5: [['h', 114], ['se', 901], ['h', 310]],
    3: [['h', 126], ['se', 204], ['h', 288], ['se', 884], ['h', 322]],
    1: [['h', 300], ['se', 490], ['h', 470], ['ne', 1545], ['h', 334]],
    2: [['h', 446], ['ne', 1012], ['h', 312], ['se', 473], ['h', 482], ['ne', 1562], ['h', 346]],
    4: [['h', 434], ['ne', 764], ['h', 312], ['se', 288], ['h', 540], ['ne', 1579], ['h', 358]],
    6: [['h', 610], ['ne', 1596], ['h', 370]],
  };
  const paths = {}; for (const n in spec) paths[n] = roundPath(hv(0, X1, spec[n]));
  const order = [6, 4, 2, 1, 3, 5];
  // own plain stops drawn inside their line group so they lift with the line
  const stops = {
    5: [[150, 114, 'S5'], [620, 114], [840, 114]],
    1: [[230, 300, 'R'], [875, 385, 'O']],
    4: [[160, 434, 'W'], [930, 540]],
    2: [[470, 446, 'T']],
    6: [[240, 610], [480, 610], [710, 610]],
    3: [],
  };
  let svg = `<svg class="map__svg" viewBox="-12 -34 1424 742" aria-hidden="true" focusable="false">`;
  // table
  svg += `<rect x="4" y="14" width="${W}" height="${H + 14}" rx="30" class="tb-sh"/><rect x="0" y="0" width="${W}" height="${H + 16}" rx="30" fill="#aab5c1"/><rect x="0" y="0" width="${W}" height="${H}" rx="30" fill="#fbfcfd" stroke="#cfd7df" stroke-width="2"/>`;
  let grid = ''; for (let x = 70; x < W; x += 70) grid += `M${x} 8V${H - 8}`; for (let y = 68; y < H; y += 68) grid += `M8 ${y}H${W - 8}`;
  svg += `<path d="${grid}" class="grid"/>`;
  // districts
  svg += plate(70, 62, 330, 116, 'SOFTWARE TEAMS', 88, 164, 'software');
  svg += plate(110, 236, 250, 112, 'RETAIL', 128, 334, 'retail');
  svg += plate(50, 392, 306, 114, 'WHOLESALE', 68, 492, 'wholesale');
  svg += plate(396, 398, 166, 108, 'TRADES', 412, 492, 'trades');
  svg += plate(806, 350, 300, 236, 'OFFICE', 824, 574, 'office');
  // way out
  svg += `<path d="M1362 340H1400" class="out"/><path d="M1376 328l12 12-12 12" class="out out--a"/>`;
  svg += `<text x="24" y="664" class="edge">WORK COMES IN FROM YOUR BUSINESS &#8594;</text><text x="1376" y="664" class="edge" text-anchor="end">THE ONLY WAY OUT &#8594;</text>`;
  svg += `<g class="lns">` + order.map(n => lineGroup(n, paths[n], stops[n].map(s => stop(s[0], s[1], n)).join(''))).join('') + `</g>`;
  svg += `<g class="route"></g><g class="trains">` + order.map(n => train(n, 'M0 0')).join('') + `</g>`;
  svg += `<g class="sts">`;
  svg += vcap(300, 114, 126, [[5, 114], [3, 126]], 16, 'st--p', 10, 'AR');
  svg += vcap(250, 434, 446, [[4, 434], [2, 446]], 16, 'st--p', 10, 'MC');
  svg += vcap(560, 288, 312, [[3, 288], [1, 300], [4, 312]], 16, 'st--p', 10, 'SA');
  svg += vcap(750, 288, 312, [[3, 288], [1, 300], [2, 312]], 9, 'st--x', 8.5, 'X');
  svg += vcap(1030, 470, 482, [[1, 470], [2, 482]], 16, 'st--p', 10, 'TT');
  svg += approve(1284, 298, 78, 84, 26);
  svg += `</g></svg>`;

  const flags = [
    { type: 'rn', x: 26, y: 114, lines: [5], pole: 16 }, { type: 'rn', x: 52, y: 126, lines: [3], pole: 2 },
    { type: 'rn', x: 40, y: 300, lines: [1], pole: 6 },
    { type: 'rn', x: 22, y: 434, lines: [4], pole: 16 }, { type: 'rn', x: 48, y: 446, lines: [2], pole: 2 },
    { type: 'rn', x: 40, y: 610, lines: [6], pole: 6 },
    { type: 'stop', id: 'S5', x: 150, y: 106, label: 'New task', lines: [5], pole: 12 },
    { type: 'product', id: 'AR', x: 300, y: 98, label: 'Agent Room', lines: [3, 5], pole: 14 },
    { type: 'stop', id: 'PL', x: 620, y: 106, label: 'Pipelines', lines: [5], pole: 12 },
    { type: 'stop', id: 'MO', x: 840, y: 106, label: 'Monitoring', lines: [5], pole: 12 },
    { type: 'stop', id: 'R', x: 230, y: 292, label: 'Shopper asks', lines: [1], pole: 12 },
    { type: 'product', id: 'SA', x: 560, y: 272, label: 'Super Agent', lines: [1, 3, 4], pole: 14, align: 'r' },
    { type: 'stop', id: 'X', x: 750, y: 279, label: 'Rules check', lines: [1, 2, 3], pole: 44, align: 'r' },
    { type: 'stop', id: 'W', x: 160, y: 426, label: 'Order arrives', lines: [4], pole: 12 },
    { type: 'product', id: 'MC', x: 250, y: 418, label: 'Mail Copilot', lines: [2, 4], pole: 12, align: 'r' },
    { type: 'stop', id: 'T', x: 470, y: 438, label: 'Sizes captured', lines: [2], pole: 12 },
    { type: 'stop', id: 'O', x: 875, y: 377, label: 'Documents in', lines: [1], pole: 12, align: 'r' },
    { type: 'product', id: 'TT', x: 1030, y: 454, label: 'TaxTidy', lines: [1, 2], pole: 12 },
    { type: 'stop', x: 930, y: 532, label: 'Setup &amp; support', lines: [4], pole: 10, align: 'l' },
    { type: 'stop', x: 240, y: 602, label: 'Scoped plan', lines: [6], pole: 10 },
    { type: 'stop', x: 480, y: 602, label: 'Success measures', lines: [6], pole: 10 },
    { type: 'stop', x: 710, y: 602, label: 'Staged route', lines: [6], pole: 10 },
    { type: 'approve', id: 'AP', x: 1323, y: 276, lines: [1, 2, 3, 4, 5, 6], pole: 16 },
  ];
  return `<div class="map map--full" data-w="${W}" data-h="${H}">${svg}<div class="map__flags">${flags.map(F => flagHTML(F, cfg)).join('')}</div></div>`;
}

// ================= PHONE STRIP =================
function strip() {
  const W = 360, H = 600, cfg = { W, H, tilt: 46, P: 400, ps: .84 };
  const lx = i => 30 + 26 * i;
  const top = { 5: 0, 3: 1, 1: 2, 4: 3, 2: 4, 6: 5 }, bot = { 5: 0, 3: 1, 1: 2, 2: 3, 4: 4, 6: 5 };
  const Y1 = 532;
  const paths = {};
  for (const n in top) {
    const a = lx(top[n]), b = lx(bot[n]);
    paths[n] = a === b ? `M${a} 0L${a} ${Y1}` : roundPath([[a, 0], [a, 296], [b, 296 + Math.abs(b - a)], [b, Y1]], 14);
  }
  const order = [6, 4, 2, 1, 3, 5];
  let svg = `<svg class="map__svg" viewBox="-10 -30 380 652" aria-hidden="true" focusable="false">`;
  svg += `<rect x="3" y="10" width="${W}" height="${H + 10}" rx="22" class="tb-sh"/><rect x="0" y="0" width="${W}" height="${H + 12}" rx="22" fill="#aab5c1"/><rect x="0" y="0" width="${W}" height="${H}" rx="22" fill="#fbfcfd" stroke="#cfd7df" stroke-width="2"/>`;
  let grid = ''; for (let y = 60; y < H; y += 60) grid += `M6 ${y}H${W - 6}`; for (let x = 60; x < W; x += 60) grid += `M${x} 6V${H - 6}`;
  svg += `<path d="${grid}" class="grid"/>`;
  svg += `<path d="M95 566V600" class="out"/><path d="M83 580l12 12 12-12" class="out out--a"/>`;
  svg += `<g class="lns">` + order.map(n => lineGroup(n, paths[n])).join('') + `</g>`;
  svg += `<g class="trains">` + [5, 1, 2].map(n => train(n, 'M0 0')).join('') + `</g><g class="sts">`;
  const cap = (y, ns, map, cls = 'st--p', d = 13) => { const xs = ns.map(n => lx(map[n])); return hcap(Math.min(...xs), Math.max(...xs), y, ns.map(n => [n, lx(map[n])]), d, cls, cls === 'st--x' ? 8.5 : 10); };
  svg += cap(104, [5, 3], top) + cap(170, [4, 2], top) + cap(250, [3, 1, 4], top) + cap(380, [3, 1, 2], bot, 'st--x', 8) + cap(456, [1, 2], bot);
  svg += approve(14, 520, 162, 44, 18, 14);
  svg += `</g></svg>`;
  const flags = [
    ...[5, 3, 1, 4, 2, 6].map((n, i) => ({ type: 'rn', x: lx(i), y: 22, lines: [n], pole: 2 })),
    { type: 'product', id: 'AR', x: 82, y: 92, label: 'Agent Room', lines: [3, 5], pole: 0, align: 'r' },
    { type: 'product', id: 'MC', x: 160, y: 158, label: 'Mail Copilot', lines: [2, 4], pole: 0, align: 'r' },
    { type: 'product', id: 'SA', x: 134, y: 238, label: 'Super Agent', lines: [1, 3, 4], pole: 0, align: 'r' },
    { type: 'stop', id: 'X', x: 132, y: 372, label: 'Rules check', lines: [1, 2, 3], pole: 0, align: 'r' },
    { type: 'product', id: 'TT', x: 134, y: 444, label: 'TaxTidy', lines: [1, 2], pole: 0, align: 'r' },
    { type: 'approve', id: 'AP', x: 192, y: 524, lines: [1, 2, 3, 4, 5, 6], pole: 0, align: 'r' },
  ];
  return `<div class="map map--strip" data-w="${W}" data-h="${H}">${svg}<div class="map__flags">${flags.map(F => flagHTML(F, cfg)).join('')}</div></div>`;
}

let html = fs.readFileSync(target, 'utf8');
const put = (k, s) => { const re = new RegExp(`<!--MAP:${k}-->[\\s\\S]*?<!--/MAP:${k}-->`); if (!re.test(html)) throw new Error('marker ' + k); html = html.replace(re, () => `<!--MAP:${k}-->${s}<!--/MAP:${k}-->`); };
put('full', full()); put('strip', strip());
fs.writeFileSync(target, html);
console.log('ok', html.length);
