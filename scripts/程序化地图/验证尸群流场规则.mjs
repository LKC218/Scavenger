import test from 'node:test';
import assert from 'node:assert/strict';
import {open, readFile} from 'node:fs/promises';
import {inflateSync} from 'node:zlib';
import {
  AIRBASE_BOUNDS, FIXED_DT, HORDE_ROLE_TABLE, HORDE_STATES, HORDE_CLIPS, HORDE_ENTITY_FLAGS, HORDE_LOD,
  assignHordeLodTiers, createHordeState, createHordeClusterBuffer, createHordeSnapshotBuffer, createLodScratch,
  readHordeSnapshot, validateHordeConfig,
} from '../../src/程序化地图/尸群/尸群契约.mjs';
import {createHordeEngine} from '../../src/程序化地图/尸群/流场与行为引擎.mjs';
import {HybridTerrainSupport, decodeSCVHHeightfield} from '../../src/程序化地图/高度支撑.mjs';
import {AutoPhysicsAndNavEngine, decodeSCVCCollisions} from '../../src/程序化地图/自动物理派生.mjs';
import {parseZombieIndex} from '../../src/程序化丧尸/归档与姿态契约.mjs';
import {createA10WeaponsSpec} from '../../src/程序化地图/固定翼底座.mjs';
import {
  GLOBAL_BALANCE_SCALES, HORDE_MELEE_BASE_STATS, VEHICLE_DAMAGE_STATE_BASE, COMBAT_REMAINS_BASE,
  TRACKED_CRUSH_BASE, WEAPON_BLAST_BASE_BY_ID, deriveVehicleCombatStats, deriveZombieTargetStats,
  deriveHordeCombatRules, deriveGau8BurstPulseDamage, splitDamageAcrossImpacts, deriveWeaponStatsFromSourceRef,
  deriveVehicleDetailSpec,
} from '../../src/程序化地图/数值基底与倍率规范.mjs';

const {ROAM, INVESTIGATE_SOUND, CHASE, SEARCH, RETURN_ZONE, DEAD} = HORDE_STATES;
const {ALIVE, ACTIVE, DYING, IN_COVER} = HORDE_ENTITY_FLAGS;
const BOUNDS = {minX: -125, minZ: -125, maxX: 250, maxZ: 125};
const sum = array => array.reduce((a, b) => a + b, 0);
const steps = (engine, n) => { for (let i = 0; i < n; i++) engine.stepFixed(); };
const near = (actual, expected, epsilon = 1e-5) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);

function makeFixture(points, environment, bounds = BOUNDS) {
  const config = validateHordeConfig({bounds, population: points.length});
  const state = createHordeState(config);
  const clusters = createHordeClusterBuffer(32);
  state.count = state.aliveCount = points.length;
  for (let i = 0; i < points.length; i++) {
    const {x, y = 0, z, role = 0} = points[i];
    state.id[i] = i + 1;
    state.x[i] = state.prevX[i] = state.targetX[i] = x;
    state.y[i] = state.prevY[i] = state.targetY[i] = y;
    state.z[i] = state.prevZ[i] = state.targetZ[i] = z;
    state.roleIdx[i] = role;
    state.flags[i] = ALIVE | ACTIVE;
    const owner = config.zones.findIndex(zone => x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ);
    assert.ok(owner >= 0);
    state.zoneId[i] = owner;
    state.zoneInitialCounts[owner]++;
  }
  state.zoneAliveCounts.set(state.zoneInitialCounts);
  const engine = createHordeEngine({config, state, clusters, environment});
  return {engine, state, config, clusters};
}

function box(id, x, z, hx, hz, angle = 0, sourceKey = id, y = 2, hy = 2) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return {id, sourceKey, center: [x, y, z], halfExtents: [hx, hy, hz], axisX: [c, s], axisZ: [-s, c]};
}

function within(r, x, z) {
  return x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ;
}

// 独立复核线段至旋转矩形的最短距离，覆盖直穿、贴边、圆角和零长度步。
function distanceToBoxSweep(obb, ax, az, bx, bz) {
  const [x, , z] = obb.center;
  const [hx, , hz] = obb.halfExtents;
  const [ux, uz] = obb.axisX, [vx, vz] = obb.axisZ;
  const a = [(ax - x) * ux + (az - z) * uz, (ax - x) * vx + (az - z) * vz];
  const b = [(bx - x) * ux + (bz - z) * uz, (bx - x) * vx + (bz - z) * vz];
  const d = [b[0] - a[0], b[1] - a[1]], edges = [hx, hz];
  let from = 0, to = 1;
  for (let dim = 0; dim < 2; dim++) {
    const h = edges[dim];
    if (d[dim] === 0) {
      if (Math.abs(a[dim]) > h) to = -1;
    } else {
      const lo = (-h - a[dim]) / d[dim], hi = (h - a[dim]) / d[dim];
      from = Math.max(from, Math.min(lo, hi));
      to = Math.min(to, Math.max(lo, hi));
    }
  }
  if (to >= from) return 0;
  const point = p => Math.hypot(Math.max(0, Math.abs(p[0]) - hx), Math.max(0, Math.abs(p[1]) - hz));
  let distance = Math.min(point(a), point(b));
  const lengthSq = d[0] * d[0] + d[1] * d[1];
  if (lengthSq === 0) return distance;
  for (const cx of [-hx, hx]) {
    for (const cz of [-hz, hz]) {
      const t = Math.min(1, Math.max(0, ((cx - a[0]) * d[0] + (cz - a[1]) * d[1]) / lengthSq));
      distance = Math.min(distance, Math.hypot(cx - a[0] - d[0] * t, cz - a[1] - d[1] * t));
    }
  }
  return distance;
}

function checkMove(state, i, walls) {
  const role = HORDE_ROLE_TABLE[state.roleIdx[i]];
  const radius = role.radiusM * state.scale[i], height = role.heightM * state.scale[i];
  for (const wall of walls) {
    const y = wall.center[1], hy = wall.halfExtents[1];
    if (Math.min(state.y[i], state.prevY[i]) >= y + hy || Math.max(state.y[i], state.prevY[i]) + height <= y - hy) continue;
    const clearance = distanceToBoxSweep(wall, state.prevX[i], state.prevZ[i], state.x[i], state.z[i]);
    assert.ok(clearance >= radius - 0.0006,
      `实体 ${state.id[i]} 第 ${state.tick} 步穿过 ${wall.id}，距离 ${clearance}，半径 ${radius}`);
  }
}

test('冻结契约、固定步上限和 500／750／1000 席配额守恒', () => {
  const engine = createHordeEngine();
  const state = engine.getState();
  assert.strictEqual(engine.getSoAState(), state);
  assert.equal(state.contractVersion, 'horde-v1');
  assert.equal(engine.getClusters().maxClusters, 64);
  for (const [preset, count] of [['stress_500', 500], ['airbase_default', 750], ['stress_1000', 1000]]) {
    const result = engine.spawnPreset({preset, seed: 101});
    assert.equal(result.count, count);
    assert.equal(result.aliveCount, count);
    assert.equal(state.count, count);
    assert.equal(sum(state.zoneInitialCounts), count);
    assert.deepEqual([...state.zoneInitialCounts], [Math.ceil(count / 3), Math.round(count / 3), Math.floor(count / 3)]);
    assert.equal(new Set(state.id.subarray(0, count)).size, count);
    const snapshot = readHordeSnapshot(state, createHordeSnapshotBuffer());
    assert.notStrictEqual(snapshot.x.buffer, state.x.buffer);
    assert.equal(snapshot.count, count);
    assert.equal(snapshot.defaultHp, state.hp[0]);
  }
  assert.equal(engine.step(FIXED_DT / 2, 10).stepsRun, 0);
  assert.equal(engine.step(FIXED_DT / 2, 10 + FIXED_DT).stepsRun, 1);
  assert.equal(engine.step(10, 20).stepsRun, 4);
  assert.equal(engine.step(0, 20).stepsRun, 0);
  assert.equal(state.tick, 5);
  near(state.simTimeSec, 5 * FIXED_DT);
  state.hp[0] = 0;
  steps(engine, 1);
  assert.equal(state.state[0], DEAD);
  assert.equal(state.clipCode[0], HORDE_CLIPS.DEATH);
  assert.ok(state.flags[0] & DYING);
  assert.equal(sum(state.zoneAliveCounts) + sum(state.zoneDeadCounts), state.count);
  const metrics = {zoneAliveCounts: new Uint16Array(3)};
  assert.strictEqual(engine.getMetrics(metrics), metrics);
  assert.deepEqual(metrics.zoneAliveCounts, state.zoneAliveCounts);
  assert.equal(engine.getStats().dyingCount, 1);
});

test('原区游荡连续贴地，拒绝水深、峭坡、无支撑与屋顶', () => {
  function support(x, z, _referenceY, out) {
    if (z > 23) return false;
    out.y = 2 + x * 0.015 + z * 0.025;
    out.normalY = z < -22 ? 0.4 : 0.99;
    out.waterDepth = Math.abs(x) < 0.8 ? 0.6 : 0;
    out.role = z > 20 ? 4 : 1;
    return true;
  }
  const config = validateHordeConfig({bounds: BOUNDS, population: 80, idleBehavior: 'wander'});
  const engine = createHordeEngine({config, environment: {sampleSupport: support}});
  const state = engine.getState();
  engine.initPreset({seed: 971, focusCenter: {x: -5, z: 0, radiusM: 18}});
  const owner = state.zoneId.slice(0, state.count), initialX = state.x.slice();
  const checks = {};
  for (let step = 0; step < 360; step++) {
    engine.stepFixed();
    for (let i = 0; i < state.count; i++) {
      assert.equal(state.zoneId[i], owner[i]);
      assert.equal(state.state[i], ROAM);
      assert.ok(within(config.zones[owner[i]], state.x[i], state.z[i]));
      assert.ok(support(state.x[i], state.z[i], state.y[i], checks));
      assert.ok(checks.normalY >= 0.65 && checks.waterDepth <= 0.25 && checks.role !== 4);
      near(state.y[i], checks.y, 0.0002);
    }
  }
  assert.ok(state.x.slice(0, state.count).filter((x, i) => Math.abs(x - initialX[i]) > 2).length > 40);
});

test('四级声源抢占、稳定破平、同级滞回与跨区返乡闭环', () => {
  const {engine, state} = makeFixture([{x: -8, z: 0}]);
  const voice = (id, kind, weight = 0.8, durationSec = 2) =>
    engine.pushSoundEvent({id, sourceKind: kind, x: 21, z: 0, radiusM: 80, weight, durationSec});
  for (const [id, kind, weight] of [[40, 'engine', 1], [35, 'explosion', 0.8], [30, 'gunfire', 0.6], [20, 'decoy', 0.35]]) {
    assert.ok(voice(id, kind, weight));
    steps(engine, 1);
    assert.equal(state.soundId[0], id);
    assert.equal(state.state[0], INVESTIGATE_SOUND);
  }
  assert.ok(voice(19, 'decoy', 0.37));
  steps(engine, 1);
  assert.equal(state.soundId[0], 20);
  assert.ok(voice(18, 'decoy', 0.8, 7));
  steps(engine, 1);
  assert.equal(state.soundId[0], 18);
  steps(engine, 165);
  assert.ok(state.x[0] > 0);
  assert.equal(state.zoneId[0], 0);
  steps(engine, 46);
  assert.equal(state.state[0], SEARCH);
  assert.equal(state.soundId[0], 0);
  const until = state.stateUntilTick[0];
  assert.equal(until - state.stateSinceTick[0], 180);
  steps(engine, until - state.tick - 1);
  assert.equal(state.state[0], SEARCH);
  steps(engine, 1);
  assert.equal(state.state[0], RETURN_ZONE);
  steps(engine, 400);
  assert.equal(state.state[0], ROAM);
  assert.ok(state.x[0] <= 0);
  assert.deepEqual([...state.zoneAliveCounts], [1, 0, 0]);

  const tie = makeFixture([{x: -8, z: 0}]);
  tie.engine.emitSound({id: 9, kind: 'engine', x: -8, z: -12});
  tie.engine.emitSound({id: 7, kind: 'engine', x: -8, z: 12});
  tie.engine.stepFixed();
  assert.equal(tie.state.soundId[0], 7);
  for (let id = 100; id < 164; id++) tie.engine.emitSound({id, kind: 'engine', x: -8, z: -12});
  tie.engine.emitSound({id: 164, kind: 'decoy', x: -8, z: 6});
  tie.engine.stepFixed();
  assert.equal(tie.state.soundId[0], 164);
});

test('地面目标抢占声源并触发近身攻击，高空／隔墙／毁损／撤离目标排除', () => {
  const walls = [box('掩体', 0, 0, 0.12, 14)];
  const {engine, state} = makeFixture([{x: -8, z: 0}], {getObbsInBounds: () => walls});
  engine.emitSound({id: 40, kind: 'engine', x: -8, z: -5, durationSec: 0.3});
  engine.setTargets([
    {id: 1, x: 4, z: 0, y: 0, kind: 'ground', alive: true},
    {id: 2, x: -8, z: 3, kind: 'helicopter', heightM: 0},
    {id: 3, x: -8, z: 3, kind: 'ground', heightM: 8.1},
    {id: 4, x: -8, z: 3, alive: false},
    {id: 5, x: -8, z: 3, kind: 'ground', evacuating: true},
    {id: 6, x: -8, z: 3, kind: 'ground', destroyed: true},
  ]);
  steps(engine, 7);
  assert.equal(state.state[0], INVESTIGATE_SOUND);
  assert.equal(state.targetId[0], 0);
  assert.ok(state.flags[0] & IN_COVER);
  assert.ok(engine.getClusters().flags[0] & IN_COVER);
  engine.setTargets({
    count: 2, id: Uint32Array.of(8, 9), x: Float32Array.of(-5, -7), y: Float32Array.of(0, 0),
    z: Float32Array.of(0, 0), kind: Uint8Array.of(1, 1), alive: Uint8Array.of(1, 0), heightM: Float32Array.of(0, 0),
  });
  steps(engine, 40);
  assert.equal(state.targetId[0], 8);
  assert.equal(state.soundId[0], 0);
  assert.equal(state.state[0], CHASE);
  assert.equal(state.flags[0] & IN_COVER, 0);
  assert.equal(state.clipCode[0], HORDE_CLIPS.ATTACK);
  engine.setTargets([{id: 8, x: -40, y: 0, z: 0, kind: 'ground'}]);
  steps(engine, 6);
  assert.equal(state.state[0], CHASE, '已锁定目标在 30–40m 内保持追击');
  const lastKnown = [state.targetX[0], state.targetY[0], state.targetZ[0]];
  engine.setTargets([]);
  steps(engine, 1);
  assert.equal(state.state[0], SEARCH);
  assert.deepEqual([state.targetX[0], state.targetY[0], state.targetZ[0]], lastKnown);
  steps(engine, 180);
  assert.equal(state.state[0], RETURN_ZONE);
  steps(engine, 2);
  assert.equal(state.state[0], ROAM);
});

test('跨块迷宫连续扫掠、旋转薄墙、对称墙角与同源多体，不可达围栏诊断', () => {
  const walls = [
    box('对称墙', -47, 0, 0.12, 22),
    box('左分隔', 25, -28, 0.10, 24, 0, '同一实例'),
    box('右分隔', 72, 11, 0.15, 27, 0, '同一实例'),
    box('跨块长墙', 57, 38, 75, 0.18, 0.12),
    box('旋转角', 110, -26, 8, 4, Math.PI / 5),
    box('末段薄墙', 136, 18, 0.09, 22, Math.PI / 13),
    box('高架不挡地面', 153, 0, 14, 10, 0, '高架', 8, 1),
  ];
  // 模拟原资产查询按中心所在的源块返回，同一碰撞体重复返回也只进入各块一次。
  const getObbsInBounds = (minX, minZ, maxX, maxZ) => walls.concat(walls[3]).filter(obb =>
    obb.center[0] >= minX && obb.center[0] <= maxX && obb.center[2] >= minZ && obb.center[2] <= maxZ);
  const {engine, state} = makeFixture([{x: -72, z: 0}, {x: -72, z: 0}, {x: -74, z: -7, role: 13}], {getObbsInBounds});
  assert.ok(engine.emitSound({id: 1, kind: 'decoy', x: 178, z: 0, radiusM: 600, durationSec: 240}));
  const reached = [false, false, false];
  const side = [0, 0, 0];
  const checkX = state.x.slice(0, state.count), checkZ = state.z.slice(0, state.count);
  for (let j = 0; j < 5750 && reached.includes(false); j++) {
    engine.stepFixed();
    for (let i = 0; i < state.count; i++) {
      checkMove(state, i, walls);
      if (!side[i] && state.x[i] > -46) side[i] = Math.sign(state.z[i]);
      reached[i] ||= Math.hypot(state.x[i] - 178, state.z[i]) < 0.85;
      if (!reached[i] && j % 150 === 149) {
        assert.ok(Math.hypot(state.x[i] - checkX[i], state.z[i] - checkZ[i]) > 0.7,
          `实体 ${state.id[i]} 在第 ${state.tick} 步前连续 5 秒未走出墙角`);
        checkX[i] = state.x[i];
        checkZ[i] = state.z[i];
      }
    }
  }
  assert.deepEqual(reached, [true, true, true],
    JSON.stringify({x: [...state.x.slice(0, 3)], z: [...state.z.slice(0, 3)], tick: state.tick, ...engine.getStats()}));
  assert.ok(Math.abs(side[0]) === 1 && Math.abs(side[1]) === 1);
  assert.ok(engine.getStats().cacheBuilds > 6);

  const symmetricWall = [box('等距墙角', -47, 63.75, 0.12, 22.5)];
  const decisions = [];
  for (let id = 1; id <= 2; id++) {
    const symmetric = makeFixture([{x: -71.25, z: 63.75}], {getObbsInBounds: () => symmetricWall});
    symmetric.state.id[0] = id;
    symmetric.engine.emitSound({id: 1, kind: 'decoy', x: -21.25, z: 63.75, durationSec: 40});
    let firstSide = 0;
    for (let j = 0; j < 1100; j++) {
      symmetric.engine.stepFixed();
      checkMove(symmetric.state, 0, symmetricWall);
      if (firstSide === 0 && Math.abs(symmetric.state.z[0] - 63.75) > 12) firstSide = Math.sign(symmetric.state.z[0] - 63.75);
    }
    decisions.push(firstSide);
    assert.ok(Math.hypot(symmetric.state.x[0] + 21.25, symmetric.state.z[0] - 63.75) < 1);
  }
  assert.deepEqual(decisions, [1, -1]);

  const scaled = [
    box('窄通道北', -40, 2.05, 35, 0.12),
    box('窄通道南', -40, -2.05, 35, 0.12),
  ];
  const corridor = makeFixture([{x: -69, z: 0, role: 13}], {getObbsInBounds: () => scaled});
  corridor.engine.emitSound({id: 1, kind: 'decoy', x: -8, z: 0, durationSec: 45});
  for (let j = 0; j < 850; j++) {
    corridor.engine.stepFixed();
    checkMove(corridor.state, 0, scaled);
  }
  assert.ok(corridor.state.x[0] > -8.5, '窄通道使用契约世界半径，restScale 只参与一次');

  const closed = [
    box('西', 82, 63, 0.12, 8), box('东', 98, 63, 0.12, 8),
    box('南', 90, 55, 8, 0.12), box('北', 90, 71, 8, 0.12),
  ];
  const blocked = makeFixture([{x: 75, z: 63}], {getObbsInBounds: () => closed});
  blocked.engine.emitSound({id: 1, kind: 'decoy', x: 90, z: 63, durationSec: 15});
  for (let i = 0; i < 180; i++) {
    blocked.engine.stepFixed();
    checkMove(blocked.state, 0, closed);
  }
  assert.equal(blocked.engine.getStats().unreachableCount, 1);
  assert.ok(blocked.state.x[0] < 82);
});

