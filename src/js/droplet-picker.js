/* Signature Helios Liquid Glass gooey droplet morph for `.style-picker` menus.
 * - Real damped harmonic spring physics (`glassP/V`, `textP/V`) so rapid clicks
 *   reverse smoothly with preserved momentum (zero jumps or stuck states).
 * - Fused button + sculpted honey neck + menu droplet rendered via SVG metaball
 *   filter with fine Apple specular glass highlights.
 * - Native border-radius frosted backing pills prevent any WebView2 SVG clip-path
 *   blur bleed, and hover glare moves strictly inside the slimmed moving pill.
 */

const NS = 'http://www.w3.org/2000/svg';
const PAD = 38;

export const DROPLET_TUNING = {
  gooBlur: 6.2,          // Metaball fusion radius (px)
  gooContrast: 24,       // Alpha threshold slope for crisp liquid contour
  gooBias: -10.5,        // Alpha threshold offset
  neckStrength: 3,       // "шейка 3" — sculpted hourglass honey neck
  openGap: 11,           // Final vertical gap between button & menu (px), bridged smoothly by neck
  stretchExtra: 9,       // Mid-drop viscous honey hang before settling (px)
  btnSlimX: 0.89,        // Peak horizontal slimming of trigger pill during drop pull
  btnSlimXSettle: 0.945, // Settled slightly slimmer trigger width while menu is open
  btnSlimY: 0.90,        // Peak vertical slimming of trigger pill
  btnSlimYSettle: 0.955, // Settled trigger height scale while open
  btnRideY: 7.5,         // Peak downward elastic ride of trigger button (px)
  btnRideYSettle: 2.5,   // Settled slight downward ride while open (px)
  // Damped spring constants (higher stiffness = snappier, lower damping = softer honey bounce)
  openStiffness: 195,
  openDamping: 22,
  closeStiffness: 290,
  closeDamping: 29,
  textOpenStiffness: 220,
  textOpenDamping: 26,
  textCloseStiffness: 560,
  textCloseDamping: 38,
  closeGlassHoldMax: 0.11, // Max hold before glass retracts while text blurs out (s)
  textBlurPx: 10,          // Max blur during reveal/exit (px)
};

let seq = 0;
let rafId = 0;
let lastFrame = 0;
let mutationObs = null;
let pointerBound = false;
let inInternalUpdate = false;
const activeSet = new Set();
const stateMap = new WeakMap();

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, u) => a + (b - a) * u;
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / Math.max(0.0001, b - a));
  return t * t * (3 - 2 * t);
};

function isEnhancedEnabled() {
  const body = document.body;
  if (!body) return false;
  if (body.classList.contains('glass-off')) return false;
  if (body.classList.contains('theme-minecraft')) return false;
  if (body.classList.contains('reduce-motion')) return false;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return false;
  }
  return true;
}

