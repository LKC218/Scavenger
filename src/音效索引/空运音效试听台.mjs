/**
 * 空运与脱钩音效对比试听台主交互模块（SCAV-104 / 运输机与脱钩音效重构）。
 * - 统一采用 trimAudioBuffer 切除 FMOD 前置静音段，杜绝切片播放落入静音区的失真测试。
 * - 支持 6 机型全流程演练（含 C-17A / C-130J 固定翼伞降）、引擎工况实时调音、6 类事件盲听与实录素材单听。
 */

import {
  trimAudioBuffer,
  computeAcousticAttenuation,
} from '/src/程序化地图/载具空间音效.mjs';
import {
  clamp,
  REAL_AUDIO_INGREDIENTS,
  MODELS,
  ROTOR_STATES,
  TILT_STATES,
  FIXED_WING_STATES,
  MISSIONS,
  SCHEME_LABELS,
  EVENT_CARDS,
  MIX_LEGACY_VOICES,
  getModelMeta,
  computeCandidateMotion,
} from './空运音效试听数据.mjs';
import { buildAllStaticComparisonBuffers } from './空运音效试听合成.mjs';

const state = {
  scheme: 'A',
  distMeters: 120,
  compEnabled: true,
  masterVol: 0.85,
  selectedSlug: 'US_CH53K',
  selectedFs: 'rotor_hover_deliver',
  tiltDeg: 45,
  tuneOverrides: {},
  picks: { engine: 'A', events: 'A', downwash: 'A' },
  enginePlaying: false,
  missionPlayingId: null,
  mixPlayingMode: null,
  decodedCount: 0,
};

let audioCtx = null;
let masterGain = null;
let mixInput = null;
let driveNode = null;
let compNode = null;
let makeupNode = null;
let limiterNode = null;
let analyser = null;
let vehicleAudioMap = null;
let staticBuffers = {};

const decodedCache = new Map();
const loadingMap = new Map();
let activeEngineVoice = null;
let activeDownwashVoice = null;
const activeTempNodes = new Set();
let missionTimerId = null;
let mixTimeoutIds = [];

function rewireBus() {
  if (!mixInput || !masterGain || !analyser) return;
  try { mixInput.disconnect(); } catch {}
  try { driveNode.disconnect(); } catch {}
  try { compNode.disconnect(); } catch {}
  try { makeupNode.disconnect(); } catch {}
  try { limiterNode.disconnect(); } catch {}
  try { masterGain.disconnect(); } catch {}

  if (state.compEnabled) {
    mixInput.connect(driveNode);
    driveNode.connect(compNode);
    compNode.connect(makeupNode);
    makeupNode.connect(limiterNode);
    limiterNode.connect(masterGain);
  } else {
    mixInput.connect(masterGain);
  }
  masterGain.connect(analyser);
  masterGain.connect(audioCtx.destination);
}

function getActiveParams() {
  const base = computeCandidateMotion(state.scheme, state.selectedSlug, state.selectedFs, { tiltDeg: state.tiltDeg });
  const key = `${state.scheme}|${state.selectedSlug}|${state.selectedFs}`;
  const ov = state.tuneOverrides[key];
  if (!ov) return base;
  return {
    ...base,
    filterHz: ov.lpf ?? base.filterHz,
    rate: ov.rate ?? base.rate,
    gain: ov.gain ?? base.gain,
    downwashMix: ov.downwash ?? base.downwashMix,
  };
}

function getDistScale() {
  return computeAcousticAttenuation(state.distMeters, 'medium').distGain;
}

function setNowPlaying(text) {
  const el = document.getElementById('nowPlaying');
  if (el) el.textContent = text;
}

function updateCacheBadge() {
  const el = document.getElementById('cacheStatus');
  if (el) el.textContent = `已解码实录音轨：${decodedCache.size} 条（已自动切除 FMOD 前置静音）`;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2200);
}

async function ensureAudioReady() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AC();

    mixInput = audioCtx.createGain();
    driveNode = audioCtx.createGain();
    driveNode.gain.value = 10 ** (3 / 20);
    compNode = audioCtx.createDynamicsCompressor();
    compNode.threshold.value = -8;
    compNode.knee.value = 3;
    compNode.ratio.value = 20;
    compNode.attack.value = 0.003;
    compNode.release.value = 0.2;
    makeupNode = audioCtx.createGain();
    makeupNode.gain.value = 10 ** (3 / 20);

    limiterNode = audioCtx.createWaveShaper();
    const curve = new Float32Array(65537);
    for (let i = 0; i < curve.length; i += 1) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      const a = Math.abs(x);
      curve[i] = Math.sign(x) * (a <= 0.8 ? a : 0.8 + 0.15 * (1 - Math.exp(-(a - 0.8) / 0.03)));
    }
    limiterNode.curve = curve;

    masterGain = audioCtx.createGain();
    masterGain.gain.value = state.masterVol;

    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.78;

    rewireBus();
    staticBuffers = buildAllStaticComparisonBuffers(audioCtx);
    startScopeLoop();
    drawMiniWaveforms();
  }
  if (audioCtx.state !== 'running') {
    await audioCtx.resume();
  }
  if (!vehicleAudioMap) {
    const res = await fetch('/api/vehicle-audio-map', { cache: 'no-store' });
    const json = await res.json();
    vehicleAudioMap = json.vehicles || {};
  }
  return audioCtx;
}

async function loadAudioUrl(url, { trimSilence = false } = {}) {
  await ensureAudioReady();
  const cacheKey = `${url}|${trimSilence ? 'trimmed' : 'raw'}`;
  if (decodedCache.has(cacheKey)) return decodedCache.get(cacheKey);
  if (loadingMap.has(cacheKey)) return loadingMap.get(cacheKey);

  const p = (async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const arr = await res.arrayBuffer();
    const rawBuf = await audioCtx.decodeAudioData(arr);
    const outBuf = trimSilence
      ? trimAudioBuffer(audioCtx, rawBuf, {
        thresholdRatio: 0.0001,
        padBeforeSec: 0.003,
        padAfterSec: 0.06,
        downmixMono: false,
      })
      : rawBuf;
    decodedCache.set(cacheKey, outBuf);
    state.decodedCount = decodedCache.size;
    updateCacheBadge();
    return outBuf;
  })().finally(() => loadingMap.delete(cacheKey));

  loadingMap.set(cacheKey, p);
  return p;
}

async function loadVehicleLoop(slug) {
  await ensureAudioReady();
  const row = vehicleAudioMap?.[slug];
  if (!row?.url) throw new Error(`Missing vehicle audio map for ${slug}`);
  return loadAudioUrl(row.url, { trimSilence: false });
}

async function loadIngredient(key) {
  const row = REAL_AUDIO_INGREDIENTS[key];
  if (!row?.url) throw new Error(`Missing ingredient key ${key}`);
  return loadAudioUrl(row.url, { trimSilence: true });
}

function stopEngineVoice() {
  if (!activeEngineVoice) return;
  const v = activeEngineVoice;
  activeEngineVoice = null;
  state.enginePlaying = false;
  try {
    const now = audioCtx ? audioCtx.currentTime : 0;
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setTargetAtTime(0.0001, now, 0.04);
    v.src.stop(now + 0.18);
    setTimeout(() => { try { v.src.disconnect(); v.filter.disconnect(); v.gain.disconnect(); } catch {} }, 240);
  } catch {}
}

