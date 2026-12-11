/**
 * Scavenger 空运、吊运与固定翼伞降声学核心模块（方案 A · 实录重装机械混编 V3）。
 * - 与 载具空间音效.mjs 解耦以严守 frontend-arch-v1 模块体积上限，并保持零运行期 BiquadFilter 分配；
 * - 所有实录底料切片在解码阶段通过纯数值二阶滤波器一次性离线塑形（LPF/HPF/淡入淡出），运行期仅消耗 1 BufferSource + 1 Gain；
 * - 彻底移除正弦门铃谐波与静态降速发闷，提供接地沉顿、双钩错峰解扣、1.85s 双向倾转与 3 机型差分下洗气流。
 */

function clamp01(v) {
  return Math.min(1, Math.max(0, Number(v) || 0));
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, Number(v) || 0));
}

/**
 * 方案 A 在空运/脱钩事件中使用的正式库新增实录（会由 同步可玩运行资产.py 自动收集并同步至 public/assets/audio）。
 */
export const AIRLIFT_EVENT_REAL_CATALOG = Object.freeze({
  Turret_Impact_Light: '/media/3517335b6c125771a613444dace1a7b6920d0b56f7489fed6db433d075251193.ogg',
  SFX_BulletShell_Drop: '/media/a09a928f669bace68352ee533c85b18a838586cc699d11ac16fb2ff299d8c3da.ogg',
  BA_TurnHydraulic_Mechanic: '/media/7f60ae5d7144492f7df876a7368718bf5772b8a345ec5f8625c67fa24bd673cb.ogg',
  US_C17_Turbine_NPC_TakeOff: '/media/495abc550db1c112d1b9c108a087d4a2735dd27662f186d319a9b5d822d7c8b2.ogg',
});

export const AIRLIFT_PRELOAD_EXTRA_KEYS = Object.freeze([
  'Turret_Impact_Light',
  'SFX_BulletShell_Drop',
  'BA_TurnHydraulic_Mechanic',
  'US_C17_Turbine_NPC_TakeOff',
]);

export const AIRLIFT_DOWNWASH_PROFILES = Object.freeze({
  ch53: Object.freeze({ pulseHz: 14, gritWeight: 0.42, bassWeight: 1.12 }),
  ch47: Object.freeze({ pulseHz: 11, gritWeight: 0.36, bassWeight: 1.02 }),
  v22: Object.freeze({ pulseHz: 22, gritWeight: 0.48, bassWeight: 0.88 }),
});

function createDeterministicRng(seed = 0x5c4a7501) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 4294967296) * 2 - 1;
  };
}

export function finalizeOfflineAudioArray(data, sr, { loop = false, fadeInSec = 0.004, fadeOutSec = 0.022 } = {}) {
  const n = data.length;
  if (!n) return data;
  let mean = 0;
  for (let i = 0; i < n; i += 1) {
    mean += Number.isFinite(data[i]) ? data[i] : 0;
  }
  mean /= n;

  const fiLen = loop ? 0 : Math.min(Math.floor(n * 0.25), Math.max(0, Math.round(sr * fadeInSec)));
  const foLen = loop ? 0 : Math.min(Math.floor(n * 0.45), Math.max(0, Math.round(sr * fadeOutSec)));
  for (let i = 0; i < n; i += 1) {
    let v = (Number.isFinite(data[i]) ? data[i] : 0) - mean;
    if (fiLen > 0 && i < fiLen) {
      v *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fiLen);
    }
    if (foLen > 0 && i >= n - foLen) {
      const u = (n - 1 - i) / Math.max(1, foLen);
      v *= 0.5 - 0.5 * Math.cos(Math.PI * u);
    }
    if (v > 0.95) v = 0.95;
    else if (v < -0.95) v = -0.95;
    data[i] = v;
  }
  return data;
}

function applyBiquadFilterArray(samples, sr, type, cutoffHz, q = Math.SQRT1_2) {
  const f0 = Math.max(20, Math.min(sr * 0.45, Number(cutoffHz) || 1000));
  const w0 = (2 * Math.PI * f0) / sr;
  const cosW = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.max(0.25, q));
  const a0 = 1 + alpha;

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  if (type === 'lowpass') {
    b0 = (1 - cosW) * 0.5;
    b1 = 1 - cosW;
    b2 = b0;
  } else if (type === 'highpass') {
    b0 = (1 + cosW) * 0.5;
    b1 = -(1 + cosW);
    b2 = b0;
  }
  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = (-2 * cosW) / a0;
  const na2 = (1 - alpha) / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const x0 = samples[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    samples[i] = y0;
  }
  return samples;
}

