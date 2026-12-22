/**
 * Scavenger V004 战区空运纯三档旋翼比例理财与固定翼特种支援纯规则单源（SCAV-123）：
 * - 零 Three.js / DOM 依赖，Node ESM 单测与浏览器实战双端同源直调；
 * - 严格派生自 `数值基底与倍率规范.mjs`（GLOBAL_BALANCE_SCALES / AIRDROP_ROTOR_TIER_PROFILES / FIXED_WING_SUPPORT_BASE_PROFILES）；
 * - 复用 `空投编组规则.mjs` 底盘运载比与双机协同判定，不触碰满格存量文件行数水位。
 */

import {
  GLOBAL_BALANCE_SCALES,
  AIRDROP_ROTOR_TIER_PROFILES,
  FIXED_WING_SUPPORT_BASE_PROFILES,
  VEHICLE_ARCHETYPE_PROFILES,
  VEHICLE_DETAIL_OVERRIDES,
  resolveVehicleKindFromRecord,
} from './数值基底与倍率规范.mjs';
import {
  AIRDROP_DELIVERY_MODES,
  classifyGroundVehicleForAirdrop,
  resolveAirdropPayloadQuota,
  resolveSortieLoadSpec,
} from './空投编组规则.mjs';
import { DEFAULT_BATTLEFIELD_BOUNDS, computeNearestEdgeInbound } from './固定翼底座.mjs';

export const V004_ROTOR_TIER_ORDER = Object.freeze(['ch47', 'ch53', 'v22']);
export const V004_ROTOR_AIRSPACE_CAP = FIXED_WING_SUPPORT_BASE_PROFILES.rotorAirspaceCap;

export const C130_PAYLOAD_TYPES = Object.freeze({
  SUPPLY_CRATE: 'supply_crate',
  DECOY_POD: 'decoy_pod',
  LAPES: 'lapes',
});

export const C17_PRESET_PLATOONS = Object.freeze([
  Object.freeze({
    id: 'armor_spearhead',
    name: '装甲矛头',
    summary: '1×M1A2 + 1×Stryker（12/12 满载）',
    items: Object.freeze([
      Object.freeze({ slug: 'US_M1A2SEP2', name: 'M1A2 SEP v2', iconKind: 'mbt' }),
      Object.freeze({ slug: 'US_STRYKER_ICV', name: 'Stryker ICV', iconKind: 'ifv' }),
    ]),
  }),
  Object.freeze({
    id: 'mech_platoon',
    name: '机械步战排',
    summary: '2×Bradley + 1×HMMWV（12/12 满载）',
    items: Object.freeze([
      Object.freeze({ slug: 'US_M2A3', name: 'M2A3 Bradley', iconKind: 'ifv' }),
      Object.freeze({ slug: 'US_M2A3', name: 'M2A3 Bradley', iconKind: 'ifv' }),
      Object.freeze({ slug: 'US_HMMWV_BASE', name: 'HMMWV 侦察车', iconKind: 'recon' }),
    ]),
  }),
  Object.freeze({
    id: 'fire_support',
    name: '远程炮火连',
    summary: '1×M109A7 + 1×LMTV 补给（11/12）',
    items: Object.freeze([
      Object.freeze({ slug: 'US_M109a7', name: 'M109A7 Paladin', iconKind: 'arty' }),
      Object.freeze({ slug: 'US_LMTV', name: 'LMTV 补给卡车', iconKind: 'supply' }),
    ]),
  }),
]);

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function resolveCostScale(scales = GLOBAL_BALANCE_SCALES) {
  const s = Number(scales?.costScale);
  return Number.isFinite(s) && s > 0 ? s : 1.0;
}

function resolveAirSpeedScale(scales = GLOBAL_BALANCE_SCALES) {
  const s = Number(scales?.airSpeedScale);
  return Number.isFinite(s) && s > 0 ? s : 1.0;
}

function resolveVehicleCostInternal(vehicleOrSlug, scales = GLOBAL_BALANCE_SCALES) {
  const costScale = resolveCostScale(scales);
  if (typeof vehicleOrSlug === 'number' && Number.isFinite(vehicleOrSlug) && vehicleOrSlug > 0) {
    return Math.max(1, Math.round(vehicleOrSlug * costScale));
  }
  const rec = typeof vehicleOrSlug === 'string' ? { slug: vehicleOrSlug } : (vehicleOrSlug || {});
  const slug = String(rec.slug || rec.short_id || rec.modelSlug || rec.id || '')
    .replace(/^model:/i, '')
    .trim();
  const kind = String(rec.iconKind || resolveVehicleKindFromRecord({ ...rec, slug })).trim() || 'ifv';
  const proto = VEHICLE_ARCHETYPE_PROFILES[kind] || VEHICLE_ARCHETYPE_PROFILES.ifv;
  const ov = (slug && Object.hasOwn(VEHICLE_DETAIL_OVERRIDES, slug))
    ? VEHICLE_DETAIL_OVERRIDES[slug]
    : null;
  const explicit = Number(rec?.cost);
  const baseCost = Number.isFinite(explicit) && explicit > 0
    ? explicit
    : Number(ov?.cost ?? proto?.cost ?? 155);
  return Math.max(1, Math.round(baseCost * costScale));
}

