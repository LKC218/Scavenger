// 纯 Node，无需浏览器、音频设备或资源解码。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  SPECIAL_AIRLIFT_SLING_PROFILE as profile, SPECIAL_UNIT_SLUGS, SPECIAL_UNIT_LIFECYCLE,
} from '../../src/程序化地图/特殊战备契约.mjs';
import {
  CABLE_STYLE, HARNESS_TYPES, resolveVehicleSlingRigGeometry as resolve, emitSlingRigVisuals, transformLocalYXZInto,
} from '../../src/程序化地图/吊具几何与柔性绳索.mjs';
import { RotorSlingDeliveryVfxSystem, SLING_PROFILE_SPECS } from '../../src/程序化地图/旋翼吊运渲染.mjs';
import { SPECIAL_FLAME_AUDIO_URLS, computeSpecialAudioMix, createSpecialUnitAudioController } from '../../src/程序化地图/特殊战备音效.mjs';

const slug = SPECIAL_UNIT_SLUGS.ZHONGYA_04_FLAME;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, a + ' ≠ ' + b);
const checkPoint = (point, expected) => expected.forEach((value, i) => near(point[i], value));

test('微吊架使用契约锚点，兼容型号前缀、特殊战备 ID 和模型 ID', () => {
  const rig = resolve({ slug });
  assert.equal(rig.harnessType, HARNESS_TYPES.COMPACT_BOT_CRADLE);
  assert.equal(rig.harnessType, profile.harnessType);
  assert.deepEqual(profile.dimensions, { wid: 3.16, hei: 4.4, len: 3.17 });
  assert.deepEqual(rig, {
    harnessType: 'COMPACT_BOT_CRADLE', halfW: 1.52, frontZ: 1.42, rearZ: -1.42, chassisAnchorY: 2.95,
    turretClearY: 4.46, slingAttachY: 4.02, hullTopY: 4.02, bellyY: 0.45, cradleHalfW: 1.66,
    pendantMinM: 2.0, pendantMaxM: 4.2, unhookBounceClearanceM: 0.22,
  });
  for (const id of ['SP_ZHONGYA_04', 'special:' + slug, 'model:' + slug]) {
    assert.deepEqual(resolve({ unitMeta: { id } }), rig);
  }
  assert.ok(rig.halfW * 2 <= profile.dimensions.wid && rig.frontZ - rig.rearZ <= profile.dimensions.len);
  const m1a2 = resolve({ slug: 'US_M1A2' });
  assert.ok(rig.turretClearY > m1a2.turretClearY && rig.frontZ < m1a2.frontZ);
});

test('保留 M1A2、M1151、LMTV 的基线吊具和全部几何值', () => {
  for (const [id, expected] of [
    ['US_M1A2', ['cradle_h_frame', 1.8, 1.5, 1.44, 0.28, 2.35, -2.42, 3.22, 2.12]],
    ['US_M1151', ['chassis_shackles', 1.32, 1.88, 1.22, 0.38, 2.45, -2.45, 2.85, 1.62]],
    ['US_LMTV', ['chassis_shackles', 1.42, 2.35, 1.32, 0.44, 3.16, -3.22, 3.75, 1.66]],
  ]) {
    const r = resolve({ slug: id });
    assert.deepEqual([r.harnessType, r.halfW, r.hullTopY, r.chassisAnchorY, r.bellyY,
      r.frontZ, r.rearZ, r.turretClearY, r.cradleHalfW], expected, id);
  }
});

