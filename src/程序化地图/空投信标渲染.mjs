/**
 * Scavenger 战区空运拟真战术 DZ / LZ 信标与彩色信号烟柱渲染引擎（SCAV-100 / SHD-009 · 方案 A 极简硬核实景）：
 *
 * 彻底替代早期纯青实心圆环、放大油桶感罐体与橘色门垫，按工程师确认的「方案 A」提供 3 层低 DrawCall 写实战术信标（全场最多 3 DC，空闲 0 DC）：
 * 1. 地面实体道具（1 DC）：贴近真实比例的侧躺微型 M18 战术发烟罐（直径 ~0.125m × 长 ~0.29m，军绿罐身 + 彩色识别环带 + 顶盖喷口 + 细长压柄，触地 Bayer 4×4 溶解）；
 * 2. 贴地微角标 + 罐口焦粉溅斑 + 烟柱地面动态软投影（三合一 1 DC）：
 *    - 极克制 `fwidth()` 抗锯齿四角短 L 微标 + 极细虚刻 ETA 弧（绝非实心大环）；
 *    - 侧躺 M18 罐口下风侧贴地焦灰/彩粉喷溅斑，明确烟柱物理出烟源头；
 *    - 沿主太阳方向实时投影的烟柱地面柔和动态软影，将立体烟柱牢牢“钉”在 2m 地形上；
 * 3. 8×8 真体积云彩色信号烟柱 + 三段式 M18 流体 + 旋翼下洗（1 DC）：
 *    - 复用 `/public/assets/vfx-explosion/` 同源 `8×8` 多通道体积云图集（切线法线 + 凹谷自阴影 + 尾段絮丝侵蚀，未就绪瞬间平滑降级 3 层连续 fBM）；
 *    - 三段式流体：罐口近地紧致滚涌 → 阵风成簇脉冲与涡旋起伏（消除均匀直管） → 尾段横向拉丝散开；
 *    - 重校真实日光高反差 M18 色板（彻底去薄荷发粉），支持 `setBeaconDownwash` 360° 贴地压扁翻滚与 `triggerBeaconTouchdown` 平滑消隐。
 *
 * 工程红线：
 * - 严守 540p `a1-tactical-diorama-v2` 与 `UnrealBloomPass 1.35` 安全阈值（所有信标与烟柱线性亮度严格收敛于 `<= 1.22`）；
 * - 完整支持 `uLinearOutput` 线性 HDR / 直渲 sRGB 双管线与 `setSunDirection` 太阳光照同步；
 * - 热路径 `update()` 严格零每帧堆分配与零闭包创建（全预分配信标槽、粒子池、排序索引缓冲与零分配风场采样器）。
 */

import {
  AIRDROP_WIND_DEFAULTS,
  clamp,
  lerp,
  smoothstep,
} from './空投伞具与缓降渲染.mjs';

const DEG2RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;
const BLOOM_SAFE_LINEAR_CAP = 1.22;

/**
 * 战术空投 DZ / LZ 信标色板预设（线性 HDR 空间，严格低于 1.35 Bloom 阈值并针对 `TacticalDioramaGradePass` 调校）。
 * - 固定翼伞降 DZ：信号绿（`dz_green`，偏冷战术翠绿防 `greenTame` 偏褐）/ 信号紫（`dz_violet`）
 * - 旋翼吊运/机降 LZ：信号橘红（`lz_orange`）/ 信号琥珀（`lz_amber`）
 */
export const BEACON_COLOR_PRESETS = Object.freeze({
  dz_green: Object.freeze({
    key: 'dz_green',
    kind: 'dz',
    label: '固定翼伞降 · 信号绿',
    smokeCore: Object.freeze([0.020, 0.38, 0.068]),
    smokeMid: Object.freeze([0.048, 0.56, 0.115]),
    smokeTail: Object.freeze([0.15, 0.52, 0.19]),
    smokeBaseAlpha: 0.92,
    markerColor: Object.freeze([0.22, 0.50, 0.30]),
    markerAlpha: 0.42,
    etaColor: Object.freeze([0.36, 0.68, 0.42]),
    canisterBandColor: Object.freeze([0.06, 0.50, 0.15]),
    panelColor: Object.freeze([0.62, 0.19, 0.04]),
    panelBackColor: Object.freeze([0.12, 0.17, 0.09]),
    defaultRadiusM: 3.4,
    maxLinearLuminance: 0.94,
    bloomSafeCap: BLOOM_SAFE_LINEAR_CAP,
  }),
  dz_violet: Object.freeze({
    key: 'dz_violet',
    kind: 'dz',
    label: '固定翼伞降 · 信号紫',
    smokeCore: Object.freeze([0.28, 0.036, 0.42]),
    smokeMid: Object.freeze([0.42, 0.085, 0.56]),
    smokeTail: Object.freeze([0.44, 0.22, 0.52]),
    smokeBaseAlpha: 0.91,
    markerColor: Object.freeze([0.44, 0.28, 0.52]),
    markerAlpha: 0.42,
    etaColor: Object.freeze([0.60, 0.40, 0.70]),
    canisterBandColor: Object.freeze([0.40, 0.10, 0.54]),
    panelColor: Object.freeze([0.56, 0.14, 0.28]),
    panelBackColor: Object.freeze([0.12, 0.17, 0.09]),
    defaultRadiusM: 3.4,
    maxLinearLuminance: 0.94,
    bloomSafeCap: BLOOM_SAFE_LINEAR_CAP,
  }),
  lz_orange: Object.freeze({
    key: 'lz_orange',
    kind: 'lz',
    label: '旋翼机降/吊运 · 信号橘红',
    smokeCore: Object.freeze([0.72, 0.085, 0.015]),
    smokeMid: Object.freeze([0.86, 0.18, 0.028]),
    smokeTail: Object.freeze([0.68, 0.28, 0.11]),
    smokeBaseAlpha: 0.93,
    markerColor: Object.freeze([0.62, 0.32, 0.12]),
    markerAlpha: 0.44,
    etaColor: Object.freeze([0.82, 0.44, 0.16]),
    canisterBandColor: Object.freeze([0.78, 0.16, 0.03]),
    panelColor: Object.freeze([0.64, 0.20, 0.04]),
    panelBackColor: Object.freeze([0.12, 0.17, 0.09]),
    defaultRadiusM: 4.4,
    maxLinearLuminance: 1.02,
    bloomSafeCap: BLOOM_SAFE_LINEAR_CAP,
  }),
  lz_amber: Object.freeze({
    key: 'lz_amber',
    kind: 'lz',
    label: '旋翼机降/吊运 · 信号琥珀',
    smokeCore: Object.freeze([0.64, 0.34, 0.015]),
    smokeMid: Object.freeze([0.80, 0.48, 0.032]),
    smokeTail: Object.freeze([0.64, 0.48, 0.14]),
    smokeBaseAlpha: 0.91,
    markerColor: Object.freeze([0.60, 0.46, 0.18]),
    markerAlpha: 0.42,
    etaColor: Object.freeze([0.78, 0.60, 0.24]),
    canisterBandColor: Object.freeze([0.76, 0.50, 0.05]),
    panelColor: Object.freeze([0.60, 0.20, 0.04]),
    panelBackColor: Object.freeze([0.12, 0.17, 0.09]),
    defaultRadiusM: 4.4,
    maxLinearLuminance: 1.02,
    bloomSafeCap: BLOOM_SAFE_LINEAR_CAP,
  }),
});

const PRESET_ALIAS_MAP = Object.freeze({
  dz: 'dz_green',
  dz_green: 'dz_green',
  parachute: 'dz_green',
  fixed_wing: 'dz_green',
  fixedwing: 'dz_green',
  green: 'dz_green',
  dz_violet: 'dz_violet',
  dz_purple: 'dz_violet',
  violet: 'dz_violet',
  purple: 'dz_violet',
  lz: 'lz_orange',
  lz_orange: 'lz_orange',
  rotor: 'lz_orange',
  sling: 'lz_orange',
  helicopter: 'lz_orange',
  heli: 'lz_orange',
  orange: 'lz_orange',
  red_orange: 'lz_orange',
  lz_amber: 'lz_amber',
  amber: 'lz_amber',
  yellow: 'lz_amber',
});

/**
 * 解析并规范化信标色板预设（支持规范键名、语义别名或自定义覆盖对象）。
 */
export function resolveBeaconPreset(presetOrKind = 'dz_green') {
  if (presetOrKind && typeof presetOrKind === 'object') {
    const baseKey = PRESET_ALIAS_MAP[String(presetOrKind.key || presetOrKind.preset || presetOrKind.kind || 'dz_green').toLowerCase()] || 'dz_green';
    const base = BEACON_COLOR_PRESETS[baseKey];
    const cap = clamp(Number(presetOrKind.bloomSafeCap) || base.bloomSafeCap, 0.5, BLOOM_SAFE_LINEAR_CAP);
    const clampRgb = (arr, fallback) => {
      if (!Array.isArray(arr) || arr.length < 3) return fallback;
      return [
        clamp(Number(arr[0]) || 0, 0, cap),
        clamp(Number(arr[1]) || 0, 0, cap),
        clamp(Number(arr[2]) || 0, 0, cap),
      ];
    };
    return {
      ...base,
      key: String(presetOrKind.key || base.key),
      kind: presetOrKind.kind === 'lz' || presetOrKind.kind === 'dz' ? presetOrKind.kind : base.kind,
      smokeCore: clampRgb(presetOrKind.smokeCore, base.smokeCore),
      smokeMid: clampRgb(presetOrKind.smokeMid, base.smokeMid),
      smokeTail: clampRgb(presetOrKind.smokeTail, base.smokeTail),
      smokeBaseAlpha: clamp(Number.isFinite(Number(presetOrKind.smokeBaseAlpha)) ? Number(presetOrKind.smokeBaseAlpha) : base.smokeBaseAlpha, 0.15, 0.96),
      markerColor: clampRgb(presetOrKind.markerColor, base.markerColor),
      markerAlpha: clamp(Number.isFinite(Number(presetOrKind.markerAlpha)) ? Number(presetOrKind.markerAlpha) : base.markerAlpha, 0.1, 0.92),
      etaColor: clampRgb(presetOrKind.etaColor, base.etaColor),
      canisterBandColor: clampRgb(presetOrKind.canisterBandColor, base.canisterBandColor),
      panelColor: clampRgb(presetOrKind.panelColor, base.panelColor),
      panelBackColor: clampRgb(presetOrKind.panelBackColor, base.panelBackColor),
      defaultRadiusM: clamp(Number(presetOrKind.defaultRadiusM) || base.defaultRadiusM, 1.5, 14.0),
      bloomSafeCap: cap,
    };
  }
  const norm = String(presetOrKind || 'dz_green').trim().toLowerCase();
  const mapped = PRESET_ALIAS_MAP[norm] || 'dz_green';
  return BEACON_COLOR_PRESETS[mapped];
}

// ==================== 共享 GLSL 输出段（严格同源 540p HDR / sRGB 双模式） ====================
const GLSL_BEACON_FINALIZE = `
  vec3 beaconAcesFilm(vec3 x) {
    x *= 1.05;
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }
  vec4 finalizeBeaconColor(vec3 linCol, float alpha, float linearOut, float bloomCap) {
    vec3 safeCol = min(max(linCol, vec3(0.0)), vec3(bloomCap));
    if (linearOut > 0.5) {
      return vec4(safeCol, alpha);
    }
    vec3 mapped = pow(beaconAcesFilm(safeCol), vec3(1.0 / 2.2));
    return vec4(mapped, alpha);
  }
`;

// ==================== Layer 1：M18 发烟罐 + VS-17 折叠识别布板 Shader（1 DC） ====================
const PROP_VERT_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aFade;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec3 vColor;
  varying float vFade;

  void main() {
    vColor = aColor;
    vFade = aFade;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const PROP_FRAG_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform float uLinearOutput;
  uniform float uBloomCap;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec3 vColor;
  varying float vFade;

  ${GLSL_BEACON_FINALIZE}

  float bayer4x4(vec2 fragCoord) {
    vec2 p = mod(floor(fragCoord), 4.0);
    float bit0x = mod(p.x, 2.0);
    float bit0y = mod(p.y, 2.0);
    float bit1x = floor(p.x * 0.5);
    float bit1y = floor(p.y * 0.5);
    float xor0 = abs(bit0x - bit0y);
    float xor1 = abs(bit1x - bit1y);
    float idx = xor0 * 8.0 + bit0y * 4.0 + xor1 * 2.0 + bit1y;
    return (idx + 0.5) / 16.0;
  }

  void main() {
    if (vFade < 0.005) discard;
    if (vFade < 0.995) {
      if (bayer4x4(gl_FragCoord.xy) > vFade) discard;
    }
    vec3 N = normalize(vNormalW);
    if (!gl_FrontFacing) N = -N;
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndl = max(dot(N, L), 0.0);
    float wrapNdl = max(0.0, (dot(N, L) + 0.28) / 1.28);
    vec3 skyAmb = mix(vec3(0.24, 0.27, 0.31), vec3(0.42, 0.49, 0.58), N.y * 0.5 + 0.5);
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.2) * 0.08;
    vec3 lit = vColor * (skyAmb * 0.62 + vec3(1.08, 0.99, 0.86) * (wrapNdl * 0.72 + ndl * 0.28)) + vColor * rim;
    gl_FragColor = finalizeBeaconColor(lit, 1.0, uLinearOutput, uBloomCap);
  }
