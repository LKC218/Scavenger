import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {deflateSync} from 'node:zlib';

const vendor = new URL('../../public/assets/vendor/three/0.187.0/', import.meta.url);
registerHooks({resolve(specifier, context, next) {
  if (specifier === 'three') return next(new URL('build/three.module.js', vendor).href, context);
  if (specifier.startsWith('three/addons/')) return next(new URL(`examples/jsm/${specifier.slice(13)}`, vendor).href, context);
  return next(specifier, context);
}});

const THREE = await import('three');
const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js');
const KTX = await import('three/addons/libs/ktx-parse.module.js');
const {CACHE_NAMESPACE, crc32, parseZombieIndex, prepareClip, validateZombieArchive, writeClipSample} =
  await import('./归档与姿态契约.mjs');
const {ZombieArchiveLoader} = await import('./丧尸流式加载器.mjs');
const {ZombieInstancedRenderer} = await import('./丧尸实例化渲染器.mjs');

const IDS = [
  'Walker1', 'Walker2', 'Walker3', 'Walker4', 'Runner1', 'Runner2', 'Runner3', 'Fatty1', 'Fatty2',
  'Smoker1', 'Spitter1', 'Spitter2', 'CorpseThrowers1', 'ArmouredZombie1',
].map(id => `ZOM_${id}`);
const INDEX = 'zombies-index.scvi';
const ARCHIVES = ['zombies-core.scvzom', 'zombies-detail.scvzom'];
const asBuffer = bytes => Uint8Array.from(bytes).buffer;
const digest16 = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);
const align = (n, unit) => Math.ceil(n / unit) * unit;
const firstRole = IDS[0];

function modelGlb() {
  const geometry = [
    ['POSITION', 5126, 'VEC3', new Float32Array([-0.4, 0, 0, 0.4, 0, 0, 0, 1.6, 0]), [-0.4, 0, 0], [0.4, 1.6, 0]],
    ['NORMAL', 5126, 'VEC3', new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])],
    ['TANGENT', 5126, 'VEC4', new Float32Array([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1])],
    ['TEXCOORD_0', 5126, 'VEC2', new Float32Array([0, 0, 1, 0, 0.5, 1])],
    ['JOINTS_0', 5121, 'VEC4', new Uint8Array([0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3])],
    ['WEIGHTS_0', 5126, 'VEC4', new Float32Array([0.1, 0.2, 0.3, 0.4, 0.1, 0.2, 0.3, 0.4, 0.1, 0.2, 0.3, 0.4])],
  ];
  const attributes = {};
  const accessors = [];
  const bufferViews = [];
  const parts = [];
  let pos = 0;
  for (const [name, componentType, type, data, min, max] of geometry) {
    attributes[name] = accessors.length;
    accessors.push({bufferView: bufferViews.length, componentType, count: 3, type, min, max});
    bufferViews.push({buffer: 0, byteOffset: pos, byteLength: data.byteLength});
    parts.push(Buffer.from(data.buffer));
    pos += data.byteLength;
  }
  const json = Buffer.from(JSON.stringify({
    asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
    buffers: [{byteLength: pos}], bufferViews, accessors,
    materials: [{name: 'fixture', pbrMetallicRoughness: {metallicFactor: 1, roughnessFactor: 1}}],
    meshes: [{primitives: [{material: 0, attributes}]}],
  }));
  const padded = align(json.length, 4);
  const result = Buffer.alloc(12 + 8 + padded + 8 + pos);
  result.write('glTF');
  result.writeUInt32LE(2, 4);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(padded, 12);
  result.write('JSON', 16);
  result.fill(0x20, 20, 20 + padded);
  json.copy(result, 20);
  result.writeUInt32LE(pos, 20 + padded);
  result.write('BIN\0', 24 + padded);
  Buffer.concat(parts).copy(result, 28 + padded);
  return result;
}

function makeClips(extra) {
  const ids = ['idle', 'move', 'attack', 'death'];
  if (extra) ids.push('moveFast');
  let rowStart = 0;
  return ids.map((id, i) => {
    const duration = Math.fround(i === 3 ? 0.095 : 0.12);
    const subdiv = i % 4 + 1;
    const frameCount = 3 * subdiv + 1;
    const clip = {id, source: id, duration, loop: i < 2 || id === 'moveFast', hz: subdiv * 24, subdiv, rowStart, frameCount};
    rowStart += frameCount;
    return clip;
  });
}

