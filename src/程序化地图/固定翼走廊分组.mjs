const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * 3A：将《Ebbtide》航弹连点序列按飞行走廊顺滑性分组（大拐角 > maxAngleDeg 或超跨距 > maxHopM 自动拆入下一趟队列）
 * @param {Array<{x:number,y?:number,z:number}>} points
 * @param {number} [maxAngleDeg=42]
 * @param {number} [maxHopM=460]
 * @returns {Array<Array<{x:number,y:number,z:number}>>}
 */
export function groupDropPointsIntoCorridors(points, maxAngleDeg = 42, maxHopM = 460) {
  if (!Array.isArray(points) || points.length === 0) return [];
  const valid = points
    .filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.z))
    .map(p => ({ x: p.x, y: Number.isFinite(p.y) ? p.y : 2.0, z: p.z }));
  if (valid.length <= 1) return valid.length ? [valid] : [];

  const cosThreshold = Math.cos((Math.max(10, Math.min(120, maxAngleDeg)) * Math.PI) / 180);
  const batches = [];
  let cur = [valid[0]];
  let corridorDir = null;

  for (let i = 1; i < valid.length; i += 1) {
    const pt = valid[i];
    const prev = cur[cur.length - 1];
    const dx = pt.x - prev.x;
    const dz = pt.z - prev.z;
    const segLen = Math.hypot(dx, dz);

    if (segLen < 1.5) {
      cur.push(pt);
      continue;
    }

    const ux = dx / segLen;
    const uz = dz / segLen;

    if (!corridorDir) {
      if (segLen > maxHopM) {
        batches.push(cur);
        cur = [pt];
        corridorDir = null;
      } else {
        corridorDir = { x: ux, z: uz };
        cur.push(pt);
      }
      continue;
    }

    const dotMain = ux * corridorDir.x + uz * corridorDir.z;
    if (dotMain < cosThreshold || segLen > maxHopM) {
      batches.push(cur);
      cur = [pt];
      corridorDir = null;
    } else {
      cur.push(pt);
    }
  }

  if (cur.length > 0) batches.push(cur);
  return batches;
}

/**
 * V2.4：判断新增导弹点能否并入既有导弹趟次（前方 ±maxAngleDeg 扇区同走廊且单趟总数 <= maxPerPass 时合并连射；大偏角/反向点拆趟）。
 * @param {object} plan
 * @param {{ x: number, y?: number, z: number }} newTarget
 * @param {{ x: number, z: number } | null} refPos
 * @param {{ maxAngleDeg?: number, maxPerPass?: number }} [opts]
 * @returns {boolean}
 */
export function canMergeMissileIntoPlan(plan, newTarget, refPos = null, { maxAngleDeg = 40, maxPerPass = 6, remainingSec = 0 } = {}) {
  if (!plan || plan.cmd !== 'missile' || !newTarget || !Number.isFinite(newTarget.x) || !Number.isFinite(newTarget.z)) {
    return false;
  }
  const existing = Array.isArray(plan.missileTargets) && plan.missileTargets.length > 0
    ? plan.missileTargets
    : (plan.targetPos ? [plan.targetPos] : []);
  if (existing.length >= Math.max(1, maxPerPass)) return false;

  const first = existing[0] || plan.targetPos;
  const anchor = (refPos && Number.isFinite(refPos.x) && Number.isFinite(refPos.z))
    ? refPos
    : (plan.entryPoint || first);
  if (!anchor || !first) return false;

  let dirX = Number(plan.attackDir?.x);
  let dirZ = Number(plan.attackDir?.z);
  const dLen = Math.hypot(dirX || 0, dirZ || 0);
  if (dLen > 1e-4) {
    dirX /= dLen;
    dirZ /= dLen;
  } else {
    const fdx = first.x - anchor.x;
    const fdz = first.z - anchor.z;
    const fl = Math.hypot(fdx, fdz);
    if (fl < 1e-4) return false;
    dirX = fdx / fl;
    dirZ = fdz / fl;
  }

  const dx = newTarget.x - anchor.x;
  const dz = newTarget.z - anchor.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 1.0) return false;

  const forwardProj = dx * dirX + dz * dirZ;
  const minForwardM = Math.max(80, (Number(plan.minRangeM) || 250) * 0.45);
  if (forwardProj < minForwardM) return false;

  const cosThreshold = Math.cos((clamp(maxAngleDeg, 5, 90) * Math.PI) / 180);
  if (!plan.tactical) return forwardProj / dist >= cosThreshold;

  // 从上一次可射时刻推算新目标的最早发射位置。连续装填后已经飞过近限或仍在射程外就另排一趟。
  const pending = existing.length - plan.nextMissileIdx;
  const advance = plan.missileRunSpeedMps * (Math.max(0, remainingSec) + pending * plan.reloadSec);
  const range = Math.hypot(dx - dirX * advance, dz - dirZ * advance);
  return range >= plan.minRangeM && range <= plan.maxRangeM && forwardProj - advance >= range * cosThreshold;
}

