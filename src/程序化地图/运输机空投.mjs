/**
 * Scavenger 战区空运投送统一总控器（SCAV-73 / SCAV-75 / SCAV-103）：
 *
 * - 统一委托并重导出 `空投编组规则.mjs` 全部 5 档 / 8 款机型配额、5/10 并发门禁（1/2/2/3/3）、
 *   空域错层与压坡/甩尾折返规则，保持一期 `C-17 / C-130` 所有对外 API 100% 向后兼容；
 * - 接入 `空投信标渲染.mjs`（`AirdropBeaconVfxSystem`），彻底替代旧青环与战损黑烟，实现 DZ/LZ 彩色信号烟柱、
 *   ETA 进度弧、旋翼下洗吹散联动与触地平滑消隐；
 * - 接入 `载具动效控制.mjs`（`mountTransportRotorRig`），驱动 CH-53K/E、CH-47/MH-47G 纵列反桨及
 *   MV-22B/CV-22B 5 槽位倾转短舱（半倾转带载 → 后倾制动 → 悬停 → 平飞脱离）+ 防频闪模糊圆盘；
 * - 接入 `旋翼吊运渲染.mjs`（`RotorSlingDeliveryVfxSystem`），实装 CH-53 长索钟摆外挂与收索、
 *   CH-47 双钩紧凑外挂、MH-47G 贴地 1.75m 尾舱快卸与 V-22 倾转短索投放及贴地下洗尘环；
 * - 全部机型投送完成即刻释放并发名额，并执行固定翼压坡爬升左右分流折返与旋翼/鱼鹰拉起甩尾折返。
 */

import {
  DEFAULT_BATTLEFIELD_BOUNDS,
  computeNearestEdgeInbound,
  computeRayBoundsExitDist,
} from './固定翼底座.mjs';
import {
  AirdropParachuteVfxSystem,
  AIRDROP_WIND_DEFAULTS,
  resolveDropRigSpec,
  computeRetroBurnDuration,
  computeChuteDropDurationSec,
  getChuteMounting,
  sampleAirdropWind,
  clamp,
  lerp,
  smoothstep,
  LAPES_SLIDE_DEFAULTS,
} from './空投伞具与缓降渲染.mjs';
import {
  AirdropBeaconVfxSystem,
  BEACON_COLOR_PRESETS,
} from './空投信标渲染.mjs';
import { computeRotorAirspaceUsage, evaluateRotorAirspaceGate } from './空运三档与特种支援规则.mjs';
import {
  MAX_CONCURRENT_AIRDROP_FLIGHTS,
  MAX_TOTAL_AIRDROP_FLIGHTS,
  AIRDROP_DELIVERY_TIERS,
  AIRDROP_DELIVERY_TIER_ORDER,
  AIRDROP_DELIVERY_MODES,
  AIRDROP_TIER_CONCURRENCY_LIMITS,
  AIRDROP_AIRCRAFT_VARIANTS,
  GROUND_VEHICLE_CLASS_ORDER,
  AIRDROP_FREIGHT_BASE_COSTS,
  AIRDROP_FIXED_WING_CARGO_CAP_WEIGHT,
  TANDEM_HEAVY_LIFT_SPECS,
  LAPES_EXTRACTION_SPEC,
  AIRDROP_SORTIE_LOAD_MATRIX,
  normalizeDeliveryTier,
  isFlightOccupyingDeliverySlot,
  isFlightInAir,
  resolveAirdropPayloadQuota,
  evaluateAirdropCargoManifest,
  canAddToAirdropCargo,
  resolveDeliveryOptionsForVehicle,
  resolveDefaultDeliveryTier,
  resolveConcreteAircraftSlug,
  deriveSortieFreightCost,
  resolveSortieLoadSpec,
  planSortieDispatchOrder,
  planTandemFormationOffsets,
  packFixedWingCargoSorties,
  checkFleetConcurrencyGate,
  computeAirspaceStaggerSlot,
  planTransportEgressTurn,
  sampleTransportEgressTurn,
  resolveTransportVisionProfile,
} from './空投编组规则.mjs';
import { mountTransportRotorRig } from './载具动效控制.mjs';
import {
  RotorSlingDeliveryVfxSystem,
  SLING_PROFILE_SPECS,
  resolveSlingProfileSpec,
  stepSlingPendulum,
  computeDownwashGroundIntensity,
} from './旋翼吊运渲染.mjs';
import { SLING_LANDING_SLACK_SEC } from './吊具几何与柔性绳索.mjs';
import {
  writeRotorHookWorldPosition,
  resolveRotorKinematicsProfile,
  computeRotorInitialSpeed,
  computeRotorApproachKinematics,
  computeHoverMicroBob,
  resolveSlingHoverChoreography,
  resolveRampHoverChoreography,
  stepSlewLimitedValue,
  computeUnhookCollectiveBounce,
  computeMh47RampEjectionKinematics,
  computeTiltrotorConversionCorridor,
  computeTiltrotorEgressTilt,
} from './旋翼空运机动控制.mjs';
import { applyVehicleLiveryOverride, resolveVehicleLiveryForAirdrop, normalizeAirdropLiveryOverride } from '../程序化载具/载具涂装覆写.mjs';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export {
  MAX_CONCURRENT_AIRDROP_FLIGHTS,
  MAX_TOTAL_AIRDROP_FLIGHTS,
  AIRDROP_DELIVERY_TIERS,
  AIRDROP_DELIVERY_TIER_ORDER,
  AIRDROP_DELIVERY_MODES,
  AIRDROP_TIER_CONCURRENCY_LIMITS,
  AIRDROP_AIRCRAFT_VARIANTS,
  GROUND_VEHICLE_CLASS_ORDER,
  AIRDROP_FREIGHT_BASE_COSTS,
  AIRDROP_FIXED_WING_CARGO_CAP_WEIGHT,
  TANDEM_HEAVY_LIFT_SPECS,
  LAPES_EXTRACTION_SPEC,
  AIRDROP_SORTIE_LOAD_MATRIX,
  BEACON_COLOR_PRESETS,
  SLING_PROFILE_SPECS,
  LAPES_SLIDE_DEFAULTS,
  normalizeDeliveryTier,
  isFlightOccupyingDeliverySlot,
  isFlightInAir,
  resolveAirdropPayloadQuota,
  evaluateAirdropCargoManifest,
  canAddToAirdropCargo,
  resolveDeliveryOptionsForVehicle,
  resolveDefaultDeliveryTier,
  resolveConcreteAircraftSlug,
  deriveSortieFreightCost,
  resolveSortieLoadSpec,
  planSortieDispatchOrder,
  planTandemFormationOffsets,
  packFixedWingCargoSorties,
  checkFleetConcurrencyGate,
  computeAirspaceStaggerSlot,
  planTransportEgressTurn,
  sampleTransportEgressTurn,
  resolveTransportVisionProfile,
};

export const MIN_RELEASE_INTERVAL_SEC = 0.42;
export const AIRDROP_DROGUE_SEC = 0.32;
export const AIRDROP_DROGUE_FALL_MPS = 32.0;
export const AIRDROP_INFLATE_SEC = 0.94;
export const AIRDROP_DESCENT_SPEED_MPS = 24.0;
export const AIRDROP_TOUCHDOWN_FADE_SEC = 4.2;

const V22_CONVERT_DIST_M = 400;
const SLING_HOVER_DELIVER_SEC = 1.65;
const RAMP_ANCHOR_LEAD_M = 9.0;
const RAMP_DEPLOY_SEC = 0.45;
const RAMP_UNLOAD_END_SEC = 1.65;
const RAMP_CLOSE_SEC = 2.05;

const FROZEN_FLIGHT_STATES = Object.freeze({
  fixed_wing: new Set(['airdrop_approach', 'airdrop_egress']),
  rotorcraft: new Set(['rotor_approach', 'rotor_flare', 'rotor_hover_deliver', 'rotor_egress']),
  tiltrotor: new Set(['tiltrotor_cruise', 'tiltrotor_transition', 'tiltrotor_hover_deliver', 'tiltrotor_egress']),
});

const SLING_AIRDROP_MODES = new Set([
  AIRDROP_DELIVERY_MODES.LONG_SLING,
  AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING,
  AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING,
  AIRDROP_DELIVERY_MODES.LONG_SLING_TWIN,
  AIRDROP_DELIVERY_MODES.DUAL_HOOK_TWIN_SLING,
  AIRDROP_DELIVERY_MODES.TILTROTOR_HOVER,
]);

export const AIRDROP_ANIMATION_PROFILE_KEYS = Object.freeze(['c17', 'c130', 'v22', 'ch53', 'ch47', 'mh47']);

const BASE_SHARED_TUNING_FIELDS = {
  pitchDampRate: 4.2,
  rotorSpeedScale: 1.0,
  blurDiscVisible: true,
  blurDiscOpacity: 0.16,
  v22InboundTiltRate: 4.5,
  v22EgressTiltRate: 1.0,
  forceTurnSide: 'auto',
  retractSec: 0.7,
  hoverDeliverSec: 1.65,
  pendulumDamping: 1.20,
  pendulumDragGain: 0.0026,
  pendulumMaxPitchDeg: 0,
  pendulumMaxRollDeg: 0,
  rampAnchorLeadM: 0,
  rampDeploySec: 0.45,
  rampUnloadSec: 1.65,
  rampCloseSec: 2.05,
  rampPropwashGain: 1.15,
  downwashMaxAltM: 0,
  downwashGain: 0,
  downwashRadiusM: 0,
  hookSpacingHalfM: 0,
  slingLengthM: 0,
  leadDistM: 0,
  sweepAngleDeg: 180,
};

export const DEFAULT_AIRDROP_ANIMATION_TUNING = Object.freeze({
  profiles: Object.freeze({
    c17: Object.freeze({
      ...BASE_SHARED_TUNING_FIELDS,
      cruiseSpeedMps: 165,
      dropSpeedMps: 95,
      egressSpeedMps: 175,
      decelDistM: 700,
      approachAltM: 158,
      dropAltM: 95,
      leadDistM: 58,
      approachPitchDeg: 1.2,
      flarePitchDeg: 1.2,
      hoverPitchDeg: 1.2,
      pitchDampRate: 5.0,
      egressClimbDistM: 260,
      egressTurnRadiusM: 460,
      maxBankDeg: 28,
      sweepAngleDeg: 168,
    }),
    c130: Object.freeze({
      ...BASE_SHARED_TUNING_FIELDS,
      cruiseSpeedMps: 135,
      dropSpeedMps: 85,
      egressSpeedMps: 145,
      decelDistM: 600,
      approachAltM: 130,
      dropAltM: 80,
      leadDistM: 50,
      approachPitchDeg: 1.2,
      flarePitchDeg: 1.2,
      hoverPitchDeg: 1.2,
      pitchDampRate: 5.0,
      egressClimbDistM: 210,
      egressTurnRadiusM: 340,
      maxBankDeg: 34,
      sweepAngleDeg: 172,
    }),
    v22: Object.freeze({
      ...BASE_SHARED_TUNING_FIELDS,
      cruiseSpeedMps: 120,
      dropSpeedMps: 18,
      egressSpeedMps: 128,
      decelDistM: 480,
      approachAltM: 96,
      dropAltM: 14,
      leadDistM: 16,
      hoverDeliverSec: 1.95,
      approachPitchDeg: -3.5,
      flarePitchDeg: 6.2,
      hoverPitchDeg: 1.5,
      egressClimbDistM: 76,
      egressTurnRadiusM: 172,
      maxBankDeg: 34,
      slingLengthM: 7.2,
      retractSec: 0.55,
      pendulumDamping: 1.85,
      pendulumDragGain: 0.0014,
      pendulumMaxPitchDeg: 11,
      pendulumMaxRollDeg: 8,
      downwashMaxAltM: 46,
      downwashGain: 1.48,
      downwashRadiusM: 16.0,
    }),
    ch53: Object.freeze({
      ...BASE_SHARED_TUNING_FIELDS,
      cruiseSpeedMps: 75,
      dropSpeedMps: 12,
      egressSpeedMps: 82,
      decelDistM: 400,
      approachAltM: 66,
      dropAltM: 20,
      hoverDeliverSec: 2.40,
      approachPitchDeg: -10.0,
      flarePitchDeg: 13.5,
      hoverPitchDeg: 1.5,
      egressClimbDistM: 48,
      egressTurnRadiusM: 138,
      maxBankDeg: 28,
      slingLengthM: 13,
      retractSec: 0.78,
      pendulumDamping: 1.15,
      pendulumDragGain: 0.0026,
      pendulumMaxPitchDeg: 16,
      pendulumMaxRollDeg: 10,
      downwashMaxAltM: 46,
      downwashGain: 1.35,
      downwashRadiusM: 16.0,
    }),
    ch47: Object.freeze({
      ...BASE_SHARED_TUNING_FIELDS,
      cruiseSpeedMps: 70,
      dropSpeedMps: 11,
      egressSpeedMps: 78,
      decelDistM: 340,
      approachAltM: 46,
      dropAltM: 18,
      hoverDeliverSec: 2.15,
      approachPitchDeg: -10.0,
      flarePitchDeg: 13.5,
      hoverPitchDeg: 1.5,
      egressClimbDistM: 40,
      egressTurnRadiusM: 108,
      maxBankDeg: 32,
      slingLengthM: 10.5,
      hookSpacingHalfM: 2.0,
      retractSec: 0.68,
      pendulumDamping: 1.35,
      pendulumMaxPitchDeg: 14,
      pendulumMaxRollDeg: 9,
      downwashMaxAltM: 42,
      downwashGain: 1.20,
      downwashRadiusM: 14.5,
    }),
    mh47: Object.freeze({
      ...BASE_SHARED_TUNING_FIELDS,
      cruiseSpeedMps: 70,
      dropSpeedMps: 10,
      egressSpeedMps: 78,
      decelDistM: 320,
      approachAltM: 46,
      dropAltM: 1.75,
      approachPitchDeg: -10.0,
      flarePitchDeg: 13.5,
      hoverPitchDeg: 4.5,
      egressClimbDistM: 40,
      egressTurnRadiusM: 96,
      maxBankDeg: 34,
      hookSpacingHalfM: 2.0,
      retractSec: 0.65,
      pendulumMaxPitchDeg: 18,
      pendulumMaxRollDeg: 16,
      rampAnchorLeadM: 9.0,
      downwashMaxAltM: 40,
      downwashGain: 1.30,
      downwashRadiusM: 14.5,
    }),
  }),
  global: Object.freeze({
    canopyPalette: 'od',
    retroEnabled: true,
    windSpeedMps: AIRDROP_WIND_DEFAULTS.speedMps,
    windDirDeg: AIRDROP_WIND_DEFAULTS.dirDeg,
    windGustStrength: AIRDROP_WIND_DEFAULTS.gustStrength,
    windFlutterGain: AIRDROP_WIND_DEFAULTS.flutterGain,
    beaconPresetOverride: 'auto',
    airliftLiveryOverride: 'auto',
  }),
});

const TUNING_PROFILE_BOUNDS = Object.freeze({
  cruiseSpeedMps: [20, 260],
  dropSpeedMps: [4, 150],
  egressSpeedMps: [25, 280],
  decelDistM: [80, 1200],
  approachAltM: [12, 260],
  dropAltM: [1.0, 180],
  leadDistM: [0, 140],
  approachPitchDeg: [-24, 18],
  flarePitchDeg: [-10, 28],
  hoverPitchDeg: [-12, 16],
  pitchDampRate: [1.0, 14.0],
  rotorSpeedScale: [0.1, 2.5],
  blurDiscOpacity: [0, 0.8],
  v22InboundTiltRate: [1.0, 12.0],
  v22EgressTiltRate: [0.25, 3.0],
  egressClimbDistM: [12, 600],
  egressTurnRadiusM: [36, 900],
  maxBankDeg: [16, 45],
  sweepAngleDeg: [90, 200],
  slingLengthM: [0, 30],
  hookSpacingHalfM: [0, 6.0],
  retractSec: [0.15, 3.0],
  hoverDeliverSec: [0.35, 6.0],
  pendulumDamping: [0.2, 8.0],
  pendulumDragGain: [0, 0.02],
  pendulumMaxPitchDeg: [0, 45],
  pendulumMaxRollDeg: [0, 45],
  rampAnchorLeadM: [0, 18],
  rampDeploySec: [0.1, 2.0],
  rampUnloadSec: [0.4, 5.0],
  rampCloseSec: [0.6, 6.0],
  rampPropwashGain: [0, 2.5],
  downwashMaxAltM: [0, 90],
  downwashGain: [0, 2.5],
  downwashRadiusM: [0, 36],
});

const VALID_BEACON_OVERRIDES = new Set(['auto', 'dz_green', 'dz_violet', 'lz_orange', 'lz_amber']);

export function resolveProfileKeyForFlight(specOrSlug) {
  if (!specOrSlug) return 'c130';
  if (typeof specOrSlug === 'string') {
    const s = specOrSlug.trim().toLowerCase();
    if (s === 'mh47' || s.includes('mh47') || s.includes('mh-47') || s === 'specops_ramp') return 'mh47';
    return normalizeDeliveryTier(s, 'c130');
  }
  const slug = String(specOrSlug.modelSlug || specOrSlug.slug || '').toUpperCase();
  if (slug === 'US_MH47' || specOrSlug.deliveryMode === AIRDROP_DELIVERY_MODES.SPECOPS_RAMP) {
    return 'mh47';
  }
  return normalizeDeliveryTier(specOrSlug.tier || specOrSlug.tierId || slug, 'c130');
}

function cloneAirdropTuning(src = DEFAULT_AIRDROP_ANIMATION_TUNING) {
  const profiles = {};
  for (const key of AIRDROP_ANIMATION_PROFILE_KEYS) {
    profiles[key] = { ...(src.profiles?.[key] || DEFAULT_AIRDROP_ANIMATION_TUNING.profiles[key]) };
  }
  return {
    profiles,
    global: { ...(src.global || DEFAULT_AIRDROP_ANIMATION_TUNING.global) },
  };
}

function wrapAngleRad(rad) {
  let a = (Number(rad) || 0) % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerpAngleRad(cur, target, alpha) {
  return wrapAngleRad(cur + wrapAngleRad(target - cur) * clamp(alpha, 0, 1));
}

function safeFinite(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 纯规则：计算一字排布走廊的沿航向等距偏移数组（居中对称，供 2D 标绘、快投锚点与多车批投共用）。
 */
export function computeCorridorDropOffsets(count = 1, spacingM = 24) {
  const n = Math.max(1, Math.min(4, Math.floor(Number(count) || 1)));
  const s = Math.max(10, Number(spacingM) || 24);
  const out = [];
  const half = (n - 1) * 0.5;
  for (let i = 0; i < n; i += 1) {
    out.push((i - half) * s);
  }
  return out;
}

/**
 * 纯规则：依据地面载具分类与图标类型匹配运输机投送编组规格（兼容既有接口，同源委托至 resolveAirdropPayloadQuota）。
 */
export function resolveTransportAircraftSpec(params = {}, preferredTier = null, options = {}) {
  return resolveAirdropPayloadQuota(params, preferredTier, options);
}

function resolveBeaconPresetForFlight(spec, staggerSlot = 0, explicitPreset = null) {
  if (explicitPreset && typeof explicitPreset === 'string' && explicitPreset.trim()) {
    return explicitPreset.trim();
  }
  if (spec.tier === 'c17') return 'dz_green';
  if (spec.tier === 'c130') return (staggerSlot % 2 === 1) ? 'dz_violet' : 'dz_green';
  if (spec.modelSlug === 'US_MH47') return 'lz_amber';
  if (spec.modelSlug === 'US_MV-22_b') return 'lz_amber';
  return 'lz_orange';
}

function makeFallbackTransportMesh(THREE, spec) {
  const g = new THREE.Group();
  g.name = `fallback_${spec.modelSlug}`;
  g.rotation.order = 'YXZ';

  const hullMat = new THREE.MeshStandardMaterial({
    color: spec.tier === 'c17' ? 0x5d6770 : (spec.modelSlug === 'US_MH47' ? 0x3b413d : 0x5c665b),
    roughness: 0.72,
    metalness: 0.18,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x30363c,
    roughness: 0.80,
    metalness: 0.25,
  });

  if (spec.aircraftClass === 'fixed_wing') {
    const isHeavy = spec.tier === 'c17';
    const bodyLen = isHeavy ? 34 : 26;
    const wingSpan = isHeavy ? 38 : 30;
    const fuse = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.6, bodyLen), hullMat);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(wingSpan, 0.55, 4.8), hullMat);
    wing.position.set(0, 1.35, 1.5);
    const hTail = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.45, 2.8), hullMat);
    hTail.position.set(0, 6.2, -bodyLen * 0.46);
    const vTail = new THREE.Mesh(new THREE.BoxGeometry(0.65, 5.2, 3.8), trimMat);
    vTail.position.set(0, 3.8, -bodyLen * 0.44);
    g.add(fuse, wing, hTail, vTail);
    for (const sign of [-1, 1]) {
      for (const frac of [0.28, 0.54]) {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.52, 3.4, 8), trimMat);
        pod.rotation.x = Math.PI * 0.5;
        pod.position.set(sign * wingSpan * 0.5 * frac, 0.65, 3.0);
        g.add(pod);
      }
    }
    return g;
  }

  if (spec.aircraftClass === 'tiltrotor') {
    const fuse = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.7, 16.5), hullMat);
    fuse.position.set(0, 2.2, 0);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(13.8, 0.45, 2.6), hullMat);
    wing.position.set(0, 3.6, 0.4);
    const hTail = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.35, 1.6), hullMat);
    hTail.position.set(0, 3.1, -7.2);
    g.add(fuse, wing, hTail);
    for (const sign of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.52, 2.8, 8), trimMat);
      pod.rotation.x = Math.PI * 0.5;
      pod.position.set(sign * 6.4, 3.7, 0.4);
      g.add(pod);
    }
    return g;
  }

  // CH-53 / CH-47 / MH-47 旋翼兜底模型
  const isTandem = spec.tier === 'ch47';
  const fuse = new THREE.Mesh(new THREE.BoxGeometry(2.9, 3.0, isTandem ? 16.2 : 19.5), hullMat);
  fuse.position.set(0, 2.2, 0);
  g.add(fuse);
  if (isTandem) {
    const fTower = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 1.5, 8), trimMat);
    fTower.position.set(0, 4.1, 5.2);
    const aTower = new THREE.Mesh(new THREE.CylinderGeometry(0.50, 0.65, 2.4, 8), trimMat);
    aTower.position.set(0, 4.5, -6.2);
    g.add(fTower, aTower);
  } else {
    const mHub = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 1.2, 8), trimMat);
    mHub.position.set(0, 4.3, 0.5);
    const boom = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.0, 8.2), hullMat);
    boom.position.set(0, 3.4, -10.5);
    g.add(mHub, boom);
  }
  return g;
}

function makeDefaultChuteStates(rigSpec) {
  const count = rigSpec?.chuteCount || 2;
  const delays = rigSpec?.disreefDelays || (count === 3 ? [0.30, 0.40, 0.49] : [0.34, 0.45]);
  const freqs = [2.65, 3.25, 3.85];
  const phases = [0.00, 2.15, 4.35];
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push({
      reef: 1.0,
      inflate: 0.22,
      disreefDelay: delays[i] ?? 0.40,
      disreefDone: false,
      breathFreq: freqs[i] ?? 3.1,
      breathPhase: phases[i] ?? (i * 2.15),
      tiltX: 0,
      tiltZ: 0,
      tiltVx: 0,
      tiltVz: 0,
    });
  }
  return out;
}

