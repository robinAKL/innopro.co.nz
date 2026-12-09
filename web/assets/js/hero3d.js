// INNOPRO homepage hero: the mark as gold glass (three.js).
// Progressive enhancement: the static SVG mark in .k-hero__stage stays visible
// when WebGL is unavailable, under reduced motion, or until the scene is ready.
// The scene renders only while the hero is on screen.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

const hero = document.querySelector('.k-hero');
const canvas = document.querySelector('.k-glass');
const stage = document.querySelector('.k-hero__stage');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

function webglOK() {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch (e) { return false; }
}

if (hero && canvas && stage && !reduced && webglOK()) init();

function init() {
  const BG = new THREE.Color('#0b0b0c');
  const narrow = () => innerWidth < 860;
  let quality = innerWidth < 768 ? 'low' : 'high';

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setClearColor(BG, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const maxPR = () => Math.min(devicePixelRatio || 1, quality === 'high' ? 1.5 : 1);
  renderer.setPixelRatio(maxPR());

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
  camera.position.set(0, 0, 6);

  // --- environment: soft warm studio light, baked once ---
  const env = new THREE.Scene();
  const panel = (color, intensity, w, h, pos, rot) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }));
    m.position.set(...pos); if (rot) m.rotation.set(...rot); env.add(m);
  };
  panel('#fff3d6', 6, 4, 4, [0, 6, -4], [Math.PI / 2.5, 0, 0]);
  panel('#e9d3a0', 4, 12, 1.2, [-6, 1, 0], [0, Math.PI / 2, 0]);
  panel('#d6b574', 4, 12, 1.2, [-6, -1.2, 0], [0, Math.PI / 2, 0]);
  panel('#ffffff', 3.5, 12, 2, [7, 0.5, 0], [0, -Math.PI / 2, 0]);
  panel('#a7813d', 2, 6, 6, [0, -6, 2], [-Math.PI / 2, 0, 0]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(env, 0.04).texture;
  pmrem.dispose();

  // --- the mark: five parallelograms from innopro-mark.svg ---
  const POLYS = [
    [8, -265, 226, -140, 226, -10, 8, -135],
    [-228, -125, -112, -192, -112, 48, -228, -19],
    [-92, -115.6, 92, -9.4, 92, 115.6, -92, 9.4],
    [228, 125, 112, 192, 112, -48, 228, 19],
    [-8, 265, -226, 140, -226, 10, -8, 135],
  ];
  const k = 1 / 265;
  const shapes = POLYS.map((p) => {
    const s = new THREE.Shape();
    s.moveTo(p[0] * k, -p[1] * k);
    for (let i = 2; i < p.length; i += 2) s.lineTo(p[i] * k, -p[i + 1] * k);
    s.closePath();
    return s;
  });
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: 0.38, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.03, bevelSegments: 3, curveSegments: 1 });
  geo.center();
  geo.computeVertexNormals();
  const glass = new THREE.MeshPhysicalMaterial({
    transmission: 1, roughness: 0.06, thickness: 1.1, ior: 1.5,
    dispersion: quality === 'high' ? 4 : 0,
    color: '#fffaf0', attenuationColor: '#f0d9a6', attenuationDistance: 2.2,
    clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.6,
  });
  const mark = new THREE.Mesh(geo, glass);
  scene.add(mark);

  // --- warm light behind the glass, so the refraction has something to bend ---
  const glowMat = new THREE.ShaderMaterial({
    toneMapped: false, // must match the un-tonemapped clear colour at its edges
    uniforms: { uTime: { value: 0 }, uBg: { value: BG.clone() } /* already linear: THREE.Color converts hex to the working space */ },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      varying vec2 vUv; uniform float uTime; uniform vec3 uBg;
      void main(){
        vec2 p = vUv - 0.5;
        float d = length(p);
        float a = atan(p.y, p.x);
        float rays = 0.7 + 0.3 * sin(a * 6.0 + uTime * 0.35) * sin(a * 3.0 - uTime * 0.2);
        float core = smoothstep(0.5, 0.0, d);
        vec3 gold = mix(vec3(0.55, 0.40, 0.17), vec3(1.0, 0.88, 0.66), core * core);
        float alpha = pow(core, 2.6) * rays * 0.75;
        gl_FragColor = vec4(mix(uBg, gold * (0.35 + core * 0.7), alpha), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glowMat);
  scene.add(glow);

  // --- diagonal gold line work (business card) ---
  const lines = new THREE.Group();
  lines.rotation.z = -Math.PI / 6;
  const bars = [];
  for (let i = 0; i < 12; i++) {
    const thick = i % 4 === 0;
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(thick ? 0.03 : 0.012, 3 + ((i * 13) % 5), thick ? 0.03 : 0.012),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#d6b574').multiplyScalar(thick ? 0.5 : 0.2), toneMapped: false })
    );
    m.position.set(-1.5 + i * 0.75 + (i % 3) * 0.2, ((i * 37) % 7) / 7 - 0.5, -2.2 - (i % 4) * 0.8);
    bars.push({ m, y: m.position.y, speed: 0.12 + ((i * 7) % 5) * 0.04 });
    lines.add(m);
  }
  scene.add(lines);

  // --- gold dust ---
  const N = quality === 'high' ? 70 : 35;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { pos[i * 3] = (Math.random() - 0.5) * 12; pos[i * 3 + 1] = (Math.random() - 0.5) * 7; pos[i * 3 + 2] = -Math.random() * 3; }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: '#e9d3a0', size: 0.025, transparent: true, opacity: 0.6, depthWrite: false }));
  scene.add(dust);

  // --- layout: the mark fills the .k-hero__stage box, wherever CSS puts it ---
  let W = 1, H = 1;
  const target = { x: 0, y: 0, s: 1 };
  function layout() {
    const r = hero.getBoundingClientRect();
    W = r.width; H = r.height;
    renderer.setPixelRatio(maxPR());
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    const sr = stage.getBoundingClientRect();
    const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
    const halfW = halfH * camera.aspect;
    const cx = sr.left - r.left + sr.width / 2, cy = sr.top - r.top + sr.height / 2;
    target.x = (cx / W * 2 - 1) * halfW;
    target.y = -(cy / H * 2 - 1) * halfH;
    const worldBox = Math.min(sr.width / W * halfW * 2, sr.height / H * halfH * 2);
    target.s = worldBox / 2.5; // the mark is about 2.1 units tall
  }
  new ResizeObserver(layout).observe(hero);
  layout();

  // --- input ---
  const pointer = { x: 0, y: 0 };
  hero.addEventListener('pointermove', (e) => { pointer.x = e.clientX / innerWidth * 2 - 1; pointer.y = -(e.clientY / innerHeight * 2 - 1); });
  hero.addEventListener('pointerleave', () => { pointer.x = pointer.y = 0; });

  // --- loop: only while the hero is visible ---
  const damp = THREE.MathUtils.damp;
  const cur = { x: target.x, y: target.y, s: 0.0001, rx: 0, ry: 0, intro: 0 };
  const clock = new THREE.Clock();
  let running = false, raf = 0, frames = 0, slow = 0, shown = false;

  function frame() {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    const p = Math.min(1, Math.max(0, -hero.getBoundingClientRect().top / H)); // 0 at top, 1 when scrolled past

    cur.intro = damp(cur.intro, 1, 1.8, dt);
    cur.x = damp(cur.x, target.x, 4, dt);
    cur.y = damp(cur.y, target.y + p * 0.6, 4, dt);
    cur.s = damp(cur.s, target.s * cur.intro, 3, dt);
    cur.ry = damp(cur.ry, pointer.x * 0.45 + p * Math.PI * 0.9, 2.5, dt);
    cur.rx = damp(cur.rx, -pointer.y * 0.3 + p * 0.5, 2.5, dt);

    mark.position.set(cur.x, cur.y + Math.sin(t * 0.8) * 0.05, 0);
    mark.rotation.set(cur.rx + Math.sin(t * 0.4) * 0.08, cur.ry + t * 0.2 + (1 - cur.intro) * 2.4, Math.sin(t * 0.3) * 0.04);
    mark.scale.setScalar(Math.max(cur.s, 0.0001));

    glow.position.set(cur.x * 1.6, cur.y * 1.6, -5);
    glow.scale.setScalar(Math.max(cur.s * 6.2, 0.0001));
    glowMat.uniforms.uTime.value = t;

    bars.forEach((b, i) => { b.m.position.y = b.y + Math.sin(t * b.speed + i) * 0.6; });
    lines.position.x = cur.x * 0.6;
    dust.rotation.y = t * 0.015;
    camera.position.x = damp(camera.position.x, pointer.x * 0.2, 2, dt);
    camera.position.y = damp(camera.position.y, pointer.y * 0.12, 2, dt);
    camera.lookAt(0, 0, 0);

    renderer.render(scene, camera);
    if (!shown) { shown = true; hero.classList.add('has-3d'); }

    // adaptive quality: if frames are consistently slow, drop dispersion and pixel ratio once
    if (quality === 'high' && frames < 240) {
      frames++;
      if (dt > 0.028) slow++;
      if (frames === 120 && slow > 60) {
        quality = 'low';
        glass.dispersion = 0;
        glass.needsUpdate = true;
        renderer.setPixelRatio(maxPR());
        renderer.setSize(W, H, false);
      }
    }
  }
  function setRunning(on) {
    on = on && !document.hidden;
    if (on === running) return;
    running = on;
    if (on) { clock.getDelta(); raf = requestAnimationFrame(frame); } else cancelAnimationFrame(raf);
  }
  let inView = true;
  new IntersectionObserver((en) => { inView = en[0].isIntersecting; setRunning(inView); }).observe(hero);
  document.addEventListener('visibilitychange', () => setRunning(inView));
  setRunning(true);
}