function poseBytes(height, variant) {
  const data = Buffer.alloc(8 * height * 8);
  for (let row = 0; row < height; row++) {
    for (let joint = 0; joint < 4; joint++) {
      const offset = (row * 4 + joint) * 16;
      data.writeUInt16LE(THREE.DataUtils.toHalfFloat(1), offset + 6);
      data.writeUInt16LE(THREE.DataUtils.toHalfFloat((variant + row + joint) / 2048), offset + 8);
    }
  }
  return data;
}

function buildIndex(meta, records) {
  const tail = deflateSync(Buffer.from(JSON.stringify(meta)));
  const index = Buffer.alloc(24 + records.length * 24 + tail.length);
  index.write('SCVI');
  [1, meta.roles.length, records.length, tail.length, 1].forEach((n, i) => index.writeUInt32LE(n, 4 + i * 4));
  records.forEach((entry, i) => {
    [crc32(entry.key), entry.archiveId, entry.offset, entry.bytes.length, entry.flags, entry.roleIndex]
      .forEach((n, field) => index.writeUInt32LE(n, 24 + i * 24 + field * 4));
  });
  tail.copy(index, 24 + records.length * 24);
  return index;
}

function textureBytes(color, srgb) {
  const container = KTX.createDefaultContainer();
  container.vkFormat = srgb ? KTX.VK_FORMAT_R8G8B8A8_SRGB : KTX.VK_FORMAT_R8G8B8A8_UNORM;
  container.pixelWidth = 2;
  container.pixelHeight = 2;
  container.levelCount = 1;
  container.levels.push({levelData: new Uint8Array([...color, ...color, ...color, ...color]), uncompressedByteLength: 16});
  const dfd = container.dataFormatDescriptor[0];
  dfd.colorModel = KTX.KHR_DF_MODEL_RGBSDA;
  dfd.transferFunction = srgb ? KTX.KHR_DF_TRANSFER_SRGB : KTX.KHR_DF_TRANSFER_LINEAR;
  dfd.bytesPlane[0] = 4;
  dfd.samples = [0, 1, 2, 15].map((channelType, i) => ({
    channelType, bitOffset: i * 8, bitLength: 7, samplePosition: [0, 0, 0, 0], sampleLower: 0, sampleUpper: 255,
  }));
  return Buffer.from(KTX.write(container));
}

function buildFixture() {
  const records = [];
  const add = (key, kind, bytes, archiveId = 0, roleIndex = 0xffffffff, compressed = false) => {
    records.push({key, bytes: compressed ? deflateSync(bytes) : bytes, flags: kind | (compressed ? 0x80 : 0), archiveId, roleIndex});
    return key;
  };
  const mapKeys = [[64, 85, 29, 255], [128, 128, 255, 255], [232, 255, 0, 255], [28, 16, 9, 255]].map((color, i) => {
    const bytes = textureBytes(color, i === 0 || i === 3);
    return add(`tex/${digest16(bytes)}.ktx2`, 10, bytes);
  });
  const [baseColorTexture, normalTexture, metallicRoughnessTexture, emissiveTexture] = mapKeys;
  const materials = [{baseColorTexture, normalTexture, metallicRoughnessTexture, occlusionTexture: metallicRoughnessTexture, emissiveTexture}];
  const poses = new Map();
  const glb = modelGlb();
  const roles = IDS.map((id, i) => {
    const spitter = id.startsWith('ZOM_Spitter');
    const aliases = spitter ? {scream: 'attack'} : {};
    const clips = makeClips(spitter);
    const height = clips.at(-1).rowStart + clips.at(-1).frameCount;
    const shared = id.replace(/(Fatty|Spitter)2$/, (_, family) => `${family}1`);
    if (!poses.has(shared)) {
      const bytes = poseBytes(height, i);
      const key = add(`poses/${digest16(bytes)}.rgba16f`, 20, bytes, 0, 0xffffffff, true);
      poses.set(shared, {key, format: 'RGBA16F', encoding: 'dq-xyzw-lbs4', width: 8, height});
    }
    const lods = [1, 2].map(level => ({
      level, materials, key: add(`models/${id}/lod${level}.glb`, level, glb, level === 1 ? 1 : 0, i, level === 1 && i === 0),
    }));
    return {id, kind: 'skinned', renderable: true, boneCount: 4, lods, pose: poses.get(shared), clips, aliases};
  });
  roles.push({id: 'ZOM_Swarm1', kind: 'vfx-placeholder', renderable: false, boneCount: 0, lods: [], clips: [], sourceMeshes: 2, sourceTextures: 7});
  const files = new Map();
  const archives = ARCHIVES.map((file, id) => {
    const entries = records.filter(entry => entry.archiveId === id);
    let size = 16;
    for (const entry of entries) {
      entry.offset = align(size, 8);
      size = entry.offset + entry.bytes.length;
    }
    const data = Buffer.alloc(size);
    data.write('SCVZ');
    [1, id, entries.length].forEach((n, i) => data.writeUInt32LE(n, 4 + i * 4));
    for (const entry of entries) entry.bytes.copy(data, entry.offset);
    files.set(file, data);
    return {file, id, bytes: size};
  });
  const meta = {schema: 'zombies-v1', version: 1, cacheKey: CACHE_NAMESPACE, batchId: 'BA-26627577-001',
    entries: records.map(entry => entry.key), archives, roles};
  files.set(INDEX, buildIndex(meta, records));
  return {files, meta, records};
}

