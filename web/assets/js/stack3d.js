// INNOPRO homepage, direction B: the capability stack (three.js).
// Three layers that pull apart as you scroll: consulting and engineering at the
// base, the client's systems and data in the middle, the four products on top,
// and a gold ring above them all for the person who approves.
// Labels are HTML, projected from the scene, so the text stays sharp.
// Renders only while on screen; under reduced motion it draws one still frame.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

const wrap = document.querySelector('.n-stack');
const canvas = wrap.querySelector('canvas');
const labelBox = wrap.querySelector('.n-stack__labels');
const hero = document.querySelector('.n-hero');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const small = () => innerWidth < 861;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 80);

scene.add(new THREE.AmbientLight(0xfff1d8, 0.9));
const key = new THREE.DirectionalLight(0xffe2b0, 2.4); key.position.set(4, 8, 6); scene.add(key);
const rim = new THREE.PointLight(0xd6b574, 30, 20); rim.position.set(-4, 3, -3); scene.add(rim);

const GOLD = 0xd6b574;
const stack = new THREE.Group(); scene.add(stack);
const labels = [];

function box(w, h, d, color, edge, edgeOpacity) {
  const g = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, metalness: 0.55, roughness: 0.42 }));
  m.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: edge, transparent: true, opacity: edgeOpacity })));
  return m;
}
function label(html, parent, x, y, z, cls, side) {
  const a = new THREE.Object3D(); a.position.set(x, y, z); parent.add(a);
  const el = document.createElement('span'); el.innerHTML = html; if (cls) el.className = cls;
  labelBox.appendChild(el);
  labels.push({ a, el, side: side || 'c' });
  return el;
}

// Layer 0: consulting and engineering, with the four delivery stages on it
const L0 = new THREE.Group(); stack.add(L0);
L0.add(box(4.4, 0.3, 4.4, 0x17140f, GOLD, 0.75));
['Discover', 'Design', 'Build', 'Embed'].forEach((n, i) => {
  const pad = box(0.8, 0.1, 3.2, 0x2a2317, GOLD, 0.5); pad.position.set(-1.5 + i * 1.0, 0.2, 0); L0.add(pad);
});
label('<small>Base</small>Consulting &amp; engineering', L0, -2.2, 0, 2.2, '', 'l');

// Layer 1: the client's own systems and data
const L1 = new THREE.Group(); stack.add(L1);
L1.add(box(3.7, 0.22, 3.7, 0x141416, 0x8f8b84, 0.6));
for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
  const c = box(0.7, 0.18, 0.7, 0x222226, 0xb3afa6, 0.45); c.position.set(-1.1 + i * 1.1, 0.2, -1.1 + j * 1.1); L1.add(c);
}
label('<small>Your business</small>Inbox, orders, prices, records', L1, -1.85, 0, 1.85, '', 'l');

// Layer 2: the four products
const L2 = new THREE.Group(); stack.add(L2);
L2.add(box(3.0, 0.2, 3.0, 0x131214, GOLD, 0.6));
[['Super Agent', 38, -0.7, -0.7, 0.72], ['Agent Room', 168, 0.7, -0.7, 0.62], ['Mail Copilot', 210, -0.7, 0.7, 0.62], ['TaxTidy', 140, 0.7, 0.7, 0.36]].forEach(([name, hue, x, z, ly]) => {
  const col = new THREE.Color().setHSL(hue / 360, 0.5, 0.62);
  const b = box(1.05, 0.62, 1.05, new THREE.Color().setHSL(hue / 360, 0.3, 0.16), col, 0.95); b.position.set(x, 0.41, z); L2.add(b);
  const el = label(name, b, 0, ly, 0, 'is-prod'); el.style.setProperty('--hue', hue);
});

// The approval ring, and the piece of work that rises to it
const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.035, 12, 72), new THREE.MeshBasicMaterial({ color: 0xe9d3a0 }));
ring.rotation.x = Math.PI / 2; stack.add(ring);
label('<small>You decide</small>Nothing goes out without you', ring, 0, 0.3, 0, 'is-you');
const pulse = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshBasicMaterial({ color: 0xfff1d0, transparent: true }));
stack.add(pulse);
const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 6), new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.35 }));
stack.add(beam);

