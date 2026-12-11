/**
 * Scavenger 空运与脱钩声学方案 A（实录重装机械混编 V3）纯规则与模拟引擎单测。
 * 验证：
 * 1. 新模块导出与 public/assets/audio/runtime-audio-manifest.json 完整同步（65 音轨）。
 * 2. computeEngineMotionState 在方案 A 恒转速旋翼/倾转/C-17/C-130 与作战固定翼间精确隔离。
 * 3. V3 零正弦缓冲与衍生切片 DSP 边界（[-0.95, 0.95] 限幅、零 NaN、零直流、差分下洗循环闭合）。
 * 4. AirEventAudioEngine + TransportAirdropController 无头闭环（cargo_touchdown / CH-47 双钩 / V-22 双向倾转 / C-17 爬升 / biquadFilters=0）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AIR_EVENT_AUDIO_CATALOG,
  AIRDROP_PRELOAD_KEYS,
  AirEventAudioEngine,
  VehicleSpatialAudioController,
  computeEngineMotionState,
} from '../../src/程序化地图/载具空间音效.mjs';
import {
  AIRLIFT_EVENT_REAL_CATALOG,
  AIRLIFT_DOWNWASH_PROFILES,
  buildCargoTouchdownBuffer,
  buildSlingUnhookBuffer,
  buildHeliRampDeployBuffer,
  buildTiltrotorActuatorBuffer,
  buildRotorDownwashLoopBuffer,
  deriveShapedAudioSlice,
  registerAirliftDerivedSlices,
} from '../../src/程序化地图/空运声学模块.mjs';
import { TransportAirdropController } from '../../src/程序化地图/运输机空投.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function createMockAudioBuffer(channels, length, sampleRate = 48000) {
  const data = Array.from({ length: channels }, () => new Float32Array(length));
  return {
    numberOfChannels: channels,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: (ch) => data[ch] || data[0],
    copyToChannel: (src, ch = 0, offset = 0) => {
      const dst = data[ch] || data[0];
      dst.set(src.subarray(0, Math.max(0, dst.length - offset)), offset);
    },
  };
}

function createMockAudioParam(initial = 0) {
  return {
    value: initial,
    events: [],
    setValueAtTime(v, t) { this.value = v; this.events.push(['set', v, t]); },
    linearRampToValueAtTime(v, t) { this.value = v; this.events.push(['lin', v, t]); },
    exponentialRampToValueAtTime(v, t) { this.value = v; this.events.push(['exp', v, t]); },
    setTargetAtTime(v, t, tc) { this.value = v; this.events.push(['tgt', v, t, tc]); },
    cancelScheduledValues() {},
  };
}

function createMockAudioContext(sampleRate = 48000) {
  const nodeCounts = { bufferSource: 0, gain: 0, biquadFilter: 0, convolver: 0 };
  const startedEvents = [];
  const ctx = {
    sampleRate,
    state: 'running',
    currentTime: 10.0,
    createBuffer: (ch, len, sr = sampleRate) => createMockAudioBuffer(ch, len, sr),
    createGain: () => {
      nodeCounts.gain += 1;
      return { gain: createMockAudioParam(1), connect() {}, disconnect() {} };
    },
    createBiquadFilter: () => {
      nodeCounts.biquadFilter += 1;
      return { type: 'lowpass', frequency: createMockAudioParam(1000), Q: createMockAudioParam(0.707), connect() {}, disconnect() {} };
    },
    createConvolver: () => {
      nodeCounts.convolver += 1;
      return { buffer: null, normalize: false, connect() {}, disconnect() {} };
    },
    createStereoPanner: () => ({ pan: createMockAudioParam(0), connect() {}, disconnect() {} }),
    createDynamicsCompressor: () => ({
      threshold: createMockAudioParam(-8),
      knee: createMockAudioParam(3),
      ratio: createMockAudioParam(20),
      attack: createMockAudioParam(0.003),
      release: createMockAudioParam(0.2),
      connect() {},
      disconnect() {},
    }),
    createWaveShaper: () => ({ curve: null, oversample: 'none', connect() {}, disconnect() {} }),
    createAnalyser: () => ({ fftSize: 256, getFloatTimeDomainData() {}, connect() {}, disconnect() {} }),
    createBufferSource: () => {
      nodeCounts.bufferSource += 1;
      const node = {
        buffer: null,
        loop: false,
        playbackRate: createMockAudioParam(1),
        connect() {},
        disconnect() {},
        start(when = 0, offset = 0, dur = null) {
          startedEvents.push({ when, offset, dur, bufDur: node.buffer?.duration || 0, rate: node.playbackRate.value });
        },
        stop() {},
      };
      return node;
    },
    nodeCounts,
    startedEvents,
  };
  return ctx;
}

function assertCleanBuffer(buf, label) {
  assert.ok(buf && buf.length > 0, `${label} 应非空`);
  const d = buf.getChannelData(0);
  let sum = 0;
  let sq = 0;
  let peak = 0;
  for (let i = 0; i < d.length; i += 1) {
    const v = d[i];
    assert.ok(Number.isFinite(v), `${label} 不得含 NaN/Inf`);
    sum += v;
    sq += v * v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  const mean = Math.abs(sum / d.length);
  const rms = Math.sqrt(sq / d.length);
  assert.ok(peak <= 0.9501 && peak > 0.02, `${label} 峰值越界或静默: peak=${peak}`);
  assert.ok(rms > 0.005, `${label} RMS 过低: rms=${rms}`);
  assert.ok(mean < 0.02, `${label} 直流偏置过大: mean=${mean}`);
  return { peak, rms, mean };
}

function run() {
  // 1. 公共包与资源目录一致性
  const manifestPath = path.join(ROOT, 'public/assets/audio/runtime-audio-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  for (const [k, url] of Object.entries(AIRLIFT_EVENT_REAL_CATALOG)) {
    assert.equal(AIR_EVENT_AUDIO_CATALOG[k], url, `AIR_EVENT_AUDIO_CATALOG 应纳入 ${k}`);
    assert.ok(AIRDROP_PRELOAD_KEYS.includes(k), `AIRDROP_PRELOAD_KEYS 应预载 ${k}`);
    assert.ok(manifest.media_routes[url], `runtime-audio-manifest.json 应已打包 ${k}: ${url}`);
    const filePath = path.join(ROOT, 'public/assets/audio', manifest.media_routes[url]);
    assert.ok(fs.existsSync(filePath), `公共音频磁盘文件缺失: ${filePath}`);
  }

  // 2. computeEngineMotionState：方案 A 恒转速旋翼 / 倾转 / 空运固定翼 与 战斗机隔离
  {
    const a10Orbit = computeEngineMotionState({
      role: 'fixed_wing',
      flightAttitude: { customControlled: true, flightState: 'orbit', throttleLevel: 0.55, pitchDeg: 2.8, afterburnerActive: false },
    });
    assert.equal(a10Orbit.name, '巡航盘旋');
    assert.equal(a10Orbit.filterHz, 3200);

    const ch53Hover = computeEngineMotionState({
      slug: 'US_CH53K',
      role: 'rotorcraft',
      isTransportEntity: true,
      transportTier: 'ch53',
      flightAttitude: { customControlled: true, flightState: 'rotor_hover_deliver', throttleLevel: 0.65, downwashIntensity: 0.9 },
    });
    assert.ok(ch53Hover.rate >= 0.94, `方案 A 悬停不应降速到 V1 0.88x，实际=${ch53Hover.rate}`);
    assert.ok(ch53Hover.filterHz >= 4300, `方案 A 悬停 LPF 应保留 BVI 拍击声，实际=${ch53Hover.filterHz}`);

    const mvCruise = computeEngineMotionState({
      slug: 'US_MV-22_b',
      role: 'rotorcraft',
      isTransportEntity: true,
      flightAttitude: { customControlled: true, flightState: 'tiltrotor_cruise', throttleLevel: 0.85, tiltDeg: 0 },
    });
    const mvHover = computeEngineMotionState({
      slug: 'US_MV-22_b',
      role: 'rotorcraft',
      isTransportEntity: true,
      flightAttitude: { customControlled: true, flightState: 'tiltrotor_hover_deliver', throttleLevel: 0.65, tiltDeg: 90, downwashIntensity: 0.9 },
    });
    assert.ok(mvCruise.filterHz > mvHover.filterHz + 4500, 'MV-22 平飞应显著亮于悬停');
    assert.ok(mvHover.filterHz >= 4500, `MV-22 悬停 LPF 应 >= 4500Hz，实际=${mvHover.filterHz}`);

    const c17Pass = computeEngineMotionState({
      slug: 'US_C17_GLOBEMASTER',
      role: 'fixed_wing',
      isTransportEntity: true,
      transportTier: 'c17',
      flightAttitude: { customControlled: true, flightState: 'airdrop_drop_pass', throttleLevel: 0.72 },
    });
    assert.equal(c17Pass.name, '开舱抛伞投送');
    assert.equal(c17Pass.filterHz, 5100);
  }

  // 3. 方案 A 离线合成缓冲质量与衍生切片 DSP 校验
  const mockCtx = createMockAudioContext(48000);
  assertCleanBuffer(buildCargoTouchdownBuffer(mockCtx, { heavy: true }), 'touchdownHeavy');
  assertCleanBuffer(buildCargoTouchdownBuffer(mockCtx, { heavy: false }), 'touchdownMed');
  assertCleanBuffer(buildSlingUnhookBuffer(mockCtx), 'slingUnhookV3');
  assertCleanBuffer(buildHeliRampDeployBuffer(mockCtx), 'rampDeployV3');
  const tHover = buildTiltrotorActuatorBuffer(mockCtx, { toHover: true });
  const tCruise = buildTiltrotorActuatorBuffer(mockCtx, { toHover: false });
  assert.equal(tHover.duration, 1.85);
  assert.equal(tCruise.duration, 1.85);
  assertCleanBuffer(tHover, 'tiltHoverV3');
  assertCleanBuffer(tCruise, 'tiltCruiseV3');

  for (const [tier, cfg] of Object.entries(AIRLIFT_DOWNWASH_PROFILES)) {
    const dwBuf = buildRotorDownwashLoopBuffer(mockCtx, cfg);
    assert.equal(dwBuf.duration, 3.0);
    assertCleanBuffer(dwBuf, `downwash_${tier}`);
  }

  // 模拟弱峰值弹壳噪声经 deriveShapedAudioSlice 提亮归一化至 ~0.56
  const rawShell = createMockAudioBuffer(2, 48000, 48000);
  for (let c = 0; c < 2; c += 1) {
    const ch = rawShell.getChannelData(c);
    for (let i = 0; i < ch.length; i += 1) {
      ch[i] = Math.sin((2 * Math.PI * 3200 * i) / 48000) * Math.exp(-i / 1800) * 0.04;
    }
  }
  const map = new Map();
  registerAirliftDerivedSlices(mockCtx, 'SFX_BulletShell_Drop', rawShell, map);
  const pinSlice = map.get('SFX_BulletShell_Drop_PinLayer');
  assert.ok(pinSlice, '应注册 SFX_BulletShell_Drop_PinLayer');
  const pinStats = assertCleanBuffer(pinSlice, 'PinLayer');
  assert.ok(pinStats.peak >= 0.45 && pinStats.peak <= 0.62, `PinLayer 应自适应提亮，实际 peak=${pinStats.peak}`);
  assert.equal(deriveShapedAudioSlice(null, rawShell), null);

  // 4. AirEventAudioEngine 零运行期滤波器约束 + 事件调度闭环
  const fakeListener = {
    context: mockCtx,
    gain: { gain: createMockAudioParam(1), connect() {}, disconnect() {} },
    getInput: () => ({ connect() {}, disconnect() {} }),
    removeFromParent() {},
  };
  const spatialMock = new VehicleSpatialAudioController({ maxVoices: 8 });
  spatialMock.enabled = true;
  spatialMock.paused = false;
  spatialMock.disposed = false;
  spatialMock.listener = fakeListener;
  spatialMock.mix = {
    mixInput: { connect() {}, disconnect() {} },
    engineDuckBus: { gain: createMockAudioParam(1), connect() {}, disconnect() {} },
  };
  spatialMock.battlefieldBus = {
    near: { input: {}, panInputs: Array(5).fill({}) },
    mid: { input: {}, panInputs: Array(5).fill({}) },
    far: { input: {}, panInputs: Array(5).fill({}) },
    subPunchInput: {},
    reverbIrBuf: null,
  };

  const airAudio = new AirEventAudioEngine(spatialMock);
  airAudio.step({ x: 0, y: 120, z: 0 }, 240, 0.016, { groundCenter: { x: 0, y: 0, z: 0 } });

  // 预填全部主音轨到 buffers 并派生切片
  const fillNoiseTrack = (k, lenSec = 2.0) => {
    const b = createMockAudioBuffer(1, Math.round(48000 * lenSec), 48000);
    const ch = b.getChannelData(0);
    for (let i = 0; i < ch.length; i += 1) {
      ch[i] = Math.sin(i * 0.25) * 0.3 + Math.cos(i * 0.71) * 0.2;
    }
    airAudio._processDecodedTrack(mockCtx, k, b);
  };
  ['BA_DropBomb', 'BA_Chaff_Trap', 'Turret_Impact_Light', 'SFX_BulletShell_Drop', 'BA_TurnHydraulic_Mechanic', 'SFX_Afterburner', 'US_C17_Turbine_NPC_TakeOff'].forEach(k => fillNoiseTrack(k, 3.4));

  const dropPos = { x: 40, y: 2, z: 20 };
  const filtersBefore = mockCtx.nodeCounts.biquadFilter;

  assert.ok(airAudio.triggerCargoTouchdown(dropPos, { tier: 'ch53' }, { dropId: 'd1', cargoClass: 'heavy' }));
  assert.ok(airAudio.triggerSlingUnhook(dropPos, { tier: 'ch47' }, { hookIndex: 0, hookCount: 1, dualHook: true }));
  assert.ok(airAudio.triggerHeliRampDeploy(dropPos, { slug: 'US_MH47', deliveryMode: 'specops_ramp' }, {}));
  assert.ok(airAudio.triggerTiltrotorConvert(dropPos, { slug: 'US_MV-22_b' }, { direction: 'to_hover' }));
  assert.ok(airAudio.triggerTiltrotorConvert(dropPos, { slug: 'US_MV-22_b' }, { direction: 'to_cruise' }));
  assert.ok(airAudio.triggerAirdropClimb(dropPos, { tier: 'c17', modelSlug: 'US_C17_GLOBEMASTER' }, { flightId: 'fl_c17' }));

  const filtersAfter = mockCtx.nodeCounts.biquadFilter;
  assert.equal(filtersAfter - filtersBefore, 0, '方案 A 运行期触发瞬态事件严禁新建 BiquadFilterNode');
  assert.equal(airAudio.nodeAllocationStats.lastEventNodes.biquadFilters, 0);
  assert.equal(airAudio.airdropAudioStats.scheme, 'A_real_mech_v3');
  assert.equal(airAudio.airdropAudioStats.cargoTouchdownCount, 1);
  assert.equal(airAudio.airdropAudioStats.slingUnhookCount, 1);
  assert.equal(airAudio.airdropAudioStats.heliRampDeployCount, 1);
  assert.equal(airAudio.airdropAudioStats.tiltrotorConvertCount, 2);
  assert.equal(airAudio.airdropAudioStats.airdropClimbCount, 1);

  // 检查 V-22 双向倾转是否分别绑定了 toHover 与 toCruise 缓冲（不再复用同一 0.23s 截断）
  const tiltStarts = mockCtx.startedEvents.filter(e => Math.abs(e.bufDur - 1.85) < 0.01);
  assert.ok(tiltStarts.length >= 2, `V-22 双向倾转应完整播放 1.85s 缓冲，实际=${tiltStarts.length}`);
  assert.notEqual(tiltStarts[0].rate, undefined);

  // 检查差分下洗环路按机型切换 buffer
  airAudio._updateRotorDownwashVoice(mockCtx, spatialMock.mix.mixInput, true, [{ slug: 'US_CH53K', tier: 'ch53', intensity: 0.9, worldPos: dropPos }]);
  const dwCh53Buf = airAudio._rotorDownwashVoice?.buf;
  airAudio._updateRotorDownwashVoice(mockCtx, spatialMock.mix.mixInput, true, [{ slug: 'US_MV-22_b', tier: 'v22', intensity: 0.9, worldPos: dropPos }]);
  const dwV22Buf = airAudio._rotorDownwashVoice?.buf;
  assert.ok(dwCh53Buf && dwV22Buf && dwCh53Buf !== dwV22Buf, 'CH-53 与 V-22 下洗应切换不同叶片频带缓冲');

  // 5. TransportAirdropController 无头推进校验 cargo_touchdown / sling_unhook / tiltrotor_convert / airdrop_egress_climb 事件发射
  const eventsLog = [];
  const ctrl = new TransportAirdropController({
    getHeightAt: () => 2.0,
    onAirdropEvent: (evtType, spec, pos, meta) => eventsLog.push({ evtType, meta }),
  });
  ctrl.scheduleAirdrop({ unitId: 'u_ch53', slug: 'US_M1A2', deployCategory: 'armor', preferredTier: 'ch53', targetPos: { x: 0, y: 2, z: 0 } });
  ctrl.scheduleAirdrop({ unitId: 'u_v22', slug: 'US_LAV25', deployCategory: 'recon', preferredTier: 'v22', targetPos: { x: 180, y: 2, z: 0 } });
  ctrl.scheduleAirdrop({ unitId: 'u_c17', slug: 'US_M1A2', deployCategory: 'armor', preferredTier: 'c17', targetPos: { x: -120, y: 2, z: 0 } });
  for (let i = 0; i < 1600; i += 1) {
    ctrl.update(0.1, i * 0.1);
  }
  const hasCargoTouch = eventsLog.some(e => e.evtType === 'cargo_touchdown');
  const hasSlingUnhook = eventsLog.some(e => e.evtType === 'sling_unhook' && Number.isFinite(e.meta?.hookIndex));
  const hasTiltHover = eventsLog.some(e => e.evtType === 'tiltrotor_convert' && e.meta?.direction === 'to_hover');
  const hasTiltCruise = eventsLog.some(e => e.evtType === 'tiltrotor_convert' && e.meta?.direction === 'to_cruise');
  const hasClimb = eventsLog.some(e => e.evtType === 'airdrop_egress_climb');
  assert.ok(hasCargoTouch, `slack 扬尘瞬间应触发 cargo_touchdown 事件 (events=${eventsLog.map(e => e.evtType).join(',')})`);
  assert.ok(hasSlingUnhook, '脱钩事件应携带 hookIndex 等元数据');
  assert.ok(hasTiltHover && hasTiltCruise, 'V-22 进离场应发射 bidirectional tiltrotor_convert');
  assert.ok(hasClimb, 'C-17 抛伞离场应发射 airdrop_egress_climb');

  console.log('方案 A 空运与脱钩声学规则验证全部通过：5/5 项。');
}

run();
