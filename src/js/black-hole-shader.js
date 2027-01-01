/* Photorealistic real-time Schwarzschild black hole WebGL shader for Helios Launch view.
 * Tuned for Interstellar-style gravitational lensing: razor-thin silver-to-gold photon ring
 * hugging a clean dark charcoal circular shadow, narrow wispy front plasma band crossing the
 * lower third of the shadow, warm amber lower lensed crescent arc underneath, sweeping ~12 deg
 * diagonally tilted outer wings with turbulent ice-white / steel-blue / smoky rust-bronze
 * filaments dissolving organically into #08080a with zero box edges.
 */

const NOISE_SIZE = 512;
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

function periodicFbm(u, v, basePeriod, octaves, seed, ridged = false) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    let n = periodicValueNoise(u, v, period, seed + i * 37);
    if (ridged) {
      n = 1 - Math.abs(n * 2 - 1);
      n = n * n;
    }
    sum += n * amp;
    norm += amp;
    amp *= 0.55;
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
      // R: crisp multi-scale turbulent billow clouds (6 octaves)
      const r = periodicFbm(u, v, 8, 6, 17, false);
      // G: razor-fine ridged filament wisps
      const g = periodicFbm(u, v, 10, 5, 103, true);
      // B: domain-warp & cool/warm dust lane selector
      const b = periodicFbm(u + 0.41, v + 0.23, 6, 5, 223, false);
      // A: ultra-fine micro-grain & plasma sparks
      const a = periodicFbm(u + 0.13, v + 0.67, 16, 4, 353, true);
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

const float TAU = 6.28318530718;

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

