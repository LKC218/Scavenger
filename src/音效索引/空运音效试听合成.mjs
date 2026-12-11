/**
 * 空运与脱钩音效对比试听合成引擎（V3 去正弦机械冲击 + 切除前置静音实录混编）。
 * - 彻底移除 V1/V2 吊钩缓冲中的 2280/3690/5210Hz 纯正弦门铃泛音与音调扫频；
 * - 补齐货物接地沉顿（cargo_touchdown）、双向 1.85s 倾转液压与 C-17/C-130 固定翼伞降事件。
 */

import { buildAirdropCanopyBillowBuffer } from '/src/程序化地图/载具空间音效.mjs';

function deterministicRng(seed = 0x5c4a1041) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };
}

function normalizeArray(arr, sr, { loop = false, fadeIn = 0.002, fadeOut = 0.03 } = {}) {
  const n = arr.length;
  if (!n) return arr;
  let mean = 0;
  for (let i = 0; i < n; i += 1) mean += arr[i];
  mean /= n;
  const fi = loop ? 0 : Math.min(Math.floor(n * 0.25), Math.round(sr * fadeIn));
  const fo = loop ? 0 : Math.min(Math.floor(n * 0.45), Math.round(sr * fadeOut));
  for (let i = 0; i < n; i += 1) {
    let v = arr[i] - mean;
    if (fi > 0 && i < fi) v *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fi);
    if (fo > 0 && i >= n - fo) v *= 0.5 - 0.5 * Math.cos((Math.PI * (n - 1 - i)) / fo);
    arr[i] = Math.max(-0.95, Math.min(0.95, v));
  }
  return arr;
}

/**
 * V3 接地沉顿缓冲（零正弦音调：纯带限土壤压缩闷响 + 悬架受压摩擦颗粒，彻底消除鼓音感）。
 */
export function buildCargoTouchdownBuffer(ctx, { heavy = true, heavyBoost = 1.0, crispCut = 1.0 } = {}) {
  const sr = ctx.sampleRate || 48000;
  const dur = heavy ? (0.32 * Math.max(0.75, crispCut)) : (0.24 * Math.max(0.75, crispCut));
  const len = Math.max(256, Math.round(sr * dur));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = deterministicRng(heavy ? 0x208a0011 : 0x208a0012);

  let lpSub1 = 0;
  let lpSub2 = 0;
  let gritPrev = 0;
  let gritLp = 0;
  const subAlpha = Math.min(0.42, (2 * Math.PI * (heavy ? 125 : 165)) / sr);
  const gritAlpha = Math.min(0.45, (2 * Math.PI * (heavy ? 520 : 720)) / sr);

  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const w = rnd();

    // 二阶低通重物压地次声团（无正弦振荡器，纯粹塑形随机脉冲）
    const impactSpike = t < 0.028 ? (1.0 - t / 0.028) * 1.85 : 0.35;
    lpSub1 += subAlpha * (w * (1.0 + impactSpike) - lpSub1);
    lpSub2 += subAlpha * (lpSub1 - lpSub2);

    // 沙土/碎石受压颗粒声
    const gritHp = w - 0.84 * gritPrev;
    gritPrev = w;
    gritLp += gritAlpha * (gritHp - gritLp);

    const envPrimary = Math.min(1, t / 0.005) * Math.exp(-t / ((heavy ? 0.088 : 0.062) * crispCut));
    // 0.075s 悬架二次微回弹（重车更沉稳，轻车略紧实）
    const dtBounce = t - (heavy ? 0.082 : 0.068);
    const envBounce = dtBounce >= 0
      ? Math.min(1, dtBounce / 0.007) * Math.exp(-dtBounce / (0.055 * crispCut)) * 0.42
      : 0;
    const gritEnv = Math.min(1, t / 0.003) * Math.exp(-t / (0.048 * crispCut));

    d[i] = lpSub2 * (envPrimary + envBounce) * 2.8 * heavyBoost + gritLp * gritEnv * 0.68;
  }
  normalizeArray(d, sr, { loop: false, fadeIn: 0.0015, fadeOut: 0.032 });
  return buf;
}

/**
 * V3 钢缆卸荷与锁扣瞬态缓冲（零正弦门铃谐波：仅宽带金属卡扣摩擦拍击 + 钢缆抖动，配合作真实录音切片使用）。
 */
