/**
 * SCAV-121 方案 1 · 旋翼五段式拟真机动节奏与 C2 平滑过渡纯规则单测
 * 运行：node scripts/程序化地图/验证旋翼机动节奏.mjs
 */
import assert from 'node:assert/strict';
import {
  ROTOR_KINEMATICS_PROFILES,
  resolveRotorKinematicsProfile,
  computeRotorInitialSpeed,
  computeRotorApproachKinematics,
  computeHoverMicroBob,
  resolveSlingHoverChoreography,
  resolveRampHoverChoreography,
  stepSlewLimitedValue,
  computeUnhookCollectiveBounce,
  computeMh47RampEjectionKinematics,
  computeTiltrotorConversionCorridor,
  computeTiltrotorEgressTilt,
} from '../../src/程序化地图/旋翼空运机动控制.mjs';
import { DEFAULT_BATTLEFIELD_BOUNDS } from '../../src/程序化地图/固定翼底座.mjs';
import {
  planRotorEgressTurn,
  sampleRotorEgressTurn,
} from '../../src/程序化地图/空投编组规则.mjs';
import { TransportAirdropController } from '../../src/程序化地图/运输机空投.mjs';

let passed = 0;
function runCase(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    throw err;
  }
}

console.log('=== SCAV-121 方案 1 · 旋翼五段式拟真机动与平滑过渡单测 ===');

runCase('1. 远快近重入场初速包络：9km 远距保满速、短距 350m 平滑降入减速带', () => {
  const ch53Far = computeRotorInitialSpeed({ spawnDistM: 3200, cruiseSpeedMps: 75, decelDistM: 400, profileKey: 'ch53' });
  assert.equal(ch53Far, 75, '9km 远距生成应保持 75 m/s 满速以保障战场 ETA');

  const ch53Near = computeRotorInitialSpeed({ spawnDistM: 350, cruiseSpeedMps: 75, decelDistM: 400, profileKey: 'ch53' });
  assert.ok(ch53Near >= 44 && ch53Near <= 52, `350m 近距初速应在 ~48 m/s 区间，实际=${ch53Near}`);

  const v22Near = computeRotorInitialSpeed({ spawnDistM: 350, cruiseSpeedMps: 120, decelDistM: 480, profileKey: 'v22' });
  assert.ok(v22Near >= 54 && v22Near <= 66, `V-22 350m 近距初速应在减速曲线内，实际=${v22Near}`);
});

runCase('2. 四型旋翼/倾转进场柔和制动：到达悬停门限前速度压降至 <=2.8 m/s 且零阶跃', () => {
  for (const [key, cruise, decel] of [['ch53', 75, 400], ['ch47', 70, 340], ['mh47', 70, 320], ['v22', 120, 480]]) {
    for (const spawnD of [350, 1200]) {
      const prof = resolveRotorKinematicsProfile(key);
      let dist = spawnD;
      let speed = computeRotorInitialSpeed({ spawnDistM: dist, cruiseSpeedMps: cruise, decelDistM: decel, profileKey: key });
      let pitch = -10;
      let entered = false;
      let maxDvPerStep = 0;
      let maxDpPerStep = 0;
      for (let step = 0; step < 1200; step += 1) {
        const dt = 0.05;
        const kin = computeRotorApproachKinematics({
          distXZ: dist,
          currentSpeedMps: speed,
          cruiseSpeedMps: cruise,
          decelDistM: decel,
          profileKey: key,
          isTiltrotor: key === 'v22',
          approachPitchDeg: -10,
          flarePitchDeg: key === 'v22' ? 6 : 13.5,
          hoverPitchDeg: key === 'mh47' ? 2.8 : 1.5,
          dt,
        });
        const nextPitch = stepSlewLimitedValue(pitch, kin.targetPitchDeg, prof.maxPitchRateDeg, 4.2, dt);
        maxDvPerStep = Math.max(maxDvPerStep, Math.abs(kin.speedMps - speed));
        maxDpPerStep = Math.max(maxDpPerStep, Math.abs(nextPitch - pitch));
        speed = kin.speedMps;
        pitch = nextPitch;
        if (kin.shouldEnterHover) {
          entered = true;
          assert.ok(speed <= prof.hoverEnterSpeedMps + 0.1, `${key}@${spawnD}m 切悬停时速度偏高: ${speed}`);
          assert.ok(dist <= prof.hoverEnterDistM + 0.1, `${key}@${spawnD}m 切悬停时距离偏远: ${dist}`);
          break;
        }
        dist = Math.max(0, dist - speed * dt);
      }
      assert.equal(entered, true, `${key}@${spawnD}m 未在步数内平稳进入悬停`);
      assert.ok(maxDvPerStep < 1.2, `${key}@${spawnD}m 进场速度相邻 0.05s 步长跳变过大: ${maxDvPerStep}`);
      assert.ok(maxDpPerStep <= prof.maxPitchRateDeg * 0.05 + 0.02, `${key}@${spawnD}m 俯仰角速率超限: ${maxDpPerStep}`);
    }
  }
});

