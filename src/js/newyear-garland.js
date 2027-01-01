/* Realistic 2D Canvas fairy-light garland controller for the «Новый год» theme.
 * - Hand-hung slightly irregular catenary spans with braided insulated twin wire,
 *   tapered dark sockets, and gravity-aligned glass teardrop bulbs.
 * - Authentic lighting modes that smoothly crossfade like a real plug-in controller:
 *   classic multicolor breathing, cozy warm champagne, slow color-shift wave,
 *   2-channel alternating fade, and gentle ember chase.
 * - True filament thermal inertia, subtle per-bulb tint/brightness imperfection,
 *   occasional loose-contact sputter & multi-second bulb outages showing the unlit
 *   dark tinted glass dome, plus subtle cursor-breeze bulb sway.
 */

const reducedMedia = typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

const PALETTE = {
  gold: { r: 255, g: 204, b: 92 },
  ruby: { r: 255, g: 76, b: 84 },
  ice: { r: 96, g: 208, b: 255 },
  amber: { r: 255, g: 148, b: 56 },
  emerald: { r: 78, g: 224, b: 148 },
  berry: { r: 238, g: 98, b: 196 },
  warmWhite: { r: 255, g: 232, b: 186 },
};

const CLASSIC_ORDER = [PALETTE.gold, PALETTE.ruby, PALETTE.ice, PALETTE.amber, PALETTE.emerald];
const SHIFT_STOPS = [PALETTE.gold, PALETTE.amber, PALETTE.ruby, PALETTE.berry, PALETTE.ice, PALETTE.emerald];
const MODES = ['classic', 'shift', 'alternate', 'warm', 'chase'];

let canvas = null;
let ctx = null;
let rafId = 0;
let lastTs = 0;
let running = false;
let bound = false;
let viewW = 1420;
let dpr = 1;
let clock = 0;
let modeIdx = 0;
let modeTimer = 0;
let modeDuration = 14;
let nextOutageIn = 3.2;

let spans = [];
let bulbs = [];

const pointer = { x: -9999, y: -9999, vx: 0, px: -9999 };

const isNewYear = () => document.documentElement?.dataset?.theme === 'newyear';
const isReduced = () =>
  Boolean(document.body?.classList.contains('reduce-motion')) ||
  Boolean(reducedMedia && reducedMedia.matches);

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;

