import {GLOBAL_BALANCE_SCALES, ZOMBIE_TARGET_BASE_STATS} from '../数值基底与倍率规范.mjs';

export const HORDE_CONTRACT_VERSION = 'horde-v1';
export const MAX_ZOMBIES = 1024;
export const MAX_CLUSTERS = 64;
export const FIXED_DT = 1 / 30;

// 右手系、世界米制。y 为脚底支撑高，yaw = atan2(vx, vz)，+Z 为 0。
export const AIRBASE_BOUNDS = Object.freeze({
  minX: -4425, maxX: 4575, minZ: -4150, maxZ: 4850, centerX: 75, centerZ: 350,
});

// 顺序与 zombies-index.scvi 一致。比例来自公共配置.py 的 REST_SCALES。
// 从 zombies-core.scvzom 的 LOD2 GLB 解码世界包围盒，半径取 max(|minZ|, |maxZ|)，高度取 maxY - minY，精确到微米。
// radiusM/heightM 已含 restScale，碰撞、视线及高度判定一律仅乘个体 scale[i]，严禁二次乘 restScale。
// 近个体 GLB 已烘焙 restScale，矩阵仅乘 scale[i] ∈ [0.92, 1.08]。远替身以 base 尺寸乘 restScale * scale[i]。
export const HORDE_ROLE_TABLE = Object.freeze([
  ['ZOM_Walker1', 'walker', 1, 0.223920, 1.849532, 0x66705c],
  ['ZOM_Walker2', 'walker', 1, 0.238866, 1.879972, 0x66705c],
  ['ZOM_Walker3', 'walker', 1, 0.171860, 1.904767, 0x66705c],
  ['ZOM_Walker4', 'walker', 1, 0.221283, 1.841787, 0x66705c],
  ['ZOM_Runner1', 'runner', 1, 0.189677, 1.849234, 0x796955],
  ['ZOM_Runner2', 'runner', 1, 0.214269, 1.842248, 0x796955],
  ['ZOM_Runner3', 'runner', 1, 0.221283, 1.841787, 0x796955],
  ['ZOM_Fatty1', 'fatty', 1.8, 0.755134, 3.357753, 0x8b765d],
  ['ZOM_Fatty2', 'fatty', 1.8, 0.755134, 3.357753, 0x8b765d],
  ['ZOM_Smoker1', 'smoker', 1, 0.264242, 1.867987, 0x625a67],
  ['ZOM_Spitter1', 'spitter', 1, 0.432994, 1.941295, 0x748052],
  ['ZOM_Spitter2', 'spitter', 1, 0.432994, 1.941295, 0x748052],
  ['ZOM_CorpseThrowers1', 'corpseThrower', 2.5, 1.006806, 4.404135, 0x89614f],
  ['ZOM_ArmouredZombie1', 'armouredZombie', 2.5, 1.501151, 4.433712, 0x596367],
].map(([id, family, restScale, radiusM, heightM, impostorColorHex], idx) => Object.freeze({
  idx, id, family, restScale, radiusM, heightM,
  baseRadiusM: radiusM / restScale, baseHeightM: heightM / restScale,
  hasMoveFast: family === 'spitter', impostorColorHex,
})));
export const HORDE_ROLE_IDS = Object.freeze(HORDE_ROLE_TABLE.map(role => role.id));

export const HORDE_STATES = Object.freeze({
  ROAM: 0, INVESTIGATE_SOUND: 1, CHASE: 2, SEARCH: 3, RETURN_ZONE: 4, DEAD: 5,
});
export const HORDE_CLIPS = Object.freeze({IDLE: 0, MOVE: 1, ATTACK: 2, DEATH: 3, MOVE_FAST: 4});
export const HORDE_CLIP_NAMES = Object.freeze(['idle', 'move', 'attack', 'death', 'moveFast']);
export const HORDE_ENTITY_FLAGS = Object.freeze({
  ALIVE: 1 << 0, ACTIVE: 1 << 1, IN_COVER: 1 << 2, DYING: 1 << 3, AGGRO: 1 << 4,
});
export const HORDE_LOD = Object.freeze({CULLED: 0, NEAR_LOD1: 1, NEAR_LOD2: 2, FAR_IMPOSTOR: 3, FAR_CLUSTER: 4});
export const HORDE_SOUND_KINDS = Object.freeze({DECOY: 'decoy', GUNFIRE: 'gunfire', EXPLOSION: 'explosion', ENGINE: 'engine'});

