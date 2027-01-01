/* Shopfront concept. Enhances a page that already reads without JS:
   1. scroll position picks the active room (data-step on .tour)
   2. pieces of work travel between rooms and stop at the approval desk
   3. the process line draws when it enters view */
(function () {
  'use strict';
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var tour = document.querySelector('.tour');
  var model = document.querySelector('.model');
  var stage = document.querySelector('.stage');
  var chapters = [].slice.call(document.querySelectorAll('.chapter[data-step]'));
  var rail = [].slice.call(document.querySelectorAll('.rail a'));
  var y = document.getElementById('year'); if (y) y.textContent = new Date().getFullYear();

  /* ---- 1. active room ---- */
  var step = 0, ticking = false;
  function setStep(n) {
    if (n === step) return;
    step = n; tour.setAttribute('data-step', String(n));
    rail.forEach(function (a) { a.classList.toggle('is-on', +a.getAttribute('data-go') === n); });
  }
  function measure() {
    ticking = false;
    var vh = innerHeight, probe;
    if (matchMedia('(max-width: 900px)').matches) {
      var b = stage.getBoundingClientRect().bottom;
      probe = b + (vh - b) * 0.5;
    } else probe = vh * 0.6;
    var n = 0;
    for (var i = 0; i < chapters.length; i++) {
      if (chapters[i].getBoundingClientRect().top < probe) n = +chapters[i].getAttribute('data-step');
    }
    setStep(n);
  }
  function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(measure); } }
  if (tour && stage) {
    rail[0] && rail[0].classList.add('is-on');
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll);
    measure();
  }

  /* ---- 3. process line ---- */
  var route = document.querySelector('.route');
  if (route) {
    if ('IntersectionObserver' in window && !reduce) {
      new IntersectionObserver(function (es, io) {
        es.forEach(function (e) { if (e.isIntersecting) { route.classList.add('is-in'); io.disconnect(); } });
      }, { rootMargin: '0px 0px -25% 0px' }).observe(route.querySelector('.route__steps'));
    } else route.classList.add('is-in');
  }

  /* ---- 2. travelling work ---- */
  if (reduce || !model) return;
  var S = 38, C = 0.866, OX = 480, OY = 155, HOV = 1.5, SPEED = 2.3;
  var IN = [8.6, 13.1], COUNTER = [8.6, 9.0], DESK = [10.5, 10.4], OUT = [13.1, 10.8];
  var defs = {
    mail: { delay: 0, pts: [IN, { p: COUNTER, wait: 1300 }, { p: DESK, stamp: true }, OUT] },
    invoice: { delay: 2600, pts: [IN, { p: COUNTER, wait: 500 }, [5.0, 9.0], [5.0, 4.8], { p: [3.5, 4.75], wait: 1600 }, [5.0, 4.8], [5.0, 9.0], [9.0, 9.0], { p: DESK, stamp: true }, OUT] },
    parcel: { delay: 5400, pts: [IN, { p: COUNTER, wait: 500 }, [9.0, 9.0], { p: [9.0, 5.1], wait: 1500 }, [9.0, 9.0], { p: DESK, stamp: true }, OUT] }
  };
  var tokens = [];
  Object.keys(defs).forEach(function (k) {
    var el = model.querySelector('.token--' + k); if (!el) return;
    var pts = defs[k].pts.map(function (q) { return Array.isArray(q) ? { p: q } : q; });
    tokens.push({ el: el, pts: pts, i: 0, t: 0, hold: 0, start: defs[k].delay, stamped: false });
    el.classList.remove('is-ok'); el.style.opacity = 0;
  });
  if (!tokens.length) return;
  model.classList.add('is-live');

  var lifts = { front: 0, back: 0, right: 0, left: 0 };
  var stepRoom = { 1: 'front', 2: 'back', 3: 'right', 4: 'left' };
  function roomAt(x, yy) { return x >= 6 ? (yy >= 6 ? 'front' : 'right') : (yy >= 6 ? 'left' : 'back'); }
  var stampTimer = 0, visible = true, last = 0, clock = 0;
  if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }).observe(model);

  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(now - (last || now), 60); last = now;
    if (!visible || document.hidden) return;
    clock += dt;
    var liftRoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lift-room')) || 18;
    for (var r in lifts) { var target = stepRoom[step] === r ? liftRoom : 0; lifts[r] += (target - lifts[r]) * Math.min(1, dt / 160); }
    tokens.forEach(function (tk) {
      if (clock < tk.start) return;
      var a = tk.pts[tk.i], b = tk.pts[tk.i + 1], x, yy, op = 1;
      if (tk.hold > 0) { tk.hold -= dt; x = a.p[0]; yy = a.p[1]; }
      else if (!b) { // finished: rest, then start again
        tk.i = 0; tk.t = 0; tk.start = clock + 1800; tk.stamped = false; tk.el.classList.remove('is-ok'); tk.el.style.opacity = 0; return;
      } else {
        var dx = b.p[0] - a.p[0], dy = b.p[1] - a.p[1], len = Math.sqrt(dx * dx + dy * dy);
        tk.t += dt / 1000 * SPEED / len;
        if (tk.t >= 1) {
          tk.i++; tk.t = 0; x = b.p[0]; yy = b.p[1];
          if (b.wait) tk.hold = b.wait;
          if (b.stamp) {
            tk.hold = 1700; tk.stamped = true;
            setTimeout(function () { tk.el.classList.add('is-ok'); model.classList.add('is-stamping'); }, 450);
            clearTimeout(stampTimer); stampTimer = setTimeout(function () { model.classList.remove('is-stamping'); }, 2300);
          }
        } else { x = a.p[0] + dx * tk.t; yy = a.p[1] + dy * tk.t; }
        if (tk.i === 0) op = Math.min(1, tk.t * 3);
        if (tk.i === tk.pts.length - 2) op = Math.min(1, (1 - tk.t) * 3);
      }
      var inside = x >= 0 && x <= 12 && yy >= 0 && yy <= 12;
      var sx = OX + (x - yy) * C * S, sy = OY + (x + yy) * 0.5 * S - HOV * S - (inside ? lifts[roomAt(x, yy)] : 0);
      tk.el.setAttribute('transform', 'translate(' + sx.toFixed(1) + ' ' + sy.toFixed(1) + ')');
      tk.el.style.opacity = op;
    });
  }
  requestAnimationFrame(frame);
})();
