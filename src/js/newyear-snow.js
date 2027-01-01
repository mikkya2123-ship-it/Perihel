/* Real-time 2D Canvas physical snow engine for the «Новый год» theme.
 * - Tracks the exact bounding rect AND rounded corner arcs (`border-top-left/right-radius`)
 *   of visible panels, cards, tabs, and buttons so snow wraps cleanly around every curve.
 * - Maintains a live 1D heightmap per surface with angle-of-repose avalanche relaxation,
 *   multi-octave seeded mounds, crystalline grain shading, directional rim lighting, and
 *   soft contact shadows cast directly onto each surface.
 * - Live falling snow physically lands and accumulates on surfaces; sweeping the cursor
 *   plows/scatters powdery clumps with inertia; clicking triggers a real avalanche hollow
 *   that gradually refills as new flakes land.
 */

const BIN_W = 4; // px per heightmap bin
const TARGET_SELECTORS = [
  '.play-btn',
  '.btn-primary:not(.btn-sm)',
  '.btn-ghost:not(.btn-quiet):not(.win-btn):not(.modal-close)',
  '.settings-window',
  '.detail-panel',
  '.skins-active-bar',
  '.notice-offline',
  '.stat-pill',
  '.sum-cell',
  '.instance-row',
  '.pick-instance',
  '.pick-row',
  '.mod-row',
  '.server-card',
  '.fact',
  '.subtabs',
  '.style-picker-btn',
].join(', ');

const reducedMedia = typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

let canvas = null;
let ctx = null;
let rafId = 0;
let lastTs = 0;
let viewW = 1420;
let viewH = 900;
let dpr = 1;
let running = false;
let bound = false;
let scanAccum = 0;
let elementIdSeq = 1;
let grainNoisePattern = null;

// Mouse inertia for plowing snow off ledges
const pointer = { x: -9999, y: -9999, px: -9999, py: -9999, vx: 0, vy: 0, active: false };
let lastScrollTop = 0;

// Tracked physical ledges: Map<Element, Ledge>
const ledgeMap = new Map();
// Ambient falling snowflakes (3 depth layers)
let flakes = [];
// Ejected powdery clumps / avalanche particles
const puffs = [];

const isNewYear = () => document.documentElement?.dataset?.theme === 'newyear';
const isReduced = () =>
  Boolean(document.body?.classList.contains('reduce-motion')) ||
  Boolean(reducedMedia && reducedMedia.matches);

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

