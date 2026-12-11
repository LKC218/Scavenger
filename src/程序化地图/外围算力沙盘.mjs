/**
 * 9km 作战区外围「方案 A · 黑曜石珠粒算力沙盘（实装优化版）」：
 *
 * 1. 纯规则与配置层（零 `three`/DOM 顶层依赖，支持 Node ESM 规则单测直导）：
 *    - `OUTSKIRTS_PALETTE_PRESETS`：冷钴电算（默认 `cobalt`）、烟炭双金（`gold`）、冷蓝金锋（`hybrid`）；
 *    - `DEFAULT_OUTSKIRTS_CONFIG`：默认参数基线；
 *    - `isOutskirtsVisibleForFrustum`：正交俯视视锥与 9km 战区边界快速裁剪判断（全图内自动 0 DC 休眠）。
 * 2. 运行时 3D 沙盘渲染组（`MapOutskirtsTacticalSandtable`，最多 3 DC，关闭投影 `castShadow = false`）：
 *    - Mesh 1 (`OutskirtsCutawayBezel`)：保留 16-bit RG 边沿高程无缝咬合 + 哑光深枪灰精工包框与三层深玄武岩剖面；
 *    - Mesh 2 (`OutskirtsHolographicTerrain`)：1 DC 视距自适应 `2×2` 六边形密排黑曜石珠粒底海 + 硬件导数零额外噪声伪邻域 GI + 2 槽飞机越界尾波；
 *    - Mesh 3 (`OutskirtsFloatingBeads`)：1 DC `InstancedBufferGeometry`（96×96 Toroidal 滑动网格，~90% 休眠顶点退化剔除，仅激活簇沿 Y 轴物理浮起，禁写深度彻底免疫 540p 深度描边黑圈）。
 */

