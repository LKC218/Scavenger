/**
 * Scavenger 9km 多战区地表血海与焦痕分块画布池（R/G/B 通道三阶段物理老化 · LRU 动态回收）。
 *
 * 架构特性：
 * 1. 9km 多战区 LRU 分块池：按世界 256m×256m 网格按需惰性分配最多 6 块 512×512 贴地画布（单块 1 MiB，满载 6 MiB），
 *    彻底解除旧单张 340m 静态死框，原生支持东/西多线作战同时保留战痕；跨块印记自动双侧落笔零接缝；
 * 2. RGBA 通道语义编码（零新增 DC，无 Canvas2D 预乘串色）：
 *    - R：液态血迹强度（独立衰减，寿命 ~75–80s）
 *    - G：爆炸焦黑炭痕强度（独立慢衰减，寿命 ~180s，作为战线地标留存更久）
 *    - B：血液新鲜度 Freshness（新血置 255；泼在陈年黑血上瞬间重燃湿润鲜暗红，根治满血饱和麻木）
 *    - A：活跃掩码 max(R, G)
 * 3. 整型步进老化（彻底消灭 Canvas2D 8-bit 乘法舍入卡死在 alpha≈0.10 的永久残影）：
 *    每 2.5s 仅扫描各区块真实活跃包围盒执行整型步减，全归零后自动隐藏回归 0 DrawCall / 0 上传；
 * 4. 540p 锐利无 Mipmap + 10Hz 节流合并 + 大爆炸即时直通提交，严格采样权威 fog-of-war-v1 迷雾零泄露。
 */

import * as THREE from 'three';
import { AIRBASE_BOUNDS } from './尸群契约.mjs';

export const BLOOD_TILE_SIZE = 512;
export const BLOOD_TILE_SPAN_M = 256;
export const BLOOD_MAX_TILES = 6;

const GRID_SEGMENTS = 32;
const UPLOAD_INTERVAL_MS = 100; // 常规交火 ~10Hz 合并上传
const BURST_FLUSH_STAMPS = 20;  // 单周期 >=20 笔写入（大爆炸/百杀）即时直通上传
const OXIDIZE_INTERVAL_MS = 2500; // 每 2.5s 整型步进老化
const DECAY_R_STEP = 8;  // 255 / 8 * 2.5s ≈ 80s 彻底风干归零
const DECAY_B_STEP = 11; // 255 / 11 * 2.5s ≈ 58s 从湿润鲜暗红氧化至干涸黑褐
const DECAY_G_STEP = 3;  // 220 / 3 * 2.5s ≈ 183s 焦黑弹坑长效留存
const MAX_DROPLETS_PER_SYNC = 96;

function hash32(n) {
  let x = (n | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

const BLOOD_SEA_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec2 vWorldXZ;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldXZ = wp.xz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BLOOD_SEA_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uBloodTex;
  uniform sampler2D uFogTex;
  uniform float uFogEnabled;
  uniform vec4 uFogBounds;
  uniform vec2 uFogGridSize;
  varying vec2 vUv;
  varying vec2 vWorldXZ;

  float bloodHash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 19.19);
    return fract(p.x * p.y);
  }
  float bloodNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = bloodHash21(i);
    float b = bloodHash21(i + vec2(1.0, 0.0));
    float c = bloodHash21(i + vec2(0.0, 1.0));
    float d = bloodHash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec4 b = texture2D(uBloodTex, vUv);
    float bloodStr = b.r;
    float scorchStr = b.g;
    float fresh = b.b;
    if (bloodStr < 0.015 && scorchStr < 0.015) discard;

    if (uFogEnabled > 0.5) {
      vec2 uvFog = clamp((vWorldXZ - uFogBounds.xy) / uFogBounds.zw, 0.0, 1.0);
      vec2 texUv = (uvFog * (uFogGridSize - 1.0) + 0.5) / uFogGridSize;
      float liveAlpha = texture2D(uFogTex, texUv).r;
      if (liveAlpha < 0.22) discard;
    }

    // 三层世界空间高频噪点（跨 256m 区块天然连续零接缝）
    float nCoarse = bloodNoise(vWorldXZ * 1.35);
    float nFine = bloodNoise(vWorldXZ * 4.45 + vec2(13.7, -9.3));
    float nSpeck = bloodNoise(vWorldXZ * 9.8 - vec2(4.1, 17.2));
    float erodeMask = nCoarse * 0.48 + nFine * 0.36 + nSpeck * 0.16;

    // 1) 液态血迹三阶段物理老化：
    //    fresh高(0~25s) 湿润深暗红 -> fresh中(25~55s) 氧化暗褐 -> fresh低(55~80s) 噪点加速边缘干结剥落
    float dryFactor = 1.0 - smoothstep(0.08, 0.72, fresh);
    float bloodErodeThr = erodeMask * (0.36 + dryFactor * 0.34);
    float bloodEroded = smoothstep(bloodErodeThr, bloodErodeThr + 0.18, bloodStr * 1.34);
    float bloodCore = smoothstep(0.22, 0.72, bloodStr);
    float bloodAlpha = clamp((bloodEroded * 0.64 + bloodCore * 0.36) * min(bloodStr * 1.38, 0.76), 0.0, 0.76);

    // 方案 A 线性空间色阶：湿润深暗红 -> 氧化黑褐凝血（新血重燃 fresh=1 时在陈年黑血上立刻绽出湿润层次）
    vec3 wetEdge = vec3(0.052, 0.0055, 0.0050);
    vec3 wetBody = vec3(0.128, 0.0100, 0.0085);
    vec3 wetHighlight = vec3(0.185, 0.0130, 0.0105);
    vec3 wetBlood = mix(wetEdge, wetBody, clamp(bloodCore * 0.72 + nFine * 0.28, 0.0, 1.0));
    wetBlood = mix(wetBlood, wetHighlight, smoothstep(0.54, 0.90, bloodStr) * (0.42 + nCoarse * 0.36));

    vec3 dryBlood = mix(vec3(0.028, 0.0075, 0.0068), vec3(0.056, 0.0140, 0.0120), nFine * 0.65 + bloodCore * 0.35);
    vec3 bloodCol = mix(wetBlood, dryBlood, dryFactor);

    // 2) 独立长效爆炸与火烧焦痕（撕裂锐利焦黑碳化边缘，杜绝大片浅灰脏影）
    float scorchEroded = smoothstep(erodeMask * 0.36, erodeMask * 0.36 + 0.14, scorchStr * 1.38);
    float scorchAlpha = clamp((scorchEroded * 0.72 + smoothstep(0.32, 0.82, scorchStr) * 0.28) * min(scorchStr * 1.30, 0.76), 0.0, 0.76);
    vec3 scorchCol = mix(vec3(0.010, 0.009, 0.009), vec3(0.028, 0.024, 0.021), nFine);

    // 3) 合成：湿润新血浮于焦痕之上，老干血与焦灰自然融合
    float bloodWeight = bloodAlpha * (0.58 + 0.42 * fresh);
    float totalWeight = bloodWeight + scorchAlpha * (1.0 - bloodWeight * 0.65);
    if (totalWeight < 0.020) discard;
    vec3 finalCol = mix(scorchCol, bloodCol, clamp(bloodWeight / max(1e-4, totalWeight), 0.0, 1.0));
    float finalAlpha = clamp(max(bloodAlpha, scorchAlpha) + min(bloodAlpha, scorchAlpha) * 0.18, 0.0, 0.80);
    if (finalAlpha < 0.020) discard;
    gl_FragColor = vec4(finalCol, finalAlpha);
  }
