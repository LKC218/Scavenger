import * as THREE from 'three';
import { createSilhouetteSvg, GroundNameplateCollision } from '/ui/图标与标绘.mjs';
import { ProceduralVehicleLoader } from '/src/程序化载具/载具流式加载器.mjs';
import {
  buildVehicleRigHierarchy,
  stepVehicleAnimations,
} from '/src/程序化地图/载具动效控制.mjs';
import { FogOfWarEngine } from '/src/程序化地图/战争迷雾引擎.mjs';
import {
  DEFAULT_HORDE_CONFIG,
  FIXED_DT,
  HORDE_CLIPS,
  HORDE_CONTRACT_VERSION,
  HORDE_ENTITY_FLAGS,
  HORDE_ROLE_TABLE,
  HORDE_SOUND_KINDS,
  HORDE_STATES,
  HORDE_TERRAIN_RULES,
  createHordeClusterBuffer,
  createHordeState,
  pickDefaultHordeRoleIdx,
} from '/src/程序化地图/尸群/尸群契约.mjs';
import {
  HordeTieredRenderer,
  createFallbackHordeEngine,
  sampleFogVisibleExact,
} from '/src/程序化地图/尸群/尸群分级渲染.mjs';
import { BattlefieldBloodSeaLayer } from '/src/程序化地图/尸群/地表血海画布.mjs';
import { createHordeWorkerClient } from '/src/程序化地图/尸群/尸群仿真工作线程.mjs';
import {
  GLOBAL_BALANCE_SCALES,
  WEAPON_BLAST_BASE_BY_ID,
  deriveVehicleCombatStats,
  deriveWeaponStatsFromSourceRef,
  deriveHordeCombatRules,
  resolveVehicleDisplayName,
} from './数值基底与倍率规范.mjs';
import {
  createHordeCombat,
  COMBAT_EVENT_TYPES,
  VEHICLE_DAMAGE_TIERS,
  DAMAGE_SOURCES,
} from './尸群/攻防与尸体结算.mjs';
import { HordeSpatialAudioEngine } from './尸群/尸群空间声学.mjs';
import {
  DEFAULT_ROSTER_SLUGS,
  MAX_HERO_UNITS,
  DEPLOY_CATEGORY_QUOTAS,
  DEPLOY_CATEGORY_LABELS,
  normalizeDeployCategoryKey,
  resolveDeployCategory,
  computeDeployQuotaSummary,
  formatVehicleModelDesignation,
  formatUnitDisplayNames,
  resolveVehicleArchetype,
  isUnitAllowedByChannel,
  wrapAngleRad,
  planFleetCommand,
  dispatchFleetCommand,
  cancelFleetUnits,
} from '/src/交互系统/契约与仲裁.mjs';

import {
  DEFAULT_BATTLEFIELD_BOUNDS,
  computeNearestEdgeInbound,
  computeOrbitTangentEntry,
  getFixedWingSpec,
  resolveFixedWingInboundSpeedMps,
} from './固定翼底座.mjs';
import {
  resolveAirdropPayloadQuota,
  AIRDROP_DROGUE_SEC,
  AIRDROP_DESCENT_SPEED_MPS,
} from './运输机空投.mjs';
import { BattlefieldEconomyRunner } from './战区经济运行器.mjs';
import { safeTerrainHeightAt } from './高度支撑.mjs';

export const ROSTER_STORAGE_KEY = 'scavenger.roster.v1';
export {
  MAX_HERO_UNITS,
  DEPLOY_CATEGORY_QUOTAS,
  DEPLOY_CATEGORY_LABELS,
  normalizeDeployCategoryKey,
  resolveDeployCategory,
  computeDeployQuotaSummary,
  DEFAULT_BATTLEFIELD_BOUNDS,
  computeNearestEdgeInbound,
  computeOrbitTangentEntry,
};

/**
 * 读取 4B 武器库持久化的出击编队 slug 列表（最多 6 辆，默认 3 车）。
 */
export function readStoredRosterSlugs() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ROSTER_STORAGE_KEY) : null;
    if (!raw) return [...DEFAULT_ROSTER_SLUGS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter(s => typeof s === 'string' && s.trim()).slice(0, 6);
    }
  } catch {
    // 隐私模式或无存储时回退默认核心 3 车
  }
  return [...DEFAULT_ROSTER_SLUGS];
}

/**
 * 从 513x513 BACH 粗层高度二进制构造快速启动高度场，使首屏在 1.5s 内无需等待 4.8MB 精细高度场即可立即呈现立体地形！
 */
export function buildCoarseHeightfieldFallback(bachBuffer, bounds) {
  const dv = new DataView(bachBuffer);
  // BACH 头部: 4s magic, u32 ver, u32 w(513), u32 h(513), f32 minX, f32 minZ, f32 stepX, f32 stepZ
  const cw = dv.getUint32(8, true) || 513;
  const ch = dv.getUint32(12, true) || 513;
  const floats = new Float32Array(bachBuffer, 32, cw * ch);

  const minH = bounds.minH ?? -40.0;
  const maxH = bounds.maxH ?? 120.0;
  const invRange = 65534.0 / (maxH - minH);

  // 直接采用 513x513 粗层网格 (~526 KB) 极速初始化首屏，避免分配 81MB 临时缓冲
  const qGrid = new Uint16Array(cw * ch);
  for (let i = 0; i < cw * ch; i++) {
    const hVal = floats[i];
    qGrid[i] = Number.isFinite(hVal)
      ? Math.max(0, Math.min(65534, Math.round((hVal - minH) * invRange)))
      : 16383;
  }

  return {
    width: cw,
    height: ch,
    minX: bounds.minX,
    minZ: bounds.minZ,
    maxX: bounds.maxX,
    maxZ: bounds.maxZ,
    stepX: (bounds.maxX - bounds.minX) / (cw - 1),
    stepZ: (bounds.maxZ - bounds.minZ) / (ch - 1),
    minH,
    maxH,
    qGrid,
    roleGrid: null,
    nyGrid: null,
    bytes: qGrid.byteLength,
  };
}

function normalizeHordeSoundKind(k) {
  return (
    k === HORDE_SOUND_KINDS.DECOY ||
    k === HORDE_SOUND_KINDS.GUNFIRE ||
    k === HORDE_SOUND_KINDS.EXPLOSION ||
    k === HORDE_SOUND_KINDS.ENGINE
  ) ? k : HORDE_SOUND_KINDS.EXPLOSION;
}

const FW_STATE_LABELS = Object.freeze({
  orbit: '盘旋',
  approach: '进场',
  sprint: '高速直飞',
  transit: '切入',
  align: '对准',
  strafe: '扫射',
  rocket: '齐射',
  bomb: '投弹',
  missile: '导弹',
  egress: '脱离',
  rtb: '低油返航',
  damaged: '战损',
  crashing: '失控坠毁',
  crashed: '撞地损毁',
  crash: '坠毁',
});

const DEFAULT_HERO_PRESETS = Object.freeze({
  US_M1A2: {
    id: 'US_M1A2_01',
    name: 'M1A2 SEP v3',
    shortName: 'M1A2 SEP v3',
    fullModelName: 'M1A2 SEP v3',
    url: '/vehicles/US_M1A2.glb',
    color: 0x8d8266,
    bonus: 12,
    weapons: ['120mm 高爆 28', 'M1028 霰弹 14'],
    weaponRangeM: 180,
  },
  US_AH64D: {
    id: 'US_AH64D_01',
    name: 'AH-64D',
    shortName: 'AH-64D',
    fullModelName: 'AH-64D Apache',
    url: '/vehicles/US_AH64D.glb',
    color: 0x4b5742,
    bonus: 0,
    weapons: ['30mm 链炮 1200', 'AGM-114 ×8'],
    weaponRangeM: 220,
  },
  US_A10: {
    id: 'US_A10C_01',
    name: 'A-10C',
    shortName: 'A-10C',
    fullModelName: 'A-10C Thunderbolt II',
    url: '/vehicles/US_A10.glb',
    color: 0x6c767d,
    bonus: 0,
    weapons: ['GAU-8 30mm 1150', 'JDAM ×4'],
    weaponRangeM: 320,
  },
});

/**
 * G01 兼容空地载具（支持 4B 武器库最多 6 槽 129 车流式进场）与 100 单位混编交战控制器：
 * - 支持地面单位 4m A* 寻路绕行 + 多段队列 + 终点朝向转向；
 * - 支持旋翼直升机 30m 前瞻平滑抬升越障 + 原地悬停；
 * - 支持固定翼高空安全盘旋 + 目标点附近自动转入闭合盘旋；
 * - 集成 GroundNameplateCollision 贴身名牌避让与 100 混编性能隔离。
 */
