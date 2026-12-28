/**
 * SCAV-101 / SCAV-109 多机型按架次全匹配、双机协同重吊、LAPES 隔离、5 架次并发与折返纯规则单测
 * 运行命令：node scripts/程序化地图/验证空投编组规则.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MAX_CONCURRENT_AIRDROP_FLIGHTS,
  MAX_TOTAL_AIRDROP_FLIGHTS,
  AIRDROP_DELIVERY_TIER_ORDER,
  AIRDROP_TIER_CONCURRENCY_LIMITS,
  AIRDROP_AIRCRAFT_VARIANTS,
  AIRDROP_DELIVERY_TIERS,
  AIRDROP_DELIVERY_MODES,
  AIRDROP_DELIVERY_MODE_LABELS,
  GROUND_VEHICLE_CLASS_ORDER,
  GROUND_VEHICLE_CLASS_LABELS,
  AIRDROP_FREIGHT_BASE_COSTS,
  AIRDROP_FIXED_WING_CARGO_CAP_WEIGHT,
  TANDEM_HEAVY_LIFT_SPECS,
  LAPES_EXTRACTION_SPEC,
  AIRDROP_SORTIE_LOAD_MATRIX,
  ROTOR_TRANSPORT_OPTICS_RANGE_M,
  FIXED_WING_TRANSPORT_OPTICS_M,
  normalizeDeliveryTier,
  isFlightOccupyingDeliverySlot,
  isFlightInAir,
  isSpecOpsVehicle,
  classifyGroundVehicleForAirdrop,
  resolveTransportVisionProfile,
  deriveSortieFreightCost,
  resolveSortieLoadSpec,
  planSortieDispatchOrder,
  planTandemFormationOffsets,
  packFixedWingCargoSorties,
  deriveDeliveryTierSpec,
  resolveDeliveryOptionsForVehicle,
  resolveDefaultDeliveryTier,
  resolveConcreteAircraftSlug,
  resolveAirdropPayloadQuota,
  evaluateAirdropCargoManifest,
  canAddToAirdropCargo,
  checkFleetConcurrencyGate,
  computeAirspaceStaggerSlot,
  planBankedEgressTurn,
  sampleBankedEgressTurn,
  planRotorEgressTurn,
  sampleRotorEgressTurn,
  planTransportEgressTurn,
  sampleTransportEgressTurn,
  sampleEgressPolyline,
} from '../../src/程序化地图/空投编组规则.mjs';
import {
  DEFAULT_BATTLEFIELD_BOUNDS,
  computeNearestEdgeInbound,
  computeEgressBoundaryIntersection,
  computeRotorTurnaroundExit,
} from '../../src/程序化地图/固定翼底座.mjs';
import { GLOBAL_BALANCE_SCALES } from '../../src/程序化地图/数值基底与倍率规范.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const VEHICLE_META_DIR = path.join(REPO_ROOT, 'public/assets/vehicles-v3/v2/meta');

const results = [];

function runCase(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err });
    console.error(`  [FAIL] ${name}: ${err?.message || err}`);
  }
}

function wrapAngleRad(rad) {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

console.log('=== SCAV-101 多机型空运编组与折返纯规则全覆盖单测 ===');

// 1. 常量与 8 款真实资产型号核对
runCase('1. 全局并发上限(5/10)、5档分机型配额(1/2/2/3/3)与8款真实资产slug对齐', () => {
  assert.equal(MAX_CONCURRENT_AIRDROP_FLIGHTS, 5);
  assert.equal(MAX_TOTAL_AIRDROP_FLIGHTS, 10);
  assert.deepEqual(AIRDROP_DELIVERY_TIER_ORDER, ['c17', 'c130', 'v22', 'ch53', 'ch47']);
  assert.deepEqual(AIRDROP_TIER_CONCURRENCY_LIMITS, {
    c17: 1,
    c130: 2,
    v22: 2,
    ch53: 3,
    ch47: 3,
  });

  const expectedSlugs = [
    'US_C17_GLOBEMASTER',
    'US_C130_SuperHercules',
    'US_MV-22_b',
    'US_CV-22_b',
    'US_CH53K',
    'US_CH53',
    'US_Ch47',
    'US_MH47',
  ];
  assert.equal(Object.keys(AIRDROP_AIRCRAFT_VARIANTS).length, 8);
  for (const slug of expectedSlugs) {
    assert.ok(AIRDROP_AIRCRAFT_VARIANTS[slug], `缺少运输机变体定义: ${slug}`);
    const metaPath = path.join(VEHICLE_META_DIR, `${slug}.json`);
    assert.ok(fs.existsSync(metaPath), `仓内资产元数据缺失: ${metaPath}`);
    assert.equal(normalizeDeliveryTier(slug), AIRDROP_AIRCRAFT_VARIANTS[slug].tier);
  }
  assert.equal(normalizeDeliveryTier('heavy'), 'c17');
  assert.equal(normalizeDeliveryTier('medium'), 'c130');
});

// 2. 5 档 8 机型具体型号轮派与特战轻车自动派 US_MH47 / US_CV-22_b
runCase('2. 5档映射8款具体型号：双变体轮派与特战轻车自动派发 US_MH47 / US_CV-22_b', () => {
  assert.equal(resolveConcreteAircraftSlug('c17', { slug: 'US_M1A2_SEP3' }, 0), 'US_C17_GLOBEMASTER');
  assert.equal(resolveConcreteAircraftSlug('c130', { slug: 'US_STRYKER_ICV' }, 1), 'US_C130_SuperHercules');

  // V-22 普通超轻轮派 MV-22B / CV-22B
  assert.equal(resolveConcreteAircraftSlug('v22', { slug: 'US_IFAV' }, 0), 'US_MV-22_b');
  assert.equal(resolveConcreteAircraftSlug('v22', { slug: 'US_IFAV' }, 1), 'US_CV-22_b');
  assert.equal(resolveConcreteAircraftSlug('v22', { slug: 'US_IFAV' }, 2), 'US_MV-22_b');
  // V-22 特战轻车优先派 CV-22B
  assert.equal(resolveConcreteAircraftSlug('v22', { slug: 'US_RSOV' }, 0), 'US_CV-22_b');
  assert.equal(resolveConcreteAircraftSlug('v22', { slug: 'US_m1288_base' }, 0), 'US_CV-22_b');

  // CH-53 双变体轮派 CH-53K / CH-53E
  assert.equal(resolveConcreteAircraftSlug('ch53', { slug: 'US_LAV25' }, 0), 'US_CH53K');
  assert.equal(resolveConcreteAircraftSlug('ch53', { slug: 'US_LAV25' }, 1), 'US_CH53');
  assert.equal(resolveConcreteAircraftSlug('ch53', { slug: 'US_LAV25' }, 2), 'US_CH53K');

  // CH-47 普通战术/补给/轻型车派 US_Ch47；特战轻车自动派 US_MH47
  assert.equal(resolveConcreteAircraftSlug('ch47', { slug: 'US_LMTV' }, 0), 'US_Ch47');
  assert.equal(resolveConcreteAircraftSlug('ch47', { slug: 'US_MATV' }, 1), 'US_Ch47');
  assert.equal(resolveConcreteAircraftSlug('ch47', { slug: 'US_IFAV' }, 1), 'US_Ch47');
  assert.equal(resolveConcreteAircraftSlug('ch47', { slug: 'US_HMMWV_gmv' }, 0), 'US_MH47');
  assert.equal(resolveConcreteAircraftSlug('ch47', { slug: 'US_RSOV' }, 0), 'US_MH47');
  assert.equal(resolveConcreteAircraftSlug('ch47', { slug: 'US_m1288_base' }, 0), 'US_MH47');
  assert.equal(resolveConcreteAircraftSlug('ch47', { slug: 'US_LMTV_Warpig' }, 0), 'US_MH47');
  assert.equal(isSpecOpsVehicle({ slug: 'US_HMMWV_gmv' }), true);
  assert.equal(isSpecOpsVehicle({ slug: 'US_LMTV' }), false);
});

// 3. 全库 77 款地面载具 × 5 档运输机 = 100% 全匹配运载比、运费与 MH-47G 外挂切换审计
runCase('3. 全库77款地面载具 × 5档运输机 100% 全匹配运载比、运费与 MH-47G 中重切外挂校验', () => {
  const files = fs.readdirSync(VEHICLE_META_DIR).filter(f => f.endsWith('.json'));
  const groundRecords = [];
  for (const f of files) {
    const data = JSON.parse(fs.readFileSync(path.join(VEHICLE_META_DIR, f), 'utf8'));
    if (String(data.category || '').toLowerCase() === 'ground') {
      groundRecords.push({ slug: data.slug || f.replace(/\.json$/i, ''), category: data.category });
    }
  }
  assert.ok(groundRecords.length >= 70, `地面载具元数据数量异常: ${groundRecords.length}`);

  const classCounts = { heavy: 0, medium_tracked: 0, medium_wheeled: 0, light_tactical: 0, ultralight: 0 };
  for (const rec of groundRecords) {
    const cls = classifyGroundVehicleForAirdrop(rec);
    assert.ok(Object.hasOwn(classCounts, cls.vehicleClass), `未知分级: ${rec.slug} -> ${cls.vehicleClass}`);
    classCounts[cls.vehicleClass] += 1;
    assert.deepEqual(cls.eligibleTiers, AIRDROP_DELIVERY_TIER_ORDER, `${rec.slug} 应开放全部 5 档运输机`);
    const opts = resolveDeliveryOptionsForVehicle(rec);
    assert.equal(opts.length, 5, `${rec.slug} 必须拥有全 5 档合法承运方案`);
    assert.equal(opts.filter(o => o.recommended).length, 1, `${rec.slug} 必须有且仅有 1 个默认推荐机型`);
    for (const opt of opts) {
      assert.ok(opt.vehiclesPerSortie >= 1 && opt.aircraftPerVehicle >= 1);
      assert.ok(opt.sortieFreight > 0);
      assert.ok(opt.ratioLabel.includes('架=') && opt.ratioLabel.includes('辆'));
    }
  }
  assert.ok(classCounts.heavy >= 20, `heavy 数量过少: ${classCounts.heavy}`);
  assert.ok(classCounts.medium_tracked >= 6, `medium_tracked 数量过少: ${classCounts.medium_tracked}`);
  assert.ok(classCounts.medium_wheeled >= 15, `medium_wheeled 数量过少: ${classCounts.medium_wheeled}`);
  assert.ok(classCounts.light_tactical >= 5, `light_tactical 数量过少: ${classCounts.light_tactical}`);
  assert.ok(classCounts.ultralight >= 5, `ultralight 数量过少: ${classCounts.ultralight}`);

  // 5×5 关键代表车型运载比与模式精准校验
  const m1a2Map = Object.fromEntries(resolveDeliveryOptionsForVehicle({ slug: 'US_M1A2_SEP3' }).map(o => [o.tier, o]));
  assert.equal(m1a2Map.c17.ratioLabel, '1架=1辆');
  assert.equal(m1a2Map.c17.sortieFreight, 60);
  assert.equal(m1a2Map.c130.deliveryMode, AIRDROP_DELIVERY_MODES.LAPES_EXTRACT);
  assert.equal(m1a2Map.c130.sortieFreight, 75);
  assert.equal(m1a2Map.c130.isLapes, true);
  assert.equal(m1a2Map.v22.ratioLabel, '2架=1辆');
  assert.equal(m1a2Map.v22.deliveryMode, AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING);
  assert.equal(m1a2Map.v22.sortieFreight, 80);
  assert.equal(m1a2Map.ch53.sortieFreight, 70);
  assert.equal(m1a2Map.ch47.sortieFreight, 60);

  // Bradley 30t 履带步战：C-17=2辆, C-130=1辆, V-22=2架1辆, CH-53/CH-47=1架1辆
  const m3a3Map = Object.fromEntries(resolveDeliveryOptionsForVehicle({ slug: 'US_M3A3' }).map(o => [o.tier, o]));
  assert.equal(m3a3Map.c17.ratioLabel, '1架=2辆');
  assert.equal(m3a3Map.c130.ratioLabel, '1架=1辆');
  assert.equal(m3a3Map.c130.deliveryMode, AIRDROP_DELIVERY_MODES.PARACHUTE);
  assert.equal(m3a3Map.v22.ratioLabel, '2架=1辆');
  assert.equal(m3a3Map.ch53.deliveryMode, AIRDROP_DELIVERY_MODES.LONG_SLING);
  assert.equal(m3a3Map.ch47.deliveryMode, AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING);
  assert.equal(m3a3Map.ch47.modelSlug, 'US_Ch47');

  // Stryker 中型轮式：C-130=2辆，V-22=2架1辆
  const strykerMap = Object.fromEntries(resolveDeliveryOptionsForVehicle({ slug: 'US_STRYKER_ICV' }).map(o => [o.tier, o]));
  assert.equal(strykerMap.c130.ratioLabel, '1架=2辆');
  assert.equal(strykerMap.v22.ratioLabel, '2架=1辆');
  assert.equal(strykerMap.ch53.ratioLabel, '1架=1辆');

  // LMTV 轻卡：C-17=3辆，C-130=2辆，V-22/CH-53/CH-47=1辆
  const lmtvMap = Object.fromEntries(resolveDeliveryOptionsForVehicle({ slug: 'US_LMTV' }).map(o => [o.tier, o]));
  assert.equal(lmtvMap.c17.ratioLabel, '1架=3辆');
  assert.equal(lmtvMap.c130.ratioLabel, '1架=2辆');
  assert.equal(lmtvMap.v22.deliveryMode, AIRDROP_DELIVERY_MODES.TILTROTOR_HOVER);

  // IFAV 普通超轻 vs RSOV 特战超轻
  const ifavMap = Object.fromEntries(resolveDeliveryOptionsForVehicle({ slug: 'US_IFAV' }).map(o => [o.tier, o]));
  assert.equal(ifavMap.c17.ratioLabel, '1架=4辆');
  assert.equal(ifavMap.c130.ratioLabel, '1架=3辆');
  assert.equal(ifavMap.ch53.ratioLabel, '1架=2辆');
  assert.equal(ifavMap.ch47.ratioLabel, '1架=2辆');
  assert.equal(ifavMap.ch47.modelSlug, 'US_Ch47');

  const rsovCh47 = resolveDeliveryOptionsForVehicle({ slug: 'US_RSOV' }).find(o => o.tier === 'ch47');
  assert.equal(rsovCh47.modelSlug, 'US_MH47');
  assert.equal(rsovCh47.deliveryMode, AIRDROP_DELIVERY_MODES.SPECOPS_RAMP);
  assert.equal(rsovCh47.ratioLabel, '1架=1辆');
  assert.equal(rsovCh47.maxPerFlight, 1);

  // 强制指定 US_MH47 承运 M1A2 / Stryker 时自动切换外挂重吊，绝不走 specops_ramp
  const mh47Heavy = deriveDeliveryTierSpec('US_MH47', { itemsOrVehicle: { slug: 'US_M1A2_SEP3' } });
  assert.equal(mh47Heavy.deliveryMode, AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING);
  assert.notEqual(mh47Heavy.deliveryMode, AIRDROP_DELIVERY_MODES.SPECOPS_RAMP);
  assert.equal(mh47Heavy.modelSlug, 'US_Ch47');
});

// 4. ba-source-ssot-v1 航速与迷雾视野派生口径验证
runCase('4. ba-source-ssot-v1 航速/视野倍率派生及旋翼低空(1100~1300m)与固定翼(2000m)区分', () => {
  const c17 = deriveDeliveryTierSpec('c17');
  const c130 = deriveDeliveryTierSpec('c130');
  const v22 = deriveDeliveryTierSpec('v22');
  const ch53 = deriveDeliveryTierSpec('ch53');
  const ch47 = deriveDeliveryTierSpec('ch47');
  const mh47 = deriveDeliveryTierSpec('US_MH47');

  assert.equal(c17.cruiseSpeedMps, 165);
  assert.equal(c17.dropSpeedMps, 95);
  assert.equal(c17.egressSpeedMps, 175);
  assert.equal(c130.cruiseSpeedMps, 135);
  assert.equal(c130.dropSpeedMps, 85);
  assert.equal(c130.egressSpeedMps, 145);
  assert.equal(v22.cruiseSpeedMps, 120);
  assert.equal(ch53.cruiseSpeedMps, 75);
  assert.equal(ch47.cruiseSpeedMps, 70);
  assert.equal(mh47.cruiseSpeedMps, 70);

  // 固定翼 2000m 走廊视野 vs 旋翼/鱼鹰 1100~1300m 低空圆形视野
  const vC17 = resolveTransportVisionProfile('c17');
  const vC130 = resolveTransportVisionProfile('c130');
  const vV22 = resolveTransportVisionProfile('v22');
  const vCh53 = resolveTransportVisionProfile('ch53');
  const vCh47 = resolveTransportVisionProfile('US_Ch47');
  const vMh47 = resolveTransportVisionProfile('US_MH47');

  assert.equal(vC17.effectiveOpticsM, FIXED_WING_TRANSPORT_OPTICS_M);
  assert.equal(vC130.effectiveOpticsM, FIXED_WING_TRANSPORT_OPTICS_M);
  assert.equal(vC17.shape, 'corridor');
  assert.equal(vC130.shape, 'corridor');

  for (const vp of [vV22, vCh53, vCh47, vMh47]) {
    assert.equal(vp.shape, 'circle', `${vp.slug} 应为低空圆形视野`);
    assert.equal(vp.altitudeMode, 'low');
    assert.ok(
      vp.baseOpticsM >= ROTOR_TRANSPORT_OPTICS_RANGE_M.min && vp.baseOpticsM <= ROTOR_TRANSPORT_OPTICS_RANGE_M.max,
      `${vp.slug} 视野 ${vp.baseOpticsM}m 超出 1100~1300m 口径`,
    );
    assert.equal(vp.penetrationTier, 255);
  }

  // 非 1.0x 全局倍率同步响应验证（严禁写死最终值）
  const customScales = { ...GLOBAL_BALANCE_SCALES, airSpeedScale: 1.2, opticsScale: 0.5 };
  const c17Scaled = deriveDeliveryTierSpec('c17', { scales: customScales });
  const ch53Scaled = deriveDeliveryTierSpec('ch53', { scales: customScales });
  assert.equal(c17Scaled.cruiseSpeedMps, 198);
  assert.equal(ch53Scaled.cruiseSpeedMps, 90);
  assert.equal(c17Scaled.opticsM, 1000);
  assert.equal(ch53Scaled.opticsM, 600);
});

// 5. 固定翼整数混编权重(12/6)、LAPES隔离、旋翼禁止混编、双车外挂、costScale 运费派生与一期兼容 ETA
runCase('5. 固定翼整数混编(12/6)、LAPES隔离、旋翼单型打包、costScale运费与一期兼容ETA校验', () => {
  const m1a2 = { slug: 'US_M1A2_SEP3', iconKind: 'mbt', deployCategory: 'armor' };
  const bradley = { slug: 'US_M3A3', iconKind: 'recon', deployCategory: 'recon_ifv' };
  const stryker = { slug: 'US_STRYKER_ICV', iconKind: 'ifv', deployCategory: 'recon_ifv' };
  const hmmwv = { slug: 'US_HMMWV_BASE', iconKind: 'recon', deployCategory: 'recon_ifv' };
  const lmtv = { slug: 'US_LMTV', iconKind: 'supply', deployCategory: 'supply' };
  const gmv = { slug: 'US_HMMWV_gmv', iconKind: 'recon', deployCategory: 'recon_ifv' };

  // 自动推荐默认档位
  assert.equal(resolveDefaultDeliveryTier(m1a2), 'c17');
  assert.equal(resolveDefaultDeliveryTier(stryker), 'c130');
  assert.equal(resolveDefaultDeliveryTier(lmtv), 'ch47');
  assert.equal(resolveDefaultDeliveryTier(hmmwv), 'v22');
  assert.equal(resolveDefaultDeliveryTier([stryker, stryker]), 'c130');
  assert.equal(resolveDefaultDeliveryTier([hmmwv, hmmwv, hmmwv]), 'c130');
  assert.equal(resolveDefaultDeliveryTier([hmmwv, hmmwv, hmmwv, hmmwv]), 'c17');

  // C-17 混编整数权重(12)：1 Bradley(6) + 2 Humvee(3+3) = 12 刚好 1 架
  const c17Exact = evaluateAirdropCargoManifest([bradley, hmmwv, hmmwv], 'c17');
  assert.equal(c17Exact.fits, true);
  assert.equal(c17Exact.cargoWeightUnits, 12);
  assert.equal(c17Exact.cargoCapWeight, 12);
  assert.equal(c17Exact.requiredSorties, 1);
  assert.equal(c17Exact.totalFreightCost, 60);

  // 1 重(12) + 1 超轻(3) = 15 > 12，单架次拦截但自动拆出需 2 架次
  const overC17 = canAddToAirdropCargo([m1a2], hmmwv, 'c17');
  assert.equal(overC17.ok, false);
  assert.equal(overC17.nextEval.requiredSorties, 2);

  // C-130 混编(6)：1 Stryker(3) + 1 LMTV(3) = 6 刚好 1 架
  const c130Mix = evaluateAirdropCargoManifest([stryker, lmtv], 'c130');
  assert.equal(c130Mix.fits, true);
  assert.equal(c130Mix.cargoWeightUnits, 6);
  assert.equal(c130Mix.totalFreightCost, 45);

  // C-130 重甲 LAPES 专机隔离：单装 M1A2 合法走 lapes_extract(75)，混装 1 Humvee 触发 hasLapesMixConflict
  const c130LapesSingle = evaluateAirdropCargoManifest([m1a2], 'c130');
  assert.equal(c130LapesSingle.fits, true);
  assert.equal(c130LapesSingle.isLapes, true);
  assert.equal(c130LapesSingle.deliveryMode, AIRDROP_DELIVERY_MODES.LAPES_EXTRACT);
  assert.equal(c130LapesSingle.totalFreightCost, 75);
  assert.equal(c130LapesSingle.spec.dropAltM, LAPES_EXTRACTION_SPEC.aglDefaultM);

  const c130LapesConflict = evaluateAirdropCargoManifest([m1a2, hmmwv], 'c130');
  assert.equal(c130LapesConflict.fits, false);
  assert.equal(c130LapesConflict.hasLapesMixConflict, true);
  assert.equal(c130LapesConflict.requiredSorties, 2);

  // 旋翼/鱼鹰双机重吊 & 禁止混编
  const v22Tandem = evaluateAirdropCargoManifest([m1a2], 'v22');
  assert.equal(v22Tandem.fits, true);
  assert.equal(v22Tandem.isTandemHeavyLift, true);
  assert.equal(v22Tandem.requiredAircraftCount, 2);
  assert.equal(v22Tandem.totalFreightCost, 80);
  assert.equal(v22Tandem.spacingM, 28);
  assert.equal(canAddToAirdropCargo([stryker], hmmwv, 'ch53').ok, false);

  // CH-53 / CH-47 双车超轻外挂与 MH-47G 单辆特战跳板
  assert.equal(evaluateAirdropCargoManifest([hmmwv, hmmwv], 'ch53').deliveryMode, AIRDROP_DELIVERY_MODES.LONG_SLING_TWIN);
  const ch47Twin = evaluateAirdropCargoManifest([hmmwv, hmmwv], 'ch47');
  assert.equal(ch47Twin.fits, true);
  assert.equal(ch47Twin.deliveryMode, AIRDROP_DELIVERY_MODES.DUAL_HOOK_TWIN_SLING);
  assert.equal(ch47Twin.modelSlug, 'US_Ch47');
  assert.equal(ch47Twin.totalFreightCost, 30);

  const mh47Eval = evaluateAirdropCargoManifest([gmv], 'ch47');
  assert.equal(mh47Eval.fits, true);
  assert.equal(mh47Eval.modelSlug, 'US_MH47');
  assert.equal(mh47Eval.vehiclesPerSortie, 1);
  assert.equal(canAddToAirdropCargo([gmv], gmv, 'ch47').ok, false);

  // 按架次打包调度器 + costScale 全局运费联动
  const dispatch2C17 = planSortieDispatchOrder(hmmwv, 'c17', { dispatchGroups: 2 });
  assert.equal(dispatch2C17.totalVehicles, 8);
  assert.equal(dispatch2C17.requiredAircraftCount, 2);
  assert.equal(dispatch2C17.totalFreightCost, 120);

  const scaledFreight = deriveSortieFreightCost('c130', {
    vehicleInfo: m1a2,
    scales: { ...GLOBAL_BALANCE_SCALES, costScale: 2.0 },
  });
  assert.equal(scaledFreight, 150);

  // 一期 C-17 / C-130 兼容校验：配额格数 + computeNearestEdgeInbound ETA 精确一致
  const legacyC17 = resolveAirdropPayloadQuota(m1a2, null, { legacyFixedWingOnly: true });
  const legacyC130Med = resolveAirdropPayloadQuota(stryker, null, { legacyFixedWingOnly: true });
  const legacyC130Light = resolveAirdropPayloadQuota(hmmwv, null, { legacyFixedWingOnly: true });
  assert.equal(legacyC17.capacitySlots, 4);
  assert.equal(legacyC17.slotCost, 2);
  assert.equal(legacyC17.approachAltM, 148);
  assert.equal(legacyC130Med.capacitySlots, 3);
  assert.equal(legacyC130Med.slotCost, 1.5);
  assert.equal(legacyC130Light.capacitySlots, 3);
  assert.equal(legacyC130Light.slotCost, 1);

  const inboundNew = computeNearestEdgeInbound(1200, -800, DEFAULT_BATTLEFIELD_BOUNDS, {
    kind: 'airdrop',
    cruiseSpeedMps: legacyC17.cruiseSpeedMps,
    dropSpeedMps: legacyC17.dropSpeedMps,
    decelDistM: legacyC17.decelDistM,
    leadDistM: legacyC17.leadDistM,
    dropAltM: legacyC17.dropAltM,
    descentSpeedMps: legacyC17.descentSpeedMps,
    fireAltM: legacyC17.fireAltM,
  });
  const inboundBaseline = computeNearestEdgeInbound(1200, -800, DEFAULT_BATTLEFIELD_BOUNDS, {
    kind: 'airdrop',
    cruiseSpeedMps: 165,
    dropSpeedMps: 95,
    decelDistM: 700,
    leadDistM: 58,
    dropAltM: 95,
    descentSpeedMps: 26.0,
    fireAltM: 4.6,
  });
  assert.equal(inboundNew.etaSec, inboundBaseline.etaSec);
  assert.equal(inboundNew.distM, inboundBaseline.distM);
});

// 6. 5 档分机型并发限流（1/2/2/3/3）、全局 5/10 门限、投完即释放与合单放行
runCase('6. 并发门禁：分机型限流(1/2/2/3/3)、全局5架、总在空10架、投完切离场即刻释放与合单放行', () => {
  // C-17 限 1
  const gC17Full = checkFleetConcurrencyGate({
    activeFlights: [{ tier: 'c17', stage: 'inbound' }],
    requestedTier: 'c17',
  });
  assert.equal(gC17Full.ok, false);
  assert.equal(gC17Full.reasonCode, 'TIER_CONCURRENCY_FULL');
  // 此时 C-130 / V-22 / CH-53 / CH-47 仍可派出
  assert.equal(checkFleetConcurrencyGate({ activeFlights: [{ tier: 'c17', stage: 'inbound' }], requestedTier: 'c130' }).ok, true);

  // C-130 限 2、V-22 限 2
  const twoC130 = [{ tier: 'c130', stage: 'inbound' }, { modelSlug: 'US_C130_SuperHercules', stage: 'dropping' }];
  assert.equal(checkFleetConcurrencyGate({ activeFlights: twoC130, requestedTier: 'c130' }).reasonCode, 'TIER_CONCURRENCY_FULL');
  const twoV22 = [{ modelSlug: 'US_MV-22_b', stage: 'inbound' }, { modelSlug: 'US_CV-22_b', stage: 'hover' }];
  assert.equal(checkFleetConcurrencyGate({ activeFlights: twoV22, requestedTier: 'v22' }).reasonCode, 'TIER_CONCURRENCY_FULL');

  // CH-53 限 3、CH-47 限 3
  const threeCh53 = [
    { modelSlug: 'US_CH53K', stage: 'inbound' },
    { modelSlug: 'US_CH53', stage: 'hover' },
    { tier: 'ch53', stage: 'sling_lower' },
  ];
  assert.equal(checkFleetConcurrencyGate({ activeFlights: threeCh53, requestedTier: 'ch53' }).reasonCode, 'TIER_CONCURRENCY_FULL');
  const threeCh47 = [
    { modelSlug: 'US_Ch47', stage: 'inbound' },
    { modelSlug: 'US_MH47', stage: 'ramp_unload' },
    { tier: 'ch47', stage: 'approach' },
  ];
  assert.equal(checkFleetConcurrencyGate({ activeFlights: threeCh47, requestedTier: 'ch47' }).reasonCode, 'TIER_CONCURRENCY_FULL');

  // 全局 5 架混飞上限拦截
  const fiveDelivering = [
    { tier: 'c17', stage: 'inbound' },
    { tier: 'c130', stage: 'approach' },
    { tier: 'v22', stage: 'hover' },
    { tier: 'ch53', stage: 'inbound' },
    { tier: 'ch47', stage: 'inbound' },
  ];
  const gGlobalFull = checkFleetConcurrencyGate({ activeFlights: fiveDelivering, requestedTier: 'ch47' });
  assert.equal(gGlobalFull.ok, false);
  assert.equal(gGlobalFull.reasonCode, 'GLOBAL_CONCURRENCY_FULL');
  assert.equal(gGlobalFull.globalDeliveringCount, 5);

  // 合单放行不受新建架次并发上限拦截
  const gMerged = checkFleetConcurrencyGate({
    activeFlights: fiveDelivering,
    requestedTier: 'c130',
    allowMerge: true,
    mergeHost: fiveDelivering[1],
  });
  assert.equal(gMerged.ok, true);
  assert.equal(gMerged.merged, true);
  assert.equal(gMerged.reasonCode, 'MERGED');

  // 投送完成切入离场（egress / egress_climb / egress_turn / egress_exit）即刻释放全局与分机型名额！
  const releasedFleet = [
    { tier: 'c17', stage: 'egress_climb' },
    { tier: 'c130', stage: 'egress_turn' },
    { tier: 'v22', stage: 'egress_exit' },
    { tier: 'ch53', stage: 'egress' },
    { tier: 'ch47', stage: 'inbound' },
  ];
  assert.equal(isFlightOccupyingDeliverySlot(releasedFleet[0]), false);
  assert.equal(isFlightInAir(releasedFleet[0]), true);
  const gAfterRelease = checkFleetConcurrencyGate({ activeFlights: releasedFleet, requestedTier: 'c17' });
  assert.equal(gAfterRelease.ok, true);
  assert.equal(gAfterRelease.globalDeliveringCount, 1);
  assert.equal(gAfterRelease.egressingCount, 4);
  assert.equal(gAfterRelease.totalInAirCount, 5);
  assert.equal(gAfterRelease.tierSummary.c17.remaining, 1);

  // 在空总上限 10 架防线（5 架投送 + 5 架离场在空 = 10 架；即使释放为 4 投送 + 6 离场 = 10 架仍拦新派）
  const tenInAir = [
    { tier: 'c17', stage: 'egress_exit' },
    { tier: 'c130', stage: 'egress_turn' },
    { tier: 'c130', stage: 'egress_climb' },
    { tier: 'v22', stage: 'egress_turn' },
    { tier: 'ch53', stage: 'egress_exit' },
    { tier: 'ch47', stage: 'egress_climb' },
    { tier: 'c130', stage: 'inbound' },
    { tier: 'v22', stage: 'inbound' },
    { tier: 'ch53', stage: 'inbound' },
    { tier: 'ch47', stage: 'inbound' },
  ];
  const gTotalFull = checkFleetConcurrencyGate({ activeFlights: tenInAir, requestedTier: 'c17' });
  assert.equal(gTotalFull.ok, false);
  assert.equal(gTotalFull.reasonCode, 'TOTAL_AIRSPACE_FULL');
  assert.equal(gTotalFull.totalInAirCount, 10);
  assert.equal(gTotalFull.globalDeliveringCount, 4);

  // 已完成销毁（done）不再计入在空
  const withDone = [...tenInAir.slice(0, 9), { tier: 'ch47', stage: 'done' }];
  assert.equal(checkFleetConcurrencyGate({ activeFlights: withDone, requestedTier: 'c17' }).ok, true);

  // 双机协同原子 2 槽并发门禁：剩余 1 槽绝不派发半对编组
  const oneV22Busy = [{ tier: 'v22', stage: 'inbound' }];
  const tandemV22Blocked = checkFleetConcurrencyGate({ activeFlights: oneV22Busy, requestedTier: 'v22', requiredSlots: 2 });
  assert.equal(tandemV22Blocked.ok, false);
  assert.equal(tandemV22Blocked.reasonCode, 'TIER_CONCURRENCY_FULL');

  const fourGlobalBusy = [
    { tier: 'c17', stage: 'inbound' },
    { tier: 'c130', stage: 'inbound' },
    { tier: 'c130', stage: 'approach' },
    { tier: 'ch53', stage: 'inbound' },
  ];
  const tandemGlobalBlocked = checkFleetConcurrencyGate({ activeFlights: fourGlobalBusy, requestedTier: 'ch47', requiredSlots: 2 });
  assert.equal(tandemGlobalBlocked.ok, false);
  assert.equal(tandemGlobalBlocked.reasonCode, 'GLOBAL_CONCURRENCY_FULL');

  // 双机同时进 egress 即刻同步释放 2 个名额
  const tandemReleased = [
    { tier: 'ch53', stage: 'egress_turn' },
    { tier: 'ch53', stage: 'egress_climb' },
  ];
  const tandemAfterRelease = checkFleetConcurrencyGate({ activeFlights: tandemReleased, requestedTier: 'ch53', requiredSlots: 2 });
  assert.equal(tandemAfterRelease.ok, true);
  assert.equal(tandemAfterRelease.tierSummary.ch53.tandemAvailable, true);
});

// 7. 5 架并发空域高度错层、横向偏移与方位微偏防叠机
runCase('7. 5架并发空域错层：不同机型高度带零碰撞、同机型连呼垂直+横向+方位全错峰', () => {
  // 场景 A：5 档各 1 架同时从东侧切入
  const mixedActive = [];
  const mixedSlots = [];
  for (const tier of AIRDROP_DELIVERY_TIER_ORDER) {
    const slot = computeAirspaceStaggerSlot(mixedActive, tier, { entryEdge: 'E' });
    mixedSlots.push(slot);
    mixedActive.push({ tier, entryEdge: 'E', ...slot });
  }
  // 验证 5 个高度严格递减且任意两机高度差 >= 20m，且槽位号 0..4 唯一
  const alts = mixedSlots.map(s => s.approachAltM);
  assert.deepEqual(mixedSlots.map(s => s.slotIndex), [0, 1, 2, 3, 4]);
  for (let i = 0; i < alts.length - 1; i += 1) {
    assert.ok(alts[i] - alts[i + 1] >= 20, `相邻机型高度带间距过小: ${alts[i]} vs ${alts[i + 1]}`);
  }

  // 场景 B：3 架 CH-53 + 2 架 C-130 同侧并发，验证 3D 距离远离叠机风险
  const sameSideFleet = [];
  const entries = ['c130', 'c130', 'ch53', 'ch53', 'ch53'];
  const assigned = [];
  for (const tier of entries) {
    const slot = computeAirspaceStaggerSlot(sameSideFleet, tier, { entryEdge: 'W' });
    assigned.push(slot);
    sameSideFleet.push({ tier, entryEdge: 'W', ...slot });
  }
  for (let i = 0; i < assigned.length; i += 1) {
    for (let j = i + 1; j < assigned.length; j += 1) {
      const dAlt = Math.abs(assigned[i].approachAltM - assigned[j].approachAltM);
      const dLat = Math.abs(assigned[i].lateralOffsetM - assigned[j].lateralOffsetM);
      const dist3d = Math.hypot(dAlt, dLat);
      assert.ok(dist3d >= 45, `第 ${i} 与 ${j} 架错层间距不足 (${dist3d.toFixed(1)}m)`);
    }
  }
  // 左右离场建议分布均衡（5 架中左右至少各 2 架）
  const leftCount = assigned.filter(s => s.turnSideBias < 0).length;
  const rightCount = assigned.filter(s => s.turnSideBias > 0).length;
  assert.ok(leftCount >= 2 && rightCount >= 2, `左右分流偏置失衡: L=${leftCount}, R=${rightCount}`);
});

// 8. 固定翼底座离场边界求交与旋翼折返点出界距离辅助
runCase('8. 固定翼底座新增纯规则：computeEgressBoundaryIntersection 与 computeRotorTurnaroundExit 边界/退化全防护', () => {
  const b = DEFAULT_BATTLEFIELD_BOUNDS;
  // 东向出界
  const hitE = computeEgressBoundaryIntersection(500, 200, Math.PI * 0.5, b, { exitMarginM: 320 });
  assert.equal(hitE.edge, 'E');
  assert.equal(hitE.originInsideBounds, true);
  assert.ok(Math.abs(hitE.boundaryX - b.maxX) < 1e-6);
  assert.ok(hitE.exitX >= b.maxX + 320 - 1e-6);

  // 极小掠角防滞留（靠东边界 1m 处近似向南飞行）
  const grazing = computeEgressBoundaryIntersection(b.maxX - 1, 0, 0.01, b, { exitMarginM: 320 });
  assert.ok(
    grazing.exitX >= b.maxX + 320 - 1e-3 || grazing.exitZ >= b.maxZ + 320 - 1e-3,
    `掠角出界未充分离开外扩包围盒: (${grazing.exitX}, ${grazing.exitZ})`,
  );

  // 已在界外向外飞行 & 向内穿场两种场景
  const outsideOut = computeEgressBoundaryIntersection(b.maxX + 80, 0, Math.PI * 0.5, b, { exitMarginM: 320 });
  assert.equal(outsideOut.originInsideBounds, false);
  assert.equal(outsideOut.edge, 'E');
  assert.ok(outsideOut.exitX >= b.maxX + 320 - 1e-3);

  const outsideIn = computeEgressBoundaryIntersection(b.maxX + 50, 0, -Math.PI * 0.5, b, { exitMarginM: 300 });
  assert.equal(outsideIn.edge, 'W');
  assert.ok(outsideIn.boundaryDistM > 9000);
  assert.ok(outsideIn.exitX <= b.minX - 300 + 1e-3);

  // NaN / 退化输入防护
  const nanSafe = computeEgressBoundaryIntersection(NaN, undefined, NaN, null);
  assert.ok(Number.isFinite(nanSafe.exitX) && Number.isFinite(nanSafe.exitZ) && nanSafe.exitDistM >= 450);

  // 旋翼折返默认反向出界
  const rotRev = computeRotorTurnaroundExit(1000, -500, Math.PI * 0.5, b, { preferredEdge: 'reverse' });
  assert.equal(rotRev.edge, 'W');
  assert.ok(Math.abs(Math.abs(rotRev.turnDeltaRad) - Math.PI) < 1e-6);
  assert.ok(rotRev.exitX <= b.minX - 300 + 1e-3);

  // 旋翼最近边折返
  const rotNear = computeRotorTurnaroundExit(3800, 0, -Math.PI * 0.5, b, { preferredEdge: 'nearest' });
  assert.equal(rotNear.edge, 'E');
  assert.ok(rotNear.boundaryDistM <= 800);
});

// 9. 固定翼压坡爬升折返轨迹：C1 连续、左右分流、贴边防越界与完整出界收敛
runCase('9. 固定翼压坡爬升折返(planBankedEgressTurn)：C1连续无尖角、左右分流、贴边防越界与完整收敛', () => {
  const b = DEFAULT_BATTLEFIELD_BOUNDS;
  // 2 架 C-130 同区域同向投送，应自动左右分流
  const p1 = planBankedEgressTurn({ tier: 'c130', x: 0, z: 0, y: 80, yaw: Math.PI * 0.5 }, b, []);
  const p2 = planBankedEgressTurn(
    { tier: 'c130', x: 80, z: 60, y: 80, yaw: Math.PI * 0.5 },
    b,
    [{ tier: 'c130', x: 0, z: 0, yaw: Math.PI * 0.5, egressPlan: p1 }],
  );
  assert.equal(p1.turnSign * p2.turnSign, -1, `双机未形成左右分流: p1=${p1.turnSign}, p2=${p2.turnSign}`);
  assert.equal(p1.turnArcInsideBounds, true);
  assert.equal(p2.turnArcInsideBounds, true);

  // 验证三段交界处严格 C0 + C1 连续，且全线航向变化平滑无尖角
  for (const plan of [p1, p2]) {
    const eps = 1e-5;
    const beforeTurn = sampleBankedEgressTurn(plan, plan.climbDurationSec - eps);
    const atTurn = sampleBankedEgressTurn(plan, plan.climbDurationSec);
    assert.ok(Math.hypot(atTurn.x - beforeTurn.x, atTurn.z - beforeTurn.z) < 0.05, '爬升→转弯位置跳变');
    assert.ok(Math.abs(wrapAngleRad(atTurn.yaw - beforeTurn.yaw)) < 1e-3, '爬升→转弯航向尖角');

    const beforeExit = sampleBankedEgressTurn(plan, plan.climbDurationSec + plan.turnDurationSec - eps);
    const atExit = sampleBankedEgressTurn(plan, plan.climbDurationSec + plan.turnDurationSec);
    assert.ok(Math.hypot(atExit.x - beforeExit.x, atExit.z - beforeExit.z) < 0.05, '转弯→离场位置跳变');
    assert.ok(Math.abs(wrapAngleRad(atExit.yaw - beforeExit.yaw)) < 1e-3, '转弯→离场航向尖角');

    // 验证滚转坡度与固定翼底座同号（左转 bankDeg > 0，右转 bankDeg < 0）
    const midTurn = sampleBankedEgressTurn(plan, plan.climbDurationSec + plan.turnDurationSec * 0.5);
    assert.equal(midTurn.phase, 'egress_turn');
    assert.equal(Math.sign(midTurn.bankDeg), -plan.turnSign);
    assert.ok(Math.abs(midTurn.bankDeg) >= plan.maxBankDeg * 0.9);

    // 整条采样线逐步航向变化连续，且终点严格越过 9km 战区边界并标记 completed
    const poly = sampleEgressPolyline(plan, 0.2);
    assert.ok(poly.some(pt => pt.phase === 'egress_climb'));
    assert.ok(poly.some(pt => pt.phase === 'egress_turn'));
    assert.ok(poly.some(pt => pt.phase === 'egress_exit'));
    for (let i = 1; i < poly.length; i += 1) {
      const dYaw = Math.abs(wrapAngleRad(poly[i].yaw - poly[i - 1].yaw));
      assert.ok(dYaw < 0.16, `固定翼轨迹相邻采样航向跳变过大: ${dYaw.toFixed(4)} rad`);
    }
    const endPt = poly[poly.length - 1];
    assert.equal(endPt.completed, true);
    assert.equal(endPt.pastBoundary, true);
    const outside = endPt.x < b.minX || endPt.x > b.maxX || endPt.z < b.minZ || endPt.z > b.maxZ;
    assert.equal(outside, true, `终点未飞出 9km 边界: (${endPt.x}, ${endPt.z})`);
  }

  // 贴边安全测试：C-17 紧靠北边界向东投送，必须自动向右（南侧战区内）压坡，禁止向北越界
  const nearNorth = planBankedEgressTurn(
    { tier: 'c17', x: 500, z: b.minZ + 380, y: 95, yaw: Math.PI * 0.5, turnSideBias: -1 },
    b,
    [],
  );
  assert.equal(nearNorth.turnSign, 1, '靠北边界向东飞行必须强制右转入战区内侧');
  assert.equal(nearNorth.turnArcInsideBounds, true);
  assert.ok(nearNorth.minArcBoundaryMarginM >= 90);

  // 贴角落极限测试：C-17 距东北角仅 700m 向东飞行，自动收缩爬升与转弯半径不越界
  const nearCorner = planBankedEgressTurn(
    { tier: 'c17', x: b.maxX - 700, z: b.minZ + 520, y: 95, yaw: Math.PI * 0.5 },
    b,
    [],
  );
  assert.equal(nearCorner.turnSign, 1);
  assert.equal(nearCorner.turnArcInsideBounds, true, `东北角转弯越界 margin=${nearCorner.minArcBoundaryMarginM}`);
});

// 10. 旋翼/鱼鹰拉起甩尾折返轨迹：紧凑半径、V-22 短舱 90°→0° 倾转、左右分流与 C1 连续
runCase('10. 旋翼/鱼鹰拉起甩尾折返(planRotorEgressTurn)：紧凑半径、V-22短舱90°→0°倾转、左右分流与边界收敛', () => {
  const b = DEFAULT_BATTLEFIELD_BOUNDS;
  const v22Plan = planRotorEgressTurn({ modelSlug: 'US_MV-22_b', x: -600, z: 400, y: 14, yaw: 0 }, b, []);
  const ch53Plan = planRotorEgressTurn({ modelSlug: 'US_CH53K', x: -520, z: 420, y: 28, yaw: 0 }, b, [{ tier: 'v22', x: -600, z: 400, yaw: 0, egressPlan: v22Plan }]);
  const ch47Plan = planRotorEgressTurn({ modelSlug: 'US_MH47', x: 300, z: -200, y: 4.5, yaw: -Math.PI * 0.5 }, b, []);

  assert.equal(v22Plan.kind, 'tiltrotor_whip');
  assert.equal(ch53Plan.kind, 'rotor_whip');
  assert.equal(ch47Plan.kind, 'rotor_whip');
  // 旋翼转弯半径明显小于固定翼 C-130 (340m)
  assert.ok(ch47Plan.turnRadiusM < ch53Plan.turnRadiusM && ch53Plan.turnRadiusM < v22Plan.turnRadiusM && v22Plan.turnRadiusM < 200);
  // 同区域两架旋翼/倾转自动左右分流
  assert.equal(v22Plan.turnSign * ch53Plan.turnSign, -1);

  // 验证 V-22 短舱倾转从 90° 平滑过渡至 0°
  const vStart = sampleRotorEgressTurn(v22Plan, 0);
  const vClimbEnd = sampleRotorEgressTurn(v22Plan, v22Plan.climbDurationSec);
  const vExit = sampleRotorEgressTurn(v22Plan, v22Plan.climbDurationSec + v22Plan.turnDurationSec + 0.1);
  assert.equal(vStart.nacelleTiltDeg, 90);
  assert.ok(vClimbEnd.nacelleTiltDeg > 30 && vClimbEnd.nacelleTiltDeg < 60, `V-22 爬升末短舱角异常: ${vClimbEnd.nacelleTiltDeg}`);
  assert.equal(vExit.nacelleTiltDeg, 0);

  // 验证三款旋翼均 C1 连续、转弯弧全在 9km 战区内且最终完整飞出边界
  for (const plan of [v22Plan, ch53Plan, ch47Plan]) {
    assert.equal(plan.turnArcInsideBounds, true);
    const poly = sampleEgressPolyline(plan, 0.15);
    assert.ok(poly.some(pt => pt.phase === 'egress_climb'));
    assert.ok(poly.some(pt => pt.phase === 'egress_turn'));
    assert.ok(poly.some(pt => pt.phase === 'egress_exit'));
    const endPt = poly[poly.length - 1];
    assert.equal(endPt.completed, true);
    assert.equal(endPt.pastBoundary, true);
    const outside = endPt.x < b.minX || endPt.x > b.maxX || endPt.z < b.minZ || endPt.z > b.maxZ;
    assert.equal(outside, true);
    // 检验统一分派封装返回等价结果
    const unified = sampleTransportEgressTurn(
      planTransportEgressTurn({ modelSlug: plan.modelSlug, x: plan.startX, z: plan.startZ, y: plan.startAltM, yaw: plan.startYawRad, turnSideBias: plan.turnSign }, b, []),
      plan.totalDurationSec,
    );
    assert.equal(unified.completed, true);
  }
});

// 11. 并发感知顺延、显式 allowAutoUpgrade 与双机协同防穿模世界坐标偏置
runCase('11. 并发感知默认推荐顺延(respectConcurrency)、超容升配与双机防穿模偏置校验', () => {
  const stryker = { slug: 'US_STRYKER_ICV' };
  const busyC130s = [
    { tier: 'c130', stage: 'inbound' },
    { tier: 'c130', stage: 'approach' },
  ];
  // 两架 C-130 占满后，开启 respectConcurrency 应顺延推荐 C-17（或 CH-53）
  const fallbackTier = resolveDefaultDeliveryTier(stryker, {
    activeFlights: busyC130s,
    respectConcurrency: true,
  });
  assert.ok(fallbackTier === 'c17' || fallbackTier === 'ch53', `应顺延至可用档位，实际=${fallbackTier}`);

  // 显式指定 v22 但开启 allowAutoUpgrade，装入 2 辆超轻车时自动升配 c130
  const upgraded = evaluateAirdropCargoManifest(
    [{ slug: 'US_IFAV' }, { slug: 'US_IFAV' }],
    'v22',
    { allowAutoUpgrade: true },
  );
  assert.equal(upgraded.fits, true);
  assert.equal(upgraded.tier, 'c130');
  assert.equal(upgraded.upgraded, true);

  // 双机协同重吊世界坐标硬间距与左右分流验证
  for (const [tier, expectedSpacing, expectedCable] of [['v22', 28, 23], ['ch47', 30, 25], ['ch53', 34, 28]]) {
    const off = planTandemFormationOffsets(tier, 420, -180, Math.PI * 0.25);
    assert.equal(off.lateralSpacingM, expectedSpacing);
    assert.equal(off.cableLengthM, expectedCable);
    assert.ok(Math.abs(off.distanceM - expectedSpacing) < 1e-2);
    assert.equal(off.leftWing.forceTurnSign, -1);
    assert.equal(off.rightWing.forceTurnSign, 1);
    assert.ok(off.minClearanceM >= 9.0);
  }
});

// 12. 9km 四边 + 四角全机型折返防越界压力测试
runCase('12. 9km战区四边与四角极限落点：全5档机型转弯弧线严守战区边界且完整收敛出界', () => {
  const b = DEFAULT_BATTLEFIELD_BOUNDS;
  const edgeCases = [
    { label: '近东边向东', x: b.maxX - 900, z: 200, yaw: Math.PI * 0.5 },
    { label: '近西边向西', x: b.minX + 900, z: -300, yaw: -Math.PI * 0.5 },
    { label: '近南边向南', x: -400, z: b.maxZ - 900, yaw: 0 },
    { label: '近北边向北', x: 600, z: b.minZ + 900, yaw: Math.PI },
    { label: '近东北角向东', x: b.maxX - 850, z: b.minZ + 620, yaw: Math.PI * 0.5 },
    { label: '近西南角向南', x: b.minX + 620, z: b.maxZ - 850, yaw: 0 },
  ];
  for (const tier of AIRDROP_DELIVERY_TIER_ORDER) {
    for (const tc of edgeCases) {
      const plan = planTransportEgressTurn({ tier, x: tc.x, z: tc.z, yaw: tc.yaw }, b, []);
      assert.equal(
        plan.turnArcInsideBounds,
        true,
        `${tier} @ ${tc.label} 转弯弧越界 (margin=${plan.minArcBoundaryMarginM}m)`,
      );
      const poly = sampleEgressPolyline(plan, 0.25);
      for (const pt of poly) {
        assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z) && Number.isFinite(pt.yaw));
        if (pt.phase === 'egress_climb' || pt.phase === 'egress_turn') {
          assert.ok(
            pt.x >= b.minX - 1 && pt.x <= b.maxX + 1 && pt.z >= b.minZ - 1 && pt.z <= b.maxZ + 1,
            `${tier} @ ${tc.label} 在 ${pt.phase} 越界 (${pt.x.toFixed(1)}, ${pt.z.toFixed(1)})`,
          );
        }
      }
      const last = poly[poly.length - 1];
      assert.equal(last.completed, true);
      assert.equal(last.pastBoundary, true);
    }
  }
});

runCase('13. 公共入口提供每种投送方式和载具分类的显示名称', () => {
  for (const mode of Object.values(AIRDROP_DELIVERY_MODES)) {
    assert.ok(AIRDROP_DELIVERY_MODE_LABELS[mode]?.trim(), `缺少投送方式名称 ${mode}`);
  }
  for (const key of GROUND_VEHICLE_CLASS_ORDER) {
    assert.ok(GROUND_VEHICLE_CLASS_LABELS[key]?.trim(), `缺少载具分类名称 ${key}`);
  }
});

runCase('14. 贴近东西边界时自动向内折返，指定向外转弯时缩小半径并保留方向', () => {
  const b = DEFAULT_BATTLEFIELD_BOUNDS;
  // 各档机型的正常转弯半径不同。选取刚好需要缩小外侧转弯半径的落点。
  const edgeDistanceM = { c17: 720, c130: 580, v22: 320, ch53: 260, ch47: 210 };
  for (const tier of AIRDROP_DELIVERY_TIER_ORDER) {
    for (const sign of [-1, 1]) {
      const x = sign < 0 ? b.maxX - edgeDistanceM[tier] : b.minX + edgeDistanceM[tier];
      const state = { tier, x, z: 0, yaw: 0 };
      const auto = planTransportEgressTurn(state, b);
      const forced = planTransportEgressTurn({ ...state, forceTurnSign: sign }, b);
      const context = `${tier} @ x=${x}`;
      assert.equal(auto.turnSign, -sign, context);
      assert.equal(forced.turnSign, sign, context);
      assert.ok(forced.turnRadiusM > 0 && forced.turnRadiusM < auto.turnRadiusM, context);
      assert.equal(forced.turnArcInsideBounds, true, context);
      const end = sampleTransportEgressTurn(forced, forced.totalDurationSec + 1);
      assert.equal(end.completed, true, context);
      assert.equal(end.pastBoundary, true, context);
    }
  }
});

const failed = results.filter(r => !r.ok);
console.log(`\n汇总: ${results.length - failed.length}/${results.length} 项通过`);
if (failed.length > 0) {
  process.exitCode = 1;
}
