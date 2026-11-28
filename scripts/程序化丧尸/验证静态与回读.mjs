/** 离线解码 zombies-v1 全量载荷。可额外回读现有服务的 HTTP 206 字节范围。 */
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {readFile, readdir} from 'node:fs/promises';
import {isAbsolute, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {crc32, inflateSync, zstdDecompressSync} from 'node:zlib';

const ROOT = resolve(import.meta.dirname, '../..');
const RELEASE = 'SCAV-29-zombies-v1-1553a05b';
const RELEASE_PATH = `local-data/程序化丧尸/${RELEASE}`;
const ARCHIVES = ['zombies-core.scvzom', 'zombies-detail.scvzom'];
const INDEX = 'zombies-index.scvi';
const MANIFEST = '归档清单.json';
const GOLDEN_SHA = '887e77461322f8a32aec62295787d3cea9d3ad3dff6e1f62745d25f024e6a76d';
const SHARED = 0xffffffff;
const SUPPORTED_SLOTS = {
  baseColorTexture: 'color', normalTexture: 'normal', metallicRoughnessTexture: 'orm',
  occlusionTexture: 'orm', emissiveTexture: 'color',
};
const sha = data => createHash('sha256').update(data).digest('hex');
const align8 = value => Math.ceil(value / 8) * 8;
const sameKeys = (object, keys) => assert.deepEqual(Object.keys(object).sort(), [...keys].sort());

function checkPaths(value) {
  if (typeof value === 'string') {
    assert(!/(?:^|[\s"'=(])(?:[a-z]:[\\/]|\\\\|\/)|\bfile:/iu.test(value), '产物含绝对路径');
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      checkPaths(key);
      checkPaths(child);
    }
  }
}

function inflateExact(bytes, limit) {
  const {buffer, engine} = inflateSync(bytes, {info: true, maxOutputLength: limit});
  assert.equal(engine.bytesWritten, bytes.length, 'zlib 流尾存在未消费的字节');
  return buffer;
}

function readIndex(bytes) {
  assert(bytes.length >= 24 && bytes.length <= 16 * 1024 && bytes.toString('ascii', 0, 4) === 'SCVI', 'SCVI 头或大小不符');
  const [version, roles, count, metaBytes, flags] = Array.from({length: 5}, (_, i) => bytes.readUInt32LE(4 + i * 4));
  assert(version === 1 && roles === 15 && flags === 1 && count === 75, 'SCVI 版本、角色或条目数不符');
  const tail = 24 + count * 24;
  assert(metaBytes > 0 && tail + metaBytes === bytes.length, 'SCVI 尾段长度不符');
  const meta = JSON.parse(inflateExact(bytes.subarray(tail), 256 * 1024).toString('utf8'));
  sameKeys(meta, ['schema', 'version', 'cacheKey', 'batchId', 'archives', 'entries', 'roles']);
  checkPaths(meta);
  assert(meta.schema === 'zombies-v1' && meta.version === 1 && meta.cacheKey === 'scv-zom-archive-v1' &&
    meta.batchId === 'BA-26627577-001' && meta.entries.length === count && meta.roles.length === roles &&
    meta.archives.length === ARCHIVES.length, 'SCVI 元数据与冻结契约不符');

  const checksums = new Set();
  const entries = new Map();
  for (const [i, key] of meta.entries.entries()) {
    const pos = 24 + i * 24;
    const [crc, archiveId, offset, storedBytes, kindFlags, roleIndex] =
      Array.from({length: 6}, (_, field) => bytes.readUInt32LE(pos + field * 4));
    const kind = kindFlags & 0x7f;
    const compressed = Boolean(kindFlags & 0x80);
    const model = kind === 1 || kind === 2;
    assert((kindFlags & ~0xff) === 0 && archiveId === (kind === 1 ? 1 : 0) && storedBytes > 0 &&
      offset >= 16 && offset % 8 === 0 && !checksums.has(crc) && !entries.has(key) && crc32(key) === crc && (
        model ? roleIndex < 14 && key === `models/${meta.roles[roleIndex].id}/lod${kind}.glb`
          : kind === 10 ? !compressed && /^tex\/[0-9a-f]{16}\.ktx2$/.test(key) && (roleIndex < 14 || roleIndex === SHARED)
            : kind === 20 && /^poses\/[0-9a-f]{16}\.rgba16f$/.test(key) && roleIndex === SHARED
      ), `SCVI 无效条目：${key}`);
    checksums.add(crc);
    entries.set(key, {archiveId, offset, storedBytes, kind, compressed, roleIndex});
  }
  return {meta, entries};
}

function readArchive(bytes, archiveId, archive, entries, manifest, payloads) {
  assert(archive.id === archiveId && archive.file === ARCHIVES[archiveId] && archive.bytes === bytes.length,
    'SCVZ 文件名或长度不符');
  const rows = [...entries].filter(([, entry]) => entry.archiveId === archiveId);
  assert(bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'SCVZ' && bytes.readUInt32LE(4) === 1 &&
    bytes.readUInt32LE(8) === archiveId && bytes.readUInt32LE(12) === rows.length, 'SCVZ 头与 SCVI 不符');
  let end = 16;
  for (const [key, entry] of rows) {
    const {offset, storedBytes, compressed} = entry;
    assert(offset === align8(end) && offset + storedBytes <= bytes.length &&
      bytes.subarray(end, offset).every(byte => byte === 0), `SCVZ 填充或切片范围无效：${key}`);
    end = offset + storedBytes;
    const stored = bytes.subarray(offset, end);
    const proof = manifest.entries[key];
    assert(proof && Number.isInteger(proof.rawBytes) && proof.rawBytes > 0 && proof.rawBytes <= 8 * 1024 * 1024 &&
      proof.storedBytes === storedBytes && proof.compressed === compressed && sha(stored) === proof.storedSHA256,
    `存储载荷不符：${key}`);
    const raw = compressed ? inflateExact(stored, proof.rawBytes) : stored;
    assert(raw.length === proof.rawBytes && sha(raw) === proof.rawSHA256 && (!compressed || stored.length < raw.length),
      `原始载荷摘要或长度不符：${key}`);
    if (entry.kind === 10 || entry.kind === 20) {
      assert.equal(key.split('/')[1].split('.')[0], proof.rawSHA256.slice(0, 16), `内容键不符：${key}`);
    }
    payloads.set(key, raw);
  }
  assert.equal(end, bytes.length, 'SCVZ 存在未索引的尾部数据');
}

function checkRoles(meta, entries, payloads) {
  let clips = 0;
  const poseKeys = new Set();
  const textureRefs = new Map();
  for (const [i, role] of meta.roles.slice(0, -1).entries()) {
    const {pose, lods, boneCount} = role;
    assert(role.kind === 'skinned' && role.renderable === true && Number.isInteger(boneCount) &&
      boneCount > 0 && boneCount <= 64 && lods.length === 2, `无效蒙皮角色：${role.id}`);
    const poseBytes = payloads.get(pose.key);
    assert(entries.get(pose.key)?.kind === 20 && Number.isInteger(pose.height) && pose.height > 0 &&
      pose.width === boneCount * 2 && poseBytes.length === pose.width * pose.height * 8,
    `姿态纹理尺寸不符：${role.id}`);
    poseKeys.add(pose.key);
    if (role.id === 'ZOM_Walker1') {
      assert(pose.width === 78 && pose.height === 567 && poseBytes.length === 353808 && sha(poseBytes) === GOLDEN_SHA,
        'Walker1 黄金姿态字节不符');
    }
    clips += role.clips.length;
    for (const lod of lods) {
      assert(lod.materials.length === 1 && lod.materials[0].baseColorTexture &&
        lod.materials[0].metallicRoughnessTexture === lod.materials[0].occlusionTexture,
      `材质或共享 ORM 槽不符：${lod.key}`);
      for (const [slot, key] of Object.entries(lod.materials[0])) {
        const usage = SUPPORTED_SLOTS[slot];
        assert(usage && entries.get(key)?.kind === 10, `外置贴图槽不符：${lod.key}/${slot}`);
        if (!textureRefs.has(key)) textureRefs.set(key, {usage, owners: new Set()});
        const ref = textureRefs.get(key);
        assert.equal(ref.usage, usage, `贴图色彩语义冲突：${key}`);
        ref.owners.add(i);
      }
    }
  }
  assert(clips === 58 && poseKeys.size === 12 && textureRefs.size === 35, '动作、姿态或外置贴图数量不符');
  for (const [key, {owners}] of textureRefs) {
    const roleIndex = owners.size === 1 ? owners.values().next().value : SHARED;
    assert.equal(entries.get(key).roleIndex, roleIndex, `KTX2 角色所有权不符：${key}`);
  }
  return {poseKeys, textureRefs};
}

function checkTexture(raw, key, {usage}, ktx) {
  const image = ktx.read(raw);
  const srgb = usage === 'color';
  const scheme = srgb ? ktx.KHR_SUPERCOMPRESSION_BASISLZ : ktx.KHR_SUPERCOMPRESSION_ZSTD;
  const dfd = image.dataFormatDescriptor[0];
  assert(image.vkFormat === ktx.VK_FORMAT_UNDEFINED && image.typeSize === 1 && image.pixelWidth === 256 &&
    image.pixelHeight === 256 && image.pixelDepth === 0 && image.layerCount === 0 && image.faceCount === 1 &&
    image.levelCount === 9 && image.levels.length === 9 && image.supercompressionScheme === scheme &&
    dfd.colorModel === (srgb ? ktx.KHR_DF_MODEL_ETC1S : ktx.KHR_DF_MODEL_UASTC) &&
    dfd.transferFunction === (srgb ? ktx.KHR_DF_TRANSFER_SRGB : ktx.KHR_DF_TRANSFER_LINEAR),
  `KTX2 尺寸、颜色描述、mip 或超压缩模式无效：${key}`);
  checkPaths(Object.fromEntries(Object.entries(image.keyValue).map(([name, value]) =>
    [name, typeof value === 'string' ? value : Buffer.from(value).toString('utf8')])));
  const global = image.globalData;
  assert(srgb ? global?.imageDescs.length === 9 && global.endpointsData.length && global.selectorsData.length &&
    global.tablesData.length : global === null, `KTX2 全局字典无效：${key}`);

  // mip 数据从最小档到最大档依次存储，核对实际切片及每档有效载荷。
  const kvmEnd = raw.readUInt32LE(56) + raw.readUInt32LE(60);
  const dfdEnd = raw.readUInt32LE(48) + raw.readUInt32LE(52);
  const globalEnd = Number(raw.readBigUInt64LE(64) + raw.readBigUInt64LE(72));
  let end = Math.max(80 + 24 * 9, kvmEnd, dfdEnd, globalEnd);
  for (let i = 8; i >= 0; i--) {
    const offset = Number(raw.readBigUInt64LE(80 + i * 24));
    const length = Number(raw.readBigUInt64LE(88 + i * 24));
    const level = image.levels[i];
    assert(offset >= end && length > 0 && offset + length <= raw.length && level.levelData.length === length,
      `KTX2 mip 切片无效：${key}/${i}`);
    end = offset + length;
    if (srgb) {
      const desc = global.imageDescs[i];
      assert(level.uncompressedByteLength === 0 && desc.rgbSliceByteLength > 0 &&
        desc.rgbSliceByteOffset + desc.rgbSliceByteLength <= length &&
        desc.alphaSliceByteOffset + desc.alphaSliceByteLength <= length, `ETC1S mip 像素载荷无效：${key}/${i}`);
    } else {
      const blocks = Math.ceil((256 >> i) / 4) ** 2;
      assert(level.uncompressedByteLength === blocks * 16 &&
        zstdDecompressSync(level.levelData, {maxOutputLength: blocks * 16}).length === blocks * 16,
      `UASTC mip 无法解开完整块：${key}/${i}`);
    }
  }
  assert.equal(end, raw.length, `KTX2 存在额外尾部数据：${key}`);
}

function checkGlbJson(raw, key) {
  assert(raw.length >= 28 && raw.toString('ascii', 0, 4) === 'glTF' && raw.readUInt32LE(4) === 2 &&
    raw.readUInt32LE(8) === raw.length && raw.toString('ascii', 16, 20) === 'JSON', `GLB 文件头无效：${key}`);
  const jsonEnd = 20 + raw.readUInt32LE(12);
  const glb = JSON.parse(raw.toString('utf8', 20, jsonEnd));
  assert(jsonEnd + 8 <= raw.length && raw.readUInt32LE(jsonEnd + 4) === 0x004e4942 &&
    jsonEnd + 8 + raw.readUInt32LE(jsonEnd) === raw.length && glb.asset.version === '2.0', `GLB BIN 块无效：${key}`);
  checkPaths(glb);
  for (const name of ['images', 'textures', 'skins', 'animations']) {
    assert(!Object.hasOwn(glb, name), `GLB 包含内置 ${name}：${key}`);
  }
  assert(glb.nodes.every(node => !Object.hasOwn(node, 'skin')) && glb.buffers.every(buffer => !Object.hasOwn(buffer, 'uri')) &&
    glb.meshes.length === 1 && glb.meshes[0].primitives.length === 1 && glb.materials.length === 1 &&
    glb.extensionsRequired.includes('KHR_mesh_quantization') && glb.extensionsRequired.includes('EXT_meshopt_compression'),
  `GLB 模型或扩展声明不符：${key}`);
  for (const view of glb.bufferViews) {
    const compression = view.extensions?.EXT_meshopt_compression;
    assert(compression && compression.buffer === 0 && compression.byteLength > 0 &&
      (compression.byteOffset ?? 0) + compression.byteLength <= glb.buffers[0].byteLength &&
      compression.count * compression.byteStride === view.byteLength, `GLB Meshopt 载荷无效：${key}`);
  }
}

function triangleDigest(indices, vertices) {
  assert(indices.length > 0 && indices.length % 3 === 0, 'GLB 三角索引长度无效');
  const canonical = Buffer.allocUnsafe(indices.length * 2);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    assert(a < vertices && b < vertices && c < vertices, 'GLB 三角索引越界');
    const base = 65536;
    const minimum = Math.min((a * base + b) * base + c, (b * base + c) * base + a, (c * base + a) * base + b);
    canonical.writeUInt16LE(Math.floor(minimum / base ** 2), i * 2);
    canonical.writeUInt16LE(Math.floor(minimum / base) % base, i * 2 + 2);
    canonical.writeUInt16LE(minimum % base, i * 2 + 4);
  }
  return sha(canonical);
}

async function decodeModel(raw, key, bones, io) {
  checkGlbJson(raw, key);
  const root = (await io.readBinary(raw)).getRoot();
  const [mesh] = root.listMeshes();
  const [primitive] = mesh.listPrimitives();
  const [node] = root.listNodes().filter(child => child.getMesh() === mesh);
  const matrix = node.getWorldMatrix();
  const scale = matrix[0];
  assert(matrix.every(Number.isFinite) && scale > 0 && matrix[5] === scale && matrix[10] === scale && matrix[15] === 1 &&
    [1, 2, 3, 4, 6, 7, 8, 9, 11].every(i => matrix[i] === 0), `GLB 去量化节点变换异常：${key}`);
  const joints = primitive.getAttribute('JOINTS_0');
  const weights = primitive.getAttribute('WEIGHTS_0');
  const position = primitive.getAttribute('POSITION');
  const count = position.getCount();
  assert(count > 0 && joints.getComponentType() === 5121 && !joints.getNormalized() && joints.getType() === 'VEC4' &&
    weights.getComponentType() === 5126 && weights.getType() === 'VEC4' && !weights.getNormalized() &&
    joints.getCount() === count && weights.getCount() === count && position.getComponentType() === 5122 &&
    position.getNormalized() && primitive.getMode() === 4 && primitive.getMaterial() === root.listMaterials()[0],
  `GLB 蒙皮属性类型、量化或材质绑定不符：${key}`);
  const indices = joints.getArray();
  const weightValues = weights.getArray();
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let slot = i * 4; slot < i * 4 + 4; slot++) {
      const weight = weightValues[slot];
      assert(Number.isFinite(weight) && weight >= 0 && indices[slot] < bones && (weight > 0 || indices[slot] === 0),
        `GLB 无效权重或零权重骨索引：${key}/${i}`);
      sum += weight;
    }
    assert(Math.abs(sum - 1) <= 1e-6, `GLB 权重和不为 1：${key}/${i}`);
  }
  const attributes = {};
  const needed = {POSITION: 3, NORMAL: 3, TEXCOORD_0: 2};
  if (primitive.getAttribute('TANGENT')) needed.TANGENT = 4;
  for (const [name, arity] of Object.entries(needed)) {
    const accessor = primitive.getAttribute(name);
    assert(accessor?.getCount() === count && accessor.getElementSize() === arity,
      `GLB 顶点属性缺失或尺寸错误：${key}/${name}`);
    const data = Buffer.allocUnsafe(count * arity * 4);
    const element = [];
    for (let i = 0; i < count; i++) {
      accessor.getElement(i, element);
      for (let j = 0; j < arity; j++) {
        const value = name === 'POSITION' ? element[j] * scale + matrix[12 + j] : element[j];
        assert(Number.isFinite(value), `GLB 解码得到非有限值：${key}/${name}`);
        data.writeFloatLE(value, (i * arity + j) * 4);
      }
    }
    attributes[name] = data.toString('base64');
  }
  const triangles = primitive.getIndices().getArray();
  const pbr = primitive.getMaterial();
  const material = {
    name: pbr.getName(), baseColor: pbr.getBaseColorFactor(), metallic: pbr.getMetallicFactor(),
    roughness: pbr.getRoughnessFactor(), doubleSided: pbr.getDoubleSided(), alphaMode: pbr.getAlphaMode(),
    alphaCutoff: pbr.getAlphaCutoff(), emissive: pbr.getEmissiveFactor(),
    emissiveStrength: pbr.getExtension('KHR_materials_emissive_strength')?.getEmissiveStrength() ?? 1,
  };
  return {attributes, material, fingerprint: {
    JOINTS_0: sha(Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength)),
    WEIGHTS_0: sha(Buffer.from(weightValues.buffer, weightValues.byteOffset, weightValues.byteLength)),
    indices: triangleDigest(triangles, count),
  }};
}

