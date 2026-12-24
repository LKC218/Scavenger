/**
 * Scavenger 战区空运按架次全匹配、双机协同重吊、LAPES 拉投、5 架次并发与折返航线纯规则单源（SCAV-101 / SCAV-109）：
 * - 零 Three.js / DOM 硬依赖，可在 Node ESM 单测与浏览器实战双端同源直调；
 * - 严格遵守 ba-source-ssot-v1 唯一数值基底：所有航速、视野与运费均经 GLOBAL_BALANCE_SCALES 派生；
 * - 废除抽象小数格数，实装 5 类地面载具 × 5 档运输机 100% 按架次全匹配（1架=N辆 / 2架=1辆）；
 * - 保留固定翼（C-17=12 / C-130=6）整数权重混编、双机协同原子 2 槽并发门禁、28/30/34m 防穿模偏置及 C-130 LAPES 专机隔离规则。
 */

import {
  GLOBAL_BALANCE_SCALES,
  deriveUnitReconProfile,
  resolveVehicleKindFromRecord,
} from './数值基底与倍率规范.mjs';
import {
  DEFAULT_BATTLEFIELD_BOUNDS,
  computeEgressBoundaryIntersection,
  computeRayBoundsExitDist,
  computeRotorTurnaroundExit,
} from './固定翼底座.mjs';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * 全局并发投送上限（仅统计尚未投完离场的架次；进入离场阶段即刻释放名额）
 */
export const MAX_CONCURRENT_AIRDROP_FLIGHTS = 5;

/**
 * 在空运输机总硬上限（含投送中 + 返航离场中，替代旧上限 4 避免 5 并发被拦截）
 */
export const MAX_TOTAL_AIRDROP_FLIGHTS = 10;

/**
 * 5 档玩家可选运输编组顺序（按航速与吨位由重到轻）
 */
export const AIRDROP_DELIVERY_TIER_ORDER = Object.freeze(['c17', 'c130', 'v22', 'ch53', 'ch47']);

/**
 * 按航速分档的单机型并发上限（C-17 限 1、C-130/V-22 限 2、CH-53/CH-47 限 3）
 */
export const AIRDROP_TIER_CONCURRENCY_LIMITS = Object.freeze({
  c17: 1,
  c130: 2,
  v22: 2,
  ch53: 3,
  ch47: 3,
});

/**
 * 旋翼/倾转旋翼低空运输视野区间（m，原值基底，区别于固定翼 2000m 走廊视野）
 */
export const ROTOR_TRANSPORT_OPTICS_RANGE_M = Object.freeze({
  min: 1100,
  max: 1300,
});

/**
 * 固定翼大型运输机基准光学视野（m，原值基底）
 */
export const FIXED_WING_TRANSPORT_OPTICS_M = 2000;

/**
 * 投送方式枚举（供 SCAV-103 渲染状态机与 SCAV-105 UI 胶囊同源共享）
 */
export const AIRDROP_DELIVERY_MODES = Object.freeze({
  PARACHUTE: 'parachute',
  LAPES_EXTRACT: 'lapes_extract',
  TILTROTOR_HOVER: 'tiltrotor_hover',
  LONG_SLING: 'long_sling',
  LONG_SLING_TWIN: 'long_sling_twin',
  DUAL_HOOK_SLING: 'dual_hook_sling',
  DUAL_HOOK_TWIN_SLING: 'dual_hook_twin_sling',
  SPECOPS_RAMP: 'specops_ramp',
  TANDEM_HEAVY_SLING: 'tandem_heavy_sling',
});

export const AIRDROP_DELIVERY_MODE_LABELS = Object.freeze({
  parachute: '伞降空投',
  lapes_extract: 'LAPES 贴地拉投',
  tiltrotor_hover: '倾转悬停投放',
  long_sling: '长索外挂重吊',
  long_sling_twin: '长索双车外挂',
  dual_hook_sling: '双钩外挂吊运',
  dual_hook_twin_sling: '双钩双车外挂',
  specops_ramp: '特战贴地机降',
  tandem_heavy_sling: '双机协同重吊',
});

/**
 * 5 级地面载具分类顺序（由重到轻，供 5×5 全匹配运载比矩阵与 UI 共用）
 */
export const GROUND_VEHICLE_CLASS_ORDER = Object.freeze([
  'heavy',
  'medium_tracked',
  'medium_wheeled',
  'light_tactical',
  'ultralight',
]);

export const GROUND_VEHICLE_CLASS_LABELS = Object.freeze({
  heavy: '重甲/重炮/重卡',
  medium_tracked: '中重履带',
  medium_wheeled: '中型轮式/两栖',
  light_tactical: '轻型战术/补给',
  ultralight: '超轻侦察/特战',
});

/**
 * 单架次沉没运费基底（costScale = 1.0，撤离不退还）
 */
export const AIRDROP_FREIGHT_BASE_COSTS = Object.freeze({
  c17: 60,
  c130: 45,
  c130_lapes: 75,
  v22: 40,
  ch53: 35,
  ch47: 30,
});

/**
 * 固定翼混编整数货舱总权重上限（不向玩家暴露格数心算）
 */
export const AIRDROP_FIXED_WING_CARGO_CAP_WEIGHT = Object.freeze({
  c17: 12,
  c130: 6,
});

/**
 * 旋翼/倾转旋翼双机协同重吊硬间距与吊具参数单源（严防桨叶/翼尖穿模）
 */
export const TANDEM_HEAVY_LIFT_SPECS = Object.freeze({
  v22: Object.freeze({
    tier: 'v22',
    lateralSpacingM: 28,
    cableLengthM: 23,
    wingspanM: 18.1,
    minClearanceM: 9.5,
    spreaderWidthM: 4.8,
  }),
  ch47: Object.freeze({
    tier: 'ch47',
    lateralSpacingM: 30,
    cableLengthM: 25,
    rotorSpanM: 18.3,
    fuselageLenM: 26.6,
    minClearanceM: 10.5,
    spreaderWidthM: 5.2,
  }),
  ch53: Object.freeze({
    tier: 'ch53',
    lateralSpacingM: 34,
    cableLengthM: 28,
    rotorSpanM: 24.0,
    minClearanceM: 10.0,
    spreaderWidthM: 5.6,
  }),
});

/**
 * C-130 超低空 LAPES 拖伞拉投参数单源
 */
export const LAPES_EXTRACTION_SPEC = Object.freeze({
  tier: 'c130',
  deliveryMode: AIRDROP_DELIVERY_MODES.LAPES_EXTRACT,
  aglMinM: 4.0,
  aglDefaultM: 5.0,
  aglMaxM: 6.0,
  approachAltM: 58,
  leadDistM: 35,
  slideMinM: 18,
  slideMaxM: 26,
  egressClimbDeg: 14,
  freightBase: AIRDROP_FREIGHT_BASE_COSTS.c130_lapes,
});

/**
 * 5 档运输机 × 5 级地面载具 按架次全匹配运载比与运费矩阵单源（SSOT）
 * - vehiclesPerSortie >= 1 且 aircraftPerVehicle = 1：单机多车（1架 = N辆）
 * - vehiclesPerSortie = 1 且 aircraftPerVehicle = 2：双机协同重吊（2架 = 1辆）
 */
export const AIRDROP_SORTIE_LOAD_MATRIX = Object.freeze({
  c17: Object.freeze({
    heavy: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE, freightBase: 60, allowMixedCargo: true, cargoWeight: 12, legacySlotCost: 2 }),
    medium_tracked: Object.freeze({ vehiclesPerSortie: 2, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE, freightBase: 60, allowMixedCargo: true, cargoWeight: 6, legacySlotCost: 1.5 }),
    medium_wheeled: Object.freeze({ vehiclesPerSortie: 2, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE, freightBase: 60, allowMixedCargo: true, cargoWeight: 6, legacySlotCost: 1.5 }),
    light_tactical: Object.freeze({ vehiclesPerSortie: 3, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE, freightBase: 60, allowMixedCargo: true, cargoWeight: 4, legacySlotCost: 1 }),
    ultralight: Object.freeze({ vehiclesPerSortie: 4, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE, freightBase: 60, allowMixedCargo: true, cargoWeight: 3, legacySlotCost: 1 }),
  }),
  c130: Object.freeze({
    heavy: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.LAPES_EXTRACT, freightBase: 75, allowMixedCargo: false, cargoWeight: 6, legacySlotCost: 3 }),
    medium_tracked: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE, freightBase: 45, allowMixedCargo: true, cargoWeight: 6, legacySlotCost: 1.5 }),
    medium_wheeled: Object.freeze({ vehiclesPerSortie: 2, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE, freightBase: 45, allowMixedCargo: true, cargoWeight: 3, legacySlotCost: 1.5 }),
    light_tactical: Object.freeze({ vehiclesPerSortie: 2, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE, freightBase: 45, allowMixedCargo: true, cargoWeight: 3, legacySlotCost: 1 }),
    ultralight: Object.freeze({ vehiclesPerSortie: 3, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE, freightBase: 45, allowMixedCargo: true, cargoWeight: 2, legacySlotCost: 1 }),
  }),
  v22: Object.freeze({
    heavy: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 2, deliveryMode: AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING, freightBase: 40, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 2 }),
    medium_tracked: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 2, deliveryMode: AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING, freightBase: 40, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1.5 }),
    medium_wheeled: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 2, deliveryMode: AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING, freightBase: 40, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1.5 }),
    light_tactical: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.TILTROTOR_HOVER, freightBase: 40, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1 }),
    ultralight: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.TILTROTOR_HOVER, freightBase: 40, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1 }),
  }),
  ch53: Object.freeze({
    heavy: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 2, deliveryMode: AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING, freightBase: 35, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 2 }),
    medium_tracked: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.LONG_SLING, freightBase: 35, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1.5 }),
    medium_wheeled: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.LONG_SLING, freightBase: 35, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1.5 }),
    light_tactical: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.LONG_SLING, freightBase: 35, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1 }),
    ultralight: Object.freeze({ vehiclesPerSortie: 2, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.LONG_SLING, twinDeliveryMode: AIRDROP_DELIVERY_MODES.LONG_SLING_TWIN, freightBase: 35, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1 }),
  }),
  ch47: Object.freeze({
    heavy: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 2, deliveryMode: AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING, freightBase: 30, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 2 }),
    medium_tracked: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING, freightBase: 30, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1.5 }),
    medium_wheeled: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING, freightBase: 30, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1.5 }),
    light_tactical: Object.freeze({ vehiclesPerSortie: 1, aircraftPerVehicle: 1, deliveryMode: AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING, specOpsMode: AIRDROP_DELIVERY_MODES.SPECOPS_RAMP, freightBase: 30, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1 }),
    ultralight: Object.freeze({ vehiclesPerSortie: 2, aircraftPerVehicle: 1, specOpsVehiclesPerSortie: 1, deliveryMode: AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING, twinDeliveryMode: AIRDROP_DELIVERY_MODES.DUAL_HOOK_TWIN_SLING, specOpsMode: AIRDROP_DELIVERY_MODES.SPECOPS_RAMP, freightBase: 30, allowMixedCargo: false, cargoWeight: 0, legacySlotCost: 1 }),
  }),
});

