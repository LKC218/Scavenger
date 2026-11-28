import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {KTX2Loader} from 'three/addons/loaders/KTX2Loader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {
  ARCHIVE_HEADER_BYTES, CACHE_NAMESPACE, INDEX_FILE, MATERIAL_SLOTS,
  inflateZlib, parseZombieIndex, requireZeroPadding, validateZombieArchive,
} from './归档与姿态契约.mjs';

const RANGE_WINDOW_MS = 4;
const MAX_GAP_BYTES = 4096;
const MAX_RANGE_BYTES = 512 * 1024;
const IDENTITY = new THREE.Matrix4();

function createPoseTexture(bytes, pose) {
  const texels = new Uint16Array(pose.width * pose.height * 4);
  if (bytes.byteLength !== texels.byteLength) throw new Error(`姿态纹理字节数不符：${pose.key}`);
  const data = new DataView(bytes);
  for (let i = 0; i < texels.length; i++) texels[i] = data.getUint16(i * 2, true);
  const texture = new THREE.DataTexture(texels, pose.width, pose.height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.internalFormat = 'RGBA16F';
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

function disposeGltf(gltf) {
  const geometries = new Set();
  const materials = new Set();
  for (const scene of gltf.scenes) {
    scene.traverse(node => {
      if (!node.isMesh) return;
      geometries.add(node.geometry);
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
    });
  }
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}

function validateGltf(parser) {
  const {images, textures, skins, nodes, buffers} = parser.json;
  if (images?.length || textures?.length || skins?.length || nodes?.some(node => node.skin !== undefined) ||
      buffers?.some(buffer => buffer.uri !== undefined)) {
    throw new Error('丧尸 GLB 必须使用内嵌几何、索引外置贴图和自定义蒙皮');
  }
}

function getZombieMesh(gltf, lod, boneCount) {
  let mesh;
  gltf.scene.traverse(node => {
    if (!node.isMesh) return;
    if (mesh || Array.isArray(node.material)) throw new Error(`丧尸 LOD 应为单网格单材质：${lod.key}`);
    mesh = node;
  });
  const joints = mesh?.geometry.getAttribute('skinIndex');
  const weights = mesh?.geometry.getAttribute('skinWeight');
  const vertices = mesh?.geometry.getAttribute('position')?.count;
  if (!mesh?.material?.isMeshStandardMaterial || !mesh.geometry.getAttribute('normal') ||
      joints?.itemSize !== 4 || joints.normalized || weights?.itemSize !== 4 ||
      joints.count !== vertices || weights.count !== vertices) {
    throw new Error(`丧尸 LOD 缺少 PBR 材质、法线或四骨属性：${lod.key}`);
  }
  for (let vertex = 0; vertex < vertices; vertex++) {
    let sum = 0;
    for (let slot = 0; slot < 4; slot++) {
      const joint = joints.getComponent(vertex, slot);
      const weight = weights.getComponent(vertex, slot);
      if (!Number.isInteger(joint) || joint < 0 || joint >= boneCount || !Number.isFinite(weight) || weight < 0) {
        throw new Error(`丧尸 LOD 骨索引或权重无效：${lod.key}`);
      }
      sum += weight;
    }
    if (Math.abs(sum - 1) > 0.008) throw new Error(`丧尸 LOD 四骨权重和无效：${lod.key}`);
  }
  gltf.scene.updateMatrixWorld(true);
  // 量化 GLB 的节点矩阵在蒙皮前还原至契约定义的米制坐标。
  if (!mesh.matrixWorld.equals(IDENTITY)) {
    for (const name of ['position', 'normal', 'tangent']) {
      const source = mesh.geometry.getAttribute(name);
      if (!source) continue;
      const values = new Float32Array(source.count * source.itemSize);
      for (let i = 0; i < source.count; i++) {
        for (let axis = 0; axis < source.itemSize; axis++) values[i * source.itemSize + axis] = source.getComponent(i, axis);
      }
      mesh.geometry.setAttribute(name, new THREE.BufferAttribute(values, source.itemSize));
    }
    mesh.geometry.applyMatrix4(mesh.matrixWorld);
  }
  return mesh;
}

export class ZombieArchiveLoader {
  constructor(renderer, {
    baseUrl = '/zombies-v1', fetcher = globalThis.fetch.bind(globalThis), cacheStorage = globalThis.caches,
    detailLimit = 4, basisPath = '/vendor/examples/jsm/libs/basis/',
    decodeTexture, parseModel,
  } = {}) {
    if (!Number.isInteger(detailLimit) || detailLimit < 0) throw new RangeError('LOD1 缓存上限无效');
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetcher = fetcher;
    this.detailLimit = detailLimit;
    this.cache = Promise.resolve().then(() => cacheStorage?.open(CACHE_NAMESPACE)).catch(() => null);
    if (decodeTexture) {
      this.decodeTexture = decodeTexture;
    } else {
      this.ktx2 = new KTX2Loader().setTranscoderPath(basisPath).setWorkerLimit(2).detectSupport(renderer);
      this.decodeTexture = bytes => new Promise((resolve, reject) => this.ktx2.parse(bytes, resolve, reject));
    }
    if (parseModel) {
      this.parseModel = parseModel;
    } else {
      const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      gltf.register(parser => ({name: 'SCV_zombie_layout', beforeRoot: () => validateGltf(parser)}));
      this.parseModel = bytes => gltf.parseAsync(bytes, '');
    }
    this.abort = new AbortController();
    this.rawPending = new Map();
    this.archiveStates = new Map();
    this.lods = new Map();
    this.poses = new Map();
    this.textures = new Map();
    this.pending = new Set();
    this.bytesFetched = 0;
    this.leases = 0;
    this.disposed = false;
  }

  assertOpen() {
    this.abort.signal.throwIfAborted();
  }

  track(promise) {
    this.pending.add(promise);
    const settle = () => {
      this.pending.delete(promise);
      this.finishDispose();
    };
    promise.then(settle, settle);
    return promise;
  }

  once(map, key, create) {
    if (!map.has(key)) {
      const promise = this.track(Promise.resolve().then(create));
      map.set(key, promise);
      promise.catch(() => map.delete(key));
    }
    return map.get(key);
  }

  cacheUrl(key) {
    return `${this.baseUrl}/__cache/${key}`;
  }

  async readCache(key) {
    try {
      return await (await this.cache)?.match(this.cacheUrl(key));
    } catch {
      return undefined;
    }
  }

  async writeCache(key, bytes, headers) {
    try {
      if (!this.disposed) await (await this.cache)?.put(this.cacheUrl(key), new Response(bytes, {headers}));
    } catch {
      // Cache Storage 不可用时继续从归档读取。
    }
  }

  async readResponse(response) {
    const bytes = await response.arrayBuffer();
    this.bytesFetched += bytes.byteLength;
    this.assertOpen();
    return bytes;
  }

  loadIndex() {
    this.assertOpen();
    if (!this.indexPromise) {
      this.indexPromise = this.track(this.fetchIndex());
      this.indexPromise.catch(() => { this.indexPromise = null; });
    }
    return this.indexPromise;
  }

  async fetchIndex() {
    const cached = await this.readCache(INDEX_FILE);
    const etag = cached?.headers.get('ETag');
    const modified = cached?.headers.get('Last-Modified');
    const headers = etag ? {'If-None-Match': etag} : modified ? {'If-Modified-Since': modified} : undefined;
    this.assertOpen();
    const url = `${this.baseUrl}/${INDEX_FILE}`;
    let response = await this.fetcher(url, {headers, cache: 'no-store', signal: this.abort.signal});
    let bytes;
    let index;
    if (response.status === 304 && headers) {
      try {
        bytes = await cached.arrayBuffer();
        index = await parseZombieIndex(bytes);
      } catch {
        this.assertOpen();
        response = await this.fetcher(url, {cache: 'no-store', signal: this.abort.signal});
      }
    }
    if (!index) {
      if (response.status !== 200) throw new Error(`SCVI 索引加载失败：HTTP ${response.status}`);
      bytes = await this.readResponse(response);
      index = await parseZombieIndex(bytes);
      const validators = new Headers();
      for (const name of ['ETag', 'Last-Modified']) {
        const value = response.headers.get(name);
        if (value) validators.set(name, value);
      }
      await this.writeCache(INDEX_FILE, bytes, validators);
    }
    // 索引摘要隔离同一路径下的不同编译结果及本地、仓内来源。
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    this.assertOpen();
    this.fingerprint = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    return index;
  }

  async fetchRange(state, start, end) {
    this.assertOpen();
    if (state.full) return state.full.slice(start, end);
    const {archive} = state;
    const response = await this.fetcher(`${this.baseUrl}/${archive.file}`, {
      headers: {Range: `bytes=${start}-${end - 1}`}, cache: 'no-store', signal: this.abort.signal,
    });
    if (response.status !== 200 && response.status !== 206) {
      throw new Error(`SCVZ 请求失败：${archive.file} / HTTP ${response.status}`);
    }
    const bytes = await this.readResponse(response);
    if (response.status === 200) {
      if (bytes.byteLength !== archive.bytes) throw new Error(`SCVZ 整包长度不符：${archive.file}`);
      validateZombieArchive(bytes, archive);
      state.full = bytes;
      return bytes.slice(start, end);
    }
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(response.headers.get('Content-Range') ?? '');
    if (!range || +range[1] !== start || +range[2] !== end - 1 || +range[3] !== archive.bytes ||
        bytes.byteLength !== end - start) {
      throw new Error(`SCVZ Content-Range 或响应长度不符：${archive.file}`);
    }
    return bytes;
  }

  getArchive(archive) {
    let state = this.archiveStates.get(archive.id);
    if (!state) {
      state = {archive, full: null, queue: [], timer: null, chain: Promise.resolve()};
      this.archiveStates.set(archive.id, state);
    }
    if (!state.header) {
      state.header = this.track((async () => {
        const key = `${this.fingerprint}/${archive.file}/header`;
        const cached = await this.readCache(key);
        this.assertOpen();
        if (cached) {
          try {
            const bytes = await cached.arrayBuffer();
            if (bytes.byteLength === ARCHIVE_HEADER_BYTES) {
              validateZombieArchive(bytes, archive);
              this.assertOpen();
              return;
            }
          } catch {
            this.assertOpen();
          }
        }
        const bytes = await this.fetchRange(state, 0, ARCHIVE_HEADER_BYTES);
        validateZombieArchive(bytes, archive);
        await this.writeCache(key, bytes);
      })());
      state.header.catch(() => { state.header = null; });
    }
    return state;
  }

  queueRange(state, entry) {
    this.assertOpen();
    return new Promise((resolve, reject) => {
      state.queue.push({entry, resolve, reject});
      if (state.timer !== null) return;
      state.timer = setTimeout(() => {
        const items = state.queue.splice(0);
        state.timer = null;
        state.chain = state.chain.then(() => this.flushRanges(state, items));
      }, RANGE_WINDOW_MS);
    });
  }

  async flushRanges(state, items) {
    items.sort((a, b) => a.entry.offset - b.entry.offset);
    let first = 0;
    while (first < items.length) {
      const start = items[first].entry.offset;
      let end = start + items[first].entry.storedBytes;
      let next = first + 1;
      while (next < items.length) {
        const entry = items[next].entry;
        const candidateEnd = entry.offset + entry.storedBytes;
        if (entry.offset - end > MAX_GAP_BYTES || candidateEnd - start > MAX_RANGE_BYTES) break;
        end = candidateEnd;
        next++;
      }
      try {
        const buffer = await this.fetchRange(state, start, end);
        const bytes = new Uint8Array(buffer);
        for (let i = first; i + 1 < next; i++) {
          const entry = items[i].entry;
          const entryEnd = entry.offset + entry.storedBytes;
          const paddingEnd = Math.ceil(entryEnd / 8) * 8;
          requireZeroPadding(bytes, entryEnd - start, paddingEnd - start, state.archive.file);
        }
        for (let i = first; i < next; i++) {
          const {entry, resolve} = items[i];
          resolve(buffer.slice(entry.offset - start, entry.offset - start + entry.storedBytes));
        }
      } catch (error) {
        for (let i = first; i < next; i++) items[i].reject(error);
      }
      first = next;
    }
  }

  loadEntry(key) {
    this.assertOpen();
    if (this.rawPending.has(key)) return this.rawPending.get(key);
    const promise = this.track(this.readEntry(key));
    this.rawPending.set(key, promise);
    const clear = () => this.rawPending.delete(key);
    promise.then(clear, clear);
    return promise;
  }

  async readEntry(key) {
    const index = await this.loadIndex();
    this.assertOpen();
    const entry = index.entries.get(key);
    if (!entry) throw new Error(`SCVI 缺少条目：${key}`);
    const state = this.getArchive(index.archives[entry.archiveId]);
    const header = state.header;
    const cacheKey = `${this.fingerprint}/${key}`;
    const cached = await this.readCache(cacheKey);
    await header;
    this.assertOpen();
    const decode = bytes => entry.compressed ? inflateZlib(bytes) : bytes;
    if (cached) {
      try {
        const bytes = await cached.arrayBuffer();
        if (bytes.byteLength === entry.storedBytes) {
          const result = await decode(bytes);
          this.assertOpen();
          return result;
        }
      } catch {
        this.assertOpen();
      }
    }
    const bytes = state.full
      ? state.full.slice(entry.offset, entry.offset + entry.storedBytes)
      : await this.queueRange(state, entry);
    const result = await decode(bytes);
    this.assertOpen();
    await this.writeCache(cacheKey, bytes);
    this.assertOpen();
    return result;
  }

  loadPose(pose) {
    return this.once(this.poses, pose.key, async () => {
      const bytes = await this.loadEntry(pose.key);
      this.assertOpen();
      return createPoseTexture(bytes, pose);
    });
  }

  loadTexture(key, colorSpace) {
    // 内容相同、颜色语义一致才共享同一份 GPU 纹理。
    return this.once(this.textures, `${colorSpace}:${key}`, async () => {
      const bytes = await this.loadEntry(key);
      this.assertOpen();
      const texture = await this.decodeTexture(bytes.slice(0));
      texture.colorSpace = colorSpace;
      texture.flipY = false;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.needsUpdate = true;
      return texture;
    });
  }

  async loadModel(role, level) {
    const lod = role.lods.find(row => row.level === level);
    const posePromise = this.loadPose(role.pose);
    const slotsPromise = Promise.all(lod.materials.map(slots => Promise.all(Object.entries(slots).map(async ([slot, key]) => {
      const colorSpace = slot === 'baseColorTexture' || slot === 'emissiveTexture' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return [slot, await this.loadTexture(key, colorSpace)];
    }))));
    // 三路初次读取同时入队，临近范围可合并。解析后再等待贴图和姿态，方便确定几何资源归属。
    const modelPromise = this.loadEntry(lod.key).then(bytes => {
      this.assertOpen();
      return this.parseModel(bytes);
    });
    const [model, pose, materials] = await Promise.allSettled([modelPromise, posePromise, slotsPromise]);
    if (model.status === 'rejected') throw model.reason;
    const gltf = model.value;
    try {
      this.assertOpen();
      if (pose.status === 'rejected') throw pose.reason;
      if (materials.status === 'rejected') throw materials.reason;
      const mesh = getZombieMesh(gltf, lod, role.boneCount);
      const material = mesh.material;
      const materialIndex = gltf.parser.associations.get(material)?.materials;
      const slots = materials.value[materialIndex];
      if (!slots) throw new Error(`GLB 材质下标未在索引登记：${lod.key}`);
      for (const [slot, texture] of slots) {
        for (const property of MATERIAL_SLOTS[slot]) material[property] = texture;
        if (slot === 'emissiveTexture' && material.emissive && material.emissive.r === 0 && material.emissive.g === 0 && material.emissive.b === 0) {
          material.emissive.setHex(0xffffff);
        }
      }
      material.needsUpdate = true;
      const geometry = mesh.geometry;
      return {role, level, geometry, material, pose: pose.value, dispose() {
        geometry.dispose();
        material.dispose();
      }};
    } catch (error) {
      disposeGltf(gltf);
      throw error;
    }
  }

  getLodRecord(role, level) {
    this.assertOpen();
    const key = `${role.id}:${level}`;
    let record = this.lods.get(key);
    if (record) this.lods.delete(key); // Map 顺序记录最近访问。
    else {
      record = {level, uses: 0, asset: null};
      record.promise = this.track(this.loadModel(role, level).then(asset => {
        record.asset = asset;
        return asset;
      }));
      record.promise.catch(() => this.lods.delete(key));
    }
    this.lods.set(key, record);
    return record;
  }

  async loadCore() {
    const index = await this.loadIndex();
    await Promise.all(index.roles.map(role => this.getLodRecord(role, 2).promise));
    this.assertOpen();
    return index;
  }

  async acquire(roleId, level = 2) {
    const index = await this.loadIndex();
    this.assertOpen();
    const role = index.rolesById.get(roleId);
    if (!role?.renderable || (level !== 1 && level !== 2)) throw new RangeError(`不可渲染的角色或 LOD：${roleId} / ${level}`);
    const record = this.getLodRecord(role, level);
    record.uses++;
    this.leases++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      record.uses--;
      this.leases--;
      this.evictDetail();
      this.finishDispose();
    };
    try {
      const asset = await record.promise;
      this.assertOpen();
      this.evictDetail();
      return {asset, release};
    } catch (error) {
      release();
      throw error;
    }
  }

  evictDetail() {
    if (this.disposed) return;
    let resolved = 0;
    for (const record of this.lods.values()) if (record.level === 1 && record.asset) resolved++;
    if (resolved <= this.detailLimit) return;
    for (const [key, record] of this.lods) {
      if (record.level !== 1 || !record.asset || record.uses) continue;
      record.asset.dispose();
      this.lods.delete(key);
      if (--resolved <= this.detailLimit) break;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    for (const state of this.archiveStates.values()) {
      clearTimeout(state.timer);
      for (const {reject} of state.queue.splice(0)) reject(this.abort.signal.reason);
      state.full = null;
    }
    this.finishDispose();
  }

  finishDispose() {
    if (!this.disposed || this.pending.size || this.leases || this.finished) return;
    this.finished = true;
    for (const record of this.lods.values()) record.asset?.dispose();
    for (const pool of [this.poses, this.textures]) {
      for (const promise of pool.values()) promise.then(texture => texture.dispose(), () => {});
      pool.clear();
    }
    this.lods.clear();
    this.archiveStates.clear();
    this.indexPromise = null;
    this.ktx2?.dispose();
  }
}