function stopDownwashVoice() {
  if (!activeDownwashVoice) return;
  const v = activeDownwashVoice;
  activeDownwashVoice = null;
  try {
    const now = audioCtx ? audioCtx.currentTime : 0;
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setTargetAtTime(0.0001, now, 0.05);
    v.src.stop(now + 0.22);
    setTimeout(() => { try { v.src.disconnect(); v.gain.disconnect(); } catch {} }, 280);
  } catch {}
}

function getDownwashBufForSlug(scheme, slug) {
  if (scheme === '0') return staticBuffers.v1Downwash;
  const meta = getModelMeta(slug);
  if (meta.tier === 'ch53') return staticBuffers.dwCh53;
  if (meta.tier === 'v22') return staticBuffers.dwV22;
  return staticBuffers.dwCh47;
}

async function startOrUpdateEnginePreview({ slug = state.selectedSlug, fs = state.selectedFs, forceParams = null } = {}) {
  await ensureAudioReady();
  const buf = await loadVehicleLoop(slug);
  const meta = getModelMeta(slug);
  const p = forceParams || getActiveParams();
  const distGain = getDistScale();
  const targetEngineGain = clamp(p.gain * distGain, 0.01, 0.9);
  const targetDwGain = meta.isFixedWing ? 0 : clamp((p.downwashMix ?? 0) * 0.28 * distGain, 0, 0.42);
  const now = audioCtx.currentTime;

  if (activeEngineVoice && activeEngineVoice.slug === slug && !activeEngineVoice.stopping) {
    activeEngineVoice.filter.frequency.setTargetAtTime(p.filterHz, now, 0.08);
    activeEngineVoice.src.playbackRate.setTargetAtTime(p.rate, now, 0.08);
    activeEngineVoice.gain.gain.setTargetAtTime(targetEngineGain, now, 0.08);
  } else {
    stopEngineVoice();
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = p.rate;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.707;
    filter.frequency.value = p.filterHz;
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(targetEngineGain, now + 0.14);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(mixInput);
    src.start(now);
    activeEngineVoice = { slug, src, filter, gain, stopping: false };
  }
  state.enginePlaying = true;

  if (targetDwGain > 0.008) {
    const dwBuf = getDownwashBufForSlug(state.scheme, slug);
    if (activeDownwashVoice && activeDownwashVoice.buf === dwBuf) {
      activeDownwashVoice.gain.gain.setTargetAtTime(targetDwGain, now, 0.09);
    } else {
      stopDownwashVoice();
      const dSrc = audioCtx.createBufferSource();
      dSrc.buffer = dwBuf;
      dSrc.loop = true;
      const dGain = audioCtx.createGain();
      dGain.gain.setValueAtTime(0.0001, now);
      dGain.gain.linearRampToValueAtTime(targetDwGain, now + 0.18);
      dSrc.connect(dGain);
      dGain.connect(mixInput);
      dSrc.start(now);
      activeDownwashVoice = { buf: dwBuf, src: dSrc, gain: dGain };
    }
  } else {
    stopDownwashVoice();
  }
}

function playOneShotBuffer(buf, {
  gain = 0.6,
  rate = 1.0,
  rateEnd = null,
  offset = 0,
  duration = null,
  delay = 0,
  fadeIn = 0.002,
  fadeOut = 0.035,
  lpfHz = null,
  hpfHz = null,
} = {}) {
  if (!buf || !audioCtx) return;
  const safeOffset = clamp(offset, 0, Math.max(0, buf.duration - 0.01));
  const avail = Math.max(0.01, buf.duration - safeOffset);
  const playDur = duration ? Math.min(avail, duration) : avail;
  const now = audioCtx.currentTime + delay;

  const src = audioCtx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.setValueAtTime(rate, now);
  if (Number.isFinite(rateEnd) && rateEnd !== rate) {
    src.playbackRate.linearRampToValueAtTime(rateEnd, now + playDur);
  }

  let tailNode = src;
  const ownedNodes = [src];

  if (hpfHz) {
    const hf = audioCtx.createBiquadFilter();
    hf.type = 'highpass';
    hf.frequency.value = hpfHz;
    tailNode.connect(hf);
    tailNode = hf;
    ownedNodes.push(hf);
  }
  if (lpfHz) {
    const lf = audioCtx.createBiquadFilter();
    lf.type = 'lowpass';
    lf.frequency.value = lpfHz;
    tailNode.connect(lf);
    tailNode = lf;
    ownedNodes.push(lf);
  }

  const gNode = audioCtx.createGain();
  const target = clamp(gain * getDistScale(), 0.005, 1.35);
  if (fadeIn > 0.001) {
    gNode.gain.setValueAtTime(0.0001, now);
    gNode.gain.linearRampToValueAtTime(target, now + Math.min(fadeIn, playDur * 0.4));
  } else {
    gNode.gain.setValueAtTime(target, now);
  }
  const actualFadeOut = Math.min(fadeOut, playDur * 0.55);
  if (actualFadeOut > 0.005) {
    gNode.gain.setValueAtTime(target, now + Math.max(0.005, playDur - actualFadeOut));
    gNode.gain.linearRampToValueAtTime(0.0001, now + playDur);
  }

  tailNode.connect(gNode);
  gNode.connect(mixInput);
  ownedNodes.push(gNode);

  const item = { src, gNode };
  activeTempNodes.add(item);
  src.onended = () => {
    activeTempNodes.delete(item);
    for (const n of ownedNodes) {
      try { n.disconnect(); } catch {}
    }
  };
  src.start(now, safeOffset, playDur + 0.015);
}

async function playRawIngredientSample(key) {
  await ensureAudioReady();
  const cfg = REAL_AUDIO_INGREDIENTS[key];
  if (!cfg) return;
  const buf = await loadIngredient(key);
  const boost = key === 'SFX_BulletShell_Drop' ? 1.25 : key === 'BA_TurnHydraulic_Mechanic' ? 1.15 : 0.72;
  playOneShotBuffer(buf, {
    gain: boost,
    offset: cfg.sliceStartSec,
    duration: cfg.sliceDurSec,
    fadeIn: 0.002,
    fadeOut: Math.min(0.06, cfg.sliceDurSec * 0.25),
  });
  setNowPlaying(`单听实录切片 [${cfg.key}] · 已切除 ${Math.round(cfg.leadTrimSec * 1000)}ms 前置静音，截取 ${cfg.sliceDurSec.toFixed(2)}s`);
}

function triggerTouchdownLayer(scheme, variant, dropBuf, delaySec = 0) {
  if (scheme === '0') {
    return;
  }
  const heavy = variant !== 'medium';
  const buf = scheme === 'B'
    ? staticBuffers.v3TouchHeavyB
    : scheme === 'C'
      ? staticBuffers.v3TouchHeavyC
      : (heavy ? staticBuffers.v3TouchHeavyA : staticBuffers.v3TouchMedA);
  const gMul = scheme === 'B' ? 1.22 : scheme === 'C' ? 0.85 : 1.0;

  playOneShotBuffer(buf, { gain: 0.68 * gMul, delay: delaySec });
  // 用极低通的真实投弹架初撞垫出重车履带/悬挂沉重质感（零正弦）
  if (dropBuf && scheme !== 'C') {
    playOneShotBuffer(dropBuf, {
      gain: 0.30 * gMul,
      rate: heavy ? 0.68 : 0.78,
      offset: 0.0,
      duration: 0.11,
      delay: delaySec,
      lpfHz: 360,
      fadeOut: 0.05,
    });
  }
  if (!heavy && scheme !== 'C') {
    playOneShotBuffer(buf, { gain: 0.42 * gMul, rate: 1.08, delay: delaySec + 0.14 });
  }
}

