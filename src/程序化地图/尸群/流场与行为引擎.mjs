import {
  FIXED_DT, MAX_CLUSTERS, HORDE_ROLE_TABLE, HORDE_STATES, HORDE_CLIPS, HORDE_ENTITY_FLAGS,
  HORDE_SENSING_RULES, HORDE_TERRAIN_RULES, createHordeState, createHordeClusterBuffer, pickDefaultHordeRoleIdx,
  resolveRoleClipCode, validateHordeConfig,
} from './尸群契约.mjs';
import {deriveHordeCombatRules, deriveZombieTargetStats} from '../数值基底与倍率规范.mjs';
import {
  EPS, RADIUS_BANDS, HEIGHT_BANDS, ObbIndex, Navigation,
} from './寻路与流场网格.mjs';

const {ROAM, INVESTIGATE_SOUND, CHASE, SEARCH, RETURN_ZONE, DEAD} = HORDE_STATES;
const {IDLE, MOVE, MOVE_FAST, ATTACK, DEATH} = HORDE_CLIPS;
const {ALIVE, ACTIVE, IN_COVER, DYING, AGGRO} = HORDE_ENTITY_FLAGS;
const ROLE_COUNT = HORDE_ROLE_TABLE.length;
const MAX_SOUNDS = 64;
const MAX_TARGETS = 1024;
const TARGET_LOOKUP_MASK = MAX_TARGETS * 2 - 1;
const SEARCH_TICKS = 180;
const {melee: DEFAULT_MELEE, corpses: {ttlTicks: DEATH_TICKS}} = deriveHordeCombatRules(FIXED_DT);
const {zombieHp: DEFAULT_ZOMBIE_HP} = deriveZombieTargetStats();
const VISION_FRONT_M = HORDE_SENSING_RULES.visionFrontM;
const VISION_SIDE_M = HORDE_SENSING_RULES.visionSideM;
const VISION_BACK_M = HORDE_SENSING_RULES.visionBackM;
const VISION_RETAIN_M = HORDE_SENSING_RULES.visionRetainM;
const VISION_FRONT_SQ = VISION_FRONT_M ** 2;
const VISION_SIDE_SQ = VISION_SIDE_M ** 2;
const VISION_BACK_SQ = VISION_BACK_M ** 2;
const VISION_RETAIN_SQ = VISION_RETAIN_M ** 2;
const VISION_FRONT_COS = HORDE_SENSING_RULES.visionFrontCos;
const VISION_SIDE_COS = HORDE_SENSING_RULES.visionSideCos;
const HELD_HYSTERESIS_M = HORDE_SENSING_RULES.heldHysteresisM;
const FIRE_THREAT_BONUS_M = HORDE_SENSING_RULES.fireThreatBonusM;
const DECOY_BREAK_MIN_DIST_SQ = HORDE_SENSING_RULES.decoyBreakMinDistM ** 2;
const DECOY_BREAK_TARGET_SEP_SQ = HORDE_SENSING_RULES.decoyBreakTargetSepM ** 2;
const DECOY_BREAK_MIN_SCORE = HORDE_SENSING_RULES.decoyBreakMinScore;
const DECOY_FOCUS_TICKS = HORDE_SENSING_RULES.decoyFocusTicks;
const DECOY_FOCUS_INTERCEPT_SQ = HORDE_SENSING_RULES.decoyFocusInterceptM ** 2;
const MAX_CHAIN_WAKE_HOPS = HORDE_SENSING_RULES.maxChainWakeHops;
const CHAIN_WAKE_RADII_SQ = Object.freeze([12.0 ** 2, 10.5 ** 2, 9.0 ** 2]);
const SOUND_LOUDNESS_BY_PRIORITY = Object.freeze([0, 1.0, 1.75, 2.90, 5.80]);
const SOUND_PRIORITY_EDGE_NORM = HORDE_SENSING_RULES.soundPriorityEdgeNorm;
const VEH_SIZE_START_SPAN = HORDE_SENSING_RULES.vehicleSizeStartSpanM;
const VEH_SIZE_FULL_SPAN = HORDE_SENSING_RULES.vehicleSizeFullSpanM;
const VEH_SIZE_SPAN_INV = 1 / Math.max(0.1, VEH_SIZE_FULL_SPAN - VEH_SIZE_START_SPAN);
const VEH_VISION_FRONT_BONUS_M = HORDE_SENSING_RULES.vehicleVisionFrontBonusM;
const VEH_VISION_SIDE_BONUS_M = HORDE_SENSING_RULES.vehicleVisionSideBonusM;
const VEH_VISION_BACK_BONUS_M = HORDE_SENSING_RULES.vehicleVisionBackBonusM;
const VEH_VISION_RETAIN_BONUS_M = HORDE_SENSING_RULES.vehicleVisionRetainBonusM;
const CORNER_MIN_SPEED = HORDE_SENSING_RULES.cornerPursuitMinSpeedMps;
const CORNER_MIN_M = HORDE_SENSING_RULES.cornerPursuitMinM;
const CORNER_MAX_M = HORDE_SENSING_RULES.cornerPursuitMaxM;
const HASH_SIZE = 32768;
const HASH_MASK = HASH_SIZE - 1;
const NEIGHBOR_M = 1.0;
const DENSITY_CELL_M = 2.0;
const DENSITY_SOFT_CAP = 4; // 2m×2m=4m² 内 0.86m 直径丧尸舒适上限约 4~5 只
const MIN_BODY_SEPARATION_M = 0.86;
const SPAWN_MIN_SPACING_M = 0.86;
const MAX_PBD_PUSH_PER_TICK = 0.28;
const FLUID_MODE_THRESHOLD = 1600;
const REST_SHIFT_MIN_TICKS = 540; // ~18s
const REST_SHIFT_SPAN_TICKS = 360; // 18s ~ 30s
const PRESET_COUNTS = Object.freeze({
  stress_500: 500,
  stress_1000: 1000,
  stress_1500: 1500,
  stress_2500: 2500,
  stress_3000: 3000,
  stress_5000: 5000,
  stress_8000: 8000,
  stress_15000: 15000,
  stress_20000: 20000,
});
const SPEED = HORDE_ROLE_TABLE.map(({family}) =>
  family === 'runner' ? 4.2 : family === 'fatty' || family === 'armouredZombie' ? 2.3 : 3.2);
const IS_RUNNER = Uint8Array.from(HORDE_ROLE_TABLE, ({family}) => (family === 'runner' ? 1 : 0));
const SPEED_VARIATION_MIN = 0.85;
const SPEED_VARIATION_SPAN = 0.30; // [0.85, 1.15]，期望均值 1.00
const ACCEL_RAMP_TICKS = 12;       // 0.40s 起跑柔和加速
const SURROUND_RANGE_M = 14.0;
const SURROUND_RANGE_SQ = SURROUND_RANGE_M * SURROUND_RANGE_M;
const LEAD_MIN_TARGET_SPEED_SQ = 1.8 ** 2;
const LEAD_MIN_DIST_SQ = 3.5 ** 2;
const LEAD_MAX_DIST_SQ = 42.0 ** 2;

const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
const square = value => value * value;
const inBounds = (b, x, z) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
const coordinate = (value, index, key) => value?.[key] ?? value?.[index];
const positive = (value, fallback) => Number.isFinite(value) && value > 0 ? value : fallback;

function createSupport(environment) {
  if (!environment.sampleSupport) {
    const flat = () => 0;
    flat.normalY = 1;
    flat.waterDepth = 0;
    flat.role = 1;
    flat.lastBlockedReason = 0;
    return flat;
  }
  const out = {y: 0, role: 0, normalY: 1, waterDepth: 0};
  const query = (x, z, referenceY) => {
    out.y = NaN;
    out.role = 0;
    out.normalY = 1;
    out.waterDepth = 0;
    const ok = environment.sampleSupport(x, z, referenceY, out);
    const ny = Number.isFinite(out.normalY) ? out.normalY : 1;
    const wd = Number.isFinite(out.waterDepth) ? out.waterDepth : 0;
    const role = out.role;
    query.normalY = ny;
    query.waterDepth = wd;
    query.role = role;
    if (!ok || !Number.isFinite(out.y)) {
      query.lastBlockedReason = 3;
      return NaN;
    }
    if (wd > HORDE_TERRAIN_RULES.deepWaterBlockM || role === 5 || role === 'water') {
      query.lastBlockedReason = 1;
      return NaN;
    }
    if (ny < HORDE_TERRAIN_RULES.slopeMinNormalY) {
      query.lastBlockedReason = 2;
      return NaN;
    }
    if (role === 4 || role === 'building' || role === 'roof') {
      query.lastBlockedReason = 3;
      return NaN;
    }
    query.lastBlockedReason = 0;
    return out.y;
  };
  query.normalY = 1;
  query.waterDepth = 0;
  query.role = 1;
  query.lastBlockedReason = 0;
  return query;
}

function numericId(value) {
  if (Number.isInteger(value) && value > 0 && value <= 0xffffffff) return value;
  if (typeof value !== 'string' || !value) return 0;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0) || 1;
}

function earlierId(a, b) {
  if (typeof a === typeof b) return a < b;
  return typeof a === 'number';
}

function airTarget(kind) {
  return kind === 'air' || kind === 'airborne' || kind === 'fixed_wing' || kind === 'plane' ||
    kind === 'helicopter' || kind === 'heli' || kind === 'uav' || kind === 'rotary_wing' || kind === 'rotorcraft';
}

function inactiveTarget(status) {
  return status === 'evacuated' || status === 'evacuating' || status === 'destroyed' || status === 'dead';
}

function supportsStep(newY, oldY) {
  return Math.abs(newY - oldY) <= 0.35;
}

function hashCell(x, z) {
  return (Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) & HASH_MASK;
}

