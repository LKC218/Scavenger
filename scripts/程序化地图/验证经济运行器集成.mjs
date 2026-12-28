/**
 * 战区经济运行器（SCAV-112）集成验证套件，覆盖机库复飞、税率豁免、补给、退费、沙盒和支援机订单。
 */

import assert from 'node:assert/strict';
import {
  BattlefieldEconomyRunner,
  DEFAULT_SUPPLY_TRUCK_RESERVE,
  SUPPLY_AURA_RADIUS_M,
  SUPPLY_AURA_TICK_SEC,
} from '../../src/程序化地图/战区经济运行器.mjs';

function makeRunner(opts = {}) {
  return new BattlefieldEconomyRunner({
    initialTotalZombies: 25000,
    ...opts,
  });
}

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`[PASS] ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.error(`[FAIL] ${name}:`, err?.stack || err);
    process.exitCode = 1;
  }
}

test('1. 常规扣费 + 固定翼 100% 购机 / RTB 入库 / 22% 复飞 / 战毁重置 100%', () => {
  const runner = makeRunner();
  assert.equal(runner.getSnapshot().balance, 1000, '初始预算应为 1,000');

  const qMbt = runner.quoteDeployment({
    vehicle: { slug: 'US_M1A2SEP2', cost: 300, category: 'armor' },
    tier: 'c17',
    dispatchGroups: 1,
  });
  assert.equal(qMbt.unitCostTotal, 300);
  assert.equal(qMbt.freightCost, 60, 'C-17 单架次运费应为 60');
  assert.equal(qMbt.totalCost, 360);

  const spend1 = runner.trySpendForDeployment({
    vehicle: { slug: 'US_M1A2SEP2', cost: 300, category: 'armor' },
    tier: 'c17',
    dispatchGroups: 1,
  });
  assert.equal(spend1.ok, true);
  assert.equal(spend1.balance, 640);

  // 故意传入历史报价 400，校验机型档案的 A-10C 正式报价 345 优先。
  const fwSpend = runner.trySpendForDeployment({
    vehicle: { slug: 'US_A10', cost: 400, channel: 'plane' },
    slug: 'US_A10',
    isFixedWing: true,
  });
  assert.equal(fwSpend.ok, true);
  assert.equal(fwSpend.charged, 345);
  assert.equal(fwSpend.balance, 295);

  // 返航入库后按正式报价的 22% 四舍五入。
  runner.registerFixedWingRtbReady('US_A10', 'fw_a10_1');
  assert.equal(runner.getReadyFixedWingCount(), 1);
  const rearmQuote = runner.quoteDeployment({
    vehicle: { slug: 'US_A10', cost: 400, channel: 'plane' },
    slug: 'US_A10',
    isFixedWing: true,
  });
  assert.equal(rearmQuote.fixedWingRearm, true);
  assert.equal(rearmQuote.totalCost, 76);

  const rearmSpend = runner.trySpendForDeployment({
    vehicle: { slug: 'US_A10', cost: 400, channel: 'plane' },
    slug: 'US_A10',
    isFixedWing: true,
  });
  assert.equal(rearmSpend.ok, true);
  assert.equal(rearmSpend.charged, 76);
  assert.equal(rearmSpend.balance, 219);
  assert.equal(runner.getReadyFixedWingCount(), 0);

  // 若 RTB 途中战损，移除资格，需付全款（先登记再战损）
  runner.registerFixedWingRtbReady('US_A10', 'fw_a10_1');
  assert.equal(runner.markFixedWingLost('US_A10', 'fw_a10_1'), true);
  const lostQuote = runner.quoteDeployment({
    vehicle: { slug: 'US_A10', cost: 400, channel: 'plane' },
    slug: 'US_A10',
    isFixedWing: true,
  });
  assert.equal(lostQuote.fixedWingRearm, false);
  assert.equal(lostQuote.totalCost, 345);
});

test('2. 场内维持税动态梯度与空运在途 / 固定翼 RTB 豁免校验', () => {
  const runner = makeRunner();
  const units = [
    { id: 'u1', slug: 'US_M1A2SEP2', deployCost: 300, alive: true, destroyed: false },
    { id: 'u2', slug: 'US_M1A2SEP2', deployCost: 300, alive: true, destroyed: false, deployInbound: { locked: true } }, // 空运锁定豁免
    { id: 'u3', slug: 'US_A10', role: 'fixed_wing', deployCost: 400, alive: true, destroyed: false, flightState: 'rtb' }, // 固定翼 RTB 豁免
    { id: 'u4', slug: 'US_F35B', role: 'fixed_wing', deployCost: 450, alive: true, destroyed: false, flightState: 'orbit' }, // 盘旋作战计税
    { id: 'u5', slug: 'US_LAV25', deployCost: 150, alive: false, destroyed: true }, // 战毁残骸豁免
  ];
  const val = runner.computeActiveFieldValue(units);
  assert.equal(val, 750, '仅 u1(300) + u4(450) = 750 计入维持税基数');
  const snap = runner.getSnapshot(units);
  assert.equal(snap.taxPenaltyPct, 23.4, '750 / 2400 * 75% = 23.4% 税率折扣');
  assert.equal(snap.netIncomePerSec, 3.0625);
});

test('3. 连续 step() 滴答收入、击杀归一化赏金与 A/B/C 首占幂等', () => {
  const runner = makeRunner();
  const resA1 = runner.onZoneCaptured('a');
  assert.equal(resA1.ok, true);
  assert.equal(resA1.duplicate, false);
  assert.equal(resA1.instantBonus, 400);
  const resA2 = runner.onZoneCaptured('A');
  assert.equal(resA2.duplicate, true);
  assert.equal(resA2.instantBonus, 0);

  runner.syncTotalZombies(25000);
  const balBeforeKills = runner.getSnapshot().balance;
  runner.onZombieKills(250);
  assert.equal(runner.getSnapshot().balance, balBeforeKills + 10, '250/25000 * 1000 = +10 赏金');

  // syncTotalZombies 不应回退已发赏金
  runner.syncTotalZombies(20000);
  const snapAfterSync = runner.getSnapshot();
  assert.equal(snapAfterSync.killBountyEarnedTotal, 10);
  assert.equal(snapAfterSync.killBountyPoolRemaining, 990);

  // 步进 2s 满流水无在场单位（baseIncomePerSec = 4.0）-> +8
  const b0 = snapAfterSync.balance;
  for (let i = 0; i < 20; i += 1) {
    runner.step(0.1, { units: [] });
  }
  assert.equal(runner.getSnapshot().balance, b0 + 8);
});

test('4. 补给车 120m 内 0.5s 脉冲修血/补弹，超距与固定翼严密免疫', () => {
  assert.equal(SUPPLY_AURA_RADIUS_M, 120);
  assert.equal(SUPPLY_AURA_TICK_SEC, 0.5);
  const runner = makeRunner();

  const truck = {
    id: 'sup1',
    iconKind: 'supply',
    deployCost: 80,
    hp: 100,
    maxHp: 100,
    alive: true,
    destroyed: false,
    node: { position: { x: 0, z: 0 } },
  };
  const nearTank = {
    id: 'mbt1',
    role: 'ground',
    iconKind: 'mbt',
    deployCost: 300,
    hp: 600,
    maxHp: 1000,
    fireHp: 250,
    smokeHp: 600,
    damageTier: 'smoke',
    alive: true,
    destroyed: false,
    combatWeapons: [{ id: 'mbt_he', ammo: 14, maxAmmo: 28 }],
    node: { position: { x: 80, z: 0 } },
  };
  const farIfv = {
    id: 'ifv_far',
    role: 'ground',
    iconKind: 'ifv',
    deployCost: 140,
    hp: 200,
    maxHp: 400,
    alive: true,
    destroyed: false,
    combatWeapons: [{ id: 'ifv_ac', ammo: 100, maxAmmo: 600 }],
    node: { position: { x: 155, z: 0 } },
  };
  const jet = {
    id: 'jet1',
    role: 'fixed_wing',
    iconKind: 'plane',
    deployCost: 400,
    hp: 100,
    maxHp: 200,
    alive: true,
    destroyed: false,
    node: { position: { x: 10, z: 0 } },
  };

  let restoreCount = 0;
  runner.onUnitRestored = () => { restoreCount += 1; };

  const stepRes = runner.step(0.5, { units: [truck, nearTank, farIfv, jet] });
  assert.ok(stepRes.supplyConsumed > 0, '80m 内受损坦克应触发补给消耗');
  assert.ok(nearTank.hp > 600, '近距坦克血量应上升');
  assert.ok(nearTank.combatWeapons[0].ammo > 14, '近距坦克主炮备弹应回复');
  assert.equal(nearTank.damageTier, 'healthy', '越过 smokeHp 后应恢复 healthy 状态');
  assert.ok(truck.supplyReserve < DEFAULT_SUPPLY_TRUCK_RESERVE, '补给车储备应准确扣除');
  assert.equal(farIfv.hp, 200, '155m > 120m 不应被补给');
  assert.equal(jet.hp, 100, '固定翼战机绝不由前线卡车补给');
  assert.ok(restoreCount >= 1);
});

test('5. 安全撤离按血弹折旧退费，已战损被毁单元绝对 0 退费', () => {
  const runner = makeRunner();
  const baseBal = runner.getSnapshot().balance;
  const fullUnit = {
    id: 'u_full',
    deployCost: 200,
    hp: 100,
    maxHp: 100,
    alive: true,
    destroyed: false,
    combatWeapons: [{ ammo: 10, maxAmmo: 10 }],
  };
  const ret1 = runner.refundRetreatedUnit(fullUnit);
  assert.equal(ret1.ok, true);
  assert.equal(ret1.refund, 170, '满血满弹安全撤离退还 85% = 170');
  assert.equal(runner.getSnapshot().balance, baseBal + 170);

  const deadUnit = {
    id: 'u_dead',
    deployCost: 200,
    hp: 0,
    maxHp: 100,
    alive: false,
    destroyed: true,
  };
  const ret2 = runner.refundRetreatedUnit(deadUnit);
  assert.equal(ret2.ok, false);
  assert.equal(ret2.blocked, true);
  assert.equal(ret2.refund, 0);
  assert.equal(runner.getSnapshot().balance, baseBal + 170, '被击毁单元不得增加任何退款');
});

test('6. 战败软死锁判定及在途空运/待命固定翼保活豁免', () => {
  let defeatTriggered = 0;
  const runner = makeRunner({
    onDefeat: () => { defeatTriggered += 1; },
  });
  // 耗光余额与流水池至低于最低出动成本（通过沙盒接口同步调整 unlockedTotal 与 remaining）
  runner.state.balance = 10;
  runner.applySandbox('adjust_stage_pool', { remaining: 15 });

  // 若仍有 1 架在途空运，绝不判战败
  const rAir = runner.step(0.05, { units: [], inFlightAirdrops: 1 });
  assert.equal(rAir.defeat.defeated, false);
  assert.equal(defeatTriggered, 0);

  // 若仍有 1 架 RTB 待命固定翼，也绝不判战败
  runner.registerFixedWingRtbReady('US_A10', 'fw1');
  const rReady = runner.step(0.05, { units: [], inFlightAirdrops: 0 });
  assert.equal(rReady.defeat.defeated, false);
  runner.markFixedWingLost('US_A10', 'fw1');

  // 彻底归零后触发单次战败回调
  const rDead = runner.step(0.05, { units: [], inFlightAirdrops: 0 });
  assert.equal(rDead.defeat.defeated, true);
  assert.equal(defeatTriggered, 1);
  runner.step(0.05, { units: [], inFlightAirdrops: 0 });
  assert.equal(defeatTriggered, 1, '战败事件单局仅触发一次');
});

test('7. F8 沙盒操作与状态重算控制', () => {
  const runner = makeRunner();
  runner.applySandbox('add_points', { amount: 500 });
  assert.equal(runner.getSnapshot().balance, 1500);

  runner.applySandbox('unlock_all_zones');
  assert.deepEqual(runner.getSnapshot().capturedZones, ['A', 'B', 'C']);
  assert.equal(runner.getSnapshot().balance, 2700);

  runner.applySandbox('simulate_kills', { count: 250 });
  assert.equal(runner.getSnapshot().balance, 2710);

  runner.applySandbox('adjust_stage_pool', { remaining: 120 });
  assert.equal(runner.getSnapshot().stagePoolRemaining, 120);

  runner.applySandbox('toggle_infinite');
  assert.equal(runner.getSnapshot().sandboxInfinitePoints, true);
  const freeSpend = runner.trySpendForDeployment({
    vehicle: { slug: 'US_M1A2SEP2', cost: 300 },
    tier: 'c17',
    dispatchGroups: 1,
  });
  assert.equal(freeSpend.ok, true);
  assert.equal(freeSpend.charged, 0);
  assert.equal(runner.getSnapshot().balance, 2710);

  runner.applySandbox('reset', { sandboxInfinitePoints: false });
  assert.equal(runner.getSnapshot().balance, 1000);
  assert.equal(runner.getSnapshot().capturedZones.length, 0);
  assert.equal(runner.getSnapshot().sandboxInfinitePoints, false);
});

test('8. 状态订阅推送与 HUD/面板快照字段完整性校验', () => {
  const runner = makeRunner();
  const events = [];
  const unsub = runner.subscribe((snap, reason) => {
    events.push({ snap, reason });
  });

  runner.onZoneCaptured('B');
  runner.step(0.5, { units: [], inFlightAirdrops: 1 });
  runner.applySandbox('add_points', { amount: 100 });

  assert.ok(events.length >= 3);
  const latest = events[events.length - 1].snap;
  for (const key of [
    'balance',
    'netIncomePerSec',
    'taxPenaltyPct',
    'activeFieldValue',
    'stagePoolRemaining',
    'killBountyPoolRemaining',
    'capturedZones',
    'readyFixedWingCount',
    'inFlightAirdrops',
    'activeCombatUnits',
    'supplyTruckCount',
    'defeated',
    'sandboxInfinitePoints',
  ]) {
    assert.ok(key in latest, `快照缺少字段 ${key}`);
  }
  assert.equal(latest.inFlightAirdrops, 1);
  assert.equal(latest.rotorAirspaceCap, 8);
  assert.ok(latest.c17Tickets >= 2, '开局 1 券 + 占领 B 区应为 2 券');
  unsub();
});

test('9. V004 固定翼特种支援：C-17 战略券免运与 150s 冷却、C-130 野战补给箱停稳 60m 修补与诱饵上限 2 枚', () => {
  const runner = makeRunner();
  const platoon = [
    { slug: 'US_M1A2_SEP3', iconKind: 'mbt' },
    { slug: 'US_STRYKER_ICV', iconKind: 'ifv' },
  ];
  const spC17 = runner.trySpendForC17Support(platoon);
  assert.equal(spC17.ok, true);
  assert.equal(spC17.usedTicket, true);
  assert.equal(spC17.charged, 280 + 155);
  assert.equal(runner.getSnapshot().c17Tickets, 0);

  // 占区后赠 1 张券并重置冷却
  runner.state.c17CooldownSec = 100;
  runner.onZoneCaptured('A');
  assert.equal(runner.getSnapshot().c17Tickets, 1);
  assert.equal(runner.getSnapshot().c17CooldownSec, 0);

  // C-130 补给箱 90 点扣费 + 启动 45s 共享冷却
  const spCrate = runner.trySpendForC130Support({ payloadType: 'supply_crate' });
  assert.equal(spCrate.ok, true);
  assert.equal(spCrate.charged, 90);
  assert.equal(runner.getSnapshot().c130CooldownSec, 45);

  // 补给箱仅服务 60m 内停稳友军（移动中或超距 60m 忽略）
  const crate = { id: 'sc_1', phase: 'active', x: 0, z: 0, poolRemaining: 700, ttlRemainingSec: 90, radiusM: 60, requireStationary: true };
  const parkedTank = { id: 'p1', role: 'ground', iconKind: 'mbt', deployCost: 280, hp: 500, maxHp: 1000, speedMps: 0, alive: true, destroyed: false, combatWeapons: [{ ammo: 10, maxAmmo: 28 }], node: { position: { x: 40, z: 0 } } };
  const movingTank = { id: 'm1', role: 'ground', iconKind: 'mbt', deployCost: 280, hp: 500, maxHp: 1000, speedMps: 8.5, alive: true, destroyed: false, combatWeapons: [{ ammo: 10, maxAmmo: 28 }], node: { position: { x: 20, z: 0 } } };
  runner.step(0.5, { units: [parkedTank, movingTank], supplyCrates: [crate] });
  assert.ok(parkedTank.hp > 500 && parkedTank.combatWeapons[0].ammo > 10, '60m 内停稳友军应立即补弹抢修');
  assert.equal(movingTank.hp, 500, '高速移动中单位不应触发野战补给箱修补');
  assert.ok(crate.poolRemaining < 700, '野战补给箱 700 物资池应准确消耗');

  // 在途撤单退还 100% 车价、运费沉没
  const balBefore = runner.getSnapshot().balance;
  const cancelRes = runner.refundInFlightCancel({ tier: 'v22', etaRemainingSec: 9, unitCostTotal: 280, freightCost: 98 });
  assert.equal(cancelRes.allowed, true);
  assert.equal(runner.getSnapshot().balance, balBefore + 280);
});

test('10. KC-130J、EA-6B、MC-130H 独立冷却，提前重订不扣费，到期可再次出动', () => {
  const runner = makeRunner();
  const services = [
    { id: 'kc130_resupply', cost: 110, cooldown: 60 },
    { id: 'ea6b_ew_pulse', cost: 90, cooldown: 75 },
    { id: 'mc130_special_ops', cost: 130, cooldown: 90 },
  ];
  const roundCost = services.reduce((sum, service) => sum + service.cost, 0);
  const initial = runner.getSnapshot();
  for (const { id, cost, cooldown } of services) {
    const order = runner.trySpendForFixedWingService(id);
    assert.equal(order.ok, true, id);
    assert.equal(order.charged, cost, id);
    assert.equal(order.cooldownSec, cooldown, id);
  }
  const first = runner.getSnapshot();
  assert.equal(first.balance, initial.balance - roundCost);
  assert.equal(first.totalSpecialSupportSpent, roundCost);
  assert.equal(runner.quoteC130Support({ payloadType: 'supply_crate' }).valid, true, 'C-130J 仍可投送');

  // 三单同时生效。运行器每步最多推进一秒，按冷却从短到长核对到期边界。
  let elapsed = 0;
  for (const { id, cost, cooldown } of services.toSorted((a, b) => a.cooldown - b.cooldown)) {
    for (; elapsed < cooldown - 1; elapsed += 1) runner.step(1);
    const before = runner.getSnapshot();
    const early = runner.trySpendForFixedWingService(id);
    assert.equal(early.ok, false, id);
    assert.equal(early.order.reasonCode, 'COOLDOWN', id);
    assert.equal(early.order.cooldownRemainingSec, 1, id);
    assert.equal(early.charged, 0, id);
    const rejected = runner.getSnapshot();
    assert.equal(rejected.balance, before.balance, id);
    assert.equal(rejected.totalSpent, before.totalSpent, id);
    assert.equal(rejected.totalSpecialSupportSpent, before.totalSpecialSupportSpent, id);

    runner.step(1);
    elapsed += 1;
    const ready = runner.getSnapshot();
    const retry = runner.trySpendForFixedWingService(id);
    assert.equal(retry.ok, true, id);
    assert.equal(retry.charged, cost, id);
    assert.equal(runner.getSnapshot().balance, ready.balance - cost, id);
  }
  assert.equal(runner.getSnapshot().totalSpecialSupportSpent, 2 * roundCost);
});

const failed = results.filter(r => !r.ok);
console.log(`\n汇总: ${results.length - failed.length}/${results.length} 项通过`);
if (failed.length > 0) process.exit(1);
