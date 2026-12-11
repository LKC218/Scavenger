/**
 * Scavenger 尸群物理冲击震退脉冲与减速控制器（SCAV-124）：
 * - 服务于 V-22 特快落地强下洗（2.2s 震退减速）与 C-130 LAPES 贴地滑行走廊清扫；
 * - 全量预分配 TypedArray 缓冲，热路径严格零每帧堆分配；
 * - 独立外置挂载至 `攻防与尸体结算.mjs` 的 beforeStep/afterStep 钩子，不增加满格 `流场与行为引擎.mjs` 行数；
 * - 位移推退经由 `queries.isPointBlockedByBuildingOBB` 做轴向滑移守卫，杜绝推入建筑内部。
 */

import { FIXED_DT, HORDE_ENTITY_FLAGS } from './尸群契约.mjs';

const { ALIVE } = HORDE_ENTITY_FLAGS;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function createHordeImpulseController({
  state,
  queries = {},
  fixedDt = FIXED_DT,
} = {}) {
  if (!state || !Number.isInteger(state.capacity) || state.capacity <= 0) {
    throw new TypeError('尸群冲击震退控制器需要有效的 SoA state');
  }
  const capacity = state.capacity;
  const dt = Number.isFinite(Number(fixedDt)) && Number(fixedDt) > 0 ? Number(fixedDt) : FIXED_DT;
  const { x, y, z, vx, vz, speed, flags, id } = state;

  const prevX = new Float32Array(capacity);
  const prevZ = new Float32Array(capacity);
  const pushVx = new Float32Array(capacity);
  const pushVz = new Float32Array(capacity);
  const pushRemTicks = new Uint16Array(capacity);
  const pushTotalTicks = new Uint16Array(capacity);
  const slowUntilTick = new Uint32Array(capacity);
  const slowFactor = new Float32Array(capacity);
  slowFactor.fill(1.0);

  const isBlocked = typeof queries?.isPointBlockedByBuildingOBB === 'function'
    ? queries.isPointBlockedByBuildingOBB.bind(queries)
    : null;
  const sampleHeight = typeof queries?.sampleTerrainHeight === 'function'
    ? queries.sampleTerrainHeight.bind(queries)
    : null;

  let activeTrackedCount = 0;
  let totalZonesApplied = 0;
  let totalZombiesPushed = 0;
  let totalZombiesSlowed = 0;

  const resultView = {
    affectedCount: 0,
    pushedCount: 0,
    slowedCount: 0,
    damagedCount: 0,
    killedCount: 0,
  };
  const statsView = {
    activeTrackedCount: 0,
    totalZonesApplied: 0,
    totalZombiesPushed: 0,
    totalZombiesSlowed: 0,
  };

  function reset() {
    pushRemTicks.fill(0);
    pushTotalTicks.fill(0);
    pushVx.fill(0);
    pushVz.fill(0);
    slowUntilTick.fill(0);
    slowFactor.fill(1.0);
    activeTrackedCount = 0;
    totalZonesApplied = 0;
    totalZombiesPushed = 0;
    totalZombiesSlowed = 0;
  }

  /**
   * 施加物理冲击区域：
   * - 圆形径向模式：传入 `{ x, z, radiusM, pushM, slowSec, slowFactor, damage }`（V-22 下洗）
   * - 定向走廊模式：额外传入 `{ dirX, dirZ, corridorLenM, corridorHalfWidthM }`（C-130 LAPES 滑行清扫）
   */
  function applyImpulseZone(spec = {}, tick = state.tick, onDamageSlot = null) {
    resultView.affectedCount = 0;
    resultView.pushedCount = 0;
    resultView.slowedCount = 0;
    resultView.damagedCount = 0;
    resultView.killedCount = 0;

    const cx = Number(spec?.x);
    const cz = Number(spec?.z);
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return resultView;

    const corridorLen = Math.max(0, Number(spec?.corridorLenM) || 0);
    const corridorHalfW = Math.max(0, Number(spec?.corridorHalfWidthM) || 0);
    const isCorridor = corridorLen > 0.5 && corridorHalfW > 0.5;
    const radiusM = Math.max(0, Number(spec?.radiusM) || 0);
    if (!isCorridor && radiusM <= 0.1) return resultView;

    let fwdX = Number(spec?.dirX) || 0;
    let fwdZ = Number(spec?.dirZ) || 0;
    if (isCorridor) {
      const len = Math.hypot(fwdX, fwdZ);
      if (len > 1e-5) {
        fwdX /= len;
        fwdZ /= len;
      } else {
        fwdX = 1;
        fwdZ = 0;
      }
    }
    const rightX = -fwdZ;
    const rightZ = fwdX;
    const halfLen = corridorLen * 0.5;

    const maxPush = clamp(Number(spec?.pushM) || 0, 0, 14.0);
    const slowSec = clamp(Number(spec?.slowSec) || 0, 0, 10.0);
    const targetSlowFactor = clamp(Number(spec?.slowFactor ?? 0.35), 0.12, 0.95);
    const baseDamage = Math.max(0, Number(spec?.damage) || 0);
    const slowTicks = slowSec > 0 ? Math.max(1, Math.round(slowSec / dt)) : 0;

    const aabbReach = isCorridor ? (halfLen + corridorHalfW + 1.0) : (radiusM + 0.5);
    const r2 = radiusM * radiusM;
    const count = state.count;
    totalZonesApplied += 1;

    for (let i = 0; i < count; i += 1) {
      if ((flags[i] & ALIVE) === 0) continue;
      const dx = x[i] - cx;
      if (dx > aabbReach || dx < -aabbReach) continue;
      const dz = z[i] - cz;
      if (dz > aabbReach || dz < -aabbReach) continue;

      let falloff = 0;
      let ux = 0;
      let uz = 0;

      if (isCorridor) {
        const along = dx * fwdX + dz * fwdZ;
        if (along < -halfLen || along > halfLen) continue;
        const lat = dx * rightX + dz * rightZ;
        const absLat = Math.abs(lat);
        if (absLat > corridorHalfW) continue;
        falloff = clamp(1.0 - (absLat / corridorHalfW) * 0.72, 0.25, 1.0);
        // 走廊内将丧尸向两侧吹飞 + 顺气流略微前推
        const sideSign = lat >= 0 ? 1 : -1;
        ux = rightX * sideSign * 0.86 + fwdX * 0.51;
        uz = rightZ * sideSign * 0.86 + fwdZ * 0.51;
        const uLen = Math.hypot(ux, uz) || 1;
        ux /= uLen;
        uz /= uLen;
      } else {
        const d2 = dx * dx + dz * dz;
        if (d2 > r2) continue;
        const dist = Math.sqrt(d2);
        falloff = clamp(1.0 - (dist / radiusM) * 0.75, 0.22, 1.0);
        if (dist > 1e-4) {
          ux = dx / dist;
          uz = dz / dist;
        } else {
          const ang = ((id[i] * 2654435761) >>> 0) / 4294967295 * Math.PI * 2;
          ux = Math.cos(ang);
          uz = Math.sin(ang);
        }
      }

      resultView.affectedCount += 1;

      if (baseDamage > 0 && typeof onDamageSlot === 'function') {
        const effDamage = baseDamage * (0.45 + 0.55 * falloff);
        const killed = Boolean(onDamageSlot(i, effDamage, ux, uz, 0.8 + falloff * 1.4));
        resultView.damagedCount += 1;
        if (killed) {
          resultView.killedCount += 1;
          continue;
        }
      }

      if (maxPush > 0.05) {
        const h = (((id[i] * 2246822519) >>> 0) & 0xffff) / 65535;
        const totalPush = maxPush * falloff * (0.86 + h * 0.28);
        const durTicks = clamp(Math.round((0.34 + falloff * 0.16) / dt), 10, 18);
        const v0 = (2.0 * totalPush) / ((durTicks + 1) * dt);
        pushTotalTicks[i] = durTicks;
        pushRemTicks[i] = durTicks;
        pushVx[i] = ux * v0;
        pushVz[i] = uz * v0;
        resultView.pushedCount += 1;
        totalZombiesPushed += 1;
      }

      if (slowTicks > 0) {
        const nextUntil = tick + slowTicks;
        if (nextUntil > slowUntilTick[i]) slowUntilTick[i] = nextUntil;
        const slotFactor = clamp(targetSlowFactor + (1.0 - falloff) * 0.22, targetSlowFactor, 0.85);
        if (slotFactor < slowFactor[i] || slowUntilTick[i] <= tick) {
          slowFactor[i] = slotFactor;
        }
        resultView.slowedCount += 1;
        totalZombiesSlowed += 1;
      }
    }

    if (resultView.pushedCount > 0 || resultView.slowedCount > 0) {
      activeTrackedCount = Math.max(activeTrackedCount, resultView.affectedCount);
    }
    return resultView;
  }

  function beforeStep(tick = state.tick) {
    if (activeTrackedCount <= 0) return;
    const count = state.count;
    for (let i = 0; i < count; i += 1) {
      if ((flags[i] & ALIVE) === 0) continue;
      if (pushRemTicks[i] > 0 || slowUntilTick[i] > tick) {
        prevX[i] = x[i];
        prevZ[i] = z[i];
      }
    }
  }

  function afterStep(tick = state.tick) {
    if (activeTrackedCount <= 0) return;
    const count = state.count;
    const recoverTicks = Math.max(1, Math.round(0.4 / dt));
    let stillActive = 0;

    for (let i = 0; i < count; i += 1) {
      const remPush = pushRemTicks[i];
      const slowUntil = slowUntilTick[i];
      if (remPush === 0 && slowUntil <= tick) {
        if (slowFactor[i] < 1.0) slowFactor[i] = 1.0;
        continue;
      }
      if ((flags[i] & ALIVE) === 0) {
        pushRemTicks[i] = 0;
        slowUntilTick[i] = 0;
        slowFactor[i] = 1.0;
        continue;
      }

      // 1. 平滑移速衰减（先减速、末段 0.4s 线性恢复至 1.0×，凸插值绝不穿墙）
      if (slowUntil > tick) {
        const remSlow = slowUntil - tick;
        let effScale = slowFactor[i];
        if (remSlow < recoverTicks) {
          const t = 1.0 - remSlow / recoverTicks;
          effScale = slowFactor[i] + (1.0 - slowFactor[i]) * t;
        }
        const moveDx = x[i] - prevX[i];
        const moveDz = z[i] - prevZ[i];
        x[i] = prevX[i] + moveDx * effScale;
        z[i] = prevZ[i] + moveDz * effScale;
        if (vx) vx[i] *= effScale;
        if (vz) vz[i] *= effScale;
        if (speed) speed[i] *= effScale;
        stillActive += 1;
      } else if (slowFactor[i] < 1.0) {
        slowFactor[i] = 1.0;
      }

      // 2. 连续阻尼物理推退（建筑 OBB 守卫 + 轴向滑移）
      if (remPush > 0) {
        const denom = Math.max(1, pushTotalTicks[i]);
        const frac = remPush / denom;
        const stepDx = pushVx[i] * frac * dt;
        const stepDz = pushVz[i] * frac * dt;
        const curX = x[i];
        const curZ = z[i];
        let nextX = curX + stepDx;
        let nextZ = curZ + stepDz;
        if (isBlocked) {
          if (isBlocked(nextX, nextZ)) {
            if (!isBlocked(nextX, curZ)) {
              nextZ = curZ;
            } else if (!isBlocked(curX, nextZ)) {
              nextX = curX;
            } else {
              nextX = curX;
              nextZ = curZ;
              pushRemTicks[i] = 1; // 贴墙即停，避免无效抖动
            }
          }
        }
        x[i] = nextX;
        z[i] = nextZ;
        if (sampleHeight) {
          const hy = Number(sampleHeight(nextX, nextZ));
          if (Number.isFinite(hy)) y[i] = hy;
        }
        pushRemTicks[i] -= 1;
        if (pushRemTicks[i] > 0) stillActive += 1;
      }
    }

    activeTrackedCount = stillActive;
  }

  function getStats(out = statsView) {
    out.activeTrackedCount = activeTrackedCount;
    out.totalZonesApplied = totalZonesApplied;
    out.totalZombiesPushed = totalZombiesPushed;
    out.totalZombiesSlowed = totalZombiesSlowed;
    return out;
  }

  return {
    applyImpulseZone,
    beforeStep,
    afterStep,
    reset,
    getStats,
  };
}