const fixture = buildFixture();
const coreKey = id => `models/${id}/lod2.glb`;
const detailKey = id => `models/${id}/lod1.glb`;

function createCache() {
  const data = new Map();
  return {async open(name) {
    assert.equal(name, CACHE_NAMESPACE);
    return {match: async key => data.get(key)?.clone(), put: async (key, response) => data.set(key, response.clone())};
  }};
}

function fakeServer({mode = 'range', beforeFetch, mutate} = {}) {
  const requests = [];
  let transferred = 0;
  const fetcher = async (url, options = {}) => {
    const file = url.split('/').at(-1);
    const body = fixture.files.get(file);
    const range = options.headers?.Range;
    requests.push({file, range});
    await beforeFetch?.(file, range, options);
    const etag = '"fixture-v1"';
    if (file === INDEX && options.headers?.['If-None-Match'] === etag) return new Response(null, {status: 304});
    assert.ok(body, `意外请求 ${url}`);
    let response;
    if (file === INDEX || mode === 'full') {
      response = {body, status: 200, headers: {ETag: etag}};
    } else {
      const [, first, last] = /^bytes=(\d+)-(\d+)$/.exec(range);
      response = {body: body.subarray(+first, +last + 1), status: 206,
        headers: {'Content-Range': `bytes ${first}-${last}/${body.length}`}};
    }
    response = mutate?.(response, file, range) ?? response;
    transferred += response.body.length;
    return new Response(response.body, {status: response.status, headers: response.headers});
  };
  return {fetcher, requests, get transferred() { return transferred; }};
}

function loaderFor(server, overrides = {}) {
  const renderer = {extensions: {has: () => false}};
  return new ZombieArchiveLoader(renderer, {fetcher: server.fetcher, ...overrides});
}

test('SCVI 和双 SCVZ 包头、完整键、CRC32、偏移与填充', async () => {
  assert.equal(crc32('123456789'), 0xcbf43926);
  const index = await parseZombieIndex(asBuffer(fixture.files.get(INDEX)));
  assert.equal(index.roles.length, 14);
  assert.equal(index.rolesById.get('ZOM_Swarm1').renderable, false);
  assert.equal(new Set(index.roles.map(role => role.pose.key)).size, 12);
  index.archives.forEach(archive => validateZombieArchive(asBuffer(fixture.files.get(archive.file)), archive));
  const badIndex = Buffer.from(fixture.files.get(INDEX));
  badIndex.writeUInt32LE(2, 4);
  await assert.rejects(parseZombieIndex(asBuffer(badIndex)), /version/);
  badIndex.writeUInt32LE(1, 4);
  badIndex[24] ^= 0xff;
  await assert.rejects(parseZombieIndex(asBuffer(badIndex)), /CRC32/);
  await assert.rejects(parseZombieIndex(asBuffer(buildIndex({...fixture.meta, schema: 'vehicles-v3'}, fixture.records))), /schema/);
  await assert.rejects(parseZombieIndex(asBuffer(buildIndex({...fixture.meta, version: 2}, fixture.records))), /version/);
  const rounded = structuredClone(fixture.meta);
  rounded.roles[0].clips[0].duration = Math.fround(0.125 + 2 ** -26);
  await parseZombieIndex(asBuffer(buildIndex(rounded, fixture.records)));
  const misaligned = fixture.records.map((entry, i) => i ? entry : {...entry, offset: entry.offset + 1});
  await assert.rejects(parseZombieIndex(asBuffer(buildIndex(fixture.meta, misaligned))), /对齐/);
  const detail = Buffer.from(fixture.files.get(ARCHIVES[1]));
  const first = index.archives[1].entries[0];
  assert.ok((first.offset + first.storedBytes) % 8);
  detail[first.offset + first.storedBytes] = 0xfe;
  assert.throws(() => validateZombieArchive(asBuffer(detail), index.archives[1]), /填充/);
  detail.writeUInt32LE(0, 8);
  assert.throws(() => validateZombieArchive(asBuffer(detail), index.archives[1]), /包号/);
});

