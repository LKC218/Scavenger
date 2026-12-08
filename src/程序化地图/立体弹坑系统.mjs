/**
 * Scavenger 四层复合微缩沙盘立体弹坑系统（SCAV-69 · V2.1 三型武器分流 + 档位 2 黄金甜点版）
 *
 * 架构与视觉/性能特征：
 * - L0 广域外圈冲击焦痕继续交由 `地表血海画布.mjs` G 通道，本系统聚焦 0~1.0R 坑体结构并与外圈烟熏无缝融边；
 * - L1 贴地 6×6 细分圆盘 InstancedMesh（1 DC，512 槽 = 192 主区 + 320 轻区）：
 *   顶点直采现有 2m GPU `uHeightMap`（零额外高程显存，aBaseDeltaY 兼容 SCVP 桥面/路肩）+ 非均匀椭偏防复读，内置四点法线回退；
 *   构造期同步程序化烘焙 256×256×6（1536×256 RGBA8 = 1.5 MiB）三型武器独立图集，彻底替换旧 40× 实时 FBM 与白棉花/章鱼纹理：
 *     · #0/#1：自然泥草深碗翻土（2 档强非对称多瓣）；
 *     · #2/#3：硬化公路/跑道 Voronoi 多边形硬折发丝细裂 + 锯齿沥青断层破口（零白边、零粗黑触手、零规则圆环）；
 *     · #4/#5：30mm 机炮专属紧凑焦黑崩口（泥/沥青分离，零星芒、零白边）。
 *   片元按「档位 2 黄金甜点」执行距离与武器分级自适应 POM：
 *     · 30mm 机炮（320 槽）与战略高空（span > 520m）：1 采样快通道（零 POM / 零自阴影 / 零 L2 碎块）；
 *     · 火箭弹（中坑）与重型航弹（重坑，砸穿沥青露深暗路基）：近景（<=290m）4 步双向 POM + 2 步太阳定向自阴影 → 中远景 2+1 → 高空 1 采样；
 *     · 2m 路肩接缝（matMode=2）：POM 步进仅按主材质单采，命中点再双采混合，杜绝采样翻倍。
 * - L2 独立低模 3D 翻土脊 / 沾灰破碎沥青大板池（1 DC，1536 槽，不透明 depthWrite=true，零蓝白塑料反光）：
 *   与 `settledGorePool` 彻底解耦，按 `ownerCraterSlot + ownerGen` 与所属弹坑同生共死；
 *   重坑 10~14 块 / 中坑 6~8 块 / 轻坑 0 块，战略高空自动缩零剔除防 540p 亚像素闪烁。
 * - L3 0~6s 坑底暗红余烬裂纹（仅实时视野可见）与中/重坑初期极轻量余烟回调（复用既有烟雾池，0 新增 DC）。
 * - 渲染层级：独立挂载于主场景 Pass 1 `ScavengerGroundCraterRoot`（renderOrder=0, polygonOffset=(-2,-2)），
 *   严格位于地表血海（renderOrder=1, polygonOffset=(-3,-3)）之下，确保新血自然覆盖弹坑且静态弹坑不触发 Pass 2。
 * - 地表材质感知、禁区、权威迷雾（fog-of-war-v1）与距离优先 1.5s 软淘汰全保留。
 */

import { safeTerrainHeightAt } from './高度支撑.mjs';
import { HORDE_TERRAIN_RULES } from './尸群/尸群契约.mjs';

export const STEREO_CRATER_VERSION = '2.2-v2-faithful';
export const MAJOR_CRATER_SLOTS = 192;
export const LIGHT_CRATER_SLOTS = 320;
export const MAX_CRATERS = MAJOR_CRATER_SLOTS + LIGHT_CRATER_SLOTS; // 512
export const MAX_CRATER_RUBBLE = 1536;

// 主区预留 16 个软淘汰过渡槽：活跃非淘汰重/中坑达 176 时即对最远且最老者启动 1.5s 软淡出，杜绝满槽 1 帧闪没
const MAJOR_SOFT_EVICT_THRESHOLD = MAJOR_CRATER_SLOTS - 16;
const LIGHT_SOFT_EVICT_THRESHOLD = LIGHT_CRATER_SLOTS - 24;
const SOFT_EVICT_DURATION_SEC = 1.5;
const GROUND_H = 0.58;