export function buildMechanicalCableSnapBuffer(ctx, { heavyBoost = 1.0, crispCut = 1.0 } = {}) {
  const sr = ctx.sampleRate || 48000;
  const dur = Math.max(0.16, 0.28 * crispCut);
  const len = Math.max(256, Math.round(sr * dur));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = deterministicRng(0x309b0021);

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

    // 极短 12ms 非周期金属摩擦起音（彻底无正弦持续鸣叫）
    const snapEnv = t < 0.018 ? Math.exp(-t / 0.0026) : 0;

    // 14ms 后钢缆卸荷回弹低频抖振
    const dtCable = t - 0.014;
    cableLp1 += cableAlpha * (w - cableLp1);
    cableLp2 += cableAlpha * (cableLp1 - cableLp2);
    const flutter = 0.72 + 0.28 * ((rnd() * 0.5 + 0.5) > 0.45 ? 1 : -0.35);
    const cableEnv = dtCable >= 0
      ? Math.min(1, dtCable / 0.005) * Math.exp(-dtCable / (0.068 * crispCut))
      : 0;

    d[i] = snapBp2 * snapEnv * 1.45 + cableLp2 * cableEnv * flutter * 2.2 * heavyBoost;
  }
  normalizeArray(d, sr, { loop: false, fadeIn: 0.001, fadeOut: 0.028 });
  return buf;
}

/**
 * V3 尾舱液压滑轨与前后轮错峰着地（完全去除 180Hz/620Hz/1180Hz 正弦音）。
 */
export function buildRampDeployV3Buffer(ctx, { heavyBoost = 1.0, crispCut = 1.0 } = {}) {
  const sr = ctx.sampleRate || 48000;
  const dur = crispCut < 0.9 ? 0.50 : 0.66;
  const len = Math.max(256, Math.round(sr * dur));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = deterministicRng(0x104b0009);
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
    const envA = dtA >= 0 ? Math.min(1, dtA / 0.006) * Math.exp(-dtA / (0.062 * crispCut)) : 0;
    const dtB = t - 0.39;
    const envB = dtB >= 0 ? Math.min(1, dtB / 0.008) * Math.exp(-dtB / (0.078 * crispCut)) : 0;

    d[i] = slide + lpLand2 * (envA * 2.4 + envB * 2.8) * heavyBoost;
  }
  normalizeArray(d, sr, { loop: false, fadeIn: 0.0025, fadeOut: 0.042 });
  return buf;
}

/**
 * V3 鱼鹰短舱倾转辅助作动与终位机械止动冲击（去正弦伺服，搭配实录 BA_TurnHydraulic_Mechanic 播放）。
 */
export function buildTiltrotorActuatorV3Buffer(ctx, { toHover = true, heavyBoost = 1.0 } = {}) {
  const sr = ctx.sampleRate || 48000;
  const dur = 1.85;
  const len = Math.round(sr * dur);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = deterministicRng(toHover ? 0x104c0033 : 0x104c0034);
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
    // 1.63s 短舱到位机械限位卡止（窄带噪点磕碰，非正弦）
    const dtLock = t - 1.63;
    const lockEnv = dtLock >= 0 && dtLock < 0.05 ? Math.exp(-dtLock / 0.0065) : 0;
    const lock = dtLock >= 0 ? (hp * 0.65 + lp2 * 1.3) * lockEnv : 0;

    d[i] = lp2 * bodyEnv * 1.65 * heavyBoost + lock;
  }
  normalizeArray(d, sr, { loop: false, fadeIn: 0.012, fadeOut: 0.05 });
  return buf;
}

/**
 * 差异化旋翼贴地扫尘下洗气流无缝循环（机型真实叶片脉动率 + 非周期阵风）。
 */
