/**
 * Scavenger 主菜单 V3.1 电影级 WebGL2 液态长虹棱镜玻璃光学背景引擎（方案 B · 工程师锁定参数）。
 * 核心管线：
 *  - Pass 0: 源帧 Y 翻转 + 鼠标视差 + 微幅镜头呼吸缩放 -> rtL0 (1/2)
 *  - Pass 1~4: 4-Pass Dual-Kawase 金字塔降采样/Tent 上采样（rtL0 -> rtL1 -> rtL2 -> rtU1 -> rtU0）
 *  - Pass 5: 全屏 18 柱竖向长虹液态棱镜折射（A-10C 实机炮火 + 烟炭双金液态丝绸光流双源融合）
 *            + 物理棱镜微色散（抑制荧光绿边）+ 柱面菲涅尔高光与深暗接缝
 *            + 左侧指挥刃阅读安全衰减 + 鼠标局部清晰透视窗 + CTA 聚焦 + 首尾无缝循环淡化
 *
 * 性能与降级边界：
 *  - 离开 `/` 与 `/settings` 路由或页面后台 (`document.hidden`) 时自动暂停视频并停止 rAF，确保 `/armory` 零额外 GPU 负载；
 *  - 支持 `prefers-reduced-motion: reduce` 与 `data-ui-motion="reduced"` 自动静默降频；
 *  - 视频缓冲前首帧立即复用静态底图入管线（零黑屏闪烁），WebGL2 不可用时优雅回退至 CSS 底图。
 */

export const LOBBY_OPTICS_CONFIG = Object.freeze({
  layoutMode: 'cinema',
  squadDock: 'removed_option_b',
  cinemaGrade: true,
  preset: 'scavenger_liquid_glass_b',
  mode: 'planB',
  palette: 'gold',
  bandPos: 'bottom',
  source: 'hybrid',
  videoUrl: '/public/assets/lobby/scavenger-lobby-a10-540p.mp4?v=v003-a10-pure',
  fallbackImageUrl: '/src/主入口/战区实景底图.jpg?v=cover-v2',
  playbackRate: 0.9,
  ribs: 18,
  refract: 0.05,
  liquid: 0.4,
  speed: 0.55,
  disp: 0.54,
  bevel: 0.5,
  bleed: 0.52,
  band: 0.3,
  ascii: 0,
  leftProtect: true,
  ctaFocus: true,
});

const VS_QUAD = `#version 300 es
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FS_PREP = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSource;
uniform vec2 uParallax;
uniform float uBreatheZoom;
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  uv = (uv - 0.5) * uBreatheZoom + 0.5 + uParallax;
  uv = clamp(uv, 0.002, 0.998);
  fragColor = texture(uSource, uv);
}`;

const FS_KAWASE_DOWN = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTex;
uniform vec2 uOffset;
void main() {
  vec4 c = texture(uTex, vUv) * 4.0;
  c += texture(uTex, clamp(vUv + vec2(-uOffset.x, -uOffset.y), 0.002, 0.998));
  c += texture(uTex, clamp(vUv + vec2( uOffset.x, -uOffset.y), 0.002, 0.998));
  c += texture(uTex, clamp(vUv + vec2(-uOffset.x,  uOffset.y), 0.002, 0.998));
  c += texture(uTex, clamp(vUv + vec2( uOffset.x,  uOffset.y), 0.002, 0.998));
  fragColor = c * 0.125;
}`;

const FS_KAWASE_UP = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTex;
uniform vec2 uOffset;
void main() {
  vec4 s = vec4(0.0);
  s += texture(uTex, clamp(vUv + vec2(-uOffset.x * 2.0, 0.0), 0.002, 0.998));
  s += texture(uTex, clamp(vUv + vec2(-uOffset.x,  uOffset.y), 0.002, 0.998)) * 2.0;
  s += texture(uTex, clamp(vUv + vec2(0.0,  uOffset.y * 2.0), 0.002, 0.998));
  s += texture(uTex, clamp(vUv + vec2( uOffset.x,  uOffset.y), 0.002, 0.998)) * 2.0;
  s += texture(uTex, clamp(vUv + vec2( uOffset.x * 2.0, 0.0), 0.002, 0.998));
  s += texture(uTex, clamp(vUv + vec2( uOffset.x, -uOffset.y), 0.002, 0.998)) * 2.0;
  s += texture(uTex, clamp(vUv + vec2(0.0, -uOffset.y * 2.0), 0.002, 0.998));
  s += texture(uTex, clamp(vUv + vec2(-uOffset.x, -uOffset.y), 0.002, 0.998)) * 2.0;
  fragColor = s / 12.0;
}`;

const FS_COMPOSITE = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uMild;
uniform sampler2D uMid;
uniform sampler2D uDeep;
uniform sampler2D uAtlas;

