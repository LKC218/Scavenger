/**
 * SCAV-121 旋翼吊运分级防悬空吊具与三态柔性绳索纯规则单测
 * 运行命令：node scripts/程序化地图/验证吊具几何与柔性绳索.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CABLE_STYLE,
  HARNESS_TYPES,
  SLING_LANDING_SLACK_SEC,
  SLING_UNHOOK_WHIP_SEC,
  VEHICLE_SLING_RIG_OVERRIDES,
  createDefaultSlingRig,
  resolveVehicleSlingRigGeometry,
  stepSlingDoublePendulum,
  computeFlexibleCablePoints,
  emitSlingRigVisuals,
} from '../../src/程序化地图/吊具几何与柔性绳索.mjs';
import {
  SLING_PROFILE_SPECS,
  RotorSlingDeliveryVfxSystem,
} from '../../src/程序化地图/旋翼吊运渲染.mjs';
import { resolveSlingHoverChoreography } from '../../src/程序化地图/旋翼空运机动控制.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const VEHICLE_META_DIR = path.join(REPO_ROOT, 'public/assets/vehicles-v3/v2/meta');

const results = [];

function runCase(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err });
    console.error(`  [FAIL] ${name}: ${err?.message || err}`);
  }
}

function readMeta(slug) {
  const p = path.join(VEHICLE_META_DIR, `${slug}.json`);
  assert.ok(fs.existsSync(p), `缺少车辆元数据: ${p}`);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

console.log('=== SCAV-121 分级防悬空吊具与三态柔性绳索纯规则单测 ===');

runCase('1. 常量与重型/轮式实车覆盖表零天线虚高校验', () => {
  assert.equal(SLING_LANDING_SLACK_SEC, 0.38);
  assert.equal(SLING_UNHOOK_WHIP_SEC, 0.38);
  assert.ok(VEHICLE_SLING_RIG_OVERRIDES.length >= 8);

  const m1Meta = readMeta('US_M1A2SEP2');
  const m1Rig = resolveVehicleSlingRigGeometry({
    unitMeta: m1Meta,
    payloadClass: 'heavy',
    slug: 'US_M1A2SEP2',
    deliveryMode: 'tandem_heavy_sling',
  });
  assert.equal(m1Rig.harnessType, HARNESS_TYPES.CRADLE_H_FRAME);
  assert.ok(m1Rig.hullTopY >= 1.35 && m1Rig.hullTopY <= 1.75, `M1A2 hullTopY 异常: ${m1Rig.hullTopY}`);
  assert.ok(m1Rig.turretClearY >= 3.10 && m1Rig.turretClearY <= 3.45, `M1A2 turretClearY 异常: ${m1Rig.turretClearY}`);
  assert.ok(m1Rig.cradleHalfW > m1Rig.halfW + 0.20, 'H 型承重架外展宽度须大于车体半宽以避开炮塔');
  assert.ok(m1Rig.frontZ < 2.8 && m1Rig.rearZ > -2.8, 'M1A2 锚点必须避开前伸炮管');

  const lavMeta = readMeta('US_LAV25');
  const lavRig = resolveVehicleSlingRigGeometry({
    unitMeta: lavMeta,
    payloadClass: 'medium',
    slug: 'US_LAV25',
    deliveryMode: 'long_sling',
  });
  assert.equal(lavRig.harnessType, HARNESS_TYPES.CHASSIS_SHACKLES);
  assert.ok(lavRig.chassisAnchorY <= 1.25, `LAV-25 底盘卸扣高度不应被天线虚高拉到 3.5m+: ${lavRig.chassisAnchorY}`);
  assert.ok(lavRig.turretClearY >= 2.50 && lavRig.turretClearY <= 3.00);

  const ifavMeta = readMeta('US_IFAV');
  const ifavRig = resolveVehicleSlingRigGeometry({
    unitMeta: ifavMeta,
    payloadClass: 'light',
    slug: 'US_IFAV',
    deliveryMode: 'tiltrotor_hover',
  });
  assert.equal(ifavRig.harnessType, HARNESS_TYPES.CHASSIS_SHACKLES);
  assert.ok(ifavRig.chassisAnchorY <= 0.90, `IFAV 卸扣高度异常: ${ifavRig.chassisAnchorY}`);
});

runCase('2. 未知车型含高鞭状天线与长炮管时 unitMeta 兜底不被包围盒虚高欺骗', () => {
  const fakeUnknownMbt = {
    slug: 'XX_CUSTOM_PROTO_MBT',
    bounds: {
      min: [-1.85, 0.0, -3.10],
      max: [1.85, 4.65, 5.40], // 含 4.65m 天线与 5.40m 炮管
      size: [3.70, 4.65, 8.50],
    },
    slots: [{ slot: 'turret', pivot: [0, 1.52, -0.1] }],
  };
  const rig = resolveVehicleSlingRigGeometry({
    unitMeta: fakeUnknownMbt,
    payloadClass: 'heavy',
    slug: 'XX_CUSTOM_PROTO_MBT',
    deliveryMode: 'tandem_heavy_sling',
  });
  assert.equal(rig.harnessType, HARNESS_TYPES.CRADLE_H_FRAME);
  assert.ok(Math.abs(rig.hullTopY - 1.52) < 0.05, `应采用 turret 槽位甲板高 1.52, 实际 ${rig.hullTopY}`);
  assert.ok(rig.frontZ <= 2.45, `应以对称后车体裁掉前伸炮管, 实际 frontZ=${rig.frontZ}`);

  const fakeUnknownJeep = {
    slug: 'XX_CUSTOM_SCOUT',
    bounds: {
      min: [-1.10, 0.0, -2.20],
      max: [1.10, 3.90, 2.20], // 天线高达 3.9m
      size: [2.20, 3.90, 4.40],
    },
    slots: [],
  };
  const rigJeep = resolveVehicleSlingRigGeometry({
    unitMeta: fakeUnknownJeep,
    payloadClass: 'light',
    slug: 'XX_CUSTOM_SCOUT',
    deliveryMode: 'long_sling',
  });
  assert.equal(rigJeep.harnessType, HARNESS_TYPES.CHASSIS_SHACKLES);
  assert.ok(rigJeep.chassisAnchorY < 1.35, `天线车底盘卸扣不得漂浮, 实际 ${rigJeep.chassisAnchorY}`);
});

runCase('3. 柔性曲线三态动力学（悬链迎风弓 / 触地卸力松弛弯折 / 脱钩衰减行波甩尾）', () => {
  const ptsTaut = new Float32Array(25 * 3);
  const distTaut = new Float32Array(25);
  const n1 = computeFlexibleCablePoints(0, 16, 0, 0, 4, 0, {
    segs: 10,
    baseSagM: 0.14,
    tension01: 1.0,
    unhooked: false,
    simClock: 1.0,
    airX: 18,
    airZ: 0,
    buckleX: 1,
    buckleZ: 0,
    flutterAmp: 0.02,
  }, ptsTaut, distTaut);
  assert.equal(n1, 10);
  // 首尾端点精确锁定
  assert.ok(Math.abs(ptsTaut[0] - 0) < 1e-5 && Math.abs(ptsTaut[1] - 16) < 1e-5);
  assert.ok(Math.abs(ptsTaut[n1 * 3] - 0) < 1e-5 && Math.abs(ptsTaut[n1 * 3 + 1] - 4) < 1e-5);
  // 中点沿相对风向 (+X) 弓弯且存在悬链下垂
  const mid1X = ptsTaut[5 * 3];
  const mid1Y = ptsTaut[5 * 3 + 1];
  assert.ok(mid1X > 0.12, `高速迎风下中点应产生顺风弓弯, 实际 mid1X=${mid1X}`);
  assert.ok(mid1Y < 10.0, `承重中点应略微下垂, 实际 mid1Y=${mid1Y}`);
  assert.ok(distTaut[n1] > 12.0, `柔性弧长应略大于 12m 直线弦长, 实际 ${distTaut[n1]}`);

  // Phase 2: 触地松弛（tension01 = 0.15）
  const ptsSlack = new Float32Array(25 * 3);
  computeFlexibleCablePoints(0, 16, 0, 0, 4, 0, {
    segs: 10,
    baseSagM: 0.14,
    tension01: 0.15,
    unhooked: false,
    simClock: 1.0,
    airX: 0,
    airZ: 0,
    buckleX: 1,
    buckleZ: 0,
    flutterAmp: 0.02,
  }, ptsSlack);
  const midSlackX = ptsSlack[5 * 3];
  const midSlackY = ptsSlack[5 * 3 + 1];
  assert.ok(midSlackY < mid1Y - 0.55, `触地卸力松弛下垂应显著大于满载态 (${midSlackY} vs ${mid1Y})`);
  assert.ok(midSlackX > 0.45, `触地松弛应沿 buckleX 明显向外弯折 (${midSlackX})`);

  // Phase 3: 脱钩衰减行波甩尾（unhookAgeSec = 0.10 峰值 -> 1.60 衰减）
  const ptsWhipPeak = new Float32Array(25 * 3);
  const ptsWhipLate = new Float32Array(25 * 3);
  computeFlexibleCablePoints(0, 16, 0, 0, 6, 1.5, {
    segs: 10,
    baseSagM: 0.18,
    tension01: 0.25,
    unhooked: true,
    unhookAgeSec: 0.10,
    simClock: 2.0,
    phaseSeed: 1.1,
    airX: -8,
    airZ: 0,
    whipGain: 0.9,
  }, ptsWhipPeak);
  computeFlexibleCablePoints(0, 16, 0, 0, 6, 1.5, {
    segs: 10,
    baseSagM: 0.18,
    tension01: 0.25,
    unhooked: true,
    unhookAgeSec: 1.60,
    simClock: 3.5,
    phaseSeed: 1.1,
    airX: -8,
    airZ: 0,
    whipGain: 0.9,
  }, ptsWhipLate);
  let peakDev = 0;
  let lateDev = 0;
  for (let i = 1; i <= 10; i += 1) {
    peakDev = Math.max(peakDev, Math.abs(ptsWhipPeak[i * 3] - ptsWhipLate[i * 3]));
    lateDev = Math.max(lateDev, Math.abs(ptsWhipLate[i * 3]));
  }
  assert.ok(peakDev > 0.18, `脱钩 0.10s 行波甩尾振幅不足: ${peakDev}`);
  assert.ok(lateDev < 0.20, `脱钩 1.60s 行波应基本衰减稳定: ${lateDev}`);
});

runCase('4. 全 4 种吊运模式合批顶点预算零溢出校验（Batch 1 <= 96*6, Batch 2 <= 648）', () => {
  const modes = [
    { mode: 'tandem_heavy_sling', cls: 'heavy', slug: 'US_M1A2SEP2' },
    { mode: 'long_sling', cls: 'medium', slug: 'US_LAV25' },
    { mode: 'dual_hook_sling', cls: 'medium', slug: 'US_LMTV' },
    { mode: 'tiltrotor_hover', cls: 'light', slug: 'US_IFAV' },
  ];
  for (const m of modes) {
    for (const unhooked of [false, true]) {
      let cableQuads = 0;
      let hwBoxes = 0;
      const stylesSeen = new Set();
      const ctx = {
        camPos: [25, 22, 25],
        ptsTmp: new Float32Array(25 * 3),
        distTmp: new Float32Array(25),
        sideTmp: new Float32Array(25 * 4),
        pt12Tmp: new Float32Array(12),
        pushCableQuad: (...args) => {
          cableQuads += 1;
          stylesSeen.add(args[20]);
        },
        pushHwBox: () => { hwBoxes += 1; },
      };
      const slot = {
        profile: SLING_PROFILE_SPECS[m.mode],
        currentCableLenM: 14.0,
        retracting: unhooked,
        retractProgress: unhooked ? 0.25 : 0,
        rig: resolveVehicleSlingRigGeometry({ payloadClass: m.cls, slug: m.slug, deliveryMode: m.mode }),
        payloadClass: m.cls,
        dualCargo: false,
        unhooked,
        unhookAgeSec: unhooked ? 0.12 : 0,
        tension01: unhooked ? 0.2 : 0.6,
        velX: 12,
        velZ: 4,
        windX: -5,
        windZ: 2,
        hookX: 0, hookY: 18, hookZ: 0,
        foreHookX: 0, foreHookY: 16, foreHookZ: 2.5,
        aftHookX: 0, aftHookY: 16, aftHookZ: -2.5,
        leftHookX: -10, leftHookY: 22, leftHookZ: 0,
        rightHookX: 10, rightHookY: 22, rightHookZ: 0,
        aircraftYaw: 0.4,
        leftAircraftYaw: 0.4,
        rightAircraftYaw: 0.4,
        spreaderWidthM: 6.4,
        cargoX: 0, cargoY: 2, cargoZ: 0,
        cargoYaw: 0.4,
        cargoPitchRad: 0.04,
        cargoRollRad: -0.03,
        _anchorTmp: new Float32Array(12),
      };
      emitSlingRigVisuals(ctx, slot, 1.25);
      const cableVerts = cableQuads * 6;
      const hwVerts = hwBoxes * 36;
      assert.ok(cableQuads > 0, `${m.mode} (unhooked=${unhooked}) 未写入任何绳索`);
      assert.ok(cableVerts <= 96 * 6, `${m.mode} (unhooked=${unhooked}) Batch 1 顶点数溢出: ${cableVerts} > ${96 * 6}`);
      assert.ok(hwVerts <= 648, `${m.mode} (unhooked=${unhooked}) Batch 2 顶点数溢出: ${hwVerts} > 648`);
      assert.ok(stylesSeen.has(CABLE_STYLE.STEEL_BRAID), `${m.mode} 应包含钢缆样式`);
      if (!unhooked) {
        assert.ok(stylesSeen.has(CABLE_STYLE.NYLON_WEAVE), `${m.mode} 承重态应包含尼龙编织样式`);
      }
    }
  }
});

runCase('5. RotorSlingDeliveryVfxSystem 无头生命周期（挂载 -> 松弛 -> 脱钩甩尾 -> 收索回收）', () => {
  const sys = new RotorSlingDeliveryVfxSystem({ THREE: null, root: null });
  const sid = sys.createSlingSlot({
    id: 'test_tandem',
    deliveryMode: 'tandem_heavy_sling',
    tier: 'ch53',
    payloadClass: 'heavy',
    slingLengthM: 18,
    retractSec: 0.6,
  });
  const m1Meta = readMeta('US_M1A2SEP2');
  assert.equal(sys.attachPayloadNode(sid, null, 'heavy', m1Meta, 'US_M1A2SEP2'), true);
  const slot = sys._slingById.get(sid);
  assert.equal(slot.rig.harnessType, HARNESS_TYPES.CRADLE_H_FRAME);

  sys.updateSlingSlot(sid, { tension01: 0.25, velX: 5, velZ: -3, windX: 4, windZ: 1 });
  assert.ok(Math.abs(slot.tension01 - 0.25) < 1e-6);
  assert.equal(slot.velX, 5);
  assert.equal(slot.windX, 4);

  sys.releasePayloadNode(sid, { x: 0, y: 0, z: 0 }, 0);
  assert.equal(slot.unhooked, true);
  assert.equal(slot.retracting, true);
  assert.equal(slot.unhookAgeSec, 0);

  sys.stepAndRender(0.05, 1.0);
  sys.stepAndRender(0.05, 1.05);
  sys.stepAndRender(0.05, 1.10);
  assert.ok(Math.abs(slot.unhookAgeSec - 0.15) < 1e-6);
  assert.ok(slot.retractProgress > 0.2 && slot.retractProgress < 0.35);

  // 推进至完全收索回收
  for (let i = 0; i < 12; i += 1) sys.stepAndRender(0.05, 1.15 + i * 0.05);
  assert.equal(slot.active, false);
  assert.equal(sys._slingById.has(sid), false);
});

runCase('6. 档位2沉稳双摆：刹车柔和前甩超调、非共振侧摆/偏航微摇、两级定长与悬停主动止摆校验', () => {
  // 6a. 阶跃刹车激励下，档位 2（damping=1.15, ζ≈0.62）须呈现柔和前甩过冲且克制不撞墙
  const st = stepSlingDoublePendulum(null, {
    slingLenM: 13.0, pendantRatio: 0.24, damping: 1.15, dragGain: 0.0026, dt: 0.016, turbulenceGain: 0,
  });
  for (let i = 0; i < 150; i += 1) {
    stepSlingDoublePendulum(st, {
      velZ: 48, accelZ: 0, slingLenM: 13.0, pendantRatio: 0.24, damping: 1.15, dragGain: 0.0026, dt: 0.02, turbulenceGain: 0,
    });
  }
  const cruisePitch = st.anglePitch;
  assert.ok(cruisePitch > 0.09 && cruisePitch < 0.24, `巡航后拖角应在沉稳区间 (5°~14°)，实际=${(cruisePitch * 180 / Math.PI).toFixed(1)}°`);
  let minPitchDuringBrake = cruisePitch;
  for (let i = 0; i < 240; i += 1) {
    const curV = Math.max(0, 48 - i * 0.32);
    stepSlingDoublePendulum(st, {
      velZ: curV, accelZ: curV > 0 ? -5.0 : 0,
      slingLenM: 13.0, pendantRatio: 0.24, damping: 1.15, dragGain: 0.0026, dt: 0.02, turbulenceGain: 0,
    });
    minPitchDuringBrake = Math.min(minPitchDuringBrake, st.anglePitch);
  }
  assert.ok(minPitchDuringBrake < -0.08 && minPitchDuringBrake > -0.28, `刹车前甩应克制柔和 (-4.5°~-16°)，实际=${(minPitchDuringBrake * 180 / Math.PI).toFixed(1)}°`);

  // 6b. 巡航气动湍流严格避开共振峰：横向侧摆/偏航微摇可读且上限受控，两级铰链严格定长
  const stTurb = stepSlingDoublePendulum(null, { slingLenM: 13.0, pendantRatio: 0.24, damping: 1.15, dt: 0.016 });
  let maxRoll = 0;
  let maxYaw = 0;
  let maxBodyTilt = 0;
  for (let i = 0; i < 350; i += 1) {
    stepSlingDoublePendulum(stTurb, {
      velZ: 48, windX: 4.0, windZ: 2.0, slingLenM: 13.0, pendantRatio: 0.24, damping: 1.15, dragGain: 0.0026, dt: 0.02, allowYawSway: true,
    });
    maxRoll = Math.max(maxRoll, Math.abs(stTurb.angleRoll));
    maxYaw = Math.max(maxYaw, Math.abs(stTurb.yawOffset));
    maxBodyTilt = Math.max(maxBodyTilt, Math.abs(stTurb.pitchRad), Math.abs(stTurb.rollRad));
    const pActual = Math.hypot(stTurb.apexOffsetX, stTurb.apexOffsetY, stTurb.apexOffsetZ);
    assert.ok(Math.abs(pActual - stTurb.pendantLenM) < 0.06, `一级铰链主带长度偏移过大: ${pActual} vs ${stTurb.pendantLenM}`);
  }
  assert.ok(maxRoll > 0.022 && maxRoll < 0.085, `巡航横向侧摆应落在稳态区间 (1.3°~4.9°)，实际=${(maxRoll * 180 / Math.PI).toFixed(2)}°`);
  assert.ok(maxYaw > 0.028 && maxYaw < 0.095, `单点偏航微摇应落在缓慢风标区间 (1.6°~5.4°)，实际=${(maxYaw * 180 / Math.PI).toFixed(2)}°`);
  assert.ok(maxBodyTilt < 0.12, `车体独立倾角应温和受控 (<7°)，实际=${(maxBodyTilt * 180 / Math.PI).toFixed(2)}°`);
  assert.equal(stTurb.apexValid, true);

  // 6c. 悬停 settle 主动抑摆回中校验（0.72s 内由 -10.3° 平稳温和向 0° 收敛且无反向抽搐过冲）
  stTurb.anglePitch = -0.18;
  stTurb.velPitch = -0.06;
  for (let i = 0; i < 36; i += 1) {
    stepSlingDoublePendulum(stTurb, {
      velZ: 0, accelZ: 0, slingLenM: 13.0, damping: 1.15, dragGain: 0.0026, dt: 0.02, hoverSettle: true,
    });
  }
  assert.ok(stTurb.anglePitch > -0.125 && stTurb.anglePitch < 0.02, `悬停 settle 主动止摆应平稳收敛且无抽搐过冲，残留=${(stTurb.anglePitch * 180 / Math.PI).toFixed(1)}°`);
});

runCase('7. 单挂点 25:75 写实主带/四腿比例、脱钩零跳变与单机重型 H 架分层预算校验', () => {
  const quads = [];
  let hwBoxes = 0;
  const ctx = {
    camPos: [20, 20, 20],
    ptsTmp: new Float32Array(26 * 3),
    distTmp: new Float32Array(26),
    sideTmp: new Float32Array(26 * 4),
    pt12Tmp: new Float32Array(12),
    pushCableQuad: (p0x, p0y, p0z, _s0x, _s0y, _s0z, _sh0, _v0, p1x, p1y, p1z, _s1x, _s1y, _s1z, _sh1, _v1, hw, cr, cg, cb, style) => {
      quads.push({ p0x, p0y, p0z, p1x, p1y, p1z, hw, cr, cg, cb, style });
    },
    pushHwBox: () => { hwBoxes += 1; },
  };

  // 7a. LAV-25 单钩轮式：验证 25:75 比例、上粗下细与深色色阶
  const lavSlot = {
    profile: SLING_PROFILE_SPECS.long_sling,
    currentCableLenM: 13.0,
    retracting: false,
    retractProgress: 0,
    rig: resolveVehicleSlingRigGeometry({ payloadClass: 'medium', slug: 'US_LAV25', deliveryMode: 'long_sling' }),
    payloadClass: 'medium',
    dualCargo: false,
    unhooked: false,
    unhookAgeSec: 0,
    tension01: 1.0,
    velX: 0, velZ: 38, windX: 2, windZ: 1,
    hookX: 0, hookY: 14.5, hookZ: 0,
    aircraftYaw: 0,
    cargoX: 0.4, cargoY: 1.5, cargoZ: -3.2,
    cargoYaw: 0.08, cargoPitchRad: -0.10, cargoRollRad: 0.04,
    _anchorTmp: new Float32Array(12),
  };
  emitSlingRigVisuals(ctx, lavSlot, 1.0);
  const pendQuads = quads.filter(q => q.style === CABLE_STYLE.HEAVY_PENDANT);
  const legQuads = quads.filter(q => q.style === CABLE_STYLE.NYLON_WEAVE);
  assert.ok(pendQuads.length > 0 && legQuads.length > 0, '单钩轮式须同时输出 HEAVY_PENDANT 主带与 NYLON_WEAVE 四腿');
  assert.ok(pendQuads[0].hw > legQuads[0].hw * 2.2, `主带与四腿应呈上粗下细对比 (${pendQuads[0].hw} vs ${legQuads[0].hw})`);
  assert.ok(pendQuads[0].cr < 0.12 && legQuads[0].cr < 0.18, '主带与四腿线性色阶须收敛在暗军灰区间，严禁惨白');
  const ratio = lavSlot._lastPendantLenM / Math.max(0.1, lavSlot._lastPendantLenM + lavSlot._lastLegLenM);
  assert.ok(ratio >= 0.18 && ratio <= 0.35, `上段主带占比应在 20%-35% 写实区间，实际=${(ratio * 100).toFixed(1)}%`);

  // 7b. 脱钩第 0 帧零跳变：锁存 _lastPendantLenM 承接脱钩态
  const prePendY = lavSlot.hookY - lavSlot._lastPendantLenM;
  lavSlot.unhooked = true;
  lavSlot.retracting = true;
  lavSlot.retractProgress = 0;
  lavSlot.unhookAgeSec = 0;
  lavSlot.unhookPendantLenM = lavSlot._lastPendantLenM;
  lavSlot.unhookLegLenM = lavSlot._lastLegLenM;
  quads.length = 0;
  hwBoxes = 0;
  emitSlingRigVisuals(ctx, lavSlot, 1.01);
  const postPendQuads = quads.filter(q => q.style === CABLE_STYLE.HEAVY_PENDANT);
  const postEndY = postPendQuads[postPendQuads.length - 1].p1y - 0.26;
  assert.ok(Math.abs(postEndY - prePendY) < 0.35, `脱钩第 0 帧吊钩位置发生跳变: ${postEndY.toFixed(2)} vs ${prePendY.toFixed(2)}`);

  // 7c. 单机重型 M1A2 H 架分层：硬件顶点数不超 648
  quads.length = 0;
  hwBoxes = 0;
  const heavySingleSlot = {
    ...lavSlot,
    unhooked: false, retracting: false,
    rig: resolveVehicleSlingRigGeometry({ payloadClass: 'heavy', slug: 'US_M1A2SEP2', deliveryMode: 'long_sling' }),
    payloadClass: 'heavy',
  };
  emitSlingRigVisuals(ctx, heavySingleSlot, 1.0);
  assert.ok(hwBoxes * 36 <= 648, `单机重型 H 架硬件顶点溢出: ${hwBoxes * 36} > 648`);
});

runCase('8. 悬停五段式机体随降与触地微沉松绳编排校验', () => {
  const sLowerMid = resolveSlingHoverChoreography({ progSec: 0.72 + 1.20, settleSec: 0.72, lowerSec: 2.40, slackSec: 0.58, clearSec: 1.15, clearClimbM: 6.2, lowerDescentM: 6.6, slackDipM: 0.62 });
  assert.equal(sLowerMid.subPhase, 'lower');
  assert.ok(sLowerMid.hoverAltOffsetM < -2.5 && sLowerMid.hoverAltOffsetM > -4.2, `lower 中段机体应同步缓降，实际=${sLowerMid.hoverAltOffsetM.toFixed(2)}m`);

  const sSlackEnd = resolveSlingHoverChoreography({ progSec: 0.72 + 2.40 + 0.57, settleSec: 0.72, lowerSec: 2.40, slackSec: 0.58, clearSec: 1.15, clearClimbM: 6.2, lowerDescentM: 6.6, slackDipM: 0.62 });
  assert.equal(sSlackEnd.subPhase, 'slack');
  assert.ok(sSlackEnd.hoverAltOffsetM <= -7.15, `slack 末段机体应额外微沉实现真实松绳，实际=${sSlackEnd.hoverAltOffsetM.toFixed(2)}m`);

  const sClearEnd = resolveSlingHoverChoreography({ progSec: 0.72 + 2.40 + 0.58 + 1.14, settleSec: 0.72, lowerSec: 2.40, slackSec: 0.58, clearSec: 1.15, clearClimbM: 6.2, lowerDescentM: 6.6, slackDipM: 0.62 });
  assert.equal(sClearEnd.subPhase, 'clear');
  assert.ok(sClearEnd.hoverAltOffsetM > -0.6, `clear 末段应完成垂直拔升净空，实际=${sClearEnd.hoverAltOffsetM.toFixed(2)}m`);
});

runCase('9. 吊具盒体旋转 CCW 朝外法线、跳板实体双面及 hwMat 深度写入状态防回归校验', () => {
  const sys = new RotorSlingDeliveryVfxSystem({ THREE: null, root: null });
  const maxVerts = 256;
  sys._hwBatch = {
    pos: new Float32Array(maxVerts * 3),
    norm: new Float32Array(maxVerts * 3),
    col: new Float32Array(maxVerts * 3),
    fade: new Float32Array(maxVerts),
    maxVerts,
    count: 0,
  };

  const cross = (ax, ay, az, bx, by, bz) => [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
  const dot = (ax, ay, az, bx, by, bz) => ax * bx + ay * by + az * bz;

  // 9a. 轴对齐与任意欧拉角盒体：全部 12 个三角形必须严格 CCW 朝外且存储法线外指
  for (const pose of [[1.2, 5.4, -2.1, 0, 0, 0], [-3.1, 8.2, 4.7, 0.73, -0.18, 0.12]]) {
    const [cx, cy, cz, yaw, rx, rz] = pose;
    sys._hwBatch.count = 0;
    sys._pushHwBox(cx, cy, cz, yaw, rx, rz, 1.1, 1.2, 1.0, 0.9, 0.6, 0.1, 1.0);
    assert.equal(sys._hwBatch.count, 36, '单个盒体应精确产出 36 个顶点');
    const p = sys._hwBatch.pos;
    const n = sys._hwBatch.norm;
    for (let t = 0; t < 12; t += 1) {
      const i0 = (t * 3) * 3;
      const i1 = (t * 3 + 1) * 3;
      const i2 = (t * 3 + 2) * 3;
      const rx0 = (p[i0] + p[i1] + p[i2]) / 3 - cx;
      const ry0 = (p[i0 + 1] + p[i1 + 1] + p[i2 + 1]) / 3 - cy;
      const rz0 = (p[i0 + 2] + p[i1 + 2] + p[i2 + 2]) / 3 - cz;
      const [tx, ty, tz] = cross(
        p[i1] - p[i0], p[i1 + 1] - p[i0 + 1], p[i1 + 2] - p[i0 + 2],
        p[i2] - p[i0], p[i2 + 1] - p[i0 + 1], p[i2 + 2] - p[i0 + 2],
      );
      const tLen = Math.hypot(tx, ty, tz);
      assert.ok(tLen > 1e-5);
      assert.ok(dot(tx, ty, tz, rx0, ry0, rz0) > 0, `三角形 #${t} 绕序反向（内指）`);
      for (const vi of [i0, i1, i2]) {
        const snx = n[vi];
        const sny = n[vi + 1];
        const snz = n[vi + 2];
        assert.ok(dot(snx, sny, snz, rx0, ry0, rz0) > 0.9, `三角形 #${t} 顶点法线未严格朝外`);
        assert.ok(dot(tx / tLen, ty / tLen, tz / tLen, snx, sny, snz) > 0.999, `三角形 #${t} 存储法线与几何叉积不一致`);
      }
    }
  }

  // 9b. MH-47G 尾舱跳板：实体 8 面 = 48 顶点（<=144 预算），顶面法线朝上(+Y)、底面法线朝下(-Y)
  sys._hwBatch.count = 0;
  sys._writeRampVisual({
    active: true, x: 0, y: 5.0, z: 0, yaw: 0.35, pitchDeg: 2, rollDeg: 1,
    rampOpen01: 1.0, groundY: 0, _ptTmp: new Float32Array(24),
  });
  assert.equal(sys._hwBatch.count, 48, `跳板顶底与护边双面应为 48 顶点，实际=${sys._hwBatch.count}`);
  assert.ok(sys._hwBatch.norm[1] > 0.5, `跳板顶面法线应朝上 (+Y), 实际 ny=${sys._hwBatch.norm[1]}`);
  assert.ok(sys._hwBatch.norm[6 * 3 + 1] < -0.5, `跳板底面法线应朝下 (-Y), 实际 ny=${sys._hwBatch.norm[6 * 3 + 1]}`);

  // 9c. 硬件合批材质与 renderOrder 状态：强制不透明深度写入 + FrontSide 剔除 + renderOrder=0
  class StubVec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    normalize() {
      const l = Math.hypot(this.x, this.y, this.z) || 1;
      this.x /= l; this.y /= l; this.z /= l;
      return this;
    }
  }
  const stubThree = {
    FrontSide: 0,
    BackSide: 1,
    DoubleSide: 2,
    DynamicDrawUsage: 35048,
    Vector3: StubVec3,
    Matrix4: class { constructor() { this.elements = new Float32Array(16); } copy() { return this; } },
    Group: class { constructor() { this.name = ''; this.children = []; } add(c) { this.children.push(c); } removeFromParent() {} },
    BufferAttribute: class { constructor(a, s) { this.array = a; this.itemSize = s; } setUsage() { return this; } },
    BufferGeometry: class { setAttribute() {} setDrawRange() {} dispose() {} },
    ShaderMaterial: class { constructor(opts) { Object.assign(this, opts); } dispose() {} },
    Mesh: class { constructor(geo, mat) { this.geometry = geo; this.material = mat; this.renderOrder = 0; this.visible = true; } },
  };
  const matSys = new RotorSlingDeliveryVfxSystem({ THREE: stubThree, root: new stubThree.Group() });
  assert.equal(matSys._hwBatch.mat.depthWrite, true, '硬件合批必须启用 depthWrite');
  assert.equal(matSys._hwBatch.mat.transparent, false, '硬件合批必须为不透明通道 (transparent=false)');
  assert.equal(matSys._hwBatch.mat.side, stubThree.FrontSide, '硬件合批必须启用 FrontSide 背面剔除');
  assert.equal(matSys._hwBatch.mesh.renderOrder, 0, '硬件合批须在 renderOrder=0 不透明阶段先行写入深度');
  matSys.dispose();
});

runCase('10. CH-47 实机 ±2.0m 紧凑双钩、履带兜底托带与脱钩零跳变保留双黄钩甩尾校验', () => {
  assert.equal(SLING_PROFILE_SPECS.dual_hook_sling.foreHookOffset[2], 2.0, 'CH-47 前钩距应收拢至 +2.0m');
  assert.equal(SLING_PROFILE_SPECS.dual_hook_sling.aftHookOffset[2], -2.0, 'CH-47 后钩距应收拢至 -2.0m');

  const quads = [];
  let hwBoxes = 0;
  const stylesSeen = new Set();
  const ctx = {
    camPos: [20, 18, 22],
    ptsTmp: new Float32Array(26 * 3),
    distTmp: new Float32Array(26),
    sideTmp: new Float32Array(26 * 4),
    pt12Tmp: new Float32Array(12),
    pushCableQuad: (p0x, p0y, p0z, _s0x, _s0y, _s0z, _sh0, _v0, p1x, p1y, p1z, _s1x, _s1y, _s1z, _sh1, _v1, hw, cr, cg, cb, style) => {
      quads.push({ p0x, p0y, p0z, p1x, p1y, p1z, hw, cr, cg, cb, style });
      stylesSeen.add(style);
    },
    pushHwBox: () => { hwBoxes += 1; },
  };

  // 10a. 轮式卡车（US_LMTV）双钩挂载 + 脱钩第 0 帧零跳变保留双黄钩与四腿甩尾
  const lmtvSlot = {
    profile: SLING_PROFILE_SPECS.dual_hook_sling,
    currentCableLenM: 10.5,
    retracting: false,
    retractProgress: 0,
    rig: resolveVehicleSlingRigGeometry({ payloadClass: 'medium', slug: 'US_LMTV', deliveryMode: 'dual_hook_sling' }),
    payloadClass: 'medium',
    dualCargo: false,
    unhooked: false,
    unhookAgeSec: 0,
    tension01: 1.0,
    velX: 0, velZ: 32, windX: 1, windZ: 0.5,
    hookX: 0, hookY: 13.0, hookZ: 0,
    foreHookX: 0, foreHookY: 13.0, foreHookZ: 2.0,
    aftHookX: 0, aftHookY: 13.0, aftHookZ: -2.0,
    aircraftYaw: 0,
    cargoX: 0, cargoY: 2.5, cargoZ: -0.6,
    cargoYaw: 0, cargoPitchRad: -0.04, cargoRollRad: 0.02,
    _anchorTmp: new Float32Array(12),
  };
  emitSlingRigVisuals(ctx, lmtvSlot, 1.0);
  assert.ok(hwBoxes <= 18, `CH-47 轮式双钩硬件盒超标: ${hwBoxes} > 18`);
  assert.ok(quads.length <= 96, `CH-47 轮式双钩绳索段超标: ${quads.length} > 96`);
  assert.ok(stylesSeen.has(CABLE_STYLE.HEAVY_PENDANT) && stylesSeen.has(CABLE_STYLE.STEEL_BRAID) && stylesSeen.has(CABLE_STYLE.NYLON_WEAVE));

  const preForePend = lmtvSlot._lastForePendLenM;
  const preAftPend = lmtvSlot._lastAftPendLenM;
  assert.ok(preForePend > 0.8 && preAftPend > 0.8, '挂载态应锁存前后主吊带实长');

  lmtvSlot.unhooked = true;
  lmtvSlot.retracting = true;
  lmtvSlot.retractProgress = 0;
  lmtvSlot.unhookAgeSec = 0;
  lmtvSlot.unhookPendantLenM = lmtvSlot._lastPendantLenM;
  lmtvSlot.unhookLegLenM = lmtvSlot._lastLegLenM;
  quads.length = 0;
  hwBoxes = 0;
  stylesSeen.clear();
  emitSlingRigVisuals(ctx, lmtvSlot, 1.01);
  assert.ok(hwBoxes >= 14 && hwBoxes <= 18, `CH-47 脱钩态须完整保留前后双黄钩+汇流环 (实际盒数=${hwBoxes})`);
  assert.ok(quads.length >= 40 && quads.length <= 96, `CH-47 脱钩态须保留双主带与四条甩尾索腿 (实际段数=${quads.length})`);
  const pendQuadsPost = quads.filter(q => q.style === CABLE_STYLE.HEAVY_PENDANT);
  const foreEndY = pendQuadsPost[5].p1y - 0.26;
  assert.ok(Math.abs((lmtvSlot.foreHookY - preForePend) - foreEndY) < 0.35, 'CH-47 前钩脱钩第 0 帧不得向下/向上瞬移跳变');

  // 10b. 重型履带（US_M1A2SEP2）双钩兜底托带预算校验
  quads.length = 0;
  hwBoxes = 0;
  stylesSeen.clear();
  const heavyDualSlot = {
    ...lmtvSlot,
    unhooked: false, retracting: false,
    rig: resolveVehicleSlingRigGeometry({ payloadClass: 'heavy', slug: 'US_M1A2SEP2', deliveryMode: 'dual_hook_sling' }),
    payloadClass: 'heavy',
  };
  emitSlingRigVisuals(ctx, heavyDualSlot, 1.0);
  assert.ok(hwBoxes <= 18, `CH-47 重型履带兜底托带硬件盒超标: ${hwBoxes} > 18`);
  assert.ok(quads.length <= 96, `CH-47 重型履带兜底托带绳索段超标: ${quads.length} > 96`);
  assert.ok(stylesSeen.has(CABLE_STYLE.NYLON_WEAVE) && stylesSeen.has(CABLE_STYLE.STEEL_BRAID));
});

runCase('11. V-22 选型 V1 腹下紧凑双井短索、脱钩零跳变与 16m 双核下洗规格校验', () => {
  const v22Spec = SLING_PROFILE_SPECS.tiltrotor_hover;
  assert.equal(v22Spec.cableLengthM, 7.2);
  assert.equal(v22Spec.downwashRadiusM, 16.0);
  assert.equal(v22Spec.downwashGain, 1.48);
  assert.equal(v22Spec.downwashShape, 1);

  const quads = [];
  let hwBoxes = 0;
  const stylesSeen = new Set();
  const ctx = {
    camPos: [16, 14, 18],
    ptsTmp: new Float32Array(26 * 3),
    distTmp: new Float32Array(26),
    sideTmp: new Float32Array(26 * 4),
    pt12Tmp: new Float32Array(12),
    pushCableQuad: (p0x, p0y, p0z, _s0x, _s0y, _s0z, _sh0, _v0, p1x, p1y, p1z, _s1x, _s1y, _s1z, _sh1, _v1, hw, cr, cg, cb, style) => {
      quads.push({ p0x, p0y, p0z, p1x, p1y, p1z, hw, cr, cg, cb, style });
      stylesSeen.add(style);
    },
    pushHwBox: () => { hwBoxes += 1; },
  };

  const v22Slot = {
    profile: v22Spec,
    currentCableLenM: 7.2,
    retracting: false,
    retractProgress: 0,
    rig: resolveVehicleSlingRigGeometry({ payloadClass: 'light', slug: 'US_IFAV', deliveryMode: 'tiltrotor_hover' }),
    payloadClass: 'light',
    dualCargo: false,
    unhooked: false,
    unhookAgeSec: 0,
    tension01: 1.0,
    velX: 0, velZ: 45, windX: 1, windZ: 0.5,
    hookX: 0, hookY: 9.8, hookZ: 0,
    aircraftYaw: 0,
    cargoX: 0, cargoY: 2.0, cargoZ: -0.9,
    cargoYaw: 0, cargoPitchRad: -0.05, cargoRollRad: 0.02,
    _anchorTmp: new Float32Array(12),
  };
  emitSlingRigVisuals(ctx, v22Slot, 1.0);
  assert.ok(hwBoxes <= 18, `V-22 短索硬件盒超标: ${hwBoxes} > 18`);
  assert.ok(quads.length <= 96, `V-22 短索绳索段超标: ${quads.length} > 96`);
  assert.ok(stylesSeen.has(CABLE_STYLE.HEAVY_PENDANT) && stylesSeen.has(CABLE_STYLE.STEEL_BRAID) && stylesSeen.has(CABLE_STYLE.NYLON_WEAVE));
  const prePend = v22Slot._lastPendantLenM;
  assert.ok(prePend > 0.5);

  v22Slot.unhooked = true;
  v22Slot.retracting = true;
  v22Slot.retractProgress = 0;
  v22Slot.unhookAgeSec = 0;
  v22Slot.unhookPendantLenM = prePend;
  v22Slot.unhookLegLenM = v22Slot._lastLegLenM;
  quads.length = 0;
  hwBoxes = 0;
  stylesSeen.clear();
  emitSlingRigVisuals(ctx, v22Slot, 1.01);
  assert.ok(hwBoxes >= 8 && hwBoxes <= 18, `V-22 脱钩应保留黄钩并 <=18 盒: ${hwBoxes}`);
  assert.ok(quads.length >= 36 && quads.length <= 96);
  const pendPost = quads.filter(q => q.style === CABLE_STYLE.HEAVY_PENDANT);
  const postEndY = pendPost[4].p1y - 0.26;
  assert.ok(Math.abs((v22Slot.hookY - prePend) - postEndY) < 0.35, 'V-22 脱钩第 0 帧吊钩不得跳变');
});

const failed = results.filter((r) => !r.ok);
console.log(`\n共执行 ${results.length} 项：通过 ${results.length - failed.length} 项，失败 ${failed.length} 项。`);
if (failed.length > 0) {
  process.exit(1);
}