export function buildRotorDownwashV2Buffer(ctx, { pulseHz = 14, gritWeight = 0.38, bassWeight = 1.0 } = {}) {
  const sr = ctx.sampleRate || 48000;
  const dur = 3.0;
  const len = Math.round(sr * dur);
  const xfade = Math.round(sr * 0.24);
  const total = len + xfade;
  const raw = new Float32Array(total);
  const rnd = deterministicRng(0x104d0005 + pulseHz * 17);

  let hpPrev = 0;
  let l1 = 0;
  let l2 = 0;
  let gPrev = 0;
  let g1 = 0;
  let g2 = 0;
  const lAlpha = Math.min(0.40, (2 * Math.PI * 240) / sr);
  const hpCoeff = 1 - Math.min(0.25, (2 * Math.PI * 36) / sr);
  const gAlpha = Math.min(0.45, (2 * Math.PI * 1850) / sr);
  const k1 = Math.round(pulseHz * dur) / dur;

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
  normalizeArray(out, sr, { loop: true });
  const buf = ctx.createBuffer(1, len, sr);
  buf.getChannelData(0).set(out);
  return buf;
}

function buildLegacyV1SlingDoorbellBuffer(ctx) {
  const sr = ctx.sampleRate || 48000;
  const len = Math.max(256, Math.round(sr * 0.34));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = deterministicRng(0x7a8192a3);
  let prevW = 0;
  let phase = 0;
  let cableLp = 0;
  let cableHpPrev = 0;
  const cableAlpha = Math.min(0.45, (2 * Math.PI * 1150) / sr);
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const w = rnd();
    const hpClick = w - 0.85 * prevW;
    prevW = w;
    const latchEnv = t < 0.032 ? Math.exp(-t / 0.0055) : 0;
    const latchTone = (
      Math.sin(2 * Math.PI * 2150 * t) * 0.48
      + Math.sin(2 * Math.PI * 3480 * t + 0.4) * 0.34
      + Math.sin(2 * Math.PI * 4920 * t + 0.9) * 0.22
    ) * latchEnv;
    const dt2 = t - 0.024;
    const bounceEnv = dt2 >= 0 && dt2 < 0.045 ? Math.exp(-dt2 / 0.0075) : 0;
    const bounceTone = dt2 >= 0
      ? (Math.sin(2 * Math.PI * 1620 * dt2) * 0.38 + Math.sin(2 * Math.PI * 2760 * dt2) * 0.22) * bounceEnv
      : 0;
    const dt3 = Math.max(0, t - 0.022);
    const cableEnv = t >= 0.022 ? Math.min(1, dt3 / 0.008) * Math.exp(-dt3 / 0.088) : 0;
    phase += (2 * Math.PI * (142 * Math.pow(88 / 142, Math.min(1, dt3 / 0.24)))) / sr;
    const cableBody = (Math.sin(phase) * 0.42 + Math.sin(phase * 2.0 + 0.3) * 0.16) * cableEnv;
    const cableBuzzSrc = w - 0.72 * cableHpPrev;
    cableHpPrev = w;
    cableLp += cableAlpha * (cableBuzzSrc - cableLp);
    d[i] = latchTone * 0.72 + hpClick * latchEnv * 0.42 + bounceTone * 0.58 + cableBody + cableLp * cableEnv * 0.52;
  }
  normalizeArray(d, sr, { loop: false, fadeIn: 0.0015, fadeOut: 0.032 });
  return buf;
}

function buildLegacyV1RampBuffer(ctx) {
  const sr = ctx.sampleRate || 48000;
  const len = Math.max(256, Math.round(sr * 0.52));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rnd = deterministicRng(0x8b92a3b4);
  let hydroPhase = 0;
  let thudPhase = 0;
  let railLp = 0;
  let railHpPrev = 0;
  let turfLp1 = 0;
  let turfLp2 = 0;
  const railAlpha = Math.min(0.45, (2 * Math.PI * 1450) / sr);
  const turfAlpha = Math.min(0.35, (2 * Math.PI * 280) / sr);
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const w = rnd();
    const rampWin = t < 0.28 ? Math.min(1, t / 0.014) * Math.exp(-Math.max(0, t - 0.16) / 0.045) : 0;
    hydroPhase += (2 * Math.PI * (180 + 55 * Math.min(1, t / 0.22))) / sr;
    const hydroTone = (Math.sin(hydroPhase) * 0.36 + Math.sin(hydroPhase * 2.0 + 0.25) * 0.15) * rampWin;
    railLp += railAlpha * ((w - 0.80 * railHpPrev) - railLp);
    railHpPrev = w;
    const dtLock = t - 0.215;
    const lockEnv = dtLock >= 0 && dtLock < 0.07 ? Math.exp(-dtLock / 0.014) : 0;
    const lockTone = dtLock >= 0 ? (Math.sin(2 * Math.PI * 620 * dtLock) * 0.28 + Math.sin(2 * Math.PI * 1180 * dtLock) * 0.16) * lockEnv : 0;
    const dtLand = t - 0.245;
    const landEnv = dtLand >= 0 ? Math.min(1, dtLand / 0.009) * Math.exp(-dtLand / 0.085) : 0;
    if (dtLand >= 0) thudPhase += (2 * Math.PI * (82 * Math.pow(36 / 82, Math.min(1, dtLand / 0.11)))) / sr;
    turfLp1 += turfAlpha * (w - turfLp1);
    turfLp2 += turfAlpha * (turfLp1 - turfLp2);
    d[i] = hydroTone + railLp * rampWin * 0.65 + lockTone + (dtLand >= 0 ? Math.sin(thudPhase) * landEnv * 0.62 : 0) + turfLp2 * landEnv * 1.15;
  }
  normalizeArray(d, sr, { loop: false, fadeIn: 0.003, fadeOut: 0.045 });
  return buf;
}