/**
 * 离线从已切除前置静音的实录 AudioBuffer 派生单声道短切片并完成滤波/包络/峰值归一化。
 * 保证运行期直接通过 1 BufferSource + 1 GainNode 播放，严格维持 biquadFilters=0。
 */
export function deriveShapedAudioSlice(ctx, srcBuf, {
  startSec = 0,
  durationSec = 0.25,
  lpfHz = null,
  hpfHz = null,
  fadeInSec = 0.002,
  fadeOutSec = 0.04,
  normalizePeak = null,
} = {}) {
  if (!ctx?.createBuffer || !srcBuf || !srcBuf.length) return null;
  const sr = Number(srcBuf.sampleRate) || 48000;
  const chCount = Math.max(1, srcBuf.numberOfChannels || 1);
  const startIdx = Math.max(0, Math.min(srcBuf.length - 1, Math.round(sr * Math.max(0, startSec))));
  const reqLen = Math.max(64, Math.round(sr * Math.max(0.02, durationSec)));
  const outLen = Math.min(srcBuf.length - startIdx, reqLen);
  if (outLen < 32) return null;

  const work = new Float32Array(outLen);
  const invCh = 1 / chCount;
  for (let c = 0; c < chCount; c += 1) {
    const chData = srcBuf.getChannelData(c);
    for (let i = 0; i < outLen; i += 1) {
      work[i] += chData[startIdx + i] * invCh;
    }
  }

  if (Number.isFinite(hpfHz) && hpfHz > 20) {
    applyBiquadFilterArray(work, sr, 'highpass', hpfHz);
  }
  if (Number.isFinite(lpfHz) && lpfHz > 40) {
    applyBiquadFilterArray(work, sr, 'lowpass', lpfHz);
  }

  if (Number.isFinite(normalizePeak) && normalizePeak > 0.01) {
    let pk = 0;
    for (let i = 0; i < outLen; i += 1) {
      const a = Math.abs(work[i]);
      if (a > pk) pk = a;
    }
    if (pk > 1e-5) {
      const mul = Math.min(18, normalizePeak / pk);
      for (let i = 0; i < outLen; i += 1) work[i] *= mul;
    }
  }

  finalizeOfflineAudioArray(work, sr, { loop: false, fadeInSec, fadeOutSec });
  const outBuf = ctx.createBuffer(1, outLen, sr);
  outBuf.getChannelData(0).set(work);
  return outBuf;
}

const SLICE_DERIVATION_SPECS = Object.freeze({
  BA_DropBomb: Object.freeze([
    Object.freeze({ targetKey: 'BA_DropBomb_TouchLayer', durationSec: 0.12, lpfHz: 360, fadeInSec: 0.002, fadeOutSec: 0.05 }),
    Object.freeze({ targetKey: 'BA_DropBomb_UnhookLayer', durationSec: 0.28, lpfHz: 2700, fadeInSec: 0.002, fadeOutSec: 0.08 }),
  ]),
  Turret_Impact_Light: Object.freeze([
    Object.freeze({ targetKey: 'Turret_Impact_Light_HookLayer', durationSec: 0.105, lpfHz: 1850, fadeInSec: 0.002, fadeOutSec: 0.045 }),
  ]),
  SFX_BulletShell_Drop: Object.freeze([
    Object.freeze({ targetKey: 'SFX_BulletShell_Drop_PinLayer', durationSec: 0.085, hpfHz: 1100, fadeInSec: 0.0015, fadeOutSec: 0.03, normalizePeak: 0.56 }),
  ]),
  BA_TurnHydraulic_Mechanic: Object.freeze([
    Object.freeze({ targetKey: 'BA_TurnHydraulic_RampLayer', durationSec: 0.28, hpfHz: 240, lpfHz: 2200, fadeInSec: 0.015, fadeOutSec: 0.08, normalizePeak: 0.65 }),
    Object.freeze({ targetKey: 'BA_TurnHydraulic_TiltLayer', durationSec: 1.70, hpfHz: 180, lpfHz: 2400, fadeInSec: 0.04, fadeOutSec: 0.15, normalizePeak: 0.62 }),
  ]),
  SFX_Afterburner: Object.freeze([
    Object.freeze({ targetKey: 'SFX_Afterburner_TiltLayer', durationSec: 1.57, lpfHz: 1850, fadeInSec: 0.05, fadeOutSec: 0.22 }),
  ]),
  US_C17_Turbine_NPC_TakeOff: Object.freeze([
    Object.freeze({ targetKey: 'US_C17_TakeOff_Climb', durationSec: 3.10, fadeInSec: 0.16, fadeOutSec: 0.45 }),
  ]),
});

