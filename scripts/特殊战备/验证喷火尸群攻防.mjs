import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../public/assets/vendor/three/0.187.0/build/three.module.js';
import {deriveSpecialUnitCombatProfile, SPECIAL_UNIT_RUNTIME_CAPS} from '../../src/程序化地图/特殊战备契约.mjs';
import {createResidualFirePool, createFlamethrowerVfxSystem} from '../../src/程序化地图/喷火特效与残火.mjs';
import {
  FIXED_DT, HORDE_ENTITY_FLAGS, createHordeState, validateHordeConfig,
} from '../../src/程序化地图/尸群/尸群契约.mjs';
import {createHordeEngine} from '../../src/程序化地图/尸群/流场与行为引擎.mjs';
import {
  createHordeCombat, COMBAT_EVENT_TYPES as EVENT, VEHICLE_DAMAGE_TIERS as TIER, DAMAGE_SOURCES as SOURCE,
} from '../../src/程序化地图/尸群/攻防与尸体结算.mjs';
import {HordeLabController} from '../../src/程序化地图/尸群/尸群实验室控制.mjs';

const profile = deriveSpecialUnitCombatProfile();
const {flamethrower: flame, residualFire: patch, cookOff: blast} = profile;
const bot = {...profile, combatUnitId: 1, x: 0, y: 0, z: 0, role: 'ground'};
const cone = {combatUnitId: 1, originX: 0, originZ: 0, yawRad: 0, dt: flame.tickIntervalSec, profile};
const fuel = {combatUnitId: 1, x: 0, y: 0, z: 0, profile};
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, a + ' 应接近 ' + b);

function fixture(points, attached = false) {
  const config = validateHordeConfig({capacity: points.length, population: points.length});
  const state = createHordeState(config);
  state.count = state.aliveCount = state.zoneInitialCounts[0] = state.zoneAliveCounts[0] = points.length;
  points.forEach(([x, z, hp = 1.5], i) => {
    state.id[i] = i + 1;
    state.x[i] = state.prevX[i] = x;
    state.z[i] = state.prevZ[i] = z;
    state.hp[i] = state.maxHp[i] = hp;
    state.flags[i] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
  });
  const engine = attached ? createHordeEngine({config, state}) : null;
  const combat = createHordeCombat({state, engine});
  return {state, combat, engine};
}

test('正前、偏航和射程边界按契约命中，背后、扇外和近盲区不受伤', () => {
  const {state, combat} = fixture([[0, 4], [2, 5], [3, 5], [0, -4], [0, flame.minRangeM / 2],
    [0, flame.rangeM], [0, flame.rangeM + 1], [4, 0]]);
  assert.deepEqual(combat.applyFlameConeTick(cone), {hitCount: 3, killCount: 0, ignitedCount: 3});
  for (const i of [0, 1, 5]) near(state.hp[i], 1.5 - flame.directDps * cone.dt);
  for (const i of [2, 3, 4, 6, 7]) near(state.hp[i], 1.5);
  assert.equal(combat.applyFlameConeTick(cone).ignitedCount, 0);
  assert.equal(combat.applyFlameConeTick({...cone, yawRad: Math.PI / 2}).hitCount, 1);
  assert.equal(combat.getBurningZombieCount(), 4);
});

test('固定步硬直和位移减速，尾步截断，灼烧击杀原事件携带机器人蜘蛛身份', () => {
  const {state, combat} = fixture([[0, 4], [0, 6, 10]]);
  combat.applyFlameConeTick(cone);
  assert.equal(combat.getZombieSpeedFactor(1), 0);
  state.x[1] = 1;
  combat.afterStep({tick: ++state.tick, meleeCount: 0});
  near(state.x[1], 0);
  combat.step(flame.flinchSec - FIXED_DT);
  near(combat.getZombieSpeedFactor(1), flame.slowFactor);
  state.x[1] = 1;
  combat.afterStep({tick: ++state.tick, meleeCount: 0});
  near(state.x[1], flame.slowFactor);
  combat.step(flame.igniteDurationSec + 1);
  near(state.hp[1], 10 - flame.directDps * cone.dt - flame.burnDps * flame.igniteDurationSec);
  assert.equal(combat.getZombieSpeedFactor(1), 1);
  assert.equal(combat.getBurningZombieCount(), 0);
  assert.equal(state.aliveCount, 1);
  assert.equal(state.dyingCount, 1);
  assert.equal(combat.getCombatStats().killsBySource[SOURCE.FLAME], 1);
  const events = [];
  combat.drainPresentationEvents(e => {
    if (!e.zombieSlot && e.hp === 0 && e.sourceKind === SOURCE.FLAME && e.combatUnitId === 1) events.push(e.type);
  });
  assert.deepEqual(events, [EVENT.HIT, EVENT.KILL, EVENT.BLOOD_BURST]);
});