function isAirCombatVehicle(vehicleOrSlug) {
  const rec = typeof vehicleOrSlug === 'string' ? { slug: vehicleOrSlug } : (vehicleOrSlug || {});
  const slug = String(rec.slug || rec.short_id || rec.modelSlug || rec.id || '').replace(/^model:/i, '').trim();
  const kind = String(rec.iconKind || resolveVehicleKindFromRecord({ ...rec, slug })).trim() || 'ifv';
  const proto = VEHICLE_ARCHETYPE_PROFILES[kind] || VEHICLE_ARCHETYPE_PROFILES.ifv;
  const ov = (slug && Object.hasOwn(VEHICLE_DETAIL_OVERRIDES, slug)) ? VEHICLE_DETAIL_OVERRIDES[slug] : null;
  const channel = rec.channel || ov?.channel || proto.channel || 'ground';
  return channel === 'plane' || channel === 'heli';
}

/**
 * 归一化旋翼三档键名（默认回退主力档 ch53）
 */
export function normalizeRotorTier(tier) {
  const k = String(tier || '').trim().toLowerCase();
  if (k === 'ch47' || k === 'ch53' || k === 'v22') return k;
  return 'ch53';
}

/**
 * 获取三档旋翼派生参数（保留原站数据，航速随 airSpeedScale 缩放）
 */
export function getRotorTierProfile(tier = 'ch53', scales = GLOBAL_BALANCE_SCALES) {
  const key = normalizeRotorTier(tier);
  const base = AIRDROP_ROTOR_TIER_PROFILES[key];
  const speedScale = resolveAirSpeedScale(scales);
  return Object.freeze({
    ...base,
    dispatchSpeedMps: Math.max(20, Math.round(base.dispatchSpeedMps * speedScale * 10) / 10),
  });
}

/**
 * 按实时距离估算旋翼三档到达耗时（秒）
 */
export function computeRotorEtaSec(tier = 'ch53', distanceM = 2800, scales = GLOBAL_BALANCE_SCALES) {
  const prof = getRotorTierProfile(tier, scales);
  const dist = Math.max(120, Number(distanceM) || 2800);
  const sec = dist / prof.dispatchSpeedMps + prof.hoverSec;
  return Math.max(3, Math.round(sec * 10) / 10);
}

/**
 * 旋翼到达估算所需的控制器默认动画调参镜像（不能反向 import 运输机空投.mjs）。
 * 与 DEFAULT_AIRDROP_ANIMATION_TUNING.profiles 同值，由 验证V004空运与特种支援规则.mjs 断言防漂移。
 */
export const ROTOR_ARRIVAL_PROFILE_TUNING = Object.freeze({
  v22: Object.freeze({ cruiseSpeedMps: 120, dropSpeedMps: 18, decelDistM: 480, hoverDeliverSec: 1.95, rampUnloadSec: 1.65, rampAnchorLeadM: 0 }),
  ch53: Object.freeze({ cruiseSpeedMps: 75, dropSpeedMps: 12, decelDistM: 400, hoverDeliverSec: 2.40, rampUnloadSec: 1.65, rampAnchorLeadM: 0 }),
  ch47: Object.freeze({ cruiseSpeedMps: 70, dropSpeedMps: 11, decelDistM: 340, hoverDeliverSec: 2.15, rampUnloadSec: 1.65, rampAnchorLeadM: 0 }),
  mh47: Object.freeze({ cruiseSpeedMps: 70, dropSpeedMps: 10, decelDistM: 320, hoverDeliverSec: 1.65, rampUnloadSec: 1.65, rampAnchorLeadM: 9.0 }),
});

/** 与控制器 resolveProfileKeyForFlight 同口径（旋翼子集）。 */
export function resolveRotorArrivalProfileKey(spec = {}) {
  const slug = String(spec.modelSlug || spec.slug || '').toUpperCase();
  if (slug === 'US_MH47' || spec.deliveryMode === AIRDROP_DELIVERY_MODES.SPECOPS_RAMP) return 'mh47';
  const t = String(spec.tier || spec.tierId || slug).toLowerCase();
  if (t.includes('v22')) return 'v22';
  if (t.includes('ch47') || t.includes('ch-47')) return 'ch47';
  return 'ch53';
}

