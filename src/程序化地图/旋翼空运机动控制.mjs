/**
 * 旋翼与倾转旋翼空运机动控制（SCAV-121 方案 1 · 五段式拟真节奏与 C2 平滑过渡，纯 ESM 零 Three.js/DOM 依赖）
 *
 * - 远快近重速度包络：视口外远距（>460~540m）维持完整航速确保 9km ETA，近景视口内柔和压速刹车并耦合饱满抬头 Flare；
 * - 五段式悬停交付：settle（悬停稳态） -> lower（easeInOutCubic+软着陆缓降） -> slack（触地卸力松索） -> clear（解挂立即垂直拔升净空并收索） -> 零速起步平滑加速离场；
 * - 统一角速度限幅阻尼与克制悬停呼吸微漂，杜绝阶段切换时角度/位置/速度阶跃跳变。
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  if (Math.abs(edge1 - edge0) < 1e-6) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 将机身局部吊点按渲染所用的 YXZ 姿态写入世界坐标，复用调用方缓冲。 */
export function writeRotorHookWorldPosition(out, flight, x, y, z) {
  const pitch = -flight.pitchDeg * Math.PI / 180;
  const roll = -flight.rollDeg * Math.PI / 180;
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cy = Math.cos(flight.yaw), sy = Math.sin(flight.yaw);
  const rolledX = x * cr - y * sr;
  const rolledY = x * sr + y * cr;
  const pitchedZ = rolledY * sp + z * cp;
  out[0] = flight.pos.x + rolledX * cy + pitchedZ * sy;
  out[1] = flight.pos.y + rolledY * cp - z * sp;
  out[2] = flight.pos.z - rolledX * sy + pitchedZ * cy;
  return out;
}

/**
 * 4 类旋翼/倾转空运机体机动与五段式节奏档案
 */
export const ROTOR_KINEMATICS_PROFILES = Object.freeze({
  ch53: Object.freeze({
    nearCruiseCapMps: 48,
    nearBlendStartM: 640,
    nearBlendEndM: 380,
    brakeDecelMps2: 4.8,
    hoverEnterDistM: 2.2,
    hoverEnterSpeedMps: 2.8,
    settleSec: 0.72,
    defaultLowerSec: 2.40,
    slackSec: 0.58,
    clearSec: 1.15,
    clearClimbM: 6.2,
    slackDipM: 0.62,
    bobAmpY: 0.14,
    bobAmpRollDeg: 0.55,
    bobAmpPitchDeg: 0.45,
    maxPitchRateDeg: 22,
    maxRollRateDeg: 32,
  }),
  ch47: Object.freeze({
    nearCruiseCapMps: 46,
    nearBlendStartM: 580,
    nearBlendEndM: 340,
    brakeDecelMps2: 5.2,
    hoverEnterDistM: 2.2,
    hoverEnterSpeedMps: 2.8,
    settleSec: 0.60,
    defaultLowerSec: 2.15,
    slackSec: 0.55,
    clearSec: 1.00,
    clearClimbM: 5.2,
    slackDipM: 0.50,
    bobAmpY: 0.12,
    bobAmpRollDeg: 0.50,
    bobAmpPitchDeg: 0.40,
    maxPitchRateDeg: 26,
    maxRollRateDeg: 36,
  }),
  mh47: Object.freeze({
    nearCruiseCapMps: 46,
    nearBlendStartM: 560,
    nearBlendEndM: 320,
    brakeDecelMps2: 5.6,
    hoverEnterDistM: 2.0,
    hoverEnterSpeedMps: 2.6,
    settleSec: 0.45,
    defaultLowerSec: 1.65,
    slackSec: 0.0,
    clearSec: 0.90,
    clearClimbM: 4.2,
    slackDipM: 0.0,
    bobAmpY: 0.08,
    bobAmpRollDeg: 0.35,
    bobAmpPitchDeg: 0.35,
    maxPitchRateDeg: 28,
    maxRollRateDeg: 38,
  }),
  v22: Object.freeze({
    nearCruiseCapMps: 60,
    nearBlendStartM: 920,
    nearBlendEndM: 480,
    brakeDecelMps2: 5.8,
    hoverEnterDistM: 2.2,
    hoverEnterSpeedMps: 2.8,
    settleSec: 0.55,
    defaultLowerSec: 1.95,
    slackSec: 0.52,
    clearSec: 1.00,
    clearClimbM: 5.0,
    slackDipM: 0.42,
    bobAmpY: 0.11,
    bobAmpRollDeg: 0.45,
    bobAmpPitchDeg: 0.38,
    maxPitchRateDeg: 24,
    maxRollRateDeg: 36,
  }),
});