export function resolveRoleClipCode(roleIdx, clipCode) {
  return clipCode === HORDE_CLIPS.MOVE_FAST && !HORDE_ROLE_TABLE[roleIdx]?.hasMoveFast
    ? HORDE_CLIPS.MOVE : clipCode;
}

const DEFAULT_SOUNDS = {
  decoy: {priority: 4, radiusM: 360, weight: 1.0, ttlSec: 24},
  gunfire: {priority: 3, radiusM: 240, weight: 0.80, ttlSec: 4},
  explosion: {priority: 2, radiusM: 300, weight: 0.65, ttlSec: 6},
  engine: {priority: 1, radiusM: 120, weight: 0.35, ttlSec: 2},
};
const DEFAULT_LOD = {
  farSpanEnter: 540, farSpanExit: 470,
  nearRadiusMax: 260, nearSpanFactor: 1.15, nearRadiusExitFactor: 1.18,
  nearBudget: 320, minDwellSec: 0.35,
  lod1SpanEnter: 145, lod1SpanExit: 175,
  lod1RadiusEnter: 85, lod1RadiusExit: 105, detailRoleLimit: 4,
};
const ZONE_COUNT = 3;
const ANCHOR_X = [-2300, 500, 3400];
const ANCHOR_Z = [-2100, 700, 2800];
const CONFIG_FIELDS = {
  capacity: MAX_ZOMBIES, maxClusters: MAX_CLUSTERS, population: 750,
  bounds: AIRBASE_BOUNDS, zones: null, soundProfiles: DEFAULT_SOUNDS, lod: DEFAULT_LOD,
};

function requireRecord(value, field) {
  if (value === null || typeof value !== 'object') throw new TypeError(`${field} 必须是配置对象`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`${field} 必须是配置对象`);
}

function mergeFields(defaults, overrides, field) {
  requireRecord(overrides, field);
  const merged = {...defaults};
  for (const key of Reflect.ownKeys(overrides)) {
    if (!Object.hasOwn(defaults, key)) throw new TypeError(`${field}.${String(key)} 是未知配置项`);
    merged[key] = overrides[key];
  }
  return merged;
}

function freezeConfigRecord(record) {
  for (const key of Object.keys(record)) {
    const value = record[key];
    record[key] = value === 0 ? 0 : value;
  }
  return Object.freeze(record);
}

function finite(value, field) {
  if (typeof value !== 'number') throw new TypeError(`${field} 必须是数值`);
  if (!Number.isFinite(value)) throw new RangeError(`${field} 必须是有限数值`);
}

