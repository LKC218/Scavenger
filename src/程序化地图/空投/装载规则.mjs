/** 载具分级、单机运力、运费与装箱校验。只判断能否承运，不决定派哪一档。 */
import {
  GLOBAL_BALANCE_SCALES,
  resolveVehicleKindFromRecord,
} from '../数值基底与倍率规范.mjs';
import {
  AIRDROP_DELIVERY_TIER_ORDER,
  AIRDROP_DELIVERY_MODES,
  AIRDROP_DELIVERY_MODE_LABELS,
  GROUND_VEHICLE_CLASS_ORDER,
  AIRDROP_FREIGHT_BASE_COSTS,
  AIRDROP_FIXED_WING_CARGO_CAP_WEIGHT,
  TANDEM_HEAVY_LIFT_SPECS,
  LAPES_EXTRACTION_SPEC,
  AIRDROP_SORTIE_LOAD_MATRIX,
  AIRDROP_AIRCRAFT_VARIANTS,
  AIRDROP_DELIVERY_TIERS,
  VARIANT_LOOKUP_UPPER,
  roundTo,
  deriveSpeedMpsFromKmh,
  normalizeDeliveryTier,
  resolveTransportVisionProfile,
} from './机型配置.mjs';

/** 将单个型号、载具对象或货单数组整理为有效条目列表。 */
export function extractItemsList(itemsOrVehicle) {
  if (!itemsOrVehicle) return [];
  if (Array.isArray(itemsOrVehicle)) return itemsOrVehicle.filter(Boolean);
  if (typeof itemsOrVehicle === 'object') return [itemsOrVehicle];
  if (typeof itemsOrVehicle === 'string') return [{ slug: itemsOrVehicle }];
  return [];
}

/**
 * 纯规则：识别特种作战轻型地面载具（在 CH-47 档自动派发 US_MH47 贴地机降，在 V-22 档优先派发 US_CV-22_b）。
 */
export function isSpecOpsVehicle(vehicleInfo = {}) {
  if (!vehicleInfo) return false;
  if (typeof vehicleInfo === 'string') {
    const s = vehicleInfo.toUpperCase();
    return s.includes('M1288') || s.includes('FLYER') || s.includes('GMV') || s.includes('RSOV') || s.includes('WARPIG') || s.includes('SOAR') || s.includes('SOCOM');
  }
  if (vehicleInfo.specOps === true || vehicleInfo.isSpecOps === true) return true;
  const s = String(vehicleInfo.slug || vehicleInfo.modelSlug || vehicleInfo.id || '').toUpperCase();
  const tag = String(vehicleInfo.roleTag || vehicleInfo.subTitle || vehicleInfo.name || '').toUpperCase();
  return (
    s.includes('M1288')
    || s.includes('FLYER')
    || s.includes('GMV')
    || s.includes('RSOV')
    || s.includes('WARPIG')
    || s.includes('SOAR')
    || s.includes('SOCOM')
    || tag.includes('SOAR')
    || tag.includes('SOCOM')
    || tag.includes('特战')
  );
}

/**
 * 纯规则：将全库 77 款地面载具精确归类为 5 个空运载荷级别，同时保持与既有 C-17(4格)/C-130(3格) 单车占槽兼容。
 * - heavy (2.0 格): 主战坦克、重型火炮/火箭炮/迫击炮车、重型防空/后勤卡车 → 仅 c17
 * - medium_tracked (1.5 格): 重/中型履带步战与装甲车（Bradley / AMPV 等超 28t）→ c130 / c17
 * - medium_wheeled (1.5 格): 中型轮式/两栖装甲与武装反坦克/防空车（LAV / Stryker / ACV / AAVP7 / M113 / Avenger / TOW）→ ch53 / c130 / c17
 * - light_tactical (1.0 格): 轻型战术/补给卡车与防雷车（LMTV / MTVR / MATV / M548 / F350 / Warpig）→ ch47 / ch53 / c130 / c17
 * - ultralight (1.0 格): 超轻侦察/突击/吉普（IFAV / RSOV / M1301 ISV / M1288 Flyer / HMMWV 轻型侦察）→ v22 / ch47 / ch53 / c130 / c17
 */
