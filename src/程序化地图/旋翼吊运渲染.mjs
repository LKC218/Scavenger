/**
 * Scavenger 战区旋翼吊运、MH-47G 尾舱快卸与下洗贴地尘环渲染引擎（SCAV-103）：
 *
 * 严格遵循低 DrawCall 合批（全场最多 4 DrawCalls，空闲 0 DC）、540p `a1-tactical-diorama-v2` 与
 * `UnrealBloomPass 1.35` 安全阈值（所有线性输出严格钳位 `<= 1.22`）、完整支持 `uLinearOutput`
 * 线性 HDR / 直渲 sRGB 双模式与 `setSunDirection` 光照同步，并在热路径 `stepAndRender()` 严格零每帧堆分配。
 *
 * 涵盖四类视觉与物理通道：
 * 1. CH-53K/E 12~15m 四角长索悬吊、二阶阻尼钟摆动力学、均衡器横梁与脱钩收索；
 * 2. CH-47 8~10m 纵列双钩外挂（支持单车双钩与双车前后独立挂钩）；
 * 3. MH-47G 贴地 1.5~2m 悬停可动钢质尾舱跳板与尾流推进尘浪；
 * 4. MV-22B/CV-22B 倾转悬停机腹短索、双翼尖对称下洗尘环与全机型 3D 翻滚沙尘粒子池。
 */

import {
  AIRDROP_WIND_DEFAULTS,
  clamp,
  lerp,
  smoothstep,
} from './空投伞具与缓降渲染.mjs';

const DEG2RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;
const BLOOM_SAFE_LINEAR_CAP = 1.22;

/**
 * 四类旋翼/倾转旋翼投送吊具与下洗参数单源（供 `旋翼吊运渲染.mjs` 与 `运输机空投.mjs` 共用）。
 */
export const SLING_PROFILE_SPECS = Object.freeze({
  long_sling: Object.freeze({
    mode: 'long_sling',
    label: 'CH-53 长索外挂重吊',
    cableLengthM: 13.5,
    bridleLenM: 3.8,
    bellyHookOffset: Object.freeze([0, 0.75, 0.2]),
    hookStyle: 'single_spreader',
    maxPitchRad: 26 * DEG2RAD,
    maxRollRad: 20 * DEG2RAD,
    retractSec: 0.75,
    downwashRadiusM: 16.0,
    downwashGain: 1.35,
    downwashMaxAltM: 46,
    downwashShape: 0, // 单大桨叶圆形涡环
  }),
  dual_hook_sling: Object.freeze({
    mode: 'dual_hook_sling',
    label: 'CH-47 双钩紧凑外挂',
    cableLengthM: 9.0,
    bridleLenM: 2.6,
    foreHookOffset: Object.freeze([0, 0.65, 2.6]),
    aftHookOffset: Object.freeze([0, 0.65, -2.6]),
    hookStyle: 'dual_tandem',
    maxPitchRad: 18 * DEG2RAD,
    maxRollRad: 16 * DEG2RAD,
    retractSec: 0.65,
    downwashRadiusM: 14.5,
    downwashGain: 1.20,
    downwashMaxAltM: 42,
    downwashShape: 2, // 纵列双桨前后椭圆涡环
  }),
  tiltrotor_hover: Object.freeze({
    mode: 'tiltrotor_hover',
    label: 'V-22 倾转悬停短索投放',
    cableLengthM: 7.6,
    bridleLenM: 2.4,
    bellyHookOffset: Object.freeze([0, 0.80, -0.3]),
    hookStyle: 'short_hoist',
    maxPitchRad: 15 * DEG2RAD,
    maxRollRad: 15 * DEG2RAD,
    retractSec: 0.55,
    downwashRadiusM: 12.5,
    downwashGain: 1.25,
    downwashMaxAltM: 40,
    twinRotorSpanHalfM: 6.4,
    downwashShape: 1, // 左右双短舱双涡核
  }),
  specops_ramp: Object.freeze({
    mode: 'specops_ramp',
    label: 'MH-47G 特战贴地机降',
    cableLengthM: 0,
    bridleLenM: 0,
    rampLengthM: 4.1,
    rampWidthM: 2.45,
    rampHingeOffset: Object.freeze([0, 0.52, -6.4]),
    hoverAglM: 1.75,
    downwashRadiusM: 14.5,
    downwashGain: 1.30,
    downwashMaxAltM: 40,
    downwashShape: 2, // 纵列双桨 + 尾舱推流
  }),
  tandem_heavy_sling: Object.freeze({
    mode: 'tandem_heavy_sling',
    label: '双机协同超重联合吊运',
    cableLengthM: 18.0,
    bridleLenM: 3.4,
    bellyHookOffset: Object.freeze([0, 0.72, 0.0]),
    hookStyle: 'tandem_spreader',
    spreaderWidthM: 6.4,
    maxPitchRad: 14 * DEG2RAD,
    maxRollRad: 12 * DEG2RAD,
    retractSec: 0.75,
    downwashRadiusM: 17.5,
    downwashGain: 1.45,
    downwashMaxAltM: 48,
    downwashShape: 0,
  }),
  long_sling_twin: Object.freeze({
    mode: 'long_sling_twin',
    label: 'CH-53 双车轻载串列独立长索',
    cableLengthM: 13.5,
    bridleLenM: 3.6,
    bellyHookOffset: Object.freeze([0, 0.75, 0.2]),
    hookStyle: 'single_spreader',
    maxPitchRad: 24 * DEG2RAD,
    maxRollRad: 18 * DEG2RAD,
    retractSec: 0.75,
    downwashRadiusM: 16.0,
    downwashGain: 1.35,
    downwashMaxAltM: 46,
    downwashShape: 0,
  }),
  dual_hook_twin_sling: Object.freeze({
    mode: 'dual_hook_twin_sling',
    label: 'CH-47 双车轻载前后独立吊挂',
    cableLengthM: 9.0,
    bridleLenM: 2.6,
    foreHookOffset: Object.freeze([0, 0.65, 2.6]),
    aftHookOffset: Object.freeze([0, 0.65, -2.6]),
    hookStyle: 'dual_independent',
    maxPitchRad: 18 * DEG2RAD,
    maxRollRad: 16 * DEG2RAD,
    retractSec: 0.65,
    downwashRadiusM: 14.5,
    downwashGain: 1.20,
    downwashMaxAltM: 42,
    downwashShape: 2,
  }),
});

/**
 * 纯规则：按投送方式或机型返回对应吊索/下洗规格。
 */
export function resolveSlingProfileSpec(deliveryModeOrTier = 'long_sling') {
  const key = String(deliveryModeOrTier || 'long_sling').trim().toLowerCase();
  if (Object.hasOwn(SLING_PROFILE_SPECS, key)) {
    return SLING_PROFILE_SPECS[key];
  }
  if (key.includes('tandem')) return SLING_PROFILE_SPECS.tandem_heavy_sling;
  if (key === 'ch53' || key.includes('ch53')) return SLING_PROFILE_SPECS.long_sling;
  if (key === 'ch47' || key === 'us_ch47') return SLING_PROFILE_SPECS.dual_hook_sling;
  if (key === 'mh47' || key === 'us_mh47') return SLING_PROFILE_SPECS.specops_ramp;
  if (key === 'v22' || key.includes('v-22') || key.includes('v22')) return SLING_PROFILE_SPECS.tiltrotor_hover;
  return SLING_PROFILE_SPECS.long_sling;
}

/**
 * 纯规则：计算旋翼在离地高度 `aglM` 时传至地表的下洗强度（[0, 1.5]，超高自动清零）。
 */
export function computeDownwashGroundIntensity(aglM, maxAltM = 42, gain = 1.2, rotorActiveFactor = 1.0) {
  const h = Number(aglM);
  const maxH = Math.max(1.0, Number(maxAltM) || 42);
  const g = Math.max(0, Number.isFinite(Number(gain)) ? Number(gain) : 1.2);
  const act = clamp(Number.isFinite(Number(rotorActiveFactor)) ? Number(rotorActiveFactor) : 1.0, 0, 1.2);
  if (!Number.isFinite(h) || act <= 0.01 || h >= maxH) return 0;
  const norm = clamp(1.0 - Math.max(0, h) / maxH, 0, 1);
  return clamp(Math.pow(norm, 1.45) * g * act, 0, 1.5);
}

/**
 * 纯规则：二阶阻尼外挂钟摆推进器（严格原地修改 `pendState`，热路径零堆分配）。
 * - 正 `anglePitch` 表示载荷相对挂钩向机尾 `-Z` 拖摆（巡航尾拖/加速后摆）；
 * - 正 `angleRoll` 表示载荷相对挂钩向机体左侧 `+X` 侧摆。
 */
export function stepSlingPendulum(
  pendState,
  {
    accelX = 0,
    accelZ = 0,
    velX = 0,
    velZ = 0,
    windX = 0,
    windZ = 0,
    slingLenM = 12.0,
    yaw = 0,
    dt = 0.016,
    maxPitchRad = 26 * DEG2RAD,
    maxRollRad = 20 * DEG2RAD,
    damping = 2.4,
    dragGain = 0.0042,
  } = {},
) {
  const st = pendState || {
    anglePitch: 0,
    angleRoll: 0,
    velPitch: 0,
    velRoll: 0,
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    pitchRad: 0,
    rollRad: 0,
    effectiveLenM: 0,
  };

  const len = Math.max(0, Number(slingLenM) || 0);
  const safeDt = clamp(Number(dt) || 0.016, 0.0005, 0.05);
  const safeYaw = Number.isFinite(yaw) ? yaw : 0;
  const fwdX = Math.sin(safeYaw);
  const fwdZ = Math.cos(safeYaw);
  const leftX = Math.cos(safeYaw);
  const leftZ = -Math.sin(safeYaw);

  if (len <= 0.1) {
    st.anglePitch = 0;
    st.angleRoll = 0;
    st.velPitch = 0;
    st.velRoll = 0;
    st.offsetX = 0;
    st.offsetY = 0;
    st.offsetZ = 0;
    st.pitchRad = 0;
    st.rollRad = 0;
    st.effectiveLenM = 0;
    return st;
  }

  const ax = Number.isFinite(accelX) ? accelX : 0;
  const az = Number.isFinite(accelZ) ? accelZ : 0;
  const vx = Number.isFinite(velX) ? velX : 0;
  const vz = Number.isFinite(velZ) ? velZ : 0;
  const wx = Number.isFinite(windX) ? windX : 0;
  const wz = Number.isFinite(windZ) ? windZ : 0;

  const accelFwd = clamp(ax * fwdX + az * fwdZ, -22, 22);
  const accelLeft = clamp(ax * leftX + az * leftZ, -22, 22);

  // 相对气动力（迎风 + 前飞气流使挂钩下方载荷向机尾方向拖曳）
  const relAirFwd = clamp((wx - vx) * fwdX + (wz - vz) * fwdZ, -85, 85);
  const relAirLeft = clamp((wx - vx) * leftX + (wz - vz) * leftZ, -85, 85);

  const effLen = Math.max(2.0, len);
  const omegaSq = 9.81 / effLen;
  const damp = Math.max(0.6, Number(damping) || 2.4);

  const targetPitchEq = clamp((accelFwd / 9.81) * 0.72 - relAirFwd * dragGain, -maxPitchRad, maxPitchRad);
  const targetRollEq = clamp((-accelLeft / 9.81) * 0.72 + relAirLeft * dragGain, -maxRollRad, maxRollRad);

  const accP = (targetPitchEq - st.anglePitch) * omegaSq * 2.1 - st.velPitch * damp;
  const accR = (targetRollEq - st.angleRoll) * omegaSq * 2.1 - st.velRoll * damp;

  st.velPitch = clamp(st.velPitch + accP * safeDt, -2.5, 2.5);
  st.velRoll = clamp(st.velRoll + accR * safeDt, -2.5, 2.5);
  st.anglePitch = clamp(st.anglePitch + st.velPitch * safeDt, -maxPitchRad, maxPitchRad);
  st.angleRoll = clamp(st.angleRoll + st.velRoll * safeDt, -maxRollRad, maxRollRad);

  const sinP = Math.sin(st.anglePitch);
  const cosP = Math.cos(st.anglePitch);
  const sinR = Math.sin(st.angleRoll);
  const cosR = Math.cos(st.angleRoll);

  // 机体系下偏移：+anglePitch 向 -Z（机尾）摆出，+angleRoll 向 +X（左侧）摆出
  const localZ = -sinP * len;
  const localX = sinR * len;
  const localY = -cosP * cosR * len;

  st.offsetX = fwdX * localZ + leftX * localX;
  st.offsetZ = fwdZ * localZ + leftZ * localX;
  st.offsetY = localY;
  st.pitchRad = clamp(-st.anglePitch * 0.62, -maxPitchRad * 0.7, maxPitchRad * 0.7);
  st.rollRad = clamp(st.angleRoll * 0.62, -maxRollRad * 0.7, maxRollRad * 0.7);
  st.effectiveLenM = len;
  return st;
}