export const OUTSKIRTS_PALETTE_PRESETS = Object.freeze({
  cobalt: Object.freeze({
    key: 'cobalt',
    label: '冷钴电算',
    albedo: Object.freeze([0.006, 0.008, 0.013]),
    skyRim: Object.freeze([0.16, 0.21, 0.32]),
    sssDeep: Object.freeze([0.015, 0.12, 0.92]),
    sssShallow: Object.freeze([0.06, 0.48, 1.35]),
    emissive: Object.freeze([0.42, 0.98, 1.95]),
    giColor: Object.freeze([0.06, 0.36, 1.05]),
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

/**
 * 判断给定正交视锥是否可能露出 9km 作战区外围；完全落在战区内部时返回 `false` 以便整组休眠（0 DC）。
 */
export function isOutskirtsVisibleForFrustum({
  center,
  halfW,
  halfH,
  bounds = DEFAULT_BOUNDS,
  tiltRad = DEFAULT_TILT_RAD,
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
  const maxHalfExtent = Math.hypot(Math.max(0, hw), Math.max(0, groundHalfH)) + pad;

  return (
    (cx - maxHalfExtent) < minX
    || (cx + maxHalfExtent) > maxX
    || (cz - maxHalfExtent) < minZ
    || (cz + maxHalfExtent) > maxZ
  );
}

const SHARED_OUTSKIRTS_GLSL = /* glsl */ `
  uniform vec4 uMapBounds;
  uniform float uTableY;
  uniform float uWindTime;
  uniform float uWaveSpeed;
  uniform float uActiveRatio;
  uniform vec4 uWake0;
  uniform vec4 uWake1;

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

  float scvOutHash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float scvOutNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = scvOutHash13(i);
    float n100 = scvOutHash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = scvOutHash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = scvOutHash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = scvOutHash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = scvOutHash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = scvOutHash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = scvOutHash13(i + vec3(1.0, 1.0, 1.0));
    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);
    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z) * 2.0 - 1.0;
  }

  float scvOutDist(vec2 xz) {
    vec2 maxB = uMapBounds.xy + uMapBounds.zw;
    vec2 ov = max(vec2(0.0), max(uMapBounds.xy - xz, xz - maxB));
    return length(ov);
  }

  float sampleOutskirtsHeight(vec2 xz) {
    float distOut = scvOutDist(xz);
    float riseMask = smoothstep(20.0, 380.0, distOut) * (1.0 - smoothstep(3200.0, 5000.0, distOut));
    float t = uWindTime * uWaveSpeed;
    vec2 p = xz * 0.00105;
    float w1 = scvOutNoise3(vec3(p * 1.15 + vec2(t * 0.045, -t * 0.028), t * 0.075));
    float w2 = scvOutNoise3(vec3(p * 2.35 - vec2(t * 0.06, t * 0.04), t * 0.11 + 5.3));
    float ridge = (0.56 + 0.44 * sin(xz.x * 0.00085 + cos(xz.y * 0.00095) * 0.9) * cos(xz.y * 0.00105)) * 28.0;
    float wave = (w1 * 0.72 + w2 * 0.28) * 32.0 + 18.0;
    return uTableY + riseMask * max(0.0, ridge * 0.55 + wave);
  }

  float evalWakeEnergy(vec2 xz, vec4 wakePosDir) {
    float dLenSq = dot(wakePosDir.zw, wakePosDir.zw);
    if (dLenSq < 0.25) return 0.0;
    vec2 dir = wakePosDir.zw * inversesqrt(dLenSq);
    vec2 rel = xz - wakePosDir.xy;
    float along = dot(rel, dir);
    float perp = abs(rel.x * dir.y - rel.y * dir.x);
    float trailMask = smoothstep(90.0, -40.0, along) * exp(max(-3600.0, along) * 0.00095);
    float widthMask = exp(-(perp * perp) / (155.0 * 155.0));
    return trailMask * widthMask * 0.92;
  }

  float evalOutskirtsEnergy(vec2 xz) {
    float t = uWindTime * uWaveSpeed * 0.22;
    vec2 p = xz * 0.00086;
    vec2 warp = vec2(
      scvOutNoise3(vec3(p * 1.22 + vec2(-1.4, 2.2), t * 0.62)),
      scvOutNoise3(vec3(p * 1.22 + vec2(4.7, -3.1), t * 0.62))
    );
    vec2 q = p + warp * 0.56;
    float n1 = scvOutNoise3(vec3(q * 1.12 + vec2(t * 0.55, -t * 0.35), t));
    float n2 = scvOutNoise3(vec3(q * 2.20 - vec2(t * 0.65, t * 0.42), t * 1.25 + 4.7));
    float raw = (n1 * 0.80 + n2 * 0.20) * 0.5 + 0.5;
    float field = pow(smoothstep(0.24, 0.86, raw), 1.35);

    float distOut = scvOutDist(xz);
    float zoneWeight = smoothstep(12.0, 80.0, distOut) * (1.0 - smoothstep(3200.0, 5000.0, distOut));
    field *= mix(0.74, 1.0, zoneWeight);

    float w0 = evalWakeEnergy(xz, uWake0);
    float w1 = evalWakeEnergy(xz, uWake1);
    field = max(field, max(w0, w1));
    return clamp(field, 0.0, 1.35);
  }

  float evalBeadActivation(float energy, float beadRand) {
    float thresh = mix(0.82, 0.47, clamp((uActiveRatio - 0.04) / 0.30, 0.0, 1.0));
    float e = energy + (beadRand - 0.5) * 0.19;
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
        float targetY = mix(edgeY, uTableY - 1.5, smoothstep(0.015, 1.0, aRimPart));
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
        float alongPos = abs(vBezelNorm.z) > 0.5 ? vBezelWorldPos.x : vBezelWorldPos.z;

        vec3 col;
        if (vRimPart < 0.015) {
          float innerEdge = 1.0 - smoothstep(0.0, 2.0, dOut);
          float bevelRim = smoothstep(0.0, 2.6, dOut) * (1.0 - smoothstep(8.2, 11.5, dOut));
          float subtleTick = smoothstep(1.8, 0.35, abs(mod(alongPos + 500.0, 1000.0) - 500.0)) * 0.09;
          col = vec3(0.014, 0.018, 0.024) * (0.76 + 0.44 * ndl)
            + vec3(0.032, 0.040, 0.054) * bevelRim
            + vec3(0.064, 0.080, 0.106) * innerEdge * 0.42
            + vec3(0.11, 0.15, 0.20) * subtleTick;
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
  const segPerSide = 128;
  const perimeterCount = segPerSide * 4;
  const ringDists = [10.0, 32.0, 78.0, 165.0, 310.0, 540.0, 880.0, 1360.0, 2000.0, 2820.0, 3860.0, skirtWidth];
  const ringCount = ringDists.length;
  const positions = new Float32Array(ringCount * perimeterCount * 3);
  const indices = [];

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
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);

  const mat = new THREE.ShaderMaterial({
    name: 'OutskirtsObsidianSeaMat',
    uniforms: sharedUniforms,
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vSkirtWorldPos;
      varying vec3 vSurfNormal;
      varying float vDistOut;

      ${SHARED_OUTSKIRTS_GLSL}

      void main() {
        vec2 xz = position.xz;
        float y = sampleOutskirtsHeight(xz);
        float hL = sampleOutskirtsHeight(xz + vec2(-18.0, 0.0));
        float hR = sampleOutskirtsHeight(xz + vec2(18.0, 0.0));
        float hD = sampleOutskirtsHeight(xz + vec2(0.0, -18.0));
        float hU = sampleOutskirtsHeight(xz + vec2(0.0, 18.0));
        vSurfNormal = normalize(vec3(hL - hR, 36.0, hD - hU));
        vec4 wp = modelMatrix * vec4(xz.x, y, xz.y, 1.0);
        vSkirtWorldPos = wp.xyz;
        vDistOut = scvOutDist(xz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uSkirtWidth;
      uniform float uBeadScale;
      uniform float uWorldPerPx;
      uniform float uLinearOutput;
      uniform vec3 uCamViewDir;
      uniform vec3 uAlbedo;
      uniform vec3 uSkyRim;
      uniform vec3 uSssDeep;
      uniform vec3 uSssShallow;
      uniform vec3 uEmissive;
      uniform vec3 uGiColor;

      varying vec3 vSkirtWorldPos;
      varying vec3 vSurfNormal;
      varying float vDistOut;

      ${SHARED_OUTSKIRTS_GLSL}

      // 数学无裁切 2×2 最近 4 格交错六边形密排黑曜石微球求解
      vec3 evalObsidianBeadLayer2x2(
        vec2 worldXZ,
        float cellSize,
        vec3 surfN,
        vec2 giDir,
        float energySmooth,
        float distFade
      ) {
        vec2 uv = worldXZ / cellSize;
        const float rowH = 0.8660254;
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

            vec2 centerUV = vec2(ix + odd * 0.5, iy * rowH) + (r2 - 0.5) * 0.32;
            float rad = mix(0.45, 0.54, r3);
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
                float edgeDist = sqrt(rSq) - sqrt(distSq);
                float aaWidth = max(0.04, fwidth(length(uv)) * 1.15);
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

        float specKey = pow(max(0.0, dot(beadN, normalize(keyLight + viewDir))), 38.0) * 0.28;
        float specRim = pow(max(0.0, dot(beadN, normalize(rimLight + viewDir))), 22.0) * 0.20;
        float fresnel = pow(1.0 - max(0.0, dot(beadN, viewDir)), 3.0);
        float hillShade = 0.52 + 0.78 * max(0.0, dot(nBase, keyLight));
        float diffuse = max(0.0, dot(beadN, keyLight)) * 0.58 + 0.20 * max(0.0, beadN.y);
        vec3 darkBead = (uAlbedo * (0.40 + 1.35 * diffuse) + uSkyRim * (specKey + specRim + fresnel * 0.036)) * hillShade * ao;

        float act = evalBeadActivation(energySmooth, bestRand);
        float sssZone = smoothstep(0.04, 0.58, act);
        float coreZone = smoothstep(0.54, 0.96, act);
        float domeDepth = pow(max(0.0, bestLocal.z), 0.75);
        vec3 sssCol = mix(uSssDeep, uSssShallow, smoothstep(0.18, 0.88, domeDepth) * (0.45 + 0.55 * act));
        vec3 activeGlow = sssCol * (sssZone * 1.15) + uEmissive * (coreZone * 0.95 * (0.66 + 0.34 * domeDepth));
        vec3 activeBead = darkBead * (1.0 - 0.68 * sssZone) + activeGlow * mix(0.26, 1.0, gapCrevice) * bestEdgeMask;

        float giMask = smoothstep(0.54, 0.82, energySmooth) * (1.0 - coreZone * 0.85);
        vec3 giLightDir = normalize(vec3(giDir.x, 0.36, giDir.y));
        float giNdotL = max(0.0, dot(beadN, giLightDir));
        float giSpec = pow(max(0.0, dot(beadN, normalize(giLightDir + viewDir))), 18.0);
        vec3 giBounce = (uSssDeep * 0.64 + uGiColor * 0.48) * (giNdotL * 0.46 + giSpec * 0.68) * giMask * ao * 0.85;

        return (activeBead + giBounce) * distFade;
      }

      void main() {
        float distFade = 1.0 - smoothstep(uSkirtWidth * 0.56, uSkirtWidth * 0.98, vDistOut);
        float bezelAo = mix(0.28, 1.0, smoothstep(8.0, 96.0, vDistOut));

        float desiredCell = clamp(uWorldPerPx * 7.2 * uBeadScale, 4.5, 240.0);
        float logCell = log2(desiredCell);
        float octFloor = floor(logCell);
        float octFrac = logCell - octFloor;
        float cell0 = pow(2.0, octFloor);
        float cell1 = cell0 * 2.0;

        // 仅 1 次脉冲场采样 + WebGL2 硬件屏幕导数雅可比逆矩阵反解世界空间 GI 梯度（省掉 80% 噪声算力）
        float eC = evalOutskirtsEnergy(vSkirtWorldPos.xz);
        vec2 pX = dFdx(vSkirtWorldPos.xz);
        vec2 pY = dFdy(vSkirtWorldPos.xz);
        float deX = dFdx(eC);
        float deY = dFdy(eC);
        float det = pX.x * pY.y - pX.y * pY.x;
        vec2 giDir = abs(det) > 1e-6
          ? vec2(pY.y * deX - pX.y * deY, -pY.x * deX + pX.x * deY) / det
          : vec2(0.0, 1.0);
        float giLenSq = dot(giDir, giDir);
        giDir = giLenSq > 1e-10 ? giDir * inversesqrt(giLenSq) : vec2(0.0, 1.0);

        float blendW = smoothstep(0.22, 0.78, octFrac);
        vec3 col0 = evalObsidianBeadLayer2x2(vSkirtWorldPos.xz, cell0, vSurfNormal, giDir, eC, distFade);
        vec3 colOut = col0;
        if (blendW > 0.01) {
          vec3 col1 = evalObsidianBeadLayer2x2(vSkirtWorldPos.xz, cell1, vSurfNormal, giDir, eC, distFade);
          colOut = mix(col0, col1, blendW);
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
     1, -1, 0,  1,  1, 0, -1,  1, 0,
  ]);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(quadVerts, 3));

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
      uniform float uRadiusBase;
      uniform float uSkirtWidth;

      attribute vec2 aCellIndex;

      varying vec2 vQuad;
      varying float vAct;
      varying float vEnergy;
      varying float vDistFade;
      varying vec3 vKeyView;
      varying vec3 vRimView;
      varying vec3 vGiView;

      ${SHARED_OUTSKIRTS_GLSL}

      void main() {
        float N = ${FLOATING_GRID_N}.0;
        float ix = aCellIndex.x;
        float iz = aCellIndex.y;

        float originX = floor(uFocusXZ.x / uStepM) - N * 0.5;
        float originZ = floor(uFocusXZ.y / uStepM) - N * 0.5;
        float gx = ix + ceil((originX - ix) / N) * N;
        float gz = iz + ceil((originZ - iz) / N) * N;

        float odd = mod(abs(gz), 2.0);
        vec2 r2 = scvOutHash22(vec2(gx, gz));
        float rRand = scvOutHash12(vec2(gx, gz) + vec2(37.1, 91.7));

        vec2 wxz = vec2(
          (gx + odd * 0.5 + (r2.x - 0.5) * 0.42) * uStepM,
          (gz * 0.8660254 + (r2.y - 0.5) * 0.42) * uStepM
        );

        float distOut = scvOutDist(wxz);
        if (distOut < 14.0 || distOut > uSkirtWidth * 0.94) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        float eC = evalOutskirtsEnergy(wxz);
        float act = evalBeadActivation(eC, rRand);
        if (act < 0.06) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        float baseY = sampleOutskirtsHeight(wxz);
        float curlX = sin(uWindTime * uWaveSpeed * 1.4 + r2.x * 6.28318) * act * uStepM * 0.24;
        float curlZ = cos(uWindTime * uWaveSpeed * 1.3 + r2.y * 6.28318) * act * uStepM * 0.24;
        float liftY = act * max(14.0, uRadiusBase * 2.1) + (rRand - 0.5) * uRadiusBase * 0.30;

        vec3 worldCenter = vec3(wxz.x + curlX, baseY + liftY, wxz.y + curlZ);
        float rad = uRadiusBase * mix(0.84, 1.14, rRand) * smoothstep(0.05, 0.28, act) * mix(0.92, 1.15, act);

        vec4 viewCenter = viewMatrix * vec4(worldCenter, 1.0);
        vec3 cornerView = viewCenter.xyz + vec3(position.xy * rad * 1.12, 0.0);

        float gStep = max(55.0, uStepM * 2.2);
        float eX1 = evalOutskirtsEnergy(wxz + vec2(gStep, 0.0));
        float eZ1 = evalOutskirtsEnergy(wxz + vec2(0.0, gStep));
        vec2 gi = vec2(eX1 - eC, eZ1 - eC);
        float giLenSq = dot(gi, gi);
        gi = giLenSq > 1e-10 ? gi * inversesqrt(giLenSq) : vec2(0.0, 1.0);

        vQuad = position.xy * 1.12;
        vAct = act;
        vEnergy = eC;
        vDistFade = 1.0 - smoothstep(uSkirtWidth * 0.56, uSkirtWidth * 0.94, distOut);
        vKeyView = normalize((viewMatrix * vec4(-0.55, 0.85, 0.35, 0.0)).xyz);
        vRimView = normalize((viewMatrix * vec4(0.25, 0.42, -0.87, 0.0)).xyz);
        vGiView = normalize((viewMatrix * vec4(gi.x, 0.36, gi.y, 0.0)).xyz);

        gl_Position = projectionMatrix * vec4(cornerView, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uLinearOutput;
      uniform vec3 uAlbedo;
      uniform vec3 uSkyRim;
      uniform vec3 uSssDeep;
      uniform vec3 uSssShallow;
      uniform vec3 uEmissive;
      uniform vec3 uGiColor;

      varying vec2 vQuad;
      varying float vAct;
      varying float vEnergy;
      varying float vDistFade;
      varying vec3 vKeyView;
      varying vec3 vRimView;
      varying vec3 vGiView;

      ${SHARED_OUTSKIRTS_GLSL}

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

        float sssZone = smoothstep(0.04, 0.58, vAct);
        float coreZone = smoothstep(0.54, 0.96, vAct);
        float dome = pow(qz, 0.72);
        vec3 sssCol = mix(uSssDeep, uSssShallow, smoothstep(0.15, 0.85, dome) * (0.42 + 0.58 * vAct));
        vec3 glow = sssCol * (sssZone * 1.25) + uEmissive * (coreZone * 1.10 * (0.64 + 0.36 * dome));
        vec3 beadCol = darkBead * (1.0 - 0.74 * sssZone) + glow;

        float giMask = smoothstep(0.54, 0.82, vEnergy) * (1.0 - coreZone * 0.85);
        float giNdotL = max(0.0, dot(viewN, vGiView));
        float giSpec = pow(max(0.0, dot(viewN, normalize(vGiView + viewDir))), 18.0);
        beadCol += (uSssDeep * 0.64 + uGiColor * 0.48) * (giNdotL * 0.48 + giSpec * 0.68) * giMask * mix(0.32, 1.0, rimAo) * 0.90;

        float edgeAa = smoothstep(1.0, 0.74, r2);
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
    uBeadScale: { value: cfg.beadScale },
    uWorldPerPx: { value: 1.5 },
    uLinearOutput: { value: 1.0 },
    uCamViewDir: { value: new THREE.Vector3(0, 0.74, 0.67) },
    uFocusXZ: { value: new THREE.Vector2(0, 85) },
    uStepM: { value: 32.0 },
    uRadiusBase: { value: 14.0 },
    uWake0: { value: new THREE.Vector4(0, 0, 0, 0) },
    uWake1: { value: new THREE.Vector4(0, 0, 0, 0) },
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
  let wakeDemoAge = 0;
  let lastWakeSec = -1;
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

  function syncWakes(nowSec, heroUnits, transportAirdrop) {
    let slot = 0;
    const dt = lastWakeSec >= 0 ? Math.max(0, Math.min(0.1, nowSec - lastWakeSec)) : 0;
    lastWakeSec = nowSec;

    if (wakeDemoActive) {
      wakeDemoAge += dt;
      const dirX = 0.92388;
      const dirZ = 0.38268;
      const travel = wakeDemoAge * 960.0;
      wakeVecs[slot++].set(-6150 + dirX * travel, -950 + dirZ * travel, dirX, dirZ);
      if (wakeDemoAge > 7.8) wakeDemoActive = false;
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
      if (typeof patch.palette === 'string' && OUTSKIRTS_PALETTE_PRESETS[patch.palette]) {
        applyPalette(patch.palette);
      }
      if (Number.isFinite(Number(patch.activeRatio))) {
        cfg.activeRatio = Math.max(0.04, Math.min(0.34, Number(patch.activeRatio)));
        uniforms.uActiveRatio.value = cfg.activeRatio;
      }
      if (Number.isFinite(Number(patch.waveSpeed))) {
        cfg.waveSpeed = Math.max(0.1, Math.min(2.0, Number(patch.waveSpeed)));
        uniforms.uWaveSpeed.value = cfg.waveSpeed;
      }
      if (Number.isFinite(Number(patch.beadScale))) {
        cfg.beadScale = Math.max(0.65, Math.min(1.6, Number(patch.beadScale)));
        uniforms.uBeadScale.value = cfg.beadScale;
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
      wakeDemoAge = 0;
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
        wakeDemoActive,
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
      if (!sharedUniforms && Number.isFinite(nowSec)) {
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

      const needVisible = !cfg.autoSleepInsideMap || isOutskirtsVisibleForFrustum({
        center: { x: cx, z: cz },
        halfW,
        halfH,
        bounds: safeBounds,
      });
      autoSleeping = !needVisible;
      group.visible = needVisible;
      if (!needVisible) return 0;

      const worldPerPx = (halfH * 2.0) / Math.max(1, Number(internalHeight) || 540);
      uniforms.uWorldPerPx.value = worldPerPx;
      uniforms.uFocusXZ.value.set(cx, cz);

      if (camera?.position) {
        viewDirTmp.set(camera.position.x - cx, camera.position.y - cy, camera.position.z - cz);
        if (viewDirTmp.lengthSq() > 1e-6) {
          viewDirTmp.normalize();
          uniforms.uCamViewDir.value.copy(viewDirTmp);
        }
      }

      floating.mesh.visible = cfg.floatingBeads;
      if (cfg.floatingBeads) {
        const desiredCell = Math.max(4.5, Math.min(240.0, worldPerPx * 7.2 * cfg.beadScale));
        const basePow2 = Math.pow(2.0, Math.round(Math.log2(desiredCell)));
        const coverSpan = Math.max(halfW * 2.25, halfH * 3.1, span * 1.15);
        const stepM = Math.max(basePow2, coverSpan / FLOATING_GRID_N);
        uniforms.uStepM.value = stepM;
        uniforms.uRadiusBase.value = Math.min(stepM * 0.48, desiredCell * 0.58);
      }

      syncWakes(Number.isFinite(nowSec) ? nowSec : uniforms.uWindTime.value, heroUnits, transportAirdrop);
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
