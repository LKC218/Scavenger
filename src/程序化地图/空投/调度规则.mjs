/** 按架次派机、并发名额、空域错层与整单选机。自动推荐与货单评估在本模块内协作。 */
import { GLOBAL_BALANCE_SCALES } from '../数值基底与倍率规范.mjs';
import {
  DEG2RAD,
  MAX_CONCURRENT_AIRDROP_FLIGHTS,
  MAX_TOTAL_AIRDROP_FLIGHTS,
  AIRDROP_DELIVERY_TIER_ORDER,
  AIRDROP_TIER_CONCURRENCY_LIMITS,
  AIRDROP_DELIVERY_MODE_LABELS,
  TANDEM_HEAVY_LIFT_SPECS,
  AIRDROP_DELIVERY_TIERS,
  roundTo,
  normalizeDeliveryTier,
} from './机型配置.mjs';
import {
  extractItemsList,
  classifyGroundVehicleForAirdrop,
  deriveSortieFreightCost,
  resolveSortieLoadSpec,
  packFixedWingCargoSorties,
  resolveConcreteAircraftSlug,
  deriveDeliveryTierSpec,
  checkManifestTierFit,
} from './装载规则.mjs';

const RELEASED_FLIGHT_STAGES = new Set([
  'egress',
  'egress_climb',
  'egress_turn',
  'egress_exit',
  'leaving',
  'returning',
  'rtb',
  'done',
  'completed',
  'despawned',
  'cancelled',
  'aborted',
]);

const FINISHED_FLIGHT_STAGES = new Set([
  'done',
  'completed',
  'despawned',
  'cancelled',
  'aborted',
]);

/**
 * 纯规则：判断一条架次记录是否仍占用「投送并发名额」（进入离场/返航/结束态即刻释放）。
 */
export function isFlightOccupyingDeliverySlot(flight) {
  if (!flight || typeof flight !== 'object') return false;
  if (flight.releasedSlot === true || flight.deliveryCompleted === true || flight.isEgressing === true || flight.done === true) {
    return false;
  }
  const stage = String(flight.stage || flight.phase || flight.state || '').trim().toLowerCase();
  if (stage && RELEASED_FLIGHT_STAGES.has(stage)) return false;
  return true;
}

/**
 * 纯规则：判断一条架次记录是否仍在战区空域内（含离场中，计入 MAX_TOTAL_AIRDROP_FLIGHTS=10 硬防线）。
 */
export function isFlightInAir(flight) {
  if (!flight || typeof flight !== 'object') return false;
  if (flight.done === true || flight.despawned === true) return false;
  const stage = String(flight.stage || flight.phase || flight.state || '').trim().toLowerCase();
  if (stage && FINISHED_FLIGHT_STAGES.has(stage)) return false;
  return true;
}

/** 从当前或旧版架次记录中取得运输档位，供调度和返航共用。 */
export function resolveFlightTier(flight) {
  if (!flight || typeof flight !== 'object') return 'c130';
  return normalizeDeliveryTier(
    flight.tier
      || flight.deliveryTier
      || flight.spec?.tierId
      || flight.spec?.modelSlug
      || flight.modelSlug
      || flight.aircraftSlug
      || flight.spec?.tier,
    'c130',
  );
}

/**
 * 纯规则：同型按架次打包调度器（每次递增 1 组：单机 N 辆或双机 1 辆）。
 */