test('增／移／删跨区 OBB 触发局部缓存失效并及时恢复通行', () => {
  let dirty, removed = 0, walls = [];
  const calls = [];
  const {engine, state} = makeFixture([{x: -24, z: 0}], {
    getObbsInBounds(...bounds) {
      calls.push(bounds);
      const [minX, minZ, maxX, maxZ] = bounds;
      return walls.filter(obb => within({minX, minZ, maxX, maxZ}, obb.center[0], obb.center[2]));
    },
    subscribeNavigationDirty(listener) {
      dirty = listener;
      return () => { removed++; };
    },
  }, {minX: -500, minZ: -500, maxX: 500, maxZ: 500});
  assert.equal(calls.length, 1);
  engine.emitSound({id: 5, kind: 'decoy', x: 38, z: 0, durationSec: 40});
  steps(engine, 10);
  const original = engine.getStats();
  walls = [box('动态', 3, 37, 0.09, 46)];
  dirty({x: 3, z: 37, radiusM: 3});
  for (let i = 0; i < 90; i++) {
    engine.stepFixed();
    checkMove(state, 0, walls);
  }
  assert.equal(engine.getStats().navVersion, original.navVersion + 1);
  assert.ok(engine.getStats().cacheBuilds > original.cacheBuilds);
  assert.ok(state.x[0] < 3);
  assert.ok(calls[1][2] - calls[1][0] < calls[0][2] - calls[0][0]);
  walls = [box('动态', 15, -31, 0.09, 46)];
  dirty({minX: 2, minZ: -80, maxX: 16, maxZ: 84});
  for (let i = 0; i < 145; i++) {
    engine.stepFixed();
    checkMove(state, 0, walls);
  }
  assert.equal(engine.getStats().navVersion, original.navVersion + 2);
  walls = [];
  dirty({x: 15, z: -31, radiusM: 4});
  steps(engine, 650);
  assert.equal(engine.getStats().navVersion, original.navVersion + 3);
  assert.ok(state.x[0] > 37);
  dirty();
  assert.equal(engine.getStats().navVersion, original.navVersion + 4);
  assert.deepEqual(calls.at(-1), calls[0]);
  engine.dispose();
  engine.dispose();
  assert.equal(removed, 1);
  steps(engine, 3);
  assert.equal(engine.getStats().stepSeq, 895);
});

test('相机、迷雾、LOD 独立于权威状态，簇的成员数、质心与半径守恒', () => {
  const config = validateHordeConfig({population: 120, bounds: BOUNDS});
  const a = createHordeEngine({config}), b = createHordeEngine({config});
  a.initPreset({seed: 832});
  b.initPreset({seed: 832});
  const sa = a.getState(), sb = b.getState();
  const scratch = createLodScratch(config.capacity), tiers = {lodTier: new Uint8Array(config.capacity)};
  const visibleMask = new Uint8Array(config.capacity);
  sa.lodTier = tiers.lodTier;
  for (let frame = 0; frame < 160; frame++) {
    for (let i = 0; i < sa.count; i++) visibleMask[i] = (i + frame) % 3 === 0 ? 0 : 1;
    assignHordeLodTiers(config, {...sa, visibleMask, span: frame % 2 ? 600 : 80, focusX: frame, focusZ: -frame,
      timeSec: frame * FIXED_DT}, tiers, scratch);
    a.stepFixed();
    b.stepFixed();
    assert.deepEqual(new Uint8Array(sa.id.buffer), new Uint8Array(sb.id.buffer));
  }
  const clusters = a.getClusters();
  let population = 0;
  for (let c = 0; c < clusters.clusterCount; c++) {
    let x = 0, z = 0, count = 0;
    const members = [];
    for (let i = 0; i < sa.count; i++) {
      if (sa.clusterId[i] !== clusters.id[c] || !(sa.flags[i] & ALIVE)) continue;
      x += sa.x[i];
      z += sa.z[i];
      count++;
      members.push(i);
    }
    assert.equal(clusters.aliveCount[c], count);
    assert.equal(clusters.representedCount[c], count);
    near(clusters.centerX[c], x / count, 2e-5);
    near(clusters.centerZ[c], z / count, 2e-5);
    for (const i of members) assert.ok(Math.hypot(sa.x[i] - clusters.centerX[c], sa.z[i] - clusters.centerZ[c]) <= clusters.radiusM[c]);
    population += count;
  }
  assert.equal(population, sa.aliveCount);
});

function benchmark(t, label, environment) {
  const engine = createHordeEngine({environment});
  const state = engine.getState();
  engine.initPreset({preset: 'stress_1000', seed: 31337, focusCenter: {x: -270, z: 0, radiusM: 51}});
  engine.emitSound({id: 1, kind: 'decoy', x: 150, z: 0, radiusM: 730, durationSec: 120});
  steps(engine, 420);
  const beforeX = state.x.slice(0, state.count), beforeZ = state.z.slice(0, state.count);
  const elapsed = new Float64Array(300), metrics = {};
  for (let i = 0; i < elapsed.length; i++) {
    engine.stepFixed();
    elapsed[i] = engine.getMetrics(metrics).lastStepMs;
  }
  elapsed.sort();
  const p50 = elapsed[149], p95 = elapsed[284], max = elapsed[299];
  t.diagnostic(`${label} 1000 只 × 300 步 P50=${p50.toFixed(3)}ms P95=${p95.toFixed(3)}ms Max=${max.toFixed(3)}ms，流场建立 ${metrics.cacheBuilds} 次`);
  assert.ok(p95 < 1.5, `${label} P95 ${p95.toFixed(3)}ms 超过 1.5ms`);
  assert.equal(state.aliveCount, 1000);
  let moved = 0;
  for (let i = 0; i < state.count; i++) {
    assert.equal(state.id[i], i + 1);
    assert.ok(Number.isFinite(state.x[i]) && Number.isFinite(state.y[i]) && Number.isFinite(state.z[i]) &&
      Number.isFinite(state.speed[i]) && Number.isFinite(state.yaw[i]));
    if (Math.hypot(state.x[i] - beforeX[i], state.z[i] - beforeZ[i]) > 8) moved++;
  }
  assert.ok(moved > 750, `${label} 只有 ${moved} 只持续移动`);
  return metrics;
}

test('1000 只开阔地与密集迷宫各 300 个热态固定步，P95 < 1.5ms', t => {
  benchmark(t, '开阔地', undefined);
  const walls = [];
  for (let i = 0; i < 12; i++) {
    const x = -235 + i * 18;
    walls.push(box(`挡墙-${i}`, x, i % 2 ? 40 : -40, 0.2, 52, (i % 3 - 1) * 0.04));
    walls.push(box(`边障-${i}`, x + 5, 70 + 8 * (i % 4), 3.5, 3, 0.38));
    walls.push(box(`侧箱-${i}`, x - 4, -77 - 9 * (i % 4), 4, 4, -0.6));
  }
  const metrics = benchmark(t, '密集迷宫', {getObbsInBounds: () => walls});
  assert.ok(metrics.cacheBuilds > 4);
});

function readMapRoutes(index) {
  assert.equal(index.readUInt32LE(0), 0x49564353);
  assert.equal(index.readUInt32LE(4), 1);
  assert.equal(index.readUInt32LE(8), 3);
  assert.equal(index.readUInt32LE(12), 36);
  const offset = index.readUInt32LE(24), size = index.readUInt32LE(28);
  assert.equal(offset + size, index.length);
  return JSON.parse(inflateSync(index.subarray(offset, offset + size)));
}

test('仓内真实 SCVI、SCVC、SCVH 与 zombies-v1 索引只读适配抽样', async () => {
  const assets = new URL('../../public/assets/', import.meta.url);
  const [mapIndex, zombiesIndex] = await Promise.all([
    readFile(new URL('map-b4/spatial-index.scvi', assets)),
    readFile(new URL('zombies-v1/zombies-index.scvi', assets)),
  ]);
  const zombie = await parseZombieIndex(Uint8Array.from(zombiesIndex).buffer);
  assert.deepEqual(zombie.roles.map(role => role.id), HORDE_ROLE_TABLE.map(role => role.id));
  const routes = readMapRoutes(mapIndex);
  const archive = await open(new URL('map-b4/startup-base.scvmap', assets), 'r');
  async function readPayload(key) {
    const [archiveId, offset, length] = routes[key];
    assert.equal(archiveId, 0);
    const buffer = new ArrayBuffer(length);
    assert.equal((await archive.read(new Uint8Array(buffer), 0, length, offset)).bytesRead, length);
    return buffer;
  }
  const [collisionBuffer, heightBuffer] = await (async () => {
    try {
      return await Promise.all([readPayload('b3/physics/collisions-spatial.scvc'),
        readPayload('b1/heightfield/global-height-uint16.scvh')]);
    } finally {
      await archive.close();
    }
  })();
  const [collisionIndex, height] = await Promise.all([decodeSCVCCollisions(collisionBuffer), decodeSCVHHeightfield(heightBuffer)]);
  assert.equal(collisionIndex.totalColliders, 8441);
  assert.equal(collisionIndex.chunkM, 125);
  assert.deepEqual([height.minX, height.minZ, height.maxX, height.maxZ],
    [AIRBASE_BOUNDS.minX, AIRBASE_BOUNDS.minZ, AIRBASE_BOUNDS.maxX, AIRBASE_BOUNDS.maxZ]);
  const physics = new AutoPhysicsAndNavEngine({collisionIndex, b3Manifest: {building_prototypes: []},
    b2Manifest: {tree_prototypes: []}});
  const support = new HybridTerrainSupport(height);
  function sampleSupport(x, z, referenceY, out) {
    const sample = support.querySupport(x, z, {referenceY});
    if (sample.state !== 'ready') return false;
    out.y = sample.height;
    out.role = sample.role;
    out.normalY = sample.normalY;
    out.waterDepth = sample.waterDepth;
    return true;
  }
  let reads = 0, twins = 0, crosses = 0, records;
  const environment = {
    sampleSupport,
    getObbsInBounds(...bounds) {
      reads++;
      records = physics.getActiveOBBsInBounds(...bounds);
      const keys = new Set();
      for (const obb of records) {
        if (keys.has(obb.sourceKey)) twins++;
        keys.add(obb.sourceKey);
        const [minX, , minZ, maxX, , maxZ] = obb.aabb;
        if (Math.floor((minX - height.minX) / 125) !== Math.floor((maxX - height.minX) / 125) ||
            Math.floor((minZ - height.minZ) / 125) !== Math.floor((maxZ - height.minZ) / 125)) crosses++;
      }
      return records;
    },
  };
  const engine = createHordeEngine({environment});
  assert.equal(reads, 1);
  assert.ok(twins > 0 && crosses > 100, `多碰撞体 ${twins}，跨块 ${crosses}`);
  engine.initPreset({count: 96, seed: 60021});
  steps(engine, 90);
  const state = engine.getState();
  assert.equal(state.aliveCount, 96);
  assert.equal(sum(state.zoneAliveCounts), 96);
  assert.equal(reads, 1);
  assert.ok(engine.getMetrics({}).maxObbOverhangM > 0);
  for (let i = 0; i < state.count; i++) {
    const result = {};
    assert.ok(sampleSupport(state.x[i], state.z[i], state.y[i], result));
    assert.ok(result.normalY >= 0.65 && result.waterDepth <= 0.25 && result.role !== 4 && result.role !== 5);
    near(state.y[i], result.y, 0.0003);
    const nearby = records.filter(obb => {
      const reach = Math.hypot(obb.halfExtents[0], obb.halfExtents[2]) + 2;
      return Math.abs(state.x[i] - obb.center[0]) <= reach && Math.abs(state.z[i] - obb.center[2]) <= reach;
    });
    checkMove(state, i, nearby);
  }
});

test('盲审回归一：固定步余量通过三处统计同步，并在重新预置时归零', () => {
  const {engine, state} = makeFixture([{x: -15, z: 0}]);
  const out = {};
  const check = (result, stepsRun, alpha) => {
    assert.equal(result.stepsRun, stepsRun);
    assert.equal(result.stepSeq, state.tick);
    for (const stats of [result, engine.getMetrics(out), engine.getStats()]) {
      near(stats.alpha, alpha);
      near(stats.remainderSec, alpha * FIXED_DT);
      assert.ok(stats.alpha >= 0 && stats.alpha <= 1);
    }
  };
  check(engine.step(FIXED_DT / 4, 10), 0, 0.25);
  check(engine.step(FIXED_DT, 10 + FIXED_DT), 1, 0.25);
  check(engine.step(FIXED_DT * 9, 11), 4, 0.25);
  check(engine.step(FIXED_DT * 0.75, 12), 1, 0);
  const previous = engine.step(FIXED_DT / 2, 13);
  engine.initPreset({count: 1, seed: 21});
  check(previous, 0, 0);
});

test('盲审回归二：满池时拒收低优声源，保留现有诱饵并允许复用过期槽', () => {
  const {engine, state} = makeFixture([{x: -8, z: 0}]);
  const decoy = (id, durationSec = 8) => ({id, kind: 'decoy', x: -8, z: 5, weight: 1, durationSec});
  const engineSound = {id: 200, kind: 'engine', x: -8, z: 0, durationSec: 8};
  for (let id = 1; id <= 64; id++) assert.ok(engine.emitSound(decoy(id, id === 64 ? 0.1 : 8)));
  assert.equal(engine.emitSound(engineSound), false);
  engine.stepFixed();
  assert.equal(state.soundId[0], 1, '拒收后保留此前最早且等权的诱饵');
  assert.ok(engine.emitSound({...decoy(2), weight: 0.9}));
  steps(engine, 3);
  assert.ok(engine.emitSound(engineSound), '过期槽可复用于低优声源');
  engine.initPreset({count: 1, seed: 39, focusCenter: {x: -8, z: 0, radiusM: 1}});
  assert.ok(engine.emitSound(engineSound));
  engine.stepFixed();
  assert.equal(state.soundId[0], 200, '重新预置后清空上一轮声源');
});

test('盲审回归三：初始空地局部新增 92m 长墙，重建跨 z=0 的相邻块', () => {
  const wall = box('新增长墙', 0, 9, 0.08, 46);
  const bounds = {minX: -500, minZ: -500, maxX: 500, maxZ: 500};
  const queries = [];
  let walls = [];
  const {engine, state} = makeFixture([{x: -28, z: -14}], {
    getObbsInBounds(...bounds) {
      queries.push(bounds);
      const [minX, minZ, maxX, maxZ] = bounds;
      return walls.filter(obb => within({minX, minZ, maxX, maxZ}, obb.center[0], obb.center[2]));
    },
  }, bounds);
  engine.emitSound({id: 1, kind: 'decoy', x: 37, z: -14, radiusM: 200, durationSec: 55});
  steps(engine, 8);
  assert.equal(engine.getMetrics().maxObbOverhangM, 0);
  walls = [wall];
  engine.invalidateNavigation({x: 0, z: 9, radiusM: 1});
  assert.equal(engine.getStats().navVersion, 2);
  assert.ok(queries.at(-1)[2] - queries.at(-1)[0] < queries[0][2] - queries[0][0]);
  let crossed = false;
  for (let j = 0; j < 1250; j++) {
    engine.stepFixed();
    checkMove(state, 0, walls);
    if (!crossed && state.x[0] > 0) {
      crossed = true;
      assert.ok(state.z[0] < -37 || state.z[0] > 55);
    }
  }
  assert.ok(crossed && Math.hypot(state.x[0] - 37, state.z[0] + 14) < 0.8);
  assert.ok(engine.getStats().cacheBuilds > 0);

  // 长壁与已有高架的最大外伸相同，脏通知落在北块，南块已有流场缓存。
  const cachedWalls = [box('热缓存', -13, -14, 0.07, 6), box('已知外伸', 330, 120, 0.08, 46, 0, '高架', 8, 1)];
  const cached = makeFixture([{x: -28, z: -14}], {getObbsInBounds: (minX, minZ, maxX, maxZ) =>
    cachedWalls.filter(obb => within({minX, minZ, maxX, maxZ}, obb.center[0], obb.center[2]))}, bounds);
  cached.engine.emitSound({id: 1, kind: 'decoy', x: 37, z: -14, radiusM: 200, durationSec: 55});
  steps(cached.engine, 14);
  const previousBuilds = cached.engine.getStats().cacheBuilds;
  assert.ok(previousBuilds > 0);
  assert.equal(cached.engine.getMetrics().maxObbOverhangM, 46);
  cachedWalls.push(wall);
  cached.engine.invalidateNavigation({x: 0, z: 70, radiusM: 1});
  for (let j = 0; j < 1300; j++) {
    cached.engine.stepFixed();
    checkMove(cached.state, 0, cachedWalls);
  }
  assert.ok(Math.hypot(cached.state.x[0] - 37, cached.state.z[0] + 14) < 0.8);
  assert.ok(cached.engine.getStats().cacheBuilds > previousBuilds);
  assert.equal(cached.engine.getMetrics().maxObbOverhangM, 46);
});

test('盲审回归四：大型角色绕过薄墙，接近距墙 0.5m 的声源并进入攻击距离', () => {
  const wall = box('贴墙声源', -40, 65, 0.07, 11, 0, '靠墙');
  const {engine, state} = makeFixture([{x: -60, z: 65, role: 13}], {getObbsInBounds: () => [wall]});
  const target = {id: 2, kind: 'ground', x: -39.43, y: 0, z: 65};
  engine.emitSound({...target, id: 1, kind: 'decoy', durationSec: 45});
  let closest = Infinity;
  for (let j = 0; j < 1000; j++) {
    engine.stepFixed();
    checkMove(state, 0, [wall]);
    closest = Math.min(closest, Math.hypot(state.x[0] - target.x, state.z[0] - target.z));
  }
  assert.ok(closest < 2.75 && state.x[0] > -40, `最短目标距离 ${closest}`);
  assert.equal(engine.getStats().unreachableCount, 0);
  engine.setTargets([target]);
  steps(engine, 6);
  assert.equal(state.state[0], CHASE);
  assert.equal(state.clipCode[0], HORDE_CLIPS.ATTACK);
});

test('盲审回归五：预填充状态在首个固定步前即可读取有效簇', () => {
  const {engine, state, clusters} = makeFixture([{x: -12, z: 4}, {x: -13, z: 5}, {x: 27, z: -20}]);
  assert.equal(state.tick, 0);
  assert.strictEqual(engine.getClusters(), clusters);
  assert.equal(sum(clusters.aliveCount.subarray(0, clusters.clusterCount)), state.aliveCount);
  for (let i = 0; i < clusters.clusterCount; i++) {
    const members = [...state.id.subarray(0, state.count)].map((_, slot) => slot).filter(slot => state.clusterId[slot] === clusters.id[i]);
    assert.equal(clusters.aliveCount[i], members.length);
    near(clusters.centerX[i], sum(members.map(slot => state.x[slot])) / members.length);
    near(clusters.centerZ[i], sum(members.map(slot => state.z[slot])) / members.length);
  }
});

test('盲审回归六：销毁清零余量、取消订阅并拒绝所有推进和写入口', () => {
  let unsubscribe = 0, queries = 0, dirty;
  const {engine, state, clusters} = makeFixture([{x: -16, z: -1}], {
    getObbsInBounds() {
      queries++;
      return [box('障碍', 3, 4, 1, 1)];
    },
    subscribeNavigationDirty(listener) {
      dirty = listener;
      return () => { unsubscribe++; };
    },
  });
  const frame = engine.step(FIXED_DT * 1.5, 20);
  const snapshot = readHordeSnapshot(state, createHordeSnapshotBuffer());
  const nav = engine.getStats().navVersion;
  const clusterCount = clusters.clusterCount;
  engine.dispose();
  assert.equal(engine.initPreset({count: 1}), undefined);
  assert.equal(engine.initPreset(null), undefined);
  assert.equal(engine.spawnPreset({count: 0}), undefined);
  assert.equal(engine.setTargets([{id: 3, x: -12, z: 1}]), undefined);
  const event = {id: 10, kind: 'decoy', x: 0, z: 1};
  assert.equal(engine.emitSound(event), false);
  assert.equal(engine.pushSoundEvent(event), false);
  assert.equal(engine.stepFixed(), undefined);
  assert.strictEqual(engine.step(FIXED_DT * 10, 30), frame);
  for (const stats of [frame, engine.getMetrics(), engine.getStats()]) {
    assert.equal(stats.alpha, 0);
    assert.equal(stats.remainderSec, 0);
    assert.equal(stats.stepSeq, snapshot.tick);
  }
  assert.equal(frame.stepsRun, 0);
  engine.invalidateNavigation(null);
  dirty({x: 3, z: 4, radiusM: 5});
  engine.dispose();
  assert.equal(queries, 1);
  assert.equal(unsubscribe, 1);
  assert.equal(engine.getStats().navVersion, nav);
  assert.deepEqual(readHordeSnapshot(state, createHordeSnapshotBuffer()), snapshot);
  assert.equal(clusters.clusterCount, clusterCount);
});

