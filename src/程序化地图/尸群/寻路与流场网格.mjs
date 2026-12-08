/**
 * 尸群城区 OBB 空间索引与 8 邻域斜向流场导航网格（SCAV-79 内部子模块）。
 * 严守零 Three.js、零 DOM、Web Worker 兼容与热路径零堆分配约束。
 */

export const TILE_M = 125;
export const CELL_M = 2.5;
export const SIDE = TILE_M / CELL_M;
export const CELLS = SIDE * SIDE;
export const SUB_SIZE = 12.5;
export const SUB_SIDE = TILE_M / SUB_SIZE;
export const FIELD_POOL_SIZE = 384;
export const EPS = 0.004;
export const NO_PATH = 65535;
export const RADIUS_BANDS = [0.3, 0.5, 0.85, 1.1, 1.65];
export const HEIGHT_BANDS = [2.15, 2.15, 3.65, 4.85, 4.85];
export const NAV_PADDING = RADIUS_BANDS.at(-1) + EPS;

// 0..3 正交 (+X, +Z, -X, -Z)，4..7 对角 (+X+Z, -X+Z, -X-Z, +X-Z)
const DX = [1, 0, -1, 0, 1, -1, -1, 1];
const DZ = [0, 1, 0, -1, 1, 1, -1, -1];
const OFFSET = [1, SIDE, -1, -SIDE, 1 + SIDE, -1 + SIDE, -1 - SIDE, 1 - SIDE];
const STEP_WEIGHT = [10, 10, 10, 10, 14, 14, 14, 14];
// 镜像对称检查顺序：对角优先消除直角阶梯，+Z / -Z 随 side 严格镜像以保持等距对称分流
const ORDER_POS = [4, 5, 6, 7, 0, 1, 2, 3];
const ORDER_NEG = [7, 6, 5, 4, 0, 3, 2, 1];
const MAX_LOOKAHEAD = 6;

const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
const inBounds = (b, x, z) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
const coordinate = (value, index, key) => value?.[key] ?? value?.[index];

function uniformMask(cell) {
  const ix = cell % SIDE;
  const iz = (cell / SIDE) | 0;
  let mask = 255;
  if (ix === SIDE - 1) mask &= ~(1 | 16 | 128);
  if (iz === SIDE - 1) mask &= ~(2 | 16 | 32);
  if (ix === 0) mask &= ~(4 | 32 | 64);
  if (iz === 0) mask &= ~(8 | 64 | 128);
  return mask;
}

export function normalizeObb(source) {
  const {center, halfExtents, axisX, axisZ, id, sourceKey} = source;
  const x = coordinate(center, 0, 'x'), y = coordinate(center, 1, 'y'), z = coordinate(center, 2, 'z');
  const hx = coordinate(halfExtents, 0, 'x'), hy = coordinate(halfExtents, 1, 'y');
  const hz = coordinate(halfExtents, 2, 'z');
  const ax = coordinate(axisX, 0, 'x'), az = coordinate(axisX, 1, 'z');
  const bx = coordinate(axisZ, 0, 'x'), bz = coordinate(axisZ, 1, 'z');
  const a = Math.hypot(ax, az), b = Math.hypot(bx, bz);
  if (![x, y, z, hx, hy, hz, a, b].every(Number.isFinite) || hx < 0 || hy < 0 || hz < 0 || !a || !b) return null;
  const ux = ax / a, uz = az / a, vx = bx / b, vz = bz / b;
  if (Math.abs(ux * vx + uz * vz) > 1e-3) return null;
  const ex = Math.abs(ux) * hx + Math.abs(vx) * hz;
  const ez = Math.abs(uz) * hx + Math.abs(vz) * hz;
  return {
    // 同一实例可以含多个形状，sourceKey 只参与身份核对。
    key: JSON.stringify([id, sourceKey, x, y, z, hx, hy, hz, ux, uz, vx, vz]),
    x, z, hx, hz, ux, uz, vx, vz, seen: 0, binRefs: 0,
    minX: x - ex, maxX: x + ex, minZ: z - ez, maxZ: z + ez,
    minY: y - hy, maxY: y + hy, extent: Math.max(ex, ez),
  };
}

export class ObbIndex {
  constructor(bounds, query) {
    this.bounds = bounds;
    this.query = query;
    this.width = Math.ceil((bounds.maxX - bounds.minX) / TILE_M);
    this.depth = Math.ceil((bounds.maxZ - bounds.minZ) / TILE_M);
    this.bins = Array.from({length: this.width * this.depth}, () => []);
    this.subBins = new Array(this.bins.length);
    this.projected = new Map();
    this.hasObbs = false;
    this.maxOverhang = 0;
    this.serial = 0;
    this.normalX = 0;
    this.normalZ = 0;
    this.localNormalX = 0;
    this.localNormalZ = 0;
    this.refresh(bounds);
  }

  tileX(x) { return clamp(Math.floor((x - this.bounds.minX) / TILE_M), 0, this.width - 1); }
  tileZ(z) { return clamp(Math.floor((z - this.bounds.minZ) / TILE_M), 0, this.depth - 1); }

  expand(range, bounds, pad) {
    range.ix0 = Math.min(range.ix0, this.tileX(bounds.minX - pad));
    range.ix1 = Math.max(range.ix1, this.tileX(bounds.maxX + pad));
    range.iz0 = Math.min(range.iz0, this.tileZ(bounds.minZ - pad));
    range.iz1 = Math.max(range.iz1, this.tileZ(bounds.maxZ + pad));
  }

  readRecords(ix0, iz0, ix1, iz1, pad, unique) {
    const {minX, minZ} = this.bounds;
    const records = this.query(minX + ix0 * TILE_M - pad, minZ + iz0 * TILE_M - pad,
      minX + (ix1 + 1) * TILE_M + pad, minZ + (iz1 + 1) * TILE_M + pad);
    unique.clear();
    for (const source of records ?? []) {
      const obb = normalizeObb(source);
      if (!obb || unique.has(obb.key)) continue;
      unique.set(obb.key, this.projected.get(obb.key) ?? obb);
      // 对中心落在不同源块的形状，半径仍是局部查询的保守扩框下限。
      const aabb = source.aabb;
      const extra = aabb?.minX === undefined
        ? (aabb?.length === 6 ? Math.max(obb.x - aabb[0], aabb[3] - obb.x, obb.z - aabb[2], aabb[5] - obb.z) : 0)
        : Math.max(obb.x - aabb.minX, aabb.maxX - obb.x, obb.z - aabb.minZ, aabb.maxZ - obb.z);
      this.maxOverhang = Math.max(this.maxOverhang, obb.extent, Number.isFinite(extra) ? extra : 0);
    }
  }