function triggerUnhookLayer(scheme, variant, { dropBuf, chaffBuf, turretBuf, shellBuf }, delaySec = 0) {
  if (scheme === '0') {
    playOneShotBuffer(staticBuffers.v1Sling, { gain: 0.68, rate: variant === 'double' ? 1.0 : 0.90, delay: delaySec });
    if (variant === 'double') {
      playOneShotBuffer(staticBuffers.v1Sling, { gain: 0.64, rate: 1.06, delay: delaySec + 0.28 });
    }
    return;
  }

  const fireOneHook = (atDelay, rateMul) => {
    if (scheme === 'C') {
      // C · 干脆战术短扣（100% 公共 manifest 资产：BA_DropBomb + BA_Chaff_Trap 42ms 脆舌，无任何本地未入包文件依赖）
      playOneShotBuffer(dropBuf, {
        gain: 0.56,
        rate: 1.02 * rateMul,
        offset: 0.0,
        duration: 0.17,
        delay: atDelay,
        lpfHz: 3200,
        fadeOut: 0.05,
      });
      playOneShotBuffer(chaffBuf, {
        gain: 0.36,
        rate: 1.18 * rateMul,
        offset: 0.0,
        duration: 0.044,
        delay: atDelay + 0.006,
        hpfHz: 900,
        fadeOut: 0.018,
      });
      playOneShotBuffer(staticBuffers.v3SnapC, { gain: 0.34, rate: rateMul, delay: atDelay, duration: 0.14 });
      return;
    }

    const isB = scheme === 'B';
    const gMul = isB ? 1.18 : 1.0;
    // 1. 主钢索挂架机械重锁弹开（BA_DropBomb 切掉静音后 0.00s 即厚重金属解锁声）
    playOneShotBuffer(dropBuf, {
      gain: 0.58 * gMul,
      rate: (isB ? 0.76 : 0.88) * rateMul,
      offset: 0.0,
      duration: isB ? 0.36 : 0.28,
      delay: atDelay,
      lpfHz: isB ? 2100 : 2700,
      fadeOut: 0.08,
    });
    // 2. 重型钢结构撞击咬合瞬间（Turret_Impact_Light 前 120ms，去拖尾、LPF 修圆）
    if (turretBuf) {
      playOneShotBuffer(turretBuf, {
        gain: (isB ? 0.36 : 0.26) * gMul,
        rate: (isB ? 0.84 : 1.08) * rateMul,
        offset: 0.0,
        duration: isB ? 0.14 : 0.10,
        delay: atDelay + 0.005,
        lpfHz: 1850,
        fadeOut: 0.045,
      });
    }
    // 3. 金属销轴清脆磕碰（SFX_BulletShell_Drop 原峰 0.066 提亮放大，真金属感替代正弦门铃音）
    if (shellBuf) {
      playOneShotBuffer(shellBuf, {
        gain: 0.92 * gMul,
        rate: 0.94 * rateMul,
        offset: 0.0,
        duration: 0.085,
        delay: atDelay + 0.012,
        hpfHz: 1100,
        fadeOut: 0.03,
      });
    }
    // 4. V3 纯噪塑形钢缆卸荷震颤（零正弦）
    playOneShotBuffer(isB ? staticBuffers.v3SnapB : staticBuffers.v3SnapA, {
      gain: (isB ? 0.48 : 0.38) * gMul,
      rate: rateMul,
      delay: atDelay + 0.01,
    });
  };

  if (variant === 'double') {
    fireOneHook(delaySec, 0.96);
    fireOneHook(delaySec + 0.28, 1.07);
  } else {
    fireOneHook(delaySec, variant === 'unhook_only' ? 0.92 : 0.90);
  }
}