test('换代、其他武器击杀与重置均清空火伤通道', () => {
  const {state, combat} = fixture([[0, 4], [0, 5]]);
  combat.applyFlameConeTick(cone);
  state.id[0] += 10;
  const hp = state.hp[0];
  combat.applyWeaponImpact({directSlot: 1, sourceKind: SOURCE.GROUND, damage: 10});
  combat.step(1);
  assert.equal(state.hp[0], hp);
  assert.equal(combat.getBurningZombieCount(), 0);
  combat.applyFlameConeTick(cone);
  combat.reset();
  assert.equal(combat.getBurningZombieCount(), 0);
  assert.equal(combat.getZombieSpeedFactor(0), 1);
});

test('单车 8、全局 48，淘汰按实际生成顺序，过期空槽可复用', () => {
  const pool = createResidualFirePool({maxPatches: 100, maxPerUnit: 100});
  const add = (ownerUnitId, x, durationSec = 5) => pool.spawnPatch({ownerUnitId, x, z: 0, durationSec});
  for (let x = 0; x < 9; x++) add(1, x);
  const view = pool.step(0);
  assert.equal(view.activeCount, 8);
  assert.equal(view.patches.some(p => p.active && !p.x), false);
  assert.throws(() => { view.patches[0].x = 1; }, TypeError);
  for (let id = 2; id <= 6; id++) for (let j = 0; j < 8; j++) add(id, id * 100 + j);
  assert.equal(view.activeCount, 48);
  add(7, 700, 0.1);
  assert.equal(view.patches.some(p => p.x === 1), false);
  assert.equal(view.patches.some(p => p.x === 8), true);
  assert.equal(pool.step(0.1).activeCount, 47);
  add(7, 701);
  assert.equal(pool.activeCount, 48);
  assert.equal(pool.step(6).activeCount, 0);
});

test('残火按作用时间结算，减速离区恢复，独立记录来源', () => {
  const {state, combat} = fixture([[0, 0, 0.3], [1, 0, 5], [patch.radiusM + 1, 0]]);
  const pool = createResidualFirePool();
  pool.spawnPatch({...patch, ownerUnitId: 1, x: 0, z: 0, durationSec: 0.75});
  assert.deepEqual(combat.applyResidualFireTick(pool, 0.5), {hitCount: 2, killCount: 0});
  near(combat.getZombieSpeedFactor(1), patch.slowFactor);
  pool.step(0.5);
  combat.step(0.5);
  assert.deepEqual(combat.applyResidualFireTick(pool, 0.5), {hitCount: 2, killCount: 1});
  near(state.hp[1], 5 - patch.dps * 0.75);
  near(state.hp[2], 1.5);
  assert.equal(combat.getCombatStats().killsBySource[SOURCE.RESIDUAL_FIRE], 1);
  combat.step(0.5);
  assert.equal(combat.getZombieSpeedFactor(1), 1);
  assert.equal(combat.getBurningZombieCount(), 0);
});

test('扇形、残火、殉爆全程不伤 M1A2 与另一台机器人蜘蛛，殉爆内外圈严格衰减', () => {
  const {state, combat} = fixture([[0, 2, 20], [blast.splashInnerM, 0, 20], [blast.splashOuterM, 0, 20],
    [blast.splashOuterM + 0.01, 0, 20]]);
  combat.registerVehicle(bot);
  combat.registerVehicle({combatUnitId: 2, slug: 'US_M1A2', z: 2});
  combat.registerVehicle({...bot, combatUnitId: 3, z: 2});
  const hp = [combat.getVehicleState(2).hp, combat.getVehicleState(3).hp];
  const check = () => assert.deepEqual([combat.getVehicleState(2).hp, combat.getVehicleState(3).hp], hp);
  assert.equal(combat.applyFlameConeTick(cone).hitCount, 1);
  combat.step(1);
  check();
  const pool = createResidualFirePool();
  pool.spawnPatch({...patch, ownerUnitId: 1, x: 0, z: 2});
  assert.equal(combat.applyResidualFireTick(pool, 1).hitCount, 1);
  check();
  combat.applyVehicleDamage(1, profile.maxHp);
  assert.equal(combat.triggerFuelCookOff(fuel).hitCount, 3);
  check();
  near(state.hp[1], 20 - blast.damage);
  near(state.hp[2], 20 - blast.damage * blast.edgeMultiplier);
  near(state.hp[3], 20);
});

