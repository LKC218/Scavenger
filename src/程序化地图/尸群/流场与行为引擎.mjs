import {
  FIXED_DT, MAX_CLUSTERS, HORDE_ROLE_TABLE, HORDE_STATES, HORDE_CLIPS, HORDE_ENTITY_FLAGS,
  createHordeState, createHordeClusterBuffer, resolveRoleClipCode, validateHordeConfig,
} from './尸群契约.mjs';
import {deriveHordeCombatRules, deriveZombieTargetStats} from '../数值基底与倍率规范.mjs';

const {ROAM, INVESTIGATE_SOUND, CHASE, SEARCH, RETURN_ZONE, DEAD} = HORDE_STATES;
const {IDLE, MOVE, MOVE_FAST, ATTACK, DEATH} = HORDE_CLIPS;
const {ALIVE, ACTIVE, IN_COVER, DYING, AGGRO} = HORDE_ENTITY_FLAGS;
const TILE_M = 125;
const CELL_M = 2.5;
const SIDE = TILE_M / CELL_M;
const CELLS = SIDE * SIDE;
const SUB_SIZE = 12.5;
const SUB_SIDE = TILE_M / SUB_SIZE;
const FIELD_POOL_SIZE = 384;
const EPS = 0.004;
const NO_PATH = 65535;
const ROLE_COUNT = HORDE_ROLE_TABLE.length;
const MAX_SOUNDS = 64;
const MAX_TARGETS = 1024;
const TARGET_LOOKUP_MASK = MAX_TARGETS * 2 - 1;
const SEARCH_TICKS = 180;
const {melee: DEFAULT_MELEE, corpses: {ttlTicks: DEATH_TICKS}} = deriveHordeCombatRules(FIXED_DT);
const {zombieHp: DEFAULT_ZOMBIE_HP} = deriveZombieTargetStats();
const ACQUIRE_SQ = 30 ** 2;
const RETAIN_SQ = 40 ** 2;
const HASH_SIZE = 4096;
const HASH_MASK = HASH_SIZE - 1;
const NEIGHBOR_M = 3.5;
const RADIUS_BANDS = [0.3, 0.5, 0.85, 1.1, 1.65];
const HEIGHT_BANDS = [2.15, 2.15, 3.65, 4.85, 4.85];
const NAV_PADDING = RADIUS_BANDS.at(-1) + EPS;
const DX = [1, 0, -1, 0];
const DZ = [0, 1, 0, -1];
const OFFSET = [1, SIDE, -1, -SIDE];
const SPEED = HORDE_ROLE_TABLE.map(({family}) =>
  family === 'runner' ? 4.2 : family === 'fatty' || family === 'armouredZombie' ? 2.3 : 3.2);

const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
const square = value => value * value;
const inBounds = (b, x, z) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
const coordinate = (value, index, key) => value?.[key] ?? value?.[index];
const positive = (value, fallback) => Number.isFinite(value) && value > 0 ? value : fallback;