/** 权威规则仅消费世界坐标与环境查询，输出与渲染分级无关。 */
export function createHordeEngine({state, clusters, config, environment = {}} = {}) {
  const cfg = config ?? validateHordeConfig();
  state ??= createHordeState(cfg);
  clusters ??= createHordeClusterBuffer(MAX_CLUSTERS);
  const {capacity, id, x, y, z, prevX, prevY, prevZ, vx, vz, yaw, speed, scale,
    targetX, targetY, targetZ, targetId, soundId, stateSinceTick, stateUntilTick, nextSenseTick, clipSinceTick,
    phase, hitFlash, hp, maxHp, zoneId, clusterId, roleIdx, state: behavior, flags, simStride, clipCode} = state;
  const {bounds, zones, soundProfiles} = cfg;
  const clusterLimit = Math.min(cfg.maxClusters, clusters.maxClusters);
  const support = createSupport(environment);
  const hasTerrain = Boolean(environment.sampleSupport);
  function computeTerrainCellCost() {
    let cost = 0;
    const ny = support.normalY;
    if (ny < HORDE_TERRAIN_RULES.slopeCostStartNormalY) {
      const st = clamp(
        (HORDE_TERRAIN_RULES.slopeCostStartNormalY - ny) /
        (HORDE_TERRAIN_RULES.slopeCostStartNormalY - HORDE_TERRAIN_RULES.slopeMinNormalY),
        0, 1,
      );
      cost += Math.round(st * HORDE_TERRAIN_RULES.slopeFlowCostMax);
    }
    const wd = support.waterDepth;
    if (wd > HORDE_TERRAIN_RULES.shallowWaterStartM) {
      const wt = clamp(
        (wd - HORDE_TERRAIN_RULES.shallowWaterStartM) /
        (HORDE_TERRAIN_RULES.deepWaterBlockM - HORDE_TERRAIN_RULES.shallowWaterStartM),
        0, 1,
      );
      cost += Math.round(
        HORDE_TERRAIN_RULES.shallowWaterFlowCostBase + wt * HORDE_TERRAIN_RULES.shallowWaterFlowCostSpan,
      );
    }
    return cost;
  }
  const obbs = new ObbIndex(bounds, environment.getObbsInBounds?.bind(environment));
  const navigation = new Navigation(
    obbs, zones, support, hasTerrain,
    hasTerrain ? computeTerrainCellCost : null,
    HORDE_TERRAIN_RULES.shoreBufferFlowCost,
  );
  // SCAV-80：零额外查询槽级地形缓存与重/中型弹坑泥泞减速区（零每步堆分配）
  const slotNormalY = new Float32Array(capacity).fill(1);
  const slotWaterDepth = new Float32Array(capacity);
  const slotSlopeGrad = new Float32Array(capacity);
  const MAX_MUD_CRATERS = HORDE_TERRAIN_RULES.craterMaxZones;
  const mudCraterData = new Float32Array(MAX_MUD_CRATERS * 5);
  let mudCraterCount = 0;
  let mudCraterVersion = -1;
  let mudMinX = Infinity, mudMaxX = -Infinity, mudMinZ = Infinity, mudMaxZ = -Infinity;
  const radii = new Float32Array(capacity), bodyRadii = new Float32Array(capacity), heights = new Float32Array(capacity), bands = new Uint8Array(capacity);
  let maxBodyRadius = 0.48;
  const bodyScale = new Float32Array(capacity), bodyRole = new Uint8Array(capacity);
  const homeX = new Float32Array(capacity), homeY = new Float32Array(capacity), homeZ = new Float32Array(capacity);
  const homeGroup = new Uint16Array(capacity), initializedId = new Uint32Array(capacity);
  const waypointX = new Float32Array(capacity), waypointZ = new Float32Array(capacity);
  const goalX = new Float32Array(capacity), goalZ = new Float32Array(capacity);
  const planTick = new Uint32Array(capacity);
  const planType = new Int8Array(capacity), detour = new Uint8Array(capacity);
  const navWaitTicks = new Uint8Array(capacity);
  const turnSide = new Int8Array(capacity), lockUntil = new Uint32Array(capacity);
  const crowdX = new Float32Array(capacity), crowdZ = new Float32Array(capacity);
  const sepX = new Float32Array(capacity), sepZ = new Float32Array(capacity);
  const alignX = new Float32Array(capacity), alignZ = new Float32Array(capacity);
  const settleTicks = new Uint8Array(capacity);
  const stuckTicks = new Uint8Array(capacity);
  const soundGoalSrcX = new Float32Array(capacity).fill(NaN);
  const soundGoalSrcZ = new Float32Array(capacity).fill(NaN);
  const crowdMembers = new Uint8Array(capacity);
  const occupantX = new Int32Array(capacity), occupantZ = new Int32Array(capacity);
  const head = new Int32Array(HASH_SIZE), next = new Int32Array(capacity);
  const cellCount = new Uint16Array(HASH_SIZE);
  const cellRoamCount = new Uint16Array(HASH_SIZE);
  const cellCoordX = new Int32Array(HASH_SIZE), cellCoordZ = new Int32Array(HASH_SIZE);
  const cellGen = new Uint32Array(HASH_SIZE);
  // SCAV-63：2.0m 不可压缩连续介质粗密度场与 O(1) 代次时间戳（避免每步清零 32K 桶数组）
  const densityCount = new Uint16Array(HASH_SIZE);
  const densityRoamCount = new Uint16Array(HASH_SIZE);
  const densityCoordX = new Int32Array(HASH_SIZE), densityCoordZ = new Int32Array(HASH_SIZE);
  const densityGen = new Uint32Array(HASH_SIZE);
  let gridGen = 0;
  let crowdBuiltTick = -1;
  const pbdMovedMask = new Uint8Array(capacity);
  const pbdActiveGen = new Uint32Array(capacity);
  let pbdPassSeq = 0;
  let pbdHotCount = 0;
  let pbdPass1NeedCount = 0;
  const pbdHotList = new Int32Array(capacity);
  const pbdPass1List = new Int32Array(capacity);
  const pbdDx = new Float32Array(capacity);
  const pbdDz = new Float32Array(capacity);
  let totalSleepingRoam = 0;
  const wakeTick = new Uint32Array(capacity);
  const wakeGoalX = new Float32Array(capacity), wakeGoalZ = new Float32Array(capacity);
  const wakeTargetId = new Uint32Array(capacity);
  const wakeHop = new Uint8Array(capacity);
  const wakePendingHop = new Uint8Array(capacity);
  const decoyLockUntilTick = new Uint32Array(capacity);
  const lastTargetVx = new Float32Array(capacity);
  const lastTargetVz = new Float32Array(capacity);
  const targetCrowdCount = new Uint16Array(MAX_TARGETS);
  const targetThreatBonus = new Float32Array(MAX_TARGETS);
  const speedFactor = new Float32Array(capacity);
  const phaseCos = new Float32Array(capacity);
  const phaseSin = new Float32Array(capacity);
  const surroundDir = new Int8Array(capacity);
  const surroundLockTick = new Uint32Array(capacity);
  let stepGaitSin = 0, stepGaitCos = 1;
  const blastStunUntilTick = new Uint32Array(capacity);
  // 航弹波前连续麦浪冲量表（零堆分配：96m/s 波前到达延迟 + ~480ms 线性阻尼滑行，彻底取代 1 帧瞬移）
  const blastPushDelayTicks = new Uint8Array(capacity);
  const blastPushRemTicks = new Uint8Array(capacity);
  const blastPushTotalTicks = new Uint8Array(capacity);
  const blastPushVx = new Float32Array(capacity);
  const blastPushVz = new Float32Array(capacity);
  const restShiftTick = new Uint32Array(capacity);
  let idleBehaviorMode = cfg.idleBehavior || 'rest_cluster';
  const defaultSpawnLayout = cfg.spawnLayout || 'horde_clusters';
  const soundSlot = new Int16Array(capacity).fill(-1);
  const heardSerial = new Float64Array(capacity);
  const targetSlots = Array.from({length: MAX_TARGETS}, () => ({
    id: 0, key: 0, combatUnitId: 0, explicitId: false, x: 0, y: 0, z: 0, vx: 0, vz: 0,
    anchorX: 0, anchorZ: 0, posTick: -1,
    halfWidth: 0, halfLength: 0, cos: 1, sin: 0, softCap: 24, threatBonusM: 0,
    visionFrontSq: VISION_FRONT_SQ, visionSideSq: VISION_SIDE_SQ,
    visionBackSq: VISION_BACK_SQ, visionRetainSq: VISION_RETAIN_SQ,
  }));
  const targetLookup = new Int16Array(TARGET_LOOKUP_MASK + 1);
  let targetCount = 0;
  const prevTargetSlots = Array.from({length: MAX_TARGETS}, () => ({
    id: 0, x: 0, z: 0, vx: 0, vz: 0, posTick: -1,
  }));
  const prevTargetLookup = new Int16Array(TARGET_LOOKUP_MASK + 1);
  let hasPrevTargets = false;
  let targetDx = 0, targetDz = 0;
  let cornerX = 0, cornerY = 0, cornerZ = 0;
  let leadOutX = 0, leadOutY = 0, leadOutZ = 0;
  let surroundOutUx = 0, surroundOutUz = 0, surroundOutStride = 0;
  const meleeSlots = new Int32Array(capacity), meleeUnitIds = new Int32Array(capacity);
  const stepCtx = {state, tick: state.tick, fixedDt: FIXED_DT, simTimeSec: state.simTimeSec, meleeCount: 0, meleeSlots, meleeUnitIds};
  const resetCtx = {state, tick: 0};
  let combatHooks = null, meleeCount = 0;
  let meleeReachM = DEFAULT_MELEE.reachM, meleeMaxHeightDeltaM = DEFAULT_MELEE.maxHeightDeltaM;
  const soundKeys = new Array(MAX_SOUNDS);
  const soundIds = new Uint32Array(MAX_SOUNDS);
  const soundIsBlast = new Uint8Array(MAX_SOUNDS);
  const soundX = new Float64Array(MAX_SOUNDS), soundZ = new Float64Array(MAX_SOUNDS);
  const soundRadius = new Float64Array(MAX_SOUNDS), soundWeight = new Float64Array(MAX_SOUNDS);
  const soundPriority = new Float64Array(MAX_SOUNDS), soundOrder = new Float64Array(MAX_SOUNDS);
  const soundStart = new Float64Array(MAX_SOUNDS), soundEnd = new Float64Array(MAX_SOUNDS);
  const audible = new Uint8Array(MAX_SOUNDS);
  let soundCount = 0, serial = 0;
  const groupCount = new Uint16Array(clusterLimit);
  const groupX = new Float64Array(clusterLimit), groupZ = new Float64Array(clusterLimit);
  const headingX = new Float64Array(clusterLimit), headingZ = new Float64Array(clusterLimit);
  const groupRadius = new Float64Array(clusterLimit), groupBody = new Float32Array(clusterLimit);
  const groupFlags = new Uint8Array(clusterLimit), groupZone = new Uint16Array(clusterLimit);
  const groupRoles = new Uint16Array(clusterLimit * ROLE_COUNT);
  let tick = state.tick, simTime = state.simTimeSec, timeCarry = 0, lastNow = NaN, lastStepMs = 0;
  let unreachableCount = 0, seenNav = navigation.version, disposed = false;
  let randomState = 1;
  const frameStats = {stepsRun: 0, stepSeq: tick, lastStepMs: 0, alpha: 0, remainderSec: 0};
  const metricsScratch = {};

  function random() {
    randomState ^= randomState << 13;
    randomState ^= randomState >>> 17;
    randomState ^= randomState << 5;
    return (randomState >>> 0) / 0x100000000;
  }

  function locateZone(px, pz) {
    for (let j = 0; j < zones.length; j++) if (inBounds(zones[j], px, pz)) return j;
    return -1;
  }

  function updateBody(i) {
    const role = HORDE_ROLE_TABLE[roleIdx[i]];
    bodyScale[i] = scale[i];
    bodyRole[i] = roleIdx[i];
    radii[i] = role.radiusM * scale[i];
    // SCAV-63：个体人际硬碰撞圆盘半径与冻结 OBB radii 解耦（普通人形 0.43*scale → 中心最小硬间距 0.86m）
    bodyRadii[i] = Math.max(MIN_BODY_SEPARATION_M * 0.5 * scale[i], radii[i] + 0.08);
    if (bodyRadii[i] > maxBodyRadius) maxBodyRadius = bodyRadii[i];
    heights[i] = role.heightM * scale[i];
    let band = 0;
    while (band + 1 < RADIUS_BANDS.length &&
      (radii[i] > RADIUS_BANDS[band] || heights[i] > HEIGHT_BANDS[band])) band++;
    bands[i] = band;
    planTick[i] = 0;
  }

  function initializeSlot(i) {
    updateBody(i);
    homeX[i] = x[i];
    homeY[i] = y[i];
    homeZ[i] = z[i];
    const zone = zones[zoneId[i]];
    const first = Math.floor(zone.id * clusterLimit / zones.length);
    const end = Math.floor((zone.id + 1) * clusterLimit / zones.length);
    const gx = Math.floor((x[i] - zone.anchorX) / 32), gz = Math.floor((z[i] - zone.anchorZ) / 32);
    homeGroup[i] = first + hashCell(gx, gz) % Math.max(1, end - first);
    if (homeGroup[i] >= clusterLimit) homeGroup[i] = clusterLimit - 1;
    clusterId[i] = homeGroup[i];
    initializedId[i] = id[i];
    waypointX[i] = goalX[i] = x[i];
    waypointZ[i] = goalZ[i] = z[i];
    planType[i] = detour[i] = navWaitTicks[i] = 0;
    turnSide[i] = (id[i] & 1) ? 1 : -1;
    lockUntil[i] = 0;
    crowdX[i] = crowdZ[i] = 0;
    sepX[i] = sepZ[i] = 0;
    alignX[i] = alignZ[i] = 0;
    settleTicks[i] = 18;
    stuckTicks[i] = 0;
    soundGoalSrcX[i] = NaN;
    soundGoalSrcZ[i] = NaN;
    wakeTick[i] = 0;
    wakeTargetId[i] = 0;
    wakeGoalX[i] = x[i];
    wakeGoalZ[i] = z[i];
    wakeHop[i] = 0;
    wakePendingHop[i] = 0;
    decoyLockUntilTick[i] = 0;
    lastTargetVx[i] = 0;
    lastTargetVz[i] = 0;
    const hSpeed = ((Math.imul(id[i], 2654435761) >>> 0) % 1000) / 1000;
    speedFactor[i] = SPEED_VARIATION_MIN + hSpeed * SPEED_VARIATION_SPAN;
    const pRad = phase[i] * 6.283185307179586;
    phaseCos[i] = Math.cos(pRad);
    phaseSin[i] = Math.sin(pRad);
    surroundDir[i] = 0;
    surroundLockTick[i] = 0;
    blastStunUntilTick[i] = 0;
    blastPushDelayTicks[i] = 0;
    blastPushRemTicks[i] = 0;
    blastPushTotalTicks[i] = 0;
    blastPushVx[i] = 0;
    blastPushVz[i] = 0;
    restShiftTick[i] = tick + REST_SHIFT_MIN_TICKS + ((id[i] * 53) % REST_SHIFT_SPAN_TICKS);
    soundSlot[i] = -1;
    heardSerial[i] = 0;
    if (hasTerrain) {
      const sy = support(x[i], z[i], y[i]);
      slotNormalY[i] = Number.isFinite(sy) ? support.normalY : 1;
      slotWaterDepth[i] = Number.isFinite(sy) ? support.waterDepth : 0;
    } else {
      slotNormalY[i] = 1;
      slotWaterDepth[i] = 0;
    }
    slotSlopeGrad[i] = 0;
  }

  function gaussianPair() {
    const u1 = Math.max(1e-6, random());
    const u2 = random();
    const r = Math.min(2.4, Math.sqrt(-2 * Math.log(u1)));
    const a = u2 * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r];
  }

  function buildClusterCores(baseX, baseZ, maxRadius, zoneCount) {
    const coreScale = Math.max(8, maxRadius);
    const corePop = Math.max(12, zoneCount * 0.28);
    const midPop = Math.max(8, zoneCount * 0.09);
    const coreSigmaMax = Math.min(Math.max(16, Math.sqrt(corePop) * 0.68), coreScale * 0.42);
    const midSigmaMax = Math.min(Math.max(11, Math.sqrt(midPop) * 0.72), coreScale * 0.32);
    const coreSigma = clamp(Math.sqrt(corePop) * 0.56, 4.4, Math.max(4.4, coreSigmaMax));
    const midSigma = clamp(Math.sqrt(midPop) * 0.62, 3.4, Math.max(3.4, midSigmaMax));
    const ring1 = Math.min(coreScale * 0.30, zoneCount > 8000 ? 52 : (zoneCount > 2500 ? 36 : 22));
    const ring2 = Math.min(coreScale * 0.66, zoneCount > 8000 ? 118 : (zoneCount > 2500 ? 78 : 52));
    const baseAngle = random() * Math.PI * 2;
    return [
      {x: baseX + Math.cos(baseAngle) * ring1 * 0.45, z: baseZ + Math.sin(baseAngle) * ring1 * 0.45, sigma: coreSigma},
      {x: baseX + Math.cos(baseAngle + 2.6) * ring1, z: baseZ + Math.sin(baseAngle + 2.6) * ring1, sigma: coreSigma * 0.92},
      {x: baseX + Math.cos(baseAngle + 0.85) * ring2, z: baseZ + Math.sin(baseAngle + 0.85) * ring2, sigma: midSigma},
      {x: baseX + Math.cos(baseAngle + 2.15) * ring2 * 0.92, z: baseZ + Math.sin(baseAngle + 2.15) * ring2 * 0.92, sigma: midSigma},
      {x: baseX + Math.cos(baseAngle + 3.85) * ring2, z: baseZ + Math.sin(baseAngle + 3.85) * ring2, sigma: midSigma},
      {x: baseX + Math.cos(baseAngle + 5.15) * ring2 * 0.88, z: baseZ + Math.sin(baseAngle + 5.15) * ring2 * 0.88, sigma: midSigma},
    ];
  }

  function initPreset(options = {}) {
    if (disposed) return;
    const {
      preset = 'airbase_default',
      count,
      seed = 0x53ca0733,
      focusCenter,
      rolePool = null,
      spawnLayout = defaultSpawnLayout,
    } = options;
    const isKnownPreset = preset === 'airbase_default' || Object.hasOwn(PRESET_COUNTS, preset);
    if (!isKnownPreset) {
      throw new RangeError('未知尸群预置');
    }
    const desired = count ?? (preset === 'airbase_default' ? cfg.population : PRESET_COUNTS[preset]);
    if (!Number.isInteger(desired) || desired < 0 || desired > Math.min(capacity, cfg.capacity)) {
      throw new RangeError('尸群预置数量超出容量');
    }
    const fx = focusCenter?.x ?? focusCenter?.[0];
    const fz = focusCenter?.z ?? focusCenter?.[focusCenter?.length === 3 ? 2 : 1];
    if (focusCenter && !inBounds(bounds, fx, fz)) throw new RangeError('压力焦点须位于战场内');
    const focusY = focusCenter?.y ?? (focusCenter?.length === 3 ? focusCenter[1] : undefined);
    const focusRadius = positive(focusCenter?.radiusM, 56);
    const quotas = new Uint16Array(zones.length);
    const fractions = new Float64Array(zones.length);
    let assigned = 0;
    for (let j = 0; j < zones.length; j++) {
      const amount = desired * (cfg.population ? zones[j].quota / cfg.population : 1 / zones.length);
      quotas[j] = Math.floor(amount);
      fractions[j] = amount - quotas[j];
      assigned += quotas[j];
    }
    while (assigned < desired) {
      let best = 0;
      for (let j = 1; j < zones.length; j++) if (fractions[j] > fractions[best]) best = j;
      quotas[best]++;
      fractions[best] = -1;
      assigned++;
    }
    // 整批找到合法点后提交，落点不足时保留已有世界。
    const spawn = createHordeState(cfg);
    const previousRandomState = randomState;
    randomState = (Number.isFinite(seed) ? seed >>> 0 : numericId(seed)) || 1;
    const useClusterLayout = spawnLayout !== 'uniform';
    const focusCores = (useClusterLayout && focusCenter)
      ? buildClusterCores(fx, fz, focusRadius, desired)
      : null;
    const zoneCores = (useClusterLayout && !focusCenter)
      ? zones.map((zItem, zi) => buildClusterCores(
        zItem.anchorX,
        zItem.anchorZ,
        Math.min(92, (zItem.maxX - zItem.minX) * 0.38, (zItem.maxZ - zItem.minZ) * 0.38),
        Math.max(1, quotas[zi]),
      ))
      : null;
    // 复用空间哈希做刷怪期最小间距守卫（0.72m），保证出生第 0 帧即零重叠
    head.fill(-1);
    let zoneIndex = 0, remainder = quotas[0];
    for (let i = 0; i < desired; i++) {
      while (!focusCenter && remainder === 0) remainder = quotas[++zoneIndex];
      remainder--;
      const zone = zones[zoneIndex];
      const roleIndex = pickDefaultHordeRoleIdx(random(), rolePool);
      const role = HORDE_ROLE_TABLE[roleIndex];
      const size = Math.fround(0.92 + random() * 0.16);
      const cores = focusCores || (zoneCores ? zoneCores[zoneIndex] : null);
      const bucketRoll = random();
      let chosenCore = null;
      if (cores) {
        if (bucketRoll < 0.55) {
          chosenCore = cores[bucketRoll < 0.32 ? 0 : 1];
        } else if (bucketRoll < 0.90) {
          chosenCore = cores[2 + Math.floor(((bucketRoll - 0.55) / 0.35) * 4) % 4];
        }
      }
      const myRad = role.radiusM * size;
      let placed = false;
      for (let attempt = 0; attempt < 640; attempt++) {
        const anchorX = focusCenter ? fx : zone.anchorX, anchorZ = focusCenter ? fz : zone.anchorZ;
        const range = focusCenter ? focusRadius : Math.min(96, (zone.maxX - zone.minX) * 0.4, (zone.maxZ - zone.minZ) * 0.4);
        const spread = !focusCenter && attempt >= 96;
        let px;
        let pz;
        if (chosenCore && attempt < 64) {
          const expand = attempt < 16 ? 1.0 : 1.0 + (attempt - 15) * 0.10;
          const [gx, gz] = gaussianPair();
          px = Math.fround(chosenCore.x + gx * chosenCore.sigma * expand);
          pz = Math.fround(chosenCore.z + gz * chosenCore.sigma * expand);
        } else {
          const angle = random() * 2 * Math.PI, distance = Math.sqrt(random()) * range;
          px = Math.fround(spread ? zone.minX + random() * (zone.maxX - zone.minX) : anchorX + Math.cos(angle) * distance);
          pz = Math.fround(spread ? zone.minZ + random() * (zone.maxZ - zone.minZ) : anchorZ + Math.sin(angle) * distance);
        }
        const owner = focusCenter ? locateZone(px, pz) : inBounds(zone, px, pz) ? zoneIndex : -1;
        if (owner < 0) continue;
        // 前 N 次尝试强制校验与已放置个体最小间距，杜绝出生重叠（万人级适当收敛尝试上限保障刷群耗时 <200ms）
        const strictSepLimit = desired > 8000 ? 44 : 200;
        if (attempt < strictSepLimit && i > 0) {
          const minSep = Math.max(SPAWN_MIN_SPACING_M, myRad * 2.6);
          const minSepSq = minSep * minSep;
          const cx = Math.floor(px / NEIGHBOR_M), cz = Math.floor(pz / NEIGHBOR_M);
          const checkSpan = Math.max(1, Math.ceil(minSep / NEIGHBOR_M));
          let overlapFound = false;
          for (let iz = cz - checkSpan; iz <= cz + checkSpan && !overlapFound; iz++) {
            for (let ix = cx - checkSpan; ix <= cx + checkSpan && !overlapFound; ix++) {
              for (let j = head[hashCell(ix, iz)]; j >= 0; j = next[j]) {
                if (occupantX[j] !== ix || occupantZ[j] !== iz) continue;
                const ddx = px - spawn.x[j], ddz = pz - spawn.z[j];
                if (ddx * ddx + ddz * ddz < minSepSq) {
                  overlapFound = true;
                  break;
                }
              }
            }
          }
          if (overlapFound) continue;
        }
        const py = Math.fround(support(px, pz, focusY));
        if (!Number.isFinite(py) || (obbs.hasObbs && obbs.sweep(px, py, pz, 0, 0, 0,
          role.radiusM * size + EPS, role.heightM * size) !== Infinity)) continue;
        spawn.x[i] = px;
        spawn.y[i] = py;
        spawn.z[i] = pz;
        spawn.zoneId[i] = owner;
        const ix = Math.floor(px / NEIGHBOR_M), iz = Math.floor(pz / NEIGHBOR_M);
        occupantX[i] = ix;
        occupantZ[i] = iz;
        const bkt = hashCell(ix, iz);
        next[i] = head[bkt];
        head[bkt] = i;
        placed = true;
        break;
      }
      if (!placed) {
        randomState = previousRandomState;
        throw new RangeError(`预置槽位 ${i} 找不到合法支撑点`);
      }
      spawn.scale[i] = size;
      spawn.phase[i] = random();
      spawn.yaw[i] = random() * 2 * Math.PI - Math.PI;
      spawn.roleIdx[i] = roleIndex;
    }
    tick = state.tick = 0;
    simTime = state.simTimeSec = 0;
    timeCarry = lastStepMs = 0;
    lastNow = NaN;
    state.count = state.aliveCount = desired;
    state.defaultHp = DEFAULT_ZOMBIE_HP;
    state.dyingCount = 0;
    maxBodyRadius = 0.48;
    targetCount = soundCount = serial = unreachableCount = 0;
    targetLookup.fill(0);
    prevTargetLookup.fill(0);
    hasPrevTargets = false;
    targetCrowdCount.fill(0);
    targetThreatBonus.fill(0);
    wakeHop.fill(0);
    wakePendingHop.fill(0);
    decoyLockUntilTick.fill(0);
    lastTargetVx.fill(0);
    lastTargetVz.fill(0);
    surroundDir.fill(0);
    surroundLockTick.fill(0);
    head.fill(-1);
    cellGen.fill(0);
    densityGen.fill(0);
    pbdMovedMask.fill(0);
    pbdActiveGen.fill(0);
    gridGen = 0;
    pbdPassSeq = 0;
    crowdBuiltTick = -1;
    crowdMembers.fill(0);
    meleeCount = stepCtx.meleeCount = 0;
    soundIds.fill(0);
    soundIsBlast.fill(0);
    soundKeys.fill(undefined);
    soundPriority.fill(0);
    soundOrder.fill(0);
    soundStart.fill(0);
    soundEnd.fill(0);
    blastStunUntilTick.fill(0);
    blastPushDelayTicks.fill(0);
    blastPushRemTicks.fill(0);
    blastPushTotalTicks.fill(0);
    blastPushVx.fill(0);
    blastPushVz.fill(0);
    syncFrameStats(0);
    initializedId.fill(0);
    flags.fill(0);
    state.zoneInitialCounts.fill(0);
    state.zoneDeadCounts.fill(0);
    for (let i = 0; i < desired; i++) {
      id[i] = i + 1;
      x[i] = prevX[i] = targetX[i] = spawn.x[i];
      y[i] = prevY[i] = targetY[i] = spawn.y[i];
      z[i] = prevZ[i] = targetZ[i] = spawn.z[i];
      scale[i] = spawn.scale[i];
      roleIdx[i] = spawn.roleIdx[i];
      phase[i] = spawn.phase[i];
      yaw[i] = spawn.yaw[i];
      zoneId[i] = spawn.zoneId[i];
      state.zoneInitialCounts[zoneId[i]]++;
      vx[i] = vz[i] = speed[i] = hitFlash[i] = 0;
      hp[i] = maxHp[i] = state.defaultHp;
      behavior[i] = ROAM;
      clipCode[i] = IDLE;
      flags[i] = ALIVE | ACTIVE;
      simStride[i] = 1;
      targetId[i] = soundId[i] = stateSinceTick[i] = stateUntilTick[i] = clipSinceTick[i] = 0;
      nextSenseTick[i] = 1 + id[i] % 6;
      initializeSlot(i);
    }
    state.zoneAliveCounts.set(state.zoneInitialCounts);
    updateClusters();
    resetCtx.tick = state.tick;
    combatHooks?.onReset?.(resetCtx);
    return {count: desired, aliveCount: desired, clusterCount: clusters.clusterCount};
  }

  function setCombatHooks(hooks) {
    if (disposed) return;
    combatHooks = hooks;
    meleeReachM = Number.isFinite(hooks?.meleeReachM) ? Math.max(0, hooks.meleeReachM) : DEFAULT_MELEE.reachM;
    meleeMaxHeightDeltaM = Number.isFinite(hooks?.meleeMaxHeightDeltaM)
      ? Math.max(0, hooks.meleeMaxHeightDeltaM) : DEFAULT_MELEE.maxHeightDeltaM;
  }

  function lookupSlotIndex(lookup, slots, stableId) {
    let slot = stableId & TARGET_LOOKUP_MASK;
    while (lookup[slot] && slots[lookup[slot] - 1].id !== stableId) {
      slot = (slot + 1) & TARGET_LOOKUP_MASK;
    }
    return slot;
  }

  function archiveCurrentTargets() {
    prevTargetLookup.fill(0);
    hasPrevTargets = true;
    for (let i = 0; i < targetCount; i++) {
      const cur = targetSlots[i];
      const dst = prevTargetSlots[i];
      dst.id = cur.id;
      dst.x = cur.anchorX;
      dst.z = cur.anchorZ;
      dst.vx = cur.vx;
      dst.vz = cur.vz;
      dst.posTick = cur.posTick;
      prevTargetLookup[lookupSlotIndex(prevTargetLookup, prevTargetSlots, cur.id)] = i + 1;
    }
  }

  function submitTargets(frame) {
    if (disposed) return;
    if (targetCount > 0) {
      archiveCurrentTargets();
    } else if (hasPrevTargets) {
      prevTargetLookup.fill(0);
      hasPrevTargets = false;
    }
    targetCount = 0;
    targetLookup.fill(0);
    if (!frame) return;
    const objects = Array.isArray(frame);
    const count = objects ? frame.length : Math.min(frame.count ?? 0, frame.x?.length ?? 0, frame.z?.length ?? 0);
    for (let i = 0; i < count && targetCount < MAX_TARGETS; i++) {
      const object = objects ? frame[i] : null;
      if (objects && !object) continue;
      const evacuated = objects ? object.evacuated || object.evacuating : frame.evacuated?.[i] || frame.evacuating?.[i];
      const active = objects ? object.active : frame.active?.[i];
      const destroyed = objects ? object.destroyed : frame.destroyed?.[i];
      const status = objects ? object.status : frame.status?.[i];
      if (evacuated || destroyed || active === false || active === 0 || inactiveTarget(status)) continue;
      const alive = objects ? object.alive : frame.alive?.[i];
      const kind = objects ? object.kind : frame.kind?.[i];
      const role = objects ? object.role : frame.role?.[i];
      const usesFuel = objects ? object.usesFuelConstraint : frame.usesFuelConstraint?.[i];
      const height = (objects ? object.heightM : frame.heightM?.[i]) ?? 0;
      if (alive === false || alive === 0 || usesFuel || airTarget(kind) || airTarget(role) ||
          inactiveTarget(kind) || inactiveTarget(role) ||
          !Number.isFinite(height) || height > 8) continue;
      const combatId = objects ? object.combatUnitId : frame.combatUnitId?.[i];
      const explicitId = Number.isInteger(combatId) && combatId > 0 && combatId <= 0x7fffffff;
      const key = explicitId ? combatId : objects ? object.id : frame.id?.[i];
      const stableId = numericId(key);
      const px = objects ? object.x : frame.x[i], pz = objects ? object.z : frame.z[i];
      const py = (objects ? object.y : frame.y?.[i]) ?? 0;
      if (!stableId || !inBounds(bounds, px, pz) || !Number.isFinite(py)) continue;
      const lookup = findTargetLookup(stableId);
      if (targetLookup[lookup]) {
        // 同一整数键优先保留显式战斗标识。
        if (!explicitId || targetSlots[targetLookup[lookup] - 1].explicitId) continue;
      } else targetLookup[lookup] = ++targetCount;
      const target = targetSlots[targetLookup[lookup] - 1];
      const halfWidth = objects ? object.halfWidthM : frame.halfWidthM?.[i];
      const halfLength = objects ? object.halfLengthM : frame.halfLengthM?.[i];
      const angle = (objects ? object.yaw : frame.yaw?.[i]) ?? 0;
      const speedMps = (objects ? object.speedMps : frame.speedMps?.[i]) ?? 0;
      const evx = objects ? object.vx : frame.vx?.[i];
      const evz = objects ? object.vz : frame.vz?.[i];
      target.id = stableId;
      target.key = key;
      target.combatUnitId = explicitId ? combatId : ((stableId & 0x7fffffff) || 1);
      target.explicitId = explicitId;
      target.x = px;
      target.y = py;
      target.z = pz;
      target.halfWidth = positive(halfWidth, 0);
      target.halfLength = positive(halfLength, 0);
      const aggroBonus = Math.max(0, Number(objects ? object.aggroBonusM : frame.aggroBonusM?.[i]) || 0);
      target.threatBonusM = Math.max(0, Number(objects ? object.threatBonusM : frame.threatBonusM?.[i]) || 0);
      target.softCap = clamp(Math.round((target.halfWidth + target.halfLength) * 5 + 10 + aggroBonus * 0.5), 14, 48);
      if (target.halfWidth > 0 && target.halfLength > 0 && Number.isFinite(angle)) {
        target.cos = Math.cos(angle); target.sin = Math.sin(angle);
      } else target.halfLength = 0;
      const halfSpan = target.halfWidth + target.halfLength;
      const sizeRatio = halfSpan > VEH_SIZE_START_SPAN ? clamp((halfSpan - VEH_SIZE_START_SPAN) * VEH_SIZE_SPAN_INV, 0, 1) : 0;
      if (sizeRatio > 0 || aggroBonus > 0) {
        target.visionFrontSq = square(VISION_FRONT_M + VEH_VISION_FRONT_BONUS_M * sizeRatio + aggroBonus);
        target.visionSideSq = square(VISION_SIDE_M + VEH_VISION_SIDE_BONUS_M * sizeRatio + aggroBonus * 0.85);
        target.visionBackSq = square(VISION_BACK_M + VEH_VISION_BACK_BONUS_M * sizeRatio + aggroBonus * 0.75);
        target.visionRetainSq = square(VISION_RETAIN_M + VEH_VISION_RETAIN_BONUS_M * sizeRatio + aggroBonus);
      } else {
        target.visionFrontSq = VISION_FRONT_SQ; target.visionSideSq = VISION_SIDE_SQ;
        target.visionBackSq = VISION_BACK_SQ; target.visionRetainSq = VISION_RETAIN_SQ;
      }

      if (Number.isFinite(evx) && Number.isFinite(evz)) {
        target.vx = evx;
        target.vz = evz;
        target.anchorX = px;
        target.anchorZ = pz;
        target.posTick = tick;
      } else {
        const pSlot = hasPrevTargets ? prevTargetLookup[lookupSlotIndex(prevTargetLookup, prevTargetSlots, stableId)] : 0;
        if (pSlot > 0) {
          const prev = prevTargetSlots[pSlot - 1];
          if (tick > prev.posTick) {
            const dtSec = (tick - prev.posTick) * FIXED_DT;
            const mdx = px - prev.x, mdz = pz - prev.z;
            const md = Math.hypot(mdx, mdz);
            if (md > 1e-4 && md <= dtSec * 45.0) {
              target.vx = mdx / dtSec;
              target.vz = mdz / dtSec;
            } else {
              target.vx = 0;
              target.vz = 0;
            }
            target.anchorX = px;
            target.anchorZ = pz;
            target.posTick = tick;
          } else {
            // 同仿真 tick 内高频渲染帧复用上一 tick 位置锚点，防止 144Hz 差分低估低速车速
            target.vx = prev.vx;
            target.vz = prev.vz;
            target.anchorX = prev.x;
            target.anchorZ = prev.z;
            target.posTick = prev.posTick;
          }
        } else {
          if (Number.isFinite(speedMps) && speedMps > 0 && Number.isFinite(angle)) {
            target.vx = Math.sin(angle) * speedMps;
            target.vz = Math.cos(angle) * speedMps;
          } else {
            target.vx = 0;
            target.vz = 0;
          }
          target.anchorX = px;
          target.anchorZ = pz;
          target.posTick = tick;
        }
      }
    }
  }

  function findTargetLookup(stableId) {
    return lookupSlotIndex(targetLookup, targetSlots, stableId);
  }

  function offsetToTarget(target, px, pz) {
    targetDx = target.x - px;
    targetDz = target.z - pz;
    if (target.halfLength === 0) return;
    const {cos, sin, halfWidth, halfLength} = target;
    const localX = targetDx * cos - targetDz * sin;
    const localZ = targetDx * sin + targetDz * cos;
    const dx = localX - clamp(localX, -halfWidth, halfWidth);
    const dz = localZ - clamp(localZ, -halfLength, halfLength);
    targetDx = dx * cos + dz * sin;
    targetDz = -dx * sin + dz * cos;
  }

  function emitSound(event) {
    if (disposed || !event) return false;
    const key = event.id, stableId = numericId(key);
    const kind = event.kind ?? event.sourceKind;
    if (!stableId || !Object.hasOwn(soundProfiles, kind) || !inBounds(bounds, event.x, event.z)) return false;
    const profile = soundProfiles[kind];
    let slot = -1, reusable = -1, weakest = 0;
    for (let i = 0; i < MAX_SOUNDS; i++) {
      if (soundIds[i] && soundKeys[i] === key) {
        slot = i;
        break;
      }
      if (reusable < 0 && (!soundIds[i] || soundEnd[i] <= simTime)) reusable = i;
      if (soundPriority[i] < soundPriority[weakest] ||
          (soundPriority[i] === soundPriority[weakest] && soundOrder[i] < soundOrder[weakest])) weakest = i;
    }
    if (slot < 0) {
      if (reusable < 0 && profile.priority < soundPriority[weakest]) return false;
      slot = reusable >= 0 ? reusable : weakest;
    }
    if (soundKeys[slot] !== key || soundEnd[slot] <= simTime) soundOrder[slot] = ++serial;
    soundKeys[slot] = key;
    soundIds[slot] = stableId;
    soundIsBlast[slot] = kind === 'explosion' ? 1 : 0;
    soundX[slot] = event.x;
    soundZ[slot] = event.z;
    soundRadius[slot] = positive(event.radiusM, profile.radiusM);
    soundWeight[slot] = Number.isFinite(event.weight) ? clamp(event.weight, 0, 1) : profile.weight;
    soundPriority[slot] = profile.priority;
    const offset = Number.isFinite(lastNow) && Number.isFinite(event.nowSec) ? event.nowSec - lastNow : 0;
    soundStart[slot] = simTime + offset;
    soundEnd[slot] = soundStart[slot] + positive(event.durationSec, profile.ttlSec);
    return true;
  }

  function updateSoundPool() {
    soundCount = 0;
    for (let i = 0; i < MAX_SOUNDS; i++) {
      if (soundIds[i] && soundStart[i] <= simTime && soundEnd[i] > simTime) audible[soundCount++] = i;
    }
  }

  function updateTargetThreatAndCrowd() {
    if (targetCount <= 0) return;
    targetThreatBonus.fill(0, 0, targetCount);
    targetCrowdCount.fill(0, 0, targetCount);
    if (soundCount > 0) {
      for (let j = 0; j < soundCount; j++) {
        const slot = audible[j];
        if (soundPriority[slot] !== 3) continue;
        const sx = soundX[slot], sz = soundZ[slot], sid = soundIds[slot];
        for (let k = 0; k < targetCount; k++) {
          if (targetThreatBonus[k] > 0) continue;
          const t = targetSlots[k];
          const unitSoundId = (0x40000000 + (t.combatUnitId & 0x0fffffff)) >>> 0;
          if (sid === unitSoundId) {
            targetThreatBonus[k] = FIRE_THREAT_BONUS_M;
            continue;
          }
          const dx = t.x - sx, dz = t.z - sz;
          if (dx * dx + dz * dz <= 144) targetThreatBonus[k] = FIRE_THREAT_BONUS_M;
        }
      }
    }
    if (targetCount > 1) {
      for (let i = 0; i < state.count; i++) {
        if (!isAlive(i) || behavior[i] !== CHASE) continue;
        const tid = targetId[i];
        if (!tid) continue;
        const lSlot = targetLookup[findTargetLookup(tid)];
        if (lSlot > 0) targetCrowdCount[lSlot - 1]++;
      }
    }
  }

  function setBehavior(i, value) {
    if (behavior[i] === value) return;
    behavior[i] = value;
    stateSinceTick[i] = tick;
    stateUntilTick[i] = value === SEARCH ? tick + SEARCH_TICKS : 0;
    planType[i] = detour[i] = 0;
    planTick[i] = 0;
    if (value === ROAM || value === RETURN_ZONE || value === DEAD) {
      wakeHop[i] = 0;
      decoyLockUntilTick[i] = 0;
    }
    if (value !== CHASE) {
      surroundDir[i] = 0;
      surroundLockTick[i] = 0;
    }
  }

  function setClip(i, value) {
    if (clipCode[i] === value) return;
    clipCode[i] = value;
    clipSinceTick[i] = tick;
  }

  function setGoal(i, px, py, pz) {
    targetX[i] = px;
    targetY[i] = py;
    targetZ[i] = pz;
  }

  function findTarget(i, heldId, interceptOnly = false) {
    const px = x[i], py = y[i], pz = z[i];
    const eye = py + heights[i] * 0.74;
    const fwdX = Math.sin(yaw[i]), fwdZ = Math.cos(yaw[i]);
    let chosen = -1, bestCost = Infinity, occluded = false;
    flags[i] &= ~IN_COVER;
    for (let j = 0; j < targetCount; j++) {
      const target = targetSlots[j];
      offsetToTarget(target, px, pz);
      const d2 = square(targetDx) + square(targetDz);
      const held = heldId === target.id;
      if (Math.abs(target.y - py) > 8) continue;
      let rangeSq;
      if (interceptOnly) {
        rangeSq = DECOY_FOCUS_INTERCEPT_SQ;
      } else if (held) {
        rangeSq = target.visionRetainSq;
      } else if (d2 <= target.visionBackSq) {
        rangeSq = target.visionBackSq;
      } else if (d2 > target.visionFrontSq) {
        continue;
      } else {
        const dist = Math.sqrt(d2);
        const cosAng = (targetDx * fwdX + targetDz * fwdZ) / dist;
        rangeSq = cosAng >= VISION_FRONT_COS
          ? target.visionFrontSq
          : (cosAng >= VISION_SIDE_COS ? target.visionSideSq : target.visionBackSq);
      }
      if (d2 > rangeSq) continue;
      if (obbs.hasObbs && obbs.sweep(px, eye, pz, targetDx, target.y + 0.75 - eye, targetDz, 0, 0) !== Infinity) {
        occluded = true;
        continue;
      }
      if (!interceptOnly && held && d2 <= square(meleeReachM + radii[i] + 2.5)) {
        return j;
      }
      const dist = Math.sqrt(d2);
      let crowdPenalty = 0;
      if (targetCount > 1 && targetCrowdCount[j] > target.softCap) {
        const excess = held
          ? Math.max(0, targetCrowdCount[j] - 1 - target.softCap)
          : (targetCrowdCount[j] - target.softCap);
        if (excess > 0) crowdPenalty = Math.min(24, excess * 0.75) * (dist < 8.0 ? 0.5 : 1.0);
      }
      const fireBonus = targetThreatBonus[j] + target.threatBonusM;
      const heldBonus = held ? HELD_HYSTERESIS_M : 0;
      const cost = dist + crowdPenalty - fireBonus - heldBonus;
      if (chosen < 0 || cost < bestCost - 1e-4 ||
          (Math.abs(cost - bestCost) <= 1e-4 && earlierId(target.key, targetSlots[chosen].key))) {
        bestCost = cost;
        chosen = j;
      }
    }
    if (chosen < 0 && occluded) flags[i] |= IN_COVER;
    return chosen;
  }

  function calcSoundScore(slot, px, pz) {
    const dx = soundX[slot] - px, dz = soundZ[slot] - pz, range = soundRadius[slot];
    const d2 = dx * dx + dz * dz;
    if (d2 >= range * range) return 0;
    const norm = 1 - Math.sqrt(d2) / range;
    let p = soundPriority[slot] | 0;
    if (p < 1) p = 1;
    else if (p > 4) p = 4;
    return SOUND_LOUDNESS_BY_PRIORITY[p] * soundWeight[slot] * Math.pow(norm, 1.35);
  }

  function findSound(i) {
    if (soundCount === 0) return -1;
    if (soundCount === 1) {
      const slot = audible[0];
      if (soundWeight[slot] <= 0) return -1;
      const dx = soundX[slot] - x[i], dz = soundZ[slot] - z[i], range = soundRadius[slot];
      return dx * dx + dz * dz < range * range ? slot : -1;
    }
    let best = -1, bestTier = -1, bestScore = 0, heldTier = -1, heldScore = 0;
    let held = soundSlot[i];
    if (held >= 0 && (heardSerial[i] !== soundOrder[held] || soundStart[held] > simTime || soundEnd[held] <= simTime)) {
      held = -1;
    }
    const px = x[i], pz = z[i];
    for (let j = 0; j < soundCount; j++) {
      const slot = audible[j];
      const dx = soundX[slot] - px, dz = soundZ[slot] - pz, range = soundRadius[slot];
      const d2 = dx * dx + dz * dz;
      if (d2 >= range * range) continue;
      const norm = 1 - Math.sqrt(d2) / range;
      const p = clamp(soundPriority[slot] | 0, 1, 4);
      const score = SOUND_LOUDNESS_BY_PRIORITY[p] * soundWeight[slot] * Math.pow(norm, 1.35);
      if (score <= 0) continue;
      const effTier = norm >= SOUND_PRIORITY_EDGE_NORM ? p : 0;
      if (slot === held) {
        heldTier = effTier;
        heldScore = score;
      }
      if (best < 0 || effTier > bestTier ||
          (effTier === bestTier && (score > bestScore + 1e-9 ||
          (Math.abs(score - bestScore) <= 1e-9 && earlierId(soundKeys[slot], soundKeys[best]))))) {
        best = slot;
        bestTier = effTier;
        bestScore = score;
      }
    }
    if (held >= 0 && heldScore > 0 && best !== held &&
        bestTier === heldTier && bestScore <= heldScore * 1.08 + 0.04) {
      return held;
    }
    return best;
  }

  function findStrongDecoyForChase(i, curTx, curTz) {
    let best = -1, bestScore = 0;
    const px = x[i], pz = z[i];
    for (let j = 0; j < soundCount; j++) {
      const slot = audible[j];
      if (soundPriority[slot] !== 4) continue;
      const sx = soundX[slot], sz = soundZ[slot];
      if (square(sx - curTx) + square(sz - curTz) <= DECOY_BREAK_TARGET_SEP_SQ) continue;
      const maxReach = Math.min(soundRadius[slot] * 0.72, 220);
      if (square(sx - px) + square(sz - pz) > maxReach * maxReach) continue;
      const score = calcSoundScore(slot, px, pz);
      if (score < DECOY_BREAK_MIN_SCORE) continue;
      if (best < 0 || score > bestScore + 1e-9 ||
          (Math.abs(score - bestScore) <= 1e-9 && earlierId(soundKeys[slot], soundKeys[best]))) {
        best = slot;
        bestScore = score;
      }
    }
    return best;
  }

  function computeCornerPursuitGoal(i, bx, by, bz, lvx, lvz) {
    const vLen = Math.hypot(lvx, lvz);
    if (vLen <= CORNER_MIN_SPEED) return false;
    const ux = lvx / vLen, uz = lvz / vLen;
    const baseExtrap = clamp(vLen * 1.15, CORNER_MIN_M, CORNER_MAX_M);
    const radius = radii[i] + EPS, height = heights[i];
    const scales = [1, 0.6, 0.3];
    for (let s = 0; s < scales.length; s++) {
      let ex = clamp(bx + ux * baseExtrap * scales[s], bounds.minX + EPS, bounds.maxX - EPS);
      let ez = clamp(bz + uz * baseExtrap * scales[s], bounds.minZ + EPS, bounds.maxZ - EPS);
      if (obbs.hasObbs) {
        const contact = obbs.sweep(bx, by, bz, ex - bx, 0, ez - bz, radius, height, false);
        if (contact !== Infinity) {
          const frac = Math.max(0, contact - 0.05);
          ex = clamp(bx + (ex - bx) * frac, bounds.minX + EPS, bounds.maxX - EPS);
          ez = clamp(bz + (ez - bz) * frac, bounds.minZ + EPS, bounds.maxZ - EPS);
        }
      }
      if (square(ex - bx) + square(ez - bz) < 0.25) continue;
      const ey = support(ex, ez, by);
      if (!Number.isFinite(ey)) continue;
      if (obbs.hasObbs && obbs.sweep(ex, ey, ez, 0, 0, 0, radius, height, false) !== Infinity) continue;
      cornerX = ex;
      cornerY = ey;
      cornerZ = ez;
      return true;
    }
    return false;
  }

  function selectRoam(i) {
    const zone = zones[zoneId[i]], px = x[i], py = y[i], pz = z[i];
    for (let j = 0; j < 5; j++) {
      const angle = random() * Math.PI * 2, range = 5 + random() * 18;
      const gx = clamp(px + Math.cos(angle) * range, zone.minX + EPS, zone.maxX - EPS);
      const gz = clamp(pz + Math.sin(angle) * range, zone.minZ + EPS, zone.maxZ - EPS);
      const gy = support(gx, gz, py);
      if (!Number.isFinite(gy) || (obbs.hasObbs && obbs.sweep(gx, gy, gz, 0, 0, 0, radii[i] + EPS, heights[i]) !== Infinity)) continue;
      setGoal(i, gx, gy, gz);
      planTick[i] = 0;
      planType[i] = detour[i] = 0;
      return;
    }
    setGoal(i, px, py, pz);
  }

  function selectRestMicroShift(i) {
    const zone = zones[zoneId[i]], px = x[i], py = y[i], pz = z[i];
    // 仅约 2% 极少数个体每 18~30 秒偶发小幅转头或挪动 0.55~0.95m，保持整体黑潮团块纹丝不动
    const roll = ((id[i] * 2654435761 ^ tick * 1597334677) >>> 0) % 100;
    if (roll >= 2) {
      if (roll < 10) {
        // 轻微原地转头（零位移），增强活死人观感
        yaw[i] += (((roll & 1) ? 1 : -1) * 0.18);
      }
      setGoal(i, px, py, pz);
      return;
    }
    const angle = random() * Math.PI * 2;
    const range = 0.55 + random() * 0.40;
    const gx = clamp(px + Math.cos(angle) * range, zone.minX + EPS, zone.maxX - EPS);
    const gz = clamp(pz + Math.sin(angle) * range, zone.minZ + EPS, zone.maxZ - EPS);
    const gy = support(gx, gz, py);
    if (!Number.isFinite(gy) || (obbs.hasObbs && obbs.sweep(gx, gy, gz, 0, 0, 0, radii[i] + EPS, heights[i]) !== Infinity)) {
      setGoal(i, px, py, pz);
      return;
    }
    setGoal(i, gx, gy, gz);
    planTick[i] = 0;
    planType[i] = detour[i] = 0;
  }

  function steerYaw(cur, target, maxStep) {
    let diff = target - cur;
    if (diff > Math.PI) diff -= 6.283185307179586;
    else if (diff < -Math.PI) diff += 6.283185307179586;
    if (diff > Math.PI || diff < -Math.PI) {
      diff = ((diff + Math.PI) % 6.283185307179586 + 6.283185307179586) % 6.283185307179586 - Math.PI;
    }
    let res = cur + (diff > maxStep ? maxStep : (diff < -maxStep ? -maxStep : diff));
    if (res > Math.PI) res -= 6.283185307179586;
    else if (res < -Math.PI) res += 6.283185307179586;
    return res;
  }

  function setSpreadSoundGoal(i, cx, cz, isBlastSound = false) {
    if (state.count <= 4) {
      const ty = support(cx, cz, y[i]);
      setGoal(i, cx, Number.isFinite(ty) ? ty : y[i], cz);
      return;
    }
    const curDx = x[i] - cx, curDz = z[i] - cz;
    const curDist = Math.hypot(curDx, curDz);
    // 仅在「无活载具的爆炸残骸/爆点」近圈（<=16m）且已贴近爆心或朝爆心方向已被同伴人墙占满时原地警戒；
    // 若前方是刚炸出来的空腔（aheadToCenter < 2），则绝不原地停步，驱使外圈黑潮涌入合拢填补缺口。
    if (isBlastSound && targetCount === 0 && curDist >= 1.2 && curDist <= 16.0) {
      const toCenterUx = -curDx / curDist;
      const toCenterUz = -curDz / curDist;
      const aheadToCenter = sampleDensityAt(x[i] + toCenterUx * 1.8, z[i] + toCenterUz * 1.8);
      if (curDist <= 6.2 || aheadToCenter >= 2) {
        setGoal(i, x[i], y[i], z[i]);
        yaw[i] = steerYaw(yaw[i], Math.atan2(-curDx, -curDz), 0.20);
        return;
      }
    }
    // 声源汇聚半径严格收束在 30m 视觉索敌半径以内，确保枪声/引擎/诱饵 100% 把尸潮带进视距转 CHASE，
    // 爆炸声引导外圈黑潮在震荡拍后向弹坑空腔合拢；外围排队自然由后置 PBD 硬碰撞撑开。
    const effPop = Math.min(state.count, 2000);
    const maxR = isBlastSound
      ? clamp(Math.sqrt(effPop) * 0.28, 3.2, 10.5)
      : clamp(Math.sqrt(effPop) * 0.30, 3.0, 11.5);
    const minR = isBlastSound ? 2.2 : 1.5;
    const originHash = (Math.imul(Math.round(cx), 2246822519) ^ Math.imul(Math.round(cz), 3266489917)) >>> 0;
    const seedKey = (((id[i] * 2654435761) ^ originHash) >>> 0);
    // 按实体来向方位角叠加局部扇形展宽，避免来自四面八方的尸群在目标点迎头对穿顶牛
    const approachAng = curDist > 0.25 ? Math.atan2(curDz, curDx) : ((seedKey % 6283) * 0.001);
    const fanOffset = (((seedKey % 1000) / 1000) - 0.5) * 1.35;
    const angle = approachAng + fanOffset;
    const radialRank = (((id[i] * 1597334677) >>> 0) % 1000) / 1000;
    // 有机不规则轮廓调制，避免围拢呈圆规画出的僵硬圆饼边界
    const phaseOff = (originHash % 628) * 0.01;
    const organic = 1 + 0.16 * Math.sin(angle * 3 + phaseOff) + 0.10 * Math.cos(angle * 5 - phaseOff);
    const baseRadius = (minR + Math.sqrt(radialRank) * Math.max(0.8, maxR - minR)) * organic;
    const cosA = Math.cos(angle), sinA = Math.sin(angle);
    const scales = [1, 0.55, 0];
    for (let s = 0; s < scales.length; s++) {
      const r = baseRadius * scales[s];
      const gx = clamp(cx + cosA * r, bounds.minX + EPS, bounds.maxX - EPS);
      const gz = clamp(cz + sinA * r, bounds.minZ + EPS, bounds.maxZ - EPS);
      const gy = support(gx, gz, y[i]);
      if (!Number.isFinite(gy)) continue;
      if (s < 2 && obbs.hasObbs && obbs.sweep(gx, gy, gz, 0, 0, 0, radii[i] + EPS, heights[i]) !== Infinity) continue;
      setGoal(i, gx, gy, gz);
      return;
    }
    const ty = support(cx, cz, y[i]);
    setGoal(i, cx, Number.isFinite(ty) ? ty : y[i], cz);
  }

  function applyPendingChainWake(i) {
    const wt = wakeTick[i];
    if (wt === 0 || tick < wt) return false;
    wakeTick[i] = 0;
    const nextHop = wakePendingHop[i];
    wakePendingHop[i] = 0;
    if (behavior[i] !== ROAM) return false;
    wakeHop[i] = nextHop;
    const tid = wakeTargetId[i];
    if (tid > 0) {
      const slot = targetLookup[findTargetLookup(tid)];
      if (slot > 0) {
        const t = targetSlots[slot - 1];
        const d2 = square(t.x - x[i]) + square(t.z - z[i]);
        if (d2 <= t.visionRetainSq) {
          setBehavior(i, CHASE);
          targetId[i] = t.id;
          lastTargetVx[i] = t.vx;
          lastTargetVz[i] = t.vz;
          if (targetCount > 1) targetCrowdCount[slot - 1]++;
          soundId[i] = 0;
          soundSlot[i] = -1;
          soundGoalSrcX[i] = NaN;
          soundGoalSrcZ[i] = NaN;
          stuckTicks[i] = 0;
          planTick[i] = 0;
          return true;
        }
        // 目标在直视距离之外：先以高动量告警态按宽面圆盘奔向目标附近，接近 42m/28m 自动转 CHASE 锁定
        setBehavior(i, INVESTIGATE_SOUND);
        soundGoalSrcX[i] = Math.fround(t.x);
        soundGoalSrcZ[i] = Math.fround(t.z);
        stuckTicks[i] = 0;
        setSpreadSoundGoal(i, t.x, t.z);
        planTick[i] = 0;
        planType[i] = detour[i] = 0;
        return true;
      }
    }
    const gx = wakeGoalX[i], gz = wakeGoalZ[i];
    if (Number.isFinite(gx) && Number.isFinite(gz)) {
      setBehavior(i, INVESTIGATE_SOUND);
      soundGoalSrcX[i] = Math.fround(gx);
      soundGoalSrcZ[i] = Math.fround(gz);
      stuckTicks[i] = 0;
      setSpreadSoundGoal(i, gx, gz);
      planTick[i] = 0;
      planType[i] = detour[i] = 0;
      return true;
    }
    return false;
  }

  function propagateChainWake() {
    if (totalSleepingRoam === 0) return;
    // 先在 2.0m 粗密度表剪枝空旷区域，再精准扫描其下 2×2 的 1.0m 精细格，保证 NEIGHBOR_M=1.0 下唤醒速度不降反升
    const coarseSpan = Math.ceil(12.0 / DENSITY_CELL_M);
    const sliceMod = state.count > FLUID_MODE_THRESHOLD ? 4 : 1;
    const slicePhase = (tick / 6) % sliceMod;
    for (let i = 0; i < state.count; i++) {
      if (sliceMod > 1 && (i % sliceMod) !== slicePhase) continue;
      if (!isAlive(i)) continue;
      const mode = behavior[i];
      if (mode !== CHASE && mode !== INVESTIGATE_SOUND) continue;
      const hop = wakeHop[i];
      if (hop >= MAX_CHAIN_WAKE_HOPS) continue;
      const rSq = CHAIN_WAKE_RADII_SQ[Math.min(hop, CHAIN_WAKE_RADII_SQ.length - 1)];
      const px = x[i], pz = z[i], py = y[i];
      const dcx = Math.floor(px / DENSITY_CELL_M), dcz = Math.floor(pz / DENSITY_CELL_M);
      const tx = (mode === INVESTIGATE_SOUND && Number.isFinite(soundGoalSrcX[i])) ? soundGoalSrcX[i] : targetX[i];
      const tz = (mode === INVESTIGATE_SOUND && Number.isFinite(soundGoalSrcZ[i])) ? soundGoalSrcZ[i] : targetZ[i];
      const tid = mode === CHASE ? targetId[i] : 0;
      let woken = 0;
      for (let dz = dcz - coarseSpan; dz <= dcz + coarseSpan && woken < 12; dz++) {
        for (let dxC = dcx - coarseSpan; dxC <= dcx + coarseSpan && woken < 12; dxC++) {
          const db = hashCell(dxC, dz);
          if (densityGen[db] !== gridGen || densityRoamCount[db] === 0) continue;
          const baseIx = dxC * 2, baseIz = dz * 2;
          for (let subZ = 0; subZ < 2 && woken < 12; subZ++) {
            const iz = baseIz + subZ;
            for (let subX = 0; subX < 2 && woken < 12; subX++) {
              const ix = baseIx + subX;
              const b = hashCell(ix, iz);
              if (cellGen[b] !== gridGen || cellRoamCount[b] === 0) continue;
              for (let j = head[b]; j >= 0 && woken < 12; j = next[j]) {
                if (j === i || behavior[j] !== ROAM || wakeTick[j] !== 0) continue;
                if (!isAlive(j) || occupantX[j] !== ix || occupantZ[j] !== iz) continue;
                if (Math.abs(y[j] - py) > 3.0) continue;
                const dx = x[j] - px, dz2 = z[j] - pz;
                if (dx * dx + dz2 * dz2 > rSq) continue;
                // 确定性 0.17~0.40s 递进延迟，呈现由近及远的波纹苏醒，并记录代际跳数
                wakeTick[j] = tick + 5 + (((id[j] * 7 + tick) >>> 0) % 8);
                wakePendingHop[j] = hop + 1;
                wakeTargetId[j] = tid;
                wakeGoalX[j] = tx;
                wakeGoalZ[j] = tz;
                woken++;
                if (totalSleepingRoam > 0) totalSleepingRoam--;
              }
            }
          }
        }
      }
      if (totalSleepingRoam === 0) break;
    }
  }

  function sense(i) {
    if (wakeTick[i] !== 0 && applyPendingChainWake(i)) {
      return;
    }
    if (decoyLockUntilTick[i] > tick) {
      const dSlot = soundSlot[i];
      if (dSlot < 0 || heardSerial[i] !== soundOrder[dSlot] || soundPriority[dSlot] !== 4 ||
          soundStart[dSlot] > simTime || soundEnd[dSlot] <= simTime) {
        decoyLockUntilTick[i] = 0;
      }
    }
    const isResting = idleBehaviorMode === 'rest_cluster' && behavior[i] === ROAM;
    if (tick >= nextSenseTick[i] || (behavior[i] === CHASE && targetCount === 0)) {
      nextSenseTick[i] = tick + (isResting ? 8 : 6);
      const inDecoyFocus = decoyLockUntilTick[i] > tick;
      const prevBeh = behavior[i];
      const prevTid = targetId[i];
      const j = findTarget(i, inDecoyFocus ? 0 : prevTid, inDecoyFocus);
      if (j >= 0) {
        const nextTarget = targetSlots[j];
        if (targetCount > 1) {
          if (prevBeh === CHASE && prevTid !== nextTarget.id) {
            const oldLSlot = prevTid ? targetLookup[findTargetLookup(prevTid)] : 0;
            if (oldLSlot > 0 && targetCrowdCount[oldLSlot - 1] > 0) targetCrowdCount[oldLSlot - 1]--;
            targetCrowdCount[j]++;
          } else if (prevBeh !== CHASE) {
            targetCrowdCount[j]++;
          }
        }
        setBehavior(i, CHASE);
        targetId[i] = nextTarget.id;
        lastTargetVx[i] = nextTarget.vx;
        lastTargetVz[i] = nextTarget.vz;
        wakeHop[i] = 0;
        decoyLockUntilTick[i] = 0;
        soundId[i] = 0;
        soundSlot[i] = -1;
        wakeTick[i] = 0;
        return;
      }
      if (prevBeh === CHASE) {
        const oldSlot = prevTid ? targetLookup[findTargetLookup(prevTid)] : 0;
        if (targetCount > 1 && oldSlot > 0 && targetCrowdCount[oldSlot - 1] > 0) {
          targetCrowdCount[oldSlot - 1]--;
        }
        if (oldSlot > 0) {
          const oldTarget = targetSlots[oldSlot - 1];
          const hasCachedV = lastTargetVx[i] !== 0 || lastTargetVz[i] !== 0;
          const lvx = hasCachedV ? lastTargetVx[i] : oldTarget.vx;
          const lvz = hasCachedV ? lastTargetVz[i] : oldTarget.vz;
          if (computeCornerPursuitGoal(i, targetX[i], targetY[i], targetZ[i], lvx, lvz)) {
            targetId[i] = 0;
            lastTargetVx[i] = lastTargetVz[i] = 0;
            stuckTicks[i] = 0;
            setBehavior(i, SEARCH);
            setGoal(i, cornerX, cornerY, cornerZ);
            return;
          }
        }
        targetId[i] = 0;
        lastTargetVx[i] = lastTargetVz[i] = 0;
        setBehavior(i, SEARCH);
        if (state.count > 4 && square(targetX[i] - x[i]) + square(targetZ[i] - z[i]) <= 12.25) {
          setGoal(i, x[i], y[i], z[i]);
        }
        return;
      }
    }
    if (behavior[i] === CHASE) {
      const curSlot = targetId[i] ? targetLookup[findTargetLookup(targetId[i])] : 0;
      if (curSlot > 0) {
        const curTarget = targetSlots[curSlot - 1];
        lastTargetVx[i] = curTarget.vx;
        lastTargetVz[i] = curTarget.vz;
        if (soundCount > 0) {
          offsetToTarget(curTarget, x[i], z[i]);
          if (square(targetDx) + square(targetDz) > DECOY_BREAK_MIN_DIST_SQ) {
            const dSlot = findStrongDecoyForChase(i, curTarget.x, curTarget.z);
            if (dSlot >= 0) {
              if (targetCount > 1 && targetCrowdCount[curSlot - 1] > 0) {
                targetCrowdCount[curSlot - 1]--;
              }
              targetId[i] = 0;
              lastTargetVx[i] = lastTargetVz[i] = 0;
              decoyLockUntilTick[i] = tick + DECOY_FOCUS_TICKS;
              soundSlot[i] = dSlot;
              heardSerial[i] = soundOrder[dSlot];
              soundId[i] = soundIds[dSlot];
              wakeHop[i] = 0;
              wakeTick[i] = 0;
              setBehavior(i, INVESTIGATE_SOUND);
              const sx = soundX[dSlot], sz = soundZ[dSlot];
              soundGoalSrcX[i] = Math.fround(sx);
              soundGoalSrcZ[i] = Math.fround(sz);
              stuckTicks[i] = 0;
              setSpreadSoundGoal(i, sx, sz, false);
              planTick[i] = 0;
              planType[i] = detour[i] = 0;
            }
          }
        }
      }
      return;
    }
    if (soundCount || behavior[i] === INVESTIGATE_SOUND) {
      const slot = findSound(i);
      if (slot >= 0) {
        const changedSound = slot !== soundSlot[i] || heardSerial[i] !== soundOrder[slot] || behavior[i] !== INVESTIGATE_SOUND;
        if (changedSound) {
          planTick[i] = 0;
          planType[i] = detour[i] = 0;
        }
        soundSlot[i] = slot;
        heardSerial[i] = soundOrder[slot];
        soundId[i] = soundIds[slot];
        wakeHop[i] = 0;
        wakeTick[i] = 0;
        setBehavior(i, INVESTIGATE_SOUND);
        const tx = soundX[slot], tz = soundZ[slot];
        const ftx = Math.fround(tx), ftz = Math.fround(tz);
        const movedSrc = !Number.isFinite(soundGoalSrcX[i]) ||
          square(soundGoalSrcX[i] - ftx) + square(soundGoalSrcZ[i] - ftz) >= 9.0;
        if (changedSound || movedSrc) {
          soundGoalSrcX[i] = ftx;
          soundGoalSrcZ[i] = ftz;
          stuckTicks[i] = 0;
          setSpreadSoundGoal(i, tx, tz, soundIsBlast[slot] === 1);
        }
        return;
      }
      if (behavior[i] === INVESTIGATE_SOUND) {
        soundId[i] = 0;
        soundSlot[i] = -1;
        soundGoalSrcX[i] = NaN;
        soundGoalSrcZ[i] = NaN;
        // 连锁唤醒的实体抵达告警点后再转 SEARCH，避免刚唤醒立刻熄火
        const remSq = square(x[i] - targetX[i]) + square(z[i] - targetZ[i]);
        if (remSq <= 4.0 || tick - stateSinceTick[i] >= 180) {
          stuckTicks[i] = 0;
          setBehavior(i, SEARCH);
        }
      }
    }
    if (behavior[i] === SEARCH && tick >= stateUntilTick[i]) {
      setBehavior(i, RETURN_ZONE);
      if (idleBehaviorMode === 'rest_cluster' && inBounds(zones[zoneId[i]], x[i], z[i])) {
        homeX[i] = x[i];
        homeY[i] = y[i];
        homeZ[i] = z[i];
      }
      setGoal(i, homeX[i], homeY[i], homeZ[i]);
    }
    if (behavior[i] === RETURN_ZONE && tick > stateSinceTick[i] && inBounds(zones[zoneId[i]], x[i], z[i])) {
      setBehavior(i, ROAM);
      if (idleBehaviorMode === 'rest_cluster') {
        setGoal(i, x[i], y[i], z[i]);
        restShiftTick[i] = tick + REST_SHIFT_MIN_TICKS + ((id[i] * 53) % REST_SHIFT_SPAN_TICKS);
      } else {
        selectRoam(i);
      }
    } else if (behavior[i] === ROAM) {
      if (idleBehaviorMode === 'rest_cluster') {
        if (tick >= restShiftTick[i]) {
          restShiftTick[i] = tick + REST_SHIFT_MIN_TICKS + ((id[i] * 53 + tick) % REST_SHIFT_SPAN_TICKS);
          selectRestMicroShift(i);
        }
      } else if (
        square(x[i] - targetX[i]) + square(z[i] - targetZ[i]) < 0.4 ||
        (planType[i] < 0 && tick >= planTick[i] + 1)
      ) {
        selectRoam(i);
      }
    }
  }

  function rebuildCrowd() {
    gridGen++;
    if (gridGen >= 0x7fffffff) {
      cellGen.fill(0);
      densityGen.fill(0);
      gridGen = 1;
    }
    const gen = gridGen;
    crowdMembers.fill(0, 0, state.count);
    totalSleepingRoam = 0;
    for (let i = 0; i < state.count; i++) {
      if (!isAlive(i)) continue;
      crowdMembers[i] = 1;
      const px = x[i], pz = z[i];
      const ix = Math.floor(px / NEIGHBOR_M), iz = Math.floor(pz / NEIGHBOR_M);
      occupantX[i] = ix;
      occupantZ[i] = iz;
      const bucket = hashCell(ix, iz);
      if (cellGen[bucket] !== gen) {
        cellGen[bucket] = gen;
        head[bucket] = -1;
        cellCoordX[bucket] = ix;
        cellCoordZ[bucket] = iz;
        cellCount[bucket] = 1;
        cellRoamCount[bucket] = 0;
      } else if (cellCoordX[bucket] === ix && cellCoordZ[bucket] === iz) {
        if (cellCount[bucket] < 65535) cellCount[bucket]++;
      }
      const dIx = ix >> 1, dIz = iz >> 1;
      const dBucket = hashCell(dIx, dIz);
      if (densityGen[dBucket] !== gen) {
        densityGen[dBucket] = gen;
        densityCoordX[dBucket] = dIx;
        densityCoordZ[dBucket] = dIz;
        densityCount[dBucket] = 1;
        densityRoamCount[dBucket] = 0;
      } else if (densityCoordX[dBucket] === dIx && densityCoordZ[dBucket] === dIz) {
        if (densityCount[dBucket] < 65535) densityCount[dBucket]++;
      }
      if (behavior[i] === ROAM && wakeTick[i] === 0) {
        if (cellRoamCount[bucket] < 65535) cellRoamCount[bucket]++;
        if (densityRoamCount[dBucket] < 65535) densityRoamCount[dBucket]++;
        totalSleepingRoam++;
      }
      next[i] = head[bucket];
      head[bucket] = i;
    }
    crowdBuiltTick = tick;
  }

  function sampleCellDensity(ix, iz) {
    const b = hashCell(ix, iz);
    return (cellGen[b] === gridGen && cellCoordX[b] === ix && cellCoordZ[b] === iz) ? cellCount[b] : 0;
  }

  function sampleCoarseDensity(dIx, dIz) {
    const b = hashCell(dIx, dIz);
    return (densityGen[b] === gridGen && densityCoordX[b] === dIx && densityCoordZ[b] === dIz) ? densityCount[b] : 0;
  }

  function sampleDensityAt(wx, wz) {
    return sampleCoarseDensity(Math.floor(wx / DENSITY_CELL_M), Math.floor(wz / DENSITY_CELL_M));
  }

  let outTargetX = 0, outTargetZ = 0;

  /**
   * SCAV-63：活载具车体 OBB 防侵入钳制（零堆分配）。
   * 若点 (px, pz) 落入任意活地面载具车体内部，则沿最近装甲外缘平滑推出至车体外侧；
   * pad 取 radii * 0.72 既保证中心点永不钻入车体，又兼容 meleeReachM=0 的贴甲近战契约。
   */
  function clampOutOfTargets(px, pz, pad, limit) {
    let nx = px, nz = pz;
    let adjusted = false;
    for (let t = 0; t < targetCount; t++) {
      const target = targetSlots[t];
      if (target.halfLength <= 0) continue;
      const tdx = nx - target.x;
      const tdz = nz - target.z;
      const maxR = target.halfWidth + target.halfLength + pad;
      if (tdx * tdx + tdz * tdz > maxR * maxR) continue;
      const { cos, sin } = target;
      const hw = target.halfWidth + pad;
      const hl = target.halfLength + pad;
      const lx = tdx * cos - tdz * sin;
      const lz = tdx * sin + tdz * cos;
      if (Math.abs(lx) < hw && Math.abs(lz) < hl) {
        const penX = hw - Math.abs(lx);
        const penZ = hl - Math.abs(lz);
        let nlx = lx, nlz = lz;
        if (penX <= penZ) nlx = lx >= 0 ? hw : -hw;
        else nlz = lz >= 0 ? hl : -hl;
        nx = clamp(target.x + nlx * cos + nlz * sin, limit.minX + EPS, limit.maxX - EPS);
        nz = clamp(target.z - nlx * sin + nlz * cos, limit.minZ + EPS, limit.maxZ - EPS);
        adjusted = true;
      }
    }
    outTargetX = nx;
    outTargetZ = nz;
    return adjusted;
  }

  /**
   * SCAV-63：单实体硬位置投影安全落地（零堆分配、OBB 扫掠防穿墙、活载具车体防侵入、静稳态同步锚点防抽搐）。
   */
  function applyPbdNudge(idx, ddx, ddz) {
    const beh = behavior[idx];
    const limit = beh === ROAM ? zones[zoneId[idx]] : bounds;
    const px = x[idx], py = y[idx], pz = z[idx];
    let nx = clamp(px + ddx, limit.minX + EPS, limit.maxX - EPS);
    let nz = clamp(pz + ddz, limit.minZ + EPS, limit.maxZ - EPS);
    if (targetCount > 0 && clampOutOfTargets(nx, nz, Math.max(0.05, radii[idx] * 0.72), limit)) {
      nx = outTargetX;
      nz = outTargetZ;
    }
    let mx = nx - px, mz = nz - pz;
    if (mx * mx + mz * mz < 1e-8) return false;
    let ny = support(nx, nz, py);
    if (obbs.hasObbs) {
      const r = radii[idx] + EPS;
      const h = heights[idx];
      if (!Number.isFinite(ny) || obbs.sweep(px, py, pz, mx, ny - py, mz, r, h, false) !== Infinity) {
        // 贴墙斜向受阻时零分配「主轴优先 → 次轴兜底」双轴切线滑移，水平墙与竖直墙对称无死角且严格零穿墙
        let slid = false;
        const xFirst = Math.abs(mx) >= Math.abs(mz);
        for (let attempt = 0; attempt < 2 && !slid; attempt++) {
          const tryAxisX = (attempt === 0) ? xFirst : !xFirst;
          if (tryAxisX) {
            if (Math.abs(mx) <= 1e-4) continue;
            const sx = clamp(px + mx, limit.minX + EPS, limit.maxX - EPS);
            const smx = sx - px;
            if (Math.abs(smx) <= 1e-4) continue;
            const sny = support(sx, pz, py);
            if (Number.isFinite(sny) && obbs.sweep(px, py, pz, smx, sny - py, 0, r, h, false) === Infinity) {
              nx = sx; nz = pz; ny = sny; slid = true;
            }
          } else {
            if (Math.abs(mz) <= 1e-4) continue;
            const sz = clamp(pz + mz, limit.minZ + EPS, limit.maxZ - EPS);
            const smz = sz - pz;
            if (Math.abs(smz) <= 1e-4) continue;
            const sny = support(px, sz, py);
            if (Number.isFinite(sny) && obbs.sweep(px, py, pz, 0, sny - py, smz, r, h, false) === Infinity) {
              nx = px; nz = sz; ny = sny; slid = true;
            }
          }
        }
        if (!slid) return false;
      }
    } else if (!Number.isFinite(ny)) {
      return false;
    }
    x[idx] = nx;
    y[idx] = ny;
    z[idx] = nz;
    if (hasTerrain) {
      slotNormalY[idx] = support.normalY;
      slotWaterDepth[idx] = support.waterDepth;
    }
    // 若实体已处于停靠/警戒状态，同步更新停靠锚点避免被推离后误唤醒 IDLE->MOVE 抽搐
    if ((beh === SEARCH || beh === INVESTIGATE_SOUND || (idleBehaviorMode === 'rest_cluster' && beh === ROAM)) &&
      square(targetX[idx] - px) + square(targetZ[idx] - pz) <= 0.16) {
      targetX[idx] = nx;
      targetY[idx] = ny;
      targetZ[idx] = nz;
    }
    return true;
  }

  function nextPbdPassToken() {
    pbdPassSeq++;
    if (pbdPassSeq >= 0x7fffffff) {
      pbdActiveGen.fill(0);
      pbdPassSeq = 1;
    }
    return pbdPassSeq;
  }

  function pbdAccumulateEntity(i, pass, passToken, curGen) {
    const ix = occupantX[i], iz = occupantZ[i];
    const xi = x[i], zi = z[i];
    const brI = bodyRadii[i];
    const py = y[i];
    const fastI = speed[i] >= 0.15;
    let checked = 0;
    const neighborCap = pass === 0 ? 14 : 10;
    for (let oz = -1; oz <= 1 && checked < neighborCap; oz++) {
      const nz = iz + oz;
      for (let ox = -1; ox <= 1 && checked < neighborCap; ox++) {
        const nx = ix + ox;
        const b = hashCell(nx, nz);
        if (cellGen[b] !== curGen || cellCount[b] === 0) continue;
        for (let j = head[b]; j >= 0 && checked < neighborCap; j = next[j]) {
          if (j === i) continue;
          // 仅当同伴 j 也在本轮参与扫描时才用 j < i 去重；若 j 本轮休眠/被跳过，则必须由活跃方 i 主动解算（消除动撞静漏检！）
          if (j < i && pbdActiveGen[j] === passToken) continue;
          if (occupantX[j] !== nx || occupantZ[j] !== nz) continue;
          if (Math.abs(y[j] - py) > 1.5) continue;
          checked++;
          const dx = xi - x[j];
          const dz = zi - z[j];
          const minD = brI + bodyRadii[j];
          const d2 = dx * dx + dz * dz;
          if (d2 >= minD * minD) continue;
          const fastJ = speed[j] >= 0.15;
          let ux, uz, pen;
          if (d2 > 1e-8) {
            const d = Math.sqrt(d2);
            pen = minD - d;
            if (!fastI && !fastJ && pen < 0.03) continue;
            ux = dx / d;
            uz = dz / d;
          } else {
            const ang = (Math.imul(id[i], 2654435761) >>> 0) * 2.399963229728653;
            ux = Math.cos(ang);
            uz = Math.sin(ang);
            pen = minD * 0.55;
          }
          const stiff = (!fastI && !fastJ) ? 0.56 : (pass === 0 ? 0.96 : 0.86);
          const totalPush = pen * stiff;
          let wI = 0.5, wJ = 0.5;
          if (fastI && !fastJ) { wI = 0.72; wJ = 0.28; }
          else if (!fastI && fastJ) { wI = 0.28; wJ = 0.72; }
          const pxI = ux * totalPush * wI;
          const pzI = uz * totalPush * wI;
          const pxJ = -ux * totalPush * wJ;
          const pzJ = -uz * totalPush * wJ;
          if (pbdMovedMask[i] === 0) {
            pbdMovedMask[i] = 1;
            pbdDx[i] = pxI;
            pbdDz[i] = pzI;
            pbdHotList[pbdHotCount++] = i;
          } else {
            pbdDx[i] += pxI;
            pbdDz[i] += pzI;
          }
          if (pbdMovedMask[j] === 0) {
            pbdMovedMask[j] = 1;
            pbdDx[j] = pxJ;
            pbdDz[j] = pzJ;
            pbdHotList[pbdHotCount++] = j;
          } else {
            pbdDx[j] += pxJ;
            pbdDz[j] += pzJ;
          }
        }
      }
    }
  }

  function pbdFlushHotList(collectPass1, pass1Cap) {
    const maxPush = MAX_PBD_PUSH_PER_TICK * 1.5;
    for (let k = 0; k < pbdHotCount; k++) {
      const idx = pbdHotList[k];
      let dx = pbdDx[idx], dz = pbdDz[idx];
      pbdMovedMask[idx] = 0;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1e-6) continue;
      if (collectPass1 && lenSq >= 0.0012 && pbdPass1NeedCount < pass1Cap) {
        pbdPass1List[pbdPass1NeedCount++] = idx;
      }
      if (lenSq > maxPush * maxPush) {
        const s = maxPush / Math.sqrt(lenSq);
        dx *= s;
        dz *= s;
      }
      applyPbdNudge(idx, dx, dz);
    }
  }

  /**
   * SCAV-63：后置对称成对 PBD 硬位置投影（Post-Move Symmetric Batch Solver）。
   * - 首轮按 1.0m 紧凑空间网格对接触对 (i, j) 对称累积位移至 pbdDx/pbdDz，每实体每轮仅执行 1 次 OBB 扫掠落地（较逐对扫墙快 4~8×）；
   * - 仅对实际发生硬碰撞的热点实体列表 pbdHotList 落地与复核，且万人远端稀疏格遵循 simStride 分频；
   * - 配合亚厘米静区死区、停靠锚点同移与零 yaw/clip 扰动，同时满足零重叠与 1k/5k/20k 全部 P95 红线。
   */
  function solveHardBodyCollisions() {
    const n = state.count;
    if (n <= 4) return;
    const isLargeHorde = n > FLUID_MODE_THRESHOLD;
    const isMegaHorde = n > 8000;
    const isRestCluster = idleBehaviorMode === 'rest_cluster';
    rebuildCrowd();
    const curGen = gridGen;
    const maxPasses = (obbs.hasObbs && n <= 1200) ? 1 : 2;
    const pass1Cap = isMegaHorde ? 1200 : n;
    pbdHotCount = 0;

    // Pass 0：先标记本轮全部活跃参与实体，优先走廉价分频/休眠过滤，再做数学完备的外侧 2m 粗格剪枝（零跨缝漏检）
    const pass0Token = nextPbdPassToken();
    let activeCount = 0;
    for (let i = 0; i < n; i++) {
      if (!isAlive(i)) continue;
      const ix = occupantX[i], iz = occupantZ[i];
      const bSelf = hashCell(ix, iz);
      const cSelf = (cellGen[bSelf] === curGen && cellCoordX[bSelf] === ix && cellCoordZ[bSelf] === iz) ? cellCount[bSelf] : 0;
      if (isLargeHorde) {
        const st = simStride[i] || 1;
        // 优先跳过远端静默休眠与低频分频稀疏实体，避免无谓粗格哈希查表（万人级 P95 关键）
        if (cSelf <= 1 && speed[i] < 0.06 && settleTicks[i] === 0 &&
          behavior[i] === ROAM && wakeTick[i] === 0 && isRestCluster) {
          continue;
        }
        if (st > 1 && cSelf <= 1 && ((tick + i) % st) !== 0) continue;
        if (isMegaHorde && st >= 3 && cSelf <= 1 && ((tick + i) & 1) !== 0) continue;
      }
      if (cSelf <= 1 && bodyRadii[i] <= 0.50) {
        const dIx = ix >> 1, dIz = iz >> 1;
        const dbSelf = hashCell(dIx, dIz);
        const dSelf = (densityGen[dbSelf] === curGen && densityCoordX[dbSelf] === dIx && densityCoordZ[dbSelf] === dIz) ? densityCount[dbSelf] : 0;
        if (dSelf <= 1) {
          // 查实体所属象限紧邻外侧 3 个 2m 粗格 + 同轴对角 2 个粗格仅需判外侧 3 格？不：
          // 紧邻 1m 邻域 3x3 只可能落在 (dIx, dIz) 自身及外侧 3 个 2m 粗格内！
          // 证明：若 ix=2k（左半），ix-1=2k-1（dIx-1），ix+1=2k+1（仍在 dIx 内！）——故 3x3 全部 9 个 1m 细格 100% 严格包含在这 4 个 2m 粗格中！
          const sx = (ix & 1) ? 1 : -1;
          const sz = (iz & 1) ? 1 : -1;
          if (
            sampleCoarseDensity(dIx + sx, dIz) === 0 &&
            sampleCoarseDensity(dIx, dIz + sz) === 0 &&
            sampleCoarseDensity(dIx + sx, dIz + sz) === 0
          ) {
            continue;
          }
        }
      }
      pbdActiveGen[i] = pass0Token;
      pbdPass1List[activeCount++] = i;
    }

    for (let k = 0; k < activeCount; k++) {
      pbdAccumulateEntity(pbdPass1List[k], 0, pass0Token, curGen);
    }

    if (pbdHotCount === 0) return;
    pbdPass1NeedCount = 0;
    pbdFlushHotList(maxPasses > 1, pass1Cap);

    // Pass 1：仅对首轮发生强挤推（>= 3.5cm）的高压缩热点实体做第 2 轮精确收口，兼顾零重叠与 5k/20k 帧预算
    if (maxPasses > 1 && pbdPass1NeedCount > 0) {
      const pass1Token = nextPbdPassToken();
      for (let k = 0; k < pbdPass1NeedCount; k++) {
        pbdActiveGen[pbdPass1List[k]] = pass1Token;
      }
      pbdHotCount = 0;
      for (let k = 0; k < pbdPass1NeedCount; k++) {
        pbdAccumulateEntity(pbdPass1List[k], 1, pass1Token, curGen);
      }
      if (pbdHotCount > 0) pbdFlushHotList(false, pass1Cap);
    }
  }

  /**
   * Continuum Crowds 后排万人洪流密度梯度排斥（纯 O(1) 四向粗网格密度梯度，近距硬碰撞已由后置 PBD 统一兜底）。
   */
  function avoidFluid(i) {
    const ix = occupantX[i], iz = occupantZ[i];
    const dIx = ix >> 1, dIz = iz >> 1;
    const dL = sampleCoarseDensity(dIx - 1, dIz);
    const dR = sampleCoarseDensity(dIx + 1, dIz);
    const dD = sampleCoarseDensity(dIx, dIz - 1);
    const dU = sampleCoarseDensity(dIx, dIz + 1);
    crowdX[i] = clamp((dL - dR) * 0.26, -0.85, 0.85);
    crowdZ[i] = clamp((dD - dU) * 0.26, -0.85, 0.85);
    alignX[i] = alignZ[i] = 0;
    sepX[i] = sepZ[i] = 0;
  }

  function avoid(i) {
    const px = x[i], pz = z[i], py = y[i], brI = bodyRadii[i];
    const isAggroMove = behavior[i] === CHASE || behavior[i] === INVESTIGATE_SOUND;
    const isSlowOrIdle = speed[i] < 0.35;
    const softPad = isAggroMove ? 0.38 : 0.34;
    const range = brI + (maxBodyRadius > 0.55 ? maxBodyRadius + softPad : (isAggroMove ? 0.82 : 0.90));
    const minX = Math.floor((px - range) / NEIGHBOR_M), maxX = Math.floor((px + range) / NEIGHBOR_M);
    const minZ = Math.floor((pz - range) / NEIGHBOR_M), maxZ = Math.floor((pz + range) / NEIGHBOR_M);
    let ax = 0, az = 0, pxPush = 0, pzPush = 0, alx = 0, alz = 0;
    let alignCnt = 0, hardHits = 0, deepHits = 0, visited = 0;
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        const nb = hashCell(ix, iz);
        if (cellGen[nb] !== gridGen) continue;
        for (let j = head[nb]; j >= 0 && visited < 28; j = next[j]) {
          if (!(flags[j] & ALIVE)) continue;
          if (hp[j] <= 0 || behavior[j] === DEAD) continue;
          if (i === j || occupantX[j] !== ix || occupantZ[j] !== iz || Math.abs(y[j] - py) > 1.5) continue;
          visited++;
          const dx = px - x[j], dz = pz - z[j], d2 = dx * dx + dz * dz;
          const brJ = bodyRadii[j];
          const hardMin = brI + brJ;
          const hardMinSq = hardMin * hardMin;
          const softLimit = hardMin + softPad;
          if (d2 < hardMinSq) {
            hardHits++;
            if (d2 > 1e-8) {
              const d = Math.sqrt(d2);
              const invD = 1 / d;
              const pen = hardMin - d;
              const isDeepPen = d < hardMin - 0.10;
              if (isDeepPen) deepHits++;
              // 静止/低速态在安全死区 [hardMin-0.10, hardMin] 内采用温和阻尼，彻底消除拥挤静区的弹簧抽搐振荡
              const damp = (isSlowOrIdle && !isDeepPen) ? 0.22 : 1.0;
              const pushShare = clamp(brJ / (brI + brJ), 0.18, 0.82) * 1.15 * damp;
              pxPush += dx * invD * pen * pushShare;
              pzPush += dz * invD * pen * pushShare;
              const softStrength = (1 - d / softLimit) * invD;
              ax += dx * softStrength;
              az += dz * softStrength;
              if (isDeepPen && behavior[j] === ROAM && speed[j] < 0.05 && settleTicks[j] < 14) {
                settleTicks[j] = 14;
              }
            } else {
              deepHits++;
              // 完全同心重合：按实体稳定 ID 黄金角确定性弹开，零随机保证逐位复现
              const ang = ((id[i] * 2654435761) >>> 0) * 2.399963229728653;
              pxPush += Math.cos(ang) * 0.22;
              pzPush += Math.sin(ang) * 0.22;
              ax += Math.cos(ang);
              az += Math.sin(ang);
              if (behavior[j] === ROAM && speed[j] < 0.05 && settleTicks[j] < 14) {
                settleTicks[j] = 14;
              }
            }
          } else if (d2 < softLimit * softLimit) {
            const d = Math.sqrt(d2), strength = (1 - d / softLimit) / d;
            ax += dx * strength;
            az += dz * strength;
            if (isAggroMove && d2 < 2.25 && speed[j] > 0.5) {
              alx += vx[j];
              alz += vz[j];
              alignCnt++;
            }
          }
        }
      }
    }
    crowdX[i] = clamp(ax, -0.85, 0.85);
    crowdZ[i] = clamp(az, -0.85, 0.85);
    if (hardHits > 0) {
      const pLen = Math.hypot(pxPush, pzPush);
      if (pLen < 0.008) {
        // 亚厘米级残余推力直接归零，确保拥挤区彻底收敛静止
        sepX[i] = sepZ[i] = 0;
      } else {
        if (pLen > MAX_PBD_PUSH_PER_TICK) {
          const k = MAX_PBD_PUSH_PER_TICK / pLen;
          pxPush *= k;
          pzPush *= k;
        }
        sepX[i] = pxPush;
        sepZ[i] = pzPush;
        if (deepHits > 0 && settleTicks[i] < 14) settleTicks[i] = 14;
      }
      // 身边发生硬碰撞时立即关闭同向流场对齐，避免把密集群体拉成细长直线队列
      alignX[i] = alignZ[i] = 0;
    } else {
      sepX[i] = sepZ[i] = 0;
      if (alignCnt > 0) {
        const len = Math.hypot(alx, alz);
        if (len > 1e-4) {
          alignX[i] = alx / len;
          alignZ[i] = alz / len;
        } else {
          alignX[i] = alignZ[i] = 0;
        }
      } else {
        alignX[i] = alignZ[i] = 0;
      }
    }
  }

  function syncMudCraters(data, count = 0, version = -1) {
    if (disposed) return 0;
    if (version >= 0 && version === mudCraterVersion) return mudCraterCount;
    mudCraterVersion = version;
    const rawCount = data ? clamp(count | 0, 0, Math.min(MAX_MUD_CRATERS, Math.floor(data.length / 5))) : 0;
    let written = 0;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < rawCount; k++) {
      const sOff = k * 5;
      const cx = data[sOff], cz = data[sOff + 1];
      const coreR2 = data[sOff + 2], outerR2 = data[sOff + 3], minScale = data[sOff + 4];
      if (!Number.isFinite(cx) || !Number.isFinite(cz) || !Number.isFinite(outerR2) || outerR2 <= 0) continue;
      const safeCoreR2 = Number.isFinite(coreR2) && coreR2 >= 0 ? Math.min(coreR2, outerR2) : 0;
      const safeMinScale = clamp(Number.isFinite(minScale) ? minScale : HORDE_TERRAIN_RULES.heavyMudMinScale,
        HORDE_TERRAIN_RULES.minCombinedSpeedScale, 1.0);
      const dOff = written * 5;
      mudCraterData[dOff] = cx;
      mudCraterData[dOff + 1] = cz;
      mudCraterData[dOff + 2] = safeCoreR2;
      mudCraterData[dOff + 3] = outerR2;
      mudCraterData[dOff + 4] = safeMinScale;
      const outerR = Math.sqrt(outerR2);
      if (cx - outerR < minX) minX = cx - outerR;
      if (cx + outerR > maxX) maxX = cx + outerR;
      if (cz - outerR < minZ) minZ = cz - outerR;
      if (cz + outerR > maxZ) maxZ = cz + outerR;
      written++;
    }
    mudCraterCount = written;
    mudMinX = minX;
    mudMaxX = maxX;
    mudMinZ = minZ;
    mudMaxZ = maxZ;
    return mudCraterCount;
  }

  function sampleMudCraterScale(px, pz) {
    if (mudCraterCount === 0 || px < mudMinX || px > mudMaxX || pz < mudMinZ || pz > mudMaxZ) return 1.0;
    let best = 1.0;
    for (let k = 0, off = 0; k < mudCraterCount; k++, off += 5) {
      const dx = px - mudCraterData[off];
      const dz = pz - mudCraterData[off + 1];
      const d2 = dx * dx + dz * dz;
      const outerR2 = mudCraterData[off + 3];
      if (d2 >= outerR2) continue;
      const coreR2 = mudCraterData[off + 2];
      const minS = mudCraterData[off + 4];
      const s = d2 <= coreR2
        ? minS
        : minS + (1.0 - minS) * ((d2 - coreR2) / Math.max(1e-4, outerR2 - coreR2));
      if (s < best) best = s;
    }
    return best;
  }

  function computeTerrainSpeedScale(i, px, py, pz, ty) {
    let total = 1.0;
    if (hasTerrain) {
      const ny = slotNormalY[i];
      if (ny < HORDE_TERRAIN_RULES.slopeFlatNormalY) {
        const st = clamp(
          (HORDE_TERRAIN_RULES.slopeFlatNormalY - ny) /
          (HORDE_TERRAIN_RULES.slopeFlatNormalY - HORDE_TERRAIN_RULES.slopeMinNormalY),
          0, 1,
        );
        const grad = slotSlopeGrad[i];
        const isUphill = grad > 0.03 || (Math.abs(grad) <= 0.03 && (ty - py) > 0.15);
        const isDownhill = grad < -0.03 || (Math.abs(grad) <= 0.03 && (ty - py) < -0.15);
        const minScale = isUphill
          ? HORDE_TERRAIN_RULES.slopeUphillMinScale
          : (isDownhill ? HORDE_TERRAIN_RULES.slopeDownhillMinScale : HORDE_TERRAIN_RULES.slopeCrossMinScale);
        total *= 1.0 - st * (1.0 - minScale);
      }
      const wd = slotWaterDepth[i];
      if (wd > HORDE_TERRAIN_RULES.shallowWaterStartM) {
        const wt = clamp(
          (wd - HORDE_TERRAIN_RULES.shallowWaterStartM) /
          (HORDE_TERRAIN_RULES.deepWaterBlockM - HORDE_TERRAIN_RULES.shallowWaterStartM),
          0, 1,
        );
        total *= 1.0 - wt * (1.0 - HORDE_TERRAIN_RULES.shallowWaterMinScale);
      }
    }
    if (mudCraterCount > 0) {
      total *= sampleMudCraterScale(px, pz);
    }
    return total < HORDE_TERRAIN_RULES.minCombinedSpeedScale
      ? HORDE_TERRAIN_RULES.minCombinedSpeedScale
      : total;
  }

  function recordTerrainAfterMove(i, px, py, pz, nx, ny, nz) {
    if (!hasTerrain) return;
    slotNormalY[i] = support.normalY;
    slotWaterDepth[i] = support.waterDepth;
    const horiz = Math.hypot(nx - px, nz - pz);
    if (horiz > 0.01) {
      slotSlopeGrad[i] = slotSlopeGrad[i] * 0.6 + ((ny - py) / horiz) * 0.4;
    }
    if (!detour[i] && (support.waterDepth > HORDE_TERRAIN_RULES.shallowWaterDetourM ||
        support.normalY < HORDE_TERRAIN_RULES.slopeDetourNormalY)) {
      detour[i] = 1;
      planTick[i] = Math.min(planTick[i], tick + 1);
    }
  }

  function move(i, px, py, pz, dx, dz, limit) {
    let toX = clamp(px + dx, limit.minX + EPS, limit.maxX - EPS);
    let toZ = clamp(pz + dz, limit.minZ + EPS, limit.maxZ - EPS);
    if (targetCount > 0 && clampOutOfTargets(toX, toZ, Math.max(0.05, radii[i] * 0.72), limit)) {
      toX = outTargetX;
      toZ = outTargetZ;
    }
    let toY = support(toX, toZ, py);
    if (!supportsStep(toY, py)) {
      detour[i] = 1;
      planTick[i] = Math.min(planTick[i], tick + 1);
      // SCAV-80：水岸/陡崖斜向触边时尝试单轴干岸切向滑移，避免建场首帧原地卡顿
      if (!hasTerrain) return;
      const mx = toX - px, mz = toZ - pz;
      const xFirst = Math.abs(mx) >= Math.abs(mz);
      let slid = false;
      for (let attempt = 0; attempt < 2 && !slid; attempt++) {
        if ((attempt === 0) ? xFirst : !xFirst) {
          if (Math.abs(mx) <= 1e-4) continue;
          const sy = support(toX, pz, py);
          if (supportsStep(sy, py)) { toZ = pz; toY = sy; slid = true; }
        } else {
          if (Math.abs(mz) <= 1e-4) continue;
          const sy = support(px, toZ, py);
          if (supportsStep(sy, py)) { toX = px; toY = sy; slid = true; }
        }
      }
      if (!slid) return;
    }
    if (!obbs.hasObbs) {
      x[i] = toX;
      y[i] = toY;
      z[i] = toZ;
      recordTerrainAfterMove(i, px, py, pz, toX, toY, toZ);
      return;
    }
    dx = toX - px;
    dz = toZ - pz;
    const radius = radii[i] + EPS, height = heights[i];
    const contact = obbs.sweep(px, py, pz, dx, toY - py, dz, radius, height, true);
    if (contact === Infinity) {
      x[i] = toX;
      y[i] = toY;
      z[i] = toZ;
      recordTerrainAfterMove(i, px, py, pz, toX, toY, toZ);
      return;
    }
    const nx = obbs.normalX, nz = obbs.normalZ;
    const fraction = Math.max(0, contact - 0.025);
    const touchX = px + dx * fraction, touchZ = pz + dz * fraction;
    const touchY = support(touchX, touchZ, py);
    if (!supportsStep(touchY, py)) return;
    x[i] = touchX;
    y[i] = touchY;
    z[i] = touchZ;
    recordTerrainAfterMove(i, px, py, pz, touchX, touchY, touchZ);
    const normal = Math.min(0, nx * dx + nz * dz);
    const slideX = clamp(touchX + (dx - normal * nx) * (1 - fraction), limit.minX + EPS, limit.maxX - EPS);
    const slideZ = clamp(touchZ + (dz - normal * nz) * (1 - fraction), limit.minZ + EPS, limit.maxZ - EPS);
    toY = support(slideX, slideZ, touchY);
    if (supportsStep(toY, py) && obbs.sweep(touchX, touchY, touchZ, slideX - touchX, toY - touchY,
      slideZ - touchZ, radius, height, true) === Infinity &&
      obbs.sweep(px, py, pz, slideX - px, toY - py, slideZ - pz, radius, height, true) === Infinity) {
      x[i] = slideX;
      y[i] = toY;
      z[i] = slideZ;
      recordTerrainAfterMove(i, px, py, pz, slideX, toY, slideZ);
    }
    planTick[i] = Math.min(planTick[i], tick + 1 + (id[i] & 3));
  }

  /**
   * SCAV-78：高机动 Runner 追击行驶载具时的前向速度提前量斜插截击点（零堆分配）。
   * 仅在拦截距离带内且提前点落于 Runner 前方半球且通行合法时返回 true。
   */
  function computePursuitLead(i, curTarget, px, py, pz, dx, dz, realDistSq) {
    const tvx = curTarget.vx, tvz = curTarget.vz;
    const tSpeedSq = tvx * tvx + tvz * tvz;
    if (tSpeedSq <= LEAD_MIN_TARGET_SPEED_SQ) return false;
    const tSpeed = Math.sqrt(tSpeedSq);
    const tux = tvx / tSpeed, tuz = tvz / tSpeed;
    // 正面来车锥区直冲守卫（约 41° 迎头锥内回退直追真实车体，侧翼仍照常斜切截击）
    const relX = curTarget.x - px, relZ = curTarget.z - pz;
    const relDist = Math.hypot(relX, relZ);
    if (relDist > 1e-3 && (relX * tux + relZ * tuz) < -0.75 * relDist) return false;
    const realDist = Math.sqrt(realDistSq);
    const leadSec = clamp(realDist / Math.max(4.5, SPEED[roleIdx[i]] + tSpeed * 0.45), 0.15, 1.05);
    const rawLeadX = curTarget.x + tvx * leadSec;
    const rawLeadZ = curTarget.z + tvz * leadSec;
    // 先对裸预测点做前向半球守卫，消除侧翼展宽在边界处掩盖负向点积的问题
    if ((rawLeadX - px) * dx + (rawLeadZ - pz) * dz <= 0) return false;
    const wing = (turnSide[i] || ((id[i] & 1) ? 1 : -1)) * 1.2;
    const leadX = clamp(rawLeadX - tuz * wing, bounds.minX + EPS, bounds.maxX - EPS);
    const leadZ = clamp(rawLeadZ + tux * wing, bounds.minZ + EPS, bounds.maxZ - EPS);
    const leadY = support(leadX, leadZ, py);
    if (!Number.isFinite(leadY)) return false;
    if (obbs.hasObbs && obbs.sweep(leadX, leadY, leadZ, 0, 0, 0, radii[i] + EPS, heights[i], false) !== Infinity) {
      return false;
    }
    leadOutX = leadX;
    leadOutY = leadY;
    leadOutZ = leadZ;
    return true;
  }

  /**
   * SCAV-78：360° 铁桶切线合围转向求解（零堆分配）。
   * 围攻近距遇前方同伴拥堵时沿低密侧切线绕向车侧与车尾；高速追车（>=4m/s 且 >=6m）自动放行直追防失速。
   */
  function computeSurroundSteer(i, curTarget, px, pz, origUx, origUz, realDistSq, baseStride, stride) {
    const tvx = curTarget.vx, tvz = curTarget.vz;
    if (tvx * tvx + tvz * tvz >= 16.0 && realDistSq >= 36.0) return false;
    const radX = px - curTarget.x, radZ = pz - curTarget.z;
    const radLen = Math.hypot(radX, radZ);
    if (radLen <= 1e-3) return false;
    const rx = radX / radLen, rz = radZ / radLen;
    const txCw = rz, tzCw = -rx;
    const txCcw = -rz, tzCcw = rx;
    if (surroundDir[i] === 0 || tick >= surroundLockTick[i]) {
      const dCw = sampleDensityAt(px + txCw * 3.0, pz + tzCw * 3.0);
      const dCcw = sampleDensityAt(px + txCcw * 3.0, pz + tzCcw * 3.0);
      if (dCw + 1 < dCcw) surroundDir[i] = 1;
      else if (dCcw + 1 < dCw) surroundDir[i] = -1;
      else if (surroundDir[i] === 0) surroundDir[i] = turnSide[i] || ((id[i] & 1) ? 1 : -1);
      surroundLockTick[i] = tick + 24 + (id[i] & 15);
    }
    const sDir = surroundDir[i];
    const tangX = sDir > 0 ? txCw : txCcw;
    const tangZ = sDir > 0 ? tzCw : tzCcw;
    const sideDensity = sampleDensityAt(px + tangX * 1.8, pz + tangZ * 1.8);
    if (sideDensity >= DENSITY_SOFT_CAP + 2) return false;
    const realDist = Math.sqrt(realDistSq);
    const closeBias = 1.0 - clamp((realDist - 3.5) / 10.5, 0, 1);
    const tangGain = 0.85 + closeBias * 0.65;
    const radPull = 0.55 - closeBias * 0.12;
    surroundOutUx = origUx * radPull + tangX * tangGain;
    surroundOutUz = origUz * radPull + tangZ * tangGain;
    const minSlip = baseStride * clamp(0.62 + (DENSITY_SOFT_CAP - sideDensity) * 0.08, 0.52, 0.86);
    surroundOutStride = stride < minSlip ? minSlip : stride;
    return true;
  }

  function advance(i) {
    const px = x[i], py = y[i], pz = z[i];
    const role = roleIdx[i];
    let mode = behavior[i], unitId = 0;
    let curTarget = null;
    let tx = targetX[i], ty = targetY[i], tz = targetZ[i];
    if (mode === CHASE) {
      const slot = targetLookup[findTargetLookup(targetId[i])];
      if (slot > 0) {
        curTarget = targetSlots[slot - 1];
        unitId = curTarget.combatUnitId;
        offsetToTarget(curTarget, px, pz);
        tx = px + targetDx;
        ty = curTarget.y;
        tz = pz + targetDz;
        setGoal(i, tx, ty, tz);
      } else {
        targetId[i] = 0;
        lastTargetVx[i] = lastTargetVz[i] = 0;
        setBehavior(i, SEARCH);
        mode = SEARCH;
        // 载具爆毁/目标消失时，若已贴近原目标 3.5m 内则原地警戒停靠，不再往残骸中心硬挤
        if (state.count > 4 && square(tx - px) + square(tz - pz) <= 12.25) {
          tx = px;
          ty = py;
          tz = pz;
          setGoal(i, px, py, pz);
        }
      }
    }
    const domain = mode === ROAM ? zoneId[i] : -1;
    const limit = domain >= 0 ? zones[domain] : bounds;
    const spx = sepX[i], spz = sepZ[i];
    const sepSq = spx * spx + spz * spz;
    let dx = unitId ? targetDx : tx - px, dz = unitId ? targetDz : tz - pz;
    let distanceSq = dx * dx + dz * dz;
    const realDistSq = distanceSq;
    const goalDistSq = distanceSq;
    const attack = unitId > 0 && distanceSq <= square(meleeReachM + radii[i]) &&
      Math.abs(ty - py) <= meleeMaxHeightDeltaM &&
      (!obbs.hasObbs || obbs.sweep(px, py + heights[i] * 0.74, pz, dx, ty + 0.75 - py - heights[i] * 0.74,
        dz, 0, 0) === Infinity);
    if (attack) {
      meleeSlots[meleeCount] = i;
      meleeUnitIds[meleeCount++] = unitId;
      if (sepSq > 1e-6 || (targetCount > 0 && clampOutOfTargets(px, pz, Math.max(0.05, radii[i] * 0.72), limit))) {
        // 围攻载具时保持攻击动作与朝向，同时柔和推开重叠同伴并确保绝不滞留车体 OBB 内部
        move(i, px, py, pz, spx * 0.5, spz * 0.5, limit);
      }
      if (distanceSq > 1e-8) yaw[i] = Math.atan2(dx, dz);
      setClip(i, ATTACK);
      vx[i] = vz[i] = speed[i] = 0;
      stuckTicks[i] = 0;
      return;
    }
    // 三拍式爆炸节奏第 1 拍（波前抵达后 0~1.2s）：气浪波前扫过并滑行停稳前短暂硬直，不提前定身、不抹除目标
    if (blastPushDelayTicks[i] === 0 && tick < blastStunUntilTick[i]) {
      if (sepSq > 1e-6) {
        move(i, px, py, pz, spx * 0.5, spz * 0.5, limit);
      }
      if (blastPushRemTicks[i] === 0) {
        vx[i] = vz[i] = speed[i] = 0;
      }
      setClip(i, IDLE);
      return;
    }
    if (distanceSq <= 0.045) {
      if (sepSq > 1e-6) {
        move(i, px, py, pz, spx, spz, limit);
        if (mode === SEARCH || mode === INVESTIGATE_SOUND || (idleBehaviorMode === 'rest_cluster' && mode === ROAM)) {
          setGoal(i, x[i], y[i], z[i]);
        }
      } else if (settleTicks[i] > 0) {
        settleTicks[i]--;
      }
      setClip(i, IDLE);
      vx[i] = vz[i] = speed[i] = 0;
      stuckTicks[i] = 0;
      return;
    }
    // SCAV-78：高机动 Runner 追击行驶载具时叠加前向速度提前量斜插截击（仅作用于本步导航，不改写权威 lastKnown 与贴甲攻击判定）
    if (curTarget !== null && IS_RUNNER[role] === 1 &&
        realDistSq > LEAD_MIN_DIST_SQ && realDistSq < LEAD_MAX_DIST_SQ &&
        computePursuitLead(i, curTarget, px, py, pz, dx, dz, realDistSq)) {
      tx = leadOutX;
      ty = leadOutY;
      tz = leadOutZ;
      dx = tx - px;
      dz = tz - pz;
      distanceSq = dx * dx + dz * dz;
    }
    let pendingBuildGlide = false;
    if (obbs.hasObbs || detour[i]) {
      const wpDistSq = square(waypointX[i] - px) + square(waypointZ[i] - pz);
      const wpIsIntermediate = square(waypointX[i] - tx) + square(waypointZ[i] - tz) > 0.25;
      const nearWaypoint = planType[i] === 2 && wpDistSq < (wpIsIntermediate ? 0.36 : 0.10);
      if (tick >= planTick[i] || nearWaypoint || square(goalX[i] - tx) + square(goalZ[i] - tz) > 2) {
        if (tick >= lockUntil[i]) turnSide[i] = (id[i] & 1) ? 1 : -1;
        const plan = navigation.plan(px, py, pz, tx, ty, tz, bands[i], radii[i] + EPS, heights[i],
          domain, turnSide[i], detour[i]);
        planType[i] = plan;
        goalX[i] = tx;
        goalZ[i] = tz;
        planTick[i] = tick + (plan > 1 ? 36 : plan === 1 ? 18 + (id[i] & 15) : plan === 0 ? 1 : 30);
        if (plan > 0) {
          waypointX[i] = navigation.wayX;
          waypointZ[i] = navigation.wayZ;
          navWaitTicks[i] = 0;
        }
        if (plan === 2 && tick >= lockUntil[i]) {
          const cross = dx * (waypointZ[i] - pz) - dz * (waypointX[i] - px);
          if (Math.abs(cross) > Math.sqrt(distanceSq) * 0.7) {
            turnSide[i] = cross > 0 ? 1 : -1;
            lockUntil[i] = tick + 30;
          }
        }
      }
      if (planType[i] < 0) {
        unreachableCount++;
        navWaitTicks[i] = 0;
        if (sepSq > 1e-6) move(i, px, py, pz, spx, spz, limit);
        vx[i] = vz[i] = speed[i] = 0;
        setClip(i, IDLE);
        return;
      }
      if (planType[i] === 0) {
        // SCAV-79：跨块建场等待期内保持安全缓速滑行（经 move() 连续 OBB 扫掠护航），消除成片原地闪 IDLE 停顿
        if (navWaitTicks[i] < 255) navWaitTicks[i]++;
        if (navWaitTicks[i] <= 12) {
          const prevWpDistSq = square(waypointX[i] - px) + square(waypointZ[i] - pz);
          if (prevWpDistSq > 0.25) {
            dx = waypointX[i] - px;
            dz = waypointZ[i] - pz;
            distanceSq = prevWpDistSq;
            pendingBuildGlide = true;
          } else if (vx[i] * vx[i] + vz[i] * vz[i] > 0.25) {
            dx = vx[i];
            dz = vz[i];
            distanceSq = dx * dx + dz * dz;
            pendingBuildGlide = true;
          } else if (distanceSq > 0.25) {
            pendingBuildGlide = true;
          }
        }
        if (!pendingBuildGlide) {
          if (sepSq > 1e-6) move(i, px, py, pz, spx, spz, limit);
          vx[i] = vz[i] = speed[i] = 0;
          setClip(i, IDLE);
          return;
        }
      } else if (planType[i] > 1) {
        dx = waypointX[i] - px;
        dz = waypointZ[i] - pz;
        distanceSq = dx * dx + dz * dz;
      }
    }
    let desiredUx = 0, desiredUz = 0;
    let hasMoveIntent = false;
    let surroundActive = false;
    if (distanceSq > 1e-8) {
      const distance = Math.sqrt(distanceSq);
      const origUx = dx / distance, origUz = dz / distance;
      let moveSpeed = SPEED[role] * (mode === ROAM ? 0.57 : 1);
      if (pendingBuildGlide) moveSpeed *= 0.58;
      if (state.count > 4) {
        moveSpeed *= speedFactor[i];
        const gaitAmp = IS_RUNNER[role] ? 0.05 : 0.08;
        moveSpeed *= 1.0 + gaitAmp * (stepGaitSin * phaseCos[i] + stepGaitCos * phaseSin[i]);
        const spPrev = speed[i];
        if (mode === CHASE || mode === INVESTIGATE_SOUND) {
          const age = tick - stateSinceTick[i];
          if (age >= 0 && age < ACCEL_RAMP_TICKS && spPrev < moveSpeed * 0.90) {
            moveSpeed *= 0.50 + 0.50 * (age / ACCEL_RAMP_TICKS);
          }
        }
        if (spPrev > 0.5) {
          const turnDot = (vx[i] * origUx + vz[i] * origUz) / spPrev;
          if (turnDot < 0.7) {
            moveSpeed *= clamp(0.65 + (turnDot + 1.0) * 0.205, 0.65, 1.0);
          }
        }
      }
      if (hasTerrain || mudCraterCount > 0) {
        moveSpeed *= computeTerrainSpeedScale(i, px, py, pz, ty);
      }
      const baseStride = Math.min(distance, moveSpeed * FIXED_DT);
      let stride = baseStride;
      desiredUx = origUx;
      desiredUz = origUz;
      hasMoveIntent = true;
      let ux = origUx, uz = origUz;
      // SCAV-63：2.0m 不可压缩密度压强门禁——开阔地减速并向低密侧翼摊开包抄；狭窄绕障走廊（planType>1）采用柔和减速防堵门
      const aheadDensity = sampleDensityAt(px + origUx * 1.45, pz + origUz * 1.45);
      if (aheadDensity >= DENSITY_SOFT_CAP) {
        const pressure = clamp((aheadDensity - (DENSITY_SOFT_CAP - 1)) / 3.0, 0, 1);
        const inCorridor = planType[i] > 1;
        stride *= (1 - pressure * (inCorridor ? 0.34 : 0.70));
        const dLeft = sampleDensityAt(px + origUz * 1.65, pz - origUx * 1.65);
        const dRight = sampleDensityAt(px - origUz * 1.65, pz + origUx * 1.65);
        const flankDir = dLeft < dRight ? 1 : (dRight < dLeft ? -1 : (turnSide[i] || ((id[i] & 1) ? 1 : -1)));
        const flankGain = pressure * (inCorridor ? 0.38 : 0.92);
        ux += origUz * flankDir * flankGain;
        uz -= origUx * flankDir * flankGain;
      }
      // 前方同伴阻挡检测：主动减速并沿左右两翼摊开面阵，根治公路/草地细长纵队（人体蜈蚣）
      const pushDot = spx * origUx + spz * origUz;
      if (pushDot < -0.005) {
        const blockRatio = clamp(-pushDot / (MAX_PBD_PUSH_PER_TICK * 0.65), 0, 1);
        stride *= (1 - blockRatio * 0.85);
        const sidePush = spx * origUz - spz * origUx;
        const flankDir = Math.abs(sidePush) >= 0.01
          ? (sidePush > 0 ? 1 : -1)
          : (turnSide[i] || ((id[i] & 1) ? 1 : -1));
        const flankGain = blockRatio * 0.65;
        ux += origUz * flankDir * flankGain;
        uz -= origUx * flankDir * flankGain;
      }
      // SCAV-78：360° 铁桶切线合围（围攻近距遇前方拥堵时顺低密切线绕行车侧与车尾）
      if (curTarget !== null && planType[i] <= 1 && state.count > 4 &&
          realDistSq < SURROUND_RANGE_SQ && (aheadDensity >= 2 || pushDot < -0.008) &&
          computeSurroundSteer(i, curTarget, px, pz, origUx, origUz, realDistSq, baseStride, stride)) {
        ux = surroundOutUx;
        uz = surroundOutUz;
        stride = surroundOutStride;
        surroundActive = true;
      }
      // 全距离生效侧向避让（移除 0.55m 避让盲区）
      const sideways = crowdX[i] * origUz - crowdZ[i] * origUx;
      const strength = planType[i] > 1 ? 0.24 : (mode === CHASE || mode === INVESTIGATE_SOUND ? 0.56 : 0.62);
      ux += origUz * sideways * strength;
      uz -= origUx * sideways * strength;
      if ((mode === CHASE || mode === INVESTIGATE_SOUND) && (alignX[i] !== 0 || alignZ[i] !== 0)) {
        ux = ux * 0.92 + alignX[i] * 0.08;
        uz = uz * 0.92 + alignZ[i] * 0.08;
      }
      const uLen = Math.hypot(ux, uz);
      if (uLen > 1e-5) { ux /= uLen; uz /= uLen; }
      // 合并步进与全向 PBD 分离至单次 move()，100% 满足连续扫掠零穿墙
      move(i, px, py, pz, ux * stride + spx, uz * stride + spz, limit);
    } else if (sepSq > 1e-6) {
      move(i, px, py, pz, spx, spz, limit);
    }
    const mx = x[i] - px, mz = z[i] - pz;
    vx[i] = mx * 30;
    vz[i] = mz * 30;
    const moved = mx * mx + mz * mz;
    speed[i] = Math.sqrt(moved) * 30;
    if (moved > 0.00016) {
      if (settleTicks[i] < 12) settleTicks[i] = 12;
    } else if (settleTicks[i] > 0) {
      settleTicks[i]--;
    }
    // 仅在搜索态或「无活载具的爆炸残骸近圈且前方已有人墙」受堵时原地停稳（防残骸抽搐）；
    // 活跃枪声/诱饵/活载具推进中，或弹坑空腔尚未填平时绝不永久抹除目标，保证前排倒下后排立即顶上。
    const progress = hasMoveIntent ? (mx * desiredUx + mz * desiredUz) : 0;
    const curSoundSlot = soundSlot[i];
    const isIdleBlastSettle = mode === INVESTIGATE_SOUND && targetCount === 0 &&
      curSoundSlot >= 0 && soundIsBlast[curSoundSlot] === 1 && goalDistSq < 400 &&
      (goalDistSq <= 36 || !hasMoveIntent || sampleDensityAt(x[i] + desiredUx * 1.6, z[i] + desiredUz * 1.6) >= 2);
    const stallProgLimit = mode === SEARCH ? 0.022 : 0.025;
    if (state.count > 4 && (mode === SEARCH || isIdleBlastSettle) && goalDistSq < 576 && progress < stallProgLimit) {
      if (stuckTicks[i] < 255) stuckTicks[i]++;
      const stallLimit = mode === SEARCH ? 8 : 10;
      if (stuckTicks[i] >= stallLimit) {
        stuckTicks[i] = 0;
        setGoal(i, x[i], y[i], z[i]);
        vx[i] = vz[i] = speed[i] = 0;
        setClip(i, IDLE);
        return;
      }
    } else {
      stuckTicks[i] = 0;
    }
    // 朝向平滑限速 + 动作剪辑迟滞保持：杜绝微小 PBD 推力引发 180° 瞬移甩头与 IDLE<->MOVE 高频抽搐
    const curClip = clipCode[i];
    const isMovingClip = curClip === MOVE || curClip === MOVE_FAST;
    const targetMoveClip = resolveRoleClipCode(role, mode === CHASE ? MOVE_FAST : MOVE);
    const clipAge = tick - clipSinceTick[i];
    if (moved > 0.00050) {
      if (!hasMoveIntent || progress > 0.005 || surroundActive) {
        yaw[i] = steerYaw(yaw[i], Math.atan2(mx, mz), 0.20);
      }
      if (!isMovingClip) {
        if (mode === CHASE || clipAge >= 5) setClip(i, targetMoveClip);
      } else if (curClip !== targetMoveClip) {
        setClip(i, targetMoveClip);
      }
    } else if (isMovingClip && moved > 0.00016) {
      if (curClip !== targetMoveClip) setClip(i, targetMoveClip);
    } else if (curClip !== IDLE) {
      if (clipAge >= 5 || moved <= 1e-8) setClip(i, IDLE);
    }
  }

  function updateClusters() {
    groupCount.fill(0);
    groupX.fill(0);
    groupZ.fill(0);
    headingX.fill(0);
    headingZ.fill(0);
    groupRadius.fill(0);
    groupBody.fill(0);
    groupFlags.fill(0);
    groupRoles.fill(0);
    for (let i = 0; i < state.count; i++) {
      if (!(flags[i] & ALIVE)) continue;
      const group = homeGroup[i];
      if (groupCount[group]++ === 0) groupZone[group] = zoneId[i];
      groupX[group] += x[i];
      groupZ[group] += z[i];
      headingX[group] += vx[i];
      headingZ[group] += vz[i];
      groupRoles[group * ROLE_COUNT + roleIdx[i]]++;
      groupFlags[group] |= flags[i] & (ALIVE | ACTIVE | AGGRO | IN_COVER);
      if (radii[i] > groupBody[group]) groupBody[group] = radii[i];
    }
    for (let group = 0; group < clusterLimit; group++) {
      if (!groupCount[group]) continue;
      groupX[group] /= groupCount[group];
      groupZ[group] /= groupCount[group];
    }
    for (let i = 0; i < state.count; i++) {
      if (!(flags[i] & ALIVE)) continue;
      const g = homeGroup[i], dx = x[i] - groupX[g], dz = z[i] - groupZ[g];
      const r = dx * dx + dz * dz;
      if (r > groupRadius[g]) groupRadius[g] = r;
    }
    let count = 0;
    for (let g = 0; g < clusterLimit; g++) {
      if (!groupCount[g]) continue;
      const j = count++, first = g * ROLE_COUNT;
      let role = 0;
      for (let r = 1; r < ROLE_COUNT; r++) if (groupRoles[first + r] > groupRoles[first + role]) role = r;
      clusters.id[j] = g;
      clusters.zoneId[j] = groupZone[g];
      clusters.centerX[j] = groupX[g];
      clusters.centerZ[j] = groupZ[g];
      clusters.radiusM[j] = Math.sqrt(groupRadius[g]) + groupBody[g];
      clusters.headingYaw[j] = Math.atan2(headingX[g], headingZ[g]);
      clusters.aliveCount[j] = groupCount[g];
      clusters.representedCount[j] = groupCount[g];
      clusters.dominantRoleIdx[j] = role;
      clusters.flags[j] = groupFlags[g];
    }
    clusters.clusterCount = count;
  }

  function stepFixed() {
    if (disposed) return;
    const started = performance.now();
    tick = state.tick + 1;
    simTime = tick * FIXED_DT;
    const gaitAngle = tick * 0.14;
    stepGaitSin = Math.sin(gaitAngle);
    stepGaitCos = Math.cos(gaitAngle);
    meleeCount = stepCtx.meleeCount = 0;
    stepCtx.tick = tick;
    stepCtx.simTimeSec = simTime;
    const hooks = combatHooks;
    hooks?.beforeStep?.(stepCtx);
    const externalRemainsManaged = hooks?.externalRemainsManaged === true;
    navigation.budget = 4;
    unreachableCount = 0;
    updateSoundPool();
    updateTargetThreatAndCrowd();
    const crowdPhase = tick & 1;
    const forceAvoidAll = hasDeadCrowdMember();
    // 上一帧尾 solveHardBodyCollisions 已完成重建时直接复用，避免每步重复扫描两遍全量网格
    const refreshCrowd = crowdBuiltTick < tick - 1 || forceAvoidAll || state.count <= 4;
    if (refreshCrowd) rebuildCrowd();
    const runChainWake = (tick % 6) === 0;
    if (runChainWake) propagateChainWake();
    const dirty = seenNav !== navigation.version;
    seenNav = navigation.version;
    const isRestCluster = idleBehaviorMode === 'rest_cluster';
    const useHybridFluid = state.count > FLUID_MODE_THRESHOLD;
    for (let i = 0; i < state.count; i++) {
      prevX[i] = x[i];
      prevY[i] = y[i];
      prevZ[i] = z[i];
      if (!isAlive(i)) {
        finishDeath(i, externalRemainsManaged);
        continue;
      }
      if (initializedId[i] !== id[i]) initializeSlot(i);
      else if (bodyScale[i] !== scale[i] || bodyRole[i] !== roleIdx[i]) updateBody(i);
      if (dirty) {
        planTick[i] = 0;
        planType[i] = detour[i] = navWaitTicks[i] = 0;
      }
      const beh = behavior[i];
      const hasBlastWave = blastPushDelayTicks[i] > 0 || blastPushRemTicks[i] > 0;
      if (hasBlastWave) {
        if (blastPushDelayTicks[i] > 0) {
          blastPushDelayTicks[i]--;
        } else if (blastPushRemTicks[i] > 0) {
          const frac = blastPushRemTicks[i] / Math.max(1, blastPushTotalTicks[i]);
          const stepDx = blastPushVx[i] * frac * FIXED_DT;
          const stepDz = blastPushVz[i] * frac * FIXED_DT;
          if (applyPbdNudge(i, stepDx, stepDz)) {
            vx[i] = stepDx * 30;
            vz[i] = stepDz * 30;
            speed[i] = Math.hypot(vx[i], vz[i]);
          }
          blastPushRemTicks[i]--;
          if (settleTicks[i] < 14) settleTicks[i] = 14;
        }
      }
      const goalDx = targetX[i] - x[i], goalDz = targetZ[i] - z[i];
      const goalDistSq = goalDx * goalDx + goalDz * goalDz;
      const stationaryRest = isRestCluster && beh === ROAM && !hasBlastWave &&
        wakeTick[i] === 0 && goalDistSq <= 0.045;

      // 多级仿真步频（simStride）：前排交火区 30Hz、中后排推进潮 15Hz、远端 10Hz，万人级极远后潮 7.5Hz
      let stride = 1;
      let isFrontline = true;
      if (useHybridFluid) {
        isFrontline = hasBlastWave || beh === CHASE || beh === SEARCH || (beh === ROAM && settleTicks[i] > 0) ||
          (beh === INVESTIGATE_SOUND && goalDistSq < 1296); // 36m 内前排与麦浪受推区保持 30Hz 精细 PBD
        if (isFrontline) {
          stride = 1;
        } else if (state.count > 8000 && (stationaryRest || goalDistSq > 10000)) {
          stride = 4; // 万人级远端/静默 7.5Hz
        } else if (stationaryRest || goalDistSq > 14400) { // > 120m 远端或静默待机 10Hz
          stride = 3;
        } else {
          stride = 2; // 中后排洪流 15Hz
        }
      }
      simStride[i] = stride;

      // 降频跳步帧：保留丝滑惯性滑行（连续 OBB 扫掠零穿墙），但加入 2.0m 满格密度阻断防盲冲叠罗汉
      if (stride > 1 && !forceAvoidAll && ((tick + i) % stride) !== 0) {
        if (!stationaryRest) {
          const sp = speed[i];
          if (sp > 0.08) {
            const limit = beh === ROAM ? zones[zoneId[i]] : bounds;
            const rawX = vx[i] * FIXED_DT;
            const rawZ = vz[i] * FIXED_DT;
            const aheadFull = sampleDensityAt(x[i] + rawX * 8, z[i] + rawZ * 8) >= DENSITY_SOFT_CAP;
            const damp = aheadFull ? 0.14 : 1.0;
            const coastX = rawX * damp + sepX[i] * 0.25;
            const coastZ = rawZ * damp + sepZ[i] * 0.25;
            move(i, x[i], y[i], z[i], coastX, coastZ, limit);
          }
          if (sepX[i] !== 0 || sepZ[i] !== 0) {
            sepX[i] *= 0.35;
            sepZ[i] *= 0.35;
          }
        }
        continue;
      }

      const runAvoidThisTick = forceAvoidAll || (i & 1) === crowdPhase;
      if (runAvoidThisTick) {
        if (!stationaryRest || settleTicks[i] > 0) {
          if (useHybridFluid && !isFrontline) avoidFluid(i);
          else avoid(i);
        } else {
          sepX[i] = sepZ[i] = 0;
        }
      } else if (sepX[i] !== 0 || sepZ[i] !== 0) {
        sepX[i] *= 0.35;
        sepZ[i] *= 0.35;
      }
      sense(i);
      if (behavior[i] === CHASE || behavior[i] === INVESTIGATE_SOUND || behavior[i] === SEARCH) flags[i] |= AGGRO;
      else flags[i] &= ~AGGRO;
      if (isRestCluster && behavior[i] === ROAM && square(x[i] - targetX[i]) + square(z[i] - targetZ[i]) <= 0.045) {
        if (settleTicks[i] > 0) {
          const spx = sepX[i], spz = sepZ[i];
          if (spx * spx + spz * spz > 1e-6) {
            move(i, x[i], y[i], z[i], spx, spz, zones[zoneId[i]]);
            setGoal(i, x[i], y[i], z[i]);
          }
          settleTicks[i]--;
        }
        vx[i] = vz[i] = speed[i] = 0;
        setClip(i, IDLE);
        continue;
      }
      advance(i);
    }
    // SCAV-63：全员位移后执行对称成对 PBD 硬位置投影，强制消除重叠并保持零穿墙
    solveHardBodyCollisions();
    state.tick = tick;
    state.simTimeSec = simTime;
    stepCtx.meleeCount = meleeCount;
    hooks?.afterStep?.(stepCtx);
    syncCombatCounts(externalRemainsManaged);
    updateClusters();
    lastStepMs = performance.now() - started;
  }

  function isAlive(i) {
    return (flags[i] & ALIVE) !== 0 && hp[i] > 0 && behavior[i] !== DEAD;
  }

  function hasDeadCrowdMember() {
    for (let i = 0; i < state.count; i++) if (crowdMembers[i] && !isAlive(i)) return true;
    return false;
  }

  function finishDeath(i, externalRemainsManaged) {
    if (behavior[i] !== DEAD) {
      if (flags[i] & (ALIVE | ACTIVE)) flags[i] |= DYING | ACTIVE;
      // 搜索态的计时属于行为机，转入死亡时须清除。
      const searchUntilTick = behavior[i] === SEARCH ? stateSinceTick[i] + SEARCH_TICKS : 0;
      const managedUntilTick = stateUntilTick[i] === searchUntilTick ? 0 : stateUntilTick[i];
      setBehavior(i, DEAD);
      stateUntilTick[i] = managedUntilTick;
      setClip(i, DEATH);
    }
    flags[i] &= ~(ALIVE | AGGRO);
    if (!externalRemainsManaged && stateUntilTick[i] === 0 && tick - stateSinceTick[i] >= DEATH_TICKS) {
      flags[i] &= ~(DYING | ACTIVE);
    }
    vx[i] = vz[i] = speed[i] = 0;
  }

  function syncCombatCounts(externalRemainsManaged) {
    let alive = 0, dying = 0;
    state.zoneAliveCounts.fill(0);
    if (!externalRemainsManaged) state.zoneDeadCounts.fill(0);
    for (let i = 0; i < state.count; i++) {
      if (isAlive(i)) {
        alive++;
        state.zoneAliveCounts[zoneId[i]]++;
      } else {
        if ((flags[i] & ALIVE) || behavior[i] !== DEAD) finishDeath(i, externalRemainsManaged);
        if ((flags[i] & (DYING | ACTIVE)) === (DYING | ACTIVE)) dying++;
        if (!externalRemainsManaged) state.zoneDeadCounts[zoneId[i]]++;
      }
    }
    state.aliveCount = alive;
    state.dyingCount = dying;
  }

  function step(dtSec, nowSec) {
    if (disposed) return frameStats;
    if (Number.isFinite(nowSec)) lastNow = nowSec;
    if (Number.isFinite(dtSec) && dtSec > 0) timeCarry += dtSec;
    const due = Math.floor((timeCarry + 1e-9) / FIXED_DT);
    const run = Math.min(4, due);
    timeCarry = Math.max(0, timeCarry - due * FIXED_DT);
    for (let i = 0; i < run; i++) stepFixed();
    syncFrameStats(run);
    return frameStats;
  }

  function alpha() { return clamp(timeCarry / FIXED_DT, 0, 1); }

  function syncFrameStats(stepsRun) {
    frameStats.stepsRun = stepsRun;
    frameStats.stepSeq = state.tick;
    frameStats.lastStepMs = lastStepMs;
    frameStats.alpha = alpha();
    frameStats.remainderSec = timeCarry;
  }

  function invalidateNavigation(region) {
    if (disposed) return;
    if (Number.isFinite(region?.x) && Number.isFinite(region?.z) && Number.isFinite(region?.radiusM)) {
      const r = Math.max(0, region.radiusM);
      navigation.invalidate({minX: region.x - r, minZ: region.z - r, maxX: region.x + r, maxZ: region.z + r});
    } else if (Number.isFinite(region?.minX) && Number.isFinite(region?.minZ) &&
        Number.isFinite(region?.maxX) && Number.isFinite(region?.maxZ)) {
      navigation.invalidate(region);
    } else navigation.invalidate(null);
  }

  function getMetrics(out = metricsScratch) {
    out.contractVersion = state.contractVersion;
    out.totalSlots = state.count;
    out.count = state.count;
    out.aliveCount = state.aliveCount;
    out.dyingCount = state.dyingCount;
    out.clusterCount = clusters.clusterCount;
    out.stepSeq = state.tick;
    out.tick = state.tick;
    out.simTimeSec = state.simTimeSec;
    out.defaultHp = state.defaultHp;
    out.lastStepMs = lastStepMs;
    out.alpha = alpha();
    out.remainderSec = timeCarry;
    out.navVersion = navigation.version;
    out.cacheBuilds = navigation.builds;
    out.unreachableCount = unreachableCount;
    out.mudCraterCount = mudCraterCount;
    out.maxObbOverhangM = obbs.maxOverhang;
    out.zoneInitialCounts?.set(state.zoneInitialCounts);
    out.zoneAliveCounts?.set(state.zoneAliveCounts);
    out.zoneDeadCounts?.set(state.zoneDeadCounts);
    return out;
  }

  function getStats() {
    return {
      totalSlots: state.count, aliveCount: state.aliveCount, dyingCount: state.dyingCount,
      clusterCount: clusters.clusterCount, stepSeq: state.tick, lastStepMs, navVersion: navigation.version,
      cacheBuilds: navigation.builds, unreachableCount, mudCraterCount, alpha: alpha(), remainderSec: timeCarry,
    };
  }
  function getState() { return state; }
  function getClusters() { return clusters; }
  function getIdleBehavior() { return idleBehaviorMode; }
  function setIdleBehavior(mode) {
    const nextMode = mode === 'wander' ? 'wander' : 'rest_cluster';
    if (idleBehaviorMode === nextMode) return idleBehaviorMode;
    idleBehaviorMode = nextMode;
    for (let i = 0; i < state.count; i++) {
      if (!isAlive(i) || behavior[i] !== ROAM) continue;
      if (nextMode === 'rest_cluster') {
        setGoal(i, x[i], y[i], z[i]);
        vx[i] = vz[i] = speed[i] = 0;
        setClip(i, IDLE);
        restShiftTick[i] = tick + REST_SHIFT_MIN_TICKS + ((id[i] * 53) % REST_SHIFT_SPAN_TICKS);
      } else {
        selectRoam(i);
      }
    }
    return idleBehaviorMode;
  }

  const unsubscribe = environment.subscribeNavigationDirty?.(invalidateNavigation);
  function dispose() {
    if (disposed) return;
    disposed = true;
    navigation.clear();
    obbs.bins.length = 0;
    obbs.subBins.length = 0;
    obbs.projected.clear();
    obbs.hasObbs = false;
    targetCount = soundCount = 0;
    combatHooks = null;
    meleeCount = stepCtx.meleeCount = 0;
    targetLookup.fill(0);
    targetSlots.length = 0;
    prevTargetLookup.fill(0);
    prevTargetSlots.length = 0;
    hasPrevTargets = false;
    soundKeys.fill(undefined);
    mudCraterCount = 0;
    mudCraterVersion = -1;
    timeCarry = 0;
    syncFrameStats(0);
    unsubscribe?.();
  }

  /**
   * 爆炸外圈活尸连续波前气浪麦浪推退（零堆分配、100% 走 applyPbdNudge 连续 OBB 扫掠防穿墙与活载具防侵入）。
   * 覆盖 [0.65R, 1.78R] 存活丧尸：按 ~96 m/s 波前到达延迟逐圈启动，施加 ~480ms 线性阻尼连续速度冲量滑行，
   * 彻底取代 1 帧瞬移突兀推开，绝不修改权威 HP、存活数或声源契约。
   */
  function applyBlastPush(ix, iz, outerRadiusM, maxPushM = 1.95) {
    if (disposed || !Number.isFinite(ix) || !Number.isFinite(iz) || outerRadiusM < 4.0) return 0;
    const innerR = outerRadiusM * 0.65;
    const reachR = outerRadiusM * 1.78;
    const innerR2 = innerR * innerR;
    const reachR2 = reachR * reachR;
    const spanR = Math.max(1.0, reachR - innerR);
    const maxPush = clamp(Number.isFinite(maxPushM) ? maxPushM : 1.95, 0.35, 3.2);
    let pushed = 0;
    for (let i = 0; i < state.count; i++) {
      if (!isAlive(i)) continue;
      const dx = x[i] - ix;
      if (dx > reachR || dx < -reachR) continue;
      const dz = z[i] - iz;
      if (dz > reachR || dz < -reachR) continue;
      const d2 = dx * dx + dz * dz;
      if (d2 < innerR2 || d2 > reachR2) continue;
      const dist = Math.sqrt(d2);
      if (dist <= 1e-4) continue;
      const ux = dx / dist;
      const uz = dz / dist;
      const falloff = clamp(1.0 - (dist - innerR) / spanR, 0.14, 1.0);
      const h = (((id[i] * 2246822519) >>> 0) & 0xffff) / 65535;
      const totalPush = maxPush * falloff * (0.82 + h * 0.36);
      // 按 ~96 m/s 波前速度由内向外逐圈启动，再经 ~0.38~0.54s 线性阻尼滑行，呈连续气浪麦浪感
      const waveDelaySec = clamp((dist / 96.0) * (0.88 + h * 0.24), FIXED_DT, 0.42);
      const delayTicks = clamp(Math.round(waveDelaySec / FIXED_DT), 1, 14);
      const durTicks = clamp(Math.round((0.38 + falloff * 0.16) / FIXED_DT), 11, 18);
      // 离散求和 Σ_{k=1..N} (k/N) = (N+1)/2，反推精确初速度使总滑行位移严密贴合 totalPush
      const v0 = (2.0 * totalPush) / ((durTicks + 1) * FIXED_DT);
      blastPushDelayTicks[i] = delayTicks;
      blastPushTotalTicks[i] = durTicks;
      blastPushRemTicks[i] = durTicks;
      blastPushVx[i] = ux * v0;
      blastPushVz[i] = uz * v0;
      if (settleTicks[i] < 16) settleTicks[i] = 16;
      // 三拍式爆炸节奏第 1 拍：滑行停稳后额外留 0.45~0.75s 展示弹坑与放射倒尸，随后黑潮合拢
      const stunUntil = tick + delayTicks + durTicks + Math.round(14 + falloff * 10);
      if (stunUntil > blastStunUntilTick[i]) blastStunUntilTick[i] = stunUntil;
      pushed++;
    }
    return pushed;
  }

  head.fill(-1);
  for (let i = 0; i < state.count; i++) if (flags[i] & ALIVE) initializeSlot(i);
  if (state.count > 0) updateClusters();
  return {initPreset, spawnPreset: initPreset, reset: initPreset, setTargets: submitTargets, submitTargets, setCombatHooks,
    emitSound, pushSoundEvent: emitSound, applyBlastPush, syncMudCraters, getIdleBehavior, setIdleBehavior,
    stepFixed, step, invalidateNavigation, getState, getSoAState: getState, getClusters, getMetrics, getStats, dispose};
}