function capture(slot) {
  const boxes = [], curves = [];
  const ctx = {
    ptsTmp: new Float64Array(75), distTmp: new Float64Array(25),
    sideTmp: new Float64Array(100), pt12Tmp: new Float64Array(12),
    pushHwBox(...args) {
      assert.ok(args.every(Number.isFinite) && args.slice(6, 9).every(v => v > 0));
      assert.ok(args[12] > 0 && args[12] <= 1);
      boxes.push(args);
    },
    pushCableQuad(...args) {
      assert.ok(args.every(Number.isFinite) && args[16] > 0 && args[15] > args[7]);
      if (args[7] === 0) curves.push({ style: args[20], points: [args.slice(0, 3)] });
      const points = curves.at(-1).points;
      checkPoint(args, points.at(-1));
      points.push(args.slice(8, 11));
    },
  };
  emitSlingRigVisuals(ctx, slot, 4.5);
  assert.ok(boxes.length <= 18 && curves.reduce((n, c) => n + c.points.length - 1, 0) <= 96);
  if (boxes.length) {
    const mode = String(slot.profile?.mode || slot.deliveryMode || 'long_sling');
    const isDual = mode === 'dual_hook_sling' && !slot.dualCargo;
    const isTilt = mode === 'tiltrotor_hover';
    const expectedBoxes = isDual ? 16 : (isTilt ? 13 : 12);
    const pendantCount = (isDual || isTilt) ? 2 : 1;
    const cradleStart = expectedBoxes - 8;
    const foreRingIdx = isDual ? 4 : (isTilt ? 4 : 3);
    const aftRingIdx = isDual ? 7 : foreRingIdx;
    assert.equal(boxes.length, expectedBoxes);
    assert.deepEqual(
      curves.map(c => c.style),
      [...Array(pendantCount).fill(CABLE_STYLE.HEAVY_PENDANT), ...Array(4).fill(CABLE_STYLE.NYLON_WEAVE)],
    );
    for (const [i, curve] of curves.entries()) {
      for (const [x, y, z] of curve.points) {
        assert.ok(y <= slot.hookY + 1e-5 && y >= slot.cargoY);
        assert.ok(Math.hypot(x - slot.hookX, z - slot.hookZ) < 6.5);
      }
      if (i < pendantCount) continue;
      const legIdx = i - pendantCount;
      const ringBox = boxes[legIdx < 2 ? foreRingIdx : aftRingIdx];
      checkPoint(curve.points[0], ringBox.slice(0, 3));
      const post = boxes[cradleStart + 1 + 2 * legIdx], corner = [];
      transformLocalYXZInto(0, post[7], 0, ...post.slice(0, 6), corner);
      checkPoint(curve.points.at(-1), corner);
    }
  }
  return { boxes, curves };
}