function themePalette() {
  const theme = document.documentElement.dataset.theme;
  if (theme === 'newyear') {
    return {
      bodyHex: '#0d2329',
      bodyOpacity: '0.72',
      specMainColor: '#fff5d6',
      specBackColor: '#8ad8ff',
      rimHex: '#f3cf7a',
      rimOpacity: '0.24',
      lipHex: '#fff4d2',
      lipOpacity: '0.22',
      shadowColor: 'rgba(2, 10, 14, 0.56)',
      glareRgb: '255, 240, 196',
    };
  }
  return {
    bodyHex: '#15151a',
    bodyOpacity: '0.70',
    specMainColor: '#ffffff',
    specBackColor: '#d7e6ff',
    rimHex: '#ffffff',
    rimOpacity: '0.15',
    lipHex: '#ffffff',
    lipOpacity: '0.22',
    shadowColor: 'rgba(0, 0, 0, 0.52)',
    glareRgb: '255, 255, 255',
  };
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function updateFilterPalette(st) {
  const pal = themePalette();
  st.floodBody?.setAttribute('flood-color', pal.bodyHex);
  st.floodBody?.setAttribute('flood-opacity', pal.bodyOpacity);
  st.specMain?.setAttribute('lighting-color', pal.specMainColor);
  st.specBack?.setAttribute('lighting-color', pal.specBackColor);
  st.floodRim?.setAttribute('flood-color', pal.rimHex);
  st.floodRim?.setAttribute('flood-opacity', pal.rimOpacity);
  st.floodLip?.setAttribute('flood-color', pal.lipHex);
  st.floodLip?.setAttribute('flood-opacity', pal.lipOpacity);
  st.svg?.style.setProperty('--dp-shadow', pal.shadowColor);
  st.frostBtn?.style.setProperty('--dp-glare-rgb', pal.glareRgb);
}

function buildFilterDef(id, tuning) {
  const filter = svgEl('filter', {
    id,
    x: '-30%',
    y: '-30%',
    width: '160%',
    height: '160%',
    'color-interpolation-filters': 'sRGB',
  });

  filter.appendChild(svgEl('feGaussianBlur', {
    in: 'SourceGraphic',
    stdDeviation: tuning.gooBlur,
    result: 'blurred',
  }));
  filter.appendChild(svgEl('feColorMatrix', {
    in: 'blurred',
    mode: 'matrix',
    values: `1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 ${tuning.gooContrast} ${tuning.gooBias}`,
    result: 'goo',
  }));

  filter.appendChild(svgEl('feGaussianBlur', {
    in: 'goo',
    stdDeviation: '1.85',
    result: 'bump',
  }));

  const specMain = svgEl('feSpecularLighting', {
    in: 'bump',
    surfaceScale: '3.8',
    specularConstant: '0.58',
    specularExponent: '54',
    'lighting-color': '#ffffff',
    result: 'specMain',
  });
  specMain.appendChild(svgEl('feDistantLight', { azimuth: '234', elevation: '52' }));
  filter.appendChild(specMain);
  filter.appendChild(svgEl('feComposite', {
    in: 'specMain',
    in2: 'goo',
    operator: 'in',
    result: 'specMainClip',
  }));

  const specBack = svgEl('feSpecularLighting', {
    in: 'bump',
    surfaceScale: '2.4',
    specularConstant: '0.24',
    specularExponent: '36',
    'lighting-color': '#d7e6ff',
    result: 'specBack',
  });
  specBack.appendChild(svgEl('feDistantLight', { azimuth: '52', elevation: '38' }));
  filter.appendChild(specBack);
  filter.appendChild(svgEl('feComposite', {
    in: 'specBack',
    in2: 'goo',
    operator: 'in',
    result: 'specBackClip',
  }));

  const floodBody = svgEl('feFlood', {
    'flood-color': '#15151a',
    'flood-opacity': '0.70',
    result: 'bodyFill',
  });
  filter.appendChild(floodBody);
  filter.appendChild(svgEl('feComposite', {
    in: 'bodyFill',
    in2: 'goo',
    operator: 'in',
    result: 'glassBody',
  }));

  filter.appendChild(svgEl('feOffset', {
    in: 'goo',
    dx: '0',
    dy: '1.1',
    result: 'shifted',
  }));
  filter.appendChild(svgEl('feComposite', {
    in: 'goo',
    in2: 'shifted',
    operator: 'out',
    result: 'topLipMask',
  }));
  const floodLip = svgEl('feFlood', {
    'flood-color': '#ffffff',
    'flood-opacity': '0.22',
    result: 'lipFill',
  });
  filter.appendChild(floodLip);
  filter.appendChild(svgEl('feComposite', {
    in: 'lipFill',
    in2: 'topLipMask',
    operator: 'in',
    result: 'topLip',
  }));

  filter.appendChild(svgEl('feMorphology', {
    in: 'goo',
    operator: 'erode',
    radius: '0.8',
    result: 'innerSilhouette',
  }));
  filter.appendChild(svgEl('feComposite', {
    in: 'goo',
    in2: 'innerSilhouette',
    operator: 'out',
    result: 'outerRingMask',
  }));
  const floodRim = svgEl('feFlood', {
    'flood-color': '#ffffff',
    'flood-opacity': '0.15',
    result: 'rimFill',
  });
  filter.appendChild(floodRim);
  filter.appendChild(svgEl('feComposite', {
    in: 'rimFill',
    in2: 'outerRingMask',
    operator: 'in',
    result: 'outerRim',
  }));

  const merge = svgEl('feMerge');
  for (const name of ['glassBody', 'outerRim', 'topLip', 'specBackClip', 'specMainClip']) {
    merge.appendChild(svgEl('feMergeNode', { in: name }));
  }
  filter.appendChild(merge);

  return { filter, specMain, specBack, floodBody, floodLip, floodRim };
}

function measure(picker, st) {
  const btn = picker.querySelector('.style-picker-btn');
  const drawer = picker.querySelector('.style-drawer');
  const optionsBox = picker.querySelector('.style-options');
  if (!btn || !drawer) return null;

  const btnW = Math.max(40, btn.offsetWidth || 184);
  const btnH = Math.max(24, btn.offsetHeight || 38);
  const btnLeft = btn.offsetLeft || 0;
  const btnTop = btn.offsetTop || 0;

  let menuW = btnW;
  let menuH = st.lastMenuH || 48;
  let menuLeft = btnLeft;

  if (optionsBox) {
    const rawW = drawer.offsetWidth || optionsBox.scrollWidth;
    if (rawW > 20) menuW = Math.max(btnW, rawW);
    const maxCap = parseFloat(getComputedStyle(optionsBox).maxHeight) || 260;
    const rawH = optionsBox.scrollHeight;
    if (rawH > 20) menuH = Math.min(maxCap, Math.max(44, rawH));
    // Compact pickers align left; standard pickers match button left
    if (Number.isFinite(drawer.offsetLeft)) {
      menuLeft = drawer.offsetLeft;
    }
  }

  st.lastMenuH = menuH;
  st.btnW = btnW;
  st.btnH = btnH;
  st.btnLeft = btnLeft;
  st.btnTop = btnTop;
  st.menuW = menuW;
  st.menuH = menuH;
  st.menuLeft = menuLeft;
  return st;
}

function buildNeckPath(btnCx, btnBottom, btnW, menuCx, menuTop, menuW, pinchAmount) {
  const overlap = 8;
  const y0 = btnBottom - overlap;
  const y1 = menuTop + overlap;
  const span = Math.max(10, y1 - y0);
  const midY = (y0 + y1) / 2;

  const topHalf = Math.min(btnW * 0.42, menuW * 0.40);
  const botHalf = Math.min(menuW * 0.44, btnW * 0.44);

  const waistFactor = clamp(0.145 * DROPLET_TUNING.neckStrength, 0.24, 0.80);
  const baseWaist = Math.min(topHalf, botHalf) * waistFactor;
  const waistHalf = Math.max(9, baseWaist * (1 - 0.34 * pinchAmount));
  const midCx = (btnCx + menuCx) / 2;

  const tlx = btnCx - topHalf;
  const trx = btnCx + topHalf;
  const blx = menuCx - botHalf;
  const brx = menuCx + botHalf;
  const mlx = midCx - waistHalf;
  const mrx = midCx + waistHalf;
  const cOff = span * 0.26;

  return [
    `M ${tlx.toFixed(1)} ${y0.toFixed(1)}`,
    `L ${trx.toFixed(1)} ${y0.toFixed(1)}`,
    `C ${trx.toFixed(1)} ${(y0 + cOff).toFixed(1)}, ${mrx.toFixed(1)} ${(midY - cOff * 0.8).toFixed(1)}, ${mrx.toFixed(1)} ${midY.toFixed(1)}`,
    `C ${mrx.toFixed(1)} ${(midY + cOff * 0.8).toFixed(1)}, ${brx.toFixed(1)} ${(y1 - cOff).toFixed(1)}, ${brx.toFixed(1)} ${y1.toFixed(1)}`,
    `L ${blx.toFixed(1)} ${y1.toFixed(1)}`,
    `C ${blx.toFixed(1)} ${(y1 - cOff).toFixed(1)}, ${mlx.toFixed(1)} ${(midY + cOff * 0.8).toFixed(1)}, ${mlx.toFixed(1)} ${midY.toFixed(1)}`,
    `C ${mlx.toFixed(1)} ${(midY - cOff * 0.8).toFixed(1)}, ${tlx.toFixed(1)} ${(y0 + cOff).toFixed(1)}, ${tlx.toFixed(1)} ${y0.toFixed(1)}`,
    'Z',
  ].join(' ');
}

function setRect(node, x, y, w, h, r) {
  node.setAttribute('x', x.toFixed(1));
  node.setAttribute('y', y.toFixed(1));
  node.setAttribute('width', Math.max(1, w).toFixed(1));
  node.setAttribute('height', Math.max(1, h).toFixed(1));
  node.setAttribute('rx', Math.max(0, Math.min(r, w / 2, h / 2)).toFixed(1));
}

function setClass(el, cls, on) {
  if (el.classList.contains(cls) !== on) {
    el.classList.toggle(cls, on);
  }
}

function clearTextStyles(picker) {
  const btnEl = picker.querySelector('.style-picker-btn');
  if (btnEl) {
    const valEl = btnEl.querySelector('.style-picker-value');
    const icEl = btnEl.querySelector('.ic');
    if (valEl) valEl.style.transform = '';
    if (icEl) icEl.style.transform = '';
  }
  const drawer = picker.querySelector('.style-drawer');
  if (drawer) drawer.style.top = '';
  picker.querySelectorAll('.style-option').forEach((opt) => {
    opt.style.opacity = '';
    opt.style.filter = '';
    opt.style.transform = '';
    opt.style.pointerEvents = '';
  });
}

function disablePickerVisuals(picker, st) {
  inInternalUpdate = true;
  try {
    setClass(picker, 'dp-enabled', false);
    setClass(picker, 'dp-animating', false);
    setClass(picker, 'dp-settled', false);
    setClass(picker, 'dp-closing', false);
    if (st) {
      st.svg.style.display = 'none';
      st.frostBtn.style.display = 'none';
      st.frostMenu.style.display = 'none';
      st.group?.removeAttribute('filter');
    }
    clearTextStyles(picker);
  } finally {
    inInternalUpdate = false;
  }
}

function renderFrame(picker, st) {
  if (!isEnhancedEnabled()) {
    disablePickerVisuals(picker, st);
    return false;
  }

  inInternalUpdate = true;
  try {
    setClass(picker, 'dp-enabled', true);
    st.svg.style.display = '';
    st.frostBtn.style.display = '';
    if (st.group && !st.group.getAttribute('filter')) {
      st.group.setAttribute('filter', `url(#dp-glass-${st.id})`);
    }
  } finally {
    inInternalUpdate = false;
  }
  if (!st.btnW) measure(picker, st);

  const btnW = st.btnW || 184;
  const btnH = st.btnH || 38;
  const menuW = st.menuW || btnW;
  const menuH = st.menuH || 48;
  const btnCx = st.btnLeft + btnW / 2;
  const menuCx = st.menuLeft + menuW / 2;

  // Continuous spring progress (may slightly overshoot > 1 for natural honey bounce!)
  const p = st.glassP;
  const pClamped = clamp01(p);
  const pSafe = Math.max(0, p);
  const textP = clamp01(st.textP);

  // Smooth directional pull bias (blends continuously on rapid reversals, zero snap!)
  const dir = clamp01(st.dirBlend ?? (st.targetOpen ? 1 : 0));

  // Smooth bell curve peaks mid-flight for honey slimming & stretch, always 0 at rest (p=0 or p=1)
  const pullBell = Math.sin(pClamped * Math.PI);
  const bScaleX = pClamped <= 0.001
    ? 1
    : lerp(1, DROPLET_TUNING.btnSlimXSettle, pClamped) - (DROPLET_TUNING.btnSlimXSettle - DROPLET_TUNING.btnSlimX) * pullBell;
  const bScaleY = pClamped <= 0.001
    ? 1
    : lerp(1, DROPLET_TUNING.btnSlimYSettle, pClamped) - (DROPLET_TUNING.btnSlimYSettle - DROPLET_TUNING.btnSlimY) * pullBell;
  const bDy = pClamped <= 0.001
    ? 0
    : lerp(0, DROPLET_TUNING.btnRideYSettle, pClamped) + (DROPLET_TUNING.btnRideY - DROPLET_TUNING.btnRideYSettle) * pullBell * lerp(0.25, 0.95, dir);

  const curBtnW = btnW * bScaleX;
  const curBtnH = btnH * bScaleY;
  const curBtnX = btnCx - curBtnW / 2;
  const curBtnY = st.btnTop + (btnH - curBtnH) / 2 + bDy;
  const curBtnR = Math.min(curBtnH / 2, lerp(14, 19, pClamped));

  // Menu droplet emerges from the center of the trigger button
  const dropStartW = btnW * 0.36;
  const dropStartH = btnH * 0.42;
  const wProg = smoothstep(0.06, 0.92, pSafe);
  const hProg = smoothstep(0.02, 0.96, pSafe);
  const maxStretch = Math.min(DROPLET_TUNING.stretchExtra, menuH * 0.14);
  const stretch = pullBell * maxStretch * lerp(0.45, 1, dir);

  const over = Math.max(0, p - 1);
  const curMenuW = lerp(dropStartW, menuW, wProg) * (1 + over * 0.24);
  const curMenuH = lerp(dropStartH, menuH, hProg) * (1 + over * 0.35);
  const curMenuCx = lerp(btnCx, menuCx, wProg);
  const targetMenuTop = st.btnTop + btnH + DROPLET_TUNING.openGap;
  const startMenuTop = st.btnTop + btnH / 2 - dropStartH / 2;
  const curMenuTop = lerp(startMenuTop, targetMenuTop, pSafe) + stretch;
  const curMenuLeft = curMenuCx - curMenuW / 2;
  const targetMenuR = Math.min(menuH / 2, 18);
  const curMenuR = Math.min(curMenuH / 2, curMenuW / 2, lerp(999, targetMenuR, smoothstep(0.16, 0.86, pClamped)));

  // Resize SVG bleed canvas cleanly
  const maxRight = Math.max(st.btnLeft + btnW, st.menuLeft + menuW, curMenuLeft + curMenuW);
  const maxBottom = Math.max(st.btnTop + btnH, curMenuTop + curMenuH, targetMenuTop + menuH);
  const minLeft = Math.min(0, st.menuLeft, curMenuLeft);
  const svgW = Math.ceil(maxRight - minLeft + PAD * 2);
  const svgH = Math.ceil(maxBottom + PAD * 2);
  const ox = PAD - minLeft;
  const oy = PAD;

  st.svg.style.left = `${minLeft - PAD}px`;
  st.svg.style.top = `${-PAD}px`;
  st.svg.style.width = `${svgW}px`;
  st.svg.style.height = `${svgH}px`;
  st.svg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);

  // Update native CSS frosted pill backing (100% hardware-clipped, never leaks rectangles in WebView2!)
  st.frostBtn.style.left = `${curBtnX.toFixed(1)}px`;
  st.frostBtn.style.top = `${curBtnY.toFixed(1)}px`;
  st.frostBtn.style.width = `${Math.max(1, curBtnW).toFixed(1)}px`;
  st.frostBtn.style.height = `${Math.max(1, curBtnH).toFixed(1)}px`;
  st.frostBtn.style.borderRadius = `${curBtnR.toFixed(1)}px`;

  // Update SVG fused metaball shapes
  const btnX = ox + curBtnX;
  const btnY = oy + curBtnY;
  setRect(st.rectBtn, btnX, btnY, curBtnW, curBtnH, curBtnR);

  const showDrop = pClamped > 0.015;
  if (showDrop) {
    const mX = ox + curMenuLeft;
    const mY = oy + curMenuTop;
    setRect(st.rectMenu, mX, mY, curMenuW, curMenuH, curMenuR);

    const pinch = clamp01(pullBell * 0.9 + (pClamped > 0.45 ? 0.22 : 0));
    const neckD = buildNeckPath(
      ox + btnCx,
      btnY + curBtnH,
      curBtnW,
      ox + curMenuCx,
      mY,
      curMenuW,
      pinch
    );
    st.pathNeck.setAttribute('d', neckD);
    st.rectMenu.style.display = '';
    st.pathNeck.style.display = '';

    st.frostMenu.style.display = '';
    st.frostMenu.style.left = `${curMenuLeft.toFixed(1)}px`;
    st.frostMenu.style.top = `${curMenuTop.toFixed(1)}px`;
    st.frostMenu.style.width = `${Math.max(1, curMenuW).toFixed(1)}px`;
    st.frostMenu.style.height = `${Math.max(1, curMenuH).toFixed(1)}px`;
    st.frostMenu.style.borderRadius = `${curMenuR.toFixed(1)}px`;
  } else {
    st.rectMenu.style.display = 'none';
    st.pathNeck.style.display = 'none';
    st.frostMenu.style.display = 'none';
  }

  // Keep button label & chevron razor crisp (translate ONLY, zero scale squish)
  const btnEl = picker.querySelector('.style-picker-btn');
  if (btnEl) {
    const valEl = btnEl.querySelector('.style-picker-value');
    const icEl = btnEl.querySelector('.ic');
    const yStr = `translate3d(0, ${bDy.toFixed(2)}px, 0)`;
    if (valEl) valEl.style.transform = yStr;
    if (icEl) icEl.style.transform = `${yStr} rotate(${(pClamped * 180).toFixed(1)}deg)`;
  }

  const drawer = picker.querySelector('.style-drawer');
  if (drawer) {
    drawer.style.top = `${Math.round(st.btnTop + btnH + DROPLET_TUNING.openGap)}px`;
  }

  // Decoupled crisp text blur-reveal (never squished with the glass!)
  const opts = picker.querySelectorAll('.style-option');
  const count = opts.length;
  for (let i = 0; i < count; i++) {
    const opt = opts[i];
    if (st.targetOpen) {
      const delay = count > 1 ? Math.min(0.45, i * 0.05) : 0;
      const localP = textP >= 0.999 ? 1 : clamp01((textP - delay) / Math.max(0.25, 1 - delay));
      const blur = (1 - localP) * DROPLET_TUNING.textBlurPx;
      const ty = (1 - localP) * -7;
      opt.style.opacity = localP.toFixed(3);
      opt.style.filter = blur > 0.12 ? `blur(${blur.toFixed(2)}px)` : 'none';
      opt.style.transform = ty < -0.1 ? `translate3d(0, ${ty.toFixed(2)}px, 0)` : 'none';
      opt.style.pointerEvents = localP > 0.4 ? 'auto' : 'none';
    } else {
      const blur = (1 - textP) * DROPLET_TUNING.textBlurPx;
      const ty = (1 - textP) * -6;
      opt.style.opacity = textP.toFixed(3);
      opt.style.filter = blur > 0.12 ? `blur(${blur.toFixed(2)}px)` : 'none';
      opt.style.transform = ty < -0.1 ? `translate3d(0, ${ty.toFixed(2)}px, 0)` : 'none';
      opt.style.pointerEvents = 'none';
    }
  }

  return true;
}

