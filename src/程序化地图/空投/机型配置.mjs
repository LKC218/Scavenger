/** 空投机型、运载矩阵与档位映射。航速和视野按全局倍率派生。 */
import {
  GLOBAL_BALANCE_SCALES,
  deriveUnitReconProfile,
} from '../数值基底与倍率规范.mjs';

/** 编组偏移和折返规划共用的角度转弧度系数。 */
export const DEG2RAD = Math.PI / 180;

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

/** 以投送方式的值为键，供编组与运单展示。 */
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

/** 按地面载具分类键查询显示名称。 */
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

/** 按大写型号标识查询机型配置，保留原始配置对象。 */
export const VARIANT_LOOKUP_UPPER = Object.freeze(
  Object.fromEntries(
    Object.values(AIRDROP_AIRCRAFT_VARIANTS).map(v => [v.slug.toUpperCase(), v]),
  ),
);

/** 统一规则输出的舍入精度，默认保留两位小数。 */
export function roundTo(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round((Number(value) || 0) * factor) / factor;
}

function resolveAirSpeedScale(scales = GLOBAL_BALANCE_SCALES) {
  const s = Number(scales?.airSpeedScale);
  return Number.isFinite(s) && s > 0 ? s : 1.0;
}

/** 将原始时速换算为米每秒，并应用全局空中速度倍率。 */
export function deriveSpeedMpsFromKmh(kmh, scales = GLOBAL_BALANCE_SCALES) {
  const raw = Math.max(0, Number(kmh) || 0);
  if (raw <= 0) return 0;
  return roundTo((raw / 3.6) * resolveAirSpeedScale(scales), 2);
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