const DEFAULT_MAP_BOUNDS = Object.freeze({
  minX: -4425,
  maxX: 4575,
  minZ: -4150,
  maxZ: 4850,
  minH: -40,
  maxH: 120,
});

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function fract(x) {
  return x - Math.floor(x);
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash11(p) {
  const s = Math.sin(p * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function hash2Int(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function vNoise2(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2Int(ix, iy, seed);
  const b = hash2Int(ix + 1, iy, seed);
  const c = hash2Int(ix, iy + 1, seed);
  const d = hash2Int(ix + 1, iy + 1, seed);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

function fbm2(x, y, seed, oct = 4) {
  let acc = 0;
  let amp = 0.52;
  let freq = 1.0;
  for (let i = 0; i < oct; i += 1) {
    acc += vNoise2(x * freq, y * freq, seed + i * 31) * amp;
    freq *= 2.04;
    amp *= 0.48;
  }
  return acc;
}

/**
 * 2D Voronoi 多边形碎裂查询（构造期烘焙专用，运行期零调用）：
 * 输出 edgeDist（直折硬角多边形裂纹距）与 cellRnd（离散破碎板块随机权重）。
 */
function voronoi2D(x, y, seed, out) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let d1 = 99;
  let d2 = 99;
  let bestRnd = 0;
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const cx = ix + dx;
      const cy = iy + dz;
      const jx = cx + 0.14 + hash2Int(cx, cy, seed) * 0.72;
      const jy = cy + 0.14 + hash2Int(cx, cy, seed + 53) * 0.72;
      const dist = Math.hypot(x - jx, y - jy);
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
        bestRnd = hash2Int(cx, cy, seed + 131);
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }
  out.edgeDist = (d2 - d1) * 0.5;
  out.cellRnd = bestRnd;
}

/**
 * 同步程序化烘焙 256×256×6（1536×256 RGBA8 = 1.5 MiB）三型武器独立弹坑图集：
 * - #0/#1：自然泥草深碗翻土（2 档强非对称多瓣）
 * - #2/#3：硬化公路/跑道 Voronoi 多边形硬折发丝细裂 + 锯齿沥青断层破口（零白边、零章鱼腿、零正圆环）
 * - #4：30mm 机炮泥地紧凑崩坑
 * - #5：30mm 机炮沥青专属焦黑小崩口（零星芒、零白边）
 */
function createProceduralCraterAtlas(THREE) {
  const tile = 256;
  const tiles = 6;
  const width = tile * tiles;
  const height = tile;
  const rgba = new Uint8Array(width * height * 4);
  const hBuf = new Float32Array(tile * tile);
  const aBuf = new Float32Array(tile * tile);
  const v1 = { edgeDist: 0, cellRnd: 0 };
  const v2 = { edgeDist: 0, cellRnd: 0 };

  for (let t = 0; t < tiles; t += 1) {
    const seed = 313 + t * 1307;

    for (let py = 0; py < tile; py += 1) {
      const ny = ((py + 0.5) / tile) * 2 - 1;
      for (let px = 0; px < tile; px += 1) {
        const nx = ((px + 0.5) / tile) * 2 - 1;
        const r = Math.hypot(nx, ny);
        const ang = Math.atan2(ny, nx);
        const idx = py * tile + px;

        if (t === 0 || t === 1) {
          // === #0/#1 自然泥草深碗翻土（强非对称多瓣） ===
          const nLow = fbm2(nx * 2.5 + t * 5.1, ny * 2.5 - t * 3.7, seed, 4);
          const nMid = fbm2(nx * 6.4 - 2.3, ny * 6.4 + 4.1, seed + 29, 3);
          const nHi = fbm2(nx * 15.5 + 1.1, ny * 15.5 - 6.2, seed + 71, 2);
          const lobe = Math.sin(ang * (t === 0 ? 3 : 2) + nLow * 2.2) * 0.08
            + Math.cos(ang * (t === 0 ? 5 : 4) - 1.3) * 0.05;
          const warpR = r + (nLow - 0.5) * 0.24 + lobe + (nMid - 0.5) * 0.06;

          const pitT = 1.0 - smoothstep(0.08, 0.54, warpR);
          const pitDepth = Math.pow(pitT, 0.80) * 0.50;
          const rimUp = smoothstep(0.36, 0.56, warpR) * (1.0 - smoothstep(0.58, 0.90, warpR));
          const rimH = rimUp * (0.19 + 0.18 * nMid);
          const grit = (nHi - 0.5) * 0.055 * (1.0 - smoothstep(0.75, 0.96, r));

          const h = GROUND_H + (-pitDepth + rimH + grit) * (1.0 - smoothstep(0.84, 0.985, r));
          const emberCrack = (1.0 - smoothstep(0.0, 0.10, Math.abs(nMid - 0.5))) * smoothstep(0.52, 0.12, warpR);

          hBuf[idx] = clamp(h, 0.03, 0.98);
          aBuf[idx] = clamp(emberCrack * 0.85, 0, 1);
        } else if (t === 2 || t === 3) {
          // === #2/#3 写实碎沥青 / 混凝土 Voronoi 折面破口（零白棉花、零黑章鱼、零规则圆环） ===
          const nLow = fbm2(nx * 2.6 + t * 4.7, ny * 2.6 - t * 2.9, seed, 3);
          const nMid = fbm2(nx * 7.8 + 1.3, ny * 7.8 - 3.5, seed + 37, 3);
          const nGrit = fbm2(nx * 20.0 - 4.1, ny * 20.0 + 2.7, seed + 83, 2);

          const jx = (nMid - 0.5) * 0.14 + (nGrit - 0.5) * 0.05;
          const jy = (fbm2(nx * 7.8 - 5.1, ny * 7.8 + 1.9, seed + 59, 3) - 0.5) * 0.14 + (nGrit - 0.5) * 0.05;
          const vScale = t === 2 ? 3.5 : 4.2;
          voronoi2D(nx * vScale + 4.3 + jx, ny * vScale + 2.7 + jy, seed + 101, v1);
          voronoi2D(nx * (vScale * 1.9) - 2.1 + jx * 0.7, ny * (vScale * 1.9) + 5.4 + jy * 0.7, seed + 211, v2);

          // 沿 Voronoi 板块断裂的非对称多瓣破口轮廓
          const asym = (nLow - 0.5) * 0.24 + (v1.cellRnd - 0.5) * 0.16 + Math.cos(ang * (t === 2 ? 3 : 2) + t) * 0.07;
          const breachR = r + asym;

          const coreT = 1.0 - smoothstep(0.10, 0.44, breachR);
          const spallShelf = 1.0 - smoothstep(0.42, 0.56, breachR);
          const pitDepth = Math.pow(coreT, 0.85) * 0.36 + spallShelf * 0.11;

          // 离散板块局部微翘（绝不画整圈亮白胖边）
          const slabZone = smoothstep(0.42, 0.54, breachR) * (1.0 - smoothstep(0.60, 0.78, breachR));
          const slabLift = slabZone * (v1.cellRnd > 0.42 ? (0.045 + 0.075 * v1.cellRnd) : 0.015);

          // 发丝级 Voronoi 硬折多边形裂纹（宽 0.004~0.022，按方位非对称自然衰减）
          const crackLobe = smoothstep(0.28, 0.72, nLow);
          const crackReach = (1.0 - smoothstep(0.46, 0.84 + crackLobe * 0.10, r)) * smoothstep(0.22, 0.42, breachR);
          const primaryCrack = (1.0 - smoothstep(0.004, 0.022, v1.edgeDist)) * crackReach;
          const microCrack = (1.0 - smoothstep(0.003, 0.016, v2.edgeDist)) * (1.0 - smoothstep(0.40, 0.66, breachR)) * 0.65;
          const crackMask = Math.max(primaryCrack, microCrack);

          const rubbleFloor = (nGrit - 0.5) * 0.065 * spallShelf + (nMid - 0.5) * 0.045 * coreT;
          const h = GROUND_H + (-pitDepth + slabLift - crackMask * 0.055 + rubbleFloor) * (1.0 - smoothstep(0.84, 0.985, r));
          const coreFissure = (1.0 - smoothstep(0.004, 0.032, v2.edgeDist)) * coreT;

          hBuf[idx] = clamp(h, 0.04, 0.96);
          aBuf[idx] = clamp(crackMask * 0.72 + coreFissure * 0.90, 0, 1);
        } else {
          // === #4 (机炮泥点) / #5 (机炮沥青崩口)：对标 V002 饱满焦黑碎沥青崩口 + 锐利断茬微裂，零星芒零白边 ===
          const isAsphalt = t === 5;
          const n1 = fbm2(nx * 4.2 + t * 3.1, ny * 4.2 - 2.4, seed, 3);
          const n2 = fbm2(nx * 13.5 - 1.7, ny * 13.5 + 4.3, seed + 47, 2);
          voronoi2D(nx * 4.6 + 2.1, ny * 4.6 - 1.7, seed + 89, v1);

          const er = Math.hypot(nx * 0.86, ny * 1.18);
          const chipR = er + (n1 - 0.5) * 0.28 + (v1.cellRnd - 0.5) * 0.18;

          const chipCore = 1.0 - smoothstep(0.18, 0.62, chipR);
          const chipRim = smoothstep(0.46, 0.64, chipR) * (1.0 - smoothstep(0.66, 0.84, chipR));
          const depth = chipCore * (isAsphalt ? 0.32 : 0.38);
          const rimH = chipRim * (isAsphalt ? 0.065 : 0.12) * (0.55 + 0.45 * n2);
          const microChip = (1.0 - smoothstep(0.005, 0.026, v1.edgeDist)) * smoothstep(0.80, 0.34, chipR) * (isAsphalt ? 0.62 : 0.28);
          const specks = smoothstep(0.66, 0.88, n2) * (1.0 - smoothstep(0.55, 0.94, er)) * 0.38;

          const h = GROUND_H + (-depth + rimH - microChip * 0.045 + (n2 - 0.5) * 0.045 * chipCore) * (1.0 - smoothstep(0.84, 0.985, er));
          hBuf[idx] = clamp(h, 0.06, 0.94);
          aBuf[idx] = clamp(chipCore * 0.82 + microChip + specks, 0, 1);
        }
      }
    }

    // 切线空间法线打包入 G/B 通道
    const normScale = (t === 2 || t === 3) ? 8.0 : (t >= 4 ? 9.5 : 8.2);
    for (let py = 0; py < tile; py += 1) {
      const y0 = Math.max(0, py - 1);
      const y1 = Math.min(tile - 1, py + 1);
      for (let px = 0; px < tile; px += 1) {
        const x0 = Math.max(0, px - 1);
        const x1 = Math.min(tile - 1, px + 1);
        const hL = hBuf[py * tile + x0];
        const hR = hBuf[py * tile + x1];
        const hD = hBuf[y0 * tile + px];
        const hU = hBuf[y1 * tile + px];
        const dx = (hL - hR) * normScale;
        const dz = (hD - hU) * normScale;
        const invLen = 1.0 / Math.hypot(dx, 1.0, dz);
        const nx = dx * invLen;
        const nz = dz * invLen;

        const dst = (py * width + t * tile + px) * 4;
        rgba[dst] = Math.round(hBuf[py * tile + px] * 255);
        rgba[dst + 1] = Math.round((nx * 0.5 + 0.5) * 255);
        rgba[dst + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        rgba[dst + 3] = Math.round(aBuf[py * tile + px] * 255);
      }
    }
  }

  const tex = new THREE.DataTexture(rgba, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 构建 6×6 椭圆映射圆盘 BufferGeometry（严格匹配 2m 高度场采样率，零外角空像素）。
 */
function createSubdividedCraterDiscGeometry(THREE, segments = 6) {
  const n = Math.max(2, segments | 0);
  const stride = n + 1;
  const vertCount = stride * stride;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  let vi = 0;
  let ui = 0;
  for (let iz = 0; iz <= n; iz += 1) {
    const sz = (iz / n) * 2 - 1;
    for (let ix = 0; ix <= n; ix += 1) {
      const sx = (ix / n) * 2 - 1;
      const dx = sx * Math.sqrt(Math.max(0, 1.0 - 0.5 * sz * sz));
      const dz = sz * Math.sqrt(Math.max(0, 1.0 - 0.5 * sx * sx));
      positions[vi] = dx;
      positions[vi + 1] = 0;
      positions[vi + 2] = dz;
      vi += 3;
      uvs[ui] = dx * 0.5 + 0.5;
      uvs[ui + 1] = dz * 0.5 + 0.5;
      ui += 2;
    }
  }

  const indices = new Uint16Array(n * n * 6);
  let ii = 0;
  for (let iz = 0; iz < n; iz += 1) {
    for (let ix = 0; ix < n; ix += 1) {
      const a = iz * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices[ii] = a;
      indices[ii + 1] = c;
      indices[ii + 2] = b;
      indices[ii + 3] = b;
      indices[ii + 4] = c;
      indices[ii + 5] = d;
      ii += 6;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * 构建 L2 扁平宽顶 5 边破碎沥青板 / 低矮翻土块（对标 V002 宽顶折面，15 三角形，底部深 AO 0.28 → 顶面 0.96~1.0）。
 */
function createFacetedRubbleGeometry(THREE) {
  const sides = 5;
  const bot = [];
  const top = [];
  for (let i = 0; i < sides; i += 1) {
    const a = (i / sides) * Math.PI * 2 + (hash2Int(i, 19, 3) - 0.5) * 0.48;
    const rB = 0.72 + hash2Int(i, 19, 17) * 0.52;
    const rT = rB * (0.85 + hash2Int(i, 19, 29) * 0.15);
    const hJ = 0.86 + hash2Int(i, 19, 43) * 0.24;
    bot.push([Math.cos(a) * rB, -0.45, Math.sin(a) * rB]);
    top.push([Math.cos(a + 0.10) * rT, hJ, Math.sin(a + 0.10) * rT]);
  }
  const peak = [0.02, 1.02, -0.02];

  const pos = [];
  const norm = [];
  const ao = [];
  const emitTri = (p0, p1, p2, a0, a1, a2) => {
    const ux = p1[0] - p0[0];
    const uy = p1[1] - p0[1];
    const uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0];
    const vy = p2[1] - p0[1];
    const vz = p2[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    ao.push(a0, a1, a2);
  };

  for (let i = 0; i < sides; i += 1) {
    const j = (i + 1) % sides;
    emitTri(bot[i], top[i], top[j], 0.28, 0.84, 0.84);
    emitTri(bot[i], top[j], bot[j], 0.28, 0.84, 0.28);
    emitTri(top[i], peak, top[j], 0.96, 1.0, 0.96);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(norm), 3));
  geo.setAttribute('aVertexAo', new THREE.BufferAttribute(new Float32Array(ao), 1));
  return geo;
}

function createDummyDataTex(THREE, r, g, b, a) {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

const GLSL_TONEMAP_CRATER = /* glsl */`
  vec3 crAcesToneMap(vec3 x) {
    x *= 1.05;
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }
  vec4 finalizeCraterColor(vec3 linCol, float alpha, float linearOut) {
    if (linearOut > 0.5) return vec4(linCol, alpha);
    vec3 mapped = crAcesToneMap(max(linCol, vec3(0.0)));
    return vec4(pow(mapped, vec3(1.0 / 2.2)), alpha);
  }
`;

export class StereoCraterSystem {
  constructor({
    THREE,
    scene,
    terrainSupport = null,
    physicsEngine = null,
    packedHeightRef = null,
    mapBounds = null,
    linearOutput = false,
    sunDir = null,
    onEmitEmberSmoke = null,
  }) {
    if (!THREE || !scene) {
      throw new Error('StereoCraterSystem 需要有效的 THREE 与 scene 实例');
    }
    this.THREE = THREE;
    this.scene = scene;
    this.terrainSupport = terrainSupport;
    this.physicsEngine = physicsEngine;
    this.onEmitEmberSmoke = typeof onEmitEmberSmoke === 'function' ? onEmitEmberSmoke : null;

    this.version = STEREO_CRATER_VERSION;
    this.linearOutput = Boolean(linearOutput);
    this.pomEnabled = true;
    this.pomScale = 0.18;
    this.l2Enabled = true;
    this.spanMeters = 260;
    this.composerFogActive = false;
    this._disposed = false;

    this._sunDir = sunDir
      ? new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize()
      : new THREE.Vector3(-0.96, 1.32, 0.58).normalize();
    this._camFocusPos = new THREE.Vector3(0, 0, 85);
    this._camPos = new THREE.Vector3(0, 180, 240);
    this._frustum = new THREE.Frustum();
    this._projScreenMat = new THREE.Matrix4();
    this._cullSphere = new THREE.Sphere();
    this._hasCameraFrustum = false;

    // 复用临时对象（热路径零 GC）
    this._mat4 = new THREE.Matrix4();
    this._quat = new THREE.Quaternion();
    this._euler = new THREE.Euler();
    this._pos = new THREE.Vector3();
    this._scale = new THREE.Vector3();
    this._queryOut = {
      state: 'unsupported',
      supported: false,
      y: NaN,
      height: NaN,
      role: 1,
      normalY: 1,
      waterHeight: NaN,
      waterDepth: 0,
      isWater: false,
    };

    const mb = mapBounds || terrainSupport?.hf || DEFAULT_MAP_BOUNDS;
    this._mapBounds = {
      minX: Number.isFinite(mb.minX) ? mb.minX : DEFAULT_MAP_BOUNDS.minX,
      maxX: Number.isFinite(mb.maxX) ? mb.maxX : DEFAULT_MAP_BOUNDS.maxX,
      minZ: Number.isFinite(mb.minZ) ? mb.minZ : DEFAULT_MAP_BOUNDS.minZ,
      maxZ: Number.isFinite(mb.maxZ) ? mb.maxZ : DEFAULT_MAP_BOUNDS.maxZ,
      minH: Number.isFinite(mb.minH) ? mb.minH : DEFAULT_MAP_BOUNDS.minH,
      maxH: Number.isFinite(mb.maxH) ? mb.maxH : DEFAULT_MAP_BOUNDS.maxH,
    };

    // 独立挂于主场景 Pass 1 的地表弹坑根节点（与 vfxRoot 分离：确保在血海下方渲染且不触发 Pass 2）
    this.groundCraterRoot = new THREE.Group();
    this.groundCraterRoot.name = 'ScavengerGroundCraterRoot';
    this.scene.add(this.groundCraterRoot);

    // 同步程序化烘焙 256×256×6（1.5 MiB）三型武器弹坑图集 + 兜底 1x1 占位贴图
    this._atlasTex = createProceduralCraterAtlas(THREE);
    this._dummyHeightTex = createDummyDataTex(THREE, 0, 0, 255, 1);
    this._dummyFogTex = createDummyDataTex(THREE, 255, 255, 0, 255);
    this._fogTex = null;
    this._fogW = 0;
    this._fogH = 0;
    this._fogVer = -1;
    this._hasHeightMap = false;

    // 共享 Uniforms（craterPool + rubblePool 同步联动）
    this._sharedUniforms = {
      uAtlas: { value: this._atlasTex },
      uHeightMap: { value: this._dummyHeightTex },
      uHeightTexSize: { value: new THREE.Vector2(1, 1) },
      uMapBounds: {
        value: new THREE.Vector4(
          this._mapBounds.minX,
          this._mapBounds.minZ,
          Math.max(1, this._mapBounds.maxX - this._mapBounds.minX),
          Math.max(1, this._mapBounds.maxZ - this._mapBounds.minZ),
        ),
      },
      uHeightRange: {
        value: new THREE.Vector2(
          this._mapBounds.minH,
          Math.max(1, this._mapBounds.maxH - this._mapBounds.minH),
        ),
      },
      uHasHeightMap: { value: 0.0 },
      uSunDir: { value: this._sunDir.clone() },
      uLinearOutput: { value: this.linearOutput ? 1.0 : 0.0 },
      uCameraSpan: { value: this.spanMeters },
      uPomScale: { value: this.pomScale },
      uFogTex: { value: this._dummyFogTex },
      uFogBounds: {
        value: new THREE.Vector4(
          this._mapBounds.minX,
          this._mapBounds.minZ,
          Math.max(1, this._mapBounds.maxX - this._mapBounds.minX),
          Math.max(1, this._mapBounds.maxZ - this._mapBounds.minZ),
        ),
      },
      uFogEnabled: { value: 0.0 },
      uFogComposerActive: { value: 0.0 },
    };

    // 弹坑 512 槽位状态（0..191 主区中/重坑，192..511 轻弹点区）
    this._craterSlots = Array.from({ length: MAX_CRATERS }, (_, idx) => ({
      slotIdx: idx,
      active: false,
      gen: 0,
      x: 0,
      y: 0,
      z: 0,
      radius: 4.0,
      rotY: 0,
      seed: 0,
      variant: 0,
      tier: 0,          // 0=30mm机炮轻弹点, 1=火箭弹/中爆, 2=2000磅重型航弹
      matMode: 0,       // 0=mud, 1=concrete/asphalt, 2=2m-road-blend
      ageSec: 0,
      maxLifeSec: 60.0, // Infinity 表示持久重弹坑
      evicting: false,
      evictElapsed: 0,
      evictFade: 1.0,
      baseDeltaY: 0,
      normalX: 0,
      normalZ: 0,
      smokeEmitted: 0,
      nextSmokeSec: 0.8,
      createdSeq: 0,
    }));
    this._createdSeqCounter = 0;
    this._craterDirty = false;

    // L2 独立 3D 翻土脊 / 沾灰破碎沥青大板 1536 槽位（按 ownerCraterSlot + ownerGen 绑定）
    this._rubbleSlots = Array.from({ length: MAX_CRATER_RUBBLE }, () => ({
      active: false,
      ownerSlot: -1,
      ownerGen: 0,
      x: 0,
      y: 0,
      z: 0,
      sx: 0.4,
      sy: 0.14,
      sz: 0.28,
      yaw: 0,
      pitch: 0,
      roll: 0,
      matType: 0,       // 0=mud clod, 1=broken asphalt slab
      shade: 1.0,
      evictFade: 1.0,
      minShowSpan: 480,
    }));
    this._rubbleCursor = 0;
    this._rubbleDirty = false;
    this._craterZoneVersion = 1;
    this._grassZoneDistBuf = new Float32Array(32);
    this._grassZoneIdxBuf = new Int32Array(32);

    // 遥测计数
    this._activeCraterCount = 0;
    this._activeMajorCraterCount = 0;
    this._activeLightCraterCount = 0;
    this._activeRubbleCount = 0;
    this._dedupedCraterCount = 0;
    this._waterBlockedCount = 0;
    this._buildingBlockedCount = 0;
    this._buildingShrunkCount = 0;
    this._softEvictedCount = 0;
    this._materialCounts = { mud: 0, concrete: 0, mixed: 0 };

    this._initCraterPool();
    this._initRubblePool();

    if (packedHeightRef) {
      this.setPackedHeightTexture(packedHeightRef, this._mapBounds);
    }
  }

  _initCraterPool() {
    const { THREE } = this;
    const geo = createSubdividedCraterDiscGeometry(THREE, 8);

    const aGeo = new Float32Array(MAX_CRATERS * 4);
    const aMeta = new Float32Array(MAX_CRATERS * 4);
    const aBase = new Float32Array(MAX_CRATERS * 4);
    this._craterAttrGeo = new THREE.InstancedBufferAttribute(aGeo, 4).setUsage(THREE.DynamicDrawUsage);
    this._craterAttrMeta = new THREE.InstancedBufferAttribute(aMeta, 4).setUsage(THREE.DynamicDrawUsage);
    this._craterAttrBase = new THREE.InstancedBufferAttribute(aBase, 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aCraterGeo', this._craterAttrGeo);
    geo.setAttribute('aCraterMeta', this._craterAttrMeta);
    geo.setAttribute('aCraterBase', this._craterAttrBase);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: this._sharedUniforms,
      vertexShader: /* glsl */`
        attribute vec4 aCraterGeo;  // x=cx, y=cz, z=radius, w=rotY
        attribute vec4 aCraterMeta; // x=ageSec, y=evictFade, z=matMode, w=tier*2 + variant (0/1=light, 2/3=medium, 4/5=heavy)
        attribute vec4 aCraterBase; // x=baseDeltaY, y=fallbackGroundY, z=fallbackNx, w=fallbackNz

        uniform sampler2D uHeightMap;
        uniform vec2 uHeightTexSize;
        uniform vec4 uMapBounds;
        uniform vec2 uHeightRange;
        uniform float uHasHeightMap;

        varying vec2 vLocal;
        varying float vOuterScale;
        varying vec3 vWPos;
        varying vec3 vNormal;
        varying vec3 vTanX;
        varying vec3 vTanZ;
        varying vec4 vMeta;
        varying vec2 vCenterXZ;

        float decodeHeightAt(vec2 worldXZ) {
          vec2 uv = clamp((worldXZ - uMapBounds.xy) / uMapBounds.zw, 0.0, 1.0);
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
          float code = floor(aCraterMeta.w + 0.5);
          float tier = floor(code * 0.5);
          // 单 DrawCall 集成 L0 柔和辐射烟熏底衬（重坑 2.05R、中坑 1.62R、30mm 机炮 1.72R 对标 V002 冲击烟晕），始终严格位于 L1 坑体之下
          float outerScale = (tier > 1.5) ? 2.05 : ((tier > 0.5) ? 1.62 : 1.72);
          vec2 localP = position.xz * outerScale;
          vLocal = localP;
          vOuterScale = outerScale;
          vMeta = aCraterMeta;
          vCenterXZ = aCraterGeo.xy;

          float rad = aCraterGeo.z;
          // 确定性非均匀椭偏纵横比（0.86..1.16），彻底消灭连发火箭/机炮盖章感，零额外缓冲开销
          float ellip = mix(0.86, 1.16, fract(abs(aCraterGeo.w) * 3.71 + abs(aCraterGeo.x) * 0.13));
          vec2 scaledLocal = vec2(localP.x * ellip, localP.y / ellip);
          float c = cos(aCraterGeo.w);
          float s = sin(aCraterGeo.w);
          vec2 rotP = vec2(scaledLocal.x * c - scaledLocal.y * s, scaledLocal.x * s + scaledLocal.y * c);
          vec2 wXZ = aCraterGeo.xy + rotP * rad;

          float wy;
          vec3 N;
          if (uHasHeightMap > 0.5) {
            float hC = decodeHeightAt(wXZ);
            float hL = decodeHeightAt(wXZ + vec2(-2.0, 0.0));
            float hR = decodeHeightAt(wXZ + vec2(2.0, 0.0));
            float hD = decodeHeightAt(wXZ + vec2(0.0, -2.0));
            float hU = decodeHeightAt(wXZ + vec2(0.0, 2.0));
            wy = hC + aCraterBase.x + 0.036;
            N = normalize(vec3(hL - hR, 4.0, hD - hU));
          } else {
            float nx = aCraterBase.z;
            float nz = aCraterBase.w;
            float ny = sqrt(max(0.08, 1.0 - clamp(nx * nx + nz * nz, 0.0, 0.92)));
            N = normalize(vec3(nx, ny, nz));
            vec2 dXZ = wXZ - aCraterGeo.xy;
            wy = aCraterBase.y - (dXZ.x * nx + dXZ.y * nz) / ny + 0.048;
          }

          vec3 rawT = vec3(c, 0.0, s);
          vec3 T = normalize(rawT - N * dot(rawT, N));
          vec3 B = normalize(cross(N, T));
          vWPos = vec3(wXZ.x, wy, wXZ.y);
          vNormal = N;
          vTanX = T;
          vTanZ = B;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWPos, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform sampler2D uAtlas;
        uniform sampler2D uHeightMap;
        uniform vec2 uHeightTexSize;
        uniform vec4 uMapBounds;
        uniform float uHasHeightMap;
        uniform vec3 uSunDir;
        uniform float uLinearOutput;
        uniform float uCameraSpan;
        uniform float uPomScale;
        uniform sampler2D uFogTex;
        uniform vec4 uFogBounds;
        uniform float uFogEnabled;
        uniform float uFogComposerActive;

        varying vec2 vLocal;
        varying float vOuterScale;
        varying vec3 vWPos;
        varying vec3 vNormal;
        varying vec3 vTanX;
        varying vec3 vTanZ;
        varying vec4 vMeta;
        varying vec2 vCenterXZ;

        ${GLSL_TONEMAP_CRATER}

        const float GROUND_H = 0.58;

        float hash21(vec2 p) {
          p = fract(p * vec2(234.34, 435.345));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        float vNoiseSimple(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        vec4 sampleTile6(vec2 uv, float tileIdx) {
          vec2 cuv = clamp(uv, vec2(0.004), vec2(0.996));
          float u = (tileIdx + cuv.x) / 6.0;
          return texture2D(uAtlas, vec2(u, cuv.y));
        }

        // 2m 路肩接缝道面掩码（与 程序化地形.mjs 同源，0=自然泥草，1=硬化路面）
        float sampleConcreteBlend2m(vec2 worldXZ) {
          if (uHasHeightMap < 0.5) return 0.5;
          vec2 uv = clamp((worldXZ - uMapBounds.xy) / uMapBounds.zw, 0.0, 1.0);
          vec2 texel = uv * (uHeightTexSize - 1.0);
          vec2 i0 = floor(texel);
          vec2 f = texel - i0;
          vec2 i1 = min(i0 + 1.0, uHeightTexSize - 1.0);
          float r00 = floor(texture2D(uHeightMap, (i0 + 0.5) / uHeightTexSize).a * 255.0 + 0.5);
          float r10 = floor(texture2D(uHeightMap, (vec2(i1.x, i0.y) + 0.5) / uHeightTexSize).a * 255.0 + 0.5);
          float r01 = floor(texture2D(uHeightMap, (vec2(i0.x, i1.y) + 0.5) / uHeightTexSize).a * 255.0 + 0.5);
          float r11 = floor(texture2D(uHeightMap, (i1 + 0.5) / uHeightTexSize).a * 255.0 + 0.5);
          float c00 = (r00 >= 1.5 && r00 <= 3.5) ? 1.0 : 0.0;
          float c10 = (r10 >= 1.5 && r10 <= 3.5) ? 1.0 : 0.0;
          float c01 = (r01 >= 1.5 && r01 <= 3.5) ? 1.0 : 0.0;
          float c11 = (r11 >= 1.5 && r11 <= 3.5) ? 1.0 : 0.0;
          return mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y);
        }

        // V2.2 同源 L0 柔和外圈辐射烟熏（复刻 V002.html progL0Scorch，无硬刺、严格垫在 L1 坑底之下）
        float evalSoftL0ScorchAlpha(vec2 pOuter, float rOuter, float seed, float strength) {
          if (rOuter >= 0.992 || strength <= 0.01) return 0.0;
          float ang = atan(pOuter.y, pOuter.x);
          float n1 = vNoiseSimple(pOuter * 3.4 + vec2(seed * 3.7, -seed * 2.3));
          float n2 = vNoiseSimple(pOuter * 7.2 - vec2(seed * 1.9, seed * 4.1));
          float ray1 = smoothstep(0.32, 0.92, 0.5 + 0.5 * sin(ang * 9.0 + seed * 7.0 + n1 * 2.2));
          float ray2 = smoothstep(0.42, 0.95, 0.5 + 0.5 * cos(ang * 15.0 - seed * 11.0 + n2 * 1.1));
          float rays = max(ray1 * 0.72, ray2 * 0.54) * (1.0 - smoothstep(0.22, 0.98, rOuter));
          float coreSmoke = (1.0 - smoothstep(0.26, 0.80, rOuter + (n1 * 0.65 + n2 * 0.35 - 0.5) * 0.24)) * 0.62;
          return clamp((rays * 0.48 + coreSmoke) * strength, 0.0, 0.52);
        }

        void main() {
          vec2 pOuter = vLocal / max(vOuterScale, 1.0);
          float rOuter = length(pOuter);
          if (rOuter > 0.992) discard;

          float r0 = length(vLocal);
          float ageSec = vMeta.x;
          float evictFade = vMeta.y;
          if (evictFade < 0.015) discard;

          // 权威战争迷雾（fog-of-war-v1）：未探索区彻底隐藏，已探索区保留历史弹坑
          float liveVis = 1.0;
          if (uFogEnabled > 0.5) {
            vec2 fogUv = clamp((vWPos.xz - uFogBounds.xy) / uFogBounds.zw, 0.0, 1.0);
            vec4 fogS = texture2D(uFogTex, fogUv);
            liveVis = fogS.r;
            if (fogS.g < 0.15) discard;
          }

          float matMode = vMeta.z;
          float code = floor(vMeta.w + 0.5);
          float tier = floor(code * 0.5);        // 0=30mm机炮, 1=火箭弹/中爆, 2=2000磅重型航弹
          float variant = mod(code, 2.0);        // 0 或 1
          float isHeavy = step(1.5, tier);
          float scorchSeed = fract(abs(vCenterXZ.x * 0.073 + vCenterXZ.y * 0.137));

          // === L0 外圈柔和辐射烟熏（严格作为 L1 下垫层；30mm 机炮补足对标 V002 的轻盈放射冲击烟晕） ===
          float l0LodFade = (tier < 0.5) ? (1.0 - smoothstep(420.0, 760.0, uCameraSpan)) : 1.0;
          float l0Str = (tier > 1.5) ? 0.86 : ((tier > 0.5) ? 0.46 : 0.42);
          float l0Alpha = evalSoftL0ScorchAlpha(pOuter, rOuter, scorchSeed, l0Str) * evictFade * l0LodFade;
          vec3 l0Lit = vec3(0.018, 0.017, 0.016);

          float l1Alpha = 0.0;
          vec3 l1Lit = vec3(0.0);

          if (r0 < 0.992) {
            float concBlend = 0.0;
            if (matMode > 1.5) concBlend = sampleConcreteBlend2m(vWPos.xz);
            else if (matMode > 0.5) concBlend = 1.0;

            vec2 baseUv = vLocal * 0.5 + 0.5;
            vec3 N = normalize(vNormal);
            vec3 T = normalize(vTanX);
            vec3 B = normalize(vTanZ);
            vec3 V = normalize(cameraPosition - vWPos);
            vec3 safeSun = length(uSunDir) > 1e-4 ? normalize(uSunDir) : normalize(vec3(-0.96, 1.32, 0.58));

            if (tier < 0.5) {
              // === 分支 A：30mm 机炮专属紧凑崩口（#4 泥 / #5 沥青，1 采样快通道 + 镜像变体去复读，对标 V002 图2） ===
              if (l0LodFade >= 0.03) {
                float chipTile = (concBlend >= 0.5) ? 5.0 : 4.0;
                vec2 chipUv = (variant > 0.5) ? vec2(1.0 - baseUv.x, baseUv.y) : baseUv;
                vec4 s = sampleTile6(chipUv, chipTile);
                float hVal = s.r;
                float chipMask = s.a;
                float nx = (s.g * 2.0 - 1.0) * (variant > 0.5 ? -0.95 : 0.95) * evictFade;
                float nz = (s.b * 2.0 - 1.0) * 0.95 * evictFade;
                vec3 surfN = normalize(T * nx + B * nz + N * sqrt(max(0.10, 1.0 - clamp(nx * nx + nz * nz, 0.0, 0.90))));

                float ndl = max(dot(surfN, safeSun), 0.0);
                float cavity = mix(0.22, 1.05, smoothstep(0.16, 0.62, hVal));
                vec3 hemi = vec3(0.16, 0.19, 0.22) * cavity;
                vec3 sunCol = vec3(1.0, 0.875, 0.682) * 2.35;

                float pit = 1.0 - smoothstep(0.24, 0.58, hVal);
                float deepPit = 1.0 - smoothstep(0.16, 0.42, hVal);
                float rimChisel = smoothstep(0.56, 0.70, hVal) * 0.78 + clamp(length(vec2(nx, nz)), 0.0, 1.0) * 0.42;
                float grain = vNoiseSimple(vWPos.xz * 12.0 + vCenterXZ * 0.3);

                vec3 asphaltChip = mix(vec3(0.088, 0.082, 0.074), vec3(0.156, 0.148, 0.135), clamp(rimChisel, 0.0, 1.0));
                asphaltChip = mix(asphaltChip, vec3(0.032, 0.030, 0.028), pit * 0.88);
                asphaltChip = mix(asphaltChip, vec3(0.013, 0.012, 0.011), deepPit * 0.86);
                asphaltChip *= (0.84 + 0.32 * grain);

                vec3 mudChip = mix(vec3(0.102, 0.074, 0.048), vec3(0.018, 0.014, 0.011), pit * 0.90) * (0.85 + 0.30 * grain);
                vec3 alb = mix(mudChip, asphaltChip, concBlend);
                l1Lit = alb * (hemi * 0.88 + sunCol * ndl);
                l1Alpha = clamp((pit * 1.25 + chipMask * 0.68) * (1.0 - smoothstep(0.72, 0.96, r0)), 0.0, 0.94) * evictFade * l0LodFade;
              }
            } else {
              // === 分支 B：火箭弹（tier=1）& 2000磅重型航弹（tier=2）—— 档位 2 黄金甜点自适应 POM ===
              float primaryTile = (concBlend >= 0.5 ? 2.0 : 0.0) + variant;
              float distPomWeight = 1.0 - smoothstep(420.0, 520.0, uCameraSpan);
              float edgeFade = 1.0 - smoothstep(0.76, 0.96, r0);
              float tierDepth = mix(0.76, 1.12, isHeavy);
              float matDepth = mix(1.0, 0.82, concBlend);
              float hScale = uPomScale * tierDepth * matDepth * edgeFade * distPomWeight * (0.25 + 0.75 * evictFade);

              vec2 hitUv = baseUv;
              vec4 hitTex;
              float selfShadow = 1.0;

              if (hScale <= 0.004) {
                hitTex = sampleTile6(baseUv, primaryTile);
                if (concBlend > 0.02 && concBlend < 0.98) {
                  vec4 otherTex = sampleTile6(baseUv, (concBlend >= 0.5 ? 0.0 : 2.0) + variant);
                  hitTex = mix(hitTex, otherTex, concBlend >= 0.5 ? (1.0 - concBlend) : concBlend);
                }
              } else {
                vec3 Vts = vec3(dot(V, T), dot(V, B), max(dot(V, N), 0.24));
                vec2 viewSlope = Vts.xy / Vts.z;
                float rimTop = 0.28 * hScale;
                float pitBot = -0.58 * hScale;

                bool nearFull = (uCameraSpan <= 290.0);
                float stepsF = nearFull ? 4.0 : 2.0;
                float stepH = (rimTop - pitBot) / stepsF;
                float curH = rimTop;
                vec2 curUv = baseUv + viewSlope * curH;
                float prevH = curH;
                vec2 prevUv = curUv;
                float prevSampleH = (sampleTile6(curUv, primaryTile).r - GROUND_H) * hScale;
                vec4 lastS = vec4(GROUND_H, 0.5, 0.5, 0.0);

                for (int i = 0; i < 4; i += 1) {
                  if (!nearFull && i >= 2) break;
                  curH -= stepH;
                  curUv = baseUv + viewSlope * curH;
                  vec4 s = sampleTile6(curUv, primaryTile);
                  float sampleH = (s.r - GROUND_H) * hScale;
                  lastS = s;
                  if (curH <= sampleH) {
                    float d0 = prevH - prevSampleH;
                    float d1 = sampleH - curH;
                    float w = clamp(d0 / max(d0 + d1, 1e-4), 0.0, 1.0);
                    hitUv = mix(prevUv, curUv, w);
                    lastS = sampleTile6(hitUv, primaryTile);
                    break;
                  }
                  prevH = curH;
                  prevUv = curUv;
                  prevSampleH = sampleH;
                  hitUv = curUv;
                }
                hitTex = lastS;

                if (concBlend > 0.02 && concBlend < 0.98) {
                  vec4 otherTex = sampleTile6(hitUv, (concBlend >= 0.5 ? 0.0 : 2.0) + variant);
                  hitTex = mix(hitTex, otherTex, concBlend >= 0.5 ? (1.0 - concBlend) : concBlend);
                }

                // 2 步大跨度太阳定向自阴影（近景 2 步，中远景 1 步）
                vec3 Lts = vec3(dot(safeSun, T), dot(safeSun, B), max(dot(safeSun, N), 0.25));
                vec2 sunDirUv = (Lts.xy / Lts.z) * (hScale * 0.44);
                float baseH = hitTex.r;
                float sh1 = sampleTile6(hitUv + sunDirUv * 0.62, primaryTile).r;
                float occ = max(0.0, (sh1 - (baseH + 0.055)) * 5.8);
                if (nearFull) {
                  float sh2 = sampleTile6(hitUv + sunDirUv * 1.48, primaryTile).r;
                  occ = max(occ, (sh2 - (baseH + 0.130)) * 4.5);
                }
                selfShadow = 1.0 - clamp(occ, 0.0, 0.86);
              }

              vec2 hitP = hitUv * 2.0 - 1.0;
              float hitR = length(hitP);
              if (hitR <= 0.985) {
                float hVal = hitTex.r;
                float crackMask = hitTex.a;
                float normWeight = 0.35 + 0.65 * evictFade;
                float nx = (hitTex.g * 2.0 - 1.0) * normWeight;
                float nz = (hitTex.b * 2.0 - 1.0) * normWeight;
                vec3 surfN = normalize(T * nx + B * nz + N * sqrt(max(0.08, 1.0 - clamp(nx * nx + nz * nz, 0.0, 0.92))));
                float steepSlope = clamp(length(vec2(nx, nz)), 0.0, 1.0);

                float cavityAO = mix(0.20, 1.08, smoothstep(0.08, 0.68, hVal));
                float ndl = max(dot(surfN, safeSun), 0.0);
                vec3 hemi = mix(vec3(0.07, 0.08, 0.09), vec3(0.20, 0.25, 0.31), surfN.y * 0.5 + 0.5) * cavityAO;
                vec3 sunCol = vec3(1.0, 0.875, 0.682) * 2.35 * selfShadow;

                float pitMask = 1.0 - smoothstep(0.14, 0.54, hVal);
                float deepCore = 1.0 - smoothstep(0.08, 0.36, hVal);
                float rimMask = smoothstep(0.58, 0.78, hVal);
                float slabFacet = smoothstep(0.46, 0.62, hVal) * (1.0 - pitMask);
                // 修复高频沙砾噪点频率（4.5 & 12.5），彻底消除草地大坑 1m 方格马赛克感
                float grit = vNoiseSimple(vWPos.xz * 4.5 + hitP * 14.0);
                float fineGrit = vNoiseSimple(vWPos.xz * 12.5 + vCenterXZ * 0.19);

                // 1) 自然泥草深碗（强化坑壁与翻土层次，告别扁平软棕饼）
                vec3 mudPit = vec3(0.015, 0.012, 0.010);
                vec3 mudWall = vec3(0.068, 0.050, 0.033);
                vec3 mudRim = vec3(0.112, 0.082, 0.054);
                vec3 mudAlb = mix(mudWall, mudRim, rimMask);
                mudAlb = mix(mudAlb, mudPit, pitMask * 0.88);
                mudAlb *= (0.82 + 0.36 * mix(grit, fineGrit, 0.45));

                // 2) V2.2 实机校准碎沥青 / 混凝土（精准补偿 TacticalDioramaGradePass 灰面压沉，1:1 对标 V002 硬折质感）
                vec3 tarmacChar = vec3(0.088, 0.082, 0.075);
                vec3 brokenEdge = vec3(0.158, 0.149, 0.136);
                vec3 subBase = mix(vec3(0.052, 0.049, 0.044), vec3(0.048, 0.040, 0.032), isHeavy);
                vec3 scorchCore = vec3(0.016, 0.015, 0.014);
                vec3 hairlineCol = vec3(0.018, 0.017, 0.015);

                vec3 concAlb = mix(tarmacChar, brokenEdge, clamp(steepSlope * 0.72 + rimMask * 0.55 + slabFacet * 0.35, 0.0, 1.0));
                concAlb = mix(concAlb, subBase, pitMask * 0.85);
                concAlb = mix(concAlb, scorchCore, deepCore * 0.78);
                concAlb = mix(concAlb, hairlineCol, smoothstep(0.26, 0.70, crackMask) * 0.86);
                concAlb *= (0.84 + 0.32 * mix(grit, fineGrit, 0.50));

                vec3 albedo = mix(mudAlb, concAlb, concBlend);
                l1Lit = albedo * (hemi * 0.90 + sunCol * ndl);

                // L3 0~6s 坑底暗红余烬裂纹（仅实时视野可见，绝不过曝）
                if (ageSec < 6.2) {
                  float emberDecay = exp(-max(0.0, ageSec) * 0.55) * (1.0 - smoothstep(4.6, 6.2, ageSec));
                  float liveEmber = smoothstep(0.15, 0.55, liveVis);
                  float emberMask = smoothstep(0.45, 0.88, crackMask) * deepCore * emberDecay * liveEmber;
                  l1Lit += vec3(1.15, 0.22, 0.03) * emberMask * evictFade;
                }

                float heightDelta = smoothstep(0.018, 0.11, abs(hVal - GROUND_H));
                float crackAlpha = smoothstep(0.24, 0.66, crackMask) * 0.82;
                float outerChar = (1.0 - smoothstep(0.46, 0.86 + (grit - 0.5) * 0.14, hitR)) * 0.46;
                float radialCut = 1.0 - smoothstep(0.76, 0.96, hitR);
                l1Alpha = clamp(max(max(heightDelta * 1.18, pitMask * 1.08), max(crackAlpha, outerChar)) * radialCut, 0.0, 0.97) * evictFade;
              }
            }
          }

          // Porter-Duff 线性合成：L1 立体弹坑严格叠在 L0 柔和烟熏之上（1 DC 实现与 V002 一致的清晰层次）
          float outAlpha = l1Alpha + l0Alpha * (1.0 - l1Alpha);
          if (outAlpha < 0.020) discard;
          vec3 outLit = (l1Lit * l1Alpha + l0Lit * l0Alpha * (1.0 - l1Alpha)) / max(outAlpha, 1e-4);

          if (uFogEnabled > 0.5 && uFogComposerActive < 0.5) {
            float fogDark = 1.0 - smoothstep(0.15, 0.65, liveVis);
            float lum = dot(outLit, vec3(0.2126, 0.7152, 0.0722));
            vec3 dimCol = mix(vec3(lum) * vec3(0.34, 0.40, 0.48), outLit * 0.40, 0.34);
            outLit = mix(outLit, dimCol, fogDark);
          }

          gl_FragColor = finalizeCraterColor(outLit, outAlpha, uLinearOutput);
        }
      `,
    });

    const mesh = new THREE.InstancedMesh(geo, mat, MAX_CRATERS);
    mesh.name = 'vfx_pool_4_stereo_craters';
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 0; // 严格位于地表血海（renderOrder=1）之下
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.craterPool = mesh;
    this.groundCraterRoot.add(mesh);
  }

  _initRubblePool() {
    const { THREE } = this;
    const geo = createFacetedRubbleGeometry(THREE);

    const aMeta = new Float32Array(MAX_CRATER_RUBBLE * 4);
    this._rubbleAttrMeta = new THREE.InstancedBufferAttribute(aMeta, 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aRubbleMeta', this._rubbleAttrMeta);

    const mat = new THREE.ShaderMaterial({
      transparent: false,
      depthWrite: true,
      depthTest: true,
      uniforms: this._sharedUniforms,
      vertexShader: /* glsl */`
        attribute float aVertexAo;
        attribute vec4 aRubbleMeta; // x=matType(0=mud,1=asphalt slab), y=shade, z=evictFade, w=minShowSpan

        uniform float uCameraSpan;

        varying vec3 vWPos;
        varying vec3 vNorm;
        varying float vAo;
        varying vec4 vMeta;

        void main() {
          vMeta = aRubbleMeta;
          vAo = aVertexAo;

          // 战略高空平滑缩零，根治 540p 远景小碎块闪烁；淘汰期同步缩零下沉
          float distKeep = 1.0 - smoothstep(aRubbleMeta.w * 0.78, aRubbleMeta.w, uCameraSpan);
          float effScale = pow(clamp(aRubbleMeta.z, 0.0, 1.0), 0.65) * distKeep;
          float sinkY = (1.0 - clamp(aRubbleMeta.z, 0.0, 1.0)) * 0.26;

          vec3 localPos = position * effScale;
          vec4 wPos4 = instanceMatrix * vec4(localPos, 1.0);
          wPos4.y -= sinkY;
          vWPos = wPos4.xyz;

          mat3 instRot = mat3(instanceMatrix);
          vec3 wNorm = instRot * normal;
          vNorm = length(wNorm) > 1e-4 ? normalize(wNorm) : vec3(0.0, 1.0, 0.0);
          gl_Position = projectionMatrix * viewMatrix * wPos4;
        }
      `,
      fragmentShader: /* glsl */`
        uniform vec3 uSunDir;
        uniform float uLinearOutput;
        uniform sampler2D uFogTex;
        uniform vec4 uFogBounds;
        uniform float uFogEnabled;
        uniform float uFogComposerActive;

        varying vec3 vWPos;
        varying vec3 vNorm;
        varying float vAo;
        varying vec4 vMeta;

        ${GLSL_TONEMAP_CRATER}

        void main() {
          if (vMeta.z < 0.03) discard;

          float liveVis = 1.0;
          if (uFogEnabled > 0.5) {
            vec2 fogUv = clamp((vWPos.xz - uFogBounds.xy) / uFogBounds.zw, 0.0, 1.0);
            vec4 fogS = texture2D(uFogTex, fogUv);
            liveVis = fogS.r;
            if (fogS.g < 0.15) discard;
          }

          vec3 N = normalize(vNorm);
          vec3 safeSun = length(uSunDir) > 1e-4 ? normalize(uSunDir) : normalize(vec3(-0.96, 1.32, 0.58));
          float ndl = max(dot(N, safeSun), 0.0);

          // V2.2 沾灰暖灰破沥青板 + 低矮湿褐翻土（精准匹配 V002 暖灰公路色阶，补偿 uAsphaltDarken 且绝不发白）
          vec3 mudBase = vec3(0.112, 0.080, 0.052);
          vec3 asphaltBase = vec3(0.102, 0.095, 0.086);
          vec3 baseCol = mix(mudBase, asphaltBase, step(0.5, vMeta.x)) * vMeta.y;

          vec3 hemi = mix(vec3(0.06, 0.06, 0.06), vec3(0.18, 0.20, 0.22), N.y * 0.5 + 0.5);
          vec3 sunCol = vec3(1.0, 0.875, 0.682) * 2.25;
          vec3 lit = baseCol * (hemi * 0.90 + sunCol * ndl) * vAo;

          if (uFogEnabled > 0.5 && uFogComposerActive < 0.5) {
            float fogDark = 1.0 - smoothstep(0.15, 0.65, liveVis);
            float lum = dot(lit, vec3(0.2126, 0.7152, 0.0722));
            vec3 dimCol = mix(vec3(lum) * vec3(0.34, 0.40, 0.48), lit * 0.40, 0.34);
            lit = mix(lit, dimCol, fogDark);
          }

          gl_FragColor = finalizeCraterColor(lit, 1.0, uLinearOutput);
        }
      `,
    });

    const mesh = new THREE.InstancedMesh(geo, mat, MAX_CRATER_RUBBLE);
    mesh.name = 'vfx_pool_4b_crater_rubble_3d';
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rubblePool = mesh;
    this.groundCraterRoot.add(mesh);
  }

  // ==================== 外部状态同步 ====================

  setPackedHeightTexture(packedHeightRef, bounds = null) {
    if (bounds) {
      this._mapBounds.minX = Number.isFinite(bounds.minX) ? bounds.minX : this._mapBounds.minX;
      this._mapBounds.maxX = Number.isFinite(bounds.maxX) ? bounds.maxX : this._mapBounds.maxX;
      this._mapBounds.minZ = Number.isFinite(bounds.minZ) ? bounds.minZ : this._mapBounds.minZ;
      this._mapBounds.maxZ = Number.isFinite(bounds.maxZ) ? bounds.maxZ : this._mapBounds.maxZ;
      this._mapBounds.minH = Number.isFinite(bounds.minH) ? bounds.minH : this._mapBounds.minH;
      this._mapBounds.maxH = Number.isFinite(bounds.maxH) ? bounds.maxH : this._mapBounds.maxH;
    }
    const u = this._sharedUniforms;
    u.uMapBounds.value.set(
      this._mapBounds.minX,
      this._mapBounds.minZ,
      Math.max(1, this._mapBounds.maxX - this._mapBounds.minX),
      Math.max(1, this._mapBounds.maxZ - this._mapBounds.minZ),
    );
    u.uHeightRange.value.set(
      this._mapBounds.minH,
      Math.max(1, this._mapBounds.maxH - this._mapBounds.minH),
    );
    if (packedHeightRef?.texture && packedHeightRef.width > 1 && packedHeightRef.height > 1) {
      u.uHeightMap.value = packedHeightRef.texture;
      u.uHeightTexSize.value.set(packedHeightRef.width, packedHeightRef.height);
      u.uHasHeightMap.value = 1.0;
      this._hasHeightMap = true;
    } else {
      u.uHeightMap.value = this._dummyHeightTex;
      u.uHeightTexSize.value.set(1, 1);
      u.uHasHeightMap.value = 0.0;
      this._hasHeightMap = false;
    }
  }

  setPhysicsEngine(physicsEngine) {
    this.physicsEngine = physicsEngine || null;
  }

  setSunDirection(vec3) {
    if (!vec3) return;
    const len = Math.hypot(vec3.x || 0, vec3.y || 0, vec3.z || 0);
    if (len < 1e-5) return;
    this._sunDir.set(vec3.x / len, vec3.y / len, vec3.z / len);
    this._sharedUniforms.uSunDir.value.copy(this._sunDir);
  }

  setBloomLinearMode(isLinear) {
    this.linearOutput = Boolean(isLinear);
    this._sharedUniforms.uLinearOutput.value = this.linearOutput ? 1.0 : 0.0;
  }

  setFrameCamera(camera, spanMeters, focusCenter = null) {
    if (Number.isFinite(spanMeters)) {
      this.spanMeters = spanMeters;
      this._sharedUniforms.uCameraSpan.value = spanMeters;
    }
    if (focusCenter && Number.isFinite(focusCenter.x) && Number.isFinite(focusCenter.z)) {
      this._camFocusPos.set(focusCenter.x, focusCenter.y || 0, focusCenter.z);
    }
    if (camera) {
      camera.updateMatrixWorld();
      this._camPos.copy(camera.position);
      this._projScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this._frustum.setFromProjectionMatrix(this._projScreenMat);
      this._hasCameraFrustum = true;
      if (!focusCenter) {
        this._camFocusPos.set(camera.position.x, 0, camera.position.z);
      }
    }
  }

  syncFogSnapshot(fogSnapshot = null, fogRevealOverride = false, composerFogActive = false) {
    const u = this._sharedUniforms;
    this.composerFogActive = Boolean(composerFogActive);
    u.uFogComposerActive.value = this.composerFogActive ? 1.0 : 0.0;

    const fogRgba = fogSnapshot?.currRGBA || fogSnapshot?.rgba || null;
    const fw = (fogSnapshot?.width ?? fogSnapshot?.gridW ?? 0) | 0;
    const fh = (fogSnapshot?.height ?? fogSnapshot?.gridH ?? 0) | 0;
    const useFog = Boolean(!fogRevealOverride && fogSnapshot?.enabled && fogRgba && fw > 1 && fh > 1);
    u.uFogEnabled.value = useFog ? 1.0 : 0.0;
    if (!useFog) return;

    const b = fogSnapshot.bounds;
    if (b) {
      u.uFogBounds.value.set(b.minX, b.minZ, Math.max(1, b.maxX - b.minX), Math.max(1, b.maxZ - b.minZ));
    }

    if (fw !== this._fogW || fh !== this._fogH) {
      this._fogTex?.dispose?.();
      const tex = new this.THREE.DataTexture(fogRgba, fw, fh, this.THREE.RGBAFormat, this.THREE.UnsignedByteType);
      tex.colorSpace = this.THREE.NoColorSpace;
      tex.minFilter = this.THREE.LinearFilter;
      tex.magFilter = this.THREE.LinearFilter;
      tex.wrapS = this.THREE.ClampToEdgeWrapping;
      tex.wrapT = this.THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = false;
      tex.flipY = false;
      tex.needsUpdate = true;
      this._fogTex = tex;
      this._fogW = fw;
      this._fogH = fh;
      this._fogVer = fogSnapshot.gridVersion ?? 0;
      u.uFogTex.value = tex;
    } else if ((fogSnapshot.gridVersion ?? -1) !== this._fogVer) {
      this._fogTex.image.data = fogRgba;
      this._fogTex.needsUpdate = true;
      this._fogVer = fogSnapshot.gridVersion ?? 0;
    }
  }

  // ==================== 调试与性能开关 ====================

  setPomEnabled(flag = true) {
    this.pomEnabled = Boolean(flag);
    this._sharedUniforms.uPomScale.value = this.pomEnabled ? this.pomScale : 0.0;
    return this.pomEnabled;
  }

  setPomScale(val = 0.18) {
    this.pomScale = clamp(Number(val) || 0, 0, 0.30);
    this._sharedUniforms.uPomScale.value = this.pomEnabled ? this.pomScale : 0.0;
    return this.pomScale;
  }

  setL2Enabled(flag = true) {
    this.l2Enabled = Boolean(flag);
    if (this.rubblePool) {
      this.rubblePool.visible = this.l2Enabled && this._activeRubbleCount > 0;
    }
    return this.l2Enabled;
  }

  // ==================== 地形、材质感知与建筑收缩 ====================

  _querySurface(wx, wz, out) {
    const ts = this.terrainSupport;
    if (ts && typeof ts.queryZeroAlloc === 'function') {
      const ok = ts.queryZeroAlloc(wx, wz, undefined, out);
      if (ok && Number.isFinite(out.y)) return true;
    }
    if (ts && typeof ts.heightAt === 'function') {
      const y = ts.heightAt(wx, wz);
      if (Number.isFinite(y)) {
        out.state = 'ready';
        out.supported = true;
        out.y = y;
        out.height = y;
        out.role = 1;
        out.normalY = 1;
        out.waterHeight = NaN;
        out.waterDepth = 0;
        out.isWater = false;
        return true;
      }
    }
    out.state = 'unsupported';
    out.supported = false;
    out.y = 0;
    out.height = 0;
    out.role = 1;
    out.normalY = 1;
    out.waterHeight = NaN;
    out.waterDepth = 0;
    out.isWater = false;
    return false;
  }

  _sampleBaseHeightFieldY(wx, wz, fallbackY) {
    const ts = this.terrainSupport;
    if (ts && typeof ts._sampleHeightGridZeroAlloc === 'function') {
      const ok = ts._sampleHeightGridZeroAlloc(wx, wz, this._queryOut);
      if (ok && Number.isFinite(this._queryOut.y)) return this._queryOut.y;
    }
    return fallbackY;
  }

  _isWaterSurface(q) {
    return Boolean(q.role === 5 || q.isWater || (Number.isFinite(q.waterDepth) && q.waterDepth > 0.15));
  }

  _isHardSurfaceRole(role) {
    return role === 2 || role === 3;
  }

  _isBuildingBlocked(wx, wz, clearance = 0.35) {
    if (this.physicsEngine && typeof this.physicsEngine.isPointBlockedByBuildingOBB === 'function') {
      if (this.physicsEngine.isPointBlockedByBuildingOBB(wx, wz, clearance)) return true;
    }
    return false;
  }

  _computeFallbackNormal(wx, wz, centerY, eps = 2.0) {
    const ts = this.terrainSupport;
    const hL = safeTerrainHeightAt(ts, wx - eps, wz, centerY);
    const hR = safeTerrainHeightAt(ts, wx + eps, wz, centerY);
    const hD = safeTerrainHeightAt(ts, wx, wz - eps, centerY);
    const hU = safeTerrainHeightAt(ts, wx, wz + eps, centerY);
    const dx = hL - hR;
    const dy = 2.0 * eps;
    const dz = hD - hU;
    const len = Math.hypot(dx, dy, dz) || 1;
    return [dx / len, dz / len];
  }

  _shrinkRadiusForBuildings(wx, wz, radius) {
    const hasObb = Boolean(this.physicsEngine && typeof this.physicsEngine.isPointBlockedByBuildingOBB === 'function');
    let maxAllowed = radius;
    const probeFracs = [0.42, 0.68, 0.92];
    for (let dir = 0; dir < 8; dir += 1) {
      const ang = (dir / 8) * Math.PI * 2;
      const cx = Math.cos(ang);
      const cz = Math.sin(ang);
      for (let f = 0; f < probeFracs.length; f += 1) {
        const dist = maxAllowed * probeFracs[f];
        const px = wx + cx * dist;
        const pz = wz + cz * dist;
        let blocked = false;
        if (hasObb && this.physicsEngine.isPointBlockedByBuildingOBB(px, pz, 0.25)) {
          blocked = true;
        } else if (this._querySurface(px, pz, this._queryOut) && this._queryOut.role === 4) {
          blocked = true;
        }
        if (blocked) {
          maxAllowed = Math.min(maxAllowed, Math.max(0.75, dist * 0.86));
          break;
        }
      }
    }
    return maxAllowed;
  }

  _classifyMaterialMode(wx, wz, radius, centerRole) {
    let hardCount = this._isHardSurfaceRole(centerRole) ? 1 : 0;
    let softCount = hardCount ? 0 : 1;
    const probeR = Math.max(1.2, radius * 0.72);
    for (let k = 0; k < 4; k += 1) {
      const ang = k * (Math.PI * 0.5) + 0.35;
      if (this._querySurface(wx + Math.cos(ang) * probeR, wz + Math.sin(ang) * probeR, this._queryOut)) {
        if (this._isHardSurfaceRole(this._queryOut.role)) hardCount += 1;
        else if (this._queryOut.role !== 5 && this._queryOut.role !== 4) softCount += 1;
      }
    }
    if (hardCount > 0 && softCount === 0) return 1;
    if (hardCount > 0 && softCount > 0) return 2;
    return 0;
  }

  // ==================== 距离优先软淘汰算法 ====================

  _isInFrustum(wx, wy, wz, rad) {
    if (!this._hasCameraFrustum) return true;
    this._cullSphere.center.set(wx, wy, wz);
    this._cullSphere.radius = rad;
    return this._frustum.intersectsSphere(this._cullSphere);
  }

  _pickSoftEvictVictim(startIdx, endIdx, preferNonHeavy = true) {
    let bestIdx = -1;
    let bestScore = -Infinity;
    const fx = this._camFocusPos.x;
    const fz = this._camFocusPos.z;
    for (let i = startIdx; i < endIdx; i += 1) {
      const c = this._craterSlots[i];
      if (!c.active || c.evicting) continue;
      const inView = this._isInFrustum(c.x, c.y, c.z, c.radius * 1.15);
      const dx = c.x - fx;
      const dz = c.z - fz;
      const dist = Math.hypot(dx, dz);
      const outViewBonus = inView ? 0 : 100000;
      const tierBonus = (preferNonHeavy && c.tier < 2) ? 600 : 0;
      const ageBonus = Math.min(c.ageSec, 3600) * 1.4 + (this._createdSeqCounter - c.createdSeq) * 0.35;
      const score = outViewBonus + tierBonus + dist * 2.2 + ageBonus;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  _beginSoftEvict(slot) {
    if (!slot || !slot.active || slot.evicting) return;
    slot.evicting = true;
    slot.evictElapsed = 0;
    this._softEvictedCount += 1;
    this._craterDirty = true;
  }

  _allocCraterSlot(isMajor) {
    const startIdx = isMajor ? 0 : MAJOR_CRATER_SLOTS;
    const endIdx = isMajor ? MAJOR_CRATER_SLOTS : MAX_CRATERS;
    const threshold = isMajor ? MAJOR_SOFT_EVICT_THRESHOLD : LIGHT_SOFT_EVICT_THRESHOLD;

    let freeIdx = -1;
    let nonEvictingCount = 0;
    let mostFadedEvictingIdx = -1;
    let mostFadedProgress = -1;

    for (let i = startIdx; i < endIdx; i += 1) {
      const c = this._craterSlots[i];
      if (!c.active) {
        if (freeIdx === -1) freeIdx = i;
      } else if (c.evicting) {
        const p = c.evictElapsed / SOFT_EVICT_DURATION_SEC;
        if (p > mostFadedProgress) {
          mostFadedProgress = p;
          mostFadedEvictingIdx = i;
        }
      } else {
        nonEvictingCount += 1;
      }
    }

    if (nonEvictingCount >= threshold) {
      const victimIdx = this._pickSoftEvictVictim(startIdx, endIdx, isMajor);
      if (victimIdx !== -1) {
        this._beginSoftEvict(this._craterSlots[victimIdx]);
      }
    }

    if (freeIdx !== -1) return freeIdx;
    if (mostFadedEvictingIdx !== -1) return mostFadedEvictingIdx;
    const fallbackVictim = this._pickSoftEvictVictim(startIdx, endIdx, isMajor);
    return fallbackVictim !== -1 ? fallbackVictim : startIdx;
  }

  // ==================== L2 独立 3D 翻土脊 / 沾灰破碎沥青大板绑定 ====================

  _detachRubbleForOwner(ownerSlot) {
    let changed = false;
    for (let i = 0; i < MAX_CRATER_RUBBLE; i += 1) {
      const rb = this._rubbleSlots[i];
      if (rb.active && rb.ownerSlot === ownerSlot) {
        rb.active = false;
        changed = true;
      }
    }
    if (changed) this._rubbleDirty = true;
  }

  _allocRubbleSlot() {
    for (let k = 0; k < MAX_CRATER_RUBBLE; k += 1) {
      const idx = (this._rubbleCursor + k) % MAX_CRATER_RUBBLE;
      if (!this._rubbleSlots[idx].active) {
        this._rubbleCursor = (idx + 1) % MAX_CRATER_RUBBLE;
        return this._rubbleSlots[idx];
      }
    }
    for (let k = 0; k < MAX_CRATER_RUBBLE; k += 1) {
      const idx = (this._rubbleCursor + k) % MAX_CRATER_RUBBLE;
      if (this._rubbleSlots[idx].evictFade < 0.85) {
        this._rubbleCursor = (idx + 1) % MAX_CRATER_RUBBLE;
        return this._rubbleSlots[idx];
      }
    }
    const idx = this._rubbleCursor;
    this._rubbleCursor = (idx + 1) % MAX_CRATER_RUBBLE;
    return this._rubbleSlots[idx];
  }

  /**
   * V2.2 黄金甜点 L2 碎块配比（1:1 对标 V002 成簇扁平宽顶破沥青大板与低矮塑形泥块）：
   * 重坑 14~16 块、中坑 7~9 块、30mm 轻弹点 0 块。
   */
  _spawnRubbleForCrater(slot) {
    if (slot.tier < 1) return 0;
    this._detachRubbleForOwner(slot.slotIdx);

    const count = slot.tier >= 2
      ? (14 + Math.floor(hash11(slot.seed * 7.3 + 1.1) * 3)) // 重坑 14~16 块
      : (7 + Math.floor(hash11(slot.seed * 5.1 + 2.3) * 3)); // 中坑 7~9 块

    let spawned = 0;
    const baseScale = clamp(slot.radius / 7.4, 0.68, 1.32);
    for (let k = 0; k < count; k += 1) {
      const isHero = k < Math.ceil(count * 0.54);
      const clusterBase = ((Math.floor(k / 2) * 1.45 + slot.rotY) % (Math.PI * 2));
      const h1 = hash11(slot.seed * 13.7 + k * 17.3);
      const h2 = hash11(slot.seed * 29.1 + k * 31.7);
      const h3 = hash11(slot.seed * 41.3 + k * 53.1);
      const ang = isHero
        ? clusterBase + (h1 - 0.5) * 0.62
        : (h1 * Math.PI * 2);
      const distFrac = isHero
        ? (0.48 + h2 * 0.24)
        : (0.62 + h2 * 0.36);
      const wx = slot.x + Math.cos(ang) * slot.radius * distFrac;
      const wz = slot.z + Math.sin(ang) * slot.radius * distFrac;

      if (this._isBuildingBlocked(wx, wz, 0.30)) continue;
      if (!this._querySurface(wx, wz, this._queryOut)) continue;
      if (this._isWaterSurface(this._queryOut) || this._queryOut.role === 4) continue;

      const isConc = slot.matMode === 1
        || (slot.matMode === 2 && this._isHardSurfaceRole(this._queryOut.role));
      const gy = this._queryOut.y;
      const rb = this._allocRubbleSlot();
      const sizeMul = (isHero ? 1.02 : 0.44) + h3 * (isHero ? 0.44 : 0.32);

      rb.active = true;
      rb.ownerSlot = slot.slotIdx;
      rb.ownerGen = slot.gen;
      rb.x = wx;
      rb.z = wz;
      rb.yaw = -ang + Math.PI * 0.5 + (h2 - 0.5) * 0.48;
      rb.roll = (h1 - 0.5) * 0.24;
      rb.matType = isConc ? 1 : 0;
      rb.shade = isConc ? (0.72 + h3 * 0.42) : (0.72 + h3 * 0.40);
      rb.evictFade = 1.0;
      rb.minShowSpan = isHero ? 560 : 420;

      if (!isConc) {
        // 低矮塑形翻土块（告别尖顶黑巧克力块）
        rb.sx = (0.50 + h1 * 0.34) * sizeMul * baseScale;
        rb.sy = (0.095 + h2 * 0.065) * sizeMul * baseScale;
        rb.sz = (0.34 + h3 * 0.24) * sizeMul * baseScale;
        rb.pitch = 0.14 + h2 * 0.16;
        rb.y = gy + rb.sy * 0.28;
      } else {
        // 成簇扁平宽顶断裂沥青大板（对标 V002 破口厚重沥青块）
        rb.sx = (0.64 + h1 * 0.42) * sizeMul * baseScale;
        rb.sy = (0.088 + h2 * 0.056) * sizeMul * baseScale;
        rb.sz = (0.46 + h3 * 0.30) * sizeMul * baseScale;
        rb.pitch = 0.14 + h2 * 0.18;
        rb.y = gy + rb.sy * 0.48;
      }
      spawned += 1;
    }
    if (spawned > 0) this._rubbleDirty = true;
    return spawned;
  }

  // ==================== 公开弹坑写入、重贴地与主更新 ====================

  addCrater(worldPos, radius, opts = null) {
    const wx = Number(worldPos?.x);
    const wz = Number(worldPos?.z);
    if (!Number.isFinite(wx) || !Number.isFinite(wz)) return null;
    const rawR = Math.max(0.65, Number(radius) || 1.6);

    const hasSupport = this._querySurface(wx, wz, this._queryOut);
    if (hasSupport && this._isWaterSurface(this._queryOut)) {
      this._waterBlockedCount += 1;
      return null;
    }
    if ((hasSupport && this._queryOut.role === 4) || this._isBuildingBlocked(wx, wz, 0.25)) {
      this._buildingBlockedCount += 1;
      return null;
    }

    const supportY = hasSupport ? this._queryOut.y : (Number(worldPos?.y) || 0);
    const centerRole = hasSupport ? this._queryOut.role : 1;

    const shrunkR = this._shrinkRadiusForBuildings(wx, wz, rawR);
    if (shrunkR < rawR - 0.15) {
      this._buildingShrunkCount += 1;
    }
    const r = shrunkR;

    const explicitTier = opts?.tier;
    let tier = 0;
    if (explicitTier === 'heavy' || r >= 10.5) tier = 2;
    else if (explicitTier === 'medium' || r >= 3.6) tier = 1;
    else tier = 0;
    const isMajor = tier >= 1;

    // 空间去重与轻弹点吸收
    if (!isMajor) {
      for (let i = 0; i < MAJOR_CRATER_SLOTS; i += 1) {
        const c = this._craterSlots[i];
        if (!c.active || c.evicting) continue;
        const dx = wx - c.x;
        const dz = wz - c.z;
        const thr = c.radius * 0.78;
        if (dx * dx + dz * dz <= thr * thr) {
          this._dedupedCraterCount += 1;
          return c;
        }
      }
      for (let i = MAJOR_CRATER_SLOTS; i < MAX_CRATERS; i += 1) {
        const c = this._craterSlots[i];
        if (!c.active || c.evicting) continue;
        const dx = wx - c.x;
        const dz = wz - c.z;
        const thr = Math.max(r, c.radius) * 0.48;
        if (dx * dx + dz * dz <= thr * thr) {
          c.radius = Math.min(3.15, Math.max(c.radius, r) * 1.06);
          c.ageSec = 0;
          c.evictFade = 1.0;
          this._craterDirty = true;
          this._dedupedCraterCount += 1;
          return c;
        }
      }
    } else {
      for (let i = 0; i < MAJOR_CRATER_SLOTS; i += 1) {
        const c = this._craterSlots[i];
        if (!c.active || c.evicting) continue;
        const dx = wx - c.x;
        const dz = wz - c.z;
        const thr = Math.max(r, c.radius) * 0.34;
        if (dx * dx + dz * dz <= thr * thr) {
          c.radius = Math.max(c.radius, r);
          c.tier = Math.max(c.tier, tier);
          c.maxLifeSec = c.tier >= 2 ? Infinity : (180 + fract(c.seed) * 60);
          c.ageSec = 0;
          c.evictFade = 1.0;
          c.smokeEmitted = 0;
          c.nextSmokeSec = 0.7;
          this._craterDirty = true;
          this._craterZoneVersion += 1;
          this._dedupedCraterCount += 1;
          return c;
        }
      }
      const absorbR2 = (r * 0.72) * (r * 0.72);
      for (let i = MAJOR_CRATER_SLOTS; i < MAX_CRATERS; i += 1) {
        const c = this._craterSlots[i];
        if (!c.active) continue;
        const dx = wx - c.x;
        const dz = wz - c.z;
        if (dx * dx + dz * dz <= absorbR2) {
          c.active = false;
        }
      }
    }

    const slotIdx = this._allocCraterSlot(isMajor);
    const slot = this._craterSlots[slotIdx];
    const seed = fract(Math.abs(wx * 0.371 + wz * 0.619 + r * 0.17 + this._createdSeqCounter * 0.13)) * 10.0;
    const matMode = opts?.forceMatMode !== undefined
      ? opts.forceMatMode
      : this._classifyMaterialMode(wx, wz, r, centerRole);
    const baseGridY = this._sampleBaseHeightFieldY(wx, wz, supportY);
    const [nx, nz] = this._computeFallbackNormal(wx, wz, supportY, 2.0);

    slot.active = true;
    slot.gen += 1;
    slot.x = wx;
    slot.y = supportY;
    slot.z = wz;
    slot.radius = r;
    slot.rotY = (wx * 13.7 + wz * 7.3 + this._createdSeqCounter * 1.13) % (Math.PI * 2);
    slot.seed = seed;
    slot.variant = hash11(seed * 9.3 + slotIdx) >= 0.5 ? 1 : 0;
    slot.tier = tier;
    slot.matMode = matMode;
    slot.ageSec = 0;
    slot.maxLifeSec = tier >= 2
      ? Infinity
      : (tier === 1 ? (180.0 + fract(seed * 1.7) * 60.0) : (45.0 + fract(seed * 2.3) * 15.0));
    slot.evicting = false;
    slot.evictElapsed = 0;
    slot.evictFade = 1.0;
    slot.baseDeltaY = clamp(supportY - baseGridY, -6.0, 24.0);
    slot.normalX = nx;
    slot.normalZ = nz;
    slot.smokeEmitted = 0;
    slot.nextSmokeSec = 0.75 + fract(seed) * 0.45;
    slot.createdSeq = ++this._createdSeqCounter;

    this._spawnRubbleForCrater(slot);
    this._craterDirty = true;
    this._craterZoneVersion += 1;
    return slot;
  }

  getCraterZoneVersion() {
    return this._craterZoneVersion;
  }

  /**
   * SCAV-80：零堆分配填充活跃重/中型弹坑泥泞减速区供尸群流场引擎消费。
   * outFloat32 按 stride=5 紧凑写入 [cx, cz, coreR2, outerR2, minSpeedScale]，重坑（tier>=2）优先。
   */
  fillActiveMudCraterZones(outFloat32, maxCount = HORDE_TERRAIN_RULES.craterMaxZones) {
    if (!outFloat32 || maxCount <= 0) return 0;
    const cap = Math.min(maxCount | 0, Math.floor(outFloat32.length / 5));
    if (cap <= 0) return 0;
    const minR = HORDE_TERRAIN_RULES.craterMinRadiusM;
    const coreRatio = HORDE_TERRAIN_RULES.craterCoreRatio;
    const outerRatio = HORDE_TERRAIN_RULES.craterOuterRatio;
    let written = 0;
    for (let pass = 0; pass < 2 && written < cap; pass += 1) {
      const wantHeavy = pass === 0;
      for (let i = 0; i < MAJOR_CRATER_SLOTS && written < cap; i += 1) {
        const c = this._craterSlots[i];
        if (!c.active || c.evictFade < 0.25 || c.radius < minR) continue;
        const isHeavy = c.tier >= 2;
        if (wantHeavy ? !isHeavy : (isHeavy || c.tier < 1)) continue;
        const isConcrete = c.matMode === 1;
        const baseMinScale = isHeavy
          ? (isConcrete ? HORDE_TERRAIN_RULES.heavyConcreteMinScale : HORDE_TERRAIN_RULES.heavyMudMinScale)
          : (isConcrete ? HORDE_TERRAIN_RULES.mediumConcreteMinScale : HORDE_TERRAIN_RULES.mediumMudMinScale);
        const fade = clamp(c.evictFade, 0, 1);
        const effMinScale = 1.0 - (1.0 - baseMinScale) * fade;
        const coreR = c.radius * coreRatio;
        const outerR = c.radius * outerRatio;
        const off = written * 5;
        outFloat32[off] = c.x;
        outFloat32[off + 1] = c.z;
        outFloat32[off + 2] = coreR * coreR;
        outFloat32[off + 3] = outerR * outerR;
        outFloat32[off + 4] = effMinScale;
        written += 1;
      }
    }
    return written;
  }

  /**
   * 零堆分配填充距离镜头焦点最近的草地弹坑清草半径区（供立体植被与草丛.mjs 压倒/隐藏焦黑坑内绿草）。
   * targetVec4Array[i] = (cx, cz, innerR2, outerR2)
   */
  fillNearestGrassCraterZones(targetVec4Array, maxCount, focusX, focusZ, maxDistM = 135) {
    if (!targetVec4Array || maxCount <= 0) return 0;
    const cap = Math.min(maxCount, targetVec4Array.length, this._grassZoneDistBuf.length);
    const maxDist2 = maxDistM * maxDistM;
    const dists = this._grassZoneDistBuf;
    const idxs = this._grassZoneIdxBuf;
    let found = 0;

    for (let i = 0; i < MAJOR_CRATER_SLOTS; i += 1) {
      const c = this._craterSlots[i];
      if (!c.active || c.evictFade < 0.25 || c.radius < 2.2) continue;
      // 纯硬化跑道弹坑不占草地清草名额（草地着色器本身已退缩路肩）
      if (c.matMode === 1) continue;
      const dx = c.x - focusX;
      const dz = c.z - focusZ;
      const d2 = dx * dx + dz * dz;
      if (d2 > maxDist2) continue;

      if (found < cap) {
        dists[found] = d2;
        idxs[found] = i;
        found += 1;
      } else {
        let worstPos = 0;
        let worstD = dists[0];
        for (let j = 1; j < cap; j += 1) {
          if (dists[j] > worstD) {
            worstD = dists[j];
            worstPos = j;
          }
        }
        if (d2 < worstD) {
          dists[worstPos] = d2;
          idxs[worstPos] = i;
        }
      }
    }

    for (let k = 0; k < found; k += 1) {
      const c = this._craterSlots[idxs[k]];
      const innerR = c.radius * 0.90;
      const outerR = c.radius * 1.32;
      targetVec4Array[k].set(c.x, c.z, innerR * innerR, outerR * outerR);
    }
    return found;
  }

  realignCratersToTerrain() {
    if (!this.terrainSupport) return;
    for (let i = 0; i < MAX_CRATERS; i += 1) {
      const c = this._craterSlots[i];
      if (!c.active) continue;
      if (this._querySurface(c.x, c.z, this._queryOut)) {
        if (this._isWaterSurface(this._queryOut)) {
          c.active = false;
          this._detachRubbleForOwner(c.slotIdx);
          this._craterZoneVersion += 1;
          continue;
        }
        c.y = this._queryOut.y;
        const baseGridY = this._sampleBaseHeightFieldY(c.x, c.z, c.y);
        c.baseDeltaY = clamp(c.y - baseGridY, -6.0, 24.0);
        const [nx, nz] = this._computeFallbackNormal(c.x, c.z, c.y, 2.0);
        c.normalX = nx;
        c.normalZ = nz;
      }
    }
    for (let i = 0; i < MAX_CRATER_RUBBLE; i += 1) {
      const rb = this._rubbleSlots[i];
      if (!rb.active) continue;
      if (this._querySurface(rb.x, rb.z, this._queryOut)) {
        const gy = this._queryOut.y;
        rb.y = rb.matType > 0.5 ? (gy + rb.sy * 0.42) : (gy + rb.sy * 0.20);
      }
    }
    this._craterDirty = true;
    this._rubbleDirty = true;
  }

  triggerSoftEvictDemo(count = 1) {
    let triggered = 0;
    const target = Math.max(1, count | 0);
    for (let k = 0; k < target; k += 1) {
      let idx = this._pickSoftEvictVictim(0, MAJOR_CRATER_SLOTS, false);
      if (idx === -1) idx = this._pickSoftEvictVictim(MAJOR_CRATER_SLOTS, MAX_CRATERS, false);
      if (idx === -1) break;
      this._beginSoftEvict(this._craterSlots[idx]);
      triggered += 1;
    }
    return triggered;
  }

  update(dt, simNowSec = 0) {
    const safeDt = clamp(Number(dt) || 0, 0, 0.25);
    let anyCraterDynamic = false;
    let anyRubbleDynamic = false;

    for (let i = 0; i < MAX_CRATERS; i += 1) {
      const c = this._craterSlots[i];
      if (!c.active) continue;

      const prevFade = c.evictFade;
      const wasEmber = c.ageSec < 6.4;
      c.ageSec += safeDt;
      if (wasEmber) anyCraterDynamic = true;

      if (
        c.tier >= 1
        && !c.evicting
        && c.ageSec >= c.nextSmokeSec
        && c.ageSec <= 5.4
        && c.smokeEmitted < (c.tier >= 2 ? 3 : 2)
        && this.spanMeters <= 420
        && this.onEmitEmberSmoke
      ) {
        c.smokeEmitted += 1;
        c.nextSmokeSec = c.ageSec + (c.tier >= 2 ? 1.45 : 1.75);
        if (this._isInFrustum(c.x, c.y, c.z, c.radius * 1.4)) {
          this.onEmitEmberSmoke(c.x, c.y + 0.15, c.z, c.radius, c.tier, simNowSec);
        }
      }

      if (c.evicting) {
        c.evictElapsed += safeDt;
        const p = clamp(c.evictElapsed / SOFT_EVICT_DURATION_SEC, 0, 1);
        c.evictFade = 1.0 - smoothstep(0.0, 1.0, p);
        anyCraterDynamic = true;
        if (p >= 1.0) {
          c.active = false;
          c.evicting = false;
          c.evictFade = 0;
          this._detachRubbleForOwner(c.slotIdx);
          this._craterDirty = true;
          this._craterZoneVersion += 1;
          continue;
        }
      } else if (Number.isFinite(c.maxLifeSec)) {
        const fadeWindow = c.tier === 1 ? 12.0 : 4.0;
        if (c.ageSec >= c.maxLifeSec) {
          c.active = false;
          c.evictFade = 0;
          this._detachRubbleForOwner(c.slotIdx);
          this._craterDirty = true;
          this._craterZoneVersion += 1;
          continue;
        }
        if (c.ageSec > c.maxLifeSec - fadeWindow) {
          const remain = (c.maxLifeSec - c.ageSec) / fadeWindow;
          c.evictFade = smoothstep(0.0, 1.0, remain);
          anyCraterDynamic = true;
        }
      }

      if (Math.abs(c.evictFade - prevFade) > 1e-4) {
        anyRubbleDynamic = true;
      }
    }

    if (this._craterDirty || anyCraterDynamic) {
      const fullUpload = this._craterDirty;
      this._craterDirty = false;
      const geoArr = this._craterAttrGeo.array;
      const metaArr = this._craterAttrMeta.array;
      const baseArr = this._craterAttrBase.array;

      let count = 0;
      let majorCount = 0;
      let lightCount = 0;
      let mudCount = 0;
      let concCount = 0;
      let mixedCount = 0;

      for (let i = 0; i < MAX_CRATERS; i += 1) {
        const c = this._craterSlots[i];
        if (!c.active) continue;
        if (i < MAJOR_CRATER_SLOTS) majorCount += 1;
        else lightCount += 1;
        if (c.matMode === 1) concCount += 1;
        else if (c.matMode === 2) mixedCount += 1;
        else mudCount += 1;

        const o = count * 4;
        if (fullUpload) {
          geoArr[o] = c.x;
          geoArr[o + 1] = c.z;
          geoArr[o + 2] = c.radius;
          geoArr[o + 3] = c.rotY;

          baseArr[o] = c.baseDeltaY;
          baseArr[o + 1] = c.y;
          baseArr[o + 2] = c.normalX;
          baseArr[o + 3] = c.normalZ;

          this._pos.set(c.x, c.y, c.z);
          this._quat.identity();
          this._scale.set(c.radius, 1, c.radius);
          this._mat4.compose(this._pos, this._quat, this._scale);
          this.craterPool.setMatrixAt(count, this._mat4);
        }
        metaArr[o] = c.ageSec;
        metaArr[o + 1] = c.evictFade;
        metaArr[o + 2] = c.matMode;
        metaArr[o + 3] = c.tier * 2.0 + c.variant; // 0/1=light, 2/3=medium, 4/5=heavy
        count += 1;
      }

      this._activeCraterCount = count;
      this._activeMajorCraterCount = majorCount;
      this._activeLightCraterCount = lightCount;
      this._materialCounts.mud = mudCount;
      this._materialCounts.concrete = concCount;
      this._materialCounts.mixed = mixedCount;

      this.craterPool.count = count;
      this.craterPool.visible = count > 0;
      if (count > 0) {
        if (fullUpload) {
          this.craterPool.instanceMatrix.needsUpdate = true;
          this._craterAttrGeo.needsUpdate = true;
          this._craterAttrBase.needsUpdate = true;
        }
        this._craterAttrMeta.needsUpdate = true;
      }
    }

    if (this._rubbleDirty || anyRubbleDynamic) {
      const fullUpload = this._rubbleDirty;
      this._rubbleDirty = false;
      const metaArr = this._rubbleAttrMeta.array;
      let count = 0;

      for (let i = 0; i < MAX_CRATER_RUBBLE; i += 1) {
        const rb = this._rubbleSlots[i];
        if (!rb.active) continue;
        const owner = this._craterSlots[rb.ownerSlot];
        if (!owner || !owner.active || owner.gen !== rb.ownerGen) {
          rb.active = false;
          continue;
        }
        rb.evictFade = owner.evictFade;

        if (fullUpload) {
          this._pos.set(rb.x, rb.y, rb.z);
          this._euler.set(rb.pitch, rb.yaw, rb.roll, 'YXZ');
          this._quat.setFromEuler(this._euler);
          this._scale.set(rb.sx, rb.sy, rb.sz);
          this._mat4.compose(this._pos, this._quat, this._scale);
          this.rubblePool.setMatrixAt(count, this._mat4);
        }
        const o = count * 4;
        metaArr[o] = rb.matType;
        metaArr[o + 1] = rb.shade;
        metaArr[o + 2] = rb.evictFade;
        metaArr[o + 3] = rb.minShowSpan;
        count += 1;
      }

      this._activeRubbleCount = count;
      this.rubblePool.count = count;
      this.rubblePool.visible = this.l2Enabled && count > 0;
      if (count > 0) {
        if (fullUpload) {
          this.rubblePool.instanceMatrix.needsUpdate = true;
        }
        this._rubbleAttrMeta.needsUpdate = true;
      }
    }
  }

  clearAll() {
    for (let i = 0; i < MAX_CRATERS; i += 1) {
      const c = this._craterSlots[i];
      c.active = false;
      c.ageSec = 0;
      c.evicting = false;
      c.evictElapsed = 0;
      c.evictFade = 1.0;
    }
    for (let i = 0; i < MAX_CRATER_RUBBLE; i += 1) {
      this._rubbleSlots[i].active = false;
    }
    this._rubbleCursor = 0;
    this._activeCraterCount = 0;
    this._activeMajorCraterCount = 0;
    this._activeLightCraterCount = 0;
    this._activeRubbleCount = 0;
    this._dedupedCraterCount = 0;
    this._waterBlockedCount = 0;
    this._buildingBlockedCount = 0;
    this._buildingShrunkCount = 0;
    this._softEvictedCount = 0;
    this._materialCounts.mud = 0;
    this._materialCounts.concrete = 0;
    this._materialCounts.mixed = 0;
    this._craterDirty = true;
    this._rubbleDirty = true;
    this._craterZoneVersion += 1;
    this.craterPool.count = 0;
    this.craterPool.visible = false;
    this.rubblePool.count = 0;
    this.rubblePool.visible = false;
  }

  getStats() {
    const craterDC = this.craterPool?.visible && this.craterPool.count > 0 ? 1 : 0;
    const rubbleDC = this.rubblePool?.visible && this.rubblePool.count > 0 ? 1 : 0;
    return {
      version: this.version,
      activeCraters: this._activeCraterCount,
      maxCraters: MAX_CRATERS,
      majorCraterSlots: MAJOR_CRATER_SLOTS,
      lightCraterSlots: LIGHT_CRATER_SLOTS,
      activeMajorCraters: this._activeMajorCraterCount,
      activeLightCraters: this._activeLightCraterCount,
      activeRubbleCount: this._activeRubbleCount,
      maxRubbleSlots: MAX_CRATER_RUBBLE,
      dedupedCraters: this._dedupedCraterCount,
      waterBlockedCount: this._waterBlockedCount,
      buildingBlockedCount: this._buildingBlockedCount,
      buildingShrunkCount: this._buildingShrunkCount,
      softEvictedCount: this._softEvictedCount,
      materialCounts: { ...this._materialCounts },
      craterDrawCalls: craterDC,
      rubbleDrawCalls: rubbleDC,
      totalGroundDrawCalls: craterDC + rubbleDC,
      renderOrder: this.craterPool?.renderOrder ?? 0,
      inPass1SceneRoot: this.groundCraterRoot?.parent === this.scene,
      pomEnabled: this.pomEnabled,
      pomScale: Number(this.pomScale.toFixed(3)),
      l2Enabled: this.l2Enabled,
      atlasReady: Boolean(this._atlasTex),
      hasHeightMap: this._hasHeightMap,
      fogEnabled: this._sharedUniforms.uFogEnabled.value > 0.5,
      composerFogActive: this.composerFogActive,
    };
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.groundCraterRoot?.removeFromParent?.();
    for (const m of [this.craterPool, this.rubblePool]) {
      m?.geometry?.dispose?.();
      m?.material?.dispose?.();
      if (m?.isInstancedMesh && typeof m.dispose === 'function') m.dispose();
    }
    this._atlasTex?.dispose?.();
    this._dummyHeightTex?.dispose?.();
    this._dummyFogTex?.dispose?.();
    this._fogTex?.dispose?.();
  }
}