function stepSpring(pos, vel, target, stiffness, damping, dt) {
  const force = (target - pos) * stiffness;
  const accel = force - vel * damping;
  const nextVel = vel + accel * dt;
  const nextPos = pos + nextVel * dt;
  return [nextPos, nextVel];
}

function tick(now) {
  const dt = lastFrame ? Math.min(0.032, Math.max(0.001, (now - lastFrame) / 1000)) : 1 / 60;
  lastFrame = now;

  for (const picker of [...activeSet]) {
    if (!picker.isConnected) {
      activeSet.delete(picker);
      continue;
    }
    const st = stateMap.get(picker);
    if (!st) {
      activeSet.delete(picker);
      continue;
    }
    if (!isEnhancedEnabled()) {
      disablePickerVisuals(picker, st);
      activeSet.delete(picker);
      continue;
    }

    // Always sync intent against the live DOM class so rapid spam-clicks never desync
    const domOpen = picker.classList.contains('is-open');
    if (domOpen !== st.targetOpen) {
      st.targetOpen = domOpen;
      st.closeHold = 0;
      inInternalUpdate = true;
      try {
        setClass(picker, 'dp-closing', !domOpen);
      } finally {
        inInternalUpdate = false;
      }
    }
    st.dirBlend += ((st.targetOpen ? 1 : 0) - st.dirBlend) * Math.min(1, dt * 12);

    const subDt = dt / 2; // 2x substeps keep high-stiffness text spring rock-solid
    for (let s = 0; s < 2; s++) {
      if (st.targetOpen) {
        [st.glassP, st.glassV] = stepSpring(
          st.glassP,
          st.glassV,
          1,
          DROPLET_TUNING.openStiffness,
          DROPLET_TUNING.openDamping,
          subDt
        );
        // Text crystallizes out of blur while the droplet grows
        const textTarget = st.glassP > 0.24 ? 1 : 0;
        [st.textP, st.textV] = stepSpring(
          st.textP,
          st.textV,
          textTarget,
          DROPLET_TUNING.textOpenStiffness,
          DROPLET_TUNING.textOpenDamping,
          subDt
        );
      } else {
        st.closeHold += subDt;
        // Text leaves FIRST and quickly blurs away
        [st.textP, st.textV] = stepSpring(
          st.textP,
          st.textV,
          0,
          DROPLET_TUNING.textCloseStiffness,
          DROPLET_TUNING.textCloseDamping,
          subDt
        );
        // Glass begins retracting right after text clears (or after short max hold)
        if (st.textP < 0.24 || st.closeHold >= DROPLET_TUNING.closeGlassHoldMax) {
          [st.glassP, st.glassV] = stepSpring(
            st.glassP,
            st.glassV,
            0,
            DROPLET_TUNING.closeStiffness,
            DROPLET_TUNING.closeDamping,
            subDt
          );
        }
      }
    }

    // Clamp extreme overshoots so fast spam-clicking stays silky
    st.glassP = clamp(st.glassP, -0.02, 1.07);
    st.textP = clamp(st.textP, 0, 1);

    const gTarget = st.targetOpen ? 1 : 0;
    const tTarget = st.targetOpen ? 1 : 0;
    const settled =
      Math.abs(st.glassP - gTarget) < 0.002 &&
      Math.abs(st.glassV) < 0.01 &&
      Math.abs(st.textP - tTarget) < 0.004 &&
      Math.abs(st.textV) < 0.02;

    if (settled) {
      st.glassP = gTarget;
      st.glassV = 0;
      st.textP = tTarget;
      st.textV = 0;
      st.dirBlend = gTarget;
      inInternalUpdate = true;
      try {
        setClass(picker, 'dp-animating', false);
        setClass(picker, 'dp-closing', false);
        setClass(picker, 'dp-settled', st.targetOpen);
      } finally {
        inInternalUpdate = false;
      }
      renderFrame(picker, st);
      activeSet.delete(picker);
    } else {
      renderFrame(picker, st);
    }
  }

  if (activeSet.size > 0) {
    rafId = requestAnimationFrame(tick);
  } else {
    rafId = 0;
    lastFrame = 0;
  }
}

