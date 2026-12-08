// INNOPRO homepage motion. Progressive enhancement: without JS, without GSAP,
// or with prefers-reduced-motion, every section stays complete and readable.
(function () {
  var root = document.documentElement;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hasGsap = typeof window.gsap !== 'undefined' && typeof window.ScrollTrigger !== 'undefined';

  // ---- Product visuals that also need a final state without motion ----
  function finishVisuals(scope) {
    (scope || document).querySelectorAll('.v-type').forEach(function (el) { el.textContent = el.dataset.type; });
    (scope || document).querySelectorAll('[data-count]').forEach(function (el) { el.textContent = fmt(el, +el.dataset.count); });
  }
  function fmt(el, n) {
    var s = Math.round(n).toLocaleString('en-NZ');
    return el.hasAttribute('data-plain') ? s : '$' + s;
  }

  if (reduce || !hasGsap) {
    root.classList.remove('js-pre');
    root.classList.add('no-motion');
    finishVisuals();
    return;
  }

  var gsap = window.gsap, ST = window.ScrollTrigger;
  gsap.registerPlugin(ST);
  root.classList.add('js-motion');

  // ---- Smooth scroll (Lenis) synced with ScrollTrigger ----
  var lenis = null;
  if (typeof window.Lenis !== 'undefined') {
    lenis = new window.Lenis({ duration: 1.15, easing: function (t) { return Math.min(1, 1.001 - Math.pow(2, -10 * t)); } });
    lenis.on('scroll', ST.update);
    window.innoproLenis = lenis;
    gsap.ticker.add(function (time) { lenis.raf(time * 1000); });
    gsap.ticker.lagSmoothing(0);
    document.querySelectorAll('a[href^="#"]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        var id = a.getAttribute('href');
        if (id.length < 2) return;
        var target = document.querySelector(id);
        if (!target) return;
        e.preventDefault();
        lenis.scrollTo(target, { offset: id === '#products' ? 0 : -(document.querySelector('.k-subnav') ? 140 : 72) });
        if (history.replaceState) history.replaceState(null, '', id);
      });
    });
  }

  // ---- Header: hide on scroll down, show on scroll up ----
  var header = document.querySelector('.site-header');
  var lastY = 0;
  ST.create({
    start: 0, end: 'max',
    onUpdate: function (self) {
      var y = self.scroll();
      if (header) header.classList.toggle('is-hidden', y > 300 && y > lastY && !document.querySelector('.nav.is-open'));
      lastY = y;
    }
  });

  // ---- Word splitting helpers ----
  function splitWords(el, cls) {
    var out = [];
    (function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (child) {
        if (child.nodeType === 3) {
          var frag = document.createDocumentFragment();
          child.textContent.split(/(\s+)/).forEach(function (part) {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
            var w = document.createElement('span'); w.className = cls;
            if (cls === 'k-word') { var inner = document.createElement('span'); inner.textContent = part; w.appendChild(inner); out.push(inner); }
            else { w.textContent = part; out.push(w); }
            frag.appendChild(w);
          });
          child.parentNode.replaceChild(frag, child);
        } else if (child.nodeType === 1) { walk(child); }
      });
    })(el);
    return out;
  }

  // ---- Hero intro ----
  var $ = function (sel) { return document.querySelector(sel); };
  if ($('.k-hero')) {
    var intro = gsap.timeline({ defaults: { ease: 'expo.out' } });
    intro
      .from('.k-line > span', { yPercent: 115, rotate: 3, duration: 1.4, stagger: 0.12 })
      .from('.k-hero [data-anim="fade"]', { opacity: 0, y: 24, duration: 1.1, stagger: 0.1 }, '-=1.0')
      .from('.site-header', { opacity: 0, y: -20, duration: 1, clearProps: 'transform,translate,rotate,scale,opacity' }, '-=1.1');
    if ($('.k-scroll')) intro.from('.k-scroll', { opacity: 0, duration: 1 }, '-=0.6');
    // Hero exit: headline drifts and fades as you leave
    gsap.to('.k-hero__inner', { yPercent: -18, opacity: 0.15, ease: 'none', scrollTrigger: { trigger: '.k-hero', start: 'top top', end: 'bottom top', scrub: true } });
  }
  root.classList.remove('js-pre');

  // ---- Hero constellation canvas ----
  (function field() {
    var canvas = document.querySelector('.k-hero__field');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var W, H, pts = [], mouse = { x: -9999, y: -9999 }, visible = true, raf;
    function size() {
      W = canvas.clientWidth; H = canvas.clientHeight;
      canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var n = Math.round(Math.min(110, (W * H) / 14000));
      pts = [];
      for (var i = 0; i < n; i++) pts.push({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - 0.5) * 0.25, vy: (Math.random() - 0.5) * 0.25, r: Math.random() * 1.6 + 0.4 });
    }
    function tick() {
      ctx.clearRect(0, 0, W, H);
      var link = Math.min(150, W / 8);
      for (var i = 0; i < pts.length; i++) {
        var p = pts[i];
        var dx = p.x - mouse.x, dy = p.y - mouse.y, d = Math.sqrt(dx * dx + dy * dy);
        if (d < 160) { p.vx += dx / d * 0.04; p.vy += dy / d * 0.04; }
        p.vx *= 0.985; p.vy *= 0.985;
        p.vx += (Math.random() - 0.5) * 0.01; p.vy += (Math.random() - 0.5) * 0.01;
        p.x += p.vx; p.y += p.vy;
        if (p.x < 0 || p.x > W) p.vx *= -1;
        if (p.y < 0 || p.y > H) p.vy *= -1;
        for (var j = i + 1; j < pts.length; j++) {
          var q = pts[j], ex = p.x - q.x, ey = p.y - q.y, e = ex * ex + ey * ey;
          if (e < link * link) {
            ctx.strokeStyle = 'rgba(214,181,116,' + (0.22 * (1 - Math.sqrt(e) / link)).toFixed(3) + ')';
            ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
          }
        }
        ctx.fillStyle = d < 200 ? 'rgba(233,211,160,.95)' : 'rgba(214,181,116,.6)';
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      }
      if (visible && !document.hidden) raf = requestAnimationFrame(tick);
    }
    size();
    window.addEventListener('resize', function () { size(); });
    canvas.parentElement.addEventListener('pointermove', function (e) { var b = canvas.getBoundingClientRect(); mouse.x = e.clientX - b.left; mouse.y = e.clientY - b.top; });
    canvas.parentElement.addEventListener('pointerleave', function () { mouse.x = mouse.y = -9999; });
    function resume() { cancelAnimationFrame(raf); if (visible && !document.hidden) raf = requestAnimationFrame(tick); }
    new IntersectionObserver(function (en) { visible = en[0].isIntersecting; resume(); }).observe(canvas);
    document.addEventListener('visibilitychange', resume);
    resume();
  })();

  // ---- Hero: live activity feed ----
  (function feed() {
    var list = document.querySelector('.v-feed__list');
    if (!list) return;
    var pool = [
      ['#7fb0d9', 'M', 'Mail Copilot', 'Sorted 42 new emails and flagged 3 for you'],
      ['#d6b574', 'S', 'Super Agent', 'Found 6 leads that match your best customers'],
      ['#6fbf8e', 'T', 'TaxTidy', 'Checked GST on 58 purchases, 2 need a receipt'],
      ['#a99be0', 'A', 'Agent Room', 'Codex claimed the migration task with a plan'],
      ['#7fb0d9', 'M', 'Mail Copilot', 'Drafted a follow-up to an unanswered quote'],
      ['#d6b574', 'S', 'Super Agent', 'Courier delay spotted; customer update drafted'],
      ['#6fbf8e', 'T', 'TaxTidy', 'Pulled 12 invoices from Outlook into the ledger'],
      ['#a99be0', 'A', 'Agent Room', 'Decision recorded: ship after verification']
    ];
    var k = 0, visible = true;
    var approve = document.querySelector('.v-feed__approve');
    new IntersectionObserver(function (en) { visible = en[0].isIntersecting; }).observe(list);
    setInterval(function () {
      if (!visible || document.hidden) return;
      var d = pool[k++ % pool.length];
      var li = document.createElement('li');
      li.style.setProperty('--c', d[0]);
      li.innerHTML = '<i>' + d[1] + '</i><p><b>' + d[2] + '</b>' + d[3] + '</p><time>now</time>';
      list.querySelectorAll('time').forEach(function (t) {
        var v = t.textContent === 'now' ? 1 : parseInt(t.textContent, 10) + 2;
        t.textContent = v + 'm';
      });
      list.insertBefore(li, list.firstChild);
      gsap.from(li, { height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, duration: 0.7, ease: 'expo.out' });
      gsap.from(li.querySelector('i'), { scale: 0.4, duration: 0.8, ease: 'back.out(2.2)' });
      while (list.children.length > 6) list.removeChild(list.lastChild);
      if (approve && k % 3 === 0) {
        approve.classList.add('is-done');
        var b = approve.querySelector('.is-go'); var old = b.innerHTML;
        b.innerHTML = '<svg viewBox="0 0 16 16"><path d="M3 8.5 6.5 12 13 4.5"/></svg>Sent';
        gsap.fromTo(approve, { scale: 0.97 }, { scale: 1, duration: 0.6, ease: 'back.out(2)' });
        setTimeout(function () { approve.classList.remove('is-done'); b.innerHTML = old; }, 1800);
      }
    }, 2600);

    // 3D tilt following the pointer
    var card = document.querySelector('.v-feed');
    var hero = document.querySelector('.k-hero');
    if (card && hero && window.matchMedia('(pointer: fine)').matches) {
      var rx = gsap.quickTo(card, 'rotationX', { duration: 0.8, ease: 'power3.out' });
      var ry = gsap.quickTo(card, 'rotationY', { duration: 0.8, ease: 'power3.out' });
      gsap.set(card, { rotationY: -8, rotationX: 4 });
      hero.addEventListener('pointermove', function (e) {
        var x = e.clientX / window.innerWidth - 0.5, y = e.clientY / window.innerHeight - 0.5;
        ry(-8 + x * 14); rx(4 - y * 10);
      });
      hero.addEventListener('pointerleave', function () { ry(-8); rx(4); });
    }
    gsap.from('.v-chip', { opacity: 0, y: 20, duration: 1, ease: 'expo.out', stagger: 0.2, delay: 1.1 });
  })();

  // ---- Statement: words light up with scroll ----
  document.querySelectorAll('[data-words]').forEach(function (el) {
    var words = splitWords(el, 'w');
    gsap.to(words, { color: '#f2eee6', stagger: 0.1, ease: 'none', scrollTrigger: { trigger: el, start: 'top 80%', end: 'bottom 45%', scrub: 0.6 } });
    var loop = el.parentElement.querySelector('.k-loop');
    if (loop) {
      var steps = loop.querySelectorAll('li');
      ST.create({ trigger: el, start: 'top 80%', end: 'bottom 45%', scrub: true, onUpdate: function (self) {
        loop.style.setProperty('--p', self.progress.toFixed(3));
        steps.forEach(function (li, i) { li.classList.toggle('is-on', self.progress >= i / (steps.length - 0.4)); });
      } });
    }
    var gold = words.filter(function (w) { return /^(people|matters)/.test(w.textContent); });
    gsap.to(gold, { color: '#e6cd96', ease: 'none', scrollTrigger: { trigger: el, start: 'bottom 60%', end: 'bottom 45%', scrub: true } });
  });

  // ---- Headings: words rise from a mask ----
  document.querySelectorAll('[data-split]').forEach(function (el) {
    var words = splitWords(el, 'k-word');
    gsap.from(words, { yPercent: 110, duration: 1.1, ease: 'expo.out', stagger: 0.05, scrollTrigger: { trigger: el, start: 'top 85%' } });
  });

  // ---- Generic rise ----
  gsap.utils.toArray('[data-anim="rise"]').forEach(function (el, i) {
    gsap.from(el, { opacity: 0, y: 40, duration: 1, ease: 'expo.out', delay: (i % 4) * 0.08, scrollTrigger: { trigger: el, start: 'top 88%' } });
  });
  if ($('.k-index')) gsap.from('.k-index li', { opacity: 0, y: 30, duration: 0.9, ease: 'expo.out', stagger: 0.07, scrollTrigger: { trigger: '.k-index', start: 'top 82%' } });

  // ---- Process line draws with scroll ----
  var steps = document.querySelector('.k-steps');
  if (steps) {
    steps.classList.add('is-wired');
    gsap.fromTo(steps, { '--line': 0 }, { '--line': 1, ease: 'none', scrollTrigger: { trigger: steps, start: 'top 75%', end: 'bottom 55%', scrub: 0.6 } });
  }

  // ---- Product visuals (played once when each product is reached) ----
  function playVisual(product) {
    if (product.dataset.played) return;
    product.dataset.played = '1';
    var type = product.querySelector('.v-type');
    if (type) {
      var text = type.dataset.type, i = 0; type.textContent = '';
      var t = setInterval(function () { i += 2; type.textContent = text.slice(0, i); if (i >= text.length) clearInterval(t); }, 28);
      gsap.from(product.querySelector('.v-mail__approve'), { y: 40, opacity: 0, scale: 0.94, duration: 1, ease: 'expo.out', delay: 1.9 });
    }
    var counts = product.querySelectorAll('[data-count]');
    if (counts.length) {
      counts.forEach(function (el, k) {
        var o = { v: 0 };
        gsap.to(o, { v: +el.dataset.count, duration: 1.6, delay: k * 0.15, ease: 'power3.out', onUpdate: function () { el.textContent = fmt(el, o.v); } });
      });
      gsap.from(product.querySelector('.v-tax__bar span'), { scaleX: 0, duration: 1.8, ease: 'power3.inOut' });
      gsap.from(product.querySelector('.v-tax__ok'), { opacity: 0, y: 16, duration: 0.8, ease: 'expo.out', delay: 1.7 });
    }
    var msgs = product.querySelectorAll('.v-msg');
    if (msgs.length) {
      gsap.from(msgs, { opacity: 0, y: 18, duration: 0.7, ease: 'expo.out', stagger: 0.45 });
      gsap.from(product.querySelector('.v-room__task'), { opacity: 0, y: 12, duration: 0.7, ease: 'expo.out', delay: 1.9 });
    }
    var nodes = product.querySelectorAll('.v-node, .v-orbit__badge');
    if (nodes.length) {
      gsap.from(product.querySelector('.v-orbit__core'), { scale: 0.6, opacity: 0, duration: 1.2, ease: 'expo.out' });
      gsap.from(nodes, { opacity: 0, duration: 0.8, stagger: 0.12, delay: 0.3 });
    }
  }

  // Each product: spotlight follows the pointer
  document.querySelectorAll('.k-product, .k-panel').forEach(function (p) {
    p.addEventListener('pointermove', function (e) {
      var b = p.getBoundingClientRect();
      p.style.setProperty('--mx', ((e.clientX - b.left) / b.width * 100) + '%');
      p.style.setProperty('--my', ((e.clientY - b.top) / b.height * 100) + '%');
    });
  });

  // ---- Services sub-navigation: highlight the section in view ----
  var subLinks = document.querySelectorAll('.k-subnav a');
  subLinks.forEach(function (a) {
    var target = document.querySelector(a.getAttribute('href'));
    if (!target) return;
    ST.create({ trigger: target, start: 'top 45%', end: 'bottom 45%', onToggle: function (self) {
      if (!self.isActive) return;
      subLinks.forEach(function (l) { l.classList.toggle('is-active', l === a); l.removeAttribute('aria-current'); });
      a.setAttribute('aria-current', 'true');
      var ul = a.closest('ul'); if (ul) ul.scrollTo({ left: a.offsetLeft - ul.clientWidth / 2 + a.offsetWidth / 2, behavior: 'smooth' });
    } });
  });

  var section = document.querySelector('.k-products');
  var track = document.querySelector('.k-products__track');
  if (section && track) {
  var products = gsap.utils.toArray('.k-product');
  var bar = document.querySelector('.k-progress__bar');
  var count = document.querySelector('.k-progress__count b');

  ST.matchMedia({
    // Wide screens: pinned horizontal journey through the four products
    '(min-width: 1024px) and (min-height: 600px)': function () {
      root.classList.add('is-horizontal');
      var head = document.querySelector('.k-products__head');
      var fit = function () {
        root.style.setProperty('--pin-head', Math.ceil(head.getBoundingClientRect().height + (window.innerHeight * 0.06) + 30) + 'px');
        products.forEach(function (p) {
          var cs = getComputedStyle(p);
          var room = p.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
          [p.querySelector('.k-product__copy'), p.querySelector('.k-product__stage > *')].forEach(function (el) {
            if (!el) return;
            el.style.scale = '';
            var need = el.scrollHeight;
            if (need > room) el.style.scale = Math.max(0.6, room / need).toFixed(3);
          });
        });
      };
      fit();
      ST.addEventListener('refreshInit', fit);
      var dist = function () { return track.scrollWidth - window.innerWidth; };
      var tween = gsap.to(track, {
        x: function () { return -dist(); },
        ease: 'none',
        scrollTrigger: {
          trigger: section, pin: '.k-products__pin', start: 'top top',
          end: function () { return '+=' + dist(); },
          scrub: 1, invalidateOnRefresh: true, anticipatePin: 1,
          onToggle: function (self) { if (header) header.classList.toggle('is-tucked', self.isActive); },
          onUpdate: function (self) {
            var idx = Math.min(products.length - 1, Math.round(self.progress * (products.length - 1)));
            if (bar) bar.style.setProperty('--p', (0.25 + self.progress * 0.75).toFixed(3));
            if (count) count.textContent = '0' + (idx + 1);
          }
        }
      });
      products.forEach(function (p, i) {
        gsap.from(p.querySelectorAll('.k-product__copy > *'), {
          opacity: 0, x: 60, stagger: 0.06, ease: 'expo.out', duration: 1,
          scrollTrigger: { trigger: p, containerAnimation: tween, start: 'left 75%', toggleActions: 'play none none reverse' }
        });
        gsap.fromTo(p.querySelector('.k-product__stage'), { xPercent: 12 }, {
          xPercent: -6, ease: 'none',
          scrollTrigger: { trigger: p, containerAnimation: tween, start: 'left right', end: 'right left', scrub: true }
        });
        ST.create({ trigger: p, containerAnimation: tween, start: 'left 65%', onEnter: function () { playVisual(p); } });
        if (i === 0) ST.create({ trigger: section, start: 'top 60%', onEnter: function () { playVisual(p); } });
      });
      return function () {
        ST.removeEventListener('refreshInit', fit);
        root.classList.remove('is-horizontal');
        products.forEach(function (p) { p.querySelectorAll('.k-product__copy, .k-product__stage > *').forEach(function (el) { el.style.scale = ''; }); });
        gsap.set(track, { clearProps: 'transform' });
      };
    },
    // Small screens: stacked cards rise in
    '(max-width: 1023px), (max-height: 599px)': function () {
      products.forEach(function (p) {
        gsap.from(p, { opacity: 0, y: 60, duration: 1, ease: 'expo.out', scrollTrigger: { trigger: p, start: 'top 85%' } });
        ST.create({ trigger: p, start: 'top 65%', onEnter: function () { playVisual(p); } });
      });
    }
  });
  }

  // ---- Magnetic buttons (fine pointers only) ----
  if (window.matchMedia('(pointer: fine)').matches) {
    document.querySelectorAll('.magnetic').forEach(function (btn) {
      var xTo = gsap.quickTo(btn, 'x', { duration: 0.6, ease: 'elastic.out(1, 0.4)' });
      var yTo = gsap.quickTo(btn, 'y', { duration: 0.6, ease: 'elastic.out(1, 0.4)' });
      btn.addEventListener('pointermove', function (e) {
        var b = btn.getBoundingClientRect();
        xTo((e.clientX - b.left - b.width / 2) * 0.3);
        yTo((e.clientY - b.top - b.height / 2) * 0.4);
      });
      btn.addEventListener('pointerleave', function () { xTo(0); yTo(0); });
    });
  }

  // Recalculate pinned distances once fonts have loaded
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { ST.refresh(); });
  window.addEventListener('load', function () { ST.refresh(); });
})();
