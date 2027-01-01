/* INNOPRO concept "lines": trains, line legend and journey planner. The page reads fully without this file. */
(() => {
  'use strict';
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const NS = 'http://www.w3.org/2000/svg';
  const COL = { 1: '#d81e5b', 2: '#f08a00', 3: '#1463db', 4: '#0b7f3c', 5: '#7a3fd0', 6: '#00a3be' };
  const DARK = { 1: '#86133a', 2: '#955600', 3: '#0c3d88', 4: '#074f25', 5: '#4c2781', 6: '#006576' };

  const y = $('#year'); if (y) y.textContent = new Date().getFullYear();

  // ---- nav
  const tog = $('.hdr__toggle'), nav = $('#nav');
  if (tog && nav) {
    const set = o => { nav.classList.toggle('is-open', o); tog.setAttribute('aria-expanded', o); };
    tog.addEventListener('click', () => set(!nav.classList.contains('is-open')));
    nav.addEventListener('click', e => { if (e.target.closest('a')) set(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('is-open')) { set(false); tog.focus(); } });
  }

  // ---- polyline with length lookup
  class Poly {
    constructor(pts) { this.p = pts; this.c = [0]; for (let i = 1; i < pts.length; i++) this.c.push(this.c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); this.L = this.c[this.c.length - 1]; }
    static fromPath(el, step = 4) { const L = el.getTotalLength(), n = Math.max(2, Math.ceil(L / step)), pts = []; for (let i = 0; i <= n; i++) { const q = el.getPointAtLength(L * i / n); pts.push([q.x, q.y]); } return new Poly(pts); }
    idx(s) { let a = 0, b = this.c.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (this.c[m] <= s) a = m; else b = m; } return a; }
    at(s) { s = Math.max(0, Math.min(this.L, s)); const i = this.idx(s), j = Math.min(i + 1, this.p.length - 1), d = this.c[j] - this.c[i] || 1, t = (s - this.c[i]) / d; return [this.p[i][0] + (this.p[j][0] - this.p[i][0]) * t, this.p[i][1] + (this.p[j][1] - this.p[i][1]) * t]; }
    slice(s0, s1) { s0 = Math.max(0, s0); s1 = Math.min(this.L, s1); if (s1 <= s0) s1 = s0 + .01; const out = [this.at(s0)]; for (let i = this.idx(s0) + 1; i < this.p.length && this.c[i] < s1; i++) out.push(this.p[i]); out.push(this.at(s1)); return out; }
    d(s0, s1) { return 'M' + this.slice(s0, s1).map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L'); }
    nearest(x, yy) { let best = 0, bd = 1e9; for (let i = 0; i < this.p.length; i++) { const dd = (this.p[i][0] - x) ** 2 + (this.p[i][1] - yy) ** 2; if (dd < bd) { bd = dd; best = i; } } return this.c[best]; }
  }

  // ---- a map instance (hero full map, phone strip, planner clone)
  const ticking = new Set();
  class NetMap {
    constructor(box, opts = {}) {
      this.box = box; this.el = $('.map', box); this.opts = opts; this.ready = false; this.visible = false; this.trains = [];
      this.strip = this.el.classList.contains('map--strip');
      new IntersectionObserver(es => { this.visible = es[0].isIntersecting; if (this.visible) { this.init(); ticking.add(this); kick(); } else ticking.delete(this); }, { rootMargin: '80px' }).observe(box);
    }
    init() {
      if (this.ready) return; if (!this.box.getClientRects().length) return;
      this.polys = {};
      $$('.ln__top', this.el).forEach(p => { this.polys[p.parentNode.dataset.line] = Poly.fromPath(p, this.strip ? 3 : 4); });
      this.ap = $('.flag--approve', this.el);
      if (!this.opts.route) {
        $$('.train', this.el).forEach((g, i, all) => {
          const n = g.dataset.line, poly = this.polys[n];
          const t = { g, paths: $$('path', g), poly, len: this.strip ? 34 : 46, v: this.strip ? 46 : 78, s: 0, hold: 0 };
          t.s = poly.L * ((i * 0.37 + 0.12) % 0.9);
          this.trains.push(t);
        });
      }
      this.ready = true; this.draw(0);
      if (this.opts.onready) this.opts.onready(this);
    }
    hit() { if (!this.ap || RM) return; this.ap.classList.remove('is-hit'); void this.ap.offsetWidth; this.ap.classList.add('is-hit'); }
    draw(dt) {
      for (const t of this.trains) {
        if (dt) {
          if (t.hold > 0) { t.hold -= dt; if (t.hold <= 0) t.s = 0; }
          else { t.s += t.v * dt; if (t.s >= t.poly.L) { t.s = t.poly.L; t.hold = 1.1; this.hit(); } }
        }
        const d = t.poly.d(t.s - t.len, t.s);
        for (const p of t.paths) p.setAttribute('d', d);
      }
      if (this.routeTrain) this.routeTrain(dt);
    }
  }
  let raf = 0, last = 0;
  function frame(now) {
    const dt = Math.min(.05, (now - last) / 1000 || 0); last = now;
    for (const m of ticking) if (m.ready) m.draw(dt);
    raf = ticking.size && !RM && !document.hidden ? requestAnimationFrame(frame) : 0;
  }
  function kick() { if (!raf && !RM && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  document.addEventListener('visibilitychange', kick);

  const heroBoxes = $$('.hero__map .mapbox');
  const heroMaps = heroBoxes.map(b => new NetMap(b));

  // ---- legend: point at / tap a line
  const list = $('#key-list'), panel = $('#key-panel');
  if (list && panel) {
    const links = $$('.key__line', list), details = $$('.key__detail', panel);
    let pinned = 0, timer = 0;
    const show = n => {
      heroMaps.forEach(m => { if (n) m.el.dataset.line = n; else delete m.el.dataset.line; });
      details.forEach(d => { d.hidden = +d.dataset.line !== n; });
      links.forEach(a => a.classList.toggle('is-on', +a.dataset.line === n));
    };
    const pin = n => { pinned = pinned === n ? 0 : n; links.forEach(a => a.setAttribute('aria-pressed', +a.dataset.line === pinned)); show(pinned); };
    links.forEach(a => {
      const n = +a.dataset.line;
      a.setAttribute('role', 'button'); a.setAttribute('aria-pressed', 'false'); a.setAttribute('aria-controls', 'key-panel');
      a.addEventListener('click', e => { e.preventDefault(); pin(n); });
      a.addEventListener('keydown', e => { if (e.key === ' ') { e.preventDefault(); pin(n); } if (e.key === 'Escape' && pinned) pin(pinned); });
      a.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { clearTimeout(timer); show(n); } });
      a.addEventListener('focus', () => { if (a.matches(':focus-visible')) show(n); });
      a.addEventListener('blur', () => show(pinned));
    });
    const leave = e => { if (e.pointerType === 'mouse') { clearTimeout(timer); timer = setTimeout(() => show(pinned), 220); } };
    list.addEventListener('pointerleave', leave);
    panel.addEventListener('pointerenter', () => clearTimeout(timer));
    panel.addEventListener('pointerleave', leave);
  }

  // ---- journey planner
  const JOURNEYS = {
    retail: { plate: 'retail', stops: ['R', 'SA', 'X', 'AP'], legs: [[1, 'R', 'SA'], [3, 'SA', 'AP']] },
    trades: { plate: 'trades', stops: ['T', 'X', 'AP'], legs: [[2, 'T', 'X'], [3, 'X', 'AP']] },
    office: { plate: 'office', stops: ['O', 'TT', 'AP'], legs: [[1, 'O', 'TT'], [1, 'TT', 'AP']] },
    wholesale: { plate: 'wholesale', stops: ['W', 'MC', 'SA', 'AP'], legs: [[4, 'W', 'MC'], [4, 'MC', 'SA'], [4, 'SA', 'AP']] },
    software: { plate: 'software', stops: ['S5', 'AR', 'PL', 'MO', 'AP'], legs: [[5, 'S5', 'AR'], [5, 'AR', 'AP']] },
  };
  const tabsEl = $('#plan-tabs'), planMap = $('#plan-map');
  if (tabsEl) {
    const tabs = $$('.plan__tab', tabsEl), cards = $$('.jny');
    let current = null, pm = null;
    tabsEl.setAttribute('role', 'tablist');
    tabs.forEach(t => { const c = $('#ind-' + t.dataset.j); t.setAttribute('role', 'tab'); t.id = 'tab-' + t.dataset.j; t.setAttribute('aria-controls', c.id); c.setAttribute('role', 'tabpanel'); c.setAttribute('aria-labelledby', t.id); c.tabIndex = -1; $$('.itin__stop', c).forEach((s, i) => s.style.setProperty('--i', i)); });

    const el = (tag, cls, attrs) => { const e = document.createElementNS(NS, tag); e.setAttribute('class', cls); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
    function renderRoute(animate) {
      if (!pm || !pm.ready || !current) return;
      const J = JOURNEYS[current], map = pm.el, g = $('.route', map);
      g.textContent = '';
      const pos = {}; $$('.flag[data-st]', map).forEach(f => { pos[f.dataset.st] = [+f.dataset.x, +f.dataset.y]; f.classList.toggle('on', J.stops.includes(f.dataset.st)); });
      $$('.pl', map).forEach(p => p.classList.toggle('on', p.dataset.d === J.plate));
      $$('.st[data-st]', map).forEach(p => p.classList.toggle('on', J.stops.includes(p.dataset.st)));
      const legs = J.legs.map(([n, a, b]) => { const poly = pm.polys[n], s0 = poly.nearest(...pos[a]), s1 = b === 'AP' ? poly.L : poly.nearest(...pos[b]); return { n, pts: poly.slice(s0, s1) }; });
      const layers = [['rt__sh', () => ({ transform: 'translate(6 12)' })], ['rt__case', () => ({})], ['rt__side', l => ({ stroke: DARK[l.n], transform: 'translate(0 4)' })], ['rt__top', l => ({ stroke: COL[l.n] })]];
      let delay = 0; const anims = [];
      legs.forEach(l => { l.poly = new Poly(l.pts); l.d = l.poly.d(0, l.poly.L); });
      for (const [cls, fn] of layers) legs.forEach((l, i) => { const p = el('path', cls, Object.assign({ d: l.d }, fn(l))); g.appendChild(p); anims.push([p, l, i]); });
      const total = new Poly(legs.flatMap(l => l.pts));
      const bounds = []; let acc = 0; legs.forEach(l => { acc += l.poly.L; bounds.push(acc); });
      if (animate && !RM) {
        const starts = []; legs.forEach((l, i) => { starts[i] = delay; delay += Math.max(350, l.poly.L * 1.25); });
        anims.forEach(([p, l, i]) => { p.style.strokeDasharray = l.poly.L + 1; p.animate([{ strokeDashoffset: l.poly.L + 1 }, { strokeDashoffset: 0 }], { duration: Math.max(350, l.poly.L * 1.25), delay: starts[i], easing: 'linear', fill: 'backwards' }); });
      }
      // the train for this journey
      let tg = $('.train--route', map);
      if (!tg) { tg = $('.train', map).cloneNode(true); tg.classList.add('train--route'); $('.trains', map).appendChild(tg); }
      const tp = $$('path', tg), stripe = $('.train__stripe', tg);
      const st = { s: RM ? total.L : 0, hold: RM ? 0 : delay / 1000 * .0, wait: 0 };
      const place = () => { const d = total.d(st.s - 46, st.s); tp.forEach(p => p.setAttribute('d', d)); const k = bounds.findIndex(b => st.s <= b + .5); stripe.setAttribute('stroke', COL[legs[k < 0 ? legs.length - 1 : k].n]); };
      place();
      pm.routeTrain = dt => {
        if (RM || !dt) return;
        if (st.wait > 0) { st.wait -= dt; if (st.wait <= 0) st.s = 0; }
        else { st.s += 150 * dt; if (st.s >= total.L) { st.s = total.L; st.wait = 2.2; pm.hit(); } }
        place();
      };
    }
    function ensureMap() {
      if (pm || !planMap || getComputedStyle(planMap).display === 'none') return;
      const src = $('.mapbox--full'); if (!src) return;
      const box = src.cloneNode(true); delete $('.map', box).dataset.line; $('.map', box).classList.add('is-route');
      planMap.appendChild(box);
      pm = new NetMap(box, { route: true, onready: () => renderRoute(true) });
    }
    function select(j, focus, animate = true) {
      if (!JOURNEYS[j]) return; current = j;
      tabs.forEach(t => { const on = t.dataset.j === j; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; if (on && focus) t.focus(); });
      cards.forEach(c => c.classList.toggle('is-active', c.dataset.j === j));
      ensureMap(); renderRoute(animate);
    }
    tabs.forEach((t, i) => {
      t.addEventListener('click', e => { e.preventDefault(); select(t.dataset.j); });
      t.addEventListener('keydown', e => {
        const k = e.key; let n = -1;
        if (k === 'ArrowRight' || k === 'ArrowDown') n = (i + 1) % tabs.length; else if (k === 'ArrowLeft' || k === 'ArrowUp') n = (i - 1 + tabs.length) % tabs.length; else if (k === 'Home') n = 0; else if (k === 'End') n = tabs.length - 1; else if (k === ' ') { e.preventDefault(); select(t.dataset.j); }
        if (n >= 0) { e.preventDefault(); select(tabs[n].dataset.j, true); }
      });
    });
    const fromHash = () => { const m = /^#ind-(\w+)$/.exec(location.hash); return m && JOURNEYS[m[1]] ? m[1] : null; };
    select(fromHash() || 'retail', false, true);
    addEventListener('hashchange', () => { const j = fromHash(); if (j) select(j); });
    let rz = 0; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { ensureMap(); }, 200); });
  }

  if (RM) heroMaps.forEach(m => { /* parked trains are drawn once in init() */ });
})();