export function resolveRotorKinematicsProfile(profileKey = 'ch53') {
  const key = String(profileKey || 'ch53').toLowerCase();
  return ROTOR_KINEMATICS_PROFILES[key] || ROTOR_KINEMATICS_PROFILES.ch53;
}

/**
 * 速度/姿态增量限幅滤波：兼具指数柔和逼近与最大角速度硬钳位，消除阶段切换阶跃跳变
 */
export function stepSlewLimitedValue(current, target, maxRatePerSec, dampRate, dt) {
  const cur = Number.isFinite(current) ? current : 0;
  const tgt = Number.isFinite(target) ? target : cur;
  const safeDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0.0005, 0.1);
  const alpha = clamp(safeDt * Math.max(0.5, dampRate || 4.0), 0, 1);
  const rawStep = (tgt - cur) * alpha;
  const maxStep = Math.max(1e-4, Math.abs(maxRatePerSec || 25) * safeDt);
  return cur + clamp(rawStep, -maxStep, maxStep);
}

/**
 * 远快近重入场初速：9km 远距全速进场不拖慢 ETA；短距测试台（如 350m）直接落入平滑减速包络
 */
export function computeRotorInitialSpeed({
  spawnDistM = 350,
  cruiseSpeedMps = 75,
  decelDistM = 400,
  profileKey = 'ch53',
} = {}) {
  const prof = resolveRotorKinematicsProfile(profileKey);
  const d = Math.max(1, Number(spawnDistM) || 350);
  const cruise = Math.max(8, Number(cruiseSpeedMps) || 75);
  if (d >= prof.nearBlendStartM) return cruise;
  const blendU = smoothstep(prof.nearBlendEndM, prof.nearBlendStartM, d);
  const nearCap = Math.min(cruise, lerp(prof.nearCruiseCapMps, cruise, blendU));
  const effDecel = Math.max(120, Number(decelDistM) || prof.nearBlendStartM);
  const vBrake = d < effDecel ? Math.sqrt(2 * prof.brakeDecelMps2 * Math.max(1, d)) : nearCap;
  return clamp(Math.min(cruise, nearCap, vBrake), 4.0, cruise);
}

/**
 * 旋翼/倾转旋翼远快近重进场与柔和刹车动力学步进
 */