function seeded(seed, k = 0) {
  const n = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function sampleShiftPalette(t) {
  const len = SHIFT_STOPS.length;
  const wrapped = ((t % len) + len) % len;
  const i0 = Math.floor(wrapped);
  const i1 = (i0 + 1) % len;
  const u = wrapped - i0;
  const s = u * u * (3 - 2 * u);
  const a = SHIFT_STOPS[i0];
  const b = SHIFT_STOPS[i1];
  return {
    r: lerp(a.r, b.r, s),
    g: lerp(a.g, b.g, s),
    b: lerp(a.b, b.b, s),
  };
}

function buildGarlandLayout() {
  spans = [];
  bulbs = [];
  let x = -8;
  let spanIdx = 0;
  let bulbIdx = 0;

  while (x < viewW + 24) {
    const spanW = 152 + seeded(spanIdx + 1, 1) * 42;
    const sag = 8.5 + seeded(spanIdx + 1, 2) * 7.5;
    const endX = x + spanW;
    const yStart = 2.5 + seeded(spanIdx + 1, 3) * 2.2;
    const yEnd = 2.5 + seeded(spanIdx + 2, 3) * 2.2;
    spans.push({ x0: x, y0: yStart, x1: endX, y1: yEnd, sag });

    const count = 4 + (seeded(spanIdx + 1, 4) > 0.58 ? 1 : 0);
    for (let j = 0; j < count; j++) {
      const baseU = (j + 0.5) / count;
      const jitter = (seeded(bulbIdx + 7, 5) - 0.5) * 0.065;
      const u = clamp(baseU + jitter, 0.09, 0.91);
      const bx = lerp(x, endX, u);
      const baseY = lerp(yStart, yEnd, u) + 4 * sag * u * (1 - u);
      const dropLen = 3.2 + seeded(bulbIdx + 7, 6) * 2.0;

      const baseCol = CLASSIC_ORDER[bulbIdx % CLASSIC_ORDER.length];
      // Real-life slight manufacturing hue/brightness variance per bulb
      const tintJ = (seeded(bulbIdx + 7, 7) - 0.5) * 18;
      const warmOff = (seeded(bulbIdx + 7, 8) - 0.5) * 0.14;
      const r0 = clamp(baseCol.r + tintJ, 40, 255);
      const g0 = clamp(baseCol.g + tintJ * 0.6, 30, 255);
      const b0 = clamp(baseCol.b - tintJ * 0.5, 30, 255);

      bulbs.push({
        idx: bulbIdx,
        x: bx,
        y: baseY,
        dropLen,
        scale: 0.92 + seeded(bulbIdx + 7, 9) * 0.18,
        baseR: r0,
        baseG: g0,
        baseB: b0,
        curR: r0,
        curG: g0,
        curB: b0,
        curBright: 0.85 + warmOff,
        brightMul: clamp(0.88 + warmOff, 0.72, 1.05),
        phase: seeded(bulbIdx + 7, 10) * Math.PI * 2,
        breatheSpeed: 0.6 + seeded(bulbIdx + 7, 11) * 0.9,
        // Gentle pendulum sway state
        angle: (seeded(bulbIdx + 7, 12) - 0.5) * 0.06,
        angVel: 0,
        // Occasional real-life outage / loose-contact state machine
        outState: 'on', // 'on' | 'sputter-off' | 'off' | 'sputter-on'
        outTimer: 0,
        outTotal: 0,
        flickerTick: 0,
        surge: 1,
      });
      bulbIdx++;
    }

    x = endX;
    spanIdx++;
  }

  // Start with 1–2 casual warm-dimming/outage bulbs scheduled quickly so life feels immediate
  if (bulbs.length > 10) {
    const first = bulbs[Math.floor(bulbs.length * 0.31)];
    first.outState = 'off';
    first.outTimer = 3.2;
    first.outTotal = 5.0;
    first.curBright = 0.02;
  }
}

function triggerRandomOutage() {
  const candidates = bulbs.filter((b) => b.outState === 'on' && b.x > 30 && b.x < viewW - 30);
  if (!candidates.length) return;
  const count = Math.random() > 0.65 ? 2 : 1;
  for (let k = 0; k < count; k++) {
    const b = candidates[Math.floor(Math.random() * candidates.length)];
    if (b.outState !== 'on') continue;
    // Sometimes instant sputter-out, sometimes slow cool-down fade
    if (Math.random() > 0.35) {
      b.outState = 'sputter-off';
      b.outTimer = 0.45 + Math.random() * 0.6;
      b.outTotal = b.outTimer;
      b.flickerTick = 0;
    } else {
      b.outState = 'off';
      b.outTimer = 2.6 + Math.random() * 5.2;
      b.outTotal = b.outTimer;
    }
  }
}

function computeTarget(b, mode, t) {
  let col = { r: b.baseR, g: b.baseG, b: b.baseB };
  let br = 0.88;

  if (mode === 'classic') {
    const breathe = 0.5 + 0.5 * Math.sin(t * b.breatheSpeed + b.phase);
    br = 0.68 + breathe * 0.32;
    // Very slow occasional gentle shift in hue on classic bulbs
    const tintShift = sampleShiftPalette(t * 0.09 + b.idx * 0.42);
    col = {
      r: lerp(b.baseR, tintShift.r, 0.24),
      g: lerp(b.baseG, tintShift.g, 0.24),
      b: lerp(b.baseB, tintShift.b, 0.24),
    };
  } else if (mode === 'shift') {
    // Smooth festive color wave across the whole string
    col = sampleShiftPalette(t * 0.34 + b.idx * 0.32);
    const wave = 0.5 + 0.5 * Math.sin(t * 1.4 - b.idx * 0.45);
    br = 0.62 + wave * 0.40;
  } else if (mode === 'alternate') {
    // Classic 2-channel garland fade (even vs odd)
    const ch = b.idx % 2 === 0 ? 1 : -1;
    const alt = 0.5 + 0.5 * Math.sin(t * 1.65) * ch;
    const pairA = b.idx % 4 < 2 ? PALETTE.gold : PALETTE.amber;
    const pairB = b.idx % 4 < 2 ? PALETTE.ruby : PALETTE.ice;
    col = b.idx % 2 === 0 ? pairA : pairB;
    br = 0.14 + Math.pow(alt, 1.35) * 0.90;
  } else if (mode === 'warm') {
    // Cozy warm-white incandescent café glow with soft golden drift
    const flicker = 0.5 + 0.5 * Math.sin(t * 0.85 + b.phase);
    col = {
      r: lerp(PALETTE.warmWhite.r, PALETTE.gold.r, 0.28 + flicker * 0.24),
      g: lerp(PALETTE.warmWhite.g, PALETTE.gold.g, 0.28 + flicker * 0.24),
      b: lerp(PALETTE.warmWhite.b, PALETTE.gold.b, 0.28 + flicker * 0.24),
    };
    br = 0.72 + flicker * 0.28;
  } else {
    // 'chase' — gentle warm pulse gliding across the string over glowing embers
    const pos = ((t * 4.5) % bulbs.length + bulbs.length) % bulbs.length;
    const d1 = Math.abs(b.idx - pos);
    const d2 = Math.abs(b.idx - ((pos + bulbs.length * 0.5) % bulbs.length));
    const d = Math.min(d1, d2, bulbs.length - d1, bulbs.length - d2);
    const pulse = Math.exp(-(d * d) / 6.5);
    col = sampleShiftPalette(b.idx * 0.55 + t * 0.18);
    br = 0.24 + pulse * 0.82;
  }

  return { r: col.r, g: col.g, b: col.b, br: br * b.brightMul };
}

function stepAndDraw(now) {
  if (!ctx || !canvas) return;
  const dt = lastTs ? Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000)) : 1 / 60;
  lastTs = now;
  const reduced = isReduced();

  if (!reduced) {
    clock += dt;
    modeTimer += dt;
    if (modeTimer >= modeDuration) {
      modeTimer = 0;
      modeIdx = (modeIdx + 1) % MODES.length;
      modeDuration = 12 + Math.random() * 8;
    }

    nextOutageIn -= dt;
    if (nextOutageIn <= 0) {
      triggerRandomOutage();
      nextOutageIn = 4.5 + Math.random() * 6.5;
    }
  }

  const mode = reduced ? 'classic' : MODES[modeIdx];
  const h = 76;
  ctx.clearRect(0, 0, viewW, h);

  // 1. Draw slightly irregular insulated twin wires with soft top highlight
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    const cx = (s.x0 + s.x1) * 0.5;
    const cy = (s.y0 + s.y1) * 0.5 + s.sag * 2;

    // Shadow under cord
    ctx.beginPath();
    ctx.moveTo(s.x0, s.y0 + 1.1);
    ctx.quadraticCurveTo(cx, cy + 1.1, s.x1, s.y1 + 1.1);
    ctx.strokeStyle = 'rgba(2, 8, 10, 0.72)';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Main dark pine-insulated cord
    ctx.beginPath();
    ctx.moveTo(s.x0, s.y0);
    ctx.quadraticCurveTo(cx, cy, s.x1, s.y1);
    ctx.strokeStyle = 'rgba(28, 52, 48, 0.96)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Faint warm top edge glint from nearby lights
    ctx.beginPath();
    ctx.moveTo(s.x0, s.y0 - 0.5);
    ctx.quadraticCurveTo(cx, cy - 0.5, s.x1, s.y1 - 0.5);
    ctx.strokeStyle = 'rgba(243, 214, 152, 0.22)';
    ctx.lineWidth = 0.65;
    ctx.stroke();
  }

  // 2. Update physics & draw each socket + glass bulb
  const activeCount = bulbs.length;
  for (let i = 0; i < activeCount; i++) {
    const b = bulbs[i];

    if (!reduced) {
      const target = computeTarget(b, mode, clock);
      let finalTargetBr = target.br;

      // Update loose-contact / outage state machine
      if (b.outState === 'sputter-off') {
        b.outTimer -= dt;
        b.flickerTick -= dt;
        if (b.flickerTick <= 0) {
          b.flickerTick = 0.04 + Math.random() * 0.09;
          b.surge = Math.random() > 0.42 ? 0.08 + Math.random() * 0.14 : 0.75 + Math.random() * 0.28;
        }
        finalTargetBr *= b.surge;
        if (b.outTimer <= 0) {
          b.outState = 'off';
          b.outTimer = 2.4 + Math.random() * 5.6;
          b.outTotal = b.outTimer;
          b.surge = 1;
        }
      } else if (b.outState === 'off') {
        b.outTimer -= dt;
        finalTargetBr = 0;
        if (b.outTimer <= 0) {
          b.outState = 'sputter-on';
          b.outTimer = 0.35 + Math.random() * 0.55;
          b.outTotal = b.outTimer;
          b.flickerTick = 0;
        }
      } else if (b.outState === 'sputter-on') {
        b.outTimer -= dt;
        b.flickerTick -= dt;
        if (b.flickerTick <= 0) {
          b.flickerTick = 0.04 + Math.random() * 0.08;
          b.surge = Math.random() > 0.32 ? 1.12 + Math.random() * 0.14 : 0.18 + Math.random() * 0.22;
        }
        finalTargetBr *= b.surge;
        if (b.outTimer <= 0) {
          b.outState = 'on';
          b.surge = 1;
        }
      } else {
        // Subtle organic AC/filament micro-flicker (±3%)
        const micro = 1 + 0.028 * Math.sin(clock * 11.3 + b.phase * 3.1) + 0.018 * Math.sin(clock * 19.7 + b.idx);
        finalTargetBr *= micro;
      }

      // Thermal filament inertia: faster heat-up, slightly gentler ember cooldown
      const brRate = finalTargetBr > b.curBright ? 7.5 : 4.2;
      const colRate = 3.2;
      b.curBright += (clamp(finalTargetBr, 0, 1.18) - b.curBright) * Math.min(1, dt * brRate);
      b.curR += (target.r - b.curR) * Math.min(1, dt * colRate);
      b.curG += (target.g - b.curG) * Math.min(1, dt * colRate);
      b.curB += (target.b - b.curB) * Math.min(1, dt * colRate);

      // Pendulum sway with tiny ambient draft + gentle mouse-breeze nudge
      const draft = Math.sin(clock * 0.72 + b.phase) * 0.032;
      let force = (draft - b.angle) * 14 - b.angVel * 2.2;
      if (pointer.y > 24 && pointer.y < 105 && Math.abs(pointer.x - b.x) < 42) {
        const push = clamp(pointer.vx * 0.0022, -0.55, 0.55) * (1 - Math.abs(pointer.x - b.x) / 42);
        force += push * 18;
      }
      b.angVel += force * dt;
      b.angle = clamp(b.angle + b.angVel * dt, -0.42, 0.42);
    }

    const br = clamp(b.curBright, 0, 1.15);
    const rr = Math.round(b.curR);
    const gg = Math.round(b.curG);
    const bb = Math.round(b.curB);
    const sc = b.scale;

    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.angle);

    // Subtle hanging wire neck
    ctx.strokeStyle = 'rgba(24, 42, 39, 0.92)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, b.dropLen);
    ctx.stroke();

    // Dark molded plastic socket collar
    ctx.fillStyle = '#142422';
    ctx.fillRect(-1.8 * sc, b.dropLen - 0.5, 3.6 * sc, 3.4 * sc);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(-1.3 * sc, b.dropLen - 0.2, 1.0 * sc, 2.6 * sc);

    const bulbTop = b.dropLen + 2.4 * sc;
    const bulbCy = bulbTop + 3.6 * sc;
    const rx = 2.9 * sc;
    const ry = 4.4 * sc;

    // Wide soft additive ambient glow spilled behind/around lit bulbs
    if (br > 0.06) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const glowR = (13 + br * 19) * sc;
      const halo = ctx.createRadialGradient(0, bulbCy, 0.5, 0, bulbCy, glowR);
      halo.addColorStop(0, `rgba(${rr}, ${gg}, ${bb}, ${(br * 0.58).toFixed(3)})`);
      halo.addColorStop(0.28, `rgba(${rr}, ${gg}, ${bb}, ${(br * 0.26).toFixed(3)})`);
      halo.addColorStop(0.65, `rgba(${rr}, ${gg}, ${bb}, ${(br * 0.08).toFixed(3)})`);
      halo.addColorStop(1, `rgba(${rr}, ${gg}, ${bb}, 0)`);
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, bulbCy, glowR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Teardrop glass bulb path
    ctx.beginPath();
    ctx.moveTo(-rx * 0.55, bulbTop);
    ctx.bezierCurveTo(-rx * 1.15, bulbTop + ry * 0.55, -rx * 1.1, bulbTop + ry * 1.65, 0, bulbTop + ry * 1.85);
    ctx.bezierCurveTo(rx * 1.1, bulbTop + ry * 1.65, rx * 1.15, bulbTop + ry * 0.55, rx * 0.55, bulbTop);
    ctx.closePath();

    // Unlit bulbs show real dark tinted translucent glass; lit bulbs ignite from center
    const coreR = Math.round(lerp(rr * 0.34, 255, clamp(br * 0.92, 0, 1)));
    const coreG = Math.round(lerp(gg * 0.34, 252, clamp(br * 0.85, 0, 1)));
    const coreB = Math.round(lerp(bb * 0.34, 232, clamp(br * 0.72, 0, 1)));
    const bodyGrad = ctx.createRadialGradient(-0.3 * sc, bulbCy - 0.6 * sc, 0.2, 0, bulbCy, ry * 1.25);
    bodyGrad.addColorStop(0, `rgba(${coreR}, ${coreG}, ${coreB}, ${(0.46 + br * 0.54).toFixed(2)})`);
    bodyGrad.addColorStop(0.45, `rgba(${rr}, ${gg}, ${bb}, ${(0.22 + br * 0.72).toFixed(2)})`);
    bodyGrad.addColorStop(1, `rgba(${Math.round(rr * 0.42)}, ${Math.round(gg * 0.42)}, ${Math.round(bb * 0.42)}, ${(0.34 + br * 0.46).toFixed(2)})`);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // Tiny curved tungsten filament dot inside bright glass
    if (br > 0.2) {
      ctx.fillStyle = `rgba(255, 252, 236, ${(clamp(br - 0.15, 0, 1) * 0.92).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(0, bulbCy - 0.3 * sc, 0.95 * sc, 1.45 * sc, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp glass rim specular highlight (visible even when bulb is dark!)
    ctx.fillStyle = `rgba(255, 255, 255, ${(0.28 + br * 0.36).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(-rx * 0.36, bulbTop + ry * 0.68, 0.55 * sc, 1.35 * sc, -0.18, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  pointer.vx *= Math.pow(0.06, dt);
}

function loop(now) {
  if (!running || !isNewYear() || document.body.classList.contains('game-sleeping')) {
    rafId = 0;
    return;
  }
  if (!document.hidden) stepAndDraw(now);
  if (!isReduced()) {
    rafId = requestAnimationFrame(loop);
  } else {
    rafId = 0;
  }
}

function resizeCanvas() {
  if (!canvas || !ctx) return;
  viewW = Math.max(320, window.innerWidth || 1420);
  dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(76 * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  buildGarlandLayout();
  if (isReduced()) stepAndDraw(performance.now());
}

function ensureCanvas() {
  const decor = document.getElementById('ny-decor');
  if (!decor) return null;
  if (canvas && canvas.isConnected && canvas.parentElement === decor) return canvas;
  decor.querySelector('.ny-garland-bar')?.remove();
  canvas = document.createElement('canvas');
  canvas.id = 'ny-garland-canvas';
  canvas.className = 'ny-garland-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  decor.prepend(canvas);
  ctx = canvas.getContext('2d');
  resizeCanvas();
  return canvas;
}

function removeGarland() {
  running = false;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  canvas?.remove();
  canvas = null;
  ctx = null;
  spans = [];
  bulbs = [];
}

function bindEvents() {
  if (bound) return;
  bound = true;
  window.addEventListener('resize', () => {
    if (isNewYear() && canvas) resizeCanvas();
  }, { passive: true });
  window.addEventListener('pointermove', (e) => {
    if (!isNewYear()) return;
    pointer.vx = clamp((e.clientX - pointer.px) * 10, -320, 320);
    pointer.px = e.clientX;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
  }, { passive: true });
  const onWake = () => {
    if (!document.hidden && !document.body.classList.contains('game-sleeping') && isNewYear() && running && !rafId && !isReduced()) {
      lastTs = 0;
      rafId = requestAnimationFrame(loop);
    } else if (document.body.classList.contains('game-sleeping') && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };
  document.addEventListener('visibilitychange', onWake);
  document.addEventListener('helios:sleep-changed', onWake);
}

export function syncNewYearGarland(active) {
  if (!document.body) return;
  bindEvents();
  if (!active) {
    removeGarland();
    return;
  }
  if (!ensureCanvas()) return;
  running = true;
  lastTs = 0;
  stepAndDraw(performance.now());
  if (isReduced()) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  } else if (!rafId) {
    rafId = requestAnimationFrame(loop);
  }
}
