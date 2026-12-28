// 费用、挂载和可用命令按同一架次跨入口比对。所有测试仅在内存中运行。
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXED_WING_REGISTRY as fleet, FixedWingBaseController } from '../../src/程序化地图/固定翼底座.mjs';
import { canonicalRoster } from '../../src/程序化地图/固定翼炮艇构型.mjs';
import { BattlefieldEconomyRunner } from '../../src/程序化地图/战区经济运行器.mjs';
import { GLOBAL_BALANCE_SCALES as scales, deriveVehicleDetailSpec } from '../../src/程序化地图/数值基底与倍率规范.mjs';
import { resolveUnitDeployCost, computeFixedWingRearmCost } from '../../src/程序化地图/经济与增援规则.mjs';

const J = 'US_AC130J', U = 'US_AC130U', base = 'US_AC130_Base';
for (const [slug, spec] of Object.entries(fleet)) {
  test(slug + ' 注册、武器库和出动读取相同武器及一次费用倍率', () => {
    const detail = deriveVehicleDetailSpec({ slug }, { mode: 'armory' });
    const live = spec.createWeapons().filter(w => w.canTargetGround);
    const weapon = w => [w.id, w.name, w.ammo, w.maxAmmo, w.minRangeM, w.maxRangeM, w.damage, w.splashOuterM, w.inputMode, w.actionCmd];
    assert.deepEqual(detail.weapons.map(weapon), live.map(weapon));
    assert.equal(detail.cost, spec.gameStats.cost);
    for (const costScale of [0.5, 1, 1.5]) {
      const settings = { ...scales, costScale };
      const expected = Math.round(spec.sourceRef.cost * costScale);
      const card = deriveVehicleDetailSpec({ slug }, { mode: 'armory', scales: settings });
      assert.equal(card.cost, expected);
      assert.equal(resolveUnitDeployCost(card, settings), expected);
      assert.equal(computeFixedWingRearmCost(card, settings), Math.round(expected * .22));
    }
  });
}
test('历史编队在截断前合并别名，保留首个位置及其他编队成员', () => {
  for (const [first, last] of [[base, J], [J, base]]) {
    const roster = [U, 'model:' + first, 'US_A10', last, 'US_F15E', 'US_B1B', 'US_RQ170', 'US_F22'];
    const expected = [U, J, 'US_A10', 'US_F15E', 'US_B1B', 'US_RQ170'];
    assert.deepEqual(canonicalRoster(roster), expected);
    assert.deepEqual(canonicalRoster(expected), expected);
  }
});
test('默认机身与 J 共用复飞权，U 独立计费，重复登记相同机号不会复制名额', () => {
  const runner = new BattlefieldEconomyRunner();
  const spend = slug => runner.trySpendForDeployment({ vehicle: { slug, channel: 'plane' }, isFixedWing: true }).charged;
  assert.equal(spend(base), 150);
  runner.registerFixedWingRtbReady(base, 'a');
  runner.registerFixedWingRtbReady(J, 'a');
  assert.equal(runner.getReadyFixedWingCount(), 1);
  assert.equal(spend(U), 160);
  assert.equal(spend(J), 33);
  assert.equal(spend(base), 150);
  runner.registerFixedWingRtbReady(J, 'b');
  runner.registerFixedWingRtbReady(U, 'c');
  assert.equal(spend(base), 33);
  assert.equal(spend(U), 35);
  assert.equal(runner.getReadyFixedWingCount(), 0);
});
test('单个待命名额不得从外部标记、其他机身或多件货单重复取得', () => {
  const runner = new BattlefieldEconomyRunner();
  const j = { slug: J, channel: 'plane' }, u = { slug: U, channel: 'plane' };
  const request = { vehicle: j, isFixedWing: true, slug: base, fixedWingRearm: true };
  assert.equal(runner.trySpendForDeployment(request).charged, 150);
  runner.registerFixedWingRtbReady(J, 'a');
  assert.equal(runner.quoteDeployment({ ...request, vehicle: u }).totalCost, 160);
  assert.equal(runner.quoteDeployment({ ...request, items: [j, u] }).totalCost, 310);
  assert.equal(runner.getReadyFixedWingCount(base), 1);
  assert.equal(runner.trySpendForDeployment(request).charged, 33);
  assert.equal(runner.trySpendForDeployment(request).charged, 150);
  assert.equal(runner.getReadyFixedWingCount(J), 0);
});
test('旧标识与 J 池双向整备，U 不串机型', () => {
  const ctl = new FixedWingBaseController();
  for (const [a, b] of [[base, J], [J, base]]) {
    ctl.registerRearmCooldown(a, 10, 20);
    assert.equal(ctl.getRearmCooldown(b, 12).remainSec, 18);
    assert.equal(ctl.getRearmCooldown(U, 12), null);
    assert.equal(ctl.getRearmCooldown(a, 31), null);
    assert.equal(ctl.getRearmCooldown(b, 31), null);
  }
});
test('所有注册机型均显式配置，详情和实战没有临时航弹或对空开火入口', () => {
  for (const [slug, spec] of Object.entries(fleet)) {
    const d = deriveVehicleDetailSpec({ slug });
    assert.doesNotMatch(d.subTitle, /临时/, slug);
    assert.ok([...spec.createWeapons(), ...d.weapons].every(w => !w.canTargetAir && !w.id.endsWith('_ground_std')), slug);
  }
});