function normalizeObb(source) {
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

class ObbIndex {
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

function createSupport(environment) {
  if (!environment.sampleSupport) return () => 0;
  const out = {y: 0, role: 0, normalY: 1, waterDepth: 0};
  return (x, z, referenceY) => {
    out.y = NaN;
    out.role = 0;
    out.normalY = 1;
    out.waterDepth = 0;
    if (!environment.sampleSupport(x, z, referenceY, out) || !Number.isFinite(out.y) ||
        out.normalY < 0.65 || out.waterDepth > 0.25 || out.role === 4 || out.role === 5 ||
        out.role === 'building' || out.role === 'roof' || out.role === 'water') return NaN;
    return out.y;
  };
}

class Navigation {
  constructor(index, zones, support, hasTerrain) {
    this.index = index;
    this.bounds = index.bounds;
    this.zones = zones;
    this.support = support;
    this.hasTerrain = hasTerrain;
    this.variants = new Map();
    this.queue = new Uint16Array(CELLS);
    const storage = new Uint16Array(FIELD_POOL_SIZE * CELLS);
    this.fieldPool = Array.from({length: FIELD_POOL_SIZE}, (_, i) => storage.subarray(i * CELLS, (i + 1) * CELLS));
    this.fieldOwners = new Array(FIELD_POOL_SIZE);
    this.fieldSeeds = new Uint16Array(FIELD_POOL_SIZE);
    this.fieldCursor = 0;
    this.frontier = [];
    this.visited = new Map();
    this.nodePool = Array.from({length: 256}, () => ({node: 0, tile: null, group: 0, first: 0, cost: 0, rank: 0}));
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
    if (this.budget <= 0) return undefined;
    this.budget--;
    const uniform = !this.hasTerrain && inBounds(bounds, ox, oz) && inBounds(bounds, ox + TILE_M, oz + TILE_M) &&
      this.emptyNeighborhood(ix, iz);
    tile = {id, ix, iz, ox, oz, uniform, fields: new Map(), edges: null, region: null, heights: null};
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

  buildTile(tile, variant) {
    const {ox, oz} = tile;
    const heights = tile.heights = new Float32Array(CELLS).fill(NaN);
    const edges = tile.edges = new Uint8Array(CELLS);
    const region = tile.region = new Uint16Array(CELLS);
    const {bounds, radius, height, levelY} = variant;
    for (let iz = 0; iz < SIDE; iz++) {
      const z = oz + (iz + 0.5) * CELL_M;
      for (let ix = 0; ix < SIDE; ix++) {
        const x = ox + (ix + 0.5) * CELL_M;
        if (!inBounds(bounds, x, z)) continue;
        const y = this.support(x, z, levelY);
        if (Number.isFinite(y) && this.index.sweep(x, y, z, 0, 0, 0, radius, height) === Infinity) {
          heights[iz * SIDE + ix] = y;
        }
      }
    }
    for (let cell = 0; cell < CELLS; cell++) {
      const y = heights[cell];
      if (!Number.isFinite(y)) continue;
      const ix = cell % SIDE, iz = (cell / SIDE) | 0;
      const x = ox + (ix + 0.5) * CELL_M, z = oz + (iz + 0.5) * CELL_M;
      if (ix < SIDE - 1 && this.edge(x, y, z, CELL_M, heights[cell + 1] - y, 0, variant)) {
        edges[cell] |= 1;
        edges[cell + 1] |= 4;
      }
      if (iz < SIDE - 1 && this.edge(x, y, z, 0, heights[cell + SIDE] - y, CELL_M, variant)) {
        edges[cell] |= 2;
        edges[cell + SIDE] |= 8;
      }
    }
    let group = 0;
    for (let cell = 0; cell < CELLS; cell++) {
      if (region[cell] || !Number.isFinite(heights[cell])) continue;
      this.fill(tile, cell, region, ++group, 0);
    }
  }

  edge(x, y, z, dx, dy, dz, variant) {
    if (!(Math.abs(dy) <= 1.5)) return false;
    if (this.hasTerrain) {
      const middleY = this.support(x + dx / 2, z + dz / 2, y + dy / 2);
      if (!(Math.abs(middleY - y) <= 0.9 && Math.abs(middleY - y - dy) <= 0.9)) return false;
    }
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

  fill(tile, seed, out, initial, increment) {
    const queue = this.queue;
    const empty = increment ? NO_PATH : 0;
    const {edges} = tile;
    queue[0] = seed;
    out[seed] = initial;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const cell = queue[head];
      let mask = edges ? edges[cell] : 15;
      if (!edges) {
        if (cell % SIDE === SIDE - 1) mask &= ~1;
        if (cell >= CELLS - SIDE) mask &= ~2;
        if (cell % SIDE === 0) mask &= ~4;
        if (cell < SIDE) mask &= ~8;
      }
      const nextValue = out[cell] + increment;
      for (let d = 0; d < 4; d++) {
        if (!(mask & (1 << d))) continue;
        const neighbor = cell + OFFSET[d];
        if (out[neighbor] !== empty) continue;
        out[neighbor] = nextValue;
        queue[tail++] = neighbor;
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
    this.fill(tile, seed, field, 0, 1);
    tile.fields.set(seed, slot);
    this.builds++;
    return field;
  }

  queueNode(node, tile, group, first, cost, rank) {
    const slot = this.usedNodes++;
    const entry = this.nodePool[slot] ?? (this.nodePool[slot] = {node: 0, tile: null, group: 0, first: 0, cost: 0, rank: 0});
    entry.node = node;
    entry.tile = tile;
    entry.group = group;
    entry.first = first;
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
    const goalX = this.cellX(goal, goalCell), goalZ = this.cellZ(goal, goalCell);
    for (let i = 0; i < this.usedNodes; i++) this.nodePool[i].tile = null;
    this.usedNodes = 0;
    this.frontier.length = 0;
    const best = this.visited;
    best.clear();
    this.queueNode(startNode, start, startGroup, -1, 0, 0);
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
        const preferred = ((d & 1 ? goalX - tile.ox : goalZ - tile.oz) / CELL_M) - 0.5;
        let left = clamp(Math.floor(preferred), -1, SIDE - 1), right = left + 1;
        while (left >= 0 || right < SIDE) {
          const dl = left >= 0 ? preferred - left : Infinity;
          const dr = right < SIDE ? right - preferred : Infinity;
          const lateral = dl < dr || (dl === dr && side < 0) ? left-- : right++;
          const from = own + lateral * stride, to = across + lateral * stride;
          const group = this.component(other, to);
          if (!group || this.component(tile, from) !== current.group) continue;
          const node = other.id * CELLS + group, cost = current.cost + 1;
          if (best.get(node)?.cost <= cost) continue;
          if ((!tile.uniform || !other.uniform) && !this.edge(this.cellX(tile, from), this.height(tile, from),
            this.cellZ(tile, from), DX[d] * CELL_M, this.height(other, to) - this.height(tile, from),
            DZ[d] * CELL_M, variant)) continue;
          const rank = cost + Math.abs(other.ix - goal.ix) + Math.abs(other.iz - goal.iz);
          const first = current.first < 0 ? from * 4 + d + CELLS : current.first;
          this.queueNode(node, other, group, first, cost, rank);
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
        if (d2 >= best || Math.abs(dy) > 1.5 ||
            this.index.sweep(x, y, z, stepX, dy, stepZ, radius, height, escape) !== Infinity) continue;
        cell = candidate;
        best = d2;
      }
    }
    return cell;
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
    let next = cell;
    let mask = start.edges ? start.edges[cell] : 15;
    if (cell % SIDE === 0) mask &= ~4;
    if (cell % SIDE === SIDE - 1) mask &= ~1;
    if (cell < SIDE) mask &= ~8;
    if (cell >= CELLS - SIDE) mask &= ~2;
    for (let n = 0; n < 4; n++) {
      const d = side > 0 ? n : (4 - n) & 3;
      const candidate = cell + OFFSET[d];
      if (!(mask & (1 << d)) || field[candidate] >= field[cell]) continue;
      const wx = this.cellX(start, candidate), wz = this.cellZ(start, candidate);
      if (index.sweep(x, y, z, wx - x, this.height(start, candidate) - y, wz - z,
        radius, height, true) !== Infinity) continue;
      next = candidate;
      break;
    }
    this.wayX = this.cellX(start, next);
    this.wayZ = this.cellZ(start, next);
    return 2;
  }
}

function numericId(value) {
  if (Number.isInteger(value) && value > 0 && value <= 0xffffffff) return value;
  if (typeof value !== 'string' || !value) return 0;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0) || 1;
}

function earlierId(a, b) {
  if (typeof a === typeof b) return a < b;
  return typeof a === 'number';
}

function airTarget(kind) {
  return kind === 'air' || kind === 'airborne' || kind === 'fixed_wing' || kind === 'plane' ||
    kind === 'helicopter' || kind === 'heli' || kind === 'uav' || kind === 'rotary_wing' || kind === 'rotorcraft';
}

function inactiveTarget(status) {
  return status === 'evacuated' || status === 'evacuating' || status === 'destroyed' || status === 'dead';
}

function supportsStep(newY, oldY) {
  return Math.abs(newY - oldY) <= 0.35;
}

function hashCell(x, z) {
  return (Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) & HASH_MASK;
}

/** 权威规则仅消费世界坐标与环境查询，输出与渲染分级无关。 */
export function createHordeEngine({state, clusters, config, environment = {}} = {}) {
  const cfg = config ?? validateHordeConfig();
  state ??= createHordeState(cfg);
  clusters ??= createHordeClusterBuffer(MAX_CLUSTERS);
  const {capacity, id, x, y, z, prevX, prevY, prevZ, vx, vz, yaw, speed, scale,
    targetX, targetY, targetZ, targetId, soundId, stateSinceTick, stateUntilTick, nextSenseTick, clipSinceTick,
    phase, hitFlash, hp, maxHp, zoneId, clusterId, roleIdx, state: behavior, flags, simStride, clipCode} = state;
  const {bounds, zones, soundProfiles} = cfg;
  const clusterLimit = Math.min(cfg.maxClusters, clusters.maxClusters);
  const support = createSupport(environment);
  const obbs = new ObbIndex(bounds, environment.getObbsInBounds?.bind(environment));
  const navigation = new Navigation(obbs, zones, support, Boolean(environment.sampleSupport));
  const radii = new Float32Array(capacity), heights = new Float32Array(capacity), bands = new Uint8Array(capacity);
  const bodyScale = new Float32Array(capacity), bodyRole = new Uint8Array(capacity);
  const homeX = new Float32Array(capacity), homeY = new Float32Array(capacity), homeZ = new Float32Array(capacity);
  const homeGroup = new Uint16Array(capacity), initializedId = new Uint32Array(capacity);
  const waypointX = new Float32Array(capacity), waypointZ = new Float32Array(capacity);
  const goalX = new Float32Array(capacity), goalZ = new Float32Array(capacity);
  const planTick = new Uint32Array(capacity);
  const planType = new Int8Array(capacity), detour = new Uint8Array(capacity);
  const turnSide = new Int8Array(capacity), lockUntil = new Uint32Array(capacity);
  const crowdX = new Float32Array(capacity), crowdZ = new Float32Array(capacity);
  const crowdMembers = new Uint8Array(capacity);
  const occupantX = new Int32Array(capacity), occupantZ = new Int32Array(capacity);
  const head = new Int16Array(HASH_SIZE), next = new Int16Array(capacity);
  const soundSlot = new Int16Array(capacity).fill(-1);
  const heardSerial = new Float64Array(capacity);
  const targetSlots = Array.from({length: MAX_TARGETS}, () => ({
    id: 0, key: 0, combatUnitId: 0, explicitId: false, x: 0, y: 0, z: 0, halfWidth: 0, halfLength: 0, cos: 1, sin: 0,
  }));
  const targetLookup = new Int16Array(TARGET_LOOKUP_MASK + 1);
  let targetCount = 0;
  let targetDx = 0, targetDz = 0;
  const meleeSlots = new Int32Array(capacity), meleeUnitIds = new Int32Array(capacity);
  const stepCtx = {state, tick: state.tick, fixedDt: FIXED_DT, simTimeSec: state.simTimeSec, meleeCount: 0, meleeSlots, meleeUnitIds};
  const resetCtx = {state, tick: 0};
  let combatHooks = null, meleeCount = 0;
  let meleeReachM = DEFAULT_MELEE.reachM, meleeMaxHeightDeltaM = DEFAULT_MELEE.maxHeightDeltaM;
  const soundKeys = new Array(MAX_SOUNDS);
  const soundIds = new Uint32Array(MAX_SOUNDS);
  const soundX = new Float64Array(MAX_SOUNDS), soundZ = new Float64Array(MAX_SOUNDS);
  const soundRadius = new Float64Array(MAX_SOUNDS), soundWeight = new Float64Array(MAX_SOUNDS);
  const soundPriority = new Float64Array(MAX_SOUNDS), soundOrder = new Float64Array(MAX_SOUNDS);
  const soundStart = new Float64Array(MAX_SOUNDS), soundEnd = new Float64Array(MAX_SOUNDS);
  const audible = new Uint8Array(MAX_SOUNDS);
  let soundCount = 0, serial = 0;
  const groupCount = new Uint16Array(clusterLimit);
  const groupX = new Float64Array(clusterLimit), groupZ = new Float64Array(clusterLimit);
  const headingX = new Float64Array(clusterLimit), headingZ = new Float64Array(clusterLimit);
  const groupRadius = new Float64Array(clusterLimit), groupBody = new Float32Array(clusterLimit);
  const groupFlags = new Uint8Array(clusterLimit), groupZone = new Uint16Array(clusterLimit);
  const groupRoles = new Uint16Array(clusterLimit * ROLE_COUNT);
  let tick = state.tick, simTime = state.simTimeSec, timeCarry = 0, lastNow = NaN, lastStepMs = 0;
  let unreachableCount = 0, seenNav = navigation.version, disposed = false;
  let randomState = 1;
  const frameStats = {stepsRun: 0, stepSeq: tick, lastStepMs: 0, alpha: 0, remainderSec: 0};
  const metricsScratch = {};

  function random() {
    randomState ^= randomState << 13;
    randomState ^= randomState >>> 17;
    randomState ^= randomState << 5;
    return (randomState >>> 0) / 0x100000000;
  }

  function locateZone(px, pz) {
    for (let j = 0; j < zones.length; j++) if (inBounds(zones[j], px, pz)) return j;
    return -1;
  }

  function updateBody(i) {
    const role = HORDE_ROLE_TABLE[roleIdx[i]];
    bodyScale[i] = scale[i];
    bodyRole[i] = roleIdx[i];
    radii[i] = role.radiusM * scale[i];
    heights[i] = role.heightM * scale[i];
    let band = 0;
    while (band + 1 < RADIUS_BANDS.length &&
      (radii[i] > RADIUS_BANDS[band] || heights[i] > HEIGHT_BANDS[band])) band++;
    bands[i] = band;
    planTick[i] = 0;
  }

  function initializeSlot(i) {
    updateBody(i);
    homeX[i] = x[i];
    homeY[i] = y[i];
    homeZ[i] = z[i];
    const zone = zones[zoneId[i]];
    const first = Math.floor(zone.id * clusterLimit / zones.length);
    const end = Math.floor((zone.id + 1) * clusterLimit / zones.length);
    const gx = Math.floor((x[i] - zone.anchorX) / 32), gz = Math.floor((z[i] - zone.anchorZ) / 32);
    homeGroup[i] = first + hashCell(gx, gz) % Math.max(1, end - first);
    if (homeGroup[i] >= clusterLimit) homeGroup[i] = clusterLimit - 1;
    clusterId[i] = homeGroup[i];
    initializedId[i] = id[i];
    waypointX[i] = goalX[i] = x[i];
    waypointZ[i] = goalZ[i] = z[i];
    planType[i] = detour[i] = 0;
    turnSide[i] = (id[i] & 1) ? 1 : -1;
    lockUntil[i] = 0;
    crowdX[i] = crowdZ[i] = 0;
    soundSlot[i] = -1;
    heardSerial[i] = 0;
  }

  function initPreset(options = {}) {
    if (disposed) return;
    const {preset = 'airbase_default', count, seed = 0x53ca0733, focusCenter} = options;
    const desired = count ?? (preset === 'stress_500' ? 500 : preset === 'stress_1000' ? 1000 : cfg.population);
    if (preset !== 'airbase_default' && preset !== 'stress_500' && preset !== 'stress_1000') {
      throw new RangeError('未知尸群预置');
    }
    if (!Number.isInteger(desired) || desired < 0 || desired > Math.min(capacity, cfg.capacity)) {
      throw new RangeError('尸群预置数量超出容量');
    }
    const fx = focusCenter?.x ?? focusCenter?.[0];
    const fz = focusCenter?.z ?? focusCenter?.[focusCenter?.length === 3 ? 2 : 1];
    if (focusCenter && !inBounds(bounds, fx, fz)) throw new RangeError('压力焦点须位于战场内');
    const focusY = focusCenter?.y ?? (focusCenter?.length === 3 ? focusCenter[1] : undefined);
    const focusRadius = positive(focusCenter?.radiusM, 48);
    const quotas = new Uint16Array(zones.length);
    const fractions = new Float64Array(zones.length);
    let assigned = 0;
    for (let j = 0; j < zones.length; j++) {
      const amount = desired * (cfg.population ? zones[j].quota / cfg.population : 1 / zones.length);
      quotas[j] = Math.floor(amount);
      fractions[j] = amount - quotas[j];
      assigned += quotas[j];
    }
    while (assigned < desired) {
      let best = 0;
      for (let j = 1; j < zones.length; j++) if (fractions[j] > fractions[best]) best = j;
      quotas[best]++;
      fractions[best] = -1;
      assigned++;
    }
    // 整批找到合法点后提交，落点不足时保留已有世界。
    const spawn = createHordeState(cfg);
    const previousRandomState = randomState;
    randomState = (Number.isFinite(seed) ? seed >>> 0 : numericId(seed)) || 1;
    let zoneIndex = 0, remainder = quotas[0];
    for (let i = 0; i < desired; i++) {
      while (!focusCenter && remainder === 0) remainder = quotas[++zoneIndex];
      remainder--;
      const zone = zones[zoneIndex];
      const roleIndex = i % ROLE_COUNT;
      const role = HORDE_ROLE_TABLE[roleIndex];
      const size = Math.fround(0.92 + random() * 0.16);
      let placed = false;
      for (let attempt = 0; attempt < 640; attempt++) {
        const anchorX = focusCenter ? fx : zone.anchorX, anchorZ = focusCenter ? fz : zone.anchorZ;
        const range = focusCenter ? focusRadius : Math.min(96, (zone.maxX - zone.minX) * 0.4, (zone.maxZ - zone.minZ) * 0.4);
        const angle = random() * 2 * Math.PI, distance = Math.sqrt(random()) * range;
        const spread = !focusCenter && attempt >= 96;
        const px = Math.fround(spread ? zone.minX + random() * (zone.maxX - zone.minX) : anchorX + Math.cos(angle) * distance);
        const pz = Math.fround(spread ? zone.minZ + random() * (zone.maxZ - zone.minZ) : anchorZ + Math.sin(angle) * distance);
        const owner = focusCenter ? locateZone(px, pz) : inBounds(zone, px, pz) ? zoneIndex : -1;
        if (owner < 0) continue;
        const py = Math.fround(support(px, pz, focusY));
        if (!Number.isFinite(py) || (obbs.hasObbs && obbs.sweep(px, py, pz, 0, 0, 0,
          role.radiusM * size + EPS, role.heightM * size) !== Infinity)) continue;
        spawn.x[i] = px;
        spawn.y[i] = py;
        spawn.z[i] = pz;
        spawn.zoneId[i] = owner;
        placed = true;
        break;
      }
      if (!placed) {
        randomState = previousRandomState;
        throw new RangeError(`预置槽位 ${i} 找不到合法支撑点`);
      }
      spawn.scale[i] = size;
      spawn.phase[i] = random();
      spawn.yaw[i] = random() * 2 * Math.PI - Math.PI;
      spawn.roleIdx[i] = roleIndex;
    }
    tick = state.tick = 0;
    simTime = state.simTimeSec = 0;
    timeCarry = lastStepMs = 0;
    lastNow = NaN;
    state.count = state.aliveCount = desired;
    state.defaultHp = DEFAULT_ZOMBIE_HP;
    state.dyingCount = 0;
    targetCount = soundCount = serial = unreachableCount = 0;
    targetLookup.fill(0);
    head.fill(-1);
    crowdMembers.fill(0);
    meleeCount = stepCtx.meleeCount = 0;
    soundIds.fill(0);
    soundKeys.fill(undefined);
    soundPriority.fill(0);
    soundOrder.fill(0);
    soundStart.fill(0);
    soundEnd.fill(0);
    syncFrameStats(0);
    initializedId.fill(0);
    flags.fill(0);
    state.zoneInitialCounts.fill(0);
    state.zoneDeadCounts.fill(0);
    for (let i = 0; i < desired; i++) {
      id[i] = i + 1;
      x[i] = prevX[i] = targetX[i] = spawn.x[i];
      y[i] = prevY[i] = targetY[i] = spawn.y[i];
      z[i] = prevZ[i] = targetZ[i] = spawn.z[i];
      scale[i] = spawn.scale[i];
      roleIdx[i] = spawn.roleIdx[i];
      phase[i] = spawn.phase[i];
      yaw[i] = spawn.yaw[i];
      zoneId[i] = spawn.zoneId[i];
      state.zoneInitialCounts[zoneId[i]]++;
      vx[i] = vz[i] = speed[i] = hitFlash[i] = 0;
      hp[i] = maxHp[i] = state.defaultHp;
      behavior[i] = ROAM;
      clipCode[i] = IDLE;
      flags[i] = ALIVE | ACTIVE;
      simStride[i] = 1;
      targetId[i] = soundId[i] = stateSinceTick[i] = stateUntilTick[i] = clipSinceTick[i] = 0;
      nextSenseTick[i] = 1 + id[i] % 6;
      initializeSlot(i);
    }
    state.zoneAliveCounts.set(state.zoneInitialCounts);
    updateClusters();
    resetCtx.tick = state.tick;
    combatHooks?.onReset?.(resetCtx);
    return {count: desired, aliveCount: desired, clusterCount: clusters.clusterCount};
  }

  function setCombatHooks(hooks) {
    if (disposed) return;
    combatHooks = hooks;
    meleeReachM = Number.isFinite(hooks?.meleeReachM) ? Math.max(0, hooks.meleeReachM) : DEFAULT_MELEE.reachM;
    meleeMaxHeightDeltaM = Number.isFinite(hooks?.meleeMaxHeightDeltaM)
      ? Math.max(0, hooks.meleeMaxHeightDeltaM) : DEFAULT_MELEE.maxHeightDeltaM;
  }

  function submitTargets(frame) {
    if (disposed) return;
    targetCount = 0;
    targetLookup.fill(0);
    if (!frame) return;
    const objects = Array.isArray(frame);
    const count = objects ? frame.length : Math.min(frame.count ?? 0, frame.x?.length ?? 0, frame.z?.length ?? 0);
    for (let i = 0; i < count && targetCount < MAX_TARGETS; i++) {
      const object = objects ? frame[i] : null;
      if (objects && !object) continue;
      const evacuated = objects ? object.evacuated || object.evacuating : frame.evacuated?.[i] || frame.evacuating?.[i];
      const active = objects ? object.active : frame.active?.[i];
      const destroyed = objects ? object.destroyed : frame.destroyed?.[i];
      const status = objects ? object.status : frame.status?.[i];
      if (evacuated || destroyed || active === false || active === 0 || inactiveTarget(status)) continue;
      const alive = objects ? object.alive : frame.alive?.[i];
      const kind = objects ? object.kind : frame.kind?.[i];
      const role = objects ? object.role : frame.role?.[i];
      const usesFuel = objects ? object.usesFuelConstraint : frame.usesFuelConstraint?.[i];
      const height = (objects ? object.heightM : frame.heightM?.[i]) ?? 0;
      if (alive === false || alive === 0 || usesFuel || airTarget(kind) || airTarget(role) ||
          inactiveTarget(kind) || inactiveTarget(role) ||
          !Number.isFinite(height) || height > 8) continue;
      const combatId = objects ? object.combatUnitId : frame.combatUnitId?.[i];
      const explicitId = Number.isInteger(combatId) && combatId > 0 && combatId <= 0x7fffffff;
      const key = explicitId ? combatId : objects ? object.id : frame.id?.[i];
      const stableId = numericId(key);
      const px = objects ? object.x : frame.x[i], pz = objects ? object.z : frame.z[i];
      const py = (objects ? object.y : frame.y?.[i]) ?? 0;
      if (!stableId || !inBounds(bounds, px, pz) || !Number.isFinite(py)) continue;
      const lookup = findTargetLookup(stableId);
      if (targetLookup[lookup]) {
        // 同一整数键优先保留显式战斗标识。
        if (!explicitId || targetSlots[targetLookup[lookup] - 1].explicitId) continue;
      } else targetLookup[lookup] = ++targetCount;
      const target = targetSlots[targetLookup[lookup] - 1];
      const halfWidth = objects ? object.halfWidthM : frame.halfWidthM?.[i];
      const halfLength = objects ? object.halfLengthM : frame.halfLengthM?.[i];
      const angle = (objects ? object.yaw : frame.yaw?.[i]) ?? 0;
      target.id = stableId;
      target.key = key;
      target.combatUnitId = explicitId ? combatId : ((stableId & 0x7fffffff) || 1);
      target.explicitId = explicitId;
      target.x = px;
      target.y = py;
      target.z = pz;
      target.halfWidth = positive(halfWidth, 0);
      target.halfLength = positive(halfLength, 0);
      if (target.halfWidth > 0 && target.halfLength > 0 && Number.isFinite(angle)) {
        target.cos = Math.cos(angle);
        target.sin = Math.sin(angle);
      } else target.halfLength = 0;
    }
  }

  function findTargetLookup(stableId) {
    let slot = stableId & TARGET_LOOKUP_MASK;
    while (targetLookup[slot] && targetSlots[targetLookup[slot] - 1].id !== stableId) {
      slot = (slot + 1) & TARGET_LOOKUP_MASK;
    }
    return slot;
  }

  function offsetToTarget(target, px, pz) {
    targetDx = target.x - px;
    targetDz = target.z - pz;
    if (target.halfLength === 0) return;
    const {cos, sin, halfWidth, halfLength} = target;
    const localX = targetDx * cos - targetDz * sin;
    const localZ = targetDx * sin + targetDz * cos;
    const dx = localX - clamp(localX, -halfWidth, halfWidth);
    const dz = localZ - clamp(localZ, -halfLength, halfLength);
    targetDx = dx * cos + dz * sin;
    targetDz = -dx * sin + dz * cos;
  }

  function emitSound(event) {
    if (disposed || !event) return false;
    const key = event.id, stableId = numericId(key);
    const kind = event.kind ?? event.sourceKind;
    if (!stableId || !Object.hasOwn(soundProfiles, kind) || !inBounds(bounds, event.x, event.z)) return false;
    const profile = soundProfiles[kind];
    let slot = -1, reusable = -1, weakest = 0;
    for (let i = 0; i < MAX_SOUNDS; i++) {
      if (soundIds[i] && soundKeys[i] === key) {
        slot = i;
        break;
      }
      if (reusable < 0 && (!soundIds[i] || soundEnd[i] <= simTime)) reusable = i;
      if (soundPriority[i] < soundPriority[weakest] ||
          (soundPriority[i] === soundPriority[weakest] && soundOrder[i] < soundOrder[weakest])) weakest = i;
    }
    if (slot < 0) {
      if (reusable < 0 && profile.priority < soundPriority[weakest]) return false;
      slot = reusable >= 0 ? reusable : weakest;
    }
    if (soundKeys[slot] !== key || soundEnd[slot] <= simTime) soundOrder[slot] = ++serial;
    soundKeys[slot] = key;
    soundIds[slot] = stableId;
    soundX[slot] = event.x;
    soundZ[slot] = event.z;
    soundRadius[slot] = positive(event.radiusM, profile.radiusM);
    soundWeight[slot] = Number.isFinite(event.weight) ? clamp(event.weight, 0, 1) : profile.weight;
    soundPriority[slot] = profile.priority;
    const offset = Number.isFinite(lastNow) && Number.isFinite(event.nowSec) ? event.nowSec - lastNow : 0;
    soundStart[slot] = simTime + offset;
    soundEnd[slot] = soundStart[slot] + positive(event.durationSec, profile.ttlSec);
    return true;
  }

  function updateSoundPool() {
    soundCount = 0;
    for (let i = 0; i < MAX_SOUNDS; i++) {
      if (soundIds[i] && soundStart[i] <= simTime && soundEnd[i] > simTime) audible[soundCount++] = i;
    }
  }

  function setBehavior(i, value) {
    if (behavior[i] === value) return;
    behavior[i] = value;
    stateSinceTick[i] = tick;
    stateUntilTick[i] = value === SEARCH ? tick + SEARCH_TICKS : 0;
    planType[i] = detour[i] = 0;
    planTick[i] = 0;
  }

  function setClip(i, value) {
    if (clipCode[i] === value) return;
    clipCode[i] = value;
    clipSinceTick[i] = tick;
  }

  function setGoal(i, px, py, pz) {
    targetX[i] = px;
    targetY[i] = py;
    targetZ[i] = pz;
  }

  function findTarget(i, heldId) {
    const px = x[i], py = y[i], pz = z[i];
    const eye = py + heights[i] * 0.74;
    let chosen = -1, best = ACQUIRE_SQ, occluded = false;
    flags[i] &= ~IN_COVER;
    for (let j = 0; j < targetCount; j++) {
      const target = targetSlots[j];
      offsetToTarget(target, px, pz);
      const d2 = square(targetDx) + square(targetDz);
      const held = heldId === target.id;
      if (d2 > (held ? RETAIN_SQ : best) || Math.abs(target.y - py) > 8) continue;
      if (obbs.hasObbs && obbs.sweep(px, eye, pz, targetDx, target.y + 0.75 - eye, targetDz, 0, 0) !== Infinity) {
        occluded = true;
        continue;
      }
      if (held) return j;
      if (chosen < 0 || d2 < best || earlierId(target.key, targetSlots[chosen].key)) {
        best = d2;
        chosen = j;
      }
    }
    if (chosen < 0 && occluded) flags[i] |= IN_COVER;
    return chosen;
  }

  function findSound(i) {
    let best = -1, rank = 0, score = 0, heldScore = 0;
    let held = soundSlot[i];
    if (held >= 0 && heardSerial[i] !== soundOrder[held]) held = -1;
    const px = x[i], pz = z[i];
    for (let j = 0; j < soundCount; j++) {
      const slot = audible[j], priority = soundPriority[slot];
      if (priority < rank && slot !== held) continue;
      const dx = soundX[slot] - px, dz = soundZ[slot] - pz, range = soundRadius[slot];
      const d2 = dx * dx + dz * dz;
      if (d2 >= range * range) continue;
      const weight = soundWeight[slot] * (1 - Math.sqrt(d2) / range);
      if (weight <= 0) continue;
      if (slot === held) heldScore = weight;
      if (priority > rank || (priority === rank &&
          (weight > score || (weight === score && earlierId(soundKeys[slot], soundKeys[best]))))) {
        best = slot;
        rank = priority;
        score = weight;
      }
    }
    if (heldScore > 0 && rank === soundPriority[held] && score <= heldScore + 0.045) return held;
    return best;
  }

  function selectRoam(i) {
    const zone = zones[zoneId[i]], px = x[i], py = y[i], pz = z[i];
    for (let j = 0; j < 5; j++) {
      const angle = random() * Math.PI * 2, range = 5 + random() * 18;
      const gx = clamp(px + Math.cos(angle) * range, zone.minX + EPS, zone.maxX - EPS);
      const gz = clamp(pz + Math.sin(angle) * range, zone.minZ + EPS, zone.maxZ - EPS);
      const gy = support(gx, gz, py);
      if (!Number.isFinite(gy) || (obbs.hasObbs && obbs.sweep(gx, gy, gz, 0, 0, 0, radii[i] + EPS, heights[i]) !== Infinity)) continue;
      setGoal(i, gx, gy, gz);
      planTick[i] = 0;
      planType[i] = detour[i] = 0;
      return;
    }
    setGoal(i, px, py, pz);
  }

  function sense(i) {
    if (tick >= nextSenseTick[i] || (behavior[i] === CHASE && targetCount === 0)) {
      nextSenseTick[i] = tick + 6;
      const j = findTarget(i, targetId[i]);
      if (j >= 0) {
        setBehavior(i, CHASE);
        targetId[i] = targetSlots[j].id;
        soundId[i] = 0;
        soundSlot[i] = -1;
        return;
      }
      if (behavior[i] === CHASE) {
        targetId[i] = 0;
        setBehavior(i, SEARCH);
        return;
      }
    }
    if (behavior[i] === CHASE) return;
    if (soundCount || behavior[i] === INVESTIGATE_SOUND) {
      const slot = findSound(i);
      if (slot >= 0) {
        if (slot !== soundSlot[i] || heardSerial[i] !== soundOrder[slot]) {
          planTick[i] = 0;
          planType[i] = detour[i] = 0;
        }
        soundSlot[i] = slot;
        heardSerial[i] = soundOrder[slot];
        soundId[i] = soundIds[slot];
        setBehavior(i, INVESTIGATE_SOUND);
        const tx = soundX[slot], tz = soundZ[slot];
        if (targetX[i] !== Math.fround(tx) || targetZ[i] !== Math.fround(tz)) {
          const ty = support(tx, tz, y[i]);
          setGoal(i, tx, Number.isFinite(ty) ? ty : y[i], tz);
        }
        return;
      }
      if (behavior[i] === INVESTIGATE_SOUND) {
        soundId[i] = 0;
        soundSlot[i] = -1;
        setBehavior(i, SEARCH);
      }
    }
    if (behavior[i] === SEARCH && tick >= stateUntilTick[i]) {
      setBehavior(i, RETURN_ZONE);
      setGoal(i, homeX[i], homeY[i], homeZ[i]);
    }
    if (behavior[i] === RETURN_ZONE && tick > stateSinceTick[i] && inBounds(zones[zoneId[i]], x[i], z[i])) {
      setBehavior(i, ROAM);
      selectRoam(i);
    } else if (behavior[i] === ROAM &&
        (square(x[i] - targetX[i]) + square(z[i] - targetZ[i]) < 0.4 ||
        (planType[i] < 0 && tick >= planTick[i] + 1))) {
      selectRoam(i);
    }
  }

  function rebuildCrowd() {
    head.fill(-1);
    crowdMembers.fill(0);
    for (let i = 0; i < state.count; i++) {
      if (!isAlive(i)) continue;
      crowdMembers[i] = 1;
      const ix = Math.floor(x[i] / NEIGHBOR_M), iz = Math.floor(z[i] / NEIGHBOR_M);
      occupantX[i] = ix;
      occupantZ[i] = iz;
      const bucket = hashCell(ix, iz);
      next[i] = head[bucket];
      head[bucket] = i;
    }
  }

  function avoid(i) {
    const px = x[i], pz = z[i], py = y[i], radius = radii[i];
    const range = radius + 1.95;
    const minX = Math.floor((px - range) / NEIGHBOR_M), maxX = Math.floor((px + range) / NEIGHBOR_M);
    const minZ = Math.floor((pz - range) / NEIGHBOR_M), maxZ = Math.floor((pz + range) / NEIGHBOR_M);
    let ax = 0, az = 0, visited = 0;
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        for (let j = head[hashCell(ix, iz)]; j >= 0 && visited < 18; j = next[j]) {
          if (!(flags[j] & ALIVE)) continue;
          if (hp[j] <= 0 || behavior[j] === DEAD) continue;
          if (i === j || occupantX[j] !== ix || occupantZ[j] !== iz || Math.abs(y[j] - py) > 1.5) continue;
          visited++;
          const dx = px - x[j], dz = pz - z[j], d2 = dx * dx + dz * dz;
          const limit = radius + radii[j] + 0.25;
          if (d2 >= limit * limit) continue;
          if (d2 > 1e-8) {
            const d = Math.sqrt(d2), strength = (1 - d / limit) / d;
            ax += dx * strength;
            az += dz * strength;
          } else ax += id[i] < id[j] ? -1 : 1;
        }
      }
    }
    crowdX[i] = clamp(ax, -0.75, 0.75);
    crowdZ[i] = clamp(az, -0.75, 0.75);
  }

  function move(i, px, py, pz, dx, dz, limit) {
    const toX = clamp(px + dx, limit.minX + EPS, limit.maxX - EPS);
    const toZ = clamp(pz + dz, limit.minZ + EPS, limit.maxZ - EPS);
    let toY = support(toX, toZ, py);
    if (!supportsStep(toY, py)) {
      detour[i] = 1;
      planTick[i] = Math.min(planTick[i], tick + 1);
      return;
    }
    if (!obbs.hasObbs) {
      x[i] = toX;
      y[i] = toY;
      z[i] = toZ;
      return;
    }
    dx = toX - px;
    dz = toZ - pz;
    const radius = radii[i] + EPS, height = heights[i];
    const contact = obbs.sweep(px, py, pz, dx, toY - py, dz, radius, height, true);
    if (contact === Infinity) {
      x[i] = toX;
      y[i] = toY;
      z[i] = toZ;
      return;
    }
    const nx = obbs.normalX, nz = obbs.normalZ;
    const fraction = Math.max(0, contact - 0.025);
    const touchX = px + dx * fraction, touchZ = pz + dz * fraction;
    const touchY = support(touchX, touchZ, py);
    if (!supportsStep(touchY, py)) return;
    x[i] = touchX;
    y[i] = touchY;
    z[i] = touchZ;
    const normal = Math.min(0, nx * dx + nz * dz);
    const slideX = clamp(touchX + (dx - normal * nx) * (1 - fraction), limit.minX + EPS, limit.maxX - EPS);
    const slideZ = clamp(touchZ + (dz - normal * nz) * (1 - fraction), limit.minZ + EPS, limit.maxZ - EPS);
    toY = support(slideX, slideZ, touchY);
    if (supportsStep(toY, py) && obbs.sweep(touchX, touchY, touchZ, slideX - touchX, toY - touchY,
      slideZ - touchZ, radius, height, true) === Infinity &&
      obbs.sweep(px, py, pz, slideX - px, toY - py, slideZ - pz, radius, height, true) === Infinity) {
      x[i] = slideX;
      y[i] = toY;
      z[i] = slideZ;
    }
    planTick[i] = Math.min(planTick[i], tick + 1 + (id[i] & 3));
  }

  function advance(i) {
    const px = x[i], py = y[i], pz = z[i];
    let mode = behavior[i], unitId = 0;
    let tx = targetX[i], ty = targetY[i], tz = targetZ[i];
    if (mode === CHASE) {
      const slot = targetLookup[findTargetLookup(targetId[i])];
      if (slot > 0) {
        const target = targetSlots[slot - 1];
        unitId = target.combatUnitId;
        offsetToTarget(target, px, pz);
        tx = px + targetDx;
        ty = target.y;
        tz = pz + targetDz;
        setGoal(i, tx, ty, tz);
      } else {
        targetId[i] = 0;
        setBehavior(i, SEARCH);
        mode = SEARCH;
      }
    }
    let dx = unitId ? targetDx : tx - px, dz = unitId ? targetDz : tz - pz;
    let distanceSq = dx * dx + dz * dz;
    const attack = unitId > 0 && distanceSq <= square(meleeReachM + radii[i]) &&
      Math.abs(ty - py) <= meleeMaxHeightDeltaM &&
      (!obbs.hasObbs || obbs.sweep(px, py + heights[i] * 0.74, pz, dx, ty + 0.75 - py - heights[i] * 0.74,
        dz, 0, 0) === Infinity);
    if (attack) {
      meleeSlots[meleeCount] = i;
      meleeUnitIds[meleeCount++] = unitId;
      if (distanceSq > 1e-8) yaw[i] = Math.atan2(dx, dz);
      setClip(i, ATTACK);
      vx[i] = vz[i] = speed[i] = 0;
      return;
    }
    if (distanceSq <= 0.045) {
      setClip(i, IDLE);
      vx[i] = vz[i] = speed[i] = 0;
      return;
    }
    const domain = mode === ROAM ? zoneId[i] : -1;
    const limit = domain >= 0 ? zones[domain] : bounds;
    if (obbs.hasObbs || detour[i]) {
      const nearWaypoint = planType[i] === 2 && square(waypointX[i] - px) + square(waypointZ[i] - pz) < 0.10;
      if (tick >= planTick[i] || nearWaypoint || square(goalX[i] - tx) + square(goalZ[i] - tz) > 2) {
        if (tick >= lockUntil[i]) turnSide[i] = (id[i] & 1) ? 1 : -1;
        const plan = navigation.plan(px, py, pz, tx, ty, tz, bands[i], radii[i] + EPS, heights[i],
          domain, turnSide[i], detour[i]);
        planType[i] = plan;
        goalX[i] = tx;
        goalZ[i] = tz;
        planTick[i] = tick + (plan > 1 ? 36 : plan === 1 ? 18 + (id[i] & 15) : plan === 0 ? 1 : 30);
        if (plan > 0) {
          waypointX[i] = navigation.wayX;
          waypointZ[i] = navigation.wayZ;
        }
        if (plan === 2 && tick >= lockUntil[i]) {
          const cross = dx * (waypointZ[i] - pz) - dz * (waypointX[i] - px);
          if (Math.abs(cross) > Math.sqrt(distanceSq) * 0.7) {
            turnSide[i] = cross > 0 ? 1 : -1;
            lockUntil[i] = tick + 30;
          }
        }
      }
      if (planType[i] <= 0) {
        if (planType[i] < 0) unreachableCount++;
        vx[i] = vz[i] = speed[i] = 0;
        setClip(i, IDLE);
        return;
      }
      if (planType[i] > 1) {
        dx = waypointX[i] - px;
        dz = waypointZ[i] - pz;
        distanceSq = dx * dx + dz * dz;
      }
    }
    if (distanceSq > 1e-8) {
      const distance = Math.sqrt(distanceSq);
      const stride = Math.min(distance, SPEED[roleIdx[i]] * FIXED_DT * (mode === ROAM ? 0.57 : 1));
      let ux = dx / distance, uz = dz / distance;
      if (distance > 0.55) {
        // 侧向避让保留朝目标的正向分量，避免密集个体在路径上互相抵销。
        const sideways = crowdX[i] * uz - crowdZ[i] * ux;
        const strength = planType[i] > 1 ? 0.22 : 0.6;
        ux += uz * sideways * strength;
        uz -= dx / distance * sideways * strength;
      }
      move(i, px, py, pz, ux * stride, uz * stride, limit);
    }
    const mx = x[i] - px, mz = z[i] - pz;
    vx[i] = mx * 30;
    vz[i] = mz * 30;
    const moved = mx * mx + mz * mz;
    speed[i] = Math.sqrt(moved) * 30;
    if (moved > 1e-8) {
      yaw[i] = Math.atan2(mx, mz);
      setClip(i, resolveRoleClipCode(roleIdx[i], mode === CHASE ? MOVE_FAST : MOVE));
    } else setClip(i, IDLE);
  }

  function updateClusters() {
    groupCount.fill(0);
    groupX.fill(0);
    groupZ.fill(0);
    headingX.fill(0);
    headingZ.fill(0);
    groupRadius.fill(0);
    groupBody.fill(0);
    groupFlags.fill(0);
    groupRoles.fill(0);
    for (let i = 0; i < state.count; i++) {
      if (!(flags[i] & ALIVE)) continue;
      const group = homeGroup[i];
      if (groupCount[group]++ === 0) groupZone[group] = zoneId[i];
      groupX[group] += x[i];
      groupZ[group] += z[i];
      headingX[group] += vx[i];
      headingZ[group] += vz[i];
      groupRoles[group * ROLE_COUNT + roleIdx[i]]++;
      groupFlags[group] |= flags[i] & (ALIVE | ACTIVE | AGGRO | IN_COVER);
      if (radii[i] > groupBody[group]) groupBody[group] = radii[i];
    }
    for (let group = 0; group < clusterLimit; group++) {
      if (!groupCount[group]) continue;
      groupX[group] /= groupCount[group];
      groupZ[group] /= groupCount[group];
    }
    for (let i = 0; i < state.count; i++) {
      if (!(flags[i] & ALIVE)) continue;
      const g = homeGroup[i], dx = x[i] - groupX[g], dz = z[i] - groupZ[g];
      const r = dx * dx + dz * dz;
      if (r > groupRadius[g]) groupRadius[g] = r;
    }
    let count = 0;
    for (let g = 0; g < clusterLimit; g++) {
      if (!groupCount[g]) continue;
      const j = count++, first = g * ROLE_COUNT;
      let role = 0;
      for (let r = 1; r < ROLE_COUNT; r++) if (groupRoles[first + r] > groupRoles[first + role]) role = r;
      clusters.id[j] = g;
      clusters.zoneId[j] = groupZone[g];
      clusters.centerX[j] = groupX[g];
      clusters.centerZ[j] = groupZ[g];
      clusters.radiusM[j] = Math.sqrt(groupRadius[g]) + groupBody[g];
      clusters.headingYaw[j] = Math.atan2(headingX[g], headingZ[g]);
      clusters.aliveCount[j] = groupCount[g];
      clusters.representedCount[j] = groupCount[g];
      clusters.dominantRoleIdx[j] = role;
      clusters.flags[j] = groupFlags[g];
    }
    clusters.clusterCount = count;
  }

  function stepFixed() {
    if (disposed) return;
    const started = performance.now();
    tick = state.tick + 1;
    simTime = tick * FIXED_DT;
    meleeCount = stepCtx.meleeCount = 0;
    stepCtx.tick = tick;
    stepCtx.simTimeSec = simTime;
    const hooks = combatHooks;
    hooks?.beforeStep?.(stepCtx);
    const externalRemainsManaged = hooks?.externalRemainsManaged === true;
    navigation.budget = 4;
    unreachableCount = 0;
    updateSoundPool();
    const refreshCrowd = (tick & 3) === 0 || hasDeadCrowdMember();
    if (refreshCrowd) rebuildCrowd();
    const dirty = seenNav !== navigation.version;
    seenNav = navigation.version;
    for (let i = 0; i < state.count; i++) {
      prevX[i] = x[i];
      prevY[i] = y[i];
      prevZ[i] = z[i];
      if (!isAlive(i)) {
        finishDeath(i, externalRemainsManaged);
        continue;
      }
      if (initializedId[i] !== id[i]) initializeSlot(i);
      else if (bodyScale[i] !== scale[i] || bodyRole[i] !== roleIdx[i]) updateBody(i);
      if (dirty) {
        planTick[i] = 0;
        planType[i] = detour[i] = 0;
      }
      if (refreshCrowd) avoid(i);
      sense(i);
      if (behavior[i] === CHASE || behavior[i] === INVESTIGATE_SOUND || behavior[i] === SEARCH) flags[i] |= AGGRO;
      else flags[i] &= ~AGGRO;
      advance(i);
    }
    state.tick = tick;
    state.simTimeSec = simTime;
    stepCtx.meleeCount = meleeCount;
    hooks?.afterStep?.(stepCtx);
    syncCombatCounts(externalRemainsManaged);
    updateClusters();
    lastStepMs = performance.now() - started;
  }

  function isAlive(i) {
    return (flags[i] & ALIVE) !== 0 && hp[i] > 0 && behavior[i] !== DEAD;
  }

  function hasDeadCrowdMember() {
    for (let i = 0; i < state.count; i++) if (crowdMembers[i] && !isAlive(i)) return true;
    return false;
  }

  function finishDeath(i, externalRemainsManaged) {
    if (behavior[i] !== DEAD) {
      if (flags[i] & (ALIVE | ACTIVE)) flags[i] |= DYING | ACTIVE;
      // 搜索态的计时属于行为机，转入死亡时须清除。
      const searchUntilTick = behavior[i] === SEARCH ? stateSinceTick[i] + SEARCH_TICKS : 0;
      const managedUntilTick = stateUntilTick[i] === searchUntilTick ? 0 : stateUntilTick[i];
      setBehavior(i, DEAD);
      stateUntilTick[i] = managedUntilTick;
      setClip(i, DEATH);
    }
    flags[i] &= ~(ALIVE | AGGRO);
    if (!externalRemainsManaged && stateUntilTick[i] === 0 && tick - stateSinceTick[i] >= DEATH_TICKS) {
      flags[i] &= ~(DYING | ACTIVE);
    }
    vx[i] = vz[i] = speed[i] = 0;
  }

  function syncCombatCounts(externalRemainsManaged) {
    let alive = 0, dying = 0;
    state.zoneAliveCounts.fill(0);
    if (!externalRemainsManaged) state.zoneDeadCounts.fill(0);
    for (let i = 0; i < state.count; i++) {
      if (isAlive(i)) {
        alive++;
        state.zoneAliveCounts[zoneId[i]]++;
      } else {
        if ((flags[i] & ALIVE) || behavior[i] !== DEAD) finishDeath(i, externalRemainsManaged);
        if ((flags[i] & (DYING | ACTIVE)) === (DYING | ACTIVE)) dying++;
        if (!externalRemainsManaged) state.zoneDeadCounts[zoneId[i]]++;
      }
    }
    state.aliveCount = alive;
    state.dyingCount = dying;
  }

  function step(dtSec, nowSec) {
    if (disposed) return frameStats;
    if (Number.isFinite(nowSec)) lastNow = nowSec;
    if (Number.isFinite(dtSec) && dtSec > 0) timeCarry += dtSec;
    const due = Math.floor((timeCarry + 1e-9) / FIXED_DT);
    const run = Math.min(4, due);
    timeCarry = Math.max(0, timeCarry - due * FIXED_DT);
    for (let i = 0; i < run; i++) stepFixed();
    syncFrameStats(run);
    return frameStats;
  }

  function alpha() { return clamp(timeCarry / FIXED_DT, 0, 1); }

  function syncFrameStats(stepsRun) {
    frameStats.stepsRun = stepsRun;
    frameStats.stepSeq = state.tick;
    frameStats.lastStepMs = lastStepMs;
    frameStats.alpha = alpha();
    frameStats.remainderSec = timeCarry;
  }

  function invalidateNavigation(region) {
    if (disposed) return;
    if (Number.isFinite(region?.x) && Number.isFinite(region?.z) && Number.isFinite(region?.radiusM)) {
      const r = Math.max(0, region.radiusM);
      navigation.invalidate({minX: region.x - r, minZ: region.z - r, maxX: region.x + r, maxZ: region.z + r});
    } else if (Number.isFinite(region?.minX) && Number.isFinite(region?.minZ) &&
        Number.isFinite(region?.maxX) && Number.isFinite(region?.maxZ)) {
      navigation.invalidate(region);
    } else navigation.invalidate(null);
  }

  function getMetrics(out = metricsScratch) {
    out.contractVersion = state.contractVersion;
    out.totalSlots = state.count;
    out.count = state.count;
    out.aliveCount = state.aliveCount;
    out.dyingCount = state.dyingCount;
    out.clusterCount = clusters.clusterCount;
    out.stepSeq = state.tick;
    out.tick = state.tick;
    out.simTimeSec = state.simTimeSec;
    out.defaultHp = state.defaultHp;
    out.lastStepMs = lastStepMs;
    out.alpha = alpha();
    out.remainderSec = timeCarry;
    out.navVersion = navigation.version;
    out.cacheBuilds = navigation.builds;
    out.unreachableCount = unreachableCount;
    out.maxObbOverhangM = obbs.maxOverhang;
    out.zoneInitialCounts?.set(state.zoneInitialCounts);
    out.zoneAliveCounts?.set(state.zoneAliveCounts);
    out.zoneDeadCounts?.set(state.zoneDeadCounts);
    return out;
  }

  function getStats() {
    return {
      totalSlots: state.count, aliveCount: state.aliveCount, dyingCount: state.dyingCount,
      clusterCount: clusters.clusterCount, stepSeq: state.tick, lastStepMs, navVersion: navigation.version,
      cacheBuilds: navigation.builds, unreachableCount, alpha: alpha(), remainderSec: timeCarry,
    };
  }
  function getState() { return state; }
  function getClusters() { return clusters; }

  const unsubscribe = environment.subscribeNavigationDirty?.(invalidateNavigation);
  function dispose() {
    if (disposed) return;
    disposed = true;
    navigation.clear();
    obbs.bins.length = 0;
    obbs.subBins.length = 0;
    obbs.projected.clear();
    obbs.hasObbs = false;
    targetCount = soundCount = 0;
    combatHooks = null;
    meleeCount = stepCtx.meleeCount = 0;
    targetLookup.fill(0);
    targetSlots.length = 0;
    soundKeys.fill(undefined);
    timeCarry = 0;
    syncFrameStats(0);
    unsubscribe?.();
  }

  head.fill(-1);
  for (let i = 0; i < state.count; i++) if (flags[i] & ALIVE) initializeSlot(i);
  if (state.count > 0) updateClusters();
  return {initPreset, spawnPreset: initPreset, reset: initPreset, setTargets: submitTargets, submitTargets, setCombatHooks,
    emitSound, pushSoundEvent: emitSound,
    stepFixed, step, invalidateNavigation, getState, getSoAState: getState, getClusters, getMetrics, getStats, dispose};
}
