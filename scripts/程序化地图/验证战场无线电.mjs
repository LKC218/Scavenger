// node --test scripts/程序化地图/验证战场无线电.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { BattlefieldRadio } from '../../src/程序化地图/战场无线电.mjs';
import { RadioVaultPlayer, applySosFiltFilt, normalizeVoiceSamples } from '../../src/无线电音频库/电台混音引擎.mjs';

const dir = new URL('../../public/assets/radio/v002/', import.meta.url);
const dirV1 = new URL('../../public/assets/radio/v001/', import.meta.url);
const read = file => readFileSync(new URL(file, dir));
const manifest = JSON.parse(read('manifest.json'));
const { tracks, scriptSha256 } = manifest;
const hash = data => createHash('sha256').update(data).digest('hex');
const settle = () => new Promise(resolve => setImmediate(resolve));

test('独立运行包 v002 含首轮十二句及清单，使用 scavenger-synth-v2 且台词、摘要、PCM 格式、时长、峰值和变体一致', () => {
  const spec = readFileSync(new URL('../../docs/音效与渲染/无线电报话规范.md', import.meta.url));
  assert.equal(manifest.version, 'v002');
  assert.equal(manifest.effects, 'scavenger-synth-v2');
  assert.equal(hash(spec), scriptSha256);
  assert.equal(Object.keys(tracks).length, 12);
  assert.equal(readdirSync(dir).length, 13);
  const v2Set = ['旋翼停止', '旋翼到位', '空运受理', '投送完成', '投送区危险', '低油返航'];
  for (const [name, track] of Object.entries(tracks)) {
    const data = read(track.file);
    assert.equal(track.file, hash(data) + '.wav');
    assert.equal(track.sha256, hash(data));
    assert.ok(spec.toString().includes('| ' + [name, track.speaker, track.trigger, track.english, track.chinese].join(' | ') + ' |'));
    assert.equal(track.variant, v2Set.includes(name) ? 'v002' : 'v001');
    if (name === '旋翼到位' || name === '旋翼停止') assert.equal(track.voice, 'rotor-v002');
    assert.equal(data.toString('ascii', 0, 4), 'RIFF');
    assert.equal(data.readUInt16LE(20), 1);
    assert.equal(data.readUInt16LE(22), 1);
    assert.equal(data.readUInt32LE(24), 48000);
    assert.equal(data.readUInt16LE(34), 16);
    assert.equal((data.length - 44) / 96000, track.duration);
    let peak = 0;
    for (let i = 44; i < data.length; i += 2) peak = Math.max(peak, Math.abs(data.readInt16LE(i)));
    assert.ok(peak / 32768 > 0.45 && peak / 32768 < 0.53, `${name} peak=${peak / 32768}`);
  }
});

test('冻结基线 v001 完整保留且清单摘要未被修改', () => {
  const rawManifest = readFileSync(new URL('manifest.json', dirV1));
  assert.equal(hash(rawManifest), 'a7cc665217a81466831dae464faabbbe61424ee3c635f34b08f7e2d3b00f43e1');
  const v1 = JSON.parse(rawManifest);
  assert.equal(v1.version, 'v001');
  assert.equal(v1.effects, 'scavenger-synth-v1');
  assert.equal(Object.keys(v1.tracks).length, 12);
  assert.equal(readdirSync(dirV1).length, 13);
});