async function playEventSample(category, scheme, variant = 'primary') {
  await ensureAudioReady();
  const [dropBuf, chaffBuf, abBuf, turretBuf, shellBuf, hydBuf, c17TakeoffBuf] = await Promise.all([
    loadIngredient('BA_DropBomb'),
    loadIngredient('BA_Chaff_Trap'),
    loadIngredient('SFX_Afterburner'),
    loadIngredient('Turret_Impact_Light').catch(() => null),
    loadIngredient('SFX_BulletShell_Drop').catch(() => null),
    loadIngredient('BA_TurnHydraulic_Mechanic').catch(() => null),
    loadIngredient('US_C17_Turbine_NPC_TakeOff').catch(() => null),
  ]);

  if (category === 'touchdown') {
    if (scheme === '0') {
      setNowPlaying('[0 现役] slack 阶段当前静默无声（仅生成尘土 VFX，无接地沉顿音频）');
      return;
    }
    triggerTouchdownLayer(scheme, variant, dropBuf, 0);
    setNowPlaying(`[方案 ${scheme}] 载具接地沉顿 V3 · 零正弦土壤压缩 (${variant === 'heavy' ? '重装坦克/步战' : '轻车双顿'})`);
    return;
  }

  if (category === 'sling') {
    if (scheme === '0') {
      triggerUnhookLayer('0', variant, {}, 0);
      setNowPlaying(`[0 现役] 吊钩弹脱 (${variant === 'double' ? 'CH-47 双钩' : '纯正弦门铃基线'})`);
      return;
    }
    const needTouchdown = variant !== 'unhook_only';
    if (needTouchdown) {
      triggerTouchdownLayer(scheme, variant === 'double' ? 'medium' : 'heavy', dropBuf, 0);
    }
    triggerUnhookLayer(scheme, variant, { dropBuf, chaffBuf, turretBuf, shellBuf }, needTouchdown ? 0.23 : 0);
    const desc = needTouchdown ? '接地沉顿 → 零正弦实录弹脱' : '纯实录机械弹脱瞬间';
    setNowPlaying(`[方案 ${scheme}] 吊钩弹脱 V3 (${desc} · ${variant === 'double' ? 'CH-47 双钩' : 'CH-53 单钩'})`);
    return;
  }

  if (category === 'ramp') {
    if (scheme === '0') {
      playOneShotBuffer(staticBuffers.v1Ramp, { gain: 0.65, rate: 0.96 });
      setNowPlaying('[0 现役] MH-47G 尾舱放车 (180Hz 正弦导轨)');
      return;
    }
    const rBuf = scheme === 'B' ? staticBuffers.v3RampB : scheme === 'C' ? staticBuffers.v3RampC : staticBuffers.v3RampA;
    const gMul = scheme === 'B' ? 1.22 : scheme === 'C' ? 0.86 : 1.0;
    playOneShotBuffer(rBuf, { gain: 0.64 * gMul });
    if (hydBuf && scheme !== 'C') {
      playOneShotBuffer(hydBuf, {
        gain: 0.56 * gMul,
        offset: 0.0,
        duration: 0.28,
        hpfHz: 240,
        lpfHz: 2200,
        fadeIn: 0.015,
        fadeOut: 0.08,
      });
    }
    playOneShotBuffer(dropBuf, { gain: 0.34 * gMul, rate: 0.74, offset: 0.0, duration: 0.14, delay: 0.19, lpfHz: 1400 });
    setNowPlaying(`[方案 ${scheme}] MH-47G 实录液压滑轨 + 前后轮双顿着地`);
    return;
  }

  if (category === 'tilt') {
    const toHover = variant !== 'to_cruise';
    if (scheme === '0') {
      playOneShotBuffer(staticBuffers.v1Ramp, { gain: 0.58, rate: 1.18, offset: 0, duration: 0.23 });
      setNowPlaying('[0 现役] 鱼鹰倾转 (0.23s 截断且 direction 参数未匹配)');
      return;
    }
    const tBuf = scheme === 'B'
      ? (toHover ? staticBuffers.v3TiltHoverB : staticBuffers.v3TiltCruiseB)
      : (toHover ? staticBuffers.v3TiltHoverA : staticBuffers.v3TiltCruiseA);
    const dur = scheme === 'C' ? 1.35 : 1.85;
    const gMul = scheme === 'B' ? 1.20 : scheme === 'C' ? 0.84 : 1.0;
    playOneShotBuffer(tBuf, { gain: 0.50 * gMul, duration: dur });
    if (hydBuf) {
      playOneShotBuffer(hydBuf, {
        gain: 0.68 * gMul,
        rate: toHover ? 1.08 : 0.84,
        rateEnd: toHover ? 0.84 : 1.12,
        offset: 0.0,
        duration: dur * 0.92,
        hpfHz: 180,
        lpfHz: toHover ? 2400 : 3400,
        fadeIn: 0.04,
        fadeOut: 0.15,
      });
    }
    playOneShotBuffer(abBuf, {
      gain: 0.16 * gMul,
      rate: toHover ? 0.80 : 1.10,
      offset: 0.0,
      duration: dur * 0.85,
      lpfHz: toHover ? 1550 : 3200,
      fadeIn: 0.05,
      fadeOut: 0.22,
    });
    setNowPlaying(`[方案 ${scheme}] 鱼鹰短舱倾转 V3 · ${dur}s (${toHover ? '0°→90° 切悬停' : '90°→0° 切平飞'})`);
    return;
  }

  if (category === 'downwash') {
    stopMission();
    stopEngineVoice();
    const slugMap = { ch53: 'US_CH53K', ch47: 'US_Ch47', v22: 'US_MV-22_b' };
    const sl = slugMap[variant] || 'US_CH53K';
    const dwBuf = getDownwashBufForSlug(scheme, sl);
    stopDownwashVoice();
    const now = audioCtx.currentTime;
    const gVal = clamp((scheme === 'B' ? 0.34 : scheme === 'C' ? 0.15 : 0.24) * getDistScale(), 0.02, 0.48);
    const src = audioCtx.createBufferSource();
    src.buffer = dwBuf;
    src.loop = true;
    const gNode = audioCtx.createGain();
    gNode.gain.setValueAtTime(0.0001, now);
    gNode.gain.linearRampToValueAtTime(gVal, now + 0.18);
    src.connect(gNode);
    gNode.connect(mixInput);
    src.start(now);
    activeDownwashVoice = { buf: dwBuf, src, gain: gNode };
    setNowPlaying(`[方案 ${scheme}] 旋翼贴地扫尘下洗底床 (${variant.toUpperCase()} · Space 停止)`);
    return;
  }

  if (category === 'airdrop_fw') {
    const isC17 = variant !== 'c130_drop';
    if (scheme === '0') {
      playOneShotBuffer(dropBuf, { gain: 0.30, offset: 0.0, duration: 0.25 });
      setNowPlaying(`[0 现役] 固定翼空投基线 (${isC17 ? 'C-17' : 'C-130'})`);
      return;
    }
    const gMul = scheme === 'B' ? 1.22 : scheme === 'C' ? 0.86 : 1.0;
    triggerUnhookLayer(scheme, isC17 ? 'unhook_only' : 'double', { dropBuf, chaffBuf, turretBuf, shellBuf }, 0);
    playOneShotBuffer(chaffBuf, { gain: 0.32 * gMul, offset: 0.0, duration: 0.055, delay: 0.24 });
    playOneShotBuffer(staticBuffers.billow, { gain: 0.56 * gMul, rate: isC17 ? 0.92 : 1.02, delay: 0.26 });
    if (isC17 && c17TakeoffBuf && scheme !== 'C') {
      playOneShotBuffer(c17TakeoffBuf, {
        gain: 0.42 * gMul,
        offset: 0.0,
        duration: 2.8,
        delay: 0.55,
        lpfHz: 4800,
        fadeIn: 0.18,
        fadeOut: 0.45,
      });
    }
    triggerTouchdownLayer(scheme, isC17 ? 'heavy' : 'medium', dropBuf, 1.35);
    setNowPlaying(`[方案 ${scheme}] ${isC17 ? 'C-17A 重型抛伞 + 起飞爬升实录 + 落地沉顿' : 'C-130J 双件连投 + 主伞充气'}`);
  }
}

function stopMission() {
  if (missionTimerId) {
    clearInterval(missionTimerId);
    missionTimerId = null;
  }
  state.missionPlayingId = null;
  document.querySelectorAll('.mission-card').forEach((el) => el.classList.remove('playing'));
}

async function fireMissionStageEvent(evType, scheme) {
  const [dropBuf, chaffBuf, abBuf, turretBuf, shellBuf, hydBuf, c17TakeoffBuf] = await Promise.all([
    loadIngredient('BA_DropBomb'),
    loadIngredient('BA_Chaff_Trap'),
    loadIngredient('SFX_Afterburner'),
    loadIngredient('Turret_Impact_Light').catch(() => null),
    loadIngredient('SFX_BulletShell_Drop').catch(() => null),
    loadIngredient('BA_TurnHydraulic_Mechanic').catch(() => null),
    loadIngredient('US_C17_Turbine_NPC_TakeOff').catch(() => null),
  ]);

  if (evType === 'touchdown_heavy') triggerTouchdownLayer(scheme, 'heavy', dropBuf, 0);
  else if (evType === 'touchdown_medium') triggerTouchdownLayer(scheme, 'medium', dropBuf, 0);
  else if (evType === 'sling_ch53' || evType === 'sling_v22') {
    triggerUnhookLayer(scheme, 'unhook_only', { dropBuf, chaffBuf, turretBuf, shellBuf }, 0);
  } else if (evType === 'sling_ch47_double') {
    triggerUnhookLayer(scheme, 'double', { dropBuf, chaffBuf, turretBuf, shellBuf }, 0);
  } else if (evType === 'ramp_mh47') {
    await playEventSample('ramp', scheme, 'primary');
  } else if (evType === 'tilt_to_hover') {
    await playEventSample('tilt', scheme, 'to_hover');
  } else if (evType === 'tilt_to_cruise') {
    await playEventSample('tilt', scheme, 'to_cruise');
  } else if (evType === 'airdrop_release_c17' || evType === 'airdrop_release_c130') {
    const isC17 = evType === 'airdrop_release_c17';
    triggerUnhookLayer(scheme, isC17 ? 'unhook_only' : 'double', { dropBuf, chaffBuf, turretBuf, shellBuf }, 0);
    playOneShotBuffer(chaffBuf, { gain: 0.30, offset: 0.0, duration: 0.055, delay: 0.30 });
    playOneShotBuffer(staticBuffers.billow, { gain: 0.54, rate: isC17 ? 0.92 : 1.02, delay: 0.32 });
  } else if (evType === 'c17_takeoff_climb' && c17TakeoffBuf && scheme !== '0') {
    playOneShotBuffer(c17TakeoffBuf, { gain: 0.44, offset: 0.0, duration: 3.1, lpfHz: 5200, fadeIn: 0.16, fadeOut: 0.45 });
  } else if (evType === 'ab_boost' && abBuf) {
    playOneShotBuffer(abBuf, { gain: 0.25, offset: 0.0, duration: 1.6, lpfHz: 3200, fadeIn: 0.1, fadeOut: 0.3 });
  }
}