export function computeRotorApproachKinematics({
  distXZ = 0,
  currentSpeedMps = 0,
  cruiseSpeedMps = 75,
  decelDistM = 400,
  profileKey = 'ch53',
  isTiltrotor = false,
  approachPitchDeg = -10,
  flarePitchDeg = 13.5,
  hoverPitchDeg = 1.5,
  dt = 0.016,
} = {}) {
  const prof = resolveRotorKinematicsProfile(profileKey);
  const d = Math.max(0, Number(distXZ) || 0);
  const safeDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.1);
  const cruise = Math.max(8, Number(cruiseSpeedMps) || 75);
  const effDecelDist = Math.max(120, Number(decelDistM) || prof.nearBlendStartM);
  const decelU = clamp(1.0 - d / effDecelDist, 0, 1);

  const nearBlend = smoothstep(prof.nearBlendEndM, prof.nearBlendStartM, d);
  const nearCap = Math.min(cruise, lerp(prof.nearCruiseCapMps, cruise, nearBlend));
  const vQuad = Math.sqrt(2 * prof.brakeDecelMps2 * Math.max(0, d));
  const vCreep = clamp(d * 0.72, 0.9, 12.5);
  const vBrake = lerp(vCreep, vQuad, smoothstep(1.5, 16.0, d));
  const desiredSpeed = d <= effDecelDist ? Math.min(nearCap, vBrake) : nearCap;

  const curSpd = Math.max(0, Number(currentSpeedMps) || 0);
  const dampAlpha = clamp(safeDt / (d < 32 ? 0.16 : 0.28), 0, 1);
  let nextSpeed = lerp(curSpd, desiredSpeed, dampAlpha);
  const maxDecelRate = (isTiltrotor && d > 200)
    ? Math.max(15.0, prof.brakeDecelMps2 * 2.2)
    : prof.brakeDecelMps2 * (d < 40 ? 1.85 : 1.55);
  const maxAccelRate = prof.brakeDecelMps2 * 0.95;
  const dv = clamp(nextSpeed - curSpd, -maxDecelRate * safeDt, maxAccelRate * safeDt);
  nextSpeed = Math.max(0.4, curSpd + dv);

  // 气动俯仰轮廓：前飞低头 -> 制动段饱满抬头 Flare -> 最后 25m 平滑回正至 hoverPitchDeg
  const tailLevelU = smoothstep(2.0, 26.0, d);
  let targetPitchDeg;
  if (isTiltrotor) {
    const transFlare = Math.sin(clamp(decelU, 0, 1) * Math.PI);
    const dynamicPitch = lerp(approachPitchDeg, flarePitchDeg, transFlare * 0.85);
    targetPitchDeg = d <= effDecelDist ? lerp(hoverPitchDeg, dynamicPitch, tailLevelU) : approachPitchDeg;
  } else {
    const flareEnv = Math.sin(smoothstep(0.0, 0.92, decelU) * Math.PI * 0.90);
    const brakePitch = lerp(approachPitchDeg, flarePitchDeg, flareEnv);
    targetPitchDeg = d <= effDecelDist ? lerp(hoverPitchDeg, brakePitch, tailLevelU) : approachPitchDeg;
  }

  const shouldEnterHover = (d <= prof.hoverEnterDistM && nextSpeed <= prof.hoverEnterSpeedMps) || d <= 0.95;
  return {
    speedMps: nextSpeed,
    desiredSpeedMps: desiredSpeed,
    decelU,
    targetPitchDeg,
    shouldEnterHover,
  };
}

/**
 * 悬停微漂呼吸感：三组非公倍低频正弦叠加，克制无晕眩，并在脱钩锁定阶段自动衰减
 */
export function computeHoverMicroBob(ageSec = 0, weight01 = 1, profileKey = 'ch53') {
  const prof = resolveRotorKinematicsProfile(profileKey);
  const w = clamp(Number.isFinite(weight01) ? weight01 : 0, 0, 1);
  if (w <= 1e-4) return { dy: 0, dPitchDeg: 0, dRollDeg: 0 };
  const t = Number.isFinite(ageSec) ? ageSec : 0;
  return {
    dy: prof.bobAmpY * w * (0.65 * Math.sin(t * 1.15) + 0.35 * Math.sin(t * 0.67 + 1.1)),
    dPitchDeg: prof.bobAmpPitchDeg * w * Math.sin(t * 0.92 + 0.4),
    dRollDeg: prof.bobAmpRollDeg * w * Math.sin(t * 1.28 + 1.7),
  };
}

/**
 * 外挂吊运四段悬停时序调度：settle（稳态止摆）-> lower（机体随降+定长柔降）-> slack（机体微沉真实松索）-> clear（脱钩拔升净空）
 */