export class TacticalVehicleAndCombatSystem {
  constructor({ scene, camera, hostElement, support, physicsEngine, loader, renderer = null, vehicleEnvMap = null, renderResolution = null, hordeOptions = null, vfxEngine = null }) {
    this.scene = scene;
    this.camera = camera;
    this.hostElement = hostElement;
    this.support = support;
    this.physics = physicsEngine;
    this.loader = loader;
    this.renderer = renderer;
    this.vehicleEnvMap = vehicleEnvMap;
    this.vfxEngine = vfxEngine || null;
    this._renderResolution = {
      width: Math.max(1, Number(renderResolution?.width) || 1208),
      height: Math.max(1, Number(renderResolution?.height) || 680),
    };

    this.root = new THREE.Group();
    this.root.name = 'TacticalVehicleAndCombatRoot';
    this.scene.add(this.root);

    // 独立 1 DrawCall 固定翼贴地投影软影根组（与 this.root 同级，绝不挂载于单机 unit.node 下，天然隔离 Live PiP 与 VFX 6 池）
    this.airShadowRoot = new THREE.Group();
    this.airShadowRoot.name = 'FixedWingGroundShadowRoot';
    this.scene.add(this.airShadowRoot);
    this._sunDir = new THREE.Vector3(-0.85, 1.45, 0.55).normalize();
    this._airShadowMat4 = new THREE.Matrix4();
    this._airShadowPos = new THREE.Vector3();
    this._airShadowQuat = new THREE.Quaternion();
    this._airShadowScale = new THREE.Vector3();
    this._airShadowUp = new THREE.Vector3(0, 1, 0);
    this._airShadowAlphas = new Float32Array(16);
    this.airGroundShadowMesh = null;
    this._airShadowAlphaAttr = null;
    this._airShadowTexture = null;
    this._buildAirGroundShadowMesh();

    // 贴身名牌 DOM 容器（挂载在画布宿主内，严密对齐 16:9 / 21:9 居中框，位于标绘层上方）
    this.nameplateHost = document.createElement('div');
    this.nameplateHost.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:110;overflow:hidden;';
    (this.hostElement || document.body).appendChild(this.nameplateHost);

    this.heroUnits = [];
    this.selectedUnitId = 'US_M1A2_01';
    this.selectedIds = new Set(['US_M1A2_01']);
    this.hoveredUnitId = null;
    this.channelFilter = 'all';
    this.onSelectUnit = null;
    this.onLabelPointerDown = null;
    this.onLabelHover = null;

    this.runId = `scv-${Date.now().toString(36)}`;
    this.commandSerial = 0;
    this.lastCommandResult = null;
    this._catalogPromise = null;
    this._catalogBySlug = new Map();
    this._vehicleStreamLoader = null;

    // 100 混编负载与弹道特效池
    this.combatMode = 'g01_vehicles';
    this.squadUnits = [];
    this._friendlySquadUnits = [];
    this.projectiles = [];
    this._buildBatchCombatMeshes();

    // 热路径预分配数学对象与宿主尺寸缓存（清零每帧 clientWidth/Height 回流与临时 GC）
    this._projVec = new THREE.Vector3();
    this._tmpMat4 = new THREE.Matrix4();
    this._nameplateItems = [];
    this._isHostDomElement = Boolean(this.hostElement && typeof Element === 'function' && this.hostElement instanceof Element);
    this._hostW = Math.max(1, Number(this.hostElement?.clientWidth) || 1280);
    this._hostH = Math.max(1, Number(this.hostElement?.clientHeight) || 720);
    this._hostResizeObserver = null;
    this._onWindowResize = () => this.syncHostSize();
    if (this._isHostDomElement && typeof ResizeObserver === 'function') {
      this._hostResizeObserver = new ResizeObserver(entries => {
        const entry = entries[entries.length - 1];
        const cr = entry?.contentRect;
        if (cr && cr.width > 0 && cr.height > 0) {
          this._hostW = Math.max(1, Math.round(cr.width));
          this._hostH = Math.max(1, Math.round(cr.height));
        }
      });
      this._hostResizeObserver.observe(this.hostElement);
    }
    if (this._isHostDomElement && typeof window !== 'undefined') {
      window.addEventListener('resize', this._onWindowResize);
    }

    // 9km 战场战争迷雾权威数据层（fog-of-war-v1：256×256 10Hz 双通道 + 纯建筑 OBB 静态缓存）
    this.fogOfWar = new FogOfWarEngine({
      width: 256,
      height: 256,
      tickIntervalSec: 0.1,
      terrainSupport: this.support,
      enableStaticOcclusionCache: true,
      buildingOcclusionRasterizer: (outGrid, gridW, gridH, bounds, ix0, iz0, ix1, iz1) => {
        if (!this.physics || typeof this.physics.rasterizeBuildingOcclusionRegion !== 'function') return;
        this.physics.rasterizeBuildingOcclusionRegion(outGrid, gridW, gridH, bounds, ix0, iz0, ix1, iz1, 1.5);
      },
      occlusionQuery: (x0, z0, x1, z1) => {
        if (!this.physics) return false;
        if (typeof this.physics.isPointBlockedByBuildingOBB === 'function') {
          return Boolean(this.physics.isPointBlockedByBuildingOBB(x1, z1, 1.5));
        }
        if (typeof this.physics.isPointBlocked === 'function') {
          return Boolean(this.physics.isPointBlocked(x1, z1, 3.0));
        }
        return false;
      },
    });
    this._fogLastNowSec = 0;
    this._inboundLaneSlots = new Map();

    // 9km 尸群分级渲染与行为引擎极薄挂载（SCAV-34：默认惰性启动，严禁阻塞冷启，隔离模式 0 请求 0 DC）
    this._hordeAllowed = Boolean(hordeOptions?.enabled);
    this._hordeFogRevealOverride = Boolean(hordeOptions?.fogRevealOverride);
    this._hordeBaseUrl = hordeOptions?.baseUrl || '/zombies-v1';
    this._hordeInitPopulation = Number.isInteger(hordeOptions?.population) ? hordeOptions.population : 750;
    this._hordeInitFocusCenter = (
      hordeOptions?.focusCenter &&
      Number.isFinite(hordeOptions.focusCenter.x) &&
      Number.isFinite(hordeOptions.focusCenter.z)
    ) ? { ...hordeOptions.focusCenter } : null;
    this._hordeExternalTargets = [];
    this._hordeVirtualRecon = null;
    this._hordeFogUnitsScratch = [];
    this._activeFogUnitsScratch = [];
    this._extraFogUnitsProvider = null;
    this._hordeVirtualReconUnit = {
      id: 'horde_lab_virtual_recon',
      role: 'uav',
      iconKind: 'uav',
      archetype: 'fixed_wing_uav',
      faction: 'friendly',
      alive: true,
      destroyed: false,
      evacuated: false,
      visionRangeM: 220,
      reconProfile: {
        shape: 'circle',
        highRadiusFactor: 1.0,
        lowRadiusFactor: 1.0,
        corridorHalfWidthFactor: 0,
        corridorForwardFactor: 0,
        ewPulseRadiusFactor: 0,
        writesExploredG: true,
        highPenetrationTier: 255,
        lowPenetrationTier: 255,
        ignoresGroundOcclusion: true,
      },
      altitudeMode: 'low',
      node: { visible: true, position: { x: 0, y: 80, z: 0 }, rotation: { y: 0 } },
    };
    this._editorActive = false;
    this._hordeBootDeferred = false;
    this._hordeEngineKind = 'none';
    this.hordeEngine = null;
    this.hordeRenderer = null;
    this._hordeSharedState = null;
    this._hordeSharedClusters = null;
    this._hordeEngineInitPromise = null;
    this._hordeBootPromise = null;
    this._hordeSimAccumSec = 0;
    this._hordeSoundSeq = 0;
    this._hordeRecentSoundIds = new Uint32Array(64);
    this._hordeRecentSoundCursor = 0;
    this._hordeLastSimMs = 0;
    this._hordeLastSyncMs = 0;
    this._hordeFocus = { x: 0, z: 85 };
    this._hordeNavDirtyListeners = new Set();
    this._hordeSupportHint = { referenceY: 0 };
    this._hordeSupportOut = { state: 'ready', supported: true, y: 0, height: 0, role: 1, normalY: 1, waterHeight: NaN, waterDepth: 0, isWater: false };
    this._hordeMudCraterBuf = new Float32Array(HORDE_TERRAIN_RULES.craterMaxZones * 5);
    this._hordeMudCraterVersion = -1;
    this._hordeSoundScratch = {
      id: 0,
      kind: HORDE_SOUND_KINDS.EXPLOSION,
      x: 0,
      z: 0,
      radiusM: 300,
      weight: 1.0,
      intensity: 1.0,
      durationSec: 6,
      ttlSec: 6,
      nowSec: 0,
    };
    this._drainNowSec = 0;
    this._drainLastKilledSlot = -1;
    this._drainDeathCount = 0;
    this._drainGibCount = 0;
    this._drainBlastKillCount = 0;
    this._drainBlastKillSumX = 0;
    this._drainBlastKillSumZ = 0;
    this._drainBlastMaxOuterM = 0;
    this._drainLaunchedBodies = 0;
    this._pendingBlastFountain = { active: false, x: 0, z: 0, outerM: 0, expiresAtSec: 0 };
    this._launchBodyOpts = { variant: 0, scale: 1.0, delaySec: 0, yaw: 0, seed: 0 };
    this._drainDeathSumX = 0;
    this._drainDeathSumZ = 0;
    this._drainMeleeHitCount = 0;
    this._drainMeleeSumX = 0;
    this._drainMeleeSumZ = 0;
    this._vfxBloodDir = { x: 0, y: 0, z: 0 };
    this._impactFeedbackScratch = {
      slot: -1,
      entityId: 0,
      dirX: 0,
      dirY: 0,
      dirZ: 0,
      impulse: 0,
      killed: false,
      gibbed: false,
      blastDistM: 0,
      blastOuterM: 0,
      timeSec: 0,
    };
    this._onCameraTrauma = null;
    this._cameraShakeEnabled = true;
    this.hordeAudio = null;
    this._hordeAudioStepArgs = {
      state: null,
      clusters: null,
      fogSnapshot: null,
      fogRevealOverride: false,
      nowSec: 0,
      active: false,
    };
    this._hordeAudioBurstArgs = {
      kind: 'death',
      x: 0,
      z: 0,
      count: 0,
      gibCount: 0,
      nowSec: 0,
      fogSnapshot: null,
      fogRevealOverride: false,
    };
    this._onDrainPresentationEvent = (evt) => {
      if (evt.type === COMBAT_EVENT_TYPES.HIT) {
        if (evt.hp > 0 && this.hordeRenderer) {
          const fb = this._impactFeedbackScratch;
          fb.slot = evt.zombieSlot;
          fb.entityId = evt.zombieId;
          fb.dirX = evt.dirX || 0;
          fb.dirY = evt.dirY || 0;
          fb.dirZ = evt.dirZ || 0;
          fb.impulse = evt.impulse || 0.4;
          fb.killed = false;
          fb.gibbed = false;
          fb.timeSec = this._drainNowSec;
          this.hordeRenderer.notifyImpactFeedback?.(fb);
        }
        return;
      }
      if (evt.type === COMBAT_EVENT_TYPES.KILL || evt.type === COMBAT_EVENT_TYPES.CRUSH_KILL) {
        const isCrush = evt.type === COMBAT_EVENT_TYPES.CRUSH_KILL;
        const gibTier = isCrush ? 2 : (evt.gibbed | 0);
        const isHeavyGib = gibTier >= 2;
        const bOuter = evt.blastOuterM || 0;
        const bDist = evt.blastDistM || 0;
        this._drainLastKilledSlot = evt.zombieSlot;
        let wasLaunched = false;
        if (Number.isFinite(evt.x) && Number.isFinite(evt.z)) {
          this._drainDeathCount++;
          if (isHeavyGib) this._drainGibCount++;
          this._drainDeathSumX += evt.x;
          this._drainDeathSumZ += evt.z;
          const isFireKill = evt.sourceKind === DAMAGE_SOURCES.FLAME || evt.sourceKind === DAMAGE_SOURCES.RESIDUAL_FIRE || evt.sourceKind === DAMAGE_SOURCES.COOK_OFF;
          const eid = (evt.zombieId >>> 0) || (this._drainDeathCount * 2654435761) >>> 0;
          const hBlood = ((eid * 1597334677) >>> 0) / 4294967296;
          if (isFireKill) {
            if (evt.sourceKind === DAMAGE_SOURCES.COOK_OFF && hBlood < 0.35) this.bloodSeaLayer?.stampCharSpot?.(evt.x, evt.z, 1.65);
          } else {
            const shouldStampBlood = bOuter < 9.0 || bDist < bOuter * 0.36 || isCrush || hBlood < 0.42;
            if (shouldStampBlood) this.bloodSeaLayer?.stampKill(evt.x, evt.z, evt.yaw, isCrush ? 'crush' : (isHeavyGib ? 'gib' : 'kill'), evt.dirX || 0, evt.dirZ || 0);
            const shouldScatterChunk = bOuter < 9.0 || bDist < bOuter * 0.42 || (this._drainDeathCount & 3) === 0;
            if (shouldScatterChunk && (this._drainDeathCount <= 120 || (this._drainDeathCount & 3) === 0)) {
              this.vfxEngine?.scatterZombieBloodChunks?.(evt.x, evt.z, evt.dirX || 0, evt.dirZ || 0, isHeavyGib, this._drainNowSec);
            }
          }
          // 爆炸击杀分层：累计真实爆炸击杀数，中圈按波前抽样接管 10~52 具高抛翻滚尸骸（与地面倒伏尸体严格互斥零重影）
          if (bOuter >= 4.0) {
            this._drainBlastKillCount++;
            this._drainBlastKillSumX += evt.x;
            this._drainBlastKillSumZ += evt.z;
            if (bOuter > this._drainBlastMaxOuterM) this._drainBlastMaxOuterM = bOuter;
            const launchCap = bOuter >= 16.0 ? 52 : (bOuter >= 9.0 ? 32 : 10);
            const inLaunchRing = bOuter < 7.0 ? (bDist >= 0.4) : (bDist >= bOuter * 0.26 && bDist <= bOuter * 0.96);
            if (inLaunchRing && this._drainLaunchedBodies < launchCap && this.vfxEngine?.launchBlastBody) {
              const h0 = ((eid * 2246822519) >>> 0) / 4294967296;
              const h1 = (((eid ^ 0x9e3779b9) * 3266489917) >>> 0) / 4294967296;
              const h2 = (((eid ^ 0x85ebca6b) * 668265263) >>> 0) / 4294967296;
              const acceptProb = bOuter >= 16.0 ? 0.34 : (bOuter >= 9.0 ? 0.48 : 0.85);
              if (this._drainLaunchedBodies < 14 || h0 <= acceptProb) {
                let ux = evt.dirX || 0;
                let uz = evt.dirZ || 0;
                const uLen = Math.hypot(ux, uz);
                if (uLen > 1e-4) {
                  ux /= uLen;
                  uz /= uLen;
                } else {
                  const ang = h1 * Math.PI * 2;
                  ux = Math.cos(ang);
                  uz = Math.sin(ang);
                }
                const distNorm = Math.max(0, Math.min(1, bDist / Math.max(4.0, bOuter)));
                const powerScale = bOuter >= 16.0 ? 1.38 : (bOuter >= 9.0 ? 1.04 : 0.72);
                const horizSpd = (12.0 + (1.0 - distNorm) * 13.5 + h1 * 5.2) * powerScale;
                const vertSpd = (11.0 + (1.0 - distNorm) * 8.6 + h2 * 4.2) * powerScale;
                const lo = this._launchBodyOpts;
                lo.variant = h2 < 0.56 ? 0 : (h2 < 0.85 ? 1 : 2);
                lo.scale = 1.02 + h1 * 0.24;
                lo.delaySec = bDist > 0.6 ? Math.min(0.32, (bDist / 96.0) * (0.86 + h0 * 0.28)) : 0;
                lo.yaw = Number.isFinite(evt.yaw) ? evt.yaw : (h1 * Math.PI * 2);
                lo.seed = h0;
                if (this.vfxEngine.launchBlastBody(evt.x, evt.y, evt.z, ux * horizSpd, vertSpd, uz * horizSpd, lo)) {
                  this._drainLaunchedBodies++;
                  wasLaunched = true;
                }
              }
            }
          }
        }
        if (this.hordeRenderer) {
          const fb = this._impactFeedbackScratch;
          fb.slot = evt.zombieSlot;
          fb.entityId = evt.zombieId;
          fb.dirX = evt.dirX || 0;
          fb.dirY = evt.dirY || 0;
          fb.dirZ = evt.dirZ || 0;
          fb.impulse = evt.impulse || 0;
          fb.killed = true;
          fb.gibbed = gibTier > 0;
          fb.blastDistM = bDist;
          fb.blastOuterM = bOuter;
          fb.launchedBody = wasLaunched;
          fb.timeSec = this._drainNowSec;
          this.hordeRenderer.notifyImpactFeedback?.(fb);
        }
        return;
      }
      if (evt.type === COMBAT_EVENT_TYPES.BLOOD_BURST && this.vfxEngine) {
        if (evt.sourceKind === DAMAGE_SOURCES.FLAME || evt.sourceKind === DAMAGE_SOURCES.RESIDUAL_FIRE) return;
        const burstSeq = ++this._drainBloodBurstSeen;
        // 高并发激战（单帧 >18 笔血雾请求）采用确定性步长均匀抽样 + 焦点优先放行，
        // 彻底杜绝数组前 15 只吃光单帧血雾名额、后 500 只一滴血不喷
        if (burstSeq > 18) {
          const fdx = (evt.x || 0) - this._hordeFocus.x;
          const fdz = (evt.z || 0) - this._hordeFocus.z;
          const nearFocus = (fdx * fdx + fdz * fdz) <= 75 * 75;
          const stride = burstSeq <= 72 ? (nearFocus ? 2 : 3) : (burstSeq <= 220 ? (nearFocus ? 3 : 6) : (nearFocus ? 5 : 10));
          if ((burstSeq % stride) !== 0) return;
        }
        this._vfxTmpPos.set(evt.x, evt.y, evt.z);
        const opts = this._bloodBurstOpts;
        const gibTier = evt.sourceKind === DAMAGE_SOURCES.CRUSH ? 2 : (evt.gibbed | 0);
        const isHeavyGib = gibTier >= 2;
        if ((isHeavyGib && (evt.impulse >= 1.35 || evt.sourceKind === DAMAGE_SOURCES.FIXED_WING)) || (burstSeq > 24 && isHeavyGib)) {
          opts.kind = 'blast_group';
        } else if (isHeavyGib) {
          opts.kind = 'gib';
        } else if (gibTier === 1 || evt.zombieSlot === this._drainLastKilledSlot || evt.hp <= 0) {
          opts.kind = 'kill';
        } else {
          opts.kind = 'hit';
        }
        const dx = evt.dirX || 0;
        const dy = evt.dirY || 0;
        const dz = evt.dirZ || 0;
        if (dx * dx + dy * dy + dz * dz > 1e-4) {
          this._vfxBloodDir.x = dx;
          this._vfxBloodDir.y = dy;
          this._vfxBloodDir.z = dz;
          opts.dir = this._vfxBloodDir;
        } else {
          opts.dir = null;
        }
        // V2 冲击波波前错峰延迟：与尸群分级渲染器保持同速 (~105 m/s) 逐圈爆出立体血块
        opts.delaySec = (evt.blastOuterM >= 4.0 && evt.blastDistM > 0.6)
          ? Math.min(0.24, evt.blastDistM / 105.0)
          : 0;
        opts.scale = evt.sourceKind === DAMAGE_SOURCES.CRUSH ? 1.25 : (isHeavyGib ? 1.15 : 0.98);
        opts.simNowSec = this._drainNowSec;
        this.vfxEngine.spawnBloodBurst?.(this._vfxTmpPos, opts);
      }
    };
    this._onDrainVehicleEvent = (evt) => {
      const u = this._hordeCombatUnitById.get(evt.combatUnitId) || null;
      if (evt.type === COMBAT_EVENT_TYPES.VEHICLE_STATE_CHANGE) {
        if (u && u.alive && !u.destroyed) {
          if (evt.hp < u.hp - 1e-9) u._lastDamagedSec = this._drainNowSec;
          u.hp = evt.hp;
          u.damageTier = evt.to;
        }
      } else if (evt.type === COMBAT_EVENT_TYPES.VEHICLE_DESTROYED) {
        if (u && u.alive && !u.destroyed) {
          u.hp = 0;
          u.damageTier = VEHICLE_DAMAGE_TIERS.DESTROYED;
          this._handleUnitDestroyed(u, this._drainNowSec);
        }
      }
    };
    this._boundSampleSupportZeroAlloc = (x, z, referenceY, out) => this._sampleSupportZeroAlloc(x, z, referenceY, out);
    this._hordeTargetPool = Array.from({ length: 64 }, () => ({
      id: '',
      combatUnitId: 0,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      halfWidthM: 1.8,
      halfLengthM: 3.8,
      speedMps: 0,
      kind: 'ground',
      role: 'ground',
      heightM: 0,
      usesFuelConstraint: false,
      alive: true,
      active: true,
      destroyed: false,
      evacuated: false,
    }));
    this._hordeTargetsBuf = [];
    this._hordeTargetsBuf.targets = this._hordeTargetsBuf;
    this._hordeTargetsBuf.count = 0;
    this._hordeTargetsBuf.nowSec = 0;

    // SCAV-38：全武器实战攻防、尸体池结算、96 槽地面/旋翼实弹池与唯一共享残骸（热路径零堆分配）
    this._nextCombatUnitId = 0;
    this._hordeCombat = null;
    this._hordeCombatRules = deriveHordeCombatRules(FIXED_DT, DEFAULT_HORDE_CONFIG.capacity, 64, GLOBAL_BALANCE_SCALES);
    this._hordeCombatUnitById = new Map();
    this.wreckUnits = [];
    this._maxWrecks = this._hordeCombatRules.wrecks.maxWrecks;
    this._wreckTtlSec = this._hordeCombatRules.wrecks.ttlSec;
    this._wreckFadeSec = this._hordeCombatRules.wrecks.fadeSec;
    this._vehiclesDestroyedCount = 0;
    this._sharedWreckMaterial = new THREE.MeshStandardMaterial({
      color: 0x262320,
      roughness: 0.92,
      metalness: 0.12,
    });
    this._vfxTmpPos = new THREE.Vector3();
    this._vfxTmpDir = new THREE.Vector3();
    this._muzzleTmpPos = new THREE.Vector3();
    this._unitGunfireSoundScratch = {
      id: 0,
      kind: HORDE_SOUND_KINDS.GUNFIRE,
      x: 0,
      z: 0,
      radiusM: 210,
      weight: 0.65,
      durationSec: 4.5,
      nowSec: 0,
    };
    this._unitEngineSoundScratch = {
      id: 0,
      kind: HORDE_SOUND_KINDS.ENGINE,
      x: 0,
      z: 0,
      radiusM: 60,
      weight: 0.30,
      durationSec: 1.6,
      nowSec: 0,
    };
    this._directHitScratch = {
      hit: false,
      slot: -1,
      directSlot: -1,
      id: 0,
      directId: 0,
      entityId: 0,
      t: Infinity,
      x: 0,
      y: 0,
      z: 0,
    };
    this._bloodBurstOpts = { kind: 'hit', dir: null, scale: 1.0, delaySec: 0, simNowSec: 0 };
    this._dmgSmokeOpts = { isCrashWreck: false, scale: 1.0, flameIntensity: 0.0, simNowSec: 0 };
    this._poseSyncScratch = { x: 0, y: 0, z: 0, yaw: 0, speedMps: 0, alive: true, active: true, evacuated: false };
    this._groundImpactScratch = {
      x: 0,
      y: 0,
      z: 0,
      damage: 0,
      splashInnerM: 0,
      splashOuterM: 0,
      edgeMultiplier: 0,
      directSlot: -1,
      directId: 0,
      canBlastThroughWalls: false,
      sourceKind: DAMAGE_SOURCES.GROUND,
      fromGroundUnit: false,
      tier: 'none',
    };
    this._groundProjectilePoolSize = 96;
    this._groundProjectiles = Array.from({ length: 96 }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      prevX: 0,
      prevY: 0,
      prevZ: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      maxLife: 0,
      traveledDist: 0,
      weaponId: '',
      kind: 'tracer30mm',
      visualKind: 'tracer30mm',
      sourceKind: DAMAGE_SOURCES.GROUND,
      attackerId: '',
      damage: 0,
      splashInnerM: 0,
      splashOuterM: 0,
      edgeMultiplier: 0,
      canBlastThroughWalls: false,
      explosionTier: 'none',
      isTracer: true,
      roundIndex: 0,
      tracerColor: 'red',
    }));
    this._groundProjectileRoundSeq = 0;
    this._groundProjectilesActive = 0;
    this._hordeFogSnapView = {
      width: 0,
      height: 0,
      bounds: null,
      gridVersion: -1,
      updatedAtSec: 0,
      enabled: false,
      currRGBA: null,
    };
    this._boundSyncFogEnemies = (list, t) => this.syncFogEnemies(list, t);
    this._boundIsHordeActive = () => this._isHordeActive();
    this._airdropCountProvider = null;
    this.economyRunner = new BattlefieldEconomyRunner({
      initialTotalZombies: 25000,
      scales: GLOBAL_BALANCE_SCALES,
      onUnitRestored: (ally, hpDelta) => {
        if (ally && hpDelta > 1e-6 && this._hordeCombat && ally.combatUnitId && ally._hordeCombatRegistered) {
          this._unregisterUnitFromHordeCombat(ally);
          this._registerUnitInHordeCombat(ally);
        }
      },
    });
    this._hordeSyncArgs = {
      state: null,
      clusters: null,
      camera: this.camera,
      span: 135,
      focusX: 0,
      focusZ: 85,
      timeSec: 0,
      interpAlpha: 1.0,
      fogSnapshot: this._hordeFogSnapView,
      syncFogEnemies: this._boundSyncFogEnemies,
    };
    this._hordeMetricsOut = {
      contractVersion: HORDE_CONTRACT_VERSION,
      count: 0,
      aliveCount: 0,
      dyingCount: 0,
      tick: 0,
      simTimeSec: 0,
      defaultHp: 100,
      zoneInitialCounts: new Uint16Array(3),
      zoneAliveCounts: new Uint16Array(3),
      zoneDeadCounts: new Uint16Array(3),
    };
    // 单一路径订阅物理 OBB 变更，彻底杜绝建筑增删改引起导航失效 3× 重复触发
    this._unsubPhysicsOcclusionDirty = typeof this.physics?.onOcclusionDirty === 'function'
      ? this.physics.onOcclusionDirty(evt => this.invalidateHordeNavigation(evt))
      : null;
    this._disposed = false;
  }

  syncHostSize() {
    if (!this.hostElement) return;
    const cw = Number(this.hostElement.clientWidth);
    const ch = Number(this.hostElement.clientHeight);
    if (cw > 0) this._hostW = Math.round(cw);
    if (ch > 0) this._hostH = Math.round(ch);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._hordeBootDeferred = false;
    this._clearGroundProjectiles();
    this._clearAllWrecks();
    this._unsubPhysicsOcclusionDirty?.();
    this._unsubPhysicsOcclusionDirty = null;
    this._hordeNavDirtyListeners.clear();
    if (this._hordeCombat) {
      this._hordeCombat.dispose?.();
      this._hordeCombat = null;
    }
    this._hordeCombatUnitById.clear();
    if (this.hordeRenderer) {
      this.hordeRenderer.dispose();
      this.hordeRenderer = null;
    }
    if (this.bloodSeaLayer) {
      this.bloodSeaLayer.dispose();
      this.bloodSeaLayer = null;
    }
    if (this._hordeWorkerClient) {
      this._hordeWorkerClient.dispose();
      this._hordeWorkerClient = null;
    }
    if (this.hordeAudio) {
      this.hordeAudio.dispose();
      this.hordeAudio = null;
    }
    if (this.hordeEngine) {
      this.hordeEngine.dispose?.();
      this.hordeEngine = null;
    }
    this._hordeSharedState = null;
    this._hordeSharedClusters = null;
    if (this._sharedWreckMaterial) {
      this._sharedWreckMaterial.dispose?.();
      this._sharedWreckMaterial = null;
    }
    if (this._hostResizeObserver) {
      this._hostResizeObserver.disconnect();
      this._hostResizeObserver = null;
    }
    if (this._isHostDomElement && typeof window !== 'undefined') {
      window.removeEventListener('resize', this._onWindowResize);
    }
  }

  _isHordeActive() {
    return Boolean(
      !this._disposed &&
      this._hordeAllowed &&
      !this._editorActive &&
      this.combatMode === 'g01_vehicles'
    );
  }

  isHordeCombatActive() {
    return Boolean(this._isHordeActive() && this._hordeCombat);
  }

  attachSpatialAudio(spatialAudio) {
    if (this._disposed || !this._hordeAllowed || !spatialAudio) return null;
    if (!this.hordeAudio) {
      this.hordeAudio = new HordeSpatialAudioEngine({ spatialAudio });
    } else {
      this.hordeAudio.attachSpatialAudio(spatialAudio);
    }
    return this.hordeAudio;
  }

  _writeUnsupportedSupportOut(target) {
    target.state = 'unsupported';
    target.supported = false;
    target.y = NaN;
    target.height = NaN;
    target.role = 0;
    target.normalY = 0;
    target.waterHeight = NaN;
    target.waterDepth = 0;
    target.isWater = false;
    return false;
  }

  _sampleSupportZeroAlloc(x, z, referenceY, out) {
    const target = out || this._hordeSupportOut;
    const sup = this.support;
    if (!sup || !Number.isFinite(x) || !Number.isFinite(z)) {
      return this._writeUnsupportedSupportOut(target);
    }
    if (typeof sup.queryZeroAlloc === 'function') {
      return sup.queryZeroAlloc(x, z, referenceY, target);
    }

    // 仅在非标准桩对象未实现 queryZeroAlloc 时回退 querySupport/query
    const hint = this._hordeSupportHint;
    hint.referenceY = referenceY;
    const res = sup.querySupport ? sup.querySupport(x, z, hint) : sup.query?.(x, z, hint);
    if (!res || res.state !== 'ready' || !Number.isFinite(res.height)) {
      return this._writeUnsupportedSupportOut(target);
    }
    const wDepth = Number.isFinite(res.waterDepth) ? res.waterDepth : 0;
    target.state = 'ready';
    target.supported = true;
    target.y = res.height;
    target.height = res.height;
    target.role = res.role || 1;
    target.normalY = Number.isFinite(res.normalY) ? res.normalY : 0.98;
    target.waterHeight = Number.isFinite(res.waterHeight) ? res.waterHeight : NaN;
    target.waterDepth = wDepth;
    target.isWater = res.role === 5 || wDepth > 0.15;
    return true;
  }

  _buildHordeEnvironment() {
    const self = this;
    return {
      sampleSupport(x, z, referenceY, out) {
        return self._sampleSupportZeroAlloc(x, z, referenceY, out);
      },
      getObbsInBounds(minX, minZ, maxX, maxZ) {
        if (!self.physics || typeof self.physics.getActiveOBBsInBounds !== 'function') return [];
        return self.physics.getActiveOBBsInBounds(minX, minZ, maxX, maxZ);
      },
      // 统一收敛至 _hordeNavDirtyListeners 单一枢纽，避免与 physics.onOcclusionDirty 叠加重复触发
      subscribeNavigationDirty(listener) {
        if (typeof listener !== 'function') return () => {};
        self._hordeNavDirtyListeners.add(listener);
        return () => {
          self._hordeNavDirtyListeners.delete(listener);
        };
      },
    };
  }

  _normalizeHordeSpawnOpts(opts = {}) {
    const capacity = this._hordeSharedState?.capacity ?? DEFAULT_HORDE_CONFIG.capacity;
    const rawPreset = typeof opts?.preset === 'string' && opts.preset.trim() ? opts.preset.trim() : 'airbase_default';
    const preset = rawPreset === 'default' ? 'airbase_default' : rawPreset;
    const rawCount = opts?.count !== undefined && opts.count !== null
      ? opts.count
      : (opts?.population !== undefined && opts.population !== null ? opts.population : this._hordeInitPopulation);
    const parsed = Number(rawCount);
    const count = Number.isFinite(parsed)
      ? Math.max(0, Math.min(capacity, Math.floor(parsed)))
      : this._hordeInitPopulation;

    const normalized = { preset, count, population: count };
    const fc = opts?.focusCenter;
    const hasExplicitFocus = Boolean(
      (fc && Number.isFinite(fc.x) && Number.isFinite(fc.z)) ||
      (Number.isFinite(opts?.focusX) && Number.isFinite(opts?.focusZ)),
    );
    if (hasExplicitFocus) {
      const fx = Number.isFinite(fc?.x) ? fc.x : opts.focusX;
      const fz = Number.isFinite(fc?.z) ? fc.z : opts.focusZ;
      const focusCenter = { x: fx, z: fz };
      if (Number.isFinite(fc?.radiusM) && fc.radiusM > 0) focusCenter.radiusM = fc.radiusM;
      normalized.focusCenter = focusCenter;
      normalized.focusX = fx;
      normalized.focusZ = fz;
    }
    if (Number.isInteger(opts?.seed)) normalized.seed = opts.seed;
    return normalized;
  }

  _adaptFallbackHordeEngine(rawEngine) {
    if (!rawEngine || typeof rawEngine.setCombatHooks === 'function') return rawEngine;
    const self = this;
    const state = rawEngine.getState();
    const ALIVE_BIT = HORDE_ENTITY_FLAGS.ALIVE;
    const ACTIVE_BIT = HORDE_ENTITY_FLAGS.ACTIVE;
    const CHASE_STATE = HORDE_STATES.CHASE;
    const ATTACK_CLIP = HORDE_CLIPS.ATTACK;
    const MOVE_CLIP = HORDE_CLIPS.MOVE;
    const meleeSlots = new Int32Array(state.capacity);
    const meleeUnitIds = new Int32Array(state.capacity);
    const stepCtx = { tick: 0, simTimeSec: 0, meleeSlots, meleeUnitIds, meleeCount: 0 };
    const resetCtx = { tick: 0 };
    const suppressedCorpses = new Uint16Array(state.capacity);
    const stepResult = { stepsRun: 0, stepSeq: 0, lastStepMs: 0, alpha: 0, remainderSec: 0 };
    const MAX_FT = 64;
    const tCombatId = new Int32Array(MAX_FT);
    const tX = new Float64Array(MAX_FT);
    const tY = new Float64Array(MAX_FT);
    const tZ = new Float64Array(MAX_FT);
    const tHW = new Float64Array(MAX_FT);
    const tHL = new Float64Array(MAX_FT);
    const tCos = new Float64Array(MAX_FT);
    const tSin = new Float64Array(MAX_FT);
    let tCount = 0;
    let meleeReachM = this._hordeCombatRules.melee.reachM;
    let meleeMaxHeightDeltaM = this._hordeCombatRules.melee.maxHeightDeltaM;
    let combatHooks = null;
    let accumSec = 0;
    let disposed = false;

    const runSpawn = (opts) => {
      if (disposed) return null;
      accumSec = 0;
      tCount = 0;
      const fn = rawEngine.initPreset || rawEngine.spawnPreset;
      const res = fn?.(opts);
      resetCtx.tick = state.tick;
      combatHooks?.onReset?.(resetCtx);
      return res;
    };

    const runSetTargets = (frame) => {
      tCount = 0;
      const list = Array.isArray(frame) ? frame : (Array.isArray(frame?.targets) ? frame.targets : null);
      const count = list ? Math.min(list.length, Number.isFinite(frame?.count) ? frame.count : list.length) : 0;
      if (list) {
        for (let i = 0; i < count && tCount < MAX_FT; i++) {
          const t = list[i];
          if (!t || t.alive === false || t.destroyed || t.evacuated || t.active === false || t.usesFuelConstraint) continue;
          const kind = t.kind || t.role || 'ground';
          const hM = Number.isFinite(t.heightM) ? t.heightM : 0;
          if (kind !== 'ground' || hM > 8.0) continue;
          const cid = t.combatUnitId;
          if (!Number.isInteger(cid) || cid <= 0 || !Number.isFinite(t.x) || !Number.isFinite(t.z)) continue;
          tCombatId[tCount] = cid;
          tX[tCount] = t.x;
          tY[tCount] = Number.isFinite(t.y) ? t.y : 0;
          tZ[tCount] = t.z;
          const hw = Number.isFinite(t.halfWidthM) && t.halfWidthM > 0 ? t.halfWidthM : 0;
          const hl = Number.isFinite(t.halfLengthM) && t.halfLengthM > 0 ? t.halfLengthM : 0;
          tHW[tCount] = hw;
          tHL[tCount] = (hw > 0 && hl > 0 && Number.isFinite(t.yaw)) ? hl : 0;
          if (tHL[tCount] > 0) {
            tCos[tCount] = Math.cos(t.yaw);
            tSin[tCount] = Math.sin(t.yaw);
          } else {
            tCos[tCount] = 1;
            tSin[tCount] = 0;
          }
          tCount++;
        }
      }
      return rawEngine.setTargets?.(frame);
    };

    const runStepFixed = (dt = FIXED_DT) => {
      if (disposed) return;
      const nextTick = state.tick + 1;
      stepCtx.tick = nextTick;
      stepCtx.simTimeSec = nextTick * FIXED_DT;
      stepCtx.meleeCount = 0;
      combatHooks?.beforeStep?.(stepCtx);

      const n = state.count;
      if (n === 0) {
        state.tick = nextTick;
        state.simTimeSec = nextTick * FIXED_DT;
      } else {
        // 阻止备用引擎驱使倒地尸体继续行走：步进期间暂隐非活体 ACTIVE 位，步后恢复
        const flags = state.flags;
        let suppressedCount = 0;
        for (let i = 0; i < n; i++) {
          const fl = flags[i];
          if ((fl & ACTIVE_BIT) !== 0 && (fl & ALIVE_BIT) === 0) {
            flags[i] = fl & ~ACTIVE_BIT;
            suppressedCorpses[suppressedCount++] = i;
          }
        }
        rawEngine.stepFixed(dt);
        for (let k = 0; k < suppressedCount; k++) {
          flags[suppressedCorpses[k]] |= ACTIVE_BIT;
        }
      }

      // 降级模式双向近战接触采集与 4m 停步环补进（零堆分配，复用正式近战结算管线）
      let meleeCount = 0;
      if (tCount > 0 && n > 0) {
        const zFlags = state.flags;
        const zHp = state.hp;
        const zX = state.x;
        const zY = state.y;
        const zZ = state.z;
        const zPrevX = state.prevX;
        const zPrevZ = state.prevZ;
        const zVx = state.vx;
        const zVz = state.vz;
        const zSpeed = state.speed;
        const zYaw = state.yaw;
        const zState = state.state;
        const zClip = state.clipCode;
        const zRole = state.roleIdx;
        const zScale = state.scale;
        const checkBldg = typeof self.physics?.isPointBlockedByBuildingOBB === 'function';
        for (let i = 0; i < n; i++) {
          if ((zFlags[i] & ALIVE_BIT) === 0 || zHp[i] <= 0) continue;
          const zx = zX[i];
          const zy = zY[i];
          const zz = zZ[i];
          const bodyR = HORDE_ROLE_TABLE[zRole[i]].radiusM * zScale[i];
          const reach = meleeReachM + bodyR;
          const reachSq = reach * reach;
          let bestT = -1;
          let bestSurfD2 = Infinity;
          let bestDx = 0;
          let bestDz = 0;
          let bestCenterD2 = Infinity;
          for (let t = 0; t < tCount; t++) {
            if (Math.abs(tY[t] - zy) > meleeMaxHeightDeltaM) continue;
            const cdx = tX[t] - zx;
            const cdz = tZ[t] - zz;
            const cd2 = cdx * cdx + cdz * cdz;
            if (cd2 > 900) continue;
            let sdx = cdx;
            let sdz = cdz;
            if (tHL[t] > 0) {
              const c = tCos[t];
              const s = tSin[t];
              const lx = cdx * c - cdz * s;
              const lz = cdx * s + cdz * c;
              const cx = lx < -tHW[t] ? -tHW[t] : (lx > tHW[t] ? tHW[t] : lx);
              const cz = lz < -tHL[t] ? -tHL[t] : (lz > tHL[t] ? tHL[t] : lz);
              const dlx = lx - cx;
              const dlz = lz - cz;
              sdx = dlx * c + dlz * s;
              sdz = -dlx * s + dlz * c;
            }
            const sd2 = sdx * sdx + sdz * sdz;
            if (sd2 < bestSurfD2) {
              bestSurfD2 = sd2;
              bestDx = sdx;
              bestDz = sdz;
              bestCenterD2 = cd2;
              bestT = t;
            }
          }
          if (bestT < 0) continue;
          if (bestSurfD2 <= reachSq) {
            if (checkBldg && self.physics.isPointBlockedByBuildingOBB(zx + bestDx * 0.5, zz + bestDz * 0.5, 0.15)) {
              continue;
            }
            meleeSlots[meleeCount] = i;
            meleeUnitIds[meleeCount++] = tCombatId[bestT];
            zX[i] = zPrevX[i];
            zZ[i] = zPrevZ[i];
            zVx[i] = 0;
            zVz[i] = 0;
            zSpeed[i] = 0;
            if (bestSurfD2 > 1e-8) zYaw[i] = Math.atan2(bestDx, bestDz);
            zState[i] = CHASE_STATE;
            zClip[i] = ATTACK_CLIP;
          } else if (bestCenterD2 <= 17.5) {
            const surfD = Math.sqrt(bestSurfD2);
            const pull = Math.min(surfD, 3.2 * dt);
            const invD = surfD > 1e-6 ? (1 / surfD) : 0;
            const nx = zx + bestDx * invD * pull;
            const nz = zz + bestDz * invD * pull;
            if (!checkBldg || !self.physics.isPointBlockedByBuildingOBB(nx, nz, bodyR)) {
              zX[i] = nx;
              zZ[i] = nz;
              if (self._sampleSupportZeroAlloc(nx, nz, zy, self._hordeSupportOut)) {
                zY[i] = self._hordeSupportOut.y;
              }
              zYaw[i] = Math.atan2(bestDx, bestDz);
              zState[i] = CHASE_STATE;
              zClip[i] = MOVE_CLIP;
              const remD = Math.max(0, surfD - pull);
              if (remD <= reach) {
                meleeSlots[meleeCount] = i;
                meleeUnitIds[meleeCount++] = tCombatId[bestT];
                zVx[i] = 0;
                zVz[i] = 0;
                zSpeed[i] = 0;
                zClip[i] = ATTACK_CLIP;
              }
            }
          }
        }
      }

      stepCtx.tick = state.tick;
      stepCtx.simTimeSec = state.simTimeSec;
      stepCtx.meleeCount = meleeCount;
      combatHooks?.afterStep?.(stepCtx);
    };

    const runStep = (dtSec = FIXED_DT) => {
      if (disposed) {
        stepResult.stepsRun = 0;
        stepResult.stepSeq = state.tick;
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
        runStepFixed(FIXED_DT);
      }
      stepResult.stepsRun = run;
      stepResult.stepSeq = state.tick;
      stepResult.lastStepMs = performance.now() - t0;
      const rawAlpha = accumSec / FIXED_DT;
      stepResult.alpha = rawAlpha < 0 ? 0 : (rawAlpha > 1 ? 1 : rawAlpha);
      stepResult.remainderSec = accumSec;
      return stepResult;
    };

    return {
      initPreset: runSpawn,
      spawnPreset: runSpawn,
      setCombatHooks(hooks) {
        if (disposed) return;
        combatHooks = hooks || null;
        meleeReachM = Number.isFinite(hooks?.meleeReachM) ? Math.max(0, hooks.meleeReachM) : self._hordeCombatRules.melee.reachM;
        meleeMaxHeightDeltaM = Number.isFinite(hooks?.meleeMaxHeightDeltaM)
          ? Math.max(0, hooks.meleeMaxHeightDeltaM)
          : self._hordeCombatRules.melee.maxHeightDeltaM;
      },
      setTargets: runSetTargets,
      submitTargets: runSetTargets,
      emitSound: rawEngine.emitSound,
      pushSoundEvent: rawEngine.pushSoundEvent || rawEngine.emitSound,
      getIdleBehavior: rawEngine.getIdleBehavior || (() => 'rest_cluster'),
      setIdleBehavior: rawEngine.setIdleBehavior || (() => 'rest_cluster'),
      stepFixed: runStepFixed,
      step: runStep,
      invalidateNavigation: rawEngine.invalidateNavigation,
      getState: rawEngine.getState,
      getSoAState: rawEngine.getSoAState || rawEngine.getState,
      getClusters: rawEngine.getClusters,
      getMetrics: rawEngine.getMetrics,
      getStats: rawEngine.getStats,
      dispose() {
        disposed = true;
        combatHooks = null;
        tCount = 0;
        rawEngine.dispose?.();
      },
    };
  }

  async _ensureHordeEngine() {
    if (this.hordeEngine) return this.hordeEngine;
    if (this._hordeEngineInitPromise) return this._hordeEngineInitPromise;
    const initPromise = (async () => {
      const config = DEFAULT_HORDE_CONFIG;
      if (!this._hordeSharedState) this._hordeSharedState = createHordeState(config);
      if (!this._hordeSharedClusters) this._hordeSharedClusters = createHordeClusterBuffer(config.maxClusters);
      const environment = this._buildHordeEnvironment();

      let engine = null;
      let engineKind = 'fallback_sim';
      try {
        const mod = await import('./尸群/流场与行为引擎.mjs');
        if (typeof mod?.createHordeEngine === 'function') {
          engine = mod.createHordeEngine({
            state: this._hordeSharedState,
            clusters: this._hordeSharedClusters,
            config,
            environment,
          });
          engineKind = 'flow_engine';
        }
      } catch {
        engine = null;
      }
      if (!engine) {
        engine = this._adaptFallbackHordeEngine(createFallbackHordeEngine({
          state: this._hordeSharedState,
          clusters: this._hordeSharedClusters,
          config,
          environment,
          terrainSupport: this.support,
          physicsEngine: this.physics,
        }));
        engineKind = 'fallback_sim';
      }
      if (this._disposed) {
        engine.dispose?.();
        return null;
      }
      try {
        const spawnFn = engine.initPreset || engine.spawnPreset;
        const initOpts = { preset: 'airbase_default', count: this._hordeInitPopulation };
        if (this._hordeInitFocusCenter) initOpts.focusCenter = this._hordeInitFocusCenter;
        spawnFn?.(this._normalizeHordeSpawnOpts(initOpts));
      } catch (err) {
        engine.dispose?.();
        throw err;
      }
      this.hordeEngine = engine;
      this._hordeEngineKind = engineKind;
      this._hordeMudCraterVersion = -1;
      this.economyRunner?.syncTotalZombies(this._hordeSharedState?.aliveCount || this._hordeInitPopulation || 25000);
      this._hordeCombat?.dispose?.();
      this._hordeCombat = createHordeCombat({
        engine,
        rules: this._hordeCombatRules,
        scales: GLOBAL_BALANCE_SCALES,
        vehicleCapacity: 64,
        eventCapacity: 12288,
        queries: {
          hasLineOfSight: (x0, y0, z0, x1, y1, z1) => this._hasCombatLineOfSight(x0, y0, z0, x1, y1, z1),
          isPointVisible: (x, z) => this._isHordePointVisible(x, z),
        },
      });
      this._hordeCombat.setWreckTtlSec(this._wreckTtlSec);
      this._syncAllHeroUnitsToHordeCombat();
      return engine;
    })();
    this._hordeEngineInitPromise = initPromise;
    try {
      return await initPromise;
    } finally {
      if (this._hordeEngineInitPromise === initPromise) {
        this._hordeEngineInitPromise = null;
      }
    }
  }

  bootHordeAssets() {
    if (!this._hordeAllowed || this._disposed) {
      return Promise.resolve({ status: 'disabled', ready: false, degraded: false, loadedRoles: 0, totalRoles: 14 });
    }
    if (!this._isHordeActive()) {
      this._hordeBootDeferred = true;
      return Promise.resolve({ status: 'deferred', ready: false, degraded: false, loadedRoles: 0, totalRoles: 14 });
    }
    if (this._hordeBootPromise) return this._hordeBootPromise;
    this._hordeBootDeferred = false;
    const runPromise = (async () => {
      try {
        const engine = await this._ensureHordeEngine();
        if (!engine || this._disposed) {
          return { status: 'disposed', ready: false, degraded: false, loadedRoles: 0, totalRoles: 14 };
        }
        if (!this._isHordeActive()) {
          this._hordeBootDeferred = true;
          return { status: 'deferred', ready: false, degraded: false, loadedRoles: 0, totalRoles: 14 };
        }
        if (!this.hordeRenderer) {
          this.hordeRenderer = new HordeTieredRenderer({
            scene: this.scene,
            renderer: this.renderer,
            envMap: this.vehicleEnvMap,
            support: this.support,
            sampleSupport: this._boundSampleSupportZeroAlloc,
            baseUrl: this._hordeBaseUrl,
            fogRevealOverride: this._hordeFogRevealOverride,
            isBootAllowed: this._boundIsHordeActive,
          });
        }
        if (!this.bloodSeaLayer) {
          this.bloodSeaLayer = new BattlefieldBloodSeaLayer({
            scene: this.scene,
            support: this.support,
            centerX: this._hordeInitFocusCenter?.x ?? 0,
            centerZ: this._hordeInitFocusCenter?.z ?? 85,
            spanM: 256,
            maxTiles: 6,
          });
          this.vfxEngine?.setGoreImpactCallback?.((gx, gz, sc) => {
            this.bloodSeaLayer?.stampDroplet?.(gx, gz, sc);
          });
          this.vfxEngine?.setBodyGroundImpactCallback?.((bx, bz, vx, vz, isFirstBounce) => {
            const spd = Math.hypot(vx, vz);
            const ux = spd > 0.1 ? (vx / spd) : 0;
            const uz = spd > 0.1 ? (vz / spd) : 0;
            const yaw = spd > 0.1 ? Math.atan2(ux, uz) : 0;
            // 砸地与滑停沿飞行方向拖出方案 A 长条血滑痕，自然融入地表血海
            this.bloodSeaLayer?.stampKill?.(bx, bz, yaw, isFirstBounce ? 'gib' : 'kill', ux, uz);
          });
        }
        this.hordeRenderer.setEnabled(this._isHordeActive());
        this.bloodSeaLayer.setEnabled(this._isHordeActive());
        const res = await this.hordeRenderer.bootAssets();
        if (res?.status === 'deferred' && !this._disposed) {
          this._hordeBootDeferred = true;
        }
        return res;
      } catch (err) {
        // 启动失败立即清理受损句柄并允许后续重试，绝不锁死 rejected Promise
        if (this.hordeEngine && !this.hordeRenderer) {
          try {
            this._hordeCombat?.dispose?.();
            this._hordeCombat = null;
            this.hordeEngine.dispose?.();
          } catch {
            // 忽略释放异常
          }
          this.hordeEngine = null;
          this._hordeEngineKind = 'none';
        }
        throw err;
      } finally {
        const status = this.hordeRenderer?.assetStatus;
        if (status !== 'ready' && status !== 'degraded_proxy') {
          if (this._hordeBootPromise === runPromise) {
            this._hordeBootPromise = null;
          }
          // 竞态恢复：若在旧启动中止收尾的空档里已切回 G01，立即自动续启加载
          if (!this._disposed && this._isHordeActive() && this._hordeBootDeferred) {
            this._hordeBootDeferred = false;
            this.bootHordeAssets().catch(() => {});
          }
        }
      }
    })();
    this._hordeBootPromise = runPromise;
    return runPromise;
  }

  _syncHordeActivationState() {
    const active = this._isHordeActive();
    if (!active && this._hordeAllowed && !this._disposed && (!this.hordeRenderer || this.hordeRenderer.assetStatus === 'idle' || this.hordeRenderer.assetStatus === 'loading')) {
      this._hordeBootDeferred = true;
    }
    if (this.hordeRenderer) {
      this.hordeRenderer.setEnabled(active);
      this.bloodSeaLayer?.setEnabled(active);
      if (!active) {
        this.syncFogEnemies([], this._fogLastNowSec);
      }
    }
    if (!active) {
      this._clearGroundProjectiles();
    }
    for (let i = 0; i < this.wreckUnits.length; i++) {
      const wn = this.wreckUnits[i]?.unit?.node;
      if (wn) wn.visible = active;
    }
    if (active && !this._hordeBootPromise && (this._hordeBootDeferred || (this.hordeRenderer && this.hordeRenderer.assetStatus === 'idle'))) {
      this._hordeBootDeferred = false;
      this.bootHordeAssets().catch(() => {});
    }
  }

  setHordeExternalDisabled(disabled) {
    this._editorActive = Boolean(disabled);
    this._syncHordeActivationState();
  }

  invalidateHordeNavigation(region = null) {
    // 若引擎已通过 environment.subscribeNavigationDirty 登记回调，仅派发给订阅者一次；否则直调一次，杜绝 3× 重复
    if (this._hordeNavDirtyListeners.size > 0) {
      for (const fn of this._hordeNavDirtyListeners) {
        try {
          fn(region);
        } catch {
          // 忽略单个监听器异常
        }
      }
      return;
    }
    this.hordeEngine?.invalidateNavigation?.(region);
  }

  _recordHordeSoundId(id) {
    const ring = this._hordeRecentSoundIds;
    ring[this._hordeRecentSoundCursor] = id >>> 0;
    this._hordeRecentSoundCursor = (this._hordeRecentSoundCursor + 1) & 63;
  }

  _isRecentHordeSoundId(id) {
    const ring = this._hordeRecentSoundIds;
    const u = id >>> 0;
    for (let i = 0; i < 64; i++) {
      if (ring[i] === u) return true;
    }
    return false;
  }

  _allocAutoHordeSoundId() {
    let cand = this._hordeSoundSeq >= 0xFFFFFFFF ? 1 : (this._hordeSoundSeq + 1);
    for (let k = 0; k < 65; k++) {
      if (!this._isRecentHordeSoundId(cand)) break;
      cand = cand >= 0xFFFFFFFF ? 1 : (cand + 1);
    }
    this._hordeSoundSeq = cand;
    this._recordHordeSoundId(cand);
    return cand;
  }

  triggerHordeSoundEvent(x, z, radiusM = 300, intensity = 1.0, kind = 'explosion') {
    if (!this._isHordeActive() || !this.hordeEngine) return null;
    const emitFn = this.hordeEngine.emitSound || this.hordeEngine.pushSoundEvent;
    if (typeof emitFn !== 'function') return null;

    const nowSec = Number.isFinite(this._fogLastNowSec) ? this._fogLastNowSec : 0;
    const evt = this._hordeSoundScratch;
    if (typeof x === 'object' && x !== null) {
      const k = normalizeHordeSoundKind(x.kind);
      const prof = DEFAULT_HORDE_CONFIG.soundProfiles[k];
      const wRaw = Number(x.weight ?? x.intensity);
      const w = Number.isFinite(wRaw) ? Math.max(0, Math.min(1, wRaw)) : prof.weight;
      const durRaw = Number(x.durationSec ?? x.ttlSec);
      const dur = Number.isFinite(durRaw) && durRaw > 0 ? durRaw : prof.ttlSec;
      let id;
      if (Number.isInteger(x.id) && x.id >= 1 && x.id <= 0xFFFFFFFF) {
        id = x.id;
        // 显式正 UInt32 ID 同步推进自增水位（稳态单位枪声保留号段 >=0x40000000 除外）并写入近期环缓冲防撞号
        if (id < 0x40000000 && id > this._hordeSoundSeq) this._hordeSoundSeq = id;
        this._recordHordeSoundId(id);
      } else {
        id = this._allocAutoHordeSoundId();
      }
      const rRaw = Number(x.radiusM);
      evt.id = id;
      evt.kind = k;
      evt.x = Number(x.x);
      evt.z = Number(x.z);
      evt.radiusM = Number.isFinite(rRaw) && rRaw > 0 ? rRaw : prof.radiusM;
      evt.weight = w;
      evt.intensity = w;
      evt.durationSec = dur;
      evt.ttlSec = dur;
      evt.nowSec = Number.isFinite(Number(x.nowSec)) ? Number(x.nowSec) : nowSec;
    } else {
      const k = normalizeHordeSoundKind(kind);
      const prof = DEFAULT_HORDE_CONFIG.soundProfiles[k];
      const wRaw = Number(intensity);
      const w = Number.isFinite(wRaw) ? Math.max(0, Math.min(1, wRaw)) : prof.weight;
      const rRaw = Number(radiusM);
      evt.id = this._allocAutoHordeSoundId();
      evt.kind = k;
      evt.x = Number(x);
      evt.z = Number(z);
      evt.radiusM = Number.isFinite(rRaw) && rRaw > 0 ? rRaw : prof.radiusM;
      evt.weight = w;
      evt.intensity = w;
      evt.durationSec = prof.ttlSec;
      evt.ttlSec = prof.ttlSec;
      evt.nowSec = nowSec;
    }
    if (!Number.isFinite(evt.x) || !Number.isFinite(evt.z)) return null;
    return emitFn(evt);
  }

  _resolveHordeTargetKind(u) {
    // 优先识别 iconKind === 'uav'（真实 us_mq9 元数据为 role='fixed_wing', iconKind='uav'）
    if (u.iconKind === 'uav') return 'uav';
    const rawRole = String(u.role || 'ground');
    const arch = String(u.archetype || '');
    if (rawRole === 'uav' || arch === 'fixed_wing_uav') return 'uav';
    if (rawRole === 'fixed_wing') return 'fixed_wing';
    if (rawRole === 'helicopter' || rawRole === 'heli') return 'helicopter';
    return 'ground';
  }

  _isCombatFogVisible(wx, wz, inCover = false) {
    const fog = this.fogOfWar;
    if (!fog || !fog.enabled || fog.revealAllDebug) return true;
    if (!fog.currRGBA || fog.width < 2 || fog.height < 2) return false;
    const b = fog.bounds;
    const bMinX = b?.minX ?? -4425;
    const bMinZ = b?.minZ ?? -4150;
    const spanX = Math.max(1, (b?.maxX ?? 4575) - bMinX);
    const spanZ = Math.max(1, (b?.maxZ ?? 4850) - bMinZ);
    return sampleFogVisibleExact(wx, wz, inCover, fog.currRGBA, fog.width, fog.height, bMinX, bMinZ, spanX, spanZ);
  }

  _isHordePointVisible(wx, wz) {
    if (this._hordeFogRevealOverride) return true;
    return this._isCombatFogVisible(wx, wz, false);
  }

  _hasCombatLineOfSight(x0, y0, z0, x1, y1, z1) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const distXZ = Math.hypot(dx, dz);
    if (!Number.isFinite(distXZ) || distXZ < 1.5) return true;
    const steps = Math.min(24, Math.max(2, Math.ceil(distXZ / 4.0)));
    const checkBldg = typeof this.physics?.isPointBlockedByBuildingOBB === 'function';
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const sx = x0 + dx * t;
      const sy = y0 + dy * t;
      const sz = z0 + dz * t;
      const gy = this._sampleSupportZeroAlloc(sx, sz, sy, this._hordeSupportOut) ? this._hordeSupportOut.y : NaN;
      if (Number.isFinite(gy) && gy > sy + 0.65) return false;
      if (checkBldg && (!Number.isFinite(gy) || sy < gy + 8.0)) {
        if (this.physics.isPointBlockedByBuildingOBB(sx, sz, 0.25)) return false;
      }
    }
    return true;
  }

  _buildUnitCombatWeapons(arch, slug) {
    if (!arch || arch.role === 'fixed_wing' || arch.iconKind === 'supply') return [];
    const list = [];
    const mk = (weaponId, groundRangeM, projectileSpeedMps, extra) => {
      const base = WEAPON_BLAST_BASE_BY_ID[weaponId];
      if (!base) return null;
      return deriveWeaponStatsFromSourceRef(
        { id: weaponId, groundRangeM, projectileSpeedMps },
        { weaponId, ...extra, nextFireSec: 0 },
        GLOBAL_BALANCE_SCALES,
      );
    };
    if (arch.role === 'helicopter') {
      if (arch.iconKind === 'attack_heli') {
        const w = mk('heli_chain', 1100, 520, {
          cooldownSec: 0.22,
          explosionTier: 'light_api',
          caliberTier: 'light',
          tracerColor: 'red',
          visualKind: 'tracer30mm',
          sourceKind: DAMAGE_SOURCES.HELI,
        });
        if (w) list.push(w);
      } else {
        const w = mk('m240', 750, 520, {
          cooldownSec: 0.18,
          explosionTier: 'none',
          caliberTier: 'light',
          tracerColor: 'red',
          visualKind: 'tracer30mm',
          sourceKind: DAMAGE_SOURCES.HELI,
        });
        if (w) list.push(w);
      }
      return list;
    }
    if (arch.iconKind === 'mbt') {
      const main = mk('m256_he', 1400, 420, {
        cooldownSec: 3.6,
        explosionTier: 'medium',
        caliberTier: 'heavy',
        tracerColor: 'red',
        visualKind: 'shell',
        sourceKind: DAMAGE_SOURCES.GROUND,
      });
      const coax = mk('m240', 600, 520, {
        cooldownSec: 0.16,
        explosionTier: 'none',
        caliberTier: 'light',
        tracerColor: 'red',
        visualKind: 'tracer30mm',
        sourceKind: DAMAGE_SOURCES.GROUND,
      });
      if (main) list.push(main);
      if (coax) list.push(coax);
      return list;
    }
    if (arch.iconKind === 'ifv') {
      const ac = mk('ifv_ac', 1200, 540, {
        cooldownSec: 0.26,
        explosionTier: 'light_api',
        caliberTier: 'light',
        tracerColor: 'red',
        visualKind: 'tracer30mm',
        sourceKind: DAMAGE_SOURCES.GROUND,
      });
      if (ac) list.push(ac);
      return list;
    }
    const mg = mk('m240', 600, 520, {
      cooldownSec: 0.18,
      explosionTier: 'none',
      caliberTier: 'light',
      tracerColor: 'red',
      visualKind: 'tracer30mm',
      sourceKind: DAMAGE_SOURCES.GROUND,
    });
    if (mg) list.push(mg);
    return list;
  }

  _registerUnitInHordeCombat(u) {
    if (!u || !u.combatUnitId || !u.alive || u.destroyed) return false;
    this._hordeCombatUnitById.set(u.combatUnitId, u);
    if (!this._hordeCombat) {
      u._hordeCombatRegistered = false;
      return false;
    }
    const pos = u.node?.position;
    const role = this._resolveHordeTargetKind(u);
    const desc = {
      combatUnitId: u.combatUnitId,
      slug: u.slug || '',
      iconKind: u.iconKind || '',
      archetype: u.archetype || '',
      role,
      maxHp: u.maxHp,
      hp: u.hp,
      x: pos?.x ?? 0,
      y: pos?.y ?? 0,
      z: pos?.z ?? 0,
      yaw: u.node?.rotation?.y ?? 0,
      halfWidthM: u.halfWidthM,
      halfLengthM: u.halfLengthM,
      heightM: u.heightM,
      usesFuelConstraint: u.usesFuelConstraint,
      canTrackedCrush: u.canTrackedCrush,
    };
    let slot = this._hordeCombat.registerVehicle(desc);
    if (slot < 0) {
      // 权威车损事件未消费可能导致保留事件水位短暂满载，先排空事件并清理已毁槽后重试一次
      this._drainHordeCombatEvents(this._fogLastNowSec);
      if (this._hordeCombat.getVehicleState(u.combatUnitId)) {
        slot = 0;
      } else {
        slot = this._hordeCombat.registerVehicle(desc);
      }
    }
    u._hordeCombatRegistered = slot >= 0;
    u._lastCombatSyncX = pos?.x ?? 0;
    u._lastCombatSyncZ = pos?.z ?? 0;
    return slot >= 0;
  }

  _unregisterUnitFromHordeCombat(u) {
    if (!u || !u.combatUnitId) return;
    this._hordeCombat?.unregisterVehicle?.(u.combatUnitId);
    this._hordeCombatUnitById.delete(u.combatUnitId);
    u._hordeCombatRegistered = false;
  }

  _syncAllHeroUnitsToHordeCombat() {
    for (let i = 0; i < this.heroUnits.length; i++) {
      const u = this.heroUnits[i];
      if (!u || u.deployInbound?.locked) continue;
      this._registerUnitInHordeCombat(u);
    }
  }

  _clearGroundProjectiles() {
    for (let i = 0; i < this._groundProjectilePoolSize; i++) {
      this._groundProjectiles[i].active = false;
    }
    this._groundProjectilesActive = 0;
  }

  setCameraTraumaCallback(fn) {
    this._onCameraTrauma = typeof fn === 'function' ? fn : null;
  }

  _triggerCameraTrauma(wx, wz, amount) {
    if (!this._cameraShakeEnabled || !this._onCameraTrauma || !Number.isFinite(amount) || amount <= 0) return;
    this._onCameraTrauma(wx, wz, amount);
  }

  handleWeaponImpact(impact, simNowSec = this._fogLastNowSec) {
    if (!this._isHordeActive() || !this._hordeCombat || !impact) return false;
    const ok = this._hordeCombat.enqueueWeaponImpact(impact);
    if (impact.decorative !== true && impact.timedOut !== true && Number.isFinite(impact.damage) && impact.damage > 0) {
      const ix = impact.x ?? impact.pos?.x;
      const iz = impact.z ?? impact.pos?.z;
      if (Number.isFinite(ix) && Number.isFinite(iz)) {
        const splashOuter = Number(impact.splashOuterM ?? impact.radius ?? 0);
        const explicitNoBlast = impact.tier === 'none';
        const isLightBlast = impact.tier === 'light';
        const isHeavyBlast = !explicitNoBlast && (impact.tier === 'heavy' || splashOuter >= 16.0);
        const isBlast = !explicitNoBlast && (splashOuter >= 4.0 || impact.tier === 'heavy' || impact.tier === 'medium' || isLightBlast);
        if (isBlast) {
          // 方案 A（SCAV-69 V2.2）：立体弹坑系统就绪时，由 L0 柔和辐射烟熏在坑底绘制（彻底消除血海层 64% 黑饼盖死弹坑与 16 根硬刺），
          // bloodSeaLayer 专注在 renderOrder=1 承载新血覆坑；仅无立体弹坑系统时回退旧焦痕
          const effOuter = Math.max(4.5, splashOuter || (isHeavyBlast ? 18.0 : (isLightBlast ? 5.0 : 10.0)));
          if (!this.vfxEngine?.craterSystem) {
            const scorchR = isLightBlast
              ? Math.min(4.6, Math.max(2.4, effOuter * 0.56))
              : Math.min(24.0, Math.max(4.5, effOuter * 0.72));
            this.bloodSeaLayer?.stampScorch?.(ix, iz, scorchR);
          }
          // 航弹/重炮连续波前气浪麦浪推退（100% 走 OBB 连续扫掠与活载具防侵入）+ 毫秒同频波前视觉后仰
          const pushMaxM = isHeavyBlast ? 2.35 : (isLightBlast ? 0.82 : 1.55);
          this.hordeEngine?.applyBlastPush?.(ix, iz, effOuter, pushMaxM);
          if (this._hordeSharedState && this.hordeRenderer) {
            this.hordeRenderer.applyBlastShockwave?.(this._hordeSharedState, ix, iz, effOuter, simNowSec);
          }
          // 登记待结算爆炸上下文：仅当后续权威击杀结算 >= 6 只时才喷发血雾喷泉（炸空地严格 0 血雾）
          const pb = this._pendingBlastFountain;
          pb.active = true;
          pb.x = ix;
          pb.z = iz;
          pb.outerM = effOuter;
          pb.expiresAtSec = simNowSec + 0.25;
          if (!impact.tier && this.vfxEngine) {
            this._vfxTmpPos.set(ix, Number.isFinite(impact.y) ? impact.y : safeTerrainHeightAt(this.support, ix, iz, 0), iz);
            this.vfxEngine.scatterBlastRubble?.(this._vfxTmpPos, effOuter, simNowSec);
          }
          this._triggerCameraTrauma(ix, iz, isHeavyBlast ? 0.58 : (isLightBlast ? 0.18 : 0.34));
        } else if (impact.sourceKind === DAMAGE_SOURCES.FIXED_WING || impact.damage >= 5.0) {
          this._triggerCameraTrauma(ix, iz, 0.14);
        }
        if (isBlast && impact.fromGroundUnit !== true) {
          this.triggerHordeSoundEvent(
            ix,
            iz,
            300,
            0.85,
            HORDE_SOUND_KINDS.EXPLOSION,
          );
        } else if (impact.sourceKind === DAMAGE_SOURCES.FIXED_WING) {
          // 纯直击空袭（无地面枪口声源）在落点发低优先级扰动；地面载具直击绝不在着弹点发假 GUNFIRE 抢夺枪口仇恨
          this.triggerHordeSoundEvent(
            ix,
            iz,
            160,
            0.55,
            HORDE_SOUND_KINDS.EXPLOSION,
          );
        }
      }
    }
    return ok;
  }

  resolveDirectSegmentHit(x0, y0, z0, x1, y1, z1, proj = null, outHit = null) {
    if (!this._isHordeActive() || !this._hordeCombat) {
      if (outHit) {
        outHit.hit = false;
        outHit.slot = -1;
        outHit.entityId = 0;
      }
      return null;
    }
    const target = outHit || this._directHitScratch;
    const hit = this._hordeCombat.queryDirectSegmentHit(x0, y0, z0, x1, y1, z1, target);
    if (!hit) {
      target.hit = false;
      target.slot = -1;
      target.entityId = 0;
      return null;
    }
    target.hit = true;
    target.entityId = target.id || target.directId || 0;
    return target;
  }

  _computeUnitMuzzlePosition(u, w, dirX, dirY, dirZ, outPos) {
    const piv = w.caliberTier === 'heavy'
      ? (u.rig?.barrelPivot || u.rig?.turretPivot)
      : (u.rig?.gunPivot || u.rig?.barrelPivot || u.rig?.turretPivot);
    if (piv && typeof piv.getWorldPosition === 'function') {
      piv.getWorldPosition(outPos);
      const fwd = w.caliberTier === 'heavy' ? 2.4 : 1.15;
      outPos.x += dirX * fwd;
      outPos.y += dirY * fwd;
      outPos.z += dirZ * fwd;
      return outPos;
    }
    const p = u.node.position;
    const yOff = u.role === 'helicopter' ? -0.6 : 1.85;
    outPos.set(p.x + dirX * 2.0, p.y + yOff, p.z + dirZ * 2.0);
    return outPos;
  }

  _allocGroundProjectile() {
    for (let i = 0; i < this._groundProjectilePoolSize; i++) {
      if (!this._groundProjectiles[i].active) return this._groundProjectiles[i];
    }
    return null;
  }

  _stepGroundAndHeliWeapons(dt, nowSeconds) {
    if (!this._isHordeActive() || !this._hordeCombat || !this.hordeEngine) {
      if (this._groundProjectilesActive > 0) this._clearGroundProjectiles();
      return;
    }
    const soa = this.hordeEngine.getState ? this.hordeEngine.getState() : this.hordeEngine.getSoAState?.();
    const zCount = soa ? soa.count : 0;
    const zX = soa?.x;
    const zY = soa?.y;
    const zZ = soa?.z;
    const zHp = soa?.hp;
    const zFlags = soa?.flags;
    const zState = soa?.state;
    const zTargetId = soa?.targetId;
    const zRoleIdx = soa?.roleIdx;
    const zScale = soa?.scale;
    const ALIVE_BIT = HORDE_ENTITY_FLAGS.ALIVE;
    const COVER_BIT = HORDE_ENTITY_FLAGS.IN_COVER;
    const CHASE_STATE = HORDE_STATES.CHASE;
    const isFlowEngine = this._hordeEngineKind === 'flow_engine';

    // 1) 地面/旋翼单位索敌与按 ROE / 战争迷雾开火（热路径零堆分配）
    for (let ui = 0; ui < this.heroUnits.length; ui++) {
      const u = this.heroUnits[ui];
      if (!u || u.role === 'fixed_wing' || u.usesFuelConstraint || !u.alive || u.destroyed || u.evacuated || !u.node?.visible) {
        if (u) u.combatAimPoint = null;
        continue;
      }
      const weapons = u.combatWeapons;
      if (!weapons || weapons.length === 0) {
        u.combatAimPoint = null;
        continue;
      }
      const ux = u.node.position.x;
      const uy = u.node.position.y;
      const uz = u.node.position.z;
      let maxWepRange = 0;
      for (let wi = 0; wi < weapons.length; wi++) {
        if (weapons[wi].maxRangeM > maxWepRange) maxWepRange = weapons[wi].maxRangeM;
      }
      if (maxWepRange <= 0) {
        u.combatAimPoint = null;
        continue;
      }

      const roe = u.roe || 'free';
      const agPt = u.lastAttackGroundIntent?.point || null;
      const hasManualAg = Boolean(agPt && Number.isFinite(agPt.x) && Number.isFinite(agPt.z));

      let hasTarget = false;
      let tx = 0;
      let ty = 0;
      let tz = 0;
      let targetDist = Infinity;

      if (hasManualAg) {
        const dx = agPt.x - ux;
        const dz = agPt.z - uz;
        const dist = Math.hypot(dx, dz);
        if (dist <= maxWepRange) {
          hasTarget = true;
          tx = agPt.x;
          tz = agPt.z;
          const gy = Number.isFinite(agPt.y) ? agPt.y : (this._sampleSupportZeroAlloc(tx, tz, uy, this._hordeSupportOut) ? this._hordeSupportOut.y : 0);
          ty = (Number.isFinite(gy) ? gy : 0) + 0.65;
          targetDist = dist;
        }
      } else if (roe !== 'hold' && zCount > 0) {
        const isReturn = roe === 'return';
        const searchRange = isReturn ? Math.min(maxWepRange, 72) : maxWepRange;
        let bestD2 = searchRange * searchRange;
        let bestSlot = -1;
        const eyeY = uy + (u.role === 'helicopter' ? -0.4 : 2.0);
        const uCombatId = u.combatUnitId;
        const recentlyDamaged = isReturn && (nowSeconds - (u._lastDamagedSec ?? -Infinity)) <= 4.0;
        for (let zi = 0; zi < zCount; zi++) {
          const fl = zFlags[zi];
          if ((fl & ALIVE_BIT) === 0 || zHp[zi] <= 0) continue;
          const zx = zX[zi];
          const zz = zZ[zi];
          const dx = zx - ux;
          const dz = zz - uz;
          const d2 = dx * dx + dz * dz;
          if (d2 > bestD2) continue;
          if (isReturn) {
            // 流场模式还击追击本车的威胁目标或本车近期受击时的 18m 近身威胁；降级模式严格仅还击 30m 内 CHASE 追击目标
            const chasingThisUnit = isFlowEngine
              ? Boolean(zState && zState[zi] === CHASE_STATE && zTargetId && zTargetId[zi] === uCombatId)
              : Boolean(u.role === 'ground' && zState && zState[zi] === CHASE_STATE && d2 <= 30 * 30);
            const closeRetaliation = isFlowEngine && recentlyDamaged && d2 <= 18 * 18;
            if (!chasingThisUnit && !closeRetaliation) continue;
          }
          // 严格遵守战争迷雾可见性阈值（sampleFogVisibleExact >= 0.22），绝不隔雾自动开火
          if (!this._isCombatFogVisible(zx, zz, (fl & COVER_BIT) !== 0)) continue;
          const role = HORDE_ROLE_TABLE[zRoleIdx[zi]];
          const zy = zY[zi] + role.heightM * zScale[zi] * 0.5;
          if (u.role === 'ground' && !this._hasCombatLineOfSight(ux, eyeY, uz, zx, zy, zz)) continue;
          bestD2 = d2;
          bestSlot = zi;
        }
        if (bestSlot >= 0) {
          const role = HORDE_ROLE_TABLE[zRoleIdx[bestSlot]];
          hasTarget = true;
          tx = zX[bestSlot];
          ty = zY[bestSlot] + role.heightM * zScale[bestSlot] * 0.5;
          tz = zZ[bestSlot];
          targetDist = Math.sqrt(bestD2);
        }
      }

      if (!hasTarget) {
        u.combatAimPoint = null;
        continue;
      }

      u._combatAimScratch.x = tx;
      u._combatAimScratch.y = ty;
      u._combatAimScratch.z = tz;
      u.combatAimPoint = u._combatAimScratch;

      for (let wi = 0; wi < weapons.length; wi++) {
        const w = weapons[wi];
        if (targetDist < w.minRangeM || targetDist > w.maxRangeM) continue;
        if (w.nextFireSec - nowSeconds > w.cooldownSec * 2.0 + 1.0) w.nextFireSec = nowSeconds;
        if (nowSeconds < w.nextFireSec - 1e-6) continue;
        const proj = this._allocGroundProjectile();
        if (!proj) break;

        const baseDx = tx - ux;
        const baseDy = ty - (uy + (u.role === 'helicopter' ? -0.5 : 1.8));
        const baseDz = tz - uz;
        const baseLen = Math.max(0.01, Math.hypot(baseDx, baseDy, baseDz));
        const dirX = baseDx / baseLen;
        const dirY = baseDy / baseLen;
        const dirZ = baseDz / baseLen;

        this._computeUnitMuzzlePosition(u, w, dirX, dirY, dirZ, this._muzzleTmpPos);
        const mx = this._muzzleTmpPos.x;
        const my = this._muzzleTmpPos.y;
        const mz = this._muzzleTmpPos.z;
        const shotDx = tx - mx;
        const shotDy = ty - my;
        const shotDz = tz - mz;
        const shotLen = Math.max(0.01, Math.hypot(shotDx, shotDy, shotDz));
        const spd = Math.max(40, w.projectileSpeedMps || 420);

        w.nextFireSec = nowSeconds + w.cooldownSec;
        proj.active = true;
        proj.x = proj.prevX = mx;
        proj.y = proj.prevY = my;
        proj.z = proj.prevZ = mz;
        proj.vx = (shotDx / shotLen) * spd;
        proj.vy = (shotDy / shotLen) * spd;
        proj.vz = (shotDz / shotLen) * spd;
        proj.age = 0;
        proj.maxLife = Math.min(4.5, (w.maxRangeM / spd) + 0.45);
        proj.traveledDist = 0;
        proj.weaponId = w.weaponId;
        proj.kind = w.visualKind;
        proj.visualKind = w.visualKind;
        proj.sourceKind = w.sourceKind;
        proj.attackerId = u.id;
        proj.damage = w.damage;
        proj.splashInnerM = w.splashInnerM;
        proj.splashOuterM = w.splashOuterM;
        proj.edgeMultiplier = w.edgeMultiplier;
        proj.canBlastThroughWalls = w.canBlastThroughWalls;
        proj.explosionTier = w.explosionTier;
        proj.roundIndex = ++this._groundProjectileRoundSeq;
        proj.isTracer = true;
        proj.tracerColor = w.tracerColor || 'red';

        this._vfxTmpDir.set(shotDx / shotLen, shotDy / shotLen, shotDz / shotLen);
        this.vfxEngine?.spawnGroundMuzzleFlash?.(this._muzzleTmpPos, this._vfxTmpDir, w.caliberTier, nowSeconds);
        // 同一载具持续开火复用稳定声源 ID 原地刷新坐标与 TTL，不反复重摇全图目标；地面载具扩大声场并延长 TTL 跨越装填间隔保仇恨
        const gunEvt = this._unitGunfireSoundScratch;
        const isGroundShooter = u.role === 'ground';
        const baseSoundR = isGroundShooter
          ? (w.caliberTier === 'heavy' ? 320 : 240)
          : (w.caliberTier === 'heavy' ? 300 : 210);
        gunEvt.id = (0x40000000 + ((u.combatUnitId || (ui + 1)) & 0x0FFFFFFF)) >>> 0;
        gunEvt.kind = HORDE_SOUND_KINDS.GUNFIRE;
        gunEvt.x = ux;
        gunEvt.z = uz;
        gunEvt.radiusM = isGroundShooter
          ? Math.max(baseSoundR, Math.min(460, targetDist + 90))
          : Math.max(baseSoundR, Math.min(420, targetDist + 35));
        gunEvt.weight = isGroundShooter
          ? (w.caliberTier === 'heavy' ? 0.95 : 0.78)
          : (w.caliberTier === 'heavy' ? 0.85 : 0.65);
        gunEvt.durationSec = isGroundShooter
          ? (w.caliberTier === 'heavy' ? 9.5 : 8.0)
          : 4.5;
        gunEvt.nowSec = nowSeconds;
        this.triggerHordeSoundEvent(gunEvt);
      }
    }

    // 2) 步进 96 槽在飞地面/旋翼弹丸并做严格寿命截断后的线段直击 / 地形着弹结算
    let activeCount = 0;
    const impact = this._groundImpactScratch;
    for (let i = 0; i < this._groundProjectilePoolSize; i++) {
      const p = this._groundProjectiles[i];
      if (!p.active) continue;
      const remainingLife = p.maxLife - p.age;
      if (!Number.isFinite(remainingLife) || remainingLife <= 1e-12) {
        p.active = false;
        continue;
      }
      const expiredInStep = remainingLife <= dt + 1e-12;
      const stepDt = expiredInStep ? Math.max(0, remainingLife) : dt;
      if (stepDt <= 1e-12) {
        p.active = false;
        continue;
      }
      p.prevX = p.x;
      p.prevY = p.y;
      p.prevZ = p.z;
      p.age += stepDt;
      const sx = p.vx * stepDt;
      const sy = p.vy * stepDt;
      const sz = p.vz * stepDt;
      p.x += sx;
      p.y += sy;
      p.z += sz;
      p.traveledDist += Math.hypot(sx, sy, sz);

      const segDx = p.x - p.prevX;
      const segDy = p.y - p.prevY;
      const segDz = p.z - p.prevZ;
      const segLen = Math.hypot(segDx, segDy, segDz);
      // 沿有效存活段 [0, 1] 扫描中途地形遮挡（<=0.25m 步距覆盖 IFV 54m 长帧弹段 + 5 轮二分精修），直击检测严格沿原弹道截断
      const hfCeiling = this.support?.hf
        && (!this.support.patchTiles || this.support.patchTiles.size === 0)
        && Number.isFinite(this.support.hf.maxH)
        ? this.support.hf.maxH + 0.25
        : Infinity;
      const aboveAllTerrain = Math.min(p.prevY, p.y) > hfCeiling;
      let hasTerrainHit = false;
      let terrainT = 1.0;
      let terrainHitX = p.x;
      let terrainHitY = p.y;
      let terrainHitZ = p.z;
      if (!aboveAllTerrain) {
        const gy0 = this._sampleSupportZeroAlloc(p.prevX, p.prevZ, p.prevY, this._hordeSupportOut)
          ? this._hordeSupportOut.y
          : NaN;
        if (Number.isFinite(gy0) && p.prevY <= gy0 + 0.14) {
          hasTerrainHit = true;
          terrainT = 0.0;
          terrainHitX = p.prevX;
          terrainHitY = gy0 + 0.14;
          terrainHitZ = p.prevZ;
        } else {
          const steps = segLen > 1e-4 ? Math.max(1, Math.min(256, Math.ceil(segLen / 0.25))) : 1;
          let prevT = 0;
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const sxm = p.prevX + segDx * t;
            const sym = p.prevY + segDy * t;
            const szm = p.prevZ + segDz * t;
            const gym = this._sampleSupportZeroAlloc(sxm, szm, sym, this._hordeSupportOut)
              ? this._hordeSupportOut.y
              : NaN;
            if (Number.isFinite(gym) && sym <= gym + 0.14) {
              let lo = prevT;
              let hi = t;
              let hitGy = gym;
              for (let b = 0; b < 5; b++) {
                const mid = (lo + hi) * 0.5;
                const bx = p.prevX + segDx * mid;
                const by = p.prevY + segDy * mid;
                const bz = p.prevZ + segDz * mid;
                const bgy = this._sampleSupportZeroAlloc(bx, bz, by, this._hordeSupportOut)
                  ? this._hordeSupportOut.y
                  : NaN;
                if (Number.isFinite(bgy) && by <= bgy + 0.14) {
                  hi = mid;
                  hitGy = bgy;
                } else {
                  lo = mid;
                }
              }
              hasTerrainHit = true;
              terrainT = hi;
              terrainHitX = p.prevX + segDx * hi;
              terrainHitY = hitGy + 0.14;
              terrainHitZ = p.prevZ + segDz * hi;
              break;
            }
            prevT = t;
          }
        }
      }

      const rayEndX = hasTerrainHit ? (p.prevX + segDx * terrainT) : p.x;
      const rayEndY = hasTerrainHit ? (p.prevY + segDy * terrainT) : p.y;
      const rayEndZ = hasTerrainHit ? (p.prevZ + segDz * terrainT) : p.z;
      const direct = this.resolveDirectSegmentHit(
        p.prevX, p.prevY, p.prevZ,
        rayEndX, rayEndY, rayEndZ,
        p,
        this._directHitScratch,
      );
      const hitGround = hasTerrainHit;

      if (direct || hitGround) {
        const ix = direct ? direct.x : terrainHitX;
        const iy = direct ? direct.y : terrainHitY;
        const iz = direct ? direct.z : terrainHitZ;
        if (p.explosionTier && p.explosionTier !== 'none') {
          this._vfxTmpPos.set(ix, iy, iz);
          this._vfxTmpDir.set(p.vx, p.vy, p.vz);
          this.vfxEngine?.spawnExplosion?.(this._vfxTmpPos, p.explosionTier, this._vfxTmpDir, nowSeconds, p.splashOuterM || 0);
        }
        impact.x = ix;
        impact.y = iy;
        impact.z = iz;
        impact.damage = p.damage;
        impact.splashInnerM = p.splashInnerM;
        impact.splashOuterM = p.splashOuterM;
        impact.edgeMultiplier = p.edgeMultiplier;
        impact.directSlot = direct ? direct.slot : -1;
        impact.directId = direct ? direct.entityId : 0;
        impact.canBlastThroughWalls = p.canBlastThroughWalls;
        impact.sourceKind = p.sourceKind;
        impact.fromGroundUnit = (p.sourceKind === DAMAGE_SOURCES.GROUND);
        impact.tier = p.explosionTier;
        impact.dirX = p.vx;
        impact.dirY = p.vy;
        impact.dirZ = p.vz;
        this.handleWeaponImpact(impact, nowSeconds);
        p.active = false;
        continue;
      }

      if (expiredInStep || p.age >= p.maxLife - 1e-12) {
        p.active = false;
        continue;
      }

      activeCount++;
      const tLen = Math.min(18, Math.max(3.0, p.traveledDist * 0.45));
      if (p.visualKind === 'shell') {
        this.vfxEngine?.pushActiveOrdnanceInstance?.(p);
        this.vfxEngine?.pushGroundTracer?.(p.x, p.y, p.z, p.vx, p.vy, p.vz, tLen, p.tracerColor);
      } else {
        this.vfxEngine?.pushGroundTracer?.(p.x, p.y, p.z, p.vx, p.vy, p.vz, tLen, p.tracerColor);
      }
    }
    this._groundProjectilesActive = activeCount;
  }

  _drainHordeCombatEvents(nowSeconds) {
    if (!this._hordeCombat) return;
    this._drainNowSec = nowSeconds;
    this._drainLastKilledSlot = -1;
    this._hordeCombat.drainPresentationEvents(this._onDrainPresentationEvent);
    this._hordeCombat.drainVehicleEvents(this._onDrainVehicleEvent);
  }

  _stepDamagedUnitSmoke(dt, nowSeconds) {
    if (this.combatMode !== 'g01_vehicles' || this._editorActive || !this.vfxEngine) return;
    const opts = this._dmgSmokeOpts;
    for (let i = 0; i < this.heroUnits.length; i++) {
      const u = this.heroUnits[i];
      if (!u || !u.alive || u.destroyed || u.evacuated || u.usesFuelConstraint || !u.node?.visible) continue;
      if (u.damageTier === VEHICLE_DAMAGE_TIERS.SMOKE) {
        u._dmgSmokeAccSec += dt;
        if (u._dmgSmokeAccSec >= 0.38) {
          u._dmgSmokeAccSec = Math.min(0.37, u._dmgSmokeAccSec - 0.38);
          this._vfxTmpPos.set(u.node.position.x, u.node.position.y + 1.2, u.node.position.z);
          opts.isCrashWreck = false;
          opts.scale = 0.85;
          opts.flameIntensity = 0.0;
          opts.simNowSec = nowSeconds;
          this.vfxEngine.spawnDamageSmokePuff?.(this._vfxTmpPos, false, opts);
        }
      } else if (u.damageTier === VEHICLE_DAMAGE_TIERS.FIRE) {
        u._dmgSmokeAccSec += dt;
        if (u._dmgSmokeAccSec >= 0.24) {
          u._dmgSmokeAccSec = Math.min(0.23, u._dmgSmokeAccSec - 0.24);
          this._vfxTmpPos.set(u.node.position.x, u.node.position.y + 1.2, u.node.position.z);
          opts.isCrashWreck = false;
          opts.scale = 1.05;
          opts.flameIntensity = 0.75;
          opts.simNowSec = nowSeconds;
          this.vfxEngine.spawnDamageSmokePuff?.(this._vfxTmpPos, true, opts);
        }
      }
    }
  }

  _disposeWreckResources(wreckEntry) {
    if (!wreckEntry) return;
    const u = wreckEntry.unit;
    if (u?.node) {
      this.root.remove(u.node);
      u.labelEl?.remove?.();
      u.labelEl = null;
      u.node.traverse(obj => {
        if (!obj.isMesh) return;
        if (u._ownsDisposables || obj.userData?.ownsGeoMat) {
          obj.geometry?.dispose?.();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && m !== this._sharedWreckMaterial) m.dispose?.();
          }
        }
      });
    }
    if (wreckEntry._ownedOrigMats) {
      for (const m of wreckEntry._ownedOrigMats) {
        if (m && m !== this._sharedWreckMaterial) m.dispose?.();
      }
      wreckEntry._ownedOrigMats = null;
    }
  }

  _clearAllWrecks() {
    for (let i = 0; i < this.wreckUnits.length; i++) {
      this._disposeWreckResources(this.wreckUnits[i]);
    }
    this.wreckUnits.length = 0;
    this._hordeCombat?.clearWrecks?.();
  }

  _handleUnitDestroyed(unit, nowSec = this._fogLastNowSec) {
    if (!unit || unit.destroyed) return;
    const wasSoleSelected = this.selectedIds.has(unit.id) && this.selectedIds.size === 1;
    unit.hp = 0;
    unit.alive = false;
    unit.destroyed = true;
    unit.wreck = true;
    unit.damageTier = VEHICLE_DAMAGE_TIERS.DESTROYED;
    unit.combatAimPoint = null;
    unit.waypoints = [];
    unit.wpIndex = 0;
    unit.job = null;
    unit.queue = [];
    unit.targetFacing = null;

    const idx = this.heroUnits.indexOf(unit);
    if (idx >= 0) this.heroUnits.splice(idx, 1);
    this._unregisterUnitFromHordeCombat(unit);
    if (unit.role === 'fixed_wing') {
      this.economyRunner?.markFixedWingLost(unit.slug, unit.id);
    }
    this._vehiclesDestroyedCount++;

    while (this.wreckUnits.length >= this._maxWrecks && this.wreckUnits.length > 0) {
      const oldest = this.wreckUnits.shift();
      this._disposeWreckResources(oldest);
    }

    // 纯视觉焦黑残骸：绝不写入 physicsEngine / A* / 尸群 OBB，绝不克隆材质或改写共享流式材质
    const ownedOrigMats = unit._ownsDisposables ? new Set() : null;
    unit.node?.traverse?.(obj => {
      if (!obj.isMesh) return;
      if (obj.userData?.isStylizedOutline || obj.name === 'rotor_blur_disc') {
        obj.visible = false;
        return;
      }
      if (ownedOrigMats || obj.userData?.ownsGeoMat) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && m !== this._sharedWreckMaterial) {
            if (ownedOrigMats) ownedOrigMats.add(m);
            else m.dispose?.();
          }
        }
      }
      if (this._sharedWreckMaterial) {
        obj.material = this._sharedWreckMaterial;
      }
    });

    const sign = (unit.combatUnitId & 1) ? 1 : -1;
    if (unit.rig?.rigBodyGroup) {
      unit.rig.rigBodyGroup.rotation.z += sign * 0.12;
      unit.rig.rigBodyGroup.rotation.x += -sign * 0.08;
    }
    if (unit.rig?.turretPivot) {
      unit.rig.turretPivot.rotation.y += sign * 0.35;
    }
    const px = unit.node.position.x;
    const pz = unit.node.position.z;
    if (unit.role === 'helicopter') {
      const gy = this._sampleSupportZeroAlloc(px, pz, unit.node.position.y, this._hordeSupportOut)
        ? this._hordeSupportOut.y
        : 0;
      unit.node.position.y = (Number.isFinite(gy) ? gy : 0) - 0.12;
    } else {
      unit.node.position.y -= 0.12;
    }
    unit.node.visible = this.combatMode === 'g01_vehicles' && !this._editorActive && !unit.isSpecialUnit;

    const ttl = Math.max(0.5, this._wreckTtlSec);
    const fade = Math.min(this._wreckFadeSec, ttl * 0.5);
    this.wreckUnits.push({
      unit,
      id: unit.id,
      combatUnitId: unit.combatUnitId,
      slug: unit.slug,
      x: px,
      baseY: unit.node.position.y,
      z: pz,
      yaw: unit.node.rotation.y,
      createdSec: nowSec,
      ttlSec: ttl,
      fadeSec: fade,
      ageSec: 0,
      smokeAccSec: 0,
      _ownedOrigMats: ownedOrigMats,
    });

    const isHeavy = unit.iconKind === 'mbt';
    this._vfxTmpPos.set(px, unit.node.position.y + 1.0, pz);
    this._vfxTmpDir.set(0, 1, 0);
    this.vfxEngine?.spawnExplosion?.(this._vfxTmpPos, isHeavy ? 'medium' : 'vehicle_light', this._vfxTmpDir, nowSec);
    this.triggerHordeSoundEvent(px, pz, isHeavy ? 340 : 280, 1.0, HORDE_SOUND_KINDS.EXPLOSION);

    unit.labelEl?.remove?.();
    unit.labelEl = null;
    if (this.hoveredUnitId === unit.id) this.hoveredUnitId = null;
    this.selectedIds.delete(unit.id);
    if (this.selectedUnitId === unit.id || !this.heroUnits.some(u => u.id === this.selectedUnitId)) {
      this.selectedUnitId = this.selectedIds.values().next().value || this.heroUnits[0]?.id || null;
    }
    if (this.selectedUnitId && this.selectedIds.size === 0) {
      this.selectedIds.add(this.selectedUnitId);
    }
    this._refreshSameSlugDisplayNames();

    if (this.fogOfWar) {
      this.fogOfWar.update({
        units: this._getActiveFogUnits(),
        nowSec,
        force: true,
      });
    }

    this.onRosterChanged?.({
      action: 'destroyed',
      removedId: unit.id,
      removedName: unit.shortName || unit.name,
      unitId: this.selectedUnitId,
      ids: [...this.selectedIds],
      wasSoleSelected,
    });
  }

  _stepWrecks(dt, nowSeconds) {
    if (this.wreckUnits.length === 0) return;
    const active = this.combatMode === 'g01_vehicles' && !this._editorActive;
    if (!active) {
      for (let i = 0; i < this.wreckUnits.length; i++) {
        const wn = this.wreckUnits[i]?.unit?.node;
        if (wn) wn.visible = false;
      }
      return;
    }
    const opts = this._dmgSmokeOpts;
    for (let i = this.wreckUnits.length - 1; i >= 0; i--) {
      const w = this.wreckUnits[i];
      if (w.unit?.node) w.unit.node.visible = true;
      w.ageSec += dt;
      const rem = w.ttlSec - w.ageSec;
      if (rem <= 0) {
        this.wreckUnits.splice(i, 1);
        this._disposeWreckResources(w);
        continue;
      }
      if (rem <= w.fadeSec) {
        const sinkT = Math.min(1, Math.max(0, 1 - rem / Math.max(0.05, w.fadeSec)));
        if (w.unit?.node) w.unit.node.position.y = w.baseY - sinkT * 2.2;
      } else {
        w.smokeAccSec += dt;
        if (w.smokeAccSec >= 0.42) {
          w.smokeAccSec = Math.min(0.41, w.smokeAccSec - 0.42);
          if (this.vfxEngine) {
            this._vfxTmpPos.set(w.x, w.baseY + 1.0, w.z);
            opts.isCrashWreck = false;
            opts.scale = 0.95;
            opts.flameIntensity = rem > w.fadeSec + 2.0 ? 0.35 : 0.0;
            opts.simNowSec = nowSeconds;
            this.vfxEngine.spawnDamageSmokePuff?.(this._vfxTmpPos, false, opts);
          }
        }
      }
    }
  }

  _stepHorde(dt, nowSeconds, currentSpan, focusCenter) {
    if (!this.hordeRenderer || !this.hordeEngine) return;
    const active = this._isHordeActive();
    if (!active) {
      if (this.hordeRenderer.enabled) {
        this.hordeRenderer.setEnabled(false);
        this.bloodSeaLayer?.setEnabled(false);
        this.syncFogEnemies([], nowSeconds);
      }
      if (this.hordeAudio) {
        const a = this._hordeAudioStepArgs;
        a.state = null;
        a.clusters = null;
        a.fogSnapshot = null;
        a.nowSec = nowSeconds;
        a.active = false;
        this.hordeAudio.step(a);
      }
      return;
    }
    if (!this.hordeRenderer.enabled) {
      this.hordeRenderer.setEnabled(true);
      this.bloodSeaLayer?.setEnabled(true);
    }

    if (focusCenter && Number.isFinite(focusCenter.x) && Number.isFinite(focusCenter.z)) {
      this._hordeFocus.x = focusCenter.x;
      this._hordeFocus.z = focusCenter.z;
    }

    // 从预分配对象池复用目标槽位（人数波动零重建对象），按 SCAV-33 / SCAV-36 契约写入完整姿态与稳定 combatUnitId
    const targets = this._hordeTargetsBuf;
    const pool = this._hordeTargetPool;
    const poseScratch = this._poseSyncScratch;
    let tCount = 0;
    for (let i = 0; i < this.heroUnits.length; i++) {
      const u = this.heroUnits[i];
      if (!u || u.evacuated || u.destroyed || u.alive === false || (!u.node?.visible && !u.isSpecialUnit) || u.deployInbound?.locked) continue;
      const pos = u.node.position;
      if (!Number.isFinite(pos.x) || !Number.isFinite(pos.z)) continue;
      const kind = this._resolveHordeTargetKind(u);
      let heightM = 0;
      const py = Number.isFinite(pos.y) ? pos.y : 0;
      const yaw = Number.isFinite(u.node.rotation?.y) ? u.node.rotation.y : 0;
      const speedMps = Number.isFinite(u._anim?.speedMps) ? u._anim.speedMps : 0;
      if (kind !== 'ground') {
        const gy = this._sampleSupportZeroAlloc(pos.x, pos.z, py, this._hordeSupportOut) ? this._hordeSupportOut.y : 0;
        heightM = Math.max(0, py - (Number.isFinite(gy) ? gy : 0));
      }

      let slot = pool[tCount];
      if (!slot) {
        slot = {
          id: '', combatUnitId: 0, x: 0, y: 0, z: 0, yaw: 0,
          halfWidthM: 1.8, halfLengthM: 3.8, speedMps: 0, aggroBonusM: 0, threatBonusM: 0,
          kind: 'ground', role: 'ground', heightM: 0, usesFuelConstraint: false,
          alive: true, active: true, destroyed: false, evacuated: false,
        };
        pool[tCount] = slot;
      }
      slot.id = u.id;
      slot.combatUnitId = u.combatUnitId;
      slot.x = pos.x; slot.y = py; slot.z = pos.z; slot.yaw = yaw;
      slot.halfWidthM = u.halfWidthM; slot.halfLengthM = u.halfLengthM; slot.speedMps = speedMps;
      slot.aggroBonusM = u.isSpecialUnit ? 28 : 0; slot.threatBonusM = u.isSpecialUnit ? 18 : 0;
      slot.kind = kind; slot.role = kind; slot.heightM = heightM;
      slot.usesFuelConstraint = Boolean(u.usesFuelConstraint);
      slot.alive = true; slot.active = true; slot.destroyed = false; slot.evacuated = false;
      targets[tCount] = slot;
      tCount++;

      if (this._hordeCombat && u.combatUnitId) {
        // 检测瞬移（如 resetHeroVehiclePos），避免瞬移距离被误判为高速碾压扫掠
        const jumpDist = Number.isFinite(u._lastCombatSyncX) && Number.isFinite(u._lastCombatSyncZ)
          ? Math.hypot(pos.x - u._lastCombatSyncX, pos.z - u._lastCombatSyncZ)
          : 0;
        const isTeleport = jumpDist > 35 || (jumpDist > 2.5 && (!u.waypoints || u.wpIndex >= u.waypoints.length) && speedMps < 0.5);
        poseScratch.x = pos.x;
        poseScratch.y = py;
        poseScratch.z = pos.z;
        poseScratch.yaw = yaw;
        poseScratch.speedMps = speedMps;
        poseScratch.alive = true;
        poseScratch.evacuated = false;
        if (isTeleport) {
          poseScratch.active = false;
          this._hordeCombat.syncVehiclePose(u.combatUnitId, poseScratch);
        }
        poseScratch.active = true;
        if (!this._hordeCombat.syncVehiclePose(u.combatUnitId, poseScratch)) {
          this._registerUnitInHordeCombat(u);
        }
        u._lastCombatSyncX = pos.x;
        u._lastCombatSyncZ = pos.z;
      }
      if (kind === 'ground' && Number.isFinite(nowSeconds)) {
        const dtEng = Number.isFinite(u._lastEngineSoundSec) ? (nowSeconds - u._lastEngineSoundSec) : Infinity;
        let movedEng = false;
        if (!(dtEng < 0 || dtEng >= 0.55) && Number.isFinite(u._lastEngineSoundX) && Number.isFinite(u._lastEngineSoundZ)) {
          const edx = pos.x - u._lastEngineSoundX;
          const edz = pos.z - u._lastEngineSoundZ;
          movedEng = (edx * edx + edz * edz) >= 36;
        }
        if (dtEng < 0 || dtEng >= 0.55 || movedEng) {
          const isMoving = speedMps >= 1.2;
          const isHeavyVeh = u.iconKind === 'mbt' || (u.halfLengthM || 0) >= 4.0;
          const isMedVeh = !isHeavyVeh && (u.iconKind === 'ifv' || (u.halfLengthM || 0) >= 3.0);
          const engEvt = this._unitEngineSoundScratch;
          engEvt.id = (0x50000000 + ((u.combatUnitId || (i + 1)) & 0x0FFFFFFF)) >>> 0;
          engEvt.kind = HORDE_SOUND_KINDS.ENGINE;
          engEvt.x = pos.x;
          engEvt.z = pos.z;
          engEvt.radiusM = isMoving
            ? (isHeavyVeh ? 145 : (isMedVeh ? 125 : 105))
            : (isHeavyVeh ? 72 : (isMedVeh ? 62 : 52));
          engEvt.weight = isMoving
            ? (isHeavyVeh ? 0.62 : (isMedVeh ? 0.52 : 0.44))
            : (isHeavyVeh ? 0.36 : (isMedVeh ? 0.30 : 0.25));
          engEvt.durationSec = 1.6;
          engEvt.nowSec = nowSeconds;
          this.triggerHordeSoundEvent(engEvt);
          u._lastEngineSoundSec = nowSeconds;
          u._lastEngineSoundX = pos.x;
          u._lastEngineSoundZ = pos.z;
        }
      }
    }
    if (this._hordeExternalTargets.length > 0) {
      for (let i = 0; i < this._hordeExternalTargets.length; i++) {
        const ext = this._hordeExternalTargets[i];
        if (!ext || !Number.isFinite(ext.x) || !Number.isFinite(ext.z)) continue;
        let slot = pool[tCount];
        if (!slot) {
          slot = {
            id: '', combatUnitId: 0, x: 0, y: 0, z: 0, yaw: 0,
            halfWidthM: 1.4, halfLengthM: 1.4, speedMps: 0, aggroBonusM: 0, threatBonusM: 0,
            kind: 'ground', role: 'ground', heightM: 0, usesFuelConstraint: false,
            alive: true, active: true, destroyed: false, evacuated: false,
          };
          pool[tCount] = slot;
        }
        const ey = Number.isFinite(ext.y)
          ? ext.y
          : (this._sampleSupportZeroAlloc(ext.x, ext.z, 0, this._hordeSupportOut) ? this._hordeSupportOut.y : 0);
        slot.id = String(ext.id || `ext_target_${i + 1}`);
        slot.combatUnitId = Number.isInteger(ext.combatUnitId) && ext.combatUnitId > 0 ? ext.combatUnitId : (900000 + i + 1);
        slot.x = ext.x; slot.y = ey; slot.z = ext.z;
        slot.yaw = Number.isFinite(ext.yaw) ? ext.yaw : 0;
        slot.halfWidthM = Number.isFinite(ext.halfWidthM) && ext.halfWidthM > 0 ? ext.halfWidthM : 1.2;
        slot.halfLengthM = Number.isFinite(ext.halfLengthM) && ext.halfLengthM > 0 ? ext.halfLengthM : 1.2;
        slot.aggroBonusM = Number.isFinite(ext.aggroBonusM) ? Math.max(0, ext.aggroBonusM) : 0;
        slot.threatBonusM = Number.isFinite(ext.threatBonusM) ? Math.max(0, ext.threatBonusM) : 0;
        slot.speedMps = 0; slot.kind = 'ground'; slot.role = 'ground'; slot.heightM = 0;
        slot.usesFuelConstraint = false; slot.alive = true; slot.active = true; slot.destroyed = false; slot.evacuated = false;
        targets[tCount] = slot;
        tCount++;
      }
    }
    targets.length = tCount;
    targets.count = tCount;
    targets.nowSec = nowSeconds;

    const t0 = performance.now();
    // SCAV-80：仅在立体弹坑版本变化时零堆分配同步活跃重/中型弹坑泥泞减速区至尸群引擎
    if (typeof this.hordeEngine.syncMudCraters === 'function') {
      const cs = this.vfxEngine?.craterSystem;
      if (cs && typeof cs.getCraterZoneVersion === 'function' && typeof cs.fillActiveMudCraterZones === 'function') {
        const ver = cs.getCraterZoneVersion();
        if (ver !== this._hordeMudCraterVersion) {
          const nCraters = cs.fillActiveMudCraterZones(this._hordeMudCraterBuf, HORDE_TERRAIN_RULES.craterMaxZones);
          this.hordeEngine.syncMudCraters(this._hordeMudCraterBuf, nCraters, ver);
          this._hordeMudCraterVersion = ver;
        }
      } else if (this._hordeMudCraterVersion !== 0) {
        this.hordeEngine.syncMudCraters(null, 0, 0);
        this._hordeMudCraterVersion = 0;
      }
    }
    (this.hordeEngine.submitTargets || this.hordeEngine.setTargets)?.(targets);

    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    let interpAlpha = 1.0;
    if (typeof this.hordeEngine.step === 'function') {
      const stepRet = this.hordeEngine.step(safeDt, nowSeconds);
      if (typeof stepRet === 'number' && Number.isFinite(stepRet)) {
        interpAlpha = stepRet < 0 ? 0 : (stepRet > 1 ? 1 : stepRet);
        this._hordeSimAccumSec = interpAlpha * FIXED_DT;
      } else if (stepRet && typeof stepRet === 'object' && Number.isFinite(stepRet.alpha)) {
        interpAlpha = stepRet.alpha < 0 ? 0 : (stepRet.alpha > 1 ? 1 : stepRet.alpha);
        this._hordeSimAccumSec = Number.isFinite(stepRet.remainderSec)
          ? Math.max(0, stepRet.remainderSec)
          : interpAlpha * FIXED_DT;
      } else if (stepRet && typeof stepRet === 'object' && Number.isFinite(stepRet.remainderSec)) {
        this._hordeSimAccumSec = Math.max(0, stepRet.remainderSec);
        const rawAlpha = this._hordeSimAccumSec / FIXED_DT;
        interpAlpha = rawAlpha < 0 ? 0 : (rawAlpha > 1 ? 1 : rawAlpha);
      } else {
        // 兼容返回 undefined / null 或无 alpha/remainderSec 对象：对齐 SCAV-33 规则（最多 4 步并丢弃整步积压）
        const total = this._hordeSimAccumSec + safeDt;
        const due = Math.floor((total + 1e-9) / FIXED_DT);
        this._hordeSimAccumSec = Math.max(0, total - due * FIXED_DT);
        const rawAlpha = this._hordeSimAccumSec / FIXED_DT;
        interpAlpha = rawAlpha < 0 ? 0 : (rawAlpha > 1 ? 1 : rawAlpha);
      }
    } else if (typeof this.hordeEngine.stepFixed === 'function') {
      const total = this._hordeSimAccumSec + safeDt;
      const due = Math.floor((total + 1e-9) / FIXED_DT);
      const run = Math.min(4, due);
      this._hordeSimAccumSec = Math.max(0, total - due * FIXED_DT);
      for (let s = 0; s < run; s++) {
        this.hordeEngine.stepFixed(FIXED_DT);
      }
      interpAlpha = Math.max(0, Math.min(1, this._hordeSimAccumSec / FIXED_DT));
    }

    // 同步连续受击 HP 并消费表现/车损权威事件（含血雾、冒烟起火分级与原子爆毁）
    this._drainDeathCount = 0;
    this._drainGibCount = 0;
    this._drainBlastKillCount = 0;
    this._drainBlastKillSumX = 0;
    this._drainBlastKillSumZ = 0;
    this._drainBlastMaxOuterM = 0;
    this._drainLaunchedBodies = 0;
    this._drainBloodBurstSeen = 0;
    this._drainDeathSumX = 0;
    this._drainDeathSumZ = 0;
    this._drainMeleeHitCount = 0;
    this._drainMeleeSumX = 0;
    this._drainMeleeSumZ = 0;
    if (this._hordeCombat) {
      for (let i = 0; i < this.heroUnits.length; i++) {
        const u = this.heroUnits[i];
        if (!u || !u.alive || u.destroyed || !u.combatUnitId) continue;
        const vs = this._hordeCombat.getVehicleState(u.combatUnitId);
        if (vs) {
          if (vs.hp < u.hp - 1e-9) {
            u._lastDamagedSec = nowSeconds;
            this._drainMeleeHitCount++;
            this._drainMeleeSumX += u.node.position.x;
            this._drainMeleeSumZ += u.node.position.z;
          }
          u.hp = vs.hp;
          u.damageTier = vs.damageTier;
        }
      }
      this._drainHordeCombatEvents(nowSeconds);
      // SCAV-64：仅当爆炸实际造成 >= 6 具击杀时才于爆心触发血雾喷泉与冲天血肉雨，炸空地严格 0 误喷血
      const pb = this._pendingBlastFountain;
      if (this._drainBlastKillCount >= 6) {
        const fx = pb.active ? pb.x : (this._drainBlastKillSumX / this._drainBlastKillCount);
        const fz = pb.active ? pb.z : (this._drainBlastKillSumZ / this._drainBlastKillCount);
        const fOuter = Math.max(pb.active ? pb.outerM : 0, this._drainBlastMaxOuterM || 10.0);
        this.vfxEngine?.spawnBlastBloodFountain?.(fx, fz, fOuter, this._drainBlastKillCount, nowSeconds);
        pb.active = false;
      } else if (pb.active && nowSeconds > pb.expiresAtSec) {
        pb.active = false;
      }
    }

    const t1 = performance.now();

    const soa = this.hordeEngine.getState ? this.hordeEngine.getState() : this.hordeEngine.getSoAState?.();
    const clusters = this.hordeEngine.getClusters ? this.hordeEngine.getClusters() : null;

    // 零堆分配读取战争迷雾视图（直接原位同步 fogOfWar 标量，不每帧调 getFogSnapshot() 新建对象）
    const fog = this.fogOfWar;
    const fogView = this._hordeFogSnapView;
    if (fog) {
      fogView.width = fog.width;
      fogView.height = fog.height;
      fogView.bounds = fog.bounds;
      fogView.gridVersion = fog.gridVersion;
      fogView.updatedAtSec = fog.updatedAtSec;
      fogView.enabled = Boolean(fog.enabled && !fog.revealAllDebug);
      fogView.currRGBA = fog.currRGBA;
    } else {
      fogView.enabled = false;
      fogView.currRGBA = null;
      fogView.gridVersion = -1;
    }

    const syncArgs = this._hordeSyncArgs;
    syncArgs.state = soa;
    syncArgs.clusters = clusters;
    syncArgs.camera = this.camera;
    syncArgs.span = currentSpan;
    syncArgs.focusX = this._hordeFocus.x;
    syncArgs.focusZ = this._hordeFocus.z;
    syncArgs.timeSec = nowSeconds;
    syncArgs.interpAlpha = interpAlpha;
    syncArgs.fogSnapshot = fog ? fogView : null;
    this.hordeRenderer.syncFrame(syncArgs);

    // 驱动击杀归一化赏金（独立于音频开启状态）
    if (this._drainDeathCount > 0) {
      this.economyRunner?.onZombieKills(this._drainDeathCount);
    }

    // 驱动 SCAV-5 团簇聚合 3D 空间群声（严格单向消费状态，绝不影响底层声源引怪规则）
    const fogReveal = Boolean(this.hordeRenderer?.fogRevealOverride);
    const activeFog = fog ? fogView : null;
    if (this.hordeAudio) {
      if (this._drainDeathCount > 0) {
        const b = this._hordeAudioBurstArgs;
        b.kind = 'death';
        b.x = this._drainDeathSumX / this._drainDeathCount;
        b.z = this._drainDeathSumZ / this._drainDeathCount;
        b.count = this._drainDeathCount;
        b.gibCount = this._drainGibCount;
        b.nowSec = nowSeconds;
        b.fogSnapshot = activeFog;
        b.fogRevealOverride = fogReveal;
        this.hordeAudio.notifyCombatBurst(b);
      }
      if (this._drainMeleeHitCount > 0) {
        const b = this._hordeAudioBurstArgs;
        b.kind = 'melee';
        b.x = this._drainMeleeSumX / this._drainMeleeHitCount;
        b.z = this._drainMeleeSumZ / this._drainMeleeHitCount;
        b.count = this._drainMeleeHitCount;
        b.nowSec = nowSeconds;
        b.fogSnapshot = activeFog;
        b.fogRevealOverride = fogReveal;
        this.hordeAudio.notifyCombatBurst(b);
      }
      const a = this._hordeAudioStepArgs;
      a.state = soa;
      a.clusters = clusters;
      a.fogSnapshot = activeFog;
      a.fogRevealOverride = fogReveal;
      a.nowSec = nowSeconds;
      a.active = true;
      this.hordeAudio.step(a);
    }

    if (this.bloodSeaLayer) {
      this.bloodSeaLayer.sync({
        fogSnapshot: activeFog,
        fogRevealOverride: fogReveal,
        focusX: this._hordeFocus.x,
        focusZ: this._hordeFocus.z,
        nowMs: performance.now(),
      });
    }
    this.vfxEngine?.syncFogSnapshot?.(activeFog, fogReveal);

    const t2 = performance.now();
    this._hordeLastSimMs = t1 - t0;
    this._hordeLastSyncMs = t2 - t1;
  }

  _readHordeEngineMetrics() {
    const engine = this.hordeEngine;
    if (!engine) return null;
    if (typeof engine.getStats === 'function') {
      try {
        return engine.getStats();
      } catch {
        // 回落至带 out 的 getMetrics
      }
    }
    if (typeof engine.getMetrics === 'function') {
      try {
        const m = engine.getMetrics(this._hordeMetricsOut);
        if (m) {
          return {
            contractVersion: m.contractVersion,
            count: m.count,
            aliveCount: m.aliveCount,
            dyingCount: m.dyingCount,
            tick: m.tick,
            simTimeSec: m.simTimeSec,
          };
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  getVisibleHordeClusters(outArray = null) {
    if (!this._isHordeActive() || !this.hordeRenderer) {
      if (Array.isArray(outArray)) outArray.length = 0;
      return outArray || [];
    }
    return this.hordeRenderer.getVisibleClusterMarkers(outArray);
  }

  getHordeHandle() {
    const self = this;
    return {
      getSnapshot() {
        const base = self.hordeRenderer
          ? self.hordeRenderer.getSnapshot()
          : {
            enabled: false,
            assetStatus: self._hordeAllowed ? (self._hordeBootDeferred ? 'deferred' : 'idle') : 'disabled',
            degradeReason: '',
            loadedRoleCount: 0,
            totalRoles: 14,
            fogRevealOverride: self._hordeFogRevealOverride,
            nearBudget: 2400,
            fullFarActive: false,
            lod1SpanActive: false,
            footprintActive: false,
            spanDebugOverride: null,
            activeLod1Roles: [],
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
            lastSyncMs: 0,
            syncCount: 0,
          };
        return {
          ...base,
          allowed: self._hordeAllowed,
          active: self._isHordeActive(),
          combatMode: self.combatMode,
          engineKind: self._hordeEngineKind,
          lastSimMs: Number(self._hordeLastSimMs.toFixed(3)),
          lastSyncMs: Number(self._hordeLastSyncMs.toFixed(3)),
          engineMetrics: self._readHordeEngineMetrics(),
        };
      },
      inspectRenderedInstances() {
        if (!self.hordeRenderer) {
          return {
            nearSubmitted: 0,
            lod1Submitted: 0,
            lod2Submitted: 0,
            farSubmitted: 0,
            footprintSubmitted: 0,
            totalEntitySubmitted: 0,
            leakCount: 0,
            hordeDrawCalls: 0,
            footprints: [],
          };
        }
        const checkFog = self.hordeRenderer.fogRevealOverride
          ? null
          : (wx, wz) => Boolean(self.queryFogAt(wx, wz)?.visible);
        return self.hordeRenderer.inspectRenderedInstances(checkFog);
      },
      resetRenderDrawCounter() {
        self.hordeRenderer?.resetRenderDrawCounter();
      },
      getRenderDrawCounter() {
        return self.hordeRenderer ? self.hordeRenderer.getRenderDrawCounter() : 0;
      },
      waitForAssetsReady(timeoutMs = 15000) {
        if (!self._hordeAllowed || self._disposed) {
          return Promise.resolve({ status: 'disabled', ready: false, degraded: false, loadedRoles: 0, totalRoles: 14 });
        }
        return self.bootHordeAssets().then(res => {
          if (res?.status === 'deferred' || res?.status === 'disabled' || res?.status === 'disposed') return res;
          return self.hordeRenderer?.waitForAssetsReady(timeoutMs) || res;
        });
      },
      setFogRevealOverride(flag) {
        self._hordeFogRevealOverride = Boolean(flag);
        return self.hordeRenderer ? self.hordeRenderer.setFogRevealOverride(flag) : self._hordeFogRevealOverride;
      },
      setNearBudget(budget) {
        return self.hordeRenderer ? self.hordeRenderer.setNearBudget(budget) : Math.max(0, Math.min(3500, Math.floor(Number(budget) || 0)));
      },
      getIdleBehavior() {
        return self.hordeEngine?.getIdleBehavior?.() || 'rest_cluster';
      },
      setIdleBehavior(mode) {
        return self.hordeEngine?.setIdleBehavior?.(mode) || 'rest_cluster';
      },
      async spawnPreset(opts = {}) {
        if (!self._hordeAllowed || self._disposed) return null;
        const engine = await self._ensureHordeEngine();
        if (!engine) return null;
        const spawnFn = engine.initPreset || engine.spawnPreset;
        const normalized = self._normalizeHordeSpawnOpts(opts);
        const res = spawnFn?.(normalized);
        self._hordeSimAccumSec = 0;
        self._clearGroundProjectiles();
        self._syncAllHeroUnitsToHordeCombat();
        self.hordeRenderer?.resetTimeline();
        self.hordeRenderer?.clearImpactKinematics?.();
        const resetCx = normalized.focusCenter?.x ?? 0;
        const resetCz = normalized.focusCenter?.z ?? 85;
        self.bloodSeaLayer?.reset(resetCx, resetCz);
        return res || null;
      },
      triggerSoundEvent(x, z, radiusM = 300, intensity = 1.0, kind = 'explosion') {
        return self.triggerHordeSoundEvent(x, z, radiusM, intensity, kind);
      },
      setSpanDebug(spanOrNull) {
        return self.hordeRenderer ? self.hordeRenderer.setSpanDebug(spanOrNull) : null;
      },
      getMaterialPreset() {
        return self.hordeRenderer ? self.hordeRenderer.getMaterialPreset() : 'standard';
      },
      setMaterialPreset(presetKey) {
        return self.hordeRenderer ? self.hordeRenderer.setMaterialPreset(presetKey) : 'standard';
      },
      getMaterialPresets() {
        return self.hordeRenderer ? self.hordeRenderer.getMaterialPresets() : [];
      },
      getBloodSeaStats() {
        return self.bloodSeaLayer ? self.bloodSeaLayer.getStats() : { enabled: false, visible: false, drawCalls: 0, totalStamps: 0 };
      },
      getCraterStats() {
        return self.vfxEngine?.craterSystem?.getStats?.() || null;
      },
      clearBloodSea(cx = null, cz = null) {
        if (!self.bloodSeaLayer) return false;
        self.bloodSeaLayer.reset(
          Number.isFinite(cx) ? cx : self.bloodSeaLayer.centerX,
          Number.isFinite(cz) ? cz : self.bloodSeaLayer.centerZ,
        );
        return true;
      },
      setBloodSeaOxidize(enabled) {
        if (!self.bloodSeaLayer) return false;
        self.bloodSeaLayer.setOxidizeEnabled?.(Boolean(enabled));
        return Boolean(self.bloodSeaLayer.oxidizeEnabled);
      },
      setCameraShakeEnabled(enabled) {
        self._cameraShakeEnabled = Boolean(enabled);
        return self._cameraShakeEnabled;
      },
      getCameraShakeEnabled() {
        return Boolean(self._cameraShakeEnabled);
      },
      async runWorkerBenchmark(count = 15000, steps = 30) {
        if (!self._hordeWorkerClient) self._hordeWorkerClient = createHordeWorkerClient();
        const client = self._hordeWorkerClient;
        if (!client.supported) return { supported: false };
        const n = Math.max(100, Math.min(20000, Math.floor(Number(count) || 15000)));
        const st = Math.max(1, Math.min(60, Math.floor(Number(steps) || 30)));
        await client.init({ capacity: Math.max(n, 20000), population: n });
        await client.spawn({ preset: n >= 20000 ? 'stress_20000' : (n >= 15000 ? 'stress_15000' : 'airbase_default'), count: n, focusCenter: { x: 0, z: 85, radiusM: 195 } });
        await client.emitSound({ id: 'worker-bench', kind: 'decoy', x: 25, z: 85, radiusM: 360 });
        const tStart = performance.now();
        const frame = await client.step(st);
        const wallMs = performance.now() - tStart;
        return {
          supported: true,
          count: frame.count,
          aliveCount: frame.aliveCount,
          steps: st,
          workerAvgStepMs: Number((frame.lastStepMs || 0).toFixed(3)),
          wallTotalMs: Number(wallMs.toFixed(2)),
          stats: client.getStats(),
        };
      },
      getAudioStats() {
        if (self.hordeAudio) return self.hordeAudio.getDebugStats();
        return {
          version: 'horde-audio-v1',
          disposed: Boolean(self._disposed),
          attachedToBattlefieldBus: false,
          enabled: false,
          audioEnabled: false,
          audioPaused: false,
          audioVolume: 0,
          spanGain: 0,
          contextState: 'uninitialized',
          manifestStatus: 'disabled',
          loadedTrackCount: 0,
          loadedTracks: [],
          maxAmbienceVoices: 4,
          maxEventVoices: 4,
          activeAmbienceVoices: 0,
          activeClusterSlots: 0,
          activeEventVoices: 0,
          activeVoices: 0,
          totalActiveVoices: 0,
          plannedVoiceCount: 0,
          visibleVoiceCount: 0,
          fogObfuscatedVoiceCount: 0,
          plannedVoices: [],
          eventsPlayed: 0,
          eventsThrottled: 0,
          fogEventsObfuscated: 0,
          liveNodeCount: 0,
          masterRms: 0,
          masterPeak: 0,
          maxObservedPeak: 0,
          stepCalls: 0,
          lastError: null,
        };
      },
      getCombatStats() {
        const cs = self._hordeCombat ? self._hordeCombat.getCombatStats() : null;
        const soa = self.hordeEngine?.getState?.() || null;
        return {
          totalKills: cs ? cs.totalKills : 0,
          killsBySource: cs
            ? { ...cs.killsBySource }
            : { ground: 0, heli: 0, fixed_wing: 0, crush: 0, other: 0 },
          activeCorpses: cs ? cs.corpseCount : 0,
          maxCorpses: cs ? cs.maxCorpses : self._hordeCombatRules.corpses.maxCorpses,
          corpsesEvictedByCap: cs ? cs.corpsesEvictedByCap : 0,
          corpsesRecycledByTtl: cs ? cs.corpsesRecycledByTtl : 0,
          activeWrecks: self.wreckUnits.length,
          authoritativeWrecks: cs ? cs.wreckCount : 0,
          maxWrecks: self._maxWrecks,
          vehiclesDestroyed: self._vehiclesDestroyedCount,
          bloodBurstsEmitted: self.vfxEngine?.bloodBurstEmittedCount || 0,
          activeBloodChunks: self.vfxEngine?._activeBloodChunkCount || 0,
          goreStreaksEmitted: self.vfxEngine?.goreStreaksEmittedCount || 0,
          activeGoreStreaks: self.vfxEngine?._activeGoreStreakCount || 0,
          settledGoreUsed: self.vfxEngine?._settledGoreUsed || 0,
          settledGoreTotal: self.vfxEngine?.settledGoreCount || 0,
          launchedBodiesActive: self.vfxEngine?._activeLaunchedBodyCount || 0,
          launchedBodiesEmitted: self.vfxEngine?.launchedBodiesEmittedCount || 0,
          bloodFountainsEmitted: self.vfxEngine?.bloodFountainsEmittedCount || 0,
          gibKills: cs ? (cs.gibKills || 0) : 0,
          groundProjectilesActive: self._groundProjectilesActive,
          engineKind: self._hordeEngineKind,
          aliveCount: soa ? soa.aliveCount : 0,
          dyingCount: soa ? soa.dyingCount : 0,
          zoneDeadCounts: soa ? Array.from(soa.zoneDeadCounts) : [0, 0, 0],
          zoneAliveCounts: soa ? Array.from(soa.zoneAliveCounts) : [0, 0, 0],
        };
      },
      setCorpsePolicy({ maxCorpses, ttlSec } = {}) {
        self._hordeCombat?.setCorpsePolicy?.({ maxCorpses, ttlSec });
        return self._hordeCombat ? { ...self._hordeCombat.getCombatStats() } : null;
      },
      setWreckTtlSec(sec) {
        const val = Number(sec);
        if (!Number.isFinite(val) || val <= 0) return self._wreckTtlSec;
        self._wreckTtlSec = val;
        self._hordeCombat?.setWreckTtlSec?.(val);
        return self._wreckTtlSec;
      },
      getWrecksSnapshot() {
        return self.wreckUnits.map(w => ({
          id: w.id,
          combatUnitId: w.combatUnitId,
          slug: w.slug,
          x: Number(w.x.toFixed(2)),
          y: Number((w.unit?.node?.position?.y ?? w.baseY).toFixed(2)),
          z: Number(w.z.toFixed(2)),
          yaw: Number(w.yaw.toFixed(4)),
          ageSec: Number(w.ageSec.toFixed(3)),
          ttlSec: w.ttlSec,
          visible: Boolean(w.unit?.node?.visible),
        }));
      },
      triggerDebugImpact(impact) {
        if (!self._isHordeActive() || !self._hordeCombat || !impact) return false;
        const simNow = Number.isFinite(impact.simNowSec) ? impact.simNowSec : self._fogLastNowSec;
        const ix = Number.isFinite(impact.x) ? impact.x : (Number.isFinite(impact.pos?.x) ? impact.pos.x : 0);
        const iz = Number.isFinite(impact.z) ? impact.z : (Number.isFinite(impact.pos?.z) ? impact.pos.z : 0);
        const rawIy = impact.y ?? impact.pos?.y;
        const iy = Number.isFinite(rawIy) ? rawIy : (safeTerrainHeightAt(self.support, ix, iz, 0) + 0.15);
        if (impact.tier && impact.tier !== 'none' && self.vfxEngine) {
          self._vfxTmpPos.set(ix, iy, iz);
          self._vfxTmpDir.set(0, 1, 0);
          const blastR = Number(impact.splashOuterM ?? impact.radius ?? impact.radiusM ?? 0) || 0;
          self.vfxEngine.spawnExplosion?.(self._vfxTmpPos, impact.tier, self._vfxTmpDir, simNow, blastR);
        }
        return self.handleWeaponImpact({
          ...impact,
          x: ix,
          y: iy,
          z: iz,
          splashInnerM: impact.splashInnerM ?? impact.innerRadius ?? impact.innerRadiusM,
          splashOuterM: impact.splashOuterM ?? impact.radius ?? impact.radiusM,
          sourceKind: impact.sourceKind ?? impact.attackerRole ?? impact.source,
        }, simNow);
      },
      getUnitsCombatSnapshot() {
        return self.heroUnits.map(u => ({
          id: u.id,
          combatUnitId: u.combatUnitId,
          slug: u.slug,
          role: u.role,
          iconKind: u.iconKind,
          hp: Number((u.hp ?? 0).toFixed(3)),
          maxHp: u.maxHp,
          smokeHp: u.smokeHp,
          fireHp: u.fireHp,
          damageTier: u.damageTier,
          usesFuelConstraint: Boolean(u.usesFuelConstraint),
          canTrackedCrush: Boolean(u.canTrackedCrush),
          roe: u.roe || 'free',
          x: Number(u.node.position.x.toFixed(2)),
          y: Number(u.node.position.y.toFixed(2)),
          z: Number(u.node.position.z.toFixed(2)),
          hasLabelEl: Boolean(u.labelEl && u.labelEl.isConnected),
          hasAimPoint: Boolean(u.combatAimPoint),
        }));
      },
      damageHeroUnit(unitId, amount) {
        return self.damageUnit(unitId, amount);
      },
      setHeroUnitRoe(unitId, roe) {
        const u = self.heroUnits.find(it => it.id === unitId);
        if (!u) return null;
        u.roe = roe;
        return u.roe;
      },
      checkNavThroughPoint(startX, startZ, goalX, goalZ, checkX, checkZ) {
        const blockedAtCheck = Boolean(self.physics?.isPointBlocked?.(checkX, checkZ, 5.5));
        const nav = self.physics?.findLocalPath4m?.(startX, startZ, goalX, goalZ, 5.5);
        return {
          blockedAtCheck,
          pathFound: Boolean(nav?.found),
          waypointCount: nav?.waypoints?.length || 0,
        };
      },
      inspectVfxLights() {
        let pointLightCount = 0;
        let spotLightCount = 0;
        let vfxRootLightCount = 0;
        self.vfxEngine?.vfxRoot?.traverse?.(obj => {
          if (obj.isLight) vfxRootLightCount++;
          if (obj.isPointLight) pointLightCount++;
          if (obj.isSpotLight) spotLightCount++;
        });
        return {
          pointLightCount,
          spotLightCount,
          vfxRootLightCount,
          vfxVersion: self.vfxEngine?.vfxVersion || null,
        };
      },
      triggerFixedWingStrike(unitId, weaponCmd, targetPos, extraOpts = null) {
        const u = self.heroUnits.find(it => it.id === unitId && it.role === 'fixed_wing');
        if (!u || !u.fixedWingController) return { ok: false, reason: 'fixed_wing_not_found' };
        return u.fixedWingController.triggerCommand?.(u, weaponCmd, targetPos, {
          simNowSec: self._fogLastNowSec,
          terrainSupport: self.support,
          vfxEngine: self.vfxEngine,
          fastApproach: true,
          ...(extraOpts || {}),
        }) || { ok: false };
      },
      getSampleZombiePos({ fogVisible = null, nearX = null, nearZ = null } = {}) {
        const soa = self.hordeEngine?.getState?.();
        if (!soa) return null;
        let best = -1;
        let bestD2 = Infinity;
        for (let i = 0; i < soa.count; i++) {
          if ((soa.flags[i] & HORDE_ENTITY_FLAGS.ALIVE) === 0 || soa.hp[i] <= 0) continue;
          const zx = soa.x[i];
          const zz = soa.z[i];
          if (fogVisible !== null) {
            const vis = self._isCombatFogVisible(zx, zz, (soa.flags[i] & HORDE_ENTITY_FLAGS.IN_COVER) !== 0);
            if (vis !== fogVisible) continue;
          }
          if (Number.isFinite(nearX) && Number.isFinite(nearZ)) {
            const d2 = (zx - nearX) ** 2 + (zz - nearZ) ** 2;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = i;
            }
          } else {
            best = i;
            break;
          }
        }
        if (best < 0) return null;
        return { slot: best, id: soa.id[best], x: soa.x[best], y: soa.y[best], z: soa.z[best] };
      },
      clearAllHeroVehicles() {
        return self.clearAllHeroVehicles();
      },
      getHeroCount() {
        return self.heroUnits.length;
      },
      setExternalTargets(list = []) {
        self._hordeExternalTargets = Array.isArray(list) ? list.filter(Boolean) : [];
        return self._hordeExternalTargets.length;
      },
      getExternalTargets() {
        return self._hordeExternalTargets.map(it => ({ ...it }));
      },
      setVirtualReconProbe(probe = null) {
        if (!probe || !probe.enabled) {
          self._hordeVirtualRecon = null;
        } else {
          self._hordeVirtualRecon = {
            enabled: true,
            x: Number.isFinite(probe.x) ? probe.x : 0,
            z: Number.isFinite(probe.z) ? probe.z : 85,
            radiusM: Number.isFinite(probe.radiusM) && probe.radiusM > 10 ? probe.radiusM : 220,
          };
        }
        if (self.fogOfWar) {
          self.fogOfWar.update({
            units: self._getActiveFogUnits(),
            nowSec: self._fogLastNowSec,
            force: true,
          });
        }
        return self._hordeVirtualRecon ? { ...self._hordeVirtualRecon } : { enabled: false };
      },
      getSoAAndClusters() {
        const soa = self.hordeEngine?.getState?.() || self.hordeEngine?.getSoAState?.() || null;
        const clusters = self.hordeEngine?.getClusters?.() || null;
        return { state: soa, clusters };
      },
      getVisibleClusters() {
        return self.getVisibleHordeClusters().map(m => ({ ...m }));
      },
      async spawnPatchAt({ x = 0, z = 0, count = 50, radiusM = 18 } = {}) {
        if (!self._isHordeActive()) return { ok: false, spawned: 0, reason: 'inactive' };
        const engine = await self._ensureHordeEngine();
        const soa = engine?.getState?.() || engine?.getSoAState?.();
        if (!soa) return { ok: false, spawned: 0, reason: 'no_state' };
        const want = Math.max(1, Math.min(200, Math.floor(Number(count) || 50)));
        const rad = Math.max(4, Math.min(90, Number(radiusM) || 18));
        const cap = soa.capacity;
        const ALIVE_BIT = HORDE_ENTITY_FLAGS.ALIVE;
        const ACTIVE_BIT = HORDE_ENTITY_FLAGS.ACTIVE;
        let maxId = 0;
        for (let i = 0; i < soa.count; i++) {
          if (soa.id[i] > maxId) maxId = soa.id[i];
        }
        let spawned = 0;
        let cursor = 0;
        const pickSlot = () => {
          while (cursor < soa.count) {
            const idx = cursor++;
            if ((soa.flags[idx] & ACTIVE_BIT) === 0 && (soa.flags[idx] & ALIVE_BIT) === 0) return idx;
          }
          if (soa.count < cap) {
            return soa.count++;
          }
          return -1;
        };
        const zones = DEFAULT_HORDE_CONFIG.zones;
        const bounds = DEFAULT_HORDE_CONFIG.bounds;
        const checkBldg = typeof self.physics?.isPointBlockedByBuildingOBB === 'function';
        for (let k = 0; k < want; k++) {
          const slot = pickSlot();
          if (slot < 0) break;
          let placed = false;
          let px = x;
          let pz = z;
          let py = 0;
          for (let attempt = 0; attempt < 36; attempt++) {
            const ang = Math.random() * Math.PI * 2;
            // 高斯聚堆补刷，点地即刷出紧凑黑群
            const u1 = Math.max(1e-5, Math.random());
            const gR = Math.min(2.2, Math.sqrt(-2 * Math.log(u1))) / 2.2;
            const d = gR * rad * (attempt < 14 ? 0.58 : 1.0);
            const cx = Math.max(bounds.minX + 4, Math.min(bounds.maxX - 4, x + Math.cos(ang) * d));
            const cz = Math.max(bounds.minZ + 4, Math.min(bounds.maxZ - 4, z + Math.sin(ang) * d));
            if (checkBldg && self.physics.isPointBlockedByBuildingOBB(cx, cz, 0.9)) continue;
            // 最小 0.72m 个体间距校验，防止定点追加刷怪重叠
            if (attempt < 24) {
              let tooClose = false;
              for (let j = 0; j < soa.count; j++) {
                if ((soa.flags[j] & ALIVE_BIT) === 0) continue;
                const ddx = cx - soa.x[j], ddz = cz - soa.z[j];
                if (ddx * ddx + ddz * ddz < 0.72 * 0.72) {
                  tooClose = true;
                  break;
                }
              }
              if (tooClose) continue;
            }
            if (!self._sampleSupportZeroAlloc(cx, cz, 0, self._hordeSupportOut)) continue;
            const so = self._hordeSupportOut;
            if (!Number.isFinite(so.y) || so.normalY < 0.65 || so.waterDepth > 0.25 || so.role === 4 || so.role === 5) continue;
            px = Math.fround(cx);
            pz = Math.fround(cz);
            py = Math.fround(so.y);
            placed = true;
            break;
          }
          if (!placed) continue;
          let zid = 1;
          for (let zi = 0; zi < zones.length; zi++) {
            const zn = zones[zi];
            if (px >= zn.minX && px <= zn.maxX && pz >= zn.minZ && pz <= zn.maxZ) {
              zid = zi;
              break;
            }
          }
          soa.id[slot] = ++maxId;
          soa.x[slot] = soa.prevX[slot] = soa.targetX[slot] = px;
          soa.y[slot] = soa.prevY[slot] = soa.targetY[slot] = py;
          soa.z[slot] = soa.prevZ[slot] = soa.targetZ[slot] = pz;
          soa.vx[slot] = soa.vz[slot] = soa.speed[slot] = 0;
          soa.yaw[slot] = Math.random() * Math.PI * 2 - Math.PI;
          soa.scale[slot] = Math.fround(0.92 + Math.random() * 0.16);
          soa.roleIdx[slot] = pickDefaultHordeRoleIdx(Math.random());
          soa.phase[slot] = Math.random();
          soa.hitFlash[slot] = 0;
          soa.hp[slot] = soa.maxHp[slot] = soa.defaultHp;
          soa.zoneId[slot] = zid;
          soa.state[slot] = HORDE_STATES.ROAM;
          soa.clipCode[slot] = HORDE_CLIPS.IDLE;
          soa.flags[slot] = ALIVE_BIT | ACTIVE_BIT;
          soa.simStride[slot] = 1;
          soa.targetId[slot] = soa.soundId[slot] = 0;
          soa.stateSinceTick[slot] = soa.clipSinceTick[slot] = soa.tick;
          soa.stateUntilTick[slot] = 0;
          soa.nextSenseTick[slot] = soa.tick + 1 + (slot % 6);
          spawned++;
        }
        return { ok: spawned > 0, spawned, totalCount: soa.count, aliveCount: soa.aliveCount };
      },
    };
  }

  /**
   * 挂载外部额外视野提供器（如 TransportAirdropController.getFogReconUnits），零每帧堆分配合并进战争迷雾刷新。
   */
  setExtraFogUnitsProvider(providerFn) {
    this._extraFogUnitsProvider = typeof providerFn === 'function' ? providerFn : null;
  }

  _getActiveFogUnits() {
    const base = this.combatMode === 'g01_vehicles' ? this.heroUnits : this._friendlySquadUnits;
    const scratch = this._activeFogUnitsScratch;
    scratch.length = 0;
    for (let i = 0; i < base.length; i += 1) {
      const u = base[i];
      if (!u || u.deployInbound?.locked) continue;
      scratch.push(u);
    }
    if (typeof this._extraFogUnitsProvider === 'function') {
      const extras = this._extraFogUnitsProvider();
      if (Array.isArray(extras)) {
        for (let i = 0; i < extras.length; i += 1) {
          const ex = extras[i];
          if (ex) scratch.push(ex);
        }
      }
    }
    const probe = this._hordeVirtualRecon;
    if (probe && probe.enabled && Number.isFinite(probe.x) && Number.isFinite(probe.z)) {
      const vu = this._hordeVirtualReconUnit;
      vu.visionRangeM = Number.isFinite(probe.radiusM) && probe.radiusM > 10 ? probe.radiusM : 220;
      vu.node.position.x = probe.x;
      vu.node.position.z = probe.z;
      scratch.push(vu);
    }
    return scratch;
  }

  getFogSnapshot(nowSec = this._fogLastNowSec) {
    return this.fogOfWar ? this.fogOfWar.getSnapshot(nowSec) : null;
  }

  queryFogAt(wx, wz, opts = null) {
    return this.fogOfWar ? this.fogOfWar.queryPoint(wx, wz, opts) : { visible: true, explored: true, liveAlpha: 1, exploredAlpha: 1, penetrationTier: 255, ewPulse: 0 };
  }

  /**
   * 零堆分配只读查询指定世界坐标的实时侦察协同来源（'uav' | 'ground' | 'air' | 'none'）。
   */
  queryFogSpotter(wx, wz) {
    if (!this.fogOfWar || !this.fogOfWar.enabled || this.fogOfWar.revealAllDebug) return 'none';
    const q = this.fogOfWar.queryPoint(wx, wz);
    if (!q || !q.visible) return 'none';
    const emitters = this.fogOfWar._emitters;
    let foundGround = false;
    let foundAir = false;
    for (let i = 0; i < emitters.length; i += 1) {
      const em = emitters[i];
      if (!em || !em.active) continue;
      if (em.role === 'uav' || em.shape === 'orbit_pod') {
        const cx = em.orbitCenterX !== null ? em.orbitCenterX : em.x;
        const cz = em.orbitCenterZ !== null ? em.orbitCenterZ : em.z;
        const r = em.liveRadiusM || 0;
        const dx = wx - cx;
        const dz = wz - cz;
        if (dx * dx + dz * dz <= r * r) return 'uav';
      } else if (em.role === 'ground' || em.role === 'helicopter') {
        const r = em.liveRadiusM || 0;
        const dx = wx - em.x;
        const dz = wz - em.z;
        if (dx * dx + dz * dz <= r * r) foundGround = true;
      } else {
        foundAir = true;
      }
    }
    return foundGround ? 'ground' : (foundAir ? 'air' : 'none');
  }

  setFogEnabled(enabled) {
    if (!this.fogOfWar) return;
    this.fogOfWar.enabled = Boolean(enabled);
    this.fogOfWar.update({ units: this._getActiveFogUnits(), nowSec: this._fogLastNowSec, force: true });
  }

  setFogRevealAllDebug(revealAll) {
    if (!this.fogOfWar) return;
    this.fogOfWar.revealAllDebug = Boolean(revealAll);
    this.fogOfWar.update({ units: this._getActiveFogUnits(), nowSec: this._fogLastNowSec, force: true });
  }

  syncFogEnemies(enemies = [], nowSec = this._fogLastNowSec) {
    return this.fogOfWar ? this.fogOfWar.syncContacts(enemies, nowSec) : [];
  }

  _buildBatchCombatMeshes() {
    const hullGeo = new THREE.BoxGeometry(3.6, 1.65, 7.8);
    hullGeo.translate(0, 0.85, 0);
    const hullMat = new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.22 });
    this.squadInstMesh = new THREE.InstancedMesh(hullGeo, hullMat, 120);
    this.squadInstMesh.castShadow = true;
    this.squadInstMesh.receiveShadow = true;
    this.squadInstMesh.frustumCulled = false;
    this.squadInstMesh.setColorAt(0, new THREE.Color(0x7b8863));
    if (this.squadInstMesh.instanceColor) this.squadInstMesh.instanceColor.needsUpdate = true;
    this.squadInstMesh.count = 0;

    const tracerGeo = new THREE.BoxGeometry(0.28, 0.28, 3.8);
    const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffb84d });
    this.tracerInstMesh = new THREE.InstancedMesh(tracerGeo, tracerMat, 64);
    this.tracerInstMesh.frustumCulled = false;
    this.tracerInstMesh.count = 0;

    this.root.add(this.squadInstMesh, this.tracerInstMesh);
  }

  _buildAirGroundShadowMesh() {
    if (this.airGroundShadowMesh) return;
    let tex = null;
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, 64, 64);
        ctx.save();
        ctx.filter = 'blur(3px)';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.92)';
        // 微缩固定翼十字轮廓：机头朝 +Z 对应 UV 纵向（中心对齐，边缘高斯柔化至透明）
        ctx.beginPath();
        ctx.ellipse(32, 32, 4.2, 21.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(7, 26, 50, 9.5, 4.5) : ctx.rect(7, 26, 50, 9.5);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(32, 12.5, 11.5, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.NoColorSpace;
        tex.needsUpdate = true;
      }
    }
    this._airShadowTexture = tex;
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const alphaAttr = new THREE.InstancedBufferAttribute(this._airShadowAlphas, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAlpha', alphaAttr);
    this._airShadowAlphaAttr = alphaAttr;

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: tex },
        uHasMap: { value: tex ? 1.0 : 0.0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying vec2 vUv;
        varying float vAlpha;
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform float uHasMap;
        varying vec2 vUv;
        varying float vAlpha;
        void main() {
          float mask = 0.0;
          if (uHasMap > 0.5) {
            mask = texture2D(uMap, vUv).a;
          } else {
            vec2 p = vUv * 2.0 - 1.0;
            float wing = exp(-dot(vec2(p.x * 1.35, (p.y + 0.05) * 4.5), vec2(p.x * 1.35, (p.y + 0.05) * 4.5)));
            float fuse = exp(-dot(vec2(p.x * 5.2, p.y * 1.45), vec2(p.x * 5.2, p.y * 1.45)));
            mask = clamp(max(wing, fuse), 0.0, 1.0);
          }
          float edgeFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x)
            * smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
          float alpha = mask * edgeFade * vAlpha;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(0.05, 0.06, 0.08, alpha);
        }
      `,
    });

    const mesh = new THREE.InstancedMesh(geo, mat, 16);
    mesh.name = 'fixed_wing_ground_shadow_1dc';
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 2;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.airGroundShadowMesh = mesh;
    this.airShadowRoot.add(mesh);
  }

  setSunDirection(dirVec) {
    if (!dirVec) return;
    const x = Number(dirVec.x);
    const y = Number(dirVec.y);
    const z = Number(dirVec.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    const len = Math.hypot(x, y, z);
    if (len > 1e-4) {
      this._sunDir.set(x / len, y / len, z / len);
    }
  }

  _updateFixedWingGroundShadows() {
    const mesh = this.airGroundShadowMesh;
    if (!mesh) return;
    let cnt = 0;
    const sunY = Math.max(0.35, this._sunDir.y);
    const dirOverY_X = this._sunDir.x / sunY;
    const dirOverY_Z = this._sunDir.z / sunY;

    for (let i = 0; i < this.heroUnits.length && cnt < 16; i += 1) {
      const u = this.heroUnits[i];
      if (!u || u.role !== 'fixed_wing' || u.alive === false || u.evacuated || !u.node?.visible) continue;
      const pos = u.node.position;
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) continue;
      const groundUnder = safeTerrainHeightAt(this.support, pos.x, pos.z, 0);
      const agl = Math.max(0, pos.y - groundUnder);
      const sx = pos.x - agl * dirOverY_X;
      const sz = pos.z - agl * dirOverY_Z;
      const sy = safeTerrainHeightAt(this.support, sx, sz, groundUnder) + 0.14;
      if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) continue;

      const size = u.fixedWingController?.getUnitState?.(u)?.spec?.size || u.fixedWingSpec?.size;
      const wingSpan = Number(size?.[0]) || 17.6;
      const fuselageLen = Number(size?.[2]) || 16.2;

      const hT = Math.max(0, Math.min(1, (agl - 50) / 370));
      const altScale = 1.0 + 0.45 * hT;
      const alpha = 0.42 - 0.30 * hT;
      const rollRad = (Number(u.flightAttitude?.bankDeg) || 0) * (Math.PI / 180);
      const rollSpanScale = Math.max(0.38, Math.abs(Math.cos(rollRad)));

      this._airShadowPos.set(sx, sy, sz);
      this._airShadowQuat.setFromAxisAngle(this._airShadowUp, u.node.rotation?.y || 0);
      this._airShadowScale.set(wingSpan * altScale * rollSpanScale, 1, fuselageLen * altScale);
      this._airShadowMat4.compose(this._airShadowPos, this._airShadowQuat, this._airShadowScale);
      mesh.setMatrixAt(cnt, this._airShadowMat4);
      this._airShadowAlphas[cnt] = alpha;
      cnt += 1;
    }

    mesh.count = cnt;
    mesh.visible = cnt > 0;
    if (cnt > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      if (this._airShadowAlphaAttr) this._airShadowAlphaAttr.needsUpdate = true;
    }
  }

  getAirShadowStats() {
    const m = this.airGroundShadowMesh;
    return {
      activeCount: m ? m.count : 0,
      drawCalls: (m && m.visible && m.count > 0) ? 1 : 0,
      maxCapacity: 16,
    };
  }

  async _ensureVehicleCatalog() {
    if (this._catalogBySlug.size >= 120) return this._catalogBySlug;
    if (!this._catalogPromise) {
      this._catalogPromise = (async () => {
        try {
          const [baseRes, v2Res] = await Promise.allSettled([
            fetch('/v0/基线凭证.json', { cache: 'no-store' }),
            fetch('/v2/编译汇总.json', { cache: 'no-store' }),
          ]);
          if (baseRes.status === 'fulfilled' && baseRes.value.ok) {
            const data = await baseRes.value.json();
            for (const rec of data.vehicles || []) {
              if (rec?.slug) {
                const slotCounts = rec.original_stats?.slot_counts || {};
                const baseSlots = Object.keys(slotCounts).length ? Object.keys(slotCounts) : ['hull'];
                this._catalogBySlug.set(rec.slug, {
                  ...rec,
                  name: resolveVehicleDisplayName(rec),
                  slots: rec.slots || baseSlots,
                });
              }
            }
          }
          if (v2Res.status === 'fulfilled' && v2Res.value.ok) {
            const v2Data = await v2Res.value.json();
            for (const rec of v2Data.vehicles || []) {
              if (rec?.slug) {
                const prev = this._catalogBySlug.get(rec.slug) || {};
                this._catalogBySlug.set(rec.slug, {
                  ...prev,
                  ...rec,
                  name: resolveVehicleDisplayName({ slug: rec.slug, name: prev.name || rec.name || rec.slug }),
                  category: prev.category || (rec.role === 'ground' ? 'ground' : 'air'),
                  slots: Array.isArray(rec.slots) && rec.slots.length ? rec.slots : (prev.slots || ['hull']),
                });
              }
            }
          }
        } catch {
          // 离线或无目录时依靠 slug 启发式分类
        }
        return this._catalogBySlug;
      })();
    }
    return this._catalogPromise;
  }

  async getVehicleCatalog() {
    await this._ensureVehicleCatalog();
    const list = [];
    for (const rec of this._catalogBySlug.values()) {
      const arch = resolveVehicleArchetype(rec);
      const deployCat = resolveDeployCategory({ ...rec, ...arch });
      const { shortModel, fullModel } = formatVehicleModelDesignation(rec.slug, rec.name || rec.slug);
      list.push({
        slug: rec.slug,
        name: shortModel,
        shortModel,
        fullModel,
        role: arch.role,
        iconKind: arch.iconKind,
        channel: arch.channel,
        cat: arch.cat,
        deployCategory: deployCat,
        label: arch.label,
        slots: Array.isArray(rec.slots) && rec.slots.length ? rec.slots : ['hull'],
      });
    }
    return list;
  }

  _refreshSameSlugDisplayNames() {
    const formatted = formatUnitDisplayNames(this.heroUnits);
    const byId = new Map(formatted.map(it => [it.id, it]));
    for (const u of this.heroUnits) {
      const info = byId.get(u.id);
      if (!info) continue;
      u.modelCode = info.shortModel;
      u.fullModelName = info.fullModel;
      u.shortName = info.displayName;
      u.name = info.displayName;
      if (u.titleSpan) u.titleSpan.textContent = info.displayName;
    }
  }

  getDeployQuotaSummary() {
    return computeDeployQuotaSummary(this.heroUnits);
  }

  clearDeployCategory(categoryKey = 'all') {
    const normCat = normalizeDeployCategoryKey(categoryKey);
    const toRemove = this.heroUnits.filter(u => normCat === 'all' || resolveDeployCategory(u) === normCat);
    let clearedWrecksCount = 0;
    if (normCat === 'all') {
      clearedWrecksCount = this.wreckUnits.length;
      this._clearGroundProjectiles();
      this._clearAllWrecks();
    }
    if (!toRemove.length) {
      return {
        ok: true,
        category: normCat,
        removedCount: 0,
        clearedWrecksCount,
        heroCount: this.heroUnits.length,
        quota: this.getDeployQuotaSummary(),
      };
    }
    const removeIds = new Set(toRemove.map(u => u.id));
    for (const u of toRemove) {
      this._unregisterUnitFromHordeCombat(u);
      this._disposeHeroUnitResources(u);
      this.selectedIds.delete(u.id);
    }
    this.heroUnits = this.heroUnits.filter(u => !removeIds.has(u.id));
    this._refreshSameSlugDisplayNames();
    if (this.hoveredUnitId && removeIds.has(this.hoveredUnitId)) {
      this.hoveredUnitId = null;
    }
    if (!this.selectedUnitId || removeIds.has(this.selectedUnitId)) {
      this.selectedUnitId = this.selectedIds.values().next().value || this.heroUnits[0]?.id || null;
    }
    if (this.selectedUnitId && this.selectedIds.size === 0) {
      this.selectedIds.add(this.selectedUnitId);
    }
    this.onRosterChanged?.({
      action: 'clearCategory',
      category: normCat,
      removedCount: toRemove.length,
      ids: [...this.selectedIds],
    });
    return {
      ok: true,
      category: normCat,
      removedCount: toRemove.length,
      heroCount: this.heroUnits.length,
      selectedIds: [...this.selectedIds],
      quota: this.getDeployQuotaSummary(),
    };
  }

  async _loadScvvehVehicleAsset(slug) {
    if (!this.renderer) return null;
    if (this._catalogBySlug.size > 0 && !this._catalogBySlug.has(slug)) {
      return null;
    }
    if (!this._vehicleStreamLoader) {
      this._vehicleStreamLoader = new ProceduralVehicleLoader(this.renderer, {
        mode: 'archive',
        archiveBaseUrl: '/v3',
        baseUrl: '/v2',
        stylePreset: 'miniature_sand',
        envMap: this.vehicleEnvMap,
        width: this._renderResolution.width,
        height: this._renderResolution.height,
      });
    }
    await this._vehicleStreamLoader.loadIndex();
    await this._vehicleStreamLoader.ensureFarBase();
    const [parsed, meta] = await Promise.all([
      this._vehicleStreamLoader.loadVehicleLod(slug, 0),
      this._vehicleStreamLoader.loadVehicleMeta(slug).catch(() => null),
    ]);
    return parsed?.scene ? { parsed, meta } : null;
  }

  async loadVehicleTemplateAsset(slug, lod = 1) {
    if (!this.renderer || !slug) return null;
    if (!this._vehicleStreamLoader) {
      this._vehicleStreamLoader = new ProceduralVehicleLoader(this.renderer, {
        mode: 'archive',
        archiveBaseUrl: '/v3',
        baseUrl: '/v2',
        stylePreset: 'miniature_sand',
        envMap: this.vehicleEnvMap,
        width: this._renderResolution.width,
        height: this._renderResolution.height,
      });
    }
    await this._vehicleStreamLoader.loadIndex();
    await this._vehicleStreamLoader.ensureFarBase();
    const safeLod = Math.max(0, Math.min(2, Number(lod) || 0));
    const [parsed, meta] = await Promise.all([
      this._vehicleStreamLoader.loadVehicleLod(slug, safeLod).catch(() => this._vehicleStreamLoader.loadVehicleLod(slug, 0)),
      this._vehicleStreamLoader.loadVehicleMeta(slug).catch(() => null),
    ]);
    return parsed?.scene ? { parsed, meta } : null;
  }

  _allocateInboundLaneSlot(edge, nowSec = performance.now() * 0.001) {
    const k = String(edge || 'E');
    const prev = this._inboundLaneSlots.get(k);
    if (!prev || (nowSec - prev.lastSec) > 2.5) {
      this._inboundLaneSlots.set(k, { slot: 0, lastSec: nowSec });
      return 0;
    }
    const nextSlot = (prev.slot + 1) % 6;
    prev.slot = nextSlot;
    prev.lastSec = nowSec;
    return nextSlot;
  }

  setVehicleRenderResolution(width, height) {
    const w = Math.max(1, Number(width) || 1208);
    const h = Math.max(1, Number(height) || 680);
    this._renderResolution = { width: w, height: h };
    this._vehicleStreamLoader?.setResolution?.(w, h);
    for (const u of this.heroUnits) {
      u.node?.traverse?.(obj => {
        if (obj.userData?.isStylizedOutline) {
          obj.material?.uniforms?.uResolution?.value?.set?.(w, h);
        }
      });
    }
  }

  setVehicleEnvMap(envMap) {
    this.vehicleEnvMap = envMap || null;
    this._vehicleStreamLoader?.setEnvMap?.(this.vehicleEnvMap);
  }

  _disposeHeroUnitResources(u) {
    this.root.remove(u.node);
    u.labelEl?.remove();
    u.node.traverse(obj => {
      if (!obj.isMesh) return;
      if (u._ownsDisposables || obj.userData?.ownsGeoMat) {
        obj.geometry?.dispose?.();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && m !== this._sharedWreckMaterial) m.dispose?.();
        }
      }
    });
  }

  _computeSpawnPos(role, roleIndex) {
    if (role === 'ground') {
      const cols = 3;
      const col = roleIndex % cols;
      const row = Math.floor(roleIndex / cols);
      let sx = -38.0 + col * 16.0;
      let sz = 85.0 + row * 18.0;
      if (roleIndex > 0 && this.physics?.isPointBlocked?.(sx, sz, 5.5)) {
        sz += 16.0;
      }
      return { x: sx, z: sz, yaw: Math.PI * 0.5 };
    }
    if (role === 'helicopter') {
      return {
        x: -55.0 + roleIndex * 24.0,
        z: 102.0 + (roleIndex % 2) * 18.0,
        yaw: Math.PI * 0.5,
      };
    }
    return {
      x: -110.0 + roleIndex * 32.0,
      z: 40.0 + roleIndex * 24.0,
      yaw: Math.PI * 0.35,
    };
  }

  _allocateHeroUnitId(slug, preset = null) {
    const existingIds = new Set(this.heroUnits.map(u => u.id));
    for (let n = 1; n <= 99; n++) {
      const candidate = (preset && n === 1)
        ? preset.id
        : `${slug}_${String(n).padStart(2, '0')}`;
      if (!existingIds.has(candidate)) return candidate;
    }
    return `${slug}_${Date.now().toString(36)}`;
  }

  async _spawnSingleHeroVehicle(slug, {
    spawn,
    orbitCenter,
    orbitRadius = 85.0,
    orbitPhase = 0,
    loadRealGlb = true,
    deferRealGlbMs = 0,
  } = {}) {
    const preset = DEFAULT_HERO_PRESETS[slug] || null;
    const catalogRec = this._catalogBySlug.get(slug) || { slug, name: slug };
    const arch = resolveVehicleArchetype(catalogRec);
    const deployCategory = resolveDeployCategory({ ...catalogRec, ...arch });
    const unitId = this._allocateHeroUnitId(slug, preset);
    const designation = formatVehicleModelDesignation(slug, preset?.fullModelName || catalogRec.name || slug);
    const shortName = designation.shortModel;
    const displayName = designation.shortModel;

    const node = new THREE.Group();
    let ownsDisposables = false;
    let rig = null;
    const shouldDeferGlb = Boolean(loadRealGlb && Number(deferRealGlbMs) > 0);
    if (loadRealGlb && !shouldDeferGlb) {
      // 优先加载包含拆件枢纽（turret/barrel/main_rotor/tail_rotor/gun）的 .scvveh LOD0
      try {
        const scvveh = await this._loadScvvehVehicleAsset(slug);
        if (scvveh) {
          rig = buildVehicleRigHierarchy(scvveh.parsed, scvveh.meta, { THREE, isScvveh: true });
        }
      } catch {
        rig = null;
      }
      if (!rig && preset?.url && this.loader) {
        try {
          const gltf = await this.loader.loadAsync(preset.url);
          rig = buildVehicleRigHierarchy(gltf.scene, null, { THREE, isScvveh: true });
        } catch {
          rig = null;
        }
      }
    }
    if (!rig) {
      const fallbackMesh = this._makeFallbackVehicleMesh(arch.role, preset?.color || 0x6f7c61);
      rig = buildVehicleRigHierarchy(fallbackMesh, null, { THREE, isScvveh: false });
      ownsDisposables = true;
    }
    node.add(rig.rigBodyGroup);

    const gy = this.support.heightAt(spawn.x, spawn.z) + 0.08;
    const isAirdropLocked = Boolean(spawn?.airdropLocked);
    const startY = arch.role === 'ground'
      ? (Number.isFinite(spawn?.y) ? spawn.y : gy)
      : arch.role === 'helicopter'
        ? (Number.isFinite(spawn?.y) ? spawn.y : this.physics.queryHelicopterSafeAltitude(spawn.x, spawn.z, 1, 0).safeAltitudeY)
        : (Number.isFinite(spawn?.y) ? spawn.y : 234.0);

    node.position.set(spawn.x, startY, spawn.z);
    node.rotation.y = spawn.yaw ?? (Math.PI * 0.5);
    node.visible = this.combatMode === 'g01_vehicles' && !isAirdropLocked;
    this.root.add(node);

    const labelEl = document.createElement('div');
    labelEl.className = `ground-mark kind-${arch.iconKind}`;
    labelEl.dataset.unitId = unitId;
    labelEl.style.pointerEvents = 'auto';
    const svgEl = createSilhouetteSvg(arch.iconKind, { size: 14 });
    const titleSpan = document.createElement('span');
    titleSpan.className = 'mark-name';
    titleSpan.textContent = shortName;
    const metaSpan = document.createElement('span');
    metaSpan.className = 'mark-sub';
    metaSpan.textContent = '';
    labelEl.append(svgEl, titleSpan, metaSpan);

    labelEl.addEventListener('pointerdown', e => {
      // 仅在常规指挥态且左键点击名牌时触发选择；子模式（部署/攻地/编辑）与右键/中键透传画布
      if (e.button !== 0) return;
      if (this.hostElement?.dataset?.interactionMode && this.hostElement.dataset.interactionMode !== 'play') {
        return;
      }
      e.stopPropagation();
      if (this.onLabelPointerDown) {
        this.onLabelPointerDown(unitId, e);
      } else {
        this.setSelection([unitId], unitId);
        this.onSelectUnit?.(unitId);
      }
    });
    labelEl.addEventListener('pointerenter', () => {
      this.hoveredUnitId = unitId;
      this.onLabelHover?.(unitId);
    });
    labelEl.addEventListener('pointerleave', () => {
      if (this.hoveredUnitId === unitId) {
        this.hoveredUnitId = null;
        this.onLabelHover?.(null);
      }
    });
    this.nameplateHost.appendChild(labelEl);

    const defaultWeapons = preset?.weapons || (
      arch.role === 'ground'
        ? ['主炮高爆 24', '同轴机枪 800']
        : arch.role === 'helicopter'
          ? ['30mm 链炮 800', '空地导弹 ×8']
          : ['航炮 1000', '制导炸弹 ×4']
    );

    let boundingRadius = arch.role === 'fixed_wing' ? 11.5 : (arch.role === 'helicopter' ? 8.2 : 5.6);
    let halfWidthM = arch.role === 'fixed_wing' ? 8.8 : (arch.role === 'helicopter' ? 2.2 : 1.8);
    let halfLengthM = arch.role === 'fixed_wing' ? 8.1 : (arch.role === 'helicopter' ? 5.8 : 3.8);
    let heightM = arch.role === 'fixed_wing' ? 4.4 : (arch.role === 'helicopter' ? 3.4 : 2.6);
    try {
      const box = new THREE.Box3().setFromObject(rig.rigBodyGroup);
      if (!box.isEmpty()) {
        const sph = new THREE.Sphere();
        box.getBoundingSphere(sph);
        if (Number.isFinite(sph.radius) && sph.radius > 1.2) {
          boundingRadius = Math.max(3.5, Math.min(22.0, sph.radius));
        }
        const sz = new THREE.Vector3();
        box.getSize(sz);
        if (arch.role !== 'fixed_wing' && Number.isFinite(sz.x) && sz.x > 0.5 && Number.isFinite(sz.z) && sz.z > 0.5) {
          halfWidthM = Math.max(1.1, Math.min(4.5, sz.x * 0.5));
          halfLengthM = Math.max(2.0, Math.min(8.0, sz.z * 0.5));
          heightM = Math.max(1.6, Math.min(6.0, sz.y));
        }
      }
    } catch {
      // 保底半径与尺寸即可
    }

    const combatUnitId = ++this._nextCombatUnitId;
    const combatStats = deriveVehicleCombatStats(null, {
      slug,
      role: arch.role,
      iconKind: arch.iconKind,
      archetype: catalogRec.archetype || '',
    }, GLOBAL_BALANCE_SCALES);
    const combatWeapons = this._buildUnitCombatWeapons(arch, slug);

    const unit = {
      id: unitId,
      combatUnitId,
      slug,
      modelCode: designation.shortModel,
      fullModelName: designation.fullModel,
      archLabel: arch.label,
      archetype: catalogRec.archetype || '',
      boundingRadius,
      halfWidthM,
      halfLengthM,
      heightM,
      name: displayName,
      shortName,
      role: arch.role,
      iconKind: arch.iconKind,
      channel: arch.channel,
      cat: arch.cat,
      deployCategory,
      speed: arch.speed,
      ringRadius: arch.ringRadius,
      pickRadius: arch.pickRadius,
      weaponRangeM: preset?.weaponRangeM ?? (arch.role === 'ground' ? 160 : 220),
      color: preset?.color ?? 0x6f7c61,
      maxHp: combatStats.maxHp,
      hp: combatStats.maxHp,
      smokeHp: combatStats.smokeHp,
      fireHp: combatStats.fireHp,
      usesFuelConstraint: combatStats.usesFuelConstraint,
      canTrackedCrush: combatStats.canTrackedCrush,
      damageTier: VEHICLE_DAMAGE_TIERS.HEALTHY,
      alive: true,
      destroyed: false,
      wreck: false,
      _dmgSmokeAccSec: 0,
      _lastDamagedSec: -Infinity,
      _hordeCombatRegistered: false,
      combatWeapons,
      combatAimPoint: null,
      _combatAimScratch: { x: 0, y: 0, z: 0 },
      _lastCombatSyncX: spawn.x,
      _lastCombatSyncZ: spawn.z,
      bonus: preset?.bonus ?? 0,
      weapons: defaultWeapons,
      roe: 'free',
      groundGuard: true,
      node,
      labelEl,
      titleSpan,
      metaSpan,
      activeWep: 0,
      waypoints: [],
      wpIndex: 0,
      job: null,
      queue: [],
      targetFacing: null,
      commandStatus: { status: 'idle', reason: '', commandId: null },
      lastRejectedCommand: null,
      lastAttackGroundIntent: null,
      orbitCenter: orbitCenter || { x: spawn.x, z: spawn.z },
      orbitRadius,
      orbitPhase,
      rig,
      animState: null,
      _anim: null,
      maxRecordedY: startY,
      minObstacleClearanceM: 999.0,
      labelAnchorOffset: null,
      _ownsDisposables: ownsDisposables,
    };
    this.heroUnits.push(unit);
    if (!isAirdropLocked) {
      this._registerUnitInHordeCombat(unit);
    }
    this._refreshSameSlugDisplayNames();
    if (shouldDeferGlb) {
      this._scheduleDeferredHeroGlbUpgrade(unit, slug, preset, arch, Number(deferRealGlbMs));
    }
    return unit;
  }

  _scheduleDeferredHeroGlbUpgrade(unit, slug, preset, arch, delayMs = 90) {
    const safeDelay = Math.max(16, Number(delayMs) || 90);
    window.setTimeout(async () => {
      if (!this.heroUnits.includes(unit) || unit.destroyed || unit.evacuated) return;
      let nextRig = null;
      try {
        const scvveh = await this._loadScvvehVehicleAsset(slug);
        if (scvveh) {
          nextRig = buildVehicleRigHierarchy(scvveh.parsed, scvveh.meta, { THREE, isScvveh: true });
        }
      } catch {
        nextRig = null;
      }
      if (!nextRig && preset?.url && this.loader) {
        try {
          const gltf = await this.loader.loadAsync(preset.url);
          nextRig = buildVehicleRigHierarchy(gltf.scene, null, { THREE, isScvveh: true });
        } catch {
          nextRig = null;
        }
      }
      if (!nextRig || !this.heroUnits.includes(unit) || unit.destroyed || unit.evacuated) return;

      const oldRigGroup = unit.rig?.rigBodyGroup || null;
      if (oldRigGroup) {
        const pylonsRoot = oldRigGroup.getObjectByName?.('fixed_wing_pylons_root') || null;
        if (pylonsRoot) {
          nextRig.rigBodyGroup.add(pylonsRoot);
        }
        nextRig.rigBodyGroup.position.copy(oldRigGroup.position);
        nextRig.rigBodyGroup.rotation.copy(oldRigGroup.rotation);
        unit.node.remove(oldRigGroup);
        if (unit._ownsDisposables) {
          oldRigGroup.traverse(obj => {
            if (!obj.isMesh) return;
            obj.geometry?.dispose?.();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              if (m && m !== this._sharedWreckMaterial) m.dispose?.();
            }
          });
        }
      }
      unit.node.add(nextRig.rigBodyGroup);
      unit.rig = nextRig;
      unit._ownsDisposables = false;
      unit._anim = null;
      try {
        const box = new THREE.Box3().setFromObject(nextRig.rigBodyGroup);
        if (!box.isEmpty()) {
          const sph = new THREE.Sphere();
          box.getBoundingSphere(sph);
          if (Number.isFinite(sph.radius) && sph.radius > 1.2) {
            unit.boundingRadius = Math.max(3.5, Math.min(22.0, sph.radius));
          }
          const sz = new THREE.Vector3();
          box.getSize(sz);
          if (arch.role !== 'fixed_wing' && Number.isFinite(sz.x) && sz.x > 0.5 && Number.isFinite(sz.z) && sz.z > 0.5) {
            unit.halfWidthM = Math.max(1.1, Math.min(4.5, sz.x * 0.5));
            unit.halfLengthM = Math.max(2.0, Math.min(8.0, sz.z * 0.5));
            unit.heightM = Math.max(1.6, Math.min(6.0, sz.y));
          }
        }
      } catch {
        // 维持既有保底尺寸即可
      }
    }, safeDelay);
  }

  _findSafeDeploySpot(role, anchorX, anchorZ, { isExplicitPoint = false, excludePoints = null, minBatchSep = 12.0 } = {}) {
    const bounds = this.physics?.b3Manifest?.bounds || { minX: -4425, maxX: 4575, minZ: -4150, maxZ: 4850 };
    const margin = 20.0;
    const minSep = role === 'ground' ? 9.5 : 14.0;
    const batchSep = Math.max(minSep, Number(minBatchSep) || minSep);

    const isSpotClear = (cx, cz) => {
      if (!Number.isFinite(cx) || !Number.isFinite(cz)) return false;
      if (cx < bounds.minX + margin || cx > bounds.maxX - margin || cz < bounds.minZ + margin || cz > bounds.maxZ - margin) {
        return false;
      }
      if (role === 'ground' && this.physics?.isPointBlocked?.(cx, cz, 5.5)) {
        return false;
      }
      if (Array.isArray(excludePoints)) {
        for (let i = 0; i < excludePoints.length; i += 1) {
          const ep = excludePoints[i];
          if (!ep || !Number.isFinite(ep.x) || !Number.isFinite(ep.z)) continue;
          if (Math.hypot(cx - ep.x, cz - ep.z) < batchSep) return false;
        }
      }
      for (const u of this.heroUnits) {
        if (u.role === role) {
          const d = Math.hypot(cx - u.node.position.x, cz - u.node.position.z);
          if (d < minSep) return false;
        }
      }
      return true;
    };

    if (isSpotClear(anchorX, anchorZ)) {
      return { ok: true, x: anchorX, z: anchorZ, slid: false, offsetM: 0 };
    }

    const radii = isExplicitPoint
      ? [4, 8, 12, 16, 22, 28, 36, 45, 56]
      : [6, 12, 18, 24, 30, 36, 44, 52, 60];
    const angleSteps = 12;
    const basePhase = (this.heroUnits.length * 0.75) % (Math.PI * 2);

    for (const r of radii) {
      for (let k = 0; k < angleSteps; k++) {
        const a = basePhase + (k / angleSteps) * Math.PI * 2;
        const cx = anchorX + Math.cos(a) * r;
        const cz = anchorZ + Math.sin(a) * r;
        if (isSpotClear(cx, cz)) {
          return { ok: true, x: cx, z: cz, slid: true, offsetM: r };
        }
      }
    }

    if (isExplicitPoint) {
      return { ok: false, reason: '目标落点及周边 28m 均位于障碍、水域或陡坡内' };
    }
    return { ok: true, x: anchorX + 14.0, z: anchorZ + 14.0, slid: true, offsetM: 20 };
  }

  /**
   * 公开安全落点校算接口：供单机多车沿航线一字排布或快投锚点预先逐点避障且互避同批前序点。
   */
  resolveSafeDeployPoint(role, anchorX, anchorZ, opts = {}) {
    return this._findSafeDeploySpot(role, anchorX, anchorZ, opts);
  }

  async deployVehicle(slug, worldPos = null, { autoSelect = true, loadRealGlb = true, deferRealGlbMs = 0, centerHint = null, inboundMode = null, facingYaw = null, excludePoints = null, inboundInfo = null, skipSafeSpotSearch = false } = {}) {
    if (!slug) return { ok: false, reason: '未指定载具型号 slug' };
    if (this.combatMode !== 'g01_vehicles') {
      this.setLoadMode('g01_vehicles');
    }

    await this._ensureVehicleCatalog();
    const catalogRec = this._catalogBySlug.get(slug) || { slug, name: slug };
    const arch = resolveVehicleArchetype(catalogRec);
    const deployCat = resolveDeployCategory({ ...catalogRec, ...arch });
    const quotaSummary = this.getDeployQuotaSummary();
    const catQuota = quotaSummary.categories[deployCat];

    if (catQuota && catQuota.full) {
      return {
        ok: false,
        category: deployCat,
        reason: `【${catQuota.label}】类别已达部署上限 (${catQuota.count} / ${catQuota.max})，可继续部署其他未满类别`,
        quota: quotaSummary,
      };
    }
    if (this.heroUnits.length >= MAX_HERO_UNITS) {
      return {
        ok: false,
        category: deployCat,
        reason: `场内载具总数已达上限 (${MAX_HERO_UNITS} / ${MAX_HERO_UNITS})`,
        quota: quotaSummary,
      };
    }

    const isExplicitPoint = Boolean(worldPos && Number.isFinite(worldPos.x) && Number.isFinite(worldPos.z));
    const primaryUnit = this.heroUnits.find(u => u.id === this.selectedUnitId) || this.heroUnits[0];
    const ax = isExplicitPoint
      ? worldPos.x
      : Number.isFinite(centerHint?.x)
        ? centerHint.x
        : (primaryUnit?.node?.position?.x ?? -20.0);
    const az = isExplicitPoint
      ? worldPos.z
      : Number.isFinite(centerHint?.z)
        ? centerHint.z
        : (primaryUnit?.node?.position?.z ?? 85.0);

    const spot = skipSafeSpotSearch && isExplicitPoint
      ? { ok: true, x: ax, z: az, slid: false, offsetM: 0 }
      : this._findSafeDeploySpot(arch.role, ax, az, { isExplicitPoint, excludePoints });
    if (!spot.ok) {
      return { ok: false, reason: spot.reason };
    }

    const resolvedInbound = String(inboundMode || 'instant');
    const nowSec = performance.now() * 0.001;
    const mapBounds = this.physics?.b3Manifest?.bounds || DEFAULT_BATTLEFIELD_BOUNDS;
    const targetGy = this.support.heightAt(spot.x, spot.z) || 0;
    const yawFacing = Number.isFinite(facingYaw) ? facingYaw : null;

    const fwSpec = arch.role === 'fixed_wing' ? getFixedWingSpec(slug) : null;
    const orbitRadius = arch.role === 'fixed_wing'
      ? (fwSpec?.flightProfile?.orbitRadiusM || 150.0)
      : 150.0;
    const planeCount = this.heroUnits.filter(u => u.role === 'fixed_wing').length;
    const orbitPhase = (planeCount * 1.4) % (Math.PI * 2);
    const orbitCenter = { x: spot.x, z: spot.z };

    let spawn = null;
    let inboundEntry = null;
    let heliInbound = null;
    let airdropInbound = null;

    if (arch.role === 'fixed_wing' && resolvedInbound === 'edge') {
      const fwInboundSpeed = resolveFixedWingInboundSpeedMps(fwSpec);
      const edgeInfo = computeNearestEdgeInbound(spot.x, spot.z, mapBounds, {
        kind: 'fixed_wing',
        customYaw: yawFacing,
        cruiseSpeedMps: fwInboundSpeed,
      });
      const laneSlot = this._allocateInboundLaneSlot(edgeInfo.edge, nowSec);
      const slotted = computeNearestEdgeInbound(spot.x, spot.z, mapBounds, {
        kind: 'fixed_wing',
        laneSlot,
        customYaw: yawFacing,
        cruiseSpeedMps: fwInboundSpeed,
      });
      const tangent = computeOrbitTangentEntry(slotted.spawnX, slotted.spawnZ, orbitCenter.x, orbitCenter.z, orbitRadius, true);
      inboundEntry = {
        ...slotted,
        ...tangent,
      };
      spawn = {
        x: slotted.spawnX,
        z: slotted.spawnZ,
        yaw: tangent.approachYaw,
      };
    } else if (arch.role === 'fixed_wing') {
      spawn = {
        x: orbitCenter.x + Math.cos(orbitPhase) * orbitRadius,
        z: orbitCenter.z + Math.sin(orbitPhase) * orbitRadius,
        yaw: Math.atan2(-Math.sin(orbitPhase), Math.cos(orbitPhase)),
      };
    } else if (arch.role === 'helicopter' && resolvedInbound === 'edge') {
      const edgeInfo = computeNearestEdgeInbound(spot.x, spot.z, mapBounds, { kind: 'helicopter', cruiseSpeedMps: 72 });
      const laneSlot = this._allocateInboundLaneSlot(edgeInfo.edge, nowSec);
      heliInbound = computeNearestEdgeInbound(spot.x, spot.z, mapBounds, { kind: 'helicopter', laneSlot, cruiseSpeedMps: 72 });
      const spawnGy = this.support.heightAt(heliInbound.spawnX, heliInbound.spawnZ) || targetGy;
      spawn = {
        x: heliInbound.spawnX,
        y: spawnGy + 48.0 + (heliInbound.altOffsetM || 0),
        z: heliInbound.spawnZ,
        yaw: heliInbound.entryYaw,
      };
    } else if (arch.role === 'ground' && resolvedInbound === 'airdrop') {
      const dropSpec = resolveAirdropPayloadQuota({ slug, iconKind: arch.iconKind, deployCategory: deployCat });
      const dropInfo = inboundInfo || computeNearestEdgeInbound(spot.x, spot.z, mapBounds, {
        kind: 'airdrop',
        customYaw: yawFacing,
        cruiseSpeedMps: dropSpec.cruiseSpeedMps,
        dropSpeedMps: dropSpec.dropSpeedMps,
        decelDistM: dropSpec.decelDistM,
        leadDistM: dropSpec.leadDistM,
        dropAltM: dropSpec.dropAltM,
        drogueSec: AIRDROP_DROGUE_SEC,
        descentSpeedMps: dropSpec.descentSpeedMps || AIRDROP_DESCENT_SPEED_MPS,
        fireAltM: dropSpec.fireAltM,
      });
      airdropInbound = dropInfo;
      spawn = {
        x: spot.x,
        y: targetGy,
        z: spot.z,
        yaw: yawFacing ?? dropInfo.entryYaw,
        airdropLocked: true,
      };
    } else {
      spawn = {
        x: spot.x,
        z: spot.z,
        yaw: yawFacing ?? (Math.PI * 0.5),
      };
    }

    const unit = await this._spawnSingleHeroVehicle(slug, {
      spawn,
      orbitCenter,
      orbitRadius,
      orbitPhase: inboundEntry ? inboundEntry.tangentPhase : orbitPhase,
      loadRealGlb,
      deferRealGlbMs,
    });

    if (airdropInbound) {
      unit.deployInbound = {
        kind: 'airdrop',
        phase: 'inbound',
        locked: true,
        edge: airdropInbound.edge,
        edgeLabel: airdropInbound.edgeLabel,
        etaSec: airdropInbound.etaSec,
        remainSec: airdropInbound.etaSec,
        targetX: spot.x,
        targetY: targetGy,
        targetZ: spot.z,
        facingYaw: yawFacing ?? airdropInbound.entryYaw,
        inboundInfo: airdropInbound,
      };
      if (unit.labelEl) unit.labelEl.style.display = 'none';
      if (unit._lblCache) unit._lblCache.visible = false;
    } else if (heliInbound) {
      unit.deployInbound = {
        kind: 'heli_edge',
        phase: 'approach',
        locked: false,
        edge: heliInbound.edge,
        edgeLabel: heliInbound.edgeLabel,
        etaSec: heliInbound.etaSec,
        remainSec: heliInbound.etaSec,
        targetX: spot.x,
        targetZ: spot.z,
      };
      unit._inboundBoostSpeed = 72;
      unit.waypoints = [new THREE.Vector3(spot.x, targetGy + 30.0, spot.z)];
      unit.wpIndex = 0;
      unit.targetFacing = yawFacing ?? heliInbound.entryYaw;
      unit.job = { type: 'move', point: { x: spot.x, z: spot.z }, inbound: true };
    } else if (inboundEntry) {
      unit._pendingInboundEntry = inboundEntry;
      unit.deployInbound = {
        kind: 'fixed_wing_edge',
        phase: 'approach',
        locked: false,
        edge: inboundEntry.edge,
        edgeLabel: inboundEntry.edgeLabel,
        etaSec: inboundEntry.etaSec,
        remainSec: inboundEntry.etaSec,
        targetX: orbitCenter.x,
        targetZ: orbitCenter.z,
      };
    }

    stepVehicleAnimations([unit], {
      dt: 0.016,
      nowSec,
      support: this.support,
    });

    if (autoSelect && !unit.deployInbound?.locked) {
      this.setSelection([unit.id], unit.id);
    }
    this.onRosterChanged?.({
      action: 'deploy',
      unit,
      unitId: unit.id,
      ids: [...this.selectedIds],
    });

    return {
      ok: true,
      unitId: unit.id,
      slug: unit.slug,
      name: unit.name,
      shortName: unit.shortName,
      role: unit.role,
      iconKind: unit.iconKind,
      channel: unit.channel,
      deployCategory: unit.deployCategory,
      position: [unit.node.position.x, unit.node.position.y, unit.node.position.z],
      slid: Boolean(spot.slid),
      offsetM: spot.offsetM || 0,
      heroCount: this.heroUnits.length,
      quota: this.getDeployQuotaSummary(),
      inbound: unit.deployInbound ? { ...unit.deployInbound } : null,
      inboundEntry,
    };
  }

  /**
   * 供 SCAV-73 运输机尾舱释出货盘瞬间挂载真实地面载具 3D 节点，开始伞降视觉演出。
   */
  attachAirdropPayload(unitId) {
    const unit = this.heroUnits.find(u => u.id === unitId);
    if (!unit || !unit.node) return null;
    if (unit.deployInbound) {
      unit.deployInbound.phase = 'descending';
    }
    unit.node.visible = this.combatMode === 'g01_vehicles';
    return {
      unit,
      node: unit.node,
      targetX: unit.deployInbound?.targetX ?? unit.node.position.x,
      targetY: unit.deployInbound?.targetY ?? (this.support.heightAt(unit.node.position.x, unit.node.position.z) || 0),
      targetZ: unit.deployInbound?.targetZ ?? unit.node.position.z,
      facingYaw: unit.deployInbound?.facingYaw ?? unit.node.rotation.y,
    };
  }

  /**
   * 供 SCAV-73 空投触地瞬间移交地面载具：贴地对齐预设朝向、清零倾斜角并解除锁定正式参战。
   */
  completeAirdropUnit(unitId, landingPos = null, landingYaw = null) {
    const unit = this.heroUnits.find(u => u.id === unitId);
    if (!unit) return false;
    if (unit.node && unit.node.parent !== this.root) {
      this.root.add(unit.node);
    }
    const tx = Number.isFinite(landingPos?.x) ? landingPos.x : (unit.deployInbound?.targetX ?? unit.node.position.x);
    const tz = Number.isFinite(landingPos?.z) ? landingPos.z : (unit.deployInbound?.targetZ ?? unit.node.position.z);
    const gy = this.support.heightAt(tx, tz) || 0;
    const yaw = Number.isFinite(landingYaw) ? landingYaw : (Number.isFinite(unit.deployInbound?.facingYaw) ? unit.deployInbound.facingYaw : unit.node.rotation.y);
    if (unit.node) {
      unit.node.visible = this.combatMode === 'g01_vehicles';
      unit.node.position.set(tx, gy, tz);
      unit.node.rotation.set(0, yaw, 0);
    }
    if (unit.rig?.rigBodyGroup) {
      unit.rig.rigBodyGroup.rotation.set(0, 0, 0);
    }
    unit.deployInbound = null;
    unit._anim = null;
    unit._lastCombatSyncX = tx;
    unit._lastCombatSyncZ = tz;
    if (unit.combatUnitId && this._hordeCombat && !this._hordeCombat.getVehicleState(unit.combatUnitId)) {
      this._registerUnitInHordeCombat(unit);
    }
    this.onRosterChanged?.({
      action: 'deploy_arrived',
      unit,
      unitId: unit.id,
      ids: [...this.selectedIds],
    });
    return true;
  }

  retreatUnitWithRefund(unitId) {
    const targetId = unitId || this.selectedUnitId;
    if (!targetId) return { ok: false, blocked: true, refund: 0, reason: '当前未选中任何可撤离载具' };
    const unit = this.heroUnits.find(u => u.id === targetId);
    if (!unit) return { ok: false, blocked: true, refund: 0, reason: `未找到载具 ${targetId}` };
    if (unit.destroyed || unit.alive === false || (Number.isFinite(Number(unit.hp)) && Number(unit.hp) <= 0)) {
      return { ok: false, blocked: true, refund: 0, freightRefund: 0, reason: '单位已战损毁伤，不可撤离退费' };
    }
    const refundRes = this.economyRunner?.refundRetreatedUnit(unit) || {
      ok: true,
      refund: 0,
      freightRefund: 0,
      balance: 0,
    };
    const remRes = this.removeVehicle(targetId);
    return {
      ...remRes,
      refund: refundRes.refund || 0,
      freightRefund: 0,
      balance: refundRes.balance ?? this.economyRunner?.getSnapshot()?.balance ?? 0,
    };
  }

  getEconomyRunner() {
    return this.economyRunner;
  }

  getEconomySnapshot() {
    return this.economyRunner ? this.economyRunner.getSnapshot(this.heroUnits) : null;
  }

  setAirdropCountProvider(fn) {
    this._airdropCountProvider = typeof fn === 'function' ? fn : null;
  }

  recordZoneCapture(zoneId) {
    return this.economyRunner ? this.economyRunner.onZoneCaptured(zoneId) : null;
  }

  applyEconomySandbox(action, payload = {}) {
    return this.economyRunner ? this.economyRunner.applySandbox(action, payload) : null;
  }

  subscribeEconomy(fn) {
    return this.economyRunner ? this.economyRunner.subscribe(fn) : () => {};
  }

  removeVehicle(unitId) {
    const targetId = unitId || this.selectedUnitId;
    if (!targetId) return { ok: false, reason: '当前未选中任何可移除载具' };
    const idx = this.heroUnits.findIndex(u => u.id === targetId);
    if (idx === -1) return { ok: false, reason: `未找到载具 ${targetId}` };

    const [removed] = this.heroUnits.splice(idx, 1);
    this._unregisterUnitFromHordeCombat(removed);
    this._disposeHeroUnitResources(removed);
    this._refreshSameSlugDisplayNames();
    this.selectedIds.delete(targetId);
    if (this.hoveredUnitId === targetId) {
      this.hoveredUnitId = null;
    }
    if (this.selectedUnitId === targetId) {
      this.selectedUnitId = this.selectedIds.values().next().value || this.heroUnits[0]?.id || null;
    }
    if (this.selectedUnitId && this.selectedIds.size === 0) {
      this.selectedIds.add(this.selectedUnitId);
    }

    this.onRosterChanged?.({
      action: 'remove',
      removedId: targetId,
      removedName: removed.shortName || removed.name,
      ids: [...this.selectedIds],
    });

    return {
      ok: true,
      removedId: targetId,
      removedName: removed.shortName || removed.name,
      heroCount: this.heroUnits.length,
      selectedIds: [...this.selectedIds],
    };
  }

  async resetDefaultRoster(loadRealGlb = true) {
    await this.initHeroVehicles(loadRealGlb, ['US_M1A2', 'US_AH64D', 'US_A10']);
    this.onRosterChanged?.({
      action: 'reset',
      ids: [...this.selectedIds],
    });
    return {
      ok: true,
      heroCount: this.heroUnits.length,
      ids: this.heroUnits.map(u => u.id),
      selectedIds: [...this.selectedIds],
    };
  }

  clearAllHeroVehicles() {
    this._clearGroundProjectiles();
    this._clearAllWrecks();
    for (const u of this.heroUnits) {
      this._unregisterUnitFromHordeCombat(u);
      this._disposeHeroUnitResources(u);
    }
    this.heroUnits = [];
    this.selectedUnitId = null;
    this.selectedIds = new Set();
    if (this.fogOfWar) {
      this.fogOfWar.update({
        units: this._getActiveFogUnits(),
        nowSec: this._fogLastNowSec,
        force: true,
      });
    }
    this.onRosterChanged?.({
      action: 'clear',
      ids: [],
    });
    return { ok: true, heroCount: 0, ids: [], selectedIds: [] };
  }

  async initHeroVehicles(loadRealGlb = true, rosterSlugsOverride = null) {
    this._clearGroundProjectiles();
    this._clearAllWrecks();
    for (const u of this.heroUnits) {
      this._unregisterUnitFromHordeCombat(u);
      this._disposeHeroUnitResources(u);
    }
    this.heroUnits = [];

    // 显式传入空数组 [] 表示合法 0 载具冷启（用于 /horde-lab 无载具尸群实验室）
    if (Array.isArray(rosterSlugsOverride) && rosterSlugsOverride.length === 0) {
      this.selectedUnitId = null;
      this.selectedIds = new Set();
      return;
    }

    const rawSlugs = (Array.isArray(rosterSlugsOverride) && rosterSlugsOverride.length > 0
      ? rosterSlugsOverride
      : readStoredRosterSlugs()).slice(0, MAX_HERO_UNITS);
    const slugs = rawSlugs
      .map(s => String(s ?? '').trim())
      .filter(s => /^[A-Za-z0-9_-]{1,64}$/.test(s));
    if (slugs.length === 0) slugs.push('US_M1A2', 'US_AH64D', 'US_A10');

    const hasCustomSlug = slugs.some(s => !DEFAULT_HERO_PRESETS[s]);
    if (hasCustomSlug) {
      await this._ensureVehicleCatalog();
    }

    const roleCounters = { ground: 0, helicopter: 0, fixed_wing: 0 };

    for (const slug of slugs) {
      const catalogRec = this._catalogBySlug.get(slug) || { slug, name: slug };
      const arch = resolveVehicleArchetype(catalogRec);
      const roleIdx = roleCounters[arch.role]++;
      const orbitCenter = { x: -40.0 + roleIdx * 36.0, z: 85.0 + roleIdx * 24.0 };
      const orbitRadius = 85.0;
      const orbitPhase = roleIdx * 1.4;
      const spawn = arch.role === 'fixed_wing'
        ? {
          x: orbitCenter.x + Math.cos(orbitPhase) * orbitRadius,
          z: orbitCenter.z + Math.sin(orbitPhase) * orbitRadius,
          yaw: Math.atan2(-Math.sin(orbitPhase), Math.cos(orbitPhase)),
        }
        : this._computeSpawnPos(arch.role, roleIdx);

      await this._spawnSingleHeroVehicle(slug, {
        spawn,
        orbitCenter,
        orbitRadius,
        orbitPhase,
        loadRealGlb,
      });
    }

    const firstId = this.heroUnits[0]?.id || null;
    this.selectedUnitId = firstId;
    this.selectedIds = firstId ? new Set([firstId]) : new Set();
    stepVehicleAnimations(this.heroUnits, { dt: 0.016, nowSec: 0, support: this.support });
  }

  _makeFallbackVehicleMesh(role, colorHex) {
    const grp = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.65, metalness: 0.25 });
    if (role === 'ground') {
      const hull = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.3, 7.8), mat);
      hull.position.y = 0.7;
      const turret = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.9, 3.8), mat);
      turret.position.set(0, 1.65, -0.3);
      grp.add(hull, turret);
    } else if (role === 'helicopter') {
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.0, 11.5), mat);
      body.position.y = 1.2;
      const rotor = new THREE.Mesh(new THREE.BoxGeometry(12.5, 0.12, 0.6), mat);
      rotor.position.y = 2.5;
      grp.add(body, rotor);
    } else {
      const fuselage = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.8, 15.5), mat);
      const wing = new THREE.Mesh(new THREE.BoxGeometry(17.0, 0.25, 2.8), mat);
      grp.add(fuselage, wing);
    }
    return grp;
  }

  _buildPlanningEnv() {
    const bounds = this.physics?.b3Manifest?.bounds || undefined;
    return {
      bounds,
      querySupport: (x, z) => this.support.query(x, z),
      isPointBlocked: (x, z, clearance = 5.5) => this.physics.isPointBlocked(x, z, clearance),
      findGroundPath: (sx, sz, gx, gz, clearance = 5.5) => this.physics.findLocalPath4m(sx, sz, gx, gz, clearance),
      buildHeliProfile: (sx, sz, gx, gz) => this.physics.buildHelicopterFlightProfile(sx, sz, gx, gz, 36),
    };
  }

  _applyWaypointsToUnit(unit, rawWaypoints) {
    unit.waypoints = (rawWaypoints || []).map(p => (
      Array.isArray(p)
        ? new THREE.Vector3(p[0], p[1], p[2])
        : new THREE.Vector3(p.x, p.y ?? 0, p.z)
    ));
    unit.wpIndex = 0;
    if (unit.role === 'helicopter') {
      unit.maxRecordedY = unit.node.position.y;
    }
  }

  setSelection(ids, primaryId = null) {
    const allowed = new Set(this.heroUnits.map(u => u.id));
    this.selectedIds = new Set((ids || []).filter(id => allowed.has(id)));
    this.selectedUnitId = (primaryId && this.selectedIds.has(primaryId))
      ? primaryId
      : (this.selectedIds.values().next().value || null);
  }

  setHoveredUnit(unitId) {
    this.hoveredUnitId = unitId || null;
  }

  setChannelFilter(filter) {
    this.channelFilter = filter || 'all';
  }

  /** 纯只读指令预览计划（CQS Query）。 */
  planCommand(ids, command, append = false) {
    return planFleetCommand({
      units: this.heroUnits,
      ids,
      command,
      append,
      env: this._buildPlanningEnv(),
    });
  }

  /** 执行调度指令（支持覆盖/追加多段队列、朝向设置与不可达拒收保原任务）。 */
  dispatchCommand(ids, command, append = false, plannedRows = null) {
    // 若旋翼在四向边缘进场中途收到新指挥命令，平滑解除进场加速模式并按正常巡航转向新目标
    if (Array.isArray(ids) && command?.type !== 'stop') {
      for (const id of ids) {
        const u = this.heroUnits.find(it => it.id === id);
        if (u && u.deployInbound?.kind === 'heli_edge') {
          u.deployInbound = null;
          u._inboundBoostSpeed = 0;
        }
      }
    }
    const res = dispatchFleetCommand({
      units: this.heroUnits,
      ids,
      command,
      append,
      env: this._buildPlanningEnv(),
      runId: this.runId,
      serial: ++this.commandSerial,
      applyWaypoints: (unit, waypoints) => this._applyWaypointsToUnit(unit, waypoints),
      plannedRows,
    });
    this.lastCommandResult = res;
    return res;
  }

  /**
   * 停止指定单位并清空任务队列（地面停车、旋翼悬停、固定翼在原地空域盘旋）。
   */
  cancelUnits(ids) {
    const stopped = cancelFleetUnits({ units: this.heroUnits, ids });
    if (stopped.length > 0) {
      for (let i = 0; i < this.heroUnits.length; i++) {
        const u = this.heroUnits[i];
        if (u && stopped.includes(u.id)) u._stopCommandSeq = (u._stopCommandSeq || 0) + 1;
      }
    }
    return stopped;
  }

  stopUnit(unitId) {
    const stopped = this.cancelUnits([unitId]);
    return stopped.length > 0;
  }

  damageUnit(unitId, delta = 5) {
    const unit = this.heroUnits.find(u => u.id === unitId);
    if (!unit || !unit.alive || unit.destroyed) return null;
    const dmg = Number(delta);
    if (!Number.isFinite(dmg) || dmg <= 0) return unit.hp;
    if (this._hordeCombat && unit.combatUnitId) {
      if (!this._hordeCombat.getVehicleState(unit.combatUnitId)) {
        this._registerUnitInHordeCombat(unit);
      }
      const applied = this._hordeCombat.applyVehicleDamage(unit.combatUnitId, dmg);
      if (applied) {
        unit._lastDamagedSec = this._fogLastNowSec;
        const vs = this._hordeCombat.getVehicleState(unit.combatUnitId);
        if (vs) {
          unit.hp = vs.hp;
          unit.damageTier = vs.damageTier;
        }
        this._drainHordeCombatEvents(this._fogLastNowSec);
        return unit.hp;
      }
    }
    unit._lastDamagedSec = this._fogLastNowSec;
    const nextHp = Math.max(0, (unit.hp ?? unit.maxHp ?? 20) - dmg);
    unit.hp = nextHp;
    if (nextHp <= 0) {
      unit.damageTier = VEHICLE_DAMAGE_TIERS.DESTROYED;
      this._handleUnitDestroyed(unit, this._fogLastNowSec);
    } else if (nextHp < unit.fireHp) {
      unit.damageTier = VEHICLE_DAMAGE_TIERS.FIRE;
    } else if (nextHp < unit.smokeHp) {
      unit.damageTier = VEHICLE_DAMAGE_TIERS.SMOKE;
    } else {
      unit.damageTier = VEHICLE_DAMAGE_TIERS.HEALTHY;
    }
    return unit.hp;
  }

  /**
   * 兼容既有自动化脚本的便捷单车移动入口。
   */
  issueMoveCommand(unitId, targetX, targetZ) {
    const unit = this.heroUnits.find(u => u.id === unitId) || this.heroUnits[0];
    if (!unit) return null;

    const sx = unit.node.position.x;
    const sz = unit.node.position.z;

    if (unit.role === 'ground') {
      const nav = this.physics.findLocalPath4m(sx, sz, targetX, targetZ, 5.5);
      this._applyWaypointsToUnit(unit, nav.waypoints);
      unit.job = { type: 'move', point: { x: targetX, z: targetZ } };
      unit.queue = [];
      unit.targetFacing = null;
      unit.commandStatus = { status: 'moving', reason: '' };
      return {
        unitId: unit.id,
        role: unit.role,
        found: nav.found,
        waypoints: nav.waypoints,
      };
    }
    if (unit.role === 'helicopter') {
      const profile = this.physics.buildHelicopterFlightProfile(sx, sz, targetX, targetZ, 36);
      this._applyWaypointsToUnit(unit, profile);
      unit.job = { type: 'move', point: { x: targetX, z: targetZ } };
      unit.queue = [];
      unit.targetFacing = null;
      unit.commandStatus = { status: 'moving', reason: '' };
      return {
        unitId: unit.id,
        role: unit.role,
        found: true,
        waypoints: profile,
        maxAltitudeY: Math.max(...profile.map(p => p[1])),
      };
    }
    const wp = [[targetX, 234.0, targetZ]];
    this._applyWaypointsToUnit(unit, wp);
    unit.job = { type: 'move', point: { x: targetX, z: targetZ } };
    unit.queue = [];
    unit.orbitCenter = { x: targetX, z: targetZ };
    if (unit.fixedWingController) {
      unit.fixedWingController.triggerCommand?.(unit, 'orbit', { x: targetX, z: targetZ });
    }
    unit.commandStatus = { status: 'moving', reason: '' };
    return {
      unitId: unit.id,
      role: unit.role,
      found: true,
      waypoints: wp,
    };
  }
  _advanceNextQueuedJob(unit) {
    const completed = unit.job;
    this._activateQueuedJob(unit);
    this.onRouteAdvanced?.(unit, completed);
  }
  _activateQueuedJob(unit) {
    if (unit.queue && unit.queue.length > 0) {
      const nextJob = unit.queue.shift();
      unit.job = nextJob;
      unit.targetFacing = Number.isFinite(nextJob.facing) ? nextJob.facing : null;
      if (nextJob.point) {
        const ref = { x: unit.node.position.x, z: unit.node.position.z };
        if (unit.role === 'ground') {
          const nav = this.physics.findLocalPath4m(ref.x, ref.z, nextJob.point.x, nextJob.point.z, 5.5);
          if (nav.found && !this.physics.isPointBlocked(nextJob.point.x, nextJob.point.z, 5.5)) {
            this._applyWaypointsToUnit(unit, nav.waypoints);
            unit.commandStatus = { status: 'moving', reason: '', commandId: nextJob.id };
            return;
          }
          unit.commandStatus = { status: 'rejected', reason: '队列中下一段目的地受阻', commandId: nextJob.id };
          unit.job = null;
          unit.queue = [];
          return;
        }
        if (unit.role === 'helicopter') {
          const profile = this.physics.buildHelicopterFlightProfile(ref.x, ref.z, nextJob.point.x, nextJob.point.z, 36);
          this._applyWaypointsToUnit(unit, profile);
          unit.commandStatus = { status: 'moving', reason: '', commandId: nextJob.id };
          return;
        }
        unit.orbitCenter = { x: nextJob.point.x, z: nextJob.point.z };
        this._applyWaypointsToUnit(unit, [[nextJob.point.x, 234.0, nextJob.point.z]]);
        unit.commandStatus = { status: 'moving', reason: '', commandId: nextJob.id };
        return;
      }
    }
    unit.job = null;
    unit.waypoints = [];
    unit.wpIndex = 0;
    unit.targetFacing = null;
    unit.commandStatus = { status: 'idle', reason: '', commandId: null };
  }

  setLoadMode(mode, center = new THREE.Vector3(0, 0, 85)) {
    this.combatMode = mode;
    this.squadUnits = [];
    this._friendlySquadUnits = [];
    this.projectiles = [];

    const showHeroes = mode === 'g01_vehicles';
    if (!showHeroes) {
      this._clearGroundProjectiles();
    }
    for (const u of this.heroUnits) {
      u.node.visible = showHeroes;
      if (u.labelEl) {
        u.labelEl.style.display = showHeroes ? 'inline-flex' : 'none';
        if (u._lblCache) u._lblCache.visible = showHeroes;
      }
    }
    for (let i = 0; i < this.wreckUnits.length; i++) {
      const wn = this.wreckUnits[i]?.unit?.node;
      if (wn) wn.visible = showHeroes && !this._editorActive;
    }

    if (mode === 'empty' || mode === 'g01_vehicles') {
      this.squadInstMesh.count = 0;
      this.squadInstMesh.visible = false;
      this.tracerInstMesh.count = 0;
      this.tracerInstMesh.visible = false;
      this._syncHordeActivationState();
      return { activeUnits: showHeroes ? this.heroUnits.length : 0 };
    }
    this._syncHordeActivationState();

    const count = mode === '10_tanks' ? 10 : 100;
    const cols = mode === '10_tanks' ? 5 : 10;
    const spacing = mode === '100_onscreen' ? 9.5 : 22.0;

    this.squadInstMesh.visible = true;
    this.squadInstMesh.count = count;
    const color = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const isAir = mode === '100_mixed_combat' && i >= 76;
      const isHeli = isAir && i < 92;
      const team = i % 2;
      const kind = isHeli ? 'heli' : isAir ? 'jet' : 'tank';
      const role = isHeli ? 'helicopter' : isAir ? 'fixed_wing' : 'ground';

      const wx = center.x + (col - (cols - 1) * 0.5) * spacing;
      const wz = center.z + (row - (Math.ceil(count / cols) - 1) * 0.5) * spacing;
      const gy = this.support.heightAt(wx, wz) || 0;
      const wy = isHeli ? gy + 24.0 : isAir ? 145.0 : gy;

      const squadUnit = {
        id: `squad_${i}`,
        index: i,
        team,
        kind,
        role,
        baseX: wx,
        baseZ: wz,
        x: wx,
        y: wy,
        z: wz,
        yaw: team === 0 ? 0 : Math.PI,
        phase: (i * 0.47) % (Math.PI * 2),
        speed: isAir ? 28.0 : 10.5,
      };
      this.squadUnits.push(squadUnit);
      if (team === 0) {
        this._friendlySquadUnits.push(squadUnit);
      }

      color.setHex(team === 0 ? (isAir ? 0x628b68 : 0x7b8863) : (isAir ? 0x8f6b58 : 0x8a7459));
      this.squadInstMesh.setColorAt(i, color);
    }
    if (this.squadInstMesh.instanceColor) this.squadInstMesh.instanceColor.needsUpdate = true;

    if (mode === '100_mixed_combat') {
      this.tracerInstMesh.visible = true;
      this.tracerInstMesh.count = 32;
      for (let k = 0; k < 32; k++) {
        this.projectiles.push({
          x: center.x + ((k % 8) - 3.5) * 20.0,
          y: (this.support.heightAt(center.x, center.z) || 0) + 2.2 + (k % 3) * 4.0,
          z: center.z - 60.0 + k * 3.5,
          vx: (k % 2 === 0 ? 1 : -1) * 65.0,
          vz: (k % 2 === 0 ? 1 : -1) * 45.0,
          progress: (k / 32.0),
        });
      }
    } else {
      this.tracerInstMesh.count = 0;
      this.tracerInstMesh.visible = false;
    }
    return { activeUnits: count };
  }

  update(dtSeconds, nowSeconds, currentSpan = 135, focusCenter = null) {
    const dt = Math.min(0.1, Math.max(0.001, dtSeconds));

    // 1. 更新 G01 / 编队主角载具移动、转向、越障与 V004 贴身名牌避让
    if (this.combatMode === 'g01_vehicles') {
      const width = this._hostW;
      const height = this._hostH;
      const projVec = this._projVec;
      const nameplateItems = this._nameplateItems;
      nameplateItems.length = 0;

      for (const u of this.heroUnits) {
        if (u.fixedWingController) continue;
        if (u.deployInbound?.locked) continue;
        if (u.waypoints.length > 0 && u.wpIndex < u.waypoints.length) {
          const target = u.waypoints[u.wpIndex];
          const dx = target.x - u.node.position.x;
          const dz = target.z - u.node.position.z;
          const distXZ = Math.hypot(dx, dz);

          // 旋翼四向边缘写实进场阶段：72 m/s 长途巡航切入，220m 内线性减速并触发抬头 Flare 刹车稳悬
          let effSpeed = u.speed;
          if (u.role === 'helicopter' && u.deployInbound?.kind === 'heli_edge') {
            const boost = Number(u._inboundBoostSpeed) || 72;
            const flareDistM = 220;
            if (distXZ > flareDistM) {
              effSpeed = boost;
              u.deployInbound.phase = 'approach';
              u.deployInbound.flarePitchRad = 10.0 * (Math.PI / 180);
            } else {
              const frac = Math.max(0.18, Math.min(1, distXZ / flareDistM));
              effSpeed = u.speed + (boost - u.speed) * frac;
              u.deployInbound.phase = 'flare';
              const flareEnvelope = Math.sin(Math.min(1, Math.max(0, distXZ / flareDistM)) * Math.PI);
              u.deployInbound.flarePitchRad = -14.0 * (Math.PI / 180) * flareEnvelope;
            }
            u.deployInbound.remainSec = Math.max(0, Number((distXZ / Math.max(20, effSpeed)).toFixed(1)));
          }
          const step = effSpeed * dt;

          if (distXZ <= step + 0.35) {
            u.node.position.x = target.x;
            u.node.position.z = target.z;
            u.wpIndex++;
            if (u.wpIndex >= u.waypoints.length && u.deployInbound?.kind === 'heli_edge') {
              u.deployInbound = null;
              u._inboundBoostSpeed = 0;
            }
          } else {
            const ux = dx / distXZ;
            const uz = dz / distXZ;
            u.node.position.x += ux * step;
            u.node.position.z += uz * step;
            // 按兵种角速度沿最短弧平滑转向，杜绝反复下令时 180° 瞬切导致主车体与 PiP 小窗跳动
            const desiredYaw = Math.atan2(ux, uz);
            const curYaw = Number.isFinite(u.node.rotation.y) ? u.node.rotation.y : desiredYaw;
            const yawDiff = wrapAngleRad(desiredYaw - curYaw);
            const turnRate = u.role === 'ground' ? 3.4 : (u.role === 'helicopter' ? 2.6 : 1.8);
            const maxStepYaw = turnRate * dt;
            if (Math.abs(yawDiff) <= maxStepYaw) {
              u.node.rotation.y = desiredYaw;
            } else {
              u.node.rotation.y = wrapAngleRad(curYaw + Math.sign(yawDiff) * maxStepYaw);
            }
          }

          if (u.role === 'ground') {
            const gy = this.support.heightAt(u.node.position.x, u.node.position.z);
            if (Number.isFinite(gy)) u.node.position.y = gy;
          } else if (u.role === 'helicopter') {
            const safeQ = this.physics.queryHelicopterSafeAltitude(
              u.node.position.x,
              u.node.position.z,
              dx || Math.sin(u.node.rotation.y),
              dz || Math.cos(u.node.rotation.y)
            );
            const targetY = Math.max(target.y, safeQ.safeAltitudeY);
            u.node.position.y += (targetY - u.node.position.y) * Math.min(1.0, dt * 6.5);
            u.maxRecordedY = Math.max(u.maxRecordedY, u.node.position.y);
            if (safeQ.hasObstacleAhead) {
              u.minObstacleClearanceM = Math.min(u.minObstacleClearanceM, u.node.position.y - safeQ.highestObstacleTopY);
            }
          } else {
            u.node.position.y = 234.0;
          }

          // 到达本段航路终点后：执行终末朝向转向并推进 Shift 队列
          if (u.wpIndex >= u.waypoints.length) {
            if (u.role !== 'fixed_wing' && Number.isFinite(u.targetFacing)) {
              const diff = wrapAngleRad(u.targetFacing - u.node.rotation.y);
              const maxTurn = 3.2 * dt;
              if (Math.abs(diff) <= maxTurn) {
                u.node.rotation.y = u.targetFacing;
                this._advanceNextQueuedJob(u);
              } else {
                u.node.rotation.y += Math.sign(diff) * maxTurn;
              }
            } else {
              this._advanceNextQueuedJob(u);
            }
          }
        } else if (u.role !== 'fixed_wing' && Number.isFinite(u.targetFacing)) {
          const diff = wrapAngleRad(u.targetFacing - u.node.rotation.y);
          const maxTurn = 3.2 * dt;
          if (Math.abs(diff) <= maxTurn) {
            u.node.rotation.y = u.targetFacing;
            this._advanceNextQueuedJob(u);
          } else {
            u.node.rotation.y += Math.sign(diff) * maxTurn;
          }
        } else if (u.role === 'fixed_wing') {
          // 固定翼始终围绕最新盘旋中心正圆巡航（永不悬停，且地面投影精确落于贴地范围圈圆周上）
          const oc = u.orbitCenter || { x: -40.0, z: 85.0 };
          const r = u.orbitRadius || 85.0;
          u.orbitPhase += dt * 0.42;
          const targetX = oc.x + Math.cos(u.orbitPhase) * r;
          const targetZ = oc.z + Math.sin(u.orbitPhase) * r;
          const dx = targetX - u.node.position.x;
          const dz = targetZ - u.node.position.z;
          const distToCircle = Math.hypot(dx, dz);
          const maxStep = Math.max(u.speed || 52.0, 42.0) * dt;

          if (distToCircle > Math.max(maxStep * 1.8, 3.0)) {
            const ux = dx / distToCircle;
            const uz = dz / distToCircle;
            u.node.position.x += ux * maxStep;
            u.node.position.z += uz * maxStep;
            u.node.position.y = 234.0;
            const desiredYaw = Math.atan2(ux, uz);
            const diff = wrapAngleRad(desiredYaw - u.node.rotation.y);
            u.node.rotation.y = wrapAngleRad(u.node.rotation.y + Math.sign(diff) * Math.min(Math.abs(diff), 1.6 * dt));
          } else {
            u.node.position.set(targetX, 234.0, targetZ);
            u.node.rotation.y = Math.atan2(-Math.sin(u.orbitPhase), Math.cos(u.orbitPhase));
          }
        }
      }

      // Stage 2：129 车通用刚体姿态 + 已有 37 车旋翼/炮塔/雷达部件驱动
      stepVehicleAnimations(this.heroUnits, {
        dt,
        nowSec: nowSeconds,
        support: this.support,
        currentSpan,
      });

      const hideUnitLabel = (u) => {
        if (!u.labelEl) return;
        const cache = u._lblCache || (u._lblCache = { visible: null, tx: NaN, ty: NaN, clsBits: -1, title: null, meta: null });
        if (cache.visible !== false) {
          u.labelEl.style.display = 'none';
          cache.visible = false;
        }
      };

      for (const u of this.heroUnits) {
        if (u.evacuated || !u.node?.visible || u.deployInbound?.locked) {
          hideUnitLabel(u);
          u.labelAnchorOffset = null;
          continue;
        }
        if (u.labelEl) {
          const isSel = this.selectedIds.has(u.id) || u.id === this.selectedUnitId;
          const isHov = u.id === this.hoveredUnitId;
          // L0 (<=260m) 全量显示 DOM 名牌；L1 (260~650m) 仅显示选中或悬停单位呼号；L2/L3 (>650m) 全交 2D 图标层
          const hideNameplate = currentSpan > 650 || (currentSpan > 260 && !isSel && !isHov);
          if (hideNameplate) {
            hideUnitLabel(u);
            u.labelAnchorOffset = null;
          } else {
            projVec.copy(u.node.position);
            projVec.y += u.role === 'ground' ? 1.5 : 2.8;
            projVec.project(this.camera);
            const sx = (projVec.x * 0.5 + 0.5) * width;
            const sy = (-projVec.y * 0.5 + 0.5) * height;
            const inScreen =
              projVec.z >= -1.02 &&
              projVec.z <= 1.02 &&
              sx >= -28 &&
              sx <= width + 28 &&
              sy >= -20 &&
              sy <= height + 20;
            if (!inScreen) {
              hideUnitLabel(u);
              u.labelAnchorOffset = null;
            } else {
              const isActiveTask = Boolean(u.job || (u.waypoints.length - u.wpIndex > 0));
              const anchorY = Math.max(48, Math.min(height - 30, sy + (u.role === 'ground' ? 16 : 20)));
              const anchorX = Math.max(40, Math.min(width - 40, sx));
              nameplateItems.push({
                unit: u,
                id: u.id,
                isSelected: isSel,
                isHovered: isHov,
                isActiveTask,
                anchor: { x: anchorX, y: anchorY },
                fullSize: { width: isSel || isHov ? 114 : 74, height: 22 },
                compactSize: { width: 24, height: 20 },
              });
            }
          }
        }
      }

      if (nameplateItems.length > 0) {
        const resolved = GroundNameplateCollision.resolve(nameplateItems, { margin: 3 });
        for (let i = 0; i < nameplateItems.length; i += 1) {
          const item = nameplateItems[i];
          const u = item.unit;
          const res = resolved[i];
          const el = u.labelEl;
          if (!el || !res) continue;

          const cache = u._lblCache || (u._lblCache = { visible: null, tx: NaN, ty: NaN, clsBits: -1, title: null, meta: null });
          const tx = Math.round(res.anchor.x);
          const ty = Math.round(res.anchor.y);

          if (cache.visible !== true) {
            el.style.display = 'inline-flex';
            cache.visible = true;
          }
          if (cache.tx !== tx || cache.ty !== ty) {
            el.style.transform = `translate3d(${tx}px,${ty}px,0) translate(-50%,0)`;
            cache.tx = tx;
            cache.ty = ty;
          }

          const fwFuel = u.role === 'fixed_wing' ? u.fuelTelemetry : null;
          const fwLowFuel = Boolean(fwFuel && (fwFuel.bingoState === 'low' || fwFuel.bingoState === 'bingo' || fwFuel.bingoState === 'rtb_bingo'));
          const fwBingo = Boolean(fwFuel && (fwFuel.bingoState === 'bingo' || fwFuel.bingoState === 'rtb_bingo'));
          const fwWinchester = Boolean(fwFuel && (fwFuel.winchesterState === 'winchester' || fwFuel.winchesterState === 'rtb_winchester'));

          const isCompact = res.mode === 'compact';
          const isDimmed = res.mode === 'dimmed';
          const isTop = Boolean(res.isTop);
          const isLayerMuted = !isUnitAllowedByChannel(u, this.channelFilter);
          const isMid = currentSpan > 320 && !item.isSelected && !item.isHovered;
          const isFuelLowOnly = fwLowFuel && !fwBingo;

          const clsBits =
            (item.isSelected ? 1 : 0) |
            (item.isHovered ? 2 : 0) |
            (isCompact ? 4 : 0) |
            (isDimmed ? 8 : 0) |
            (isTop ? 16 : 0) |
            (isLayerMuted ? 32 : 0) |
            (isMid ? 64 : 0) |
            (isFuelLowOnly ? 128 : 0) |
            (fwBingo ? 256 : 0) |
            (fwWinchester ? 512 : 0);

          if (cache.clsBits !== clsBits) {
            const diff = cache.clsBits < 0 ? 0x3ff : (cache.clsBits ^ clsBits);
            if (diff & 1) el.classList.toggle('is-selected', item.isSelected);
            if (diff & 2) el.classList.toggle('is-hovered', item.isHovered);
            if (diff & 4) el.classList.toggle('is-compact', isCompact);
            if (diff & 8) el.classList.toggle('is-dimmed', isDimmed);
            if (diff & 16) el.classList.toggle('is-top', isTop);
            if (diff & 32) el.classList.toggle('is-layer-muted', isLayerMuted);
            if (diff & 64) el.classList.toggle('is-mid', isMid);
            if (diff & 128) el.classList.toggle('is-fuel-low', isFuelLowOnly);
            if (diff & 256) el.classList.toggle('is-fuel-bingo', fwBingo);
            if (diff & 512) el.classList.toggle('is-winchester', fwWinchester);
            cache.clsBits = clsBits;
          }

          u.labelAnchorOffset = { x: res.anchor.x, y: res.anchor.y + 10 };

          if (u.titleSpan) {
            const nextTitle = u.shortName || u.name || '';
            if (cache.title !== nextTitle) {
              u.titleSpan.textContent = nextTitle;
              cache.title = nextTitle;
            }
          }
          if (u.metaSpan) {
            let nextMeta = '';
            if (item.isSelected || item.isHovered || fwLowFuel || fwWinchester) {
              const fwState = u.role === 'fixed_wing'
                ? (u.fixedWingController?.getUnitState?.(u)?.flightState || u.flightAttitude?.flightState)
                : null;
              let stateTxt = '';
              if (fwState) {
                stateTxt = (fwState === 'rtb' && !fwBingo)
                  ? (fwFuel?.rtbReason === 'winchester' ? '弹罄返航' : '返航')
                  : (FW_STATE_LABELS[fwState] || '盘旋');
              } else {
                const remQ = u.queue?.length || 0;
                const moving = u.waypoints.length - u.wpIndex > 0;
                stateTxt = u.commandStatus?.status === 'pending'
                  ? '准备路径'
                  : moving
                    ? (remQ > 0 ? `机动(${remQ + 1}段)` : '机动')
                    : (u.role === 'fixed_wing' ? '盘旋' : '');
              }
              if (fwFuel) {
                const pctInt = Math.round(fwFuel.fuelPct ?? 100);
                const fuelStr = fwBingo ? `BINGO ${pctInt}%` : `油${pctInt}%`;
                const winTxt = (fwWinchester && stateTxt !== '弹罄返航') ? ' · 弹罄' : '';
                if (item.isSelected || item.isHovered) {
                  nextMeta = `· ${stateTxt}${winTxt} · ${fuelStr}`;
                } else if (fwLowFuel && fwWinchester) {
                  nextMeta = `· 弹罄 · ${fuelStr}`;
                } else if (fwWinchester) {
                  nextMeta = stateTxt === '弹罄返航' ? '· 弹罄返航' : '· 弹罄';
                } else {
                  nextMeta = `· ${fuelStr}`;
                }
              } else {
                const altDisplay = Math.abs(u.node.position.y) < 0.5 ? '0' : u.node.position.y.toFixed(0);
                nextMeta = `· ${altDisplay}m${stateTxt ? ` · ${stateTxt}` : ''}`;
              }
            }
            if (cache.meta !== nextMeta) {
              u.metaSpan.textContent = nextMeta;
              cache.meta = nextMeta;
            }
          }
        }
      }
      this._updateFixedWingGroundShadows();
    } else if (this.airGroundShadowMesh) {
      this.airGroundShadowMesh.count = 0;
      this.airGroundShadowMesh.visible = false;
    }

    // 1.5 驱动 10Hz 战争迷雾双通道视野刷新（仅己方单位发射视野，零热路径 GC）
    this._fogLastNowSec = nowSeconds;
    if (this.fogOfWar) {
      this.fogOfWar.update({
        units: this._getActiveFogUnits(),
        nowSec: nowSeconds,
      });
    }

    // 1.6 驱动地面/旋翼 96 槽实弹池与 9km 尸群攻防仿真、分级渲染、受损冒烟起火与焦黑残骸定时回收
    this._stepGroundAndHeliWeapons(dt, nowSeconds);
    this._stepHorde(dt, nowSeconds, currentSpan, focusCenter);
    this._stepDamagedUnitSmoke(dt, nowSeconds);
    this._stepWrecks(dt, nowSeconds);

    // 1.7 推进战区严格经济流水、固定翼返航机库入库、补给车光环修补与死局检测
    if (this.economyRunner) {
      for (let i = 0; i < this.heroUnits.length; i++) {
        const u = this.heroUnits[i];
        if (u && u.role === 'fixed_wing' && u.evacuated && !u.destroyed && !u._economyRtbRegistered) {
          u._economyRtbRegistered = true;
          this.economyRunner.registerFixedWingRtbReady(u.slug, u.id);
        } else if (u && u.role === 'fixed_wing' && !u.evacuated && u._economyRtbRegistered) {
          u._economyRtbRegistered = false;
        }
      }
      const inFlight = typeof this._airdropCountProvider === 'function' ? (Number(this._airdropCountProvider()) || 0) : 0;
      this.economyRunner.step(dt, { units: this.heroUnits, inFlightAirdrops: inFlight });
    }

    // 2. 更新 10 / 100 混编单位连续机动与弹道（严密隔离，不运行逐车名牌）
    if (this.squadUnits.length > 0) {
      const dummy = this._tmpMat4;
      const te = dummy.elements;
      for (let i = 0; i < this.squadUnits.length; i++) {
        const u = this.squadUnits[i];
        const angle = nowSeconds * 0.55 + u.phase;
        const radius = u.kind === 'tank' ? 16.0 : 32.0;
        const nx = u.baseX + Math.cos(angle) * radius;
        const nz = u.baseZ + Math.sin(angle) * radius;
        const dx = nx - u.x;
        const dz = nz - u.z;
        u.x = nx;
        u.z = nz;
        if (Math.hypot(dx, dz) > 1e-4) {
          u.yaw = Math.atan2(dx, dz);
        }
        const gy = this.support.heightAt(u.x, u.z) || 0;
        u.y = u.kind === 'heli' ? gy + 24.0 : u.kind === 'jet' ? gy + 85.0 : gy;

        const cy = Math.cos(u.yaw);
        const sy = Math.sin(u.yaw);
        te[0] = cy; te[4] = 0; te[8] = sy; te[12] = u.x;
        te[1] = 0; te[5] = 1; te[9] = 0; te[13] = u.y;
        te[2] = -sy; te[6] = 0; te[10] = cy; te[14] = u.z;
        te[3] = 0; te[7] = 0; te[11] = 0; te[15] = 1;
        this.squadInstMesh.setMatrixAt(i, dummy);
      }
      this.squadInstMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.projectiles.length > 0) {
      const dummy = this._tmpMat4;
      for (let i = 0; i < this.projectiles.length; i++) {
        const p = this.projectiles[i];
        p.progress = (p.progress + dt * 0.85) % 1.0;
        const px = p.x + Math.sin(nowSeconds * 2.0 + i) * 35.0;
        const pz = p.z + (p.progress - 0.5) * 90.0;
        dummy.makeTranslation(px, p.y, pz);
        this.tracerInstMesh.setMatrixAt(i, dummy);
      }
      this.tracerInstMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
