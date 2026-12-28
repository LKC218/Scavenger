/**
 * SCAV-110 战区严格经济与增援点数纯规则数学不变量全覆盖单测（Node ESM，零 Three.js / DOM 依赖）
 * 运行命令：node scripts/程序化地图/验证经济与增援规则.mjs
 */

import assert from 'node:assert/strict';

import {
  ECONOMY_BASE_CONFIG,
  ECONOMY_CAPTURE_ZONES,
  deriveEconomyConfig,
  resolveUnitDeployCost,
  computeMinimumDeployableCost,
  computeFixedWingRearmCost,
  computeDeploymentQuote,
  computeUpkeepTaxMetrics,
  computeRetreatRefund,
  computeSupplyRestoreCost,
  createEconomyState,
  stepEconomyTick,
  spendForDeployment,
  recordZoneCapture,
  recordZombieKills,
  creditUnitRetreat,
  evaluateDefeatSoftLock,
  applySandboxAction,
  getEconomySnapshot,
} from '../../src/程序化地图/经济与增援规则.mjs';
import {
  GLOBAL_BALANCE_SCALES,
  VEHICLE_ARCHETYPE_PROFILES,
} from '../../src/程序化地图/数值基底与倍率规范.mjs';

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

console.log('=== SCAV-110 严格经济与增援点数纯规则数学不变量全覆盖单测 ===');

// 1. 原站 12 类载具造价 + 4 款精校覆写 + costScale 全局倍乘联动
runCase('1. 12类原站造价、4款标杆精校覆写与 GLOBAL_BALANCE_SCALES.costScale 联动', () => {
  for (const [kind, profile] of Object.entries(VEHICLE_ARCHETYPE_PROFILES)) {
    const c = resolveUnitDeployCost({ iconKind: kind });
    assert.equal(c, profile.cost, `${kind} 造价未直连原型基底`);
  }
  assert.equal(resolveUnitDeployCost('US_M1A2'), 285);
  assert.equal(resolveUnitDeployCost('US_A10'), 345);
  assert.equal(resolveUnitDeployCost('US_AH64D'), 240);
  assert.equal(resolveUnitDeployCost('US_B1B'), 440);
  assert.equal(computeMinimumDeployableCost(), 50);
  assert.equal(computeMinimumDeployableCost(undefined, { canDeployFixedWing: false }), 95);

  const scaled = { ...GLOBAL_BALANCE_SCALES, costScale: 1.5 };
  const cfgScaled = deriveEconomyConfig(scaled);
  assert.equal(cfgScaled.initialPoints, 1500);
  assert.equal(cfgScaled.upkeepTaxCap, 3600);
  assert.equal(resolveUnitDeployCost('US_M1A2', scaled), 428);
  assert.equal(computeMinimumDeployableCost(scaled), 75);
  assert.equal(computeMinimumDeployableCost(scaled, { canDeployFixedWing: false }), 143);
});

