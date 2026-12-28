import {deriveSpecialUnitCombatProfile, SPECIAL_UNIT_RUNTIME_CAPS} from './特殊战备契约.mjs';

const PROFILE = deriveSpecialUnitCombatProfile();
const LIMITS = PROFILE.residualFire;
const TAU = Math.PI * 2;
const DEFAULT_FLAME_ATLAS_URL = '/public/assets/vfx-flamethrower/napalm_flame_atlas.png';
const DEFAULT_SMOKE_ATLAS_BASE = '/public/assets/vfx-explosion';

function capacity(value, limit) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('火焰池容量须为非负整数');
  return Math.min(value, limit);
}

// 视图与行对象只创建一次。槽位会被复用，跨帧留证须自行复制标量。
export function createResidualFirePool({maxPatches = LIMITS.maxGlobalPatches, maxPerUnit = LIMITS.maxPatchesPerUnit} = {}) {
  const size = capacity(maxPatches, LIMITS.maxGlobalPatches);
  const perUnit = capacity(maxPerUnit, LIMITS.maxPatchesPerUnit);
  const columns = {
    x: new Float64Array(size), y: new Float64Array(size), z: new Float64Array(size),
    radiusM: new Float64Array(size), remainingSec: new Float64Array(size), durationSec: new Float64Array(size),
    dps: new Float64Array(size), slowFactor: new Float64Array(size),
    ownerUnitId: new Int32Array(size), active: new Uint8Array(size),
  };
  const patches = Object.freeze(Array.from({length: size}, (_, i) => {
    const row = {};
    for (const [key, column] of Object.entries(columns)) {
      Object.defineProperty(row, key, {enumerable: true, get: () => column[i]});
    }
    return Object.freeze(row);
  }));
  const sequence = new Float64Array(size);
  let count = 0, cursor = 0, serial = 0;
  const view = Object.freeze({patches, get activeCount() { return count; }});

  function spawnPatch({x, y = 0, z, radiusM = LIMITS.radiusM, durationSec = LIMITS.durationSec,
    dps = LIMITS.dps, slowFactor = LIMITS.slowFactor, ownerUnitId}) {
    if (!size || !perUnit || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) ||
        !Number.isInteger(ownerUnitId) || ownerUnitId <= 0 || ownerUnitId > 0x7fffffff ||
        !Number.isFinite(radiusM) || radiusM <= 0 || !Number.isFinite(durationSec) || durationSec <= 0 ||
        !Number.isFinite(dps) || dps < 0 || !Number.isFinite(slowFactor) || slowFactor < 0 || slowFactor > 1) return -1;
    let free = -1, oldest = -1, owned = 0, firstOwned = -1;
    for (let j = 0; j < size; j++) {
      const i = (cursor + j) % size;
      if (!columns.active[i]) {
        if (free < 0) free = i;
        continue;
      }
      if (oldest < 0 || sequence[i] < sequence[oldest]) oldest = i;
      if (columns.ownerUnitId[i] !== ownerUnitId) continue;
      owned++;
      if (firstOwned < 0 || sequence[i] < sequence[firstOwned]) firstOwned = i;
    }
    const slot = owned >= perUnit ? firstOwned : free >= 0 ? free : oldest;
    if (slot < 0) return -1;
    if (!columns.active[slot]) count++;
    columns.active[slot] = 1;
    columns.ownerUnitId[slot] = ownerUnitId;
    columns.x[slot] = x;
    columns.y[slot] = y;
    columns.z[slot] = z;
    columns.radiusM[slot] = radiusM;
    columns.remainingSec[slot] = columns.durationSec[slot] = durationSec;
    columns.dps[slot] = dps;
    columns.slowFactor[slot] = slowFactor;
    sequence[slot] = ++serial;
    cursor = (slot + 1) % size;
    return slot;
  }

  // 先用步初视图结算伤害，再推进一次寿命，表现层不推进共享池。
  function step(dt) {
    if (count && Number.isFinite(dt) && dt > 0) {
      for (let i = 0; i < size; i++) {
        if (!columns.active[i]) continue;
        if ((columns.remainingSec[i] -= dt) > 1e-9) continue;
        columns.remainingSec[i] = columns.active[i] = 0;
        count--;
      }
    }
    return view;
  }

  function clear() {
    columns.active.fill(0);
    columns.remainingSec.fill(0);
    count = cursor = serial = 0;
  }
  return Object.freeze({spawnPatch, step, clear, view, get activeCount() { return count; }});
}

// 同步 64×64 兜底体积 DataTexture（兼容无 DOM Node 单元测试及首帧异步加载前平滑退化）
function createFallbackAtlases(THREE) {
  const sz = 64;
  const flameData = new Uint8Array(sz * sz * 4);
  const normData = new Uint8Array(sz * sz * 4);
  const heatData = new Uint8Array(sz * sz * 4);
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      // 单格 8x8 缩略兜底，映射到格内局部坐标 [-1, 1]
      const lx = ((x % 8) + 0.5) / 8 * 2 - 1;
      const ly = ((y % 8) + 0.5) / 8 * 2 - 1;
      const r = Math.hypot(lx, ly);
      const a = Math.max(0, Math.min(1, (0.9 - r) * 1.65));
      const h = Math.max(0, Math.min(1, (0.78 - r) * 1.6));
      const idx = (y * sz + x) * 4;
      flameData[idx] = Math.round(h * 255);
      flameData[idx + 1] = Math.round(Math.max(0, Math.min(1, (r - 0.35) * 1.4)) * 255);
      flameData[idx + 2] = 168;
      flameData[idx + 3] = Math.round(a * 255);

      const nz = Math.sqrt(Math.max(0.08, 1 - Math.min(0.92, lx * lx + ly * ly)));
      normData[idx] = Math.round((lx * 0.5 + 0.5) * 255);
      normData[idx + 1] = Math.round((ly * 0.5 + 0.5) * 255);
      normData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normData[idx + 3] = Math.round(a * 255);

      heatData[idx] = Math.round(h * 255);
      heatData[idx + 1] = Math.round(Math.max(0.15, a * 0.85) * 255);
      heatData[idx + 2] = 160;
      heatData[idx + 3] = 255;
    }
  }
  const makeTex = (buf) => {
    const tex = new THREE.DataTexture(buf, sz, sz, THREE.RGBAFormat);
    tex.flipY = true;
    tex.colorSpace = THREE.NoColorSpace;
    tex.premultiplyAlpha = false;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  };
  return {
    flameTex: makeTex(flameData),
    smokeNormTex: makeTex(normData),
    smokeHeatTex: makeTex(heatData),
  };
}

const NOISE_GLSL = /* glsl */`
float flHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float flNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(flHash(i), flHash(i + vec2(1.0, 0.0)), u.x),
    mix(flHash(i + vec2(0.0, 1.0)), flHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float flFbm(vec2 p) {
  float v = 0.0, a = 0.54;
  for (int k = 0; k < 3; k++) {
    v += a * flNoise(p);
    p = p * 2.07 + vec2(13.7, 7.3);
    a *= 0.48;
  }
  return v;
}
`;

