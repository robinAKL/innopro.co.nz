// Generates the isometric model SVG + HTML labels and injects them into index.html.
import fs from 'node:fs';
const target = process.argv[2];

const S = 38, C = 0.866, OX = 480, OY = 155, W = 960, H = 705;
const r1 = n => Math.round(n * 10) / 10;
const P = (x, y, z = 0) => [r1(OX + (x - y) * C * S), r1(OY + (x + y) * 0.5 * S - z * S)];
const D = (x, y, z = 0) => [r1((x - y) * C * S), r1((x + y) * 0.5 * S - z * S)];
const pp = (a, f = P) => a.map(p => f(...p).join(',')).join(' ');
const poly = (a, fill, extra = '', f = P) => `<polygon points="${pp(a, f)}" fill="${fill}"${extra ? ' ' + extra : ''}/>`;
const path3 = (a, extra = '', close = false) => `<path d="M${a.map(p => P(...p).join(' ')).join('L')}${close ? 'Z' : ''}" ${extra}/>`;
const NS = 'stroke="none"';

const WALL = { t: '#fffdf8', l: '#f2ebdc', r: '#e1d7c3' };
const TILE = { t: '#fbf7ee', l: '#e3dac7', r: '#d2c7b0' };
const SLAB = { t: '#d8ceb8', l: '#c4b89f', r: '#ae9f85' };
const WOOD = { t: '#eedfbd', l: '#dac69d', r: '#c4ae82' };
const WHITE = { t: '#fffefb', l: '#f1ece1', r: '#e3ddce' };
const GREEN = { t: '#2f8f7a', l: '#0e6b5a', r: '#0a5245' };
const RACK = { t: '#1f7564', l: '#0d5f50', r: '#08463b' };
const BP = { t: '#0e6b5a', l: '#0a5245', r: '#073c32' };
const OKDESK = { t: '#e9ad3d', l: '#dac69d', r: '#c4ae82' };
const INK = '#1c1a17', CREAM = '#f5f0e6', AMBER = '#e9ad3d';

