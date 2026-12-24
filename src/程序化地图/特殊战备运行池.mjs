/**
 * Scavenger 特殊战备（ZHONGYA-04 喷火型）地面寻路、四足步态、战损表现与骨骼实例池（SCAV-152）。
 * - 导出无 Three.js 依赖纯控制核心 `createSpecialUnitController`（纯 Node 可测）；
 * - 导出完整 3D 运行池 `createSpecialUnitPool`（GLB 模板单次缓存、每实例独立 AnimationMixer、
 *   方案 A 隔离护卫生化涂装、540p miniature_sand 描边、四档距离骨骼降频 LOD 与零泄漏回收）；
 * - 与 129 车 `.scvveh` / `InstancedMesh` 管线完全隔离，严守同场上限 6 台。
 */
import { GLOBAL_BALANCE_SCALES } from './数值基底与倍率规范.mjs';
import { VEHICLE_DAMAGE_TIERS } from './尸群/攻防与尸体结算.mjs';
import {
  SPECIAL_UNIT_SLUGS, SPECIAL_UNIT_META, SPECIAL_UNIT_RUNTIME_CAPS, SPECIAL_UNIT_LIFECYCLE,
  isSpecialUnitSlug, resolveSpecialAnimUpdateInterval, deriveSpecialUnitCombatProfile,
  isPointInFlameCone, createSpecialAnimState, stepSpecialAnimState, stepFlameHeat,
} from './特殊战备契约.mjs';

export const SPECIAL_DAMAGE_TIERS = VEHICLE_DAMAGE_TIERS;
export const DEFAULT_WRECK_DURATION_SEC = 18;

const L = SPECIAL_UNIT_LIFECYCLE;
const TIER_BY_NAME = Object.freeze({
  HEALTHY: VEHICLE_DAMAGE_TIERS.HEALTHY,
  SMOKE: VEHICLE_DAMAGE_TIERS.SMOKE,
  FIRE: VEHICLE_DAMAGE_TIERS.FIRE,
  DESTROYED: VEHICLE_DAMAGE_TIERS.DESTROYED,
});
// ZHONGYA-04 双侧喷口相对机体原点的米制回退偏移（4.4m 重型机甲比例，无 Three.js 节点时供纯控制核心与离线单测使用）
const FALLBACK_NOZZLE_OFFSETS = Object.freeze([
  Object.freeze({ name: '火焰外饰_左', lx: 1.12, ly: 2.95, lz: 1.55 }),
  Object.freeze({ name: '火焰外饰_右', lx: -1.12, ly: 2.95, lz: 1.55 }),
]);
const SLOPE_PROBE_M = 1.35;
const MAX_SLOPE_RAD = 0.48;
const SLOPE_DAMP_RATE = 4.5;
const WRECK_TILT_DAMP_RATE = 4.8;
const DEFAULT_ARRIVAL_RADIUS_M = 0.75;
const TIME_EPS = 1e-9;

function wrapAngleRad(rad) {
  let a = Number.isFinite(rad) ? rad : 0;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}
const shortestAngleDelta = (fromRad, toRad) => wrapAngleRad(toRad - fromRad);
const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
const expDampAlpha = (rate, dt) => (dt <= 0 ? 0 : 1 - Math.exp(-Math.max(0, rate) * dt));

function normalizeSlug(slugOrRec) {
  const raw = typeof slugOrRec === 'string' ? slugOrRec : (slugOrRec?.slug ?? slugOrRec?.id ?? '');
  return raw === 'special:' + SPECIAL_UNIT_SLUGS.ZHONGYA_04_FLAME ? SPECIAL_UNIT_SLUGS.ZHONGYA_04_FLAME : raw;
}

function safeCall(fn) {
  try { return fn(); } catch { return undefined; }
}

function resolveDamageTierValue(tier, hp, maxHp, profile) {
  // P2-2：hp <= 0 时强制优先判为 DESTROYED，防止过期 damageTier 残留导致死尸存活
  if (hp <= 0) return VEHICLE_DAMAGE_TIERS.DESTROYED;
  if (typeof tier === 'number' && tier >= 0 && tier <= 3) return Math.floor(tier);
  if (typeof tier === 'string') {
    const key = tier.trim().toUpperCase();
    if (Object.hasOwn(TIER_BY_NAME, key)) return TIER_BY_NAME[key];
  }
  const scale = maxHp > 0 && profile.maxHp > 0 ? (maxHp / profile.maxHp) : 1;
  if (hp <= profile.fireHp * scale) return VEHICLE_DAMAGE_TIERS.FIRE;
  if (hp <= profile.smokeHp * scale) return VEHICLE_DAMAGE_TIERS.SMOKE;
  return VEHICLE_DAMAGE_TIERS.HEALTHY;
}

function normalizeWaypoints(rawWaypoints) {
  if (!Array.isArray(rawWaypoints)) return [];
  const list = [];
  for (let i = 0; i < rawWaypoints.length; i += 1) {
    const p = rawWaypoints[i];
    if (!p) continue;
    const x = Number(Array.isArray(p) ? p[0] : p.x);
    const z = Number(Array.isArray(p) ? (p.length >= 3 ? p[2] : p[1]) : p.z);
    if (Number.isFinite(x) && Number.isFinite(z)) list.push({ x, z });
  }
  return list;
}

function fillAnimInput(out, alive, slung, justLanded, speedMps, firing, overheated, hasTarget, moving, pulseTrigger) {
  out.alive = alive;
  out.slung = slung;
  out.justLanded = justLanded;
  out.speedMps = speedMps;
  out.firing = firing;
  out.overheated = overheated;
  out.hasTarget = hasTarget;
  out.moving = moving;
  out.pulseTrigger = pulseTrigger;
  return out;
}

function writeFallbackNozzles(unit, out) {
  const sinY = Math.sin(unit.yaw), cosY = Math.cos(unit.yaw);
  const sinP = Math.sin(unit.pitch), cosP = Math.cos(unit.pitch);
  const sinR = Math.sin(unit.roll), cosR = Math.cos(unit.roll);
  // YXZ 旋转矩阵基向量（前向 +Z、左向 +X、上向 +Y）
  const r00 = cosY * cosR + sinY * sinP * sinR, r10 = cosP * sinR, r20 = -sinY * cosR + cosY * sinP * sinR;
  const r01 = -cosY * sinR + sinY * sinP * cosR, r11 = cosP * cosR, r21 = sinY * sinR + cosY * sinP * cosR;
  const r02 = sinY * cosP, r12 = -sinP, r22 = cosY * cosP;

  out.unitId = unit.id;
  out.active = Boolean(unit.animState.flameActive);
  out.count = FALLBACK_NOZZLE_OFFSETS.length;
  if (!Array.isArray(out.nozzles)) out.nozzles = [];
  for (let i = 0; i < FALLBACK_NOZZLE_OFFSETS.length; i += 1) {
    const off = FALLBACK_NOZZLE_OFFSETS[i];
    let slot = out.nozzles[i];
    if (!slot) {
      slot = { name: off.name, x: 0, y: 0, z: 0, dirX: 0, dirY: 0, dirZ: 1 };
      out.nozzles[i] = slot;
    }
    slot.name = off.name;
    slot.x = unit.x + r00 * off.lx + r01 * off.ly + r02 * off.lz;
    slot.y = unit.y + r10 * off.lx + r11 * off.ly + r12 * off.lz;
    slot.z = unit.z + r20 * off.lx + r21 * off.ly + r22 * off.lz;
    slot.dirX = r02;
    slot.dirY = r12;
    slot.dirZ = r22;
  }
  return out;
}

/**
 * 纯逻辑特殊战备运行控制器（零 Three.js 依赖，供纯 Node 自动化测试与 3D 运行池复用）。
 */