export function classifyGroundVehicleForAirdrop(vehicleInfo = {}) {
  const info = typeof vehicleInfo === 'string' ? { slug: vehicleInfo } : (vehicleInfo || {});
  const slug = String(info.slug || info.modelSlug || '').trim();
  const s = slug.toUpperCase();
  const cat = String(info.deployCategory || info.category || '').toLowerCase();
  const inferredKind = info.iconKind
    ? String(info.iconKind).toLowerCase()
    : (slug ? resolveVehicleKindFromRecord({ slug, category: info.category }) : '');
  const kind = String(inferredKind || '').toLowerCase();
  const specOps = isSpecOpsVehicle(info);

  // 1. 先检查是否为 28~34t 中重履带步战，避免误入 armor 通用兜底
  const isHeavyTrackedIfv = (
    !s.includes('AMPV_MCV')
    && (
      s.includes('M2A2')
      || s.includes('M2A3')
      || s.includes('M3A2')
      || s.includes('M3A3')
      || s.includes('M6_LINEBACKER')
      || s.includes('M7_BFIST')
      || s.includes('BRADLEY')
      || s.includes('AMPV')
    )
  );
  if (isHeavyTrackedIfv) {
    return Object.freeze({
      vehicleClass: 'medium_tracked',
      payloadClass: 'medium',
      slotCost: 1.5,
      cargoWeightUnitsC17: 6,
      cargoWeightUnitsC130: 6,
      specOps: false,
      eligibleTiers: AIRDROP_DELIVERY_TIER_ORDER,
      defaultTier: 'c130',
    });
  }

  // 2. 重型：主战坦克 / 重型火炮与迫击炮车 / 重型后勤 / 战略防空
  const isHeavy = (
    cat === 'armor'
    || kind === 'mbt'
    || kind === 'arty'
    || kind === 'sup'
    || s.includes('M1A')
    || s.includes('ABRAMS')
    || s.includes('M60')
    || s.includes('M10_')
    || s === 'US_M10'
    || s.includes('M8THUNDERBOLT')
    || s.includes('M551')
    || s.includes('M1_ABV')
    || s.includes('M109')
    || s.includes('M270')
    || s.includes('HIMARS')
    || s.includes('AAVP_ARTY')
    || s.includes('LMTV_BRUTUS')
    || s.includes('STRYKER_SPH')
    || s.includes('STRYKER_MGS')
    || s.includes('STRYKER_MC')
    || s.includes('AMPV_MCV')
    || s.includes('M1064')
    || s.includes('LAV_M')
    || s.includes('HEMTT')
    || s.includes('LVSR')
    || s.includes('US_PLS')
    || s.includes('_PLS')
    || s.includes('PATRIOT')
    || s.includes('CRAM')
  );
  if (isHeavy) {
    return Object.freeze({
      vehicleClass: 'heavy',
      payloadClass: 'heavy',
      slotCost: 2,
      cargoWeightUnitsC17: 12,
      cargoWeightUnitsC130: 6,
      specOps: false,
      eligibleTiers: AIRDROP_DELIVERY_TIER_ORDER,
      defaultTier: 'c17',
    });
  }

  // 3. 超轻侦察 / 突击 / 吉普类（全 5 档承运，默认推荐 V-22）
  const isMediumCombatWeaponCarrier = (
    s.includes('AVENGER')
    || s.includes('_TOW')
    || s.includes('SLAMRAAM')
    || s.includes('LMTV_MML')
    || s.includes('BATTLESHIP')
  );
  const isUltralightSlug = !isMediumCombatWeaponCarrier && (
    s.includes('IFAV')
    || s.includes('RSOV')
    || s.includes('M1301')
    || s.includes('ISV')
    || s.includes('M1288')
    || s.includes('FLYER')
    || s.includes('HMMWV')
    || s.includes('M1151')
  );
  if (isUltralightSlug) {
    return Object.freeze({
      vehicleClass: 'ultralight',
      payloadClass: 'light',
      slotCost: 1,
      cargoWeightUnitsC17: 3,
      cargoWeightUnitsC130: 2,
      specOps,
      eligibleTiers: AIRDROP_DELIVERY_TIER_ORDER,
      defaultTier: 'v22',
    });
  }

  // 4. 轻型战术 / 补给 / 防雷车（全 5 档承运，默认推荐 CH-47 / MH-47G）
  const isLightTacticalSlug = !isMediumCombatWeaponCarrier && (
    s.includes('LMTV')
    || s.includes('MTVR')
    || s.includes('MTV_')
    || s === 'US_MTV'
    || s.includes('M548')
    || s.includes('MATV')
    || s.includes('F350')
    || s.includes('WARPIG') || s.includes('SP_ZHONGYA_04') || kind === 'special_bot'
  );
  if (isLightTacticalSlug) {
    return Object.freeze({
      vehicleClass: 'light_tactical',
      payloadClass: 'light',
      slotCost: 1,
      cargoWeightUnitsC17: 4,
      cargoWeightUnitsC130: 3,
      specOps,
      eligibleTiers: AIRDROP_DELIVERY_TIER_ORDER,
      defaultTier: 'ch47',
    });
  }

  // 5. 中型轮式 / 两栖装甲与武装防空/反坦克平台（全 5 档承运，默认推荐 C-130）
  const isMediumWheeledOrAmphib = (
    isMediumCombatWeaponCarrier
    || s.includes('LAV')
    || s.includes('STRYKER')
    || s.includes('ACV')
    || s.includes('AAVP')
    || s.includes('M1117')
    || s.includes('M1200')
    || s.includes('M113')
    || s.includes('M163')
    || s.includes('M901')
    || s.includes('M981')
    || s.includes('M985')
    || kind === 'ifv'
    || kind === 'aa'
    || kind === 'atgm'
  );
  if (isMediumWheeledOrAmphib) {
    return Object.freeze({
      vehicleClass: 'medium_wheeled',
      payloadClass: 'medium',
      slotCost: 1.5,
      cargoWeightUnitsC17: 6,
      cargoWeightUnitsC130: 3,
      specOps: false,
      eligibleTiers: AIRDROP_DELIVERY_TIER_ORDER,
      defaultTier: 'c130',
    });
  }

  return classifyByCategory(kind, cat, specOps);
}

