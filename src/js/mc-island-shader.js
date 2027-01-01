/* Photorealistic living 3D Minecraft floating island WebGL shader for Helios Minecraft theme.
 * Exact 3D DDA voxel raytracing (Amanatides & Woo) over a 12x15x12 DataTexture:
 * - Slow meditative 360-deg turntable orbit (zero cursor jerk, zero snaps/loops)
 * - Soft feathered twilight-sunset atmosphere with drifting blocky clouds behind the island
 * - Cascading animated waterfall pouring off the edge into swirling misty vapor
 * - Moody golden-dusk RTX key light + deep indigo sky fill + crisp 1-bounce DDA shadows
 * - Real flickering warm torch casting orange glow across dusk grass, water & leaves
 * - 3D depth-sorted fireflies & rising embers orbiting both behind and in front of the island
 * - 1-voxel bottom air margin (zero bottom seam), auto-pause when hidden/unmounted.
 */

const GX = 12;
const GY = 15;
const GZ = 12;
const TEX_W = GX * GZ; // 144
const TEX_H = GY;      // 15

// Block IDs:
// 0=air, 1=grass, 2=dirt, 3=stone, 4=oak_log, 5=oak_leaves, 6=water/waterfall, 7=mossy_stone
let gridBytesCache = null;

function buildIslandGrid() {
  if (gridBytesCache) return gridBytesCache;
  const g = new Uint8Array(GX * GY * GZ);
  const set = (x, y, z, id) => {
    if (x < 0 || x >= GX || y < 0 || y >= GY || z < 0 || z >= GZ) return;
    g[x + z * GX + y * GX * GZ] = id;
  };
  const get = (x, y, z) => {
    if (x < 0 || x >= GX || y < 0 || y >= GY || z < 0 || z >= GZ) return 0;
    return g[x + z * GX + y * GX * GZ];
  };

  // Shifted +1 in Y so y=0 is pure air (eliminates bottom boundary seam!)
  // Main floating skyblock grass terrace (y = 6, organic chamfered footprint)
  for (let z = 1; z <= 9; z++) {
    for (let x = 1; x <= 9; x++) {
      const dx = x - 5;
      const dz = z - 5;
      const d = Math.hypot(dx, dz);
      if ((x === 1 || x === 9) && (z === 1 || z === 9)) continue;
      if (d > 5.05) continue;
      set(x, 6, z, 1);
      if (d <= 4.35) set(x, 5, z, (x + z) % 7 === 0 ? 7 : 2);
      if (d <= 3.35) set(x, 4, z, ((x * 3 + z * 5) % 4 === 0) ? 2 : 3);
      if (d <= 2.35) set(x, 3, z, ((x + z * 2) % 5 === 0) ? 7 : 3);
      if (d <= 1.35) set(x, 2, z, 3);
    }
  }
  // Sculpted hanging stone root clusters (lowest tip y = 1, still inside air margin y = 0!)
  set(5, 1, 5, 3);
  set(4, 2, 5, 7);
  set(5, 2, 4, 3);
  set(6, 2, 5, 3);
  set(5, 2, 6, 3);
  set(3, 4, 6, 2);
  set(7, 4, 3, 3);
  set(4, 3, 4, 7);
  set(6, 3, 6, 3);
  set(2, 5, 4, 2);
  set(8, 5, 5, 2);
  set(5, 5, 8, 2);
  set(5, 5, 2, 2);

  // Elevated grassy corner terrace (y = 7) for the oak tree
  for (let z = 2; z <= 5; z++) {
    for (let x = 2; x <= 5; x++) {
      if (x === 5 && z === 5) continue;
      if (x === 5 && z === 2) continue;
      if (x === 2 && z === 5) continue;
      set(x, 6, z, 2);
      set(x, 7, z, 1);
    }
  }
  set(3, 6, 3, 2);
  set(4, 6, 3, 2);
  set(3, 6, 4, 2);

  // Spring water pool carving all the way to the front edge (z = 9) -> animated waterfall drop!
  const pool = [
    [6, 6, 6],
    [7, 6, 6],
    [6, 6, 7],
    [7, 6, 7],
    [5, 6, 7],
    [6, 6, 8],
    [6, 6, 9],
  ];
  for (const [px, py, pz] of pool) {
    set(px, py, pz, 6);
    set(px, py - 1, pz, 7);
  }
  // Falling waterfall stream cascading off front lip (6, 5..1, 9)
  set(6, 5, 9, 6);
  set(6, 4, 9, 6);
  set(6, 3, 9, 6);
  set(6, 2, 9, 6);
  set(6, 1, 9, 6);

  // Mossy stone accents around spring lip
  set(5, 6, 6, 7);
  set(8, 6, 6, 7);
  set(7, 6, 8, 7);
  set(5, 6, 8, 7);

  // Oak tree trunk (3, 8..11, 3)
  for (let y = 8; y <= 11; y++) set(3, y, 3, 4);

  // Lush asymmetric voxel oak leaf canopy (y = 10..13)
  for (let y = 10; y <= 11; y++) {
    for (let z = 1; z <= 5; z++) {
      for (let x = 1; x <= 5; x++) {
        if (x === 3 && z === 3) continue;
        const corner = (x === 1 || x === 5) && (z === 1 || z === 5);
        if (corner && y === 11 && x === 1 && z === 1) continue;
        if (corner && y === 10 && ((x + z) % 2 === 0)) continue;
        set(x, y, z, 5);
      }
    }
  }
  for (let z = 2; z <= 4; z++) {
    for (let x = 2; x <= 4; x++) {
      set(x, 12, z, 5);
    }
  }
  set(3, 13, 3, 5);
  set(3, 13, 2, 5);
  set(2, 13, 3, 5);
  set(4, 13, 3, 5);
  set(3, 13, 4, 5);
  set(6, 10, 3, 5);
  set(5, 12, 3, 5);

  if (get(7, 6, 3) === 0) set(7, 6, 3, 1);

  const tex = new Uint8Array(TEX_W * TEX_H * 4);
  for (let y = 0; y < GY; y++) {
    for (let z = 0; z < GZ; z++) {
      for (let x = 0; x < GX; x++) {
        const tx = x + z * GX;
        const idx = (y * TEX_W + tx) * 4;
        tex[idx] = get(x, y, z);
        tex[idx + 1] = 0;
        tex[idx + 2] = 0;
        tex[idx + 3] = 255;
      }
    }
  }
  gridBytesCache = tex;
  return tex;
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
uniform sampler2D uGrid;

const float GX = 12.0;
const float GY = 15.0;
const float GZ = 12.0;
const float TEX_W = 144.0;
const float TEX_H = 15.0;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

vec3 acesTone(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

float getVoxel(vec3 cell) {
  if (cell.x < 0.0 || cell.x >= GX || cell.y < 0.0 || cell.y >= GY || cell.z < 0.0 || cell.z >= GZ) return 0.0;
  float tx = cell.x + cell.z * GX;
  vec2 uv = vec2((tx + 0.5) / TEX_W, (cell.y + 0.5) / TEX_H);
  return floor(texture2D(uGrid, uv).r * 255.0 + 0.5);
}

float isSolid(vec3 cell) {
  float id = getVoxel(cell);
  return (id > 0.5 && id != 6.0) ? 1.0 : 0.0;
}

vec2 rayBox(vec3 ro, vec3 rd, vec3 bmin, vec3 bmax) {
  vec3 inv = 1.0 / (rd + vec3(1e-7));
  vec3 t0 = (bmin - ro) * inv;
  vec3 t1 = (bmax - ro) * inv;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
}

// Moodier dusk-calibrated 16x16 Minecraft textures so the island melts naturally into dark UI
vec4 blockMaterial(float id, vec3 normal, vec2 faceUv, vec3 cell, float t) {
  vec2 px = floor(clamp(faceUv, 0.0, 0.999) * 16.0);
  float h = hash13(vec3(px, id * 7.0 + cell.x * 0.13 + cell.z * 0.17));
  float h2 = hash12(px + vec2(id * 13.7, id * 5.3));

  vec3 col = vec3(0.5);
  float rough = 0.85;

  if (id == 1.0) { // Grass block (rich deep dusk meadow green, NOT neon noon!)
    if (normal.y > 0.5) {
      vec3 g1 = vec3(0.14, 0.30, 0.08);
      vec3 g2 = vec3(0.20, 0.40, 0.11);
      vec3 g3 = vec3(0.29, 0.49, 0.15);
      col = mix(g1, g2, step(0.28, h));
      col = mix(col, g3, step(0.76, h2) * 0.82);
      rough = 0.72;
    } else if (normal.y < -0.5) {
      col = mix(vec3(0.18, 0.11, 0.065), vec3(0.28, 0.17, 0.10), h);
      rough = 0.94;
    } else {
      float lip = 13.0 - floor(hash12(vec2(px.x, 3.1)) * 2.8);
      if (px.y >= lip) {
        col = mix(vec3(0.16, 0.33, 0.09), vec3(0.30, 0.50, 0.15), h2);
        rough = 0.74;
      } else {
        vec3 d1 = vec3(0.18, 0.11, 0.065);
        vec3 d2 = vec3(0.28, 0.18, 0.11);
        vec3 pebble = vec3(0.38, 0.35, 0.31);
        col = mix(d1, d2, smoothstep(0.2, 0.8, h));
        if (h2 > 0.88) col = mix(col, pebble, 0.65);
        rough = 0.94;
      }
    }
  } else if (id == 2.0) { // Dirt
    vec3 d1 = vec3(0.16, 0.095, 0.055);
    vec3 d2 = vec3(0.27, 0.17, 0.10);
    vec3 pebble = vec3(0.36, 0.33, 0.29);
    col = mix(d1, d2, smoothstep(0.18, 0.84, h));
    if (h2 > 0.87) col = mix(col, pebble, 0.60);
    rough = 0.94;
  } else if (id == 3.0) { // Stone
    float band = sin(px.y * 0.95 + h2 * 1.4) * 0.5 + 0.5;
    vec3 s1 = vec3(0.20, 0.21, 0.24);
    vec3 s2 = vec3(0.34, 0.35, 0.38);
    vec3 s3 = vec3(0.45, 0.46, 0.48);
    col = mix(s1, s2, smoothstep(0.2, 0.8, band * 0.55 + h * 0.45));
    if (h2 > 0.85) col = s3;
    rough = 0.65;
  } else if (id == 7.0) { // Mossy stone
    vec3 s = mix(vec3(0.20, 0.22, 0.24), vec3(0.36, 0.38, 0.40), h);
    vec3 moss = mix(vec3(0.13, 0.27, 0.10), vec3(0.22, 0.39, 0.14), h2);
    float mMask = smoothstep(0.42, 0.76, hash12(floor(px * 0.5) + cell.xz * 3.1));
    col = mix(s, moss, mMask * 0.85);
    rough = mix(0.66, 0.88, mMask);
  } else if (id == 4.0) { // Oak log
    if (abs(normal.y) > 0.5) {
      float ring = length(px - 7.5);
      col = mix(vec3(0.36, 0.25, 0.14), vec3(0.52, 0.38, 0.22), smoothstep(0.0, 1.0, fract(ring * 0.38)));
      if (ring > 6.4) col = vec3(0.18, 0.12, 0.065);
      rough = 0.84;
    } else {
      float stripe = hash12(vec2(px.x, floor(px.y * 0.5)));
      col = mix(vec3(0.13, 0.085, 0.05), vec3(0.25, 0.17, 0.095), stripe * 0.7 + h * 0.3);
      rough = 0.90;
    }
  } else if (id == 5.0) { // Oak leaves
    float cluster = hash12(floor(px * 0.7) + cell.xy * 1.9);
    vec3 l1 = vec3(0.075, 0.20, 0.06);
    vec3 l2 = vec3(0.14, 0.33, 0.09);
    vec3 l3 = vec3(0.24, 0.46, 0.14);
    col = mix(l1, l2, smoothstep(0.18, 0.75, cluster * 0.65 + h * 0.35));
    col = mix(col, l3, step(0.74, h2) * 0.78);
    rough = 0.66;
  } else if (id == 6.0) { // Water & animated cascading waterfall foam
    if (abs(normal.y) > 0.5) {
      col = vec3(0.08, 0.28, 0.42) + 0.04 * sin(t * 2.1 + px.x * 0.65 + px.y * 0.5);
      rough = 0.06;
    } else {
      // Scrolling vertical falling water & white foam streaks!
      float sy = floor(mod(faceUv.y * 16.0 + t * 14.0, 16.0));
      float streak = hash12(vec2(px.x, floor(sy * 0.5) + cell.y * 5.0));
      float foam = smoothstep(0.58, 0.95, streak + 0.18 * sin(t * 4.0 + px.x * 1.4));
      col = mix(vec3(0.14, 0.42, 0.62), vec3(0.72, 0.88, 0.96), foam * 0.72);
      rough = 0.12;
    }
  }

  return vec4(col, rough);
}

float voxelAO(vec3 cell, vec3 normal, vec2 uv) {
  vec3 uAxis = abs(normal.x) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 vAxis = abs(normal.y) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 base = cell + normal;

  float su = uv.x < 0.5 ? -1.0 : 1.0;
  float sv = uv.y < 0.5 ? -1.0 : 1.0;
  float fu = abs(uv.x - 0.5) * 2.0;
  float fv = abs(uv.y - 0.5) * 2.0;

  float side1 = isSolid(base + uAxis * su);
  float side2 = isSolid(base + vAxis * sv);
  float corner = isSolid(base + uAxis * su + vAxis * sv);
  float occ = (side1 > 0.5 && side2 > 0.5) ? 1.0 : (side1 + side2 + corner) / 3.0;
  float s1 = isSolid(base - uAxis * su);
  float s2 = isSolid(base - vAxis * sv);
  float occSide = max(side1 * fu, s1 * (1.0 - fu)) * 0.40 + max(side2 * fv, s2 * (1.0 - fv)) * 0.40;
  float k = clamp(max(occ * fu * fv * 0.88, occSide), 0.0, 1.0);
  return 1.0 - k * 0.66;
}

vec4 traceVoxels(vec3 ro, vec3 rd, out vec3 hitCell, out vec3 hitNormal, out vec2 faceUv) {
  hitCell = vec3(0.0);
  hitNormal = vec3(0.0, 1.0, 0.0);
  faceUv = vec2(0.0);

  vec2 box = rayBox(ro, rd, vec3(0.0), vec3(GX, GY, GZ));
  if (box.y < max(box.x, 0.0)) return vec4(-1.0);

  float tStart = max(box.x, 0.0) + 0.0005;
  vec3 pos = ro + rd * tStart;
  vec3 cell = clamp(floor(pos), vec3(0.0), vec3(GX - 1.0, GY - 1.0, GZ - 1.0));

  vec3 stepDir = sign(rd);
  vec3 tDelta = abs(1.0 / (rd + vec3(1e-7)));
  vec3 nextB = cell + max(stepDir, vec3(0.0));
  vec3 tMax = (nextB - pos) / (rd + vec3(1e-7));
  if (abs(rd.x) < 1e-6) tMax.x = 1e9;
  if (abs(rd.y) < 1e-6) tMax.y = 1e9;
  if (abs(rd.z) < 1e-6) tMax.z = 1e9;

  vec3 n = vec3(0.0, 1.0, 0.0);
  vec3 entryP = pos;
  float eps = 0.003;
  if (entryP.x < eps) n = vec3(-1.0, 0.0, 0.0);
  else if (entryP.x > GX - eps) n = vec3(1.0, 0.0, 0.0);
  else if (entryP.y < eps) n = vec3(0.0, -1.0, 0.0);
  else if (entryP.y > GY - eps) n = vec3(0.0, 1.0, 0.0);
  else if (entryP.z < eps) n = vec3(0.0, 0.0, -1.0);
  else n = vec3(0.0, 0.0, 1.0);

  float tCur = tStart;
  for (int i = 0; i < 48; i++) {
    if (cell.x < 0.0 || cell.x >= GX || cell.y < 0.0 || cell.y >= GY || cell.z < 0.0 || cell.z >= GZ) break;
    float id = getVoxel(cell);
    if (id > 0.5) {
      vec3 hp = ro + rd * tCur;
      vec3 lp = hp - cell;
      if (abs(n.y) > 0.5) faceUv = lp.xz;
      else if (abs(n.x) > 0.5) faceUv = vec2(lp.z, lp.y);
      else faceUv = vec2(lp.x, lp.y);
      hitCell = cell;
      hitNormal = n;
      return vec4(tCur, id, 0.0, 1.0);
    }

    if (tMax.x < tMax.y) {
      if (tMax.x < tMax.z) {
        tCur = tStart + tMax.x;
        tMax.x += tDelta.x;
        cell.x += stepDir.x;
        n = vec3(-stepDir.x, 0.0, 0.0);
      } else {
        tCur = tStart + tMax.z;
        tMax.z += tDelta.z;
        cell.z += stepDir.z;
        n = vec3(0.0, 0.0, -stepDir.z);
      }
    } else {
      if (tMax.y < tMax.z) {
        tCur = tStart + tMax.y;
        tMax.y += tDelta.y;
        cell.y += stepDir.y;
        n = vec3(0.0, -stepDir.y, 0.0);
      } else {
        tCur = tStart + tMax.z;
        tMax.z += tDelta.z;
        cell.z += stepDir.z;
        n = vec3(0.0, 0.0, -stepDir.z);
      }
    }
  }
  return vec4(-1.0);
}

float traceShadow(vec3 ro, vec3 sunDir) {
  vec3 c, n;
  vec2 uv;
  vec4 sh = traceVoxels(ro, sunDir, c, n, uv);
  return (sh.w > 0.5 && sh.y != 6.0) ? 0.0 : 1.0;
}

// Cozy twilight-sunset atmosphere with slowly drifting blocky Minecraft clouds behind the island!
vec3 evalBackdrop(vec2 p, float t) {
  float gy = clamp(p.y * 0.5 + 0.5, 0.0, 1.0);
  // Deep indigo dusk zenith -> moody plum -> warm amber sunset horizon band
  vec3 zenith  = vec3(0.05, 0.08, 0.16);
  vec3 midSky  = vec3(0.14, 0.12, 0.20);
  vec3 horizon = vec3(0.46, 0.23, 0.12);
  vec3 nadir   = vec3(0.09, 0.06, 0.045);

  vec3 sky = mix(nadir, horizon, smoothstep(0.12, 0.42, gy));
  sky = mix(sky, midSky, smoothstep(0.42, 0.72, gy));
  sky = mix(sky, zenith, smoothstep(0.68, 1.0, gy));

  // Soft warm setting sun orb peeking subtly behind the horizon left-center
  vec2 sunPos = vec2(-0.42, -0.10);
  float sd = length(p - sunPos);
  sky += vec3(1.15, 0.62, 0.28) * exp(-(sd * sd) * 14.0) * 0.65;
  sky += vec3(0.85, 0.44, 0.20) * exp(-(sd * sd) * 3.2) * 0.35;

  // Faint twilight stars high in the upper sky
  vec2 sg = p * 44.0;
  vec2 si = floor(sg);
  vec2 sf = fract(sg) - 0.5;
  float sh = hash12(si);
  if (sh > 0.955 && gy > 0.56) {
    float d = length(sf - (vec2(hash12(si + 7.1), hash12(si + 13.7)) - 0.5) * 0.6);
    float tw = 0.7 + 0.3 * sin(t * (0.8 + sh) + sh * 30.0);
    sky += vec3(0.85, 0.90, 1.0) * exp(-(d * d) * 90.0) * tw * smoothstep(0.56, 0.85, gy) * 0.65;
  }

  // Drifting wide horizontal Minecraft-style sunset clouds floating softly behind the island
  if (p.y > -0.18 && p.y < 0.78) {
    vec2 cp = vec2(p.x * 1.55 + t * 0.042, (p.y - 0.24) * 7.2);
    vec2 ci = floor(cp);
    vec2 cf = fract(cp);
    float cHash = hash12(vec2(ci.x * 0.65 + floor(ci.x * 0.2), ci.y * 1.3));
    float cMask = smoothstep(0.56, 0.66, cHash) * smoothstep(0.0, 0.16, cf.y) * smoothstep(1.0, 0.84, cf.y) * smoothstep(0.0, 0.10, cf.x) * smoothstep(1.0, 0.90, cf.x);
    float rowFade = smoothstep(-0.18, 0.10, p.y) * smoothstep(0.76, 0.34, p.y);
    vec3 cloudCol = mix(vec3(0.28, 0.20, 0.28), vec3(0.84, 0.50, 0.32), smoothstep(0.42, -0.05, p.y));
    sky = mix(sky, cloudCol, cMask * rowFade * 0.20);
  }

  return sky;
}

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 p = (vUv * 2.0 - 1.0) * aspect;

  // Meditative slow 360-deg turntable orbit + gentle float bob (ZERO hover jerk, ZERO snaps!)
  float yaw = 0.68 + uTime * 0.145;
  float dist = 25.0;
  float bob = sin(uTime * 0.68) * 0.16;
  vec3 target = vec3(5.3, 6.8 + bob, 5.3);
  vec3 camPos = target + vec3(sin(yaw) * dist, 10.6 + sin(uTime * 0.28) * 0.55, cos(yaw) * dist);

  vec3 fwd = normalize(target - camPos);
  vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, fwd);
  float fov = 0.375;
  vec3 rd = normalize(fwd + (p.x * right + p.y * up) * fov);

  // Low golden sunset sun fixed in world space so shadows sweep organically as the island rotates!
  vec3 sunDir = normalize(vec3(-0.66, 0.46, 0.59));
  float flicker = 0.86 + 0.14 * sin(uTime * 7.8) + 0.08 * sin(uTime * 18.3 + 1.1);
  vec3 torchPos = vec3(7.5, 7.82, 3.5);

  vec3 backdrop = evalBackdrop(p, uTime);
  vec3 col = backdrop;
  vec3 hitCell, hitNormal;
  vec2 faceUv;
  vec4 hit = traceVoxels(camPos, rd, hitCell, hitNormal, faceUv);

  float islandT = 1e9;
  float waterfallHit = 0.0;
  if (hit.w > 0.5) {
    islandT = hit.x;
    vec3 hitPos = camPos + rd * hit.x;
    float id = hit.y;
    vec4 mat = blockMaterial(id, hitNormal, faceUv, hitCell, uTime);
    vec3 albedo = mat.rgb;
    float rough = mat.a;

    vec2 edgeD = min(faceUv, 1.0 - faceUv);
    float bevel = smoothstep(0.0, 0.06, min(edgeD.x, edgeD.y));
    vec3 shadeN = hitNormal;
    if (id == 6.0) {
      if (hitNormal.y > 0.5) {
        float wx = sin(hitPos.x * 8.5 + uTime * 2.2) * 0.05;
        float wz = cos(hitPos.z * 9.0 - uTime * 1.9) * 0.05;
        shadeN = normalize(vec3(wx, 1.0, wz));
      } else {
        waterfallHit = 1.0;
      }
    }

    float ao = voxelAO(hitCell, hitNormal, faceUv);
    float shadow = traceShadow(hitPos + hitNormal * 0.015, sunDir);

    // Rich dusk contrast: golden sunset key + readable twilight indigo fill (never crushed black!)
    float nDotL = max(dot(shadeN, sunDir), 0.0);
    float skyFill = shadeN.y * 0.5 + 0.5;
    vec3 sunLight = vec3(1.65, 0.96, 0.56) * nDotL * shadow;
    vec3 ambLight = mix(vec3(0.22, 0.16, 0.18), vec3(0.30, 0.40, 0.64), skyFill) * 0.92;

    if (id == 5.0) {
      float back = max(dot(-rd, sunDir), 0.0);
      sunLight += vec3(0.55, 0.48, 0.18) * (0.24 + 0.5 * back) * (0.45 + 0.55 * shadow);
    }

    // Real flickering warm torch casting rich amber glow onto dusk grass, pool & leaves!
    vec3 toTorch = torchPos - hitPos;
    float tDist = length(toTorch);
    vec3 tDir = toTorch / max(tDist, 0.001);
    float atten = 1.0 / (1.0 + tDist * tDist * 0.34);
    float tLit = max(dot(shadeN, tDir), 0.0);
    vec3 torchLight = vec3(2.45, 1.18, 0.36) * flicker * tLit * atten * 1.18;

    vec3 halfVec = normalize(sunDir - rd);
    float shininess = mix(108.0, 14.0, rough);
    float spec = pow(max(dot(shadeN, halfVec), 0.0), shininess) * shadow * mix(0.95, 0.10, rough);
    float fresnel = pow(max(1.0 - max(dot(shadeN, -rd), 0.0), 0.0), 3.8);
    vec3 specCol = mix(vec3(1.0, 0.78, 0.48), vec3(0.72, 0.84, 1.0), fresnel * 0.55) * spec;

    vec3 lit = albedo * (sunLight + ambLight + torchLight) * ao * (0.90 + 0.10 * bevel) + specCol;

    if (id == 6.0) {
      vec3 reflCol = mix(vec3(0.16, 0.24, 0.40), vec3(1.18, 0.70, 0.40), pow(max(dot(reflect(rd, shadeN), sunDir), 0.0), 5.0));
      lit = mix(lit, reflCol, waterfallHit > 0.5 ? 0.22 : (0.42 + 0.40 * fresnel));
      lit += torchLight * 0.45;
    }

    // Subtle aerial dusk haze around the far side of the rotating island
    float depthFog = smoothstep(22.0, 38.0, hit.x) * 0.28;
    vec3 shaded = mix(lit * uEnergy, vec3(0.32, 0.19, 0.13), depthFog);
    // Dissolve the bottom of the falling waterfall smoothly into misty sunset air!
    if (waterfallHit > 0.5 && hitPos.y < 3.9) {
      float fallFade = smoothstep(1.35, 3.85, hitPos.y);
      col = mix(backdrop, shaded, fallFade);
    } else {
      col = shaded;
    }
  }

  // Analytical tiny voxel torch stick + warm glowing flame (checked against island depth)
  vec2 torchBox = rayBox(camPos, rd, vec3(7.41, 7.0, 3.41), vec3(7.59, 7.72, 3.59));
  if (torchBox.y > max(torchBox.x, 0.0) && torchBox.x < islandT) {
    float ty = (camPos + rd * max(torchBox.x, 0.0)).y;
    col = ty > 7.56 ? vec3(2.4, 1.65, 0.65) * flicker : vec3(0.24, 0.15, 0.09);
    islandT = max(torchBox.x, 0.0);
  }

  // Volumetric soft torch flame halo
  float tToRay = dot(torchPos - camPos, rd);
  if (tToRay > 0.0 && tToRay < islandT + 0.22) {
    float fDist = length(camPos + rd * tToRay - torchPos);
    float fCore = exp(-(fDist * fDist) * 44.0);
    float fHalo = exp(-(fDist * fDist) * 2.8);
    col += (vec3(2.3, 1.5, 0.6) * fCore + vec3(1.45, 0.62, 0.18) * fHalo * 0.46) * flicker;
  }

  // Swirling soft mist cloud under the cascading waterfall drop (unclipped so no hard edge!)
  vec3 mistCenter = vec3(6.5, 1.55, 9.5);
  float mToRay = dot(mistCenter - camPos, rd);
  if (mToRay > 0.0) {
    vec3 mp = camPos + rd * mToRay - mistCenter;
    mp.y *= 1.4;
    float md = length(mp);
    float mPuff = exp(-(md * md) * 0.65) * (0.65 + 0.35 * sin(uTime * 1.9 + mp.x * 2.4));
    col += vec3(0.56, 0.62, 0.72) * mPuff * 0.28;
  }

  // 3D depth-sorted glowing fireflies & rising embers orbiting both BEHIND and IN FRONT of the island!
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    float seed = hash12(vec2(fi, 4.7));
    vec3 mPos;
    vec3 mCol;
    float lifeFade = 1.0;
    if (i < 5) {
      float life = fract(uTime * (0.26 + seed * 0.16) + fi * 0.21);
      mPos = torchPos + vec3(
        sin(uTime * 2.2 + fi * 3.1) * 0.36 * life,
        life * 2.2,
        cos(uTime * 1.8 + fi * 2.5) * 0.32 * life
      );
      mCol = vec3(2.2, 1.05, 0.32);
      lifeFade = (1.0 - life) * smoothstep(0.0, 0.12, life);
    } else {
      float ang = uTime * (0.22 + seed * 0.22) * (mod(fi, 2.0) < 0.5 ? 1.0 : -1.0) + fi * 0.9;
      float rad = 4.6 + seed * 2.8;
      float py = 4.5 + hash12(vec2(fi, 9.1)) * 6.8 + sin(uTime * 0.8 + fi * 2.1) * 0.85;
      mPos = vec3(5.3 + sin(ang) * rad, py, 5.3 + cos(ang) * rad);
      mCol = mix(vec3(1.15, 0.96, 0.42), vec3(0.75, 1.05, 0.48), seed);
      lifeFade = 0.45 + 0.55 * sin(uTime * (1.2 + seed) + fi * 3.7);
    }
    float mRayT = dot(mPos - camPos, rd);
    if (mRayT > 0.0 && mRayT < islandT) {
      float md = length(camPos + rd * mRayT - mPos);
      float glow = exp(-(md * md) * 32.0) * 0.55 + exp(-(md * md) * 240.0) * 1.1;
      col += mCol * glow * lifeFade * 0.72;
    }
  }

  // Filmic ACES tone mapping
  col = acesTone(col * 1.08);
  col = pow(max(col, vec3(0.0001)), vec3(0.95));

  // Soft organic oval portal fade dissolving the twilight sunset atmosphere seamlessly into dark dirt
  vec2 e = vUv * 2.0 - 1.0;
  float vig = 1.0 - smoothstep(0.42, 0.96, length(e * vec2(0.98, 1.06)));
  float edgeX = smoothstep(0.0, 0.14, vUv.x) * smoothstep(0.0, 0.14, 1.0 - vUv.x);
  float edgeY = smoothstep(0.0, 0.12, vUv.y) * smoothstep(0.0, 0.12, 1.0 - vUv.y);
  float alpha = clamp(vig * edgeX * edgeY, 0.0, 1.0);
  // Keep any solid island block pixel opaque even near the edge
  if (hit.w > 0.5) {
    alpha = max(alpha, smoothstep(0.0, 0.06, edgeX * edgeY));
  }
  col *= alpha;

  // Static subtle anti-banding dither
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
    console.error('Helios MC island shader compile failed:', gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

class McIslandRenderer {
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
    this.simTime = 0.0;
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
    canvas.className = 'bh-shader-canvas mc-island-canvas';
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
      console.error('Helios MC island shader link failed:', gl.getProgramInfoLog(program));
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
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, TEX_W, TEX_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, buildIslandGrid());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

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
      grid: gl.getUniformLocation(program, 'uGrid'),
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
    const cssW = Math.max(260, rect.width || 660);
    const cssH = Math.max(200, rect.height || 400);
    const effDpr = Math.max(1.25, Math.min(window.devicePixelRatio || 1, 1.5));
    let w = Math.round(cssW * effDpr);
    let h = Math.round(cssH * effDpr);
    const maxW = 1120;
    if (w > maxW) {
      const s = maxW / w;
      w = maxW;
      h = Math.max(180, Math.round(h * s));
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
    gl.uniform1i(this.uniforms.grid, 0);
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
    const targetSpeed = launching ? 1.75 : running ? 1.25 : 1.0;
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

const singleton = new McIslandRenderer();

export function mountMcIslandShader(container, options) {
  return singleton.mount(container, options);
}

export function unmountMcIslandShader() {
  singleton.stop();
}

export function syncMcIslandMotion() {
  singleton.syncMotionState();
}