export function resolveSlingHoverChoreography({
  progSec = 0,
  settleSec = 0.72,
  lowerSec = 2.40,
  slackSec = 0.58,
  clearSec = 1.15,
  clearClimbM = 6.2,
  lowerDescentM = 0,
  slackDipM = 0,
} = {}) {
  const tSettle = Math.max(0.15, Number(settleSec) || 0.72);
  const tLower = Math.max(0.4, Number(lowerSec) || 2.4);
  const tSlack = Math.max(0.0, Number(slackSec) ?? 0.58);
  const tClear = Math.max(0.25, Number(clearSec) || 1.15);
  const climbM = Math.max(0, Number(clearClimbM) ?? 6.2);
  const descM = Math.max(0, Number(lowerDescentM) || 0);
  const dipM = Math.max(0, Number(slackDipM) || 0);
  const p = Math.max(0, Number(progSec) || 0);

  const eSettle = tSettle;
  const eLower = eSettle + tLower;
  const eSlack = eLower + tSlack;
  const eClear = eSlack + tClear;

  if (p < eSettle) {
    return {
      subPhase: 'settle',
      lowerEase01: 0,
      tension01: 1.0,
      shouldTriggerUnhook: false,
      clearClimbOffsetM: 0,
      hoverAltOffsetM: 0,
      bobWeight01: smoothstep(0.0, eSettle, p),
      readyForEgress: false,
    };
  }
  if (p < eLower) {
    const u = clamp((p - eSettle) / tLower, 0, 1);
    const cubic = u < 0.5 ? (4 * u * u * u) : (1 - Math.pow(-2 * u + 2, 3) / 2);
    // 离地最后 15% 略微放缓压实软着陆，同时机体随降保持定长吊索不橡皮筋拉长
    const softTail = smoothstep(0.82, 1.0, u);
    const eased = clamp(lerp(cubic, 1.0 - Math.pow(1.0 - u, 2.2), softTail * 0.35), 0, 1);
    return {
      subPhase: 'lower',
      lowerEase01: eased,
      tension01: 1.0,
      shouldTriggerUnhook: false,
      clearClimbOffsetM: 0,
      hoverAltOffsetM: -descM * eased,
      bobWeight01: 1.0 - smoothstep(0.78, 1.0, u) * 0.55,
      readyForEgress: false,
    };
  }
  if (p < eSlack) {
    const slackU = clamp((p - eLower) / Math.max(1e-4, tSlack), 0, 1);
    const dipEase = smoothstep(0, 1, slackU);
    return {
      subPhase: 'slack',
      lowerEase01: 1.0,
      tension01: lerp(1.0, 0.12, dipEase),
      shouldTriggerUnhook: false,
      clearClimbOffsetM: 0,
      hoverAltOffsetM: -descM - dipM * dipEase,
      bobWeight01: 0.35,
      readyForEgress: false,
    };
  }
  const clearU = clamp((p - eSlack) / tClear, 0, 1);
  const climbOff = smoothstep(0, 1, clearU) * (climbM + dipM);
  return {
    subPhase: p >= eClear ? 'done' : 'clear',
    lowerEase01: 1.0,
    tension01: 0.12,
    shouldTriggerUnhook: true,
    clearClimbOffsetM: climbOff,
    hoverAltOffsetM: -descM - dipM + climbOff,
    bobWeight01: 0.2 * (1.0 - clearU),
    readyForEgress: p >= eClear,
  };
}

/**
 * 尾舱快卸（MH-47G）四段时序调度：settle（悬停稳态）-> ramp_open_unload（开门驶出）-> ramp_close -> clear（拔升净空）
 */