export function createSpecialUnitController({
  scales = GLOBAL_BALANCE_SCALES,
  caps = SPECIAL_UNIT_RUNTIME_CAPS,
  sampleTerrainY = null,
  support = null,
  wreckDurationSec = DEFAULT_WRECK_DURATION_SEC,
  onCookOff = null,
  onDamageTierChange = null,
  onLifecycleChange = null,
  onMixerSample = null,
  onWreckExpired = null,
  onUnitRemoved = null,
} = {}) {
  const maxCap = Math.max(1, Math.floor(Number(caps?.maxActivePerField) || SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField));
  const resolvedWreckSec = Number.isFinite(wreckDurationSec) && wreckDurationSec > 0 ? wreckDurationSec : DEFAULT_WRECK_DURATION_SEC;
  const activeUnits = new Map();
  const wreckUnits = new Map();
  let unitSeq = 0;
  let simTimeSec = 0;
  let disposed = false;

  // 预分配每步复用结构，零热路径堆分配
  const _animInput = { alive: true, slung: false, justLanded: false, speedMps: 0, firing: false, overheated: false, hasTarget: false, moving: false, pulseTrigger: false };
  const _slopeScratch = { groundY: 0, pitch: 0, roll: 0 };
  const _expiredIds = [];

  function sampleY(x, z) {
    const raw = typeof sampleTerrainY === 'function' ? sampleTerrainY(x, z) : support?.heightAt?.(x, z);
    return Number.isFinite(raw) ? raw : 0;
  }

  function computeGroundSlope(x, z, yaw, out) {
    const fwdX = Math.sin(yaw), fwdZ = Math.cos(yaw);
    const leftX = Math.cos(yaw), leftZ = -Math.sin(yaw);
    const yC = sampleY(x, z);
    const yF = sampleY(x + fwdX * SLOPE_PROBE_M, z + fwdZ * SLOPE_PROBE_M);
    const yB = sampleY(x - fwdX * SLOPE_PROBE_M, z - fwdZ * SLOPE_PROBE_M);
    const yL = sampleY(x + leftX * SLOPE_PROBE_M, z + leftZ * SLOPE_PROBE_M);
    const yR = sampleY(x - leftX * SLOPE_PROBE_M, z - leftZ * SLOPE_PROBE_M);
    const avgY = 0.25 * (yF + yB + yL + yR);
    out.groundY = yC > avgY ? yC : avgY;
    out.pitch = clamp(Math.atan2(yB - yF, 2 * SLOPE_PROBE_M), -MAX_SLOPE_RAD, MAX_SLOPE_RAD);
    out.roll = clamp(Math.atan2(yL - yR, 2 * SLOPE_PROBE_M), -MAX_SLOPE_RAD, MAX_SLOPE_RAD);
    return out;
  }

  const resolveUnit = unitId => activeUnits.get(unitId) || wreckUnits.get(unitId) || null;

  function spawnUnit({
    unitId = null, slug = SPECIAL_UNIT_SLUGS.ZHONGYA_04_FLAME, x = 0, y = null, z = 0, yaw = 0,
    slung = false, initialLifecycle = null, team = 'player',
  } = {}) {
    if (disposed) return { ok: false, reason: 'pool_disposed', cap: maxCap };
    const cleanSlug = normalizeSlug(slug);
    if (!isSpecialUnitSlug(cleanSlug)) return { ok: false, reason: 'unsupported_slug', slug: cleanSlug };
    if (activeUnits.size >= maxCap) return { ok: false, reason: 'cap_reached', cap: maxCap, activeCount: activeUnits.size };
    const id = unitId ? String(unitId) : `zy04_${++unitSeq}`;
    if (activeUnits.has(id) || wreckUnits.has(id)) return { ok: false, reason: 'duplicate_unit_id', unitId: id };

    const profile = deriveSpecialUnitCombatProfile(cleanSlug, scales);
    const px = Number.isFinite(x) ? x : 0, pz = Number.isFinite(z) ? z : 0, pyaw = wrapAngleRad(yaw);
    const startSlung = Boolean(slung);
    const slope = computeGroundSlope(px, pz, pyaw, _slopeScratch);
    const py = Number.isFinite(y) ? (startSlung ? y : Math.max(y, slope.groundY)) : slope.groundY;
    const lifecycle0 = startSlung ? L.AIRLIFT_SLUNG : (initialLifecycle && Object.hasOwn(L, initialLifecycle) ? initialLifecycle : L.IDLE);

    const unit = {
      id, slug: cleanSlug, meta: SPECIAL_UNIT_META[cleanSlug], profile, team,
      x: px, y: py, z: pz, yaw: pyaw, pitch: startSlung ? 0 : slope.pitch, roll: startSlung ? 0 : slope.roll,
      speedMps: 0, vx: 0, vz: 0, yawVel: 0,
      waypoints: [], waypointIndex: 0, arrivalRadiusM: DEFAULT_ARRIVAL_RADIUS_M, targetFacingYaw: null,
      slung: startSlung, engageTarget: null, firingRequested: false, pulseTriggerPending: false,
      flameHeat: { heat: 0, overheated: false, lockTimerSec: 0 },
      flameTickAccumSec: 0, flameTickCount: 0, residualFireAccumSec: 0, combatSimSec: 0,
      animState: createSpecialAnimState(lifecycle0),
      animPulseSeq: 0,
      animAccumSec: 0, lastCameraDistM: 0, lastLodIntervalSec: 0, mixerUpdateCount: 0, mixerSkippedCount: 0,
      hp: profile.maxHp, maxHp: profile.maxHp, smokeHp: profile.smokeHp, fireHp: profile.fireHp,
      damageTier: VEHICLE_DAMAGE_TIERS.HEALTHY, alive: true, destroyed: false, cookOffTriggered: false,
      smokeFxActive: false, fireFxActive: false,
      wreckAgeSec: 0, wreckDurationSec: resolvedWreckSec,
      wreckTargetRoll: (unitSeq % 2 === 0 ? 1 : -1) * 1.18, wreckTargetPitch: 0.14,
      _nozzlePoseOut: {
        unitId: id, active: false, count: FALLBACK_NOZZLE_OFFSETS.length,
        nozzles: FALLBACK_NOZZLE_OFFSETS.map(o => ({ name: o.name, x: px, y: py, z: pz, dirX: 0, dirY: 0, dirZ: 1 })),
      },
    };
    activeUnits.set(id, unit);
    return { ok: true, unitId: id, unit, activeCount: activeUnits.size, cap: maxCap };
  }

  function setWaypoints(unitId, waypoints, { facingYaw = null, arrivalRadiusM = DEFAULT_ARRIVAL_RADIUS_M, keepTarget = false } = {}) {
    const u = activeUnits.get(unitId);
    if (!u) return { ok: false, reason: wreckUnits.has(unitId) ? 'unit_dead' : 'unit_not_found' };
    if (!u.alive || u.destroyed) return { ok: false, reason: 'unit_dead' };
    if (!u.animState.canCommand) return { ok: false, reason: 'command_locked', lifecycle: u.animState.lifecycle };
    const normalized = normalizeWaypoints(waypoints);
    if (!normalized.length) return { ok: false, reason: 'invalid_waypoints' };
    u.waypoints = normalized;
    u.waypointIndex = 0;
    u.arrivalRadiusM = Number.isFinite(arrivalRadiusM) && arrivalRadiusM > 0.1 ? arrivalRadiusM : DEFAULT_ARRIVAL_RADIUS_M;
    u.targetFacingYaw = Number.isFinite(facingYaw) ? wrapAngleRad(facingYaw) : null;
    if (!keepTarget) {
      u.engageTarget = null;
      u.firingRequested = false;
      u.pulseTriggerPending = false;
    }
    return { ok: true, waypointCount: normalized.length };
  }

  function setMoveTarget(unitId, x, z, opts = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return { ok: false, reason: 'invalid_target' };
    return setWaypoints(unitId, [{ x, z }], opts);
  }

  function stopUnit(unitId, { clearTarget = false } = {}) {
    const u = activeUnits.get(unitId);
    if (!u) return { ok: false, reason: wreckUnits.has(unitId) ? 'unit_dead' : 'unit_not_found' };
    u.waypoints = [];
    u.waypointIndex = 0;
    u.targetFacingYaw = null;
    if (clearTarget) {
      u.engageTarget = null;
      u.firingRequested = false;
    }
    return { ok: true };
  }

  function setSlungPose(unitId, pose = {}) {
    const u = activeUnits.get(unitId);
    if (!u || !u.alive) return { ok: false, reason: 'unit_not_found' };
    const prevLifecycle = u.animState.lifecycle;
    u.slung = true;
    u.waypoints = [];
    u.waypointIndex = 0;
    u.speedMps = u.vx = u.vz = u.yawVel = 0;
    u.firingRequested = false;

    const px = Number.isFinite(pose.x) ? pose.x : pose.position?.x;
    const py = Number.isFinite(pose.y) ? pose.y : pose.position?.y;
    const pz = Number.isFinite(pose.z) ? pose.z : pose.position?.z;
    const pyaw = Number.isFinite(pose.yaw) ? pose.yaw : pose.rotation?.y;
    const ppitch = Number.isFinite(pose.pitch) ? pose.pitch : pose.rotation?.x;
    const proll = Number.isFinite(pose.roll) ? pose.roll : pose.rotation?.z;
    if (Number.isFinite(px)) u.x = px;
    if (Number.isFinite(py)) u.y = py;
    if (Number.isFinite(pz)) u.z = pz;
    if (Number.isFinite(pyaw)) u.yaw = wrapAngleRad(pyaw);
    if (Number.isFinite(ppitch)) u.pitch = ppitch;
    if (Number.isFinite(proll)) u.roll = proll;

    stepSpecialAnimState(u.animState, fillAnimInput(_animInput, true, true, false, 0, false, false, false, false, false), 0);
    if (u.animState.lifecycle !== prevLifecycle) onLifecycleChange?.(u, prevLifecycle, u.animState.lifecycle);
    return { ok: true, lifecycle: u.animState.lifecycle };
  }

  function notifyLanded(unitId, landingPose = null) {
    const u = activeUnits.get(unitId);
    if (!u || !u.alive) return { ok: false, reason: 'unit_not_found' };
    const prevLifecycle = u.animState.lifecycle;
    u.slung = false;
    u.waypoints = [];
    u.waypointIndex = 0;
    u.speedMps = u.vx = u.vz = u.yawVel = 0;
    u.firingRequested = false;
    if (landingPose) {
      if (Number.isFinite(landingPose.x)) u.x = landingPose.x;
      if (Number.isFinite(landingPose.z)) u.z = landingPose.z;
      if (Number.isFinite(landingPose.yaw)) u.yaw = wrapAngleRad(landingPose.yaw);
    }
    const slope = computeGroundSlope(u.x, u.z, u.yaw, _slopeScratch);
    u.y = slope.groundY;
    u.pitch = slope.pitch;
    u.roll = slope.roll;

    stepSpecialAnimState(u.animState, fillAnimInput(_animInput, true, false, true, 0, false, false, false, false, false), 0);
    if (u.animState.lifecycle !== prevLifecycle) onLifecycleChange?.(u, prevLifecycle, u.animState.lifecycle);
    return { ok: true, lifecycle: u.animState.lifecycle, clipName: u.animState.clipName };
  }

  function setEngageTarget(unitId, target, { firing = true, pulseTrigger = false } = {}) {
    const u = activeUnits.get(unitId);
    if (!u) return { ok: false, reason: wreckUnits.has(unitId) ? 'unit_dead' : 'unit_not_found' };
    if (!u.alive) return { ok: false, reason: 'unit_dead' };
    if (!target) {
      u.engageTarget = null;
      u.firingRequested = false;
      return { ok: true, hasTarget: false };
    }
    if (!Number.isFinite(target.x) || !Number.isFinite(target.z)) return { ok: false, reason: 'invalid_target' };
    u.engageTarget = { x: target.x, z: target.z, y: Number.isFinite(target.y) ? target.y : null, id: target.id ?? null };
    u.firingRequested = Boolean(firing);
    if (pulseTrigger) u.pulseTriggerPending = true;
    return { ok: true, hasTarget: true };
  }

  function setFiring(unitId, firing, { pulseTrigger = false } = {}) {
    const u = activeUnits.get(unitId);
    if (!u || !u.alive) return { ok: false, reason: 'unit_not_found' };
    u.firingRequested = Boolean(firing);
    if (pulseTrigger) u.pulseTriggerPending = true;
    return { ok: true, firingRequested: u.firingRequested };
  }

  function syncDamageState(unitId, damageState = {}) {
    const u = resolveUnit(unitId);
    if (!u) return { ok: false, reason: 'unit_not_found' };
    if (u.destroyed) return { ok: true, damageTier: u.damageTier, alive: false, cookOffTriggered: u.cookOffTriggered };

    const prevTier = u.damageTier;
    const nextMaxHp = Number.isFinite(damageState.maxHp) && damageState.maxHp > 0 ? damageState.maxHp : u.maxHp;
    const rawHp = Number.isFinite(damageState.hp) ? damageState.hp : u.hp;
    const nextHp = damageState.alive === false ? 0 : clamp(rawHp, 0, nextMaxHp);
    const nextTier = damageState.alive === false
      ? VEHICLE_DAMAGE_TIERS.DESTROYED
      : resolveDamageTierValue(damageState.damageTier, nextHp, nextMaxHp, u.profile);

    u.maxHp = nextMaxHp;
    u.hp = nextTier === VEHICLE_DAMAGE_TIERS.DESTROYED ? 0 : nextHp;
    u.damageTier = nextTier;
    u.smokeFxActive = nextTier === VEHICLE_DAMAGE_TIERS.SMOKE || nextTier === VEHICLE_DAMAGE_TIERS.FIRE;
    u.fireFxActive = nextTier === VEHICLE_DAMAGE_TIERS.FIRE;
    if (nextTier !== prevTier) onDamageTierChange?.(u, prevTier, nextTier);

    if (nextTier === VEHICLE_DAMAGE_TIERS.DESTROYED) {
      const prevLifecycle = u.animState.lifecycle;
      u.alive = false;
      u.destroyed = true;
      u.slung = false;
      u.speedMps = u.vx = u.vz = u.yawVel = 0;
      u.waypoints = [];
      u.waypointIndex = 0;
      u.engageTarget = null;
      u.firingRequested = false;
      u.smokeFxActive = u.fireFxActive = false;
      u.wreckAgeSec = 0;

      stepSpecialAnimState(u.animState, fillAnimInput(_animInput, false, false, false, 0, false, false, false, false, false), 0);
      if (u.animState.lifecycle !== prevLifecycle) onLifecycleChange?.(u, prevLifecycle, u.animState.lifecycle);

      activeUnits.delete(u.id);
      wreckUnits.set(u.id, u);
      if (!u.cookOffTriggered) {
        u.cookOffTriggered = true;
        onCookOff?.(u, { unitId: u.id, slug: u.slug, x: u.x, y: u.y, z: u.z, yaw: u.yaw, cookOff: u.profile.cookOff });
      }
    }
    return {
      ok: true, damageTier: u.damageTier, alive: u.alive,
      smokeFxActive: u.smokeFxActive, fireFxActive: u.fireFxActive, cookOffTriggered: u.cookOffTriggered,
    };
  }

  function stepHeavyYaw(u, deltaYaw, loco, dt) {
    const maxRate = loco.turnRateRadPerSec;
    const turnAccel = Number.isFinite(loco.turnAccelRadPerSec2) && loco.turnAccelRadPerSec2 > 0
      ? loco.turnAccelRadPerSec2
      : maxRate * 2.2;
    const absErr = Math.abs(deltaYaw);
    if (absErr <= 1e-4 && Math.abs(u.yawVel) <= turnAccel * dt + 1e-4) {
      u.yawVel = 0;
      return true;
    }
    const sign = deltaYaw >= 0 ? 1 : -1;
    // 离散步零过冲制动包络：确保重型液压转向顺滑加速、临近目标平稳刹停绝不过冲
    const brakeRate = Math.sqrt(Math.max(0, 2 * turnAccel * Math.max(0, absErr - 0.5 * turnAccel * dt * dt)));
    const desiredVel = sign * Math.min(maxRate, brakeRate);
    const dv = desiredVel - u.yawVel;
    const maxDv = turnAccel * dt;
    u.yawVel = clamp(u.yawVel + clamp(dv, -maxDv, maxDv), -maxRate, maxRate);
    const stepYaw = u.yawVel * dt;
    if (absErr <= Math.abs(stepYaw) + 1e-4 && Math.abs(u.yawVel) <= Math.min(maxRate, Math.sqrt(2 * turnAccel * absErr) + maxDv)) {
      u.yaw = wrapAngleRad(u.yaw + deltaYaw);
      u.yawVel = 0;
      return true;
    }
    u.yaw = wrapAngleRad(u.yaw + stepYaw);
    return false;
  }

  function stepUnitLocomotion(u, dt) {
    const loco = u.profile.locomotion;
    let movingIntent = false;
    let steered = false;

    if (u.animState.canCommand && u.waypointIndex < u.waypoints.length) {
      while (u.waypointIndex < u.waypoints.length) {
        const wp = u.waypoints[u.waypointIndex];
        const isLast = u.waypointIndex === u.waypoints.length - 1;
        const reachR = isLast ? u.arrivalRadiusM : Math.max(u.arrivalRadiusM, 1.25);
        if (Math.hypot(wp.x - u.x, wp.z - u.z) <= reachR) u.waypointIndex += 1;
        else break;
      }
      if (u.waypointIndex < u.waypoints.length) {
        movingIntent = true;
        steered = true;
        const wp = u.waypoints[u.waypointIndex];
        const dx = wp.x - u.x, dz = wp.z - u.z;
        const dist = Math.hypot(dx, dz);
        const isLast = u.waypointIndex === u.waypoints.length - 1;
        const deltaYaw = shortestAngleDelta(u.yaw, Math.atan2(dx, dz));
        stepHeavyYaw(u, deltaYaw, loco, dt);

        // 重型四足机械蜘蛛转向厚重感：偏航角 > 55° 时先原地液压转身再大步推进
        const absDelta = Math.abs(deltaYaw);
        const alignFactor = absDelta > 0.96 ? 0.06 : Math.max(0.14, Math.cos(Math.min(Math.PI * 0.5, absDelta)));
        let targetSpeed = loco.maxSpeedMps * alignFactor;
        if (isLast) {
          const brakeDist = (u.speedMps * u.speedMps) / (2 * loco.decelMps2);
          if (dist <= brakeDist + u.arrivalRadiusM) {
            targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * loco.decelMps2 * Math.max(0, dist - u.arrivalRadiusM * 0.25)));
          }
        }
        u.speedMps = clamp(
          u.speedMps < targetSpeed ? Math.min(targetSpeed, u.speedMps + loco.accelMps2 * dt) : Math.max(targetSpeed, u.speedMps - loco.decelMps2 * dt),
          0, loco.maxSpeedMps,
        );
        const fwdX = Math.sin(u.yaw), fwdZ = Math.cos(u.yaw);
        const stepDist = u.speedMps * dt;
        if (isLast && dist <= stepDist + 0.05 && Math.abs(deltaYaw) < 0.45) {
          u.x = wp.x;
          u.z = wp.z;
          u.speedMps = u.vx = u.vz = 0;
          u.waypoints = [];
          u.waypointIndex = 0;
          movingIntent = false;
        } else {
          u.x += fwdX * stepDist;
          u.z += fwdZ * stepDist;
          u.vx = fwdX * u.speedMps;
          u.vz = fwdZ * u.speedMps;
        }
      } else {
        u.waypoints = [];
        u.waypointIndex = 0;
      }
    }

    if (!movingIntent) {
      if (u.speedMps > 0) {
        u.speedMps = Math.max(0, u.speedMps - loco.decelMps2 * dt);
        const fwdX = Math.sin(u.yaw), fwdZ = Math.cos(u.yaw);
        u.x += fwdX * u.speedMps * dt;
        u.z += fwdZ * u.speedMps * dt;
        u.vx = fwdX * u.speedMps;
        u.vz = fwdZ * u.speedMps;
      } else {
        u.vx = u.vz = 0;
      }
      if (u.animState.canCommand) {
        if (u.engageTarget) {
          const tdx = u.engageTarget.x - u.x, tdz = u.engageTarget.z - u.z;
          if (tdx * tdx + tdz * tdz > 1e-6) {
            steered = true;
            stepHeavyYaw(u, shortestAngleDelta(u.yaw, Math.atan2(tdx, tdz)), loco, dt);
          }
        } else if (u.targetFacingYaw !== null) {
          steered = true;
          const deltaYaw = shortestAngleDelta(u.yaw, u.targetFacingYaw);
          if (stepHeavyYaw(u, deltaYaw, loco, dt)) {
            u.yaw = u.targetFacingYaw;
            u.targetFacingYaw = null;
          }
        }
      }
    }
    if (!steered && u.yawVel !== 0) {
      const turnAccel = Number.isFinite(loco.turnAccelRadPerSec2) && loco.turnAccelRadPerSec2 > 0
        ? loco.turnAccelRadPerSec2
        : loco.turnRateRadPerSec * 2.2;
      const damp = turnAccel * dt;
      u.yawVel = Math.abs(u.yawVel) <= damp ? 0 : (u.yawVel - Math.sign(u.yawVel) * damp);
      u.yaw = wrapAngleRad(u.yaw + u.yawVel * dt);
    }

    // 9km 地形高程贴地与坡度俯仰/横滚平滑阻尼（防穿地）
    const slope = computeGroundSlope(u.x, u.z, u.yaw, _slopeScratch);
    u.y = slope.groundY;
    const alpha = expDampAlpha(SLOPE_DAMP_RATE, dt);
    u.pitch += (slope.pitch - u.pitch) * alpha;
    u.roll += (slope.roll - u.roll) * alpha;
    return movingIntent;
  }

  function step(dt, { cameraPos = null, cameraX = null, cameraY = null, cameraZ = null } = {}) {
    if (disposed) return;
    const seconds = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (seconds <= 0) return;
    simTimeSec += seconds;

    const cx = Number.isFinite(cameraX) ? cameraX : (Number.isFinite(cameraPos?.x) ? cameraPos.x : null);
    const cy = Number.isFinite(cameraY) ? cameraY : (Number.isFinite(cameraPos?.y) ? cameraPos.y : null);
    const cz = Number.isFinite(cameraZ) ? cameraZ : (Number.isFinite(cameraPos?.z) ? cameraPos.z : null);
    const hasCam = cx !== null && cz !== null;

    // 1. 活跃实例：无论视距远近，位置、热量、战斗计时与状态机均按全仿真步长推进
    for (const u of activeUnits.values()) {
      u.combatSimSec += seconds;
      const prevLifecycle = u.animState.lifecycle;
      const movingIntent = u.slung ? false : stepUnitLocomotion(u, seconds);

      const flameSpec = u.profile.flamethrower;
      const targetInCone = u.engageTarget
        ? isPointInFlameCone(u.x, u.z, u.yaw, u.engageTarget.x, u.engageTarget.z, flameSpec.rangeM, flameSpec.cosHalfAngle, flameSpec.minRangeM)
        : true;
      const wantsFire = Boolean(!u.slung && u.animState.canCommand && u.firingRequested && targetInCone);
      const canFireAfter = stepFlameHeat(u.flameHeat, wantsFire, seconds, flameSpec.heat);
      const isOverheated = Boolean(u.flameHeat.overheated || u.flameHeat.lockTimerSec > 0);
      const activeFiring = Boolean(wantsFire && canFireAfter && !isOverheated);

      const consumedPulse = Boolean(u.pulseTriggerPending);
      fillAnimInput(_animInput, u.alive, u.slung, false, u.speedMps, activeFiring, isOverheated, Boolean(u.engageTarget), movingIntent, consumedPulse);
      u.pulseTriggerPending = false;
      stepSpecialAnimState(u.animState, _animInput, seconds);
      if (consumedPulse && u.animState.lifecycle === L.ENGAGING) u.animPulseSeq += 1;
      if (u.animState.lifecycle !== prevLifecycle) onLifecycleChange?.(u, prevLifecycle, u.animState.lifecycle);

      if (u.animState.flameActive) {
        u.flameTickAccumSec += seconds;
        while (u.flameTickAccumSec + TIME_EPS >= flameSpec.tickIntervalSec) {
          u.flameTickAccumSec = Math.max(0, u.flameTickAccumSec - flameSpec.tickIntervalSec);
          u.flameTickCount += 1;
        }
        u.residualFireAccumSec += seconds;
      } else {
        u.flameTickAccumSec = 0;
      }

      // 2. 远景骨骼四档 LOD 采样调度（仅节流骨骼采样，不影响仿真）
      const distM = hasCam ? Math.hypot(u.x - cx, cy !== null ? u.y - cy : 0, u.z - cz) : 0;
      u.lastCameraDistM = distM;
      const lodInterval = resolveSpecialAnimUpdateInterval(distM, caps);
      u.lastLodIntervalSec = lodInterval;

      if (lodInterval === 0) {
        u.animAccumSec = 0;
        u.mixerUpdateCount += 1;
        onMixerSample?.(u, seconds, u.animState, lodInterval);
      } else if (Number.isFinite(lodInterval)) {
        u.animAccumSec += seconds;
        if (u.animAccumSec + TIME_EPS >= lodInterval) {
          // P2-1：非整除步长下按档位扣除并保留余量，避免采样率向下漂移
          const steps = Math.max(1, Math.floor((u.animAccumSec + TIME_EPS) / lodInterval));
          const sampleDt = steps * lodInterval;
          u.animAccumSec = Math.max(0, u.animAccumSec - sampleDt);
          u.mixerUpdateCount += 1;
          onMixerSample?.(u, sampleDt, u.animState, lodInterval);
        } else {
          u.mixerSkippedCount += 1;
        }
      } else {
        u.animAccumSec = 0;
        u.mixerSkippedCount += 1;
      }
    }

    // 3. 残骸侧倾倒伏与到期回收
    _expiredIds.length = 0;
    const tiltAlpha = expDampAlpha(WRECK_TILT_DAMP_RATE, seconds);
    for (const w of wreckUnits.values()) {
      w.wreckAgeSec += seconds;
      w.roll += (w.wreckTargetRoll - w.roll) * tiltAlpha;
      w.pitch += (w.wreckTargetPitch - w.pitch) * tiltAlpha;
      w.y = sampleY(w.x, w.z);
      if (w.wreckAgeSec + TIME_EPS >= w.wreckDurationSec) _expiredIds.push(w.id);
    }
    for (let i = 0; i < _expiredIds.length; i += 1) {
      const id = _expiredIds[i];
      const expired = wreckUnits.get(id);
      if (!expired) continue;
      wreckUnits.delete(id);
      onWreckExpired?.(id, expired);
      onUnitRemoved?.(id, expired);
    }
  }

  function getFlameNozzleWorldPoses(unitId, out = null) {
    const u = resolveUnit(unitId);
    return u ? writeFallbackNozzles(u, out || u._nozzlePoseOut) : null;
  }

  function removeUnit(unitId) {
    const u = activeUnits.get(unitId) || wreckUnits.get(unitId);
    if (!u) return false;
    activeUnits.delete(unitId);
    wreckUnits.delete(unitId);
    safeCall(() => onUnitRemoved?.(unitId, u));
    return true;
  }

  function clear() {
    for (const id of [...activeUnits.keys(), ...wreckUnits.keys()]) {
      safeCall(() => removeUnit(id));
    }
    activeUnits.clear();
    wreckUnits.clear();
  }

  function dispose() {
    disposed = true;
    try {
      clear();
    } finally {
      activeUnits.clear();
      wreckUnits.clear();
    }
  }

  function getSnapshot() {
    const units = [];
    for (const u of activeUnits.values()) {
      units.push({
        id: u.id, slug: u.slug, x: u.x, y: u.y, z: u.z, yaw: u.yaw, pitch: u.pitch, roll: u.roll,
        speedMps: u.speedMps, hp: u.hp, maxHp: u.maxHp, damageTier: u.damageTier, alive: u.alive, slung: u.slung,
        lifecycle: u.animState.lifecycle, clipName: u.animState.clipName, timeScale: u.animState.timeScale,
        canCommand: u.animState.canCommand, flameActive: u.animState.flameActive,
        heat: u.flameHeat.heat, overheated: u.flameHeat.overheated,
        smokeFxActive: u.smokeFxActive, fireFxActive: u.fireFxActive,
        lastCameraDistM: u.lastCameraDistM, lastLodIntervalSec: u.lastLodIntervalSec,
        mixerUpdateCount: u.mixerUpdateCount, mixerSkippedCount: u.mixerSkippedCount,
      });
    }
    const wrecks = [];
    for (const w of wreckUnits.values()) {
      wrecks.push({
        id: w.id, slug: w.slug, x: w.x, y: w.y, z: w.z, yaw: w.yaw, pitch: w.pitch, roll: w.roll,
        wreckAgeSec: w.wreckAgeSec, wreckDurationSec: w.wreckDurationSec, cookOffTriggered: w.cookOffTriggered,
      });
    }
    return {
      cap: maxCap, activeCount: activeUnits.size, wreckCount: wreckUnits.size,
      remainingCapacity: Math.max(0, maxCap - activeUnits.size), simTimeSec, disposed, units, wrecks,
    };
  }

  return {
    spawnUnit, setMoveTarget, setWaypoints, stopUnit, setSlungPose, notifyLanded,
    setEngageTarget, setFiring, syncDamageState, step,
    getUnit: resolveUnit,
    getActiveUnits: () => Array.from(activeUnits.values()),
    getWreckUnits: () => Array.from(wreckUnits.values()),
    getActiveCount: () => activeUnits.size,
    getWreckCount: () => wreckUnits.size,
    getRemainingCapacity: () => Math.max(0, maxCap - activeUnits.size),
    hasCapacity: (count = 1) => !disposed && (activeUnits.size + Math.max(1, count)) <= maxCap,
    getFlameNozzleWorldPoses, removeUnit, clear, dispose, getSnapshot,
  };
}

