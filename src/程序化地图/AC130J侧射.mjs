// 地面坐标命令独立于航线。判定、预览和结算共用同一左舷扇区。
import { deriveWeaponStatsFromSourceRef, balanceScale, GLOBAL_BALANCE_SCALES } from './数值基底与倍率规范.mjs';
import { insideBattlefield } from './固定翼投弹规划.mjs';
import { GUNSHIP_GUNS, GUNSHIP_MOUNTS, isGunshipSlug } from './固定翼炮艇档案.mjs';

export { isGunshipSlug };

export function createGunshipWeapons(slug = 'US_AC130J', scales = GLOBAL_BALANCE_SCALES) {
  if (!isGunshipSlug(slug)) return [];
  const midpoint = ([low, high]) => (low + high) / 2;
  const time = balanceScale(scales, 'combatTimeScale');
  return GUNSHIP_GUNS[slug].map(card => {
    const source = card.sourceRef;
    const { x, y, z, length } = GUNSHIP_MOUNTS[slug][card.id];
    const stats = deriveWeaponStatsFromSourceRef(source, {
      ...card, pylonIndices: [], muzzleLocal: [x + length, y, z],
      cooldownSec: midpoint(source.pause || source.reload) * time,
      shotInterval: (source.shotInterval ?? card.shotInterval ?? 0) * time,
    }, scales);
    if (source.magazineSize) {
      stats.magazineSize = source.magazineSize;
      stats.magazineRemaining = Math.min(stats.ammo, stats.magazineSize);
      stats.reloadSec = midpoint(source.reload) * time;
    }
    return stats;
  });
}

const valid = p => Number.isFinite(p?.x) && Number.isFinite(p?.z);
const point = p => ({ x: p.x, z: p.z });
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const TAU = Math.PI * 2;
export function createSideControl(center) {
  return { aim: point(center), cursor: null, queue: [], hold: null, transfers: [], lastShot: null, shots: 0 };
}

export function releaseSideFire(st, clear = false) {
  const c = st?.side;
  if (!c) return;
  const current = c.hold || (clear && c.queue[0]);
  if (current?.started) {
    const w = current.weapon;
    w.burstActive = false;
    w.cooldownRemaining = Math.max(w.cooldownRemaining, w.cooldownSec);
  }
  c.hold = null;
  c.cursor = null;
  if (clear) c.queue.length = 0;
}

export function orbitHeading(st) {
  return st.side ? Math.PI - st.orbitPhase : -st.orbitPhase;
}

function inSector(w, p, x, z, leftX, leftZ) {
  const dx = p.x - x, dz = p.z - z;
  const range = Math.hypot(dx, dz);
  return range > 0.1 && range <= w.maxRangeM && range >= w.minRangeM
    && dx * leftX + dz * leftZ >= range * Math.cos(w.halfArc * Math.PI / 180);
}

function overStation(st) {
  return (st.flightState === 'orbit' || st.flightState === 'damaged')
    && Math.abs(distance(st.unit.node.position, st.orbitCenter) - st.orbitRadius) < 32;
}

function missionEnded(st) {
  return st.bingoLockedRtb || st.crashed || st.evacuated || ['rtb','crashing','crashed','evacuated'].includes(st.flightState);
}

