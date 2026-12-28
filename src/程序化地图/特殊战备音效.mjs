// SCAV-154：只消费战场已解锁的共享上下文，不注册输入事件，不创建或恢复 AudioContext。
import { ENGINE_AUDIBLE_RADIUS_M, computeCameraPan, computeSpanAudioGain } from './载具空间音效.mjs';
import { SPECIAL_UNIT_LIFECYCLE } from './特殊战备契约.mjs';

export const SPECIAL_FLAME_AUDIO_URLS = Object.freeze({
  ignite: '/public/assets/special-units/audio/flame_ignite.ogg',
  loop: '/public/assets/special-units/audio/flame_loop.ogg',
  stop: '/public/assets/special-units/audio/flame_stop.ogg',
});

function clamp01(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function smooth(value) {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}

/** 声源欧氏距离与战术镜头跨度分开衰减。音量取 0..1，截止频率单位 Hz。 */
export function computeSpecialAudioMix(distM, {
  enabled = true, muted = false, paused = false, masterVolume = 1, sfxVolume = 1, cameraSpanM = 0,
  vehicleAudioEnabled = true, vehicleAudioVolume = 1,
} = {}) {
  const distance = Number.isFinite(distM) ? Math.max(0, distM) : ENGINE_AUDIBLE_RADIUS_M;
  const far = smooth((distance - 120) / (ENGINE_AUDIBLE_RADIUS_M - 120));
  const span = computeSpanAudioGain(cameraSpanM);
  const level = enabled && vehicleAudioEnabled && !muted && !paused
    ? clamp01(masterVolume) * clamp01(sfxVolume) * clamp01(vehicleAudioVolume) : 0;
  return { gain: level * (1 - far) * span, lowpassHz: 800 + 15200 * (1 - far) * span };
}

function validPosition(pos) {
  return Number.isFinite(pos?.x) && Number.isFinite(pos?.y) && Number.isFinite(pos?.z);
}

function spatialMix(ctx, pos, prefs) {
  if (!validPosition(pos)) return null;
  const listener = prefs.listenerPos ?? {
    x: ctx.listener?.positionX?.value ?? 0,
    y: ctx.listener?.positionY?.value ?? 0,
    z: ctx.listener?.positionZ?.value ?? 0,
  };
  const dist = Math.hypot(pos.x - listener.x, pos.y - listener.y, pos.z - listener.z);
  const mix = computeSpecialAudioMix(dist, prefs);
  if (!mix.gain) return null;
  return { ...mix, pan: computeCameraPan(pos, listener, prefs.cameraRight, dist) };
}

/**
 * getAudioContext 只读战场手势解锁后的上下文，masterGain 是外部输入总线。
 * getPrefs 可附加 listenerPos 和 cameraRight。每帧及暂停/偏好变更时调用 update()。
 * 事件参数统一为 (unitId, {x, y, z}, ...)，位置和视距单位均为米。
 */
export function createSpecialUnitAudioController({ getAudioContext, masterGain, getPrefs = () => ({}), flameAudioUrls = SPECIAL_FLAME_AUDIO_URLS, preloadedBuffers = null } = {}) {
  const voices = new Set();
  const flames = new Map();
  const nextSteps = new Map();
  const sampleBuffers = { ignite: preloadedBuffers?.ignite || null, loop: preloadedBuffers?.loop || null, stop: preloadedBuffers?.stop || null };
  let sampleLoadStartedCtx = null;
  let context, compressor, noiseBuffer;
  let disposed = false;

  function ensureFlameSamplesLoading(ctx) {
    if (!ctx || sampleLoadStartedCtx === ctx || typeof globalThis.fetch !== 'function' || typeof ctx.decodeAudioData !== 'function') return;
    sampleLoadStartedCtx = ctx;
    for (const key of ['ignite', 'loop', 'stop']) {
      if (sampleBuffers[key]) continue;
      const url = flameAudioUrls?.[key];
      if (!url) continue;
      globalThis.fetch(url)
        .then(res => (res.ok ? res.arrayBuffer() : null))
        .then(buf => (buf && !disposed && context === ctx ? ctx.decodeAudioData(buf.slice(0)) : null))
        .then(decoded => {
          if (decoded && !disposed) sampleBuffers[key] = decoded;
        })
        .catch(() => {});
    }
  }

  function destroy(voice) {
    if (!voices.delete(voice)) return;
    if (flames.get(voice.id) === voice) flames.delete(voice.id);
    for (const source of voice.sources) {
      source.onended = null;
      try { source.stop(); } catch {}
    }
    for (const node of voice.nodes) node.disconnect();
  }

  function reset() {
    for (const voice of voices) destroy(voice);
    nextSteps.clear();
    compressor?.disconnect();
    context = compressor = noiseBuffer = null;
  }

  function currentFrame() {
    if (disposed) return null;
    const prefs = getPrefs() ?? {};
    if (!computeSpecialAudioMix(0, prefs).gain || globalThis.navigator?.userActivation?.hasBeenActive === false) {
      if (context) reset();
      return null;
    }
    const ctx = getAudioContext?.();
    if (context && (ctx !== context || ctx.state !== 'running')) reset();
    if (ctx?.state !== 'running' || (masterGain?.context && masterGain.context !== ctx)) return null;
    context = ctx;
    ensureFlameSamplesLoading(ctx);
    return { ctx, prefs };
  }

  function route(voice, mix, pos, intensity = 1) {
    const now = context.currentTime;
    const gain = mix.gain * intensity;
    if (voice.gain !== gain) voice.level.gain.setTargetAtTime(gain, now, 0.018);
    if (voice.hz !== mix.lowpassHz) voice.lowpass.frequency.setTargetAtTime(mix.lowpassHz, now, 0.035);
    if (voice.pan.pan) {
      if (voice.balance !== mix.pan) voice.pan.pan.setTargetAtTime(mix.pan, now, 0.02);
      voice.balance = mix.pan;
    } else {
      if (voice.pos.x !== pos.x) voice.pan.positionX.setValueAtTime(pos.x, now);
      if (voice.pos.y !== pos.y) voice.pan.positionY.setValueAtTime(pos.y, now);
      if (voice.pos.z !== pos.z) voice.pan.positionZ.setValueAtTime(pos.z, now);
    }
    voice.pos.x = pos.x;
    voice.pos.y = pos.y;
    voice.pos.z = pos.z;
    voice.gain = gain;
    voice.hz = mix.lowpassHz;
    voice.intensity = intensity;
  }

  function createVoice(id, pos, frame, mix, intensity = 1) {
    const { ctx } = frame;
    if (!compressor) {
      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 12;
      compressor.ratio.value = 8;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;
      compressor.connect(masterGain ?? ctx.destination);
    }
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = mix.lowpassHz;
    const level = ctx.createGain();
    level.gain.value = 0;
    // 距离已在纯函数里处理，禁止 Web Audio 再衰减一次；传入 cameraRight 时优先 StereoPanner 与战场声像对齐。
    const pan = frame.prefs?.cameraRight
      ? (ctx.createStereoPanner?.() ?? ctx.createPanner?.())
      : (ctx.createPanner?.() ?? ctx.createStereoPanner?.());
    if (!pan.pan) pan.rolloffFactor = 0;
    lowpass.connect(level);
    level.connect(pan);
    pan.connect(compressor);
    const voice = { id, pos: {}, lowpass, level, pan, nodes: [lowpass, level, pan], sources: new Set() };
    voices.add(voice);
    route(voice, mix, pos, intensity);
    return voice;
  }

  function start(voice, source, target, when, duration = 0) {
    source.connect(target);
    voice.nodes.push(source);
    voice.sources.add(source);
    source.onended = () => {
      source.onended = null;
      voice.sources.delete(source);
      if (!voice.sources.size) destroy(voice);
    };
    source.start(when);
    if (duration) source.stop(when + duration);
  }

  function noise(voice, target, when, duration, hz, q) {
    if (!noiseBuffer) {
      noiseBuffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const samples = noiseBuffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    filter.Q.value = q;
    filter.connect(target);
    voice.nodes.push(filter);
    const source = context.createBufferSource();
    source.buffer = noiseBuffer;
    source.loop = !duration;
    start(voice, source, filter, when, duration);
  }

  // 短音共用快速起音、指数衰减包络。所有延迟由音频时钟调度，暂停时可一并撤销。
  function pulse(voice, type, startHz, endHz, peak, duration, delay = 0) {
    const t = context.currentTime + delay;
    const env = context.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    env.connect(voice.lowpass);
    voice.nodes.push(env);
    if (type === 'noise') {
      noise(voice, env, t, duration, startHz, endHz);
      return;
    }
    const osc = context.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(endHz, t + duration);
    start(voice, osc, env, t, duration);
  }

  function play(id, pos, render) {
    const frame = currentFrame();
    if (!frame) return false;
    const mix = spatialMix(frame.ctx, pos, frame.prefs);
    if (!mix) return false;
    render(createVoice(id, pos, frame, mix));
    return true;
  }

  function playSampleBuffer(voice, buffer, { loop = false, gain = 0.92, playbackRate = 1, attackSec = 0.01 } = {}) {
    const now = context.currentTime;
    const env = context.createGain();
    if (attackSec > 0) {
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(gain, now + attackSec);
    } else {
      env.gain.setValueAtTime(gain, now);
    }
    env.connect(voice.lowpass);
    voice.nodes.push(env);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    if (source.playbackRate) source.playbackRate.value = playbackRate;
    start(voice, source, env, now, 0);
    return source;
  }

  function playFlameIgnite(id, pos) {
    return play(id, pos, voice => {
      if (sampleBuffers.ignite) {
        const rate = 0.96 + (Math.abs(Number(id) || 0) % 5) * 0.02;
        playSampleBuffer(voice, sampleBuffers.ignite, { loop: false, gain: 0.95, playbackRate: rate, attackSec: 0.008 });
      } else if (typeof context.decodeAudioData !== 'function') {
        // 仅在无解码能力的 Node 无头单测 Mock 环境保留占位源节点
        pulse(voice, 'noise', 1450, 0.72, 0.72, 0.32);
      }
    });
  }

  function playFlameStop(id, pos) {
    if (!sampleBuffers.stop) return false;
    return play(id, pos, voice => {
      playSampleBuffer(voice, sampleBuffers.stop, { loop: false, gain: 0.85, playbackRate: 1, attackSec: 0.01 });
    });
  }

  function updateFlameLoop(id, pos, active = true) {
    const frame = currentFrame();
    if (!frame) return false;
    const { ctx, prefs } = frame;
    const intensity = clamp01(Number(active));
    const mix = spatialMix(ctx, pos, prefs);
    const current = flames.get(id);
    if (!intensity || !mix) {
      if (current) {
        destroy(current);
        if (mix && sampleBuffers.stop) playFlameStop(id, pos);
      }
      return false;
    }
    if (current) {
      if (!current.usesRealSample && sampleBuffers.loop) {
        destroy(current);
      } else {
        route(current, mix, pos, intensity);
        return true;
      }
    }
    if (!sampleBuffers.loop && typeof ctx.decodeAudioData === 'function') {
      // 浏览器真实环境等待 OGG 实录解码完成，绝不使用白噪声合成替代
      return true;
    }
    const voice = createVoice(id, pos, frame, mix, intensity);
    flames.set(id, voice);
    if (sampleBuffers.loop) {
      voice.usesRealSample = true;
      const rate = 0.98 + (Math.abs(Number(id) || 0) % 4) * 0.015;
      playSampleBuffer(voice, sampleBuffers.loop, { loop: true, gain: 0.9, playbackRate: rate, attackSec: 0.045 });
    } else {
      // 仅在无解码能力的 Node 无头单测 Mock 环境保留占位源节点
      noise(voice, voice.lowpass, ctx.currentTime, 0, 760, 0.65);
    }
    return true;
  }

  function triggerFootstep(id, pos, speedRatio) {
    const speed = clamp01(speedRatio);
    const frame = currentFrame();
    if (!frame || !speed) return false;
    const now = frame.ctx.currentTime;
    if (now < (nextSteps.get(id) ?? 0)) return false;
    const mix = spatialMix(frame.ctx, pos, frame.prefs);
    if (!mix) return false;
    nextSteps.set(id, now + 0.58 - speed * 0.22);
    const voice = createVoice(id, pos, frame, mix);
    pulse(voice, 'triangle', 84, 34, 0.17 + speed * 0.13, 0.165);
    pulse(voice, 'noise', 1650, 2.0, 0.24, 0.088);
    pulse(voice, 'sine', 340, 520 + speed * 190, 0.036, 0.125, 0.02);
    return true;
  }

  // 分阶段调用时只播放该阶段，未传阶段时合奏一次。
  function playWakeupCue(id, pos, phase) {
    const wake = !phase || phase === SPECIAL_UNIT_LIFECYCLE.LANDING_WAKE;
    const check = !phase || phase === SPECIAL_UNIT_LIFECYCLE.SELF_CHECK;
    if (!wake && !check) return false;
    return play(id, pos, voice => {
      if (wake) {
        pulse(voice, 'noise', 1750, 1.2, 0.38, 0.38);
        pulse(voice, 'triangle', 86, 185, 0.14, 0.22);
      }
      if (check) {
        pulse(voice, 'sine', 690, 720, 0.085, 0.105, wake ? 0.22 : 0);
        pulse(voice, 'sine', 920, 960, 0.072, 0.14, wake ? 0.36 : 0.14);
      }
    });
  }

  function stopUnit(id) {
    for (const voice of voices) if (voice.id === id) destroy(voice);
    nextSteps.delete(id);
  }

  function playCookOffBlast(id, pos) {
    stopUnit(id);
    return play(id, pos, voice => {
      pulse(voice, 'noise', 940, 0.55, 1.2, 0.47);
      pulse(voice, 'sine', 132, 32, 0.62, 0.76);
      pulse(voice, 'noise', 225, 0.86, 0.88, 1.35, 0.04);
    });
  }

  function update() {
    if (!context) return;
    const frame = currentFrame();
    if (!frame) return;
    for (const [id, until] of nextSteps) if (until <= context.currentTime) nextSteps.delete(id);
    for (const voice of voices) {
      const mix = spatialMix(context, voice.pos, frame.prefs);
      if (mix) route(voice, mix, voice.pos, voice.intensity);
      else destroy(voice);
    }
  }

  function dispose() {
    disposed = true;
    reset();
  }

  return { playFlameIgnite, playFlameStop, updateFlameLoop, triggerFootstep, playWakeupCue, playCookOffBlast, update, stopUnit, dispose };
}
