import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import {
  AIRBASE_BOUNDS,
  DEFAULT_HORDE_CONFIG,
  HORDE_CLIPS,
  HORDE_ENTITY_FLAGS,
  HORDE_STATES,
  createHordeClusterBuffer,
  createHordeState,
} from '../../src/程序化地图/尸群/尸群契约.mjs';
import { createHordeEngine } from '../../src/程序化地图/尸群/流场与行为引擎.mjs';
import {
  HORDE_AUDIBLE_MAX_M,
  HORDE_AUDIO_VERSION,
  HORDE_FOG_AUDIBLE_MAX_M,
  HORDE_FOG_EVENT_MAX_M,
  HORDE_FOG_PAN_MAX,
  HORDE_SOUNDSCAPE_MODE,
  MAX_CLUSTER_AMBIENCE_VOICES,
  MAX_FOG_AMBIENCE_VOICES,
  MAX_HORDE_EVENT_VOICES,
  MAX_VISIBLE_BED_VOICES,
  HordeSpatialAudioEngine,
  computeFogObfuscatedAudioHint,
  computeInstanceAnimProfile,
  createHordeAcousticPlanScratch,
  evaluateHordeTransientEvent,
  planHordeAcousticVoices,
  resolveClipCrossfadeSec,
} from '../../src/程序化地图/尸群/尸群空间声学.mjs';

function makeFogGrid(width = 64, height = 64, visibleFn = () => false) {
  const rgba = new Uint8Array(width * height * 4);
  const b = AIRBASE_BOUNDS;
  const spanX = b.maxX - b.minX;
  const spanZ = b.maxZ - b.minZ;
  for (let z = 0; z < height; z++) {
    const wz = b.minZ + (z / (height - 1)) * spanZ;
    for (let x = 0; x < width; x++) {
      const wx = b.minX + (x / (width - 1)) * spanX;
      const vis = visibleFn(wx, wz);
      const off = (z * width + x) * 4;
      rgba[off] = vis ? 255 : 0;
      rgba[off + 1] = vis ? 255 : 0;
      rgba[off + 2] = vis ? 255 : 0;
      rgba[off + 3] = 255;
    }
  }
  return {
    width,
    height,
    bounds: b,
    enabled: true,
    gridVersion: 1,
    updatedAtSec: 1,
    currRGBA: rgba,
  };
}

function makeFakeWebAudioSpatial({ enabled = true, volume = 0.5, paused = false } = {}) {
  const createdNodes = [];
  const makeParam = (init = 0) => ({
    value: init,
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; },
    exponentialRampToValueAtTime(v) { this.value = v; },
    setTargetAtTime(v) { this.value = v; },
    cancelScheduledValues() {},
  });
  const makeNode = (type) => {
    const node = {
      type,
      connected: 0,
      disconnected: false,
      stopped: false,
      started: false,
      onended: null,
      loop: false,
      buffer: null,
      gain: makeParam(1),
      frequency: makeParam(4000),
      Q: makeParam(0.707),
      pan: makeParam(0),
      playbackRate: makeParam(1),
      connect() { this.connected++; },
      disconnect() { this.disconnected = true; },
      start() { this.started = true; },
      stop() { this.stopped = true; },
    };
    createdNodes.push(node);
    return node;
  };
  const fakeCtx = {
    state: 'running',
    currentTime: 10.0,
    sampleRate: 48000,
    createBufferSource: () => makeNode('BufferSource'),
    createGain: () => makeNode('Gain'),
    createBiquadFilter: () => makeNode('BiquadFilter'),
    createStereoPanner: () => makeNode('StereoPanner'),
    createBuffer: (chs, len, sr) => {
      const data = Array.from({ length: chs }, () => new Float32Array(len));
      return {
        numberOfChannels: chs,
        length: len,
        sampleRate: sr,
        duration: len / sr,
        getChannelData: (c) => data[c],
      };
    },
    decodeAudioData: async () => {
      const len = 48000;
      const arr = new Float32Array(len);
      for (let i = 0; i < len; i++) arr[i] = Math.sin(i * 0.05) * 0.25;
      return {
        numberOfChannels: 1,
        length: len,
        sampleRate: 48000,
        duration: 1.0,
        getChannelData: () => arr,
      };
    },
  };
  const makeBucket = () => ({
    input: makeNode('BusInput'),
    panInputs: Array.from({ length: 5 }, () => makeNode('PanLane')),
  });
  const bus = {
    near: makeBucket(),
    mid: makeBucket(),
    far: makeBucket(),
    hordeDryInput: makeNode('BusInput'),
  };
  const spatial = {
    enabled,
    volume,
    paused,
    disposed: false,
    spanGain: 1.0,
    rms: 0.12,
    peak: 0.34,
    maxObservedPeak: 0.42,
    listener: { context: fakeCtx },
    battlefieldBus: bus,
    listenerPos: { x: 0, y: 110, z: 0 },
    cameraRight: { x: 1, y: 0, z: 0 },
    sampleAnalyserPeak() { return this.peak; },
    getBattlefieldAcousticFrame(out) {
      out.enabled = Boolean(this.enabled);
      out.paused = Boolean(this.paused);
      out.volume = this.volume;
      out.spanGain = this.spanGain;
      out.context = this.listener?.context || null;
      out.bus = this.battlefieldBus;
      out.ready = Boolean(!this.disposed && this.enabled && !this.paused && out.context && out.bus && out.context.state === 'running');
      out.listenerPos.x = this.listenerPos.x;
      out.listenerPos.y = this.listenerPos.y;
      out.listenerPos.z = this.listenerPos.z;
      out.cameraRight.x = this.cameraRight.x;
      out.cameraRight.y = this.cameraRight.y;
      out.cameraRight.z = this.cameraRight.z;
      return out;
    },
  };
  return { spatial, fakeCtx, createdNodes };
}

