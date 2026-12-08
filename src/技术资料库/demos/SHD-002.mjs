/**
 * SHD-002：圆角卡片 SDF 呼吸光晕 + 极坐标雷达扫描 2D 片元沙盒
 * 适合作为零贴图 Shader 练功起步模板，右侧可直接修改 GLSL 并按 Ctrl+Enter 热编译。
 */

const FRAGMENT_SHADER = `
uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uMouse;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uFault;
uniform float uBloomBoost;

uniform float uMode;       // 0: 融合沙盒 | 1: 纯圆角SDF光晕 | 2: 纯极坐标雷达
uniform float uRadius;     // 圆角半径
uniform float uSweepSpeed; // 雷达扫频速度
uniform float uRingCount;  // 同心脉冲环数
uniform float uDitherAmt;  // 去色带抖动强度

varying vec2 vUv;

float roundRectSDF(vec2 p, vec2 halfSize, float radius) {
  float r = min(radius, min(halfSize.x, halfSize.y));
  vec2 q = abs(p) - (halfSize - r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float dither(vec2 fragCoord) {
  return fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715)))) - 0.5;
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  vec2 mouseP = (uMouse - 0.5) * vec2(aspect, 1.0);

  vec3 col = vec3(0.0);
  float alpha = 0.0;

  // 1) 圆角矩形 SDF 卡片 + 呼吸边缘光晕（类似 dw-canvas--ambient）
  if (uMode < 1.5) {
    vec2 boxHalf = vec2(min(aspect * 0.36, 0.56), 0.34);
    float sd = roundRectSDF(p, boxHalf, uRadius);
    float inside = 1.0 - smoothstep(-0.004, 0.004, sd);
    float borderLine = exp(-abs(sd) * 140.0);
    float outerHalo = exp(-max(sd, 0.0) * 16.0) * (0.35 + 0.25 * sin(uTime * 1.8));
    float innerRim = inside * exp(-abs(sd) * 18.0);

    // 鼠标近场诱导高光
    float mouseGlow = exp(-length(p - mouseP) * 4.5) * inside;
    vec3 cardBase = vec3(0.055, 0.062, 0.082) * inside;
    vec3 edgeCol = mix(uPrimary, uSecondary, 0.35 + 0.35 * sin(uTime + p.x * 3.0));
    float gain = 1.0 + uBloomBoost * 0.55;

    col += cardBase
         + edgeCol * (borderLine * 1.15 * gain + outerHalo * 0.42 * gain + innerRim * 0.28)
         + uPrimary * (mouseGlow * 0.22);
    alpha = max(alpha, clamp(inside * 0.92 + outerHalo * 0.75 + borderLine, 0.0, 1.0));
  }

  // 2) 极坐标雷达扫描与周期扩散脉冲环
  if (uMode < 0.5 || uMode >= 1.5) {
    float r = length(p);
    float maxR = 0.28;
    float discMask = 1.0 - smoothstep(maxR - 0.003, maxR + 0.003, r);

    // 同心标尺圈
    float ringWave = abs(fract(r * (uRingCount / maxR)) - 0.5);
    float rings = (1.0 - smoothstep(0.0, 0.045, ringWave)) * discMask * 0.28;

    // 十字标线
    float crossHair = (exp(-abs(p.x) * 280.0) + exp(-abs(p.y) * 280.0)) * discMask * 0.16;

    // 极坐标顺时针扫描扇区
    float ang = atan(p.y, p.x);
    float sweepAng = mod(-uTime * uSweepSpeed, 6.2831853) - 3.1415926;
    float diff = mod(ang - sweepAng + 6.2831853, 6.2831853);
    float sector = exp(-diff * 3.8) * discMask;
    float leadBeam = exp(-diff * 42.0) * discMask;

    // 周期向外扩散脉冲波
    float pulseR = fract(uTime * 0.35) * maxR;
    float pulseRing = exp(-abs(r - pulseR) * 85.0) * (1.0 - pulseR / maxR) * discMask;

    // 模拟探测告警回波点
    vec2 blipPos = vec2(0.11, 0.09);
    float blipDist = length(p - blipPos);
    float blip = exp(-blipDist * 70.0) * (0.55 + 0.45 * sin(uTime * 6.0));

    float radarGain = 1.0 + uBloomBoost * 0.5;
    vec3 radarCol = uSecondary * ((rings + crossHair + sector * 0.42 + pulseRing * 0.95) * radarGain)
                  + mix(uSecondary, vec3(1.0), 0.6) * (leadBeam * 1.15 * radarGain)
                  + uFault * (blip * 1.45 * radarGain);

    col += radarCol;
    alpha = max(alpha, clamp(discMask * 0.85 + pulseRing, 0.0, 1.0));
  }

  // 暗色低亮度渐变去色带微抖动
  col += dither(gl_FragCoord.xy) * (uDitherAmt / 255.0);
  gl_FragColor = vec4(col, alpha);
}
`;

export default {
  type: 'fragment',
  caption: 'SHD-002 · 2D 片元教学沙盒 · 移动鼠标观察 SDF 卡片热点 · 右侧可直接修改 GLSL 热编译',
  fragmentShader: FRAGMENT_SHADER.trim(),
  defaultUniforms: {
    uMode: 0,
    uRadius: 0.075,
    uSweepSpeed: 1.4,
    uRingCount: 4,
    uDitherAmt: 1.2,
  },
  actions: [
    { id: 'mode-both', label: '融合模式', primary: true },
    { id: 'mode-card', label: '仅圆角 SDF 光晕' },
    { id: 'mode-radar', label: '仅极坐标雷达' },
  ],
  controls: [
    { key: 'uMode', label: '视图模式（0融合 / 1卡片 / 2雷达）', min: 0, max: 2, step: 1, defaultValue: 0, precision: 0 },
    { key: 'uRadius', label: 'SDF 圆角半径', min: 0.01, max: 0.18, step: 0.005, defaultValue: 0.075, precision: 3 },
    { key: 'uSweepSpeed', label: '雷达扫频角速度', min: 0.2, max: 4.5, step: 0.1, defaultValue: 1.4, precision: 1, unit: ' rad/s' },
    { key: 'uRingCount', label: '雷达同心标尺环数', min: 2, max: 8, step: 1, defaultValue: 4, precision: 0, unit: ' 环' },
    { key: 'uDitherAmt', label: '暗部去色带抖动', min: 0, max: 4, step: 0.2, defaultValue: 1.2, precision: 1 },
  ],
  onAction(actionId, uniforms, paramValues) {
    const modeMap = { 'mode-both': 0, 'mode-card': 1, 'mode-radar': 2 };
    if (actionId in modeMap) {
      const m = modeMap[actionId];
      uniforms.uMode.value = m;
      paramValues.uMode = m;
      const input = document.getElementById('ctrl-uMode');
      const out = document.getElementById('out-uMode');
      if (input) input.value = String(m);
      if (out) out.textContent = String(m);
    }
  },
};
