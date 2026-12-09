/* Ryan Jr logo: the head is one picture, the two eyes are separate pieces.
   The eyes follow the cursor (or your finger), the head leans a little after them,
   it blinks now and then, and when nobody is moving it glances around by itself. */
(function () {
  const BASE = '/assets/ryan/';
  const W = 680, H = 580;
  const EYES = [
    { img: 'eyeL', x: 204, y: 273, w: 78, h: 47, mx: 9, my: 6 },
    { img: 'eyeR', x: 383, y: 286, w: 80, h: 39, mx: 14, my: 9 }
  ];
  const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const imgs = {};
  const loaded = Promise.all(['base', 'eyeL', 'eyeR'].map((n) => new Promise((ok) => {
    const i = new Image(); i.onload = () => ok(); i.onerror = () => ok(); i.src = BASE + n + '.png'; imgs[n] = i;
  })));

  // Thin lines vanish when a big picture is shrunk in one step, so keep half-size copies (a mip chain) and draw from the closest one.
  const mips = {};
  function buildMips() {
    for (const n of ['base', 'eyeL', 'eyeR']) {
      const chain = [imgs[n]];
      for (let i = 1; i < 4; i++) {
        const p = chain[i - 1], c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(p.width / 2)); c.height = Math.max(1, Math.round(p.height / 2));
        const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(p, 0, 0, c.width, c.height);
        chain.push(c);
      }
      mips[n] = chain;
    }
  }
  const pick = (n, k) => mips[n][Math.max(0, Math.min(3, Math.floor(Math.log2(1 / k))))];
  const dpr = () => Math.min(3, window.devicePixelRatio || 1);

  const logos = [];
  let mouse = null, lastMove = 0, raf = 0;

  function make(host) {
    const c = document.createElement('canvas');
    c.width = W / 2; c.height = H / 2; c.className = 'ryan'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Ryan Jr');
    host.textContent = ''; host.appendChild(c);
    const L = { c, ctx: c.getContext('2d'), gx: 0, gy: 0, tx: 0, ty: 0, hx: 0, hy: 0, blink: 0, blinkAt: 0, nextBlink: performance.now() + 1500 + Math.random() * 2500, nextLook: 0, look: null };
    logos.push(L); draw(L); return L;
  }

  function fit(L) {                                       // canvas pixels = the size it is shown at, so nothing is resampled again
    const w = Math.round(L.c.clientWidth * dpr()), h = Math.round(L.c.clientHeight * dpr());
    if (w > 8 && (L.c.width !== w || L.c.height !== h)) { L.c.width = w; L.c.height = h; }
  }
  function draw(L) {
    fit(L);
    const x = L.ctx, k = L.c.width / W;
    x.clearRect(0, 0, L.c.width, L.c.height);
    x.save(); x.scale(k, k); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(pick('base', k), 0, 0, W, H);
    const sq = 1 - 0.92 * L.blink;                       // 1 = open, ~0.08 = shut
    for (const e of EYES) {
      const cx = e.x + e.w / 2 + L.gx * e.mx, cy = e.y + e.h / 2 + L.gy * e.my;
      x.drawImage(pick(e.img, k), cx - e.w / 2, cy - (e.h * sq) / 2, e.w, e.h * sq);
    }
    x.restore();
    L.c.style.transform = `translate(${L.hx * 2.2}px, ${L.hy * 1.6}px) rotate(${L.hx * 2.5}deg)`;
  }

  function aim(L, now) {
    if (!L.c.offsetParent) return;                        // hidden logo: nothing to do
    let gx = 0, gy = 0;
    if (mouse && now - lastMove < 6000) {
      const r = L.c.getBoundingClientRect();
      const dx = mouse.x - (r.left + r.width / 2), dy = mouse.y - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1, t = Math.min(1, d / 260);
      gx = (dx / d) * t; gy = (dy / d) * t;
    } else {
      if (now > L.nextLook) {                             // idle: look somewhere, then come back
        L.look = Math.random() < 0.35 ? null : { x: (Math.random() * 2 - 1) * 0.9, y: (Math.random() * 2 - 1) * 0.6 };
        L.nextLook = now + 1200 + Math.random() * 2800;
      }
      if (L.look) { gx = L.look.x; gy = L.look.y; }
    }
    L.tx = gx; L.ty = gy;
  }

  function tick(now) {
    raf = 0; let busy = false;
    for (const L of logos) {
      aim(L, now);
      L.gx += (L.tx - L.gx) * 0.22; L.gy += (L.ty - L.gy) * 0.22;     // eyes move first
      L.hx += (L.gx - L.hx) * 0.08; L.hy += (L.gy - L.hy) * 0.08;     // then the head follows
      if (now > L.nextBlink && !L.blinkAt) L.blinkAt = now;
      if (L.blinkAt) {
        const p = (now - L.blinkAt) / 170;
        if (p >= 1) { L.blink = 0; L.blinkAt = 0; L.nextBlink = now + (Math.random() < 0.2 ? 260 : 2500 + Math.random() * 4000); }
        else L.blink = Math.sin(Math.PI * p);
      }
      draw(L); busy = true;
    }
    if (busy && !document.hidden) raf = requestAnimationFrame(tick);
  }
  function kick() { if (!raf && !still && !document.hidden) raf = requestAnimationFrame(tick); }

  window.addEventListener('pointermove', (e) => { mouse = { x: e.clientX, y: e.clientY }; lastMove = performance.now(); kick(); }, { passive: true });
  window.addEventListener('pointerdown', (e) => { mouse = { x: e.clientX, y: e.clientY }; lastMove = performance.now(); kick(); }, { passive: true });
  document.addEventListener('visibilitychange', kick);
  window.addEventListener('resize', () => { logos.forEach(draw); });

  window.initRyan = function () {
    loaded.then(() => {
      if (!mips.base) buildMips();
      document.querySelectorAll('.logo').forEach((h) => { if (!h.querySelector('canvas.ryan')) make(h); });
      kick();
    });
  };
  window.initRyan._tick = tick;   // lets a test step the animation by hand
  initRyan();
})();