/**
 * 为已切除静音的实录主音轨注册全部方案 A 预塑形衍生切片。
 */
export function registerAirliftDerivedSlices(ctx, key, trimmedBuf, targetMap) {
  const specs = SLICE_DERIVATION_SPECS[key];
  if (!specs || !ctx || !trimmedBuf || !targetMap) return 0;
  let count = 0;
  for (const spec of specs) {
    const sliced = deriveShapedAudioSlice(ctx, trimmedBuf, spec);
    if (sliced) {
      targetMap.set(spec.targetKey, sliced);
      count += 1;
    }
  }
  return count;
}

/**
 * 0.38s 主伞充气鼓胀"蓬！"声层（骤绷啪响 + 118Hz->46Hz 空气锤 + 闷兜粉噪）。
 */
export function buildAirdropCanopyBillowBuffer(ctx) {
  if (!ctx?.createBuffer) return null;
  const sr = Number(ctx.sampleRate) || 48000;
  const len = Math.max(256, Math.round(sr * 0.38));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  const rnd = createDeterministicRng(0x1a2b3c4d);
  let phase = 0;
  let pinkB0 = 0;
  let pinkB1 = 0;
  let snapLp = 0;
  let billowLp = 0;

  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const w = rnd();
    pinkB0 = 0.94 * pinkB0 + 0.06 * w;
    pinkB1 = 0.80 * pinkB1 + 0.20 * w;
    const bandSnap = pinkB1 - 0.88 * pinkB0;
    snapLp = snapLp * 0.65 + bandSnap * 0.35;

    const snapEnv = t < 0.036 ? Math.exp(-Math.pow((t - 0.006) / 0.008, 2)) : 0;
    const thumpEnv = t > 0.010 ? Math.min(1, (t - 0.010) / 0.016) * Math.exp(-Math.max(0, t - 0.018) / 0.072) : 0;
    const sweepU = Math.min(1, Math.max(0, (t - 0.012) / 0.165));
    const freq = 118 * Math.pow(46 / 118, sweepU);
    phase += (2 * Math.PI * freq) / sr;

    const airTone = (Math.sin(phase) + 0.32 * Math.sin(phase * 2.0 + 0.35)) * 0.54;
    billowLp = billowLp * 0.945 + (w * 0.55 + pinkB0 * 0.45) * 0.055;
    const flutter = 0.82 + 0.18 * Math.sin(2 * Math.PI * 19 * t);
    const tailEnv = Math.exp(-Math.max(0, t - 0.08) / 0.115);

    data[i] = snapLp * snapEnv * 1.45 + airTone * thumpEnv + billowLp * tailEnv * flutter * 1.15;
  }
  finalizeOfflineAudioArray(data, sr, { loop: false, fadeInSec: 0.002, fadeOutSec: 0.035 });
  return buf;
}

/**
 * 0.075s 双探杆错峰触地电火花与金属探杆微鸣。
 */
export function buildAirdropProbeArcBuffer(ctx) {
  if (!ctx?.createBuffer) return null;
  const sr = Number(ctx.sampleRate) || 48000;
  const len = Math.max(128, Math.round(sr * 0.075));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  const rnd = createDeterministicRng(0x2b3c4d5e);
  let prevW = 0;

  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const w = rnd();
    const hp = w - 0.82 * prevW;
    prevW = w;
    const arcA = t < 0.022 ? Math.exp(-t / 0.0055) : 0;
    const dtB = t - 0.013;
    const arcB = dtB >= 0 && dtB < 0.028 ? Math.exp(-dtB / 0.0065) * 0.82 : 0;
    const rodPing = (
      Math.sin(2 * Math.PI * 1880 * t) * Math.exp(-t / 0.011)
      + (dtB >= 0 ? Math.sin(2 * Math.PI * 2040 * dtB) * Math.exp(-dtB / 0.010) * 0.72 : 0)
    ) * 0.24;
    const crackleGate = (Math.abs(w) > 0.35 ? 1.0 : 0.35);
    data[i] = hp * (arcA + arcB) * crackleGate * 0.78 + rodPing;
  }
  finalizeOfflineAudioArray(data, sr, { loop: false, fadeInSec: 0.001, fadeOutSec: 0.010 });
  return buf;
}

