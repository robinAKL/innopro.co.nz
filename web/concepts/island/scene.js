// WebGL island. Everything is built in code from layout.js primitives:
// flat-shaded, vertex-coloured, one static shadow map, cheap water.

export function createScene(THREE, L, { canvas, mobile, onFrame }) {
  const { C, SEA_Y, BOARD_R, EL } = L;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.25 : 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = mobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 200);
  scene.add(new THREE.HemisphereLight(0xe2f1f6, 0xf6cfae, 2.05));
  const sun = new THREE.DirectionalLight(0xffe0b6, 2.35);
  sun.position.set(L.LIGHT[0] * 40, L.LIGHT[1] * 40, L.LIGHT[2] * 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  const sc = sun.shadow.camera; sc.left = -13; sc.right = 13; sc.top = 13; sc.bottom = -13; sc.near = 5; sc.far = 80;
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
  scene.add(sun);

  const mats = {};
  const mat = (tag, opts = {}) => mats[tag] || (mats[tag] = Object.assign(new THREE.MeshLambertMaterial({ vertexColors: true, ...opts }), { userData: { e: 0, d: 1 } }));
  const col = new THREE.Color();
  function geomFromFaces(faces) {
    const pos = [], cols = [];
    for (const f of faces) {
      col.set(f.c); const p = f.pts;
      for (let i = 1; i < p.length - 1; i++) for (const v of [p[0], p[i], p[i + 1]]) { pos.push(v[0], v[1], v[2]); cols.push(col.r, col.g, col.b); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    g.computeVertexNormals();
    return g;
  }
  const facesOf = prims => prims.flatMap(p => L.primFaces(p));
  function meshFrom(prims, tag, shadow = true) {
    const m = new THREE.Mesh(geomFromFaces(facesOf(prims)), mat(tag));
    m.castShadow = shadow; m.receiveShadow = true; return m;
  }

  // ---- static buildings, grouped by tag so a whole crew or district can be lit up
  const byTag = {};
  for (const p of L.PRIMS) { if (p.stat) continue; (byTag[p.tag] || (byTag[p.tag] = [])).push(p); }
  for (const tag in byTag) scene.add(meshFrom(byTag[tag], tag));

  // ---- terrain
  {
    let a = 977; const rnd = () => (a = (a * 16807) % 2147483647) / 2147483647;
    const rings = [0, 0.1, 0.22, 0.34, 0.46, 0.57, 0.67, 0.76, 0.84, 0.93, 1.0, 1.07];
    const ys = [0, 0, 0, 0, 0, 0, 0, 0, 0, -0.2, SEA_Y + 0.02, -0.85];
    const N = 64, V = [];
    for (let i = 0; i < rings.length; i++) {
      V.push([]);
      for (let j = 0; j < N; j++) {
        const inner = i > 0 && i < 8;
        const t = (j + (inner ? (rnd() - 0.5) * 0.55 : 0)) / N * Math.PI * 2;
        const k = rings[i] * (inner ? 1 + (rnd() - 0.5) * 0.07 : 1), R = L.coastR(t) * k;
        V[i].push([R * Math.cos(t), ys[i], R * Math.sin(t)]);
      }
    }
    const faces = []; const grass = [C.grassA, C.grassA, C.grassB, C.grassC];
    const tri = (p, q, r, c) => { const n = L.faceNormal([p, q, r]); faces.push({ pts: n[1] < 0 ? [p, r, q] : [p, q, r], c }); };
    for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < N; j++) {
      const j2 = (j + 1) % N, p = V[i][j], q = V[i][j2], r = V[i + 1][j2], s = V[i + 1][j];
      const pick = () => i < 7 ? grass[Math.floor(rnd() * 4)] : i === 7 ? (rnd() < 0.5 ? C.grassA : C.sand) : i === 8 ? C.sand : i === 9 ? C.sandL : '#e2cea6';
      if (i > 0) tri(p, q, r, pick());
      tri(p, r, s, pick());
    }
    const m = new THREE.Mesh(geomFromFaces(faces), mat('terrain')); m.receiveShadow = true; scene.add(m);
  }

  // ---- roads
  {
    const faces = [];
    for (const r of L.ROADS) for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, nx = -dz / l * r.w / 2, nz = dx / l * r.w / 2, e = 0.03;
      const ex = dx / l * e, ez = dz / l * e, y = r.w < 0.4 ? 0.016 : 0.02;
      faces.push({ pts: [[a[0] - ex + nx, y, a[1] - ez + nz], [b[0] + ex + nx, y, b[1] + ez + nz], [b[0] + ex - nx, y, b[1] + ez - nz], [a[0] - ex - nx, y, a[1] - ez - nz]], c: C.road });
    }
    const m = new THREE.Mesh(geomFromFaces(faces), mat('roadsurf')); m.receiveShadow = true; scene.add(m);
  }

  // ---- sea, shallows, board
  const seaU = { value: 0 };
  {
    const g = new THREE.RingGeometry(0.01, BOARD_R, 72, 11); g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshLambertMaterial({ color: C.sea, flatShading: true });
    m.userData = { e: 0, d: 1 }; mats.sea = m;
    m.onBeforeCompile = sh => {
      sh.uniforms.uT = seaU;
      sh.vertexShader = 'uniform float uT;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.y += (sin(position.x*0.9+uT*1.1)+cos(position.z*1.15+uT*0.8)+sin((position.x+position.z)*0.55+uT*0.6))*0.034;');
    };
    const sea = new THREE.Mesh(g, m); sea.position.y = SEA_Y; sea.receiveShadow = true; scene.add(sea);
    const fan = (k, y, c, tag) => {
      const pts = []; for (let i = 0; i < 72; i++) { const t = i / 72 * Math.PI * 2, r = L.coastR(t) * k; pts.push([r * Math.cos(t), y, r * Math.sin(t)]); }
      const faces = pts.map((p, i) => ({ pts: [[0, y, 0], pts[(i + 1) % 72], p], c }));
      const mm = new THREE.Mesh(geomFromFaces(faces), mat(tag)); mm.receiveShadow = true; scene.add(mm);
    };
    fan(1.2, SEA_Y + 0.11, C.shal, 'shal'); fan(1.09, SEA_Y + 0.125, C.shalL, 'shal');
    const rimG = new THREE.RingGeometry(BOARD_R - 0.02, BOARD_R + 0.36, 72); rimG.rotateX(-Math.PI / 2);
    const rimM = new THREE.MeshLambertMaterial({ color: C.rim }); rimM.userData = { e: 0, d: 1 }; mats.rim = rimM;
    const rim = new THREE.Mesh(rimG, rimM); rim.position.y = SEA_Y + 0.13; scene.add(rim);
    const wallM = new THREE.MeshLambertMaterial({ color: C.rimD }); wallM.userData = { e: 0, d: 1 }; mats.wall = wallM;
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(BOARD_R + 0.36, BOARD_R + 0.36, 1.1, 72, 1, true), wallM); wall.position.y = SEA_Y + 0.13 - 0.55; scene.add(wall);
    const shG = new THREE.CircleGeometry(BOARD_R + 0.9, 48); shG.rotateX(-Math.PI / 2);
    const sh = new THREE.Mesh(shG, new THREE.MeshBasicMaterial({ color: 0x0d3b41, transparent: true, opacity: 0.1, depthWrite: false })); sh.position.set(-0.5, SEA_Y - 1.0, 0.5); scene.add(sh);
  }

  // ---- checkpoint: barrier arm and signal lamp
  const arm = meshFrom(L.armPrims(), 'arm', false); arm.position.set(...L.ARM_PIVOT); scene.add(arm);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffb020 });
  const lamp = new THREE.Mesh(new THREE.IcosahedronGeometry(0.075, 0), lampMat); lamp.position.set(...L.LAMP_POS); scene.add(lamp);
  const amber = new THREE.Color(0xffb020), green = new THREE.Color(0x35c486);
  let gateOpen = 0;

  // ---- vans
  const blobG = new THREE.CircleGeometry(0.3, 12); blobG.rotateX(-Math.PI / 2);
  const blobM = new THREE.MeshBasicMaterial({ color: 0x123f45, transparent: true, opacity: 0.2, depthWrite: false });
  const SPEED = 2.3;
  const vans = L.DISTRICTS.map((d, i) => {
    const g = new THREE.Group();
    const m = meshFrom(L.vanPrims(d.col), 'van', false); g.add(m);
    const b = new THREE.Mesh(blobG, blobM); b.position.y = 0.012; b.scale.set(0.75, 1, 1.05); g.add(b);
    scene.add(g);
    const v = { d, g, path: L.vanPath(d), state: 'parked', s: 0, timer: 1.2 + i * 2.4, wait: 0, k: 1, yaw: d.rot };
    g.position.set(d.door[0], 0.02, d.door[1]); g.rotation.y = d.rot;
    return v;
  });
  let vanMode = 'all';
  const cargo = { on: false, x: 0, y: 0.6, z: 0, text: '', ok: false };
  function setVan(v, path, s) {
    const p = L.posAt(path, s); v.g.position.set(p.x, 0.02, p.z);
    const yaw = Math.atan2(p.dx, p.dz); let dy = yaw - v.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); v.yaw += dy * 0.3; v.g.rotation.y = v.yaw;
  }
  function updateVans(dt) {
    const allowed = v => vanMode === 'all' || vanMode === v.d.id;
    for (const v of vans) if (v.state === 'parked') {
      v.k = Math.min(1, v.k + dt * 3); v.g.scale.setScalar(v.k);
      if (allowed(v)) { v.timer -= dt; if (v.timer <= 0) { v.state = 'in'; v.s = 0; } }
    }
    const inbound = vans.filter(v => v.state === 'in' || v.state === 'wait').sort((a, b) => (a.path.in.len - a.s) - (b.path.in.len - b.s));
    inbound.forEach((v, k) => {
      const limit = v.path.in.len - k * 0.72;
      if (v.state === 'in') { v.s = Math.min(v.s + SPEED * dt, limit); if (k === 0 && v.s >= v.path.in.len - 1e-3) { v.state = 'wait'; v.wait = 0; } }
      setVan(v, v.path.in, v.s);
    });
    let want = 0; cargo.on = false;
    const front = vans.find(v => v.state === 'wait');
    const near = inbound[0];
    if (near && near.path.in.len - near.s < 2.4) { cargo.on = true; cargo.x = near.g.position.x; cargo.z = near.g.position.z; cargo.text = near.d.cargo + ': waiting for approval'; cargo.ok = false; }
    if (front) { front.wait += dt; if (front.wait > 2.1) want = 1; if (front.wait > 2.1 && gateOpen > 0.92) { front.state = 'out'; front.s = 0; } }
    for (const v of vans) if (v.state === 'out') {
      v.s += SPEED * dt; setVan(v, v.path.out, v.s);
      if (v.s < 1.5) want = 1;
      if (v.s < 3.6) { cargo.on = true; cargo.x = v.g.position.x; cargo.z = v.g.position.z; cargo.text = v.d.cargo + ': approved by a person'; cargo.ok = true; }
      const left = v.path.out.len - v.s; v.g.scale.setScalar(Math.max(0.001, Math.min(1, left / 0.8)));
      if (left <= 0) { v.state = 'parked'; v.s = 0; v.k = 0.001; v.timer = vanMode === 'all' ? 1.5 + Math.random() * 2.5 : 1.0; v.g.position.set(v.d.door[0], 0.02, v.d.door[1]); v.yaw = v.d.rot; v.g.rotation.y = v.yaw; }
    }
    gateOpen += (want - gateOpen) * Math.min(1, dt * 5.5);
    arm.rotation.z = -gateOpen * 1.32;
    lampMat.color.copy(amber).lerp(green, Math.min(1, gateOpen * 1.4));
  }

  // ---- highlight ring for the focused district or place
  const halo = new THREE.Group();
  {
    const r = new THREE.RingGeometry(0.93, 1, 64); r.rotateX(-Math.PI / 2);
    const d = new THREE.CircleGeometry(0.93, 48); d.rotateX(-Math.PI / 2);
    halo.add(new THREE.Mesh(r, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })));
    halo.add(new THREE.Mesh(d, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })));
    halo.position.y = 0.075; halo.renderOrder = 2; scene.add(halo);
  }
  let haloOn = 0, haloTarget = 0, haloR = 2;
  let focusTags = null;

  // ---- camera
  let W = 2, H = 2;
  const cur = { tx: 0.2, tz: 0.9, upp: 0.04, az: 0.5, cx: 0.5, cy: 0.5 };
  let tgt = null, snap = true, spin = 0, tMotion = 0;
  const fitUpp = v => Math.max(2 * v.r / (v.fw * W), (2 * v.r * Math.sin(EL) + 2.4) / (v.fh * H));
  function applyCam() {
    const ce = Math.cos(EL), se = Math.sin(EL);
    cam.position.set(cur.tx + Math.sin(cur.az) * ce * 60, se * 60, cur.tz + Math.cos(cur.az) * ce * 60);
    cam.lookAt(cur.tx, 0, cur.tz);
    const vw = cur.upp * W, vh = cur.upp * H;
    cam.left = -vw * cur.cx; cam.right = vw * (1 - cur.cx); cam.top = vh * cur.cy; cam.bottom = -vh * (1 - cur.cy);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  }
  function updateCam(dt, paused) {
    if (!tgt) return false;
    if (tgt.spin && !paused) spin += dt * 0.075;
    const az = tgt.az + (tgt.spin ? spin : 0) + (tgt.sway && !paused ? Math.sin(tMotion * 0.32) * 0.07 : 0);
    const upp = fitUpp(tgt);
    const k = snap ? 1 : 1 - Math.exp(-dt * 2.7);
    let da = az - cur.az; da = Math.atan2(Math.sin(da), Math.cos(da));
    const moved = Math.abs(tgt.tx - cur.tx) + Math.abs(tgt.tz - cur.tz) + Math.abs(da) * 4 + Math.abs(upp - cur.upp) * 200 + Math.abs(tgt.cx - cur.cx) * 10;
    cur.tx += (tgt.tx - cur.tx) * k; cur.tz += (tgt.tz - cur.tz) * k; cur.az += da * k; cur.upp += (upp - cur.upp) * k;
    cur.cx += (tgt.cx - cur.cx) * k; cur.cy += (tgt.cy - cur.cy) * k;
    snap = false; applyCam();
    return moved > 0.002;
  }

  const v3 = new THREE.Vector3();
  function project(x, y, z) { v3.set(x, y, z).project(cam); return { x: (v3.x * 0.5 + 0.5) * W, y: (-v3.y * 0.5 + 0.5) * H }; }
  function pick(px, py) {
    let best = null, bd = 1e9;
    for (const d of L.DISTRICTS) { const p = project(d.x, 0.5, d.z), dist = Math.hypot(p.x - px, (p.y - py) * 1.5); if (dist < 1.9 / cur.upp && dist < bd) { bd = dist; best = d.id; } }
    return best;
  }

  // ---- loop
  let raf = 0, last = 0, running = false, paused = false, dirty = true, dead = false;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now;
    let anim = updateCam(dt, paused);
    if (!paused) { tMotion += dt; seaU.value = tMotion; updateVans(dt); }
    // focus lighting and halo (interface feedback, so it still eases while motion is paused)
    const k = Math.min(1, dt * 7);
    for (const tag in mats) {
      const m = mats[tag], u = m.userData;
      const hot = focusTags && (focusTags.includes(tag) || (tag === 'roadsurf' && focusTags.includes('roads')) || (tag === 'arm' && focusTags.includes('gate')));
      const te = hot ? 1 : 0, td = focusTags && !hot ? 0.74 : 1;
      if (Math.abs(te - u.e) + Math.abs(td - u.d) > 0.004) { anim = true; u.e += (te - u.e) * k; u.d += (td - u.d) * k; m.emissive.setRGB(0.3 * u.e, 0.24 * u.e, 0.09 * u.e); if (tag === 'sea' || tag === 'rim' || tag === 'wall') { col.set(tag === 'sea' ? C.sea : tag === 'rim' ? C.rim : C.rimD); m.color.copy(col).multiplyScalar(u.d); } else m.color.setScalar(u.d); }
    }
    if (Math.abs(haloTarget - haloOn) > 0.004) { anim = true; haloOn += (haloTarget - haloOn) * k; }
    const pulse = paused ? 1 : 1 + Math.sin(tMotion * 2.2) * 0.018;
    halo.scale.setScalar(haloR * pulse); halo.children[0].material.opacity = haloOn * 0.95; halo.children[1].material.opacity = haloOn * 0.2; halo.visible = haloOn > 0.01;
    if (paused && !anim && !dirty) return;
    renderer.render(scene, cam); dirty = false;
    if (onFrame) onFrame();
  }
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); dead = true; cancelAnimationFrame(raf); });
  canvas.addEventListener('webglcontextrestored', () => { dead = false; renderer.shadowMap.needsUpdate = true; dirty = true; if (running) { last = performance.now(); raf = requestAnimationFrame(frame); } });

  return {
    resize(w, h) { W = Math.max(2, w); H = Math.max(2, h); renderer.setSize(W, H, false); dirty = true; if (tgt) { cur.upp = snap ? fitUpp(tgt) : cur.upp; applyCam(); } },
    setView(v, jump) { tgt = v; if (jump) snap = true; dirty = true; },
    setMode({ vans: vm, tags, halo: h }) {
      if (vm !== vanMode) { vanMode = vm; for (const v of vans) if (v.state === 'parked') v.timer = vm === 'all' ? 0.6 + vans.indexOf(v) * 2.2 : 0.5; }
      focusTags = tags && tags.length ? tags : null;
      if (h) { halo.position.x = h.x; halo.position.z = h.z; haloR = h.r; haloTarget = 1; } else haloTarget = 0;
      dirty = true;
    },
    setPaused(p) { paused = p; dirty = true; },
    setRunning(r) { if (r === running) return; running = r; cancelAnimationFrame(raf); if (r && !dead) { last = performance.now(); raf = requestAnimationFrame(frame); } },
    renderOnce() { updateCam(0.016, true); renderer.render(scene, cam); if (onFrame) onFrame(); },
    project, pick, cargo,
    vanPos(i) { const p = vans[i].g.position; return [p.x, 0.55, p.z]; },
    get scale() { return 1 / cur.upp; }
  };
}