async function startMission(missionId) {
  const m = MISSIONS.find((x) => x.id === missionId);
  if (!m) return;
  stopAllAudio(false);
  await ensureAudioReady();
  await Promise.all([
    loadVehicleLoop(m.slug),
    loadIngredient('BA_DropBomb'),
    loadIngredient('BA_Chaff_Trap'),
    loadIngredient('SFX_Afterburner'),
    loadIngredient('Turret_Impact_Light').catch(() => null),
    loadIngredient('SFX_BulletShell_Drop').catch(() => null),
    loadIngredient('BA_TurnHydraulic_Mechanic').catch(() => null),
    loadIngredient('US_C17_Turbine_NPC_TakeOff').catch(() => null),
  ]);

  state.missionPlayingId = m.id;
  state.selectedSlug = m.slug;
  renderModelAndStateButtons();
  document.querySelectorAll('.mission-card').forEach((el) => el.classList.toggle('playing', el.dataset.missionId === m.id));

  const stageRow = document.getElementById('missionStagesRow');
  stageRow.innerHTML = m.stages.map((st, idx) => `<span class="tl-stage-chip" data-st-idx="${idx}">${st.label}</span>`).join('');

  const firedEvents = new Set();
  const startMs = performance.now();

  const tick = async () => {
    if (state.missionPlayingId !== m.id) return;
    const elapsedSec = (performance.now() - startMs) / 1000;
    if (elapsedSec >= m.totalSec) {
      stopMission();
      stopEngineVoice();
      stopDownwashVoice();
      document.getElementById('missionProgressFill').style.width = '100%';
      document.getElementById('missionClockText').textContent = `${m.totalSec.toFixed(1)}s / ${m.totalSec.toFixed(1)}s`;
      document.getElementById('missionStatusText').textContent = `${m.title} 演练结束`;
      setNowPlaying(`演练完成：${m.title}（可切换 0 / A / B / C 再对比）`);
      return;
    }

    const pct = Math.min(100, (elapsedSec / m.totalSec) * 100);
    document.getElementById('missionProgressFill').style.width = `${pct.toFixed(1)}%`;
    document.getElementById('missionClockText').textContent = `${elapsedSec.toFixed(1)}s / ${m.totalSec.toFixed(1)}s`;

    let curIdx = 0;
    for (let i = 0; i < m.stages.length; i += 1) {
      if (elapsedSec >= m.stages[i].start && elapsedSec < m.stages[i].end) {
        curIdx = i;
        break;
      }
    }
    const st = m.stages[curIdx];
    state.selectedFs = st.fs;
    state.tiltDeg = st.tiltDeg;
    stageRow.querySelectorAll('.tl-stage-chip').forEach((c, idx) => c.classList.toggle('active', idx === curIdx));
    document.getElementById('missionStatusText').textContent = `${m.title} · [${st.label}] (${SCHEME_LABELS[state.scheme]})`;

    const p = computeCandidateMotion(state.scheme, m.slug, st.fs, {
      throttle: st.throttle,
      downwash: st.downwash,
      tiltDeg: st.tiltDeg,
    });
    syncSlidersFromParams(p);
    await startOrUpdateEnginePreview({ slug: m.slug, fs: st.fs, forceParams: p });
    setNowPlaying(`演练中 [${SCHEME_LABELS[state.scheme]}]：${m.title} → ${st.label}`);

    const evList = st.events || [];
    for (let ei = 0; ei < evList.length; ei += 1) {
      const evObj = evList[ei];
      const key = `${curIdx}:${ei}`;
      if (elapsedSec >= evObj.at && !firedEvents.has(key)) {
        firedEvents.add(key);
        fireMissionStageEvent(evObj.type, state.scheme);
      }
    }
  };

  tick();
  missionTimerId = setInterval(tick, 90);
}

function getGovernedMixVoices() {
  const m1 = computeCandidateMotion(state.scheme, 'US_CH53K', 'rotor_hover_deliver');
  const m2 = computeCandidateMotion(state.scheme, 'US_Ch47', 'rotor_approach');
  const m3 = computeCandidateMotion(state.scheme, 'US_MV-22_b', 'tiltrotor_transition', { tiltDeg: 45 });
  return [
    { label: 'CH-53K #1 (限额1/3)', slug: 'US_CH53K', gain: m1.gain * 0.62, lpf: m1.filterHz, rate: m1.rate, color: '#f0d372' },
    { label: 'CH-47F #2 (限额2/3)', slug: 'US_Ch47', gain: m2.gain * 0.56, lpf: m2.filterHz, rate: m2.rate, color: '#f0d372' },
    { label: 'MV-22B #3 (限额3/3)', slug: 'US_MV-22_b', gain: m3.gain * 0.56, lpf: m3.filterHz, rate: m3.rate, color: '#f0d372' },
    { label: 'M1A2 坦克 (地面保底)', slug: 'US_M1A2', gain: 0.44, lpf: 14000, rate: 1.08, color: '#5cc8a1' },
    { label: 'AH-64D 阿帕奇 (旋翼保底)', slug: 'US_AH64D', gain: 0.36, lpf: 11000, rate: 1.04, color: '#5cc8a1' },
    { label: 'F-16 战机 (空战保底)', slug: 'US_F16block52', gain: 0.42, lpf: 4800, rate: 1.09, color: '#7fb3ff' },
  ];
}

function renderMixBars() {
  const makeRows = (arr) => arr.map((v) => {
    const pct = Math.round(clamp(v.gain / 0.55, 0, 1) * 100);
    return `
      <div class="vb-row">
        <span>${v.label}</span>
        <div class="vb-track"><div class="vb-fill" style="width:${pct}%;background:${v.color};"></div></div>
        <span class="mono" style="text-align:right;color:${v.gain > 0 ? '#dfe6f2' : '#f06565'}">${v.gain > 0 ? v.gain.toFixed(2) : '挤哑'}</span>
      </div>
    `;
  }).join('');
  document.getElementById('mixBarsLegacy').innerHTML = makeRows(MIX_LEGACY_VOICES);
  document.getElementById('mixBarsGov').innerHTML = makeRows(getGovernedMixVoices());
}

