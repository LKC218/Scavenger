/**
 * Scavenger 固定翼通用底座与深度打磨 M1–M3 纯规则单元测试（Node ESM，无 Three.js/DOM 硬依赖）。
 */

import assert from 'node:assert/strict';
import {
  FixedWingBaseController,
  computeL1OrbitCommand,
  computeEnergyManeuverDeltaMps,
  sampleAheadMaxTerrainY,
} from '../../src/程序化地图/固定翼底座.mjs';
import {
  GLOBAL_BALANCE_SCALES,
  deriveGau8BurstPulseDamage,
} from '../../src/程序化地图/数值基底与倍率规范.mjs';
import { computeEngineMotionState } from '../../src/程序化地图/载具空间音效.mjs';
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

function runTests() {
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

  console.log('ALL_FIXED_WING_BASE_RULE_TESTS_PASSED (18/18)');
}

runTests();