function wake() {
  if (!rafId) {
    lastFrame = 0;
    rafId = requestAnimationFrame(tick);
  }
}

function handleOpenStateChange(picker, isOpen) {
  const st = stateMap.get(picker);
  if (!st) return;
  if (st.targetOpen === isOpen && (activeSet.has(picker) || st.glassP === (isOpen ? 1 : 0))) {
    return;
  }

  st.targetOpen = isOpen;
  st.closeHold = 0;

  if (!isEnhancedEnabled()) {
    st.glassP = isOpen ? 1 : 0;
    st.glassV = 0;
    st.textP = isOpen ? 1 : 0;
    st.textV = 0;
    disablePickerVisuals(picker, st);
    return;
  }

  updateFilterPalette(st);
  // Only re-measure dimensions cleanly when starting from rest or closed so mid-flight width never glitches
  if (!activeSet.has(picker) || !st.btnW) {
    measure(picker, st);
  }

  inInternalUpdate = true;
  try {
    setClass(picker, 'dp-enabled', true);
    setClass(picker, 'dp-animating', true);
    setClass(picker, 'dp-settled', false);
    setClass(picker, 'dp-closing', !isOpen);
  } finally {
    inInternalUpdate = false;
  }
  activeSet.add(picker);
  wake();
}

function attachPicker(picker) {
  if (!picker || stateMap.has(picker)) return;
  const id = ++seq;
  const filterId = `dp-glass-${id}`;

  // Native rounded frosted pills (100% hardware-clipped on WebView2; zero rectangular blur bleed!)
  const frostBtn = document.createElement('div');
  frostBtn.className = 'dp-frost-pill dp-frost-btn';
  frostBtn.setAttribute('aria-hidden', 'true');

  const frostMenu = document.createElement('div');
  frostMenu.className = 'dp-frost-pill dp-frost-menu';
  frostMenu.setAttribute('aria-hidden', 'true');

  const svg = svgEl('svg', {
    class: 'dp-surface',
    'aria-hidden': 'true',
  });
  const defs = svgEl('defs');
  const filterPack = buildFilterDef(filterId, DROPLET_TUNING);
  defs.appendChild(filterPack.filter);
  svg.appendChild(defs);

  const group = svgEl('g', { filter: `url(#${filterId})` });
  const rectBtn = svgEl('rect', { fill: '#ffffff' });
  const pathNeck = svgEl('path', { fill: '#ffffff' });
  const rectMenu = svgEl('rect', { fill: '#ffffff' });
  group.appendChild(rectBtn);
  group.appendChild(pathNeck);
  group.appendChild(rectMenu);
  svg.appendChild(group);

  picker.prepend(svg);
  picker.prepend(frostMenu);
  picker.prepend(frostBtn);

  const isOpen = picker.classList.contains('is-open');
  const st = {
    id,
    svg,
    frostBtn,
    frostMenu,
    group,
    rectBtn,
    pathNeck,
    rectMenu,
    ...filterPack,
    targetOpen: isOpen,
    dirBlend: isOpen ? 1 : 0,
    glassP: isOpen ? 1 : 0,
    glassV: 0,
    textP: isOpen ? 1 : 0,
    textV: 0,
    closeHold: 0,
    btnW: 0,
    btnH: 0,
    btnLeft: 0,
    btnTop: 0,
    menuW: 0,
    menuH: 0,
    menuLeft: 0,
    lastMenuH: 0,
  };
  stateMap.set(picker, st);

  if (isEnhancedEnabled()) {
    updateFilterPalette(st);
    measure(picker, st);
    renderFrame(picker, st);
  } else {
    disablePickerVisuals(picker, st);
  }

  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      if (!picker.isConnected) {
        ro.disconnect();
        return;
      }
      if (!isEnhancedEnabled() || activeSet.has(picker)) return;
      measure(picker, st);
      renderFrame(picker, st);
    });
    const btn = picker.querySelector('.style-picker-btn');
    if (btn) ro.observe(btn);
  }
}

