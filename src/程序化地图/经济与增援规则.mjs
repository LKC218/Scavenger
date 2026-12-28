/**
 * Scavenger 战区严格经济与增援点数纯规则单源（SCAV-110 · E1A + E2A + E3A）：
 * - 零 Three.js / DOM 硬依赖，可在 Node ESM 数学不变量单测与浏览器实战运行器双端同源直调；
 * - 全部单位造价、运费与预算阈值严格挂靠 `GLOBAL_BALANCE_SCALES.costScale`（ba-source-ssot-v1）；
 * - 内置 4 条防破坏平衡硬红线：
 *   1. 防挂机印钞（E1A）：在场兵力维护税滑尺（净速率最低保底 25% 永不倒扣）+ 阶段被动流水池封顶（池空即停）；
 *   2. 防退车白嫖弹药：撤离返还仅按 85% 车身折旧 × 血量 × (0.35 + 0.65 × 弹药占比)，空运运费 100% 沉没不退；
 *   3. 防固定翼免费洗地（E2A）：首购全价，RTB 冷却免收维护税，再次出击满挂载收 22% 挂弹出动费；
 *   4. 防尸海通胀：清尸赏金全剧总池封顶 1,000 点，按开局总尸数自动归一化单价。
 */

import {
  GLOBAL_BALANCE_SCALES,
  FIXED_WING_SUPPORT_BASE_PROFILES,
  VEHICLE_ARCHETYPE_PROFILES,
  VEHICLE_DETAIL_OVERRIDES,
  resolveVehicleKindFromRecord,
} from './数值基底与倍率规范.mjs';
import {
  evaluateAirdropCargoManifest,
  planSortieDispatchOrder,
  resolveSortieLoadSpec,
} from './空投编组规则.mjs';
import {
  C130_PAYLOAD_TYPES,
  V004_ROTOR_AIRSPACE_CAP,
  computeRotorPercentageFreight,
  evaluateC17Manifest,
  evaluateC130SupportOrder,
  evaluateInFlightCancelEligibility,
} from './空运三档与特种支援规则.mjs';

export const ECONOMY_CAPTURE_ZONES = Object.freeze(['A', 'B', 'C']);

export const ECONOMY_BASE_CONFIG = Object.freeze({
  specVersion: 'scav-economy-v1',
  initialPoints: 1000,
  baseIncomePerSec: 4.0,
  initialStagePool: 600,
  zoneCaptureStagePoolBonus: 400,
  zoneCaptureInstantBonus: 400,
  captureZones: ECONOMY_CAPTURE_ZONES,
  killBountyPoolCap: 1000,
  upkeepTaxCap: 2400,
  upkeepTaxFloor: 0.25,
  retreatMaxRefundRatio: 0.85,
  retreatAmmoBaseWeight: 0.35,
  retreatAmmoVariableWeight: 0.65,
  fixedWingRearmSortieRate: 0.22,
  supplyTruckPoolCapacity: 400,
  supplyFullRestoreCostRatio: 0.25,
  supplyHpShare: 0.50,
  supplyAmmoShare: 0.50,
});

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function roundTo(value, digits = 3) {
  const f = 10 ** digits;
  return Math.round((Number(value) || 0) * f) / f;
}

function resolveCostScale(scales = GLOBAL_BALANCE_SCALES) {
  const s = Number(scales?.costScale);
  return Number.isFinite(s) && s > 0 ? s : 1.0;
}

function resolveVehicleRecordInfo(vehicleOrSlug) {
  const rec = typeof vehicleOrSlug === 'string'
    ? { slug: vehicleOrSlug }
    : (vehicleOrSlug || {});
  const slug = String(rec.slug || rec.short_id || rec.modelSlug || rec.id || '')
    .replace(/^model:/i, '')
    .trim();
  const kind = String(rec.iconKind || resolveVehicleKindFromRecord({ ...rec, slug })).trim() || 'ifv';
  const proto = VEHICLE_ARCHETYPE_PROFILES[kind] || VEHICLE_ARCHETYPE_PROFILES.ifv;
  const ov = (slug && Object.hasOwn(VEHICLE_DETAIL_OVERRIDES, slug))
    ? VEHICLE_DETAIL_OVERRIDES[slug]
    : null;
  const channel = rec.channel || ov?.channel || proto.channel || 'ground';
  return { rec, slug, kind, proto, ov, channel };
}

/**
 * 纯规则：依据 GLOBAL_BALANCE_SCALES.costScale 派生当前战局完整经济配置阈值。
 */
export function deriveEconomyConfig(scales = GLOBAL_BALANCE_SCALES) {
  const costScale = resolveCostScale(scales);
  const scaleInt = v => Math.max(1, Math.round(v * costScale));
  return Object.freeze({
    specVersion: ECONOMY_BASE_CONFIG.specVersion,
    costScale,
    initialPoints: scaleInt(ECONOMY_BASE_CONFIG.initialPoints),
    baseIncomePerSec: roundTo(ECONOMY_BASE_CONFIG.baseIncomePerSec * costScale, 4),
    initialStagePool: scaleInt(ECONOMY_BASE_CONFIG.initialStagePool),
    zoneCaptureStagePoolBonus: scaleInt(ECONOMY_BASE_CONFIG.zoneCaptureStagePoolBonus),
    zoneCaptureInstantBonus: scaleInt(ECONOMY_BASE_CONFIG.zoneCaptureInstantBonus),
    captureZones: ECONOMY_CAPTURE_ZONES,
    killBountyPoolCap: scaleInt(ECONOMY_BASE_CONFIG.killBountyPoolCap),
    upkeepTaxCap: scaleInt(ECONOMY_BASE_CONFIG.upkeepTaxCap),
    upkeepTaxFloor: ECONOMY_BASE_CONFIG.upkeepTaxFloor,
    retreatMaxRefundRatio: ECONOMY_BASE_CONFIG.retreatMaxRefundRatio,
    retreatAmmoBaseWeight: ECONOMY_BASE_CONFIG.retreatAmmoBaseWeight,
    retreatAmmoVariableWeight: ECONOMY_BASE_CONFIG.retreatAmmoVariableWeight,
    fixedWingRearmSortieRate: ECONOMY_BASE_CONFIG.fixedWingRearmSortieRate,
    supplyTruckPoolCapacity: scaleInt(ECONOMY_BASE_CONFIG.supplyTruckPoolCapacity),
    supplyFullRestoreCostRatio: ECONOMY_BASE_CONFIG.supplyFullRestoreCostRatio,
    supplyHpShare: ECONOMY_BASE_CONFIG.supplyHpShare,
    supplyAmmoShare: ECONOMY_BASE_CONFIG.supplyAmmoShare,
  });
}