`;

// ==================== Layer 2：贴地极淡微角标 + 罐口焦粉溅斑 + 烟柱地面动态软投影 Shader（1 DC 三合一） ====================
const MARKER_VERT_SHADER = /* glsl */ `
  attribute vec2 aLocalXZ;
  attribute vec4 aMarkerCol;
  attribute vec4 aEtaCol;
  attribute vec4 aParams; // x = mode (0=角标, 1=地面烟影, 2=罐口焦粉斑), y = phaseSeed, z = isLZ, w = downwash
  varying vec2 vLocalXZ;
  varying vec4 vMarkerCol;
  varying vec4 vEtaCol;
  varying vec4 vParams;

  void main() {
    vLocalXZ = aLocalXZ;
    vMarkerCol = aMarkerCol;
    vEtaCol = aEtaCol;
    vParams = aParams;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const MARKER_FRAG_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uLinearOutput;
  uniform float uBloomCap;
  varying vec2 vLocalXZ;
  varying vec4 vMarkerCol;
  varying vec4 vEtaCol;
  varying vec4 vParams;

  ${GLSL_BEACON_FINALIZE}

  float sdSegment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / max(1e-6, dot(ba, ba)), 0.0, 1.0);
    return length(pa - ba * h);
  }

  void main() {
    float baseAlpha = vMarkerCol.a;
    if (baseAlpha <= 0.004) discard;

    vec2 p = vLocalXZ;
    float mode = vParams.x;

    // 分支 A：mode > 0.5 承载 烟柱地面动态软投影(1.0) 与 M18 罐口焦粉喷溅斑(2.0)
    if (mode > 0.5) {
      float r = length(p);
      if (r >= 1.0) discard;
      float soft = 1.0 - smoothstep(0.14, 1.0, r);
      soft *= soft;
      if (mode > 1.5) {
        float stain = 1.0 - smoothstep(0.22, 0.96, r);
        gl_FragColor = finalizeBeaconColor(vMarkerCol.rgb, baseAlpha * stain, uLinearOutput, uBloomCap);
      } else {
        gl_FragColor = finalizeBeaconColor(vMarkerCol.rgb, baseAlpha * soft, uLinearOutput, uBloomCap);
      }
      return;
    }

    // 分支 B：mode <= 0.5 极淡收敛贴地战术角标（彻底杜绝纯青实心大环与喧宾夺主边框）
    float fw = max(max(fwidth(p.x), fwidth(p.y)), 0.004);
    float progress01 = clamp(vEtaCol.a, 0.0, 1.0);
    float phase = vParams.y;
    float isLZ = vParams.z;
    float downwash = vParams.w;

    float breath = 0.94 + 0.06 * sin(uTime * 2.0 + phase);

    // 1. 极细四角 L 形微标
    vec2 ap = abs(p);
    float cornerR = 0.76 + downwash * 0.016;
    float armLen = isLZ > 0.5 ? 0.12 : 0.13;
    float strokeBracket = max(0.0085, fw * 0.58);

    float dH = sdSegment(ap, vec2(cornerR - armLen, cornerR), vec2(cornerR, cornerR));
    float dV = sdSegment(ap, vec2(cornerR, cornerR - armLen), vec2(cornerR, cornerR));
    float dBracket = min(dH, dV);

    if (isLZ > 0.5) {
      float dDiag = sdSegment(ap, vec2(cornerR - 0.09, cornerR - 0.03), vec2(cornerR - 0.03, cornerR - 0.09));
      dBracket = min(dBracket, dDiag);
    }

    float bracketMask = (1.0 - smoothstep(strokeBracket - fw * 0.40, strokeBracket + fw * 0.70, dBracket)) * 0.74;
    float bracketBack = (1.0 - smoothstep(strokeBracket * 1.6, strokeBracket * 2.4 + fw, dBracket)) * 0.22;

    // 2. 极淡镂空中心微刻度
    float strokeCross = max(0.008, fw * 0.52);
    float dCrossH = sdSegment(ap, vec2(0.16, 0.0), vec2(0.26, 0.0));
    float dCrossV = sdSegment(ap, vec2(0.0, 0.16), vec2(0.0, 0.26));
    float crossMask = (1.0 - smoothstep(strokeCross - fw * 0.35, strokeCross + fw * 0.60, min(dCrossH, dCrossV))) * 0.22;
    float centerPip = (1.0 - smoothstep(max(0.012, fw * 0.60), max(0.022, fw * 1.15), length(p))) * 0.18;
    float crossBack = (1.0 - smoothstep(strokeCross * 1.6, strokeCross * 2.4 + fw, min(dCrossH, dCrossV))) * 0.16;

    // 3. 外圈极细虚刻 ETA 顺时针进度弧（取消实心闭环感，仅保留极弱虚线 + 刻度游标）
    float r = length(p);
    float etaRadius = 1.14 + downwash * 0.020;
    float strokeEta = max(0.0075, fw * 0.48);
    float dRing = abs(r - etaRadius);

    float angleRad = atan(p.x, -p.y);
    float angle01 = mod(angleRad + 6.28318530718, 6.28318530718) / 6.28318530718;

    float dashWave = sin(angle01 * 6.28318530718 * 36.0);
    float dashMask = smoothstep(-0.15, 0.15, dashWave);
    float trackMask = (1.0 - smoothstep(strokeEta * 0.70, strokeEta * 0.70 + fw * 0.75, dRing)) * dashMask * 0.05;

    float arcSpanMask = 0.0;
    float headTickMask = 0.0;
    if (progress01 > 0.003) {
      float arcAa = max(0.004, fw / max(0.3, etaRadius * 6.2831853));
      float inArc = 1.0 - smoothstep(progress01 - arcAa, progress01 + arcAa, angle01);
      float cleanDash = mix(0.28, 1.0, smoothstep(-0.10, 0.25, sin(angle01 * 6.28318530718 * 48.0)));
      float ringLine = 1.0 - smoothstep(strokeEta - fw * 0.35, strokeEta + fw * 0.70, dRing);
      arcSpanMask = ringLine * inArc * cleanDash * 0.44;

      float headAng = progress01 * 6.28318530718;
      vec2 headA = vec2(sin(headAng), -cos(headAng)) * (etaRadius - 0.028);
      vec2 headB = vec2(sin(headAng), -cos(headAng)) * (etaRadius + 0.036);
      float dHead = sdSegment(p, headA, headB);
      headTickMask = (1.0 - smoothstep(strokeEta - fw * 0.30, strokeEta + fw * 0.70, dHead)) * 0.62;
    }

    float dCardH = sdSegment(ap, vec2(etaRadius - 0.02, 0.0), vec2(etaRadius + 0.05, 0.0));
    float dCardV = sdSegment(ap, vec2(0.0, etaRadius - 0.02), vec2(0.0, etaRadius + 0.05));
    float cardMask = (1.0 - smoothstep(strokeCross - fw * 0.30, strokeCross + fw * 0.60, min(dCardH, dCardV))) * 0.28;

    float etaRingBack = (1.0 - smoothstep(strokeEta * 1.6, strokeEta * 2.4 + fw, dRing)) * (trackMask * 0.65 + arcSpanMask * 0.45);

    float inkMask = clamp(max(max(bracketMask, max(crossMask, centerPip)), max(trackMask, cardMask)), 0.0, 1.0);
    float etaMask = clamp(max(arcSpanMask, headTickMask), 0.0, 1.0);
    float darkBackAlpha = clamp(max(max(bracketBack, crossBack), etaRingBack), 0.0, 1.0) * 0.18 * baseAlpha;

    vec3 fgCol = mix(vMarkerCol.rgb, vEtaCol.rgb, clamp(etaMask / max(0.001, inkMask + etaMask), 0.0, 1.0));
    float fgAlpha = clamp(max(inkMask, etaMask) * baseAlpha * breath, 0.0, 0.56);

    float patchFade = 1.0 - smoothstep(1.18, 1.30, max(ap.x, ap.y));
    float totalAlpha = clamp(fgAlpha + darkBackAlpha * (1.0 - fgAlpha), 0.0, 0.72) * patchFade;
    if (totalAlpha <= 0.004) discard;

    vec3 darkInk = vec3(0.03, 0.038, 0.042);
    vec3 outCol = mix(darkInk, fgCol, clamp(fgAlpha / max(0.001, totalAlpha), 0.0, 1.0));

    gl_FragColor = finalizeBeaconColor(outCol, totalAlpha, uLinearOutput, uBloomCap);
  }
`;

// ==================== Layer 3：8×8 真体积云彩色信号烟柱 Shader（1 DC · GPU 视图空间广告牌） ====================
const SMOKE_VERT_SHADER = /* glsl */ `
  attribute vec4 aCol;
  attribute vec4 aMeta; // x = frameIdx, y = sizeM, z = rotRad, w = life01
  attribute float aSeed;
  uniform vec3 uSunDir;
  varying vec4 vCol;
  varying vec2 vUv;
  varying vec4 vMeta;
  varying float vSeed;
  varying vec3 vSunBillboard;

  void main() {
    vCol = aCol;
    vUv = uv;
    vMeta = aMeta;
    vSeed = aSeed;
    vec3 sunV = normalize((viewMatrix * vec4(normalize(uSunDir), 0.0)).xyz);
    vSunBillboard = normalize(vec3(sunV.x, sunV.y, max(0.30, sunV.z * 0.65 + 0.45)));

    vec2 corner = uv * 2.0 - 1.0;
    float size = aMeta.y;
    float rot = aMeta.z;
    float cs = cos(rot);
    float sn = sin(rot);
    vec2 rotCorner = vec2(corner.x * cs - corner.y * sn, corner.x * sn + corner.y * cs) * size;
    vec4 mvCenter = modelViewMatrix * vec4(position, 1.0);
    mvCenter.xy += rotCorner;
    gl_Position = projectionMatrix * mvCenter;
  }
`;

const SMOKE_FRAG_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uLinearOutput;
  uniform float uBloomCap;
  uniform float uAtlasReady;
  uniform sampler2D uSmokeNormalAlphaTex;
  uniform sampler2D uSmokeHeatThickTex;
  varying vec4 vCol;
  varying vec2 vUv;
  varying vec4 vMeta;
  varying float vSeed;
  varying vec3 vSunBillboard;

  ${GLSL_BEACON_FINALIZE}

  vec2 computeBeaconAtlasUV(float frameIdx, vec2 localUv) {
    float f = clamp(floor(frameIdx + 0.5), 0.0, 63.0);
    float col = mod(f, 8.0);
    float row = floor(f / 8.0);
    vec2 clampedUv = clamp(localUv, 0.015, 0.985);
    return vec2((col + clampedUv.x) / 8.0, ((7.0 - row) + clampedUv.y) / 8.0);
  }

  float smokeHash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float smokeNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = smokeHash(i);
    float b = smokeHash(i + vec2(1.0, 0.0));
    float c = smokeHash(i + vec2(0.0, 1.0));
    float d = smokeHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float smokeFbm(vec2 p) {
    float v = 0.0;
    float a = 0.54;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i += 1) {
      v += a * smokeNoise(p);
      p = rot * p * 2.04 + vec2(13.7, 7.3);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    float alpha = vCol.a;
    if (alpha <= 0.004) discard;

    float life01 = vMeta.w;
    vec2 qc = vUv - 0.5;
    float boxFade = 1.0 - smoothstep(0.62, 0.96, max(abs(qc.x) * 2.0, abs(qc.y) * 2.0));

    // 主通道：8×8 多通道真实体积云图集（RGB 切线法线 + A 体积密度；G 光学厚度 + B 絮丝侵蚀）
    if (uAtlasReady > 0.5) {
      float fFloat = clamp(vMeta.x, 0.0, 62.999);
      float f0 = floor(fFloat);
      float f1 = min(63.0, f0 + 1.0);
      float ft = fract(fFloat);

      vec2 uv0 = computeBeaconAtlasUV(f0, vUv);
      vec2 uv1 = computeBeaconAtlasUV(f1, vUv);

      vec4 na = mix(texture2D(uSmokeNormalAlphaTex, uv0), texture2D(uSmokeNormalAlphaTex, uv1), ft);
      vec4 ht = mix(texture2D(uSmokeHeatThickTex, uv0), texture2D(uSmokeHeatThickTex, uv1), ft);

      float rawDens = na.a * boxFade;
      if (rawDens <= 0.01) discard;

      float erodeCut = smoothstep(0.36, 0.98, life01) * 0.68;
      float erodeMask = smoothstep(erodeCut - 0.14, erodeCut + 0.18, ht.b + rawDens * 0.42);
      float puff = rawDens * erodeMask;
      if (puff <= 0.006) discard;

      // 顶点已在观察空间按 rot 展开，此处直接用 rot 将切线空间法线旋回观察空间受光
      float rot = vMeta.z;
      float cs = cos(rot);
      float sn = sin(rot);
      vec3 tNorm = na.rgb * 2.0 - 1.0;
      vec2 nRotXY = vec2(tNorm.x * cs - tNorm.y * sn, tNorm.x * sn + tNorm.y * cs);
      vec3 wBillNorm = normalize(vec3(nRotXY.x, nRotXY.y, max(0.18, tNorm.z)));

      float ndl = clamp(dot(wBillNorm, vSunBillboard) * 0.85 + 0.22, 0.0, 1.0);
      float cavityAo = mix(0.38, 1.12, ht.g);
      float rimTerm = max(1e-4, clamp(1.0 - wBillNorm.z, 0.0, 1.0));
      float wrapRim = pow(rimTerm, 1.8) * max(0.0, dot(wBillNorm.xy, normalize(vSunBillboard.xy + vec2(1e-4)))) * 0.28;

      vec3 shadowCol = vCol.rgb * vec3(0.20, 0.25, 0.34);
      vec3 litCol = vCol.rgb * vec3(1.38, 1.24, 1.08) + vCol.rgb * 0.12;
      float lMix = clamp(ndl * cavityAo + wrapRim, 0.0, 1.0);
      vec3 rgb = mix(shadowCol, litCol, lMix);

      float aOut = alpha * puff;
      if (aOut < 0.005) discard;
      gl_FragColor = finalizeBeaconColor(rgb, aOut, uLinearOutput, uBloomCap);
      return;
    }

    // 同步兜底通道（图集异步加载首帧前 / 降级态使用）：SHD-008 球面柔边 boxFade + 3 层连续 fBM 体积烟
    vec2 q = qc * 2.0;
    float r2 = dot(q, q);
    if (r2 >= 1.0) discard;

    vec2 seedOff = vec2(fract(vSeed * 0.173) * 19.0, fract(vSeed * 0.317) * 19.0);
    vec2 nUv = q * 2.05 + seedOff + vec2(uTime * 0.10, -uTime * 0.14);
    float fbmC = smokeFbm(nUv);

    float rad = sqrt(r2);
    float wobble = (fbmC - 0.50) * (0.28 + 0.18 * life01) * smoothstep(0.05, 0.45, rad);
    float d = rad + wobble;
    float innerEdge = mix(0.22, 0.48, life01);
    float puff = (1.0 - smoothstep(innerEdge, 0.96, d)) * boxFade;
    puff = clamp(puff * mix(0.76, 1.08, fbmC), 0.0, 1.0);

    vec2 sun2d = normalize(vSunBillboard.xy + vec2(1e-4));
    float fbmSun = smokeFbm(nUv + sun2d * 0.24);
    float billowRelief = clamp((fbmC - fbmSun) * 2.2 + 0.5, 0.0, 1.0);

    vec3 sn = normalize(vec3(q.x, q.y, sqrt(max(0.10, 1.0 - min(r2, 0.94)))));
    float sphereLit = clamp((dot(sn, vSunBillboard) + 0.34) / 1.34, 0.0, 1.0);
    float lightMix = clamp(sphereLit * 0.66 + billowRelief * 0.34, 0.0, 1.0);

    vec3 shadowCol = vCol.rgb * vec3(0.22, 0.27, 0.35);
    vec3 litCol = vCol.rgb * vec3(1.34, 1.21, 1.06) + vCol.rgb * 0.10;
    vec3 rgb = mix(shadowCol, litCol, lightMix);

    float edgeThin = 1.0 - smoothstep(0.16, 0.90, d);
    rgb = mix(rgb * 0.88 + vec3(0.035, 0.040, 0.044) * life01, rgb, edgeThin * 0.72 + 0.28);

    alpha *= puff;
    if (alpha < 0.005) discard;
    gl_FragColor = finalizeBeaconColor(rgb, alpha, uLinearOutput, uBloomCap);
  }
`;