function hashFloat(seed, k = 0) {
  let n = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function getGrainPattern(c) {
  if (grainNoisePattern) return grainNoisePattern;
  const tile = document.createElement('canvas');
  tile.width = 64;
  tile.height = 64;
  const tc = tile.getContext('2d');
  if (!tc) return null;
  for (let i = 0; i < 160; i++) {
    const x = Math.random() * 64;
    const y = Math.random() * 64;
    const r = 0.4 + Math.random() * 0.9;
    const a = 0.04 + Math.random() * 0.14;
    tc.fillStyle = Math.random() > 0.35 ? `rgba(255,255,255,${a})` : `rgba(148,196,232,${a * 0.9})`;
    tc.beginPath();
    tc.arc(x, y, r, 0, Math.PI * 2);
    tc.fill();
  }
  grainNoisePattern = c.createPattern(tile, 'repeat');
  return grainNoisePattern;
}

function getElementProfile(el) {
  if (el.matches('.play-btn')) return { maxH: 13.5, baseH: 8.4, overhang: 2.2, alpha: 0.98, shadow: 0.38, kind: 'play' };
  if (el.matches('.btn-primary')) return { maxH: 11, baseH: 6.4, overhang: 1.7, alpha: 0.97, shadow: 0.34, kind: 'primary' };
  if (el.matches('.settings-window, .detail-panel, .skins-active-bar')) return { maxH: 16, baseH: 9.2, overhang: 2.4, alpha: 0.95, shadow: 0.36, kind: 'panel' };
  if (el.matches('.notice-offline')) return { maxH: 12, baseH: 6.8, overhang: 1.8, alpha: 0.93, shadow: 0.32, kind: 'card' };
  if (el.matches('.stat-pill, .sum-cell')) return { maxH: 11.5, baseH: 6.6, overhang: 1.6, alpha: 0.93, shadow: 0.32, kind: 'card' };
  if (el.matches('.fact')) return { maxH: 9, baseH: 4.8, overhang: 1.2, alpha: 0.9, shadow: 0.28, kind: 'subcard' };
  if (el.matches('.instance-row, .pick-instance, .pick-row, .mod-row, .server-card')) return { maxH: 8.5, baseH: 4.6, overhang: 1.1, alpha: 0.89, shadow: 0.28, kind: 'subcard' };
  if (el.matches('.subtabs')) return { maxH: 7.5, baseH: 4.0, overhang: 1.0, alpha: 0.88, shadow: 0.26, kind: 'subcard' };
  if (el.matches('.style-picker-btn')) return { maxH: 7, baseH: 3.8, overhang: 0.9, alpha: 0.88, shadow: 0.24, kind: 'subcard' };
  return { maxH: 6.8, baseH: 3.6, overhang: 0.9, alpha: 0.9, shadow: 0.26, kind: 'ghost' };
}

function buildCapEnvelope(w, h, r, n) {
  const env = new Float32Array(n);
  const arcY = new Float32Array(n);
  const rad = clamp(r, 0, Math.min(w * 0.49, h * 0.49));
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * w;
    let dx = 0;
    if (rad > 1) {
      if (x < rad) dx = rad - x;
      else if (x > w - rad) dx = x - (w - rad);
    }
    const norm = rad > 1 ? clamp(dx / rad, 0, 1) : 0;
    // Exact circular corner drop so snow hugs rounded corners with zero jutting edges
    const drop = rad > 1 ? rad - Math.sqrt(Math.max(0, rad * rad - dx * dx)) : 0;
    arcY[i] = Math.min(drop, rad * 0.55);
    // Natural snow taper where the rounded shoulder gets steep
    const taper = norm <= 0.001 ? 1 : Math.pow(Math.max(0, 1 - Math.pow(norm, 1.9)), 0.72);
    env[i] = taper;
  }
  return { env, arcY };
}

function seedHeightmap(n, env, profile, seed) {
  const arr = new Float32Array(n);
  const p1 = hashFloat(seed, 1) * Math.PI * 2;
  const p2 = hashFloat(seed, 2) * Math.PI * 2;
  const p3 = hashFloat(seed, 3) * Math.PI * 2;
  const f1 = 1.6 + hashFloat(seed, 4) * 2.2;
  const f2 = 3.8 + hashFloat(seed, 5) * 4.5;
  const f3 = 8.5 + hashFloat(seed, 6) * 7.0;
  // Slightly deeper drift across wider panels for varied pillowy silhouettes
  const widthScale = clamp(n / 60, 0.75, 1.45);
  for (let i = 0; i < n; i++) {
    const u = i / Math.max(1, n - 1);
    const wave =
      0.52 * Math.sin(u * Math.PI * f1 + p1) +
      0.31 * Math.sin(u * Math.PI * f2 + p2) +
      0.17 * Math.sin(u * Math.PI * f3 + p3);
    const raw = profile.baseH * (0.86 + wave * 0.44 * (widthScale > 1.1 ? 1.15 : 0.92));
    // Occasional wind-blown drift asymmetry
    const tilt = 0.85 + 0.3 * (hashFloat(seed, 7) > 0.5 ? u : 1 - u);
    arr[i] = clamp(raw * tilt * env[i], 0, profile.maxH * env[i]);
  }
  relaxHeightmap(arr, env, profile.kind === 'panel' ? 1.05 : 0.92, 4);
  return arr;
}

function relaxHeightmap(h, env, maxSlope, passes = 2) {
  const n = h.length;
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n - 1; i++) {
      const diff = h[i] - h[i + 1];
      if (diff > maxSlope) {
        const move = (diff - maxSlope) * 0.42;
        h[i] -= move;
        h[i + 1] += move;
      } else if (-diff > maxSlope) {
        const move = (-diff - maxSlope) * 0.42;
        h[i + 1] -= move;
        h[i] += move;
      }
    }
    for (let i = 0; i < n; i++) {
      if (h[i] < 0) h[i] = 0;
      if (env && env[i] < 0.04) h[i] *= 0.6;
    }
  }
}

