/** 固定翼、旋翼和倾转旋翼的离场航线规划与逐帧采样。距离用米，时间用秒。 */
import { GLOBAL_BALANCE_SCALES } from '../数值基底与倍率规范.mjs';
import {
  DEFAULT_BATTLEFIELD_BOUNDS,
  computeEgressBoundaryIntersection,
  computeRayBoundsExitDist,
  computeRotorTurnaroundExit,
} from '../固定翼底座.mjs';
import {
  DEG2RAD,
  VARIANT_LOOKUP_UPPER,
  roundTo,
  normalizeDeliveryTier,
} from './机型配置.mjs';
import { deriveDeliveryTierSpec } from './装载规则.mjs';
import {
  isFlightInAir,
  resolveFlightTier,
} from './调度规则.mjs';

const RAD2DEG = 180 / Math.PI;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function wrapAngleRad(rad) {
  let a = (Number(rad) || 0) % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function resolveBounds(bounds) {
  if (
    bounds
    && Number.isFinite(bounds.minX) && Number.isFinite(bounds.maxX)
    && Number.isFinite(bounds.minZ) && Number.isFinite(bounds.maxZ)
    && bounds.maxX > bounds.minX && bounds.maxZ > bounds.minZ
  ) {
    return bounds;
  }
  return DEFAULT_BATTLEFIELD_BOUNDS;
}

/**
 * 内部几何工具：评估从 (turnStartX, turnStartZ) 沿 yaw0 以半径 R、方向 turnSign（+1 右转 / -1 左转）
 * 扫过 sweepAngleRad 圆弧时，弧线上全部采样点到 9km 战区边界的最小内边距（正值表示完全在战区内）。
 */
function evaluateTurnArcBoundaryMargin(turnStartX, turnStartZ, yaw0, radiusM, turnSign, sweepAngleRad, bounds) {
  const centerX = turnStartX - turnSign * radiusM * Math.cos(yaw0);
  const centerZ = turnStartZ + turnSign * radiusM * Math.sin(yaw0);
  const samples = 24;
  let minMargin = Infinity;

  for (let i = 0; i <= samples; i += 1) {
    const theta = (sweepAngleRad * i) / samples;
    const yaw = yaw0 - turnSign * theta;
    const px = centerX + turnSign * radiusM * Math.cos(yaw);
    const pz = centerZ - turnSign * radiusM * Math.sin(yaw);
    const m = Math.min(px - bounds.minX, bounds.maxX - px, pz - bounds.minZ, bounds.maxZ - pz);
    if (m < minMargin) minMargin = m;
  }

  const endYaw = wrapAngleRad(yaw0 - turnSign * sweepAngleRad);
  const endX = centerX + turnSign * radiusM * Math.cos(endYaw);
  const endZ = centerZ - turnSign * radiusM * Math.sin(endYaw);

  return {
    centerX,
    centerZ,
    endX,
    endZ,
    endYaw,
    minMargin,
  };
}

function countTurnSideTraffic(activeFlights, x, z, yaw0, tier) {
  const flights = (Array.isArray(activeFlights) ? activeFlights : []).filter(isFlightInAir);
  let leftScore = 0;
  let rightScore = 0;
  for (let i = 0; i < flights.length; i += 1) {
    const f = flights[i];
    const side = Number(f.egressPlan?.turnSign ?? f.turnSign ?? f.turnSideBias ?? 0);
    if (side === 0) continue;
    const fx = Number(f.x ?? f.dropX ?? f.egressPlan?.startX ?? x);
    const fz = Number(f.z ?? f.dropZ ?? f.egressPlan?.startZ ?? z);
    const dist = Math.hypot(fx - x, fz - z);
    const fTier = resolveFlightTier(f);
    const fYaw = Number(f.yaw ?? f.headingYawRad ?? f.egressPlan?.startYawRad ?? yaw0);
    const yawDiff = Math.abs(wrapAngleRad(fYaw - yaw0));
    let weight = 1.0;
    if (fTier === tier) weight += 0.8;
    if (dist < 2500) weight += 1.0;
    if (yawDiff < Math.PI * 0.45) weight += 0.7;
    if (side < 0) leftScore += weight;
    else rightScore += weight;
  }
  return { leftScore, rightScore };
}

function resolveStateYaw(state) {
  if (Number.isFinite(Number(state?.yaw))) return wrapAngleRad(Number(state.yaw));
  if (Number.isFinite(Number(state?.headingYawRad))) return wrapAngleRad(Number(state.headingYawRad));
  const dx = Number(state?.dirX);
  const dz = Number(state?.dirZ);
  if (Number.isFinite(dx) && Number.isFinite(dz) && Math.hypot(dx, dz) > 1e-6) {
    return wrapAngleRad(Math.atan2(dx, dz));
  }
  return 0;
}

// 两类飞机共用选边和贴边收弧顺序，保留各自的安全距离、最短爬升段和搜索步长。
const FIXED_TURN = {
  safetyFloorM: 90, minClimbM: 60, minRetryClimbM: 55,
  climbFactors: [1, 0.65, 0.35], radiusFactors: [1, 0.85, 0.72, 0.58],
};
const ROTOR_TURN = {
  safetyFloorM: 60, minClimbM: 14, minRetryClimbM: 12,
  climbFactors: [1, 0.55], radiusFactors: [1, 0.82, 0.68],
};

function chooseTurnSide(left, right, safetyFloorM, traffic, requestedBias, forceTurnSign) {
  if (forceTurnSign) return forceTurnSign < 0 ? left : right;
  const leftSafe = left.minMargin >= safetyFloorM;
  const rightSafe = right.minMargin >= safetyFloorM;
  if (leftSafe !== rightSafe) return leftSafe ? left : right;
  if (leftSafe && rightSafe) {
    // 固定翼左右扫角相等。旋翼指定离场边后，若扫角相差超过 35° 则优先短弧。
    if (Math.abs(left.sweepAngleRad - right.sweepAngleRad) > 35 * DEG2RAD) {
      return left.sweepAngleRad <= right.sweepAngleRad ? left : right;
    }
    if (Math.abs(traffic.leftScore - traffic.rightScore) >= 0.4) {
      return traffic.leftScore < traffic.rightScore ? left : right;
    }
    if (requestedBias < 0) return left;
    if (requestedBias > 0) return right;
  }
  return left.minMargin >= right.minMargin ? left : right;
}

function planTurnArc({
  startX, startZ, startYawRad, bounds, nominalClimbDistM, nominalRadiusM, minRadiusM,
  leftSweepRad, rightSweepRad, traffic, requestedBias, forceTurnSign, limits,
}) {
  const { safetyFloorM, minClimbM, minRetryClimbM, climbFactors, radiusFactors } = limits;
  const dirX = Math.sin(startYawRad);
  const dirZ = Math.cos(startYawRad);
  const ahead = computeRayBoundsExitDist(startX, startZ, dirX, dirZ, bounds);
  const initialClimb = ahead.distM < nominalClimbDistM + nominalRadiusM + safetyFloorM
    ? clamp(ahead.distM - minRadiusM - safetyFloorM, minClimbM, nominalClimbDistM)
    : nominalClimbDistM;

  function candidate(turnSign, climbDistM, radiusM) {
    const sweepAngleRad = turnSign < 0 ? leftSweepRad : rightSweepRad;
    const turnStartX = startX + dirX * climbDistM;
    const turnStartZ = startZ + dirZ * climbDistM;
    return {
      turnSign, climbDistM, turnStartX, turnStartZ, radiusM, sweepAngleRad,
      ...evaluateTurnArcBoundaryMargin(turnStartX, turnStartZ, startYawRad, radiusM, turnSign, sweepAngleRad, bounds),
    };
  }

  let best = chooseTurnSide(
    candidate(-1, initialClimb, nominalRadiusM),
    candidate(1, initialClimb, nominalRadiusM),
    safetyFloorM, traffic, requestedBias, forceTurnSign,
  );
  if (best.minMargin >= safetyFloorM) return best;

  // 选侧后不再换侧。按标称爬升距离和半径逐档缩短，首个安全解优先。
  for (const climbFactor of climbFactors) {
    const climb = Math.max(minRetryClimbM, nominalClimbDistM * climbFactor);
    for (const radiusFactor of radiusFactors) {
      const next = candidate(best.turnSign, climb, Math.max(minRadiusM, nominalRadiusM * radiusFactor));
      if (next.minMargin > best.minMargin) best = next;
      if (best.minMargin >= safetyFloorM) return best;
    }
  }
  return best;
}

function adjustSweep(arc, sweepAngleRad, startYawRad, bounds, safetyFloorM) {
  const { turnStartX, turnStartZ, radiusM, turnSign } = arc;
  const adjusted = evaluateTurnArcBoundaryMargin(
    turnStartX, turnStartZ, startYawRad, radiusM, turnSign, sweepAngleRad, bounds,
  );
  if (adjusted.minMargin >= Math.min(safetyFloorM, arc.minMargin - 10)) {
    return { ...arc, ...adjusted, sweepAngleRad };
  }
  return null;
}

/**
 * 纯规则：规划固定翼运输机（C-17 / C-130）投送完毕后的三段式压坡爬升折返离场航线（egress_climb → egress_turn → egress_exit）。
 * - 位置与速度矢在三段交界处严格 C1 连续，滚转坡度与固定翼底座同号（左转为正、右转为负）且平滑滚入/改平；
 * - 智能左右分流（避让相邻并发架次已占用转弯侧）并执行 24 点圆弧边界安全校验，近边投送自动优先向战区内侧折返并在必要时收紧转弯半径防越界。
 */
export function planBankedEgressTurn(
  state = {},
  bounds = DEFAULT_BATTLEFIELD_BOUNDS,
  activeFlights = [],
) {
  const b = resolveBounds(bounds);
  const scales = state?.scales || GLOBAL_BALANCE_SCALES;
  const tier = normalizeDeliveryTier(state?.tier || state?.modelSlug, 'c130');
  const effectiveTier = tier === 'c17' ? 'c17' : 'c130';
  const spec = deriveDeliveryTierSpec(effectiveTier, { scales });

  const startX = Number.isFinite(Number(state?.x)) ? Number(state.x) : 0;
  const startZ = Number.isFinite(Number(state?.z)) ? Number(state.z) : 0;
  const startAltM = Number.isFinite(Number(state?.y ?? state?.altM)) ? Number(state.y ?? state.altM) : spec.dropAltM;
  const startYawRad = resolveStateYaw(state);

  const startSpeedMps = Math.max(40, Number.isFinite(Number(state?.speedMps)) ? Number(state.speedMps) : spec.dropSpeedMps);
  const egressSpeedMps = Math.max(startSpeedMps, Number.isFinite(Number(state?.egressSpeedMps)) ? Number(state.egressSpeedMps) : spec.egressSpeedMps);
  const turnSpeedMps = roundTo(lerp(startSpeedMps, egressSpeedMps, 0.45), 2);
  const maxBankDeg = clamp(Number.isFinite(Number(state?.maxBankDeg)) ? Number(state.maxBankDeg) : spec.maxBankDeg, 16, 45);
  const nominalClimbDistM = Number.isFinite(Number(state?.climbDistM))
    ? Math.max(60, Number(state.climbDistM))
    : (effectiveTier === 'c17' ? 260 : 210);
  const nominalRadiusM = Number.isFinite(Number(state?.turnRadiusM))
    ? Math.max(150, Number(state.turnRadiusM))
    : spec.egressTurnRadiusM;
  const minRadiusM = Math.min(nominalRadiusM, spec.minTurnRadiusM);
  const baseSweepDeg = Number.isFinite(Number(state?.sweepAngleDeg))
    ? clamp(Number(state.sweepAngleDeg), 90, 200)
    : (effectiveTier === 'c17' ? 168 : 172);
  const exitMarginM = Math.max(180, Number.isFinite(Number(state?.exitMarginM)) ? Number(state.exitMarginM) : 360);

  const traffic = countTurnSideTraffic(activeFlights, startX, startZ, startYawRad, effectiveTier);
  const requestedBias = Number(state?.turnSideBias || 0);
  const forceTurnSign = Number(state?.forceTurnSign) < 0 ? -1 : (Number(state?.forceTurnSign) > 0 ? 1 : 0);

  const baseSweepRad = baseSweepDeg * DEG2RAD;
  let chosen = planTurnArc({
    startX, startZ, startYawRad, bounds: b, nominalClimbDistM, nominalRadiusM, minRadiusM,
    leftSweepRad: baseSweepRad, rightSweepRad: baseSweepRad, traffic, requestedBias, forceTurnSign,
    limits: FIXED_TURN,
  });

  // 显式扫角或强制转向时不做交通微调，保留输入角度的精度。
  let sweepAngleDeg = baseSweepDeg;
  const sameSideTraffic = chosen.turnSign < 0 ? traffic.leftScore : traffic.rightScore;
  if (forceTurnSign === 0 && sameSideTraffic >= 0.9 && !Number.isFinite(Number(state?.sweepAngleDeg))) {
    const nudgedSweepDeg = clamp(baseSweepDeg - 8, 135, 185);
    const nudged = adjustSweep(chosen, nudgedSweepDeg * DEG2RAD, startYawRad, b, FIXED_TURN.safetyFloorM);
    if (nudged) {
      chosen = nudged;
      sweepAngleDeg = nudgedSweepDeg;
    }
  }
  const { climbDistM, turnStartX, turnStartZ } = chosen;

  const climbDurationSec = climbDistM / Math.max(25, (startSpeedMps + turnSpeedMps) * 0.5);
  const turnArcLengthM = chosen.radiusM * chosen.sweepAngleRad;
  const turnDurationSec = turnArcLengthM / Math.max(30, (turnSpeedMps + egressSpeedMps) * 0.5);

  const intersection = computeEgressBoundaryIntersection(
    chosen.endX,
    chosen.endZ,
    chosen.endYaw,
    b,
    { exitMarginM, minExitDistM: Math.max(450, exitMarginM + 120) },
  );
  const exitDurationSec = intersection.exitDistM / Math.max(35, egressSpeedMps);
  const totalDurationSec = climbDurationSec + turnDurationSec + exitDurationSec;

  const climbEndAltM = startAltM + (effectiveTier === 'c17' ? 46 : 38);
  const turnEndAltM = startAltM + (effectiveTier === 'c17' ? 118 : 104);
  const exitAltM = turnEndAltM + 26;

  return Object.freeze({
    kind: 'banked_fixed_wing',
    tier: effectiveTier,
    modelSlug: spec.modelSlug,
    startX,
    startZ,
    startAltM,
    startYawRad,
    turnSign: chosen.turnSign,
    turnDirection: chosen.turnSign > 0 ? 'right' : 'left',
    climbDistM,
    climbDurationSec,
    turnStartX,
    turnStartZ,
    turnCenterX: chosen.centerX,
    turnCenterZ: chosen.centerZ,
    turnRadiusM: chosen.radiusM,
    sweepAngleDeg,
    sweepAngleRad: chosen.sweepAngleRad,
    turnArcLengthM,
    turnDurationSec,
    turnEndX: chosen.endX,
    turnEndZ: chosen.endZ,
    egressYawRad: chosen.endYaw,
    egressDirX: Math.sin(chosen.endYaw),
    egressDirZ: Math.cos(chosen.endYaw),
    startSpeedMps,
    turnSpeedMps,
    egressSpeedMps,
    maxBankDeg,
    maxBankRad: maxBankDeg * DEG2RAD,
    climbEndAltM,
    turnEndAltM,
    exitAltM,
    minArcBoundaryMarginM: roundTo(chosen.minMargin, 2),
    turnArcInsideBounds: chosen.minMargin >= -1e-3,
    exitEdge: intersection.edge,
    exitEdgeLabel: intersection.edgeLabel,
    boundaryDistM: intersection.boundaryDistM,
    boundaryX: intersection.boundaryX,
    boundaryZ: intersection.boundaryZ,
    exitMarginM: intersection.exitMarginM,
    exitDistM: intersection.exitDistM,
    exitX: intersection.exitX,
    exitZ: intersection.exitZ,
    exitDurationSec,
    totalDurationSec,
  });
}

/**
 * 纯规则：对 planBankedEgressTurn 生成的固定翼折返航线执行逐帧位置/姿态/阶段采样。
 */
export function sampleBankedEgressTurn(plan, egressTimeSec = 0) {
  const t = Math.max(0, Number(egressTimeSec) || 0);
  const t1 = Math.max(1e-4, plan.climbDurationSec);
  const t2 = Math.max(1e-4, plan.turnDurationSec);
  const t3 = Math.max(1e-4, plan.exitDurationSec);
  const totalT = plan.totalDurationSec;

  if (t < t1) {
    const u = clamp(t / t1, 0, 1);
    const accel = (plan.turnSpeedMps - plan.startSpeedMps) / t1;
    const dist = plan.startSpeedMps * t + 0.5 * accel * t * t;
    const speedMps = plan.startSpeedMps + accel * t;
    const x = plan.startX + Math.sin(plan.startYawRad) * dist;
    const z = plan.startZ + Math.cos(plan.startYawRad) * dist;
    const y = lerp(plan.startAltM, plan.climbEndAltM, smoothstep(0, 1, u));
    const pitchDeg = lerp(4, 11, smoothstep(0, 0.55, u)) - lerp(0, 3, smoothstep(0.65, 1, u));
    // 爬升末段提前轻微滚入 18% 坡度，衔接转弯弧线更自然
    const preRoll = smoothstep(0.72, 1.0, u) * 0.18;
    const bankRad = -plan.turnSign * plan.maxBankRad * preRoll;
    return {
      phase: 'egress_climb',
      phaseProgress: u,
      totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
      x,
      y,
      z,
      yaw: plan.startYawRad,
      pitchRad: pitchDeg * DEG2RAD,
      pitchDeg,
      bankRad,
      bankDeg: bankRad * RAD2DEG,
      speedMps,
      yawRateRad: 0,
      nacelleTiltDeg: 0,
      pastBoundary: false,
      completed: false,
    };
  }

  if (t < t1 + t2) {
    const tau = t - t1;
    const u = clamp(tau / t2, 0, 1);
    const accel = (plan.egressSpeedMps - plan.turnSpeedMps) / t2;
    const arcDist = plan.turnSpeedMps * tau + 0.5 * accel * tau * tau;
    const speedMps = plan.turnSpeedMps + accel * tau;
    const theta = clamp(arcDist / Math.max(1, plan.turnRadiusM), 0, plan.sweepAngleRad);
    const yaw = wrapAngleRad(plan.startYawRad - plan.turnSign * theta);
    const x = plan.turnCenterX + plan.turnSign * plan.turnRadiusM * Math.cos(yaw);
    const z = plan.turnCenterZ - plan.turnSign * plan.turnRadiusM * Math.sin(yaw);
    const y = lerp(plan.climbEndAltM, plan.turnEndAltM, smoothstep(0, 1, u));
    const rollIn = lerp(0.18, 1.0, smoothstep(0, 0.18, u));
    const rollOut = 1.0 - smoothstep(0.80, 1.0, u);
    const bankEnv = Math.min(rollIn, rollOut);
    const bankRad = -plan.turnSign * plan.maxBankRad * bankEnv;
    const pitchDeg = lerp(8, 5, smoothstep(0, 1, u));
    const yawRateRad = -plan.turnSign * (speedMps / Math.max(1, plan.turnRadiusM));
    return {
      phase: 'egress_turn',
      phaseProgress: u,
      totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
      x,
      y,
      z,
      yaw,
      pitchRad: pitchDeg * DEG2RAD,
      pitchDeg,
      bankRad,
      bankDeg: bankRad * RAD2DEG,
      speedMps,
      yawRateRad,
      nacelleTiltDeg: 0,
      pastBoundary: false,
      completed: false,
    };
  }

  const tau = Math.min(t - (t1 + t2), t3);
  const u = clamp(tau / t3, 0, 1);
  const dist = Math.min(plan.exitDistM, plan.egressSpeedMps * tau);
  const x = plan.turnEndX + plan.egressDirX * dist;
  const z = plan.turnEndZ + plan.egressDirZ * dist;
  const y = lerp(plan.turnEndAltM, plan.exitAltM, smoothstep(0, 0.65, u));
  const pitchDeg = lerp(4.5, 0.5, smoothstep(0, 0.6, u));
  return {
    phase: 'egress_exit',
    phaseProgress: u,
    totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
    x,
    y,
    z,
    yaw: plan.egressYawRad,
    pitchRad: pitchDeg * DEG2RAD,
    pitchDeg,
    bankRad: 0,
    bankDeg: 0,
    speedMps: plan.egressSpeedMps,
    yawRateRad: 0,
    nacelleTiltDeg: 0,
    pastBoundary: dist >= plan.boundaryDistM - 1e-3,
    completed: t >= totalT - 1e-4,
  };
}

/**
 * 纯规则：规划旋翼与倾转旋翼（V-22 / CH-53 / CH-47 / MH-47）投送完毕后的拉起甩尾折返航线（egress_climb → egress_turn → egress_exit）。
 * - 紧凑爬升拉起 + 敏捷小半径甩尾回转（64~135m），与固定翼宽幅压坡折返形成鲜明区分；
 * - V-22 附带短舱倾转角通道（90° 悬停 → 50° 过渡 → 0° 平飞脱离）；
 * - 复用固定翼底座 computeRotorTurnaroundExit / computeEgressBoundaryIntersection 计算折返目标航向与 9km 出界点，并执行边界内弧校验与左右分流。
 */
export function planRotorEgressTurn(
  state = {},
  bounds = DEFAULT_BATTLEFIELD_BOUNDS,
  activeFlights = [],
) {
  const b = resolveBounds(bounds);
  const scales = state?.scales || GLOBAL_BALANCE_SCALES;
  const rawSlugOrTier = state?.modelSlug || state?.tier || 'ch47';
  const normTier = normalizeDeliveryTier(rawSlugOrTier, 'ch47');
  const effectiveTier = (normTier === 'v22' || normTier === 'ch53' || normTier === 'ch47') ? normTier : 'ch47';
  const spec = deriveDeliveryTierSpec(
    Object.hasOwn(VARIANT_LOOKUP_UPPER, String(rawSlugOrTier).toUpperCase()) ? rawSlugOrTier : effectiveTier,
    { scales },
  );
  const isTiltrotor = effectiveTier === 'v22';

  const startX = Number.isFinite(Number(state?.x)) ? Number(state.x) : 0;
  const startZ = Number.isFinite(Number(state?.z)) ? Number(state.z) : 0;
  const startAltM = Number.isFinite(Number(state?.y ?? state?.altM)) ? Number(state.y ?? state.altM) : spec.hoverAltM;
  const startYawRad = resolveStateYaw(state);

  const startSpeedMps = Math.max(0.4, Number.isFinite(Number(state?.speedMps))
    ? Number(state.speedMps)
    : (isTiltrotor ? 6 : 2));
  const egressSpeedMps = Math.max(startSpeedMps + 10, Number.isFinite(Number(state?.egressSpeedMps))
    ? Number(state.egressSpeedMps)
    : spec.egressSpeedMps);
  const turnSpeedMps = roundTo(
    isTiltrotor ? lerp(startSpeedMps, egressSpeedMps, 0.30) : lerp(startSpeedMps, egressSpeedMps, 0.28),
    2,
  );
  const maxBankDeg = clamp(Number.isFinite(Number(state?.maxBankDeg)) ? Number(state.maxBankDeg) : spec.maxBankDeg, 18, 42);
  const nominalClimbDistM = Number.isFinite(Number(state?.climbDistM))
    ? Math.max(14, Number(state.climbDistM))
    : (isTiltrotor ? 76 : (effectiveTier === 'ch53' ? 48 : 40));
  const nominalRadiusM = Number.isFinite(Number(state?.turnRadiusM))
    ? Math.max(36, Number(state.turnRadiusM))
    : spec.egressTurnRadiusM;
  const minRadiusM = Math.min(nominalRadiusM, spec.minTurnRadiusM);
  const exitMarginM = Math.max(160, Number.isFinite(Number(state?.exitMarginM)) ? Number(state.exitMarginM) : 300);

  const traffic = countTurnSideTraffic(activeFlights, startX, startZ, startYawRad, effectiveTier);
  const requestedBias = Number(state?.turnSideBias || 0);
  const forceTurnSign = Number(state?.forceTurnSign) < 0 ? -1 : (Number(state?.forceTurnSign) > 0 ? 1 : 0);
  const nacelleEgressRateScale = clamp(
    Number.isFinite(Number(state?.nacelleEgressRateScale)) ? Number(state.nacelleEgressRateScale) : 1.0,
    0.25,
    3.0,
  );

  // 先借助固定翼底座 computeRotorTurnaroundExit 确定折返基准航向（默认朝进场反方向折返）
  const turnaroundRef = computeRotorTurnaroundExit(startX, startZ, startYawRad, b, {
    preferredEdge: state?.preferredEdge || 'reverse',
    egressYawRad: state?.egressYawRad ?? null,
    yawOffsetRad: Number(state?.yawOffsetRad) || 0,
    exitMarginM,
  });

  // 根据期望离场航向推导左右两条合法正向扫掠角（若目标航向已几乎正对进场方向则保留极小平滑过渡）
  const signedDelta = wrapAngleRad(turnaroundRef.egressYawRad - startYawRad);
  const resolveSweepForSign = (sign) => {
    // 左转 sign=-1 时 yaw 增大 (+theta)，右转 sign=+1 时 yaw 减小 (-theta)
    if (Math.abs(signedDelta) < 8 * DEG2RAD) {
      return Math.max(12 * DEG2RAD, Math.abs(signedDelta));
    }
    let sweep = sign < 0 ? signedDelta : -signedDelta;
    if (sweep <= 1e-3) sweep += Math.PI * 2;
    // 对近乎 180° 的原向折返保持对称 180° 甩尾弧线
    if (Math.abs(Math.abs(signedDelta) - Math.PI) < 0.08) {
      sweep = Math.PI;
    }
    return clamp(sweep, 15 * DEG2RAD, 315 * DEG2RAD);
  };

  let chosen = planTurnArc({
    startX, startZ, startYawRad, bounds: b, nominalClimbDistM, nominalRadiusM, minRadiusM,
    leftSweepRad: resolveSweepForSign(-1), rightSweepRad: resolveSweepForSign(1),
    traffic, requestedBias, forceTurnSign, limits: ROTOR_TURN,
  });

  // 同侧已有旋翼交通时错开返航走廊，强制转向或指定离场航向时不偏移。
  const sameSideTraffic = chosen.turnSign < 0 ? traffic.leftScore : traffic.rightScore;
  if (forceTurnSign === 0 && sameSideTraffic >= 0.9 && !Number.isFinite(Number(state?.egressYawRad))) {
    const nudgedSweep = clamp(chosen.sweepAngleRad - 8 * DEG2RAD, 45 * DEG2RAD, 220 * DEG2RAD);
    chosen = adjustSweep(chosen, nudgedSweep, startYawRad, b, ROTOR_TURN.safetyFloorM) ?? chosen;
  }
  const { climbDistM, turnStartX, turnStartZ } = chosen;

  const climbDurationSec = climbDistM / Math.max(6, (startSpeedMps + turnSpeedMps) * 0.5);
  const turnArcLengthM = chosen.radiusM * chosen.sweepAngleRad;
  const turnDurationSec = turnArcLengthM / Math.max(14, (turnSpeedMps + egressSpeedMps) * 0.5);

  const intersection = computeEgressBoundaryIntersection(
    chosen.endX,
    chosen.endZ,
    chosen.endYaw,
    b,
    { exitMarginM, minExitDistM: Math.max(420, exitMarginM + 120) },
  );
  const exitDurationSec = intersection.exitDistM / Math.max(20, egressSpeedMps);
  const totalDurationSec = climbDurationSec + turnDurationSec + exitDurationSec;

  const climbEndAltM = Math.max(startAltM + (isTiltrotor ? 44 : 26), spec.approachAltM * 0.85);
  const turnEndAltM = Math.max(climbEndAltM + (isTiltrotor ? 28 : 16), spec.approachAltM + 14);
  const exitAltM = turnEndAltM + (isTiltrotor ? 18 : 10);

  return Object.freeze({
    kind: isTiltrotor ? 'tiltrotor_whip' : 'rotor_whip',
    tier: effectiveTier,
    modelSlug: spec.modelSlug,
    isTiltrotor,
    nacelleEgressRateScale,
    startX,
    startZ,
    startAltM,
    startYawRad,
    turnSign: chosen.turnSign,
    turnDirection: chosen.turnSign > 0 ? 'right' : 'left',
    preferredEdge: turnaroundRef.preferredEdge,
    climbDistM,
    climbDurationSec,
    turnStartX,
    turnStartZ,
    turnCenterX: chosen.centerX,
    turnCenterZ: chosen.centerZ,
    turnRadiusM: chosen.radiusM,
    sweepAngleDeg: chosen.sweepAngleRad * RAD2DEG,
    sweepAngleRad: chosen.sweepAngleRad,
    turnArcLengthM,
    turnDurationSec,
    turnEndX: chosen.endX,
    turnEndZ: chosen.endZ,
    egressYawRad: chosen.endYaw,
    egressDirX: Math.sin(chosen.endYaw),
    egressDirZ: Math.cos(chosen.endYaw),
    startSpeedMps,
    turnSpeedMps,
    egressSpeedMps,
    maxBankDeg,
    maxBankRad: maxBankDeg * DEG2RAD,
    climbEndAltM,
    turnEndAltM,
    exitAltM,
    minArcBoundaryMarginM: roundTo(chosen.minMargin, 2),
    turnArcInsideBounds: chosen.minMargin >= -1e-3,
    exitEdge: intersection.edge,
    exitEdgeLabel: intersection.edgeLabel,
    boundaryDistM: intersection.boundaryDistM,
    boundaryX: intersection.boundaryX,
    boundaryZ: intersection.boundaryZ,
    exitMarginM: intersection.exitMarginM,
    exitDistM: intersection.exitDistM,
    exitX: intersection.exitX,
    exitZ: intersection.exitZ,
    exitDurationSec,
    totalDurationSec,
  });
}

/**
 * 纯规则：对 planRotorEgressTurn 生成的旋翼/鱼鹰甩尾折返航线执行逐帧位置/姿态/短舱倾转角采样。
 */
export function sampleRotorEgressTurn(plan, egressTimeSec = 0) {
  const t = Math.max(0, Number(egressTimeSec) || 0);
  const t1 = Math.max(1e-4, plan.climbDurationSec);
  const t2 = Math.max(1e-4, plan.turnDurationSec);
  const t3 = Math.max(1e-4, plan.exitDurationSec);
  const totalT = plan.totalDurationSec;
  const tiltRate = Number.isFinite(Number(plan.nacelleEgressRateScale)) ? Number(plan.nacelleEgressRateScale) : 1.0;

  if (t < t1) {
    const u = clamp(t / t1, 0, 1);
    const sCurve = smoothstep(0, 1, u);
    const dist = (plan.startSpeedMps * u + (plan.turnSpeedMps - plan.startSpeedMps) * (u * u * u * (1.0 - 0.5 * u))) * t1;
    const speedMps = lerp(plan.startSpeedMps, plan.turnSpeedMps, sCurve);
    const x = plan.startX + Math.sin(plan.startYawRad) * dist;
    const z = plan.startZ + Math.cos(plan.startYawRad) * dist;
    const y = lerp(plan.startAltM, plan.climbEndAltM, sCurve);
    // 旋翼离地柔和前倾压鼻提速，消除离开悬停瞬间抬头抽搐
    const pitchDeg = lerp(1.8, -9.5, smoothstep(0.12, 1.0, u));
    const preRoll = smoothstep(0.65, 1.0, u) * 0.22;
    const bankRad = -plan.turnSign * plan.maxBankRad * preRoll;
    const nacelleTiltDeg = plan.isTiltrotor ? lerp(90, 48, smoothstep(0, 1, clamp(u * tiltRate, 0, 1))) : 0;
    return {
      phase: 'egress_climb',
      phaseProgress: u,
      totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
      x,
      y,
      z,
      yaw: plan.startYawRad,
      pitchRad: pitchDeg * DEG2RAD,
      pitchDeg,
      bankRad,
      bankDeg: bankRad * RAD2DEG,
      speedMps,
      yawRateRad: 0,
      nacelleTiltDeg,
      pastBoundary: false,
      completed: false,
    };
  }

  if (t < t1 + t2) {
    const tau = t - t1;
    const u = clamp(tau / t2, 0, 1);
    const accel = (plan.egressSpeedMps - plan.turnSpeedMps) / t2;
    const arcDist = plan.turnSpeedMps * tau + 0.5 * accel * tau * tau;
    const speedMps = plan.turnSpeedMps + accel * tau;
    const theta = clamp(arcDist / Math.max(1, plan.turnRadiusM), 0, plan.sweepAngleRad);
    const yaw = wrapAngleRad(plan.startYawRad - plan.turnSign * theta);
    const x = plan.turnCenterX + plan.turnSign * plan.turnRadiusM * Math.cos(yaw);
    const z = plan.turnCenterZ - plan.turnSign * plan.turnRadiusM * Math.sin(yaw);
    const y = lerp(plan.climbEndAltM, plan.turnEndAltM, smoothstep(0, 1, u));
    const rollIn = lerp(0.22, 1.0, smoothstep(0, 0.16, u));
    const rollOut = 1.0 - smoothstep(0.78, 1.0, u);
    const bankEnv = Math.min(rollIn, rollOut);
    const bankRad = -plan.turnSign * plan.maxBankRad * bankEnv;
    const pitchDeg = plan.isTiltrotor
      ? lerp(-4, 2, smoothstep(0, 1, u))
      : lerp(-9, -11, smoothstep(0, 0.65, u)) + lerp(0, 4, smoothstep(0.7, 1, u));
    const yawRateRad = -plan.turnSign * (speedMps / Math.max(1, plan.turnRadiusM));
    const nacelleTiltDeg = plan.isTiltrotor ? lerp(48, 0, smoothstep(0, 0.85, clamp(u * tiltRate, 0, 1))) : 0;
    return {
      phase: 'egress_turn',
      phaseProgress: u,
      totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
      x,
      y,
      z,
      yaw,
      pitchRad: pitchDeg * DEG2RAD,
      pitchDeg,
      bankRad,
      bankDeg: bankRad * RAD2DEG,
      speedMps,
      yawRateRad,
      nacelleTiltDeg,
      pastBoundary: false,
      completed: false,
    };
  }

  const tau = Math.min(t - (t1 + t2), t3);
  const u = clamp(tau / t3, 0, 1);
  const dist = Math.min(plan.exitDistM, plan.egressSpeedMps * tau);
  const x = plan.turnEndX + plan.egressDirX * dist;
  const z = plan.turnEndZ + plan.egressDirZ * dist;
  const y = lerp(plan.turnEndAltM, plan.exitAltM, smoothstep(0, 0.5, u));
  const pitchDeg = plan.isTiltrotor ? 1.5 : -7.5;
  return {
    phase: 'egress_exit',
    phaseProgress: u,
    totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
    x,
    y,
    z,
    yaw: plan.egressYawRad,
    pitchRad: pitchDeg * DEG2RAD,
    pitchDeg,
    bankRad: 0,
    bankDeg: 0,
    speedMps: plan.egressSpeedMps,
    yawRateRad: 0,
    nacelleTiltDeg: 0,
    pastBoundary: dist >= plan.boundaryDistM - 1e-3,
    completed: t >= totalT - 1e-4,
  };
}

/**
 * 纯规则：统一离场折返规划分派入口（固定翼走压坡爬升折返，旋翼/鱼鹰走拉起甩尾折返）。
 */
export function planTransportEgressTurn(state = {}, bounds = DEFAULT_BATTLEFIELD_BOUNDS, activeFlights = []) {
  const tier = normalizeDeliveryTier(state?.tier || state?.modelSlug, 'c130');
  if (tier === 'c17' || tier === 'c130') {
    return planBankedEgressTurn(state, bounds, activeFlights);
  }
  return planRotorEgressTurn(state, bounds, activeFlights);
}

/**
 * 纯规则：统一离场折返逐帧采样分派入口。
 */
export function sampleTransportEgressTurn(plan, egressTimeSec = 0) {
  if (!plan) return null;
  if (plan.kind === 'banked_fixed_wing') {
    return sampleBankedEgressTurn(plan, egressTimeSec);
  }
  return sampleRotorEgressTurn(plan, egressTimeSec);
}

/**
 * 纯规则：按固定时间步长采样整条离场折返轨迹（供小地图航线预览、单测曲率校验与 9km 轨迹可视化共用）。
 */
export function sampleEgressPolyline(plan, stepSec = 0.25) {
  if (!plan) return [];
  const dt = Math.max(0.05, Number(stepSec) || 0.25);
  const totalT = Math.max(0.1, Number(plan.totalDurationSec) || 1);
  const out = [];
  for (let t = 0; t < totalT; t += dt) {
    out.push({ t: roundTo(t, 4), ...sampleTransportEgressTurn(plan, t) });
  }
  out.push({ t: totalT, ...sampleTransportEgressTurn(plan, totalT) });
  return out;
}