/**
 * 纯规则：计算单台载具/战机部署造价（与武器库/详情卡 100% 同源，受 costScale 缩放）。
 */
export function resolveUnitDeployCost(vehicleOrSlug, scales = GLOBAL_BALANCE_SCALES) {
  const costScale = resolveCostScale(scales);
  if (typeof vehicleOrSlug === 'number' && Number.isFinite(vehicleOrSlug) && vehicleOrSlug > 0) {
    return Math.max(1, Math.round(vehicleOrSlug * costScale));
  }
  const { rec, slug, proto, ov, channel } = resolveVehicleRecordInfo(vehicleOrSlug);
  // 有型号的固定翼跨页只凭 slug 取原值。详情中的 cost 是本局报价，不能再次乘倍率。
  if (slug && channel === 'plane') return Math.max(1, Math.round((ov?.cost ?? proto.cost) * costScale));
  const explicitCost = Number(rec?.cost);
  const baseCost = Number.isFinite(explicitCost) && explicitCost > 0
    ? explicitCost
    : Number(ov?.cost ?? proto?.cost ?? 155);
  return Math.max(1, Math.round(baseCost * costScale));
}

const MIN_UAV_BASE_COST = Math.min(...Object.values(VEHICLE_DETAIL_OVERRIDES)
  .filter(profile => profile.fuelArchetype === 'fixed_wing_uav')
  .map(profile => profile.cost));

/** 比较 CH-47 免运费侦察车与当前可首购的无人机。固定翼名额已满时仅取地面价。 */
export function computeMinimumDeployableCost(scales = GLOBAL_BALANCE_SCALES, { canDeployFixedWing = true } = {}) {
  const ground = resolveUnitDeployCost({ iconKind: 'recon' }, scales);
  return canDeployFixedWing ? Math.min(ground, resolveUnitDeployCost(MIN_UAV_BASE_COST, scales)) : ground;
}

/**
 * 纯规则：计算固定翼再次出击挂弹整备费（原价 × 22%，首购全价后的持续运营成本）。
 */
export function computeFixedWingRearmCost(unitCostOrVehicle, scales = GLOBAL_BALANCE_SCALES) {
  const baseUnitCost = typeof unitCostOrVehicle === 'number' && Number.isFinite(unitCostOrVehicle)
    ? Math.max(1, Math.round(unitCostOrVehicle))
    : resolveUnitDeployCost(unitCostOrVehicle, scales);
  return Math.max(1, Math.round(baseUnitCost * ECONOMY_BASE_CONFIG.fixedWingRearmSortieRate));
}

/**
 * 纯规则：计算任意地面空投/作战旋翼/固定翼部署的双段实时报价。
 */