function createSparkles(n, seed) {
  const count = clamp(Math.floor(n / 11), 2, 18);
  const pts = [];
  for (let i = 0; i < count; i++) {
    pts.push({
      u: 0.08 + hashFloat(seed, 20 + i * 3) * 0.84,
      v: 0.16 + hashFloat(seed, 21 + i * 3) * 0.62,
      phase: hashFloat(seed, 22 + i * 3) * Math.PI * 2,
      speed: 1.1 + hashFloat(seed, 23 + i * 3) * 1.8,
      size: 0.8 + hashFloat(seed, 24 + i * 3) * 1.0,
    });
  }
  return pts;
}

function initFlakes() {
  const count = clamp(Math.round((viewW * viewH) / 14500), 65, 130);
  flakes = Array.from({ length: count }, (_, i) => {
    const depth = i % 3 === 0 ? 0 : i % 3 === 1 ? 1 : 2;
    return spawnFlake(depth, Math.random() * viewH);
  });
}

function spawnFlake(depth, startY = -8 - Math.random() * 40) {
  const sz = depth === 0 ? 1.1 + Math.random() * 0.9 : depth === 1 ? 1.8 + Math.random() * 1.2 : 2.5 + Math.random() * 1.7;
  return {
    x: Math.random() * viewW,
    y: startY,
    r: sz * 0.5,
    depth,
    vy: depth === 0 ? 22 + Math.random() * 14 : depth === 1 ? 38 + Math.random() * 22 : 56 + Math.random() * 30,
    swayAmp: depth === 0 ? 10 : depth === 1 ? 18 : 26,
    swayFreq: 0.45 + Math.random() * 0.65,
    phase: Math.random() * Math.PI * 2,
    alpha: depth === 0 ? 0.24 + Math.random() * 0.16 : depth === 1 ? 0.45 + Math.random() * 0.22 : 0.68 + Math.random() * 0.26,
  };
}

function spawnPuff(x, y, vx, vy, r, life) {
  if (puffs.length > 260) puffs.shift();
  puffs.push({
    x,
    y,
    vx,
    vy,
    r,
    age: 0,
    life,
    alpha: 0.72 + Math.random() * 0.26,
    spin: (Math.random() - 0.5) * 4,
  });
}

function buildOrUpdateLedge(el) {
  const rect = el.getBoundingClientRect();
  if (rect.width < 58 || rect.height < 28) return null;
  if (rect.bottom < -30 || rect.top > viewH + 30 || rect.right < -20 || rect.left > viewW + 20) {
    return null;
  }
  // Skip elements inside titlebar, rail, modals' hidden inner chrome, or animating droplet trigger
  if (el.closest('.titlebar, .rail, .detail-manage')) return null;
  if (el.classList.contains('style-picker-btn')) {
    const picker = el.closest('.style-picker');
    if (picker && (picker.classList.contains('is-open') || picker.classList.contains('dp-animating'))) {
      return null;
    }
  }
  // Skip buttons/cards nested inside an overflow-hidden closed drawer
  if (el.closest('.style-drawer')) return null;

  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.15) return null;

  const tl = parseFloat(cs.borderTopLeftRadius) || 12;
  const tr = parseFloat(cs.borderTopRightRadius) || tl;
  const radius = Math.min((tl + tr) * 0.5, rect.width * 0.5, rect.height * 0.5);
  const w = rect.width;
  const h = rect.height;
  const n = clamp(Math.round(w / BIN_W), 14, 240);
  const profile = getElementProfile(el);

  let ledge = ledgeMap.get(el);
  if (!ledge || Math.abs(ledge.w - w) > 2.5 || Math.abs(ledge.radius - radius) > 2) {
    const seed = ledge ? ledge.seed : elementIdSeq++ * 1.37;
    const { env, arcY } = buildCapEnvelope(w, h, radius, n);
    const heights = seedHeightmap(n, env, profile, seed);
    ledge = {
      el,
      seed,
      profile,
      w,
      h,
      radius,
      n,
      env,
      arcY,
      heights,
      sparkles: createSparkles(n, seed),
      rect,
      inMain: Boolean(el.closest('#main')),
      lastSeen: performance.now(),
      disabled: Boolean(el.disabled),
    };
    ledgeMap.set(el, ledge);
  } else {
    ledge.rect = rect;
    ledge.lastSeen = performance.now();
    ledge.disabled = Boolean(el.disabled);
  }
  return ledge;
}