// ==================== 常量容量与静态几何布局 ====================
const MARKER_GRID_SEGS = 6;
const MARKER_GRID_COLS = MARKER_GRID_SEGS + 1;
const MARKER_GRID_VERTS = MARKER_GRID_COLS * MARKER_GRID_COLS;
const MARKER_QUADS_PER_BEACON = MARKER_GRID_SEGS * MARKER_GRID_SEGS;
const MARKER_VERTS_PER_BEACON = MARKER_QUADS_PER_BEACON * 6; // 216
const DECAL_VERTS_PER_BEACON = 12; // 2 组焦灰/彩粉斑椭圆
const PROP_MAX_VERTS_PER_BEACON = 320;

// 预计算 8 边形圆柱 cos/sin 表（零运行分配）
const OCT_SIDES = 8;
const OCT_COS = new Float32Array(OCT_SIDES + 1);
const OCT_SIN = new Float32Array(OCT_SIDES + 1);
for (let i = 0; i <= OCT_SIDES; i += 1) {
  const a = (i / OCT_SIDES) * TWO_PI;
  OCT_COS[i] = Math.cos(a);
  OCT_SIN[i] = Math.sin(a);
}

/**
 * 确定性哈希（避免无序外观克隆，同时保持零额外状态开销）。
 */
function hashSeedFromString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/**
 * 轻量确定性 PRNG（用于热路径粒子发射扰动，零堆分配）。
 */
function nextRand01(stateObj) {
  let x = stateObj.rngState | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  stateObj.rngState = x || 0x12345678;
  return ((stateObj.rngState >>> 0) % 1000003) / 1000003;
}

/**
 * 零堆分配风场采样器（与 `空投伞具与缓降渲染.mjs` 的 `sampleAirdropWind` 公式 100% 同源）。
 */
function sampleWindInto(x, y, z, t, windCfg, out) {
  const dirDeg = Number.isFinite(windCfg?.dirDeg) ? windCfg.dirDeg : AIRDROP_WIND_DEFAULTS.dirDeg;
  const baseSpeed = Number.isFinite(windCfg?.speedMps) ? windCfg.speedMps : AIRDROP_WIND_DEFAULTS.speedMps;
  const gustStrength = Number.isFinite(windCfg?.gustStrength) ? windCfg.gustStrength : AIRDROP_WIND_DEFAULTS.gustStrength;
  const rad = dirDeg * DEG2RAD;
  const bx = Math.cos(rad);
  const bz = Math.sin(rad);
  const altScale = 1.0 + 0.55 * clamp(y / 90.0, 0, 1);
  const gustWave = 1.0 + gustStrength * (
    0.55 * Math.sin(t * 1.15 - (x * bx + z * bz) * 0.045)
    + 0.45 * Math.sin(t * 2.1 - x * 0.03 + z * 0.025)
  );
  const spd = Math.max(0, baseSpeed * altScale * Math.max(0.2, gustWave));
  out.x = bx * spd;
  out.y = 0;
  out.z = bz * spd;
  out.dirX = bx;
  out.dirZ = bz;
  out.speed = spd;
}

function createEmptyBeaconSlot() {
  return {
    active: false,
    id: '',
    preset: BEACON_COLOR_PRESETS.dz_green,
    x: 0,
    y: 0,
    z: 0,
    radiusM: 3.4,
    yaw: 0,
    scale: 1.0,
    progress01: 0,
    phase: 'inbound',
    phaseSeed: 0,
    ageSec: 0,
    emitAccSec: 0,
    canisterX: 0,
    canisterY: 0,
    canisterZ: 0,
    canisterNx: 0,
    canisterNy: 1,
    canisterNz: 0,
    nozzleX: 0,
    nozzleY: 0,
    nozzleZ: 0,
    panelCenterX: 0,
    panelCenterZ: 0,
    // 旋翼下洗联动字段（零分配原地更新）
    dwIntensity: 0,
    dwSmoothed: 0,
    dwHasOrigin: false,
    dwOriginX: 0,
    dwOriginY: 0,
    dwOriginZ: 0,
    // 触地平滑消隐状态
    touchdownTriggered: false,
    touchdownAgeSec: 0,
    markerFade: 1.0,
    propFade: 1.0,
    emitStrength: 1.0,
    // 地形高程网格缓存（创建时采样一次，热路径零重采）
    markerHeights: new Float32Array(MARKER_GRID_VERTS),
    stainHeights: new Float32Array(8),
  };
}

function createEmptySmokeParticle() {
  return {
    active: false,
    beaconSlotIndex: -1,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    groundY: 0,
    size: 0.16,
    maxSize: 2.2,
    growRate: 0.65,
    rot: 0,
    rotVel: 0,
    seed: 0,
    frameIdx: 0,
    frameRate: 13,
    spawnAzCos: 1,
    spawnAzSin: 0,
    age: 0,
    ttl: 3.6,
    baseAlpha: 0.90,
    cr0: 0.020, cg0: 0.38, cb0: 0.068,
    cr1: 0.048, cg1: 0.56, cb1: 0.115,
    cr2: 0.15, cg2: 0.52, cb2: 0.19,
  };
}

/**
 * 战区空运拟真 DZ / LZ 彩色信号烟柱与贴地战术角标渲染系统。
 */
export class AirdropBeaconVfxSystem {
  constructor({
    THREE = null,
    root = null,
    support = null,
    linearOutput = false,
    sunDir = null,
    windConfig = null,
    maxBeacons = 24,
    maxSmokeParticles = 480,
    atlasBaseUrl = '/public/assets/vfx-explosion',
    sharedAtlasSource = null,
  } = {}) {
    this.THREE = THREE || null;
    this.root = root || null;
    this.support = support || null;
    this.linearOutput = Boolean(linearOutput);
    this.atlasBaseUrl = typeof atlasBaseUrl === 'string' && atlasBaseUrl.trim() ? atlasBaseUrl.trim().replace(/\/+$/, '') : '';
    this.sharedAtlasSource = sharedAtlasSource || null;
    this._ownsLoadedAtlases = true;
    this._unsubSharedAtlases = null;
    this.atlasReady = false;
    this.maxBeacons = clamp(Math.floor(Number(maxBeacons) || 24), 4, 64);
    this.maxSmokeParticles = clamp(Math.floor(Number(maxSmokeParticles) || 480), 64, 1600);
    this.windConfig = {
      speedMps: Number.isFinite(Number(windConfig?.speedMps)) ? Number(windConfig.speedMps) : AIRDROP_WIND_DEFAULTS.speedMps,
      dirDeg: Number.isFinite(Number(windConfig?.dirDeg)) ? Number(windConfig.dirDeg) : AIRDROP_WIND_DEFAULTS.dirDeg,
      gustStrength: Number.isFinite(Number(windConfig?.gustStrength)) ? Number(windConfig.gustStrength) : AIRDROP_WIND_DEFAULTS.gustStrength,
      flutterGain: Number.isFinite(Number(windConfig?.flutterGain)) ? Number(windConfig.flutterGain) : AIRDROP_WIND_DEFAULTS.flutterGain,
    };

    // 预分配太阳方向向量（兼容无 THREE 规则单测环境）
    this.sunDir = this.THREE
      ? new this.THREE.Vector3(-0.96, 1.32, 0.58).normalize()
      : { x: -0.554, y: 0.762, z: 0.335 };
    if (sunDir) this.setSunDirection(sunDir);

    this._seq = 0;
    this._disposed = false;
    this._rng = { rngState: 0x594406bd };
    this._windScratch = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0, speed: 0 };

    // 固定容量信标槽与 O(1) ID 索引表
    this._beacons = Array.from({ length: this.maxBeacons }, createEmptyBeaconSlot);
    this._idToSlot = new Map();

    // 固定容量烟雾粒子池与零分配排序缓冲
    this._smokePool = Array.from({ length: this.maxSmokeParticles }, createEmptySmokeParticle);
    this._sortIdx = new Int32Array(this.maxSmokeParticles);
    this._sortDist = new Float32Array(this.maxSmokeParticles);

    // 相机基底零分配缓存
    this._camRight = new Float32Array([1, 0, 0]);
    this._camUp = new Float32Array([0, 1, 0]);
    this._camPos = new Float32Array([0, 60, 60]);
    this._boundCamMatrix = this.THREE ? new this.THREE.Matrix4() : null;

    // 统计指标
    this._totalCreated = 0;
    this._totalTouchdowns = 0;
    this._totalRemoved = 0;
    this._totalParticlesSpawned = 0;
    this._lastDrawCalls = 0;

    // 3D 渲染批与离线 8×8 体积云图集（仅在提供 THREE 与 root 时构建）
    this._vfxGroup = null;
    this._propBatch = null;
    this._markerBatch = null;
    this._smokeBatch = null;
    this._fallbackNormalAlphaTex = null;
    this._fallbackHeatThickTex = null;
    this._loadedNormalAlphaTex = null;
    this._loadedHeatThickTex = null;

