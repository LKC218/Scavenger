import * as THREE from 'three';
import { ZombieArchiveLoader } from '../../程序化丧尸/丧尸流式加载器.mjs';
import {
  createZombieMaterial, getZombieMaterialPreset, getZombieMaterialPresetConfig,
  setZombieMaterialPreset, setZombieShaderTime, subscribeZombieMaterialPreset, ZOMBIE_MATERIAL_PRESET_LIST,
} from '../../程序化丧尸/丧尸风格化材质.mjs';
import { prepareClip, writeClipSample } from '../../程序化丧尸/归档与姿态契约.mjs';
import {
  AIRBASE_BOUNDS,
  DEFAULT_HORDE_CONFIG,
  FIXED_DT,
  HORDE_CLIPS,
  HORDE_CLIP_NAMES,
  HORDE_CONTRACT_VERSION,
  HORDE_ENTITY_FLAGS,
  HORDE_LOD,
  HORDE_ROLE_IDS,
  HORDE_ROLE_TABLE,
  HORDE_STATES,
  MAX_CLUSTERS,
  MAX_NEAR_BUDGET,
  MAX_ZOMBIES,
  assignHordeLodTiers,
  createHordeClusterBuffer,
  createHordeState,
  createLodScratch,
  pickDefaultHordeRoleIdx,
  readHordeMetrics,
  resolveRoleClipCode,
  validateHordeConfig,
} from './尸群契约.mjs';
import {
  computeInstanceAnimProfile,
  resolveClipCrossfadeSec,
} from './尸群空间声学.mjs';

export { computeInstanceAnimProfile, resolveClipCrossfadeSec };

const ROLE_COUNT = HORDE_ROLE_IDS.length;
const NEAR_BATCH_CAPACITY = MAX_NEAR_BUDGET;
const NEAR_BATCH_TIERS = [256, 768, 1792, NEAR_BATCH_CAPACITY];
const FAR_INSTANCE_TIERS = [1024, 4096, 12288, MAX_ZOMBIES];

function resolveTierCapacity(needed, tiers, maxCap) {
  const limit = Math.max(1, maxCap | 0);
  const req = Math.min(limit, Math.max(1, needed | 0));
  for (let i = 0; i < tiers.length; i++) {
    if (tiers[i] >= req) return Math.min(limit, tiers[i]);
  }
  return limit;
}
const FAR_FOOTPRINT_ENTER_SPAN = 420;
const FAR_FOOTPRINT_EXIT_SPAN = 360;
const FRUSTUM_MARGIN_M = 12.0;
const SCALE_MIN = 0.1;
const SCALE_MAX = 16.0;
const ACTIVE_FLAG = HORDE_ENTITY_FLAGS.ACTIVE;
const ALIVE_FLAG = HORDE_ENTITY_FLAGS.ALIVE;
const IN_COVER_FLAG = HORDE_ENTITY_FLAGS.IN_COVER;
const DYING_FLAG = HORDE_ENTITY_FLAGS.DYING;
const CORPSE_SINK_WINDOW_SEC = 1.2;
const CORPSE_DEFAULT_TTL_TICKS = 349;
const CORPSE_TILT_RAD = (84 * Math.PI) / 180;
const CORPSE_COS_TILT = Math.cos(CORPSE_TILT_RAD);
const CORPSE_SIN_TILT = Math.sin(CORPSE_TILT_RAD);
const MAX_FLING_SLOTS = 512;
const FLING_GRAVITY = 18.5;
const HIT_RECOIL_WINDOW_SEC = 0.14;
const CLIP_IDLE = HORDE_CLIPS.IDLE;
const CLIP_MOVE = HORDE_CLIPS.MOVE;
const CLIP_ATTACK = HORDE_CLIPS.ATTACK;
const CLIP_DEATH = HORDE_CLIPS.DEATH;
const CLIP_MOVE_FAST = HORDE_CLIPS.MOVE_FAST;

// 预计算 14 款角色远替身线性 RGB，避免热路径分配 THREE.Color
const ROLE_IMPOSTOR_RGB = new Float32Array(ROLE_COUNT * 3);
{
  const tmpColor = new THREE.Color();
  for (let r = 0; r < ROLE_COUNT; r++) {
    tmpColor.setHex(HORDE_ROLE_TABLE[r].impostorColorHex);
    ROLE_IMPOSTOR_RGB[r * 3] = tmpColor.r;
    ROLE_IMPOSTOR_RGB[r * 3 + 1] = tmpColor.g;
    ROLE_IMPOSTOR_RGB[r * 3 + 2] = tmpColor.b;
  }
}

function nextFrame() {
  if (typeof requestAnimationFrame === 'function') {
    return new Promise(resolve => requestAnimationFrame(resolve));
  }
  return new Promise(resolve => setTimeout(resolve, 0));
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function markAttrUploadRange(attr, activeCount) {
  if (!attr) return;
  if (typeof attr.clearUpdateRanges === 'function' && typeof attr.addUpdateRange === 'function') {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, activeCount * attr.itemSize);
  }
  attr.needsUpdate = true;
}

const HORDE_PATCH_CELL_KEYS = new Array(72 * 72);

function hasPatchTileAt(support, x, z) {
  const tiles = support?.patchTiles;
  if (!tiles || tiles.size === 0) return false;
  const hf = support.hf;
  if (!hf) return true;
  if (x < hf.minX || x > hf.maxX || z < hf.minZ || z > hf.maxZ) return false;
  const cx = Math.min(71, Math.max(0, Math.floor((x - hf.minX) / 125)));
  const cz = Math.min(71, Math.max(0, Math.floor((z - hf.minZ) / 125)));
  const idx = cz * 72 + cx;
  let key = HORDE_PATCH_CELL_KEYS[idx];
  if (key === undefined) {
    key = `${cx}-${cz}`;
    HORDE_PATCH_CELL_KEYS[idx] = key;
  }
  return tiles.has(key);
}

/**
 * 零堆分配地形高度场快速采样：
 * - 仅当当前采样点所属 125m 格命中 patchTiles 时回落（优先走复用的 sampleSupportFn）；
 * - 其余格直接读取 hf.qGrid，避免因地图别处存在补丁而触发对象式地形查询。
 */
function sampleSupportHeightFast(support, x, z, sampleSupportFn = null, supportOut = null) {
  const hf = support?.hf;
  const hitPatch = hasPatchTileAt(support, x, z);
  if (hf && hf.qGrid && !hitPatch) {
    const { width, height, minX, minZ, stepX, stepZ, minH, qGrid } = hf;
    const px = (x - minX) / stepX;
    const pz = (z - minZ) / stepZ;
    if (Number.isFinite(px) && Number.isFinite(pz) && px >= 0 && pz >= 0 && px <= width - 1 && pz <= height - 1) {
      const ix = Math.min(width - 2, Math.floor(px));
      const iz = Math.min(height - 2, Math.floor(pz));
      const ax = px - ix;
      const az = pz - iz;
      const i00 = iz * width + ix;
      const q00 = qGrid[i00];
      const q10 = qGrid[i00 + 1];
      const q01 = qGrid[i00 + width];
      const q11 = qGrid[i00 + width + 1];
      if (q00 !== 65535 && q10 !== 65535 && q01 !== 65535 && q11 !== 65535) {
        const scaleH = support.scaleH ?? ((hf.maxH - minH) / 65534.0);
        const h00 = minH + q00 * scaleH;
        const h10 = minH + q10 * scaleH;
        const h01 = minH + q01 * scaleH;
        const h11 = minH + q11 * scaleH;
        return (h00 * (1 - ax) + h10 * ax) * (1 - az) + (h01 * (1 - ax) + h11 * ax) * az;
      }
    }
  }
  if (typeof sampleSupportFn === 'function' && supportOut) {
    if (sampleSupportFn(x, z, 0, supportOut) && Number.isFinite(supportOut.y)) {
      return supportOut.y;
    }
    return 0;
  }
  const h = support?.heightAt?.(x, z);
  return Number.isFinite(h) ? h : 0;
}

/**
 * 逐运算同源战争迷雾双线性可见性判定（与 src/程序化地图/战争迷雾引擎.mjs:41-65, 950-978 保持比特级运算一致）。
 * 严禁改写除法为倒数乘法，确保浮点边界零偏差。
 */
export function sampleFogVisibleExact(wx, wz, inCover, fogRGBA, fw, fh, bMinX, bMinZ, fogSpanX, fogSpanZ) {
  const wMinus1 = fw - 1;
  const hMinus1 = fh - 1;
  let u = (wx - bMinX) / fogSpanX;
  if (u < 0) u = 0; else if (u > 1) u = 1;
  let v = (wz - bMinZ) / fogSpanZ;
  if (v < 0) v = 0; else if (v > 1) v = 1;

  const fx = u * wMinus1;
  const fz = v * hMinus1;
  let x0 = Math.floor(fx);
  if (x0 < 0) x0 = 0; else if (x0 > wMinus1) x0 = wMinus1;
  let z0 = Math.floor(fz);
  if (z0 < 0) z0 = 0; else if (z0 > hMinus1) z0 = hMinus1;
  const x1 = x0 + 1 <= wMinus1 ? x0 + 1 : wMinus1;
  const z1 = z0 + 1 <= hMinus1 ? z0 + 1 : hMinus1;
  const tx = fx - x0;
  const tz = fz - z0;

  const i00 = (z0 * fw + x0) * 4;
  const i10 = (z0 * fw + x1) * 4;
  const i01 = (z1 * fw + x0) * 4;
  const i11 = (z1 * fw + x1) * 4;

  const top = fogRGBA[i00] * (1 - tx) + fogRGBA[i10] * tx;
  const bot = fogRGBA[i01] * (1 - tx) + fogRGBA[i11] * tx;
  const liveAlpha = (top * (1 - tz) + bot * tz) / 255;

  if (inCover) {
    let penMax = fogRGBA[i00 + 2];
    const p10 = fogRGBA[i10 + 2]; if (p10 > penMax) penMax = p10;
    const p01 = fogRGBA[i01 + 2]; if (p01 > penMax) penMax = p01;
    const p11 = fogRGBA[i11 + 2]; if (p11 > penMax) penMax = p11;
    return liveAlpha >= 0.28 && penMax >= 200;
  }
  return liveAlpha >= 0.22;
}

/**
 * 构造严格单位归一化 2 三角面 8 方向动画广告牌几何体（SCAV-50 · M3）：
 * - 顶点经精确归一化：x ∈ [-1, 1], y ∈ [0, 1], z = 0，保证水平最大外包半径 === 1.0、总高度 === 1.0、底面 y === 0.0；
 * - 1 DrawCall 绘制 20,000 只仅需 40,000 三角面（较旧版 28 面纯色木桩直降 14 倍面数），
 *   并在顶点/片元着色器中采样离线烘焙的 8 方位 × 8 帧带法线动画图集（未就绪或 404 时平滑回退暗影剪影）。
 */