function scanLedges() {
  if (!isNewYear()) return;
  const now = performance.now();
  const list = document.querySelectorAll(TARGET_SELECTORS);
  for (let i = 0; i < list.length; i++) {
    buildOrUpdateLedge(list[i]);
  }
  // Prune disconnected or stale elements
  for (const [el, ledge] of ledgeMap.entries()) {
    if (!el.isConnected || now - ledge.lastSeen > 1200) {
      ledgeMap.delete(el);
    }
  }
}

function burstFromLedge(ledge, clientX, strength = 1, radiusPx = 38) {
  if (!ledge || !ledge.rect || isReduced()) return;
  const r = ledge.rect;
  const n = ledge.n;
  const binSpan = r.width / n;
  const relX = clamp(clientX - r.left, 0, r.width);
  const centerIdx = Math.floor(relX / binSpan);
  const radBins = Math.max(2, Math.ceil(radiusPx / binSpan));
  let removed = 0;

  for (let i = Math.max(0, centerIdx - radBins); i <= Math.min(n - 1, centerIdx + radBins); i++) {
    const dist = Math.abs(i - centerIdx) / radBins;
    const falloff = Math.cos(dist * Math.PI * 0.5);
    if (falloff <= 0) continue;
    const cur = ledge.heights[i];
    if (cur <= 0.4) continue;
    const take = Math.min(cur * 0.72, cur * falloff * 0.65 * strength);
    ledge.heights[i] -= take;
    removed += take;

    if (take > 0.35 && Math.random() < (strength > 1 ? 0.85 : 0.42)) {
      const wx = r.left + (i + 0.5) * binSpan;
      const wy = r.top + ledge.arcY[i] - cur * 0.5;
      const speedX = clamp(pointer.vx * 0.18 + (Math.random() - 0.5) * 75 * strength, -180, 180);
      const speedY = -28 - Math.random() * 58 * strength;
      spawnPuff(wx, wy, speedX, speedY, 1.1 + Math.random() * 1.9, 0.55 + Math.random() * 0.65);
    }
  }
  if (removed > 0.5) {
    relaxHeightmap(ledge.heights, ledge.env, 0.92, 3);
  }
}

function handlePointerMove(e) {
  if (!isNewYear()) return;
  const nowX = e.clientX;
  const nowY = e.clientY;
  if (pointer.active) {
    pointer.vx = clamp((nowX - pointer.px) * 14, -420, 420);
    pointer.vy = clamp((nowY - pointer.py) * 14, -420, 420);
  }
  pointer.px = nowX;
  pointer.py = nowY;
  pointer.x = nowX;
  pointer.y = nowY;
  pointer.active = true;

  if (isReduced()) return;
  const speed = Math.hypot(pointer.vx, pointer.vy);
  if (speed < 35) return;

  const mainEl = document.getElementById('main');
  const mainRect = mainEl ? mainEl.getBoundingClientRect() : null;

  for (const ledge of ledgeMap.values()) {
    const r = ledge.rect;
    if (!r) continue;
    if (ledge.inMain && mainRect && (nowY < mainRect.top || nowY > mainRect.bottom)) continue;
    if (nowX < r.left - 8 || nowX > r.right + 8) continue;
    if (nowY < r.top - ledge.profile.maxH - 8 || nowY > r.top + 18) continue;
    burstFromLedge(ledge, nowX, clamp(speed / 260, 0.25, 0.9), 26);
  }
}