uniform vec2 uResolution;
uniform float uTime;
uniform vec2 uMouse;
uniform float uMouseActive;
uniform float uCtaFocus;
uniform float uSweepProgress;
uniform float uLoopDip;

uniform int uMode;        // 1=planA, 2=planB
uniform int uPalette;     // 0=烟炭双金 A3, 1=冷钛光电, 2=原片蓝紫参考
uniform int uBandPos;     // 0=底部横带, 1=右侧竖窗
uniform int uSourceMode;  // 0=A-10C+液态混合, 1=纯A-10C视频, 2=纯液态金属波

uniform float uRibs;
uniform float uRefract;
uniform float uLiquidAmp;
uniform float uSpeed;
uniform float uDisp;
uniform float uBevel;
uniform float uBleed;
uniform float uBandSize;
uniform float uAsciiAlpha;
uniform float uLeftProtect;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 sampleLiquidSilk(vec2 uv, float t) {
  float x = uv.x * 3.2;
  float waveA = 0.48
    + 0.24 * sin(x * 1.15 - t * 0.62)
    + 0.14 * cos(x * 2.10 + t * 0.48 + sin(uv.y * 2.8 - t * 0.35) * 0.8);
  float waveB = 0.34
    + 0.22 * cos(x * 1.45 + t * 0.52 + 1.4)
    + 0.12 * sin(x * 2.65 - t * 0.70);

  float dA = uv.y - waveA;
  float dB = uv.y - waveB;

  float silkA = exp(-dA * dA * 18.0);
  float crestA = exp(-abs(dA) * 26.0);
  float silkB = exp(-dB * dB * 14.0);
  float crestB = exp(-abs(dB) * 22.0);

  float poolMask = smoothstep(0.18, 0.86, 0.5 + 0.5 * sin(uv.x * 4.4 - t * 0.38 + cos(uv.y * 2.2) * 0.7));
  float darkPocket = smoothstep(0.10, 0.72, 0.5 + 0.5 * cos(uv.x * 3.1 + t * 0.29 + 1.2));

  if (uPalette == 0) {
    vec3 abyss = vec3(0.008, 0.010, 0.016);
    vec3 steel = vec3(0.11, 0.21, 0.34);
    vec3 amber = vec3(0.86, 0.56, 0.16);
    vec3 champagne = vec3(0.98, 0.84, 0.48);
    vec3 spec = vec3(1.00, 0.96, 0.84);
    vec3 c = abyss;
    c += steel * silkB * (0.45 + 0.75 * darkPocket);
    c += amber * silkA * (0.35 + 0.85 * poolMask);
    c += champagne * crestA * (0.55 + 0.65 * poolMask);
    c += vec3(0.55, 0.74, 0.94) * crestB * 0.48 * darkPocket;
    c += spec * pow(clamp(crestA * 0.85 + crestB * 0.35, 0.0, 1.0), 2.4) * 0.72;
    return c;
  } else if (uPalette == 1) {
    vec3 abyss = vec3(0.008, 0.012, 0.018);
    vec3 cyan = vec3(0.12, 0.36, 0.52);
    vec3 titanium = vec3(0.66, 0.80, 0.90);
    vec3 core = vec3(0.96, 0.97, 1.00);
    vec3 c = abyss;
    c += cyan * silkB * (0.45 + 0.75 * darkPocket);
    c += titanium * silkA * (0.38 + 0.75 * poolMask);
    c += core * pow(clamp(crestA * 0.9 + crestB * 0.4, 0.0, 1.0), 1.9) * 0.90;
    return c;
  } else {
    vec3 abyss = vec3(0.006, 0.007, 0.014);
    vec3 cobalt = vec3(0.12, 0.30, 0.86);
    vec3 violet = vec3(0.52, 0.28, 0.84);
    vec3 warmSilk = vec3(0.94, 0.78, 0.62);
    vec3 silver = vec3(0.94, 0.96, 1.00);
    vec3 c = abyss;
    c += cobalt * silkB * (0.50 + 0.75 * darkPocket);
    c += violet * silkA * 0.58 * (1.0 - poolMask * 0.45);
    c += warmSilk * silkA * 0.65 * poolMask;
    c += silver * pow(clamp(crestA * 0.9 + crestB * 0.45, 0.0, 1.0), 2.0) * 0.92;
    return c;
  }
}

vec3 gradeCinema(vec3 col) {
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, 0.76);
  if (uPalette == 0) {
    col *= vec3(1.03, 0.94, 0.99);
    col = mix(col, col * vec3(0.88, 0.94, 1.10), smoothstep(0.50, 0.06, l) * 0.34);
    col += vec3(0.10, 0.06, 0.01) * smoothstep(0.45, 0.92, l);
  } else if (uPalette == 1) {
    col *= vec3(0.92, 1.00, 1.08);
  } else {
    col *= vec3(0.94, 0.90, 1.14);
  }
  return pow(max(col, 0.0), vec3(1.08)) * 0.95;
}