test('真实行为引擎近战围攻，战损三级权威事件后引爆清场并留下火点', () => {
  const {engine, combat, state} = fixture([[0, 0.85], [0, -0.85], [0.85, 0], [-0.85, 0]], true);
  assert.ok(combat.registerVehicle(bot) >= 0);
  const v = combat.getVehicleState(1);
  assert.deepEqual([v.halfWidthM, v.halfLengthM, v.heightM, v.damageTier], [1.58, 1.59, 4.4, TIER.HEALTHY]);
  engine.submitTargets([bot]);
  while (state.tick < 3000 && combat.getVehicleState(1).alive) engine.stepFixed();
  assert.equal(combat.getVehicleState(1).hp, 0);
  const tiers = [];
  let destroyed = 0;
  combat.drainVehicleEvents(e => {
    assert.equal(e.combatUnitId, 1);
    if (e.type === EVENT.VEHICLE_STATE_CHANGE) tiers.push([e.from, e.to]);
    if (e.type === EVENT.VEHICLE_DESTROYED) destroyed++;
  });
  assert.deepEqual(tiers, [[TIER.HEALTHY, TIER.SMOKE], [TIER.SMOKE, TIER.FIRE], [TIER.FIRE, TIER.DESTROYED]]);
  assert.equal(destroyed, 1);
  const result = combat.triggerFuelCookOff(fuel);
  assert.equal(result.killCount, 4);
  assert.equal(result.residualOrigins.length, blast.residualPatchCount);
  assert.equal(state.aliveCount, 0);
  assert.equal(combat.getCombatStats().killsBySource[SOURCE.COOK_OFF], 4);
  assert.equal(combat.getWrecks([]).length, 1);
});

test('普通爆炸、履带碾压和载具毁伤沿用原口径', () => {
  const {combat} = fixture([[0, 0], [10, 0]]);
  combat.registerVehicle({slug: 'US_M1A2', combatUnitId: 2, x: 5});
  assert.equal(combat.applyWeaponImpact({x: 0, y: 1, z: 0, damage: 5, splashOuterM: 2, sourceKind: SOURCE.GROUND}), 1);
  assert.equal(combat.evaluateTrackedCrush(2, {x: 15, z: 0, dtSec: 0.2}), 1);
  const stats = combat.getCombatStats();
  assert.equal(stats.killsBySource[SOURCE.GROUND], 1);
  assert.equal(stats.killsBySource[SOURCE.CRUSH], 1);
  combat.applyVehicleDamage(2, 100);
  assert.equal(combat.getVehicleState(2).damageTier, TIER.DESTROYED);
});

test('Three.js 无窗口批次容量、地形、线性亮度、停喷归零与释放', () => {
  const scene = new THREE.Scene(), pool = createResidualFirePool();
  const fx = createFlamethrowerVfxSystem({THREE, scene, residualPool: pool, sampleTerrainY: () => 4});
  for (let i = 0; i < 48; i++) pool.spawnPatch({ownerUnitId: 1 + (i % 6), x: i, z: i});
  for (let i = 0; i < 12; i++) fx.setStream(i, i, 5, 0, 0);
  for (let i = 0; i < 6; i++) fx.triggerCookOffFx(i, 4, 0, blast.splashOuterM);
  fx.step(0.25);
  assert.equal(scene.children.length, 3);
  let disposed = 0;
  for (const mesh of scene.children) {
    assert.ok(mesh.visible && mesh.count > 0 && mesh.count <= mesh.instanceMatrix.count);
    assert.ok(mesh.instanceMatrix.array.every(Number.isFinite));
    assert.ok(mesh.instanceColor.array.every(v => v >= 0 && v <= 1.180001));
    for (const obj of [mesh, mesh.geometry, mesh.material]) obj.addEventListener('dispose', () => disposed++);
  }
  assert.equal(pool.view.patches[0].remainingSec, patch.durationSec);
  for (let i = 0; i < 12; i++) fx.stopStream(i);
  pool.clear();
  fx.step(1);
  assert.ok(scene.children.every(mesh => !mesh.visible && !mesh.count));
  fx.dispose();
  fx.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(disposed, 9);
});

