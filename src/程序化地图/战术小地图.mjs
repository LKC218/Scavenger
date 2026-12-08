/**
 * Scavenger 9km 实战 1:1 战术小地图引擎：
 * - 支持 9KM ↔ 1KM 无级滚轮指哪放哪缩放（144Hz 指数阻尼平滑过渡）与顶栏/微控按钮；
 * - 1024×1024 离屏真实地形烘焙 + <=3600m 局部空间分桶原生 DPR 高清矢量建筑/路网 LOD 重绘；
 * - 真实世界坐标绑定三级动态 MGRS 网格（1500m / 500m / 250m）、动态军用比例尺条与同步旋转视野框；
 * - 与方案 B 底部卡片指挥台同型聚合纯规则。
 * 本模块无 Three.js 顶层依赖，纯函数部分可在 Node ESM 规则单测中直接导入校验。
 */

export const DEFAULT_MINIMAP_BOUNDS = Object.freeze({
  minX: -4425,
  maxX: 4575,
  minZ: -4150,
  maxZ: 4850,
});

export const MINIMAP_MIN_RANGE_M = 1000;
export const MINIMAP_MAX_RANGE_M = 9000;
export const MINIMAP_VECTOR_LOD_THRESHOLD_M = 3600;

export const MINIMAP_THEME_MODES = Object.freeze(['auto', 'military_glow', 'phosphor_radar']);

export const MINIMAP_THEMES = Object.freeze({
  military_glow: Object.freeze({
    id: 'military_glow',
    label: '军图微光',
    bg: '#0c1316',
    waterDeep: [13, 46, 82],
    waterShore: [104, 200, 255],
    contourMajorAdd: [30, 36, 30],
    contourMinorAdd: [12, 15, 12],
    glowAdd: [80, 66, 26],
    runwayRgb: [246, 222, 134],
    majorRoadRgb: [214, 218, 214],
    minorRoadMixRgb: [166, 176, 184],
    bldg9Fill: 'rgba(190, 194, 200, 0.44)',
    bldg9Stroke: 'rgba(14, 18, 24, 0.56)',
    bldg3Fill: 'rgba(202, 210, 220, 0.42)',
    bldg3Stroke: 'rgba(12, 16, 22, 0.72)',
    vecRoadFill: 'rgba(218, 224, 226, 0.88)',
    vecRunwayFill: 'rgba(246, 222, 134, 0.94)',
    vecBldgMajorFill: 'rgba(216, 224, 234, 0.38)',
    vecBldgMinorFill: 'rgba(184, 194, 206, 0.28)',
    vecBldgStroke: 'rgba(10, 14, 20, 0.86)',
    gridMajor: 'rgba(180, 220, 232, 0.18)',
    gridMinor: 'rgba(180, 220, 232, 0.08)',
    gridLabelMajor: 'rgba(222, 234, 242, 0.58)',
    gridLabelMinor: 'rgba(186, 208, 222, 0.36)',
    fogUnexploredRgb: [6, 10, 16],
    fogExploredRgb: [12, 20, 30],
    fogUnexploredAlpha: 0.82,
    fogExploredAlpha: 0.46,
    fogDotColor: 'rgba(164, 216, 228, 0.25)',
    scanlineExpandedColor: null,
    scanlineCompactColor: null,
    radarReticleColor: null,
    groundUnitFill: '#38e5c0',
    unitStroke: '#080b10',
    scaleBarBg: 'rgba(9, 12, 18, 0.80)',
    scaleBarStroke: 'rgba(214, 234, 242, 0.90)',
    scaleBarText: '#dbeaf0',
  }),
  phosphor_radar: Object.freeze({
    id: 'phosphor_radar',
    label: '暗绿雷达',
    bg: '#050a08',
    waterDeep: [4, 16, 13],
    waterShore: [56, 212, 126],
    contourMajorAdd: [8, 36, 18],
    contourMinorAdd: [3, 15, 8],
    glowAdd: [12, 62, 30],
    runwayRgb: [46, 148, 88],
    majorRoadRgb: [36, 122, 70],
    minorRoadMixRgb: [22, 72, 42],
    bldg9Fill: 'rgba(42, 178, 98, 0.16)',
    bldg9Stroke: 'rgba(64, 224, 128, 0.56)',
    bldg3Fill: 'rgba(38, 168, 92, 0.14)',
    bldg3Stroke: 'rgba(64, 224, 128, 0.58)',
    vecRoadFill: 'rgba(38, 142, 80, 0.72)',
    vecRunwayFill: 'rgba(44, 150, 88, 0.54)',
    vecBldgMajorFill: 'rgba(42, 188, 102, 0.16)',
    vecBldgMinorFill: 'rgba(32, 148, 80, 0.11)',
    vecBldgStroke: 'rgba(68, 226, 132, 0.60)',
    gridMajor: 'rgba(54, 214, 120, 0.15)',
    gridMinor: 'rgba(54, 214, 120, 0.06)',
    gridLabelMajor: 'rgba(116, 232, 162, 0.62)',
    gridLabelMinor: 'rgba(72, 186, 118, 0.36)',
    fogUnexploredRgb: [3, 7, 5],
    fogExploredRgb: [7, 15, 11],
    fogUnexploredAlpha: 0.82,
    fogExploredAlpha: 0.45,
    fogDotColor: 'rgba(56, 220, 124, 0.24)',
    scanlineExpandedColor: 'rgba(60, 228, 128, 0.055)',
    scanlineCompactColor: 'rgba(60, 228, 128, 0.025)',
    radarReticleColor: 'rgba(68, 226, 132, 0.11)',
    groundUnitFill: '#9bf5e0',
    unitStroke: '#040806',
    scaleBarBg: 'rgba(4, 10, 7, 0.84)',
    scaleBarStroke: 'rgba(82, 224, 140, 0.84)',
    scaleBarText: '#8ef0b6',
  }),
});

export function normalizeMinimapThemeMode(mode) {
  if (mode === 'amber_cic') return 'phosphor_radar';
  return MINIMAP_THEME_MODES.includes(mode) ? mode : 'auto';
}

export function resolveActiveMinimapTheme(themeMode = 'auto', expanded = false) {
  const normalized = normalizeMinimapThemeMode(themeMode);
  if (normalized === 'military_glow' || normalized === 'phosphor_radar') return normalized;
  return expanded ? 'phosphor_radar' : 'military_glow';
}

const TILT_SIN = Math.sin((48 * Math.PI) / 180);

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

/**
 * 9KM 宏观 vs 3KM 局部放大建筑分级筛选纯规则（消除 9KM 3.7 万细白点雪花噪点）。
 */
export function classifyBuildingRadarTier(rawW, rawD, rawH) {
  const maxSpan = Math.max(Number(rawW) || 0, Number(rawD) || 0);
  const h = Number(rawH) || 0;
  const tier3km = maxSpan >= 5.0 && h >= 2.2;
  const tier9km = maxSpan >= 14.0 && h >= 3.8;
  return { tier9km, tier3km };
}

/**
 * 军图地貌分色提纯纯规则：
 * - 林地/草地：沉稳军图深青绿（高可辨森林与绿地分层）
 * - 停机坪/水泥硬化地：清晰中灰
 * - 农田/裸土/沙地：低饱和暗橄榄褐
 */
export function stylizeTacticalTerrainRgb(r0, g0, b0) {
  const luma = r0 * 0.299 + g0 * 0.587 + b0 * 0.114;
  const maxC = Math.max(r0, g0, b0);
  const minC = Math.min(r0, g0, b0);
  const chroma = maxC - minC;

  // 1) 停机坪 / 水泥硬化带（低彩度、偏亮中性灰）
  if (chroma <= 18 && luma >= 116) {
    const base = clamp(Math.round(luma * 0.56 + 18), 72, 134);
    return [base - 3, base + 1, base + 7];
  }

  // 2) 林地 / 绿地 / 植被（绿色主导）
  if (g0 >= r0 + 4 && g0 >= b0 + 2) {
    const greenStrength = clamp((g0 - Math.max(r0, b0)) / 58, 0, 1);
    const shade = clamp((luma - 28) / 170, 0, 1);
    const r = Math.round(22 + shade * 24 - greenStrength * 6);
    const g = Math.round(44 + shade * 42 + greenStrength * 14);
    const b = Math.round(37 + shade * 28 + greenStrength * 6);
    return [clamp(r, 14, 72), clamp(g, 34, 108), clamp(b, 28, 84)];
  }

  // 3) 农田 / 裸土 / 滩涂（偏暖黄褐低饱和军图暗橄榄褐）
  const warmShift = clamp((r0 - b0) / 72, 0, 1);
  const shade = clamp((luma - 22) / 185, 0, 1);
  const r = Math.round(38 + shade * 38 + warmShift * 12);
  const g = Math.round(42 + shade * 36 + warmShift * 4);
  const b = Math.round(33 + shade * 24 - warmShift * 4);
  return [clamp(r, 24, 96), clamp(g, 28, 92), clamp(b, 22, 72)];
}

/**
 * 方案 B+ 军图微光地貌纯规则：
 * 在保留林地/农田/硬化带直觉分色的基础上，压饱和约 16%、压暗约 13%，拉开与 #38e5c0 地面载具通道的对比度。
 */
export function stylizeMilitaryGlowTerrainRgb(r0, g0, b0) {
  const [br, bg, bb] = stylizeTacticalTerrainRgb(r0, g0, b0);
  const gray = br * 0.299 + bg * 0.587 + bb * 0.114;
  const desat = 0.16;
  const dr = br + (gray - br) * desat;
  const dg = bg + (gray - bg) * desat;
  const db = bb + (gray - bb) * desat;
  return [
    clamp(Math.round(dr * 0.86), 10, 118),
    clamp(Math.round(dg * 0.87), 14, 120),
    clamp(Math.round(db * 0.90), 12, 126),
  ];
}

/**
 * 暗 P31 长余辉磷光绿雷达地貌纯规则：
 * 极深冷黑绿底叠加约 10% 真实林地起伏暗纹，压低整体明度让视野黄框、选中金与 7 维载具通道高对比跳脱。
 */
export function stylizePhosphorRadarTerrainRgb(r0, g0, b0) {
  const luma = (r0 * 0.299 + g0 * 0.587 + b0 * 0.114) / 255;
  const isForest = g0 >= r0 + 4 && g0 >= b0 + 2;
  const baseG = isForest ? 17 : 10;
  return [
    clamp(Math.round(4 + (isForest ? 2 : 0) + luma * 4), 4, 18),
    clamp(Math.round(baseG + luma * 10), 9, 34),
    clamp(Math.round(8 + (isForest ? 3 : 0) + luma * 5), 7, 22),
  ];
}

/** 向下兼容别名 */
export const stylizeAmberCicTerrainRgb = stylizePhosphorRadarTerrainRgb;

/**
 * 一次性离屏 3×3 可分离盒状扩散柔光场（覆盖跑道、主干道与水域岸线），返回紧凑 Uint8Array(S*S)，运行期每帧 0ms。
 */
export function computeRoadGlowField(roadMask, waterMask = null, S = 512) {
  const size = Math.max(0, Number(S) | 0);
  const total = size * size;
  const out = new Uint8Array(total);
  if (size < 7 || !roadMask || roadMask.length < total) return out;

  const g0 = new Float32Array(total);
  const g1 = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const mv = roadMask[i];
    if (mv === 3) g0[i] = 1.0;
    else if (mv === 2) g0[i] = 0.62;
    else if (waterMask && waterMask[i] >= 220) g0[i] = 0.82;
  }

  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 3; x < size - 3; x++) {
      const idx = row + x;
      g1[idx] = (
        g0[idx - 3] * 0.4 +
        g0[idx - 2] * 0.7 +
        g0[idx - 1] +
        g0[idx] +
        g0[idx + 1] +
        g0[idx + 2] * 0.7 +
        g0[idx + 3] * 0.4
      ) / 5.2;
    }
  }

  const s2 = size * 2;
  const s3 = size * 3;
  for (let y = 3; y < size - 3; y++) {
    const row = y * size;
    for (let x = 3; x < size - 3; x++) {
      const idx = row + x;
      const v = (
        g1[idx - s3] * 0.4 +
        g1[idx - s2] * 0.7 +
        g1[idx - size] +
        g1[idx] +
        g1[idx + size] +
        g1[idx + s2] * 0.7 +
        g1[idx + s3] * 0.4
      ) / 5.2 * 1.45;
      if (v > 0.015) {
        out[idx] = v >= 1 ? 255 : Math.round(v * 255);
      }
    }
  }

  return out;
}

/**
 * 纯数学 4×4 列主序矩阵乘法：将道路 Mesh 顶点转换至世界 (wx, wz) 并映射为离屏像素三角形。
 * 无 Three.js 依赖，供浏览器烘焙与 Node 规则测试共用。
 */
export function extractRoadTriangles2D(posArray, indexArray, matrixElements, bounds = DEFAULT_MINIMAP_BOUNDS, canvasSize = 512) {
  if (!posArray || posArray.length < 9) return [];
  const m = matrixElements && matrixElements.length >= 16
    ? matrixElements
    : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const b = bounds || DEFAULT_MINIMAP_BOUNDS;
  const spanX = Math.max(1, (b.maxX ?? 4575) - (b.minX ?? -4425));
  const spanZ = Math.max(1, (b.maxZ ?? 4850) - (b.minZ ?? -4150));
  const mapSpan = Math.max(spanX, spanZ);
  const scalePx = canvasSize / mapSpan;

  const pad = 40;
  const minX = b.minX - pad;
  const maxX = b.maxX + pad;
  const minZ = b.minZ - pad;
  const maxZ = b.maxZ + pad;

  const tx = (vi) => {
    const o = vi * 3;
    const x = posArray[o];
    const y = posArray[o + 1];
    const z = posArray[o + 2];
    const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
    return [wx, wz];
  };

  const triCount = indexArray ? Math.floor(indexArray.length / 3) : Math.floor(posArray.length / 9);
  const out = [];
  for (let t = 0; t < triCount; t++) {
    const i0 = indexArray ? indexArray[t * 3] : t * 3;
    const i1 = indexArray ? indexArray[t * 3 + 1] : t * 3 + 1;
    const i2 = indexArray ? indexArray[t * 3 + 2] : t * 3 + 2;
    const [x0, z0] = tx(i0);
    const [x1, z1] = tx(i1);
    const [x2, z2] = tx(i2);
    // 跳过完全在 9km 边界之外的悬空道路三角形
    if (
      (x0 < minX && x1 < minX && x2 < minX) ||
      (x0 > maxX && x1 > maxX && x2 > maxX) ||
      (z0 < minZ && z1 < minZ && z2 < minZ) ||
      (z0 > maxZ && z1 > maxZ && z2 > maxZ)
    ) {
      continue;
    }
    out.push(
      (x0 - b.minX) * scalePx,
      (z0 - b.minZ) * scalePx,
      (x1 - b.minX) * scalePx,
      (z1 - b.minZ) * scalePx,
      (x2 - b.minX) * scalePx,
      (z2 - b.minZ) * scalePx,
    );
  }
  return out;
}

/**
 * 纯 TypedArray 高速光栅化道路/跑道三角形至 Uint8Array 掩码（避免 Skia Canvas2D 巨型路径 stroke 卡顿）。
 * 返回被点亮的掩码像素总数。
 */
export function rasterizeRoadTrianglesToMask(tris, mask, S, value = 2) {
  if (!tris || !tris.length || !mask || S <= 0) return 0;
  let lit = 0;

  const mark = (px, py) => {
    if (px < 0 || px >= S || py < 0 || py >= S) return;
    const idx = py * S + px;
    if (mask[idx] < value) {
      mask[idx] = value;
      lit += 1;
    }
  };

  const drawEdge = (ax, ay, bx, by) => {
    const dx = bx - ax;
    const dy = by - ay;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
    if (steps > S * 2) return;
    const inv = 1 / steps;
    for (let s = 0; s <= steps; s++) {
      mark(Math.round(ax + dx * s * inv), Math.round(ay + dy * s * inv));
    }
  };

  for (let i = 0; i < tris.length; i += 6) {
    const x0 = tris[i];
    const y0 = tris[i + 1];
    const x1 = tris[i + 2];
    const y1 = tris[i + 3];
    const x2 = tris[i + 4];
    const y2 = tris[i + 5];

    // 始终描 3 条边确保细长 6m 公路在 9km 全图下不断裂
    drawEdge(x0, y0, x1, y1);
    drawEdge(x1, y1, x2, y2);
    drawEdge(x2, y2, x0, y0);

    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(S - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(S - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (maxX - minX < 1 || maxY - minY < 1) continue;

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(area) < 0.25) continue;
    const sign = area > 0 ? 1 : -1;

    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      const row = py * S;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        const w0 = ((x1 - x0) * (cy - y0) - (y1 - y0) * (cx - x0)) * sign;
        if (w0 < -0.001) continue;
        const w1 = ((x2 - x1) * (cy - y1) - (y2 - y1) * (cx - x1)) * sign;
        if (w1 < -0.001) continue;
        const w2 = ((x0 - x2) * (cy - y2) - (y0 - y2) * (cx - x2)) * sign;
        if (w2 < -0.001) continue;
        const idx = row + px;
        if (mask[idx] < value) {
          mask[idx] = value;
          lit += 1;
        }
      }
    }
  }
  return lit;
}

/**
 * 计算 9KM 全域、3KM 或任意连续倍率（1000m ~ 9000m）下的 1:1 战术雷达视窗世界范围。
 */
export function computeMinimapViewport(zoomInput, centerX = 0, centerZ = 0, bounds = DEFAULT_MINIMAP_BOUNDS) {
  const b = bounds || DEFAULT_MINIMAP_BOUNDS;
  const spanX = Math.max(1, (b.maxX ?? 4575) - (b.minX ?? -4425));
  const spanZ = Math.max(1, (b.maxZ ?? 4850) - (b.minZ ?? -4150));
  const mapSpan = Math.max(spanX, spanZ);

  let reqRange;
  if (typeof zoomInput === 'number' && Number.isFinite(zoomInput)) {
    reqRange = clamp(zoomInput, Math.min(MINIMAP_MIN_RANGE_M, mapSpan), mapSpan);
  } else if (zoomInput === '3km') {
    reqRange = Math.min(3000, mapSpan);
  } else {
    reqRange = mapSpan;
  }

  const maxMinX = Math.max(b.minX, b.maxX - reqRange);
  const maxMinZ = Math.max(b.minZ, b.maxZ - reqRange);
  const cx = Number.isFinite(centerX) ? centerX : 0;
  const cz = Number.isFinite(centerZ) ? centerZ : 0;
  const minX = clamp(cx - reqRange * 0.5, b.minX, maxMinX);
  const minZ = clamp(cz - reqRange * 0.5, b.minZ, maxMinZ);

  const zoomMode = reqRange >= mapSpan - 50
    ? '9km'
    : Math.abs(reqRange - Math.min(3000, mapSpan)) <= 60
      ? '3km'
      : 'custom';

  return {
    zoomMode,
    viewRangeM: reqRange,
    minX,
    minZ,
    maxX: minX + reqRange,
    maxZ: minZ + reqRange,
    centerX: minX + reqRange * 0.5,
    centerZ: minZ + reqRange * 0.5,
    mapMinX: b.minX,
    mapMinZ: b.minZ,
    mapSpan,
  };
}

/**
 * 以画布内归一化落点 (anchorNormX, anchorNormY) 为锚点进行缩放，保证指哪放哪，不漂移鼠标下方世界点。
 */
