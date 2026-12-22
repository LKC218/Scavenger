// SCAV-152 纯 Node 自动化验收：无需浏览器/Three.js，覆盖上限护栏、地面寻路贴地、全状态机、四档骨骼 LOD、战损殉爆与零泄漏销毁。
import assert from 'node:assert/strict';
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

  // 移除 1 台后可补位
  assert.equal(ctrl.removeUnit(ids[0]), true);
  assert.equal(ctrl.getActiveCount(), 5);
  assert.equal(ctrl.hasCapacity(1), true);
  const refill = ctrl.spawnUnit({ unitId: 'bot_7', slug: SLUG, x: 30, z: 0 });
  assert.equal(refill.ok, true);
  assert.equal(refill.activeCount, 6);

  // 重复 unitId 拒绝
  assert.equal(ctrl.removeUnit(ids[1]), true);
  const dup = ctrl.spawnUnit({ unitId: 'bot_7', slug: SLUG });
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'duplicate_unit_id');
});

test('航点寻路移动、坡面贴地防穿地、平滑角速度转向与四足步频 timeScale 联动', () => {
  // 斜坡 + 局部凹槽地形（测试 pitch/roll 贴地与不穿地）
  const terrainY = (x, z) => 12 + 0.12 * x + 0.18 * z + 0.35 * Math.sin(x * 0.25) * Math.cos(z * 0.25);
  const ctrl = createSpecialUnitController({ sampleTerrainY: terrainY });
  const { unitId } = ctrl.spawnUnit({ unitId: 'walker_1', slug: SLUG, x: 0, z: 0, yaw: 0 });
  const u = ctrl.getUnit(unitId);

  const cmd = ctrl.setWaypoints(unitId, [
    { x: 14, z: 4 },
    { x: 14, z: 22 },
  ], { facingYaw: Math.PI * 0.5 });
  assert.equal(cmd.ok, true);
  assert.equal(cmd.waypointCount, 2);

  let maxObservedSpeed = 0;
  let maxYawRateObserved = 0;
  let sawLowGait = false;
  let sawMidGait = false;
  let sawHighGait = false;
  let prevYaw = u.yaw;

  for (let i = 0; i < 420; i += 1) {
    ctrl.step(DT_60);
    // 严禁穿地
    assert.ok(u.y + 1e-6 >= terrainY(u.x, u.z), `第 ${i} 帧穿地：y=${u.y} < terrain=${terrainY(u.x, u.z)}`);
    // 坡度俯仰/横滚被合理阻尼约束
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
      if (u.speedMps > 0.3 && u.speedMps < 4.0) sawLowGait = true;
      if (u.speedMps >= 5.5 && u.speedMps <= 7.5) sawMidGait = true;
      if (u.speedMps >= 10.5) sawHighGait = true;
    }
  }

  // 转向角速度受 locomotion.turnRateRadPerSec (3.2) 约束，最高速度受 maxSpeedMps (11.5) 约束
  assert.ok(maxYawRateObserved <= u.profile.locomotion.turnRateRadPerSec + 1e-5);
  assert.ok(maxObservedSpeed > 9.5 && maxObservedSpeed <= u.profile.locomotion.maxSpeedMps + 1e-6);
  assert.ok(sawLowGait && sawMidGait && sawHighGait, '应覆盖低/中/高速四足步频区间');

  // 已抵达最终航点并平滑停稳，恢复 IDLE 且贴地且完成终点朝向对齐
  assert.ok(Math.hypot(u.x - 14, u.z - 22) <= 0.85, `未到达最终航点: (${u.x.toFixed(2)}, ${u.z.toFixed(2)})`);
  near(u.speedMps, 0, 1e-4);
  assert.equal(u.animState.lifecycle, L.IDLE);
  near(u.yaw, Math.PI * 0.5, 1e-3);
  assert.ok(Math.abs(u.pitch) > 0.01 || Math.abs(u.roll) > 0.01, '斜坡地形应产生非零贴地姿态角');
});