export function sideWindow(st, w, p, preview = false) {
  if (!st?.side || !w || !valid(p)) return { label: '未指定目标', ready: false, allowed: false, arcs: [] };
  if (!insideBattlefield(p)) return { label: '超出战区', ready: false, allowed: false, arcs: [] };
  const pos = st.unit.node.position, yaw = st.unit.node.rotation.y;
  const onStation = overStation(st);
  const inside = onStation && inSector(w, p, pos.x, pos.z, Math.cos(yaw), -Math.sin(yaw));
  const arcs = [];
  let covered = inside;
  if (preview || !inside) {
    const r = st.orbitRadius, center = st.orbitCenter;
    // 以目标的对径点起采样，避免遗漏远端狭窄窗口。
    const start = Math.atan2(center.z - p.z, center.x - p.x);
    for (let n = 0; n <= 96; n++) {
      const a = start - n * TAU / 96, dx = Math.cos(a), dz = Math.sin(a);
      const x = center.x + r * dx, z = center.z + r * dz;
      const open = inSector(w, p, x, z, -dx, -dz);
      covered ||= open;
      if (preview) arcs.push({ x, z, open });
      else if (open) break;
    }
  }
  const locked = missionEnded(st);
  const reason = locked ? '已脱离任务' : !w.ammo ? '弹药耗尽' : !covered ? '超出覆盖'
    : !onStation ? '转场中' : !inside ? '等待转入' : w.cooldownRemaining > 1e-8
      ? (w.burstActive ? '点射中' : w.magazineRemaining === 0 ? '换匣中' : w.magazineSize ? '复进中' : '装填中') : '';
  return { label: reason || '可射击', ready: !reason, allowed: !locked && w.ammo > 0 && covered, inside, arcs };
}

export function orderSideFire(st, w, p, { queue = false, hold = false } = {}) {
  if (!st?.side || !st.weapons.includes(w)) return { ok: false, reason: '未装配该武器' };
  if (hold && queue) return { ok: false, reason: '持续压制不能排队' };
  const status = sideWindow(st, w, p);
  if (!status.allowed) return { ok: false, reason: status.label };
  if (hold && w.inputMode !== 'side_hold') return { ok: false, reason: '重炮只支持单发' };
  const c = st.side;
  const reserved = queue ? c.queue.reduce((n, q) => n + (q.weapon === w ? q.remaining : 0), 0) : 0;
  if (reserved >= w.ammo || (queue && c.queue.length >= 16)) return { ok: false, reason: '已达队列或余弹上限' };
  releaseSideFire(st, !queue);
  const order = { weapon: w, target: point(p), remaining: Math.min(w.salvoCount, w.ammo - reserved) };
  if (hold) c.hold = order;
  else c.queue.push(order);
  return { ok: true, queued: queue, queueLength: c.queue.length, plannedCount: order.remaining, label: status.label };
}

export function stepSideControl(st, dt, fire, transfer) {
  const c = st.side;
  if (!c || dt <= 0 || missionEnded(st)) return;
  // 总库存包含匣内弹。换匣只恢复可击发量，切炮和松手都不影响独立换匣进度。
  for (const weapon of st.weapons) {
    if (weapon.magazineRemaining === 0 && weapon.cooldownRemaining <= 1e-8 && weapon.ammo > 0) {
      weapon.magazineRemaining = Math.min(weapon.magazineSize, weapon.ammo);
    }
  }
  const q = c.hold || c.queue[0];
  const p = q?.target || c.cursor || st.orbitCenter;
  if (valid(p)) {
    const gap = distance(c.aim, p);
    const t = Math.min(1, 270 * dt / Math.max(0.001, gap));
    c.aim.x += (p.x - c.aim.x) * t;
    c.aim.z += (p.z - c.aim.z) * t;
  }
  if (!q) {
    if (c.transfers.length && overStation(st)) transfer(c.transfers.shift());
    return;
  }
  const w = q.weapon;
  const status = sideWindow(st, w, q.target);
  if (!status.allowed && q !== c.hold) { c.queue.shift(); return; }
  if (!status.ready || distance(c.aim, q.target) > (q === c.hold ? 12 : 0.5)) return;
  if (!sideWindow(st, w, c.aim).ready) return;
  q.started = true;
  w.ammo--;
  c.shots++;
  c.lastShot = { ...c.aim, weaponId: w.id, caliberMm: w.caliberMm };
  const end = --q.remaining <= 0 || !w.ammo;
  w.cooldownRemaining = end ? w.cooldownSec : w.shotInterval;
  if (w.magazineSize && --w.magazineRemaining === 0 && w.ammo) w.cooldownRemaining = w.reloadSec;
  w.burstActive = !end;
  fire(w, c.lastShot);
  if (end) {
    if (q !== c.hold) c.queue.shift();
    else if (!w.ammo) c.hold = null;
    else { q.started = false; q.remaining = Math.min(w.ammo, w.salvoCount); }
  }
}