test('206 合并临近范围、并发去重、按实际负载累计字节', async () => {
  const server = fakeServer();
  const loader = loaderFor(server);
  const poses = fixture.meta.roles.filter(role => role.renderable).slice(0, 2).map(role => role.pose.key);
  const first = loader.loadEntry(poses[0]);
  const duplicate = loader.loadEntry(poses[0]);
  assert.equal(first, duplicate);
  const [a, b, c] = await Promise.all([first, duplicate, loader.loadEntry(poses[1])]);
  assert.equal(a, b);
  assert.notDeepEqual(new Uint8Array(a), new Uint8Array(c));
  assert.equal(a.byteLength, fixture.meta.roles[0].pose.height * 8 * 8);
  const ranges = server.requests.filter(request => request.range);
  assert.equal(ranges.length, 2);
  assert.equal(ranges[0].range, 'bytes=0-15');
  const near = fixture.records.filter(entry => poses.includes(entry.key));
  assert.equal(ranges[1].range, `bytes=${near[0].offset}-${near[1].offset + near[1].bytes.length - 1}`);
  assert.equal(loader.bytesFetched, server.transferred);
  loader.dispose();
});

test('Range 回退整包，双包各下载一次，缓存会话读取零负载', async () => {
  const cacheStorage = createCache();
  const server = fakeServer({mode: 'full'});
  const loader = loaderFor(server, {cacheStorage});
  const keys = [coreKey(firstRole), coreKey(IDS[13]), detailKey(firstRole), detailKey(IDS[13])];
  await Promise.all(keys.map(key => loader.loadEntry(key)));
  assert.deepEqual(server.requests.map(r => r.file).sort(), [...ARCHIVES, INDEX].sort());
  assert.equal(loader.bytesFetched, [...fixture.files.values()].reduce((sum, file) => sum + file.length, 0));
  loader.dispose();

  const warmServer = fakeServer();
  const warm = loaderFor(warmServer, {cacheStorage});
  await Promise.all(keys.map(key => warm.loadEntry(key)));
  assert.deepEqual(warmServer.requests.map(r => r.file), [INDEX]);
  assert.equal(warm.bytesFetched, 0);
  warm.dispose();
});

test('206 拒绝错起点、错误总长和短响应，失败后可重试', async () => {
  for (const fault of ['start', 'total', 'length']) {
    let faulty = true;
    const server = fakeServer({mutate(response, _file, range) {
      if (!faulty || !range || range === 'bytes=0-15') return response;
      if (fault === 'start') response.headers['Content-Range'] = response.headers['Content-Range'].replace(/bytes \d+/, 'bytes 0');
      if (fault === 'total') response.headers['Content-Range'] = response.headers['Content-Range'].replace(/\/\d+$/, '/99999999');
      if (fault === 'length') response.body = response.body.subarray(1);
      return response;
    }});
    const loader = loaderFor(server);
    await assert.rejects(loader.loadEntry(coreKey(firstRole)), /Content-Range/);
    faulty = false;
    assert.deepEqual(Buffer.from(await loader.loadEntry(coreKey(firstRole))), modelGlb());
    assert.equal(loader.bytesFetched, server.transferred);
    loader.dispose();
  }
  const short = fakeServer({mode: 'full', mutate(response, file) {
    if (file === ARCHIVES[0]) response.body = response.body.subarray(0, -1);
    return response;
  }});
  const loader = loaderFor(short);
  await assert.rejects(loader.loadEntry(coreKey(firstRole)), /整包长度/);
  loader.dispose();
});