// 面向相机的体积火焰广告牌：支持沿真实 3D 射流切线做屏幕空间精准对齐（kind=0/2）或世界竖直/自由旋转（kind=1/3）
const FLAME_VERT = /* glsl */`
attribute vec4 aMeta;
varying vec2 vLocalUv;
varying vec3 vColor;
varying vec4 vMeta;
varying float vFlipX;
void main() {
  vColor = instanceColor;
  vMeta = aMeta;
  vFlipX = fract(aMeta.y * 17.31) > 0.5 ? -1.0 : 1.0;
  vLocalUv = vec2(vFlipX > 0.0 ? uv.x : (1.0 - uv.x), uv.y);

  vec3 worldCenter = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float sx = length(instanceMatrix[0].xyz);
  float sy = length(instanceMatrix[1].xyz);
  float rot = atan(instanceMatrix[0].z, instanceMatrix[0].x);
  vec3 worldDir = instanceMatrix[2].xyz;

  vec3 camRight = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
  vec3 camUp = normalize(vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]));

  float c = cos(rot), s = sin(rot);
  vec2 lp = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
  vec3 wp;
  // kind 0（高压射流火舌）与 kind 2（抛物线飞溅火滴）：将图集 +Y 火舌朝向精准对齐 3D 速度切线在屏幕上的投影
  if (aMeta.z < 0.5 || (aMeta.z > 1.5 && aMeta.z < 2.5)) {
    vec2 viewTan = (viewMatrix * vec4(worldDir, 0.0)).xy;
    float tLen = length(viewTan);
    vec2 sUp = tLen > 0.02 ? (viewTan / tLen) : vec2(0.0, 1.0);
    vec2 sRight = vec2(sUp.y, -sUp.x);
    vec2 aligned = sRight * (lp.x * sx) + sUp * (lp.y * sy);
    wp = worldCenter + camRight * aligned.x + camUp * aligned.y;
  } else {
    wp = worldCenter + camRight * (lp.x * sx) + camUp * (lp.y * sy);
  }
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

// 离线烘焙 8×8 体积凝固汽油火焰图集着色器（双帧插值 + 物理黑体 900K-4200K + 外缘未燃凝油黑烟反差）
const FLAME_FRAG = /* glsl */`
uniform float uTime;
uniform sampler2D uFlameAtlasTex;
varying vec2 vLocalUv;
varying vec3 vColor;
varying vec4 vMeta;
varying float vFlipX;

vec2 computeAtlasUV(float frameIdx, vec2 localUv) {
  float f = mod(floor(frameIdx + 0.5), 64.0);
  if (f < 0.0) f += 64.0;
  float col = mod(f, 8.0);
  float row = floor(f / 8.0);
  return vec2((col + localUv.x) / 8.0, ((7.0 - row) + localUv.y) / 8.0);
}

// 真实凝固汽油黑体色温阶梯（暗红炭焰 -> 浓烈深橙 -> 炽亮琥珀黄 -> 白炽压射核心）
vec3 napalmBlackbody(float h, float whiteHot) {
  vec3 cDeepRed = vec3(0.34, 0.024, 0.005);
  vec3 cCrimson = vec3(0.86, 0.13, 0.012);
  vec3 cOrange  = vec3(1.06, 0.40, 0.028);
  vec3 cGold    = vec3(1.14, 0.78, 0.15);
  vec3 cWhite   = vec3(1.18, 1.06, 0.72);
  vec3 col = mix(cDeepRed, cCrimson, smoothstep(0.04, 0.28, h));
  col = mix(col, cOrange, smoothstep(0.26, 0.56, h));
  col = mix(col, cGold, smoothstep(0.54, 0.82, h));
  col = mix(col, cWhite, smoothstep(0.74, 0.96, h) * (0.20 + 0.80 * whiteHot));
  return col;
}