/**
 * 地面投送「实飞」进场与到达耗时唯一源：与运输机实际航迹同一分段模型（边界外 280m 出生 → 巡航 → 减速 → 投放），
 * 旋翼 / 倾转旋翼补悬停吊放（3.2s）或特种尾舱快卸（3.8s），固定翼伞降含开伞下降。
 * 落点标绘、选点三档胶囊、发牌坐与拖牌浮标统一调用，避免同一落点出现不同秒数。
 * @returns {{ inbound: object, etaSec: number, extraDeliverSec: number }}
 */
export function estimateGroundAirliftArrival(targetX, targetZ, transportSpec, { bounds = DEFAULT_BATTLEFIELD_BOUNDS, customYaw = null } = {}) {
  const spec = transportSpec || {};
  const mode = spec.deliveryMode || AIRDROP_DELIVERY_MODES.PARACHUTE;
  const isFixedWingDrop = mode === AIRDROP_DELIVERY_MODES.PARACHUTE;
  const kind = isFixedWingDrop
    ? 'airdrop'
    : (spec.aircraftClass === 'tiltrotor' ? 'fixed_wing' : 'helicopter');
  // 与运输机实飞一致：特种尾舱快卸按「车头朝向」反向进场（尾门朝向落车方向）
  const hasYaw = Number.isFinite(customYaw);
  const effectiveYaw = hasYaw && mode === AIRDROP_DELIVERY_MODES.SPECOPS_RAMP ? customYaw + Math.PI : customYaw;
  const inbound = computeNearestEdgeInbound(targetX, targetZ, bounds, {
    kind,
    customYaw: hasYaw ? effectiveYaw : null,
    cruiseSpeedMps: spec.cruiseSpeedMps,
    dropSpeedMps: spec.dropSpeedMps,
    decelDistM: spec.decelDistM,
    leadDistM: spec.leadDistM,
    dropAltM: spec.dropAltM,
    ...(Number(spec.descentSpeedMps) > 0 ? { descentSpeedMps: spec.descentSpeedMps } : {}),
  });
  if (isFixedWingDrop) {
    const etaSec = Math.max(1, Math.round(Number(inbound.etaSec) || 12));
    return { inbound, etaSec, extraDeliverSec: 0 };
  }
  // 旋翼 / 鱼鹰：逐项对齐运输机控制器 _computeDropRemainSec 下单瞬间口径
  // （出生点 → 尾舱前导锚点距离、分档减速段、(巡航+投放)×0.48 均速、分档悬停/快卸耗时）
  const prof = ROTOR_ARRIVAL_PROFILE_TUNING[resolveRotorArrivalProfileKey(spec)] || ROTOR_ARRIVAL_PROFILE_TUNING.ch53;
  const isRamp = mode === AIRDROP_DELIVERY_MODES.SPECOPS_RAMP;
  const extraDeliverSec = isRamp ? prof.rampUnloadSec : prof.hoverDeliverSec;
  const anchorLead = isRamp ? prof.rampAnchorLeadM : 0;
  const aimX = targetX + inbound.dirX * anchorLead;
  const aimZ = targetZ + inbound.dirZ * anchorLead;
  const distM = Math.hypot(aimX - inbound.spawnX, aimZ - inbound.spawnZ);
  const cruise = Number(spec.cruiseSpeedMps) || prof.cruiseSpeedMps;
  const drop = Number(spec.dropSpeedMps) || prof.dropSpeedMps;
  const decelDist = prof.decelDistM;
  let flightSec;
  if (distM > decelDist) {
    flightSec = (distM - decelDist) / Math.max(20, cruise) + decelDist / Math.max(12, (cruise + drop) * 0.48);
  } else {
    flightSec = distM / Math.max(10, (cruise + 8) * 0.52);
  }
  const etaSec = Math.max(1, Math.round(flightSec + extraDeliverSec));
  return { inbound, etaSec, extraDeliverSec };
}

/**
 * 按载具与旋翼档估算指定落点的实飞到达秒数（UI 便捷入口，口径同 estimateGroundAirliftArrival）。
 */
export function estimateRotorTierArrivalSec(tier, targetX, targetZ, vehicleInfo = {}, opts = {}) {
  const spec = resolveAirdropPayloadQuota({
    slug: vehicleInfo?.slug,
    iconKind: vehicleInfo?.iconKind || 'ifv',
    deployCategory: vehicleInfo?.deployCategory,
  }, normalizeRotorTier(tier));
  return estimateGroundAirliftArrival(targetX, targetZ, spec, opts).etaSec;
}

/**
 * 计算 V004 旋翼比例运费（0% / +15% / +35%，与视觉编队架次解耦）
 */
export function computeRotorPercentageFreight(unitCostTotal = 0, tier = 'ch53') {
  const baseTotal = Math.max(0, Math.round(Number(unitCostTotal) || 0));
  const prof = AIRDROP_ROTOR_TIER_PROFILES[normalizeRotorTier(tier)];
  if (baseTotal <= 0 || prof.freightRate <= 0) return 0;
  return Math.max(0, Math.round(baseTotal * prof.freightRate));
}

