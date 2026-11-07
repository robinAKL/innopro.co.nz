// INNOPRO marketing site — progressive enhancement only; every page works without JS.
(function () {
  document.documentElement.classList.add('js');

  // Sticky header border on scroll
  var header = document.querySelector('.site-header');
  var onScroll = function () { if (header) header.classList.toggle('is-scrolled', window.scrollY > 8); };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Mobile navigation
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) {
    var setOpen = function (open) {
      nav.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      toggle.querySelector('use').setAttribute('href', 'assets/icons.svg#' + (open ? 'i-close' : 'i-menu'));
    };
    toggle.addEventListener('click', function () { setOpen(toggle.getAttribute('aria-expanded') !== 'true'); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && nav.classList.contains('is-open')) { setOpen(false); toggle.focus(); } });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) setOpen(false); });
  }

  // Scroll reveal (skipped under reduced motion via CSS)
  var items = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    items.forEach(function (el) { io.observe(el); });
  } else {
    items.forEach(function (el) { el.classList.add('is-in'); });
  }

  // Footer year
  var y = document.getElementById('year');
  if (y) y.textContent = new Date().getFullYear();

  // Contact form: inline validation. Submission target (/api/contact → /admin inbox)
  // is wired by the backend task; until then nothing leaves the browser.
  var form = document.getElementById('contact-form');
  if (form) {
    var rules = {
      name: function (v) { return v.trim().length >= 2 || 'Please enter your name.'; },
      email: function (v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) || 'Please enter a valid email address.'; },
      message: function (v) { return v.trim().length >= 10 || 'Tell us a little more (at least 10 characters).'; }
    };
    var check = function (input) {
      var rule = rules[input.name]; if (!rule) return true;
      var res = rule(input.value); var field = input.closest('.field');
      var err = field.querySelector('.error');
      if (res === true) { field.classList.remove('has-error'); input.removeAttribute('aria-invalid'); return true; }
      field.classList.add('has-error'); input.setAttribute('aria-invalid', 'true'); err.textContent = res; return false;
    };
    form.querySelectorAll('input, textarea').forEach(function (el) {
      el.addEventListener('blur', function () { if (el.value) check(el); });
      el.addEventListener('input', function () { if (el.closest('.field') && el.closest('.field').classList.contains('has-error')) check(el); });
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var firstBad = null;
      Object.keys(rules).forEach(function (n) { var el = form.elements[n]; if (!check(el) && !firstBad) firstBad = el; });
      if (firstBad) { firstBad.focus(); return; }
      var status = document.getElementById('form-status');
      status.textContent = 'Thanks — your enquiry is ready to send. (Preview build: the contact API is not connected yet, so nothing was transmitted.)';
      status.classList.add('is-visible', 'ok');
      status.focus();
      form.reset();
    });
  }
})();
