// 沿用机炮的曳光与弹着渲染通道。每次只结算一个原站脉冲，声源、口径和弹量由当前挂载给出。
import { safeTerrainHeightAt } from './高度支撑.mjs';

export function fireGunPulses(st, plan, w, dt, simNowSec, muzzle, velocity, terrain, bridge, vfx, emit) {
  st.strafeFireTimer += dt;
  const count = plan.plannedStrafeRounds;
  while (st.strafeFireTimer + 1e-9 >= w.cooldownSec && w.ammo > 0 && st.strafeRoundsFired < count) {
    st.strafeFireTimer -= w.cooldownSec;
    const i = st.strafeRoundsFired++;
    const f = (i + 0.5) / count;
    const lateral = Math.sin((i + 1) * 2.4) * plan.strafeHalfWidthM * 0.45;
    const x = plan.startPos.x + (plan.endPos.x - plan.startPos.x) * f - plan.attackDir.z * lateral;
    const z = plan.startPos.z + (plan.endPos.z - plan.startPos.z) * f + plan.attackDir.x * lateral;
    const y = safeTerrainHeightAt(terrain, x, z, plan.targetPos.y) + 0.3;
    w.ammo--;
    const target = { x, y, z };
    emit({ kind: 'tracer30mm', weapon: w, origin: muzzle, speed: w.projectileSpeedMps, target,
      isTracer: true, roundIndex: i, simNowSec });
    // 录音是连续射击段。按武器节拍截取并交叠短淡出，取消或改令后不会留下整段长音。
    bridge?.scheduleWorldEvent?.(w.fireAudioKey, muzzle, {
      dedupKey: st.unit.id + '_' + w.id, powerTier: 'medium', startOffsetSec: 0.2 + (i * w.cooldownSec) % 0.6,
      maxDurationSec: w.cooldownSec + 0.025, fadeInSec: 0.005, fadeOutSec: 0.035, gain: 0.85,
    });
    vfx?.spawnMuzzleFlash?.(muzzle, { x: plan.attackDir.x, y: velocity.y / st.speedMps, z: plan.attackDir.z },
      simNowSec, velocity, st.unit.id + '_muzzle');
    st.muzzleGlow?.pulse?.(muzzle, 0.7);
    st.lastEvents.push({ type: 'gun_fired', weaponId: w.id, origin: { ...muzzle }, targetPos: target });
  }
}

// 无制导航弹只在离架时解算水平速度，飞行中不再修正方向，竖直方向沿重力轨迹积分。
export function setUnguidedFall(p, gravity, retarded) {
  const g = gravity * p.gravityScale;
  const height = Math.max(0.5, p.y - p.targetY);
  const duration = (p.vy + Math.sqrt(p.vy ** 2 + 2 * g * height)) / g;
  if (!retarded) {
    p.levelFall = true;
    p.vx = (p.targetX - p.x) / duration;
    p.vz = (p.targetZ - p.z) / duration;
    return;
  }
  p.retarded = {
    duration, vx: 2 * (p.targetX - p.x) / duration, vz: 2 * (p.targetZ - p.z) / duration,
  };
}

export function slowBomb(p, dt, gravity) {
  const { duration, vx, vz } = p.retarded;
  const factor = Math.max(0, 1 - (p.age - dt / 2) / duration);
  p.vx = vx * factor;
  p.vz = vz * factor;
  p.vy -= gravity * p.gravityScale * dt;
}

const eventCounters = Object.freeze({
  bomb_dropped: 'fired', gun_fired: 'fired', rocket_fired: 'fired', missile_fired: 'fired',
  bomb_lock_lost: 'lost', missile_lock_lost: 'lost', impact: 'impacts',
});
const emptyCounts = () => ({ fired: 0, impacts: 0, lost: 0 });
export function newSortieCounts(weapons) {
  return { ...emptyCounts(), byWeapon: Object.fromEntries(weapons.map(w => [w.id, emptyCounts()])) };
}

export function recordTacticalEvents(st, simNowSec) {
  if (!st.weapons[0]?.tactical || !st.lastEvents.length) return;
  const recent = st.tacticalEvents ??= [];
  for (const event of st.lastEvents) {
    if (!event.weaponId) continue;
    recent.push({ ...event, simNowSec });
    const key = eventCounters[event.type];
    const counts = st.sortieCounts.byWeapon[event.weaponId];
    if (key && counts) {
      counts[key]++;
      st.sortieCounts[key]++;
    }
  }
  if (recent.length > 96) recent.splice(0, recent.length - 96);
}