export function computeAnchoredZoomViewport(
  curVp,
  nextRangeM,
  anchorNormX = 0.5,
  anchorNormY = 0.5,
  bounds = DEFAULT_MINIMAP_BOUNDS,
) {
  const b = bounds || DEFAULT_MINIMAP_BOUNDS;
  const spanX = Math.max(1, (b.maxX ?? 4575) - (b.minX ?? -4425));
  const spanZ = Math.max(1, (b.maxZ ?? 4850) - (b.minZ ?? -4150));
  const mapSpan = Math.max(spanX, spanZ);

  const vp = curVp || computeMinimapViewport(mapSpan, 0, 0, b);
  const nx = clamp(Number.isFinite(anchorNormX) ? anchorNormX : 0.5, 0, 1);
  const ny = clamp(Number.isFinite(anchorNormY) ? anchorNormY : 0.5, 0, 1);
  const curRange = Math.max(1, vp.viewRangeM || mapSpan);

  const worldX = vp.minX + nx * curRange;
  const worldZ = vp.minZ + ny * curRange;

  const clampedRange = clamp(
    Number.isFinite(nextRangeM) ? nextRangeM : curRange,
    Math.min(MINIMAP_MIN_RANGE_M, mapSpan),
    mapSpan,
  );
  const maxMinX = Math.max(b.minX, b.maxX - clampedRange);
  const maxMinZ = Math.max(b.minZ, b.maxZ - clampedRange);
  const newMinX = clamp(worldX - nx * clampedRange, b.minX, maxMinX);
  const newMinZ = clamp(worldZ - ny * clampedRange, b.minZ, maxMinZ);

  return computeMinimapViewport(
    clampedRange,
    newMinX + clampedRange * 0.5,
    newMinZ + clampedRange * 0.5,
    b,
  );
}

const SCALE_BAR_STEPS = [100, 200, 250, 500, 1000, 1500, 2000, 3000];

/**
 * 按当前视野跨度与画布像素宽挑选最整洁的军用比例尺刻度（如 2KM / 1KM / 500M / 200M）。
 */
export function computeMinimapScaleBar(viewRangeM, canvasWidthPx) {
  const range = Math.max(100, Number(viewRangeM) || 9000);
  const wPx = Math.max(60, Number(canvasWidthPx) || 248);
  const targetM = range * 0.26;

  let bestM = SCALE_BAR_STEPS[0];
  let bestDiff = Math.abs(bestM - targetM);
  for (let i = 1; i < SCALE_BAR_STEPS.length; i++) {
    const step = SCALE_BAR_STEPS[i];
    if (step > range * 0.52) break;
    const diff = Math.abs(step - targetM);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestM = step;
    }
  }

  const widthPx = Math.max(18, Math.round((bestM / range) * wPx));
  const label = bestM >= 1000
    ? (bestM % 1000 === 0 ? `${bestM / 1000}KM` : `${(bestM / 1000).toFixed(1)}KM`)
    : `${bestM}M`;

  return { meters: bestM, widthPx, label };
}

/**
 * 计算与真实世界坐标绑定的动态三级 MGRS 网格（9km->1500m / 3km->500m / 1km->250m）。
 */
export function computeDynamicMgrsGrid(vp) {
  const v = vp || computeMinimapViewport(9000, 0, 0);
  const range = Math.max(1, v.viewRangeM || 9000);
  const mapMinX = Number.isFinite(v.mapMinX) ? v.mapMinX : DEFAULT_MINIMAP_BOUNDS.minX;
  const mapMinZ = Number.isFinite(v.mapMinZ) ? v.mapMinZ : DEFAULT_MINIMAP_BOUNDS.minZ;
  const majorStep = 1500;
  const stepM = range > 4800 ? 1500 : (range > 2100 ? 500 : 250);
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];

  const xLines = [];
  const startKx = Math.ceil((v.minX - mapMinX - 1e-4) / stepM);
  const endKx = Math.floor((v.maxX - mapMinX + 1e-4) / stepM);
  for (let k = startKx; k <= endKx; k++) {
    const worldX = mapMinX + k * stepM;
    const norm = (worldX - v.minX) / range;
    const offsetM = Math.round(k * stepM);
    const isMajor = offsetM % majorStep === 0;
    const colIdx = Math.floor((offsetM + 1) / majorStep);
    const letter = letters[colIdx] || '';
    const subCol = Math.floor((offsetM - colIdx * majorStep + 1) / stepM);
    const label = isMajor
      ? (colIdx >= 0 && colIdx < letters.length ? `${letter}` : '')
      : (stepM <= 500 && letter ? `${letter}.${subCol}` : '');
    xLines.push({ world: worldX, norm, isMajor, colIdx, label });
  }

  const zLines = [];
  const startKz = Math.ceil((v.minZ - mapMinZ - 1e-4) / stepM);
  const endKz = Math.floor((v.maxZ - mapMinZ + 1e-4) / stepM);
  for (let k = startKz; k <= endKz; k++) {
    const worldZ = mapMinZ + k * stepM;
    const norm = (worldZ - v.minZ) / range;
    const offsetM = Math.round(k * stepM);
    const isMajor = offsetM % majorStep === 0;
    const rowIdx = Math.floor((offsetM + 1) / majorStep);
    const label = isMajor && rowIdx >= 0 && rowIdx < 6 ? String(rowIdx + 1) : '';
    zLines.push({ world: worldZ, norm, isMajor, rowIdx, label });
  }

  return { stepM, majorStep, xLines, zLines };
}

/**
 * 将世界坐标 (wx, wz) 映射至 1:1 雷达画布坐标 (x, y)。
 */
export function worldToMinimapPx(wx, wz, viewport, width, height) {
  const range = Math.max(1, viewport?.viewRangeM || 9000);
  return {
    x: ((wx - viewport.minX) / range) * width,
    y: ((wz - viewport.minZ) / range) * height,
  };
}

/**
 * 将雷达画布坐标 (px, py) 逆映射至世界坐标 (x, z)。
 */
export function minimapPxToWorld(px, py, viewport, width, height) {
  const nx = clamp(px / Math.max(1, width), 0, 1);
  const ny = clamp(py / Math.max(1, height), 0, 1);
  const range = Math.max(1, viewport?.viewRangeM || 9000);
  return {
    x: viewport.minX + nx * range,
    z: viewport.minZ + ny * range,
  };
}

/**
 * 方案 B 底部卡片指挥台通用筛选纯函数：支持全军 / 地面 / 旋翼 / 固定翼及 1~6 编组筛选。
 */
export function filterDeckUnits(units = [], { filterTab = 'all', controlGroups = null } = {}) {
  const tab = String(filterTab || 'all');
  let pool = Array.isArray(units) ? units.filter(u => !u?.evacuated) : [];
  if (tab === 'ground') {
    pool = pool.filter(u => u.role === 'ground');
  } else if (tab === 'heli') {
    pool = pool.filter(u => u.role === 'helicopter' || u.role === 'heli');
  } else if (tab === 'plane') {
    pool = pool.filter(u => u.role === 'fixed_wing' || u.role === 'plane');
  } else if (tab.startsWith('cg')) {
    const slotKey = tab.slice(2);
    let slotIds = [];
    if (controlGroups instanceof Map) {
      slotIds = controlGroups.get(slotKey) || controlGroups.get(Number(slotKey)) || [];
    } else if (controlGroups && typeof controlGroups === 'object') {
      slotIds = controlGroups[slotKey] || controlGroups[Number(slotKey)] || [];
    }
    const idSet = new Set(slotIds);
    pool = pool.filter(u => idSet.has(u.id));
  }
  return pool;
}

/**
 * 方案 B 底部紧凑卡片指挥台：按 slug 聚合在场载具列表并支持兵种与 1~6 编组页签过滤。
 */
