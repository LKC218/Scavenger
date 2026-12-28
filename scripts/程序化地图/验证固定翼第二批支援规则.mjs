/**
 * 固定翼第二批 KC-130 / MC-130 / EA-6B 支援服务纯规则验收。
 */

import assert from 'node:assert/strict';
import { FogOfWarEngine } from '../../src/程序化地图/战争迷雾引擎.mjs';
import { FIXED_WING_SUPPORT_BASE_PROFILES } from '../../src/程序化地图/数值基底与倍率规范.mjs';
import {
  FIXED_WING_REGISTRY,
  getFixedWingSpecStrict,
  isRegisteredFixedWingSlug,
} from '../../src/程序化地图/固定翼底座.mjs';
import {
  createEconomyState,
  evaluateFixedWingServiceOrder,
  getEconomySnapshot,
  spendForFixedWingService,
  stepEconomyTick,
} from '../../src/程序化地图/经济与增援规则.mjs';

const EXPECTED = [
  ['US_KC130_HarvestHawk', 'frontline_resupply', 'kc130_resupply'],
  ['US_MC130H', 'special_ops_insertion', 'mc130_special_ops'],
  ['US_EA6B_Prowler', 'electronic_warfare', 'ea6b_ew_pulse'],
];

for (const [slug, taskFamily, supportService] of EXPECTED) {
  assert.equal(isRegisteredFixedWingSlug(slug), true, `${slug} 必须显式注册`);
  const spec = getFixedWingSpecStrict(slug);
  assert.equal(spec.taskFamily, taskFamily);
  assert.equal(spec.supportService, supportService);
  assert.equal(spec.archetype, 'heavy_support_ew');
  assert.deepEqual(spec.createWeapons(), [], `${slug} 首阶段保持空固定翼攻击挂载`);
  assert.equal(spec.manualFireOnly, true);
  assert.equal(spec.orbitAutoFireCapable, false);
}

const initial = createEconomyState({ initialTotalZombies: 5000 });
const kcQuote = evaluateFixedWingServiceOrder('kc130_resupply', { cooldownRemainingSec: 0 });
assert.equal(kcQuote.valid, true);
assert.equal(kcQuote.totalCost, 110);
const kcSpend = spendForFixedWingService(initial, kcQuote);
assert.equal(kcSpend.ok, true);
assert.equal(initial.balance, 890);
assert.equal(initial.kc130CooldownSec, 60);
assert.equal(evaluateFixedWingServiceOrder('kc130_resupply', { cooldownRemainingSec: initial.kc130CooldownSec }).valid, false);

stepEconomyTick(initial, 15);
assert.equal(initial.kc130CooldownSec, 45);
const mcQuote = evaluateFixedWingServiceOrder('mc130_special_ops', { cooldownRemainingSec: 0 });
const balanceBeforeMc = initial.balance;
const mcSpend = spendForFixedWingService(initial, mcQuote);
assert.equal(mcSpend.ok, true);
assert.equal(initial.balance, balanceBeforeMc - 130);
assert.equal(initial.mc130CooldownSec, 90);

const eaQuote = evaluateFixedWingServiceOrder('ea6b_ew_pulse', { cooldownRemainingSec: 75 });
assert.equal(eaQuote.valid, false);
assert.equal(eaQuote.reasonCode, 'COOLDOWN');

const poor = createEconomyState({ initialTotalZombies: 5000 });
poor.balance = 20;
const rejected = spendForFixedWingService(poor, kcQuote);
assert.equal(rejected.ok, false);
assert.equal(poor.balance, 20);
assert.equal(poor.kc130CooldownSec, 0);

const snapshot = getEconomySnapshot(initial);
assert.equal(snapshot.kc130CooldownSec, 45);
assert.equal(snapshot.mc130CooldownSec, 90);
assert.equal(snapshot.ea6bCooldownSec, 0);

// 订单热区按仿真时间计时，暂停、重叠或飞机飞临目标均不能改变期限。
const fog = new FogOfWarEngine();
const ew = FIXED_WING_SUPPORT_BASE_PROFILES.ea6b;
const ewAircraft = {
  id: 'ea6b_order', slug: 'US_EA6B_Prowler', fixedWingService: ew.serviceId,
  fixedWingSpec: FIXED_WING_REGISTRY.US_EA6B_Prowler, position: { x: 450, z: 0 },
};
const sample = nowSec => {
  fog.update({ units: [ewAircraft], nowSec, force: true });
  return fog.queryPoint(0, 0);
};
assert.equal(ew.pulseDurationSec, 45);
fog.addEwPulse(0, 0, ew.pulseRadiusM, ew.pulseStrength, { ringBoost: true, durationSec: ew.pulseDurationSec, nowSec: 10 });
for (const t of [10, 25, 25, 54.9]) {
  const q = sample(t);
  assert.ok(q.ewPulse > 0.85);
  assert.equal(q.visible, false);
  assert.equal(q.explored, false);
  assert.equal(q.penetrationTier, 0);
}
fog.addEwPulse(350, 0, 120, 0.7);
assert.equal(sample(55).ewPulse, 0);
assert.ok(fog.queryPoint(350, 0).ewPulse > 0, '订单到期保留其他脉冲');
fog.addEwPulse(0, 0, ew.pulseRadiusM, 1, { durationSec: 2, nowSec: 60 });
fog.addEwPulse(0, 0, ew.pulseRadiusM, 0.5, { durationSec: 6, nowSec: 60 });
assert.equal(sample(60).ewPulse, 1);
assert.ok(Math.abs(sample(62).ewPulse - 0.5) < 0.01);
fog.reset();
assert.equal(sample(63).ewPulse, 0);
console.log('FIXED_WING_SECOND_BATCH_SUPPORT_RULES_PASS (3 aircraft, timed EW, overlap, reset)');