/**
 * 9km 战场多机型战区空运投送总控器。
 */
export class TransportAirdropController {
  constructor({
    THREE = null,
    root = null,
    support = null,
    vfxEngine = null,
    loadVehicleTemplate = null,
    getBounds = null,
    onPayloadRelease = null,
    onPayloadTouchdown = null,
    onTouchdownSfx = null,
    onAirdropEvent = null,
    getUnitWorldPos = null,
    linearOutput = false,
    sunDir = null,
    palette = 'od',
    retroEnabled = true,
    windConfig = null,
  } = {}) {
    this.THREE = THREE || null;
    this.root = root || null;
    this.support = support || null;
    this.vfxEngine = vfxEngine || null;
    this.loadVehicleTemplate = typeof loadVehicleTemplate === 'function' ? loadVehicleTemplate : null;
    this.getBounds = typeof getBounds === 'function' ? getBounds : null;
    this.onPayloadRelease = typeof onPayloadRelease === 'function' ? onPayloadRelease : null;
    this.onPayloadTouchdown = typeof onPayloadTouchdown === 'function' ? onPayloadTouchdown : null;
    this.onTouchdownSfx = typeof onTouchdownSfx === 'function' ? onTouchdownSfx : null;
    this.onAirdropEvent = typeof onAirdropEvent === 'function' ? onAirdropEvent : null;
    this.getUnitWorldPos = typeof getUnitWorldPos === 'function' ? getUnitWorldPos : null;

    this._windConfig = { ...AIRDROP_WIND_DEFAULTS, ...(windConfig || {}) };
    this._retroEnabled = retroEnabled !== false;
    this._palette = palette === 'desert' ? 'desert' : 'od';
    this._animationTuning = cloneAirdropTuning(DEFAULT_AIRDROP_ANIMATION_TUNING);
    this._animationTuning.global.canopyPalette = this._palette;
    this._animationTuning.global.retroEnabled = this._retroEnabled;
    this._animationTuning.global.windSpeedMps = this._windConfig.speedMps;
    this._animationTuning.global.windDirDeg = this._windConfig.dirDeg;
    this._animationTuning.global.windGustStrength = this._windConfig.gustStrength;
    this._animationTuning.global.windFlutterGain = this._windConfig.flutterGain;

    this.parachuteVfx = (this.THREE && this.root)
      ? new AirdropParachuteVfxSystem({
        THREE: this.THREE,
        root: this.root,
        support: this.support,
        linearOutput,
        sunDir,
        palette: this._palette,
        retroEnabled: this._retroEnabled,
        windConfig: this._windConfig,
        getUnitWorldPos: this.getUnitWorldPos,
      })
      : null;

    this._sanitizeParachuteCanopyNormals();

    this.beaconVfx = new AirdropBeaconVfxSystem({
      THREE: this.THREE,
      root: this.root,
      support: this.support,
      linearOutput,
      sunDir,
      windConfig: this._windConfig,
      sharedAtlasSource: this.vfxEngine,
    });

    this.rotorSlingVfx = new RotorSlingDeliveryVfxSystem({
      THREE: this.THREE,
      root: this.root,
      support: this.support,
      linearOutput,
      sunDir,
      windConfig: this._windConfig,
    });

    this._seq = 0;
    this._tierVariantSeq = { c17: 0, c130: 0, v22: 0, ch53: 0, ch47: 0 };
    this._templateCache = new Map();
    this._activeFlights = [];
    this._activeDrops = [];
    this._fogUnitsScratch = [];
    this._downwashSourcesScratch = [];
    this._hookWorldTmp = new Float32Array(3);
    this._hookWorldAftTmp = new Float32Array(3);
    this._hookWorldLeftTmp = new Float32Array(3);
    this._hookWorldRightTmp = new Float32Array(3);
    this._hookRefTmp = new Float32Array(3);
    this._slingPatchTmp = {};
    this._slingCargoTmp = {};
    this._stats = {
      totalScheduled: 0,
      totalMerged: 0,
      totalCompleted: 0,
      totalRejectedBusy: 0,
    };
  }

  /**
   * 归正伞盖穹顶零法线（(0,0,0) -> (0,1,0)），防止顶点着色器 normalize(normal) 产生 NaN 污染 540p BloomPass 全屏黑帧。
   */
  _sanitizeParachuteCanopyNormals() {
    const pv = this.parachuteVfx;
    if (!pv) return;
    const geos = [...Object.values(pv._canopyStaticGeoMap || {}), pv._drogueGeo];
    for (const geo of geos) {
      const na = geo?.attributes?.normal;
      if (!na) continue;
      let dirty = false;
      for (let i = 0; i < na.count; i += 1) {
        const nx = na.getX(i);
        const ny = na.getY(i);
        const nz = na.getZ(i);
        const len2 = nx * nx + ny * ny + nz * nz;
        if (!Number.isFinite(len2) || len2 < 1e-8) {
          na.setXYZ(i, 0, 1, 0);
          dirty = true;
        }
      }
      if (dirty) na.needsUpdate = true;
    }
    const tpls = [...Object.values(pv._canopyTplMap || {}), pv._drogueTplData];
    for (const tpl of tpls) {
      const norm = tpl?.norm;
      if (!norm || typeof norm.length !== 'number') continue;
      for (let i = 0; i + 2 < norm.length; i += 3) {
        const nx = norm[i];
        const ny = norm[i + 1];
        const nz = norm[i + 2];
        const len2 = nx * nx + ny * ny + nz * nz;
        if (!Number.isFinite(len2) || len2 < 1e-8) {
          norm[i] = 0;
          norm[i + 1] = 1;
          norm[i + 2] = 0;
        }
      }
    }
  }

  setLinearOutput(flag) {
    this.parachuteVfx?.setLinearOutput?.(flag);
    this.beaconVfx?.setLinearOutput?.(flag);
    this.rotorSlingVfx?.setLinearOutput?.(flag);
  }

  setSunDirection(dir) {
    this.parachuteVfx?.setSunDirection?.(dir);
    this.beaconVfx?.setSunDirection?.(dir);
    this.rotorSlingVfx?.setSunDirection?.(dir);
  }

  setWindConfig(patch = {}) {
    if (patch && typeof patch === 'object') {
      if (Number.isFinite(Number(patch.speedMps))) this._windConfig.speedMps = clamp(Number(patch.speedMps), 0, 20);
      if (Number.isFinite(Number(patch.dirDeg))) this._windConfig.dirDeg = Number(patch.dirDeg);
      if (Number.isFinite(Number(patch.gustStrength))) this._windConfig.gustStrength = clamp(Number(patch.gustStrength), 0, 1.5);
      if (Number.isFinite(Number(patch.flutterGain))) this._windConfig.flutterGain = clamp(Number(patch.flutterGain), 0, 2.0);
    }
    this._animationTuning.global.windSpeedMps = this._windConfig.speedMps;
    this._animationTuning.global.windDirDeg = this._windConfig.dirDeg;
    this._animationTuning.global.windGustStrength = this._windConfig.gustStrength;
    this._animationTuning.global.windFlutterGain = this._windConfig.flutterGain;
    this.parachuteVfx?.setWindConfig?.(this._windConfig);
    this.rotorSlingVfx?.setWindConfig?.(this._windConfig);
    return { ...this._windConfig };
  }

  getWindConfig() {
    return { ...this._windConfig };
  }

  setCanopyPalette(palette = 'od') {
    this._palette = palette === 'desert' ? 'desert' : 'od';
    this._animationTuning.global.canopyPalette = this._palette;
    this.parachuteVfx?.setCanopyPalette?.(this._palette);
    return this._palette;
  }

  setRetroRocketsEnabled(flag) {
    this._retroEnabled = Boolean(flag);
    this._animationTuning.global.retroEnabled = this._retroEnabled;
    this.parachuteVfx?.setRetroRocketsEnabled?.(this._retroEnabled);
    return this._retroEnabled;
  }

  _getProfileTuning(profileKey = 'c130') {
    const key = AIRDROP_ANIMATION_PROFILE_KEYS.includes(profileKey)
      ? profileKey
      : resolveProfileKeyForFlight(profileKey);
    return this._animationTuning.profiles[key] || this._animationTuning.profiles.c130;
  }

  _applyProfilePatch(profileKey, patch = {}) {
    if (!patch || typeof patch !== 'object') return;
    const key = AIRDROP_ANIMATION_PROFILE_KEYS.includes(profileKey)
      ? profileKey
      : resolveProfileKeyForFlight(profileKey);
    const dst = this._animationTuning.profiles[key];
    if (!dst) return;
    for (const [k, bounds] of Object.entries(TUNING_PROFILE_BOUNDS)) {
      if (Object.hasOwn(patch, k) && Number.isFinite(Number(patch[k]))) {
        dst[k] = clamp(Number(patch[k]), bounds[0], bounds[1]);
      }
    }
    if (typeof patch.blurDiscVisible === 'boolean') {
      dst.blurDiscVisible = patch.blurDiscVisible;
    }
    if (typeof patch.forceTurnSide === 'string') {
      const s = patch.forceTurnSide.trim().toLowerCase();
      dst.forceTurnSide = (s === 'left' || s === 'right') ? s : 'auto';
    }
  }

  getAnimationTuning(profileKey = null) {
    if (profileKey) {
      const pt = this._getProfileTuning(profileKey);
      return { ...pt };
    }
    return cloneAirdropTuning(this._animationTuning);
  }

  setAnimationTuning(patch = {}) {
    if (!patch || typeof patch !== 'object') return this.getAnimationTuning();
    if (typeof patch.profileKey === 'string' && patch.patch && typeof patch.patch === 'object') {
      this._applyProfilePatch(patch.profileKey, patch.patch);
    }
    if (patch.profiles && typeof patch.profiles === 'object') {
      for (const key of AIRDROP_ANIMATION_PROFILE_KEYS) {
        if (patch.profiles[key]) {
          this._applyProfilePatch(key, patch.profiles[key]);
        }
      }
    }
    if (patch.global && typeof patch.global === 'object') {
      const g = patch.global;
      if (typeof g.canopyPalette === 'string') this.setCanopyPalette(g.canopyPalette);
      if (typeof g.retroEnabled === 'boolean') this.setRetroRocketsEnabled(g.retroEnabled);
      const windPatch = {};
      if (Number.isFinite(Number(g.windSpeedMps))) windPatch.speedMps = Number(g.windSpeedMps);
      if (Number.isFinite(Number(g.windDirDeg))) windPatch.dirDeg = Number(g.windDirDeg);
      if (Number.isFinite(Number(g.windGustStrength))) windPatch.gustStrength = Number(g.windGustStrength);
      if (Number.isFinite(Number(g.windFlutterGain))) windPatch.flutterGain = Number(g.windFlutterGain);
      if (Object.keys(windPatch).length > 0) this.setWindConfig(windPatch);
      if (typeof g.beaconPresetOverride === 'string') {
        const bKey = g.beaconPresetOverride.trim();
        this._animationTuning.global.beaconPresetOverride = VALID_BEACON_OVERRIDES.has(bKey) ? bKey : 'auto';
      }
      if (typeof g.airliftLiveryOverride === 'string') this._animationTuning.global.airliftLiveryOverride = normalizeAirdropLiveryOverride(g.airliftLiveryOverride);
    }

    // 即时同步已派出在途航班的可实时调节参数
    for (let i = 0; i < this._activeFlights.length; i += 1) {
      const fl = this._activeFlights[i];
      if (!fl || fl.disposed) continue;
      const pt = this._getProfileTuning(fl.profileKey || resolveProfileKeyForFlight(fl.spec));
      const defPt = DEFAULT_AIRDROP_ANIMATION_TUNING.profiles[fl.profileKey || 'c130'];
      if (fl.spec && fl.baseSpec) {
        fl.spec.cruiseSpeedMps = Math.abs(pt.cruiseSpeedMps - defPt.cruiseSpeedMps) > 1e-4 ? pt.cruiseSpeedMps : fl.baseSpec.cruiseSpeedMps;
        fl.spec.dropSpeedMps = Math.abs(pt.dropSpeedMps - defPt.dropSpeedMps) > 1e-4 ? pt.dropSpeedMps : fl.baseSpec.dropSpeedMps;
        fl.spec.egressSpeedMps = Math.abs(pt.egressSpeedMps - defPt.egressSpeedMps) > 1e-4 ? pt.egressSpeedMps : fl.baseSpec.egressSpeedMps;
        fl.spec.decelDistM = Math.abs(pt.decelDistM - defPt.decelDistM) > 1e-4 ? pt.decelDistM : fl.baseSpec.decelDistM;
        fl.spec.approachAltM = Math.abs(pt.approachAltM - defPt.approachAltM) > 1e-4 ? pt.approachAltM : fl.baseSpec.approachAltM;
        if (Math.abs(pt.dropAltM - defPt.dropAltM) > 1e-4) {
          fl.spec.dropAltM = pt.dropAltM;
          fl.spec.hoverAltM = pt.dropAltM;
        } else {
          fl.spec.dropAltM = fl.baseSpec.dropAltM;
          fl.spec.hoverAltM = fl.baseSpec.hoverAltM;
        }
        fl.spec.leadDistM = Math.abs(pt.leadDistM - defPt.leadDistM) > 1e-4 ? pt.leadDistM : fl.baseSpec.leadDistM;
        fl.spec.slingLengthM = Math.abs(pt.slingLengthM - defPt.slingLengthM) > 1e-4 ? pt.slingLengthM : fl.baseSpec.slingLengthM;
      }
      fl.approachAltM = (fl.spec?.approachAltM ?? pt.approachAltM) + (fl.tierRank * (AIRDROP_DELIVERY_TIERS[fl.tier]?.altRankStepM || 10));
      if (fl.rotorRig) {
        fl.rotorRig.setBlurDiscVisible?.(pt.blurDiscVisible);
        fl.rotorRig.setBlurDiscOpacity?.(pt.blurDiscOpacity);
        if (fl.rotorRig.root && this.THREE) applyVehicleLiveryOverride(fl.rotorRig.root, { slug: fl.modelSlug, liveryId: resolveVehicleLiveryForAirdrop(fl.modelSlug, this._animationTuning.global.airliftLiveryOverride), THREE: this.THREE });
      }
      for (const d of (fl.drops || [])) {
        if (!d?.slingId) continue;
        const slot = this.rotorSlingVfx?._slingById?.get?.(d.slingId);
        if (slot) {
          slot.retractDurationSec = pt.retractSec;
          if (!d.released && !fl.tandemRole && d.phase !== 'hover_deliver' && pt.slingLengthM > 0) {
            slot.cableLengthM = pt.slingLengthM;
          }
        }
      }
    }
    return this.getAnimationTuning();
  }

  resetAnimationTuning(profileKey = null) {
    if (profileKey) {
      const key = AIRDROP_ANIMATION_PROFILE_KEYS.includes(profileKey)
        ? profileKey
        : resolveProfileKeyForFlight(profileKey);
      this._animationTuning.profiles[key] = { ...DEFAULT_AIRDROP_ANIMATION_TUNING.profiles[key] };
      this.setAnimationTuning({});
      return this.getAnimationTuning(key);
    }
    this._animationTuning = cloneAirdropTuning(DEFAULT_AIRDROP_ANIMATION_TUNING);
    this.setCanopyPalette(DEFAULT_AIRDROP_ANIMATION_TUNING.global.canopyPalette);
    this.setRetroRocketsEnabled(DEFAULT_AIRDROP_ANIMATION_TUNING.global.retroEnabled);
    this.setWindConfig({ speedMps: DEFAULT_AIRDROP_ANIMATION_TUNING.global.windSpeedMps, dirDeg: DEFAULT_AIRDROP_ANIMATION_TUNING.global.windDirDeg, gustStrength: DEFAULT_AIRDROP_ANIMATION_TUNING.global.windGustStrength, flutterGain: DEFAULT_AIRDROP_ANIMATION_TUNING.global.windFlutterGain });
    return this.setAnimationTuning({});
  }

  getAnimationTuningDiff() {
    const profilesDiff = {};
    let changedCount = 0;
    for (const key of AIRDROP_ANIMATION_PROFILE_KEYS) {
      const cur = this._animationTuning.profiles[key];
      const def = DEFAULT_AIRDROP_ANIMATION_TUNING.profiles[key];
      const delta = {};
      for (const [field, defVal] of Object.entries(def)) {
        const curVal = cur[field];
        if (typeof defVal === 'number') {
          if (Math.abs(Number(curVal) - defVal) > 1e-4) {
            delta[field] = Number(Number(curVal).toFixed(4));
            changedCount += 1;
          }
        } else if (curVal !== defVal) {
          delta[field] = curVal;
          changedCount += 1;
        }
      }
      if (Object.keys(delta).length > 0) {
        profilesDiff[key] = delta;
      }
    }
    const globalDiff = {};
    const curG = this._animationTuning.global;
    const defG = DEFAULT_AIRDROP_ANIMATION_TUNING.global;
    for (const [field, defVal] of Object.entries(defG)) {
      const curVal = curG[field];
      if (typeof defVal === 'number') {
        if (Math.abs(Number(curVal) - defVal) > 1e-4) {
          globalDiff[field] = Number(Number(curVal).toFixed(4));
          changedCount += 1;
        }
      } else if (curVal !== defVal) {
        globalDiff[field] = curVal;
        changedCount += 1;
      }
    }
    return {
      version: 'airdrop-tuning-v1',
      changedCount,
      profiles: profilesDiff,
      global: globalDiff,
    };
  }

  clearAllFlights() {
    for (const d of this._activeDrops) this.onAirdropEvent?.('cancelled', d.spec, d.targetPos, { flightId: d.flightId, dropId: d.dropId });
    for (const fl of this._activeFlights) {
      // 已交付的载荷不再出现在活动列表中，信标可能仍在淡出。
      for (const d of fl.drops) if (d.phase === 'done') this._disposeDropVisuals(d);
      this._disposeFlight(fl);
    }
    this._activeFlights.length = 0;
    for (const d of this._activeDrops) this._disposeDropVisuals(d);
    this._activeDrops.length = 0;
    this._downwashSourcesScratch.length = 0;
    this._fogUnitsScratch.length = 0;
    this.rotorSlingVfx?.clear();
    this.beaconVfx?.update(0);
    return true;
  }

  getFlightTelemetryList() {
    const out = [];
    for (let i = 0; i < this._activeFlights.length; i += 1) {
      const fl = this._activeFlights[i];
      if (!fl || fl.disposed) continue;
      const gy = this._groundYAt(fl.pos.x, fl.pos.z);
      const aglM = Math.max(0, fl.pos.y - gy);
      const host = fl.tandemRole === 'right' && fl.tandemPartnerRef ? fl.tandemPartnerRef : fl;
      const activeDrop = host.drops[host.deliverDropIndex] || host.drops.find(d => d && !d.released) || host.drops[0] || null;
      const slot = activeDrop?.slingId ? this.rotorSlingVfx?._slingById?.get?.(activeDrop.slingId) : null;
      out.push({
        flightId: fl.flightId,
        profileKey: fl.profileKey || resolveProfileKeyForFlight(fl.spec),
        tier: fl.tier,
        modelSlug: fl.modelSlug,
        label: fl.spec?.label || fl.modelSlug,
        aircraftClass: fl.aircraftClass,
        deliveryMode: fl.deliveryMode,
        tandemRole: fl.tandemRole || null,
        tandemLeaderId: fl.tandemLeaderId || null,
        tandemPartnerId: (fl.tandemPartnerRef && !fl.tandemPartnerRef.disposed) ? fl.tandemPartnerRef.flightId : null,
        phase: fl.phase,
        flightPhase: fl.flightPhase,
        hoverSubPhase: fl.hoverSubPhase || null,
        isEgressing: Boolean(fl.isEgressing),
        remainSec: activeDrop ? Number(this._computeDropRemainSec(activeDrop).toFixed(1)) : 0,
        speedMps: Number(safeFinite(fl.speedMps, 0).toFixed(2)),
        altitudeM: Number(safeFinite(fl.pos.y, 0).toFixed(2)),
        aglM: Number(aglM.toFixed(2)),
        pitchDeg: Number(safeFinite(fl.pitchDeg, 0).toFixed(2)),
        rollDeg: Number(safeFinite(fl.rollDeg, 0).toFixed(2)),
        tiltDeg: Number(safeFinite(fl.tiltDeg, 0).toFixed(1)),
        downwashIntensity: Number(safeFinite(fl.downwashIntensity, 0).toFixed(3)),
        rampOpen01: Number(safeFinite(fl.rampOpen01, 0).toFixed(3)),
        slingPendulumPitchDeg: Number(((slot?.pendulum?.anglePitch || 0) * RAD2DEG).toFixed(2)),
        slingPendulumRollDeg: Number(((slot?.pendulum?.angleRoll || 0) * RAD2DEG).toFixed(2)),
        slingLenM: Number(safeFinite(slot?.currentCableLenM ?? activeDrop?.spec?.slingLengthM ?? 0, 0).toFixed(2)),
        egressTurnDirection: fl.egressPlan?.turnDirection || null,
        egressTimeSec: Number(safeFinite(fl.egressTimeSec, 0).toFixed(2)),
        egressPlan: fl.egressPlan || null,
        pos: { x: fl.pos.x, y: fl.pos.y, z: fl.pos.z },
        yaw: fl.yaw,
        drops: fl.drops.map(d => ({
          dropId: d.dropId,
          unitId: d.unitId,
          phase: d.phase,
          released: Boolean(d.released),
          targetPos: { ...d.targetPos },
        })),
      });
    }
    return out;
  }

  _groundYAt(x, z) {
    const gy = typeof this.support?.safeHeightAt === 'function'
      ? Number(this.support.safeHeightAt(x, z))
      : (typeof this.support?.heightAt === 'function' ? Number(this.support.heightAt(x, z)) : 0);
    return Number.isFinite(gy) ? gy : 0;
  }

  /**
   * 统计当前仍在执行投送（未切离场）的架次。一旦全部载荷放完进入离场即刻释出名额。
   */
  getApproachFlightCount() {
    let n = 0;
    for (let i = 0; i < this._activeFlights.length; i += 1) {
      const fl = this._activeFlights[i];
      if (!fl || fl.disposed) continue;
      if (isFlightOccupyingDeliverySlot(fl)) n += 1;
    }
    return n;
  }

  getActiveFlightCount() {
    let n = 0;
    for (let i = 0; i < this._activeFlights.length; i += 1) {
      const fl = this._activeFlights[i];
      if (fl && !fl.disposed && isFlightInAir(fl)) n += 1;
    }
    return n;
  }

  /**
   * 暴露给波次 3 `SCAV-105`：返回全局 5 并发、在空 10 架及 5 档分机型（1/2/2/3/3）实时配额。
   */
  getFleetAvailability(requestedTier = 'c130') {
    const gate = checkFleetConcurrencyGate({
      activeFlights: this._activeFlights,
      requestedTier,
    });
    const rotorAirspace = computeRotorAirspaceUsage(this._activeFlights);
    return {
      globalDeliveringCount: rotorAirspace.used,
      globalLimit: rotorAirspace.cap,
      globalRemaining: rotorAirspace.remaining,
      egressingCount: gate.egressingCount,
      totalInAirCount: gate.totalInAirCount,
      totalLimit: Math.max(gate.totalLimit, 16),
      totalRemaining: Math.max(0, Math.max(gate.totalLimit, 16) - gate.totalInAirCount),
      tierSummary: gate.tierSummary,
      rotorAirspace,
    };
  }