test('攻防基底和默认固定步参数冻结，尸体寿命精确为 349 步', () => {
  for (const key of ['zombieMeleeDpsScale', 'splashRadiusScale', 'combatTimeScale',
    'remainsCapacityScale', 'trackedCrushSpeedScale', 'closeCombatRangeScale']) {
    assert.equal(GLOBAL_BALANCE_SCALES[key], 1);
  }
  for (const base of [GLOBAL_BALANCE_SCALES, HORDE_MELEE_BASE_STATS, VEHICLE_DAMAGE_STATE_BASE,
    COMBAT_REMAINS_BASE, TRACKED_CRUSH_BASE, TRACKED_CRUSH_BASE.eligibleSlugs, WEAPON_BLAST_BASE_BY_ID,
    ...Object.values(WEAPON_BLAST_BASE_BY_ID)]) assert.ok(Object.isFrozen(base));
  assert.equal(GLOBAL_BALANCE_SCALES.specVersion, 'ba-source-ssot-v1');
  assert.deepEqual(deriveZombieTargetStats(), {zombieHp: 1.5, staticTargetHp: 18});
  const rules = deriveHordeCombatRules();
  assert.equal(rules.fixedDt, FIXED_DT);
  assert.deepEqual(rules.melee, {dps: 0.1, cooldownSec: 0.6, cooldownTicks: 18, reachM: 1.25, maxHeightDeltaM: 1.2});
  assert.deepEqual(rules.damageState, {smokeRatio: 0.55, fireRatio: 0.25});
  assert.deepEqual(rules.corpses, {maxCorpses: 192, ttlSec: 349 / 30, ttlTicks: 349, fadeSec: 1.2, fadeTicks: 36});
  assert.deepEqual(rules.wrecks, {maxWrecks: 32, ttlSec: 18, ttlTicks: 540, fadeSec: 1.5, fadeTicks: 45});
  assert.deepEqual(rules.crush, {minSpeedMps: 3, maxHeightDeltaM: 0.75, cooldownSec: 0.25,
    cooldownTicks: 8, killHpMultiplier: 1, selfDamageHp: 0, eligibleSlugs: ['US_M1A2']});
  assert.equal(rules.hitFlashSec, 0.18);
  assert.equal(rules.hitFlashTicks, 6);
  assert.equal(rules.hitFlashDecayPerSec, 1 / 0.18);
  for (const part of [rules, rules.melee, rules.damageState, rules.corpses, rules.wrecks, rules.crush,
    deriveZombieTargetStats()]) assert.ok(Object.isFrozen(part));
});

test('攻防倍率独立作用一次，容量和时间保留显式零值', () => {
  const scales = {hpScale: 2, zombieMeleeDpsScale: 3, combatTimeScale: 2, remainsCapacityScale: 0.5,
    trackedCrushSpeedScale: 4, closeCombatRangeScale: 2, splashRadiusScale: 3};
  assert.deepEqual(deriveZombieTargetStats(scales), {zombieHp: 3, staticTargetHp: 36});
  const rules = deriveHordeCombatRules(FIXED_DT, 1000, 12, scales);
  assert.deepEqual(rules.melee, {dps: 0.1 * 3, cooldownSec: 1.2, cooldownTicks: 36,
    reachM: 2.5, maxHeightDeltaM: 2.4});
  assert.deepEqual(rules.corpses, {maxCorpses: 96, ttlSec: 698 / 30, ttlTicks: 698, fadeSec: 2.4, fadeTicks: 72});
  assert.deepEqual(rules.wrecks, {maxWrecks: 12, ttlSec: 36, ttlTicks: 1080, fadeSec: 3, fadeTicks: 90});
  assert.deepEqual(rules.crush, {minSpeedMps: 12, maxHeightDeltaM: 1.5, cooldownSec: 0.5,
    cooldownTicks: 15, killHpMultiplier: 1, selfDamageHp: 0, eligibleSlugs: ['US_M1A2']});
  assert.equal(rules.hitFlashSec, 0.36);
  assert.equal(rules.hitFlashTicks, 11);
  assert.equal(rules.hitFlashDecayPerSec, 1 / 0.36);
  const blast = deriveWeaponStatsFromSourceRef({id: 'm256_he'}, {}, scales);
  assert.deepEqual([blast.splashInnerM, blast.splashOuterM], [9, 27]);
  const zero = deriveHordeCombatRules(FIXED_DT, 100, 60, {zombieMeleeDpsScale: 0, combatTimeScale: 0,
    remainsCapacityScale: 0, trackedCrushSpeedScale: 0, closeCombatRangeScale: 0});
  assert.deepEqual(zero.melee, {dps: 0, cooldownSec: 0, cooldownTicks: 1, reachM: 0, maxHeightDeltaM: 0});
  assert.deepEqual(zero.corpses, {maxCorpses: 0, ttlSec: 0, ttlTicks: 1, fadeSec: 0, fadeTicks: 1});
  assert.equal(zero.wrecks.maxWrecks, 0);
  assert.equal(zero.crush.minSpeedMps, 0);
  assert.equal(zero.crush.maxHeightDeltaM, 0);
  assert.equal(zero.crush.cooldownTicks, 1);
  assert.equal(zero.hitFlashSec, 0);
  assert.equal(zero.hitFlashTicks, 1);
  assert.equal(zero.hitFlashDecayPerSec, 1 / FIXED_DT);
  const empty = deriveHordeCombatRules(FIXED_DT, 0, 0);
  assert.equal(empty.corpses.maxCorpses, 0);
  assert.equal(empty.wrecks.maxWrecks, 0);
});

test('载具血量依原值、精校、原型回退，空军保留正血量并排除履带碾压', () => {
  const tank = {slug: 'US_M1A2', role: 'ground', archetype: 'recon'};
  assert.deepEqual(deriveVehicleCombatStats({hp: 12.345}, tank, {hpScale: 2}), {
    maxHp: 24.69, smokeHp: 13.58, fireHp: 6.173, opticsM: 1400, usesFuelConstraint: false, canTrackedCrush: true,
  });
  assert.equal(deriveVehicleCombatStats({hp: 0}, tank).maxHp, 20, '型号优先于原型');
  assert.equal(deriveVehicleCombatStats({hp: NaN}, {archetype: 'recon'}).maxHp, 10);
  assert.equal(deriveVehicleCombatStats({}, {slug: 'US_M1151'}).canTrackedCrush, false);
  assert.equal(deriveVehicleCombatStats({}, {...tank, role: 'helicopter'}).canTrackedCrush, false);
  assert.equal(deriveVehicleCombatStats({}, {...tank, role: 'fixed_wing'}).canTrackedCrush, false);
  assert.deepEqual(deriveVehicleCombatStats({}, {slug: 'US_A10'}), {
    maxHp: 30, smokeHp: 16.5, fireHp: 7.5, opticsM: 2500, usesFuelConstraint: true, canTrackedCrush: false,
  });
  for (const meta of [{role: 'fixed_wing'}, {role: 'uav'}, {archetype: 'fixed_wing_uav'}, {iconKind: 'fighter'}]) {
    const vehicle = deriveVehicleCombatStats({hp: -10}, meta, {hpScale: 0});
    assert.ok(vehicle.usesFuelConstraint && vehicle.maxHp > 0 && !vehicle.canTrackedCrush);
  }
});

test('A-10C 与地面武器溅射统一，弹速及显式零值保持，GAU-8 脉冲拆分守恒', () => {
  const expectedWeapons = [
    ['gau8_30mm', 2.25, 2.2, 5.5], ['hydra70_rocket', 7.5, 3, 8.5],
    ['agm65_maverick', 22, 6, 18], ['gbu31_jdam', 56, 12, 32],
    ['m256_he', 12, 3, 9], ['ifv_ac', 2.2, 2, 5], ['heli_chain', 2.4, 2.5, 6], ['m240', 1.5, 0, 0],
  ];
  const fields = w => [w.damage, w.splashInnerM, w.splashOuterM];
  for (const [weaponId, ...expected] of expectedWeapons) {
    const derived = deriveWeaponStatsFromSourceRef({id: 'unknown'}, {weaponId});
    assert.deepEqual(fields(derived), expected);
    assert.equal(derived.edgeMultiplier, weaponId === 'm240' ? 0 : 0.25);
    assert.equal(derived.canBlastThroughWalls, weaponId !== 'm240');
  }
  const expectedA10 = expectedWeapons.slice(0, 4).map(([, ...values]) => values);
  assert.deepEqual(createA10WeaponsSpec().filter(weapon => weapon.canTargetGround).map(fields), expectedA10);
  assert.deepEqual(deriveVehicleDetailSpec({slug: 'US_A10', role: 'fixed_wing'}, {mode: 'armory'}).weapons.map(fields), expectedA10);
  const weapon = deriveWeaponStatsFromSourceRef({
    id: 'gau8_30mm', damage: 0, groundRangeM: 0, projectileSpeedMps: 0, splashInnerM: 0, edgeMultiplier: 0,
  }, {weaponId: 'gbu31_jdam', minRangeM: 0, projectileSpeedMps: 150, splashOuterM: 0, canBlastThroughWalls: false},
  {damageScale: 2, splashRadiusScale: 3, projectileSpeedScale: 4, weaponRangeScale: 2});
  for (const key of ['damage', 'minRangeM', 'maxRangeM', 'projectileSpeedMps', 'splashInnerM', 'splashOuterM', 'edgeMultiplier']) {
    assert.equal(weapon[key], 0);
  }
  assert.equal(weapon.canBlastThroughWalls, false);
  const scaled = deriveWeaponStatsFromSourceRef({id: 'gau8_30mm', groundRangeM: 800, minRangeM: 100},
    {weaponId: 'gbu31_jdam', projectileSpeedMps: 125}, {damageScale: 2, weaponRangeScale: 2, projectileSpeedScale: 3});
  assert.deepEqual(fields(scaled), [4.5, 2.2, 5.5]);
  assert.deepEqual([scaled.maxRangeM, scaled.minRangeM, scaled.projectileSpeedMps], [1600, 200, 375]);
  assert.equal(deriveWeaponStatsFromSourceRef({id: 'unknown'}, {projectileSpeedMps: 0}).projectileSpeedMps, 0);
  assert.deepEqual(fields(deriveWeaponStatsFromSourceRef({id: 'unknown'})), [0, 0, 0]);
  const clamped = deriveWeaponStatsFromSourceRef({}, {splashInnerM: 3, splashOuterM: -1, edgeMultiplier: 8});
  assert.deepEqual([clamped.splashInnerM, clamped.splashOuterM, clamped.edgeMultiplier], [3, 3, 1]);
  assert.deepEqual(fields(deriveWeaponStatsFromSourceRef({id: 'gau8_30mm'}, {}, {damageScale: 0, splashRadiusScale: 0})), [0, 0, 0]);
  assert.equal(deriveGau8BurstPulseDamage(2.25, 0), 2.25);
  assert.equal(deriveGau8BurstPulseDamage(2.25, 10, {damageScale: 0}), 0);
  const damage = deriveGau8BurstPulseDamage(2.25, 15, {damageScale: 2});
  assert.equal(damage, 33.75);
  const impacts = new Float64Array(13).fill(-1);
  for (const count of [1, 2, 7, 11]) {
    assert.strictEqual(splitDamageAcrossImpacts(damage, count, impacts), impacts);
    assert.equal(sum(impacts.subarray(0, count)), damage);
    assert.equal(impacts[count], -1);
  }
});

test('步前击杀剔除跨桶邻居的缓存排斥，并跳过死亡槽的近战接触', () => {
  const survivor = {x: -8, z: -0.1};
  const subject = makeFixture([survivor, {x: -7.6, z: 0.12}]);
  const control = makeFixture([survivor]);
  const target = [{combatUnitId: 810, x: -4, y: 0, z: -0.1}];
  for (const {engine} of [subject, control]) {
    engine.submitTargets(target);
    steps(engine, 4);
  }
  assert.notEqual(subject.state.z[0], control.state.z[0], '第 4 步已形成邻居避让');
  for (const {state} of [subject, control]) {
    state.x[0] = -8;
    state.z[0] = -0.1;
  }
  subject.state.x[1] = -7.6;
  subject.state.z[1] = 0.12;
  assert.ok(Math.hypot(subject.state.x[1] + 6.25, subject.state.z[1] + 0.1) < 1.25 + HORDE_ROLE_TABLE[0].radiusM);
  target[0].x = -6.25;
  let contacts = -1;
  subject.engine.setCombatHooks({
    beforeStep(ctx) {
      assert.equal(ctx.tick, 5);
      assert.equal(ctx.meleeCount, 0);
      ctx.state.hp[1] = 0;
      subject.engine.submitTargets(target);
    },
    afterStep(ctx) { contacts = ctx.meleeCount; },
  });
  control.engine.submitTargets(target);
  control.engine.stepFixed();
  subject.engine.stepFixed();
  assert.equal(contacts, 0);
  assert.equal(subject.state.state[1], DEAD);
  assert.deepEqual([subject.state.x[0], subject.state.z[0]], [control.state.x[0], control.state.z[0]]);
  assert.equal(subject.state.aliveCount, 1);
  assert.equal(subject.state.dyingCount, 1);
});

test('旋转 8m 车体最近点支持同一步更新，接触 ID 稳定且每只尸群个体只登记一次', () => {
  const {engine, state} = makeFixture([{x: -9, z: 0}]);
  const target = {id: '旧显示标识', combatUnitId: 2147483647, x: -4, y: 0, z: 0,
    halfWidthM: 1, halfLengthM: 4, yaw: 0, role: 'ground'};
  const frame = [target];
  const contacts = [];
  let stepCtx, slots, ids;
  engine.setCombatHooks({
    beforeStep(ctx) {
      assert.equal(ctx.meleeCount, 0);
      assert.equal(ctx.fixedDt, FIXED_DT);
      assert.equal(ctx.simTimeSec, ctx.tick * FIXED_DT);
      if (ctx.tick === 2) {
        target.id = '已变更显示标识';
        target.yaw = Math.PI / 2;
        engine.submitTargets(frame);
      }
    },
    afterStep(ctx) {
      stepCtx ??= ctx;
      slots ??= ctx.meleeSlots;
      ids ??= ctx.meleeUnitIds;
      assert.strictEqual(ctx, stepCtx);
      assert.strictEqual(ctx.meleeSlots, slots);
      assert.strictEqual(ctx.meleeUnitIds, ids);
      assert.ok(slots instanceof Int32Array && ids instanceof Int32Array && slots.length === state.capacity);
      contacts.push([...ctx.meleeUnitIds.subarray(0, ctx.meleeCount)]);
      if (ctx.meleeCount) assert.equal(slots[0], 0);
    },
  });
  engine.submitTargets(frame);
  engine.stepFixed();
  assert.equal(state.state[0], CHASE);
  assert.equal(state.targetId[0], target.combatUnitId);
  assert.ok(state.nextSenseTick[0] > 2);
  steps(engine, 2);
  assert.deepEqual(contacts, [[], [target.combatUnitId], [target.combatUnitId]]);
  assert.equal(state.clipCode[0], HORDE_CLIPS.ATTACK);
  near(state.targetX[0], -8);
  near(state.targetZ[0], 0);
});

test('车体近战拒绝隔墙、超高、空军、撤离或死亡目标，并遵守显式零距离和零高差', () => {
  const target = {id: 51, x: -4, y: 0, z: 0, halfWidthM: 1, halfLengthM: 4, yaw: Math.PI / 2};
  for (const [description, exclusions, environment, hooks] of [
    ['隔墙', {}, {getObbsInBounds: () => [box('薄墙', -8.55, 0, 0.06, 3)]}],
    ['高差超限', {y: 1.21}],
    ['燃油制', {usesFuelConstraint: true}],
    ['角色是固定翼', {role: 'fixed_wing', kind: 'ground'}],
    ['类别是旋翼', {role: 'ground', kind: 'helicopter'}],
    ['撤离', {status: 'evacuating'}],
    ['死亡', {alive: false}],
    ['零触及距离', {}, undefined, {meleeReachM: 0}],
    ['零容许高差', {y: 0.05}, undefined, {meleeMaxHeightDeltaM: 0}],
  ]) {
    const {engine} = makeFixture([{x: -9, z: 0}], environment);
    let measured = false;
    engine.setCombatHooks({...hooks, afterStep(ctx) {
      measured = true;
      assert.equal(ctx.meleeCount, 0, description);
    }});
    engine.submitTargets([{...target, ...exclusions}]);
    engine.stepFixed();
    assert.ok(measured, description);
  }
  const {engine, state} = makeFixture([{x: -9, z: 0}]);
  const frame = {count: 1, id: [51], combatUnitId: [52], x: [-4], y: [0], z: [0],
    halfWidthM: [1], halfLengthM: [4], yaw: [Math.PI / 2], alive: [1]};
  const counts = [];
  engine.setCombatHooks({afterStep(ctx) { counts.push(ctx.meleeCount); }});
  engine.submitTargets(frame);
  engine.stepFixed();
  assert.equal(state.targetId[0], 52);
  frame.alive[0] = 0;
  engine.submitTargets(frame);
  engine.stepFixed();
  assert.equal(state.state[0], SEARCH);
  assert.deepEqual(counts, [1, 0]);
});

test('正数尸体期限与外部管理均保留尸体，直接写零血量仍在第 349 步回收', () => {
  const ttl = deriveHordeCombatRules().corpses.ttlTicks;
  const {engine, state} = makeFixture([{x: -9, z: 0}, {x: 10, z: 0}]);
  state.hp[0] = state.hp[1] = 0;
  state.stateUntilTick[1] = 2;
  engine.stepFixed();
  steps(engine, ttl - 1);
  assert.equal(state.dyingCount, 2);
  engine.stepFixed();
  assert.equal(state.flags[0] & (DYING | ACTIVE), 0);
  assert.equal(state.flags[1] & (DYING | ACTIVE), DYING | ACTIVE);
  assert.equal(state.stateUntilTick[1], 2);
  assert.equal(state.dyingCount, 1);
  assert.deepEqual(state.zoneDeadCounts, state.zoneInitialCounts);

  const external = makeFixture([{x: 5, z: 0}]);
  let countAfterClear = -1;
  external.engine.setCombatHooks({
    externalRemainsManaged: true,
    beforeStep({state, tick}) {
      if (tick !== 1) return;
      state.hp[0] = 0;
      state.zoneDeadCounts[state.zoneId[0]]++;
    },
    afterStep({state, tick}) {
      if (tick !== ttl + 3) return;
      countAfterClear = state.dyingCount;
      state.flags[0] &= ~(DYING | ACTIVE);
    },
  });
  steps(external.engine, ttl + 2);
  assert.equal(external.state.stateUntilTick[0], 0);
  assert.equal(external.state.dyingCount, 1);
  external.engine.stepFixed();
  assert.equal(countAfterClear, 1);
  assert.equal(external.state.dyingCount, 0);
  assert.deepEqual(external.state.zoneDeadCounts, external.state.zoneInitialCounts);
});