/**
 * 统计全局 8 槽旋翼空域占用（固定翼 C-17 / C-130 与离场返航架次均不占用旋翼空域槽）
 */
export function computeRotorAirspaceUsage(activeFlights = []) {
  const cap = V004_ROTOR_AIRSPACE_CAP;
  const slots = [];
  const list = Array.isArray(activeFlights) ? activeFlights : [];
  for (let i = 0; i < list.length; i += 1) {
    const f = list[i];
    if (!f || f.disposed || f.isEgressing || f.completed || f.cancelled || f.state === 'egress' || f.phase === 'egress' || f.state === 'done') {
      continue;
    }
    const rawTier = String(f.tier || f.deliveryTier || '').trim().toLowerCase();
    if (rawTier !== 'ch47' && rawTier !== 'ch53' && rawTier !== 'v22') continue;
    const prof = AIRDROP_ROTOR_TIER_PROFILES[rawTier];
    const count = Math.max(1, Math.floor(Number(f.slotCount ?? f.aircraftCount ?? 1) || 1));
    for (let c = 0; c < count; c += 1) {
      slots.push({
        tier: rawTier,
        colorHex: prof.colorHex,
        flightId: f.id || f.flightId || `f_${i}`,
      });
    }
  }
  const used = slots.length;
  return Object.freeze({
    used,
    cap,
    remaining: Math.max(0, cap - used),
    saturated: used >= cap,
    slots: Object.freeze(slots),
  });
}

/**
 * 原子校验全局 8 槽旋翼空域门禁（彻底取消旧 V-22: 2 分机型硬锁，保证 4×V-22 吊 2×M1A2 可原子放行）
 */
export function evaluateRotorAirspaceGate(activeFlights = [], requiredAircraftCount = 1, tier = 'ch53') {
  const usage = computeRotorAirspaceUsage(activeFlights);
  const req = Math.max(1, Math.floor(Number(requiredAircraftCount) || 1));
  const normTier = normalizeRotorTier(tier);
  if (usage.used + req > usage.cap) {
    return Object.freeze({
      allowed: false,
      tier: normTier,
      required: req,
      used: usage.used,
      cap: usage.cap,
      remaining: usage.remaining,
      reason: `旋翼空域不足（需 ${req} 槽，当前已占 ${usage.used}/${usage.cap}）`,
    });
  }
  return Object.freeze({
    allowed: true,
    tier: normTier,
    required: req,
    used: usage.used,
    cap: usage.cap,
    remaining: usage.remaining,
    reason: '',
  });
}

/**
 * 规划单次旋翼三档地面增援订单（保留双机协同重吊视觉，经济按总车价比例结算）
 */
export function planRotorDeploymentOrder({
  vehicle = null,
  tier = 'ch53',
  quantity = 1,
  distanceM = 2800,
  activeFlights = [],
  scales = GLOBAL_BALANCE_SCALES,
} = {}) {
  const normTier = normalizeRotorTier(tier);
  const prof = getRotorTierProfile(normTier, scales);
  const qty = Math.max(1, Math.min(4, Math.floor(Number(quantity) || 1)));

  if (!vehicle) {
    return Object.freeze({
      valid: false,
      tier: normTier,
      quantity: 0,
      unitCostTotal: 0,
      freightCost: 0,
      totalCost: 0,
      aircraftCount: 0,
      reason: '未选择地面载具',
    });
  }

  if (isAirCombatVehicle(vehicle)) {
    const singleCost = resolveVehicleCostInternal(vehicle, scales);
    const total = singleCost * qty;
    return Object.freeze({
      valid: true,
      isAirCombat: true,
      tier: null,
      quantity: qty,
      singleUnitCost: singleCost,
      unitCostTotal: total,
      freightCost: 0,
      freightRate: 0,
      totalCost: total,
      aircraftCount: 0,
      deliveryMode: 'air_inbound',
      tandemHeavyLift: false,
      airspaceGate: Object.freeze({ allowed: true, required: 0, used: 0, cap: V004_ROTOR_AIRSPACE_CAP, remaining: V004_ROTOR_AIRSPACE_CAP, reason: '' }),
      etaSec: 0,
      etaByTier: Object.freeze({ ch47: 0, ch53: 0, v22: 0 }),
      downwashImpulse: null,
      reason: '',
    });
  }

  const loadSpec = resolveSortieLoadSpec(normTier, vehicle, { scales, quantity: qty });
  const singleCost = resolveVehicleCostInternal(vehicle, scales);
  const unitCostTotal = singleCost * qty;
  const freightCost = computeRotorPercentageFreight(unitCostTotal, normTier);
  const totalCost = unitCostTotal + freightCost;

  // 视觉编队架次：重甲双机联吊按 2 架/辆（例如 2×M1A2 => 4 架鱼鹰）；超轻双钩可 1 架 2 辆
  const aircraftCount = loadSpec.aircraftPerVehicle > 1
    ? qty * loadSpec.aircraftPerVehicle
    : Math.max(1, Math.ceil(qty / Math.max(1, loadSpec.vehiclesPerSortie)));

  const airspaceGate = evaluateRotorAirspaceGate(activeFlights, aircraftCount, normTier);
  const etaByTier = Object.freeze({
    ch47: computeRotorEtaSec('ch47', distanceM, scales),
    ch53: computeRotorEtaSec('ch53', distanceM, scales),
    v22: computeRotorEtaSec('v22', distanceM, scales),
  });

  return Object.freeze({
    valid: true,
    isAirCombat: false,
    tier: normTier,
    tierLabel: prof.label,
    quantity: qty,
    vehicleClass: loadSpec.vehicleClass,
    singleUnitCost: singleCost,
    unitCostTotal,
    freightRate: prof.freightRate,
    freightCost,
    totalCost,
    aircraftCount,
    aircraftPerVehicle: loadSpec.aircraftPerVehicle,
    vehiclesPerSortie: loadSpec.vehiclesPerSortie,
    deliveryMode: loadSpec.deliveryMode,
    tandemHeavyLift: loadSpec.aircraftPerVehicle >= 2,
    airspaceGate,
    etaSec: etaByTier[normTier],
    etaByTier,
    dispatchSpeedMps: prof.dispatchSpeedMps,
    hoverSec: prof.hoverSec,
    downwashImpulse: prof.downwashImpulse,
    reason: airspaceGate.allowed ? '' : airspaceGate.reason,
  });
}

