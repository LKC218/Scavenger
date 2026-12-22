/**
 * 9km 作战区外围「方案 A · 黑曜石珠粒算力沙盘（实装优化版）」：
 *
 * 1. 纯规则与配置层（零 `three`/DOM 顶层依赖，支持 Node ESM 规则单测直导）：
 *    - `OUTSKIRTS_PALETTE_PRESETS`：冷钴电算（默认 `cobalt`）、烟炭双金（`gold`）、冷蓝金锋（`hybrid`）；
 *    - `DEFAULT_OUTSKIRTS_CONFIG`：默认参数基线；
 *    - `isOutskirtsVisibleForFrustum`：正交俯视视锥与 9km 战区边界快速裁剪判断（全图内自动 0 DC 休眠）。
 * 2. 运行时 3D 沙盘渲染组（`MapOutskirtsTacticalSandtable`，最多 3 DC，关闭投影 `castShadow = false`）：
 *    - Mesh 1 (`OutskirtsCutawayBezel`)：保留 16-bit RG 边沿高程无缝咬合 + 哑光深枪灰精工包框与三层深玄武岩剖面；
 *    - Mesh 2 (`OutskirtsHolographicTerrain`)：1 DC 视距自适应 `2×2` 六边形密排黑曜石珠粒底海 + 解析山脊与六邻珠定向反光 + 2 槽飞机越界尾波；
 *    - Mesh 3 (`OutskirtsFloatingBeads`)：1 DC，96×96 世界坐标六角格，逐级淡出非共用格点，禁写深度。
 */

export const OUTSKIRTS_PALETTE_PRESETS = Object.freeze({
  cobalt: Object.freeze({
    key: 'cobalt',
    label: '冷钴电算',
    albedo: Object.freeze([0.012, 0.015, 0.022]),
    skyRim: Object.freeze([0.13, 0.16, 0.21]),
    sssDeep: Object.freeze([0.006, 0.041, 0.58]),
    sssShallow: Object.freeze([0.022, 0.36, 1.15]),
    emissive: Object.freeze([1.14, 1.70, 2.28]),
    giColor: Object.freeze([0.016, 0.17, 0.86]),
  }),
  gold: Object.freeze({
    key: 'gold',
    label: '烟炭双金',
    albedo: Object.freeze([0.008, 0.008, 0.010]),
    skyRim: Object.freeze([0.20, 0.18, 0.15]),
    sssDeep: Object.freeze([0.58, 0.18, 0.02]),
    sssShallow: Object.freeze([1.10, 0.62, 0.10]),
    emissive: Object.freeze([1.55, 1.18, 0.42]),
    giColor: Object.freeze([0.85, 0.46, 0.08]),
  }),
  hybrid: Object.freeze({
    key: 'hybrid',
    label: '冷蓝金锋',
    albedo: Object.freeze([0.006, 0.008, 0.013]),
    skyRim: Object.freeze([0.16, 0.20, 0.28]),
    sssDeep: Object.freeze([0.02, 0.22, 0.88]),
    sssShallow: Object.freeze([0.14, 0.72, 0.76]),
    emissive: Object.freeze([1.45, 1.18, 0.62]),
    giColor: Object.freeze([0.14, 0.62, 0.72]),
  }),
});

export const DEFAULT_OUTSKIRTS_CONFIG = Object.freeze({
  palette: 'cobalt',
  activeRatio: 0.11,
  waveSpeed: 0.80,
  beadScale: 1.0,
  floatingBeads: true,
  autoSleepInsideMap: true,
});

const DEFAULT_BOUNDS = Object.freeze({
  minX: -4425,
  maxX: 4575,
  minZ: -4150,
  maxZ: 4850,
  minH: -40,
  maxH: 120,
});

const DEFAULT_TILT_RAD = (48 * Math.PI) / 180;
const FLOATING_GRID_N = 96;
const RIDGE_HEIGHT_M = 196;
const ROW_HEIGHT = Math.sqrt(3) / 2;
const DEMO_DURATION = 6.5;

/**
 * 判断给定正交视锥是否可能露出 9km 作战区外围；完全落在战区内部时返回 `false` 以便整组休眠（0 DC）。
 */
export function isOutskirtsVisibleForFrustum({
  center,
  halfW,
  halfH,
  bounds = DEFAULT_BOUNDS,
  tiltRad = DEFAULT_TILT_RAD,
  yawRad,
  marginM = 160,
} = {}) {
  const b = bounds || DEFAULT_BOUNDS;
  const minX = Number.isFinite(b.minX) ? b.minX : DEFAULT_BOUNDS.minX;
  const maxX = Number.isFinite(b.maxX) ? b.maxX : DEFAULT_BOUNDS.maxX;
  const minZ = Number.isFinite(b.minZ) ? b.minZ : DEFAULT_BOUNDS.minZ;
  const maxZ = Number.isFinite(b.maxZ) ? b.maxZ : DEFAULT_BOUNDS.maxZ;

  const cx = Number(center?.x);
  const cz = Number(center?.z);
  const hw = Number(halfW);
  const hh = Number(halfH);
  if (!Number.isFinite(cx) || !Number.isFinite(cz) || !Number.isFinite(hw) || !Number.isFinite(hh)) {
    return true;
  }

  const sinTilt = Math.max(0.25, Math.abs(Math.sin(Number.isFinite(tiltRad) ? tiltRad : DEFAULT_TILT_RAD)));
  const groundHalfH = hh / sinTilt;
  const pad = Math.max(0, Number.isFinite(marginM) ? marginM : 160);
  const { extentX, extentZ } = groundExtents(hw, groundHalfH, yawRad);
  return cx - extentX - pad <= minX || cx + extentX + pad >= maxX
    || cz - extentZ - pad <= minZ || cz + extentZ + pad >= maxZ;
}

// 正交矩形投影到地面后的两轴包围范围。缺少方位时仅用外接圆保守放行。
function groundExtents(hw, groundHalfH, yawRad) {
  if (!Number.isFinite(yawRad)) {
    const radius = Math.hypot(hw, groundHalfH);
    return { extentX: radius, extentZ: radius };
  }
  const c = Math.abs(Math.cos(yawRad));
  const s = Math.abs(Math.sin(yawRad));
  return { extentX: c * hw + s * groundHalfH, extentZ: s * hw + c * groundHalfH };
}