test('网页实时混音 applySosFiltFilt 精确复现 3 阶 SOS 零相位双向带通频响与电平归一化', () => {
  const idx = JSON.parse(readFileSync(new URL('../../docs/无线电音频库/索引.json', import.meta.url)));
  const vf = idx.radio.voiceFilter;
  const sr = vf.sample_rate_hz;
  const N = sr; // 1 秒采样
  const measureBandDb = freq => {
    const x = new Float64Array(N);
    for (let i = 0; i < N; i++) x[i] = Math.sin(2 * Math.PI * freq * i / sr);
    const y = applySosFiltFilt(x, vf.sos);
    let inSq = 0;
    let outSq = 0;
    for (let i = 6000; i < N - 6000; i++) {
      inSq += x[i] * x[i];
      outSq += y[i] * y[i];
    }
    return 10 * Math.log10(outSq / inSq);
  };

  assert.ok(measureBandDb(1200) > -0.1, '1200Hz 通带衰减应小于 0.1dB');
  assert.ok(measureBandDb(200) < -45, '200Hz 阻带衰减应低于 -45dB');
  assert.ok(measureBandDb(5000) < -40, '5000Hz 阻带衰减应低于 -40dB');

  // 单位冲激响应时间对称验证（零相位）
  const imp = new Float64Array(4801);
  imp[2400] = 1.0;
  const ir = applySosFiltFilt(imp, vf.sos);
  for (let k = 1; k <= 600; k++) {
    assert.ok(Math.abs(ir[2400 - k] - ir[2400 + k]) < 1e-12, `零相位对称偏移 k=${k}`);
  }

  // 电平归一化验证（峰值 <= -6 dBFS，RMS 命中目标或受峰值限制）
  const sig = new Float64Array(sr);
  for (let i = 0; i < sr; i++) sig[i] = 0.08 * Math.sin(2 * Math.PI * 1000 * i / sr);
  const norm = normalizeVoiceSamples(sig, { targetRmsDbfs: vf.target_rms_dbfs, peakDbfs: vf.peak_dbfs });
  let pk = 0;
  let sumSq = 0;
  for (let i = 0; i < norm.length; i++) {
    pk = Math.max(pk, Math.abs(norm[i]));
    sumSq += norm[i] * norm[i];
  }
  const pkDb = 20 * Math.log10(pk);
  const rmsDb = 20 * Math.log10(Math.sqrt(sumSq / norm.length));
  assert.ok(pkDb <= vf.peak_dbfs + 0.01);
  assert.ok(Math.abs(rmsDb - vf.target_rms_dbfs) < 0.05);
});

// 解码、终止与 onended 分开控制，验证旧异步回调不会重新开播。
function harness(t) {
  const ground = { id: 'g', role: 'ground' };
  const rotor = { id: 'r', role: 'helicopter' };
  const plane = { id: 'p', role: 'fixed_wing' };
  const combat = { heroUnits: [ground, rotor, plane], selectedUnitId: rotor.id };
  const spatial = { enabled: true, volume: 0.45, paused: false };
  const radio = new BattlefieldRadio(spatial, combat);
  const ch = radio.channel;
  const sources = [], reads = [], fail = new Set();
  t.mock.method(globalThis, 'fetch', async url => {
    const file = url.split('/').at(-1);
    reads.push(file);
    return { ok: !fail.has(file), status: 404, json: () => ({ version: 'v002', tracks }), arrayBuffer: () => read(file) };
  });
  const ctx = {
    currentTime: 1, state: 'running', destination: {},
    createGain: () => ({ gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() {} }),
    decodeAudioData: data => data,
    createBufferSource() {
      return {
        start() { sources.push(this); }, connect() {}, stop(time) { this.stopAt = time; },
        disconnect() { this.disconnected = true; },
      };
    },
  };
  t.after(() => ch.dispose());
  const end = () => sources.at(-1).onended?.();
  const state = () => ch.snapshot();
  const start = () => ch.connect(ctx);
  const schedule = (flightId, ...dropIds) => radio.flight('scheduled', { flightId, dropIds });
  const send = (type, dropId, flightId = 'f') => radio.flight(type, { flightId, dropId });
  return { ctx, start, state, reads, fail, radio, ch, rotor, plane, ground, combat, spatial, sources, end, schedule, send };
}

test('手势前不取资源，预热复用同一请求，失败可重试，重新开局及静音取消迟到的解码', async t => {
  const { ctx, ch, start, reads, state, fail, spatial, sources, schedule, radio } = harness(t);
  radio.select('r');
  assert.equal(reads.length, 0);
  start();
  await settle();
  assert.equal(reads.length, 7);
  const file = tracks['空运受理'].file;
  fail.add(file);
  schedule('first', 'x');
  await settle();
  assert.match(state().recent.at(-1).action, /404/);
  fail.clear();
  let finish;
  ctx.decodeAudioData = () => new Promise(resolve => { finish = resolve; });
  schedule('second', 'y');
  schedule('third', 'z');
  await settle();
  assert.equal(reads.filter(f => f === file).length, 2);
  spatial.paused = true;
  ch.sync();
  spatial.paused = false;
  ch.sync();
  finish({});
  await settle();
  assert.equal(sources.length, 0);
  schedule('fourth', 'w');
  radio.reset();
  await settle();
  assert.equal(sources.length, 0);
  schedule('fifth', 'v');
  await settle();
  assert.equal(state().playing, '空运受理');
  spatial.volume = 0;
  ch.sync();
  assert.ok(sources[0].disconnected);
  assert.equal(state().gain, 0);
  ch.dispose();
  assert.equal(state().connected, false);
});

