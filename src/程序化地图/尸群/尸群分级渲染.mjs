import * as THREE from 'three';
import { ZombieArchiveLoader } from '../../程序化丧尸/丧尸流式加载器.mjs';
import { createZombieMaterial } from '../../程序化丧尸/丧尸风格化材质.mjs';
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
  MAX_ZOMBIES,
  assignHordeLodTiers,
  createHordeClusterBuffer,
  createHordeState,
  createLodScratch,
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
const NEAR_BATCH_CAPACITY = 400;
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
 * 构造严格 28 三角面的微缩人形丧尸远替身几何体：
 * - 顶点经精确归一化，保证水平最大外包半径 === 1.0、总高度 === 1.0、底面严格 y === 0.0、+Z 前向；
 * - 实例矩阵缩放严格按 baseRadiusM * restScale * scale[i]（水平）与 baseHeightM * restScale * scale[i]（竖直）。
 * 包含：前倾头部 (6 tris) + 驼背躯干 (8 tris) + 前伸双臂 (6 tris) + 跨步双腿 (8 tris) = 28 tris。
 */
function createFarSilhouetteGeometry() {
  const positions = [];
  const swayWeights = [];

  const pushTri = (a, b, c, wa, wb, wc) => {
    positions.push(
      a[0], a[1], a[2],
      b[0], b[1], b[2],
      c[0], c[1], c[2],
    );
    swayWeights.push(wa, wb, wc);
  };

  const pushQuad = (a, b, c, d, wa, wb, wc, wd) => {
    pushTri(a, b, c, wa, wb, wc);
    pushTri(a, c, d, wa, wc, wd);
  };

  // 1) 头部（6 tris，y ∈ [0.78, 1.00]）
  const hTop = [0.0, 1.00, 0.22];
  const hMidF = [0.0, 0.89, 0.56];
  const hMidR = [0.36, 0.89, 0.16];
  const hMidB = [0.0, 0.89, -0.20];
  const hMidL = [-0.36, 0.89, 0.16];
  const hBot = [0.0, 0.78, 0.14];
  pushTri(hTop, hMidR, hMidF, 1.0, 0.9, 0.9);
  pushTri(hTop, hMidB, hMidR, 1.0, 0.9, 0.9);
  pushTri(hTop, hMidL, hMidB, 1.0, 0.9, 0.9);
  pushTri(hTop, hMidF, hMidL, 1.0, 0.9, 0.9);
  pushTri(hBot, hMidF, hMidR, 0.8, 0.9, 0.9);
  pushTri(hBot, hMidL, hMidF, 0.8, 0.9, 0.9);

  // 2) 躯干（8 tris，y ∈ [0.40, 0.78]）
  const sFL = [-0.66, 0.78, 0.36];
  const sFR = [0.66, 0.78, 0.36];
  const sBR = [0.56, 0.77, -0.28];
  const sBL = [-0.56, 0.77, -0.28];
  const wFL = [-0.42, 0.40, 0.20];
  const wFR = [0.42, 0.40, 0.20];
  const wBR = [0.38, 0.40, -0.24];
  const wBL = [-0.38, 0.40, -0.24];
  pushQuad(sFL, wFL, wFR, sFR, 0.82, 0.40, 0.40, 0.82);
  pushQuad(sFR, wFR, wBR, sBR, 0.82, 0.40, 0.40, 0.82);
  pushQuad(sBR, wBR, wBL, sBL, 0.82, 0.40, 0.40, 0.82);
  pushQuad(sBL, wBL, wFL, sFL, 0.82, 0.40, 0.40, 0.82);

  // 3) 前伸双臂（6 tris）
  const laT = [-0.68, 0.75, 0.24];
  const laB = [-0.62, 0.62, 0.14];
  const laO = [-0.92, 0.69, 0.18];
  const laH = [-0.62, 0.61, 1.00];
  pushTri(laT, laO, laH, 0.80, 0.74, 0.95);
  pushTri(laO, laB, laH, 0.74, 0.66, 0.95);
  pushTri(laB, laT, laH, 0.66, 0.80, 0.95);

  const raT = [0.68, 0.75, 0.24];
  const raB = [0.62, 0.62, 0.14];
  const raO = [0.92, 0.69, 0.18];
  const raH = [0.62, 0.61, 0.96];
  pushTri(raT, raH, raO, 0.80, 0.95, 0.74);
  pushTri(raO, raH, raB, 0.74, 0.95, 0.66);
  pushTri(raB, raH, raT, 0.66, 0.95, 0.80);

  // 4) 跨步双腿（8 tris，脚底严格 y = 0.0）
  const llHF = [-0.34, 0.42, 0.22];
  const llHB = [-0.34, 0.42, -0.20];
  const llHO = [-0.58, 0.41, 0.02];
  const llFF = [-0.36, 0.0, 0.56];
  const llFB = [-0.36, 0.0, 0.18];
  const llFO = [-0.56, 0.0, 0.36];
  pushQuad(llHF, llFF, llFO, llHO, 0.36, 0.0, 0.0, 0.36);
  pushQuad(llHO, llFO, llFB, llHB, 0.36, 0.0, 0.0, 0.36);

  const rlHF = [0.34, 0.42, 0.16];
  const rlHB = [0.34, 0.42, -0.24];
  const rlHO = [0.58, 0.41, -0.06];
  const rlFF = [0.36, 0.0, -0.14];
  const rlFB = [0.36, 0.0, -0.54];
  const rlFO = [0.56, 0.0, -0.34];
  pushQuad(rlHO, rlFO, rlFF, rlHF, 0.36, 0.0, 0.0, 0.36);
  pushQuad(rlHB, rlFB, rlFO, rlHO, 0.36, 0.0, 0.0, 0.36);

  // 严格归一化：水平最大外包半径 === 1.0，高度 === 1.0，底面 y === 0.0
  let maxHorizR = 0;
  let maxY = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const r = Math.hypot(positions[i], positions[i + 2]);
    if (r > maxHorizR) maxHorizR = r;
    if (positions[i + 1] > maxY) maxY = positions[i + 1];
  }
  const invR = maxHorizR > 1e-6 ? (1.0 / maxHorizR) : 1.0;
  const invY = maxY > 1e-6 ? (1.0 / maxY) : 1.0;
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] *= invR;
    positions[i + 1] *= invY;
    positions[i + 2] *= invR;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aSwayWeight', new THREE.Float32BufferAttribute(swayWeights, 1));
  geo.computeVertexNormals();
  return geo;
}