  /**
   * 查找可顺延一字合单的同型在途固定翼运输机（仅限伞降 `parachute` 模式）。
   */
  findMergeableFlight({
    spec,
    targetPos = null,
    batchFlightId = null,
    maxAnchorDistM = 280,
  } = {}) {
    if (!spec || spec.deliveryMode !== AIRDROP_DELIVERY_MODES.PARACHUTE) return null;
    for (let i = 0; i < this._activeFlights.length; i += 1) {
      const fl = this._activeFlights[i];
      if (!fl || fl.disposed || fl.isEgressing || fl.phase !== 'approach') continue;
      if (fl.deliveryMode !== AIRDROP_DELIVERY_MODES.PARACHUTE) continue;
      if (batchFlightId) {
        if (fl.flightId !== batchFlightId) continue;
        if ((fl.usedSlots + spec.slotCost) > (fl.capacitySlots + 1e-6)) return null;
        return fl;
      }
      if (fl.modelSlug !== spec.modelSlug) continue;
      if ((fl.usedSlots + spec.slotCost) > (fl.capacitySlots + 1e-6)) continue;
      const firstPending = fl.drops.find(d => d && !d.released);
      if (!firstPending) continue;
      const distRemainToFirst = (firstPending.alongDistM - fl.spec.leadDistM) - fl.traveledM;
      if (distRemainToFirst <= 600) continue;
      if (targetPos && Number.isFinite(targetPos.x) && Number.isFinite(targetPos.z)) {
        const dxC = targetPos.x - fl.anchorX;
        const dzC = targetPos.z - fl.anchorZ;
        if (Math.hypot(dxC, dzC) > maxAnchorDistM) continue;
      }
      return fl;
    }
    return null;
  }

  _peekTierVariantSeq(tier = 'c130') {
    const key = normalizeDeliveryTier(tier, 'c130');
    return this._tierVariantSeq[key] || 0;
  }

  _consumeTierVariantSeq(tier = 'c130') {
    const key = normalizeDeliveryTier(tier, 'c130');
    const cur = this._tierVariantSeq[key] || 0;
    this._tierVariantSeq[key] = cur + 1;
    return cur;
  }

  _resolveSpecAndManifestForRequest({
    slug = '',
    iconKind = '',
    deployCategory = '',
    items = null,
    count = 1,
    preferredTier = null,
    seqIndex = null,
  } = {}) {
    const reqCount = Math.max(1, Math.floor(Number(count) || 1));
    const pref = preferredTier || null;
    if (Array.isArray(items) && items.length > 0) {
      const prelim = evaluateAirdropCargoManifest(items, pref, { seqIndex: 0 });
      const resolvedSeq = Number.isInteger(seqIndex) ? seqIndex : this._peekTierVariantSeq(prelim.tier || pref || 'c130');
      const manifest = evaluateAirdropCargoManifest(items, pref, { seqIndex: resolvedSeq });
      return { manifest, spec: manifest.spec };
    }
    if (reqCount > 1 || pref) {
      const probeItems = Array.from({ length: reqCount }, () => ({ slug, iconKind, deployCategory }));
      const prelim = evaluateAirdropCargoManifest(probeItems, pref, { seqIndex: 0 });
      const resolvedSeq = Number.isInteger(seqIndex) ? seqIndex : this._peekTierVariantSeq(prelim.tier || pref || 'c130');
      const manifest = evaluateAirdropCargoManifest(probeItems, pref, { seqIndex: resolvedSeq });
      return { manifest, spec: manifest.spec };
    }
    const prelimSpec = resolveAirdropPayloadQuota({ slug, iconKind, deployCategory }, null, { seqIndex: 0 });
    const resolvedSeq = Number.isInteger(seqIndex) ? seqIndex : this._peekTierVariantSeq(prelimSpec.tier);
    const spec = resolveAirdropPayloadQuota({ slug, iconKind, deployCategory }, null, { seqIndex: resolvedSeq });
    return { manifest: null, spec };
  }

  /**
   * 预检当前空运走廊是否允许新呼叫（或固定翼合单），校验全局 5、在空 10 及分机型 1/2/2/3/3 并发上限。
   */
  canAcceptAirdrop({
    slug = '',
    iconKind = '',
    deployCategory = '',
    items = null,
    preferredTier = null,
    tier = null,
    targetPos = null,
    count = 1,
    allowMerge = true,
    batchFlightId = null,
    bypassCargoManifest = false,
  } = {}) {
    const reqTier = preferredTier || tier || null;
    const reqCount = Math.max(1, Math.floor(Number(count) || 1));
    const { manifest, spec } = this._resolveSpecAndManifestForRequest({
      slug,
      iconKind,
      deployCategory,
      items,
      count: reqCount,
      preferredTier: reqTier,
    });

    if (!bypassCargoManifest && manifest && !manifest.fits) {
      const fleet = this.getFleetAvailability(spec?.tier || 'c130');
      return {
        ok: false,
        blocked: false,
        canMerge: false,
        hostFlight: null,
        spec,
        manifest,
        approachCount: fleet.globalDeliveringCount,
        maxApproach: fleet.globalLimit,
        totalFlights: fleet.totalInAirCount,
        maxTotalFlights: fleet.totalLimit,
        tierSummary: fleet.tierSummary,
        reason: manifest.reason || '载具与所选运输机不兼容或超载',
      };
    }

    const requiredSlots = Math.max(1, Number(spec?.aircraftPerVehicle) || 1);
    let mergeHost = null;
    if (allowMerge && reqCount === 1 && requiredSlots === 1 && spec?.deliveryMode === AIRDROP_DELIVERY_MODES.PARACHUTE) {
      mergeHost = this.findMergeableFlight({ spec, targetPos, batchFlightId });
    }

    const reqTierStr = String(spec?.tier || 'ch53').toLowerCase();
    const isRotorTier = reqTierStr === 'ch47' || reqTierStr === 'ch53' || reqTierStr === 'v22';
    const rGate = isRotorTier ? evaluateRotorAirspaceGate(this._activeFlights, requiredSlots, reqTierStr) : null;
    const fAvail = this.getFleetAvailability(reqTierStr);
    const gate = isRotorTier
      ? { ok: rGate.allowed, globalDeliveringCount: rGate.used, globalLimit: rGate.cap, globalRemaining: rGate.remaining, totalInAirCount: this._activeFlights.length, totalLimit: 16, tierDeliveringCount: rGate.used, tierLimit: rGate.cap, tierRemaining: rGate.remaining, tierSummary: fAvail.tierSummary, reasonCode: rGate.allowed ? 'OK' : 'ROTOR_AIRSPACE_FULL', reason: rGate.reason }
      : { ok: true, globalDeliveringCount: fAvail.globalDeliveringCount, globalLimit: fAvail.globalLimit, globalRemaining: fAvail.globalRemaining, totalInAirCount: this._activeFlights.length, totalLimit: 16, tierDeliveringCount: 0, tierLimit: 8, tierRemaining: 8, tierSummary: fAvail.tierSummary, reasonCode: 'FIXED_WING_BYPASS', reason: '' };

    if (mergeHost) {
      return {
        ok: true,
        blocked: false,
        canMerge: true,
        hostFlight: mergeHost,
        flightId: mergeHost.flightId,
        dirX: mergeHost.dirX,
        dirZ: mergeHost.dirZ,
        yaw: mergeHost.yaw,
        lastDropPos: mergeHost.drops.length > 0
          ? { ...mergeHost.drops[mergeHost.drops.length - 1].targetPos }
          : { x: mergeHost.anchorX, z: mergeHost.anchorZ },
        spec,
        approachCount: gate.globalDeliveringCount,
        maxApproach: gate.globalLimit,
        totalFlights: gate.totalInAirCount,
        maxTotalFlights: gate.totalLimit,
        tierDeliveringCount: gate.tierDeliveringCount,
        tierLimit: gate.tierLimit,
        tierRemaining: gate.tierRemaining,
        tierSummary: gate.tierSummary,
        reasonCode: gate.reasonCode,
      };
    }

    if (!gate.ok) {
      return {
        ok: false,
        blocked: true,
        canMerge: false,
        hostFlight: null,
        spec,
        approachCount: gate.globalDeliveringCount,
        maxApproach: gate.globalLimit,
        totalFlights: gate.totalInAirCount,
        maxTotalFlights: gate.totalLimit,
        tierDeliveringCount: gate.tierDeliveringCount,
        tierLimit: gate.tierLimit,
        tierRemaining: gate.tierRemaining,
        tierSummary: gate.tierSummary,
        reasonCode: gate.reasonCode,
        reason: gate.reason,
      };
    }

    return {
      ok: true,
      blocked: false,
      canMerge: false,
      hostFlight: null,
      spec,
      approachCount: gate.globalDeliveringCount,
      maxApproach: gate.globalLimit,
      totalFlights: gate.totalInAirCount,
      maxTotalFlights: gate.totalLimit,
      tierDeliveringCount: gate.tierDeliveringCount,
      tierLimit: gate.tierLimit,
      tierRemaining: gate.tierRemaining,
      tierSummary: gate.tierSummary,
      reasonCode: gate.reasonCode,
    };
  }

  recordBusyRejection() {
    this._stats.totalRejectedBusy += 1;
    return this._stats.totalRejectedBusy;
  }

  _computeInboundForSpec(targetX, targetZ, spec, customYaw = null, bounds = null, stagger = null) {
    const b = bounds || this.getBounds?.() || DEFAULT_BATTLEFIELD_BOUNDS;
    const isFixedWing = spec.aircraftClass === 'fixed_wing';
    const effectiveCustomYaw = (spec.deliveryMode === AIRDROP_DELIVERY_MODES.SPECOPS_RAMP && Number.isFinite(customYaw)) ? wrapAngleRad(customYaw + Math.PI) : customYaw;
    const baseInbound = computeNearestEdgeInbound(targetX, targetZ, b, {
      kind: isFixedWing ? 'airdrop' : (spec.aircraftClass === 'tiltrotor' ? 'fixed_wing' : 'helicopter'),
      customYaw: effectiveCustomYaw,
      cruiseSpeedMps: spec.cruiseSpeedMps,
      dropSpeedMps: spec.dropSpeedMps,
      decelDistM: spec.decelDistM,
      leadDistM: spec.leadDistM,
      dropAltM: spec.dropAltM,
      drogueSec: AIRDROP_DROGUE_SEC,
      drogueFallMps: AIRDROP_DROGUE_FALL_MPS,
      inflateSec: AIRDROP_INFLATE_SEC,
      descentSpeedMps: spec.descentSpeedMps || AIRDROP_DESCENT_SPEED_MPS,
      fireAltM: this._retroEnabled ? (spec.fireAltM || 4.0) : 0,
    });

    if (stagger && !Number.isFinite(effectiveCustomYaw) && Math.abs(stagger.bearingOffsetRad || 0) > 1e-4) {
      const staggeredYaw = wrapAngleRad(baseInbound.entryYaw + stagger.bearingOffsetRad);
      const rotInbound = computeNearestEdgeInbound(targetX, targetZ, b, {
        kind: isFixedWing ? 'airdrop' : 'helicopter',
        customYaw: staggeredYaw,
        cruiseSpeedMps: spec.cruiseSpeedMps,
        dropSpeedMps: spec.dropSpeedMps,
        decelDistM: spec.decelDistM,
        leadDistM: spec.leadDistM,
        dropAltM: spec.dropAltM,
        drogueSec: AIRDROP_DROGUE_SEC,
        drogueFallMps: AIRDROP_DROGUE_FALL_MPS,
        inflateSec: AIRDROP_INFLATE_SEC,
        descentSpeedMps: spec.descentSpeedMps || AIRDROP_DESCENT_SPEED_MPS,
        fireAltM: this._retroEnabled ? (spec.fireAltM || 4.0) : 0,
      });
      rotInbound.edge = baseInbound.edge;
      rotInbound.edgeLabel = baseInbound.edgeLabel;
      return rotInbound;
    }
    return baseInbound;
  }

  _getFlightHookWorldPos(fl, isAft = false, outArr = null) {
    const out = outArr || this._hookWorldTmp;
    const prof = resolveSlingProfileSpec(fl.deliveryMode);
    let lx = 0;
    let ly = 0.7;
    let lz = 0;
    if (prof.mode === 'dual_hook_sling' || prof.mode === 'dual_hook_twin_sling') {
      const pt = this._getProfileTuning(fl.profileKey || 'ch47');
      const defPt = DEFAULT_AIRDROP_ANIMATION_TUNING.profiles.ch47;
      const off = isAft ? prof.aftHookOffset : prof.foreHookOffset;
      const halfSpan = Math.abs(pt.hookSpacingHalfM - defPt.hookSpacingHalfM) > 1e-4
        ? pt.hookSpacingHalfM
        : Math.abs(off[2]);
      lx = off[0]; ly = off[1]; lz = isAft ? -halfSpan : halfSpan;
    } else if (prof.mode === 'long_sling_twin') {
      lx = 0; ly = 0.75; lz = isAft ? -2.4 : 2.2;
    } else if (prof.bellyHookOffset) {
      lx = prof.bellyHookOffset[0]; ly = prof.bellyHookOffset[1]; lz = prof.bellyHookOffset[2];
    }
    return writeRotorHookWorldPosition(out, fl, lx, ly, lz);
  }

  _getDropPendulumAnchor(fl, d) {
    const ref = this._hookRefTmp;
    if (d.deliveryMode === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING && fl.tandemPartnerRef) {
      const lh = this._getFlightHookWorldPos(fl, false, this._hookWorldLeftTmp);
      const rh = this._getFlightHookWorldPos(fl.tandemPartnerRef, false, this._hookWorldRightTmp);
      ref[0] = (lh[0] + rh[0]) * 0.5; ref[1] = (lh[1] + rh[1]) * 0.5; ref[2] = (lh[2] + rh[2]) * 0.5;
      return ref;
    }
    const hk = this._getFlightHookWorldPos(fl, d.totalCount > 1 && d.dropIndex > 0, this._hookWorldTmp);
    if (d.deliveryMode === AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING && d.totalCount === 1) {
      const aft = this._getFlightHookWorldPos(fl, true, this._hookWorldAftTmp);
      ref[0] = (hk[0] + aft[0]) * 0.5; ref[1] = (hk[1] + aft[1]) * 0.5; ref[2] = (hk[2] + aft[2]) * 0.5;
      return ref;
    }
    ref[0] = hk[0]; ref[1] = hk[1]; ref[2] = hk[2];
    return ref;
  }

  _syncDropSlingSlot(fl, d, velX, velZ, cargoPatch = null, minCableLenM = 0.5) {
    if (!d?.slingId || !this.rotorSlingVfx?.updateSlingSlot) return;
    const ref = this._getDropPendulumAnchor(fl, d);
    const p = this._slingPatchTmp;
    p.hookX = ref[0]; p.hookY = ref[1]; p.hookZ = ref[2];
    p.aircraftYaw = fl.yaw; p.velX = velX; p.velZ = velZ;
    if (d.deliveryMode === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING && fl.tandemPartnerRef) {
      const lh = this._hookWorldLeftTmp, rh = this._hookWorldRightTmp;
      p.leftHookX = lh[0]; p.leftHookY = lh[1]; p.leftHookZ = lh[2];
      p.rightHookX = rh[0]; p.rightHookY = rh[1]; p.rightHookZ = rh[2];
      p.leftAircraftYaw = fl.yaw; p.rightAircraftYaw = fl.tandemPartnerRef.yaw;
      p.spreaderWidthM = fl.tandemSpreaderWidthM;
    } else {
      const hk = this._hookWorldTmp;
      const aft = (d.deliveryMode === AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING && d.totalCount === 1)
        ? this._hookWorldAftTmp : this._getFlightHookWorldPos(fl, true, this._hookWorldAftTmp);
      p.foreHookX = hk[0]; p.foreHookY = hk[1]; p.foreHookZ = hk[2];
      p.aftHookX = aft[0]; p.aftHookY = aft[1]; p.aftHookZ = aft[2];
    }
    if (cargoPatch) {
      p.cargoX = cargoPatch.cargoX; p.cargoY = cargoPatch.cargoY; p.cargoZ = cargoPatch.cargoZ;
      p.cargoYaw = cargoPatch.cargoYaw; p.cargoPitchRad = cargoPatch.cargoPitchRad; p.cargoRollRad = cargoPatch.cargoRollRad;
      p.tension01 = cargoPatch.tension01; p.windX = cargoPatch.windX; p.windZ = cargoPatch.windZ;
      p.currentCableLenM = Math.max(minCableLenM, ref[1] - cargoPatch.cargoY);
    } else {
      p.cargoX = NaN; p.cargoY = NaN; p.cargoZ = NaN; p.cargoYaw = NaN;
      p.cargoPitchRad = NaN; p.cargoRollRad = NaN; p.tension01 = NaN; p.windX = NaN; p.windZ = NaN; p.currentCableLenM = NaN;
    }
    this.rotorSlingVfx.updateSlingSlot(d.slingId, p);
  }

  _createFlightInstance(spec, inbound, anchorX, anchorZ, anchorY, simNow, stagger) {
    const T = this.THREE;
    this._seq += 1;
    const flightId = `flight_${this._seq}`;
    const profileKey = resolveProfileKeyForFlight(spec);
    const pt = this._getProfileTuning(profileKey);
    const defPt = DEFAULT_AIRDROP_ANIMATION_TUNING.profiles[profileKey];
    const effectiveSpec = { ...spec };
    if (Math.abs(pt.cruiseSpeedMps - defPt.cruiseSpeedMps) > 1e-4) effectiveSpec.cruiseSpeedMps = pt.cruiseSpeedMps;
    if (Math.abs(pt.dropSpeedMps - defPt.dropSpeedMps) > 1e-4) effectiveSpec.dropSpeedMps = pt.dropSpeedMps;
    if (Math.abs(pt.egressSpeedMps - defPt.egressSpeedMps) > 1e-4) effectiveSpec.egressSpeedMps = pt.egressSpeedMps;
    if (Math.abs(pt.decelDistM - defPt.decelDistM) > 1e-4) effectiveSpec.decelDistM = pt.decelDistM;
    if (Math.abs(pt.approachAltM - defPt.approachAltM) > 1e-4) effectiveSpec.approachAltM = pt.approachAltM;
    if (Math.abs(pt.dropAltM - defPt.dropAltM) > 1e-4) {
      effectiveSpec.dropAltM = pt.dropAltM;
      effectiveSpec.hoverAltM = pt.dropAltM;
    }
    if (Math.abs(pt.leadDistM - defPt.leadDistM) > 1e-4) effectiveSpec.leadDistM = pt.leadDistM;
    if (Math.abs(pt.slingLengthM - defPt.slingLengthM) > 1e-4) effectiveSpec.slingLengthM = pt.slingLengthM;

    const altOffsetM = stagger?.altOffsetM ?? 0;
    const approachAltM = effectiveSpec.approachAltM + altOffsetM;
    const startGy = this._groundYAt(inbound.spawnX, inbound.spawnZ);
    const startY = Math.max(startGy + approachAltM, anchorY + approachAltM);
    const isFixedWing = effectiveSpec.aircraftClass === 'fixed_wing';
    const isTiltrotor = effectiveSpec.aircraftClass === 'tiltrotor';
    const vision = effectiveSpec.visionProfile || resolveTransportVisionProfile(effectiveSpec.modelSlug);

    let flightNode = null;
    let visualChild = null;
    if (T && this.root) {
      flightNode = new T.Group();
      flightNode.name = `${flightId}_${effectiveSpec.modelSlug}`;
      visualChild = makeFallbackTransportMesh(T, effectiveSpec);
      visualChild.rotation.order = 'YXZ';
      flightNode.add(visualChild);
      flightNode.position.set(inbound.spawnX, startY, inbound.spawnZ);
      flightNode.rotation.y = inbound.entryYaw;
      this.root.add(flightNode);
    }

    const pos = { x: inbound.spawnX, y: startY, z: inbound.spawnZ };
    const initPitchDeg = pt.approachPitchDeg;
    const spawnDistXZ = Math.hypot(anchorX - inbound.spawnX, anchorZ - inbound.spawnZ);
    const initSpeedMps = isFixedWing
      ? effectiveSpec.cruiseSpeedMps
      : computeRotorInitialSpeed({ spawnDistM: spawnDistXZ, cruiseSpeedMps: effectiveSpec.cruiseSpeedMps, decelDistM: effectiveSpec.decelDistM, profileKey });

    const fl = {
      flightId,
      profileKey,
      tier: effectiveSpec.tier,
      modelSlug: effectiveSpec.modelSlug,
      aircraftClass: effectiveSpec.aircraftClass,
      deliveryMode: effectiveSpec.deliveryMode,
      spec: effectiveSpec,
      baseSpec: spec,
      capacitySlots: effectiveSpec.capacitySlots,
      usedSlots: 0,
      createdAtSec: simNow,
      simAgeSec: 0,
      lastReleaseSimAgeSec: -Infinity,
      spawnX: inbound.spawnX,
      spawnZ: inbound.spawnZ,
      anchorX,
      anchorZ,
      anchorY,
      dirX: inbound.dirX,
      dirZ: inbound.dirZ,
      yaw: inbound.entryYaw,
      pos,
      prevVelX: inbound.dirX * initSpeedMps,
      prevVelZ: inbound.dirZ * initSpeedMps,
      accelX: 0,
      accelZ: 0,
      speedMps: initSpeedMps,
      approachAltM,
      staggerSlot: stagger?.slotIndex ?? 0,
      laneSlot: stagger?.laneSlot ?? 0,
      tierRank: stagger?.tierRank ?? 0,
      entryEdge: inbound.edge || 'E',
      turnSideBias: stagger?.turnSideBias ?? 1,
      pitchDeg: initPitchDeg,
      rollDeg: 0,
      targetPitchDeg: initPitchDeg,
      targetRollDeg: 0,
      pitchRad: -initPitchDeg * DEG2RAD, // 向后兼容旧读取
      targetPitchRad: -initPitchDeg * DEG2RAD,
      tiltDeg: (isTiltrotor && SLING_AIRDROP_MODES.has(effectiveSpec.deliveryMode)) ? 52 : 0,
      tiltConvertedToHover: false,
      downwashIntensity: 0,
      traveledM: 0,
      lastReleaseAlongM: 0,
      phase: 'approach', // 对外兼容：approach -> egress
      flightPhase: isTiltrotor ? 'cruise' : 'approach', // 细分阶段：approach | cruise | transition | flare | hover_deliver | egress_climb | egress_turn | egress_exit
      hoverSubPhase: null,
      hoverBaseAltM: 0,
      egressStartY: startY,
      stage: 'approach',
      isEgressing: false,
      releasedSlot: false,
      egressStarted: false,
      egressTimeSec: 0,
      egressDistM: 0,
      egressPlan: null,
      deliverDropIndex: 0,
      deliverPhaseAgeSec: 0,
      rampDeployedEventSent: false,
      rampOpen01: 0,
      node: flightNode,
      visualChild,
      rotorRig: null,
      realModelLoaded: false,
      unhookLiftImpulseY: 0,
      unhookLiftAgeSec: 9.0,
      disposed: false,
      tandemRole: null,
      tandemLeaderId: null,
      tandemPartnerRef: null,
      tandemForceTurnSign: 0,
      tandemHalfSpacingM: 0,
      tandemLateralSpacingM: 0,
      tandemSpreaderWidthM: 0,
      drops: [],
      _fogUnit: {
        id: flightId,
        slug: spec.modelSlug,
        role: vision.role,
        archetype: vision.archetype,
        sourceRef: { opticsM: vision.baseOpticsM },
        opticsM: vision.baseOpticsM,
        yaw: inbound.entryYaw,
        altitudeMode: vision.altitudeMode,
        position: pos,
        flightAttitude: { flightState: isFixedWing ? 'airdrop_approach' : (isTiltrotor ? 'tiltrotor_cruise' : 'rotor_approach') },
      },
    };
    this._activeFlights.push(fl);
    this._ensureFlightModelAsync(fl);
    return fl;
  }

