/**
 * 无线电音频库实时电台混音与试听调度引擎（radio-vault-v1）。
 * 支持干声直放、v002/v001 运行包成片对比，以及基于 scavenger-synth-v2 与 3 阶 SOS 双向零相位滤波的实时电台混音。
 */

const DB_TO_LINEAR = db => 10 ** (db / 20);

function encodeWavRelUrl(prefix, relPath) {
  const parts = String(relPath || '')
    .split('/')
    .filter(Boolean)
    .map(p => encodeURIComponent(p));
  return `${prefix}/${parts.join('/')}`;
}

/**
 * 执行与 SciPy sosfiltfilt 一致的 3 阶二阶节（SOS）零相位双向滤波（含奇反射延拓与直型 II 转置稳态初值）。
 */
export function applySosFiltFilt(input, sections) {
  const n = input?.length || 0;
  if (n === 0) return new Float64Array(0);
  if (!Array.isArray(sections) || sections.length === 0 || n === 1) {
    return Float64Array.from(input);
  }

  const padlen = Math.min(3 * (2 * sections.length + 1), n - 1);
  const sig = new Float64Array(n + 2 * padlen);
  sig.set(input, padlen);
  const last = n - 1;
  for (let i = 1; i <= padlen; i += 1) {
    sig[padlen - i] = 2 * input[0] - input[i];
    sig[padlen + last + i] = 2 * input[last] - input[last - i];
  }

  const baseZi = [];
  let scale = 1.0;
  for (const [b0, b1, b2, , a1, a2] of sections) {
    const denom = 1 + a1 + a2;
    const dc = Math.abs(denom) > 1e-12 ? (b0 + b1 + b2) / denom : 0;
    baseZi.push([scale * (dc - b0), scale * (b2 - a2 * dc)]);
    scale *= dc;
  }

  const filterPass = () => {
    const x0 = sig[0];
    for (let s = 0; s < sections.length; s += 1) {
      const [b0, b1, b2, , a1, a2] = sections[s];
      let z1 = baseZi[s][0] * x0;
      let z2 = baseZi[s][1] * x0;
      for (let i = 0; i < sig.length; i += 1) {
        const x = sig[i];
        const y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        sig[i] = y;
      }
    }
  };

  filterPass();
  sig.reverse();
  filterPass();
  sig.reverse();

  return sig.subarray(padlen, padlen + n);
}

/**
 * 按目标 RMS 与峰值上限归一化电台人声，返回独立 Float32Array（不修改输入）。
 */
export function normalizeVoiceSamples(samples, { targetRmsDbfs = -17.5, peakDbfs = -6 } = {}) {
  const len = samples?.length || 0;
  const out = new Float32Array(len);
  if (len === 0) return out;

  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < len; i += 1) {
    const v = samples[i];
    const av = Math.abs(v);
    if (av > peak) peak = av;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / len);
  const gain = peak > 1e-6 && rms > 1e-6
    ? Math.min(DB_TO_LINEAR(peakDbfs) / peak, DB_TO_LINEAR(targetRmsDbfs) / rms)
    : 1;
  for (let i = 0; i < len; i += 1) {
    out[i] = Math.max(-0.999, Math.min(0.999, samples[i] * gain));
  }
  return out;
}

/**
 * 按索引中预设的 3 阶 SOS 系数在 48 kHz 下执行双向零相位带通滤波与电平归一化，与离线制作脚本保持完全同源。
 */
function filterVoiceBuffer(decodeCtx, dryBufferAtRate, voiceFilter) {
  const rate = Number(voiceFilter?.sample_rate_hz) || dryBufferAtRate.sampleRate || 48000;
  const rawSamples = Float64Array.from(dryBufferAtRate.getChannelData(0));
  const filtered = Array.isArray(voiceFilter?.sos) && voiceFilter.sos.length
    ? applySosFiltFilt(rawSamples, voiceFilter.sos)
    : rawSamples;
  const normalized = normalizeVoiceSamples(filtered, {
    targetRmsDbfs: Number(voiceFilter?.target_rms_dbfs ?? -17.5),
    peakDbfs: Number(voiceFilter?.peak_dbfs ?? -6),
  });
  const outBuffer = decodeCtx.createBuffer(1, normalized.length, rate);
  outBuffer.copyToChannel(normalized, 0);
  return outBuffer;
}