test('四次单步与批步等价，步后死亡立即同步区计数与簇，重置和销毁通知正确', () => {
  function run(batched) {
    const points = [{x: -8, z: 0}, {x: 5, z: 0}, {x: 70, z: 0}];
    const {engine, state, clusters} = makeFixture(points);
    const targets = points.map(({x, z}, i) => ({id: 100 + i, combatUnitId: 300 + i, x: x + 1, z}));
    let resets = 0;
    const timeline = [];
    engine.setCombatHooks({
      externalRemainsManaged: true,
      beforeStep(ctx) {
        engine.submitTargets(targets);
        assert.equal(sum(clusters.aliveCount.subarray(0, clusters.clusterCount)), state.aliveCount);
        timeline.push(['前', ctx.tick, ctx.state.aliveCount]);
      },
      afterStep(ctx) {
        timeline.push(['后', ctx.tick, ...ctx.meleeSlots.subarray(0, ctx.meleeCount)]);
        if (ctx.tick === 2 || ctx.tick === 3) {
          const slot = ctx.tick - 2;
          state.hp[slot] = 0;
          state.zoneDeadCounts[state.zoneId[slot]]++;
        }
      },
      onReset(ctx) {
        resets++;
        assert.strictEqual(ctx.state, state);
        assert.equal(ctx.tick, 0);
        assert.equal(state.hp[0], 1.5);
        assert.equal(state.maxHp[0], 1.5);
        assert.equal(sum(state.zoneAliveCounts), state.count);
      },
    });
    if (batched) assert.equal(engine.step(4 * FIXED_DT).stepsRun, 4);
    else steps(engine, 4);
    assert.equal(state.aliveCount, 1);
    assert.equal(state.dyingCount, 2);
    assert.equal(state.aliveCount, sum(state.zoneAliveCounts));
    assert.equal(sum(clusters.aliveCount.subarray(0, clusters.clusterCount)), state.aliveCount);
    state.zoneInitialCounts.forEach((initial, zone) => {
      assert.equal(initial, state.zoneAliveCounts[zone] + state.zoneDeadCounts[zone]);
    });
    assert.deepEqual(timeline.filter(([phase]) => phase === '前').map(event => event[2]), [3, 3, 2, 1]);
    const output = {timeline, state: readHordeSnapshot(state, createHordeSnapshotBuffer()), clusters: structuredClone(clusters)};
    engine.spawnPreset({count: 1, seed: 100});
    engine.reset({count: 2, seed: 101});
    engine.setCombatHooks(null);
    engine.reset({count: 1});
    assert.equal(resets, 2);
    engine.dispose();
    engine.setCombatHooks({onReset() { assert.fail('已销毁的引擎注册了钩子'); }});
    assert.equal(engine.reset({count: 0}), undefined);
    assert.equal(engine.submitTargets(targets), undefined);
    return output;
  }
  assert.deepEqual(run(true), run(false));
});

test('默认刷新池仅产出 7 款纯写实普通人形丧尸（Walker 约 70% / Runner 约 30%），0 巨型怪与特感', () => {
  const engine = createHordeEngine();
  const state = engine.getState();
  engine.initPreset({preset: 'stress_1000', seed: 20261129});
  assert.equal(state.count, 1000);
  let walkerCount = 0;
  let runnerCount = 0;
  for (let i = 0; i < state.count; i++) {
    const r = state.roleIdx[i];
    assert.ok(r >= 0 && r <= 6, `默认刷新仅允许普通人形 roleIdx 0..6，但出现 roleIdx=${r}`);
    const role = HORDE_ROLE_TABLE[r];
    assert.equal(role.restScale, 1, `默认刷新不得出现放大巨型怪: ${role.id}`);
    if (role.family === 'walker') walkerCount++;
    else if (role.family === 'runner') runnerCount++;
    else assert.fail(`默认刷新出现非 Walker/Runner 家族: ${role.family}`);
  }
  assert.ok(walkerCount >= 640 && walkerCount <= 760, `Walker 应约占 70%，实测 ${walkerCount}/1000`);
  assert.ok(runnerCount >= 240 && runnerCount <= 360, `Runner 应约占 30%，实测 ${runnerCount}/1000`);
  engine.dispose();
});

test('SCAV-46: 默认静止聚堆待机（rest_cluster）不乱跑、3000 扩容聚堆守恒且单步高效', () => {
  const engine = createHordeEngine();
  const state = engine.getState();
  assert.equal(engine.getIdleBehavior(), 'rest_cluster');
  engine.initPreset({preset: 'stress_3000', seed: 4601});
  assert.equal(state.count, 3000);
  assert.equal(state.aliveCount, 3000);
  const initX = state.x.slice(0, 3000);
  const initZ = state.z.slice(0, 3000);
  steps(engine, 120); // 4 秒无刺激静默期
  let movedCount = 0;
  let idleClipCount = 0;
  for (let i = 0; i < 3000; i++) {
    const dist = Math.hypot(state.x[i] - initX[i], state.z[i] - initZ[i]);
    if (dist > 0.25) movedCount++;
    if (state.clipCode[i] === HORDE_CLIPS.IDLE) idleClipCount++;
  }
  assert.equal(movedCount, 0, `4 秒无刺激静默期内应保持静止待机，实测移动 ${movedCount} 只`);
  assert.equal(idleClipCount, 3000, `静默期全员应保持 IDLE 站姿，实测 ${idleClipCount}/3000`);
  assert.ok(engine.getStats().lastStepMs < 12, `3000 只静止步进耗时应极低，实测 ${engine.getStats().lastStepMs}ms`);
  engine.dispose();
});

test('SCAV-46: 12m 同伴连锁唤醒（Chain Wake）波纹传导与静止/游荡模式热切换', () => {
  // 排成一列每隔 8m 站一只，目标放于 0m 处仅前 3 只直接可见（视野 30m），验证后续同伴沿 12m 连锁苏醒
  const pts = [];
  for (let k = 0; k < 7; k++) pts.push({x: 10 + k * 8, z: 0});
  const {engine, state} = makeFixture(pts, {});
  engine.setTargets([{id: 101, x: 0, y: 0, z: 0, kind: 'ground', alive: true}]);
  steps(engine, 60); // 2 秒内波纹逐级传导
  let wokeCount = 0;
  for (let i = 0; i < pts.length; i++) {
    if (state.state[i] === CHASE || state.state[i] === INVESTIGATE_SOUND) wokeCount++;
  }
  assert.ok(wokeCount >= 5, `12m 连锁唤醒应将视野外相邻同伴逐级拍醒，实测唤醒 ${wokeCount}/7`);

  // 验证 rest_cluster <-> wander 模式热切换
  assert.equal(engine.setIdleBehavior('wander'), 'wander');
  assert.equal(engine.getIdleBehavior(), 'wander');
  assert.equal(engine.setIdleBehavior('rest_cluster'), 'rest_cluster');
  engine.dispose();
});

test('SCAV-46 防重叠：800／1500 高密聚堆出生无严重互穿重叠（< 0.50m 实体对数为 0）', () => {
  const engine = createHordeEngine();
  const state = engine.getState();
  for (const count of [800, 1500]) {
    engine.initPreset({preset: 'airbase_default', count, seed: 4610 + count, focusCenter: {x: 0, z: 85, radiusM: 95}});
    let severePairs = 0;
    for (let i = 0; i < state.count; i++) {
      const xi = state.x[i], zi = state.z[i];
      for (let j = i + 1; j < state.count; j++) {
        const dx = xi - state.x[j], dz = zi - state.z[j];
        if (dx * dx + dz * dz < 0.50 * 0.50) severePairs++;
      }
    }
    assert.equal(severePairs, 0, `${count} 只高密聚堆出生阶段不应存在 <0.50m 严重重叠对，实测 ${severePairs} 对`);
  }
  engine.dispose();
});

test('SCAV-46 防重叠：200 只同时冲向同一炮击声源 6 秒不叠成肉球且不成细长直线、全程零穿墙', () => {
  const walls = [
    box('侧翼矮墙A', -8, 12, 8, 0.4),
    box('侧翼矮墙B', 10, -10, 0.4, 8),
  ];
  const getObbsInBounds = (minX, minZ, maxX, maxZ) => walls.filter(obb =>
    obb.center[0] >= minX - 10 && obb.center[0] <= maxX + 10 &&
    obb.center[2] >= minZ - 10 && obb.center[2] <= maxZ + 10);
  const pts = [];
  // 在声源四周 10~28m 环带布设 200 只普通人形丧尸
  for (let i = 0; i < 200; i++) {
    const ang = i * 2.399963229728653;
    const rad = 10 + ((i % 20) * 0.9);
    const px = Math.cos(ang) * rad;
    const pz = Math.sin(ang) * rad;
    if (Math.abs(px + 8) < 9 && Math.abs(pz - 12) < 1.2) {
      pts.push({x: px, z: pz + 3.0, role: i % 7});
    } else if (Math.abs(px - 10) < 1.2 && Math.abs(pz + 10) < 9) {
      pts.push({x: px + 3.0, z: pz, role: i % 7});
    } else {
      pts.push({x: px, z: pz, role: i % 7});
    }
  }
  const {engine, state} = makeFixture(pts, {getObbsInBounds});
  assert.ok(engine.emitSound({id: 9001, kind: 'explosion', x: 0, z: 0, radiusM: 120, durationSec: 12}));
  for (let s = 0; s < 180; s++) {
    engine.stepFixed();
    for (let i = 0; i < state.count; i++) checkMove(state, i, walls);
  }
  let severeOverlapped = 0;
  let coreCrowded = 0;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < state.count; i++) {
    const xi = state.x[i], zi = state.z[i];
    if (xi < minX) minX = xi;
    if (xi > maxX) maxX = xi;
    if (zi < minZ) minZ = zi;
    if (zi > maxZ) maxZ = zi;
    if (xi * xi + zi * zi <= 1.2 * 1.2) coreCrowded++;
    let nearestSq = Infinity;
    for (let j = 0; j < state.count; j++) {
      if (i === j) continue;
      const dx = xi - state.x[j], dz = zi - state.z[j];
      const d2 = dx * dx + dz * dz;
      if (d2 < nearestSq) nearestSq = d2;
    }
    if (nearestSq < 0.48 * 0.48) severeOverlapped++;
  }
  const severeRatio = severeOverlapped / state.count;
  assert.ok(severeRatio < 0.03, `200 只同源冲锋 6 秒严重重叠(<0.48m)占比应 <3%，实测 ${(severeRatio * 100).toFixed(2)}% (${severeOverlapped}/200)`);
  assert.ok(coreCrowded <= 12, `声源中心 1.2m 半径内不得叠成肉球（应 <=12 只），实测 ${coreCrowded} 只`);
  assert.ok((maxX - minX) >= 4.0 && (maxZ - minZ) >= 4.0,
    `围拢阵型应自然铺开为面阵而非细长直线：spanX=${(maxX - minX).toFixed(2)}m, spanZ=${(maxZ - minZ).toFixed(2)}m`);
  engine.dispose();
});

test('SCAV-46 防抽搐：载具围攻爆毁并触发爆炸声源后，残骸旁尸群零甩头、零高频动作抽搐且迅速静稳', () => {
  const pts = [];
  for (let i = 0; i < 160; i++) {
    const ang = i * 2.399963229728653;
    const rad = 4.8 + ((i % 16) * 0.95);
    pts.push({x: Math.cos(ang) * rad, z: Math.sin(ang) * rad, role: i % 7});
  }
  const {engine, state} = makeFixture(pts, {});
  // 1) 160 只先围攻位于 (0, 0) 的重甲坦克 3 秒
  engine.setTargets([{id: 501, x: 0, y: 0, z: 0, halfWidthM: 1.9, halfLengthM: 4.0, kind: 'ground', alive: true}]);
  steps(engine, 90);
  // 2) 模拟载具爆毁：目标立即移除 + 残骸坐标触发高优爆炸声源
  engine.setTargets([]);
  assert.ok(engine.emitSound({id: 9501, kind: 'explosion', x: 0, z: 0, radiusM: 340, durationSec: 12}));
  // 爆毁后 1.5 秒过渡期
  steps(engine, 45);
  // 3) 接下来 4.5 秒（135 步）逐帧监控全部 160 只的甩头、动作切换频次与原地往复抽搐
  const prevYaw = state.yaw.slice(0, state.count);
  const prevClip = state.clipCode.slice(0, state.count);
  const clipSwitches = new Uint16Array(state.count);
  let yawSnapCount = 0;
  let lateJitterStepSum = 0;
  let lateSampleCount = 0;
  for (let s = 0; s < 135; s++) {
    engine.stepFixed();
    for (let i = 0; i < state.count; i++) {
      const dy = Math.abs(Math.atan2(Math.sin(state.yaw[i] - prevYaw[i]), Math.cos(state.yaw[i] - prevYaw[i])));
      if (dy > 0.5) yawSnapCount++;
      prevYaw[i] = state.yaw[i];
      if (state.clipCode[i] !== prevClip[i]) {
        clipSwitches[i]++;
        prevClip[i] = state.clipCode[i];
      }
      // 爆毁后 3.0~6.0 秒窗口内检查残骸 15m 内实体是否仍来回微颤
      if (s >= 45 && state.x[i] * state.x[i] + state.z[i] * state.z[i] <= 225) {
        lateJitterStepSum += Math.hypot(state.x[i] - state.prevX[i], state.z[i] - state.prevZ[i]);
        lateSampleCount++;
      }
    }
  }
  let twitchyUnits = 0;
  let totalSwitches = 0;
  for (let i = 0; i < state.count; i++) {
    totalSwitches += clipSwitches[i];
    if (clipSwitches[i] > 3) twitchyUnits++;
  }
  const avgLateStepM = lateSampleCount > 0 ? lateJitterStepSum / lateSampleCount : 0;
  assert.equal(yawSnapCount, 0, `残骸旁尸群不应出现 >0.5rad 单帧甩头抽搐，实测 ${yawSnapCount} 次`);
  assert.equal(twitchyUnits, 0, `4.5 秒内高频切剪辑(>3次)抽搐个体数应为 0，实测 ${twitchyUnits}/160`);
  assert.ok(totalSwitches / state.count < 0.8, `平均动作切换次数应 <0.8，实测 ${(totalSwitches / state.count).toFixed(2)}`);
  assert.ok(avgLateStepM < 0.015, `残骸旁 3~6 秒应平稳停靠，平均单步位移应 <0.015m，实测 ${avgLateStepM.toFixed(4)}m`);
  engine.dispose();
});

test('SCAV-49 5000 密潮扩容：出生零重度重叠、混合密度场与三级 simStride 分频、30Hz 冲锋 P95 < 4.5ms 且零穿墙', () => {
  const obbs = [
    {id: 'hangar_a', center: {x: 0, y: 0, z: 85}, halfExtents: {x: 18, y: 6, z: 10}, axisX: {x: 1, z: 0}, axisZ: {x: 0, z: 1}},
    {id: 'hangar_b', center: {x: -45, y: 0, z: 120}, halfExtents: {x: 14, y: 6, z: 12}, axisX: {x: 1, z: 0}, axisZ: {x: 0, z: 1}},
  ];
  const cfg = validateHordeConfig({capacity: 8192, population: 5000});
  const state = createHordeState(cfg);
  const clusters = createHordeClusterBuffer();
  const engine = createHordeEngine({
    state,
    clusters,
    config: cfg,
    environment: {
      heightAt: () => 10,
      getObbsInBounds: () => obbs,
    },
  });
  const res = engine.initPreset({
    preset: 'stress_5000',
    count: 5000,
    focusCenter: {x: 0, z: 85, radiusM: 125},
    seed: 0x500049,
  });
  assert.equal(res.count, 5000);
  assert.equal(state.aliveCount, 5000);

  // 触发声源让大群从四周涌向跑道焦点，验证混合流体密度场 + 三级 simStride + 零穿墙 + 性能
  engine.emitSound({id: 'tide-decoy-5000', kind: 'decoy', x: 32, z: 85, radiusM: 360});
  const stepMs = [];
  let stride2Seen = 0;
  let stride3Seen = 0;
  for (let s = 0; s < 120; s++) {
    engine.step(FIXED_DT, (s + 1) * FIXED_DT);
    if (s >= 20) stepMs.push(engine.getStats().lastStepMs);
    if (s === 40) {
      for (let i = 0; i < state.count; i++) {
        if (state.simStride[i] === 2) stride2Seen++;
        else if (state.simStride[i] === 3) stride3Seen++;
      }
    }
  }
  stepMs.sort((a, b) => a - b);
  const p95 = stepMs[Math.floor(stepMs.length * 0.95)];
  const p50 = stepMs[Math.floor(stepMs.length * 0.50)];
  let insideWall = 0;
  for (let i = 0; i < state.count; i++) {
    const px = state.x[i], pz = state.z[i];
    if (Math.abs(px - 0) < 17.5 && Math.abs(pz - 85) < 9.5) insideWall++;
    if (Math.abs(px - (-45)) < 13.5 && Math.abs(pz - 120) < 11.5) insideWall++;
  }
  assert.equal(insideWall, 0, `5000 密潮冲锋不应穿透机库墙体，实测 ${insideWall} 只`);
  assert.ok(stride2Seen + stride3Seen > 500, `5000 密潮应激活三级 simStride 分频，实测 stride2=${stride2Seen}, stride3=${stride3Seen}`);
  assert.ok(p95 < 6.0, `5000 密潮热态单步 P95 应 < 6.0ms，实测 P50=${p50.toFixed(2)}ms P95=${p95.toFixed(2)}ms`);
  console.log(`# SCAV-49 5000 密潮冲锋 120 步: P50=${p50.toFixed(2)}ms P95=${p95.toFixed(2)}ms stride2=${stride2Seen} stride3=${stride3Seen} 穿墙=${insideWall}`);
  engine.dispose();
});

test('SCAV-50 20000 极限尸海：24576 容量刷群、四级 simStride 与流场冲锋零穿墙', () => {
  const obbs = [
    {id: 'hangar_20k', center: {x: 0, y: 0, z: 85}, halfExtents: {x: 18, y: 6, z: 10}, axisX: {x: 1, z: 0}, axisZ: {x: 0, z: 1}},
  ];
  const cfg = validateHordeConfig({capacity: 24576, population: 20000});
  const state = createHordeState(cfg);
  const clusters = createHordeClusterBuffer();
  const engine = createHordeEngine({
    state,
    clusters,
    config: cfg,
    environment: { heightAt: () => 10, getObbsInBounds: () => obbs },
  });
  const tSpawn0 = performance.now();
  const res = engine.initPreset({
    preset: 'stress_20000',
    count: 20000,
    focusCenter: {x: 0, z: 85, radiusM: 235},
    seed: 0x200050,
  });
  const spawnMs = performance.now() - tSpawn0;
  assert.equal(res.count, 20000);
  assert.equal(state.aliveCount, 20000);
  engine.emitSound({id: 'tide-decoy-20k', kind: 'decoy', x: 35, z: 85, radiusM: 360});
  const stepMs = [];
  let stride4Seen = 0;
  for (let s = 0; s < 60; s++) {
    engine.step(FIXED_DT, (s + 1) * FIXED_DT);
    if (s >= 15) stepMs.push(engine.getStats().lastStepMs);
    if (s === 30) {
      for (let i = 0; i < state.count; i++) if (state.simStride[i] === 4) stride4Seen++;
    }
  }
  stepMs.sort((a, b) => a - b);
  const p50 = stepMs[Math.floor(stepMs.length * 0.50)];
  const p95 = stepMs[Math.floor(stepMs.length * 0.95)];
  let insideWall = 0;
  for (let i = 0; i < state.count; i++) {
    if (Math.abs(state.x[i] - 0) < 17.5 && Math.abs(state.z[i] - 85) < 9.5) insideWall++;
  }
  assert.equal(insideWall, 0, `20000 极限尸海冲锋不应穿墙，实测 ${insideWall}`);
  assert.ok(stride4Seen > 500, `20000 尸海应激活第 4 档 simStride=4，实测 ${stride4Seen}`);
  assert.ok(p95 < 16.0, `20000 尸海单步 P95 应 < 16ms，实测 P50=${p50.toFixed(2)}ms P95=${p95.toFixed(2)}ms`);
  console.log(`# SCAV-50 20000 极限尸海: 刷群=${spawnMs.toFixed(0)}ms P50=${p50.toFixed(2)}ms P95=${p95.toFixed(2)}ms stride4=${stride4Seen} 穿墙=${insideWall}`);
  engine.dispose();
});