test('吊运→落地唤醒→弹跳自检（含指令打断）→待机→天线扫描→开火喷射/过热停喷与冷却恢复全状态机', () => {
  const ctrl = createSpecialUnitController({ sampleTerrainY: () => 5 });
  const { unitId: idA } = ctrl.spawnUnit({ unitId: 'zy_a', slug: SLUG, x: 0, y: 20, z: 0, slung: true });
  const { unitId: idB } = ctrl.spawnUnit({ unitId: 'zy_b', slug: SLUG, x: 10, y: 20, z: 0, slung: true });
  const uA = ctrl.getUnit(idA);
  const uB = ctrl.getUnit(idB);

  // 1) 空运吊运态：低速待机且锁控
  ctrl.setSlungPose(idA, { x: 2, y: 18, z: 3, yaw: 0.4, pitch: 0.1, roll: -0.05 });
  assert.equal(uA.animState.lifecycle, L.AIRLIFT_SLUNG);
  assert.equal(uA.animState.clipName, C.IDLE);
  assert.equal(uA.animState.timeScale, 0.25);
  assert.equal(uA.animState.canCommand, false);
  assert.equal(ctrl.setMoveTarget(idA, 20, 20).reason, 'command_locked');

  // 2) 脱钩落地：进入休眠唤醒（1.35s 不可指挥）
  const landed = ctrl.notifyLanded(idA, { x: 2, z: 3, yaw: 0 });
  assert.equal(landed.ok, true);
  assert.equal(uA.y, 5);
  assert.equal(uA.animState.lifecycle, L.LANDING_WAKE);
  assert.equal(uA.animState.clipName, C.WAKEUP);
  assert.equal(uA.animState.canCommand, false);
  assert.equal(ctrl.setMoveTarget(idA, 20, 20).reason, 'command_locked');

  ctrl.notifyLanded(idB, { x: 10, z: 0, yaw: 0 });
  // 推进 80 帧（1.333s）：仍在休眠唤醒
  stepFrames(ctrl, 80);
  assert.equal(uA.animState.lifecycle, L.LANDING_WAKE);
  // 再推进 1 帧（1.35s）：进入弹跳自检（可指挥打断）
  stepFrames(ctrl, 1);
  assert.equal(uA.animState.lifecycle, L.SELF_CHECK);
  assert.equal(uA.animState.clipName, C.HOP_CHECK);
  assert.equal(uA.animState.canCommand, true);

  // B 机在自检阶段接收移动指令立刻打断自检进入四足巡逻
  assert.equal(ctrl.setMoveTarget(idB, 10, 15).ok, true);
  stepFrames(ctrl, 1);
  assert.equal(uB.animState.lifecycle, L.MOVING);
  assert.equal(uB.animState.clipName, C.PATROL);

  // A 机完整走完 1.05s（63 帧，之前已走 1 帧还剩 62 帧）自检 → 待机
  stepFrames(ctrl, 62);
  assert.equal(uA.animState.lifecycle, L.IDLE);
  assert.equal(uA.animState.clipName, C.IDLE);

  // A 机再静置 4.5s（270 帧）→ 天线扫描
  stepFrames(ctrl, 270);
  assert.equal(uA.animState.lifecycle, L.SCANNING);
  assert.equal(uA.animState.clipName, C.ANTENNA_SCAN);

  // 3) 锁定右侧目标并开火：自动平滑转向目标扇区 → 双侧脉冲(0.45s) → 警备展开 → 持续喷射过热泄压 → 冷却复射
  assert.equal(ctrl.setEngageTarget(idA, { x: 18, z: 3 }, { firing: true }).ok, true);
  // 目标在 +X 方向（偏航差 +90° ≈ 1.57rad），按 3.2 rad/s 约 0.35s 内进入 ±28° 扇区开始喷火
  let sawDualPulse = false;
  let sawAlertDeploy = false;
  let sawOverheatVent = false;
  let sawRecoveredFire = false;
  const reusableNozzleOut = { unitId: '', active: false, count: 0, nozzles: [] };

  for (let i = 0; i < 600; i += 1) {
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
      assert.equal(uA.animState.timeScale, 0.5);
      sawOverheatVent = true;
    }
  }
  assert.ok(sawDualPulse, '进入交战时应先播放双侧脉冲');
  assert.ok(sawAlertDeploy, '双侧脉冲结束后应衔接警备展开持续喷射');
  assert.ok(sawOverheatVent, '持续喷射至热量上限应进入过热泄压停喷');
  assert.ok(sawRecoveredFire, '锁定时间满且热量降至恢复线后应恢复喷射');
  assert.ok(uA.flameTickCount > 20, '喷火期间应按 tickInterval 持续累计伤害结算刻');
});