/**
 * 一次性预烘焙全部静态对比缓冲（保留 V1 门铃基线与 V3 方案对照）。
 */
export function buildAllStaticComparisonBuffers(ctx) {
  return {
    v1Sling: buildLegacyV1SlingDoorbellBuffer(ctx),
    v1Ramp: buildLegacyV1RampBuffer(ctx),
    v1Downwash: buildRotorDownwashV2Buffer(ctx, { pulseHz: 5, gritWeight: 0.18, bassWeight: 0.95 }),
    billow: buildAirdropCanopyBillowBuffer(ctx),

    v3TouchHeavyA: buildCargoTouchdownBuffer(ctx, { heavy: true, heavyBoost: 1.0, crispCut: 1.0 }),
    v3TouchHeavyB: buildCargoTouchdownBuffer(ctx, { heavy: true, heavyBoost: 1.38, crispCut: 1.15 }),
    v3TouchHeavyC: buildCargoTouchdownBuffer(ctx, { heavy: false, heavyBoost: 0.85, crispCut: 0.74 }),
    v3TouchMedA: buildCargoTouchdownBuffer(ctx, { heavy: false, heavyBoost: 1.0, crispCut: 1.0 }),

    v3SnapA: buildMechanicalCableSnapBuffer(ctx, { heavyBoost: 1.0, crispCut: 1.0 }),
    v3SnapB: buildMechanicalCableSnapBuffer(ctx, { heavyBoost: 1.35, crispCut: 1.15 }),
    v3SnapC: buildMechanicalCableSnapBuffer(ctx, { heavyBoost: 0.82, crispCut: 0.72 }),

    v3RampA: buildRampDeployV3Buffer(ctx, { heavyBoost: 1.0, crispCut: 1.0 }),
    v3RampB: buildRampDeployV3Buffer(ctx, { heavyBoost: 1.40, crispCut: 1.10 }),
    v3RampC: buildRampDeployV3Buffer(ctx, { heavyBoost: 0.84, crispCut: 0.74 }),

    v3TiltHoverA: buildTiltrotorActuatorV3Buffer(ctx, { toHover: true, heavyBoost: 1.0 }),
    v3TiltCruiseA: buildTiltrotorActuatorV3Buffer(ctx, { toHover: false, heavyBoost: 1.0 }),
    v3TiltHoverB: buildTiltrotorActuatorV3Buffer(ctx, { toHover: true, heavyBoost: 1.32 }),
    v3TiltCruiseB: buildTiltrotorActuatorV3Buffer(ctx, { toHover: false, heavyBoost: 1.32 }),

    dwCh53: buildRotorDownwashV2Buffer(ctx, { pulseHz: 14, gritWeight: 0.42, bassWeight: 1.18 }),
    dwCh47: buildRotorDownwashV2Buffer(ctx, { pulseHz: 11, gritWeight: 0.36, bassWeight: 1.05 }),
    dwV22: buildRotorDownwashV2Buffer(ctx, { pulseHz: 22, gritWeight: 0.48, bassWeight: 0.94 }),
  };
}