for (const [aircraft, tier, deliveryMode, expectedPendantCount, expectedBoxCount] of [
  ['CH-53K', 'ch53', 'long_sling', 1, 12],
  ['CH-47', 'ch47', 'dual_hook_sling', 2, 16],
  ['V-22', 'v22', 'tiltrotor_hover', 2, 13],
]) {
  test(aircraft + ' 专属吊机动画、姿态贴合、脱钩逐点连续、行波收回后清空', () => {
    const sys = new RotorSlingDeliveryVfxSystem({ THREE: null, root: null });
    const spec = SLING_PROFILE_SPECS[deliveryMode];
    const id = sys.createSlingSlot({ id: tier, tier, deliveryMode, slingLengthM: spec.cableLengthM, retractSec: spec.retractSec });
    assert.ok(sys.attachPayloadNode(id, null, 'light', null, slug));
    const slot = sys._slingById.get(id);
    const fwdX = Math.sin(0.7), fwdZ = Math.cos(0.7);
    sys.updateSlingSlot(id, {
      hookX: 10, hookY: 2 + spec.cableLengthM, hookZ: -11, aircraftYaw: 0.7,
      foreHookX: 10 + fwdX * 2.0, foreHookY: 2 + spec.cableLengthM, foreHookZ: -11 + fwdZ * 2.0,
      aftHookX: 10 - fwdX * 2.0, aftHookY: 2 + spec.cableLengthM, aftHookZ: -11 - fwdZ * 2.0,
      cargoX: 10.15, cargoY: 2, cargoZ: -10.8, cargoYaw: 0.45, cargoPitchRad: 0.07, cargoRollRad: -0.12,
      tension01: 1, windX: 2, windZ: -3, velX: 8, velZ: 0,
    });
    const { curves, boxes } = capture(slot);
    assert.equal(boxes.length, expectedBoxCount);
    assert.equal(curves.length, expectedPendantCount + 4);
    const main = curves[0].points;
    if (deliveryMode === 'long_sling') {
      checkPoint(main[0], [slot.hookX, slot.hookY, slot.hookZ]);
      const len = Math.hypot(...main.at(-1).map((v, i) => v - main[0][i]));
      assert.ok(len >= profile.pendantMinM - 1e-5 && len <= profile.pendantMaxM + 1e-5);
    } else if (deliveryMode === 'dual_hook_sling') {
      checkPoint(curves[0].points[0], [slot.foreHookX, slot.foreHookY, slot.foreHookZ]);
      checkPoint(curves[1].points[0], [slot.aftHookX, slot.aftHookY, slot.aftHookZ]);
      // 前后两只独立安全黄钩分离（绝不重叠到单钩中心）
      assert.ok(Math.hypot(boxes[4][0] - boxes[7][0], boxes[4][2] - boxes[7][2]) > 1.2);
    } else {
      // V-22 双井 V 型汇聚到同一倾转短钩
      checkPoint(curves[0].points.at(-1), curves[1].points.at(-1));
      assert.ok(Math.hypot(curves[0].points[0][0] - curves[1].points[0][0], curves[0].points[0][2] - curves[1].points[0][2]) > 2.0);
    }
    const cradleStart = expectedBoxCount - 8;
    for (let i = 0; i < 4; i++) {
      const x = (i % 2 ? 1 : -1) * profile.halfWidth, z = i < 2 ? profile.frontZ : profile.rearZ;
      const pose = [slot.cargoX, slot.cargoY, slot.cargoZ, slot.cargoYaw, slot.cargoPitchRad, slot.cargoRollRad];
      const expected = [], foot = [], post = boxes[cradleStart + 1 + i * 2];
      transformLocalYXZInto(x, profile.slingAttachY, z, ...pose, expected);
      checkPoint(curves[expectedPendantCount + i].points.at(-1), expected);
      transformLocalYXZInto(x, profile.chassisAnchorY, z, ...pose, expected);
      transformLocalYXZInto(0, -post[7], 0, ...post.slice(0, 6), foot);
      checkPoint(foot, expected);
    }
    sys.updateSlingSlot(id, { tension01: 0.27 });
    const last = capture(slot);
    sys.releasePayloadNode(id, { x: 10, y: 2, z: -11 });
    assert.deepEqual(capture(slot), last);
    const ringIdx = deliveryMode === 'long_sling' ? 3 : 4;
    let height = last.boxes[ringIdx][1];
    for (let i = 1; i <= 20; i++) {
      sys.stepAndRender(spec.retractSec / 20, 4.5 + i * spec.retractSec / 20);
      if (!slot.active) break;
      const next = capture(slot);
      if (i < 15) assert.ok(next.curves.length);
      if (!next.boxes.length) continue;
      assert.ok(next.boxes[ringIdx][1] > height);
      height = next.boxes[ringIdx][1];
    }
    assert.deepEqual(capture({ ...slot, retracting: true, retractProgress: 1 }), { boxes: [], curves: [] });
    sys.stepAndRender(0.01, 5.5);
    assert.equal(slot.active, false);
    sys.dispose();
  });
}

test('收索行波只改变索身，主带和四根细索两端始终锁在硬件上', () => {
  const slot = {
    rig: resolve({ slug }), profile: SLING_PROFILE_SPECS.long_sling, currentCableLenM: 13,
    hookX: 1, hookY: 13, hookZ: 2, cargoX: 1, cargoY: 0, cargoZ: 2, tension01: 0.12,
    unhooked: true, retracting: true, retractProgress: 0.5, unhookAgeSec: 0.32,
  };
  const wave = capture(slot);
  // 漂移和姿态已稳定，仅改变行波年龄。
  const quiet = capture({ ...slot, unhookAgeSec: 4 });
  assert.deepEqual(wave.boxes, quiet.boxes);
  for (const [i, { points }] of wave.curves.entries()) {
    const rest = quiet.curves[i].points;
    checkPoint(points[0], rest[0]);
    checkPoint(points.at(-1), rest.at(-1));
    assert.notDeepEqual(points.slice(1, -1), rest.slice(1, -1));
  }
});

