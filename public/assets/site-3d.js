/* ============================================================
   THE ONE PERCENT NATION: 3D layer for the homepage
   Loaded as a module by index.html, with assets/site-3d.css.

   Two effects, in the brand's black, white and red. Everything else on the
   page is the normal homepage.
     1. Alignment scene: a pinned scroll scene where scattered bars turn
        the same way and assemble into the "1%".
     2. Cover-flow: the product shelf turns in 3D as it moves, and glides
        to the next product on its own while nobody is touching it.

   The 3D library (assets/vendor/three.module.min.js, about 170 KB over the
   wire) is only fetched for visitors who will see the scene: not for reduced
   motion, and not where WebGL is missing. Those visitors get the flat page,
   where the scene is an ordinary section and the shelf is the ordinary shelf.
============================================================ */
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (t) => t * t * (3 - 2 * t);
const seg = (p, a, b) => clamp((p - a) / (b - a));
const isSmall = () => innerWidth < 861;

const RED = 0xe60306;
const INK = 0x080808;

/* Pointer, normalised to -1..1 across the window, with a smoothed copy.
   Touch screens have no hover, so they get a slow automatic sway instead. */
const pointer = { x: 0, y: 0, sx: 0, sy: 0, moved: false };
addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  pointer.x = (e.clientX / innerWidth) * 2 - 1;
  pointer.y = (e.clientY / innerHeight) * 2 - 1;
  pointer.moved = true;
}, { passive: true });

const tickers = [];
function frame(t, dt) {
  let tx = pointer.x, ty = pointer.y;
  if (!pointer.moved) { tx = Math.sin(t * 0.45) * 0.5; ty = Math.cos(t * 0.33) * 0.3; }
  const k = 1 - Math.exp(-dt * 5);
  pointer.sx += (tx - pointer.sx) * k;
  pointer.sy += (ty - pointer.sy) * k;
  for (const fn of tickers) fn(t, dt);
}

function makeRenderer(THREE, host) {
  try {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    return renderer;
  } catch (e) {
    return null;
  }
}

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) {
    return false;
  }
}

/* True while the element is on or near the screen. */
function watch(el, options) {
  const state = { visible: true };
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => { state.visible = entries[0].isIntersecting; }, options || { rootMargin: '200px 0px' }).observe(el);
  }
  return state;
}