test('1. 实例错相档案分布均匀、边界受控、确定性且复用缓冲零分配', () => {
  const speeds = new Set();
  const atkDelays = new Set();
  const deathDelays = new Set();
  const farFreqs = new Set();
  const scratch = { speedScale: 0, attackDelaySec: 0, deathDelaySec: 0, farFreqScale: 0, phaseJitter: 0 };

  for (let id = 1; id <= 500; id++) {
    const ret = computeInstanceAnimProfile(id, id % 14, scratch);
    assert.equal(ret, scratch);
    assert.ok(ret.speedScale >= 0.90 && ret.speedScale <= 1.12);
    assert.ok(ret.attackDelaySec >= 0 && ret.attackDelaySec <= 0.18 + 1e-9);
    assert.ok(ret.deathDelaySec >= 0 && ret.deathDelaySec <= 0.14 + 1e-9);
    assert.ok(ret.farFreqScale >= 0.86 && ret.farFreqScale <= 1.14 + 1e-9);
    speeds.add(Math.round(ret.speedScale * 100));
    atkDelays.add(Math.round(ret.attackDelaySec * 100));
    deathDelays.add(Math.round(ret.deathDelaySec * 100));
    farFreqs.add(Math.round(ret.farFreqScale * 100));
  }
  assert.ok(speeds.size >= 18, `speedScale 分桶应足够分散，当前 ${speeds.size}`);
  assert.ok(atkDelays.size >= 14, `attackDelaySec 分桶应足够分散，当前 ${atkDelays.size}`);
  assert.ok(deathDelays.size >= 10, `deathDelaySec 分桶应足够分散，当前 ${deathDelays.size}`);
  assert.ok(farFreqs.size >= 18, `farFreqScale 分桶应足够分散，当前 ${farFreqs.size}`);

  const a = computeInstanceAnimProfile(42, 3);
  const b = computeInstanceAnimProfile(42, 3);
  assert.deepEqual(a, b);
});