// Turbulent stormy cosmic cloud & filament sampling in orbital polar coordinates.
// Balanced ~3.5:1 azimuthal:radial aspect ratio (NOT concentric grooves!) with strong
// domain warping so plasma forms billowy smoky wisps, dark dust knots, and bright knots.
// Integer angular multipliers guarantee 100% seamless wrapping at phi = -PI/+PI.
vec4 samplePlasma(float uAng, float r, float t) {
  float spiral = r * 0.22;
  float spin = t * 0.048;

  // Smooth dual-phase flow crossfade: A wraps at cycA=0 (where w=0, so 100% B),
  // B wraps at cycA=0.5 (where w=1, so 100% A). C1-continuous cosine blend = zero snap ever!
  float cycA = fract(t * 0.014);
  float cycB = fract(t * 0.014 + 0.5);
  float w = 0.5 - 0.5 * cos(TAU * cycA);
  float shear = 1.25 / pow(max(r, 1.4), 1.15);

  // Broad turbulent cloud field for dramatic billowing domain warp
  vec2 wCoordA = vec2(uAng * 2.0 + spiral * 0.45 - spin * 0.68 - (cycA - 0.5) * shear * 0.45, r * 0.26);
  vec2 wCoordB = vec2(uAng * 2.0 + spiral * 0.45 - spin * 0.68 - (cycB - 0.5) * shear * 0.45 + 0.47, r * 0.26 + 0.31);
  vec4 warpField = mix(texture2D(uNoise, wCoordB), texture2D(uNoise, wCoordA), w);
  vec2 warp = (warpField.rb - 0.5) * vec2(0.16, 0.66);

  // Mid-scale silky swirling cloud arms (sweeping long orbital filaments)
  vec2 mUvA = vec2(uAng * 3.0 + spiral - spin - (cycA - 0.5) * shear, r * 0.52) + warp;
  vec2 mUvB = vec2(uAng * 3.0 + spiral - spin - (cycB - 0.5) * shear + 0.53, r * 0.52 + 0.19) + warp;
  vec4 mid = mix(texture2D(uNoise, mUvB), texture2D(uNoise, mUvA), w);

  // Second turbulence octave for chunky rust-brown dust knots & swirling eddies
  vec2 warp2 = (mid.bg - 0.5) * vec2(0.11, 0.42);
  vec2 fUvA = vec2(uAng * 6.0 + spiral * 1.45 - spin * 1.32 - (cycA - 0.5) * shear * 1.2, r * 1.05) + warp * 0.72 + warp2;
  vec2 fUvB = vec2(uAng * 6.0 + spiral * 1.45 - spin * 1.32 - (cycB - 0.5) * shear * 1.2 + 0.37, r * 1.05 + 0.41) + warp * 0.72 + warp2;
  vec4 fine = mix(texture2D(uNoise, fUvB), texture2D(uNoise, fUvA), w);

  // Fine frothy cosmic dust & wispy white vapor detail
  vec2 sUvA = vec2(uAng * 11.0 + spiral * 1.85 - spin * 1.58 - (cycA - 0.5) * shear * 1.35, r * 1.92) + warp2 * 0.62;
  vec2 sUvB = vec2(uAng * 11.0 + spiral * 1.85 - spin * 1.58 - (cycB - 0.5) * shear * 1.35 + 0.29, r * 1.92 + 0.61) + warp2 * 0.62;
  vec4 micro = mix(texture2D(uNoise, sUvB), texture2D(uNoise, sUvA), w);

  float cloud = mix(warpField.r, mid.r, 0.62);
  float filament = mix(mid.g, fine.r, 0.52) * 0.58 + mix(fine.g, micro.a, 0.5) * 0.42;
  float dust = mix(warpField.b, mid.b, 0.55) * 0.65 + fine.b * 0.35;
  float grit = mix(fine.r, micro.g, 0.55);
  return vec4(cloud, filament, dust, grit);
}

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 p = (vUv * 2.0 - 1.0) * aspect;

  // Exact Schwarzschild framing matching reference:
  // ~35-38% shadow diameter, wide sweeping wings dissolving completely before canvas edges.
  float camDist = 26.2;
  float elev = 0.305;
  float yaw = 0.04;
  float roll = -0.215; // ~12.3 deg CCW: left wing down-left, right wing swept up-right

  float ce = cos(elev);
  float se = sin(elev);
  float cy = cos(yaw);
  float sy = sin(yaw);

  vec3 ro = vec3(camDist * ce * sy, camDist * se, camDist * ce * cy);
  vec3 fwd = normalize(-ro);
  vec3 worldUp = vec3(0.0, 1.0, 0.0);
  vec3 right0 = normalize(cross(fwd, worldUp));
  vec3 up0 = cross(right0, fwd);

  float cr = cos(roll);
  float sr = sin(roll);
  vec3 camRight = right0 * cr - up0 * sr;
  vec3 camUp = up0 * cr + right0 * sr;

  // Slight horizontal stretch perspective matching reference ~16:9 wide frame
  float tanHalfFov = 0.285;
  vec3 rd = normalize(fwd + (p.x * camRight + p.y * camUp) * tanHalfFov);

  vec3 h = cross(ro, rd);
  float b = length(h);
  float h2 = dot(h, h);

  vec3 pos = ro;
  vec3 dir = rd;

  vec3 accum = vec3(0.0);
  float transmittance = 1.0;
  bool hitHorizon = false;
  float photonGlow = 0.0;
  float prevY = pos.y;
  int eqCrossings = 0;

  // Angular radius of the black hole shadow for normalized screen-space shading coordinates
  float rShadowAng = 2.597 / camDist;
  float sxNorm = dot(rd, camRight) / rShadowAng;
  float syNorm = dot(rd, camUp) / rShadowAng;

  // Inner plasma bridges gently from r = 1.60 -> bright core around r = 2.6 -> feathered wings r = 11.8
  const float rIn = 1.60;
  const float rOut = 11.8;

  // EXACT Schwarzschild null geodesic raymarching (Velocity Verlet, UNNORMALIZED velocity
  // so Binet equation u'' + u = 1.5 u^2 holds exactly -> b_crit = 2.5975 to < 0.03 px!).
  for (int i = 0; i < 128; i++) {
    float r2 = dot(pos, pos);
    float r = sqrt(r2);

    if (r < 1.005) {
      hitHorizon = true;
      break;
    }
    if (r > 29.5 && dot(pos, dir) > 0.0) {
      break;
    }

    // Slim crisp waist near photon sphere, lush billowy smoky clouds out in the diagonal wings
    float mr0 = length(pos.xz);
    float flare0 = pow(max(mr0 - 1.58, 0.0001), 1.25);
    float halfH = 0.028 + 0.042 * flare0;
    float inDiskZone = (mr0 > rIn * 0.85 && mr0 < rOut && abs(pos.y) < halfH * 2.4) ? 1.0 : 0.0;

    float vLen = max(length(dir), 1.0);
    float dt = clamp(0.055 * (r - 0.62), 0.025, 0.42) / vLen;
    if (inDiskZone > 0.5) {
      dt = min(dt, 0.13 / vLen);
    }
    float ds = dt * vLen;

    float pD = (r - 1.52) / 0.52;
    photonGlow += exp(-(pD * pD)) * ds * 0.046;

    float invR5 = 1.0 / (r2 * r2 * r);
    vec3 acc = pos * (-1.5 * h2 * invR5);
    vec3 vMid = dir + acc * (0.5 * dt);
    vec3 nextPos = pos + vMid * dt;
    float r2n = dot(nextPos, nextPos);
    float rn = sqrt(r2n);
    vec3 accNext = nextPos * (-1.5 * h2 / (r2n * r2n * rn));
    vec3 nextDir = vMid + accNext * (0.5 * dt); // UNNORMALIZED! Exact GR invariant!

    vec3 midPos = 0.5 * (pos + nextPos);
    float mr = length(midPos.xz);
    bool crossedEq = (prevY * nextPos.y) <= 0.0;
    if (crossedEq) eqCrossings += 1;

    float flare = pow(max(mr - 1.58, 0.0001), 1.25);
    float hSlab = 0.028 + 0.042 * flare;

    if (mr > rIn * 0.88 && mr < rOut && (abs(midPos.y) < hSlab * 2.3 || crossedEq)) {
      float uAng = atan(midPos.z, midPos.x) / TAU;
      vec4 tex = samplePlasma(uAng, mr, uTime);

      // Billowy vertical cloud displacement for rich 3D stormy nebula volume
      float billowAmp = smoothstep(2.4, 7.8, mr) * hSlab * 0.9;
      float yWarp = (tex.r - 0.5) * billowAmp;
      float vy = abs(midPos.y - yWarp) / max(hSlab, 0.024);
      float vProfile = exp(-(vy * vy) * 2.05);

      if (vProfile > 0.015) {
        float rNorm = clamp((mr - rIn) / (rOut - rIn), 0.0, 1.0);
        float wingAsym = 1.0 + 0.14 * clamp(midPos.x / max(mr, 1.0), -1.0, 1.0);
        float innerEdge = smoothstep(rIn * 0.92, rIn + 0.40, mr);
        float outerTail = exp(-pow(max(rNorm / wingAsym, 0.0001), 1.45) * 2.25) * (1.0 - smoothstep(0.76, 1.0, rNorm));

        // High-contrast stormy clouds: bright billowing vapor ribbons + dark smoky dust voids
        float cloudPeak = smoothstep(0.28, 0.86, tex.r * 0.60 + tex.g * 0.60);
        float wispDetail = smoothstep(0.18, 0.88, tex.a * 0.64 + tex.g * 0.48);
        float voidCarve = smoothstep(0.22, 0.80, tex.r * 0.70 + tex.g * 0.50);

        // Luminous swirling core tightly hugging r = 2.4 - 5.2 (matching reference!)
        float coreRing = exp(-pow(max(abs(mr - 2.65) / 1.45, 0.0001), 1.48));
        float midRing = exp(-pow(max(abs(mr - 4.75) / 2.55, 0.0001), 1.6));

        float density = innerEdge * outerTail * vProfile * voidCarve * (0.28 + 1.32 * cloudPeak) * (0.44 + 0.86 * wispDetail);
        density *= (0.46 + 1.22 * coreRing + 0.56 * midRing);

        // Translucent front band so the razor-thin golden photon ring & warm lower arc shine through
        float isFront = smoothstep(0.4, 2.2, midPos.z);
        density *= mix(1.0, 0.58, isFront * smoothstep(3.8, 1.85, mr));

        // Relativistic beaming matching screenshot: bright ice-white top-left & front-right core
        vec3 tangent = normalize(vec3(-midPos.z, 0.0, midPos.x));
        float doppler = dot(tangent, -normalize(dir));
        float beam = 0.88 + 0.28 * doppler;

        // Reference high-contrast stormy bicolor palette:
        vec3 cWhiteHot = vec3(1.24, 1.30, 1.38);
        vec3 cIceBlue  = vec3(0.42, 0.64, 0.78);
        vec3 cSteelDim = vec3(0.14, 0.22, 0.28);
        vec3 cBronze   = vec3(0.66, 0.41, 0.24);
        vec3 cEspresso = vec3(0.14, 0.08, 0.05);

        float heat = clamp(coreRing * 0.84 + cloudPeak * 0.74 - rNorm * 0.62, 0.0, 1.0);
        float dustMask = smoothstep(0.30, 0.74, tex.b * 0.86 + (1.0 - cloudPeak) * 0.40);
        float outerCool = smoothstep(0.36, 0.86, rNorm);

        vec3 coolCol = mix(cSteelDim, cIceBlue, smoothstep(0.10, 0.62, wispDetail));
        coolCol = mix(coolCol, cWhiteHot, smoothstep(0.42, 0.92, heat));

        vec3 warmDust = mix(cEspresso, cBronze, smoothstep(0.14, 0.80, tex.a * 0.62 + wispDetail * 0.38));
        vec3 col = mix(coolCol, warmDust, dustMask * (0.40 + 0.54 * smoothstep(0.04, 0.38, rNorm)));
        col = mix(col, mix(cSteelDim, cEspresso, dustMask * 0.66), outerCool * 0.46);

        // Crisp white-hot spines on peak billowing ridges near the inner spiral core
        col = mix(col, cWhiteHot * 1.15, smoothstep(0.60, 0.94, cloudPeak) * (0.38 + 0.62 * coreRing) * (1.0 - rNorm * 0.76));

        // Distinct warm amber-peach lower lensed crescent arc (now using normalized syNorm!)
        float lowerRear = smoothstep(0.15, -0.78, syNorm) * smoothstep(-0.4, 1.8, -midPos.z);
        vec3 amberGlow = vec3(1.30, 0.80, 0.46);
        col = mix(col, col * amberGlow + vec3(0.24, 0.13, 0.05) * density, clamp(lowerRear * 0.85, 0.0, 0.9));

        float absorb = density * ds * (0.88 + 0.72 * dustMask);
        vec3 emission = col * density * beam * ds * (2.95 + 1.15 * coreRing) * uEnergy;

        accum += transmittance * emission;
        transmittance *= exp(-absorb * 0.54);

        if (transmittance < 0.02) {
          break;
        }
      }
    }

    prevY = nextPos.y;
    pos = nextPos;
    dir = nextDir;
  }

  // Exact critical shadow boundary matches Schwarzschild null geodesic capture for r_s = 1.0
  float bCrit = 2.597;
  float shadowMask = 1.0 - smoothstep(bCrit - 0.022, bCrit + 0.016, b);
  vec3 shadowCol = vec3(0.068, 0.070, 0.076); // Matte deep charcoal inside photon ring

  if (hitHorizon || shadowMask > 0.0) {
    float blendH = max(hitHorizon ? 1.0 : 0.0, shadowMask);
    accum += transmittance * shadowCol * blendH;
  }

  // Razor-thin continuous photon ring hugging exact boundary of the shadow circle (0 px gap!)
  float ringDist = abs(b - bCrit);
  float rCore = ringDist / 0.012;
  float rHalo = ringDist / 0.052;
  float ringCore = exp(-(rCore * rCore));
  float ringHalo = exp(-(rHalo * rHalo)) * 0.18;

  // Properly normalized angular vertical coordinate: +1 top silver-white, -1 bottom warm pale gold!
  float bottomFactor = smoothstep(0.18, -0.88, syNorm);
  vec3 ringColor = mix(vec3(0.95, 0.97, 1.02), vec3(1.06, 0.78, 0.48), bottomFactor * 0.92);
  float ringOpacity = mix(0.88, 0.62, bottomFactor) * (0.58 + 0.42 * transmittance);
  accum += ringColor * (ringCore * 0.92 + ringHalo * 0.46) * ringOpacity * uEnergy;

  // Unmistakable warm amber-cream secondary lensed crescent wrapping tightly under the bottom of the ring
  float subArcD = (b - (bCrit + 0.24)) / 0.23;
  float subArc = exp(-(subArcD * subArcD)) * smoothstep(-0.34, -0.96, syNorm) * exp(-(sxNorm * sxNorm) * 1.2);
  float subAngle = atan(syNorm, sxNorm) / TAU;
  float subTexA = texture2D(uNoise, vec2(subAngle * 4.0 - uTime * 0.03, b * 1.45)).g;
  float subTexB = texture2D(uNoise, vec2(subAngle * 8.0 - uTime * 0.048, b * 2.25 + 0.37)).r;
  float subStrands = 0.45 + 0.72 * mix(subTexA, subTexB, 0.42);
  accum += vec3(1.04, 0.68, 0.38) * subArc * subStrands * 0.58 * (0.48 + 0.52 * transmittance) * uEnergy;

  // Soft volumetric scatter halo immediately outside the photon sphere
  accum += mix(vec3(0.72, 0.82, 0.92), vec3(0.94, 0.64, 0.38), bottomFactor * 0.76) * photonGlow * 0.20 * (1.0 - shadowMask * 0.82);

  // Filmic ACES tone mapping + rich deep cinema contrast
  vec3 col = acesTone(accum * 1.12);
  col = pow(max(col, vec3(0.0001)), vec3(0.96));

  // Soft outer safety feather so diagonal wings vanish seamlessly with zero edge cutoff
  float sideFade = smoothstep(0.0, 0.125, vUv.x) * smoothstep(0.0, 0.125, 1.0 - vUv.x);
  float topBotFade = smoothstep(0.0, 0.105, vUv.y) * smoothstep(0.0, 0.105, 1.0 - vUv.y);
  float fade = sideFade * topBotFade;
  col *= fade;

  // Static anti-banding film grain dither (no time shimmer)
  float dither = (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
  col = max(vec3(0.0), col + dither);

  // Clean premultiplied alpha so dark smoky dust blends seamlessly into Helios #08080a
  float lumaMax = max(col.r, max(col.g, col.b));
  float alpha = clamp(max(shadowMask * fade * 0.98, lumaMax * 1.25), 0.0, 1.0);

  gl_FragColor = vec4(col, alpha);
}
`;

function compileShader(gl, type, source) {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn('Helios black hole shader compile failed:', gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

class BlackHoleRenderer {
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
    this.simTime = 11.4;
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
    canvas.className = 'bh-shader-canvas';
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
      console.warn('Helios black hole shader link failed:', gl.getProgramInfoLog(program));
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
    const bytes = getNoiseBytes();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, NOISE_SIZE, NOISE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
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
    // Slight supersampling keeps the razor-thin photon ring crisp even on 100% 1080p displays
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
    const targetSpeed = launching ? 1.75 : running ? 1.3 : 1.0;
    const targetEnergy = launching ? 1.12 : running ? 1.05 : 1.0;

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

const singleton = new BlackHoleRenderer();

export function mountBlackHoleShader(container, options) {
  return singleton.mount(container, options);
}

export function unmountBlackHoleShader() {
  singleton.stop();
}

export function syncBlackHoleMotion() {
  singleton.syncMotionState();
}