test('SCAV-50 无缝 LOD 过渡：超预算径向随机羽化（无硬圆圈）与 175-235m 平滑消融', () => {
  const cfg = validateHordeConfig({
    capacity: 6000,
    population: 5000,
    lod: {nearBudget: 1200},
  });
  const state = createHordeState(cfg);
  const clusters = createHordeClusterBuffer();
  const engine = createHordeEngine({
    state,
    clusters,
    config: cfg,
    environment: {heightAt: () => 10, getObbsInBounds: () => []},
  });
  engine.initPreset({preset: 'stress_5000', count: 5000, focusCenter: {x: 0, z: 0, radiusM: 120}, seed: 0x5010d});
  const scratch = createLodScratch(cfg.capacity);
  const visibleMask = new Uint8Array(cfg.capacity);
  visibleMask.fill(1, 0, state.count);
  const out = {lodTier: new Uint8Array(cfg.capacity)};

  // 1) 近中景 span=160m 超预算裁剪：存在显著径向混排羽化带（maxNearR - minFarR >= 25m）
  assignHordeLodTiers(cfg, {...state, visibleMask, span: 160, focusX: 0, focusZ: 0, timeSec: 1.0}, out, scratch);
  assert.equal(out.conservationOk, true);
  assert.equal(out.nearLod1Count + out.nearLod2Count, 1200);
  let maxNearR = 0;
  let minFarR = Infinity;
  for (let i = 0; i < state.count; i++) {
    const r = Math.hypot(state.x[i], state.z[i]);
    if (out.lodTier[i] === HORDE_LOD.NEAR_LOD1 || out.lodTier[i] === HORDE_LOD.NEAR_LOD2) {
      if (r > maxNearR) maxNearR = r;
    } else if (out.lodTier[i] === HORDE_LOD.FAR_IMPOSTOR) {
      if (r < minFarR) minFarR = r;
    }
  }
  const featherWidth = maxNearR - minFarR;
  assert.ok(featherWidth >= 25, `超预算径向羽化带宽度应 >= 25m，实测 ${featherWidth.toFixed(1)}m (minFarR=${minFarR.toFixed(1)}, maxNearR=${maxNearR.toFixed(1)})`);

  // 2) 镜头连续拉远 175 -> 205 -> 240m：近景 3D 平滑消融归零，且 fullFarActive 在 240m 仍为 false
  assignHordeLodTiers(cfg, {...state, visibleMask, span: 205, focusX: 0, focusZ: 0, timeSec: 2.0}, out, scratch);
  const midNear = out.nearLod1Count + out.nearLod2Count;
  assert.equal(out.conservationOk, true);
  assert.ok(midNear > 0 && midNear <= 700, `205m 消融中段应已按比例平滑缩减近景配额，实测 ${midNear}`);

  assignHordeLodTiers(cfg, {...state, visibleMask, span: 240, focusX: 0, focusZ: 0, timeSec: 3.0}, out, scratch);
  assert.equal(out.conservationOk, true);
  assert.equal(out.nearLod1Count + out.nearLod2Count, 0, '240m 以上应已完全无缝进入 1-DC 动画广告牌');
  assert.equal(out.farImpostorCount, 5000);
  assert.equal(scratch.fullFarActive, false, '240m 尚未到达 540m 全远集群底纹阈值，fullFarActive 应保持 false');
  console.log(`# SCAV-50 无缝 LOD 过渡: 160m 羽化带宽=${featherWidth.toFixed(1)}m (minFarR=${minFarR.toFixed(1)}m, maxNearR=${maxNearR.toFixed(1)}m) 205m近景=${midNear} 240m近景=0`);
  engine.dispose();
});

test('SCAV-63 硬碰撞防重叠：1500 只同时冲向单一爆点声源 6 秒不叠成黑饼（<0.65m 重叠 <1%、2m 核心人数受限且零穿墙）', () => {
  const obbs = [
    {id: 'wall_n', center: {x: 0, y: 0, z: 68}, halfExtents: {x: 16, y: 5, z: 2}, axisX: {x: 1, z: 0}, axisZ: {x: 0, z: 1}},
  ];
  const cfg = validateHordeConfig({capacity: 2048, population: 1500});
  const state = createHordeState(cfg);
  const clusters = createHordeClusterBuffer();
  const engine = createHordeEngine({
    state,
    clusters,
    config: cfg,
    environment: {heightAt: () => 10, getObbsInBounds: () => obbs},
  });
  engine.initPreset({preset: 'stress_1500', count: 1500, focusCenter: {x: 0, z: 85, radiusM: 60}, seed: 0x631500});
  engine.emitSound({id: 'scav63-blast-1500', kind: 'explosion', x: 0, z: 85, radiusM: 320, durationSec: 12});
  for (let s = 0; s < 180; s++) {
    engine.step(FIXED_DT, (s + 1) * FIXED_DT);
  }
  let severeOverlap = 0;
  let core2m = 0;
  let insideWall = 0;
  for (let i = 0; i < state.count; i++) {
    const xi = state.x[i], zi = state.z[i];
    if (Math.abs(xi) < 15.8 && Math.abs(zi - 68) < 1.8) insideWall++;
    const dxC = xi, dzC = zi - 85;
    if (dxC * dxC + dzC * dzC <= 4.0) core2m++;
    let minD2 = Infinity;
    for (let j = 0; j < state.count; j++) {
      if (i === j) continue;
      const dx = xi - state.x[j], dz = zi - state.z[j];
      const d2 = dx * dx + dz * dz;
      if (d2 < minD2) minD2 = d2;
    }
    if (minD2 < 0.65 * 0.65) severeOverlap++;
  }
  const ratio = severeOverlap / state.count;
  console.log(`# SCAV-63 1500聚集压测: <0.65m重叠=${severeOverlap}/1500 (${(ratio * 100).toFixed(2)}%) 2m核内=${core2m}只 穿墙=${insideWall}`);
  assert.equal(insideWall, 0, `1500 聚集冲锋不应穿墙，实测 ${insideWall}`);
  assert.ok(ratio < 0.01, `1500 同源冲锋 6 秒 <0.65m 重度重叠占比应 <1%，实测 ${(ratio * 100).toFixed(2)}% (${severeOverlap}/1500)`);
  assert.ok(core2m <= 18, `声源 2m 中心圆内人数应受不可压缩硬碰撞约束(<=18只)，实测 ${core2m} 只`);
  engine.dispose();
});

test('SCAV-63 审计回归一：大尸潮跨 2.0m 网格缝与动撞静（j < i）零单向漏检', () => {
  const cfg = validateHordeConfig({capacity: 2048, population: 1800});
  const state = createHordeState(cfg);
  const clusters = createHordeClusterBuffer();
  const engine = createHordeEngine({
    state,
    clusters,
    config: cfg,
    environment: {heightAt: () => 10, getObbsInBounds: () => []},
  });
  engine.initPreset({preset: 'stress_1500', count: 1800, focusCenter: {x: 0, z: -120, radiusM: 55}, seed: 0x63a001});
  // 把索引 0 与 1 孤立放在 2.0m 网格边界两侧（x=1.95 与 x=2.05，相距仅 0.10m，各自 1m/2m 格均仅 1 人）
  state.x[0] = 1.95; state.z[0] = 40.0; state.x[1] = 2.05; state.z[1] = 40.0;
  // 把低索引 2 放在 (30, 40) 静默休眠，高索引 1799 放在 (30, 39.75) 并由局部声源驱使穿过索引 2
  state.x[2] = 30.0; state.z[2] = 40.0;
  state.x[1799] = 30.0; state.z[1799] = 39.75;
  engine.emitSound({id: 'scav63-seam-wake', kind: 'gunfire', x: 1.95, z: 40.0, radiusM: 3, durationSec: 2});
  engine.emitSound({id: 'scav63-move-vs-rest', kind: 'gunfire', x: 30.0, z: 43.0, radiusM: 5, durationSec: 2});
  for (let s = 0; s < 12; s++) {
    engine.step(FIXED_DT, (s + 1) * FIXED_DT);
  }
  const seamDist = Math.hypot(state.x[0] - state.x[1], state.z[0] - state.z[1]);
  const hitDist = Math.hypot(state.x[2] - state.x[1799], state.z[2] - state.z[1799]);
  assert.ok(seamDist >= 0.78, `跨 2.0m 网格缝的孤立双体必须分离至 >=0.78m，实测 ${seamDist.toFixed(3)}m`);
  assert.ok(hitDist >= 0.72, `高索引移动体撞击低索引休眠体不得漏检重叠，实测 ${hitDist.toFixed(3)}m`);
  engine.dispose();
});

test('SCAV-63 审计回归二：围攻旋转坦克车体零穿模、水平贴墙挤压对称滑移且重叠 < 1.5%', () => {
  const obbs = [
    {id: 'horiz_wall', center: {x: 0, y: 0, z: 62}, halfExtents: {x: 20, y: 5, z: 1.5}, axisX: {x: 1, z: 0}, axisZ: {x: 0, z: 1}},
  ];
  const tank = {
    id: 'm1a2_audit',
    combatUnitId: 77,
    x: 0,
    y: 0,
    z: 80,
    halfWidthM: 2.1,
    halfLengthM: 4.5,
    yaw: 0.52,
    kind: 'tank',
    active: true,
    alive: true,
  };
  const cfg = validateHordeConfig({capacity: 512, population: 240});
  const state = createHordeState(cfg);
  const clusters = createHordeClusterBuffer();
  const engine = createHordeEngine({
    state,
    clusters,
    config: cfg,
    environment: {heightAt: () => 10, getObbsInBounds: () => obbs},
  });
  engine.initPreset({preset: 'stress_1500', count: 240, focusCenter: {x: 0, z: 74, radiusM: 18}, seed: 0x63a002});
  engine.submitTargets([tank]);
  for (let s = 0; s < 180; s++) {
    engine.step(FIXED_DT, (s + 1) * FIXED_DT);
  }
  const cos = Math.cos(tank.yaw), sin = Math.sin(tank.yaw);
  let insideWall = 0;
  let insideTank = 0;
  let severeOverlap = 0;
  let chasingCount = 0;
  for (let i = 0; i < state.count; i++) {
    if (state.state[i] === 2) chasingCount++;
    const xi = state.x[i], zi = state.z[i];
    if (Math.abs(xi) < 19.8 && Math.abs(zi - 62) < 1.35) insideWall++;
    const tdx = xi - tank.x, tdz = zi - tank.z;
    const lx = tdx * cos - tdz * sin;
    const lz = tdx * sin + tdz * cos;
    if (Math.abs(lx) < tank.halfWidthM - 0.05 && Math.abs(lz) < tank.halfLengthM - 0.05) insideTank++;
    let minD2 = Infinity;
    for (let j = 0; j < state.count; j++) {
      if (i === j) continue;
      const dx = xi - state.x[j], dz = zi - state.z[j];
      const d2 = dx * dx + dz * dz;
      if (d2 < minD2) minD2 = d2;
    }
    if (minD2 < 0.65 * 0.65) severeOverlap++;
  }
  const ratio = severeOverlap / state.count;
  console.log(`# SCAV-63 围车压测: 240只围攻6s(chase=${chasingCount}) 穿墙=${insideWall} 穿坦克=${insideTank} <0.65m重叠=${severeOverlap}/240 (${(ratio * 100).toFixed(2)}%)`);
  assert.ok(chasingCount >= 180, `应有 >=180 只真实围攻坦克，实测 ${chasingCount}`);
  assert.equal(insideWall, 0, `围车与贴墙挤压不得穿墙，实测 ${insideWall}`);
  assert.equal(insideTank, 0, `后排 PBD 不得将围攻丧尸推入旋转坦克车体内部，实测 ${insideTank}`);
  assert.ok(ratio < 0.015, `240 只围攻坦克 6 秒 <0.65m 重叠占比应 <1.5%，实测 ${(ratio * 100).toFixed(2)}%`);
  engine.dispose();
});

test('SCAV-64 爆炸外圈气浪推退空腔（applyBlastPush）：外环实推排开、零穿墙、零穿坦克且不改写权威血量', () => {
  const obbs = [
    {id: 'blast_wall', center: {x: 0, y: 0, z: 102}, halfExtents: {x: 22, y: 5, z: 1.5}, axisX: {x: 1, z: 0}, axisZ: {x: 0, z: 1}},
  ];
  const tank = {
    id: 'm1a2_blast_push',
    combatUnitId: 88,
    x: 16,
    y: 0,
    z: 84,
    halfWidthM: 2.0,
    halfLengthM: 4.2,
    yaw: 0.3,
    kind: 'tank',
    active: true,
    alive: true,
  };
  const cfg = validateHordeConfig({capacity: 512, population: 300});
  const state = createHordeState(cfg);
  const clusters = createHordeClusterBuffer();
  const engine = createHordeEngine({
    state,
    clusters,
    config: cfg,
    environment: {heightAt: () => 0, getObbsInBounds: () => obbs},
  });
  engine.initPreset({preset: 'stress_1500', count: 300, focusCenter: {x: 0, z: 84, radiusM: 24}, seed: 0x640001});
  engine.submitTargets([tank]);
  engine.step(FIXED_DT, FIXED_DT);
  const aliveBefore = state.aliveCount;
  const hpSumBefore = Array.from(state.hp.subarray(0, state.count)).reduce((a, b) => a + b, 0);
  // 在 (0, 84) 触发 14m 半径爆炸外环连续波前麦浪推退（[9.1m, 24.92m]）：第 0 帧零瞬移，推进 24 步（0.8s）平滑阻尼滑出且零穿墙零穿坦克
  const xBefore = state.x.slice(0, state.count);
  const zBefore = state.z.slice(0, state.count);
  const pushed = engine.applyBlastPush(0, 84, 14.0, 2.0);
  assert.ok(pushed >= 20, `爆炸外环应安全登记推退 >=20 只存活丧尸，实测 ${pushed}`);
  // 第 0 帧严格零瞬移（彻底杜绝 1 帧瞬间传送 2m 的突兀推开）
  let instantTeleported = 0;
  for (let i = 0; i < state.count; i++) {
    if (Math.hypot(state.x[i] - xBefore[i], state.z[i] - zBefore[i]) > 1e-4) instantTeleported++;
  }
  assert.equal(instantTeleported, 0, `applyBlastPush 第 0 帧必须零瞬移，实测 ${instantTeleported}`);
  assert.equal(state.aliveCount, aliveBefore, 'applyBlastPush 严禁改写权威存活人数');
  // 推进 22 步（0.73s）完成波前到达 + 阻尼麦浪滑行
  steps(engine, 22);
  let movedOut = 0;
  for (let i = 0; i < state.count; i++) {
    const r0 = Math.hypot(xBefore[i], zBefore[i] - 84);
    const r1 = Math.hypot(state.x[i], state.z[i] - 84);
    if (r0 >= 9.1 && r0 <= 24.92 && r1 - r0 > 0.20) movedOut++;
  }
  assert.ok(movedOut >= 15, `波前麦浪滑行后应有 >=15 只外环活尸平滑外移，实测 ${movedOut}`);
  const hpSumAfter = Array.from(state.hp.subarray(0, state.count)).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(hpSumAfter - hpSumBefore) < 1e-6, 'applyBlastPush 严禁改写权威 HP');
  const cos = Math.cos(tank.yaw), sin = Math.sin(tank.yaw);
  let insideWall = 0, insideTank = 0;
  for (let i = 0; i < state.count; i++) {
    const xi = state.x[i], zi = state.z[i];
    if (Math.abs(xi) < 21.8 && Math.abs(zi - 102) < 1.35) insideWall++;
    const tdx = xi - tank.x, tdz = zi - tank.z;
    const lx = tdx * cos - tdz * sin;
    const lz = tdx * sin + tdz * cos;
    if (Math.abs(lx) < tank.halfWidthM - 0.05 && Math.abs(lz) < tank.halfLengthM - 0.05) insideTank++;
  }
  assert.equal(insideWall, 0, `气浪推退严禁穿墙，实测 ${insideWall}`);
  assert.equal(insideTank, 0, `气浪推退严禁把丧尸推进坦克车体，实测 ${insideTank}`);
  engine.dispose();
});

test('声源压境回归一：大尸潮遭遇持续开火活载具时彻底突破原 47m 死区转入 CHASE 围攻（绝不原地画圈罚站）', () => {
  // 复现图 1 场景：中心 (0, 0) 为持续开火的 AAVP-7A1，四周 36m~68m（完整覆盖原 30m~46.8m 真空死区）布置 600 只尸群
  const pts = [];
  for (let i = 0; i < 600; i++) {
    const ang = i * 2.399963229728653;
    const rad = 36 + (i / 600) * 32;
    pts.push({x: Math.cos(ang) * rad, z: Math.sin(ang) * rad, role: i % 7});
  }
  const {engine, state} = makeFixture(pts, {}, {minX: -200, maxX: 200, minZ: -200, maxZ: 200});
  const aavp = {
    id: 'aavp_press_test',
    combatUnitId: 77,
    x: 0,
    y: 0,
    z: 0,
    halfWidthM: 1.65,
    halfLengthM: 4.1,
    yaw: 0,
    kind: 'ground',
    active: true,
    alive: true,
  };
  engine.submitTargets([aavp]);
  let initialDistSum = 0;
  for (let i = 0; i < state.count; i++) initialDistSum += Math.hypot(state.x[i], state.z[i]);
  const initialAvgR = initialDistSum / state.count;
  // 模拟连续 10 秒交火：每 0.2s（6 ticks）开火一次（复用稳定单位声源 ID 0x4000004D）
  for (let s = 0; s < 300; s++) {
    if (s % 6 === 0) {
      engine.emitSound({
        id: 0x4000004D,
        kind: 'gunfire',
        x: 0,
        z: 0,
        radiusM: 240,
        weight: 0.85,
        durationSec: 4.5,
      });
    }
    engine.stepFixed();
  }
  let finalDistSum = 0;
  let inside30m = 0;
  let chasing = 0;
  let insideHull = 0;
  for (let i = 0; i < state.count; i++) {
    const r = Math.hypot(state.x[i], state.z[i]);
    finalDistSum += r;
    if (r < 30) inside30m++;
    if (state.state[i] === HORDE_STATES.CHASE) chasing++;
    if (Math.abs(state.x[i]) < aavp.halfWidthM - 0.05 && Math.abs(state.z[i]) < aavp.halfLengthM - 0.05) insideHull++;
  }
  const finalAvgR = finalDistSum / state.count;
  console.log(`# 持续开火压境回归: avgR ${initialAvgR.toFixed(1)}m -> ${finalAvgR.toFixed(1)}m, <30m=${inside30m}/600, CHASE=${chasing}/600, 穿车=${insideHull}`);
  assert.ok(finalAvgR < 26.0, `持续开火 10 秒后尸潮应大举压进（平均半径 <26m），实测 ${finalAvgR.toFixed(2)}m`);
  assert.ok(inside30m >= 450, `应有 >=450/600 只突破 30m 视觉红线，实测 ${inside30m}/600`);
  assert.ok(chasing >= 420, `应有 >=420/600 只成功转入 CHASE 围攻载具，实测 ${chasing}/600`);
  assert.equal(insideHull, 0, `围攻推进严禁穿透载具车体，实测 ${insideHull}`);
  engine.dispose();
});