export function computeDeploymentQuote({
  items = [],
  vehicle = null,
  tier = null,
  deliveryMode = '',
  dispatchGroups = null,
  aircraftCount = null,
  fixedWingRearm = false,
  isFixedWing = false,
  isCombatRotor = false,
  scales = GLOBAL_BALANCE_SCALES,
} = {}) {
  const rawList = Array.isArray(items) && items.length > 0
    ? items.filter(Boolean)
    : (vehicle ? [vehicle] : []);

  if (rawList.length === 0) {
    return Object.freeze({
      valid: false,
      unitCount: 0,
      unitCostTotal: 0,
      freightCost: 0,
      totalCost: 0,
      tier: null,
      deliveryMode: '',
      aircraftCount: 0,
      sortieCount: 0,
      isAirCombat: false,
      fixedWingRearm: false,
      reason: '未选择待部署载具',
    });
  }

  const firstInfo = resolveVehicleRecordInfo(rawList[0]);
  const airCombat = Boolean(
    isFixedWing
    || isCombatRotor
    || firstInfo.channel === 'plane'
    || firstInfo.channel === 'heli',
  );

  if (airCombat) {
    let unitCostTotal = 0;
    for (const it of rawList) {
      const full = resolveUnitDeployCost(it, scales);
      unitCostTotal += fixedWingRearm ? computeFixedWingRearmCost(full, scales) : full;
    }
    return Object.freeze({
      valid: true,
      unitCount: rawList.length,
      unitCostTotal,
      freightCost: 0,
      totalCost: unitCostTotal,
      tier: null,
      deliveryMode: fixedWingRearm ? 'fixed_wing_rearm' : 'air_inbound',
      aircraftCount: 0,
      sortieCount: 0,
      isAirCombat: true,
      fixedWingRearm: Boolean(fixedWingRearm),
      reason: '',
    });
  }

  const rawTier = String(tier || 'ch53').trim().toLowerCase();
  const isRotorTier = rawTier === 'ch47' || rawTier === 'ch53' || rawTier === 'v22';
  const costScale = resolveCostScale(scales);

  // V004 地面三档旋翼比例计价（0% / +15% / +35%，视觉编队架次与经济解耦）
  if (isRotorTier) {
    let unitCostTotal = 0;
    let totalUnits = rawList.length;
    let lSpec = null;
    if (Number.isFinite(Number(dispatchGroups)) && Number(dispatchGroups) >= 1 && rawList.length === 1) {
      const qty = Math.max(1, Math.min(4, Math.floor(Number(dispatchGroups))));
      totalUnits = qty;
      unitCostTotal = resolveUnitDeployCost(rawList[0], scales) * qty;
      lSpec = resolveSortieLoadSpec(rawTier, rawList[0], { scales, quantity: qty });
    } else {
      for (const it of rawList) {
        unitCostTotal += resolveUnitDeployCost(it, scales);
      }
      lSpec = resolveSortieLoadSpec(rawTier, rawList[0], { scales, quantity: totalUnits });
    }
    const freightCost = computeRotorPercentageFreight(unitCostTotal, rawTier);
    const reqAircraft = lSpec.aircraftPerVehicle > 1
      ? totalUnits * lSpec.aircraftPerVehicle
      : Math.max(1, Math.ceil(totalUnits / Math.max(1, lSpec.vehiclesPerSortie)));
    return Object.freeze({
      valid: true,
      unitCount: totalUnits,
      unitCostTotal,
      freightCost,
      totalCost: unitCostTotal + freightCost,
      tier: rawTier,
      deliveryMode: deliveryMode || lSpec.deliveryMode,
      aircraftCount: Number.isFinite(Number(aircraftCount)) && Number(aircraftCount) > 0 ? Number(aircraftCount) : reqAircraft,
      sortieCount: Math.max(1, Math.ceil(totalUnits / Math.max(1, lSpec.vehiclesPerSortie))),
      isAirCombat: false,
      fixedWingRearm: false,
      ratioLabel: lSpec.ratioLabel,
      reason: '',
    });
  }

  // C-17 / C-130 固定翼特种支援计价（C-17 券免运/常规 60 起飞费；C-130 LAPES +45% 防倒挂）
  if (rawTier === 'c17') {
    const c17Eval = evaluateC17Manifest(rawList, {
      tickets: Number.isFinite(Number(dispatchGroups)) && dispatchGroups === 0 ? 1 : 0,
      cooldownRemainingSec: 0,
      scales,
    });
    const unitCostTotal = rawList.reduce((acc, it) => acc + resolveUnitDeployCost(it, scales), 0);
    const freightCost = Math.max(1, Math.round(FIXED_WING_SUPPORT_BASE_PROFILES.c17.regularLaunchFeeBase * costScale));
    return Object.freeze({
      valid: c17Eval.valid,
      unitCount: rawList.length,
      unitCostTotal,
      freightCost,
      totalCost: unitCostTotal + freightCost,
      tier: 'c17',
      deliveryMode: 'parachute',
      aircraftCount: 1,
      sortieCount: 1,
      isAirCombat: false,
      fixedWingRearm: false,
      ratioLabel: `${rawList.length}辆整排`,
      reason: c17Eval.reason,
    });
  }

  if (rawTier === 'c130') {
    const lapesOrder = evaluateC130SupportOrder({
      payloadType: C130_PAYLOAD_TYPES.LAPES,
      vehicle: rawList[0],
      cooldownRemainingSec: 0,
      scales,
    });
    return Object.freeze({
      valid: lapesOrder.valid,
      unitCount: 1,
      unitCostTotal: lapesOrder.unitCostTotal,
      freightCost: lapesOrder.freightCost,
      totalCost: lapesOrder.totalCost,
      tier: 'c130',
      deliveryMode: 'lapes_extract',
      aircraftCount: 1,
      sortieCount: 1,
      isAirCombat: false,
      fixedWingRearm: false,
      ratioLabel: 'LAPES +45%',
      reason: lapesOrder.reason,
    });
  }

  // 兜底兼容历史按架次清单评估
  let unitCostTotal = 0;
  for (const it of rawList) {
    unitCostTotal += resolveUnitDeployCost(it, scales);
  }
  const manifest = evaluateAirdropCargoManifest(rawList, tier, { scales });
  const freightCost = computeRotorPercentageFreight(unitCostTotal, 'ch53');
  return Object.freeze({
    valid: manifest.fits,
    unitCount: rawList.length,
    unitCostTotal,
    freightCost,
    totalCost: unitCostTotal + freightCost,
    tier: manifest.tier || 'ch53',
    deliveryMode: deliveryMode || manifest.deliveryMode,
    aircraftCount: manifest.requiredAircraftCount,
    sortieCount: manifest.requiredSorties,
    isAirCombat: false,
    fixedWingRearm: false,
    ratioLabel: manifest.ratioLabel,
    reason: manifest.reason,
  });
}

/**
 * 纯规则：计算在场兵力维护税滑尺（E1A：净流速 = baseIncomePerSec * max(0.25, 1 - fieldValue/taxCap * 0.75)，池空停发，永不负值）。
 */
export function computeUpkeepTaxMetrics(
  activeFieldValue = 0,
  stagePoolRemaining = 0,
  scales = GLOBAL_BALANCE_SCALES,
) {
  const cfg = deriveEconomyConfig(scales);
  const fieldVal = Math.max(0, Number(activeFieldValue) || 0);
  const poolRem = Math.max(0, Number(stagePoolRemaining) || 0);
  const loadRatio = clamp(fieldVal / Math.max(1, cfg.upkeepTaxCap), 0, 1);
  const taxFactor = clamp(
    1.0 - loadRatio * (1.0 - cfg.upkeepTaxFloor),
    cfg.upkeepTaxFloor,
    1.0,
  );
  const taxPenaltyPct = roundTo((1.0 - taxFactor) * 100, 1);
  const potentialIncomePerSec = roundTo(cfg.baseIncomePerSec * taxFactor, 4);
  const netIncomePerSec = poolRem > 1e-6 ? potentialIncomePerSec : 0;

  return Object.freeze({
    activeFieldValue: roundTo(fieldVal, 1),
    upkeepTaxCap: cfg.upkeepTaxCap,
    loadRatio: roundTo(loadRatio, 4),
    taxFactor: roundTo(taxFactor, 4),
    taxPenaltyPct,
    baseIncomePerSec: cfg.baseIncomePerSec,
    potentialIncomePerSec,
    netIncomePerSec,
    stagePoolRemaining: roundTo(poolRem, 3),
    poolExhausted: poolRem <= 1e-6,
  });
}