test('声压在 120 米内全量，平滑衰减，远距和暂停彻底静音', () => {
  const mix = computeSpecialAudioMix;
  assert.equal(mix(0).gain, 1);
  assert.equal(mix(120).gain, 1);
  assert.ok(mix(350).gain > 0 && mix(350).gain < 1);
  for (let d = 121; d <= 700; d++) {
    assert.ok(mix(d).gain < mix(d - 1).gain && mix(d - 1).gain - mix(d).gain < 0.003);
    assert.ok(mix(d).lowpassHz < mix(d - 1).lowpassHz);
  }
  for (const d of [700, 701, Infinity, NaN]) assert.equal(mix(d).gain, 0);
  for (const prefs of [{ paused: true }, { muted: true }, { enabled: false }, { vehicleAudioEnabled: false },
    { masterVolume: 0 }, { sfxVolume: 0 }, { cameraSpanM: 2000 }]) assert.equal(mix(10, prefs).gain, 0);
  near(mix(0, { masterVolume: 0.5, sfxVolume: 0.4, cameraSpanM: 1200 }).gain, 0.06);
  assert.ok(mix(50, { cameraSpanM: 950 }).lowpassHz < mix(50).lowpassHz);
});

function mockAudio() {
  const nodes = [], sources = [];
  function param() {
    const set = function (value, time) {
      assert.ok(Number.isFinite(value) && Number.isFinite(time));
      this.value = value;
    };
    return { value: 0, setValueAtTime: set, setTargetAtTime: set, linearRampToValueAtTime: set, exponentialRampToValueAtTime: set };
  }
  function node(kind, props) {
    const n = { kind, ...props, connect(target) { this.target = target; }, disconnect() { this.disconnected = true; } };
    nodes.push(n);
    return n;
  }
  function source(kind) {
    const n = node(kind, {
      frequency: param(), start(t) { this.startTime = t; }, stop(t = 0) { this.stopTime = t; },
    });
    sources.push(n);
    return n;
  }
  return {
    sources, nodes, state: 'running', currentTime: 0, sampleRate: 44100,
    createBuffer: (_, size) => ({ getChannelData: () => new Float32Array(size) }),
    createGain: () => node('gain', { gain: param() }),
    createBiquadFilter: () => node('filter', { frequency: param(), Q: param() }),
    createOscillator: () => source('osc'), createBufferSource: () => source('noise'),
    createPanner: () => node('3d', { positionX: param(), positionY: param(), positionZ: param() }),
    createDynamicsCompressor: () => node('bus', {
      threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    }),
  };
}

const pos = { x: 24, y: 3, z: -8 };

test('无上下文、禁用、暂停和未解锁时不创建节点，销毁后不再调用宿主', () => {
  const silent = createSpecialUnitAudioController();
  assert.equal(silent.playFlameIgnite(1, pos), false);
  silent.dispose();
  let reads = 0;
  const ctx = mockAudio(), prefs = { enabled: false };
  const audio = createSpecialUnitAudioController({ getAudioContext: () => { reads++; return ctx; }, getPrefs: () => prefs });
  assert.equal(reads, 0);
  assert.equal(audio.updateFlameLoop(1, pos), false);
  assert.equal(reads, 0);
  prefs.enabled = true;
  ctx.state = 'suspended';
  assert.equal(audio.playWakeupCue(1, pos), false);
  ctx.state = 'running';
  assert.equal(audio.triggerFootstep(1, { ...pos, y: 710 }, 1), false);
  assert.equal(audio.playCookOffBlast(1, { ...pos, x: NaN }), false);
  assert.equal(ctx.nodes.length, 0);
  audio.dispose();
  assert.equal(audio.playFlameIgnite(1, pos), false);
  assert.equal(reads, 3);
});