test('2. 跨剪辑平滑过渡表按语义分档且禁止死尸复用倒放起身', () => {
  assert.equal(resolveClipCrossfadeSec(HORDE_CLIPS.IDLE, HORDE_CLIPS.IDLE), 0);
  assert.equal(resolveClipCrossfadeSec(HORDE_CLIPS.IDLE, HORDE_CLIPS.MOVE), 0.22);
  assert.equal(resolveClipCrossfadeSec(HORDE_CLIPS.MOVE, HORDE_CLIPS.IDLE), 0.22);
  assert.equal(resolveClipCrossfadeSec(HORDE_CLIPS.MOVE, HORDE_CLIPS.ATTACK), 0.14);
  assert.equal(resolveClipCrossfadeSec(HORDE_CLIPS.ATTACK, HORDE_CLIPS.MOVE), 0.14);
  assert.equal(resolveClipCrossfadeSec(HORDE_CLIPS.MOVE, HORDE_CLIPS.DEATH), 0.10);
  assert.equal(resolveClipCrossfadeSec(HORDE_CLIPS.ATTACK, HORDE_CLIPS.DEATH), 0.10);
  assert.equal(resolveClipCrossfadeSec(HORDE_CLIPS.DEATH, HORDE_CLIPS.IDLE), 0);
  assert.equal(resolveClipCrossfadeSec(HORDE_CLIPS.DEATH, HORDE_CLIPS.MOVE), 0);
});

test('3. 64 满载可见团簇收敛为 1 路统一克制底床（dryRoute直通），叠加迷雾槽仍守恒 <= 4 路', () => {
  const clusters = createHordeClusterBuffer(64);
  clusters.clusterCount = 64;
  for (let i = 0; i < 64; i++) {
    clusters.id[i] = i;
    clusters.centerX[i] = ((i % 8) - 3.5) * 40;
    clusters.centerZ[i] = (Math.floor(i / 8) - 3.5) * 40;
    clusters.aliveCount[i] = 16;
    clusters.flags[i] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
  }
  const scratch = createHordeAcousticPlanScratch(64);
  const plan64 = planHordeAcousticVoices({
    clusters,
    listenerPos: { x: 0, y: 100, z: 0 },
    cameraRight: { x: 1, y: 0, z: 0 },
    fogRevealOverride: true,
    timeSec: 1.0,
    spanGain: 1.0,
  }, scratch);
  assert.equal(plan64.activeCount, MAX_VISIBLE_BED_VOICES);
  assert.equal(plan64.visibleVoiceCount, 1);
  assert.equal(plan64.fogObfuscatedVoiceCount, 0);
  assert.equal(plan64.voices[0].trackKey, 'swarm_loop');
  assert.equal(plan64.voices[0].dryRoute, true);
  assert.ok(plan64.voices[0].gain <= 0.26, `统一可见底床增益应克制封顶 <= 0.26，实测 ${plan64.voices[0].gain}`);

  // 可见 1 路 + 迷雾 2 路叠加时，单路底床应严格按 1/sqrt(3) 并发压低且不超 MAX_CLUSTER_AMBIENCE_VOICES
  const fog = makeFogGrid(64, 64, (wx, wz) => Math.hypot(wx, wz) < 120);
  const c1 = createHordeClusterBuffer(2);
  c1.clusterCount = 1;
  c1.id[0] = 1; c1.centerX[0] = 50; c1.centerZ[0] = 0; c1.aliveCount[0] = 24; c1.flags[0] = HORDE_ENTITY_FLAGS.ALIVE;
  const p1 = planHordeAcousticVoices({ clusters: c1, listenerPos: { x: 0, y: 80, z: 0 }, fogSnapshot: fog, fogRevealOverride: false });

  const mix = createHordeClusterBuffer(4);
  mix.clusterCount = 3;
  mix.id[0] = 1; mix.centerX[0] = 50; mix.centerZ[0] = 0; mix.aliveCount[0] = 24; mix.flags[0] = HORDE_ENTITY_FLAGS.ALIVE;
  mix.id[1] = 2; mix.centerX[1] = 260; mix.centerZ[1] = 0; mix.aliveCount[1] = 24; mix.flags[1] = HORDE_ENTITY_FLAGS.ALIVE;
  mix.id[2] = 3; mix.centerX[2] = -260; mix.centerZ[2] = 0; mix.aliveCount[2] = 24; mix.flags[2] = HORDE_ENTITY_FLAGS.ALIVE;
  const pMix = planHordeAcousticVoices({ clusters: mix, listenerPos: { x: 0, y: 80, z: 0 }, fogSnapshot: fog, fogRevealOverride: false });
  assert.equal(pMix.visibleVoiceCount, 1);
  assert.equal(pMix.fogObfuscatedVoiceCount, MAX_FOG_AMBIENCE_VOICES);
  assert.ok(pMix.activeCount <= MAX_CLUSTER_AMBIENCE_VOICES);
  assert.ok(pMix.voices[0].gain < p1.voices[0].gain * 0.62, `3 路并发单路应按 1/sqrt(3) 压低: ${pMix.voices[0].gain} vs ${p1.voices[0].gain}`);
});

