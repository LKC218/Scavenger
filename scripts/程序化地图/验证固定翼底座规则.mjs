/**
 * Scavenger 固定翼通用底座与深度打磨 M1–M3 纯规则单元测试（Node ESM，无 Three.js/DOM 硬依赖）。
 */

import assert from 'node:assert/strict';
import {
  FixedWingBaseController,
  DEFAULT_BATTLEFIELD_BOUNDS,
  computeNearestEdgeInbound,
  computeRayBoundsExitDist,
  resolveFixedWingInboundSpeedMps,
  computeL1OrbitCommand,
  computeEnergyManeuverDeltaMps,
  sampleAheadMaxTerrainY,
  evaluateWeaponFogAccess,
  FIXED_WING_REGISTRY,
  getFixedWingSpecStrict,
  isRegisteredFixedWingSlug,
} from '../../src/程序化地图/固定翼底座.mjs';
import {
  GLOBAL_BALANCE_SCALES,
  deriveGau8BurstPulseDamage,
} from '../../src/程序化地图/数值基底与倍率规范.mjs';
import { HybridTerrainSupport, safeTerrainHeightAt } from '../../src/程序化地图/高度支撑.mjs';
import {
  computeEngineMotionState,
  chooseSpatialEngines,
  VehicleSpatialAudioController,
} from '../../src/程序化地图/载具空间音效.mjs';
import { formatDragLineAmmoPreview } from '../../src/交互系统/指令与标绘层.mjs';

function makeMockPlaneUnit(slug = 'US_A10', id = 'fw_test_1') {
  return {
    id,
    slug,
    name: slug === 'US_A10' ? 'A-10C Thunderbolt II' : slug,
    shortName: slug === 'US_A10' ? 'A-10C' : slug,
    role: 'fixed_wing',
    alive: true,
    node: {
      visible: true,
      position: {
        x: 150,
        y: 215,
        z: 36,
        set(nx, ny, nz) {
          this.x = nx;
          this.y = ny;
          this.z = nz;
        },
      },
      rotation: { x: 0, y: 0, z: 0 },
      updateMatrixWorld() {},
    },
  };
}