/**
 * 0.68s 反推喷流贴地扫尘滚浪底床。
 */
export function buildAirdropRetroWashBuffer(ctx) {
  if (!ctx?.createBuffer) return null;
  const sr = Number(ctx.sampleRate) || 48000;
  const len = Math.max(256, Math.round(sr * 0.68));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  const rnd = createDeterministicRng(0x3c4d5e6f);
  let phase = 0;
  let lp1 = 0;
  let lp2 = 0;
  const alpha = Math.min(0.45, (2 * Math.PI * 520) / sr);

  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const w = rnd();
    lp1 += alpha * (w - lp1);
    lp2 += alpha * (lp1 - lp2);

    const ignEnv = t < 0.14 ? Math.min(1, t / 0.006) * Math.exp(-t / 0.032) : 0;
    const u = Math.min(1, t / 0.045);
    const freq = 96 * Math.pow(40 / 96, u);
    phase += (2 * Math.PI * freq) / sr;

    const turb = 0.78 + 0.13 * Math.sin(2 * Math.PI * 22 * t) + 0.09 * Math.sin(2 * Math.PI * 31 * t + 0.8);
    const washEnv = Math.min(1, t / 0.016) * (t < 0.46 ? 1.0 : Math.exp(-(t - 0.46) / 0.095));
    data[i] = Math.sin(phase) * ignEnv * 0.56 + lp2 * washEnv * turb * 2.15;
  }
  finalizeOfflineAudioArray(data, sr, { loop: false, fadeInSec: 0.003, fadeOutSec: 0.060 });
  return buf;
}

/**
 * 货盘着陆闷顿（hard=false 为 0.34s 反推后受控坐地；hard=true 为 0.50s 无反推硬砸）。
 */
export function buildAirdropPalletThudBuffer(ctx, { hard = false } = {}) {
  if (!ctx?.createBuffer) return null;
  const sr = Number(ctx.sampleRate) || 48000;
  const dur = hard ? 0.50 : 0.34;
  const len = Math.max(256, Math.round(sr * dur));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  const rnd = createDeterministicRng(hard ? 0x4d5e6f70 : 0x5e6f7081);
  let phase = 0;
  let lp1 = 0;
  let lp2 = 0;
  const lpAlpha = Math.min(0.55, (2 * Math.PI * (hard ? 760 : 290)) / sr);

  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const w = rnd();
    lp1 += lpAlpha * (w - lp1);
    lp2 += lpAlpha * (lp1 - lp2);

    const sweepDur = hard ? 0.14 : 0.09;
    const u = Math.min(1, t / sweepDur);
    const f0 = hard ? 66 : 76;
    const f1 = hard ? 24 : 32;
    phase += (2 * Math.PI * (f0 * Math.pow(f1 / f0, u))) / sr;

    const bodyEnv = Math.min(1, t / (hard ? 0.004 : 0.008)) * Math.exp(-t / (hard ? 0.115 : 0.068));
    const metal = hard
      ? (Math.sin(2 * Math.PI * 195 * t) * 0.22 + Math.sin(2 * Math.PI * 345 * t) * 0.14) * Math.exp(-t / 0.048)
      : Math.sin(2 * Math.PI * 260 * t) * 0.18 * Math.exp(-t / 0.030);
    const turfEnv = Math.min(1, t / 0.006) * Math.exp(-t / (hard ? 0.140 : 0.085));
    const bodyWeight = hard ? 0.78 : 0.64;
    const turfWeight = hard ? 1.55 : 1.05;

    data[i] = Math.sin(phase) * bodyEnv * bodyWeight + metal + lp2 * turfEnv * turfWeight;
  }
  finalizeOfflineAudioArray(data, sr, { loop: false, fadeInSec: 0.002, fadeOutSec: 0.035 });
  return buf;
}

/**
 * 2.40s 等功率交叉淡化无缝帆布风振循环缓冲。
 */