// 未匹配具体型号时沿用图标和部署分类的判定顺序。
function classifyByCategory(kind, cat, specOps) {
  if (kind === 'recon' || kind === 'scout' || cat === 'recon') {
    return Object.freeze({
      vehicleClass: 'ultralight',
      payloadClass: 'light',
      slotCost: 1,
      cargoWeightUnitsC17: 3,
      cargoWeightUnitsC130: 2,
      specOps,
      eligibleTiers: AIRDROP_DELIVERY_TIER_ORDER,
      defaultTier: 'v22',
    });
  }
  if (kind === 'supply' || kind === 'logi' || cat === 'supply') {
    return Object.freeze({
      vehicleClass: 'light_tactical',
      payloadClass: 'light',
      slotCost: 1,
      cargoWeightUnitsC17: 4,
      cargoWeightUnitsC130: 3,
      specOps,
      eligibleTiers: AIRDROP_DELIVERY_TIER_ORDER,
      defaultTier: 'ch47',
    });
  }

  // 默认归为中型轮式装甲，保障安全承运
  return Object.freeze({
    vehicleClass: 'medium_wheeled',
    payloadClass: 'medium',
    slotCost: 1.5,
    cargoWeightUnitsC17: 6,
    cargoWeightUnitsC130: 3,
    specOps: false,
    eligibleTiers: GROUND_VEHICLE_CLASS_ORDER,
    defaultTier: 'c130',
  });
}

function resolveCostScale(scales = GLOBAL_BALANCE_SCALES) {
  const s = Number(scales?.costScale);
  return Number.isFinite(s) && s > 0 ? s : 1.0;
}

/**
 * 纯规则：按 GLOBAL_BALANCE_SCALES.costScale 派生单架或整次投送的沉没运费（撤离不退还）。
 */
export function deriveSortieFreightCost(
  tierOrSlug,
  {
    vehicleInfo = null,
    deliveryMode = '',
    aircraftCount = null,
    sortieCount = 1,
    scales = GLOBAL_BALANCE_SCALES,
  } = {},
) {
  const normTier = normalizeDeliveryTier(tierOrSlug, 'c130');
  const items = extractItemsList(vehicleInfo);
  const firstClass = items.length > 0 ? classifyGroundVehicleForAirdrop(items[0]) : null;
  const vClass = firstClass?.vehicleClass || '';
  const modeLower = String(deliveryMode || '').trim().toLowerCase();
  const isLapes = modeLower === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT || (normTier === 'c130' && vClass === 'heavy');
  const baseUnitFreight = isLapes
    ? AIRDROP_FREIGHT_BASE_COSTS.c130_lapes
    : (AIRDROP_FREIGHT_BASE_COSTS[normTier] ?? AIRDROP_FREIGHT_BASE_COSTS.c130);

  let planes = Number(aircraftCount);
  if (!Number.isFinite(planes) || planes <= 0) {
    if (normTier !== 'c17' && normTier !== 'c130' && firstClass) {
      const entry = AIRDROP_SORTIE_LOAD_MATRIX[normTier]?.[firstClass.vehicleClass];
      planes = entry?.aircraftPerVehicle || 1;
    } else if (modeLower === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING) {
      planes = 2;
    } else {
      planes = 1;
    }
  }
  const sCount = Math.max(1, Math.floor(Number(sortieCount) || 1));
  const scaledSingle = Math.max(1, Math.round(baseUnitFreight * resolveCostScale(scales)));
  return scaledSingle * Math.max(1, Math.floor(planes)) * sCount;
}

