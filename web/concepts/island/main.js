// Page logic: which stop is active, labels (with collision handling), docking the island into
// the services section, and lazy-loading the WebGL scene after first paint.
import * as L from './layout.js';

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const island = $('#island'), canvas = $('#scene'), labelsEl = $('#labels'), fallback = $('#fallback');
const stageSlot = $('#stage-slot'), dockSlot = $('#dock-slot'), dockHint = $('#dock-hint'), pauseBtn = $('#pause');
const services = $('#services'), jump = $('.jump');
const steps = $$('[data-stop]'), crews = $$('.crew[data-focus]'), jumpBtns = $$('[data-jump]');
const mqMobile = matchMedia('(max-width: 860px)'), mqReduce = matchMedia('(prefers-reduced-motion: reduce)');

const state = { stop: 'hero', dock: false, focus: null, hover: null, paused: false };
let scene = null;
const USES = { retail: ['super'], trades: [], office: ['tax'], harbour: ['mail', 'super'], studio: ['room'] };
const isDistrict = id => L.DISTRICTS.some(d => d.id === id);

// ------------------------------------------------------------------ labels
const defs = [];
function addLabel(o) {
  const el = document.createElement(o.click ? 'button' : 'span');
  if (o.click) { el.type = 'button'; el.tabIndex = -1; el.addEventListener('click', o.click); }
  el.className = 'lbl ' + (o.cls || ''); el.innerHTML = o.html;
  labelsEl.appendChild(el); defs.push({ ...o, el, slot: 0 }); return el;
}
addLabel({ id: 'gate', cls: 'lbl--gate', prio: 0, html: 'You approve', at: () => L.ANCHOR.gate, show: () => true });
const cargoEl = addLabel({ id: 'cargo', cls: 'lbl--cargo', prio: 1, html: '', slots: [3, 2, 1, 0], at: () => scene && scene.cargo.on ? [scene.cargo.x, 0.3, scene.cargo.z] : null, show: s => !!scene && (!s.dock || s.focus === 'fleet') && s.stop !== 'kit' });
L.DISTRICTS.forEach(d => addLabel({
  id: d.id, cls: 'lbl--district', prio: 3, html: `<span class="long">${d.name.replace('&', '&amp;')}</span><span class="short">${d.short}</span>`,
  at: () => L.ANCHOR[d.id], click: () => goTo(d.id),
  show: s => s.dock ? !s.focus : (s.stop === 'hero' || s.stop === d.id), hot: s => !s.dock && s.stop === d.id
}));
addLabel({ id: 'hub', cls: 'lbl--hub', prio: 4, html: 'INNOPRO<span class="long">works</span>', at: () => L.ANCHOR.hub, show: s => s.dock ? !s.focus : (s.stop === 'hero' || s.stop === 'gate' || isDistrict(s.stop)) });
L.PRODUCTS.forEach(p => addLabel({
  id: p.id, cls: 'lbl--pin', prio: 2, html: `<b class="badge">${p.n}</b>${p.name}<i class="long">· ${p.place.toLowerCase()}</i>`,
  at: () => L.ANCHOR[p.id], show: s => !s.dock && (s.stop === 'kit' || (USES[s.stop] || []).includes(p.id)), hot: s => s.hover === p.id
}));
Object.entries(L.FOCUS).forEach(([key, f], i) => {
  addLabel({ id: 'crew-' + key, cls: 'lbl--pin', prio: 1.5, html: `<b class="badge badge--sq">${f.letter}</b><span class="long">${f.crew}</span>`, solo: true,
    at: () => key === 'fleet' && scene ? scene.vanPos(3) : L.CREW_PIN[key], show: s => !s.dock && s.stop === 'kit', hot: s => s.hover === key });
  const pins = key === 'fleet' ? [0, 2, 4].map(n => ({ van: n, text: 'Van' })) : f.pins;
  pins.forEach(pin => addLabel({ id: 'pin-' + key, cls: 'lbl--pin', prio: 2, html: `<b class="badge badge--sq">${f.letter}</b>${pin.text}`,
    at: () => pin.van != null ? (scene ? scene.vanPos(pin.van) : [...L.DISTRICTS[pin.van].door.slice(0, 1), 0.5, L.DISTRICTS[pin.van].door[1]]) : pin.at, show: s => s.dock && s.focus === key }));
});
defs.sort((a, b) => a.prio - b.prio);
const ring = document.createElement('span'); ring.className = 'ring'; labelsEl.appendChild(ring);