void main() {
  float kind = vMeta.z;

  // kind=2：高热飞溅燃烧凝油火滴（水滴状拉长炽亮核心 + 暗橙尾迹）
  if (kind > 1.5 && kind < 2.5) {
    vec2 p = vLocalUv * 2.0 - 1.0;
    float taper = mix(1.55, 0.78, smoothstep(-0.85, 0.65, p.y));
    float r = length(vec2(p.x * taper, p.y));
    if (r > 0.96) discard;
    float core = smoothstep(0.92, 0.16, r);
    vec3 col = napalmBlackbody(clamp(core * 1.15, 0.0, 1.0), vColor.b) * clamp(vColor.r, 0.5, 1.15);
    gl_FragColor = vec4(min(vec3(1.18), col), core * 0.94);
    return;
  }

  // 双帧平滑混合采样离线烘焙 8×8 体积火焰序列帧（64 帧无缝循环）
  float fFloat = mod(vMeta.x, 64.0);
  if (fFloat < 0.0) fFloat += 64.0;
  float f0 = floor(fFloat);
  float f1 = mod(f0 + 1.0, 64.0);
  float fBlend = fract(fFloat);

  vec4 s0 = texture2D(uFlameAtlasTex, computeAtlasUV(f0, vLocalUv));
  vec4 s1 = texture2D(uFlameAtlasTex, computeAtlasUV(f1, vLocalUv));
  vec4 samp = mix(s0, s1, fBlend);

  float rawHeat = samp.r;
  float sootMask = samp.g;
  float wispy = samp.b;
  float volAlpha = samp.a;
  if (volAlpha < 0.025) discard;

  // kind=3：喷口前段稀薄未燃燃料白灰雾气（还原实拍 M9-7 枪口高压液柱外层淡淡气雾）
  if (kind > 2.5) {
    float erodeFade = smoothstep(0.24, 0.86, wispy + (1.0 - vMeta.w) * 0.35);
    float alpha = volAlpha * erodeFade * clamp(vColor.r * 0.24, 0.0, 0.26);
    if (alpha < 0.015) discard;
    vec3 vaporCol = mix(vec3(0.42, 0.40, 0.37), vec3(0.86, 0.72, 0.48), clamp(rawHeat * 1.2, 0.0, 1.0));
    gl_FragColor = vec4(vaporCol, alpha);
    return;
  }

  // 边缘拉丝撕裂溶解（vMeta.w 越高，越呈现末段破碎舔舐火舌）
  float cut = clamp(vMeta.w, 0.0, 0.85) * 0.72;
  float erode = smoothstep(cut - 0.14, cut + 0.16, wispy);
  float alpha = volAlpha * erode;
  if (alpha < 0.035) discard;

  float tempBias = clamp(vColor.g, 0.06, 1.08);
  float whiteHot = clamp(vColor.b, 0.0, 1.0);
  // 中心热丝 + 局部热度共同驱动物理黑体色温
  float h = clamp(rawHeat * (0.76 + 0.56 * tempBias) + (wispy - 0.5) * 0.18 + whiteHot * 0.16, 0.0, 1.0);
  vec3 fireCol = napalmBlackbody(h, whiteHot);

  // 关键写实特征：未燃凝油外缘黑烟丝带（压暗火焰边缘局部冷区，彻底告别均匀糖果橙）
  float sootAmt = clamp(sootMask * (1.0 - whiteHot * 0.85) * (kind > 0.5 ? 0.62 : 0.46), 0.0, 0.72);
  vec3 sootRibbon = vec3(0.045, 0.018, 0.010);
  vec3 col = mix(fireCol, sootRibbon, sootAmt * smoothstep(0.66, 0.14, h));

  col *= clamp(vColor.r, 0.36, 1.12);
  float outAlpha = clamp(alpha * (0.82 + 0.16 * smoothstep(0.28, 0.78, h)), 0.0, 0.96);
  gl_FragColor = vec4(min(vec3(1.18), col), outAlpha);
}
`;

// 面向相机的 8×8 体积黑油滚烟与爆燃火球广告牌（复用 Scavenger 离线烘焙 56 步光线步进法线/热度/厚度双图集）
const SMOKE_VERT = /* glsl */`
attribute vec4 aMeta;
varying vec2 vLocalUv;
varying vec3 vColor;
varying vec4 vMeta;
varying float vRot;
varying float vFlipX;
varying vec3 vCamRight;
varying vec3 vCamUp;
varying vec3 vCamFwd;
void main() {
  vColor = instanceColor;
  vMeta = aMeta;
  vFlipX = fract(aMeta.y * 19.37) > 0.5 ? -1.0 : 1.0;
  vLocalUv = vec2(vFlipX > 0.0 ? uv.x : (1.0 - uv.x), uv.y);

  vec3 worldCenter = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float sx = length(instanceMatrix[0].xyz);
  float sy = length(instanceMatrix[1].xyz);
  vRot = atan(instanceMatrix[0].z, instanceMatrix[0].x);

  vCamRight = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
  vCamUp = normalize(vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]));
  vCamFwd = normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]));

  float c = cos(vRot), s = sin(vRot);
  vec2 rp = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
  vec3 wp = worldCenter + vCamRight * (rp.x * sx) + vCamUp * (rp.y * sy);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const SMOKE_FRAG = /* glsl */`
uniform vec3 uSunDir;
uniform sampler2D uSmokeNormalAlphaTex;
uniform sampler2D uSmokeHeatThickTex;
varying vec2 vLocalUv;
varying vec3 vColor;
varying vec4 vMeta;
varying float vRot;
varying float vFlipX;
varying vec3 vCamRight;
varying vec3 vCamUp;
varying vec3 vCamFwd;

vec2 computeAtlasUV(float frameIdx, vec2 localUv) {
  float f = clamp(floor(frameIdx + 0.5), 0.0, 63.0);
  float col = mod(f, 8.0);
  float row = floor(f / 8.0);
  return vec2((col + localUv.x) / 8.0, ((7.0 - row) + localUv.y) / 8.0);
}

vec3 smokeFireBlackbody(float t) {
  vec3 emberRed = vec3(0.82, 0.10, 0.012);
  vec3 hotOrange = vec3(1.10, 0.42, 0.032);
  vec3 brightGold = vec3(1.18, 0.84, 0.22);
  vec3 c1 = mix(emberRed, hotOrange, smoothstep(0.0, 0.56, t));
  return mix(c1, brightGold, smoothstep(0.54, 1.0, t));
}

void main() {
  float age = clamp(vMeta.x, 0.0, 1.0);
  float seed = vMeta.y;
  float kind = vMeta.z;
  float heatGain = vMeta.w;

  // 双帧平滑采样离线烘焙 8×8 体积云双图集
  float startFrame = (kind > 1.5) ? (22.0 + fract(seed * 5.17) * 10.0) : (fract(seed * 3.71) * 6.0);
  float frameSpan = (kind > 1.5) ? 32.0 : ((kind > 0.5) ? 44.0 : 54.0);
  float frameF = clamp(startFrame + age * frameSpan, 0.0, 63.0);
  float f0 = floor(frameF);
  float f1 = min(63.0, f0 + 1.0);
  float fBlend = fract(frameF);

  vec2 uv0 = computeAtlasUV(f0, vLocalUv);
  vec2 uv1 = computeAtlasUV(f1, vLocalUv);

  vec4 na = mix(texture2D(uSmokeNormalAlphaTex, uv0), texture2D(uSmokeNormalAlphaTex, uv1), fBlend);
  vec4 ht = mix(texture2D(uSmokeHeatThickTex, uv0), texture2D(uSmokeHeatThickTex, uv1), fBlend);

  float volAlpha = na.a;
  if (volAlpha < 0.02) discard;

  float heat = ht.r;
  float thick = ht.g;
  float erode = ht.b;

  // 年龄加权有机溶解，彻底消除方形硬边与生硬淡出
  float erodeStart = (kind > 1.5) ? 0.34 : 0.48;
  float cut = smoothstep(erodeStart, 0.98, age) * 0.86;
  float erodeW = smoothstep(erodeStart, erodeStart + 0.15, age);
  float erodeFade = mix(1.0, smoothstep(cut - 0.14, cut + 0.14, erode), erodeW);

  // 切线空间 3D 体积法线旋转与镜像校正 -> 世界空间真实主太阳方向受光
  vec3 nTan = na.rgb * 2.0 - 1.0;
  nTan.x *= vFlipX;
  float c = cos(vRot), s = sin(vRot);
  vec2 nRotXY = vec2(nTan.x * c - nTan.y * s, nTan.x * s + nTan.y * c);
  vec3 nWorld = normalize(vCamRight * nRotXY.x + vCamUp * nRotXY.y + vCamFwd * max(0.14, nTan.z));

  vec3 sunDir = length(uSunDir) > 1e-4 ? normalize(uSunDir) : vec3(-0.48, 0.82, 0.31);
  float wrapNdl = clamp(dot(nWorld, sunDir) * 0.54 + 0.46, 0.0, 1.0);
  float skyLit = clamp(nWorld.y * 0.42 + 0.58, 0.24, 1.0);
  float selfShadow = mix(1.06, 0.56, thick * (1.0 - wrapNdl * 0.68));
  vec3 sunTint = mix(vec3(0.72, 0.74, 0.80), vec3(1.12, 1.05, 0.96), wrapNdl);
  float lightFactor = (0.30 * skyLit + 0.70 * wrapNdl) * selfShadow;

  // 凹陷缝隙透光因子（模拟浓黑菜花烟团底部/缝隙被内部火焰照亮的真实体积散射）
  float creviceTrans = mix(0.16, 1.0, pow(max(0.0, 1.0 - thick), 1.55));
  vec3 col;
  float alpha;

  if (kind > 0.5 && kind < 1.5) {
    // kind=1：远端撞击与殉爆“黑烟包火核”滚腾菜花爆燃球（对标实拍 M9-7 落点升腾火球）
    vec3 sootDark = vec3(0.016, 0.014, 0.014);
    vec3 sootWarm = vec3(0.085, 0.072, 0.062);
    vec3 smokeCol = mix(sootDark, sootWarm, clamp(wrapNdl * 0.62 + (1.0 - thick) * 0.38, 0.0, 1.0)) * sunTint * lightFactor;
    float coolThr = mix(0.10, 0.82, clamp(age * 1.15, 0.0, 1.0));
    float fireMask = clamp(smoothstep(coolThr, 0.96, heat + (1.0 - age) * 0.26) * creviceTrans * heatGain, 0.0, 1.0);
    float tempNorm = clamp((heat * 0.86 + (1.0 - age) * 0.30 - 0.10) * creviceTrans, 0.0, 1.0);
    smokeCol += vec3(0.62, 0.20, 0.03) * (1.0 - age * 0.85) * creviceTrans * 0.55 * heatGain;
    vec3 fireCol = smokeFireBlackbody(tempNorm) * fireMask;
    col = mix(smokeCol, fireCol, clamp(fireMask * 1.15, 0.0, 1.0));
    float ageFade = smoothstep(0.0, 0.06, age) * (1.0 - smoothstep(0.68, 1.0, age));
    alpha = clamp(volAlpha * erodeFade * ageFade * 0.94, 0.0, 0.94);
  } else if (kind > 1.5) {
    // kind=2：滞留低空深炭灰战区烟霭（体积菜花形态 + 轻柔透明不挡兵线）
    vec3 darkAsh = vec3(0.048, 0.045, 0.043);
    vec3 litAsh = vec3(0.165, 0.156, 0.146);
    col = mix(darkAsh, litAsh, clamp(wrapNdl * 0.58 + (1.0 - thick) * 0.42, 0.0, 1.0)) * sunTint * lightFactor;
    if (heatGain > 0.01) {
      float underGlow = smoothstep(0.28, -0.75, vLocalUv.y * 2.0 - 1.0) * creviceTrans * heatGain;
      col += vec3(0.75, 0.24, 0.03) * underGlow * 0.55;
    }
    float env = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.55, 1.0, age));
    alpha = clamp(volAlpha * erodeFade * env * clamp(vColor.b, 0.12, 0.52), 0.0, 0.52);
  } else {
    // kind=0：真实凝固汽油富油燃烧的浓重哑光漆黑/深炭菜花油烟柱 + 底部明火映红缝隙散射
    vec3 jetBlack = vec3(0.015, 0.014, 0.015);
    vec3 charcoalLit = vec3(0.118, 0.108, 0.098);
    col = mix(jetBlack, charcoalLit, clamp(age * 0.34 + (1.0 - thick) * 0.30 + wrapNdl * 0.36, 0.0, 1.0)) * sunTint * lightFactor;
    if (heatGain > 0.01) {
      float underMask = smoothstep(0.32, -0.82, vLocalUv.y * 2.0 - 1.0);
      float warmScatter = (0.35 + 0.65 * underMask) * creviceTrans * heatGain;
      col += vec3(0.88, 0.28, 0.03) * warmScatter * 0.72;
    }
    float ageFade = smoothstep(0.0, 0.08, age) * (1.0 - smoothstep(0.58, 1.0, age));
    alpha = clamp(volAlpha * erodeFade * ageFade * 0.90, 0.0, 0.90);
  }

  if (alpha < 0.02) discard;
  gl_FragColor = vec4(min(vec3(1.18), col), alpha);
}
`;

