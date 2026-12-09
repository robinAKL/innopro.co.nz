// INNOPRO homepage: looping "how it works" demos inside the product cards.
// The markup is the finished state, so without JS or under reduced motion each
// demo shows its end result. Each loop plays only while its card is on screen.
// Figures in the TaxTidy demo are sample data and labelled as such.
(function () {
  if (!window.gsap || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var demos = document.querySelectorAll('.demo[data-demo]');
  if (!demos.length) return;

  var fmt = function (v, pre) { return pre + Math.round(v).toLocaleString('en-NZ'); };

  var builders = {
    // Super Agent: the core hands work to each agent, ending on your approval
    sa: function (el, q, tl) {
      var items = q('.d-feed li'), nodes = q('.d-node'), wires = q('.d-wires line');
      tl.set(items, { autoAlpha: 0, x: -10 })
        .set(nodes, { opacity: 0.35 })
        .set(wires, { strokeDashoffset: 200 })
        .fromTo(q('.d-core'), { scale: 0.7, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.6 });
      items.forEach(function (li, i) {
        if (wires[i]) tl.to(wires[i], { strokeDashoffset: 0, duration: 0.5, ease: 'power2.inOut' }, '+=0.25');
        if (nodes[i]) tl.to(nodes[i], { opacity: 1, duration: 0.3 }, '<0.3');
        tl.to(li, { autoAlpha: 1, x: 0, duration: 0.5 }, '<');
      });
      tl.fromTo(q('.d-feed .is-you'), { backgroundColor: 'rgba(214,181,116,0)' }, { backgroundColor: 'rgba(214,181,116,.14)', duration: 0.45, yoyo: true, repeat: 3 }, '+=0.2');
    },
    // Agent Room: agents and a person talk, then the task flips to verified
    ar: function (el, q, tl) {
      tl.set(q('.d-chat li'), { autoAlpha: 0, y: 12 })
        .set(q('.d-ok'), { autoAlpha: 0, yPercent: 100 })
        .set(q('.d-review'), { autoAlpha: 1, yPercent: 0 })
        .to(q('.d-chat li'), { autoAlpha: 1, y: 0, duration: 0.5, stagger: 0.9 })
        .to(q('.d-review'), { autoAlpha: 0, yPercent: -100, duration: 0.4 }, '-=0.2')
        .to(q('.d-ok'), { autoAlpha: 1, yPercent: 0, duration: 0.4 }, '<');
    },
    // Mail Copilot: email arrives, the draft types itself, you approve on WhatsApp
    mc: function (el, q, tl) {
      var p = q('.d-type')[0];
      var text = p.textContent;
      p.textContent = '';
      var chars = text.split('').map(function (c) { var s = document.createElement('span'); s.textContent = c; p.appendChild(s); return s; });
      tl.set(q('.d-from'), { autoAlpha: 0, y: 10 })
        .set(q('.d-draft'), { autoAlpha: 0 })
        .set(chars, { opacity: 0 })
        .set(q('.d-wa'), { autoAlpha: 0, y: 20 })
        .set(q('.d-sent'), { autoAlpha: 0 })
        .set(q('.d-btns'), { autoAlpha: 1 })
        .to(q('.d-from'), { autoAlpha: 1, y: 0, duration: 0.5 })
        .to(q('.d-draft'), { autoAlpha: 1, duration: 0.3 }, '+=0.4')
        .to(chars, { opacity: 1, duration: 0.01, stagger: 0.02, ease: 'none' })
        .to(q('.d-wa'), { autoAlpha: 1, y: 0, duration: 0.6 }, '+=0.3')
        .to(q('.d-btns .is-go'), { scale: 0.92, duration: 0.12, yoyo: true, repeat: 1 }, '+=0.7')
        .to(q('.d-btns'), { autoAlpha: 0, duration: 0.2 })
        .to(q('.d-sent'), { autoAlpha: 1, duration: 0.3 });
    },
    // TaxTidy: files are collected and matched, figures fill in, you sign off
    tt: function (el, q, tl) {
      var dds = q('.d-rows dd');
      tl.set(q('.d-files span'), { autoAlpha: 0, scale: 0.92 })
        .set(q('.d-files .d-ico'), { autoAlpha: 0 })
        .set(q('.d-stamp'), { autoAlpha: 0, scale: 1.4, rotate: -8 })
        .add(function () { dds.forEach(function (d) { d.textContent = fmt(0, d.dataset.pre); }); })
        .to(q('.d-files span'), { autoAlpha: 1, scale: 1, duration: 0.35, stagger: 0.15 })
        .to(q('.d-files .d-ico'), { autoAlpha: 1, duration: 0.2, stagger: 0.15 }, '-=0.3');
      dds.forEach(function (d, i) {
        var o = { v: 0 };
        tl.to(o, { v: +d.dataset.to, duration: 1.1, ease: 'power2.out', onUpdate: function () { d.textContent = fmt(o.v, d.dataset.pre); } }, i === 0 ? '+=0.1' : '<0.2');
      });
      tl.to(q('.d-stamp'), { autoAlpha: 1, scale: 1, rotate: -3, duration: 0.45, ease: 'back.out(2.5)' }, '+=0.3');
    }
  };

  var tls = new Map();
  demos.forEach(function (el) {
    var build = builders[el.dataset.demo];
    if (!build) return;
    var tl = gsap.timeline({ paused: true, repeat: -1, repeatDelay: 2.4, defaults: { ease: 'power3.out' } });
    build(el, gsap.utils.selector(el), tl);
    tl.progress(0).pause();
    tls.set(el, tl);
  });

  // Play only while visible; IntersectionObserver also sees the horizontally scrolled cards.
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var tl = tls.get(e.target);
      if (tl) e.isIntersecting && !document.hidden ? tl.play() : tl.pause();
    });
  }, { threshold: 0.4 });
  tls.forEach(function (tl, el) { io.observe(el); });
  document.addEventListener('visibilitychange', function () {
    tls.forEach(function (tl, el) { if (document.hidden) tl.pause(); else { io.unobserve(el); io.observe(el); } });
  });
})();