/**
 * 8 款具体运输机型号单源定义（与 public/assets/vehicles-v3/v2/meta/*.json 精确对齐）
 * 所有航速以 sourceRef km/h 留底，运行时经 GLOBAL_BALANCE_SCALES.airSpeedScale / 3.6 派生；
 * 所有光学视野以 sourceRef opticsM 留底，运行时经 deriveUnitReconProfile + opticsScale 派生。
 */
export const AIRDROP_AIRCRAFT_VARIANTS = Object.freeze({
  US_C17_GLOBEMASTER: Object.freeze({
    slug: 'US_C17_GLOBEMASTER',
    tier: 'c17',
    legacyTier: 'heavy',
    label: 'C-17',
    fullName: 'C-17A Globemaster III',
    aircraftClass: 'fixed_wing',
    deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE,
    capacitySlots: 4,
    specOpsOnly: false,
    specOpsPreferred: false,
    sourceRef: Object.freeze({
      cruiseSpeedKmh: 594,  // 165 m/s @ 1.0x
      dropSpeedKmh: 342,    // 95 m/s  @ 1.0x
      egressSpeedKmh: 630,  // 175 m/s @ 1.0x
      opticsM: 2000,
    }),
    visionRole: 'fixed_wing',
    visionArchetype: 'transport_airdrop',
    altitudeMode: 'high',
    chuteCount: 3,
    slingLengthM: 0,
    approachAltM: 158,
    legacyApproachAltM: 148,
    dropAltM: 95,
    decelDistM: 700,
    leadDistM: 58,
    descentSpeedMps: 26.0,
    fireAltM: 4.6,
    egressClimbDeg: 10,
    egressTurnRadiusM: 460,
    minTurnRadiusM: 250,
    maxBankDeg: 28,
    scaleHint: 1.0,
  }),
  US_C130_SuperHercules: Object.freeze({
    slug: 'US_C130_SuperHercules',
    tier: 'c130',
    legacyTier: 'medium',
    label: 'C-130',
    fullName: 'C-130J-30 Super Hercules',
    aircraftClass: 'fixed_wing',
    deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE,
    capacitySlots: 3,
    specOpsOnly: false,
    specOpsPreferred: false,
    sourceRef: Object.freeze({
      cruiseSpeedKmh: 486,  // 135 m/s @ 1.0x
      dropSpeedKmh: 306,    // 85 m/s  @ 1.0x
      egressSpeedKmh: 522,  // 145 m/s @ 1.0x
      opticsM: 2000,
    }),
    visionRole: 'fixed_wing',
    visionArchetype: 'transport_airdrop',
    altitudeMode: 'high',
    chuteCount: 2,
    slingLengthM: 0,
    approachAltM: 130,
    legacyApproachAltM: 135,
    dropAltM: 80,
    decelDistM: 600,
    leadDistM: 50,
    descentSpeedMps: 24.0,
    fireAltM: 4.0,
    egressClimbDeg: 11,
    egressTurnRadiusM: 340,
    minTurnRadiusM: 195,
    maxBankDeg: 34,
    scaleHint: 1.0,
  }),
  'US_MV-22_b': Object.freeze({
    slug: 'US_MV-22_b',
    tier: 'v22',
    legacyTier: 'light',
    label: 'MV-22B',
    fullName: 'MV-22B Osprey',
    aircraftClass: 'tiltrotor',
    deliveryMode: AIRDROP_DELIVERY_MODES.TILTROTOR_HOVER,
    capacitySlots: 1,
    specOpsOnly: false,
    specOpsPreferred: false,
    sourceRef: Object.freeze({
      cruiseSpeedKmh: 432,   // 120 m/s @ 1.0x
      dropSpeedKmh: 64.8,    // 18 m/s  @ 1.0x（倾转悬停进近）
      egressSpeedKmh: 460.8, // 128 m/s @ 1.0x
      opticsM: 1300,
    }),
    visionRole: 'helicopter',
    visionArchetype: 'helicopter',
    altitudeMode: 'low',
    chuteCount: 0,
    slingLengthM: 8,
    approachAltM: 96,
    dropAltM: 14,
    hoverAltM: 14,
    decelDistM: 480,
    leadDistM: 16,
    descentSpeedMps: 6.5,
    fireAltM: 0,
    egressClimbDeg: 14,
    egressTurnRadiusM: 172,
    minTurnRadiusM: 108,
    maxBankDeg: 34,
    nacelleHoverDeg: 90,
    nacelleCruiseDeg: 0,
    scaleHint: 1.0,
  }),
  'US_CV-22_b': Object.freeze({
    slug: 'US_CV-22_b',
    tier: 'v22',
    legacyTier: 'light',
    label: 'CV-22B',
    fullName: 'CV-22B Osprey (AFSOC)',
    aircraftClass: 'tiltrotor',
    deliveryMode: AIRDROP_DELIVERY_MODES.TILTROTOR_HOVER,
    capacitySlots: 1,
    specOpsOnly: false,
    specOpsPreferred: true,
    sourceRef: Object.freeze({
      cruiseSpeedKmh: 432,   // 120 m/s @ 1.0x
      dropSpeedKmh: 64.8,    // 18 m/s  @ 1.0x
      egressSpeedKmh: 460.8, // 128 m/s @ 1.0x
      opticsM: 1300,
    }),
    visionRole: 'helicopter',
    visionArchetype: 'helicopter',
    altitudeMode: 'low',
    chuteCount: 0,
    slingLengthM: 8,
    approachAltM: 96,
    dropAltM: 12,
    hoverAltM: 12,
    decelDistM: 480,
    leadDistM: 16,
    descentSpeedMps: 7.0,
    fireAltM: 0,
    egressClimbDeg: 15,
    egressTurnRadiusM: 168,
    minTurnRadiusM: 105,
    maxBankDeg: 35,
    nacelleHoverDeg: 90,
    nacelleCruiseDeg: 0,
    scaleHint: 1.0,
  }),
  US_CH53K: Object.freeze({
    slug: 'US_CH53K',
    tier: 'ch53',
    legacyTier: 'medium',
    label: 'CH-53K',
    fullName: 'CH-53K King Stallion',
    aircraftClass: 'rotorcraft',
    deliveryMode: AIRDROP_DELIVERY_MODES.LONG_SLING,
    capacitySlots: 1.5,
    specOpsOnly: false,
    specOpsPreferred: false,
    sourceRef: Object.freeze({
      cruiseSpeedKmh: 270,   // 75 m/s @ 1.0x
      dropSpeedKmh: 43.2,    // 12 m/s @ 1.0x
      egressSpeedKmh: 295.2, // 82 m/s @ 1.0x
      opticsM: 1200,
    }),
    visionRole: 'helicopter',
    visionArchetype: 'helicopter',
    altitudeMode: 'low',
    chuteCount: 0,
    slingLengthM: 13,
    approachAltM: 66,
    dropAltM: 20,
    hoverAltM: 20,
    decelDistM: 400,
    leadDistM: 0,
    descentSpeedMps: 5.5,
    fireAltM: 0,
    egressClimbDeg: 16,
    egressTurnRadiusM: 138,
    minTurnRadiusM: 86,
    maxBankDeg: 28,
    scaleHint: 1.0,
  }),
  US_CH53: Object.freeze({
    slug: 'US_CH53',
    tier: 'ch53',
    legacyTier: 'medium',
    label: 'CH-53E',
    fullName: 'CH-53E Super Stallion',
    aircraftClass: 'rotorcraft',
    deliveryMode: AIRDROP_DELIVERY_MODES.LONG_SLING,
    capacitySlots: 1.5,
    specOpsOnly: false,
    specOpsPreferred: false,
    sourceRef: Object.freeze({
      cruiseSpeedKmh: 270,   // 75 m/s @ 1.0x
      dropSpeedKmh: 43.2,    // 12 m/s @ 1.0x
      egressSpeedKmh: 295.2, // 82 m/s @ 1.0x
      opticsM: 1200,
    }),
    visionRole: 'helicopter',
    visionArchetype: 'helicopter',
    altitudeMode: 'low',
    chuteCount: 0,
    slingLengthM: 13,
    approachAltM: 66,
    dropAltM: 20,
    hoverAltM: 20,
    decelDistM: 400,
    leadDistM: 0,
    descentSpeedMps: 5.5,
    fireAltM: 0,
    egressClimbDeg: 16,
    egressTurnRadiusM: 138,
    minTurnRadiusM: 86,
    maxBankDeg: 28,
    scaleHint: 1.0,
  }),
  US_Ch47: Object.freeze({
    slug: 'US_Ch47',
    tier: 'ch47',
    legacyTier: 'light',
    label: 'CH-47',
    fullName: 'CH-47F Chinook',
    aircraftClass: 'rotorcraft',
    deliveryMode: AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING,
    capacitySlots: 2,
    specOpsOnly: false,
    specOpsPreferred: false,
    sourceRef: Object.freeze({
      cruiseSpeedKmh: 252,   // 70 m/s @ 1.0x
      dropSpeedKmh: 39.6,    // 11 m/s @ 1.0x
      egressSpeedKmh: 280.8, // 78 m/s @ 1.0x
      opticsM: 1100,
    }),
    visionRole: 'helicopter',
    visionArchetype: 'helicopter',
    altitudeMode: 'low',
    chuteCount: 0,
    slingLengthM: 10.5,
    approachAltM: 46,
    dropAltM: 18,
    hoverAltM: 18,
    decelDistM: 340,
    leadDistM: 0,
    descentSpeedMps: 5.8,
    fireAltM: 0,
    egressClimbDeg: 18,
    egressTurnRadiusM: 108,
    minTurnRadiusM: 68,
    maxBankDeg: 32,
    scaleHint: 1.0,
  }),
  US_MH47: Object.freeze({
    slug: 'US_MH47',
    tier: 'ch47',
    legacyTier: 'light',
    label: 'MH-47G',
    fullName: 'MH-47G Chinook (SOAR)',
    aircraftClass: 'rotorcraft',
    deliveryMode: AIRDROP_DELIVERY_MODES.SPECOPS_RAMP,
    capacitySlots: 1,
    specOpsOnly: true,
    specOpsPreferred: true,
    sourceRef: Object.freeze({
      cruiseSpeedKmh: 252,   // 70 m/s @ 1.0x
      dropSpeedKmh: 36.0,    // 10 m/s @ 1.0x（贴地机降快速离舱）
      egressSpeedKmh: 280.8, // 78 m/s @ 1.0x
      opticsM: 1150,
    }),
    visionRole: 'helicopter',
    visionArchetype: 'helicopter',
    altitudeMode: 'low',
    chuteCount: 0,
    slingLengthM: 0,
    approachAltM: 46,
    dropAltM: 4.5,
    hoverAltM: 4.5,
    decelDistM: 320,
    leadDistM: 0,
    descentSpeedMps: 6.2,
    fireAltM: 0,
    egressClimbDeg: 20,
    egressTurnRadiusM: 96,
    minTurnRadiusM: 60,
    maxBankDeg: 34,
    scaleHint: 1.0,
  }),
});

