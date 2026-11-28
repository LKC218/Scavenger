export const CACHE_NAMESPACE = 'scv-zom-archive-v1';
export const INDEX_FILE = 'zombies-index.scvi';
export const ARCHIVE_HEADER_BYTES = 16;
export const MATERIAL_SLOTS = Object.freeze({
  baseColorTexture: ['map'],
  emissiveTexture: ['emissiveMap'],
  normalTexture: ['normalMap'],
  metallicRoughnessTexture: ['metalnessMap', 'roughnessMap'],
  occlusionTexture: ['aoMap'],
});

const ARCHIVE_FILES = ['zombies-core.scvzom', 'zombies-detail.scvzom'];
const INDEX_HEADER_BYTES = 24;
const ENTRY_BYTES = 24;
const SHARED_ROLE = 0xffffffff;
const FLAG_ZLIB = 0x80;
const NATIVE_HZ = 24;
const TEX_KEY = /^tex\/[0-9a-f]{16}\.ktx2$/;
const POSE_KEY = /^poses\/[0-9a-f]{16}\.rgba16f$/;

const crcTable = Uint32Array.from({length: 256}, (_, value) => {
  for (let bit = 0; bit < 8; bit++) {
    value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return value;
});
const encoder = new TextEncoder();

export function crc32(key) {
  let crc = 0xffffffff;
  for (const byte of encoder.encode(key)) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function require(condition, message) {
  if (!condition) throw new Error(message);
}

function checkHeader(buffer, bytes, magic) {
  require(buffer.byteLength >= bytes, `${magic} 文件头不完整`);
  const view = new DataView(buffer);
  require(view.getUint32(0) === magic, '归档魔数无效');
  require(view.getUint32(4, true) === 1, '归档 version 必须为 1');
  return view;
}

export async function inflateZlib(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Response(stream).arrayBuffer();
}

function objectRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateClip(clip, nextRow) {
  require(objectRecord(clip) && typeof clip.id === 'string' && typeof clip.source === 'string' &&
    typeof clip.loop === 'boolean' && Number.isFinite(clip.duration) && clip.duration > 0 &&
    [1, 2, 3, 4].includes(clip.subdiv) && clip.hz === NATIVE_HZ * clip.subdiv &&
    clip.rowStart === nextRow && Number.isInteger(clip.frameCount) && clip.frameCount > 1 &&
    (clip.frameCount - 1) % clip.subdiv === 0, '姿态片段的行号或采样档位无效');
  const intervals = (clip.frameCount - 1) / clip.subdiv;
  const duration32 = Math.fround(clip.duration);
  const lastTime = Math.min(Math.fround(intervals / NATIVE_HZ), duration32);
  const durationUlp = 2 ** Math.max(-149, Math.floor(Math.log2(duration32)) - 23);
  // Unity 的最后一个原生采样点可以比标称时长短一个 Float32 ULP。
  require(Number.isFinite(duration32) && Math.fround((intervals - 1) / NATIVE_HZ) < lastTime &&
    Math.abs(lastTime - clip.duration) <= durationUlp, '姿态片段的原生区间数无效');
}

function parseRoles(roles, entries) {
  const rolesById = new Map();
  const posesByKey = new Map();
  const referenced = new Set();
  for (const [roleIndex, role] of roles.entries()) {
    require(objectRecord(role) && /^ZOM_[A-Za-z0-9]+$/.test(role.id) && !rolesById.has(role.id), '角色 ID 无效或重复');
    rolesById.set(role.id, role);
    if (roleIndex === roles.length - 1) {
      require(role.id === 'ZOM_Swarm1' && role.kind === 'vfx-placeholder' && role.renderable === false &&
        role.boneCount === 0 && role.lods?.length === 0 && role.clips?.length === 0, 'Swarm 占位记录无效');
      continue;
    }
    require(role.renderable === true && role.kind === 'skinned' && Number.isInteger(role.boneCount) &&
      role.boneCount > 0 && role.boneCount <= 64 && Array.isArray(role.lods) && role.lods.length === 2 &&
      Array.isArray(role.clips) && objectRecord(role.aliases), `蒙皮角色记录无效：${role.id}`);
    for (const level of [1, 2]) {
      const lod = role.lods.find(row => row?.level === level);
      const entry = entries.get(lod?.key);
      require(lod && lod.key === `models/${role.id}/lod${level}.glb` && entry?.kind === level &&
        entry.roleIndex === roleIndex && Array.isArray(lod.materials) && lod.materials.length > 0,
      `LOD${level} 条目或材质表无效：${role.id}`);
      referenced.add(lod.key);
      for (const slots of lod.materials) {
        require(objectRecord(slots), `材质槽无效：${lod.key}`);
        for (const [slot, key] of Object.entries(slots)) {
          require(Object.hasOwn(MATERIAL_SLOTS, slot) && entries.get(key)?.kind === 10,
            `外置贴图槽无效：${lod.key} / ${slot}`);
          referenced.add(key);
        }
      }
    }
    const pose = role.pose;
    require(pose?.format === 'RGBA16F' && pose.encoding === 'dq-xyzw-lbs4' &&
      pose.width === 2 * role.boneCount && Number.isInteger(pose.height) && pose.height > 0 &&
      entries.get(pose.key)?.kind === 20, `姿态纹理元数据无效：${role.id}`);
    const sharedPose = posesByKey.get(pose.key);
    require(!sharedPose || (sharedPose.width === pose.width && sharedPose.height === pose.height),
      `共享姿态纹理尺寸不一致：${pose.key}`);
    posesByKey.set(pose.key, pose);
    referenced.add(pose.key);
    let nextRow = 0;
    const clipIds = new Set();
    for (const clip of role.clips) {
      validateClip(clip, nextRow);
      require(!clipIds.has(clip.id), `动作重复：${role.id} / ${clip.id}`);
      clipIds.add(clip.id);
      nextRow += clip.frameCount;
    }
    require(nextRow === pose.height && clipIds.has('idle') && clipIds.has('move') &&
      clipIds.has('attack') && clipIds.has('death') &&
      Object.entries(role.aliases).every(([alias, target]) => !clipIds.has(alias) && clipIds.has(target)),
    `姿态行或动作映射无效：${role.id}`);
  }
  require(posesByKey.size === 12 && referenced.size === entries.size, '共享姿态数量或条目引用不符合 zombies-v1');
  return rolesById;
}

export async function parseZombieIndex(buffer) {
  const view = checkHeader(buffer, INDEX_HEADER_BYTES, 0x53435649); // SCVI
  const roleCount = view.getUint32(8, true);
  const entryCount = view.getUint32(12, true);
  const metaBytes = view.getUint32(16, true);
  const tail = INDEX_HEADER_BYTES + entryCount * ENTRY_BYTES;
  require(roleCount === 15 && metaBytes > 0 && tail + metaBytes === buffer.byteLength &&
    view.getUint32(20, true) === 1, 'SCVI 长度、角色数或标记无效');
  const meta = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(
    await inflateZlib(new Uint8Array(buffer, tail, metaBytes)),
  ));
  require(meta?.schema === 'zombies-v1' && meta.version === 1 && meta.cacheKey === CACHE_NAMESPACE &&
    typeof meta.batchId === 'string' && meta.batchId.length > 0, 'SCVI schema、version 或缓存命名空间无效');
  require(Array.isArray(meta.entries) && meta.entries.length === entryCount &&
    Array.isArray(meta.roles) && meta.roles.length === roleCount &&
    Array.isArray(meta.archives) && meta.archives.length === 2, 'SCVI 条目、角色或归档数量不一致');

  const archives = meta.archives.map((archive, id) => {
    require(archive?.id === id && archive.file === ARCHIVE_FILES[id] &&
      Number.isSafeInteger(archive.bytes) && archive.bytes >= ARCHIVE_HEADER_BYTES && archive.bytes <= 0xffffffff,
    `SCVI 归档描述无效：${id}`);
    return {...archive, entries: []};
  });
  const entries = new Map();
  for (let i = 0; i < entryCount; i++) {
    const key = meta.entries[i];
    const p = INDEX_HEADER_BYTES + i * ENTRY_BYTES;
    const keyCRC32 = view.getUint32(p, true);
    const archiveId = view.getUint32(p + 4, true);
    const offset = view.getUint32(p + 8, true);
    const storedBytes = view.getUint32(p + 12, true);
    const kindFlags = view.getUint32(p + 16, true);
    const roleIndex = view.getUint32(p + 20, true);
    const kind = kindFlags & ~FLAG_ZLIB;
    const archive = archives[archiveId];
    require(typeof key === 'string' && key.length > 0 && !entries.has(key) && crc32(key) === keyCRC32,
      `SCVI 键重复或 CRC32 不符：${key}`);
    require(archive && offset >= ARCHIVE_HEADER_BYTES && offset % 8 === 0 && storedBytes > 0 &&
      offset + storedBytes <= archive.bytes, `SCVI 条目越界或偏移未对齐：${key}`);
    const validKind = kind === 1 || kind === 2
      ? archiveId === (kind === 1 ? 1 : 0) && roleIndex < roleCount - 1
      : kind === 10
        ? archiveId === 0 && (roleIndex === SHARED_ROLE || roleIndex < roleCount - 1) && TEX_KEY.test(key)
        : kind === 20 && archiveId === 0 && roleIndex === SHARED_ROLE && POSE_KEY.test(key);
    require(validKind, `SCVI 条目类型、归档或角色下标无效：${key}`);
    const entry = {key, archiveId, offset, storedBytes, kind, roleIndex, compressed: Boolean(kindFlags & FLAG_ZLIB)};
    entries.set(key, entry);
    archive.entries.push(entry);
  }
  for (const archive of archives) {
    let previousEnd = ARCHIVE_HEADER_BYTES;
    archive.entries.sort((a, b) => a.offset - b.offset);
    for (const entry of archive.entries) {
      require(entry.offset === Math.ceil(previousEnd / 8) * 8, `SCVZ 条目重叠或对齐间隙无效：${entry.key}`);
      previousEnd = entry.offset + entry.storedBytes;
    }
    require(archive.bytes === previousEnd || archive.bytes === Math.ceil(previousEnd / 8) * 8,
      `SCVZ 归档长度无效：${archive.file}`);
  }
  const rolesById = parseRoles(meta.roles, entries);
  return {archives, entries, rolesById, roles: meta.roles.filter(role => role.renderable), batchId: meta.batchId};
}

export function validateZombieArchive(buffer, archive) {
  const view = checkHeader(buffer, ARCHIVE_HEADER_BYTES, 0x5343565a); // SCVZ
  require(view.getUint32(8, true) === archive.id && view.getUint32(12, true) === archive.entries.length,
    `SCVZ 包号或条目数不符：${archive.file}`);
  if (buffer.byteLength === ARCHIVE_HEADER_BYTES) return;
  require(buffer.byteLength === archive.bytes, `SCVZ 整包长度不符：${archive.file}`);
  const bytes = new Uint8Array(buffer);
  let end = ARCHIVE_HEADER_BYTES;
  for (const entry of archive.entries) {
    requireZeroPadding(bytes, end, entry.offset, archive.file);
    end = entry.offset + entry.storedBytes;
  }
  requireZeroPadding(bytes, end, bytes.length, archive.file);
}

export function requireZeroPadding(bytes, start, end, file) {
  for (let i = start; i < end; i++) require(bytes[i] === 0, `SCVZ 对齐填充必须为零：${file}`);
}

export function prepareClip(clip) {
  const intervals = (clip.frameCount - 1) / clip.subdiv;
  const duration32 = Math.fround(clip.duration);
  const times = Float32Array.from({length: intervals + 1}, (_, i) => Math.min(Math.fround(i / NATIVE_HZ), duration32));
  return {...clip, times};
}

// 直接写入预分配的 RGBA 式属性缓冲区中的前三个分量。
export function writeClipSample(clip, elapsed, target, offset = 0) {
  const {times, duration, loop, rowStart, subdiv, frameCount} = clip;
  let t = loop ? elapsed % duration : Math.min(elapsed, duration);
  if (t < 0) t = loop ? t + duration : 0;
  const lastInterval = times.length - 1;
  const lastRow = rowStart + frameCount - 1;
  if (t >= times[lastInterval]) {
    target[offset] = lastRow;
    target[offset + 1] = lastRow;
    target[offset + 2] = 0;
    return;
  }
  let interval = Math.min(lastInterval - 1, Math.floor(t * NATIVE_HZ));
  if (interval > 0 && t < times[interval]) interval--;
  if (t >= times[interval + 1]) interval++;
  const alpha = (t - times[interval]) / (times[interval + 1] - times[interval]);
  const row = Math.min(frameCount - 1, (interval + Math.min(1, Math.max(0, alpha))) * subdiv);
  const lower = Math.floor(row);
  target[offset] = rowStart + lower;
  target[offset + 1] = Math.min(lastRow, rowStart + lower + 1);
  target[offset + 2] = row - lower;
}