function integerInRange(value, min, max, field) {
  finite(value, field);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${field} 必须是 ${min} 到 ${max} 之间的整数`);
  }
}

function positive(value, field) {
  finite(value, field);
  if (value <= 0) throw new RangeError(`${field} 必须大于 0`);
}

function validateBounds(bounds, field) {
  finite(bounds.minX, `${field}.minX`);
  finite(bounds.maxX, `${field}.maxX`);
  finite(bounds.minZ, `${field}.minZ`);
  finite(bounds.maxZ, `${field}.maxZ`);
  positive(bounds.maxX - bounds.minX, `${field} 的 X 跨度`);
  positive(bounds.maxZ - bounds.minZ, `${field} 的 Z 跨度`);
}

function requirePointInBounds(x, z, bounds, field) {
  finite(x, `${field} 的 X 坐标`);
  finite(z, `${field} 的 Z 坐标`);
  if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) {
    throw new RangeError(`${field} 必须位于边界内`);
  }
}

function normalizeZones(overrides, bounds, population) {
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxZ - bounds.minZ;
  const scaleX = width / (AIRBASE_BOUNDS.maxX - AIRBASE_BOUNDS.minX);
  const scaleZ = depth / (AIRBASE_BOUNDS.maxZ - AIRBASE_BOUNDS.minZ);
  const zones = [];
  let totalQuota = 0;
  for (let i = 0; i < ZONE_COUNT; i++) {
    const defaultZone = {
      id: i,
      minX: bounds.minX + width * (i / ZONE_COUNT),
      maxX: i === ZONE_COUNT - 1 ? bounds.maxX : bounds.minX + width * ((i + 1) / ZONE_COUNT),
      minZ: bounds.minZ,
      maxZ: bounds.maxZ,
      anchorX: bounds.minX + scaleX * (ANCHOR_X[i] - AIRBASE_BOUNDS.minX),
      anchorZ: bounds.minZ + scaleZ * (ANCHOR_Z[i] - AIRBASE_BOUNDS.minZ),
      quota: Math.floor(population / ZONE_COUNT) + (i < population % ZONE_COUNT ? 1 : 0),
    };
    const field = `zones[${i}]`;
    const zone = overrides === null ? defaultZone : mergeFields(defaultZone, overrides[i], field);
    integerInRange(zone.id, i, i, `${field}.id`);
    integerInRange(zone.quota, 0, population, `${field}.quota`);
    validateBounds(zone, field);
    requirePointInBounds(zone.minX, zone.minZ, bounds, `${field} 的下界`);
    requirePointInBounds(zone.maxX, zone.maxZ, bounds, `${field} 的上界`);
    requirePointInBounds(zone.anchorX, zone.anchorZ, zone, `${field} 的锚点`);
    totalQuota += zone.quota;
    zones.push(freezeConfigRecord(zone));
  }
  if (totalQuota !== population) throw new RangeError('三区 quota 总和必须等于 population');
  return Object.freeze(zones);
}

/** 配置支持局部覆盖。zones 的 id 固定等于数组下标，quota 为各区开局数量。 */
export function validateHordeConfig(overrides = {}) {
  const config = mergeFields(CONFIG_FIELDS, overrides, 'config');
  integerInRange(config.capacity, 1, MAX_ZOMBIES, 'capacity');
  integerInRange(config.maxClusters, 1, MAX_CLUSTERS, 'maxClusters');

  if (Object.hasOwn(overrides, 'zones')) {
    if (!Array.isArray(config.zones)) throw new TypeError('zones 必须是数组');
    if (config.zones.length !== ZONE_COUNT) throw new RangeError('zones 必须包含三个区域');
    let suppliedQuotas = 0;
    let totalQuota = 0;
    for (let i = 0; i < ZONE_COUNT; i++) {
      const zone = config.zones[i];
      requireRecord(zone, `zones[${i}]`);
      if (Object.hasOwn(zone, 'quota')) {
        integerInRange(zone.quota, 0, config.capacity, `zones[${i}].quota`);
        suppliedQuotas++;
        totalQuota += zone.quota;
      }
    }
    if (!Object.hasOwn(overrides, 'population') && suppliedQuotas === ZONE_COUNT) config.population = totalQuota;
  }
  integerInRange(config.population, 0, config.capacity, 'population');

  const bounds = mergeFields(AIRBASE_BOUNDS, config.bounds, 'bounds');
  validateBounds(bounds, 'bounds');
  if (!Object.hasOwn(config.bounds, 'centerX')) bounds.centerX = bounds.minX + (bounds.maxX - bounds.minX) / 2;
  if (!Object.hasOwn(config.bounds, 'centerZ')) bounds.centerZ = bounds.minZ + (bounds.maxZ - bounds.minZ) / 2;
  requirePointInBounds(bounds.centerX, bounds.centerZ, bounds, 'bounds 中心');
  config.bounds = freezeConfigRecord(bounds);
  config.zones = normalizeZones(config.zones, bounds, config.population);

  const sounds = mergeFields(DEFAULT_SOUNDS, config.soundProfiles, 'soundProfiles');
  // 支持覆盖优先级调优。四类声源必须使用互异的正整数，保证跨类型仲裁顺序明确。
  const priorities = new Set();
  for (const kind of Object.values(HORDE_SOUND_KINDS)) {
    const field = `soundProfiles.${kind}`;
    const profile = mergeFields(DEFAULT_SOUNDS[kind], sounds[kind], field);
    integerInRange(profile.priority, 1, Number.MAX_SAFE_INTEGER, `${field}.priority`);
    if (priorities.has(profile.priority)) throw new RangeError(`${field}.priority 与其他声源重复`);
    priorities.add(profile.priority);
    positive(profile.radiusM, `${field}.radiusM`);
    positive(profile.ttlSec, `${field}.ttlSec`);
    finite(profile.weight, `${field}.weight`);
    if (profile.weight < 0 || profile.weight > 1) throw new RangeError(`${field}.weight 必须位于 [0, 1]`);
    sounds[kind] = freezeConfigRecord(profile);
  }
  config.soundProfiles = Object.freeze(sounds);

  const lod = mergeFields(DEFAULT_LOD, config.lod, 'lod');
  for (const key of Object.keys(DEFAULT_LOD)) finite(lod[key], `lod.${key}`);
  if (lod.farSpanExit <= 0 || lod.farSpanExit >= lod.farSpanEnter) {
    throw new RangeError('lod 必须满足 0 < farSpanExit < farSpanEnter');
  }
  if (lod.lod1SpanEnter <= 0 || lod.lod1SpanEnter >= lod.lod1SpanExit) {
    throw new RangeError('lod 必须满足 0 < lod1SpanEnter < lod1SpanExit');
  }
  if (lod.lod1RadiusEnter <= 0 || lod.lod1RadiusEnter >= lod.lod1RadiusExit) {
    throw new RangeError('lod 必须满足 0 < lod1RadiusEnter < lod1RadiusExit');
  }
  if (lod.lod1SpanExit >= lod.farSpanEnter || lod.lod1RadiusEnter > lod.nearRadiusMax) {
    throw new RangeError('lod 必须满足 lod1SpanExit < farSpanEnter 且 lod1RadiusEnter <= nearRadiusMax');
  }
  if (lod.nearRadiusMax <= 0 || lod.nearSpanFactor <= 0 || lod.nearRadiusExitFactor <= 1 || lod.minDwellSec < 0) {
    throw new RangeError('lod 的近距半径与跨度倍率必须大于 0，出档倍率须大于 1，最短驻留须非负');
  }
  finite((lod.nearRadiusMax * lod.nearRadiusExitFactor) ** 2, 'lod 最大出档半径的平方');
  finite(lod.lod1RadiusExit ** 2, 'lod 最大 LOD1 半径的平方');
  integerInRange(lod.nearBudget, 0, 400, 'lod.nearBudget');
  integerInRange(lod.detailRoleLimit, 0, HORDE_ROLE_IDS.length, 'lod.detailRoleLimit');
  config.lod = freezeConfigRecord(lod);
  return freezeConfigRecord(config);
}

export const DEFAULT_HORDE_CONFIG = validateHordeConfig();

// 按元素字节数降序排列，各视图自然对齐。
const ENTITY_FIELDS = Object.entries({
  id: Uint32Array,
  x: Float32Array, y: Float32Array, z: Float32Array,
  prevX: Float32Array, prevY: Float32Array, prevZ: Float32Array,
  vx: Float32Array, vz: Float32Array, yaw: Float32Array, speed: Float32Array, scale: Float32Array,
  targetX: Float32Array, targetY: Float32Array, targetZ: Float32Array,
  targetId: Uint32Array, soundId: Uint32Array,
  stateSinceTick: Uint32Array, stateUntilTick: Uint32Array, nextSenseTick: Uint32Array, clipSinceTick: Uint32Array,
  phase: Float32Array, hitFlash: Float32Array, hp: Float32Array, maxHp: Float32Array,
  zoneId: Uint16Array, clusterId: Uint16Array,
  roleIdx: Uint8Array, state: Uint8Array, flags: Uint8Array, simStride: Uint8Array, clipCode: Uint8Array,
});
const ZONE_COUNTER_FIELDS = ['zoneInitialCounts', 'zoneAliveCounts', 'zoneDeadCounts'];
const STATE_VIEW_KEYS = [...ENTITY_FIELDS.map(([key]) => key), ...ZONE_COUNTER_FIELDS];
const ENTITY_STRIDE = ENTITY_FIELDS.reduce((sum, [, Type]) => sum + Type.BYTES_PER_ELEMENT, 0);
const DEFAULT_HP = ZOMBIE_TARGET_BASE_STATS.zombieHp * GLOBAL_BALANCE_SCALES.hpScale;
// 三区计数共 18 字节，首个实体视图从下一个 4 字节边界开始。
const ENTITY_OFFSET = 20;

function allocateEntityBuffer(capacity) {
  integerInRange(capacity, 1, MAX_ZOMBIES, 'capacity');
  const buffer = new ArrayBuffer(ENTITY_OFFSET + capacity * ENTITY_STRIDE);
  const entities = {
    contractVersion: HORDE_CONTRACT_VERSION,
    capacity, count: 0, aliveCount: 0, dyingCount: 0, tick: 0, simTimeSec: 0, defaultHp: DEFAULT_HP,
    zoneInitialCounts: new Uint16Array(buffer, 0, ZONE_COUNT),
    zoneAliveCounts: new Uint16Array(buffer, ZONE_COUNT * 2, ZONE_COUNT),
    zoneDeadCounts: new Uint16Array(buffer, ZONE_COUNT * 4, ZONE_COUNT),
  };
  let offset = ENTITY_OFFSET;
  for (const [key, Type] of ENTITY_FIELDS) {
    entities[key] = new Type(buffer, offset, capacity);
    offset += capacity * Type.BYTES_PER_ELEMENT;
  }
  return entities;
}

export function createHordeState(config = DEFAULT_HORDE_CONFIG) {
  const state = allocateEntityBuffer(config.capacity);
  state.scale.fill(1);
  state.simStride.fill(1);
  state.hp.fill(state.defaultHp);
  state.maxHp.fill(state.defaultHp);
  return state;
}

export function createHordeClusterBuffer(maxClusters = MAX_CLUSTERS) {
  integerInRange(maxClusters, 1, MAX_CLUSTERS, 'maxClusters');
  return {
    maxClusters, clusterCount: 0,
    id: new Uint16Array(maxClusters), zoneId: new Uint16Array(maxClusters),
    centerX: new Float32Array(maxClusters), centerZ: new Float32Array(maxClusters),
    radiusM: new Float32Array(maxClusters), headingYaw: new Float32Array(maxClusters),
    aliveCount: new Uint16Array(maxClusters), dominantRoleIdx: new Uint8Array(maxClusters),
    flags: new Uint8Array(maxClusters), representedCount: new Uint16Array(maxClusters),
  };
}

export function createHordeSnapshotBuffer(capacity = MAX_ZOMBIES) {
  return allocateEntityBuffer(capacity);
}

function checkSnapshotView(view, Type, length, sourceBuffer, packedBuffer, field) {
  if (!(view instanceof Type)) throw new TypeError(`out.${field} 的类型不符合契约`);
  if (view.buffer === sourceBuffer || view.buffer === packedBuffer) {
    throw new TypeError(`out.${field} 与内部状态共享缓冲`);
  }
  if (view.length < length) throw new RangeError(`out.${field} 容量不足`);
}

function checkZoneCounterViews(state, out, packedBuffer) {
  for (let i = 0; i < ZONE_COUNTER_FIELDS.length; i++) {
    const key = ZONE_COUNTER_FIELDS[i];
    const source = state[key];
    if (source?.length !== ZONE_COUNT) throw new RangeError(`state.${key} 长度必须等于 ${ZONE_COUNT}`);
    checkSnapshotView(out[key], Uint16Array, ZONE_COUNT, source.buffer, packedBuffer, key);
  }
}

// 如果生产者替换了某个视图，同时防止它与其他输出字段形成跨字段别名。
function checkSplitBufferAliases(state, out, packedBuffer, firstOutField) {
  for (let i = 0; i < STATE_VIEW_KEYS.length; i++) {
    const buffer = state[STATE_VIEW_KEYS[i]]?.buffer;
    if (buffer === undefined || buffer === packedBuffer) continue;
    for (let j = firstOutField; j < STATE_VIEW_KEYS.length; j++) {
      const key = STATE_VIEW_KEYS[j];
      if (out[key].buffer === buffer) throw new TypeError(`out.${key} 与内部状态共享缓冲`);
    }
  }
}

function copyHordeMetrics(state, out) {
  out.contractVersion = state.contractVersion;
  out.count = state.count;
  out.aliveCount = state.aliveCount;
  out.dyingCount = state.dyingCount;
  out.tick = state.tick;
  out.simTimeSec = state.simTimeSec;
  out.defaultHp = state.defaultHp;
  out.zoneInitialCounts.set(state.zoneInitialCounts);
  out.zoneAliveCounts.set(state.zoneAliveCounts);
  out.zoneDeadCounts.set(state.zoneDeadCounts);
  return out;
}

/** out 需预分配三个长度至少为 3 的 Uint16Array 区域计数，快照缓冲也可直接复用。 */
export function readHordeMetrics(state, out) {
  if (!out || out === state) throw new TypeError('out 必须是独立的统计缓冲');
  const packedBuffer = state.id.buffer;
  checkZoneCounterViews(state, out, packedBuffer);
  checkSplitBufferAliases(state, out, packedBuffer, ENTITY_FIELDS.length);
  return copyHordeMetrics(state, out);
}

/** 写入 [0, count) 的有效槽位。capacity 是调用方缓冲的容量，尾部保留原值。 */
export function readHordeSnapshot(state, out) {
  if (!out || out === state) throw new TypeError('out 必须是独立的快照缓冲');
  const count = state.count;
  integerInRange(count, 0, state.capacity, 'state.count');
  const packedBuffer = state.id.buffer;
  for (let f = 0; f < ENTITY_FIELDS.length; f++) {
    const field = ENTITY_FIELDS[f];
    const key = field[0];
    checkSnapshotView(out[key], field[1], count, state[key].buffer, packedBuffer, key);
  }
  checkZoneCounterViews(state, out, packedBuffer);
  checkSplitBufferAliases(state, out, packedBuffer, 0);
  copyHordeMetrics(state, out);
  for (let f = 0; f < ENTITY_FIELDS.length; f++) {
    const key = ENTITY_FIELDS[f][0];
    const source = state[key];
    const destination = out[key];
    if (count === source.length) destination.set(source);
    else for (let i = 0; i < count; i++) destination[i] = source[i];
  }
  return out;
}

const ROLE_COUNT = HORDE_ROLE_IDS.length;
const {CULLED, NEAR_LOD1, NEAR_LOD2, FAR_IMPOSTOR} = HORDE_LOD;
const ACTIVE = HORDE_ENTITY_FLAGS.ACTIVE;
const NEAR_STICKINESS_SQUARED = 0.85 ** 2;

/** 每条渲染时间线独占 scratch。重新装载战场或重置时间线时重新创建。 */
export function createLodScratch(capacity) {
  integerInRange(capacity, 1, MAX_ZOMBIES, 'capacity');
  return {
    capacity, fullFarActive: false, lod1SpanActive: false, previousCount: 0,
    previousLod1RoleMask: 0, lastTimeSec: -Infinity,
    previousId: new Uint32Array(capacity), previousTier: new Uint8Array(capacity),
    tierSinceSec: new Float64Array(capacity),
    distanceSquared: new Float64Array(capacity), sortDistance: new Float64Array(capacity),
    candidates: new Uint16Array(capacity), sortBuffer: new Uint16Array(capacity),
    roleDistanceSquared: new Float64Array(ROLE_COUNT),
  };
}

/** 只排序超预算的候选，按有效距离、稳定 ID、槽位依次破平。 */
function sortNearCandidates(scratch, count, id) {
  const {candidates, sortBuffer, sortDistance} = scratch;
  let source = candidates;
  let destination = sortBuffer;
  for (let width = 1; width < count; width *= 2) {
    for (let start = 0; start < count; start += width * 2) {
      const middle = Math.min(start + width, count);
      const end = Math.min(middle + width, count);
      let left = start;
      let right = middle;
      let index = start;
      while (left < middle && right < end) {
        const a = source[left];
        const b = source[right];
        const aDistance = sortDistance[a];
        const bDistance = sortDistance[b];
        if (aDistance < bDistance || (aDistance === bDistance && (id[a] < id[b] || (id[a] === id[b] && a < b)))) {
          destination[index++] = a;
          left++;
        } else {
          destination[index++] = b;
          right++;
        }
      }
      while (left < middle) destination[index++] = source[left++];
      while (right < end) destination[index++] = source[right++];
    }
    const swap = source;
    source = destination;
    destination = swap;
  }
  return source;
}

function isNear(tier) {
  return tier === NEAR_LOD1 || tier === NEAR_LOD2;
}

function squaredDistance(x, z, focusX, focusZ) {
  const dx = x - focusX;
  const dz = z - focusZ;
  return dx * dx + dz * dz;
}

function writeLodCounts(out, visible, culled, lod1, lod2, impostors, roleMask) {
  out.visibleAuthoritativeCount = visible;
  out.nearLod1Count = lod1;
  out.nearLod2Count = lod2;
  out.farImpostorCount = impostors;
  out.farClusterMemberCount = 0;
  out.culledCount = culled;
  out.activeLod1RoleMask = roleMask;
  out.conservationOk = lod1 + lod2 + impostors + out.farClusterMemberCount === visible;
  return out;
}

/**
 * input: { count, id, x, z, roleIdx, flags, visibleMask, span, focusX, focusZ, timeSec }。
 * 所有数组按 SoA 槽位对齐，timeSec 为单调不减的秒值。测试或重开场景请重置 scratch。
 * out.lodTier 是独立、预分配的 Uint8Array，写入前 count 槽。其余输出为原位更新的统计标量。
 * ACTIVE 槽可包含死亡动画。不可见与全远模式立即生效，近距配额可立即淘汰候选。
 * 最短驻留只约束个体近远转换。角色按最近的合格成员排序，等距按角色下标破平。
 * 每个入选角色的全部近个体统一为 LOD1，同一角色在近景只占一个批次。
 * FAR_CLUSTER 供下游聚合表示保留，本函数为每个可见远个体输出 FAR_IMPOSTOR。
 */
export function assignHordeLodTiers(config, input, out, scratch) {
  const {lod} = config;
  const {count, id, x, z, roleIdx, flags, visibleMask, span, focusX, focusZ, timeSec} = input;
  const tiers = out.lodTier;
  integerInRange(count, 0, Math.min(config.capacity, scratch.capacity), 'input.count');
  positive(span, 'input.span');
  finite(focusX, 'input.focusX');
  finite(focusZ, 'input.focusZ');
  finite(timeSec, 'input.timeSec');
  if (timeSec < scratch.lastTimeSec) throw new RangeError('input.timeSec 不得回跳');
  if (!(tiers instanceof Uint8Array)) throw new TypeError('out.lodTier 必须是 Uint8Array');
  if (Math.min(tiers.length, id.length, x.length, z.length, roleIdx.length, flags.length, visibleMask.length) < count) {
    throw new RangeError('LOD 输入或输出缓冲容量不足');
  }

  const wasFullFar = scratch.fullFarActive;
  const fullFar = span >= lod.farSpanEnter || (wasFullFar && span > lod.farSpanExit);
  // 完整检查有效槽位，通过后再写入输出和跨帧状态。全远模式也遵守同一输入约定。
  for (let i = 0; i < count; i++) {
    if (visibleMask[i] === 0 || !(flags[i] & ACTIVE)) continue;
    const px = x[i];
    const pz = z[i];
    const role = roleIdx[i];
    if (!Number.isFinite(px) || !Number.isFinite(pz)) throw new RangeError('有效槽位的 x/z 必须为有限数值');
    if (!Number.isInteger(role) || role < 0 || role >= ROLE_COUNT) throw new RangeError('有效槽位的 roleIdx 越界');
    if (!fullFar && !Number.isFinite(squaredDistance(px, pz, focusX, focusZ))) {
      throw new RangeError('有效槽位到焦心的距离必须为有限数值');
    }
  }

  scratch.lastTimeSec = timeSec;
  scratch.fullFarActive = fullFar;
  if (span <= lod.lod1SpanEnter) scratch.lod1SpanActive = true;
  else if (span >= lod.lod1SpanExit) scratch.lod1SpanActive = false;
  if (fullFar || wasFullFar || !scratch.lod1SpanActive) scratch.previousLod1RoleMask = 0;

  const {previousId, previousTier, tierSinceSec, distanceSquared, sortDistance, candidates, roleDistanceSquared} = scratch;
  let culled = 0;
  if (fullFar) {
    // 退出全远模式后以当前焦距重新进入径向分级。
    previousTier.fill(CULLED, 0, scratch.previousCount);
    scratch.previousCount = 0;
    for (let i = 0; i < count; i++) {
      if (visibleMask[i] === 0 || !(flags[i] & ACTIVE)) {
        tiers[i] = CULLED;
        culled++;
      } else tiers[i] = FAR_IMPOSTOR;
    }
    return writeLodCounts(out, count - culled, culled, 0, 0, count - culled, 0);
  }

  previousTier.fill(CULLED, count, scratch.previousCount);
  scratch.previousCount = count;
  const nearIn = Math.min(lod.nearRadiusMax, span * lod.nearSpanFactor);
  const nearInSquared = nearIn ** 2;
  const nearOutSquared = (nearIn * lod.nearRadiusExitFactor) ** 2;
  let candidateCount = 0;
  for (let i = 0; i < count; i++) {
    if (visibleMask[i] === 0 || !(flags[i] & ACTIVE)) {
      tiers[i] = CULLED;
      previousTier[i] = CULLED;
      culled++;
      continue;
    }
    if (previousId[i] !== id[i]) previousTier[i] = CULLED;
    const previous = previousTier[i];
    const wasNear = isNear(previous);
    const dwell = previous !== CULLED && timeSec < tierSinceSec[i] + lod.minDwellSec;
    const d2 = squaredDistance(x[i], z[i], focusX, focusZ);
    const near = dwell ? wasNear : d2 <= (wasNear ? nearOutSquared : nearInSquared);
    tiers[i] = near ? NEAR_LOD2 : FAR_IMPOSTOR;
    if (near) {
      distanceSquared[i] = d2;
      sortDistance[i] = wasNear ? d2 * NEAR_STICKINESS_SQUARED : d2;
      candidates[candidateCount++] = i;
    }
  }

  let retained = candidates;
  const nearCount = Math.min(candidateCount, lod.nearBudget);
  if (candidateCount > nearCount) {
    if (nearCount > 0) retained = sortNearCandidates(scratch, candidateCount, id);
    for (let j = nearCount; j < candidateCount; j++) tiers[retained[j]] = FAR_IMPOSTOR;
  }

  let roleMask = 0;
  if (scratch.lod1SpanActive && nearCount > 0 && lod.detailRoleLimit > 0) {
    const enterSquared = lod.lod1RadiusEnter ** 2;
    const exitSquared = lod.lod1RadiusExit ** 2;
    roleDistanceSquared.fill(Infinity);
    for (let j = 0; j < nearCount; j++) {
      const i = retained[j];
      const d2 = distanceSquared[i];
      const role = roleIdx[i];
      const wasRoleLod1 = (scratch.previousLod1RoleMask & (1 << role)) !== 0;
      const radiusSquared = wasRoleLod1 ? exitSquared : enterSquared;
      if (d2 <= radiusSquared && d2 < roleDistanceSquared[role]) roleDistanceSquared[role] = d2;
    }
    for (let j = 0; j < lod.detailRoleLimit; j++) {
      let closest = -1;
      let distance = Infinity;
      for (let role = 0; role < ROLE_COUNT; role++) {
        if (roleDistanceSquared[role] < distance) {
          distance = roleDistanceSquared[role];
          closest = role;
        }
      }
      if (closest === -1) break;
      roleMask |= 1 << closest;
      roleDistanceSquared[closest] = Infinity;
    }
    for (let j = 0; j < nearCount; j++) {
      const i = retained[j];
      if (roleMask & (1 << roleIdx[i])) tiers[i] = NEAR_LOD1;
    }
  }

  let lod1 = 0;
  let lod2 = 0;
  let impostors = 0;
  for (let i = 0; i < count; i++) {
    const tier = tiers[i];
    if (tier === CULLED) continue;
    const previous = previousTier[i];
    if (previous === CULLED || isNear(tier) !== isNear(previous)) tierSinceSec[i] = timeSec;
    previousTier[i] = tier;
    previousId[i] = id[i];
    if (tier === NEAR_LOD1) lod1++;
    else if (tier === NEAR_LOD2) lod2++;
    else if (tier === FAR_IMPOSTOR) impostors++;
  }
  scratch.previousLod1RoleMask = roleMask;
  return writeLodCounts(out, count - culled, culled, lod1, lod2, impostors, roleMask);
}
