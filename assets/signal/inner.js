// Services, About and Contact: header state, menu, the 3D mark on About, and the enquiry form.
const $ = (s, r = document) => r.querySelector(s);
const header = $('#site-header');
const stick = () => header.classList.toggle('is-stuck', scrollY > 24);
addEventListener('scroll', stick, { passive: true }); stick();
$('#year').textContent = new Date().getFullYear();
const menu = $('.menu');
menu?.addEventListener('click', (e) => { if (e.target.closest('a')) menu.open = false; });

// ── About: the gold mark in 3D, loaded after first paint; the SVG stays if anything fails ──
const hs = $('#hero-stage');
if (hs && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const boot = async () => {
    try {
      if (!document.createElement('canvas').getContext('webgl2')) return;
      const { createScene } = await import('./scene.js?v=2.0.0');
      const h = createScene({ canvas: $('#hero-scene'), labels: $('#hero-labels'), stage: hs, phone: matchMedia('(max-width: 860px)').matches, mode: 'hero' });
      h.onReady(() => hs.classList.add('is-live'));
    } catch { /* keep the still */ }
  };
  if (document.readyState === 'complete') boot(); else addEventListener('load', boot, { once: true });
}

// ── Contact: there is no enquiry API yet, so the form writes the email and the visitor sends it ──
const form = $('#contact-form');
if (form) {
  const rules = {
    name: (v) => v.trim().length >= 2 || 'Please enter your name.',
    email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) || 'Please enter a valid email address.',
    message: (v) => v.trim().length >= 10 || 'Tell us a little more (at least 10 characters).',
  };
  const check = (el) => {
    const rule = rules[el.name]; if (!rule) return true;
    const res = rule(el.value), field = el.closest('.field'), bad = res !== true;
    field.classList.toggle('has-error', bad);
    if (bad) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
    $('.error', field).textContent = bad ? res : '';
    return !bad;
  };
  form.querySelectorAll('input, textarea').forEach((el) => {
    el.addEventListener('blur', () => { if (el.value) check(el); });
    el.addEventListener('input', () => { if (el.closest('.field.has-error')) check(el); });
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const bad = Object.keys(rules).filter((n) => !check(form.elements[n]));
    if (bad.length) { form.elements[bad[0]].focus(); return; }
    const v = (n) => form.elements[n].value.trim();
    const interests = [...form.querySelectorAll('[name="interest"]:checked')].map((c) => c.nextElementSibling.textContent).join(', ');
    const extra = [['Name', v('name')], ['Email', v('email')], ['Company', v('company')], ['Team size', v('size')], ['Interested in', interests]].filter(([, x]) => x).map(([k, x]) => `${k}: ${x}`);
    const text = [v('message'), '', ...extra].join('\r\n');
    const status = $('#form-status');
    status.textContent = 'Your email app should now be open with the enquiry filled in. It is not sent until you press send there. If nothing opened, write to hello@innopro.co.nz.';
    status.classList.add('is-visible');
    location.href = `mailto:hello@innopro.co.nz?subject=${encodeURIComponent('Discovery call: ' + (v('company') || v('name')))}&body=${encodeURIComponent(text)}`;
  });
}
