/** 固定翼第三批。直接读取注册表、跨页详情和实战经济运行器，核对每种挂载的真实扣费。 */
import assert from 'node:assert/strict';
import { DEPLOY_CATEGORY_QUOTAS } from '../../src/交互系统/契约与仲裁.mjs';
import { FIXED_WING_REGISTRY, evaluateWeaponFogAccess } from '../../src/程序化地图/固定翼底座.mjs';
import { UAV_MISSION_PROFILES, createUavWeapons } from '../../src/程序化地图/无人机任务配置.mjs';
import {
  GLOBAL_BALANCE_SCALES, deriveAircraftStatsFromSourceRef, deriveVehicleDetailSpec,
} from '../../src/程序化地图/数值基底与倍率规范.mjs';
import {
  resolveUnitDeployCost, computeFixedWingRearmCost, computeDeploymentQuote,
} from '../../src/程序化地图/经济与增援规则.mjs';
import { BattlefieldEconomyRunner } from '../../src/程序化地图/战区经济运行器.mjs';

// 型号、首购、复飞、原站光学、项目高低空半径、弹种、数量。
const cases = [
  ['US_RQ7', 50, 11, 2000, 672, 432, null, 0],
  ['US_RQ4B', 150, 33, 5500, 1344, 864, null, 0],
  ['US_MQ1B', 85, 19, 4000, 952, 612, 'mq1b_agm114m', 2],
  ['US_MQ1C', 110, 24, 4500, 1008, 648, 'mq1c_agm114m', 4],
  ['US_MQ9', 120, 26, 4500, 1064, 684, 'mq9_agm114', 4],
  ['US_RQ170', 180, 40, 4500, 1176, 756, null, 0],
];
assert.deepEqual(Object.keys(UAV_MISSION_PROFILES).sort(), cases.map(([slug]) => slug).sort());
const scaled = {
  ...GLOBAL_BALANCE_SCALES,
  costScale: 1.5, opticsScale: 0.5, weaponRangeScale: 0.8,
  damageScale: 2, splashRadiusScale: 0.5, projectileSpeedScale: 1.2,
};