let W = 0, H = 0;
function resize() {
  W = wrap.clientWidth; H = wrap.clientHeight;
  if (!W || !H) return;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, small() ? 1.25 : 1.5));
  renderer.setSize(W, H, false);
  camera.aspect = W / H; camera.updateProjectionMatrix();
  draw(performance.now() / 1000, true);
}

const v3 = new THREE.Vector3();
const pointer = { x: 0, y: 0 };
const cur = { ry: -0.6, rx: 0, gap: 3.2, intro: 0 };
let last = 0;

function draw(t, still) {
  const dt = still ? 0 : Math.min(t - last, 0.05); last = t;
  const rect = hero.getBoundingClientRect();
  const p = Math.min(1, Math.max(0, -rect.top / Math.max(rect.height, 1)));
  const k = still ? 1 : 1 - Math.exp(-3 * dt);
  cur.intro += (1 - cur.intro) * (still ? 1 : 1 - Math.exp(-1.6 * dt));
  cur.gap += ((1.15 + p * 1.5) - cur.gap) * k;
  cur.ry += ((reduced ? -0.62 : -0.62 + Math.sin(t * 0.25) * 0.28 + pointer.x * 0.5 + p * 1.2) - cur.ry) * k;
  cur.rx += ((pointer.y * 0.12) - cur.rx) * k;

  const g = cur.gap;
  L0.position.y = 0; L1.position.y = g; L2.position.y = g * 2;
  const top = g * 2 + 0.75, ringY = top + 1.0 + g * 0.35;
  ring.position.y = ringY;
  stack.rotation.set(cur.rx, cur.ry, 0);
  stack.position.y = -(ringY) / 2 + 0.35;

  // A piece of work rises through the layers, waits under the ring, then passes once approved
  const c = reduced ? 0.7 : (t / 6) % 1;
  let y, ringScale = 1, op = 1;
  if (c < 0.55) y = 0.3 + (top + 0.25 - 0.3) * (c / 0.55);
  else if (c < 0.8) { y = top + 0.25; ringScale = 1 + Math.sin((c - 0.55) / 0.25 * Math.PI * 3) * 0.04; }
  else { const q = (c - 0.8) / 0.2; y = top + 0.25 + (ringY + 0.9 - top - 0.25) * q; op = 1 - q * q; ringScale = 1 + Math.sin(q * Math.PI) * 0.12; }
  pulse.position.set(0, y, 0); pulse.material.opacity = op;
  ring.scale.setScalar(ringScale);
  beam.scale.y = ringY; beam.position.y = ringY / 2;

  const dist = (small() ? 18 : 16) * Math.max(1, 0.95 / camera.aspect);
  camera.position.set(dist * 0.5, dist * 0.42, dist * 0.76);
  camera.lookAt(0, 0.1, 0);

  renderer.render(scene, camera);
  for (const l of labels) {
    l.a.getWorldPosition(v3).project(camera);
    const x = (v3.x * 0.5 + 0.5) * W, yy = (-v3.y * 0.5 + 0.5) * H;
    const sm = small();
    const shift = l.side === 'l' ? (sm ? 'translate(-18%, 60%)' : 'translate(-100%, 0)') : l.side === 'r' ? (sm ? 'translate(-62%, -310%)' : 'translate(10px, -50%)') : 'translate(-50%, -100%)';
    l.el.style.transform = 'translate(' + x.toFixed(1) + 'px,' + yy.toFixed(1) + 'px) ' + shift;
  }
}

let running = false, raf = 0, inView = true;
function frame(ms) { raf = requestAnimationFrame(frame); draw(ms / 1000, false); }
function setRunning(on) {
  on = on && !document.hidden && !reduced;
  if (on === running) return;
  running = on;
  if (on) { last = performance.now() / 1000; raf = requestAnimationFrame(frame); } else cancelAnimationFrame(raf);
}

new ResizeObserver(resize).observe(wrap);
resize();
wrap.classList.add('is-ready');
if (!reduced) {
  if (matchMedia('(pointer: fine)').matches) {
    hero.addEventListener('pointermove', (e) => { pointer.x = e.clientX / innerWidth - 0.5; pointer.y = e.clientY / innerHeight - 0.5; });
    hero.addEventListener('pointerleave', () => { pointer.x = pointer.y = 0; });
  }
  new IntersectionObserver((en) => { inView = en[0].isIntersecting; setRunning(inView); }).observe(wrap);
  document.addEventListener('visibilitychange', () => setRunning(inView));
  setRunning(true);
}