  refresh(region) {
    const full = region === this.bounds;
    const range = {ix0: this.width - 1, iz0: this.depth - 1, ix1: 0, iz1: 0};
    this.expand(range, region, full ? 0 : this.maxOverhang + NAV_PADDING);
    if (!this.query) return range;
    const unique = new Map();
    for (;;) {
      const {ix0, iz0, ix1, iz1} = range;
      const pad = Math.max(TILE_M, this.maxOverhang) + EPS;
      this.readRecords(ix0, iz0, ix1, iz1, pad, unique);
      if (full) break;
      this.expand(range, region, this.maxOverhang + NAV_PADDING);
      // 新形状和消失的旧形状都可能横跨已选分块。先扩框重读，再一次性替换索引。
      for (const obb of unique.values()) {
        if (!this.projected.has(obb.key)) this.expand(range, obb, NAV_PADDING);
      }
      for (let z = iz0; z <= iz1; z++) {
        for (let x = ix0; x <= ix1; x++) {
          for (const obb of this.bins[z * this.width + x]) {
            if (!unique.has(obb.key)) this.expand(range, obb, NAV_PADDING);
          }
        }
      }
      if (ix0 === range.ix0 && iz0 === range.iz0 && ix1 === range.ix1 && iz1 === range.iz1 &&
          this.maxOverhang + EPS <= pad) break;
    }
    const {ix0, iz0, ix1, iz1} = range;
    for (let z = iz0; z <= iz1; z++) {
      for (let x = ix0; x <= ix1; x++) {
        const bin = this.bins[z * this.width + x];
        for (const obb of bin) if (--obb.binRefs === 0) this.projected.delete(obb.key);
        bin.length = 0;
      }
    }
    for (const obb of unique.values()) {
      const x0 = Math.max(ix0, this.tileX(obb.minX)), x1 = Math.min(ix1, this.tileX(obb.maxX));
      const z0 = Math.max(iz0, this.tileZ(obb.minZ)), z1 = Math.min(iz1, this.tileZ(obb.maxZ));
      if (x0 > x1 || z0 > z1) continue;
      this.projected.set(obb.key, obb);
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          this.bins[z * this.width + x].push(obb);
          obb.binRefs++;
        }
      }
    }
    const {minX, minZ} = this.bounds;
    for (let z = iz0; z <= iz1; z++) {
      for (let x = ix0; x <= ix1; x++) {
        const key = z * this.width + x, coarse = this.bins[key];
        if (coarse.length < 4) {
          this.subBins[key] = undefined;
          continue;
        }
        const sub = this.subBins[key] = new Array(SUB_SIDE * SUB_SIDE);
        const ox = minX + x * TILE_M, oz = minZ + z * TILE_M;
        for (const obb of coarse) {
          const x0 = clamp(Math.floor((obb.minX - ox) / SUB_SIZE), 0, SUB_SIDE - 1);
          const x1 = clamp(Math.floor((obb.maxX - ox) / SUB_SIZE), 0, SUB_SIDE - 1);
          const z0 = clamp(Math.floor((obb.minZ - oz) / SUB_SIZE), 0, SUB_SIDE - 1);
          const z1 = clamp(Math.floor((obb.maxZ - oz) / SUB_SIZE), 0, SUB_SIDE - 1);
          for (let row = z0; row <= z1; row++) {
            for (let col = x0; col <= x1; col++) {
              const slot = row * SUB_SIDE + col;
              (sub[slot] ??= []).push(obb);
            }
          }
        }
      }
    }
    this.hasObbs = this.projected.size > 0;
    return range;
  }

  // 先截取垂直重叠时段，再在 OBB 局部坐标求圆盘与四条边、四个圆角的最早接触。
  sweep(x, y, z, dx, dy, dz, radius, height, escape = false) {
    const minX = Math.min(x, x + dx) - radius, maxX = Math.max(x, x + dx) + radius;
    const minZ = Math.min(z, z + dz) - radius, maxZ = Math.max(z, z + dz) + radius;
    const minY = Math.min(y, y + dy), maxY = Math.max(y, y + dy) + height;
    const ix0 = this.tileX(minX), ix1 = this.tileX(maxX);
    const iz0 = this.tileZ(minZ), iz1 = this.tileZ(maxZ);
    let first = Infinity;
    const serial = ++this.serial;
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const key = iz * this.width + ix;
        const sub = this.subBins[key];
        let row0 = 0, row1 = 0, col0 = 0, col1 = 0;
        if (sub) {
          const ox = this.bounds.minX + ix * TILE_M, oz = this.bounds.minZ + iz * TILE_M;
          col0 = clamp(Math.floor((minX - ox) / SUB_SIZE), 0, SUB_SIDE - 1);
          col1 = clamp(Math.floor((maxX - ox) / SUB_SIZE), 0, SUB_SIDE - 1);
          row0 = clamp(Math.floor((minZ - oz) / SUB_SIZE), 0, SUB_SIDE - 1);
          row1 = clamp(Math.floor((maxZ - oz) / SUB_SIZE), 0, SUB_SIDE - 1);
        }
        for (let row = row0; row <= row1; row++) {
          for (let col = col0; col <= col1; col++) {
            const bin = sub ? sub[row * SUB_SIDE + col] : this.bins[key];
            if (!bin?.length) continue;
            first = this.sweepBin(bin, serial, x, y, z, dx, dy, dz, radius, height, escape,
              minX, maxX, minY, maxY, minZ, maxZ, first);
            if (first === 0) return first;
          }
        }
      }
    }
    return first;
  }

  sweepBin(bin, serial, x, y, z, dx, dy, dz, radius, height, escape, minX, maxX, minY, maxY, minZ, maxZ, first) {
    for (let i = 0; i < bin.length; i++) {
      const obb = bin[i];
      if (obb.seen === serial) continue;
      obb.seen = serial;
      if (obb.maxX < minX || obb.minX > maxX || obb.maxZ < minZ || obb.minZ > maxZ ||
          obb.maxY <= minY || obb.minY >= maxY) continue;
      let from = 0, to = Math.min(1, first);
      if (dy !== 0) {
        const a = (obb.minY - y - height) / dy, b = (obb.maxY - y) / dy;
        from = Math.max(0, Math.min(a, b));
        to = Math.min(to, Math.max(a, b));
        if (from > to) continue;
      }
      const rx = x + dx * from - obb.x, rz = z + dz * from - obb.z;
      const hit = this.contact(rx * obb.ux + rz * obb.uz, rx * obb.vx + rz * obb.vz,
        dx * obb.ux + dz * obb.uz, dx * obb.vx + dz * obb.vz,
        obb.hx, obb.hz, radius, to - from, escape && from === 0) + from;
      if (hit < first) {
        first = hit;
        this.normalX = this.localNormalX * obb.ux + this.localNormalZ * obb.vx;
        this.normalZ = this.localNormalX * obb.uz + this.localNormalZ * obb.vz;
        if (first === 0) return first;
      }
    }
    return first;
  }

  contact(x, z, dx, dz, hx, hz, r, end, escape) {
    const ox = x - clamp(x, -hx, hx), oz = z - clamp(z, -hz, hz);
    const d2 = ox * ox + oz * oz;
    if (d2 <= r * r) {
      if (d2 > 0) {
        const distance = Math.sqrt(d2);
        this.localNormalX = ox / distance;
        this.localNormalZ = oz / distance;
      } else if (hx - Math.abs(x) <= hz - Math.abs(z)) {
        this.localNormalX = x < 0 ? -1 : 1;
        this.localNormalZ = 0;
      } else {
        this.localNormalX = 0;
        this.localNormalZ = z < 0 ? -1 : 1;
      }
      const outward = dx * this.localNormalX + dz * this.localNormalZ;
      if ((escape && outward > 0) || (r > 0 && d2 >= r * r - 1e-10 && outward >= 0)) return Infinity;
      return 0;
    }
    let best = Infinity, nx = 0, nz = 0;
    if (dx !== 0) {
      const s = dx > 0 ? -1 : 1;
      const t = (s * (hx + r) - x) / dx;
      if (t >= 0 && t <= end && Math.abs(z + dz * t) <= hz) {
        best = t;
        nx = s;
      }
    }
    if (dz !== 0) {
      const s = dz > 0 ? -1 : 1;
      const t = (s * (hz + r) - z) / dz;
      if (t >= 0 && t <= end && t < best && Math.abs(x + dx * t) <= hx) {
        best = t;
        nx = 0;
        nz = s;
      }
    }
    const lengthSq = dx * dx + dz * dz;
    if (r > 0 && lengthSq > 0) {
      for (let sx = -1; sx <= 1; sx += 2) {
        for (let sz = -1; sz <= 1; sz += 2) {
          const cx = x - sx * hx, cz = z - sz * hz;
          const dot = cx * dx + cz * dz;
          if (dot >= 0) continue;
          const cross = cx * dz - cz * dx;
          const disc = r * r * lengthSq - cross * cross;
          if (disc < 0) continue;
          const t = (-dot - Math.sqrt(disc)) / lengthSq;
          if (t < 0 || t > end || t >= best) continue;
          const ux = cx + t * dx, uz = cz + t * dz;
          if (ux * sx < 0 || uz * sz < 0) continue;
          best = t;
          nx = ux / r;
          nz = uz / r;
        }
      }
    }
    this.localNormalX = nx;
    this.localNormalZ = nz;
    return best;
  }
}