/**
 * 5 档玩家可选编组元数据单源（关联双变体轮派与按航速分档并发配额）
 */
export const AIRDROP_DELIVERY_TIERS = Object.freeze({
  c17: Object.freeze({
    tier: 'c17',
    label: 'C-17',
    shortDesc: '重型战略伞降',
    aircraftClass: 'fixed_wing',
    defaultSlug: 'US_C17_GLOBEMASTER',
    variantSlugs: Object.freeze(['US_C17_GLOBEMASTER']),
    deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE,
    maxConcurrent: AIRDROP_TIER_CONCURRENCY_LIMITS.c17,
    capacitySlots: 12,
    legacyCapacitySlots: 4,
    cargoCapWeight: AIRDROP_FIXED_WING_CARGO_CAP_WEIGHT.c17,
    freightBase: AIRDROP_FREIGHT_BASE_COSTS.c17,
    maxVehicles: 4,
    spacingM: 26,
    allowedClasses: GROUND_VEHICLE_CLASS_ORDER,
    baseApproachAltM: 158,
    altRankStepM: 12,
    lateralStepM: 68,
  }),
  c130: Object.freeze({
    tier: 'c130',
    label: 'C-130',
    shortDesc: '战术伞降 / LAPES',
    aircraftClass: 'fixed_wing',
    defaultSlug: 'US_C130_SuperHercules',
    variantSlugs: Object.freeze(['US_C130_SuperHercules']),
    deliveryMode: AIRDROP_DELIVERY_MODES.PARACHUTE,
    maxConcurrent: AIRDROP_TIER_CONCURRENCY_LIMITS.c130,
    capacitySlots: 6,
    legacyCapacitySlots: 3,
    cargoCapWeight: AIRDROP_FIXED_WING_CARGO_CAP_WEIGHT.c130,
    freightBase: AIRDROP_FREIGHT_BASE_COSTS.c130,
    lapesFreightBase: AIRDROP_FREIGHT_BASE_COSTS.c130_lapes,
    maxVehicles: 3,
    spacingM: 24,
    allowedClasses: GROUND_VEHICLE_CLASS_ORDER,
    baseApproachAltM: 130,
    altRankStepM: 14,
    lateralStepM: 68,
  }),
  v22: Object.freeze({
    tier: 'v22',
    label: 'V-22',
    shortDesc: '倾转投放 / 双机重吊',
    aircraftClass: 'tiltrotor',
    defaultSlug: 'US_MV-22_b',
    variantSlugs: Object.freeze(['US_MV-22_b', 'US_CV-22_b']),
    deliveryMode: AIRDROP_DELIVERY_MODES.TILTROTOR_HOVER,
    maxConcurrent: AIRDROP_TIER_CONCURRENCY_LIMITS.v22,
    capacitySlots: 1,
    legacyCapacitySlots: 1,
    cargoCapWeight: 0,
    freightBase: AIRDROP_FREIGHT_BASE_COSTS.v22,
    maxVehicles: 1,
    spacingM: 16,
    allowedClasses: GROUND_VEHICLE_CLASS_ORDER,
    baseApproachAltM: 96,
    altRankStepM: 14,
    lateralStepM: 46,
  }),
  ch53: Object.freeze({
    tier: 'ch53',
    label: 'CH-53',
    shortDesc: '长索外挂 / 双机重吊',
    aircraftClass: 'rotorcraft',
    defaultSlug: 'US_CH53K',
    variantSlugs: Object.freeze(['US_CH53K', 'US_CH53']),
    deliveryMode: AIRDROP_DELIVERY_MODES.LONG_SLING,
    maxConcurrent: AIRDROP_TIER_CONCURRENCY_LIMITS.ch53,
    capacitySlots: 2,
    legacyCapacitySlots: 1.5,
    cargoCapWeight: 0,
    freightBase: AIRDROP_FREIGHT_BASE_COSTS.ch53,
    maxVehicles: 2,
    spacingM: 18,
    allowedClasses: GROUND_VEHICLE_CLASS_ORDER,
    baseApproachAltM: 66,
    altRankStepM: 10,
    lateralStepM: 44,
  }),
  ch47: Object.freeze({
    tier: 'ch47',
    label: 'CH-47',
    shortDesc: '双钩 / 机降 / 双机重吊',
    aircraftClass: 'rotorcraft',
    defaultSlug: 'US_Ch47',
    variantSlugs: Object.freeze(['US_Ch47', 'US_MH47']),
    deliveryMode: AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING,
    maxConcurrent: AIRDROP_TIER_CONCURRENCY_LIMITS.ch47,
    capacitySlots: 2,
    legacyCapacitySlots: 2,
    cargoCapWeight: 0,
    freightBase: AIRDROP_FREIGHT_BASE_COSTS.ch47,
    specOpsCapacitySlots: 1,
    maxVehicles: 2,
    spacingM: 16,
    allowedClasses: GROUND_VEHICLE_CLASS_ORDER,
    baseApproachAltM: 46,
    altRankStepM: 8,
    lateralStepM: 42,
  }),
});