`;

export class BattlefieldBloodSeaLayer {
  constructor({
    scene = null,
    support = null,
    centerX = 0,
    centerZ = 85,
    spanM = BLOOD_TILE_SPAN_M,
    maxTiles = BLOOD_MAX_TILES,
  } = {}) {
    this.scene = scene || null;
    this.support = support || null;
    this.centerX = Number.isFinite(centerX) ? centerX : 0;
    this.centerZ = Number.isFinite(centerZ) ? centerZ : 85;
    this.tileSpanM = Math.max(64, Number(spanM) || BLOOD_TILE_SPAN_M);
    this.spanM = this.tileSpanM;
    this.maxTiles = Math.max(1, Math.min(12, Math.round(Number(maxTiles) || BLOOD_MAX_TILES)));
    this.disposed = false;
    this.enabled = true;
    this.oxidizeEnabled = true;

    this._stampSeq = 0;
    this._totalStamps = 0;
    this._killStamps = 0;
    this._gibStamps = 0;
    this._crushStamps = 0;
    this._blastStamps = 0;
    this._scorchStamps = 0;
    this._dropletStamps = 0;
    this._dropletsSinceSync = 0;
    this._evictedTiles = 0;
    this._dirtyUploads = 0;
    this._lastNowMs = 0;
    this._lastOxidizeMs = -Infinity;
    this._focusX = this.centerX;
    this._focusZ = this.centerZ;

    // 共享权威迷雾纹理（所有活跃区块共享同一份 1× 迷雾 DataTexture）
    const initFog = new Uint8Array([255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 0]);
    const fogTex = new THREE.DataTexture(initFog, 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
    fogTex.minFilter = THREE.LinearFilter;
    fogTex.magFilter = THREE.LinearFilter;
    fogTex.wrapS = THREE.ClampToEdgeWrapping;
    fogTex.wrapT = THREE.ClampToEdgeWrapping;
    fogTex.generateMipmaps = false;
    fogTex.flipY = false;
    fogTex.needsUpdate = true;
    this._fogTex = fogTex;
    this._fogTexW = 2;
    this._fogTexH = 2;
    this._fogGridVer = -1;
    this._sharedFogUniforms = {
      uFogTex: { value: fogTex },
      uFogEnabled: { value: 0.0 },
      uFogBounds: {
        value: new THREE.Vector4(
          AIRBASE_BOUNDS.minX,
          AIRBASE_BOUNDS.minZ,
          AIRBASE_BOUNDS.maxX - AIRBASE_BOUNDS.minX,
          AIRBASE_BOUNDS.maxZ - AIRBASE_BOUNDS.minZ,
        ),
      },
      uFogGridSize: { value: new THREE.Vector2(2, 2) },
    };

    // 根容器同时兼容旧 .mesh 访问（仅当有活跃区块且启用时可见）
    const rootGroup = new THREE.Group();
    rootGroup.name = 'horde_battlefield_blood_sea';
    rootGroup.visible = false;
    this._rootGroup = rootGroup;
    this.mesh = rootGroup;
    if (this.scene) this.scene.add(rootGroup);

    // 惰性分配的战区块池：key = `${tx},${tz}` -> tile 对象
    this._tiles = [];
    this._tileByKey = new Map();
    this._lastActiveTileCount = 0;
  }

  _tileCoordsOf(wx, wz) {
    const tx = Math.floor(wx / this.tileSpanM);
    const tz = Math.floor(wz / this.tileSpanM);
    return [tx, tz];
  }

  // 只预编译首块材质。实际贴图、细分网格和地形采样继续等落点出现后再分配。
  prepareSurfaceMaterial() {
    if (this.disposed || this._tiles.length) return null;
    this._warmMaterial ??= this._createMaterial();
    return this._warmMaterial;
  }

  _createMaterial() {
    return new THREE.ShaderMaterial({
      name: 'ScavengerBattlefieldBloodSeaShader',
      uniforms: {
        uBloodTex: { value: null },
        uFogTex: this._sharedFogUniforms.uFogTex,
        uFogEnabled: this._sharedFogUniforms.uFogEnabled,
        uFogBounds: this._sharedFogUniforms.uFogBounds,
        uFogGridSize: this._sharedFogUniforms.uFogGridSize,
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      vertexShader: BLOOD_SEA_VERTEX_SHADER,
      fragmentShader: BLOOD_SEA_FRAGMENT_SHADER,
    });
  }

  _createTileSlot() {
    const data = new Uint8ClampedArray(BLOOD_TILE_SIZE * BLOOD_TILE_SIZE * 4);
    const texture = new THREE.DataTexture(data, BLOOD_TILE_SIZE, BLOOD_TILE_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    texture.colorSpace = THREE.NoColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.flipY = false;
    texture.needsUpdate = true;

    const geo = new THREE.PlaneGeometry(this.tileSpanM, this.tileSpanM, GRID_SEGMENTS, GRID_SEGMENTS);
    geo.rotateX(-Math.PI / 2);

    const mat = this._warmMaterial || this._createMaterial();
    this._warmMaterial = null;
    mat.uniforms.uBloodTex.value = texture;

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `horde_blood_tile_${this._tiles.length}`;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 1;
    mesh.visible = false;
    this._rootGroup.add(mesh);

    const tile = {
      key: '',
      tx: 0,
      tz: 0,
      minX: 0,
      minZ: 0,
      centerX: 0,
      centerZ: 0,
      data,
      texture,
      mesh,
      hasContent: false,
      dirty: false,
      pendingStamps: 0,
      lastUploadMs: -Infinity,
      lastTouchMs: 0,
      activeMinX: BLOOD_TILE_SIZE,
      activeMinY: BLOOD_TILE_SIZE,
      activeMaxX: -1,
      activeMaxY: -1,
      dirtyMinX: BLOOD_TILE_SIZE,
      dirtyMinY: BLOOD_TILE_SIZE,
      dirtyMaxX: -1,
      dirtyMaxY: -1,
    };
    this._tiles.push(tile);
    return tile;
  }

  _clearTileBuffer(tile) {
    if (tile.activeMaxX >= tile.activeMinX && tile.activeMaxY >= tile.activeMinY) {
      const data = tile.data;
      const x0 = clamp(tile.activeMinX, 0, BLOOD_TILE_SIZE - 1);
      const x1 = clamp(tile.activeMaxX, 0, BLOOD_TILE_SIZE - 1);
      const y0 = clamp(tile.activeMinY, 0, BLOOD_TILE_SIZE - 1);
      const y1 = clamp(tile.activeMaxY, 0, BLOOD_TILE_SIZE - 1);
      for (let py = y0; py <= y1; py++) {
        const rowOff = (py * BLOOD_TILE_SIZE + x0) * 4;
        data.fill(0, rowOff, rowOff + (x1 - x0 + 1) * 4);
      }
    } else {
      tile.data.fill(0);
    }
    tile.hasContent = false;
    tile.dirty = false;
    tile.pendingStamps = 0;
    tile.activeMinX = BLOOD_TILE_SIZE;
    tile.activeMinY = BLOOD_TILE_SIZE;
    tile.activeMaxX = -1;
    tile.activeMaxY = -1;
    tile.dirtyMinX = BLOOD_TILE_SIZE;
    tile.dirtyMinY = BLOOD_TILE_SIZE;
    tile.dirtyMaxX = -1;
    tile.dirtyMaxY = -1;
    tile.mesh.visible = false;
  }

  _conformTileToTerrain(tile, tx, tz) {
    const minX = tx * this.tileSpanM;
    const minZ = tz * this.tileSpanM;
    const cx = minX + this.tileSpanM * 0.5;
    const cz = minZ + this.tileSpanM * 0.5;
    tile.tx = tx;
    tile.tz = tz;
    tile.minX = minX;
    tile.minZ = minZ;
    tile.centerX = cx;
    tile.centerZ = cz;
    tile.mesh.position.set(cx, 0, cz);
    const pos = tile.mesh.geometry.getAttribute('position');
    const support = this.support;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const h = support?.heightAt?.(cx + lx, cz + lz);
      pos.setY(i, (Number.isFinite(h) ? h : 0) + 0.08);
    }
    pos.needsUpdate = true;
  }

  _acquireTile(tx, tz) {
    const key = `${tx},${tz}`;
    const existing = this._tileByKey.get(key);
    if (existing) {
      existing.lastTouchMs = this._lastNowMs;
      return existing;
    }

    // 1. 优先复用已风干休眠的空闲槽位
    let tile = null;
    for (let i = 0; i < this._tiles.length; i++) {
      if (!this._tiles[i].hasContent) {
        tile = this._tiles[i];
        break;
      }
    }
    // 2. 若未达上限则惰性创建新区块
    if (!tile && this._tiles.length < this.maxTiles) {
      tile = this._createTileSlot();
    }
    // 3. 已达上限：按「距当前相机焦点远 + 最久未触碰」综合评分 LRU 淘汰
    if (!tile) {
      let bestScore = -Infinity;
      let victim = this._tiles[0];
      for (let i = 0; i < this._tiles.length; i++) {
        const cand = this._tiles[i];
        const ageSec = Math.max(0, (this._lastNowMs - cand.lastTouchMs) * 0.001);
        const distM = Math.hypot(cand.centerX - this._focusX, cand.centerZ - this._focusZ);
        const score = ageSec * 4.0 + distM * 0.35;
        if (score > bestScore) {
          bestScore = score;
          victim = cand;
        }
      }
      tile = victim;
      this._evictedTiles++;
    }

    if (tile.key) this._tileByKey.delete(tile.key);
    this._clearTileBuffer(tile);
    tile.key = key;
    tile.lastTouchMs = this._lastNowMs;
    this._conformTileToTerrain(tile, tx, tz);
    tile.texture.needsUpdate = true;
    this._tileByKey.set(key, tile);
    return tile;
  }

  /**
   * 世界坐标 -> 区块内像素浮点坐标（与 PlaneGeometry rotateX(-PI/2) + DataTexture flipY=false 精确一一对应）。
   */
  _worldToTilePixel(tile, wx, wz) {
    const u = (wx - tile.minX) / this.tileSpanM;
    const v = 1.0 - (wz - tile.minZ) / this.tileSpanM;
    return [u * BLOOD_TILE_SIZE, v * BLOOD_TILE_SIZE];
  }

  /**
   * 零分配光栅化旋转椭圆至区块 R/G/B/A 通道：
   * - isScorch=false（血液）：累加 R、刷新 B=255 新鲜度（重燃旧黑血层次），不污染底下的焦痕 G；
   * - isScorch=true（焦痕）：累加 G，轻微烤干底部血液新鲜度 B，不冲灰周围血色。
   */
  _rasterEllipse(tile, cx, cy, rx, ry, angle, peakVal, isScorch = false, freshVal = 255) {
    const rMax = Math.max(rx, ry);
    if (rMax < 0.35 || peakVal <= 0) return false;
    const x0 = Math.max(0, Math.floor(cx - rMax - 1));
    const x1 = Math.min(BLOOD_TILE_SIZE - 1, Math.ceil(cx + rMax + 1));
    const y0 = Math.max(0, Math.floor(cy - rMax - 1));
    const y1 = Math.min(BLOOD_TILE_SIZE - 1, Math.ceil(cy + rMax + 1));
    if (x0 > x1 || y0 > y1) return false;

    const cosA = Math.cos(-angle);
    const sinA = Math.sin(-angle);
    const invRx2 = 1.0 / Math.max(0.25, rx * rx);
    const invRy2 = 1.0 / Math.max(0.25, ry * ry);
    const data = tile.data;
    let wrote = false;

    for (let py = y0; py <= y1; py++) {
      const dy = (py + 0.5) - cy;
      const rowBase = py * BLOOD_TILE_SIZE;
      for (let px = x0; px <= x1; px++) {
        const dx = (px + 0.5) - cx;
        const lx = dx * cosA - dy * sinA;
        const ly = dx * sinA + dy * cosA;
        const d2 = lx * lx * invRx2 + ly * ly * invRy2;
        if (d2 >= 1.0) continue;
        // 柔和径向衰减（核厚边柔）
        const falloff = (1.0 - d2);
        const add = Math.round(peakVal * falloff * (0.55 + 0.45 * falloff));
        if (add <= 0) continue;
        const o = (rowBase + px) * 4;
        if (isScorch) {
          const nextG = data[o + 1] + add;
          data[o + 1] = nextG > 255 ? 255 : nextG;
          // 焦痕热烘烤干压暗底部老血（降低鲜度 B 并轻微碳化过鲜的 R）
          if (data[o + 2] > 0) {
            const burnB = add >> 1;
            data[o + 2] = data[o + 2] > burnB ? (data[o + 2] - burnB) : 0;
          }
          if (data[o] > 32) {
            const burnR = add >> 3;
            data[o] = data[o] > burnR + 32 ? (data[o] - burnR) : 32;
          }
        } else {
          const nextR = data[o] + add;
          data[o] = nextR > 255 ? 255 : nextR;
          // 新血泼落瞬间重燃新鲜度 B（即使落在陈年黑褐血海上也立刻绽开湿润鲜暗红！）
          const nextB = Math.round(freshVal * Math.min(1.0, falloff * 1.45));
          if (nextB > data[o + 2]) data[o + 2] = nextB;
        }
        data[o + 3] = data[o] > data[o + 1] ? data[o] : data[o + 1];
        wrote = true;
      }
    }

    if (wrote) {
      if (x0 < tile.activeMinX) tile.activeMinX = x0;
      if (y0 < tile.activeMinY) tile.activeMinY = y0;
      if (x1 > tile.activeMaxX) tile.activeMaxX = x1;
      if (y1 > tile.activeMaxY) tile.activeMaxY = y1;
      if (x0 < tile.dirtyMinX) tile.dirtyMinX = x0;
      if (y0 < tile.dirtyMinY) tile.dirtyMinY = y0;
      if (x1 > tile.dirtyMaxX) tile.dirtyMaxX = x1;
      if (y1 > tile.dirtyMaxY) tile.dirtyMaxY = y1;
      tile.hasContent = true;
      tile.dirty = true;
      tile.pendingStamps++;
      tile.lastTouchMs = this._lastNowMs;
      if (this.enabled) {
        tile.mesh.visible = true;
        this._rootGroup.visible = true;
      }
    }
    return wrote;
  }

  _forAffectedTiles(wx, wz, reachM, fn) {
    const r = Math.max(0.5, reachM);
    const tx0 = Math.floor((wx - r) / this.tileSpanM);
    const tx1 = Math.floor((wx + r) / this.tileSpanM);
    const tz0 = Math.floor((wz - r) / this.tileSpanM);
    const tz1 = Math.floor((wz + r) / this.tileSpanM);
    let any = false;
    for (let tz = tz0; tz <= tz1; tz++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const tile = this._acquireTile(tx, tz);
        const [px, py] = this._worldToTilePixel(tile, wx, wz);
        if (fn(tile, px, py)) any = true;
      }
    }
    return any;
  }

  /**
   * 击杀 / 过量解体 / 履带碾压地表烙印（跨 256m 区块自动无缝落笔，重燃新鲜度 B）。
   */
  stampKill(wx, wz, yaw = 0, kind = 'kill', dirX = 0, dirZ = 0) {
    if (this.disposed || !Number.isFinite(wx) || !Number.isFinite(wz)) return false;
    const seq = ++this._stampSeq;
    const pxPerM = BLOOD_TILE_SIZE / this.tileSpanM;
    const r0 = hash32(seq * 13 + 1);
    const r1 = hash32(seq * 17 + 3);
    const r2 = hash32(seq * 29 + 7);
    const isCrush = kind === 'crush';
    const isGib = kind === 'gib';
    const dLen = Math.hypot(dirX, dirZ);
    const hasDir = dLen > 1e-3;
    // 注意：世界 +Z 对应纹理 -Y（flipY=false），方向角转换至像素空间时取 -dirZ
    const worldAng = hasDir ? Math.atan2(dirZ, dirX) : (Number.isFinite(yaw) ? yaw : r0 * Math.PI * 2);
    const pixAng = -worldAng;
    const reachM = isGib ? 3.8 : (isCrush ? 2.6 : 2.3);

    const wrote = this._forAffectedTiles(wx, wz, reachM, (tile, cx, cy) => {
      let ok = false;
      if (isCrush) {
        const trackAng = -(Number.isFinite(yaw) ? yaw : r0 * Math.PI * 2);
        const trackLen = (1.35 + r0 * 0.72) * pxPerM;
        const trackW = (0.36 + r1 * 0.18) * pxPerM;
        const nx = -Math.sin(trackAng), ny = Math.cos(trackAng);
        const off = trackW * 1.15;
        if (this._rasterEllipse(tile, cx - nx * off, cy - ny * off, trackLen, trackW, trackAng, 165, false, 255)) ok = true;
        if (this._rasterEllipse(tile, cx + nx * off, cy + ny * off, trackLen, trackW, trackAng, 165, false, 255)) ok = true;
        if (this._rasterEllipse(tile, cx, cy, trackLen * 0.65, trackW * 0.9, trackAng, 130, false, 240)) ok = true;
      } else if (isGib) {
        const coreR = (0.82 + r0 * 0.48) * pxPerM;
        const cosD = Math.cos(pixAng), sinD = Math.sin(pixAng);
        for (let l = 0; l < 3; l++) {
          const la = (hash32(seq * 19 + l * 7) - 0.5) * Math.PI * 2;
          const loff = coreR * (0.16 + hash32(seq * 23 + l * 13) * 0.44);
          const ox = Math.cos(la) * loff + cosD * coreR * (0.22 + l * 0.08);
          const oy = Math.sin(la) * loff + sinD * coreR * (0.22 + l * 0.08);
          const lr = coreR * (0.52 + hash32(seq * 31 + l * 17) * 0.48);
          if (this._rasterEllipse(tile, cx + ox, cy + oy, lr * 1.25, lr * 0.78, pixAng + (hash32(seq * 37 + l * 5) - 0.5) * 0.7, 178, false, 255)) ok = true;
        }
        // 3~4 条方向性泼溅拉长血舌
        const sprays = 3 + (seq & 1);
        for (let d = 0; d < sprays; d++) {
          const coneAng = pixAng + (hash32(seq * 41 + d * 11) - 0.5) * 1.05;
          const hLen = hash32(seq * 53 + d * 19);
          const len = (0.95 + hLen * 2.15) * pxPerM;
          const wid = (0.22 + (1 - hLen) * 0.20) * pxPerM;
          const dist = coreR * 0.35 + len * 0.55;
          if (this._rasterEllipse(tile, cx + Math.cos(coneAng) * dist, cy + Math.sin(coneAng) * dist, len * 0.62, wid, coneAng, 145, false, 255)) ok = true;
        }
      } else {
        const baseR = (0.64 + r0 * 0.38) * pxPerM;
        const cosD = Math.cos(pixAng), sinD = Math.sin(pixAng);
        for (let l = 0; l < 2; l++) {
          const la = hash32(seq * 19 + l * 11) * Math.PI * 2;
          const loff = baseR * (0.14 + hash32(seq * 23 + l * 17) * 0.36);
          const ox = Math.cos(la) * loff + cosD * baseR * 0.18;
          const oy = Math.sin(la) * loff + sinD * baseR * 0.18;
          const lr = baseR * (0.58 + hash32(seq * 31 + l * 13) * 0.42);
          if (this._rasterEllipse(tile, cx + ox, cy + oy, lr * (1.02 + r1 * 0.28), lr * (0.76 + r2 * 0.24), pixAng, 152, false, 255)) ok = true;
        }
        // 2 条方向溅射细舌
        for (let d = 0; d < 2; d++) {
          const coneAng = pixAng + (hasDir ? (hash32(seq * 41 + d * 11) - 0.5) * 1.15 : hash32(seq * 41 + d * 11) * Math.PI * 2);
          const dist = (0.65 + hash32(seq * 53 + d * 19) * 1.25) * pxPerM;
          const len = (0.42 + hash32(seq * 67 + d * 23) * 0.52) * pxPerM;
          const wid = (0.18 + hash32(seq * 71 + d * 29) * 0.16) * pxPerM;
          if (this._rasterEllipse(tile, cx + Math.cos(coneAng) * dist, cy + Math.sin(coneAng) * dist, len, wid, coneAng, 128, false, 250)) ok = true;
        }
      }
      return ok;
    });

    if (wrote) {
      this._totalStamps++;
      if (isCrush) this._crushStamps++;
      else if (isGib) this._gibStamps++;
      else this._killStamps++;
    }
    return wrote;
  }

  /**
   * 爆炸着弹点辐射星芒焦痕（仅写 G 通道长效留存 ~180s，支持跨 256m 区块零接缝）。
   */
  stampScorch(wx, wz, radiusM = 6.0) {
    if (this.disposed || !Number.isFinite(wx) || !Number.isFinite(wz)) return false;
    const seq = ++this._stampSeq;
    const pxPerM = BLOOD_TILE_SIZE / this.tileSpanM;
    const radM = clamp(Number(radiusM) || 6.0, 1.8, 26.0);
    const radPx = radM * pxPerM;
    const reachM = radM * 1.38;

    const wrote = this._forAffectedTiles(wx, wz, reachM, (tile, cx, cy) => {
      let ok = false;
      // 1) 深炭黑主焦坑 + 烟熏外圈
      if (this._rasterEllipse(tile, cx, cy, radPx * 0.56, radPx * 0.56, 0, 215, true)) ok = true;
      if (this._rasterEllipse(tile, cx, cy, radPx, radPx, 0, 125, true)) ok = true;
      // 2) 16 条放射星芒冲刷沟槽（打破正圆）
      const rays = 16;
      for (let k = 0; k < rays; k++) {
        const a = (k / rays) * Math.PI * 2 + (hash32(seq * 71 + k * 13) - 0.5) * 0.34;
        const reach = radPx * (0.64 + hash32(seq * 83 + k * 29) * 0.68);
        const rx = reach * 0.54;
        const ry = (0.34 + hash32(seq * 97 + k * 31) * 0.62) * pxPerM;
        const mid = reach * 0.52;
        if (this._rasterEllipse(tile, cx + Math.cos(a) * mid, cy + Math.sin(a) * mid, rx, ry, a, k % 3 === 0 ? 115 : 82, true)) ok = true;
      }
      return ok;
    });

    if (wrote) {
      this._totalStamps++;
      this._scorchStamps++;
    }
    return wrote;
  }

  stampBlast(wx, wz, radiusM = 6.0) {
    this._blastStamps++;
    return this.stampScorch(wx, wz, Math.min(12.0, Number(radiusM) || 6.0));
  }

  /**
   * 尸体快速烧融落印的紧凑细碎焦斑（去外圈灰晕，避免草地孤立圆点）。
   */
  stampCharSpot(wx, wz, radiusM = 1.25) {
    if (this.disposed || !Number.isFinite(wx) || !Number.isFinite(wz)) return false;
    const seq = ++this._stampSeq;
    const pxPerM = BLOOD_TILE_SIZE / this.tileSpanM;
    const radM = clamp((Number(radiusM) || 1.25) * 0.78, 0.45, 4.2);
    const radPx = radM * pxPerM;
    const baseA = hash32(seq * 41 + 17) * Math.PI * 2;
    const wrote = this._forAffectedTiles(wx, wz, radM * 1.35, (tile, cx, cy) => {
      let ok = false;
      // 3 瓣紧凑低对比细碎碳焦，避免草地上出现孤立灰黑波点
      for (let k = 0; k < 3; k++) {
        const a = baseA + k * 2.09 + (hash32(seq * 59 + k * 13) - 0.5) * 0.95;
        const dist = radPx * (0.10 + hash32(seq * 73 + k * 19) * 0.30);
        const rx = radPx * (0.28 + hash32(seq * 89 + k * 23) * 0.32);
        const ry = radPx * (0.16 + hash32(seq * 97 + k * 29) * 0.20);
        if (this._rasterEllipse(tile, cx + Math.cos(a) * dist, cy + Math.sin(a) * dist, rx, ry, a, 96, true)) ok = true;
      }
      return ok;
    });
    if (wrote) {
      this._totalStamps++;
      this._scorchStamps++;
    }
    return wrote;
  }

  /**
   * 沿喷火扇区方向刷出连贯不规则焦黑碎斑带（6 段错落重叠主带 + 侧翼碎瓣，消除孤立椭圆黑斑）。
   */
  stampFlameStreak(ox, oz, yawRad, rangeM = 24.0, halfSpreadRad = 0.48) {
    if (this.disposed || !Number.isFinite(ox) || !Number.isFinite(oz) || !Number.isFinite(yawRad)) return false;
    const seq = ++this._stampSeq;
    const pxPerM = BLOOD_TILE_SIZE / this.tileSpanM;
    const rMax = clamp(Number(rangeM) || 24.0, 4.0, 38.0);
    const baseJitter = (hash32(seq * 47 + 11) - 0.5) * halfSpreadRad * 0.65;
    let wroteAny = false;
    for (let s = 0; s < 6; s++) {
      const frac = 0.18 + s * 0.145 + (hash32(seq * 71 + s * 23) - 0.5) * 0.04;
      const swayA = baseJitter + (hash32(seq * 53 + s * 19) - 0.5) * halfSpreadRad * 0.42;
      const a = yawRad + swayA;
      const dist = rMax * frac;
      const wx = ox + Math.sin(a) * dist;
      const wz = oz + Math.cos(a) * dist;
      const lenM = 2.6 + frac * 3.0;
      const widM = 0.95 + frac * 1.45;
      const canvasAng = Math.atan2(Math.cos(a), Math.sin(a)) + (hash32(seq * 83 + s * 13) - 0.5) * 0.45;
      const rx = lenM * 0.55 * pxPerM;
      const ry = widM * 0.55 * pxPerM;
      const wrote = this._forAffectedTiles(wx, wz, Math.max(lenM, widM) * 0.95, (tile, cx, cy) => {
        let ok = false;
        if (this._rasterEllipse(tile, cx, cy, rx * 0.78, ry * 0.72, canvasAng, 122, true)) ok = true;
        // 叠加两瓣偏转碎斑打破椭圆轮廓
        const offA = canvasAng + 0.9 + (hash32(seq * 97 + s * 29) - 0.5) * 0.7;
        const ox1 = Math.cos(offA) * ry * 0.55;
        const oy1 = Math.sin(offA) * ry * 0.55;
        if (this._rasterEllipse(tile, cx + ox1, cy + oy1, rx * 0.48, ry * 0.42, offA, 92, true)) ok = true;
        if (this._rasterEllipse(tile, cx - ox1 * 0.8, cy - oy1 * 0.8, rx * 0.42, ry * 0.36, offA - 1.3, 82, true)) ok = true;
        return ok;
      });
      if (wrote) wroteAny = true;
    }
    if (wroteAny) {
      this._totalStamps++;
      this._scorchStamps++;
    }
    return wroteAny;
  }

  /**
   * 抛物线血珠/碎块砸地微细落点（重燃 B 通道新鲜度）。
   */
  stampDroplet(wx, wz, scale = 1.0) {
    if (this.disposed || !Number.isFinite(wx) || !Number.isFinite(wz) || this._dropletsSinceSync >= MAX_DROPLETS_PER_SYNC) return false;
    const pxPerM = BLOOD_TILE_SIZE / this.tileSpanM;
    const sc = clamp(Number(scale) || 1.0, 0.5, 2.0);
    const r = Math.max(0.85, (0.20 + (this._stampSeq % 5) * 0.045) * sc * pxPerM);
    this._stampSeq++;
    const [tx, tz] = this._tileCoordsOf(wx, wz);
    const tile = this._acquireTile(tx, tz);
    const [cx, cy] = this._worldToTilePixel(tile, wx, wz);
    const wrote = this._rasterEllipse(tile, cx, cy, r, r * 0.88, (this._stampSeq % 7) * 0.9, 132, false, 255);
    if (wrote) {
      this._dropletsSinceSync++;
      this._dropletStamps++;
      this._totalStamps++;
    }
    return wrote;
  }

  /**
   * 整型步进氧化风干（彻底根除 Canvas2D 8-bit 浮点乘法舍入卡死残影）：
   * 仅扫描区块真实活跃包围盒，R/B/G 独立衰减，全归零后自动收缩并隐藏 Mesh 回到 0 DC。
   */
  _oxidizeTile(tile) {
    if (!tile.hasContent || tile.activeMaxX < tile.activeMinX || tile.activeMaxY < tile.activeMinY) {
      tile.hasContent = false;
      tile.mesh.visible = false;
      return false;
    }
    const data = tile.data;
    const x0 = clamp(tile.activeMinX, 0, BLOOD_TILE_SIZE - 1);
    const x1 = clamp(tile.activeMaxX, 0, BLOOD_TILE_SIZE - 1);
    const y0 = clamp(tile.activeMinY, 0, BLOOD_TILE_SIZE - 1);
    const y1 = clamp(tile.activeMaxY, 0, BLOOD_TILE_SIZE - 1);
    let nextMinX = BLOOD_TILE_SIZE;
    let nextMinY = BLOOD_TILE_SIZE;
    let nextMaxX = -1;
    let nextMaxY = -1;
    let changed = false;

    for (let py = y0; py <= y1; py++) {
      const rowBase = py * BLOOD_TILE_SIZE;
      for (let px = x0; px <= x1; px++) {
        const o = (rowBase + px) * 4;
        let r = data[o];
        let g = data[o + 1];
        let b = data[o + 2];
        if ((r | g | b) === 0) continue;
        if (r > 0) {
          r = r > DECAY_R_STEP ? (r - DECAY_R_STEP) : 0;
          data[o] = r;
          changed = true;
        }
        if (g > 0) {
          g = g > DECAY_G_STEP ? (g - DECAY_G_STEP) : 0;
          data[o + 1] = g;
          changed = true;
        }
        if (b > 0) {
          b = r === 0 ? 0 : (b > DECAY_B_STEP ? (b - DECAY_B_STEP) : 0);
          data[o + 2] = b;
          changed = true;
        }
        const a = r > g ? r : g;
        data[o + 3] = a;
        if (a > 0) {
          if (px < nextMinX) nextMinX = px;
          if (px > nextMaxX) nextMaxX = px;
          if (py < nextMinY) nextMinY = py;
          if (py > nextMaxY) nextMaxY = py;
        }
      }
    }

    if (nextMaxX < nextMinX) {
      // 整块彻底风干归零 → 自动休眠 0 DC / 0 上传
      tile.hasContent = false;
      tile.dirty = false;
      tile.pendingStamps = 0;
      tile.activeMinX = BLOOD_TILE_SIZE;
      tile.activeMinY = BLOOD_TILE_SIZE;
      tile.activeMaxX = -1;
      tile.activeMaxY = -1;
      tile.mesh.visible = false;
      return true;
    }

    tile.activeMinX = nextMinX;
    tile.activeMinY = nextMinY;
    tile.activeMaxX = nextMaxX;
    tile.activeMaxY = nextMaxY;
    if (changed) {
      if (x0 < tile.dirtyMinX) tile.dirtyMinX = x0;
      if (y0 < tile.dirtyMinY) tile.dirtyMinY = y0;
      if (x1 > tile.dirtyMaxX) tile.dirtyMaxX = x1;
      if (y1 > tile.dirtyMaxY) tile.dirtyMaxY = y1;
      tile.dirty = true;
    }
    return changed;
  }

  /**
   * 同步权威迷雾、驱动整型氧化风干并按 10Hz / 爆发直通上传脏区块纹理（和平帧 0 DC / 0 上传）。
   */
  sync({ fogSnapshot = null, fogRevealOverride = false, focusX = NaN, focusZ = NaN, nowMs = performance.now() } = {}) {
    if (this.disposed) return;
    if (Number.isFinite(nowMs)) this._lastNowMs = nowMs;
    if (Number.isFinite(focusX)) this._focusX = focusX;
    if (Number.isFinite(focusZ)) this._focusZ = focusZ;

    if (!this.enabled) {
      this._rootGroup.visible = false;
      this._lastActiveTileCount = 0;
      return;
    }

    // 1) 同步权威迷雾纹理（所有活跃块共享）
    const u = this._sharedFogUniforms;
    const fogRgba = fogSnapshot?.currRGBA || fogSnapshot?.rgba || null;
    const fw = (fogSnapshot?.width ?? fogSnapshot?.gridW ?? 0) | 0;
    const fh = (fogSnapshot?.height ?? fogSnapshot?.gridH ?? 0) | 0;
    const useFog = Boolean(
      !fogRevealOverride &&
      fogSnapshot?.enabled &&
      fogRgba &&
      fw > 1 &&
      fh > 1,
    );
    u.uFogEnabled.value = useFog ? 1.0 : 0.0;
    if (useFog) {
      const b = fogSnapshot.bounds || AIRBASE_BOUNDS;
      u.uFogBounds.value.set(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);
      u.uFogGridSize.value.set(fw, fh);
      if (fw !== this._fogTexW || fh !== this._fogTexH) {
        this._fogTex?.dispose();
        const tex = new THREE.DataTexture(fogRgba, fw, fh, THREE.RGBAFormat, THREE.UnsignedByteType);
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.generateMipmaps = false;
        tex.flipY = false;
        tex.needsUpdate = true;
        this._fogTex = tex;
        this._fogTexW = fw;
        this._fogTexH = fh;
        this._fogGridVer = fogSnapshot.gridVersion ?? 0;
        u.uFogTex.value = tex;
      } else if ((fogSnapshot.gridVersion ?? -1) !== this._fogGridVer) {
        this._fogTex.image.data = fogRgba;
        this._fogTex.needsUpdate = true;
        this._fogGridVer = fogSnapshot.gridVersion ?? 0;
      }
    }

    // 2) 每 2.5s 对所有活跃区块执行整型氧化风干步进
    const runOxidize = this.oxidizeEnabled && (nowMs - this._lastOxidizeMs >= OXIDIZE_INTERVAL_MS);
    const shouldStepOxidize = runOxidize && this._lastOxidizeMs > -Infinity;
    if (runOxidize) this._lastOxidizeMs = nowMs;

    let activeTiles = 0;
    let uploadedAny = false;
    for (let i = 0; i < this._tiles.length; i++) {
      const tile = this._tiles[i];
      if (!tile.hasContent) {
        tile.mesh.visible = false;
        continue;
      }
      if (shouldStepOxidize) {
        this._oxidizeTile(tile);
      }
      if (!tile.hasContent) {
        tile.mesh.visible = false;
        continue;
      }
      tile.mesh.visible = true;
      activeTiles++;

      // 常规 10Hz 合并上传；单周期 >=20 笔大爆炸/百杀即时直通上传
      if (tile.dirty && (tile.pendingStamps >= BURST_FLUSH_STAMPS || (nowMs - tile.lastUploadMs >= UPLOAD_INTERVAL_MS))) {
        tile.texture.needsUpdate = true;
        tile.dirty = false;
        tile.pendingStamps = 0;
        tile.dirtyMinX = BLOOD_TILE_SIZE;
        tile.dirtyMinY = BLOOD_TILE_SIZE;
        tile.dirtyMaxX = -1;
        tile.dirtyMaxY = -1;
        tile.lastUploadMs = nowMs;
        this._dirtyUploads++;
        uploadedAny = true;
      }
    }
    if (uploadedAny) this._dropletsSinceSync = 0;

    this._lastActiveTileCount = activeTiles;
    this._rootGroup.visible = activeTiles > 0;
  }

  reset(centerX = this.centerX, centerZ = this.centerZ) {
    if (this.disposed) return;
    this.centerX = Number.isFinite(centerX) ? centerX : this.centerX;
    this.centerZ = Number.isFinite(centerZ) ? centerZ : this.centerZ;
    this._focusX = this.centerX;
    this._focusZ = this.centerZ;
    this._tileByKey.clear();
    for (let i = 0; i < this._tiles.length; i++) {
      const tile = this._tiles[i];
      tile.key = '';
      this._clearTileBuffer(tile);
      tile.texture.needsUpdate = true;
    }
    this._totalStamps = 0;
    this._killStamps = 0;
    this._gibStamps = 0;
    this._crushStamps = 0;
    this._blastStamps = 0;
    this._scorchStamps = 0;
    this._dropletStamps = 0;
    this._dropletsSinceSync = 0;
    this._evictedTiles = 0;
    this._dirtyUploads = 0;
    this._lastOxidizeMs = -Infinity;
    this._lastActiveTileCount = 0;
    this._rootGroup.visible = false;
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (!this.enabled) {
      this._rootGroup.visible = false;
      for (let i = 0; i < this._tiles.length; i++) this._tiles[i].mesh.visible = false;
      this._lastActiveTileCount = 0;
      return;
    }
    let active = 0;
    for (let i = 0; i < this._tiles.length; i++) {
      const has = this._tiles[i].hasContent;
      this._tiles[i].mesh.visible = has;
      if (has) active++;
    }
    this._lastActiveTileCount = active;
    this._rootGroup.visible = active > 0 && !this.disposed;
  }

  setOxidizeEnabled(flag) {
    this.oxidizeEnabled = Boolean(flag);
  }

  getStats() {
    let activeTiles = 0;
    for (let i = 0; i < this._tiles.length; i++) {
      if (this._tiles[i].hasContent && this._tiles[i].mesh.visible) activeTiles++;
    }
    return {
      enabled: this.enabled,
      oxidizeEnabled: this.oxidizeEnabled,
      visible: Boolean(this._rootGroup?.visible && activeTiles > 0),
      drawCalls: this._rootGroup?.visible ? activeTiles : 0,
      activeTiles,
      allocatedTiles: this._tiles.length,
      maxTiles: this.maxTiles,
      evictedTiles: this._evictedTiles,
      dirtyUploads: this._dirtyUploads,
      centerX: this._focusX,
      centerZ: this._focusZ,
      spanM: this.tileSpanM,
      tileSpanM: this.tileSpanM,
      totalStamps: this._totalStamps,
      killStamps: this._killStamps,
      gibStamps: this._gibStamps,
      crushStamps: this._crushStamps,
      blastStamps: this._blastStamps,
      scorchStamps: this._scorchStamps,
      dropletStamps: this._dropletStamps,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._warmMaterial?.dispose();
    this._warmMaterial = null;
    this.enabled = false;
    this._tileByKey.clear();
    for (let i = 0; i < this._tiles.length; i++) {
      const tile = this._tiles[i];
      tile.mesh.removeFromParent();
      tile.mesh.geometry.dispose();
      tile.mesh.material.dispose();
      tile.texture.dispose();
    }
    this._tiles.length = 0;
    if (this._rootGroup) {
      this._rootGroup.removeFromParent();
      this._rootGroup = null;
      this.mesh = null;
    }
    if (this._fogTex) {
      this._fogTex.dispose();
      this._fogTex = null;
    }
  }
}