export class RadioVaultPlayer {
  constructor({ onStateChange = null } = {}) {
    this.onStateChange = onStateChange;
    this.ctx = null;
    this.masterGain = null;
    this.volume = 0.45;
    this.rawBytesCache = new Map();
    this.rawBufferCache = new Map();
    this.filteredVoiceCache = new Map();
    this.voiceDecodeCtxMap = new Map();
    this.activePlayback = null;
    this.playbackSeq = 0;
    this.lastState = null;
    this.rafId = 0;
    this.statusTimer = 0;
  }

  emitState(evt) {
    this.lastState = evt;
    this.onStateChange?.(evt);
  }

  getLastState() {
    return this.lastState;
  }

  cleanupPlaybackNodes(playback) {
    if (!playback) return;
    for (const node of playback.sources) {
      try {
        node.onended = null;
        node.stop();
      } catch {
        // 节点已自然停止或未启动时忽略
      }
      try {
        node.disconnect();
      } catch {
        // 忽略已断开节点
      }
    }
    for (const g of playback.gains) {
      try {
        g.disconnect();
      } catch {
        // 忽略
      }
    }
    playback.sources.length = 0;
    playback.gains.length = 0;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) throw new Error('当前浏览器不支持 Web Audio API');
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      return this.ctx.resume();
    }
    return Promise.resolve();
  }

  getVoiceDecodeContext(rate) {
    const targetRate = Number(rate) || 48000;
    if (!this.voiceDecodeCtxMap.has(targetRate)) {
      const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!OfflineCtx) throw new Error('当前浏览器不支持 OfflineAudioContext');
      this.voiceDecodeCtxMap.set(targetRate, new OfflineCtx(1, 1, targetRate));
    }
    return this.voiceDecodeCtxMap.get(targetRate);
  }

  setVolume(val) {
    const clamped = Math.max(0, Math.min(1, Number(val) || 0));
    this.volume = clamped;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(clamped, this.ctx.currentTime);
    }
  }

  async loadRawBytes(url) {
    if (!this.rawBytesCache.has(url)) {
      const promise = (async () => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`音频加载失败 (${res.status})：${url}`);
        return res.arrayBuffer();
      })().catch(err => {
        this.rawBytesCache.delete(url);
        throw err;
      });
      this.rawBytesCache.set(url, promise);
    }
    return this.rawBytesCache.get(url);
  }

  async loadDecodedBuffer(url) {
    if (!this.rawBufferCache.has(url)) {
      const promise = (async () => {
        const rawBytes = await this.loadRawBytes(url);
        await this.ensureContext();
        return this.ctx.decodeAudioData(rawBytes.slice(0));
      })().catch(err => {
        this.rawBufferCache.delete(url);
        throw err;
      });
      this.rawBufferCache.set(url, promise);
    }
    return this.rawBufferCache.get(url);
  }

  async loadFilteredVoice(url, voiceFilter) {
    const rate = Number(voiceFilter?.sample_rate_hz) || 48000;
    const sosTag = Array.isArray(voiceFilter?.sos) && voiceFilter.sos.length
      ? `${voiceFilter.sos.length}:${voiceFilter.sos[0]?.[0] ?? ''}:${voiceFilter.sos.at(-1)?.[5] ?? ''}`
      : 'none';
    const cacheKey = `${url}|${rate}|${(voiceFilter?.band_hz || []).join(',')}|${voiceFilter?.target_rms_dbfs ?? -17.5}|${voiceFilter?.peak_dbfs ?? -6}|${sosTag}`;
    if (!this.filteredVoiceCache.has(cacheKey)) {
      const promise = (async () => {
        const rawBytes = await this.loadRawBytes(url);
        const decodeCtx = this.getVoiceDecodeContext(rate);
        const dryAtRate = await decodeCtx.decodeAudioData(rawBytes.slice(0));
        return filterVoiceBuffer(decodeCtx, dryAtRate, voiceFilter);
      })().catch(err => {
        this.filteredVoiceCache.delete(cacheKey);
        throw err;
      });
      this.filteredVoiceCache.set(cacheKey, promise);
    }
    return this.filteredVoiceCache.get(cacheKey);
  }

  stop(statusText = '', keepNoticeMs = 0) {
    this.playbackSeq += 1;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = 0;
    }
    const prev = this.activePlayback;
    this.activePlayback = null;
    if (prev) {
      this.cleanupPlaybackNodes(prev);
      this.emitState({
        active: false,
        key: prev.key,
        mode: prev.mode,
        elapsed: 0,
        duration: prev.duration,
        statusText,
        finishedNaturally: false,
      });
      prev.cancel?.();
      if (statusText && keepNoticeMs > 0) {
        this.statusTimer = setTimeout(() => {
          if (!this.activePlayback) {
            this.emitState({
              active: false,
              key: prev.key,
              mode: prev.mode,
              elapsed: 0,
              duration: prev.duration,
              statusText: '',
              finishedNaturally: false,
            });
          }
        }, keepNoticeMs);
      }
    }
  }

  startProgressLoop(playback) {
    const tick = () => {
      if (this.activePlayback !== playback || !this.ctx) return;
      const elapsed = Math.max(0, Math.min(playback.duration, this.ctx.currentTime - playback.startTime));
      this.emitState({
        active: true,
        key: playback.key,
        mode: playback.mode,
        elapsed,
        duration: playback.duration,
        statusText: playback.statusLabel,
      });
      if (elapsed < playback.duration) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  /**
   * 播放单条音频文件（干声 / 声线母版 / 单项电台音效 / v002 与 v001 运行包成片）。
   */
  async playSingleUrl({ key, mode, url, statusLabel = '正在播放' }) {
    if (this.activePlayback?.key === key && this.activePlayback?.mode === mode) {
      this.stop('已停止', 1100);
      return { stoppedByToggle: true };
    }
    this.stop();
    const seq = ++this.playbackSeq;
    await this.ensureContext();
    if (this.playbackSeq !== seq) return { cancelled: true };

    const playback = {
      key,
      mode,
      seq,
      statusLabel,
      sources: [],
      gains: [],
      startTime: 0,
      duration: 0,
      cancel: null,
    };
    this.activePlayback = playback;
    this.emitState({ active: true, key, mode, elapsed: 0, duration: 0, statusText: '加载中…' });

    let buffer;
    try {
      buffer = await this.loadDecodedBuffer(url);
    } catch (err) {
      if (this.activePlayback === playback) {
        this.activePlayback = null;
        this.cleanupPlaybackNodes(playback);
        this.emitState({
          active: false,
          key,
          mode,
          elapsed: 0,
          duration: 0,
          statusText: '加载失败',
          finishedNaturally: false,
        });
      }
      throw err;
    }
    if (this.activePlayback !== playback || this.playbackSeq !== seq) return { cancelled: true };

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.masterGain);
    playback.sources.push(src);
    playback.duration = buffer.duration;
    playback.startTime = this.ctx.currentTime + 0.02;

    return new Promise(resolve => {
      let settled = false;
      const finish = naturally => {
        if (settled) return;
        settled = true;
        if (naturally) {
          this.cleanupPlaybackNodes(playback);
          if (this.activePlayback === playback) {
            this.activePlayback = null;
            if (this.rafId) {
              cancelAnimationFrame(this.rafId);
              this.rafId = 0;
            }
            this.emitState({
              active: false,
              key,
              mode,
              elapsed: playback.duration,
              duration: playback.duration,
              statusText: '播放完成',
              finishedNaturally: true,
            });
          }
        }
        resolve({ finished: naturally, cancelled: !naturally });
      };
      playback.cancel = () => finish(false);
      src.onended = () => finish(true);
      src.start(playback.startTime);
      this.startProgressLoop(playback);
    });
  }

  /**
   * 实时按索引中的电台时序与增益配方混合干声与自研合成效果，支持 v001/v002 动态切换。
   */
  async playRealtimeRadioMix({ key, entry, radioConfig, effectsMap, variantOverride = 'default' }) {
    const mode = 'mix';
    if (this.activePlayback?.key === key && this.activePlayback?.mode === mode) {
      this.stop('已停止', 1100);
      return { stoppedByToggle: true };
    }
    this.stop();
    const seq = ++this.playbackSeq;
    await this.ensureContext();
    if (this.playbackSeq !== seq) return { cancelled: true };

    const variant = variantOverride === 'default' ? (entry.mixVariant || 'v001') : variantOverride;
    const statusLabel = `电台混音 (${variant})`;
    const playback = {
      key,
      mode,
      seq,
      variant,
      statusLabel,
      sources: [],
      gains: [],
      startTime: 0,
      duration: 0,
      cancel: null,
    };
    this.activePlayback = playback;
    this.emitState({ active: true, key, mode, elapsed: 0, duration: 0, statusText: '混音解码中…' });

    const profile = radioConfig.profiles[entry.profile];
    const boosts = (radioConfig.mixVariants?.[variant]?.[entry.profile]) || {};
    const levels = profile.effect_gain_db;
    const voiceUrl = encodeWavRelUrl('/radio-vault-local', entry.dryRelPath);

    const effectLoaders = {
      key_on: this.loadDecodedBuffer(encodeWavRelUrl('/radio-vault-local', effectsMap.key_on.relPath)),
      bed: this.loadDecodedBuffer(encodeWavRelUrl('/radio-vault-local', effectsMap.bed.relPath)),
      key_off: this.loadDecodedBuffer(encodeWavRelUrl('/radio-vault-local', effectsMap.key_off.relPath)),
      connect_tone: Object.hasOwn(levels, 'connect_tone')
        ? this.loadDecodedBuffer(encodeWavRelUrl('/radio-vault-local', effectsMap.connect_tone.relPath))
        : Promise.resolve(null),
      static: Object.hasOwn(levels, 'static')
        ? this.loadDecodedBuffer(encodeWavRelUrl('/radio-vault-local', effectsMap.static.relPath))
        : Promise.resolve(null),
    };

    let voiceBuf, keyOnBuf, bedBuf, keyOffBuf, toneBuf, staticBuf;
    try {
      [voiceBuf, keyOnBuf, bedBuf, keyOffBuf, toneBuf, staticBuf] = await Promise.all([
        this.loadFilteredVoice(voiceUrl, radioConfig.voiceFilter),
        effectLoaders.key_on,
        effectLoaders.bed,
        effectLoaders.key_off,
        effectLoaders.connect_tone,
        effectLoaders.static,
      ]);
    } catch (err) {
      if (this.activePlayback === playback) {
        this.activePlayback = null;
        this.cleanupPlaybackNodes(playback);
        this.emitState({
          active: false,
          key,
          mode,
          elapsed: 0,
          duration: 0,
          statusText: '混音加载失败',
          finishedNaturally: false,
        });
      }
      throw err;
    }
    if (this.activePlayback !== playback || this.playbackSeq !== seq) return { cancelled: true };

    const start = this.ctx.currentTime + 0.03;
    const voiceStart = start + profile.lead_ms / 1000;
    const voiceEnd = voiceStart + voiceBuf.duration;
    const end = voiceEnd + profile.tail_ms / 1000;
    playback.startTime = start;
    playback.duration = end - start;

    const scheduleOne = (name, buf, offsetSec, cutoffSec = null, loop = false) => {
      if (!buf || !Object.hasOwn(levels, name)) return null;
      const g = this.ctx.createGain();
      const linear = DB_TO_LINEAR(levels[name] + (boosts[name] || 0));
      g.gain.setValueAtTime(linear, offsetSec);
      if (cutoffSec && cutoffSec > offsetSec && offsetSec + buf.duration > cutoffSec) {
        const fadeStart = Math.max(offsetSec, cutoffSec - 0.015);
        g.gain.setValueAtTime(linear, fadeStart);
        g.gain.linearRampToValueAtTime(0, cutoffSec);
      }
      g.connect(this.masterGain);
      const s = this.ctx.createBufferSource();
      s.buffer = buf;
      s.loop = loop;
      s.connect(g);
      s.start(offsetSec);
      if (cutoffSec && cutoffSec > offsetSec) s.stop(cutoffSec);
      playback.gains.push(g);
      playback.sources.push(s);
      return { src: s, gain: g };
    };

    const voiceSrc = this.ctx.createBufferSource();
    voiceSrc.buffer = voiceBuf;
    voiceSrc.connect(this.masterGain);
    voiceSrc.start(voiceStart);
    playback.sources.push(voiceSrc);

    scheduleOne('key_on', keyOnBuf, start + radioConfig.keyOnAtMs / 1000);
    if (toneBuf) {
      const toneStart = start + radioConfig.connectToneAtMs / 1000;
      const toneCutoff = voiceStart - radioConfig.connectToneGapMs / 1000;
      if (toneStart < toneCutoff) scheduleOne('connect_tone', toneBuf, toneStart, toneCutoff);
    }
    if (staticBuf) {
      scheduleOne('static', staticBuf, start + radioConfig.staticAtMs / 1000, voiceStart);
    }
    scheduleOne('key_off', keyOffBuf, voiceEnd + radioConfig.keyOffAfterVoiceMs / 1000, end);

    const bedStart = start + radioConfig.bedStartAtMs / 1000;
    const bedGain = this.ctx.createGain();
    const baseBed = DB_TO_LINEAR(levels.bed);
    const introBed = baseBed * DB_TO_LINEAR(boosts.bed_intro || 0);
    const outroBed = baseBed * DB_TO_LINEAR(boosts.bed_outro || 0);
    const speakBed = baseBed * 0.55;
    bedGain.gain.setValueAtTime(0, bedStart);
    bedGain.gain.linearRampToValueAtTime(introBed, Math.min(voiceStart - 0.03, bedStart + 0.03));
    bedGain.gain.setValueAtTime(introBed, Math.max(bedStart + 0.03, voiceStart - 0.03));
    bedGain.gain.linearRampToValueAtTime(speakBed, voiceStart);
    bedGain.gain.setValueAtTime(speakBed, voiceEnd);
    bedGain.gain.linearRampToValueAtTime(outroBed, Math.min(end - 0.04, voiceEnd + 0.04));
    bedGain.gain.setValueAtTime(outroBed, Math.max(voiceEnd + 0.04, end - 0.04));
    bedGain.gain.linearRampToValueAtTime(0, end);
    bedGain.connect(this.masterGain);

    const bedSrc = this.ctx.createBufferSource();
    bedSrc.buffer = bedBuf;
    bedSrc.loop = true;
    bedSrc.connect(bedGain);
    bedSrc.start(bedStart);
    bedSrc.stop(end);
    playback.gains.push(bedGain);
    playback.sources.push(bedSrc);

    return new Promise(resolve => {
      let settled = false;
      const finish = naturally => {
        if (settled) return;
        settled = true;
        if (naturally) {
          this.cleanupPlaybackNodes(playback);
          if (this.activePlayback === playback) {
            this.activePlayback = null;
            if (this.rafId) {
              cancelAnimationFrame(this.rafId);
              this.rafId = 0;
            }
            this.emitState({
              active: false,
              key,
              mode,
              elapsed: playback.duration,
              duration: playback.duration,
              statusText: '播放完成',
              finishedNaturally: true,
            });
          }
        }
        resolve({ finished: naturally, cancelled: !naturally });
      };
      playback.cancel = () => finish(false);
      bedSrc.onended = () => finish(true);
      this.startProgressLoop(playback);
    });
  }
}
