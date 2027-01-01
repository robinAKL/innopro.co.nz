// INNOPRO concept "signal": scroll drives one piece of work through four gates.
// The page reads fully without this file; this only adds the journey state and WebGL.

const $ = (s, r = document) => r.querySelector(s);
const journey = $('#journey');
const stage = $('#stage');
const steps = [...document.querySelectorAll('.step')];
const approveBtn = $('#approve-btn');
const resetBtn = $('#reset-btn');
const approveBox = $('#approve-box');
const statusText = $('#approve-status-text');
const waiting = $('#waiting');
const hudNum = $('#hud-num'), hudName = $('#hud-name'), hudFill = $('#hud-fill');

const NAMES = ['Arrives', 'Read', 'Draft', 'Check', 'You decide'];
const mqPhone = matchMedia('(max-width: 860px)');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const LAST = steps.length - 1;

const state = { p: 0, step: 0, approved: false };
let scene = null;

// ── progress: which step sits on the focus line ─────────────────────────────
function readProgress() {
  const sr = stage.getBoundingClientRect();
  const vh = innerHeight;
  // phone: copy lives below the sticky canvas; desktop: beside it
  const phone = mqPhone.matches;
  const top = Math.min(Math.max(sr.bottom, 0), vh * 0.6);
  const focus = phone ? top + (vh - top) * 0.45 : vh / 2;
  const c = steps.map((s) => { const r = s.getBoundingClientRect(); return phone ? r.top + 90 : r.top + Math.min(r.height, vh) / 2; });
  if (c[0] >= focus) return 0;
  if (c[LAST] <= focus) return LAST;
  for (let i = 0; i < LAST; i++) {
    if (c[i] <= focus && focus < c[i + 1]) return i + (focus - c[i]) / (c[i + 1] - c[i]);
  }
  return 0;
}

function apply() {
  ticking = false;
  const p = readProgress();
  state.p = p;
  const step = Math.round(p);
  if (step !== state.step || !journey.dataset.ready) {
    state.step = step;
    journey.dataset.ready = '1';
    journey.dataset.step = String(step);
    steps.forEach((s, i) => s.classList.toggle('is-active', i === step));
    hudNum.textContent = '0' + step;
    hudName.textContent = state.approved && step === LAST ? 'Sent' : NAMES[step];
  }
  hudFill.style.width = (p / LAST * 100).toFixed(1) + '%';
  if (scene) scene.setProgress(p);

  // scrolled on without deciding?
  const past = journey.getBoundingClientRect().bottom < innerHeight * 0.45;
  waiting.hidden = !(past && !state.approved);
}

let ticking = false;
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
  statusText.textContent = v ? 'Approved by you. Sent.' : 'Waiting for you. Nothing has been sent.';
  hudName.textContent = v && state.step === LAST ? 'Sent' : NAMES[state.step];
  if (scene) v ? scene.approve() : scene.reset();
  waiting.hidden = true;
}
approveBtn.addEventListener('click', () => { setApproved(true); resetBtn.focus({ preventScroll: true }); });
resetBtn.addEventListener('click', () => { setApproved(false); approveBtn.focus({ preventScroll: true }); });

// close the small-screen menu after choosing a link
const menu = $('.menu');
menu?.addEventListener('click', (e) => { if (e.target.closest('a')) menu.open = false; });

// ── WebGL, loaded after first paint; the SVG still stays if anything fails ──
function hasWebGL() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); }
  catch { return false; }
}
async function boot() {
  try {
    const { createScene } = await import('./scene.js');
    scene = createScene({ canvas: $('#scene'), labels: $('#labels'), stage, phone: mqPhone.matches });
    scene.setProgress(state.p, true);
    if (state.approved) scene.approve(true);
    scene.onReady(() => stage.classList.add('is-live'));
  } catch (err) {
    scene = null; // keep the still
  }
}
if (!reduce && hasWebGL()) {
  const go = () => ('requestIdleCallback' in window ? requestIdleCallback(boot, { timeout: 1200 }) : setTimeout(boot, 200));
  if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true });
}