/**
 * 纯规则：解析任意 5 档运输机 × 5 级地面载具的按架次运载比、投送模式、双机间距与运费单源规格。
 */
export function resolveSortieLoadSpec(tierOrSlug, vehicleInfo = null, options = {}) {
  const rawUpper = String(tierOrSlug || '').trim().toUpperCase();
  const explicitVariant = Object.hasOwn(VARIANT_LOOKUP_UPPER, rawUpper) ? VARIANT_LOOKUP_UPPER[rawUpper] : null;
  const normTier = explicitVariant ? explicitVariant.tier : normalizeDeliveryTier(tierOrSlug, 'c130');
  const items = extractItemsList(vehicleInfo);
  const firstItem = items[0] || vehicleInfo || null;
  const classified = firstItem ? classifyGroundVehicleForAirdrop(firstItem) : null;
  const vClass = classified?.vehicleClass || (normTier === 'c17' ? 'heavy' : (normTier === 'c130' || normTier === 'ch53' ? 'medium_wheeled' : 'light_tactical'));
  const isSpecOps = classified ? classified.specOps : false;
  const qty = Math.max(1, Math.floor(Number(options?.quantity ?? (items.length || 1)) || 1));
  const scales = options?.scales || GLOBAL_BALANCE_SCALES;
  const forcedMh47 = explicitVariant?.slug === 'US_MH47';

  const row = AIRDROP_SORTIE_LOAD_MATRIX[normTier] || AIRDROP_SORTIE_LOAD_MATRIX.c130;
  const entry = row[vClass] || row.medium_wheeled || row.light_tactical;

  const isSpecOpsCh47Eligible = firstItem
    ? (isSpecOps && (vClass === 'light_tactical' || vClass === 'ultralight'))
    : forcedMh47;
  const useSpecOpsRamp = normTier === 'ch47' && isSpecOpsCh47Eligible;

  let vehiclesPerSortie = entry.vehiclesPerSortie;
  if (normTier === 'ch47' && useSpecOpsRamp && Number.isFinite(entry.specOpsVehiclesPerSortie)) {
    vehiclesPerSortie = entry.specOpsVehiclesPerSortie;
  }
  const aircraftPerVehicle = entry.aircraftPerVehicle;

  let deliveryMode = entry.deliveryMode;
  if (useSpecOpsRamp && entry.specOpsMode) {
    deliveryMode = entry.specOpsMode;
  } else if (qty >= 2 && vehiclesPerSortie >= 2 && entry.twinDeliveryMode) {
    deliveryMode = entry.twinDeliveryMode;
  }

  const isTandemHeavyLift = deliveryMode === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING || aircraftPerVehicle >= 2;
  const isLapes = deliveryMode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT;
  const tandemSpec = isTandemHeavyLift ? (TANDEM_HEAVY_LIFT_SPECS[normTier] || null) : null;
  const lapesSpec = isLapes ? LAPES_EXTRACTION_SPEC : null;

  const singleAircraftFreight = deriveSortieFreightCost(normTier, {
    vehicleInfo: firstItem,
    deliveryMode,
    aircraftCount: 1,
    sortieCount: 1,
    scales,
  });
  const sortieFreight = singleAircraftFreight * aircraftPerVehicle;
  const perVehicleFreight = roundTo(sortieFreight / Math.max(1, vehiclesPerSortie), 2);
  const ratioLabel = aircraftPerVehicle >= 2
    ? `${aircraftPerVehicle}架=1辆`
    : `1架=${vehiclesPerSortie}辆`;

  return Object.freeze({
    tier: normTier,
    vehicleClass: vClass,
    specOps: isSpecOps,
    vehiclesPerSortie,
    aircraftPerVehicle,
    deliveryMode,
    deliveryModeLabel: AIRDROP_DELIVERY_MODE_LABELS[deliveryMode] || '空投',
    ratioLabel,
    isTandemHeavyLift,
    isLapes,
    allowMixedCargo: Boolean(entry.allowMixedCargo),
    cargoWeightUnits: entry.cargoWeight || 0,
    mixedCapWeight: AIRDROP_FIXED_WING_CARGO_CAP_WEIGHT[normTier] || 0,
    singleAircraftFreight,
    sortieFreight,
    perVehicleFreight,
    tandemSpec,
    lapesSpec,
  });
}