test('实验室点击投放、自动喷射与过热、注销清场，诱敌桩保留且殉爆只触发一次', async () => {
  const {combat, state} = fixture([[0, 6, 100]]);
  const scene = new THREE.Scene();
  let targets, sound, cleared = 0;
  const horde = {
    getSoAAndClusters: () => ({state}), setExternalTargets: list => { targets = list; },
    triggerSoundEvent: spec => { sound = spec; },
  };
  const lab = new HordeLabController({THREE, scene, combatSystem: {getHordeHandle: () => horde},
    onSpawnSpecialBot: spec => ({combatUnitId: spec.combatUnitId}), onClearSpecialBots: () => cleared++});
  lab.toggleDummyAt(20, 0);
  lab.setToolMode('spawn_zy04');
  const result = await lab.handleGroundClick({x: 0, z: 0});
  assert.ok(result.handled && result.data.ok);
  assert.equal(sound.kind, 'gunfire');
  assert.equal(targets.length, 2);
  assert.equal(lab.getSpecialBotState().maxActive, SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField);
  let hits = 0;
  const consume = e => { if (e.sourceKind === SOURCE.COOK_OFF && e.type === EVENT.HIT) hits++; };
  const run = n => {
    for (let i = 0; i < n; i++) {
      combat.afterStep({tick: ++state.tick, meleeCount: 0});
      combat.drainPresentationEvents(consume);
      lab.update(FIXED_DT);
    }
  };
  run(15);
  assert.ok(lab.getSpecialBotState().activePatches && state.hp[0] < 100);
  run(130);
  assert.ok(lab.getSpecialBotState().bots[0].overheated);
  combat.applyVehicleDamage(result.data.combatUnitId, profile.maxHp);
  run(2);
  assert.equal(lab.getSpecialBotState().count, 0);
  assert.equal(targets.length, 1);
  assert.equal(combat.getCombatStats().presentationEventsDropped, 0);
  assert.equal(hits, 1);
  const next = await lab.spawnSpecialBotAt(2, 2);
  lab.clearSpecialBots();
  assert.equal(cleared, 1);
  assert.equal(combat.getVehicleState(next.combatUnitId), null);
  assert.equal(lab.getSpecialBotState().activePatches, 0);
  assert.equal(targets.length, 1);
  lab.dispose();
  assert.equal(scene.children.length, 0);
});

test('机器人蜘蛛额外仇恨半径与威胁加权优先吸引丧尸群主动追击', () => {
  const engine = createHordeEngine({config: validateHordeConfig({capacity: 32, population: 0, maxClusters: 4, idleBehavior: 'wander'})});
  const state = engine.getState();
  // 在 58m 处放 1 只丧尸（超出普通小型目标 42m 视距，但处于机器人蜘蛛 +28m 仇恨视距内）
  state.count = state.aliveCount = 1;
  state.id[0] = 1;
  state.x[0] = 0; state.y[0] = 0; state.z[0] = 58;
  state.yaw[0] = Math.PI; // 面朝原点
  state.flags[0] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
  state.hp[0] = state.maxHp[0] = 100;
  state.scale[0] = 1;
  state.zoneAliveCounts[0] = 1;

  engine.setTargets([{
    id: 'spider_aggro', combatUnitId: 77, x: 0, y: 0, z: 0, yaw: 0,
    halfWidthM: profile.halfWidthM, halfLengthM: profile.halfLengthM,
    aggroBonusM: 28, threatBonusM: 18, alive: true, active: true,
  }]);
  for (let i = 0; i < 30; i++) engine.step(FIXED_DT);
  assert.equal(state.state[0], 2, '58m 外丧尸应被机器人蜘蛛的高仇恨视距立即拉入 CHASE 追击');
  assert.ok(state.z[0] < 57.5, '拉仇恨后丧尸应朝机器人蜘蛛方向推进');

  // 双目标同距竞争：24m 外有普通车与略远 30m 的机器人蜘蛛，高威胁值应把仇恨拉向机器人蜘蛛
  state.x[0] = 0; state.z[0] = 24; state.yaw[0] = Math.PI;
  state.state[0] = 0; state.targetId[0] = 0; state.nextSenseTick[0] = 0;
  engine.setTargets([
    { id: 'normal_veh', combatUnitId: 78, x: 0, y: 0, z: 0, yaw: 0, halfWidthM: 1.5, halfLengthM: 1.5, alive: true, active: true },
    { id: 'spider_taunt', combatUnitId: 79, x: 0, y: 0, z: -6, yaw: 0, halfWidthM: 1.58, halfLengthM: 1.59, aggroBonusM: 28, threatBonusM: 18, alive: true, active: true },
  ]);
  for (let i = 0; i < 15; i++) engine.step(FIXED_DT);
  assert.equal(state.targetId[0], 79, '同向近距多目标时，机器人蜘蛛应凭借额外仇恨威胁值优先拉怪');
  engine.dispose();
});