test('混编主选优先、点选让位、撤销旧路线、冷却与末段到位', async t => {
  const { start, ground, rotor, radio, state, ch, end } = harness(t);
  start();
  radio.select('r');
  const rows = [ground, rotor].map(u => {
    u.job = { id: u.id };
    u.waypoints = [1];
    return { unitId: u.id, commandId: u.id, valid: true };
  });
  radio.command({ type: 'move', batchId: 'a', accepted: 2, rows });
  await settle();
  assert.equal(state().playing, '旋翼前往');
  assert.deepEqual(state().queued, []);
  end();
  radio.command({ type: 'move', batchId: 'b', accepted: 2, rows });
  assert.equal(state().recent.at(-1).action, '冷却');
  const first = rotor.job;
  rotor.queue = [{ id: 'next' }];
  radio.command({ type: 'move', batchId: 'c', accepted: 1, rows: [{ unitId: 'r', commandId: 'next', valid: true }] });
  assert.deepEqual(state().queued, []);
  ch.cooldown.clear();
  rotor.job = rotor.queue.shift();
  radio.advance(rotor, first);
  await settle();
  assert.equal(state().playing, '旋翼前往');
  assert.equal(state().recent.at(-1).key, 'c');
  end();
  const last = rotor.job;
  rotor.job = null;
  rotor.commandStatus = { status: 'idle' };
  radio.advance(rotor, last);
  await settle();
  assert.equal(state().playing, '旋翼到位');
  assert.equal(state().recent.filter(it => it.name === '旋翼到位' && it.action === '开播').length, 1);
});

test('拒绝、待寻路和固定翼转场拒收不播，主选未执行时回退到实际出发者', async t => {
  const { start, radio, ground, rotor, plane, state } = harness(t);
  start();
  const rows = [rotor, plane, ground].map(u => ({ unitId: u.id, commandId: u.id, valid: true }));
  rotor.job = { id: 'r' };
  rotor.waypoints = [];
  rows[0].status = 'pending';
  rows[2].valid = false;
  radio.command({ type: 'move', batchId: 'a', accepted: 2, rows }, []);
  assert.equal(state().recent.length, 0);
  rows[2].valid = true;
  ground.job = { id: 'g' };
  ground.waypoints = [1];
  radio.command({ type: 'move', batchId: 'b', accepted: 3, rows });
  await settle();
  assert.equal(state().playing, '地面载具前往');
});

test('主航班合并两次受理，双机吊运碰地和重复结算不抢报，部分撤单结算剩余件', async t => {
  const { start, state, schedule, send, end } = harness(t);
  start();
  schedule('f', 'a', 'b');
  schedule('f', 'c');
  await settle();
  assert.equal(state().playing, '空运受理');
  end();
  send('cargo_touchdown', 'a');
  send('touchdown', 'a');
  send('touchdown', 'a');
  send('touchdown', 'b', 'wing');
  send('cancelled', 'c');
  assert.deepEqual(state().queued, []);
  send('touchdown', 'b');
  send('touchdown', 'b');
  await settle();
  assert.equal(state().playing, '投送完成');
  assert.deepEqual(state().recent.filter(it => it.action === '开播').map(it => it.name), ['空运受理', '投送完成']);
});

test('同一架次低油只打断一次，告警等淡出结束再启动，释放、全撤和解除高危使待播失效', async t => {
  const { start, state, schedule, send, radio, plane, sources, end } = harness(t);
  start();
  schedule('f', 'a');
  await settle();
  const st = { flightState: 'rtb', bingoLockedRtb: true };
  radio.bingo(plane, { flightState: 'rtb', bingoLockedRtb: false });
  radio.bingo(plane, st);
  radio.bingo(plane, st);
  await settle();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].stopAt, 1.035);
  end();
  assert.equal(state().playing, '低油返航');
  send('danger', 'a');
  send('safe', 'a');
  send('danger', 'a');
  schedule('g', 'b');
  send('danger', 'b', 'g');
  send('drogue_release', 'b', 'g');
  schedule('h', 'c');
  send('cancelled', 'c', 'h');
  await settle();
  end();
  assert.deepEqual(state().queued, []);
  assert.equal(state().playing, null);
  assert.equal(sources.length, 2);
});

test('D1：AudioContext 挂起恢复后触发 statechange 自动唤醒待播电台并在 dispose 时卸载监听', async t => {
  const { ctx, ch, start, state, schedule } = harness(t);
  const listeners = new Map();
  ctx.state = 'suspended';
  ctx.addEventListener = (type, fn) => listeners.set(type, fn);
  ctx.removeEventListener = (type, fn) => {
    if (listeners.get(type) === fn) listeners.delete(type);
  };
  start();
  schedule('d1', 'x');
  await settle();
  assert.equal(state().playing, null);
  assert.deepEqual(state().queued, ['空运受理']);

  ctx.state = 'running';
  listeners.get('statechange')?.();
  await settle();
  assert.equal(state().playing, '空运受理');

  ch.dispose();
  assert.equal(listeners.has('statechange'), false);
});

