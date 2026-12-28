import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {
  FIXED_DT, HORDE_ROLE_TABLE, HORDE_STATES, HORDE_CLIPS, HORDE_ENTITY_FLAGS,
  createHordeState, validateHordeConfig,
} from '../../src/程序化地图/尸群/尸群契约.mjs';
import {createHordeEngine} from '../../src/程序化地图/尸群/流场与行为引擎.mjs';
import {
  COMBAT_EVENT_TYPES as EVENT, VEHICLE_DAMAGE_TIERS as TIER, DAMAGE_SOURCES as SOURCE, createHordeCombat,
} from '../../src/程序化地图/尸群/攻防与尸体结算.mjs';
import {deriveHordeCombatRules} from '../../src/程序化地图/数值基底与倍率规范.mjs';

const {ALIVE, ACTIVE, AGGRO, IN_COVER, DYING} = HORDE_ENTITY_FLAGS;
const {radiusM: RADIUS, heightM: HEIGHT} = HORDE_ROLE_TABLE[0];
const BOUNDS = {minX: -120, minZ: -120, maxX: 120, maxZ: 120};
const TANK = {combatUnitId: 1, slug: 'US_M1A2'};
const sum = values => values.reduce((total, value) => total + value, 0);

function fixture(points, {attached = false, options = {}, customizeRules} = {}) {
  const config = validateHordeConfig({bounds: BOUNDS, capacity: Math.max(1, points.length), population: points.length});
  const state = createHordeState(config);
  state.count = state.aliveCount = points.length;
  for (let i = 0; i < points.length; i++) {
    const {x = 0, y = 0, z = 0, hp = 1.5, zoneId = i % 3, id = i + 1, role = 0, scale = 1} = points[i];
    state.x[i] = state.prevX[i] = x;
    state.y[i] = state.prevY[i] = y;
    state.z[i] = state.prevZ[i] = z;
    state.hp[i] = state.maxHp[i] = hp;
    state.id[i] = id;
    state.roleIdx[i] = role;
    state.scale[i] = scale;
    state.flags[i] = ALIVE | ACTIVE;
    state.zoneId[i] = zoneId;
    state.zoneInitialCounts[zoneId]++;
  }
  state.zoneAliveCounts.set(state.zoneInitialCounts);
  const engine = attached ? createHordeEngine({state, config}) : null;
  const defaults = deriveHordeCombatRules(FIXED_DT, state.capacity, options.vehicleCapacity ?? 64, options.scales);
  const rules = customizeRules ? customizeRules(defaults) : defaults;
  const combat = createHordeCombat({engine, state, ...options, rules: customizeRules ? rules : null});
  return {state, combat, engine, rules};
}