export function planSortieDispatchOrder(
  vehicleInfo,
  tierOrSlug,
  {
    dispatchGroups = 1,
    seqIndex = 0,
    scales = GLOBAL_BALANCE_SCALES,
  } = {},
) {
  const groups = Math.max(1, Math.floor(Number(dispatchGroups) || 1));
  const loadSpec = resolveSortieLoadSpec(tierOrSlug, vehicleInfo, { scales, quantity: groups });
  const totalVehicles = groups * loadSpec.vehiclesPerSortie;
  const loadWithQty = resolveSortieLoadSpec(tierOrSlug, vehicleInfo, { scales, quantity: loadSpec.vehiclesPerSortie });
  const requiredAircraftCount = groups * loadWithQty.aircraftPerVehicle;
  const totalFreightCost = groups * loadWithQty.sortieFreight;
  const items = Array.from({ length: totalVehicles }, () => vehicleInfo);
  const concreteSlug = resolveConcreteAircraftSlug(loadWithQty.tier, items, seqIndex);

  return Object.freeze({
    tier: loadWithQty.tier,
    modelSlug: concreteSlug,
    vehicleClass: loadWithQty.vehicleClass,
    dispatchGroups: groups,
    vehiclesPerSortie: loadWithQty.vehiclesPerSortie,
    aircraftPerVehicle: loadWithQty.aircraftPerVehicle,
    totalVehicles,
    requiredAircraftCount,
    deliveryMode: loadWithQty.deliveryMode,
    deliveryModeLabel: loadWithQty.deliveryModeLabel,
    ratioLabel: loadWithQty.ratioLabel,
    isTandemHeavyLift: loadWithQty.isTandemHeavyLift,
    isLapes: loadWithQty.isLapes,
    singleAircraftFreight: loadWithQty.singleAircraftFreight,
    sortieFreight: loadWithQty.sortieFreight,
    totalFreightCost,
    tandemSpec: loadWithQty.tandemSpec,
    lapesSpec: loadWithQty.lapesSpec,
  });
}

/**
 * 纯规则：规划旋翼/鱼鹰双机协同重吊（2架 = 1辆）左右僚机世界坐标偏移、主钢缆长、均衡横梁宽与强制左右分流方向。
 */
export function planTandemFormationOffsets(
  tierOrSlug,
  centerX = 0,
  centerZ = 0,
  headingYawRad = 0,
) {
  const tier = normalizeDeliveryTier(tierOrSlug, 'ch47');
  const spec = TANDEM_HEAVY_LIFT_SPECS[tier] || TANDEM_HEAVY_LIFT_SPECS.ch47;
  const cx = Number.isFinite(Number(centerX)) ? Number(centerX) : 0;
  const cz = Number.isFinite(Number(centerZ)) ? Number(centerZ) : 0;
  const yaw = Number.isFinite(Number(headingYawRad)) ? Number(headingYawRad) : 0;
  const halfSpacingM = spec.lateralSpacingM * 0.5;
  // 航向 (sin(yaw), cos(yaw)) 时，左侧单位矢量为 (cos(yaw), -sin(yaw))
  const leftX = Math.cos(yaw);
  const leftZ = -Math.sin(yaw);

  const leftWing = Object.freeze({
    role: 'left',
    forceTurnSign: -1,
    lateralOffsetM: halfSpacingM,
    x: roundTo(cx + leftX * halfSpacingM, 3),
    z: roundTo(cz + leftZ * halfSpacingM, 3),
    yaw,
  });
  const rightWing = Object.freeze({
    role: 'right',
    forceTurnSign: 1,
    lateralOffsetM: -halfSpacingM,
    x: roundTo(cx - leftX * halfSpacingM, 3),
    z: roundTo(cz - leftZ * halfSpacingM, 3),
    yaw,
  });
  const distanceM = roundTo(Math.hypot(leftWing.x - rightWing.x, leftWing.z - rightWing.z), 3);

  return Object.freeze({
    tier,
    lateralSpacingM: spec.lateralSpacingM,
    halfSpacingM,
    cableLengthM: spec.cableLengthM,
    spreaderWidthM: spec.spreaderWidthM,
    minClearanceM: spec.minClearanceM,
    distanceM,
    leftWing,
    rightWing,
  });
}

/**
 * 纯规则：空运机群并发门禁（支持双机协同原子占 2 槽 requiredSlots=2，绝不派发半对编组）。
 */