vec3 sampleSceneSoft(vec2 uv, float blurLvl) {
  uv = clamp(uv, 0.003, 0.997);
  vec3 c0 = texture(uMild, uv).rgb;
  vec3 c1 = texture(uMid, uv).rgb;
  vec3 c2 = texture(uDeep, uv).rgb;
  vec3 c = (blurLvl < 0.5) ? mix(c0, c1, blurLvl * 2.0) : mix(c1, c2, (blurLvl - 0.5) * 2.0);
  return gradeCinema(c);
}

vec3 sampleGlassBehind(vec2 uv, float t, float blurLvl) {
  vec3 vid = sampleSceneSoft(uv, blurLvl);
  float vl = dot(vid, vec3(0.2126, 0.7152, 0.0722));
  vec3 vidPunch = pow(max(vid, 0.0), vec3(1.45)) * (0.95 + smoothstep(0.28, 0.85, vl) * 1.35);
  vec3 liq = sampleLiquidSilk(uv, t);

  if (uSourceMode == 1) {
    return vidPunch + liq * 0.16;
  } else if (uSourceMode == 2) {
    return liq;
  } else {
    return liq * 0.84 + vidPunch * 0.78;
  }
}

vec3 evalFlutedGlass(
  vec2 uv,
  float ribsCount,
  float refractStr,
  float liquidStr,
  float dispStr,
  float bevelStr,
  float t,
  float blurLvl
) {
  float colIdx = floor(uv.x * ribsCount);
  float fx = fract(uv.x * ribsCount);
  float cx = fx - 0.5;

  float nx = sin(cx * 3.14159265);
  float edgeBend = sign(cx) * pow(abs(cx) * 2.0, 2.15);

  float ribSeed = hash12(vec2(colIdx, 7.13));
  float stepY = (ribSeed - 0.5) * 0.048 * refractStr + sin(colIdx * 0.85 + t * 0.35) * 0.032 * liquidStr;

  float wX = sin(uv.y * 5.2 + colIdx * 0.55 - t * 0.85) * 0.022 * liquidStr;
  float wY = cos(uv.x * 4.5 - uv.y * 3.2 + t * 0.72) * 0.045 * liquidStr;

  vec2 mDelta = uv - uMouse;
  mDelta.x *= uResolution.x / max(1.0, uResolution.y);
  float mDist = length(mDelta);
  float mRipple = sin(mDist * 20.0 - uTime * 4.0) * exp(-mDist * 4.6) * uMouseActive * 0.014;

  float dxBase = (nx * 0.036 + edgeBend * 0.044) * refractStr + wX + mRipple;
  float dyBase = stepY + wY + pow(abs(cx) * 2.0, 1.8) * 0.028 * refractStr + mRipple;

  float edgeFactor = 0.25 + 1.25 * pow(abs(cx) * 2.0, 1.5);
  float dDisp = 0.0046 * dispStr * edgeFactor;

  vec2 uvR = uv + vec2(dxBase + dDisp,        dyBase + dDisp * 0.22);
  vec2 uvG = uv + vec2(dxBase,                dyBase);
  vec2 uvB = uv + vec2(dxBase - dDisp * 1.15, dyBase - dDisp * 0.22);

  vec3 colR = sampleGlassBehind(uvR, t, blurLvl);
  vec3 colG = sampleGlassBehind(uvG, t, blurLvl);
  vec3 colB = sampleGlassBehind(uvB, t, blurLvl);
  vec3 glass = vec3(mix(colG.r, colR.r, 0.88), colG.g, mix(colG.b, colB.b, 0.90));

  float groove = smoothstep(0.0, 0.048, fx) * smoothstep(0.0, 0.048, 1.0 - fx);
  float leftRim  = exp(-pow((fx - 0.042) / 0.022, 2.0));
  float rightRim = exp(-pow((fx - 0.958) / 0.020, 2.0));
  float lum = dot(glass, vec3(0.299, 0.587, 0.114));
  float specMask = smoothstep(0.06, 0.78, lum);

  vec3 rimTint = (uPalette == 0) ? vec3(1.00, 0.90, 0.64)
               : (uPalette == 1) ? vec3(0.80, 0.93, 1.00)
               : vec3(0.88, 0.90, 1.00);

  float cylShade = 0.78 + 0.26 * cos(cx * 2.7) + 0.08 * sin(cx * 3.14159);
  glass *= mix(1.0, cylShade * (0.58 + 0.42 * groove), clamp(bevelStr, 0.0, 1.0));
  glass += rimTint * (leftRim * 0.22 + rightRim * 0.11) * bevelStr * (0.18 + 0.95 * specMask);

  float seam = 1.0 - smoothstep(0.0, 0.015, min(fx, 1.0 - fx));
  glass *= (1.0 - seam * 0.62 * bevelStr);

  return glass;
}