export class Navigation {
  constructor(index, zones, support, hasTerrain, cellCostFn = null, shoreBufferCost = 4) {
    this.index = index;
    this.bounds = index.bounds;
    this.zones = zones;
    this.support = support;
    this.hasTerrain = hasTerrain;
    this.cellCostFn = cellCostFn;
    this.shoreBufferCost = shoreBufferCost > 0 ? shoreBufferCost : 0;
    this.variants = new Map();
    this.queue = new Uint16Array(CELLS);
    // 预分配索引二叉最小堆（零堆分配、严禁重复入堆，尺寸严格 <= CELLS）
    this.heapCell = new Uint16Array(CELLS);
    this.heapPos = new Int16Array(CELLS);
    // 分块构建期 OBB 邻近掩码与深水阻断掩码（零堆分配）
    this.nearObb = new Uint8Array(CELLS);
    this.waterBlocked = new Uint8Array(CELLS);
    this.lastDownhillDir = -1;
    const storage = new Uint16Array(FIELD_POOL_SIZE * CELLS);
    this.fieldPool = Array.from({length: FIELD_POOL_SIZE}, (_, i) => storage.subarray(i * CELLS, (i + 1) * CELLS));
    this.fieldOwners = new Array(FIELD_POOL_SIZE);
    this.fieldSeeds = new Uint16Array(FIELD_POOL_SIZE);
    this.fieldCursor = 0;
    this.frontier = [];
    this.visited = new Map();
    this.nodePool = Array.from({length: 256}, () => ({node: 0, tile: null, group: 0, first: 0, x: 0, z: 0, cost: 0, rank: 0}));
    this.usedNodes = 0;
    this.builds = 0;
    this.version = 1;
    this.budget = Infinity;
    this.wayX = 0;
    this.wayZ = 0;
    this.nodeCount = index.width * index.depth * CELLS;
  }