export function checkFleetConcurrencyGate({
  activeFlights = [],
  requestedTier = 'c130',
  requiredSlots = 1,
  allowMerge = false,
  mergeHost = null,
  maxConcurrent = MAX_CONCURRENT_AIRDROP_FLIGHTS,
  maxTotal = MAX_TOTAL_AIRDROP_FLIGHTS,
  tierLimits = AIRDROP_TIER_CONCURRENCY_LIMITS,
} = {}) {
  const normTier = normalizeDeliveryTier(requestedTier, 'c130');
  const tierDef = AIRDROP_DELIVERY_TIERS[normTier] || AIRDROP_DELIVERY_TIERS.c130;
  const reqSlots = Math.max(1, Math.floor(Number(requiredSlots) || 1));
  const globalCap = Math.max(1, Math.floor(Number(maxConcurrent) || MAX_CONCURRENT_AIRDROP_FLIGHTS));
  const totalCap = Math.max(globalCap, Math.floor(Number(maxTotal) || MAX_TOTAL_AIRDROP_FLIGHTS));
  const flights = Array.isArray(activeFlights) ? activeFlights.filter(Boolean) : [];

  const tierDelivering = { c17: 0, c130: 0, v22: 0, ch53: 0, ch47: 0 };
  const tierInAir = { c17: 0, c130: 0, v22: 0, ch53: 0, ch47: 0 };
  let totalInAirCount = 0;
  let globalDeliveringCount = 0;
  let egressingCount = 0;

  for (let i = 0; i < flights.length; i += 1) {
    const f = flights[i];
    if (!isFlightInAir(f)) continue;
    totalInAirCount += 1;
    const fTier = resolveFlightTier(f);
    if (Object.hasOwn(tierInAir, fTier)) tierInAir[fTier] += 1;
    if (isFlightOccupyingDeliverySlot(f)) {
      globalDeliveringCount += 1;
      if (Object.hasOwn(tierDelivering, fTier)) tierDelivering[fTier] += 1;
    } else {
      egressingCount += 1;
    }
  }

  const globalRemaining = Math.max(0, globalCap - globalDeliveringCount);
  const totalRemaining = Math.max(0, totalCap - totalInAirCount);
  const tierSummary = {};
  for (const t of AIRDROP_DELIVERY_TIER_ORDER) {
    const limit = Math.max(1, Math.floor(Number(tierLimits?.[t] ?? AIRDROP_TIER_CONCURRENCY_LIMITS[t]) || 1));
    const used = tierDelivering[t] || 0;
    const remaining = Math.max(0, limit - used);
    tierSummary[t] = Object.freeze({
      tier: t,
      label: AIRDROP_DELIVERY_TIERS[t].label,
      used,
      limit,
      remaining,
      inAir: tierInAir[t] || 0,
      available: remaining > 0 && globalRemaining > 0 && totalRemaining > 0,
      tandemAvailable: remaining >= 2 && globalRemaining >= 2 && totalRemaining >= 2,
    });
  }

  const reqSummary = tierSummary[normTier];
  const basePayload = {
    requestedTier: normTier,
    requestedLabel: tierDef.label,
    requiredSlots: reqSlots,
    globalDeliveringCount,
    globalLimit: globalCap,
    globalRemaining,
    egressingCount,
    totalInAirCount,
    totalLimit: totalCap,
    totalRemaining,
    tierDeliveringCount: reqSummary.used,
    tierLimit: reqSummary.limit,
    tierRemaining: reqSummary.remaining,
    tierSummary: Object.freeze(tierSummary),
  };

  if (allowMerge && mergeHost && reqSlots === 1) {
    return Object.freeze({
      ok: true,
      allowed: true,
      merged: true,
      reasonCode: 'MERGED',
      reason: '',
      ...basePayload,
    });
  }

  if (totalInAirCount + reqSlots > totalCap) {
    return Object.freeze({
      ok: false,
      allowed: false,
      merged: false,
      reasonCode: 'TOTAL_AIRSPACE_FULL',
      reason: reqSlots > 1
        ? `双机协同需 ${reqSlots} 个空域机位，当前在空总数 ${totalInAirCount}/${totalCap} 余量不足`
        : `战区空域在空运输机已达硬上限（${totalInAirCount}/${totalCap}），等待返航离场完成`,
      ...basePayload,
    });
  }

  if (globalDeliveringCount + reqSlots > globalCap) {
    return Object.freeze({
      ok: false,
      allowed: false,
      merged: false,
      reasonCode: 'GLOBAL_CONCURRENCY_FULL',
      reason: reqSlots > 1
        ? `双机协同重吊需 ${reqSlots} 个全局并发槽，当前已占 ${globalDeliveringCount}/${globalCap}`
        : `全局并发投送架次已满（${globalDeliveringCount}/${globalCap}），投送完成切离场后即刻释放`,
      ...basePayload,
    });
  }

  if (reqSummary.used + reqSlots > reqSummary.limit) {
    return Object.freeze({
      ok: false,
      allowed: false,
      merged: false,
      reasonCode: 'TIER_CONCURRENCY_FULL',
      reason: reqSlots > 1
        ? `${tierDef.label} 双机协同需同时出动 ${reqSlots} 架，当前并发余量不足（${reqSummary.used}/${reqSummary.limit}）`
        : `${tierDef.label} 并发已满（${reqSummary.used}/${reqSummary.limit}），可切换其他机型或等待释放`,
      ...basePayload,
    });
  }

  return Object.freeze({
    ok: true,
    allowed: true,
    merged: false,
    reasonCode: 'OK',
    reason: '',
    ...basePayload,
  });
}