/* ── 1. Alignment scene ─────────────────────────────────────── */
async function alignScene() {
  const section = document.getElementById('align3d');
  const host = document.getElementById('align3d-canvas');
  if (!section || !host || !hasWebGL()) return;
  // Give the section its pinned layout straight away, so the page below it
  // does not move when the library arrives. Any failure puts it back.
  section.classList.add('is-live');
  let THREE, ONE_PERCENT, renderer;
  try {
    const loaded = await Promise.all([import('./vendor/three.module.min.js'), import('./site-3d-points.js')]);
    THREE = loaded[0]; ONE_PERCENT = loaded[1].default;
    renderer = makeRenderer(THREE, host);
  } catch (e) {
    renderer = null;
  }
  if (!renderer) { section.classList.remove('is-live'); return; }

  const sentences = Array.from(section.querySelectorAll('.align3d-lines .s'));
  const meter = section.querySelector('.align3d-meter');
  const meterNum = meter && meter.querySelector('.num');

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(INK, 14, 33);
  const cam = new THREE.PerspectiveCamera(35, 1, 0.1, 80);
  cam.position.set(0, 0, 17);
  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.set(-4, 6, 8); scene.add(key);
  const rim = new THREE.PointLight(RED, 0, 30, 1.6); rim.position.set(6, -2, 6); scene.add(rim);

  const N = ONE_PERCENT.length;
  const isRed = new Array(N), bars = new Array(N);
  let reds = 0;
  for (let i = 0; i < N; i++) { isRed[i] = Math.random() < 0.1; if (isRed[i]) reds++; }
  const geo = new THREE.BoxGeometry(0.05, 0.215, 0.05);
  const whiteMesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5, metalness: 0.05 }), N - reds);
  const redMesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: RED, emissive: RED, emissiveIntensity: 0.85, roughness: 0.4 }), reds);
  const group = new THREE.Group();
  group.add(whiteMesh, redMesh);
  scene.add(group);

  let wi = 0, ri = 0;
  for (let i = 0; i < N; i++) {
    const axis = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    bars[i] = {
      mesh: isRed[i] ? redMesh : whiteMesh,
      index: isRed[i] ? ri++ : wi++,
      // Scattered start: every piece is on screen from the first frame (nothing
      // is missing), each pointing its own way, in a wide box around the middle.
      chaos: new THREE.Vector3((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 15, -15 + Math.random() * 20),
      axis, angle: Math.random() * Math.PI * 2, spin: (0.06 + Math.random() * 0.2) * (Math.random() < 0.5 ? -1 : 1),
      bob: Math.random() * Math.PI * 2,
      // The red bars turn first; the rest follow.
      delay: isRed[i] ? Math.random() * 0.03 : 0.06 + Math.random() * 0.18,
      target: new THREE.Vector3(ONE_PERCENT[i][0], ONE_PERCENT[i][1], (Math.random() - 0.5) * 0.06)
    };
  }

  let w = 0, h = 0, scale = 5, home = new THREE.Vector3();
  const resize = () => {
    w = host.clientWidth; h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    const visH = 2 * cam.position.z * Math.tan((cam.fov * Math.PI) / 360), visW = visH * cam.aspect;
    if (isSmall()) {
      // Phones: the shape sits under the copy.
      scale = Math.min(4.4, (visW * 0.82) / 1.36);
      home.set(0, -visH * 0.24, 0);
      section.style.setProperty('--glow-x', '50%'); section.style.setProperty('--glow-y', '74%');
    } else {
      // Wider screens: the shape sits to the right of the copy.
      scale = Math.min(5.4, (visW * 0.36) / 1.36);
      home.set(visW * 0.255, -0.1, 0);
      section.style.setProperty('--glow-x', '75%'); section.style.setProperty('--glow-y', '50%');
    }
  };
  resize();
  addEventListener('resize', resize);

  const vis = watch(section);
  const q = new THREE.Quaternion(), upright = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), m = new THREE.Matrix4(), tgt = new THREE.Vector3();
  // When each sentence lights up, as a share of the scroll through the scene.
  const lit = [[-1, 0], [0.06, 0.15], [0.5, 0.62]];

  tickers.push((t) => {
    if (!vis.visible || !w) return;
    const r = section.getBoundingClientRect();
    const prog = clamp(-r.top / Math.max(1, r.height - innerHeight));

    let turned = 0;
    for (let i = 0; i < N; i++) {
      const b = bars[i];
      const turn = smooth(seg(prog, 0.12 + b.delay, 0.42 + b.delay));       // orientation: random to upright
      const fly = smooth(seg(prog, 0.38 + b.delay * 0.6, 0.7 + b.delay * 0.5));  // position: scattered to formation
      turned += turn;

      q.setFromAxisAngle(b.axis, b.angle + t * b.spin).slerp(upright, turn);
      tgt.copy(b.target).multiplyScalar(scale).setZ(b.target.z * scale * 3);
      const calm = 1 - fly;
      p.set(
        b.chaos.x - home.x + Math.sin(t * 0.3 + b.bob) * 0.5 * calm,
        b.chaos.y - home.y + Math.cos(t * 0.27 + b.bob) * 0.4 * calm,
        b.chaos.z
      ).lerp(tgt, fly);
      // Curve in rather than travel in a straight line.
      const arc = Math.sin(fly * Math.PI);
      p.x += -b.target.y * arc * 2.2; p.y += b.target.x * arc * 2.2; p.z += arc * 2.5;

      const size = (1.6 - 0.6 * fly) * (scale / 5.4);
      s.set(size, size, size);
      m.compose(p, q, s);
      b.mesh.setMatrixAt(b.index, m);
    }
    whiteMesh.instanceMatrix.needsUpdate = true;
    redMesh.instanceMatrix.needsUpdate = true;

    const done = smooth(seg(prog, 0.52, 0.82));
    group.position.copy(home);
    group.rotation.y = pointer.sx * 0.32 + Math.sin(t * 0.35) * 0.1 + (1 - done) * Math.sin(t * 0.08) * 0.25;
    group.rotation.x = pointer.sy * 0.12;
    rim.intensity = 6 + done * 22;
    rim.position.set(home.x + 5, home.y - 2, 6);

    // The copy and the meter follow the same progress.
    sentences.forEach((el, i) => {
      const on = lit[i] ? smooth(seg(prog, lit[i][0], lit[i][1])) : 1;
      el.style.opacity = (0.36 + 0.64 * on).toFixed(3);
    });
    const pct = turned / N * 0.5 + done * 0.5;
    section.style.setProperty('--glow', (done * 0.9).toFixed(3));
    if (meter) meter.style.setProperty('--m', pct.toFixed(3));
    if (meterNum) meterNum.textContent = Math.round(pct * 100) + '%';

    renderer.render(scene, cam);
  });
}