/**
 * 纯规则：固定翼整数权重 FFD 装箱算法（C-17=12 / C-130=6，严禁将 C-130 重甲 LAPES 与高空伞降混装）。
 */
export function packFixedWingCargoSorties(items = [], tier = 'c17') {
  const list = extractItemsList(items);
  const normTier = normalizeDeliveryTier(tier, 'c17');
  const capWeight = AIRDROP_FIXED_WING_CARGO_CAP_WEIGHT[normTier] || 12;
  if (list.length === 0) {
    return Object.freeze({
      ok: true,
      tier: normTier,
      capWeight,
      totalWeight: 0,
      requiredSorties: 0,
      hasLapesMixConflict: false,
      groups: Object.freeze([]),
      reason: '',
    });
  }

  const classifiedList = list.map((it, idx) => {
    const cls = classifyGroundVehicleForAirdrop(it);
    const w = normTier === 'c17' ? cls.cargoWeightUnitsC17 : cls.cargoWeightUnitsC130;
    return {
      index: idx,
      item: it,
      vehicleClass: cls.vehicleClass,
      weight: w,
      isLapes: normTier === 'c130' && cls.vehicleClass === 'heavy',
    };
  });

  const lapesEntries = classifiedList.filter(e => e.isLapes);
  const chuteEntries = classifiedList.filter(e => !e.isLapes).sort((a, b) => b.weight - a.weight);
  const hasLapesMixConflict = normTier === 'c130' && lapesEntries.length > 0 && chuteEntries.length > 0;
  const totalWeight = classifiedList.reduce((sum, e) => sum + e.weight, 0);

  const groups = [];
  for (const lEntry of lapesEntries) {
    groups.push(Object.freeze({
      deliveryMode: AIRDROP_DELIVERY_MODES.LAPES_EXTRACT,
      usedWeight: lEntry.weight,
      capWeight,
      itemIndices: Object.freeze([lEntry.index]),
      items: Object.freeze([lEntry.item]),
    }));
  }

  const chuteBins = [];
  for (const entry of chuteEntries) {
    let placed = false;
    for (const bin of chuteBins) {
      if (bin.usedWeight + entry.weight <= capWeight) {
        bin.usedWeight += entry.weight;
        bin.itemIndices.push(entry.index);
        bin.items.push(entry.item);
        placed = true;
        break;
      }
    }
    if (!placed) {
      chuteBins.push({
        deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE,
        usedWeight: entry.weight,
        capWeight,
        itemIndices: [entry.index],
        items: [entry.item],
      });
    }
  }
  for (const bin of chuteBins) {
    groups.push(Object.freeze({
      deliveryMode: bin.deliveryMode,
      usedWeight: bin.usedWeight,
      capWeight,
      itemIndices: Object.freeze(bin.itemIndices),
      items: Object.freeze(bin.items),
    }));
  }

  const requiredSorties = groups.length;
  const singleFlightOk = requiredSorties === 1 && !hasLapesMixConflict;
  let reason = '';
  if (hasLapesMixConflict) {
    reason = 'C-130 承运重甲使用超低空 LAPES 拉投，不能与高空伞降载具同架混装';
  } else if (requiredSorties > 1) {
    reason = `超出 ${AIRDROP_DELIVERY_TIERS[normTier]?.label || normTier.toUpperCase()} 单架混编容量（当前共需 ${requiredSorties} 架次）`;
  }

  return Object.freeze({
    ok: singleFlightOk,
    tier: normTier,
    capWeight,
    totalWeight,
    requiredSorties,
    hasLapesMixConflict,
    groups: Object.freeze(groups),
    reason,
  });
}

/**
 * 纯规则：将 5 档编组精确映射并轮派至 8 款具体运输机型号 slug。
 * - c17 -> US_C17_GLOBEMASTER
 * - c130 -> US_C130_SuperHercules
 * - v22 -> 特战载具优先 US_CV-22_b，其余按 seqIndex 轮派 US_MV-22_b / US_CV-22_b
 * - ch53 -> 按 seqIndex 轮派 US_CH53K / US_CH53
 * - ch47 -> 仅清单全部为特战轻型/超轻车时自动派 US_MH47，中/重车与常规轻车一律派 US_Ch47
 */