/**
 * 评估 C-17A 战略整排空降清单（红队修补 #2：重甲权重 8/12 单架限 1 重甲；用券 0% 免运，无券 150s 冷却 + 60 点起飞费）
 */
export function evaluateC17Manifest(
  items = [],
  {
    tickets = 0,
    cooldownRemainingSec = 0,
    scales = GLOBAL_BALANCE_SCALES,
  } = {},
) {
  const cfg = FIXED_WING_SUPPORT_BASE_PROFILES.c17;
  const costScale = resolveCostScale(scales);
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  const ticketCount = Math.max(0, Math.floor(Number(tickets) || 0));
  const cdRem = Math.max(0, Number(cooldownRemainingSec) || 0);

  if (list.length === 0) {
    return Object.freeze({
      valid: false,
      tier: 'c17',
      items: Object.freeze([]),
      unitCount: 0,
      totalWeight: 0,
      maxWeight: cfg.cargoCapWeight,
      heavyCount: 0,
      maxHeavy: cfg.maxHeavyUnits,
      unitCostTotal: 0,
      launchFee: 0,
      totalCost: 0,
      useTicket: ticketCount > 0,
      cooldownBlocked: false,
      savedVsV22: 0,
      sweepCorridorWidthM: cfg.sweepCorridorWidthM,
      smokeCoverSec: cfg.smokeCoverSec,
      reason: '请至少选择 1 辆地面载具编入 C-17 整排',
    });
  }

  let totalWeight = 0;
  let heavyCount = 0;
  let unitCostTotal = 0;
  for (let i = 0; i < list.length; i += 1) {
    const it = list[i];
    if (isAirCombatVehicle(it)) {
      return Object.freeze({
        valid: false,
        tier: 'c17',
        unitCount: list.length,
        totalWeight,
        maxWeight: cfg.cargoCapWeight,
        heavyCount,
        maxHeavy: cfg.maxHeavyUnits,
        unitCostTotal: 0,
        launchFee: 0,
        totalCost: 0,
        useTicket: ticketCount > 0,
        cooldownBlocked: false,
        savedVsV22: 0,
        reason: '空中作战单位无需由 C-17 空降承运',
      });
    }
    const vClass = classifyGroundVehicleForAirdrop(it).vehicleClass;
    const weight = cfg.classWeights[vClass] ?? 4;
    if (vClass === 'heavy') heavyCount += 1;
    totalWeight += weight;
    unitCostTotal += resolveVehicleCostInternal(it, scales);
  }

  const useTicket = ticketCount > 0;
  const launchFee = useTicket ? 0 : Math.max(1, Math.round(cfg.regularLaunchFeeBase * costScale));
  const totalCost = unitCostTotal + launchFee;
  const cooldownBlocked = !useTicket && cdRem > 0.05;
  const v22FreightRef = computeRotorPercentageFreight(unitCostTotal, 'v22');
  const savedVsV22 = Math.max(0, v22FreightRef - launchFee);

  let valid = true;
  let reason = '';
  if (heavyCount > cfg.maxHeavyUnits) {
    valid = false;
    reason = `C-17 单架最多装载 ${cfg.maxHeavyUnits} 辆重甲/重炮单位（当前 ${heavyCount} 辆）`;
  } else if (totalWeight > cfg.cargoCapWeight) {
    valid = false;
    reason = `C-17 整排总权重超出货舱上限（${totalWeight}/${cfg.cargoCapWeight}）`;
  } else if (cooldownBlocked) {
    valid = false;
    reason = `C-17 无战略券且冷却中（剩余 ${Math.ceil(cdRem)}s）`;
  }

  return Object.freeze({
    valid,
    tier: 'c17',
    unitCount: list.length,
    totalWeight,
    maxWeight: cfg.cargoCapWeight,
    heavyCount,
    maxHeavy: cfg.maxHeavyUnits,
    unitCostTotal,
    launchFee,
    freightCost: launchFee,
    totalCost,
    useTicket,
    cooldownBlocked,
    cooldownRemainingSec: cdRem,
    savedVsV22,
    dispatchSpeedMps: Math.round(cfg.dispatchSpeedMps * resolveAirSpeedScale(scales)),
    sweepCorridorWidthM: cfg.sweepCorridorWidthM,
    smokeCoverSec: cfg.smokeCoverSec,
    cancelMinEtaSec: cfg.cancelMinEtaSec,
    consumesRotorAirspace: false,
    reason,
  });
}