const DECAL_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vColor;
varying float vSeed;
void main() {
  vUv = uv;
  vColor = instanceColor;
  vec3 worldCenter = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vSeed = fract(dot(worldCenter.xz, vec2(0.137, 0.271)));
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const DECAL_FRAG = /* glsl */`
uniform float uTime;
varying vec2 vUv;
varying vec3 vColor;
varying float vSeed;
${NOISE_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  float edgeNoise = flFbm(vec2(cos(ang), sin(ang)) * 2.2 + vec2(vSeed * 17.0, vSeed * 9.0));
  float patchMask = smoothstep(0.88, 0.44, r + (edgeNoise - 0.5) * 0.62);
  if (patchMask < 0.03) discard;
  float cracks = flFbm(p * 3.1 + vec2(vSeed * 11.0, uTime * 0.75));
  float crackRidge = 1.0 - abs(cracks * 2.0 - 1.0);
  float ember = smoothstep(0.56, 0.88, crackRidge) * smoothstep(0.88, 0.14, r);
  float flicker = 0.78 + 0.22 * sin(uTime * 10.0 + vSeed * 31.0 + cracks * 7.0);
  // vColor.g > 0.35 为贴地暖橙火光映射；否则 vColor.r 驱动残火余烬强度（0=深焦炭黑，1=炽红龟裂）
  float isGlow = step(0.35, vColor.g);
  float emberPower = clamp(vColor.r * 5.0, 0.0, 1.0);
  vec3 charBase = mix(vec3(0.012, 0.010, 0.009), vec3(0.032, 0.025, 0.020), edgeNoise);
  vec3 emberCol = mix(vec3(0.86, 0.14, 0.01), vec3(1.16, 0.52, 0.04), smoothstep(0.68, 0.94, crackRidge)) * flicker;
  vec3 scorchCol = mix(charBase, emberCol, ember * emberPower);
  vec3 glowCol = vec3(vColor.r, vColor.g * 0.72, 0.03) * smoothstep(0.92, 0.08, r) * (0.72 + 0.28 * edgeNoise);
  vec3 col = mix(scorchCol, glowCol, isGlow);
  float alpha = mix(patchMask * (0.86 + 0.12 * ember * emberPower), patchMask * 0.24, isGlow);
  gl_FragColor = vec4(min(vec3(1.18), col), alpha);
}
`;

// 严格锁定 3 批 InstancedMesh（离线烘焙体积火龙 / 离线烘焙 8×8 菜花黑油烟与火球 / 残油焦痕与火光地映）
export function createFlamethrowerVfxSystem({THREE, scene, maxStreams = 12, maxPatches = LIMITS.maxGlobalPatches,
  sampleTerrainY = null, residualPool = null, flameAtlasUrl = DEFAULT_FLAME_ATLAS_URL,
  smokeAtlasBaseUrl = DEFAULT_SMOKE_ATLAS_BASE}) {
  const streamCount = capacity(maxStreams, 12);
  const patchCount = capacity(maxPatches, LIMITS.maxGlobalPatches);
  const pulses = SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField;
  const jetSteps = 44;
  const vaporSteps = 4;
  const impactFireSteps = 6;
  const smokeSteps = 16;
  const dropletSteps = 12;
  const streams = Array.from({length: streamCount}, () => ({
    active: false, x: 0, y: 0, z: 0, yaw: 0, range: 0, spread: 0, age: 0,
    hasNozzles: false, lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0,
  }));
  const bursts = Array.from({length: pulses}, () => ({x: 0, y: 0, z: 0, r: 0, age: 1}));
  let nextBurst = 0, time = 0, disposed = false;
  const matrix = new THREE.Matrix4(), color = new THREE.Color();
  const uTime = {value: 0};
  const uSunDir = {value: new THREE.Vector3(-0.48, 0.82, 0.31).normalize()};

  const fallbacks = createFallbackAtlases(THREE);
  const loadedTextures = [];
  const uFlameAtlasTex = {value: fallbacks.flameTex};
  const uSmokeNormalAlphaTex = {value: fallbacks.smokeNormTex};
  const uSmokeHeatThickTex = {value: fallbacks.smokeHeatTex};

  // 浏览器环境异步升级为离线烘焙 1024×1024 8×8 体积图集（无 DOM 单元测试静默使用同步 DataTexture 兜底）
  if (typeof window !== 'undefined' && typeof Image !== 'undefined' && THREE?.TextureLoader) {
    const loader = new THREE.TextureLoader();
    const bindAtlas = (url, targetUniform) => {
      loader.load(
        url,
        (tex) => {
          if (disposed) {
            tex.dispose();
            return;
          }
          tex.flipY = true;
          tex.colorSpace = THREE.NoColorSpace;
          tex.premultiplyAlpha = false;
          tex.generateMipmaps = false;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.needsUpdate = true;
          loadedTextures.push(tex);
          targetUniform.value = tex;
        },
        undefined,
        () => { /* 加载失败保持同步兜底纹理 */ },
      );
    };
    bindAtlas(flameAtlasUrl, uFlameAtlasTex);
    bindAtlas(`${smokeAtlasBaseUrl}/smoke_vol_normal_alpha.png`, uSmokeNormalAlphaTex);
    bindAtlas(`${smokeAtlasBaseUrl}/smoke_vol_heat_thick.png`, uSmokeHeatThickTex);
  }

  function makeBatch(name, geometry, material, limit, renderOrder, withMeta = false) {
    const cap = Math.max(1, limit);
    let metaArr = null, metaAttr = null;
    if (withMeta) {
      metaArr = new Float32Array(cap * 4);
      metaAttr = new THREE.InstancedBufferAttribute(metaArr, 4);
      metaAttr.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('aMeta', metaAttr);
    }
    const mesh = new THREE.InstancedMesh(geometry, material, cap);
    mesh.name = name;
    mesh.frustumCulled = mesh.visible = false;
    mesh.renderOrder = renderOrder;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, color);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    return {mesh, metaArr, metaAttr};
  }

  const flameMat = new THREE.ShaderMaterial({
    uniforms: {uTime, uFlameAtlasTex},
    vertexShader: FLAME_VERT,
    fragmentShader: FLAME_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
  const smokeMat = new THREE.ShaderMaterial({
    uniforms: {uSunDir, uSmokeNormalAlphaTex, uSmokeHeatThickTex},
    vertexShader: SMOKE_VERT,
    fragmentShader: SMOKE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
  const decalMat = new THREE.ShaderMaterial({
    uniforms: {uTime},
    vertexShader: DECAL_VERT,
    fragmentShader: DECAL_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });

  const maxBurnTargets = 48;
  const maxHazePuffs = 96;
  const hazeX = new Float64Array(maxHazePuffs), hazeY = new Float64Array(maxHazePuffs), hazeZ = new Float64Array(maxHazePuffs);
  const hazeVx = new Float32Array(maxHazePuffs), hazeVz = new Float32Array(maxHazePuffs);
  const hazeAge = new Float32Array(maxHazePuffs), hazeDur = new Float32Array(maxHazePuffs);
  const hazeR0 = new Float32Array(maxHazePuffs), hazeR1 = new Float32Array(maxHazePuffs), hazeGlow = new Float32Array(maxHazePuffs);
  let hazeCursor = 0;
  let burnXs = null, burnYs = null, burnZs = null, burnKinds = null, burnCount = 0;
  let avoidMechX = 1e9, avoidMechZ = 1e9;

  const flameCap = streamCount * (jetSteps + vaporSteps + impactFireSteps + dropletSteps + 2) * 2 + patchCount * 10 + pulses * 10 + maxBurnTargets * 3;
  const smokeCap = streamCount * (smokeSteps + impactFireSteps + 4) * 2 + patchCount * 7 + pulses * 16 + maxBurnTargets + maxHazePuffs;
  const decalCap = patchCount + streamCount * 4 + pulses;

  const flameBatch = makeBatch('ZY04-凝油火龙', new THREE.PlaneGeometry(2, 2), flameMat, flameCap, 4, true);
  const smokeBatch = makeBatch('ZY04-黑油滚烟', new THREE.PlaneGeometry(2, 2), smokeMat, smokeCap, 5, true);
  const decalBatch = makeBatch('ZY04-残油焦痕', new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), decalMat, decalCap, 1, false);
  const flameMesh = flameBatch.mesh;
  const smokeMesh = smokeBatch.mesh;
  const decalMesh = decalBatch.mesh;
  const meshes = [flameMesh, smokeMesh, decalMesh];

  function putFlame(x, y, z, w, h, rot, r, g, b, framePhase, seed, kind, erodeBias, dirX = 0, dirY = 1, dirZ = 0) {
    const idx = flameMesh.count;
    if (idx >= flameMesh.instanceMatrix.count) return;
    const c = Math.cos(rot), s = Math.sin(rot);
    matrix.set(c * w, 0, dirX, x, 0, h, dirY, y, s * w, 0, dirZ, z, 0, 0, 0, 1);
    color.setRGB(Math.min(1.18, Math.max(0, r)), Math.min(1.18, Math.max(0, g)), Math.min(1.18, Math.max(0, b)));
    flameMesh.setMatrixAt(idx, matrix);
    flameMesh.setColorAt(idx, color);
    const base = idx * 4;
    flameBatch.metaArr[base] = framePhase;
    flameBatch.metaArr[base + 1] = seed;
    flameBatch.metaArr[base + 2] = kind;
    flameBatch.metaArr[base + 3] = erodeBias;
    flameMesh.count = idx + 1;
  }

  function putSmoke(x, y, z, w, h, rot, r, g, b, ageNorm, seed, kind, heatGain) {
    const idx = smokeMesh.count;
    if (idx >= smokeMesh.instanceMatrix.count) return;
    const c = Math.cos(rot), s = Math.sin(rot);
    matrix.set(c * w, 0, 0, x, 0, h, 0, y, s * w, 0, 1, z, 0, 0, 0, 1);
    color.setRGB(Math.min(1.18, Math.max(0, r)), Math.min(1.18, Math.max(0, g)), Math.min(1.18, Math.max(0, b)));
    smokeMesh.setMatrixAt(idx, matrix);
    smokeMesh.setColorAt(idx, color);
    const base = idx * 4;
    smokeBatch.metaArr[base] = ageNorm;
    smokeBatch.metaArr[base + 1] = seed;
    smokeBatch.metaArr[base + 2] = kind;
    smokeBatch.metaArr[base + 3] = heatGain;
    smokeMesh.count = idx + 1;
  }

  function putDecal(mesh, x, y, z, rx, rz, yaw, r, g, b) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    matrix.set(c * rx, 0, s * rz, x, 0, 1, 0, y, -s * rx, 0, c * rz, z, 0, 0, 0, 1);
    color.setRGB(Math.min(1.18, Math.max(0, r)), Math.min(1.18, Math.max(0, g)), Math.min(1.18, Math.max(0, b)));
    mesh.setMatrixAt(mesh.count, matrix);
    mesh.setColorAt(mesh.count++, color);
  }

  function setSunDirection(vec3) {
    if (!vec3) return;
    const x = Number(vec3.x), y = Number(vec3.y), z = Number(vec3.z);
    if (!Number.isFinite(x + y + z)) return;
    const len = Math.hypot(x, y, z);
    if (len > 1e-5) uSunDir.value.set(x / len, y / len, z / len);
  }

  function setStream(slot, x, y, z, yawRad, rangeM = PROFILE.flamethrower.rangeM,
    halfAngle = PROFILE.flamethrower.coneHalfAngleRad, nozzles = null) {
    const stream = streams[slot];
    if (disposed || !stream || !Number.isFinite(x + y + z + yawRad + rangeM + halfAngle) || rangeM <= 0) return false;
    if (!stream.active) stream.age = 0;
    stream.active = true;
    stream.x = x;
    stream.y = y;
    stream.z = z;
    stream.yaw = yawRad;
    stream.range = rangeM;
    stream.spread = halfAngle;
    if (Array.isArray(nozzles) && nozzles.length >= 2 && Number.isFinite(nozzles[0]?.x + nozzles[1]?.x)) {
      stream.hasNozzles = true;
      stream.lx = nozzles[0].x;
      stream.ly = nozzles[0].y;
      stream.lz = nozzles[0].z;
      stream.rx = nozzles[1].x;
      stream.ry = nozzles[1].y;
      stream.rz = nozzles[1].z;
    } else {
      stream.hasNozzles = false;
    }
    return true;
  }

  function stopStream(slot) {
    if (streams[slot]) streams[slot].active = false;
  }

  function triggerCookOffFx(x, y, z, radiusM) {
    if (disposed || !Number.isFinite(x + y + z + radiusM) || radiusM <= 0) return;
    const burst = bursts[nextBurst];
    nextBurst = (nextBurst + 1) % pulses;
    burst.x = x;
    burst.y = y;
    burst.z = z;
    burst.r = radiusM;
    burst.age = 0;
  }

  function emitHazePuff(x, y, z, radiusM = 2.4, durationSec = 8.5, glow = 0.26) {
    if (disposed || !Number.isFinite(x + y + z + radiusM + durationSec) || radiusM <= 0 || durationSec <= 0) return;
    const i = hazeCursor;
    hazeCursor = (hazeCursor + 1) % maxHazePuffs;
    const seed = Math.sin(x * 1.31 + z * 2.17 + i * 0.73);
    hazeX[i] = x;
    hazeY[i] = y;
    hazeZ[i] = z;
    hazeVx[i] = 0.42 + seed * 0.24;
    hazeVz[i] = 0.28 + Math.cos(x * 0.91 - z * 1.43) * 0.22;
    hazeAge[i] = 0;
    hazeDur[i] = durationSec;
    hazeR0[i] = Math.max(0.8, radiusM * 0.72);
    hazeR1[i] = Math.max(hazeR0[i] + 0.6, radiusM * 2.15);
    hazeGlow[i] = Math.max(0, Math.min(1, glow));
  }

  function clearHaze() {
    hazeDur.fill(0);
    hazeAge.fill(0);
    burnCount = 0;
  }

  function setBurningTargets(xs, ys, zs, kinds, count, avoidX = 1e9, avoidZ = 1e9) {
    burnXs = xs;
    burnYs = ys;
    burnZs = zs;
    burnKinds = kinds;
    burnCount = Math.min(maxBurnTargets, Math.max(0, count | 0));
    avoidMechX = Number.isFinite(avoidX) ? avoidX : 1e9;
    avoidMechZ = Number.isFinite(avoidZ) ? avoidZ : 1e9;
  }

  function ground(x, z, fallback) {
    const h = sampleTerrainY?.(x, z);
    return Number.isFinite(h) ? h : fallback;
  }

  function drawNapalmJet(stream, side) {
    const yaw = stream.yaw, sin = Math.sin(yaw), cos = Math.cos(yaw);
    const nozzleOffset = PROFILE.halfWidthM * 0.75;
    const ox = stream.hasNozzles ? (side < 0 ? stream.lx : stream.rx) : (stream.x + side * cos * nozzleOffset);
    const oz = stream.hasNozzles ? (side < 0 ? stream.lz : stream.rz) : (stream.z - side * sin * nozzleOffset);
    const oy = stream.hasNozzles ? (side < 0 ? stream.ly : stream.ry) : stream.y;
    const front = Math.min(1, stream.age * 4.2);
    const speedPhase = time * 18.0 + side * 2.1;

    // 1) 喷口高压引燃白炽火芯 + 贴地暖橙火光映射
    putFlame(ox + sin * 0.38, oy, oz + cos * 0.38, 0.36, 0.72, 0, 1.12, 1.04, 0.98,
      time * 42.0 + side * 13.0, 0.17 + side * 0.11, 0, 0.04, sin, 0.05, cos);
    const gMidX = ox + sin * (stream.range * 0.50 * front);
    const gMidZ = oz + cos * (stream.range * 0.50 * front);
    putDecal(decalMesh, gMidX, ground(gMidX, gMidZ, oy - 2.6) + 0.08, gMidZ, 3.0 + front * 2.8, 4.4 + front * 5.0, yaw, 0.98, 0.42, 0.04);
    const gTipX = ox + sin * (stream.range * 0.88 * front);
    const gTipZ = oz + cos * (stream.range * 0.88 * front);
    putDecal(decalMesh, gTipX, ground(gTipX, gTipZ, oy - 2.6) + 0.08, gTipZ, 4.2 * front, 4.6 * front, yaw, 1.06, 0.42, 0.03);

    // 2) 喷口前 26% 稀薄未燃燃料气雾（对标实拍 M9-7 枪口白灰高压气雾）
    for (let v = 0; v < vaporSteps; v++) {
      const u = ((v + ((time * 9.0 + (side > 0 ? 0.3 : 0.0)) % 1)) / vaporSteps);
      const t = 0.03 + u * 0.24;
      if (t > front) continue;
      const d = t * stream.range;
      const vx = ox + sin * d;
      const vz = oz + cos * d;
      const vy = oy + 0.35 * t - 1.2 * t * t;
      const rad = 0.44 + u * 0.62;
      putFlame(vx, vy, vz, rad, rad * 1.15, u * 1.2, 0.85 * (1 - u * 0.65), 0.5, 0.0,
        time * 24.0 + v * 15.3, (v * 0.23 + side * 0.19) % 1, 3, 0.28 + u * 0.35);
    }

    // 3) 真实 M9-7 凝固汽油高压液柱 -> 剪切火龙（前段收紧如白炽液柱，中后段在气动剪切与重力下舒展并拉出锯齿火舌）
    for (let i = 0; i < jetSteps; i++) {
      const flowShift = ((i + (time * 28.0) % 1) / jetSteps);
      const t = Math.min(1, flowShift);
      if (t > front) continue;
      const sway = Math.sin(speedPhase - t * 11.5 + side * 1.7) * (0.04 + 0.68 * t * t);
      const lateralAngle = side * stream.spread * (0.02 + 0.22 * t * t) + sway * 0.046;
      const a = yaw + lateralAngle;
      const sa = Math.sin(a), ca = Math.cos(a);
      const d = 0.20 + t * stream.range;
      const px = ox + sa * d;
      const pz = oz + ca * d;
      const gy = ground(px, pz, oy - 2.8);
      // 真实加压液流弹道：前段近水平疾射，中后段受重力平滑下坠并在落点卷扬上冲
      const ballisticY = oy + 0.45 * t - 3.65 * t * t;
      const splashLift = t > 0.62 ? (t - 0.62) * 3.1 * (0.45 + 0.55 * Math.sin(speedPhase * 1.1 - i * 0.8)) : 0;
      const py = Math.max(gy + 0.42 + splashLift, ballisticY);

      // 切线方向（驱动烘焙火舌严格顺着高压液流方向舔舐拉丝）
      const dyDt = (py <= gy + 0.52 && t > 0.58) ? (0.48 + (t - 0.58) * 1.1) : (0.45 - 7.3 * t) / Math.max(4.0, stream.range);
      const tLen = Math.hypot(sa, dyDt, ca);
      const dirX = sa / tLen, dirY = dyDt / tLen, dirZ = ca / tLen;

      // 关键比例重塑：前 30% 极窄紧绷白炽液柱，30-70% 湍流剪切加粗，70-100% 落点爆燃舒张
      const rodWidth = t < 0.30
        ? (0.28 + t * 1.05)
        : (0.595 + (t - 0.30) * 1.45 + (t > 0.68 ? (t - 0.68) * 2.25 : 0));
      const pulse = 0.88 + 0.20 * Math.sin(speedPhase * 1.25 - i * 0.77);
      const w = rodWidth * pulse;
      const h = rodWidth * pulse * (t < 0.40 ? 2.15 : (1.72 - (t - 0.40) * 0.52));

      const cr = 1.12 - t * 0.20;
      const cg = Math.max(0.16, 1.04 * Math.pow(1 - t, 1.05));
      // 前 34% 保持高亮白炽液柱芯，后段迅速过渡到浓橙-深红剪切焰
      const cb = Math.max(0.0, 0.98 * Math.pow(Math.max(0, 1 - t * 2.85), 1.45));
      const framePhase = time * 34.0 - t * 28.0 + i * 3.7 + (side > 0 ? 19.0 : 0.0);
      const seed = ((i * 0.6180339 + (side > 0 ? 0.37 : 0.11)) % 1);
      const erodeBias = t < 0.25 ? 0.04 : (0.08 + (t - 0.25) * 0.42);
      putFlame(px, py, pz, w, h, Math.sin(speedPhase * 0.18 + i) * 0.14, cr, cg, cb,
        framePhase, seed, 0, erodeBias, dirX, dirY, dirZ);
    }

    // 4) 远端撞击翻涌火球（烘焙体积火焰 + 烘焙 8×8“黑烟包火核”菜花爆燃团双层耦合，还原实拍 M9-7 落点烈焰升腾）
    if (front > 0.40) {
      for (let k = 0; k < impactFireSteps; k++) {
        const u = (k + (time * 2.6 + (side > 0 ? 0.5 : 0.0)) % 1) / impactFireSteps;
        const spreadA = yaw + side * stream.spread * 0.26 + (k - 2.5) * 0.13;
        const dist = stream.range * (0.68 + u * 0.30) * front;
        const fx = ox + Math.sin(spreadA) * dist;
        const fz = oz + Math.cos(spreadA) * dist;
        const gy = ground(fx, fz, oy - 2.8);
        const fy = gy + 0.85 + Math.pow(u, 0.85) * 3.2;
        const rad = (1.35 + u * 1.95) * (1 - u * 0.24);
        const seed = ((k * 0.317 + (side > 0 ? 0.53 : 0.17)) % 1);
        putFlame(fx, fy, fz, rad * 1.05, rad * 1.32, Math.sin(time * 2.0 + k * 1.9) * 0.22,
          1.02 - u * 0.28, 0.54 * (1 - u * 0.62), 0.0, time * 26.0 + k * 11.0, seed, 1, 0.14 + u * 0.45);
        // 同步在火球外缘叠入黑烟包火核菜花体积云，形成真实橙红缝隙+浓黑烟瓣
        const md2 = (fx - avoidMechX) * (fx - avoidMechX) + (fz - avoidMechZ) * (fz - avoidMechZ);
        if (md2 >= 30.25) {
          putSmoke(fx + u * 0.6, fy + 0.75 + u * 1.1, fz + u * 0.4, rad * 1.18, rad * 1.12,
            time * 0.4 + k * 1.4, 0.9, 0.3, 0.05, Math.min(0.88, 0.08 + u * 0.74), seed, 1, 1.08 * (1 - u * 0.45));
        }
      }
    }

    // 5) 浓重哑光漆黑/深炭菜花油烟柱（离线烘焙 8×8 体积法线太阳受光 + 底部火光缝隙散射，机甲 5.5m 避让）
    for (let s = 0; s < smokeSteps; s++) {
      const u = ((s + ((time * 1.85 + (side > 0 ? 0.5 : 0.0)) % 1)) / smokeSteps);
      const t = 0.48 + u * 0.52;
      if (t > front + 0.08) continue;
      const a = yaw + side * stream.spread * (0.16 + 0.26 * t) + Math.sin(time * 1.7 + s * 1.6) * 0.09;
      const d = t * stream.range + u * 3.8;
      const sx = ox + Math.sin(a) * d + u * 2.2 + Math.cos(time * 0.9 + s) * 0.55 * u;
      const sz = oz + Math.cos(a) * d + u * 1.5 + Math.sin(time * 0.9 + s) * 0.55 * u;
      const md2 = (sx - avoidMechX) * (sx - avoidMechX) + (sz - avoidMechZ) * (sz - avoidMechZ);
      if (md2 < 30.25) continue;
      const gy = ground(sx, sz, oy - 2.8);
      const sy = gy + 2.2 + Math.pow(u, 1.02) * 10.6;
      const rad = 1.45 + u * 3.45;
      const underGlow = Math.max(0, 1 - u * 1.38);
      const seed = ((s * 0.413 + (side > 0 ? 0.61 : 0.23)) % 1);
      putSmoke(sx, sy, sz, rad, rad * 0.98, time * 0.38 + s * 1.9, 0.9, 0.28, 0.04, u, seed, 0, underGlow * 1.15);
    }

    // 6) 脱离主射流下坠的燃烧凝固汽油液滴/飞溅火团（对标实拍 M9-7 液流下缘滴落火球）
    for (let e = 0; e < dropletSteps; e++) {
      const u = ((e * 0.31 + time * 1.75) % 1);
      const t = 0.24 + u * 0.74;
      if (t > front) continue;
      const a = yaw + side * (stream.spread * 0.16 + (e % 3 - 1) * 0.12);
      const sa = Math.sin(a), ca = Math.cos(a);
      const d = t * stream.range;
      const ex = ox + sa * d + Math.sin(time * 5.0 + e * 2.3) * 0.65 * u;
      const ez = oz + ca * d + Math.cos(time * 4.6 + e * 1.9) * 0.65 * u;
      const gy = ground(ex, ez, oy - 2.8);
      // 抛物线坠落轨迹
      const arcY = oy + 0.55 * t - 4.4 * t * t + Math.sin(u * Math.PI) * 1.25 * (1 - u * 0.45);
      const ey = Math.max(gy + 0.28, arcY);
      const sz = 0.16 + 0.15 * (1 - u * 0.6);
      putFlame(ex, ey, ez, sz, sz * 2.1, 0, 1.12, 0.90 * (1 - u * 0.35), 0.62 * (1 - u),
        0, (e * 0.17) % 1, 2, 0.0, sa * 0.5, -0.82, ca * 0.5);
    }
  }

  function drawResidualPatch(p, index) {
    const lifeRatio = Math.min(1, p.remainingSec / Math.max(0.01, p.durationSec));
    const radius = p.radiusM * Math.min(1, lifeRatio * 4.5);
    const gy = ground(p.x, p.z, p.y);
    const flameFade = Math.min(1, Math.max(0, (lifeRatio - 0.14) / 0.28));
    const emberLevel = Math.min(1, lifeRatio / 0.42);
    // 1) 焦黑碳化底盘 + 鲜明炽红余烬龟裂
    putDecal(decalMesh, p.x, gy + 0.06, p.z, radius * 1.28, radius * 1.18, index * 1.37, 0.22 * emberLevel, 0.05, 0.02);

    // 2) 不规则连片油火床 + 烘焙体积火舌
    if (flameFade > 0.05) {
      const bedFlick = 0.88 + 0.18 * Math.sin(time * 9.5 + index * 1.9);
      putFlame(p.x, gy + radius * 0.26 * flameFade, p.z, radius * 0.90 * bedFlick, radius * 0.58 * flameFade,
        Math.sin(time + index) * 0.12, 0.95, 0.38, 0.0, time * 24.0 + index * 9.3, (index * 0.37) % 1, 1, 0.16);
      for (let j = 0; j < 5; j++) {
        const seedA = Math.sin(index * 12.7 + j * 4.31) * 0.5 + 0.5;
        const seedB = Math.cos(index * 7.13 + j * 9.17) * 0.5 + 0.5;
        const ang = index * 2.3 + j * 1.26 + (seedA - 0.5) * 0.85;
        const dist = radius * (0.10 + seedB * 0.62);
        const fx = p.x + Math.cos(ang) * dist;
        const fz = p.z + Math.sin(ang) * dist;
        const fy = ground(fx, fz, p.y);
        const flicker = 0.78 + 0.34 * Math.sin(time * 11.5 + ang * 2.9 + j);
        const tall = (0.72 + seedA * 0.82) * (0.58 + radius * 0.26) * flicker * flameFade;
        const wide = tall * (0.50 + seedB * 0.32);
        const swayRot = Math.sin(time * 4.8 + index + j * 1.7) * 0.18;
        putFlame(fx, fy + tall * 0.48, fz, wide, tall, swayRot,
          1.00, 0.44 + seedA * 0.38, seedA > 0.72 ? 0.22 : 0.0,
          time * 28.0 + index * 7.1 + j * 13.7, seedB, 1, 0.12 + (1 - flameFade) * 0.38);
      }
    }
    for (let k = 0; k < 4; k++) {
      const u = (time * 0.95 + index * 0.29 + k * 0.25) % 1;
      const ang = index * 1.7 + k * 1.57;
      const ex = p.x + Math.cos(ang) * radius * 0.55 + Math.sin(time * 3 + ang) * 0.45;
      const ez = p.z + Math.sin(ang) * radius * 0.55;
      const sz = 0.13 * (1 - u) * Math.max(0.35, emberLevel);
      putFlame(ex, gy + 0.45 + u * 3.6, ez, sz, sz * 1.8, 0, 1.06, 0.84 * emberLevel, 0.35 * emberLevel,
        0, (k * 0.23) % 1, 2, 0.0, 0, 1, 0);
    }
    // 3) 残火升腾 8×8 体积黑油烟柱 + 下风飘散烟霭（机甲 5.5m 避让）
    for (let s = 0; s < 5; s++) {
      const u = (time * 0.42 + index * 0.19 + s * 0.20) % 1;
      const ang = index * 2.7 + s * 1.25;
      const sx = p.x + Math.cos(ang) * radius * (0.18 + u * 0.36) + u * 1.8;
      const sz = p.z + Math.sin(ang) * radius * (0.18 + u * 0.36) + u * 1.2;
      const md2 = (sx - avoidMechX) * (sx - avoidMechX) + (sz - avoidMechZ) * (sz - avoidMechZ);
      if (md2 < 30.25) continue;
      const sy = gy + 1.50 + u * 6.8;
      const rad = (0.95 + u * 2.35) * Math.min(1, lifeRatio * 2.5);
      const glow = Math.max(0, 1 - u * 1.48) * flameFade;
      putSmoke(sx, sy, sz, rad, rad * 1.02, ang + u * 0.7, 0.9, 0.26, 0.03, u, ((index * 0.17 + s * 0.29) % 1), 0, glow * 0.95);
    }
    for (let h = 0; h < 2; h++) {
      const u = (time * 0.22 + index * 0.37 + h * 0.5) % 1;
      const driftX = p.x + u * 4.2 + Math.cos(index + h * 3.1) * radius * 0.55;
      const driftZ = p.z + u * 2.8 + Math.sin(index + h * 3.1) * radius * 0.55;
      const md2 = (driftX - avoidMechX) * (driftX - avoidMechX) + (driftZ - avoidMechZ) * (driftZ - avoidMechZ);
      if (md2 < 36.0) continue;
      const hRad = radius * (0.85 + u * 1.15);
      const env = Math.sin(u * Math.PI) * Math.min(1, lifeRatio * 2.2);
      putSmoke(driftX, gy + 1.45 + u * 2.4, driftZ, hRad, hRad * 0.72, index + h + u * 0.4,
        0.55 * flameFade * (1 - u), 0.16 * flameFade * (1 - u), 0.20 + 0.26 * env,
        u, ((index * 0.31 + h * 0.47) % 1), 2, flameFade * (1 - u) * 0.45);
    }
  }

  function step(dt, pool = residualPool) {
    if (disposed) return;
    dt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    time += dt;
    uTime.value = time;
    flameMesh.count = smokeMesh.count = decalMesh.count = 0;

    for (let i = 0; i < streamCount; i++) {
      const stream = streams[i];
      if (!stream.active) continue;
      stream.age += dt;
      drawNapalmJet(stream, -1);
      drawNapalmJet(stream, 1);
    }

    const view = pool?.view ?? pool;
    if (view?.activeCount) {
      for (let i = 0; i < view.patches.length && decalMesh.count < decalCap; i++) {
        const p = view.patches[i];
        if (p.active) drawResidualPatch(p, i);
      }
    }

    // 活火人包裹躯干的烘焙烈焰 + 融化尸体贴地暗红熔火、上升火星与体积黑烟（0 新增 DrawCall）
    if (burnCount > 0 && burnXs && burnYs && burnZs && burnKinds) {
      for (let i = 0; i < burnCount; i++) {
        const bx = burnXs[i], by = burnYs[i], bz = burnZs[i], isMelting = burnKinds[i] === 1;
        const ph = time * 11.2 + i * 2.13;
        const flick = 0.84 + 0.28 * Math.sin(ph);
        const sway = Math.sin(ph * 0.45) * 0.18;
        const sizeVar = 0.85 + ((i * 37) % 10) * 0.036;
        const seed = ((i * 0.6180339) % 1);
        const bMechD2 = (bx - avoidMechX) * (bx - avoidMechX) + (bz - avoidMechZ) * (bz - avoidMechZ);
        if (!isMelting) {
          putFlame(bx, by + 0.34, bz, 0.72 * flick * sizeVar, 1.36 * flick * sizeVar, sway,
            1.04, 0.74, 0.16, time * 30.0 + i * 11.7, seed, 1, 0.10);
          if ((i & 1) === 0) {
            putFlame(bx + Math.sin(ph * 0.5) * 0.28, by - 0.06, bz + Math.cos(ph * 0.5) * 0.28,
              0.56 * flick, 0.86 * flick, -sway * 1.1, 0.98, 0.46, 0.0, time * 26.0 + i * 7.3, (seed + 0.41) % 1, 1, 0.16);
          }
          if (bMechD2 >= 30.25) {
            const su = (time * 0.55 + seed) % 1;
            putSmoke(bx + 0.45 + su * 0.6, by + 1.55 + su * 1.4, bz + 0.30 + su * 0.4, 0.98 + su * 0.55, 1.02 + su * 0.55,
              i * 1.1 + su * 0.6, 0.45, 0.12, 0.02, su, seed, 0, 0.48 * (1 - su));
          }
        } else {
          putFlame(bx, by + 0.12, bz, 0.50 * flick * sizeVar, 0.38 * flick * sizeVar, sway * 0.5,
            0.86, 0.26, 0.0, time * 20.0 + i * 5.7, seed, 1, 0.26);
          const eu = (time * 1.30 + i * 0.31) % 1;
          putFlame(bx + Math.sin(ph * 0.4) * 0.38, by + 0.32 + eu * 2.3, bz + Math.cos(ph * 0.4) * 0.38,
            0.13 * (1 - eu), 0.24 * (1 - eu), 0, 1.10, 0.88, 0.44, 0, seed, 2, 0.0, 0, 1, 0);
          if (bMechD2 >= 30.25) {
            const su = (time * 0.42 + seed) % 1;
            putSmoke(bx + 0.48 + su * 0.5, by + 1.25 + su * 1.2, bz + 0.32 + su * 0.4, 0.96 + su * 0.50, 0.94 + su * 0.50,
              i * 0.8 + su * 0.5, 0.34, 0.09, 0.02, su, seed, 0, 0.32 * (1 - su));
          }
        }
      }
    }

    // 滞留贴地体积黑灰烟霭池（7-11s 慢飘扩散，机甲 8m 周边自动压薄）
    for (let i = 0; i < maxHazePuffs; i++) {
      const dur = hazeDur[i];
      if (dur <= 0) continue;
      const age = (hazeAge[i] += dt);
      if (age >= dur) {
        hazeDur[i] = 0;
        continue;
      }
      const u = age / dur;
      const hx = hazeX[i] + hazeVx[i] * age;
      const hz = hazeZ[i] + hazeVz[i] * age;
      const hy = hazeY[i] + 0.55 + Math.pow(u, 0.75) * 2.4;
      const rad = hazeR0[i] + (hazeR1[i] - hazeR0[i]) * Math.pow(u, 0.65);
      const mechD2 = (hx - avoidMechX) * (hx - avoidMechX) + (hz - avoidMechZ) * (hz - avoidMechZ);
      const mechClear = mechD2 < 64.0 ? (0.14 + 0.86 * (mechD2 / 64.0)) : 1.0;
      const alphaScale = 0.42 * mechClear;
      const gFade = hazeGlow[i] * Math.max(0, 1 - u * 2.2);
      putSmoke(hx, hy, hz, rad, rad * 0.72, i * 0.83 + u * 0.35, gFade * 0.85, gFade * 0.22, alphaScale,
        u, (i * 0.137) % 1, 2, gFade);
    }

    // 阵亡燃料罐殉爆火球 + 8×8 体积菜花蘑菇黑烟团
    for (let i = 0; i < pulses; i++) {
      const b = bursts[i];
      if (b.age >= 1 || (b.age += dt / 1.25) >= 1) continue;
      const t = b.age;
      const expand = Math.sin(Math.PI * Math.pow(t, 0.55));
      const r = b.r * expand * 0.58;
      const gy = ground(b.x, b.z, b.y);
      putDecal(decalMesh, b.x, gy + 0.08, b.z, b.r * (0.55 + 0.5 * t), b.r * (0.55 + 0.5 * t), i, 1.15 * (1 - t), 0.42 * (1 - t), 0.05);
      putFlame(b.x, gy + 1.2 + b.r * 0.45 * t, b.z, r * 1.15, r * 1.15, t * 1.6,
        1.16, 0.96 * (1 - t * 0.7), 0.42 * (1 - t), t * 38.0 + i * 11.0, (i * 0.29) % 1, 1, t * 0.45);
      for (let j = 0; j < 9; j++) {
        const a = TAU * j / 9 + t * 0.6;
        const rr = r * (0.65 + 0.5 * (j % 2));
        putFlame(b.x + Math.cos(a) * rr, gy + 0.9 + b.r * (0.22 + 0.42 * t), b.z + Math.sin(a) * rr,
          r * 0.74, r * 0.86, a * 0.3, 1.10 * (1 - t * 0.45), 0.38 * (1 - t * 0.75), 0.03,
          t * 32.0 + j * 7.1, (j * 0.19) % 1, 1, 0.15 + t * 0.45);
      }
      for (let k = 0; k < 14; k++) {
        const a = TAU * k / 14 + i;
        const sr = b.r * (0.26 + 0.58 * t);
        const sy = gy + 1.5 + b.r * (0.42 + 0.98 * t) + (k % 3) * 0.95;
        const glow = Math.max(0, 1 - t * 1.25);
        putSmoke(b.x + Math.cos(a) * sr, sy, b.z + Math.sin(a) * sr,
          r * (0.98 + 0.70 * t), r * (0.98 + 0.70 * t), a, 0.95 * glow, 0.28 * glow, 0.04 * glow,
          t, (k * 0.173) % 1, k < 6 ? 1 : 0, glow * 1.35);
      }
    }

    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    }
    if (flameMesh.visible) flameBatch.metaAttr.needsUpdate = true;
    if (smokeMesh.visible) smokeBatch.metaAttr.needsUpdate = true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearHaze();
    for (const m of meshes) {
      scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
      m.dispose();
    }
    fallbacks.flameTex.dispose();
    fallbacks.smokeNormTex.dispose();
    fallbacks.smokeHeatTex.dispose();
    for (const tex of loadedTextures) tex.dispose();
    loadedTextures.length = 0;
  }

  return Object.freeze({
    setStream, stopStream, triggerCookOffFx, emitHazePuff, clearHaze,
    setBurningTargets, setSunDirection, step, dispose,
    get flameCount() { return flameMesh.count; },
    get smokeCount() { return smokeMesh.count; },
    get decalCount() { return decalMesh.count; },
  });
}