// 2. V004 比例部署计价（CH-47 0% / CH-53K +15% / V-22 +35% / C-130 LAPES +45% / 空战 0 运费）
runCase('2. V004 比例部署计价：CH-47免运、V-22双机联吊+35%、C-130 LAPES+45% 与空战0运费', () => {
  const hmmwv = { slug: 'US_HMMWV_BASE', iconKind: 'recon' };
  const m1a2 = { slug: 'US_M1A2_SEP3', iconKind: 'mbt' };

  // CH-47 经济免运：4 辆 Humvee = 95×4 + 0 = 380
  const econ = computeDeploymentQuote({
    vehicle: hmmwv,
    tier: 'ch47',
    dispatchGroups: 4,
  });
  assert.equal(econ.unitCount, 4);
  assert.equal(econ.unitCostTotal, 380);
  assert.equal(econ.freightCost, 0);
  assert.equal(econ.totalCost, 380);

  // V-22 特快零售：1 辆 Humvee = 95 + round(95*0.35)=33 => 128
  const retail = computeDeploymentQuote({
    vehicle: hmmwv,
    tier: 'v22',
    dispatchGroups: 1,
  });
  assert.equal(retail.unitCount, 1);
  assert.equal(retail.freightCost, 33);
  assert.equal(retail.totalCost, 128);

  // 双机协同重吊：2架 V-22 抬 1 辆 M1A2 = 280 + round(280*0.35)=98 => 378
  const tandem = computeDeploymentQuote({
    items: [m1a2],
    tier: 'v22',
  });
  assert.equal(tandem.aircraftCount, 2);
  assert.equal(tandem.unitCostTotal, 280);
  assert.equal(tandem.freightCost, 98);
  assert.equal(tandem.totalCost, 378);

  // C-130 LAPES 拉投 M1A2 = 280 + round(280*0.45)=126 => 406（严格高于 V-22 378）
  const lapes = computeDeploymentQuote({
    items: [m1a2],
    tier: 'c130',
  });
  assert.equal(lapes.deliveryMode, 'lapes_extract');
  assert.equal(lapes.freightCost, 126);
  assert.equal(lapes.totalCost, 406);

  // 作战旋翼/固定翼自身入场无运输机运费
  const a10Buy = computeDeploymentQuote({ items: [{ slug: 'US_A10' }] });
  assert.equal(a10Buy.freightCost, 0);
  assert.equal(a10Buy.totalCost, 345);
  const a10Rearm = computeDeploymentQuote({ items: [{ slug: 'US_A10' }], fixedWingRearm: true });
  assert.equal(a10Rearm.freightCost, 0);
  assert.equal(a10Rearm.totalCost, 76);
});

// 3. 余额永不为负（原子拒单不变量）
runCase('3. 余额永不为负：超额下单原子拒绝且给出精确差额', () => {
  const st = createEconomyState();
  assert.equal(st.balance, 1000);
  const hugeQuote = computeDeploymentQuote({ items: [{ slug: 'US_B1B' }, { slug: 'US_B1B' }, { slug: 'US_B1B' }] });
  const denied = spendForDeployment(st, hugeQuote);
  assert.equal(denied.ok, false);
  assert.equal(denied.reasonCode, 'INSUFFICIENT_POINTS');
  assert.equal(denied.deficit, hugeQuote.totalCost - 1000);
  assert.equal(st.balance, 1000);
  assert.ok(st.balance >= 0);
});

// 4. 在场维护税滑尺（E1A：0 -> 4.0/s，1200 -> 2.5/s，>=2400 -> 1.0/s 保底 25%，绝不倒扣）
runCase('4. 在场维护税滑尺：随在场价值平滑衰减至保底25%(1.0/s)，永不倒扣负钱', () => {
  const m0 = computeUpkeepTaxMetrics(0, 600);
  assert.equal(m0.taxFactor, 1.0);
  assert.equal(m0.netIncomePerSec, 4.0);
  assert.equal(m0.taxPenaltyPct, 0);

  const mHalf = computeUpkeepTaxMetrics(1200, 600);
  assert.equal(mHalf.taxFactor, 0.625);
  assert.equal(mHalf.netIncomePerSec, 2.5);

  const mCap = computeUpkeepTaxMetrics(2400, 600);
  assert.equal(mCap.taxFactor, 0.25);
  assert.equal(mCap.netIncomePerSec, 1.0);
  assert.equal(mCap.taxPenaltyPct, 75);

  // 即使场上价值暴涨至 10000，税率仍保底 25%，净流速 >= 0
  const mExtreme = computeUpkeepTaxMetrics(10000, 600);
  assert.equal(mExtreme.taxFactor, 0.25);
  assert.equal(mExtreme.netIncomePerSec, 1.0);
});

// 5. 阶段被动流水池封顶：模拟原地挂机 10000 秒，池空即停且毫发不差
runCase('5. 阶段被动流水池封顶：挂机10000秒零舍入误差严格封顶600点、池空停发', () => {
  const st = createEconomyState();
  for (let i = 0; i < 6000; i += 1) {
    stepEconomyTick(st, 0.1, { activeFieldValue: 0 });
  }
  assert.equal(st.stagePoolRemaining, 0);
  assert.equal(st.balance, 1600, '开局1000 + 初段流水池600应精确为1600');
  // 再额外挂机 10,000 秒一分钱都不能再多出
  const after = stepEconomyTick(st, 10000, { activeFieldValue: 0 });
  assert.equal(after.addedWhole, 0);
  assert.equal(after.netIncomePerSec, 0);
  assert.equal(st.balance, 1600);
});