  invalidate(region) {
    const {index, bounds} = this;
    this.version++;
    if (!region) {
      index.refresh(bounds);
      this.clear();
      return;
    }
    const {ix0, iz0, ix1, iz1} = index.refresh(region);
    for (const variant of this.variants.values()) {
      variant.routes.clear();
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) variant.tiles.delete(iz * index.width + ix);
      }
    }
  }

  clear() {
    this.variants.clear();
    this.fieldOwners.fill(undefined);
    this.frontier.length = 0;
    this.visited.clear();
    for (let i = 0; i < this.usedNodes; i++) this.nodePool[i].tile = null;
    this.usedNodes = 0;
  }

  variant(domain, band, y) {
    const level = this.hasTerrain ? Math.round(y / 3) : 0;
    const key = level * 20 + (domain + 1) * 5 + band;
    let variant = this.variants.get(key);
    if (!variant) {
      if (this.variants.size >= 36) this.variants.delete(this.variants.keys().next().value);
      variant = {
        bounds: domain < 0 ? this.bounds : this.zones[domain],
        levelY: level * 3, radius: RADIUS_BANDS[band] + EPS, height: HEIGHT_BANDS[band],
        tiles: new Map(), routes: new Map(),
      };
      this.variants.set(key, variant);
    }
    return variant;
  }

  getTile(variant, ix, iz) {
    const {width, depth} = this.index;
    if (ix < 0 || iz < 0 || ix >= width || iz >= depth) return null;
    const ox = this.bounds.minX + ix * TILE_M, oz = this.bounds.minZ + iz * TILE_M;
    const {bounds} = variant;
    if (ox >= bounds.maxX || oz >= bounds.maxZ || ox + TILE_M <= bounds.minX || oz + TILE_M <= bounds.minZ) return null;
    const id = iz * width + ix;
    let tile = variant.tiles.get(id);
    if (tile) return tile;
    const uniform = !this.hasTerrain && inBounds(bounds, ox, oz) && inBounds(bounds, ox + TILE_M, oz + TILE_M) &&
      this.emptyNeighborhood(ix, iz);
    const cost = uniform ? 1 : 2;
    if (this.budget < cost) return undefined;
    this.budget -= cost;
    tile = {id, ix, iz, ox, oz, uniform, fields: new Map(), edges: null, region: null, heights: null, cellCost: null};
    if (!uniform) this.buildTile(tile, variant);
    variant.tiles.set(id, tile);
    this.builds++;
    return tile;
  }

  emptyNeighborhood(ix, iz) {
    const {width, depth, bins} = this.index;
    for (let z = Math.max(0, iz - 1); z <= Math.min(depth - 1, iz + 1); z++) {
      for (let x = Math.max(0, ix - 1); x <= Math.min(width - 1, ix + 1); x++) {
        if (bins[z * width + x].length) return false;
      }
    }
    return true;
  }

  markTileNearObbs(tile, radius) {
    const nearObb = this.nearObb;
    nearObb.fill(0);
    if (!this.index.hasObbs) return false;
    const {ox, oz, ix, iz} = tile;
    const {width, depth, bins} = this.index;
    const pad = radius + CELL_M * 1.5;
    const tMinX = ox - pad, tMaxX = ox + TILE_M + pad;
    const tMinZ = oz - pad, tMaxZ = oz + TILE_M + pad;
    const serial = ++this.index.serial;
    let any = false;
    const z0 = Math.max(0, iz - 1), z1 = Math.min(depth - 1, iz + 1);
    const x0 = Math.max(0, ix - 1), x1 = Math.min(width - 1, ix + 1);
    for (let bz = z0; bz <= z1; bz++) {
      for (let bx = x0; bx <= x1; bx++) {
        const bin = bins[bz * width + bx];
        for (let k = 0; k < bin.length; k++) {
          const obb = bin[k];
          if (obb.seen === serial) continue;
          obb.seen = serial;
          if (obb.maxX < tMinX || obb.minX > tMaxX || obb.maxZ < tMinZ || obb.minZ > tMaxZ) continue;
          const cMinX = clamp(Math.floor((obb.minX - pad - ox) / CELL_M), 0, SIDE - 1);
          const cMaxX = clamp(Math.floor((obb.maxX + pad - ox) / CELL_M), 0, SIDE - 1);
          const cMinZ = clamp(Math.floor((obb.minZ - pad - oz) / CELL_M), 0, SIDE - 1);
          const cMaxZ = clamp(Math.floor((obb.maxZ + pad - oz) / CELL_M), 0, SIDE - 1);
          any = true;
          for (let cz = cMinZ; cz <= cMaxZ; cz++) {
            const row = cz * SIDE;
            for (let cx = cMinX; cx <= cMaxX; cx++) nearObb[row + cx] = 1;
          }
        }
      }
    }
    return any;
  }

  buildTile(tile, variant) {
    const {ox, oz} = tile;
    const heights = tile.heights = new Float32Array(CELLS).fill(NaN);
    const edges = tile.edges = new Uint8Array(CELLS);
    const region = tile.region = new Uint16Array(CELLS);
    const costFn = this.cellCostFn;
    let cellCost = null;
    let hasCellCost = false;
    let hasWaterBlocked = false;
    const waterBlocked = this.waterBlocked;
    if (costFn && this.hasTerrain) {
      cellCost = new Uint8Array(CELLS);
      waterBlocked.fill(0);
    }
    const {bounds, radius, height, levelY} = variant;
    const hasNearObbs = this.markTileNearObbs(tile, radius);
    const nearObb = this.nearObb;
    for (let iz = 0; iz < SIDE; iz++) {
      const z = oz + (iz + 0.5) * CELL_M;
      const row = iz * SIDE;
      for (let ix = 0; ix < SIDE; ix++) {
        const x = ox + (ix + 0.5) * CELL_M;
        if (!inBounds(bounds, x, z)) continue;
        const y = this.support(x, z, levelY);
        const cell = row + ix;
        if (Number.isFinite(y) && (!hasNearObbs || !nearObb[cell] ||
            this.index.sweep(x, y, z, 0, 0, 0, radius, height) === Infinity)) {
          heights[cell] = y;
          if (cellCost) {
            const c = costFn(x, y, z);
            if (c > 0) {
              cellCost[cell] = c > 255 ? 255 : c;
              hasCellCost = true;
            }
          }
        } else if (cellCost && this.support.lastBlockedReason === 1) {
          waterBlocked[cell] = 1;
          hasWaterBlocked = true;
        }
      }
    }
    if (hasWaterBlocked && cellCost && this.shoreBufferCost > 0) {
      const shoreCost = this.shoreBufferCost;
      for (let iz = 0; iz < SIDE; iz++) {
        const row = iz * SIDE;
        for (let ix = 0; ix < SIDE; ix++) {
          const cell = row + ix;
          if (!Number.isFinite(heights[cell])) continue;
          if ((ix > 0 && waterBlocked[cell - 1]) ||
              (ix < SIDE - 1 && waterBlocked[cell + 1]) ||
              (iz > 0 && waterBlocked[cell - SIDE]) ||
              (iz < SIDE - 1 && waterBlocked[cell + SIDE])) {
            const sum = cellCost[cell] + shoreCost;
            cellCost[cell] = sum > 255 ? 255 : sum;
            hasCellCost = true;
          }
        }
      }
    }
    if (hasCellCost) tile.cellCost = cellCost;
    // 第 1 遍：建立 4 邻域正交边（bit 0..3）
    for (let cell = 0; cell < CELLS; cell++) {
      const y = heights[cell];
      if (!Number.isFinite(y)) continue;
      const ix = cell % SIDE, iz = (cell / SIDE) | 0;
      const x = ox + (ix + 0.5) * CELL_M, z = oz + (iz + 0.5) * CELL_M;
      const cNear = hasNearObbs && nearObb[cell] !== 0;
      if (ix < SIDE - 1 && Number.isFinite(heights[cell + 1]) &&
          this.edge(x, y, z, CELL_M, heights[cell + 1] - y, 0, variant, cNear || (hasNearObbs && nearObb[cell + 1] !== 0))) {
        edges[cell] |= 1;
        edges[cell + 1] |= 4;
      }
      if (iz < SIDE - 1 && Number.isFinite(heights[cell + SIDE]) &&
          this.edge(x, y, z, 0, heights[cell + SIDE] - y, CELL_M, variant, cNear || (hasNearObbs && nearObb[cell + SIDE] !== 0))) {
        edges[cell] |= 2;
        edges[cell + SIDE] |= 8;
      }
    }
    // 第 2 遍：建立 4 邻域对角边（bit 4..7），严格要求 2×2 四条正交边全通 + 对角 OBB 扫掠无碰（零切角穿模）
    for (let iz = 0; iz < SIDE - 1; iz++) {
      const z = oz + (iz + 0.5) * CELL_M;
      const row = iz * SIDE;
      for (let ix = 0; ix < SIDE; ix++) {
        const cell = row + ix;
        const y = heights[cell];
        if (!Number.isFinite(y)) continue;
        const x = ox + (ix + 0.5) * CELL_M;
        const cNear = hasNearObbs && nearObb[cell] !== 0;
        // +X+Z (bit 4 = 16) <-> -X-Z (bit 6 = 64)
        if (ix < SIDE - 1 && (edges[cell] & 3) === 3) {
          const diag = cell + 1 + SIDE;
          if ((edges[cell + 1] & 2) !== 0 && (edges[cell + SIDE] & 1) !== 0 &&
              Number.isFinite(heights[diag]) &&
              this.edge(x, y, z, CELL_M, heights[diag] - y, CELL_M, variant, cNear || (hasNearObbs && nearObb[diag] !== 0))) {
            edges[cell] |= 16;
            edges[diag] |= 64;
          }
        }
        // -X+Z (bit 5 = 32) <-> +X-Z (bit 7 = 128)
        if (ix > 0 && (edges[cell] & 6) === 6) {
          const diag = cell - 1 + SIDE;
          if ((edges[cell - 1] & 2) !== 0 && (edges[cell + SIDE] & 4) !== 0 &&
              Number.isFinite(heights[diag]) &&
              this.edge(x, y, z, -CELL_M, heights[diag] - y, CELL_M, variant, cNear || (hasNearObbs && nearObb[diag] !== 0))) {
            edges[cell] |= 32;
            edges[diag] |= 128;
          }
        }
      }
    }
    // 连通分量：对角边仅在 2×2 正交全通时存在，故 4 邻域 BFS 与 8 邻域连通分量数学等价且最快
    let group = 0;
    for (let cell = 0; cell < CELLS; cell++) {
      if (region[cell] || !Number.isFinite(heights[cell])) continue;
      this.fillComponent(tile, cell, region, ++group);
    }
  }

  edge(x, y, z, dx, dy, dz, variant, checkObb = true) {
    const horiz = Math.hypot(dx, dz);
    const maxDy = this.hasTerrain ? Math.max(1.5, horiz * 0.95) : 1.5;
    if (!(Math.abs(dy) <= maxDy)) return false;
    if (this.hasTerrain) {
      const middleY = this.support(x + dx / 2, z + dz / 2, y + dy / 2);
      const halfMax = Math.max(0.9, horiz * 0.55);
      // 既允许连续 30°~44° 缓陡坡通行，又通过中点线性偏差 <= 0.65m 严格拦截突变悬崖与台阶
      if (!(Math.abs(middleY - y) <= halfMax &&
          Math.abs(middleY - y - dy) <= halfMax &&
          Math.abs(middleY - (y + dy * 0.5)) <= 0.65)) return false;
    }
    if (!checkObb) return true;
    return this.index.sweep(x, y, z, dx, dy, dz, variant.radius, variant.height) === Infinity;
  }

  component(tile, cell) { return tile.uniform ? 1 : tile.region[cell]; }
  height(tile, cell) { return tile.uniform ? 0 : tile.heights[cell]; }
  cellX(tile, cell) { return tile.ox + (cell % SIDE + 0.5) * CELL_M; }
  cellZ(tile, cell) { return tile.oz + (((cell / SIDE) | 0) + 0.5) * CELL_M; }
  cellAt(tile, x, z) {
    return clamp(Math.floor((z - tile.oz) / CELL_M), 0, SIDE - 1) * SIDE +
      clamp(Math.floor((x - tile.ox) / CELL_M), 0, SIDE - 1);
  }

  fillComponent(tile, seed, out, group) {
    const queue = this.queue;
    const {edges} = tile;
    queue[0] = seed;
    out[seed] = group;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const cell = queue[head];
      const mask = edges[cell];
      for (let d = 0; d < 4; d++) {
        if (!(mask & (1 << d))) continue;
        const neighbor = cell + OFFSET[d];
        if (out[neighbor] !== 0) continue;
        out[neighbor] = group;
        queue[tail++] = neighbor;
      }
    }
  }

  fillDistance(tile, seed, out) {
    // 均匀无障且无地形代价的平地分块直接闭式计算精确 Octile 距离场，零堆操作
    if (tile.uniform && !tile.cellCost) {
      const sx = seed % SIDE, sz = (seed / SIDE) | 0;
      for (let iz = 0; iz < SIDE; iz++) {
        const az = iz >= sz ? iz - sz : sz - iz;
        const row = iz * SIDE;
        for (let ix = 0; ix < SIDE; ix++) {
          const ax = ix >= sx ? ix - sx : sx - ix;
          const diag = ax < az ? ax : az;
          const straight = ax > az ? ax - az : az - ax;
          out[row + ix] = diag * 14 + straight * 10;
        }
      }
      return;
    }
    const heap = this.heapCell;
    const pos = this.heapPos;
    pos.fill(-1);
    const {edges, cellCost} = tile;
    out[seed] = 0;
    heap[0] = seed;
    pos[seed] = 0;
    let size = 1;
    while (size > 0) {
      const cell = heap[0];
      pos[cell] = -1;
      size--;
      if (size > 0) {
        const last = heap[size];
        const lastDist = out[last];
        let i = 0;
        for (;;) {
          let child = (i << 1) + 1;
          if (child >= size) break;
          const right = child + 1;
          if (right < size && out[heap[right]] < out[heap[child]]) child = right;
          const cCell = heap[child];
          if (out[cCell] >= lastDist) break;
          heap[i] = cCell;
          pos[cCell] = i;
          i = child;
        }
        heap[i] = last;
        pos[last] = i;
      }
      const baseDist = out[cell];
      const mask = edges ? edges[cell] : uniformMask(cell);
      for (let d = 0; d < 8; d++) {
        if (!(mask & (1 << d))) continue;
        const neighbor = cell + OFFSET[d];
        const extra = cellCost ? cellCost[neighbor] : 0;
        const nd = baseDist + STEP_WEIGHT[d] + extra;
        const clamped = nd < NO_PATH ? nd : NO_PATH - 1;
        if (clamped >= out[neighbor]) continue;
        out[neighbor] = clamped;
        let idx = pos[neighbor];
        if (idx < 0) {
          idx = size++;
          heap[idx] = neighbor;
          pos[neighbor] = idx;
        }
        while (idx > 0) {
          const parent = (idx - 1) >> 1;
          const pCell = heap[parent];
          if (out[pCell] <= clamped) break;
          heap[idx] = pCell;
          pos[pCell] = idx;
          idx = parent;
        }
        heap[idx] = neighbor;
        pos[neighbor] = idx;
      }
    }
  }

  distanceField(tile, seed) {
    const cached = tile.fields.get(seed);
    if (cached !== undefined) return this.fieldPool[cached];
    if (this.budget <= 0) return undefined;
    this.budget--;
    const slot = this.fieldCursor;
    this.fieldCursor = (slot + 1) % this.fieldPool.length;
    this.fieldOwners[slot]?.fields.delete(this.fieldSeeds[slot]);
    this.fieldOwners[slot] = tile;
    this.fieldSeeds[slot] = seed;
    const field = this.fieldPool[slot].fill(NO_PATH);
    this.fillDistance(tile, seed, field);
    tile.fields.set(seed, slot);
    this.builds++;
    return field;
  }

  queueNode(node, tile, group, first, px, pz, cost, rank) {
    const slot = this.usedNodes++;
    const entry = this.nodePool[slot] ?? (this.nodePool[slot] = {node: 0, tile: null, group: 0, first: 0, x: 0, z: 0, cost: 0, rank: 0});
    entry.node = node;
    entry.tile = tile;
    entry.group = group;
    entry.first = first;
    entry.x = px;
    entry.z = pz;
    entry.cost = cost;
    entry.rank = rank;
    this.visited.set(node, entry);
    const heap = this.frontier;
    let i = heap.length;
    heap.push(entry);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].rank <= rank) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = entry;
  }

  popNode() {
    const heap = this.frontier, result = heap[0], tail = heap.pop();
    if (!heap.length) return result;
    let i = 0;
    while (i * 2 + 1 < heap.length) {
      let child = i * 2 + 1;
      if (child + 1 < heap.length && heap[child + 1].rank < heap[child].rank) child++;
      if (heap[child].rank >= tail.rank) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = tail;
    return result;
  }

  // 粗路径以块内连通分量为节点，只有两侧满足通行边条件才连接出口。
  route(variant, start, startCell, goal, goalCell, side) {
    const startGroup = this.component(start, startCell);
    const goalGroup = this.component(goal, goalCell);
    if (start.id === goal.id && startGroup === goalGroup) return goalCell;
    if (!this.touchesBorder(start, startGroup) || !this.touchesBorder(goal, goalGroup)) return -1;
    const startNode = start.id * CELLS + startGroup;
    const goalNode = goal.id * CELLS + goalGroup;
    const routeKey = (startNode * this.nodeCount + goal.id * CELLS + goalCell) * 2 + (side > 0 ? 1 : 0);
    const cached = variant.routes.get(routeKey);
    if (cached !== undefined) return cached;
    const startX = this.cellX(start, startCell), startZ = this.cellZ(start, startCell);
    const goalX = this.cellX(goal, goalCell), goalZ = this.cellZ(goal, goalCell);
    for (let i = 0; i < this.usedNodes; i++) this.nodePool[i].tile = null;
    this.usedNodes = 0;
    this.frontier.length = 0;
    const best = this.visited;
    best.clear();
    this.queueNode(startNode, start, startGroup, -1, startX, startZ, 0, Math.hypot(goalX - startX, goalZ - startZ));
    let result = -1;
    while (this.frontier.length) {
      const current = this.popNode();
      if (best.get(current.node) !== current) continue;
      if (current.node === goalNode) {
        result = current.first;
        break;
      }
      const tile = current.tile;
      for (let order = 0; order < 4; order++) {
        const d = side > 0 ? order : (4 - order) & 3;
        const other = this.getTile(variant, tile.ix + DX[d], tile.iz + DZ[d]);
        if (other === undefined) return undefined;
        if (!other) continue;
        const across = d === 0 ? 0 : d === 1 ? 0 : d === 2 ? SIDE - 1 : CELLS - SIDE;
        const own = d === 0 ? SIDE - 1 : d === 1 ? CELLS - SIDE : d === 2 ? 0 : 0;
        const stride = d % 2 === 0 ? SIDE : 1;
        const preferred = ((d & 1 ? (current.x + goalX) * 0.5 - tile.ox : (current.z + goalZ) * 0.5 - tile.oz) / CELL_M) - 0.5;
        let left = clamp(Math.floor(preferred), -1, SIDE - 1), right = left + 1;
        while (left >= 0 || right < SIDE) {
          const dl = left >= 0 ? preferred - left : Infinity;
          const dr = right < SIDE ? right - preferred : Infinity;
          const lateral = dl < dr || (dl === dr && side < 0) ? left-- : right++;
          const from = own + lateral * stride, to = across + lateral * stride;
          const group = this.component(other, to);
          if (!group || this.component(tile, from) !== current.group) continue;
          const fromX = this.cellX(tile, from), fromZ = this.cellZ(tile, from);
          const toX = this.cellX(other, to), toZ = this.cellZ(other, to);
          const node = other.id * CELLS + group;
          const portalCost = (tile.cellCost ? tile.cellCost[from] : 0) + (other.cellCost ? other.cellCost[to] : 0);
          const cost = current.cost + Math.hypot(fromX - current.x, fromZ - current.z) + CELL_M + portalCost * (CELL_M * 0.25);
          const prevBest = best.get(node);
          if (prevBest && prevBest.cost <= cost + 0.05) continue;
          if ((!tile.uniform || !other.uniform) && !this.edge(fromX, this.height(tile, from),
            fromZ, DX[d] * CELL_M, this.height(other, to) - this.height(tile, from),
            DZ[d] * CELL_M, variant)) continue;
          const rank = cost + Math.hypot(goalX - toX, goalZ - toZ);
          const first = current.first < 0 ? from * 4 + d + CELLS : current.first;
          this.queueNode(node, other, group, first, toX, toZ, cost, rank);
        }
      }
    }
    if (variant.routes.size >= 512) variant.routes.delete(variant.routes.keys().next().value);
    variant.routes.set(routeKey, result);
    return result;
  }

  touchesBorder(tile, group) {
    if (tile.uniform) return true;
    const region = tile.region;
    for (let j = 0; j < SIDE; j++) {
      if (region[j] === group || region[CELLS - SIDE + j] === group ||
          region[j * SIDE] === group || region[j * SIDE + SIDE - 1] === group) return true;
    }
    return false;
  }

  nearestCell(tile, x, y, z, radius, height, escape) {
    const home = this.cellAt(tile, x, z);
    let cell = -1, best = Infinity;
    const ix = home % SIDE, iz = (home / SIDE) | 0;
    for (let dz = -1; dz <= 1; dz++) {
      if (iz + dz < 0 || iz + dz >= SIDE) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (ix + dx < 0 || ix + dx >= SIDE) continue;
        const candidate = home + dx + dz * SIDE;
        if (!this.component(tile, candidate)) continue;
        const stepX = this.cellX(tile, candidate) - x, stepZ = this.cellZ(tile, candidate) - z;
        const d2 = stepX * stepX + stepZ * stepZ;
        const dy = this.height(tile, candidate) - y;
        const maxNearDy = this.hasTerrain ? Math.max(1.5, Math.sqrt(d2) * 0.95) : 1.5;
        if (d2 >= best || Math.abs(dy) > maxNearDy ||
            this.index.sweep(x, y, z, stepX, dy, stepZ, radius, height, escape) !== Infinity) continue;
        cell = candidate;
        best = d2;
      }
    }
    return cell;
  }

  bestDownhill(tile, field, fromCell, order) {
    const curDist = field[fromCell];
    const mask = tile.edges ? tile.edges[fromCell] : uniformMask(fromCell);
    let bestCell = -1;
    let bestDir = -1;
    let bestScore = Infinity;
    for (let k = 0; k < 8; k++) {
      const d = order[k];
      if (!(mask & (1 << d))) continue;
      const cand = fromCell + OFFSET[d];
      const fd = field[cand];
      if (fd >= curDist) continue;
      const score = fd + STEP_WEIGHT[d];
      if (score < bestScore) {
        bestScore = score;
        bestCell = cand;
        bestDir = d;
      }
    }
    this.lastDownhillDir = bestDir;
    return bestCell;
  }

  canStraightenTo(x, y, z, tx, ty, tz, radius, height, terrainDetour, tile, maxCellCost) {
    const dx = tx - x, dy = ty - y, dz = tz - z;
    if (this.index.sweep(x, y, z, dx, dy, dz, radius, height, true) !== Infinity) return false;
    if (!this.hasTerrain && !terrainDetour) return true;
    const dist = Math.hypot(dx, dz);
    if (dist <= CELL_M * 0.6) return Math.abs(dy) <= 1.2;
    const steps = Math.min(12, Math.max(2, Math.ceil(dist / (CELL_M * 0.85))));
    const maxStepDy = Math.max(0.72, (dist / steps) * 0.90);
    let prevY = y;
    const cellCost = tile?.cellCost;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const sx = x + dx * t;
      const sz = z + dz * t;
      const sy = this.support(sx, sz, prevY);
      if (!Number.isFinite(sy) || Math.abs(sy - prevY) > maxStepDy) return false;
      if (cellCost && sx >= tile.ox && sx < tile.ox + TILE_M && sz >= tile.oz && sz < tile.oz + TILE_M) {
        const c = this.cellAt(tile, sx, sz);
        if (cellCost[c] > maxCellCost) return false;
      }
      prevY = sy;
    }
    return Math.abs(ty - prevY) <= maxStepDy;
  }

  // -1 不可达，0 等待构建，1 直达，2 流场路点，3 最近可到达的终点。
  plan(x, y, z, tx, ty, tz, band, radius, height, domain, side, terrainDetour) {
    const {index} = this;
    if (terrainDetour) {
      ty = this.support(tx, tz, ty);
      if (!Number.isFinite(ty)) return -1;
    }
    if (!terrainDetour && (!index.hasObbs ||
        index.sweep(x, y, z, tx - x, ty - y, tz - z, radius, height) === Infinity)) {
      this.wayX = tx;
      this.wayZ = tz;
      return 1;
    }
    const variant = this.variant(domain, band, y);
    const start = this.getTile(variant, index.tileX(x), index.tileZ(z));
    const goal = this.getTile(variant, index.tileX(tx), index.tileZ(tz));
    if (start === undefined || goal === undefined) return 0;
    if (!start || !goal) return -1;
    let goalCell = this.nearestCell(goal, tx, ty, tz, radius, height, false);
    const projectedGoal = goalCell < 0;
    if (projectedGoal) goalCell = this.nearestCell(goal, tx, ty, tz, 0, height, false);
    const cell = this.nearestCell(start, x, y, z, radius, height, true);
    if (cell < 0 || goalCell < 0) return -1;
    const exit = this.route(variant, start, cell, goal, goalCell, side);
    if (exit === undefined) return 0;
    if (exit < 0) return -1;
    const seed = exit < CELLS ? exit : (exit - CELLS) >> 2;
    const field = this.distanceField(start, seed);
    if (!field) return 0;
    if (field[cell] === NO_PATH) return -1;
    if (cell === seed) {
      if (exit < CELLS) {
        this.wayX = tx;
        this.wayZ = tz;
        const dx = tx - x, dy = ty - y, dz = tz - z;
        const contact = index.sweep(x, y, z, dx, dy, dz, radius, height);
        if (contact !== Infinity) {
          if (projectedGoal && index.sweep(x, y, z, dx, dy, dz, 0, height) === Infinity) {
            // 目标点可见而体型无法占据时，沿末段抵达扫掠允许的最近位置。
            const fraction = Math.max(0, contact - EPS / Math.hypot(dx, dz));
            this.wayX = x + dx * fraction;
            this.wayZ = z + dz * fraction;
            return 3;
          }
          this.wayX = this.cellX(start, cell);
          this.wayZ = this.cellZ(start, cell);
        }
      } else {
        const direction = (exit - CELLS) & 3;
        this.wayX = this.cellX(start, cell) + DX[direction] * CELL_M;
        this.wayZ = this.cellZ(start, cell) + DZ[direction] * CELL_M;
      }
      return 2;
    }

    // JPS 轻量跳点视线拉直：沿 8 邻域梯度前瞻最多 MAX_LOOKAHEAD 格，仅提取直行端点 runEnd 与拐角拉直点 bendEnd，
    // 至多 2 次 OBB 扫掠即可兼顾顺滑切角与万人级 30Hz P95 性能红线
    const order = side > 0 ? ORDER_POS : ORDER_NEG;
    const cellCost = start.cellCost;
    let maxTraceCost = cellCost ? cellCost[cell] : 0;
    const first = this.bestDownhill(start, field, cell, order);
    if (first >= 0) {
      const firstDir = this.lastDownhillDir;
      if (cellCost && cellCost[first] > maxTraceCost) maxTraceCost = cellCost[first];
      let runEnd = first;
      let runCost = maxTraceCost;
      let bendEnd = first;
      let sameDir = true;
      let cur = first;
      for (let step = 1; step < MAX_LOOKAHEAD && cur !== seed; step++) {
        const nextStep = this.bestDownhill(start, field, cur, order);
        if (nextStep < 0) break;
        if (cellCost && cellCost[nextStep] > maxTraceCost) maxTraceCost = cellCost[nextStep];
        if (sameDir) {
          if (this.lastDownhillDir === firstDir) {
            runEnd = nextStep;
            runCost = maxTraceCost;
          } else {
            sameDir = false;
          }
        }
        bendEnd = nextStep;
        cur = nextStep;
      }

      // 1) 若前瞻直抵终点/跨块边界，优先尝试直连最终目标或跨缝 1 格
      if (bendEnd === seed) {
        if (exit < CELLS && !projectedGoal &&
            this.canStraightenTo(x, y, z, tx, ty, tz, radius, height, terrainDetour, start, maxTraceCost)) {
          this.wayX = tx;
          this.wayZ = tz;
          return 2;
        }
        if (exit >= CELLS) {
          const direction = (exit - CELLS) & 3;
          const cx = this.cellX(start, seed) + DX[direction] * CELL_M;
          const cz = this.cellZ(start, seed) + DZ[direction] * CELL_M;
          const cy = this.hasTerrain ? this.support(cx, cz, this.height(start, seed)) : 0;
          if (Number.isFinite(cy) &&
              this.canStraightenTo(x, y, z, cx, cy, cz, radius, height, terrainDetour, start, maxTraceCost)) {
            this.wayX = cx;
            this.wayZ = cz;
            return 2;
          }
        }
      }
      // 2) 第 1 次关键扫掠：尝试拐角后最远跳点 bendEnd（消除贴墙直角折线）
      if (bendEnd !== first) {
        const bx = this.cellX(start, bendEnd), by = this.height(start, bendEnd), bz = this.cellZ(start, bendEnd);
        if (this.canStraightenTo(x, y, z, bx, by, bz, radius, height, terrainDetour, start, maxTraceCost)) {
          this.wayX = bx;
          this.wayZ = bz;
          return 2;
        }
      }
      // 3) 第 2 次关键扫掠：若拐角后受挡，退回同向斜直行端点 runEnd（长直巷道直接跳步）
      if (runEnd !== first && runEnd !== bendEnd) {
        const rx = this.cellX(start, runEnd), ry = this.height(start, runEnd), rz = this.cellZ(start, runEnd);
        if (this.canStraightenTo(x, y, z, rx, ry, rz, radius, height, terrainDetour, start, runCost)) {
          this.wayX = rx;
          this.wayZ = rz;
          return 2;
        }
      }
      // 4) 单步近邻校验
      const fx = this.cellX(start, first), fy = this.height(start, first), fz = this.cellZ(start, first);
      if (index.sweep(x, y, z, fx - x, fy - y, fz - z, radius, height, true) === Infinity) {
        this.wayX = fx;
        this.wayZ = fz;
        return 2;
      }
    }

    // 兜底：若实体贴墙偏移导致首选梯度格被扫掠拦住，扫描当前格 8 邻域任意可直达的更低场值邻格
    let next = cell;
    let bestScore = Infinity;
    const mask = start.edges ? start.edges[cell] : uniformMask(cell);
    for (let k = 0; k < 8; k++) {
      const d = order[k];
      if (!(mask & (1 << d))) continue;
      const cand = cell + OFFSET[d];
      const fd = field[cand];
      if (fd >= field[cell]) continue;
      const score = fd + STEP_WEIGHT[d];
      if (score >= bestScore) continue;
      const wx = this.cellX(start, cand), wz = this.cellZ(start, cand);
      if (index.sweep(x, y, z, wx - x, this.height(start, cand) - y, wz - z,
        radius, height, true) !== Infinity) continue;
      bestScore = score;
      next = cand;
    }
    this.wayX = this.cellX(start, next);
    this.wayZ = this.cellZ(start, next);
    return 2;
  }
}