/**
 * 评估 C-130J 一机三载荷订单（共享 45s 冷却；补给箱 90 / 诱饵舱 60 上限 2 枚 / LAPES 选车 +45% 防倒挂）
 */
export function evaluateC130SupportOrder({
  payloadType = C130_PAYLOAD_TYPES.SUPPLY_CRATE,
  vehicle = null,
  cooldownRemainingSec = 0,
  activeDecoyCount = 0,
  scales = GLOBAL_BALANCE_SCALES,
} = {}) {
  const cfg = FIXED_WING_SUPPORT_BASE_PROFILES.c130;
  const costScale = resolveCostScale(scales);
  const cdRem = Math.max(0, Number(cooldownRemainingSec) || 0);
  const cooldownBlocked = cdRem > 0.05;
  const mode = String(payloadType || C130_PAYLOAD_TYPES.SUPPLY_CRATE).trim().toLowerCase();

  if (mode === C130_PAYLOAD_TYPES.SUPPLY_CRATE || mode === 'supply') {
    const cost = Math.max(1, Math.round(cfg.supplyCrate.costBase * costScale));
    return Object.freeze({
      valid: !cooldownBlocked,
      tier: 'c130',
      payloadType: C130_PAYLOAD_TYPES.SUPPLY_CRATE,
      deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE,
      unitCostTotal: 0,
      freightCost: cost,
      totalCost: cost,
      cooldownBlocked,
      cooldownRemainingSec: cdRem,
      cooldownSec: cfg.cooldownSec,
      poolCapacity: Math.round(cfg.supplyCrate.poolCapacity * costScale),
      durationSec: cfg.supplyCrate.durationSec,
      auraRadiusM: cfg.supplyCrate.auraRadiusM,
      requireStationary: cfg.supplyCrate.requireStationary,
      consumesRotorAirspace: false,
      cancelAllowed: false,
      reason: cooldownBlocked ? `C-130 特种支援冷却中（剩余 ${Math.ceil(cdRem)}s）` : '',
    });
  }

  if (mode === C130_PAYLOAD_TYPES.DECOY_POD || mode === 'decoy') {
    const cost = Math.max(1, Math.round(cfg.decoyPod.costBase * costScale));
    const activeDecoys = Math.max(0, Math.floor(Number(activeDecoyCount) || 0));
    const atDecoyCap = activeDecoys >= cfg.decoyPod.maxActiveCount;
    let valid = !cooldownBlocked && !atDecoyCap;
    let reason = '';
    if (cooldownBlocked) {
      reason = `C-130 特种支援冷却中（剩余 ${Math.ceil(cdRem)}s）`;
    } else if (atDecoyCap) {
      reason = `全场同时最多激活 ${cfg.decoyPod.maxActiveCount} 枚声光诱饵舱（当前 ${activeDecoys}/${cfg.decoyPod.maxActiveCount}）`;
    }
    return Object.freeze({
      valid,
      tier: 'c130',
      payloadType: C130_PAYLOAD_TYPES.DECOY_POD,
      deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE,
      unitCostTotal: 0,
      freightCost: cost,
      totalCost: cost,
      cooldownBlocked,
      cooldownRemainingSec: cdRem,
      cooldownSec: cfg.cooldownSec,
      activeDecoyCount: activeDecoys,
      maxActiveDecoys: cfg.decoyPod.maxActiveCount,
      atDecoyCap,
      armDelaySec: cfg.decoyPod.armDelaySec,
      durationSec: cfg.decoyPod.durationSec,
      soundRadiusM: cfg.decoyPod.soundRadiusM,
      soundPulseIntervalSec: cfg.decoyPod.soundPulseIntervalSec,
      maxHp: cfg.decoyPod.maxHp,
      consumesRotorAirspace: false,
      cancelAllowed: false,
      reason,
    });
  }

  // LAPES 5m 超低空贴地极限强投
  if (!vehicle || isAirCombatVehicle(vehicle)) {
    return Object.freeze({
      valid: false,
      tier: 'c130',
      payloadType: C130_PAYLOAD_TYPES.LAPES,
      deliveryMode: AIRDROP_DELIVERY_MODES.LAPES_EXTRACT,
      unitCostTotal: 0,
      freightCost: 0,
      totalCost: 0,
      cooldownBlocked,
      cooldownRemainingSec: cdRem,
      consumesRotorAirspace: false,
      cancelAllowed: false,
      reason: 'LAPES 强投必须选择 1 辆地面载具',
    });
  }

  const unitCost = resolveVehicleCostInternal(vehicle, scales);
  const freightCost = Math.max(1, Math.round(unitCost * cfg.lapes.freightRate));
  const totalCost = unitCost + freightCost;
  const v22CompareTotal = unitCost + computeRotorPercentageFreight(unitCost, 'v22');

  return Object.freeze({
    valid: !cooldownBlocked,
    tier: 'c130',
    payloadType: C130_PAYLOAD_TYPES.LAPES,
    deliveryMode: AIRDROP_DELIVERY_MODES.LAPES_EXTRACT,
    vehicleClass: classifyGroundVehicleForAirdrop(vehicle).vehicleClass,
    unitCostTotal: unitCost,
    freightRate: cfg.lapes.freightRate,
    freightCost,
    totalCost,
    strictlyAboveV22: totalCost > v22CompareTotal,
    v22CompareTotal,
    cooldownBlocked,
    cooldownRemainingSec: cdRem,
    cooldownSec: cfg.cooldownSec,
    corridorLengthM: cfg.lapes.corridorLengthM,
    corridorHalfWidthM: cfg.lapes.corridorHalfWidthM,
    maxTerrainSlopeDeg: cfg.lapes.maxTerrainSlopeDeg,
    autoSnapMaxDeg: cfg.lapes.autoSnapMaxDeg,
    consumesRotorAirspace: false,
    cancelAllowed: false,
    reason: cooldownBlocked ? `C-130 特种支援冷却中（剩余 ${Math.ceil(cdRem)}s）` : '',
  });
}