export function resolveRampHoverChoreography({
  progSec = 0,
  settleSec = 0.45,
  deploySec = 0.45,
  unloadEndSec = 1.65,
  closeSec = 2.05,
  clearSec = 0.85,
  clearClimbM = 4.2,
} = {}) {
  const tSettle = Math.max(0.1, Number(settleSec) || 0.45);
  const tDeploy = Math.max(0.1, Number(deploySec) || 0.45);
  const tUnload = Math.max(tDeploy + 0.15, Number(unloadEndSec) || 1.65);
  const tClose = Math.max(tUnload + 0.05, Number(closeSec) || 2.05);
  const tClear = Math.max(0.2, Number(clearSec) || 0.85);
  const climbM = Math.max(0, Number(clearClimbM) ?? 4.2);
  const p = Math.max(0, Number(progSec) || 0);

  if (p < tSettle) {
    return {
      subPhase: 'settle',
      rampOpen01: 0,
      rollU: 0,
      inUnload: false,
      shouldReleasePayload: false,
      clearClimbOffsetM: 0,
      readyForEgress: false,
    };
  }
  const relT = p - tSettle;
  if (relT < tDeploy) {
    return {
      subPhase: 'ramp_deploy',
      rampOpen01: smoothstep(0, tDeploy, relT),
      rollU: 0,
      inUnload: false,
      shouldReleasePayload: false,
      clearClimbOffsetM: 0,
      readyForEgress: false,
    };
  }
  if (relT < tUnload) {
    return {
      subPhase: 'ramp_unload',
      rampOpen01: 1.0,
      rollU: smoothstep(tDeploy, tUnload, relT),
      inUnload: true,
      shouldReleasePayload: false,
      clearClimbOffsetM: 0,
      readyForEgress: false,
    };
  }
  if (relT < tClose) {
    return {
      subPhase: 'ramp_close',
      rampOpen01: 1.0 - smoothstep(tUnload, tClose, relT),
      rollU: 1.0,
      inUnload: false,
      shouldReleasePayload: true,
      clearClimbOffsetM: 0,
      readyForEgress: false,
    };
  }
  const clearU = clamp((relT - tClose) / tClear, 0, 1);
  return {
    subPhase: clearU >= 1.0 ? 'done' : 'clear',
    rampOpen01: 0,
    rollU: 1.0,
    inUnload: false,
    shouldReleasePayload: true,
    clearClimbOffsetM: smoothstep(0, 1, clearU) * climbM,
    readyForEgress: clearU >= 1.0,
  };
}

/**
 * 脱钩瞬时集体距弹性上浮脉冲（支持 clear 与离场跨段无缝接续）
 */
export function computeUnhookCollectiveBounce(ageSec = 0, impulseY = 0) {
  const imp = Number(impulseY) || 0;
  const t = Number(ageSec) || 0;
  if (imp <= 0.01 || t < 0 || t >= 0.90) return { offsetY: 0, pitchDeltaDeg: 0 };
  const offsetY = imp * Math.sin(clamp(t / 0.42, 0, 1) * Math.PI) * Math.exp(-t * 2.1);
  return { offsetY, pitchDeltaDeg: offsetY * 3.0 };
}

/**
 * MH-47G Pinnacle 贴地微仰悬停与三段非线性尾舱冲出运动学（零 Three.js/DOM 依赖）
 * - 阶段 1 (0–18%)：舱内起步微顿；阶段 2 (18%–78%)：沿尾跳板强加速冲出；阶段 3 (78%–100%)：触地压悬架回弹稳停。
 * - 注：车辆局部 +Z 为车头，因此下冲斜坡与压前悬架时 vehiclePitchRad 为正值。
 */
