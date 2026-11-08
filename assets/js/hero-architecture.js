/* Anchor diagram connections to rendered borders, including after responsive reflow. */
(function () {
  const board = document.querySelector('.agent-board');
  if (!board) return;
  const svg = board.querySelector('.architecture-wires');
  const ns = 'http://www.w3.org/2000/svg';
  const find = selector => board.querySelector(selector);
  const nodes = {
    people: find('.architecture-people'), knowledge: find('.architecture-knowledge'),
    review: find('.architecture-review'), orb: find('.architecture-orb'),
    local: find('.architecture-local'), tools: find('.architecture-tools'),
    gateway: find('.architecture-gateway'), map: find('.architecture-map-port')
  };
  const agents = [...board.querySelectorAll('.architecture-agents .architecture-node')];
  const make = (tag, attrs) => {
    const el = document.createElementNS(ns, tag);
    Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, value));
    return el;
  };
  // Round orthogonal corners without changing either connection's endpoint.
  function path(points) {
    const p = points.filter((v, i) => !i || v[0] !== points[i - 1][0] || v[1] !== points[i - 1][1]);
    let d = `M${p[0].join(' ')}`;
    for (let i = 1; i < p.length - 1; i++) {
      const [prev, here, next] = [p[i - 1], p[i], p[i + 1]];
      const a = Math.hypot(here[0] - prev[0], here[1] - prev[1]);
      const b = Math.hypot(next[0] - here[0], next[1] - here[1]);
      const r = Math.min(8, a / 2, b / 2);
      const entry = here.map((v, j) => v + (prev[j] - v) * r / a);
      const exit = here.map((v, j) => v + (next[j] - v) * r / b);
      d += `L${entry.join(' ')}Q${here.join(' ')} ${exit.join(' ')}`;
    }
    return d + `L${p[p.length - 1].join(' ')}`;
  }
  function draw() {
    const bounds = board.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    svg.setAttribute('viewBox', `0 0 ${bounds.width} ${bounds.height}`);
    const rect = el => {
      const r = el.getBoundingClientRect();
      return {left: r.left - bounds.left, right: r.right - bounds.left,
        top: r.top - bounds.top, bottom: r.bottom - bounds.top,
        x: (r.left + r.right) / 2 - bounds.left, y: (r.top + r.bottom) / 2 - bounds.top};
    };
    const port = (el, side) => {
      const r = rect(el);
      return side === 'top' || side === 'bottom' ? [r.x, r[side]] : [r[side], r.y];
    };
    const content = document.createDocumentFragment();
    const ports = new Map();
    function connect(name, points, arrow = false) {
      const d = path(points);
      content.appendChild(make('path', {d, class: 'wire-halo'}));
      const attrs = {d, class: 'wire', 'data-connection': name,
        'data-start': points[0].join(','), 'data-end': points[points.length - 1].join(',')};
      if (arrow) attrs['marker-end'] = 'url(#architecture-arrow)';
      content.appendChild(make('path', attrs));
      if (/^(people-|knowledge-core|review-core|core-agent-bus|tools-gateway|gateway-world)/.test(name)) {
        content.appendChild(make('path', {d, class: 'wire-flow', style: `animation-delay: -${ports.size % 7}s`}));
      }
      [points[0], points[points.length - 1]].forEach(p => ports.set(p.join(','), p));
    }
    const mobile = window.matchMedia('(max-width: 680px)').matches;
    const p = rect(nodes.people), k = rect(nodes.knowledge), r = rect(nodes.review);
    const orb = rect(nodes.orb), local = rect(nodes.local), tools = rect(nodes.tools);
    // People manage the two control inputs; external access belongs below the tool network.
    ['knowledge', 'review'].forEach((name, i) => {
      const target = port(nodes[name], 'top');
      const start = port(nodes.people, mobile ? 'bottom' : i ? 'right' : 'left');
      const bends = mobile ? [[start[0], (p.bottom + k.top) / 2], [target[0], (p.bottom + k.top) / 2]] : [[target[0], start[1]]];
      connect(`people-${name}`, [start, ...bends, target], true);
      const from = port(nodes[name], mobile ? 'bottom' : i ? 'left' : 'right');
      const to = port(nodes.orb, i ? 'right' : 'left');
      const lane = mobile ? to[0] + (i ? 30 : -30) : (from[0] + to[0]) / 2;
      const route = mobile ? [[from[0], (Math.max(k.bottom, r.bottom) + orb.top) / 2], [lane, (Math.max(k.bottom, r.bottom) + orb.top) / 2], [lane, to[1]]] : [];
      connect(`${name}-core`, [from, ...route, to], true);
    });
    const rows = [];
    agents.forEach(el => {
      const a = rect(el);
      let row = rows.find(row => Math.abs(row.top - a.top) < 1);
      if (!row) { row = {top: a.top, bottom: a.bottom, members: []}; rows.push(row); }
      row.members.push(el);
    });
    rows.forEach((row, i) => {
      row.bus = ((i ? rows[i - 1].bottom : local.bottom) + row.top) / 2;
    });
    connect('core-agent-bus', [port(nodes.orb, 'bottom'), [orb.x, rows[rows.length - 1].bus]]);
    rows.forEach((row, i) => {
      const first = rect(row.members[0]), last = rect(row.members[row.members.length - 1]);
      connect(`agent-bus-${i}`, [[first.x, row.bus], [last.x, row.bus]]);
      row.members.forEach(el => {
        const a = rect(el), index = agents.indexOf(el);
        connect(`core-agent-${index}`, [[a.x, row.bus], port(el, 'top')], true);
        if (mobile) {
          const right = a.x > orb.x, from = port(el, right ? 'right' : 'left');
          const lane = right ? bounds.width - 3 : 3, tx = right ? tools.right - 18 : tools.left + 18;
          connect(`agent-tools-${index}`, [from, [lane, from[1]], [lane, tools.top - 8], [tx, tools.top - 8], [tx, tools.top]]);
        } else {
          connect(`agent-tools-${index}`, [port(el, 'bottom'), [a.x, tools.top]]);
        }
      });
    });
    connect('tools-gateway', [port(nodes.tools, 'bottom'), port(nodes.gateway, 'top')], true);
    // Use the map's actual SVG coordinate transform, including its letterboxing.
    const map = nodes.map.ownerSVGElement, point = map.createSVGPoint();
    point.x = nodes.map.cx.baseVal.value; point.y = nodes.map.cy.baseVal.value;
    const screen = point.matrixTransform(map.getScreenCTM());
    connect('gateway-world', [port(nodes.gateway, 'bottom'), [screen.x - bounds.left, screen.y - bounds.top]]);
    ports.forEach(([cx, cy]) => {
      content.appendChild(make('circle', {cx, cy, r: 3, class: 'port-halo'}));
      content.appendChild(make('circle', {cx, cy, r: 1.5, class: 'port'}));
    });
    svg.replaceChildren(content);
  }
  let pending;
  function schedule() { cancelAnimationFrame(pending); pending = requestAnimationFrame(draw); }
  const observer = new ResizeObserver(schedule);
  [board, ...Object.values(nodes), ...agents].forEach(el => observer.observe(el));
  window.addEventListener('resize', schedule, {passive: true});
  if (document.fonts) document.fonts.ready.then(schedule);
  schedule();
})();
