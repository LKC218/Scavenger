/**
 * SCAV-107 / SCAV-115 空运审核台动画调优回归
 * node --test scripts/程序化地图/验证空运动画调优.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../public/assets/vendor/three/0.187.0/build/three.module.js';

import {
  TransportAirdropController,
  AIRDROP_ANIMATION_PROFILE_KEYS,
  DEFAULT_AIRDROP_ANIMATION_TUNING,
  resolveProfileKeyForFlight,
  planTransportEgressTurn,
  sampleTransportEgressTurn,
} from '../../src/程序化地图/运输机空投.mjs';
import { computeRotorInitialSpeed } from '../../src/程序化地图/旋翼空运机动控制.mjs';

function makeController(t, halfExtent = 350) {
  const root = new THREE.Group();
  const unitNodes = new Map();
  const bounds = { minX: -halfExtent, maxX: halfExtent, minZ: -halfExtent, maxZ: halfExtent };
  const ctrl = new TransportAirdropController({
    THREE,
    root,
    support: { safeHeightAt: () => 1, heightAt: () => 1 },
    getBounds: () => bounds,
    onPayloadRelease: uid => {
      if (!unitNodes.has(uid)) {
        const node = new THREE.Group();
        node.name = uid;
        node.visible = false;
        root.add(node);
        unitNodes.set(uid, node);
      }
      return { unit: { id: uid }, node: unitNodes.get(uid) };
    },
  });
  t.after(() => ctrl.dispose());
  return ctrl;
}

const cruiseSpeedMps = 98;

function readInitialFlight(ctrl) {
  const targetPos = { x: 0, y: 1, z: 0 };
  const result = ctrl.scheduleAirdrop({
    unitId: 'u1', slug: 'US_LAV25', preferredTier: 'ch53', targetPos,
  });
  assert.equal(result.ok, true, result.reason);
  const flights = ctrl.getFlightTelemetryList();
  assert.equal(flights.length, 1);
  const { pos, speedMps, profileKey } = flights[0];
  assert.equal(profileKey, 'ch53');
  // 场景边界外还有入场距离，取首帧位置到落点的水平距离。
  const spawnDistM = Math.hypot(pos.x - targetPos.x, pos.z - targetPos.z);
  return { spawnDistM, speedMps, profileKey };
}

test('六种构型与机型映射', () => {
  assert.deepEqual(AIRDROP_ANIMATION_PROFILE_KEYS, ['c17', 'c130', 'v22', 'ch53', 'ch47', 'mh47']);
  assert.equal(resolveProfileKeyForFlight({ tier: 'ch47', modelSlug: 'US_MH47', deliveryMode: 'specops_ramp' }), 'mh47');
  assert.equal(resolveProfileKeyForFlight({ tier: 'ch47', modelSlug: 'US_Ch47', deliveryMode: 'dual_hook_sling' }), 'ch47');
  assert.equal(resolveProfileKeyForFlight('US_MV-22_b'), 'v22');
  assert.equal(resolveProfileKeyForFlight('US_CH53K'), 'ch53');
});

test('调优差异、短距离入场减速与分级重置', t => {
  const ctrl = makeController(t);
  const diff0 = ctrl.getAnimationTuningDiff();
  assert.equal(diff0.changedCount, 0);
  assert.deepEqual(diff0.profiles, {});
  assert.deepEqual(diff0.global, {});

  ctrl.setAnimationTuning({
    profileKey: 'ch53',
    patch: {
      cruiseSpeedMps,
      slingLengthM: 15.5,
      hoverDeliverSec: 2.1,
      forceTurnSide: 'left',
    },
    global: {
      canopyPalette: 'desert',
      windSpeedMps: 11.5,
      beaconPresetOverride: 'lz_amber',
    },
  });

  const diff1 = ctrl.getAnimationTuningDiff();
  assert.ok(diff1.changedCount >= 6);
  assert.equal(diff1.profiles.ch53.cruiseSpeedMps, cruiseSpeedMps);
  assert.equal(diff1.profiles.ch53.slingLengthM, 15.5);
  assert.equal(diff1.profiles.ch53.forceTurnSide, 'left');
  assert.equal(diff1.global.canopyPalette, 'desert');
  assert.equal(diff1.global.beaconPresetOverride, 'lz_amber');

  const { spawnDistM, speedMps, profileKey } = readInitialFlight(ctrl);
  const defaults = DEFAULT_AIRDROP_ANIMATION_TUNING.profiles[profileKey];
  const expected = computeRotorInitialSpeed({
    spawnDistM, profileKey, cruiseSpeedMps, decelDistM: defaults.decelDistM,
  });
  assert.ok(speedMps > 0 && speedMps < cruiseSpeedMps, '短距用例应落在减速区间');
  assert.equal(speedMps, Number(expected.toFixed(2)), '首帧遥测应按实际入场距离计算并保留两位小数');

  ctrl.setAnimationTuning({
    profileKey: 'ch53',
    patch: { cruiseSpeedMps: defaults.cruiseSpeedMps },
  });
  const diff2 = ctrl.getAnimationTuningDiff();
  assert.equal(diff2.profiles.ch53.cruiseSpeedMps, undefined);

  ctrl.resetAnimationTuning('ch53');
  const diff3 = ctrl.getAnimationTuningDiff();
  assert.equal(diff3.profiles.ch53, undefined);
  assert.equal(diff3.global.canopyPalette, 'desert');

  ctrl.resetAnimationTuning();
  const diff4 = ctrl.getAnimationTuningDiff();
  assert.equal(diff4.changedCount, 0);
});

test('远距离入场采用调优后的巡航速度，重置后恢复初始速度', t => {
  const ctrl = makeController(t, 4500);
  const baseline = readInitialFlight(ctrl);
  ctrl.clearAllFlights();
  ctrl.setAnimationTuning({ profileKey: 'ch53', patch: { cruiseSpeedMps } });
  assert.notEqual(baseline.speedMps, cruiseSpeedMps);
  assert.equal(readInitialFlight(ctrl).speedMps, cruiseSpeedMps);
  ctrl.clearAllFlights();
  ctrl.resetAnimationTuning('ch53');
  assert.equal(readInitialFlight(ctrl).speedMps, baseline.speedMps);
});

test('左右对称折返与离场倾转速率覆盖', () => {
  const bounds = { minX: -4500, maxX: 4500, minZ: -4500, maxZ: 4500 };
  const leftPlan = planTransportEgressTurn({
    tier: 'c130', modelSlug: 'US_C130_SuperHercules',
    x: 0, y: 80, z: 0, yaw: 0, speedMps: 85, forceTurnSign: -1,
  }, bounds, []);
  const rightPlan = planTransportEgressTurn({
    tier: 'c130', modelSlug: 'US_C130_SuperHercules',
    x: 0, y: 80, z: 0, yaw: 0, speedMps: 85, forceTurnSign: 1,
  }, bounds, []);
  assert.equal(leftPlan.turnSign, -1);
  assert.equal(leftPlan.turnDirection, 'left');
  assert.equal(rightPlan.turnSign, 1);
  assert.equal(rightPlan.turnDirection, 'right');

  const midTLeft = leftPlan.climbDurationSec + leftPlan.turnDurationSec * 0.5;
  const midTRight = rightPlan.climbDurationSec + rightPlan.turnDurationSec * 0.5;
  const sL = sampleTransportEgressTurn(leftPlan, midTLeft);
  const sR = sampleTransportEgressTurn(rightPlan, midTRight);
  assert.ok(sL.bankDeg > 20, `左转压坡应为正角: ${sL.bankDeg}`);
  assert.ok(sR.bankDeg < -20, `右转压坡应为负角: ${sR.bankDeg}`);
  assert.ok(Math.abs(sL.bankDeg + sR.bankDeg) < 0.5, '左右对称滚转角幅值应一致');

  // V-22 离场短舱倾转速率覆写
  const v22Slow = planTransportEgressTurn({
    tier: 'v22', modelSlug: 'US_MV-22_b',
    x: 0, y: 14, z: 0, yaw: 0, speedMps: 16, nacelleEgressRateScale: 0.5, forceTurnSign: -1,
  }, bounds, []);
  const v22Fast = planTransportEgressTurn({
    tier: 'v22', modelSlug: 'US_MV-22_b',
    x: 0, y: 14, z: 0, yaw: 0, speedMps: 16, nacelleEgressRateScale: 2.0, forceTurnSign: -1,
  }, bounds, []);
  const tProbe = v22Slow.climbDurationSec * 0.6;
  const tiltSlow = sampleTransportEgressTurn(v22Slow, tProbe).nacelleTiltDeg;
  const tiltFast = sampleTransportEgressTurn(v22Fast, tProbe).nacelleTiltDeg;
  assert.ok(tiltFast < tiltSlow, `快速率应更快转回平飞: fast=${tiltFast}, slow=${tiltSlow}`);
});

test('短距卸载与离场、强制切换变体和清空航班', t => {
  const ctrl = makeController(t);
  ctrl.setAnimationTuning({
    profileKey: 'mh47',
    patch: { rampAnchorLeadM: 10.5, rampDeploySec: 0.3, rampUnloadSec: 1.2, rampCloseSec: 1.5 },
  });
  const res = ctrl.scheduleAirdrop({
    unitId: 'u_mh',
    slug: 'US_LMTV',
    preferredTier: 'ch47',
    forceModelSlug: 'US_MH47',
    targetPos: { x: 0, y: 1, z: 0 },
  });
  assert.equal(res.ok, true);
  assert.equal(res.modelSlug, 'US_MH47');
  assert.equal(res.deliveryMode, 'specops_ramp');

  let sawRamp = false;
  let sawEgress = false;
  for (let i = 0; i < 600; i += 1) {
    ctrl.update(0.05, (i + 1) * 0.05);
    const list = ctrl.getFlightTelemetryList();
    if (list[0]?.rampOpen01 > 0.5) sawRamp = true;
    if (list[0]?.isEgressing) { sawEgress = true; break; }
  }
  assert.equal(sawRamp, true, 'MH-47G 应在调优参数下顺利打开尾跳板');
  assert.equal(sawEgress, true, 'MH-47G 应在 350m 短距内完成机降并进入折返离场');

  // 验证强制清空不留残余
  ctrl.clearAllFlights();
  assert.equal(ctrl.getActiveFlightCount(), 0);
  assert.equal(ctrl.getActiveAirdrops().length, 0);
  assert.equal(ctrl.getFlightTelemetryList().length, 0);

  // 验证双变体强指 CV-22B 与 CH-53E
  const rCv22 = ctrl.scheduleAirdrop({
    unitId: 'u_cv', slug: 'US_IFAV', preferredTier: 'v22', forceModelSlug: 'US_CV-22_b',
    targetPos: { x: 10, y: 1, z: 10 },
  });
  const rCh53e = ctrl.scheduleAirdrop({
    unitId: 'u_53e', slug: 'US_LAV25', preferredTier: 'ch53', forceModelSlug: 'US_CH53',
    targetPos: { x: -10, y: 1, z: -10 },
  });
  assert.equal(rCv22.modelSlug, 'US_CV-22_b');
  assert.equal(rCh53e.modelSlug, 'US_CH53');
  ctrl.clearAllFlights();
  assert.equal(ctrl.getFlightTelemetryList().length, 0);
});