export function resolveConcreteAircraftSlug(tier, itemsOrVehicle = null, seqIndex = 0) {
  const normTier = normalizeDeliveryTier(tier, 'c130');
  const items = extractItemsList(itemsOrVehicle);
  const allSpecOpsLight = items.length > 0 && items.every(it => {
    const cls = classifyGroundVehicleForAirdrop(it);
    return cls.specOps && (cls.vehicleClass === 'light_tactical' || cls.vehicleClass === 'ultralight');
  });
  const anySpecOps = items.some(it => isSpecOpsVehicle(it));
  const idx = Math.abs(Math.floor(Number(seqIndex) || 0));

  if (normTier === 'c17') return 'US_C17_GLOBEMASTER';
  if (normTier === 'c130') return 'US_C130_SuperHercules';
  if (normTier === 'v22') {
    if (anySpecOps) return 'US_CV-22_b';
    return idx % 2 === 0 ? 'US_MV-22_b' : 'US_CV-22_b';
  }
  if (normTier === 'ch53') {
    return idx % 2 === 0 ? 'US_CH53K' : 'US_CH53';
  }
  if (normTier === 'ch47') {
    return allSpecOpsLight ? 'US_MH47' : 'US_Ch47';
  }
  return 'US_C130_SuperHercules';
}

/**
 * 纯规则：按 ba-source-ssot-v1 倍率派生单机型/单变体的完整飞行、按架次载荷、运费与视野规格。
 */
