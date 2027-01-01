/* Photorealistic real-time Aurora Borealis WebGL shader for Helios New Year theme.
 * Matches Variant 2 ("Sweeping Diagonal Aurora Ribbon"):
 * - Deep midnight pine-teal Arctic sky (#071418) with crisp pinpoint stars
 * - Multi-layer sweeping diagonal S-curve aurora curtains with fine vertical ray striations,
 *   warm champagne-gold lower shimmering border, emerald-teal mid body, frosted sky-blue &
 *   whisper-soft violet high-altitude tips (100% continuous motion, zero loops/snaps)
 * - Crisp distant dark treeline + central island of snow-frosted Nordic spruces
 * - Dark frozen mirror lake with live rippled reflection of the animated aurora above
 * - Zero cursor parallax/jitter, seamless feathered edges with zero box borders,
 *   auto-pause when hidden/unmounted, static hero frame under reduce-motion.
 */

const NOISE_SIZE = 256;
let noiseBytesCache = null;

function hash2Periodic(ix, iy, period, seed) {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let n = Math.imul(px, 374761393) + Math.imul(py, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function periodicValueNoise(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function periodicFbm(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicValueNoise(u, v, period, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.52;
    period *= 2;
  }
  return sum / norm;
}

function getNoiseBytes() {
  if (noiseBytesCache) return noiseBytesCache;
  const bytes = new Uint8Array(NOISE_SIZE * NOISE_SIZE * 4);
  for (let y = 0; y < NOISE_SIZE; y++) {
    const v = y / NOISE_SIZE;
    for (let x = 0; x < NOISE_SIZE; x++) {
      const u = x / NOISE_SIZE;
      const r = periodicFbm(u, v, 6, 4, 19);
      const g = periodicFbm(u, v, 12, 4, 83);
      const b = periodicFbm(u + 0.37, v + 0.21, 8, 4, 179);
      const a = periodicFbm(u + 0.13, v + 0.61, 20, 3, 277);
      const idx = (y * NOISE_SIZE + x) * 4;
      bytes[idx] = Math.min(255, Math.max(0, Math.round(r * 255)));
      bytes[idx + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
      bytes[idx + 2] = Math.min(255, Math.max(0, Math.round(b * 255)));
      bytes[idx + 3] = Math.min(255, Math.max(0, Math.round(a * 255)));
    }
  }
  noiseBytesCache = bytes;
  return bytes;
}

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;

varying vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
uniform float uEnergy;
uniform sampler2D uNoise;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 acesTone(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

// Smooth diagonal magnetic-field ray coordinate (subtly fanned toward zenith like real astrophotography)
float raySkew(vec2 p, float amount) {
  return p.x - (p.y + 0.55) * (0.20 + p.x * amount);
}

// One continuous shimmering volumetric aurora curtain (never resets, zero fract() jump).
vec3 evalCurtain(
  vec2 p,
  float t,
  float baseOffset,
  float slope,
  float heightScale,
  float seed,
  float rayFreq,
  float strength,
  float violetAmt
) {
  // Dominant sweeping diagonal S-curve ribbon: tight curling loop low-left -> rising gracefully up-right
  float x = p.x;
  float sCurve =
    baseOffset +
    slope * x +
    0.13 * sin(x * 2.15 + seed + t * 0.12) +
    0.055 * sin(x * 4.1 - seed * 1.4 - t * 0.16);

  // Signature tight luminous S-hook curl on lower-left matching Variant 2
  float leftCurl = exp(-pow(max(abs(x + 0.44) / 0.25, 0.0001), 2.0));
  sCurve += (-0.095 + 0.068 * sin(x * 11.5 + 1.4 + t * 0.18)) * leftCurl;

  // Height above the curtain's lower glowing border along tilted magnetic field rays
  float dy = (p.y - sCurve) / max(heightScale, 0.08);
  if (dy < -0.14 || dy > 1.85) return vec3(0.0);

  // Crisp luminous bottom edge, tall silky translucent upward rays
  float bottomLip = smoothstep(-0.055, 0.045, dy);
  float topFade = exp(-max(dy, 0.0) * 1.55) * (1.0 - smoothstep(1.25, 1.82, dy));
  float verticalEnv = bottomLip * topFade;

  // Fine vertical striations drifting continuously via periodic REPEAT texture
  float rx = raySkew(vec2(x, p.y - sCurve), 0.15);
  vec4 n1 = texture2D(uNoise, vec2(rx * rayFreq * 0.30 + seed * 0.13 + t * 0.010, dy * 0.10 - t * 0.005));
  vec4 n2 = texture2D(uNoise, vec2(rx * rayFreq * 0.72 - seed * 0.21 - t * 0.015, dy * 0.16 + 0.31 + t * 0.007));
  vec4 n3 = texture2D(uNoise, vec2(rx * rayFreq * 1.45 + seed * 0.37 + t * 0.020, dy * 0.22 + 0.63));

  float rays = smoothstep(0.24, 0.88, n1.g * 0.42 + n2.a * 0.44 + n3.r * 0.30);
  float curtains = smoothstep(0.20, 0.90, n1.r * 0.62 + n2.b * 0.46);
  float microStreaks = 0.56 + 0.74 * pow(clamp(n2.g * 0.58 + n3.a * 0.58, 0.0001, 1.0), 1.4);

  // Razor-thin glowing bottom border (NOT thick milky white band!)
  float lipD = (dy - 0.02) / 0.058;
  float lipGlow = exp(-(lipD * lipD));

  // Taper horizontally well inside canvas so ribbon dissolves organically before outer vignette
  float xFade = smoothstep(-0.98, -0.52, x) * smoothstep(1.06, 0.50, x);

  // Authentic vertical emission spectrum matching Variant 2 verbatim:
  // warm champagne-gold / subtle rose-pink fringe on lower-left curl -> emerald-mint -> glacier teal -> muted violet crest
  vec3 cGold    = vec3(1.18, 0.88, 0.52);
  vec3 cRose    = vec3(0.95, 0.64, 0.70);
  vec3 cMint    = vec3(0.32, 0.92, 0.72);
  vec3 cTeal    = vec3(0.14, 0.56, 0.56);
  vec3 cIceBlue = vec3(0.32, 0.54, 0.76);
  vec3 cViolet  = vec3(0.56, 0.34, 0.72);

  float leftWarm = smoothstep(0.08, -0.56, x);
  vec3 rimTone = mix(cMint, mix(cGold, cRose, 0.34 * leftCurl), leftWarm * 0.96);

  vec3 col = mix(rimTone, cMint, smoothstep(0.06, 0.28, dy));
  col = mix(col, cTeal, smoothstep(0.24, 0.62, dy));
  col = mix(col, cIceBlue, smoothstep(0.46, 0.84, dy));
  col = mix(col, cViolet, smoothstep(0.56, 1.08, dy) * violetAmt);

  // Crisp luminous rim accent that preserves warm gold on the left curl instead of blowing to cyan-white
  vec3 rimHot = mix(vec3(1.22, 0.96, 0.62), vec3(0.84, 1.16, 1.02), smoothstep(-0.52, 0.24, x));
  col = mix(col, rimHot, lipGlow * (0.44 + 0.34 * curtains));

  float intensity = verticalEnv * xFade * (0.24 + 0.96 * rays) * (0.38 + 0.86 * curtains) * microStreaks;
  intensity += lipGlow * xFade * (0.26 + 0.64 * curtains) * 0.58;
  return col * intensity * strength;
}

// Evaluate complete sky (stars + layered diagonal aurora curtains) for both sky & lake reflection!
vec3 evalAuroraSky(vec2 p, float t, float energy) {
  // Subtle deep midnight teal gradient brighter near center-horizon
  float skyGlow = exp(-pow(max(length(p * vec2(0.75, 1.08)), 0.0001), 2.0) * 1.55);
  float horizonBand = exp(-pow(max((p.y + 0.50) / 0.32, 0.0001), 2.0));
  vec3 col = vec3(0.015, 0.042, 0.054) + vec3(0.020, 0.068, 0.084) * skyGlow + vec3(0.012, 0.042, 0.052) * horizonBand;

  // Fine crisp distant stars (subtle gentle twinkle, zero noise flicker)
  vec2 sg = p * 60.0;
  vec2 si = floor(sg);
  vec2 sf = fract(sg) - 0.5;
  float sh = hash12(si);
  if (sh > 0.946 && p.y > -0.52) {
    vec2 sp = (vec2(hash12(si + 17.3), hash12(si + 41.7)) - 0.5) * 0.68;
    float sd = length(sf - sp);
    float twinkle = 0.72 + 0.28 * sin(t * (0.65 + hash12(si + 9.1) * 1.1) + sh * 45.0);
    float star = exp(-(sd * sd) * 95.0) * twinkle * smoothstep(0.946, 0.998, sh);
    vec3 starCol = mix(vec3(0.78, 0.90, 1.0), vec3(1.0, 0.94, 0.84), hash12(si + 5.7));
    col += starCol * star * 0.82;
  }

  // Primary sweeping diagonal S-curve ribbon (warm champagne-gold curl low-left -> high right)
  vec3 a1 = evalCurtain(p, t, -0.02, 0.50, 0.58, 0.4, 3.1, 0.88, 0.48);
  // Secondary tall vertical spike veil centered behind rising higher into muted violet crest
  vec3 a2 = evalCurtain(p * vec2(1.06, 0.92) + vec2(-0.08, -0.04), t * 0.85, 0.16, 0.42, 0.82, 2.6, 3.85, 0.42, 0.95);
  // Quiet wispy emerald haze hugging lower-right trailing behind primary ribbon
  vec3 a3 = evalCurtain(p, t * 0.72, -0.14, 0.46, 0.36, 4.9, 2.05, 0.22, 0.15);

  vec3 rawAurora = a1 + a2 + a3;
  float luma = dot(rawAurora, vec3(0.299, 0.587, 0.114));
  col += rawAurora * energy;
  col += vec3(0.12, 0.30, 0.32) * smoothstep(0.03, 0.65, luma) * 0.10 * energy;

  // Faint cold misty glow right behind the horizon island
  float islandMist = exp(-pow(max((p.y + 0.50) / 0.16, 0.0001), 2.0)) * exp(-pow(max(p.x / 0.68, 0.0001), 2.0));
  col += vec3(0.08, 0.18, 0.19) * islandMist * 0.38 * energy;

  return col;
}

// Single lush dark Nordic spruce silhouette (no cartoon outline! subtle interior snow speckles)
vec2 spruceTree(vec2 p, float cx, float baseY, float height, float width) {
  float x = p.x - cx;
  float ax = abs(x);
  if (ax > width * 1.45) return vec2(0.0);
  float u = (p.y - baseY) / max(height, 0.01);
  if (u < 0.0 || u > 1.02) return vec2(0.0);

  // Organic drooping boughs shattered by multi-scale noise (never clean triangles!)
  float nBough = texture2D(uNoise, vec2(cx * 5.3 + u * 2.8, u * 6.4 + cx * 2.3)).g;
  float nFine = texture2D(uNoise, vec2(x * 26.0 + cx * 13.0, u * 22.0)).a;
  float tiers = 8.0 + fract(cx * 41.7) * 4.0;
  float tf = fract(u * tiers);
  float boughSpread = 0.72 + 0.42 * (1.0 - tf) + (nBough - 0.5) * 0.52 + (nFine - 0.5) * 0.30;
  float cone = pow(max(1.0 - u, 0.0), 0.68) * width * boughSpread;
  cone *= (0.14 + 0.86 * smoothstep(1.0, 0.72, u));
  if (u < 0.14) cone = max(cone, width * 0.45);

  float d = cone - ax;
  float mask = smoothstep(-0.0025, 0.003, d);
  // Subtle interior cool snow dusting deep inside the pine branches (NO bright outer stroke!)
  float snow = smoothstep(0.58, 0.92, nBough * 0.65 + nFine * 0.55) * smoothstep(0.18, 0.82, u) * smoothstep(0.004, 0.014, d);
  return vec2(mask, mask * snow * 0.45);
}

// Distant horizon treeline + dense natural dark frosted spruce island right below the aurora
vec2 evalForest(vec2 p, float horizonY) {
  float mask = 0.0;
  float frost = 0.0;

  // Low continuous dark distant shoreline forest across left & right horizon
  float shoreWave = 0.024 + 0.010 * sin(p.x * 9.5 + 0.4) + 0.012 * texture2D(uNoise, vec2(p.x * 1.15, 0.2)).g;
  float jagged = 0.010 * abs(sin(p.x * 96.0 + 0.7)) * abs(cos(p.x * 51.0 + 1.3));
  float shoreTop = horizonY + shoreWave + jagged;
  if (p.y < shoreTop + 0.012 && p.y > horizonY - 0.012) {
    float sMask = smoothstep(shoreTop + 0.004, shoreTop - 0.003, p.y) * smoothstep(horizonY - 0.010, horizonY - 0.002, p.y);
    mask = max(mask, sMask * 0.95);
  }

  // Hero central island (dense irregular forest mound, NOT sparse picket-fence triangles!)
  float islandHill = 0.032 * exp(-pow(max(p.x / 0.25, 0.0001), 2.0) * 1.35);
  float groundTop = horizonY + islandHill;
  if (abs(p.x) < 0.36 && p.y >= horizonY - 0.010 && p.y <= horizonY + 0.26) {
    float gMask = smoothstep(groundTop + 0.006, groundTop - 0.003, p.y) * smoothstep(horizonY - 0.008, horizonY + 0.002, p.y) * smoothstep(0.36, 0.24, abs(p.x));
    mask = max(mask, gMask);

    // 25 overlapping varied Nordic spruces forming one dense lush dark silhouetted island
    for (int i = 0; i < 25; i++) {
      float fi = float(i);
      float u = (fi / 24.0) * 2.0 - 1.0;
      float r1 = hash12(vec2(fi, 3.1));
      float r2 = hash12(vec2(fi, 7.7));
      float r3 = hash12(vec2(fi, 11.3));
      float cx = u * 0.26 + (r1 - 0.5) * 0.038;
      float bell = 0.48 + 0.52 * exp(-(u * u) * 1.9);
      float h = (0.048 + r2 * 0.112) * bell;
      float w = 0.022 + r3 * 0.020;
      float by = horizonY + islandHill * 0.35 - 0.006;
      vec2 tr = spruceTree(p, cx, by, h, w);
      if (tr.x > 0.01) {
        mask = max(mask, tr.x);
        frost = max(frost, tr.y);
      }
    }
  }
  return vec2(mask, frost);
}

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 p = (vUv * 2.0 - 1.0) * vec2(aspect.x * 0.62, 1.0);

  float horizonY = -0.52;
  vec3 col = vec3(0.0);

  if (p.y >= horizonY - 0.008) {
    // Upper night sky + live animated diagonal aurora curtains
    col = evalAuroraSky(p, uTime, uEnergy);
  } else {
    // Dark frozen mirror lake below horizonY with live rippled reflection of the aurora!
    float dist = max(horizonY - p.y, 0.001);
    vec2 rp = vec2(p.x, horizonY + dist * 1.18);

    // Subtle horizontal wind ripples shimmering across open dark Arctic water & ice sheen
    float ripple1 = sin(p.y * 190.0 + uTime * 0.55 + p.x * 8.0);
    float ripple2 = texture2D(uNoise, vec2(p.x * 1.4 + uTime * 0.008, dist * 5.2)).r - 0.5;
    rp.x += (ripple1 * 0.009 + ripple2 * 0.032) * (0.4 + dist * 1.4);
    rp.y += ripple2 * 0.045;

    // 3-tap soft vertical reflection blur for realistic matte ice / dark water surface
    vec3 refl =
      evalAuroraSky(rp, uTime, uEnergy) * 0.50 +
      evalAuroraSky(rp + vec2(0.0, 0.06), uTime, uEnergy) * 0.25 +
      evalAuroraSky(rp - vec2(0.0, 0.05), uTime, uEnergy) * 0.25;

    // Fresnel darkening across frozen ice patches
    float icePatch = smoothstep(0.32, 0.72, texture2D(uNoise, vec2(p.x * 0.95, dist * 3.1 + 0.14)).r);
    float sheen = (0.36 + 0.28 * (1.0 - icePatch)) * exp(-dist * 1.65);
    vec3 darkIce = vec3(0.015, 0.038, 0.048) + vec3(0.016, 0.034, 0.042) * icePatch * exp(-dist * 1.4);
    col = darkIce + refl * sheen * (0.85 + 0.15 * ripple1);

    // Darken the reflected island shadow directly beneath the center pines
    float reflIsland = smoothstep(0.32, 0.12, abs(p.x)) * exp(-dist * 5.2);
    col *= (1.0 - reflIsland * 0.62);

    // Faint glowing shoreline edge where cold ice meets the island snow
    float shoreLine = exp(-pow(max(dist / 0.014, 0.0001), 2.0)) * smoothstep(0.45, 0.12, abs(p.x));
    col += vec3(0.24, 0.42, 0.44) * shoreLine * 0.24;
  }

  // Layer crisp dark spruce forest & frosted island right across the horizon
  vec2 forest = evalForest(p, horizonY);
  if (forest.x > 0.0) {
    vec3 treeCol = vec3(0.010, 0.024, 0.030);
    // Cool silver-teal moonlit snow dusting inside dark pines (zero orange outline!)
    vec3 snowTint = mix(vec3(0.18, 0.34, 0.36), vec3(0.32, 0.42, 0.44), smoothstep(0.08, -0.22, p.x));
    vec3 litTree = treeCol + snowTint * forest.y * 0.52 * uEnergy;
    col = mix(col, litTree, forest.x);
  }

  // Filmic ACES tone mapping
  col = acesTone(col * 1.08);
  col = pow(max(col, vec3(0.0001)), vec3(0.95));

  // Organic noise-feathered vignette dissolving into Helios New Year #071418 (zero oval/box edge!)
  vec2 e = vUv * 2.0 - 1.0;
  float nVig = texture2D(uNoise, vUv * 1.65 + vec2(0.11, 0.27)).r;
  float oval = 1.0 - smoothstep(0.46, 0.96, length(e * vec2(0.98, 1.04)) + (nVig - 0.5) * 0.16);
  float edgeX = smoothstep(0.0, 0.16, vUv.x) * smoothstep(0.0, 0.16, 1.0 - vUv.x);
  float edgeY = smoothstep(0.0, 0.14, vUv.y) * smoothstep(0.0, 0.14, 1.0 - vUv.y);
  float alpha = clamp(oval * edgeX * edgeY, 0.0, 1.0);

  // Premultiplied RGB output so edges vanish seamlessly over the pine-teal .main gradient
  col *= alpha;

  // Static subtle anti-banding dither (no shimmer)
  float dither = (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
  col = max(vec3(0.0), col + dither * alpha);

  gl_FragColor = vec4(col, alpha);
}
`;

function compileShader(gl, type, source) {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn('Helios aurora shader compile failed:', gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

class AuroraRenderer {
  constructor() {
    this.canvas = null;
    this.gl = null;
    this.program = null;
    this.texture = null;
    this.buffer = null;
    this.uniforms = null;
    this.container = null;
    this.rafId = 0;
    this.resizeObs = null;
    this.lastTs = 0;
    this.simTime = 6.2; // Rich sweeping diagonal S-fold on frame 0
    this.energy = 1.0;
    this.failed = false;
    this.onFallback = null;
    this.onVisibility = this.handleVisibility.bind(this);
    this.onContextLost = this.handleContextLost.bind(this);
    this.onTick = this.tick.bind(this);
  }

  init() {
    if (this.failed) return false;
    if (this.gl && !this.gl.isContextLost()) return true;

    const canvas = document.createElement('canvas');
    canvas.className = 'bh-shader-canvas aurora-shader-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    const attrs = {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'default',
      preserveDrawingBuffer: false,
    };
    const gl = canvas.getContext('webgl2', attrs) || canvas.getContext('webgl', attrs);
    if (!gl) {
      this.failed = true;
      return false;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      this.failed = true;
      return false;
    }

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('Helios aurora shader link failed:', gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      this.failed = true;
      return false;
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, NOISE_SIZE, NOISE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, getNoiseBytes());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);

    canvas.addEventListener('webglcontextlost', this.onContextLost, false);

    this.canvas = canvas;
    this.gl = gl;
    this.program = program;
    this.buffer = buffer;
    this.texture = texture;
    this.uniforms = {
      res: gl.getUniformLocation(program, 'uRes'),
      time: gl.getUniformLocation(program, 'uTime'),
      energy: gl.getUniformLocation(program, 'uEnergy'),
      noise: gl.getUniformLocation(program, 'uNoise'),
    };
    return true;
  }

  isReducedMotion() {
    return (
      document.body.classList.contains('reduce-motion') ||
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    );
  }

  resize() {
    if (!this.container || !this.canvas || !this.gl) return;
    const rect = this.container.getBoundingClientRect();
    const cssW = Math.max(260, rect.width || 680);
    const cssH = Math.max(180, rect.height || 380);
    const effDpr = Math.max(1.25, Math.min(window.devicePixelRatio || 1, 1.5));
    let w = Math.round(cssW * effDpr);
    let h = Math.round(cssH * effDpr);
    const maxW = 1160;
    if (w > maxW) {
      const s = maxW / w;
      w = maxW;
      h = Math.max(160, Math.round(h * s));
    }
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, w, h);
  }

  drawFrame() {
    const gl = this.gl;
    if (!gl || !this.program || gl.isContextLost()) return;
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(this.uniforms.noise, 0);
    gl.uniform2f(this.uniforms.res, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.uniforms.time, this.simTime);
    gl.uniform1f(this.uniforms.energy, this.energy);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  tick(ts) {
    this.rafId = 0;
    if (!this.container || !this.container.isConnected || document.hidden || document.body.classList.contains('game-sleeping')) return;

    const dt = this.lastTs ? Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000)) : 1 / 60;
    this.lastTs = ts;

    const launching = document.body.classList.contains('is-launching');
    const running = document.body.classList.contains('is-running');
    const targetSpeed = launching ? 1.85 : running ? 1.3 : 1.0;
    const targetEnergy = launching ? 1.15 : running ? 1.06 : 1.0;

    this.simTime += dt * targetSpeed;
    this.energy += (targetEnergy - this.energy) * Math.min(1, dt * 3.0);

    this.drawFrame();

    if (!this.isReducedMotion()) {
      this.rafId = requestAnimationFrame(this.onTick);
    }
  }

  handleVisibility() {
    if (document.hidden || document.body.classList.contains('game-sleeping')) {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      this.lastTs = 0;
    } else if (this.container?.isConnected && !this.isReducedMotion() && !this.rafId) {
      this.lastTs = 0;
      this.rafId = requestAnimationFrame(this.onTick);
    }
  }

  handleContextLost(event) {
    event.preventDefault();
    this.stop();
    this.failed = true;
    this.onFallback?.();
  }

  mount(container, { onFallback = null } = {}) {
    this.stop();
    this.onFallback = onFallback;
    if (!container || !this.init()) return false;

    this.container = container;
    container.innerHTML = '';
    container.appendChild(this.canvas);
    this.resize();
    this.drawFrame();

    if (typeof ResizeObserver === 'function') {
      this.resizeObs = new ResizeObserver(() => {
        this.resize();
        this.drawFrame();
      });
      this.resizeObs.observe(container);
    }
    document.addEventListener('visibilitychange', this.onVisibility);
    document.addEventListener('helios:sleep-changed', this.onVisibility);

    this.lastTs = 0;
    if (!this.isReducedMotion() && !document.hidden && !document.body.classList.contains('game-sleeping')) {
      this.rafId = requestAnimationFrame(this.onTick);
    }
    return true;
  }

  syncMotionState() {
    if (!this.container?.isConnected || !this.gl || this.failed) return;
    if (this.isReducedMotion()) {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      this.drawFrame();
    } else if (!this.rafId && !document.hidden) {
      this.lastTs = 0;
      this.rafId = requestAnimationFrame(this.onTick);
    }
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.resizeObs) {
      this.resizeObs.disconnect();
      this.resizeObs = null;
    }
    document.removeEventListener('visibilitychange', this.onVisibility);
    document.removeEventListener('helios:sleep-changed', this.onVisibility);
    this.container = null;
    this.lastTs = 0;
  }
}

const singleton = new AuroraRenderer();

export function mountAuroraShader(container, options) {
  return singleton.mount(container, options);
}

export function unmountAuroraShader() {
  singleton.stop();
}

export function syncAuroraMotion() {
  singleton.syncMotionState();
}