test('远景骨骼四档 LOD 降频抽样：520m+ 跳过 mixer 更新但位移、热量与战斗计时持续推进', () => {
  const mixerCalls = { near: 0, mid: 0, far: 0, frozen: 0 };
  const mixerDtSum = { near: 0, mid: 0, far: 0, frozen: 0 };
  const ctrl = createSpecialUnitController({
    onMixerSample(unit, stepDt) {
      mixerCalls[unit.id] += 1;
      mixerDtSum[unit.id] += stepDt;
    },
  });

  // 相机位于原点 (0, 0, 0)，4 台机分别落在 4 个距离档位内且沿切向巡逻保持距离档位稳定
  ctrl.spawnUnit({ unitId: 'near', slug: SLUG, x: 100, z: 0 });
  ctrl.spawnUnit({ unitId: 'mid', slug: SLUG, x: 250, z: 0 });
  ctrl.spawnUnit({ unitId: 'far', slug: SLUG, x: 420, z: 0 });
  ctrl.spawnUnit({ unitId: 'frozen', slug: SLUG, x: 600, z: 0 });

  // 超远单位同时执行移动与喷火测试，核验骨骼跳过时仿真仍全速推进
  ctrl.setMoveTarget('frozen', 600, 30);
  ctrl.setFiring('frozen', true);

  stepFrames(ctrl, 60, DT_60, { cameraPos: { x: 0, y: 0, z: 0 } });

  assert.equal(mixerCalls.near, 60, '近距 (<180m) 应每帧采样 60 次');
  assert.equal(mixerCalls.mid, 15, '中距 (180-350m) 应按 15Hz 合并采样');
  assert.equal(mixerCalls.far, 6, '远距 (350-520m) 应按 6Hz 合并采样');
  assert.equal(mixerCalls.frozen, 0, '超远 (>=520m) 应完全跳过骨骼 mixer 更新');

  near(mixerDtSum.near, 1.0, 1e-6);
  near(mixerDtSum.mid, 1.0, 1e-6);
  near(mixerDtSum.far, 1.0, 1e-6);
  assert.equal(mixerDtSum.frozen, 0);

  const frozenUnit = ctrl.getUnit('frozen');
  assert.ok(frozenUnit.z > 3.5, `超远单位位移应继续推进，实际 z=${frozenUnit.z}`);
  assert.ok(frozenUnit.flameHeat.heat > 20, `超远单位喷火热量应继续推进，实际 heat=${frozenUnit.flameHeat.heat}`);
  assert.ok(frozenUnit.flameTickCount >= 9, `超远单位战斗计时应继续推进，实际 ticks=${frozenUnit.flameTickCount}`);
  near(frozenUnit.combatSimSec, 1.0, 1e-6);
});