/**
 * 纯规则：安全撤离折旧退费（floor(unitCost * 0.85 * hpRatio * (0.35 + 0.65 * ammoRatio))，运费 100% 不退）。
 */
export function computeRetreatRefund({
  unitCost = 0,
  vehicle = null,
  hpRatio = 1,
  ammoRatio = 1,
  hasPrimaryAmmo = true,
  scales = GLOBAL_BALANCE_SCALES,
} = {}) {
  const cfg = deriveEconomyConfig(scales);
  const resolvedCost = Number.isFinite(Number(unitCost)) && Number(unitCost) > 0
    ? Math.round(Number(unitCost))
    : (vehicle ? resolveUnitDeployCost(vehicle, scales) : 0);
  const hp = hpRatio === undefined || hpRatio === null ? 1 : clamp(Number(hpRatio) || 0, 0, 1);
  const ammo = hasPrimaryAmmo === false
    ? 1
    : (ammoRatio === undefined || ammoRatio === null ? 1 : clamp(Number(ammoRatio) || 0, 0, 1));
  const maxRefundCap = Math.max(0, Math.floor(resolvedCost * cfg.retreatMaxRefundRatio + 1e-9));

  if (resolvedCost <= 0 || hp <= 0) {
    return Object.freeze({
      unitCost: Math.max(0, resolvedCost),
      hpRatio: hp,
      ammoRatio: ammo,
      freightRefund: 0,
      maxRefundCap,
      refund: 0,
    });
  }

  const ammoFactor = cfg.retreatAmmoBaseWeight + cfg.retreatAmmoVariableWeight * ammo;
  const rawRefund = resolvedCost * cfg.retreatMaxRefundRatio * hp * ammoFactor;
  const refund = clamp(Math.floor(rawRefund + 1e-9), 0, maxRefundCap);

  return Object.freeze({
    unitCost: resolvedCost,
    hpRatio: roundTo(hp, 4),
    ammoRatio: roundTo(ammo, 4),
    freightRefund: 0,
    maxRefundCap,
    refund,
  });
}

/**
 * 纯规则：前线补给车定量修补消耗（满修满补等效成本 = 目标载具原价 × 25%，储备不足时按比例截断）。
 */
export function computeSupplyRestoreCost({
  targetUnitCost = 0,
  vehicle = null,
  missingHpRatio = 0,
  missingAmmoRatio = 0,
  availableSupplyReserve = Infinity,
  scales = GLOBAL_BALANCE_SCALES,
} = {}) {
  const cfg = deriveEconomyConfig(scales);
  const unitCost = Number.isFinite(Number(targetUnitCost)) && Number(targetUnitCost) > 0
    ? Math.round(Number(targetUnitCost))
    : (vehicle ? resolveUnitDeployCost(vehicle, scales) : 0);
  const missHp = clamp(Number(missingHpRatio) || 0, 0, 1);
  const missAmmo = clamp(Number(missingAmmoRatio) || 0, 0, 1);
  const avail = availableSupplyReserve === Infinity || availableSupplyReserve === undefined || availableSupplyReserve === null
    ? Infinity
    : Math.max(0, Number(availableSupplyReserve) || 0);

  const weightedMiss = missHp * cfg.supplyHpShare + missAmmo * cfg.supplyAmmoShare;
  const rawNeeded = Math.max(0, unitCost * cfg.supplyFullRestoreCostRatio * weightedMiss);

  if (rawNeeded <= 1e-9 || avail <= 1e-9) {
    return Object.freeze({
      targetUnitCost: unitCost,
      rawSupplyNeeded: roundTo(rawNeeded, 3),
      consumedSupply: 0,
      restoredHpRatio: 0,
      restoredAmmoRatio: 0,
      cappedByReserve: rawNeeded > 1e-9 && avail <= 1e-9,
    });
  }

  const ratio = Number.isFinite(avail) ? Math.min(1, avail / rawNeeded) : 1;
  return Object.freeze({
    targetUnitCost: unitCost,
    rawSupplyNeeded: roundTo(rawNeeded, 3),
    consumedSupply: roundTo(rawNeeded * ratio, 3),
    restoredHpRatio: roundTo(missHp * ratio, 5),
    restoredAmmoRatio: roundTo(missAmmo * ratio, 5),
    cappedByReserve: ratio < 1 - 1e-6,
  });
}

/**
 * 纯规则：初始化战局权威经济状态对象。
 */
export function createEconomyState({
  initialTotalZombies = 5000,
  scales = GLOBAL_BALANCE_SCALES,
  sandboxInfinitePoints = false,
} = {}) {
  const cfg = deriveEconomyConfig(scales);
  const totalZombies = Math.max(1, Math.floor(Number(initialTotalZombies) || 5000));
  return {
    specVersion: cfg.specVersion,
    balance: cfg.initialPoints,
    stagePoolRemaining: cfg.initialStagePool,
    stagePoolUnlockedTotal: cfg.initialStagePool,
    stagePoolEarnedTotal: 0,
    killBountyPoolRemaining: cfg.killBountyPoolCap,
    killBountyPoolCap: cfg.killBountyPoolCap,
    killBountyEarnedTotal: 0,
    initialTotalZombies: totalZombies,
    killsRecorded: 0,
    capturedZones: [],
    activeFieldValue: 0,
    totalSpent: 0,
    totalFreightSpent: 0,
    totalRearmSpent: 0,
    totalZoneBonusEarned: 0,
    totalRetreatRefunded: 0,
    totalInFlightCancelRefunded: 0,
    totalSpecialSupportSpent: 0,
    c17Tickets: FIXED_WING_SUPPORT_BASE_PROFILES.c17.initialTickets,
    c17CooldownSec: 0,
    c130CooldownSec: 0,
    kc130CooldownSec: 0,
    mc130CooldownSec: 0,
    ea6bCooldownSec: 0,
    sandboxInfinitePoints: Boolean(sandboxInfinitePoints),
    defeated: false,
    defeatReason: '',
  };
}