test('实录三段 OGG 喷火采样、三维移动与高空低通、远距停止、暂停与静音切断', () => {
  for (const url of Object.values(SPECIAL_FLAME_AUDIO_URLS)) {
    assert.ok(existsSync(new URL('../..' + url, import.meta.url)), '缺少实录喷火音频文件: ' + url);
  }
  const ctx = mockAudio(), masterGain = {}, prefs = {};
  const fakeBufs = { ignite: { tag: 'ignite' }, loop: { tag: 'loop' }, stop: { tag: 'stop' } };
  const audio = createSpecialUnitAudioController({ getAudioContext: () => ctx, getPrefs: () => prefs, masterGain, preloadedBuffers: fakeBufs });
  assert.ok(audio.playFlameIgnite(1, pos));
  assert.equal(ctx.sources.length, 1);
  assert.equal(ctx.sources[0].buffer, fakeBufs.ignite);
  assert.equal(ctx.nodes.find(n => n.kind === 'bus').target, masterGain);
  for (const source of ctx.sources) source.onended();
  assert.ok(ctx.nodes.every(n => n.kind === 'bus' || n.disconnected));
  assert.ok(audio.updateFlameLoop(1, pos));
  const loop = ctx.sources.slice(1);
  assert.equal(loop.length, 1);
  assert.equal(loop[0].buffer, fakeBufs.loop);
  assert.equal(loop[0].loop, true);
  assert.equal(ctx.sources.some(n => n.kind === 'osc'), false);
  const pan = ctx.nodes.find(n => n.kind === '3d' && !n.disconnected);
  const filter = ctx.nodes.find(n => n.type === 'lowpass' && !n.disconnected);
  assert.equal(pan.rolloffFactor, 0);
  const hz = filter.frequency.value;
  audio.updateFlameLoop(1, { ...pos, x: -300 }, 0.5);
  assert.equal(ctx.sources.length, 2);
  assert.equal(pan.positionX.value, -300);
  assert.ok(filter.frequency.value < hz);
  prefs.listenerPos = { x: 410, y: 0, z: 0 };
  audio.update();
  assert.ok(loop.every(n => n.stopTime === 0 && n.disconnected));
  prefs.listenerPos = pos;
  for (const key of ['paused', 'muted']) {
    assert.ok(audio.updateFlameLoop(1, pos));
    prefs[key] = true;
    audio.update();
    assert.ok(ctx.nodes.every(n => n.disconnected));
    prefs[key] = false;
  }
  assert.ok(audio.updateFlameLoop(1, pos));
  assert.equal(audio.updateFlameLoop(1, pos, false), false);
  assert.equal(ctx.sources.at(-1).buffer, fakeBufs.stop);
  audio.dispose();
});

test('手势前不读取上下文，更换上下文时回收旧节点且不跨接外部总线', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const userActivation = { hasBeenActive: false };
  Object.defineProperty(globalThis, 'navigator', { value: { userActivation }, configurable: true });
  try {
    const first = mockAudio(), second = mockAudio();
    let ctx = first, reads = 0;
    const masterGain = { context: first };
    const audio = createSpecialUnitAudioController({ getAudioContext: () => { reads++; return ctx; }, masterGain });
    assert.equal(audio.updateFlameLoop(1, pos), false);
    assert.equal(reads, 0);
    userActivation.hasBeenActive = true;
    assert.ok(audio.updateFlameLoop(1, pos));
    ctx = second;
    assert.equal(audio.playFlameIgnite(1, pos), false);
    assert.ok(first.nodes.every(n => n.disconnected));
    assert.equal(second.nodes.length, 0);
    audio.dispose();
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  }
});

test('按单位和步频冷却，唤醒分阶段、殉爆打断与重复销毁无残留', () => {
  const ctx = mockAudio();
  const audio = createSpecialUnitAudioController({ getAudioContext: () => ctx });
  assert.equal(audio.triggerFootstep(1, pos, 0), false);
  assert.ok(audio.triggerFootstep(1, pos, 1));
  assert.ok(audio.triggerFootstep(2, pos, 0.2));
  assert.equal(audio.triggerFootstep(1, pos, 1), false);
  ctx.currentTime = 0.38;
  assert.ok(audio.triggerFootstep(1, pos, 1));
  assert.equal(audio.triggerFootstep(2, pos, 0.2), false);
  assert.equal(audio.playWakeupCue(2, pos, 'IDLE'), false);
  assert.ok(audio.playWakeupCue(2, pos, SPECIAL_UNIT_LIFECYCLE.LANDING_WAKE));
  assert.ok(audio.playWakeupCue(2, pos, SPECIAL_UNIT_LIFECYCLE.SELF_CHECK));
  assert.ok(ctx.sources.at(-1).startTime > ctx.sources.at(-2).startTime);
  audio.updateFlameLoop(1, pos);
  const loop = ctx.sources.slice(-1);
  assert.ok(audio.playCookOffBlast(1, pos));
  assert.ok(loop.every(n => n.disconnected && n.stopTime === 0));
  assert.ok(ctx.sources.slice(-3).every(n => n.stopTime > ctx.currentTime));
  audio.dispose();
  audio.dispose();
  assert.ok(ctx.sources.every(n => n.stopTime === 0 && !n.onended));
  assert.ok(ctx.nodes.every(n => n.disconnected));
});