function box(x0, y0, z0, x1, y1, z1, pal, topCls = '', f = P) {
  return poly([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], pal.l, '', f)
    + poly([[x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [x1, y0, z0]], pal.r, '', f)
    + poly([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], pal.t, topCls ? `class="${topCls}"` : '', f);
}
const faceX = (c, y0, y1, z0, z1) => [[c, y0, z1], [c, y1, z1], [c, y1, z0], [c, y0, z0]];
const faceY = (c, x0, x1, z0, z1) => [[x0, c, z1], [x1, c, z1], [x1, c, z0], [x0, c, z0]];
const flat = (x0, y0, x1, y1, z) => [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]];
const shadow = (x, y, z, rx = 11, ry = 5.5) => { const [cx, cy] = P(x, y, z); return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${INK}" opacity=".13" ${NS}/>`; };

function person(x, y, z = 0.2, body = INK, head = CREAM) {
  const [cx, cy] = P(x, y, z);
  return shadow(x, y, z) + `<path d="M${r1(cx - 7.5)} ${r1(cy - 1)}L${r1(cx - 5)} ${r1(cy - 23)}A5 3 0 0 1 ${r1(cx + 5)} ${r1(cy - 23)}L${r1(cx + 7.5)} ${r1(cy - 1)}A7.5 4 0 0 1 ${r1(cx - 7.5)} ${r1(cy - 1)}Z" fill="${body}"/><circle cx="${cx}" cy="${r1(cy - 31)}" r="6.2" fill="${head}"/>`;
}
function agent(x, y, z = 0.2) {
  const [ex, ey] = P(x, y + 0.26, z + 0.56);
  return shadow(x, y, z, 12, 6) + box(x - 0.26, y - 0.26, z + 0.28, x + 0.26, y + 0.26, z + 0.8, GREEN)
    + `<circle cx="${ex}" cy="${ey}" r="2.3" fill="${CREAM}" ${NS}/>`;
}
function cyl(x, y, z0, z1, r, pal) {
  const [cx, cb] = P(x, y, z0), [, ct] = P(x, y, z1); const rx = r1(r * 1.2247 * S), ry = r1(r * 0.7071 * S);
  return `<path d="M${r1(cx - rx)} ${ct}L${r1(cx - rx)} ${cb}A${rx} ${ry} 0 0 0 ${r1(cx + rx)} ${cb}L${r1(cx + rx)} ${ct}Z" fill="${pal.l}"/><ellipse cx="${cx}" cy="${ct}" rx="${rx}" ry="${ry}" fill="${pal.t}"/>`;
}

// deterministic pseudo-random
let seed = 7; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
const SPINES = ['#0e6b5a', '#f5f0e6', '#c9a45c', '#3a352e', '#e6dcc6', '#2f8f7a', '#f5f0e6', '#8b7a5a'];

function ledgersX(c, y0, y1, rows) { // on a face x=c, books run along y
  let s = '';
  for (const [z0, z1] of rows) {
    s += poly(faceX(c, y0, y1, z0 - 0.06, z0), '#b9a57d', NS);
    let y = y0 + 0.08;
    while (y < y1 - 0.25) { const w = 0.14 + rnd() * 0.12, h = (z1 - z0) * (0.72 + rnd() * 0.25); if (rnd() > 0.12) s += poly(faceX(c, y, y + w, z0, z0 + h), SPINES[Math.floor(rnd() * SPINES.length)], 'stroke-width=".5"'); y += w + 0.02; }
  }
  return s;
}
function ledgersY(c, x0, x1, rows) {
  let s = '';
  for (const [z0, z1] of rows) {
    s += poly(faceY(c, x0, x1, z0 - 0.06, z0), '#c9b68d', NS);
    let x = x0 + 0.08;
    while (x < x1 - 0.25) { const w = 0.14 + rnd() * 0.12, h = (z1 - z0) * (0.72 + rnd() * 0.25); if (rnd() > 0.12) s += poly(faceY(c, x, x + w, z0, z0 + h), SPINES[Math.floor(rnd() * SPINES.length)], 'stroke-width=".5"'); x += w + 0.02; }
  }
  return s;
}
const ROWS = [[0.42, 1.08], [1.2, 1.86], [1.98, 2.6]];

// ---------- blueprint plate (consulting + engineering) ----------
const ZB = -0.3;
let bp = box(-1, -1, -0.8, 13, 13, ZB, BP);
let grid = '';
for (let i = -1; i <= 13; i++) {
  const heavy = (i === 0 || i === 6 || i === 12);
  grid += path3([[i, -1, ZB], [i, 13, ZB]], `stroke-opacity="${heavy ? .34 : .15}"`) + path3([[-1, i, ZB], [13, i, ZB]], `stroke-opacity="${heavy ? .34 : .15}"`);
}
bp += `<g fill="none" stroke="${CREAM}" stroke-width=".7">${grid}</g>`;
bp += path3([[-0.25, -0.25, ZB], [12, -0.25, ZB], [12, 12, ZB], [-0.25, 12, ZB]], `fill="none" stroke="${CREAM}" stroke-opacity=".8" stroke-width="1" stroke-dasharray="5 4"`, true);
// OUT arrow on the rim, by the door
bp += path3([[12.15, 10.8, ZB], [12.8, 10.8, ZB]], `fill="none" stroke="${CREAM}" stroke-width="1.6"`) + path3([[12.55, 10.55, ZB], [12.85, 10.8, ZB], [12.55, 11.05, ZB]], `fill="none" stroke="${CREAM}" stroke-width="1.6"`);
bp += path3([[8.6, 12.85, ZB], [8.6, 12.15, ZB]], `fill="none" stroke="${CREAM}" stroke-width="1.6"`) + path3([[8.35, 12.45, ZB], [8.6, 12.15, ZB], [8.85, 12.45, ZB]], `fill="none" stroke="${CREAM}" stroke-width="1.6"`);
// the route: Discover -> Design -> Build -> Embed
const NODES = [[3, 9], [3, 3], [9, 3], [9, 9]];
let route = `<path class="bp-route" pathLength="1" d="M${NODES.map(n => P(n[0], n[1], ZB).join(' ')).join('L')}" fill="none" stroke="${CREAM}" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>`;
for (const [gx, gy] of [[3, 6], [6, 3], [9, 6]]) route += poly(flat(gx - 0.3, gy - 0.3, gx + 0.3, gy + 0.3, ZB), AMBER, `stroke="${INK}" stroke-width=".8"`);
for (const [nx, ny] of NODES) { const [cx, cy] = P(nx, ny, ZB); route += `<ellipse cx="${cx}" cy="${cy}" rx="${r1(0.42 * 1.2247 * S)}" ry="${r1(0.42 * 0.7071 * S)}" fill="${CREAM}" stroke="${INK}" stroke-width=".8"/>`; }
const bpG = `<g id="blueprint" stroke-linejoin="round" stroke="${INK}" stroke-width=".9">${bp}<g class="bp-draw">${route}</g></g>`;

// plumb lines from the footprint corners, shown when the building lifts
let plumbs = '';
for (const [x, y] of [[-0.25, 12], [12, 12], [12, -0.25]]) { const [px, py] = P(x, y, ZB); plumbs += `<line x1="${px}" y1="${py}" x2="${px}" y2="${py - 170}"/>`; }
const plumbG = `<g id="plumbs" fill="none" stroke="${INK}" stroke-width="1" stroke-dasharray="3 5">${plumbs}</g>`;

// ---------- rooms ----------
const tile = (x0, y0, x1, y1) => box(x0, y0, 0, x1, y1, 0.2, TILE, 'floor');
const KH = 0.75, LOW = 0.48;
const part = (x0, y0, x1, y1, h = KH) => box(x0, y0, 0.2, x1, y1, h, WALL);

// Back office: TaxTidy
let back = '';
back += box(-0.25, -0.25, 0, 6, 0, 3.2, WALL);            // wall along y=0
back += box(-0.25, 0, 0, 0, 6, 3.2, WALL);                // wall along x=0
back += tile(0, 0, 6, 6);
back += box(1.5, 0, 0.2, 5.3, 0.7, 2.75, WOOD) + ledgersY(0.7, 1.5, 5.3, ROWS);
back += box(0, 0.9, 0.2, 0.7, 4.9, 2.75, WOOD) + ledgersX(0.7, 0.9, 4.9, ROWS);
back += agent(1.7, 2.0);
back += box(2.5, 2.8, 0.2, 4.7, 4.0, 1.0, WOOD);
back += poly(flat(2.75, 3.0, 3.25, 3.75, 1.0), '#fffefb') + poly(flat(3.25, 3.0, 3.75, 3.75, 1.0), '#fffefb');
back += path3([[2.85, 3.2, 1.0], [3.15, 3.2, 1.0]], `stroke="${INK}" stroke-opacity=".5" stroke-width=".7"`) + path3([[2.85, 3.4, 1.0], [3.15, 3.4, 1.0]], `stroke="${INK}" stroke-opacity=".5" stroke-width=".7"`) + path3([[3.35, 3.2, 1.0], [3.65, 3.2, 1.0]], `stroke="${INK}" stroke-opacity=".5" stroke-width=".7"`) + path3([[3.35, 3.4, 1.0], [3.65, 3.4, 1.0]], `stroke="#0e6b5a" stroke-width="1.2"`);
back += box(4.05, 3.05, 1.0, 4.5, 3.65, 1.22, WHITE) + box(4.1, 3.1, 1.22, 4.45, 3.6, 1.3, GREEN);
back += person(3.5, 4.6);
back += part(0, 5.84, 4.2, 6) + part(5.6, 5.84, 6, 6);
back += part(5.84, 0, 6, 2.2) + part(5.84, 3.8, 6, 5.84);

// Server cupboard: Super Agent
let right = '';
right += box(6, -0.25, 0, 12, 0, 3.2, WALL);
right += tile(6, 0, 12, 6);
right += path3([[6.45, 0.35, 0.2], [11.55, 0.35, 0.2], [11.55, 5.5, 0.2], [6.45, 5.5, 0.2]], `fill="none" stroke="#0e6b5a" stroke-width="1.3" stroke-dasharray="6 4"`, true);
right += box(6.9, 0.05, 0.2, 11.4, 1.85, 0.36, WHITE);
for (const x0 of [7.15, 8.6, 10.05]) {
  right += box(x0, 0.2, 0.36, x0 + 1.1, 1.55, 2.75, RACK);
  for (let z = 0.62; z < 2.55; z += 0.3) { right += poly(faceY(1.55, x0 + 0.12, x0 + 0.78, z, z + 0.07), CREAM, `${NS} opacity=".55"`); const [lx, ly] = P(x0 + 0.95, 1.55, z + 0.035); right += `<circle cx="${lx}" cy="${ly}" r="1.5" fill="${CREAM}" ${NS}/>`; }
}
const HUB = [9, 3.9];
const AG = [[7.6, 3.1], [10.4, 3.1], [7.6, 4.9], [10.4, 4.9]];
for (const a of AG) right += path3([[HUB[0], HUB[1], 0.2], [a[0], a[1], 0.2]], `stroke="#0e6b5a" stroke-width="1.3"`);
right += path3([[HUB[0], HUB[1], 0.2], [9.15, 1.9, 0.2]], `stroke="#0e6b5a" stroke-width="1.3"`);
right += agent(...AG[0]) + agent(...AG[1]);
right += shadow(9, 3.9, 0.2, 30, 16) + cyl(9, 3.9, 0.2, 0.85, 0.55, GREEN);
{ const [cx, cy] = P(9, 3.9, 0.85); right += `<ellipse cx="${cx}" cy="${cy}" rx="13" ry="7.5" fill="none" stroke="${CREAM}" stroke-width="1.4"/>`; }
right += agent(...AG[2]) + agent(...AG[3]);
right += part(6, 5.84, 8.2, 6) + part(9.8, 5.84, 12, 6);
right += part(11.84, 0, 12, 6, LOW);

// Meeting table: Agent Room
let left = '';
left += box(-0.25, 6, 0, 0, 12, 3.2, WALL);
left += tile(0, 6, 6, 12);
// task board on the wall (plane x=0)
left += poly(faceX(0.005, 7.2, 10.9, 1.35, 2.85), '#fffefb');
left += path3([[0.005, 8.43, 2.85], [0.005, 8.43, 1.35]], `stroke="${INK}" stroke-opacity=".4" stroke-width=".7"`) + path3([[0.005, 9.66, 2.85], [0.005, 9.66, 1.35]], `stroke="${INK}" stroke-opacity=".4" stroke-width=".7"`);
const card = (y, z, c) => poly(faceX(0.01, y, y + 0.85, z, z + 0.3), c, 'stroke-width=".5"');
left += card(7.4, 2.4, '#e6dcc6') + card(7.4, 1.98, '#e6dcc6') + card(7.4, 1.56, '#e6dcc6') + card(8.62, 2.4, '#eedfbd') + card(8.62, 1.98, '#eedfbd') + card(9.85, 2.4, '#bfe0d5') + card(9.85, 1.98, '#bfe0d5');
left += path3([[0.012, 10.05, 2.16], [0.012, 10.2, 2.05], [0.012, 10.5, 2.26]], `fill="none" stroke="#0e6b5a" stroke-width="1.8"`);
left += person(1.05, 8.4) + agent(3.0, 7.05) + agent(1.05, 9.9);
left += box(1.7, 7.7, 0.2, 4.3, 10.5, 0.95, WOOD);
left += poly(flat(2.1, 8.1, 2.6, 8.8, 0.95), '#fffefb') + poly(flat(3.3, 9.3, 3.8, 10.0, 0.95), '#fffefb') + box(2.7, 8.7, 0.95, 3.4, 9.5, 1.05, GREEN);
left += agent(4.95, 8.4) + person(4.95, 9.9) + person(3.0, 11.15);
left += part(5.84, 6, 6, 8.2) + part(5.84, 9.8, 6, 12);
left += part(0, 11.84, 6, 12, LOW);

// Front counter: Mail Copilot (+ approval desk and the way out)
let front = '';
front += tile(6, 6, 12, 12);
front += path3([[8.6, 11.7, 0.2], [8.6, 10.9, 0.2]], `fill="none" stroke="${INK}" stroke-opacity=".55" stroke-width="1.3"`) + path3([[8.38, 11.2, 0.2], [8.6, 10.9, 0.2], [8.82, 11.2, 0.2]], `fill="none" stroke="${INK}" stroke-opacity=".55" stroke-width="1.3"`);
front += agent(9.6, 6.75);
front += box(7.4, 7.3, 0.2, 10.6, 8.1, 1.1, WOOD);
front += box(7.65, 7.42, 1.1, 8.5, 7.98, 1.26, WHITE) + poly(flat(7.72, 7.48, 8.43, 7.92, 1.27), '#fffefb');
front += path3([[7.72, 7.48, 1.27], [8.07, 7.74, 1.27], [8.43, 7.48, 1.27]], `fill="none" stroke="${INK}" stroke-opacity=".6" stroke-width=".8"`);
front += poly(flat(9.3, 7.5, 9.8, 7.9, 1.1), '#fffefb') + poly(flat(9.9, 7.45, 10.35, 7.95, 1.1), '#bfe0d5');
// pigeonholes
front += box(6.2, 10.0, 0.2, 6.85, 11.7, 1.6, WOOD);
for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) {
  const y0 = 10.12 + c * 0.51, z0 = 0.4 + r * 0.58;
  front += poly(faceX(6.855, y0, y0 + 0.42, z0, z0 + 0.46), '#8b7a5a', 'stroke-width=".5"');
  if ((r + c) % 3 !== 1) front += poly(faceX(6.86, y0 + 0.05, y0 + 0.37, z0 + 0.02, z0 + 0.24), '#fffefb', 'stroke-width=".4"');
}
// approval desk
front += box(9.7, 9.9, 0.2, 11.3, 10.9, 1.0, OKDESK);
front += poly(flat(9.95, 10.1, 10.5, 10.7, 1.0), '#fffefb');
front += cyl(11.0, 10.25, 1.0, 1.32, 0.11, { t: '#3a352e', l: INK });
front += person(10.2, 11.4, 0.2, AMBER, CREAM);
// kerbs + door frame
front += part(6, 11.84, 8.0, 12, LOW) + part(9.2, 11.84, 12, 12, LOW);
front += part(11.84, 6, 12, 10.05, LOW) + part(11.84, 11.55, 12, 11.84, LOW);
front += box(11.86, 10.0, 0.2, 12.02, 10.15, 2.45, WALL) + box(11.86, 11.45, 0.2, 12.02, 11.6, 2.45, WALL) + box(11.86, 10.0, 2.3, 12.02, 11.6, 2.45, WALL);