runCase('3. 五段式悬停交付与尾舱快卸时序：settle -> lower/unload -> slack -> clear 垂直拔升净空', () => {
  const ch53 = ROTOR_KINEMATICS_PROFILES.ch53;
  const s0 = resolveSlingHoverChoreography({ progSec: 0.2, ...ch53, lowerSec: ch53.defaultLowerSec });
  assert.equal(s0.subPhase, 'settle');
  assert.equal(s0.lowerEase01, 0);
  assert.equal(s0.tension01, 1);

  const sMid = resolveSlingHoverChoreography({ progSec: ch53.settleSec + ch53.defaultLowerSec * 0.5, ...ch53, lowerSec: ch53.defaultLowerSec });
  assert.equal(sMid.subPhase, 'lower');
  assert.ok(sMid.lowerEase01 > 0.3 && sMid.lowerEase01 < 0.7);

  const sSlack = resolveSlingHoverChoreography({ progSec: ch53.settleSec + ch53.defaultLowerSec + ch53.slackSec * 0.5, ...ch53, lowerSec: ch53.defaultLowerSec });
  assert.equal(sSlack.subPhase, 'slack');
  assert.equal(sSlack.lowerEase01, 1);
  assert.ok(sSlack.tension01 < 0.9 && sSlack.tension01 > 0.12);
  assert.equal(sSlack.shouldTriggerUnhook, false);

  const sClear = resolveSlingHoverChoreography({ progSec: ch53.settleSec + ch53.defaultLowerSec + ch53.slackSec + ch53.clearSec * 0.8, ...ch53, lowerSec: ch53.defaultLowerSec });
  assert.equal(sClear.subPhase, 'clear');
  assert.equal(sClear.shouldTriggerUnhook, true);
  assert.ok(sClear.clearClimbOffsetM > 3.5, `解挂拔升高度不足: ${sClear.clearClimbOffsetM}`);
  assert.equal(sClear.readyForEgress, false);

  const sDone = resolveSlingHoverChoreography({ progSec: ch53.settleSec + ch53.defaultLowerSec + ch53.slackSec + ch53.clearSec + 0.05, ...ch53, lowerSec: ch53.defaultLowerSec });
  assert.equal(sDone.readyForEgress, true);

  const rampSettle = resolveRampHoverChoreography({ progSec: 0.2 });
  assert.equal(rampSettle.subPhase, 'settle');
  const rampClear = resolveRampHoverChoreography({ progSec: 0.45 + 2.05 + 0.65 });
  assert.equal(rampClear.subPhase, 'clear');
  assert.ok(rampClear.clearClimbOffsetM > 2.0);

  const bob = computeHoverMicroBob(1.3, 1.0, 'ch53');
  assert.ok(Math.abs(bob.dy) <= 0.15 && Math.abs(bob.dRollDeg) <= 0.6);
  const bounce = computeUnhookCollectiveBounce(0.21, 0.75);
  assert.ok(bounce.offsetY > 0.2 && bounce.offsetY <= 0.75);
});