test('D2：淡出期间二次软停不重复记日志，淡出中强停遇节点异常仍正常清场并恢复空间增益', async t => {
  const { ctx, ch, spatial, start, state, schedule, radio, plane, sources } = harness(t);
  spatial.mix = { radioDuck: { gain: { value: 1, setTargetAtTime(v) { this.value = v; } } } };
  start();
  schedule('f1', 'a');
  await settle();
  assert.equal(spatial.mix.radioDuck.gain.value, 0.6);

  radio.bingo(plane, { flightState: 'rtb', bingoLockedRtb: true });
  await settle();
  ch.stop('已取消', true);
  assert.equal(state().recent.filter(it => it.action === '已取消').length, 0);

  sources[0].stop = () => { throw new Error('InvalidStateError'); };
  ch.clear('暂停');
  assert.equal(state().playing, null);
  assert.equal(spatial.mix.radioDuck.gain.value, 1);

  schedule('f2', 'b');
  await settle();
  assert.equal(state().playing, '空运受理');
});

test('D3：点选未满 180ms 提前 pump 后自动重排单次唤醒定时器并在就绪时刻正常开播', async t => {
  let nowMs = 1000;
  t.mock.method(performance, 'now', () => nowMs);
  const { ch, start, state, radio } = harness(t);
  start();
  radio.select('r');
  await settle();
  assert.equal(state().playing, null);
  assert.deepEqual(state().queued, ['旋翼点选']);

  nowMs = 1100;
  ch.pump();
  assert.equal(state().playing, null);

  nowMs = 1185;
  await new Promise(resolve => setTimeout(resolve, 110));
  assert.equal(state().playing, '旋翼点选');
});

test('D4：RadioVaultPlayer 中断/自然结束均释放节点且不悬垂 Promise，404 失败清理激活态', async t => {
  const origWin = globalThis.window;
  const origRaf = globalThis.requestAnimationFrame;
  const origCaf = globalThis.cancelAnimationFrame;
  const createdSources = [];
  const createdGains = [];
  class MockAudioContext {
    constructor() {
      this.currentTime = 1;
      this.state = 'running';
      this.destination = {};
    }
    resume() { return Promise.resolve(); }
    createGain() {
      const g = { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() { this.disconnected = true; } };
      createdGains.push(g);
      return g;
    }
    createBufferSource() {
      const s = { buffer: null, loop: false, onended: null, connect() {}, start() {}, stop() {}, disconnect() { this.disconnected = true; } };
      createdSources.push(s);
      return s;
    }
    async decodeAudioData() { return { duration: 1.25, sampleRate: 48000, getChannelData: () => new Float32Array(48000) }; }
  }
  globalThis.window = { AudioContext: MockAudioContext };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  t.mock.method(globalThis, 'fetch', async url => ({
    ok: !String(url).includes('missing'),
    status: String(url).includes('missing') ? 404 : 200,
    arrayBuffer: async () => new ArrayBuffer(16),
  }));
  t.after(() => {
    if (origWin === undefined) delete globalThis.window;
    else globalThis.window = origWin;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCaf;
  });

  const events = [];
  const player = new RadioVaultPlayer({ onStateChange: evt => events.push(evt) });

  const p1 = player.playSingleUrl({ key: 'k1', mode: 'dry', url: '/ok.wav' });
  await new Promise(resolve => setTimeout(resolve, 15));
  player.stop('人工中止');
  const r1 = await p1;
  assert.deepEqual(r1, { finished: false, cancelled: true });
  assert.equal(createdSources[0].disconnected, true);

  const p2 = player.playSingleUrl({ key: 'k2', mode: 'dry', url: '/ok.wav' });
  await new Promise(resolve => setTimeout(resolve, 15));
  createdSources[1].onended();
  const r2 = await p2;
  assert.deepEqual(r2, { finished: true, cancelled: false });
  assert.equal(createdSources[1].disconnected, true);

  await assert.rejects(() => player.playSingleUrl({ key: 'k3', mode: 'dry', url: '/missing.wav' }), /404/);
  assert.equal(player.activePlayback, null);
  assert.equal(events.at(-1).active, false);
  assert.equal(events.at(-1).statusText, '加载失败');
});