// ---------- leaders (lift with their room) ----------
const lead = (id, d, [tx, ty]) => `<g class="lead lead--${id}"><path d="${d}L${tx} ${ty}" fill="none"/><circle cx="${tx}" cy="${ty}" r="3.2" fill="${INK}" stroke="none"/></g>`;
const XK = 262;
let leads = '';
leads += lead('back', `M6 92H${XK}`, P(0, 3.2, 2.9));
leads += lead('right', `M${W - 6} 92H${W - XK}`, P(9.15, 0.85, 2.75));
leads += lead('left', `M6 662H${XK}`, P(3.0, 11.6, 0.2));
leads += lead('front', `M${W - 6} 662H${W - XK}`, P(11.2, 8.8, 0.2));

// ---------- tokens (pieces of work) ----------
const HOV = 1.5;
function token(kind, x, y, ok) {
  const [sx, sy] = P(x, y, HOV);
  let b = '';
  if (kind === 'mail') {
    b += poly(flat(-0.5, -0.33, 0.5, 0.33, 0), '#fffefb', '', D);
    b += `<path d="M${D(-0.5, -0.33).join(' ')}L${D(0, 0.06).join(' ')}L${D(0.5, -0.33).join(' ')}" fill="none"/>`;
  } else if (kind === 'invoice') {
    b += poly(flat(-0.36, -0.48, 0.36, 0.48, 0), '#fffefb', '', D);
    b += poly(flat(-0.36, -0.48, 0.36, -0.28, 0), '#0e6b5a', '', D);
    for (const yy of [-0.1, 0.08, 0.26]) b += `<path d="M${D(-0.22, yy).join(' ')}L${D(0.22, yy).join(' ')}" fill="none" stroke-opacity=".55" stroke-width=".8"/>`;
  } else {
    b += box(-0.3, -0.3, -0.25, 0.3, 0.3, 0.3, WOOD, '', D);
    b += `<path d="M${D(0, -0.3, 0.3).join(' ')}L${D(0, 0.3, 0.3).join(' ')}L${D(0, 0.3, 0.05).join(' ')}" fill="none" stroke-width="1"/>`;
  }
  return `<g class="token token--${kind}${ok ? ' is-ok' : ''}" transform="translate(${sx} ${sy})"><ellipse cx="0" cy="${r1((HOV - 0.2) * S)}" rx="15" ry="7.5" fill="${INK}" opacity=".13" stroke="none"/><g class="token__body">${b}</g><g class="token__ok"><circle cx="15" cy="-15" r="7" fill="${AMBER}"/><path d="M11.5 -15l2.5 2.6 4.6 -5.2" fill="none" stroke-width="1.5"/></g></g>`;
}
const tokens = token('invoice', 3.5, 4.75, false) + token('mail', 8.6, 9.0, false) + token('parcel', 10.5, 10.4, true);