function makeNearRoleBatch(asset, capacity, envMap) {
  const geometry = asset.geometry.clone();
  let style = null;
  try {
    const poseRows = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const prevPoseRows = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    const hitFlash = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aPoseRows', poseRows);
    geometry.setAttribute('aPrevPoseRows', prevPoseRows);
    geometry.setAttribute('aHitFlash', hitFlash);

    style = createZombieMaterial(asset, envMap, { clipBlend: true });
    const mesh = new THREE.InstancedMesh(geometry, style.material, capacity);
    mesh.name = `horde_${asset.role.id}:lod${asset.level}`;
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return { mesh, style, poseRows, prevPoseRows, hitFlash, capacity };
  } catch (err) {
    try {
      style?.dispose?.();
    } catch {
      // 忽略材质清理异常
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

    // 远替身双层（DC #1 人形剪影 + DC #2 宏观可见远替身贴地底纹，片元逐像素按权威迷雾裁剪）
    this._farTimeUniform = { value: 0 };
    this._farSilhouettePhase = new Float32Array(MAX_ZOMBIES);
    this._farSilhouettePhaseAttr = null;
    this._farSilhouetteFreq = new Float32Array(MAX_ZOMBIES);
    this._farSilhouetteFreq.fill(5.2);
    this._farSilhouetteFreqAttr = null;
    this.farSilhouetteMesh = null;
    this._buildFarSilhouetteMesh();
    if (this.farSilhouetteMesh) this.farSilhouetteMesh.onAfterRender = this._boundOnHordeMeshAfterRender;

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

    // 预分配零 GC 热路径缓冲
    this._frustum = new THREE.Frustum();
    this._projScreenMatrix = new THREE.Matrix4();
    this._frustumPlanes = new Float32Array(24);
    this._visibleMask = new Uint8Array(MAX_ZOMBIES);
    this._drawX = new Float32Array(MAX_ZOMBIES);
    this._drawY = new Float32Array(MAX_ZOMBIES);
    this._drawZ = new Float32Array(MAX_ZOMBIES);
    this._roleWriteCounts = new Uint16Array(ROLE_COUNT);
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

    // 可见远替身成员按完整 clusterId 分槽聚合缓冲（杜绝 % 64 碰撞，杜绝泄露隐藏成员）
    this._fpClusterIds = new Int32Array(MAX_CLUSTERS);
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
    const geo = createFarSilhouetteGeometry();
    const phaseAttr = new THREE.InstancedBufferAttribute(this._farSilhouettePhase, 1);
    phaseAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFarPhase', phaseAttr);
    this._farSilhouettePhaseAttr = phaseAttr;
    const freqAttr = new THREE.InstancedBufferAttribute(this._farSilhouetteFreq, 1);
    freqAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFarFreq', freqAttr);
    this._farSilhouetteFreqAttr = freqAttr;

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.06,
      envMap: this.envMap,
      envMapIntensity: 0.78,
      flatShading: true,
    });
    const timeUniform = this._farTimeUniform;
    mat.customProgramCacheKey = () => 'scv-horde-far-silhouette-v5';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uHordeTime = timeUniform;
      shader.vertexShader = `
        uniform float uHordeTime;
        attribute float aSwayWeight;
        attribute float aFarPhase;
        attribute float aFarFreq;
      ` + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
          float hordeGait = uHordeTime * aFarFreq + aFarPhase;
          float sway = aSwayWeight * step(-0.5, aFarPhase);
          transformed.x += sin(hordeGait) * 0.18 * sway;
          transformed.z += cos(hordeGait * 2.0) * 0.08 * sway;
          transformed.y += abs(sin(hordeGait)) * 0.032 * sway;
        `,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
          outgoingLight = max(outgoingLight, vec3(0.015));
          outgoingLight = min(outgoingLight, vec3(0.95));
          #include <opaque_fragment>
        `,
      );
    };

    const mesh = new THREE.InstancedMesh(geo, mat, MAX_ZOMBIES);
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
    const clamped = clamp(Math.floor(Number(budget) || 0), 0, 400);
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

  resetTimeline() {
    this._lodScratch = createLodScratch(this.config.capacity);
    this._footprintActive = false;
    this._lastSyncedFogGridVersion = -1;
    this._animSlotId.fill(0xffffffff);
    this._animBlendDurSec.fill(0);
    this._animLastSeenTick.fill(-9999);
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
    if (this.farFootprintMesh) {
      this.farFootprintMesh.count = 0;
      this.farFootprintMesh.visible = false;
    }
    this._diag.nearActiveDrawCalls = 0;
    this._diag.farSilhouetteDrawCalls = 0;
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
          const batch = makeNearRoleBatch(lease.asset, NEAR_BATCH_CAPACITY, this.envMap);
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
        batch = makeNearRoleBatch(lease.asset, NEAR_BATCH_CAPACITY, this.envMap);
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
    const ids = this._fpClusterIds;
    const used = this._fpUsedBuckets;
    for (let b = 0; b < used; b++) {
      if (ids[b] === fullClusterId) return b;
    }
    if (used >= MAX_CLUSTERS) return -1;
    ids[used] = fullClusterId;
    this._fpCount[used] = 0;
    this._fpUsedBuckets = used + 1;
    return used;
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
    this._farTimeUniform.value = simTimeSec;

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

    for (let i = 0; i < count; i++) {
      const fl = sFlags[i];
      if ((fl & ACTIVE_FLAG) === 0) {
        visMask[i] = 0;
        continue;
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
      // 严格先执行 Float32 量化，确保迷雾判定、LOD 分级与写入 GPU Float32Array 矩阵使用完全一致的坐标比特
      const qx = Math.fround(oneMinusAlpha * x0 + alpha * x1);
      const qy = Math.fround(oneMinusAlpha * y0 + alpha * y1);
      const qz = Math.fround(oneMinusAlpha * z0 + alpha * z1);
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
    const tiers = lodOut.lodTier;
    const farMesh = this.farSilhouetteMesh;
    const farMatArr = farMesh.instanceMatrix.array;
    const farColArr = farMesh.instanceColor.array;
    const farPhaseArr = this._farSilhouettePhase;
    const farFreqArr = this._farSilhouetteFreq;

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

    // 重置完整 ID 底纹聚合桶（零分配）
    this._fpUsedBuckets = 0;
    const fpCount = this._fpCount;
    const fpSumX = this._fpSumX;
    const fpSumZ = this._fpSumZ;
    const fpMinX = this._fpMinX;
    const fpMaxX = this._fpMaxX;
    const fpMinZ = this._fpMinZ;
    const fpMaxZ = this._fpMaxZ;

    let actualNearLod1 = 0;
    let actualNearLod2 = 0;
    let actualFarImpostor = 0;

    const NEAR_LOD1 = HORDE_LOD.NEAR_LOD1;
    const NEAR_LOD2 = HORDE_LOD.NEAR_LOD2;
    const CULLED = HORDE_LOD.CULLED;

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
      const yaw = Number.isFinite(sYaw[i]) ? sYaw[i] : 0;
      const cy = Math.cos(yaw);
      const syaw = Math.sin(yaw);
      // Float32 Scale 溢出守卫：安全钳制并 fround，彻底杜绝超大 scale 溢出为 Infinity
      const rawScale = sScale[i];
      const indScale = Number.isFinite(rawScale) && rawScale > 0
        ? Math.fround(clamp(rawScale, SCALE_MIN, SCALE_MAX))
        : 1.0;
      const phase = Number.isFinite(sPhase[i]) ? sPhase[i] : 0;
      const hitVal = Number.isFinite(sHit[i]) ? clamp(sHit[i], 0, 1) : 0;
      const entityId = sId[i] >>> 0;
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
      if (tier === NEAR_LOD1 || tier === NEAR_LOD2) {
        const slot = this.roleSlots[roleIdx];
        const useDetail = (loadedLod1Mask & (1 << roleIdx)) !== 0 && slot.detailBatch !== null;
        const batch = useDetail ? slot.detailBatch : slot.coreBatch;
        if (batch && roleWriteCounts[roleIdx] < batch.capacity) {
          const dst = roleWriteCounts[roleIdx]++;
          const matArr = batch.mesh.instanceMatrix.array;
          const mOff = dst * 16;
          const nearScaleY = isDyingCorpse ? indScale * (1 - sinkEase * 0.45) : indScale;
          const nearPosY = isDyingCorpse ? (py - sinkEase * (roleSpec.heightM * 0.42)) : py;
          // 近个体 GLB 已烘焙 restScale，严禁二次乘 restScale，仅乘个体 scale[i]
          matArr[mOff] = cy * indScale;
          matArr[mOff + 1] = 0;
          matArr[mOff + 2] = -syaw * indScale;
          matArr[mOff + 3] = 0;
          matArr[mOff + 4] = 0;
          matArr[mOff + 5] = nearScaleY;
          matArr[mOff + 6] = 0;
          matArr[mOff + 7] = 0;
          matArr[mOff + 8] = syaw * indScale;
          matArr[mOff + 9] = 0;
          matArr[mOff + 10] = cy * indScale;
          matArr[mOff + 11] = 0;
          matArr[mOff + 12] = px;
          matArr[mOff + 13] = nearPosY;
          matArr[mOff + 14] = pz;
          matArr[mOff + 15] = 1;

          const clip = slot.clips[resolvedCode] || slot.clips[0];
          const speedScale = animSpeedScale[i];
          let rawElapsed = simTimeSec - sClipSince[i] * FIXED_DT;
          if (!Number.isFinite(rawElapsed) || rawElapsed < 0) rawElapsed = 0;

          let sampleTime = 0;
          let staggerHold = false;
          if (resolvedCode === CLIP_DEATH) {
            const dDelay = animDeathDelay[i];
            if (rawElapsed < dDelay) {
              sampleTime = 0;
              staggerHold = true;
            } else {
              sampleTime = (rawElapsed - dDelay) * speedScale;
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

          writeClipSample(clip, sampleTime, batch.poseRows.array, dst * 3);
          animLastSampleSec[i] = sampleTime;

          const pOff = dst * 4;
          const prevArr = batch.prevPoseRows.array;
          const bDur = animBlendDurSec[i];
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
          batch.hitFlash.array[dst] = hitVal;

          if (useDetail) actualNearLod1++;
          else actualNearLod2++;
          drewNear = true;
        }
      }

      if (!drewNear) {
        // 远替身剪影：严格按归一化单位几何体 × baseRadiusM/baseHeightM × restScale × scale[i]（无额外 1.75x 畸变倍率）
        if (actualFarImpostor < MAX_ZOMBIES) {
          const mul = roleSpec.restScale * indScale;
          let rScale = Math.fround(roleSpec.baseRadiusM * mul);
          let hScale = Math.fround(roleSpec.baseHeightM * mul);
          if (!Number.isFinite(rScale) || rScale <= 0) rScale = roleSpec.radiusM;
          if (!Number.isFinite(hScale) || hScale <= 0) hScale = roleSpec.heightM;
          const mOff = actualFarImpostor * 16;
          const cOff = actualFarImpostor * 3;
          const rOff = roleIdx * 3;

          if (isDyingCorpse) {
            // 倒地尸体贴平矩阵：将局部 +Y 身高轴倾倒 84° 贴地沿 yaw 展开 hScale * 0.88，竖直厚度压至 rScale * 0.44
            const lenScale = hScale * 0.88;
            const yCompress = 1 - sinkEase * 0.45;
            const thickScale = rScale * 0.44 * yCompress;
            const corpsePosY = py + 0.05 - sinkEase * (roleSpec.heightM * 0.42);
            farMatArr[mOff] = cy * rScale;
            farMatArr[mOff + 1] = 0;
            farMatArr[mOff + 2] = -syaw * rScale;
            farMatArr[mOff + 3] = 0;
            farMatArr[mOff + 4] = syaw * CORPSE_SIN_TILT * lenScale;
            farMatArr[mOff + 5] = CORPSE_COS_TILT * lenScale * yCompress;
            farMatArr[mOff + 6] = cy * CORPSE_SIN_TILT * lenScale;
            farMatArr[mOff + 7] = 0;
            farMatArr[mOff + 8] = syaw * CORPSE_COS_TILT * thickScale;
            farMatArr[mOff + 9] = -CORPSE_SIN_TILT * thickScale;
            farMatArr[mOff + 10] = cy * CORPSE_COS_TILT * thickScale;
            farMatArr[mOff + 11] = 0;
            farMatArr[mOff + 12] = px;
            farMatArr[mOff + 13] = corpsePosY;
            farMatArr[mOff + 14] = pz;
            farMatArr[mOff + 15] = 1;

            farColArr[cOff] = ROLE_IMPOSTOR_RGB[rOff] * 0.62;
            farColArr[cOff + 1] = ROLE_IMPOSTOR_RGB[rOff + 1] * 0.62;
            farColArr[cOff + 2] = ROLE_IMPOSTOR_RGB[rOff + 2] * 0.62;
            farPhaseArr[actualFarImpostor] = -1.0;
            farFreqArr[actualFarImpostor] = 0.0;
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
              farColArr[cOff] = ROLE_IMPOSTOR_RGB[rOff] * invMixT + 0.85 * mixT;
              farColArr[cOff + 1] = ROLE_IMPOSTOR_RGB[rOff + 1] * invMixT + 0.36 * mixT;
              farColArr[cOff + 2] = ROLE_IMPOSTOR_RGB[rOff + 2] * invMixT + 0.20 * mixT;
            } else {
              farColArr[cOff] = ROLE_IMPOSTOR_RGB[rOff];
              farColArr[cOff + 1] = ROLE_IMPOSTOR_RGB[rOff + 1];
              farColArr[cOff + 2] = ROLE_IMPOSTOR_RGB[rOff + 2];
            }
            farPhaseArr[actualFarImpostor] = phase * 6.2831853 + (entityId & 31) * 0.19;
            const beh = sBehavior ? sBehavior[i] : 0;
            const baseFreq = resolvedCode === CLIP_IDLE
              ? 2.4
              : (resolvedCode === CLIP_ATTACK || beh === HORDE_STATES.CHASE ? 6.6 : 5.2);
            farFreqArr[actualFarImpostor] = baseFreq * animFarFreqScale[i];
          }
          actualFarImpostor++;

          // 按完整 clusterId 分槽仅聚合可见活体远替身成员（死尸不再残留高空活体威胁底纹）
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
            }
          }
        }
      }
    }

    // 7) 提交近个体批次可见性与脏标记（严格保证单角色 ≤ 1 DC，总近个体 ≤ 14 DC）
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
          slot.coreBatch.mesh.instanceMatrix.needsUpdate = true;
          slot.coreBatch.poseRows.needsUpdate = true;
          slot.coreBatch.prevPoseRows.needsUpdate = true;
          slot.coreBatch.hitFlash.needsUpdate = true;
          nearActiveDC++;
        }
      }
      if (slot.detailBatch) {
        const showDetail = useDetail && cnt > 0;
        slot.detailBatch.mesh.count = showDetail ? cnt : 0;
        slot.detailBatch.mesh.visible = showDetail;
        if (showDetail) {
          slot.detailBatch.mesh.instanceMatrix.needsUpdate = true;
          slot.detailBatch.poseRows.needsUpdate = true;
          slot.detailBatch.prevPoseRows.needsUpdate = true;
          slot.detailBatch.hitFlash.needsUpdate = true;
          nearActiveDC++;
        }
      }
    }

    // 8) 提交远替身 DC #1
    farMesh.count = actualFarImpostor;
    farMesh.visible = actualFarImpostor > 0;
    if (actualFarImpostor > 0) {
      farMesh.instanceMatrix.needsUpdate = true;
      farMesh.instanceColor.needsUpdate = true;
      this._farSilhouettePhaseAttr.needsUpdate = true;
      this._farSilhouetteFreqAttr.needsUpdate = true;
    }

    // 9) 提交宏观簇贴地底纹 DC #2（滞回带 360..420m，按完整 ID 仅绘制可见远替身包络 + 片元级权威迷雾 discard）
    if (effectiveSpan >= FAR_FOOTPRINT_ENTER_SPAN) this._footprintActive = true;
    else if (effectiveSpan < FAR_FOOTPRINT_EXIT_SPAN) this._footprintActive = false;

    const fpMesh = this.farFootprintMesh;
    let activeFootprints = 0;
    let fpVisibleMembers = 0;
    let fpMaxRadiusM = 0;
    const totalClusters = clusters ? Math.min(MAX_CLUSTERS, clusters.clusterCount | 0) : 0;

    if (this._footprintActive && actualFarImpostor > 0) {
      const fpMatArr = fpMesh.instanceMatrix.array;
      const fpDenArr = this._clusterDensityArr;
      const support = this.support;
      const usedBuckets = this._fpUsedBuckets;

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
        this._fpDrawnClusterIds[activeFootprints] = this._fpClusterIds[bIdx];
        this._fpDrawnVisibleCounts[activeFootprints] = visCnt;
        this._fpDrawnRadii[activeFootprints] = drawR;
        activeFootprints++;
        fpVisibleMembers += visCnt;
        if (drawR > fpMaxRadiusM) fpMaxRadiusM = drawR;
      }
    }
    fpMesh.count = activeFootprints;
    fpMesh.visible = activeFootprints > 0;
    if (activeFootprints > 0) {
      fpMesh.instanceMatrix.needsUpdate = true;
      this._clusterDensityAttr.needsUpdate = true;
    }

    // 10) 严格更新守恒不变式与遥测标量
    const farSilDC = actualFarImpostor > 0 ? 1 : 0;
    const farFpDC = activeFootprints > 0 ? 1 : 0;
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
    d.farFootprintDrawCalls = farFpDC;
    d.estimatedTotalDrawCalls = nearActiveDC + farSilDC + farFpDC;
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
    const footprintSubmitted = (this.farFootprintMesh?.visible && this.farFootprintMesh.count > 0) ? this.farFootprintMesh.count : 0;
    checkMesh(this.farFootprintMesh, false, false);

    const footprints = [];
    if (footprintSubmitted > 0) {
      const fpArr = this.farFootprintMesh.instanceMatrix.array;
      for (let i = 0; i < footprintSubmitted; i++) {
        const mOff = i * 16;
        footprints.push({
          clusterId: this._fpDrawnClusterIds[i],
          visibleCount: this._fpDrawnVisibleCounts[i],
          radiusM: Number(this._fpDrawnRadii[i].toFixed(2)),
          cx: fpArr[mOff + 12],
          cz: fpArr[mOff + 14],
        });
      }
    }

    return {
      nearSubmitted,
      lod1Submitted,
      lod2Submitted,
      farSubmitted,
      footprintSubmitted,
      totalEntitySubmitted: nearSubmitted + farSubmitted,
      leakCount,
      hordeDrawCalls: this._hordeRenderedDrawCalls,
      uniqueNearPoseBuckets: posePhaseBuckets.size,
      nearBlendActiveCount,
      uniqueFarFreqBuckets: farFreqBuckets.size,
      footprints,
    };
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
      activeLod1Roles,
      ...this._diag,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.enabled = false;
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

  function pickRole(rand, index) {
    if (index < ROLE_COUNT) return index;
    let r = rand() * ROLE_WEIGHT_SUM;
    for (let i = 0; i < ROLE_COUNT; i++) {
      r -= ROLE_WEIGHTS[i];
      if (r <= 0) return i;
    }
    return 0;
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