function handlePointerDown(e) {
  if (!isNewYear() || isReduced()) return;
  const hit = e.target instanceof Element ? e.target.closest(TARGET_SELECTORS) : null;
  if (!hit) return;
  const ledge = ledgeMap.get(hit) || buildOrUpdateLedge(hit);
  if (!ledge) return;
  const isHero = hit.matches('.play-btn, .btn-primary');
  const span = Math.max(46, ledge.w * (isHero ? 0.62 : 0.45));
  burstFromLedge(ledge, e.clientX, isHero ? 1.35 : 0.95, span * 0.5);
  // Extra cheerful scatter from the curved shoulders on click
  const r = ledge.rect;
  const count = isHero ? 14 : 8;
  for (let i = 0; i < count; i++) {
    const x = r.left + 10 + Math.random() * Math.max(8, r.width - 20);
    const bin = clamp(Math.floor(((x - r.left) / r.width) * ledge.n), 0, ledge.n - 1);
    const y = r.top + ledge.arcY[bin] - ledge.heights[bin] * 0.55;
    spawnPuff(
      x,
      y,
      (Math.random() - 0.5) * 115,
      -26 - Math.random() * 72,
      1.2 + Math.random() * 2.1,
      0.65 + Math.random() * 0.72
    );
  }
}

function depositFlake(ledge, x) {
  const r = ledge.rect;
  const n = ledge.n;
  const binSpan = r.width / n;
  const idx = clamp(Math.floor((x - r.left) / binSpan), 0, n - 1);
  const maxAllowed = ledge.profile.maxH * ledge.env[idx];
  if (ledge.heights[idx] >= maxAllowed) return;
  const amount = 0.55 + Math.random() * 0.5;
  ledge.heights[idx] = Math.min(maxAllowed, ledge.heights[idx] + amount * 0.62);
  if (idx > 0) ledge.heights[idx - 1] = Math.min(ledge.profile.maxH * ledge.env[idx - 1], ledge.heights[idx - 1] + amount * 0.24);
  if (idx < n - 1) ledge.heights[idx + 1] = Math.min(ledge.profile.maxH * ledge.env[idx + 1], ledge.heights[idx + 1] + amount * 0.24);
}