test('4. 视野内规模呈对数缩放，行为平滑调制滤波/速率且无巨型怪音轨，旋转相机声像精确翻转', () => {
  const makeSingle = (alive, behavior, clip, roleIdx, x, z) => {
    const state = createHordeState(DEFAULT_HORDE_CONFIG);
    state.count = alive;
    for (let i = 0; i < alive; i++) {
      state.flags[i] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
      state.clusterId[i] = 7;
      state.state[i] = behavior;
      state.clipCode[i] = clip;
      state.roleIdx[i] = roleIdx;
    }
    const clusters = createHordeClusterBuffer(8);
    clusters.clusterCount = 1;
    clusters.id[0] = 7;
    clusters.centerX[0] = x;
    clusters.centerZ[0] = z;
    clusters.aliveCount[0] = alive;
    clusters.dominantRoleIdx[0] = roleIdx;
    clusters.flags[0] = HORDE_ENTITY_FLAGS.ALIVE | (behavior === HORDE_STATES.CHASE ? HORDE_ENTITY_FLAGS.AGGRO : 0);
    return { state, clusters };
  };

  const s1 = makeSingle(2, HORDE_STATES.ROAM, HORDE_CLIPS.MOVE, 0, 140, 0);
  const s2 = makeSingle(12, HORDE_STATES.ROAM, HORDE_CLIPS.MOVE, 0, 140, 0);
  const s3 = makeSingle(60, HORDE_STATES.ROAM, HORDE_CLIPS.MOVE, 0, 140, 0);
  const g1 = planHordeAcousticVoices({ ...s1, listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true }).voices[0].gain;
  const g2 = planHordeAcousticVoices({ ...s2, listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true }).voices[0].gain;
  const g3 = planHordeAcousticVoices({ ...s3, listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true }).voices[0].gain;
  assert.ok(g1 < g2 && g2 < g3, `规模增益应对数递增: ${g1} < ${g2} < ${g3}`);
  assert.ok(g3 / g1 < 4.0, '应为对数缩放而非线性 30× 放大');

  const roam = makeSingle(10, HORDE_STATES.ROAM, HORDE_CLIPS.MOVE, 0, 150, 0);
  const restIdle = makeSingle(10, HORDE_STATES.ROAM, HORDE_CLIPS.IDLE, 0, 150, 0);
  const chase = makeSingle(10, HORDE_STATES.CHASE, HORDE_CLIPS.MOVE, 4, 150, 0);
  const legacyHeavy = makeSingle(10, HORDE_STATES.ROAM, HORDE_CLIPS.MOVE, 13, 150, 0);
  const atk = makeSingle(20, HORDE_STATES.CHASE, HORDE_CLIPS.ATTACK, 0, 150, 0);
  const pRest = planHordeAcousticVoices({ ...restIdle, listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true });
  const vRest = pRest.voices[0];
  const vRoam = planHordeAcousticVoices({ ...roam, listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true }).voices[0];
  const vChase = planHordeAcousticVoices({ ...chase, listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true }).voices[0];
  const vHeavy = planHordeAcousticVoices({ ...legacyHeavy, listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true }).voices[0];
  const vAtk = planHordeAcousticVoices({ ...atk, listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true }).voices[0];

  assert.equal(pRest.visibleRestingOnly, true);
  assert.ok(vRest.gain < vChase.gain * 0.45, `全员静止待机应显著压低底床形成静动反差: ${vRest.gain} vs ${vChase.gain}`);
  assert.equal(vChase.trackKey, 'swarm_loop');
  assert.equal(vHeavy.trackKey, 'swarm_loop', '已淘汰巨型怪重型声判定，严禁回退 crusher_loop');
  assert.equal(vAtk.behaviorKind, 'attack');
  assert.ok(vRoam.lpfHz < vChase.lpfHz && vChase.lpfHz < vAtk.lpfHz, `行为应逐级提亮滤波而非硬切音轨: ${vRoam.lpfHz} < ${vChase.lpfHz} < ${vAtk.lpfHz}`);

  // 旋转相机 180° 后声像正负精确翻转
  const panNorth = planHordeAcousticVoices({ ...chase, listenerPos: { x: 0, y: 80, z: 0 }, cameraRight: { x: 1, y: 0, z: 0 }, fogRevealOverride: true }).voices[0].pan;
  const panSouth = planHordeAcousticVoices({ ...chase, listenerPos: { x: 0, y: 80, z: 0 }, cameraRight: { x: -1, y: 0, z: 0 }, fogRevealOverride: true }).voices[0].pan;
  assert.ok(panNorth > 0.25 && panSouth < -0.25, `声像应随相机右向量翻转: ${panNorth} / ${panSouth}`);
});

