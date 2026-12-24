// SCAV-152 纯 Node 自动化验收：覆盖上限护栏、地面寻路贴地、全状态机、四档骨骼 LOD、战损殉爆、零泄漏销毁及 P0/P1/P2 全量回归。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import {
  SPECIAL_UNIT_SLUGS,
  SPECIAL_UNIT_RUNTIME_CAPS,
  SPECIAL_ANIM_CLIPS as C,
  SPECIAL_UNIT_LIFECYCLE as L,
  computeGaitTimeScale,
} from '../../src/程序化地图/特殊战备契约.mjs';
import {
  SPECIAL_DAMAGE_TIERS,
  selectNozzleNodes,
  createSpecialUnitController,
  createSpecialUnitPool,
} from '../../src/程序化地图/特殊战备运行池.mjs';

const SLUG = SPECIAL_UNIT_SLUGS.ZHONGYA_04_FLAME;
const DT_60 = 1 / 60;

function near(actual, expected, eps = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= eps, `期望 ${actual} 接近 ${expected}（允许误差 ${eps}）`);
}

function stepFrames(target, frames, dt = DT_60, opts = undefined) {
  for (let i = 0; i < frames; i += 1) {
    target.step(dt, opts);
  }
}

test('同场 6 台上限严格拦截、非法型号拒绝与移除/阵亡后可补位', () => {
  const ctrl = createSpecialUnitController();
  const bad = ctrl.spawnUnit({ slug: 'US_M1A2' });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'unsupported_slug');

  const ids = [];
  for (let i = 0; i < SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField; i += 1) {
    const r = ctrl.spawnUnit({ unitId: `bot_${i + 1}`, slug: SLUG, x: i * 4, z: 0 });
    assert.equal(r.ok, true);
    assert.equal(r.activeCount, i + 1);
    ids.push(r.unitId);
  }
  assert.equal(ctrl.hasCapacity(1), false);
  assert.equal(ctrl.getRemainingCapacity(), 0);

  const overflow = ctrl.spawnUnit({ unitId: 'bot_7', slug: SLUG, x: 30, z: 0 });
  assert.deepEqual(overflow, {
    ok: false,
    reason: 'cap_reached',
    cap: SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField,
    activeCount: 6,
  });

  assert.equal(ctrl.removeUnit(ids[0]), true);
  assert.equal(ctrl.getActiveCount(), 5);
  assert.equal(ctrl.hasCapacity(1), true);
  const refill = ctrl.spawnUnit({ unitId: 'bot_7', slug: SLUG, x: 30, z: 0 });
  assert.equal(refill.ok, true);
  assert.equal(refill.activeCount, 6);

  assert.equal(ctrl.removeUnit(ids[1]), true);
  const dup = ctrl.spawnUnit({ unitId: 'bot_7', slug: SLUG });
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'duplicate_unit_id');
});

test('航点寻路移动、坡面贴地防穿地、平滑角速度转向与四足步频 timeScale 联动', () => {
  const terrainY = (x, z) => 12 + 0.12 * x + 0.18 * z + 0.35 * Math.sin(x * 0.25) * Math.cos(z * 0.25);
  const ctrl = createSpecialUnitController({ sampleTerrainY: terrainY });
  const { unitId } = ctrl.spawnUnit({ unitId: 'walker_1', slug: SLUG, x: 0, z: 0, yaw: 0 });
  const u = ctrl.getUnit(unitId);

  const cmd = ctrl.setWaypoints(unitId, [{ x: 14, z: 4 }, { x: 14, z: 22 }], { facingYaw: Math.PI * 0.5 });
  assert.equal(cmd.ok, true);
  assert.equal(cmd.waypointCount, 2);

  let maxObservedSpeed = 0, maxYawRateObserved = 0;
  let sawLowGait = false, sawMidGait = false, sawHighGait = false;
  let prevYaw = u.yaw;

  for (let i = 0; i < 900; i += 1) {
    ctrl.step(DT_60);
    assert.ok(u.y + 1e-6 >= terrainY(u.x, u.z), `第 ${i} 帧穿地：y=${u.y} < terrain=${terrainY(u.x, u.z)}`);
    assert.ok(Math.abs(u.pitch) <= 0.48 + 1e-6 && Math.abs(u.roll) <= 0.48 + 1e-6);

    let dYaw = u.yaw - prevYaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw <= -Math.PI) dYaw += Math.PI * 2;
    maxYawRateObserved = Math.max(maxYawRateObserved, Math.abs(dYaw) / DT_60);
    prevYaw = u.yaw;

    maxObservedSpeed = Math.max(maxObservedSpeed, u.speedMps);
    if (u.animState.lifecycle === L.MOVING) {
      assert.equal(u.animState.clipName, C.PATROL);
      near(u.animState.timeScale, computeGaitTimeScale(u.speedMps), 1e-9);
      if (u.speedMps > 0.3 && u.speedMps < u.profile.locomotion.maxSpeedMps * 0.45) sawLowGait = true;
      if (u.speedMps >= u.profile.locomotion.maxSpeedMps * 0.45 && u.speedMps < u.profile.locomotion.maxSpeedMps * 0.85) sawMidGait = true;
      if (u.speedMps >= u.profile.locomotion.maxSpeedMps * 0.85) sawHighGait = true;
    }
  }

  assert.ok(maxYawRateObserved <= u.profile.locomotion.turnRateRadPerSec + 1e-5);
  assert.ok(maxObservedSpeed > u.profile.locomotion.maxSpeedMps * 0.82 && maxObservedSpeed <= u.profile.locomotion.maxSpeedMps + 1e-6);
  assert.ok(sawLowGait && sawMidGait && sawHighGait, '应覆盖低/中/高速四足步频区间');
  assert.ok(Math.hypot(u.x - 14, u.z - 22) <= 0.85, `未到达最终航点: (${u.x.toFixed(2)}, ${u.z.toFixed(2)})`);
  near(u.speedMps, 0, 1e-4);
  assert.ok(u.animState.lifecycle === L.IDLE || u.animState.lifecycle === L.SCANNING);
  near(u.yaw, Math.PI * 0.5, 1e-3);
  assert.ok(Math.abs(u.pitch) > 0.01 || Math.abs(u.roll) > 0.01, '斜坡地形应产生非零贴地姿态角');
});