function drawSnowBody(c, x0, y0, w, n, arcY, heights, overhang, alpha, shadowStrength, sparkles, timeSec, grain) {
  let maxH = 0;
  for (let i = 0; i < n; i++) if (heights[i] > maxH) maxH = heights[i];
  if (maxH < 0.7) return;

  const step = w / n;
  // Find active contiguous runs so scooped-out hollows expose bare clean glass!
  let start = 0;
  while (start < n) {
    while (start < n && heights[start] < 0.45) start++;
    if (start >= n) break;
    let end = start;
    while (end < n && heights[end] >= 0.45) end++;
    if (end - start < 2) {
      start = end + 1;
      continue;
    }

    const runLen = end - start;
    const xStart = x0 + start * step;
    const xEnd = x0 + end * step;

    c.save();
    c.beginPath();

    // Smooth top snow ridge (midpoint quadratic curve through heightmap)
    const tx0 = xStart;
    const ty0 = y0 + arcY[start];
    c.moveTo(tx0, ty0);

    for (let i = start; i < end; i++) {
      const px = x0 + (i + 0.5) * step;
      const py = y0 + arcY[i] - heights[i];
      if (i === start) {
        c.quadraticCurveTo(tx0, py, px, py);
      } else {
        const prevX = x0 + (i - 0.5) * step;
        const prevY = y0 + arcY[i - 1] - heights[i - 1];
        c.quadraticCurveTo(prevX, prevY, (prevX + px) * 0.5, (prevY + py) * 0.5);
      }
    }
    const lastIdx = end - 1;
    c.lineTo(xEnd, y0 + arcY[lastIdx]);

    // Soft organic bottom lip hugging the element's true rounded border + subtle drape
    for (let i = lastIdx; i >= start; i--) {
      const px = x0 + (i + 0.5) * step;
      const hRatio = clamp(heights[i] / Math.max(4, maxH), 0, 1);
      // Slight rounded belly drape where snow is thickest — zero flat ruler bottom!
      const waveLip = 0.55 * Math.sin(i * 0.65 + y0 * 0.03) + 0.45;
      const by = y0 + arcY[i] + overhang * hRatio * (0.6 + waveLip * 0.72);
      if (i === lastIdx) {
        c.lineTo(px, by);
      } else {
        const nx = x0 + (i + 1.5) * step;
        const nr = clamp(heights[i + 1] / Math.max(4, maxH), 0, 1);
        const nWave = 0.55 * Math.sin((i + 1) * 0.65 + y0 * 0.03) + 0.45;
        const nby = y0 + arcY[i + 1] + overhang * nr * (0.6 + nWave * 0.72);
        c.quadraticCurveTo(nx, nby, (nx + px) * 0.5, (nby + by) * 0.5);
      }
    }
    c.closePath();

    // Soft contact shadow directly underneath the snow onto the button/card glass
    c.shadowColor = `rgba(3, 12, 20, ${shadowStrength})`;
    c.shadowBlur = 5.5;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 2.4;

    const grad = c.createLinearGradient(0, y0 - maxH - 1, 0, y0 + overhang + 3);
    grad.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
    grad.addColorStop(0.55, `rgba(235, 245, 254, ${alpha * 0.96})`);
    grad.addColorStop(0.86, `rgba(196, 224, 244, ${alpha * 0.94})`);
    grad.addColorStop(1, `rgba(148, 192, 226, ${alpha * 0.88})`);
    c.fillStyle = grad;
    c.fill();

    // Turn off shadow and clip inside the snow silhouette for real powdery crystal grain & lighting
    c.shadowColor = 'transparent';
    c.clip();

    if (grain) {
      c.globalAlpha = 0.55;
      c.fillStyle = grain;
      c.fillRect(xStart - 2, y0 - maxH - 4, xEnd - xStart + 4, maxH + overhang + 14);
      c.globalAlpha = 1;
    }

    // Cool ambient bounce occlusion strictly along the bottom lip
    const ao = c.createLinearGradient(0, y0 - 1.2, 0, y0 + overhang + 2.5);
    ao.addColorStop(0, 'rgba(130, 178, 214, 0)');
    ao.addColorStop(1, 'rgba(116, 162, 202, 0.34)');
    c.fillStyle = ao;
    c.fillRect(xStart - 2, y0 - 2, xEnd - xStart + 4, overhang + 6);

    // Subtle twinkling crystalline glints baked inside the snow volume
    if (sparkles && runLen > 4) {
      for (let s = 0; s < sparkles.length; s++) {
        const sp = sparkles[s];
        const bi = Math.floor(sp.u * (n - 1));
        if (bi < start || bi >= end || heights[bi] < 3.2) continue;
        const sx = x0 + sp.u * w;
        const sy = y0 + arcY[bi] - heights[bi] * sp.v;
        const tw = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(timeSec * sp.speed + sp.phase), 3);
        if (tw < 0.45) continue;
        c.fillStyle = `rgba(255, 255, 255, ${(tw * 0.82).toFixed(2)})`;
        c.beginPath();
        c.arc(sx, sy, sp.size, 0, Math.PI * 2);
        c.fill();
      }
    }

    c.restore();

    // Crisp sunlit top highlight stroke following the exact top ridge contour
    c.save();
    c.beginPath();
    for (let i = start; i < end; i++) {
      const px = x0 + (i + 0.5) * step;
      const py = y0 + arcY[i] - heights[i] + 0.6;
      if (i === start) c.moveTo(px, py);
      else {
        const prevX = x0 + (i - 0.5) * step;
        const prevY = y0 + arcY[i - 1] - heights[i - 1] + 0.6;
        c.quadraticCurveTo(prevX, prevY, (prevX + px) * 0.5, (prevY + py) * 0.5);
      }
    }
    c.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    c.lineWidth = 1.05;
    c.lineCap = 'round';
    c.stroke();
    c.restore();

    start = end + 1;
  }
}