vec3 applyAscii(vec2 uv, vec3 baseCol, float alphaAmt) {
  if (alphaAmt <= 0.005) return baseCol;
  float cell = 14.0;
  vec2 pix = uv * uResolution;
  vec2 cellId = floor(pix / cell);
  vec2 local = fract(pix / cell);
  vec2 cellUv = (cellId + 0.5) * cell / uResolution;

  vec3 s = sampleSceneSoft(cellUv, 0.25);
  float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
  float gx = abs(dot(sampleSceneSoft(cellUv + vec2(0.006, 0.0), 0.15), vec3(0.33)) - lum);
  float energy = clamp(lum * 0.82 + gx * 3.2, 0.0, 1.0);
  float mask = smoothstep(0.38, 0.72, energy);
  if (uLeftProtect > 0.5) {
    mask *= smoothstep(0.20, 0.40, uv.x);
  }

  float tick = floor(uTime * 6.0 + hash12(cellId) * 9.0);
  float gIdx = floor(clamp(energy * 10.0 + sin(tick) * 0.6, 1.0, 11.0));
  vec2 atlasUv = vec2((gIdx + local.x) / 12.0, 1.0 - local.y);
  float glyph = texture(uAtlas, atlasUv).r;

  vec3 gCol = (uPalette == 0) ? vec3(0.96, 0.83, 0.46)
            : (uPalette == 1) ? vec3(0.68, 0.88, 0.98)
            : vec3(0.84, 0.78, 1.00);
  return baseCol + gCol * glyph * mask * alphaAmt * 0.85;
}