export function deriveDeliveryTierSpec(
  tierOrSlug,
  {
    itemsOrVehicle = null,
    seqIndex = 0,
    scales = GLOBAL_BALANCE_SCALES,
    legacyAltitude = false,
  } = {},
) {
  const rawUpper = String(tierOrSlug || '').trim().toUpperCase();
  const explicitVariant = Object.hasOwn(VARIANT_LOOKUP_UPPER, rawUpper) ? VARIANT_LOOKUP_UPPER[rawUpper] : null;
  const tier = explicitVariant ? explicitVariant.tier : normalizeDeliveryTier(tierOrSlug, 'c130');
  const tierDef = AIRDROP_DELIVERY_TIERS[tier] || AIRDROP_DELIVERY_TIERS.c130;
  const items = extractItemsList(itemsOrVehicle);
  const firstClass = items.length > 0 ? classifyGroundVehicleForAirdrop(items[0]) : null;
  const loadSpec = resolveSortieLoadSpec(explicitVariant ? explicitVariant.slug : tier, itemsOrVehicle, {
    scales,
    quantity: Math.max(1, items.length || 1),
  });

  const isSpecOpsCh47Eligible = firstClass
    ? (firstClass.specOps && (firstClass.vehicleClass === 'light_tactical' || firstClass.vehicleClass === 'ultralight'))
    : (explicitVariant?.slug === 'US_MH47');
  const concreteSlug = explicitVariant
    ? (explicitVariant.slug === 'US_MH47' && !isSpecOpsCh47Eligible ? 'US_Ch47' : explicitVariant.slug)
    : resolveConcreteAircraftSlug(tier, itemsOrVehicle, seqIndex);
  const variant = AIRDROP_AIRCRAFT_VARIANTS[concreteSlug] || AIRDROP_AIRCRAFT_VARIANTS[tierDef.defaultSlug];
  const vision = resolveTransportVisionProfile(variant.slug, scales);

  const isLightPayload = firstClass ? firstClass.payloadClass === 'light' : (tier === 'v22' || tier === 'ch47');
  const isC130Light = tier === 'c130' && isLightPayload;
  const isC130Lapes = loadSpec.isLapes;

  const cruiseSpeedMps = deriveSpeedMpsFromKmh(variant.sourceRef.cruiseSpeedKmh, scales);
  const dropSpeedMps = isC130Lapes
    ? deriveSpeedMpsFromKmh(270, scales) // LAPES 超低空掠飞 ~75 m/s
    : deriveSpeedMpsFromKmh(variant.sourceRef.dropSpeedKmh, scales);
  const egressSpeedMps = deriveSpeedMpsFromKmh(variant.sourceRef.egressSpeedKmh, scales);

  const deliveryMode = loadSpec.deliveryMode || variant.deliveryMode;
  const capacitySlots = loadSpec.mixedCapWeight > 0 ? loadSpec.mixedCapWeight : loadSpec.vehiclesPerSortie;
  const slotCost = loadSpec.mixedCapWeight > 0 ? (loadSpec.cargoWeightUnits || 1) : 1;
  const maxPerFlight = loadSpec.vehiclesPerSortie;

  const spacingM = loadSpec.isTandemHeavyLift
    ? (loadSpec.tandemSpec?.lateralSpacingM || 30)
    : (isC130Light ? 22 : tierDef.spacingM);
  const descentSpeedMps = isC130Lapes ? 0 : (isC130Light ? 22.0 : variant.descentSpeedMps);
  const fireAltM = isC130Lapes ? 0 : (isC130Light ? 3.5 : variant.fireAltM);
  const dropAltM = isC130Lapes ? LAPES_EXTRACTION_SPEC.aglDefaultM : variant.dropAltM;
  const leadDistM = isC130Lapes ? LAPES_EXTRACTION_SPEC.leadDistM : variant.leadDistM;
  const chuteCount = isC130Lapes ? 1 : variant.chuteCount;
  const approachAltM = isC130Lapes
    ? LAPES_EXTRACTION_SPEC.approachAltM
    : (legacyAltitude && Number.isFinite(variant.legacyApproachAltM)
      ? variant.legacyApproachAltM
      : variant.approachAltM);

  return Object.freeze({
    tier: tierDef.tier,
    tierId: tierDef.tier,
    legacyTier: variant.legacyTier,
    payloadClass: firstClass ? firstClass.payloadClass : (tier === 'c17' ? 'heavy' : (tier === 'c130' || tier === 'ch53' ? 'medium' : 'light')),
    vehicleClass: loadSpec.vehicleClass,
    modelSlug: variant.slug,
    label: variant.slug === 'US_MH47' ? 'MH-47G' : tierDef.label,
    variantLabel: variant.label,
    fullName: variant.fullName,
    aircraftClass: variant.aircraftClass,
    deliveryMode,
    deliveryModeLabel: loadSpec.deliveryModeLabel,
    maxConcurrent: tierDef.maxConcurrent,
    capacitySlots,
    legacyCapacitySlots: tierDef.legacyCapacitySlots ?? variant.capacitySlots,
    slotCost,
    legacySlotCost: firstClass ? firstClass.slotCost : (tier === 'c17' ? 2 : 1.5),
    cargoWeightUnits: loadSpec.cargoWeightUnits,
    mixedCapWeight: loadSpec.mixedCapWeight,
    vehiclesPerSortie: loadSpec.vehiclesPerSortie,
    aircraftPerVehicle: loadSpec.aircraftPerVehicle,
    ratioLabel: loadSpec.ratioLabel,
    isTandemHeavyLift: loadSpec.isTandemHeavyLift,
    isLapes: isC130Lapes,
    tandemSpec: loadSpec.tandemSpec,
    lapesSpec: loadSpec.lapesSpec,
    singleAircraftFreight: loadSpec.singleAircraftFreight,
    sortieFreight: loadSpec.sortieFreight,
    perVehicleFreight: loadSpec.perVehicleFreight,
    maxPerFlight,
    spacingM,
    approachAltM,
    dropAltM,
    hoverAltM: loadSpec.tandemSpec ? Math.max(Number.isFinite(variant.hoverAltM) ? variant.hoverAltM : dropAltM, Math.round(loadSpec.tandemSpec.cableLengthM) + 2) : (Number.isFinite(variant.hoverAltM) ? variant.hoverAltM : dropAltM),
    cruiseSpeedMps,
    dropSpeedMps,
    egressSpeedMps,
    decelDistM: variant.decelDistM,
    chuteCount,
    slingLengthM: loadSpec.tandemSpec?.cableLengthM ?? variant.slingLengthM,
    descentSpeedMps,
    fireAltM,
    leadDistM,
    egressClimbDeg: isC130Lapes ? LAPES_EXTRACTION_SPEC.egressClimbDeg : variant.egressClimbDeg,
    egressTurnRadiusM: variant.egressTurnRadiusM,
    minTurnRadiusM: variant.minTurnRadiusM,
    maxBankDeg: variant.maxBankDeg,
    scaleHint: variant.scaleHint,
    opticsM: vision.effectiveOpticsM,
    visionRadiusM: vision.visionRadiusM,
    visionShape: vision.shape,
    visionProfile: vision,
    sourceRef: variant.sourceRef,
  });
}

/**
 * 纯规则：返回载具在指定或默认运输档位下的承运规格（保留 legacyFixedWingOnly 兼容口径）。
 */