async function playMixScenario(mode) {
  stopAllAudio(false);
  await ensureAudioReady();
  const voices = mode === 'legacy' ? MIX_LEGACY_VOICES.filter((v) => v.slug) : getGovernedMixVoices();
  const bufs = await Promise.all(voices.map((v) => loadVehicleLoop(v.slug)));
  state.mixPlayingMode = mode;
  const now = audioCtx.currentTime;
  const distGain = getDistScale();
  const dur = 5.0;

  voices.forEach((v, idx) => {
    const src = audioCtx.createBufferSource();
    src.buffer = bufs[idx];
    src.loop = true;
    src.playbackRate.value = v.rate || 1.0;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = v.lpf || 8000;
    const gNode = audioCtx.createGain();
    const target = clamp(v.gain * distGain, 0.01, 0.72);
    gNode.gain.setValueAtTime(0.0001, now);
    gNode.gain.linearRampToValueAtTime(target, now + 0.18);
    gNode.gain.setValueAtTime(target, now + dur - 0.35);
    gNode.gain.linearRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(gNode);
    gNode.connect(mixInput);
    const item = { src, gNode };
    activeTempNodes.add(item);
    src.onended = () => {
      activeTempNodes.delete(item);
      try { src.disconnect(); filter.disconnect(); gNode.disconnect(); } catch {}
    };
    src.start(now, (idx * 0.41) % Math.max(0.5, bufs[idx].duration - 0.1), dur + 0.05);
  });

  const tid = setTimeout(() => {
    if (state.mixPlayingMode === mode) {
      state.mixPlayingMode = null;
      setNowPlaying('混战声部对比播放结束');
    }
  }, dur * 1000 + 80);
  mixTimeoutIds.push(tid);
  setNowPlaying(mode === 'legacy'
    ? '对照试听 [旧版无治理]：仅听到 5 架运输机混合轰鸣，M1A2/AH-64D/F-16 全部被挤哑'
    : `优化试听 [SCAV-104 治理 · ${SCHEME_LABELS[state.scheme]}]：3 架运输机 + M1A2 + AH-64D + F-16 清晰分层`);
}

function stopAllAudio(updateLabel = true) {
  stopMission();
  stopEngineVoice();
  stopDownwashVoice();
  mixTimeoutIds.forEach((t) => clearTimeout(t));
  mixTimeoutIds = [];
  state.mixPlayingMode = null;
  const now = audioCtx ? audioCtx.currentTime : 0;
  for (const item of [...activeTempNodes]) {
    try {
      item.gNode.gain.cancelScheduledValues(now);
      item.gNode.gain.setValueAtTime(0.0001, now);
      item.src.stop(now + 0.02);
    } catch {}
  }
  activeTempNodes.clear();
  if (updateLabel) setNowPlaying('已停止全部声音');
}

function startScopeLoop() {
  const canvas = document.getElementById('scopeCanvas');
  const g2d = canvas.getContext('2d');
  const timeData = new Float32Array(analyser.fftSize);
  const freqData = new Uint8Array(analyser.frequencyBinCount);
  const peakDbEl = document.getElementById('peakDb');
  const peakFillEl = document.getElementById('peakFill');
  const clipLampEl = document.getElementById('clipLamp');
  let clipUntil = 0;

  const draw = () => {
    analyser.getFloatTimeDomainData(timeData);
    analyser.getByteFrequencyData(freqData);
    let peak = 0;
    for (let i = 0; i < timeData.length; i += 1) {
      const a = Math.abs(timeData[i]);
      if (a > peak) peak = a;
    }
    const db = peak > 1e-5 ? 20 * Math.log10(peak) : -Infinity;
    peakDbEl.textContent = Number.isFinite(db) ? `${db.toFixed(1)} dB` : '-∞ dB';
    const pct = clamp(((db + 48) / 48) * 100, 0, 100);
    peakFillEl.style.width = `${pct}%`;

    const nowMs = performance.now();
    if (peak >= 0.96) clipUntil = nowMs + 700;
    clipLampEl.classList.toggle('hot', nowMs < clipUntil);

    const w = canvas.width;
    const h = canvas.height;
    g2d.fillStyle = '#06080c';
    g2d.fillRect(0, 0, w, h);

    const barCount = 48;
    const bw = w / barCount;
    for (let b = 0; b < barCount; b += 1) {
      const bin = Math.min(freqData.length - 1, Math.floor(Math.pow(b / barCount, 1.65) * (freqData.length * 0.55)));
      const amp = freqData[bin] / 255;
      const bh = amp * (h * 0.45);
      g2d.fillStyle = b < 14 ? 'rgba(92, 200, 161, 0.52)' : b < 32 ? 'rgba(240, 211, 114, 0.55)' : 'rgba(127, 179, 255, 0.55)';
      g2d.fillRect(b * bw + 1, h - bh, Math.max(2, bw - 2), bh);
    }

    g2d.strokeStyle = 'rgba(255,255,255,0.08)';
    g2d.beginPath();
    g2d.moveTo(0, h * 0.28);
    g2d.lineTo(w, h * 0.28);
    g2d.stroke();

    g2d.strokeStyle = peak >= 0.96 ? '#f06565' : '#f0d372';
    g2d.lineWidth = 1.6;
    g2d.beginPath();
    const step = timeData.length / w;
    for (let x = 0; x < w; x += 1) {
      const v = timeData[Math.floor(x * step)] || 0;
      const y = (0.28 - clamp(v, -1, 1) * 0.24) * h;
      if (x === 0) g2d.moveTo(x, y);
      else g2d.lineTo(x, y);
    }
    g2d.stroke();
    window.requestAnimationFrame(draw);
  };
  window.requestAnimationFrame(draw);
}

function drawWaveformCanvas(canvas, buf, color) {
  if (!canvas || !buf) return;
  const g = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  g.fillStyle = '#090c11';
  g.fillRect(0, 0, w, h);
  const data = buf.getChannelData(0);
  const bins = Math.floor(w / 4);
  const step = Math.max(1, Math.floor(data.length / bins));
  const mid = h / 2;
  g.fillStyle = color;
  for (let b = 0; b < bins; b += 1) {
    let pk = 0;
    const s = b * step;
    const e = Math.min(data.length, s + step);
    for (let i = s; i < e; i += 1) {
      const a = Math.abs(data[i]);
      if (a > pk) pk = a;
    }
    const bh = Math.max(2, pk * (h * 0.86));
    g.fillRect(b * 4 + 0.5, mid - bh / 2, 2.5, bh);
  }
}

function drawMiniWaveforms() {
  if (!staticBuffers.v3SnapA) return;
  const is0 = state.scheme === '0';
  drawWaveformCanvas(document.getElementById('wave-sling'), is0 ? staticBuffers.v1Sling : staticBuffers.v3SnapA, is0 ? '#f06565' : '#f0d372');
  drawWaveformCanvas(document.getElementById('wave-touchdown'), staticBuffers.v3TouchHeavyA, is0 ? '#465063' : '#5cc8a1');
  drawWaveformCanvas(document.getElementById('wave-ramp'), is0 ? staticBuffers.v1Ramp : staticBuffers.v3RampA, is0 ? '#f06565' : '#7fb3ff');
  drawWaveformCanvas(document.getElementById('wave-tilt'), is0 ? staticBuffers.v1Ramp : staticBuffers.v3TiltHoverA, is0 ? '#f06565' : '#ffb800');
  drawWaveformCanvas(document.getElementById('wave-downwash'), is0 ? staticBuffers.v1Downwash : staticBuffers.dwCh53, is0 ? '#f06565' : '#5cc8a1');
  drawWaveformCanvas(document.getElementById('wave-airdrop_fw'), staticBuffers.billow, is0 ? '#f06565' : '#7fb3ff');
}

function renderMissions() {
  const grid = document.getElementById('missionGrid');
  grid.innerHTML = MISSIONS.map((m) => `
    <div class="mission-card ${state.missionPlayingId === m.id ? 'playing' : ''}" data-mission-id="${m.id}">
      <div class="mission-head">
        <span class="mission-title">${m.title}</span>
        <span class="mission-sub">${m.totalSec}s</span>
      </div>
      <p class="event-note">${m.sub}</p>
      <button type="button" class="btn btn-primary btn-sm" data-play-mission="${m.id}">▶ 一键完整演练</button>
    </div>
  `).join('');
  grid.querySelectorAll('[data-play-mission]').forEach((btn) => {
    btn.addEventListener('click', () => startMission(btn.dataset.playMission));
  });
}

