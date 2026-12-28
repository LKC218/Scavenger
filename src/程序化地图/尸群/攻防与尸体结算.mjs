import {
  GLOBAL_BALANCE_SCALES, VEHICLE_DAMAGE_STATE_BASE, VEHICLE_ARCHETYPE_PROFILES, FIXED_WING_FUEL_PROFILES,
  VEHICLE_DETAIL_OVERRIDES, deriveHordeCombatRules, deriveVehicleCombatStats, resolveVehicleKindFromRecord,
} from '../数值基底与倍率规范.mjs';
import {FIXED_DT, HORDE_ROLE_TABLE, HORDE_ENTITY_FLAGS, HORDE_STATES, HORDE_CLIPS} from './尸群契约.mjs';
import {createHordeImpulseController} from './尸群冲击震退.mjs';
import {deriveSpecialUnitCombatProfile, isPointInFlameCone} from '../特殊战备契约.mjs';

// 实验室由公开的 SoA 句柄找到已绑定的结算器，避免重装引擎钩子或抢读车损事件。
const combatByState = new WeakMap();
export function getHordeCombatForState(state) { return combatByState.get(state) ?? null; }

export const COMBAT_EVENT_TYPES = Object.freeze({
  HIT: 1, KILL: 2, BLOOD_BURST: 3, VEHICLE_STATE_CHANGE: 4, VEHICLE_DESTROYED: 5, WRECK_EXPIRED: 6, CRUSH_KILL: 7,
});
export const VEHICLE_DAMAGE_TIERS = Object.freeze({HEALTHY: 0, SMOKE: 1, FIRE: 2, DESTROYED: 3});
export const DAMAGE_SOURCES = Object.freeze({
  GROUND: 'ground', HELI: 'heli', FIXED_WING: 'fixed_wing', CRUSH: 'crush', OTHER: 'other',
  FLAME: 'flame', RESIDUAL_FIRE: 'residual_fire', COOK_OFF: 'cook_off',
});

const {ALIVE, ACTIVE, AGGRO, IN_COVER, DYING} = HORDE_ENTITY_FLAGS;
const {HEALTHY, SMOKE, FIRE, DESTROYED} = VEHICLE_DAMAGE_TIERS;
const {HIT, KILL, BLOOD_BURST, VEHICLE_STATE_CHANGE, VEHICLE_DESTROYED, WRECK_EXPIRED, CRUSH_KILL} = COMBAT_EVENT_TYPES;
const {GROUND, HELI, FIXED_WING, CRUSH, OTHER, FLAME, RESIDUAL_FIRE, COOK_OFF} = DAMAGE_SOURCES;
const ACTIVE_CORPSE = DYING | ACTIVE;
const ALWAYS_TRUE = () => true;
const TAU = 2 * Math.PI;

const EVENT_FIELDS = {
  type: Uint8Array, tick: Float64Array, combatUnitId: Int32Array, zombieSlot: Int32Array, zombieId: Uint32Array,
  from: Int8Array, to: Int8Array, x: Float64Array, y: Float64Array, z: Float64Array, yaw: Float64Array,
  hp: Float64Array, maxHp: Float64Array, damage: Float64Array, expiresTick: Float64Array, sourceKind: Array,
  dirX: Float32Array, dirY: Float32Array, dirZ: Float32Array, impulse: Float32Array, gibbed: Uint8Array,
  blastDistM: Float32Array, blastOuterM: Float32Array,
};
const WRECK_FIELDS = {
  combatUnitId: Int32Array, x: Float64Array, y: Float64Array, z: Float64Array, yaw: Float64Array,
  destroyedTick: Float64Array, expiresTick: Float64Array,
};
const IMPACT_FIELDS = {
  x: Float64Array, y: Float64Array, z: Float64Array, damage: Float64Array,
  splashInnerM: Float64Array, splashOuterM: Float64Array, edgeMultiplier: Float64Array,
  directSlot: Int32Array, directId: Float64Array, canBlastThroughWalls: Uint8Array, sourceKind: Array,
  dirX: Float32Array, dirY: Float32Array, dirZ: Float32Array,
};
const VEHICLE_FIELDS = {
  combatUnitId: Int32Array, slug: Array, role: Array,
  maxHp: Float64Array, hp: Float64Array, smokeHp: Float64Array, fireHp: Float64Array, damageTier: Uint8Array,
  x: Float64Array, y: Float64Array, z: Float64Array, yaw: Float64Array,
  prevX: Float64Array, prevY: Float64Array, prevZ: Float64Array, prevYaw: Float64Array,
  halfWidthM: Float64Array, halfLengthM: Float64Array, heightM: Float64Array, speedMps: Float64Array,
  usesFuelConstraint: Uint8Array, canTrackedCrush: Uint8Array, alive: Uint8Array, active: Uint8Array, evacuated: Uint8Array,
};
const VEHICLE_BOOLEAN_FIELDS = ['usesFuelConstraint', 'canTrackedCrush', 'alive', 'active', 'evacuated'];

function makeColumns(fields, capacity) {
  return Object.fromEntries(Object.entries(fields).map(([key, Type]) => [key, new Type(capacity)]));
}

function makeRing(fields, capacity) {
  return {capacity, keys: Object.keys(fields), columns: makeColumns(fields, capacity), head: 0, count: 0, view: {}, draining: false};
}

function tail(ring) { return (ring.head + ring.count) % ring.capacity; }

function pop(ring) {
  const slot = ring.head;
  ring.head = (slot + 1) % ring.capacity;
  ring.count--;
  return slot;
}

function clearRing(ring) { ring.head = ring.count = 0; }

function readRow(columns, keys, slot, out) {
  for (let j = 0; j < keys.length; j++) {
    const key = keys[j];
    out[key] = columns[key][slot];
  }
  return out;
}

function copyRow(columns, keys, from, to) {
  for (let j = 0; j < keys.length; j++) {
    const column = columns[keys[j]];
    column[to] = column[from];
  }
}

// 事件视图仅在当前回调期间有效。需要跨步保留时由调用方复制标量。
function drain(ring, consume) {
  if (ring.draining) return 0;
  let consumed = 0;
  ring.draining = true;
  try {
    while (ring.count) {
      const slot = pop(ring);
      consume(readRow(ring.columns, ring.keys, slot, ring.view));
      consumed++;
    }
  } finally {
    ring.draining = false;
  }
  return consumed;
}