// static projection: maps world points onto the SVG fallback as it is drawn right now
function projectFallback(x, y, z) {
  const svg = fallback.firstElementChild; if (!svg) return null;
  const r = svg.getBoundingClientRect(), o = island.getBoundingClientRect();
  const k = Math.min(r.width / L.STATIC.W, r.height / L.STATIC.H);
  const p = L.projectStatic(x, y, z);
  return { x: r.left - o.left + (r.width - L.STATIC.W * k) / 2 + p.x * k, y: r.top - o.top + (r.height - L.STATIC.H * k) / 2 + p.y * k, k: k * L.STATIC.scale };
}
const project = (x, y, z) => scene ? scene.project(x, y, z) : projectFallback(x, y, z);

const hit = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
function layoutLabels() {
  const W = island.clientWidth, H = island.clientHeight, o = island.getBoundingClientRect();
  const mobile = mqMobile.matches, placed = [];
  const obstacle = el => { if (!el || !el.offsetParent) return; const r = el.getBoundingClientRect(); if (r.width) placed.push({ l: r.left - o.left - 6, r: r.right - o.left + 6, t: r.top - o.top - 6, b: r.bottom - o.top + 6 }); };
  if (!state.dock) {
    obstacle(jump);
    if (!mobile) { const a = steps.find(s => s.dataset.stop === state.stop); obstacle(a && a.firstElementChild); obstacle($('#top-bar')); }
  }
  if (!pauseBtn.hidden) obstacle(pauseBtn);
  if (scene && scene.cargo.on) { const t = scene.cargo.text; if (cargoEl.textContent !== t) cargoEl.textContent = t; cargoEl.classList.toggle('ok', scene.cargo.ok); }
  for (const d of defs) {
    const el = d.el; let on = d.show(state); const a = on && d.at(); const p = a && project(a[0], a[1], a[2]);
    if (!p) on = false;
    if (on) {
      el.classList.toggle('hot', !!(d.hot && d.hot(state)));
      el.classList.toggle('brief', state.stop === 'kit');
      let ok = false;
      // try the full label first; a pin may fall back to its badge alone when space is tight
      for (const solo of d.solo ? (mobile ? [true] : [false, true]) : [false]) {
        el.classList.toggle('solo', solo);
        const w = el.offsetWidth, h = el.offsetHeight, g = 9;
        const cand = [[p.x - w / 2, p.y - h - g], [p.x + g, p.y - h / 2], [p.x - w - g, p.y - h / 2], [p.x - w / 2, p.y + g], [p.x - w * 0.15, p.y - h - g], [p.x - w * 0.85, p.y - h - g]];
        const order = d.slots ? d.slots : [d.slot, 0, 1, 2, 4, 5, 3];
        for (const s of order) {
          const c = cand[s], r = { l: c[0], r: c[0] + w, t: c[1], b: c[1] + h };
          if (r.l < 4 || r.r > W - 4 || r.t < 4 || r.b > H - 4) continue;
          if (placed.some(q => hit(r, q))) continue;
          placed.push({ l: r.l - 3, r: r.r + 3, t: r.t - 3, b: r.b + 3 }); d.slot = s;
          el.style.transform = `translate(${Math.round(c[0])}px,${Math.round(c[1])}px)`; ok = true; break;
        }
        if (ok) break;
      }
      on = ok;
    }
    el.classList.toggle('on', !!on);
  }
  // fallback-only highlight ring (the 3D scene draws its own on the ground)
  const h = !scene && haloFor();
  const hp = h && projectFallback(h.x, 0, h.z);
  if (hp) { const rx = h.r * hp.k, ry = rx * Math.sin(L.STATIC.el); ring.style.width = rx * 2 + 'px'; ring.style.height = ry * 2 + 'px'; ring.style.transform = `translate(${hp.x - rx}px,${hp.y - ry}px)`; }
  ring.classList.toggle('on', !!hp);
}