/**
 * 评估在途空运航班紧急撤单资格与退费（旋翼 >4s / C-17 >6s 退 100% 车价扣沉没运费与券；C-130 起飞即锁定不可撤单）
 */
export function evaluateInFlightCancelEligibility({
  tier = 'ch53',
  etaRemainingSec = 0,
  unitCostTotal = 0,
  freightCost = 0,
  usedTicket = false,
} = {}) {
  const key = String(tier || '').trim().toLowerCase();
  const eta = Math.max(0, Number(etaRemainingSec) || 0);
  const unitRefund = Math.max(0, Math.round(Number(unitCostTotal) || 0));
  const sunk = Math.max(0, Math.round(Number(freightCost) || 0));

  if (key === 'c130') {
    return Object.freeze({
      allowed: false,
      tier: key,
      refund: 0,
      sunkFreight: sunk,
      ticketRefunded: false,
      minEtaSec: Infinity,
      reason: 'C-130 特种支援起飞即锁定，不可撤单',
    });
  }

  const minEta = key === 'c17'
    ? FIXED_WING_SUPPORT_BASE_PROFILES.c17.cancelMinEtaSec
    : FIXED_WING_SUPPORT_BASE_PROFILES.rotorCancelMinEtaSec;

  if (eta <= minEta) {
    return Object.freeze({
      allowed: false,
      tier: key,
      refund: 0,
      sunkFreight: sunk,
      ticketRefunded: false,
      minEtaSec: minEta,
      reason: `航班已进入最后 ${minEta}s 进近锁定窗口，无法撤单`,
    });
  }

  return Object.freeze({
    allowed: true,
    tier: key,
    refund: unitRefund,
    sunkFreight: sunk,
    ticketRefunded: false,
    usedTicket: Boolean(usedTicket),
    minEtaSec: minEta,
    reason: '',
  });
}

