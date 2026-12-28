/**
 * 空投编组公共入口（SCAV-101 / SCAV-109 / SCAV-121）。
 * 业务模块沿用本路径。空投子模块只从具体实现导入，避免经此入口循环引用。
 */

export {
  MAX_CONCURRENT_AIRDROP_FLIGHTS,
  MAX_TOTAL_AIRDROP_FLIGHTS,
  AIRDROP_DELIVERY_TIER_ORDER,
  AIRDROP_TIER_CONCURRENCY_LIMITS,
  ROTOR_TRANSPORT_OPTICS_RANGE_M,
  FIXED_WING_TRANSPORT_OPTICS_M,
  AIRDROP_DELIVERY_MODES,
  AIRDROP_DELIVERY_MODE_LABELS,
  GROUND_VEHICLE_CLASS_ORDER,
  GROUND_VEHICLE_CLASS_LABELS,
  AIRDROP_FREIGHT_BASE_COSTS,
  AIRDROP_FIXED_WING_CARGO_CAP_WEIGHT,
  TANDEM_HEAVY_LIFT_SPECS,
  LAPES_EXTRACTION_SPEC,
  AIRDROP_SORTIE_LOAD_MATRIX,
  AIRDROP_AIRCRAFT_VARIANTS,
  AIRDROP_DELIVERY_TIERS,
  normalizeDeliveryTier,
  resolveTransportVisionProfile,
} from './空投/机型配置.mjs';

export {
  isSpecOpsVehicle,
  classifyGroundVehicleForAirdrop,
  deriveSortieFreightCost,
  resolveSortieLoadSpec,
  packFixedWingCargoSorties,
  resolveConcreteAircraftSlug,
  deriveDeliveryTierSpec,
  resolveAirdropPayloadQuota,
} from './空投/装载规则.mjs';

export {
  isFlightOccupyingDeliverySlot,
  isFlightInAir,
  planSortieDispatchOrder,
  planTandemFormationOffsets,
  checkFleetConcurrencyGate,
  computeAirspaceStaggerSlot,
  resolveDefaultDeliveryTier,
  resolveDeliveryOptionsForVehicle,
  evaluateAirdropCargoManifest,
  canAddToAirdropCargo,
} from './空投/调度规则.mjs';

export {
  planBankedEgressTurn,
  sampleBankedEgressTurn,
  planRotorEgressTurn,
  sampleRotorEgressTurn,
  planTransportEgressTurn,
  sampleTransportEgressTurn,
  sampleEgressPolyline,
} from './空投/返航规则.mjs';