  _createTandemPairFlights(spec, inbound, anchorX, anchorZ, anchorY, simNow, stagger) {
    const offsets = planTandemFormationOffsets(spec.tier, 0, 0, inbound.entryYaw);
    const halfSpacing = offsets.halfSpacingM;
    const leftVecX = Math.cos(inbound.entryYaw);
    const leftVecZ = -Math.sin(inbound.entryYaw);

    const leftInbound = {
      ...inbound,
      spawnX: inbound.spawnX + leftVecX * halfSpacing,
      spawnZ: inbound.spawnZ + leftVecZ * halfSpacing,
    };
    const rightInbound = {
      ...inbound,
      spawnX: inbound.spawnX - leftVecX * halfSpacing,
      spawnZ: inbound.spawnZ - leftVecZ * halfSpacing,
    };

    const leadFlight = this._createFlightInstance(
      spec,
      leftInbound,
      anchorX + leftVecX * halfSpacing,
      anchorZ + leftVecZ * halfSpacing,
      anchorY,
      simNow,
      { ...stagger, turnSideBias: -1 },
    );
    const wingFlight = this._createFlightInstance(
      spec,
      rightInbound,
      anchorX - leftVecX * halfSpacing,
      anchorZ - leftVecZ * halfSpacing,
      anchorY,
      simNow,
      { ...stagger, turnSideBias: 1 },
    );

    leadFlight.tandemRole = 'left';
    leadFlight.tandemForceTurnSign = -1;
    leadFlight.tandemHalfSpacingM = offsets.halfSpacingM;
    leadFlight.tandemLateralSpacingM = offsets.lateralSpacingM;
    leadFlight.tandemSpreaderWidthM = offsets.spreaderWidthM;
    leadFlight.tandemPartnerRef = wingFlight;
    leadFlight.turnSideBias = -1;

    wingFlight.tandemRole = 'right';
    wingFlight.tandemForceTurnSign = 1;
    wingFlight.tandemLeaderId = leadFlight.flightId;
    wingFlight.tandemHalfSpacingM = offsets.halfSpacingM;
    wingFlight.tandemLateralSpacingM = offsets.lateralSpacingM;
    wingFlight.tandemSpreaderWidthM = offsets.spreaderWidthM;
    wingFlight.tandemPartnerRef = leadFlight;
    wingFlight.turnSideBias = 1;

    return { leadFlight, wingFlight, offsets };
  }

  _syncTandemWingman(leadFlight) {
    const wing = leadFlight?.tandemPartnerRef;
    if (!leadFlight || !wing || wing.disposed || wing.isEgressing) return;
    const latM = leadFlight.tandemLateralSpacingM || (leadFlight.tandemHalfSpacingM * 2) || 30.0;
    const leftX = Math.cos(leadFlight.yaw);
    const leftZ = -Math.sin(leadFlight.yaw);
    const wx = leadFlight.pos.x - leftX * latM;
    const wz = leadFlight.pos.z - leftZ * latM;
    const wingGy = this._groundYAt(wx, wz);

    wing.pos.x = wx;
    wing.pos.z = wz;
    wing.pos.y = Math.max(wingGy + 5.5, leadFlight.pos.y);
    wing.yaw = leadFlight.yaw;
    wing.dirX = leadFlight.dirX;
    wing.dirZ = leadFlight.dirZ;
    wing.speedMps = leadFlight.speedMps;
    wing.pitchDeg = leadFlight.pitchDeg;
    wing.rollDeg = leadFlight.rollDeg;
    wing.targetPitchDeg = leadFlight.targetPitchDeg;
    wing.targetRollDeg = leadFlight.targetRollDeg;
    wing.pitchRad = leadFlight.pitchRad;
    wing.tiltDeg = leadFlight.tiltDeg;
    wing.tiltConvertedToHover = leadFlight.tiltConvertedToHover;
    wing.downwashIntensity = leadFlight.downwashIntensity;
    wing.flightPhase = leadFlight.flightPhase;
    wing.hoverSubPhase = leadFlight.hoverSubPhase;
    wing.stage = leadFlight.stage;
    wing.traveledM = leadFlight.traveledM;
  }

  _beginFlightEgress(fl) {
    if (!fl || fl.isEgressing) return;
    fl.phase = 'egress';
    fl.isEgressing = true;
    fl.releasedSlot = true;
    fl.egressStarted = true;
    fl.egressTimeSec = 0;
    fl.egressDistM = 0;
    fl.egressStartY = fl.pos.y;
    fl.hoverSubPhase = null;

    // 全部吊运挂载若仍有未脱钩残余槽（异常/取消），强制解除绑定避免泄露
    for (const d of fl.drops) {
      if (d && d.slingId && !d.unhooked) {
        this.rotorSlingVfx?.removeSlingSlot?.(d.slingId);
        d.slingId = null;
      }
    }

    if (fl.aircraftClass === 'fixed_wing') {
      this.onAirdropEvent?.('airdrop_egress_climb', fl.spec, { ...fl.pos }, {
        flightId: fl.flightId, tier: fl.tier, modelSlug: fl.modelSlug,
      });
    } else if (fl.aircraftClass === 'tiltrotor' && fl.tiltDeg > 5) {
      this.onAirdropEvent?.('tiltrotor_convert', fl.spec, { ...fl.pos }, {
        flightId: fl.flightId,
        fromDeg: Number(fl.tiltDeg.toFixed(1)),
        toDeg: 0,
        direction: 'to_cruise',
      });
    }

    const bounds = this.getBounds?.() || DEFAULT_BATTLEFIELD_BOUNDS;
    const otherFlights = this._activeFlights.filter(f => f && f !== fl && !f.disposed);
    const pKey = fl.profileKey || resolveProfileKeyForFlight(fl.spec);
    const pt = this._getProfileTuning(pKey);
    const defPt = DEFAULT_AIRDROP_ANIMATION_TUNING.profiles[pKey];
    const forceTurnSign = fl.tandemForceTurnSign
      ? fl.tandemForceTurnSign
      : (pt.forceTurnSide === 'left' ? -1 : (pt.forceTurnSide === 'right' ? 1 : 0));
    const isLapes = fl.deliveryMode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT;
    fl.egressPlan = planTransportEgressTurn(
      {
        tier: fl.tier,
        modelSlug: fl.modelSlug,
        x: fl.pos.x,
        y: fl.pos.y,
        z: fl.pos.z,
        yaw: fl.yaw,
        speedMps: fl.aircraftClass === 'fixed_wing' ? Math.max(25, fl.speedMps) : Math.max(0.4, fl.speedMps),
        egressSpeedMps: Math.abs(pt.egressSpeedMps - defPt.egressSpeedMps) > 1e-4 ? pt.egressSpeedMps : fl.spec.egressSpeedMps,
        climbDistM: Math.abs(pt.egressClimbDistM - defPt.egressClimbDistM) > 1e-4 ? pt.egressClimbDistM : undefined,
        turnRadiusM: Math.abs(pt.egressTurnRadiusM - defPt.egressTurnRadiusM) > 1e-4 ? pt.egressTurnRadiusM : undefined,
        maxBankDeg: Math.abs(pt.maxBankDeg - defPt.maxBankDeg) > 1e-4 ? pt.maxBankDeg : undefined,
        sweepAngleDeg: (fl.aircraftClass === 'fixed_wing' && Math.abs(pt.sweepAngleDeg - defPt.sweepAngleDeg) > 1e-4) ? pt.sweepAngleDeg : undefined,
        turnSideBias: fl.turnSideBias,
        forceTurnSign,
        climbPitchDeg: isLapes ? Math.max(LAPES_SLIDE_DEFAULTS.egressClimbDeg, pt.egressPitchDeg || 14) : undefined,
        nacelleEgressRateScale: pt.v22EgressTiltRate,
      },
      bounds,
      otherFlights,
    );
    fl.flightPhase = 'egress_climb';
    fl.stage = 'egress_climb';

    // 双机协同重吊左/右机级联同步离场，确保 2 并发槽位原子释放且左右分离转向
    if (fl.tandemPartnerRef && !fl.tandemPartnerRef.isEgressing && !fl.tandemPartnerRef.disposed) {
      this._beginFlightEgress(fl.tandemPartnerRef);
    }
  }

  _computeDropRemainSec(d) {
    if (!d || d.phase === 'done' || d.phase === 'touchdown_fade' || d.phase === 'lapes_fade') return 0;
    const fl = d.flightRef;
    const spec = d.spec;
    const mode = d.deliveryMode || spec.deliveryMode || AIRDROP_DELIVERY_MODES.PARACHUTE;

    if (mode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT) {
      const slideDur = d.lapesSlideDurSec || LAPES_SLIDE_DEFAULTS.slideDurationSec;
      if (d.phase === 'lapes_slide') {
        return Math.max(0, slideDur - d.phaseAgeSec);
      }
      if (!fl || fl.disposed) return slideDur;
      const remainReleaseM = Math.max(0, (d.alongDistM - (spec.leadDistM || LAPES_SLIDE_DEFAULTS.extractSlideDistM)) - fl.traveledM);
      const avgSpd = Math.max(35, (fl.speedMps + (spec.dropSpeedMps || LAPES_SLIDE_DEFAULTS.approachSpeedMps)) * 0.5);
      return remainReleaseM / avgSpd + slideDur;
    }

    if (mode === AIRDROP_DELIVERY_MODES.PARACHUTE) {
      const rigSpec = d.rigSpec || resolveDropRigSpec(spec?.payloadClass);
      const fireAlt = this._retroEnabled ? rigSpec.fireAlt : 0;
      const hAbove = Math.max(0, d.pos.y - d.targetPos.y);

      if (d.phase === 'retro') {
        const burnT = d.retroBurnSec || computeRetroBurnDuration(d.retroStartAlt, d.retroStartSpd, rigSpec);
        return Math.max(0, burnT - d.phaseAgeSec);
      }
      if (d.phase === 'descent') {
        const distDes = Math.max(0, hAbove - fireAlt);
        const retroSec = fireAlt > 0 ? computeRetroBurnDuration(fireAlt, rigSpec.fallSpeed, rigSpec) : 0;
        return distDes / rigSpec.fallSpeed + retroSec;
      }
      if (d.phase === 'inflate') {
        const infRem = Math.max(0, rigSpec.inflateSec - d.phaseAgeSec);
        const curSpd = Math.max(rigSpec.fallSpeed, Math.abs(d.vy || rigSpec.fallSpeed));
        const estAfterInf = Math.max(0, hAbove - infRem * ((curSpd + rigSpec.fallSpeed) * 0.5) - fireAlt);
        const retroSec = fireAlt > 0 ? computeRetroBurnDuration(fireAlt, rigSpec.fallSpeed, rigSpec) : 0;
        return infRem + estAfterInf / rigSpec.fallSpeed + retroSec;
      }
      if (d.phase === 'drogue') {
        const drogueRem = Math.max(0, rigSpec.drogueSec - d.phaseAgeSec);
        const estInfDrop = rigSpec.inflateSec * ((rigSpec.drogueFallMps + rigSpec.fallSpeed) * 0.5);
        const estAfter = Math.max(0, hAbove - drogueRem * rigSpec.drogueFallMps - estInfDrop - fireAlt);
        const retroSec = fireAlt > 0 ? computeRetroBurnDuration(fireAlt, rigSpec.fallSpeed, rigSpec) : 0;
        return drogueRem + rigSpec.inflateSec + estAfter / rigSpec.fallSpeed + retroSec;
      }

      const chuteSec = computeChuteDropDurationSec(spec.dropAltM, rigSpec, this._retroEnabled);
      if (!fl || fl.disposed) return chuteSec;
      const remainReleaseM = Math.max(0, (d.alongDistM - spec.leadDistM) - fl.traveledM);
      let flightSec = 0;
      if (remainReleaseM > spec.decelDistM) {
        const cruiseSeg = remainReleaseM - spec.decelDistM;
        const avgDecelSpd = Math.max(50, (spec.cruiseSpeedMps + spec.dropSpeedMps) * 0.5);
        flightSec = cruiseSeg / Math.max(60, spec.cruiseSpeedMps) + spec.decelDistM / avgDecelSpd;
      } else {
        const avgCurSpd = Math.max(50, (fl.speedMps + spec.dropSpeedMps) * 0.5);
        flightSec = remainReleaseM / avgCurSpd;
      }
      let pendingBefore = 0;
      for (let i = 0; i < fl.drops.length; i += 1) {
        const item = fl.drops[i];
        if (item === d) break;
        if (item && !item.released) pendingBefore += 1;
      }
      const cadenceFloor = pendingBefore * MIN_RELEASE_INTERVAL_SEC;
      return Math.max(flightSec, cadenceFloor) + chuteSec;
    }

    // 旋翼 / 鱼鹰投送剩余耗时
    if (!fl || fl.disposed) return 0;
    const pt = this._getProfileTuning(fl.profileKey || resolveProfileKeyForFlight(spec));
    const deliverDur = mode === AIRDROP_DELIVERY_MODES.SPECOPS_RAMP
      ? Math.max(0.4, pt.rampUnloadSec || RAMP_UNLOAD_END_SEC)
      : Math.max(0.25, pt.hoverDeliverSec || SLING_HOVER_DELIVER_SEC);
    if (d.phase === 'hover_deliver') {
      return Math.max(0, deliverDur - (d.deliverProgressSec || d.phaseAgeSec));
    }
    const anchorLead = mode === AIRDROP_DELIVERY_MODES.SPECOPS_RAMP ? (pt.rampAnchorLeadM ?? RAMP_ANCHOR_LEAD_M) : 0;
    const aimX = d.targetPos.x + fl.dirX * anchorLead;
    const aimZ = d.targetPos.z + fl.dirZ * anchorLead;
    const distM = Math.hypot(aimX - fl.pos.x, aimZ - fl.pos.z);
    const decelDist = pt.decelDistM || (mode === AIRDROP_DELIVERY_MODES.TILTROTOR_HOVER ? V22_CONVERT_DIST_M : (spec.decelDistM || 250));
    let flightSec = 0;
    if (distM > decelDist) {
      const cruiseSeg = distM - decelDist;
      const avgDecel = Math.max(12, (spec.cruiseSpeedMps + spec.dropSpeedMps) * 0.48);
      flightSec = cruiseSeg / Math.max(20, spec.cruiseSpeedMps) + decelDist / avgDecel;
    } else {
      const avgSpd = Math.max(10, (fl.speedMps + 8) * 0.52);
      flightSec = distM / avgSpd;
    }
    return flightSec + deliverDur;
  }

  _attachFlightRigAsset(flight, asset) {
    if (!asset?.parsed?.scene || flight.disposed || !flight.node) return;
    const unitMeta = asset.meta || asset.parsed?.userData?.unitMeta || null;
    const pt = this._getProfileTuning(flight.profileKey || resolveProfileKeyForFlight(flight.spec));
    const rig = mountTransportRotorRig(asset.parsed, unitMeta, {
      THREE: this.THREE,
      isScvveh: true,
      linearOutput: this.linearOutput,
      initialTiltDeg: flight.tiltDeg || 0,
      blurDiscVisible: pt.blurDiscVisible !== false,
      blurDiscOpacity: pt.blurDiscOpacity ?? 0.16,
    });
    applyVehicleLiveryOverride(rig.root, { slug: flight.modelSlug, liveryId: resolveVehicleLiveryForAirdrop(flight.modelSlug, this._animationTuning.global.airliftLiveryOverride), THREE: this.THREE });

    if (flight.visualChild) {
      flight.node.remove(flight.visualChild);
      flight.visualChild.traverse?.(obj => {
        obj.geometry?.dispose?.();
        if (Array.isArray(obj.material)) obj.material.forEach(m => m?.dispose?.());
        else obj.material?.dispose?.();
      });
    }

    flight.rotorRig = rig;
    flight.visualChild = rig.root;
    rig.root.rotation.set(-flight.pitchDeg * DEG2RAD, 0, -flight.rollDeg * DEG2RAD, 'YXZ');
    flight.node.add(rig.root);
    flight.realModelLoaded = true;
  }

  async _ensureFlightModelAsync(flight) {
    if (!this.loadVehicleTemplate || !this.THREE || !flight?.node) return;
    const slug = flight.modelSlug;
    let cached = this._templateCache.get(slug);
    // 同机型复用在途请求。只缓存有效模板，暂停重播时可同步挂接。
    try {
      if (!cached) {
        cached = this.loadVehicleTemplate(slug, 0);
        if (cached) this._templateCache.set(slug, cached);
      }
      const asset = cached?.then ? await cached : cached;
      if (asset?.parsed?.scene) {
        if (this._templateCache.get(slug) === cached) this._templateCache.set(slug, asset);
        this._attachFlightRigAsset(flight, asset);
        return;
      }
    } catch {
      // 资源不可用时保留占位机，下次派机可重试。
    }
    if (this._templateCache.get(slug) === cached) this._templateCache.delete(slug);
  }

  _createDropRecord({
    dropId,
    hostFlight,
    unitId,
    slug,
    spec,
    targetPos,
    facingYaw,
    beaconId,
    beaconPreset,
    alongDistM,
    dropIndex = 0,
    totalCount = 1,
  }) {
    const mode = spec.deliveryMode || AIRDROP_DELIVERY_MODES.PARACHUTE;
    const rigSpec = (mode === AIRDROP_DELIVERY_MODES.PARACHUTE || mode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT)
      ? resolveDropRigSpec(spec?.payloadClass)
      : null;
    const slingProf = (mode !== AIRDROP_DELIVERY_MODES.PARACHUTE && mode !== AIRDROP_DELIVERY_MODES.LAPES_EXTRACT)
      ? resolveSlingProfileSpec(mode)
      : null;

    let slingId = null;
    const pt = this._getProfileTuning(hostFlight.profileKey || resolveProfileKeyForFlight(spec));
    const slingLen = mode === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING
      ? (spec.slingLengthM || 24) : (pt.slingLengthM || spec.slingLengthM || slingProf?.cableLengthM);
    if (SLING_AIRDROP_MODES.has(mode)) {
      slingId = this.rotorSlingVfx.createSlingSlot({
        id: `sling_${dropId}`,
        deliveryMode: mode,
        tier: spec.tier,
        hookIndex: dropIndex,
        dualCargo: totalCount > 1,
        payloadClass: spec.payloadClass,
        slingLengthM: slingLen,
        retractSec: pt.retractSec,
        spreaderWidthM: hostFlight.tandemSpreaderWidthM || slingProf?.spreaderWidthM || null,
      });
    }

    return {
      dropId,
      flightId: hostFlight.flightId,
      flightRef: hostFlight,
      unitId,
      slug,
      spec,
      deliveryMode: mode,
      rigSpec,
      slingProf,
      slingId,
      dropIndex,
      totalCount,
      targetPos,
      facingYaw,
      beaconId,
      beaconPreset,
      etaBaselineSec: 1.0,
      released: false,
      payloadAttached: false,
      unhooked: false,
      phase: 'waiting_release',
      ageSec: 0,
      phaseAgeSec: 0,
      pos: { x: hostFlight.pos.x, y: hostFlight.pos.y, z: hostFlight.pos.z },
      velX: 0,
      velZ: 0,
      vy: rigSpec ? -rigSpec.drogueFallMps : 0,
      canopyYawX: 0,
      canopyYawZ: 0,
      canopyVelX: 0,
      canopyVelZ: 0,
      vehTiltX: 0,
      vehTiltZ: 0,
      vehVelX: 0,
      vehVelZ: 0,
      vehCompressY: 0,
      vehCompressVy: 0,
      unloadArch: 0,
      chutes: rigSpec ? makeDefaultChuteStates(rigSpec) : [],
      probeContacted: false,
      probeArcAgeSec: 9.0,
      probeContactPts: [],
      rocketActive: false,
      rocketIntensity: 0,
      retroStartAlt: rigSpec ? rigSpec.fireAlt : 0,
      retroStartSpd: rigSpec ? rigSpec.fallSpeed : 0,
      retroBurnSec: rigSpec ? computeRetroBurnDuration(rigSpec.fireAlt, rigSpec.fallSpeed, rigSpec) : 0,
      dustFrontAgeSec: 9.0,
      scorchAlpha: 0,
      groundGlow: 0,
      dustBurstDone: false,
      domeMidDone: false,
      propEmitAcc: 0,
      ventEmitAcc: 0,
      cutawayFired: false,
      cutawayFlashAgeSec: 9.0,
      cutawayPos: null,
      visual: null,
      payloadNode: null,
      alongDistM,
      deliverStartX: targetPos.x,
      deliverStartY: targetPos.y,
      deliverStartZ: targetPos.z,
      deliverStartYaw: hostFlight.yaw,
      deliverStartLenM: spec.slingLengthM || slingProf?.cableLengthM || 9,
      deliverStartCableSet: false,
      lapesStartX: targetPos.x,
      lapesStartY: targetPos.y,
      lapesStartZ: targetPos.z,
      lapesSlideDurSec: LAPES_SLIDE_DEFAULTS.slideDurationSec,
      lapesSpeedMps: 0,
    };
  }

  _tryAttachSlingPayload(drop) {
    if (drop.payloadAttached || drop.released || !drop.slingId || !this.onPayloadRelease) return;
    const payload = this.onPayloadRelease(drop.unitId);
    if (!payload?.node) return;
    drop.payloadAttached = this.rotorSlingVfx.attachPayloadNode(
      drop.slingId, payload.node, drop.spec.payloadClass, payload.unit?.meta, drop.slug || payload.unit?.meta?.slug,
    );
    if (drop.payloadAttached) drop.payloadNode = payload.node;
  }

  // 暂停时派机也要立即定位车辆，避免在下一次 update 前显示在原点或落点。
  _placeInitialSling(drop) {
    const fl = drop.flightRef;
    const slot = this.rotorSlingVfx._slingById.get(drop.slingId);
    if (!slot) return;
    this._tryAttachSlingPayload(drop);
    const anchor = this._getDropPendulumAnchor(fl, drop);
    const trim = drop.dropIndex > 0 ? (drop.deliveryMode === AIRDROP_DELIVERY_MODES.LONG_SLING_TWIN ? 2 : 1.5) : 0;
    drop.pos.x = anchor[0];
    drop.pos.y = Math.max(this._groundYAt(anchor[0], anchor[2]) + 0.45, anchor[1] - slot.cableLengthM + trim);
    drop.pos.z = anchor[2];
    this._syncDropSlingSlot(fl, drop, fl.prevVelX, fl.prevVelZ, {
      cargoX: drop.pos.x, cargoY: drop.pos.y, cargoZ: drop.pos.z, cargoYaw: fl.yaw,
      cargoPitchRad: 0, cargoRollRad: 0, tension01: 1, windX: 0, windZ: 0,
    });
  }