export function computeMh47RampEjectionKinematics(
  choreo = {},
  { baseHoverPitchDeg = 4.5, pinnacleExtraPitchDeg = 0.8 } = {},
) {
  const subPhase = String(choreo?.subPhase || 'settle');
  const rampOpen01 = clamp(Number(choreo?.rampOpen01) || 0, 0, 1);
  const u = clamp(Number(choreo?.rollU) || 0, 0, 1);

  let aircraftPitchDeg = baseHoverPitchDeg;
  let aircraftHeaveOffsetM = 0;
  let progress01 = subPhase === 'ramp_close' || subPhase === 'clear' || subPhase === 'done' ? 1 : 0;
  let cabinLiftM = 0;
  let vehiclePitchRad = 0;
  let propwashGain = 0;

  if (subPhase === 'settle') {
    aircraftPitchDeg = lerp(baseHoverPitchDeg - 1.0, baseHoverPitchDeg, 0.75);
  } else if (subPhase === 'ramp_deploy') {
    aircraftPitchDeg = lerp(baseHoverPitchDeg, baseHoverPitchDeg + pinnacleExtraPitchDeg, smoothstep(0, 1, rampOpen01));
    propwashGain = rampOpen01 * 0.95;
  } else if (subPhase === 'ramp_unload') {
    if (u < 0.18) {
      const s = u / 0.18;
      progress01 = 0.08 * s * s;
      cabinLiftM = 0.86;
    } else if (u < 0.78) {
      const s = (u - 0.18) / 0.60;
      const sa = Math.pow(s, 1.45);
      const sb = Math.pow(1 - s, 2.1);
      progress01 = 0.08 + 0.80 * (sa / (sa + sb));
      cabinLiftM = u < 0.72 ? 0.86 * (1 - smoothstep(0.18, 0.72, u)) : -0.045 * Math.sin(((u - 0.72) / 0.20) * Math.PI);
    } else {
      const s = (u - 0.78) / 0.22;
      progress01 = 0.88 + 0.12 * (1 - Math.pow(1 - s, 2.2));
      cabinLiftM = u < 0.92 ? -0.045 * Math.sin(clamp((u - 0.72) / 0.20, 0, 1) * Math.PI) : 0;
    }
    const rampEnv = smoothstep(0.12, 0.26, u) * (1 - smoothstep(0.56, 0.74, u));
    const suspBump = u >= 0.68 && u < 0.96 ? Math.sin(clamp((u - 0.68) / 0.28, 0, 1) * Math.PI) * 0.065 : 0;
    vehiclePitchRad = rampEnv * 0.17 + suspBump;
    const unloadBounce = Math.sin(smoothstep(0.50, 0.94, u) * Math.PI);
    aircraftPitchDeg = baseHoverPitchDeg + pinnacleExtraPitchDeg + 0.75 * unloadBounce;
    aircraftHeaveOffsetM = 0.16 * unloadBounce;
    propwashGain = lerp(1.05, 1.48, smoothstep(0.20, 0.78, u));
  } else if (subPhase === 'ramp_close') {
    aircraftPitchDeg = lerp(2.5, baseHoverPitchDeg + pinnacleExtraPitchDeg, rampOpen01);
    propwashGain = rampOpen01 * 0.85;
  } else {
    aircraftPitchDeg = -3.2;
  }

  return {
    aircraftPitchDeg,
    aircraftHeaveOffsetM,
    progress01: clamp(progress01, 0, 1),
    cabinLiftM,
    vehiclePitchRad,
    wheelOffRamp: subPhase === 'ramp_unload' && u >= 0.68,
    propwashGain,
  };
}

/**
 * V-22 鱼鹰完整四段倾转走廊（Conversion Corridor）纯数值求解（零 Three.js/DOM 依赖）：
 * 1) 带载进场锁定 49°–54° 半倾转过渡巡航（空机 0° 固定翼）；
 * 2) 近场抬舱（52° -> 74°）由机翼向旋翼平稳交接升力；
 * 3) 标志性 96.2° 后倾空气反推急刹（140m -> 18m 关键制动窗，机身保持平稳 +2.2°~+6.2°）；
 * 4) 18m 临门柔和回正至 89.5°–90° 无缝切入悬停交付。
 */
