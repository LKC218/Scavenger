// 共用实例池 6。沿用原机炮和关闭曳光时的气痕，侧射炮从真实弹体向后绘制。
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function pushTracer(fx, proj, ux, uy, uz, capacity) {
  const traveled = Number.isFinite(proj.traveledDist) ? proj.traveledDist : 34;
  const rIdx = Math.floor(Number(proj.roundIndex) || 0);
  const mode = fx.tracerColorMode;
  const isTracerRound = mode !== 'none' && proj.isTracer !== false;

  if (!isTracerRound) {
    fx.fumerEmittedCount += 1;
    if (fx._ordnanceFrameCount < capacity) {
      const idx = fx._ordnanceFrameCount;
      fx._ordnanceFrameCount += 1;
      fx._pos.set(proj.x, proj.y, proj.z);
      fx._dir.set(ux, uy, uz);
      fx._quat.setFromUnitVectors(fx._forwardAxis, fx._dir);
      fx._scale.set(0.18, 0.18, 1.95);
      fx._color.setHex(0x3a3630);
      fx._mat4.compose(fx._pos, fx._quat, fx._scale);
      fx.ordnancePool.setMatrixAt(idx, fx._mat4);
      fx.ordnancePool.setColorAt(idx, fx._color);
    }
    const fumerLen = clamp(traveled * 0.52, 2.0, 16.0);
    fx._pushFrameCone(
      4,
      proj.x, proj.y, proj.z,
      -ux, -uy, -uz,
      0.22, 0.22, fumerLen,
      0,
      60.0 + (rIdx % 7) * 0.1,
    );
    return;
  }

  const shell = proj.kind === 'shell105';
  const rotary = proj.weaponId === 'gau12_25', bofors = proj.weaponId === 'bofors_40';
  const gunship = shell || rotary || bofors || proj.weaponId === 'bushmaster_30';
  const color = mode === 'auto' ? proj.tracerColor : mode;
  const green = color === 'green' || (color === 'mixed' && (rIdx + (proj.isCompanion ? 1 : 0)) % 2 === 1);
  if (green) fx.tracerEmittedGreen++;
  else fx.tracerEmittedRed++;
  const radius = shell ? .63 : rotary ? .31 : bofors ? .52 : .42;
  const length = gunship ? clamp(traveled, 0, shell ? 22 : rotary ? 25 : bofors ? 39 : 48) : clamp(traveled * .85, 2.5, 30);
  const seed = shell && (mode === 'red' || mode === 'auto') ? 20 : (green ? -1 : 1) * (1 + (rIdx % 7)*.1);
  fx._pushFrameCone(shell ? 8 : gunship ? 7 : 4, proj.x, proj.y, proj.z,
    -ux, -uy, -uz, radius, radius, length, 0, seed);
}

// 单段开口锥的十二个三角面在视平面展开成扇形。中心是原锥尖，边缘顶点包住
// 头尾两个圆帽。视线几乎平行弹道时自然缩成亮点，不能凭空选择一个拖尾方向。
export const TRACER_VERTEX = /* glsl */`
  if (aConeKind > 6.5) {
    vec4 head = modelViewMatrix * instanceMatrix[3];
    vec3 trail = (modelViewMatrix * instanceMatrix[2]).xyz;
    float pixel = 2.0 / max(0.001, projectionMatrix[1][1] * uResolution.y);
    float projected = length(trail.xy);
    vec2 axis = projected > 0.0001 ? trail.xy / projected : vec2(1.0, 0.0);
    float heavy = step(7.5, aConeKind);
    float extent = min(projected / pixel, mix(84.0, 46.0, heavy));
    float width = clamp(0.75 + 0.16 * length(instanceMatrix[0].xyz) / pixel, 0.96, 1.55)
                  + heavy * 0.29;
    float end = smoothstep(-0.1, 0.1, position.x);
    vec2 q = vec2(end * extent, 0.0) + position.xy * (5.5 * width);
    head.xy += (axis * q.x + vec2(-axis.y, axis.x) * q.y) * pixel;
    head.z += trail.z * clamp(q.x * pixel / max(projected, 0.0001), 0.0, 1.0)
              * smoothstep(0.0, 1.5 * pixel, projected);
    vLocalPos = vec3(q, extent);
    vEnergyComp = width;
    vNormalView = vec3(0., 0., 1.);
    vViewDir = vNormalView;
    gl_Position = projectionMatrix * head;
    return;
  }
`;

// 横截面按像素积分近似柔化，发光在芯、外焰、薄晕三处独立衰减。无需额外全屏辉光。
export const TRACER_FRAGMENT = /* glsl */`
  if (vKind > 6.5) {
    float along = vLocalPos.x;
    float extent = vLocalPos.z;
    float progress = clamp(along / max(extent, 0.5), 0.0, 1.0);
    float width = vEnergyComp;
    float radius = width * (1.0 - 0.62 * progress);
    vec2 q = vec2(min(0.0, along), vLocalPos.y);
    float d2 = dot(q,q);
    float head2 = dot(vLocalPos.xy, vLocalPos.xy) / (width*width);
    float tail = (1.0 - smoothstep(0.0, 1.0, progress)) * smoothstep(0.4, 3.0, extent);
    float falloff = tail * (1.0 - 0.59 * progress);
    float core = exp2(-2.8 * d2 / (0.46 + radius*radius)) * falloff;
    float fire = exp2(-0.82 * d2 / (0.36 + radius*radius)) * tail;
    float haze = exp2(-0.22 * d2 / (width*width)) * falloff;
    float tip = exp2(-1.13 * head2);
    float glow = exp2(-0.19 * head2);
    vec3 tint = vSeed < 0.0 ? vec3(0.07, 1.0, 0.20)
              : vSeed > 19.5 ? vec3(1.0, 0.48, 0.055) : vec3(1.0, 0.105, 0.012);
    vec3 hot = vSeed < 0.0 ? vec3(0.66, 1.0, 0.78) : vec3(1.0, 0.79, 0.44);
    vec3 emission = tint * (fire*1.65 + haze*0.19 + glow*0.48)
                  + hot * (core*1.85 + tip*6.4);
    gl_FragColor = finalizeVfxPremulColor(emission * softCone, 0.0, uLinearOutput);
    return;
  }
`;