// ---------- assemble ----------
const slab = box(-0.25, -0.25, ZB, 12, 12, 0, SLAB);
const room = (id, s) => `<g class="room-g" id="room-${id}">${s}</g>`;
const svg = `<svg class="model__svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" focusable="false">
${bpG}
${plumbG}
<g id="building" stroke="${INK}" stroke-width=".9" stroke-linejoin="round" stroke-linecap="round">
<g id="slab">${slab}</g>
${room('back', back)}
${room('right', right)}
${room('left', left)}
${room('front', front)}
<g id="leads">${leads}</g>
<g id="tokens">${tokens}</g>
</g>
</svg>`;

const pct = ([x, y]) => `left:${r1(x / W * 100)}%;top:${r1(y / H * 100)}%`;
const tag = (id, room, name, style) => `<div class="tag tag--${id}" style="${style}"><strong>${name}</strong><span>${room}</span></div>`;
const yTop = `${r1((H - 92) / H * 100)}%`, yBot = `${r1((H - 662) / H * 100)}%`;
let labels = '';
labels += tag('back', 'Back office', 'TaxTidy', `left:0;bottom:${yTop}`);
labels += tag('right', 'Server cupboard', 'Super Agent', `right:0;bottom:${yTop}`);
labels += tag('left', 'Meeting table', 'Agent Room', `left:0;bottom:${yBot}`);
labels += tag('front', 'Front counter', 'Mail Copilot', `right:0;bottom:${yBot}`);
labels += `<span class="stamp" style="${pct(P(10.5, 10.4, 2.75))}">Approved</span>`;
const STG = ['Discover', 'Design', 'Build', 'Embed'];
NODES.forEach((n, i) => { labels += `<span class="bptag" style="${pct(P(n[0], n[1], ZB))}"><b>${i + 1}</b>${STG[i]}</span>`; });
labels += `<span class="bptag bptag--gate" style="${pct(P(9, 6, ZB))}">Your team reviews</span>`;

let html = fs.readFileSync(target, 'utf8');
html = html.replace(/<!--MODEL-->[\s\S]*?<!--\/MODEL-->/, `<!--MODEL-->${svg}<!--/MODEL-->`);
html = html.replace(/<!--LABELS-->[\s\S]*?<!--\/LABELS-->/, `<!--LABELS-->${labels}<!--/LABELS-->`);
fs.writeFileSync(target, html);
console.log('ok', svg.length);