const SHARED_OUTSKIRTS_GLSL = /* glsl */ `
  uniform vec4 uMapBounds;
  uniform float uTableY;
  uniform float uWindTime;
  uniform float uWaveSpeed;
  uniform float uPhaseOffset;
  uniform float uActiveRatio;
  uniform vec4 uWake0;
  uniform vec4 uWake1;
  uniform float uWake0Weight;

  float scvOutHash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 scvOutHash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  // 形变和光带共用两道长波与一道次级褶皱的相位，光带可沿坡越过山脊。
  const vec2 ridgeA = vec2(0.0063, 0.0042);
  const vec2 ridgeB = vec2(-0.0052, 0.0096);
  const vec2 ridgeC = vec2(0.0127, -0.0076);
  const vec2 bend = vec2(0.0034, -0.0048);
  const float ridgeHeight = ${RIDGE_HEIGHT_M}.0;

  vec3 ridgePhases(vec2 p, float t, out float arc) {
    arc = dot(p, bend) + t * 0.084;
    return vec3(dot(p, ridgeA), dot(p, ridgeB), dot(p, ridgeC))
      + vec3(1.32, 0.83, -0.92) * sin(arc)
      + vec3(-0.154, 0.103, -0.175) * t;
  }

  float scvOutDist(vec2 xz) {
    vec2 maxB = uMapBounds.xy + uMapBounds.zw;
    vec2 ov = max(vec2(0.0), max(uMapBounds.xy - xz, xz - maxB));
    return length(ov);
  }

  float sampleOutskirtsHeight(vec2 xz, out vec2 slope) {
    vec2 edge = xz - clamp(xz, uMapBounds.xy, uMapBounds.xy + uMapBounds.zw);
    float d = length(edge);
    float arc;
    vec3 phase = ridgePhases(xz, uWindTime * uWaveSpeed + uPhaseOffset, arc);
    const vec3 weight = vec3(0.24, 0.16, 0.10);
    float h = 0.50 + dot(weight, sin(phase));
    vec3 grad = weight * cos(phase);
    vec2 dh = ridgeA * grad.x + ridgeB * grad.y + ridgeC * grad.z
      + bend * (cos(arc) * dot(grad, vec3(1.32, 0.83, -0.92)));

    // 限制包框处的升高速度。解析求导含内外包络，避免差分法线沿网格跳动。
    float rise = 1.0 - exp(-max(0.0, d - 10.0) / 225.0);
    float farT = clamp((d - 3200.0) / 1800.0, 0.0, 1.0);
    float fade = 1.0 - farT * farT * (3.0 - 2.0 * farT);
    float envelope = rise * fade;
    float dr = (1.0 - rise) * fade / 225.0 - rise * farT * (1.0 - farT) / 300.0;
    slope = ridgeHeight * (dh * envelope + h * dr * edge / max(d, 1.0));
    return uTableY + ridgeHeight * h * envelope;
  }

  float evalWakeEnergy(vec2 xz, vec4 wakePosDir) {
    float dLenSq = dot(wakePosDir.zw, wakePosDir.zw);
    if (dLenSq < 0.25) return 0.0;
    vec2 dir = wakePosDir.zw * inversesqrt(dLenSq);
    vec2 rel = xz - wakePosDir.xy;
    float along = dot(rel, dir);
    float perp = abs(rel.x * dir.y - rel.y * dir.x);
    float trailMask = (1.0 - smoothstep(-40.0, 90.0, along)) * exp(clamp(along, -3600.0, 0.0) * 0.00095);
    float widthMask = exp(-(perp * perp) / (155.0 * 155.0));
    return trailMask * widthMask * 0.92;
  }

  // 在每颗珠的中心求值。邻珠也取同一个函数，避免亮带切过珠面。
  float evalOutskirtsEnergy(vec2 xz) {
    float t = uWindTime * uWaveSpeed + uPhaseOffset;
    float arc;
    vec3 phase = ridgePhases(xz, t, arc);
    vec3 light = sin(phase + vec3(0.92 * sin(0.31 * t + arc), -0.32 * t, 0.39 * t));
    float signal = dot(light, vec3(0.48, 0.31, 0.21))
      + 0.075 * sin(phase.x + phase.z * 1.65 + t * 0.36);
    float field = 0.18 + 0.80 * smoothstep(-0.18, 0.99, signal);
    field *= mix(0.78, 1.0, smoothstep(10.0, 82.0, scvOutDist(xz)));
    float w0 = evalWakeEnergy(xz, uWake0) * uWake0Weight;
    float w1 = evalWakeEnergy(xz, uWake1);
    return max(field, max(w0, w1));
  }


  float evalBeadActivation(float energy, float beadRand) {
    float thresh = mix(0.82, 0.47, clamp((uActiveRatio - 0.04) / 0.30, 0.0, 1.0));
    float e = energy + (beadRand - 0.5) * 0.36;
    return smoothstep(thresh, thresh + 0.18, e);
  }

  vec4 finalizeOutskirtsColor(vec3 linCol, float alpha, float linearOut) {
    vec3 col = max(linCol, vec3(0.0));
    if (linearOut > 0.5) {
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      if (luma > 1.05) {
        float over = luma - 1.05;
        float softLuma = 1.05 + (0.33 * over) / (0.33 + over);
        col *= (softLuma / luma);
      }
      col = min(col, vec3(2.4));
      return vec4(col, alpha);
    }
    vec3 mapped = col / (col + vec3(0.62));
    vec3 srgb = sqrt(max(mapped * 1.34, vec3(0.0)));
    return vec4(srgb, alpha);
  }
`;

// 顶点和片元阶段共用各层的插值声明，两层共用同一套配色。
const SEA_GLSL = /* glsl */ `
  varying vec3 vSkirtWorldPos, vSurfNormal;
  varying float vSkyVisibility, vDistOut;
  ${SHARED_OUTSKIRTS_GLSL}
`;
const FLOATING_GLSL = /* glsl */ `
  varying vec2 vQuad;
  varying float vAct, vEnergy, vDistFade;
  varying vec3 vKeyView, vRimView, vGiView;
  ${SHARED_OUTSKIRTS_GLSL}
`;
const PALETTE_GLSL = /* glsl */ `
  uniform vec3 uAlbedo, uSkyRim, uSssDeep, uSssShallow, uEmissive, uGiColor;
`;