runCase('4. C2 连续离场起飞：0.4 m/s 起步零弹射且 S 曲线加速弧线严密闭环', () => {
  const plan = planRotorEgressTurn({ modelSlug: 'US_CH53K', x: -100, z: 40, y: 33.5, yaw: 0, speedMps: 0.4 }, DEFAULT_BATTLEFIELD_BOUNDS, []);
  assert.equal(plan.startSpeedMps, 0.4);
  assert.equal(plan.turnRadiusM, 138);
  const p0 = sampleRotorEgressTurn(plan, 0);
  assert.equal(p0.speedMps, 0.4);
  assert.ok(Math.abs(p0.pitchDeg - 1.8) < 1e-4, `离场初俯仰应贴近悬停态，实际=${p0.pitchDeg}`);

  const pEndClimb = sampleRotorEgressTurn(plan, plan.climbDurationSec);
  const dActual = Math.hypot(pEndClimb.x - plan.startX, pEndClimb.z - plan.startZ);
  assert.ok(Math.abs(dActual - plan.climbDistM) < 0.05, `S 曲线积分解算与转弯切点脱节: ${dActual} vs ${plan.climbDistM}`);
  assert.ok(Math.abs(pEndClimb.speedMps - plan.turnSpeedMps) < 0.05);
});

runCase('5. 控制器无头全流程演进：CH-53K 单/双机进场 -> 五段悬停 -> 垂直拔升 -> 零跳变离场', () => {
  for (const mode of ['single', 'tandem']) {
    const ctrl = new TransportAirdropController({ groundYAt: () => 0 });
    const req = mode === 'tandem'
      ? { items: [{ unitId: 'u1', slug: 'US_M1A2SEP2', payloadClass: 'heavy', targetPos: { x: -100, y: 0, z: 40 } }], preferredTier: 'ch53', customYaw: 0 }
      : { unitId: 'u1', slug: 'US_LAV25', payloadClass: 'medium', preferredTier: 'ch53', forceModelSlug: 'US_CH53K', targetPos: { x: -100, y: 0, z: 40 }, customYaw: 0 };
    const spawnDist = 360;
    const inbound = {
      edge: 'S', edgeLabel: '南', dirX: 0, dirZ: 1, entryYaw: 0,
      spawnX: -100, spawnZ: 40 - spawnDist,
    };
    const res = ctrl.scheduleAirdropBatch({
      items: mode === 'tandem'
        ? req.items
        : [{ unitId: req.unitId, slug: req.slug, payloadClass: req.payloadClass, targetPos: req.targetPos }],
      preferredTier: 'ch53',
      forceModelSlug: 'US_CH53K',
      inboundInfo: inbound,
      nowSec: 0,
    });
    assert.equal(res.ok, true, `${mode} 派机失败`);

    let prev = null;
    let sawClear = false;
    let maxClearAlt = 0;
    let minHoverAlt = Infinity;
    let maxDv = 0;
    let maxDpitch = 0;
    let maxDroll = 0;
    let hoverSubPhases = [];
    for (let step = 0; step < 1000; step += 1) {
      ctrl.update(0.05, step * 0.05);
      const list = ctrl.getFlightTelemetryList();
      if (list.length === 0) break;
      const fl = list[0];
      if (fl.flightPhase === 'hover_deliver') {
        hoverSubPhases.push(fl.hoverSubPhase);
        minHoverAlt = Math.min(minHoverAlt, fl.altitudeM);
        if (fl.hoverSubPhase === 'clear') {
          sawClear = true;
          maxClearAlt = Math.max(maxClearAlt, fl.altitudeM);
        }
      }
      if (prev) {
        maxDv = Math.max(maxDv, Math.abs(fl.speedMps - prev.speedMps));
        maxDpitch = Math.max(maxDpitch, Math.abs(fl.pitchDeg - prev.pitchDeg));
        maxDroll = Math.max(maxDroll, Math.abs(fl.rollDeg - prev.rollDeg));
        if (!prev.isEgressing && fl.isEgressing) {
          assert.ok(prev.speedMps < 1.8, `${mode} 离场前水平速度未归零: ${prev.speedMps}`);
          assert.ok(fl.speedMps < 2.2, `${mode} 切入离场瞬时弹射: ${fl.speedMps}`);
        }
      }
      prev = fl;
      if (fl.isEgressing && fl.egressTimeSec > 4.0) break;
    }
    assert.equal(sawClear, true, `${mode} 缺少 hover_clear 垂直拔升段`);
    assert.ok(maxClearAlt - minHoverAlt >= 3.8, `${mode} 解挂拔升高度不足: ${(maxClearAlt - minHoverAlt).toFixed(2)}m`);
    assert.ok(hoverSubPhases.includes('settle') && hoverSubPhases.includes('lower') && hoverSubPhases.includes('slack'), `${mode} 悬停子阶段缺失`);
    assert.ok(maxDv < 1.5, `${mode} 帧间速度跳变超限: ${maxDv.toFixed(2)} m/s`);
    assert.ok(maxDpitch < 2.0, `${mode} 帧间俯仰角跳变超限: ${maxDpitch.toFixed(2)}°`);
    assert.ok(maxDroll < 2.2, `${mode} 帧间滚转角跳变超限: ${maxDroll.toFixed(2)}°`);
  }
});