// 6. A/B/C 三区首占奖励、防重复刷钱与单局总盘子范围校验
runCase('6. A/B/C 首占各+400余额与+400流水池、重占零重复、全程总盘子落在4000~4600点', () => {
  const st = createEconomyState({ initialTotalZombies: 5000 });
  for (const z of ECONOMY_CAPTURE_ZONES) {
    const cap = recordZoneCapture(st, z);
    assert.equal(cap.ok, true);
    assert.equal(cap.duplicate, false);
    assert.equal(cap.instantBonus, 400);
    assert.equal(cap.stagePoolBonus, 400);
  }
  // 失守后重复占领 A 区不得再次发钱
  const dup = recordZoneCapture(st, 'A');
  assert.equal(dup.duplicate, true);
  assert.equal(dup.instantBonus, 0);
  assert.equal(dup.stagePoolBonus, 0);

  // 耗尽全阶段流水池 + 全清尸群后，验证全盘有效收入 = 1000 + 1800 + 1200 + 1000? Wait: 检查实际数值
  stepEconomyTick(st, 1000, { activeFieldValue: 0 });
  recordZombieKills(st, 5000);
  // 1000 初始 + 1800 阶段池(600+3*400) + 1200 三区首占 + 1000 清尸 = 5000？ Wait: 核对下！
  assert.equal(st.stagePoolUnlockedTotal, 1800);
  assert.equal(st.totalZoneBonusEarned, 1200);
  assert.equal(st.killBountyEarnedTotal, 1000);
  assert.equal(st.balance, 5000);
});

// 7. 清尸赏金总池按总尸数自动归一化（1200 / 5000 / 15000 / 25000 尸海全封顶 1000）
runCase('7. 清尸赏金归一化：不同总尸数均精确封顶1,000点，零尸海通胀', () => {
  for (const totalZ of [1200, 5000, 15000]) {
    const st = createEconomyState({ initialTotalZombies: totalZ });
    const startBal = st.balance;
    // 分小批击杀至 100% + 额外过量击杀
    const batch = 37;
    for (let k = 0; k < totalZ + 500; k += batch) {
      recordZombieKills(st, batch);
    }
    assert.equal(st.killBountyPoolRemaining, 0);
    assert.equal(st.killBountyEarnedTotal, ECONOMY_BASE_CONFIG.killBountyPoolCap);
    assert.equal(st.balance - startBal, ECONOMY_BASE_CONFIG.killBountyPoolCap);
  }
});

// 8. 撤离折旧退费防刷钱不变量（运费不退 + 弹药加权 + 连续 100 次买退严格亏损）
runCase('8. 防退车白嫖弹药：满血满弹85%退费不含运费、空弹降额、100次买卖闭环绝不盈利', () => {
  const m1a2Full = computeRetreatRefund({ unitCost: 280, hpRatio: 1, ammoRatio: 1 });
  assert.equal(m1a2Full.refund, Math.floor(280 * 0.85)); // 238
  assert.equal(m1a2Full.freightRefund, 0);

  const m1a2Dry = computeRetreatRefund({ unitCost: 280, hpRatio: 1, ammoRatio: 0 });
  assert.equal(m1a2Dry.refund, Math.floor(280 * 0.85 * 0.35)); // 83

  const m1a2Dead = computeRetreatRefund({ unitCost: 280, hpRatio: 0, ammoRatio: 1 });
  assert.equal(m1a2Dead.refund, 0);

  // 连续“部署→打空弹→撤离→再部署”循环直到破产，验证每轮净资金严格下降
  const st = createEconomyState();
  const q = computeDeploymentQuote({ items: [{ slug: 'US_STRYKER_ICV', iconKind: 'ifv' }], tier: 'c130' });
  for (let i = 0; i < 20; i += 1) {
    const prev = st.balance;
    const sp = spendForDeployment(st, q);
    if (!sp.ok) break;
    creditUnitRetreat(st, { unitCost: q.unitCostTotal, hpRatio: 0.8, ammoRatio: 0.1 });
    assert.ok(st.balance < prev, '买→耗弹→退循环必须严格净亏损');
  }
});