export function buildAirdropCanopyWindLoopBuffer(ctx) {
  if (!ctx?.createBuffer) return null;
  const sr = Number(ctx.sampleRate) || 48000;
  const dur = 2.40;
  const len = Math.max(512, Math.round(sr * dur));
  const xfade = Math.min(Math.floor(len * 0.22), Math.max(64, Math.round(sr * 0.18)));
  const totalLen = len + xfade;
  const raw = new Float32Array(totalLen);
  const rnd = createDeterministicRng(0x6f708192);

  let hpPrev = 0;
  let bpLp1 = 0;
  let bpLp2 = 0;
  const lpAlpha = Math.min(0.45, (2 * Math.PI * 780) / sr);
  const hpCoeff = 1 - Math.min(0.25, (2 * Math.PI * 185) / sr);

  for (let i = 0; i < totalLen; i += 1) {
    const t = i / sr;
    const w = rnd();
    const hp = (w - hpPrev * 0.92);
    hpPrev = hpPrev * hpCoeff + w * (1 - hpCoeff);
    bpLp1 += lpAlpha * (hp - bpLp1);
    bpLp2 += lpAlpha * (bpLp1 - bpLp2);

    const gust = 0.80 + 0.14 * Math.sin((2 * Math.PI * t) / dur) + 0.08 * Math.cos((4 * Math.PI * t) / dur);
    raw[i] = bpLp2 * gust * 1.35;
  }

  const out = new Float32Array(len);
  out.set(raw.subarray(0, len));
  for (let i = 0; i < xfade; i += 1) {
    const u = i / xfade;
    out[i] = raw[i] * Math.sin(u * Math.PI * 0.5) + raw[len + i] * Math.cos(u * Math.PI * 0.5);
  }
  finalizeOfflineAudioArray(out, sr, { loop: true });

  const buf = ctx.createBuffer(1, len, sr);
  buf.getChannelData(0).set(out);
  return buf;
}

/**
 * 方案 A · 旋翼吊挂载具接地沉顿缓冲（slack 阶段首帧触发，零正弦纯土壤压缩 + 悬架二次微回弹）。
 */
export function buildCargoTouchdownBuffer(ctx, { heavy = true } = {}) {
  if (!ctx?.createBuffer) return null;
  const sr = Number(ctx.sampleRate) || 48000;
  const dur = heavy ? 0.32 : 0.24;
  const len = Math.max(256, Math.round(sr * dur));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = createDeterministicRng(heavy ? 0x208a0011 : 0x208a0012);

  let lpSub1 = 0;
  let lpSub2 = 0;
  let gritPrev = 0;
  let gritLp = 0;
  const subAlpha = Math.min(0.42, (2 * Math.PI * (heavy ? 125 : 165)) / sr);
  const gritAlpha = Math.min(0.45, (2 * Math.PI * (heavy ? 520 : 720)) / sr);

  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const w = rnd();

    const impactSpike = t < 0.028 ? (1.0 - t / 0.028) * 1.85 : 0.35;
    lpSub1 += subAlpha * (w * (1.0 + impactSpike) - lpSub1);
    lpSub2 += subAlpha * (lpSub1 - lpSub2);

    const gritHp = w - 0.84 * gritPrev;
    gritPrev = w;
    gritLp += gritAlpha * (gritHp - gritLp);

    const envPrimary = Math.min(1, t / 0.005) * Math.exp(-t / (heavy ? 0.088 : 0.062));
    const dtBounce = t - (heavy ? 0.082 : 0.068);
    const envBounce = dtBounce >= 0
      ? Math.min(1, dtBounce / 0.007) * Math.exp(-dtBounce / 0.055) * 0.42
      : 0;
    const gritEnv = Math.min(1, t / 0.003) * Math.exp(-t / 0.048);

    d[i] = lpSub2 * (envPrimary + envBounce) * 2.8 + gritLp * gritEnv * 0.68;
  }
  finalizeOfflineAudioArray(d, sr, { loop: false, fadeInSec: 0.0015, fadeOutSec: 0.032 });
  return buf;
}

/**
 * 方案 A · V3 零正弦外挂钢索卸荷与机械卡扣震颤（与 BA_DropBomb / Turret_Impact_Light / SFX_BulletShell_Drop 实录混编）。
 */
