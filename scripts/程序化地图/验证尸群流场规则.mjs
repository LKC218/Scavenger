import test from 'node:test';
import assert from 'node:assert/strict';
import {open, readFile} from 'node:fs/promises';
import {inflateSync} from 'node:zlib';
import {
  AIRBASE_BOUNDS, FIXED_DT, HORDE_ROLE_TABLE, HORDE_STATES, HORDE_CLIPS, HORDE_ENTITY_FLAGS,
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
  const config = validateHordeConfig({bounds: BOUNDS, population: 80});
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
    maxHp: 24.69, smokeHp: 13.58, fireHp: 6.173, usesFuelConstraint: false, canTrackedCrush: true,
  });
  assert.equal(deriveVehicleCombatStats({hp: 0}, tank).maxHp, 20, '型号优先于原型');
  assert.equal(deriveVehicleCombatStats({hp: NaN}, {archetype: 'recon'}).maxHp, 10);
  assert.equal(deriveVehicleCombatStats({}, {slug: 'US_M1151'}).canTrackedCrush, false);
  assert.equal(deriveVehicleCombatStats({}, {...tank, role: 'helicopter'}).canTrackedCrush, false);
  assert.equal(deriveVehicleCombatStats({}, {...tank, role: 'fixed_wing'}).canTrackedCrush, false);
  assert.deepEqual(deriveVehicleCombatStats({}, {slug: 'US_A10'}), {
    maxHp: 30, smokeHp: 16.5, fireHp: 7.5, usesFuelConstraint: true, canTrackedCrush: false,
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