const STAGGER_LATERAL_PATTERN = Object.freeze([0, -1, 1, -2, 2, -3, 3, -4, 4, 5]);
const STAGGER_BEARING_DEG_PATTERN = Object.freeze([0, -6.5, 6.5, -13.0, 13.0, -18.0, 18.0, -22.0, 22.0, 26.0]);

/**
 * 纯规则：计算 5 架并发空域高度错层、横向航道偏移、进场方位微偏与左右离场分流建议（防同侧同高叠机穿模）。
 * - 5 档基础高度带彼此不重叠：c17(158m) > c130(130..144m) > v22(96..110m) > ch53(66..86m) > ch47(46..62m)；
 * - 同档多架再叠加层级高度差、横向走廊错位（固定翼 68m / 旋翼 42~46m）与 ±6.5°/±13° 扇形方位微偏。
 */
export function computeAirspaceStaggerSlot(activeFlights = [], tier = 'c130', options = {}) {
  const normTier = normalizeDeliveryTier(tier, 'c130');
  const tierDef = AIRDROP_DELIVERY_TIERS[normTier] || AIRDROP_DELIVERY_TIERS.c130;
  const flights = (Array.isArray(activeFlights) ? activeFlights : []).filter(isFlightInAir);
  const entryEdge = String(options?.entryEdge || '').toUpperCase();

  const usedGlobalSlots = new Set();
  const usedTierRanks = new Set();
  let leftTurnCount = 0;
  let rightTurnCount = 0;

  for (let i = 0; i < flights.length; i += 1) {
    const f = flights[i];
    const gSlot = Number.isInteger(f.staggerSlot)
      ? f.staggerSlot
      : (Number.isInteger(f.laneSlot) ? f.laneSlot : -1);
    const sameEdge = !entryEdge || !f.entryEdge || String(f.entryEdge).toUpperCase() === entryEdge;
    if (gSlot >= 0 && sameEdge) usedGlobalSlots.add(gSlot);

    const fTier = resolveFlightTier(f);
    if (fTier === normTier) {
      const tRank = Number.isInteger(f.tierRank) ? f.tierRank : usedTierRanks.size;
      usedTierRanks.add(tRank);
    }

    const side = Number(f.egressPlan?.turnSign ?? f.turnSideBias ?? 0);
    if (side < 0) leftTurnCount += 1;
    else if (side > 0) rightTurnCount += 1;
  }

  let slotIndex = 0;
  while (usedGlobalSlots.has(slotIndex) && slotIndex < MAX_TOTAL_AIRDROP_FLIGHTS - 1) {
    slotIndex += 1;
  }
  let tierRank = 0;
  while (usedTierRanks.has(tierRank) && tierRank < MAX_TOTAL_AIRDROP_FLIGHTS - 1) {
    tierRank += 1;
  }

  const patternIdx = slotIndex % STAGGER_LATERAL_PATTERN.length;
  const lateralMultiplier = STAGGER_LATERAL_PATTERN[patternIdx];
  const lateralOffsetM = lateralMultiplier * tierDef.lateralStepM;
  const bearingOffsetDeg = STAGGER_BEARING_DEG_PATTERN[patternIdx];
  const bearingOffsetRad = roundTo(bearingOffsetDeg * DEG2RAD, 6);
  const altOffsetM = tierRank * tierDef.altRankStepM;
  const approachAltM = tierDef.baseApproachAltM + altOffsetM;

  let turnSideBias = slotIndex % 2 === 0 ? 1 : -1;
  if (leftTurnCount < rightTurnCount) turnSideBias = -1;
  else if (rightTurnCount < leftTurnCount) turnSideBias = 1;

  return Object.freeze({
    tier: normTier,
    slotIndex,
    laneSlot: slotIndex,
    staggerSlot: slotIndex,
    tierRank,
    baseApproachAltM: tierDef.baseApproachAltM,
    altOffsetM,
    approachAltM,
    lateralOffsetM,
    bearingOffsetDeg,
    bearingOffsetRad,
    turnSideBias,
  });
}