    if (this.THREE && this.root) {
      this._initRenderBatches();
    }
  }

  _createFallbackTex1x1(r, g, b, a) {
    const T = this.THREE;
    if (!T || typeof T.DataTexture !== 'function') return null;
    const tex = new T.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, T.RGBAFormat || 1023);
    tex.colorSpace = T.NoColorSpace || '';
    tex.minFilter = T.LinearFilter || 1006;
    tex.magFilter = T.LinearFilter || 1006;
    tex.needsUpdate = true;
    return tex;
  }

  _loadVolumetricSmokeAtlases() {
    const T = this.THREE;
    if (!T) return;

    // 优先借用外部共享体积云图集句柄（与 RealisticVfxEngine 共用同一对 GPU 纹理，零重复显存驻留）
    if (this.sharedAtlasSource && typeof this.sharedAtlasSource.subscribeVolumetricSmokeAtlases === 'function') {
      this._ownsLoadedAtlases = false;
      this._unsubSharedAtlases = this.sharedAtlasSource.subscribeVolumetricSmokeAtlases((snap) => {
        if (this._disposed) return;
        this._loadedNormalAlphaTex = snap?.normalAlphaTex || null;
        this._loadedHeatThickTex = snap?.heatThickTex || null;
        if (this._smokeBatch?.mat?.uniforms?.uSmokeNormalAlphaTex) {
          this._smokeBatch.mat.uniforms.uSmokeNormalAlphaTex.value = this._loadedNormalAlphaTex || this._fallbackNormalAlphaTex;
        }
        if (this._smokeBatch?.mat?.uniforms?.uSmokeHeatThickTex) {
          this._smokeBatch.mat.uniforms.uSmokeHeatThickTex.value = this._loadedHeatThickTex || this._fallbackHeatThickTex;
        }
        this.atlasReady = Boolean(this._loadedNormalAlphaTex && this._loadedHeatThickTex);
        if (this._smokeBatch?.mat?.uniforms?.uAtlasReady) {
          this._smokeBatch.mat.uniforms.uAtlasReady.value = this.atlasReady ? 1.0 : 0.0;
        }
      });
      return;
    }

    this._ownsLoadedAtlases = true;
    if (!this.atlasBaseUrl || typeof T.TextureLoader !== 'function') return;
    try {
      const loader = new T.TextureLoader();
      const applyTexParams = (tex) => {
        tex.flipY = true;
        if (T.NoColorSpace !== undefined) tex.colorSpace = T.NoColorSpace;
        tex.premultiplyAlpha = false;
        tex.generateMipmaps = false;
        if (T.LinearFilter !== undefined) {
          tex.minFilter = T.LinearFilter;
          tex.magFilter = T.LinearFilter;
        }
        if (T.ClampToEdgeWrapping !== undefined) {
          tex.wrapS = T.ClampToEdgeWrapping;
          tex.wrapT = T.ClampToEdgeWrapping;
        }
        tex.needsUpdate = true;
      };

      const syncReady = () => {
        this.atlasReady = Boolean(this._loadedNormalAlphaTex && this._loadedHeatThickTex);
        if (this._smokeBatch?.mat?.uniforms?.uAtlasReady) {
          this._smokeBatch.mat.uniforms.uAtlasReady.value = this.atlasReady ? 1.0 : 0.0;
        }
      };

      loader.load(
        `${this.atlasBaseUrl}/smoke_vol_normal_alpha.png`,
        (tex) => {
          if (this._disposed) {
            tex.dispose?.();
            return;
          }
          applyTexParams(tex);
          this._loadedNormalAlphaTex = tex;
          if (this._smokeBatch?.mat?.uniforms?.uSmokeNormalAlphaTex) {
            this._smokeBatch.mat.uniforms.uSmokeNormalAlphaTex.value = tex;
          }
          syncReady();
        },
        undefined,
        () => {},
      );

      loader.load(
        `${this.atlasBaseUrl}/smoke_vol_heat_thick.png`,
        (tex) => {
          if (this._disposed) {
            tex.dispose?.();
            return;
          }
          applyTexParams(tex);
          this._loadedHeatThickTex = tex;
          if (this._smokeBatch?.mat?.uniforms?.uSmokeHeatThickTex) {
            this._smokeBatch.mat.uniforms.uSmokeHeatThickTex.value = tex;
          }
          syncReady();
        },
        undefined,
        () => {},
      );
    } catch {
      // 无 DOM 环境（如无头 Node 单测直接传入真实 Three.js）时静默保持 1×1 DataTexture 兜底
    }
  }

  _initRenderBatches() {
    const T = this.THREE;
    this._vfxGroup = new T.Group();
    this._vfxGroup.name = 'airdrop_beacon_vfx_root';
    this.root.add(this._vfxGroup);

    // 1. 地面实体道具合批（贴近真实比例的侧躺 M18 战术发烟罐，1 DC）
    const maxPropVerts = this.maxBeacons * PROP_MAX_VERTS_PER_BEACON;
    const propPos = new Float32Array(maxPropVerts * 3);
    const propNorm = new Float32Array(maxPropVerts * 3);
    const propCol = new Float32Array(maxPropVerts * 3);
    const propFade = new Float32Array(maxPropVerts);
    const propGeo = new T.BufferGeometry();
    const propPosAttr = new T.BufferAttribute(propPos, 3).setUsage(T.DynamicDrawUsage);
    const propNormAttr = new T.BufferAttribute(propNorm, 3).setUsage(T.DynamicDrawUsage);
    const propColAttr = new T.BufferAttribute(propCol, 3).setUsage(T.DynamicDrawUsage);
    const propFadeAttr = new T.BufferAttribute(propFade, 1).setUsage(T.DynamicDrawUsage);
    propGeo.setAttribute('position', propPosAttr);
    propGeo.setAttribute('normal', propNormAttr);
    propGeo.setAttribute('aColor', propColAttr);
    propGeo.setAttribute('aFade', propFadeAttr);
    propGeo.setDrawRange(0, 0);
    const propMat = new T.ShaderMaterial({
      uniforms: {
        uSunDir: { value: this.sunDir },
        uLinearOutput: { value: this.linearOutput ? 1.0 : 0.0 },
        uBloomCap: { value: BLOOM_SAFE_LINEAR_CAP },
      },
      vertexShader: PROP_VERT_SHADER,
      fragmentShader: PROP_FRAG_SHADER,
      transparent: false,
      depthWrite: true,
      toneMapped: false,
      side: T.DoubleSide,
    });
    const propMesh = new T.Mesh(propGeo, propMat);
    propMesh.name = 'airdrop_beacon_props_batch';
    propMesh.frustumCulled = false;
    propMesh.renderOrder = 3;
    propMesh.visible = false;
    this._vfxGroup.add(propMesh);
    this._propBatch = {
      mesh: propMesh,
      geo: propGeo,
      mat: propMat,
      pos: propPos,
      norm: propNorm,
      col: propCol,
      fade: propFade,
      posAttr: propPosAttr,
      normAttr: propNormAttr,
      colAttr: propColAttr,
      fadeAttr: propFadeAttr,
      maxVerts: maxPropVerts,
      count: 0,
    };

    // 2. 贴地极淡微角标 + M18 罐口焦粉溅斑 + 烟柱地面动态软投影（三合一 1 DC）
    const maxMarkerVerts = this.maxBeacons * (MARKER_VERTS_PER_BEACON + DECAL_VERTS_PER_BEACON) + this.maxSmokeParticles * 6;
    const mkPos = new Float32Array(maxMarkerVerts * 3);
    const mkLocal = new Float32Array(maxMarkerVerts * 2);
    const mkCol = new Float32Array(maxMarkerVerts * 4);
    const mkEta = new Float32Array(maxMarkerVerts * 4);
    const mkParams = new Float32Array(maxMarkerVerts * 4);
    const mkGeo = new T.BufferGeometry();
    const mkPosAttr = new T.BufferAttribute(mkPos, 3).setUsage(T.DynamicDrawUsage);
    const mkLocalAttr = new T.BufferAttribute(mkLocal, 2).setUsage(T.DynamicDrawUsage);
    const mkColAttr = new T.BufferAttribute(mkCol, 4).setUsage(T.DynamicDrawUsage);
    const mkEtaAttr = new T.BufferAttribute(mkEta, 4).setUsage(T.DynamicDrawUsage);
    const mkParamsAttr = new T.BufferAttribute(mkParams, 4).setUsage(T.DynamicDrawUsage);
    mkGeo.setAttribute('position', mkPosAttr);
    mkGeo.setAttribute('aLocalXZ', mkLocalAttr);
    mkGeo.setAttribute('aMarkerCol', mkColAttr);
    mkGeo.setAttribute('aEtaCol', mkEtaAttr);
    mkGeo.setAttribute('aParams', mkParamsAttr);
    mkGeo.setDrawRange(0, 0);
    const mkMat = new T.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uLinearOutput: { value: this.linearOutput ? 1.0 : 0.0 },
        uBloomCap: { value: BLOOM_SAFE_LINEAR_CAP },
      },
      vertexShader: MARKER_VERT_SHADER,
      fragmentShader: MARKER_FRAG_SHADER,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      side: T.DoubleSide,
    });
    const mkMesh = new T.Mesh(mkGeo, mkMat);
    mkMesh.name = 'airdrop_beacon_markers_batch';
    mkMesh.frustumCulled = false;
    mkMesh.renderOrder = 2;
    mkMesh.visible = false;
    this._vfxGroup.add(mkMesh);
    this._markerBatch = {
      mesh: mkMesh,
      geo: mkGeo,
      mat: mkMat,
      pos: mkPos,
      local: mkLocal,
      col: mkCol,
      eta: mkEta,
      params: mkParams,
      posAttr: mkPosAttr,
      localAttr: mkLocalAttr,
      colAttr: mkColAttr,
      etaAttr: mkEtaAttr,
      paramsAttr: mkParamsAttr,
      maxVerts: maxMarkerVerts,
      count: 0,
    };

    // 3. 8×8 真体积云 + SHD-008 兜底彩色信号烟柱粒子合批（1 DC）
    this._fallbackNormalAlphaTex = this._createFallbackTex1x1(128, 128, 255, 0);
    this._fallbackHeatThickTex = this._createFallbackTex1x1(0, 128, 128, 255);

    const maxSmokeVerts = this.maxSmokeParticles * 6;
    const smPos = new Float32Array(maxSmokeVerts * 3);
    const smCol = new Float32Array(maxSmokeVerts * 4);
    const smUv = new Float32Array(maxSmokeVerts * 2);
    const smMeta = new Float32Array(maxSmokeVerts * 4);
    const smSeed = new Float32Array(maxSmokeVerts);
    const smGeo = new T.BufferGeometry();
    const smPosAttr = new T.BufferAttribute(smPos, 3).setUsage(T.DynamicDrawUsage);
    const smColAttr = new T.BufferAttribute(smCol, 4).setUsage(T.DynamicDrawUsage);
    const smUvAttr = new T.BufferAttribute(smUv, 2).setUsage(T.DynamicDrawUsage);
    const smMetaAttr = new T.BufferAttribute(smMeta, 4).setUsage(T.DynamicDrawUsage);
    const smSeedAttr = new T.BufferAttribute(smSeed, 1).setUsage(T.DynamicDrawUsage);
    smGeo.setAttribute('position', smPosAttr);
    smGeo.setAttribute('aCol', smColAttr);
    smGeo.setAttribute('uv', smUvAttr);
    smGeo.setAttribute('aMeta', smMetaAttr);
    smGeo.setAttribute('aSeed', smSeedAttr);
    smGeo.setDrawRange(0, 0);
    const smMat = new T.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: this.sunDir },
        uLinearOutput: { value: this.linearOutput ? 1.0 : 0.0 },
        uBloomCap: { value: BLOOM_SAFE_LINEAR_CAP },
        uAtlasReady: { value: 0.0 },
        uSmokeNormalAlphaTex: { value: this._fallbackNormalAlphaTex },
        uSmokeHeatThickTex: { value: this._fallbackHeatThickTex },
      },
      vertexShader: SMOKE_VERT_SHADER,
      fragmentShader: SMOKE_FRAG_SHADER,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: T.DoubleSide,
      blending: T.NormalBlending,
    });
    const smMesh = new T.Mesh(smGeo, smMat);
    smMesh.name = 'airdrop_beacon_smoke_batch';
    smMesh.frustumCulled = false;
    smMesh.renderOrder = 10;
    smMesh.visible = false;
    this._vfxGroup.add(smMesh);
    this._smokeBatch = {
      mesh: smMesh,
      geo: smGeo,
      mat: smMat,
      pos: smPos,
      col: smCol,
      uv: smUv,
      meta: smMeta,
      seed: smSeed,
      posAttr: smPosAttr,
      colAttr: smColAttr,
      uvAttr: smUvAttr,
      metaAttr: smMetaAttr,
      seedAttr: smSeedAttr,
      maxVerts: maxSmokeVerts,
      count: 0,
    };

    this._loadVolumetricSmokeAtlases();
  }

  /**
   * 越界安全地形高程采样（严禁使用 `heightAt() ?? 0`，显式校验 `Number.isFinite`）。
   */
  groundYAt(x, z) {
    const fx = Number.isFinite(x) ? x : 0;
    const fz = Number.isFinite(z) ? z : 0;
    let raw = 0;
    if (typeof this.support?.safeHeightAt === 'function') {
      raw = this.support.safeHeightAt(fx, fz);
    } else if (typeof this.support?.heightAt === 'function') {
      raw = this.support.heightAt(fx, fz);
    }
    return Number.isFinite(raw) ? raw : 0;
  }

  setLinearOutput(flag) {
    const next = Boolean(flag);
    this.linearOutput = next;
    const val = next ? 1.0 : 0.0;
    if (this._propBatch) this._propBatch.mat.uniforms.uLinearOutput.value = val;
    if (this._markerBatch) this._markerBatch.mat.uniforms.uLinearOutput.value = val;
    if (this._smokeBatch) this._smokeBatch.mat.uniforms.uLinearOutput.value = val;
  }

  setSunDirection(dir) {
    if (!dir) return;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    if (Array.isArray(dir)) {
      dx = Number(dir[0]);
      dy = Number(dir[1]);
      dz = Number(dir[2]);
    } else if (typeof dir === 'object') {
      dx = Number(dir.x);
      dy = Number(dir.y);
      dz = Number(dir.z);
    }
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return;
    const nx = dx / len;
    const ny = dy / len;
    const nz = dz / len;
    if (typeof this.sunDir.set === 'function') {
      this.sunDir.set(nx, ny, nz);
    } else {
      this.sunDir.x = nx;
      this.sunDir.y = ny;
      this.sunDir.z = nz;
    }
  }

  _bakeBeaconTerrainCache(b) {
    const cy = Math.cos(b.yaw);
    const sy = Math.sin(b.yaw);
    const sc = b.scale;

    // 1. 贴地角标 7×7 地形高程采样缓存
    const halfSpan = b.radiusM * 1.32;
    let idx = 0;
    for (let rz = 0; rz <= MARKER_GRID_SEGS; rz += 1) {
      const lz = ((rz / MARKER_GRID_SEGS) * 2.0 - 1.0) * halfSpan;
      for (let rx = 0; rx <= MARKER_GRID_SEGS; rx += 1) {
        const lx = ((rx / MARKER_GRID_SEGS) * 2.0 - 1.0) * halfSpan;
        const wx = b.x + lx * cy + lz * sy;
        const wz = b.z - lx * sy + lz * cy;
        b.markerHeights[idx] = this.groundYAt(wx, wz) + 0.055;
        idx += 1;
      }
    }

    // 2. M18 微型发烟罐抛落侧躺贴地（紧贴目标中心点微偏位置，罐长 0.29m，直径 0.125m）
    const canLx = 0.14 * sc;
    const canLz = 0.24 * sc;
    b.canisterX = b.x + canLx * cy + canLz * sy;
    b.canisterZ = b.z - canLx * sy + canLz * cy;
    b.canisterY = this.groundYAt(b.canisterX, b.canisterZ);

    const layAng = b.yaw + 0.65;
    const ux0 = Math.cos(layAng);
    const uz0 = Math.sin(layAng);
    const eps = 0.35;
    const hBack = this.groundYAt(b.canisterX - ux0 * eps, b.canisterZ - uz0 * eps);
    const hFront = this.groundYAt(b.canisterX + ux0 * eps, b.canisterZ + uz0 * eps);
    const uy0 = clamp((hFront - hBack) / (2 * eps), -0.45, 0.45) + 0.14;
    const ul = Math.hypot(ux0, uy0, uz0) || 1;
    b.canisterNx = ux0 / ul;
    b.canisterNy = uy0 / ul;
    b.canisterNz = uz0 / ul;

    // 喷烟喷口位于侧躺 M18 罐顶金属盖外端
    const canLen = 0.285 * sc;
    const canHalfD = 0.0625 * sc;
    b.nozzleX = b.canisterX + b.canisterNx * canLen;
    b.nozzleY = b.canisterY + canHalfD + 0.015 + b.canisterNy * canLen;
    b.nozzleZ = b.canisterZ + b.canisterNz * canLen;
    b.panelCenterX = b.nozzleX;
    b.panelCenterZ = b.nozzleZ;

    // 3. 预采喷口焦灰印（0..3）与彩粉溅斑（4..7）贴地四角高程
    const tx0 = -b.canisterNz;
    const tz0 = b.canisterNx;
    const tl0 = Math.hypot(tx0, tz0) || 1;
    const perpX = tx0 / tl0;
    const perpZ = tz0 / tl0;
    const dirX = b.canisterNx / (Math.hypot(b.canisterNx, b.canisterNz) || 1);
    const dirZ = b.canisterNz / (Math.hypot(b.canisterNx, b.canisterNz) || 1);

    const s0x = b.nozzleX + dirX * (0.08 * sc);
    const s0z = b.nozzleZ + dirZ * (0.08 * sc);
    const r0U = 0.24 * sc;
    const r0V = 0.18 * sc;
    b.stainHeights[0] = this.groundYAt(s0x - dirX * r0U - perpX * r0V, s0z - dirZ * r0U - perpZ * r0V) + 0.042;
    b.stainHeights[1] = this.groundYAt(s0x + dirX * r0U - perpX * r0V, s0z + dirZ * r0U - perpZ * r0V) + 0.042;
    b.stainHeights[2] = this.groundYAt(s0x + dirX * r0U + perpX * r0V, s0z + dirZ * r0U + perpZ * r0V) + 0.042;
    b.stainHeights[3] = this.groundYAt(s0x - dirX * r0U + perpX * r0V, s0z - dirZ * r0U + perpZ * r0V) + 0.042;

    const s1x = b.nozzleX + dirX * (0.24 * sc);
    const s1z = b.nozzleZ + dirZ * (0.24 * sc);
    const r1U = 0.42 * sc;
    const r1V = 0.28 * sc;
    b.stainHeights[4] = this.groundYAt(s1x - dirX * r1U - perpX * r1V, s1z - dirZ * r1U - perpZ * r1V) + 0.040;
    b.stainHeights[5] = this.groundYAt(s1x + dirX * r1U - perpX * r1V, s1z + dirZ * r1U - perpZ * r1V) + 0.040;
    b.stainHeights[6] = this.groundYAt(s1x + dirX * r1U + perpX * r1V, s1z + dirZ * r1U + perpZ * r1V) + 0.040;
    b.stainHeights[7] = this.groundYAt(s1x - dirX * r1U + perpX * r1V, s1z - dirZ * r1U + perpZ * r1V) + 0.040;
  }

  /**
   * 创建一个空投 DZ / LZ 战术信标实例，返回稳定 `id`。
   */
  createBeacon(opts = {}) {
    if (this._disposed) return null;
    const cfg = opts && typeof opts === 'object' ? opts : {};

    let id = (typeof cfg.id === 'string' && cfg.id.trim()) ? cfg.id.trim() : '';
    if (!id) {
      this._seq += 1;
      id = `beacon_${this._seq}`;
    }

    // 坐标提取（兼容 { x, z } / { pos } / { position } / { targetPos } / [x, y, z]）
    const pSrc = cfg.targetPos || cfg.position || cfg.pos || cfg;
    const isArr = Array.isArray(pSrc);
    const rx = Number(isArr ? pSrc[0] : (pSrc?.x ?? cfg.x ?? 0));
    const rz = Number(isArr ? pSrc[2] : (pSrc?.z ?? cfg.z ?? 0));
    const x = Number.isFinite(rx) ? rx : 0;
    const z = Number.isFinite(rz) ? rz : 0;
    const ry = Number(isArr ? pSrc[1] : (pSrc?.y ?? cfg.y));
    const y = Number.isFinite(ry) ? ry : this.groundYAt(x, z);

    const preset = resolveBeaconPreset(cfg.preset || cfg.colorPreset || cfg.kind || 'dz_green');
    const rawRad = Number(cfg.radiusM ?? cfg.radius);
    const radiusM = clamp(Number.isFinite(rawRad) ? rawRad : preset.defaultRadiusM, 1.5, 14.0);
    const rawScale = Number(cfg.scale);
    const scale = clamp(Number.isFinite(rawScale) ? rawScale : 1.0, 0.5, 2.2);
    const seed01 = hashSeedFromString(`${id}:${Math.round(x)}:${Math.round(z)}`);
    const rawYaw = Number(cfg.yaw ?? cfg.headingRad);
    const yaw = Number.isFinite(rawYaw) ? rawYaw : (seed01 * TWO_PI);
    const progress01 = clamp(Number.isFinite(Number(cfg.progress01)) ? Number(cfg.progress01) : 0, 0, 1);
    const phase = typeof cfg.phase === 'string' && cfg.phase.trim() ? cfg.phase.trim() : 'inbound';

    // 若同 ID 已存在则原地更新；否则分配空闲槽（满槽时回收最早的触地消隐槽，再其次回收最老槽）
    let slotIdx = this._idToSlot.has(id) ? this._idToSlot.get(id) : -1;
    if (slotIdx < 0) {
      for (let i = 0; i < this.maxBeacons; i += 1) {
        if (!this._beacons[i].active) {
          slotIdx = i;
          break;
        }
      }
      if (slotIdx < 0) {
        let pickIdx = 0;
        let bestScore = -1;
        for (let i = 0; i < this.maxBeacons; i += 1) {
          const cand = this._beacons[i];
          const score = (cand.touchdownTriggered ? 10000 : 0) + cand.ageSec;
          if (score > bestScore) {
            bestScore = score;
            pickIdx = i;
          }
        }
        const evicted = this._beacons[pickIdx];
        if (evicted.active && evicted.id) {
          this._idToSlot.delete(evicted.id);
          this._clearParticlesForSlot(pickIdx);
        }
        slotIdx = pickIdx;
      }
    }

    const b = this._beacons[slotIdx];
    b.active = true;
    b.id = id;
    b.preset = preset;
    b.x = x;
    b.y = y;
    b.z = z;
    b.radiusM = radiusM;
    b.yaw = yaw;
    b.scale = scale;
    b.progress01 = progress01;
    b.phase = phase;
    b.phaseSeed = seed01 * TWO_PI;
    b.ageSec = 0;
    b.emitAccSec = 0.04; // 首帧即喷出初团信号烟
    b.dwIntensity = 0;
    b.dwSmoothed = 0;
    b.dwHasOrigin = false;
    b.dwOriginX = x;
    b.dwOriginY = y + 12.0;
    b.dwOriginZ = z;
    b.touchdownTriggered = false;
    b.touchdownAgeSec = 0;
    b.markerFade = 1.0;
    b.propFade = 1.0;
    b.emitStrength = 1.0;

    this._idToSlot.set(id, slotIdx);
    this._bakeBeaconTerrainCache(b);
    this._totalCreated += 1;
    return id;
  }

  /**
   * 联动旋翼下洗气流：直升机/鱼鹰抵近悬停时压扁烟柱并向四周贴地翻滚吹散（热路径零分配）。
   */
  setBeaconDownwash(id, intensity, originWorldPos = null) {
    if (this._disposed || !id) return false;
    const slotIdx = this._idToSlot.get(id);
    if (slotIdx === undefined) return false;
    const b = this._beacons[slotIdx];
    if (!b || !b.active) return false;

    const rawInt = Number(intensity);
    b.dwIntensity = clamp(Number.isFinite(rawInt) ? rawInt : 0, 0, 2.0);
    if (originWorldPos) {
      let ox = NaN;
      let oy = NaN;
      let oz = NaN;
      if (Array.isArray(originWorldPos)) {
        ox = Number(originWorldPos[0]);
        oy = Number(originWorldPos[1]);
        oz = Number(originWorldPos[2]);
      } else if (typeof originWorldPos === 'object') {
        ox = Number(originWorldPos.x);
        oy = Number(originWorldPos.y);
        oz = Number(originWorldPos.z);
      }
      if (Number.isFinite(ox) && Number.isFinite(oz)) {
        b.dwHasOrigin = true;
        b.dwOriginX = ox;
        b.dwOriginY = Number.isFinite(oy) ? oy : (b.y + 12.0);
        b.dwOriginZ = oz;
      }
    } else if (b.dwIntensity <= 0.001) {
      b.dwHasOrigin = false;
      b.dwOriginX = b.x;
      b.dwOriginY = b.y + 12.0;
      b.dwOriginZ = b.z;
    }
    return true;
  }

  /**
   * 更新信标 ETA 进度（0..1）与当前阶段（`'inbound' | 'approach' | 'descent' | 'hover' | 'sling' | 'touchdown' | 'fadeout'`）。
   */
  setBeaconProgress(id, progress01, phase = null) {
    if (this._disposed || !id) return false;
    const slotIdx = this._idToSlot.get(id);
    if (slotIdx === undefined) return false;
    const b = this._beacons[slotIdx];
    if (!b || !b.active) return false;

    const p = Number(progress01);
    if (Number.isFinite(p)) {
      b.progress01 = clamp(p, 0, 1);
    }
    if (typeof phase === 'string' && phase.trim()) {
      const nextPhase = phase.trim();
      b.phase = nextPhase;
      if ((nextPhase === 'touchdown' || nextPhase === 'fadeout') && !b.touchdownTriggered) {
        this.triggerBeaconTouchdown(id);
      }
    }
    return true;
  }

  /**
   * 触发载具触地平滑消隐：停止发烟罐喷发、角标 0.85s 柔和退场、已有烟柱顺风自然散尽、地面道具 Bayer 溶解回收。
   */
  triggerBeaconTouchdown(id) {
    if (this._disposed || !id) return false;
    const slotIdx = this._idToSlot.get(id);
    if (slotIdx === undefined) return false;
    const b = this._beacons[slotIdx];
    if (!b || !b.active) return false;
    if (b.touchdownTriggered) return true;

    b.touchdownTriggered = true;
    b.touchdownAgeSec = 0;
    b.progress01 = 1.0;
    b.phase = 'touchdown';
    this._totalTouchdowns += 1;
    return true;
  }

  /**
   * 立即移除指定信标并回收其道具、角标与归属烟雾粒子槽。
   */
  removeBeacon(id) {
    if (!id) return false;
    const slotIdx = this._idToSlot.get(id);
    if (slotIdx === undefined) return false;
    const b = this._beacons[slotIdx];
    this._idToSlot.delete(id);
    if (b) {
      b.active = false;
      b.id = '';
      b.dwIntensity = 0;
      b.dwSmoothed = 0;
      b.touchdownTriggered = false;
      b.markerFade = 0;
      b.propFade = 0;
    }
    this._clearParticlesForSlot(slotIdx);
    this._totalRemoved += 1;
    return true;
  }

  _clearParticlesForSlot(slotIdx) {
    for (let i = 0; i < this.maxSmokeParticles; i += 1) {
      const p = this._smokePool[i];
      if (p.active && p.beaconSlotIndex === slotIdx) {
        p.active = false;
        p.beaconSlotIndex = -1;
      }
    }
  }

  _allocSmokeParticle() {
    let oldestIdx = -1;
    let oldestRatio = -1;
    for (let i = 0; i < this.maxSmokeParticles; i += 1) {
      const p = this._smokePool[i];
      if (!p.active) return p;
      const ratio = p.age / Math.max(0.1, p.ttl);
      if (ratio > oldestRatio) {
        oldestRatio = ratio;
        oldestIdx = i;
      }
    }
    return oldestIdx >= 0 ? this._smokePool[oldestIdx] : null;
  }

  _spawnBeaconSmokePuff(b, slotIdx, simClock) {
    const p = this._allocSmokeParticle();
    if (!p) return;

    const r1 = nextRand01(this._rng);
    const r2 = nextRand01(this._rng);
    const r3 = nextRand01(this._rng);
    const r4 = nextRand01(this._rng);
    const az = r1 * TWO_PI;
    const azCos = Math.cos(az);
    const azSin = Math.sin(az);

    const w = this._windScratch;
    sampleWindInto(b.nozzleX, 0.8, b.nozzleZ, simClock, this.windConfig, w);

    const dw = b.dwSmoothed;
    const sc = b.scale;
    const preset = b.preset;

    p.active = true;
    p.beaconSlotIndex = slotIdx;
    p.groundY = b.canisterY;

    // 从侧躺 M18 罐端盖烟孔紧致射出（极微初团后逐层翻滚澎湃膨胀）
    const nozzleJitter = (0.025 + 0.055 * dw) * sc;
    p.x = b.nozzleX + azCos * nozzleJitter;
    p.y = Math.max(b.canisterY + 0.09 * sc, b.nozzleY + (r2 - 0.15) * 0.04 * sc);
    p.z = b.nozzleZ + azSin * nozzleJitter;

    const jetUp = (1.95 + r2 * 1.15) * sc * (1.0 - 0.68 * clamp(dw, 0, 1.35));
    const radialOut = (0.20 + r3 * 0.32 + dw * 2.90) * sc;
    p.vx = b.canisterNx * 0.62 + azCos * radialOut + w.x * 0.18;
    p.vy = Math.max(0.18, jetUp);
    p.vz = b.canisterNz * 0.62 + azSin * radialOut + w.z * 0.18;

    p.size = (0.14 + r3 * 0.06 + dw * 0.06) * sc;
    p.maxSize = (2.15 + r4 * 0.95 + dw * 0.50) * sc;
    p.growRate = (0.64 + r4 * 0.30 + dw * 0.40) * sc;
    p.rot = r1 * TWO_PI;
    p.rotVel = (r2 - 0.5) * 1.32;
    p.seed = r3 * 25.0 + r4 * 6.283;
    p.frameIdx = Math.floor(r3 * 10);
    p.frameRate = lerp(12.0, 16.0, r4);
    p.spawnAzCos = azCos;
    p.spawnAzSin = azSin;
    p.age = 0;
    p.ttl = (3.55 + r4 * 1.40) * (1.0 - 0.24 * clamp(dw, 0, 1.2));
    // 强旋翼下洗稀释单团不透明度，保留着陆区眼区可读性并呈现贴地翻滚环形烟幕
    const dwThin = 1.0 - 0.38 * clamp(dw, 0, 1.35);
    p.baseAlpha = preset.smokeBaseAlpha * dwThin * (0.88 + r2 * 0.12) * b.emitStrength;

    p.cr0 = preset.smokeCore[0];
    p.cg0 = preset.smokeCore[1];
    p.cb0 = preset.smokeCore[2];
    p.cr1 = preset.smokeMid[0];
    p.cg1 = preset.smokeMid[1];
    p.cb1 = preset.smokeMid[2];
    p.cr2 = preset.smokeTail[0];
    p.cg2 = preset.smokeTail[1];
    p.cb2 = preset.smokeTail[2];

    this._totalParticlesSpawned += 1;
  }

  // ==================== 零分配地面道具顶点写入助手 ====================
  _pushPropVert(x, y, z, nx, ny, nz, cr, cg, cb, fade) {
    const b = this._propBatch;
    if (!b || b.count >= b.maxVerts) return;
    const i = b.count;
    const i3 = i * 3;
    b.pos[i3] = x;
    b.pos[i3 + 1] = y;
    b.pos[i3 + 2] = z;
    b.norm[i3] = nx;
    b.norm[i3 + 1] = ny;
    b.norm[i3 + 2] = nz;
    b.col[i3] = cr;
    b.col[i3 + 1] = cg;
    b.col[i3 + 2] = cb;
    b.fade[i] = fade;
    b.count = i + 1;
  }

  _pushPropTri(ax, ay, az, bx, by, bz, cx, cy, cz, cr, cg, cb, fade, shade = 1.0) {
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    const r = cr * shade;
    const g = cg * shade;
    const bl = cb * shade;
    this._pushPropVert(ax, ay, az, nx, ny, nz, r, g, bl, fade);
    this._pushPropVert(bx, by, bz, nx, ny, nz, r, g, bl, fade);
    this._pushPropVert(cx, cy, cz, nx, ny, nz, r, g, bl, fade);
  }

  _pushPropQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, cr, cg, cb, fade, shade = 1.0) {
    this._pushPropTri(ax, ay, az, bx, by, bz, cx, cy, cz, cr, cg, cb, fade, shade);
    this._pushPropTri(ax, ay, az, cx, cy, cz, dx, dy, dz, cr, cg, cb, fade, shade);
  }

  /**
   * 写入沿自定义正交基 (tx,ty,tz) / (ux,uy,uz) / (fx,fy,fz) 摆放的 8 棱柱（M18 发烟罐筒身/色带/盖帽）。
   */
  _pushCanisterCylinder(ox, oy, oz, tx, ty, tz, ux, uy, uz, fx, fy, fz, rBot, rTop, y0, y1, cr, cg, cb, fade, capTop) {
    for (let s = 0; s < OCT_SIDES; s += 1) {
      const c0 = OCT_COS[s];
      const s0 = OCT_SIN[s];
      const c1 = OCT_COS[s + 1];
      const s1 = OCT_SIN[s + 1];

      const p0x = ox + ux * y0 + (tx * c0 + fx * s0) * rBot;
      const p0y = oy + uy * y0 + (ty * c0 + fy * s0) * rBot;
      const p0z = oz + uz * y0 + (tz * c0 + fz * s0) * rBot;

      const p1x = ox + ux * y0 + (tx * c1 + fx * s1) * rBot;
      const p1y = oy + uy * y0 + (ty * c1 + fy * s1) * rBot;
      const p1z = oz + uz * y0 + (tz * c1 + fz * s1) * rBot;

      const p2x = ox + ux * y1 + (tx * c1 + fx * s1) * rTop;
      const p2y = oy + uy * y1 + (ty * c1 + fy * s1) * rTop;
      const p2z = oz + uz * y1 + (tz * c1 + fz * s1) * rTop;

      const p3x = ox + ux * y1 + (tx * c0 + fx * s0) * rTop;
      const p3y = oy + uy * y1 + (ty * c0 + fy * s0) * rTop;
      const p3z = oz + uz * y1 + (tz * c0 + fz * s0) * rTop;

      const sideShade = 0.86 + 0.14 * c0;
      this._pushPropQuad(p0x, p0y, p0z, p1x, p1y, p1z, p2x, p2y, p2z, p3x, p3y, p3z, cr, cg, cb, fade, sideShade);

      if (capTop) {
        const topCx = ox + ux * y1;
        const topCy = oy + uy * y1;
        const topCz = oz + uz * y1;
        this._pushPropTri(topCx, topCy, topCz, p3x, p3y, p3z, p2x, p2y, p2z, cr, cg, cb, fade, 1.05);
      }
    }
  }

  _writeBeaconProps(b, _simClock) {
    const fade = b.propFade;
    if (fade <= 0.005) return;

    const sc = b.scale;
    const preset = b.preset;

    // 真实缩比侧躺微型 M18 战术发烟罐（直径 ~0.125m · 长 ~0.29m；无夸张 VS-17 布板）
    const ux = b.canisterNx;
    const uy = b.canisterNy;
    const uz = b.canisterNz;
    // 水平切向基 T = normalize(cross((0, 1, 0), U)) = (uz, 0, -ux)，全方向稳定无奇点
    let tx = uz;
    let ty = 0;
    let tz = -ux;
    let tl = Math.hypot(tx, ty, tz);
    if (tl < 1e-4) {
      tx = 1; ty = 0; tz = 0; tl = 1;
    }
    tx /= tl; tz /= tl;
    const fx = uy * tz - uz * ty;
    const fy = uz * tx - ux * tz;
    const fz = ux * ty - uy * tx;

    const rCan = 0.0625 * sc;
    const cx = b.canisterX;
    const cy0 = b.canisterY + rCan + 0.014;
    const cz = b.canisterZ;

    // 侧躺罐身细微贴地接触阴影（+Y 朝向 CCW 绕序，椭圆伸展沿罐轴）
    const mx = cx + ux * (0.145 * sc);
    const my = b.canisterY + 0.018;
    const mz = cz + uz * (0.145 * sc);
    const dirLenXZ = Math.hypot(ux, uz) || 1;
    const dirX = ux / dirLenXZ;
    const dirZ = uz / dirLenXZ;
    const shPerp = 0.105 * sc;
    const shAlong = 0.185 * sc;
    for (let s = 0; s < OCT_SIDES; s += 1) {
      const c0 = OCT_COS[s];
      const s0 = OCT_SIN[s];
      const c1 = OCT_COS[s + 1];
      const s1 = OCT_SIN[s + 1];
      this._pushPropTri(
        mx, my, mz,
        mx + tx * (c1 * shPerp) + dirX * (s1 * shAlong), my, mz + tz * (c1 * shPerp) + dirZ * (s1 * shAlong),
        mx + tx * (c0 * shPerp) + dirX * (s0 * shAlong), my, mz + tz * (c0 * shPerp) + dirZ * (s0 * shAlong),
        0.025, 0.030, 0.024, fade, 1.0,
      );
    }

    // 罐底封闭底盖（朝向 -U）
    for (let s = 0; s < OCT_SIDES; s += 1) {
      const c0 = OCT_COS[s];
      const s0 = OCT_SIN[s];
      const c1 = OCT_COS[s + 1];
      const s1 = OCT_SIN[s + 1];
      this._pushPropTri(
        cx, cy0, cz,
        cx + (tx * c1 + fx * s1) * rCan, cy0 + (ty * c1 + fy * s1) * rCan, cz + (tz * c1 + fz * s1) * rCan,
        cx + (tx * c0 + fx * s0) * rCan, cy0 + (ty * c0 + fy * s0) * rCan, cz + (tz * c0 + fz * s0) * rCan,
        0.10, 0.14, 0.08, fade, 0.85,
      );
    }

    // M18 军绿罐身 + 彩色识别环带 + 深灰引信顶盖 + 顶部排烟暗孔
    this._pushCanisterCylinder(cx, cy0, cz, tx, ty, tz, ux, uy, uz, fx, fy, fz, rCan, rCan, 0.0, 0.17 * sc, 0.14, 0.19, 0.11, fade, false);
    this._pushCanisterCylinder(cx, cy0, cz, tx, ty, tz, ux, uy, uz, fx, fy, fz, 0.065 * sc, 0.065 * sc, 0.17 * sc, 0.24 * sc, preset.canisterBandColor[0], preset.canisterBandColor[1], preset.canisterBandColor[2], fade, false);
    this._pushCanisterCylinder(cx, cy0, cz, tx, ty, tz, ux, uy, uz, fx, fy, fz, 0.062 * sc, 0.044 * sc, 0.24 * sc, 0.285 * sc, 0.09, 0.10, 0.11, fade, true);
    this._pushCanisterCylinder(cx, cy0, cz, tx, ty, tz, ux, uy, uz, fx, fy, fz, 0.024 * sc, 0.024 * sc, 0.282 * sc, 0.295 * sc, 0.025, 0.025, 0.03, fade, true);

    // 侧挂压柄（M18 Spoon 翻折贴地）
    const spW = 0.016 * sc;
    const spOut = 0.072 * sc;
    const spY0 = 0.06 * sc;
    const spY1 = 0.26 * sc;
    this._pushPropQuad(
      cx + fx * spOut - tx * spW + ux * spY0, cy0 + fy * spOut - ty * spW + uy * spY0, cz + fz * spOut - tz * spW + uz * spY0,
      cx + fx * spOut + tx * spW + ux * spY0, cy0 + fy * spOut + ty * spW + uy * spY0, cz + fz * spOut + tz * spW + uz * spY0,
      cx + fx * (spOut * 0.88) + tx * spW + ux * spY1, cy0 + fy * (spOut * 0.88) + ty * spW + uy * spY1, cz + fz * (spOut * 0.88) + tz * spW + uz * spY1,
      cx + fx * (spOut * 0.88) - tx * spW + ux * spY1, cy0 + fy * (spOut * 0.88) - ty * spW + uy * spY1, cz + fz * (spOut * 0.88) - tz * spW + uz * spY1,
      0.16, 0.18, 0.15, fade, 0.95,
    );
  }

  // ==================== 零分配贴地战术角标 + 罐口焦粉斑 + 地面烟影网格写入 ====================
  _writeBeaconMarker(b) {
    const mb = this._markerBatch;
    if (!mb) return;
    const alpha = b.preset.markerAlpha * b.markerFade;
    if (alpha > 0.004 && mb.count + MARKER_VERTS_PER_BEACON <= mb.maxVerts) {
      const cy = Math.cos(b.yaw);
      const sy = Math.sin(b.yaw);
      const halfSpan = b.radiusM * 1.32;
      const mr = b.preset.markerColor[0];
      const mg = b.preset.markerColor[1];
      const mbl = b.preset.markerColor[2];
      const er = b.preset.etaColor[0];
      const eg = b.preset.etaColor[1];
      const eb = b.preset.etaColor[2];
      const prog = b.progress01;
      const isLZ = b.preset.kind === 'lz' ? 1.0 : 0.0;
      const dw = b.dwSmoothed;
      const phaseSeed = b.phaseSeed;

      for (let rz = 0; rz < MARKER_GRID_SEGS; rz += 1) {
        const nz0 = (rz / MARKER_GRID_SEGS) * 2.0 - 1.0;
        const nz1 = ((rz + 1) / MARKER_GRID_SEGS) * 2.0 - 1.0;
        const uZ0 = nz0 * 1.32;
        const uZ1 = nz1 * 1.32;
        const lz0 = nz0 * halfSpan;
        const lz1 = nz1 * halfSpan;

        for (let rx = 0; rx < MARKER_GRID_SEGS; rx += 1) {
          const nx0 = (rx / MARKER_GRID_SEGS) * 2.0 - 1.0;
          const nx1 = ((rx + 1) / MARKER_GRID_SEGS) * 2.0 - 1.0;
          const uX0 = nx0 * 1.32;
          const uX1 = nx1 * 1.32;
          const lx0 = nx0 * halfSpan;
          const lx1 = nx1 * halfSpan;

          const h00 = b.markerHeights[rz * MARKER_GRID_COLS + rx];
          const h10 = b.markerHeights[rz * MARKER_GRID_COLS + rx + 1];
          const h11 = b.markerHeights[(rz + 1) * MARKER_GRID_COLS + rx + 1];
          const h01 = b.markerHeights[(rz + 1) * MARKER_GRID_COLS + rx];

          const x00 = b.x + lx0 * cy + lz0 * sy;
          const z00 = b.z - lx0 * sy + lz0 * cy;
          const x10 = b.x + lx1 * cy + lz0 * sy;
          const z10 = b.z - lx1 * sy + lz0 * cy;
          const x11 = b.x + lx1 * cy + lz1 * sy;
          const z11 = b.z - lx1 * sy + lz1 * cy;
          const x01 = b.x + lx0 * cy + lz1 * sy;
          const z01 = b.z - lx0 * sy + lz1 * cy;

          // mode = 0.0 -> 极淡微角标 + 虚线 ETA 弧
          this._pushMarkerVert(mb, x00, h00, z00, uX0, uZ0, mr, mg, mbl, alpha, er, eg, eb, prog, 0.0, phaseSeed, isLZ, dw);
          this._pushMarkerVert(mb, x01, h01, z01, uX0, uZ1, mr, mg, mbl, alpha, er, eg, eb, prog, 0.0, phaseSeed, isLZ, dw);
          this._pushMarkerVert(mb, x11, h11, z11, uX1, uZ1, mr, mg, mbl, alpha, er, eg, eb, prog, 0.0, phaseSeed, isLZ, dw);

          this._pushMarkerVert(mb, x00, h00, z00, uX0, uZ0, mr, mg, mbl, alpha, er, eg, eb, prog, 0.0, phaseSeed, isLZ, dw);
          this._pushMarkerVert(mb, x11, h11, z11, uX1, uZ1, mr, mg, mbl, alpha, er, eg, eb, prog, 0.0, phaseSeed, isLZ, dw);
          this._pushMarkerVert(mb, x10, h10, z10, uX1, uZ0, mr, mg, mbl, alpha, er, eg, eb, prog, 0.0, phaseSeed, isLZ, dw);
        }
      }
    }

    // 写入喷口焦灰印与轻度彩粉喷溅斑（mode = 2.0，跟随道具消隐同步退场）
    const pFade = b.propFade;
    if (pFade > 0.005 && mb.count + DECAL_VERTS_PER_BEACON <= mb.maxVerts) {
      const sc = b.scale;
      const dl = Math.hypot(b.canisterNx, b.canisterNz) || 1;
      const dirX = b.canisterNx / dl;
      const dirZ = b.canisterNz / dl;
      const perpX = -dirZ;
      const perpZ = dirX;

      const s0x = b.nozzleX + dirX * (0.08 * sc);
      const s0z = b.nozzleZ + dirZ * (0.08 * sc);
      const r0U = 0.24 * sc;
      const r0V = 0.18 * sc;
      this._pushMarkerQuadPoints(
        mb,
        s0x - dirX * r0U - perpX * r0V, b.stainHeights[0], s0z - dirZ * r0U - perpZ * r0V,
        s0x + dirX * r0U - perpX * r0V, b.stainHeights[1], s0z + dirZ * r0U - perpZ * r0V,
        s0x + dirX * r0U + perpX * r0V, b.stainHeights[2], s0z + dirZ * r0U + perpZ * r0V,
        s0x - dirX * r0U + perpX * r0V, b.stainHeights[3], s0z - dirZ * r0U + perpZ * r0V,
        0.018, 0.018, 0.016, 0.44 * pFade, 2.0,
      );

      const s1x = b.nozzleX + dirX * (0.24 * sc);
      const s1z = b.nozzleZ + dirZ * (0.24 * sc);
      const r1U = 0.42 * sc;
      const r1V = 0.28 * sc;
      const bc = b.preset.canisterBandColor;
      this._pushMarkerQuadPoints(
        mb,
        s1x - dirX * r1U - perpX * r1V, b.stainHeights[4], s1z - dirZ * r1U - perpZ * r1V,
        s1x + dirX * r1U - perpX * r1V, b.stainHeights[5], s1z + dirZ * r1U - perpZ * r1V,
        s1x + dirX * r1U + perpX * r1V, b.stainHeights[6], s1z + dirZ * r1U + perpZ * r1V,
        s1x - dirX * r1U + perpX * r1V, b.stainHeights[7], s1z - dirZ * r1U + perpZ * r1V,
        bc[0] * 0.42, bc[1] * 0.42, bc[2] * 0.42, 0.28 * pFade, 2.0,
      );
    }
  }

  _pushMarkerQuadPoints(mb, x00, y00, z00, x10, y10, z10, x11, y11, z11, x01, y01, z01, cr, cg, cb, alpha, mode) {
    if (!mb || mb.count + 6 > mb.maxVerts) return;
    this._pushMarkerVert(mb, x00, y00, z00, -1, -1, cr, cg, cb, alpha, 0, 0, 0, 0, mode, 0, 0, 0);
    this._pushMarkerVert(mb, x01, y01, z01, -1, 1, cr, cg, cb, alpha, 0, 0, 0, 0, mode, 0, 0, 0);
    this._pushMarkerVert(mb, x11, y11, z11, 1, 1, cr, cg, cb, alpha, 0, 0, 0, 0, mode, 0, 0, 0);

    this._pushMarkerVert(mb, x00, y00, z00, -1, -1, cr, cg, cb, alpha, 0, 0, 0, 0, mode, 0, 0, 0);
    this._pushMarkerVert(mb, x11, y11, z11, 1, 1, cr, cg, cb, alpha, 0, 0, 0, 0, mode, 0, 0, 0);
    this._pushMarkerVert(mb, x10, y10, z10, 1, -1, cr, cg, cb, alpha, 0, 0, 0, 0, mode, 0, 0, 0);
  }

  _pushMarkerVert(mb, x, y, z, lx, lz, mr, mg, mbl, ma, er, eg, eb, prog, mode, phaseSeed, isLZ, dw) {
    const i = mb.count;
    const i2 = i * 2;
    const i3 = i * 3;
    const i4 = i * 4;
    mb.pos[i3] = x;
    mb.pos[i3 + 1] = y;
    mb.pos[i3 + 2] = z;
    mb.local[i2] = lx;
    mb.local[i2 + 1] = lz;
    mb.col[i4] = mr;
    mb.col[i4 + 1] = mg;
    mb.col[i4 + 2] = mbl;
    mb.col[i4 + 3] = ma;
    mb.eta[i4] = er;
    mb.eta[i4 + 1] = eg;
    mb.eta[i4 + 2] = eb;
    mb.eta[i4 + 3] = prog;
    mb.params[i4] = mode;
    mb.params[i4 + 1] = phaseSeed;
    mb.params[i4 + 2] = isLZ;
    mb.params[i4 + 3] = dw;
    mb.count = i + 1;
  }

  // ==================== 零分配烟雾广告牌写入（中心坐标 + GPU 视图空间展开） ====================
  _pushSmokeQuad(p, cr, cg, cb, alpha, _groundClear, life01) {
    const sb = this._smokeBatch;
    if (!sb || sb.count + 6 > sb.maxVerts) return;

    const px = p.x;
    const py = p.y;
    const pz = p.z;
    const frameIdx = p.frameIdx;
    const size = p.size;
    const rot = p.rot;
    const seed = p.seed;

    this._pushSmokeVert(sb, px, py, pz, 0, 0, cr, cg, cb, alpha, frameIdx, size, rot, life01, seed);
    this._pushSmokeVert(sb, px, py, pz, 1, 0, cr, cg, cb, alpha, frameIdx, size, rot, life01, seed);
    this._pushSmokeVert(sb, px, py, pz, 1, 1, cr, cg, cb, alpha, frameIdx, size, rot, life01, seed);

    this._pushSmokeVert(sb, px, py, pz, 0, 0, cr, cg, cb, alpha, frameIdx, size, rot, life01, seed);
    this._pushSmokeVert(sb, px, py, pz, 1, 1, cr, cg, cb, alpha, frameIdx, size, rot, life01, seed);
    this._pushSmokeVert(sb, px, py, pz, 0, 1, cr, cg, cb, alpha, frameIdx, size, rot, life01, seed);
  }

  _pushSmokeVert(sb, x, y, z, u, v, r, g, bl, a, frameIdx, sizeM, rotRad, life01, seed) {
    const i = sb.count;
    const i2 = i * 2;
    const i3 = i * 3;
    const i4 = i * 4;
    sb.pos[i3] = x;
    sb.pos[i3 + 1] = y;
    sb.pos[i3 + 2] = z;
    sb.uv[i2] = u;
    sb.uv[i2 + 1] = v;
    sb.col[i4] = r;
    sb.col[i4 + 1] = g;
    sb.col[i4 + 2] = bl;
    sb.col[i4 + 3] = a;
    sb.meta[i4] = frameIdx;
    sb.meta[i4 + 1] = sizeM;
    sb.meta[i4 + 2] = rotRad;
    sb.meta[i4 + 3] = life01;
    sb.seed[i] = seed;
    sb.count = i + 1;
  }

  /**
   * 每帧推进信标生命周期、发烟喷射、顺风飘散、旋翼下洗压扁翻滚与 GPU 合批同步（严格零堆分配）。
   */
  update(dtSec, simClock = 0, opts = null) {
    if (this._disposed) return;

    const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0.016, 0.0, 0.1);
    const nowSec = Number.isFinite(simClock) ? simClock : 0;

    if (opts && typeof opts === 'object') {
      const wc = opts.windConfig;
      if (wc && typeof wc === 'object') {
        if (Number.isFinite(Number(wc.speedMps))) this.windConfig.speedMps = clamp(Number(wc.speedMps), 0, 24);
        if (Number.isFinite(Number(wc.dirDeg))) this.windConfig.dirDeg = Number(wc.dirDeg);
        if (Number.isFinite(Number(wc.gustStrength))) this.windConfig.gustStrength = clamp(Number(wc.gustStrength), 0, 1.5);
        if (Number.isFinite(Number(wc.flutterGain))) this.windConfig.flutterGain = clamp(Number(wc.flutterGain), 0, 2.0);
      }
      const cam = opts.camera;
      if (cam && this._boundCamMatrix) {
        if (typeof cam.updateMatrixWorld === 'function') cam.updateMatrixWorld();
        if (cam.matrixWorld) {
          this._boundCamMatrix.copy(cam.matrixWorld);
          const e = this._boundCamMatrix.elements;
          this._camRight[0] = e[0]; this._camRight[1] = e[1]; this._camRight[2] = e[2];
          this._camUp[0] = e[4]; this._camUp[1] = e[5]; this._camUp[2] = e[6];
          this._camPos[0] = e[12]; this._camPos[1] = e[13]; this._camPos[2] = e[14];
        }
      }
    }

    // 1. 推进全部活跃信标（下洗平滑、喷烟节拍、触地消隐与自动退休回收）
    for (let i = 0; i < this.maxBeacons; i += 1) {
      const b = this._beacons[i];
      if (!b.active) continue;

      b.ageSec += dt;

      // 下洗强度平滑响应（起风快、散风稳）
      const dwRate = b.dwIntensity > b.dwSmoothed ? 6.5 : 2.8;
      b.dwSmoothed = lerp(b.dwSmoothed, b.dwIntensity, Math.min(1, dt * dwRate));

      if (b.touchdownTriggered) {
        b.touchdownAgeSec += dt;
        // 角标 0.85s 柔和退场；发烟罐前 0.40s 断流熄灭；道具 1.4s~2.5s Bayer 溶解
        b.markerFade = 1.0 - smoothstep(0.0, 0.85, b.touchdownAgeSec);
        b.emitStrength = 1.0 - smoothstep(0.0, 0.40, b.touchdownAgeSec);
        b.propFade = 1.0 - smoothstep(1.35, 2.55, b.touchdownAgeSec);
      } else {
        b.markerFade = smoothstep(0.0, 0.22, b.ageSec);
        b.propFade = 1.0;
        b.emitStrength = smoothstep(0.0, 0.16, b.ageSec);
      }

      // 连续脉冲喷吐彩色信号烟团（天然结块波动；下洗时提升速率形成贴地翻滚烟环）
      if (b.emitStrength > 0.04 && dt > 0) {
        const burstWave = 0.76 + 0.42 * Math.sin(nowSec * 3.8 + i * 2.1);
        const emitInterval = (0.040 / (1.0 + 0.55 * clamp(b.dwSmoothed, 0, 1.5))) / Math.max(0.42, burstWave);
        b.emitAccSec += dt;
        let safetyBurst = 0;
        while (b.emitAccSec >= emitInterval && safetyBurst < 4) {
          b.emitAccSec -= emitInterval;
          this._spawnBeaconSmokePuff(b, i, nowSec);
          safetyBurst += 1;
        }
      }

      // 触地消隐且残余烟柱全部散尽后自动释放槽位
      if (b.touchdownTriggered && b.touchdownAgeSec >= 2.65) {
        let hasLiveSmoke = false;
        for (let pi = 0; pi < this.maxSmokeParticles; pi += 1) {
          const sp = this._smokePool[pi];
          if (sp.active && sp.beaconSlotIndex === i) {
            hasLiveSmoke = true;
            break;
          }
        }
        if (!hasLiveSmoke || b.touchdownAgeSec >= 6.8) {
          this._idToSlot.delete(b.id);
          b.active = false;
          b.id = '';
          b.dwIntensity = 0;
          b.dwSmoothed = 0;
          b.touchdownTriggered = false;
        }
      }
    }

    // 2. 推进烟雾粒子物理（热浮力、顺风拖拽蓬松扩散、旋翼下洗压扁四周贴地翻滚、触地加速平滑散尽）
    const w = this._windScratch;
    const camX = this._camPos[0];
    const camY = this._camPos[1];
    const camZ = this._camPos[2];
    let activeSmokeCount = 0;

    for (let i = 0; i < this.maxSmokeParticles; i += 1) {
      const p = this._smokePool[i];
      if (!p.active) continue;

      const owner = (p.beaconSlotIndex >= 0 && p.beaconSlotIndex < this.maxBeacons)
        ? this._beacons[p.beaconSlotIndex]
        : null;
      const ageSpeed = (owner && owner.touchdownTriggered) ? 1.48 : 1.0;
      p.age += dt * ageSpeed;
      if (p.age >= p.ttl) {
        p.active = false;
        p.beaconSlotIndex = -1;
        continue;
      }

      const life01 = clamp(p.age / p.ttl, 0, 1);
      const hAbove = Math.max(0, p.y - p.groundY);
      sampleWindInto(p.x, hAbove, p.z, nowSec, this.windConfig, w);

      // 3 段式 M18 烟柱拟真演化（初喷射流 -> 热浮蓬松顺风折弯 -> 大尺度湍流扩散消散）
      const gustWave = 1.0 + 0.22 * Math.sin(nowSec * 2.3 + p.seed * 0.9) * smoothstep(0.15, 0.75, life01);
      const windGain = (0.16 + 0.88 * smoothstep(0.06, 0.58, life01)) * gustWave;
      const swirlAmp = 0.38 + 0.82 * life01;
      const curlX = Math.sin(nowSec * 1.95 + p.seed * 1.3 + life01 * 4.8) * swirlAmp;
      const curlZ = Math.cos(nowSec * 1.65 + p.seed * 1.7 + life01 * 4.2) * swirlAmp;
      const targetVx = w.x * windGain + curlX;
      const targetVz = w.z * windGain + curlZ;
      const riseCurve = life01 < 0.28
        ? lerp(2.55, 1.85, smoothstep(0.0, 0.28, life01))
        : lerp(1.85, 0.36, smoothstep(0.28, 0.92, life01));
      const targetVy = riseCurve;

      const horizBlend = Math.min(1, dt * 2.45);
      const vertBlend = Math.min(1, dt * 1.85);
      p.vx = lerp(p.vx, targetVx, horizBlend);
      p.vz = lerp(p.vz, targetVz, horizBlend);
      p.vy = lerp(p.vy, targetVy, vertBlend);

      let dwActiveHere = 0;
      // 旋翼下洗气流耦合：检查所有存在下洗的活跃信标（支持多架旋翼互耦，零分配循环）
      for (let bi = 0; bi < this.maxBeacons; bi += 1) {
        const mb = this._beacons[bi];
        if (!mb.active || mb.dwSmoothed <= 0.01) continue;
        const ox = mb.dwHasOrigin ? mb.dwOriginX : mb.x;
        const oz = mb.dwHasOrigin ? mb.dwOriginZ : mb.z;
        const dx = p.x - ox;
        const dz = p.z - oz;
        const dist = Math.hypot(dx, dz);
        if (dist > 19.5) continue;

        const dw = mb.dwSmoothed;
        dwActiveHere = Math.max(dwActiveHere, dw);

        let rdx = p.spawnAzCos;
        let rdz = p.spawnAzSin;
        if (dist > 0.25) {
          // 桨盘正下方滞止区（dist < 2.2m）混入 360° 湍流方位角，确保偏心放置的发烟罐也能被压扁后向四周 360° 均匀吹散
          const radBlend = smoothstep(0.55, 2.35, dist);
          const bx = lerp(p.spawnAzCos, dx / dist, radBlend);
          const bz = lerp(p.spawnAzSin, dz / dist, radBlend);
          const bl = Math.hypot(bx, bz) || 1;
          rdx = bx / bl;
          rdz = bz / bl;
        }

        const corePress = 1.0 - smoothstep(0.0, 9.2, dist);
        const radialReach = 1.0 - smoothstep(1.0, 15.5, dist);
        const groundFactor = 1.0 - smoothstep(0.5, 4.8, hAbove);

        // 下压压扁：桨盘正下方强烈下洗把升腾烟柱压贴地表
        p.vy -= dw * (10.5 + 7.5 * corePress) * radialReach * dt;

        // 贴地四周 360° 径向吹散形成清澈着陆眼区 + 外环翻滚烟裙 + 旋翼切向涡旋
        const eyePush = (1.0 - smoothstep(0.0, 4.8, dist)) * 7.8;
        const outAccel = dw * (5.8 + 5.2 * (1.0 - clamp(dist / 12.0, 0, 1)) + eyePush) * radialReach * (0.42 + 0.58 * groundFactor);
        p.vx += (rdx * outAccel - rdz * dw * 2.1 * radialReach * groundFactor) * dt;
        p.vz += (rdz * outAccel + rdx * dw * 2.1 * radialReach * groundFactor) * dt;

        // 外环地面滚卷涡旋：吹到半径 4.2m~12.5m 时贴地翻滚微抬卷边形成环形烟卷
        if (dist > 4.0 && dist < 13.0 && hAbove < 3.4) {
          const rimBell = Math.sin(clamp((dist - 4.0) / 9.0, 0, 1) * Math.PI);
          p.vy += rimBell * dw * 2.4 * dt;
        }
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      // 动态更新局部地面高程并防止广告牌下缘插入坡地产生硬切线
      if (this.support) {
        p.groundY = this.groundYAt(p.x, p.z);
      }
      const floorY = p.groundY + Math.max(0.18, p.size * 0.56);
      if (p.y < floorY) {
        p.y = floorY;
        if (p.vy < 0) p.vy = -p.vy * 0.06;
      }

      // 8×8 体积云序列帧顺畅演进 + 蓬松膨胀（近喷口紧致、升空/下洗后迅速滚卷膨胀）
      p.frameIdx = Math.min(62.9, p.frameIdx + p.frameRate * dt);
      const sizeStep = p.growRate * (1.0 - 0.42 * life01) * (1.0 + 0.75 * dwActiveHere);
      p.size = Math.min(p.maxSize, p.size + sizeStep * dt);
      p.rot += p.rotVel * (1.0 + 1.6 * dwActiveHere) * dt;

      // 记录待排序渲染槽
      this._sortIdx[activeSmokeCount] = i;
      const dcx = p.x - camX;
      const dcy = p.y - camY;
      const dcz = p.z - camZ;
      this._sortDist[activeSmokeCount] = dcx * dcx + dcy * dcy + dcz * dcz;
      activeSmokeCount += 1;
    }

    // 3. 若未挂载 3D 渲染批（如无头 Node 规则单测），到此即止
    if (!this._propBatch || !this._markerBatch || !this._smokeBatch) {
      this._lastDrawCalls = 0;
      return;
    }

    // 4. 写入地面实体道具（1 DC）与贴地角标（1 DC）
    this._propBatch.count = 0;
    this._markerBatch.count = 0;
    for (let i = 0; i < this.maxBeacons; i += 1) {
      const b = this._beacons[i];
      if (!b.active) continue;
      this._writeBeaconProps(b, nowSec);
      this._writeBeaconMarker(b);
    }

    // 5. 零分配插入排序（由远及近），确保半透明彩色信号烟团任意视角零叠层穿帮
    for (let i = 1; i < activeSmokeCount; i += 1) {
      const keyIdx = this._sortIdx[i];
      const keyDist = this._sortDist[i];
      let j = i - 1;
      while (j >= 0 && this._sortDist[j] < keyDist) {
        this._sortIdx[j + 1] = this._sortIdx[j];
        this._sortDist[j + 1] = this._sortDist[j];
        j -= 1;
      }
      this._sortIdx[j + 1] = keyIdx;
      this._sortDist[j + 1] = keyDist;
    }

    // 6. 写入 8×8 体积云彩色烟柱粒子批（1 DC）+ 沿日照投影写入地面软烟影（合并入 _markerBatch）
    this._smokeBatch.count = 0;
    const mb = this._markerBatch;
    const sunY = Math.max(0.35, this.sunDir.y);
    const sunHx = -this.sunDir.x;
    const sunHz = -this.sunDir.z;
    const sunHlen = Math.hypot(sunHx, sunHz) || 1;
    const shAxisX = sunHx / sunHlen;
    const shAxisZ = sunHz / sunHlen;
    const shPerpX = -shAxisZ;
    const shPerpZ = shAxisX;

    for (let s = 0; s < activeSmokeCount; s += 1) {
      const p = this._smokePool[this._sortIdx[s]];
      const life01 = clamp(p.age / p.ttl, 0, 1);
      const fadeIn = smoothstep(0.0, 0.08, life01);
      const fadeOut = 1.0 - smoothstep(0.42, 1.0, life01);
      const alpha = p.baseAlpha * fadeIn * fadeOut;
      if (alpha <= 0.004) continue;

      let cr;
      let cg;
      let cb;
      if (life01 < 0.36) {
        const tm = smoothstep(0.0, 0.36, life01);
        cr = lerp(p.cr0, p.cr1, tm);
        cg = lerp(p.cg0, p.cg1, tm);
        cb = lerp(p.cb0, p.cb1, tm);
      } else {
        const tm = smoothstep(0.36, 1.0, life01);
        cr = lerp(p.cr1, p.cr2, tm);
        cg = lerp(p.cg1, p.cg2, tm);
        cb = lerp(p.cb1, p.cb2, tm);
      }

      const hAbove = Math.max(0, p.y - p.groundY);
      const groundClear = clamp((hAbove - 0.15) / Math.max(0.45, p.size * 1.1), 0, 1);
      this._pushSmokeQuad(p, cr, cg, cb, alpha, groundClear, life01);

      // 将烟团沿负日照方向投射至地面，与微角标/焦斑合批渲染（mode = 1.0）
      if (mb && mb.count + 6 <= mb.maxVerts) {
        const projScale = Math.min(24.0, hAbove / sunY);
        const sx = p.x - this.sunDir.x * projScale;
        const sz = p.z - this.sunDir.z * projScale;
        const altFade = 1.0 - smoothstep(1.6, 16.5, hAbove);
        const shAlpha = clamp(0.068 * altFade * (alpha / 0.85), 0.0, 0.11);
        if (shAlpha > 0.004) {
          const sy = (this.support ? this.groundYAt(sx, sz) : p.groundY) + 0.048;
          const rPerp = p.size * 0.78;
          const rAlong = p.size * (0.88 + Math.min(0.45, hAbove * 0.04));
          const ux = shAxisX * rAlong;
          const uz = shAxisZ * rAlong;
          const px = shPerpX * rPerp;
          const pz = shPerpZ * rPerp;
          this._pushMarkerQuadPoints(
            mb,
            sx - ux - px, sy, sz - uz - pz,
            sx + ux - px, sy, sz + uz - pz,
            sx + ux + px, sy, sz + uz + pz,
            sx - ux + px, sy, sz - uz + pz,
            0.014, 0.018, 0.015, shAlpha, 1.0,
          );
        }
      }
    }

    // 7. 刷新 3 组共享合批 Mesh（空闲批自动隐藏，0 DrawCall）
    let dc = 0;
    const linVal = this.linearOutput ? 1.0 : 0.0;

    const pb = this._propBatch;
    pb.mat.uniforms.uLinearOutput.value = linVal;
    if (pb.count > 0) {
      pb.mesh.visible = true;
      pb.posAttr.needsUpdate = true;
      pb.normAttr.needsUpdate = true;
      pb.colAttr.needsUpdate = true;
      pb.fadeAttr.needsUpdate = true;
      pb.geo.setDrawRange(0, pb.count);
      dc += 1;
    } else {
      pb.mesh.visible = false;
      pb.geo.setDrawRange(0, 0);
    }

    mb.mat.uniforms.uTime.value = nowSec;
    mb.mat.uniforms.uLinearOutput.value = linVal;
    if (mb.count > 0) {
      mb.mesh.visible = true;
      mb.posAttr.needsUpdate = true;
      mb.localAttr.needsUpdate = true;
      mb.colAttr.needsUpdate = true;
      mb.etaAttr.needsUpdate = true;
      mb.paramsAttr.needsUpdate = true;
      mb.geo.setDrawRange(0, mb.count);
      dc += 1;
    } else {
      mb.mesh.visible = false;
      mb.geo.setDrawRange(0, 0);
    }

    const sb = this._smokeBatch;
    sb.mat.uniforms.uTime.value = nowSec;
    sb.mat.uniforms.uLinearOutput.value = linVal;
    if (sb.count > 0) {
      sb.mesh.visible = true;
      sb.posAttr.needsUpdate = true;
      sb.colAttr.needsUpdate = true;
      sb.uvAttr.needsUpdate = true;
      sb.metaAttr.needsUpdate = true;
      sb.seedAttr.needsUpdate = true;
      sb.geo.setDrawRange(0, sb.count);
      dc += 1;
    } else {
      sb.mesh.visible = false;
      sb.geo.setDrawRange(0, 0);
    }

    this._lastDrawCalls = dc;
  }

  getStats() {
    let activeBeacons = 0;
    let emittingBeacons = 0;
    let fadingBeacons = 0;
    let downwashActiveBeacons = 0;
    for (let i = 0; i < this.maxBeacons; i += 1) {
      const b = this._beacons[i];
      if (!b.active) continue;
      activeBeacons += 1;
      if (b.touchdownTriggered) fadingBeacons += 1;
      if (b.emitStrength > 0.04) emittingBeacons += 1;
      if (b.dwIntensity > 0.05 || b.dwSmoothed > 0.05) downwashActiveBeacons += 1;
    }
    let activeParticles = 0;
    for (let i = 0; i < this.maxSmokeParticles; i += 1) {
      if (this._smokePool[i].active) activeParticles += 1;
    }
    return {
      activeBeacons,
      emittingBeacons,
      fadingBeacons,
      downwashActiveBeacons,
      activeParticles,
      maxParticles: this.maxSmokeParticles,
      maxBeacons: this.maxBeacons,
      drawCalls: this._lastDrawCalls,
      linearOutput: this.linearOutput,
      bloomSafeCap: BLOOM_SAFE_LINEAR_CAP,
      totalCreated: this._totalCreated,
      totalTouchdowns: this._totalTouchdowns,
      totalRemoved: this._totalRemoved,
      totalParticlesSpawned: this._totalParticlesSpawned,
      atlasReady: this.atlasReady,
      atlasShared: !this._ownsLoadedAtlases,
      disposed: this._disposed,
    };
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._unsubSharedAtlases?.();
    this._unsubSharedAtlases = null;
    this._idToSlot.clear();
    for (let i = 0; i < this.maxBeacons; i += 1) {
      this._beacons[i].active = false;
      this._beacons[i].id = '';
    }
    for (let i = 0; i < this.maxSmokeParticles; i += 1) {
      this._smokePool[i].active = false;
      this._smokePool[i].beaconSlotIndex = -1;
    }
    this._lastDrawCalls = 0;
    this.atlasReady = false;

    if (this._vfxGroup) {
      this._vfxGroup.removeFromParent?.();
      this._vfxGroup = null;
    }
    if (this._propBatch) {
      this._propBatch.geo?.dispose?.();
      this._propBatch.mat?.dispose?.();
      this._propBatch = null;
    }
    if (this._markerBatch) {
      this._markerBatch.geo?.dispose?.();
      this._markerBatch.mat?.dispose?.();
      this._markerBatch = null;
    }
    if (this._smokeBatch) {
      this._smokeBatch.geo?.dispose?.();
      this._smokeBatch.mat?.dispose?.();
      this._smokeBatch = null;
    }
    this._fallbackNormalAlphaTex?.dispose?.();
    this._fallbackNormalAlphaTex = null;
    this._fallbackHeatThickTex?.dispose?.();
    this._fallbackHeatThickTex = null;
    if (this._ownsLoadedAtlases) {
      this._loadedNormalAlphaTex?.dispose?.();
      this._loadedHeatThickTex?.dispose?.();
    }
    this._loadedNormalAlphaTex = null;
    this._loadedHeatThickTex = null;
  }
}