function bindGlobalObservers() {
  if (mutationObs) return;
  mutationObs = new MutationObserver((mutations) => {
    if (inInternalUpdate) return;
    for (const m of mutations) {
      if (m.type === 'attributes' && m.attributeName === 'class') {
        const el = m.target;
        if (el instanceof Element && el.classList.contains('style-picker')) {
          attachPicker(el);
          handleOpenStateChange(el, el.classList.contains('is-open'));
        }
      } else if (m.type === 'childList') {
        for (const node of m.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.classList.contains('style-picker')) attachPicker(node);
          node.querySelectorAll?.('.style-picker').forEach((p) => attachPicker(p));
        }
      }
    }
  });
  mutationObs.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class'],
  });

  if (!pointerBound) {
    pointerBound = true;
    window.addEventListener('pointermove', (e) => {
      if (!isEnhancedEnabled()) return;
      for (const p of document.querySelectorAll('.style-picker.dp-enabled')) {
        const st = stateMap.get(p);
        if (!st) continue;
        const r = st.frostBtn.getBoundingClientRect();
        const over =
          e.clientX >= r.left - 2 &&
          e.clientX <= r.right + 2 &&
          e.clientY >= r.top - 2 &&
          e.clientY <= r.bottom + 2;
        if (over) {
          const gx = clamp(((e.clientX - r.left) / (r.width || 1)) * 100, 0, 100);
          const gy = clamp(((e.clientY - r.top) / (r.height || 1)) * 100, 0, 100);
          st.frostBtn.style.setProperty('--dp-gx', `${gx.toFixed(1)}%`);
          st.frostBtn.style.setProperty('--dp-gy', `${gy.toFixed(1)}%`);
          st.frostBtn.classList.add('is-hovered');
        } else {
          st.frostBtn.classList.remove('is-hovered');
        }
      }
    }, { passive: true });
    document.addEventListener('pointerleave', () => {
      document.querySelectorAll('.dp-frost-btn.is-hovered').forEach((el) => el.classList.remove('is-hovered'));
    }, { passive: true });
  }
}

export function initDropletPickers(root = document) {
  if (!document.body) return;
  bindGlobalObservers();
  const list = root.querySelectorAll ? root.querySelectorAll('.style-picker') : [];
  for (const p of list) attachPicker(p);
}

export function syncDropletPickersTheme() {
  const enhanced = isEnhancedEnabled();
  for (const p of document.querySelectorAll('.style-picker')) {
    const st = stateMap.get(p);
    if (!st) {
      if (enhanced) attachPicker(p);
      continue;
    }
    if (enhanced) {
      updateFilterPalette(st);
      measure(p, st);
      renderFrame(p, st);
    } else {
      activeSet.delete(p);
      disablePickerVisuals(p, st);
    }
  }
}