test('5. 迷雾内群声严格脱敏：模糊粗扇区、收窄声像、强制 far 桶、2 档人数脱敏且绝不泄露坐标', () => {
  const fog = makeFogGrid(64, 64, (wx, wz) => Math.hypot(wx, wz) < 120);
  const clusters = createHordeClusterBuffer(4);
  clusters.clusterCount = 3;
  // 0: 雾内 280m、8 只 (low)
  clusters.id[0] = 10; clusters.centerX[0] = 280; clusters.centerZ[0] = 0; clusters.aliveCount[0] = 8; clusters.flags[0] = HORDE_ENTITY_FLAGS.ALIVE;
  // 1: 雾内 280m、19 只 (同样是 low，验证不泄露准确人数)
  clusters.id[1] = 10; clusters.centerX[1] = 280; clusters.centerZ[1] = 0; clusters.aliveCount[1] = 19; clusters.flags[1] = HORDE_ENTITY_FLAGS.ALIVE;
  // 2: 雾内 600m（超出 520m 模糊听觉上限，必须静默）
  clusters.id[2] = 12; clusters.centerX[2] = HORDE_FOG_AUDIBLE_MAX_M + 80; clusters.centerZ[2] = 0; clusters.aliveCount[2] = 80; clusters.flags[2] = HORDE_ENTITY_FLAGS.ALIVE;

  const h8 = computeFogObfuscatedAudioHint(10, 280, 0, { x: 0, y: 100, z: 0 }, { x: 1, y: 0, z: 0 }, 3.0, 8);
  const h19 = computeFogObfuscatedAudioHint(10, 280, 0, { x: 0, y: 100, z: 0 }, { x: 1, y: 0, z: 0 }, 3.0, 19);
  const h45 = computeFogObfuscatedAudioHint(10, 280, 0, { x: 0, y: 100, z: 0 }, { x: 1, y: 0, z: 0 }, 3.0, 45);
  const h90 = computeFogObfuscatedAudioHint(10, 280, 0, { x: 0, y: 100, z: 0 }, { x: 1, y: 0, z: 0 }, 3.0, 90);
  assert.equal(h8.audible, true);
  assert.equal(h8.bucket, 'far');
  assert.ok(Math.abs(h8.pan) <= HORDE_FOG_PAN_MAX + 1e-6);
  assert.equal(h8.sizeTier, 'low');
  assert.equal(h19.sizeTier, 'low');
  assert.equal(h8.gain, h19.gain, '迷雾内 8 只与 19 只应归入同一模糊档，不泄露准确数量');
  assert.equal(h45.sizeTier, 'medium');
  assert.equal(h90.sizeTier, 'medium');
  assert.equal(h45.gain, h90.gain, '迷雾内 45 只与 90 只应归入同一模糊档，不泄露准确数量');
  assert.equal('x' in h8 || 'z' in h8 || 'cx' in h8 || 'aliveCount' in h8, false);

  const plan = planHordeAcousticVoices({
    clusters,
    listenerPos: { x: 0, y: 100, z: 0 },
    cameraRight: { x: 1, y: 0, z: 0 },
    fogSnapshot: fog,
    fogRevealOverride: false,
    timeSec: 3.0,
    spanGain: 1.0,
  });
  assert.equal(plan.visibleVoiceCount, 0);
  assert.equal(plan.fogObfuscatedVoiceCount, 2); // 超 520m 的 cluster 12 已被滤除
  for (let i = 0; i < plan.activeCount; i++) {
    const v = plan.voices[i];
    assert.equal(v.fogObfuscated, true);
    assert.equal(v.bucket, 'far');
    assert.equal(v.behaviorKind, 'fog_murmur');
    assert.ok(Math.abs(v.pan) <= HORDE_FOG_PAN_MAX + 1e-6);
    assert.ok(v.coarseSector >= 0 && v.coarseSector < 6);
  }
});