test('吊运→落地唤醒→弹跳自检（含指令打断）→待机→天线扫描→开火喷射/过热停喷与冷却恢复全状态机', () => {
  const ctrl = createSpecialUnitController({ sampleTerrainY: () => 5 });
  const { unitId: idA } = ctrl.spawnUnit({ unitId: 'zy_a', slug: SLUG, x: 0, y: 20, z: 0, slung: true });
  const { unitId: idB } = ctrl.spawnUnit({ unitId: 'zy_b', slug: SLUG, x: 10, y: 20, z: 0, slung: true });
  const uA = ctrl.getUnit(idA), uB = ctrl.getUnit(idB);

  ctrl.setSlungPose(idA, { x: 2, y: 18, z: 3, yaw: 0.4, pitch: 0.1, roll: -0.05 });
  assert.equal(uA.animState.lifecycle, L.AIRLIFT_SLUNG);
  assert.equal(uA.animState.clipName, C.IDLE);
  assert.equal(uA.animState.timeScale, 0.18);
  assert.equal(uA.animState.canCommand, false);
  assert.equal(ctrl.setMoveTarget(idA, 20, 20).reason, 'command_locked');

  const landed = ctrl.notifyLanded(idA, { x: 2, z: 3, yaw: 0 });
  assert.equal(landed.ok, true);
  assert.equal(uA.y, 5);
  assert.equal(uA.animState.lifecycle, L.LANDING_WAKE);
  assert.equal(uA.animState.clipName, C.WAKEUP);
  assert.equal(uA.animState.canCommand, false);
  assert.equal(ctrl.setMoveTarget(idA, 20, 20).reason, 'command_locked');

  ctrl.notifyLanded(idB, { x: 10, z: 0, yaw: 0 });
  stepFrames(ctrl, 110);
  assert.equal(uA.animState.lifecycle, L.LANDING_WAKE);
  stepFrames(ctrl, 1);
  assert.equal(uA.animState.lifecycle, L.SELF_CHECK);
  assert.equal(uA.animState.clipName, C.HOP_CHECK);
  assert.equal(uA.animState.canCommand, true);

  assert.equal(ctrl.setMoveTarget(idB, 10, 15).ok, true);
  stepFrames(ctrl, 1);
  assert.equal(uB.animState.lifecycle, L.MOVING);
  assert.equal(uB.animState.clipName, C.PATROL);

  stepFrames(ctrl, 86);
  assert.equal(uA.animState.lifecycle, L.IDLE);
  stepFrames(ctrl, 270);
  assert.equal(uA.animState.lifecycle, L.SCANNING);
  assert.equal(uA.animState.clipName, C.ANTENNA_SCAN);

  assert.equal(ctrl.setEngageTarget(idA, { x: 18, z: 3 }, { firing: true }).ok, true);
  let sawDualPulse = false, sawAlertDeploy = false, sawOverheatVent = false, sawRecoveredFire = false;
  const reusableNozzleOut = { unitId: '', active: false, count: 0, nozzles: [] };

  for (let i = 0; i < 660; i += 1) {
    ctrl.step(DT_60);
    const outRef = ctrl.getFlameNozzleWorldPoses(idA, reusableNozzleOut);
    assert.equal(outRef, reusableNozzleOut, '喷口世界坐标必须原地复用 out 对象');
    assert.equal(outRef.count, 2);
    if (uA.animState.lifecycle === L.ENGAGING) {
      assert.equal(uA.animState.flameActive, true);
      assert.equal(outRef.active, true);
      if (uA.animState.clipName === C.DUAL_PULSE) sawDualPulse = true;
      if (uA.animState.clipName === C.ALERT_DEPLOY) sawAlertDeploy = true;
      if (sawOverheatVent) sawRecoveredFire = true;
    } else if (uA.animState.lifecycle === L.OVERHEAT_VENT) {
      assert.equal(uA.animState.flameActive, false);
      assert.equal(uA.animState.clipName, C.DUAL_PULSE);
      assert.equal(uA.animState.timeScale, 0.42);
      sawOverheatVent = true;
    }
  }
  assert.ok(sawDualPulse && sawAlertDeploy && sawOverheatVent && sawRecoveredFire);
  assert.ok(uA.flameTickCount > 20);
});

test('远景骨骼四档 LOD 降频抽样：520m+ 跳过 mixer 更新但位移、热量与战斗计时持续推进（含 P2-1 非整除步长余量）', () => {
  const mixerCalls = { near: 0, mid: 0, far: 0, frozen: 0 };
  const mixerDtSum = { near: 0, mid: 0, far: 0, frozen: 0 };
  const ctrl = createSpecialUnitController({
    onMixerSample(unit, stepDt) {
      mixerCalls[unit.id] += 1;
      mixerDtSum[unit.id] += stepDt;
    },
  });

  ctrl.spawnUnit({ unitId: 'near', slug: SLUG, x: 100, z: 0 });
  ctrl.spawnUnit({ unitId: 'mid', slug: SLUG, x: 250, z: 0 });
  ctrl.spawnUnit({ unitId: 'far', slug: SLUG, x: 420, z: 0 });
  ctrl.spawnUnit({ unitId: 'frozen', slug: SLUG, x: 600, z: 0 });

  ctrl.setMoveTarget('frozen', 600, 30);
  ctrl.setFiring('frozen', true);
  stepFrames(ctrl, 60, DT_60, { cameraPos: { x: 0, y: 0, z: 0 } });

  assert.equal(mixerCalls.near, 60);
  assert.equal(mixerCalls.mid, 15);
  assert.equal(mixerCalls.far, 6);
  assert.equal(mixerCalls.frozen, 0);
  near(mixerDtSum.near, 1.0, 1e-6);
  near(mixerDtSum.mid, 1.0, 1e-6);
  near(mixerDtSum.far, 1.0, 1e-6);
  assert.equal(mixerDtSum.frozen, 0);

  const frozenUnit = ctrl.getUnit('frozen');
  assert.ok(frozenUnit.z > 1.2 && frozenUnit.flameHeat.heat > 20 && frozenUnit.flameTickCount >= 9);
  near(frozenUnit.combatSimSec, 1.0, 1e-6);

  // P2-1 回归：非整除步长（50Hz = 0.02s）在 250m（15Hz 档）跑满 1.0s 仍应精确采样 15 次
  let nonDivCalls = 0;
  let nonDivDt = 0;
  const ctrl50 = createSpecialUnitController({
    onMixerSample(_u, stepDt) { nonDivCalls += 1; nonDivDt += stepDt; },
  });
  ctrl50.spawnUnit({ unitId: 'mid50', slug: SLUG, x: 250, z: 0 });
  stepFrames(ctrl50, 50, 1 / 50, { cameraPos: { x: 0, y: 0, z: 0 } });
  assert.equal(nonDivCalls, 15, '非整除 50Hz 步长保留余量后 15Hz 档应精确采样 15 次');
  near(nonDivDt, 1.0, 1e-6);
});