/**
 * 纯规则：默认自动推荐最优运输机档位（支持单车对象或待发载具列表）。
 * - 重甲单车或混编超出 C-130(6权) / 重型+非重型混编 -> C-17(12权)
 * - 中/轻多车且可由 C-130 一架整编承运（权 <= 6） -> C-130
 * - 单车默认推荐：重型→C-17、中履/中轮→C-130、轻型战术→CH-47/MH-47G、超轻→V-22
 * - 开启 respectConcurrency 时顺延至下一可用且满足双机/单机所需并发槽的档位
 */
export function resolveDefaultDeliveryTier(itemsOrVehicle, options = {}) {
  const items = extractItemsList(itemsOrVehicle);
  if (items.length === 0) return null;

  const classes = items.map(it => classifyGroundVehicleForAirdrop(it));
  const hasHeavy = classes.some(c => c.vehicleClass === 'heavy');
  const c130Pack = packFixedWingCargoSorties(items, 'c130');

  let baseTier = 'c130';
  if (hasHeavy && items.length > 1) {
    baseTier = 'c17';
  } else if (items.length === 1) {
    baseTier = classes[0].defaultTier;
  } else if (!c130Pack.ok) {
    baseTier = 'c17';
  } else {
    baseTier = 'c130';
  }

  if (options?.respectConcurrency && Array.isArray(options.activeFlights)) {
    const baseEval = evaluateAirdropCargoManifest(items, baseTier, { scales: options.scales });
    const reqSlots = baseEval.fits ? baseEval.requiredAircraftCount : 1;
    const gate = checkFleetConcurrencyGate({
      activeFlights: options.activeFlights,
      requestedTier: baseTier,
      requiredSlots: reqSlots,
    });
    if (!gate.ok && gate.reasonCode === 'TIER_CONCURRENCY_FULL') {
      for (const candidateTier of AIRDROP_DELIVERY_TIER_ORDER) {
        if (candidateTier === baseTier) continue;
        const testEval = evaluateAirdropCargoManifest(items, candidateTier, { scales: options.scales });
        if (!testEval.fits) continue;
        const candGate = checkFleetConcurrencyGate({
          activeFlights: options.activeFlights,
          requestedTier: candidateTier,
          requiredSlots: testEval.requiredAircraftCount,
        });
        if (candGate.ok) return candidateTier;
      }
    }
  }

  return baseTier;
}