/**
 * 纯规则：按帧推进被动流水池与维护税入账（通过累计整点差分确保 100,000 次步进绝无舍入漂移）。
 */
export function stepEconomyTick(
  state,
  dtSec = 0,
  { activeFieldValue = 0, scales = GLOBAL_BALANCE_SCALES } = {},
) {
  if (!state) return null;
  const dt = Math.max(0, Number(dtSec) || 0);
  if (dt > 0) {
    if (state.c17CooldownSec > 0) state.c17CooldownSec = Math.max(0, roundTo(state.c17CooldownSec - dt, 3));
    if (state.c130CooldownSec > 0) state.c130CooldownSec = Math.max(0, roundTo(state.c130CooldownSec - dt, 3));
    if (state.kc130CooldownSec > 0) state.kc130CooldownSec = Math.max(0, roundTo(state.kc130CooldownSec - dt, 3));
    if (state.mc130CooldownSec > 0) state.mc130CooldownSec = Math.max(0, roundTo(state.mc130CooldownSec - dt, 3));
    if (state.ea6bCooldownSec > 0) state.ea6bCooldownSec = Math.max(0, roundTo(state.ea6bCooldownSec - dt, 3));
  }
  state.activeFieldValue = Math.max(0, Number(activeFieldValue) || 0);
  const metrics = computeUpkeepTaxMetrics(state.activeFieldValue, state.stagePoolRemaining, scales);

  if (dt <= 0 || state.stagePoolRemaining <= 1e-9 || metrics.netIncomePerSec <= 0) {
    return Object.freeze({
      ...metrics,
      addedRaw: 0,
      addedWhole: 0,
      balance: state.balance,
    });
  }

  const rawGain = Math.min(state.stagePoolRemaining, metrics.netIncomePerSec * dt);
  const beforeEarned = Number(state.stagePoolEarnedTotal) || 0;
  let afterEarned = Math.min(state.stagePoolUnlockedTotal, beforeEarned + rawGain);
  if (state.stagePoolUnlockedTotal - afterEarned <= 1e-5) {
    afterEarned = state.stagePoolUnlockedTotal;
  }
  const addedWhole = Math.max(0, Math.floor(afterEarned + 1e-9) - Math.floor(beforeEarned + 1e-9));

  state.stagePoolEarnedTotal = afterEarned;
  state.stagePoolRemaining = Math.max(0, roundTo(state.stagePoolUnlockedTotal - afterEarned, 6));
  if (state.stagePoolRemaining <= 1e-6) state.stagePoolRemaining = 0;
  state.balance = Math.max(0, state.balance + addedWhole);

  return Object.freeze({
    ...metrics,
    stagePoolRemaining: state.stagePoolRemaining,
    addedRaw: roundTo(rawGain, 4),
    addedWhole,
    balance: state.balance,
  });
}

/**
 * 纯规则：部署扣费原子事务（余额不足绝对拒绝扣款，余额永不为负；沙盒无限点数模式免扣放行）。
 */
export function spendForDeployment(state, quote) {
  if (!state) {
    return Object.freeze({ ok: false, reasonCode: 'INVALID_STATE', charged: 0, balance: 0, deficit: 0, reason: '经济状态无效' });
  }
  const totalCost = Math.max(0, Math.round(Number(quote?.totalCost) || 0));
  const freightCost = Math.max(0, Math.round(Number(quote?.freightCost) || 0));

  if (state.sandboxInfinitePoints) {
    return Object.freeze({
      ok: true,
      sandboxFree: true,
      reasonCode: 'SANDBOX_FREE',
      charged: 0,
      wouldCost: totalCost,
      freightCost,
      balance: state.balance,
      deficit: 0,
      reason: '',
    });
  }

  if (state.balance < totalCost) {
    const deficit = totalCost - state.balance;
    return Object.freeze({
      ok: false,
      sandboxFree: false,
      reasonCode: 'INSUFFICIENT_POINTS',
      charged: 0,
      required: totalCost,
      balance: state.balance,
      deficit,
      reason: `增援点数不足（需 ${totalCost}，当前 ${state.balance}，缺 ${deficit}）`,
    });
  }

  state.balance = Math.max(0, state.balance - totalCost);
  state.totalSpent += totalCost;
  state.totalFreightSpent += freightCost;
  if (quote?.fixedWingRearm) state.totalRearmSpent += totalCost;

  return Object.freeze({
    ok: true,
    sandboxFree: false,
    reasonCode: 'OK',
    charged: totalCost,
    freightCost,
    balance: state.balance,
    deficit: 0,
    reason: '',
  });
}

/**
 * 纯规则：记录 A / B / C 战略区首次占领奖励（+400 余额 & +400 阶段流水池，重复占领零二次发钱）。
 */