export function buildSlingUnhookBuffer(ctx) {
  if (!ctx?.createBuffer) return null;
  const sr = Number(ctx.sampleRate) || 48000;
  const dur = 0.28;
  const len = Math.max(256, Math.round(sr * dur));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = createDeterministicRng(0x309b0021);

  let prev = 0;
  let snapBp1 = 0;
  let snapBp2 = 0;
  let cableLp1 = 0;
  let cableLp2 = 0;
  const snapAlpha = Math.min(0.45, (2 * Math.PI * 2600) / sr);
  const cableAlpha = Math.min(0.40, (2 * Math.PI * 195) / sr);

  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const w = rnd();
    const hp = w - 0.90 * prev;
    prev = w;
    snapBp1 += snapAlpha * (hp - snapBp1);
    snapBp2 += snapAlpha * (snapBp1 - snapBp2);

    const snapEnv = t < 0.018 ? Math.exp(-t / 0.0026) : 0;
    const dtCable = t - 0.014;
    cableLp1 += cableAlpha * (w - cableLp1);
    cableLp2 += cableAlpha * (cableLp1 - cableLp2);
    const flutter = 0.72 + 0.28 * ((rnd() * 0.5 + 0.5) > 0.45 ? 1 : -0.35);
    const cableEnv = dtCable >= 0
      ? Math.min(1, dtCable / 0.005) * Math.exp(-dtCable / 0.068)
      : 0;

    d[i] = snapBp2 * snapEnv * 1.45 + cableLp2 * cableEnv * flutter * 2.2;
  }
  finalizeOfflineAudioArray(d, sr, { loop: false, fadeInSec: 0.001, fadeOutSec: 0.028 });
  return buf;
}

/**
 * 方案 A · V3 零正弦尾舱滑轨与前后轮错峰着地（配合实录 BA_TurnHydraulic_RampLayer 叠加）。
 */
export function buildHeliRampDeployBuffer(ctx) {
  if (!ctx?.createBuffer) return null;
  const sr = Number(ctx.sampleRate) || 48000;
  const len = Math.max(256, Math.round(sr * 0.66));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = createDeterministicRng(0x104b0009);
  let bp1 = 0;
  let bp2 = 0;
  let prevW = 0;
  let lpLand1 = 0;
  let lpLand2 = 0;
  const alphaSlide = Math.min(0.45, (2 * Math.PI * 680) / sr);
  const alphaLand = Math.min(0.35, (2 * Math.PI * 165) / sr);

  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const w = rnd();
    const hp = w - 0.86 * prevW;
    prevW = w;
    bp1 += alphaSlide * (hp - bp1);
    bp2 += alphaSlide * (bp1 - bp2);

    const slideEnv = t < 0.24 ? Math.min(1, t / 0.022) * Math.exp(-Math.max(0, t - 0.14) / 0.048) : 0;
    const slide = bp2 * slideEnv * 1.65;

    lpLand1 += alphaLand * (w - lpLand1);
    lpLand2 += alphaLand * (lpLand1 - lpLand2);

    const dtA = t - 0.22;
    const envA = dtA >= 0 ? Math.min(1, dtA / 0.006) * Math.exp(-dtA / 0.062) : 0;
    const dtB = t - 0.39;
    const envB = dtB >= 0 ? Math.min(1, dtB / 0.008) * Math.exp(-dtB / 0.078) : 0;

    d[i] = slide + lpLand2 * (envA * 2.4 + envB * 2.8);
  }
  finalizeOfflineAudioArray(d, sr, { loop: false, fadeInSec: 0.0025, fadeOutSec: 0.042 });
  return buf;
}

/**
 * 方案 A · V3 鱼鹰短舱 1.85s 双向倾转辅助作动与终位机械止动（去正弦伺服，配合实录液压）。
 */
export function buildTiltrotorActuatorBuffer(ctx, { toHover = true } = {}) {
  if (!ctx?.createBuffer) return null;
  const sr = Number(ctx.sampleRate) || 48000;
  const dur = 1.85;
  const len = Math.max(256, Math.round(sr * dur));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = createDeterministicRng(toHover ? 0x104c0033 : 0x104c0034);
  let prevW = 0;
  let lp1 = 0;
  let lp2 = 0;
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const u = t / dur;
    const w = rnd();
    const hp = w - 0.84 * prevW;
    prevW = w;
    const cutHz = toHover ? (1150 - u * 640) : (480 + u * 720);
    const alpha = Math.min(0.42, (2 * Math.PI * cutHz) / sr);
    lp1 += alpha * (hp - lp1);
    lp2 += alpha * (lp1 - lp2);

    const bodyEnv = Math.min(1, t / 0.10) * (t < 1.60 ? 1.0 : Math.exp(-(t - 1.60) / 0.08));
    const dtLock = t - 1.63;
    const lockEnv = dtLock >= 0 && dtLock < 0.05 ? Math.exp(-dtLock / 0.0065) : 0;
    const lock = dtLock >= 0 ? (hp * 0.65 + lp2 * 1.3) * lockEnv : 0;

    d[i] = lp2 * bodyEnv * 1.65 + lock;
  }
  finalizeOfflineAudioArray(d, sr, { loop: false, fadeInSec: 0.012, fadeOutSec: 0.05 });
  return buf;
}