test('声源压境回归二：无活载具爆炸遵循三拍式黑潮合拢（0~0.5s 展示排开空腔 → 1.5~5.5s 外圈涌回填补空腔）', () => {
  // 复现图 2 场景：中心 0~18m 为刚炸开的弹坑空腔，外圈 18m~44m 分布 320 只幸存丧尸，周围无地面活载具
  const pts = [];
  for (let i = 0; i < 320; i++) {
    const ang = i * 2.399963229728653;
    const rad = 18.5 + (i / 320) * 25.5;
    pts.push({x: Math.cos(ang) * rad, z: Math.sin(ang) * rad, role: i % 7});
  }
  const {engine, state} = makeFixture(pts, {}, {minX: -160, maxX: 160, minZ: -160, maxZ: 160});
  engine.stepFixed();
  const pushed = engine.applyBlastPush(0, 0, 20.0, 1.8);
  assert.ok(pushed >= 40, `爆炸气浪应先推退外圈存活丧尸，实测 ${pushed}`);
  engine.emitSound({id: 9901, kind: 'explosion', x: 0, z: 0, radiusM: 300, weight: 0.85, durationSec: 6.0});
  let postBlastAvgR = 0;
  for (let i = 0; i < state.count; i++) postBlastAvgR += Math.hypot(state.x[i], state.z[i]);
  postBlastAvgR /= state.count;
  // 第 1 拍（t = +0.5s，15 步）：气浪硬直窗口内保持弹坑空腔清晰，不应瞬间踩平
  steps(engine, 15);
  let earlyInCrater = 0;
  for (let i = 0; i < state.count; i++) {
    if (Math.hypot(state.x[i], state.z[i]) < 15.0) earlyInCrater++;
  }
  // 第 2 拍（t = +5.5s，再跑 150 步）：震荡结束后外圈黑潮合拢填补空腔
  steps(engine, 150);
  let lateInCrater = 0;
  let lateAvgR = 0;
  for (let i = 0; i < state.count; i++) {
    const r = Math.hypot(state.x[i], state.z[i]);
    lateAvgR += r;
    if (r < 15.0) lateInCrater++;
  }
  lateAvgR /= state.count;
  console.log(`# 爆炸三拍合拢回归: pushed=${pushed}, 0.5s空腔内=${earlyInCrater}/320, 5.5s合拢入坑=${lateInCrater}/320, avgR ${postBlastAvgR.toFixed(1)}m -> ${lateAvgR.toFixed(1)}m`);
  assert.ok(earlyInCrater <= 12, `第 1 拍（0.5s）应保持弹坑空腔展示（<15m 内应 <=12 只），实测 ${earlyInCrater}`);
  assert.ok(lateInCrater >= 120, `第 2 拍（5.5s）外圈黑潮应显著涌入填补弹坑空腔（<15m 内应 >=120 只），实测 ${lateInCrater}`);
  assert.ok(lateAvgR < postBlastAvgR - 8.0, `合拢后平均距爆心应明显收缩（>8m），实测 ${postBlastAvgR.toFixed(2)}m -> ${lateAvgR.toFixed(2)}m`);
  engine.dispose();
});

test('SCAV-77 双域视觉：前向 ±75° 长视距 42m / 侧翼 28m / 背向 16m', () => {
  const bounds = {minX: -125, minZ: -125, maxX: 125, maxZ: 125};
  const cases = [
    ['正前 36m 应直视发现', {id: 1, x: 0, z: 36, kind: 'ground'}, true],
    ['正前 45m 超视距不触发', {id: 2, x: 0, z: 45, kind: 'ground'}, false],
    ['侧翼 24m 应在余光 28m 内发现', {id: 3, x: 24, z: 0, kind: 'ground'}, true],
    ['侧翼 34m 超 28m 余光不触发', {id: 4, x: 34, z: 0, kind: 'ground'}, false],
    ['背向 14m 应在警觉 16m 内发现', {id: 5, x: 0, z: -14, kind: 'ground'}, true],
    ['背向 22m 超 16m 警觉不触发', {id: 6, x: 0, z: -22, kind: 'ground'}, false],
  ];
  for (const [label, target, expectChase] of cases) {
    const {engine, state} = makeFixture([{x: 0, z: 0}], {}, bounds);
    state.yaw[0] = 0; // 右手系 +Z 为正前方
    engine.submitTargets([target]);
    steps(engine, expectChase ? 2 : 12);
    if (expectChase) {
      assert.equal(state.state[0], CHASE, `${label}：应进入 CHASE`);
      assert.equal(state.targetId[0], target.id, `${label}：目标 ID 应匹配`);
    } else {
      assert.equal(state.state[0], ROAM, `${label}：不应触发 CHASE`);
      assert.equal(state.targetId[0], 0, `${label}：不应锁定目标`);
    }
    engine.dispose();
  }
});

test('SCAV-77 多车并排动态仇恨：单车过载后外圈自动溢出分流至旁车且无高频乒乓', () => {
  const bounds = {minX: -120, minZ: -120, maxX: 120, maxZ: 120};
  const vehA = {
    id: 'veh_a', combatUnitId: 201, x: -7, y: 0, z: 0,
    halfWidthM: 1.5, halfLengthM: 2.0, yaw: 0, kind: 'ground', active: true, alive: true,
  };
  const vehB = {
    id: 'veh_b', combatUnitId: 202, x: 7, y: 0, z: 0,
    halfWidthM: 1.5, halfLengthM: 2.0, yaw: 0, kind: 'ground', active: true, alive: true,
  };
  const pts = [];
  for (let gx = 0; gx < 9; gx++) {
    for (let gz = 0; gz < 10; gz++) {
      pts.push({x: -20 + gx * 1.15, z: -9 + gz * 2.0, role: (gx + gz) % 7});
    }
  }
  const {engine, state} = makeFixture(pts, {}, bounds);
  engine.submitTargets([vehA, vehB]);
  steps(engine, 60);

  let targetSwitches = 0;
  const lastTid = state.targetId.slice(0, state.count);
  for (let s = 0; s < 60; s++) {
    engine.stepFixed();
    for (let i = 0; i < state.count; i++) {
      const curTid = state.targetId[i];
      if (curTid > 0 && lastTid[i] > 0 && curTid !== lastTid[i]) targetSwitches++;
      if (curTid > 0) lastTid[i] = curTid;
    }
  }
  let chaseA = 0, chaseB = 0;
  for (let i = 0; i < state.count; i++) {
    if (state.state[i] !== CHASE) continue;
    if (state.targetId[i] === vehA.combatUnitId) chaseA++;
    else if (state.targetId[i] === vehB.combatUnitId) chaseB++;
  }
  const avgSwitches = targetSwitches / state.count;
  assert.ok(chaseA >= 20, `主载具 vehA 应保持一定围攻人数（>=20），实测 ${chaseA}`);
  assert.ok(chaseB >= 15, `vehA 过载后外圈丧尸应自动溢出分流至旁车 vehB（>=15），实测 ${chaseB}`);
  assert.ok(avgSwitches < 0.5, `后 60 步内平均换靶次数应 <0.5 防乒乓，实测 ${avgSwitches.toFixed(3)}`);
  engine.dispose();
});

test('SCAV-77 声源衰减统一评分与强诱饵破锁非贴身 CHASE（贴身咬车不受诱饵干扰）', () => {
  const bounds = {minX: -300, minZ: -300, maxX: 300, maxZ: 300};
  // A. 近距爆炸应压过极远距离高优枪声
  const decider = makeFixture([{x: 0, z: 0}], {}, bounds);
  decider.engine.emitSound({id: 801, kind: 'gunfire', x: 0, z: 230, radiusM: 240, weight: 0.80, durationSec: 4});
  decider.engine.emitSound({id: 802, kind: 'explosion', x: 0, z: 20, radiusM: 300, weight: 0.65, durationSec: 4});
  decider.engine.stepFixed();
  assert.equal(decider.state.soundId[0], 802, '20m 近距爆炸的综合响度应压过 230m 极远枪声');
  decider.engine.dispose();

  // B. 强诱饵可拉走非贴身 CHASE 丧尸，贴脸近战丧尸继续咬车
  const pts = [];
  for (let i = 0; i < 20; i++) {
    pts.push({x: -4 + (i % 5) * 2.0, z: -14 - Math.floor(i / 5) * 1.8, role: i % 7});
  }
  pts.push({x: 0, z: -2.6}, {x: 0, z: 2.6}, {x: -2.2, z: 0}, {x: 2.2, z: 0});
  const {engine, state} = makeFixture(pts, {}, bounds);
  const car = {
    id: 'bait_car', combatUnitId: 301, x: 0, y: 0, z: 0,
    halfWidthM: 1.5, halfLengthM: 2.0, yaw: 0, kind: 'ground', active: true, alive: true,
  };
  engine.submitTargets([car]);
  steps(engine, 4);
  for (let i = 0; i < 20; i++) assert.equal(state.state[i], CHASE, `外围第 ${i} 只应先进入 CHASE`);
  for (let i = 20; i < 24; i++) assert.equal(state.state[i], CHASE, `贴脸第 ${i} 只应已锁定攻击`);

  engine.emitSound({id: 901, kind: 'decoy', x: 35, z: 0, radiusM: 360, weight: 1.0, durationSec: 12});
  steps(engine, 30);
  let pulledCount = 0;
  for (let i = 0; i < 20; i++) {
    if (state.state[i] === INVESTIGATE_SOUND && state.soundId[i] === 901 && (state.x[i] - pts[i].x) > 2.0) pulledCount++;
  }
  let stickyMeleeCount = 0;
  for (let i = 20; i < 24; i++) {
    if (state.state[i] === CHASE && state.targetId[i] === car.combatUnitId) stickyMeleeCount++;
  }
  assert.ok(pulledCount >= 15, `非贴身追击尸群应有 >=15/20 只被强诱饵破锁拉走，实测 ${pulledCount}/20`);
  assert.equal(stickyMeleeCount, 4, `紧贴车体近战的 4 只不应被 35m 外诱饵拉走，实测 ${stickyMeleeCount}/4`);
  engine.dispose();
});

test('SCAV-77 连锁惊群代际上限：超出 3 跳的百米远端同伴保持 ROAM 不滚雪球拉全图', () => {
  const bounds = {minX: -120, minZ: -120, maxX: 160, maxZ: 120};
  const pts = [];
  for (let k = 0; k < 12; k++) pts.push({x: 10 + k * 8, z: 0});
  const {engine, state} = makeFixture(pts, {}, bounds);
  engine.submitTargets([{id: 401, x: 0, y: 0, z: 0, kind: 'ground', alive: true}]);
  steps(engine, 180);
  let wokeFront = 0;
  for (let k = 0; k < 7; k++) {
    if (state.state[k] === CHASE || state.state[k] === INVESTIGATE_SOUND) wokeFront++;
  }
  assert.ok(wokeFront >= 5, `前段应通过 12m 波纹正常唤醒（>=5/7），实测 ${wokeFront}/7`);
  for (let k = 9; k < 12; k++) {
    assert.equal(state.state[k], ROAM, `第 ${k} 只（初始 ${10 + k * 8}m）超出代际跳数上限后应保持 ROAM`);
  }
  engine.dispose();
});

test('SCAV-77 拐角惯性追击：移动载具绕过墙角断视线后沿末速度冲过拐角并重锁 CHASE', () => {
  const wall = box('拐角墙', 0, 0, 0.5, 20.0);
  const bounds = {minX: -60, minZ: -60, maxX: 60, maxZ: 60};
  const {engine, state} = makeFixture([{x: -6, z: 20.5}], {getObbsInBounds: () => [wall]}, bounds);
  const mover = {
    id: 'corner_ifv', combatUnitId: 501, x: 4, y: 0, z: 24.0,
    yaw: Math.PI, speedMps: 10.0, kind: 'ground', active: true, alive: true,
  };
  for (let s = 0; s < 10; s++) {
    mover.z = 24.0 - s * (10.0 * FIXED_DT);
    engine.submitTargets([mover]);
    engine.stepFixed();
    checkMove(state, 0, [wall]);
  }
  assert.equal(state.state[0], CHASE, '入墙角盲区前应先通过视觉锁定载具');
  let sawCornerSearch = false;
  let searchGoalZ = NaN;
  let relocked = false;
  for (let s = 0; s < 160; s++) {
    if (mover.z > 15.0) mover.z = Math.max(15.0, mover.z - 10.0 * FIXED_DT);
    else mover.speedMps = 0;
    engine.submitTargets([mover]);
    engine.stepFixed();
    checkMove(state, 0, [wall]);
    if (!sawCornerSearch && state.state[0] === SEARCH) {
      sawCornerSearch = true;
      searchGoalZ = state.targetZ[0];
    } else if (sawCornerSearch && state.state[0] === CHASE && state.x[0] > 0.5) {
      relocked = true;
      break;
    }
  }
  assert.ok(sawCornerSearch, '载具躲入墙角后应短暂进入 SEARCH 拐角追查态');
  assert.ok(searchGoalZ < 17.0, `SEARCH 终点应沿 -Z 末速度外推入墙角东侧盲区（z<17m），实测 z=${searchGoalZ.toFixed(2)}m`);
  assert.ok(relocked, `丧尸应绕过墙角抵达东侧并重新锁定载具恢复 CHASE（当前位置 x=${state.x[0].toFixed(2)}, z=${state.z[0].toFixed(2)}）`);
  engine.dispose();
});

test('SCAV-78 个体速度扰动、起跑加速与急转减速：同族打破齐步方阵且追击切态无突降', () => {
  const bounds = {minX: -200, maxX: 200, minZ: -200, maxZ: 200};
  const walkerIdx = HORDE_ROLE_TABLE.findIndex(r => r.family === 'walker');
  assert.ok(walkerIdx >= 0, '应存在 walker 族角色');

  // A. 40 只同族 walker 间距 3m 零碰撞齐跑：验证起跑加速层次与个体速度方差
  const ptsA = [];
  for (let i = 0; i < 40; i++) ptsA.push({x: -60 + i * 3.0, z: -30, role: walkerIdx});
  const fixA = makeFixture(ptsA, {}, bounds);
  for (let i = 0; i < 40; i++) fixA.state.phase[i] = (i * 0.137) % 1;
  fixA.engine.emitSound({id: 7801, kind: 'decoy', x: 0, z: 120, radiusM: 320, durationSec: 12});
  let spdTick2 = 0;
  let spdTick20 = 0;
  for (let s = 1; s <= 90; s++) {
    fixA.engine.stepFixed();
    if (s === 2 || s === 20) {
      let spSum = 0;
      for (let i = 0; i < 40; i++) spSum += fixA.state.speed[i];
      if (s === 2) spdTick2 = spSum / 40;
      else spdTick20 = spSum / 40;
    }
  }
  const zVals = Array.from(fixA.state.z.subarray(0, 40));
  const minZ = Math.min(...zVals);
  const maxZ = Math.max(...zVals);
  const meanZ = sum(zVals) / zVals.length;
  const stdZ = Math.sqrt(zVals.reduce((acc, v) => acc + (v - meanZ) ** 2, 0) / zVals.length);
  console.log(`# SCAV-78 速度层次回归: tick2=${spdTick2.toFixed(2)}m/s tick20=${spdTick20.toFixed(2)}m/s spanZ=${(maxZ - minZ).toFixed(2)}m stdZ=${stdZ.toFixed(2)}m`);
  assert.ok(spdTick2 < 2.3, `起跑第 2 步平均速度应处于缓升期 (<2.3m/s)，实测 ${spdTick2.toFixed(2)}m/s`);
  assert.ok(spdTick20 >= 2.8 && spdTick20 <= 3.6, `第 20 步平均速度应达巡航区间 [2.8, 3.6]m/s，实测 ${spdTick20.toFixed(2)}m/s`);
  assert.ok(maxZ - minZ >= 2.0, `90 步后同族纵深分布应自然拉开 (>=2.0m)，实测 ${(maxZ - minZ).toFixed(2)}m`);
  assert.ok(stdZ >= 0.45, `90 步后同族行进标准差应 >=0.45m，实测 ${stdZ.toFixed(2)}m`);
  fixA.engine.dispose();

  // B. 奔跑中 INVESTIGATE_SOUND -> CHASE 切态不顿挫 + 全速期 180° 折返触发急转减速
  const ptsB = [];
  for (let i = 0; i < 10; i++) ptsB.push({x: -18 + i * 4.0, z: -30, role: walkerIdx});
  const fixB = makeFixture(ptsB, {}, bounds);
  for (let i = 0; i < 10; i++) fixB.state.phase[i] = (i * 0.19) % 1;
  fixB.engine.emitSound({id: 7802, kind: 'decoy', x: 0, z: 100, radiusM: 320, durationSec: 15});
  steps(fixB.engine, 24);
  const preSwitchSpd = sum(Array.from(fixB.state.speed.subarray(0, 10))) / 10;
  assert.ok(preSwitchSpd >= 2.6, `切态前声源奔跑平均速度应 >=2.6m/s，实测 ${preSwitchSpd.toFixed(2)}m/s`);
  fixB.engine.submitTargets([{
    id: 'visible_scout_78', combatUnitId: 7803, x: 0, y: 0, z: 5,
    halfWidthM: 1.5, halfLengthM: 2.0, yaw: 0, kind: 'ground', active: true, alive: true,
  }]);
  let switchStepSpd = NaN;
  for (let s = 0; s < 8; s++) {
    fixB.engine.stepFixed();
    let chaseCnt = 0;
    for (let i = 0; i < 10; i++) if (fixB.state.state[i] === CHASE) chaseCnt++;
    if (chaseCnt === 10) {
      switchStepSpd = sum(Array.from(fixB.state.speed.subarray(0, 10))) / 10;
      break;
    }
  }
  assert.ok(Number.isFinite(switchStepSpd) && switchStepSpd >= 2.4,
    `奔跑中发现目标切入 CHASE 当步不得回跌半速 (>=2.4m/s)，实测 ${switchStepSpd.toFixed(2)}m/s`);
  fixB.engine.dispose();

  // 独立急转减速段：奔跑满 24 步（age >= ACCEL_RAMP_TICKS）后直接反转同 ID 声源至正后方触发 180° 折返
  const fixTurn = makeFixture(ptsB, {}, bounds);
  for (let i = 0; i < 10; i++) fixTurn.state.phase[i] = (i * 0.19) % 1;
  fixTurn.engine.emitSound({id: 7804, kind: 'decoy', x: 0, z: 100, radiusM: 320, durationSec: 15});
  steps(fixTurn.engine, 24);
  fixTurn.engine.emitSound({id: 7804, kind: 'decoy', x: 0, z: -120, radiusM: 320, durationSec: 15});
  fixTurn.engine.stepFixed();
  const turnStepSpd = sum(Array.from(fixTurn.state.speed.subarray(0, 10))) / 10;
  assert.ok(turnStepSpd < 2.85, `全速奔跑 180° 急转折返当步应触发转向减速 (<2.85m/s)，实测 ${turnStepSpd.toFixed(2)}m/s`);
  fixTurn.engine.dispose();
});