export function computeTiltrotorConversionCorridor({
  distXZ = 0,
  decelDistM = 480,
  speedMps = 60,
  hasExternalSling = true,
  currentTiltDeg = null,
  dt = 0.016,
  maxTiltRateDegPerSec = 42,
  rateScale = 1,
} = {}) {
  const d = Math.max(0, Number(distXZ) || 0);
  const decelM = Math.max(180, Number(decelDistM) || 480);
  const spd = Math.max(0, Number(speedMps) || 0);
  const slingOn = Boolean(hasExternalSling);

  let targetTiltDeg = 90;
  let targetPitchDeg = 1.5;
  let corridorPhase = 'hover_align';
  let brakeIntensity01 = 0;

  if (d > decelM) {
    targetTiltDeg = slingOn ? clamp(50.5 + clamp((spd - 60) / 60, 0, 1) * 3.0, 49.0, 54.0) : 0;
    targetPitchDeg = slingOn ? -3.5 : 1.0;
    corridorPhase = slingOn ? 'conversion_cruise' : 'airplane_cruise';
  } else if (d > 140) {
    const uLift = smoothstep(decelM, 140, d);
    targetTiltDeg = lerp(slingOn ? 52.0 : 0.0, 74.0, uLift);
    targetPitchDeg = lerp(slingOn ? -3.5 : 1.0, 3.2, uLift);
    corridorPhase = 'conversion_lift';
    brakeIntensity01 = uLift * 0.35;
  } else if (d > 18) {
    if (d > 55) {
      const uPeak = smoothstep(140, 62, d);
      targetTiltDeg = lerp(74.0, 96.2, uPeak);
      targetPitchDeg = lerp(3.2, 5.8, uPeak);
      brakeIntensity01 = lerp(0.35, 1.0, uPeak);
    } else {
      const uSettle = smoothstep(55, 18, d);
      targetTiltDeg = lerp(96.2, 89.5, uSettle);
      targetPitchDeg = lerp(5.8, 2.4, uSettle);
      brakeIntensity01 = lerp(1.0, 0.25, uSettle);
    }
    corridorPhase = 'aft_tilt_brake';
  } else {
    const uHover = smoothstep(18, 2.0, d);
    targetTiltDeg = lerp(89.5, 90.0, uHover);
    targetPitchDeg = lerp(2.4, 1.5, uHover);
    corridorPhase = 'hover_align';
    brakeIntensity01 = 0.1 * (1 - uHover);
  }

  // 进场调速同时影响追踪和限速段，默认倍率保留原有制动曲线。
  const rate = Number.isFinite(rateScale) && rateScale > 0 ? rateScale : 1;
  const tiltDeg = typeof currentTiltDeg === 'number' && Number.isFinite(currentTiltDeg)
    ? clamp(stepSlewLimitedValue(currentTiltDeg, targetTiltDeg, maxTiltRateDegPerSec * rate, 5.5 * rate, dt), 0, 97)
    : clamp(targetTiltDeg, 0, 97);

  return {
    targetTiltDeg,
    tiltDeg,
    targetPitchDeg,
    corridorPhase,
    brakeIntensity01,
  };
}

/**
 * V-22 鱼鹰两段式离场转换：先快前倾至 65° 维持 ~1.25s 前冲爬升提速，再平滑放平至 0° 固定翼疾驰。
 */
export function computeTiltrotorEgressTilt({
  egressTimeSec = 0,
  speedMps = 0,
  currentTiltDeg = 90,
  rateScale = 1.0,
  dt = 0.016,
} = {}) {
  const tEff = Math.max(0, Number(egressTimeSec) || 0) * clamp(Number(rateScale) || 1.0, 0.35, 2.5);
  const spd = Math.max(0, Number(speedMps) || 0);

  let targetTiltDeg = 0;
  let egressTiltPhase = 'airplane_egress';
  if (tEff < 1.25) {
    targetTiltDeg = tEff < 0.45
      ? lerp(90.0, 65.0, smoothstep(0, 0.45, tEff))
      : lerp(65.0, 62.0, smoothstep(0.45, 1.25, tEff));
    egressTiltPhase = 'forward_surge';
  } else {
    const u = Math.max(
      smoothstep(1.25, 3.20, tEff),
      smoothstep(1.25, 2.60, tEff) * smoothstep(25, 75, spd),
    );
    targetTiltDeg = lerp(62.0, 0.0, u);
    egressTiltPhase = targetTiltDeg <= 0.5 ? 'airplane_egress' : 'converting_to_airplane';
  }

  // 巡航撤单可能从半倾转角直接返航，避免为了追赶悬停离场曲线先反向抬舱。
  if (Number.isFinite(currentTiltDeg)) targetTiltDeg = Math.min(targetTiltDeg, clamp(currentTiltDeg, 0, 97));
  const tiltDeg = Number.isFinite(currentTiltDeg)
    ? clamp(stepSlewLimitedValue(currentTiltDeg, targetTiltDeg, 45, 6.0, dt), 0, 97)
    : clamp(targetTiltDeg, 0, 97);

  return {
    targetTiltDeg,
    tiltDeg,
    egressTiltPhase,
  };
}