test('6. 已播迷雾团簇享有 1.18× 滞回加权防止等距边界乒乓切换', () => {
  const fog = makeFogGrid(64, 64, () => false);
  const clusters = createHordeClusterBuffer(5);
  clusters.clusterCount = 5;
  for (let i = 0; i < 5; i++) {
    clusters.id[i] = 100 + i;
    clusters.centerX[i] = 240 + i * 2; // 极微小的距离差
    clusters.centerZ[i] = 0;
    clusters.aliveCount[i] = 15;
    clusters.flags[i] = HORDE_ENTITY_FLAGS.ALIVE;
  }
  const prev = new Set([104, 103]);
  const plan = planHordeAcousticVoices({
    clusters,
    listenerPos: { x: 0, y: 80, z: 0 },
    fogSnapshot: fog,
    fogRevealOverride: false,
    prevActiveIds: prev,
  });
  const picked = new Set(plan.voices.slice(0, plan.activeCount).map(v => v.clusterId));
  assert.equal(plan.fogObfuscatedVoiceCount, MAX_FOG_AMBIENCE_VOICES);
  assert.equal(picked.has(104), true, '已在播的迷雾团簇 104 应凭滞回保住槽位不乒乓切走');
});

test('7. 瞬态群事件防抖、4 路硬上限、集群合并对数封顶与迷雾外裁剪', () => {
  const throttle = { attack: -Infinity, melee: -Infinity, death: -Infinity };
  const fog = makeFogGrid(64, 64, (wx, wz) => Math.hypot(wx, wz) < 120);

  // 同帧航弹连续击杀 60 次事件 -> 第 1 次合并放行，其余防抖节流
  const e1 = evaluateHordeTransientEvent({
    kind: 'death', x: 50, z: 0, count: 60, nowSec: 5.0,
    listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true, activeEventVoices: 0,
  }, throttle);
  assert.equal(e1.allowed, true);
  assert.ok(e1.gain <= 0.52);

  const e2 = evaluateHordeTransientEvent({
    kind: 'death', x: 52, z: 0, count: 10, nowSec: 5.05,
    listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true, activeEventVoices: 1,
  }, throttle);
  assert.equal(e2.allowed, false);
  assert.equal(e2.reason, 'throttled');

  // 并发硬上限 4 路拦截
  const eCap = evaluateHordeTransientEvent({
    kind: 'melee', x: 30, z: 0, count: 1, nowSec: 6.0,
    listenerPos: { x: 0, y: 80, z: 0 }, fogRevealOverride: true, activeEventVoices: MAX_HORDE_EVENT_VOICES,
  }, throttle);
  assert.equal(eCap.allowed, false);
  assert.equal(eCap.reason, 'voice_cap');

  // 迷雾外超过 HORDE_FOG_EVENT_MAX_M 被裁剪，迷雾内近距强制 far 桶脱敏
  const eFogFar = evaluateHordeTransientEvent({
    kind: 'death', x: HORDE_FOG_EVENT_MAX_M + 40, z: 0, count: 10, nowSec: 7.0,
    listenerPos: { x: 0, y: 80, z: 0 }, fogSnapshot: fog, fogRevealOverride: false, activeEventVoices: 0,
  }, throttle);
  assert.equal(eFogFar.allowed, false);
  assert.equal(eFogFar.reason, 'fog_occluded');

  const eFogNear = evaluateHordeTransientEvent({
    kind: 'melee', x: 260, z: 0, count: 4, nowSec: 7.5,
    listenerPos: { x: 0, y: 80, z: 0 }, fogSnapshot: fog, fogRevealOverride: false, activeEventVoices: 0,
  }, throttle);
  assert.equal(eFogNear.allowed, true);
  assert.equal(eFogNear.fogObfuscated, true);
  assert.equal(eFogNear.bucket, 'far');
  assert.ok(Math.abs(eFogNear.pan) <= HORDE_FOG_PAN_MAX + 1e-6);
});