test('SCAV-157 火焰负值碳化通道、2.2s 尸体快速烧融、旧尸二次引燃与烟霭池零越界', () => {
  const {state, combat} = fixture([[0, 5, 10], [0, 6, 0.05], [0, 7, 1.0]]);
  // 1) 普通枪弹击杀 2 号尸，先走常规长 TTL 且 hitFlash 为正值
  combat.applyWeaponImpact({directSlot: 2, sourceKind: SOURCE.GROUND, damage: 5});
  assert.equal(state.hitFlash[2], 1);
  assert.ok(state.stateUntilTick[2] - state.tick > 100);

  // 2) 喷火扇区同时命存活 0 号、秒杀 1 号并二次点燃 2 号旧尸
  combat.applyFlameConeTick(cone);
  assert.ok(state.hitFlash[0] < 0 && state.hitFlash[0] >= -1, '活体着火须写入负值碳化通道，禁写正值白闪');
  assert.ok(state.hitFlash[1] < -1, '火杀尸体须立即进入 [-2, -1) 快速烧融通道');
  assert.ok(state.hitFlash[2] < -1 && state.stateUntilTick[2] - state.tick <= 80, '被火扫过的旧尸体须截短寿命并进入烧融');

  const xs = new Float64Array(8), ys = new Float64Array(8), zs = new Float64Array(8), kinds = new Uint8Array(8);
  const sampled = combat.sampleBurningVisuals(xs, ys, zs, kinds, 8, 0, 5);
  assert.equal(sampled, 3, '应同时采到 1 只活火人与 2 具融化尸体');
  assert.equal(kinds[0], 0);
  assert.equal(kinds[1], 1);

  // 推进 1.3s 检查烧融进度推进至中段，再推进 1.6s 检查彻底融化退场并触发焦油回执
  for (let t = 0; t < 39; t++) combat.advanceRemains(++state.tick);
  assert.ok(state.hitFlash[1] < -1.35 && state.hitFlash[1] > -1.75, '烧融中段进度应落在 -1.35..-1.75');
  for (let t = 0; t < 48; t++) combat.advanceRemains(++state.tick);
  const melted = [];
  combat.drainMeltedCorpses((mx, mz) => melted.push([mx, mz]));
  assert.equal(melted.length, 2, '2 具火融尸体退场后均须回报焦油落印坐标');
  assert.equal(state.dyingCount, 0);

  // 3) 验证活火人小火苗 + 滞留贴地烟霭保持严格 3 DC 与色值上限
  const scene = new THREE.Scene(), pool = createResidualFirePool();
  const fx = createFlamethrowerVfxSystem({THREE, scene, residualPool: pool, sampleTerrainY: () => 0});
  fx.setBurningTargets(xs, ys, zs, kinds, sampled, 0, 0);
  fx.emitHazePuff(0, 0, 6, 2.5, 8.5, 0.35);
  fx.step(0.25);
  assert.equal(scene.children.length, 3);
  for (const mesh of scene.children) {
    assert.ok(mesh.count <= mesh.instanceMatrix.count);
    assert.ok(mesh.instanceColor.array.every(v => v >= 0 && v <= 1.180001));
  }
  fx.clearHaze();
  fx.step(0.1);
  assert.ok(scene.children.every(mesh => !mesh.visible && !mesh.count));
  fx.dispose();
});