/* ── 2. Cover-flow product shelf ────────────────────────────── */
function coverflow() {
  document.querySelectorAll('[data-coverflow]').forEach((root) => {
    const track = root.querySelector('[data-carousel-track]');
    if (!track) return;
    const cards = Array.from(track.children);

    // Each card turns to face the middle of the shelf and steps back as it leaves it.
    tickers.push(() => {
      const r = track.getBoundingClientRect();
      if (r.bottom < -100 || r.top > innerHeight + 100) return;
      const mid = track.scrollLeft + track.clientWidth / 2;
      for (const card of cards) {
        const d = clamp((card.offsetLeft + card.offsetWidth / 2 - mid) / card.offsetWidth, -2.2, 2.2);
        const a = Math.abs(d);
        card.style.transform = 'perspective(1200px) translateZ(' + (-a * 55).toFixed(1) + 'px) rotateY(' + (-d * 16).toFixed(2) + 'deg)';
        card.style.zIndex = String(10 - Math.round(a * 3));
      }
    });

    // Glide to the next product every few seconds, then back to the start.
    // It waits while the pointer is over the shelf, while a link in it has
    // focus, and for a while after anyone swipes or scrolls it themselves.
    const seen = watch(root, { threshold: 0.35 });
    let hover = false, focus = false, quietUntil = 0;
    root.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') hover = true; });
    root.addEventListener('pointerleave', () => { hover = false; });
    root.addEventListener('focusin', () => { focus = true; });
    root.addEventListener('focusout', () => { focus = false; });
    const hold = () => { quietUntil = Date.now() + 9000; };
    track.addEventListener('touchstart', hold, { passive: true });
    track.addEventListener('wheel', hold, { passive: true });
    root.addEventListener('click', hold);
    setInterval(() => {
      if (!seen.visible || hover || focus || document.hidden || Date.now() < quietUntil) return;
      const max = track.scrollWidth - track.clientWidth;
      if (max <= 2 || !cards[0]) return;
      const step = cards[0].getBoundingClientRect().width + (parseFloat(getComputedStyle(track).columnGap) || 0);
      const next = track.scrollLeft >= max - 2 ? 0 : Math.min(max, track.scrollLeft + step);
      track.scrollTo({ left: next, behavior: 'smooth' });
    }, 3800);
  });
}

/* ── Boot ───────────────────────────────────────────────────── */
function start() {
  if (reduce) return;
  // If the scene fails part way through, fall back to the ordinary section.
  alignScene().catch(() => {
    const section = document.getElementById('align3d');
    if (section) section.classList.remove('is-live');
  });
  coverflow();

  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    frame(now / 1000, dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