// ==================== 共享 GLSL 输出段（与 540p HDR / sRGB 管线完全同源） ====================
const GLSL_SLING_FINALIZE = `
  vec3 slingAcesFilm(vec3 x) {
    x *= 1.05;
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }
  vec4 finalizeSlingColor(vec3 linCol, float alpha, float linearOut, float bloomCap) {
    vec3 safeCol = min(max(linCol, vec3(0.0)), vec3(bloomCap));
    if (linearOut > 0.5) {
      return vec4(safeCol, alpha);
    }
    vec3 mapped = pow(slingAcesFilm(safeCol), vec3(1.0 / 2.2));
    return vec4(mapped, alpha);
  }
`;

// ==================== Batch 1：钢索与系留带 Shader（1 DC，相机朝向宽带，无 1px 线穿帮） ====================
const CABLE_VERT_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aShade;
  varying vec3 vColor;
  varying float vShade;
  varying vec2 vUv;

  void main() {
    vColor = aColor;
    vShade = aShade;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CABLE_FRAG_SHADER = /* glsl */ `
  uniform float uLinearOutput;
  uniform float uBloomCap;
  varying vec3 vColor;
  varying float vShade;
  varying vec2 vUv;

  ${GLSL_SLING_FINALIZE}

  void main() {
    float across = abs(vUv.x - 0.5) * 2.0;
    float roundNorm = sqrt(max(0.15, 1.0 - across * across));
    float spec = pow(roundNorm, 3.0) * 0.24;
    vec3 col = vColor * (0.58 + 0.44 * vShade * roundNorm) + vec3(0.18, 0.20, 0.23) * spec;
    float alpha = 1.0 - smoothstep(0.86, 1.0, across) * 0.18;
    gl_FragColor = finalizeSlingColor(col, alpha, uLinearOutput, uBloomCap);
  }
`;

// ==================== Batch 2：吊具硬件与 MH-47G 尾跳板 Shader（1 DC） ====================
const HARDWARE_VERT_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aFade;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec3 vColor;
  varying float vFade;

  void main() {
    vColor = aColor;
    vFade = aFade;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const HARDWARE_FRAG_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uLinearOutput;
  uniform float uBloomCap;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec3 vColor;
  varying float vFade;

  ${GLSL_SLING_FINALIZE}

  void main() {
    if (vFade <= 0.01) discard;
    vec3 N = normalize(vNormalW);
    if (!gl_FrontFacing) N = -N;
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndl = max(dot(N, L), 0.0);
    float wrapNdl = max(0.0, (dot(N, L) + 0.26) / 1.26);
    vec3 skyAmb = mix(vec3(0.24, 0.27, 0.32), vec3(0.42, 0.49, 0.58), N.y * 0.5 + 0.5);
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.10;
    vec3 lit = vColor * (skyAmb * 0.62 + vec3(1.06, 0.98, 0.86) * (wrapNdl * 0.70 + ndl * 0.30)) + vColor * rim;
    gl_FragColor = finalizeSlingColor(lit, vFade, uLinearOutput, uBloomCap);
  }
`;

// ==================== Batch 3：贴地旋翼下洗尘环 Shader（1 DC，贴合 2m 地形） ====================
const DOWNWASH_RING_VERT_SHADER = /* glsl */ `
  attribute vec2 aLocalXZ;
  attribute vec4 aParams; // x = intensity, y = shapeType (0=single, 1=v22 twin, 2=ch47 tandem), z = propwash, w = phase
  varying vec2 vLocalXZ;
  varying vec4 vParams;

  void main() {
    vLocalXZ = aLocalXZ;
    vParams = aParams;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DOWNWASH_RING_FRAG_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uLinearOutput;
  uniform float uBloomCap;
  varying vec2 vLocalXZ;
  varying vec4 vParams;

  ${GLSL_SLING_FINALIZE}

  float dwHash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float dwNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(dwHash(i), dwHash(i + vec2(1.0, 0.0)), u.x),
      mix(dwHash(i + vec2(0.0, 1.0)), dwHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float evalWashRing(vec2 p, float rCenter, float bandW, float timeShift, float phase) {
    float r = length(p);
    float ang = atan(p.y, p.x + 1e-5);
    float swirl = dwNoise(vec2(ang * 2.2 + phase, r * 2.4 - uTime * 3.8 + timeShift));
    float lobes = 0.72 + 0.28 * sin(ang * 5.0 - uTime * 8.5 + phase + r * 2.1);
    float ring = exp(-pow((r - rCenter) / max(0.14, bandW), 2.0));
    float innerClear = smoothstep(rCenter * 0.25, rCenter * 0.65, r);
    float outerFade = smoothstep(1.08, 0.68, r);
    return ring * innerClear * outerFade * lobes * mix(0.68, 1.15, swirl);
  }

  void main() {
    float intensity = vParams.x;
    if (intensity <= 0.005) discard;

    vec2 p = vLocalXZ;
    float shapeType = vParams.y;
    float propwash = vParams.z;
    float phase = vParams.w;

    float dustMask = 0.0;
    if (shapeType > 0.5 && shapeType < 1.5) {
      // V-22 左右双翼尖下洗对称尘环
      float leftRing = evalWashRing((p - vec2(0.42, 0.0)) * vec2(1.45, 1.35), 0.36, 0.16, 0.0, phase);
      float rightRing = evalWashRing((p - vec2(-0.42, 0.0)) * vec2(1.45, 1.35), 0.36, 0.16, 1.7, phase + 1.4);
      float outerMerged = evalWashRing(p * vec2(0.88, 1.05), 0.72, 0.19, 0.6, phase + 3.1) * 0.55;
      dustMask = max(max(leftRing, rightRing), outerMerged);
    } else if (shapeType >= 1.5) {
      // CH-47 / MH-47G 纵列双桨椭圆延展尘环 + 尾舱推进尘浪
      float fwdRing = evalWashRing((p - vec2(0.0, 0.26)) * vec2(1.18, 1.25), 0.44, 0.18, 0.0, phase);
      float aftRing = evalWashRing((p - vec2(0.0, -0.26)) * vec2(1.18, 1.25), 0.44, 0.18, 1.2, phase + 2.1);
      float outerHalo = evalWashRing(p * vec2(1.08, 0.85), 0.66, 0.21, 0.4, phase) * 0.68;
      dustMask = max(max(fwdRing, aftRing), outerHalo);

      if (propwash > 0.01) {
        // 机尾 (-Z) 方向强力推进沙浪尾迹
        float backDist = max(0.0, -p.y - 0.15);
        float coneHalf = 0.16 + backDist * 0.52;
        float coneX = 1.0 - smoothstep(coneHalf * 0.55, coneHalf, abs(p.x));
        float coneLen = smoothstep(0.0, 0.16, backDist) * smoothstep(1.10, 0.38, backDist);
        float streaks = 0.65 + 0.35 * dwNoise(vec2(p.x * 8.0, backDist * 6.0 + uTime * 9.0));
        dustMask = max(dustMask, coneX * coneLen * streaks * propwash * 1.15);
      }
    } else {
      // CH-53 单大桨叶宽阔涡环
      float mainRing = evalWashRing(p, 0.56, 0.20, 0.0, phase);
      float innerStreak = evalWashRing(p, 0.34, 0.13, 2.3, phase + 1.1) * 0.52;
      dustMask = max(mainRing, innerStreak);
    }

    float boxFade = smoothstep(1.14, 0.90, max(abs(p.x), abs(p.y)));
    float alpha = clamp(dustMask * clamp(intensity, 0.0, 1.5) * 0.52 * boxFade, 0.0, 0.72);
    if (alpha <= 0.005) discard;

    float nCol = dwNoise(p * 4.5 + vec2(uTime * 0.9, -uTime * 0.7));
    vec3 sandCol = mix(vec3(0.32, 0.26, 0.19), vec3(0.46, 0.39, 0.30), nCol);
    gl_FragColor = finalizeSlingColor(sandCol, alpha, uLinearOutput, uBloomCap);
  }
`;

// ==================== Batch 4：3D 翻滚下洗扬尘粒子池 Shader（1 DC · GPU 视图空间广告牌 + 球面 boxFade） ====================
const DUST_VERT_SHADER = /* glsl */ `
  attribute vec4 aCol;
  attribute vec4 aMeta; // x = seed, y = sizeM, z = rotRad, w = life01
  uniform vec3 uSunDir;
  varying vec4 vCol;
  varying vec2 vUv;
  varying vec4 vMeta;
  varying vec3 vSunBillboard;

  void main() {
    vCol = aCol;
    vUv = uv;
    vMeta = aMeta;
    vec3 sunV = normalize((viewMatrix * vec4(normalize(uSunDir), 0.0)).xyz);
    vSunBillboard = normalize(vec3(sunV.x, sunV.y, max(0.28, sunV.z * 0.65 + 0.45)));

    // 在 GPU 观察空间实时展开广告牌，确保暂停转镜、俯仰拉近与 Live PiP 均正对相机
    vec2 corner = uv * 2.0 - 1.0;
    float size = aMeta.y;
    float rot = aMeta.z;
    float cs = cos(rot);
    float sn = sin(rot);
    vec2 rotCorner = vec2(corner.x * cs - corner.y * sn, corner.x * sn + corner.y * cs) * size;
    vec4 mvCenter = modelViewMatrix * vec4(position, 1.0);
    mvCenter.xy += rotCorner;
    gl_Position = projectionMatrix * mvCenter;
  }
`;

const DUST_FRAG_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uLinearOutput;
  uniform float uBloomCap;
  varying vec4 vCol;
  varying vec2 vUv;
  varying vec4 vMeta;
  varying vec3 vSunBillboard;

  ${GLSL_SLING_FINALIZE}

  float dustHash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float dustNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(dustHash(i), dustHash(i + vec2(1.0, 0.0)), u.x),
      mix(dustHash(i + vec2(0.0, 1.0)), dustHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    float alpha = vCol.a;
    if (alpha <= 0.004) discard;
    vec2 q = vUv * 2.0 - 1.0;
    float r2 = dot(q, q);
    if (r2 >= 1.0) discard;

    float seed = vMeta.x;
    float life01 = vMeta.w;
    vec2 nUv = q * 2.1 + vec2(fract(seed * 0.17) * 14.0 + uTime * 0.12, fract(seed * 0.31) * 14.0 - uTime * 0.14);
    float n = dustNoise(nUv) * 0.65 + dustNoise(nUv * 2.1) * 0.35;
    float rad = sqrt(r2);
    float boxFade = smoothstep(0.98, 0.56, max(abs(q.x), abs(q.y)));
    float d = rad + (n - 0.50) * (0.26 + 0.16 * life01) * smoothstep(0.05, 0.45, rad);
    float puff = smoothstep(0.96, mix(0.24, 0.50, life01), d) * boxFade;

    vec3 sn = normalize(vec3(q.x, q.y, sqrt(max(0.10, 1.0 - min(r2, 0.94)))));
    float sphereLit = clamp((dot(sn, vSunBillboard) + 0.35) / 1.35, 0.0, 1.0);
    vec3 rgb = mix(vCol.rgb * vec3(0.42, 0.44, 0.48), vCol.rgb * vec3(1.16, 1.10, 1.00), sphereLit);

    alpha *= puff;
    if (alpha <= 0.004) discard;
    gl_FragColor = finalizeSlingColor(rgb, alpha, uLinearOutput, uBloomCap);
  }
`;

const DW_GRID_SEGS = 6;
const DW_GRID_COLS = DW_GRID_SEGS + 1;
const DW_VERTS_PER_SOURCE = DW_GRID_SEGS * DW_GRID_SEGS * 6; // 216
const MAX_DOWNWASH_BATCH = 16;

function nextRand01(rngStateObj) {
  let x = rngStateObj.rngState | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  rngStateObj.rngState = x || 0x24681357;
  return ((rngStateObj.rngState >>> 0) % 1000003) / 1000003;
}

function defaultDimsForPayloadClass(payloadClass = 'light') {
  const cls = String(payloadClass || 'light').toLowerCase();
  if (cls === 'heavy') return { halfW: 1.85, height: 2.95, halfL: 3.8 };
  if (cls === 'medium') return { halfW: 1.50, height: 2.65, halfL: 3.15 };
  return { halfW: 1.18, height: 2.05, halfL: 2.45 };
}

function extractDimsFromMeta(unitMeta, payloadClass = 'light') {
  const b = unitMeta?.bounds;
  if (b && Array.isArray(b.size) && b.size.length >= 3) {
    const sx = Number(b.size[0]);
    const sy = Number(b.size[1]);
    const sz = Number(b.size[2]);
    if (Number.isFinite(sx) && Number.isFinite(sy) && Number.isFinite(sz) && sx > 0.4 && sy > 0.4 && sz > 0.4) {
      return {
        halfW: clamp(sx * 0.42, 0.85, 2.2),
        height: clamp(sy * 0.92, 1.4, 3.6),
        halfL: clamp(sz * 0.40, 1.5, 4.4),
      };
    }
  }
  return defaultDimsForPayloadClass(payloadClass);
}

/**
 * 旋转欧拉角 YXZ（与 `载具动效控制.mjs` / `固定翼底座.mjs` 同源）：
 * `ry = yaw`，`rx = -pitchDeg * DEG2RAD`，`rz = -rollDeg * DEG2RAD`。
 * 将局部向量 `(lx, ly, lz)` 变换后叠加 `(ox, oy, oz)` 写入目标三元组。
 */
function transformLocalYXZInto(lx, ly, lz, ox, oy, oz, yaw, rx, rz, outArr, offset = 0) {
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);

  // 1) Rz(rz)
  const x1 = lx * cz - ly * sz;
  const y1 = lx * sz + ly * cz;
  const z1 = lz;

  // 2) Rx(rx)
  const x2 = x1;
  const y2 = y1 * cx - z1 * sx;
  const z2 = y1 * sx + z1 * cx;

  // 3) Ry(yaw)
  outArr[offset] = ox + x2 * cy + z2 * sy;
  outArr[offset + 1] = oy + y2;
  outArr[offset + 2] = oz - x2 * sy + z2 * cy;
}

function createEmptySlingSlot() {
  return {
    active: false,
    id: '',
    profile: SLING_PROFILE_SPECS.long_sling,
    deliveryMode: 'long_sling',
    tier: 'ch53',
    hookIndex: 0,
    dualCargo: false,
    payloadNode: null,
    payloadClass: 'medium',
    dims: { halfW: 1.5, height: 2.6, halfL: 3.1 },
    // 机腹挂钩世界姿态（由运输机每帧更新）
    hookX: 0,
    hookY: 0,
    hookZ: 0,
    foreHookX: 0,
    foreHookY: 0,
    foreHookZ: 0,
    aftHookX: 0,
    aftHookY: 0,
    aftHookZ: 0,
    leftHookX: 0,
    leftHookY: 0,
    leftHookZ: 0,
    rightHookX: 0,
    rightHookY: 0,
    rightHookZ: 0,
    aircraftYaw: 0,
    leftAircraftYaw: 0,
    rightAircraftYaw: 0,
    spreaderWidthM: 6.4,
    // 载荷实时世界姿态与索长
    cargoX: 0,
    cargoY: 0,
    cargoZ: 0,
    cargoYaw: 0,
    cargoPitchRad: 0,
    cargoRollRad: 0,
    cableLengthM: 13.5,
    currentCableLenM: 13.5,
    // 脱钩与收索状态
    attached: false,
    unhooked: false,
    retracting: false,
    retractProgress: 0,
    retractDurationSec: 0.75,
    ageSec: 0,
    pendulum: {
      anglePitch: 0,
      angleRoll: 0,
      velPitch: 0,
      velRoll: 0,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      pitchRad: 0,
      rollRad: 0,
      effectiveLenM: 13.5,
    },
    _anchorTmp: new Float32Array(12),
    _hookTmp: new Float32Array(6),
  };
}

function createEmptyRampSlot() {
  return {
    active: false,
    flightId: '',
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitchDeg: 0,
    rollDeg: 0,
    rampOpen01: 0,
    groundY: 0,
    propwashStrength: 0,
    emitAccSec: 0,
    _ptTmp: new Float32Array(24),
  };
}

function createEmptyDustParticle() {
  return {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    groundY: 0,
    size: 0.6,
    maxSize: 2.8,
    growRate: 1.2,
    rot: 0,
    rotVel: 0,
    seed: 0,
    age: 0,
    ttl: 1.6,
    baseAlpha: 0.45,
    cr: 0.38,
    cg: 0.31,
    cb: 0.22,
  };
}

/**
 * 旋翼吊运、MH-47G 尾舱快卸与贴地下洗尘环渲染系统。
 */
export class RotorSlingDeliveryVfxSystem {
  constructor({
    THREE = null,
    root = null,
    support = null,
    linearOutput = false,
    sunDir = null,
    windConfig = null,
    maxSlings = 16,
    maxRamps = 8,
    maxDustParticles = 384,
  } = {}) {
    this.THREE = THREE || null;
    this.root = root || null;
    this.support = support || null;
    this.linearOutput = Boolean(linearOutput);
    this.maxSlings = clamp(Math.floor(Number(maxSlings) || 16), 2, 32);
    this.maxRamps = clamp(Math.floor(Number(maxRamps) || 8), 2, 16);
    this.maxDustParticles = clamp(Math.floor(Number(maxDustParticles) || 384), 32, 1024);

    this.windConfig = {
      speedMps: Number.isFinite(Number(windConfig?.speedMps)) ? Number(windConfig.speedMps) : AIRDROP_WIND_DEFAULTS.speedMps,
      dirDeg: Number.isFinite(Number(windConfig?.dirDeg)) ? Number(windConfig.dirDeg) : AIRDROP_WIND_DEFAULTS.dirDeg,
      gustStrength: Number.isFinite(Number(windConfig?.gustStrength)) ? Number(windConfig.gustStrength) : AIRDROP_WIND_DEFAULTS.gustStrength,
    };

    this.sunDir = this.THREE
      ? new this.THREE.Vector3(-0.96, 1.32, 0.58).normalize()
      : { x: -0.554, y: 0.762, z: 0.335 };
    if (sunDir) this.setSunDirection(sunDir);

    this._seq = 0;
    this._disposed = false;
    this._rng = { rngState: 0x1cbae952 };

    this._slings = Array.from({ length: this.maxSlings }, createEmptySlingSlot);
    this._slingById = new Map();
    this._ramps = Array.from({ length: this.maxRamps }, createEmptyRampSlot);
    this._rampByFlightId = new Map();

    this._dustPool = Array.from({ length: this.maxDustParticles }, createEmptyDustParticle);
    this._sortIdx = new Int32Array(this.maxDustParticles);
    this._sortDist = new Float32Array(this.maxDustParticles);

    this._camRight = new Float32Array([1, 0, 0]);
    this._camUp = new Float32Array([0, 1, 0]);
    this._camPos = new Float32Array([0, 60, 60]);
    this._boundCamMatrix = this.THREE ? new this.THREE.Matrix4() : null;

    this._vfxGroup = null;
    this._cableBatch = null;
    this._hwBatch = null;
    this._dwBatch = null;
    this._dustBatch = null;
    this._lastDrawCalls = 0;

    if (this.THREE && this.root) {
      this._initRenderBatches();
    }
  }

  _initRenderBatches() {
    const T = this.THREE;
    this._vfxGroup = new T.Group();
    this._vfxGroup.name = 'rotor_sling_delivery_vfx_root';
    this.root.add(this._vfxGroup);

    // 1. 钢索与系留带合批（1 DC）
    const maxCableVerts = this.maxSlings * 28 * 6;
    const cbPos = new Float32Array(maxCableVerts * 3);
    const cbCol = new Float32Array(maxCableVerts * 3);
    const cbShade = new Float32Array(maxCableVerts);
    const cbUv = new Float32Array(maxCableVerts * 2);
    const cbGeo = new T.BufferGeometry();
    const cbPosAttr = new T.BufferAttribute(cbPos, 3).setUsage(T.DynamicDrawUsage);
    const cbColAttr = new T.BufferAttribute(cbCol, 3).setUsage(T.DynamicDrawUsage);
    const cbShadeAttr = new T.BufferAttribute(cbShade, 1).setUsage(T.DynamicDrawUsage);
    const cbUvAttr = new T.BufferAttribute(cbUv, 2).setUsage(T.DynamicDrawUsage);
    cbGeo.setAttribute('position', cbPosAttr);
    cbGeo.setAttribute('aColor', cbColAttr);
    cbGeo.setAttribute('aShade', cbShadeAttr);
    cbGeo.setAttribute('uv', cbUvAttr);
    cbGeo.setDrawRange(0, 0);
    const cbMat = new T.ShaderMaterial({
      uniforms: {
        uLinearOutput: { value: this.linearOutput ? 1.0 : 0.0 },
        uBloomCap: { value: BLOOM_SAFE_LINEAR_CAP },
      },
      vertexShader: CABLE_VERT_SHADER,
      fragmentShader: CABLE_FRAG_SHADER,
      transparent: true,
      depthWrite: true,
      toneMapped: false,
      side: T.DoubleSide,
    });
    const cbMesh = new T.Mesh(cbGeo, cbMat);
    cbMesh.name = 'rotor_sling_cables_batch';
    cbMesh.frustumCulled = false;
    cbMesh.renderOrder = 4;
    cbMesh.visible = false;
    this._vfxGroup.add(cbMesh);
    this._cableBatch = {
      mesh: cbMesh,
      geo: cbGeo,
      mat: cbMat,
      pos: cbPos,
      col: cbCol,
      shade: cbShade,
      uv: cbUv,
      posAttr: cbPosAttr,
      colAttr: cbColAttr,
      shadeAttr: cbShadeAttr,
      uvAttr: cbUvAttr,
      maxVerts: maxCableVerts,
      count: 0,
    };

    // 2. 吊具硬件（均衡器/挂钩/卸扣）与 MH-47G 尾跳板合批（1 DC）
    const maxHwVerts = this.maxSlings * 192 + this.maxRamps * 144;
    const hwPos = new Float32Array(maxHwVerts * 3);
    const hwNorm = new Float32Array(maxHwVerts * 3);
    const hwCol = new Float32Array(maxHwVerts * 3);
    const hwFade = new Float32Array(maxHwVerts);
    const hwGeo = new T.BufferGeometry();
    const hwPosAttr = new T.BufferAttribute(hwPos, 3).setUsage(T.DynamicDrawUsage);
    const hwNormAttr = new T.BufferAttribute(hwNorm, 3).setUsage(T.DynamicDrawUsage);
    const hwColAttr = new T.BufferAttribute(hwCol, 3).setUsage(T.DynamicDrawUsage);
    const hwFadeAttr = new T.BufferAttribute(hwFade, 1).setUsage(T.DynamicDrawUsage);
    hwGeo.setAttribute('position', hwPosAttr);
    hwGeo.setAttribute('normal', hwNormAttr);
    hwGeo.setAttribute('aColor', hwColAttr);
    hwGeo.setAttribute('aFade', hwFadeAttr);
    hwGeo.setDrawRange(0, 0);
    const hwMat = new T.ShaderMaterial({
      uniforms: {
        uSunDir: { value: this.sunDir },
        uLinearOutput: { value: this.linearOutput ? 1.0 : 0.0 },
        uBloomCap: { value: BLOOM_SAFE_LINEAR_CAP },
      },
      vertexShader: HARDWARE_VERT_SHADER,
      fragmentShader: HARDWARE_FRAG_SHADER,
      transparent: true,
      depthWrite: true,
      toneMapped: false,
      side: T.DoubleSide,
    });
    const hwMesh = new T.Mesh(hwGeo, hwMat);
    hwMesh.name = 'rotor_sling_hardware_ramp_batch';
    hwMesh.frustumCulled = false;
    hwMesh.renderOrder = 4;
    hwMesh.visible = false;
    this._vfxGroup.add(hwMesh);
    this._hwBatch = {
      mesh: hwMesh,
      geo: hwGeo,
      mat: hwMat,
      pos: hwPos,
      norm: hwNorm,
      col: hwCol,
      fade: hwFade,
      posAttr: hwPosAttr,
      normAttr: hwNormAttr,
      colAttr: hwColAttr,
      fadeAttr: hwFadeAttr,
      maxVerts: maxHwVerts,
      count: 0,
    };

    // 3. 贴地旋翼下洗尘环合批（1 DC）
    const maxDwVerts = MAX_DOWNWASH_BATCH * DW_VERTS_PER_SOURCE;
    const dwPos = new Float32Array(maxDwVerts * 3);
    const dwLocal = new Float32Array(maxDwVerts * 2);
    const dwParams = new Float32Array(maxDwVerts * 4);
    const dwGeo = new T.BufferGeometry();
    const dwPosAttr = new T.BufferAttribute(dwPos, 3).setUsage(T.DynamicDrawUsage);
    const dwLocalAttr = new T.BufferAttribute(dwLocal, 2).setUsage(T.DynamicDrawUsage);
    const dwParamsAttr = new T.BufferAttribute(dwParams, 4).setUsage(T.DynamicDrawUsage);
    dwGeo.setAttribute('position', dwPosAttr);
    dwGeo.setAttribute('aLocalXZ', dwLocalAttr);
    dwGeo.setAttribute('aParams', dwParamsAttr);
    dwGeo.setDrawRange(0, 0);
    const dwMat = new T.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uLinearOutput: { value: this.linearOutput ? 1.0 : 0.0 },
        uBloomCap: { value: BLOOM_SAFE_LINEAR_CAP },
      },
      vertexShader: DOWNWASH_RING_VERT_SHADER,
      fragmentShader: DOWNWASH_RING_FRAG_SHADER,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: T.DoubleSide,
    });
    const dwMesh = new T.Mesh(dwGeo, dwMat);
    dwMesh.name = 'rotor_downwash_rings_batch';
    dwMesh.frustumCulled = false;
    dwMesh.renderOrder = 2;
    dwMesh.visible = false;
    this._vfxGroup.add(dwMesh);
    this._dwBatch = {
      mesh: dwMesh,
      geo: dwGeo,
      mat: dwMat,
      pos: dwPos,
      local: dwLocal,
      params: dwParams,
      posAttr: dwPosAttr,
      localAttr: dwLocalAttr,
      paramsAttr: dwParamsAttr,
      maxVerts: maxDwVerts,
      count: 0,
    };

    // 4. 3D 翻滚下洗沙尘与尾舱快卸尘浪粒子池合批（1 DC）
    const maxDustVerts = this.maxDustParticles * 6;
    const dsPos = new Float32Array(maxDustVerts * 3);
    const dsCol = new Float32Array(maxDustVerts * 4);
    const dsUv = new Float32Array(maxDustVerts * 2);
    const dsMeta = new Float32Array(maxDustVerts * 4);
    const dsGeo = new T.BufferGeometry();
    const dsPosAttr = new T.BufferAttribute(dsPos, 3).setUsage(T.DynamicDrawUsage);
    const dsColAttr = new T.BufferAttribute(dsCol, 4).setUsage(T.DynamicDrawUsage);
    const dsUvAttr = new T.BufferAttribute(dsUv, 2).setUsage(T.DynamicDrawUsage);
    const dsMetaAttr = new T.BufferAttribute(dsMeta, 4).setUsage(T.DynamicDrawUsage);
    dsGeo.setAttribute('position', dsPosAttr);
    dsGeo.setAttribute('aCol', dsColAttr);
    dsGeo.setAttribute('uv', dsUvAttr);
    dsGeo.setAttribute('aMeta', dsMetaAttr);
    dsGeo.setDrawRange(0, 0);
    const dsMat = new T.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: this.sunDir },
        uLinearOutput: { value: this.linearOutput ? 1.0 : 0.0 },
        uBloomCap: { value: BLOOM_SAFE_LINEAR_CAP },
      },
      vertexShader: DUST_VERT_SHADER,
      fragmentShader: DUST_FRAG_SHADER,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: T.DoubleSide,
    });
    const dsMesh = new T.Mesh(dsGeo, dsMat);
    dsMesh.name = 'rotor_downwash_dust_batch';
    dsMesh.frustumCulled = false;
    dsMesh.renderOrder = 9;
    dsMesh.visible = false;
    this._vfxGroup.add(dsMesh);
    this._dustBatch = {
      mesh: dsMesh,
      geo: dsGeo,
      mat: dsMat,
      pos: dsPos,
      col: dsCol,
      uv: dsUv,
      meta: dsMeta,
      posAttr: dsPosAttr,
      colAttr: dsColAttr,
      uvAttr: dsUvAttr,
      metaAttr: dsMetaAttr,
      maxVerts: maxDustVerts,
      count: 0,
    };
  }

  groundYAt(x, z) {
    const fx = Number.isFinite(x) ? x : 0;
    const fz = Number.isFinite(z) ? z : 0;
    let raw = 0;
    if (typeof this.support?.safeHeightAt === 'function') {
      raw = this.support.safeHeightAt(fx, fz);
    } else if (typeof this.support?.heightAt === 'function') {
      raw = this.support.heightAt(fx, fz);
    }
    return Number.isFinite(raw) ? raw : 0;
  }

  setLinearOutput(flag) {
    const next = Boolean(flag);
    this.linearOutput = next;
    const val = next ? 1.0 : 0.0;
    if (this._cableBatch) this._cableBatch.mat.uniforms.uLinearOutput.value = val;
    if (this._hwBatch) this._hwBatch.mat.uniforms.uLinearOutput.value = val;
    if (this._dwBatch) this._dwBatch.mat.uniforms.uLinearOutput.value = val;
    if (this._dustBatch) this._dustBatch.mat.uniforms.uLinearOutput.value = val;
  }

  setSunDirection(dir) {
    if (!dir) return;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    if (Array.isArray(dir)) {
      dx = Number(dir[0]);
      dy = Number(dir[1]);
      dz = Number(dir[2]);
    } else if (typeof dir === 'object') {
      dx = Number(dir.x);
      dy = Number(dir.y);
      dz = Number(dir.z);
    }
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return;
    const nx = dx / len;
    const ny = dy / len;
    const nz = dz / len;
    if (typeof this.sunDir.set === 'function') {
      this.sunDir.set(nx, ny, nz);
    } else {
      this.sunDir.x = nx;
      this.sunDir.y = ny;
      this.sunDir.z = nz;
    }
  }

  setWindConfig(patch = {}) {
    if (patch && typeof patch === 'object') {
      if (Number.isFinite(Number(patch.speedMps))) this.windConfig.speedMps = clamp(Number(patch.speedMps), 0, 24);
      if (Number.isFinite(Number(patch.dirDeg))) this.windConfig.dirDeg = Number(patch.dirDeg);
      if (Number.isFinite(Number(patch.gustStrength))) this.windConfig.gustStrength = clamp(Number(patch.gustStrength), 0, 1.5);
    }
    return { ...this.windConfig };
  }

  createSlingSlot({
    id = '',
    deliveryMode = 'long_sling',
    tier = 'ch53',
    hookIndex = 0,
    dualCargo = false,
    vehicleDims = null,
    payloadClass = 'medium',
    slingLengthM = null,
    retractSec = null,
    spreaderWidthM = null,
  } = {}) {
    if (this._disposed) return null;
    const key = (typeof id === 'string' && id.trim()) ? id.trim() : `sling_${++this._seq}`;
    let slot = this._slingById.get(key) || null;
    if (!slot) {
      for (let i = 0; i < this.maxSlings; i += 1) {
        if (!this._slings[i].active) {
          slot = this._slings[i];
          break;
        }
      }
      if (!slot) {
        // 回收最老的已脱钩或最老槽位
        let pick = this._slings[0];
        let bestScore = -1;
        for (let i = 0; i < this.maxSlings; i += 1) {
          const cand = this._slings[i];
          const sc = (cand.unhooked ? 10000 : 0) + cand.ageSec;
          if (sc > bestScore) {
            bestScore = sc;
            pick = cand;
          }
        }
        if (pick.active && pick.id) this._slingById.delete(pick.id);
        slot = pick;
      }
    }

    const prof = resolveSlingProfileSpec(deliveryMode);
    const cLen = Number.isFinite(Number(slingLengthM)) ? Math.max(0, Number(slingLengthM)) : prof.cableLengthM;
    const dims = vehicleDims || defaultDimsForPayloadClass(payloadClass);

    slot.active = true;
    slot.id = key;
    slot.profile = prof;
    slot.deliveryMode = prof.mode;
    slot.tier = String(tier || 'ch53');
    slot.hookIndex = Math.max(0, Math.floor(Number(hookIndex) || 0));
    slot.dualCargo = Boolean(dualCargo);
    slot.payloadNode = null;
    slot.payloadClass = String(payloadClass || 'medium');
    slot.dims.halfW = clamp(Number(dims.halfW) || 1.3, 0.75, 2.3);
    slot.dims.height = clamp(Number(dims.height) || 2.3, 1.3, 3.8);
    slot.dims.halfL = clamp(Number(dims.halfL) || 2.8, 1.4, 4.6);
    slot.cableLengthM = cLen;
    slot.currentCableLenM = cLen;
    slot.leftHookX = 0;
    slot.leftHookY = 0;
    slot.leftHookZ = 0;
    slot.rightHookX = 0;
    slot.rightHookY = 0;
    slot.rightHookZ = 0;
    slot.leftAircraftYaw = 0;
    slot.rightAircraftYaw = 0;
    slot.spreaderWidthM = (Number.isFinite(Number(spreaderWidthM)) && Number(spreaderWidthM) > 1.0)
      ? clamp(Number(spreaderWidthM), 2.5, 10.0)
      : (prof.spreaderWidthM || 6.4);
    slot.attached = false;
    slot.unhooked = false;
    slot.retracting = false;
    slot.retractProgress = 0;
    slot.retractDurationSec = (Number.isFinite(Number(retractSec)) && Number(retractSec) > 0)
      ? clamp(Number(retractSec), 0.15, 3.0)
      : (prof.retractSec || 0.7);
    slot.ageSec = 0;
    slot.pendulum.anglePitch = 0;
    slot.pendulum.angleRoll = 0;
    slot.pendulum.velPitch = 0;
    slot.pendulum.velRoll = 0;
    slot.pendulum.offsetX = 0;
    slot.pendulum.offsetY = -cLen;
    slot.pendulum.offsetZ = 0;
    slot.pendulum.pitchRad = 0;
    slot.pendulum.rollRad = 0;
    slot.pendulum.effectiveLenM = cLen;

    this._slingById.set(key, slot);
    return slot.id;
  }

  attachPayloadNode(slotId, payloadNode, payloadClass = 'light', unitMeta = null) {
    const slot = this._slingById.get(slotId);
    if (!slot || !slot.active) return false;
    slot.payloadClass = String(payloadClass || slot.payloadClass);
    const dims = extractDimsFromMeta(unitMeta, slot.payloadClass);
    if (payloadNode && this.THREE && typeof this.THREE.Box3 === 'function') {
      try {
        payloadNode.updateMatrixWorld?.(true);
        const box = new this.THREE.Box3().setFromObject(payloadNode);
        const sx = box.max.x - box.min.x;
        const sy = box.max.y - box.min.y;
        const sz = box.max.z - box.min.z;
        if (Number.isFinite(sx) && Number.isFinite(sy) && Number.isFinite(sz) && sx > 0.4 && sx < 12 && sz > 0.4 && sz < 16) {
          dims.halfW = clamp(sx * 0.42, 0.85, 2.2);
          dims.height = clamp(sy * 0.92, 1.4, 3.6);
          dims.halfL = clamp(sz * 0.40, 1.5, 4.4);
        }
      } catch {
        // 保留 unitMeta / payloadClass 兜底尺寸
      }
    }
    slot.dims.halfW = dims.halfW;
    slot.dims.height = dims.height;
    slot.dims.halfL = dims.halfL;
    slot.payloadNode = payloadNode || null;
    slot.attached = Boolean(payloadNode);
    if (slot.payloadNode) {
      if (this.root && slot.payloadNode.parent !== this.root) {
        this.root.add(slot.payloadNode);
      }
      if (slot.payloadNode.rotation) {
        slot.payloadNode.rotation.order = 'YXZ';
      }
      slot.payloadNode.visible = true;
    }
    return true;
  }

  updateSlingSlot(slotId, patch = {}) {
    const slot = this._slingById.get(slotId);
    if (!slot || !slot.active || !patch) return false;
    if (Number.isFinite(patch.hookX)) slot.hookX = patch.hookX;
    if (Number.isFinite(patch.hookY)) slot.hookY = patch.hookY;
    if (Number.isFinite(patch.hookZ)) slot.hookZ = patch.hookZ;
    if (Number.isFinite(patch.foreHookX)) slot.foreHookX = patch.foreHookX;
    if (Number.isFinite(patch.foreHookY)) slot.foreHookY = patch.foreHookY;
    if (Number.isFinite(patch.foreHookZ)) slot.foreHookZ = patch.foreHookZ;
    if (Number.isFinite(patch.aftHookX)) slot.aftHookX = patch.aftHookX;
    if (Number.isFinite(patch.aftHookY)) slot.aftHookY = patch.aftHookY;
    if (Number.isFinite(patch.aftHookZ)) slot.aftHookZ = patch.aftHookZ;
    if (Number.isFinite(patch.leftHookX)) slot.leftHookX = patch.leftHookX;
    if (Number.isFinite(patch.leftHookY)) slot.leftHookY = patch.leftHookY;
    if (Number.isFinite(patch.leftHookZ)) slot.leftHookZ = patch.leftHookZ;
    if (Number.isFinite(patch.rightHookX)) slot.rightHookX = patch.rightHookX;
    if (Number.isFinite(patch.rightHookY)) slot.rightHookY = patch.rightHookY;
    if (Number.isFinite(patch.rightHookZ)) slot.rightHookZ = patch.rightHookZ;
    if (Number.isFinite(patch.aircraftYaw)) slot.aircraftYaw = patch.aircraftYaw;
    if (Number.isFinite(patch.leftAircraftYaw)) slot.leftAircraftYaw = patch.leftAircraftYaw;
    if (Number.isFinite(patch.rightAircraftYaw)) slot.rightAircraftYaw = patch.rightAircraftYaw;
    if (Number.isFinite(patch.spreaderWidthM)) slot.spreaderWidthM = clamp(patch.spreaderWidthM, 2.5, 10.0);
    if (Number.isFinite(patch.cargoX)) slot.cargoX = patch.cargoX;
    if (Number.isFinite(patch.cargoY)) slot.cargoY = patch.cargoY;
    if (Number.isFinite(patch.cargoZ)) slot.cargoZ = patch.cargoZ;
    if (Number.isFinite(patch.cargoYaw)) slot.cargoYaw = patch.cargoYaw;
    if (Number.isFinite(patch.cargoPitchRad)) slot.cargoPitchRad = patch.cargoPitchRad;
    if (Number.isFinite(patch.cargoRollRad)) slot.cargoRollRad = patch.cargoRollRad;
    if (Number.isFinite(patch.currentCableLenM)) slot.currentCableLenM = Math.max(0, patch.currentCableLenM);
    if (typeof patch.unhooked === 'boolean') slot.unhooked = patch.unhooked;
    if (typeof patch.retracting === 'boolean') slot.retracting = patch.retracting;

    if (slot.payloadNode && !slot.unhooked) {
      slot.payloadNode.visible = true;
      slot.payloadNode.position?.set?.(slot.cargoX, slot.cargoY, slot.cargoZ);
      if (slot.payloadNode.rotation) {
        slot.payloadNode.rotation.order = 'YXZ';
        slot.payloadNode.rotation.set(slot.cargoPitchRad, slot.cargoYaw, slot.cargoRollRad);
      }
    }
    return true;
  }

  releasePayloadNode(slotId, targetPos, facingYaw = 0) {
    const slot = this._slingById.get(slotId);
    if (!slot || !slot.active) return false;
    if (slot.payloadNode) {
      if (this.root && slot.payloadNode.parent !== this.root) {
        this.root.add(slot.payloadNode);
      }
      if (targetPos && slot.payloadNode.position?.set) {
        slot.payloadNode.position.set(targetPos.x, targetPos.y, targetPos.z);
      }
      if (slot.payloadNode.rotation) {
        slot.payloadNode.rotation.order = 'YXZ';
        slot.payloadNode.rotation.set(0, Number.isFinite(facingYaw) ? facingYaw : 0, 0);
      }
    }
    slot.payloadNode = null;
    slot.attached = false;
    slot.unhooked = true;
    slot.retracting = true;
    slot.retractProgress = 0;
    return true;
  }

  removeSlingSlot(slotId) {
    const slot = this._slingById.get(slotId);
    if (!slot) return false;
    this._slingById.delete(slotId);
    slot.active = false;
    slot.id = '';
    slot.payloadNode = null;
    slot.attached = false;
    slot.unhooked = false;
    slot.retracting = false;
    return true;
  }

  updateRampState(flightId, patch = {}) {
    if (this._disposed || !flightId) return false;
    let slot = this._rampByFlightId.get(flightId) || null;
    if (!slot) {
      for (let i = 0; i < this.maxRamps; i += 1) {
        if (!this._ramps[i].active) {
          slot = this._ramps[i];
          break;
        }
      }
      if (!slot) slot = this._ramps[0];
      if (slot.active && slot.flightId) this._rampByFlightId.delete(slot.flightId);
      slot.active = true;
      slot.flightId = flightId;
      slot.emitAccSec = 0;
      this._rampByFlightId.set(flightId, slot);
    }
    if (typeof patch.active === 'boolean') slot.active = patch.active;
    if (Number.isFinite(patch.x)) slot.x = patch.x;
    if (Number.isFinite(patch.y)) slot.y = patch.y;
    if (Number.isFinite(patch.z)) slot.z = patch.z;
    if (Number.isFinite(patch.yaw)) slot.yaw = patch.yaw;
    if (Number.isFinite(patch.pitchDeg)) slot.pitchDeg = patch.pitchDeg;
    if (Number.isFinite(patch.rollDeg)) slot.rollDeg = patch.rollDeg;
    if (Number.isFinite(patch.rampOpen01)) slot.rampOpen01 = clamp(patch.rampOpen01, 0, 1);
    if (Number.isFinite(patch.groundY)) slot.groundY = patch.groundY;
    if (Number.isFinite(patch.propwashStrength)) slot.propwashStrength = clamp(patch.propwashStrength, 0, 1.5);
    if (!slot.active) {
      this._rampByFlightId.delete(flightId);
      slot.flightId = '';
    }
    return true;
  }

  clearRampState(flightId) {
    const slot = this._rampByFlightId.get(flightId);
    if (!slot) return false;
    this._rampByFlightId.delete(flightId);
    slot.active = false;
    slot.flightId = '';
    slot.rampOpen01 = 0;
    slot.propwashStrength = 0;
    return true;
  }

  spawnTouchdownDustBurst(x, z, groundY = null, power = 1.0) {
    if (this._disposed) return;
    const gy = Number.isFinite(groundY) ? groundY : this.groundYAt(x, z);
    const count = Math.round(16 * clamp(power, 0.5, 1.6));
    for (let k = 0; k < count; k += 1) {
      const p = this._allocDustParticle();
      if (!p) break;
      const a = (k / Math.max(1, count)) * TWO_PI + (nextRand01(this._rng) - 0.5) * 0.35;
      const spd = (5.5 + nextRand01(this._rng) * 7.5) * clamp(power, 0.6, 1.4);
      const r0 = 1.4 + nextRand01(this._rng) * 1.4;
      p.active = true;
      p.groundY = gy;
      p.x = x + Math.cos(a) * r0;
      p.y = gy + 0.45 + nextRand01(this._rng) * 0.45;
      p.z = z + Math.sin(a) * r0;
      p.vx = Math.cos(a) * spd;
      p.vy = 0.8 + nextRand01(this._rng) * 1.5;
      p.vz = Math.sin(a) * spd;
      p.size = 0.85 + nextRand01(this._rng) * 0.65;
      p.maxSize = 2.6 + nextRand01(this._rng) * 1.1;
      p.growRate = 1.4;
      p.rot = nextRand01(this._rng) * TWO_PI;
      p.rotVel = (nextRand01(this._rng) - 0.5) * 2.2;
      p.seed = nextRand01(this._rng) * 25.0;
      p.age = 0;
      p.ttl = 1.15 + nextRand01(this._rng) * 0.55;
      p.baseAlpha = 0.46;
      p.cr = 0.36;
      p.cg = 0.29;
      p.cb = 0.21;
    }
  }

  _allocDustParticle() {
    let oldestIdx = -1;
    let oldestRatio = -1;
    for (let i = 0; i < this.maxDustParticles; i += 1) {
      const p = this._dustPool[i];
      if (!p.active) return p;
      const ratio = p.age / Math.max(0.1, p.ttl);
      if (ratio > oldestRatio) {
        oldestRatio = ratio;
        oldestIdx = i;
      }
    }
    return oldestIdx >= 0 ? this._dustPool[oldestIdx] : null;
  }

  _spawnDownwashDustPuff(src, gy, simClock) {
    const p = this._allocDustParticle();
    if (!p) return;
    const r1 = nextRand01(this._rng);
    const r2 = nextRand01(this._rng);
    const r3 = nextRand01(this._rng);
    const az = r1 * TWO_PI;
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    const radius = (3.4 + r2 * 4.8) * clamp((src.radiusM || 13.5) / 13.5, 0.75, 1.3);
    const outSpd = (5.0 + r3 * 6.5) * clamp(src.intensity, 0.35, 1.45);

    p.active = true;
    p.groundY = gy;
    p.x = src.x + ca * radius;
    p.y = gy + 0.40 + r2 * 0.45;
    p.z = src.z + sa * radius;
    // 径向吹出 + 微弱切向涡流
    p.vx = ca * outSpd - sa * 1.4 * src.intensity;
    p.vy = 0.45 + r3 * 0.95;
    p.vz = sa * outSpd + ca * 1.4 * src.intensity;
    p.size = 0.72 + r2 * 0.50;
    p.maxSize = 2.4 + r3 * 1.1;
    p.growRate = 1.25;
    p.rot = r1 * TWO_PI;
    p.rotVel = (r2 - 0.5) * 2.6;
    p.seed = r3 * 25.0 + (simClock % 7.0);
    p.age = 0;
    p.ttl = 1.15 + r2 * 0.55;
    p.baseAlpha = clamp(0.24 + src.intensity * 0.22, 0.14, 0.48);
    p.cr = 0.36;
    p.cg = 0.30;
    p.cb = 0.22;
  }

  _spawnRampPropwashPuff(ramp) {
    const p = this._allocDustParticle();
    if (!p) return;
    const r1 = nextRand01(this._rng);
    const r2 = nextRand01(this._rng);
    const fwdX = Math.sin(ramp.yaw);
    const fwdZ = Math.cos(ramp.yaw);
    const leftX = Math.cos(ramp.yaw);
    const leftZ = -Math.sin(ramp.yaw);

    const backDist = 8.2 + r1 * 3.0;
    const side = (r2 - 0.5) * 2.8;
    const wx = ramp.x - fwdX * backDist + leftX * side;
    const wz = ramp.z - fwdZ * backDist + leftZ * side;
    const gy = this.groundYAt(wx, wz);

    const blastSpd = 10.5 + r1 * 6.5;
    p.active = true;
    p.groundY = gy;
    p.x = wx;
    p.y = gy + 0.45 + r2 * 0.5;
    p.z = wz;
    p.vx = -fwdX * blastSpd + leftX * (r2 - 0.5) * 4.5;
    p.vy = 0.75 + r1 * 1.1;
    p.vz = -fwdZ * blastSpd + leftZ * (r2 - 0.5) * 4.5;
    p.size = 0.80 + r2 * 0.45;
    p.maxSize = 2.8 + r1 * 1.0;
    p.growRate = 1.5;
    p.rot = r1 * TWO_PI;
    p.rotVel = (r2 - 0.5) * 3.2;
    p.seed = r2 * 21.0;
    p.age = 0;
    p.ttl = 1.05 + r1 * 0.45;
    p.baseAlpha = 0.42;
    p.cr = 0.39;
    p.cg = 0.32;
    p.cb = 0.23;
  }

  // ==================== 零分配钢索线段与硬件写入 ====================
  _pushCableSegment(ax, ay, az, bx, by, bz, halfWidth, cr, cg, cb, sagM = 0) {
    const b = this._cableBatch;
    if (!b) return;
    const segs = sagM > 0.01 ? 3 : 1;
    if (b.count + segs * 6 > b.maxVerts) return;

    const camX = this._camPos[0];
    const camY = this._camPos[1];
    const camZ = this._camPos[2];

    for (let s = 0; s < segs; s += 1) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const sag0 = sagM > 0.01 ? Math.sin(t0 * Math.PI) * sagM : 0;
      const sag1 = sagM > 0.01 ? Math.sin(t1 * Math.PI) * sagM : 0;

      const p0x = lerp(ax, bx, t0);
      const p0y = lerp(ay, by, t0) - sag0;
      const p0z = lerp(az, bz, t0);
      const p1x = lerp(ax, bx, t1);
      const p1y = lerp(ay, by, t1) - sag1;
      const p1z = lerp(az, bz, t1);

      const dx = p1x - p0x;
      const dy = p1y - p0y;
      const dz = p1z - p0z;
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-4) continue;

      const mx = (p0x + p1x) * 0.5;
      const my = (p0y + p1y) * 0.5;
      const mz = (p0z + p1z) * 0.5;
      const vx = camX - mx;
      const vy = camY - my;
      const vz = camZ - mz;

      let sx = dy * vz - dz * vy;
      let sy = dz * vx - dx * vz;
      let sz = dx * vy - dy * vx;
      let sl = Math.hypot(sx, sy, sz);
      if (sl < 1e-4) {
        sx = 1; sy = 0; sz = 0; sl = 1;
      }
      sx = (sx / sl) * halfWidth;
      sy = (sy / sl) * halfWidth;
      sz = (sz / sl) * halfWidth;

      const shade = clamp(0.65 + 0.35 * ((dy / len) * 0.35 + 0.65), 0.35, 1.0);

      this._pushCableVert(b, p0x - sx, p0y - sy, p0z - sz, cr, cg, cb, shade, 0, t0);
      this._pushCableVert(b, p0x + sx, p0y + sy, p0z + sz, cr, cg, cb, shade, 1, t0);
      this._pushCableVert(b, p1x + sx, p1y + sy, p1z + sz, cr, cg, cb, shade, 1, t1);

      this._pushCableVert(b, p0x - sx, p0y - sy, p0z - sz, cr, cg, cb, shade, 0, t0);
      this._pushCableVert(b, p1x + sx, p1y + sy, p1z + sz, cr, cg, cb, shade, 1, t1);
      this._pushCableVert(b, p1x - sx, p1y - sy, p1z - sz, cr, cg, cb, shade, 0, t1);
    }
  }

  _pushCableVert(b, x, y, z, cr, cg, cb, shade, u, v) {
    const i = b.count;
    const i2 = i * 2;
    const i3 = i * 3;
    b.pos[i3] = x;
    b.pos[i3 + 1] = y;
    b.pos[i3 + 2] = z;
    b.col[i3] = cr;
    b.col[i3 + 1] = cg;
    b.col[i3 + 2] = cb;
    b.shade[i] = shade;
    b.uv[i2] = u;
    b.uv[i2 + 1] = v;
    b.count = i + 1;
  }

  _pushHwVert(x, y, z, nx, ny, nz, cr, cg, cb, fade) {
    const b = this._hwBatch;
    if (!b || b.count >= b.maxVerts) return;
    const i = b.count;
    const i3 = i * 3;
    b.pos[i3] = x;
    b.pos[i3 + 1] = y;
    b.pos[i3 + 2] = z;
    b.norm[i3] = nx;
    b.norm[i3 + 1] = ny;
    b.norm[i3 + 2] = nz;
    b.col[i3] = cr;
    b.col[i3 + 1] = cg;
    b.col[i3 + 2] = cb;
    b.fade[i] = fade;
    b.count = i + 1;
  }

  _pushHwQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, cr, cg, cb, fade) {
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    this._pushHwVert(ax, ay, az, nx, ny, nz, cr, cg, cb, fade);
    this._pushHwVert(bx, by, bz, nx, ny, nz, cr, cg, cb, fade);
    this._pushHwVert(cx, cy, cz, nx, ny, nz, cr, cg, cb, fade);
    this._pushHwVert(ax, ay, az, nx, ny, nz, cr, cg, cb, fade);
    this._pushHwVert(cx, cy, cz, nx, ny, nz, cr, cg, cb, fade);
    this._pushHwVert(dx, dy, dz, nx, ny, nz, cr, cg, cb, fade);
  }

  _pushHwBox(ox, oy, oz, yaw, rx, rz, hw, hh, hl, cr, cg, cb, fade) {
    const pt = this._hwPtTmp || (this._hwPtTmp = new Float32Array(24));
    transformLocalYXZInto(-hw, -hh, -hl, ox, oy, oz, yaw, rx, rz, pt, 0);
    transformLocalYXZInto(hw, -hh, -hl, ox, oy, oz, yaw, rx, rz, pt, 3);
    transformLocalYXZInto(hw, -hh, hl, ox, oy, oz, yaw, rx, rz, pt, 6);
    transformLocalYXZInto(-hw, -hh, hl, ox, oy, oz, yaw, rx, rz, pt, 9);
    transformLocalYXZInto(-hw, hh, -hl, ox, oy, oz, yaw, rx, rz, pt, 12);
    transformLocalYXZInto(hw, hh, -hl, ox, oy, oz, yaw, rx, rz, pt, 15);
    transformLocalYXZInto(hw, hh, hl, ox, oy, oz, yaw, rx, rz, pt, 18);
    transformLocalYXZInto(-hw, hh, hl, ox, oy, oz, yaw, rx, rz, pt, 21);

    const q = (a, b, c, d, shade) => {
      this._pushHwQuad(
        pt[a], pt[a + 1], pt[a + 2],
        pt[b], pt[b + 1], pt[b + 2],
        pt[c], pt[c + 1], pt[c + 2],
        pt[d], pt[d + 1], pt[d + 2],
        cr * shade, cg * shade, cb * shade, fade,
      );
    };
    q(12, 15, 18, 21, 1.04); // top
    q(9, 6, 3, 0, 0.62);    // bottom
    q(21, 18, 6, 9, 0.92);  // +z
    q(15, 12, 0, 3, 0.80);  // -z
    q(18, 15, 3, 6, 0.88);  // +x
    q(12, 21, 9, 0, 0.82);  // -x
  }

  _writeSlingVisuals(slot) {
    const prof = slot.profile;
    const len = slot.currentCableLenM;
    if (len <= 0.12) return;

    const fade = slot.retracting ? (1.0 - smoothstep(0.75, 1.0, slot.retractProgress)) : 1.0;
    if (fade <= 0.02) return;

    const scaleLen = slot.retracting ? (1.0 - smoothstep(0.0, 1.0, slot.retractProgress)) : 1.0;
    const effLen = len * scaleLen;
    if (effLen <= 0.12) return;

    // 0. 双机协同超重联合吊运（V-22 / CH-53 / CH-47 双机 + 公共大型 Spreader Bar）
    if (prof.mode === 'tandem_heavy_sling') {
      const lx = slot.leftHookX || slot.hookX;
      const ly = slot.leftHookY || slot.hookY;
      const lz = slot.leftHookZ || slot.hookZ;
      const rx = slot.rightHookX || slot.hookX;
      const ry = slot.rightHookY || slot.hookY;
      const rz = slot.rightHookZ || slot.hookZ;
      const lYaw = slot.leftAircraftYaw || slot.aircraftYaw;
      const rYaw = slot.rightAircraftYaw || slot.aircraftYaw;

      this._pushHwBox(lx, ly, lz, lYaw, 0, 0, 0.24, 0.16, 0.24, 0.16, 0.18, 0.20, fade);
      this._pushHwBox(rx, ry, rz, rYaw, 0, 0, 0.24, 0.16, 0.24, 0.16, 0.18, 0.20, fade);

      const midHookX = (lx + rx) * 0.5;
      const midHookY = (ly + ry) * 0.5;
      const midHookZ = (lz + rz) * 0.5;
      const dxLR = rx - lx;
      const dzLR = rz - lz;
      const distLR = Math.hypot(dxLR, dzLR);
      const ux = distLR > 0.1 ? (dxLR / distLR) : Math.cos(slot.aircraftYaw);
      const uz = distLR > 0.1 ? (dzLR / distLR) : -Math.sin(slot.aircraftYaw);
      const barYaw = Math.atan2(-uz, ux);
      const spHalf = clamp((slot.spreaderWidthM || 6.4) * 0.5, 2.2, 4.2);

      if (!slot.unhooked) {
        const anc = slot._anchorTmp;
        const hw = slot.dims.halfW * 0.80;
        const hl = slot.dims.halfL * 0.74;
        const topY = slot.dims.height;
        transformLocalYXZInto(-hw, topY, hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 0);
        transformLocalYXZInto(hw, topY, hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 3);
        transformLocalYXZInto(-hw, topY, -hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 6);
        transformLocalYXZInto(hw, topY, -hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 9);

        const cxTop = (anc[0] + anc[3] + anc[6] + anc[9]) * 0.25;
        const cyTop = (anc[1] + anc[4] + anc[7] + anc[10]) * 0.25;
        const czTop = (anc[2] + anc[5] + anc[8] + anc[11]) * 0.25;
        const bridleH = Math.min(prof.bridleLenM || 3.4, Math.max(1.4, (midHookY - cyTop) * 0.34));
        const spY = Math.min(midHookY - 1.2, cyTop + bridleH);
        const spX = lerp(cxTop, midHookX, 0.28);
        const spZ = lerp(czTop, midHookZ, 0.28);

        const sLX = spX - ux * spHalf;
        const sLZ = spZ - uz * spHalf;
        const sRX = spX + ux * spHalf;
        const sRZ = spZ + uz * spHalf;

        // 左右两机斜向承重主钢缆
        this._pushCableSegment(lx, ly, lz, sLX, spY + 0.14, sLZ, 0.098, 0.28, 0.30, 0.33, 0.08);
        this._pushCableSegment(rx, ry, rz, sRX, spY + 0.14, sRZ, 0.098, 0.28, 0.30, 0.33, 0.08);

        // 公共大型均衡承重桁架横梁 + 两端卸扣
        this._pushHwBox(spX, spY, spZ, barYaw, slot.cargoPitchRad * 0.35, slot.cargoRollRad * 0.35, spHalf, 0.15, 0.19, 0.25, 0.24, 0.19, fade);
        this._pushHwBox(sLX, spY, sLZ, barYaw, 0, 0, 0.22, 0.20, 0.24, 0.20, 0.22, 0.24, fade);
        this._pushHwBox(sRX, spY, sRZ, barYaw, 0, 0, 0.22, 0.20, 0.24, 0.20, 0.22, 0.24, fade);

        // 4 根底盘吊索（按横向投影同侧配对，杜绝交叉 X 形）
        const fSwap = ((anc[0] - anc[3]) * ux + (anc[2] - anc[3 + 2]) * uz) > 0;
        const fLIdx = fSwap ? 3 : 0;
        const fRIdx = fSwap ? 0 : 3;
        const rSwap = ((anc[6] - anc[9]) * ux + (anc[8] - anc[11]) * uz) > 0;
        const rLIdx = rSwap ? 9 : 6;
        const rRIdx = rSwap ? 6 : 9;

        this._pushCableSegment(sLX, spY - 0.10, sLZ, anc[fLIdx], anc[fLIdx + 1], anc[fLIdx + 2], 0.064, 0.24, 0.26, 0.24, 0.04);
        this._pushCableSegment(sLX, spY - 0.10, sLZ, anc[rLIdx], anc[rLIdx + 1], anc[rLIdx + 2], 0.064, 0.24, 0.26, 0.24, 0.04);
        this._pushCableSegment(sRX, spY - 0.10, sRZ, anc[fRIdx], anc[fRIdx + 1], anc[fRIdx + 2], 0.064, 0.24, 0.26, 0.24, 0.04);
        this._pushCableSegment(sRX, spY - 0.10, sRZ, anc[rRIdx], anc[rRIdx + 1], anc[rRIdx + 2], 0.064, 0.24, 0.26, 0.24, 0.04);
      } else {
        // 同步脱钩收索：两机主索与公共均衡横梁整体匀速上收
        const tailDirX = -Math.sin(slot.aircraftYaw);
        const tailDirZ = -Math.cos(slot.aircraftYaw);
        const mainLen = Math.max(0.25, effLen - (prof.bridleLenM || 3.4) * scaleLen * 0.68);
        const spX = midHookX + tailDirX * (1.35 * scaleLen);
        const spY = midHookY - mainLen;
        const spZ = midHookZ + tailDirZ * (1.35 * scaleLen);
        const curHalf = spHalf * Math.max(0.45, scaleLen);
        const sLX = spX - ux * curHalf;
        const sLZ = spZ - uz * curHalf;
        const sRX = spX + ux * curHalf;
        const sRZ = spZ + uz * curHalf;
        this._pushCableSegment(lx, ly, lz, sLX, spY + 0.12, sLZ, 0.092, 0.28, 0.30, 0.33, 0.12);
        this._pushCableSegment(rx, ry, rz, sRX, spY + 0.12, sRZ, 0.092, 0.28, 0.30, 0.33, 0.12);
        this._pushHwBox(spX, spY, spZ, barYaw, 0, 0, curHalf, 0.13, 0.17, 0.25, 0.24, 0.19, fade);
      }
      return;
    }

    // 1. 纵列双钩 CH-47（非双车时：前钩直接出 2 索、后钩直接出 2 索至载具四角）
    if (prof.mode === 'dual_hook_sling' && !slot.dualCargo) {
      const fx = slot.foreHookX || slot.hookX;
      const fy = slot.foreHookY || slot.hookY;
      const fz = slot.foreHookZ || slot.hookZ;
      const ax = slot.aftHookX || slot.hookX;
      const ay = slot.aftHookY || slot.hookY;
      const az = slot.aftHookZ || slot.hookZ;

      this._pushHwBox(fx, fy, fz, slot.aircraftYaw, 0, 0, 0.20, 0.14, 0.20, 0.18, 0.20, 0.22, fade);
      this._pushHwBox(ax, ay, az, slot.aircraftYaw, 0, 0, 0.20, 0.14, 0.20, 0.18, 0.20, 0.22, fade);

      if (!slot.unhooked) {
        const anc = slot._anchorTmp;
        const hw = slot.dims.halfW * 0.78;
        const hl = slot.dims.halfL * 0.72;
        const topY = slot.dims.height;
        transformLocalYXZInto(-hw, topY, hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 0);
        transformLocalYXZInto(hw, topY, hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 3);
        transformLocalYXZInto(-hw, topY, -hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 6);
        transformLocalYXZInto(hw, topY, -hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 9);

        this._pushCableSegment(fx, fy, fz, anc[0], anc[1], anc[2], 0.068, 0.26, 0.28, 0.30, 0.06);
        this._pushCableSegment(fx, fy, fz, anc[3], anc[4], anc[5], 0.068, 0.26, 0.28, 0.30, 0.06);
        this._pushCableSegment(ax, ay, az, anc[6], anc[7], anc[8], 0.068, 0.26, 0.28, 0.30, 0.06);
        this._pushCableSegment(ax, ay, az, anc[9], anc[10], anc[11], 0.068, 0.26, 0.28, 0.30, 0.06);
      } else {
        // 脱钩后前后空钩随风微偏垂下收起
        const dropF = Math.min(effLen * 0.85, 6.2 * scaleLen);
        const tailDirX = -Math.sin(slot.aircraftYaw);
        const tailDirZ = -Math.cos(slot.aircraftYaw);
        const drift = 1.15 * scaleLen;
        this._pushCableSegment(fx, fy, fz, fx + tailDirX * drift, fy - dropF, fz + tailDirZ * drift, 0.072, 0.28, 0.30, 0.32, 0.14);
        this._pushCableSegment(ax, ay, az, ax + tailDirX * drift, ay - dropF, az + tailDirZ * drift, 0.072, 0.28, 0.30, 0.32, 0.14);
      }
      return;
    }

    // 2. 单挂点模式（CH-53K/E 长索、V-22 短索、CH-47 双车独立挂钩）
    const hx = slot.hookX;
    const hy = slot.hookY;
    const hz = slot.hookZ;
    this._pushHwBox(hx, hy, hz, slot.aircraftYaw, 0, 0, 0.22, 0.16, 0.22, 0.16, 0.18, 0.20, fade);

    if (!slot.unhooked) {
      const anc = slot._anchorTmp;
      const hw = slot.dims.halfW * 0.78;
      const hl = slot.dims.halfL * 0.72;
      const topY = slot.dims.height;
      transformLocalYXZInto(-hw, topY, hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 0);
      transformLocalYXZInto(hw, topY, hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 3);
      transformLocalYXZInto(-hw, topY, -hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 6);
      transformLocalYXZInto(hw, topY, -hl, slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad, anc, 9);

      const cxTop = (anc[0] + anc[3] + anc[6] + anc[9]) * 0.25;
      const cyTop = (anc[1] + anc[4] + anc[7] + anc[10]) * 0.25;
      const czTop = (anc[2] + anc[5] + anc[8] + anc[11]) * 0.25;

      const bridleH = Math.min(prof.bridleLenM || 3.2, Math.max(1.2, (hy - cyTop) * 0.36));
      const spX = lerp(cxTop, hx, clamp(bridleH / Math.max(0.5, hy - cyTop), 0.1, 0.45));
      const spY = Math.min(hy - 0.5, cyTop + bridleH);
      const spZ = lerp(czTop, hz, clamp(bridleH / Math.max(0.5, hy - cyTop), 0.1, 0.45));

      // 主钢缆 + 均衡器吊梁（低可见度橄榄枪钢）+ 4 根分索至载具四角
      this._pushCableSegment(hx, hy, hz, spX, spY, spZ, prof.mode === 'long_sling' ? 0.10 : 0.085, 0.28, 0.30, 0.33, 0.08);
      this._pushHwBox(spX, spY, spZ, slot.cargoYaw, slot.cargoPitchRad * 0.5, slot.cargoRollRad * 0.5, 0.34, 0.09, 0.34, 0.21, 0.23, 0.18, fade);

      for (let k = 0; k < 4; k += 1) {
        const j = k * 3;
        this._pushCableSegment(spX, spY - 0.06, spZ, anc[j], anc[j + 1], anc[j + 2], 0.056, 0.24, 0.25, 0.22, 0.04);
      }
    } else {
      // 脱钩收索：均衡器上收，4 根短分索收拢自然下垂
      const tailDirX = -Math.sin(slot.aircraftYaw);
      const tailDirZ = -Math.cos(slot.aircraftYaw);
      const mainLen = Math.max(0.2, effLen - (prof.bridleLenM || 3.0) * scaleLen * 0.7);
      const spX = hx + tailDirX * (1.25 * scaleLen);
      const spY = hy - mainLen;
      const spZ = hz + tailDirZ * (1.25 * scaleLen);
      this._pushCableSegment(hx, hy, hz, spX, spY, spZ, 0.09, 0.28, 0.30, 0.33, 0.12);
      this._pushHwBox(spX, spY, spZ, slot.aircraftYaw, 0, 0, 0.28, 0.08, 0.28, 0.21, 0.23, 0.18, fade);

      const tailDrop = (prof.bridleLenM || 3.0) * 0.65 * scaleLen;
      if (tailDrop > 0.15) {
        const s = 0.22 * scaleLen;
        this._pushCableSegment(spX, spY, spZ, spX - s, spY - tailDrop, spZ - s, 0.046, 0.22, 0.24, 0.22, 0.05);
        this._pushCableSegment(spX, spY, spZ, spX + s, spY - tailDrop, spZ + s, 0.046, 0.22, 0.24, 0.22, 0.05);
      }
    }
  }

  _writeRampVisual(ramp) {
    if (!ramp.active || ramp.rampOpen01 <= 0.02) return;
    const prof = SLING_PROFILE_SPECS.specops_ramp;
    const [hxOff, hyOff, hzOff] = prof.rampHingeOffset;
    const rx = -ramp.pitchDeg * DEG2RAD;
    const rz = -ramp.rollDeg * DEG2RAD;

    const pt = ramp._ptTmp;
    transformLocalYXZInto(hxOff, hyOff, hzOff, ramp.x, ramp.y, ramp.z, ramp.yaw, rx, rz, pt, 0);
    const hingeX = pt[0];
    const hingeY = pt[1];
    const hingeZ = pt[2];

    const fwdX = Math.sin(ramp.yaw);
    const fwdZ = Math.cos(ramp.yaw);
    const leftX = Math.cos(ramp.yaw);
    const leftZ = -Math.sin(ramp.yaw);

    const len = prof.rampLengthM;
    const hw = prof.rampWidthM * 0.5;
    const tipProbeX = hingeX - fwdX * len;
    const tipProbeZ = hingeZ - fwdZ * len;
    const tipGy = this.groundYAt(tipProbeX, tipProbeZ) + 0.08;
    const closedTipY = hingeY + 0.65;
    const openTipY = Math.max(tipGy, hingeY - 2.35);
    const tipY = lerp(closedTipY, openTipY, smoothstep(0, 1, ramp.rampOpen01));

    const ax = hingeX - leftX * hw;
    const az = hingeZ - leftZ * hw;
    const bx = hingeX + leftX * hw;
    const bz = hingeZ + leftZ * hw;
    const cx = tipProbeX + leftX * hw;
    const cz = tipProbeZ + leftZ * hw;
    const dx = tipProbeX - leftX * hw;
    const dz = tipProbeZ - leftZ * hw;

    // 钢质防滑跳板主面
    this._pushHwQuad(ax, hingeY, az, bx, hingeY, bz, cx, tipY, cz, dx, tipY, dz, 0.14, 0.15, 0.16, 1.0);
    // 两侧低矮折叠安全护边 + 克制暖琥珀安全灯条（严格 <= 1.05，不爆白）
    const railH = 0.24;
    this._pushHwQuad(ax, hingeY, az, dx, tipY, dz, dx, tipY + railH, dz, ax, hingeY + railH, az, 0.18, 0.19, 0.17, 1.0);
    this._pushHwQuad(bx, hingeY, bz, bx, hingeY + railH, bz, cx, tipY + railH, cz, cx, tipY, cz, 0.18, 0.19, 0.17, 1.0);

    const stOff = hw * 0.84;
    const stW = 0.09;
    for (const side of [-1, 1]) {
      const s0 = side * stOff - stW;
      const s1 = side * stOff + stW;
      this._pushHwQuad(
        hingeX + leftX * s0, hingeY + 0.03, hingeZ + leftZ * s0,
        hingeX + leftX * s1, hingeY + 0.03, hingeZ + leftZ * s1,
        tipProbeX + leftX * s1, tipY + 0.03, tipProbeZ + leftZ * s1,
        tipProbeX + leftX * s0, tipY + 0.03, tipProbeZ + leftZ * s0,
        0.58, 0.34, 0.06, 1.0,
      );
    }
  }

  _writeDownwashRing(src, idxSeed) {
    const db = this._dwBatch;
    if (!db || db.count + DW_VERTS_PER_SOURCE > db.maxVerts) return;
    if (!src || src.intensity <= 0.01) return;

    const prof = resolveSlingProfileSpec(src.deliveryMode || src.tier || 'long_sling');
    const radiusM = Number.isFinite(src.radiusM) ? src.radiusM : prof.downwashRadiusM;
    const shapeType = Number.isFinite(src.shapeType) ? src.shapeType : prof.downwashShape;
    const propwash = clamp(Number(src.propwash) || 0, 0, 1.5);
    const yaw = Number.isFinite(src.yaw) ? src.yaw : 0;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const span = radiusM * 1.15;

    for (let rz = 0; rz < DW_GRID_SEGS; rz += 1) {
      const nz0 = (rz / DW_GRID_SEGS) * 2.0 - 1.0;
      const nz1 = ((rz + 1) / DW_GRID_SEGS) * 2.0 - 1.0;
      const uZ0 = nz0 * 1.15;
      const uZ1 = nz1 * 1.15;
      const lz0 = nz0 * span;
      const lz1 = nz1 * span;

      for (let rx = 0; rx < DW_GRID_SEGS; rx += 1) {
        const nx0 = (rx / DW_GRID_SEGS) * 2.0 - 1.0;
        const nx1 = ((rx + 1) / DW_GRID_SEGS) * 2.0 - 1.0;
        const uX0 = nx0 * 1.15;
        const uX1 = nx1 * 1.15;
        const lx0 = nx0 * span;
        const lx1 = nx1 * span;

        const x00 = src.x + lx0 * cy + lz0 * sy;
        const z00 = src.z - lx0 * sy + lz0 * cy;
        const x10 = src.x + lx1 * cy + lz0 * sy;
        const z10 = src.z - lx1 * sy + lz0 * cy;
        const x11 = src.x + lx1 * cy + lz1 * sy;
        const z11 = src.z - lx1 * sy + lz1 * cy;
        const x01 = src.x + lx0 * cy + lz1 * sy;
        const z01 = src.z - lx0 * sy + lz1 * cy;

        const h00 = this.groundYAt(x00, z00) + 0.085;
        const h10 = this.groundYAt(x10, z10) + 0.085;
        const h11 = this.groundYAt(x11, z11) + 0.085;
        const h01 = this.groundYAt(x01, z01) + 0.085;

        this._pushDwVert(db, x00, h00, z00, uX0, uZ0, src.intensity, shapeType, propwash, idxSeed);
        this._pushDwVert(db, x01, h01, z01, uX0, uZ1, src.intensity, shapeType, propwash, idxSeed);
        this._pushDwVert(db, x11, h11, z11, uX1, uZ1, src.intensity, shapeType, propwash, idxSeed);

        this._pushDwVert(db, x00, h00, z00, uX0, uZ0, src.intensity, shapeType, propwash, idxSeed);
        this._pushDwVert(db, x11, h11, z11, uX1, uZ1, src.intensity, shapeType, propwash, idxSeed);
        this._pushDwVert(db, x10, h10, z10, uX1, uZ0, src.intensity, shapeType, propwash, idxSeed);
      }
    }
  }

  _pushDwVert(db, x, y, z, lx, lz, intensity, shapeType, propwash, phase) {
    const i = db.count;
    const i2 = i * 2;
    const i3 = i * 3;
    const i4 = i * 4;
    db.pos[i3] = x;
    db.pos[i3 + 1] = y;
    db.pos[i3 + 2] = z;
    db.local[i2] = lx;
    db.local[i2 + 1] = lz;
    db.params[i4] = intensity;
    db.params[i4 + 1] = shapeType;
    db.params[i4 + 2] = propwash;
    db.params[i4 + 3] = phase;
    db.count = i + 1;
  }

  _pushDustQuad(p, alpha, life01) {
    const sb = this._dustBatch;
    if (!sb || sb.count + 6 > sb.maxVerts) return;

    const px = p.x;
    const py = p.y;
    const pz = p.z;
    const seed = p.seed;
    const size = p.size;
    const rot = p.rot;

    this._pushDustVert(sb, px, py, pz, 0, 0, p.cr, p.cg, p.cb, alpha, seed, size, rot, life01);
    this._pushDustVert(sb, px, py, pz, 1, 0, p.cr, p.cg, p.cb, alpha, seed, size, rot, life01);
    this._pushDustVert(sb, px, py, pz, 1, 1, p.cr, p.cg, p.cb, alpha, seed, size, rot, life01);

    this._pushDustVert(sb, px, py, pz, 0, 0, p.cr, p.cg, p.cb, alpha, seed, size, rot, life01);
    this._pushDustVert(sb, px, py, pz, 1, 1, p.cr, p.cg, p.cb, alpha, seed, size, rot, life01);
    this._pushDustVert(sb, px, py, pz, 0, 1, p.cr, p.cg, p.cb, alpha, seed, size, rot, life01);
  }

  _pushDustVert(sb, x, y, z, u, v, r, g, bl, a, seed, sizeM, rotRad, life01) {
    const i = sb.count;
    const i2 = i * 2;
    const i3 = i * 3;
    const i4 = i * 4;
    sb.pos[i3] = x;
    sb.pos[i3 + 1] = y;
    sb.pos[i3 + 2] = z;
    sb.uv[i2] = u;
    sb.uv[i2 + 1] = v;
    sb.col[i4] = r;
    sb.col[i4 + 1] = g;
    sb.col[i4 + 2] = bl;
    sb.col[i4 + 3] = a;
    sb.meta[i4] = seed;
    sb.meta[i4 + 1] = sizeM;
    sb.meta[i4 + 2] = rotRad;
    sb.meta[i4 + 3] = life01;
    sb.count = i + 1;
  }

  stepAndRender(dtSec = 0.016, simClock = 0, { downwashSources = [], camera = null, windConfig = null } = {}) {
    if (this._disposed) return;
    const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0.016, 0.0, 0.1);
    const nowSec = Number.isFinite(simClock) ? simClock : 0;

    if (windConfig && typeof windConfig === 'object') {
      this.setWindConfig(windConfig);
    }

    if (camera && this._boundCamMatrix) {
      if (typeof camera.updateMatrixWorld === 'function') camera.updateMatrixWorld();
      if (camera.matrixWorld) {
        this._boundCamMatrix.copy(camera.matrixWorld);
        const e = this._boundCamMatrix.elements;
        this._camRight[0] = e[0]; this._camRight[1] = e[1]; this._camRight[2] = e[2];
        this._camUp[0] = e[4]; this._camUp[1] = e[5]; this._camUp[2] = e[6];
        this._camPos[0] = e[12]; this._camPos[1] = e[13]; this._camPos[2] = e[14];
      }
    }

    // 1. 推进吊具收索生命周期
    for (let i = 0; i < this.maxSlings; i += 1) {
      const slot = this._slings[i];
      if (!slot.active) continue;
      slot.ageSec += dt;
      if (slot.retracting) {
        slot.retractProgress = clamp(slot.retractProgress + dt / Math.max(0.2, slot.retractDurationSec), 0, 1);
        if (slot.retractProgress >= 1.0) {
          this.removeSlingSlot(slot.id);
        }
      }
    }

    // 2. 推进尾舱推进尘浪发射与下洗扬尘发射
    for (let i = 0; i < this.maxRamps; i += 1) {
      const r = this._ramps[i];
      if (!r.active || r.rampOpen01 <= 0.25 || r.propwashStrength <= 0.1) continue;
      r.emitAccSec += dt;
      if (r.emitAccSec >= 0.055) {
        r.emitAccSec -= 0.055;
        this._spawnRampPropwashPuff(r);
      }
    }

    if (Array.isArray(downwashSources) && downwashSources.length > 0 && dt > 0) {
      if (!this._dwEmitAcc) this._dwEmitAcc = 0;
      this._dwEmitAcc += dt;
      if (this._dwEmitAcc >= 0.055) {
        this._dwEmitAcc = 0;
        for (let i = 0; i < downwashSources.length; i += 1) {
          const src = downwashSources[i];
          if (!src || src.intensity <= 0.08) continue;
          const gy = this.groundYAt(src.x, src.z);
          this._spawnDownwashDustPuff(src, gy, nowSec);
          if (src.intensity > 0.75) {
            this._spawnDownwashDustPuff(src, gy, nowSec + 1.3);
          }
        }
      }
    }

    // 3. 推进扬尘粒子物理
    let activeDustCount = 0;
    const camX = this._camPos[0];
    const camY = this._camPos[1];
    const camZ = this._camPos[2];
    for (let i = 0; i < this.maxDustParticles; i += 1) {
      const p = this._dustPool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.ttl) {
        p.active = false;
        continue;
      }
      const life01 = clamp(p.age / p.ttl, 0, 1);
      const damp = Math.exp(-1.55 * dt);
      p.vx *= damp;
      p.vz *= damp;
      p.vy = lerp(p.vy, 0.25, Math.min(1, dt * 2.2));
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (this.support) {
        p.groundY = this.groundYAt(p.x, p.z);
      }
      const floorY = p.groundY + Math.max(0.32, p.size * 0.45);
      if (p.y < floorY) p.y = floorY;
      p.size = Math.min(p.maxSize, p.size + p.growRate * (1.0 - 0.35 * life01) * dt);
      p.rot += p.rotVel * dt;

      this._sortIdx[activeDustCount] = i;
      const dcx = p.x - camX;
      const dcy = p.y - camY;
      const dcz = p.z - camZ;
      this._sortDist[activeDustCount] = dcx * dcx + dcy * dcy + dcz * dcz;
      activeDustCount += 1;
    }

    if (!this._cableBatch || !this._hwBatch || !this._dwBatch || !this._dustBatch) {
      this._lastDrawCalls = 0;
      return;
    }

    // 4. 写入 Batch 1 & 2（钢索与硬件 + 尾跳板）
    this._cableBatch.count = 0;
    this._hwBatch.count = 0;
    for (let i = 0; i < this.maxSlings; i += 1) {
      const slot = this._slings[i];
      if (slot.active) this._writeSlingVisuals(slot);
    }
    for (let i = 0; i < this.maxRamps; i += 1) {
      const ramp = this._ramps[i];
      if (ramp.active) this._writeRampVisual(ramp);
    }

    // 5. 写入 Batch 3（贴地下洗尘环）
    this._dwBatch.count = 0;
    if (Array.isArray(downwashSources)) {
      const lim = Math.min(MAX_DOWNWASH_BATCH, downwashSources.length);
      for (let i = 0; i < lim; i += 1) {
        this._writeDownwashRing(downwashSources[i], i * 2.13);
      }
    }

    // 6. 写入 Batch 4（零分配远近排序扬尘粒子）
    for (let i = 1; i < activeDustCount; i += 1) {
      const keyIdx = this._sortIdx[i];
      const keyDist = this._sortDist[i];
      let j = i - 1;
      while (j >= 0 && this._sortDist[j] < keyDist) {
        this._sortIdx[j + 1] = this._sortIdx[j];
        this._sortDist[j + 1] = this._sortDist[j];
        j -= 1;
      }
      this._sortIdx[j + 1] = keyIdx;
      this._sortDist[j + 1] = keyDist;
    }
    this._dustBatch.count = 0;
    for (let s = 0; s < activeDustCount; s += 1) {
      const p = this._dustPool[this._sortIdx[s]];
      const life01 = clamp(p.age / p.ttl, 0, 1);
      const alpha = p.baseAlpha * smoothstep(0.0, 0.14, life01) * (1.0 - smoothstep(0.38, 1.0, life01));
      if (alpha <= 0.005) continue;
      this._pushDustQuad(p, alpha, life01);
    }

    // 7. 刷新 4 个 GPU 合批状态
    let dc = 0;
    const linVal = this.linearOutput ? 1.0 : 0.0;

    const cb = this._cableBatch;
    cb.mat.uniforms.uLinearOutput.value = linVal;
    if (cb.count > 0) {
      cb.mesh.visible = true;
      cb.posAttr.needsUpdate = true;
      cb.colAttr.needsUpdate = true;
      cb.shadeAttr.needsUpdate = true;
      cb.uvAttr.needsUpdate = true;
      cb.geo.setDrawRange(0, cb.count);
      dc += 1;
    } else {
      cb.mesh.visible = false;
      cb.geo.setDrawRange(0, 0);
    }

    const hb = this._hwBatch;
    hb.mat.uniforms.uLinearOutput.value = linVal;
    if (hb.count > 0) {
      hb.mesh.visible = true;
      hb.posAttr.needsUpdate = true;
      hb.normAttr.needsUpdate = true;
      hb.colAttr.needsUpdate = true;
      hb.fadeAttr.needsUpdate = true;
      hb.geo.setDrawRange(0, hb.count);
      dc += 1;
    } else {
      hb.mesh.visible = false;
      hb.geo.setDrawRange(0, 0);
    }

    const db = this._dwBatch;
    db.mat.uniforms.uTime.value = nowSec;
    db.mat.uniforms.uLinearOutput.value = linVal;
    if (db.count > 0) {
      db.mesh.visible = true;
      db.posAttr.needsUpdate = true;
      db.localAttr.needsUpdate = true;
      db.paramsAttr.needsUpdate = true;
      db.geo.setDrawRange(0, db.count);
      dc += 1;
    } else {
      db.mesh.visible = false;
      db.geo.setDrawRange(0, 0);
    }

    const sb = this._dustBatch;
    sb.mat.uniforms.uTime.value = nowSec;
    sb.mat.uniforms.uLinearOutput.value = linVal;
    if (sb.count > 0) {
      sb.mesh.visible = true;
      sb.posAttr.needsUpdate = true;
      sb.colAttr.needsUpdate = true;
      sb.uvAttr.needsUpdate = true;
      sb.metaAttr.needsUpdate = true;
      sb.geo.setDrawRange(0, sb.count);
      dc += 1;
    } else {
      sb.mesh.visible = false;
      sb.geo.setDrawRange(0, 0);
    }

    this._lastDrawCalls = dc;
  }

  getStats() {
    let activeSlings = 0;
    let retractingSlings = 0;
    for (let i = 0; i < this.maxSlings; i += 1) {
      if (!this._slings[i].active) continue;
      activeSlings += 1;
      if (this._slings[i].retracting) retractingSlings += 1;
    }
    let activeRamps = 0;
    for (let i = 0; i < this.maxRamps; i += 1) {
      if (this._ramps[i].active && this._ramps[i].rampOpen01 > 0.02) activeRamps += 1;
    }
    let activeDustParticles = 0;
    for (let i = 0; i < this.maxDustParticles; i += 1) {
      if (this._dustPool[i].active) activeDustParticles += 1;
    }
    return {
      activeSlings,
      retractingSlings,
      activeRamps,
      activeDustParticles,
      drawCalls: this._lastDrawCalls,
      linearOutput: this.linearOutput,
      bloomSafeCap: BLOOM_SAFE_LINEAR_CAP,
      disposed: this._disposed,
    };
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._slingById.clear();
    this._rampByFlightId.clear();
    for (let i = 0; i < this.maxSlings; i += 1) {
      this._slings[i].active = false;
      this._slings[i].payloadNode = null;
    }
    for (let i = 0; i < this.maxRamps; i += 1) {
      this._ramps[i].active = false;
    }
    for (let i = 0; i < this.maxDustParticles; i += 1) {
      this._dustPool[i].active = false;
    }
    this._lastDrawCalls = 0;
    if (this._vfxGroup) {
      this._vfxGroup.removeFromParent?.();
      this._vfxGroup = null;
    }
    for (const b of [this._cableBatch, this._hwBatch, this._dwBatch, this._dustBatch]) {
      if (!b) continue;
      b.geo?.dispose?.();
      b.mat?.dispose?.();
    }
    this._cableBatch = null;
    this._hwBatch = null;
    this._dwBatch = null;
    this._dustBatch = null;
  }
}