async function runTests() {
  const flatTerrain = {
    baseY: 2.0,
    heightAt() {
      return this.baseY;
    },
  };

  // 1. M1.1 computeEngineMotionState 油门与加力工况联动
  {
    const orbitMot = computeEngineMotionState({
      role: 'fixed_wing',
      flightAttitude: { customControlled: true, flightState: 'orbit', throttleLevel: 0.55, pitchDeg: 2.8, afterburnerActive: false },
    });
    assert.equal(orbitMot.name, '巡航盘旋');
    assert.equal(orbitMot.gain, 0.36);
    assert.equal(orbitMot.rate, 1.0);
    assert.equal(orbitMot.filterHz, 3200);
    assert.equal(orbitMot.throttleLevel, 0.55);
    assert.equal(orbitMot.afterburnerActive, false);

    const transitMot = computeEngineMotionState({
      role: 'fixed_wing',
      flightAttitude: { customControlled: true, flightState: 'strafe', throttleLevel: 0.70, pitchDeg: -4, afterburnerActive: false },
    });
    assert.equal(transitMot.name, '入航切入');
    assert.equal(transitMot.gain, 0.44);
    assert.equal(transitMot.rate, 1.05);
    assert.equal(transitMot.filterHz, 3800);

    const strafeMot = computeEngineMotionState({
      role: 'fixed_wing',
      flightAttitude: { customControlled: true, flightState: 'strafe', throttleLevel: 0.85, pitchDeg: -15, afterburnerActive: false },
    });
    assert.equal(strafeMot.name, '俯冲突击');
    assert.ok(strafeMot.gain >= 0.52 && strafeMot.gain <= 0.56);
    assert.ok(strafeMot.rate >= 1.09 && strafeMot.rate <= 1.13);
    assert.ok(strafeMot.filterHz >= 4500);

    const egressMot = computeEngineMotionState({
      role: 'fixed_wing',
      flightAttitude: { customControlled: true, flightState: 'egress', throttleLevel: 1.0, pitchDeg: 22, afterburnerActive: false },
    });
    assert.equal(egressMot.name, '满推拉升');
    assert.equal(egressMot.gain, 0.56);
    assert.equal(egressMot.rate, 1.14);
    assert.equal(egressMot.filterHz, 5000);

    const abMot = computeEngineMotionState({
      role: 'fixed_wing',
      flightAttitude: { customControlled: true, flightState: 'rtb', throttleLevel: 1.0, pitchDeg: 10, afterburnerActive: true },
    });
    assert.equal(abMot.name, '加力全推');
    assert.equal(abMot.gain, 0.64);
    assert.equal(abMot.rate, 1.18);
    assert.equal(abMot.filterHz, 5800);
    assert.equal(abMot.afterburnerActive, true);
  }

  // 2. M2.1 L1 连续盘旋收敛与协调坡度（圆外 / 圆内无硬吸附平滑归圈）
  {
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_l1');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });

    // 稳态圆周采样
    const steadyCmd = computeL1OrbitCommand({
      posX: 150,
      posZ: 0,
      yaw: 0,
      speedMps: 97.5,
      orbitCenter: { x: 0, z: 0 },
      orbitRadius: 150,
    });
    assert.ok(steadyCmd.bankDegCmd >= -42 && steadyCmd.bankDegCmd <= -18, `稳态坡度越界: ${steadyCmd.bankDegCmd}`);
    assert.ok(Math.abs(steadyCmd.bankDegCmd) < 40, '稳态盘旋不得误触发涡流阈值 40°');

    // 从偏离圆周 r+140m 平滑收敛至 150m±4m
    unit.node.position.set(290, 215, 0);
    unit.node.rotation.y = 0.25;
    let simT = 0;
    for (let i = 0; i < 600; i += 1) {
      simT += 1 / 60;
      ctrl.step(unit, 1 / 60, simT, { terrainSupport: flatTerrain });
    }
    const finalDist = Math.hypot(unit.node.position.x, unit.node.position.z);
    assert.ok(Math.abs(finalDist - 150) <= 5.0, `L1 盘旋收敛半径偏差过大: ${finalDist}`);
    assert.ok(st.rollDeg >= -42 && st.rollDeg <= -18, `L1 盘旋实测滚转角越界: ${st.rollDeg}`);
    assert.ok(Math.abs(unit.node.position.y - 215) <= 3.0, `L1 盘旋高程偏差: ${unit.node.position.y}`);
  }

  // 3. M2.1 轻量能量机动（俯冲加速 vs 拉起掉速）
  {
    const diveDv = computeEnergyManeuverDeltaMps(-18, 1.0);
    const climbDv = computeEnergyManeuverDeltaMps(22, 1.0);
    assert.ok(diveDv > 1.0, `俯冲应产生正加速度: ${diveDv}`);
    assert.ok(climbDv < -1.0, `爬升应产生负加速度: ${climbDv}`);
  }

  // 4. M1.3 Hydra 70 三挂点循环发射 & 打空 21 发保留 3 具空巢
  {
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_hydra');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const hydra = st.weapons.find(w => w.id === 'hydra70_rocket');
    assert.equal(hydra.keepPylonWhenEmpty, true);
    assert.deepEqual(hydra.pylonIndices, [10, 11, 12]);

    const cycledPylons = [];
    for (let i = 0; i < 21; i += 1) {
      hydra.ammo -= 1;
      const p = ctrl._consumePylon(st, hydra);
      cycledPylons.push(p?.index);
    }
    assert.equal(hydra.ammo, 0);
    assert.deepEqual(cycledPylons.slice(0, 6), [10, 11, 12, 10, 11, 12]);
    const telAfter = ctrl.getWeaponsTelemetry(unit).find(w => w.id === 'hydra70_rocket');
    assert.equal(telAfter.visiblePylonCount, 3, 'Hydra 打空后 3 具 LAU-131 空巢应保留可见');
  }

  // 5. M2.2 2+2+2 双发脉冲热诱弹 & 坠毁渐进加速滚转 + 弹射弧 + 撞地
  {
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_flare_crash');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });

    ctrl._enterEgress(st, 10.0, null);
    assert.equal(st.flareBurstCount, 1);
    assert.equal(st.flareQueue.length, 6);
    assert.ok(Math.abs(st.flareQueue[0].fireAt - 10.22) < 1e-4);
    assert.equal(st.flareQueue[0].fireAt, st.flareQueue[1].fireAt, '第一拍应左右双发同步抛洒');
    assert.ok(Math.abs(st.flareQueue[2].fireAt - 10.40) < 1e-4, '第二拍应间隔 0.18s');
    assert.equal(st.flareQueue[2].sideSign, -st.flareQueue[3].sideSign);

    // 坠毁过程：滚转速率渐增 + 弹射座椅触发 + 撞地清空涡流
    let ejectCalls = 0;
    let skidCalls = 0;
    const mockVfx = {
      spawnEjectionArc: () => { ejectCalls += 1; return true; },
      spawnCrashSkidTrail: () => { skidCalls += 1; return true; },
      spawnExplosion: () => {},
      spawnDamageSmokePuff: () => {},
      emitCrashSmokeRibbon: () => {},
      fadeWingtipVortex: () => {},
    };
    ctrl.triggerCommand(unit, 'crash', { x: 0, z: 0 }, { simNowSec: 12.0, vfxEngine: mockVfx });
    let t = 12.0;
    for (let i = 0; i < 400 && !st.crashed; i += 1) {
      t += 1 / 60;
      ctrl.step(unit, 1 / 60, t, { terrainSupport: flatTerrain, vfxEngine: mockVfx });
    }
    assert.equal(st.ejectionTriggered, true, '高空坠毁初段应触发弹射座椅白烟弧');
    assert.equal(ejectCalls, 1, '弹射座椅每架次仅触发 1 次');
    assert.equal(st.crashed, true, '坠毁最终应落地进入 crashed');
    assert.equal(skidCalls, 1, '撞地瞬间应生成地面滑行拖痕');
    assert.equal(st.wingtipVortexActive, false, '撞地后翼尖涡流必须关闭');
  }

  // 6. M3.1 入航曲线导出 & M3.2 拖线预估耗弹预览
  {
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_path');
    ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const res = ctrl.issueStrikeCommand(unit, {
      cmd: 'strafe',
      startPos: { x: 400, z: 200 },
      endPos: { x: 520, z: 200 },
    }, { simNowSec: 1, terrainSupport: flatTerrain });
    assert.equal(res.ok, true);
    const pPath = ctrl.getPredictedFlightPath(unit);
    assert.equal(pPath.phase, 'transit');
    assert.equal(pPath.goAroundCount, 0);
    assert.equal(pPath.phaseLabel, '绕飞入航');
    assert.ok(Array.isArray(pPath.approachCurve) && pPath.approachCurve.length >= 6, 'transit 应输出 >=6 个贝塞尔入航采样点');

    const strafeOk = formatDragLineAmmoPreview({ kind: 'autocannon', strafeLenMinM: 60, strafeLenMaxM: 240, roundsPerMeter: 0.85, ammo: 1150 }, 120);
    assert.equal(strafeOk.text, '120m · ~102发');
    assert.equal(strafeOk.insufficient, false);

    const strafeLow = formatDragLineAmmoPreview({ kind: 'autocannon', strafeLenMinM: 60, strafeLenMaxM: 240, roundsPerMeter: 0.85, ammo: 40 }, 120);
    assert.equal(strafeLow.text, '120m · 余弹仅 40');
    assert.equal(strafeLow.insufficient, true);

    const rocketOk = formatDragLineAmmoPreview({ kind: 'rocket', strafeLenMinM: 60, strafeLenMaxM: 180, salvoCount: 7, ammo: 21 }, 90);
    assert.equal(rocketOk.text, '90m · 7发齐射');
    assert.equal(rocketOk.insufficient, false);
  }

  // 7. M3.3 Winchester 弹罄事件、默认自动 RTB 与可召回留场 + Bingo 锁定隔离
  {
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 }, autoRtbOnWinchester: true });
    const unit = makeMockPlaneUnit('US_A10', 'fw_winchester');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    let winEvents = 0;
    ctrl.depleteGroundAmmo(unit, {
      simNowSec: 5.0,
      onWinchester: () => { winEvents += 1; },
    });
    assert.equal(winEvents, 1, '全对地弹罄应触发一次 onWinchester 回调');
    assert.equal(st.winchesterState, 'rtb_winchester');
    assert.equal(st.flightState, 'rtb');

    const recallRes = ctrl.cancelEvacuate(unit);
    assert.equal(recallRes.ok, true, 'Winchester 自动 RTB 应允许玩家按 T 召回');
    assert.equal(st.flightState, 'orbit');
    assert.equal(st.winchesterState, 'winchester');
    // 召回后继续推进 step，不得再次自动拉起 RTB
    ctrl.step(unit, 0.1, 5.2, { terrainSupport: flatTerrain });
    assert.equal(st.flightState, 'orbit', 'Winchester 召回后应稳稳留场侦察不再自动返航');

    // 对照：Bingo Fuel 必须仍强制锁定不可召回
    ctrl.setFuelRatio(unit, 0.08);
    ctrl.step(unit, 0.1, 5.4, { terrainSupport: flatTerrain });
    assert.equal(st.flightState, 'rtb');
    const bingoRecall = ctrl.cancelEvacuate(unit);
    assert.equal(bingoRecall.ok, false);
    assert.equal(bingoRecall.bingoLocked, true);
  }

  // 8. M3.4 三点前方地形前瞻防撞 & A-10C 永不触发音爆/加力
  {
    const ridgeTerrain = {
      heightAt: (x, z) => (z > 120 ? 130 : 2),
    };
    const maxAhead = sampleAheadMaxTerrainY(ridgeTerrain, 0, 0, 0, 97.5);
    assert.equal(maxAhead, 130, '前方 120/240/360m 探测应捕获前方 130m 山脊');

    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_lookahead');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    unit.node.position.set(0, 145, 0);
    unit.node.rotation.y = 0;
    st.orbitAltitude = 140;
    st.pitchDeg = -4;
    for (let i = 0; i < 45; i += 1) {
      ctrl.step(unit, 1 / 60, i / 60, { terrainSupport: ridgeTerrain });
    }
    assert.ok(st.pitchDeg > 2.5, `低空面向前方高地形应触发正俯仰平滑改出: ${st.pitchDeg}`);
    assert.ok(unit.node.position.y >= 150, `前瞻防撞应平滑抬升高度越障: ${unit.node.position.y}`);

    let boomCount = 0;
    const abRes = ctrl.triggerAfterburnerAndSonicBoom(unit, 100, {
      audioBridge: { playSonicBoom: () => { boomCount += 1; } },
    });
    assert.equal(abRes.triggered, false);
    assert.equal(abRes.reason, 'subsonic_disabled');
    assert.equal(boomCount, 0);
  }

  // 9. SCAV-37: GAU-8 脉冲拆分总伤与 SSOT deriveGau8BurstPulseDamage 精确守恒（且无二次 damageScale 缩放）
  {
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_gau8_ssot');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const gau8 = st.weapons.find(w => w.id === 'gau8_30mm');
    // 模拟非整数三分拆分（例如 3.333...）与预缩放 damageScale=2.0，核验末点补余精确守恒且无二次缩放
    const customScaledDamage = 4.5; // 相当于 base=2.25 * damageScale=2.0
    gau8.damage = customScaledDamage;
    ctrl.issueStrikeCommand(unit, {
      cmd: 'strafe',
      startPos: { x: 0, z: 200 },
      endPos: { x: 0, z: 320 },
      fastApproach: true,
    }, { simNowSec: 1.0, terrainSupport: flatTerrain });

    let pulsesVerified = 0;
    let simT = 1.0;
    for (let i = 0; i < 120 && pulsesVerified < 5; i += 1) {
      const prevAmmo = gau8.ammo;
      const prevProjIds = new Set(st.projectiles.map(p => p.id));
      simT += 1 / 60;
      ctrl.step(unit, 1 / 60, simT, { terrainSupport: flatTerrain });
      const consumed = prevAmmo - gau8.ammo;
      if (consumed > 0) {
        const added = st.projectiles.filter(p => !prevProjIds.has(p.id) && p.kind === 'tracer30mm');
        assert.ok(added.length === 2 || added.length === 3, `GAU-8 单脉冲应拆为 2 或 3 弹点，实际 ${added.length}`);
        const sumDmg = added.reduce((acc, p) => acc + p.damage, 0);
        const expected = deriveGau8BurstPulseDamage(customScaledDamage, consumed, { damageScale: 1.0 });
        assert.ok(Math.abs(sumDmg - expected) < 1e-12, `GAU-8 脉冲总伤守恒失败: sum=${sumDmg} expected=${expected}`);
        // 确认未对已缩放的 w.damage 再乘一次 damageScale
        const defaultExpected = deriveGau8BurstPulseDamage(2.25, consumed, GLOBAL_BALANCE_SCALES) * 2.0;
        assert.ok(Math.abs(sumDmg - defaultExpected) < 1e-12, `GAU-8 不得二次缩放 damageScale: sum=${sumDmg} expected=${defaultExpected}`);
        pulsesVerified += 1;
      }
    }
    assert.ok(pulsesVerified >= 3, `应至少验证 3 次 GAU-8 脉冲，实际 ${pulsesVerified}`);
  }

  // 10. SCAV-37: 弹体超时 age >= maxLife 未命中地面/目标时不触发 onTargetImpact 与爆炸，仅停止 gbu31 哨音并清理
  {
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_timeout');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const gbu = st.weapons.find(w => w.id === 'gbu31_jdam');
    const bombProj = ctrl._spawnProjectile(st, {
      kind: 'gbu31',
      weapon: gbu,
      origin: { x: 0, y: 2000, z: 0 },
      target: { x: 0, y: 2, z: 5000 },
      vel: { x: 0, y: 0, z: 10 },
      gravityScale: 0.01,
      ballistic: true,
      simNowSec: 10.0,
    });
    bombProj.maxLife = 0.25;

    let explosions = 0;
    let impacts = 0;
    let stoppedWhistles = 0;
    const mockVfx = {
      spawnExplosion: () => { explosions += 1; },
      pushActiveOrdnanceInstance: () => {},
    };
    const mockAudio = {
      updateOrdnanceWhistle: () => {},
      stopOrdnanceWhistle: (id, opts) => {
        if (id === bombProj.id && opts?.immediate === true) stoppedWhistles += 1;
      },
      scheduleWorldEvent: () => {},
    };
    for (let i = 0; i < 6; i += 1) {
      ctrl._stepProjectiles(st, 0.06, 10.0 + (i + 1) * 0.06, {
        terrainSupport: flatTerrain,
        vfxEngine: mockVfx,
        audioBridge: mockAudio,
        onTargetImpact: () => { impacts += 1; },
      });
    }
    assert.equal(st.projectiles.length, 0, '超时弹体必须被清理');
    assert.equal(explosions, 0, '超时弹体绝不能触发爆炸 VFX');
    assert.equal(impacts, 0, '超时弹体绝不能触发 onTargetImpact');
    assert.equal(stoppedWhistles, 1, 'gbu31 超时必须停止哨音');
  }

  // 11. SCAV-37: 真实命中携带向后兼容完整元数据（attackerId/attackerRole/weaponKind/pen/canBlastThroughWalls/simNowSec/projectileId/directSlot/directId）
  {
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_meta');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const agm = st.weapons.find(w => w.id === 'agm65_maverick');
    const missileProj = ctrl._spawnProjectile(st, {
      kind: 'agm65',
      weapon: agm,
      origin: { x: 0, y: 12, z: 0 },
      target: { x: 0, y: 2, z: 20 },
      speed: 320,
      guided: true,
      simNowSec: 25.0,
    });
    const captured = [];
    ctrl._stepProjectiles(st, 0.1, 25.1, {
      terrainSupport: flatTerrain,
      onTargetImpact: (payload) => captured.push(payload),
    });
    assert.equal(captured.length, 1);
    const ev = captured[0];
    assert.equal(ev.attackerId, 'fw_meta');
    assert.equal(ev.attackerRole, 'fixed_wing');
    assert.equal(ev.weaponKind, 'agm65');
    assert.equal(ev.weaponId, 'agm65_maverick');
    assert.equal(ev.pen, 900);
    assert.equal(ev.canBlastThroughWalls, true);
    assert.equal(ev.simNowSec, 25.1);
    assert.equal(ev.projectileId, missileProj.id);
    assert.equal(ev.directSlot, -1);
    assert.equal(ev.directId, 0);
    assert.equal(ev.damage, agm.damage);
  }

  // 12. SCAV-37: 传入 resolveDirectSegmentHit 时提前命中目标点并透传 directSlot/directId，不传时 AIR LAB 行为不变
  {
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_direct_hit');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const gau8 = st.weapons.find(w => w.id === 'gau8_30mm');

    // (a) 传入 resolveDirectSegmentHit：高空途中直击活体，提前按命中点结算
    ctrl._spawnProjectile(st, {
      kind: 'tracer30mm',
      weapon: gau8,
      origin: { x: 0, y: 60, z: 0 },
      target: { x: 0, y: 2, z: 200 },
      speed: 1000,
      simNowSec: 30.0,
    });
    const directCaptured = [];
    ctrl._stepProjectiles(st, 0.05, 30.05, {
      terrainSupport: flatTerrain,
      resolveDirectSegmentHit: (x0, y0, z0, x1, y1, z1, proj, out) => {
        out.hit = true;
        out.x = (x0 + x1) * 0.5;
        out.y = (y0 + y1) * 0.5;
        out.z = (z0 + z1) * 0.5;
        out.slot = 17;
        out.entityId = 4201;
        return out;
      },
      onTargetImpact: (payload) => directCaptured.push(payload),
    });
    assert.equal(directCaptured.length, 1, '传入 resolveDirectSegmentHit 应立即命中结算');
    assert.equal(st.projectiles.length, 0);
    assert.equal(directCaptured[0].directSlot, 17);
    assert.equal(directCaptured[0].directId, 4201);
    assert.equal(directCaptured[0].pen, 75);
    assert.ok(directCaptured[0].pos.y > 40, `直击高度应保留目标点而非落到地面: ${directCaptured[0].pos.y}`);

    // (b) 不传 resolveDirectSegmentHit：同样位置与步长不提前命中，继续正常飞行（零影响 AIR LAB）
    ctrl._spawnProjectile(st, {
      kind: 'tracer30mm',
      weapon: gau8,
      origin: { x: 0, y: 60, z: 0 },
      target: { x: 0, y: 2, z: 200 },
      speed: 1000,
      simNowSec: 31.0,
    });
    const airLabCaptured = [];
    ctrl._stepProjectiles(st, 0.05, 31.05, {
      terrainSupport: flatTerrain,
      onTargetImpact: (payload) => airLabCaptured.push(payload),
    });
    assert.equal(airLabCaptured.length, 0, '未传 resolveDirectSegmentHit 时中段不得提前结算');
    assert.equal(st.projectiles.length, 1, '未传 resolveDirectSegmentHit 时弹体继续正常飞行');
  }

  // 13. SCAV-37 返工回归：穿地先于地下直击（拒绝地下直击，即使 crossedTarget 指向地下）+ 普通穿地精确插值交点
  {
    const zeroTerrain = { heightAt: () => 0 };
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_terrain_order');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const gau8 = st.weapons.find(w => w.id === 'gau8_30mm');

    // (a) 弹段 (0,10,0)->(45,-20,0)、瞄准点 (30,-10,0)，地下直击在 (22.5,-5,0)（t=0.5），但平地 y=0.55 在 t=0.315 先穿透
    const pUnder = ctrl._spawnProjectile(st, {
      kind: 'tracer30mm',
      weapon: gau8,
      origin: { x: 0, y: 10, z: 0 },
      target: { x: 30, y: -10, z: 0 },
      speed: 100,
      simNowSec: 40.0,
    });
    pUnder.vx = 450;
    pUnder.vy = -300;
    pUnder.vz = 0;

    const underCaptured = [];
    ctrl._stepProjectiles(st, 0.1, 40.1, {
      terrainSupport: zeroTerrain,
      resolveDirectSegmentHit: (_x0, _y0, _z0, _x1, _y1, _z1, _proj, out) => {
        out.hit = true;
        out.x = 22.5;
        out.y = -5;
        out.z = 0;
        out.slot = 9;
        out.entityId = 909;
        return out;
      },
      onTargetImpact: (payload) => underCaptured.push(payload),
    });
    assert.equal(underCaptured.length, 1, '穿地弹体应触发一次地面着弹');
    assert.equal(underCaptured[0].directSlot, -1, '穿地之后的地下直击必须被拒绝');
    assert.equal(underCaptured[0].directId, 0, '穿地之后的地下直击 directId 必须为 0');
    const expectedX1 = 45 * (10 - 0.55) / 30; // 14.175
    assert.ok(Math.abs(underCaptured[0].pos.x - expectedX1) < 0.05, `穿地着弹点应为真实地形交点 ${expectedX1}，实际 ${underCaptured[0].pos.x}`);

    // (b) 普通穿地 (0,10,0)->(40,-10,0)（远目标不触发 crossedTarget），着弹点落在真实交点 x≈18.9 而非帧末 x=40
    const pGround = ctrl._spawnProjectile(st, {
      kind: 'tracer30mm',
      weapon: gau8,
      origin: { x: 0, y: 10, z: 0 },
      target: { x: 200, y: 0, z: 0 },
      speed: 100,
      simNowSec: 41.0,
    });
    pGround.vx = 400;
    pGround.vy = -200;
    pGround.vz = 0;

    const groundCaptured = [];
    ctrl._stepProjectiles(st, 0.1, 41.1, {
      terrainSupport: zeroTerrain,
      onTargetImpact: (payload) => groundCaptured.push(payload),
    });
    assert.equal(groundCaptured.length, 1);
    assert.ok(Math.abs(groundCaptured[0].pos.x - 18.9) < 0.05, `普通穿地着弹点应插值在 x≈18.9 而非帧末 40，实际 ${groundCaptured[0].pos.x}`);
    assert.ok(Math.abs(groundCaptured[0].pos.y - 0.15) < 1e-4);
  }

  // 14. SCAV-37 返工回归：弹体在帧内过期时截断存活段至 maxValidT，过期后直击/着地均丢弃（零爆炸/零伤害），过期前直击仍正常生效
  {
    const zeroTerrain = { heightAt: () => 0 };
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_midframe_expiry');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const gbu = st.weapons.find(w => w.id === 'gbu31_jdam');

    // (a) 弹龄 0.20s / 寿命 0.25s / 步长 0.10s -> maxValidT = 0.5；传入回调的终点须截断在 x=50，且强行返回 t=0.8 (x=80) 必须被拒绝
    const pExp = ctrl._spawnProjectile(st, {
      kind: 'gbu31',
      weapon: gbu,
      origin: { x: 0, y: 100, z: 0 },
      target: { x: 500, y: 0, z: 0 },
      vel: { x: 1000, y: 0, z: 0 },
      gravityScale: 0.001,
      ballistic: true,
      simNowSec: 50.0,
    });
    pExp.age = 0.20;
    pExp.maxLife = 0.25;

    let seenEndX = -1;
    let expExplosions = 0;
    let expImpacts = 0;
    let expStoppedWhistles = 0;
    ctrl._stepProjectiles(st, 0.10, 50.10, {
      terrainSupport: zeroTerrain,
      vfxEngine: { spawnExplosion: () => { expExplosions += 1; }, pushActiveOrdnanceInstance: () => {} },
      audioBridge: {
        updateOrdnanceWhistle: () => {},
        stopOrdnanceWhistle: (id, opts) => { if (id === pExp.id && opts?.immediate === true) expStoppedWhistles += 1; },
      },
      resolveDirectSegmentHit: (_x0, _y0, _z0, x1, _y1, _z1, _proj, out) => {
        seenEndX = x1;
        // 即使敌对回调无视截断终点强行返回 t=0.8 的点，也必须被 maxValidT 拦截
        out.hit = true;
        out.x = 80;
        out.y = 100;
        out.z = 0;
        out.slot = 5;
        out.entityId = 505;
        return out;
      },
      onTargetImpact: () => { expImpacts += 1; },
    });
    assert.ok(seenEndX > 0 && seenEndX <= 55, `传给 resolveDirectSegmentHit 的终点应截断至 maxValidT=0.5 附近，实际 x1=${seenEndX}`);
    assert.equal(st.projectiles.length, 0, '过期弹体必须被清理');
    assert.equal(expExplosions, 0, '帧内过期后的直击不得触发爆炸');
    assert.equal(expImpacts, 0, '帧内过期后的直击不得触发 onTargetImpact');
    assert.equal(expStoppedWhistles, 1, 'gbu31 帧内过期必须停止哨音');

    // (b) 同一 maxValidT=0.5 窗口内，若直击发生在 t=0.3（age=0.23 <= 0.25），应正常命中结算
    const pValid = ctrl._spawnProjectile(st, {
      kind: 'tracer30mm',
      weapon: st.weapons.find(w => w.id === 'gau8_30mm'),
      origin: { x: 0, y: 100, z: 0 },
      target: { x: 500, y: 100, z: 0 },
      speed: 1000,
      simNowSec: 51.0,
    });
    pValid.age = 0.20;
    pValid.maxLife = 0.25;
    const validCaptured = [];
    ctrl._stepProjectiles(st, 0.10, 51.10, {
      terrainSupport: zeroTerrain,
      resolveDirectSegmentHit: (_x0, _y0, _z0, _x1, _y1, _z1, _proj, out) => {
        out.hit = true;
        out.x = 30;
        out.y = 100;
        out.z = 0;
        out.slot = 11;
        out.entityId = 1101;
        return out;
      },
      onTargetImpact: (payload) => validCaptured.push(payload),
    });
    assert.equal(validCaptured.length, 1, '寿命窗口内 t=0.3<=0.5 的直击必须正常结算');
    assert.equal(validCaptured[0].directSlot, 11);
    assert.equal(validCaptured[0].directId, 1101);
  }

  // 15. SCAV-37 二次返工回归：偏心山脊前坡首触（精确命中 x≈5.38 并拒绝山后 x=12 直击）
  {
    const eccentricRidge = {
      heightAt: (x) => Math.max(0, 12 - 2 * Math.abs(x - 8)),
    };
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_eccentric_ridge');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const gau8 = st.weapons.find(w => w.id === 'gau8_30mm');

    const pRidge = ctrl._spawnProjectile(st, {
      kind: 'tracer30mm',
      weapon: gau8,
      origin: { x: 0, y: 10, z: 0 },
      target: { x: 40, y: -10, z: 0 },
      speed: 100,
      simNowSec: 60.0,
    });
    pRidge.vx = 400;
    pRidge.vy = -200;
    pRidge.vz = 0;

    const ridgeCaptured = [];
    ctrl._stepProjectiles(st, 0.1, 60.1, {
      terrainSupport: eccentricRidge,
      resolveDirectSegmentHit: (_x0, _y0, _z0, _x1, _y1, _z1, _proj, out) => {
        // 山后 x=12 的直击，位于偏心山脊（首触 x=5.38）之后，必须被拒绝
        out.hit = true;
        out.x = 12;
        out.y = 4;
        out.z = 0;
        out.slot = 3;
        out.entityId = 303;
        return out;
      },
      onTargetImpact: (payload) => ridgeCaptured.push(payload),
    });
    assert.equal(ridgeCaptured.length, 1, '偏心山脊必须命中前坡');
    assert.equal(ridgeCaptured[0].directSlot, -1, '山后直击必须被偏心山脊前坡首触拒绝');
    assert.equal(ridgeCaptured[0].directId, 0);
    assert.ok(Math.abs(ridgeCaptured[0].pos.x - 5.38) < 0.05, `偏心山脊首触点应为 x≈5.38，实际 ${ridgeCaptured[0].pos.x}`);
  }

  // 16. SCAV-37 二次返工回归：gbu31 寿命截止前仍在空中不得因 reachedTarget 提前引爆 + rawT=maxValidT+5e-6 严格拒绝
  {
    const zeroTerrain = { heightAt: () => 0 };
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_strict_expiry');
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const gbu = st.weapons.find(w => w.id === 'gbu31_jdam');

    // (a) gbu31 弹龄 0.20s / 寿命 0.25s / 步长 0.10s -> maxValidT=0.5；在 t=0.5 处仍高于地面判定线，即便距 targetX=8 很近也不得提前引爆
    const pBomb = ctrl._spawnProjectile(st, {
      kind: 'gbu31',
      weapon: gbu,
      origin: { x: 0, y: 8.55, z: 0 },
      target: { x: 8, y: 0, z: 0 },
      vel: { x: 100, y: -100, z: 0 },
      gravityScale: 0.001,
      ballistic: true,
      simNowSec: 70.0,
    });
    pBomb.age = 0.20;
    pBomb.maxLife = 0.25;

    let bombExp = 0;
    let bombImp = 0;
    let bombAudio = 0;
    let bombWhistleStop = 0;
    ctrl._stepProjectiles(st, 0.10, 70.10, {
      terrainSupport: zeroTerrain,
      vfxEngine: { spawnExplosion: () => { bombExp += 1; }, pushActiveOrdnanceInstance: () => {} },
      audioBridge: {
        updateOrdnanceWhistle: () => {},
        scheduleWorldEvent: () => { bombAudio += 1; },
        stopOrdnanceWhistle: (id, opts) => { if (id === pBomb.id && opts?.immediate === true) bombWhistleStop += 1; },
      },
      onTargetImpact: () => { bombImp += 1; },
    });
    assert.equal(st.projectiles.length, 0, '过期航弹必须移除');
    assert.equal(bombImp, 0, 'gbu31 寿命截止前仍在空中不得因 reachedTarget 提前结算伤害');
    assert.equal(bombExp, 0, 'gbu31 过期不得触发爆炸');
    assert.equal(bombAudio, 0, 'gbu31 过期不得播放撞击音效');
    assert.equal(bombWhistleStop, 1, 'gbu31 过期必须停止哨音');

    // (b) 直击回调返回 rawT = maxValidT + 5e-6（0.500005）必须被严格拒绝（零正容差）
    const pTiny = ctrl._spawnProjectile(st, {
      kind: 'tracer30mm',
      weapon: st.weapons.find(w => w.id === 'gau8_30mm'),
      origin: { x: 0, y: 100, z: 0 },
      target: { x: 500, y: 100, z: 0 },
      speed: 1000,
      simNowSec: 71.0,
    });
    pTiny.age = 0.20;
    pTiny.maxLife = 0.25;
    let tinyImp = 0;
    let tinyExp = 0;
    ctrl._stepProjectiles(st, 0.10, 71.10, {
      terrainSupport: zeroTerrain,
      vfxEngine: { spawnExplosion: () => { tinyExp += 1; }, pushActiveOrdnanceInstance: () => {} },
      resolveDirectSegmentHit: (_x0, _y0, _z0, _x1, _y1, _z1, _proj, out) => {
        out.hit = true;
        out.x = 100 * 0.500005; // rawT = 0.500005 > maxValidT(0.5)
        out.y = 100;
        out.z = 0;
        out.slot = 2;
        out.entityId = 202;
        return out;
      },
      onTargetImpact: () => { tinyImp += 1; },
    });
    assert.equal(tinyImp, 0, 'rawT = maxValidT + 5e-6 必须严格拒绝');
    assert.equal(tinyExp, 0, 'rawT = maxValidT + 5e-6 不得触发爆炸');
    assert.equal(st.projectiles.length, 0);
  }

  // 17. 寿命截止端点 IEEE-754 舍入保护：0.20s/0.25s/dt=0.10s 的精确 t=0.5 命中与 (0,100,0)->(1,101,1) 端点直击均不得漏判
  {
    const base = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const u = makeMockPlaneUnit('US_A10', 'a10_cutoff_exact');
    const st = base.attachUnit(u, { orbitCenter: { x: 0, z: 0 } });
    for (const kind of ['rocket', 'agm65', 'tracer30mm']) {
      st.projectiles.push({
        id: `exact_half_${kind}`,
        weaponId: kind === 'rocket' ? 'hydra70_rocket' : kind === 'agm65' ? 'agm65_maverick' : 'gau8_30mm',
        kind,
        x: 0, y: 100, z: 0,
        vx: 10, vy: 10, vz: 10,
        speed: Math.hypot(10, 10, 10),
        launchSpeed: 17.32,
        maxSpeed: 17.32,
        boostAccelSec: 0,
        targetX: 500, targetY: 0, targetZ: 500,
        guided: false,
        ballistic: false,
        gravityScale: 0,
        explosionTier: 'light',
        impactAudioKey: 'explosion_light',
        damage: 7.5,
        pen: 40,
        splashInnerM: 3,
        splashOuterM: 8.5,
        edgeMultiplier: 0.25,
        canBlastThroughWalls: true,
        age: 0.20,
        maxLife: 0.25,
        traveledDist: 0,
      });
      const hits = [];
      base._stepProjectiles(st, 0.10, 10.0, {
        terrainSupport: { heightAt: () => 0 },
        resolveDirectSegmentHit: (x0, y0, z0, x1, y1, z1, _p, out) => {
          out.hit = true;
          out.x = x1;
          out.y = y1;
          out.z = z1;
          out.slot = 5;
          out.entityId = 505;
          return out;
        },
        onTargetImpact: (ev) => hits.push(ev),
      });
      assert.equal(hits.length, 1, `${kind} 在寿命截止精确端点 t=0.5 必须命中不得因浮点舍入漏判`);
      assert.equal(hits[0].directSlot, 5);
    }
    // 未过期 (0,100,0) -> (1,101,1) 原样返回终点也不得因 1.0000000000000002 漏判
    st.projectiles.push({
      id: 'exact_end_diag',
      weaponId: 'hydra70_rocket',
      kind: 'rocket',
      x: 0, y: 100, z: 0,
      vx: 10, vy: 10, vz: 10,
      speed: Math.hypot(10, 10, 10),
      launchSpeed: 17.32,
      maxSpeed: 17.32,
      boostAccelSec: 0,
      targetX: 500, targetY: 0, targetZ: 500,
      guided: false,
      ballistic: false,
      gravityScale: 0,
      explosionTier: 'light',
      impactAudioKey: 'explosion_light',
      damage: 7.5,
      pen: 40,
      splashInnerM: 3,
      splashOuterM: 8.5,
      edgeMultiplier: 0.25,
      canBlastThroughWalls: true,
      age: 0.0,
      maxLife: 2.0,
      traveledDist: 0,
    });
    const diagHits = [];
    base._stepProjectiles(st, 0.10, 10.1, {
      terrainSupport: { heightAt: () => 0 },
      resolveDirectSegmentHit: (_x0, _y0, _z0, x1, y1, z1, _p, out) => {
        out.hit = true;
        out.x = x1;
        out.y = y1;
        out.z = z1;
        out.slot = 6;
        out.entityId = 606;
        return out;
      },
      onTargetImpact: (ev) => diagHits.push(ev),
    });
    assert.equal(diagHits.length, 1, '未过期对角弹段终点直击不得因 1.0000000000000002 舍入漏判');
  }

  // 18. 陡峭空中窄山脊（坡度 6）命中前坡 x≈7.575m 拒绝山后直击，且真实 HybridTerrainSupport 热路径 0 次 query 分配
  {
    const base = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const u = makeMockPlaneUnit('US_A10', 'a10_steep_ridge');
    const st = base.attachUnit(u, { orbitCenter: { x: 0, z: 0 } });
    st.projectiles.push({
      id: 'steep_ridge_rocket',
      weaponId: 'hydra70_rocket',
      kind: 'rocket',
      x: 0, y: 10, z: 0,
      vx: 400, vy: 0, vz: 0,
      speed: 400,
      launchSpeed: 400,
      maxSpeed: 400,
      boostAccelSec: 0,
      targetX: 200, targetY: 10, targetZ: 0,
      guided: false,
      ballistic: false,
      gravityScale: 0,
      explosionTier: 'light',
      impactAudioKey: 'explosion_light',
      damage: 7.5,
      pen: 40,
      splashInnerM: 3,
      splashOuterM: 8.5,
      edgeMultiplier: 0.25,
      canBlastThroughWalls: true,
      age: 0,
      maxLife: 3.0,
      traveledDist: 0,
    });
    const ridgeImpacts = [];
    base._stepProjectiles(st, 0.1, 11.0, {
      terrainSupport: { heightAt: (x) => Math.max(0, 12 - 6 * Math.abs(x - 8)) },
      resolveDirectSegmentHit: (_x0, _y0, _z0, _x1, _y1, _z1, _p, out) => {
        out.hit = true;
        out.x = 12;
        out.y = 10;
        out.z = 0;
        out.slot = 19;
        out.entityId = 1919;
        return out;
      },
      onTargetImpact: (ev) => ridgeImpacts.push(ev),
    });
    assert.equal(ridgeImpacts.length, 1);
    assert.equal(ridgeImpacts[0].directSlot, -1, '陡峭空中窄脊必须拦截山后直击');
    assert.ok(Math.abs(ridgeImpacts[0].pos.x - 7.575) < 0.2, `前坡首触应在 x≈7.575m，实际 ${ridgeImpacts[0].pos.x}`);

    // 真实 HybridTerrainSupport 零 query 分配核验（无补丁网格）
    let queryCalls = 0;
    const hf = {
      width: 64, height: 64,
      minX: -100, minZ: -100, maxX: 26, maxZ: 26,
      stepX: 2, stepZ: 2,
      minH: 0, maxH: 5,
      qGrid: new Uint16Array(64 * 64),
    };
    class FakeHybridSupport {
      constructor() {
        this.hf = hf;
        this.scaleH = (hf.maxH - hf.minH) / 65534.0;
        this.patchTiles = new Map();
      }
      heightAt() { queryCalls += 1; return 0; }
    }
    const hybrid = new FakeHybridSupport();
    st.projectiles.push({
      id: 'hybrid_zero_alloc_low',
      weaponId: 'hydra70_rocket',
      kind: 'rocket',
      x: -20, y: 2, z: 0,
      vx: 400, vy: 0, vz: 0,
      speed: 400,
      launchSpeed: 400,
      maxSpeed: 400,
      boostAccelSec: 0,
      targetX: 200, targetY: 2, targetZ: 0,
      guided: false,
      ballistic: false,
      gravityScale: 0,
      explosionTier: 'light',
      impactAudioKey: 'explosion_light',
      damage: 7.5,
      pen: 40,
      splashInnerM: 3,
      splashOuterM: 8.5,
      edgeMultiplier: 0.25,
      canBlastThroughWalls: true,
      age: 0,
      maxLife: 3.0,
      traveledDist: 0,
    });
    base._stepProjectiles(st, 0.1, 11.1, { terrainSupport: hybrid });
    assert.equal(queryCalls, 0, 'HybridTerrainSupport 无补丁区域扫描必须走零分配标量快路径（0 次 heightAt/query 对象分配）');
  }

  // 19. SCAV-26 制导锁定视野校验、飞行途中目标脱锁不耗弹与坐标盲射放行
  {
    const fogVisible = () => ({ visible: true, explored: true });
    const fogGray = () => ({ visible: false, explored: true });
    const fogDark = () => ({ visible: false, explored: false });

    const agmSpec = { id: 'agm65_maverick', name: 'AGM-65E2', actionCmd: 'missile', kind: 'missile' };
    const jdamSpec = { id: 'gbu31_jdam', name: 'GBU-31 JDAM', actionCmd: 'bomb', kind: 'bomb' };
    const strafeSpec = { id: 'gau8_30mm', name: 'GAU-8/A', actionCmd: 'strafe', kind: 'autocannon' };

    const agmDark = evaluateWeaponFogAccess(agmSpec, { x: 1000, z: 1000 }, fogDark);
    assert.equal(agmDark.allowed, false, 'AGM-65 对未探索区必须禁锁');
    assert.equal(agmDark.fogBlocked, true);
    assert.equal(agmDark.fogState, 'unexplored');

    const agmGray = evaluateWeaponFogAccess(agmSpec, { x: 1000, z: 1000 }, fogGray);
    assert.equal(agmGray.allowed, false, 'AGM-65 对已探索冷灰雾区同样必须禁锁');
    assert.equal(agmGray.fogState, 'explored');

    const agmLit = evaluateWeaponFogAccess(agmSpec, { x: 1000, z: 1000 }, fogVisible);
    assert.equal(agmLit.allowed, true, 'AGM-65 对实时视野区应允许锁定');
    assert.equal(agmLit.fogBlocked, false);

    const jdamBlind = evaluateWeaponFogAccess(jdamSpec, { x: 1000, z: 1000 }, fogDark);
    assert.equal(jdamBlind.allowed, true, 'JDAM 对迷雾区必须允许坐标盲射');
    assert.equal(jdamBlind.blindFire, true);

    const strafeBlind = evaluateWeaponFogAccess(strafeSpec, { x: 1000, z: 1000 }, fogGray);
    assert.equal(strafeBlind.allowed, true, 'GAU-8 机炮对迷雾区必须允许坐标盲射');
    assert.equal(strafeBlind.blindFire, true);

    // 飞行途中目标失锁校验：先在点亮态下令，入航进入发射窗口后模拟 UAV 撤离导致失锁 -> 绝不扣弹、触发 onStrikeLockLost 并转 egress
    let targetLit = true;
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    ctrl.fogQuery = () => ({ visible: targetLit, explored: true });
    const unit = makeMockPlaneUnit('US_A10', 'fw_lock_lost');
    unit.node.position.set(0, 215, 0);
    unit.node.rotation.y = 0; // 机头直指 +Z
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 } });
    const maverick = st.weapons.find(w => w.id === 'agm65_maverick');
    const ammoBefore = maverick.ammo;

    const cmdRes = ctrl.issueStrikeCommand(unit, {
      cmd: 'missile',
      weaponId: 'agm65_maverick',
      targetPos: { x: 0, z: 900 },
      fastApproach: true,
    }, { simNowSec: 10.0, terrainSupport: flatTerrain });
    assert.equal(cmdRes.ok, true, '点亮态下达 AGM-65 应成功');

    // 直接切入 run 并置于射程窗口内且机头对准，同时熄灭目标视野模拟 UAV 撤离失锁
    st.activeStrike.phase = 'run';
    unit.node.position.set(0, 215, 100);
    unit.node.rotation.y = 0;
    targetLit = false;

    const lockLostEvents = [];
    let simT = 10.0;
    // 先步进 0.5s：处于 1.2s 宽限期内，必须标记 lockLost=true 且未扣弹
    for (let i = 0; i < 10; i += 1) {
      simT += 0.05;
      ctrl.step(unit, 0.05, simT, {
        terrainSupport: flatTerrain,
        onStrikeLockLost: (_u, evt) => lockLostEvents.push(evt),
      });
    }
    assert.equal(maverick.ammo, ammoBefore, '宽限失锁期间绝不能盲发扣弹');
    assert.equal(ctrl.getPredictedFlightPath(unit)?.lockLost, true, '失锁宽限期间应向标绘层暴露 lockLost=true');
    assert.equal(lockLostEvents.length, 0, '未满 1.2s 宽限前暂不中止（给 UAV 复照窗口）');

    // 继续步进 1.0s 超过宽限 -> 触发 missile_lock_lost 并脱离，全程 0 耗弹
    for (let i = 0; i < 25 && st.flightState === 'missile'; i += 1) {
      simT += 0.05;
      ctrl.step(unit, 0.05, simT, {
        terrainSupport: flatTerrain,
        onStrikeLockLost: (_u, evt) => lockLostEvents.push(evt),
      });
    }
    assert.equal(maverick.ammo, ammoBefore, '超时失锁中止后 AGM-65 必须 0 耗弹');
    assert.equal(lockLostEvents.length, 1, '超时失锁必须精确触发 1 次 onStrikeLockLost 回调');
    assert.equal(lockLostEvents[0].type, 'missile_lock_lost');
    assert.equal(st.flightState, 'egress', '失锁中止后应平稳转入 egress 脱离');

    // 宽限期内 UAV 重新点亮恢复锁定 -> 应正常发射并扣减 1 枚导弹
    targetLit = true;
    const cmdRes2 = ctrl.issueStrikeCommand(unit, {
      cmd: 'missile',
      weaponId: 'agm65_maverick',
      targetPos: { x: 0, z: 950 },
      fastApproach: true,
    }, { simNowSec: 20.0, terrainSupport: flatTerrain });
    assert.equal(cmdRes2.ok, true);
    st.activeStrike.phase = 'run';
    unit.node.position.set(0, 215, 100);
    unit.node.rotation.y = 0;
    targetLit = false;
    ctrl.step(unit, 0.1, 20.1, { terrainSupport: flatTerrain });
    assert.equal(st.activeStrike.lockLost, true, '短时遮蔽应先进入失锁等待');
    assert.equal(maverick.ammo, ammoBefore);
    targetLit = true;
    ctrl.step(unit, 0.1, 20.2, { terrainSupport: flatTerrain });
    assert.equal(maverick.ammo, ammoBefore - 1, '宽限期内重新点亮后应立即恢复锁定并成功发射 1 枚');
  }

  // 20. SCAV-75 9km 真实边界射线求交、写实入航航速与长距进场不触发 14s 提前切轨
  {
    const b = DEFAULT_BATTLEFIELD_BOUNDS;
    // (a) 投向地图中心 (0, 0) 未指定方向：必须从最近真实边界北侧外 >=280m 出生（绝不截断在 1400m 内）
    const centerDrop = computeNearestEdgeInbound(0, 0, b, { kind: 'airdrop', cruiseSpeedMps: 165 });
    assert.equal(centerDrop.edge, 'N');
    assert.ok(centerDrop.spawnZ <= b.minZ - 280 + 1e-3, `C-17 必须从北侧真实边界外出生: spawnZ=${centerDrop.spawnZ}`);
    assert.ok(centerDrop.distM >= 4400, `中心点真实进场航程应 >= 4400m，实际 ${centerDrop.distM}m`);
    assert.ok(centerDrop.etaSec >= 30 && centerDrop.etaSec <= 44, `C-17 中心点写实分段 ETA 应约 35~38s，实际 ${centerDrop.etaSec}s`);

    // (b) 自定义航向 customYaw = Math.PI/2 (+X 飞行 → 反向射线命中西侧 W 边界)
    const customDrop = computeNearestEdgeInbound(0, 0, b, { kind: 'airdrop', customYaw: Math.PI / 2, cruiseSpeedMps: 135 });
    assert.equal(customDrop.edge, 'W');
    assert.ok(customDrop.spawnX <= b.minX - 280 + 1e-3, `自定义 +X 航向应从西侧边界外出生: spawnX=${customDrop.spawnX}`);

    // (c) 贴边目标与零退化保护：即使目标贴近东侧边界也不得零距或 Infinity
    const edgeNear = computeNearestEdgeInbound(b.maxX - 5, 0, b, { kind: 'airdrop', customYaw: -Math.PI / 2 });
    assert.equal(edgeNear.edge, 'E');
    assert.ok(Number.isFinite(edgeNear.spawnX) && edgeNear.distM >= 450, `贴边目标应保底 >=450m 走廊: ${edgeNear.distM}`);
    const exitInfo = computeRayBoundsExitDist(0, 0, 1, 0, b);
    assert.equal(exitInfo.edge, 'E');
    assert.ok(Math.abs(exitInfo.distM - 4575) < 1, `从原点向 +X 出界距离应为 4575m，实际 ${exitInfo.distM}`);

    // (d) 固定翼写实航速（去除 240 m/s 假下限）与长距 36s 入航不在 14s 提前切轨
    const a10Spd = resolveFixedWingInboundSpeedMps('US_A10');
    const f15Spd = resolveFixedWingInboundSpeedMps('US_F15E');
    const uavSpd = resolveFixedWingInboundSpeedMps('US_MQ9');
    assert.ok(a10Spd >= 115 && a10Spd <= 140, `A-10C 写实入航速应约 125 m/s，实际 ${a10Spd}`);
    assert.ok(f15Spd <= 180 && f15Spd >= 150, `F-15E 写实入航速应 <=180 m/s，实际 ${f15Spd}`);
    assert.ok(uavSpd >= 70 && uavSpd <= 140, `MQ-9 写实入航速应约 70~120 m/s，实际 ${uavSpd}`);

    const inboundA10 = computeNearestEdgeInbound(0, 0, b, { kind: 'fixed_wing', cruiseSpeedMps: a10Spd });
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_long_edge_inbound');
    unit.node.position.set(inboundA10.spawnX, 215, inboundA10.spawnZ);
    unit.node.rotation.y = inboundA10.entryYaw;
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: 0, z: 0 }, inboundEntry: inboundA10 });
    assert.equal(st.flightState, 'approach');

    // 推进 16 秒（超过旧 14s 硬超时坑）：A-10C 距圆心仍 > 2000m，绝不能提前切入 orbit
    let simT = 0;
    for (let i = 0; i < 160; i += 1) {
      simT += 0.1;
      ctrl.step(unit, 0.1, simT, { terrainSupport: flatTerrain });
    }
    assert.equal(st.flightState, 'approach', '长距 9km 边缘进场满 16s 时不得触发旧 14s 提前切轨 Bug');
    assert.ok(st.speedMps < 160, `A-10C 入航速不得被假超频至 240 m/s，实际 ${st.speedMps}`);

    // 继续推进至满 42 秒：应正常飞抵盘旋圈并平稳切换为 orbit
    for (let i = 0; i < 260 && st.flightState === 'approach'; i += 1) {
      simT += 0.1;
      ctrl.step(unit, 0.1, simT, { terrainSupport: flatTerrain });
    }
    assert.equal(st.flightState, 'orbit', '飞抵切点/盘旋圈后应正常并轨为 orbit');
    assert.equal(st.inboundFreeFuel, false, '入轨后应关闭进场免油标记');
  }

  // 21. SCAV-75 HybridTerrainSupport.safeHeightAt 与 safeTerrainHeightAt 边界钳位与非有限兜底
  {
    const hf = {
      width: 4,
      height: 4,
      minX: -100,
      maxX: 100,
      minZ: -100,
      maxZ: 100,
      stepX: 200 / 3,
      stepZ: 200 / 3,
      minH: 10,
      maxH: 50,
      qGrid: new Uint16Array(16).fill(32767),
      roleGrid: new Uint8Array(16).fill(1),
    };
    const sup = new HybridTerrainSupport(hf);
    const inH = sup.heightAt(0, 0);
    assert.ok(Number.isFinite(inH) && Math.abs(inH - 30) < 0.05, `图内高度应约为 30m，实际 ${inH}`);
    assert.ok(Number.isNaN(sup.heightAt(0, -500)), 'heightAt 越界返回 NaN 的既有契约必须保持不变');
    assert.ok(Number.isNaN(sup.heightAt(500, 500)), 'heightAt 对角越界必须保持返回 NaN');

    const clampN = sup.safeHeightAt(0, -500, 2.0);
    const clampSE = sup.safeHeightAt(500, 500, 2.0);
    assert.ok(Number.isFinite(clampN) && Math.abs(clampN - 30) < 0.05, `safeHeightAt 越界默认钳位边界高度，实际 ${clampN}`);
    assert.ok(Number.isFinite(clampSE) && Math.abs(clampSE - 30) < 0.05, `safeHeightAt 对角越界默认钳位边界高度，实际 ${clampSE}`);
    assert.equal(sup.safeHeightAt(0, -500, 2.0, { clampEdge: false }), 2.0, 'clampEdge=false 时越界应返回 fallback');

    assert.equal(sup.safeHeightAt(NaN, 0, 7.5), 7.5, 'safeHeightAt 对 NaN 坐标必须返回有限 fallback');
    assert.equal(sup.safeHeightAt(0, Infinity, 7.5), 7.5, 'safeHeightAt 对 Infinity 坐标必须返回有限 fallback');
    assert.equal(safeTerrainHeightAt(null, 0, 0, 7.5), 7.5, 'safeTerrainHeightAt 空支持对象应返回有限 fallback');
    assert.equal(safeTerrainHeightAt({ heightAt: () => NaN }, 0, 0, 7.5), 7.5, 'safeTerrainHeightAt 对只实现 heightAt 且返回 NaN 的对象必须返回有限 fallback');
    assert.ok(Math.abs(safeTerrainHeightAt(sup, 0, -500, 2.0) - 30) < 0.05, 'safeTerrainHeightAt 应优先代理至 safeHeightAt');
  }

  // 22. 真实越界返回 NaN 地形下的固定翼四向进场 / RTB 出界 / 坠毁 / 边界打击计划与外部 NaN 注入自愈
  {
    const b = DEFAULT_BATTLEFIELD_BOUNDS;
    const assertFiniteFlightState = (unit, st, ctxLabel) => {
      const p = unit.node.position;
      assert.ok(
        Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z),
        `${ctxLabel}: 单位位置出现非有限值 (${p.x}, ${p.y}, ${p.z})`,
      );
      assert.ok(
        Number.isFinite(st.pitchDeg) && Number.isFinite(st.rollDeg) && Number.isFinite(unit.node.rotation.y),
        `${ctxLabel}: 姿态角出现非有限值 (pitch=${st.pitchDeg}, roll=${st.rollDeg}, yaw=${unit.node.rotation.y})`,
      );
    };

    const edgeNanHeightOnlyTerrain = {
      heightAt(x, z) {
        if (!Number.isFinite(x) || !Number.isFinite(z)) return NaN;
        if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return NaN;
        return 18.5;
      },
    };
    const edgeNanWithSafeTerrain = {
      heightAt: edgeNanHeightOnlyTerrain.heightAt,
      safeHeightAt(x, z, fallback = 0) {
        const cx = Math.max(b.minX, Math.min(b.maxX, x));
        const cz = Math.max(b.minZ, Math.min(b.maxZ, z));
        const h = this.heightAt(cx, cz);
        return Number.isFinite(h) ? h : fallback;
      },
    };

    const edgeTargets = [
      { edge: 'N', tx: 0, tz: b.minZ + 220 },
      { edge: 'S', tx: 0, tz: b.maxZ - 220 },
      { edge: 'W', tx: b.minX + 220, tz: 0 },
      { edge: 'E', tx: b.maxX - 220, tz: 0 },
    ];

    for (const [label, terrain] of [
      ['heightAt-only-edgeNan', edgeNanHeightOnlyTerrain],
      ['safeHeightAt-edgeClamped', edgeNanWithSafeTerrain],
    ]) {
      for (const spec of edgeTargets) {
        const inbound = computeNearestEdgeInbound(spec.tx, spec.tz, b, {
          kind: 'fixed_wing',
          cruiseSpeedMps: resolveFixedWingInboundSpeedMps('US_A10'),
        });
        assert.equal(inbound.edge, spec.edge);
        const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: spec.tx, z: spec.tz } });
        const unit = makeMockPlaneUnit('US_A10', `fw_${label}_${spec.edge}`);
        unit.node.position.set(inbound.spawnX, 220, inbound.spawnZ);
        unit.node.rotation.y = inbound.entryYaw;
        const st = ctrl.attachUnit(unit, { orbitCenter: { x: spec.tx, z: spec.tz }, inboundEntry: inbound });
        let simT = 0;
        for (let i = 0; i < 45; i += 1) {
          simT += 0.1;
          ctrl.step(unit, 0.1, simT, { terrainSupport: terrain });
          assertFiniteFlightState(unit, st, `${label}-${spec.edge}-approach-${i}`);
        }
      }
    }

    // 边界贴边打击计划 + RTB 出界 + 越界坠毁 + 外部 NaN 注入自愈
    const ctrl = new FixedWingBaseController({ defaultTargetPos: { x: b.maxX - 180, z: 0 } });
    const unit = makeMockPlaneUnit('US_A10', 'fw_nan_resilient');
    unit.node.position.set(b.maxX - 180, 220, -300);
    unit.node.rotation.y = 0;
    const st = ctrl.attachUnit(unit, { orbitCenter: { x: b.maxX - 180, z: 0 } });

    const strikeRes = ctrl.issueStrikeCommand(unit, {
      cmd: 'bomb',
      weaponId: 'gbu31_jdam',
      targetPos: { x: b.maxX - 20, z: 0 },
    }, { simNowSec: 1.0, terrainSupport: edgeNanHeightOnlyTerrain });
    assert.equal(strikeRes.ok, true, '贴边打击下令应成功');
    let simT = 1.0;
    for (let i = 0; i < 30; i += 1) {
      simT += 0.1;
      ctrl.step(unit, 0.1, simT, { terrainSupport: edgeNanHeightOnlyTerrain });
      assertFiniteFlightState(unit, st, `boundary-strike-${i}`);
    }

    // RTB 飞越 4600m 战区退出边界
    const rtbRes = ctrl.issueEvacuate(unit, { simNowSec: simT });
    assert.equal(rtbRes.ok, true);
    unit.node.position.set(4520, 320, 0);
    unit.node.rotation.y = Math.PI * 0.5;
    for (let i = 0; i < 25 && !st.evacuated; i += 1) {
      simT += 0.1;
      ctrl.step(unit, 0.1, simT, { terrainSupport: edgeNanHeightOnlyTerrain });
      assertFiniteFlightState(unit, st, `rtb-exit-${i}`);
    }
    assert.equal(st.evacuated, true, 'RTB 飞越 4600m 边界应安全完成撤离而不产生 NaN');

    // 重新测试边界外 crashing 俯冲
    const crashCtrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: b.minZ + 120 } });
    const crashUnit = makeMockPlaneUnit('US_A10', 'fw_oob_crash');
    crashUnit.node.position.set(0, 210, b.minZ - 320);
    crashUnit.node.rotation.y = 0;
    const crashSt = crashCtrl.attachUnit(crashUnit, { orbitCenter: { x: 0, z: b.minZ + 120 } });
    crashCtrl.triggerCommand(crashUnit, 'crash', { x: 0, z: b.minZ + 120 }, {
      simNowSec: 10.0,
      terrainSupport: edgeNanHeightOnlyTerrain,
    });
    assert.equal(crashSt.flightState, 'crashing');
    let crashT = 10.0;
    for (let i = 0; i < 80 && !crashSt.crashed; i += 1) {
      crashT += 0.1;
      crashCtrl.step(crashUnit, 0.1, crashT, { terrainSupport: edgeNanHeightOnlyTerrain });
      assertFiniteFlightState(crashUnit, crashSt, `oob-crash-${i}`);
    }
    assert.equal(crashSt.crashed, true, '越界坠毁应在安全地形下限触地并保持全有限坐标');

    // 外部直接污染 position.y = NaN 时，step() 必须自愈并递增 nanRecoveryCount
    const healCtrl = new FixedWingBaseController({ defaultTargetPos: { x: 0, z: 0 } });
    const healUnit = makeMockPlaneUnit('US_A10', 'fw_nan_heal');
    const healSt = healCtrl.attachUnit(healUnit, { orbitCenter: { x: 0, z: 0 } });
    healCtrl.step(healUnit, 0.1, 1.0, { terrainSupport: edgeNanHeightOnlyTerrain });
    assert.equal(healSt.nanRecoveryCount, 0);
    healUnit.node.position.y = NaN;
    healCtrl.step(healUnit, 0.1, 1.1, { terrainSupport: edgeNanHeightOnlyTerrain });
    assert.ok(healSt.nanRecoveryCount >= 1, `外部注入 NaN 必须触发自愈计数，实际 ${healSt.nanRecoveryCount}`);
    assertFiniteFlightState(healUnit, healSt, 'nan-self-heal');
  }

  // 23. 空间音频边界墙：chooseSpatialEngines 防 NaN >= 700 绕过 & 控制器拒挂/隔离非有限坐标单位
  {
    const center = { x: 0, z: 0 };
    const nanYUnit = { id: 'u_nan_y', role: 'fixed_wing', alive: true, node: { position: { x: 10, y: NaN, z: 10 } } };
    const nanXUnit = { id: 'u_nan_x', role: 'fixed_wing', alive: true, node: { position: { x: NaN, y: 200, z: 10 } } };
    const validUnit = { id: 'u_valid', role: 'fixed_wing', alive: true, node: { position: { x: 120, y: 210, z: 80 } } };
    const chosen = chooseSpatialEngines([nanYUnit, nanXUnit, validUnit], [], center, new Set(), 8);
    assert.deepEqual(chosen.map(u => u.id), ['u_valid'], 'chooseSpatialEngines 必须彻底过滤含 NaN 的单位（修复 NaN >= 700 为 false 的绕过）');

    const sceneAdded = [];
    class MockObject3D {
      constructor() {
        this.position = {
          x: 0, y: 0, z: 0,
          set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; },
        };
      }
      add() {}
      removeFromParent() {}
    }
    class MockPositionalAudio {}
    const mockTHREE = { Object3D: MockObject3D, PositionalAudio: MockPositionalAudio };
    const mockScene = { add(obj) { sceneAdded.push(obj); } };
    const mockCamera = { position: { x: 0, y: 140, z: 0 }, quaternion: null, matrixWorld: { elements: [1, 0, 0, 0] } };

    const audioCtrl = new VehicleSpatialAudioController({ THREE: mockTHREE, scene: mockScene, camera: mockCamera });
    audioCtrl.runtime = { unlocked: true, setMuted() {}, masterVolume: 0.45, muted: false };
    audioCtrl.enabled = true;
    audioCtrl.audioMap = { US_AC130_Base: { audio_id: 'ac130', url: '/ac130.ogg' } };
    const targetCalls = [];
    audioCtrl.listener = {
      context: { currentTime: 1.0, state: 'running' },
      position: { set() {} },
      quaternion: { copy() {} },
      updateMatrixWorld() {},
      gain: {
        gain: {
          cancelAndHoldAtTime() {},
          cancelScheduledValues() {},
          setTargetAtTime(v, t, tc) { targetCalls.push([v, t, tc]); },
        },
      },
    };

    await audioCtrl._startEngine({
      id: 'ac130_nan',
      slug: 'US_AC130_Base',
      role: 'fixed_wing',
      node: { position: { x: 10, y: NaN, z: 20 } },
    });
    assert.equal(sceneAdded.length, 0, '非有限坐标单位严禁向 scene 挂接 Object3D/PositionalAudio');
    assert.equal(audioCtrl.engines.size, 0, '非有限坐标单位严禁写入 engines 映射表');
    assert.equal(audioCtrl.nonFinitePositionSkips, 1, '拒挂非有限坐标单位应记录 nonFinitePositionSkips');

    // 验证已挂接声部的单位后续被污染为 NaN 时，step() 隔离位置并平滑静音而不抛错
    const anchor = new MockObject3D();
    anchor.position.set(10, 21, 30);
    const voiceTargetCalls = [];
    audioCtrl.engines.set('ac130_polluted', {
      id: 'ac130_polluted',
      slug: 'US_AC130_Base',
      kind: 'plane',
      anchor,
      sound: {
        isPlaying: true,
        gain: {
          gain: {
            setTargetAtTime(v, t, tc) { voiceTargetCalls.push([v, t, tc]); },
          },
        },
      },
      filter: null,
      cancelled: false,
      state: '巡航盘旋',
      targetGain: 0.36,
      targetRate: 1.0,
      filterHz: 3200,
      retireAt: 0,
      prevX: 10, prevY: 20, prevZ: 30, prevMs: 1000,
      vx: 0, vy: 0, vz: 0,
    });
    const pollutedUnit = {
      id: 'ac130_polluted',
      slug: 'US_AC130_Base',
      role: 'fixed_wing',
      alive: true,
      node: { position: { x: 10, y: NaN, z: 30 } },
    };
    audioCtrl.nextScheduleMs = 1e9; // 聚焦验证位置隔离分支，不退订既有槽位
    audioCtrl.step({
      combatSystem: { combatMode: 'g01_vehicles', heroUnits: [pollutedUnit], selectedIds: [] },
      center: { x: 10, z: 30 },
      span: 400,
      nowMs: 2000,
    });
    assert.equal(anchor.position.y, 21, '隔离分支必须保留上一有效 anchor 位置而不写入 NaN');
    assert.equal(audioCtrl.nonFinitePositionSkips, 2, '运行期发现非有限坐标必须递增 nonFinitePositionSkips');
    assert.ok(voiceTargetCalls.length === 1 && voiceTargetCalls[0][0] === 0, '运行期非有限坐标必须把对应声部增益压向 0');
  }

  // 24. 首批固定翼 V001：逐机任务族、载荷工厂、支援边界与显式注册契约
  {
    const batch = ['US_F15E', 'US_MQ9', 'US_C17_GLOBEMASTER', 'US_C130_SuperHercules', 'US_B1B'];
    for (const slug of batch) {
      assert.equal(isRegisteredFixedWingSlug(slug), true, `${slug} 必须显式注册`);
      assert.equal(getFixedWingSpecStrict(slug).slug, slug, `${slug} 严格取规格不得落到 A-10 回退`);
    }
    assert.throws(() => getFixedWingSpecStrict('US_FIRST_BATCH_UNKNOWN'), /未注册的固定翼型号/);

    const f15 = FIXED_WING_REGISTRY.US_F15E;
    assert.equal(f15.taskFamily, 'precision_strike');
    assert.deepEqual(f15.missionProfile, ['standoff_strike', 'multi_point_bombing']);
    assert.equal(f15.defaultEngineAudio, 'US_F14-15_Turbine_New');
    assert.deepEqual(f15.createWeapons().map(w => w.id), ['f15e_standoff_agm', 'f15e_gbu31_jdam']);
    assert.equal(f15.createWeapons()[0].actionCmd, 'missile');
    assert.equal(f15.createWeapons()[0].requiresLiveVision, true);
    assert.equal(f15.createWeapons()[1].inputMode, 'multi_point');

    const mq9 = FIXED_WING_REGISTRY.US_MQ9;
    assert.equal(mq9.taskFamily, 'persistent_uav_recon');
    assert.equal(mq9.gameStats.reconProfile.profileKey, 'fixed_wing_uav');
    assert.ok(mq9.gameStats.reconProfile.effectiveOpticsM >= 3800);
    assert.deepEqual(mq9.createWeapons().map(w => w.id), ['mq9_agm114']);
    assert.equal(mq9.createWeapons()[0].requiresLiveVision, true);
    assert.equal(mq9.createWeapons()[0].actionCmd, 'missile');
    assert.equal(mq9.createWeapons().some(w => w.id.endsWith('_ground_std')), false);

    const c17 = FIXED_WING_REGISTRY.US_C17_GLOBEMASTER;
    const c130 = FIXED_WING_REGISTRY.US_C130_SuperHercules;
    assert.equal(c17.taskFamily, 'airdrop_support');
    assert.equal(c17.supportService, 'c17_strategic_airdrop');
    assert.equal(c130.taskFamily, 'airdrop_support');
    assert.equal(c130.supportService, 'c130_multi_payload');
    assert.deepEqual(c17.createWeapons(), [], 'C-17 的载荷由空投支援服务处理');
    assert.deepEqual(c130.createWeapons(), [], 'C-130J 的载荷由空投支援服务处理');

    const b1b = FIXED_WING_REGISTRY.US_B1B;
    assert.equal(b1b.taskFamily, 'strategic_heavy_strike');
    assert.deepEqual(b1b.createWeapons().map(w => w.id), ['b1b_gbu31_heavy']);
    assert.equal(b1b.createWeapons()[0].ammo, 8);
    assert.equal(b1b.createWeapons()[0].actionCmd, 'bomb');
  }

  console.log('ALL_FIXED_WING_BASE_RULE_TESTS_PASSED (24/24)');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