export function recordZoneCapture(state, zoneId, { scales = GLOBAL_BALANCE_SCALES } = {}) {
  const zone = String(zoneId || '').trim().toUpperCase();
  if (!state || !ECONOMY_CAPTURE_ZONES.includes(zone)) {
    return Object.freeze({
      ok: false,
      duplicate: false,
      zone,
      instantBonus: 0,
      stagePoolBonus: 0,
      balance: state?.balance || 0,
      reason: `非法占领区代号：${zoneId}`,
    });
  }

  if (state.capturedZones.includes(zone)) {
    return Object.freeze({
      ok: true,
      duplicate: true,
      zone,
      instantBonus: 0,
      stagePoolBonus: 0,
      balance: state.balance,
      stagePoolRemaining: state.stagePoolRemaining,
      reason: `${zone} 区已完成首占，重复占领不重复发钱`,
    });
  }

  const cfg = deriveEconomyConfig(scales);
  state.capturedZones.push(zone);
  state.balance += cfg.zoneCaptureInstantBonus;
  state.totalZoneBonusEarned += cfg.zoneCaptureInstantBonus;
  state.stagePoolUnlockedTotal += cfg.zoneCaptureStagePoolBonus;
  state.stagePoolRemaining = roundTo(state.stagePoolUnlockedTotal - state.stagePoolEarnedTotal, 6);
  // V004 战略正反馈：首次占领 A/B/C 区即赠 1 张 C-17 战略空降券并重置 C-17 冷却
  state.c17Tickets = Math.max(0, Math.floor(Number(state.c17Tickets) || 0)) + 1;
  state.c17CooldownSec = 0;

  return Object.freeze({
    ok: true,
    duplicate: false,
    zone,
    instantBonus: cfg.zoneCaptureInstantBonus,
    stagePoolBonus: cfg.zoneCaptureStagePoolBonus,
    c17TicketGranted: 1,
    c17Tickets: state.c17Tickets,
    balance: state.balance,
    stagePoolRemaining: state.stagePoolRemaining,
    reason: '',
  });
}

/**
 * 纯规则：记录丧尸击杀赏金（按开局总尸数归一化单价，整局总赏金严格封顶 killBountyPoolCap=1,000）。
 */
export function recordZombieKills(state, killCount = 1, { scales = GLOBAL_BALANCE_SCALES } = {}) {
  if (!state) return null;
  const kills = Math.max(0, Math.floor(Number(killCount) || 0));
  // 赏金有上限，击杀统计仍需累计。
  state.killsRecorded += kills;
  if (kills <= 0 || state.killBountyPoolRemaining <= 1e-9) {
    return Object.freeze({
      killsProcessed: kills,
      addedWhole: 0,
      killBountyEarnedTotal: state.killBountyEarnedTotal,
      killBountyPoolRemaining: state.killBountyPoolRemaining,
      balance: state.balance,
    });
  }

  const cfg = deriveEconomyConfig(scales);
  const perZombieBounty = cfg.killBountyPoolCap / Math.max(1, state.initialTotalZombies);
  const rawGain = Math.min(state.killBountyPoolRemaining, kills * perZombieBounty);
  const beforeEarned = Number(state.killBountyEarnedTotal) || 0;
  let afterEarned = Math.min(cfg.killBountyPoolCap, beforeEarned + rawGain);
  if (cfg.killBountyPoolCap - afterEarned <= 1e-5) {
    afterEarned = cfg.killBountyPoolCap;
  }
  const addedWhole = Math.max(0, Math.floor(afterEarned + 1e-9) - Math.floor(beforeEarned + 1e-9));

  state.killBountyEarnedTotal = afterEarned;
  state.killBountyPoolRemaining = Math.max(0, roundTo(cfg.killBountyPoolCap - afterEarned, 6));
  if (state.killBountyPoolRemaining <= 1e-6) state.killBountyPoolRemaining = 0;
  state.balance = Math.max(0, state.balance + addedWhole);

  return Object.freeze({
    killsProcessed: kills,
    addedWhole,
    killBountyEarnedTotal: state.killBountyEarnedTotal,
    killBountyPoolRemaining: state.killBountyPoolRemaining,
    balance: state.balance,
  });
}

/**
 * 纯规则：执行固定翼特种支援（C-17 整排 / C-130 三载荷）扣费、战略券消耗与冷却启动原子事务。
 */
export function spendForFixedWingSupport(state, order, scales = GLOBAL_BALANCE_SCALES) {
  if (!state || !order) {
    return Object.freeze({ ok: false, reasonCode: 'INVALID_ORDER', charged: 0, balance: state?.balance || 0, reason: '无效特种支援订单' });
  }
  if (!order.valid) {
    return Object.freeze({ ok: false, reasonCode: 'ORDER_INVALID', charged: 0, balance: state.balance, reason: order.reason || '当前不满足呼叫条件' });
  }
  const spendRes = spendForDeployment(state, order);
  if (!spendRes.ok) return spendRes;

  const tier = String(order.tier || '').trim().toLowerCase();
  if (tier === 'c17') {
    if (order.useTicket && state.c17Tickets > 0) {
      state.c17Tickets = Math.max(0, state.c17Tickets - 1);
    } else if (!state.sandboxInfinitePoints) {
      state.c17CooldownSec = FIXED_WING_SUPPORT_BASE_PROFILES.c17.cooldownSec;
    }
  } else if (tier === 'c130') {
    state.c130CooldownSec = FIXED_WING_SUPPORT_BASE_PROFILES.c130.cooldownSec;
    if (!spendRes.sandboxFree) state.totalSpecialSupportSpent += spendRes.charged;
  }

  return Object.freeze({
    ...spendRes,
    tier,
    usedTicket: Boolean(tier === 'c17' && order.useTicket),
    c17Tickets: state.c17Tickets,
    c17CooldownSec: state.c17CooldownSec,
    c130CooldownSec: state.c130CooldownSec,
    scalesApplied: resolveCostScale(scales),
  });
}

const NEXT_FIXED_WING_SERVICE_STATE = Object.freeze({
  kc130_resupply: 'kc130CooldownSec',
  mc130_special_ops: 'mc130CooldownSec',
  ea6b_ew_pulse: 'ea6bCooldownSec',
});

function resolveNextFixedWingServiceProfile(serviceId) {
  const id = String(serviceId || '').trim().toLowerCase();
  if (id === 'kc130_resupply') return FIXED_WING_SUPPORT_BASE_PROFILES.kc130;
  if (id === 'mc130_special_ops') return FIXED_WING_SUPPORT_BASE_PROFILES.mc130;
  if (id === 'ea6b_ew_pulse') return FIXED_WING_SUPPORT_BASE_PROFILES.ea6b;
  return null;
}

/**
 * 纯规则：核算第二批固定翼服务订单。服务机共用 heavy_support_ew 飞行族，费用与冷却按服务契约分开。
 */