function requireCapacity(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} 须为非负整数`);
  return value;
}

function nonnegative(value, fallback = 0) {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function clamp01(value) { return Math.min(1, nonnegative(value)); }

function normalizeSource(kind) {
  if (kind === FLAME || kind === RESIDUAL_FIRE || kind === COOK_OFF) return kind;
  if (kind === 'helicopter') return HELI;
  if (kind === 'plane' || kind === 'uav') return FIXED_WING;
  return kind === GROUND || kind === HELI || kind === FIXED_WING || kind === CRUSH ? kind : OTHER;
}

function inferAirRole(kind) {
  const key = String(kind ?? '').trim().toLowerCase();
  const channel = Object.hasOwn(VEHICLE_ARCHETYPE_PROFILES, key) ? VEHICLE_ARCHETYPE_PROFILES[key].channel : undefined;
  if (/uav|drone/.test(key)) return 'uav';
  if (channel === 'heli' || /heli|rotor/.test(key)) return 'helicopter';
  if (channel === 'plane' || Object.hasOwn(FIXED_WING_FUEL_PROFILES, key) ||
      /bomber|fighter|cas|plane|fixed[_ -]?wing|gunship|(?:^|[^a-z])air/.test(key)) return 'fixed_wing';
  return undefined;
}

function inferAirRoleFromSlug(slug) {
  const override = Object.hasOwn(VEHICLE_DETAIL_OVERRIDES, slug) ? VEHICLE_DETAIL_OVERRIDES[slug] : undefined;
  const fuelRole = inferAirRole(override?.fuelArchetype);
  if (fuelRole) return fuelRole;

  // 只用已知航空型号前缀开启空军解析，避免通用兵种解析器将未知地面型号回退为 CAS。
  const model = String(slug ?? '').trim().toLowerCase().replace(/^[a-z]{2}_/, '');
  const rotorcraft = /^(?:(?:[acmou]h|rah)[-_]?\d|[cm]?v[-_]?22)/.test(model);
  if (!rotorcraft && !/^(?:a|ac|av|b|c|ea?|fa?|kc|mc|[mr]q)[-_]?\d/.test(model)) return undefined;
  const kind = resolveVehicleKindFromRecord({slug, category: 'air', role: rotorcraft ? 'helicopter' : undefined});
  return inferAirRole(kind);
}

function tierForHp(hp, smokeHp, fireHp) {
  if (hp <= 0) return DESTROYED;
  if (hp < fireHp) return FIRE;
  if (hp < smokeHp) return SMOKE;
  return HEALTHY;
}

function sphereEntry(x, y, z, dx, dy, dz, lengthSq, r2) {
  const c = x * x + y * y + z * z - r2;
  if (c <= 0) return 0;
  const b = x * dx + y * dy + z * dz;
  const disc = b * b - lengthSq * c;
  if (b >= 0 || disc < 0) return Infinity;
  return c / (-b + Math.sqrt(disc));
}

// 以两端球和圆柱求交。脚底与头顶是胶囊外轮廓，轴端各向内移一个半径。
function capsuleEntry(x, y, z, dx, dy, dz, low, high, radius) {
  const radiusSq = radius * radius;
  const radialSq = x * x + z * z;
  if (radialSq <= radiusSq && y >= low && y <= high) return 0;
  const horizontalSq = dx * dx + dz * dz;
  const lengthSq = horizontalSq + dy * dy;
  let t = Math.min(sphereEntry(x, y - low, z, dx, dy, dz, lengthSq, radiusSq),
    sphereEntry(x, y - high, z, dx, dy, dz, lengthSq, radiusSq));
  const b = x * dx + z * dz, c = radialSq - radiusSq;
  const disc = b * b - horizontalSq * c;
  if (c > 0 && b < 0 && disc >= 0) {
    const side = c / (-b + Math.sqrt(disc));
    const hitY = y + dy * side;
    if (hitY >= low && hitY <= high) t = Math.min(t, side);
  }
  return t;
}

// 在一段内用中点车体朝向做连续扫掠。三轴命中区间必须相交，且高速直行不会跳过窄目标。
function sweptBoxContains(x, y, z, dx, dy, dz, halfWidth, halfHeight, halfLength) {
  let enter = 0, exit = 1;
  if (dx === 0) {
    if (Math.abs(x) > halfWidth) return false;
  } else {
    const a = (x - halfWidth) / dx, b = (x + halfWidth) / dx;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return false;
  }
  if (dz === 0) {
    if (Math.abs(z) > halfLength) return false;
  } else {
    const a = (z - halfLength) / dz, b = (z + halfLength) / dz;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return false;
  }
  if (dy === 0) return Math.abs(y) <= halfHeight;
  const a = (y - halfHeight) / dy, b = (y + halfHeight) / dy;
  return Math.max(enter, Math.min(a, b)) <= Math.min(exit, Math.max(a, b));
}

export function createHordeCombat({engine = null, state = null, rules = null, scales = GLOBAL_BALANCE_SCALES,
  vehicleCapacity = 64, queries = {}, impactQueueCapacity = 128, eventCapacity = 512} = {}) {
  if (engine) state = engine.getState();
  if (!state) throw new TypeError('尸群结算需要 engine 或 state');
  const capacity = state.capacity;
  requireCapacity(vehicleCapacity, 'vehicleCapacity');
  requireCapacity(impactQueueCapacity, 'impactQueueCapacity');
  requireCapacity(eventCapacity, 'eventCapacity');
  rules ??= deriveHordeCombatRules(FIXED_DT, capacity, vehicleCapacity, scales);
  const hasLineOfSight = queries.hasLineOfSight ? queries.hasLineOfSight.bind(queries) : ALWAYS_TRUE;
  const isPointVisible = queries.isPointVisible ? queries.isPointVisible.bind(queries) : ALWAYS_TRUE;
  const clusters = engine?.getClusters?.();
  const {x, y, z, hp, maxHp, flags, id, scale, roleIdx, hitFlash, stateUntilTick} = state;

  const v = makeColumns(VEHICLE_FIELDS, vehicleCapacity);
  const vehicleKeys = Object.keys(VEHICLE_FIELDS);
  const vehicleView = {};
  const meleeDamage = new Float64Array(vehicleCapacity);
  const meleeDamageTick = new Float64Array(vehicleCapacity).fill(-1);
  const meleeTick = new Float64Array(capacity).fill(-1);
  // SCAV-56：稀疏按载具槽分桶存储碾压冷却，替代固定 64×24576（6.00 MiB）稠密 Int32Array
  const crushUntilBySlot = Array.from({length: vehicleCapacity}, () => new Map());
  const crushX = new Float64Array(16), crushY = new Float64Array(16), crushZ = new Float64Array(16);
  const crushSin = new Float64Array(16), crushCos = new Float64Array(16);
  const corpseSlots = new Uint16Array(capacity);
  let corpseHead = 0, corpseCount = 0;
  let maxCorpses = Math.min(capacity, requireCapacity(rules.corpses.maxCorpses, 'maxCorpses'));
  let corpseTtlTicks = rules.corpses.ttlTicks;
  let wreckTtlTicks = rules.wrecks.ttlTicks;
  const wrecks = makeRing(WRECK_FIELDS, requireCapacity(rules.wrecks.maxWrecks, 'maxWrecks'));
  const wreckViews = Array.from({length: wrecks.capacity}, () => ({}));
  const presentation = makeRing(EVENT_FIELDS, eventCapacity);
  // 预留每辆车的完整损毁周期，也为已注销载具的留场残骸保留到期事件。
  const vehicleEvents = makeRing(EVENT_FIELDS, vehicleCapacity * (DESTROYED + 2) + wrecks.capacity);
  let reservedVehicleEvents = 0;
  const impacts = makeRing(IMPACT_FIELDS, impactQueueCapacity);
  const killsBySource = {[GROUND]: 0, [HELI]: 0, [FIXED_WING]: 0, [CRUSH]: 0, [OTHER]: 0,
    [FLAME]: 0, [RESIDUAL_FIRE]: 0, [COOK_OFF]: 0};
  const burnRemainingSec = new Float64Array(capacity), burnDps = new Float64Array(capacity);
  const burnSlowFactor = new Float32Array(capacity), flinchRemainingSec = new Float64Array(capacity);
  const patchSlowSec = new Float64Array(capacity), patchSlowFactor = new Float32Array(capacity);
  const burnOwner = new Int32Array(capacity), burnSource = new Array(capacity);
  const affectedId = new Uint32Array(capacity);
  const affectedSlots = new Uint32Array(capacity), affectedIndex = new Int32Array(capacity).fill(-1);
  const meltStartTick = new Int32Array(capacity).fill(-1), meltDurationTicks = new Int32Array(capacity);
  const meltedCap = 256, meltedX = new Float64Array(meltedCap), meltedZ = new Float64Array(meltedCap);
  let meltedHead = 0, meltedCount = 0;
  const fireMeltTtlTicks = Math.max(1, Math.ceil(2.6 / rules.fixedDt - 1e-9));
  let affectedCount = 0, burningCount = 0, labStep = null;
  const isFireSource = kind => kind === FLAME || kind === RESIDUAL_FIRE || kind === COOK_OFF;
  function enqueueMelted(px, pz) {
    const idx = meltedCount < meltedCap ? (meltedHead + meltedCount++) % meltedCap : meltedHead;
    if (meltedCount === meltedCap && idx === meltedHead) meltedHead = (meltedHead + 1) % meltedCap;
    meltedX[idx] = px;
    meltedZ[idx] = pz;
  }
  function markCorpseMelting(slot, tick) {
    const dur = Math.max(1, Math.min(corpseTtlTicks, fireMeltTtlTicks));
    meltStartTick[slot] = tick;
    meltDurationTicks[slot] = dur;
    const nextUntil = tick + dur;
    stateUntilTick[slot] = stateUntilTick[slot] > tick ? Math.min(stateUntilTick[slot], nextUntil) : nextUntil;
    hitFlash[slot] = -1.005;
  }
  const defaultProfile = deriveSpecialUnitCombatProfile(undefined, scales);
  const coneResult = {hitCount: 0, killCount: 0, ignitedCount: 0};
  const fireResult = {hitCount: 0, killCount: 0};
  const origins = Array.from({length: defaultProfile.cookOff.residualPatchCount}, () => ({x: 0, y: 0, z: 0}));
  const originViews = Array.from({length: origins.length + 1}, (_, n) => origins.slice(0, n));
  const blastResult = {hitCount: 0, killCount: 0, residualOrigins: originViews[0]};
  const impulseController = createHordeImpulseController({state, queries, fixedDt: rules.fixedDt});
  const statsView = {killsBySource: {}};
  const directView = {};
  let totalKills = 0, gibKills = 0, impactQueueRejected = 0, presentationEventsDropped = 0;
  let corpsesEvictedByCap = 0, corpsesRecycledByTtl = 0, wrecksEvictedByCap = 0, wrecksRecycledByTtl = 0;
  let disposed = false;

  function slotOf(unitId) {
    if (disposed || !Number.isInteger(unitId) || unitId <= 0 || unitId > 0x7fffffff) return -1;
    for (let j = 0; j < vehicleCapacity; j++) if (v.combatUnitId[j] === unitId) return j;
    return -1;
  }

  function isAlive(slot) {
    return Number.isInteger(slot) && slot >= 0 && slot < state.count && (flags[slot] & ALIVE) !== 0;
  }

  function validDirectHit(slot, directId) {
    return isAlive(slot) && (directId === undefined || directId === null || directId === 0 ||
      (Number.isInteger(directId) && directId > 0 && id[slot] === directId));
  }

  function vehicleInCombat(slot) {
    return v.alive[slot] && v.active[slot] && !v.evacuated[slot] && v.damageTier[slot] !== DESTROYED;
  }

  function reserveForTier(tier) {
    return tier === DESTROYED ? 0 : DESTROYED - tier + 1 + Number(wrecks.capacity > 0);
  }

  function savePreviousPose(slot) {
    v.prevX[slot] = v.x[slot];
    v.prevY[slot] = v.y[slot];
    v.prevZ[slot] = v.z[slot];
    v.prevYaw[slot] = v.yaw[slot];
  }

  // 重复 ID 或容量不足返回 -1。权威事件暂未消费时，注册也可能返回 -1，消费后可重试。
  function registerVehicle(options = {}) {
    if (disposed) return -1;
    const {combatUnitId, slug = '', iconKind = '', archetype = '', role: explicitRole, sourceRef = null,
      maxHp: configuredMaxHp, hp: initialHp, x: px = 0, y: py = 0, z: pz = 0, yaw = 0,
      halfWidthM = 1.8, halfLengthM = 3.8, heightM = 2.6, usesFuelConstraint, canTrackedCrush} = options;
    if (!Number.isInteger(combatUnitId) || combatUnitId <= 0 || combatUnitId > 0x7fffffff || slotOf(combatUnitId) >= 0) return -1;
    const slot = v.combatUnitId.indexOf(0);
    if (slot < 0 || !Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz) || !Number.isFinite(yaw)) return -1;
    const role = explicitRole === undefined
      ? inferAirRole(archetype) ?? inferAirRole(iconKind) ?? inferAirRoleFromSlug(slug) ?? GROUND
      : explicitRole;
    const derived = deriveVehicleCombatStats(sourceRef, {slug, role, iconKind, archetype}, scales);
    const max = nonnegative(configuredMaxHp, derived.maxHp);
    const initial = Number.isFinite(initialHp) ? Math.min(max, Math.max(0, initialHp)) : max;
    const {smokeRatio, fireRatio} = rules.damageState ?? VEHICLE_DAMAGE_STATE_BASE;
    const smokeHp = Math.round(max * smokeRatio * 1000) / 1000;
    const fireHp = Math.round(max * fireRatio * 1000) / 1000;
    const tier = tierForHp(initial, smokeHp, fireHp);
    const needed = reserveForTier(tier);
    if (reservedVehicleEvents + vehicleEvents.count + needed > vehicleEvents.capacity) return -1;

    reservedVehicleEvents += needed;
    v.combatUnitId[slot] = combatUnitId;
    v.slug[slot] = slug;
    v.role[slot] = role;
    v.x[slot] = px;
    v.y[slot] = py;
    v.z[slot] = pz;
    v.yaw[slot] = yaw;
    savePreviousPose(slot);
    v.halfWidthM[slot] = nonnegative(halfWidthM);
    v.halfLengthM[slot] = nonnegative(halfLengthM);
    v.heightM[slot] = nonnegative(heightM);
    v.maxHp[slot] = max;
    v.hp[slot] = initial;
    v.smokeHp[slot] = smokeHp;
    v.fireHp[slot] = fireHp;
    v.damageTier[slot] = tier;
    v.usesFuelConstraint[slot] = Boolean(usesFuelConstraint ?? derived.usesFuelConstraint);
    v.canTrackedCrush[slot] = Boolean(canTrackedCrush ?? derived.canTrackedCrush);
    v.alive[slot] = Number(tier !== DESTROYED);
    v.active[slot] = 1;
    v.evacuated[slot] = 0;
    v.speedMps[slot] = 0;
    return slot;
  }

  function syncVehiclePose(combatUnitId, pose) {
    const slot = slotOf(combatUnitId);
    if (slot < 0 || !pose || v.damageTier[slot] === DESTROYED) return false;
    const wasInCombat = vehicleInCombat(slot);
    if (Number.isFinite(pose.x)) v.x[slot] = pose.x;
    if (Number.isFinite(pose.y)) v.y[slot] = pose.y;
    if (Number.isFinite(pose.z)) v.z[slot] = pose.z;
    if (Number.isFinite(pose.yaw)) v.yaw[slot] = pose.yaw;
    if (Number.isFinite(pose.speedMps)) v.speedMps[slot] = pose.speedMps;
    if (pose.alive !== undefined) v.alive[slot] = Boolean(pose.alive);
    if (pose.active !== undefined) v.active[slot] = Boolean(pose.active);
    if (pose.evacuated !== undefined) v.evacuated[slot] = Boolean(pose.evacuated);
    if (!wasInCombat || !vehicleInCombat(slot)) {
      savePreviousPose(slot);
      meleeDamage[slot] = 0;
    }
    return true;
  }

  function unregisterVehicle(combatUnitId) {
    const slot = slotOf(combatUnitId);
    if (slot < 0) return false;
    reservedVehicleEvents -= reserveForTier(v.damageTier[slot]);
    v.combatUnitId[slot] = 0;
    v.slug[slot] = v.role[slot] = undefined;
    meleeDamage[slot] = 0;
    crushUntilBySlot[slot].clear();
    return true;
  }

  function getVehicleState(combatUnitId, out = vehicleView) {
    const slot = slotOf(combatUnitId);
    if (slot < 0) return null;
    readRow(v, vehicleKeys, slot, out);
    for (let j = 0; j < VEHICLE_BOOLEAN_FIELDS.length; j++) {
      const key = VEHICLE_BOOLEAN_FIELDS[j];
      out[key] = Boolean(v[key][slot]);
    }
    out.slot = slot;
    return out;
  }

  // 返回按入池时间排列的残骸视图，视图存储由结算层预分配并在下次读取时复用。
  function getWrecks(outArray) {
    outArray.length = wrecks.count;
    for (let j = 0; j < wrecks.count; j++) {
      outArray[j] = readRow(wrecks.columns, wrecks.keys, (wrecks.head + j) % wrecks.capacity, wreckViews[j]);
    }
    return outArray;
  }

  function writeEvent(ring, type, tick, unitId, slot, zombieId, sourceKind, px, py, pz,
    damage = 0, from = -1, to = -1, yaw = 0, hp = 0, maxHp = 0, expiresTick = 0,
    dirX = 0, dirY = 0, dirZ = 0, impulse = 0, gibbed = 0, blastDistM = 0, blastOuterM = 0) {
    if (ring.count === ring.capacity) {
      if (ring !== presentation) throw new Error('权威车损事件预留容量失衡');
      presentationEventsDropped++;
      return;
    }
    const j = tail(ring), c = ring.columns;
    c.type[j] = type;
    c.tick[j] = tick;
    c.combatUnitId[j] = unitId;
    c.zombieSlot[j] = slot;
    c.zombieId[j] = zombieId;
    c.sourceKind[j] = sourceKind;
    c.x[j] = px;
    c.y[j] = py;
    c.z[j] = pz;
    c.damage[j] = damage;
    c.from[j] = from;
    c.to[j] = to;
    c.yaw[j] = yaw;
    c.hp[j] = hp;
    c.maxHp[j] = maxHp;
    c.expiresTick[j] = expiresTick;
    c.dirX[j] = dirX;
    c.dirY[j] = dirY;
    c.dirZ[j] = dirZ;
    c.impulse[j] = impulse;
    c.gibbed[j] = gibbed | 0;
    c.blastDistM[j] = blastDistM;
    c.blastOuterM[j] = blastOuterM;
    ring.count++;
  }

  function addWreck(slot, tick) {
    if (wrecks.capacity === 0) return 0;
    if (wrecks.count === wrecks.capacity) {
      pop(wrecks);
      reservedVehicleEvents--;
      wrecksEvictedByCap++;
    }
    const j = tail(wrecks), c = wrecks.columns;
    c.combatUnitId[j] = v.combatUnitId[slot];
    c.x[j] = v.x[slot];
    c.y[j] = v.y[slot];
    c.z[j] = v.z[slot];
    c.yaw[j] = v.yaw[slot];
    c.destroyedTick[j] = tick;
    c.expiresTick[j] = tick + wreckTtlTicks;
    wrecks.count++;
    reservedVehicleEvents++;
    return c.expiresTick[j];
  }

  function applyVehicleDamageAtSlot(slot, amount, tick) {
    if (!Number.isFinite(amount) || amount <= 0 || !v.alive[slot] || v.damageTier[slot] === DESTROYED) return false;
    const from = v.damageTier[slot];
    const nextHp = Math.max(0, v.hp[slot] - amount);
    const to = tierForHp(nextHp, v.smokeHp[slot], v.fireHp[slot]);
    v.hp[slot] = nextHp;
    if (from === to) return true;

    v.damageTier[slot] = to;
    reservedVehicleEvents += reserveForTier(to) - reserveForTier(from);
    let expiresTick = 0;
    if (to === DESTROYED) {
      v.alive[slot] = v.active[slot] = 0;
      meleeDamage[slot] = 0;
      expiresTick = addWreck(slot, tick);
    }
    const unitId = v.combatUnitId[slot];
    writeEvent(vehicleEvents, VEHICLE_STATE_CHANGE, tick, unitId, -1, 0, OTHER, v.x[slot], v.y[slot], v.z[slot],
      amount, from, to, v.yaw[slot], nextHp, v.maxHp[slot], expiresTick);
    if (to === DESTROYED) {
      writeEvent(vehicleEvents, VEHICLE_DESTROYED, tick, unitId, -1, 0, OTHER, v.x[slot], v.y[slot], v.z[slot],
        amount, from, to, v.yaw[slot], nextHp, v.maxHp[slot], expiresTick);
    }
    return true;
  }

  function applyVehicleDamage(combatUnitId, amount, tick = state.tick) {
    const slot = slotOf(combatUnitId);
    return slot >= 0 && applyVehicleDamageAtSlot(slot, amount, tick);
  }

  function retireCorpse(slot, tick) {
    if (meltStartTick[slot] >= 0) {
      enqueueMelted(x[slot], z[slot]);
      meltStartTick[slot] = -1;
      meltDurationTicks[slot] = 0;
      hitFlash[slot] = 0;
    }
    flags[slot] &= ~ACTIVE_CORPSE;
    stateUntilTick[slot] = Math.max(tick, state.stateSinceTick[slot]);
    state.dyingCount--;
  }

  function evictOldestCorpse(tick) {
    retireCorpse(corpseSlots[corpseHead], tick);
    corpseHead = (corpseHead + 1) % capacity;
    corpseCount--;
    corpsesEvictedByCap++;
  }

  function killZombie(slot, tick, sourceKind) {
    if (!isAlive(slot)) return false;
    const wasFireKill = isFireSource(sourceKind) || burnRemainingSec[slot] > 0;
    clearFire(slot);
    hp[slot] = 0;
    flags[slot] &= ~(ALIVE | AGGRO | IN_COVER);
    state.state[slot] = HORDE_STATES.DEAD;
    state.clipCode[slot] = HORDE_CLIPS.DEATH;
    state.stateSinceTick[slot] = state.clipSinceTick[slot] = tick;
    state.vx[slot] = state.vz[slot] = state.speed[slot] = 0;
    state.aliveCount--;
    const zone = state.zoneId[slot];
    state.zoneAliveCounts[zone]--;
    state.zoneDeadCounts[zone]++;
    totalKills++;
    killsBySource[sourceKind]++;
    // 步外直接结算时簇计数也须立即一致。位置、半径等派生几何由流场步末更新。
    if (clusters) {
      for (let j = 0; j < clusters.clusterCount; j++) {
        if (clusters.id[j] !== state.clusterId[slot]) continue;
        clusters.representedCount[j]--;
        if (--clusters.aliveCount[j] === 0) clusters.flags[j] = 0;
        break;
      }
    }
    if (maxCorpses === 0) {
      if (wasFireKill) enqueueMelted(x[slot], z[slot]);
      flags[slot] &= ~ACTIVE_CORPSE;
      stateUntilTick[slot] = tick;
      corpsesEvictedByCap++;
    } else {
      if (corpseCount === maxCorpses) evictOldestCorpse(tick);
      flags[slot] |= ACTIVE_CORPSE;
      stateUntilTick[slot] = tick + corpseTtlTicks;
      corpseSlots[(corpseHead + corpseCount) % capacity] = slot;
      corpseCount++;
      state.dyingCount++;
      if (wasFireKill) markCorpseMelting(slot, tick);
      else { meltStartTick[slot] = -1; meltDurationTicks[slot] = 0; }
    }
    return true;
  }

  // V2：全员死亡均跳过慢倒地动画直接爆开成血块；返回值 1=轻武器紧凑脆爆，2=重火力/爆炸/碾压剧烈爆散
  function resolveKillGibTier(amount, slotMaxHp, sourceKind, isBlastCore = false) {
    if (sourceKind === FLAME || sourceKind === RESIDUAL_FIRE) return 0;
    if (sourceKind === CRUSH) return 2;
    const baseMax = slotMaxHp > 1e-6 ? slotMaxHp : state.defaultHp;
    if (sourceKind === FIXED_WING && amount >= baseMax * 0.9) return 2;
    if (amount >= baseMax * 1.8) return 2;
    if (isBlastCore && amount >= baseMax * 1.15) return 2;
    return 1;
  }

  function damageZombie(slot, amount, tick, sourceKind, outFeedback = null, unitId = 0,
    dirX = 0, dirY = 0, dirZ = 0, impulse = 0, isBlastCore = false, blastDistM = 0, blastOuterM = 0) {
    if (isFireSource(sourceKind)) {
      if (hitFlash[slot] >= 0 || hitFlash[slot] > -0.82) hitFlash[slot] = -0.86;
    } else {
      hitFlash[slot] = 1;
    }
    hp[slot] = Math.max(0, hp[slot] - amount);
    const killed = hp[slot] <= 0 && killZombie(slot, tick, sourceKind);
    const gibTier = killed ? resolveKillGibTier(amount, maxHp[slot], sourceKind, isBlastCore) : 0;
    if (gibTier > 0) gibKills++;
    const px = x[slot], pz = z[slot];
    const py = y[slot] + HORDE_ROLE_TABLE[roleIdx[slot]].heightM * scale[slot] * 0.5;
    const yawVal = state.yaw[slot];
    writeEvent(presentation, HIT, tick, unitId, slot, id[slot], sourceKind, px, py, pz, amount,
      -1, -1, yawVal, hp[slot], maxHp[slot], 0, dirX, dirY, dirZ, impulse, gibTier, blastDistM, blastOuterM);
    if (killed) {
      writeEvent(presentation, KILL, tick, unitId, slot, id[slot], sourceKind, px, py, pz, amount,
        -1, -1, yawVal, 0, maxHp[slot], 0, dirX, dirY, dirZ, impulse, gibTier, blastDistM, blastOuterM);
      if (sourceKind === CRUSH) {
        writeEvent(presentation, CRUSH_KILL, tick, unitId, slot, id[slot], sourceKind, px, py, pz, amount,
          -1, -1, yawVal, 0, maxHp[slot], 0, dirX, dirY, dirZ, impulse, 2, blastDistM, blastOuterM);
      }
    }
    if (isPointVisible(px, pz) === false) return;
    writeEvent(presentation, BLOOD_BURST, tick, unitId, slot, id[slot], sourceKind, px, py, pz, amount,
      -1, -1, yawVal, hp[slot], maxHp[slot], 0, dirX, dirY, dirZ, impulse, gibTier, blastDistM, blastOuterM);
    if (!outFeedback || outFeedback.count >= outFeedback.maxPoints) return;
    const index = outFeedback.count * 4, points = outFeedback.points;
    if (index + 3 >= points.length) return;
    points[index] = px;
    points[index + 1] = py;
    points[index + 2] = pz;
    points[index + 3] = killed ? 1 : 0;
    outFeedback.count++;
  }

  // 稠密活跃表倒序遍历，死亡时交换删除。普通实战没有火源时不扫描尸群。
  function clearFire(i) {
    const index = affectedIndex[i];
    if (index < 0) return;
    const last = affectedSlots[--affectedCount];
    affectedSlots[index] = last;
    affectedIndex[last] = index;
    affectedIndex[i] = -1;
    if (burnRemainingSec[i] > 0) burningCount--;
    burnRemainingSec[i] = flinchRemainingSec[i] = patchSlowSec[i] = 0;
  }

  function trackFire(i) {
    if (affectedIndex[i] >= 0 && affectedId[i] !== id[i]) clearFire(i);
    if (affectedIndex[i] >= 0) return;
    affectedId[i] = id[i];
    affectedIndex[i] = affectedCount;
    affectedSlots[affectedCount++] = i;
  }

  function getZombieSpeedFactor(i) {
    if (!isAlive(i) || affectedIndex[i] < 0 || affectedId[i] !== id[i]) return 1;
    if (flinchRemainingSec[i] > 0) return 0;
    return Math.min(burnRemainingSec[i] > 0 ? burnSlowFactor[i] : 1, patchSlowSec[i] > 0 ? patchSlowFactor[i] : 1);
  }

  // 独立测试可直接 step(dt)。挂接引擎后由 afterStep 推进一次，先缩短自主位移，再叠加外力。
  function step(dt = rules.fixedDt, tick = state.tick, applyMotion = false) {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    for (let j = affectedCount - 1; j >= 0; j--) {
      const i = affectedSlots[j];
      if (!isAlive(i) || id[i] !== affectedId[i]) {
        clearFire(i);
        continue;
      }
      if (applyMotion) {
        const factor = getZombieSpeedFactor(i);
        x[i] = state.prevX[i] + (x[i] - state.prevX[i]) * factor;
        z[i] = state.prevZ[i] + (z[i] - state.prevZ[i]) * factor;
        state.vx[i] *= factor;
        state.vz[i] *= factor;
        state.speed[i] *= factor;
      }
      flinchRemainingSec[i] = flinchRemainingSec[i] > dt + 1e-9 ? flinchRemainingSec[i] - dt : 0;
      patchSlowSec[i] = patchSlowSec[i] > dt + 1e-9 ? patchSlowSec[i] - dt : 0;
      const remaining = burnRemainingSec[i];
      if (remaining > 0) {
        const damage = burnDps[i] * Math.min(dt, remaining);
        if (damage > 0) damageZombie(i, damage, tick, burnSource[i], null, burnOwner[i]);
        if (affectedIndex[i] < 0) continue;
        burnRemainingSec[i] = remaining > dt + 1e-9 ? remaining - dt : 0;
        if (!burnRemainingSec[i]) burningCount--;
      }
      if (burnRemainingSec[i] > 0 || patchSlowSec[i] > 0) {
        hitFlash[i] = -(0.42 + 0.58 * clamp01(Math.max(burnRemainingSec[i] / 2.2, patchSlowSec[i] > 0 ? 0.65 : 0)));
      }
      if (!burnRemainingSec[i] && !flinchRemainingSec[i] && !patchSlowSec[i]) clearFire(i);
    }
  }

  // 三种火伤只遍历丧尸列，绝不将友军送入伤害路径。返回值复用至下次同类调用。
  function applyFlameConeTick({combatUnitId, originX, originZ, yawRad, dt, profile = defaultProfile, sourceKind = FLAME}) {
    coneResult.hitCount = coneResult.killCount = coneResult.ignitedCount = 0;
    if (disposed || !Number.isFinite(dt) || dt <= 0) return coneResult;
    const f = profile.flamethrower;
    const source = normalizeSource(sourceKind);
    const vehicle = slotOf(combatUnitId);
    const originY = vehicle >= 0 ? v.y[vehicle] + v.heightM[vehicle] * 0.7 : 0;
    for (let i = 0; i < state.count; i++) {
      const alive = (flags[i] & ALIVE) !== 0;
      if (!alive) {
        if ((flags[i] & ACTIVE_CORPSE) === ACTIVE_CORPSE && meltStartTick[i] < 0 &&
          isPointInFlameCone(originX, originZ, yawRad, x[i], z[i], f.rangeM, f.cosHalfAngle, f.minRangeM)) {
          markCorpseMelting(i, state.tick);
        }
        continue;
      }
      if (!isPointInFlameCone(originX, originZ, yawRad, x[i], z[i],
        f.rangeM, f.cosHalfAngle, f.minRangeM)) continue;
      if (hasLineOfSight(originX, originY, originZ, x[i], y[i] + HORDE_ROLE_TABLE[roleIdx[i]].heightM * scale[i] * 0.5, z[i]) === false) continue;
      coneResult.hitCount++;
      if (f.directDps > 0) damageZombie(i, f.directDps * dt, state.tick, source, null, combatUnitId);
      if (!(flags[i] & ALIVE)) {
        coneResult.killCount++;
        continue;
      }
      trackFire(i);
      if (f.flinchSec > 0) flinchRemainingSec[i] = Math.max(flinchRemainingSec[i], f.flinchSec);
      if (f.igniteDurationSec <= 0) continue;
      if (!burnRemainingSec[i]) {
        burningCount++;
        coneResult.ignitedCount++;
      }
      burnRemainingSec[i] = f.igniteDurationSec;
      burnDps[i] = f.burnDps;
      burnSlowFactor[i] = clamp01(f.slowFactor);
      burnOwner[i] = combatUnitId;
      burnSource[i] = source;
      hitFlash[i] = -0.96;
    }
    return coneResult;
  }

  function applyResidualFireTick(residualPool, dt) {
    fireResult.hitCount = fireResult.killCount = 0;
    const view = residualPool?.view ?? residualPool;
    if (disposed || !view?.activeCount || !Number.isFinite(dt) || dt <= 0) return fireResult;
    for (let j = 0; j < view.patches.length; j++) {
      const p = view.patches[j];
      if (!p.active) continue;
      const px = p.x, pz = p.z, radiusSq = p.radiusM * p.radiusM;
      const duration = Math.min(dt, p.remainingSec), damage = p.dps * duration;
      for (let i = 0; i < state.count; i++) {
        const dx = x[i] - px, dz = z[i] - pz;
        if (dx * dx + dz * dz > radiusSq) continue;
        if (!(flags[i] & ALIVE)) {
          if ((flags[i] & ACTIVE_CORPSE) === ACTIVE_CORPSE && meltStartTick[i] < 0) {
            markCorpseMelting(i, state.tick);
          }
          continue;
        }
        fireResult.hitCount++;
        if (damage > 0) damageZombie(i, damage, state.tick, RESIDUAL_FIRE, null, p.ownerUnitId);
        if (!(flags[i] & ALIVE)) {
          fireResult.killCount++;
          continue;
        }
        trackFire(i);
        patchSlowFactor[i] = patchSlowSec[i] > 0 ? Math.min(patchSlowFactor[i], p.slowFactor) : p.slowFactor;
        patchSlowSec[i] = Math.max(patchSlowSec[i], duration);
        if (hitFlash[i] >= 0 || hitFlash[i] > -0.78) hitFlash[i] = -0.78;
      }
    }
    return fireResult;
  }

  // 燃料殉爆使用契约精确半径，不启用大口径炮弹的随机破片扩圈。
  function triggerFuelCookOff({combatUnitId, x: px, y: py = 0, z: pz, profile = defaultProfile}) {
    const b = profile.cookOff, inner = b.splashInnerM, outer = b.splashOuterM;
    blastResult.hitCount = blastResult.killCount = 0;
    blastResult.residualOrigins = originViews[0];
    if (disposed || !b.enabled || !Number.isFinite(px + py + pz) || outer <= 0) return blastResult;
    for (let i = 0; i < state.count; i++) {
      if (!(flags[i] & ALIVE)) continue;
      const dx = x[i] - px, dz = z[i] - pz, d2 = dx * dx + dz * dz;
      if (d2 > outer * outer) continue;
      const dist = Math.sqrt(d2);
      const t = dist <= inner ? 0 : (dist - inner) / (outer - inner);
      const damage = b.damage * (1 - t * (1 - b.edgeMultiplier));
      if (damage <= 0 || hasLineOfSight(px, py, pz, x[i], y[i] + HORDE_ROLE_TABLE[roleIdx[i]].heightM * scale[i] * 0.5, z[i]) === false) continue;
      damageZombie(i, damage, state.tick, COOK_OFF, null, combatUnitId,
        dist ? dx / dist : 0, 0.38, dist ? dz / dist : 1, 0.55 + (1 - dist / outer) * 1.35, dist <= inner, dist, outer);
      blastResult.hitCount++;
      if (!(flags[i] & ALIVE)) blastResult.killCount++;
    }
    const count = Math.min(b.residualPatchCount, origins.length);
    for (let j = 0; j < count; j++) {
      const p = origins[j], angle = TAU * j / count;
      p.x = px + Math.sin(angle) * inner * 0.7;
      p.y = py;
      p.z = pz + Math.cos(angle) * inner * 0.7;
    }
    blastResult.residualOrigins = originViews[count];
    return blastResult;
  }

  function queryDirectSegmentHit(x0, y0, z0, x1, y1, z1, outHit = directView) {
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    let best = -1, bestT = Infinity, bestId = 0;
    if (!disposed && Number.isFinite(dx) && Number.isFinite(dy) && Number.isFinite(dz)) {
      for (let i = 0; i < state.count; i++) {
        if (!(flags[i] & ALIVE)) continue;
        const role = HORDE_ROLE_TABLE[roleIdx[i]];
        const r = role.radiusM * scale[i], h = role.heightM * scale[i];
        const t = capsuleEntry(x0 - x[i], y0 - y[i], z0 - z[i], dx, dy, dz, r, h - r, r);
        if (t <= 1 && (t < bestT || (t === bestT && id[i] < bestId))) {
          best = i;
          bestT = t;
          bestId = id[i];
        }
      }
    }
    // 递增遍历槽位，同一交点与稳定 ID 的候选保留先出现者。
    outHit.slot = outHit.directSlot = best;
    outHit.id = outHit.directId = bestId;
    outHit.t = bestT;
    outHit.x = best < 0 ? 0 : x0 + dx * bestT;
    outHit.y = best < 0 ? 0 : y0 + dy * bestT;
    outHit.z = best < 0 ? 0 : z0 + dz * bestT;
    return best >= 0;
  }

  function validImpact(impact) {
    return impact && impact.decorative !== true && impact.timedOut !== true && Number.isFinite(impact.damage) && impact.damage > 0;
  }

  function enqueueWeaponImpact(impact) {
    if (disposed) return false;
    if (!validImpact(impact)) return true;
    if (impacts.count === impacts.capacity) {
      impactQueueRejected++;
      return false;
    }
    const j = tail(impacts), c = impacts.columns;
    const ix = impact.x ?? impact.pos?.x, iy = impact.y ?? impact.pos?.y, iz = impact.z ?? impact.pos?.z;
    c.x[j] = Number.isFinite(ix) ? ix : NaN;
    c.y[j] = Number.isFinite(iy) ? iy : NaN;
    c.z[j] = Number.isFinite(iz) ? iz : NaN;
    c.damage[j] = impact.damage;
    c.splashInnerM[j] = nonnegative(impact.splashInnerM ?? impact.innerRadius);
    c.splashOuterM[j] = nonnegative(impact.splashOuterM ?? impact.radius);
    c.edgeMultiplier[j] = clamp01(impact.edgeMultiplier);
    const direct = impact.directSlot;
    c.directSlot[j] = validDirectHit(direct, impact.directId) ? direct : -1;
    // 未给 ID 时冻结入队时的槽位身份，避免延迟着弹命中复用该槽的新个体。
    c.directId[j] = id[c.directSlot[j]] ?? 0;
    c.canBlastThroughWalls[j] = Number(Boolean(impact.canBlastThroughWalls));
    c.sourceKind[j] = normalizeSource(impact.sourceKind ?? impact.attackerRole);
    const rdx = impact.dirX ?? impact.dir?.x ?? 0;
    const rdy = impact.dirY ?? impact.dir?.y ?? 0;
    const rdz = impact.dirZ ?? impact.dir?.z ?? 0;
    c.dirX[j] = Number.isFinite(rdx) ? rdx : 0;
    c.dirY[j] = Number.isFinite(rdy) ? rdy : 0;
    c.dirZ[j] = Number.isFinite(rdz) ? rdz : 0;
    impacts.count++;
    return true;
  }

  function applyWeaponImpact(impact, tick = state.tick, outFeedback = null) {
    if (disposed) return 0;
    if (outFeedback) outFeedback.count = 0;
    if (!validImpact(impact)) return 0;
    const source = normalizeSource(impact.sourceKind ?? impact.attackerRole);
    const damage = impact.damage;
    const direct = impact.directSlot;
    const directHit = validDirectHit(direct, impact.directId);
    let inDirX = Number.isFinite(impact.dirX ?? impact.dir?.x) ? (impact.dirX ?? impact.dir?.x) : 0;
    let inDirY = Number.isFinite(impact.dirY ?? impact.dir?.y) ? (impact.dirY ?? impact.dir?.y) : 0;
    let inDirZ = Number.isFinite(impact.dirZ ?? impact.dir?.z) ? (impact.dirZ ?? impact.dir?.z) : 0;
    const inDirLen = Math.hypot(inDirX, inDirY, inDirZ);
    if (inDirLen > 1e-4) {
      inDirX /= inDirLen;
      inDirY /= inDirLen;
      inDirZ /= inDirLen;
    } else {
      inDirX = inDirY = inDirZ = 0;
    }
    const inner = nonnegative(impact.splashInnerM ?? impact.innerRadius);
    const outer = Math.max(inner, nonnegative(impact.splashOuterM ?? impact.radius));
    let hitCount = 0;
    if (directHit) {
      const directImpulse = Math.min(2.2, 0.35 + (damage / Math.max(0.5, maxHp[direct])) * 0.45);
      const directCore = outer >= 4.0;
      damageZombie(direct, damage, tick, source, outFeedback, 0, inDirX, inDirY, inDirZ, directImpulse, directCore);
      hitCount++;
    }
    if (outer === 0) return hitCount;
    const ix = impact.x ?? impact.pos?.x, iy = impact.y ?? impact.pos?.y, iz = impact.z ?? impact.pos?.z;
    if (!Number.isFinite(ix) || !Number.isFinite(iy) || !Number.isFinite(iz)) return hitCount;
    const edge = clamp01(impact.edgeMultiplier);
    // 重型爆炸（>=10m：重炮/导弹/航弹）启用四区多瓣破片锯齿过渡带，彻底消除“31.9m必死/32.1m满血”正圆橡皮擦硬切；
    // 小半径爆炸（<10m）保持原线性精确契约，兼容所有轻火力与单测边界。
    const useJaggedFrag = outer >= 10.0;
    const scanOuter = useJaggedFrag ? outer * 1.44 : outer;
    const lobePhase = useJaggedFrag
      ? ((((Math.imul(Math.round(ix * 10), 2246822519) ^ Math.imul(Math.round(iz * 10), 3266489917)) >>> 0) % 6283) * 0.001)
      : 0;
    for (let i = 0; i < state.count; i++) {
      if (!(flags[i] & ALIVE) || (directHit && i === direct)) continue;
      const role = HORDE_ROLE_TABLE[roleIdx[i]], r = role.radiusM * scale[i], h = role.heightM * scale[i];
      const dx = ix - x[i], dz = iz - z[i], scanLimit = scanOuter + r;
      if (Math.abs(dx) > scanLimit || Math.abs(dz) > scanLimit) continue;
      const py = iy - y[i], dy = py - Math.min(h - r, Math.max(r, py));
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > scanLimit * scanLimit) continue;
      const innerLimit = inner + r;
      const dist = Math.sqrt(d2);
      const outX = x[i] - ix;
      const outZ = z[i] - iz;
      let fraction = 1;
      let effOuterForEvent = outer;
      let blastCore = false;
      if (useJaggedFrag) {
        const ang = Math.atan2(outZ, outX);
        const lobe =
          0.52 * Math.sin(ang * 5 + lobePhase) +
          0.33 * Math.cos(ang * 9 - lobePhase * 1.7) +
          0.22 * Math.sin(ang * 13 + lobePhase * 0.6);
        const effInnerVapor = outer * 0.36 * (1 + lobe * 0.14);
        const effCoreKill = Math.max(innerLimit, outer * 0.72 * (1 + lobe * 0.20));
        const effFragOuter = Math.max(effCoreKill + 1.5, outer * 1.24 * (1 + lobe * 0.24));
        if (dist > effFragOuter + r) continue;
        effOuterForEvent = effFragOuter;
        if (dist <= effCoreKill) {
          blastCore = dist <= effInnerVapor;
          if (effCoreKill > innerLimit && dist > innerLimit) {
            const coreT = clamp01((dist - innerLimit) / Math.max(1e-3, effCoreKill - innerLimit));
            fraction = 1 - coreT * (1 - Math.max(0.42, edge));
          } else {
            fraction = 1;
          }
        } else {
          // 破片稀疏锯齿过渡带：按确定性个体哈希决定吃破片重创还是仅受轻微气浪震伤幸存
          const tFrag = clamp01((dist - effCoreKill) / Math.max(1.0, effFragOuter - effCoreKill));
          const killProb = Math.pow(1 - tFrag, 1.45) * 0.84;
          let hFrag = Math.imul((id[i] >>> 0) ^ ((Math.round(ix * 7) * 73856093) ^ (Math.round(iz * 7) * 19349663)), 2246822519) >>> 0;
          hFrag = Math.imul(hFrag ^ (hFrag >>> 13), 3266489917) >>> 0;
          const roll = ((hFrag ^ (hFrag >>> 16)) >>> 0) / 4294967296;
          if (roll < killProb) {
            fraction = Math.max(edge, 0.22 * (1 - tFrag * 0.6));
          } else {
            // 未中致命破片的边缘幸存者：不秒杀（仅做气浪轻擦伤或零伤），留待波前麦浪顺滑推退
            const grazeDmg = Math.min(hp[i] * 0.35, damage * 0.025 * (1 - tFrag));
            if (grazeDmg <= 0.01) continue;
            fraction = grazeDmg / damage;
          }
        }
      } else {
        const limit = outer + r;
        if (d2 > limit * limit) continue;
        if (outer > inner && d2 > innerLimit * innerLimit) {
          fraction = edge + (1 - edge) * (limit - dist) / (outer - inner);
        }
        const distNorm = outer > 1e-3 ? clamp01(dist / outer) : 0;
        blastCore = outer >= 4.0 && distNorm <= 0.45;
      }
      const amount = damage * fraction;
      if (amount <= 0 || (!impact.canBlastThroughWalls && hasLineOfSight(ix, iy, iz, x[i], y[i] + h * 0.5, z[i]) === false)) continue;
      // 真实径向冲击波方向（由爆心指向丧尸并附带略微向上掀飞分量）
      const horizLen = Math.hypot(outX, outZ);
      let bDirX = inDirX, bDirY = 0.38, bDirZ = inDirZ;
      if (horizLen > 1e-3) {
        bDirX = outX / horizLen;
        bDirZ = outZ / horizLen;
      } else if (inDirLen <= 1e-4) {
        const ang = (id[i] * 2.39996) % TAU;
        bDirX = Math.cos(ang);
        bDirZ = Math.sin(ang);
      }
      const distNorm = effOuterForEvent > 1e-3 ? clamp01(dist / effOuterForEvent) : 0;
      const blastImpulse = Math.min(2.6, (0.55 + (1 - distNorm) * 1.35) * Math.min(1.6, 0.75 + outer * 0.04));
      damageZombie(i, amount, tick, source, outFeedback, 0, bDirX, bDirY, bDirZ, blastImpulse, blastCore, dist, outer);
      hitCount++;
    }
    return hitCount;
  }

  function recordMeleeContact(zombieSlot, combatUnitId, tick = state.tick) {
    if (disposed || !isAlive(zombieSlot) || meleeTick[zombieSlot] === tick) return false;
    const slot = slotOf(combatUnitId);
    if (slot < 0 || !vehicleInCombat(slot) || v.usesFuelConstraint[slot] || v.role[slot] !== GROUND) return false;
    meleeTick[zombieSlot] = tick;
    if (meleeDamageTick[slot] !== tick) {
      meleeDamageTick[slot] = tick;
      meleeDamage[slot] = 0;
    }
    meleeDamage[slot] += rules.melee.dps * rules.fixedDt;
    return true;
  }

  function commitMeleeDamage(tick = state.tick) {
    if (disposed) return;
    for (let j = 0; j < vehicleCapacity; j++) {
      const damage = meleeDamage[j];
      const recordedTick = meleeDamageTick[j];
      if (damage <= 0 || recordedTick > tick) continue;
      meleeDamage[j] = 0;
      if (recordedTick === tick && vehicleInCombat(j)) applyVehicleDamageAtSlot(j, damage, tick);
    }
  }

  function evaluateTrackedCrushAtSlot(slot, sweep, tick) {
    if (!vehicleInCombat(slot) || v.role[slot] !== GROUND || !v.canTrackedCrush[slot] || v.usesFuelConstraint[slot]) return 0;
    const px = sweep?.prevX ?? v.prevX[slot], py = sweep?.prevY ?? v.prevY[slot], pz = sweep?.prevZ ?? v.prevZ[slot];
    const dx = (sweep?.x ?? v.x[slot]) - px, dy = (sweep?.y ?? v.y[slot]) - py, dz = (sweep?.z ?? v.z[slot]) - pz;
    const dt = sweep?.dtSec ?? rules.fixedDt;
    const distance = Math.hypot(dx, dz);
    if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(distance) || distance === 0 || distance / dt < rules.crush.minSpeedMps) return 0;

    const fromYaw = sweep?.prevYaw ?? v.prevYaw[slot];
    let yawDelta = ((sweep?.yaw ?? v.yaw[slot]) - fromYaw) % TAU;
    if (yawDelta > Math.PI) yawDelta -= TAU;
    if (yawDelta < -Math.PI) yawDelta += TAU;
    if (!Number.isFinite(dy) || !Number.isFinite(yawDelta)) return 0;
    const width = nonnegative(sweep?.halfWidthM, v.halfWidthM[slot]);
    const length = nonnegative(sweep?.halfLengthM, v.halfLengthM[slot]);
    const bodyReach = width + length;
    const height = rules.crush.maxHeightDeltaM;
    const segments = Math.max(1, Math.min(crushX.length, Math.ceil(Math.max(distance / 0.75, Math.abs(yawDelta) / 0.12))));
    const sx = dx / segments, sy = dy / segments, sz = dz / segments;
    const firstSin = Math.sin(fromYaw), firstCos = Math.cos(fromYaw);
    const finalSin = Math.sin(fromYaw + yawDelta), finalCos = Math.cos(fromYaw + yawDelta);
    for (let j = 0; j < segments; j++) {
      crushX[j] = px + sx * j;
      crushY[j] = py + sy * j;
      crushZ[j] = pz + sz * j;
      const yaw = fromYaw + yawDelta * (j + 0.5) / segments;
      crushSin[j] = Math.sin(yaw);
      crushCos[j] = Math.cos(yaw);
    }
    const crushMap = crushUntilBySlot[slot], hasCrushCooldown = crushMap.size > 0, unitId = v.combatUnitId[slot];
    const minX = px + Math.min(0, dx) - bodyReach, maxX = px + Math.max(0, dx) + bodyReach;
    const minZ = pz + Math.min(0, dz) - bodyReach, maxZ = pz + Math.max(0, dz) + bodyReach;
    let hitCount = 0;
    for (let i = 0; i < state.count; i++) {
      if (!(flags[i] & ALIVE)) continue;
      if (hasCrushCooldown) {
        const cooldown = crushMap.get(i);
        if (cooldown !== undefined) {
          if (((cooldown - tick) | 0) > 0) continue;
          crushMap.delete(i);
        }
      }
      const r = HORDE_ROLE_TABLE[roleIdx[i]].radiusM * scale[i];
      const xi = x[i], yi = y[i], zi = z[i];
      if (xi < minX - 2 * r || xi > maxX + 2 * r || zi < minZ - 2 * r || zi > maxZ + 2 * r) continue;
      const hw = width + r, hl = length + r;
      let hit = false;
      if (yawDelta !== 0) {
        const bx = xi - px, bz = zi - pz, ex = bx - dx, ez = bz - dz;
        hit = (Math.abs(yi - py) <= height && Math.abs(bx * firstCos - bz * firstSin) <= hw &&
          Math.abs(bx * firstSin + bz * firstCos) <= hl) ||
          (Math.abs(yi - py - dy) <= height && Math.abs(ex * finalCos - ez * finalSin) <= hw &&
          Math.abs(ex * finalSin + ez * finalCos) <= hl);
      }
      for (let j = 0; j < segments && !hit; j++) {
        const c = crushCos[j], s = crushSin[j], rx = xi - crushX[j], rz = zi - crushZ[j];
        hit = sweptBoxContains(rx * c - rz * s, yi - crushY[j], rx * s + rz * c,
          sx * c - sz * s, sy, sx * s + sz * c, hw, height, hl);
      }
      const damage = maxHp[i] * rules.crush.killHpMultiplier;
      if (!hit || damage <= 0) continue;
      crushMap.set(i, tick + Math.max(1, rules.crush.cooldownTicks));
      const moveInv = distance > 1e-4 ? (1 / distance) : 0;
      damageZombie(i, damage, tick, CRUSH, null, unitId, dx * moveInv, 0.25, dz * moveInv, 1.4, true);
      hitCount++;
    }
    if (hitCount && rules.crush.selfDamageHp > 0) applyVehicleDamageAtSlot(slot, rules.crush.selfDamageHp, tick);
    return hitCount;
  }

  function evaluateTrackedCrush(combatUnitId, sweep, tick = state.tick) {
    const slot = slotOf(combatUnitId);
    return slot < 0 ? 0 : evaluateTrackedCrushAtSlot(slot, sweep, tick);
  }

  function advanceRemains(tick = state.tick) {
    if (disposed) return;
    const decay = rules.hitFlashDecayPerSec * rules.fixedDt;
    for (let i = 0; i < capacity; i++) {
      const hf = hitFlash[i];
      if (hf > 0) hitFlash[i] = Math.max(0, hf - decay);
      else if (hf < 0 && (flags[i] & ALIVE) && affectedIndex[i] < 0) hitFlash[i] = Math.min(0, hf + decay * 0.4);
    }
    // 策略修改只影响新入池项，后入池项可能先到期。保留未到期项的 FIFO 顺序。
    let retained = 0;
    for (let j = 0; j < corpseCount; j++) {
      const slot = corpseSlots[(corpseHead + j) % capacity];
      if (tick >= stateUntilTick[slot]) {
        retireCorpse(slot, tick);
        corpsesRecycledByTtl++;
      } else {
        if (meltStartTick[slot] >= 0) {
          const progress = clamp01((tick - meltStartTick[slot]) / Math.max(1, meltDurationTicks[slot]));
          hitFlash[slot] = -1.005 - progress * 0.995;
        }
        corpseSlots[(corpseHead + retained++) % capacity] = slot;
      }
    }
    corpseCount = retained;
    retained = 0;
    const c = wrecks.columns;
    for (let j = 0; j < wrecks.count; j++) {
      const slot = (wrecks.head + j) % wrecks.capacity;
      if (tick >= c.expiresTick[slot]) {
        reservedVehicleEvents--;
        wrecksRecycledByTtl++;
        writeEvent(vehicleEvents, WRECK_EXPIRED, tick, c.combatUnitId[slot], -1, 0, OTHER, c.x[slot], c.y[slot],
          c.z[slot], 0, -1, -1, c.yaw[slot], 0, 0, c.expiresTick[slot]);
      } else {
        const destination = (wrecks.head + retained++) % wrecks.capacity;
        if (destination !== slot) copyRow(c, wrecks.keys, slot, destination);
      }
    }
    wrecks.count = retained;
  }

  function ttlTicks(ttlSec) {
    if (!Number.isFinite(ttlSec) || ttlSec < 0) throw new RangeError('残留寿命须为非负有限秒数');
    const steps = ttlSec / rules.fixedDt;
    return Math.max(1, Math.ceil(steps - steps * Number.EPSILON));
  }

  function setCorpsePolicy(policy = {}) {
    if (disposed) return;
    const {maxCorpses: limit = maxCorpses, ttlSec} = policy;
    const newLimit = Math.min(capacity, requireCapacity(limit, 'maxCorpses'));
    if (ttlSec !== undefined) corpseTtlTicks = ttlTicks(ttlSec);
    maxCorpses = newLimit;
    while (corpseCount > maxCorpses) evictOldestCorpse(state.tick);
  }

  function setWreckTtlSec(ttlSec) {
    if (disposed) return;
    wreckTtlTicks = ttlTicks(ttlSec);
  }

  function clearWrecks() {
    if (disposed) return 0;
    const cleared = wrecks.count;
    if (cleared > 0) {
      reservedVehicleEvents -= cleared;
      clearRing(wrecks);
    }
    return cleared;
  }

  function applyImpulseZone(spec = {}, tick = state.tick) {
    if (disposed) return impulseController.getStats();
    const src = normalizeSource(spec?.sourceKind ?? CRUSH);
    return impulseController.applyImpulseZone(spec, tick, (slot, dmg, ux, uz, impulseStrength) => {
      const prevAlive = (flags[slot] & ALIVE) !== 0;
      damageZombie(slot, dmg, tick, src, null, 0, ux, 0.25, uz, impulseStrength, dmg >= maxHp[slot]);
      return prevAlive && (flags[slot] & ALIVE) === 0;
    });
  }

  function beforeStep(stepCtx) {
    if (disposed) return;
    const tick = stepCtx.tick;
    impulseController.beforeStep(tick);
    while (impacts.count) {
      const slot = pop(impacts);
      applyWeaponImpact(readRow(impacts.columns, impacts.keys, slot, impacts.view), tick);
    }
    for (let j = 0; j < vehicleCapacity; j++) {
      if (!v.combatUnitId[j]) continue;
      if (v.prevX[j] !== v.x[j] || v.prevZ[j] !== v.z[j]) evaluateTrackedCrushAtSlot(j, null, tick);
      savePreviousPose(j);
    }
  }

  function afterStep(stepCtx) {
    if (disposed) return;
    const tick = stepCtx.tick;
    if (affectedCount) step(rules.fixedDt, tick, true);
    impulseController.afterStep(tick);
    for (let j = 0; j < stepCtx.meleeCount; j++) recordMeleeContact(stepCtx.meleeSlots[j], stepCtx.meleeUnitIds[j], tick);
    commitMeleeDamage(tick);
    labStep?.(rules.fixedDt, state);
    advanceRemains(tick);
  }

  function getCombatStats(out = statsView) {
    out.totalKills = totalKills;
    out.gibKills = gibKills;
    const sources = out.killsBySource ??= {};
    sources[GROUND] = killsBySource[GROUND];
    sources[HELI] = killsBySource[HELI];
    sources[FIXED_WING] = killsBySource[FIXED_WING];
    sources[CRUSH] = killsBySource[CRUSH];
    sources[OTHER] = killsBySource[OTHER];
    sources[FLAME] = killsBySource[FLAME]; sources[RESIDUAL_FIRE] = killsBySource[RESIDUAL_FIRE]; sources[COOK_OFF] = killsBySource[COOK_OFF];
    out.aliveCount = state.aliveCount;
    out.dyingCount = state.dyingCount;
    out.corpseCount = corpseCount;
    out.wreckCount = wrecks.count;
    out.maxCorpses = maxCorpses;
    out.maxWrecks = wrecks.capacity;
    out.corpseTtlTicks = corpseTtlTicks;
    out.wreckTtlTicks = wreckTtlTicks;
    out.impactQueueCount = impacts.count;
    out.impactQueueRejected = impactQueueRejected;
    out.presentationEventsDropped = presentationEventsDropped;
    out.corpsesEvictedByCap = corpsesEvictedByCap;
    out.corpsesRecycledByTtl = corpsesRecycledByTtl;
    out.wrecksEvictedByCap = wrecksEvictedByCap;
    out.wrecksRecycledByTtl = wrecksRecycledByTtl;
    return out;
  }

  // 新时间线清空载具注册、待处理着弹、事件及冷却，运行配置继续生效。
  function clearState() {
    while (affectedCount) clearFire(affectedSlots[affectedCount - 1]);
    killsBySource[FLAME] = killsBySource[RESIDUAL_FIRE] = killsBySource[COOK_OFF] = 0;
    for (let i = 0; i < state.count; i++) if (flags[i] & DYING) {
      flags[i] &= ~ACTIVE_CORPSE;
      stateUntilTick[i] = state.tick;
    }
    hitFlash.fill(0);
    meltStartTick.fill(-1);
    meltDurationTicks.fill(0);
    meltedHead = meltedCount = 0;
    state.dyingCount = 0;
    corpseHead = corpseCount = 0;
    reservedVehicleEvents = 0;
    clearRing(wrecks);
    clearRing(presentation);
    clearRing(vehicleEvents);
    clearRing(impacts);
    v.combatUnitId.fill(0);
    v.slug.fill(undefined);
    v.role.fill(undefined);
    meleeTick.fill(-1);
    meleeDamage.fill(0);
    meleeDamageTick.fill(-1);
    for (let j = 0; j < vehicleCapacity; j++) crushUntilBySlot[j].clear();
    impulseController.reset();
    totalKills = gibKills = impactQueueRejected = presentationEventsDropped = 0;
    corpsesEvictedByCap = corpsesRecycledByTtl = wrecksEvictedByCap = wrecksRecycledByTtl = 0;
    killsBySource[GROUND] = killsBySource[HELI] = killsBySource[FIXED_WING] = killsBySource[CRUSH] = killsBySource[OTHER] = 0;
  }

  function reset() {
    if (disposed) return;
    clearState();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    labStep = null;
    if (combatByState.get(state) === api) combatByState.delete(state);
    clearState();
    engine?.setCombatHooks(null);
  }

  // 支持接管运行中的状态。旧行为引擎的活跃尸体可能还没有显式回收期限。
  for (let i = 0; i < state.count; i++) {
    if ((flags[i] & (ALIVE | ACTIVE_CORPSE)) !== ACTIVE_CORPSE) continue;
    if (stateUntilTick[i] === 0) stateUntilTick[i] = state.stateSinceTick[i] + corpseTtlTicks;
    corpseSlots[corpseCount++] = i;
  }
  state.dyingCount = corpseCount;
  if (corpseCount > 1) corpseSlots.subarray(0, corpseCount).sort((a, b) => state.stateSinceTick[a] - state.stateSinceTick[b]);
  while (corpseCount > maxCorpses) evictOldestCorpse(state.tick);

  if (engine) engine.setCombatHooks({beforeStep, afterStep, onReset: reset, externalRemainsManaged: true,
    meleeReachM: rules.melee.reachM, meleeMaxHeightDeltaM: rules.melee.maxHeightDeltaM});

  function sampleBurningVisuals(outX, outY, outZ, outKind, maxCount, focusX = 0, focusZ = 0) {
    if (disposed || !maxCount || maxCount <= 0) return 0;
    let n = 0;
    const liveCap = Math.min(maxCount, Math.ceil(maxCount * 0.65));
    const stepLive = affectedCount > liveCap ? Math.max(1, Math.floor(affectedCount / liveCap)) : 1;
    for (let j = 0; j < affectedCount && n < liveCap; j += stepLive) {
      const slot = affectedSlots[j];
      if (!isAlive(slot) || (burnRemainingSec[slot] <= 0 && patchSlowSec[slot] <= 0)) continue;
      const dx = x[slot] - focusX, dz = z[slot] - focusZ;
      if (dx * dx + dz * dz > 160 * 160) continue;
      outX[n] = x[slot];
      outY[n] = y[slot] + HORDE_ROLE_TABLE[roleIdx[slot]].heightM * scale[slot] * 0.72;
      outZ[n] = z[slot];
      outKind[n++] = 0;
    }
    const meltStep = corpseCount > (maxCount - n) ? Math.max(1, Math.floor(corpseCount / Math.max(1, maxCount - n))) : 1;
    for (let j = 0; j < corpseCount && n < maxCount; j += meltStep) {
      const slot = corpseSlots[(corpseHead + j) % capacity];
      if (meltStartTick[slot] < 0) continue;
      const dx = x[slot] - focusX, dz = z[slot] - focusZ;
      if (dx * dx + dz * dz > 160 * 160) continue;
      outX[n] = x[slot];
      outY[n] = y[slot] + 0.25;
      outZ[n] = z[slot];
      outKind[n++] = 1;
    }
    return n;
  }

  function drainMeltedCorpses(consume) {
    if (disposed || !meltedCount || typeof consume !== 'function') return 0;
    const drained = meltedCount;
    for (let k = 0; k < drained; k++) {
      const idx = (meltedHead + k) % meltedCap;
      consume(meltedX[idx], meltedZ[idx]);
    }
    meltedHead = meltedCount = 0;
    return drained;
  }

  const api = {
    applyFlameConeTick, applyResidualFireTick, triggerFuelCookOff, getZombieSpeedFactor, step,
    getBurningZombieCount: () => burningCount,
    sampleBurningVisuals, drainMeltedCorpses,
    setLabStep(callback) { labStep = callback; },
    registerVehicle, syncVehiclePose, unregisterVehicle, getVehicleState, getWrecks, clearWrecks,
    queryDirectSegmentHit, enqueueWeaponImpact, applyWeaponImpact, recordMeleeContact, commitMeleeDamage,
    applyVehicleDamage, evaluateTrackedCrush, applyImpulseZone,
    getImpulseStats: out => impulseController.getStats(out),
    beforeStep, afterStep, advanceRemains, setCorpsePolicy, setWreckTtlSec,
    drainPresentationEvents: consume => disposed ? 0 : drain(presentation, consume),
    drainVehicleEvents: consume => disposed ? 0 : drain(vehicleEvents, consume),
    getCombatStats, reset, dispose,
  };
  combatByState.set(state, api);
  return api;
}