  _applyForcedVariantToSpec(spec, forceModelSlug = null) {
    if (!spec || !forceModelSlug || typeof forceModelSlug !== 'string') return spec;
    const raw = forceModelSlug.trim();
    if (!raw) return spec;
    const variant = AIRDROP_AIRCRAFT_VARIANTS[raw]
      || Object.values(AIRDROP_AIRCRAFT_VARIANTS).find(v => v.slug.toUpperCase() === raw.toUpperCase());
    if (!variant) return spec;
    const keepSortieMode = (
      spec.deliveryMode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT
      || spec.deliveryMode === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING
      || spec.deliveryMode === AIRDROP_DELIVERY_MODES.LONG_SLING_TWIN
      || spec.deliveryMode === AIRDROP_DELIVERY_MODES.DUAL_HOOK_TWIN_SLING
    );
    return {
      ...spec,
      tier: variant.tier,
      tierId: variant.tier,
      legacyTier: variant.legacyTier,
      modelSlug: variant.slug,
      label: variant.slug === 'US_MH47' ? 'MH-47G' : variant.label,
      variantLabel: variant.label,
      fullName: variant.fullName,
      aircraftClass: variant.aircraftClass,
      deliveryMode: keepSortieMode ? spec.deliveryMode : variant.deliveryMode,
      approachAltM: keepSortieMode && Number.isFinite(spec.approachAltM) ? spec.approachAltM : variant.approachAltM,
      dropAltM: keepSortieMode && Number.isFinite(spec.dropAltM) ? spec.dropAltM : variant.dropAltM,
      hoverAltM: keepSortieMode && Number.isFinite(spec.hoverAltM)
        ? spec.hoverAltM
        : (Number.isFinite(variant.hoverAltM) ? variant.hoverAltM : variant.dropAltM),
      decelDistM: variant.decelDistM,
      leadDistM: keepSortieMode && Number.isFinite(spec.leadDistM) ? spec.leadDistM : variant.leadDistM,
      slingLengthM: keepSortieMode && Number.isFinite(spec.slingLengthM) ? spec.slingLengthM : variant.slingLengthM,
      egressTurnRadiusM: variant.egressTurnRadiusM,
      minTurnRadiusM: variant.minTurnRadiusM,
      maxBankDeg: variant.maxBankDeg,
      sourceRef: variant.sourceRef,
    };
  }

  /**
   * 单机多车批量调度：将同批次地面单位挂载到选定（或自动推荐）运输机上，支持固定翼伞降与旋翼双车外挂。
   */
  scheduleAirdropBatch({
    items = [],
    preferredTier = null,
    tier = null,
    forceModelSlug = null,
    beaconPreset = null,
    customYaw = null,
    inboundInfo = null,
    nowSec = 0,
    bypassCargoManifest = false,
  } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      return { ok: false, blocked: false, flightId: null, reason: '空投批次为空' };
    }
    const validItems = items.filter(it => it && it.targetPos && Number.isFinite(it.targetPos.x) && Number.isFinite(it.targetPos.z));
    if (validItems.length === 0) {
      return { ok: false, blocked: false, flightId: null, reason: '缺少有效空投落点' };
    }

    const reqTier = preferredTier || tier || null;
    const { manifest, spec: resolvedSpec } = this._resolveSpecAndManifestForRequest({
      items: validItems,
      count: validItems.length,
      preferredTier: reqTier,
    });
    const spec = this._applyForcedVariantToSpec(resolvedSpec, forceModelSlug);
    const seqIdx = this._peekTierVariantSeq(spec?.tier || reqTier || 'c130');

    if (!bypassCargoManifest && !manifest.fits) {
      return {
        ok: false,
        blocked: false,
        flightId: null,
        reason: manifest.reason || '载具清单与承运运输机不兼容',
      };
    }

    const gate = this.canAcceptAirdrop({
      items: validItems,
      preferredTier: spec.tier,
      count: validItems.length,
      allowMerge: false,
      bypassCargoManifest,
    });
    if (!gate.ok) {
      if (gate.blocked) this._stats.totalRejectedBusy += 1;
      return {
        ok: false,
        blocked: Boolean(gate.blocked),
        flightId: null,
        reason: gate.reason,
        approachCount: gate.approachCount,
        maxApproach: gate.maxApproach,
        reasonCode: gate.reasonCode,
      };
    }

    this._consumeTierVariantSeq(spec.tier);
    const bounds = this.getBounds?.() || DEFAULT_BATTLEFIELD_BOUNDS;
    const simNow = Number.isFinite(nowSec) ? nowSec : 0;
    let sumX = 0;
    let sumZ = 0;
    for (const it of validItems) {
      sumX += it.targetPos.x;
      sumZ += it.targetPos.z;
    }
    const cx = sumX / validItems.length;
    const cz = sumZ / validItems.length;
    const cy = this._groundYAt(cx, cz);

    const baseInbound = inboundInfo || this._computeInboundForSpec(cx, cz, spec, customYaw, bounds, null);
    const stagger = computeAirspaceStaggerSlot(this._activeFlights, spec.tier, { entryEdge: baseInbound.edge });
    const inbound = (!inboundInfo && validItems.length === 1)
      ? this._computeInboundForSpec(cx, cz, spec, customYaw, bounds, stagger)
      : baseInbound;

    const isTandemHeavy = spec.deliveryMode === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING
      || Number(spec.aircraftPerVehicle) === 2;
    let hostFlight = null;
    let wingFlight = null;
    if (isTandemHeavy && validItems.length === 1) {
      const pair = this._createTandemPairFlights(spec, inbound, cx, cz, cy, simNow, stagger);
      hostFlight = pair.leadFlight;
      wingFlight = pair.wingFlight;
    } else {
      hostFlight = this._createFlightInstance(spec, inbound, cx, cz, cy, simNow, stagger);
    }
    const createdDrops = [];

    for (let idx = 0; idx < validItems.length; idx += 1) {
      const it = validItems[idx];
      const itemSpec = resolveAirdropPayloadQuota({
        slug: it.slug || validItems[0].slug,
        iconKind: it.iconKind || validItems[0].iconKind,
        deployCategory: it.deployCategory || validItems[0].deployCategory,
      }, spec.tier, { seqIndex: seqIdx });

      const dropSpec = {
        ...itemSpec,
        tier: spec.tier,
        modelSlug: spec.modelSlug,
        label: spec.label,
        aircraftClass: spec.aircraftClass,
        deliveryMode: spec.deliveryMode,
        cruiseSpeedMps: spec.cruiseSpeedMps,
        dropSpeedMps: spec.dropSpeedMps,
        egressSpeedMps: spec.egressSpeedMps,
        decelDistM: spec.decelDistM,
        leadDistM: spec.leadDistM,
        dropAltM: spec.dropAltM,
        hoverAltM: spec.hoverAltM,
        slingLengthM: spec.slingLengthM,
      };
      const ty = Number.isFinite(it.targetPos.y) ? it.targetPos.y : this._groundYAt(it.targetPos.x, it.targetPos.z);
      this._seq += 1;
      const dropId = `drop_${this._seq}`;
      const globalPreset = this._animationTuning.global.beaconPresetOverride;
      const effPreset = (globalPreset && globalPreset !== 'auto') ? globalPreset : (beaconPreset || it.beaconPreset);
      const chosenPreset = resolveBeaconPresetForFlight(spec, stagger.slotIndex, effPreset);
      const beaconId = this.beaconVfx.createBeacon({
        id: `bcn_${dropId}`,
        targetPos: { x: it.targetPos.x, y: ty, z: it.targetPos.z },
        preset: chosenPreset,
        yaw: Number.isFinite(it.facingYaw) ? it.facingYaw : hostFlight.yaw,
        progress01: 0,
        phase: 'inbound',
      });

      const alongDistM = (it.targetPos.x - hostFlight.spawnX) * hostFlight.dirX
        + (it.targetPos.z - hostFlight.spawnZ) * hostFlight.dirZ;
      const drop = this._createDropRecord({
        dropId,
        hostFlight,
        unitId: it.unitId,
        slug: it.slug || validItems[0].slug,
        spec: dropSpec,
        targetPos: { x: it.targetPos.x, y: ty, z: it.targetPos.z },
        facingYaw: Number.isFinite(it.facingYaw) ? it.facingYaw : hostFlight.yaw,
        beaconId,
        beaconPreset: chosenPreset,
        alongDistM,
        dropIndex: idx,
        totalCount: validItems.length,
      });
      hostFlight.drops.push(drop);
      hostFlight.usedSlots += itemSpec.slotCost;
      this._activeDrops.push(drop);
      this._stats.totalScheduled += 1;
      createdDrops.push(drop);
    }

    hostFlight.drops.sort((a, b) => a.alongDistM - b.alongDistM);
    hostFlight.drops.forEach((d, idx) => {
      d.dropIndex = idx;
      d.etaBaselineSec = Math.max(1.0, this._computeDropRemainSec(d));
    });

    // CH-53 / CH-47 / V-22 / 双车轻载 / 双机协同外挂起飞即刻显形载具（选型 V1 零凭空刷车）
    for (const d of createdDrops) if (d.slingId) this._placeInitialSling(d);
    if (createdDrops[0]?.slingId) this.rotorSlingVfx.stepAndRender(0, simNow, { downwashSources: this._downwashSourcesScratch });

    if (createdDrops.length > 1) {
      this._stats.totalMerged += (createdDrops.length - 1);
    }
    this.onAirdropEvent?.('scheduled', spec, createdDrops[0]?.targetPos || null, {
      flightId: hostFlight.flightId, dropIds: createdDrops.map(d => d.dropId),
      wingmanFlightId: wingFlight?.flightId || null,
      tier: spec.tier,
      deliveryMode: spec.deliveryMode,
    });