runCase('6. MH-47G Pinnacle 贴地微仰与三段非线性尾舱冲出运动学校验', () => {
  const kSettle = computeMh47RampEjectionKinematics({ subPhase: 'settle', rampOpen01: 0, rollU: 0 }, { baseHoverPitchDeg: 4.5 });
  assert.ok(kSettle.aircraftPitchDeg >= 3.5 && kSettle.aircraftPitchDeg <= 5.0);

  const kDeploy = computeMh47RampEjectionKinematics({ subPhase: 'ramp_deploy', rampOpen01: 1, rollU: 0 }, { baseHoverPitchDeg: 4.5 });
  assert.ok(kDeploy.aircraftPitchDeg >= 5.0 && kDeploy.aircraftPitchDeg <= 6.0, `Pinnacle 微仰偏低: ${kDeploy.aircraftPitchDeg}`);

  const kStart = computeMh47RampEjectionKinematics({ subPhase: 'ramp_unload', rampOpen01: 1, rollU: 0.15 }, { baseHoverPitchDeg: 4.5 });
  assert.ok(kStart.progress01 < 0.08, `舱内起步微顿进展应 < 0.08，实际=${kStart.progress01}`);
  assert.equal(kStart.wheelOffRamp, false);

  const kSlope0 = computeMh47RampEjectionKinematics({ subPhase: 'ramp_unload', rampOpen01: 1, rollU: 0.40 }, { baseHoverPitchDeg: 4.5 });
  const kSlope1 = computeMh47RampEjectionKinematics({ subPhase: 'ramp_unload', rampOpen01: 1, rollU: 0.50 }, { baseHoverPitchDeg: 4.5 });
  const slopeRate = (kSlope1.progress01 - kSlope0.progress01) / 0.10;
  assert.ok(slopeRate > 1.5, `跳板中段冲刺加速度不足均速 1.5x，实际斜率=${slopeRate.toFixed(2)}`);
  assert.ok(kSlope1.vehiclePitchRad > 0.10, `沿斜坡下冲车头(+Z)必须呈正俯仰向下，实际=${kSlope1.vehiclePitchRad}`);

  const kTouch = computeMh47RampEjectionKinematics({ subPhase: 'ramp_unload', rampOpen01: 1, rollU: 0.72 }, { baseHoverPitchDeg: 4.5 });
  assert.equal(kTouch.wheelOffRamp, true, 'u=0.72 应触发轮/履带离板扬尘');
  assert.ok(kTouch.propwashGain > 1.2, `尾流推进尘浪应强化，实际=${kTouch.propwashGain}`);

  const kEnd = computeMh47RampEjectionKinematics({ subPhase: 'ramp_unload', rampOpen01: 1, rollU: 1.0 }, { baseHoverPitchDeg: 4.5 });
  assert.equal(kEnd.progress01, 1);
  assert.equal(kEnd.cabinLiftM, 0);
  assert.ok(Math.abs(kEnd.vehiclePitchRad) < 1e-6);

  const kClear = computeMh47RampEjectionKinematics({ subPhase: 'clear', rampOpen01: 0, rollU: 1.0 }, { baseHoverPitchDeg: 4.5 });
  assert.ok(kClear.aircraftPitchDeg < 0, `关板拔升应叠加前倾俯冲衔接离场，实际=${kClear.aircraftPitchDeg}`);

  const wrapDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  for (const reqCustomYaw of [1.20, null]) {
    let releaseCount = 0;
    let touchdownCount = 0;
    let touchdownYaw = NaN;
    let lastUnloadYaw = NaN;
    let postPos = null;
    let postRot = null;
    let postTouchdownMutated = false;
    const payloadNode = {
      visible: false,
      position: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
      rotation: { order: 'XYZ', x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    };
    const ctrl = new TransportAirdropController({
      groundYAt: () => 0,
      getBounds: () => ({ minX: -600, maxX: 600, minZ: -600, maxZ: 600 }),
      onPayloadRelease: () => {
        releaseCount += 1;
        return { node: payloadNode };
      },
      onPayloadTouchdown: (_uid, pos, yaw) => {
        touchdownCount += 1;
        touchdownYaw = yaw;
        payloadNode.position.set(pos.x, pos.y, pos.z);
        payloadNode.rotation.set(0, yaw, 0);
        postPos = { x: payloadNode.position.x, y: payloadNode.position.y, z: payloadNode.position.z };
        postRot = { x: payloadNode.rotation.x, y: payloadNode.rotation.y, z: payloadNode.rotation.z };
      },
    });
    const res = ctrl.scheduleAirdrop({
      unitId: 'mh47_u1',
      slug: 'US_HMMWV_gmv',
      iconKind: 'recon',
      deployCategory: 'recon_ifv',
      preferredTier: 'ch47',
      forceModelSlug: 'US_MH47',
      targetPos: { x: 0, y: 0, z: 0 },
      facingYaw: reqCustomYaw ?? 0,
      customYaw: reqCustomYaw,
      nowSec: 0,
    });
    assert.equal(res.ok, true, `MH-47G 调度失败 (customYaw=${reqCustomYaw})`);

    const subPhaseSequence = [];
    let lastSub = '';
    let hoverStartSec = null;
    let hoverEndSec = null;
    for (let s = 0; s < 900; s += 1) {
      const simT = s * 0.05;
      ctrl.update(0.05, simT);
      const fl = ctrl.getFlightTelemetryList()[0];
      if (!fl) break;
      if (fl.flightPhase === 'hover_deliver') {
        if (hoverStartSec === null) hoverStartSec = simT;
        if (fl.hoverSubPhase && fl.hoverSubPhase !== lastSub) {
          subPhaseSequence.push(fl.hoverSubPhase);
          lastSub = fl.hoverSubPhase;
        }
        if (fl.hoverSubPhase === 'ramp_unload') {
          lastUnloadYaw = payloadNode.rotation.y;
        }
      }
      if (postPos && (
        payloadNode.position.x !== postPos.x || payloadNode.position.y !== postPos.y || payloadNode.position.z !== postPos.z
        || payloadNode.rotation.x !== postRot.x || payloadNode.rotation.y !== postRot.y
      )) {
        postTouchdownMutated = true;
      }
      if (fl.isEgressing) {
        if (hoverEndSec === null) hoverEndSec = simT;
        if (fl.egressTimeSec > 1.0) break;
      }
    }
    assert.deepEqual(
      subPhaseSequence,
      ['settle', 'ramp_deploy', 'ramp_unload', 'ramp_close', 'clear'],
      `MH-47G 尾舱快卸阶段必须严格单调执行一次 (customYaw=${reqCustomYaw})`,
    );
    assert.ok(hoverStartSec !== null && hoverEndSec !== null, '未完整走完悬停与离场');
    const hoverDurSec = hoverEndSec - hoverStartSec;
    assert.ok(hoverDurSec >= 3.25 && hoverDurSec <= 3.65, `MH-47G 悬停快卸真实时长应为 ~3.40s（无 2x 速或重播），实际=${hoverDurSec.toFixed(2)}s`);
    assert.equal(releaseCount, 1, 'onPayloadRelease 必须严格触发 1 次');
    assert.equal(touchdownCount, 1, 'onPayloadTouchdown 必须严格触发 1 次');
    assert.equal(postTouchdownMutated, false, '落地交接后控制器不得回写地面载具位姿');
    assert.ok(wrapDiff(lastUnloadYaw, touchdownYaw) < 0.05, `出舱朝向(${lastUnloadYaw.toFixed(3)})与落地朝向(${touchdownYaw.toFixed(3)})不得存在 180° 跳变`);
    if (reqCustomYaw !== null) {
      assert.ok(wrapDiff(touchdownYaw, reqCustomYaw) < 0.05, `显式战术朝向应与尾跳板出舱朝向一致: ${touchdownYaw.toFixed(3)} vs ${reqCustomYaw}`);
    }
  }
});

runCase('7. V-22 选型 V1 全程外挂、四段倾转走廊(含 96° 后倾急刹)与两段式离场单测', () => {
  const cCruiseSling = computeTiltrotorConversionCorridor({ distXZ: 600, decelDistM: 480, speedMps: 90, hasExternalSling: true });
  assert.equal(cCruiseSling.corridorPhase, 'conversion_cruise');
  assert.ok(cCruiseSling.tiltDeg >= 49 && cCruiseSling.tiltDeg <= 54, `带载进场应锁半倾转 49°–54°，实际=${cCruiseSling.tiltDeg}`);

  const cCruiseEmpty = computeTiltrotorConversionCorridor({ distXZ: 600, decelDistM: 480, speedMps: 120, hasExternalSling: false });
  assert.equal(cCruiseEmpty.corridorPhase, 'airplane_cruise');
  assert.equal(cCruiseEmpty.tiltDeg, 0);

  const cLift = computeTiltrotorConversionCorridor({ distXZ: 220, decelDistM: 480, speedMps: 60, hasExternalSling: true });
  assert.equal(cLift.corridorPhase, 'conversion_lift');
  assert.ok(cLift.tiltDeg > 55 && cLift.tiltDeg < 74);

  const cBrake = computeTiltrotorConversionCorridor({ distXZ: 62, decelDistM: 480, speedMps: 22, hasExternalSling: true });
  assert.equal(cBrake.corridorPhase, 'aft_tilt_brake');
  assert.ok(cBrake.tiltDeg >= 95.5 && cBrake.tiltDeg <= 96.5, `制动峰短舱须后倾 ~96°，实际=${cBrake.tiltDeg}`);
  assert.ok(cBrake.targetPitchDeg <= 7.0, `96° 刹车时机身应平稳，实际=${cBrake.targetPitchDeg}`);

  const cAlign = computeTiltrotorConversionCorridor({ distXZ: 10, decelDistM: 480, speedMps: 4, hasExternalSling: true });
  assert.equal(cAlign.corridorPhase, 'hover_align');
  assert.ok(cAlign.tiltDeg >= 89.4 && cAlign.tiltDeg <= 90.0);

  const eSurge = computeTiltrotorEgressTilt({ egressTimeSec: 0.8, speedMps: 20, currentTiltDeg: null });
  assert.equal(eSurge.egressTiltPhase, 'forward_surge');
  assert.ok(eSurge.tiltDeg >= 61.5 && eSurge.tiltDeg <= 66.0);

  const ePlane = computeTiltrotorEgressTilt({ egressTimeSec: 3.5, speedMps: 110, currentTiltDeg: null });
  assert.equal(ePlane.egressTiltPhase, 'airplane_egress');
  assert.equal(ePlane.tiltDeg, 0);

  // 无头控制器全流程校验：入场首帧即有 slingId -> 52° 过渡 -> 96° 后倾急刹 -> 90° 悬停 -> 65°->0° 离场
  const ctrl = new TransportAirdropController({ groundYAt: () => 0 });
  const inbound = { edge: 'S', edgeLabel: '南', dirX: 0, dirZ: 1, entryYaw: 0, spawnX: -100, spawnZ: 40 - 600 };
  const res = ctrl.scheduleAirdropBatch({
    items: [{ unitId: 'v22_u1', slug: 'US_IFAV', payloadClass: 'light', targetPos: { x: -100, y: 0, z: 40 } }],
    preferredTier: 'v22',
    forceModelSlug: 'US_MV-22_b',
    inboundInfo: inbound,
    nowSec: 0,
  });
  assert.equal(res.ok, true);

  const drops0 = ctrl.getActiveAirdrops();
  assert.ok(drops0[0]?.slingId, '选型 V1 入场第 0 帧必须立即创建腹下 slingId（禁止悬停凭空刷车）');
  const initialFlight = ctrl.getFlightTelemetryList()[0];
  assert.ok(initialFlight.tiltDeg >= 48 && initialFlight.tiltDeg <= 56, `选型 V1 入场初始短舱角应为 ~52°，实际=${initialFlight.tiltDeg}`);

  let maxInboundTilt = 0;
  let maxAftBrakeBodyPitch = -99;
  let sawHover = false;
  let sawEgressSurge = false;
  let finalEgressTilt = 99;
  for (let s = 0; s < 1000; s += 1) {
    ctrl.update(0.05, s * 0.05);
    const fl = ctrl.getFlightTelemetryList()[0];
    if (!fl) break;
    if (!fl.isEgressing && fl.flightPhase !== 'hover_deliver') {
      const d = Math.hypot(fl.pos.x - (-100), fl.pos.z - 40);
      if (d > 485) {
        assert.ok(fl.tiltDeg >= 48 && fl.tiltDeg <= 56, `带载巡航阶段应维持半倾转，实际=${fl.tiltDeg}`);
      }
      if (fl.tiltDeg >= 92) {
        maxAftBrakeBodyPitch = Math.max(maxAftBrakeBodyPitch, fl.pitchDeg);
      }
      maxInboundTilt = Math.max(maxInboundTilt, fl.tiltDeg);
    } else if (fl.flightPhase === 'hover_deliver') {
      sawHover = true;
      if (fl.hoverSubPhase === 'settle' || fl.hoverSubPhase === 'lower' || fl.hoverSubPhase === 'slack') {
        assert.ok(ctrl.getActiveAirdrops()[0]?.slingId === drops0[0].slingId, '悬停下放前不得重建 slingId 跳变');
      }
    } else if (fl.isEgressing) {
      if (fl.tiltDeg >= 58 && fl.tiltDeg <= 70) sawEgressSurge = true;
      finalEgressTilt = fl.tiltDeg;
      if (fl.egressTimeSec > 4.2) break;
    }
  }
  assert.ok(maxInboundTilt >= 94.0, `V-22 制动段必须到达 >=94° 后倾急刹，实际峰值=${maxInboundTilt}`);
  assert.ok(maxAftBrakeBodyPitch <= 7.5, `96° 后倾刹车时机身俯仰须平稳 <=7.5°，实际=${maxAftBrakeBodyPitch}`);
  assert.equal(sawHover, true);
  assert.equal(sawEgressSurge, true, '离场应先经 ~65° 前冲阶段');
  assert.ok(finalEgressTilt < 1.0, `离场末段应放平至 0° 固定翼，实际=${finalEgressTilt}`);
});

console.log(`\n全部 ${passed}/${passed} 项旋翼五段式机动节奏单测通过！`);