function createFarSilhouetteGeometry() {
  const positions = new Float32Array([
    -1, 0, 0,  1, 0, 0,  1, 1, 0,
    -1, 0, 0,  1, 1, 0, -1, 1, 0,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
  ]);
  const normals = new Float32Array([
    0, 0, 1,  0, 0, 1,  0, 0, 1,
    0, 0, 1,  0, 0, 1,  0, 0, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return geo;
}

function makeNearRoleBatch(asset, capacity, envMap, sharedStyle = null) {
  const geometry = asset.geometry.clone();
  const ownsStyle = !sharedStyle;
  let style = sharedStyle || null;
  try {
    const poseRows = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const prevPoseRows = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    const hitFlash = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    const zombieShade = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aPoseRows', poseRows);
    geometry.setAttribute('aPrevPoseRows', prevPoseRows);
    geometry.setAttribute('aHitFlash', hitFlash);
    geometry.setAttribute('aZombieShade', zombieShade);

    if (!style) {
      style = createZombieMaterial(asset, envMap, { clipBlend: true });
    }
    const mesh = new THREE.InstancedMesh(geometry, style.material, capacity);
    mesh.name = `horde_${asset.role.id}:lod${asset.level}`;
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return { mesh, style, poseRows, prevPoseRows, hitFlash, zombieShade, capacity, asset };
  } catch (err) {
    if (ownsStyle) {
      try {
        style?.dispose?.();
      } catch {
        // 忽略材质清理异常
      }
    }
    try {
      geometry.dispose();
    } catch {
      // 忽略几何清理异常
    }
    throw err;
  }
}

function disposeNearRoleBatch(batch) {
  if (!batch) return;
  batch.mesh.removeFromParent();
  batch.mesh.dispose();
  batch.mesh.geometry.dispose();
  batch.style.dispose();
}

function buildRoleClipTable(role) {
  const byId = new Map();
  for (const clip of role.clips) {
    byId.set(clip.id, prepareClip(clip));
  }
  const aliases = role.aliases || {};
  const fallback = byId.get('idle') || byId.values().next().value;
  const table = new Array(HORDE_CLIP_NAMES.length);
  for (let code = 0; code < HORDE_CLIP_NAMES.length; code++) {
    const name = HORDE_CLIP_NAMES[code];
    const resolved = Object.hasOwn(aliases, name) ? aliases[name] : name;
    table[code] = byId.get(resolved) || byId.get('move') || fallback;
  }
  return table;
}

/**
 * 9km 尸群近个体（≤14 DC）+ 双层远替身（1–2 DC）带滞回分级渲染器。
 * 严格遵循 SCAV-32 冻结契约、Float32 量化同源迷雾零泄露原则、代次同步取消与零热路径堆分配红线。
 */
export class HordeTieredRenderer {
  constructor({
    scene,
    renderer,
    envMap = null,
    support = null,
    sampleSupport = null,
    config = DEFAULT_HORDE_CONFIG,
    baseUrl = '/zombies-v1',
    fogRevealOverride = false,
    groundFootprintEnabled = false,
    isBootAllowed = null,
    loaderFactory = null,
  } = {}) {
    this.scene = scene;
    this.renderer = renderer;
    this.envMap = envMap || null;
    this.support = support || null;
    this._sampleSupport = typeof sampleSupport === 'function' ? sampleSupport : null;
    this._fpSupportOut = { state: 'ready', supported: true, y: 0, height: 0, role: 1, normalY: 1, waterHeight: NaN, waterDepth: 0, isWater: false };
    this.config = config === DEFAULT_HORDE_CONFIG ? config : validateHordeConfig(config);
    this.baseUrl = String(baseUrl || '/zombies-v1').replace(/\/$/, '');
    this._isBootAllowed = typeof isBootAllowed === 'function' ? isBootAllowed : null;
    this._loaderFactory = typeof loaderFactory === 'function' ? loaderFactory : null;

    this.enabled = true;
    this.fogRevealOverride = Boolean(fogRevealOverride);
    this.groundFootprintEnabled = Boolean(groundFootprintEnabled);
    this.spanDebugOverride = null;
    this.assetStatus = 'idle'; // 'idle' | 'loading' | 'ready' | 'degraded_proxy' | 'disposed'
    this.degradeReason = '';
    this.disposed = false;

    this.root = new THREE.Group();
    this.root.name = 'HordeTieredRendererRoot';
    if (this.scene) this.scene.add(this.root);

    this.loader = null;
    this._bootPromise = null;
    this._bootGeneration = 0;
    this._bootGenStates = new Map();
    this._hordeRenderedDrawCalls = 0;
    this._boundOnHordeMeshAfterRender = () => {
      this._hordeRenderedDrawCalls++;
    };

    // 14 款角色常驻槽位（按 HORDE_ROLE_TABLE 下标 0..13 严格对齐）
    this.roleSlots = HORDE_ROLE_IDS.map((roleId, roleIdx) => ({
      roleIdx,
      roleId,
      clips: null,
      coreLease: null,
      coreBatch: null,
      detailLease: null,
      detailBatch: null,
      detailState: 'none', // 'none' | 'loading' | 'ready'
      detailRequestSeq: 0,
    }));

    // 远替身双层（DC #1 8方向带法线动画广告牌 + DC #2 宏观底纹，片元逐像素按权威迷雾裁剪）
    // SCAV-56：常规 /play 按需分级扩容（初始 1024 槽）并严格懒加载 21.34 MiB 8 向动画图集，/horde-lab 万人自动升档至 24576
    const initMatPreset = getZombieMaterialPresetConfig();
    const initFarCap = resolveTierCapacity(1, FAR_INSTANCE_TIERS, this.config.capacity);
    this._farToneScale = initMatPreset.farToneScale;
    this._farTimeUniform = { value: 0 };
    this._farSilhouetteCapacity = initFarCap;
    this._farSilhouettePhase = new Float32Array(initFarCap);
    this._farSilhouettePhaseAttr = null;
    this._farSilhouetteFreq = new Float32Array(initFarCap);
    this._farSilhouetteFreq.fill(5.2);
    this._farSilhouetteFreqAttr = null;
    this._farSilhouetteRole = new Float32Array(initFarCap);
    this._farSilhouetteRoleAttr = null;
    this._farSilhouetteHit = new Float32Array(initFarCap);
    this._farSilhouetteHitAttr = null;
    this._farImpostorUniforms = null;
    this._farImpostorMaterial = null;
    this._farAlbedoTex = null;
    this._farNormalTex = null;
    this._impostorAtlasRequested = false;
    this._impostorAtlasReady = false;
    this.farSilhouetteMesh = null;
    this._buildFarSilhouetteMesh();
    if (this.farSilhouetteMesh) this.farSilhouetteMesh.onAfterRender = this._boundOnHordeMeshAfterRender;
    this._unsubMaterialPreset = subscribeZombieMaterialPreset((_key, preset) => {
      this._applyMaterialPresetConfig(preset);
    });

    // 1 DC 共享实例化贴地接触软影（近个体 + 远替身共用，按需分级扩容）
    this._contactShadowCapacity = initFarCap;
    this._contactShadowAlpha = new Float32Array(initFarCap);
    this._contactShadowAlphaAttr = null;
    this._contactShadowMaterial = null;
    this.contactShadowMesh = null;
    this._buildContactShadowMesh();
    if (this.contactShadowMesh) this.contactShadowMesh.onAfterRender = this._boundOnHordeMeshAfterRender;

    // SCAV-5：零分配实例错相与双剪辑平滑混合状态机缓冲（不修改 horde-v1 冻结 SoA 内存布局）
    this._animSlotId = new Uint32Array(MAX_ZOMBIES);
    this._animSlotId.fill(0xffffffff);
    this._animCurClip = new Uint8Array(MAX_ZOMBIES);
    this._animPrevClip = new Uint8Array(MAX_ZOMBIES);
    this._animPrevSampleSec = new Float32Array(MAX_ZOMBIES);
    this._animLastSampleSec = new Float32Array(MAX_ZOMBIES);
    this._animBlendStartSec = new Float32Array(MAX_ZOMBIES);
    this._animBlendDurSec = new Float32Array(MAX_ZOMBIES);
    this._animLastSeenTick = new Int32Array(MAX_ZOMBIES);
    this._animLastSeenTick.fill(-9999);
    this._animSpeedScale = new Float32Array(MAX_ZOMBIES);
    this._animSpeedScale.fill(1.0);
    this._animAttackDelay = new Float32Array(MAX_ZOMBIES);
    this._animDeathDelay = new Float32Array(MAX_ZOMBIES);
    this._animFarFreqScale = new Float32Array(MAX_ZOMBIES);
    this._animFarFreqScale.fill(1.0);
    this._cachedPoseRows = new Float32Array(MAX_ZOMBIES * 3);
    this._cachedPoseClip = new Uint8Array(MAX_ZOMBIES);
    this._cachedPoseId = new Uint32Array(MAX_ZOMBIES);
    this._animProfileScratch = { speedScale: 1, attackDelaySec: 0, deathDelaySec: 0, farFreqScale: 1, phaseJitter: 0 };
    this._animCrossfadeTransitions = 0;

    this._clusterDensityArr = new Float32Array(MAX_CLUSTERS);
    this._clusterDensityAttr = null;
    this._fpFogTex = null;
    this._fpFogTexW = 0;
    this._fpFogTexH = 0;
    this._fpFogTexGridVer = -1;
    this._fpFogUniforms = null;
    this.farFootprintMesh = null;
    this._footprintActive = false;
    this._buildFarFootprintMesh();
    if (this.farFootprintMesh) this.farFootprintMesh.onAfterRender = this._boundOnHordeMeshAfterRender;

    this._fpDrawnClusterIds = new Int32Array(MAX_CLUSTERS);
    this._fpDrawnVisibleCounts = new Uint16Array(MAX_CLUSTERS);
    this._fpDrawnRadii = new Float32Array(MAX_CLUSTERS);
    this._fpDrawnX = new Float32Array(MAX_CLUSTERS);
    this._fpDrawnZ = new Float32Array(MAX_CLUSTERS);
    this._fpAggro = new Uint8Array(MAX_CLUSTERS);
    this._visibleClusterPool = Array.from({ length: MAX_CLUSTERS }, () => ({
      clusterId: -1,
      cx: 0,
      cy: 0,
      cz: 0,
      visibleCount: 0,
      radiusM: 12,
      inFrustum: false,
      aggro: false,
    }));
    this._visibleClusterCount = 0;

    // 预分配零 GC 热路径缓冲
    this._frustum = new THREE.Frustum();
    this._projScreenMatrix = new THREE.Matrix4();
    this._frustumPlanes = new Float32Array(24);
    this._visibleMask = new Uint8Array(MAX_ZOMBIES);
    this._drawX = new Float32Array(MAX_ZOMBIES);
    this._drawY = new Float32Array(MAX_ZOMBIES);
    this._drawZ = new Float32Array(MAX_ZOMBIES);

    // SCAV-59/V2：零 GC 受击运动学、全员去倒地爆散与冲击波波前错峰表（不破坏 horde-v1 权威 SoA 契约）
    this._gibHiddenId = new Uint32Array(MAX_ZOMBIES);
    this._popHideAtSec = new Float32Array(MAX_ZOMBIES);
    this._recoilStartSec = new Float32Array(MAX_ZOMBIES);
    this._recoilUntilSec = new Float32Array(MAX_ZOMBIES);
    this._recoilDurSec = new Float32Array(MAX_ZOMBIES);
    this._recoilDirX = new Float32Array(MAX_ZOMBIES);
    this._recoilDirZ = new Float32Array(MAX_ZOMBIES);
    this._recoilAmp = new Float32Array(MAX_ZOMBIES);
    // 重型爆炸中/外圈放射状倒伏尸体表（0 新增 DC：复用现有 InstancedMesh，波前抵达后顺次拍倒滑行并按权威 TTL 自然沉地）
    this._blastCorpseId = new Uint32Array(MAX_ZOMBIES);
    this._blastCorpseAtSec = new Float32Array(MAX_ZOMBIES);
    this._blastCorpseYaw = new Float32Array(MAX_ZOMBIES);
    this._blastCorpseSlideX = new Float32Array(MAX_ZOMBIES);
    this._blastCorpseSlideZ = new Float32Array(MAX_ZOMBIES);
    this._flingLookup = new Int16Array(MAX_ZOMBIES);
    this._flingLookup.fill(-1);
    this._flingSlot = new Int32Array(MAX_FLING_SLOTS);
    this._flingId = new Uint32Array(MAX_FLING_SLOTS);
    this._flingOffX = new Float32Array(MAX_FLING_SLOTS);
    this._flingOffY = new Float32Array(MAX_FLING_SLOTS);
    this._flingOffZ = new Float32Array(MAX_FLING_SLOTS);
    this._flingVx = new Float32Array(MAX_FLING_SLOTS);
    this._flingVy = new Float32Array(MAX_FLING_SLOTS);
    this._flingVz = new Float32Array(MAX_FLING_SLOTS);
    this._flingTilt = new Float32Array(MAX_FLING_SLOTS);
    this._flingTiltVel = new Float32Array(MAX_FLING_SLOTS);
    this._flingDirX = new Float32Array(MAX_FLING_SLOTS);
    this._flingDirZ = new Float32Array(MAX_FLING_SLOTS);
    this._flingAge = new Float32Array(MAX_FLING_SLOTS);
    this._flingCount = 0;
    this._lastKinematicsTimeSec = -1;
    this._gibHiddenCount = 0;
    this._roleWriteCounts = new Uint16Array(ROLE_COUNT);
    this._roleNeededCounts = new Uint16Array(ROLE_COUNT);
    this._lodScratch = createLodScratch(this.config.capacity);
    this._lodOut = {
      lodTier: new Uint8Array(MAX_ZOMBIES),
      visibleAuthoritativeCount: 0,
      nearLod1Count: 0,
      nearLod2Count: 0,
      farImpostorCount: 0,
      farClusterMemberCount: 0,
      culledCount: 0,
      activeLod1RoleMask: 0,
      conservationOk: true,
    };
    this._lodInput = {
      count: 0,
      id: null,
      x: this._drawX,
      z: this._drawZ,
      roleIdx: null,
      flags: null,
      visibleMask: this._visibleMask,
      span: 135,
      focusX: 0,
      focusZ: 85,
      timeSec: 0,
    };

    // 可见远替身成员按完整 clusterId 分槽聚合缓冲（O(1) 直查 + 回退，杜绝 % 64 碰撞与隐藏成员泄露）
    this._fpClusterIds = new Int32Array(MAX_CLUSTERS);
    this._fpDirectLookup = new Int16Array(MAX_CLUSTERS);
    this._fpDirectLookup.fill(-1);
    this._fpUsedBuckets = 0;
    this._fpCount = new Uint16Array(MAX_CLUSTERS);
    this._fpSumX = new Float64Array(MAX_CLUSTERS);
    this._fpSumZ = new Float64Array(MAX_CLUSTERS);
    this._fpMinX = new Float32Array(MAX_CLUSTERS);
    this._fpMaxX = new Float32Array(MAX_CLUSTERS);
    this._fpMinZ = new Float32Array(MAX_CLUSTERS);
    this._fpMaxZ = new Float32Array(MAX_CLUSTERS);

    // 10Hz 簇级小地图失联幽灵复用代理池（有界 LRU 回收删除旧键 + 不可见期冻结可见元数据）
    this._lastSyncedFogGridVersion = -1;
    this._clusterSyncSeq = 0;
    this._clusterProxyById = new Map();
    this._clusterProxyPool = Array.from({ length: MAX_CLUSTERS }, (_, idx) => ({
      id: `horde_cluster_${idx}`,
      _clusterNumericId: -1,
      _lastUsedSeq: 0,
      _lastVisibleRadiusM: 18,
      _lastVisibleCount: 0,
      kind: 'zombie_group',
      x: 0,
      z: 0,
      radiusM: 18,
      count: 0,
      countEstimate: 0,
      inCover: false,
      dead: false,
      hp: 100,
      _fogVisible: false,
      fogVisible: false,
      _fogLastSeen: null,
    }));
    this._activeClusterProxyList = [];

    // 帧内只读诊断汇总（标量原位更新，零堆分配）
    this._diag = {
      currentSpan: 135,
      populationCount: 0,
      aliveCount: 0,
      visibleAuthoritativeCount: 0,
      culledCount: 0,
      nearLod1Count: 0,
      nearLod2Count: 0,
      farImpostorCount: 0,
      farClusterMemberCount: 0,
      conservationOk: true,
      requestedLod1RoleMask: 0,
      loadedLod1RoleMask: 0,
      activeLod1Leases: 0,
      loadingLod1Count: 0,
      nearActiveDrawCalls: 0,
      farSilhouetteDrawCalls: 0,
      contactShadowDrawCalls: 0,
      farFootprintDrawCalls: 0,
      estimatedTotalDrawCalls: 0,
      clusterCount: 0,
      activeFootprintCount: 0,
      footprintVisibleMemberTotal: 0,
      footprintMaxRadiusM: 0,
      fogGridVersion: -1,
      fogFilteredCount: 0,
      frustumCulledCount: 0,
      nonFiniteSkippedCount: 0,
      fogBoundaryLeakCount: 0,
      activeAnimBlendCount: 0,
      animCrossfadeTransitions: 0,
      animBlendShaderVersion: 'v2',
      lastSyncMs: 0,
      syncCount: 0,
    };
  }

  _buildFarSilhouetteMesh() {
    const capacity = this._farSilhouetteCapacity;
    const geo = createFarSilhouetteGeometry();
    const phaseAttr = new THREE.InstancedBufferAttribute(this._farSilhouettePhase, 1);
    phaseAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFarPhase', phaseAttr);
    this._farSilhouettePhaseAttr = phaseAttr;

    const freqAttr = new THREE.InstancedBufferAttribute(this._farSilhouetteFreq, 1);
    freqAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFarFreq', freqAttr);
    this._farSilhouetteFreqAttr = freqAttr;

    const roleAttr = new THREE.InstancedBufferAttribute(this._farSilhouetteRole, 1);
    roleAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFarRole', roleAttr);
    this._farSilhouetteRoleAttr = roleAttr;

    const hitAttr = new THREE.InstancedBufferAttribute(this._farSilhouetteHit, 1);
    hitAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFarHit', hitAttr);
    this._farSilhouetteHitAttr = hitAttr;

    let mat = this._farImpostorMaterial;
    if (!mat) {
      const matCfg = getZombieMaterialPresetConfig();
      const fallbackTex = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255]), 1, 1, THREE.RGBAFormat);
      fallbackTex.needsUpdate = true;
      this._farFallbackTex = fallbackTex;

      const uniforms = {
        uHordeTime: this._farTimeUniform,
        uCameraSpan: { value: 180.0 },
        uAlbedoAtlas: { value: fallbackTex },
        uNormalAtlas: { value: fallbackTex },
        uAtlasReady: { value: 0.0 },
        uAlbedoScale: { value: matCfg.albedoScale },
        uAlbedoPow: { value: matCfg.albedoPow },
        uSaturation: { value: matCfg.saturation },
        uZombieTint: { value: new THREE.Vector3(...matCfg.tint) },
        uHeightLow: { value: matCfg.heightGradLow },
        uHeightHigh: { value: matCfg.heightGradHigh },
        uRimStrength: { value: matCfg.rimStrength },
        uRimColor: { value: new THREE.Color(...matCfg.rimColor) },
        uFarToneScale: { value: matCfg.farToneScale },
      };
      this._farImpostorUniforms = uniforms;

      mat = new THREE.ShaderMaterial({
        name: 'ScavengerHordeImpostorAtlasShader',
        uniforms,
        side: THREE.DoubleSide,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        vertexShader: /* glsl */ `
        uniform float uHordeTime;
        attribute float aFarPhase;
        attribute float aFarFreq;
        attribute float aFarRole;
        attribute float aFarHit;
        varying vec2 vTileUv;
        varying vec2 vLocalUv;
        varying vec3 vInstColor;
        varying vec2 vYawSinCos;
        varying float vHitFlash;
        varying float vIsCorpse;

        void main() {
          vLocalUv = uv;
          vHitFlash = aFarHit;
          #ifdef USE_INSTANCING_COLOR
            vInstColor = instanceColor;
          #else
            vInstColor = vec3(0.45);
          #endif

          vec3 baseWorld = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
          vec3 colY = mat3(modelMatrix) * instanceMatrix[1].xyz;
          vec3 colZ = mat3(modelMatrix) * instanceMatrix[2].xyz;
          float worldH = max(0.4, length(colY));
          vec2 fwdXZ = colZ.xz;
          float fwdLen = length(fwdXZ);
          vec2 fwd = fwdLen > 1e-5 ? (fwdXZ / fwdLen) : vec2(0.0, 1.0);
          vYawSinCos = fwd; // (sinYaw, cosYaw)

          bool isCorpse = aFarPhase < -0.5;
          vIsCorpse = isCorpse ? 1.0 : 0.0;

          // 计算相机相对角色朝向的 8 方位角下标 (0..7)
          vec2 toCamXZ = vec2(viewMatrix[0].z, viewMatrix[2].z);
          float camLen = length(toCamXZ);
          toCamXZ = camLen > 1e-5 ? (toCamXZ / camLen) : vec2(0.0, 1.0);
          vec2 localRight = vec2(fwd.y, -fwd.x);
          float relAngle = atan(dot(toCamXZ, localRight), dot(toCamXZ, fwd));
          float dirIdx = mod(floor(relAngle / 0.78539816339 + 0.5) + 8.0, 8.0);

          // 计算动画帧 (0..7)：静止态锁第 0 帧，奔跑态由 GPU 实时推进
          float frameIdx = (!isCorpse && aFarFreq > 1.8)
            ? floor(mod(uHordeTime * (aFarFreq * 1.45) + aFarPhase * 1.2732, 8.0))
            : 0.0;

          // 8 角色块 (4 cols × 2 rows) × (8 frames × 8 dirs)
          float roleSlot = clamp(floor(aFarRole + 0.5), 0.0, 7.0);
          float blockCol = mod(roleSlot, 4.0);
          float blockRow = floor(roleSlot * 0.25);
          float tileCol = blockCol * 8.0 + frameIdx;
          float tileRow = blockRow * 8.0 + dirIdx;
          float inset = 0.015;
          vec2 innerUv = mix(vec2(inset), vec2(1.0 - inset), uv);
          float u = (tileCol + innerUv.x) / 32.0;
          // Three.js flipY=true：顶部行 blockRow=0 对应 v 接近 1.0
          float v = 1.0 - (tileRow + (1.0 - innerUv.y)) / 16.0;
          vTileUv = vec2(u, v);

          if (isCorpse) {
            vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          } else {
            // 面向相机正交平面的精确 1:1 比例广告牌（对齐 38° 烘焙视锥，收窄半宽抑制远距膨胀）
            vec3 camRight = normalize(vec3(viewMatrix[0].x, viewMatrix[1].x, viewMatrix[2].x));
            vec3 camUp = normalize(vec3(viewMatrix[0].y, viewMatrix[1].y, viewMatrix[2].y));
            float halfW = worldH * 0.455;
            float quadH = worldH * 1.06;
            vec3 worldPos = baseWorld
              + camRight * (position.x * halfW)
              + camUp * ((position.y - 0.05) * quadH);
            gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
          }
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAlbedoAtlas;
        uniform sampler2D uNormalAtlas;
        uniform float uAtlasReady;
        uniform float uCameraSpan;
        uniform float uAlbedoScale;
        uniform float uAlbedoPow;
        uniform float uSaturation;
        uniform vec3 uZombieTint;
        uniform float uHeightLow;
        uniform float uHeightHigh;
        uniform float uRimStrength;
        uniform vec3 uRimColor;
        uniform float uFarToneScale;
        varying vec2 vTileUv;
        varying vec2 vLocalUv;
        varying vec3 vInstColor;
        varying vec2 vYawSinCos;
        varying float vHitFlash;
        varying float vIsCorpse;

        void main() {
          vec3 col;
          if (uAtlasReady > 0.5) {
            vec4 alb = texture2D(uAlbedoAtlas, vTileUv);
            // 随镜头 span 收紧 Alpha 裁切阈值，抵消远距 Mipmap 轮廓膨胀发胖
            float alphaCut = mix(0.38, 0.52, smoothstep(110.0, 320.0, uCameraSpan));
            if (alb.a < alphaCut) discard;
            vec3 nLocal = texture2D(uNormalAtlas, vTileUv).rgb * 2.0 - 1.0;
            // 将烘焙物体法线绕 Y 轴按实体朝向旋转至世界空间，实时响应主太阳光
            float sy = vYawSinCos.x;
            float cy = vYawSinCos.y;
            vec3 nWorld = normalize(vec3(
              nLocal.x * cy + nLocal.z * sy,
              nLocal.y,
              -nLocal.x * sy + nLocal.z * cy
            ));

            // 烘焙图集存储的已是 Linear 反照率（源 GLB 贴图经 WebGL2 SRGB 解码），严禁二次 pow(2.2)；
            // 透明背景为 (0,0,0,0)，远距 Mipmap 降采样会产生预乘衰减，先反预乘恢复真实 Linear 反照率
            vec3 lin = clamp(alb.rgb / max(alb.a, 0.30), vec3(1e-4), vec3(1.0));
            lin = pow(lin, vec3(uAlbedoPow)) * uAlbedoScale * uZombieTint;
            float lum = dot(lin, vec3(0.2126, 0.7152, 0.0722));
            lin = mix(vec3(lum), lin, uSaturation);
            lin *= mix(uHeightLow, uHeightHigh, clamp(vLocalUv.y, 0.0, 1.0));
            // 剥离 farToneScale，仅保留 ±12% 个体脏污明暗微扰（与近景 aZombieShade 同幅）
            float normVar = (vInstColor.r + vInstColor.g + vInstColor.b) / max(0.08, uFarToneScale * 1.05);
            float instVar = clamp(normVar, 0.86, 1.14);
            lin *= instVar;

            // 对齐场景主太阳方向 (-0.85, 1.45, 0.55) 与 3D MeshStandardMaterial PBR 漫反射 + 环境光量级
            vec3 sunDir = normalize(vec3(-0.85, 1.45, 0.55));
            float ndotl = max(dot(nWorld, sunDir), 0.0);
            vec3 hemi = mix(vec3(0.23, 0.25, 0.24), vec3(0.54, 0.62, 0.72), clamp(nWorld.y * 0.5 + 0.5, 0.0, 1.0)) * 0.74;
            vec3 sunLit = vec3(1.0, 0.90, 0.74) * (1.18 * ndotl);
            col = lin * (hemi + sunLit);

            // 头部与肩部微弱受光反差（540p 下提升万人黑潮中人头与肩线辨识度）
            float topRim = smoothstep(0.52, 0.92, vLocalUv.y) * (0.42 + 0.58 * ndotl);
            col += mix(lin, uRimColor, 0.52) * (max(uRimStrength, 0.028) * 1.65 * topRim);
            if (vIsCorpse > 0.5) col *= 0.62;
          } else {
            // 图集未就绪或离线测试降级态：绘制紧凑暗影人形胶囊
            vec2 q = vec2((vLocalUv.x - 0.5) * 2.4, (vLocalUv.y - 0.48) * 2.1);
            if (dot(q, q) > 1.0) discard;
            col = vInstColor * (0.45 + 0.35 * vLocalUv.y) * uFarToneScale;
          }

          col = max(col, vec3(0.005));
          if (vHitFlash > 0.001) {
            float hf = clamp(vHitFlash, 0.0, 1.0);
            col += vec3(0.55, 0.10, 0.06) * (smoothstep(0.02, 0.72, hf) * 0.65) + vec3(1.15, 0.88, 0.72) * (smoothstep(0.58, 1.0, hf) * 0.72);
          } else if (vHitFlash < -0.001) {
            float zBurn = clamp(-vHitFlash, 0.0, 1.0), zMelt = clamp(-vHitFlash - 1.0, 0.0, 1.0);
            float cn = fract(sin(dot(floor(vLocalUv * 8.0), vec2(127.1, 311.7)) + vYawSinCos.x * 19.0) * 43758.5453);
            if (zMelt > 0.004) {
              float cut = smoothstep(0.16, 0.97, zMelt);
              float dn = cn * 0.76 + (1.0 - vLocalUv.y) * 0.24;
              if (dn < cut) discard;
              col = mix(col, vec3(0.015, 0.012, 0.011), 0.95);
              float edgeT = clamp(1.0 - (dn - cut) / 0.34, 0.0, 1.0) * smoothstep(0.04, 0.20, zMelt) * (1.0 - smoothstep(0.90, 1.0, zMelt));
              vec3 bbEdge = mix(vec3(0.88, 0.16, 0.01), vec3(1.20, 0.82, 0.18), smoothstep(0.42, 0.92, edgeT));
              col += bbEdge * (edgeT * 1.48) + vec3(0.86, 0.16, 0.01) * (smoothstep(0.46, 0.80, cn) * (1.0 - zMelt * 0.55) * 0.78);
            } else {
              col = mix(col, vec3(0.016, 0.013, 0.012), zBurn * 0.90);
              float eMask = smoothstep(0.36, 0.76, cn) * zBurn * mix(1.06, 0.70, vLocalUv.y);
              vec3 bCol = mix(vec3(0.84, 0.11, 0.01), vec3(1.18, 0.54, 0.04), smoothstep(0.60, 0.88, cn));
              col += bCol * (eMask * 1.32);
            }
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      });
      this._farImpostorMaterial = mat;
    }

    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.name = 'horde_far_silhouettes';
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, new THREE.Color(0x66705c));
    if (mesh.instanceColor) {
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor.needsUpdate = true;
    }
    this.farSilhouetteMesh = mesh;
    this.root.add(mesh);
  }

  _ensureFarSilhouetteCapacity(needed) {
    if (this.disposed || needed <= this._farSilhouetteCapacity) return;
    const nextCap = resolveTierCapacity(needed, FAR_INSTANCE_TIERS, this.config.capacity);
    if (nextCap <= this._farSilhouetteCapacity) return;
    if (this.farSilhouetteMesh) {
      this.farSilhouetteMesh.removeFromParent();
      this.farSilhouetteMesh.dispose();
      this.farSilhouetteMesh.geometry.dispose();
      this.farSilhouetteMesh = null;
    }
    this._farSilhouetteCapacity = nextCap;
    this._farSilhouettePhase = new Float32Array(nextCap);
    this._farSilhouetteFreq = new Float32Array(nextCap);
    this._farSilhouetteFreq.fill(5.2);
    this._farSilhouetteRole = new Float32Array(nextCap);
    this._farSilhouetteHit = new Float32Array(nextCap);
    this._buildFarSilhouetteMesh();
    if (this.farSilhouetteMesh) this.farSilhouetteMesh.onAfterRender = this._boundOnHordeMeshAfterRender;
  }

  _ensureFarImpostorAtlas() {
    if (this.disposed || this._impostorAtlasReady || this._impostorAtlasRequested) return;
    this._loadFarImpostorAtlas();
  }

  preloadFarImpostorAtlas() {
    this._ensureFarImpostorAtlas();
  }

  _loadFarImpostorAtlas() {
    if (this.disposed || this._impostorAtlasRequested || typeof document === 'undefined' || typeof Image === 'undefined') return;
    this._impostorAtlasRequested = true;
    const loader = new THREE.TextureLoader();
    let loadedAlbedo = null;
    let loadedNormal = null;
    const tryFinalize = () => {
      if (this.disposed) {
        loadedAlbedo?.dispose();
        loadedNormal?.dispose();
        return;
      }
      if (!loadedAlbedo || !loadedNormal || !this._farImpostorUniforms) return;
      loadedAlbedo.colorSpace = THREE.NoColorSpace;
      loadedAlbedo.minFilter = THREE.LinearMipmapLinearFilter;
      loadedAlbedo.magFilter = THREE.LinearFilter;
      loadedAlbedo.generateMipmaps = true;
      loadedAlbedo.anisotropy = 4;
      loadedAlbedo.needsUpdate = true;

      loadedNormal.colorSpace = THREE.NoColorSpace;
      loadedNormal.minFilter = THREE.LinearMipmapLinearFilter;
      loadedNormal.magFilter = THREE.LinearFilter;
      loadedNormal.generateMipmaps = true;
      loadedNormal.anisotropy = 4;
      loadedNormal.needsUpdate = true;

      this._farAlbedoTex = loadedAlbedo;
      this._farNormalTex = loadedNormal;
      this._farImpostorUniforms.uAlbedoAtlas.value = loadedAlbedo;
      this._farImpostorUniforms.uNormalAtlas.value = loadedNormal;
      this._farImpostorUniforms.uAtlasReady.value = 1.0;
      this._impostorAtlasReady = true;
    };
    loader.load(
      '/public/assets/horde-impostor/horde-impostor-albedo.png',
      tex => { loadedAlbedo = tex; tryFinalize(); },
      undefined,
      () => {},
    );
    loader.load(
      '/public/assets/horde-impostor/horde-impostor-normal.png',
      tex => { loadedNormal = tex; tryFinalize(); },
      undefined,
      () => {},
    );
  }

  _buildContactShadowMesh() {
    const capacity = this._contactShadowCapacity;
    const geo = new THREE.PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    const alphaAttr = new THREE.InstancedBufferAttribute(this._contactShadowAlpha, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aShadowAlpha', alphaAttr);
    this._contactShadowAlphaAttr = alphaAttr;

    let mat = this._contactShadowMaterial;
    if (!mat) {
      mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        vertexShader: `
          attribute float aShadowAlpha;
          varying vec2 vUv;
          varying float vAlpha;
          void main() {
            vUv = uv;
            vAlpha = aShadowAlpha;
            vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          }
        `,
        fragmentShader: `
          varying vec2 vUv;
          varying float vAlpha;
          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float r2 = dot(p, p);
            if (r2 >= 1.0) discard;
            float r = sqrt(r2);
            // 540p 校准接触软影：核心收至 0.50 防近景脚底粘成黑块，大群聚堆仍保留黑潮暗毯层次
            float soft = smoothstep(1.0, 0.12, r);
            float core = smoothstep(0.58, 0.0, r) * 0.28;
            float a = clamp((soft * 0.64 + core) * vAlpha, 0.0, 0.50);
            if (a < 0.01) discard;
            gl_FragColor = vec4(0.038, 0.046, 0.060, a);
          }
        `,
      });
      this._contactShadowMaterial = mat;
    }

    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.name = 'horde_contact_shadows';
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 2;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.contactShadowMesh = mesh;
    this.root.add(mesh);
  }

  _ensureContactShadowCapacity(needed) {
    if (this.disposed || needed <= this._contactShadowCapacity) return;
    const nextCap = resolveTierCapacity(needed, FAR_INSTANCE_TIERS, this.config.capacity);
    if (nextCap <= this._contactShadowCapacity) return;
    if (this.contactShadowMesh) {
      this.contactShadowMesh.removeFromParent();
      this.contactShadowMesh.dispose();
      this.contactShadowMesh.geometry.dispose();
      this.contactShadowMesh = null;
    }
    this._contactShadowCapacity = nextCap;
    this._contactShadowAlpha = new Float32Array(nextCap);
    this._buildContactShadowMesh();
    if (this.contactShadowMesh) this.contactShadowMesh.onAfterRender = this._boundOnHordeMeshAfterRender;
  }

  _growRoleBatch(slot, fieldName, needed) {
    const oldBatch = slot?.[fieldName];
    if (!oldBatch || !oldBatch.asset || needed <= oldBatch.capacity) return;
    const nextCap = resolveTierCapacity(needed, NEAR_BATCH_TIERS, NEAR_BATCH_CAPACITY);
    if (nextCap <= oldBatch.capacity) return;
    const nextBatch = makeNearRoleBatch(oldBatch.asset, nextCap, this.envMap, oldBatch.style);
    nextBatch.mesh.onAfterRender = this._boundOnHordeMeshAfterRender;
    this.root.add(nextBatch.mesh);
    oldBatch.mesh.removeFromParent();
    oldBatch.mesh.dispose();
    oldBatch.mesh.geometry.dispose();
    slot[fieldName] = nextBatch;
  }

  _buildFarFootprintMesh() {
    const geo = new THREE.PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    const densityAttr = new THREE.InstancedBufferAttribute(this._clusterDensityArr, 1);
    densityAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aClusterDensity', densityAttr);
    this._clusterDensityAttr = densityAttr;

    const initFog = new Uint8Array([255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 0]);
    const fogTex = new THREE.DataTexture(initFog, 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
    fogTex.minFilter = THREE.LinearFilter;
    fogTex.magFilter = THREE.LinearFilter;
    fogTex.wrapS = THREE.ClampToEdgeWrapping;
    fogTex.wrapT = THREE.ClampToEdgeWrapping;
    fogTex.generateMipmaps = false;
    fogTex.flipY = false;
    fogTex.needsUpdate = true;
    this._fpFogTex = fogTex;
    this._fpFogTexW = 2;
    this._fpFogTexH = 2;

    const uniforms = {
      uTime: this._farTimeUniform,
      uFogTex: { value: fogTex },
      uFogEnabled: { value: 0.0 },
      uFogBounds: { value: new THREE.Vector4(AIRBASE_BOUNDS.minX, AIRBASE_BOUNDS.minZ, AIRBASE_BOUNDS.maxX - AIRBASE_BOUNDS.minX, AIRBASE_BOUNDS.maxZ - AIRBASE_BOUNDS.minZ) },
      uFogGridSize: { value: new THREE.Vector2(2, 2) },
    };
    this._fpFogUniforms = uniforms;

    const mat = new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: /* glsl */ `
        attribute float aClusterDensity;
        varying vec2 vUv;
        varying float vDensity;
        varying vec2 vWorldXZ;
        void main() {
          vUv = uv;
          vDensity = aClusterDensity;
          vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldXZ = worldPos.xz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform sampler2D uFogTex;
        uniform float uFogEnabled;
        uniform vec4 uFogBounds;
        uniform vec2 uFogGridSize;
        varying vec2 vUv;
        varying float vDensity;
        varying vec2 vWorldXZ;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          if (uFogEnabled > 0.5) {
            vec2 uvFog = clamp((vWorldXZ - uFogBounds.xy) / uFogBounds.zw, 0.0, 1.0);
            vec2 texUv = (uvFog * (uFogGridSize - 1.0) + 0.5) / uFogGridSize;
            float liveAlpha = texture2D(uFogTex, texUv).r;
            if (liveAlpha < 0.22) discard;
          }
          float core = 1.0 - smoothstep(0.18, 0.98, r);
          float ring = smoothstep(0.62, 0.80, r) * (1.0 - smoothstep(0.82, 0.98, r));
          float pulse = 0.90 + 0.10 * sin(uTime * 2.1 + r * 4.0);
          float alpha = clamp((core * 0.42 + ring * 0.24) * vDensity * pulse, 0.0, 0.56);
          if (alpha < 0.015) discard;
          vec3 col = mix(vec3(0.46, 0.16, 0.10), vec3(0.72, 0.30, 0.15), ring * 0.75 + core * 0.25);
          col = min(col, vec3(0.85));
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const mesh = new THREE.InstancedMesh(geo, mat, MAX_CLUSTERS);
    mesh.name = 'horde_far_cluster_footprints';
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 1;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.farFootprintMesh = mesh;
    this.root.add(mesh);
  }

  _syncFootprintFogTexture(useFog, fogSnapshot) {
    const uniforms = this._fpFogUniforms;
    if (!uniforms) return;
    if (!useFog || !fogSnapshot || !fogSnapshot.currRGBA || fogSnapshot.width < 2 || fogSnapshot.height < 2) {
      uniforms.uFogEnabled.value = 0.0;
      return;
    }
    const fw = fogSnapshot.width;
    const fh = fogSnapshot.height;
    const b = fogSnapshot.bounds || AIRBASE_BOUNDS;
    const bMinX = b.minX ?? -4425;
    const bMinZ = b.minZ ?? -4150;
    const spanX = Math.max(1, (b.maxX ?? 4575) - bMinX);
    const spanZ = Math.max(1, (b.maxZ ?? 4850) - bMinZ);

    uniforms.uFogEnabled.value = 1.0;
    uniforms.uFogBounds.value.set(bMinX, bMinZ, spanX, spanZ);
    uniforms.uFogGridSize.value.set(fw, fh);

    const gridVer = fogSnapshot.gridVersion ?? -1;
    if (fw !== this._fpFogTexW || fh !== this._fpFogTexH) {
      this._fpFogTex?.dispose();
      const data = new Uint8Array(fw * fh * 4);
      data.set(fogSnapshot.currRGBA);
      const tex = new THREE.DataTexture(data, fw, fh, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = false;
      tex.flipY = false;
      tex.needsUpdate = true;
      this._fpFogTex = tex;
      this._fpFogTexW = fw;
      this._fpFogTexH = fh;
      this._fpFogTexGridVer = gridVer;
      uniforms.uFogTex.value = tex;
    } else if (gridVer !== this._fpFogTexGridVer) {
      this._fpFogTex.image.data.set(fogSnapshot.currRGBA);
      this._fpFogTex.needsUpdate = true;
      this._fpFogTexGridVer = gridVer;
    }
  }

  _canContinueBoot(gen) {
    if (this.disposed || !this.enabled || gen !== this._bootGeneration) return false;
    if (this._isBootAllowed && !this._isBootAllowed()) return false;
    return true;
  }

  _disposeGenState(genState) {
    if (!genState) return;
    for (const lease of genState.leases) {
      try {
        lease.release();
      } catch {
        // 忽略单个租约释放异常
      }
    }
    genState.leases.clear();
    if (genState.loader && !genState.loaderDisposed) {
      genState.loaderDisposed = true;
      if (this.loader === genState.loader) this.loader = null;
      try {
        genState.loader.dispose();
      } catch {
        // 忽略释放异常
      }
    }
    this._bootGenStates.delete(genState.gen);
  }

  _cancelActiveBootSync() {
    this._bootGeneration++;
    // 同步立即归还所有已登记在途代次的租约与加载器，绝不串扰未来新代次
    const pending = Array.from(this._bootGenStates.values());
    for (const gs of pending) {
      this._disposeGenState(gs);
    }
    if (this.assetStatus === 'loading') {
      this._releaseAllNearBatches();
      if (!this.disposed) {
        this.assetStatus = 'idle';
        this._bootPromise = null;
      }
    }
  }

  setEnabled(flag) {
    const next = Boolean(flag);
    this.enabled = next;
    this.root.visible = next && !this.disposed;
    if (!next) {
      this._releaseAllDetailLeases();
      if (this.assetStatus === 'loading') {
        this._cancelActiveBootSync();
      }
      this._hideAllMeshes();
    }
  }

  setFogRevealOverride(flag) {
    this.fogRevealOverride = Boolean(flag);
    return this.fogRevealOverride;
  }

  setNearBudget(budget) {
    const clamped = clamp(Math.floor(Number(budget) || 0), 0, MAX_NEAR_BUDGET);
    this.config = validateHordeConfig({
      capacity: this.config.capacity,
      maxClusters: this.config.maxClusters,
      population: this.config.population,
      bounds: { ...this.config.bounds },
      lod: { ...this.config.lod, nearBudget: clamped },
    });
    return this.config.lod.nearBudget;
  }

  setSpanDebug(spanOrNull) {
    if (spanOrNull === null || spanOrNull === undefined || spanOrNull === false) {
      this.spanDebugOverride = null;
    } else {
      const n = Number(spanOrNull);
      if (Number.isFinite(n) && n > 0) this.spanDebugOverride = n;
    }
    return this.spanDebugOverride;
  }

  _applyMaterialPresetConfig(preset) {
    if (!preset) return;
    this._farToneScale = preset.farToneScale;
    const u = this._farImpostorUniforms;
    if (u) {
      u.uAlbedoScale.value = preset.albedoScale;
      u.uAlbedoPow.value = preset.albedoPow;
      u.uSaturation.value = preset.saturation;
      u.uZombieTint.value.set(...preset.tint);
      u.uHeightLow.value = preset.heightGradLow;
      u.uHeightHigh.value = preset.heightGradHigh;
      u.uRimStrength.value = preset.rimStrength;
      u.uRimColor.value.setRGB(...preset.rimColor);
      u.uFarToneScale.value = preset.farToneScale;
    }
  }

  getMaterialPreset() {
    return getZombieMaterialPreset();
  }

  setMaterialPreset(presetKey) {
    const applied = setZombieMaterialPreset(presetKey);
    this._applyMaterialPresetConfig(getZombieMaterialPresetConfig(applied));
    return applied;
  }

  getMaterialPresets() {
    return ZOMBIE_MATERIAL_PRESET_LIST;
  }

  resetTimeline() {
    this._lodScratch = createLodScratch(this.config.capacity);
    this._footprintActive = false;
    this._lastSyncedFogGridVersion = -1;
    this._animSlotId.fill(0xffffffff);
    this._animBlendDurSec.fill(0);
    this._animLastSeenTick.fill(-9999);
    this._cachedPoseId.fill(0);
    this._animCrossfadeTransitions = 0;
  }

  _hideAllMeshes() {
    for (let r = 0; r < ROLE_COUNT; r++) {
      const slot = this.roleSlots[r];
      if (slot.coreBatch) {
        slot.coreBatch.mesh.count = 0;
        slot.coreBatch.mesh.visible = false;
      }
      if (slot.detailBatch) {
        slot.detailBatch.mesh.count = 0;
        slot.detailBatch.mesh.visible = false;
      }
    }
    if (this.farSilhouetteMesh) {
      this.farSilhouetteMesh.count = 0;
      this.farSilhouetteMesh.visible = false;
    }
    if (this.contactShadowMesh) {
      this.contactShadowMesh.count = 0;
      this.contactShadowMesh.visible = false;
    }
    if (this.farFootprintMesh) {
      this.farFootprintMesh.count = 0;
      this.farFootprintMesh.visible = false;
    }
    this._visibleClusterCount = 0;
    this._diag.nearActiveDrawCalls = 0;
    this._diag.farSilhouetteDrawCalls = 0;
    this._diag.contactShadowDrawCalls = 0;
    this._diag.farFootprintDrawCalls = 0;
    this._diag.estimatedTotalDrawCalls = 0;
    this._diag.activeFootprintCount = 0;
    this._diag.footprintVisibleMemberTotal = 0;
    this._diag.footprintMaxRadiusM = 0;
    this._diag.nearLod1Count = 0;
    this._diag.nearLod2Count = 0;
    this._diag.farImpostorCount = 0;
    this._diag.visibleAuthoritativeCount = 0;
    this._diag.loadedLod1RoleMask = 0;
    this._diag.requestedLod1RoleMask = 0;
  }

  /**
   * 异步懒加载 zombies-v1 核心 LOD2 资产，按每帧 ≤2 角色分片建批避免冷启 LongTask。
   * - 代次守卫 + 同步即时归还租约：运行期模式切出时 setEnabled(false) 当场同步释放已获租约，迟到回调醒来即还；
   * - 建批/裁剪表任何一步抛错均释放克隆几何体、材质与全部未转移租约，零泄漏；
   * - 404/资产异常优雅降级为 degraded_proxy（全远替身，绝不抛错阻断 /play）。
   */
  bootAssets() {
    if (this.disposed) return Promise.resolve({ status: 'disposed', ready: false, degraded: false, loadedRoles: 0, totalRoles: ROLE_COUNT });
    if (this.assetStatus === 'ready' || this.assetStatus === 'degraded_proxy') {
      return Promise.resolve(this._getAssetReadySummary());
    }
    if (!this.enabled || (this._isBootAllowed && !this._isBootAllowed())) {
      return Promise.resolve({ status: 'deferred', ready: false, degraded: false, loadedRoles: 0, totalRoles: ROLE_COUNT });
    }
    if (this._bootPromise) return this._bootPromise;
    const gen = ++this._bootGeneration;
    this.assetStatus = 'loading';
    const promise = this._runBootAssets(gen);
    if (this._bootGeneration === gen && this.assetStatus === 'loading') {
      this._bootPromise = promise;
    }
    return promise;
  }

  async _runBootAssets(gen) {
    if (!this.renderer && !this._loaderFactory) {
      if (gen === this._bootGeneration && !this.disposed) {
        this.assetStatus = 'degraded_proxy';
        this.degradeReason = '缺少 WebGLRenderer 实例，自动降级为远替身模式';
        this._bootPromise = null;
      }
      return this._getAssetReadySummary();
    }

    const genState = { gen, leases: new Set(), loader: null, loaderDisposed: false };
    this._bootGenStates.set(gen, genState);

    let loader = null;
    try {
      loader = this._loaderFactory
        ? this._loaderFactory({ baseUrl: this.baseUrl, detailLimit: this.config.lod.detailRoleLimit })
        : new ZombieArchiveLoader(this.renderer, {
          baseUrl: this.baseUrl,
          detailLimit: this.config.lod.detailRoleLimit,
        });
    } catch (ctorErr) {
      this._disposeGenState(genState);
      if (gen === this._bootGeneration && !this.disposed) {
        this.assetStatus = 'idle';
        this._bootPromise = null;
      }
      throw ctorErr;
    }

    genState.loader = loader;
    if (gen === this._bootGeneration) {
      this.loader = loader;
    }

    const abortForStaleGen = () => {
      this._disposeGenState(genState);
      if (gen === this._bootGeneration) {
        this._releaseAllNearBatches();
        if (!this.disposed) {
          this.assetStatus = 'idle';
          this._bootPromise = null;
        }
      }
      return { status: this.disposed ? 'disposed' : 'deferred', ready: false, degraded: false, loadedRoles: 0, totalRoles: ROLE_COUNT };
    };

    try {
      if (!this._canContinueBoot(gen)) return abortForStaleGen();
      await loader.loadCore();
      if (!this._canContinueBoot(gen)) return abortForStaleGen();

      // 为每个 acquire 附加本代次即时检查：同步取消后迟到回调当场归还，绝不串扰新代次
      const acquiredLeases = new Array(ROLE_COUNT).fill(null);
      const acquirePromises = HORDE_ROLE_IDS.map((roleId, r) =>
        loader.acquire(roleId, 2).then(lease => {
          if (!this._canContinueBoot(gen)) {
            try {
              lease.release();
            } catch {
              // 忽略释放异常
            }
            return null;
          }
          acquiredLeases[r] = lease;
          genState.leases.add(lease);
          return lease;
        }),
      );
      const results = await Promise.allSettled(acquirePromises);
      if (!this._canContinueBoot(gen)) return abortForStaleGen();

      const failed = results.find(res => res.status === 'rejected');
      if (failed) {
        throw failed.reason;
      }
      if (acquiredLeases.some(l => !l)) return abortForStaleGen();

      // 每帧最多构建 2 个角色 LOD2 InstancedMesh，消除主线程 LongTask 尖峰
      const ROLES_PER_FRAME = 2;
      for (let i = 0; i < ROLE_COUNT; i += ROLES_PER_FRAME) {
        if (!this._canContinueBoot(gen)) return abortForStaleGen();
        const end = Math.min(ROLE_COUNT, i + ROLES_PER_FRAME);
        for (let r = i; r < end; r++) {
          const lease = acquiredLeases[r];
          const slot = this.roleSlots[r];
          // 先构建裁剪表，再构建克隆几何体批次，确保任一步抛错均零几何与租约泄漏
          const clips = buildRoleClipTable(lease.asset.role);
          const initNearCap = resolveTierCapacity(1, NEAR_BATCH_TIERS, NEAR_BATCH_CAPACITY);
          const batch = makeNearRoleBatch(lease.asset, initNearCap, this.envMap);
          batch.mesh.onAfterRender = this._boundOnHordeMeshAfterRender;
          if (!this._canContinueBoot(gen)) {
            disposeNearRoleBatch(batch);
            return abortForStaleGen();
          }
          genState.leases.delete(lease);
          acquiredLeases[r] = null;
          slot.coreLease = lease;
          slot.clips = clips;
          slot.coreBatch = batch;
          this.root.add(batch.mesh);
        }
        if (end < ROLE_COUNT) {
          await nextFrame();
        }
      }

      if (!this._canContinueBoot(gen)) return abortForStaleGen();
      this._bootGenStates.delete(gen);
      this.loader = loader;
      this.assetStatus = 'ready';
      this.degradeReason = '';
      return this._getAssetReadySummary();
    } catch (err) {
      if (gen !== this._bootGeneration) {
        return abortForStaleGen();
      }
      this._disposeGenState(genState);
      if (!this.disposed) {
        this.assetStatus = 'degraded_proxy';
        this.degradeReason = err?.message || String(err || 'zombies-v1 资产加载失败');
        this._releaseAllNearBatches();
        this._bootPromise = null;
      }
      return this._getAssetReadySummary();
    }
  }

  _getAssetReadySummary() {
    let loadedRoles = 0;
    for (let r = 0; r < ROLE_COUNT; r++) {
      if (this.roleSlots[r].coreBatch) loadedRoles++;
    }
    return {
      status: this.assetStatus,
      ready: this.assetStatus === 'ready',
      degraded: this.assetStatus === 'degraded_proxy',
      reason: this.degradeReason,
      loadedRoles,
      totalRoles: ROLE_COUNT,
    };
  }

  async waitForAssetsReady(timeoutMs = 15000) {
    if (this.assetStatus === 'ready' || this.assetStatus === 'degraded_proxy' || this.assetStatus === 'disposed') {
      return this._getAssetReadySummary();
    }
    const p = this._bootPromise || this.bootAssets();
    const limit = Math.max(100, Number(timeoutMs) || 15000);
    let timer = null;
    try {
      await Promise.race([
        p,
        new Promise(resolve => {
          timer = setTimeout(resolve, limit);
        }),
      ]);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    return this._getAssetReadySummary();
  }

  _syncRoleDetailLeases(desiredRoleMask) {
    if (this.assetStatus !== 'ready' || !this.loader || this.disposed || !this.enabled) return;
    for (let r = 0; r < ROLE_COUNT; r++) {
      const slot = this.roleSlots[r];
      const wantLod1 = (desiredRoleMask & (1 << r)) !== 0;
      if (wantLod1) {
        if (slot.detailState === 'none') {
          this._acquireRoleDetail(slot);
        }
      } else if (slot.detailState !== 'none') {
        this._releaseRoleDetail(slot);
      }
    }
  }

  _acquireRoleDetail(slot) {
    if (!this.loader || this.disposed || !this.enabled) return;
    const seq = ++slot.detailRequestSeq;
    slot.detailState = 'loading';
    this.loader.acquire(slot.roleId, 1).then(lease => {
      if (this.disposed || !this.enabled || seq !== slot.detailRequestSeq || this.assetStatus !== 'ready') {
        lease.release();
        return;
      }
      let batch = null;
      try {
        const initNearCap = resolveTierCapacity(1, NEAR_BATCH_TIERS, NEAR_BATCH_CAPACITY);
        batch = makeNearRoleBatch(lease.asset, initNearCap, this.envMap);
        batch.mesh.onAfterRender = this._boundOnHordeMeshAfterRender;
        slot.detailLease = lease;
        slot.detailBatch = batch;
        slot.detailState = 'ready';
        this.root.add(batch.mesh);
      } catch {
        if (batch) disposeNearRoleBatch(batch);
        lease.release();
        slot.detailState = 'none';
      }
    }).catch(() => {
      if (seq === slot.detailRequestSeq) {
        slot.detailState = 'none';
      }
    });
  }

  _releaseRoleDetail(slot) {
    slot.detailRequestSeq++;
    if (slot.detailBatch) {
      disposeNearRoleBatch(slot.detailBatch);
      slot.detailBatch = null;
    }
    if (slot.detailLease) {
      slot.detailLease.release();
      slot.detailLease = null;
    }
    slot.detailState = 'none';
  }

  _releaseAllDetailLeases() {
    for (let r = 0; r < ROLE_COUNT; r++) {
      this._releaseRoleDetail(this.roleSlots[r]);
    }
    this._diag.activeLod1Leases = 0;
    this._diag.loadingLod1Count = 0;
    this._diag.loadedLod1RoleMask = 0;
  }

  _releaseAllNearBatches() {
    for (let r = 0; r < ROLE_COUNT; r++) {
      const slot = this.roleSlots[r];
      this._releaseRoleDetail(slot);
      if (slot.coreBatch) {
        disposeNearRoleBatch(slot.coreBatch);
        slot.coreBatch = null;
      }
      if (slot.coreLease) {
        slot.coreLease.release();
        slot.coreLease = null;
      }
      slot.clips = null;
    }
  }

  /**
   * 有界 64 槽簇代理映射：获取或 LRU 回收槽位，淘汰时必须删除旧 numericId 映射以彻底杜绝 65+ ID 串号。
   */
  _acquireClusterProxy(numericId) {
    const proxyById = this._clusterProxyById;
    let proxy = proxyById.get(numericId);
    if (proxy) {
      proxy._lastUsedSeq = this._clusterSyncSeq;
      return proxy;
    }

    const pool = this._clusterProxyPool;
    let chosen = null;
    if (proxyById.size < MAX_CLUSTERS) {
      for (let i = 0; i < MAX_CLUSTERS; i++) {
        if (pool[i]._clusterNumericId === -1) {
          chosen = pool[i];
          break;
        }
      }
    }
    if (!chosen) {
      let oldestSeq = Infinity;
      for (let i = 0; i < MAX_CLUSTERS; i++) {
        if (pool[i]._lastUsedSeq < oldestSeq) {
          oldestSeq = pool[i]._lastUsedSeq;
          chosen = pool[i];
        }
      }
      if (chosen._clusterNumericId !== -1) {
        proxyById.delete(chosen._clusterNumericId);
      }
    }

    chosen._clusterNumericId = numericId;
    chosen._lastUsedSeq = this._clusterSyncSeq;
    chosen._lastVisibleRadiusM = 18;
    chosen._lastVisibleCount = 0;
    chosen.id = `horde_cluster_${numericId}`;
    chosen.radiusM = 18;
    chosen.count = 0;
    chosen.countEstimate = 0;
    chosen._fogVisible = false;
    chosen.fogVisible = false;
    chosen._fogLastSeen = null;
    proxyById.set(numericId, chosen);
    return chosen;
  }

  /**
   * 10Hz 仅在 fogSnap.gridVersion 变化时向战争迷雾引擎同步 ≤64 簇级代理。
   * 严格冻结失联期元数据：当簇在权威迷雾下不可见时，绝不更新 radiusM / count / countEstimate，
   * 防止小地图失联幽灵标泄露迷雾内的实时人数与半径。
   */
  _syncClusterFogContacts(clusters, fogSnapshot, useFog, fogRGBA, fw, fh, bMinX, bMinZ, fogSpanX, fogSpanZ, syncFogEnemies, timeSec) {
    if (!fogSnapshot || typeof syncFogEnemies !== 'function') return;
    const gridVer = fogSnapshot.gridVersion ?? -1;
    if (gridVer === this._lastSyncedFogGridVersion) return;
    this._lastSyncedFogGridVersion = gridVer;
    this._diag.fogGridVersion = gridVer;

    const list = this._activeClusterProxyList;
    list.length = 0;
    if (!clusters || !clusters.clusterCount || !this.enabled) {
      syncFogEnemies(list, timeSec);
      return;
    }

    this._clusterSyncSeq++;
    const clusterCount = Math.min(MAX_CLUSTERS, clusters.clusterCount | 0);
    const cId = clusters.id;
    const cX = clusters.centerX;
    const cZ = clusters.centerZ;
    const cR = clusters.radiusM;
    const cAlive = clusters.aliveCount;
    const cFlags = clusters.flags;

    for (let c = 0; c < clusterCount; c++) {
      const alive = cAlive[c];
      if (alive <= 0) continue;
      const cx = cX[c];
      const cz = cZ[c];
      if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
      const numericId = cId[c];
      const proxy = this._acquireClusterProxy(numericId);
      const inCover = (cFlags[c] & IN_COVER_FLAG) !== 0;
      const isClusterVisible = !useFog || sampleFogVisibleExact(
        cx, cz, inCover, fogRGBA, fw, fh, bMinX, bMinZ, fogSpanX, fogSpanZ,
      );

      proxy.x = cx;
      proxy.z = cz;
      proxy.inCover = inCover;
      proxy.dead = false;
      proxy.hp = 100;

      if (isClusterVisible) {
        const nextRadius = Number.isFinite(cR[c]) && cR[c] > 6 ? cR[c] : 18;
        proxy._lastVisibleRadiusM = nextRadius;
        proxy._lastVisibleCount = alive;
        proxy.radiusM = nextRadius;
        proxy.count = alive;
        proxy.countEstimate = alive;
      } else {
        // 失联/不可见态：严格冻结上次可见的 radiusM 与 countEstimate，严禁泄露雾内权威人数与半径
        proxy.radiusM = proxy._lastVisibleRadiusM;
        proxy.count = proxy._lastVisibleCount;
        proxy.countEstimate = proxy._lastVisibleCount;
      }
      list.push(proxy);
    }

    syncFogEnemies(list, timeSec);
  }

  /**
   * 完整 clusterId 到 64 槽底纹聚合桶映射（零分配，杜绝 % 64 碰撞合并）。
   */
  _findOrAllocFootprintBucket(fullClusterId) {
    const direct = this._fpDirectLookup;
    if (fullClusterId >= 0 && fullClusterId < MAX_CLUSTERS) {
      const hit = direct[fullClusterId];
      if (hit >= 0) return hit;
      const used = this._fpUsedBuckets;
      if (used >= MAX_CLUSTERS) return -1;
      this._fpClusterIds[used] = fullClusterId;
      this._fpCount[used] = 0;
      this._fpAggro[used] = 0;
      direct[fullClusterId] = used;
      this._fpUsedBuckets = used + 1;
      return used;
    }
    const ids = this._fpClusterIds;
    const used = this._fpUsedBuckets;
    for (let b = 0; b < used; b++) {
      if (ids[b] === fullClusterId) return b;
    }
    if (used >= MAX_CLUSTERS) return -1;
    ids[used] = fullClusterId;
    this._fpCount[used] = 0;
    this._fpAggro[used] = 0;
    this._fpUsedBuckets = used + 1;
    return used;
  }

  /**
   * 消费来自攻防结算层的受击/击杀/爆散事件（零堆分配）：
   * - V2 全面去除慢倒地死亡动画：所有击杀统一转为瞬时/冲击波波前错峰爆开解体（隐藏原人形，由动态+落场血块池接管）；
   * - 爆炸外圈按距离错峰 delaySec = dist / 108s 逐圈爆开，波前抵达前短暂高亮后仰，消除“t=0 橡皮擦大白圆”；
   * - 活体受击：登记沿受击方向的弹性后仰微倾。
   */
  notifyImpactFeedback({
    slot = -1,
    entityId = 0,
    dirX = 0,
    dirY = 0,
    dirZ = 0,
    impulse = 0,
    killed = false,
    gibbed = false,
    blastDistM = 0,
    blastOuterM = 0,
    launchedBody = false,
    timeSec = 0,
  } = {}) {
    if (this.disposed || !Number.isInteger(slot) || slot < 0 || slot >= MAX_ZOMBIES) return;
    const eid = entityId >>> 0;
    if (eid === 0) return;

    let dx = Number.isFinite(dirX) ? dirX : 0;
    let dz = Number.isFinite(dirZ) ? dirZ : 0;
    const hLen = Math.hypot(dx, dz);
    if (hLen > 1e-4) {
      dx /= hLen;
      dz /= hLen;
    } else {
      const a = ((eid * 2654435761) >>> 0) / 4294967296 * Math.PI * 2;
      dx = Math.cos(a);
      dz = Math.sin(a);
    }
    const imp = clamp(Number.isFinite(impulse) ? impulse : 0, 0, 3.0);
    const now = Number.isFinite(timeSec) ? timeSec : (this._lastKinematicsTimeSec >= 0 ? this._lastKinematicsTimeSec : 0);

    if (killed) {
      const hSeed = (((eid * 2246822519) >>> 0) & 0xffff) / 65535;
      const hKeep = (((eid * 3266489917) >>> 0) & 0xffff) / 65535;
      const hYaw = (((eid * 668265263) >>> 0) & 0xffff) / 65535;
      let waveDelaySec = 0;
      if (blastOuterM >= 4.0 && blastDistM > 0.6) {
        // 冲击波波前以 ~96 m/s 由内向外推进，叠 ±16% 锯齿微扰打破正圆
        waveDelaySec = clamp((blastDistM / 96.0) * (0.86 + hSeed * 0.28), 0.015, 0.40);
      }
      // 重型爆炸（>=9m）中/外圈阵亡者（且未被高抛飞尸池接管）：85% 保留为放射状倒伏尸堆（零新增 DC），彻底消除“光秃秃草地/跑道圆洞”
      const keepBlastCorpse = !launchedBody && blastOuterM >= 9.0 && blastDistM >= blastOuterM * 0.34 && hKeep < 0.85;
      if (keepBlastCorpse) {
        const distNorm = clamp(blastDistM / Math.max(4.0, blastOuterM * 1.24), 0, 1);
        const slideDist = 0.85 + (1.0 - distNorm) * 1.75 + hSeed * 0.55;
        this._gibHiddenId[slot] = 0;
        this._popHideAtSec[slot] = 0;
        this._blastCorpseId[slot] = eid;
        this._blastCorpseAtSec[slot] = now + waveDelaySec;
        this._blastCorpseYaw[slot] = Math.atan2(dx, dz) + (hYaw - 0.5) * 0.68;
        this._blastCorpseSlideX[slot] = dx * slideDist;
        this._blastCorpseSlideZ[slot] = dz * slideDist;
        this._recoilStartSec[slot] = now + waveDelaySec;
        this._recoilUntilSec[slot] = now + waveDelaySec + 0.16;
        this._recoilDurSec[slot] = 0.16;
        this._recoilDirX[slot] = dx;
        this._recoilDirZ[slot] = dz;
        this._recoilAmp[slot] = clamp(0.32 + imp * 0.16, 0.28, 0.56);
      } else {
        this._blastCorpseId[slot] = 0;
        this._gibHiddenId[slot] = eid;
        this._popHideAtSec[slot] = waveDelaySec > 0.01 ? (now + waveDelaySec) : 0;
        this._gibHiddenCount++;
        if (waveDelaySec > 0.01) {
          this._recoilStartSec[slot] = now;
          this._recoilUntilSec[slot] = now + waveDelaySec + 0.04;
          this._recoilDurSec[slot] = waveDelaySec + 0.04;
          this._recoilDirX[slot] = dx;
          this._recoilDirZ[slot] = dz;
          this._recoilAmp[slot] = clamp(0.28 + imp * 0.14, 0.26, 0.52);
        }
      }
      const existing = this._flingLookup[slot];
      if (existing >= 0) this._removeFlingAt(existing);
      return;
    }

    this._recoilStartSec[slot] = now;
    this._recoilUntilSec[slot] = now + HIT_RECOIL_WINDOW_SEC;
    this._recoilDurSec[slot] = HIT_RECOIL_WINDOW_SEC;
    this._recoilDirX[slot] = dx;
    this._recoilDirZ[slot] = dz;
    this._recoilAmp[slot] = clamp(0.14 + imp * 0.10, 0.12, 0.28);
  }

  /**
   * 爆炸外环活尸冲击波推退波纹（与流场 applyBlastPush 毫秒同频：96 m/s 波前到达后才顺次压弯回弹，呈现真实麦浪感）。
   */
  applyBlastShockwave(state, ix, iz, outerRadiusM, timeSec = 0) {
    if (this.disposed || !state || !Number.isFinite(ix) || !Number.isFinite(iz) || outerRadiusM < 4.0) return 0;
    const innerR = outerRadiusM * 0.65;
    const reachR = outerRadiusM * 1.78;
    const innerR2 = innerR * innerR;
    const reachR2 = reachR * reachR;
    const now = Number.isFinite(timeSec) ? timeSec : (this._lastKinematicsTimeSec >= 0 ? this._lastKinematicsTimeSec : 0);
    const sx = state.x;
    const sz = state.z;
    const sId = state.id;
    const sFlags = state.flags;
    const count = Math.min(state.count | 0, MAX_ZOMBIES);
    let affected = 0;
    for (let i = 0; i < count; i++) {
      if ((sFlags[i] & ALIVE_FLAG) === 0) continue;
      const dx = sx[i] - ix;
      if (dx > reachR || dx < -reachR) continue;
      const dz = sz[i] - iz;
      if (dz > reachR || dz < -reachR) continue;
      const d2 = dx * dx + dz * dz;
      if (d2 < innerR2 || d2 > reachR2) continue;
      const dist = Math.sqrt(d2);
      const invD = dist > 1e-4 ? (1 / dist) : 0;
      const falloff = clamp(1.0 - (dist - innerR) / Math.max(1.0, reachR - innerR), 0.14, 1.0);
      const h = ((((sId[i] >>> 0) * 2246822519) >>> 0) & 0xffff) / 65535;
      const waveDelay = clamp((dist / 96.0) * (0.88 + h * 0.24), 0.015, 0.42);
      const dur = 0.44 + falloff * 0.26;
      const startSec = now + waveDelay;
      this._recoilStartSec[i] = startSec;
      this._recoilUntilSec[i] = startSec + dur;
      this._recoilDurSec[i] = dur;
      this._recoilDirX[i] = dx * invD;
      this._recoilDirZ[i] = dz * invD;
      this._recoilAmp[i] = 0.36 + falloff * 0.62;
      affected++;
    }
    return affected;
  }

  _allocOrReplaceFling(slot, eid) {
    const existing = this._flingLookup[slot];
    if (existing >= 0) {
      this._flingId[existing] = eid;
      return existing;
    }
    let idx = this._flingCount;
    if (idx >= MAX_FLING_SLOTS) {
      // 回收最老槽位（索引 0）保持固定 O(1) 上限
      this._removeFlingAt(0);
      idx = this._flingCount;
    }
    this._flingSlot[idx] = slot;
    this._flingId[idx] = eid;
    this._flingLookup[slot] = idx;
    this._flingCount = idx + 1;
    return idx;
  }

  _removeFlingAt(idx) {
    const last = this._flingCount - 1;
    if (idx < 0 || idx > last) return;
    const oldSlot = this._flingSlot[idx];
    if (oldSlot >= 0 && oldSlot < MAX_ZOMBIES) this._flingLookup[oldSlot] = -1;
    if (idx !== last) {
      const movedSlot = this._flingSlot[last];
      this._flingSlot[idx] = movedSlot;
      this._flingId[idx] = this._flingId[last];
      this._flingOffX[idx] = this._flingOffX[last];
      this._flingOffY[idx] = this._flingOffY[last];
      this._flingOffZ[idx] = this._flingOffZ[last];
      this._flingVx[idx] = this._flingVx[last];
      this._flingVy[idx] = this._flingVy[last];
      this._flingVz[idx] = this._flingVz[last];
      this._flingTilt[idx] = this._flingTilt[last];
      this._flingTiltVel[idx] = this._flingTiltVel[last];
      this._flingDirX[idx] = this._flingDirX[last];
      this._flingDirZ[idx] = this._flingDirZ[last];
      this._flingAge[idx] = this._flingAge[last];
      if (movedSlot >= 0 && movedSlot < MAX_ZOMBIES) this._flingLookup[movedSlot] = idx;
    }
    this._flingCount = last;
  }

  _stepFlingKinematics(dtSec, state) {
    const count = this._flingCount;
    if (count <= 0 || dtSec <= 0) return;
    const dt = clamp(dtSec, 0.001, 0.06);
    const sFlags = state.flags;
    const sId = state.id;
    let i = 0;
    while (i < this._flingCount) {
      const slot = this._flingSlot[i];
      const eid = this._flingId[i];
      if (slot < 0 || slot >= state.count || sId[slot] !== eid || (sFlags[slot] & ACTIVE_FLAG) === 0 || (sFlags[slot] & ALIVE_FLAG) !== 0) {
        this._removeFlingAt(i);
        continue;
      }
      this._flingAge[i] += dt;
      let ox = this._flingOffX[i];
      let oy = this._flingOffY[i];
      let oz = this._flingOffZ[i];
      let vx = this._flingVx[i];
      let vy = this._flingVy[i];
      let vz = this._flingVz[i];
      if (oy > 0.001 || vy > 0.01) {
        vy -= FLING_GRAVITY * dt;
        ox += vx * dt;
        oy += vy * dt;
        oz += vz * dt;
        this._flingTilt[i] = Math.min(1.42, this._flingTilt[i] + this._flingTiltVel[i] * dt);
        if (oy <= 0) {
          oy = 0;
          if (Math.abs(vy) > 1.8) {
            vy = Math.abs(vy) * 0.22;
            vx *= 0.52;
            vz *= 0.52;
          } else {
            vy = 0;
            vx *= 0.48;
            vz *= 0.48;
          }
        }
      } else if (Math.abs(vx) > 0.05 || Math.abs(vz) > 0.05) {
        const drag = Math.exp(-8.5 * dt);
        vx *= drag;
        vz *= drag;
        ox += vx * dt;
        oz += vz * dt;
        this._flingTilt[i] = Math.min(1.42, this._flingTilt[i] + 2.8 * dt);
      }
      this._flingOffX[i] = clamp(ox, -9.5, 9.5);
      this._flingOffY[i] = oy;
      this._flingOffZ[i] = clamp(oz, -9.5, 9.5);
      this._flingVx[i] = vx;
      this._flingVy[i] = vy;
      this._flingVz[i] = vz;
      i++;
    }
  }

  clearImpactKinematics() {
    this._gibHiddenId.fill(0);
    this._popHideAtSec.fill(0);
    this._recoilStartSec.fill(0);
    this._recoilUntilSec.fill(0);
    this._recoilDurSec.fill(0);
    this._blastCorpseId.fill(0);
    this._blastCorpseAtSec.fill(0);
    this._blastCorpseYaw.fill(0);
    this._blastCorpseSlideX.fill(0);
    this._blastCorpseSlideZ.fill(0);
    this._flingLookup.fill(-1);
    this._flingCount = 0;
    this._lastKinematicsTimeSec = -1;
    this._gibHiddenCount = 0;
  }

  /**
   * 帧同步热路径：严格零堆分配（无 new、无 map/filter/sort 闭包），Float32 量化同源，全面非有限值守卫。
   */
  syncFrame({
    state,
    clusters = null,
    camera,
    span = 135,
    focusX = 0,
    focusZ = 85,
    timeSec = 0,
    interpAlpha = 1.0,
    fogSnapshot = null,
    syncFogEnemies = null,
  }) {
    if (this.disposed) return this._diag;
    if (!this.enabled || !state || !camera) {
      this._hideAllMeshes();
      return this._diag;
    }

    const tSyncStart = performance.now();

    // 标量有限值守卫（防止首帧 NaN / Infinity 导致 assignHordeLodTiers 抛 RangeError）
    const rawSpan = this.spanDebugOverride !== null ? this.spanDebugOverride : Number(span);
    const effectiveSpan = Number.isFinite(rawSpan) && rawSpan > 0
      ? rawSpan
      : (this._diag.currentSpan > 0 ? this._diag.currentSpan : 135);
    const safeFocusX = Number.isFinite(focusX) ? focusX : 0;
    const safeFocusZ = Number.isFinite(focusZ) ? focusZ : 0;
    const prevLastTime = this._lodScratch.lastTimeSec;
    const baseTime = Number.isFinite(timeSec)
      ? timeSec
      : (Number.isFinite(prevLastTime) ? prevLastTime : 0);
    const safeTimeSec = baseTime >= prevLastTime ? baseTime : prevLastTime;
    const simTimeSec = Number.isFinite(state.simTimeSec) ? state.simTimeSec : safeTimeSec;
    const alpha = Number.isFinite(interpAlpha) ? clamp(interpAlpha, 0, 1) : 1.0;
    const oneMinusAlpha = 1 - alpha;
    const kinDt = this._lastKinematicsTimeSec >= 0 ? Math.max(0, safeTimeSec - this._lastKinematicsTimeSec) : 0;
    this._lastKinematicsTimeSec = safeTimeSec;
    if (kinDt > 0 && this._flingCount > 0) {
      this._stepFlingKinematics(kinDt, state);
    }
    this._farTimeUniform.value = simTimeSec;
    setZombieShaderTime(simTimeSec);
    if (this._farImpostorUniforms) this._farImpostorUniforms.uCameraSpan.value = effectiveSpan;

    // 1) 提取 6 个视锥平面到 Float32Array（零临时 Vector3）
    camera.updateMatrixWorld();
    this._projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._projScreenMatrix);
    const planes = this._frustum.planes;
    const fp = this._frustumPlanes;
    for (let p = 0; p < 6; p++) {
      const pl = planes[p];
      const o = p * 4;
      fp[o] = pl.normal.x;
      fp[o + 1] = pl.normal.y;
      fp[o + 2] = pl.normal.z;
      fp[o + 3] = pl.constant;
    }

    // 2) 先执行 Math.fround 量化算出精确 Float32 绘制坐标 (qx, qy, qz)，再以同一 Float32 坐标执行视锥裁剪与同源迷雾查询
    const count = Math.max(0, Math.min(this.config.capacity, state.count | 0));
    const sx = state.x;
    const sy = state.y;
    const sz = state.z;
    const spx = state.prevX;
    const spy = state.prevY;
    const spz = state.prevZ;
    const sYaw = state.yaw;
    const sScale = state.scale;
    const sRole = state.roleIdx;
    const sFlags = state.flags;
    const sId = state.id;
    const sClip = state.clipCode;
    const sClipSince = state.clipSinceTick;
    const sStateSince = state.stateSinceTick;
    const sStateUntil = state.stateUntilTick;
    const sBehavior = state.state;
    const currentTick = state.tick | 0;
    const sPhase = state.phase;
    const sHit = state.hitFlash;
    const sClusterId = state.clusterId;
    const visMask = this._visibleMask;
    const drawX = this._drawX;
    const drawY = this._drawY;
    const drawZ = this._drawZ;

    const useFog = !this.fogRevealOverride && Boolean(fogSnapshot && fogSnapshot.enabled && fogSnapshot.currRGBA && fogSnapshot.width >= 2 && fogSnapshot.height >= 2);
    const fogRGBA = useFog ? fogSnapshot.currRGBA : null;
    const fw = useFog ? fogSnapshot.width : 0;
    const fh = useFog ? fogSnapshot.height : 0;
    const b = useFog ? (fogSnapshot.bounds || AIRBASE_BOUNDS) : AIRBASE_BOUNDS;
    const bMinX = b.minX ?? -4425;
    const bMinZ = b.minZ ?? -4150;
    const fogSpanX = Math.max(1, (b.maxX ?? 4575) - bMinX);
    const fogSpanZ = Math.max(1, (b.maxZ ?? 4850) - bMinZ);

    // 同步底纹片元阶段迷雾裁剪纹理（10Hz 随 gridVersion 按需更新）
    this._syncFootprintFogTexture(useFog, fogSnapshot);

    let fogFiltered = 0;
    let frustumCulled = 0;
    let nonFiniteSkipped = 0;
    const gibHiddenId = this._gibHiddenId;
    const popHideAtSec = this._popHideAtSec;
    const blastCorpseId = this._blastCorpseId;
    const blastCorpseAtSec = this._blastCorpseAtSec;
    const blastCorpseSlideX = this._blastCorpseSlideX;
    const blastCorpseSlideZ = this._blastCorpseSlideZ;
    const flingLookup = this._flingLookup;
    const flingOffX = this._flingOffX;
    const flingOffY = this._flingOffY;
    const flingOffZ = this._flingOffZ;

    for (let i = 0; i < count; i++) {
      const fl = sFlags[i];
      if ((fl & ACTIVE_FLAG) === 0) {
        visMask[i] = 0;
        continue;
      }
      // 重型爆炸中/外圈放射状倒伏尸体（_blastCorpseId）保留渲染直至权威 corpseTtlTicks 沉地回收；
      // 爆心气化/直击爆散仍按波前到达时刻即刻隐藏（由血块/飞尸接管）
      let isBlastCorpse = false;
      if ((fl & ALIVE_FLAG) === 0 && (fl & DYING_FLAG) !== 0) {
        const eid = sId[i] >>> 0;
        if (sHit[i] < -1.0) {
          // SCAV-157：火杀/过火烧融尸体绕过瞬隐剔除，完整保留倒伏->塌陷->焦蚀融解全过程
        } else if (blastCorpseId[i] === eid && eid !== 0) {
          isBlastCorpse = true;
        } else if (gibHiddenId[i] === eid && eid !== 0) {
          if (popHideAtSec[i] <= 0 || safeTimeSec >= popHideAtSec[i]) {
            visMask[i] = 0;
            continue;
          }
        } else if ((currentTick - sStateSince[i]) * FIXED_DT >= 0.26) {
          visMask[i] = 0;
          continue;
        }
      }
      const x1 = sx[i];
      const y1 = sy[i];
      const z1 = sz[i];
      const role = sRole[i];
      if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(z1) || role >= ROLE_COUNT) {
        visMask[i] = 0;
        nonFiniteSkipped++;
        continue;
      }
      const x0 = Number.isFinite(spx[i]) ? spx[i] : x1;
      const y0 = Number.isFinite(spy[i]) ? spy[i] : y1;
      const z0 = Number.isFinite(spz[i]) ? spz[i] : z1;
      // 叠加实时抛飞位移或放射倒伏贴地滑行位移（均严格先 fround 后做视锥与迷雾判定）
      let fx = 0, fy = 0, fz = 0;
      const fIdx = flingLookup[i];
      if (fIdx >= 0 && (fl & ALIVE_FLAG) === 0) {
        fx = flingOffX[fIdx];
        fy = flingOffY[fIdx];
        fz = flingOffZ[fIdx];
      } else if (isBlastCorpse) {
        const elapsed = safeTimeSec - blastCorpseAtSec[i];
        if (elapsed > 0) {
          const slideT = 1.0 - Math.exp(-elapsed * 7.5);
          fx = blastCorpseSlideX[i] * slideT;
          fz = blastCorpseSlideZ[i] * slideT;
        }
      }
      // 严格先执行 Float32 量化，确保迷雾判定、LOD 分级与写入 GPU Float32Array 矩阵使用完全一致的坐标比特
      const qx = Math.fround(oneMinusAlpha * x0 + alpha * x1 + fx);
      const qy = Math.fround(oneMinusAlpha * y0 + alpha * y1 + fy);
      const qz = Math.fround(oneMinusAlpha * z0 + alpha * z1 + fz);
      if (!Number.isFinite(qx) || !Number.isFinite(qy) || !Number.isFinite(qz)) {
        visMask[i] = 0;
        nonFiniteSkipped++;
        continue;
      }
      drawX[i] = qx;
      drawY[i] = qy;
      drawZ[i] = qz;

      const cullY = qy + 1.0;
      if (
        fp[0] * qx + fp[1] * cullY + fp[2] * qz + fp[3] < -FRUSTUM_MARGIN_M ||
        fp[4] * qx + fp[5] * cullY + fp[6] * qz + fp[7] < -FRUSTUM_MARGIN_M ||
        fp[8] * qx + fp[9] * cullY + fp[10] * qz + fp[11] < -FRUSTUM_MARGIN_M ||
        fp[12] * qx + fp[13] * cullY + fp[14] * qz + fp[15] < -FRUSTUM_MARGIN_M ||
        fp[16] * qx + fp[17] * cullY + fp[18] * qz + fp[19] < -FRUSTUM_MARGIN_M ||
        fp[20] * qx + fp[21] * cullY + fp[22] * qz + fp[23] < -FRUSTUM_MARGIN_M
      ) {
        visMask[i] = 0;
        frustumCulled++;
        continue;
      }

      if (useFog) {
        const visible = sampleFogVisibleExact(
          qx, qz, (fl & IN_COVER_FLAG) !== 0,
          fogRGBA, fw, fh, bMinX, bMinZ, fogSpanX, fogSpanZ,
        );
        if (!visible) {
          visMask[i] = 0;
          fogFiltered++;
          continue;
        }
      }
      visMask[i] = 1;
    }

    // 3) 10Hz 簇级小地图失联幽灵联动（不可见期严格冻结元数据）
    this._syncClusterFogContacts(
      clusters, fogSnapshot, useFog, fogRGBA, fw, fh, bMinX, bMinZ, fogSpanX, fogSpanZ, syncFogEnemies, safeTimeSec,
    );

    // 4) 调用 SCAV-32 权威滞回分级函数（输入严格为同源 Float32 绘制坐标 drawX / drawZ）
    const lodInput = this._lodInput;
    lodInput.count = count;
    lodInput.id = state.id;
    lodInput.x = drawX;
    lodInput.z = drawZ;
    lodInput.roleIdx = sRole;
    lodInput.flags = sFlags;
    lodInput.visibleMask = visMask;
    lodInput.span = effectiveSpan;
    lodInput.focusX = safeFocusX;
    lodInput.focusZ = safeFocusZ;
    lodInput.timeSec = safeTimeSec;

    const lodOut = assignHordeLodTiers(this.config, lodInput, this._lodOut, this._lodScratch);
    const requestedLod1Mask = lodOut.activeLod1RoleMask;
    this._syncRoleDetailLeases(requestedLod1Mask);

    // 5) 统计实际可用 LOD1 批次与租约状态（单角色永不同时绘 LOD1 与 LOD2，在途继续绘 LOD2 零空窗）
    let loadedLod1Mask = 0;
    let activeLod1Leases = 0;
    let loadingLod1Count = 0;
    const roleWriteCounts = this._roleWriteCounts;
    roleWriteCounts.fill(0);

    for (let r = 0; r < ROLE_COUNT; r++) {
      const slot = this.roleSlots[r];
      if (slot.detailLease) activeLod1Leases++;
      if (slot.detailState === 'loading') loadingLod1Count++;
      if ((requestedLod1Mask & (1 << r)) !== 0 && slot.detailBatch) {
        loadedLod1Mask |= (1 << r);
      }
    }

    // 6) 单遍零分配写入近个体与远替身实例缓冲，同时按完整 clusterId 仅对可见远替身聚合底纹包络
    const NEAR_LOD1 = HORDE_LOD.NEAR_LOD1;
    const NEAR_LOD2 = HORDE_LOD.NEAR_LOD2;
    const CULLED = HORDE_LOD.CULLED;
    const tiers = lodOut.lodTier;

    // SCAV-56：写入前按本帧实际需求分层扩容近个体 / 远替身 / 接触软影，扩容后热路径保持零分配
    if (lodOut.nearLod1Count + lodOut.nearLod2Count > 0) {
      const roleNeeded = this._roleNeededCounts;
      roleNeeded.fill(0);
      for (let i = 0; i < count; i++) {
        const t = tiers[i];
        if (t === NEAR_LOD1 || t === NEAR_LOD2) roleNeeded[sRole[i]]++;
      }
      for (let r = 0; r < ROLE_COUNT; r++) {
        const need = roleNeeded[r];
        if (need <= 0) continue;
        const slot = this.roleSlots[r];
        const useDetail = (loadedLod1Mask & (1 << r)) !== 0 && slot.detailBatch !== null;
        if (useDetail && slot.detailBatch.capacity < need) {
          this._growRoleBatch(slot, 'detailBatch', need);
        } else if (!useDetail && slot.coreBatch && slot.coreBatch.capacity < need) {
          this._growRoleBatch(slot, 'coreBatch', need);
        }
      }
    }
    const farNeed = this.assetStatus === 'ready' ? lodOut.farImpostorCount : lodOut.visibleAuthoritativeCount;
    if (farNeed > this._farSilhouetteCapacity) {
      this._ensureFarSilhouetteCapacity(farNeed);
    }
    if (lodOut.visibleAuthoritativeCount > this._contactShadowCapacity) {
      this._ensureContactShadowCapacity(lodOut.visibleAuthoritativeCount);
    }

    const farMesh = this.farSilhouetteMesh;
    const farCap = this._farSilhouetteCapacity;
    const farMatArr = farMesh.instanceMatrix.array;
    const farColArr = farMesh.instanceColor.array;
    const farPhaseArr = this._farSilhouettePhase;
    const farFreqArr = this._farSilhouetteFreq;
    const farRoleArr = this._farSilhouetteRole;
    const farHitArr = this._farSilhouetteHit;
    const shadowMesh = this.contactShadowMesh;
    const shadowCap = this._contactShadowCapacity;
    const shadowMatArr = shadowMesh ? shadowMesh.instanceMatrix.array : null;
    const shadowAlphaArr = this._contactShadowAlpha;
    const shadowSpanScale = clamp(1.0 - (effectiveSpan - 340) / 300, 0.42, 1.0);
    let actualContactShadows = 0;

    const animSlotId = this._animSlotId;
    const animCurClip = this._animCurClip;
    const animPrevClip = this._animPrevClip;
    const animPrevSampleSec = this._animPrevSampleSec;
    const animLastSampleSec = this._animLastSampleSec;
    const animBlendStartSec = this._animBlendStartSec;
    const animBlendDurSec = this._animBlendDurSec;
    const animLastSeenTick = this._animLastSeenTick;
    const animSpeedScale = this._animSpeedScale;
    const animAttackDelay = this._animAttackDelay;
    const animDeathDelay = this._animDeathDelay;
    const animFarFreqScale = this._animFarFreqScale;
    const animProfileScratch = this._animProfileScratch;
    let activeAnimBlendCount = 0;

    // 重置完整 ID 底纹聚合桶（O(used) 精准清零直查表，零分配）
    const prevFpUsed = this._fpUsedBuckets;
    const fpDirect = this._fpDirectLookup;
    const fpIds = this._fpClusterIds;
    for (let b = 0; b < prevFpUsed; b++) {
      const cid = fpIds[b];
      if (cid >= 0 && cid < MAX_CLUSTERS) fpDirect[cid] = -1;
    }
    this._fpUsedBuckets = 0;
    const fpCount = this._fpCount;
    const fpSumX = this._fpSumX;
    const fpSumZ = this._fpSumZ;
    const fpMinX = this._fpMinX;
    const fpMaxX = this._fpMaxX;
    const fpMinZ = this._fpMinZ;
    const fpMaxZ = this._fpMaxZ;

    const cachedPoseRows = this._cachedPoseRows;
    const cachedPoseClip = this._cachedPoseClip;
    const cachedPoseId = this._cachedPoseId;
    const staggerLod2Pose = (lodOut.nearLod1Count + lodOut.nearLod2Count) > 900;
    const poseParity = this._diag.syncCount & 1;

    let actualNearLod1 = 0;
    let actualNearLod2 = 0;
    let actualFarImpostor = 0;

    for (let i = 0; i < count; i++) {
      const tier = tiers[i];
      if (tier === CULLED) continue;

      const fl = sFlags[i];
      const isAlive = (fl & ALIVE_FLAG) !== 0;
      const isDyingCorpse = !isAlive && (fl & DYING_FLAG) !== 0;
      const roleIdx = sRole[i];
      const roleSpec = HORDE_ROLE_TABLE[roleIdx];
      const px = drawX[i];
      const py = drawY[i];
      const pz = drawZ[i];

      // 全视距按完整 clusterId 聚合所有实时可见活体成员（供战术小地图与高空 2D 标绘同源消费，严格零迷雾泄露）
      if (isAlive) {
        const bucket = this._findOrAllocFootprintBucket(sClusterId[i]);
        if (bucket >= 0) {
          const prevCnt = fpCount[bucket];
          if (prevCnt === 0) {
            fpSumX[bucket] = px;
            fpSumZ[bucket] = pz;
            fpMinX[bucket] = px;
            fpMaxX[bucket] = px;
            fpMinZ[bucket] = pz;
            fpMaxZ[bucket] = pz;
          } else {
            fpSumX[bucket] += px;
            fpSumZ[bucket] += pz;
            if (px < fpMinX[bucket]) fpMinX[bucket] = px;
            if (px > fpMaxX[bucket]) fpMaxX[bucket] = px;
            if (pz < fpMinZ[bucket]) fpMinZ[bucket] = pz;
            if (pz > fpMaxZ[bucket]) fpMaxZ[bucket] = pz;
          }
          fpCount[bucket] = prevCnt + 1;
          if ((fl & HORDE_ENTITY_FLAGS.AGGRO) !== 0) this._fpAggro[bucket] = 1;
        }
      }
      const entityId = sId[i] >>> 0;
      const isRadialBlastCorpse = isDyingCorpse && entityId !== 0 && blastCorpseId[i] === entityId;
      const blastCorpseElapsed = isRadialBlastCorpse ? (safeTimeSec - blastCorpseAtSec[i]) : 0;
      const yaw = (isRadialBlastCorpse && blastCorpseElapsed >= 0)
        ? this._blastCorpseYaw[i]
        : (Number.isFinite(sYaw[i]) ? sYaw[i] : 0);
      const cy = Math.cos(yaw);
      const syaw = Math.sin(yaw);
      // Float32 Scale 溢出守卫：安全钳制并 fround，彻底杜绝超大 scale 溢出为 Infinity
      const rawScale = sScale[i];
      const indScale = Number.isFinite(rawScale) && rawScale > 0
        ? Math.fround(clamp(rawScale, SCALE_MIN, SCALE_MAX))
        : 1.0;
      const phase = Number.isFinite(sPhase[i]) ? sPhase[i] : 0;
      const hitVal = Number.isFinite(sHit[i]) ? clamp(sHit[i], 0, 1) : 0;
      const resolvedCode = resolveRoleClipCode(roleIdx, sClip[i]);

      // 零分配维护槽位确定性错相档案与跨剪辑平滑混合状态
      const seenGap = currentTick - animLastSeenTick[i];
      if (animSlotId[i] !== entityId) {
        computeInstanceAnimProfile(entityId, roleIdx, animProfileScratch);
        animSlotId[i] = entityId;
        animSpeedScale[i] = animProfileScratch.speedScale;
        animAttackDelay[i] = animProfileScratch.attackDelaySec;
        animDeathDelay[i] = animProfileScratch.deathDelaySec;
        animFarFreqScale[i] = animProfileScratch.farFreqScale;
        animCurClip[i] = resolvedCode;
        animPrevClip[i] = resolvedCode;
        animBlendDurSec[i] = 0;
        animLastSampleSec[i] = 0;
      } else if (seenGap > 10 || seenGap < 0) {
        animCurClip[i] = resolvedCode;
        animPrevClip[i] = resolvedCode;
        animBlendDurSec[i] = 0;
      } else if (animCurClip[i] !== resolvedCode) {
        const prevCode = animCurClip[i];
        const blendDur = resolveClipCrossfadeSec(prevCode, resolvedCode);
        animCurClip[i] = resolvedCode;
        if (blendDur > 0) {
          animPrevClip[i] = prevCode;
          animPrevSampleSec[i] = animLastSampleSec[i];
          animBlendStartSec[i] = simTimeSec;
          animBlendDurSec[i] = blendDur;
          this._animCrossfadeTransitions++;
        } else {
          animPrevClip[i] = resolvedCode;
          animBlendDurSec[i] = 0;
        }
      }
      animLastSeenTick[i] = currentTick;

      let sinkEase = 0;
      if (isDyingCorpse) {
        const sinceTick = sStateSince[i];
        const rawUntil = sStateUntil[i];
        const untilTick = rawUntil > sinceTick ? rawUntil : (sinceTick + CORPSE_DEFAULT_TTL_TICKS);
        const remSec = (untilTick - currentTick) * FIXED_DT;
        if (remSec < CORPSE_SINK_WINDOW_SEC) {
          const sinkU = clamp(1 - remSec / CORPSE_SINK_WINDOW_SEC, 0, 1);
          sinkEase = sinkU * sinkU * (3 - 2 * sinkU);
        }
      }

      let drewNear = false;
      const recoilEnd = this._recoilUntilSec[i];
      const recoilStart = this._recoilStartSec[i];
      let leanX = 0;
      let leanZ = 0;
      if (recoilEnd > safeTimeSec && safeTimeSec >= recoilStart) {
        const rDur = Math.max(0.05, this._recoilDurSec[i] || HIT_RECOIL_WINDOW_SEC);
        const remFrac = clamp((recoilEnd - safeTimeSec) / rDur, 0, 1);
        const spring = isDyingCorpse
          ? (1.0 - remFrac) * this._recoilAmp[i] * 1.35
          : Math.sin(remFrac * Math.PI) * this._recoilAmp[i];
        leanX = this._recoilDirX[i] * spring;
        leanZ = this._recoilDirZ[i] * spring;
      }
      if (tier === NEAR_LOD1 || tier === NEAR_LOD2) {
        const slot = this.roleSlots[roleIdx];
        const useDetail = (loadedLod1Mask & (1 << roleIdx)) !== 0 && slot.detailBatch !== null;
        const batch = useDetail ? slot.detailBatch : slot.coreBatch;
        if (batch && roleWriteCounts[roleIdx] < batch.capacity) {
          const dst = roleWriteCounts[roleIdx]++;
          const matArr = batch.mesh.instanceMatrix.array;
          const mOff = dst * 16;
          const isMeltingCorpse = isDyingCorpse && hitVal < -1.0;
          const meltU = isMeltingCorpse ? clamp(-(hitVal + 1.0), 0, 1) : 0;
          const meltP = isMeltingCorpse ? clamp((meltU - 0.20) / 0.80, 0, 1) : 0;
          const meltEase = meltP * meltP * (3 - 2 * meltP);
          const nearScaleXZ = isMeltingCorpse ? indScale * (1 + meltEase * 0.32) : indScale;
          const nearScaleY = isMeltingCorpse ? indScale * Math.max(0.08, 1 - meltEase * 0.92) : (isDyingCorpse ? indScale * (1 - sinkEase * 0.45) : indScale);
          const nearPosY = isMeltingCorpse ? (py - meltEase * (roleSpec.heightM * 0.08)) : (isDyingCorpse ? (py - sinkEase * (roleSpec.heightM * 0.42)) : py);
          matArr[mOff] = cy * nearScaleXZ; matArr[mOff + 1] = 0; matArr[mOff + 2] = -syaw * nearScaleXZ; matArr[mOff + 3] = 0;
          matArr[mOff + 4] = leanX * nearScaleY; matArr[mOff + 5] = nearScaleY; matArr[mOff + 6] = leanZ * nearScaleY; matArr[mOff + 7] = 0;
          matArr[mOff + 8] = syaw * nearScaleXZ; matArr[mOff + 9] = 0; matArr[mOff + 10] = cy * nearScaleXZ; matArr[mOff + 11] = 0;
          matArr[mOff + 12] = px; matArr[mOff + 13] = nearPosY; matArr[mOff + 14] = pz; matArr[mOff + 15] = 1;

          const clip = slot.clips[resolvedCode] || slot.clips[0];
          const pOff = dst * 4;
          const prevArr = batch.prevPoseRows.array;
          const bDur = animBlendDurSec[i];
          const cOff3 = i * 3;
          const dOff3 = dst * 3;
          const canReuseLod2Pose = staggerLod2Pose && !useDetail && bDur <= 0 && resolvedCode !== CLIP_DEATH &&
            ((i & 1) !== poseParity) && cachedPoseId[i] === entityId && cachedPoseClip[i] === resolvedCode;

          if (canReuseLod2Pose) {
            const pr = batch.poseRows.array;
            pr[dOff3] = cachedPoseRows[cOff3];
            pr[dOff3 + 1] = cachedPoseRows[cOff3 + 1];
            pr[dOff3 + 2] = cachedPoseRows[cOff3 + 2];
            prevArr[pOff] = 0;
            prevArr[pOff + 1] = 0;
            prevArr[pOff + 2] = 0;
            prevArr[pOff + 3] = 0;
          } else {
            const speedScale = animSpeedScale[i];
            let rawElapsed = simTimeSec - sClipSince[i] * FIXED_DT;
            if (!Number.isFinite(rawElapsed) || rawElapsed < 0) rawElapsed = 0;

            let sampleTime = 0;
            let staggerHold = false;
            if (resolvedCode === CLIP_DEATH) {
              if (isRadialBlastCorpse) {
                // 航弹/重炮中/外圈倒伏尸体：波前抵达前短暂立姿，波前扫过瞬间 2.8× 迅猛拍平落地定格
                if (blastCorpseElapsed < 0) {
                  sampleTime = 0;
                  staggerHold = true;
                } else {
                  sampleTime = blastCorpseElapsed * 2.8;
                }
              } else if (isMeltingCorpse) {
                sampleTime = rawElapsed * Math.max(1.55, speedScale);
              } else {
                const dDelay = animDeathDelay[i];
                if (rawElapsed < dDelay) {
                  sampleTime = 0;
                  staggerHold = true;
                } else {
                  sampleTime = (rawElapsed - dDelay) * speedScale;
                }
              }
            } else if (resolvedCode === CLIP_ATTACK) {
              const aDelay = animAttackDelay[i];
              if (rawElapsed < aDelay) {
                sampleTime = 0;
                staggerHold = true;
              } else {
                const atkElapsed = (rawElapsed - aDelay) * speedScale;
                sampleTime = clip.loop ? (atkElapsed + phase * 0.25 * clip.duration) : atkElapsed;
              }
            } else if (clip.loop) {
              sampleTime = simTimeSec * speedScale + phase * clip.duration;
            } else {
              sampleTime = rawElapsed * speedScale;
            }

            const pr = batch.poseRows.array;
            writeClipSample(clip, sampleTime, pr, dOff3);
            cachedPoseRows[cOff3] = pr[dOff3];
            cachedPoseRows[cOff3 + 1] = pr[dOff3 + 1];
            cachedPoseRows[cOff3 + 2] = pr[dOff3 + 2];
            cachedPoseClip[i] = resolvedCode;
            cachedPoseId[i] = entityId;
            animLastSampleSec[i] = sampleTime;

            let blendW = 0;
            if (bDur > 0) {
              const bElapsed = simTimeSec - animBlendStartSec[i];
              if (staggerHold) {
                blendW = 0.92;
              } else if (bElapsed < bDur) {
                const u = clamp(bElapsed / bDur, 0, 1);
                const smooth = u * u * (3 - 2 * u);
                blendW = 1 - smooth;
              } else {
                animBlendDurSec[i] = 0;
                blendW = 0;
              }
            }
            if (blendW > 0.001) {
              const prevClip = slot.clips[animPrevClip[i]] || clip;
              writeClipSample(prevClip, animPrevSampleSec[i], prevArr, pOff);
              prevArr[pOff + 3] = blendW;
              activeAnimBlendCount++;
            } else {
              prevArr[pOff] = 0;
              prevArr[pOff + 1] = 0;
              prevArr[pOff + 2] = 0;
              prevArr[pOff + 3] = 0;
            }
          }
          batch.hitFlash.array[dst] = hitVal;
          batch.zombieShade.array[dst] = (((entityId * 1103515245) >>> 24) / 127.5) - 1.0;

          if (useDetail) actualNearLod1++;
          else actualNearLod2++;
          drewNear = true;
        }
      }

      if (!drewNear) {
        // 远替身剪影：严格按归一化单位几何体 × baseRadiusM/baseHeightM × restScale × scale[i]（无额外畸变倍率）
        if (actualFarImpostor < farCap) {
          const mul = roleSpec.restScale * indScale;
          let rScale = Math.fround(roleSpec.baseRadiusM * mul);
          let hScale = Math.fround(roleSpec.baseHeightM * mul);
          if (!Number.isFinite(rScale) || rScale <= 0) rScale = roleSpec.radiusM;
          if (!Number.isFinite(hScale) || hScale <= 0) hScale = roleSpec.heightM;
          const mOff = actualFarImpostor * 16;
          const cOff = actualFarImpostor * 3;
          const rOff = roleIdx * 3;
          const farTone = this._farToneScale;
          // 确定性暗灰褐个体微扰（±12%）并联动当前丧尸材质压暗档位，消除近暗远亮断层
          const shadeVar = (0.78 + ((entityId * 1103515245 >>> 24) / 255) * 0.22) * farTone;

          if (isDyingCorpse && (!isRadialBlastCorpse || blastCorpseElapsed >= 0)) {
            // 倒地尸体贴平矩阵：放射倒伏体在波前扫过后的 0.18s 内顺次由 0° 拍平至 84°（避免一帧凭空卧倒）
            const isMeltFar = hitVal < -1.0;
            const meltF = isMeltFar ? clamp(-(hitVal + 1.0), 0, 1) : 0;
            const meltFP = isMeltFar ? clamp((meltF - 0.20) / 0.80, 0, 1) : 0;
            const meltFEase = meltFP * meltFP * (3 - 2 * meltFP);
            const fallProg = isRadialBlastCorpse ? clamp(blastCorpseElapsed / 0.18, 0, 1) : (isMeltFar ? clamp(meltF / 0.22, 0, 1) : 1.0);
            const fallEase = fallProg * (2.0 - fallProg);
            const tiltRad = fallEase * 1.46607657;
            const sinTilt = fallProg >= 1.0 ? CORPSE_SIN_TILT : Math.sin(tiltRad);
            const cosTilt = fallProg >= 1.0 ? CORPSE_COS_TILT : Math.cos(tiltRad);
            const rMelt = isMeltFar ? rScale * (1 + meltFEase * 0.32) : rScale;
            const lenScale = hScale * (1.0 - 0.12 * fallEase) * (isMeltFar ? (1 + meltFEase * 0.14) : 1);
            const yCompress = isMeltFar ? Math.max(0.08, 1 - meltFEase * 0.92) : (1 - sinkEase * 0.45);
            const thickScale = rScale * (1.0 - 0.56 * fallEase) * yCompress;
            const corpsePosY = isMeltFar ? (py + 0.04 * (1 - meltFEase)) : (py + 0.05 * fallEase - sinkEase * (roleSpec.heightM * 0.42));
            farMatArr[mOff] = cy * rMelt; farMatArr[mOff + 1] = 0; farMatArr[mOff + 2] = -syaw * rMelt; farMatArr[mOff + 3] = 0;
            farMatArr[mOff + 4] = syaw * sinTilt * lenScale; farMatArr[mOff + 5] = cosTilt * lenScale * yCompress; farMatArr[mOff + 6] = cy * sinTilt * lenScale; farMatArr[mOff + 7] = 0;
            farMatArr[mOff + 8] = syaw * cosTilt * thickScale; farMatArr[mOff + 9] = -sinTilt * thickScale; farMatArr[mOff + 10] = cy * cosTilt * thickScale; farMatArr[mOff + 11] = 0;
            farMatArr[mOff + 12] = px; farMatArr[mOff + 13] = corpsePosY; farMatArr[mOff + 14] = pz; farMatArr[mOff + 15] = 1;
            const corpseTone = 0.56 * farTone;
            farColArr[cOff] = ROLE_IMPOSTOR_RGB[rOff] * corpseTone; farColArr[cOff + 1] = ROLE_IMPOSTOR_RGB[rOff + 1] * corpseTone; farColArr[cOff + 2] = ROLE_IMPOSTOR_RGB[rOff + 2] * corpseTone;
            farPhaseArr[actualFarImpostor] = -1.0; farFreqArr[actualFarImpostor] = 0.0;
            farRoleArr[actualFarImpostor] = roleIdx < 7 ? roleIdx : (roleIdx % 7);
            farHitArr[actualFarImpostor] = hitVal < 0 ? hitVal : 0.0;
          } else {
            farMatArr[mOff] = cy * rScale;
            farMatArr[mOff + 1] = 0;
            farMatArr[mOff + 2] = -syaw * rScale;
            farMatArr[mOff + 3] = 0;
            farMatArr[mOff + 4] = 0;
            farMatArr[mOff + 5] = hScale;
            farMatArr[mOff + 6] = 0;
            farMatArr[mOff + 7] = 0;
            farMatArr[mOff + 8] = syaw * rScale;
            farMatArr[mOff + 9] = 0;
            farMatArr[mOff + 10] = cy * rScale;
            farMatArr[mOff + 11] = 0;
            farMatArr[mOff + 12] = px;
            farMatArr[mOff + 13] = py;
            farMatArr[mOff + 14] = pz;
            farMatArr[mOff + 15] = 1;

            if (hitVal > 0.05) {
              const mixT = hitVal * 0.65;
              const invMixT = 1 - mixT;
              farColArr[cOff] = ROLE_IMPOSTOR_RGB[rOff] * shadeVar * invMixT + 0.85 * mixT;
              farColArr[cOff + 1] = ROLE_IMPOSTOR_RGB[rOff + 1] * shadeVar * invMixT + 0.36 * mixT;
              farColArr[cOff + 2] = ROLE_IMPOSTOR_RGB[rOff + 2] * shadeVar * invMixT + 0.20 * mixT;
            } else {
              farColArr[cOff] = ROLE_IMPOSTOR_RGB[rOff] * shadeVar;
              farColArr[cOff + 1] = ROLE_IMPOSTOR_RGB[rOff + 1] * shadeVar;
              farColArr[cOff + 2] = ROLE_IMPOSTOR_RGB[rOff + 2] * shadeVar;
            }
            farPhaseArr[actualFarImpostor] = phase * 6.2831853 + (entityId & 31) * 0.19;
            const beh = sBehavior ? sBehavior[i] : 0;
            const baseFreq = resolvedCode === CLIP_IDLE
              ? 1.35
              : (resolvedCode === CLIP_ATTACK || beh === HORDE_STATES.CHASE ? 6.6 : 5.2);
            farFreqArr[actualFarImpostor] = baseFreq * animFarFreqScale[i];
            farRoleArr[actualFarImpostor] = (resolvedCode === CLIP_IDLE && roleIdx === 0) ? 7 : (roleIdx < 7 ? roleIdx : (roleIdx % 7));
            farHitArr[actualFarImpostor] = hitVal;
          }
          actualFarImpostor++;
        }
      }

      // 1 DC 共享实例化贴地接触软影（已通过视锥+同源迷雾过滤，零迷雾泄露；近远统一透明度防过渡跳变）
      if (shadowMatArr && actualContactShadows < shadowCap) {
        const sAlpha = isDyingCorpse
          ? (0.30 * (1 - sinkEase) * shadowSpanScale)
          : (0.52 * shadowSpanScale);
        if (sAlpha > 0.02) {
          const sOff = actualContactShadows * 16;
          const baseFootR = Math.max(0.52, roleSpec.radiusM * indScale * 2.55);
          const rx = isDyingCorpse ? baseFootR * 0.92 : baseFootR;
          const rz = isDyingCorpse ? Math.max(rx, roleSpec.heightM * indScale * 0.56) : baseFootR * 1.18;
          const ox = isDyingCorpse ? syaw * (rz * 0.35) : 0.16 * indScale;
          const oz = isDyingCorpse ? cy * (rz * 0.35) : 0.22 * indScale;
          // 接触影会偏离可见实体。在掠扫边缘按实际提交的浮点坐标再查一次，避免影心越界。
          const sx = Math.fround(px + ox), sz = Math.fround(pz + oz);
          if (useFog && !sampleFogVisibleExact(sx, sz, false, fogRGBA, fw, fh, bMinX, bMinZ, fogSpanX, fogSpanZ)) continue;
          shadowMatArr[sOff] = cy * rx;
          shadowMatArr[sOff + 1] = 0;
          shadowMatArr[sOff + 2] = -syaw * rx;
          shadowMatArr[sOff + 3] = 0;
          shadowMatArr[sOff + 4] = 0;
          shadowMatArr[sOff + 5] = 1;
          shadowMatArr[sOff + 6] = 0;
          shadowMatArr[sOff + 7] = 0;
          shadowMatArr[sOff + 8] = syaw * rz;
          shadowMatArr[sOff + 9] = 0;
          shadowMatArr[sOff + 10] = cy * rz;
          shadowMatArr[sOff + 11] = 0;
          shadowMatArr[sOff + 12] = sx; shadowMatArr[sOff + 13] = py + 0.045;
          shadowMatArr[sOff + 14] = sz; shadowMatArr[sOff + 15] = 1;
          shadowAlphaArr[actualContactShadows] = sAlpha;
          actualContactShadows++;
        }
      }
    }
    // 7) 提交近个体批次可见性与精准区间上传（仅上传前 cnt 槽，严格保证单角色 ≤ 1 DC）
    let nearActiveDC = 0;
    for (let r = 0; r < ROLE_COUNT; r++) {
      const slot = this.roleSlots[r];
      const cnt = roleWriteCounts[r];
      const useDetail = (loadedLod1Mask & (1 << r)) !== 0 && slot.detailBatch !== null;
      if (slot.coreBatch) {
        const showCore = !useDetail && cnt > 0;
        slot.coreBatch.mesh.count = showCore ? cnt : 0;
        slot.coreBatch.mesh.visible = showCore;
        if (showCore) {
          markAttrUploadRange(slot.coreBatch.mesh.instanceMatrix, cnt);
          markAttrUploadRange(slot.coreBatch.poseRows, cnt);
          markAttrUploadRange(slot.coreBatch.prevPoseRows, cnt);
          markAttrUploadRange(slot.coreBatch.hitFlash, cnt);
          markAttrUploadRange(slot.coreBatch.zombieShade, cnt);
          nearActiveDC++;
        }
      }
      if (slot.detailBatch) {
        const showDetail = useDetail && cnt > 0;
        slot.detailBatch.mesh.count = showDetail ? cnt : 0;
        slot.detailBatch.mesh.visible = showDetail;
        if (showDetail) {
          markAttrUploadRange(slot.detailBatch.mesh.instanceMatrix, cnt);
          markAttrUploadRange(slot.detailBatch.poseRows, cnt);
          markAttrUploadRange(slot.detailBatch.prevPoseRows, cnt);
          markAttrUploadRange(slot.detailBatch.hitFlash, cnt);
          markAttrUploadRange(slot.detailBatch.zombieShade, cnt);
          nearActiveDC++;
        }
      }
    }

    // 8) 提交远替身 DC #1 与 1 DC 共享接触软影（精准区间上传，大幅降低 GPU 总线带宽）
    farMesh.count = actualFarImpostor;
    farMesh.visible = actualFarImpostor > 0;
    if (actualFarImpostor > 0) {
      // SCAV-56：仅当实际绘制远替身时才首次异步懒加载 21.34 MiB 8 向动画图集
      this._ensureFarImpostorAtlas();
      markAttrUploadRange(farMesh.instanceMatrix, actualFarImpostor);
      markAttrUploadRange(farMesh.instanceColor, actualFarImpostor);
      markAttrUploadRange(this._farSilhouettePhaseAttr, actualFarImpostor);
      markAttrUploadRange(this._farSilhouetteFreqAttr, actualFarImpostor);
      markAttrUploadRange(this._farSilhouetteRoleAttr, actualFarImpostor);
      markAttrUploadRange(this._farSilhouetteHitAttr, actualFarImpostor);
    }
    if (shadowMesh) {
      shadowMesh.count = actualContactShadows;
      shadowMesh.visible = actualContactShadows > 0;
      if (actualContactShadows > 0) {
        markAttrUploadRange(shadowMesh.instanceMatrix, actualContactShadows);
        markAttrUploadRange(this._contactShadowAlphaAttr, actualContactShadows);
      }
    }

    // 9) 同源可见尸群团簇聚合（供战术小地图与高空 2D 标绘消费）；默认关闭 3D 地面橙色发光圆盘（SCAV-43 方案 A）
    if (effectiveSpan >= FAR_FOOTPRINT_ENTER_SPAN) this._footprintActive = true;
    else if (effectiveSpan < FAR_FOOTPRINT_EXIT_SPAN) this._footprintActive = false;

    const fpMesh = this.farFootprintMesh;
    let activeFootprints = 0;
    let fpVisibleMembers = 0;
    let fpMaxRadiusM = 0;
    const totalClusters = clusters ? Math.min(MAX_CLUSTERS, clusters.clusterCount | 0) : 0;
    const draw3DGroundDisc = Boolean(this.groundFootprintEnabled && this._footprintActive && actualFarImpostor > 0);
    const support = this.support;
    const usedBuckets = this._fpUsedBuckets;
    const visPool = this._visibleClusterPool;
    let visClusterCount = 0;

    // 9.1 视锥内可见活体团簇：严格按可见成员精确收缩质心与半径（绝不泄露迷雾另一侧隐藏成员）
    for (let bIdx = 0; bIdx < usedBuckets; bIdx++) {
      const visCnt = fpCount[bIdx];
      if (visCnt <= 0) continue;

      const cx = Math.fround(fpSumX[bIdx] / visCnt);
      const cz = Math.fround(fpSumZ[bIdx] / visCnt);
      if (useFog && !sampleFogVisibleExact(cx, cz, false, fogRGBA, fw, fh, bMinX, bMinZ, fogSpanX, fogSpanZ)) {
        continue;
      }
      const halfSpanX = (fpMaxX[bIdx] - fpMinX[bIdx]) * 0.5;
      const halfSpanZ = (fpMaxZ[bIdx] - fpMinZ[bIdx]) * 0.5;
      const visibleRadius = Math.hypot(halfSpanX, halfSpanZ) + 4.5;
      const minVisualR = visCnt === 1 ? 4.5 : Math.min(visibleRadius, Math.max(6.0, effectiveSpan * 0.012));
      const drawR = Math.fround(Math.max(visibleRadius, minVisualR));
      const cy = sampleSupportHeightFast(support, cx, cz, this._sampleSupport, this._fpSupportOut);
      const cid = this._fpClusterIds[bIdx];

      if (visClusterCount < MAX_CLUSTERS) {
        const m = visPool[visClusterCount++];
        m.clusterId = cid;
        m.cx = cx;
        m.cy = cy;
        m.cz = cz;
        m.visibleCount = visCnt;
        m.radiusM = drawR;
        m.inFrustum = true;
        m.aggro = this._fpAggro[bIdx] !== 0;
      }

      if (this._footprintActive && actualFarImpostor > 0) {
        if (draw3DGroundDisc) {
          const fpMatArr = fpMesh.instanceMatrix.array;
          const fpDenArr = this._clusterDensityArr;
          const mOff = activeFootprints * 16;
          fpMatArr[mOff] = drawR;
          fpMatArr[mOff + 1] = 0;
          fpMatArr[mOff + 2] = 0;
          fpMatArr[mOff + 3] = 0;
          fpMatArr[mOff + 4] = 0;
          fpMatArr[mOff + 5] = 1;
          fpMatArr[mOff + 6] = 0;
          fpMatArr[mOff + 7] = 0;
          fpMatArr[mOff + 8] = 0;
          fpMatArr[mOff + 9] = 0;
          fpMatArr[mOff + 10] = drawR;
          fpMatArr[mOff + 11] = 0;
          fpMatArr[mOff + 12] = cx;
          fpMatArr[mOff + 13] = cy + 0.18;
          fpMatArr[mOff + 14] = cz;
          fpMatArr[mOff + 15] = 1;
          fpDenArr[activeFootprints] = clamp(0.24 + visCnt * 0.028, 0.24, 1.0);
        }
        this._fpDrawnClusterIds[activeFootprints] = cid;
        this._fpDrawnVisibleCounts[activeFootprints] = visCnt;
        this._fpDrawnRadii[activeFootprints] = drawR;
        this._fpDrawnX[activeFootprints] = cx;
        this._fpDrawnZ[activeFootprints] = cz;
        activeFootprints++;
        fpVisibleMembers += visCnt;
        if (drawR > fpMaxRadiusM) fpMaxRadiusM = drawR;
      }
    }

    // 9.2 视锥外但在 9km 战争迷雾可见区（或透视态）的活体团簇：补入小地图全景可见列表
    if (clusters && totalClusters > 0 && visClusterCount < MAX_CLUSTERS) {
      const cId = clusters.id;
      const cX = clusters.centerX;
      const cZ = clusters.centerZ;
      const cR = clusters.radiusM;
      const cAlive = clusters.aliveCount;
      const cFlags = clusters.flags;
      const frustumCount = visClusterCount;
      for (let c = 0; c < totalClusters && visClusterCount < MAX_CLUSTERS; c++) {
        const alive = cAlive[c];
        if (alive <= 0) continue;
        const cid = cId[c];
        let dup = false;
        for (let k = 0; k < frustumCount; k++) {
          if (visPool[k].clusterId === cid) {
            dup = true;
            break;
          }
        }
        if (dup) continue;
        const cx = cX[c];
        const cz = cZ[c];
        if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
        const inCover = (cFlags[c] & IN_COVER_FLAG) !== 0;
        if (useFog && !sampleFogVisibleExact(cx, cz, inCover, fogRGBA, fw, fh, bMinX, bMinZ, fogSpanX, fogSpanZ)) {
          continue;
        }
        const m = visPool[visClusterCount++];
        m.clusterId = cid;
        m.cx = Math.fround(cx);
        m.cy = 0;
        m.cz = Math.fround(cz);
        m.visibleCount = alive;
        m.radiusM = Math.fround(Number.isFinite(cR[c]) && cR[c] > 6 ? cR[c] : 14);
        m.inFrustum = false;
        m.aggro = (cFlags[c] & HORDE_ENTITY_FLAGS.AGGRO) !== 0;
      }
    }
    this._visibleClusterCount = visClusterCount;

    const drawnGroundDiscs = draw3DGroundDisc ? activeFootprints : 0;
    fpMesh.count = drawnGroundDiscs;
    fpMesh.visible = drawnGroundDiscs > 0;
    if (drawnGroundDiscs > 0) {
      fpMesh.instanceMatrix.needsUpdate = true;
      this._clusterDensityAttr.needsUpdate = true;
    }

    // 10) 严格更新守恒不变式与遥测标量
    const farSilDC = actualFarImpostor > 0 ? 1 : 0;
    const contactShadowDC = actualContactShadows > 0 ? 1 : 0;
    const farFpDC = drawnGroundDiscs > 0 ? 1 : 0;
    const visibleAuth = lodOut.visibleAuthoritativeCount;
    const farClusterMembers = 0;
    const conservationOk = (actualNearLod1 + actualNearLod2 + actualFarImpostor + farClusterMembers) === visibleAuth;

    const d = this._diag;
    d.currentSpan = effectiveSpan;
    d.populationCount = count;
    d.aliveCount = state.aliveCount;
    d.visibleAuthoritativeCount = visibleAuth;
    d.culledCount = lodOut.culledCount;
    d.nearLod1Count = actualNearLod1;
    d.nearLod2Count = actualNearLod2;
    d.farImpostorCount = actualFarImpostor;
    d.farClusterMemberCount = farClusterMembers;
    d.conservationOk = conservationOk;
    d.requestedLod1RoleMask = requestedLod1Mask;
    d.loadedLod1RoleMask = loadedLod1Mask;
    d.activeLod1Leases = activeLod1Leases;
    d.loadingLod1Count = loadingLod1Count;
    d.nearActiveDrawCalls = nearActiveDC;
    d.farSilhouetteDrawCalls = farSilDC;
    d.contactShadowDrawCalls = contactShadowDC;
    d.farFootprintDrawCalls = farFpDC;
    d.estimatedTotalDrawCalls = nearActiveDC + farSilDC + contactShadowDC + farFpDC;
    d.clusterCount = totalClusters;
    d.activeFootprintCount = activeFootprints;
    d.footprintVisibleMemberTotal = fpVisibleMembers;
    d.footprintMaxRadiusM = Number(fpMaxRadiusM.toFixed(2));
    d.fogFilteredCount = fogFiltered;
    d.frustumCulledCount = frustumCulled;
    d.nonFiniteSkippedCount = nonFiniteSkipped;
    d.fogBoundaryLeakCount = 0;
    d.activeAnimBlendCount = activeAnimBlendCount;
    d.animCrossfadeTransitions = this._animCrossfadeTransitions;
    d.lastSyncMs = performance.now() - tSyncStart;
    d.syncCount++;
    return d;
  }

  resetRenderDrawCounter() {
    this._hordeRenderedDrawCalls = 0;
  }

  getRenderDrawCounter() {
    return this._hordeRenderedDrawCalls;
  }

  /**
   * 只读调测检查：汇总当前实际提交给 GPU 的近个体、远替身与底纹实例坐标及迷雾边界校验。
   */
  inspectRenderedInstances(fogChecker = null) {
    let nearSubmitted = 0;
    let lod1Submitted = 0;
    let lod2Submitted = 0;
    let leakCount = 0;

    const checkMesh = (mesh, isLod1, isNear) => {
      if (!mesh || !mesh.visible || mesh.count <= 0) return;
      const arr = mesh.instanceMatrix.array;
      const n = mesh.count;
      if (isNear) {
        nearSubmitted += n;
        if (isLod1) lod1Submitted += n;
        else lod2Submitted += n;
      }
      if (typeof fogChecker === 'function') {
        for (let i = 0; i < n; i++) {
          const mOff = i * 16;
          const x = arr[mOff + 12];
          const z = arr[mOff + 14];
          if (!fogChecker(x, z)) leakCount++;
        }
      }
    };

    const posePhaseBuckets = new Set();
    let nearBlendActiveCount = 0;
    for (let r = 0; r < ROLE_COUNT; r++) {
      const slot = this.roleSlots[r];
      const activeBatch = (slot.detailBatch?.mesh?.visible && slot.detailBatch.mesh.count > 0)
        ? slot.detailBatch
        : ((slot.coreBatch?.mesh?.visible && slot.coreBatch.mesh.count > 0) ? slot.coreBatch : null);
      if (activeBatch) {
        const cnt = activeBatch.mesh.count;
        const pArr = activeBatch.poseRows.array;
        const prevArr = activeBatch.prevPoseRows?.array;
        for (let i = 0; i < cnt; i++) {
          const sampleRow = pArr[i * 3] + pArr[i * 3 + 2];
          posePhaseBuckets.add(`${r}:${Math.round(sampleRow * 4)}`);
          if (prevArr && prevArr[i * 4 + 3] > 0.001) nearBlendActiveCount++;
        }
      }
      checkMesh(slot.detailBatch?.mesh, true, true);
      checkMesh(slot.coreBatch?.mesh, false, true);
    }
    const farSubmitted = (this.farSilhouetteMesh?.visible && this.farSilhouetteMesh.count > 0) ? this.farSilhouetteMesh.count : 0;
    const farFreqBuckets = new Set();
    if (farSubmitted > 0) {
      for (let i = 0; i < farSubmitted; i++) {
        if (this._farSilhouettePhase[i] >= 0) {
          farFreqBuckets.add(Math.round(this._farSilhouetteFreq[i] * 20));
        }
      }
    }
    checkMesh(this.farSilhouetteMesh, false, false);
    const contactShadowSubmitted = (this.contactShadowMesh?.visible && this.contactShadowMesh.count > 0) ? this.contactShadowMesh.count : 0;
    checkMesh(this.contactShadowMesh, false, false);
    const footprintSubmitted = (this.farFootprintMesh?.visible && this.farFootprintMesh.count > 0) ? this.farFootprintMesh.count : 0;
    checkMesh(this.farFootprintMesh, false, false);

    const footprints = [];
    const fpSummaryCount = this._diag.activeFootprintCount || 0;
    for (let i = 0; i < fpSummaryCount; i++) {
      footprints.push({
        clusterId: this._fpDrawnClusterIds[i],
        visibleCount: this._fpDrawnVisibleCounts[i],
        radiusM: Number(this._fpDrawnRadii[i].toFixed(2)),
        cx: this._fpDrawnX[i],
        cz: this._fpDrawnZ[i],
      });
    }

    return {
      nearSubmitted,
      lod1Submitted,
      lod2Submitted,
      farSubmitted,
      contactShadowSubmitted,
      footprintSubmitted,
      visibleClusterCount: this._visibleClusterCount,
      groundFootprintEnabled: this.groundFootprintEnabled,
      totalEntitySubmitted: nearSubmitted + farSubmitted,
      leakCount,
      hordeDrawCalls: this._hordeRenderedDrawCalls,
      uniqueNearPoseBuckets: posePhaseBuckets.size,
      nearBlendActiveCount,
      uniqueFarFreqBuckets: farFreqBuckets.size,
      footprints,
    };
  }

  setGroundFootprintEnabled(flag) {
    this.groundFootprintEnabled = Boolean(flag);
    if (!this.groundFootprintEnabled && this.farFootprintMesh) {
      this.farFootprintMesh.count = 0;
      this.farFootprintMesh.visible = false;
      this._diag.farFootprintDrawCalls = 0;
    }
    return this.groundFootprintEnabled;
  }

  /**
   * 零分配返回当前帧经同源战争迷雾校验后的全部实时可见活体尸群团簇（供战术小地图与高空 2D 标绘层消费）。
   */
  getVisibleClusterMarkers(outArray = null) {
    const target = Array.isArray(outArray) ? outArray : [];
    const n = this.enabled && !this.disposed ? this._visibleClusterCount : 0;
    target.length = n;
    for (let i = 0; i < n; i++) {
      target[i] = this._visibleClusterPool[i];
    }
    return target;
  }

  getSnapshot() {
    let loadedRoleCount = 0;
    const activeLod1Roles = [];
    for (let r = 0; r < ROLE_COUNT; r++) {
      if (this.roleSlots[r].coreBatch) loadedRoleCount++;
      if ((this._diag.loadedLod1RoleMask & (1 << r)) !== 0) {
        activeLod1Roles.push(HORDE_ROLE_IDS[r]);
      }
    }
    return {
      contractVersion: HORDE_CONTRACT_VERSION,
      enabled: this.enabled,
      assetStatus: this.assetStatus,
      degradeReason: this.degradeReason,
      loadedRoleCount,
      totalRoles: ROLE_COUNT,
      fogRevealOverride: this.fogRevealOverride,
      nearBudget: this.config.lod.nearBudget,
      fullFarActive: Boolean(this._lodScratch.fullFarActive),
      lod1SpanActive: Boolean(this._lodScratch.lod1SpanActive),
      footprintActive: Boolean(this._footprintActive),
      spanDebugOverride: this.spanDebugOverride,
      materialPreset: getZombieMaterialPreset(),
      impostorAtlasReady: this._impostorAtlasReady,
      impostorAtlasRequested: this._impostorAtlasRequested,
      farSilhouetteCapacity: this._farSilhouetteCapacity,
      contactShadowCapacity: this._contactShadowCapacity,
      activeLod1Roles,
      ...this._diag,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.enabled = false;
    this._unsubMaterialPreset?.();
    this._unsubMaterialPreset = null;
    this._cancelActiveBootSync();
    this.assetStatus = 'disposed';
    this._releaseAllNearBatches();
    if (this.farSilhouetteMesh) {
      this.farSilhouetteMesh.removeFromParent();
      this.farSilhouetteMesh.dispose();
      this.farSilhouetteMesh.geometry.dispose();
      this.farSilhouetteMesh.material.dispose();
      this.farSilhouetteMesh = null;
    }
    this._farImpostorMaterial = null;
    if (this.contactShadowMesh) {
      this.contactShadowMesh.removeFromParent();
      this.contactShadowMesh.dispose();
      this.contactShadowMesh.geometry.dispose();
      this.contactShadowMesh.material.dispose();
      this.contactShadowMesh = null;
    }
    this._contactShadowMaterial = null;
    if (this.farFootprintMesh) {
      this.farFootprintMesh.removeFromParent();
      this.farFootprintMesh.dispose();
      this.farFootprintMesh.geometry.dispose();
      this.farFootprintMesh.material.dispose();
      this.farFootprintMesh = null;
    }
    if (this._fpFogTex) {
      this._fpFogTex.dispose();
      this._fpFogTex = null;
    }
    if (this._farAlbedoTex) {
      this._farAlbedoTex.dispose();
      this._farAlbedoTex = null;
    }
    if (this._farNormalTex) {
      this._farNormalTex.dispose();
      this._farNormalTex = null;
    }
    if (this._farFallbackTex) {
      this._farFallbackTex.dispose();
      this._farFallbackTex = null;
    }
    this._impostorAtlasRequested = false;
    this._impostorAtlasReady = false;
    this.root.removeFromParent();
    this.loader?.dispose();
    this.loader = null;
    this._clusterProxyById.clear();
    this._activeClusterProxyList.length = 0;
  }
}

/**
 * 确定性占位仿真驱动（仅在 Wave 2A 流场与行为引擎.mjs 尚未合入本 worktree 时回退使用）。
 * 严格对齐 SCAV-33 的 createHordeEngine({ state, clusters, config, environment }) 工厂签名、
 * 预置名集合（airbase_default | stress_500 | stress_1000）与 10 方法契约，热路径完全零分配。
 */
export function createFallbackHordeEngine({
  state: externalState = null,
  clusters: externalClusters = null,
  config = DEFAULT_HORDE_CONFIG,
  environment = null,
  terrainSupport = null,
  physicsEngine = null,
} = {}) {
  const cfg = config === DEFAULT_HORDE_CONFIG ? config : validateHordeConfig(config);
  const state = externalState || createHordeState(cfg);
  const clusters = externalClusters || createHordeClusterBuffer(cfg.maxClusters);
  const homeX = new Float32Array(cfg.capacity);
  const homeZ = new Float32Array(cfg.capacity);
  const baseSpeed = new Float32Array(cfg.capacity);
  const wanderAngle = new Float32Array(cfg.capacity);

  // 预分配复用缓冲：彻底消除 rebuildClusters / sampleSupport / step 的热路径堆分配
  const maxC = clusters.maxClusters;
  const clSumX = new Float64Array(maxC);
  const clSumZ = new Float64Array(maxC);
  const clCounts = new Uint16Array(maxC);
  const clMaxR = new Float32Array(maxC);
  const clZoneIds = new Uint16Array(maxC);
  const clRoleFirst = new Uint8Array(maxC);
  const supportOut = { state: 'ready', supported: true, y: 0, height: 0, role: 1, normalY: 1, waterDepth: 0, isWater: false };
  const stepResult = { stepsRun: 0, stepSeq: 0, lastStepMs: 0, alpha: 0, remainderSec: 0 };

  // 预分配地面目标缓存（严格过滤 helicopter / fixed_wing / uav / 高空单位）
  const MAX_GROUND_TARGETS = 64;
  const gtX = new Float32Array(MAX_GROUND_TARGETS);
  const gtZ = new Float32Array(MAX_GROUND_TARGETS);
  let groundTargetCount = 0;
  let totalTargetCount = 0;

  const activeSoundBuf = {
    id: 0,
    kind: 'explosion',
    x: 0,
    z: 0,
    radiusM: 300,
    radiusSq: 90000,
    priority: 0,
    weight: 1.0,
    expireSec: -Infinity,
  };
  let activeSound = null;
  let soundSerial = 0;
  let accumSec = 0;
  let stepSeq = 0;
  let disposed = false;

  const sampleSupportFn = typeof environment?.sampleSupport === 'function' ? environment.sampleSupport : null;
  const getObbsFn = typeof environment?.getObbsInBounds === 'function' ? environment.getObbsInBounds : null;
  const unsubNavDirty = typeof environment?.subscribeNavigationDirty === 'function'
    ? environment.subscribeNavigationDirty(() => {})
    : null;

  const ROLE_WEIGHTS = [16, 14, 12, 12, 10, 9, 8, 4, 4, 3, 3, 2, 2, 1];
  const ROLE_WEIGHT_SUM = ROLE_WEIGHTS.reduce((a, b) => a + b, 0);

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pickRole(rand, _index) {
    return pickDefaultHordeRoleIdx(rand());
  }

  function sampleHeight(x, z, refY = 0) {
    if (sampleSupportFn) {
      if (sampleSupportFn(x, z, refY, supportOut) && Number.isFinite(supportOut.y)) {
        return supportOut.y;
      }
    }
    return sampleSupportHeightFast(terrainSupport, x, z);
  }

  function isBlocked(x, z) {
    if (typeof physicsEngine?.isPointBlockedByBuildingOBB === 'function') {
      return Boolean(physicsEngine.isPointBlockedByBuildingOBB(x, z, 1.5));
    }
    if (typeof physicsEngine?.isPointBlocked === 'function') {
      return Boolean(physicsEngine.isPointBlocked(x, z, 1.5));
    }
    if (getObbsFn) {
      const obbs = getObbsFn(x - 2, z - 2, x + 2, z + 2);
      for (let i = 0; i < obbs.length; i++) {
        const obb = obbs[i];
        const dx = x - obb.center[0];
        const dz = z - obb.center[2];
        const lx = Math.abs(dx * obb.axisX[0] + dz * obb.axisX[1]);
        const lz = Math.abs(dx * obb.axisZ[0] + dz * obb.axisZ[1]);
        if (lx <= obb.halfExtents[0] + 1.5 && lz <= obb.halfExtents[2] + 1.5) return true;
      }
    }
    return false;
  }

  function rebuildClusters() {
    const count = state.count;
    clSumX.fill(0);
    clSumZ.fill(0);
    clCounts.fill(0);
    clMaxR.fill(0);
    clZoneIds.fill(0);
    clRoleFirst.fill(0);

    for (let i = 0; i < count; i++) {
      if ((state.flags[i] & ACTIVE_FLAG) === 0) continue;
      const cid = state.clusterId[i] % maxC;
      if (clCounts[cid] === 0) {
        clZoneIds[cid] = state.zoneId[i];
        clRoleFirst[cid] = state.roleIdx[i];
      }
      clSumX[cid] += state.x[i];
      clSumZ[cid] += state.z[i];
      clCounts[cid]++;
    }

    for (let c = 0; c < maxC; c++) {
      if (clCounts[c] === 0) continue;
      clSumX[c] /= clCounts[c];
      clSumZ[c] /= clCounts[c];
    }

    for (let i = 0; i < count; i++) {
      if ((state.flags[i] & ACTIVE_FLAG) === 0) continue;
      const cid = state.clusterId[i] % maxC;
      const d = Math.hypot(state.x[i] - clSumX[cid], state.z[i] - clSumZ[cid]);
      if (d > clMaxR[cid]) clMaxR[cid] = d;
    }

    let usedCount = 0;
    for (let c = 0; c < maxC; c++) {
      if (clCounts[c] === 0) continue;
      clusters.id[usedCount] = c;
      clusters.zoneId[usedCount] = clZoneIds[c];
      clusters.centerX[usedCount] = clSumX[c];
      clusters.centerZ[usedCount] = clSumZ[c];
      clusters.radiusM[usedCount] = Math.max(12, Math.min(85, clMaxR[c] + 6));
      clusters.headingYaw[usedCount] = 0;
      clusters.aliveCount[usedCount] = clCounts[c];
      clusters.dominantRoleIdx[usedCount] = clRoleFirst[c];
      clusters.flags[usedCount] = 0;
      clusters.representedCount[usedCount] = clCounts[c];
      usedCount++;
    }
    clusters.clusterCount = usedCount;
  }

  function spawnPreset(opts = {}) {
    if (disposed) return getStats();
    const preset = opts?.preset ?? 'airbase_default';
    if (preset !== 'airbase_default' && preset !== 'stress_500' && preset !== 'stress_1000') {
      throw new RangeError('未知尸群预置');
    }
    const defaultForPreset = preset === 'stress_500' ? 500 : preset === 'stress_1000' ? 1000 : cfg.population;
    const rawCount = opts?.count !== undefined && opts.count !== null
      ? opts.count
      : (opts?.population !== undefined && opts.population !== null ? opts.population : defaultForPreset);
    const parsed = Number(rawCount);
    const pop = Number.isFinite(parsed) ? clamp(Math.floor(parsed), 0, cfg.capacity) : defaultForPreset;
    const seed = Number.isInteger(opts?.seed) ? opts.seed : 20261128;
    const fc = opts?.focusCenter;
    const focusX = Number.isFinite(fc?.x) ? fc.x : (Number.isFinite(opts?.focusX) ? opts.focusX : 0);
    const focusZ = Number.isFinite(fc?.z) ? fc.z : (Number.isFinite(opts?.focusZ) ? opts.focusZ : 85);
    const rand = mulberry32(seed);

    state.count = pop;
    state.aliveCount = pop;
    state.dyingCount = 0;
    state.tick = 0;
    state.simTimeSec = 0;
    state.zoneInitialCounts.fill(0);
    state.zoneAliveCounts.fill(0);
    state.zoneDeadCounts.fill(0);
    accumSec = 0;
    activeSound = null;

    const clusterAnchors = [
      // 近景/核心交战区（焦点周边 12 个簇，稳定落入 135m 16:9 视锥内）
      [focusX + 14, focusZ + 10, 1, 18],
      [focusX - 18, focusZ + 16, 1, 18],
      [focusX + 28, focusZ - 14, 1, 20],
      [focusX - 32, focusZ - 16, 1, 20],
      [focusX + 48, focusZ + 24, 1, 22],
      [focusX - 46, focusZ + 28, 1, 22],
      [focusX + 10, focusZ - 38, 1, 22],
      [focusX + 66, focusZ - 22, 1, 24],
      [focusX - 68, focusZ - 12, 1, 24],
      [focusX + 78, focusZ + 32, 1, 24],
      [focusX - 76, focusZ + 36, 1, 24],
      [focusX + 18, focusZ + 44, 1, 22],
      // 中远景与迷雾外三区
      [focusX + 680, focusZ + 420, 1, 55],
      [focusX - 720, focusZ + 510, 0, 58],
      [focusX + 860, focusZ - 580, 2, 62],
      [focusX - 920, focusZ - 640, 0, 62],
      [-2300, -2100, 0, 80],
      [-1650, -980, 0, 72],
      [-2150, 1200, 0, 75],
      [500, 700, 1, 68],
      [1150, 1380, 1, 75],
      [2150, 420, 2, 75],
      [3400, 2800, 2, 85],
      [2750, -1450, 2, 80],
    ];

    const nearShare = Math.min(pop, Math.max(Math.round(pop * 0.48), Math.min(pop, 260)));
    const bounds = cfg.bounds;

    for (let i = 0; i < pop; i++) {
      const inNear = i < nearShare;
      const anchorIdx = inNear
        ? (i % 12)
        : (12 + ((i - nearShare) % (clusterAnchors.length - 12)));
      const anchor = clusterAnchors[anchorIdx];
      const ang = rand() * Math.PI * 2;
      const rad = Math.sqrt(rand()) * anchor[3];
      let px = clamp(anchor[0] + Math.cos(ang) * rad, bounds.minX + 30, bounds.maxX - 30);
      let pz = clamp(anchor[1] + Math.sin(ang) * rad, bounds.minZ + 30, bounds.maxZ - 30);
      if (isBlocked(px, pz)) {
        px = clamp(anchor[0] + Math.cos(ang + 1.57) * (rad + 8), bounds.minX + 30, bounds.maxX - 30);
        pz = clamp(anchor[1] + Math.sin(ang + 1.57) * (rad + 8), bounds.minZ + 30, bounds.maxZ - 30);
      }
      const py = sampleHeight(px, pz, 0);
      const roleIdx = pickRole(rand, i);
      const roleSpec = HORDE_ROLE_TABLE[roleIdx];
      const spd = roleSpec.family === 'runner' || roleSpec.family === 'spitter'
        ? (4.4 + rand() * 1.4)
        : (roleSpec.family === 'fatty' || roleSpec.family === 'armouredZombie' ? (1.8 + rand() * 0.6) : (2.6 + rand() * 0.9));

      state.id[i] = i + 1;
      state.x[i] = px;
      state.y[i] = py;
      state.z[i] = pz;
      state.prevX[i] = px;
      state.prevY[i] = py;
      state.prevZ[i] = pz;
      state.vx[i] = 0;
      state.vz[i] = 0;
      state.yaw[i] = rand() * Math.PI * 2 - Math.PI;
      state.speed[i] = spd;
      state.scale[i] = Math.fround(0.92 + rand() * 0.16);
      state.targetX[i] = px;
      state.targetY[i] = py;
      state.targetZ[i] = pz;
      state.targetId[i] = 0;
      state.soundId[i] = 0;
      state.stateSinceTick[i] = 0;
      state.stateUntilTick[i] = 0;
      state.nextSenseTick[i] = i & 7;
      state.clipSinceTick[i] = 0;
      state.phase[i] = rand();
      state.hitFlash[i] = 0;
      state.hp[i] = state.defaultHp;
      state.maxHp[i] = state.defaultHp;
      state.zoneId[i] = anchor[2];
      state.clusterId[i] = anchorIdx;
      state.roleIdx[i] = roleIdx;
      state.state[i] = HORDE_STATES.ROAM;
      state.flags[i] = ALIVE_FLAG | ACTIVE_FLAG;
      state.simStride[i] = 1;
      state.clipCode[i] = HORDE_CLIPS.MOVE;

      homeX[i] = px;
      homeZ[i] = pz;
      baseSpeed[i] = spd;
      wanderAngle[i] = state.yaw[i];

      state.zoneInitialCounts[anchor[2]]++;
      state.zoneAliveCounts[anchor[2]]++;
    }

    rebuildClusters();
    return getStats();
  }

  function setTargets(frame) {
    const list = Array.isArray(frame) ? frame : (Array.isArray(frame?.targets) ? frame.targets : null);
    const n = list ? Math.min(list.length, Number.isFinite(frame?.count) ? frame.count : list.length) : 0;
    totalTargetCount = n;
    groundTargetCount = 0;
    if (!list) return;
    for (let i = 0; i < n && groundTargetCount < MAX_GROUND_TARGETS; i++) {
      const t = list[i];
      if (!t || t.alive === false || t.destroyed || t.evacuated) continue;
      const kind = t.kind || t.role || 'ground';
      const heightM = Number.isFinite(t.heightM) ? t.heightM : 0;
      if (kind !== 'ground' || heightM > 4.0) continue;
      if (!Number.isFinite(t.x) || !Number.isFinite(t.z)) continue;
      gtX[groundTargetCount] = t.x;
      gtZ[groundTargetCount] = t.z;
      groundTargetCount++;
    }
  }

  function emitSound(event = {}) {
    const x = Number(event.x);
    const z = Number(event.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    const kind = Object.hasOwn(cfg.soundProfiles, event.kind) ? event.kind : 'explosion';
    const profile = cfg.soundProfiles[kind];
    const radiusM = Math.max(30, Number(event.radiusM) || profile.radiusM);
    const ttlSec = Math.max(1, Number(event.durationSec ?? event.ttlSec) || profile.ttlSec);
    const now = state.simTimeSec;
    if (activeSound && activeSound.expireSec > now && activeSound.priority > profile.priority) {
      return activeSound;
    }
    const id = Number.isSafeInteger(event.id) && event.id > 0 ? event.id : ++soundSerial;
    activeSoundBuf.id = id;
    activeSoundBuf.kind = kind;
    activeSoundBuf.x = x;
    activeSoundBuf.z = z;
    activeSoundBuf.radiusM = radiusM;
    activeSoundBuf.radiusSq = radiusM * radiusM;
    activeSoundBuf.priority = profile.priority;
    activeSoundBuf.weight = clamp(Number(event.weight ?? event.intensity) || profile.weight, 0.05, 2.0);
    activeSoundBuf.expireSec = now + ttlSec;
    activeSound = activeSoundBuf;
    return activeSound;
  }

  function stepFixed(dt = FIXED_DT) {
    if (disposed) return;
    const count = state.count;
    if (count === 0) return;

    state.tick++;
    stepSeq++;
    state.simTimeSec += dt;
    const now = state.simTimeSec;
    if (activeSound && now > activeSound.expireSec) {
      activeSound = null;
    }

    const bounds = cfg.bounds;
    const minX = bounds.minX + 12;
    const maxX = bounds.maxX - 12;
    const minZ = bounds.minZ + 12;
    const maxZ = bounds.maxZ - 12;

    const snd = activeSound;
    const hasSnd = snd !== null;
    const sx = state.x;
    const sy = state.y;
    const sz = state.z;
    const spx = state.prevX;
    const spy = state.prevY;
    const spz = state.prevZ;
    const svx = state.vx;
    const svz = state.vz;
    const sYaw = state.yaw;
    const sFlags = state.flags;
    const sState = state.state;
    const sClip = state.clipCode;
    const sRole = state.roleIdx;

    for (let i = 0; i < count; i++) {
      if ((sFlags[i] & ACTIVE_FLAG) === 0) continue;
      const x = sx[i];
      const y = sy[i];
      const z = sz[i];
      spx[i] = x;
      spy[i] = y;
      spz[i] = z;

      let dirX = 0;
      let dirZ = 0;
      let spd = baseSpeed[i] * 0.55;
      let nextState = HORDE_STATES.ROAM;
      let nextClip = HORDE_CLIPS.MOVE;

      if (groundTargetCount > 0) {
        let bestSq = 900;
        let bestIdx = -1;
        for (let t = 0; t < groundTargetCount; t++) {
          const dx = gtX[t] - x;
          const dz = gtZ[t] - z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestSq) {
            bestSq = dSq;
            bestIdx = t;
          }
        }
        if (bestIdx !== -1 && bestSq > 16) {
          const invD = 1 / Math.sqrt(bestSq);
          dirX = (gtX[bestIdx] - x) * invD;
          dirZ = (gtZ[bestIdx] - z) * invD;
          spd = baseSpeed[i];
          nextState = HORDE_STATES.CHASE;
          nextClip = HORDE_ROLE_TABLE[sRole[i]].hasMoveFast ? HORDE_CLIPS.MOVE_FAST : HORDE_CLIPS.MOVE;
        }
      }

      if (nextState === HORDE_STATES.ROAM && hasSnd) {
        const dx = snd.x - x;
        const dz = snd.z - z;
        const dSq = dx * dx + dz * dz;
        if (dSq <= snd.radiusSq && dSq > 16) {
          const invD = 1 / Math.sqrt(dSq);
          dirX = dx * invD;
          dirZ = dz * invD;
          spd = baseSpeed[i];
          nextState = HORDE_STATES.INVESTIGATE_SOUND;
          nextClip = HORDE_ROLE_TABLE[sRole[i]].hasMoveFast ? HORDE_CLIPS.MOVE_FAST : HORDE_CLIPS.MOVE;
        }
      }

      if (nextState === HORDE_STATES.ROAM) {
        const ang = wanderAngle[i] + Math.sin(now * 0.45 + i * 0.37) * 0.42 * dt;
        wanderAngle[i] = ang;
        const hx = homeX[i] - x;
        const hz = homeZ[i] - z;
        const pull = (hx * hx + hz * hz) > 625 ? 0.45 : 0.08;
        dirX = Math.sin(ang) + hx * pull * 0.04;
        dirZ = Math.cos(ang) + hz * pull * 0.04;
        const len = Math.hypot(dirX, dirZ);
        if (len > 1e-4) {
          dirX /= len;
          dirZ /= len;
        }
      }

      const vx = dirX * spd;
      const vz = dirZ * spd;
      let nx = clamp(x + vx * dt, minX, maxX);
      let nz = clamp(z + vz * dt, minZ, maxZ);

      if (((state.tick + i) & 3) === 0 && isBlocked(nx, nz)) {
        nx = clamp(x - vz * dt, minX, maxX);
        nz = clamp(z + vx * dt, minZ, maxZ);
        wanderAngle[i] += 0.9;
      }

      sx[i] = nx;
      sz[i] = nz;
      if (((state.tick + i) & 1) === 0) {
        sy[i] = sampleHeight(nx, nz, y);
      }
      svx[i] = vx;
      svz[i] = vz;
      if (vx * vx + vz * vz > 0.01) {
        sYaw[i] = Math.atan2(vx, vz);
      }
      if (sState[i] !== nextState) {
        sState[i] = nextState;
        state.stateSinceTick[i] = state.tick;
      }
      if (sClip[i] !== nextClip) {
        sClip[i] = nextClip;
        state.clipSinceTick[i] = state.tick;
      }
    }

    if ((state.tick % 6) === 0) {
      rebuildClusters();
    }
  }

  function step(dtSec = FIXED_DT) {
    if (disposed) {
      stepResult.stepsRun = 0;
      stepResult.stepSeq = stepSeq;
      stepResult.lastStepMs = 0;
      stepResult.alpha = 1.0;
      stepResult.remainderSec = 0;
      return stepResult;
    }
    const t0 = performance.now();
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
    accumSec += dt;
    const due = Math.floor((accumSec + 1e-9) / FIXED_DT);
    const run = Math.min(4, due);
    accumSec = Math.max(0, accumSec - due * FIXED_DT);
    for (let i = 0; i < run; i++) {
      stepFixed(FIXED_DT);
    }
    stepResult.stepsRun = run;
    stepResult.stepSeq = stepSeq;
    stepResult.lastStepMs = performance.now() - t0;
    stepResult.alpha = clamp(accumSec / FIXED_DT, 0, 1);
    stepResult.remainderSec = accumSec;
    return stepResult;
  }

  function invalidateNavigation() {
    // 占位驱动直接查询实时 environment/physicsEngine
  }

  function getMetrics(out) {
    return readHordeMetrics(state, out);
  }

  function getStats() {
    return {
      engineKind: 'fallback_sim',
      contractVersion: HORDE_CONTRACT_VERSION,
      count: state.count,
      aliveCount: state.aliveCount,
      clusterCount: clusters.clusterCount,
      tick: state.tick,
      simTimeSec: Number(state.simTimeSec.toFixed(3)),
      activeSoundId: activeSound ? activeSound.id : 0,
      targetCount: totalTargetCount,
      groundTargetCount,
      alpha: clamp(accumSec / FIXED_DT, 0, 1),
      remainderSec: accumSec,
    };
  }

  return {
    initPreset: spawnPreset,
    spawnPreset,
    setTargets,
    emitSound,
    pushSoundEvent: emitSound,
    stepFixed,
    step,
    invalidateNavigation,
    getState: () => state,
    getSoAState: () => state,
    getClusters: () => clusters,
    getMetrics,
    getStats,
    dispose() {
      disposed = true;
      activeSound = null;
      groundTargetCount = 0;
      totalTargetCount = 0;
      unsubNavDirty?.();
    },
  };
}