// ============================================================================
// 3D 运行池层（复用 GLB 模板、独立 AnimationMixer、方案 A 涂装与 540p 风格描边）
// ============================================================================

function cloneRigHierarchy(templateScene, THREE) {
  const clone = templateScene.clone(true);
  const ownedClonedMats = [];
  // 为每个实例预克隆材质（共享模板几何与纹理），确保单机战损/销毁绝不污染模板或其余实例
  clone.traverse(obj => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(m => {
        const cm = m?.clone ? m.clone() : m;
        if (cm && cm !== m) ownedClonedMats.push(cm);
        return cm;
      });
    } else if (obj.material?.clone) {
      const cm = obj.material.clone();
      ownedClonedMats.push(cm);
      obj.material = cm;
    }
  });
  const nodeByName = new Map();
  clone.traverse(n => { if (n.name) nodeByName.set(n.name, n); });
  clone.traverse(obj => {
    if (!obj.isSkinnedMesh || !obj.skeleton) return;
    const bones = obj.skeleton.bones.map(b => nodeByName.get(b.name) || b);
    obj.bind(new THREE.Skeleton(bones, obj.skeleton.boneInverses), obj.bindMatrix);
  });
  return { rigBodyGroup: clone, ownedClonedMats };
}

function isOutlineOrAuxNode(obj) {
  const name = String(obj?.name || '');
  return Boolean(
    obj?.userData?.isStylizedOutline
    || obj?.userData?.__isOutline
    || /_outline$/i.test(name)
    || /^__zy04_nozzle_anchor_/.test(name)
    || name === '__special_flame_fx__'
    || name === '__zy04_damage_fx__',
  );
}