void main() {
  vec2 uv = vUv;
  float t = uTime * uSpeed;
  float sweepBand = exp(-pow((uv.x - uSweepProgress) / 0.075, 2.0)) * step(uSweepProgress, 1.35);
  vec3 col;

  if (uMode == 1) {
    float blurTop = mix(0.28, 0.48, smoothstep(0.30, 0.0, uv.x));
    vec3 stageBg = sampleSceneSoft(uv, blurTop);
    stageBg *= mix(0.32, 0.86, smoothstep(0.05, 0.46, uv.x));
    stageBg = applyAscii(uv, stageBg, uAsciiAlpha);

    if (uBandPos == 0) {
      float bandH = uBandSize;
      float inBand = 1.0 - smoothstep(bandH - 0.0025, bandH + 0.0025, uv.y);
      vec2 glassUv = vec2(uv.x, mix(0.18, 0.82, clamp(uv.y / max(bandH, 0.05), 0.0, 1.0)));
      vec3 glassCol = evalFlutedGlass(glassUv, uRibs, uRefract, uLiquidAmp, uDisp, uBevel, t, 0.20);
      float topEdge = exp(-pow((uv.y - bandH) / 0.0032, 2.0));
      vec3 edgeTint = (uPalette == 0) ? vec3(0.98, 0.86, 0.54)
                    : (uPalette == 1) ? vec3(0.75, 0.92, 1.00)
                    : vec3(0.84, 0.80, 1.00);
      float aboveDist = max(0.0, uv.y - bandH);
      vec3 bleedSample = sampleGlassBehind(vec2(uv.x, 0.66), t, 0.90);
      float bleedFalloff = exp(-aboveDist * 9.2) * smoothstep(0.0, 0.012, uv.y - bandH + 0.012);
      float bleedMask = mix(0.28, 0.95, smoothstep(0.16, 0.72, uv.x));
      vec3 upperWithBleed = stageBg * (0.68 + 0.32 * smoothstep(0.0, 0.55, uv.y)) + bleedSample * bleedFalloff * uBleed * 0.54 * bleedMask;
      glassCol *= (0.72 + 0.28 * smoothstep(0.0, 0.16, uv.y / max(bandH, 0.05)));
      col = mix(upperWithBleed, glassCol, inBand);
      col += edgeTint * topEdge * (0.24 + 0.32 * uBevel);
    } else {
      float splitEdge = 1.0 - (uBandSize + 0.18);
      float inBand = smoothstep(splitEdge - 0.003, splitEdge + 0.003, uv.x);
      vec3 glassCol = evalFlutedGlass(uv, uRibs, uRefract, uLiquidAmp, uDisp, uBevel, t, 0.22);
      float leftDist = max(0.0, splitEdge - uv.x);
      vec3 bleedSample = sampleGlassBehind(vec2(splitEdge + 0.04, uv.y), t, 0.90);
      vec3 leftWithBleed = stageBg * 0.78 + bleedSample * exp(-leftDist * 8.0) * uBleed * 0.46;
      float vEdge = exp(-pow((uv.x - splitEdge) / 0.0028, 2.0));
      vec3 edgeTint = (uPalette == 0) ? vec3(0.98, 0.86, 0.54)
                    : (uPalette == 1) ? vec3(0.75, 0.92, 1.00)
                    : vec3(0.84, 0.80, 1.00);
      col = mix(leftWithBleed, glassCol, inBand);
      col += edgeTint * vEdge * (0.22 + 0.32 * uBevel);
    }
  } else {
    // 方案 B（工程师锁定默认）：全屏暗夜防弹长虹液态棱镜 + 左侧文字安全衰减 + 鼠标局部清晰透视窗
    float leftSafe = (uLeftProtect > 0.5) ? smoothstep(0.16, 0.46, uv.x) : 1.0;
    vec2 md = uv - uMouse;
    md.x *= uResolution.x / max(1.0, uResolution.y);
    float clearSpot = exp(-dot(md, md) * 14.0) * uMouseActive * 0.72;
    float localRefract = uRefract * mix(0.24, 1.0, leftSafe) * (1.0 - clearSpot * 0.65);
    float localBevel = uBevel * mix(0.28, 1.0, leftSafe);

    vec3 fullGlass = evalFlutedGlass(
      uv,
      uRibs,
      localRefract,
      uLiquidAmp,
      uDisp + sweepBand * 0.22,
      localBevel,
      t,
      0.24 + uLoopDip * 0.35
    ) * 0.84;
    vec3 clearPeek = sampleSceneSoft(uv, 0.08 + uLoopDip * 0.30);

    col = mix(fullGlass, clearPeek * 1.04, clearSpot * 0.48 + uCtaFocus * 0.14 * leftSafe);
    if (uLeftProtect > 0.5) {
      col *= mix(0.24, 1.0, smoothstep(0.02, 0.40, uv.x));
    }
    float vig = 1.0 - 0.34 * pow(length((uv - 0.5) * vec2(1.08, 1.2)), 2.0);
    col *= vig;
    col = applyAscii(uv, col, uAsciiAlpha);
  }

  // 模式切换/首尾循环信号扫光与柔和衔接淡化
  vec3 sweepTint = (uPalette == 0) ? vec3(0.98, 0.84, 0.48)
                 : (uPalette == 1) ? vec3(0.75, 0.92, 1.00)
                 : vec3(0.84, 0.80, 1.00);
  col += sweepTint * sweepBand * 0.15;
  col = mix(col, vec3(0.014, 0.018, 0.028), uLoopDip * 0.72);

  // 微幅胶片暗粒（消除暗部色带断层）
  float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 100.0) - 0.5) * 0.020;
  col += grain;

  // ACES 电影高光柔和压缩
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

function bakeGlyphAtlas() {
  const atlas = document.createElement('canvas');
  atlas.width = 12 * 32;
  atlas.height = 32;
  const ctx = atlas.getContext('2d');
  if (!ctx) return atlas;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, atlas.width, atlas.height);
  ctx.fillStyle = '#fff';
  ctx.font = '700 22px "Cascadia Mono", "Consolas", "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const chars = '  .:-=+*2t#X';
  for (let i = 0; i < 12; i += 1) {
    ctx.fillText(chars[i] || ' ', i * 32 + 16, 17);
  }
  return atlas;
}