export function resolveAirdropPayloadQuota(vehicleInfo = {}, preferredTier = null, options = {}) {
  const classified = classifyGroundVehicleForAirdrop(vehicleInfo);
  let targetTier = normalizeDeliveryTier(preferredTier, null);
  if (!targetTier) {
    if (options?.legacyFixedWingOnly) {
      targetTier = classified.vehicleClass === 'heavy' ? 'c17' : 'c130';
    } else {
      targetTier = classified.defaultTier;
    }
  }
  const spec = deriveDeliveryTierSpec(targetTier, {
    itemsOrVehicle: vehicleInfo,
    seqIndex: Number(options?.seqIndex) || 0,
    scales: options?.scales || GLOBAL_BALANCE_SCALES,
    legacyAltitude: Boolean(options?.legacyFixedWingOnly),
  });
  if (options?.legacyFixedWingOnly) {
    return Object.freeze({
      ...spec,
      capacitySlots: spec.legacyCapacitySlots,
      slotCost: spec.legacySlotCost,
    });
  }
  return spec;
}

/** 按同一份货单核对一个档位的运力，自动升档时复用已分类的载具。 */
export function checkManifestTierFit(tierToCheck, {
  list, classifiedList, isMixed, hasHeavy, hasMedium, seqIndex, scales,
}) {
  const tierDef = AIRDROP_DELIVERY_TIERS[tierToCheck];
  const concreteSlug = resolveConcreteAircraftSlug(tierToCheck, list, seqIndex);

  if (tierToCheck === 'c17' || tierToCheck === 'c130') {
    const packed = packFixedWingCargoSorties(list, tierToCheck);
    const repIdx = hasHeavy
      ? classifiedList.findIndex(c => c.vehicleClass === 'heavy')
      : (hasMedium ? classifiedList.findIndex(c => c.payloadClass === 'medium') : 0);
    const loadSpec = resolveSortieLoadSpec(tierToCheck, list[Math.max(0, repIdx)], {
      scales,
      quantity: list.length,
    });
    const maxVeh = !isMixed ? loadSpec.vehiclesPerSortie : Math.max(list.length, tierDef.maxVehicles);
    return {
      ok: packed.ok,
      slug: concreteSlug,
      cap: packed.capWeight,
      usedWeight: packed.totalWeight,
      requiredSorties: packed.requiredSorties,
      requiredAircraftCount: packed.requiredSorties,
      hasLapesMixConflict: packed.hasLapesMixConflict,
      isTandemHeavyLift: false,
      isLapes: tierToCheck === 'c130' && hasHeavy && !packed.hasLapesMixConflict,
      loadSpec,
      maxVeh,
      mixBlocked: false,
      reason: packed.reason,
    };
  }

  // 旋翼/倾转旋翼不支持跨车型混编，必须同型号按架次打包
  const loadSpec = resolveSortieLoadSpec(concreteSlug, list[0], {
    scales,
    quantity: list.length,
  });
  if (isMixed) {
    return {
      ok: false,
      slug: concreteSlug,
      cap: loadSpec.vehiclesPerSortie,
      usedWeight: list.length,
      requiredSorties: list.length,
      requiredAircraftCount: list.length * loadSpec.aircraftPerVehicle,
      hasLapesMixConflict: false,
      isTandemHeavyLift: loadSpec.isTandemHeavyLift,
      isLapes: false,
      loadSpec,
      maxVeh: loadSpec.vehiclesPerSortie,
      mixBlocked: true,
      reason: `${tierDef.label} 不支持跨车型混编，请改用 C-17 / C-130 或清空后单型打包`,
    };
  }

  const maxVeh = loadSpec.vehiclesPerSortie;
  const withinCount = list.length <= maxVeh;
  const reqAircraft = loadSpec.aircraftPerVehicle;
  let reason = '';
  if (!withinCount) {
    reason = loadSpec.isTandemHeavyLift
      ? `${tierDef.label} 协同重吊每次限吊 1 辆（2架=1辆）`
      : `超出单架运载上限（${concreteSlug === 'US_MH47' ? 'MH-47G' : tierDef.label} 单架最多 ${maxVeh} 辆）`;
  }

  return {
    ok: withinCount,
    slug: concreteSlug,
    cap: maxVeh,
    usedWeight: list.length,
    requiredSorties: Math.max(1, Math.ceil(list.length / Math.max(1, maxVeh))),
    requiredAircraftCount: reqAircraft,
    hasLapesMixConflict: false,
    isTandemHeavyLift: loadSpec.isTandemHeavyLift,
    isLapes: false,
    loadSpec,
    maxVeh,
    mixBlocked: false,
    reason,
  };
}