/**
 * 精准提取最外层左右双侧喷口定位节点（最多 2 个），严格排除描边网格与已命中父节点的全部子网格。
 */
export function selectNozzleNodes(root, nozzleHint = '火焰外饰', THREE = null) {
  if (!root || !nozzleHint) return [];
  const candidates = [];
  const walk = (node, ancestorMatched) => {
    if (!node || isOutlineOrAuxNode(node)) return;
    const matched = !ancestorMatched && Boolean(node.name && String(node.name).includes(nozzleHint));
    if (matched) {
      candidates.push(node);
      // 最外层已命中喷口定位节点，不再递归其合批子网格与描边子节点
      return;
    }
    const children = node.children;
    if (Array.isArray(children)) {
      for (let i = 0; i < children.length; i += 1) walk(children[i], false);
    }
  };
  walk(root, false);
  if (candidates.length <= 2) return candidates;

  // 若模型在同级拆分多个喷口零件，按机体左右侧（X>=0 / X<0）各保留 1 个最优代表，严格不超过 2 个
  const box = THREE ? new THREE.Box3() : null;
  const center = THREE ? new THREE.Vector3() : null;
  const measure = (node) => {
    if (box && center && typeof node.updateMatrixWorld === 'function') {
      box.setFromObject(node);
      if (!box.isEmpty()) {
        box.getCenter(center);
        return { x: center.x, z: box.max.z };
      }
    }
    return { x: Number(node.position?.x) || 0, z: Number(node.position?.z) || 0 };
  };
  let leftBest = null, leftScore = -Infinity;
  let rightBest = null, rightScore = -Infinity;
  for (let i = 0; i < candidates.length; i += 1) {
    const node = candidates[i];
    const m = measure(node);
    const score = (node.isMesh ? 0 : 10) + m.z;
    if (m.x >= 0) {
      if (score > leftScore) { leftScore = score; leftBest = node; }
    } else if (score > rightScore) {
      rightScore = score; rightBest = node;
    }
  }
  const picked = [];
  if (leftBest) picked.push(leftBest);
  if (rightBest) picked.push(rightBest);
  return picked.length ? picked : candidates.slice(0, 2);
}