export function createLobbyOpticalStage({
  canvas,
  onTelemetry = null,
  config = LOBBY_OPTICS_CONFIG,
} = {}) {
  const cfg = { ...LOBBY_OPTICS_CONFIG, ...config };
  const isReducedMotion = () =>
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) ||
    document.documentElement?.dataset?.uiMotion === 'reduced';

  const state = {
    active: false,
    disposed: false,
    webgl2: false,
    videoReady: false,
    videoPlaying: false,
    fallbackLoaded: false,
    fps: 0,
    mouseX: 0.66,
    mouseY: 0.44,
    targetMouseX: 0.66,
    targetMouseY: 0.44,
    mouseActive: 0,
    targetMouseActive: 0,
    ctaFocusVal: 0,
    targetCtaFocusVal: 0,
    sweepProgress: -0.15,
    loopDip: 0,
    lastLoopSweepTrigger: -99,
  };

  // 兜底静态底图（视频首帧就绪前秒出画面，零黑屏闪烁）
  const fallbackImg = new Image();
  fallbackImg.decoding = 'async';
  fallbackImg.onload = () => {
    state.fallbackLoaded = true;
  };
  fallbackImg.src = cfg.fallbackImageUrl;

  // 主菜单循环视频（自动静音播放，离开 / 与 /settings 或切后台立即暂停）
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.playbackRate = cfg.playbackRate;
  video.addEventListener('loadeddata', () => {
    state.videoReady = true;
    video.playbackRate = cfg.playbackRate;
    if (state.active && !document.hidden) {
      video.play().then(() => {
        state.videoPlaying = true;
        video.playbackRate = cfg.playbackRate;
      }).catch(() => {});
    }
  });
  video.addEventListener('playing', () => {
    state.videoReady = true;
    state.videoPlaying = true;
    video.playbackRate = cfg.playbackRate;
  });
  video.addEventListener('pause', () => {
    state.videoPlaying = false;
  });
  video.src = cfg.videoUrl;

  const gl = canvas?.getContext?.('webgl2', {
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
  }) || null;

  let glPipe = null;
  if (gl) {
    const compileShader = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error('[LobbyOptics] Shader compile error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const createProgram = (vsSrc, fsSrc) => {
      const vs = compileShader(gl.VERTEX_SHADER, vsSrc);
      const fs = compileShader(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.error('[LobbyOptics] Program link error:', gl.getProgramInfoLog(prog));
        gl.deleteProgram(prog);
        return null;
      }
      return prog;
    };

    const progPrep = createProgram(VS_QUAD, FS_PREP);
    const progDown = createProgram(VS_QUAD, FS_KAWASE_DOWN);
    const progUp = createProgram(VS_QUAD, FS_KAWASE_UP);
    const progC = createProgram(VS_QUAD, FS_COMPOSITE);

    if (progPrep && progDown && progUp && progC) {
      state.webgl2 = true;
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      const makeTex = () => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        return tex;
      };
      const resizeTarget = (target, w, h) => {
        const nw = Math.max(2, Math.floor(w));
        const nh = Math.max(2, Math.floor(h));
        if (target.w === nw && target.h === nh) return;
        target.w = nw;
        target.h = nh;
        gl.bindTexture(gl.TEXTURE_2D, target.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, nw, nh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.tex, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      };
      const makeTarget = (w, h) => {
        const target = { tex: makeTex(), fbo: gl.createFramebuffer(), w: 0, h: 0 };
        resizeTarget(target, w, h);
        return target;
      };

      const texSource = makeTex();
      const texAtlas = makeTex();
      gl.bindTexture(gl.TEXTURE_2D, texAtlas);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bakeGlyphAtlas());

      const rtL0 = makeTarget(16, 16);
      const rtL1 = makeTarget(8, 8);
      const rtL2 = makeTarget(4, 4);
      const rtU1 = makeTarget(8, 8);
      const rtU0 = makeTarget(16, 16);

      const resizeGL = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const rect = canvas.getBoundingClientRect();
        const cw = Math.max(2, Math.floor((rect.width || window.innerWidth) * dpr));
        const ch = Math.max(2, Math.floor((rect.height || window.innerHeight) * dpr));
        if (canvas.width !== cw || canvas.height !== ch) {
          canvas.width = cw;
          canvas.height = ch;
        }
        resizeTarget(rtL0, cw * 0.5, ch * 0.5);
        resizeTarget(rtL1, cw * 0.25, ch * 0.25);
        resizeTarget(rtL2, cw * 0.125, ch * 0.125);
        resizeTarget(rtU1, cw * 0.25, ch * 0.25);
        resizeTarget(rtU0, cw * 0.5, ch * 0.5);
      };

      const locPrep = {
        uSource: gl.getUniformLocation(progPrep, 'uSource'),
        uParallax: gl.getUniformLocation(progPrep, 'uParallax'),
        uBreatheZoom: gl.getUniformLocation(progPrep, 'uBreatheZoom'),
      };
      const locDown = {
        uTex: gl.getUniformLocation(progDown, 'uTex'),
        uOffset: gl.getUniformLocation(progDown, 'uOffset'),
      };
      const locUp = {
        uTex: gl.getUniformLocation(progUp, 'uTex'),
        uOffset: gl.getUniformLocation(progUp, 'uOffset'),
      };
      const locC = {};
      for (const name of [
        'uMild', 'uMid', 'uDeep', 'uAtlas',
        'uResolution', 'uTime', 'uMouse', 'uMouseActive', 'uCtaFocus', 'uSweepProgress', 'uLoopDip',
        'uMode', 'uPalette', 'uBandPos', 'uSourceMode',
        'uRibs', 'uRefract', 'uLiquidAmp', 'uSpeed', 'uDisp', 'uBevel', 'uBleed', 'uBandSize', 'uAsciiAlpha', 'uLeftProtect',
      ]) {
        locC[name] = gl.getUniformLocation(progC, name);
      }

      const runKawase = (prog, loc, srcTex, dstRt, spread) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, dstRt.fbo);
        gl.viewport(0, 0, dstRt.w, dstRt.h);
        gl.useProgram(prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform1i(loc.uTex, 0);
        gl.uniform2f(loc.uOffset, spread / dstRt.w, spread / dstRt.h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };

      const modeInt = cfg.mode === 'planA' ? 1 : 2;
      const paletteInt = cfg.palette === 'gold' ? 0 : (cfg.palette === 'tactical' ? 1 : 2);
      const bandPosInt = cfg.bandPos === 'right' ? 1 : 0;
      const sourceInt = cfg.source === 'hybrid' ? 0 : (cfg.source === 'video' ? 1 : 2);

      glPipe = {
        render(tSec, srcEl) {
          resizeGL();
          gl.bindVertexArray(vao);

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texSource);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcEl);

          const reduced = isReducedMotion();
          const effTime = reduced ? 1.0 : tSec;
          const parX = reduced ? 0 : (state.mouseX - 0.5) * 0.012;
          const parY = reduced ? 0 : (0.5 - state.mouseY) * 0.009;
          const breatheZoom = reduced ? 0.965 : (0.962 + Math.sin(tSec * 0.24) * 0.008);

          gl.bindFramebuffer(gl.FRAMEBUFFER, rtL0.fbo);
          gl.viewport(0, 0, rtL0.w, rtL0.h);
          gl.useProgram(progPrep);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texSource);
          gl.uniform1i(locPrep.uSource, 0);
          gl.uniform2f(locPrep.uParallax, parX, parY);
          gl.uniform1f(locPrep.uBreatheZoom, breatheZoom);
          gl.drawArrays(gl.TRIANGLES, 0, 3);

          runKawase(progDown, locDown, rtL0.tex, rtL1, 1.25);
          runKawase(progDown, locDown, rtL1.tex, rtL2, 1.35);
          runKawase(progUp, locUp, rtL2.tex, rtU1, 1.35);
          runKawase(progUp, locUp, rtU1.tex, rtU0, 1.25);

          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.useProgram(progC);

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, rtL0.tex);
          gl.uniform1i(locC.uMild, 0);

          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, rtL1.tex);
          gl.uniform1i(locC.uMid, 1);

          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, rtU0.tex);
          gl.uniform1i(locC.uDeep, 2);

          gl.activeTexture(gl.TEXTURE3);
          gl.bindTexture(gl.TEXTURE_2D, texAtlas);
          gl.uniform1i(locC.uAtlas, 3);

          gl.uniform2f(locC.uResolution, canvas.width, canvas.height);
          gl.uniform1f(locC.uTime, effTime);
          gl.uniform2f(locC.uMouse, state.mouseX, 1.0 - state.mouseY);
          gl.uniform1f(locC.uMouseActive, reduced ? 0.0 : state.mouseActive);
          gl.uniform1f(locC.uCtaFocus, state.ctaFocusVal);
          gl.uniform1f(locC.uSweepProgress, state.sweepProgress);
          gl.uniform1f(locC.uLoopDip, state.loopDip);

          gl.uniform1i(locC.uMode, modeInt);
          gl.uniform1i(locC.uPalette, paletteInt);
          gl.uniform1i(locC.uBandPos, bandPosInt);
          gl.uniform1i(locC.uSourceMode, sourceInt);

          gl.uniform1f(locC.uRibs, cfg.ribs);
          gl.uniform1f(locC.uRefract, cfg.refract);
          gl.uniform1f(locC.uLiquidAmp, cfg.liquid);
          gl.uniform1f(locC.uSpeed, cfg.speed);
          gl.uniform1f(locC.uDisp, cfg.disp);
          gl.uniform1f(locC.uBevel, cfg.bevel);
          gl.uniform1f(locC.uBleed, cfg.bleed);
          gl.uniform1f(locC.uBandSize, cfg.band);
          gl.uniform1f(locC.uAsciiAlpha, cfg.ascii);
          gl.uniform1f(locC.uLeftProtect, cfg.leftProtect ? 1.0 : 0.0);

          gl.drawArrays(gl.TRIANGLES, 0, 3);
        },
        dispose() {
          for (const rt of [rtL0, rtL1, rtL2, rtU1, rtU0]) {
            gl.deleteFramebuffer(rt.fbo);
            gl.deleteTexture(rt.tex);
          }
          gl.deleteTexture(texSource);
          gl.deleteTexture(texAtlas);
          gl.deleteVertexArray(vao);
          for (const prog of [progPrep, progDown, progUp, progC]) {
            gl.deleteProgram(prog);
          }
        },
      };
    }
  }

  let rafId = 0;
  let lastNow = performance.now();
  const startStamp = lastNow;
  let fpsFrames = 0;
  let fpsAccum = 0;

  const onPointerMove = e => {
    if (!state.active) return;
    state.targetMouseX = e.clientX / Math.max(1, window.innerWidth);
    state.targetMouseY = e.clientY / Math.max(1, window.innerHeight);
    state.targetMouseActive = 1.0;
  };
  const onPointerLeave = () => {
    state.targetMouseActive = 0.0;
  };
  const onVisibilityChange = () => {
    if (!state.active) return;
    if (document.hidden) {
      video.pause();
    } else if (state.videoReady) {
      video.playbackRate = cfg.playbackRate;
      video.play().catch(() => {});
    }
  };

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerleave', onPointerLeave, { passive: true });
  document.addEventListener('visibilitychange', onVisibilityChange);

  function tick(now) {
    if (!state.active || state.disposed) {
      rafId = 0;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
    lastNow = now;
    const tSec = (now - startStamp) / 1000;

    const damp = 1 - Math.exp(-8.5 * dt);
    const fastDamp = 1 - Math.exp(-11.0 * dt);
    state.mouseX += (state.targetMouseX - state.mouseX) * damp;
    state.mouseY += (state.targetMouseY - state.mouseY) * damp;
    state.mouseActive += (state.targetMouseActive - state.mouseActive) * damp;
    state.ctaFocusVal += (state.targetCtaFocusVal - state.ctaFocusVal) * fastDamp;
    if (state.sweepProgress < 1.5) {
      state.sweepProgress += dt * 2.35;
    }

    let targetLoopDip = 0;
    let srcEl = null;
    if (video.readyState >= 2 && video.videoWidth > 0) {
      srcEl = video;
      if (Math.abs(video.playbackRate - cfg.playbackRate) > 0.01) {
        video.playbackRate = cfg.playbackRate;
      }
      const dur = video.duration;
      const ct = video.currentTime;
      if (Number.isFinite(dur) && dur > 3.0) {
        const edgeWin = 0.85;
        const edgeDist = Math.min(ct, Math.max(0, dur - ct));
        if (edgeDist < edgeWin) {
          const u = 1.0 - edgeDist / edgeWin;
          targetLoopDip = 0.5 - 0.5 * Math.cos(u * Math.PI);
          if (ct < 0.25 && tSec - state.lastLoopSweepTrigger > 2.0) {
            state.lastLoopSweepTrigger = tSec;
            state.sweepProgress = -0.15;
          }
        }
      }
    } else if (state.fallbackLoaded && fallbackImg.naturalWidth > 0) {
      srcEl = fallbackImg;
    }
    state.loopDip += (targetLoopDip - state.loopDip) * damp;

    if (!document.hidden && glPipe && srcEl) {
      glPipe.render(tSec, srcEl);
    }

    fpsFrames += 1;
    fpsAccum += dt;
    if (fpsAccum >= 0.5) {
      state.fps = Math.round(fpsFrames / fpsAccum);
      const d = new Date();
      const clock = [d.getHours(), d.getMinutes(), d.getSeconds()]
        .map(n => String(n).padStart(2, '0'))
        .join(':');
      const sig = (97.2 + Math.sin(tSec * 1.4) * 1.8).toFixed(1);
      onTelemetry?.({
        fps: state.fps,
        backend: glPipe ? 'GL2' : 'CSS',
        sig,
        clock,
        videoPlaying: state.videoPlaying,
      });
      fpsFrames = 0;
      fpsAccum = 0;
    }

    rafId = requestAnimationFrame(tick);
  }

  function setActive(active) {
    const next = Boolean(active);
    if (state.disposed || next === state.active) return;
    state.active = next;
    if (next) {
      lastNow = performance.now();
      state.sweepProgress = -0.15;
      if (!document.hidden) {
        video.playbackRate = cfg.playbackRate;
        video.play().catch(() => {});
      }
      if (!rafId) rafId = requestAnimationFrame(tick);
    } else {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      video.pause();
    }
  }

  function triggerSweep() {
    state.sweepProgress = -0.15;
  }

  function setCtaFocus(focused) {
    if (!cfg.ctaFocus) return;
    state.targetCtaFocusVal = focused ? 1.0 : 0.0;
  }

  function getState() {
    return {
      active: state.active,
      webgl2: state.webgl2,
      videoReady: state.videoReady,
      videoPlaying: state.videoPlaying,
      fps: state.fps,
      config: { ...cfg },
    };
  }

  function dispose() {
    if (state.disposed) return;
    setActive(false);
    state.disposed = true;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerleave', onPointerLeave);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    video.pause();
    video.removeAttribute('src');
    video.load();
    glPipe?.dispose?.();
    glPipe = null;
  }

  return Object.freeze({
    setActive,
    triggerSweep,
    setCtaFocus,
    getState,
    dispose,
  });
}