test('战损分级（健康→冒烟→起火→阵亡残骸+单次殉爆，含 P2-2 hp<=0 覆盖过期 tier）与 dispose() 归零', async () => {
  const counters = {
    templatesLoaded: 0, templatesDisposed: 0, mixersLive: 0, mixersStopped: 0,
    mixersUncached: 0, materialsLive: 0, outlinesLive: 0, damageFxLive: 0, destroyedVisualSet: 0,
  };
  const cookOffEvents = [];
  const expiredWrecks = [];

  const pool = createSpecialUnitPool({
    wreckDurationSec: 2.0,
    onCookOff(unit, payload) { cookOffEvents.push({ unitId: unit.id, payload }); },
    onWreckExpired(unitId) { expiredWrecks.push(unitId); },
    async templateLoader(meta) {
      counters.templatesLoaded += 1;
      return { slug: meta.slug, dispose() { counters.templatesDisposed += 1; } };
    },
    instanceFactory(unit) {
      counters.mixersLive += 1; counters.materialsLive += 4; counters.outlinesLive += 4; counters.damageFxLive += 1;
      let disposed = false;
      const rootNode = {
        visible: true,
        position: { x: unit.x, y: unit.y, z: unit.z, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
        rotation: { order: 'YXZ', x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
        removed: false,
        removeFromParent() { this.removed = true; },
      };
      const mixer = {
        updates: 0, stopped: false, uncached: false,
        update() { this.updates += 1; },
        stopAllAction() { if (!this.stopped) { this.stopped = true; counters.mixersStopped += 1; } },
        uncacheRoot() { if (!this.uncached) { this.uncached = true; counters.mixersUncached += 1; } },
      };
      return {
        rootNode, rigBodyGroup: { name: unit.id }, mixer,
        ownedClonedMats: Array.from({ length: 4 }, () => ({
          disposed: false, dispose() { if (!this.disposed) { this.disposed = true; counters.materialsLive -= 1; } },
        })),
        styleHandle: { disposed: false, dispose() { if (!this.disposed) { this.disposed = true; counters.outlinesLive -= 4; } } },
        damageFx: {
          smoke: false, fire: false, disposed: false,
          setTier(smoke, fire) { this.smoke = smoke; this.fire = fire; },
          update(dt, smoke, fire) { this.smoke = smoke; this.fire = fire; },
          dispose() { if (!this.disposed) { this.disposed = true; counters.damageFxLive -= 1; } },
        },
        setDestroyedVisual() { counters.destroyedVisualSet += 1; },
        sampleAnimation(dt) { mixer.update(dt); },
        dispose() { if (!disposed) { disposed = true; counters.mixersLive -= 1; } },
      };
    },
  });

  await pool.preloadTemplate(SLUG);
  await pool.preloadTemplate(SLUG);
  assert.equal(counters.templatesLoaded, 1);

  const s1 = pool.spawnUnit({ unitId: 'dmg_bot', slug: SLUG, x: 5, z: 5 });
  const s2 = pool.spawnUnit({ unitId: 'survivor_bot', slug: SLUG, x: 15, z: 5 });
  assert.equal(s1.ok && s2.ok, true);
  assert.equal(pool.getResourceStats().activeVisuals, 2);

  const u1 = pool.getUnit('dmg_bot');
  const v1 = pool.getVisual('dmg_bot');

  const rSmoke = pool.syncDamageState('dmg_bot', { hp: 6, maxHp: 12 });
  assert.equal(rSmoke.damageTier, SPECIAL_DAMAGE_TIERS.SMOKE);
  assert.equal(v1.damageFx.smoke, true);
  assert.equal(v1.damageFx.fire, false);

  const rFire = pool.syncDamageState('dmg_bot', { hp: 2.5, maxHp: 12 });
  assert.equal(rFire.damageTier, SPECIAL_DAMAGE_TIERS.FIRE);
  assert.equal(v1.damageFx.fire, true);

  // P2-2：hp <= 0 即使传入过期的 damageTier: SMOKE，仍优先判为 DESTROYED 并严格触发单次 onCookOff
  const rDead1 = pool.syncDamageState('dmg_bot', { hp: 0, maxHp: 12, damageTier: SPECIAL_DAMAGE_TIERS.SMOKE });
  const rDead2 = pool.syncDamageState('dmg_bot', { hp: 0, maxHp: 12, damageTier: 'DESTROYED', alive: false });
  assert.equal(rDead1.damageTier, SPECIAL_DAMAGE_TIERS.DESTROYED);
  assert.equal(rDead1.alive, false);
  assert.equal(rDead2.cookOffTriggered, true);
  assert.equal(cookOffEvents.length, 1);
  assert.equal(u1.animState.lifecycle, L.DEAD);
  assert.equal(v1.mixer.stopped, true);
  assert.equal(counters.destroyedVisualSet, 1);

  stepFrames(pool, 48, DT_60);
  assert.ok(Math.abs(u1.roll) > 0.9);
  stepFrames(pool, 78, DT_60);
  assert.deepEqual(expiredWrecks, ['dmg_bot']);
  assert.equal(pool.getWreckCount(), 0);
  assert.equal(v1.rootNode.removed, true);

  pool.dispose();
  assert.deepEqual(pool.getResourceStats(), {
    activeVisuals: 0, activeMixers: 0, clonedMaterials: 0, damageFxNodes: 0, cachedTemplates: 0, disposed: true,
  });
  assert.equal(counters.mixersLive, 0);
  assert.equal(counters.materialsLive, 0);
  assert.equal(counters.outlinesLive, 0);
  assert.equal(counters.damageFxLive, 0);
  assert.equal(counters.templatesDisposed, 1);
  assert.equal(counters.mixersUncached, 2);
  assert.equal(pool.spawnUnit({ unitId: 'after_dispose', slug: SLUG }).reason, 'pool_disposed');
});

test('P0-1 回归：实例首次装配/mixer 抛错完整回滚、在途模板迟到销毁释放、dispose 异常隔离清理', async () => {
  // 1) 首次 mixer.update 抛错：必须回滚控制器条目并销毁已挂载的场景节点与材质
  const sceneChildren = new Set();
  let matDisposed = 0;
  let uncached = 0;
  const failPool = createSpecialUnitPool({
    instanceFactory(unit) {
      const rootNode = {
        name: unit.id,
        position: { set() {} },
        rotation: { order: 'YXZ', set() {} },
        removeFromParent() { sceneChildren.delete(this); },
      };
      sceneChildren.add(rootNode);
      return {
        rootNode,
        rigBodyGroup: { name: unit.id },
        ownedClonedMats: [{ dispose() { matDisposed += 1; } }],
        mixer: {
          update() { throw new Error('boom_on_first_mixer_update'); },
          stopAllAction() {},
          uncacheRoot() { uncached += 1; },
        },
        actionsByName: new Map([[C.IDLE, { reset() {}, play() {}, setLoop() {} }]]),
      };
    },
  });
  const badSpawn = failPool.spawnUnit({ unitId: 'bad_1', slug: SLUG });
  assert.equal(badSpawn.ok, false);
  assert.equal(badSpawn.reason, 'visual_create_failed');
  assert.equal(failPool.getActiveCount(), 0, '异常后控制器不得残留条目');
  assert.equal(sceneChildren.size, 0, '异常后场景节点必须完整移除');
  assert.equal(matDisposed, 1);
  assert.equal(uncached, 1);
  assert.equal(failPool.getResourceStats().activeVisuals, 0);

  // 2) 自定义异步模板未完成时调用 dispose()：迟到 resolve 的模板必须立即释放
  let resolveLateTemplate = null;
  let lateTemplateDisposed = 0;
  const latePool = createSpecialUnitPool({
    templateLoader() {
      return new Promise(resolve => {
        resolveLateTemplate = () => resolve({
          slug: SLUG,
          dispose() { lateTemplateDisposed += 1; },
        });
      });
    },
  });
  const pendingLoad = latePool.preloadTemplate(SLUG);
  latePool.dispose();
  resolveLateTemplate();
  const loadedAfterDispose = await pendingLoad;
  assert.equal(loadedAfterDispose, null);
  assert.equal(lateTemplateDisposed, 1, '迟到异步加载的模板在池已销毁时必须立即释放');
  assert.equal(latePool.getResourceStats().cachedTemplates, 0);

  // 3) 某实例清理抛错时，dispose() 不中断且其余实例与模板仍完整释放
  let secondDisposed = 0;
  let tplDisposed = 0;
  const isoPool = createSpecialUnitPool({
    async templateLoader() {
      return { slug: SLUG, dispose() { tplDisposed += 1; } };
    },
    instanceFactory(unit) {
      return {
        rootNode: { position: { set() {} }, rotation: { order: 'YXZ', set() {} }, removeFromParent() {} },
        dispose() {
          if (unit.id === 'throw_bot') throw new Error('dispose_crash');
          secondDisposed += 1;
        },
      };
    },
  });
  await isoPool.preloadTemplate(SLUG);
  isoPool.spawnUnit({ unitId: 'throw_bot', slug: SLUG });
  isoPool.spawnUnit({ unitId: 'clean_bot', slug: SLUG });
  assert.doesNotThrow(() => isoPool.dispose());
  assert.doesNotThrow(() => isoPool.dispose());
  assert.equal(secondDisposed, 1, '首个实例清理抛错不得阻断后续实例清理');
  assert.equal(tplDisposed, 1, '首个实例清理抛错不得阻断缓存模板释放');
  assert.deepEqual(isoPool.getResourceStats(), {
    activeVisuals: 0, activeMixers: 0, clonedMaterials: 0, damageFxNodes: 0, cachedTemplates: 0, disposed: true,
  });
});

test('P1-4 回归：嵌套子网格 + 描边网格严格识别 2 个最外层双侧喷口（非 50 个）', () => {
  // 模拟真实 ZHONGYA-04 GLB 结构：2 个最外层喷口组，每组下 12 个含“火焰外饰”子网格 + 12 个描边网格（总计 50 个命中名）
  const makeNozzleTree = (sideName, xPos) => {
    const children = [];
    for (let i = 0; i < 12; i += 1) {
      const outlineA = { name: `${sideName}_子件_${i}_outline`, isMesh: true, userData: { isStylizedOutline: true }, children: [] };
      const subMesh = { name: `${sideName}_子件_${i}`, isMesh: true, userData: {}, children: [outlineA] };
      children.push(subMesh);
    }
    return { name: sideName, isMesh: false, position: { x: xPos, y: 1.0, z: 0.58 }, userData: {}, children };
  };
  const mockRoot = {
    name: 'ZHONGYA_04_ROOT',
    children: [
      makeNozzleTree('火焰外饰_左', 0.42),
      makeNozzleTree('火焰外饰_右', -0.42),
      { name: '火焰外饰_幽灵描边', isMesh: true, userData: { __isOutline: true }, children: [] },
    ],
  };
  const picked = selectNozzleNodes(mockRoot, '火焰外饰');
  assert.equal(picked.length, 2, '必须仅返回 2 个最外层喷口定位节点');
  assert.deepEqual(picked.map(n => n.name), ['火焰外饰_左', '火焰外饰_右']);

  // 同级 4 个拆分喷口件按左右分侧裁剪，仍严格返回 2 个
  const splitRoot = {
    name: 'ROOT_SPLIT',
    children: [
      { name: '火焰外饰_L_后', isMesh: true, position: { x: 0.4, y: 1, z: 0.2 }, children: [] },
      { name: '火焰外饰_L_前', isMesh: true, position: { x: 0.4, y: 1, z: 0.7 }, children: [] },
      { name: '火焰外饰_R_后', isMesh: true, position: { x: -0.4, y: 1, z: 0.2 }, children: [] },
      { name: '火焰外饰_R_前', isMesh: true, position: { x: -0.4, y: 1, z: 0.7 }, children: [] },
    ],
  };
  const splitPicked = selectNozzleNodes(splitRoot, '火焰外饰');
  assert.equal(splitPicked.length, 2);
  assert.deepEqual(splitPicked.map(n => n.name), ['火焰外饰_L_前', '火焰外饰_R_前']);

  // 若仓内存在真实 GLB，附带解析 GLB JSON 节点层级做端到端核验
  const glbUrl = new URL('../../public/assets/special-units/ZHONGYA-04-flame.glb', import.meta.url);
  if (existsSync(glbUrl)) {
    const buf = readFileSync(glbUrl);
    const jsonLen = buf.readUInt32LE(12);
    const gltfJson = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
    const rawNodes = gltfJson.nodes || [];
    const objs = rawNodes.map(n => ({
      name: n.name || '',
      isMesh: n.mesh !== undefined,
      position: { x: n.translation?.[0] || 0, y: n.translation?.[1] || 0, z: n.translation?.[2] || 0 },
      userData: {},
      children: [],
    }));
    const hasParent = new Set();
    rawNodes.forEach((n, idx) => {
      for (const c of (n.children || [])) {
        objs[idx].children.push(objs[c]);
        hasParent.add(c);
      }
    });
    const sceneRoot = { name: 'GLB_SCENE', children: objs.filter((_, idx) => !hasParent.has(idx)) };
    assert.equal(selectNozzleNodes(sceneRoot, '火焰外饰').length, 2, '真实 GLB 喷口识别数量必须严格为 2');
  }
});

test('P1-5 & P1-6 回归：下达移动清除旧交战目标以对齐终点朝向；过热恢复同 clipName 仍重启 LoopOnce 动作', () => {
  // P1-5：移动指令 keepTarget=false 必须清空旧 engageTarget，抵达终点后精准转向 facingYaw
  const ctrl = createSpecialUnitController({ sampleTerrainY: () => 0 });
  const { unitId } = ctrl.spawnUnit({ unitId: 'facing_bot', slug: SLUG, x: 0, z: 0, yaw: 0 });
  ctrl.setEngageTarget(unitId, { x: 0, z: -20 }, { firing: true });
  assert.equal(ctrl.setMoveTarget(unitId, 10, 0, { facingYaw: Math.PI * 0.5 }).ok, true);
  const u = ctrl.getUnit(unitId);
  assert.equal(u.engageTarget, null, '下达移动命令（默认 keepTarget=false）必须清空旧交战目标');
  assert.equal(u.firingRequested, false);
  stepFrames(ctrl, 360, DT_60);
  near(u.yaw, Math.PI * 0.5, 1e-3);

  // P1-6：OVERHEAT_VENT → ENGAGING 恢复时 clipName 均为“双侧脉冲”，必须重新 setLoop(LoopOnce) + reset() + play()
  const actionLogs = [];
  const makeAction = (name) => ({
    name,
    timeScale: 1,
    clampWhenFinished: false,
    loopMode: null,
    reset() { actionLogs.push({ clip: name, op: 'reset', loopMode: this.loopMode }); return this; },
    setLoop(mode, reps) { this.loopMode = mode; actionLogs.push({ clip: name, op: 'setLoop', mode, reps }); return this; },
    setEffectiveWeight() { return this; },
    play() { actionLogs.push({ clip: name, op: 'play', loopMode: this.loopMode }); return this; },
    crossFadeTo() {},
    stop() {},
  });
  const actionsByName = new Map(Object.values(C).map(name => [name, makeAction(name)]));
  const animPool = createSpecialUnitPool({
    instanceFactory() {
      return {
        rootNode: { position: { set() {} }, rotation: { order: 'YXZ', set() {} }, removeFromParent() {} },
        rigBodyGroup: { name: 'anim_bot' },
        mixer: { update() {}, stopAllAction() {}, uncacheRoot() {} },
        actionsByName,
      };
    },
  });
  animPool.spawnUnit({ unitId: 'heat_bot', slug: SLUG, x: 0, z: 0 });
  animPool.setFiring('heat_bot', true);

  let enteredVentIdx = -1;
  let recoveredEngagingIdx = -1;
  for (let i = 0; i < 520; i += 1) {
    animPool.step(DT_60);
    const lc = animPool.getUnit('heat_bot').animState.lifecycle;
    if (lc === L.OVERHEAT_VENT && enteredVentIdx < 0) enteredVentIdx = actionLogs.length;
    if (enteredVentIdx >= 0 && lc === L.ENGAGING && recoveredEngagingIdx < 0) {
      recoveredEngagingIdx = actionLogs.length;
      break;
    }
  }
  assert.ok(enteredVentIdx > 0 && recoveredEngagingIdx > enteredVentIdx, '应完整经历过热泄压并恢复交战');
  const ventEvents = actionLogs.slice(0, enteredVentIdx).filter(e => e.clip === C.DUAL_PULSE && e.op === 'setLoop');
  const recoveryEvents = actionLogs.slice(enteredVentIdx, recoveredEngagingIdx).filter(e => e.clip === C.DUAL_PULSE);
  assert.ok(ventEvents.some(e => e.mode === 2201), '过热泄压阶段应将双侧脉冲切为循环播放');
  assert.ok(recoveryEvents.some(e => e.op === 'setLoop' && e.mode === 2200), '过热恢复交战必须重新配置 LoopOnce');
  assert.ok(recoveryEvents.some(e => e.op === 'reset'), '过热恢复交战必须 reset() 动作时间');
  assert.ok(recoveryEvents.some(e => e.op === 'play'), '过热恢复交战必须重启 play()');
  animPool.dispose();
});

test('P1-1 / P1-2 / P1-3 回归：部署流转并发原子预留、残骸 ID 隔离、旋翼单视觉所有权与失败/撤离回滚', async () => {
  // 通过 node:module registerHooks 将浏览器路径虚拟化，直接实跑部署出击与空战流转.mjs 真实代码
  const contractUrl = new URL('../../src/程序化地图/特殊战备契约.mjs', import.meta.url).href;
  const deployFlowUrl = new URL('../../src/程序化地图/实战/部署出击与空战流转.mjs', import.meta.url).href;
  const mockSources = new Map([
    ['virtual:scene-run', `
      export const MAX_HERO_UNITS = 18;
      export const DEPLOY_CATEGORY_LABELS = { recon: '侦察' };
      export const normalizeDeployCategoryKey = k => k;
      export const resolveDeployCategory = () => 'recon';
    `],
    ['virtual:ui-ctrl', `export const resolveCardWeightProfile = () => ({ weight: 'light' });`],
    ['virtual:arb', `export const resolveVehicleArchetype = () => ({ iconKind: 'ifv', channel: 'ground', role: 'ground' });`],
    ['virtual:fw', `export const computeNearestEdgeInbound = () => ({ dirX: 1, dirZ: 0, entryYaw: 0, etaSec: 12, edgeLabel: '西侧' });`],
    ['virtual:airdrop', `
      export const MAX_CONCURRENT_AIRDROP_FLIGHTS = 5;
      export const AIRDROP_DELIVERY_MODES = { PARACHUTE: 'parachute', LONG_SLING: 'long_sling' };
      export const normalizeDeliveryTier = t => t || null;
      export const resolveAirdropPayloadQuota = (_v, tier) => ({
        tier: tier || 'ch53', label: 'CH-53K', aircraftClass: 'helicopter', deliveryMode: 'long_sling',
        maxPerFlight: 1, spacingM: 12, cruiseSpeedMps: 75, dropSpeedMps: 12, decelDistM: 400, leadDistM: 16, dropAltM: 20,
      });
      export const computeCorridorDropOffsets = (n, s) => Array.from({ length: n }, (_, i) => i * s);
      export const AIRDROP_DROGUE_SEC = 1.5;
      export const AIRDROP_DESCENT_SPEED_MPS = 9;
    `],
    ['virtual:econ', `export const resolveUnitDeployCost = () => 120;`],
    ['virtual:rotor', `
      export const normalizeRotorTier = t => (t === 'ch47' || t === 'v22' ? t : 'ch53');
      export const computeRotorPercentageFreight = cost => Math.round(cost * 0.15);
      export const evaluateRotorAirspaceGate = () => ({ allowed: true });
    `],
  ]);
  const specMap = new Map([
    ['/src/程序化地图/场景运行.mjs', 'virtual:scene-run'],
    ['/ui/交互控件.mjs', 'virtual:ui-ctrl'],
    ['/src/交互系统/契约与仲裁.mjs', 'virtual:arb'],
    ['/src/程序化地图/固定翼底座.mjs', 'virtual:fw'],
    ['/src/程序化地图/运输机空投.mjs', 'virtual:airdrop'],
    ['/src/程序化地图/经济与增援规则.mjs', 'virtual:econ'],
    ['/src/程序化地图/空运三档与特种支援规则.mjs', 'virtual:rotor'],
    ['/src/程序化地图/特殊战备契约.mjs', contractUrl],
  ]);
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      const mapped = specMap.get(specifier);
      if (mapped) return { url: mapped, shortCircuit: true };
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (mockSources.has(url)) return { format: 'module', source: mockSources.get(url), shortCircuit: true };
      return nextLoad(url, context);
    },
  });

  try {
    const { registerDeploySortieModule } = await import(deployFlowUrl);

    const makeHarness = ({
      scheduleOk = true,
      retreatOk = true,
      deployDelayMs = 0,
      reuseHeroId = null,
      forcePoolFail = false,
    } = {}) => {
      let heroSeq = 0;
      const toasts = [];
      const deployGlbFlags = [];
      const economy = {
        state: { balance: 2000, totalSpent: 0 },
        trySpendForDeployment({ vehicle, items }) {
          const cnt = Array.isArray(items) ? items.length : 1;
          const cost = (vehicle?.cost || 120) * cnt + 18 * cnt;
          this.state.balance -= cost;
          this.state.totalSpent += cost;
          return { ok: true, charged: cost, balance: this.state.balance };
        },
      };
      const heroUnits = [];
      const combatSystem = {
        heroUnits,
        selectedUnitId: null,
        selectedIds: new Set(),
        getEconomyRunner: () => economy,
        getDeployQuotaSummary: () => ({ total: heroUnits.length, maxTotal: 18, isTotalFull: false, categories: {} }),
        resolveSafeDeployPoint: (_r, x, z) => ({ ok: true, x, z }),
        async deployVehicle(slug, pt, opts) {
          deployGlbFlags.push(opts.loadRealGlb);
          if (deployDelayMs > 0) await new Promise(r => setTimeout(r, deployDelayMs));
          const id = reuseHeroId || `hero_${++heroSeq}`;
          const node = { visible: true, position: { x: pt?.x ?? 0, y: 0, z: pt?.z ?? 0 }, rotation: { y: opts.facingYaw || 0 } };
          const unit = {
            id, slug, name: 'ZHONGYA-04', shortName: 'ZY-04', channel: 'ground', iconKind: 'special_bot',
            deployCategory: 'recon', alive: true, destroyed: false, evacuated: false,
            node, rig: { rigBodyGroup: { visible: true } },
            deployInbound: opts.inboundMode === 'airdrop' ? { targetX: pt?.x ?? 0, targetY: 0, targetZ: pt?.z ?? 0, facingYaw: opts.facingYaw || 0 } : null,
          };
          heroUnits.push(unit);
          combatSystem.selectedUnitId = id;
          return {
            ok: true, unitId: id, slug, name: 'ZHONGYA-04', shortName: 'ZY-04', channel: 'ground',
            iconKind: 'special_bot', deployCategory: 'recon', position: [pt?.x ?? 0, 0, pt?.z ?? 0],
            inbound: unit.deployInbound, heroCount: heroUnits.length,
          };
        },
        removeVehicle(id) {
          const idx = heroUnits.findIndex(u => u.id === id);
          if (idx < 0) return { ok: false, reason: 'not_found' };
          heroUnits.splice(idx, 1);
          return { ok: true, removedName: 'ZY-04', heroCount: heroUnits.length };
        },
        retreatUnitWithRefund(id) {
          if (!retreatOk) return { ok: false, reason: 'retreat_blocked' };
          return this.removeVehicle(id);
        },
        clearDeployCategory: () => ({ ok: true, removedCount: 0, heroCount: heroUnits.length }),
        resetDefaultRoster: async () => ({ ok: true }),
      };

      const slingSlots = new Map();
      const transportAirdrop = {
        _activeFlights: [],
        onPayloadRelease: (unitId) => {
          const u = heroUnits.find(it => it.id === unitId);
          return u ? { unit: u, node: u.node, targetX: u.node.position.x, targetY: 0, targetZ: u.node.position.z, facingYaw: 0 } : null;
        },
        onPayloadTouchdown: (unitId, pos) => {
          const u = heroUnits.find(it => it.id === unitId);
          if (u) { u.node.position.x = pos.x; u.node.position.z = pos.z; u.deployInbound = null; }
        },
        rotorSlingVfx: {
          _slingById: slingSlots,
          updateSlingSlot(slotId, patch) {
            const slot = slingSlots.get(slotId);
            if (!slot) return false;
            Object.assign(slot, patch);
            return true;
          },
        },
        canAcceptAirdrop: () => ({ ok: true, canMerge: false }),
        scheduleAirdrop: () => (scheduleOk ? { ok: true, flightId: 'fl_1', aircraftLabel: 'CH-53K', etaSec: 12, edgeLabel: '西侧' } : { ok: false, reason: 'ROTOR_BUSY', reasonCode: 'ROTOR_BUSY' }),
        scheduleAirdropBatch: () => (scheduleOk ? { ok: true, flightId: 'fl_b1', aircraftLabel: 'CH-53K', etaSec: 12, edgeLabel: '西侧', drops: [] } : { ok: false, reason: 'ROTOR_BUSY', reasonCode: 'ROTOR_BUSY' }),
        cancelUnitAirdrop: () => {},
        clearAllFlights: () => {},
      };

      const pool = createSpecialUnitPool({
        sampleTerrainY: () => 2,
        instanceFactory(unit) {
          if (forcePoolFail) throw new Error('forced_pool_failure');
          return {
            rootNode: {
              name: `pool_vis_${unit.id}`,
              visible: !unit.slung,
              position: { x: unit.x, y: unit.y, z: unit.z, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
              rotation: { order: 'YXZ', x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
              removeFromParent() {},
            },
          };
        },
      });

      const rt = {
        TIER_SHORT_LABELS: { ch53: 'CH-53K' },
        b1Manifest: { bounds: { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 } },
        combatSystem,
        deployFilterState: { cat: 'all' },
        fastColdStartOnly: false,
        fixedWingBase: { getRearmCooldown: () => null },
        heavyCardAnim: { playCardSfx() {}, triggerDockRecoil() {} },
        minimapEngine: { triggerDropZonePing() {} },
        specialUnitPool: pool,
        state: { center: { x: 0, z: 0 }, deployOpen: false },
        support: { heightAt: () => 2 },
        transportAirdrop,
        v: { deployCatalogCache: [{ slug: SLUG, name: 'ZHONGYA-04', channel: 'special', iconKind: 'special_bot' }], globalSimNowSec: 0 },
        fn: {
          patchDeployCardsQuotaInPlace() {},
          pulseTopbarEconomyShortage() {},
          pushHudToast: (t, sub) => toasts.push({ t, sub }),
          resolveDeliveryActionVerb: () => '长索吊运',
          resolveDeployBatchLimits: () => ({ isGround: false, channel: 'special', deployCategory: 'special', maxCount: 1, spec: null }),
          resolveDeployVehicleInfo: () => ({ slug: SLUG, channel: 'special', iconKind: 'special_bot', deployCategory: 'special' }),
          setDeployDrawerOpen() {},
          setDeployInspectSlug() {},
          shouldEnforceEconomy: () => true,
          syncCombatHud() {},
          syncDeployLayoutMode() {},
          syncDeployQuotaBadge() {},
        },
      };
      const mod = registerDeploySortieModule(rt);
      mod.mount();
      return { rt, pool, combatSystem, transportAirdrop, slingSlots, economy, toasts, deployGlbFlags };
    };

    // P1-1a：5 台在场时并发部署 2 笔，原子预留拦截确保严格不超过 6 台
    {
      const h = makeHarness({ deployDelayMs: 15 });
      for (let i = 0; i < 5; i += 1) {
        const r = await h.rt.fn.deployVehicleFlow(SLUG, { x: i * 5, z: 0 }, { inboundMode: 'instant' });
        assert.equal(r.ok, true);
      }
      const [c1, c2] = await Promise.all([
        h.rt.fn.deployVehicleFlow(SLUG, { x: 40, z: 0 }, { inboundMode: 'instant' }),
        h.rt.fn.deployVehicleFlow(SLUG, { x: 50, z: 0 }, { inboundMode: 'instant' }),
      ]);
      assert.equal([c1.ok, c2.ok].filter(Boolean).length, 1, '并发超限仅允许 1 笔成功');
      assert.equal([c1, c2].find(r => !r.ok).reason, 'cap_reached');
      assert.equal(h.pool.getActiveCount(), 6);
      assert.equal(h.combatSystem.heroUnits.length, 6);
      h.pool.dispose();
    }

    // P1-1b：18s 残骸占用旧 ID 时，即使 heroUnitId 复用，新部署单调 poolUnitId 不冲突
    {
      const h = makeHarness({ reuseHeroId: 'reused_hero_1' });
      const first = await h.rt.fn.deployVehicleFlow(SLUG, { x: 0, z: 0 }, { inboundMode: 'instant' });
      assert.equal(first.ok, true);
      const firstPoolId = h.combatSystem.heroUnits[0].specialPoolId;
      h.pool.syncDamageState(firstPoolId, { hp: 0, alive: false });
      h.combatSystem.heroUnits.length = 0;
      assert.equal(h.pool.getWreckCount(), 1);
      const second = await h.rt.fn.deployVehicleFlow(SLUG, { x: 8, z: 0 }, { inboundMode: 'instant' });
      assert.equal(second.ok, true);
      assert.notEqual(h.combatSystem.heroUnits[0].specialPoolId, firstPoolId);
      assert.equal(h.pool.getActiveCount(), 1);
      h.pool.dispose();
    }

    // P1-1c：池注册失败时必须回滚编队与费用，返回失败
    {
      const h = makeHarness({ forcePoolFail: true });
      const bal0 = h.economy.state.balance;
      const failRes = await h.rt.fn.deployVehicleFlow(SLUG, { x: 0, z: 0 }, { preferredTier: 'ch53' });
      assert.equal(failRes.ok, false);
      assert.equal(h.combatSystem.heroUnits.length, 0, '池注册失败必须回滚 heroUnit');
      assert.equal(h.pool.getActiveCount(), 0);
      assert.equal(h.economy.state.balance, bal0, '池注册失败必须退还已扣费用');
      h.pool.dispose();
    }

    // P1-2：空运视觉单一所有权（跳过通用 GLB、落地前隐藏、吊具挂池实例节点、实时同步 setSlungPose、落地同实例唤醒）
    {
      const h = makeHarness();
      const dep = await h.rt.fn.deployVehicleFlow(SLUG, { x: 20, z: 10 }, { preferredTier: 'ch53' });
      assert.equal(dep.ok, true);
      assert.deepEqual(h.deployGlbFlags, [false], '特殊战备必须跳过通用 129 车 GLB 加载');
      const hero = h.combatSystem.heroUnits[0];
      const poolId = hero.specialPoolId;
      const poolVis = h.pool.getVisual(poolId);
      assert.equal(hero.node.visible, false, '通用白模必须隐藏避免双模型重叠');
      assert.equal(poolVis.rootNode.visible, false, '空运挂载前池实例不得提前显示在落点');

      // 吊具挂接：onPayloadRelease 必须返回池实例同一 rootNode
      const attached = h.transportAirdrop.onPayloadRelease(hero.id);
      assert.equal(attached.node, poolVis.rootNode, '旋翼吊具必须挂载运行池提供的同一视觉节点');
      assert.equal(poolVis.rootNode.visible, true);

      // 空运期间：updateSlingSlot 实时同步 setSlungPose
      h.slingSlots.set('slot_1', {
        payloadNode: poolVis.rootNode, unhooked: false,
        cargoX: 12, cargoY: 28, cargoZ: 6, cargoYaw: 0.5, cargoPitchRad: 0.12, cargoRollRad: -0.08,
      });
      h.transportAirdrop.rotorSlingVfx.updateSlingSlot('slot_1', { cargoX: 15, cargoY: 24, cargoZ: 9 });
      const slungUnit = h.pool.getUnit(poolId);
      assert.equal(slungUnit.animState.lifecycle, L.AIRLIFT_SLUNG);
      near(slungUnit.x, 15); near(slungUnit.y, 24); near(slungUnit.z, 9);

      // 落地脱钩：同一实例进入休眠唤醒 → 1.85s 弹跳自检
      h.transportAirdrop.onPayloadTouchdown(hero.id, { x: 20, y: 2, z: 10 }, 0.3);
      assert.equal(hero.node.visible, false);
      assert.equal(slungUnit.animState.lifecycle, L.LANDING_WAKE);
      stepFrames(h.pool, 111, DT_60);
      assert.equal(slungUnit.animState.lifecycle, L.SELF_CHECK);
      h.pool.dispose();
    }

    // P1-3：空运调度失败完整回滚；撤离被拒时不提前删池实例，确认撤离后再删
    {
      const hFail = makeHarness({ scheduleOk: false });
      const bal0 = hFail.economy.state.balance;
      const rej = await hFail.rt.fn.deployVehicleFlow(SLUG, { x: 10, z: 10 }, { preferredTier: 'ch53' });
      assert.equal(rej.ok, false);
      assert.equal(hFail.combatSystem.heroUnits.length, 0, '空运调度失败必须回滚 heroUnit');
      assert.equal(hFail.pool.getActiveCount(), 0, '空运调度失败必须回滚池实例');
      assert.equal(hFail.economy.state.balance, bal0, '空运调度失败必须退还已扣费用');
      hFail.pool.dispose();

      const hRetreat = makeHarness({ retreatOk: false });
      const dep = await hRetreat.rt.fn.deployVehicleFlow(SLUG, { x: 10, z: 10 }, { inboundMode: 'instant' });
      assert.equal(dep.ok, true);
      const blocked = hRetreat.rt.fn.removeSelectedVehicleFlow(dep.unitId);
      assert.equal(blocked.ok, false);
      assert.equal(hRetreat.pool.getActiveCount(), 1, '撤离被拒时绝不得提前移除池实例');
      hRetreat.pool.dispose();

      const hRetreatOk = makeHarness({ retreatOk: true });
      const dep2 = await hRetreatOk.rt.fn.deployVehicleFlow(SLUG, { x: 10, z: 10 }, { inboundMode: 'instant' });
      assert.equal(dep2.ok, true);
      const removed = hRetreatOk.rt.fn.removeSelectedVehicleFlow(dep2.unitId);
      assert.equal(removed.ok, true);
      assert.equal(hRetreatOk.pool.getActiveCount(), 0, '撤离确认成功后必须移除池实例');
      hRetreatOk.pool.dispose();
    }

    // 协调者复验回归：异步模板拒绝回滚、无池拒收、调度抛错与运费累计清零
    {
      const hNoPool = makeHarness();
      hNoPool.rt.specialUnitPool = null;
      hNoPool.rt.v.specialUnitPool = null;
      const noPoolRes = await hNoPool.rt.fn.deployVehicleFlow(SLUG, { x: 10, z: 10 }, { preferredTier: 'ch53' });
      assert.equal(noPoolRes.ok, false, '缺少运行池时严禁静默降级白模放行');
      assert.equal(noPoolRes.reason, 'special_pool_unavailable');
      assert.equal(hNoPool.combatSystem.heroUnits.length, 0);
      hNoPool.pool.dispose();

      const hThrow = makeHarness();
      hThrow.economy.state.totalFreightSpent = 0;
      const origTrySpend = hThrow.economy.trySpendForDeployment.bind(hThrow.economy);
      hThrow.economy.trySpendForDeployment = (...a) => {
        const out = origTrySpend(...a);
        if (out.ok) {
          out.freightCost = 24;
          hThrow.economy.state.totalFreightSpent += 24;
        }
        return out;
      };
      hThrow.transportAirdrop.scheduleAirdrop = () => { throw new Error('dispatch_boom'); };
      const balBefore = hThrow.economy.state.balance;
      const thrRes = await hThrow.rt.fn.deployVehicleFlow(SLUG, { x: 10, z: 10 }, { preferredTier: 'ch53' });
      assert.equal(thrRes.ok, false);
      assert.equal(hThrow.combatSystem.heroUnits.length, 0, '调度抛错必须回滚 heroUnit');
      assert.equal(hThrow.pool.getActiveCount(), 0, '调度抛错必须回滚池实例');
      assert.equal(hThrow.economy.state.balance, balBefore, '调度抛错必须退还余额');
      assert.equal(hThrow.economy.state.totalFreightSpent, 0, '调度抛错必须扣回 totalFreightSpent');
      hThrow.pool.dispose();
    }
  } finally {
    hook.deregister();
  }
});

test('10. 异步模板拒绝与 scene.add 抛错零场景节点残留', async () => {
  const THREE = await import('../../public/assets/vendor/three/0.187.0/build/three.module.js');
  const scene = new THREE.Scene();
  const rejPool = createSpecialUnitPool({
    THREE,
    scene,
    templateLoader: async () => { throw new Error('network_404'); },
  });
  const s1 = rejPool.spawnUnit({ unitId: 'u_rej', slug: SLUG, x: 0, z: 0 });
  assert.equal(s1.ok, true);
  assert.ok(s1.readyPromise);
  const ready = await s1.readyPromise;
  assert.equal(ready.ok, false);
  assert.equal(rejPool.getActiveCount(), 0, '模板加载拒绝必须回滚活跃单位');
  assert.equal(rejPool.getVisual('u_rej'), null, '模板加载拒绝必须释放视觉记录');
  assert.equal(rejPool.poolRoot.children.length, 0, '模板加载拒绝不得残留空根节点');
  rejPool.dispose();

  const boomScene = new THREE.Scene();
  const boomPool = createSpecialUnitPool({
    THREE,
    scene: boomScene,
    templateLoader: async () => ({ scene: new THREE.Group(), animations: [] }),
  });
  boomPool.poolRoot.addEventListener('childadded', () => { throw new Error('childadded_boom'); });
  for (let i = 0; i < 3; i += 1) {
    const r = boomPool.spawnUnit({ unitId: `u_boom_${i}`, slug: SLUG, x: i, z: 0 });
    assert.equal(r.ok, false);
  }
  assert.equal(boomPool.getActiveCount(), 0);
  assert.equal(boomPool.poolRoot.children.length, 0, 'childadded 连续抛错不得残留任何场景根节点');
  boomPool.dispose();
});

test('11. pool.clear() 清零活跃单位、残骸与视觉资源并保留模板缓存以便复用', async () => {
  let visDisposed = 0;
  let tplDisposed = 0;
  const clearPool = createSpecialUnitPool({
    async templateLoader() {
      return { slug: SLUG, dispose() { tplDisposed += 1; } };
    },
    instanceFactory() {
      return {
        rootNode: { position: { set() {} }, rotation: { order: 'YXZ', set() {} }, removeFromParent() {} },
        dispose() { visDisposed += 1; },
      };
    },
  });
  await clearPool.preloadTemplate(SLUG);
  clearPool.spawnUnit({ unitId: 'c1', slug: SLUG, x: 0, z: 0 });
  clearPool.spawnUnit({ unitId: 'c2', slug: SLUG, x: 5, z: 0 });
  clearPool.syncDamageState('c2', { hp: 0, alive: false });
  assert.equal(clearPool.getActiveCount(), 1);
  assert.equal(clearPool.getWreckCount(), 1);

  clearPool.clear();
  assert.equal(clearPool.getActiveCount(), 0, 'clear 后活跃单位应归零');
  assert.equal(clearPool.getWreckCount(), 0, 'clear 后残骸应归零');
  assert.equal(visDisposed, 2, 'clear 必须销毁全部视觉实例');
  assert.equal(tplDisposed, 0, 'clear 不得销毁已缓存模板');
  assert.equal(clearPool.getResourceStats().cachedTemplates, 1);

  const respawn = clearPool.spawnUnit({ unitId: 'c3', slug: SLUG, x: 2, z: 2 });
  assert.equal(respawn.ok, true, 'clear 后应可继续正常生成新单位');
  clearPool.dispose();
  assert.equal(tplDisposed, 1);
});