function near(actual, expected, epsilon = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} 与预期 ${expected} 的差超过 ${epsilon}`);
}

function direct(slot, damage = 99, extra = {}) { return {directSlot: slot, damage, ...extra}; }

function collect(drain) {
  const events = [];
  assert.equal(drain(event => events.push({...event})), events.length);
  return events;
}

function assertConserved(state, engine = null) {
  for (let z = 0; z < 3; z++) assert.equal(state.zoneInitialCounts[z], state.zoneAliveCounts[z] + state.zoneDeadCounts[z]);
  assert.equal(state.aliveCount, sum(state.zoneAliveCounts));
  assert.equal(state.aliveCount, state.flags.filter(value => value & ALIVE).length);
  assert.equal(state.dyingCount, state.flags.filter(value => (value & (DYING | ACTIVE)) === (DYING | ACTIVE)).length);
  if (engine) {
    const clusters = engine.getClusters();
    assert.equal(state.aliveCount, sum(clusters.aliveCount.subarray(0, clusters.clusterCount)));
  }
}

test('弹道命中侧面与端帽，以时间、稳定 ID、槽位破平并排除友军和尸体', () => {
  const {state, combat} = fixture([{x: 2, id: 8}, {x: 2, id: 3}, {x: 2, id: 3}, {x: 4, id: 1}, {x: 1}]);
  combat.registerVehicle({combatUnitId: 11, x: 0});
  combat.applyWeaponImpact(direct(4));
  const out = {};
  assert.equal(combat.queryDirectSegmentHit(-2, 0.9, 0, 6, 0.9, 0, out), true);
  assert.deepEqual([out.slot, out.id], [1, 3]);
  near(out.t, (4 - RADIUS) / 8);
  near(out.x, 2 - RADIUS);
  assert.equal(combat.queryDirectSegmentHit(2, HEIGHT + 2, 0, 2, -2, 0, out), true);
  near(out.y, HEIGHT);
  assert.equal(combat.queryDirectSegmentHit(2, -2, 0, 2, 0, 0, out), true);
  near(out.t, 1);
  assert.equal(combat.queryDirectSegmentHit(2, 1, 0, 2, 1, 0, out), true);
  assert.equal(out.t, 0);
  assert.equal(combat.queryDirectSegmentHit(-2, 1, RADIUS, 6, 1, RADIUS, out), true);
  near(out.t, 0.5);
  assert.equal(combat.queryDirectSegmentHit(-2, 1, RADIUS + 0.001, 6, 1, RADIUS + 0.001, out), false);
  assert.deepEqual([out.directSlot, out.directId, out.t], [-1, 0, Infinity]);
  assert.equal(combat.queryDirectSegmentHit(-2, -0.001, 0, 6, -0.001, 0, out), false);
  assert.equal(combat.queryDirectSegmentHit(-2, 1, 0, 1.05, 1, 0, out), false);
  assertConserved(state);
});

test('溅射内外圈等值、两段线性衰减、等半径硬边界和零范围', () => {
  const {state, combat} = fixture([0, 2, 3, 4, 4.01].map(x => ({x, hp: 20})));
  const pos = {x: -RADIUS, y: 1, z: 0};
  assert.equal(combat.applyWeaponImpact({pos, innerRadius: 2, radius: 4, edgeMultiplier: 0.25, damage: 4}), 4);
  assert.deepEqual(Array.from(state.hp), [16, 16, 17.5, 19, 20]);
  assert.equal(combat.applyWeaponImpact({...pos, splashInnerM: 2, splashOuterM: 2, damage: 2}), 2);
  assert.deepEqual(Array.from(state.hp), [14, 14, 17.5, 19, 20]);
  assert.equal(combat.applyWeaponImpact({...pos, splashInnerM: 0, splashOuterM: 0, damage: 3}), 0);
  assert.equal(combat.applyWeaponImpact(direct(0, 3, pos)), 1);
  assert.equal(state.hp[0], 11);
  assert.equal(combat.applyWeaponImpact({...pos, splashOuterM: 4, edgeMultiplier: 0, damage: 4}), 3);
  assert.equal(state.hp[3], 19);
});

test('直击只扣一次，墙体只阻挡溅射，离地与甲板目标使用三维胶囊距离', () => {
  const {state, combat} = fixture([{hp: 10}, {x: 1, hp: 10}, {x: 1, y: 6, hp: 10}, {x: -2, hp: 10}], {
    options: {queries: {hasLineOfSight: (ax, ay, az, bx) => bx > 0}},
  });
  const shot = {x: 0, y: 1, z: 0, splashInnerM: 3, splashOuterM: 3, damage: 2};
  assert.equal(combat.applyWeaponImpact({...shot, directSlot: 0, directId: 1, canBlastThroughWalls: false}), 2);
  assert.deepEqual(Array.from(state.hp), [8, 8, 10, 10]);
  assert.equal(combat.applyWeaponImpact({...shot, canBlastThroughWalls: true}), 3);
  assert.deepEqual(Array.from(state.hp), [6, 6, 10, 8]);
  assert.equal(combat.applyWeaponImpact({...shot, x: 1, y: 6, splashInnerM: 1, splashOuterM: 1}), 1);
  assert.equal(state.hp[2], 8);
  assert.equal(combat.applyWeaponImpact(direct(1, 20, {directId: 77})), 0);
  assert.equal(combat.applyWeaponImpact(direct(1, 20, {directId: 2, attackerRole: 'helicopter'})), 1);
  assert.equal(combat.applyWeaponImpact(direct(1)), 0);
  for (const impact of [direct(0, 99, {decorative: true}), direct(0, 99, {timedOut: true}), direct(0, 0),
    direct(0, -1), direct(0, Infinity), direct(0, NaN), direct(-1), direct(state.capacity), direct(0.5)]) {
    assert.equal(combat.applyWeaponImpact(impact), 0);
  }
  assert.equal(state.hp[0], 6);
  assert.equal(combat.getCombatStats().killsBySource[SOURCE.HELI], 1);
  assertConserved(state);
});

test('即时与排队着弹严格验证直击 ID，失效直击仍可结算独立溅射', () => {
  const {state, combat} = fixture([{hp: 100}, {x: 8, hp: 100}]);
  for (const directId of [-1, NaN, Infinity, 1.5, '1', false, 7]) {
    const impact = direct(0, 2, {directId});
    assert.equal(combat.applyWeaponImpact(impact), 0);
    assert.equal(combat.enqueueWeaponImpact(impact), true);
  }
  const splash = direct(0, 2, {directId: NaN, x: 8, y: 1, z: 0, splashInnerM: 1});
  assert.equal(combat.applyWeaponImpact(splash), 1);
  assert.equal(combat.enqueueWeaponImpact(splash), true);
  combat.beforeStep({tick: 1});
  assert.deepEqual(Array.from(state.hp), [100, 96]);
  for (const directId of [undefined, null, 0, 1]) {
    const impact = direct(0, 2, {directId});
    assert.equal(combat.applyWeaponImpact(impact), 1);
    assert.equal(combat.enqueueWeaponImpact(impact), true);
  }
  combat.beforeStep({tick: 2});
  assert.equal(state.hp[0], 84);
});

test('载具初始化走倍率规范，55% 与 25% 按等值档位结算，爆毁冻结姿态', () => {
  const {combat} = fixture([], {options: {scales: {hpScale: 2}}});
  assert.equal(combat.registerVehicle({...TANK, sourceRef: {hp: 10}, hp: 20, x: 4, y: 1, z: 7, yaw: 0.3}), 0);
  assert.equal(combat.registerVehicle({...TANK, hp: 1}), -1);
  assert.equal(combat.registerVehicle({combatUnitId: 0}), -1);
  const out = {};
  assert.equal(combat.getVehicleState(TANK.combatUnitId, out), out);
  assert.deepEqual([out.maxHp, out.smokeHp, out.fireHp, out.canTrackedCrush], [20, 11, 5, true]);
  assert.deepEqual([out.prevX, out.prevY, out.prevZ, out.prevYaw], [4, 1, 7, 0.3]);
  const damage = value => combat.applyVehicleDamage(TANK.combatUnitId, value, 9);
  const tier = () => combat.getVehicleState(TANK.combatUnitId, out).damageTier;
  assert.equal(damage(9), true);
  assert.equal(tier(), TIER.HEALTHY);
  assert.equal(damage(0.001), true);
  assert.equal(tier(), TIER.SMOKE);
  assert.equal(damage(out.hp - 5), true);
  assert.equal(tier(), TIER.SMOKE);
  assert.equal(damage(0.001), true);
  assert.equal(tier(), TIER.FIRE);
  assert.equal(damage(out.hp), true);
  assert.equal(tier(), TIER.DESTROYED);
  assert.equal(out.hp, 0);
  assert.equal(out.alive, false);
  assert.equal(damage(1), false);
  assert.equal(combat.syncVehiclePose(TANK.combatUnitId, {x: 99, alive: true}), false);
  const wrecks = combat.getWrecks([]);
  assert.deepEqual(wrecks.map(wreck => [wreck.combatUnitId, wreck.x, wreck.y, wreck.z, wreck.yaw, wreck.destroyedTick]),
    [[TANK.combatUnitId, 4, 1, 7, 0.3, 9]]);
  const events = collect(combat.drainVehicleEvents);
  assert.deepEqual(events.map(event => [event.type, event.from, event.to]), [
    [EVENT.VEHICLE_STATE_CHANGE, TIER.HEALTHY, TIER.SMOKE], [EVENT.VEHICLE_STATE_CHANGE, TIER.SMOKE, TIER.FIRE],
    [EVENT.VEHICLE_STATE_CHANGE, TIER.FIRE, TIER.DESTROYED], [EVENT.VEHICLE_DESTROYED, TIER.FIRE, TIER.DESTROYED],
  ]);
});

test('单次重伤只报告实际跨档，残骸容量为零时仍发权威爆毁', () => {
  const {combat} = fixture([], {options: {vehicleCapacity: 1, eventCapacity: 0}, customizeRules: rules => ({
    ...rules, wrecks: {...rules.wrecks, maxWrecks: 0},
  })});
  assert.equal(combat.registerVehicle({combatUnitId: 1, maxHp: 100, hp: 55}), 0);
  assert.equal(combat.getVehicleState(1).damageTier, TIER.HEALTHY);
  combat.applyVehicleDamage(1, 100);
  assert.deepEqual(collect(combat.drainVehicleEvents).map(({type, from, to}) => [type, from, to]), [
    [EVENT.VEHICLE_STATE_CHANGE, TIER.HEALTHY, TIER.DESTROYED], [EVENT.VEHICLE_DESTROYED, TIER.HEALTHY, TIER.DESTROYED],
  ]);
  assert.deepEqual(combat.getWrecks([]), []);
});

test('近战排除固定翼、直升机、撤离或停用单位，同尸同 tick 只记一次', () => {
  const {state, combat, rules} = fixture([{}, {}, {}]);
  combat.registerVehicle(TANK);
  combat.registerVehicle({combatUnitId: 2, role: 'fixed_wing'});
  combat.registerVehicle({combatUnitId: 3, role: 'helicopter'});
  combat.registerVehicle({combatUnitId: 4, usesFuelConstraint: true});
  combat.registerVehicle({combatUnitId: 5});
  combat.registerVehicle({combatUnitId: 6});
  combat.registerVehicle({combatUnitId: 7});
  combat.syncVehiclePose(5, {evacuated: true});
  combat.syncVehiclePose(6, {active: false});
  combat.syncVehiclePose(7, {alive: false});
  for (const id of [2, 3, 4, 5, 6, 7, 8]) assert.equal(combat.recordMeleeContact(0, id, 1), false);
  assert.equal(combat.recordMeleeContact(0, 1, 1), true);
  assert.equal(combat.recordMeleeContact(0, 1, 1), false);
  assert.equal(combat.recordMeleeContact(1, 1, 1), true);
  combat.applyWeaponImpact(direct(2), 1);
  assert.equal(combat.recordMeleeContact(2, 1, 1), false);
  assert.equal(combat.recordMeleeContact(state.capacity, 1, 1), false);
  assert.equal(combat.getVehicleState(1).hp, 20);
  combat.commitMeleeDamage(1);
  near(combat.getVehicleState(1).hp, 20 - 2 * rules.melee.dps * FIXED_DT);
  combat.commitMeleeDamage(1);
  near(combat.getVehicleState(1).hp, 20 - 2 * rules.melee.dps * FIXED_DT);
  assert.equal(combat.recordMeleeContact(0, 1, 2), true);
  assert.equal(combat.recordMeleeContact(1, 1, 3), true);
  combat.commitMeleeDamage(3);
  near(combat.getVehicleState(1).hp, 20 - 3 * rules.melee.dps * FIXED_DT);
});

test('省略兵种时通过图标和原型推断空军，排除地面近战', () => {
  const {combat, rules} = fixture([{}]);
  const aircraft = [
    [{iconKind: 'attack_heli'}, 'helicopter'], [{iconKind: 'trans_heli'}, 'helicopter'],
    [{iconKind: 'heli'}, 'helicopter'], [{archetype: 'attack_heli'}, 'helicopter'],
    [{iconKind: 'fighter'}, 'fixed_wing'], [{archetype: 'cas_gunship', usesFuelConstraint: false}, 'fixed_wing'],
    [{archetype: 'fixed_wing_uav'}, 'uav'],
    [{iconKind: 'bomber'}, 'fixed_wing'], [{archetype: 'bomber'}, 'fixed_wing'],
    [{iconKind: ' Heavy_BOMBER '}, 'fixed_wing'], [{archetype: 'stealth_fighter'}, 'fixed_wing'],
    [{iconKind: 'close_support_CAS'}, 'fixed_wing'], [{iconKind: 'tactical_UAV'}, 'uav'],
    [{iconKind: 'recon_drone'}, 'uav'], [{iconKind: 'cargo_plane'}, 'fixed_wing'],
    [{iconKind: 'light_fixed_wing'}, 'fixed_wing'], [{iconKind: 'utility_rotorcraft'}, 'helicopter'],
    [{iconKind: 'heavy_gunship'}, 'fixed_wing'], [{iconKind: 'air_support'}, 'fixed_wing'],
    [{iconKind: 'heli', archetype: 'bomber'}, 'fixed_wing'],
  ];
  for (let i = 0; i < aircraft.length; i++) {
    const [meta, role] = aircraft[i], combatUnitId = i + 2;
    assert.ok(combat.registerVehicle({combatUnitId, ...meta}) >= 0);
    assert.equal(combat.getVehicleState(combatUnitId).role, role);
    assert.equal(combat.recordMeleeContact(0, combatUnitId, 1), false);
  }
  assert.ok(combat.registerVehicle({...TANK, iconKind: 'mbt'}) >= 0);
  assert.equal(combat.getVehicleState(1).role, 'ground');
  assert.equal(combat.recordMeleeContact(0, 1, 1), true);
  combat.commitMeleeDamage(1);
  near(combat.getVehicleState(1).hp, 20 - rules.melee.dps * FIXED_DT);
});

test('仅有型号标识时推断空军，燃油开关不改变近战和碾压资格', () => {
  const {combat} = fixture([{}]);
  const aircraft = [
    [{slug: 'US_AH64D'}, 'helicopter'], [{slug: 'US_A10'}, 'fixed_wing'],
    [{slug: 'US_A10', usesFuelConstraint: false}, 'fixed_wing'], [{slug: 'US_B1B'}, 'fixed_wing'],
    [{slug: 'US_F16'}, 'fixed_wing'], [{slug: 'US_F16block70'}, 'fixed_wing'],
    [{slug: 'US_UH60'}, 'helicopter'], [{slug: 'US_MQ9'}, 'uav'],
    [{slug: 'US_CV-22_b'}, 'helicopter'], [{slug: 'US_RQ170'}, 'uav'],
    [{slug: 'US_A10', iconKind: 'heli', usesFuelConstraint: false}, 'helicopter'],
  ];
  for (let i = 0; i < aircraft.length; i++) {
    const [meta, role] = aircraft[i], combatUnitId = i + 2;
    assert.ok(combat.registerVehicle({combatUnitId, ...meta}) >= 0);
    const registered = combat.getVehicleState(combatUnitId);
    assert.equal(registered.role, role, meta.slug);
    if (meta.usesFuelConstraint === false) assert.equal(registered.usesFuelConstraint, false);
    assert.equal(registered.canTrackedCrush, false);
    assert.equal(combat.recordMeleeContact(0, combatUnitId, 1), false);
  }
  assert.ok(combat.registerVehicle(TANK) >= 0);
  assert.equal(combat.getVehicleState(1).role, 'ground');
  assert.equal(combat.getVehicleState(1).canTrackedCrush, true);
  assert.equal(combat.recordMeleeContact(0, 1, 1), true);
});

function meleeBattle() {
  const battle = fixture(Array.from({length: 8}, (_, i) => ({x: 0.65 + 0.02 * i, z: 0.02 * i})), {attached: true});
  battle.combat.registerVehicle(TANK);
  battle.engine.submitTargets([{...TANK, role: 'ground', x: 0, y: 0, z: 0, halfWidthM: 1.8, halfLengthM: 3.8}]);
  return battle;
}

test('真实固定步中八只围攻 20 HP M1A2 约 25 秒归零', () => {
  const {state, engine, combat} = meleeBattle();
  const hp = () => combat.getVehicleState(1).hp;
  for (let i = 0; i < 720; i++) engine.stepFixed();
  assert.ok(hp() > 0, `第 720 步血量 ${hp()}`);
  while (state.tick < 770 && hp() > 0) engine.stepFixed();
  near(state.tick * FIXED_DT, 25, 0.25);
  assert.equal(hp(), 0);
  assert.equal(combat.getWrecks([]).length, 1);
  assertConserved(state, engine);
});

test('逐次 stepFixed 和每批四步 step 的载具与尸群数据逐位一致', () => {
  const a = meleeBattle(), b = meleeBattle();
  for (let batch = 0; batch < 32; batch++) {
    if (batch % 3 === 0) {
      assert.equal(a.combat.enqueueWeaponImpact(direct(batch % 8, 0.33, {sourceKind: SOURCE.GROUND})), true);
      assert.equal(b.combat.enqueueWeaponImpact(direct(batch % 8, 0.33, {sourceKind: SOURCE.GROUND})), true);
    }
    for (let i = 0; i < 4; i++) a.engine.stepFixed();
    b.engine.step(4 * FIXED_DT);
    assert.deepEqual(a.combat.getVehicleState(1), b.combat.getVehicleState(1));
    assert.deepEqual(a.state, b.state);
    assert.deepEqual(a.engine.getClusters(), b.engine.getClusters());
  }
  assertConserved(a.state, a.engine);
});

test('尸体上限四个，单 tick 依入队 FIFO 淘汰，动态减容与三区守恒即时生效', () => {
  const {state, combat, engine} = fixture(Array.from({length: 8}, (_, i) => ({x: i * 2})), {attached: true});
  combat.setCorpsePolicy({maxCorpses: 4});
  state.flags[3] |= AGGRO | IN_COVER;
  state.vx[3] = state.vz[3] = state.speed[3] = 2;
  for (const slot of [3, 1, 2, 0, 4]) {
    assert.equal(combat.applyWeaponImpact(direct(slot, 99, {sourceKind: SOURCE.FIXED_WING}), 6), 1);
    assertConserved(state, engine);
  }
  assert.deepEqual(Array.from(state.flags.slice(0, 5)), [DYING | ACTIVE, DYING | ACTIVE, DYING | ACTIVE, 0, DYING | ACTIVE]);
  assert.equal(state.state[3], HORDE_STATES.DEAD);
  assert.equal(state.clipCode[3], HORDE_CLIPS.DEATH);
  assert.deepEqual([state.hp[3], state.vx[3], state.vz[3], state.speed[3]], [0, 0, 0, 0]);
  assert.deepEqual([state.stateSinceTick[3], state.clipSinceTick[3], state.stateUntilTick[3]], [6, 6, 6]);
  assert.equal(combat.applyWeaponImpact(direct(3), 6), 0);
  combat.setCorpsePolicy({maxCorpses: 2});
  assert.deepEqual(Array.from(state.flags.slice(0, 5)), [DYING | ACTIVE, 0, 0, 0, DYING | ACTIVE]);
  assert.equal(combat.getCombatStats().corpsesEvictedByCap, 3);
  assert.equal(combat.getCombatStats().killsBySource[SOURCE.FIXED_WING], 5);
  assert.equal(combat.getCombatStats().totalKills, 5);
  assert.equal(sum(state.zoneDeadCounts), 5);
  assertConserved(state, engine);
  engine.stepFixed();
  assertConserved(state, engine);
});

test('尸体池为零直接淘汰，寿命精确到步且较晚入池项可以先到期', () => {
  const {state, combat} = fixture([{}, {}, {}]);
  combat.setCorpsePolicy({maxCorpses: 0});
  assert.equal(combat.applyWeaponImpact(direct(0, 2, {sourceKind: SOURCE.OTHER}), 2), 1);
  assert.equal(state.flags[0], 0);
  assert.equal(state.stateUntilTick[0], 2);
  assert.equal(state.dyingCount, 0);
  assert.equal(combat.getCombatStats().corpsesEvictedByCap, 1);
  combat.setCorpsePolicy({maxCorpses: 2, ttlSec: 10 * FIXED_DT});
  combat.applyWeaponImpact(direct(1), 3);
  combat.setCorpsePolicy({ttlSec: 3 * FIXED_DT});
  combat.applyWeaponImpact(direct(2), 4);
  assert.deepEqual(Array.from(state.stateUntilTick), [2, 13, 7]);
  combat.advanceRemains(6);
  assert.equal(state.dyingCount, 2);
  combat.advanceRemains(7);
  assert.equal(state.flags[2], 0);
  assert.equal(state.dyingCount, 1);
  combat.advanceRemains(12);
  assert.equal(state.flags[1], DYING | ACTIVE);
  combat.advanceRemains(13);
  assert.equal(state.dyingCount, 0);
  assert.equal(combat.getCombatStats().corpsesRecycledByTtl, 2);
  assert.equal(sum(state.zoneDeadCounts), 3);
  assertConserved(state);
});

test('接管既有活跃尸体时保留计数并为旧行为状态补上回收期限', () => {
  const {state, combat: previous, rules} = fixture([{}, {}, {}]);
  previous.applyWeaponImpact(direct(1), 2);
  previous.applyWeaponImpact(direct(0), 5);
  state.stateUntilTick[0] = 0;
  state.tick = 6;
  const combat = createHordeCombat({state});
  assert.equal(combat.getCombatStats().corpseCount, 2);
  assert.equal(state.stateUntilTick[0], 5 + rules.corpses.ttlTicks);
  combat.setCorpsePolicy({maxCorpses: 1});
  assert.equal(state.flags[1], 0);
  assert.equal(state.flags[0], DYING | ACTIVE);
  combat.advanceRemains(5 + rules.corpses.ttlTicks);
  assert.equal(combat.getCombatStats().corpseCount, 0);
  assertConserved(state);
});

test('残骸 FIFO 淘汰、冻结位姿、TTL 边界与权威到期事件', () => {
  const {combat} = fixture([], {options: {vehicleCapacity: 4}, customizeRules: rules => ({
    ...rules, wrecks: {...rules.wrecks, maxWrecks: 2},
  })});
  combat.setWreckTtlSec(7 * FIXED_DT);
  for (const unitId of [3, 2, 1]) {
    assert.notEqual(combat.registerVehicle({combatUnitId: unitId, x: unitId, yaw: unitId / 10}), -1);
    combat.applyVehicleDamage(unitId, 100, 2);
  }
  const out = [];
  assert.equal(combat.getWrecks(out), out);
  assert.deepEqual(out.map(wreck => wreck.combatUnitId), [2, 1]);
  assert.equal(combat.getCombatStats().wrecksEvictedByCap, 1);
  assert.equal(combat.unregisterVehicle(2), true);
  combat.setWreckTtlSec(2 * FIXED_DT);
  combat.registerVehicle({combatUnitId: 4, x: 40});
  combat.applyVehicleDamage(4, 100, 3);
  assert.deepEqual(combat.getWrecks(out).map(wreck => [wreck.combatUnitId, wreck.expiresTick]), [[1, 9], [4, 5]]);
  combat.advanceRemains(4);
  assert.equal(combat.getWrecks(out).length, 2);
  combat.advanceRemains(5);
  combat.advanceRemains(8);
  assert.equal(combat.getWrecks(out).length, 1);
  combat.advanceRemains(9);
  assert.equal(combat.getWrecks(out).length, 0);
  assert.equal(combat.getCombatStats().wrecksRecycledByTtl, 2);
  assert.deepEqual(collect(combat.drainVehicleEvents).filter(event => event.type === EVENT.WRECK_EXPIRED)
    .map(({combatUnitId, tick, x, yaw}) => [combatUnitId, tick, x, yaw]), [[4, 5, 40, 0], [1, 9, 1, 0.1]]);
});

function sweep(overrides = {}) {
  return {prevX: 0, prevY: 0, prevZ: 0, prevYaw: 0, x: 3 * FIXED_DT, y: 0, z: 0, yaw: 0, dtSec: FIXED_DT, ...overrides};
}

test('履带碾压严格校验实际位移速度、高差、型号和移动资格', () => {
  const {state, combat, rules} = fixture([{}, {y: 0.75}, {y: 0.751}]);
  combat.registerVehicle(TANK);
  combat.registerVehicle({combatUnitId: 2, slug: 'US_M1126', archetype: 'apc'});
  combat.registerVehicle({combatUnitId: 3, slug: 'US_M2A3', archetype: 'ifv'});
  combat.registerVehicle({combatUnitId: 4, slug: 'US_AH64D', role: 'helicopter'});
  for (const unitId of [2, 3, 4]) assert.equal(combat.evaluateTrackedCrush(unitId, sweep({x: 12})), 0);
  combat.syncVehiclePose(1, {speedMps: 99});
  assert.equal(combat.evaluateTrackedCrush(1, sweep({x: 0, yaw: Math.PI / 2})), 0);
  assert.equal(combat.evaluateTrackedCrush(1, sweep({x: 2.99 * FIXED_DT})), 0);
  assert.equal(rules.crush.minSpeedMps, 3);
  assert.equal(combat.evaluateTrackedCrush(1, sweep()), 2);
  assert.deepEqual(Array.from(state.hp), [0, 0, 1.5]);
  assert.equal(combat.getCombatStats().killsBySource[SOURCE.CRUSH], 2);
  assert.equal(collect(combat.drainPresentationEvents).filter(event => event.type === EVENT.CRUSH_KILL).length, 2);
});

test('高速直线连续扫掠跨 160 米不漏点，旋转中段可碾到起终端都碰不到的目标', () => {
  const line = fixture([{x: -41.7}, {x: 12.3}, {x: 59.9}, {x: 12.3, z: 3}, {x: 12, y: 2}]);
  line.combat.registerVehicle(TANK);
  assert.equal(line.combat.evaluateTrackedCrush(1, sweep({prevX: -80, x: 80, halfWidthM: 0.1, halfLengthM: 0.1})), 3);
  assert.deepEqual(Array.from(line.state.hp), [0, 0, 0, 1.5, 1.5]);
  const arc = fixture([{x: 2, z: 2}, {x: 2, z: -2}]);
  arc.combat.registerVehicle(TANK);
  const path = sweep({yaw: Math.PI / 2, halfWidthM: 0.12, halfLengthM: 3.1});
  assert.equal(arc.combat.evaluateTrackedCrush(1, {...path, yaw: 0}), 0);
  assert.equal(arc.combat.evaluateTrackedCrush(1, {...path, prevYaw: Math.PI / 2}), 0);
  assert.equal(arc.combat.evaluateTrackedCrush(1, path), 1);
  assert.deepEqual(Array.from(arc.state.hp), [0, 1.5]);
});

test('每车每尸各有冷却，过界 tick 可再次碾压，自损每次扫掠统一提交', () => {
  const {state, combat, rules} = fixture([{}, {x: 1}], {customizeRules: rules => ({
    ...rules, crush: {...rules.crush, killHpMultiplier: 0.25, selfDamageHp: 2},
  })});
  combat.registerVehicle(TANK);
  combat.registerVehicle({...TANK, combatUnitId: 2});
  assert.equal(combat.evaluateTrackedCrush(1, sweep(), 5), 2);
  assert.equal(combat.getVehicleState(1).hp, 18);
  assert.equal(state.hp[0], 1.125);
  assert.equal(combat.evaluateTrackedCrush(1, sweep(), 5 + rules.crush.cooldownTicks - 1), 0);
  assert.equal(combat.evaluateTrackedCrush(2, sweep(), 5), 2);
  assert.equal(combat.evaluateTrackedCrush(1, sweep(), 5 + rules.crush.cooldownTicks), 2);
  assert.equal(state.hp[0], 0.375);
  assert.equal(combat.getVehicleState(1).hp, 16);
});

test('固定步按着弹、碾压、近战、回收排序，密集同步只扫上一次已提交位姿', () => {
  const {state, combat, engine} = fixture([{x: -6}, {x: 0}, {x: 4}], {attached: true});
  combat.registerVehicle({...TANK, x: -9, halfWidthM: 0.2, halfLengthM: 0.2});
  combat.syncVehiclePose(1, {x: -3});
  combat.syncVehiclePose(1, {x: 4});
  assert.equal(combat.getVehicleState(1).prevX, -9);
  combat.enqueueWeaponImpact(direct(0, 99, {attackerRole: SOURCE.GROUND}));
  engine.stepFixed();
  const stats = combat.getCombatStats();
  assert.equal(stats.killsBySource[SOURCE.GROUND], 1);
  assert.equal(stats.killsBySource[SOURCE.CRUSH], 2);
  assert.equal(combat.getVehicleState(1).prevX, 4);
  assert.equal(state.dyingCount, 3);
  engine.stepFixed();
  assertConserved(state, engine);
});

test('着弹背压可重试，标量快照不可被调用方改写，FIFO 击杀归属稳定', () => {
  const {state, combat, engine} = fixture([{}, {x: 6}, {x: 12}], {attached: true, options: {impactQueueCapacity: 2}});
  const impact = {pos: {x: 0, y: 1, z: 0}, damage: 1, radius: 0.25, attackerRole: SOURCE.GROUND};
  assert.equal(combat.enqueueWeaponImpact(impact), true);
  impact.pos.x = 12;
  impact.damage = 90;
  assert.equal(combat.enqueueWeaponImpact(direct(0, 0.6, {sourceKind: SOURCE.HELI})), true);
  assert.equal(combat.enqueueWeaponImpact(direct(1)), false);
  assert.equal(combat.enqueueWeaponImpact(direct(1, 0)), true);
  assert.equal(combat.getCombatStats().impactQueueRejected, 1);
  engine.stepFixed();
  assert.equal(state.hp[0], 0);
  assert.equal(state.hp[2], 1.5);
  assert.equal(combat.getCombatStats().killsBySource[SOURCE.HELI], 1);
  assert.equal(combat.enqueueWeaponImpact(direct(1)), true);
  state.id[1] = 800;
  engine.stepFixed();
  assert.equal(state.hp[1], 1.5);
  assert.equal(combat.enqueueWeaponImpact(direct(1, 99, {directId: state.id[1]})), true);
  engine.stepFixed();
  assert.equal(state.hp[1], 0);
  assertConserved(state, engine);
});

test('表现容量溢出和迷雾过滤均不改变伤亡，全部车辆跨档与爆毁事件完整交付', () => {
  const {state, combat} = fixture([{x: 0}, {x: 1}, {x: 2}], {
    options: {vehicleCapacity: 2, eventCapacity: 1, queries: {isPointVisible: x => x === 1}},
  });
  const feedback = {maxPoints: 2, count: 2, points: new Float32Array(8).fill(-1)};
  const out = [];
  assert.equal(combat.applyWeaponImpact({x: 0, y: 1, z: 0, splashInnerM: 5, damage: 5}, 3, feedback), 3);
  assert.equal(feedback.count, 1);
  near(feedback.points[0], 1);
  near(feedback.points[1], HEIGHT * 0.5);
  assert.deepEqual(Array.from(feedback.points.slice(2)), [0, 1, -1, -1, -1, -1]);
  assert.equal(combat.getCombatStats().presentationEventsDropped, 6);
  assert.equal(state.aliveCount, 0);
  assert.equal(combat.getCombatStats().totalKills, 3);
  for (const id of [1, 2]) {
    combat.registerVehicle({combatUnitId: id, maxHp: 20});
    for (const amount of [10, 6, 4]) combat.applyVehicleDamage(id, amount, 3);
  }
  assert.equal(combat.getWrecks(out).length, 2);
  combat.advanceRemains(out[0].expiresTick);
  assert.deepEqual(collect(combat.drainPresentationEvents).map(event => event.type), [EVENT.HIT]);
  const vehicleEvents = collect(combat.drainVehicleEvents);
  assert.equal(vehicleEvents.length, 10);
  for (const id of [1, 2]) {
    assert.deepEqual(vehicleEvents.filter(event => event.combatUnitId === id).map(event => event.type), [
      EVENT.VEHICLE_STATE_CHANGE, EVENT.VEHICLE_STATE_CHANGE, EVENT.VEHICLE_STATE_CHANGE, EVENT.VEHICLE_DESTROYED, EVENT.WRECK_EXPIRED,
    ]);
  }
  assertConserved(state);
});

test('血雾事件按可见性筛选，非致命样本标记与命中闪烁按步衰减', () => {
  const {state, combat, rules} = fixture([{x: 0, hp: 10}, {x: 1, hp: 10}], {
    options: {queries: {isPointVisible: x => x === 1}},
  });
  const feedback = {maxPoints: 1, points: new Float32Array(4)};
  combat.applyWeaponImpact({x: 0, y: 1, z: 0, splashInnerM: 2, damage: 1}, 0, feedback);
  assert.equal(feedback.count, 1);
  assert.equal(feedback.points[3], 0);
  assert.deepEqual(collect(combat.drainPresentationEvents).filter(event => event.type === EVENT.BLOOD_BURST).map(event => event.x), [1]);
  combat.advanceRemains(1);
  near(state.hitFlash[0], 1 - rules.hitFlashDecayPerSec * FIXED_DT);
  for (let tick = 2; tick <= rules.hitFlashTicks; tick++) combat.advanceRemains(tick);
  assert.deepEqual(Array.from(state.hitFlash), [0, 0]);
});

test('载具槽位重用不能挤掉未消费的权威事件，消费后可继续注册', () => {
  const {combat} = fixture([], {options: {vehicleCapacity: 1, eventCapacity: 0}});
  assert.equal(combat.registerVehicle(TANK), 0);
  for (const amount of [10, 6, 4]) combat.applyVehicleDamage(1, amount, 1);
  assert.equal(combat.unregisterVehicle(1), true);
  assert.equal(combat.getVehicleState(1), null);
  assert.equal(combat.registerVehicle({...TANK, combatUnitId: 2}), -1);
  assert.equal(collect(combat.drainVehicleEvents).length, 4);
  assert.equal(combat.registerVehicle({...TANK, combatUnitId: 2}), 0);
  assert.equal(combat.getWrecks([]).length, 1);
  combat.advanceRemains(combat.getWrecks([])[0].expiresTick);
  assert.equal(collect(combat.drainVehicleEvents)[0].type, EVENT.WRECK_EXPIRED);
  assert.equal(combat.getVehicleState(2).hp, 20);
});

test('reset 与真实 spawnPreset 清空着弹、残骸、尸体、事件及近战和碾压冷却', () => {
  const {state, combat, engine} = fixture([{}, {x: 10}, {x: 20}], {attached: true, customizeRules: rules => ({
    ...rules, crush: {...rules.crush, killHpMultiplier: 0.25},
  })});
  combat.setCorpsePolicy({maxCorpses: 2});
  for (const reset of [() => combat.reset(), () => engine.spawnPreset({count: 3, seed: 42})]) {
    combat.registerVehicle(TANK);
    combat.registerVehicle({combatUnitId: 2});
    const current = sweep({prevX: state.x[0], x: state.x[0] + 0.2, prevZ: state.z[0], z: state.z[0]});
    assert.equal(combat.recordMeleeContact(0, 1, 0), true);
    assert.equal(combat.evaluateTrackedCrush(1, current, 0), 1);
    assert.equal(combat.enqueueWeaponImpact(direct(0)), true);
    combat.applyWeaponImpact(direct(1), 0);
    combat.applyVehicleDamage(2, 100, 0);
    reset();
    assert.equal(combat.getCombatStats().impactQueueCount, 0);
    assert.equal(combat.getCombatStats().totalKills, 0);
    assert.equal(combat.getCombatStats().corpseCount, 0);
    assert.equal(combat.getCombatStats().maxCorpses, 2);
    assert.equal(combat.getWrecks([]).length, 0);
    assert.equal(state.dyingCount, 0);
    assert.equal(combat.getVehicleState(1), null);
    assert.equal(collect(combat.drainVehicleEvents).length, 0);
    assert.equal(collect(combat.drainPresentationEvents).length, 0);
    assert.equal(combat.registerVehicle(TANK), 0);
    assert.equal(combat.recordMeleeContact(0, 1, 0), true);
    const next = sweep({prevX: state.x[0], x: state.x[0] + 0.2, prevZ: state.z[0], z: state.z[0]});
    assert.equal(combat.evaluateTrackedCrush(1, next, 0), 1);
    engine.stepFixed();
    assert.ok(state.hp[0] > 0);
    assertConserved(state, engine);
    // 为下一轮恢复初始人口和输入，重复槽位、ID 与 tick 以暴露旧冷却泄漏。
    engine.spawnPreset({count: 3, seed: 42});
  }
  combat.dispose();
  assert.equal(combat.enqueueWeaponImpact(direct(0)), false);
  engine.stepFixed();
  assertConserved(state, engine);
});

test('已销毁实例的重置、推进及结算写入口不影响共享同一状态的新实例', () => {
  const {state, combat: old, engine} = fixture([{}, {x: 10}, {x: 20}], {attached: true});
  old.dispose();
  const current = createHordeCombat({engine});
  current.setCorpsePolicy({maxCorpses: 2, ttlSec: 2 * FIXED_DT});
  current.applyWeaponImpact(direct(0), 0);
  current.applyWeaponImpact(direct(1, 0.25), 0);
  const snapshot = structuredClone(state);
  old.reset();
  assert.deepEqual(state, snapshot);

  assert.equal(old.registerVehicle(TANK), -1);
  assert.equal(old.syncVehiclePose(1, {x: 20}), false);
  assert.equal(old.unregisterVehicle(1), false);
  assert.equal(old.applyVehicleDamage(1, 20), false);
  assert.equal(old.recordMeleeContact(1, 1, 1), false);
  assert.equal(old.evaluateTrackedCrush(1, sweep()), 0);
  assert.equal(old.enqueueWeaponImpact(direct(1)), false);
  const feedback = {maxPoints: 1, count: 1, points: new Float32Array([1, 2, 3, 4])};
  assert.equal(old.applyWeaponImpact(direct(1), 3, feedback), 0);
  assert.equal(feedback.count, 1);
  assert.deepEqual(Array.from(feedback.points), [1, 2, 3, 4]);
  old.beforeStep({tick: 3});
  old.afterStep({tick: 3, meleeCount: 1, meleeSlots: [1], meleeUnitIds: [1]});
  old.advanceRemains(3);
  old.commitMeleeDamage(3);
  old.dispose();
  assert.deepEqual(state, snapshot);
  engine.stepFixed();
  assert.equal(state.dyingCount, 1);
  engine.stepFixed();
  assert.equal(state.dyingCount, 0);
  assert.equal(current.getCombatStats().corpsesRecycledByTtl, 1);
  assertConserved(state, engine);
});

test('已销毁实例忽略尸体和残骸策略写入，保留接管实例的存量与策略', () => {
  const {state, combat: old} = fixture([{}, {}]);
  old.dispose();
  const current = createHordeCombat({state});
  current.applyWeaponImpact(direct(0), 1);
  current.registerVehicle(TANK);
  current.applyVehicleDamage(1, 20, 1);
  const snapshot = structuredClone(state);
  const oldStats = old.getCombatStats({});
  const newStats = current.getCombatStats({});
  const newWrecks = structuredClone(current.getWrecks([]));
  old.setCorpsePolicy({maxCorpses: 0, ttlSec: FIXED_DT});
  old.setWreckTtlSec(FIXED_DT);
  assert.deepEqual(old.getCombatStats(), oldStats);
  assert.doesNotThrow(() => old.setCorpsePolicy({maxCorpses: -1}));
  assert.doesNotThrow(() => old.setWreckTtlSec(NaN));
  assert.deepEqual(state, snapshot);
  assert.deepEqual(current.getCombatStats(), newStats);
  assert.deepEqual(current.getWrecks([]), newWrecks);
  assertConserved(state);
});

test('clearWrecks 同步清空权威残骸池并释放车损事件预留，不伤及尸体与击杀统计', () => {
  const {state, combat} = fixture([{}, {}, {}]);
  combat.applyWeaponImpact(direct(0), 1);
  assert.equal(combat.getCombatStats().totalKills, 1);
  assert.equal(combat.getCombatStats().corpseCount, 1);
  for (let k = 1; k <= 70; k++) {
    assert.ok(combat.registerVehicle({...TANK, combatUnitId: k}) >= 0);
    assert.equal(combat.applyVehicleDamage(k, 20, k), true);
    assert.equal(combat.unregisterVehicle(k), true);
    combat.drainVehicleEvents(() => {});
  }
  assert.equal(combat.getCombatStats().wreckCount, 32);
  assert.equal(combat.clearWrecks(), 32);
  assert.equal(combat.getCombatStats().wreckCount, 0);
  assert.equal(combat.getWrecks([]).length, 0);
  assert.equal(combat.getCombatStats().totalKills, 1);
  assert.equal(combat.getCombatStats().corpseCount, 1);
  // 释放残骸预留后仍可完整满载注册 64 辆新车
  for (let k = 101; k <= 164; k++) {
    assert.ok(combat.registerVehicle({...TANK, combatUnitId: k}) >= 0, `slot ${k}`);
  }
  assertConserved(state);
});

test('1000 只密集接敌、连续着弹和同步碾压的联合固定步', t => {
  const points = Array.from({length: 1000}, (_, i) => ({x: (i % 40) * 0.8 - 16, z: Math.floor(i / 40) * 0.8 - 10}));
  const {state, combat, engine} = fixture(points, {attached: true});
  const targets = [];
  for (let i = 0; i < 12; i++) {
    const target = {combatUnitId: i + 2, role: 'ground', x: i % 4 * 7 - 11, y: 0, z: Math.floor(i / 4) * 6 - 7,
      halfWidthM: 1.8, halfLengthM: 3.8, maxHp: 1000};
    combat.registerVehicle(target);
    targets.push(target);
  }
  engine.submitTargets(targets);
  combat.registerVehicle({...TANK, x: -19, z: 7, halfWidthM: 0.8, halfLengthM: 1.1});
  const pose = {x: -19, y: 0, z: 7, yaw: Math.PI / 2};
  const impact = {x: 0, y: 1, z: 0, damage: 0.015, splashInnerM: 0.5, splashOuterM: 4, edgeMultiplier: 0.25,
    sourceKind: SOURCE.GROUND, canBlastThroughWalls: true};
  const samples = [];
  let queuedHits = 0;
  const countHits = event => { if (event.type === EVENT.HIT && event.sourceKind === SOURCE.GROUND) queuedHits++; };
  for (let i = 0; i < 140; i++) {
    pose.x += 0.26;
    combat.syncVehiclePose(1, pose);
    impact.x = (i % 16) * 0.7 - 6;
    assert.equal(combat.enqueueWeaponImpact(impact), true);
    const start = performance.now();
    engine.stepFixed();
    const elapsed = performance.now() - start;
    if (i >= 20) samples.push(elapsed);
    combat.drainPresentationEvents(countHits);
  }
  assert.equal(state.count, 1000);
  assert.equal(samples.length, 120);
  assert.ok(queuedHits > 1000, `累计着弹命中 ${queuedHits}`);
  assert.ok(combat.getCombatStats().killsBySource[SOURCE.CRUSH] > 0);
  assert.ok(combat.getVehicleState(2).hp < 1000);
  assertConserved(state, engine);
  samples.sort((a, b) => a - b);
  const percentile = value => samples[Math.ceil(samples.length * value) - 1].toFixed(3);
  t.diagnostic(`1000 只联合攻防，预热 20 步，采样 ${samples.length} 步，P50 ${percentile(0.50)} ms，P95 ${percentile(0.95)} ms，` +
    `着弹命中 ${queuedHits} 次，碾压击杀 ${combat.getCombatStats().killsBySource[SOURCE.CRUSH]} 只`);
});

test('重型航弹（splashOuterM=32m）四区多瓣破片锯齿过渡：内圈必杀、外缘稀疏渐变打破正圆橡皮擦硬切', () => {
  const pts = [];
  // 在 0~52m 均匀分布 400 只丧尸，重点检查内圈(<15m)、破片过渡带(24m~38m)与极外圈(>47m)
  for (let i = 0; i < 400; i++) {
    const ang = i * 2.399963229728653;
    const rad = 2.0 + (i / 400) * 50.0;
    pts.push({x: Math.cos(ang) * rad, z: Math.sin(ang) * rad, hp: 4});
  }
  const {state, combat} = fixture(pts);
  combat.applyWeaponImpact({
    x: 0, y: 0.5, z: 0,
    damage: 56,
    splashInnerM: 12,
    splashOuterM: 32,
    edgeMultiplier: 0.25,
    sourceKind: SOURCE.FIXED_WING,
    canBlastThroughWalls: true,
  }, 1);
  let innerTotal = 0, innerDead = 0;
  let fragTotal = 0, fragDead = 0, fragAlive = 0;
  let outerBeyondTotal = 0, outerBeyondDead = 0;
  for (let i = 0; i < state.count; i++) {
    const r = Math.hypot(state.x[i], state.z[i]);
    const dead = (state.flags[i] & HORDE_ENTITY_FLAGS.ALIVE) === 0;
    if (r < 15) {
      innerTotal++;
      if (dead) innerDead++;
    } else if (r >= 24 && r <= 38) {
      fragTotal++;
      if (dead) fragDead++;
      else fragAlive++;
    } else if (r > 47) {
      outerBeyondTotal++;
      if (dead) outerBeyondDead++;
    }
  }
  assert.equal(innerDead, innerTotal, `内圈 <15m 应 100% 必杀，实测 ${innerDead}/${innerTotal}`);
  assert.ok(fragDead > 15 && fragAlive > 15,
    `外缘破片过渡带 24~38m 必须呈稀疏锯齿渐变（既有倒下也有幸存，绝非正圆硬切），实测死=${fragDead}/活=${fragAlive} (总${fragTotal})`);
  assert.equal(outerBeyondDead, 0, `极外圈 >47m 不应被破片越界误杀，实测 ${outerBeyondDead}/${outerBeyondTotal}`);
});

test('高并发事件通道回归：eventCapacity=12288 单帧 1000 杀零丢事件（根治 >170 杀半边失血）', () => {
  const pts = [];
  for (let i = 0; i < 1000; i++) {
    const ang = i * 2.399963229728653;
    const rad = 0.5 + (i / 1000) * 14.0;
    pts.push({x: Math.cos(ang) * rad, z: Math.sin(ang) * rad, hp: 4});
  }
  const {combat} = fixture(pts, {options: {eventCapacity: 12288}});
  combat.applyWeaponImpact({
    x: 0, y: 0.5, z: 0,
    damage: 56,
    splashInnerM: 12,
    splashOuterM: 32,
    edgeMultiplier: 0.25,
    sourceKind: SOURCE.FIXED_WING,
    canBlastThroughWalls: true,
  }, 1);
  let kills = 0, bursts = 0;
  combat.drainPresentationEvents(evt => {
    if (evt.type === EVENT.KILL) kills++;
    else if (evt.type === EVENT.BLOOD_BURST) bursts++;
  });
  assert.equal(combat.getCombatStats().presentationEventsDropped, 0, '单帧 1000 杀严禁丢弃任何表现事件');
  assert.equal(kills, 1000, `应完整交付全部 1000 条 KILL 事件，实测 ${kills}`);
  assert.equal(bursts, 1000, `应完整交付全部 1000 条 BLOOD_BURST 事件，实测 ${bursts}`);
});

test('地表血海重构回归：R/G/B 通道隔离、新血重燃、整型老化 100% 归零至 0 DC 及 9km 多战区 LRU 分块池', async () => {
  const {registerHooks} = await import('node:module');
  const vendorUrl = new URL('../../public/assets/vendor/three/0.187.0/', import.meta.url);
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'three') return next(new URL('build/three.module.js', vendorUrl).href, context);
      return next(specifier, context);
    },
  });
  const THREE = await import('three');
  const {BattlefieldBloodSeaLayer, BLOOD_TILE_SIZE} = await import('../../src/程序化地图/尸群/地表血海画布.mjs');
  const {RealisticVfxEngine} = await import('../../src/程序化地图/写实爆炸特效.mjs');

  const scene = new THREE.Scene();
  const unused = new BattlefieldBloodSeaLayer({scene, spanM: 256, maxTiles: 6});
  let releases = 0;
  unused.prepareSurfaceMaterial().addEventListener('dispose', () => releases++);
  unused.dispose();
  unused.dispose();
  assert.equal(releases, 1, '未生成落点时也应释放预编译的材质');
  assert.equal(unused.prepareSurfaceMaterial(), null);

  const layer = new BattlefieldBloodSeaLayer({scene, spanM: 256, maxTiles: 6});
  const warm = layer.prepareSurfaceMaterial();
  assert.equal(layer.prepareSurfaceMaterial(), warm);
  assert.equal(layer.mesh.children.length, 0, '预编译阶段不生成区块网格');
  assert.equal(warm.uniforms.uBloodTex.value, null, '预编译阶段不分配区块贴图');

  // 1) R/G/B 通道隔离 + 新血重燃 + 血/焦寿命解耦 + 100% 彻底归零至 0 DC
  let nowMs = 1000;
  assert.equal(layer.stampKill(40, 60, 0, 'gib', 1, 0), true);
  assert.equal(layer.mesh.children[0].material, warm, '首块网格应接管预编译的材质');
  assert.ok(warm.uniforms.uBloodTex.value?.isDataTexture);
  assert.equal(layer.prepareSurfaceMaterial(), null);
  const tile0 = layer._tileByKey.get('0,0');
  assert.ok(tile0 && tile0.hasContent, '应惰性激活 (0,0) 区块');
  const [px0, py0] = layer._worldToTilePixel(tile0, 40, 60);
  const o0 = (Math.floor(py0) * BLOOD_TILE_SIZE + Math.floor(px0)) * 4;
  // 新鲜度在焦痕覆盖前验证。焦痕写入 G 的同时会烤干下层、降低 B。
  const initialB = tile0.data[o0 + 2];
  assert.equal(initialB, 255, '中心新鲜度应写满');
  assert.equal(tile0.data[o0 + 1], 0, '单独写入血迹时不能生成焦痕');
  assert.equal(layer.stampScorch(40, 60, 8), true);
  const scorchedB = tile0.data[o0 + 2];
  assert.ok(scorchedB > 0 && scorchedB < initialB, '焦痕应降低下层新鲜度并留有自然衰减空间');
  layer.sync({focusX: 40, focusZ: 60, nowMs});
  assert.ok(tile0.data[o0] > 80, `血迹 R 通道应写入，实测 ${tile0.data[o0]}`);
  assert.ok(tile0.data[o0 + 1] > 80, `焦痕 G 通道应写入，实测 ${tile0.data[o0 + 1]}`);

  // 推进 30 秒老化（12 × 2.5s）：B 明显氧化下降
  for (let s = 0; s < 12; s++) {
    nowMs += 2600;
    layer.sync({focusX: 40, focusZ: 60, nowMs});
  }
  const bAfterDry = tile0.data[o0 + 2];
  assert.ok(bAfterDry < scorchedB && bAfterDry < 120, `30 秒后血液新鲜度 B 应显著氧化降低，实测 ${bAfterDry}`);

  // 在陈年老血上再次泼新血：B 通道必须瞬间重燃
  layer.stampKill(40, 60, 0, 'gib', 1, 0);
  assert.ok(tile0.data[o0 + 2] >= 200, `陈年血场上新血必须重燃 B 通道（>=200），实测 ${tile0.data[o0 + 2]}`);

  // 再推进 95 秒（38 × 2.5s）：血迹 R/B 应 100% 彻底归零，而焦痕 G 仍保留
  for (let s = 0; s < 38; s++) {
    nowMs += 2600;
    layer.sync({focusX: 40, focusZ: 60, nowMs});
  }
  assert.equal(tile0.data[o0], 0, `血迹 R 经 ~95s 必须 100% 彻底归零（无 8-bit 残影），实测 ${tile0.data[o0]}`);
  assert.equal(tile0.data[o0 + 2], 0, `新鲜度 B 归零后必须为 0，实测 ${tile0.data[o0 + 2]}`);
  assert.ok(tile0.data[o0 + 1] > 0, `焦痕 G 寿命应显著长于血液（此时仍 >0），实测 ${tile0.data[o0 + 1]}`);

  // 继续推进至焦痕彻底风化：整块必须自动休眠回归 0 DC
  for (let s = 0; s < 60; s++) {
    nowMs += 2600;
    layer.sync({focusX: 40, focusZ: 60, nowMs});
  }
  const stIdle = layer.getStats();
  assert.equal(stIdle.activeTiles, 0, '彻底风干后活跃区块数必须归零');
  assert.equal(stIdle.drawCalls, 0, '彻底风干后 DrawCall 必须自动回归 0');
  assert.equal(stIdle.visible, false, '彻底风干后根容器必须隐藏');

  // 2) 跨 256m 边界无缝落笔 + 9km 多战区 6 块 LRU 淘汰
  layer.reset(0, 0);
  nowMs += 100;
  layer.stampKill(255.8, 120, 0, 'gib', 1, 0);
  assert.ok(layer._tileByKey.has('0,0') && layer._tileByKey.has('1,0'), '跨 256m 边界击杀应无缝双侧写入相邻区块');

  const hotZones = [
    [100, 100], [600, 100], [1100, 100], [1600, 100], [2100, 100], [2600, 100], [3100, 100],
  ];
  for (let i = 0; i < hotZones.length; i++) {
    nowMs += 500;
    layer.sync({focusX: 3100, focusZ: 100, nowMs});
    layer.stampKill(hotZones[i][0], hotZones[i][1], 0, 'kill', 1, 0);
  }
  layer.sync({focusX: 3100, focusZ: 100, nowMs: nowMs + 200});
  const stLru = layer.getStats();
  assert.equal(stLru.allocatedTiles, 6, `LRU 分块池上限应严格锁定 6 块，实测 ${stLru.allocatedTiles}`);
  assert.equal(stLru.activeTiles, 6, `7 处战区后活跃块应稳定在 6 块，实测 ${stLru.activeTiles}`);
  assert.ok(stLru.evictedTiles >= 1, `超出 6 块后应触发 LRU 淘汰，实测 ${stLru.evictedTiles}`);
  assert.ok(layer._tileByKey.has('12,0'), '当前相机焦点 (3100,100) 所在最新区块 (12,0) 必须保留');
  layer.dispose();

  // 3) RealisticVfxEngine 烟雾池满载下 _allocBloodSmoke() 回收最老血雾且绝不抢占爆炸烟尘
  const vfx = new RealisticVfxEngine({THREE, scene});
  const slots = vfx._smokeSlots;
  let smokeCount = 0;
  for (let i = 0; i < slots.length; i++) {
    slots[i].active = true;
    slots[i].life = 1.0;
    if (i < slots.length - 40) {
      slots[i].layerKind = 0; // 爆炸烟尘
      slots[i].age = 0.9;
      smokeCount++;
    } else {
      slots[i].layerKind = 7; // 血雾
      slots[i].age = (i - (slots.length - 40)) / 40;
    }
  }
  vfx._activeBloodChunkCount = 40;
  const oldestBloodIdx = slots.length - 1; // age = 39/40 最老
  const got = vfx._allocBloodSmoke();
  assert.equal(got, slots[oldestBloodIdx], '烟雾池满载时 _allocBloodSmoke 必须精准回收最老的血雾槽位');
  let intactSmoke = 0;
  for (let i = 0; i < slots.length - 40; i++) {
    if (slots[i].active && slots[i].layerKind === 0) intactSmoke++;
  }
  assert.equal(intactSmoke, smokeCount, '血雾回收严禁抢占任何爆炸烟尘槽位');
  vfx.dispose();
});

test('SCAV-124：物理冲击震退脉冲（V-22 下洗径向震退/2.2s减速恢复 + LAPES 定向走廊清扫 + OBB防穿墙）', () => {
  // 1) 圆形径向震退（V-22 下洗）+ 建筑 OBB 阻挡守卫
  const wallX = 7.5;
  const { state, combat } = fixture(
    [
      { x: 4, z: 0, hp: 50 },   // 靠近墙，向右震退不得穿过 wallX
      { x: -5, z: 0, hp: 50 },  // 开阔地向左震退并减速 2.2s
      { x: 40, z: 0, hp: 50 },  // 圈外不受影响
    ],
    {
      options: {
        queries: {
          isPointBlockedByBuildingOBB: (px, pz) => px >= wallX && px <= wallX + 10 && Math.abs(pz) <= 10,
        },
      },
    },
  );
  const res = combat.applyImpulseZone({
    x: 0,
    z: 0,
    radiusM: 28,
    pushM: 5.5,
    slowSec: 2.2,
    slowFactor: 0.35,
    damage: 0,
  }, 0);
  assert.equal(res.affectedCount, 2);
  assert.equal(res.pushedCount, 2);
  assert.equal(res.slowedCount, 2);

  // 推进 20 帧（约 0.67s）完成震退滑行，验证槽位 0 被墙挡住不穿入 OBB，槽位 1 向左显著推开且槽位 2 原地不动
  for (let t = 1; t <= 20; t += 1) {
    state.tick = t;
    combat.beforeStep({ tick: t });
    // 模拟每帧步进 +0.1m（检验减速生效）
    state.x[1] += 0.1;
    state.x[2] += 0.1;
    combat.afterStep({ tick: t, meleeCount: 0, meleeSlots: [], meleeUnitIds: [] });
  }
  assert.ok(state.x[0] < wallX, `震退不得把丧尸推入建筑 OBB（x=${state.x[0]} >= ${wallX}）`);
  assert.ok(state.x[1] < -6.5, `开阔地丧尸应被显著向左震退（x=${state.x[1]}）`);
  assert.ok(Math.abs(state.x[2] - 42.0) < 1e-3, '冲击圈外丧尸移速与位置应完全不受影响');

  // 推进至超过 2.2s（tick > 75）后减速完全恢复 1.0×
  for (let t = 21; t <= 80; t += 1) {
    state.tick = t;
    combat.beforeStep({ tick: t });
    state.x[1] += 0.2;
    combat.afterStep({ tick: t, meleeCount: 0, meleeSlots: [], meleeUnitIds: [] });
  }
  const beforeFull = state.x[1];
  state.tick = 81;
  combat.beforeStep({ tick: 81 });
  state.x[1] += 0.2;
  combat.afterStep({ tick: 81, meleeCount: 0, meleeSlots: [], meleeUnitIds: [] });
  assert.ok(Math.abs((state.x[1] - beforeFull) - 0.2) < 1e-4, '超过 2.2s 后移速应完全恢复至 1.0×');

  // 2) 定向走廊模式（C-130 LAPES 滑行走廊碾压 + 侧推）
  const lapesFix = fixture([
    { x: 10, z: 2, hp: 30 },   // 走廊中心内，受 85 伤害应直接击杀
    { x: 15, z: -8, hp: 200 }, // 走廊边缘，存活并被侧推减速
    { x: 15, z: 30, hp: 30 },  // 走廊外不受伤
  ]);
  const corRes = lapesFix.combat.applyImpulseZone({
    x: 0,
    z: 0,
    dirX: 1,
    dirZ: 0,
    corridorLenM: 60,
    corridorHalfWidthM: 12,
    pushM: 6.0,
    slowSec: 1.8,
    slowFactor: 0.4,
    damage: 85,
    sourceKind: SOURCE.CRUSH,
  }, 0);
  assert.equal(corRes.affectedCount, 2);
  assert.equal(corRes.killedCount, 1);
  assert.equal(corRes.pushedCount, 1);
  assert.equal(lapesFix.state.aliveCount, 2);
  assert.equal(lapesFix.combat.getCombatStats().killsBySource[SOURCE.CRUSH], 1);
  assertConserved(lapesFix.state);
});
