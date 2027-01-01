// INNOPRO homepage v3. Progressive enhancement: the page is complete without this file.
// Picks the hero direction (?v=a|b|c), runs the isometric scene, and tilts cards.
(function () {
  var root = document.documentElement;
  var v = root.getAttribute('data-v') || 'a';
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine = matchMedia('(pointer: fine)').matches;

  document.querySelectorAll('[data-v-link]').forEach(function (a) {
    if (a.getAttribute('data-v-link') === v) a.setAttribute('aria-current', 'true');
  });

  function webglOK() {
    try { return !!document.createElement('canvas').getContext('webgl2'); } catch (e) { return false; }
  }

  // ---- B: WebGL stack, loaded only for this direction; the pipeline is its fallback ----
  if (v === 'b') {
    if (webglOK()) import('./stack3d.js?v=1.5.0-preview').catch(function () { root.classList.add('no-webgl'); initIso(); });
    else root.classList.add('no-webgl');
  }
  // ---- C: the existing gold glass mark ----
  if (v === 'c') import('./hero3d.js?v=1.4.0').catch(function () {});

  // ---- A: isometric pipeline (CSS 3D) ----
  var isoDone = false;
  function initIso() {
    var iso = document.querySelector('.n-iso');
    if (!iso || isoDone || !iso.offsetWidth) return;
    isoDone = true;
    var fit = function () { iso.style.setProperty('--s', (iso.clientWidth / 860).toFixed(4)); };
    fit();
    if ('ResizeObserver' in window) new ResizeObserver(fit).observe(iso);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (en) { iso.classList.toggle('is-live', en[0].isIntersecting); }).observe(iso);
    } else iso.classList.add('is-live');

    // The scene turns a little with the pointer, so the depth is real
    if (fine && !reduce) {
      var hero = document.querySelector('.n-hero');
      var tx = 0, ty = 0, cx = 0, cy = 0, raf = 0;
      var step = function () {
        cx += (tx - cx) * 0.08; cy += (ty - cy) * 0.08;
        iso.style.setProperty('--rz', (24 + cx * 9).toFixed(2) + 'deg');
        iso.style.setProperty('--rx', (56 - cy * 5).toFixed(2) + 'deg');
        raf = Math.abs(tx - cx) + Math.abs(ty - cy) > 0.002 ? requestAnimationFrame(step) : 0;
      };
      hero.addEventListener('pointermove', function (e) {
        tx = e.clientX / innerWidth - 0.5; ty = e.clientY / innerHeight - 0.5;
        if (!raf) raf = requestAnimationFrame(step);
      });
      hero.addEventListener('pointerleave', function () { tx = ty = 0; if (!raf) raf = requestAnimationFrame(step); });
    }
  }
  initIso();

  // ---- Cards and plates tilt toward the pointer ----
  if (fine && !reduce) {
    document.querySelectorAll('[data-tilt]').forEach(function (el) {
      el.addEventListener('pointermove', function (e) {
        var b = el.getBoundingClientRect();
        var x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
        el.style.setProperty('--tx', (x - 0.5).toFixed(3));
        el.style.setProperty('--ty', (y - 0.5).toFixed(3));
        el.style.setProperty('--gx', (x * 100).toFixed(1) + '%');
        el.style.setProperty('--gy', (y * 100).toFixed(1) + '%');
      });
      el.addEventListener('pointerleave', function () { el.style.setProperty('--tx', 0); el.style.setProperty('--ty', 0); });
    });
  }
})();