test('8. 玩家音量/静音设置与底层流场引怪规则彻底解耦，且虚拟 WebAudio 生命周期零泄漏', async () => {
  const { spatial, createdNodes } = makeFakeWebAudioSpatial({ enabled: true, volume: 0.6 });
  const manifestFetch = async (url) => {
    if (url.includes('manifest')) {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          available: true,
          tracks: {
            swarm_loop: { url: '/horde-audio/swarm_loop', loop: true },
            walker_move: { url: '/horde-audio/walker_move', loop: true },
            runner_chase: { url: '/horde-audio/runner_chase', loop: true },
            crusher_loop: { url: '/horde-audio/crusher_loop', loop: true },
            attack_roar: { url: '/horde-audio/attack_roar', loop: false },
            swarm_attack: { url: '/horde-audio/swarm_attack', loop: false },
            melee_hit: { url: '/horde-audio/melee_hit', loop: false },
            death_fall: { url: '/horde-audio/death_fall', loop: false },
          },
        }),
      };
    }
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(64) };
  };

  const hordeAudio = new HordeSpatialAudioEngine({ spatialAudio: spatial, fetchImpl: manifestFetch });
  const hordeEngine = createHordeEngine({
    config: DEFAULT_HORDE_CONFIG,
    environment: {
      sampleSupport: (_x, _z, _refY, out) => {
        if (out) {
          out.supported = true;
          out.y = 0;
          out.role = 1;
          out.normalY = 1;
          out.isWater = false;
          return true;
        }
        return { supported: true, y: 0, role: 1, normalY: 1, isWater: false };
      },
    },
  });
  hordeEngine.initPreset({ preset: 'airbase_default', count: 120, focusCenter: { x: 60, z: 0, radiusM: 35 } });
  hordeEngine.step(0.1, 0.1);
  const soa = hordeEngine.getState();
  const clusters = hordeEngine.getClusters();

  // 第 1 次步进触发懒拉清单，微任务解码后第 2、3 次起播
  hordeAudio.step({ state: soa, clusters, fogRevealOverride: true, nowSec: 1.0, active: true });
  await new Promise(r => setTimeout(r, 20));
  hordeAudio.step({ state: soa, clusters, fogRevealOverride: true, nowSec: 1.2, active: true });
  await new Promise(r => setTimeout(r, 20));
  hordeAudio.step({ state: soa, clusters, fogRevealOverride: true, nowSec: 1.4, active: true });

  const statsOn = hordeAudio.getDebugStats();
  assert.equal(statsOn.version, HORDE_AUDIO_VERSION);
  assert.equal(statsOn.soundscapeMode, HORDE_SOUNDSCAPE_MODE);
  assert.equal(statsOn.manifestStatus, 'ready');
  assert.equal(statsOn.visibleVoiceCount, 1);
  assert.equal(statsOn.dryRouteActive, true);
  assert.ok(statsOn.activeAmbienceVoices >= 1 && statsOn.activeAmbienceVoices <= MAX_CLUSTER_AMBIENCE_VOICES);

  // 触发 2 次瞬态事件（manifest 就绪已预热 death_fall 与 melee_hit，首击即响）
  assert.equal(hordeAudio.notifyCombatBurst({ kind: 'death', x: 60, z: 0, count: 12, nowSec: 1.5, fogRevealOverride: true }), true);
  assert.equal(hordeAudio.notifyCombatBurst({ kind: 'melee', x: 60, z: 0, count: 2, nowSec: 1.5, fogRevealOverride: true }), true);
  assert.ok(hordeAudio.getDebugStats().eventsPlayed >= 2);

  // 玩家彻底关闭系统音效 -> 音频层立即压零，但底层流场声源引怪必须依然生效！
  spatial.enabled = false;
  spatial.volume = 0;
  hordeAudio.step({ state: soa, clusters, fogRevealOverride: true, nowSec: 1.8, active: true });
  assert.equal(hordeAudio.getDebugStats().audioEnabled, false);
  assert.equal(hordeAudio.getDebugStats().activeAmbienceVoices, 0);

  assert.equal(
    hordeEngine.emitSound({ id: 9001, kind: 'explosion', x: 0, z: 0, radiusM: 320, weight: 1.0, durationSec: 8 }),
    true,
  );
  for (let s = 0; s < 20; s++) hordeEngine.stepFixed(1 / 30);
  let attracted = 0;
  for (let i = 0; i < soa.count; i++) {
    if ((soa.flags[i] & HORDE_ENTITY_FLAGS.ALIVE) && (soa.state[i] === HORDE_STATES.INVESTIGATE_SOUND || soa.state[i] === HORDE_STATES.CHASE)) {
      attracted++;
    }
  }
  assert.ok(attracted > 0, `系统静音时开火/爆炸仍必须正常引怪，当前 attracted=${attracted}`);

  // 释放后全部节点断开，零泄漏
  hordeAudio.dispose();
  const statsDisposed = hordeAudio.getDebugStats();
  assert.equal(statsDisposed.disposed, true);
  assert.equal(statsDisposed.liveNodeCount, 0);
  const voiceNodes = createdNodes.filter(n => n.type !== 'BusInput' && n.type !== 'PanLane');
  assert.ok(voiceNodes.length > 0 && voiceNodes.every(n => n.disconnected === true));
  hordeEngine.dispose();
});