function renderModelAndStateButtons() {
  const meta = getModelMeta(state.selectedSlug);
  const validStates = meta.isFixedWing ? FIXED_WING_STATES : meta.isTilt ? TILT_STATES : ROTOR_STATES;
  if (!validStates.some((s) => s.id === state.selectedFs)) {
    state.selectedFs = validStates[Math.min(2, validStates.length - 1)].id;
  }

  const mSel = document.getElementById('modelSelector');
  mSel.innerHTML = MODELS.map((m) => `
    <button type="button" class="btn btn-sm ${m.slug === state.selectedSlug ? 'is-active' : ''}" data-pick-model="${m.slug}">
      ${m.label} <span style="font-weight:400;opacity:0.78">(${m.sub})</span>
    </button>
  `).join('');
  mSel.querySelectorAll('[data-pick-model]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedSlug = btn.dataset.pickModel;
      renderModelAndStateButtons();
      syncSlidersFromParams();
      if (state.enginePlaying) startOrUpdateEnginePreview();
    });
  });

  const sSel = document.getElementById('stateSelector');
  sSel.innerHTML = validStates.map((s) => `
    <button type="button" class="btn btn-sm ${s.id === state.selectedFs ? 'is-active' : ''}" data-pick-fs="${s.id}">
      ${s.label}
    </button>
  `).join('');
  sSel.querySelectorAll('[data-pick-fs]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedFs = btn.dataset.pickFs;
      if (state.selectedFs === 'tiltrotor_cruise') state.tiltDeg = 0;
      else if (state.selectedFs === 'tiltrotor_hover_deliver') state.tiltDeg = 90;
      else if (state.selectedFs === 'tiltrotor_transition') state.tiltDeg = 45;
      else if (state.selectedFs === 'tiltrotor_egress') state.tiltDeg = 18;
      renderModelAndStateButtons();
      syncSlidersFromParams();
      if (state.enginePlaying) startOrUpdateEnginePreview();
    });
  });

  document.getElementById('tiltRow').style.opacity = meta.isTilt ? '1' : '0.42';
  document.getElementById('tuneTilt').disabled = !meta.isTilt;
}

function syncTelemetryDisplay(p) {
  const meta = getModelMeta(state.selectedSlug);
  document.getElementById('teleSource').textContent = meta.sourceName;
  document.getElementById('teleLpf').textContent = `${p.filterHz} Hz`;
  document.getElementById('teleRate').textContent = `${p.rate.toFixed(3)}×`;
  document.getElementById('teleGain').textContent = `${p.gain.toFixed(2)} / ${Math.round((p.downwashMix ?? 0) * 100)}%`;
}

function syncSlidersFromParams(overrideParams = null) {
  const p = overrideParams || getActiveParams();
  document.getElementById('tuneLpf').value = String(p.filterHz);
  document.getElementById('tuneLpfVal').textContent = `${p.filterHz} Hz`;
  document.getElementById('tuneRate').value = String(p.rate);
  document.getElementById('tuneRateVal').textContent = `${p.rate.toFixed(3)}×`;
  document.getElementById('tuneGain').value = String(p.gain);
  document.getElementById('tuneGainVal').textContent = p.gain.toFixed(2);
  const dw = p.downwashMix ?? 0;
  document.getElementById('tuneDownwash').value = String(dw);
  document.getElementById('tuneDownwashVal').textContent = `${Math.round(dw * 100)}%`;
  document.getElementById('tuneTilt').value = String(state.tiltDeg);
  document.getElementById('tuneTiltVal').textContent = `${state.tiltDeg}°`;
  syncTelemetryDisplay(p);
}

function renderEventCards() {
  const grid = document.getElementById('eventsGrid');
  grid.innerHTML = EVENT_CARDS.map((ev) => {
    const varBtns = ev.variants.map((v, idx) => `
      <button type="button" class="btn btn-sm ${idx === 0 ? 'is-active' : ''}" data-ev-var="${ev.id}:${v.k}">${v.label}</button>
    `).join('');
    return `
      <div class="event-card" data-ev-card="${ev.id}">
        <div class="event-top">
          <div>
            <h3>${ev.title}</h3>
            <p class="event-note">${ev.note}</p>
          </div>
        </div>
        <canvas class="wave-mini" id="wave-${ev.id}" width="600" height="88"></canvas>
        <div class="ab-btn-row" data-var-group="${ev.id}">${varBtns}</div>
        <div class="ab-btn-row">
          <button type="button" class="btn btn-sm" data-play-ev="${ev.id}:0">▶ 0 现役</button>
          <button type="button" class="btn btn-rec btn-sm" data-play-ev="${ev.id}:A">▶ ★A 实录混编</button>
          <button type="button" class="btn btn-primary btn-sm" data-play-ev="${ev.id}:B">▶ B 重工冲击</button>
          <button type="button" class="btn btn-sm" data-play-ev="${ev.id}:C">▶ C 公共短扣</button>
        </div>
      </div>
    `;
  }).join('');

  const activeVariants = {
    sling: 'primary',
    touchdown: 'heavy',
    ramp: 'primary',
    tilt: 'to_hover',
    downwash: 'ch53',
    airdrop_fw: 'c17_drop',
  };
  grid.querySelectorAll('[data-ev-var]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [cat, vKey] = btn.dataset.evVar.split(':');
      activeVariants[cat] = vKey;
      btn.parentElement.querySelectorAll('[data-ev-var]').forEach((b) => b.classList.toggle('is-active', b === btn));
    });
  });

  grid.querySelectorAll('[data-play-ev]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [cat, sch] = btn.dataset.playEv.split(':');
      playEventSample(cat, sch, activeVariants[cat]);
    });
  });
}

function renderIngredientStrip() {
  const host = document.getElementById('rawIngredientStrip');
  if (!host) return;
  host.innerHTML = Object.values(REAL_AUDIO_INGREDIENTS).map((item) => `
    <div class="ing-chip">
      <div class="ing-head">
        <strong>${item.key}</strong>
        <span class="badge ${item.inPublicManifest ? 'badge-A' : 'badge-B'}">${item.inPublicManifest ? '已入公共包' : '正式库试听'}</span>
      </div>
      <p class="event-note">${item.note}</p>
      <button type="button" class="btn btn-sm" data-play-ing="${item.key}">▶ 试听已去静音切片 (${item.sliceDurSec.toFixed(2)}s)</button>
    </div>
  `).join('');
  host.querySelectorAll('[data-play-ing]').forEach((btn) => {
    btn.addEventListener('click', () => playRawIngredientSample(btn.dataset.playIng));
  });
}

function setGlobalScheme(scheme) {
  state.scheme = scheme;
  document.querySelectorAll('#globalSchemeGroup [data-scheme]').forEach((b) => b.classList.toggle('active', b.dataset.scheme === scheme));
  document.querySelectorAll('[data-scheme-card]').forEach((c) => c.classList.toggle('active', c.dataset.schemeCard === scheme));
  syncSlidersFromParams();
  renderMixBars();
  drawMiniWaveforms();
  if (state.enginePlaying && !state.missionPlayingId) {
    startOrUpdateEnginePreview();
  }
  if (activeDownwashVoice && !state.enginePlaying && !state.missionPlayingId) {
    playEventSample('downwash', scheme, 'ch53');
  }
}