/**
 * 纯规则：返回当前地面载具在全 5 档运输机下的按架次运载比、运费、投送方式与并发可用性。
 */
export function resolveDeliveryOptionsForVehicle(vehicleInfo, options = {}) {
  const scales = options?.scales || GLOBAL_BALANCE_SCALES;
  const seqIndex = Number(options?.seqIndex) || 0;
  const classified = classifyGroundVehicleForAirdrop(vehicleInfo);
  const defaultTier = resolveDefaultDeliveryTier(vehicleInfo, options);
  const activeFlights = Array.isArray(options?.activeFlights) ? options.activeFlights : null;

  return classified.eligibleTiers.map(tier => {
    const tierDef = AIRDROP_DELIVERY_TIERS[tier];
    const spec = deriveDeliveryTierSpec(tier, {
      itemsOrVehicle: vehicleInfo,
      seqIndex,
      scales,
    });
    const reqSlots = spec.aircraftPerVehicle || 1;
    const gate = activeFlights
      ? checkFleetConcurrencyGate({
          activeFlights,
          requestedTier: tier,
          requiredSlots: reqSlots,
        })
      : null;
    const tierQuota = gate?.tierSummary?.[tier] || null;

    return Object.freeze({
      tier,
      label: spec.label,
      tierLabel: tierDef.label,
      variantLabel: spec.variantLabel,
      modelSlug: spec.modelSlug,
      variantSlugs: tierDef.variantSlugs,
      aircraftClass: spec.aircraftClass,
      deliveryMode: spec.deliveryMode,
      deliveryModeLabel: spec.deliveryModeLabel,
      capacitySlots: spec.capacitySlots,
      slotCost: spec.slotCost,
      cargoWeightUnits: spec.cargoWeightUnits,
      mixedCapWeight: spec.mixedCapWeight,
      vehiclesPerSortie: spec.vehiclesPerSortie,
      aircraftPerVehicle: spec.aircraftPerVehicle,
      requiredSlots: reqSlots,
      ratioLabel: spec.ratioLabel,
      isTandemHeavyLift: spec.isTandemHeavyLift,
      isLapes: spec.isLapes,
      singleAircraftFreight: spec.singleAircraftFreight,
      sortieFreight: spec.sortieFreight,
      perVehicleFreight: spec.perVehicleFreight,
      tandemSpec: spec.tandemSpec,
      lapesSpec: spec.lapesSpec,
      maxPerFlight: spec.maxPerFlight,
      maxConcurrent: tierDef.maxConcurrent,
      remainingConcurrent: tierQuota ? tierQuota.remaining : tierDef.maxConcurrent,
      concurrencyAvailable: gate ? gate.ok : true,
      concurrencyReason: gate && !gate.ok ? gate.reason : '',
      cruiseSpeedMps: spec.cruiseSpeedMps,
      dropSpeedMps: spec.dropSpeedMps,
      egressSpeedMps: spec.egressSpeedMps,
      approachAltM: spec.approachAltM,
      dropAltM: spec.dropAltM,
      spacingM: spec.spacingM,
      opticsM: spec.opticsM,
      visionRadiusM: spec.visionRadiusM,
      visionShape: spec.visionShape,
      vehicleClass: classified.vehicleClass,
      payloadClass: classified.payloadClass,
      specOps: classified.specOps,
      recommended: tier === defaultTier,
      spec,
    });
  });
}

/**
 * 纯规则：按架次全匹配与固定翼混编待发舱评估单源（zero-float 权重核算 + 双机重吊 + LAPES 隔离）。
 */