test('9. 1000 只 64 团簇 500 轮声学规划热态 P95 < 0.25 ms（零堆分配）', () => {
  const state = createHordeState(DEFAULT_HORDE_CONFIG);
  state.count = 1000;
  const clusters = createHordeClusterBuffer(64);
  clusters.clusterCount = 64;
  for (let c = 0; c < 64; c++) {
    clusters.id[c] = c;
    clusters.centerX[c] = ((c % 8) - 3.5) * 90;
    clusters.centerZ[c] = (Math.floor(c / 8) - 3.5) * 90;
    clusters.aliveCount[c] = 15;
    clusters.flags[c] = HORDE_ENTITY_FLAGS.ALIVE;
  }
  for (let i = 0; i < 1000; i++) {
    state.flags[i] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
    state.clusterId[i] = i % 64;
    state.state[i] = i % 3 === 0 ? HORDE_STATES.CHASE : HORDE_STATES.ROAM;
    state.clipCode[i] = i % 7 === 0 ? HORDE_CLIPS.ATTACK : HORDE_CLIPS.MOVE;
    state.roleIdx[i] = i % 14;
  }
  const fog = makeFogGrid(64, 64, (wx, wz) => Math.hypot(wx, wz) < 300);
  const scratch = createHordeAcousticPlanScratch(64);
  const prev = new Set([0, 1, 2, 3]);

  // 预热
  for (let i = 0; i < 40; i++) {
    planHordeAcousticVoices({ clusters, state, listenerPos: { x: 0, y: 120, z: 0 }, fogSnapshot: fog, prevActiveIds: prev, timeSec: i * 0.1 }, scratch);
  }
  const times = [];
  for (let i = 0; i < 500; i++) {
    const t0 = performance.now();
    planHordeAcousticVoices({ clusters, state, listenerPos: { x: 0, y: 120, z: 0 }, fogSnapshot: fog, prevActiveIds: prev, timeSec: i * 0.1 }, scratch);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95)];
  assert.ok(p95 < 0.25, `1000 只 64 团簇声学调度 P95 应 < 0.25ms，实测 ${p95.toFixed(4)}ms`);
  assert.ok(HORDE_AUDIBLE_MAX_M > HORDE_FOG_AUDIBLE_MAX_M);
});