/**
 * 方案 A · V2 差异化旋翼贴地扫尘下洗气流 3.0s 无缝循环（按机型区分真实叶片脉动率 + 非周期阵风）。
 */
export function buildRotorDownwashLoopBuffer(ctx, { pulseHz = 14, gritWeight = 0.42, bassWeight = 1.12 } = {}) {
  if (!ctx?.createBuffer) return null;
  const sr = Number(ctx.sampleRate) || 48000;
  const dur = 3.0;
  const len = Math.max(512, Math.round(sr * dur));
  const xfade = Math.min(Math.floor(len * 0.22), Math.max(64, Math.round(sr * 0.24)));
  const total = len + xfade;
  const raw = new Float32Array(total);
  const rnd = createDeterministicRng(0x104d0005 + Math.round(pulseHz) * 17);

  let hpPrev = 0;
  let l1 = 0;
  let l2 = 0;
  let gPrev = 0;
  let g1 = 0;
  let g2 = 0;
  const lAlpha = Math.min(0.40, (2 * Math.PI * 240) / sr);
  const hpCoeff = 1 - Math.min(0.25, (2 * Math.PI * 36) / sr);
  const gAlpha = Math.min(0.45, (2 * Math.PI * 1850) / sr);
  const k1 = Math.max(1, Math.round(pulseHz * dur)) / dur;

  for (let i = 0; i < total; i += 1) {
    const t = i / sr;
    const w = rnd();
    const hp = w - hpPrev * 0.96;
    hpPrev = hpPrev * hpCoeff + w * (1 - hpCoeff);
    l1 += lAlpha * (hp - l1);
    l2 += lAlpha * (l1 - l2);

    const gHp = w - 0.86 * gPrev;
    gPrev = w;
    g1 += gAlpha * (gHp - g1);
    g2 += gAlpha * (g1 - g2);

    const blade = 0.72 + 0.18 * Math.sin(2 * Math.PI * k1 * t) + 0.10 * Math.cos(2 * Math.PI * k1 * 2 * t + 0.4);
    const gust = 0.82 + 0.11 * Math.sin((2 * Math.PI * t) / dur) + 0.07 * Math.cos((2 * Math.PI * 2 * t) / dur + 1.1);
    raw[i] = (l2 * 3.15 * bassWeight * blade + g2 * gritWeight * (0.7 + 0.3 * blade)) * gust;
  }

  const out = new Float32Array(len);
  out.set(raw.subarray(0, len));
  for (let i = 0; i < xfade; i += 1) {
    const u = i / xfade;
    out[i] = raw[i] * Math.sin(u * Math.PI * 0.5) + raw[len + i] * Math.cos(u * Math.PI * 0.5);
  }
  finalizeOfflineAudioArray(out, sr, { loop: true });

  const buf = ctx.createBuffer(1, len, sr);
  buf.getChannelData(0).set(out);
  return buf;
}

/**
 * 纯规则：方案 A 恒转速涡轴 / 倾转旋翼 / 固定翼空运专机引擎状态机计算。
 * 若输入不属于空运专项状态则显式返回 null，由 载具空间音效.mjs 走标准作战载具分支。
 */