function verifyWithSource(poses, models) {
  // 复用冻结的数值核，独立从源批次重算采样档、蒙皮误差与骨槽映射。
  return new Promise((resolveResult, reject) => {
    const process = spawn('python', ['-X', 'utf8', '-B', join(import.meta.dirname, '编译丧尸与烘焙姿态.py'), '--verify-stream'],
      {cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit']});
    const output = [];
    process.on('error', reject);
    process.stdin.on('error', reject);
    process.stdout.on('data', piece => output.push(piece));
    process.on('close', code => {
      try {
        assert.equal(code, 0, '源批次姿态与骨槽复核失败');
        resolveResult(JSON.parse(Buffer.concat(output).toString('utf8')));
      } catch (error) {
        reject(error);
      }
    });
    process.stdin.end(JSON.stringify({poses, models}));
  });
}

async function checkHttp(baseUrl, files, entries) {
  const base = new URL(`${baseUrl.replace(/\/+$/u, '')}/`);
  assert(['http:', 'https:'].includes(base.protocol), '仅支持 HTTP/HTTPS Range');
  let ranges = 0;
  async function checkRange(name, start, end) {
    const local = files.get(name);
    const response = await fetch(new URL(name, base), {
      headers: {Range: `bytes=${start}-${end}`, 'Accept-Encoding': 'identity'}, signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, 206, `${name} 真实 Range 未返回 206`);
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${local.length}`, `${name} Content-Range 不符`);
    const remote = Buffer.from(await response.arrayBuffer());
    assert(remote.equals(local.subarray(start, end + 1)), `${name} HTTP 206 字节不符：${start}-${end}`);
    ranges++;
  }
  await checkRange(INDEX, 0, files.get(INDEX).length - 1);
  for (const [id, name] of ARCHIVES.entries()) {
    await checkRange(name, 0, 15);
    let previousEnd = 16;
    for (const entry of entries.values()) {
      if (entry.archiveId !== id) continue;
      if (entry.offset > previousEnd) await checkRange(name, previousEnd, entry.offset - 1);
      previousEnd = entry.offset + entry.storedBytes;
      await checkRange(name, entry.offset, previousEnd - 1);
    }
  }
  return ranges;
}

async function main() {
  const {values} = parseArgs({options: {dir: {type: 'string', default: RELEASE_PATH}, 'base-url': {type: 'string'}}});
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    {cwd: ROOT, encoding: 'utf8'}).trim();
  const mainRoot = resolve(common, '..');
  const requested = resolve(values.dir);
  const dir = !isAbsolute(values.dir) && requested === resolve(ROOT, RELEASE_PATH) && !existsSync(requested)
    ? resolve(mainRoot, RELEASE_PATH) : requested;
  const fileNames = [INDEX, ...ARCHIVES];
  assert.deepEqual((await readdir(dir)).sort(), [...fileNames, MANIFEST].sort(), '归档目录文件集合不符');
  const manifest = JSON.parse(await readFile(join(dir, MANIFEST), 'utf8'));
  checkPaths(manifest);
  assert(manifest.release === RELEASE && manifest.schema === 'zombies-v1' && manifest.version === 1 &&
    manifest.batchId === 'BA-26627577-001', '归档清单与发行版本不符');
  sameKeys(manifest.files, fileNames);
  const files = new Map(await Promise.all(fileNames.map(async name => {
    const raw = await readFile(join(dir, name));
    assert(raw.length === manifest.files[name].bytes && sha(raw) === manifest.files[name].sha256, `文件长度或 SHA-256 不符：${name}`);
    return [name, raw];
  })));
  const total = [...files.values()].reduce((sum, file) => sum + file.length, 0);
  assert(total >= 1.5 * 1024 ** 2 && total <= 8 * 1024 ** 2 && total === manifest.totalBytes, '归档总字节数不符');
  const {meta, entries} = readIndex(files.get(INDEX));
  sameKeys(manifest.entries, entries.keys());
  const payloads = new Map();
  for (const [id, name] of ARCHIVES.entries()) readArchive(files.get(name), id, meta.archives[id], entries, manifest, payloads);
  const {poseKeys, textureRefs} = checkRoles(meta, entries, payloads);

  const modules = join(mainRoot, 'local-data/tools/网页资源优化/1/node_modules');
  const load = file => import(pathToFileURL(join(modules, file)).href);
  const [{NodeIO}, {ALL_EXTENSIONS}, {MeshoptDecoder}, ktx] = await Promise.all([
    load('@gltf-transform/core/dist/index.js'), load('@gltf-transform/extensions/dist/index.js'),
    load('meshoptimizer/index.js'), load('ktx-parse/dist/ktx-parse.modern.js'),
  ]);
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder': MeshoptDecoder});
  for (const [key, ref] of textureRefs) checkTexture(payloads.get(key), key, ref, ktx);
  const models = {};
  for (const role of meta.roles.slice(0, -1)) {
    for (const lod of role.lods) models[lod.key] = await decodeModel(payloads.get(lod.key), lod.key, role.boneCount, io);
  }
  const poses = Object.fromEntries([...poseKeys].map(key => [key, payloads.get(key).toString('base64')]));
  const expected = await verifyWithSource(poses, models);
  sameKeys(manifest.textures, textureRefs.keys());
  const sourceKeys = new Map();
  for (const [key, sources] of Object.entries(manifest.textures)) {
    assert(sources.length > 0, `KTX2 缺少源证据：${key}`);
    for (const source of sources) {
      const token = `${source.usage}:${source.sha256}`;
      assert.deepEqual(source, expected.textureSources[token], `KTX2 源图与批次对象不符：${key}`);
      assert(!sourceKeys.has(token), `KTX2 贴图源重复登记：${key}`);
      sourceKeys.set(token, key);
    }
  }
  assert.equal(sourceKeys.size, Object.keys(expected.textureSources).length, '外置贴图源集合不完整');
  for (const role of expected.roles) {
    for (const lod of role.lods) {
      lod.materials = [Object.fromEntries(Object.entries(lod.materials[0]).map(([slot, token]) => [slot, sourceKeys.get(token)]))];
    }
  }
  assert.deepEqual(meta.roles, expected.roles, '角色索引或外置贴图映射与源批次不符');
  const positionErrors = [];
  for (const proof of Object.values(expected.evidence)) {
    for (const model of Object.values(proof.models)) {
      positionErrors.push(model.positionErrorMaxMm);
      delete model.positionErrorMaxMm;
    }
  }
  assert.deepEqual(manifest.quality, expected.evidence, '精度或骨槽证据与独立回读不符');
  const ranges = values['base-url'] === undefined ? 0 : await checkHttp(values['base-url'], files, entries);
  console.log(JSON.stringify({通过: true, 角色: 14, 动作: 58, GLB: Object.keys(models).length,
    KTX2: textureRefs.size, 姿态: poseKeys.size, 条目: entries.size, 索引字节: files.get(INDEX).length,
    总字节: total, 位置量化最大误差毫米: Math.max(...positionErrors), HTTP206次数: ranges}));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