test('SCAV-78 360° 铁桶切线合围：单侧 120 只尸群围攻单车 6 秒内漫溢四象限及车尾且零穿车零重度重叠', () => {
  const bounds = {minX: -120, maxX: 120, minZ: -120, maxZ: 120};
  const pts = [];
  for (let i = 0; i < 120; i++) {
    const col = i % 12;
    const row = Math.floor(i / 12);
    pts.push({x: -6.0 + col * 1.1, z: -8.0 - row * 1.1, role: i % 7});
  }
  const {engine, state} = makeFixture(pts, {}, bounds);
  for (let i = 0; i < 120; i++) state.phase[i] = (i * 0.173) % 1;
  const tank = {
    id: 'tank_surround_78', combatUnitId: 7805, x: 0, y: 0, z: 0,
    halfWidthM: 2.0, halfLengthM: 4.0, yaw: 0, kind: 'tank', active: true, alive: true,
  };
  engine.submitTargets([tank]);
  steps(engine, 180);

  let qN = 0, qS = 0, qE = 0, qW = 0, rear = 0, insideTank = 0, severeOverlap = 0;
  const sectors = new Uint8Array(8);
  for (let i = 0; i < state.count; i++) {
    const xi = state.x[i], zi = state.z[i];
    if (Math.abs(xi) < tank.halfWidthM - 0.05 && Math.abs(zi) < tank.halfLengthM - 0.05) insideTank++;
    const ang = Math.atan2(xi, zi);
    const sec = Math.floor(((ang + Math.PI) / (2 * Math.PI)) * 8) % 8;
    sectors[sec]++;
    if (zi > 1.0) qN++;
    if (zi < -1.0) qS++;
    if (xi > 1.5) qE++;
    if (xi < -1.5) qW++;
    if (zi > 3.5) rear++;
    let minD2 = Infinity;
    for (let j = 0; j < state.count; j++) {
      if (i === j) continue;
      const dx = xi - state.x[j], dz = zi - state.z[j];
      const d2 = dx * dx + dz * dz;
      if (d2 < minD2) minD2 = d2;
    }
    if (minD2 < 0.65 * 0.65) severeOverlap++;
  }
  const activeSectors = sectors.filter(v => v > 0).length;
  const overlapRatio = severeOverlap / state.count;
  console.log(`# SCAV-78 360°合围回归: qN=${qN} qS=${qS} qE=${qE} qW=${qW} rear=${rear} activeSectors=${activeSectors}/8 穿车=${insideTank} 重叠=${severeOverlap}/120`);
  assert.ok(qS >= 30, `南侧正面应保留稳固压迫群 (>=30)，实测 ${qS}`);
  assert.ok(qE >= 25, `东侧翼合围人数应 >=25，实测 ${qE}`);
  assert.ok(qW >= 25, `西侧翼合围人数应 >=25，实测 ${qW}`);
  assert.ok(qN >= 20, `北侧绕后人数应 >=20，实测 ${qN}`);
  assert.ok(rear >= 6, `车尾远端 (z>3.5m) 合围人数应 >=6，实测 ${rear}`);
  assert.ok(activeSectors >= 7, `8 个 45° 扇区至少应覆盖 7 个，实测 ${activeSectors}/8`);
  assert.equal(insideTank, 0, `360° 切线合围严禁穿入坦克车体，实测 ${insideTank}`);
  assert.ok(overlapRatio < 0.015, `<0.65m 重度重叠占比应 <1.5%，实测 ${(overlapRatio * 100).toFixed(2)}%`);
  engine.dispose();
});

test('SCAV-78 Runner 速度提前量斜插截击：追击 12 m/s 机动载具时 Runner 抢占前方走廊、Walker 居中压阵且迎头不反向', () => {
  const bounds = {minX: -200, maxX: 200, minZ: -200, maxZ: 200};
  const walkerIdx = HORDE_ROLE_TABLE.findIndex(r => r.family === 'walker');
  const runnerIdx = HORDE_ROLE_TABLE.findIndex(r => r.family === 'runner');
  assert.ok(walkerIdx >= 0 && runnerIdx >= 0, '应同时存在 walker 与 runner 族');

  // A. 20 对并置 Runner / Walker 追击沿 +X 以 12 m/s 横穿的机动载具
  const pts = [];
  for (let i = 0; i < 20; i++) {
    const baseX = -8 + (i % 5) * 4.0;
    const baseZ = -22 - Math.floor(i / 5) * 2.5;
    pts.push({x: baseX, z: baseZ, role: runnerIdx});
    pts.push({x: baseX, z: baseZ - 1.1, role: walkerIdx});
  }
  const {engine, state} = makeFixture(pts, {}, bounds);
  for (let i = 0; i < 40; i++) state.phase[i] = 0.25;
  const veh = {
    id: 'ifv_lead_78', combatUnitId: 7806, x: -12, y: 0, z: 0,
    vx: 12, vz: 0, speedMps: 12, yaw: Math.PI / 2,
    halfWidthM: 1.5, halfLengthM: 3.0, kind: 'ground', active: true, alive: true,
  };
  let runnerVxSum = 0, walkerVxSum = 0, samples = 0;
  for (let s = 0; s < 60; s++) {
    veh.x = -12 + s * 12 * FIXED_DT;
    engine.submitTargets([veh]);
    engine.stepFixed();
    if (s >= 15 && s <= 45) {
      let rvx = 0, wvx = 0;
      for (let i = 0; i < 20; i++) {
        rvx += state.vx[i * 2];
        wvx += state.vx[i * 2 + 1];
      }
      runnerVxSum += rvx / 20;
      walkerVxSum += wvx / 20;
      samples++;
    }
  }
  let rxEnd = 0, wxEnd = 0;
  for (let i = 0; i < 20; i++) {
    rxEnd += state.x[i * 2];
    wxEnd += state.x[i * 2 + 1];
  }
  const runnerEndX = rxEnd / 20;
  const walkerEndX = wxEnd / 20;
  const runnerAvgVx = runnerVxSum / samples;
  const walkerAvgVx = walkerVxSum / samples;
  console.log(`# SCAV-78 斜插截击回归: runnerEndX=${runnerEndX.toFixed(2)}m walkerEndX=${walkerEndX.toFixed(2)}m lead=${(runnerEndX - walkerEndX).toFixed(2)}m runnerVx=${runnerAvgVx.toFixed(2)} walkerVx=${walkerAvgVx.toFixed(2)}`);
  assert.ok(runnerEndX - walkerEndX >= 2.0,
    `末态 Runner 应明显抢占载具运动前方位置 (deltaX >= 2.0m)，实测 ${(runnerEndX - walkerEndX).toFixed(2)}m`);
  assert.ok(runnerAvgVx - walkerAvgVx >= 1.0,
    `窗口内 Runner 前向截击横速应显著领先 Walker (>=1.0m/s)，实测 ${(runnerAvgVx - walkerAvgVx).toFixed(2)}m/s`);
  assert.ok(Math.abs(walkerAvgVx) < 1.2,
    `Walker 应保持正面压阵而不跟风大幅斜插 (|vx|<1.2m/s)，实测 ${walkerAvgVx.toFixed(2)}m/s`);
  engine.dispose();

  // B. 迎头前向半球守卫：载具以 18 m/s 迎面直冲前方走廊内 Runner 时绝不转身背跑
  const ptsHeadOn = [];
  for (let i = 0; i < 10; i++) {
    ptsHeadOn.push({
      x: -2.3 + (i % 5) * 1.15,
      z: -10.0 - Math.floor(i / 5) * 1.8,
      role: runnerIdx,
    });
  }
  const fixHeadOn = makeFixture(ptsHeadOn, {}, bounds);
  const headOnVeh = {
    id: 'ifv_headon_78', combatUnitId: 7807, x: 0, y: 0, z: 0,
    vx: 0, vz: -18, speedMps: 18, yaw: Math.PI,
    halfWidthM: 1.5, halfLengthM: 3.0, kind: 'ground', active: true, alive: true,
  };
  for (let s = 0; s < 3; s++) {
    headOnVeh.z = Math.max(-2.0, -s * 18 * FIXED_DT);
    fixHeadOn.engine.submitTargets([headOnVeh]);
    fixHeadOn.engine.stepFixed();
    for (let i = 0; i < 10; i++) {
      if (fixHeadOn.state.state[i] === CHASE) {
        assert.ok(fixHeadOn.state.vz[i] >= -0.05,
          `第 ${s + 1} 步第 ${i} 号 Runner 迎头截击不得转身背跑 (vz >= -0.05)，实测 ${fixHeadOn.state.vz[i].toFixed(3)}`);
      }
    }
  }
  fixHeadOn.engine.dispose();
});

test('SCAV-79 8邻域斜向流场与拐角视线拉直：绕机库路径逼近欧氏最短线、具备真实斜向步态且零穿墙', () => {
  const bounds = {minX: -125, maxX: 125, minZ: -125, maxZ: 125};
  // 机场机库障碍横亘在起点 (-32, -22) 与目标 (32, 22) 之间，需绕过北侧拐角 (0, 6)
  const hangar = box('机库A', 0, -14, 4.0, 18.0);
  const {engine, state} = makeFixture([{x: -32, z: -22, role: 0}], {getObbsInBounds: () => [hangar]}, bounds);
  engine.emitSound({id: 7901, kind: 'decoy', x: 32, z: 22, radiusM: 300, durationSec: 60});

  let pathLen = 0;
  let diagSteps = 0;
  let moveSteps = 0;
  let sharpTurns = 0;
  let prevDirX = 0, prevDirZ = 0;
  let px = state.x[0], pz = state.z[0];
  let reached = false;
  for (let s = 0; s < 1400; s++) {
    engine.stepFixed();
    checkMove(state, 0, [hangar]);
    const dx = state.x[0] - px, dz = state.z[0] - pz;
    const stepLen = Math.hypot(dx, dz);
    if (stepLen > 1e-3) {
      pathLen += stepLen;
      moveSteps++;
      const ux = dx / stepLen, uz = dz / stepLen;
      // 真实斜向移动（非纯正交轴向移动）
      if (Math.abs(ux) > 0.25 && Math.abs(uz) > 0.25) diagSteps++;
      if (prevDirX !== 0 || prevDirZ !== 0) {
        if (ux * prevDirX + uz * prevDirZ < 0.70) sharpTurns++;
      }
      prevDirX = ux;
      prevDirZ = uz;
    }
    px = state.x[0];
    pz = state.z[0];
    if (Math.hypot(px - 32, pz - 22) < 0.85) {
      reached = true;
      break;
    }
  }
  // 绕过北角 (4.5, 4.8) 的理想欧氏最短折线长度约 77.6m；纯 4 邻域曼哈顿折线通常 >= 104m
  const optimalCornerLen = Math.hypot(-4.5 - (-32), 5.0 - (-22)) + 9.0 + Math.hypot(32 - 4.5, 22 - 5.0);
  const ratio = pathLen / optimalCornerLen;
  const diagRatio = moveSteps > 0 ? diagSteps / moveSteps : 0;
  console.log(`# SCAV-79 机库斜向绕行: pathLen=${pathLen.toFixed(2)}m optimal=${optimalCornerLen.toFixed(2)}m ratio=${ratio.toFixed(3)} diagRatio=${(diagRatio * 100).toFixed(1)}% sharpTurns=${sharpTurns}`);
  assert.ok(reached, `应顺利绕过机库抵达目标 (32,22)，末位置 (${px.toFixed(2)}, ${pz.toFixed(2)})`);
  assert.ok(ratio < 1.15, `8 邻域+视线拉直路径应逼近欧氏最短线 (ratio < 1.15)，实测 ${ratio.toFixed(3)}`);
  assert.ok(diagRatio > 0.55, `斜向步态占比应 > 55% 以消除直角阶梯，实测 ${(diagRatio * 100).toFixed(1)}%`);
  assert.ok(sharpTurns <= 6, `拐角拉直后急折次数应 <= 6，实测 ${sharpTurns}`);
  engine.dispose();
});

test('SCAV-79 对角防穿角硬校验：棋盘对角贴角双 OBB 严禁斜穿尖角缝隙，必须合法外绕抵达', () => {
  const bounds = {minX: -125, maxX: 125, minZ: -125, maxZ: 125};
  // 两栋建筑在原点 (0,0) 处形成棋盘对角尖角零宽夹缝（NE:[0,14]x[0,14], SW:[-14,0]x[-14,0]）
  const pinchWalls = [
    box('对角东北楼', 7, 7, 7, 7),
    box('对角西南楼', -7, -7, 7, 7),
  ];
  const {engine, state} = makeFixture([{x: -10, z: 10, role: 0}], {getObbsInBounds: () => pinchWalls}, bounds);
  engine.emitSound({id: 7902, kind: 'decoy', x: 10, z: -10, radiusM: 300, durationSec: 60});

  let minPinchDist = Infinity;
  let reached = false;
  for (let s = 0; s < 1200; s++) {
    engine.stepFixed();
    checkMove(state, 0, pinchWalls);
    const dPinch = Math.hypot(state.x[0], state.z[0]);
    if (dPinch < minPinchDist) minPinchDist = dPinch;
    if (Math.hypot(state.x[0] - 10, state.z[0] - (-10)) < 1.0) {
      reached = true;
      break;
    }
  }
  console.log(`# SCAV-79 对角防穿角: reached=${reached} minPinchDist=${minPinchDist.toFixed(2)}m`);
  assert.ok(reached, `应从建筑外侧绕行抵达 (10,-10)，末位置 (${state.x[0].toFixed(2)}, ${state.z[0].toFixed(2)})`);
  assert.ok(minPinchDist > 2.5, `绝不允许斜穿原点 (0,0) 尖角夹缝 (minPinchDist > 2.5m)，实测 ${minPinchDist.toFixed(2)}m`);
  engine.dispose();
});

test('SCAV-79 大群跨125m城区块建场平滑过渡：200只跨越未建场城区无成片IDLE停顿且零穿墙', () => {
  const bounds = {minX: -250, maxX: 250, minZ: -125, maxZ: 125};
  const cityWalls = [
    box('西区仓库', -118, 6, 4, 24),
    box('中区机库1', -40, -18, 6, 22),
    box('中区机库2', 20, 20, 6, 22),
    box('东区厂房', 110, -8, 5, 26),
  ];
  const pts = [];
  for (let i = 0; i < 200; i++) {
    pts.push({x: -185 + (i % 20) * 1.6, z: -15 + Math.floor(i / 20) * 3.0, role: i % 7});
  }
  const {engine, state} = makeFixture(pts, {getObbsInBounds: () => cityWalls}, bounds);
  engine.emitSound({id: 7903, kind: 'decoy', x: 185, z: 0, radiusM: 600, durationSec: 90});

  let peakIdleRatio = 0;
  let wallClips = 0;
  for (let s = 1; s <= 360; s++) {
    engine.stepFixed();
    let idleFrozen = 0;
    for (let i = 0; i < state.count; i++) {
      for (const w of cityWalls) {
        if (Math.abs(state.x[i] - w.center[0]) < w.halfExtents[0] - 0.05 &&
            Math.abs(state.z[i] - w.center[2]) < w.halfExtents[2] - 0.05) {
          wallClips++;
        }
      }
      if (state.clipCode[i] === HORDE_CLIPS.IDLE && state.speed[i] < 0.05) idleFrozen++;
    }
    if (s >= 20) {
      const r = idleFrozen / state.count;
      if (r > peakIdleRatio) peakIdleRatio = r;
    }
  }
  let sumX = 0;
  for (let i = 0; i < state.count; i++) sumX += state.x[i];
  const avgX = sumX / state.count;
  const stats = engine.getStats();
  console.log(`# SCAV-79 跨块平滑推进: avgX=${avgX.toFixed(1)}m peakIdleRatio=${(peakIdleRatio * 100).toFixed(1)}% builds=${stats.cacheBuilds} clips=${wallClips}`);
  assert.equal(wallClips, 0, `200 只跨块冲锋不得穿墙，实测 ${wallClips}`);
  assert.ok(stats.cacheBuilds >= 4, `应动态触发跨块网格与距离场构建 (>=4)，实测 ${stats.cacheBuilds}`);
  assert.ok(peakIdleRatio < 0.15, `跨块建场期成片 IDLE 停顿占比应 < 15%，实测 ${(peakIdleRatio * 100).toFixed(1)}%`);
  assert.ok(avgX > -140, `大群应持续跨过西区仓库推进 (avgX > -140m)，实测 ${avgX.toFixed(1)}m`);
  engine.dispose();
});

test('SCAV-79 高刷 submitTargets 锚点保真：120Hz 每步 4 次提交低速车不低估速度并正常触发拐角追击', () => {
  const wall = box('高频拐角墙', 0, 0, 0.5, 20.0);
  const bounds = {minX: -60, maxX: 60, minZ: -60, maxZ: 60};
  const {engine, state} = makeFixture([{x: -14, z: 20.8}], {getObbsInBounds: () => [wall]}, bounds);
  // 模拟无显式 vx/vz 且以 2.4 m/s 慢行并按 4× 渲染帧频调用 submitTargets 的真实 /play 场景
  const slowCar = {
    id: 'slow_ifv_144hz', combatUnitId: 7904, x: 4, y: 0, z: 21.6,
    yaw: Math.PI, kind: 'ground', active: true, alive: true,
  };
  let curZ = 21.6;
  for (let s = 0; s < 12; s++) {
    for (let f = 0; f < 4; f++) {
      curZ -= (2.4 * FIXED_DT) / 4;
      slowCar.z = curZ;
      engine.submitTargets([slowCar]);
    }
    engine.stepFixed();
  }
  assert.equal(state.state[0], CHASE, '进入拐角盲区前应锁定低速载具');
  let sawSearch = false;
  let searchGoalZ = NaN;
  let lostAtZ = NaN;
  for (let s = 0; s < 90; s++) {
    for (let f = 0; f < 4; f++) {
      if (curZ > 15.0) curZ -= (2.4 * FIXED_DT) / 4;
      slowCar.z = curZ;
      engine.submitTargets([slowCar]);
    }
    engine.stepFixed();
    if (state.state[0] === SEARCH) {
      sawSearch = true;
      searchGoalZ = state.targetZ[0];
      lostAtZ = curZ;
      break;
    }
  }
  assert.ok(sawSearch, '低速车绕过墙角断视线后应进入 SEARCH');
  assert.ok(searchGoalZ < lostAtZ - 3.0, `高刷同 tick 锚点修复后，2.4 m/s 低速车仍应正确外推拐角目标 (searchGoalZ < ${(lostAtZ - 3.0).toFixed(2)})，实测 ${searchGoalZ.toFixed(2)} (lostAtZ=${lostAtZ.toFixed(2)})`);
  engine.dispose();
});

test('SCAV-80 地形坡度减速：陡坡上坡明显减速、下坡微制动、平缓微坡保持原速且绝不卡死', () => {
  const bounds = {minX: -120, maxX: 120, minZ: -120, maxZ: 120};
  const makeSlopeEnv = (grade) => {
    const ny = 1 / Math.hypot(1, grade);
    return {
      sampleSupport(x, z, _refY, out) {
        out.y = x * grade;
        out.role = 1;
        out.normalY = ny;
        out.waterDepth = 0;
        return true;
      },
      getObbsInBounds: () => [],
    };
  };
  const measureTrip = (grade, startX, goalX) => {
    const env = makeSlopeEnv(grade);
    const {engine, state} = makeFixture([{x: startX, y: startX * grade, z: 0, role: 0}], env, bounds);
    engine.emitSound({id: 8001, kind: 'decoy', x: goalX, z: 0, radiusM: 300, durationSec: 60});
    let speedSum = 0, speedSamples = 0, reached = false;
    for (let s = 0; s < 1200; s++) {
      engine.stepFixed();
      if (s >= 15 && Math.abs(state.x[0] - goalX) > 2.5) {
        speedSum += state.speed[0];
        speedSamples++;
      }
      if (Math.hypot(state.x[0] - goalX, state.z[0]) < 0.85) {
        reached = true;
        break;
      }
    }
    engine.dispose();
    return {reached, avgSpeed: speedSamples > 0 ? speedSum / speedSamples : 0};
  };

  // 平地 (0°)、微坡 (grade=0.10, normalY=0.995 >= 0.96)、陡坡 (grade=0.78, normalY=0.788 ≈ 38°) 上/下坡对照
  const flat = measureTrip(0.0, -25, 25);
  const gentle = measureTrip(0.10, -25, 25);
  const uphill = measureTrip(0.78, -25, 25);
  const downhill = measureTrip(0.78, 25, -25);
  console.log(`# SCAV-80 坡度移速对照: flat=${flat.avgSpeed.toFixed(2)} gentle=${gentle.avgSpeed.toFixed(2)} uphill=${uphill.avgSpeed.toFixed(2)} downhill=${downhill.avgSpeed.toFixed(2)} m/s`);
  assert.ok(flat.reached && gentle.reached && uphill.reached && downhill.reached, '平地/微坡/陡坡上下行均必须无卡死抵达终点');
  assert.ok(Math.abs(gentle.avgSpeed - flat.avgSpeed) < 0.05, `微坡 (normalY>=0.96) 应保持原速，flat=${flat.avgSpeed.toFixed(2)} gentle=${gentle.avgSpeed.toFixed(2)}`);
  assert.ok(uphill.avgSpeed < flat.avgSpeed * 0.80, `陡坡上坡应明显减速 (<80% 平地速)，实测 ${(uphill.avgSpeed / flat.avgSpeed * 100).toFixed(1)}%`);
  assert.ok(uphill.avgSpeed > flat.avgSpeed * 0.50, `陡坡上坡应保留足够动力不卡死 (>50% 平地速)，实测 ${(uphill.avgSpeed / flat.avgSpeed * 100).toFixed(1)}%`);
  assert.ok(downhill.avgSpeed > uphill.avgSpeed + 0.25 && downhill.avgSpeed < flat.avgSpeed * 0.96,
    `陡坡下坡应快于上坡且略慢于平地 (uphill=${uphill.avgSpeed.toFixed(2)} < downhill=${downhill.avgSpeed.toFixed(2)} < flat=${flat.avgSpeed.toFixed(2)})`);
});