function createFallbackHeightTexture(THREE) {
  const t = new THREE.DataTexture(
    new Uint8Array([0, 128, 255, 1, 0, 128, 255, 1, 0, 128, 255, 1, 0, 128, 255, 1]),
    2,
    2,
    THREE.RGBAFormat,
  );
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

function samplePerimeterPt(s, segPerSide, minX, maxX, minZ, maxZ, d) {
  const side = Math.floor(s / segPerSide);
  const t = (s % segPerSide) / segPerSide;
  const x0 = minX - d;
  const x1 = maxX + d;
  const z0 = minZ - d;
  const z1 = maxZ + d;
  if (side === 0) return { wx: x0 + (x1 - x0) * t, wz: z0, nx: 0, nz: -1 };
  if (side === 1) return { wx: x1, wz: z0 + (z1 - z0) * t, nx: 1, nz: 0 };
  if (side === 2) return { wx: x1 - (x1 - x0) * t, wz: z1, nx: 0, nz: 1 };
  return { wx: x0, wz: z1 - (z1 - z0) * t, nx: -1, nz: 0 };
}

function buildCutawayBezelMesh(THREE, { bounds, minH, tableY, effHeightTex, effHeightSize, hasHeightTex, sharedUniforms }) {
  const { minX, maxX, minZ, maxZ } = bounds;
  const segPerSide = 96;
  const perimeterCount = segPerSide * 4;
  const bezelRings = [
    { d: -1.5, part: 0.0, topBias: 0.24 },
    { d: 12.0, part: 0.0, topBias: 0.24 },
    { d: 12.0, part: 0.02, topBias: 0.24 },
    { d: 12.0, part: 1.0, topBias: 0.0 },
  ];
  const bRingCount = bezelRings.length;
  const bPos = new Float32Array(bRingCount * perimeterCount * 3);
  const bNorm = new Float32Array(bRingCount * perimeterCount * 3);
  const bPart = new Float32Array(bRingCount * perimeterCount);
  const bBias = new Float32Array(bRingCount * perimeterCount);
  const bIdx = [];

  for (let r = 0; r < bRingCount; r += 1) {
    const spec = bezelRings[r];
    const rowBase = r * perimeterCount;
    for (let s = 0; s < perimeterCount; s += 1) {
      const { wx, wz, nx, nz } = samplePerimeterPt(s, segPerSide, minX, maxX, minZ, maxZ, spec.d);
      const vi = rowBase + s;
      bPos[vi * 3 + 0] = wx;
      bPos[vi * 3 + 1] = 0.0;
      bPos[vi * 3 + 2] = wz;
      if (spec.part < 0.01) {
        bNorm[vi * 3 + 0] = 0;
        bNorm[vi * 3 + 1] = 1;
        bNorm[vi * 3 + 2] = 0;
      } else {
        bNorm[vi * 3 + 0] = nx;
        bNorm[vi * 3 + 1] = 0;
        bNorm[vi * 3 + 2] = nz;
      }
      bPart[vi] = spec.part;
      bBias[vi] = spec.topBias;
    }
  }

  for (let r = 0; r < bRingCount - 1; r += 1) {
    if (r === 1) continue;
    const r0 = r * perimeterCount;
    const r1 = (r + 1) * perimeterCount;
    for (let s = 0; s < perimeterCount; s += 1) {
      const sNext = (s + 1) % perimeterCount;
      const a = r0 + s;
      const b = r0 + sNext;
      const c = r1 + s;
      const d = r1 + sNext;
      bIdx.push(a, d, b, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(bPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(bNorm, 3));
  geo.setAttribute('aRimPart', new THREE.BufferAttribute(bPart, 1));
  geo.setAttribute('aTopBias', new THREE.BufferAttribute(bBias, 1));
  geo.setIndex(bIdx);

  const uniforms = {
    uHeightMap: { value: effHeightTex },
    uHeightTexSize: { value: effHeightSize },
    uHasHeightTex: { value: hasHeightTex ? 1.0 : 0.0 },
    uMapBounds: { value: new THREE.Vector4(minX, minZ, maxX - minX, maxZ - minZ) },
    uHeightRange: { value: new THREE.Vector2(minH, (bounds.maxH ?? 120.0) - minH) },
    uTableY: { value: tableY },
    uLinearOutput: sharedUniforms.uLinearOutput,
  };

  const mat = new THREE.ShaderMaterial({
    name: 'OutskirtsObsidianBezelMat',
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform sampler2D uHeightMap;
      uniform vec2 uHeightTexSize;
      uniform float uHasHeightTex;
      uniform vec4 uMapBounds;
      uniform vec2 uHeightRange;
      uniform float uTableY;
      attribute float aRimPart;
      attribute float aTopBias;
      varying float vRimPart;
      varying vec3 vBezelWorldPos;
      varying vec3 vBezelNorm;

      float decodeSkirtEdgeHeight(vec2 clampedXZ) {
        if (uHasHeightTex < 0.5) return 0.0;
        vec2 uv = clamp((clampedXZ - uMapBounds.xy) / uMapBounds.zw, 0.0, 1.0);
        vec2 texel = uv * (uHeightTexSize - 1.0);
        vec2 i0 = floor(texel);
        vec2 f = texel - i0;
        vec2 i1 = min(i0 + 1.0, uHeightTexSize - 1.0);
        vec4 s00 = texture2D(uHeightMap, (i0 + 0.5) / uHeightTexSize);
        vec4 s10 = texture2D(uHeightMap, (vec2(i1.x, i0.y) + 0.5) / uHeightTexSize);
        vec4 s01 = texture2D(uHeightMap, (vec2(i0.x, i1.y) + 0.5) / uHeightTexSize);
        vec4 s11 = texture2D(uHeightMap, (i1 + 0.5) / uHeightTexSize);
        float q00 = floor(s00.r * 255.0 + 0.5) + floor(s00.g * 255.0 + 0.5) * 256.0;
        float q10 = floor(s10.r * 255.0 + 0.5) + floor(s10.g * 255.0 + 0.5) * 256.0;
        float q01 = floor(s01.r * 255.0 + 0.5) + floor(s01.g * 255.0 + 0.5) * 256.0;
        float q11 = floor(s11.r * 255.0 + 0.5) + floor(s11.g * 255.0 + 0.5) * 256.0;
        float q = mix(mix(q00, q10, f.x), mix(q01, q11, f.x), f.y);
        return uHeightRange.x + (min(q, 65534.0) / 65534.0) * uHeightRange.y;
      }

      void main() {
        vec2 maxB = uMapBounds.xy + uMapBounds.zw;
        vec2 clampedXZ = clamp(position.xz, uMapBounds.xy, maxB);
        float edgeY = decodeSkirtEdgeHeight(clampedXZ) + aTopBias;
        float targetY = mix(edgeY, uTableY - 1.5, smoothstep(0.02, 1.0, aRimPart));
        vec4 wp = modelMatrix * vec4(position.x, targetY, position.z, 1.0);
        vRimPart = aRimPart;
        vBezelNorm = normal;
        vBezelWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec4 uMapBounds;
      uniform float uLinearOutput;
      varying float vRimPart;
      varying vec3 vBezelWorldPos;
      varying vec3 vBezelNorm;

      void main() {
        vec3 sunDir = normalize(vec3(-0.96, 1.32, 0.58));
        float ndl = max(0.0, dot(normalize(vBezelNorm), sunDir));
        vec2 maxB = uMapBounds.xy + uMapBounds.zw;
        float dOut = length(max(vec2(0.0), max(uMapBounds.xy - vBezelWorldPos.xz, vBezelWorldPos.xz - maxB)));
        vec2 edgeDist = min(vBezelWorldPos.xz - uMapBounds.xy, maxB - vBezelWorldPos.xz);
        float alongPos = edgeDist.y < edgeDist.x ? vBezelWorldPos.x : vBezelWorldPos.z;

        float px = max(0.05, fwidth(dOut));
        vec3 col;
        if (vRimPart < 0.015) {
          // 石墨台座的双倒角和内嵌刻度。远景低于一个像素时平滑退去。
          float detail = 1.0 - smoothstep(2.0, 7.0, px);
          float band = smoothstep(0.8, 3.0, dOut) * (1.0 - smoothstep(8.5, 11.9, dOut));
          float lip = 1.0 - smoothstep(0.1, 0.7 + px, abs(dOut - 10.4));
          float groove = 1.0 - smoothstep(0.18, 0.58 + px, abs(dOut - 3.1));
          float lineDist = abs(mod(alongPos + 25.0, 50.0) - 25.0);
          float major = 1.0 - step(3.0, abs(mod(alongPos + 125.0, 250.0) - 125.0));
          float tick = (1.0 - smoothstep(0.2, 0.78 + px, lineDist))
            * smoothstep(7.1 - major * 2.2, 8.0 - major * 2.2, dOut) * band;
          col = vec3(0.011, 0.015, 0.021) + vec3(0.024, 0.030, 0.039) * band;
          col += vec3(0.065, 0.090, 0.118) * lip * (0.28 + detail * 0.72);
          col *= 1.0 - 0.78 * groove * detail;
          col += mix(vec3(0.068, 0.092, 0.13), vec3(0.25, 0.195, 0.103), major) * tick * detail;
        } else {
          vec3 topLayer = vec3(0.032, 0.036, 0.044);
          vec3 midLayer = vec3(0.016, 0.019, 0.026);
          vec3 botLayer = vec3(0.006, 0.008, 0.011);
          col = mix(mix(topLayer, midLayer, smoothstep(0.12, 0.38, vRimPart)), botLayer, smoothstep(0.58, 0.92, vRimPart));
          float grain = 0.92 + 0.12 * sin(vBezelWorldPos.x * 0.08 + vBezelWorldPos.z * 0.08 + vRimPart * 18.0);
          col *= grain * (0.56 + 0.54 * ndl);
        }

        if (uLinearOutput > 0.5) {
          gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(1.15)), 1.0);
        } else {
          vec3 mapped = col / (col + vec3(0.62));
          gl_FragColor = vec4(sqrt(max(mapped * 1.34, vec3(0.0))), 1.0);
        }
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = -1;
  mesh.name = 'OutskirtsCutawayBezel';
  return { mesh, geo, mat };
}

function buildObsidianSeaMesh(THREE, { bounds, skirtWidth, sharedUniforms }) {
  const { minX, maxX, minZ, maxZ } = bounds;
  const segPerSide = 224;
  const perimeterCount = segPerSide * 4;
  // 沿包框加密近场，远景逐步放宽环距，保留 16 位索引。
  const ringDists = [10];
  for (let d = 30; d < Math.min(5500, skirtWidth); d += d < 500 ? 30 : d < 1500 ? 55 : d < 3200 ? 90 : 180) {
    ringDists.push(d);
  }
  ringDists.push(skirtWidth);
  const ringCount = ringDists.length;
  const positions = new Float32Array(ringCount * perimeterCount * 3);
  const indices = new Uint16Array((ringCount - 1) * perimeterCount * 6);
  let cursor = 0;

  for (let r = 0; r < ringCount; r += 1) {
    const d = ringDists[r];
    const rowBase = r * perimeterCount;
    for (let s = 0; s < perimeterCount; s += 1) {
      const { wx, wz } = samplePerimeterPt(s, segPerSide, minX, maxX, minZ, maxZ, d);
      const vi = rowBase + s;
      positions[vi * 3 + 0] = wx;
      positions[vi * 3 + 1] = 0.0;
      positions[vi * 3 + 2] = wz;
    }
  }
  for (let r = 0; r < ringCount - 1; r += 1) {
    const r0 = r * perimeterCount;
    const r1 = (r + 1) * perimeterCount;
    for (let s = 0; s < perimeterCount; s += 1) {
      const sNext = (s + 1) % perimeterCount;
      const a = r0 + s;
      const b = r0 + sNext;
      const c = r1 + s;
      const d = r1 + sNext;
      indices[cursor++] = a;
      indices[cursor++] = b;
      indices[cursor++] = d;
      indices[cursor++] = a;
      indices[cursor++] = d;
      indices[cursor++] = c;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));

  const mat = new THREE.ShaderMaterial({
    name: 'OutskirtsObsidianSeaMat',
    uniforms: sharedUniforms,
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      ${SEA_GLSL}

      void main() {
        vec2 xz = position.xz;
        vec2 slope;
        float y = sampleOutskirtsHeight(xz, slope);
        // 朝低角度天光探两次地平线。近脊压暗背坡，远脊给谷底投下软阴影。
        vec2 sun = normalize(vec2(0.62, -0.86));
        vec2 unused;
        float nearSlope = (sampleOutskirtsHeight(xz + sun * 108.0, unused) - y) / 108.0;
        float farSlope = (sampleOutskirtsHeight(xz + sun * 276.0, unused) - y) / 276.0;
        vSkyVisibility = 1.0 - smoothstep(0.045, 0.36, max(nearSlope, farSlope));
        vSurfNormal = vec3(-slope.x, 1.0, -slope.y);
        vec4 wp = modelMatrix * vec4(xz.x, y, xz.y, 1.0);
        vSkirtWorldPos = wp.xyz;
        vDistOut = scvOutDist(xz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uSkirtWidth;
      uniform float uCellSize;
      uniform float uLinearOutput;
      uniform vec3 uCamViewDir;
      ${PALETTE_GLSL}
      ${SEA_GLSL}

      // 两步可逆剪切让暗区珠列也呈弧线，求能量时反算到同一世界点。
      vec2 worldToLattice(vec2 p) {
        p.x += 34.0 * sin(p.y * 0.0081);
        p.y += 29.0 * sin(p.x * 0.0103);
        return p;
      }

      vec2 latticeToWorld(vec2 p) {
        p.y -= 29.0 * sin(p.x * 0.0103);
        p.x -= 34.0 * sin(p.y * 0.0081);
        return p;
      }

      const float rowH = 0.8660254;
      vec2 beadCenter(vec2 id) {
        vec2 lattice = vec2(id.x + 0.5 * mod(id.y, 2.0), id.y * rowH);
        return lattice + (scvOutHash22(id) - 0.5) * 0.40;
      }

      float beadCore(float act, float seed, float e) {
        return smoothstep(0.82, 1.0, act) * smoothstep(0.87, 0.995, seed) * smoothstep(0.68, 0.98, e);
      }

      // 每条边独立传光。向量在珠面切平面内表示，斜坡拉开的间距和缝隙遮蔽都会削弱反射。
      vec2 neighborLight(vec2 id, vec2 center, vec3 normal, vec2 slope, float cellSize) {
        const vec2 ring[6] = vec2[6](vec2(-1, 0), vec2(1, 0), vec2(-1, -1),
          vec2(0, -1), vec2(-1, 1), vec2(0, 1));
        float odd = mod(id.y, 2.0);
        vec2 incoming = vec2(0.0);
        for (int i = 0; i < 6; i++) {
          vec2 offset = ring[i];
          vec2 other = id + offset + vec2(odd * abs(offset.y), 0.0);
          vec2 point = latticeToWorld(beadCenter(other) * cellSize);
          vec2 delta = (point - center) / cellSize;
          float dy = dot(slope, delta);
          float d2 = dot(delta, delta) + dy * dy;
          vec3 ray = vec3(delta.x, dy, delta.y) * inversesqrt(max(d2, 0.001));
          float side = max(0.0, dot(normal, ray) + 0.12);
          float e = evalOutskirtsEnergy(point);
          float seed = scvOutHash12(other + vec2(37.1, 91.7));
          float source = evalBeadActivation(e, seed);
          float core = beadCore(source, seed, e);
          // 近邻直接反光外，以连续能量包络近似外围数排的弱散射。
          float scatter = 0.24 * smoothstep(0.24, 0.80, e);
          incoming += vec2(source + scatter, core) * (0.026 + side * side) / (0.42 + d2);
        }
        return incoming;
      }

      // 在交错的两行中选取最上层的球冠。
      vec3 evalObsidianBeadLayer2x2(vec2 latticeXZ, float cellSize, vec3 surfN, float distFade) {
        vec2 uv = latticeXZ / cellSize;
        float aaWidth = max(0.04, max(length(dFdx(uv)), length(dFdy(uv))));
        vec2 bestId = vec2(0.0);
        vec2 bestCenter = vec2(0.0);
        float iy0 = floor(uv.y / rowH);

        float bestTop = -1e5;
        vec3 bestLocal = vec3(0.0, 0.0, 1.0);
        float bestEdgeMask = 0.0;
        float bestRand = 0.5;
        float secondTop = -1e5;

        for (int dy = 0; dy <= 1; dy++) {
          float iy = iy0 + float(dy);
          float odd = mod(abs(iy), 2.0);
          float ix0 = floor(uv.x - 0.5 * odd);
          for (int dx = 0; dx <= 1; dx++) {
            float ix = ix0 + float(dx);
            vec2 cid = vec2(ix, iy);
            vec2 r2 = scvOutHash22(cid);
            float r3 = scvOutHash12(cid + vec2(37.1, 91.7));

            vec2 centerUV = beadCenter(cid);
            float rad = mix(0.43, 0.56, r3);
            float baseZ = (r2.x - 0.5) * 0.16;

            vec2 dUV = uv - centerUV;
            float distSq = dot(dUV, dUV);
            float rSq = rad * rad;
            if (distSq < rSq * 1.06) {
              float zCap = sqrt(max(0.0, rSq - distSq));
              float topZ = baseZ + zCap;
              if (topZ > bestTop) {
                secondTop = bestTop;
                bestTop = topZ;
                bestLocal = vec3(dUV / rad, zCap / rad);
                bestRand = r3;
                bestId = cid;
                bestCenter = centerUV;
                float edgeDist = sqrt(rSq) - sqrt(distSq);
                bestEdgeMask = smoothstep(-aaWidth * 0.35, aaWidth, edgeDist);
              } else if (topZ > secondTop) {
                secondTop = topZ;
              }
            }
          }
        }

        if (bestTop < -1e4) {
          return vec3(0.0015, 0.0020, 0.0030) * distFade;
        }

        vec3 nBase = normalize(surfN);
        vec3 refAxis = abs(nBase.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
        vec3 rightAxis = normalize(cross(nBase, refAxis));
        vec3 fwdAxis = normalize(cross(rightAxis, nBase));
        vec3 beadN = normalize(rightAxis * bestLocal.x + fwdAxis * bestLocal.y + nBase * bestLocal.z);

        float gapCrevice = smoothstep(0.0, 0.32, bestLocal.z);
        float neighborPinch = smoothstep(0.0, 0.18, bestTop - max(secondTop, -0.5));
        float ao = mix(0.06, 1.0, gapCrevice * mix(0.44, 1.0, neighborPinch)) * bestEdgeMask;

        vec3 viewDir = normalize(uCamViewDir);
        vec3 keyLight = normalize(vec3(-0.55, 0.85, 0.35));
        vec3 rimLight = normalize(vec3(0.25, 0.42, -0.87));

        // 掠射天光沿山脊连成窄缘，背坡压暗。自发光与反射分开，暗面仍受邻珠照亮。
        float cap = clamp(bestLocal.z, 0.0, 1.0);
        float specKey = pow(max(0.0, dot(beadN, normalize(keyLight + viewDir))), 28.0);
        float specRim = pow(max(0.0, dot(beadN, normalize(rimLight + viewDir))), 16.0);
        float diffuse = max(0.0, dot(beadN, keyLight));
        float sky = smoothstep(-0.28, 0.54, dot(nBase, normalize(vec3(0.62, 0.18, -0.86))));
        float edge = 1.0 - smoothstep(0.36, 0.84, cap);
        float reflection = specKey * 0.24 + specRim * 0.34 + edge * 0.80 * max(0.0, dot(beadN, rimLight));
        vec3 glass = uAlbedo * (0.28 + diffuse * 0.84) + uSkyRim * reflection;
        glass *= (0.50 + 0.60 * bestRand) * mix(0.34, 1.39, sky * sky);
        glass *= mix(0.39, 1.0, vSkyVisibility);

        vec2 center = latticeToWorld(bestCenter * cellSize);
        float e = evalOutskirtsEnergy(center);
        float act = evalBeadActivation(e, bestRand);
        vec2 incoming = neighborLight(bestId, center, beadN, -surfN.xz, cellSize);
        float haze = smoothstep(0.34, 0.88, e) * (0.13 + 0.87 * cap * cap);
        vec3 spill = (uSssDeep * 0.47 + uGiColor * 0.085) * incoming.x + uSssDeep * haze * 0.08;
        spill += uSssShallow * (0.54 * incoming.y);
        vec3 tint = mix(uSssDeep, uSssShallow, cap * act * 0.23);
        vec3 glow = tint * act * (0.12 + 0.60 * cap * cap + 0.28 * diffuse);
        float core = beadCore(act, bestRand, e);
        glow += uEmissive * core * (0.09 + 1.2 * specKey + 0.52 * cap * cap);
        vec3 indirect = uGiColor * (0.024 * incoming.x + 0.075 * incoming.y + 0.009 * haze);
        return ((glass + spill + glow) * ao + indirect) * distFade;
      }

      void main() {
        float distFade = 1.0 - smoothstep(uSkirtWidth * 0.56, uSkirtWidth * 0.98, vDistOut);
        float bezelAo = mix(0.28, 1.0, smoothstep(8.0, 96.0, vDistOut));
        float logCell = log2(uCellSize);
        float cell0 = exp2(floor(logCell));
        float cell1 = cell0 * 2.0;
        float blendW = smoothstep(0.21, 0.64, fract(logCell));
        vec2 p = worldToLattice(vSkirtWorldPos.xz);
        vec3 colOut = evalObsidianBeadLayer2x2(p, blendW == 1.0 ? cell1 : cell0, vSurfNormal, distFade);
        if (blendW > 0.0 && blendW < 1.0) {
          vec3 col1 = evalObsidianBeadLayer2x2(p, cell1, vSurfNormal, distFade);
          colOut = mix(colOut, col1, blendW);
        }
        gl_FragColor = finalizeOutskirtsColor(colOut * bezelAo, distFade, uLinearOutput);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = -2;
  mesh.name = 'OutskirtsHolographicTerrain';
  return { mesh, geo, mat };
}

function buildFloatingBeadsMesh(THREE, { sharedUniforms }) {
  const quadVerts = new Float32Array([
    -1, -1, 0,  1, -1, 0, -1,  1, 0,
     1,  1, 0,
  ]);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(quadVerts, 3));
  geo.setIndex([0, 1, 2, 1, 3, 2]);

  const instanceCount = FLOATING_GRID_N * FLOATING_GRID_N;
  const cells = new Float32Array(instanceCount * 2);
  let ptr = 0;
  for (let iz = 0; iz < FLOATING_GRID_N; iz += 1) {
    for (let ix = 0; ix < FLOATING_GRID_N; ix += 1) {
      cells[ptr++] = ix;
      cells[ptr++] = iz;
    }
  }
  geo.setAttribute('aCellIndex', new THREE.InstancedBufferAttribute(cells, 2));
  geo.instanceCount = instanceCount;

  const mat = new THREE.ShaderMaterial({
    name: 'OutskirtsFloatingBeadsMat',
    uniforms: sharedUniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform vec2 uFocusXZ;
      uniform float uStepM;
      uniform float uLodFade;
      uniform float uRadiusBase;
      uniform float uSkirtWidth;

      attribute vec2 aCellIndex;
      ${FLOATING_GLSL}

      void main() {
        float N = ${FLOATING_GRID_N}.0;
        float ix = aCellIndex.x;
        float iz = aCellIndex.y;

        // 六角格轴坐标。步距翻倍后偶行偶列仍是同一世界点，其他点提前淡出。
        const float rowH = ${ROW_HEIGHT};
        float gz = floor(uFocusXZ.y / (uStepM * rowH)) + iz - N * 0.5;
        float gx = floor(uFocusXZ.x / uStepM - gz * 0.5) + ix - N * 0.5;
        float keep = 1.0 - uLodFade * max(mod(gx, 2.0), mod(gz, 2.0));
        vec2 anchor = vec2(gx + gz * 0.5, gz * rowH) * uStepM;
        vec2 seed = vec2(gx, gz) * uStepM;
        vec2 r2 = scvOutHash22(seed);
        float rRand = scvOutHash12(seed + vec2(37.1, 91.7));
        vec2 wxz = anchor + (r2 - 0.5) * uRadiusBase * 0.85;

        float distOut = scvOutDist(wxz);
        if (distOut < 12.0 + 1.95 * uRadiusBase || distOut > uSkirtWidth * 0.94 || keep < 0.01) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        // 正交视口先裁剪，给波峰、升起和漂移都留边，再对可见候选求能量。
        vec4 probe = projectionMatrix * (viewMatrix * vec4(wxz.x, uTableY + ridgeHeight * 0.5, wxz.y, 1.0));
        vec2 extent = vec2(projectionMatrix[0][0], projectionMatrix[1][1])
          * vec2(2.0 * uRadiusBase, ridgeHeight * 0.5 + 6.0 * uRadiusBase);
        if (any(greaterThan(abs(probe.xy), vec2(1.0) + extent))) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float eC = evalOutskirtsEnergy(wxz);
        float act = evalBeadActivation(eC, rRand);
        if (act < 0.06) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        vec2 slope;
        float baseY = sampleOutskirtsHeight(wxz, slope);
        float phase = uWindTime * uWaveSpeed + uPhaseOffset;
        float curlX = sin(phase * 1.4 + r2.x * 6.28318) * act * uRadiusBase * 0.42;
        float curlZ = cos(phase * 1.3 + r2.y * 6.28318) * act * uRadiusBase * 0.42;
        float liftY = act * (1.05 + 2.25 * r2.y + 0.45 * sin(phase * 1.7 + rRand * 6.28)) * uRadiusBase;

        vec3 worldCenter = vec3(wxz.x + curlX, baseY + liftY, wxz.y + curlZ);
        float rad = uRadiusBase * mix(0.54, 1.06, r2.x) * smoothstep(0.05, 0.32, act);

        vec4 viewCenter = viewMatrix * vec4(worldCenter, 1.0);
        vec3 cornerView = viewCenter.xyz + vec3(position.xy * rad * 1.12, 0.0);

        // 浮球朝向附近强光，沿坡面修正入射方向，光源位于球心下方。
        float stepM = max(uRadiusBase, 2.0);
        vec2 dx = vec2(stepM, 0.0);
        vec2 gi = vec2(evalOutskirtsEnergy(wxz + dx) - evalOutskirtsEnergy(wxz - dx),
                       evalOutskirtsEnergy(wxz + dx.yx) - evalOutskirtsEnergy(wxz - dx.yx));
        gi *= inversesqrt(max(dot(gi, gi), 1e-6));

        vQuad = position.xy * 1.12;
        vAct = act;
        vEnergy = eC;
        vDistFade = keep * (1.0 - smoothstep(uSkirtWidth * 0.56, uSkirtWidth * 0.94, distOut));
        vKeyView = normalize((viewMatrix * vec4(-0.55, 0.85, 0.35, 0.0)).xyz);
        vRimView = normalize((viewMatrix * vec4(0.25, 0.42, -0.87, 0.0)).xyz);
        vGiView = normalize((viewMatrix * vec4(gi.x, dot(gi, slope) - 0.72, gi.y, 0.0)).xyz);

        gl_Position = projectionMatrix * vec4(cornerView, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uLinearOutput;
      ${PALETTE_GLSL}
      ${FLOATING_GLSL}

      void main() {
        float r2 = dot(vQuad, vQuad);
        if (r2 > 1.0) discard;

        float qz = sqrt(max(0.0, 1.0 - r2));
        vec3 viewN = normalize(vec3(vQuad.x, vQuad.y, qz));
        vec3 viewDir = vec3(0.0, 0.0, 1.0);

        float specKey = pow(max(0.0, dot(viewN, normalize(vKeyView + viewDir))), 40.0) * 0.22;
        float specRim = pow(max(0.0, dot(viewN, normalize(vRimView + viewDir))), 22.0) * 0.16;
        float fresnel = pow(1.0 - max(0.0, qz), 3.0);
        float diffuse = max(0.0, dot(viewN, vKeyView)) * 0.65 + 0.16;
        float rimAo = smoothstep(0.0, 0.34, qz);
        vec3 darkBead = (uAlbedo * (0.40 + 1.35 * diffuse) + uSkyRim * (specKey + specRim + fresnel * 0.042)) * mix(0.24, 1.0, rimAo);

        float key = max(0.0, dot(viewN, vKeyView));
        float side = max(0.0, dot(viewN, vGiView));
        float core = smoothstep(0.62, 1.0, vAct);
        vec3 tint = mix(uSssDeep, uSssShallow, qz * (0.13 + 0.45 * vAct));
        vec3 beadCol = darkBead + tint * (0.08 + qz * qz * (0.22 + key * 0.65)) * vAct;
        beadCol += uGiColor * side * side * 0.35 * vEnergy;
        beadCol += uEmissive * (0.04 + 0.96 * core * smoothstep(0.85, 0.98, vEnergy)) * (specKey * 5.2 + 0.31 * qz * qz * qz);
        beadCol *= mix(0.25, 1.0, rimAo);

        float edgeAa = 1.0 - smoothstep(0.74, 1.0, r2);
        float alpha = edgeAa * vDistFade * smoothstep(0.06, 0.18, vAct);
        if (alpha <= 0.01) discard;
        gl_FragColor = finalizeOutskirtsColor(beadCol * vDistFade, alpha, uLinearOutput);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = -1;
  mesh.name = 'OutskirtsFloatingBeads';
  return { mesh, geo, mat };
}

/**
 * 构建 9km 作战区外围「方案 A · 黑曜石珠粒算力沙盘」（零顶层 `three` 导入，支持通过 `THREE` 参数装配）：
 * - 默认启用 `cobalt` 冷钴电算、3D 浮球与战区内自动 0 DC 休眠；
 * - 挂载 `group.userData.outskirtsController` 供主循环、`dev-panel-v1` 与调测句柄驱动。
 */
export function createObsidianOutskirtsSandtableGroup({
  THREE,
  bounds,
  skirtWidth = 5500.0,
  heightTex = null,
  sharedUniforms = null,
} = {}) {
  if (!THREE) throw new Error('createObsidianOutskirtsSandtableGroup 需要传入 THREE');
  const safeBounds = bounds || DEFAULT_BOUNDS;
  const minX = Number.isFinite(safeBounds.minX) ? safeBounds.minX : DEFAULT_BOUNDS.minX;
  const maxX = Number.isFinite(safeBounds.maxX) ? safeBounds.maxX : DEFAULT_BOUNDS.maxX;
  const minZ = Number.isFinite(safeBounds.minZ) ? safeBounds.minZ : DEFAULT_BOUNDS.minZ;
  const maxZ = Number.isFinite(safeBounds.maxZ) ? safeBounds.maxZ : DEFAULT_BOUNDS.maxZ;
  const minH = Number.isFinite(safeBounds.minH) ? safeBounds.minH : DEFAULT_BOUNDS.minH;
  const tableY = minH - 24.0;

  const animUniforms = sharedUniforms || {
    uWindTime: { value: 0.0 },
    uCameraCenter: { value: new THREE.Vector3(0, 0, 85) },
    uCameraSpan: { value: 140.0 },
  };

  const hasHeightTex = Boolean(heightTex && heightTex.texture);
  const ownedFallbackHeight = hasHeightTex ? null : createFallbackHeightTexture(THREE);
  const effHeightTex = hasHeightTex ? heightTex.texture : ownedFallbackHeight;
  const effHeightSize = hasHeightTex
    ? new THREE.Vector2(heightTex.width, heightTex.height)
    : new THREE.Vector2(2, 2);

  const cfg = { ...DEFAULT_OUTSKIRTS_CONFIG };
  const initPal = OUTSKIRTS_PALETTE_PRESETS[cfg.palette];

  const uniforms = {
    uMapBounds: { value: new THREE.Vector4(minX, minZ, maxX - minX, maxZ - minZ) },
    uTableY: { value: tableY },
    uSkirtWidth: { value: skirtWidth },
    uWindTime: animUniforms.uWindTime || { value: 0.0 },
    uWaveSpeed: { value: cfg.waveSpeed },
    uActiveRatio: { value: cfg.activeRatio },
    uPhaseOffset: { value: 0 },
    uCellSize: { value: 13.8 },
    uLodFade: { value: 0 },
    uLinearOutput: { value: 1.0 },
    uCamViewDir: { value: new THREE.Vector3(0, 0.74, 0.67) },
    uFocusXZ: { value: new THREE.Vector2(0, 85) },
    uStepM: { value: 32.0 },
    uRadiusBase: { value: 14.0 },
    uWake0: { value: new THREE.Vector4(0, 0, 0, 0) },
    uWake1: { value: new THREE.Vector4(0, 0, 0, 0) },
    uWake0Weight: { value: 1 },
    uAlbedo: { value: new THREE.Vector3(...initPal.albedo) },
    uSkyRim: { value: new THREE.Vector3(...initPal.skyRim) },
    uSssDeep: { value: new THREE.Vector3(...initPal.sssDeep) },
    uSssShallow: { value: new THREE.Vector3(...initPal.sssShallow) },
    uEmissive: { value: new THREE.Vector3(...initPal.emissive) },
    uGiColor: { value: new THREE.Vector3(...initPal.giColor) },
  };

  const bezel = buildCutawayBezelMesh(THREE, {
    bounds: { minX, maxX, minZ, maxZ, minH, maxH: safeBounds.maxH ?? DEFAULT_BOUNDS.maxH },
    minH,
    tableY,
    effHeightTex,
    effHeightSize,
    hasHeightTex,
    sharedUniforms: uniforms,
  });
  const sea = buildObsidianSeaMesh(THREE, {
    bounds: { minX, maxX, minZ, maxZ },
    skirtWidth,
    sharedUniforms: uniforms,
  });
  const floating = buildFloatingBeadsMesh(THREE, { sharedUniforms: uniforms });

  const group = new THREE.Group();
  group.name = 'MapOutskirtsTacticalSandtable';
  group.add(sea.mesh, bezel.mesh, floating.mesh);

  const viewDirTmp = new THREE.Vector3();
  const wakeVecs = [uniforms.uWake0.value, uniforms.uWake1.value];
  let wakeDemoActive = false;
  let wakeDemoStart = null;
  const demo = { x: 0, z: 0, dx: 0, dz: 0, distance: 0 };
  let autoSleeping = false;
  let linearOutput = true;

  function applyPalette(key) {
    const pal = OUTSKIRTS_PALETTE_PRESETS[key] || OUTSKIRTS_PALETTE_PRESETS.cobalt;
    cfg.palette = pal.key;
    uniforms.uAlbedo.value.set(...pal.albedo);
    uniforms.uSkyRim.value.set(...pal.skyRim);
    uniforms.uSssDeep.value.set(...pal.sssDeep);
    uniforms.uSssShallow.value.set(...pal.sssShallow);
    uniforms.uEmissive.value.set(...pal.emissive);
    uniforms.uGiColor.value.set(...pal.giColor);
  }

  function startDemo(cx, cz, halfW, groundHalfH, yaw) {
    // 在沙盘平面上采样视口四角和四边中点，优先选能看见较多外围的边。
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    let best = -Infinity;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const x = cx + i * halfW * c + j * groundHalfH * s;
        const z = cz - i * halfW * s + j * groundHalfH * c;
        const dx = Math.max(minX - x, x - maxX);
        const dz = Math.max(minZ - z, z - maxZ);
        const score = Math.max(dx, dz) * (i && j ? 0.85 : 1);
        if (score <= best) continue;
        best = score;
        demo.x = x;
        demo.z = z;
      }
    }
    if (best <= 12) return false;
    const length = Math.hypot(cx - demo.x, cz - demo.z) || 1;
    demo.dx = (cx - demo.x) / length;
    demo.dz = (cz - demo.z) / length;
    const reach = Math.max(0, minX - demo.x, demo.x - maxX, minZ - demo.z, demo.z - maxZ);
    demo.distance = Math.min(length, reach * 1.6 + 120);
    return true;
  }

  function syncWakes(nowSec, heroUnits, transportAirdrop) {
    let slot = 0;
    uniforms.uWake0Weight.value = 1;
    if (wakeDemoActive && wakeDemoStart !== null) {
      const travel = demo.distance * (nowSec - wakeDemoStart) / DEMO_DURATION;
      uniforms.uWake0Weight.value = Math.min(1, (DEMO_DURATION - (nowSec - wakeDemoStart)) / 1.5);
      wakeVecs[slot++].set(demo.x + demo.dx * travel, demo.z + demo.dz * travel, demo.dx, demo.dz);
    }

    const flights = transportAirdrop?._activeFlights;
    if (slot < 2 && Array.isArray(flights)) {
      for (let i = 0; i < flights.length && slot < 2; i += 1) {
        const fl = flights[i];
        const px = fl?.pos?.x;
        const pz = fl?.pos?.z;
        if (!fl || fl.disposed || !Number.isFinite(px) || !Number.isFinite(pz)) continue;
        if (px < minX + 450 || px > maxX - 450 || pz < minZ + 450 || pz > maxZ - 450) {
          const yaw = Number.isFinite(fl.yaw) ? fl.yaw : 0;
          wakeVecs[slot++].set(px, pz, Math.sin(yaw), Math.cos(yaw));
        }
      }
    }

    if (slot < 2 && Array.isArray(heroUnits)) {
      for (let i = 0; i < heroUnits.length && slot < 2; i += 1) {
        const u = heroUnits[i];
        if (!u || u.destroyed || u.alive === false || u.role !== 'fixed_wing') continue;
        const p = u.node?.position || u.position;
        const px = p?.x;
        const pz = p?.z;
        if (!Number.isFinite(px) || !Number.isFinite(pz)) continue;
        if (px < minX + 450 || px > maxX - 450 || pz < minZ + 450 || pz > maxZ - 450) {
          const yaw = Number.isFinite(u.yaw) ? u.yaw : (u.node?.rotation?.y || 0);
          wakeVecs[slot++].set(px, pz, Math.sin(yaw), Math.cos(yaw));
        }
      }
    }

    while (slot < 2) {
      wakeVecs[slot++].set(0, 0, 0, 0);
    }
  }

  function getActiveDrawCalls() {
    if (!group.visible) return 0;
    return 2 + (floating.mesh.visible ? 1 : 0);
  }

  const controller = {
    setLinearOutput(flag) {
      linearOutput = Boolean(flag);
      uniforms.uLinearOutput.value = linearOutput ? 1.0 : 0.0;
    },
    setConfig(patch = {}) {
      if (!patch || typeof patch !== 'object') return controller.getState();
      if (typeof patch.palette === 'string' && Object.hasOwn(OUTSKIRTS_PALETTE_PRESETS, patch.palette)) {
        applyPalette(patch.palette);
      }
      if (Number.isFinite(Number(patch.activeRatio))) {
        cfg.activeRatio = Math.max(0.04, Math.min(0.34, Number(patch.activeRatio)));
        uniforms.uActiveRatio.value = cfg.activeRatio;
      }
      if (Number.isFinite(Number(patch.waveSpeed))) {
        const speed = Math.max(0.1, Math.min(2.0, Number(patch.waveSpeed)));
        uniforms.uPhaseOffset.value += uniforms.uWindTime.value * (cfg.waveSpeed - speed);
        cfg.waveSpeed = speed;
        uniforms.uWaveSpeed.value = cfg.waveSpeed;
      }
      if (Number.isFinite(Number(patch.beadScale))) {
        cfg.beadScale = Math.max(0.65, Math.min(1.6, Number(patch.beadScale)));
      }
      if (patch.floatingBeads !== undefined) {
        cfg.floatingBeads = Boolean(patch.floatingBeads);
        floating.mesh.visible = cfg.floatingBeads;
      }
      if (patch.autoSleepInsideMap !== undefined) {
        cfg.autoSleepInsideMap = Boolean(patch.autoSleepInsideMap);
        if (!cfg.autoSleepInsideMap) {
          autoSleeping = false;
          group.visible = true;
        }
      }
      return controller.getState();
    },
    triggerWakeDemo() {
      wakeDemoActive = true;
      wakeDemoStart = null;
      return true;
    },
    getState() {
      return {
        scheme: cfg.floatingBeads ? 'A' : 'C',
        palette: cfg.palette,
        activeRatio: cfg.activeRatio,
        waveSpeed: cfg.waveSpeed,
        beadScale: cfg.beadScale,
        floatingBeads: cfg.floatingBeads,
        autoSleepInsideMap: cfg.autoSleepInsideMap,
        autoSleeping,
        visible: group.visible,
        activeDrawCalls: getActiveDrawCalls(),
        wakeDemoActive: wakeDemoActive && wakeDemoStart !== null,
        wakeDemoPending: wakeDemoActive && wakeDemoStart === null,
        linearOutput,
      };
    },
    updateFrame({
      camera = null,
      center = null,
      span = 140,
      internalHeight = 540,
      nowSec = 0,
      linearOutput: nextLinear = undefined,
      heroUnits = null,
      transportAirdrop = null,
    } = {}) {
      if (nextLinear !== undefined) controller.setLinearOutput(nextLinear);
      if (!sharedUniforms?.uWindTime && Number.isFinite(nowSec)) {
        uniforms.uWindTime.value = nowSec;
      }

      const cx = Number.isFinite(center?.x) ? center.x : 0;
      const cy = Number.isFinite(center?.y) ? center.y : 0;
      const cz = Number.isFinite(center?.z) ? center.z : 85;
      const halfW = camera && Number.isFinite(camera.right) && Number.isFinite(camera.left)
        ? Math.abs(camera.right - camera.left) * 0.5
        : Math.max(60, span * 0.5);
      const halfH = camera && Number.isFinite(camera.top) && Number.isFinite(camera.bottom)
        ? Math.abs(camera.top - camera.bottom) * 0.5
        : Math.max(35, span / (16 / 9) * 0.5);

      let yawRad;
      let tiltRad = DEFAULT_TILT_RAD;
      if (camera?.position) {
        viewDirTmp.set(camera.position.x - cx, camera.position.y - cy, camera.position.z - cz);
        if (viewDirTmp.lengthSq() > 1e-6) {
          viewDirTmp.normalize();
          uniforms.uCamViewDir.value.copy(viewDirTmp);
          yawRad = Math.atan2(viewDirTmp.x, viewDirTmp.z);
          tiltRad = Math.asin(Math.min(1, Math.abs(viewDirTmp.y)));
        }
      }
      const clock = Number.isFinite(nowSec) ? nowSec : uniforms.uWindTime.value;
      if (wakeDemoActive && wakeDemoStart !== null && (clock < wakeDemoStart || clock - wakeDemoStart >= DEMO_DURATION)) {
        wakeDemoActive = false;
      }
      const sinTilt = Math.max(0.25, Math.sin(tiltRad));
      const cotTilt = Math.cos(tiltRad) / sinTilt;
      const needVisible = !cfg.autoSleepInsideMap || isOutskirtsVisibleForFrustum({
        center: { x: cx, z: cz },
        halfW, halfH, yawRad, tiltRad,
        marginM: 16 + Math.max(Math.abs(cy - tableY), Math.abs(cy - (safeBounds.maxH ?? 120)),
          Math.abs(cy - tableY - RIDGE_HEIGHT_M)) * cotTilt,
        bounds: safeBounds,
      });
      autoSleeping = !needVisible;
      group.visible = needVisible;
      if (!needVisible) return 0;

      const worldPerPx = (halfH * 2.0) / Math.max(1, Number(internalHeight) || 540);
      const cell = Math.max(0.25, Math.min(240, worldPerPx * 9.2 * cfg.beadScale));
      uniforms.uCellSize.value = cell;
      const groundHalfH = halfH / sinTilt;
      const yaw = yawRad ?? 0;
      const offset = (tableY - cy) * cotTilt;
      const fx = cx + Math.sin(yaw) * offset;
      const fz = cz + Math.cos(yaw) * offset;
      if (wakeDemoActive && wakeDemoStart === null && startDemo(fx, fz, halfW, groundHalfH, yaw)) {
        wakeDemoStart = clock;
      }

      floating.mesh.visible = cfg.floatingBeads;
      if (cfg.floatingBeads) {
        // 用固定世界步距覆盖旋转后的视口。将候选窗口置于高度包络中线，保留升起与边缘格余量。
        const { extentX, extentZ } = groundExtents(halfW, groundHalfH, yawRad);
        const radius = cell * 0.45;
        const offsetY = RIDGE_HEIGHT_M * 0.5;
        const extra = (offsetY + radius * 5) * cotTilt;
        const cover = Math.max(extentX + Math.abs(Math.sin(yaw)) * extra,
          (extentZ + Math.abs(Math.cos(yaw)) * extra) / ROW_HEIGHT);
        const required = Math.max(cell, 2 * cover / (FLOATING_GRID_N - 6));
        const stepM = 2 ** Math.ceil(Math.log2(required));
        const blend = Math.max(0, (required / stepM - 0.76) / 0.24);
        uniforms.uLodFade.value = blend * blend * (3 - 2 * blend);
        uniforms.uFocusXZ.value.set(fx + Math.sin(yaw) * offsetY * cotTilt,
          fz + Math.cos(yaw) * offsetY * cotTilt);
        uniforms.uStepM.value = stepM;
        uniforms.uRadiusBase.value = radius;
      }

      syncWakes(clock, heroUnits, transportAirdrop);
      return getActiveDrawCalls();
    },
    dispose() {
      bezel.geo.dispose();
      bezel.mat.dispose();
      sea.geo.dispose();
      sea.mat.dispose();
      floating.geo.dispose();
      floating.mat.dispose();
      ownedFallbackHeight?.dispose();
    },
  };

  group.userData.outskirtsController = controller;
  group.userData.proceduralSkirtUniforms = uniforms;
  group.userData.proceduralBezelUniforms = bezel.mat.uniforms;
  return group;
}