export function evaluateFixedWingServiceOrder(serviceId, {
  cooldownRemainingSec = 0,
  scales = GLOBAL_BALANCE_SCALES,
} = {}) {
  const id = String(serviceId || '').trim().toLowerCase();
  const cfg = resolveNextFixedWingServiceProfile(id);
  if (!cfg) {
    return Object.freeze({
      valid: false,
      serviceId: id,
      totalCost: 0,
      cooldownSec: 0,
      reasonCode: 'UNKNOWN_SERVICE',
      reason: '未登记的固定翼支援服务',
    });
  }
  const remain = Math.max(0, Number(cooldownRemainingSec) || 0);
  const cost = Math.max(0, Math.round((Number(cfg.costBase) || 0) * resolveCostScale(scales)));
  if (remain > 1e-3) {
    return Object.freeze({
      valid: false,
      serviceId: id,
      label: cfg.label,
      totalCost: cost,
      cooldownSec: cfg.cooldownSec,
      cooldownRemainingSec: roundTo(remain, 1),
      reasonCode: 'COOLDOWN',
      reason: `${cfg.label} 冷却中（剩余 ${Math.ceil(remain)}s）`,
    });
  }
  return Object.freeze({
    valid: true,
    serviceId: id,
    label: cfg.label,
    totalCost: cost,
    freightCost: 0,
    cooldownSec: cfg.cooldownSec,
    cooldownRemainingSec: 0,
    reasonCode: 'OK',
    reason: '',
    tier: 'fixed_wing_service',
  });
}

/**
 * 纯规则：执行第二批固定翼服务扣费与独立冷却原子事务。
 */
export function spendForFixedWingService(state, order, scales = GLOBAL_BALANCE_SCALES) {
  if (!state || !order) {
    return Object.freeze({ ok: false, reasonCode: 'INVALID_ORDER', charged: 0, balance: state?.balance || 0, reason: '无效固定翼服务订单' });
  }
  if (!order.valid) {
    return Object.freeze({ ok: false, reasonCode: 'ORDER_INVALID', charged: 0, balance: state.balance, reason: order.reason || '当前不满足固定翼服务呼叫条件' });
  }
  const stateKey = NEXT_FIXED_WING_SERVICE_STATE[order.serviceId];
  const spendRes = spendForDeployment(state, order);
  if (!spendRes.ok) return spendRes;
  if (stateKey && !spendRes.sandboxFree) state[stateKey] = Math.max(0, Number(order.cooldownSec) || 0);
  if (!spendRes.sandboxFree) state.totalSpecialSupportSpent += spendRes.charged;
  return Object.freeze({
    ...spendRes,
    serviceId: order.serviceId,
    cooldownSec: stateKey ? state[stateKey] : 0,
    scalesApplied: resolveCostScale(scales),
  });
}

/**
 * 纯规则：执行在途空运紧急撤单入账（100% 退还车价，运费与战略券沉没不退）。
 */
export function creditInFlightCancel(state, params = {}) {
  const evalRes = evaluateInFlightCancelEligibility(params);
  if (!evalRes.allowed) {
    return Object.freeze({
      ...evalRes,
      balance: state ? state.balance : 0,
    });
  }
  if (state) {
    state.balance = Math.max(0, state.balance + evalRes.refund);
    state.totalInFlightCancelRefunded = (Number(state.totalInFlightCancelRefunded) || 0) + evalRes.refund;
  }
  return Object.freeze({
    ...evalRes,
    balance: state ? state.balance : evalRes.refund,
  });
}

/**
 * 纯规则：执行安全撤离并入账折旧残值（运费 100% 不退）。
 */
export function creditUnitRetreat(state, params = {}) {
  const res = computeRetreatRefund(params);
  if (state) {
    state.balance = Math.max(0, state.balance + res.refund);
    state.totalRetreatRefunded += res.refund;
  }
  return Object.freeze({
    ...res,
    balance: state ? state.balance : res.refund,
  });
}

/**
 * 实战增援枯竭判定。最后一架固定翼返场、尚未登记入库时，仍有可回收的复飞资格。
 */
export function evaluateDefeatSoftLock(
  state,
  {
    activeCombatUnits = 0,
    inFlightAirdrops = 0,
    readyFixedWingCount = 0,
    returningFixedWingCount = 0,
    minDeployableCost = null,
    scales = GLOBAL_BALANCE_SCALES,
  } = {},
) {
  const minCost = minDeployableCost !== null && minDeployableCost !== undefined && Number.isFinite(Number(minDeployableCost))
    ? Math.max(1, Math.round(Number(minDeployableCost)))
    : computeMinimumDeployableCost(scales);
  const balance = Math.max(0, Number(state?.balance) || 0);
  const poolRem = Math.max(0, Number(state?.stagePoolRemaining) || 0);
  const recoverableFunds = roundTo(balance + poolRem, 2);

  if (state?.sandboxInfinitePoints) {
    return Object.freeze({
      defeated: false,
      sandboxBypass: true,
      minDeployableCost: minCost,
      recoverableFunds,
      reason: '',
    });
  }

  const combatZero = Math.max(0, Math.floor(Number(activeCombatUnits) || 0)) === 0;
  const airdropZero = Math.max(0, Math.floor(Number(inFlightAirdrops) || 0)) === 0;
  const readyAirZero = Math.max(0, Math.floor(Number(readyFixedWingCount) || 0)) === 0;
  const noFunds = recoverableFunds < minCost;
  const defeated = combatZero && airdropZero && readyAirZero && !(returningFixedWingCount > 0) && noFunds;

  const reason = defeated
    ? `没有可用或在途的单位。余额加上剩余自动收入共 ${Math.floor(recoverableFunds)} 点，部署至少需要 ${minCost} 点。`
    : '';
  if (state) {
    state.defeated = defeated;
    state.defeatReason = reason;
  }

  return Object.freeze({
    defeated,
    sandboxBypass: false,
    minDeployableCost: minCost,
    recoverableFunds,
    reason,
  });
}