test('SCAV-80 深水绕行与浅水涉水减速/干路偏好：深水严格禁入经干桥绕行，浅水减速并优先绕行干地', () => {
  const bounds = {minX: -125, maxX: 125, minZ: -125, maxZ: 125};
  // A. 深水河道 (x∈[-8,8], waterDepth=0.85, role=5) + 北侧干桥 (z∈[16,26], role=2)
  const riverEnv = {
    sampleSupport(x, z, _refY, out) {
      const inRiverBand = Math.abs(x) <= 8;
      const onBridge = z >= 16 && z <= 26;
      out.y = 0;
      out.normalY = 1;
      if (inRiverBand && !onBridge) {
        out.role = 5;
        out.waterDepth = 0.85;
      } else {
        out.role = onBridge && inRiverBand ? 2 : 1;
        out.waterDepth = 0;
      }
      return true;
    },
    getObbsInBounds: () => [],
  };
  const riverFix = makeFixture([{x: -24, z: 0, role: 0}], riverEnv, bounds);
  riverFix.engine.emitSound({id: 8002, kind: 'decoy', x: 24, z: 0, radiusM: 300, durationSec: 80});
  let enteredDeepWater = 0;
  let maxZSeen = -Infinity;
  let reachedBridge = false;
  for (let s = 0; s < 1600; s++) {
    riverFix.engine.stepFixed();
    const px = riverFix.state.x[0], pz = riverFix.state.z[0];
    if (pz > maxZSeen) maxZSeen = pz;
    if (Math.abs(px) <= 8 && !(pz >= 16 && pz <= 26)) enteredDeepWater++;
    if (Math.hypot(px - 24, pz) < 1.0) {
      reachedBridge = true;
      break;
    }
  }
  console.log(`# SCAV-80 深水绕桥: reached=${reachedBridge} enteredDeepWater=${enteredDeepWater} maxZ=${maxZSeen.toFixed(2)}m`);
  assert.equal(enteredDeepWater, 0, `严禁踏入深水河道，实测踩水 ${enteredDeepWater} 步`);
  assert.ok(reachedBridge, `应绕行北侧干桥抵达对岸 (24,0)，末位置 (${riverFix.state.x[0].toFixed(2)}, ${riverFix.state.z[0].toFixed(2)})`);
  assert.ok(maxZSeen >= 15.5, `路径必须绕经北侧桥面 (maxZ >= 15.5m)，实测 ${maxZSeen.toFixed(2)}m`);
  riverFix.engine.dispose();

  // B. 全宽浅水滩 (waterDepth=0.20m) 必经时显著涉水减速且不卡死
  const fordEnv = {
    sampleSupport(x, _z, _refY, out) {
      out.y = 0;
      out.role = 1;
      out.normalY = 1;
      out.waterDepth = (x >= -10 && x <= 10) ? 0.20 : 0;
      return true;
    },
    getObbsInBounds: () => [],
  };
  const fordFix = makeFixture([{x: -24, z: 0, role: 0}], fordEnv, bounds);
  fordFix.engine.emitSound({id: 8003, kind: 'decoy', x: 24, z: 0, radiusM: 300, durationSec: 60});
  let drySpeedSum = 0, dryN = 0, wetSpeedSum = 0, wetN = 0, fordReached = false;
  for (let s = 0; s < 1200; s++) {
    fordFix.engine.stepFixed();
    const px = fordFix.state.x[0], sp = fordFix.state.speed[0];
    if (px < -13 && px > -22) { drySpeedSum += sp; dryN++; }
    else if (px > -7 && px < 7) { wetSpeedSum += sp; wetN++; }
    if (Math.hypot(px - 24, fordFix.state.z[0]) < 1.0) { fordReached = true; break; }
  }
  const drySp = dryN > 0 ? drySpeedSum / dryN : 0;
  const wetSp = wetN > 0 ? wetSpeedSum / wetN : 0;
  console.log(`# SCAV-80 浅水涉水减速: dry=${drySp.toFixed(2)}m/s wet=${wetSp.toFixed(2)}m/s ratio=${(wetSp / Math.max(0.01, drySp) * 100).toFixed(1)}% reached=${fordReached}`);
  assert.ok(fordReached, '浅水滩必经时应稳步涉水抵达终点，不得卡死');
  assert.ok(wetN > 20 && wetSp < drySp * 0.68 && wetSp > drySp * 0.42,
    `0.20m 浅水应明显减速 (42%~68% 干地速)，实测 wet=${wetSp.toFixed(2)} / dry=${drySp.toFixed(2)}`);
  fordFix.engine.dispose();

  // C. 局部浅水洼 (x∈[-8,8], z∈[-5,5], waterDepth=0.22m) 存在干地绕行路径时，加权流场主动偏向干地绕过水洼
  const puddleEnv = {
    sampleSupport(x, z, _refY, out) {
      out.y = 0;
      out.role = 1;
      out.normalY = 1;
      out.waterDepth = (Math.abs(x) <= 8 && Math.abs(z) <= 5) ? 0.22 : 0;
      return true;
    },
    getObbsInBounds: () => [],
  };
  const puddleFix = makeFixture([{x: -18, z: 0, role: 0}], puddleEnv, bounds);
  puddleFix.engine.emitSound({id: 8004, kind: 'decoy', x: 18, z: 0, radiusM: 300, durationSec: 60});
  let maxAbsZ = 0, puddleReached = false;
  for (let s = 0; s < 1000; s++) {
    puddleFix.engine.stepFixed();
    const absZ = Math.abs(puddleFix.state.z[0]);
    if (absZ > maxAbsZ) maxAbsZ = absZ;
    if (Math.hypot(puddleFix.state.x[0] - 18, puddleFix.state.z[0]) < 1.0) { puddleReached = true; break; }
  }
  console.log(`# SCAV-80 浅水洼干路偏好: maxAbsZ=${maxAbsZ.toFixed(2)}m reached=${puddleReached}`);
  assert.ok(puddleReached, '绕过浅水洼应顺利抵达终点');
  assert.ok(maxAbsZ > 4.2, `遇到局部浅水洼应经加权流场向干岸绕行 (maxAbsZ > 4.2m)，实测 ${maxAbsZ.toFixed(2)}m`);
  puddleFix.engine.dispose();
});

test('SCAV-80 重型弹坑泥泞联动：泥地重坑核心区显著减速、出坑恢复原速、混凝土坑阻力较轻且清零即时生效', () => {
  const bounds = {minX: -120, maxX: 120, minZ: -120, maxZ: 120};
  const runCraterPass = (minScale) => {
    const {engine, state} = makeFixture([{x: -28, z: 0, role: 0}], {}, bounds);
    // 模拟重型弹坑 (r=12m, coreR=10.2m, outerR=14.4m) 落于路径正中 (0,0)
    const buf = new Float32Array([0, 0, 10.2 * 10.2, 14.4 * 14.4, minScale]);
    const synced = engine.syncMudCraters(buf, 1, 1);
    assert.equal(synced, 1);
    assert.equal(engine.getStats().mudCraterCount, 1);
    engine.emitSound({id: 8005, kind: 'decoy', x: 30, z: 0, radiusM: 300, durationSec: 60});
    let preSum = 0, preN = 0, coreSum = 0, coreN = 0, postSum = 0, postN = 0, reached = false;
    for (let s = 0; s < 1200; s++) {
      engine.stepFixed();
      const px = state.x[0], sp = state.speed[0];
      if (px > -25 && px < -16) { preSum += sp; preN++; }
      else if (px > -8 && px < 8) { coreSum += sp; coreN++; }
      else if (px > 16 && px < 26) { postSum += sp; postN++; }
      if (Math.hypot(px - 30, state.z[0]) < 1.0) { reached = true; break; }
    }
    // 验证清空弹坑后计数即时归零
    assert.equal(engine.syncMudCraters(null, 0, 2), 0);
    assert.equal(engine.getStats().mudCraterCount, 0);
    engine.dispose();
    return {
      reached,
      pre: preN > 0 ? preSum / preN : 0,
      core: coreN > 0 ? coreSum / coreN : 0,
      post: postN > 0 ? postSum / postN : 0,
    };
  };

  const mud = runCraterPass(0.45);
  const concrete = runCraterPass(0.72);
  console.log(`# SCAV-80 重型弹坑泥泞: mud(pre=${mud.pre.toFixed(2)} core=${mud.core.toFixed(2)} post=${mud.post.toFixed(2)}) concrete(core=${concrete.core.toFixed(2)}) m/s`);
  assert.ok(mud.reached && concrete.reached, '重型泥坑与硬化弹坑均必须顺利穿行不得卡死');
  assert.ok(mud.core < mud.pre * 0.55 && mud.core > mud.pre * 0.36,
    `重型泥坑核心区应减速至约 45% (36%~55%)，实测 ${(mud.core / mud.pre * 100).toFixed(1)}%`);
  assert.ok(mud.post > mud.pre * 0.94, `离开弹坑后移速应恢复至原速 (>94%)，实测 ${(mud.post / mud.pre * 100).toFixed(1)}%`);
  assert.ok(concrete.core > mud.core + 0.45 && concrete.core < concrete.pre * 0.80,
    `重型混凝土弹坑阻力应轻于泥坑且仍具可感知减速，mud=${mud.core.toFixed(2)} concrete=${concrete.core.toFixed(2)} pre=${concrete.pre.toFixed(2)}`);
});

test('SCAV-96 声源严格分层优先级：有效区内高优先声源稳压贴脸低优先爆点，四级阶梯切音及外缘 12% 回落保底', () => {
  const bounds = {minX: -400, maxX: 400, minZ: -400, maxZ: 400};

  // A. 15m 贴脸爆炸 vs 150m 外重炮枪声：枪声位于有效区（norm=0.531 >= 0.12），严格压制脚下爆炸
  const fixA = makeFixture([{x: 0, z: 0}], {}, bounds);
  fixA.engine.emitSound({id: 9601, kind: 'explosion', x: 0, z: 15, radiusM: 300, weight: 0.85, durationSec: 6});
  steps(fixA.engine, 2);
  assert.equal(fixA.state.soundId[0], 9601, '仅有爆炸时应锁定 15m 爆炸声源');
  fixA.engine.emitSound({id: 9602, kind: 'gunfire', x: 150, z: 0, radiusM: 320, weight: 0.85, durationSec: 8});
  steps(fixA.engine, 1);
  assert.equal(fixA.state.soundId[0], 9602, '150m 枪声进入后应立即抢占已锁定的 15m 爆炸（不被低级迟滞卡住）');
  steps(fixA.engine, 25);
  assert.ok(fixA.state.x[0] > 1.2 && fixA.state.z[0] < 1.5,
    `丧尸应朝东方炮口 (150,0) 推进而非北侧弹坑 (0,15)，实测 (${fixA.state.x[0].toFixed(2)}, ${fixA.state.z[0].toFixed(2)})`);
  fixA.engine.dispose();

  // B. 同帧四级阶梯压制：ENGINE(20m) < EXPLOSION(15m) < GUNFIRE(150m) < DECOY(180m)
  const fixB = makeFixture([{x: 0, z: 0}], {}, bounds);
  fixB.engine.emitSound({id: 9611, kind: 'engine', x: 20, z: 0, radiusM: 145, weight: 0.62, durationSec: 3});
  fixB.engine.stepFixed();
  assert.equal(fixB.state.soundId[0], 9611);
  fixB.engine.emitSound({id: 9612, kind: 'explosion', x: 0, z: 15, radiusM: 300, weight: 0.85, durationSec: 6});
  fixB.engine.stepFixed();
  assert.equal(fixB.state.soundId[0], 9612, 'P2 爆炸压制 P1 引擎');
  fixB.engine.emitSound({id: 9613, kind: 'gunfire', x: 150, z: 0, radiusM: 320, weight: 0.85, durationSec: 8});
  fixB.engine.stepFixed();
  assert.equal(fixB.state.soundId[0], 9613, 'P3 有效枪声压制 P2 爆炸');
  fixB.engine.emitSound({id: 9614, kind: 'decoy', x: -180, z: 0, radiusM: 360, weight: 1.0, durationSec: 12});
  fixB.engine.stepFixed();
  assert.equal(fixB.state.soundId[0], 9614, 'P4 有效诱饵压制 P3 枪声');
  fixB.engine.dispose();

  // C. 外缘 12% 极微弱保底：340m/360m 边缘诱饵（norm=0.056<0.12 -> effTier=0）不压过 80m/240m 有效枪声（effTier=3）
  const fixC = makeFixture([{x: 0, z: 0}], {}, bounds);
  fixC.engine.emitSound({id: 9621, kind: 'decoy', x: 0, z: 340, radiusM: 360, weight: 1.0, durationSec: 8});
  fixC.engine.emitSound({id: 9622, kind: 'gunfire', x: 80, z: 0, radiusM: 240, weight: 0.85, durationSec: 8});
  fixC.engine.stepFixed();
  assert.equal(fixC.state.soundId[0], 9622, '声场外缘 12% 极微弱诱饵不得抢走有效近中距枪声');
  fixC.engine.dispose();
});

test('SCAV-96 大型载具动态视距加成：MBT 正前 75m / 侧翼 48m / 背向 24m 直视锁定与隔墙守卫，小目标保持 42/28/16m', () => {
  const bounds = {minX: -160, maxX: 160, minZ: -160, maxZ: 160};
  const mbtBase = {
    id: 'mbt_vision_96', combatUnitId: 9630, y: 0,
    halfWidthM: 2.1, halfLengthM: 4.5, yaw: 0, kind: 'tank', active: true, alive: true,
  };
  const mbtCases = [
    ['MBT 正前 75m 发现（表面距 70.5m）', {...mbtBase, x: 0, z: 75}, true],
    ['MBT 正前 92m 超视距不触发', {...mbtBase, x: 0, z: 92}, false],
    ['MBT 侧翼 48m 发现', {...mbtBase, x: 48, z: 0}, true],
    ['MBT 侧翼 60m 超侧视不触发', {...mbtBase, x: 60, z: 0}, false],
    ['MBT 背向 24m 发现', {...mbtBase, x: 0, z: -24}, true],
    ['MBT 背向 36m 超后视不触发', {...mbtBase, x: 0, z: -36}, false],
  ];
  for (const [label, target, expectChase] of mbtCases) {
    const {engine, state} = makeFixture([{x: 0, z: 0}], {}, bounds);
    state.yaw[0] = 0;
    engine.submitTargets([target]);
    steps(engine, expectChase ? 2 : 10);
    if (expectChase) {
      assert.equal(state.state[0], CHASE, `${label}：应进入 CHASE`);
      assert.equal(state.targetId[0], target.combatUnitId);
    } else {
      assert.equal(state.state[0], ROAM, `${label}：不应触发 CHASE`);
    }
    engine.dispose();
  }

  // 隔墙掩体仍严格拦截 MBT 视距并标记 IN_COVER
  const wallFix = makeFixture([{x: 0, z: 0}], {getObbsInBounds: () => [box('sight_wall', 0, 35, 8, 1)]}, bounds);
  wallFix.state.yaw[0] = 0;
  wallFix.engine.submitTargets([{...mbtBase, x: 0, z: 72}]);
  steps(wallFix.engine, 4);
  assert.equal(wallFix.state.state[0], ROAM, 'OBB 实墙遮挡时即便 72m 在大型载具视距内仍不转 CHASE');
  assert.ok(wallFix.state.flags[0] & IN_COVER, '被遮挡时应标记 IN_COVER');
  wallFix.engine.dispose();

  // 小型目标 / 诱敌桩（1.2m×1.2m，halfSpan=2.4 <= 2.8m）严格维持 42/28/16m 不越界
  const smallBase = {
    id: 'small_dummy_96', combatUnitId: 9639, y: 0,
    halfWidthM: 1.2, halfLengthM: 1.2, yaw: 0, kind: 'ground', active: true, alive: true,
  };
  for (const [label, pos, expectChase] of [
    ['小目标正前 48m 不越界', {x: 0, z: 48}, false],
    ['小目标侧翼 33m 不越界', {x: 33, z: 0}, false],
    ['小目标正前 38m 正常发现', {x: 0, z: 38}, true],
  ]) {
    const {engine, state} = makeFixture([{x: 0, z: 0}], {}, bounds);
    state.yaw[0] = 0;
    engine.submitTargets([{...smallBase, ...pos}]);
    steps(engine, expectChase ? 2 : 10);
    assert.equal(state.state[0], expectChase ? CHASE : ROAM, label);
    engine.dispose();
  }
});

test('SCAV-96+97 引擎声中距惊群 -> 进入载具扩展视距自动转 CHASE -> 强诱饵破锁闭环', () => {
  const bounds = {minX: -200, maxX: 200, minZ: -200, maxZ: 200};
  const mbt = {
    id: 'mbt_engine_97', combatUnitId: 9650, x: 0, y: 0, z: 0,
    halfWidthM: 2.1, halfLengthM: 4.5, yaw: 0, kind: 'tank', active: true, alive: true,
  };
  const {engine, state} = makeFixture([{x: 96, z: 0}, {x: 98, z: 2}, {x: 100, z: -2}], {}, bounds);
  engine.submitTargets([mbt]);
  steps(engine, 6);
  for (let i = 0; i < 3; i++) {
    assert.equal(state.state[i], ROAM, '无声源且距 MBT 96~100m（>84m 视距）时应保持静止 ROAM');
  }

  // 广播行驶重甲坦克 ENGINE 声（145m）
  engine.emitSound({id: 0x500025b2, kind: 'engine', x: 0, z: 0, radiusM: 145, weight: 0.62, durationSec: 2.0});
  steps(engine, 1);
  for (let i = 0; i < 3; i++) {
    assert.equal(state.state[i], INVESTIGATE_SOUND, '96~100m 处尸群应立即被 145m 引擎声惊醒并向坦克靠拢');
  }

  // 持续刷新引擎声推进至进入 MBT 84m 视距后自动切 CHASE
  for (let s = 0; s < 150; s++) {
    if (s % 15 === 0) {
      engine.emitSound({id: 0x500025b2, kind: 'engine', x: 0, z: 0, radiusM: 145, weight: 0.62, durationSec: 2.0});
    }
    engine.stepFixed();
  }
  let chaseCount = 0;
  for (let i = 0; i < 3; i++) {
    if (state.state[i] === CHASE && state.targetId[i] === mbt.combatUnitId) chaseCount++;
  }
  assert.equal(chaseCount, 3, `引擎声吸引进入 84m 视距后 3 只尸群应全部自动转 CHASE 扑车，实测 ${chaseCount}/3`);

  // 非贴身阶段投放强诱饵，仍可正常破锁拉偏
  engine.emitSound({id: 9660, kind: 'decoy', x: 75, z: 42, radiusM: 360, weight: 1.0, durationSec: 12});
  steps(engine, 20);
  let pulledByDecoy = 0;
  for (let i = 0; i < 3; i++) {
    if (state.state[i] === INVESTIGATE_SOUND && state.soundId[i] === 9660) pulledByDecoy++;
  }
  assert.equal(pulledByDecoy, 3, `强诱饵仍可对尚未贴身咬车的追击尸群破锁拉走，实测 ${pulledByDecoy}/3`);
  engine.dispose();
});