export function computeAirliftEngineMotionState(unit, kind) {
  const att = unit?.flightAttitude;
  if (!att?.customControlled) return null;
  const fs = String(att.flightState || '');
  const throttle = Number.isFinite(att.throttleLevel) ? clamp01(att.throttleLevel) : 0.72;
  const downwash = Number.isFinite(att.downwashIntensity) ? clamp01(att.downwashIntensity) : 0;
  const tiltDeg = Number.isFinite(att.tiltDeg) ? clamp(att.tiltDeg, 0, 95) : null;
  const slugUpper = String(unit?.slug || '').toUpperCase();
  const tier = String(unit?.transportTier || '').toLowerCase();

  if (kind === 'heli') {
    const isCh53 = tier === 'ch53' || slugUpper.includes('CH53');
    const isMh47 = slugUpper.includes('MH47') || unit?.deliveryMode === 'specops_ramp';
    const isCv22 = slugUpper.includes('CV-22') || slugUpper.includes('CV22');
    const lpfShift = isCh53 ? -380 : isMh47 ? 260 : isCv22 ? 220 : 0;
    const rateShift = isCh53 ? -0.015 : isMh47 ? 0.012 : isCv22 ? 0.01 : 0;
    const pack = (name, g, r, f, thrVal = throttle) => ({
      name,
      gain: Number(clamp(g, 0, 0.72).toFixed(3)),
      rate: Number(clamp(r, 0.80, 1.24).toFixed(3)),
      filterHz: Math.round(clamp(f, 1500, 14000)),
      throttleLevel: Number(clamp01(thrVal).toFixed(2)),
      afterburnerActive: false,
    });

    if (fs === 'evacuated' || fs === 'crashed' || fs === 'crashing') {
      return pack('关车', 0.0, 0.82, 1600, 0);
    }
    if (fs === 'rotor_approach') {
      return pack('旋翼进场', 0.44 + (isCh53 ? 0.02 : 0), 1.0 + (throttle - 0.5) * 0.03 + rateShift, 9100 + lpfShift);
    }
    if (fs === 'rotor_flare') {
      return pack('BVI 拉平拍击', 0.56 + (isCh53 ? 0.02 : 0) + downwash * 0.03, 0.985 + rateShift, 7100 + lpfShift - downwash * 400);
    }
    if (fs === 'rotor_hover_deliver') {
      return pack('悬停重吊/机降', 0.59 + (isCh53 ? 0.02 : 0) + downwash * 0.04, 0.97 + rateShift, 5050 + lpfShift - downwash * 320);
    }
    if (fs === 'rotor_egress') {
      return pack('甩尾拉起脱离', 0.51 + (isCh53 ? 0.01 : 0), 1.065 + rateShift + Math.max(0, throttle - 0.7) * 0.06, 10900 + lpfShift);
    }
    if (fs === 'tiltrotor_cruise') {
      const u = tiltDeg !== null ? clamp01(tiltDeg / 90) : 0;
      return pack('涡桨高速平飞', 0.44 + (isCv22 ? 0.01 : 0), 1.10 - u * 0.06 + rateShift, 11200 - u * 2600 + lpfShift);
    }
    if (fs === 'tiltrotor_transition') {
      const u = tiltDeg !== null ? clamp01(tiltDeg / 90) : 0.5;
      return pack('短舱倾转切态', 0.49 + u * 0.08, 1.09 - u * 0.12 + rateShift, 10600 - u * 5400 + lpfShift);
    }
    if (fs === 'tiltrotor_hover_deliver') {
      const u = tiltDeg !== null ? clamp01(tiltDeg / 90) : 1.0;
      return pack('垂直悬停投放', 0.58 + downwash * 0.04, 0.96 + (1 - u) * 0.07 + rateShift, 4900 + (1 - u) * 2400 + lpfShift);
    }
    if (fs === 'tiltrotor_egress') {
      const u = tiltDeg !== null ? clamp01(tiltDeg / 90) : 0.2;
      return pack('收舱加速脱离', 0.52 + (isCv22 ? 0.01 : 0), 1.11 - u * 0.06 + rateShift, 10800 - u * 1800 + lpfShift);
    }
    return null;
  }

  if (fs === 'airdrop_approach' || fs === 'airdrop_drop_pass' || fs === 'airdrop_egress') {
    const isC17 = tier === 'c17' || slugUpper.includes('C17');
    if (fs === 'airdrop_approach') {
      const tNorm = clamp01((throttle - 0.40) / 0.60);
      return {
        name: '低空空投进场',
        gain: isC17 ? 0.42 : 0.39,
        rate: Number((0.97 + tNorm * 0.06).toFixed(3)),
        filterHz: isC17 ? 4200 : 4600,
        throttleLevel: Number(throttle.toFixed(2)),
        afterburnerActive: false,
      };
    }
    if (fs === 'airdrop_drop_pass') {
      return {
        name: '开舱抛伞投送',
        gain: isC17 ? 0.48 : 0.45,
        rate: Number((0.97 + (throttle - 0.6) * 0.08).toFixed(3)),
        filterHz: isC17 ? 5100 : 5400,
        throttleLevel: Number(throttle.toFixed(2)),
        afterburnerActive: false,
      };
    }
    return {
      name: '满推爬升脱离',
      gain: isC17 ? 0.58 : 0.54,
      rate: 1.12,
      filterHz: isC17 ? 6400 : 6200,
      throttleLevel: Number(Math.max(0.92, throttle).toFixed(2)),
      afterburnerActive: false,
    };
  }
  return null;
}