/**
 * 纯规则：F8 开发者面板经济沙盒操作（无限点数开关 / +1000 / 解锁全区池 / 重置经济）。
 */
export function applySandboxAction(state, action, payload = {}, scales = GLOBAL_BALANCE_SCALES) {
  if (!state) return null;
  const act = String(action || '').trim().toLowerCase();
  if (act === 'toggle_infinite') {
    state.sandboxInfinitePoints = !state.sandboxInfinitePoints;
    if (state.sandboxInfinitePoints) {
      state.defeated = false;
      state.defeatReason = '';
    }
  } else if (act === 'set_infinite') {
    state.sandboxInfinitePoints = Boolean(payload?.enabled);
    if (state.sandboxInfinitePoints) {
      state.defeated = false;
      state.defeatReason = '';
    }
  } else if (act === 'add_points') {
    const delta = Math.max(0, Math.round(Number(payload?.amount ?? 1000) || 1000));
    state.balance = Math.max(0, state.balance + delta);
    state.defeated = false;
    state.defeatReason = '';
  } else if (act === 'set_balance') {
    const nextBal = Math.max(0, Math.round(Number(payload?.balance ?? 0) || 0));
    state.balance = nextBal;
    if (nextBal > 0) {
      state.defeated = false;
      state.defeatReason = '';
    }
  } else if (act === 'unlock_all_zones') {
    for (const z of ECONOMY_CAPTURE_ZONES) {
      recordZoneCapture(state, z, { scales });
    }
    state.defeated = false;
    state.defeatReason = '';
  } else if (act === 'grant_c17_ticket') {
    const add = Math.max(1, Math.floor(Number(payload?.count ?? 1) || 1));
    state.c17Tickets = Math.max(0, Math.floor(Number(state.c17Tickets) || 0)) + add;
    state.c17CooldownSec = 0;
  } else if (act === 'reset_support_cooldowns') {
    state.c17CooldownSec = 0;
    state.c130CooldownSec = 0;
    state.kc130CooldownSec = 0;
    state.mc130CooldownSec = 0;
    state.ea6bCooldownSec = 0;
  } else if (act === 'reset') {
    const fresh = createEconomyState({
      initialTotalZombies: payload?.initialTotalZombies ?? state.initialTotalZombies,
      scales,
      sandboxInfinitePoints: payload?.sandboxInfinitePoints ?? state.sandboxInfinitePoints,
    });
    Object.assign(state, fresh);
  }
  return getEconomySnapshot(state, { scales });
}

/**
 * 纯规则：生成 HUD 顶栏、Tooltip、F8 面板及战败弹层所需的只读经济快照。
 */
export function getEconomySnapshot(
  state,
  {
    activeFieldValue = state?.activeFieldValue || 0,
    minDeployableCost = null,
    scales = GLOBAL_BALANCE_SCALES,
  } = {},
) {
  const s = state || createEconomyState({ scales });
  const tax = computeUpkeepTaxMetrics(activeFieldValue, s.stagePoolRemaining, scales);
  const minCost = minDeployableCost !== null && minDeployableCost !== undefined && Number.isFinite(Number(minDeployableCost))
    ? Math.max(1, Math.round(Number(minDeployableCost)))
    : computeMinimumDeployableCost(scales);
  return Object.freeze({
    specVersion: s.specVersion || ECONOMY_BASE_CONFIG.specVersion,
    balance: s.balance,
    netIncomePerSec: tax.netIncomePerSec,
    potentialIncomePerSec: tax.potentialIncomePerSec,
    baseIncomePerSec: tax.baseIncomePerSec,
    taxFactor: tax.taxFactor,
    taxPenaltyPct: tax.taxPenaltyPct,
    activeFieldValue: tax.activeFieldValue,
    upkeepTaxCap: tax.upkeepTaxCap,
    stagePoolRemaining: roundTo(s.stagePoolRemaining, 2),
    stagePoolUnlockedTotal: s.stagePoolUnlockedTotal,
    stagePoolEarnedTotal: roundTo(s.stagePoolEarnedTotal, 2),
    killBountyPoolRemaining: roundTo(s.killBountyPoolRemaining, 2),
    killsRecorded: s.killsRecorded,
    killBountyEarnedTotal: roundTo(s.killBountyEarnedTotal, 2),
    killBountyPoolCap: s.killBountyPoolCap,
    capturedZones: Object.freeze([...s.capturedZones]),
    totalSpent: s.totalSpent,
    totalFreightSpent: s.totalFreightSpent,
    totalRearmSpent: s.totalRearmSpent,
    totalZoneBonusEarned: s.totalZoneBonusEarned,
    totalRetreatRefunded: s.totalRetreatRefunded,
    totalInFlightCancelRefunded: Number(s.totalInFlightCancelRefunded) || 0,
    totalSpecialSupportSpent: Number(s.totalSpecialSupportSpent) || 0,
    c17Tickets: Math.max(0, Math.floor(Number(s.c17Tickets) || 0)),
    c17CooldownSec: roundTo(Math.max(0, Number(s.c17CooldownSec) || 0), 1),
    c130CooldownSec: roundTo(Math.max(0, Number(s.c130CooldownSec) || 0), 1),
    kc130CooldownSec: roundTo(Math.max(0, Number(s.kc130CooldownSec) || 0), 1),
    mc130CooldownSec: roundTo(Math.max(0, Number(s.mc130CooldownSec) || 0), 1),
    ea6bCooldownSec: roundTo(Math.max(0, Number(s.ea6bCooldownSec) || 0), 1),
    rotorAirspaceCap: V004_ROTOR_AIRSPACE_CAP,
    sandboxInfinitePoints: Boolean(s.sandboxInfinitePoints),
    defeated: Boolean(s.defeated),
    defeatReason: s.defeatReason || '',
    minDeployableCost: minCost,
  });
}