// ------------------------------------------------------------------ view and mode
function haloFor() {
  const key = state.dock ? null : (state.hover || state.stop);
  const d = L.DISTRICTS.find(q => q.id === key); if (d) return { x: d.x, z: d.z, r: 2.25 };
  const p = L.PRODUCTS.find(q => q.id === key); if (p) return { x: p.x, z: p.z, r: 1.3 };
  if (key === 'gate' && state.hover === 'gate') return { x: L.GATE.x + 0.3, z: L.GATE.z, r: 1.4 };
  return null;
}
function currentView() {
  const m = mqMobile.matches; let v, f;
  if (state.dock) { const fo = state.focus && L.FOCUS[state.focus]; v = fo ? fo.view : { t: [0, 0.8], r: 9.6, az: 0.5 }; f = { cx: 0.5, cy: 0.5, fw: 0.98, fh: 0.9 }; }
  else { v = L.STOPS[state.stop]; f = m ? { cx: 0.5, cy: 0.46, fw: 0.98, fh: 0.74 } : (state.stop === 'hero' || state.stop === 'kit' ? { cx: 0.735, cy: 0.52, fw: 0.6, fh: 0.8 } : { cx: 0.68, cy: 0.53, fw: 0.6, fh: 0.8 }); }
  return { tx: v.t[0], tz: v.t[1], r: (m && v.rm) || v.r, az: v.az, spin: !!v.spin, sway: !!v.sway, ...f };
}
function apply(jumpCam) {
  const key = state.dock ? state.focus : state.hover;
  const tags = key && L.FOCUS[key] ? L.FOCUS[key].tags : key === 'gate' ? ['gate'] : (key && !state.dock ? [key] : null);
  if (scene) {
    scene.setView(currentView(), jumpCam);
    scene.setMode({ vans: !state.dock && isDistrict(state.stop) ? state.stop : 'all', tags, halo: haloFor() });
  } else layoutLabels();
  steps.forEach(s => s.classList.toggle('is-active', s.dataset.stop === state.stop));
  jumpBtns.forEach(b => b.dataset.jump === state.stop ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
  crews.forEach(c => c.classList.toggle('is-active', state.dock && c.dataset.focus === state.focus));
  if (dockHint) { const f = state.focus && L.FOCUS[state.focus]; dockHint.textContent = f ? `${f.crew}: ${$('h3', crews.find(c => c.dataset.focus === state.focus)).textContent}` : 'Point at a service line to see its crew on the island.'; }
}

function goTo(stop) {
  const el = steps.find(s => s.dataset.stop === stop); if (!el) return;
  const behavior = mqReduce.matches ? 'auto' : 'smooth';
  if (mqMobile.matches) { const card = el.firstElementChild, vb = stageSlot.getBoundingClientRect().bottom; window.scrollTo({ top: card.getBoundingClientRect().top + scrollY - vb - 14, behavior }); }
  else window.scrollTo({ top: el.getBoundingClientRect().top + scrollY + 2, behavior });
}
jumpBtns.forEach(b => b.addEventListener('click', () => goTo(b.dataset.jump)));

let scrollFocus = null, ticking = false;
function onScroll() {
  ticking = false;
  const ih = innerHeight, m = mqMobile.matches;
  const sr = services.getBoundingClientRect();
  const dock = sr.top < ih * (m ? 0.7 : 0.8) && sr.bottom > ih * 0.25;
  let changed = false, moved = false;
  if (dock !== state.dock) {
    state.dock = dock; changed = moved = true; state.hover = null;
    (dock ? dockSlot : stageSlot).insertBefore(island, dock ? null : stageSlot.firstChild);
    resize();
  }
  if (dock) {
    const top = m ? dockSlot.getBoundingClientRect().bottom : 0, line = top + (ih - top) * (m ? 0.35 : 0.42);
    let best = null; for (const c of crews) { const r = c.getBoundingClientRect(); if (r.top <= line) best = c.dataset.focus; }
    if (!m && crews[0].getBoundingClientRect().top > ih * 0.75) best = null;
    if (best !== scrollFocus) { scrollFocus = best; state.focus = best; changed = true; }
  } else {
    const vb = stageSlot.getBoundingClientRect().bottom, line = m ? vb + (ih - vb) * 0.5 : ih * 0.55;
    let stop = steps[0].dataset.stop;
    for (const s of steps) if (s.getBoundingClientRect().top <= line) stop = s.dataset.stop;
    if (stop !== state.stop) { state.stop = stop; state.hover = null; changed = true; }
  }
  if (changed) apply(moved); else if (!scene) layoutLabels();
}
addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });

// hover / focus: services (docked island) and legend entries (stage)
crews.forEach(c => {
  const set = () => { if (state.dock && state.focus !== c.dataset.focus) { state.focus = c.dataset.focus; apply(); } };
  c.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') set(); });
  c.addEventListener('focusin', set);
});
$$('.legend [data-focus]').forEach(a => {
  const on = () => { if (!state.dock) { state.hover = a.dataset.focus; apply(); } };
  const off = () => { if (state.hover === a.dataset.focus) { state.hover = null; apply(); } };
  a.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') on(); }); a.addEventListener('pointerleave', off);
  a.addEventListener('focus', on); a.addEventListener('blur', off);
});

// close the small-screen menu after choosing a link
const menu = $('.menu'); if (menu) menu.addEventListener('click', e => { if (e.target.closest('a')) menu.removeAttribute('open'); });

// ------------------------------------------------------------------ sizing, visibility, pause
function resize() { if (scene) scene.resize(island.clientWidth, island.clientHeight); else layoutLabels(); }
new ResizeObserver(resize).observe(island);
addEventListener('resize', () => { onScroll(); apply(true); });
let visible = true;
const run = () => scene && scene.setRunning(visible && !document.hidden);
new IntersectionObserver(es => { visible = es[es.length - 1].isIntersecting; run(); }).observe(island);
document.addEventListener('visibilitychange', run);
pauseBtn.addEventListener('click', () => {
  state.paused = !state.paused; pauseBtn.setAttribute('aria-pressed', String(state.paused));
  $('span', pauseBtn).textContent = state.paused ? 'Play motion' : 'Pause motion';
  if (scene) scene.setPaused(state.paused);
});

// clicking a district on the island jumps to it
let down = null;
canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (!scene || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) return;
  const r = canvas.getBoundingClientRect(), id = scene.pick(e.clientX - r.left, e.clientY - r.top);
  if (id) { if (state.dock) document.getElementById('industries').scrollIntoView(); goTo(id); }
});
canvas.addEventListener('pointermove', e => { if (!scene || e.pointerType === 'touch') return; const r = canvas.getBoundingClientRect(); canvas.style.cursor = scene.pick(e.clientX - r.left, e.clientY - r.top) ? 'pointer' : ''; });

// ------------------------------------------------------------------ boot
onScroll(); apply(true); layoutLabels();
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!scene) layoutLabels(); });

function webglOK() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } }
async function boot3D() {
  if (mqReduce.matches || !webglOK()) return; // the still illustration stays
  try {
    const [THREE, S] = await Promise.all([import(THREE_URL), import('./scene.js')]);
    const sc = S.createScene(THREE, L, { canvas, mobile: mqMobile.matches, onFrame: layoutLabels });
    scene = sc;
    sc.resize(island.clientWidth, island.clientHeight);
    apply(true); sc.renderOnce();
    island.classList.add('is-3d'); pauseBtn.hidden = false;
    sc.setPaused(state.paused); run();
    window.__island = { scene: sc, state };
  } catch (err) { scene = null; island.classList.remove('is-3d'); layoutLabels(); console.warn('Island 3D unavailable, keeping the still illustration.', err); }
}
const idle = window.requestIdleCallback || (f => setTimeout(f, 200));
if (document.readyState === 'complete') idle(boot3D); else addEventListener('load', () => idle(boot3D), { once: true });