for (const [slug, cost, rearm, groundOpticsM, high, low, weaponId, ammo] of cases) {
  const spec = FIXED_WING_REGISTRY[slug];
  const loadout = spec.createWeapons();
  const { sourceRef, gameStats } = spec;
  const model = { id: `model:${slug}` };
  assert.equal(sourceRef.groundOpticsM, groundOpticsM);
  assert.match(sourceRef.url, /^https:\/\/brokenarrowstats\.com\/unit\//);
  assert.equal(gameStats.reconProfile.highRadiusM, high);
  assert.equal(gameStats.reconProfile.lowRadiusM, low);
  assert.equal(gameStats.cost, cost);
  assert.equal(resolveUnitDeployCost(model), cost);
  assert.equal(computeFixedWingRearmCost(slug), rearm);
  assert.equal(spec.reconOnly, !weaponId);
  assert.equal(spec.supportsPatrol, slug === 'US_MQ1C');
  assert.equal(spec.retainReconOnWinchester, ['US_MQ1B', 'US_MQ1C'].includes(slug));
  assert.ok(spec.taskFamily);
  assert.equal(spec.taskFamily === 'route_recon', slug === 'US_RQ170');
  assert.equal(spec.missionProfile.includes('single_sweep'), slug === 'US_RQ170');
  assert.deepEqual(loadout.map(w => w.id), weaponId ? [weaponId] : []);
  const runtime = deriveVehicleDetailSpec(spec, { runtimeTelemetry: { gameStats }, runtimeWeapons: loadout });
  const armory = deriveVehicleDetailSpec(model, { mode: 'armory' });
  for (const view of [runtime, armory]) {
    assert.equal(view.channel, 'plane');
    assert.equal(view.cost, cost);
    assert.equal(view.kpis.find(k => k.k === '高/低空视野')?.v, `${high}/${low}m`);
    assert.deepEqual(view.weapons.map(w => w.id), loadout.map(w => w.id));
    if (!weaponId) assert.deepEqual(view.caps, []);
  }

  const derived = deriveAircraftStatsFromSourceRef(sourceRef, { archetype: spec.archetype }, scaled);
  const details = deriveVehicleDetailSpec(model, { mode: 'armory', scales: scaled });
  const full = Math.round(cost * scaled.costScale);
  const record = { slug, role: 'uav', cost: details.cost };
  assert.equal(derived.cost, full);
  assert.equal(details.cost, full);
  assert.equal(details.kpis.at(-1).v, `${high / 2}/${low / 2}m`);
  assert.equal(resolveUnitDeployCost(record, scaled), full, '跨页价格不得重复缩放');
  assert.equal(computeDeploymentQuote({ vehicle: record, scales: scaled }).totalCost, full);

  const runner = new BattlefieldEconomyRunner({ scales: scaled });
  const first = runner.trySpendForDeployment({ vehicle: record });
  assert.equal(first.charged, full);
  assert.equal(first.quote.freightCost, 0);
  runner.registerFixedWingRtbReady(slug, 'first');
  const discounted = Math.round(full * 0.22);
  assert.equal(runner.quoteDeployment({ vehicle: record }).totalCost, discounted);
  runner.state.balance = discounted - 1;
  assert.equal(runner.trySpendForDeployment({ items: [model] }).ok, false);
  assert.equal(runner.getReadyFixedWingCount(slug), 1, '欠费不得消费复飞资格');
  runner.state.balance = discounted;
  assert.equal(runner.trySpendForDeployment({ items: [model] }).charged, discounted);
  assert.equal(runner.getReadyFixedWingCount(slug), 0);
  assert.equal(runner.getSnapshot().totalRearmSpent, discounted);
  runner.registerFixedWingRtbReady(slug, 'second');
  runner.markFixedWingLost(slug, 'second');
  assert.equal(runner.quoteDeployment({ vehicle: record }).totalCost, full);

  if (weaponId) {
    const [weapon] = loadout;
    assert.equal(weapon.maxAmmo, ammo);
    assert.equal(weapon.actionCmd, 'missile');
    assert.equal(weapon.inputMode, 'point_target');
    assert.equal(weapon.canTargetGround, true);
    assert.equal(weapon.canTargetAir, false);
    assert.equal(weapon.requiresLiveVision, true);
    if (slug !== 'US_MQ9') {
      assert.deepEqual([weapon.minRangeM, weapon.maxRangeM, weapon.damage, weapon.sourceRef.pen], [700, 1900, 18, 90]);
    }
    for (const visible of [false, true]) {
      const access = evaluateWeaponFogAccess(weapon, { x: 10, z: 20 }, () => ({ visible, explored: true }));
      assert.equal(access.allowed, visible, '已探索区域不能替代实时视野');
    }
    const [scaledWeapon] = createUavWeapons(slug, scaled);
    for (const key of ['damage', 'splashOuterM', 'minRangeM', 'maxRangeM', 'maxAmmo']) {
      assert.equal(details.weapons[0][key], scaledWeapon[key], `${slug} ${key} 与武器库不一致`);
    }
    assert.equal(scaledWeapon.damage, 36);
    assert.equal(scaledWeapon.projectileSpeedMps, 348);
    weapon.ammo = 0;
    assert.equal(spec.createWeapons()[0].ammo, ammo, '不同架次不得共享弹药');
    assert.equal(deriveVehicleDetailSpec(spec, { runtimeWeapons: loadout }).weapons[0].ammo, 0);
  }
  console.log(`[通过] ${slug} 首购 ${cost}，复飞 ${rearm}，高低空 ${high}/${low}m，载弹 ${ammo}`);
}

for (const slug of ['US_C17_GLOBEMASTER', 'US_C130_SuperHercules', 'US_KC130_HarvestHawk', 'US_MC130H', 'US_EA6B_Prowler']) {
  const spec = FIXED_WING_REGISTRY[slug];
  const armory = deriveVehicleDetailSpec({ slug }, { mode: 'armory' });
  const live = deriveVehicleDetailSpec(spec, { runtimeWeapons: spec.createWeapons(), runtimeTelemetry: { gameStats: spec.gameStats } });
  for (const view of [armory, live]) {
    assert.deepEqual(view.weapons, [], `${slug} 不得回退到通用航炮、航弹`);
    assert.deepEqual(view.caps, [], `${slug} 不得显示对地火力评分`);
  }
}
assert.deepEqual(deriveVehicleDetailSpec({ slug: 'US_A10' }, { runtimeWeapons: [] }).weapons, []);
assert.ok(deriveVehicleDetailSpec({ slug: 'US_A10' }).weapons.length > 0, '仅缺省遥测时使用原型挂载');

const economy = new BattlefieldEconomyRunner();
economy.state.stagePoolRemaining = 0;
economy.state.balance = 50;
assert.equal(economy.step(0).defeat.defeated, false);
assert.equal(economy.trySpendForDeployment({ vehicle: { slug: 'US_RQ7' } }).charged, 50);
const rtb = { slug: 'US_RQ7', role: 'uav', flightState: 'rtb' };
assert.equal(economy.step(0, { units: [rtb] }).defeat.defeated, false);
assert.equal(economy.computeActiveFieldValue([rtb]), 0);
economy.registerFixedWingRtbReady('US_RQ7', 'rq7');
assert.equal(economy.step(0).defeat.defeated, false);
economy.markFixedWingLost('US_RQ7', 'rq7');
economy.state.balance = 49;
assert.equal(economy.step(0).defeat.defeated, true);
const occupied = Array.from({ length: DEPLOY_CATEGORY_QUOTAS.plane }, () => ({ slug: 'US_MQ1C', role: 'fixed_wing' }));
assert.equal(economy.step(0, { units: occupied }).defeat.minDeployableCost, 95);
assert.equal(economy.getSnapshot().minDeployableCost, 95);
assert.equal(economy.step(0, { units: occupied.slice(1) }).defeat.minDeployableCost, 50);
console.log('[通过] 五型支援机与空挂载、最低出动价、固定翼名额、返航及入库判定');