function testCorridorAtAngle(centerX, centerZ, headingRad, cfg, sampleHeight, isBlockedOBB) {
  const cos = Math.cos(headingRad);
  const sin = Math.sin(headingRad);
  // 右手法向（垂直于航向）
  const rx = -sin;
  const rz = cos;
  const halfLen = cfg.corridorLengthM * 0.5;
  const halfWid = cfg.corridorHalfWidthM;
  const maxTan = Math.tan(cfg.maxTerrainSlopeDeg * DEG2RAD);
  const longSteps = 12;
  const lateralOffsets = [-halfWid * 0.72, 0, halfWid * 0.72];

  let blockedByBuilding = false;
  let maxSlopeTan = 0;

  for (let s = 0; s <= longSteps; s += 1) {
    const along = -halfLen + (cfg.corridorLengthM * s) / longSteps;
    const cx = centerX + cos * along;
    const cz = centerZ + sin * along;
    for (let l = 0; l < lateralOffsets.length; l += 1) {
      const lat = lateralOffsets[l];
      const px = cx + rx * lat;
      const pz = cz + rz * lat;
      if (typeof isBlockedOBB === 'function' && isBlockedOBB(px, pz)) {
        blockedByBuilding = true;
        break;
      }
    }
    if (blockedByBuilding) break;

    if (typeof sampleHeight === 'function') {
      const h0 = Number(sampleHeight(cx, cz));
      if (Number.isFinite(h0)) {
        const probe = 6.0;
        const hf = Number(sampleHeight(cx + cos * probe, cz + sin * probe));
        const hr = Number(sampleHeight(cx + rx * probe, cz + rz * probe));
        if (Number.isFinite(hf)) {
          const tLong = Math.abs(hf - h0) / probe;
          if (tLong > maxSlopeTan) maxSlopeTan = tLong;
        }
        if (Number.isFinite(hr)) {
          const tCross = Math.abs(hr - h0) / probe;
          if (tCross > maxSlopeTan) maxSlopeTan = tCross;
        }
      }
    }
  }

  const blockedBySlope = maxSlopeTan > maxTan;
  const maxSlopeDeg = Math.round(Math.atan(maxSlopeTan) * RAD2DEG * 10) / 10;
  return {
    valid: !blockedByBuilding && !blockedBySlope,
    blockedByBuilding,
    blockedBySlope,
    maxSlopeDeg,
  };
}

/**
 * 校验 C-130 LAPES 120m 直线净空走廊（红队修补 #4：联合校验建筑 OBB + 地形坡度 <12°；遇障自动 ±30° 柔和磁吸）
 */
export function evaluateLapesCorridorWithSnap({
  centerX = 0,
  centerZ = 0,
  headingRad = 0,
  sampleHeight = null,
  isBlockedOBB = null,
  allowAutoSnap = true,
} = {}) {
  const cfg = FIXED_WING_SUPPORT_BASE_PROFILES.c130.lapes;
  const baseRad = Number.isFinite(Number(headingRad)) ? Number(headingRad) : 0;
  const direct = testCorridorAtAngle(centerX, centerZ, baseRad, cfg, sampleHeight, isBlockedOBB);

  if (direct.valid) {
    return Object.freeze({
      valid: true,
      snapped: false,
      originalHeadingRad: baseRad,
      resolvedHeadingRad: baseRad,
      snapDeltaDeg: 0,
      blockedByBuilding: false,
      blockedBySlope: false,
      maxSlopeDeg: direct.maxSlopeDeg,
      corridorLengthM: cfg.corridorLengthM,
      corridorHalfWidthM: cfg.corridorHalfWidthM,
      reason: '',
    });
  }

  if (allowAutoSnap) {
    const step = Math.max(1, cfg.autoSnapStepDeg);
    const maxDeg = Math.max(step, cfg.autoSnapMaxDeg);
    for (let deg = step; deg <= maxDeg; deg += step) {
      for (const sign of [1, -1]) {
        const deltaDeg = sign * deg;
        const candRad = baseRad + deltaDeg * DEG2RAD;
        const res = testCorridorAtAngle(centerX, centerZ, candRad, cfg, sampleHeight, isBlockedOBB);
        if (res.valid) {
          return Object.freeze({
            valid: true,
            snapped: true,
            originalHeadingRad: baseRad,
            resolvedHeadingRad: candRad,
            snapDeltaDeg: deltaDeg,
            blockedByBuilding: false,
            blockedBySlope: false,
            maxSlopeDeg: res.maxSlopeDeg,
            corridorLengthM: cfg.corridorLengthM,
            corridorHalfWidthM: cfg.corridorHalfWidthM,
            reason: `已自动磁吸 ${deltaDeg > 0 ? '+' : ''}${deltaDeg}° 避开障碍`,
          });
        }
      }
    }
  }

  const reason = direct.blockedByBuilding
    ? '120m 滑行走廊撞击建筑障碍，请移至跑道/公路或旋转航向'
    : `走廊地形坡度 ${direct.maxSlopeDeg}° 超过 ${cfg.maxTerrainSlopeDeg}° 安全上限`;

  return Object.freeze({
    valid: false,
    snapped: false,
    originalHeadingRad: baseRad,
    resolvedHeadingRad: baseRad,
    snapDeltaDeg: 0,
    blockedByBuilding: direct.blockedByBuilding,
    blockedBySlope: direct.blockedBySlope,
    maxSlopeDeg: direct.maxSlopeDeg,
    corridorLengthM: cfg.corridorLengthM,
    corridorHalfWidthM: cfg.corridorHalfWidthM,
    reason,
  });
}