test('包头失败传播至等待缓存读取的条目，下一次请求重新验证包头', async () => {
  let faulty = true;
  let unblock;
  const blocked = new Promise(resolve => { unblock = resolve; });
  const cacheStorage = {open: async () => ({
    async match(key) { if (key.endsWith(coreKey(firstRole))) await blocked; }, async put() {},
  })};
  const server = fakeServer({mutate(response, _file, range) {
    if (faulty && range === 'bytes=0-15') {
      response.body = Buffer.from(response.body);
      response.body[0] = 0;
      setImmediate(unblock);
    }
    return response;
  }});
  const loader = loaderFor(server, {cacheStorage});
  await assert.rejects(loader.loadEntry(coreKey(firstRole)), /魔数/);
  assert.deepEqual(server.requests.map(req => req.range), [undefined, 'bytes=0-15']);
  faulty = false;
  assert.deepEqual(Buffer.from(await loader.loadEntry(coreKey(firstRole))), modelGlb());
  loader.dispose();
});

test('14 款核心常驻、12 张共享姿态、显式 KTX2 槽和色彩空间', async () => {
  const server = fakeServer();
  const loader = loaderFor(server);
  await loader.loadCore();
  const leases = await Promise.all(IDS.map(id => loader.acquire(id)));
  assert.ok(server.requests.every(request => request.file !== ARCHIVES[1]));
  assert.equal(loader.textures.size, 4);
  assert.equal(new Set(leases.map(lease => lease.asset.pose)).size, 12);
  assert.equal(leases[7].asset.pose, leases[8].asset.pose);
  assert.equal(leases[10].asset.pose, leases[11].asset.pose);
  const {pose, material, geometry} = leases[0].asset;
  assert.equal(pose.type, THREE.HalfFloatType);
  assert.equal(pose.internalFormat, 'RGBA16F');
  assert.equal(pose.magFilter, THREE.NearestFilter);
  assert.equal(pose.minFilter, THREE.NearestFilter);
  assert.equal(pose.flipY, false);
  assert.equal(pose.generateMipmaps, false);
  assert.equal(pose.image.data[3], 0x3c00);
  assert.deepEqual([...geometry.attributes.skinIndex.array.slice(0, 4)], [0, 1, 2, 3]);
  assert.equal(material.map.colorSpace, THREE.SRGBColorSpace);
  assert.deepEqual([...material.map.image.data.slice(0, 4)], [64, 85, 29, 255]);
  assert.equal(material.emissiveMap.colorSpace, THREE.SRGBColorSpace);
  assert.equal(material.normalMap.colorSpace, THREE.NoColorSpace);
  assert.equal(material.aoMap.colorSpace, THREE.NoColorSpace);
  assert.equal(material.aoMap, material.roughnessMap);
  assert.equal(material.aoMap, material.metalnessMap);
  assert.equal(material.map, leases[13].asset.material.map);
  await assert.rejects(loader.acquire('ZOM_Swarm1'), /不可渲染/);
  for (const lease of leases) lease.release();
  loader.dispose();
});

test('LOD1 租约防止误回收，释放后按 LRU 淘汰，跨 LOD 共用贴图与姿态', async () => {
  const server = fakeServer();
  const loader = loaderFor(server, {detailLimit: 1});
  const core = await loader.acquire(firstRole, 2);
  const [first, holder] = await Promise.all([loader.acquire(firstRole, 1), loader.acquire(firstRole, 1)]);
  assert.equal(first.asset, holder.asset);
  assert.equal(first.asset.pose, core.asset.pose);
  assert.equal(first.asset.material.map, core.asset.material.map);
  assert.deepEqual([...first.asset.geometry.attributes.skinIndex.array.slice(0, 4)], [0, 1, 2, 3]);
  let disposed = 0;
  first.asset.geometry.addEventListener('dispose', () => disposed++);
  const second = await loader.acquire(IDS[1], 1);
  first.release();
  first.release();
  assert.equal(disposed, 0);
  holder.release();
  assert.equal(disposed, 1);
  assert.notEqual((await loader.acquire(firstRole, 1).then(lease => { lease.release(); return lease.asset; })), first.asset);
  core.release();
  second.release();
  loader.dispose();
  assert.equal(disposed, 1);
});