function updatePickSummary() {
  const { engine, events, downwash } = state.picks;
  const same = engine === events && events === downwash;
  const txt = same
    ? `当前锁定：全套方案 ${engine} (${SCHEME_LABELS[engine]})`
    : `当前混搭：引擎[${engine}] + 事件[${events}] + 下洗[${downwash}]`;
  document.getElementById('pickSummaryText').textContent = txt;
}

function bindEvents() {
  document.getElementById('masterVol').addEventListener('input', (e) => {
    const v = Number(e.target.value) / 100;
    state.masterVol = v;
    document.getElementById('masterVolVal').textContent = `${Math.round(v * 100)}%`;
    if (masterGain && audioCtx) masterGain.gain.setTargetAtTime(v, audioCtx.currentTime, 0.02);
  });

  document.querySelectorAll('#distPresetGroup [data-dist]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.distMeters = Number(btn.dataset.dist) || 120;
      document.querySelectorAll('#distPresetGroup [data-dist]').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.enginePlaying) startOrUpdateEnginePreview();
    });
  });

  document.querySelectorAll('#compGroup [data-comp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.compEnabled = btn.dataset.comp === 'on';
      document.querySelectorAll('#compGroup [data-comp]').forEach((b) => b.classList.toggle('active', b === btn));
      rewireBus();
    });
  });

  document.querySelectorAll('#globalSchemeGroup [data-scheme]').forEach((btn) => {
    btn.addEventListener('click', () => setGlobalScheme(btn.dataset.scheme));
  });
  document.querySelectorAll('[data-scheme-card]').forEach((card) => {
    card.addEventListener('click', () => setGlobalScheme(card.dataset.schemeCard));
  });

  document.getElementById('playEngineBtn').addEventListener('click', () => {
    stopMission();
    startOrUpdateEnginePreview().then(() => {
      setNowPlaying(`引擎持续试听 [${SCHEME_LABELS[state.scheme]}]：${state.selectedSlug} · ${state.selectedFs}`);
    });
  });
  document.getElementById('stopEngineBtn').addEventListener('click', () => {
    stopEngineVoice();
    stopDownwashVoice();
    setNowPlaying('已停止手动引擎试听');
  });
  document.getElementById('stopMissionBtn').addEventListener('click', () => {
    stopMission();
    stopEngineVoice();
    stopDownwashVoice();
    setNowPlaying('已停止全流程演练');
  });
  document.getElementById('resetTuneBtn').addEventListener('click', () => {
    delete state.tuneOverrides[`${state.scheme}|${state.selectedSlug}|${state.selectedFs}`];
    syncSlidersFromParams();
    if (state.enginePlaying) startOrUpdateEnginePreview();
    showToast('已恢复当前方案默认调音参数');
  });

  const onTuneInput = () => {
    const key = `${state.scheme}|${state.selectedSlug}|${state.selectedFs}`;
    const lpf = Number(document.getElementById('tuneLpf').value);
    const rate = Number(document.getElementById('tuneRate').value);
    const gain = Number(document.getElementById('tuneGain').value);
    const downwash = Number(document.getElementById('tuneDownwash').value);
    state.tiltDeg = Number(document.getElementById('tuneTilt').value);
    state.tuneOverrides[key] = { lpf, rate, gain, downwash };
    document.getElementById('tuneLpfVal').textContent = `${lpf} Hz`;
    document.getElementById('tuneRateVal').textContent = `${rate.toFixed(3)}×`;
    document.getElementById('tuneGainVal').textContent = gain.toFixed(2);
    document.getElementById('tuneDownwashVal').textContent = `${Math.round(downwash * 100)}%`;
    document.getElementById('tuneTiltVal').textContent = `${state.tiltDeg}°`;
    syncTelemetryDisplay(getActiveParams());
    if (state.enginePlaying) startOrUpdateEnginePreview();
  };
  ['tuneLpf', 'tuneRate', 'tuneGain', 'tuneDownwash', 'tuneTilt'].forEach((id) => {
    document.getElementById(id).addEventListener('input', onTuneInput);
  });

  document.getElementById('playMixLegacyBtn').addEventListener('click', () => playMixScenario('legacy'));
  document.getElementById('playMixGovBtn').addEventListener('click', () => playMixScenario('governed'));

  document.getElementById('stopAllBtn').addEventListener('click', () => stopAllAudio(true));
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      stopAllAudio(true);
    }
  });

  document.querySelectorAll('[data-pick-group]').forEach((grp) => {
    const groupKey = grp.dataset.pickGroup;
    grp.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.picks[groupKey] = btn.dataset.pick;
        grp.querySelectorAll('[data-pick]').forEach((b) => b.classList.toggle('active', b === btn));
        updatePickSummary();
      });
    });
  });

  document.getElementById('applyAllPickedBtn').addEventListener('click', () => {
    setGlobalScheme(state.picks.engine);
    showToast(`已切换全局试听至方案 ${state.picks.engine}`);
  });

  document.getElementById('copyDecisionBtn').addEventListener('click', async () => {
    const p = getActiveParams();
    const text = [
      '运输机与脱钩音效试听拍板：',
      `- 引擎方案：${SCHEME_LABELS[state.picks.engine]}`,
      `- 事件(接地+脱钩/尾舱/倾转/空投)方案：${SCHEME_LABELS[state.picks.events]}`,
      `- 下洗底床方案：${SCHEME_LABELS[state.picks.downwash]}`,
      `- 当前参考微调 (${state.selectedSlug} · ${state.selectedFs})：LPF=${p.filterHz}Hz, Rate=${p.rate.toFixed(3)}x, Gain=${p.gain.toFixed(2)}, 下洗=${Math.round((p.downwashMix ?? 0) * 100)}%`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast('已复制选型结论与参数到剪贴板');
    } catch {
      window.prompt('复制以下选型结论：', text);
    }
  });
}

// 初始化页面
renderMissions();
renderModelAndStateButtons();
renderEventCards();
renderIngredientStrip();
renderMixBars();
syncSlidersFromParams();
updatePickSummary();
bindEvents();

// 暴露自动化校验与调试句柄
window.__ROTOR_AUDIO_LAB__ = {
  getState: () => ({
    scheme: state.scheme,
    distMeters: state.distMeters,
    selectedSlug: state.selectedSlug,
    selectedFs: state.selectedFs,
    enginePlaying: state.enginePlaying,
    missionPlayingId: state.missionPlayingId,
    mixPlayingMode: state.mixPlayingMode,
    decodedCount: decodedCache.size,
    audioState: audioCtx?.state || 'uninitialized',
    activeParams: getActiveParams(),
    picks: { ...state.picks },
  }),
  samplePeak: () => {
    if (!analyser) return { peak: 0, rms: 0 };
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let pk = 0;
    let sumSq = 0;
    for (let i = 0; i < buf.length; i += 1) {
      pk = Math.max(pk, Math.abs(buf[i]));
      sumSq += buf[i] * buf[i];
    }
    return { peak: Number(pk.toFixed(5)), rms: Number(Math.sqrt(sumSq / buf.length).toFixed(5)) };
  },
  playEventSample,
  playRawIngredientSample,
  startMission,
  setScheme: setGlobalScheme,
  stopAll: () => stopAllAudio(true),
  getDecodedSummary: () => Array.from(decodedCache.entries()).map(([k, buf]) => ({
    key: k,
    duration: Number((buf?.duration || 0).toFixed(4)),
    channels: buf?.numberOfChannels || 0,
    sampleRate: buf?.sampleRate || 0,
  })),
};