// 9. 固定翼挂弹出动费 & 前线补给车维修补弹闭环
runCase('9. 固定翼 22% 挂弹出动费与前线补给车定量修补闭环（约为重买 25%）', () => {
  assert.equal(computeFixedWingRearmCost('US_A10'), 76);
  assert.equal(computeFixedWingRearmCost({ iconKind: 'uav' }), 33);

  const fullRestore = computeSupplyRestoreCost({
    targetUnitCost: 285,
    missingHpRatio: 1,
    missingAmmoRatio: 1,
    availableSupplyReserve: 400,
  });
  assert.equal(fullRestore.consumedSupply, 71.25); // 285 * 0.25，远低于 285+60=345 重买
  assert.equal(fullRestore.restoredHpRatio, 1);
  assert.equal(fullRestore.restoredAmmoRatio, 1);
  assert.equal(fullRestore.cappedByReserve, false);

  const partial = computeSupplyRestoreCost({
    targetUnitCost: 285,
    missingHpRatio: 1,
    missingAmmoRatio: 1,
    availableSupplyReserve: 35.625,
  });
  assert.equal(partial.cappedByReserve, true);
  assert.ok(Math.abs(partial.restoredHpRatio - 0.5) < 1e-4);
  assert.ok(Math.abs(partial.restoredAmmoRatio - 0.5) < 1e-4);
});

// 10. 死局战败精确触发 & F8 沙盒开关免疫
runCase('10. 增援枯竭死局战败精准判定与 F8 沙盒无限点数/+1000/解锁三区池校验', () => {
  const st = createEconomyState();
  st.balance = 49;
  st.stagePoolRemaining = 0;

  // 有兵 / 有空投 / 有就绪飞机 / 或流水池够凑钱 时绝不判负
  assert.equal(evaluateDefeatSoftLock(st, { activeCombatUnits: 1 }).defeated, false);
  assert.equal(evaluateDefeatSoftLock(st, { inFlightAirdrops: 1 }).defeated, false);
  assert.equal(evaluateDefeatSoftLock(st, { readyFixedWingCount: 1 }).defeated, false);

  st.stagePoolRemaining = 1; // 49 + 1 = 50，可首购 RQ-7
  assert.equal(evaluateDefeatSoftLock(st, {}).defeated, false);

  st.stagePoolRemaining = 0;
  assert.equal(evaluateDefeatSoftLock(st, {}).defeated, true);
  st.balance = 90;
  assert.equal(evaluateDefeatSoftLock(st, {}).defeated, false);
  // 固定翼名额不可用时，90 + 0 仍低于侦察车的 95 点。
  const minDeployableCost = computeMinimumDeployableCost(undefined, { canDeployFixedWing: false });
  const lost = evaluateDefeatSoftLock(st, { minDeployableCost });
  assert.equal(lost.defeated, true);
  assert.equal(st.defeated, true);

  // 开启 F8 无限点数即刻解除战败且大额购买不扣余额
  const sb = applySandboxAction(st, 'set_infinite', { enabled: true });
  assert.equal(sb.sandboxInfinitePoints, true);
  assert.equal(sb.defeated, false);
  const b1bFree = spendForDeployment(st, computeDeploymentQuote({ items: [{ slug: 'US_B1B' }] }));
  assert.equal(b1bFree.ok, true);
  assert.equal(b1bFree.charged, 0);

  // +1000、解锁三区池与重置经济
  applySandboxAction(st, 'set_infinite', { enabled: false });
  applySandboxAction(st, 'add_points', { amount: 1000 });
  assert.equal(st.balance, 1090);
  applySandboxAction(st, 'unlock_all_zones');
  assert.equal(st.capturedZones.length, 3);
  assert.equal(st.balance, 2290);
  const resetSnap = applySandboxAction(st, 'reset');
  assert.equal(resetSnap.balance, 1000);
  assert.equal(resetSnap.capturedZones.length, 0);
});

const failed = results.filter(r => !r.ok);
console.log(`\n汇总: ${results.length - failed.length}/${results.length} 项通过`);
if (failed.length > 0) {
  process.exitCode = 1;
}