test('战损分级（健康→冒烟→起火→阵亡残骸+单次殉爆）与 3D 运行池 dispose() 全量资源归零', async () => {
  const counters = {
    templatesLoaded: 0,
    templatesDisposed: 0,
    mixersLive: 0,
    mixersStopped: 0,
    mixersUncached: 0,
    materialsLive: 0,
    outlinesLive: 0,
    damageFxLive: 0,
    destroyedVisualSet: 0,
  };
  const cookOffEvents = [];
  const expiredWrecks = [];

  const pool = createSpecialUnitPool({
    wreckDurationSec: 2.0,
    onCookOff(unit, payload) {
      cookOffEvents.push({ unitId: unit.id, payload });
    },
    onWreckExpired(unitId) {
      expiredWrecks.push(unitId);
    },
    async templateLoader(meta) {
      counters.templatesLoaded += 1;
      return {
        slug: meta.slug,
        dispose() {
          counters.templatesDisposed += 1;
        },
      };
    },
    instanceFactory(unit) {
      counters.mixersLive += 1;
      counters.materialsLive += 4;
      counters.outlinesLive += 4;
      counters.damageFxLive += 1;
      let disposed = false;
      const rootNode = {
        position: { x: unit.x, y: unit.y, z: unit.z, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
        rotation: { order: 'YXZ', x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
        removed: false,
        removeFromParent() { this.removed = true; },
      };
      const mixer = {
        updates: 0,
        stopped: false,
        uncached: false,
        update() { this.updates += 1; },
        stopAllAction() {
          if (!this.stopped) {
            this.stopped = true;
            counters.mixersStopped += 1;
          }
        },
        uncacheRoot() {
          if (!this.uncached) {
            this.uncached = true;
            counters.mixersUncached += 1;
          }
        },
      };
      return {
        rootNode,
        rigBodyGroup: { name: unit.id },
        mixer,
        ownedClonedMats: Array.from({ length: 4 }, () => ({
          disposed: false,
          dispose() {
            if (!this.disposed) {
              this.disposed = true;
              counters.materialsLive -= 1;
            }
          },
        })),
        styleHandle: {
          disposed: false,
          dispose() {
            if (!this.disposed) {
              this.disposed = true;
              counters.outlinesLive -= 4;
            }
          },
        },
        damageFx: {
          smoke: false,
          fire: false,
          disposed: false,
          setTier(smoke, fire) { this.smoke = smoke; this.fire = fire; },
          update(dt, smoke, fire) { this.smoke = smoke; this.fire = fire; },
          dispose() {
            if (!this.disposed) {
              this.disposed = true;
              counters.damageFxLive -= 1;
            }
          },
        },
        setDestroyedVisual() {
          counters.destroyedVisualSet += 1;
        },
        sampleAnimation(dt) {
          mixer.update(dt);
        },
        dispose() {
          if (!disposed) {
            disposed = true;
            counters.mixersLive -= 1;
          }
        },
      };
    },
  });

  // 预加载模板一次且被缓存复用
  await pool.preloadTemplate(SLUG);
  await pool.preloadTemplate(SLUG);
  assert.equal(counters.templatesLoaded, 1);

  const s1 = pool.spawnUnit({ unitId: 'dmg_bot', slug: SLUG, x: 5, z: 5 });
  const s2 = pool.spawnUnit({ unitId: 'survivor_bot', slug: SLUG, x: 15, z: 5 });
  assert.equal(s1.ok && s2.ok, true);
  assert.equal(pool.getResourceStats().activeVisuals, 2);

  const u1 = pool.getUnit('dmg_bot');
  const v1 = pool.getVisual('dmg_bot');

  // 半血 → SMOKE（仅冒烟）
  const rSmoke = pool.syncDamageState('dmg_bot', { hp: 6, maxHp: 12 });
  assert.equal(rSmoke.damageTier, SPECIAL_DAMAGE_TIERS.SMOKE);
  assert.equal(rSmoke.smokeFxActive, true);
  assert.equal(rSmoke.fireFxActive, false);
  assert.equal(v1.damageFx.smoke, true);
  assert.equal(v1.damageFx.fire, false);

  // 残血 → FIRE（起火 + 烟）
  const rFire = pool.syncDamageState('dmg_bot', { hp: 2.5, maxHp: 12 });
  assert.equal(rFire.damageTier, SPECIAL_DAMAGE_TIERS.FIRE);
  assert.equal(rFire.smokeFxActive, true);
  assert.equal(rFire.fireFxActive, true);
  assert.equal(v1.damageFx.fire, true);

  // 阵亡 → DESTROYED（停播动画、侧倾倒伏、onCookOff 严格单次触发）
  const rDead1 = pool.syncDamageState('dmg_bot', { hp: 0, maxHp: 12, damageTier: 'DESTROYED', alive: false });
  const rDead2 = pool.syncDamageState('dmg_bot', { hp: 0, maxHp: 12, damageTier: 'DESTROYED', alive: false });
  assert.equal(rDead1.damageTier, SPECIAL_DAMAGE_TIERS.DESTROYED);
  assert.equal(rDead1.alive, false);
  assert.equal(rDead2.cookOffTriggered, true);
  assert.equal(cookOffEvents.length, 1, '阵亡殉爆回调 onCookOff 必须严格只触发一次');
  assert.equal(cookOffEvents[0].unitId, 'dmg_bot');
  assert.equal(cookOffEvents[0].payload.cookOff.weaponId, 'zy04_fuel_cookoff');
  assert.equal(u1.animState.lifecycle, L.DEAD);
  assert.equal(u1.animState.clipName, null);
  assert.equal(v1.mixer.stopped, true);
  assert.equal(counters.destroyedVisualSet, 1);
  assert.equal(pool.getActiveCount(), 1);
  assert.equal(pool.getWreckCount(), 1);

  // 步进 0.8s：确认残骸侧倾倒伏明显
  stepFrames(pool, 48, DT_60);
  assert.ok(Math.abs(u1.roll) > 0.9, `阵亡残骸应侧倾倒伏，当前 roll=${u1.roll}`);
  assert.equal(v1.rootNode.rotation.z, u1.roll);

  // 再步进 1.3s（累计 > 2.0s）：残骸到期自动回收并释放视觉资源
  stepFrames(pool, 78, DT_60);
  assert.deepEqual(expiredWrecks, ['dmg_bot']);
  assert.equal(pool.getWreckCount(), 0);
  assert.equal(pool.getVisual('dmg_bot'), null);
  assert.equal(v1.rootNode.removed, true);

  // 整池销毁：全部资源计数归零
  pool.dispose();
  const stats = pool.getResourceStats();
  assert.deepEqual(stats, {
    activeVisuals: 0,
    activeMixers: 0,
    clonedMaterials: 0,
    damageFxNodes: 0,
    cachedTemplates: 0,
    disposed: true,
  });
  assert.equal(counters.mixersLive, 0);
  assert.equal(counters.materialsLive, 0);
  assert.equal(counters.outlinesLive, 0);
  assert.equal(counters.damageFxLive, 0);
  assert.equal(counters.templatesDisposed, 1);
  assert.equal(counters.mixersUncached, 2);

  // dispose 后拒绝继续生成
  assert.equal(pool.spawnUnit({ unitId: 'after_dispose', slug: SLUG }).reason, 'pool_disposed');
});