export function evaluateAirdropCargoManifest(items = [], preferredTier = null, options = {}) {
  const list = extractItemsList(items);
  const scales = options?.scales || GLOBAL_BALANCE_SCALES;
  const seqIndex = Number(options?.seqIndex) || 0;
  const rawPref = typeof preferredTier === 'string' && preferredTier.trim().toLowerCase() === 'auto'
    ? null
    : normalizeDeliveryTier(preferredTier, null);

  if (list.length === 0) {
    const emptyTierDef = rawPref ? AIRDROP_DELIVERY_TIERS[rawPref] : null;
    return Object.freeze({
      count: 0,
      uniqueSlugCount: 0,
      isMixed: false,
      tier: rawPref,
      requestedTier: rawPref,
      upgraded: false,
      upgradedToC17: false,
      modelSlug: rawPref ? resolveConcreteAircraftSlug(rawPref, null, seqIndex) : '',
      deliveryMode: emptyTierDef ? emptyTierDef.deliveryMode : '',
      deliveryModeLabel: emptyTierDef ? AIRDROP_DELIVERY_MODE_LABELS[emptyTierDef.deliveryMode] : '',
      spec: null,
      label: emptyTierDef ? emptyTierDef.label : '',
      capacitySlots: emptyTierDef ? emptyTierDef.capacitySlots : 0,
      usedSlots: 0,
      remainingSlots: emptyTierDef ? emptyTierDef.capacitySlots : 0,
      cargoWeightUnits: 0,
      cargoCapWeight: emptyTierDef ? emptyTierDef.cargoCapWeight : 0,
      remainingCargoWeight: emptyTierDef ? emptyTierDef.cargoCapWeight : 0,
      vehiclesPerSortie: 0,
      aircraftPerVehicle: 1,
      requiredSorties: 0,
      requiredAircraftCount: 0,
      isTandemHeavyLift: false,
      isLapes: false,
      hasLapesMixConflict: false,
      singleAircraftFreight: emptyTierDef ? deriveSortieFreightCost(rawPref, { scales }) : 0,
      totalFreightCost: 0,
      ratioLabel: '',
      maxVehicles: emptyTierDef ? emptyTierDef.maxVehicles : 0,
      spacingM: emptyTierDef ? emptyTierDef.spacingM : 24,
      fits: true,
      ineligibleItems: Object.freeze([]),
      reason: '',
    });
  }

  const classifiedList = list.map(it => classifyGroundVehicleForAirdrop(it));
  const slugSet = new Set(list.map(it => String(it.slug || it.modelSlug || '')).filter(Boolean));
  const isMixed = slugSet.size > 1;
  const hasSpecOps = classifiedList.some(c => c.specOps);
  const hasHeavy = classifiedList.some(c => c.vehicleClass === 'heavy');
  const hasMedium = classifiedList.some(c => c.payloadClass === 'medium');

  const autoTier = resolveDefaultDeliveryTier(list, options);
  let resolvedTier = rawPref || autoTier || 'c130';
  let upgraded = false;
  const cargo = { list, classifiedList, isMixed, hasHeavy, hasMedium, seqIndex, scales };
  let fitCheck = checkManifestTierFit(resolvedTier, cargo);
  if (!fitCheck.ok && rawPref && options?.allowAutoUpgrade) {
    for (const upgradeCandidate of ['c130', 'c17']) {
      if (upgradeCandidate === resolvedTier) continue;
      const upCheck = checkManifestTierFit(upgradeCandidate, cargo);
      if (upCheck.ok) {
        resolvedTier = upgradeCandidate;
        fitCheck = upCheck;
        upgraded = true;
        break;
      }
    }
  }

  const repIndex = hasHeavy
    ? classifiedList.findIndex(c => c.vehicleClass === 'heavy')
    : hasMedium
      ? classifiedList.findIndex(c => c.payloadClass === 'medium')
      : (hasSpecOps ? classifiedList.findIndex(c => c.specOps) : 0);
  const representative = list[Math.max(0, repIndex)];

  const spec = deriveDeliveryTierSpec(resolvedTier, {
    itemsOrVehicle: hasSpecOps ? [representative, ...list] : representative,
    seqIndex,
    scales,
  });

  const effectiveDeliveryMode = fitCheck.loadSpec.deliveryMode || spec.deliveryMode;
  const effectiveSpec = effectiveDeliveryMode !== spec.deliveryMode
    ? Object.freeze({
        ...spec,
        deliveryMode: effectiveDeliveryMode,
        deliveryModeLabel: AIRDROP_DELIVERY_MODE_LABELS[effectiveDeliveryMode] || spec.deliveryModeLabel,
      })
    : spec;

  const cap = fitCheck.cap;
  const usedSlots = fitCheck.usedWeight;
  const remainingSlots = Math.max(0, cap - usedSlots);
  const spacingM = resolvedTier === 'c130'
    ? (hasMedium ? 24 : 22)
    : effectiveSpec.spacingM;

  const singleAircraftFreight = fitCheck.loadSpec.singleAircraftFreight;
  const totalFreightCost = singleAircraftFreight * Math.max(1, fitCheck.requiredAircraftCount);
  const upgradedToC17 = resolvedTier === 'c17' && (
    (rawPref !== null && rawPref !== 'c17')
    || (!rawPref && !hasHeavy && packFixedWingCargoSorties(list, 'c130').requiredSorties > 1)
    || (!rawPref && hasHeavy && list.length > 1)
  );

  return Object.freeze({
    count: list.length,
    uniqueSlugCount: slugSet.size,
    isMixed,
    tier: resolvedTier,
    requestedTier: rawPref,
    upgraded: upgraded || upgradedToC17,
    upgradedToC17,
    modelSlug: fitCheck.slug,
    deliveryMode: effectiveDeliveryMode,
    deliveryModeLabel: AIRDROP_DELIVERY_MODE_LABELS[effectiveDeliveryMode] || effectiveSpec.deliveryModeLabel,
    spec: effectiveSpec,
    label: effectiveSpec.label,
    capacitySlots: cap,
    maxVehicles: fitCheck.maxVeh,
    usedSlots,
    remainingSlots,
    cargoWeightUnits: fitCheck.usedWeight,
    cargoCapWeight: cap,
    remainingCargoWeight: remainingSlots,
    vehiclesPerSortie: fitCheck.loadSpec.vehiclesPerSortie,
    aircraftPerVehicle: fitCheck.loadSpec.aircraftPerVehicle,
    requiredSorties: fitCheck.requiredSorties,
    requiredAircraftCount: fitCheck.requiredAircraftCount,
    isTandemHeavyLift: fitCheck.isTandemHeavyLift,
    isLapes: fitCheck.isLapes,
    hasLapesMixConflict: fitCheck.hasLapesMixConflict,
    singleAircraftFreight,
    totalFreightCost,
    ratioLabel: fitCheck.loadSpec.ratioLabel,
    spacingM,
    fits: fitCheck.ok,
    ineligibleItems: Object.freeze([]),
    reason: fitCheck.reason,
  });
}

/**
 * 纯规则：判断候选地面载具能否加入当前待发空运舱。
 * - preferredTier 省略或 'auto'：支持自动升配（如 1 轻 + 1 重自动升配 C-17）；
 * - preferredTier 指定为 5 档之一：默认锁定该机型容量与载重资格校验。
 */
export function canAddToAirdropCargo(currentItems = [], candidateItem = null, preferredTier = null, options = {}) {
  const curList = extractItemsList(currentItems);
  if (!candidateItem) {
    return {
      ok: false,
      reason: '无效载具条目',
      nextEval: evaluateAirdropCargoManifest(curList, preferredTier, options),
    };
  }
  const nextEval = evaluateAirdropCargoManifest([...curList, candidateItem], preferredTier, options);
  if (!nextEval.fits) {
    const curEval = evaluateAirdropCargoManifest(curList, preferredTier, options);
    return {
      ok: false,
      reason: nextEval.reason || `本架次货舱空间不足（${nextEval.label} ${curEval.usedSlots}/${nextEval.capacitySlots} 格）`,
      nextEval,
    };
  }
  return {
    ok: true,
    reason: '',
    nextEval,
  };
}