test('24Hz Float32 端点、短尾区间、循环接缝及单次动作末帧', () => {
  const start = 100;
  for (const subdiv of [1, 2, 3, 4]) {
    const duration = Math.fround(0.095);
    const frameCount = 3 * subdiv + 1;
    const values = new Float32Array(5).fill(-1);
    const clip = prepareClip({duration, frameCount, subdiv, rowStart: start, loop: false});
    for (let i = 0; i < 3; i++) {
      writeClipSample(clip, Math.fround(i / 24), values, 1);
      assert.deepEqual([...values.slice(1, 4)], [start + i * subdiv, start + i * subdiv + 1, 0]);
    }
    writeClipSample(clip, (Math.fround(2 / 24) + duration) / 2, values, 1);
    assert.equal(values[1] + values[3], start + 2.5 * subdiv);
    writeClipSample(clip, duration + 8, values, 1);
    const final = start + frameCount - 1;
    assert.deepEqual([...values], [-1, final, final, 0, -1]);
    writeClipSample({...clip, loop: true}, duration * 2, values, 1);
    assert.deepEqual([...values.slice(1, 4)], [start, start + 1, 0]);
  }
  const shortByOneUlp = prepareClip({duration: Math.fround(1 + 2 ** -23), subdiv: 1, frameCount: 25, rowStart: start, loop: false});
  const result = new Float32Array(3);
  writeClipSample(shortByOneUlp, 1 + 2 ** -24, result);
  assert.deepEqual([...result], [start + 24, start + 24, 0]);
});

test('双四元数同号化、共同归一、正交化与四骨 LBS 数值精度', () => {
  const axis = new THREE.Vector3(0, 0, 1);
  const position = new THREE.Vector3(1.2, -0.3, 0.2);
  const normal = new THREE.Vector3(1, 0, 0);
  const angles = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  const weights = [0.1, 0.2, 0.3, 0.4];
  const result = new THREE.Vector3();
  const resultNormal = new THREE.Vector3();
  const expected = new THREE.Vector3();
  const expectedNormal = new THREE.Vector3();
  const half = value => THREE.DataUtils.fromHalfFloat(THREE.DataUtils.toHalfFloat(value));
  const encode = (angle, x, y, z, sign) => {
    const real = new THREE.Quaternion().setFromAxisAngle(axis, angle).toArray().map(v => half(v * sign));
    const dual = new THREE.Quaternion(x / 2, y / 2, z / 2, 0)
      .multiply(new THREE.Quaternion(...real)).toArray().map(half);
    return {real, dual};
  };
  angles.forEach((angle, i) => {
    const a = encode(angle, i, 0, 1, 1);
    const b = encode(angle + Math.PI / 3, i, 2, 1, -1);
    const dot = a.real.reduce((sum, value, n) => sum + value * b.real[n], 0);
    assert.ok(dot < 0);
    const q = a.real.map((value, n) => (value - b.real[n]) / 2);
    const d = a.dual.map((value, n) => (value - b.dual[n]) / 2);
    const invLen = 1 / Math.hypot(...q);
    const qr = q.map(value => value * invLen);
    const qd = d.map(value => value * invLen);
    const projection = qr.reduce((sum, value, n) => sum + value * qd[n], 0);
    const real = new THREE.Quaternion(...qr);
    const trans = new THREE.Quaternion(...qd.map((value, n) => value - projection * qr[n])).multiply(real.clone().conjugate());
    const offset = new THREE.Vector3(trans.x, trans.y, trans.z).multiplyScalar(2);
    result.addScaledVector(position.clone().applyQuaternion(real).add(offset), weights[i]);
    resultNormal.addScaledVector(normal.clone().applyQuaternion(real), weights[i]);
    const middle = angle + Math.PI / 6;
    const s = Math.sin(middle);
    const c = Math.cos(middle);
    const twist = Math.tan(Math.PI / 12);
    expected.addScaledVector(new THREE.Vector3(c * position.x - s * position.y + i + twist,
      s * position.x + c * position.y + 1, position.z + 1), weights[i]);
    expectedNormal.addScaledVector(new THREE.Vector3(c, s, 0), weights[i]);
  });
  assert.ok(result.distanceTo(expected) < 0.001, `${result.toArray()} != ${expected.toArray()}`);
  assert.ok(resultNormal.distanceTo(expectedNormal) < 0.0005);
});

