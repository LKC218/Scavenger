/** 预览与实战共用的投弹计划。临时选点和追加只在提交通过后才占用队列。 */
import { groupDropPointsIntoCorridors } from './固定翼走廊分组.mjs';
import { evaluateWeaponFogAccess } from './固定翼视野许可.mjs';

export const DEFAULT_BATTLEFIELD_BOUNDS = Object.freeze({
  minX: -4425,
  maxX: 4575,
  minZ: -4150,
  maxZ: 4850,
});

const valid = pt => Number.isFinite(pt?.x) && Number.isFinite(pt?.z);
const inArea = (p, bounds) => valid(p) && (!bounds || (
  p.x >= bounds.minX && p.x <= bounds.maxX && p.z >= bounds.minZ && p.z <= bounds.maxZ
));
// 允许载机从图外转弯入航，但必须等实际挂点越过边界才可离架。
export const insideBattlefield = p => inArea(p, DEFAULT_BATTLEFIELD_BOUNDS);
export function bombAimPoint(point, margin) {
  const b = DEFAULT_BATTLEFIELD_BOUNDS;
  return {
    x: Math.max(b.minX + margin, Math.min(point.x, b.maxX - margin)),
    z: Math.max(b.minZ + margin, Math.min(point.z, b.maxZ - margin)),
  };
}

const fail = (reason, fields) => ({ ok: false, points: [], batches: [], reason, ...fields });

/** 同一趟中每次投放之间飞机至少前进一个装填间隔。余量不足以在越过目标前投完时拆趟。 */
export function groupBombPoints(weapon, points) {
  const corridors = groupDropPointsIntoCorridors(points);
  const spacing = weapon?.dropSpacingM;
  if (!weapon?.tactical || !(spacing > 0)) return corridors;
  const batches = [];
  for (const corridor of corridors) {
    let pass = [];
    for (const point of corridor) {
      const first = pass[0];
      if (first && Math.hypot(point.x - first.x, point.z - first.z) + spacing < pass.length * spacing) {
        batches.push(pass);
        pass = [];
      }
      pass.push(point);
    }
    if (pass.length) batches.push(pass);
  }
  return batches;
}

/** 以飞机沿航线的速度和武器装填时间确定弹间距。小于拖动阈值时保留单点意图。 */
export function planBombLine(weapon, startPos, endPos = startPos, available = weapon.ammo) {
  if (!insideBattlefield(startPos) || !insideBattlefield(endPos)) return fail('请在战区内划定投弹线');
  const dx = endPos.x - startPos.x, dz = endPos.z - startPos.z;
  const length = Math.hypot(dx, dz);
  const spacing = weapon.dropSpacingM;
  if (!Number.isFinite(spacing) || !(spacing > 0) || !Number.isFinite(length)) return fail('航弹间距无效');
  const count = length < 8 ? 1 : Math.max(2, 1 + Math.round(length / spacing));
  if (count > available || !Number.isFinite(available)) {
    return fail(`需要 ${count} 枚，可分配 ${available} 枚，请缩短投弹线或改用单点`, { ammoExhausted: true });
  }
  const points = Array.from({ length: count }, (_, i) => {
    const t = i / Math.max(1, count - 1);
    return { x: startPos.x + dx * t, z: startPos.z + dz * t };
  });
  return { ok: true, points, batches: groupBombPoints(weapon, points) };
}

/** 先验完整请求，拒绝时不改变正在执行的航线、待投序列、余弹或挂点。 */
export function validateStrikeOrder(w, order, reserved, bounds = DEFAULT_BATTLEFIELD_BOUNDS, fogQuery) {
  const { cmd, targetPos, startPos, endPos, missileTargets } = order;
  let { dropPoints } = order;
  const available = w.ammo - reserved;
  const bomb = w.actionCmd === 'bomb', missile = w.actionCmd === 'missile';
  if (cmd && cmd !== w.actionCmd) return fail('武器与打击指令不匹配');
  if ((dropPoints?.length && !bomb) || (missileTargets?.length && !missile)) return fail('目标类型与武器不匹配');
  // 只限制玩家指定的目标，转弯与入航点仍可在战区外。
  if (![targetPos, startPos, endPos].every(p => p == null || inArea(p, bounds))) return fail('目标在战区外');
  for (const list of [dropPoints, missileTargets]) {
    if (list != null && !Array.isArray(list)) return fail('目标列表无效');
    for (const point of list || []) if (!inArea(point, bounds)) return fail('请指定战区内有效的打击目标');
  }
  if (bomb && w.inputMode === 'drag_line' && startPos) {
    const line = planBombLine(w, startPos, endPos || startPos, available);
    if (!line.ok) return line;
    dropPoints = line.points;
  } else if (bomb && !dropPoints?.length && targetPos) {
    dropPoints = [targetPos];
  }
  const points = bomb ? dropPoints : missile && missileTargets?.length ? missileTargets : [targetPos || startPos];
  if (!points?.length || !points[0]) {
    return fail('请指定战区内有效的打击目标');
  }
  if (available <= 0 || ((bomb || (missile && w.tactical)) && points.length > available)) {
    return fail(`${w.name} 本次需 ${points.length} 枚，可分配 ${Math.max(0, available)} 枚`, {
      ammoExhausted: true, plannedCount: reserved, ammo: w.ammo,
    });
  }
  if (w.requiresLiveVision || missile || w.kind === 'agm' || w.kind === 'missile') {
    for (const [index, point] of points.entries()) {
      const access = evaluateWeaponFogAccess(w, point, fogQuery);
      const targetIndex = index + (order.dropIndexOffset || 0);
      if (!access.allowed) return fail(`第 ${targetIndex + 1} 点需实时视野，请先侦察或重新选点`, {
        fogBlocked: true, fogState: access.fogState, targetIndex,
      });
    }
  }
  return { ok: true, dropPoints, available };
}

// 目标编号属于整条投弹队列。弹种只决定各自的可用余量，跳过目标也不重排后面的编号。
export function nextDropOffset(state) {
  let n = 0;
  for (const p of [state.activeStrike, ...state.strikeQueue]) {
    if (p?.dropPoints?.length) n = Math.max(n, (p.dropIndexOffset || 0) + p.dropPoints.length);
  }
  return n;
}

export function pendingWeaponCount(plan, state) {
  if (plan.cmd === 'missile') return Math.max(0, (plan.missileTargets?.length ?? 1) - (plan.nextMissileIdx || 0));
  if (plan.cmd === 'bomb') return Math.max(0, (plan.dropPoints?.length ?? 1) - (plan.nextDropIdx || 0));
  const used = plan === state.activeStrike ? (plan.cmd === 'rocket' ? state.rocketsFiredInRun : state.strafeRoundsFired) : 0;
  return Math.max(0, (plan.plannedStrafeRounds || 1) - (used || 0));
}

/** 射击窗口即时复核，失锁只释放该点的预留，后续目标保持次序。 */
export function checkDropLock(st, plan, w, point, fogQuery, onStrikeLockLost) {
  if (!w.requiresLiveVision) return true;
  const access = evaluateWeaponFogAccess(w, point, fogQuery);
  if (access.allowed) return true;
  const targetIndex = (plan.dropIndexOffset || 0) + plan.nextDropIdx;
  const evt = {
    type: 'bomb_lock_lost', weaponId: w.id, weaponName: w.name, targetIndex,
    targetPos: { ...point }, fogState: access.fogState,
    reason: `第 ${targetIndex + 1} 点失锁，已跳过，未耗弹`,
  };
  st.lastEvents.push(evt);
  onStrikeLockLost?.(st.unit, evt, st);
  return false;
}
