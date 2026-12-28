/** 第三批无人机。使用正式飞行控制器和战争迷雾引擎，按模拟时间逐帧验证到位、照射与转场。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_BATTLEFIELD_BOUNDS, FixedWingBaseController } from '../../src/程序化地图/固定翼底座.mjs';
import { FogOfWarEngine } from '../../src/程序化地图/战争迷雾引擎.mjs';

const ORIGIN = Object.freeze({ x: 0, z: 0 });
const SECOND = Object.freeze({ x: -850, z: 300 });
const POINT = Object.freeze({ x: 120, z: 10 });
const STEP = 0.1;

function flight(slug = 'US_MQ1C', inboundEntry = null, allies = []) {
  const unit = {
    id: 'flight_' + slug, slug, role: 'fixed_wing', alive: true,
    node: {
      visible: true, rotation: { x: 0, y: 0, z: 0 },
      position: { set(x, y, z) { Object.assign(this, { x, y, z }); } },
      updateMatrixWorld() {},
    },
  };
  const base = new FixedWingBaseController();
  const state = base.attachUnit(unit, { orbitCenter: ORIGIN, inboundEntry });
  const fog = new FogOfWarEngine({ width: 256, height: 256, tickIntervalSec: STEP });
  const query = (x, z) => fog.queryPoint(x, z);
  base.fogQuery = query;
  const units = [unit, ...allies];
  fog.update({ units, nowSec: 0, force: true });
  const events = [];
  let frame = 0;
  const tick = (options = {}) => {
    const nowSec = ++frame * STEP;
    fog.update({ units, nowSec });
    const { x, z } = unit.node.position;
    base.step(unit, STEP, nowSec, options);
    for (const event of state.lastEvents) events.push({ ...event, nowSec, x, z });
  };
  const until = (condition, limitSec = 60, options = {}) => {
    const deadline = frame + Math.ceil(limitSec / STEP);
    while (!condition() && frame < deadline) tick(options);
    assert.ok(condition(), slug + ' 超时，飞行状态为 ' + state.flightState);
  };
  const telemetry = () => base.getUnitTelemetry(unit);
  const patrol = () => telemetry().reconPatrol;
  const add = (point = SECOND, radius = null) => base.setOrbitZone(unit, point, radius, { append: true });
  const attack = (targetPos = POINT, options = {}) => base.issueStrikeCommand(unit, { cmd: 'missile', targetPos, ...options });
  return { base, unit, state, fog, query, events, tick, until, telemetry, patrol, add, attack };
}

test('三架纯侦察机禁止通用航弹、快捷打击和弹罄返航', () => {
  for (const slug of ['US_RQ7', 'US_RQ4B', 'US_RQ170']) {
    const { base, unit, state, add, attack, tick, telemetry } = flight(slug);
    assert.equal(state.spec.reconOnly, true);
    assert.deepEqual(state.spec.attackBehaviors, ['ReconMark']);
    assert.deepEqual(state.weapons, []);
    assert.equal(unit.weaponRangeM, 0);
    assert.equal(add().ok, false);
    assert.equal(attack().ok, false);
    for (const cmd of ['bomb', 'missile', 'strafe', 'rocket']) {
      assert.equal(base.triggerCommand(unit, cmd, POINT).ok, false);
    }
    base.depleteGroundAmmo(unit);
    tick();
    assert.equal(telemetry().winchesterState, 'nominal');
    assert.equal(telemetry().flightState, 'orbit');
    assert.equal(telemetry().reconPatrol, null);
    assert.equal(state.projectiles.length, 0);
  }
});

test('六机真实移动，抵达后稳定盘旋，旧区仅留探索记录', () => {
  for (const slug of ['US_RQ7', 'US_RQ4B', 'US_RQ170', 'US_MQ1B', 'US_MQ1C', 'US_MQ9']) {
    const { base, unit, state, query, tick, until, telemetry } = flight(slug);
    const next = { x: 1900, z: 300 };
    assert.ok(query(0, 0).visible);
    assert.equal(query(next.x, next.z).visible, false);
    const initial = { ...unit.node.position };
    assert.ok(base.setOrbitZone(unit, next).sprinting);
    assert.deepEqual(unit.node.position, initial);
    assert.equal(telemetry().reconEstablished, false);
    until(() => telemetry().reconEstablished);
    for (let frame = 0; frame < 180; frame++) {
      tick();
      assert.ok(telemetry().reconEstablished, slug + ' 驻留期间到位状态不能闪烁');
    }
    assert.equal(query(0, 0).visible, false);
    assert.equal(query(0, 0).explored, true);
    assert.ok(query(next.x, next.z).visible);
    assert.ok(state.orbitRadius >= state.spec.gameStats.cruiseSpeedMps / state.arch.maxTurnRateRad);
  }
});

test('MQ-1C 追加与拒绝不改写当前区，第三点、重合点、越界点不能破坏既有航线', () => {
  const { base, unit, add, patrol, telemetry } = flight();
  const offMap = { x: DEFAULT_BATTLEFIELD_BOUNDS.maxX + 1, z: 0 };
  assert.equal(telemetry().reconEstablished, true);
  for (const point of [ORIGIN, null, offMap, { x: NaN, z: 4 }]) assert.equal(add(point).ok, false);
  assert.equal(patrol().active, false);
  const copy = { ...SECOND };
  assert.deepEqual(add(copy), { ok: true, queued: true, queueLength: 1 });
  copy.x = 110;
  const before = patrol();
  assert.deepEqual(before.next, SECOND);
  assert.deepEqual(base.getReconStatus(unit).reconPatrol, before);
  assert.equal(base.getReconStatus('missing'), null);
  assert.deepEqual(before.current, ORIGIN);
  assert.equal(add(POINT).ok, false);
  assert.equal(base.setOrbitZone(unit, offMap).ok, false);
  assert.deepEqual(patrol(), before);
  assert.deepEqual(unit.orbitCenter, ORIGIN);
  before.next.x = 42;
  assert.deepEqual(patrol().next, SECOND);
});

test('MQ-1C 按两个不同盘旋半径交替驻留，至少完成两次往返，途中取消保留当前区', () => {
  const { base, unit, state, tick, until, add, patrol } = flight();
  const small = state.orbitRadius;
  const large = state.arch.maxOrbitRadiusM;
  assert.ok(add(SECOND, large).ok);
  for (const leg of [1, 0, 1, 0, 1]) {
    until(() => patrol().legIndex === leg);
    assert.equal(patrol().established, false);
    assert.deepEqual(patrol().current, leg ? SECOND : ORIGIN);
    assert.deepEqual(patrol().next, leg ? ORIGIN : SECOND);
    assert.equal(unit.orbitRadius, leg ? large : small);
    const dwell = patrol().dwellRemainingSec;
    tick();
    assert.equal(patrol().dwellRemainingSec, dwell);
    until(() => patrol().established);
    assert.equal(patrol().legIndex, leg);
  }
  until(() => patrol().legIndex === 0);
  assert.equal(state.flightState, 'sprint');
  assert.ok(base.cancelReconPatrol(unit).ok);
  assert.equal(state.flightState, 'sprint');
  assert.equal(patrol().active, false);
  assert.equal(patrol().next, null);
  assert.deepEqual(unit.orbitCenter, ORIGIN);
  until(() => patrol().established);
  assert.equal(base.cancelReconPatrol(unit).ok, false);
});

test('入航中追加不打断入航，覆盖转场清除旧切点、免费入航和双区状态', () => {
  const { base, unit, state, add, patrol, until } = flight('US_MQ1C', { spawnX: -1700, spawnZ: 0 });
  assert.equal(state.flightState, 'approach');
  assert.ok(add().ok);
  assert.ok(unit.deployInbound && state.inboundFreeFuel && state.inboundTangent);
  assert.equal(patrol().established, false);
  assert.ok(base.setOrbitZone(unit, POINT).ok);
  assert.equal(patrol().active, false);
  assert.equal(unit.deployInbound, null);
  assert.equal(state.inboundTangent, null);
  assert.equal(state.inboundFreeFuel, false);
  until(() => patrol().established);
  assert.deepEqual(patrol().current, POINT);
});

test('真实战争迷雾下两型 MQ-1 从近处拉开、自照射发射，挂载与排队上限逐架独立', () => {
  for (const [slug, maxAmmo] of [['US_MQ1B', 2], ['US_MQ1C', 4]]) {
    const { state, events, attack, until, add, telemetry, unit, base } = flight(slug);
    const weapon = state.weapons[0];
    assert.equal(weapon.ammo, maxAmmo);
    assert.equal(weapon.actionCmd, 'missile');
    assert.ok(weapon.requiresLiveVision);
    assert.equal(weapon.canTargetAir, false);
    if (slug === 'US_MQ1B') assert.equal(add().ok, false);
    const result = attack(POINT, { missileTargets: Array.from({ length: maxAmmo + 1 }, () => POINT) });
    assert.equal(result.plannedCount, maxAmmo);
    assert.equal(attack(POINT, { queue: true }).ammoExhausted, true);
    until(() => telemetry().winchesterState === 'winchester' && state.flightState === 'orbit', 100);
    const fired = events.filter(e => e.type === 'missile_fired');
    assert.equal(fired.length, maxAmmo);
    assert.equal(events.filter(e => e.type === 'winchester').length, 1);
    for (const [index, event] of fired.entries()) {
      const distance = Math.hypot(event.x - POINT.x, event.z - POINT.z);
      assert.ok(distance >= weapon.minRangeM && distance <= weapon.maxRangeM);
      if (index) assert.ok(event.nowSec - fired[index - 1].nowSec >= weapon.cooldownSec - 1e-7);
    }
    assert.equal(base.isAutoRtbOnWinchester(), true);
    assert.equal(base.isAutoRtbOnWinchester(unit), false);
    assert.equal(telemetry().autoRtbOnWinchester, false);
    assert.equal(unit.fuelTelemetry.autoRtbOnWinchester, false);
    assert.equal(base.triggerCommand(unit, 'missile', POINT).ammoExhausted, true);
    assert.equal(weapon.ammo, 0);
    assert.equal(flight(slug).state.weapons[0].ammo, maxAmmo);
    until(() => telemetry().reconEstablished);
  }
});

test('黑雾与无效坐标拒令，低空飞出自照射半径失锁，保留弹药并继续当前巡逻', () => {
  const { base, unit, state, add, attack, events, tick, patrol, until } = flight();
  assert.ok(add().ok);
  const before = patrol();
  assert.equal(attack({ x: 2400, z: 600 }).fogBlocked, true);
  assert.equal(attack({ x: NaN, z: 0 }).ok, false);
  assert.equal(attack(null).ok, false);
  assert.deepEqual(patrol(), before);
  assert.ok(base.toggleAltitudeMode(unit).ok);
  tick();
  assert.ok(attack().ok);
  const dwell = patrol().dwellRemainingSec;
  until(() => events.some(e => e.type === 'missile_lock_lost'));
  assert.equal(patrol().dwellRemainingSec, dwell);
  assert.equal(state.weapons[0].ammo, state.weapons[0].maxAmmo);
  assert.equal(events.some(e => e.type === 'missile_fired'), false);
  assert.deepEqual(patrol().current, ORIGIN);
  until(() => patrol().established);
  until(() => patrol().legIndex === 1);
});

test('低空自机已飞出照射半径，友军 RQ-7 持续侦察可补足导弹视野', () => {
  const shadow = flight('US_RQ7');
  const { base, unit, state, attack, query, tick, events, until } = flight('US_MQ1B', null, [shadow.unit]);
  assert.ok(base.toggleAltitudeMode(unit).ok);
  tick();
  assert.ok(attack().ok);
  until(() => events.some(e => e.type === 'missile_fired'));
  const shot = events.find(e => e.type === 'missile_fired');
  assert.ok(Math.hypot(shot.x - POINT.x, shot.z - POINT.z) > state.spec.gameStats.reconProfile.lowRadiusM);
  assert.ok(query(POINT.x, POINT.z).visible);
  assert.equal(state.weapons[0].ammo, state.weapons[0].maxAmmo - 1);
});

test('同趟首点失锁不能在切换目标的同一帧误发，第二点单独复核', () => {
  const { base, unit, state, attack, events, until } = flight('US_MQ1B');
  const { position, rotation } = unit.node;
  const forward = distance => ({
    x: position.x + Math.sin(rotation.y) * distance,
    z: position.z + Math.cos(rotation.y) * distance,
  });
  const first = forward(840);
  const second = forward(865);
  assert.ok(attack(first, { missileTargets: [first, second] }).ok);
  base.fogQuery = (x, z) => ({ visible: x === second.x && z === second.z, explored: true });
  until(() => state.flightState === 'orbit');
  const lost = events.find(e => e.type === 'missile_lock_lost');
  const fired = events.filter(e => e.type === 'missile_fired');
  assert.equal(lost?.targetIndex, 0);
  assert.equal(fired.length, 1);
  assert.equal(fired[0].targetIndex, 1);
  assert.ok(fired[0].nowSec > lost.nowSec);
  assert.equal(state.weapons[0].ammo, 1);
});

test('打击中可追加和取消巡逻，打击后回当前区，弹罄后继续转场', () => {
  const { base, unit, state, attack, add, events, patrol, until } = flight();
  assert.ok(attack().ok);
  const strike = state.activeStrike;
  assert.ok(add().ok);
  assert.ok(base.cancelReconPatrol(unit).ok);
  assert.equal(state.activeStrike, strike);
  assert.ok(add().ok);
  const before = patrol();
  until(() => events.some(e => e.type === 'missile_fired'));
  assert.deepEqual(patrol(), before);
  until(() => state.flightState === 'orbit');
  assert.equal(patrol().established, false);
  assert.deepEqual(patrol().current, ORIGIN);
  base.depleteGroundAmmo(unit);
  until(() => patrol().legIndex === 1 && patrol().established);
  assert.equal(state.winchesterState, 'winchester');
  assert.equal(base.triggerCommand(unit, 'orbit', unit.orbitCenter).ok, true);
  assert.equal(patrol().active, false);
  assert.deepEqual(unit.orbitCenter, SECOND);
});

test('人工与低油返航均终止巡逻，低油不可召回，坠毁后拒绝新指令，MQ-9 保留弹罄自动返航', () => {
  const { base, unit, add, attack, tick, patrol, telemetry } = flight();
  assert.ok(add().ok);
  assert.ok(base.issueEvacuate(unit).ok);
  assert.equal(patrol().active, false);
  assert.equal(add().ok, false);
  assert.ok(base.cancelEvacuate(unit).ok);
  assert.ok(add().ok);
  base.setFuelRatio(unit, 0.01);
  tick();
  assert.ok(telemetry().bingoLockedRtb);
  assert.equal(telemetry().flightState, 'rtb');
  assert.equal(patrol().active, false);
  assert.equal(attack().bingoLocked, true);
  assert.equal(add().bingoLocked, true);
  assert.equal(base.triggerCommand(unit, 'orbit', ORIGIN).bingoLocked, true);
  assert.equal(base.cancelEvacuate(unit).ok, false);
  const crash = flight();
  crash.add();
  crash.base.triggerCommand(crash.unit, 'crash');
  assert.equal(crash.patrol().active, false);
  assert.equal(crash.add().ok, false);
  assert.equal(crash.attack().ok, false);
  const reaper = flight('US_MQ9');
  assert.equal(reaper.base.isAutoRtbOnWinchester(reaper.unit), true);
  assert.equal(reaper.base.depleteGroundAmmo(reaper.unit).flightState, 'rtb');
});