function attachNozzleAnchors(rigBodyGroup, nozzleHint, THREE) {
  const anchors = [];
  rigBodyGroup.updateMatrixWorld(true);
  const nozzles = selectNozzleNodes(rigBodyGroup, nozzleHint, THREE);
  if (!nozzles.length) return anchors;

  const box = new THREE.Box3(), center = new THREE.Vector3();
  const tipWorld = new THREE.Vector3(), fwdWorld = new THREE.Vector3();
  for (let i = 0; i < nozzles.length; i += 1) {
    const nozzle = nozzles[i];
    box.setFromObject(nozzle);
    box.getCenter(center);
    tipWorld.set(center.x, center.y, box.max.z);
    fwdWorld.set(center.x, center.y, box.max.z + 1);
    const tipLocal = nozzle.worldToLocal(tipWorld.clone());
    const fwdLocal = nozzle.worldToLocal(fwdWorld.clone());
    const anchor = new THREE.Object3D();
    anchor.name = `__zy04_nozzle_anchor_${i}__`;
    anchor.position.copy(tipLocal);
    anchor.lookAt(fwdLocal);
    nozzle.add(anchor);
    anchors.push({ name: nozzle.name, anchor });
  }
  return anchors;
}

function createLightweightDamageFx(THREE, parentNode) {
  const fxGroup = new THREE.Group();
  fxGroup.name = '__zy04_damage_fx__';
  const smokeGeo = new THREE.SphereGeometry(0.58, 8, 6);
  const smokeMat = new THREE.MeshBasicMaterial({ color: 0x26292d, transparent: true, opacity: 0.65, depthWrite: false });
  const smokeMesh = new THREE.Mesh(smokeGeo, smokeMat);
  smokeMesh.position.set(0, 3.55, -0.18);
  smokeMesh.visible = false;

  const fireGeo = new THREE.ConeGeometry(0.42, 1.15, 8);
  const fireMat = new THREE.MeshBasicMaterial({
    color: 0xff6e1a, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const fireMesh = new THREE.Mesh(fireGeo, fireMat);
  fireMesh.position.set(0, 3.48, 0.08);
  fireMesh.visible = false;

  fxGroup.add(smokeMesh, fireMesh);
  parentNode.add(fxGroup);

  let phase = 0;
  return {
    setTier(smokeActive, fireActive) {
      smokeMesh.visible = Boolean(smokeActive);
      fireMesh.visible = Boolean(fireActive);
    },
    update(dt, smokeActive, fireActive) {
      smokeMesh.visible = Boolean(smokeActive);
      fireMesh.visible = Boolean(fireActive);
      if (!smokeActive && !fireActive) return;
      phase += dt * 10;
      if (smokeActive) {
        const s = 0.85 + Math.sin(phase * 0.7) * 0.16;
        smokeMesh.scale.set(s, s * 1.15, s);
        smokeMesh.position.y = 3.55 + Math.sin(phase * 0.9) * 0.18;
      }
      if (fireActive) {
        const f = 0.82 + Math.sin(phase * 2.1) * 0.22;
        fireMesh.scale.set(0.9 + Math.cos(phase * 1.5) * 0.12, f, 0.9 + Math.sin(phase * 1.3) * 0.12);
      }
    },
    dispose() {
      fxGroup.removeFromParent();
      smokeGeo.dispose();
      smokeMat.dispose();
      fireGeo.dispose();
      fireMat.dispose();
    },
  };
}

/**
 * 创建特殊战备 3D 运行池（浏览器内自动懒加载 Meshopt GLB / 方案 A 涂装 / 540p 风格化描边；
 * Node 测试环境可传入 `instanceFactory` 离线验证完整池生命周期与资源归零）。
 */
export function createSpecialUnitPool({
  THREE = null, scene = null, envMap = null, resolution = [960, 540], liveryMode = 'airlift_bio_escort',
  scales = GLOBAL_BALANCE_SCALES, caps = SPECIAL_UNIT_RUNTIME_CAPS, sampleTerrainY = null, support = null,
  vfxEngine = null, wreckDurationSec = DEFAULT_WRECK_DURATION_SEC,
  onCookOff = null, onDamageTierChange = null, onLifecycleChange = null, onWreckExpired = null,
  templateLoader = null, instanceFactory = null, gltfLoader = null,
} = {}) {
  const poolRoot = THREE ? new THREE.Group() : null;
  if (poolRoot) {
    poolRoot.name = 'SpecialUnitsRuntimePoolRoot';
    scene?.add?.(poolRoot);
  }
  let currentEnvMap = envMap;
  let currentResW = Array.isArray(resolution) ? Math.max(1, Number(resolution[0]) || 960) : 960;
  let currentResH = Array.isArray(resolution) ? Math.max(1, Number(resolution[1]) || 540) : 540;
  const templateCache = new Map();
  const templatePromises = new Map();
  const visualsByUnitId = new Map();
  let browserDepsPromise = null;
  let sharedGltfLoader = gltfLoader || null;
  let poolDisposed = false;

  // 预分配热路径矢量，严禁在 getFlameNozzleWorldPoses / step 中产生临时对象
  const _tmpPos = THREE ? new THREE.Vector3() : null;
  const _tmpDir = THREE ? new THREE.Vector3() : null;
  const _tmpVfxPos = THREE ? new THREE.Vector3() : null;
  const _vfxSmokeOpts = { isCrashWreck: false, scale: 0.72, flameIntensity: 0, simNowSec: 0 };

  async function loadBrowserDeps() {
    if (!browserDepsPromise) {
      browserDepsPromise = Promise.all([
        import('three/addons/loaders/GLTFLoader.js'),
        import('three/addons/libs/meshopt_decoder.module.js'),
        import('../程序化载具/载具风格化材质.mjs'),
        import('../主入口/特殊战备涂装.mjs'),
      ]).then(([gltfMod, meshoptMod, styleMod, liveryMod]) => ({
        GLTFLoader: gltfMod.GLTFLoader,
        MeshoptDecoder: meshoptMod.MeshoptDecoder,
        applyVehicleStyleToObject: styleMod.applyVehicleStyleToObject,
        attachSpecialBioLivery: liveryMod.attachSpecialBioLivery,
      }));
    }
    return browserDepsPromise;
  }

  function disposeTemplateEntry(entry) {
    if (!entry) return;
    if (typeof entry.dispose === 'function') { safeCall(() => entry.dispose()); return; }
    if (!entry.scene) return;
    const geos = new Set(), mats = new Set(), texs = new Set();
    safeCall(() => entry.scene.traverse?.(obj => {
      if (!obj.isMesh) return;
      if (obj.geometry) geos.add(obj.geometry);
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (!m) continue;
        mats.add(m);
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
          if (m[key]) texs.add(m[key]);
        }
      }
    }));
    for (const g of geos) safeCall(() => g.dispose?.());
    for (const m of mats) safeCall(() => m.dispose?.());
    for (const t of texs) safeCall(() => t.dispose?.());
  }

  async function preloadTemplate(slug = SPECIAL_UNIT_SLUGS.ZHONGYA_04_FLAME) {
    const cleanSlug = normalizeSlug(slug);
    if (!isSpecialUnitSlug(cleanSlug)) throw new RangeError(`未登记的特殊战备型号: ${cleanSlug}`);
    if (poolDisposed) return null;
    if (templateCache.has(cleanSlug)) return templateCache.get(cleanSlug);
    if (templatePromises.has(cleanSlug)) return templatePromises.get(cleanSlug);

    const meta = SPECIAL_UNIT_META[cleanSlug];
    const task = (async () => {
      if (typeof templateLoader === 'function') {
        const loaded = await templateLoader(meta);
        if (poolDisposed) {
          disposeTemplateEntry(loaded);
          return null;
        }
        templateCache.set(cleanSlug, loaded);
        return loaded;
      }
      if (!THREE) return null;
      const deps = await loadBrowserDeps();
      if (poolDisposed) return null;
      if (!sharedGltfLoader) {
        sharedGltfLoader = new deps.GLTFLoader();
        sharedGltfLoader.setMeshoptDecoder(deps.MeshoptDecoder);
      }
      const gltf = await sharedGltfLoader.loadAsync(meta.modelUrl);
      const entry = {
        slug: cleanSlug, meta, scene: gltf.scene || new THREE.Group(),
        animations: Array.isArray(gltf.animations) ? gltf.animations : [], deps,
      };
      if (poolDisposed) { disposeTemplateEntry(entry); return null; }
      templateCache.set(cleanSlug, entry);
      return entry;
    })();
    templatePromises.set(cleanSlug, task);
    try { return await task; } finally { templatePromises.delete(cleanSlug); }
  }

  function applyVisualAnimation(vis, stepDt, animState, unit = null) {
    if (!vis) return;
    const pulseSeq = unit ? unit.animPulseSeq : 0;
    const needsSwitch = (
      animState.clipName !== vis.currentClipName
      || animState.lifecycle !== vis.currentLifecycle
      || Boolean(animState.loop) !== vis.currentLoop
      || pulseSeq !== vis.currentPulseSeq
    );
    if (typeof vis.sampleAnimation === 'function') {
      vis.currentClipName = animState.clipName ?? null;
      vis.currentLifecycle = animState.lifecycle ?? null;
      vis.currentLoop = Boolean(animState.loop);
      vis.currentPulseSeq = pulseSeq;
      vis.sampleAnimation(stepDt, animState, needsSwitch);
      return;
    }
    const mixer = vis.mixer;
    if (!mixer) return;
    if (!animState.clipName) {
      if (vis.activeAction) mixer.stopAllAction();
      vis.activeAction = null;
      vis.currentClipName = null;
      vis.currentLifecycle = animState.lifecycle ?? null;
      vis.currentLoop = false;
      vis.currentPulseSeq = pulseSeq;
      return;
    }
    if (needsSwitch) {
      const nextAction = vis.actionsByName?.get(animState.clipName) || null;
      if (nextAction) {
        const loopOnceMode = THREE?.LoopOnce ?? 2200;
        const loopRepeatMode = THREE?.LoopRepeat ?? 2201;
        nextAction.setLoop?.(animState.loop ? loopRepeatMode : loopOnceMode, animState.loop ? Infinity : 1);
        nextAction.clampWhenFinished = !animState.loop;
        nextAction.reset?.();
        nextAction.setEffectiveWeight?.(1);
        nextAction.timeScale = animState.timeScale;
        nextAction.play?.();
        if (vis.activeAction && vis.activeAction !== nextAction) {
          if (animState.blendSec > 0 && typeof vis.activeAction.crossFadeTo === 'function') {
            vis.activeAction.crossFadeTo(nextAction, animState.blendSec, false);
          } else {
            vis.activeAction.stop?.();
          }
        }
        vis.activeAction = nextAction;
        vis.currentClipName = animState.clipName;
        vis.currentLifecycle = animState.lifecycle ?? null;
        vis.currentLoop = Boolean(animState.loop);
        vis.currentPulseSeq = pulseSeq;
      }
    }
    if (vis.activeAction) vis.activeAction.timeScale = animState.timeScale;
    mixer.update(stepDt);
  }

  function syncVisualTransform(vis, unit) {
    if (!vis?.rootNode) return;
    vis.rootNode.position?.set?.(unit.x, unit.y, unit.z);
    if (vis.rootNode.rotation) {
      vis.rootNode.rotation.order = 'YXZ';
      vis.rootNode.rotation.set?.(unit.pitch, unit.yaw, unit.roll);
    }
  }

  function applyVisualDestroyed(vis) {
    if (!vis) return;
    safeCall(() => vis.mixer?.stopAllAction?.());
    vis.activeAction = null;
    vis.currentClipName = null;
    vis.currentLifecycle = L.DEAD;
    vis.currentLoop = false;
    safeCall(() => vis.damageFx?.setTier?.(false, false));
    if (typeof vis.setDestroyedVisual === 'function') { safeCall(() => vis.setDestroyedVisual(true)); return; }
    safeCall(() => vis.rigBodyGroup?.traverse?.(obj => {
      if (!obj.isMesh) return;
      if (isOutlineOrAuxNode(obj)) { obj.visible = false; return; }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m?.color?.multiplyScalar) m.color.multiplyScalar(0.32);
        if (m?.emissive?.setHex) m.emissive.setHex(0x000000);
      }
    }));
  }

  function safeDisposeVisualObject(vis) {
    if (!vis) return;
    if (vis.mixer) {
      safeCall(() => vis.mixer.stopAllAction?.());
      if (vis.rigBodyGroup) safeCall(() => vis.mixer.uncacheRoot?.(vis.rigBodyGroup));
    }
    safeCall(() => vis.damageFx?.dispose?.());
    safeCall(() => vis.styleHandle?.dispose?.());
    safeCall(() => vis.bioLivery?.dispose?.());
    if (Array.isArray(vis.ownedClonedMats)) {
      for (let i = 0; i < vis.ownedClonedMats.length; i += 1) safeCall(() => vis.ownedClonedMats[i]?.dispose?.());
      vis.ownedClonedMats.length = 0;
    }
    safeCall(() => vis.rootNode?.removeFromParent?.());
    safeCall(() => vis.dispose?.());
  }

  function disposeVisual(unitId) {
    const vis = visualsByUnitId.get(unitId);
    if (!vis) return;
    visualsByUnitId.delete(unitId);
    safeDisposeVisualObject(vis);
  }

  function populateThreeVisual(vis, unit, templateEntry) {
    const rootNode = vis.rootNode;
    try {
      const { rigBodyGroup, ownedClonedMats } = cloneRigHierarchy(templateEntry.scene, THREE);
      vis.rigBodyGroup = rigBodyGroup;
      vis.ownedClonedMats = ownedClonedMats;
      rootNode.add(rigBodyGroup);

      const { attachSpecialBioLivery, applyVehicleStyleToObject } = templateEntry.deps;
      vis.bioLivery = attachSpecialBioLivery(rigBodyGroup, { initialMode: liveryMode });
      vis.styleHandle = applyVehicleStyleToObject(rigBodyGroup, null, {
        envMap: currentEnvMap, width: currentResW, height: currentResH, outlineEnabled: true,
      });
      vis.nozzleAnchors = attachNozzleAnchors(rigBodyGroup, unit.meta.flameNozzleHint, THREE);
      vis.damageFx = createLightweightDamageFx(THREE, rootNode);

      const mixer = new THREE.AnimationMixer(rigBodyGroup);
      const actionsByName = new Map();
      for (let i = 0; i < templateEntry.animations.length; i += 1) {
        const clip = templateEntry.animations[i];
        actionsByName.set(clip.name, mixer.clipAction(clip));
      }
      vis.mixer = mixer;
      vis.actionsByName = actionsByName;
      syncVisualTransform(vis, unit);
      applyVisualAnimation(vis, 0, unit.animState, unit);
      if (!rootNode.parent) poolRoot?.add(rootNode);
      if (unit.destroyed) applyVisualDestroyed(vis);
      return vis;
    } catch (err) {
      safeDisposeVisualObject(vis);
      throw err;
    }
  }

  function createThreeVisualPlaceholder(unit) {
    const rootNode = new THREE.Group();
    rootNode.name = `special_unit_${unit.id}`;
    rootNode.rotation.order = 'YXZ';
    if (unit.slung) rootNode.visible = false;
    return {
      unitId: unit.id, rootNode, rigBodyGroup: null, ownedClonedMats: [], bioLivery: null, styleHandle: null,
      nozzleAnchors: [], damageFx: null, mixer: null, actionsByName: new Map(),
      activeAction: null, currentClipName: null, currentLifecycle: null, currentLoop: null, currentPulseSeq: -1,
      vfxSmokeAccumSec: 0,
    };
  }

  function attachVisualIfReady(unit) {
    if (poolDisposed || visualsByUnitId.has(unit.id)) return;
    if (typeof instanceFactory === 'function') {
      let vis = null;
      try {
        vis = instanceFactory(unit, templateCache.get(unit.slug) || null);
        if (vis) {
          if (unit.slung && vis.rootNode && vis.rootNode.visible !== false) vis.rootNode.visible = false;
          syncVisualTransform(vis, unit);
          applyVisualAnimation(vis, 0, unit.animState, unit);
          visualsByUnitId.set(unit.id, vis);
        }
      } catch (err) {
        safeDisposeVisualObject(vis);
        throw err;
      }
      return;
    }
    if (!THREE) return;
    const vis = createThreeVisualPlaceholder(unit);
    const cached = templateCache.get(unit.slug);
    if (cached) {
      populateThreeVisual(vis, unit, cached);
      visualsByUnitId.set(unit.id, vis);
      return;
    }
    // 同步挂出空根容器供旋翼吊具立即绑定同一 rootNode，待模板异步加载完成后原地挂载机体与骨骼
    try {
      poolRoot?.add(vis.rootNode);
      syncVisualTransform(vis, unit);
      visualsByUnitId.set(unit.id, vis);
    } catch (err) {
      visualsByUnitId.delete(unit.id);
      safeDisposeVisualObject(vis);
      throw err;
    }
    vis.readyPromise = preloadTemplate(unit.slug).then(entry => {
      if (poolDisposed) return { ok: false, reason: 'pool_disposed' };
      const live = controller.getUnit(unit.id);
      if (!live || visualsByUnitId.get(unit.id) !== vis) return { ok: false, reason: 'unit_removed' };
      if (!entry) {
        disposeVisual(unit.id);
        controller.removeUnit(unit.id);
        return { ok: false, reason: 'template_missing' };
      }
      try {
        populateThreeVisual(vis, live, entry);
        return { ok: true };
      } catch (err) {
        disposeVisual(unit.id);
        controller.removeUnit(unit.id);
        return { ok: false, reason: 'visual_create_failed', error: err };
      }
    }).catch(err => {
      if (!poolDisposed && visualsByUnitId.get(unit.id) === vis) {
        disposeVisual(unit.id);
        controller.removeUnit(unit.id);
      }
      return { ok: false, reason: 'template_load_failed', error: err };
    });
  }

  const controller = createSpecialUnitController({
    scales, caps, sampleTerrainY, support, wreckDurationSec, onCookOff, onLifecycleChange,
    onDamageTierChange(unit, prevTier, nextTier) {
      const vis = visualsByUnitId.get(unit.id);
      if (vis) {
        if (nextTier === VEHICLE_DAMAGE_TIERS.DESTROYED) applyVisualDestroyed(vis);
        else {
          vis.damageFx?.setTier?.(unit.smokeFxActive, unit.fireFxActive);
          vis.setDamageTierVisual?.(nextTier, unit.smokeFxActive, unit.fireFxActive);
        }
      }
      onDamageTierChange?.(unit, prevTier, nextTier);
    },
    onMixerSample(unit, stepDt, animState) {
      const vis = visualsByUnitId.get(unit.id);
      if (vis) applyVisualAnimation(vis, stepDt, animState, unit);
    },
    onWreckExpired(unitId, wreck) { onWreckExpired?.(unitId, wreck); },
    onUnitRemoved(unitId) { disposeVisual(unitId); },
  });

  function spawnUnit(params = {}) {
    const res = controller.spawnUnit(params);
    if (!res.ok) return res;
    try {
      attachVisualIfReady(res.unit);
    } catch (err) {
      disposeVisual(res.unitId);
      controller.removeUnit(res.unitId);
      return { ok: false, reason: 'visual_create_failed', error: err, activeCount: controller.getActiveCount(), cap: res.cap };
    }
    const vis = visualsByUnitId.get(res.unitId) || null;
    return { ...res, visual: vis, readyPromise: vis?.readyPromise || null };
  }

  function step(dt, opts = {}) {
    if (poolDisposed) return;
    controller.step(dt, opts);
    const seconds = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const simNow = Number.isFinite(opts?.nowSeconds) ? opts.nowSeconds : 0;

    for (const u of controller.getActiveUnits()) {
      const vis = visualsByUnitId.get(u.id);
      if (!vis) continue;
      syncVisualTransform(vis, u);
      vis.damageFx?.update?.(seconds, u.smokeFxActive, u.fireFxActive);
      if (vfxEngine && _tmpVfxPos && (u.smokeFxActive || u.fireFxActive)) {
        const interval = u.fireFxActive ? 0.26 : 0.42;
        vis.vfxSmokeAccumSec = (vis.vfxSmokeAccumSec || 0) + seconds;
        if (vis.vfxSmokeAccumSec >= interval) {
          vis.vfxSmokeAccumSec = Math.min(interval * 0.9, vis.vfxSmokeAccumSec - interval);
          _tmpVfxPos.set(u.x, u.y + 3.25, u.z);
          _vfxSmokeOpts.scale = u.fireFxActive ? 1.38 : 1.08;
          _vfxSmokeOpts.flameIntensity = u.fireFxActive ? 0.72 : 0.0;
          _vfxSmokeOpts.simNowSec = simNow;
          vfxEngine.spawnDamageSmokePuff?.(_tmpVfxPos, u.fireFxActive, _vfxSmokeOpts);
        }
      }
    }
    for (const w of controller.getWreckUnits()) {
      const vis = visualsByUnitId.get(w.id);
      if (vis) syncVisualTransform(vis, w);
    }
  }

  function getFlameNozzleWorldPoses(unitId, out = null) {
    const u = controller.getUnit(unitId);
    if (!u) return null;
    const targetOut = out || u._nozzlePoseOut;
    const vis = visualsByUnitId.get(unitId);
    if (typeof vis?.getNozzleWorldPoses === 'function') return vis.getNozzleWorldPoses(targetOut, u);
    if (vis?.nozzleAnchors?.length && THREE && _tmpPos && _tmpDir) {
      vis.rootNode?.updateMatrixWorld?.(true);
      targetOut.unitId = u.id;
      targetOut.active = Boolean(u.animState.flameActive);
      targetOut.count = vis.nozzleAnchors.length;
      if (!Array.isArray(targetOut.nozzles)) targetOut.nozzles = [];
      for (let i = 0; i < vis.nozzleAnchors.length; i += 1) {
        const entry = vis.nozzleAnchors[i];
        entry.anchor.getWorldPosition(_tmpPos);
        entry.anchor.getWorldDirection(_tmpDir);
        let slot = targetOut.nozzles[i];
        if (!slot) {
          slot = { name: entry.name, x: 0, y: 0, z: 0, dirX: 0, dirY: 0, dirZ: 1 };
          targetOut.nozzles[i] = slot;
        }
        slot.name = entry.name;
        slot.x = _tmpPos.x; slot.y = _tmpPos.y; slot.z = _tmpPos.z;
        slot.dirX = _tmpDir.x; slot.dirY = _tmpDir.y; slot.dirZ = _tmpDir.z;
      }
      return targetOut;
    }
    return controller.getFlameNozzleWorldPoses(unitId, targetOut);
  }

  function setEnvMap(nextEnvMap) {
    currentEnvMap = nextEnvMap || null;
    for (const vis of visualsByUnitId.values()) {
      vis.styleHandle?.setEnvMap?.(currentEnvMap);
      vis.bioLivery?.syncEnvMap?.(currentEnvMap);
    }
  }

  function setResolution(w, h) {
    currentResW = Math.max(1, Number(w) || 960);
    currentResH = Math.max(1, Number(h) || 540);
    for (const vis of visualsByUnitId.values()) vis.styleHandle?.setResolution?.(currentResW, currentResH);
  }

  function clear() {
    safeCall(() => controller.clear());
    for (const id of [...visualsByUnitId.keys()]) safeCall(() => disposeVisual(id));
    visualsByUnitId.clear();
  }

  function dispose() {
    poolDisposed = true;
    try {
      safeCall(() => controller.dispose());
      for (const id of [...visualsByUnitId.keys()]) safeCall(() => disposeVisual(id));
      for (const entry of [...templateCache.values()]) safeCall(() => disposeTemplateEntry(entry));
    } finally {
      visualsByUnitId.clear();
      templateCache.clear();
      templatePromises.clear();
      safeCall(() => poolRoot?.removeFromParent?.());
    }
  }

  function getResourceStats() {
    let activeMixers = 0, clonedMaterials = 0, damageFxNodes = 0;
    for (const vis of visualsByUnitId.values()) {
      if (vis.mixer) activeMixers += 1;
      if (Array.isArray(vis.ownedClonedMats)) clonedMaterials += vis.ownedClonedMats.length;
      if (vis.damageFx) damageFxNodes += 1;
    }
    return {
      activeVisuals: visualsByUnitId.size, activeMixers, clonedMaterials, damageFxNodes,
      cachedTemplates: templateCache.size, disposed: poolDisposed,
    };
  }

  function setSlungPose(unitId, pose = {}) {
    const res = controller.setSlungPose(unitId, pose);
    if (!res.ok) return res;
    const u = controller.getUnit(unitId);
    const vis = visualsByUnitId.get(unitId);
    if (u && vis) {
      if (vis.rootNode && pose?.visible !== undefined) vis.rootNode.visible = Boolean(pose.visible);
      syncVisualTransform(vis, u);
    }
    return res;
  }

  function notifyLanded(unitId, landingPose = null) {
    const res = controller.notifyLanded(unitId, landingPose);
    if (!res.ok) return res;
    const u = controller.getUnit(unitId);
    const vis = visualsByUnitId.get(unitId);
    if (u && vis) {
      if (vis.rootNode) {
        if (poolRoot && vis.rootNode.parent !== poolRoot) poolRoot.add(vis.rootNode);
        vis.rootNode.visible = true;
      }
      syncVisualTransform(vis, u);
      applyVisualAnimation(vis, 0, u.animState, u);
    }
    return res;
  }

  return {
    poolRoot, preloadTemplate, spawnUnit,
    setMoveTarget: controller.setMoveTarget, setWaypoints: controller.setWaypoints, stopUnit: controller.stopUnit,
    setSlungPose, notifyLanded,
    setEngageTarget: controller.setEngageTarget, setFiring: controller.setFiring,
    syncDamageState: controller.syncDamageState, step,
    getUnit: controller.getUnit, getActiveUnits: controller.getActiveUnits, getWreckUnits: controller.getWreckUnits,
    getActiveCount: controller.getActiveCount, getWreckCount: controller.getWreckCount,
    getRemainingCapacity: controller.getRemainingCapacity, hasCapacity: controller.hasCapacity,
    getVisual: unitId => visualsByUnitId.get(unitId) || null,
    getFlameNozzleWorldPoses, setEnvMap, setResolution,
    removeUnit: controller.removeUnit, clear, dispose, getSnapshot: controller.getSnapshot, getResourceStats,
  };
}