function updateAndDrawFrame(now) {
  if (!ctx || !canvas) return;
  const dt = lastTs ? Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000)) : 1 / 60;
  lastTs = now;
  const timeSec = now / 1000;
  const reduced = isReduced();

  // Periodically refresh element roster for route/tab switches and dynamic panels
  scanAccum += dt;
  if (scanAccum >= 0.25) {
    scanAccum = 0;
    scanLedges();
  }

  // Update live rects every frame for tracked visible elements (locks snow 1:1 during scroll/drag)
  const mainEl = document.getElementById('main');
  const mainRect = mainEl ? mainEl.getBoundingClientRect() : null;
  const curScroll = mainEl ? mainEl.scrollTop : 0;
  const scrollVel = Math.abs(curScroll - lastScrollTop) / Math.max(0.008, dt);
  lastScrollTop = curScroll;

  const activeLedges = [];
  for (const [el, ledge] of ledgeMap.entries()) {
    if (!el.isConnected) {
      ledgeMap.delete(el);
      continue;
    }
    if (el.classList.contains('style-picker-btn')) {
      const p = el.closest('.style-picker');
      if (p && (p.classList.contains('is-open') || p.classList.contains('dp-animating'))) continue;
    }
    const r = el.getBoundingClientRect();
    if (r.width < 58 || r.height < 28 || r.bottom < 0 || r.top > viewH + 20) continue;
    ledge.rect = r;
    if (!reduced && Math.abs(r.width - ledge.w) > 3) {
      buildOrUpdateLedge(el);
    }
    activeLedges.push(ledge);
  }

  // Slight scroll-inertia dusting off ledges when scrolling fast
  if (!reduced && scrollVel > 550 && Math.random() < 0.45 && activeLedges.length) {
    const pick = activeLedges[Math.floor(Math.random() * activeLedges.length)];
    if (pick.inMain && pick.rect.top > 48 && pick.rect.top < viewH - 40) {
      burstFromLedge(pick, pick.rect.left + Math.random() * pick.rect.width, 0.25, 32);
    }
  }

  ctx.clearRect(0, 0, viewW, viewH);
  const grain = getGrainPattern(ctx);

  // Far falling layer (behind UI snowbanks for natural atmospheric depth)
  if (!reduced) {
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      if (f.depth !== 0) continue;
      f.y += f.vy * dt;
      f.x += Math.sin(timeSec * f.swayFreq + f.phase) * f.swayAmp * dt;
      if (f.y > viewH + 10) flakes[i] = spawnFlake(0);
      if (f.x < -10) f.x = viewW + 8;
      if (f.x > viewW + 10) f.x = -8;
      ctx.fillStyle = `rgba(225, 242, 255, ${f.alpha})`;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Draw all snowbanks sitting physically ON buttons/cards/panels inside #main (clipped cleanly under titlebar)
  if (mainRect) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(mainRect.left, Math.max(41, mainRect.top), mainRect.width, mainRect.bottom - Math.max(41, mainRect.top));
    ctx.clip();
  }
  for (let i = 0; i < activeLedges.length; i++) {
    const l = activeLedges[i];
    if (!l.inMain) continue;
    const alpha = l.disabled ? l.profile.alpha * 0.65 : l.profile.alpha;
    drawSnowBody(ctx, l.rect.left, l.rect.top, l.rect.width, l.n, l.arcY, l.heights, l.profile.overhang, alpha, l.profile.shadow, l.sparkles, timeSec, grain);
  }
  if (mainRect) ctx.restore();

  // Draw any ledges outside #main
  for (let i = 0; i < activeLedges.length; i++) {
    const l = activeLedges[i];
    if (l.inMain) continue;
    drawSnowBody(ctx, l.rect.left, l.rect.top, l.rect.width, l.n, l.arcY, l.heights, l.profile.overhang, l.profile.alpha, l.profile.shadow, l.sparkles, timeSec, grain);
  }

  if (reduced) return;

  // Update & draw mid/near falling flakes with real collision against every ledge's snow heightmap!
  for (let i = 0; i < flakes.length; i++) {
    const f = flakes[i];
    if (f.depth === 0) continue;
    const prevY = f.y;
    f.y += f.vy * dt;
    f.x += Math.sin(timeSec * f.swayFreq + f.phase) * f.swayAmp * dt;

    let landed = false;
    for (let j = 0; j < activeLedges.length; j++) {
      const l = activeLedges[j];
      if (l.inMain && mainRect && (f.y < Math.max(44, mainRect.top) || f.y > mainRect.bottom)) continue;
      if (f.x < l.rect.left + 2 || f.x > l.rect.right - 2) continue;
      const bi = clamp(Math.floor(((f.x - l.rect.left) / l.rect.width) * l.n), 0, l.n - 1);
      const hitY = l.rect.top + l.arcY[bi] - l.heights[bi];
      if (prevY <= hitY + 2 && f.y >= hitY) {
        depositFlake(l, f.x);
        landed = true;
        break;
      }
    }

    if (landed || f.y > viewH + 10) {
      flakes[i] = spawnFlake(f.depth);
      continue;
    }
    if (f.x < -10) f.x = viewW + 8;
    if (f.x > viewW + 10) f.x = -8;

    ctx.fillStyle = `rgba(244, 250, 255, ${f.alpha})`;
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Update & draw brushed / avalanche snow clumps (real gravity + air drag + ledge bounce/landing!)
  for (let i = puffs.length - 1; i >= 0; i--) {
    const p = puffs[i];
    p.age += dt;
    if (p.age >= p.life || p.y > viewH + 16) {
      puffs.splice(i, 1);
      continue;
    }
    const prevY = p.y;
    p.vy += 265 * dt; // gravity
    p.vx *= Math.pow(0.28, dt); // soft powder air drag
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    // Clumps can physically settle onto lower cards/buttons!
    if (p.vy > 0 && p.age > 0.14) {
      let settled = false;
      for (let j = 0; j < activeLedges.length; j++) {
        const l = activeLedges[j];
        if (p.x < l.rect.left + 2 || p.x > l.rect.right - 2) continue;
        const bi = clamp(Math.floor(((p.x - l.rect.left) / l.rect.width) * l.n), 0, l.n - 1);
        const hitY = l.rect.top + l.arcY[bi] - l.heights[bi];
        if (prevY <= hitY + 3 && p.y >= hitY) {
          depositFlake(l, p.x);
          settled = true;
          break;
        }
      }
      if (settled) {
        puffs.splice(i, 1);
        continue;
      }
    }

    const fade = 1 - Math.pow(p.age / p.life, 1.8);
    ctx.fillStyle = `rgba(246, 251, 255, ${(p.alpha * fade).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * (0.6 + fade * 0.5), 0, Math.PI * 2);
    ctx.fill();
  }

  // Slowly decay pointer velocity between moves
  pointer.vx *= Math.pow(0.05, dt);
  pointer.vy *= Math.pow(0.05, dt);
}

function loop(now) {
  if (!running || !isNewYear() || document.body.classList.contains('game-sleeping')) {
    rafId = 0;
    return;
  }
  if (!document.hidden) {
    updateAndDrawFrame(now);
  }
  if (!isReduced()) {
    rafId = requestAnimationFrame(loop);
  } else {
    rafId = 0;
  }
}

function resizeCanvas() {
  if (!canvas || !ctx) return;
  viewW = Math.max(320, window.innerWidth || 1420);
  viewH = Math.max(240, window.innerHeight || 900);
  dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  initFlakes();
  scanLedges();
  if (isReduced()) updateAndDrawFrame(performance.now());
}

function ensureCanvas() {
  if (canvas && canvas.isConnected) return canvas;
  canvas = document.createElement('canvas');
  canvas.id = 'ny-snow-canvas';
  canvas.className = 'ny-snow-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  ctx = canvas.getContext('2d');
  resizeCanvas();
  return canvas;
}

function removeCanvas() {
  running = false;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  canvas?.remove();
  canvas = null;
  ctx = null;
  ledgeMap.clear();
  puffs.length = 0;
  document.body?.classList.remove('ny-physics-snow');
}

function bindEvents() {
  if (bound) return;
  bound = true;
  window.addEventListener('resize', () => {
    if (isNewYear() && canvas) resizeCanvas();
  }, { passive: true });
  document.addEventListener('pointermove', handlePointerMove, { passive: true });
  document.addEventListener('pointerdown', handlePointerDown, { passive: true });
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

function startPhysics() {
  // Remove any leftover legacy SVG snowcap elements
  document.querySelectorAll('.ny-snowcap, .ny-top-drift, #ny-snow-defs, #ny-snow-bursts').forEach((n) => n.remove());
  document.body.classList.add('ny-physics-snow');
  ensureCanvas();
  scanLedges();
  running = true;
  lastTs = 0;
  updateAndDrawFrame(performance.now());
  if (!isReduced() && !rafId) {
    rafId = requestAnimationFrame(loop);
  }
}

export function initNewYearSnow() {
  if (!document.body) return;
  bindEvents();
  if (isNewYear()) {
    startPhysics();
  }
}

export function syncNewYearSnow() {
  if (!document.body) return;
  bindEvents();
  if (isNewYear()) {
    startPhysics();
  } else {
    removeCanvas();
  }
}