export function aggregateDeckUnitsBySlug(units = [], {
  filterTab = 'all',
  controlGroups = null,
  selectedIds = null,
} = {}) {
  const selSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  const pool = filterDeckUnits(units, { filterTab, controlGroups });

  const groups = new Map();
  for (const u of pool) {
    const key = String(u.slug || u.shortName || u.id);
    if (!groups.has(key)) {
      const explicitModel = String(u.modelCode || '').trim();
      const rawShort = String(u.shortName || u.name || key).trim();
      const baseTitle = explicitModel || rawShort.replace(/\s+#\d+$/, '').trim() || rawShort;
      groups.set(key, {
        key,
        slug: u.slug || key,
        name: baseTitle,
        iconKind: u.iconKind || 'mbt',
        channel: u.channel || (u.role === 'helicopter' ? 'heli' : u.role === 'fixed_wing' ? 'plane' : 'ground'),
        role: u.role || 'ground',
        units: [],
      });
    }
    groups.get(key).units.push(u);
  }

  const result = [];
  for (const g of groups.values()) {
    let hpSum = 0;
    let selCnt = 0;
    let movingCnt = 0;
    let altSum = 0;
    for (const u of g.units) {
      const maxHp = Number.isFinite(u.maxHp) && u.maxHp > 0 ? u.maxHp : 100;
      const curHp = Number.isFinite(u.hp) ? u.hp : maxHp;
      hpSum += Math.max(0, Math.min(100, (curHp / maxHp) * 100));
      if (selSet.has(u.id)) selCnt += 1;
      const remWp = Array.isArray(u.waypoints) ? Math.max(0, u.waypoints.length - (u.wpIndex || 0)) : 0;
      if (remWp > 0) movingCnt += 1;
      const py = u.node?.position?.y ?? u.y ?? 0;
      altSum += Number.isFinite(py) ? py : 0;
    }
    const count = g.units.length;
    result.push({
      ...g,
      count,
      selectedCount: selCnt,
      anySelected: selCnt > 0,
      allSelected: count > 0 && selCnt === count,
      avgHp: Math.round(hpSum / Math.max(1, count)),
      altitudeM: Math.round(altSum / Math.max(1, count)),
      movingCount: movingCnt,
    });
  }
  return result;
}

function channelColorHex(channel) {
  if (channel === 'heli') return '#68c8ff';
  if (channel === 'plane') return '#b197fc';
  return '#38e5c0';
}

function createOffscreenCanvas(size) {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  return cv;
}

/**
 * 1:1 真实 9km 离屏烘焙 + 无级阻尼缩放 + R1 局部矢量高清 LOD + 144Hz 同步旋转雷达引擎。
 */
export class TacticalMinimapEngine {
  constructor({ bounds = DEFAULT_MINIMAP_BOUNDS, offscreenSize = 512, themeMode = 'auto', maxCachedThemes = 1 } = {}) {
    this.bounds = { ...DEFAULT_MINIMAP_BOUNDS, ...(bounds || {}) };
    this.offscreenSize = Math.max(256, Math.min(1536, offscreenSize));
    this.maxCachedThemes = Math.max(1, Number(maxCachedThemes) || 1);
    const spanX = Math.max(1, this.bounds.maxX - this.bounds.minX);
    const spanZ = Math.max(1, this.bounds.maxZ - this.bounds.minZ);
    this.mapSpan = Math.max(spanX, spanZ);

    this.zoomMode = '9km';
    this.targetRangeM = this.mapSpan;
    this.currentRangeM = this.mapSpan;
    this.targetCenterX = (this.bounds.minX + this.bounds.maxX) * 0.5;
    this.targetCenterZ = (this.bounds.minZ + this.bounds.maxZ) * 0.5;
    this.currentCenterX = this.targetCenterX;
    this.currentCenterZ = this.targetCenterZ;
    this.expanded = false;
    this.themeMode = normalizeMinimapThemeMode(themeMode);
    this.activeTheme = resolveActiveMinimapTheme(this.themeMode, this.expanded);

    this._manualAnchorActive = false;
    this._anchorCamX = null;
    this._anchorCamZ = null;
    this._lastRenderMs = 0;

    this.layers = {
      terrain: true,
      grid: true,
      routes: true,
      fog: true,
    };

    this.terrainCanvas = null;
    this.bakedCanvas9km = null;
    this.bakedCanvas3km = null;
    this.bakedCanvas = null; // 兼容指向当前主题 9KM 主缓存
    this.vectorCacheCanvas = null;
    this._fogCanvas = null;
    this._fogCtx = null;
    this._fogImgData = null;
    this._fogScreenCanvas = null;
    this._fogScreenCtx = null;
    this._lastFogGridVersion = -1;
    this._lastFogTheme = '';
    this._lastFogW = 0;
    this._lastFogH = 0;
    this._vectorCacheKey = '';
    this._baseGeneration = 0;
    this._buildingGeneration = 0;
    this._buildingVersion = 0;
    this._baseMasks = null;
    this._themeCache = new Map();
    this._patternCache = new Map();
    this._lastVectorBuildMs = 0;
    this._lastVectorBuildRange = 0;
    this._lastVectorRoadsDrawn = 0;
    this._lastVectorBuildingsDrawn = 0;

    this._bucketN = 16;
    this._buildingBuckets = [];
    this._dynamicBuildings = [];
    this._roadBucketN = 8;
    this._roadBuckets = [];
    this._roadStore = null;
    this._roadDrawStamp = 0;

    this.lastViewport = computeMinimapViewport(this.zoomMode, 0, 0, this.bounds);
    this._lastTextSyncMs = 0;
    this._hzAccFrames = 0;
    this._hzAccStartMs = 0;
    this._hordeClusterScratch = [];
    this._dropZonePings = [];

    this.stats = {
      baseReady: false,
      usedMacroTintImage: false,
      roadsBaked: false,
      roadMeshesBaked: 0,
      fogActive: false,
      fogDotsActive: false,
      fogGridVersion: 0,
      fogEmitterCount: 0,
      fogGhostCount: 0,
      extraAirEntitiesDrawn: 0,
      activeDropZonePings: 0,
      visibleHordeClusters: 0,
      roadTrianglesBaked: 0,
      roleRoadCellsBaked: 0,
      staticBuildings9kmCount: 0,
      staticBuildings3kmCount: 0,
      staticBuildingsDrawn: 0,
      dynamicBuildingsDrawn: 0,
      vectorLodActive: false,
      vectorBuildingsDrawn: 0,
      vectorRoadsDrawn: 0,
      themeMode: this.themeMode,
      activeTheme: this.activeTheme,
      recolorMs: 0,
      themeCacheHit: false,
      cachedThemes: 0,
      lastFrameRenderMs: 0,
      frameCount: 0,
      liveHz: 60,
    };
  }

  _getThemeSpec(themeId = this.activeTheme) {
    return MINIMAP_THEMES[themeId] || MINIMAP_THEMES.military_glow;
  }

  _syncCompatThemeCanvases(entry) {
    if (!entry) return;
    this.terrainCanvas = entry.terrainCanvas;
    this.bakedCanvas9km = entry.bakedCanvas9km;
    this.bakedCanvas3km = entry.bakedCanvas3km;
    this.bakedCanvas = entry.bakedCanvas9km;
  }

  _applyActiveThemeState() {
    const nextTheme = resolveActiveMinimapTheme(this.themeMode, this.expanded);
    const changed = nextTheme !== this.activeTheme;
    this.activeTheme = nextTheme;
    this.stats.themeMode = this.themeMode;
    this.stats.activeTheme = this.activeTheme;
    if (changed) {
      this._vectorCacheKey = '';
      this._lastVectorBuildMs = 0;
      this._lastFogGridVersion = -1;
    }
    if (this._baseMasks) {
      const entry = this._ensureThemeEntry(this.activeTheme);
      this._syncCompatThemeCanvases(entry);
    }
    return this.activeTheme;
  }

  _getPixelPattern(ctx, kind, color, stepPx, markPx = 1) {
    const k = `${kind}:${color}:${stepPx}:${markPx}`;
    let cv = this._patternCache.get(k);
    if (!cv) {
      cv = document.createElement('canvas');
      cv.width = stepPx;
      cv.height = stepPx;
      const pctx = cv.getContext('2d');
      if (pctx) {
        pctx.fillStyle = color;
        if (kind === 'scan') {
          pctx.fillRect(0, 0, stepPx, markPx);
        } else {
          pctx.fillRect(0, 0, markPx, markPx);
        }
      }
      this._patternCache.set(k, cv);
    }
    return ctx.createPattern(cv, 'repeat');
  }

  _renderTerrainCanvasFromMasks(masks, themeId, targetCanvas = null) {
    const S = masks.size;
    const cv = targetCanvas || createOffscreenCanvas(S);
    if (cv.width !== S) cv.width = S;
    if (cv.height !== S) cv.height = S;
    const ctx = cv.getContext('2d');
    const outImg = ctx.createImageData(S, S);
    const dst = outImg.data;
    const spec = this._getThemeSpec(themeId);
    const isRadar = spec.id === 'phosphor_radar';

    const {
      hasMacro,
      macroRgb,
      fallbackHeightNorm,
      waterMask,
      contourMask,
      roadMask,
      roadGlow,
      splatNoGrass,
    } = masks;

    const [wdR, wdG, wdB] = spec.waterDeep;
    const [wsR, wsG, wsB] = spec.waterShore;
    const [cmR, cmG, cmB] = spec.contourMajorAdd;
    const [cnR, cnG, cnB] = spec.contourMinorAdd;
    const [glR, glG, glB] = spec.glowAdd;
    const [rwR, rwG, rwB] = spec.runwayRgb;
    const [mrR, mrG, mrB] = spec.majorRoadRgb;
    const [nrR, nrG, nrB] = spec.minorRoadMixRgb;

    const total = S * S;
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      let r;
      let g;
      let b;

      if (hasMacro) {
        const mOff = i * 3;
        const r0 = macroRgb[mOff];
        const g0 = macroRgb[mOff + 1];
        const b0 = macroRgb[mOff + 2];
        if (isRadar) {
          [r, g, b] = stylizePhosphorRadarTerrainRgb(r0, g0, b0);
        } else {
          [r, g, b] = stylizeMilitaryGlowTerrainRgb(r0, g0, b0);
        }
      } else {
        const t = fallbackHeightNorm ? (fallbackHeightNorm[i] / 255) : 0.3;
        if (isRadar) {
          r = Math.round(5 + t * 5);
          g = Math.round(11 + t * 12);
          b = Math.round(8 + t * 6);
        } else {
          r = Math.round(20 + t * 22);
          g = Math.round(34 + t * 26);
          b = Math.round(30 + t * 18);
        }
      }

      const wv = waterMask[i];
      if (wv > 0) {
        if (wv >= 220) {
          r = wsR;
          g = wsG;
          b = wsB;
        } else {
          r = wdR;
          g = wdG;
          b = wdB;
        }
      } else {
        const cvFlag = contourMask[i];
        if (cvFlag === 2) {
          r = r + cmR > 255 ? 255 : r + cmR;
          g = g + cmG > 255 ? 255 : g + cmG;
          b = b + cmB > 255 ? 255 : b + cmB;
        } else if (cvFlag === 1) {
          r = r + cnR > 255 ? 255 : r + cnR;
          g = g + cnG > 255 ? 255 : g + cnG;
          b = b + cnB > 255 ? 255 : b + cnB;
        }
      }

      const gv = roadGlow[i];
      if (gv > 4) {
        const gf = gv / 255;
        r = Math.min(255, Math.round(r + gf * glR));
        g = Math.min(255, Math.round(g + gf * glG));
        b = Math.min(255, Math.round(b + gf * glB));
      }

      const mv = roadMask[i];
      if (mv === 3) {
        r = rwR;
        g = rwG;
        b = rwB;
      } else if (mv === 2) {
        r = mrR;
        g = mrG;
        b = mrB;
      } else if (mv === 1) {
        if (isRadar) {
          r = nrR;
          g = nrG;
          b = nrB;
        } else {
          r = Math.round(r * 0.52 + nrR * 0.48);
          g = Math.round(g * 0.52 + nrG * 0.48);
          b = Math.round(b * 0.52 + nrB * 0.48);
        }
      }

      dst[o] = r;
      dst[o + 1] = g;
      dst[o + 2] = b;
      dst[o + 3] = 255;
    }

    ctx.putImageData(outImg, 0, 0);

    if (splatNoGrass && splatNoGrass.length > 0) {
      ctx.fillStyle = isRadar ? 'rgba(42, 168, 92, 0.10)' : 'rgba(148, 158, 168, 0.15)';
      for (let i = 0; i < splatNoGrass.length; i += 4) {
        ctx.fillRect(splatNoGrass[i], splatNoGrass[i + 1], splatNoGrass[i + 2], splatNoGrass[i + 3]);
      }
    }

    return cv;
  }

  _bakeBuildingsIntoEntrySync(entry, themeId) {
    if (!entry || !entry.terrainCanvas) return;
    const S = this.offscreenSize;
    const spec = this._getThemeSpec(themeId);
    const ctx9 = entry.bakedCanvas9km.getContext('2d');
    const ctx3 = entry.bakedCanvas3km.getContext('2d');

    ctx9.clearRect(0, 0, S, S);
    ctx9.drawImage(entry.terrainCanvas, 0, 0);
    ctx3.clearRect(0, 0, S, S);
    ctx3.drawImage(entry.terrainCanvas, 0, 0);

    const b = this.bounds;
    const spanX = Math.max(1, b.maxX - b.minX);
    const spanZ = Math.max(1, b.maxZ - b.minZ);
    const scalePx = S / Math.max(spanX, spanZ);

    if (this._buildingBuckets.length > 0) {
      ctx9.fillStyle = spec.bldg9Fill;
      ctx9.strokeStyle = spec.bldg9Stroke;
      ctx9.lineWidth = spec.id === 'phosphor_radar' ? 0.8 : 0.65;

      ctx3.fillStyle = spec.bldg3Fill;
      ctx3.strokeStyle = spec.bldg3Stroke;
      ctx3.lineWidth = spec.id === 'phosphor_radar' ? 0.8 : 0.7;

      for (let bi = 0; bi < this._buildingBuckets.length; bi++) {
        const list = this._buildingBuckets[bi];
        for (let i = 0; i < list.length; i++) {
          const rec = list[i];
          const px = (rec.x - b.minX) * scalePx;
          const py = (rec.z - b.minZ) * scalePx;
          const pw = Math.max(1.5, rec.w * scalePx);
          const pd = Math.max(1.5, rec.d * scalePx);

          if (pw <= 2.4 && pd <= 2.4) {
            ctx3.fillRect(px - pw * 0.5, py - pd * 0.5, pw, pd);
          } else {
            ctx3.save();
            ctx3.translate(px, py);
            ctx3.rotate(rec.yaw);
            ctx3.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
            ctx3.strokeRect(-pw * 0.5, -pd * 0.5, pw, pd);
            ctx3.restore();
          }

          if (rec.major) {
            ctx9.save();
            ctx9.translate(px, py);
            ctx9.rotate(rec.yaw);
            ctx9.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
            if (spec.id === 'phosphor_radar' || pw >= 2.6 || pd >= 2.6) {
              ctx9.strokeRect(-pw * 0.5, -pd * 0.5, pw, pd);
            }
            ctx9.restore();
          }
        }
      }
    }

    if (this._dynamicBuildings.length > 0) {
      for (const targetCtx of [ctx9, ctx3]) {
        targetCtx.fillStyle = 'rgba(246, 222, 134, 0.90)';
        targetCtx.strokeStyle = 'rgba(10, 12, 18, 0.88)';
        targetCtx.lineWidth = 0.9;
      }
      for (let i = 0; i < this._dynamicBuildings.length; i++) {
        const rec = this._dynamicBuildings[i];
        const px = (rec.x - b.minX) * scalePx;
        const py = (rec.z - b.minZ) * scalePx;
        const pw = Math.max(3.2, rec.w * scalePx);
        const pd = Math.max(3.2, rec.d * scalePx);
        for (const targetCtx of [ctx9, ctx3]) {
          targetCtx.save();
          targetCtx.translate(px, py);
          targetCtx.rotate(rec.yaw);
          targetCtx.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
          targetCtx.strokeRect(-pw * 0.5, -pd * 0.5, pw, pd);
          targetCtx.restore();
        }
      }
    }

    entry.buildingVersion = this._buildingVersion;
  }

  _releaseThemeEntryCanvases(entry) {
    if (!entry) return;
    for (const key of ['terrainCanvas', 'bakedCanvas9km', 'bakedCanvas3km']) {
      const cv = entry[key];
      if (cv) {
        cv.width = 0;
        cv.height = 0;
        entry[key] = null;
      }
    }
  }

  _pruneThemeCache(keepThemeId) {
    if (this._themeCache.size <= this.maxCachedThemes) return;
    for (const [tid, ent] of Array.from(this._themeCache.entries())) {
      if (tid === keepThemeId) continue;
      if (this._themeCache.size <= this.maxCachedThemes) break;
      this._releaseThemeEntryCanvases(ent);
      this._themeCache.delete(tid);
    }
  }

  _ensureThemeEntry(themeId = this.activeTheme) {
    const tid = MINIMAP_THEMES[themeId] ? themeId : 'military_glow';
    let entry = this._themeCache.get(tid);
    const masks = this._baseMasks;
    const S = this.offscreenSize;

    if (entry && entry.baseGeneration === this._baseGeneration && entry.buildingVersion === this._buildingVersion) {
      this.stats.themeCacheHit = true;
      this.stats.cachedThemes = this._themeCache.size;
      return entry;
    }

    const t0 = performance.now();
    if (!entry) {
      this._pruneThemeCache(tid);
      entry = {
        terrainCanvas: createOffscreenCanvas(S),
        bakedCanvas9km: createOffscreenCanvas(S),
        bakedCanvas3km: createOffscreenCanvas(S),
        baseGeneration: -1,
        buildingVersion: -1,
      };
      this._themeCache.set(tid, entry);
      this._pruneThemeCache(tid);
    }

    if (masks && entry.baseGeneration !== this._baseGeneration) {
      this._renderTerrainCanvasFromMasks(masks, tid, entry.terrainCanvas);
      entry.baseGeneration = this._baseGeneration;
      entry.buildingVersion = -1;
    }

    if (entry.buildingVersion !== this._buildingVersion) {
      this._bakeBuildingsIntoEntrySync(entry, tid);
    }

    this.stats.recolorMs = Number((performance.now() - t0).toFixed(2));
    this.stats.themeCacheHit = false;
    this.stats.cachedThemes = this._themeCache.size;
    return entry;
  }

  _syncCompatZoomMode() {
    if (this.targetRangeM >= this.mapSpan - 50) {
      this.zoomMode = '9km';
    } else if (Math.abs(this.targetRangeM - Math.min(3000, this.mapSpan)) <= 60) {
      this.zoomMode = '3km';
    } else {
      this.zoomMode = 'custom';
    }
    return this.zoomMode;
  }

  setExpanded(flag) {
    this.expanded = Boolean(flag);
    this._applyActiveThemeState();
    return this.expanded;
  }

  setThemeMode(mode) {
    this.themeMode = normalizeMinimapThemeMode(mode);
    this._applyActiveThemeState();
    return {
      themeMode: this.themeMode,
      activeTheme: this.activeTheme,
    };
  }

  setTargetRange(rangeM, { centerX = null, centerZ = null, immediate = false, manualAnchor = false, state = null } = {}) {
    const minR = Math.min(MINIMAP_MIN_RANGE_M, this.mapSpan);
    const nextRange = clamp(Number.isFinite(rangeM) ? rangeM : this.mapSpan, minR, this.mapSpan);
    this.targetRangeM = nextRange;

    if (Number.isFinite(centerX) && Number.isFinite(centerZ)) {
      this.targetCenterX = centerX;
      this.targetCenterZ = centerZ;
    } else if (state?.center && !this._manualAnchorActive) {
      this.targetCenterX = state.center.x;
      this.targetCenterZ = state.center.z;
    }

    if (nextRange >= this.mapSpan - 60) {
      this._manualAnchorActive = false;
    } else if (manualAnchor) {
      this._manualAnchorActive = true;
      this._anchorCamX = state?.center?.x ?? this._anchorCamX ?? 0;
      this._anchorCamZ = state?.center?.z ?? this._anchorCamZ ?? 0;
    }

    if (immediate) {
      this.snapAnimation();
    }
    this._syncCompatZoomMode();
    return this.targetRangeM;
  }

  snapAnimation() {
    this.currentRangeM = this.targetRangeM;
    this.currentCenterX = this.targetCenterX;
    this.currentCenterZ = this.targetCenterZ;
    this._lastVectorBuildMs = 0;
    this.lastViewport = computeMinimapViewport(
      this.currentRangeM,
      this.currentCenterX,
      this.currentCenterZ,
      this.bounds,
    );
  }

  setZoomMode(mode, { state = null, immediate = false } = {}) {
    const targetR = mode === '3km' ? Math.min(3000, this.mapSpan) : this.mapSpan;
    this._manualAnchorActive = false;
    this.setTargetRange(targetR, {
      centerX: state?.center?.x,
      centerZ: state?.center?.z,
      immediate,
      state,
    });
    return this.zoomMode;
  }

  toggleZoomMode(state = null) {
    const go3km = this.targetRangeM >= this.mapSpan - 80;
    this._manualAnchorActive = false;
    this.setTargetRange(go3km ? Math.min(3000, this.mapSpan) : this.mapSpan, {
      centerX: state?.center?.x,
      centerZ: state?.center?.z,
      state,
    });
    return this.zoomMode;
  }

  stepZoom(direction, { state = null } = {}) {
    const factor = 1.55;
    const nextR = direction > 0
      ? this.targetRangeM / factor
      : this.targetRangeM * factor;
    this.setTargetRange(nextR, {
      centerX: this._manualAnchorActive ? this.targetCenterX : (state?.center?.x ?? this.targetCenterX),
      centerZ: this._manualAnchorActive ? this.targetCenterZ : (state?.center?.z ?? this.targetCenterZ),
      manualAnchor: this._manualAnchorActive,
      state,
    });
    return this.targetRangeM;
  }

  /**
   * 在归一化坐标 (normX, normY) 处响应鼠标滚轮无级指哪放哪缩放。
   */
  zoomAtNormalizedPoint(deltaY, normX = 0.5, normY = 0.5, state = null) {
    const factor = Math.exp(clamp(Number(deltaY) || 0, -240, 240) * 0.0022);
    const minR = Math.min(MINIMAP_MIN_RANGE_M, this.mapSpan);
    const nextRange = clamp(this.targetRangeM * factor, minR, this.mapSpan);

    const refVp = this.lastViewport || computeMinimapViewport(
      this.currentRangeM,
      this.currentCenterX,
      this.currentCenterZ,
      this.bounds,
    );
    const anchoredVp = computeAnchoredZoomViewport(refVp, nextRange, normX, normY, this.bounds);
    const isFull = nextRange >= this.mapSpan - 60;
    this.setTargetRange(nextRange, {
      centerX: anchoredVp.centerX,
      centerZ: anchoredVp.centerZ,
      manualAnchor: !isFull,
      state,
    });
    this._lastTextSyncMs = 0;
    return this.targetRangeM;
  }

  toggleLayer(layerName) {
    if (layerName === 'routes' || layerName === 'grid' || layerName === 'terrain') {
      this.layers[layerName] = !this.layers[layerName];
      return this.layers[layerName];
    }
    return false;
  }

  /**
   * 触发空投区 2.5s 小地图脉冲光圈（支持单点或多车一字排布点阵），快投或批量呼叫时立即反馈落点方位。
   */
  triggerDropZonePing(points, color = '#38e5c0', durationMs = 2500) {
    const list = Array.isArray(points) ? points : (points ? [points] : []);
    if (!list.length) return 0;
    const now = performance.now();
    const dur = Math.max(600, Number(durationMs) || 2500);
    let added = 0;
    for (let i = 0; i < list.length; i += 1) {
      const pt = list[i];
      const wx = Number(pt?.x);
      const wz = Number(pt?.z);
      if (!Number.isFinite(wx) || !Number.isFinite(wz)) continue;
      this._dropZonePings.push({
        x: wx,
        z: wz,
        color: String(color || '#38e5c0'),
        startMs: now + i * 85,
        durationMs: dur,
      });
      added += 1;
    }
    if (this._dropZonePings.length > 24) {
      this._dropZonePings.splice(0, this._dropZonePings.length - 24);
    }
    this.stats.activeDropZonePings = this._dropZonePings.length;
    return added;
  }

  getState() {
    return {
      zoomMode: this.zoomMode,
      targetRangeM: Math.round(this.targetRangeM),
      currentRangeM: Math.round(this.currentRangeM),
      zoomRatio: Number((this.mapSpan / Math.max(1, this.currentRangeM)).toFixed(2)),
      expanded: this.expanded,
      themeMode: this.themeMode,
      activeTheme: this.activeTheme,
      layers: { ...this.layers },
      stats: { ...this.stats },
    };
  }

  /**
   * 将真实 9km 宏观底色、水域岸线、12m/6m 双级等高线、真实公路/跑道骨架与 3×3 离屏柔光场一次性提取至紧凑中间掩码，
   * 并按当前激活主题懒着色提交（~15~24ms）。
   */
  bakeBaseLayer({ macroTint = null, support = null, bounds = null, roadsScene = null, splatCtrl = null } = {}) {
    if (bounds) this.bounds = { ...this.bounds, ...bounds };
    const S = this.offscreenSize;
    const total = S * S;
    const myBaseGen = ++this._baseGeneration;

    const macroRgb = new Uint8Array(total * 3);
    const waterMask = new Uint8Array(total);
    const contourMask = new Uint8Array(total);
    const roadMask = new Uint8Array(total);
    let fallbackHeightNorm = null;

    const rawData = macroTint?.data || macroTint?.texture?.image?.data || null;
    const rawW = Number(macroTint?.width || macroTint?.texture?.image?.width || 0);
    const rawH = Number(macroTint?.height || macroTint?.texture?.image?.height || 0);
    const img = macroTint?.texture?.image || macroTint?.image || null;
    const isDomDrawable = Boolean(
      img &&
      (
        (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement && img.naturalWidth > 0) ||
        (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement && img.width > 0) ||
        (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap && img.width > 0) ||
        (typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas && img.width > 0)
      )
    );
    const imgValid = Boolean((rawData && rawW > 0 && rawH > 0) || isDomDrawable);

    if (rawData && rawW > 0 && rawH > 0 && rawData.length >= rawW * rawH * 4) {
      const scaleX = rawW / S;
      const scaleY = rawH / S;
      for (let py = 0; py < S; py++) {
        const sy = Math.min(rawH - 1, Math.floor((py + 0.5) * scaleY));
        const srcRow = sy * rawW;
        const dstRow = py * S;
        for (let px = 0; px < S; px++) {
          const sx = Math.min(rawW - 1, Math.floor((px + 0.5) * scaleX));
          const si = (srcRow + sx) * 4;
          const di = (dstRow + px) * 3;
          macroRgb[di] = rawData[si];
          macroRgb[di + 1] = rawData[si + 1];
          macroRgb[di + 2] = rawData[si + 2];
        }
      }
      this.stats.usedMacroTintImage = true;
    } else if (isDomDrawable) {
      const tmp = createOffscreenCanvas(S);
      const tctx = tmp.getContext('2d');
      tctx.drawImage(img, 0, 0, S, S);
      const srcImg = tctx.getImageData(0, 0, S, S).data;
      for (let i = 0; i < total; i++) {
        const si = i * 4;
        const di = i * 3;
        macroRgb[di] = srcImg[si];
        macroRgb[di + 1] = srcImg[si + 1];
        macroRgb[di + 2] = srcImg[si + 2];
      }
      this.stats.usedMacroTintImage = true;
    } else {
      this.stats.usedMacroTintImage = false;
    }

    // 基于真实高度支撑提取水域/岸线掩码、12m 主/6m 次等高线与 2m 路基掩码
    let roleRoadCells = 0;
    if (support && typeof support.heightAt === 'function') {
      const N = 192;
      const b = this.bounds;
      const spanX = Math.max(1, b.maxX - b.minX);
      const spanZ = Math.max(1, b.maxZ - b.minZ);
      const heights = new Float32Array(N * N);
      const waters = new Uint8Array(N * N);
      const roadRoles = new Uint8Array(N * N);

      for (let iz = 0; iz < N; iz++) {
        const wz = b.minZ + ((iz + 0.5) / N) * spanZ;
        for (let ix = 0; ix < N; ix++) {
          const wx = b.minX + ((ix + 0.5) / N) * spanX;
          const idx = iz * N + ix;
          let h = 0;
          let isWater = 0;
          let isRoad = 0;
          if (typeof support.query === 'function') {
            const q = support.query(wx, wz);
            h = Number.isFinite(q?.height) ? q.height : (support.heightAt(wx, wz) || 0);
            if (q?.role === 5 || (q?.waterDepth ?? 0) > 0.08) isWater = 1;
            else if (q?.role === 2 || q?.role === 3) isRoad = 1;
          } else {
            h = support.heightAt(wx, wz) || 0;
          }
          heights[idx] = h;
          waters[idx] = isWater;
          roadRoles[idx] = isRoad;
          if (isRoad) roleRoadCells += 1;
        }
      }

      const band12 = new Int16Array(N * N);
      const band6 = new Int16Array(N * N);
      const shoreGrid = new Uint8Array(N * N);
      for (let i = 0; i < N * N; i++) {
        band12[i] = Math.floor(heights[i] / 12.0);
        band6[i] = Math.floor(heights[i] / 6.0);
      }
      for (let iz = 0; iz < N; iz++) {
        for (let ix = 0; ix < N; ix++) {
          const idx = iz * N + ix;
          if (!waters[idx]) continue;
          if (
            (ix > 0 && !waters[idx - 1]) ||
            (ix + 1 < N && !waters[idx + 1]) ||
            (iz > 0 && !waters[idx - N]) ||
            (iz + 1 < N && !waters[idx + N])
          ) {
            shoreGrid[idx] = 1;
          }
        }
      }

      if (!imgValid) fallbackHeightNorm = new Uint8Array(total);
      const ratio = N / S;
      for (let py = 0; py < S; py++) {
        const iz = Math.min(N - 1, Math.floor(py * ratio));
        const gRow = iz * N;
        const pRow = py * S;
        for (let px = 0; px < S; px++) {
          const ix = Math.min(N - 1, Math.floor(px * ratio));
          const gIdx = gRow + ix;
          const pIdx = pRow + px;

          if (fallbackHeightNorm) {
            fallbackHeightNorm[pIdx] = Math.round(clamp((heights[gIdx] + 5) / 65, 0, 1) * 255);
          }

          if (waters[gIdx]) {
            waterMask[pIdx] = shoreGrid[gIdx] ? 255 : 128;
            continue;
          }

          if (roadRoles[gIdx] && roadMask[pIdx] < 1) {
            roadMask[pIdx] = 1;
          }

          const rightEdge = ix + 1 < N && Math.floor((px + 1) * ratio) !== ix;
          const downEdge = iz + 1 < N && Math.floor((py + 1) * ratio) !== iz;
          if (
            (rightEdge && band12[gIdx + 1] !== band12[gIdx]) ||
            (downEdge && band12[gIdx + N] !== band12[gIdx])
          ) {
            contourMask[pIdx] = 2;
          } else if (
            (rightEdge && band6[gIdx + 1] !== band6[gIdx]) ||
            (downEdge && band6[gIdx + N] !== band6[gIdx])
          ) {
            contourMask[pIdx] = 1;
          }
        }
      }
    }

    // 真实公路网与机场跑道骨架层（roadsGlb.scene 一次性像素掩码光栅化 + 8×8 世界空间分桶）
    const rbN = this._roadBucketN;
    this._roadBuckets = Array.from({ length: rbN * rbN }, () => []);
    this._roadStore = null;
    const rbSpanX = Math.max(1, this.bounds.maxX - this.bounds.minX);
    const rbSpanZ = Math.max(1, this.bounds.maxZ - this.bounds.minZ);
    const invScale = this.mapSpan / Math.max(1, S);

    let roadMeshesBaked = 0;
    let roadTrianglesBaked = 0;
    if (roadsScene && typeof roadsScene.traverse === 'function') {
      roadsScene.updateMatrixWorld?.(true);
      roadsScene.traverse(obj => {
        if (!obj || !obj.isMesh || !obj.geometry?.attributes?.position) return;
        const posArr = obj.geometry.attributes.position.array;
        const idxArr = obj.geometry.index?.array || null;
        const matElems = obj.matrixWorld?.elements || null;
        const tris = extractRoadTriangles2D(posArr, idxArr, matElems, this.bounds, S);
        if (!tris.length) return;
        const meshName = String(obj.name || '').toLowerCase();
        const val = /runway|apron|airfield|tarmac|marking|line/.test(meshName) ? 3 : 2;
        rasterizeRoadTrianglesToMask(tris, roadMask, S, val);

        for (let t = 0; t < tris.length; t += 6) {
          const x0 = this.bounds.minX + tris[t] * invScale;
          const z0 = this.bounds.minZ + tris[t + 1] * invScale;
          const x1 = this.bounds.minX + tris[t + 2] * invScale;
          const z1 = this.bounds.minZ + tris[t + 3] * invScale;
          const x2 = this.bounds.minX + tris[t + 4] * invScale;
          const z2 = this.bounds.minZ + tris[t + 5] * invScale;
          const tMinX = Math.min(x0, x1, x2);
          const tMaxX = Math.max(x0, x1, x2);
          const tMinZ = Math.min(z0, z1, z2);
          const tMaxZ = Math.max(z0, z1, z2);
          const rec = { x0, z0, x1, z1, x2, z2, val, minX: tMinX, maxX: tMaxX, minZ: tMinZ, maxZ: tMaxZ, _stamp: 0 };
          const bx0 = clamp(Math.floor(((tMinX - this.bounds.minX) / rbSpanX) * rbN), 0, rbN - 1);
          const bx1 = clamp(Math.floor(((tMaxX - this.bounds.minX) / rbSpanX) * rbN), 0, rbN - 1);
          const bz0 = clamp(Math.floor(((tMinZ - this.bounds.minZ) / rbSpanZ) * rbN), 0, rbN - 1);
          const bz1 = clamp(Math.floor(((tMaxZ - this.bounds.minZ) / rbSpanZ) * rbN), 0, rbN - 1);
          for (let bz = bz0; bz <= bz1; bz++) {
            for (let bx = bx0; bx <= bx1; bx++) {
              this._roadBuckets[bz * rbN + bx].push(rec);
            }
          }
        }

        roadMeshesBaked += 1;
        roadTrianglesBaked += tris.length / 6;
      });
    }

    let splatNoGrass = null;
    if (splatCtrl?.grassData && splatCtrl.width > 0 && splatCtrl.height > 0 && roadTrianglesBaked === 0 && roleRoadCells === 0) {
      const sw = splatCtrl.width;
      const sh = splatCtrl.height;
      const step = 4;
      const rects = [];
      const rw = (step / sw) * S + 0.4;
      const rh = (step / sh) * S + 0.4;
      for (let iz = 0; iz < sh; iz += step) {
        const py = (iz / sh) * S;
        const row = iz * sw;
        for (let ix = 0; ix < sw; ix += step) {
          if (splatCtrl.grassData[row + ix] === 0) {
            rects.push((ix / sw) * S, py, rw, rh);
          }
        }
      }
      if (rects.length > 0) splatNoGrass = Float32Array.from(rects);
    }

    const roadGlow = computeRoadGlowField(roadMask, waterMask, S);

    if (myBaseGen !== this._baseGeneration) return this.stats;

    this._baseMasks = {
      size: S,
      hasMacro: imgValid,
      macroRgb,
      fallbackHeightNorm,
      waterMask,
      contourMask,
      roadMask,
      roadGlow,
      splatNoGrass,
    };
    this._themeCache.clear();

    this.stats.roleRoadCellsBaked = roleRoadCells;
    this.stats.roadMeshesBaked = roadMeshesBaked;
    this.stats.roadTrianglesBaked = roadTrianglesBaked;
    this.stats.roadsBaked = roadTrianglesBaked > 0 || roleRoadCells > 0;

    this._buildingVersion += 1;
    this._vectorCacheKey = '';
    this._lastVectorBuildMs = 0;
    const entry = this._ensureThemeEntry(this.activeTheme);
    this._syncCompatThemeCanvases(entry);
    this.stats.baseReady = true;
    return this.stats;
  }

  /**
   * 增量刷新静态全图建筑（SCVB 双缓存分级降噪）与编辑器动态建筑（addedInstances）至当前激活主题缓存。
   */
  refreshBuildings(physicsEngine) {
    if (!this._baseMasks) {
      this.bakeBaseLayer({ bounds: this.bounds });
    }
    this._buildingGeneration += 1;

    const b = this.bounds;
    const spanX = Math.max(1, b.maxX - b.minX);
    const spanZ = Math.max(1, b.maxZ - b.minZ);
    const bbN = this._bucketN;
    const nextBuckets = Array.from({ length: bbN * bbN }, () => []);
    const nextDynamic = [];

    let static9kmCount = 0;
    let static3kmCount = 0;
    let dynamicDrawn = 0;

    const bIdx = physicsEngine?.buildingIndex;
    const protos = physicsEngine?.bldgProtoByIndex;
    if (bIdx && bIdx.totalInstances > 0 && bIdx.recordsView && Array.isArray(protos)) {
      const rv = bIdx.recordsView;
      const total = bIdx.totalInstances;

      for (let i = 0; i < total; i++) {
        const off = i * 56;
        if (off + 56 > rv.byteLength) break;
        const protoIdx = rv.getUint16(off, true);
        const meta = protos[protoIdx];
        if (!meta || meta.enabled === false) continue;

        const tx = rv.getFloat32(off + 44, true);
        const tz = rv.getFloat32(off + 52, true);
        if (tx < b.minX || tx > b.maxX || tz < b.minZ || tz > b.maxZ) continue;

        const bMin = meta.bounds_min;
        const bMax = meta.bounds_max;
        if (!bMin || !bMax) continue;
        const rawW = bMax[0] - bMin[0];
        const rawD = bMax[2] - bMin[2];
        const rawH = bMax[1] - bMin[1];
        const tier = classifyBuildingRadarTier(rawW, rawD, rawH);
        if (!tier.tier3km) continue;

        const m0 = rv.getFloat32(off + 8, true);
        const m2 = rv.getFloat32(off + 16, true);
        const m8 = rv.getFloat32(off + 32, true);
        const m10 = rv.getFloat32(off + 40, true);
        const sx = Math.hypot(m0, m2) || 1;
        const sz = Math.hypot(m8, m10) || 1;
        const worldW = rawW * sx;
        const worldD = rawD * sz;
        const yaw = Math.atan2(m8, m0);

        const bx = clamp(Math.floor(((tx - b.minX) / spanX) * bbN), 0, bbN - 1);
        const bz = clamp(Math.floor(((tz - b.minZ) / spanZ) * bbN), 0, bbN - 1);
        nextBuckets[bz * bbN + bx].push({
          x: tx,
          z: tz,
          w: worldW,
          d: worldD,
          yaw,
          major: tier.tier9km,
        });

        static3kmCount += 1;
        if (tier.tier9km) static9kmCount += 1;
      }
    }

    if (physicsEngine?.addedInstances instanceof Map && physicsEngine.addedInstances.size > 0) {
      for (const inst of physicsEngine.addedInstances.values()) {
        const obb = inst?.obb;
        if (!obb || !obb.center || !obb.halfExtents) continue;
        nextDynamic.push({
          x: obb.center[0],
          z: obb.center[2],
          w: obb.halfExtents[0] * 2,
          d: obb.halfExtents[2] * 2,
          yaw: obb.yawRad || 0,
        });
        dynamicDrawn += 1;
      }
    }

    this._buildingBuckets = nextBuckets;
    this._dynamicBuildings = nextDynamic;
    this._buildingVersion += 1;
    this._vectorCacheKey = '';
    this._lastVectorBuildMs = 0;

    const entry = this._ensureThemeEntry(this.activeTheme);
    this._syncCompatThemeCanvases(entry);

    this.stats.staticBuildings9kmCount = static9kmCount;
    this.stats.staticBuildings3kmCount = static3kmCount;
    this.stats.staticBuildingsDrawn = static9kmCount;
    this.stats.dynamicBuildingsDrawn = dynamicDrawn;
    return {
      static9kmCount,
      static3kmCount,
      staticDrawn: static9kmCount,
      dynamicDrawn,
    };
  }

  /**
   * 异步分片提取真实 9km 宏观中间掩码与 3×3 离屏柔光场（默认 6ms 分片预算对齐实战后台升级），
   * 提交前核对数据版本并按提交时刻最新激活主题着色，杜绝分片期间按 M 切主题后的覆盖竞态。
   */
  async bakeBaseLayerAsync(
    { macroTint = null, support = null, bounds = null, roadsScene = null, splatCtrl = null } = {},
    { yieldFn = null, budgetMs = 6, shouldAbort = null } = {},
  ) {
    if (bounds) this.bounds = { ...this.bounds, ...bounds };
    const S = this.offscreenSize;
    const total = S * S;
    const myBaseGen = ++this._baseGeneration;

    const doYield = typeof yieldFn === 'function'
      ? yieldFn
      : () => new Promise(r => setTimeout(r, 0));
    const maxSliceMs = Math.max(2, Number(budgetMs) || 6);
    let sliceStart = performance.now();
    const maybeYield = async () => {
      if (shouldAbort?.() || myBaseGen !== this._baseGeneration) return false;
      if (performance.now() - sliceStart >= maxSliceMs) {
        await doYield();
        if (shouldAbort?.() || myBaseGen !== this._baseGeneration) return false;
        sliceStart = performance.now();
      }
      return true;
    };

    const macroRgb = new Uint8Array(total * 3);
    const waterMask = new Uint8Array(total);
    const contourMask = new Uint8Array(total);
    const roadMask = new Uint8Array(total);
    let fallbackHeightNorm = null;

    const rawData = macroTint?.data || macroTint?.texture?.image?.data || null;
    const rawW = Number(macroTint?.width || macroTint?.texture?.image?.width || 0);
    const rawH = Number(macroTint?.height || macroTint?.texture?.image?.height || 0);
    const img = macroTint?.texture?.image || macroTint?.image || null;
    const isDomDrawable = Boolean(
      img &&
      (
        (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement && img.naturalWidth > 0) ||
        (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement && img.width > 0) ||
        (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap && img.width > 0) ||
        (typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas && img.width > 0)
      )
    );
    const imgValid = Boolean((rawData && rawW > 0 && rawH > 0) || isDomDrawable);

    if (rawData && rawW > 0 && rawH > 0 && rawData.length >= rawW * rawH * 4) {
      const scaleX = rawW / S;
      const scaleY = rawH / S;
      for (let py = 0; py < S; py++) {
        const sy = Math.min(rawH - 1, Math.floor((py + 0.5) * scaleY));
        const srcRow = sy * rawW;
        const dstRow = py * S;
        for (let px = 0; px < S; px++) {
          const sx = Math.min(rawW - 1, Math.floor((px + 0.5) * scaleX));
          const si = (srcRow + sx) * 4;
          const di = (dstRow + px) * 3;
          macroRgb[di] = rawData[si];
          macroRgb[di + 1] = rawData[si + 1];
          macroRgb[di + 2] = rawData[si + 2];
        }
        if ((py & 63) === 63 && !(await maybeYield())) return this.stats;
      }
    } else if (isDomDrawable) {
      const tmp = createOffscreenCanvas(S);
      const tctx = tmp.getContext('2d');
      tctx.drawImage(img, 0, 0, S, S);
      const srcImg = tctx.getImageData(0, 0, S, S).data;
      for (let py = 0; py < S; py++) {
        const rowOff = py * S;
        for (let px = 0; px < S; px++) {
          const pIdx = rowOff + px;
          const si = pIdx * 4;
          const di = pIdx * 3;
          macroRgb[di] = srcImg[si];
          macroRgb[di + 1] = srcImg[si + 1];
          macroRgb[di + 2] = srcImg[si + 2];
        }
        if ((py & 63) === 63 && !(await maybeYield())) return this.stats;
      }
    }

    if (!(await maybeYield())) return this.stats;

    let roleRoadCells = 0;
    if (support && typeof support.heightAt === 'function') {
      const N = 192;
      const b = this.bounds;
      const spanX = Math.max(1, b.maxX - b.minX);
      const spanZ = Math.max(1, b.maxZ - b.minZ);
      const heights = new Float32Array(N * N);
      const waters = new Uint8Array(N * N);
      const roadRoles = new Uint8Array(N * N);

      for (let iz = 0; iz < N; iz++) {
        const wz = b.minZ + ((iz + 0.5) / N) * spanZ;
        for (let ix = 0; ix < N; ix++) {
          const wx = b.minX + ((ix + 0.5) / N) * spanX;
          const idx = iz * N + ix;
          let h = 0;
          let isWater = 0;
          let isRoad = 0;
          if (typeof support.query === 'function') {
            const q = support.query(wx, wz);
            h = Number.isFinite(q?.height) ? q.height : (support.heightAt(wx, wz) || 0);
            if (q?.role === 5 || (q?.waterDepth ?? 0) > 0.08) isWater = 1;
            else if (q?.role === 2 || q?.role === 3) isRoad = 1;
          } else {
            h = support.heightAt(wx, wz) || 0;
          }
          heights[idx] = h;
          waters[idx] = isWater;
          roadRoles[idx] = isRoad;
          if (isRoad) roleRoadCells += 1;
        }
        if ((iz & 31) === 31 && !(await maybeYield())) return this.stats;
      }

      const band12 = new Int16Array(N * N);
      const band6 = new Int16Array(N * N);
      const shoreGrid = new Uint8Array(N * N);
      for (let i = 0; i < N * N; i++) {
        band12[i] = Math.floor(heights[i] / 12.0);
        band6[i] = Math.floor(heights[i] / 6.0);
      }
      for (let iz = 0; iz < N; iz++) {
        for (let ix = 0; ix < N; ix++) {
          const idx = iz * N + ix;
          if (!waters[idx]) continue;
          if (
            (ix > 0 && !waters[idx - 1]) ||
            (ix + 1 < N && !waters[idx + 1]) ||
            (iz > 0 && !waters[idx - N]) ||
            (iz + 1 < N && !waters[idx + N])
          ) {
            shoreGrid[idx] = 1;
          }
        }
      }

      if (!imgValid) fallbackHeightNorm = new Uint8Array(total);
      const ratio = N / S;
      for (let py = 0; py < S; py++) {
        const iz = Math.min(N - 1, Math.floor(py * ratio));
        const gRow = iz * N;
        const pRow = py * S;
        for (let px = 0; px < S; px++) {
          const ix = Math.min(N - 1, Math.floor(px * ratio));
          const gIdx = gRow + ix;
          const pIdx = pRow + px;

          if (fallbackHeightNorm) {
            fallbackHeightNorm[pIdx] = Math.round(clamp((heights[gIdx] + 5) / 65, 0, 1) * 255);
          }

          if (waters[gIdx]) {
            waterMask[pIdx] = shoreGrid[gIdx] ? 255 : 128;
            continue;
          }

          if (roadRoles[gIdx] && roadMask[pIdx] < 1) {
            roadMask[pIdx] = 1;
          }

          const rightEdge = ix + 1 < N && Math.floor((px + 1) * ratio) !== ix;
          const downEdge = iz + 1 < N && Math.floor((py + 1) * ratio) !== iz;
          if (
            (rightEdge && band12[gIdx + 1] !== band12[gIdx]) ||
            (downEdge && band12[gIdx + N] !== band12[gIdx])
          ) {
            contourMask[pIdx] = 2;
          } else if (
            (rightEdge && band6[gIdx + 1] !== band6[gIdx]) ||
            (downEdge && band6[gIdx + N] !== band6[gIdx])
          ) {
            contourMask[pIdx] = 1;
          }
        }
        if ((py & 63) === 63 && !(await maybeYield())) return this.stats;
      }
    }

    const rbN = this._roadBucketN;
    const nextRoadBuckets = Array.from({ length: rbN * rbN }, () => []);
    let nextRoadStore = null;
    const rbSpanX = Math.max(1, this.bounds.maxX - this.bounds.minX);
    const rbSpanZ = Math.max(1, this.bounds.maxZ - this.bounds.minZ);

    let roadMeshesBaked = 0;
    let roadTrianglesBaked = 0;
    if (roadsScene && typeof roadsScene.traverse === 'function') {
      roadsScene.updateMatrixWorld?.(true);
      const roadMeshes = [];
      let totalTriCap = 0;
      roadsScene.traverse(obj => {
        if (obj && obj.isMesh && obj.geometry?.attributes?.position) {
          const posArr = obj.geometry.attributes.position.array;
          if (!posArr || posArr.length < 9) return;
          const idxArr = obj.geometry.index?.array || null;
          const tc = idxArr ? Math.floor(idxArr.length / 3) : Math.floor(posArr.length / 9);
          if (tc > 0) {
            roadMeshes.push(obj);
            totalTriCap += tc;
          }
        }
      });

      const coords = new Float32Array(Math.max(1, totalTriCap) * 6);
      const vals = new Uint8Array(Math.max(1, totalTriCap));
      let triCursor = 0;

      const b = this.bounds;
      const scalePx = S / Math.max(1, this.mapSpan);
      const pad = 40;
      const clipMinX = b.minX - pad;
      const clipMaxX = b.maxX + pad;
      const clipMinZ = b.minZ - pad;
      const clipMaxZ = b.maxZ + pad;

      const markMask = (px, py, val) => {
        if (px < 0 || px >= S || py < 0 || py >= S) return;
        const idx = py * S + px;
        if (roadMask[idx] < val) roadMask[idx] = val;
      };
      const drawEdgeMask = (ax, ay, bx, by, val) => {
        const dx = bx - ax;
        const dy = by - ay;
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
        if (steps > S * 2) return;
        const inv = 1 / steps;
        for (let s = 0; s <= steps; s++) {
          markMask(Math.round(ax + dx * s * inv), Math.round(ay + dy * s * inv), val);
        }
      };

      for (const obj of roadMeshes) {
        if (!(await maybeYield())) return this.stats;
        const posArr = obj.geometry.attributes.position.array;
        const idxArr = obj.geometry.index?.array || null;
        const m = obj.matrixWorld?.elements && obj.matrixWorld.elements.length >= 16
          ? obj.matrixWorld.elements
          : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        const m0 = m[0], m2 = m[2], m4 = m[4], m6 = m[6], m8 = m[8], m10 = m[10], m12 = m[12], m14 = m[14];
        const triCount = idxArr ? Math.floor(idxArr.length / 3) : Math.floor(posArr.length / 9);
        if (triCount <= 0) continue;

        const meshName = String(obj.name || '').toLowerCase();
        const val = /runway|apron|airfield|tarmac|marking|line/.test(meshName) ? 3 : 2;
        let meshTrisBaked = 0;

        for (let t = 0; t < triCount; t++) {
          const t3 = t * 3;
          const i0 = (idxArr ? idxArr[t3] : t3) * 3;
          const i1 = (idxArr ? idxArr[t3 + 1] : t3 + 1) * 3;
          const i2 = (idxArr ? idxArr[t3 + 2] : t3 + 2) * 3;

          const x0 = m0 * posArr[i0] + m4 * posArr[i0 + 1] + m8 * posArr[i0 + 2] + m12;
          const z0 = m2 * posArr[i0] + m6 * posArr[i0 + 1] + m10 * posArr[i0 + 2] + m14;
          const x1 = m0 * posArr[i1] + m4 * posArr[i1 + 1] + m8 * posArr[i1 + 2] + m12;
          const z1 = m2 * posArr[i1] + m6 * posArr[i1 + 1] + m10 * posArr[i1 + 2] + m14;
          const x2 = m0 * posArr[i2] + m4 * posArr[i2 + 1] + m8 * posArr[i2 + 2] + m12;
          const z2 = m2 * posArr[i2] + m6 * posArr[i2 + 1] + m10 * posArr[i2 + 2] + m14;

          if (
            (x0 < clipMinX && x1 < clipMinX && x2 < clipMinX) ||
            (x0 > clipMaxX && x1 > clipMaxX && x2 > clipMaxX) ||
            (z0 < clipMinZ && z1 < clipMinZ && z2 < clipMinZ) ||
            (z0 > clipMaxZ && z1 > clipMaxZ && z2 > clipMaxZ)
          ) {
            if ((t & 1023) === 1023 && !(await maybeYield())) return this.stats;
            continue;
          }

          const px0 = (x0 - b.minX) * scalePx;
          const py0 = (z0 - b.minZ) * scalePx;
          const px1 = (x1 - b.minX) * scalePx;
          const py1 = (z1 - b.minZ) * scalePx;
          const px2 = (x2 - b.minX) * scalePx;
          const py2 = (z2 - b.minZ) * scalePx;

          drawEdgeMask(px0, py0, px1, py1, val);
          drawEdgeMask(px1, py1, px2, py2, val);
          drawEdgeMask(px2, py2, px0, py0, val);

          const minPx = Math.max(0, Math.floor(Math.min(px0, px1, px2)));
          const maxPx = Math.min(S - 1, Math.ceil(Math.max(px0, px1, px2)));
          const minPy = Math.max(0, Math.floor(Math.min(py0, py1, py2)));
          const maxPy = Math.min(S - 1, Math.ceil(Math.max(py0, py1, py2)));
          if (maxPx - minPx >= 1 && maxPy - minPy >= 1) {
            const area = (px1 - px0) * (py2 - py0) - (py1 - py0) * (px2 - px0);
            if (Math.abs(area) >= 0.25) {
              const sign = area > 0 ? 1 : -1;
              for (let py = minPy; py <= maxPy; py++) {
                const cy = py + 0.5;
                const row = py * S;
                for (let px = minPx; px <= maxPx; px++) {
                  const cx = px + 0.5;
                  const w0 = ((px1 - px0) * (cy - py0) - (py1 - py0) * (cx - px0)) * sign;
                  if (w0 < -0.001) continue;
                  const w1 = ((px2 - px1) * (cy - py1) - (py2 - py1) * (cx - px1)) * sign;
                  if (w1 < -0.001) continue;
                  const w2 = ((px0 - px2) * (cy - py2) - (py0 - py2) * (cx - px2)) * sign;
                  if (w2 < -0.001) continue;
                  const idx = row + px;
                  if (roadMask[idx] < val) roadMask[idx] = val;
                }
              }
            }
          }

          const triIdx = triCursor++;
          const cOff = triIdx * 6;
          coords[cOff] = x0;
          coords[cOff + 1] = z0;
          coords[cOff + 2] = x1;
          coords[cOff + 3] = z1;
          coords[cOff + 4] = x2;
          coords[cOff + 5] = z2;
          vals[triIdx] = val;

          const tMinX = x0 < x1 ? (x0 < x2 ? x0 : x2) : (x1 < x2 ? x1 : x2);
          const tMaxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : (x1 > x2 ? x1 : x2);
          const tMinZ = z0 < z1 ? (z0 < z2 ? z0 : z2) : (z1 < z2 ? z1 : z2);
          const tMaxZ = z0 > z1 ? (z0 > z2 ? z0 : z2) : (z1 > z2 ? z1 : z2);
          const bx0 = clamp(Math.floor(((tMinX - b.minX) / rbSpanX) * rbN), 0, rbN - 1);
          const bx1 = clamp(Math.floor(((tMaxX - b.minX) / rbSpanX) * rbN), 0, rbN - 1);
          const bz0 = clamp(Math.floor(((tMinZ - b.minZ) / rbSpanZ) * rbN), 0, rbN - 1);
          const bz1 = clamp(Math.floor(((tMaxZ - b.minZ) / rbSpanZ) * rbN), 0, rbN - 1);
          for (let bz = bz0; bz <= bz1; bz++) {
            for (let bx = bx0; bx <= bx1; bx++) {
              nextRoadBuckets[bz * rbN + bx].push(triIdx);
            }
          }
          meshTrisBaked += 1;

          if ((t & 1023) === 1023 && !(await maybeYield())) return this.stats;
        }

        if (meshTrisBaked > 0) {
          roadMeshesBaked += 1;
          roadTrianglesBaked += meshTrisBaked;
        }
      }

      if (triCursor > 0) {
        nextRoadStore = {
          count: triCursor,
          coords: triCursor < totalTriCap ? coords.slice(0, triCursor * 6) : coords,
          vals: triCursor < totalTriCap ? vals.slice(0, triCursor) : vals,
          stamps: new Int32Array(triCursor),
        };
        for (let bi = 0; bi < nextRoadBuckets.length; bi++) {
          nextRoadBuckets[bi] = Uint32Array.from(nextRoadBuckets[bi]);
        }
      }
    }

    if (!(await maybeYield())) return this.stats;

    let splatNoGrass = null;
    if (splatCtrl?.grassData && splatCtrl.width > 0 && splatCtrl.height > 0 && roadTrianglesBaked === 0 && roleRoadCells === 0) {
      const sw = splatCtrl.width;
      const sh = splatCtrl.height;
      const step = 4;
      const rects = [];
      const rw = (step / sw) * S + 0.4;
      const rh = (step / sh) * S + 0.4;
      for (let iz = 0; iz < sh; iz += step) {
        const py = (iz / sh) * S;
        const row = iz * sw;
        for (let ix = 0; ix < sw; ix += step) {
          if (splatCtrl.grassData[row + ix] === 0) {
            rects.push((ix / sw) * S, py, rw, rh);
          }
        }
      }
      if (rects.length > 0) splatNoGrass = Float32Array.from(rects);
    }

    const roadGlow = computeRoadGlowField(roadMask, waterMask, S);
    if (shouldAbort?.() || myBaseGen !== this._baseGeneration) return this.stats;

    // 原子提交中间掩码，并按提交时刻最新的 this.activeTheme 着色（防止分片期间按 M 切主题被旧主题覆盖）
    this._baseMasks = {
      size: S,
      hasMacro: imgValid,
      macroRgb,
      fallbackHeightNorm,
      waterMask,
      contourMask,
      roadMask,
      roadGlow,
      splatNoGrass,
    };
    this._themeCache.clear();
    this._roadBuckets = nextRoadBuckets;
    this._roadStore = nextRoadStore;

    this.stats.usedMacroTintImage = imgValid;
    this.stats.roleRoadCellsBaked = roleRoadCells;
    this.stats.roadMeshesBaked = roadMeshesBaked;
    this.stats.roadTrianglesBaked = roadTrianglesBaked;
    this.stats.roadsBaked = roadTrianglesBaked > 0 || roleRoadCells > 0;

    this._buildingVersion += 1;
    this._vectorCacheKey = '';
    this._lastVectorBuildMs = 0;
    const entry = this._ensureThemeEntry(this.activeTheme);
    this._syncCompatThemeCanvases(entry);
    this.stats.baseReady = true;
    return this.stats;
  }

  /**
   * 异步分片刷新静态 SCVB 建筑与动态建筑索引（默认 6ms 分片预算），
   * 先分片建立纯空间索引并核对数据版本，再按最新激活主题分片烘焙画布，杜绝后台升级覆盖用户切换后的主题。
   */
  async refreshBuildingsAsync(physicsEngine, { yieldFn = null, budgetMs = 6, shouldAbort = null } = {}) {
    if (!this._baseMasks) {
      await this.bakeBaseLayerAsync({ bounds: this.bounds }, { yieldFn, budgetMs, shouldAbort });
    }
    if (shouldAbort?.()) return null;

    const myBldgGen = ++this._buildingGeneration;
    const doYield = typeof yieldFn === 'function'
      ? yieldFn
      : () => new Promise(r => setTimeout(r, 0));
    const maxSliceMs = Math.max(2, Number(budgetMs) || 6);
    let sliceStart = performance.now();

    const b = this.bounds;
    const spanX = Math.max(1, b.maxX - b.minX);
    const spanZ = Math.max(1, b.maxZ - b.minZ);
    const bbN = this._bucketN;
    const nextBuckets = Array.from({ length: bbN * bbN }, () => []);
    const nextDynamic = [];

    let static9kmCount = 0;
    let static3kmCount = 0;
    let dynamicDrawn = 0;

    const bIdx = physicsEngine?.buildingIndex;
    const protos = physicsEngine?.bldgProtoByIndex;
    if (bIdx && bIdx.totalInstances > 0 && bIdx.recordsView && Array.isArray(protos)) {
      const rv = bIdx.recordsView;
      const total = bIdx.totalInstances;

      for (let i = 0; i < total; i++) {
        const off = i * 56;
        if (off + 56 > rv.byteLength) break;
        const protoIdx = rv.getUint16(off, true);
        const meta = protos[protoIdx];
        if (!meta || meta.enabled === false) continue;

        const tx = rv.getFloat32(off + 44, true);
        const tz = rv.getFloat32(off + 52, true);
        if (tx < b.minX || tx > b.maxX || tz < b.minZ || tz > b.maxZ) continue;

        const bMin = meta.bounds_min;
        const bMax = meta.bounds_max;
        if (!bMin || !bMax) continue;
        const rawW = bMax[0] - bMin[0];
        const rawD = bMax[2] - bMin[2];
        const rawH = bMax[1] - bMin[1];
        const tier = classifyBuildingRadarTier(rawW, rawD, rawH);
        if (!tier.tier3km) continue;

        const m0 = rv.getFloat32(off + 8, true);
        const m2 = rv.getFloat32(off + 16, true);
        const m8 = rv.getFloat32(off + 32, true);
        const m10 = rv.getFloat32(off + 40, true);
        const sx = Math.hypot(m0, m2) || 1;
        const sz = Math.hypot(m8, m10) || 1;
        const worldW = rawW * sx;
        const worldD = rawD * sz;
        const yaw = Math.atan2(m8, m0);

        const bx = clamp(Math.floor(((tx - b.minX) / spanX) * bbN), 0, bbN - 1);
        const bz = clamp(Math.floor(((tz - b.minZ) / spanZ) * bbN), 0, bbN - 1);
        nextBuckets[bz * bbN + bx].push({
          x: tx,
          z: tz,
          w: worldW,
          d: worldD,
          yaw,
          major: tier.tier9km,
        });

        static3kmCount += 1;
        if (tier.tier9km) static9kmCount += 1;

        if ((i & 511) === 511 && (performance.now() - sliceStart) >= maxSliceMs) {
          await doYield();
          if (shouldAbort?.() || myBldgGen !== this._buildingGeneration) return null;
          sliceStart = performance.now();
        }
      }
    }

    if (physicsEngine?.addedInstances instanceof Map && physicsEngine.addedInstances.size > 0) {
      for (const inst of physicsEngine.addedInstances.values()) {
        const obb = inst?.obb;
        if (!obb || !obb.center || !obb.halfExtents) continue;
        nextDynamic.push({
          x: obb.center[0],
          z: obb.center[2],
          w: obb.halfExtents[0] * 2,
          d: obb.halfExtents[2] * 2,
          yaw: obb.yawRad || 0,
        });
        dynamicDrawn += 1;
      }
    }

    if (shouldAbort?.() || myBldgGen !== this._buildingGeneration) return null;

    // 原子提交最新建筑分桶与版本号（其余未激活主题将在下次切换时自动按 buildingVersion 懒更新）
    this._buildingBuckets = nextBuckets;
    this._dynamicBuildings = nextDynamic;
    this._buildingVersion += 1;
    const targetBldgVer = this._buildingVersion;
    const targetBaseGen = this._baseGeneration;
    this._vectorCacheKey = '';
    this._lastVectorBuildMs = 0;

    // 按当前最新激活主题分片烘焙离屏建筑缓存，若分片期间用户切换主题则重锚最新主题提交，绝不回写旧主题
    const S = this.offscreenSize;
    const scalePx = S / Math.max(spanX, spanZ);
    const bakeThemeId = this.activeTheme;
    const spec = this._getThemeSpec(bakeThemeId);
    const entry = this._themeCache.get(bakeThemeId) || {
      terrainCanvas: createOffscreenCanvas(S),
      bakedCanvas9km: createOffscreenCanvas(S),
      bakedCanvas3km: createOffscreenCanvas(S),
      baseGeneration: -1,
      buildingVersion: -1,
    };
    if (!this._themeCache.has(bakeThemeId)) {
      this._themeCache.set(bakeThemeId, entry);
      this._pruneThemeCache(bakeThemeId);
    }
    if (this._baseMasks && entry.baseGeneration !== targetBaseGen) {
      this._renderTerrainCanvasFromMasks(this._baseMasks, bakeThemeId, entry.terrainCanvas);
      entry.baseGeneration = targetBaseGen;
    }

    const work9 = createOffscreenCanvas(S);
    const work3 = createOffscreenCanvas(S);
    const ctx9 = work9.getContext('2d');
    const ctx3 = work3.getContext('2d');
    ctx9.drawImage(entry.terrainCanvas, 0, 0);
    ctx3.drawImage(entry.terrainCanvas, 0, 0);

    ctx9.fillStyle = spec.bldg9Fill;
    ctx9.strokeStyle = spec.bldg9Stroke;
    ctx9.lineWidth = spec.id === 'phosphor_radar' ? 0.8 : 0.65;
    ctx3.fillStyle = spec.bldg3Fill;
    ctx3.strokeStyle = spec.bldg3Stroke;
    ctx3.lineWidth = spec.id === 'phosphor_radar' ? 0.8 : 0.7;

    sliceStart = performance.now();
    let drawnCounter = 0;
    for (let bi = 0; bi < nextBuckets.length; bi++) {
      const list = nextBuckets[bi];
      for (let i = 0; i < list.length; i++) {
        const rec = list[i];
        const px = (rec.x - b.minX) * scalePx;
        const py = (rec.z - b.minZ) * scalePx;
        const pw = Math.max(1.5, rec.w * scalePx);
        const pd = Math.max(1.5, rec.d * scalePx);

        if (pw <= 2.4 && pd <= 2.4) {
          ctx3.fillRect(px - pw * 0.5, py - pd * 0.5, pw, pd);
        } else {
          ctx3.save();
          ctx3.translate(px, py);
          ctx3.rotate(rec.yaw);
          ctx3.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
          ctx3.strokeRect(-pw * 0.5, -pd * 0.5, pw, pd);
          ctx3.restore();
        }
        if (rec.major) {
          ctx9.save();
          ctx9.translate(px, py);
          ctx9.rotate(rec.yaw);
          ctx9.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
          if (spec.id === 'phosphor_radar' || pw >= 2.6 || pd >= 2.6) {
            ctx9.strokeRect(-pw * 0.5, -pd * 0.5, pw, pd);
          }
          ctx9.restore();
        }

        drawnCounter += 1;
        if ((drawnCounter & 511) === 511 && (performance.now() - sliceStart) >= maxSliceMs) {
          await doYield();
          if (shouldAbort?.() || myBldgGen !== this._buildingGeneration || targetBaseGen !== this._baseGeneration) {
            return null;
          }
          sliceStart = performance.now();
        }
      }
    }

    if (nextDynamic.length > 0) {
      for (const targetCtx of [ctx9, ctx3]) {
        targetCtx.fillStyle = 'rgba(246, 222, 134, 0.90)';
        targetCtx.strokeStyle = 'rgba(10, 12, 18, 0.88)';
        targetCtx.lineWidth = 0.9;
      }
      for (let i = 0; i < nextDynamic.length; i++) {
        const rec = nextDynamic[i];
        const px = (rec.x - b.minX) * scalePx;
        const py = (rec.z - b.minZ) * scalePx;
        const pw = Math.max(3.2, rec.w * scalePx);
        const pd = Math.max(3.2, rec.d * scalePx);
        for (const targetCtx of [ctx9, ctx3]) {
          targetCtx.save();
          targetCtx.translate(px, py);
          targetCtx.rotate(rec.yaw);
          targetCtx.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
          targetCtx.strokeRect(-pw * 0.5, -pd * 0.5, pw, pd);
          targetCtx.restore();
        }
      }
    }

    if (shouldAbort?.() || myBldgGen !== this._buildingGeneration || targetBaseGen !== this._baseGeneration) {
      return null;
    }

    // 提交该主题烘焙产物至 _themeCache（该产物只写入 bakeThemeId 对应槽位，绝不误覆其他主题）
    const dst9 = entry.bakedCanvas9km.getContext('2d');
    dst9.clearRect(0, 0, S, S);
    dst9.drawImage(work9, 0, 0);
    const dst3 = entry.bakedCanvas3km.getContext('2d');
    dst3.clearRect(0, 0, S, S);
    dst3.drawImage(work3, 0, 0);
    entry.buildingVersion = targetBldgVer;

    // 若分片期间用户切换了主题，自动确保最新激活主题已就绪并指向最新主题画布
    const latestEntry = this._ensureThemeEntry(this.activeTheme);
    this._syncCompatThemeCanvases(latestEntry);

    this.stats.staticBuildings9kmCount = static9kmCount;
    this.stats.staticBuildings3kmCount = static3kmCount;
    this.stats.staticBuildingsDrawn = static9kmCount;
    this.stats.dynamicBuildingsDrawn = dynamicDrawn;
    return {
      static9kmCount,
      static3kmCount,
      staticDrawn: static9kmCount,
      dynamicDrawn,
    };
  }

  _drawVectorRoadsInViewport(ctx, vp, W, H) {
    if (!this._roadBuckets.length) return 0;
    const rbN = this._roadBucketN;
    const spanX = Math.max(1, this.bounds.maxX - this.bounds.minX);
    const spanZ = Math.max(1, this.bounds.maxZ - this.bounds.minZ);
    const bx0 = clamp(Math.floor(((vp.minX - this.bounds.minX) / spanX) * rbN), 0, rbN - 1);
    const bx1 = clamp(Math.floor(((vp.maxX - this.bounds.minX) / spanX) * rbN), 0, rbN - 1);
    const bz0 = clamp(Math.floor(((vp.minZ - this.bounds.minZ) / spanZ) * rbN), 0, rbN - 1);
    const bz1 = clamp(Math.floor(((vp.maxZ - this.bounds.minZ) / spanZ) * rbN), 0, rbN - 1);

    const pxPerM = W / Math.max(1, vp.viewRangeM);
    const stamp = ++this._roadDrawStamp;
    const roads = [];
    const runways = [];
    const store = this._roadStore;

    if (store && store.coords && store.stamps && store.vals) {
      const { coords, vals, stamps } = store;
      for (let bz = bz0; bz <= bz1; bz++) {
        for (let bx = bx0; bx <= bx1; bx++) {
          const list = this._roadBuckets[bz * rbN + bx];
          for (let i = 0; i < list.length; i++) {
            const triIdx = list[i];
            if (stamps[triIdx] === stamp) continue;
            stamps[triIdx] = stamp;
            const cOff = triIdx * 6;
            const x0 = coords[cOff];
            const z0 = coords[cOff + 1];
            const x1 = coords[cOff + 2];
            const z1 = coords[cOff + 3];
            const x2 = coords[cOff + 4];
            const z2 = coords[cOff + 5];
            const minX = x0 < x1 ? (x0 < x2 ? x0 : x2) : (x1 < x2 ? x1 : x2);
            const maxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : (x1 > x2 ? x1 : x2);
            const minZ = z0 < z1 ? (z0 < z2 ? z0 : z2) : (z1 < z2 ? z1 : z2);
            const maxZ = z0 > z1 ? (z0 > z2 ? z0 : z2) : (z1 > z2 ? z1 : z2);
            if (maxX < vp.minX || minX > vp.maxX || maxZ < vp.minZ || minZ > vp.maxZ) {
              continue;
            }
            const bwPx = (maxX - minX) * pxPerM;
            const bhPx = (maxZ - minZ) * pxPerM;
            if (bwPx < 0.55 && bhPx < 0.55) continue;
            if (vals[triIdx] === 3) runways.push(triIdx);
            else roads.push(triIdx);
          }
        }
      }

      const fillBatchPassPacked = (items, fillStyle) => {
        if (!items.length) return;
        ctx.fillStyle = fillStyle;
        const BATCH_SIZE = 512;
        for (let start = 0; start < items.length; start += BATCH_SIZE) {
          const end = Math.min(items.length, start + BATCH_SIZE);
          ctx.beginPath();
          for (let i = start; i < end; i++) {
            const cOff = items[i] * 6;
            ctx.moveTo((coords[cOff] - vp.minX) * pxPerM, (coords[cOff + 1] - vp.minZ) * pxPerM);
            ctx.lineTo((coords[cOff + 2] - vp.minX) * pxPerM, (coords[cOff + 3] - vp.minZ) * pxPerM);
            ctx.lineTo((coords[cOff + 4] - vp.minX) * pxPerM, (coords[cOff + 5] - vp.minZ) * pxPerM);
            ctx.closePath();
          }
          ctx.fill();
        }
      };

      const spec = this._getThemeSpec(this.activeTheme);
      fillBatchPassPacked(roads, spec.vecRoadFill);
      fillBatchPassPacked(runways, spec.vecRunwayFill);
      return roads.length + runways.length;
    }

    for (let bz = bz0; bz <= bz1; bz++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const list = this._roadBuckets[bz * rbN + bx];
        for (let i = 0; i < list.length; i++) {
          const tri = list[i];
          if (tri._stamp === stamp) continue;
          tri._stamp = stamp;
          if (tri.maxX < vp.minX || tri.minX > vp.maxX || tri.maxZ < vp.minZ || tri.minZ > vp.maxZ) {
            continue;
          }
          const bwPx = (tri.maxX - tri.minX) * pxPerM;
          const bhPx = (tri.maxZ - tri.minZ) * pxPerM;
          if (bwPx < 0.55 && bhPx < 0.55) continue;
          if (tri.val === 3) runways.push(tri);
          else roads.push(tri);
        }
      }
    }

    // 分批纯 fill() 彻底移除 Skia 巨型路径 stroke() 阻塞（每 512 个三角形提交一次路径）
    const fillBatchPass = (items, fillStyle) => {
      if (!items.length) return;
      ctx.fillStyle = fillStyle;
      const BATCH_SIZE = 512;
      for (let start = 0; start < items.length; start += BATCH_SIZE) {
        const end = Math.min(items.length, start + BATCH_SIZE);
        ctx.beginPath();
        for (let i = start; i < end; i++) {
          const t = items[i];
          ctx.moveTo((t.x0 - vp.minX) * pxPerM, (t.z0 - vp.minZ) * pxPerM);
          ctx.lineTo((t.x1 - vp.minX) * pxPerM, (t.z1 - vp.minZ) * pxPerM);
          ctx.lineTo((t.x2 - vp.minX) * pxPerM, (t.z2 - vp.minZ) * pxPerM);
          ctx.closePath();
        }
        ctx.fill();
      }
    };

    const spec = this._getThemeSpec(this.activeTheme);
    fillBatchPass(roads, spec.vecRoadFill);
    fillBatchPass(runways, spec.vecRunwayFill);
    return roads.length + runways.length;
  }

  _drawVectorBuildingsInViewport(ctx, vp, W, H) {
    if (!this._buildingBuckets.length && !this._dynamicBuildings.length) return 0;
    const spec = this._getThemeSpec(this.activeTheme);
    const pxPerM = W / Math.max(1, vp.viewRangeM);
    const padM = 80;
    const qMinX = vp.minX - padM;
    const qMaxX = vp.maxX + padM;
    const qMinZ = vp.minZ - padM;
    const qMaxZ = vp.maxZ + padM;

    let drawn = 0;
    if (this._buildingBuckets.length) {
      const bbN = this._bucketN;
      const spanX = Math.max(1, this.bounds.maxX - this.bounds.minX);
      const spanZ = Math.max(1, this.bounds.maxZ - this.bounds.minZ);
      const bx0 = clamp(Math.floor(((qMinX - this.bounds.minX) / spanX) * bbN), 0, bbN - 1);
      const bx1 = clamp(Math.floor(((qMaxX - this.bounds.minX) / spanX) * bbN), 0, bbN - 1);
      const bz0 = clamp(Math.floor(((qMinZ - this.bounds.minZ) / spanZ) * bbN), 0, bbN - 1);
      const bz1 = clamp(Math.floor(((qMaxZ - this.bounds.minZ) / spanZ) * bbN), 0, bbN - 1);

      const minorFast = [];
      const majorFast = [];
      const minorRot = [];
      const majorRot = [];

      for (let bz = bz0; bz <= bz1; bz++) {
        for (let bx = bx0; bx <= bx1; bx++) {
          const list = this._buildingBuckets[bz * bbN + bx];
          for (let i = 0; i < list.length; i++) {
            const b = list[i];
            if (b.x < qMinX || b.x > qMaxX || b.z < qMinZ || b.z > qMaxZ) continue;
            const px = (b.x - vp.minX) * pxPerM;
            const py = (b.z - vp.minZ) * pxPerM;
            const pw = Math.max(1.8, b.w * pxPerM);
            const pd = Math.max(1.8, b.d * pxPerM);
            const item = [px, py, pw, pd, b.yaw];
            if (pw <= 3.6 && pd <= 3.6) {
              if (b.major) majorFast.push(item);
              else minorFast.push(item);
            } else {
              if (b.major) majorRot.push(item);
              else minorRot.push(item);
            }
            drawn += 1;
          }
        }
      }

      if (minorFast.length) {
        ctx.fillStyle = spec.vecBldgMinorFill;
        for (let i = 0; i < minorFast.length; i++) {
          const [px, py, pw, pd] = minorFast[i];
          ctx.fillRect(px - pw * 0.5, py - pd * 0.5, pw, pd);
        }
      }
      if (majorFast.length) {
        ctx.fillStyle = spec.vecBldgMajorFill;
        for (let i = 0; i < majorFast.length; i++) {
          const [px, py, pw, pd] = majorFast[i];
          ctx.fillRect(px - pw * 0.5, py - pd * 0.5, pw, pd);
        }
      }

      ctx.strokeStyle = spec.vecBldgStroke;
      ctx.lineWidth = clamp(pxPerM * 3.4, 0.75, 1.35);
      const drawRotList = (items, fillStyle) => {
        if (!items.length) return;
        ctx.fillStyle = fillStyle;
        for (let i = 0; i < items.length; i++) {
          const [px, py, pw, pd, yaw] = items[i];
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(yaw);
          ctx.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
          ctx.strokeRect(-pw * 0.5, -pd * 0.5, pw, pd);
          ctx.restore();
        }
      };
      drawRotList(minorRot, spec.vecBldgMinorFill);
      drawRotList(majorRot, spec.vecBldgMajorFill);
    }

    if (this._dynamicBuildings.length) {
      ctx.fillStyle = 'rgba(246, 222, 134, 0.92)';
      ctx.strokeStyle = 'rgba(10, 12, 18, 0.90)';
      ctx.lineWidth = 1.05;
      for (let i = 0; i < this._dynamicBuildings.length; i++) {
        const b = this._dynamicBuildings[i];
        if (b.x < qMinX || b.x > qMaxX || b.z < qMinZ || b.z > qMaxZ) continue;
        const px = (b.x - vp.minX) * pxPerM;
        const py = (b.z - vp.minZ) * pxPerM;
        const pw = Math.max(3.6, b.w * pxPerM);
        const pd = Math.max(3.6, b.d * pxPerM);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(b.yaw);
        ctx.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
        ctx.strokeRect(-pw * 0.5, -pd * 0.5, pw, pd);
        ctx.restore();
        drawn += 1;
      }
    }

    return drawn;
  }

  /**
   * 将雷达画布上的鼠标事件映射为当前渲染视口对应的精确世界坐标 (x, z)。
   */
  screenEventToWorld(e, boxEl, state) {
    const r = boxEl.getBoundingClientRect();
    const vp = this.lastViewport || computeMinimapViewport(
      this.currentRangeM,
      state?.center?.x ?? this.currentCenterX,
      state?.center?.z ?? this.currentCenterZ,
      this.bounds,
    );
    return minimapPxToWorld(e.clientX - r.left, e.clientY - r.top, vp, r.width, r.height);
  }

  /**
   * 只读查询当前小地图渲染视口世界范围（供 DualSense 触控板 1:1 反投影消费）。
   */
  getViewportWorldBounds(state = null) {
    const vp = this.lastViewport || computeMinimapViewport(
      this.currentRangeM,
      state?.center?.x ?? this.currentCenterX,
      state?.center?.z ?? this.currentCenterZ,
      this.bounds,
    );
    return {
      minX: vp.minX,
      maxX: vp.maxX,
      minZ: vp.minZ,
      maxZ: vp.maxZ,
      viewRangeM: vp.viewRangeM,
      zoomMode: vp.zoomMode,
    };
  }

  /**
   * 只读将归一化坐标 (nx, ny ∈ [0, 1]) 按当前小地图视口反投影至世界坐标 (x, z)。
   */
  normToWorld(nx, ny, state = null) {
    const vp = this.getViewportWorldBounds(state);
    const cx = clamp(Number.isFinite(nx) ? nx : 0.5, 0, 1);
    const cy = clamp(Number.isFinite(ny) ? ny : 0.5, 0, 1);
    return {
      x: vp.minX + cx * vp.viewRangeM,
      z: vp.minZ + cy * vp.viewRangeM,
    };
  }

  /**
   * 每帧 144Hz 前景实时渲染（接入主 requestAnimationFrame，零 140ms 节流，支持无级阻尼缩放与 R1 矢量高清层）。
   */
  renderFrame({ canvas, state, combatSystem, host, nowMs = performance.now(), domRefs = null, extraAirEntities = null }) {
    if (!canvas || !state) return;
    const frameT0 = performance.now();

    const cssW = Math.max(120, Math.round(canvas.clientWidth || 248));
    const cssH = Math.max(120, Math.round(canvas.clientHeight || cssW));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const themeSpec = this._getThemeSpec(this.activeTheme);
    if (this._baseMasks) {
      const themeEntry = this._ensureThemeEntry(this.activeTheme);
      this._syncCompatThemeCanvases(themeEntry);
    }

    const cx = state.center?.x ?? 0;
    const cz = state.center?.z ?? 0;

    // 144Hz 无级阻尼缩放与中心追踪推进（若主镜头主动移动，自动解除鼠标缩放锚定追踪新视口）
    if (
      this._manualAnchorActive
      && Number.isFinite(this._anchorCamX)
      && Number.isFinite(this._anchorCamZ)
      && Math.hypot(cx - this._anchorCamX, cz - this._anchorCamZ) > 2.0
    ) {
      this._manualAnchorActive = false;
    }
    if (!this._manualAnchorActive) {
      this.targetCenterX = cx;
      this.targetCenterZ = cz;
    }

    const dtSec = this._lastRenderMs > 0
      ? clamp((nowMs - this._lastRenderMs) * 0.001, 0.001, 0.08)
      : 0.016;
    this._lastRenderMs = nowMs;
    const dampAlpha = 1 - Math.exp(-13.0 * dtSec);

    if (Math.abs(this.targetRangeM - this.currentRangeM) < 1.5) {
      this.currentRangeM = this.targetRangeM;
    } else {
      this.currentRangeM += (this.targetRangeM - this.currentRangeM) * dampAlpha;
      this._lastTextSyncMs = 0;
    }
    if (Math.abs(this.targetCenterX - this.currentCenterX) < 0.8) {
      this.currentCenterX = this.targetCenterX;
    } else {
      this.currentCenterX += (this.targetCenterX - this.currentCenterX) * dampAlpha;
    }
    if (Math.abs(this.targetCenterZ - this.currentCenterZ) < 0.8) {
      this.currentCenterZ = this.targetCenterZ;
    } else {
      this.currentCenterZ += (this.targetCenterZ - this.currentCenterZ) * dampAlpha;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    const W = cssW;
    const H = cssH;

    const vp = computeMinimapViewport(this.currentRangeM, this.currentCenterX, this.currentCenterZ, this.bounds);
    this.lastViewport = vp;

    // 1) 按倍率选用当前主题的离屏 9KM 烘焙或 R1 <=3600m 局部矢量高清缓存层
    ctx.fillStyle = themeSpec.bg;
    ctx.fillRect(0, 0, W, H);
    const useVectorLod = vp.viewRangeM <= MINIMAP_VECTOR_LOD_THRESHOLD_M
      && (this._buildingBuckets.length > 0 || this._roadBuckets.length > 0);
    const isAnimating =
      Math.abs(this.targetRangeM - this.currentRangeM) > 8 ||
      Math.abs(this.targetCenterX - this.currentCenterX) > 2.5 ||
      Math.abs(this.targetCenterZ - this.currentCenterZ) > 2.5;

    if (this.layers.terrain && useVectorLod) {
      if (isAnimating) {
        const animSrc = this.bakedCanvas3km || this.terrainCanvas || this.bakedCanvas9km;
        if (animSrc) {
          const srcScale = animSrc.width / Math.max(1, vp.mapSpan);
          const sx = (vp.minX - vp.mapMinX) * srcScale;
          const sy = (vp.minZ - vp.mapMinZ) * srcScale;
          const sw = vp.viewRangeM * srcScale;
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(animSrc, sx, sy, sw, sw, 0, 0, W, H);
        }
        this.stats.vectorLodActive = false;
        this.stats.vectorRoadsDrawn = 0;
        this.stats.vectorBuildingsDrawn = 0;
      } else {
        const cacheKey = `${this.activeTheme}:${targetW}x${targetH}:${dpr}:${this._baseGeneration}:${this._buildingVersion}:${Math.round(vp.minX * 2)},${Math.round(vp.minZ * 2)},${Math.round(vp.viewRangeM * 2)}`;
        const sizeMatched = Boolean(
          this.vectorCacheCanvas
          && this.vectorCacheCanvas.width === targetW
          && this.vectorCacheCanvas.height === targetH
        );
        const inThrottleWindow =
          sizeMatched
          && cacheKey !== this._vectorCacheKey
          && this._lastVectorBuildMs > 0
          && nowMs >= this._lastVectorBuildMs
          && (nowMs - this._lastVectorBuildMs) < 140
          && this._lastVectorBuildRange === Math.round(vp.viewRangeM);

        if (inThrottleWindow) {
          const animSrc = this.bakedCanvas3km || this.terrainCanvas || this.bakedCanvas9km;
          if (animSrc) {
            const srcScale = animSrc.width / Math.max(1, vp.mapSpan);
            const sx = (vp.minX - vp.mapMinX) * srcScale;
            const sy = (vp.minZ - vp.mapMinZ) * srcScale;
            const sw = vp.viewRangeM * srcScale;
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(animSrc, sx, sy, sw, sw, 0, 0, W, H);
          }
          this.stats.vectorLodActive = false;
          this.stats.vectorRoadsDrawn = 0;
          this.stats.vectorBuildingsDrawn = 0;
        } else {
          if (!sizeMatched || cacheKey !== this._vectorCacheKey) {
            if (!this.vectorCacheCanvas) {
              this.vectorCacheCanvas = createOffscreenCanvas(targetW);
            }
            if (this.vectorCacheCanvas.width !== targetW) this.vectorCacheCanvas.width = targetW;
            if (this.vectorCacheCanvas.height !== targetH) this.vectorCacheCanvas.height = targetH;
            const vctx = this.vectorCacheCanvas.getContext('2d');
            if (vctx) {
              vctx.setTransform(dpr, 0, 0, dpr, 0, 0);
              vctx.clearRect(0, 0, W, H);
              const tSrc = this.terrainCanvas || this.bakedCanvas3km || this.bakedCanvas9km;
              if (tSrc) {
                const srcScale = tSrc.width / Math.max(1, vp.mapSpan);
                const sx = (vp.minX - vp.mapMinX) * srcScale;
                const sy = (vp.minZ - vp.mapMinZ) * srcScale;
                const sw = vp.viewRangeM * srcScale;
                vctx.imageSmoothingEnabled = true;
                vctx.drawImage(tSrc, sx, sy, sw, sw, 0, 0, W, H);
              }
              this._lastVectorRoadsDrawn = this._drawVectorRoadsInViewport(vctx, vp, W, H);
              this._lastVectorBuildingsDrawn = this._drawVectorBuildingsInViewport(vctx, vp, W, H);
              this._vectorCacheKey = cacheKey;
              this._lastVectorBuildMs = nowMs;
              this._lastVectorBuildRange = Math.round(vp.viewRangeM);
            }
          }
          if (this.vectorCacheCanvas) {
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(this.vectorCacheCanvas, 0, 0, targetW, targetH, 0, 0, W, H);
            ctx.imageSmoothingEnabled = true;
          }
          this.stats.vectorLodActive = true;
          this.stats.vectorRoadsDrawn = this._lastVectorRoadsDrawn;
          this.stats.vectorBuildingsDrawn = this._lastVectorBuildingsDrawn;
        }
      }
    } else {
      const baseSrc = this.bakedCanvas9km || this.bakedCanvas3km || this.bakedCanvas;
      if (this.layers.terrain && baseSrc) {
        const srcScale = baseSrc.width / Math.max(1, vp.mapSpan);
        const sx = (vp.minX - vp.mapMinX) * srcScale;
        const sy = (vp.minZ - vp.mapMinZ) * srcScale;
        const sw = vp.viewRangeM * srcScale;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(baseSrc, sx, sy, sw, sw, 0, 0, W, H);
      }
      this.stats.vectorLodActive = false;
      this.stats.vectorRoadsDrawn = 0;
      this.stats.vectorBuildingsDrawn = 0;
    }

    // 2) 真实世界坐标绑定动态三级 MGRS 网格（1500m -> 500m -> 250m，按主题配色并避让顶部徽章）
    if (this.layers.grid) {
      const gridSpec = computeDynamicMgrsGrid(vp);
      ctx.lineWidth = 1;
      for (const xl of gridSpec.xLines) {
        const px = Math.round(xl.norm * W) + 0.5;
        if (px < 0 || px > W) continue;
        ctx.strokeStyle = xl.isMajor ? themeSpec.gridMajor : themeSpec.gridMinor;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, H);
        ctx.stroke();
      }
      for (const zl of gridSpec.zLines) {
        const py = Math.round(zl.norm * H) + 0.5;
        if (py < 0 || py > H) continue;
        ctx.strokeStyle = zl.isMajor ? themeSpec.gridMajor : themeSpec.gridMinor;
        ctx.beginPath();
        ctx.moveTo(0, py);
        ctx.lineTo(W, py);
        ctx.stroke();
      }

      ctx.font = '600 9px Consolas, monospace';
      for (const xl of gridSpec.xLines) {
        if (!xl.label) continue;
        const px = Math.round(xl.norm * W) + 4;
        if (px < 86 || px > W - 36) continue;
        ctx.fillStyle = xl.isMajor ? themeSpec.gridLabelMajor : themeSpec.gridLabelMinor;
        ctx.fillText(xl.label, px, 24);
      }
      for (const zl of gridSpec.zLines) {
        if (!zl.label) continue;
        const py = Math.round(zl.norm * H) + 11;
        if (py < 30 || py > H - 28) continue;
        ctx.fillStyle = themeSpec.gridLabelMajor;
        ctx.fillText(zl.label, 5, py);
      }
    }

    // 2.5) 战争迷雾双通道遮罩层（10Hz 离屏软边遮罩 + 物理像素 targetW×targetH source-atop 锐利点阵，缩放 DPR1/1.25/2 永不拉伸发糊）
    const fogSnap = (this.layers.fog && !state?.editorMode)
      ? combatSystem?.getFogSnapshot?.()
      : null;
    const fogActive = Boolean(fogSnap && fogSnap.enabled && fogSnap.currRGBA && fogSnap.width > 0 && fogSnap.height > 0);
    this.stats.fogActive = fogActive;
    this.stats.fogDotsActive = Boolean(fogActive && themeSpec.fogDotColor);
    this.stats.fogGridVersion = fogActive ? (fogSnap.gridVersion || 0) : 0;
    this.stats.fogEmitterCount = fogActive ? (fogSnap.emitters?.length || 0) : 0;
    this.stats.fogGhostCount = fogActive ? (fogSnap.ghostContacts?.length || 0) : 0;

    if (fogActive) {
      const fw = fogSnap.width;
      const fh = fogSnap.height;
      if (!this._fogCanvas || this._lastFogW !== fw || this._lastFogH !== fh) {
        this._fogCanvas = createOffscreenCanvas(fw);
        if (this._fogCanvas) {
          this._fogCanvas.width = fw;
          this._fogCanvas.height = fh;
          this._fogCtx = this._fogCanvas.getContext('2d');
          this._fogImgData = this._fogCtx ? this._fogCtx.createImageData(fw, fh) : null;
        }
        this._lastFogW = fw;
        this._lastFogH = fh;
        this._lastFogGridVersion = -1;
      }
      if (
        this._fogCtx
        && this._fogImgData
        && (this._lastFogGridVersion !== fogSnap.gridVersion || this._lastFogTheme !== themeSpec.id)
      ) {
        const src = fogSnap.currRGBA;
        const dst = this._fogImgData.data;
        const totalPx = fw * fh;
        const [uR, uG, uB] = themeSpec.fogUnexploredRgb;
        const [eR, eG, eB] = themeSpec.fogExploredRgb;
        const uA = themeSpec.fogUnexploredAlpha;
        const eA = themeSpec.fogExploredAlpha;
        for (let i = 0; i < totalPx; i += 1) {
          const off = i * 4;
          const live = src[off] / 255;
          const explored = src[off + 1] / 255;
          const ew = src[off + 3] / 255;

          const baseAlpha = (uA * (1 - explored) + eA * explored) * (1 - live);
          let r = uR + (eR - uR) * explored;
          let g = uG + (eG - uG) * explored;
          let b = uB + (eB - uB) * explored;
          let a = baseAlpha;

          if (ew > 0.08 && live < 0.7) {
            const ewBoost = ew * (1 - live * 0.75);
            r = Math.min(255, r + ewBoost * 155);
            g = Math.min(255, g + ewBoost * 112);
            b = Math.min(255, b + ewBoost * 42);
            a = Math.max(a, ewBoost * 0.42);
          }

          dst[off] = r;
          dst[off + 1] = g;
          dst[off + 2] = b;
          dst[off + 3] = Math.round(clamp(a, 0, 1) * 255);
        }
        this._fogCtx.putImageData(this._fogImgData, 0, 0);
        this._lastFogGridVersion = fogSnap.gridVersion;
        this._lastFogTheme = themeSpec.id;
      }

      if (this._fogCanvas) {
        const fogBounds = fogSnap.bounds || this.bounds;
        const fogSpanX = Math.max(1, (fogBounds.maxX ?? 4575) - (fogBounds.minX ?? -4425));
        const fogSpanZ = Math.max(1, (fogBounds.maxZ ?? 4850) - (fogBounds.minZ ?? -4150));
        const sx = ((vp.minX - fogBounds.minX) / fogSpanX) * fw;
        const sy = ((vp.minZ - fogBounds.minZ) / fogSpanZ) * fh;
        const sw = (vp.viewRangeM / fogSpanX) * fw;
        const sh = (vp.viewRangeM / fogSpanZ) * fh;

        if (themeSpec.fogDotColor) {
          if (!this._fogScreenCanvas) {
            this._fogScreenCanvas = document.createElement('canvas');
            this._fogScreenCtx = this._fogScreenCanvas.getContext('2d');
          }
          if (this._fogScreenCanvas.width !== targetW) this._fogScreenCanvas.width = targetW;
          if (this._fogScreenCanvas.height !== targetH) this._fogScreenCanvas.height = targetH;
          const fctx = this._fogScreenCtx;
          if (fctx) {
            fctx.setTransform(1, 0, 0, 1, 0, 0);
            fctx.globalCompositeOperation = 'source-over';
            fctx.clearRect(0, 0, targetW, targetH);
            fctx.imageSmoothingEnabled = true;
            fctx.drawImage(this._fogCanvas, sx, sy, sw, sh, 0, 0, targetW, targetH);

            // 物理像素对齐微点阵：仅写入迷雾 alpha>0 区域，实时亮窗 (alpha=0) 100% 保持透明零点阵遮挡
            fctx.globalCompositeOperation = 'source-atop';
            const dotStepPx = Math.max(4, Math.round((this.expanded ? 6 : 5) * dpr));
            const dotSizePx = Math.max(1, Math.floor(dpr));
            const dotPat = this._getPixelPattern(fctx, 'dot', themeSpec.fogDotColor, dotStepPx, dotSizePx);
            if (dotPat) {
              fctx.fillStyle = dotPat;
              fctx.fillRect(0, 0, targetW, targetH);
            }
            fctx.globalCompositeOperation = 'source-over';

            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(this._fogScreenCanvas, 0, 0);
            ctx.restore();
          }
        } else {
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(this._fogCanvas, sx, sy, sw, sh, 0, 0, W, H);
          ctx.restore();
        }
      }
    }

    // 2.55) 暗 P31 磷光绿雷达物理像素微扫描线 + 展开态静态距圈微刻度（零假扫光，不误导战争迷雾）
    const scanColor = this.expanded ? themeSpec.scanlineExpandedColor : themeSpec.scanlineCompactColor;
    if (scanColor) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const scanStepPx = Math.max(3, Math.round(3 * dpr));
      const scanLinePx = Math.max(1, Math.floor(dpr));
      const scanPat = this._getPixelPattern(ctx, 'scan', scanColor, scanStepPx, scanLinePx);
      if (scanPat) {
        ctx.fillStyle = scanPat;
        ctx.fillRect(0, 0, targetW, targetH);
      }
      ctx.restore();
    }
    if (this.expanded && themeSpec.radarReticleColor) {
      const rCx = W * 0.5;
      const rCy = H * 0.5;
      const rBase = Math.min(W, H) * 0.5;
      ctx.save();
      ctx.strokeStyle = themeSpec.radarReticleColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(rCx, rCy, rBase * 0.44, 0, Math.PI * 2);
      ctx.moveTo(rCx + rBase * 0.86, rCy);
      ctx.arc(rCx, rCy, rBase * 0.86, 0, Math.PI * 2);
      // 四向 7px 边缘微刻度
      ctx.moveTo(rCx, 3); ctx.lineTo(rCx, 10);
      ctx.moveTo(rCx, H - 10); ctx.lineTo(rCx, H - 3);
      ctx.moveTo(3, rCy); ctx.lineTo(10, rCy);
      ctx.moveTo(W - 10, rCy); ctx.lineTo(W - 3, rCy);
      ctx.stroke();
      ctx.restore();
    }

    const heroUnits = (combatSystem?.heroUnits || []).filter(u => !u?.evacuated);
    const selectedIds = combatSystem?.selectedIds || new Set();
    const primaryId = combatSystem?.selectedUnitId || null;

    // 2.6) UAV / AC-130 实时侦察覆盖虚线圈 + 失联幽灵标（位于迷雾层之上，保持清晰可读）
    if (fogActive) {
      const emitters = fogSnap.emitters || [];
      for (let i = 0; i < emitters.length; i += 1) {
        const em = emitters[i];
        if (!em || !em.active) continue;
        if (em.role !== 'uav' && em.shape !== 'orbit_pod') continue;
        const cxEm = em.orbitCenterX !== null ? em.orbitCenterX : em.x;
        const czEm = em.orbitCenterZ !== null ? em.orbitCenterZ : em.z;
        const ep = worldToMinimapPx(cxEm, czEm, vp, W, H);
        const rPx = Math.max(5, (em.liveRadiusM / vp.viewRangeM) * W);
        if (ep.x + rPx < -6 || ep.x - rPx > W + 6 || ep.y + rPx < -6 || ep.y - rPx > H + 6) continue;
        const isSel = selectedIds.has(em.unitId) || em.unitId === primaryId;
        const isWarn = Boolean(em.bingoWarning);
        const pulse = isWarn ? (0.55 + 0.35 * Math.sin(nowMs * 0.008)) : 1.0;

        ctx.save();
        ctx.strokeStyle = isWarn
          ? `rgba(246, 184, 61, ${(0.88 * pulse).toFixed(3)})`
          : (isSel ? 'rgba(86, 230, 216, 0.85)' : 'rgba(86, 230, 216, 0.44)');
        ctx.lineWidth = isSel || isWarn ? 1.35 : 0.95;
        ctx.setLineDash(isWarn ? [3, 2] : [4, 3]);
        ctx.beginPath();
        ctx.arc(ep.x, ep.y, rPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      const ghosts = fogSnap.ghostContacts || [];
      for (let i = 0; i < ghosts.length; i += 1) {
        const g = ghosts[i];
        if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.z)) continue;
        const gp = worldToMinimapPx(g.x, g.z, vp, W, H);
        if (gp.x < -8 || gp.x > W + 8 || gp.y < -8 || gp.y > H + 8) continue;
        const fade = Math.max(0.32, 1 - (Number(g.ageSec) || 0) / 45);
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(gp.x, gp.y);
        ctx.strokeStyle = '#f08c4a';
        ctx.fillStyle = 'rgba(240, 140, 74, 0.24)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, -4.2);
        ctx.lineTo(4.2, 0);
        ctx.lineTo(0, 4.2);
        ctx.lineTo(-4.2, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2.7) 实时可见尸群团簇态势标（SCAV-43 方案 A + 方案 1：零文字三档军标威胁菱形，严格复用同源战争迷雾可见团簇）
    const hordeClusters = combatSystem?.getVisibleHordeClusters?.(this._hordeClusterScratch) || null;
    let drawnHordeClusters = 0;
    if (hordeClusters && hordeClusters.length > 0) {
      const dangerFill = '#ff5266';
      const dangerAggro = '#ff6b7d';
      const darkOutline = themeSpec.unitStroke || '#080b10';

      const drawDiamondPath = (radius) => {
        ctx.beginPath();
        ctx.moveTo(0, -radius);
        ctx.lineTo(radius, 0);
        ctx.lineTo(0, radius);
        ctx.lineTo(-radius, 0);
        ctx.closePath();
      };

      for (let i = 0; i < hordeClusters.length; i += 1) {
        const c = hordeClusters[i];
        if (!c || !(c.visibleCount > 0) || !Number.isFinite(c.cx) || !Number.isFinite(c.cz)) continue;
        const cp = worldToMinimapPx(c.cx, c.cz, vp, W, H);
        if (cp.x < -12 || cp.x > W + 12 || cp.y < -12 || cp.y > H + 12) continue;

        const rPx = ((c.radiusM || 14) / vp.viewRangeM) * W;
        const threatTier = c.visibleCount >= 50 ? 3 : (c.visibleCount >= 15 ? 2 : 1);
        const col = c.aggro ? dangerAggro : dangerFill;

        ctx.save();
        if (rPx >= 5) {
          const clampR = Math.min(rPx, Math.max(W, H) * 0.45);
          ctx.fillStyle = c.aggro ? 'rgba(255, 82, 102, 0.11)' : 'rgba(255, 82, 102, 0.07)';
          ctx.strokeStyle = c.aggro ? 'rgba(255, 107, 125, 0.48)' : 'rgba(255, 82, 102, 0.34)';
          ctx.lineWidth = this.expanded ? 1.05 : 0.85;
          ctx.setLineDash([2.5, 2.5]);
          ctx.beginPath();
          ctx.arc(cp.x, cp.y, clampR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // 三档无文字军标菱形（小股单菱形 / 中群标准菱形+2微点 / 大潮双层嵌套菱形+3微点）
        ctx.translate(cp.x, cp.y);
        if (threatTier === 3) {
          const outerR = this.expanded ? 6.6 : 5.4;
          const innerR = this.expanded ? 3.8 : 3.1;
          drawDiamondPath(outerR);
          ctx.strokeStyle = darkOutline;
          ctx.lineWidth = 2.0;
          ctx.stroke();
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.1;
          ctx.stroke();

          drawDiamondPath(innerR);
          ctx.fillStyle = col;
          ctx.fill();
          ctx.strokeStyle = darkOutline;
          ctx.lineWidth = 1.1;
          ctx.stroke();
        } else {
          const sizePx = threatTier === 2 ? (this.expanded ? 4.3 : 3.8) : (this.expanded ? 3.3 : 2.9);
          drawDiamondPath(sizePx);
          ctx.fillStyle = col;
          ctx.strokeStyle = darkOutline;
          ctx.lineWidth = 1.35;
          ctx.fill();
          ctx.stroke();
        }

        // 展开态大地图仅绘制极细建制微点（•• / •••），彻底零数字文字
        if (this.expanded && threatTier >= 2) {
          const dotCnt = threatTier === 3 ? 3 : 2;
          const spacing = 3.2;
          const startX = -((dotCnt - 1) * spacing) * 0.5;
          const dotY = threatTier === 3 ? -9.2 : -6.8;
          for (let d = 0; d < dotCnt; d += 1) {
            const dx = startX + d * spacing;
            ctx.beginPath();
            ctx.arc(dx, dotY, 1.5, 0, Math.PI * 2);
            ctx.fillStyle = darkOutline;
            ctx.fill();
            ctx.beginPath();
            ctx.arc(dx, dotY, 0.95, 0, Math.PI * 2);
            ctx.fillStyle = '#ff9aa6';
            ctx.fill();
          }
        }
        ctx.restore();
        drawnHordeClusters += 1;
      }
    }
    this.stats.visibleHordeClusters = drawnHordeClusters;

    // 3) 选中单位半透航线与固定翼盘旋圈图层
    if (this.layers.routes && combatSystem?.combatMode === 'g01_vehicles') {
      for (const u of heroUnits) {
        const isSel = selectedIds.has(u.id) || u.id === primaryId;
        if (!isSel || !u.node?.position) continue;
        const p0 = worldToMinimapPx(u.node.position.x, u.node.position.z, vp, W, H);

        if (u.role === 'fixed_wing' && u.orbitCenter) {
          const oc = worldToMinimapPx(u.orbitCenter.x, u.orbitCenter.z, vp, W, H);
          const pr = Math.max(4, ((u.orbitRadius || 85) / vp.viewRangeM) * W);
          ctx.save();
          ctx.strokeStyle = 'rgba(177, 151, 252, 0.54)';
          ctx.lineWidth = 1.15;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.arc(oc.x, oc.y, pr, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        const remWps = Array.isArray(u.waypoints) ? u.waypoints.slice(u.wpIndex || 0) : [];
        if (remWps.length > 0) {
          ctx.save();
          ctx.strokeStyle = 'rgba(240, 211, 114, 0.72)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          for (const wp of remWps) {
            const p = worldToMinimapPx(wp.x, wp.z, vp, W, H);
            ctx.lineTo(p.x, p.y);
          }
          ctx.stroke();
          const lastWp = remWps[remWps.length - 1];
          const pLast = worldToMinimapPx(lastWp.x, lastWp.z, vp, W, H);
          ctx.fillStyle = '#f0d372';
          ctx.fillRect(pLast.x - 2, pLast.y - 2, 4, 4);
          ctx.restore();
        }
      }
    }

    // 4) 单位矢量方向标（全员强化硬黑底座描边；暗绿雷达下地面通道采用 SSOT 亮青白芯 #9bf5e0 拉爆色相与明度分离）
    const unitStrokeColor = themeSpec.unitStroke || '#080b10';
    const resolveUnitFill = (channel) => {
      if (channel === 'heli') return '#68c8ff';
      if (channel === 'plane') return '#b197fc';
      return themeSpec.groundUnitFill || '#38e5c0';
    };
    if (combatSystem && combatSystem.combatMode !== 'g01_vehicles') {
      for (const s of combatSystem.squadUnits || []) {
        const mp = worldToMinimapPx(s.x, s.z, vp, W, H);
        if (mp.x < -4 || mp.x > W + 4 || mp.y < -4 || mp.y > H + 4) continue;
        ctx.fillStyle = unitStrokeColor;
        ctx.fillRect(mp.x - 2.4, mp.y - 2.4, 4.8, 4.8);
        ctx.fillStyle = s.kind === 'heli' ? '#68c8ff' : s.kind === 'jet' ? '#b197fc' : (themeSpec.groundUnitFill || '#38e5c0');
        ctx.fillRect(mp.x - 1.5, mp.y - 1.5, 3, 3);
      }
    }

    for (const u of heroUnits) {
      if (!u.node?.position) continue;
      const mp = worldToMinimapPx(u.node.position.x, u.node.position.z, vp, W, H);
      if (mp.x < -8 || mp.x > W + 8 || mp.y < -8 || mp.y > H + 8) continue;
      const isSel = selectedIds.has(u.id) || u.id === primaryId;
      const col = isSel ? '#f0d372' : resolveUnitFill(u.channel);

      ctx.save();
      ctx.translate(mp.x, mp.y);
      if (isSel) {
        ctx.strokeStyle = 'rgba(240, 211, 114, 0.84)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, 6.4, 0, Math.PI * 2);
        ctx.stroke();
      }
      // 场景单位前向为 +Z，yaw=0 朝 +Z（地图下方）；将局部绘制朝向对齐为 +Z 方向
      const yaw = Number.isFinite(u.node.rotation?.y) ? u.node.rotation.y : 0;
      ctx.rotate(-yaw + Math.PI);
      ctx.fillStyle = col;
      ctx.strokeStyle = unitStrokeColor;
      ctx.lineWidth = themeSpec.id === 'phosphor_radar' ? 1.65 : 1.5;
      ctx.lineJoin = 'round';

      if (u.role === 'fixed_wing') {
        ctx.beginPath();
        ctx.moveTo(0, -4.8);
        ctx.lineTo(4.0, 3.2);
        ctx.lineTo(0, 1.5);
        ctx.lineTo(-4.0, 3.2);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
      } else if (u.role === 'helicopter') {
        ctx.beginPath();
        ctx.moveTo(0, -4.2);
        ctx.lineTo(3.4, 0.4);
        ctx.lineTo(0, 3.3);
        ctx.lineTo(-3.4, 0.4);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
      } else {
        ctx.strokeRect(-2.4, -2.4, 4.8, 4.8);
        ctx.strokeRect(-0.85, -4.4, 1.7, 2.2);
        ctx.fillRect(-2.4, -2.4, 4.8, 4.8);
        ctx.fillRect(-0.85, -4.4, 1.7, 2.2);
      }
      ctx.restore();
    }

    // 4B) 战区空运多机型（固定翼 C-17/C-130、旋翼 CH-53/CH-47/MH-47G、倾转 V-22）矢量标、待投虚线航线与离场折返轨迹
    let drawnExtraAir = 0;
    let drawnEgressAir = 0;
    const drawnAirByClass = { fixed_wing: 0, rotorcraft: 0, tiltrotor: 0 };
    const isPhosphorRadar = themeSpec.id === 'phosphor_radar';
    if (Array.isArray(extraAirEntities) && extraAirEntities.length > 0) {
      for (let i = 0; i < extraAirEntities.length; i += 1) {
        const ent = extraAirEntities[i];
        if (!ent || !Number.isFinite(ent.x) || !Number.isFinite(ent.z)) continue;
        const mp = worldToMinimapPx(ent.x, ent.z, vp, W, H);
        const tier = String(ent.tier || 'c130').toLowerCase();
        const acClass = ent.aircraftClass
          || (tier === 'v22' ? 'tiltrotor' : ((tier === 'ch53' || tier === 'ch47') ? 'rotorcraft' : 'fixed_wing'));
        const isEgressing = Boolean(ent.isEgressing || ent.phase === 'egress');
        const curYaw = Number.isFinite(ent.yaw) ? ent.yaw : 0;

        // 投送进场阶段：绘制待投虚线航线与落点标（固定翼十字环 / 旋翼与鱼鹰精准 LZ 双环）
        if (!isEgressing && Array.isArray(ent.drops) && ent.drops.length > 0) {
          const pending = ent.drops.filter(d => d && !d.released && Number.isFinite(d.x) && Number.isFinite(d.z));
          if (pending.length > 0) {
            ctx.save();
            ctx.strokeStyle = acClass === 'fixed_wing'
              ? (isPhosphorRadar ? 'rgba(246, 222, 134, 0.88)' : 'rgba(246, 222, 134, 0.84)')
              : (acClass === 'tiltrotor' ? 'rgba(158, 240, 216, 0.84)' : 'rgba(127, 212, 255, 0.86)');
            ctx.lineWidth = 1.25;
            ctx.setLineDash(acClass === 'fixed_wing' ? [4, 3] : [3, 3]);
            ctx.beginPath();
            ctx.moveTo(mp.x, mp.y);
            for (let k = 0; k < pending.length; k += 1) {
              const dp = worldToMinimapPx(pending[k].x, pending[k].z, vp, W, H);
              ctx.lineTo(dp.x, dp.y);
            }
            ctx.stroke();
            ctx.setLineDash([]);

            const lzColor = acClass === 'fixed_wing'
              ? (isPhosphorRadar ? '#9bf5e0' : '#38e5c0')
              : (acClass === 'tiltrotor' ? '#9ef0d8' : '#68c8ff');
            for (let k = 0; k < pending.length; k += 1) {
              const dp = worldToMinimapPx(pending[k].x, pending[k].z, vp, W, H);
              if (dp.x < -8 || dp.x > W + 8 || dp.y < -8 || dp.y > H + 8) continue;
              ctx.strokeStyle = unitStrokeColor;
              ctx.lineWidth = 2.4;
              ctx.beginPath();
              ctx.arc(dp.x, dp.y, acClass === 'fixed_wing' ? 3.4 : 3.9, 0, Math.PI * 2);
              ctx.stroke();
              ctx.strokeStyle = lzColor;
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.arc(dp.x, dp.y, acClass === 'fixed_wing' ? 3.4 : 3.9, 0, Math.PI * 2);
              ctx.moveTo(dp.x - 2.6, dp.y);
              ctx.lineTo(dp.x + 2.6, dp.y);
              ctx.moveTo(dp.x, dp.y - 2.6);
              ctx.lineTo(dp.x, dp.y + 2.6);
              ctx.stroke();
            }
            ctx.restore();
          }
        }

        // 离场折返阶段：按实时航向 → egressHeading 叠加淡虚线转弯折返外推航迹
        if (isEgressing) {
          const targetHeading = Number.isFinite(ent.egressHeading) ? ent.egressHeading : curYaw;
          let dYaw = (targetHeading - curYaw) % (Math.PI * 2);
          if (dYaw > Math.PI) dYaw -= Math.PI * 2;
          if (dYaw < -Math.PI) dYaw += Math.PI * 2;
          if (Math.abs(dYaw) > 2.65 && Number.isFinite(ent.egressTurnSign) && ent.egressTurnSign !== 0) {
            const sign = ent.egressTurnSign > 0 ? 1 : -1;
            if (Math.sign(dYaw) !== sign) {
              dYaw += sign * Math.PI * 2;
            }
          }
          const segCount = 6;
          const stepM = acClass === 'fixed_wing' ? 115 : 85;
          let wx = ent.x;
          let wz = ent.z;
          const trailPts = [{ x: mp.x, y: mp.y }];
          for (let s = 1; s <= segCount; s += 1) {
            const blend = Math.min(1, s / 3.5);
            const hdg = curYaw + dYaw * blend;
            wx += Math.sin(hdg) * stepM;
            wz += Math.cos(hdg) * stepM;
            const sp = worldToMinimapPx(wx, wz, vp, W, H);
            trailPts.push(sp);
          }
          const anyInBounds = trailPts.some(p => p.x >= -14 && p.x <= W + 14 && p.y >= -14 && p.y <= H + 14);
          if (anyInBounds && trailPts.length >= 2) {
            ctx.save();
            ctx.strokeStyle = isPhosphorRadar
              ? 'rgba(138, 238, 206, 0.56)'
              : 'rgba(182, 226, 255, 0.60)';
            ctx.lineWidth = 1.15;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(trailPts[0].x, trailPts[0].y);
            for (let s = 1; s < trailPts.length; s += 1) {
              ctx.lineTo(trailPts[s].x, trailPts[s].y);
            }
            ctx.stroke();
            ctx.setLineDash([]);
            // 折返航迹末端小箭标
            const pPrev = trailPts[trailPts.length - 2];
            const pTip = trailPts[trailPts.length - 1];
            const vx = pTip.x - pPrev.x;
            const vy = pTip.y - pPrev.y;
            const vLen = Math.hypot(vx, vy);
            if (vLen > 1.5 && pTip.x >= -4 && pTip.x <= W + 4 && pTip.y >= -4 && pTip.y <= H + 4) {
              const ux = vx / vLen;
              const uy = vy / vLen;
              ctx.beginPath();
              ctx.moveTo(pTip.x - ux * 4.2 - uy * 2.4, pTip.y - uy * 4.2 + ux * 2.4);
              ctx.lineTo(pTip.x, pTip.y);
              ctx.lineTo(pTip.x - ux * 4.2 + uy * 2.4, pTip.y - uy * 4.2 - ux * 2.4);
              ctx.stroke();
            }
            ctx.restore();
          }
        }

        if (mp.x < -18 || mp.x > W + 18 || mp.y < -18 || mp.y > H + 18) continue;

        let airColor = '#f6de86';
        if (isEgressing) {
          airColor = isPhosphorRadar ? '#9be8cb' : '#bfe8ff';
        } else if (acClass === 'tiltrotor') {
          airColor = isPhosphorRadar ? '#b2ffe4' : '#9ef0d8';
        } else if (acClass === 'rotorcraft') {
          airColor = isPhosphorRadar ? '#8ce2ff' : '#74d2ff';
        } else {
          airColor = isPhosphorRadar ? '#ffe78f' : '#f6de86';
        }

        const bankAbs = Math.min(52, Math.abs(Number(ent.bankDeg) || 0));
        const bankWingScale = bankAbs > 6 ? Math.max(0.64, Math.cos((bankAbs * Math.PI) / 180)) : 1.0;

        ctx.save();
        ctx.translate(mp.x, mp.y);
        ctx.rotate(-curYaw + Math.PI);
        if (isEgressing) ctx.globalAlpha = 0.88;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (acClass === 'tiltrotor') {
          // 倾转旋翼 V-22：直机翼 + 机身 + H 尾 + 双翼尖旋翼短舱圈
          const wx = 6.6 * bankWingScale;
          const drawTiltrotor = () => {
            ctx.beginPath();
            ctx.moveTo(-wx, -0.5);
            ctx.lineTo(wx, -0.5);
            ctx.moveTo(0, -5.2);
            ctx.lineTo(0, 4.9);
            ctx.moveTo(-2.7, 4.2);
            ctx.lineTo(2.7, 4.2);
          };
          const drawNacelles = () => {
            ctx.beginPath();
            ctx.arc(-wx, -1.0, 2.35, 0, Math.PI * 2);
            ctx.moveTo(wx + 2.35, -1.0);
            ctx.arc(wx, -1.0, 2.35, 0, Math.PI * 2);
          };
          ctx.strokeStyle = unitStrokeColor;
          ctx.lineWidth = 3.4;
          drawTiltrotor();
          ctx.stroke();
          ctx.lineWidth = 2.6;
          drawNacelles();
          ctx.stroke();

          ctx.strokeStyle = airColor;
          ctx.lineWidth = 1.75;
          drawTiltrotor();
          ctx.stroke();
          ctx.lineWidth = 1.25;
          drawNacelles();
          ctx.stroke();

          ctx.fillStyle = airColor;
          ctx.beginPath();
          ctx.arc(0, -5.2, 1.2, 0, Math.PI * 2);
          ctx.fill();
        } else if (acClass === 'rotorcraft') {
          const isTandem = tier === 'ch47';
          if (isTandem) {
            // CH-47 / MH-47G：纵列双旋翼十字 + 长机身
            const drawTandem = () => {
              ctx.beginPath();
              ctx.moveTo(0, -5.8);
              ctx.lineTo(0, 5.8);
              for (const cy of [-3.3, 3.3]) {
                const r = 3.5;
                ctx.moveTo(-r, cy - r * 0.72);
                ctx.lineTo(r, cy + r * 0.72);
                ctx.moveTo(r, cy - r * 0.72);
                ctx.lineTo(-r, cy + r * 0.72);
              }
            };
            ctx.strokeStyle = unitStrokeColor;
            ctx.lineWidth = 3.3;
            drawTandem();
            ctx.stroke();
            ctx.strokeStyle = airColor;
            ctx.lineWidth = 1.65;
            drawTandem();
            ctx.stroke();

            ctx.strokeStyle = airColor;
            ctx.globalAlpha = isEgressing ? 0.34 : 0.44;
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.arc(0, -3.3, 3.6, 0, Math.PI * 2);
            ctx.moveTo(3.6, 3.3);
            ctx.arc(0, 3.3, 3.6, 0, Math.PI * 2);
            ctx.stroke();
            ctx.globalAlpha = isEgressing ? 0.88 : 1.0;
            ctx.fillStyle = airColor;
            ctx.beginPath();
            ctx.arc(0, -5.8, 1.2, 0, Math.PI * 2);
            ctx.fill();
          } else {
            // CH-53K / E：单大重型主旋翼十字 + 长尾梁 + 尾桨横杠
            const drawSingleHeavyHeli = () => {
              ctx.beginPath();
              ctx.moveTo(0, -4.4);
              ctx.lineTo(0, 6.4);
              ctx.moveTo(-2.2, 5.9);
              ctx.lineTo(2.2, 5.9);
              const r = 4.6;
              ctx.moveTo(-r, -1.0 - r);
              ctx.lineTo(r, -1.0 + r);
              ctx.moveTo(r, -1.0 - r);
              ctx.lineTo(-r, -1.0 + r);
            };
            ctx.strokeStyle = unitStrokeColor;
            ctx.lineWidth = 3.4;
            drawSingleHeavyHeli();
            ctx.stroke();
            ctx.strokeStyle = airColor;
            ctx.lineWidth = 1.7;
            drawSingleHeavyHeli();
            ctx.stroke();

            ctx.strokeStyle = airColor;
            ctx.globalAlpha = isEgressing ? 0.34 : 0.44;
            ctx.lineWidth = 0.95;
            ctx.beginPath();
            ctx.arc(0, -1.0, 5.4, 0, Math.PI * 2);
            ctx.stroke();
            ctx.globalAlpha = isEgressing ? 0.88 : 1.0;
            ctx.fillStyle = airColor;
            ctx.beginPath();
            ctx.arc(0, -4.4, 1.25, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          // 固定翼运输机：C-17（大尺寸）与 C-130（中型）大翼 T 尾矢量标
          const isHeavy = tier === 'c17' || tier === 'heavy';
          const sc = isHeavy ? 1.18 : 0.96;
          const wingHalf = 8.2 * sc * bankWingScale;
          const tailHalf = 3.6 * sc * bankWingScale;
          const drawTransportSilhouette = () => {
            ctx.beginPath();
            // 宽平直大翼
            ctx.moveTo(-wingHalf, -0.5 * sc);
            ctx.lineTo(wingHalf, -0.5 * sc);
            // 细长机身
            ctx.moveTo(0, -6.2 * sc);
            ctx.lineTo(0, 6.0 * sc);
            // T 型高平尾
            ctx.moveTo(-tailHalf, 5.1 * sc);
            ctx.lineTo(tailHalf, 5.1 * sc);
          };

          ctx.strokeStyle = unitStrokeColor;
          ctx.lineWidth = 3.8;
          drawTransportSilhouette();
          ctx.stroke();

          ctx.strokeStyle = airColor;
          ctx.lineWidth = 2.0;
          drawTransportSilhouette();
          ctx.stroke();

          // 机头高亮圆点强化航向识别
          ctx.fillStyle = airColor;
          ctx.beginPath();
          ctx.arc(0, -6.2 * sc, 1.35 * sc, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        drawnExtraAir += 1;
        if (isEgressing) drawnEgressAir += 1;
        if (drawnAirByClass[acClass] !== undefined) drawnAirByClass[acClass] += 1;
      }
    }
    this.stats.extraAirEntitiesDrawn = drawnExtraAir;
    this.stats.extraAirEgressingDrawn = drawnEgressAir;
    this.stats.extraAirByClass = drawnAirByClass;

    if (this._dropZonePings.length > 0) {
      for (let i = this._dropZonePings.length - 1; i >= 0; i -= 1) {
        const ping = this._dropZonePings[i];
        const ageMs = nowMs - ping.startMs;
        if (ageMs < 0) continue;
        if (ageMs >= ping.durationMs) {
          this._dropZonePings.splice(i, 1);
          continue;
        }
        const mp = worldToMinimapPx(ping.x, ping.z, vp, W, H);
        if (mp.x < -22 || mp.x > W + 22 || mp.y < -22 || mp.y > H + 22) continue;
        const p = ageMs / ping.durationMs;
        const pulse1 = (p * 2.2) % 1;
        const pulse2 = ((p * 2.2) + 0.5) % 1;
        const fadeOut = 1 - p * 0.72;
        ctx.save();
        for (const ph of [pulse1, pulse2]) {
          const r = 3.5 + ph * 14.5;
          const alpha = (1 - ph) * 0.88 * fadeOut;
          if (alpha <= 0.02) continue;
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = unitStrokeColor;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(mp.x, mp.y, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = ping.color;
          ctx.lineWidth = 1.45;
          ctx.beginPath();
          ctx.arc(mp.x, mp.y, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = Math.max(0.25, (1 - p) * 0.95);
        ctx.fillStyle = ping.color;
        ctx.beginPath();
        ctx.arc(mp.x, mp.y, 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    this.stats.activeDropZonePings = this._dropZonePings.length;

    // 5) 144Hz 同步旋转聚焦视野黄框（随 state.angle 实时旋转，内透高光 + L 型四角靶标 + 微十字）
    const cp = worldToMinimapPx(cx, cz, vp, W, H);
    const aspect = state.forcedAspect || ((host?.clientWidth || 1280) / Math.max(1, host?.clientHeight || 720));
    const baseHalfH = (state.span * 0.5) / (16 / 9);
    const viewW_m = baseHalfH * 2 * aspect;
    const viewH_m = (baseHalfH * 2) / TILT_SIN;
    const rw = Math.max(12, (viewW_m / vp.viewRangeM) * W);
    const rh = Math.max(10, (viewH_m / vp.viewRangeM) * H);

    ctx.save();
    ctx.translate(cp.x, cp.y);
    ctx.rotate(-(state.angle || 0));

    ctx.fillStyle = 'rgba(240, 211, 114, 0.09)';
    ctx.fillRect(-rw * 0.5, -rh * 0.5, rw, rh);

    ctx.strokeStyle = 'rgba(240, 211, 114, 0.56)';
    ctx.lineWidth = 1.05;
    ctx.strokeRect(-rw * 0.5, -rh * 0.5, rw, rh);

    const cl = Math.min(7, rw * 0.28, rh * 0.28);
    const hw = rw * 0.5;
    const hh = rh * 0.5;
    ctx.strokeStyle = '#f6de86';
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(-hw, -hh + cl); ctx.lineTo(-hw, -hh); ctx.lineTo(-hw + cl, -hh);
    ctx.moveTo(hw - cl, -hh); ctx.lineTo(hw, -hh); ctx.lineTo(hw, -hh + cl);
    ctx.moveTo(-hw, hh - cl); ctx.lineTo(-hw, hh); ctx.lineTo(-hw + cl, hh);
    ctx.moveTo(hw - cl, hh); ctx.lineTo(hw, hh); ctx.lineTo(hw, hh - cl);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(246, 222, 134, 0.78)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-3, 0); ctx.lineTo(3, 0);
    ctx.moveTo(0, -3); ctx.lineTo(0, 3);
    ctx.stroke();
    ctx.restore();

    // 6) 左下角实时动态军用比例尺条（避让右下角 Hover 缩放微钮，随无级缩放与主题实时同步）
    const scaleBar = computeMinimapScaleBar(vp.viewRangeM, W);
    const sbLeft = 8;
    const sbRight = sbLeft + scaleBar.widthPx;
    const sbY = H - 9;
    ctx.save();
    ctx.fillStyle = themeSpec.scaleBarBg;
    ctx.fillRect(sbLeft - 4, sbY - 13, scaleBar.widthPx + 8, 17);
    ctx.strokeStyle = themeSpec.scaleBarStroke;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(sbLeft, sbY - 4);
    ctx.lineTo(sbLeft, sbY);
    ctx.lineTo(sbRight, sbY);
    ctx.lineTo(sbRight, sbY - 4);
    ctx.stroke();
    ctx.font = '700 9.5px Consolas, monospace';
    ctx.fillStyle = themeSpec.scaleBarText;
    ctx.textAlign = 'left';
    ctx.fillText(scaleBar.label, sbLeft + 1, sbY - 4);
    ctx.restore();

    ctx.restore();

    this.stats.lastFrameRenderMs = Number((performance.now() - frameT0).toFixed(2));

    // 实时同步指北针旋转角（每帧 144Hz）与节流/缩放实时文本角标更新
    this.stats.frameCount += 1;
    this._hzAccFrames += 1;
    if (!this._hzAccStartMs) this._hzAccStartMs = nowMs;
    if (nowMs - this._hzAccStartMs >= 500) {
      const hz = Math.round((this._hzAccFrames * 1000) / Math.max(1, nowMs - this._hzAccStartMs));
      this.stats.liveHz = Math.min(240, Math.max(1, hz));
      this._hzAccFrames = 0;
      this._hzAccStartMs = nowMs;
    }

    if (domRefs?.compassSvg) {
      const deg = ((-state.angle || 0) * 180) / Math.PI;
      domRefs.compassSvg.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    }
    if (domRefs?.compassBtn) {
      const absDeg = Math.abs((((state.angle || 0) * 180) / Math.PI) % 360);
      const normDeg = absDeg > 180 ? 360 - absDeg : absDeg;
      const isQuiet = normDeg < 1.2;
      domRefs.compassBtn.classList.toggle('is-north-quiet', isQuiet);
      domRefs.compassBtn.classList.toggle('is-rotated', !isQuiet);
    }
    if (nowMs - this._lastTextSyncMs >= 110) {
      this._lastTextSyncMs = nowMs;
      const rangeKm = vp.viewRangeM >= this.mapSpan - 40
        ? '9KM'
        : `${(vp.viewRangeM / 1000).toFixed(1)}KM`;
      const ratioTxt = (this.mapSpan / Math.max(1, vp.viewRangeM)).toFixed(1);
      if (domRefs?.modeLbl) {
        domRefs.modeLbl.textContent = `${rangeKm} · ${ratioTxt}×`;
      }
      if (domRefs?.hoverCoordEl && !domRefs.hoverCoordEl.dataset.hoverActive) {
        domRefs.hoverCoordEl.textContent = `${rangeKm} · ${ratioTxt}×`;
      }
      if (domRefs?.hintEl) {
        domRefs.hintEl.textContent = `(${cx.toFixed(0)}, ${cz.toFixed(0)}) · ${state.span.toFixed(0)}m`;
      }
      if (domRefs?.hzEl) {
        domRefs.hzEl.textContent = `${this.stats.liveHz}Hz 同步`;
      }
    }
  }
}