const VARIANT_LOOKUP_UPPER = Object.freeze(
  Object.fromEntries(
    Object.values(AIRDROP_AIRCRAFT_VARIANTS).map(v => [v.slug.toUpperCase(), v]),
  ),
);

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

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function wrapAngleRad(rad) {
  let a = (Number(rad) || 0) % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function roundTo(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round((Number(value) || 0) * factor) / factor;
}

function resolveBounds(bounds) {
  if (
    bounds
    && Number.isFinite(bounds.minX) && Number.isFinite(bounds.maxX)
    && Number.isFinite(bounds.minZ) && Number.isFinite(bounds.maxZ)
    && bounds.maxX > bounds.minX && bounds.maxZ > bounds.minZ
  ) {
    return bounds;
  }
  return DEFAULT_BATTLEFIELD_BOUNDS;
}

function resolveAirSpeedScale(scales = GLOBAL_BALANCE_SCALES) {
  const s = Number(scales?.airSpeedScale);
  return Number.isFinite(s) && s > 0 ? s : 1.0;
}

function deriveSpeedMpsFromKmh(kmh, scales = GLOBAL_BALANCE_SCALES) {
  const raw = Math.max(0, Number(kmh) || 0);
  if (raw <= 0) return 0;
  return roundTo((raw / 3.6) * resolveAirSpeedScale(scales), 2);
}

function extractItemsList(itemsOrVehicle) {
  if (!itemsOrVehicle) return [];
  if (Array.isArray(itemsOrVehicle)) return itemsOrVehicle.filter(Boolean);
  if (typeof itemsOrVehicle === 'object') return [itemsOrVehicle];
  if (typeof itemsOrVehicle === 'string') return [{ slug: itemsOrVehicle }];
  return [];
}

/**
 * 纯规则：将任意档位标识、历史别名或 8 款具体型号 slug 归一至 5 档标准键（c17/c130/v22/ch53/ch47）。
 */
export function normalizeDeliveryTier(tierOrSlug, fallback = null) {
  if (!tierOrSlug) return fallback;
  const raw = String(tierOrSlug).trim();
  if (!raw) return fallback;
  const lower = raw.toLowerCase();
  if (Object.hasOwn(AIRDROP_DELIVERY_TIERS, lower)) return lower;
  const upper = raw.toUpperCase();
  if (Object.hasOwn(VARIANT_LOOKUP_UPPER, upper)) return VARIANT_LOOKUP_UPPER[upper].tier;
  if (lower === 'heavy' || upper.includes('C17') || upper.includes('C-17')) return 'c17';
  if (lower === 'medium' || upper.includes('C130') || upper.includes('C-130')) return 'c130';
  if (upper.includes('V22') || upper.includes('V-22') || upper.includes('OSPREY')) return 'v22';
  if (upper.includes('CH53') || upper.includes('CH-53')) return 'ch53';
  if (upper.includes('CH47') || upper.includes('CH-47') || upper.includes('MH47') || upper.includes('MH-47')) return 'ch47';
  return fallback;
}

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

function resolveFlightTier(flight) {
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

  // 6. 通用 iconKind / deployCategory 兜底（无具体 slug 时）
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

/**
 * 纯规则：基于 ba-source-ssot-v1（GLOBAL_BALANCE_SCALES.opticsScale + deriveUnitReconProfile）
 * 派生运输机的战争迷雾视野配置：
 * - 固定翼（C-17 / C-130）：2000m 走廊窄扫（transport_airdrop / corridor）；
 * - 旋翼与鱼鹰（V-22 1300m / CH-53 1200m / CH-47 1100m / MH-47 1150m）：1100~1300m 低空近距圆域视野（helicopter / circle）。
 */
export function resolveTransportVisionProfile(tierOrSlug, scales = GLOBAL_BALANCE_SCALES) {
  let variant = null;
  if (tierOrSlug) {
    const upper = String(tierOrSlug).trim().toUpperCase();
    if (Object.hasOwn(VARIANT_LOOKUP_UPPER, upper)) {
      variant = VARIANT_LOOKUP_UPPER[upper];
    }
  }
  if (!variant) {
    const tier = normalizeDeliveryTier(tierOrSlug, 'c130');
    const tierDef = AIRDROP_DELIVERY_TIERS[tier] || AIRDROP_DELIVERY_TIERS.c130;
    variant = AIRDROP_AIRCRAFT_VARIANTS[tierDef.defaultSlug];
  }
  const recon = deriveUnitReconProfile(
    { opticsM: variant.sourceRef.opticsM },
    {
      role: variant.visionRole,
      archetype: variant.visionArchetype,
      slug: variant.slug,
    },
    scales,
  );
  const visionRadiusM = variant.altitudeMode === 'low' ? recon.lowRadiusM : recon.highRadiusM;
  return Object.freeze({
    slug: variant.slug,
    tier: variant.tier,
    aircraftClass: variant.aircraftClass,
    role: variant.visionRole,
    archetype: variant.visionArchetype,
    altitudeMode: variant.altitudeMode,
    baseOpticsM: variant.sourceRef.opticsM,
    effectiveOpticsM: recon.effectiveOpticsM,
    visionRadiusM,
    shape: recon.shape,
    profileKey: recon.profileKey,
    corridorHalfWidthM: recon.corridorHalfWidthM,
    corridorForwardM: recon.corridorForwardM,
    penetrationTier: variant.altitudeMode === 'low' ? recon.lowPenetrationTier : recon.highPenetrationTier,
    reconProfile: recon,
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

  const checkTierFit = (tierToCheck) => {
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
  };

  let fitCheck = checkTierFit(resolvedTier);
  if (!fitCheck.ok && rawPref && options?.allowAutoUpgrade) {
    for (const upgradeCandidate of ['c130', 'c17']) {
      if (upgradeCandidate === resolvedTier) continue;
      const upCheck = checkTierFit(upgradeCandidate);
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
 * 内部几何工具：评估从 (turnStartX, turnStartZ) 沿 yaw0 以半径 R、方向 turnSign（+1 右转 / -1 左转）
 * 扫过 sweepAngleRad 圆弧时，弧线上全部采样点到 9km 战区边界的最小内边距（正值表示完全在战区内）。
 */
function evaluateTurnArcBoundaryMargin(turnStartX, turnStartZ, yaw0, radiusM, turnSign, sweepAngleRad, bounds) {
  const centerX = turnStartX - turnSign * radiusM * Math.cos(yaw0);
  const centerZ = turnStartZ + turnSign * radiusM * Math.sin(yaw0);
  const samples = 24;
  let minMargin = Infinity;

  for (let i = 0; i <= samples; i += 1) {
    const theta = (sweepAngleRad * i) / samples;
    const yaw = yaw0 - turnSign * theta;
    const px = centerX + turnSign * radiusM * Math.cos(yaw);
    const pz = centerZ - turnSign * radiusM * Math.sin(yaw);
    const m = Math.min(px - bounds.minX, bounds.maxX - px, pz - bounds.minZ, bounds.maxZ - pz);
    if (m < minMargin) minMargin = m;
  }

  const endYaw = wrapAngleRad(yaw0 - turnSign * sweepAngleRad);
  const endX = centerX + turnSign * radiusM * Math.cos(endYaw);
  const endZ = centerZ - turnSign * radiusM * Math.sin(endYaw);

  return {
    centerX,
    centerZ,
    endX,
    endZ,
    endYaw,
    minMargin,
  };
}

function countTurnSideTraffic(activeFlights, x, z, yaw0, tier) {
  const flights = (Array.isArray(activeFlights) ? activeFlights : []).filter(isFlightInAir);
  let leftScore = 0;
  let rightScore = 0;
  for (let i = 0; i < flights.length; i += 1) {
    const f = flights[i];
    const side = Number(f.egressPlan?.turnSign ?? f.turnSign ?? f.turnSideBias ?? 0);
    if (side === 0) continue;
    const fx = Number(f.x ?? f.dropX ?? f.egressPlan?.startX ?? x);
    const fz = Number(f.z ?? f.dropZ ?? f.egressPlan?.startZ ?? z);
    const dist = Math.hypot(fx - x, fz - z);
    const fTier = resolveFlightTier(f);
    const fYaw = Number(f.yaw ?? f.headingYawRad ?? f.egressPlan?.startYawRad ?? yaw0);
    const yawDiff = Math.abs(wrapAngleRad(fYaw - yaw0));
    let weight = 1.0;
    if (fTier === tier) weight += 0.8;
    if (dist < 2500) weight += 1.0;
    if (yawDiff < Math.PI * 0.45) weight += 0.7;
    if (side < 0) leftScore += weight;
    else rightScore += weight;
  }
  return { leftScore, rightScore };
}

function resolveStateYaw(state) {
  if (Number.isFinite(Number(state?.yaw))) return wrapAngleRad(Number(state.yaw));
  if (Number.isFinite(Number(state?.headingYawRad))) return wrapAngleRad(Number(state.headingYawRad));
  const dx = Number(state?.dirX);
  const dz = Number(state?.dirZ);
  if (Number.isFinite(dx) && Number.isFinite(dz) && Math.hypot(dx, dz) > 1e-6) {
    return wrapAngleRad(Math.atan2(dx, dz));
  }
  return 0;
}

/**
 * 纯规则：规划固定翼运输机（C-17 / C-130）投送完毕后的三段式压坡爬升折返离场航线（egress_climb → egress_turn → egress_exit）。
 * - 位置与速度矢在三段交界处严格 C1 连续，滚转坡度与固定翼底座同号（左转为正、右转为负）且平滑滚入/改平；
 * - 智能左右分流（避让相邻并发架次已占用转弯侧）并执行 24 点圆弧边界安全校验，近边投送自动优先向战区内侧折返并在必要时收紧转弯半径防越界。
 */
export function planBankedEgressTurn(
  state = {},
  bounds = DEFAULT_BATTLEFIELD_BOUNDS,
  activeFlights = [],
) {
  const b = resolveBounds(bounds);
  const scales = state?.scales || GLOBAL_BALANCE_SCALES;
  const tier = normalizeDeliveryTier(state?.tier || state?.modelSlug, 'c130');
  const effectiveTier = tier === 'c17' ? 'c17' : 'c130';
  const spec = deriveDeliveryTierSpec(effectiveTier, { scales });

  const startX = Number.isFinite(Number(state?.x)) ? Number(state.x) : 0;
  const startZ = Number.isFinite(Number(state?.z)) ? Number(state.z) : 0;
  const startAltM = Number.isFinite(Number(state?.y ?? state?.altM)) ? Number(state.y ?? state.altM) : spec.dropAltM;
  const startYawRad = resolveStateYaw(state);
  const dirX0 = Math.sin(startYawRad);
  const dirZ0 = Math.cos(startYawRad);

  const startSpeedMps = Math.max(40, Number.isFinite(Number(state?.speedMps)) ? Number(state.speedMps) : spec.dropSpeedMps);
  const egressSpeedMps = Math.max(startSpeedMps, Number.isFinite(Number(state?.egressSpeedMps)) ? Number(state.egressSpeedMps) : spec.egressSpeedMps);
  const turnSpeedMps = roundTo(lerp(startSpeedMps, egressSpeedMps, 0.45), 2);
  const maxBankDeg = clamp(Number.isFinite(Number(state?.maxBankDeg)) ? Number(state.maxBankDeg) : spec.maxBankDeg, 16, 45);
  const nominalClimbDistM = Number.isFinite(Number(state?.climbDistM))
    ? Math.max(60, Number(state.climbDistM))
    : (effectiveTier === 'c17' ? 260 : 210);
  const nominalRadiusM = Number.isFinite(Number(state?.turnRadiusM))
    ? Math.max(150, Number(state.turnRadiusM))
    : spec.egressTurnRadiusM;
  const minRadiusM = Math.min(nominalRadiusM, spec.minTurnRadiusM);
  const baseSweepDeg = Number.isFinite(Number(state?.sweepAngleDeg))
    ? clamp(Number(state.sweepAngleDeg), 90, 200)
    : (effectiveTier === 'c17' ? 168 : 172);
  const exitMarginM = Math.max(180, Number.isFinite(Number(state?.exitMarginM)) ? Number(state.exitMarginM) : 360);

  const traffic = countTurnSideTraffic(activeFlights, startX, startZ, startYawRad, effectiveTier);
  const requestedBias = Number(state?.turnSideBias || 0);
  const forceTurnSign = Number(state?.forceTurnSign) < 0 ? -1 : (Number(state?.forceTurnSign) > 0 ? 1 : 0);
  const safetyFloorM = 90;

  // 若贴近前边界，先行收缩爬升直飞段以给转弯圆弧留出战区内空间
  const aheadHit = computeRayBoundsExitDist(startX, startZ, dirX0, dirZ0, b);
  let climbDistM = nominalClimbDistM;
  if (aheadHit.distM < climbDistM + nominalRadiusM + safetyFloorM) {
    climbDistM = clamp(aheadHit.distM - minRadiusM - safetyFloorM, 60, nominalClimbDistM);
  }

  let turnStartX = startX + dirX0 * climbDistM;
  let turnStartZ = startZ + dirZ0 * climbDistM;

  const evalCandidate = (sign, radius, sweepDeg) => {
    const sweepRad = sweepDeg * DEG2RAD;
    return {
      turnSign: sign,
      radiusM: radius,
      sweepAngleDeg: sweepDeg,
      sweepAngleRad: sweepRad,
      ...evaluateTurnArcBoundaryMargin(turnStartX, turnStartZ, startYawRad, radius, sign, sweepRad, b),
    };
  };

  let leftCand = evalCandidate(-1, nominalRadiusM, baseSweepDeg);
  let rightCand = evalCandidate(1, nominalRadiusM, baseSweepDeg);

  let chosen = null;
  const leftSafe = leftCand.minMargin >= safetyFloorM;
  const rightSafe = rightCand.minMargin >= safetyFloorM;

  if (forceTurnSign !== 0) {
    const forcedCand = forceTurnSign < 0 ? leftCand : rightCand;
    if (forcedCand.minMargin >= safetyFloorM) {
      chosen = forcedCand;
    } else {
      let bestCand = forcedCand;
      for (const cFactor of [1.0, 0.65, 0.35]) {
        const testClimb = Math.max(55, nominalClimbDistM * cFactor);
        const tx = startX + dirX0 * testClimb;
        const tz = startZ + dirZ0 * testClimb;
        for (const rFactor of [1.0, 0.85, 0.72, 0.58]) {
          const testR = Math.max(minRadiusM, nominalRadiusM * rFactor);
          const arc = evaluateTurnArcBoundaryMargin(tx, tz, startYawRad, testR, forceTurnSign, baseSweepDeg * DEG2RAD, b);
          if (arc.minMargin > bestCand.minMargin) {
            climbDistM = testClimb;
            turnStartX = tx;
            turnStartZ = tz;
            bestCand = {
              turnSign: forceTurnSign,
              radiusM: testR,
              sweepAngleDeg: baseSweepDeg,
              sweepAngleRad: baseSweepDeg * DEG2RAD,
              ...arc,
            };
          }
          if (arc.minMargin >= safetyFloorM) break;
        }
        if (bestCand.minMargin >= safetyFloorM) break;
      }
      chosen = bestCand;
    }
  } else if (leftSafe && !rightSafe) {
    chosen = leftCand;
  } else if (rightSafe && !leftSafe) {
    chosen = rightCand;
  } else if (leftSafe && rightSafe) {
    if (Math.abs(traffic.leftScore - traffic.rightScore) >= 0.4) {
      chosen = traffic.leftScore < traffic.rightScore ? leftCand : rightCand;
    } else if (requestedBias < 0) {
      chosen = leftCand;
    } else if (requestedBias > 0) {
      chosen = rightCand;
    } else {
      chosen = leftCand.minMargin >= rightCand.minMargin ? leftCand : rightCand;
    }
  } else {
    // 两侧在标称半径下均紧邻边界：选择内边距更大的一侧并平滑收紧爬升段与转弯半径以尽可能留在 9km 战区内
    const bestSign = leftCand.minMargin >= rightCand.minMargin ? -1 : 1;
    let bestCand = bestSign < 0 ? leftCand : rightCand;
    for (const cFactor of [1.0, 0.65, 0.35]) {
      const testClimb = Math.max(55, nominalClimbDistM * cFactor);
      const tx = startX + dirX0 * testClimb;
      const tz = startZ + dirZ0 * testClimb;
      for (const rFactor of [1.0, 0.85, 0.72, 0.58]) {
        const testR = Math.max(minRadiusM, nominalRadiusM * rFactor);
        const arc = evaluateTurnArcBoundaryMargin(tx, tz, startYawRad, testR, bestSign, baseSweepDeg * DEG2RAD, b);
        if (arc.minMargin > bestCand.minMargin) {
          climbDistM = testClimb;
          turnStartX = tx;
          turnStartZ = tz;
          bestCand = {
            turnSign: bestSign,
            radiusM: testR,
            sweepAngleDeg: baseSweepDeg,
            sweepAngleRad: baseSweepDeg * DEG2RAD,
            ...arc,
          };
        }
        if (arc.minMargin >= safetyFloorM) break;
      }
      if (bestCand.minMargin >= safetyFloorM) break;
    }
    chosen = bestCand;
  }

  // 同侧已有并发交通时微调 6° 扫掠角形成离场扇形散开（强制指定转向侧时不偏移）
  const sameSideTraffic = chosen.turnSign < 0 ? traffic.leftScore : traffic.rightScore;
  if (forceTurnSign === 0 && sameSideTraffic >= 0.9 && !Number.isFinite(Number(state?.sweepAngleDeg))) {
    const nudgedSweepDeg = clamp(baseSweepDeg - 8, 135, 185);
    const nudged = evalCandidate(chosen.turnSign, chosen.radiusM, nudgedSweepDeg);
    if (nudged.minMargin >= Math.min(safetyFloorM, chosen.minMargin - 10)) {
      chosen = nudged;
    }
  }

  const climbDurationSec = climbDistM / Math.max(25, (startSpeedMps + turnSpeedMps) * 0.5);
  const turnArcLengthM = chosen.radiusM * chosen.sweepAngleRad;
  const turnDurationSec = turnArcLengthM / Math.max(30, (turnSpeedMps + egressSpeedMps) * 0.5);

  const intersection = computeEgressBoundaryIntersection(
    chosen.endX,
    chosen.endZ,
    chosen.endYaw,
    b,
    { exitMarginM, minExitDistM: Math.max(450, exitMarginM + 120) },
  );
  const exitDurationSec = intersection.exitDistM / Math.max(35, egressSpeedMps);
  const totalDurationSec = climbDurationSec + turnDurationSec + exitDurationSec;

  const climbEndAltM = startAltM + (effectiveTier === 'c17' ? 46 : 38);
  const turnEndAltM = startAltM + (effectiveTier === 'c17' ? 118 : 104);
  const exitAltM = turnEndAltM + 26;

  return Object.freeze({
    kind: 'banked_fixed_wing',
    tier: effectiveTier,
    modelSlug: spec.modelSlug,
    startX,
    startZ,
    startAltM,
    startYawRad,
    turnSign: chosen.turnSign,
    turnDirection: chosen.turnSign > 0 ? 'right' : 'left',
    climbDistM,
    climbDurationSec,
    turnStartX,
    turnStartZ,
    turnCenterX: chosen.centerX,
    turnCenterZ: chosen.centerZ,
    turnRadiusM: chosen.radiusM,
    sweepAngleDeg: chosen.sweepAngleDeg,
    sweepAngleRad: chosen.sweepAngleRad,
    turnArcLengthM,
    turnDurationSec,
    turnEndX: chosen.endX,
    turnEndZ: chosen.endZ,
    egressYawRad: chosen.endYaw,
    egressDirX: Math.sin(chosen.endYaw),
    egressDirZ: Math.cos(chosen.endYaw),
    startSpeedMps,
    turnSpeedMps,
    egressSpeedMps,
    maxBankDeg,
    maxBankRad: maxBankDeg * DEG2RAD,
    climbEndAltM,
    turnEndAltM,
    exitAltM,
    minArcBoundaryMarginM: roundTo(chosen.minMargin, 2),
    turnArcInsideBounds: chosen.minMargin >= -1e-3,
    exitEdge: intersection.edge,
    exitEdgeLabel: intersection.edgeLabel,
    boundaryDistM: intersection.boundaryDistM,
    boundaryX: intersection.boundaryX,
    boundaryZ: intersection.boundaryZ,
    exitMarginM: intersection.exitMarginM,
    exitDistM: intersection.exitDistM,
    exitX: intersection.exitX,
    exitZ: intersection.exitZ,
    exitDurationSec,
    totalDurationSec,
  });
}

/**
 * 纯规则：对 planBankedEgressTurn 生成的固定翼折返航线执行逐帧位置/姿态/阶段采样。
 */
export function sampleBankedEgressTurn(plan, egressTimeSec = 0) {
  const t = Math.max(0, Number(egressTimeSec) || 0);
  const t1 = Math.max(1e-4, plan.climbDurationSec);
  const t2 = Math.max(1e-4, plan.turnDurationSec);
  const t3 = Math.max(1e-4, plan.exitDurationSec);
  const totalT = plan.totalDurationSec;

  if (t < t1) {
    const u = clamp(t / t1, 0, 1);
    const accel = (plan.turnSpeedMps - plan.startSpeedMps) / t1;
    const dist = plan.startSpeedMps * t + 0.5 * accel * t * t;
    const speedMps = plan.startSpeedMps + accel * t;
    const x = plan.startX + Math.sin(plan.startYawRad) * dist;
    const z = plan.startZ + Math.cos(plan.startYawRad) * dist;
    const y = lerp(plan.startAltM, plan.climbEndAltM, smoothstep(0, 1, u));
    const pitchDeg = lerp(4, 11, smoothstep(0, 0.55, u)) - lerp(0, 3, smoothstep(0.65, 1, u));
    // 爬升末段提前轻微滚入 18% 坡度，衔接转弯弧线更自然
    const preRoll = smoothstep(0.72, 1.0, u) * 0.18;
    const bankRad = -plan.turnSign * plan.maxBankRad * preRoll;
    return {
      phase: 'egress_climb',
      phaseProgress: u,
      totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
      x,
      y,
      z,
      yaw: plan.startYawRad,
      pitchRad: pitchDeg * DEG2RAD,
      pitchDeg,
      bankRad,
      bankDeg: bankRad * RAD2DEG,
      speedMps,
      yawRateRad: 0,
      nacelleTiltDeg: 0,
      pastBoundary: false,
      completed: false,
    };
  }

  if (t < t1 + t2) {
    const tau = t - t1;
    const u = clamp(tau / t2, 0, 1);
    const accel = (plan.egressSpeedMps - plan.turnSpeedMps) / t2;
    const arcDist = plan.turnSpeedMps * tau + 0.5 * accel * tau * tau;
    const speedMps = plan.turnSpeedMps + accel * tau;
    const theta = clamp(arcDist / Math.max(1, plan.turnRadiusM), 0, plan.sweepAngleRad);
    const yaw = wrapAngleRad(plan.startYawRad - plan.turnSign * theta);
    const x = plan.turnCenterX + plan.turnSign * plan.turnRadiusM * Math.cos(yaw);
    const z = plan.turnCenterZ - plan.turnSign * plan.turnRadiusM * Math.sin(yaw);
    const y = lerp(plan.climbEndAltM, plan.turnEndAltM, smoothstep(0, 1, u));
    const rollIn = lerp(0.18, 1.0, smoothstep(0, 0.18, u));
    const rollOut = 1.0 - smoothstep(0.80, 1.0, u);
    const bankEnv = Math.min(rollIn, rollOut);
    const bankRad = -plan.turnSign * plan.maxBankRad * bankEnv;
    const pitchDeg = lerp(8, 5, smoothstep(0, 1, u));
    const yawRateRad = -plan.turnSign * (speedMps / Math.max(1, plan.turnRadiusM));
    return {
      phase: 'egress_turn',
      phaseProgress: u,
      totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
      x,
      y,
      z,
      yaw,
      pitchRad: pitchDeg * DEG2RAD,
      pitchDeg,
      bankRad,
      bankDeg: bankRad * RAD2DEG,
      speedMps,
      yawRateRad,
      nacelleTiltDeg: 0,
      pastBoundary: false,
      completed: false,
    };
  }

  const tau = Math.min(t - (t1 + t2), t3);
  const u = clamp(tau / t3, 0, 1);
  const dist = Math.min(plan.exitDistM, plan.egressSpeedMps * tau);
  const x = plan.turnEndX + plan.egressDirX * dist;
  const z = plan.turnEndZ + plan.egressDirZ * dist;
  const y = lerp(plan.turnEndAltM, plan.exitAltM, smoothstep(0, 0.65, u));
  const pitchDeg = lerp(4.5, 0.5, smoothstep(0, 0.6, u));
  return {
    phase: 'egress_exit',
    phaseProgress: u,
    totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
    x,
    y,
    z,
    yaw: plan.egressYawRad,
    pitchRad: pitchDeg * DEG2RAD,
    pitchDeg,
    bankRad: 0,
    bankDeg: 0,
    speedMps: plan.egressSpeedMps,
    yawRateRad: 0,
    nacelleTiltDeg: 0,
    pastBoundary: dist >= plan.boundaryDistM - 1e-3,
    completed: t >= totalT - 1e-4,
  };
}

/**
 * 纯规则：规划旋翼与倾转旋翼（V-22 / CH-53 / CH-47 / MH-47）投送完毕后的拉起甩尾折返航线（egress_climb → egress_turn → egress_exit）。
 * - 紧凑爬升拉起 + 敏捷小半径甩尾回转（64~135m），与固定翼宽幅压坡折返形成鲜明区分；
 * - V-22 附带短舱倾转角通道（90° 悬停 → 50° 过渡 → 0° 平飞脱离）；
 * - 复用固定翼底座 computeRotorTurnaroundExit / computeEgressBoundaryIntersection 计算折返目标航向与 9km 出界点，并执行边界内弧校验与左右分流。
 */
export function planRotorEgressTurn(
  state = {},
  bounds = DEFAULT_BATTLEFIELD_BOUNDS,
  activeFlights = [],
) {
  const b = resolveBounds(bounds);
  const scales = state?.scales || GLOBAL_BALANCE_SCALES;
  const rawSlugOrTier = state?.modelSlug || state?.tier || 'ch47';
  const normTier = normalizeDeliveryTier(rawSlugOrTier, 'ch47');
  const effectiveTier = (normTier === 'v22' || normTier === 'ch53' || normTier === 'ch47') ? normTier : 'ch47';
  const spec = deriveDeliveryTierSpec(
    Object.hasOwn(VARIANT_LOOKUP_UPPER, String(rawSlugOrTier).toUpperCase()) ? rawSlugOrTier : effectiveTier,
    { scales },
  );
  const isTiltrotor = effectiveTier === 'v22';

  const startX = Number.isFinite(Number(state?.x)) ? Number(state.x) : 0;
  const startZ = Number.isFinite(Number(state?.z)) ? Number(state.z) : 0;
  const startAltM = Number.isFinite(Number(state?.y ?? state?.altM)) ? Number(state.y ?? state.altM) : spec.hoverAltM;
  const startYawRad = resolveStateYaw(state);
  const dirX0 = Math.sin(startYawRad);
  const dirZ0 = Math.cos(startYawRad);

  const startSpeedMps = Math.max(0.4, Number.isFinite(Number(state?.speedMps))
    ? Number(state.speedMps)
    : (isTiltrotor ? 6 : 2));
  const egressSpeedMps = Math.max(startSpeedMps + 10, Number.isFinite(Number(state?.egressSpeedMps))
    ? Number(state.egressSpeedMps)
    : spec.egressSpeedMps);
  const turnSpeedMps = roundTo(
    isTiltrotor ? lerp(startSpeedMps, egressSpeedMps, 0.30) : lerp(startSpeedMps, egressSpeedMps, 0.28),
    2,
  );
  const maxBankDeg = clamp(Number.isFinite(Number(state?.maxBankDeg)) ? Number(state.maxBankDeg) : spec.maxBankDeg, 18, 42);
  const nominalClimbDistM = Number.isFinite(Number(state?.climbDistM))
    ? Math.max(14, Number(state.climbDistM))
    : (isTiltrotor ? 76 : (effectiveTier === 'ch53' ? 48 : 40));
  const nominalRadiusM = Number.isFinite(Number(state?.turnRadiusM))
    ? Math.max(36, Number(state.turnRadiusM))
    : spec.egressTurnRadiusM;
  const minRadiusM = Math.min(nominalRadiusM, spec.minTurnRadiusM);
  const exitMarginM = Math.max(160, Number.isFinite(Number(state?.exitMarginM)) ? Number(state.exitMarginM) : 300);

  const traffic = countTurnSideTraffic(activeFlights, startX, startZ, startYawRad, effectiveTier);
  const requestedBias = Number(state?.turnSideBias || 0);
  const forceTurnSign = Number(state?.forceTurnSign) < 0 ? -1 : (Number(state?.forceTurnSign) > 0 ? 1 : 0);
  const nacelleEgressRateScale = clamp(
    Number.isFinite(Number(state?.nacelleEgressRateScale)) ? Number(state.nacelleEgressRateScale) : 1.0,
    0.25,
    3.0,
  );
  const safetyFloorM = 60;

  // 先借助固定翼底座 computeRotorTurnaroundExit 确定折返基准航向（默认朝进场反方向折返）
  const turnaroundRef = computeRotorTurnaroundExit(startX, startZ, startYawRad, b, {
    preferredEdge: state?.preferredEdge || 'reverse',
    egressYawRad: state?.egressYawRad ?? null,
    yawOffsetRad: Number(state?.yawOffsetRad) || 0,
    exitMarginM,
  });

  // 根据期望离场航向推导左右两条合法正向扫掠角（若目标航向已几乎正对进场方向则保留极小平滑过渡）
  const signedDelta = wrapAngleRad(turnaroundRef.egressYawRad - startYawRad);
  const resolveSweepForSign = (sign) => {
    // 左转 sign=-1 时 yaw 增大 (+theta)，右转 sign=+1 时 yaw 减小 (-theta)
    if (Math.abs(signedDelta) < 8 * DEG2RAD) {
      return Math.max(12 * DEG2RAD, Math.abs(signedDelta));
    }
    let sweep = sign < 0 ? signedDelta : -signedDelta;
    if (sweep <= 1e-3) sweep += Math.PI * 2;
    // 对近乎 180° 的原向折返保持对称 180° 甩尾弧线
    if (Math.abs(Math.abs(signedDelta) - Math.PI) < 0.08) {
      sweep = Math.PI;
    }
    return clamp(sweep, 15 * DEG2RAD, 315 * DEG2RAD);
  };

  let climbDistM = nominalClimbDistM;
  const aheadHit = computeRayBoundsExitDist(startX, startZ, dirX0, dirZ0, b);
  if (aheadHit.distM < climbDistM + nominalRadiusM + safetyFloorM) {
    climbDistM = clamp(aheadHit.distM - minRadiusM - safetyFloorM, 14, nominalClimbDistM);
  }
  let turnStartX = startX + dirX0 * climbDistM;
  let turnStartZ = startZ + dirZ0 * climbDistM;

  const evalCand = (sign, radius, sweepRad) => ({
    turnSign: sign,
    radiusM: radius,
    sweepAngleRad: sweepRad,
    sweepAngleDeg: sweepRad * RAD2DEG,
    ...evaluateTurnArcBoundaryMargin(turnStartX, turnStartZ, startYawRad, radius, sign, sweepRad, b),
  });

  const leftSweep = resolveSweepForSign(-1);
  const rightSweep = resolveSweepForSign(1);
  const leftCand = evalCand(-1, nominalRadiusM, leftSweep);
  const rightCand = evalCand(1, nominalRadiusM, rightSweep);

  const leftSafe = leftCand.minMargin >= safetyFloorM;
  const rightSafe = rightCand.minMargin >= safetyFloorM;

  let chosen = null;
  if (forceTurnSign !== 0) {
    const forcedCand = forceTurnSign < 0 ? leftCand : rightCand;
    if (forcedCand.minMargin >= safetyFloorM) {
      chosen = forcedCand;
    } else {
      const baseSweep = forceTurnSign < 0 ? leftSweep : rightSweep;
      let bestCand = forcedCand;
      for (const cFactor of [1.0, 0.55]) {
        const testClimb = Math.max(12, nominalClimbDistM * cFactor);
        const tx = startX + dirX0 * testClimb;
        const tz = startZ + dirZ0 * testClimb;
        for (const rFactor of [1.0, 0.82, 0.68]) {
          const testR = Math.max(minRadiusM, nominalRadiusM * rFactor);
          const arc = evaluateTurnArcBoundaryMargin(tx, tz, startYawRad, testR, forceTurnSign, baseSweep, b);
          if (arc.minMargin > bestCand.minMargin) {
            climbDistM = testClimb;
            turnStartX = tx;
            turnStartZ = tz;
            bestCand = {
              turnSign: forceTurnSign,
              radiusM: testR,
              sweepAngleRad: baseSweep,
              sweepAngleDeg: baseSweep * RAD2DEG,
              ...arc,
            };
          }
          if (arc.minMargin >= safetyFloorM) break;
        }
        if (bestCand.minMargin >= safetyFloorM) break;
      }
      chosen = bestCand;
    }
  } else if (leftSafe && !rightSafe) {
    chosen = leftCand;
  } else if (rightSafe && !leftSafe) {
    chosen = rightCand;
  } else if (leftSafe && rightSafe) {
    // 若指定了非反向目标边导致一侧扫掠角明显更短（差距 > 35°），优先走短弧；否则按交通左右分流
    if (Math.abs(leftSweep - rightSweep) > 35 * DEG2RAD) {
      chosen = leftSweep <= rightSweep ? leftCand : rightCand;
    } else if (Math.abs(traffic.leftScore - traffic.rightScore) >= 0.4) {
      chosen = traffic.leftScore < traffic.rightScore ? leftCand : rightCand;
    } else if (requestedBias < 0) {
      chosen = leftCand;
    } else if (requestedBias > 0) {
      chosen = rightCand;
    } else {
      chosen = leftCand.minMargin >= rightCand.minMargin ? leftCand : rightCand;
    }
  } else {
    const bestSign = leftCand.minMargin >= rightCand.minMargin ? -1 : 1;
    const baseSweep = bestSign < 0 ? leftSweep : rightSweep;
    let bestCand = bestSign < 0 ? leftCand : rightCand;
    for (const cFactor of [1.0, 0.55]) {
      const testClimb = Math.max(12, nominalClimbDistM * cFactor);
      const tx = startX + dirX0 * testClimb;
      const tz = startZ + dirZ0 * testClimb;
      for (const rFactor of [1.0, 0.82, 0.68]) {
        const testR = Math.max(minRadiusM, nominalRadiusM * rFactor);
        const arc = evaluateTurnArcBoundaryMargin(tx, tz, startYawRad, testR, bestSign, baseSweep, b);
        if (arc.minMargin > bestCand.minMargin) {
          climbDistM = testClimb;
          turnStartX = tx;
          turnStartZ = tz;
          bestCand = {
            turnSign: bestSign,
            radiusM: testR,
            sweepAngleRad: baseSweep,
            sweepAngleDeg: baseSweep * RAD2DEG,
            ...arc,
          };
        }
        if (arc.minMargin >= safetyFloorM) break;
      }
      if (bestCand.minMargin >= safetyFloorM) break;
    }
    chosen = bestCand;
  }

  // 同侧已有旋翼交通时小幅偏移 8° 甩尾角错开返航走廊（强制指定转向侧时不偏移）
  const sameSideTraffic = chosen.turnSign < 0 ? traffic.leftScore : traffic.rightScore;
  if (forceTurnSign === 0 && sameSideTraffic >= 0.9 && !Number.isFinite(Number(state?.egressYawRad))) {
    const nudgedSweep = clamp(chosen.sweepAngleRad - 8 * DEG2RAD, 45 * DEG2RAD, 220 * DEG2RAD);
    const nudged = evalCand(chosen.turnSign, chosen.radiusM, nudgedSweep);
    if (nudged.minMargin >= Math.min(safetyFloorM, chosen.minMargin - 10)) {
      chosen = nudged;
    }
  }

  const climbDurationSec = climbDistM / Math.max(6, (startSpeedMps + turnSpeedMps) * 0.5);
  const turnArcLengthM = chosen.radiusM * chosen.sweepAngleRad;
  const turnDurationSec = turnArcLengthM / Math.max(14, (turnSpeedMps + egressSpeedMps) * 0.5);

  const intersection = computeEgressBoundaryIntersection(
    chosen.endX,
    chosen.endZ,
    chosen.endYaw,
    b,
    { exitMarginM, minExitDistM: Math.max(420, exitMarginM + 120) },
  );
  const exitDurationSec = intersection.exitDistM / Math.max(20, egressSpeedMps);
  const totalDurationSec = climbDurationSec + turnDurationSec + exitDurationSec;

  const climbEndAltM = Math.max(startAltM + (isTiltrotor ? 44 : 26), spec.approachAltM * 0.85);
  const turnEndAltM = Math.max(climbEndAltM + (isTiltrotor ? 28 : 16), spec.approachAltM + 14);
  const exitAltM = turnEndAltM + (isTiltrotor ? 18 : 10);

  return Object.freeze({
    kind: isTiltrotor ? 'tiltrotor_whip' : 'rotor_whip',
    tier: effectiveTier,
    modelSlug: spec.modelSlug,
    isTiltrotor,
    nacelleEgressRateScale,
    startX,
    startZ,
    startAltM,
    startYawRad,
    turnSign: chosen.turnSign,
    turnDirection: chosen.turnSign > 0 ? 'right' : 'left',
    preferredEdge: turnaroundRef.preferredEdge,
    climbDistM,
    climbDurationSec,
    turnStartX,
    turnStartZ,
    turnCenterX: chosen.centerX,
    turnCenterZ: chosen.centerZ,
    turnRadiusM: chosen.radiusM,
    sweepAngleDeg: chosen.sweepAngleDeg,
    sweepAngleRad: chosen.sweepAngleRad,
    turnArcLengthM,
    turnDurationSec,
    turnEndX: chosen.endX,
    turnEndZ: chosen.endZ,
    egressYawRad: chosen.endYaw,
    egressDirX: Math.sin(chosen.endYaw),
    egressDirZ: Math.cos(chosen.endYaw),
    startSpeedMps,
    turnSpeedMps,
    egressSpeedMps,
    maxBankDeg,
    maxBankRad: maxBankDeg * DEG2RAD,
    climbEndAltM,
    turnEndAltM,
    exitAltM,
    minArcBoundaryMarginM: roundTo(chosen.minMargin, 2),
    turnArcInsideBounds: chosen.minMargin >= -1e-3,
    exitEdge: intersection.edge,
    exitEdgeLabel: intersection.edgeLabel,
    boundaryDistM: intersection.boundaryDistM,
    boundaryX: intersection.boundaryX,
    boundaryZ: intersection.boundaryZ,
    exitMarginM: intersection.exitMarginM,
    exitDistM: intersection.exitDistM,
    exitX: intersection.exitX,
    exitZ: intersection.exitZ,
    exitDurationSec,
    totalDurationSec,
  });
}

/**
 * 纯规则：对 planRotorEgressTurn 生成的旋翼/鱼鹰甩尾折返航线执行逐帧位置/姿态/短舱倾转角采样。
 */
export function sampleRotorEgressTurn(plan, egressTimeSec = 0) {
  const t = Math.max(0, Number(egressTimeSec) || 0);
  const t1 = Math.max(1e-4, plan.climbDurationSec);
  const t2 = Math.max(1e-4, plan.turnDurationSec);
  const t3 = Math.max(1e-4, plan.exitDurationSec);
  const totalT = plan.totalDurationSec;
  const tiltRate = Number.isFinite(Number(plan.nacelleEgressRateScale)) ? Number(plan.nacelleEgressRateScale) : 1.0;

  if (t < t1) {
    const u = clamp(t / t1, 0, 1);
    const sCurve = smoothstep(0, 1, u);
    const dist = (plan.startSpeedMps * u + (plan.turnSpeedMps - plan.startSpeedMps) * (u * u * u * (1.0 - 0.5 * u))) * t1;
    const speedMps = lerp(plan.startSpeedMps, plan.turnSpeedMps, sCurve);
    const x = plan.startX + Math.sin(plan.startYawRad) * dist;
    const z = plan.startZ + Math.cos(plan.startYawRad) * dist;
    const y = lerp(plan.startAltM, plan.climbEndAltM, sCurve);
    // 旋翼离地柔和前倾压鼻提速，消除离开悬停瞬间抬头抽搐
    const pitchDeg = lerp(1.8, -9.5, smoothstep(0.12, 1.0, u));
    const preRoll = smoothstep(0.65, 1.0, u) * 0.22;
    const bankRad = -plan.turnSign * plan.maxBankRad * preRoll;
    const nacelleTiltDeg = plan.isTiltrotor ? lerp(90, 48, smoothstep(0, 1, clamp(u * tiltRate, 0, 1))) : 0;
    return {
      phase: 'egress_climb',
      phaseProgress: u,
      totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
      x,
      y,
      z,
      yaw: plan.startYawRad,
      pitchRad: pitchDeg * DEG2RAD,
      pitchDeg,
      bankRad,
      bankDeg: bankRad * RAD2DEG,
      speedMps,
      yawRateRad: 0,
      nacelleTiltDeg,
      pastBoundary: false,
      completed: false,
    };
  }

  if (t < t1 + t2) {
    const tau = t - t1;
    const u = clamp(tau / t2, 0, 1);
    const accel = (plan.egressSpeedMps - plan.turnSpeedMps) / t2;
    const arcDist = plan.turnSpeedMps * tau + 0.5 * accel * tau * tau;
    const speedMps = plan.turnSpeedMps + accel * tau;
    const theta = clamp(arcDist / Math.max(1, plan.turnRadiusM), 0, plan.sweepAngleRad);
    const yaw = wrapAngleRad(plan.startYawRad - plan.turnSign * theta);
    const x = plan.turnCenterX + plan.turnSign * plan.turnRadiusM * Math.cos(yaw);
    const z = plan.turnCenterZ - plan.turnSign * plan.turnRadiusM * Math.sin(yaw);
    const y = lerp(plan.climbEndAltM, plan.turnEndAltM, smoothstep(0, 1, u));
    const rollIn = lerp(0.22, 1.0, smoothstep(0, 0.16, u));
    const rollOut = 1.0 - smoothstep(0.78, 1.0, u);
    const bankEnv = Math.min(rollIn, rollOut);
    const bankRad = -plan.turnSign * plan.maxBankRad * bankEnv;
    const pitchDeg = plan.isTiltrotor
      ? lerp(-4, 2, smoothstep(0, 1, u))
      : lerp(-9, -11, smoothstep(0, 0.65, u)) + lerp(0, 4, smoothstep(0.7, 1, u));
    const yawRateRad = -plan.turnSign * (speedMps / Math.max(1, plan.turnRadiusM));
    const nacelleTiltDeg = plan.isTiltrotor ? lerp(48, 0, smoothstep(0, 0.85, clamp(u * tiltRate, 0, 1))) : 0;
    return {
      phase: 'egress_turn',
      phaseProgress: u,
      totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
      x,
      y,
      z,
      yaw,
      pitchRad: pitchDeg * DEG2RAD,
      pitchDeg,
      bankRad,
      bankDeg: bankRad * RAD2DEG,
      speedMps,
      yawRateRad,
      nacelleTiltDeg,
      pastBoundary: false,
      completed: false,
    };
  }

  const tau = Math.min(t - (t1 + t2), t3);
  const u = clamp(tau / t3, 0, 1);
  const dist = Math.min(plan.exitDistM, plan.egressSpeedMps * tau);
  const x = plan.turnEndX + plan.egressDirX * dist;
  const z = plan.turnEndZ + plan.egressDirZ * dist;
  const y = lerp(plan.turnEndAltM, plan.exitAltM, smoothstep(0, 0.5, u));
  const pitchDeg = plan.isTiltrotor ? 1.5 : -7.5;
  return {
    phase: 'egress_exit',
    phaseProgress: u,
    totalProgress: clamp(t / Math.max(1e-4, totalT), 0, 1),
    x,
    y,
    z,
    yaw: plan.egressYawRad,
    pitchRad: pitchDeg * DEG2RAD,
    pitchDeg,
    bankRad: 0,
    bankDeg: 0,
    speedMps: plan.egressSpeedMps,
    yawRateRad: 0,
    nacelleTiltDeg: 0,
    pastBoundary: dist >= plan.boundaryDistM - 1e-3,
    completed: t >= totalT - 1e-4,
  };
}

/**
 * 纯规则：统一离场折返规划分派入口（固定翼走压坡爬升折返，旋翼/鱼鹰走拉起甩尾折返）。
 */
export function planTransportEgressTurn(state = {}, bounds = DEFAULT_BATTLEFIELD_BOUNDS, activeFlights = []) {
  const tier = normalizeDeliveryTier(state?.tier || state?.modelSlug, 'c130');
  if (tier === 'c17' || tier === 'c130') {
    return planBankedEgressTurn(state, bounds, activeFlights);
  }
  return planRotorEgressTurn(state, bounds, activeFlights);
}

/**
 * 纯规则：统一离场折返逐帧采样分派入口。
 */
export function sampleTransportEgressTurn(plan, egressTimeSec = 0) {
  if (!plan) return null;
  if (plan.kind === 'banked_fixed_wing') {
    return sampleBankedEgressTurn(plan, egressTimeSec);
  }
  return sampleRotorEgressTurn(plan, egressTimeSec);
}

/**
 * 纯规则：按固定时间步长采样整条离场折返轨迹（供小地图航线预览、单测曲率校验与 9km 轨迹可视化共用）。
 */
export function sampleEgressPolyline(plan, stepSec = 0.25) {
  if (!plan) return [];
  const dt = Math.max(0.05, Number(stepSec) || 0.25);
  const totalT = Math.max(0.1, Number(plan.totalDurationSec) || 1);
  const out = [];
  for (let t = 0; t < totalT; t += dt) {
    out.push({ t: roundTo(t, 4), ...sampleTransportEgressTurn(plan, t) });
  }
  out.push({ t: totalT, ...sampleTransportEgressTurn(plan, totalT) });
  return out;
}
