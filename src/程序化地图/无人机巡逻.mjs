/**
 * 观察区只约束飞行航线。侦察仍由战争迷雾按飞机的实际位置、高度和遮挡结算。
 * 巡逻只额外保存下一站，当前站始终以固定翼控制器的 orbitCenter 为准。
 */
import { flyTacticalEntry } from './固定翼战术入航.mjs';

const ARRIVAL_MARGIN_M = 16;

export function isReconAircraft(st) {
  return st?.spec?.archetype === 'fixed_wing_uav';
}

// 高速侦察机的盘旋圈须能容纳巡航转弯，保留进圈余量，避免到位提示随着绕圈反复闪烁。
export function fitReconOrbit(spec) {
  const { gameStats, flightProfile: fp } = spec;
  const turnRadius = Math.ceil(gameStats.cruiseSpeedMps / fp.maxTurnRateRad);
  const minOrbitRadiusM = Math.min(fp.maxOrbitRadiusM, Math.max(fp.minOrbitRadiusM, turnRadius + ARRIVAL_MARGIN_M));
  const orbitRadiusM = Math.max(fp.orbitRadiusM, minOrbitRadiusM);
  return Object.freeze({
    ...spec,
    flightProfile: Object.freeze({ ...fp, minOrbitRadiusM, orbitRadiusM }),
    gameStats: Object.freeze({ ...gameStats, orbitRadiusRange: Object.freeze([minOrbitRadiusM, fp.maxOrbitRadiusM]) }),
  });
}

// 近处点射先飞出近限，再回转对准。按自机光电半径和转弯半径选取入航点。
// 低空视野小于近限时仍须友军照射，最终许可始终由发射瞬间的迷雾查询决定。
export function reconMissileEntry(st, weapon) {
  if (!isReconAircraft(st) || weapon?.actionCmd !== 'missile') return null;
  const { reconProfile, attackSpeedMps } = st.spec.gameStats;
  const sight = st.altitudeMode === 'low' ? reconProfile.lowRadiusM : reconProfile.highRadiusM;
  const turnRadius = attackSpeedMps / st.arch.maxTurnRateRad;
  const mid = (weapon.minRangeM + Math.min(sight, weapon.maxRangeM)) / 2;
  return Math.min(weapon.maxRangeM, Math.max(weapon.minRangeM + turnRadius, mid));
}

export function clearReconInbound(st) {
  if (st.unit.deployInbound?.kind === 'fixed_wing_edge') st.unit.deployInbound = null;
  st.inboundTangent = null;
  st.inboundFreeFuel = false;
  st.sprintEntryPoint = null;
  st.reconSweep = null;
}

function withinMap(point, bounds) {
  return Number.isFinite(point?.x) && Number.isFinite(point?.z)
    && point.x >= bounds.minX && point.x <= bounds.maxX
    && point.z >= bounds.minZ && point.z <= bounds.maxZ;
}

export function validReconStrike(cmd, targetPos, missileTargets, dropPoints, bounds) {
  if ((cmd && cmd !== 'missile') || dropPoints?.length) return false;
  const targets = missileTargets?.length ? missileTargets : [targetPos];
  return Array.isArray(targets) && targets.every(point => withinMap(point, bounds));
}

export function checkSweepLine(start, end, bounds) {
  if (!withinMap(start, bounds) || !withinMap(end, bounds)) return { ok: false, reason: '航线两端须在战区内' };
  const lengthM = Math.hypot(end.x - start.x, end.z - start.z);
  if (lengthM < 8) return { ok: false, reason: '请拖出至少 8 米的侦察航线' };
  return { ok: true, lengthM };
}

export function reconSweepLabel(sweep) {
  if (sweep.phase === 'approach') return '飞往起点';
  if (sweep.phase === 'return') return '返回原区';
  return '扫掠 ' + Math.floor(sweep.progress * 100) + '%';
}

// 扫掠期间保留原观察区和半径，改令只在校验通过后才接手飞行。
export function orderReconSweep(st, start, end, bounds) {
  if (!isReconAircraft(st) || !st.spec.missionProfile.includes('single_sweep')) return { ok: false, reason: '该机不支持航线侦察' };
  if (st.crashed || st.flightState === 'crashing') return { ok: false, reason: '无人机已损毁' };
  if (st.bingoLockedRtb) return { ok: false, bingoLocked: true, reason: '低油强制返航中' };
  if (st.evacuated || st.flightState === 'evacuated') return { ok: false, reason: '无人机已离场' };
  if (st.flightState === 'rtb') return { ok: false, reason: '请先取消返航' };
  const result = checkSweepLine(start, end, bounds);
  if (!result.ok) return result;
  clearReconInbound(st);
  const origin = { x: start.x, z: start.z };
  st.reconSweep = {
    start: origin, end: { x: end.x, z: end.z }, lengthM: result.lengthM, phase: 'approach', progress: 0,
    entry: { entryPoint: origin, attackYaw: Math.atan2(end.x - start.x, end.z - start.z) },
  };
  st.flightState = 'sprint';
  st.runTimer = 0;
  return result;
}