    return {
      ok: true,
      blocked: false,
      flightId: hostFlight.flightId,
      wingmanFlightId: wingFlight?.flightId || null,
      tier: spec.tier,
      deliveryMode: spec.deliveryMode,
      aircraftLabel: spec.label,
      modelSlug: spec.modelSlug,
      count: createdDrops.length,
      merged: createdDrops.length > 1,
      etaSec: Number(Math.max(1, createdDrops[0]?.etaBaselineSec || inbound.etaSec).toFixed(1)),
      edge: inbound.edge,
      edgeLabel: inbound.edgeLabel,
      dirX: hostFlight.dirX,
      dirZ: hostFlight.dirZ,
      entryYaw: hostFlight.yaw,
      drops: createdDrops.map(d => ({
        dropId: d.dropId,
        unitId: d.unitId,
        remainSec: Number(this._computeDropRemainSec(d).toFixed(1)),
      })),
    };
  }

  /**
   * 调度单辆地面载具战区空运投送（支持可选 preferredTier 与固定翼走廊同机合单）。
   */
  scheduleAirdrop({
    unitId,
    slug = '',
    iconKind = '',
    deployCategory = '',
    preferredTier = null,
    tier = null,
    forceModelSlug = null,
    beaconPreset = null,
    targetPos,
    facingYaw = 0,
    customYaw = null,
    inboundInfo = null,
    batchFlightId = null,
    allowMerge = true,
    nowSec = 0,
  } = {}) {
    if (!targetPos || !Number.isFinite(targetPos.x) || !Number.isFinite(targetPos.z)) return null;
    const reqTier = preferredTier || tier || null;
    const gate = this.canAcceptAirdrop({
      slug,
      iconKind,
      deployCategory,
      preferredTier: reqTier,
      targetPos,
      count: 1,
      allowMerge,
      batchFlightId,
    });

    if (!gate.ok) {
      if (gate.blocked) this._stats.totalRejectedBusy += 1;
      return {
        ok: false,
        blocked: Boolean(gate.blocked),
        flightId: null,
        dropId: null,
        reason: gate.reason,
        approachCount: gate.approachCount,
        maxApproach: gate.maxApproach,
        reasonCode: gate.reasonCode,
      };
    }

    const baseSpec = gate.spec || resolveAirdropPayloadQuota({ slug, iconKind, deployCategory }, reqTier, { seqIndex: this._peekTierVariantSeq(reqTier || 'c130') });
    const spec = gate.canMerge ? baseSpec : this._applyForcedVariantToSpec(baseSpec, forceModelSlug);
    const bounds = this.getBounds?.() || DEFAULT_BATTLEFIELD_BOUNDS;
    const simNow = Number.isFinite(nowSec) ? nowSec : 0;
    const ty = Number.isFinite(targetPos.y) ? targetPos.y : this._groundYAt(targetPos.x, targetPos.z);

    let hostFlight = gate.canMerge ? gate.hostFlight : null;
    let wingFlight = null;
    let merged = false;
    let inbound = inboundInfo;

    if (hostFlight) {
      merged = true;
      this._stats.totalMerged += 1;
      if (!inbound) {
        inbound = {
          edge: hostFlight.entryEdge || 'E',
          edgeLabel: '同航线',
          dirX: hostFlight.dirX,
          dirZ: hostFlight.dirZ,
          entryYaw: hostFlight.yaw,
          etaSec: 12,
        };
      }
    } else {
      this._consumeTierVariantSeq(spec.tier);
      const baseIn = inboundInfo || this._computeInboundForSpec(targetPos.x, targetPos.z, spec, customYaw, bounds, null);
      const stagger = computeAirspaceStaggerSlot(this._activeFlights, spec.tier, { entryEdge: baseIn.edge });
      inbound = inboundInfo || this._computeInboundForSpec(targetPos.x, targetPos.z, spec, customYaw, bounds, stagger);
      if (spec.deliveryMode === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING || Number(spec.aircraftPerVehicle) === 2) {
        const pair = this._createTandemPairFlights(spec, inbound, targetPos.x, targetPos.z, ty, simNow, stagger);
        hostFlight = pair.leadFlight;
        wingFlight = pair.wingFlight;
      } else {
        hostFlight = this._createFlightInstance(spec, inbound, targetPos.x, targetPos.z, ty, simNow, stagger);
      }
    }

    this._seq += 1;
    const dropId = `drop_${this._seq}`;
    const globalPreset = this._animationTuning.global.beaconPresetOverride;
    const effPreset = (globalPreset && globalPreset !== 'auto') ? globalPreset : beaconPreset;
    const chosenPreset = resolveBeaconPresetForFlight(spec, hostFlight.staggerSlot, effPreset);
    const beaconId = this.beaconVfx.createBeacon({
      id: `bcn_${dropId}`,
      targetPos: { x: targetPos.x, y: ty, z: targetPos.z },
      preset: chosenPreset,
      yaw: Number.isFinite(facingYaw) ? facingYaw : hostFlight.yaw,
      progress01: 0,
      phase: 'inbound',
    });

    const alongDistM = (targetPos.x - hostFlight.spawnX) * hostFlight.dirX
      + (targetPos.z - hostFlight.spawnZ) * hostFlight.dirZ;

    const drop = this._createDropRecord({
      dropId,
      hostFlight,
      unitId,
      slug,
      spec,
      targetPos: { x: targetPos.x, y: ty, z: targetPos.z },
      facingYaw: Number.isFinite(facingYaw) ? facingYaw : hostFlight.yaw,
      beaconId,
      beaconPreset: chosenPreset,
      alongDistM,
      dropIndex: hostFlight.drops.length,
      totalCount: hostFlight.drops.length + 1,
    });

    hostFlight.drops.push(drop);
    hostFlight.usedSlots += spec.slotCost;
    hostFlight.drops.sort((a, b) => a.alongDistM - b.alongDistM);
    hostFlight.drops.forEach((d, idx) => {
      d.dropIndex = idx;
      d.totalCount = hostFlight.drops.length;
    });

    this._activeDrops.push(drop);
    this._stats.totalScheduled += 1;
    drop.etaBaselineSec = Math.max(1.0, this._computeDropRemainSec(drop));

    if (drop.slingId) {
      this._placeInitialSling(drop);
      this.rotorSlingVfx.stepAndRender(0, simNow, { downwashSources: this._downwashSourcesScratch });
    }

    this.onAirdropEvent?.('scheduled', spec, drop.targetPos, {
      flightId: hostFlight.flightId, dropIds: [drop.dropId],
      wingmanFlightId: wingFlight?.flightId || null,
      tier: spec.tier,
      deliveryMode: spec.deliveryMode,
    });

    const remainSec = Number(this._computeDropRemainSec(drop).toFixed(1));
    return {
      ok: true,
      blocked: false,
      flightId: hostFlight.flightId,
      wingmanFlightId: wingFlight?.flightId || null,
      dropId,
      tier: spec.tier,
      deliveryMode: spec.deliveryMode,
      aircraftLabel: spec.label,
      modelSlug: spec.modelSlug,
      merged,
      etaSec: remainSec,
      edge: inbound.edge,
      edgeLabel: inbound.edgeLabel,
      dirX: hostFlight.dirX,
      dirZ: hostFlight.dirZ,
      entryYaw: hostFlight.yaw,
    };
  }

  /** 取消并清理指定单位的在途空投任务；若所属运输机已无剩余载荷则立刻切离场折返。 */
  cancelUnitAirdrop(unitId) {
    if (!unitId) return false;
    let cancelled = false;
    for (let i = this._activeDrops.length - 1; i >= 0; i -= 1) {
      const d = this._activeDrops[i];
      if (!d || d.unitId !== unitId) continue;
      this._disposeDropVisuals(d);
      d.phase = 'done';
      this._activeDrops.splice(i, 1);
      this.onAirdropEvent?.('cancelled', d.spec, d.targetPos, { flightId: d.flightId, dropId: d.dropId });
      cancelled = true;
    }
    for (let i = this._activeFlights.length - 1; i >= 0; i -= 1) {
      const fl = this._activeFlights[i];
      if (!fl || !Array.isArray(fl.drops)) continue;
      const before = fl.drops.length;
      fl.drops = fl.drops.filter(d => d && d.unitId !== unitId);
      if (fl.drops.length !== before) {
        fl.usedSlots = fl.drops.reduce((acc, item) => acc + (item?.spec?.slotCost || 0), 0);
        if (fl.drops.length === 0 && !fl.isEgressing) {
          this.rotorSlingVfx?.clearRampState?.(fl.flightId);
          this._beginFlightEgress(fl);
        }
      }
    }
    if (cancelled) {
      this.rotorSlingVfx?.stepAndRender(0, undefined, { downwashSources: this._downwashSourcesScratch });
      this.beaconVfx?.update(0);
    }
    return cancelled;
  }

  _beginDropRelease(flight, drop) {
    drop.released = true;
    if (drop.deliveryMode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT) {
      drop.phase = 'lapes_slide';
      drop.phaseAgeSec = 0;
      drop.facingYaw = flight.yaw;
      const tailX = flight.pos.x - flight.dirX * 10.0;
      const tailZ = flight.pos.z - flight.dirZ * 10.0;
      const tailGy = this._groundYAt(tailX, tailZ);
      const slideY = Math.max(tailGy + 0.15, Math.min(tailGy + 3.2, flight.pos.y - 1.2));
      drop.pos.x = tailX;
      drop.pos.y = slideY;
      drop.pos.z = tailZ;
      drop.lapesStartX = tailX;
      drop.lapesStartY = slideY;
      drop.lapesStartZ = tailZ;
      drop.lapesSlideDurSec = LAPES_SLIDE_DEFAULTS.slideDurationSec;
      drop.lapesSpeedMps = Math.max(22.0, flight.speedMps * 0.62);
      drop.vy = 0;
      flight.pitchDeg = clamp(flight.pitchDeg + 3.8, -6, 16);
      flight.pitchRad = -flight.pitchDeg * DEG2RAD;
      const payload = this.onPayloadRelease?.(drop.unitId) || null;
      if (this.parachuteVfx) {
        drop.visual = this.parachuteVfx.createDropVisual(drop, payload?.node || null);
      }
      this.onAirdropEvent?.('lapes_extract_release', drop.spec, drop.pos, { dropId: drop.dropId, flightId: flight.flightId });
      return;
    }

    drop.phase = 'drogue';
    drop.phaseAgeSec = 0;

    const rigSpec = drop.rigSpec || resolveDropRigSpec(drop.spec?.payloadClass);
    const tailX = flight.pos.x - flight.dirX * 12;
    const tailZ = flight.pos.z - flight.dirZ * 12;
    const tailY = flight.pos.y - 1.8;
    drop.pos.x = tailX;
    drop.pos.y = tailY;
    drop.pos.z = tailZ;
    drop.vy = -rigSpec.drogueFallMps;

    const dtx = drop.targetPos.x - tailX;
    const dtz = drop.targetPos.z - tailZ;
    drop.velX = dtx * 0.9;
    drop.velZ = dtz * 0.9;

    flight.pitchDeg = clamp(flight.pitchDeg + 3.2, -12, 16);
    flight.pitchRad = -flight.pitchDeg * DEG2RAD;

    const payload = this.onPayloadRelease?.(drop.unitId) || null;
    if (this.parachuteVfx) {
      drop.visual = this.parachuteVfx.createDropVisual(drop, payload?.node || null);
    }
    this.onAirdropEvent?.('drogue_release', drop.spec, drop.pos, { dropId: drop.dropId, flightId: flight.flightId });
  }

  _finishDropTouchdown(drop, nowSec = 0) {
    if (drop.beaconId) {
      this.beaconVfx?.triggerBeaconTouchdown?.(drop.beaconId);
    }

    const isParachute = drop.deliveryMode === AIRDROP_DELIVERY_MODES.PARACHUTE;
    const isLapes = drop.deliveryMode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT;
    if (isLapes) {
      drop.pos.x = drop.targetPos.x;
      drop.pos.y = drop.targetPos.y;
      drop.pos.z = drop.targetPos.z;
      drop.vy = 0;
      drop.lapesSpeedMps = 0;
      drop.vehTiltX = 0;
      drop.vehTiltZ = 0;
      drop.rocketActive = false;
      drop.rocketIntensity = 0;
      if (this.parachuteVfx) {
        this.parachuteVfx.releaseVehicleOnTouchdown(drop.visual, drop.targetPos, drop.facingYaw);
      }
      drop.phase = 'lapes_fade';
      drop.phaseAgeSec = 0;
    } else if (isParachute) {
      const rigSpec = drop.rigSpec || resolveDropRigSpec(drop.spec?.payloadClass);
      const power = rigSpec.tier === 'heavy' ? 1.25 : rigSpec.tier === 'medium' ? 0.98 : 0.78;
      const w = sampleAirdropWind(drop.targetPos.x, 2.0, drop.targetPos.z, nowSec, this._windConfig);

      drop.pos.x = drop.targetPos.x;
      drop.pos.y = drop.targetPos.y;
      drop.pos.z = drop.targetPos.z;
      drop.vy = 0;
      drop.rocketActive = false;
      drop.rocketIntensity = 0;
      drop.vehCompressVy = this._retroEnabled ? -3.4 : -6.2;
      drop.vehTiltX = 0;
      drop.vehTiltZ = 0;
      drop.ventEmitAcc = 0.045;
      drop.cutawayFired = true;
      drop.cutawayFlashAgeSec = 0;
      drop.cutawayPos = [drop.targetPos.x, drop.targetPos.y + rigSpec.riserHeight, drop.targetPos.z];

      if (this.parachuteVfx) {
        if (!drop.dustBurstDone) {
          drop.dustBurstDone = true;
          this.parachuteVfx.spawnBlastRing(drop.targetPos.x, drop.targetPos.z, drop.targetPos.y, this._retroEnabled ? 0.95 : 0.72, w);
          this.parachuteVfx.spawnSmokeDome(drop.targetPos.x, drop.targetPos.z, drop.targetPos.y, this._retroEnabled ? power : 0.65, w);
        } else if (this._retroEnabled) {
          this.parachuteVfx.spawnBlastRing(drop.targetPos.x, drop.targetPos.z, drop.targetPos.y, 0.72, w, 14);
          this.parachuteVfx.spawnSmokeDome(drop.targetPos.x, drop.targetPos.z, drop.targetPos.y, 0.85, w, 14);
        }
        this.parachuteVfx.triggerTouchdownVisual(drop, w);
        this.parachuteVfx.releaseVehicleOnTouchdown(drop.visual, drop.targetPos, drop.facingYaw);
      }

      drop.phase = 'touchdown_fade';
      drop.phaseAgeSec = 0;
    } else {
      drop.pos.x = drop.targetPos.x;
      drop.pos.y = drop.targetPos.y;
      drop.pos.z = drop.targetPos.z;
      drop.vy = 0;
      drop.released = true;
      drop.unhooked = true;
      drop.phase = 'done';
      drop.phaseAgeSec = 0;
    }

    this.onPayloadTouchdown?.(drop.unitId, drop.targetPos, drop.facingYaw);
    this.onTouchdownSfx?.(drop.spec, drop.targetPos);
    this.onAirdropEvent?.('touchdown', drop.spec, drop.targetPos, {
      retroEnabled: isParachute ? Boolean(this._retroEnabled) : false,
      deliveryMode: drop.deliveryMode,
      flightId: drop.flightId,
      dropId: drop.dropId,
    });
    this._stats.totalCompleted += 1;
  }

  _disposeDropVisuals(drop) {
    if (drop.beaconId) {
      this.beaconVfx?.removeBeacon?.(drop.beaconId);
      drop.beaconId = null;
    }
    if (drop.slingId) {
      this.rotorSlingVfx?.removeSlingSlot?.(drop.slingId);
      drop.slingId = null;
    }
    if (drop.visual) {
      this.parachuteVfx?.disposeDropVisual?.(drop.visual);
      drop.visual = null;
    }
  }

  _disposeFlight(flight) {
    flight.disposed = true;
    this.rotorSlingVfx?.clearRampState?.(flight.flightId);
    for (const d of (flight.drops || [])) {
      if (d?.slingId) {
        this.rotorSlingVfx?.removeSlingSlot?.(d.slingId);
        d.slingId = null;
      }
    }
    if (flight.rotorRig) {
      flight.rotorRig.dispose?.();
      flight.rotorRig = null;
    }
    if (flight.node) {
      flight.node.removeFromParent?.();
      if (!flight.realModelLoaded && flight.visualChild) {
        flight.visualChild.traverse?.(obj => {
          obj.geometry?.dispose?.();
          if (Array.isArray(obj.material)) obj.material.forEach(m => m?.dispose?.());
          else obj.material?.dispose?.();
        });
      }
      flight.node = null;
    }
    flight.visualChild = null;
  }

  _stepChuteKinematics(d, dt, nowSec) {
    const spec = d.rigSpec;
    const riserX = d.pos.x;
    const riserZ = d.pos.z;
    const arm = spec.rigLen - spec.riserHeight;
    const centers = [];
    for (let ci = 0; ci < spec.chuteCount; ci += 1) {
      const ch = d.chutes[ci];
      const mnt = getChuteMounting(spec, ci);
      const targetTx = Math.sin(nowSec * (1.8 + ci * 0.47) + ch.breathPhase) * 0.032;
      const targetTz = Math.cos(nowSec * (1.5 + ci * 0.53) + ch.breathPhase) * 0.032;
      ch.tiltVx += ((targetTx - ch.tiltX) * 20.0 - ch.tiltVx * 4.2) * dt;
      ch.tiltVz += ((targetTz - ch.tiltZ) * 20.0 - ch.tiltVz * 4.2) * dt;
      ch.tiltX += ch.tiltVx * dt;
      ch.tiltZ += ch.tiltVz * dt;

      const ax = mnt.ax + d.canopyYawX + ch.tiltX;
      const az = mnt.az + d.canopyYawZ + ch.tiltZ;
      const dirX = -Math.sin(az);
      const dirZ = Math.sin(ax) * Math.cos(az);
      centers.push([riserX + dirX * arm, riserZ + dirZ * arm]);
    }
    const minSep = spec.chuteRadius * 1.92;
    for (let i = 0; i < spec.chuteCount; i += 1) {
      for (let j = i + 1; j < spec.chuteCount; j += 1) {
        const dx = centers[j][0] - centers[i][0];
        const dz = centers[j][1] - centers[i][1];
        const dist = Math.hypot(dx, dz) || 0.001;
        if (dist < minSep) {
          const push = ((minSep - dist) / minSep) * 1.65 * dt;
          const nx = dx / dist;
          const nz = dz / dist;
          d.chutes[i].tiltVz += nx * push;
          d.chutes[i].tiltVx -= nz * push;
          d.chutes[j].tiltVz -= nx * push;
          d.chutes[j].tiltVx += nz * push;
        }
      }
    }
  }

  _stepFixedWingApproach(fl, dt) {
    const nextDrop = fl.drops.find(d => d && !d.released);
    const remainToFirst = nextDrop ? Math.max(0, (nextDrop.alongDistM - fl.spec.leadDistM) - fl.traveledM) : 0;
    const decelRatio = clamp(remainToFirst / Math.max(100, fl.spec.decelDistM || 650), 0, 1);
    const desiredSpeed = lerp(fl.spec.dropSpeedMps, fl.spec.cruiseSpeedMps, decelRatio);
    fl.speedMps = lerp(fl.speedMps, desiredSpeed, Math.min(1, dt * 2.4));

    const moveStep = fl.speedMps * dt;
    fl.traveledM += moveStep;
    fl.pos.x += fl.dirX * moveStep;
    fl.pos.z += fl.dirZ * moveStep;

    const refDrop = nextDrop || fl.drops[0];
    const baseTargetY = refDrop?.targetPos?.y || 0;
    const isLapes = fl.deliveryMode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT;
    const desiredAltY = isLapes
      ? lerp(baseTargetY + (fl.spec.dropAltM || LAPES_SLIDE_DEFAULTS.approachAglM), baseTargetY + Math.min(fl.approachAltM, 46), decelRatio)
      : lerp(baseTargetY + fl.spec.dropAltM, baseTargetY + fl.approachAltM, decelRatio);
    const altDiff = desiredAltY - fl.pos.y;
    fl.pos.y += altDiff * Math.min(1, dt * (isLapes ? 3.2 : 2.2));
    if (isLapes) {
      const groundHere = this._groundYAt(fl.pos.x, fl.pos.z);
      fl.pos.y = Math.max(groundHere + 4.5, fl.pos.y);
    }
    const pt = this._getProfileTuning(fl.profileKey || resolveProfileKeyForFlight(fl.spec));
    const defPt = DEFAULT_AIRDROP_ANIMATION_TUNING.profiles[fl.profileKey || 'c130'];
    fl.targetPitchDeg = Math.abs(pt.approachPitchDeg - defPt.approachPitchDeg) > 1e-4
      ? pt.approachPitchDeg
      : (isLapes ? clamp(altDiff * 0.20 + 2.4, -2.5, 5.0) : clamp(altDiff * 0.22, -4.5, 5.0));
    fl.pitchDeg = lerp(fl.pitchDeg, fl.targetPitchDeg, Math.min(1, dt * (pt.pitchDampRate || 5.0)));
    fl.rollDeg = lerp(fl.rollDeg, 0, Math.min(1, dt * 5.0));
    fl.pitchRad = -fl.pitchDeg * DEG2RAD;
    fl.downwashIntensity = 0;

    for (const d of fl.drops) {
      if (!d || d.released) continue;
      if (fl.traveledM >= (d.alongDistM - fl.spec.leadDistM)) {
        if ((fl.simAgeSec - fl.lastReleaseSimAgeSec) >= (MIN_RELEASE_INTERVAL_SEC - 1e-4)) {
          this._beginDropRelease(fl, d);
          fl.lastReleaseAlongM = fl.traveledM;
          fl.lastReleaseSimAgeSec = fl.simAgeSec;
          break;
        }
      }
    }
    if (fl.drops.every(d => !d || d.released)) {
      this._beginFlightEgress(fl);
    }
  }

  _stepRotorcraftInbound(fl, dt, simClock) {
    const activeDrop = fl.drops[fl.deliverDropIndex] || fl.drops.find(d => d && !d.released);
    if (!activeDrop) {
      this._beginFlightEgress(fl);
      return;
    }

    const mode = fl.deliveryMode;
    const isTiltrotor = fl.aircraftClass === 'tiltrotor';
    const isRamp = mode === AIRDROP_DELIVERY_MODES.SPECOPS_RAMP;
    const spec = fl.spec;
    const prof = resolveSlingProfileSpec(mode);
    const pKey = fl.profileKey || resolveProfileKeyForFlight(spec);
    const pt = this._getProfileTuning(pKey);
    const defPt = DEFAULT_AIRDROP_ANIMATION_TUNING.profiles[pKey];
    const kinProf = resolveRotorKinematicsProfile(pKey);
    const anchorLead = isRamp ? (pt.rampAnchorLeadM ?? RAMP_ANCHOR_LEAD_M) : 0;

    // MH-47G 尾舱在机尾 (-fwd)；双机协同横偏锁死进场走廊法向，防止 fl.yaw 追踪编置导致轨迹反馈折角
    const tandemLatX = fl.tandemRole === 'left' ? (fl.dirZ * (fl.tandemHalfSpacingM || 0)) : 0;
    const tandemLatZ = fl.tandemRole === 'left' ? (-fl.dirX * (fl.tandemHalfSpacingM || 0)) : 0;
    const aimX = activeDrop.targetPos.x + fl.dirX * anchorLead + tandemLatX;
    const aimZ = activeDrop.targetPos.z + fl.dirZ * anchorLead + tandemLatZ;
    const dx = aimX - fl.pos.x;
    const dz = aimZ - fl.pos.z;
    const distXZ = Math.hypot(dx, dz);
    const groundHere = this._groundYAt(fl.pos.x, fl.pos.z);

    if (fl.flightPhase !== 'hover_deliver') {
      const convertTriggerDist = Math.abs(pt.decelDistM - defPt.decelDistM) > 1e-4
        ? pt.decelDistM
        : (isTiltrotor ? V22_CONVERT_DIST_M : (spec.decelDistM || kinProf.nearBlendStartM));
      if (distXZ <= convertTriggerDist) {
        if (isTiltrotor && !fl.tiltConvertedToHover) {
          fl.tiltConvertedToHover = true;
          fl.flightPhase = 'transition';
          fl.stage = 'transition';
          this.onAirdropEvent?.('tiltrotor_convert', fl.spec, { ...fl.pos }, {
            flightId: fl.flightId,
            fromDeg: Number((fl.tiltDeg || 0).toFixed(1)),
            toDeg: 96,
            direction: 'to_hover',
          });
        } else if (!isTiltrotor && fl.flightPhase === 'approach') {
          fl.flightPhase = 'flare';
          fl.stage = 'flare';
        }
      }

      const kin = computeRotorApproachKinematics({
        distXZ,
        currentSpeedMps: fl.speedMps,
        cruiseSpeedMps: spec.cruiseSpeedMps,
        decelDistM: convertTriggerDist,
        profileKey: pKey,
        isTiltrotor,
        approachPitchDeg: pt.approachPitchDeg,
        flarePitchDeg: pt.flarePitchDeg,
        hoverPitchDeg: pt.hoverPitchDeg,
        dt,
      });
      fl.speedMps = kin.speedMps;

      if (distXZ > 0.25) {
        const moveStep = Math.min(distXZ, fl.speedMps * dt);
        const dirX = dx / distXZ;
        const dirZ = dz / distXZ;
        fl.pos.x += dirX * moveStep;
        fl.pos.z += dirZ * moveStep;
        fl.traveledM += moveStep;
        fl.yaw = lerpAngleRad(fl.yaw, Math.atan2(dirX, dirZ), Math.min(1, dt * 4.5));
      }

      const hoverOffsetM = isRamp ? 0 : (fl.tierRank * 3.5);
      const baseHoverAlt = Math.abs(pt.dropAltM - defPt.dropAltM) > 1e-4 ? pt.dropAltM : (isRamp ? prof.hoverAglM : spec.hoverAltM);
      const targetHoverY = activeDrop.targetPos.y + baseHoverAlt + hoverOffsetM;
      const desiredY = lerp(activeDrop.targetPos.y + fl.approachAltM, targetHoverY, smoothstep(0.10, 0.96, kin.decelU));
      const safeFloor = groundHere + (isRamp ? 1.55 : (isTiltrotor ? Math.min(11.5, baseHoverAlt) : Math.min(18.0, baseHoverAlt)));
      fl.pos.y = Math.max(safeFloor, lerp(fl.pos.y, Math.max(safeFloor, desiredY), Math.min(1, dt * 2.4)));

      if (isTiltrotor) {
        const corr = computeTiltrotorConversionCorridor({
          distXZ, decelDistM: convertTriggerDist, speedMps: fl.speedMps,
          hasExternalSling: Boolean(activeDrop?.slingId), currentTiltDeg: fl.tiltDeg, dt,
          rateScale: pt.v22InboundTiltRate / defPt.v22InboundTiltRate,
        });
        fl.tiltDeg = corr.tiltDeg;
        fl.targetPitchDeg = corr.targetPitchDeg;
      } else {
        fl.targetPitchDeg = kin.targetPitchDeg;
      }
      fl.pitchDeg = stepSlewLimitedValue(fl.pitchDeg, fl.targetPitchDeg, kinProf.maxPitchRateDeg, pt.pitchDampRate || 4.2, dt);
      fl.rollDeg = stepSlewLimitedValue(fl.rollDeg, 0, kinProf.maxRollRateDeg, 4.5, dt);

      const agl = Math.max(0, fl.pos.y - groundHere);
      const rotorAct = isTiltrotor ? Math.sin(clamp(fl.tiltDeg, 0, 90) * DEG2RAD) : 1.0;
      fl.downwashIntensity = computeDownwashGroundIntensity(agl, pt.downwashMaxAltM, pt.downwashGain, rotorAct);

      if (kin.shouldEnterHover) {
        fl.flightPhase = 'hover_deliver';
        fl.stage = 'hover';
        fl.hoverSubPhase = 'settle';
        fl.hoverBaseAltM = Math.max(safeFloor, targetHoverY);
        fl.deliverPhaseAgeSec = 0;
        fl.rampDeployedEventSent = false;
        activeDrop.phase = 'hover_deliver';
        activeDrop.phaseAgeSec = 0;
        activeDrop.deliverProgressSec = 0;
        activeDrop.deliverStartX = activeDrop.pos.x;
        activeDrop.deliverStartY = activeDrop.pos.y;
        activeDrop.deliverStartZ = activeDrop.pos.z;
        activeDrop.deliverStartYaw = activeDrop.facingYaw;
        activeDrop.deliverStartCableSet = false;
      }
      if (fl.tandemRole === 'left') this._syncTandemWingman(fl);
    } else {
      // hover_deliver 五段式悬停精准投送阶段（settle -> lower -> slack -> clear）
      fl.deliverPhaseAgeSec += dt;

      const positioned = distXZ <= 4.5;
      const creepTarget = distXZ > 0.35 ? clamp(distXZ * 1.4, 0.5, 10.0) : 0;
      fl.speedMps = lerp(fl.speedMps, creepTarget, Math.min(1, dt * 4.5));
      if (!positioned) {
        const step = Math.min(distXZ, Math.max(2.0, fl.speedMps) * dt);
        fl.pos.x += (dx / distXZ) * step;
        fl.pos.z += (dz / distXZ) * step;
      } else {
        fl.pos.x = lerp(fl.pos.x, aimX, Math.min(1, dt * 3.8));
        fl.pos.z = lerp(fl.pos.z, aimZ, Math.min(1, dt * 3.8));
      }
      fl.yaw = lerpAngleRad(fl.yaw, Math.atan2(fl.dirX, fl.dirZ), Math.min(1, dt * 4.0));

      const hoverOffsetM = isRamp ? 0 : (fl.tierRank * 3.5);
      const baseHoverAlt = Math.abs(pt.dropAltM - defPt.dropAltM) > 1e-4 ? pt.dropAltM : (isRamp ? prof.hoverAglM : spec.hoverAltM);
      const hoverAlt = isRamp ? (activeDrop.targetPos.y + baseHoverAlt) : (activeDrop.targetPos.y + baseHoverAlt + hoverOffsetM);
      fl.hoverBaseAltM = fl.hoverBaseAltM > 0 ? lerp(fl.hoverBaseAltM, hoverAlt, Math.min(1, dt * 3.5)) : hoverAlt;
      if (isTiltrotor) fl.tiltDeg = stepSlewLimitedValue(fl.tiltDeg, 90, 28, 5.5, dt);

      const agl = Math.max(0, fl.pos.y - groundHere);
      fl.downwashIntensity = computeDownwashGroundIntensity(agl, pt.downwashMaxAltM, pt.downwashGain, 1.0);

      if (isRamp) {
        if (positioned) activeDrop.deliverProgressSec = (activeDrop.deliverProgressSec || 0) + dt;
        const choreo = resolveRampHoverChoreography({
          progSec: activeDrop.deliverProgressSec || 0,
          settleSec: kinProf.settleSec,
          deploySec: pt.rampDeploySec || RAMP_DEPLOY_SEC,
          unloadEndSec: pt.rampUnloadSec || RAMP_UNLOAD_END_SEC,
          closeSec: pt.rampCloseSec || RAMP_CLOSE_SEC,
          clearSec: kinProf.clearSec,
          clearClimbM: kinProf.clearClimbM,
        });
        const ej = computeMh47RampEjectionKinematics(choreo, { baseHoverPitchDeg: pt.hoverPitchDeg });
        fl.hoverSubPhase = choreo.subPhase;
        const bob = computeHoverMicroBob(fl.deliverPhaseAgeSec, choreo.inUnload || choreo.subPhase === 'clear' ? 0.35 : 0.75, pKey);
        fl.pos.y = lerp(fl.pos.y, fl.hoverBaseAltM + choreo.clearClimbOffsetM + ej.aircraftHeaveOffsetM + bob.dy, Math.min(1, dt * 4.5));
        fl.targetPitchDeg = ej.aircraftPitchDeg + bob.dPitchDeg;
        fl.pitchDeg = stepSlewLimitedValue(fl.pitchDeg, fl.targetPitchDeg, kinProf.maxPitchRateDeg, pt.pitchDampRate || 4.5, dt);
        fl.rollDeg = stepSlewLimitedValue(fl.rollDeg, bob.dRollDeg, kinProf.maxRollRateDeg, 4.5, dt);

        if (choreo.subPhase === 'ramp_deploy' && !fl.rampDeployedEventSent) {
          fl.rampDeployedEventSent = true;
          this.onAirdropEvent?.('heli_ramp_deploy', activeDrop.spec, activeDrop.targetPos, { flightId: fl.flightId, dropId: activeDrop.dropId, hoverAltM: baseHoverAlt });
        }
        fl.rampOpen01 = choreo.rampOpen01;
        if (choreo.inUnload && !activeDrop.released) {
          if (!activeDrop.payloadAttached) {
            const payload = this.onPayloadRelease?.(activeDrop.unitId) || null;
            activeDrop.payloadNode = payload?.node || null;
            activeDrop.payloadAttached = true;
          }
          const fwdX = Math.sin(fl.yaw), fwdZ = Math.cos(fl.yaw);
          const ux = lerp(fl.pos.x - fwdX * 5.0, activeDrop.targetPos.x, ej.progress01);
          const uz = lerp(fl.pos.z - fwdZ * 5.0, activeDrop.targetPos.z, ej.progress01);
          const uy = this._groundYAt(ux, uz) + ej.cabinLiftM;
          activeDrop.pos.x = ux; activeDrop.pos.y = uy; activeDrop.pos.z = uz;
          if (activeDrop.payloadNode) {
            activeDrop.payloadNode.visible = true;
            activeDrop.payloadNode.position?.set?.(ux, uy, uz);
            if (activeDrop.payloadNode.rotation) {
              activeDrop.payloadNode.rotation.order = 'YXZ';
              activeDrop.payloadNode.rotation.set(ej.vehiclePitchRad, wrapAngleRad(fl.yaw + Math.PI), 0);
            }
          }
          if (ej.wheelOffRamp && !activeDrop.rampExitDustDone) {
            activeDrop.rampExitDustDone = true;
            this.rotorSlingVfx?.spawnTouchdownDustBurst?.(ux, uz, this._groundYAt(ux, uz), 1.15);
          }
        }
        if (choreo.shouldReleasePayload && !activeDrop.released) {
          activeDrop.facingYaw = wrapAngleRad(fl.yaw + Math.PI);
          this.rotorSlingVfx?.spawnTouchdownDustBurst?.(activeDrop.targetPos.x, activeDrop.targetPos.z, activeDrop.targetPos.y, 1.05);
          this._finishDropTouchdown(activeDrop, simClock);
        }
        if (choreo.readyForEgress) {
          fl.rampOpen01 = 0;
          this.rotorSlingVfx?.clearRampState?.(fl.flightId);
          this._beginFlightEgress(fl);
          return;
        }
        this.rotorSlingVfx?.updateRampState?.(fl.flightId, {
          active: true, x: fl.pos.x, y: fl.pos.y, z: fl.pos.z, yaw: fl.yaw,
          pitchDeg: fl.pitchDeg, rollDeg: fl.rollDeg, rampOpen01: fl.rampOpen01,
          groundY: groundHere, propwashStrength: ej.propwashGain * ((pt.rampPropwashGain ?? 1.15) / 1.15),
        });
      } else {
        if (!activeDrop.payloadAttached) this._tryAttachSlingPayload(activeDrop);
        if (!activeDrop.deliverStartCableSet) {
          activeDrop.deliverStartCableSet = true;
          activeDrop.deliverStartX = activeDrop.pos.x; activeDrop.deliverStartY = activeDrop.pos.y; activeDrop.deliverStartZ = activeDrop.pos.z;
          activeDrop.deliverStartYaw = Number.isFinite(activeDrop.currentCargoYaw) ? activeDrop.currentCargoYaw : fl.yaw;
          activeDrop.deliverProgressSec = 0;
        }
        if (positioned) activeDrop.deliverProgressSec = (activeDrop.deliverProgressSec || 0) + dt;

        const isTandemDrop = activeDrop.deliveryMode === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING && fl.tandemPartnerRef;
        const slot = activeDrop.slingId ? this.rotorSlingVfx?._slingById?.get?.(activeDrop.slingId) : null;
        const targetFloorY = activeDrop.targetPos.y + 0.02;
        const fixedSlingLen = isTandemDrop ? (activeDrop.spec?.slingLengthM || 24.0) : Math.max(4.5, pt.slingLengthM > 0 ? pt.slingLengthM : (activeDrop.spec?.slingLengthM || prof.cableLengthM || 12.0));
        const touchHoverAgl = isTandemDrop ? Math.max(21.5, fixedSlingLen - 4.2) : (isTiltrotor ? Math.max(7.6, fixedSlingLen + 0.35) : Math.max(9.8, fixedSlingLen + 0.35));
        const lowerDescentM = Math.max(0, (fl.hoverBaseAltM - targetFloorY) - touchHoverAgl);
        const choreo = resolveSlingHoverChoreography({
          progSec: activeDrop.deliverProgressSec || 0, settleSec: kinProf.settleSec,
          lowerSec: Math.max(0.25, pt.hoverDeliverSec || kinProf.defaultLowerSec), slackSec: kinProf.slackSec,
          clearSec: kinProf.clearSec, clearClimbM: kinProf.clearClimbM, lowerDescentM, slackDipM: isTandemDrop ? 0.45 : kinProf.slackDipM,
        });
        fl.hoverSubPhase = choreo.subPhase;
        if (fl.unhookLiftImpulseY > 0.01 && fl.unhookLiftAgeSec < 0.90) fl.unhookLiftAgeSec += dt;
        const bounce = computeUnhookCollectiveBounce(fl.unhookLiftAgeSec, fl.unhookLiftImpulseY);
        const bob = computeHoverMicroBob(fl.deliverPhaseAgeSec, choreo.bobWeight01, pKey);
        fl.pos.y = lerp(fl.pos.y, fl.hoverBaseAltM + choreo.hoverAltOffsetM + bob.dy + bounce.offsetY, Math.min(1, dt * 4.5));
        fl.targetPitchDeg = pt.hoverPitchDeg + bob.dPitchDeg + bounce.pitchDeltaDeg;
        fl.pitchDeg = stepSlewLimitedValue(fl.pitchDeg, fl.targetPitchDeg, kinProf.maxPitchRateDeg, pt.pitchDampRate || 4.5, dt);
        fl.rollDeg = stepSlewLimitedValue(fl.rollDeg, bob.dRollDeg, kinProf.maxRollRateDeg, 4.5, dt);
        if (isTandemDrop) this._syncTandemWingman(fl);

        const hw = sampleAirdropWind(activeDrop.pos.x, Math.max(0, fl.pos.y - groundHere), activeDrop.pos.z, simClock, this._windConfig);
        const hvx = Math.sin(fl.yaw) * fl.speedMps; const hvz = Math.cos(fl.yaw) * fl.speedMps;
        const easeU = choreo.lowerEase01;
        let curX; let curY; let curZ; let curYaw;
        if (choreo.subPhase === 'settle' && slot && !activeDrop.released) {
          const hkRef = this._getDropPendulumAnchor(fl, activeDrop);
          stepSlingPendulum(slot.pendulum, {
            accelX: fl.accelX, accelZ: fl.accelZ, velX: hvx, velZ: hvz, windX: hw.x, windZ: hw.z,
            slingLenM: fixedSlingLen, pendantRatio: (isTandemDrop || slot.rig?.harnessType === 'cradle_h_frame') ? 0.78 : 0.24,
            yaw: fl.yaw, dt, maxPitchRad: pt.pendulumMaxPitchDeg * DEG2RAD, maxRollRad: pt.pendulumMaxRollDeg * DEG2RAD,
            damping: pt.pendulumDamping, dragGain: pt.pendulumDragGain,
            allowYawSway: !isTandemDrop && mode !== AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING, hoverSettle: true,
          });
          curX = hkRef[0] + slot.pendulum.offsetX; curZ = hkRef[2] + slot.pendulum.offsetZ;
          curY = Math.max(targetFloorY + 0.85, hkRef[1] + slot.pendulum.offsetY);
          curYaw = wrapAngleRad(fl.yaw + slot.pendulum.yawOffset);
          activeDrop.deliverStartX = curX; activeDrop.deliverStartY = curY; activeDrop.deliverStartZ = curZ;
          activeDrop.deliverStartYaw = curYaw; activeDrop.currentCargoYaw = curYaw;
          activeDrop.vehTiltX = slot.pendulum.pitchRad; activeDrop.vehTiltZ = slot.pendulum.rollRad;
        } else {
          if (slot?.pendulum) slot.pendulum.apexValid = false;
          curX = lerp(activeDrop.deliverStartX, activeDrop.targetPos.x, easeU);
          curZ = lerp(activeDrop.deliverStartZ, activeDrop.targetPos.z, easeU);
          curY = lerp(Math.max(targetFloorY + 1.0, activeDrop.deliverStartY), targetFloorY, easeU);
          curYaw = lerpAngleRad(activeDrop.deliverStartYaw, activeDrop.facingYaw, easeU);
          activeDrop.currentCargoYaw = curYaw;
        }
        if (!activeDrop.released) { activeDrop.pos.x = curX; activeDrop.pos.y = curY; activeDrop.pos.z = curZ; }
        if ((choreo.subPhase === 'slack' || choreo.shouldTriggerUnhook) && !activeDrop.dustBurstDone) {
          activeDrop.dustBurstDone = true;
          this.rotorSlingVfx?.spawnTouchdownDustBurst?.(activeDrop.targetPos.x, activeDrop.targetPos.z, activeDrop.targetPos.y, isTiltrotor ? 1.35 : 0.95);
          this.onAirdropEvent?.('cargo_touchdown', activeDrop.spec, activeDrop.targetPos, {
            flightId: fl.flightId, dropId: activeDrop.dropId, deliveryMode: activeDrop.deliveryMode,
            tier: fl.tier, cargoClass: activeDrop.spec?.payloadClass,
          });
        }
        if (activeDrop.slingId) {
          let cargoPatch = null;
          if (!activeDrop.released) {
            cargoPatch = this._slingCargoTmp;
            cargoPatch.cargoX = curX; cargoPatch.cargoY = curY; cargoPatch.cargoZ = curZ; cargoPatch.cargoYaw = curYaw;
            cargoPatch.cargoPitchRad = activeDrop.vehTiltX * (1 - easeU); cargoPatch.cargoRollRad = activeDrop.vehTiltZ * (1 - easeU);
            cargoPatch.tension01 = choreo.tension01; cargoPatch.windX = hw.x; cargoPatch.windZ = hw.z;
          }
          this._syncDropSlingSlot(fl, activeDrop, hvx, hvz, cargoPatch, 0.5);
        }

        if (choreo.shouldTriggerUnhook && !activeDrop.released) {
          if (activeDrop.slingId) this.rotorSlingVfx?.releasePayloadNode?.(activeDrop.slingId, activeDrop.targetPos, activeDrop.facingYaw);
          this.onAirdropEvent?.('sling_unhook', activeDrop.spec, activeDrop.targetPos, {
            flightId: fl.flightId, dropId: activeDrop.dropId, slingLengthM: prof.cableLengthM,
            tier: fl.tier, hookIndex: activeDrop.dropIndex, hookCount: fl.drops.length,
            dualHook: activeDrop.deliveryMode === AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING,
          });
          fl.unhookLiftImpulseY = fl.tier === 'ch53' ? 0.75 : 0.50;
          fl.unhookLiftAgeSec = 0;
          if (fl.tandemPartnerRef) {
            fl.tandemPartnerRef.unhookLiftImpulseY = fl.unhookLiftImpulseY;
            fl.tandemPartnerRef.unhookLiftAgeSec = 0;
          }
          this._finishDropTouchdown(activeDrop, simClock);

          const nextIdx = fl.drops.findIndex(d => d && !d.released);
          if (nextIdx >= 0) {
            fl.deliverDropIndex = nextIdx;
            const nextDrop = fl.drops[nextIdx];
            nextDrop.phase = 'hover_deliver'; nextDrop.phaseAgeSec = 0; nextDrop.deliverProgressSec = 0;
            nextDrop.deliverStartCableSet = false; nextDrop.dustBurstDone = false;
            return;
          }
        }
        if (choreo.readyForEgress && !fl.drops.some(d => d && !d.released)) {
          this._beginFlightEgress(fl);
          return;
        }
      }
    }

    // 同步未进入悬停下放的外挂（CH-53 / CH-47）欠阻尼双摆动力学与单点偏航微摇（加速度低通防掉帧脉冲）
    const curVelX = Math.sin(fl.yaw) * fl.speedMps; const curVelZ = Math.cos(fl.yaw) * fl.speedMps;
    const accAlpha = clamp(dt * 8.5, 0.08, 1.0);
    fl.accelX = lerp(fl.accelX || 0, (curVelX - fl.prevVelX) / Math.max(0.008, dt), accAlpha);
    fl.accelZ = lerp(fl.accelZ || 0, (curVelZ - fl.prevVelZ) / Math.max(0.008, dt), accAlpha);
    fl.prevVelX = curVelX; fl.prevVelZ = curVelZ;
    const w = sampleAirdropWind(fl.pos.x, Math.max(0, fl.pos.y - groundHere), fl.pos.z, simClock, this._windConfig);

    for (let di = 0; di < fl.drops.length; di += 1) {
      const d = fl.drops[di];
      if (!d || d.released || d.phase === 'hover_deliver' || !d.slingId) continue;
      if (!d.payloadAttached) this._tryAttachSlingPayload(d);
      const isAftHook = d.totalCount > 1 && d.dropIndex > 0;
      const isTandemDrop = d.deliveryMode === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING && fl.tandemPartnerRef;
      const ref = this._getDropPendulumAnchor(fl, d);
      const slot = this.rotorSlingVfx?._slingById?.get?.(d.slingId);
      const staggerTrim = isAftHook ? (d.deliveryMode === AIRDROP_DELIVERY_MODES.LONG_SLING_TWIN ? 2.0 : 1.5) : 0;
      const baseLen = (isTandemDrop ? (d.spec.slingLengthM || 24.0) : (pt.slingLengthM > 0 ? pt.slingLengthM : (d.spec.slingLengthM || prof.cableLengthM || 10.5))) - staggerTrim;
      if (slot) {
        const allowYaw = !isTandemDrop && d.deliveryMode !== AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING;
        const pRatio = (isTandemDrop || slot.rig?.harnessType === 'cradle_h_frame') ? 0.78 : 0.24;
        stepSlingPendulum(slot.pendulum, {
          accelX: fl.accelX, accelZ: fl.accelZ, velX: curVelX, velZ: curVelZ, windX: w.x, windZ: w.z,
          slingLenM: baseLen, pendantRatio: pRatio, yaw: fl.yaw, dt,
          maxPitchRad: pt.pendulumMaxPitchDeg * DEG2RAD, maxRollRad: pt.pendulumMaxRollDeg * DEG2RAD,
          damping: pt.pendulumDamping, dragGain: pt.pendulumDragGain, allowYawSway: allowYaw,
        });
        const cargoX = ref[0] + slot.pendulum.offsetX; const cargoZ = ref[2] + slot.pendulum.offsetZ;
        const cargoY = Math.max(this._groundYAt(cargoX, cargoZ) + 0.45, ref[1] + slot.pendulum.offsetY);
        const cargoYaw = allowYaw ? wrapAngleRad(fl.yaw + slot.pendulum.yawOffset) : fl.yaw;
        d.pos.x = cargoX; d.pos.y = cargoY; d.pos.z = cargoZ; d.currentCargoYaw = cargoYaw;
        d.vehTiltX = slot.pendulum.pitchRad; d.vehTiltZ = slot.pendulum.rollRad;
        const cp = this._slingCargoTmp;
        cp.cargoX = cargoX; cp.cargoY = cargoY; cp.cargoZ = cargoZ; cp.cargoYaw = cargoYaw;
        cp.cargoPitchRad = slot.pendulum.pitchRad; cp.cargoRollRad = slot.pendulum.rollRad;
        cp.tension01 = 1.0; cp.windX = w.x; cp.windZ = w.z;
        this._syncDropSlingSlot(fl, d, curVelX, curVelZ, cp, 1.5);
      }
    }
  }

  _stepFlightEgress(fl, dt) {
    if (!fl.egressPlan) {
      this._beginFlightEgress(fl);
    }
    fl.egressTimeSec += dt;
    const sample = sampleTransportEgressTurn(fl.egressPlan, fl.egressTimeSec);
    if (!sample) return true;

    const prevX = fl.pos.x;
    const prevZ = fl.pos.z;
    const gy = this._groundYAt(sample.x, sample.z);
    const isLapes = fl.deliveryMode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT;
    const minAltFloor = isLapes
      ? (gy + lerp(4.5, 22.0, smoothstep(0.0, 2.0, fl.egressTimeSec)))
      : (gy + (fl.aircraftClass === 'fixed_wing' ? 18.0 : 6.0));

    if (fl.unhookLiftImpulseY > 0.01 && fl.unhookLiftAgeSec < 0.90) {
      fl.unhookLiftAgeSec += dt;
    }
    const bounce = computeUnhookCollectiveBounce(fl.unhookLiftAgeSec, fl.unhookLiftImpulseY);
    const isRotorEgress = fl.aircraftClass !== 'fixed_wing';
    const blendY = (isRotorEgress && fl.egressTimeSec < 0.6 && Number.isFinite(fl.egressStartY))
      ? lerp(fl.egressStartY, sample.y, smoothstep(0, 0.6, fl.egressTimeSec))
      : sample.y;

    fl.pos.x = sample.x;
    fl.pos.y = Math.max(minAltFloor, blendY + bounce.offsetY);
    fl.pos.z = sample.z;
    fl.yaw = sample.yaw;
    fl.dirX = Math.sin(fl.yaw);
    fl.dirZ = Math.cos(fl.yaw);
    fl.speedMps = sample.speedMps;
    const rawPitchDeg = (isLapes && fl.egressTimeSec < 1.8
      ? Math.max(LAPES_SLIDE_DEFAULTS.egressClimbDeg * (1.0 - fl.egressTimeSec * 0.25), sample.pitchDeg)
      : sample.pitchDeg) + bounce.pitchDeltaDeg;
    if (isRotorEgress) {
      const kp = resolveRotorKinematicsProfile(fl.profileKey || resolveProfileKeyForFlight(fl.spec));
      fl.pitchDeg = stepSlewLimitedValue(fl.pitchDeg, rawPitchDeg, kp.maxPitchRateDeg, 4.5, dt);
      fl.rollDeg = stepSlewLimitedValue(fl.rollDeg, sample.bankDeg, kp.maxRollRateDeg, 4.8, dt);
    } else {
      fl.pitchDeg = rawPitchDeg;
      fl.rollDeg = sample.bankDeg;
    }
    fl.pitchRad = -fl.pitchDeg * DEG2RAD;
    fl.flightPhase = sample.phase;
    fl.stage = sample.phase;

    const stepDist = Math.hypot(fl.pos.x - prevX, fl.pos.z - prevZ);
    fl.traveledM += stepDist;
    fl.egressDistM += stepDist;

    if (fl.aircraftClass === 'tiltrotor') {
      const ptE = this._getProfileTuning(fl.profileKey || resolveProfileKeyForFlight(fl.spec));
      fl.tiltDeg = computeTiltrotorEgressTilt({ egressTimeSec: fl.egressTimeSec, speedMps: fl.speedMps, currentTiltDeg: fl.tiltDeg, rateScale: ptE.v22EgressTiltRate || 1.0, dt }).tiltDeg;
    }

    if (fl.aircraftClass !== 'fixed_wing') {
      const pt = this._getProfileTuning(fl.profileKey || resolveProfileKeyForFlight(fl.spec));
      const agl = Math.max(0, fl.pos.y - gy);
      const rotorAct = fl.aircraftClass === 'tiltrotor'
        ? clamp(0.25 + 0.75 * Math.sin(clamp(fl.tiltDeg, 0, 90) * DEG2RAD), 0, 1)
        : 1.0;
      fl.downwashIntensity = computeDownwashGroundIntensity(agl, pt.downwashMaxAltM, pt.downwashGain, rotorAct);

      // 起飞爬升期间空索实时跟踪机腹挂钩完成收索与甩尾气流反馈
      const egVelX = fl.dirX * fl.speedMps;
      const egVelZ = fl.dirZ * fl.speedMps;
      for (const d of (fl.drops || [])) {
        this._syncDropSlingSlot(fl, d, egVelX, egVelZ, null);
      }
    } else {
      fl.downwashIntensity = 0;
    }

    return Boolean(sample.completed);
  }

  update(dtSeconds, nowSec = 0, { camera = null } = {}) {
    const dt = Math.min(0.1, Math.max(0.001, Number(dtSeconds) || 0.016));
    const simClock = Number.isFinite(nowSec) ? nowSec : 0;

    // 1. 推进全部在途运输机（进场/悬停交付/压坡与甩尾折返）
    const dwSources = this._downwashSourcesScratch;
    dwSources.length = 0;

    for (let i = this._activeFlights.length - 1; i >= 0; i -= 1) {
      const fl = this._activeFlights[i];
      if (!fl || fl.disposed) {
        this._activeFlights.splice(i, 1);
        continue;
      }
      fl.simAgeSec += dt;

      if (!fl.isEgressing) {
        if (fl.aircraftClass === 'fixed_wing') {
          this._stepFixedWingApproach(fl, dt);
        } else if (fl.tandemRole === 'right') {
          // 双机协同重吊右僚机严格跟随左主机姿态与横向间距
          if (!fl.tandemPartnerRef || fl.tandemPartnerRef.disposed || fl.tandemPartnerRef.isEgressing) {
            this._beginFlightEgress(fl);
          }
        } else {
          this._stepRotorcraftInbound(fl, dt, simClock);
        }
      } else {
        const egressCompleted = this._stepFlightEgress(fl, dt);
        if (egressCompleted) {
          this._disposeFlight(fl);
          this._activeFlights.splice(i, 1);
        }
      }
    }

    // 全部编队姿态就绪后再更新模型与下洗，避免倒序推进让僚机读取上一帧。
    for (let i = 0; i < this._activeFlights.length; i++) {
      const fl = this._activeFlights[i];
      const pt = this._getProfileTuning(fl.profileKey || resolveProfileKeyForFlight(fl.spec));
      if (fl.rotorRig) {
        if (fl.aircraftClass === 'tiltrotor') fl.rotorRig.setTiltDeg(fl.tiltDeg);
        if (fl.rotorRig.hasRotors) {
          const rScale = pt.rotorSpeedScale ?? 1.0;
          const throttle01 = fl.isEgressing ? 0.96 : (fl.flightPhase === 'hover_deliver' ? 0.92 : 0.72);
          fl.rotorRig.setBlurDiscOpacity?.(pt.blurDiscOpacity ?? 0.16);
          fl.rotorRig.step(dt, {
            mainSpeed: 26.0 * rScale,
            tailSpeed: 37.5 * rScale,
            proprotorSpeed: 28.0 * rScale,
            throttle01,
            downwash01: clamp(fl.downwashIntensity, 0, 1.2),
            blurDiscVisible: pt.blurDiscVisible !== false,
            landingLight: !fl.isEgressing,
          });
        } else {
          fl.rotorRig.step(dt, { spinEnabled: false, lightsActive: true, landingLight: !fl.isEgressing });
        }
      }

      if (fl.node) {
        fl.node.position.set(fl.pos.x, fl.pos.y, fl.pos.z);
        fl.node.rotation.y = fl.yaw;
        if (fl.visualChild) {
          if (fl.visualChild.rotation.order !== 'YXZ') {
            fl.visualChild.rotation.order = 'YXZ';
          }
          // 旋转约定同固定翼底座与载具动效控制：+pitchDeg 抬头 -> -rotation.x；左转 +rollDeg -> -rotation.z
          fl.visualChild.rotation.x = -fl.pitchDeg * DEG2RAD;
          fl.visualChild.rotation.z = -fl.rollDeg * DEG2RAD;
        }
      }

      if (fl.aircraftClass !== 'fixed_wing' && fl.downwashIntensity > 0.02) {
        const prof = resolveSlingProfileSpec(fl.tandemRole ? fl.tier : fl.deliveryMode);
        dwSources.push({
          id: fl.flightId,
          x: fl.pos.x,
          y: fl.pos.y,
          z: fl.pos.z,
          yaw: fl.yaw,
          intensity: fl.downwashIntensity,
          radiusM: pt.downwashRadiusM > 0 ? pt.downwashRadiusM : prof.downwashRadiusM,
          shapeType: prof.downwashShape,
          propwash: fl.rampOpen01 > 0.1 ? fl.rampOpen01 * ((pt.rampPropwashGain ?? 1.15) / 1.15) : 0,
          tier: fl.tier,
          deliveryMode: fl.deliveryMode,
          slug: fl.modelSlug,
        });
      }
    }

    // 2. 推进空投货盘状态机 + 同步彩色信标 ETA 进度与旋翼下洗吹散联动
    for (let i = this._activeDrops.length - 1; i >= 0; i -= 1) {
      const d = this._activeDrops[i];
      d.ageSec += dt;
      d.phaseAgeSec += dt;
      d.probeArcAgeSec += dt;
      d.cutawayFlashAgeSec += dt;

      if (d.beaconId) {
        // 检查当前落点周围是否有旋翼下洗吹散信号烟
        let maxDwAtBeacon = 0;
        let dwOx = d.targetPos.x;
        let dwOy = d.targetPos.y + 12;
        let dwOz = d.targetPos.z;
        for (let k = 0; k < dwSources.length; k += 1) {
          const src = dwSources[k];
          const dist = Math.hypot(src.x - d.targetPos.x, src.z - d.targetPos.z);
          if (dist < 34.0) {
            const falloff = 1.0 - smoothstep(10.0, 34.0, dist);
            const eff = src.intensity * falloff;
            if (eff > maxDwAtBeacon) {
              maxDwAtBeacon = eff;
              dwOx = src.x;
              dwOy = src.y;
              dwOz = src.z;
            }
          }
        }
        this.beaconVfx.setBeaconDownwash(
          d.beaconId,
          maxDwAtBeacon,
          maxDwAtBeacon > 0.01 ? { x: dwOx, y: dwOy, z: dwOz } : null,
        );

        if (d.phase !== 'done' && d.phase !== 'touchdown_fade' && d.phase !== 'lapes_fade') {
          const rem = this._computeDropRemainSec(d);
          const prog = clamp(1.0 - rem / Math.max(1.0, d.etaBaselineSec), 0.02, 0.99);
          const bPhase = d.phase === 'hover_deliver'
            ? (SLING_AIRDROP_MODES.has(d.deliveryMode) && d.deliveryMode !== AIRDROP_DELIVERY_MODES.TILTROTOR_HOVER ? 'sling' : 'hover')
            : (d.released ? 'descent' : 'approach');
          this.beaconVfx.setBeaconProgress(d.beaconId, prog, bPhase);
        }
      }

      if (d.deliveryMode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT) {
        if (d.phase === 'waiting_release') continue;
        if (d.phase === 'lapes_slide') {
          const dur = Math.max(0.4, d.lapesSlideDurSec || LAPES_SLIDE_DEFAULTS.slideDurationSec);
          const u = clamp(d.phaseAgeSec / dur, 0, 1);
          const ease = 1.0 - Math.pow(1.0 - u, 2.2);
          d.pos.x = lerp(d.lapesStartX, d.targetPos.x, ease);
          d.pos.z = lerp(d.lapesStartZ, d.targetPos.z, ease);
          const gy = this._groundYAt(d.pos.x, d.pos.z);
          d.pos.y = Math.max(gy, lerp(d.lapesStartY, gy, smoothstep(0.0, 0.24, u)));
          const slideDist = Math.hypot(d.targetPos.x - d.lapesStartX, d.targetPos.z - d.lapesStartZ);
          d.lapesSpeedMps = Math.max(0, (slideDist / dur) * 2.2 * Math.pow(1.0 - u, 1.2));
          d.vehTiltX = -0.08 * (1.0 - u);
          if (u >= 1.0) {
            this._finishDropTouchdown(d, simClock);
          }
        } else if (d.phase === 'lapes_fade') {
          d.lapesSpeedMps = 0;
          if (d.phaseAgeSec >= LAPES_SLIDE_DEFAULTS.fadeOutSec) {
            if (d.visual) {
              this.parachuteVfx?.disposeDropVisual?.(d.visual);
              d.visual = null;
            }
            d.phase = 'done';
            this._activeDrops.splice(i, 1);
            continue;
          }
        } else if (d.phase === 'done') {
          this._activeDrops.splice(i, 1);
        }
        continue;
      }

      if (d.deliveryMode !== AIRDROP_DELIVERY_MODES.PARACHUTE) {
        if (d.phase === 'done') {
          this._activeDrops.splice(i, 1);
        }
        continue;
      }

      if (d.phase === 'waiting_release') continue;

      const rigSpec = d.rigSpec || resolveDropRigSpec(d.spec?.payloadClass);
      const power = rigSpec.tier === 'heavy' ? 1.25 : rigSpec.tier === 'medium' ? 0.98 : 0.78;
      const w = sampleAirdropWind(d.pos.x, Math.max(0, d.pos.y - d.targetPos.y), d.pos.z, simClock, this._windConfig);
      const fireAlt = this._retroEnabled ? rigSpec.fireAlt : -1;

      if (d.phase === 'drogue') {
        const damp = Math.exp(-3.4 * dt);
        d.velX *= damp;
        d.velZ *= damp;
        d.pos.x = lerp(d.pos.x + d.velX * dt, d.targetPos.x, Math.min(1, dt * 3.8));
        d.pos.z = lerp(d.pos.z + d.velZ * dt, d.targetPos.z, Math.min(1, dt * 3.8));
        d.vy = -rigSpec.drogueFallMps;
        d.pos.y = Math.max(d.targetPos.y + 2.0, d.pos.y + d.vy * dt);
        for (let ci = 0; ci < rigSpec.chuteCount; ci += 1) {
          d.chutes[ci].inflate = 0.22;
          d.chutes[ci].reef = 1.0;
        }
        if (d.phaseAgeSec >= rigSpec.drogueSec) {
          d.phase = 'inflate';
          d.phaseAgeSec = 0;
        }
      } else if (d.phase === 'inflate') {
        d.pos.x = lerp(d.pos.x, d.targetPos.x, Math.min(1, dt * 4.5));
        d.pos.z = lerp(d.pos.z, d.targetPos.z, Math.min(1, dt * 4.5));
        let disreefedCount = 0;
        for (let ci = 0; ci < rigSpec.chuteCount; ci += 1) {
          const ch = d.chutes[ci];
          if (d.phaseAgeSec < ch.disreefDelay) {
            const tR = smoothstep(0.0, ch.disreefDelay, d.phaseAgeSec);
            ch.reef = lerp(1.0, 0.80, tR);
            ch.inflate = lerp(0.24, 0.62, tR);
          } else {
            if (!ch.disreefDone) {
              ch.disreefDone = true;
              const mnt = getChuteMounting(rigSpec, ci);
              const arm = rigSpec.rigLen - rigSpec.riserHeight;
              const ax = mnt.ax + d.canopyYawX;
              const az = mnt.az + d.canopyYawZ;
              const tip = [
                d.pos.x - Math.sin(az) * arm,
                d.pos.y + rigSpec.riserHeight + Math.cos(ax) * Math.cos(az) * arm,
                d.pos.z + Math.sin(ax) * Math.cos(az) * arm,
              ];
              this.parachuteVfx?.spawnPyroPuff?.(tip, w, 7, 5, 0.85);
              this.onAirdropEvent?.('disreef', d.spec, { x: tip[0], y: tip[1], z: tip[2] }, { chuteIndex: ci, chuteCount: rigSpec.chuteCount });
              d.vy = Math.min(-18.0, d.vy + 1.6);
              ch.tiltVx += (Math.random() - 0.5) * 0.28;
              ch.tiltVz += (Math.random() - 0.5) * 0.28;
            }
            disreefedCount += 1;
            const dp = clamp((d.phaseAgeSec - ch.disreefDelay) / 0.38, 0, 1);
            ch.reef = 0.80 * (1.0 - smoothstep(0.0, 0.45, dp));
            ch.inflate = dp < 0.52
              ? lerp(0.62, 1.18, smoothstep(0.0, 0.52, dp))
              : lerp(1.18, 1.0, smoothstep(0.52, 1.0, dp));
          }
        }
        const frac = disreefedCount / rigSpec.chuteCount;
        const targetSpd = lerp(29.2, rigSpec.fallSpeed, frac);
        d.vy = lerp(d.vy, -targetSpd, Math.min(1, dt * 8.5));
        d.pos.y = Math.max(d.targetPos.y + (fireAlt > 0 ? fireAlt + 0.35 : 1.0), d.pos.y + d.vy * dt);
        if (d.phaseAgeSec >= rigSpec.inflateSec) {
          d.phase = 'descent';
          d.phaseAgeSec = 0;
        }
      } else if (d.phase === 'descent') {
        d.pos.x = lerp(d.pos.x, d.targetPos.x, Math.min(1, dt * 5.2));
        d.pos.z = lerp(d.pos.z, d.targetPos.z, Math.min(1, dt * 5.2));
        for (let ci = 0; ci < rigSpec.chuteCount; ci += 1) {
          const ch = d.chutes[ci];
          ch.reef = 0.0;
          ch.inflate = 1.0 + Math.sin(simClock * ch.breathFreq + ch.breathPhase) * 0.042;
        }
        d.vy = lerp(d.vy, -rigSpec.fallSpeed, Math.min(1, dt * 8.0));
        d.pos.y = Math.max(d.targetPos.y, d.pos.y + d.vy * dt);
        const hAbove = d.pos.y - d.targetPos.y;
        if (this._retroEnabled && hAbove <= fireAlt) {
          d.phase = 'retro';
          d.phaseAgeSec = 0;
          d.probeContacted = true;
          d.probeArcAgeSec = 0;
          const yaw = d.facingYaw || 0;
          const cy = Math.cos(yaw);
          const sy = Math.sin(yaw);
          d.probeContactPts = rigSpec.probeMounts.map(([mx, , mz]) => {
            const px = d.pos.x + (mx * cy + mz * sy);
            const pz = d.pos.z + (-mx * sy + mz * cy);
            return [px, this._groundYAt(px, pz) + 0.14, pz];
          });
          this.parachuteVfx?.spawnProbeSparkArc?.(d.probeContactPts, w);
          d.rocketActive = true;
          d.retroStartAlt = Math.max(1.8, hAbove);
          d.retroStartSpd = Math.max(8.0, Math.abs(d.vy));
          d.retroBurnSec = computeRetroBurnDuration(d.retroStartAlt, d.retroStartSpd, rigSpec);
          d.dustFrontAgeSec = 0;
          d.propEmitAcc = 0.018;
          this.onAirdropEvent?.('retro_ignite', d.spec, d.targetPos, { burnSec: d.retroBurnSec, retroEnabled: true });
        } else if (hAbove <= 0.05) {
          this._finishDropTouchdown(d, simClock);
        }
      } else if (d.phase === 'retro') {
        d.pos.x = lerp(d.pos.x, d.targetPos.x, Math.min(1, dt * 6.0));
        d.pos.z = lerp(d.pos.z, d.targetPos.z, Math.min(1, dt * 6.0));
        const burnT = computeRetroBurnDuration(d.retroStartAlt, d.retroStartSpd, rigSpec);
        d.retroBurnSec = burnT;
        const p = clamp(d.phaseAgeSec / burnT, 0, 1);
        d.rocketActive = p < 0.98;
        d.rocketIntensity = p < 0.08 ? smoothstep(0, 0.08, p) : (p > 0.88 ? 1.0 - smoothstep(0.88, 1.0, p) : 1.0);
        d.dustFrontAgeSec += dt;
        const hAbove = Math.max(0, d.pos.y - d.targetPos.y);
        d.groundGlow = d.rocketIntensity * smoothstep(rigSpec.fireAlt + 1.6, 0.2, hAbove) * 1.45;
        d.scorchAlpha = Math.max(d.scorchAlpha, smoothstep(0.05, 0.55, p) * 0.55);

        const desiredSpd = rigSpec.vEnd + (d.retroStartSpd - rigSpec.vEnd) * Math.pow(1.0 - p, rigSpec.kBrake);
        d.vy = -desiredSpd;
        d.pos.y = Math.max(d.targetPos.y, d.pos.y + d.vy * dt);
        d.unloadArch = Math.sin(clamp(p * 1.25, 0, 1) * Math.PI) * (1.0 - 0.25 * p);
        for (let ci = 0; ci < rigSpec.chuteCount; ci += 1) {
          const ch = d.chutes[ci];
          ch.inflate = 1.0 + Math.sin(simClock * ch.breathFreq + ch.breathPhase) * 0.032 - d.unloadArch * 0.11;
        }

        if (this.parachuteVfx) {
          if (!d.dustBurstDone && d.phaseAgeSec >= 0.015) {
            d.dustBurstDone = true;
            this.parachuteVfx.spawnBlastRing(d.pos.x, d.pos.z, d.targetPos.y, power, w);
            this.parachuteVfx.spawnSmokeDome(d.pos.x, d.pos.z, d.targetPos.y, power, w);
          }
          if (!d.domeMidDone && d.phaseAgeSec >= 0.13) {
            d.domeMidDone = true;
            this.parachuteVfx.spawnSmokeDome(d.pos.x, d.pos.z, d.targetPos.y, power * 0.96, w, Math.round(18 * power));
          }
          d.propEmitAcc += dt;
          if (d.rocketActive && d.propEmitAcc >= 0.018 && d.visual) {
            d.propEmitAcc -= 0.018;
            const pods = this.parachuteVfx.getPodWorldVectors(d, d.visual);
            this.parachuteVfx.spawnPropellantSmoke(pods.origins, pods.dirs, d.pos.x, d.pos.z, d.targetPos.y, power);
          }
        }

        if ((d.pos.y - d.targetPos.y) <= 0.04 || p >= 1.0) {
          this._finishDropTouchdown(d, simClock);
        }
      } else if (d.phase === 'touchdown_fade') {
        d.rocketActive = false;
        d.rocketIntensity = 0;
        d.dustFrontAgeSec += dt;
        d.unloadArch = lerp(d.unloadArch, 0, Math.min(1, dt * 8));
        d.groundGlow = Math.max(0, d.groundGlow - dt * 3.8);
        d.scorchAlpha = Math.max(0.22, d.scorchAlpha - dt * 0.08);
        const springAcc = -240 * d.vehCompressY - 18 * d.vehCompressVy;
        d.vehCompressVy += springAcc * dt;
        d.vehCompressY += d.vehCompressVy * dt;

        if (this._retroEnabled && d.phaseAgeSec < 2.8 && this.parachuteVfx && d.visual) {
          d.ventEmitAcc += dt;
          if (d.ventEmitAcc >= 0.045) {
            d.ventEmitAcc -= 0.045;
            const pods = this.parachuteVfx.getPodWorldVectors(d, d.visual);
            this.parachuteVfx.spawnVentSmoke(pods.origins, w);
          }
        }

        if (d.phaseAgeSec >= AIRDROP_TOUCHDOWN_FADE_SEC) {
          if (d.visual) {
            this.parachuteVfx?.disposeDropVisual?.(d.visual);
            d.visual = null;
          }
          // 保留 beaconId 由 beaconVfx 在烟柱散尽后自动清理槽位
          d.phase = 'done';
          this._activeDrops.splice(i, 1);
          continue;
        }
      }

      if (d.phase === 'inflate' || d.phase === 'descent' || d.phase === 'retro') {
        const windTargetAx = -w.z * 0.015 * rigSpec.swayAmp + Math.sin(simClock * 2.3) * 0.045;
        const windTargetAz = w.x * 0.015 * rigSpec.swayAmp + Math.cos(simClock * 1.9) * 0.045;
        d.canopyVelX += ((windTargetAx - d.canopyYawX) * 18.0 - d.canopyVelX * 3.2) * dt;
        d.canopyVelZ += ((windTargetAz - d.canopyYawZ) * 18.0 - d.canopyVelZ * 3.2) * dt;
        d.canopyYawX += d.canopyVelX * dt;
        d.canopyYawZ += d.canopyVelZ * dt;

        this._stepChuteKinematics(d, dt, simClock);

        const vehFollow = rigSpec.tier === 'heavy' ? 0.35 : rigSpec.tier === 'medium' ? 0.55 : 0.78;
        d.vehVelX += ((d.canopyYawX * vehFollow - d.vehTiltX) * 12.0 - d.vehVelX * 4.5) * dt;
        d.vehVelZ += ((d.canopyYawZ * vehFollow - d.vehTiltZ) * 12.0 - d.vehVelZ * 4.5) * dt;
        d.vehTiltX += d.vehVelX * dt;
        d.vehTiltZ += d.vehVelZ * dt;
      }
    }

    // 3. 推进 V3 伞具、彩色信号烟柱信标与旋翼吊运/下洗合批渲染
    this.parachuteVfx?.stepAndRender?.(dt, simClock, this._activeDrops, camera);
    this.beaconVfx?.update?.(dt, simClock, { camera, windConfig: this._windConfig });
    this.rotorSlingVfx?.stepAndRender?.(dt, simClock, {
      downwashSources: dwSources,
      camera,
      windConfig: this._windConfig,
    });
  }

  _resolveFrozenAudioFlightState(fl) {
    if (fl.aircraftClass === 'fixed_wing') {
      const candidate = fl.isEgressing ? 'airdrop_egress' : 'airdrop_approach';
      return FROZEN_FLIGHT_STATES.fixed_wing.has(candidate) ? candidate : 'airdrop_approach';
    }
    if (fl.aircraftClass === 'tiltrotor') {
      let candidate = 'tiltrotor_cruise';
      if (fl.isEgressing) candidate = 'tiltrotor_egress';
      else if (fl.flightPhase === 'hover_deliver') candidate = 'tiltrotor_hover_deliver';
      else if (fl.flightPhase === 'transition') candidate = 'tiltrotor_transition';
      return FROZEN_FLIGHT_STATES.tiltrotor.has(candidate) ? candidate : 'tiltrotor_cruise';
    }
    let candidate = 'rotor_approach';
    if (fl.isEgressing) candidate = 'rotor_egress';
    else if (fl.flightPhase === 'hover_deliver') candidate = 'rotor_hover_deliver';
    else if (fl.flightPhase === 'flare') candidate = 'rotor_flare';
    return FROZEN_FLIGHT_STATES.rotorcraft.has(candidate) ? candidate : 'rotor_approach';
  }

  /**
   * 导出在途运输机（含固定翼 / 旋翼 / 鱼鹰倾转旋翼）供 `VehicleSpatialAudioController` 挂接空间声学与多普勒混音（严格对齐 SCAV-103 ↔ SCAV-104 冻结契约）。
   */
  getAudioEntities() {
    const out = [];
    for (let i = 0; i < this._activeFlights.length; i += 1) {
      const fl = this._activeFlights[i];
      if (!fl || fl.disposed) continue;
      const isFixedWing = fl.aircraftClass === 'fixed_wing';
      const flightState = this._resolveFrozenAudioFlightState(fl);
      const maxSpd = Math.max(40, safeFinite(fl.spec?.cruiseSpeedMps, 120));
      const spd = Math.max(0, safeFinite(fl.speedMps, 0));
      let throttleLevel = clamp(0.45 + 0.35 * (spd / maxSpd), 0.42, 0.96);
      if (fl.isEgressing) throttleLevel = 0.96;
      else if (fl.flightPhase === 'hover_deliver') throttleLevel = 0.78;
      else if (fl.flightPhase === 'flare' || fl.flightPhase === 'transition') throttleLevel = 0.72;

      out.push({
        id: fl.flightId,
        slug: fl.modelSlug,
        kind: isFixedWing ? 'plane' : 'heli',
        isTransportEntity: true,
        transportTier: fl.tier,
        deliveryMode: fl.deliveryMode,
        x: safeFinite(fl.pos.x, 0),
        y: safeFinite(fl.pos.y, 0),
        z: safeFinite(fl.pos.z, 0),
        moving: fl.flightPhase !== 'hover_deliver' || spd > 2.5,
        speedMps: Number(spd.toFixed(2)),
        job: { type: 'move' },
        flightAttitude: {
          customControlled: true,
          flightState,
          throttleLevel: Number(throttleLevel.toFixed(2)),
          pitchDeg: Number(safeFinite(fl.pitchDeg, 0).toFixed(1)),
          rollDeg: Number(safeFinite(fl.rollDeg, 0).toFixed(1)),
          tiltDeg: Number(safeFinite(fl.tiltDeg, 0).toFixed(1)),
          downwashIntensity: Number(safeFinite(fl.downwashIntensity, 0).toFixed(3)),
          afterburnerActive: false,
        },
      });
    }
    return out;
  }

  /**
   * 导出当前活跃旋翼/鱼鹰贴地下洗气流声源（严格对齐 SCAV-103 ↔ SCAV-104 冻结契约）。
   */
  getActiveDownwashSources() {
    const out = [];
    for (let i = 0; i < this._activeFlights.length; i += 1) {
      const fl = this._activeFlights[i];
      if (!fl || fl.disposed || fl.aircraftClass === 'fixed_wing') continue;
      const intensity = safeFinite(fl.downwashIntensity, 0);
      if (intensity <= 0.01) continue;
      out.push({
        id: fl.flightId,
        x: safeFinite(fl.pos.x, 0),
        y: safeFinite(fl.pos.y, 0),
        z: safeFinite(fl.pos.z, 0),
        intensity: Number(intensity.toFixed(3)),
        tier: fl.tier,
        slug: fl.modelSlug,
      });
    }
    return out;
  }

  /**
   * 导出在途运输机（含固定翼 2000m 窄走廊与旋翼/鱼鹰 1100~1300m 低空视野）供 `FogOfWarEngine`（零每帧堆分配）。
   */
  getFogReconUnits() {
    const out = this._fogUnitsScratch;
    out.length = 0;
    for (let i = 0; i < this._activeFlights.length; i += 1) {
      const fl = this._activeFlights[i];
      if (!fl || fl.disposed || !fl._fogUnit) continue;
      fl._fogUnit.yaw = fl.yaw;
      if (fl._fogUnit.flightAttitude) {
        fl._fogUnit.flightAttitude.flightState = this._resolveFrozenAudioFlightState(fl);
      }
      out.push(fl._fogUnit);
    }
    return out;
  }

  /**
   * 导出在途运输机（approach 与 egress 折返全程）供 `TacticalMinimapEngine` 绘制机型矢量标、折返朝向与待投虚线航线。
   */
  getMinimapEntities() {
    const out = [];
    for (let i = 0; i < this._activeFlights.length; i += 1) {
      const fl = this._activeFlights[i];
      if (!fl || fl.disposed) continue;
      out.push({
        id: fl.flightId,
        label: fl.spec.label,
        tier: fl.tier,
        modelSlug: fl.modelSlug,
        aircraftClass: fl.aircraftClass,
        deliveryMode: fl.deliveryMode,
        phase: fl.isEgressing ? 'egress' : 'approach',
        flightPhase: fl.flightPhase,
        isEgressing: Boolean(fl.isEgressing),
        egressHeading: fl.egressPlan ? fl.egressPlan.egressYawRad : null,
        egressTurnSign: fl.egressPlan ? fl.egressPlan.turnSign : fl.turnSideBias,
        x: fl.pos.x,
        z: fl.pos.z,
        yaw: fl.yaw,
        bankDeg: Number(safeFinite(fl.rollDeg, 0).toFixed(1)),
        speedMps: fl.speedMps,
        drops: fl.drops.map(d => ({
          dropId: d.dropId,
          x: d.targetPos.x,
          z: d.targetPos.z,
          released: Boolean(d.released),
        })),
      });
    }
    return out;
  }

  getActiveAirdrops() {
    return this._activeDrops.map(d => ({
      dropId: d.dropId,
      flightId: d.flightId,
      slingId: d.slingId || null,
      unitId: d.unitId,
      slug: d.slug,
      tier: d.spec?.tier || 'c130',
      released: Boolean(d.released),
      deliveryMode: d.deliveryMode,
      aircraftLabel: d.flightRef?.spec?.label || d.spec.label,
      phase: d.phase,
      targetPos: { x: Number(d.targetPos.x.toFixed(1)), y: Number(d.targetPos.y.toFixed(1)), z: Number(d.targetPos.z.toFixed(1)) },
      worldPos: {
        x: Number(d.pos.x.toFixed(1)),
        y: Number(d.pos.y.toFixed(1)),
        z: Number(d.pos.z.toFixed(1)),
      },
      remainSec: Number(this._computeDropRemainSec(d).toFixed(1)),
      altM: Number(Math.max(0, d.pos.y - d.targetPos.y).toFixed(2)),
      probeContacted: Boolean(d.probeContacted),
      retroBurnSec: Number((d.retroBurnSec || 0).toFixed(3)),
      cutawayFired: Boolean(d.cutawayFired),
      verletBound: Boolean(d.visual?.verletBound),
      unhooked: Boolean(d.unhooked),
      chuteStates: d.chutes.map(c => ({
        reef: Number(c.reef.toFixed(3)),
        inflate: Number(c.inflate.toFixed(3)),
        disreefDone: Boolean(c.disreefDone),
      })),
    }));
  }

  getDiagStats() {
    const fleet = this.getFleetAvailability();
    let realModelCount = 0;
    for (const fl of this._activeFlights) if (fl.realModelLoaded) realModelCount++;
    return {
      activeFlightCount: fleet.totalInAirCount,
      realModelCount,
      approachFlightCount: fleet.globalDeliveringCount,
      egressFlightCount: fleet.egressingCount,
      maxConcurrentFlights: MAX_CONCURRENT_AIRDROP_FLIGHTS,
      maxTotalFlights: MAX_TOTAL_AIRDROP_FLIGHTS,
      activeDropCount: this._activeDrops.length,
      fleetAvailability: fleet,
      vfxStats: this.parachuteVfx?.getVfxStats?.() || null,
      beaconStats: this.beaconVfx?.getStats?.() || null,
      rotorSlingStats: this.rotorSlingVfx?.getStats?.() || null,
      ...this._stats,
    };
  }

  dispose() {
    for (const fl of this._activeFlights) this._disposeFlight(fl);
    this._activeFlights.length = 0;
    this._templateCache.clear();
    for (const d of this._activeDrops) this._disposeDropVisuals(d);
    this._activeDrops.length = 0;
    this._downwashSourcesScratch.length = 0;
    this._fogUnitsScratch.length = 0;
    this.parachuteVfx?.dispose?.();
    this.parachuteVfx = null;
    this.beaconVfx?.dispose?.();
    this.beaconVfx = null;
    this.rotorSlingVfx?.dispose?.();
    this.rotorSlingVfx = null;
  }
}
