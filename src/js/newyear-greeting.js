import { icon } from './icons.js';
import { t } from './i18n.js';

const SEEN_KEY = 'helios.ny2027.seen';
let activeOverlay = null;

function isNewYearWindow(now = new Date()) {
  const m = now.getMonth(); // 0 = Jan, 11 = Dec
  const d = now.getDate();
  const y = now.getFullYear();
  if (y === 2026 && m === 11 && d >= 20) return true;
  if (y === 2027 && m === 0 && d <= 14) return true;
  return false;
}

function getGreetingCopy(now = new Date()) {
  const isAlready2027 = now.getFullYear() >= 2027;
  return {
    bgWord: '2027',
    headlineHtml: isAlready2027
      ? t('С НОВЫМ <span class="nyg-accent">2027</span> ГОДОМ', 'HAPPY NEW YEAR <span class="nyg-accent">2027</span>')
      : t('С НАСТУПАЮЩИМ <span class="nyg-accent">2027</span>', 'HAPPY NEW YEAR <span class="nyg-accent">2027</span>'),
    sub: t(
      'Тёплых каток, стабильного FPS и ноль вылетов в новом году.',
      'Smooth FPS, cozy worlds, and zero crashes in the new year.'
    ),
    cta: t('В лаунчер', 'Enter Helios'),
  };
}

function startSnowCanvas(backCanvas, frontCanvas, reduceMotion) {
  const bCtx = backCanvas.getContext('2d');
  const fCtx = frontCanvas.getContext('2d');
  if (!bCtx || !fCtx) return () => {};

  let w = 1;
  let h = 1;
  let dpr = 1;
  let raf = 0;
  let lastTs = 0;

  const backFlakes = [];
  const frontFlakes = [];

  const rand = (min, max) => min + Math.random() * (max - min);

  function seed(list, count, rMin, rMax, speedMin, speedMax, aMin, aMax) {
    list.length = 0;
    for (let i = 0; i < count; i++) {
      list.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: rand(rMin, rMax),
        vy: rand(speedMin, speedMax),
        vx: rand(-14, 14),
        phase: Math.random() * Math.PI * 2,
        wobble: rand(8, 22),
        a: rand(aMin, aMax),
      });
    }
  }

  function resize() {
    const rect = backCanvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = Math.max(1, rect.width);
    h = Math.max(1, rect.height);
    for (const c of [backCanvas, frontCanvas]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    bCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seed(backFlakes, 54, 1.1, 4.6, 16, 42, 0.28, 0.85);
    seed(frontFlakes, 14, 3.2, 7.6, 26, 58, 0.42, 0.92);
  }

  function drawLayer(ctx, list, dt) {
    ctx.clearRect(0, 0, w, h);
    for (const f of list) {
      if (dt > 0) {
        f.phase += dt * 0.9;
        f.y += f.vy * dt;
        f.x += (f.vx + Math.sin(f.phase) * f.wobble) * dt;
        if (f.y - f.r > h + 8) {
          f.y = -f.r - 6;
          f.x = Math.random() * w;
        }
        if (f.x < -12) f.x = w + 10;
        if (f.x > w + 12) f.x = -10;
      }
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(244, 242, 236, ${f.a.toFixed(3)})`;
      ctx.fill();
    }
  }

  resize();
  drawLayer(bCtx, backFlakes, 0);
  drawLayer(fCtx, frontFlakes, 0);

  const onResize = () => {
    resize();
    drawLayer(bCtx, backFlakes, 0);
    drawLayer(fCtx, frontFlakes, 0);
  };
  window.addEventListener('resize', onResize, { passive: true });

  function tick(ts) {
    raf = 0;
    const dt = lastTs ? Math.min(0.05, Math.max(0, (ts - lastTs) / 1000)) : 0.016;
    lastTs = ts;
    drawLayer(bCtx, backFlakes, dt);
    drawLayer(fCtx, frontFlakes, dt);
    raf = requestAnimationFrame(tick);
  }

  if (!reduceMotion) {
    raf = requestAnimationFrame(tick);
  }

  return () => {
    if (raf) cancelAnimationFrame(raf);
    window.removeEventListener('resize', onResize);
  };
}

export function openNewYearGreeting({ onClose, reduceMotion = false } = {}) {
  if (activeOverlay) return activeOverlay;

  const copy = getGreetingCopy();
  const el = document.createElement('div');
  el.className = 'nyg-overlay';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', t('Новогоднее поздравление Helios', 'Helios New Year Greeting'));
  el.innerHTML = `
    <div class="nyg-grain" aria-hidden="true"></div>
    <canvas class="nyg-snow nyg-snow-back" aria-hidden="true"></canvas>
    <div class="nyg-bg-word" aria-hidden="true">${copy.bgWord}</div>
    <h1 class="nyg-headline">${copy.headlineHtml}</h1>
    <div class="nyg-stage">
      <img class="nyg-santa" src="./assets/textures/newyear-santa.png" alt="Helios Santa" draggable="false">
    </div>
    <canvas class="nyg-snow nyg-snow-front" aria-hidden="true"></canvas>
    <button type="button" class="nyg-close" data-nyg-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 18)}</button>
    <div class="nyg-bar">
      <div class="nyg-copy">
        <span class="nyg-kicker"><span class="nyg-kicker-dot" aria-hidden="true"></span>Helios 1.0.7.addition</span>
        <p class="nyg-sub">${copy.sub}</p>
      </div>
      <button type="button" class="nyg-enter" data-nyg-close>${copy.cta} ${icon('arrowRight', 15)}</button>
    </div>
  `;

  document.body.appendChild(el);
  activeOverlay = el;

  const stopSnow = startSnowCanvas(
    el.querySelector('.nyg-snow-back'),
    el.querySelector('.nyg-snow-front'),
    reduceMotion || document.documentElement.classList.contains('reduce-motion') || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  );

  let closing = false;
  function close() {
    if (closing) return;
    closing = true;
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch { /* ignore */ }
    document.removeEventListener('keydown', onKey);
    el.classList.remove('is-open');
    el.classList.add('is-closing');
    setTimeout(() => {
      stopSnow();
      el.remove();
      if (activeOverlay === el) activeOverlay = null;
      onClose?.();
    }, 340);
  }

  function onKey(ev) {
    if (ev.key === 'Escape' || ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  }

  el.querySelectorAll('[data-nyg-close]').forEach((btn) => btn.addEventListener('click', close));
  document.addEventListener('keydown', onKey, true);

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      el.classList.add('is-open');
      el.querySelector('.nyg-enter')?.focus?.({ preventScroll: true });
    });
  });

  return { el, close };
}

export function maybeShowNewYearGreeting({ isMock = false, reduceMotion = false, onClose } = {}) {
  const forcePreview = isMock && new URLSearchParams(location.search).get('mockNyGreeting') === '1';
  if (!forcePreview) {
    if (!isNewYearWindow()) return false;
    try {
      if (localStorage.getItem(SEEN_KEY) === '1') return false;
    } catch { /* ignore */ }
  }
  openNewYearGreeting({ reduceMotion, onClose });
  return true;
}