// 两段定半径转弯把机头对准拖线方向。实际越过起点后再计算进度，越过终点即交回普通转场。
export function flyReconSweep(st, distance) {
  const sweep = st.reconSweep;
  const { position: pos, rotation } = st.unit.node;
  let turn = 0;
  if (sweep.phase === 'approach') {
    turn = flyTacticalEntry(st, sweep.entry, distance);
    if (sweep.entry.phase !== 'run') return turn;
    sweep.phase = 'sweep';
  } else {
    pos.x += Math.sin(rotation.y) * distance;
    pos.z += Math.cos(rotation.y) * distance;
  }
  const { start, end, lengthM } = sweep;
  const along = (pos.x - start.x) * (end.x - start.x) + (pos.z - start.z) * (end.z - start.z);
  sweep.progress = Math.max(0, Math.min(1, along / (lengthM * lengthM)));
  if (sweep.progress >= 1) sweep.phase = 'return';
  return turn;
}

function halfOrbitSec(st, radius) {
  return Math.PI * radius / st.spec.gameStats.cruiseSpeedMps;
}

// 返回 null 代表由底座继续执行普通转场。追加、拒绝均不覆盖当前盘旋、打击或入航。
export function planReconZone(st, center, radius, bounds, append, advancing) {
  if (st.crashed || st.flightState === 'crashing') return { ok: false, reason: '无人机已损毁' };
  if (!withinMap(center, bounds)) return { ok: false, reason: '观察区须位于战区内' };
  if (append) {
    if (!st.spec.supportsPatrol) return { ok: false, reason: '该机仅支持单个观察区' };
    if (st.flightState === 'rtb') return { ok: false, reason: '返航中，请先重新指定观察区' };
    if (st.patrol) return { ok: false, reason: '双区巡逻已满，请先取消巡逻或重新指定观察区' };
    if (center.x === st.orbitCenter.x && center.z === st.orbitCenter.z) {
      return { ok: false, reason: '第二观察区与当前观察区重合' };
    }
    st.patrol = {
      next: { x: center.x, z: center.z },
      nextRadius: Number.isFinite(radius)
        ? Math.max(st.arch.minOrbitRadiusM, Math.min(st.arch.maxOrbitRadiusM, radius))
        : st.orbitRadius,
      legIndex: 0,
      remainingSec: halfOrbitSec(st, st.orbitRadius),
      untilSec: null,
    };
    return { ok: true, queued: true, queueLength: 1 };
  }
  if (!advancing) st.patrol = null;
  clearReconInbound(st);
  return null;
}

export function cancelReconPatrol(st) {
  if (!st?.spec?.supportsPatrol) return { ok: false, reason: '该机不支持双区巡逻' };
  if (!st.patrol) return { ok: false, reason: '当前未在双区巡逻' };
  st.patrol = null;
  return { ok: true };
}

function established(st) {
  if (st.flightState !== 'orbit' && st.flightState !== 'damaged') return false;
  const pos = st.unit.node?.position;
  return Boolean(pos && Math.hypot(pos.x - st.orbitCenter.x, pos.z - st.orbitCenter.z) <= st.orbitRadius + ARRIVAL_MARGIN_M);
}

export function reconTelemetry(st) {
  if (!isReconAircraft(st)) return {};
  const reconEstablished = established(st);
  const patrol = st.patrol;
  const sweep = st.reconSweep;
  return {
    reconEstablished,
    reconSweep: sweep ? {
      start: { ...sweep.start }, end: { ...sweep.end }, lengthM: sweep.lengthM,
      phase: sweep.phase, progress: sweep.progress,
    } : null,
    reconPatrol: st.spec.supportsPatrol ? {
      current: { ...st.orbitCenter },
      next: patrol ? { ...patrol.next } : null,
      legIndex: patrol?.legIndex ?? 0,
      active: Boolean(patrol),
      established: reconEstablished,
      dwellRemainingSec: patrol?.remainingSec ?? 0,
    } : null,
  };
}

// 各区驻留半圈。打击、脱离和返回途中暂停，恢复后仅补足当前区剩余时长。
export function stepReconPatrol(st, simNowSec, transfer) {
  const patrol = st.patrol;
  if (!patrol) return;
  if (!established(st) || st.activeStrike || st.strikeQueue.length) {
    patrol.untilSec = null;
    return;
  }
  patrol.untilSec ??= simNowSec + patrol.remainingSec;
  patrol.remainingSec = Math.max(0, patrol.untilSec - simNowSec);
  if (patrol.remainingSec > 0) return;
  const previous = { ...st.orbitCenter };
  const previousRadius = st.orbitRadius;
  if (!transfer(patrol.next, patrol.nextRadius).ok) {
    st.patrol = null;
    return;
  }
  patrol.next = previous;
  patrol.nextRadius = previousRadius;
  patrol.legIndex = 1 - patrol.legIndex;
  patrol.remainingSec = halfOrbitSec(st, st.orbitRadius);
  patrol.untilSec = null;
}
