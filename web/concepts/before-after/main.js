/* INNOPRO concept: before-after. No dependencies. */
(function () {
  'use strict';
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ---------- nav ---------- */
  var toggle = $('.hdr__toggle'), nav = $('#nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.addEventListener('click', function (e) {
      if (e.target.closest('a')) { nav.classList.remove('is-open'); toggle.setAttribute('aria-expanded', 'false'); }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('is-open')) { nav.classList.remove('is-open'); toggle.setAttribute('aria-expanded', 'false'); toggle.focus(); }
    });
  }
  var y = $('#year'); if (y) y.textContent = new Date().getFullYear();

  /* ---------- before / after desk ---------- */
  var stage = $('#stage'), after = $('#scene-after'), handle = $('#handle'), slider = $('#slider');
  if (stage && after && handle && slider) {
    var W = stage.clientWidth || 1, pos = 50, target = 50, raf = 0, dragging = false, grab = 0, touched = false, nudge = null;

    var paint = function () {
      var px = (pos / 100) * W;
      after.style.clipPath = 'inset(0 0 0 ' + pos.toFixed(3) + '%)';
      handle.style.transform = 'translate3d(' + px.toFixed(2) + 'px,0,0)';
      slider.style.transform = 'translate3d(' + px.toFixed(2) + 'px,0,0)';
    };
    var announce = function () {
      var v = Math.round(pos);
      slider.setAttribute('aria-valuenow', String(v));
      slider.setAttribute('aria-valuetext', v <= 3 ? 'All after: the organised desk' : v >= 97 ? 'All before: the messy desk' : v + '% before, ' + (100 - v) + '% after');
    };
    var tick = function () {
      raf = 0;
      var d = target - pos;
      if (Math.abs(d) < 0.04) { pos = target; paint(); announce(); return; }
      pos += d * (dragging ? 0.42 : 0.2);
      paint(); announce();
      raf = requestAnimationFrame(tick);
    };
    var go = function (v, instant) {
      target = Math.max(0, Math.min(100, v));
      if (instant || reduce) { pos = target; paint(); announce(); return; }
      if (!raf) raf = requestAnimationFrame(tick);
    };
    var touch = function () {
      if (nudge) { cancelAnimationFrame(nudge); nudge = null; }
      if (!touched) { touched = true; slider.classList.add('is-touched'); }
    };
    var pct = function (clientX) { var r = stage.getBoundingClientRect(); return ((clientX - r.left) / r.width) * 100; };

    // drag from the handle strip (mouse, pen, touch)
    slider.addEventListener('pointerdown', function (e) {
      if (e.button) return;
      touch(); dragging = true; grab = pct(e.clientX) - target;
      slider.classList.add('is-drag');
      try { slider.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault(); slider.focus({ preventScroll: true });
    });
    slider.addEventListener('pointermove', function (e) { if (dragging) go(pct(e.clientX) - grab); });
    var end = function () { dragging = false; slider.classList.remove('is-drag'); };
    slider.addEventListener('pointerup', end);
    slider.addEventListener('pointercancel', end);
    slider.addEventListener('lostpointercapture', end);

    // anywhere on the picture: mouse drags straight away, touch responds to a tap (so scrolling is never hijacked)
    var tap = null;
    stage.addEventListener('pointerdown', function (e) {
      if (e.button) return;
      if (e.pointerType === 'mouse') {
        touch(); dragging = true; grab = 0; slider.classList.add('is-drag');
        go(pct(e.clientX));
        try { slider.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
      } else { tap = { x: e.clientX, y: e.clientY, t: e.timeStamp }; }
    });
    stage.addEventListener('pointerup', function (e) {
      if (!tap) return;
      if (Math.abs(e.clientX - tap.x) < 12 && Math.abs(e.clientY - tap.y) < 12 && e.timeStamp - tap.t < 450) { touch(); go(pct(e.clientX)); }
      tap = null;
    });
    stage.addEventListener('pointercancel', function () { tap = null; });

    slider.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 10 : 4, v = null;
      switch (e.key) {
        case 'ArrowLeft': case 'ArrowDown': v = target - step; break;
        case 'ArrowRight': case 'ArrowUp': v = target + step; break;
        case 'PageDown': v = target - 20; break;
        case 'PageUp': v = target + 20; break;
        case 'Home': v = 0; break;
        case 'End': v = 100; break;
        default: return;
      }
      e.preventDefault(); touch(); go(v);
    });

    var measure = function () { W = stage.clientWidth || 1; paint(); };
    if ('ResizeObserver' in window) new ResizeObserver(measure).observe(stage); else window.addEventListener('resize', measure);
    measure(); announce();

    // one automatic nudge so people discover the handle
    var runNudge = function () {
      if (touched || reduce) return;
      var keys = [[0, 50], [0.32, 24], [0.72, 70], [1, 50]], t0 = 0, dur = 2400;
      var ease = function (t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; };
      var step = function (now) {
        if (touched) { nudge = null; return; }
        if (!t0) t0 = now;
        var t = Math.min(1, (now - t0) / dur), i = 1;
        while (i < keys.length - 1 && t > keys[i][0]) i++;
        var a = keys[i - 1], b = keys[i], k = ease((t - a[0]) / (b[0] - a[0]));
        pos = target = a[1] + (b[1] - a[1]) * k; paint();
        if (t < 1) nudge = requestAnimationFrame(step); else { nudge = null; announce(); }
      };
      nudge = requestAnimationFrame(step);
    };
    if ('IntersectionObserver' in window) {
      var seen = false;
      new IntersectionObserver(function (es) {
        es.forEach(function (en) {
          stage.classList.toggle('is-live', en.isIntersecting);
          if (en.isIntersecting && en.intersectionRatio > 0.5 && !seen) { seen = true; setTimeout(runNudge, 700); }
        });
      }, { threshold: [0, 0.55] }).observe(stage);
    } else { stage.classList.add('is-live'); }
  }

  /* ---------- product vignettes: clone single objects off the desk ---------- */
  $$('.mini[data-clone]').forEach(function (mini) {
    var src = $('.stage [data-obj="' + mini.dataset.clone + '"]');
    if (!src) return;
    var c = (mini.dataset.c || '0,0,0').split(',').map(Number);
    var world = document.createElement('div'); world.className = 'mini__world';
    var shift = document.createElement('div'); shift.className = 'mini__shift';
    shift.style.setProperty('--cx', c[0]); shift.style.setProperty('--cy', c[1]); shift.style.setProperty('--cz', c[2] || 0);
    if (mini.dataset.patch) {
      var p = mini.dataset.patch.split(',').map(Number), patch = document.createElement('i');
      patch.className = 'pp';
      patch.style.cssText = '--x:' + (c[0] - p[0] / 2) + ';--y:' + (c[1] - p[1] / 2) + ';--w:' + p[0] + ';--d:' + p[1] + ';--z:-.6;--c:#eddfc3';
      shift.appendChild(patch);
    }
    var clone = src.cloneNode(true);
    clone.removeAttribute('data-obj'); clone.classList.remove('teeter');
    shift.appendChild(clone); world.appendChild(shift); mini.appendChild(world);
    var base = parseFloat(mini.dataset.u || '1');
    var fit = function () { mini.style.setProperty('--u', (base * Math.min(1, mini.clientWidth / 290)).toFixed(3) + 'px'); };
    fit();
    if ('ResizeObserver' in window) new ResizeObserver(fit).observe(mini);
    mini.setAttribute('aria-hidden', 'true');
  });

  /* ---------- industries: tabs (a plain list of sections without JS) ---------- */
  var tabsEl = $('#ind-tabs');
  if (tabsEl) {
    var tabs = $$('.ind__tab', tabsEl);
    var panels = tabs.map(function (t) { return $(t.getAttribute('href')); });
    tabsEl.setAttribute('role', 'tablist');
    var pick = function (i, focus) {
      tabs.forEach(function (t, j) {
        var on = j === i;
        t.setAttribute('role', 'tab'); t.id = t.id || 'ind-tab-' + j;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.setAttribute('aria-controls', panels[j].id);
        t.tabIndex = on ? 0 : -1;
        panels[j].setAttribute('role', 'tabpanel'); panels[j].setAttribute('aria-labelledby', t.id);
        panels[j].hidden = !on;
      });
      if (focus) tabs[i].focus({ preventScroll: true });
      var t = tabs[i], l = t.offsetLeft - tabsEl.offsetLeft;
      if (tabsEl.scrollWidth > tabsEl.clientWidth) tabsEl.scrollTo({ left: l - (tabsEl.clientWidth - t.offsetWidth) / 2, behavior: reduce ? 'auto' : 'smooth' });
    };
    tabs.forEach(function (t, i) {
      t.addEventListener('click', function (e) { e.preventDefault(); pick(i, false); });
      t.addEventListener('keydown', function (e) {
        var n = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % tabs.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i + tabs.length - 1) % tabs.length;
        else if (e.key === 'Home') n = 0;
        else if (e.key === 'End') n = tabs.length - 1;
        else if (e.key === ' ') { e.preventDefault(); pick(i, false); return; }
        if (n === null) return;
        e.preventDefault(); pick(n, true);
      });
    });
    var start = 0;
    panels.forEach(function (p, i) { if (location.hash === '#' + p.id) start = i; });
    pick(start, false);
  }

  /* ---------- in-page links: a target inside a stacked sheet has to be found by where it
     would sit in normal flow, because a stuck sheet reports its stuck position ---------- */
  if (!reduce) {
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href^="#"]');
      if (!a || a.classList.contains('ind__tab')) return;
      var target = document.getElementById(a.getAttribute('href').slice(1));
      if (!target) return;
      var sheet = target.closest('.sheet');
      if (!sheet) return;
      var mark = sheet.previousElementSibling;
      if (!mark || !mark.classList.contains('anchor')) return;
      e.preventDefault();
      var hh = ($('.hdr') || {}).offsetHeight || 0;
      var y = mark.getBoundingClientRect().top + window.scrollY + (target.getBoundingClientRect().top - sheet.getBoundingClientRect().top) - hh - 10;
      window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
      if (target.querySelector('a')) setTimeout(function () { target.querySelector('a').focus({ preventScroll: true }); }, 500);
    });
  }

  /* ---------- sheets: each section slides up and files itself over the last ---------- */
  var sheets = $$('.sheet'), hdr = $('.hdr');
  if (sheets.length && !reduce) {
    var vh = 0, hh = 0, queued = false;
    var layout = function () {
      vh = window.innerHeight; hh = hdr ? hdr.offsetHeight : 0;
      sheets.forEach(function (s) {
        s._stick = Math.min(hh, vh - s.offsetHeight);
        s.style.setProperty('--stick', s._stick + 'px');
      });
      update();
    };
    var update = function () {
      queued = false;
      var tops = sheets.map(function (s) { return s.getBoundingClientRect().top; });
      sheets.forEach(function (s, i) {
        // tilt while travelling from the bottom of the window to its resting place
        if (i > 0) {
          var t = tops[i] >= vh ? 1 : tops[i] <= hh ? 0 : (tops[i] - hh) / (vh - hh);
          t = Math.round(t * 1000) / 1000;
          if (s._t !== t) { s._t = t; s.style.setProperty('--t', t); }
        }
        // a sheet fully covered by the next one does not need painting
        var buried = i < sheets.length - 1 && tops[i + 1] <= hh + 1;
        if (s._b !== buried) { s._b = buried; s.classList.toggle('is-buried', buried); }
      });
    };
    var onScroll = function () { if (!queued) { queued = true; requestAnimationFrame(update); } };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', layout);
    if ('ResizeObserver' in window) { var ro = new ResizeObserver(layout); sheets.forEach(function (s) { ro.observe(s); }); }
    window.addEventListener('load', layout);
    layout();
  }
})();
