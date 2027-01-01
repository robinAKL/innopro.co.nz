// INNOPRO concept "signal": scroll turns a scattered operation into one running system.
// The page reads fully without this file; it adds the journey state, the scenario tabs and WebGL.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const journey = $('#journey');
const stage = $('#stage');
const steps = $$('.step');
const approveBtn = $('#approve-btn');
const resetBtn = $('#reset-btn');
const approveBox = $('#approve-box');
const statusText = $('#approve-status-text');
const waiting = $('#waiting');
const header = $('#site-header');
const hudNum = $('#hud-num'), hudName = $('#hud-name'), hudFill = $('#hud-fill');

const NAMES = ['Today', 'Discover', 'Design', 'Build', 'Sign-off'];
const mqPhone = matchMedia('(max-width: 860px)');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const LAST = steps.length - 1;

const state = { p: 0, step: 0, approved: false };
let scene = null;

$('#year').textContent = new Date().getFullYear();

// ── progress: which step sits on the focus line ─────────────────────────────
function readProgress() {
  const sr = stage.getBoundingClientRect();
  const vh = innerHeight, phone = mqPhone.matches;
  const top = Math.min(Math.max(sr.bottom, 0), vh * 0.68);
  const focus = phone ? top + (vh - top) * 0.45 : vh / 2;
  const c = steps.map((s) => { const r = s.getBoundingClientRect(); return phone ? r.top + 80 : r.top + Math.min(r.height, vh) / 2; });
  if (c[0] >= focus) return 0;
  if (c[LAST] <= focus) return LAST;
  for (let i = 0; i < LAST; i++) if (c[i] <= focus && focus < c[i + 1]) return i + (focus - c[i]) / (c[i + 1] - c[i]);
  return 0;
}
const hudLabel = () => (state.approved && state.step === LAST ? 'Running' : NAMES[state.step]);

let ticking = false;
function apply() {
  ticking = false;
  header.classList.toggle('is-stuck', scrollY > 24);
  const p = readProgress();
  state.p = p;
  const step = Math.round(p);
  if (step !== state.step || !journey.dataset.ready) {
    state.step = step;
    journey.dataset.ready = '1';
    journey.dataset.step = String(step);
    steps.forEach((s, i) => s.classList.toggle('is-active', i === step));
    hudNum.textContent = '0' + step;
    hudName.textContent = hudLabel();
  }
  hudFill.style.width = (p / LAST * 100).toFixed(1) + '%';
  if (scene) scene.setProgress(p);
  // scrolled on without deciding?
  waiting.hidden = !(journey.getBoundingClientRect().bottom < innerHeight * 0.45 && !state.approved);
}
function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(apply); } }
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', onScroll);
apply();

// ── the one decision ────────────────────────────────────────────────────────
function setApproved(v) {
  state.approved = v;
  journey.dataset.approved = String(v);
  approveBox.classList.toggle('is-sent', v);
  approveBtn.hidden = v;
  resetBtn.hidden = !v;
  statusText.textContent = v ? 'Signed off by you. The system is live.' : 'Waiting for your sign-off. Nothing is live.';
  hudName.textContent = hudLabel();
  if (scene) v ? scene.approve() : scene.reset();
  waiting.hidden = true;
}
approveBtn.addEventListener('click', () => { setApproved(true); resetBtn.focus({ preventScroll: true }); });
resetBtn.addEventListener('click', () => { setApproved(false); approveBtn.focus({ preventScroll: true }); });

// ── one workflow or the whole operation: same method, more blocks ───────────
const scaleBtns = $$('#scale button');
scaleBtns.forEach((b) => b.addEventListener('click', () => {
  if (b.getAttribute('aria-pressed') === 'true') return;
  scaleBtns.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  stage.classList.add('is-swapping');
  setTimeout(() => { if (scene) scene.setScale(Number(b.dataset.scale)); stage.classList.remove('is-swapping'); }, 230);
}));

// ── small-screen menu ───────────────────────────────────────────────────────
const menu = $('.menu');
menu?.addEventListener('click', (e) => { if (e.target.closest('a')) menu.open = false; });

// ── industry scenarios: tabs that replay read, draft, check, approve ──────────────────
{
  const tabs = $$('#ind-tabs a'), panels = $$('.ind__panel');
  const list = $('#ind-tabs'); list.setAttribute('role', 'tablist'); list.setAttribute('aria-label', 'Industry scenarios');
  const select = (i, focus) => {
    tabs.forEach((t, k) => { t.setAttribute('aria-selected', String(k === i)); t.tabIndex = k === i ? 0 : -1; });
    panels.forEach((pn, k) => {
      const on = k === i;
      if (on && pn.classList.contains('is-on')) { pn.classList.remove('is-on'); void pn.offsetWidth; } // replay
      pn.classList.toggle('is-on', on);
    });
    if (focus) tabs[i].focus();
  };
  tabs.forEach((t, i) => {
    t.setAttribute('role', 'tab'); t.setAttribute('aria-controls', panels[i].id);
    panels[i].setAttribute('role', 'tabpanel');
    t.addEventListener('click', (e) => { e.preventDefault(); select(i); });
    t.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (d) { e.preventDefault(); select((i + d + tabs.length) % tabs.length, true); }
    });
  });
  select(0);
}

// ── WebGL, loaded after first paint; the SVG stills stay if anything fails ──
function hasWebGL() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2')); } catch { return false; }
}
async function boot() {
  try {
    const { createScene } = await import('./scene.js');
    const phone = mqPhone.matches;
    try {
      const hs = $('#hero-stage');
      const h = createScene({ canvas: $('#hero-scene'), labels: $('#hero-labels'), stage: hs, phone, mode: 'hero' });
      h.onReady(() => hs.classList.add('is-live'));
    } catch { /* hero keeps its still */ }
    scene = createScene({ canvas: $('#scene'), labels: $('#labels'), stage, phone, mode: 'story' });
    scene.setProgress(state.p, true);
    if (state.approved) scene.approve(true);
    scene.onReady(() => stage.classList.add('is-live'));
  } catch { scene = null; }
}
if (!reduce && hasWebGL()) {
  const go = () => ('requestIdleCallback' in window ? requestIdleCallback(boot, { timeout: 1200 }) : setTimeout(boot, 200));
  if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true });
}