test('500/1000 只均为 14 个实例批次，材质合成、错相、换档和空场', async () => {
  const loader = loaderFor(fakeServer());
  const scene = new THREE.Scene();
  const zombies = new ZombieInstancedRenderer(scene, loader);
  await zombies.initialize();
  for (const count of [500, 1000]) {
    zombies.setPopulation(count, {});
    zombies.setClip('move', 1);
    zombies.update(1.065);
    assert.deepEqual(zombies.snapshot(), {activeBatches: 14, lodCounts: {lod1: 0, lod2: count}});
    const visible = scene.children.filter(mesh => mesh.visible);
    assert.equal(visible.length, 14);
    assert.ok(visible.every(mesh => mesh.isInstancedMesh && !Array.isArray(mesh.material) && !mesh.castShadow && !mesh.receiveShadow));
  }
  const mesh = scene.getObjectByName(`${firstRole}:lod2`);
  const rows = mesh.geometry.getAttribute('aPoseRows').array;
  assert.notDeepEqual([...rows.slice(0, 3)], [...rows.slice(3, 6)]);
  const flash = mesh.geometry.getAttribute('aHitFlash');
  assert.equal(flash.array[0], 0);
  zombies.setHitFlash(firstRole, 0, 0.5);
  assert.equal(flash.array[0], 0.5);
  const {vertexShader, fragmentShader} = THREE.ShaderLib.standard;
  const shader = {vertexShader, fragmentShader, uniforms: {}};
  mesh.material.onBeforeCompile(shader);
  assert.match(mesh.material.customProgramCacheKey(), /stylized.*\/scv-zombie-dq-time-lbs4/);
  assert.match(shader.vertexShader, /texelFetch\(uZombiePose/);
  assert.equal((shader.vertexShader.match(/zombieAccumulate\(skinIndex\./g) || []).length, 4);
  assert.match(shader.vertexShader, /objectTangent = zombieSkinRotation \* objectTangent/);
  assert.match(shader.fragmentShader, /uShadowFloor/);
  assert.match(shader.fragmentShader, /vZombieHitFlash/);
  zombies.setClip('scream', 1);
  assert.equal(zombies.byId.get(firstRole).clip.id, 'idle');
  assert.equal(zombies.byId.get('ZOM_Spitter1').clip.id, 'attack');
  zombies.setPopulation(2, {[firstRole]: 1, ZOM_Swarm1: 100});
  await zombies.setRoleDetail(firstRole, true);
  assert.deepEqual(zombies.snapshot(), {activeBatches: 1, lodCounts: {lod1: 2, lod2: 0}});
  await zombies.setRoleDetail(firstRole, false);
  zombies.setPopulation(0, {});
  assert.deepEqual(zombies.snapshot(), {activeBatches: 0, lodCounts: {lod1: 0, lod2: 0}});
  assert.ok(scene.children.every(mesh => !mesh.visible));
  zombies.dispose();
  zombies.dispose();
  assert.equal(scene.children.length, 0);
  loader.dispose();
});

test('dispose 后拒绝在途请求，迟到模型与贴图回收，现用租约安全释放', async () => {
  let enter;
  let unblock;
  const entered = new Promise(resolve => { enter = resolve; });
  const blocked = new Promise(resolve => { unblock = resolve; });
  let releasedModel = 0;
  let releasedTextures = 0;
  const gltf = new GLTFLoader();
  const loader = loaderFor(fakeServer(), {
    parseModel: async bytes => {
      const parsed = await gltf.parseAsync(bytes, '');
      parsed.scene.children[0].geometry.addEventListener('dispose', () => releasedModel++);
      enter();
      await blocked;
      return parsed;
    },
    decodeTexture: async () => {
      await blocked;
      const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      tex.addEventListener('dispose', () => releasedTextures++);
      return tex;
    },
  });
  const acquisition = loader.acquire(firstRole);
  await entered;
  loader.dispose();
  loader.dispose();
  assert.throws(() => loader.loadEntry(coreKey(firstRole)), {name: 'AbortError'});
  unblock();
  await assert.rejects(acquisition, {name: 'AbortError'});
  assert.equal(releasedModel, 1);
  assert.equal(releasedTextures, 4);

  const held = loaderFor(fakeServer());
  const lease = await held.acquire(firstRole);
  let freed = 0;
  lease.asset.geometry.addEventListener('dispose', () => freed++);
  held.dispose();
  assert.equal(freed, 0);
  lease.release();
  lease.release();
  assert.equal(freed, 1);
});
