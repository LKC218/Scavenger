/**
 * Scavenger 9km 尸群 3D 空间群声聚合引擎（SCAV-5 · horde-audio-v1）。
 *
 * 设计红线：
 * 1. 纯规则调度层零 Three.js / DOM / WebAudio 依赖，可直接 Node ESM 单测；
 * 2. 严格按团簇质心、规模（log2 对数）与主导行为聚合，硬上限 <= 4 路持续团簇声 + <= 4 路瞬态群事件，
 *    严禁逐只创建独立声源导致 AudioContext 过载；
 * 3. 100% 复用载具空间音效.mjs 的 battlefieldBus（Near/Mid/Far 静态分桶 + 5 档静态 StereoPanner +
 *    全局唯一 3.6s ConvolverNode + 软限幅压缩母线），不自建 AudioContext；
 * 4. 迷雾内仅提供粗粒度模糊方位与 2 档模糊强度（强制 Far 低通混响 + 声像收窄 + 缓变角抖动），
 *    严禁泄露精确坐标与准确人数；
 * 5. 严格响应 /settings 的 vehicleAudioEnabled / vehicleAudioVolume、暂停与手势解锁，
 *    且完全单向消费状态，彻底解耦玩家音量设置与底层流场引怪规则。
 */

import {
  AIRBASE_BOUNDS,
  HORDE_CLIPS,
  HORDE_ENTITY_FLAGS,
  HORDE_STATES,
  MAX_CLUSTERS,
} from './尸群契约.mjs';

export const HORDE_AUDIO_VERSION = 'horde-audio-v1';
export const HORDE_SOUNDSCAPE_MODE = 'humanoid-layered-v2';
export const MAX_CLUSTER_AMBIENCE_VOICES = 4;
export const MAX_VISIBLE_BED_VOICES = 1;
export const MAX_FOG_AMBIENCE_VOICES = 2;
export const MAX_HORDE_EVENT_VOICES = 4;
export const HORDE_AUDIBLE_MAX_M = 760;
export const HORDE_FOG_AUDIBLE_MAX_M = 520;
export const HORDE_FOG_EVENT_MAX_M = 420;
export const HORDE_FOG_PAN_MAX = 0.39;
export const HORDE_FOG_ANGLE_JITTER_DEG = 22;
export const HORDE_STATIC_PAN_LANES = Object.freeze([-0.68, -0.34, 0, 0.34, 0.68]);
export const HORDE_DRY_ROUTE_MAX_DIST_M = 520;
export const HORDE_AMBIENT_ACCENT_MAX_DIST_M = 260;

const ALIVE_FLAG = HORDE_ENTITY_FLAGS.ALIVE;
const IN_COVER_FLAG = HORDE_ENTITY_FLAGS.IN_COVER;
const AGGRO_FLAG = HORDE_ENTITY_FLAGS.AGGRO;
const CLIP_IDLE = HORDE_CLIPS.IDLE;
const CLIP_MOVE = HORDE_CLIPS.MOVE;
const CLIP_ATTACK = HORDE_CLIPS.ATTACK;
const CLIP_DEATH = HORDE_CLIPS.DEATH;
const CLIP_MOVE_FAST = HORDE_CLIPS.MOVE_FAST;

/**
 * 纯规则：按实体稳定 ID 与角色下标生成确定性错相与速率微扰（零堆分配、零 Three.js 依赖，供渲染与 Node 单测共用）。
 * - speedScale ∈ [0.90, 1.12]：错开大群循环步态节奏，避免仪仗队齐步；
 * - attackDelaySec ∈ [0.00, 0.18]：同帧接敌攻击起手错峰；
 * - deathDelaySec ∈ [0.00, 0.14]：航弹齐杀视觉起倒微错峰（不影响权威死亡与尸体池判定）；
 * - farFreqScale ∈ [0.86, 1.14]：远替身摇摆步频个体微扰。
 */
export function computeInstanceAnimProfile(entityId, roleIdx = 0, out = null) {
  const id = (Number(entityId) || 0) >>> 0;
  const r = (Number(roleIdx) || 0) >>> 0;
  let h = Math.imul(id ^ Math.imul(r + 1, 0x85ebca6b), 0x9e3779b1) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  const uSpeed = (h & 0xffff) / 65535;
  const uAtk = ((h >>> 16) & 0xff) / 255;
  const uDeath = ((h >>> 24) & 0xff) / 255;
  const uFar = (((h >>> 8) ^ (h >>> 20)) & 0xff) / 255;
  const target = out || { speedScale: 1, attackDelaySec: 0, deathDelaySec: 0, farFreqScale: 1, phaseJitter: 0 };
  target.speedScale = 0.90 + uSpeed * 0.22;
  target.attackDelaySec = uAtk * 0.18;
  target.deathDelaySec = uDeath * 0.14;
  target.farFreqScale = 0.86 + uFar * 0.28;
  target.phaseJitter = uSpeed;
  return target;
}

/**
 * 纯规则：按动作语义返回跨剪辑平滑过渡时长（秒）。
 * 死尸复用重生（DEATH -> 非 DEATH）不做过渡，防止尸体重置瞬间倒放起身。
 */
export function resolveClipCrossfadeSec(prevCode, nextCode) {
  if (prevCode === nextCode) return 0;
  if (prevCode === CLIP_DEATH && nextCode !== CLIP_DEATH) return 0;
  if (nextCode === CLIP_DEATH) return 0.10;
  if (prevCode === CLIP_ATTACK || nextCode === CLIP_ATTACK) return 0.14;
  if (
    (prevCode === CLIP_IDLE && (nextCode === CLIP_MOVE || nextCode === CLIP_MOVE_FAST)) ||
    ((prevCode === CLIP_MOVE || prevCode === CLIP_MOVE_FAST) && nextCode === CLIP_IDLE)
  ) {
    return 0.22;
  }
  return 0.18;
}
const STATE_CHASE = HORDE_STATES.CHASE;
const STATE_INVESTIGATE = HORDE_STATES.INVESTIGATE_SOUND;
const STATE_SEARCH = HORDE_STATES.SEARCH;

const DEG_TO_RAD = Math.PI / 180;
const FOG_COARSE_SECTORS = 6; // 60° 粗扇区量化

const EVENT_COOLDOWN_SEC = Object.freeze({
  attack: 0.32,
  melee: 0.16,
  death: 0.20,
});

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep01(t) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function selectPanLane(panVal) {
  let best = 2;
  let bestErr = Infinity;
  const p = Number.isFinite(panVal) ? panVal : 0;
  for (let i = 0; i < HORDE_STATIC_PAN_LANES.length; i++) {
    const err = Math.abs(p - HORDE_STATIC_PAN_LANES[i]);
    if (err < bestErr) {
      bestErr = err;
      best = i;
    }
  }
  return best;
}

function hashUint32(x) {
  let h = (x >>> 0) ^ 0x9e3779b1;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * 与战争迷雾引擎.mjs / 尸群分级渲染.mjs 逐运算同源的双线性可见性判定（零外部依赖）。
 */
export function sampleHordeFogVisibleExact(wx, wz, inCover, fogRGBA, fw, fh, bMinX, bMinZ, fogSpanX, fogSpanZ) {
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
 * 纯规则：计算迷雾内团簇的脱敏模糊听觉提示。
 * - 严禁返回精确坐标、精确距离或精确人数；
 * - 将方向角叠加 6s 缓变 ±22° 抖动并量化到 60° 粗扇区，声像收窄至 [-0.39, +0.39]；
 * - 人数压缩为 2 档粗粒度强度（low / medium），且强制走 far 低通混响桶。
 */
export function computeFogObfuscatedAudioHint(
  clusterId,
  cx,
  cz,
  listenerPos,
  cameraRight,
  timeSec,
  aliveCount,
  out = null,
) {
  const res = out || {
    audible: false,
    bucket: 'far',
    pan: 0,
    panLane: 2,
    gain: 0,
    sizeTier: 'low',
    coarseSector: 0,
    fogObfuscated: true,
  };
  const lx = Number.isFinite(listenerPos?.x) ? listenerPos.x : 0;
  const lz = Number.isFinite(listenerPos?.z) ? listenerPos.z : 0;
  const dx = (Number(cx) || 0) - lx;
  const dz = (Number(cz) || 0) - lz;
  const dist2D = Math.hypot(dx, dz);
  if (!Number.isFinite(dist2D) || dist2D > HORDE_FOG_AUDIBLE_MAX_M) {
    res.audible = false;
    res.gain = 0;
    res.pan = 0;
    res.panLane = 2;
    res.bucket = 'far';
    res.sizeTier = 'low';
    res.coarseSector = 0;
    res.fogObfuscated = true;
    return res;
  }

  // 每 6 秒缓变一次角抖动，避免帧间跳变同时阻止精确三角测向
  const tBucket = Math.floor(Math.max(0, Number(timeSec) || 0) / 6.0);
  const h = hashUint32(((clusterId | 0) * 73856093) ^ (tBucket * 19349663));
  const jitterNorm = ((h & 0xffff) / 65535) * 2 - 1; // [-1, +1]
  const rawAngle = Math.atan2(dz, dx);
  const jitteredAngle = rawAngle + jitterNorm * (HORDE_FOG_ANGLE_JITTER_DEG * DEG_TO_RAD);
  const sectorStep = (Math.PI * 2) / FOG_COARSE_SECTORS;
  const wrapped = ((jitteredAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const coarseSector = Math.floor(wrapped / sectorStep) % FOG_COARSE_SECTORS;
  const coarseAngle = (coarseSector + 0.5) * sectorStep;

  const dirX = Math.cos(coarseAngle);
  const dirZ = Math.sin(coarseAngle);
  const rx = Number.isFinite(cameraRight?.x) ? cameraRight.x : 1;
  const rz = Number.isFinite(cameraRight?.z) ? cameraRight.z : 0;
  const rLen = Math.hypot(rx, rz) || 1;
  const rightProj = (dirX * rx + dirZ * rz) / rLen;
  const pan = clamp(rightProj * HORDE_FOG_PAN_MAX, -HORDE_FOG_PAN_MAX, HORDE_FOG_PAN_MAX);

  // 仅保留 2 档模糊规模（抹除准确数量）+ 粗略闷响远近感
  const sizeTier = (Number(aliveCount) || 0) >= 20 ? 'medium' : 'low';
  const sizeGain = sizeTier === 'medium' ? 0.85 : 0.55;
  const distNorm = clamp01(dist2D / HORDE_FOG_AUDIBLE_MAX_M);
  const coarseDistGain = 0.44 * (1 - smoothstep01((distNorm - 0.15) / 0.85)) + 0.08 * (1 - distNorm);

  res.audible = coarseDistGain * sizeGain > 0.015;
  res.bucket = 'far';
  res.pan = Number(pan.toFixed(4));
  res.panLane = selectPanLane(pan);
  res.gain = clamp(coarseDistGain * sizeGain, 0, 0.36);
  res.sizeTier = sizeTier;
  res.coarseSector = coarseSector;
  res.fogObfuscated = true;
  return res;
}

/**
 * 预分配零堆分配调度工作区（用于每 100ms 刷新最多 64 个团簇 -> Top 4 声槽）。
 */
export function createHordeAcousticPlanScratch(maxClusters = MAX_CLUSTERS) {
  const cap = Math.max(1, Math.min(MAX_CLUSTERS, Number(maxClusters) || MAX_CLUSTERS));
  return {
    cap,
    clusterRoam: new Uint16Array(cap),
    clusterChase: new Uint16Array(cap),
    clusterAttack: new Uint16Array(cap),
    clusterIdMap: new Int32Array(cap),
    fogCandScores: new Float32Array(cap),
    fogCandIndices: new Int32Array(cap),
    fogHintTmp: {
      audible: false,
      bucket: 'far',
      pan: 0,
      panLane: 2,
      gain: 0,
      sizeTier: 'low',
      coarseSector: 0,
      fogObfuscated: true,
    },
    voices: Array.from({ length: MAX_CLUSTER_AMBIENCE_VOICES }, () => ({
      active: false,
      clusterId: -1,
      trackKey: 'swarm_loop',
      behaviorKind: 'roam',
      bucket: 'mid',
      dryRoute: false,
      pan: 0,
      panLane: 2,
      gain: 0,
      playbackRate: 1.0,
      hpfHz: 150,
      lpfHz: 1850,
      fogObfuscated: false,
      sizeTier: 'low',
      coarseSector: -1,
      score: 0,
    })),
    activeCount: 0,
    visibleVoiceCount: 0,
    fogObfuscatedVoiceCount: 0,
    totalAliveConsidered: 0,
    totalVisibleAlive: 0,
    visibleActiveRatio: 0,
    visibleRestingOnly: false,
    nearestVisibleDist3D: Infinity,
    accentPan: 0,
    accentPanLane: 2,
    accentBehaviorKind: 'roam',
    accentGain: 0,
  };
}

function computeVisibleDistGain(distM) {
  if (distM <= 90) return 1.0;
  if (distM >= HORDE_AUDIBLE_MAX_M) return 0.0;
  const t = clamp01((distM - 90) / (HORDE_AUDIBLE_MAX_M - 90));
  const inv = 90 / Math.max(90, distM);
  const tail = 1 - smoothstep01((t - 0.65) / 0.35);
  return clamp01(Math.pow(inv, 0.78) * tail);
}

function selectBucketByDist(distM) {
  if (distM < 260) return 'near';
  if (distM <= 620) return 'mid';
  return 'far';
}

function selectBedParams(behaviorKind, dist3D, fogObfuscated) {
  if (fogObfuscated) {
    return { trackKey: 'swarm_loop', rate: 0.90, hpfHz: 120, lpfHz: 880 };
  }
  const distNorm = clamp01((dist3D - 90) / Math.max(1, HORDE_AUDIBLE_MAX_M - 90));
  if (behaviorKind === 'attack') {
    return {
      trackKey: 'swarm_loop',
      rate: 1.03,
      hpfHz: 150,
      lpfHz: Math.round(2650 - distNorm * 1150),
    };
  }
  if (behaviorKind === 'chase') {
    return {
      trackKey: 'swarm_loop',
      rate: 1.00,
      hpfHz: 150,
      lpfHz: Math.round(2250 - distNorm * 950),
    };
  }
  return {
    trackKey: 'swarm_loop',
    rate: 0.95,
    hpfHz: 155,
    lpfHz: Math.round(1850 - distNorm * 700),
  };
}

/**
 * 纯规则：三层克制声景调度（零堆分配）：
 * - 所有视野内可见团簇统一收敛为至多 1 路平稳群落底床（加权听觉质心 + 总可见人数 log2 增益 + 干声直通），
 *   彻底根除近距离 4 路循环互相撞车、排名切台与 3.6s 滚雷混响发糊；
 * - 迷雾不可见团簇最多保留 MAX_FOG_AMBIENCE_VOICES(2) 路 far 低通脱敏闷响，严守迷雾信息边界与 1.18x 滞回。
 */
export function planHordeAcousticVoices({
  clusters,
  state = null,
  listenerPos,
  cameraRight = null,
  fogSnapshot = null,
  fogRevealOverride = false,
  prevActiveIds = null,
  timeSec = 0,
  spanGain = 1.0,
} = {}, scratch = null) {
  const work = scratch || createHordeAcousticPlanScratch();
  for (let v = 0; v < MAX_CLUSTER_AMBIENCE_VOICES; v++) {
    const slot = work.voices[v];
    slot.active = false;
    slot.clusterId = -1;
    slot.gain = 0;
    slot.dryRoute = false;
    slot.fogObfuscated = false;
  }
  work.activeCount = 0;
  work.visibleVoiceCount = 0;
  work.fogObfuscatedVoiceCount = 0;
  work.totalAliveConsidered = 0;
  work.totalVisibleAlive = 0;
  work.visibleActiveRatio = 0;
  work.visibleRestingOnly = false;
  work.nearestVisibleDist3D = Infinity;
  work.accentPan = 0;
  work.accentPanLane = 2;
  work.accentBehaviorKind = 'roam';
  work.accentGain = 0;

  const sGain = Number.isFinite(spanGain) ? clamp01(spanGain) : 1.0;
  if (!clusters || !(clusters.clusterCount > 0) || sGain <= 0.005) {
    return work;
  }

  const cCount = Math.min(work.cap, clusters.clusterCount | 0);
  const cId = clusters.id;
  const cX = clusters.centerX;
  const cZ = clusters.centerZ;
  const cAlive = clusters.aliveCount;
  const cFlags = clusters.flags;

  const idMap = work.clusterIdMap;
  const cRoam = work.clusterRoam;
  const cChase = work.clusterChase;
  const cAttack = work.clusterAttack;
  for (let c = 0; c < cCount; c++) {
    idMap[c] = cId[c];
    cRoam[c] = 0;
    cChase[c] = 0;
    cAttack[c] = 0;
  }

  // 单遍统计每个团簇内各行为与静止待机计数（已移除巨型怪重型声判定，零分配）
  let hasStateData = false;
  if (state && state.count > 0) {
    hasStateData = true;
    const n = state.count | 0;
    const sFlags = state.flags;
    const sBeh = state.state;
    const sClip = state.clipCode;
    const sCid = state.clusterId;
    for (let i = 0; i < n; i++) {
      if ((sFlags[i] & ALIVE_FLAG) === 0) continue;
      const cid = sCid[i];
      let idx = (cid >= 0 && cid < cCount && idMap[cid] === cid) ? cid : -1;
      if (idx < 0) {
        for (let c = 0; c < cCount; c++) {
          if (idMap[c] === cid) {
            idx = c;
            break;
          }
        }
      }
      if (idx < 0) continue;
      if (sClip[i] === CLIP_ATTACK) cAttack[idx]++;
      else if (sBeh[i] === STATE_CHASE || sBeh[i] === STATE_INVESTIGATE || sBeh[i] === STATE_SEARCH) cChase[idx]++;
      else if (sClip[i] !== CLIP_IDLE) cRoam[idx]++;
    }
  }

  const lx = Number.isFinite(listenerPos?.x) ? listenerPos.x : 0;
  const ly = Number.isFinite(listenerPos?.y) ? listenerPos.y : 120;
  const lz = Number.isFinite(listenerPos?.z) ? listenerPos.z : 0;
  const rx = Number.isFinite(cameraRight?.x) ? cameraRight.x : 1;
  const rz = Number.isFinite(cameraRight?.z) ? cameraRight.z : 0;
  const rLen = Math.hypot(rx, rz) || 1;
  const normRx = rx / rLen;
  const normRz = rz / rLen;

  const useFog = !fogRevealOverride && Boolean(
    fogSnapshot && fogSnapshot.enabled && fogSnapshot.currRGBA && fogSnapshot.width >= 2 && fogSnapshot.height >= 2,
  );
  const fogRGBA = useFog ? fogSnapshot.currRGBA : null;
  const fw = useFog ? fogSnapshot.width : 0;
  const fh = useFog ? fogSnapshot.height : 0;
  const b = useFog ? (fogSnapshot.bounds || AIRBASE_BOUNDS) : AIRBASE_BOUNDS;
  const bMinX = b.minX ?? -4425;
  const bMinZ = b.minZ ?? -4150;
  const fogSpanX = Math.max(1, (b.maxX ?? 4575) - bMinX);
  const fogSpanZ = Math.max(1, (b.maxZ ?? 4850) - bMinZ);

  // 可见群落聚合累加器（收敛为 1 路统一底床）
  let visWeightSum = 0;
  let visWeightedX = 0;
  let visWeightedZ = 0;
  let visWeightedDistGain = 0;
  let visTotalAlive = 0;
  let visTotalAttack = 0;
  let visTotalChase = 0;
  let visTotalMovingRoam = 0;
  let visHasAggro = false;
  let nearestVisDist3D = Infinity;
  let nearestVisDx = 0;
  let nearestVisDz = 0;
  let nearestVisBeh = 'roam';

  // 迷雾内候选团簇（保留脱敏远距闷响，最多取 MAX_FOG_AMBIENCE_VOICES）
  let fogCandLen = 0;
  const fogCandScores = work.fogCandScores;
  const fogCandIndices = work.fogCandIndices;

  for (let c = 0; c < cCount; c++) {
    const alive = cAlive[c];
    if (alive <= 0) continue;
    const cx = cX[c];
    const cz = cZ[c];
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
    work.totalAliveConsidered += alive;

    const inCover = (cFlags[c] & IN_COVER_FLAG) !== 0;
    const visible = !useFog || sampleHordeFogVisibleExact(
      cx, cz, inCover, fogRGBA, fw, fh, bMinX, bMinZ, fogSpanX, fogSpanZ,
    );

    const dx = cx - lx;
    const dz = cz - lz;
    const dist2D = Math.hypot(dx, dz);
    const maxDist = visible ? HORDE_AUDIBLE_MAX_M : HORDE_FOG_AUDIBLE_MAX_M;
    if (dist2D > maxDist) continue;

    if (visible) {
      const dist3D = Math.hypot(dx, ly * 0.45, dz);
      const distGain = computeVisibleDistGain(dist3D);
      if (distGain <= 0.01) continue;
      const isAtk = cAttack[c] > 0;
      const isChs = cChase[c] > 0 || (cFlags[c] & AGGRO_FLAG) !== 0;
      const behWeight = isAtk ? 1.22 : isChs ? 1.08 : 0.85;
      const w = distGain * Math.sqrt(alive) * behWeight;

      visWeightSum += w;
      visWeightedX += cx * w;
      visWeightedZ += cz * w;
      visWeightedDistGain += distGain * w;
      visTotalAlive += alive;
      visTotalAttack += cAttack[c];
      visTotalChase += cChase[c];
      visTotalMovingRoam += cRoam[c];
      if (isChs) visHasAggro = true;

      if (dist3D < nearestVisDist3D) {
        nearestVisDist3D = dist3D;
        nearestVisDx = dx;
        nearestVisDz = dz;
        nearestVisBeh = isAtk ? 'attack' : isChs ? 'chase' : 'roam';
      }
    } else {
      const hint = computeFogObfuscatedAudioHint(
        cId[c], cx, cz, listenerPos, cameraRight, timeSec, alive, work.fogHintTmp,
      );
      if (!hint.audible) continue;
      let score = hint.gain * 0.85;
      if (prevActiveIds && prevActiveIds.has(cId[c])) {
        score *= 1.18;
      }
      fogCandScores[fogCandLen] = score;
      fogCandIndices[fogCandLen] = c;
      fogCandLen++;
    }
  }

  const hasVisibleBed = visTotalAlive > 0 && visWeightSum > 1e-6;
  const fogPickLimit = Math.min(MAX_FOG_AMBIENCE_VOICES, MAX_CLUSTER_AMBIENCE_VOICES - (hasVisibleBed ? 1 : 0));
  const fogPickCount = Math.min(fogPickLimit, fogCandLen);

  // 无分配部分选择迷雾 Top K
  for (let k = 0; k < fogPickCount; k++) {
    let bestPos = k;
    let bestScore = fogCandScores[k];
    for (let j = k + 1; j < fogCandLen; j++) {
      if (fogCandScores[j] > bestScore) {
        bestScore = fogCandScores[j];
        bestPos = j;
      }
    }
    if (bestPos !== k) {
      const tmpS = fogCandScores[k]; fogCandScores[k] = fogCandScores[bestPos]; fogCandScores[bestPos] = tmpS;
      const tmpI = fogCandIndices[k]; fogCandIndices[k] = fogCandIndices[bestPos]; fogCandIndices[bestPos] = tmpI;
    }
  }

  const totalPicked = (hasVisibleBed ? 1 : 0) + fogPickCount;
  const polyphonyNorm = 1 / Math.sqrt(Math.max(1, totalPicked));
  let writeIdx = 0;

  if (hasVisibleBed) {
    const meanX = visWeightedX / visWeightSum;
    const meanZ = visWeightedZ / visWeightSum;
    const meanDistGain = visWeightedDistGain / visWeightSum;
    const dx = meanX - lx;
    const dz = meanZ - lz;
    const bedDist3D = Math.hypot(dx, ly * 0.45, dz);
    const effDist3D = Math.min(bedDist3D, nearestVisDist3D * 1.15);
    const behaviorKind = visTotalAttack > 0 ? 'attack' : (visTotalChase > 0 || visHasAggro) ? 'chase' : 'roam';
    const activeMembers = visTotalAttack + visTotalChase;
    const activeRatio = hasStateData
      ? clamp01(activeMembers / Math.max(1, visTotalAlive))
      : (visHasAggro ? 0.5 : 0.0);
    const restingOnly = hasStateData && activeMembers === 0 && visTotalMovingRoam === 0 && !visHasAggro;
    // 静默聚堆期将底床压至 0.38× 死寂低喘，惊醒冲锋后随活跃比例平滑抬升至 1.0×
    const restAtten = restingOnly
      ? 0.38
      : (hasStateData ? (0.58 + 0.42 * smoothstep01(activeRatio * 4.0)) : 1.0);
    const sizeFactor = clamp(0.26 + 0.13 * Math.log2(visTotalAlive), 0.26, 0.92);
    const behGain = behaviorKind === 'attack' ? 1.12 : behaviorKind === 'chase' ? 1.02 : 0.78;
    const farNarrow = 1.0 - 0.42 * smoothstep01((effDist3D - 240) / 860);
    const rawPan = ((dx * normRx + dz * normRz) / Math.max(120, effDist3D)) * 0.74 * farNarrow;
    const pan = clamp(rawPan, -0.65, 0.65);
    const params = selectBedParams(behaviorKind, effDist3D, false);
    const dryRoute = effDist3D <= HORDE_DRY_ROUTE_MAX_DIST_M;

    const outV = work.voices[writeIdx++];
    outV.active = true;
    outV.clusterId = -100; // 统一可见群落底床固定 ID，防止切台
    outV.fogObfuscated = false;
    outV.behaviorKind = behaviorKind;
    outV.trackKey = params.trackKey;
    outV.bucket = selectBucketByDist(effDist3D);
    outV.dryRoute = dryRoute;
    outV.pan = Number(pan.toFixed(4));
    outV.panLane = selectPanLane(pan);
    outV.gain = clamp(meanDistGain * sizeFactor * behGain * restAtten * polyphonyNorm * 0.28, 0, 0.26);
    outV.playbackRate = restingOnly ? 0.91 : params.rate;
    outV.hpfHz = params.hpfHz;
    outV.lpfHz = restingOnly ? Math.min(params.lpfHz, 1280) : params.lpfHz;
    outV.sizeTier = visTotalAlive >= 40 ? 'large' : visTotalAlive >= 15 ? 'medium' : 'low';
    outV.coarseSector = -1;
    outV.score = Number((meanDistGain * sizeFactor).toFixed(4));

    // 为第 2 层“近景稀疏单发点缀”记录最近活跃可见团簇方位
    const nearPan = clamp(((nearestVisDx * normRx + nearestVisDz * normRz) / Math.max(90, nearestVisDist3D)) * 0.76, -0.68, 0.68);
    work.totalVisibleAlive = visTotalAlive;
    work.visibleActiveRatio = Number(activeRatio.toFixed(4));
    work.visibleRestingOnly = restingOnly;
    work.nearestVisibleDist3D = nearestVisDist3D;
    work.accentPan = Number(nearPan.toFixed(4));
    work.accentPanLane = selectPanLane(nearPan);
    work.accentBehaviorKind = nearestVisBeh;
    work.accentGain = clamp(computeVisibleDistGain(nearestVisDist3D) * 0.14, 0, 0.14);
    work.visibleVoiceCount = 1;
  }

  for (let k = 0; k < fogPickCount; k++) {
    const c = fogCandIndices[k];
    const cid = cId[c];
    const alive = cAlive[c];
    const hint = computeFogObfuscatedAudioHint(
      cid, cX[c], cZ[c], listenerPos, cameraRight, timeSec, alive, work.fogHintTmp,
    );
    const params = selectBedParams('roam', HORDE_FOG_AUDIBLE_MAX_M, true);
    const outV = work.voices[writeIdx++];
    outV.active = true;
    outV.clusterId = cid;
    outV.fogObfuscated = true;
    outV.behaviorKind = 'fog_murmur';
    outV.trackKey = params.trackKey;
    outV.bucket = 'far';
    outV.dryRoute = false;
    outV.pan = hint.pan;
    outV.panLane = hint.panLane;
    outV.gain = clamp(hint.gain * polyphonyNorm * 0.62, 0, 0.22);
    outV.playbackRate = params.rate;
    outV.hpfHz = params.hpfHz;
    outV.lpfHz = params.lpfHz;
    outV.sizeTier = hint.sizeTier;
    outV.coarseSector = hint.coarseSector;
    outV.score = Number(fogCandScores[k].toFixed(4));
    work.fogObfuscatedVoiceCount++;
  }

  work.activeCount = writeIdx;
  return work;
}

/**
 * 纯规则：评估瞬态群声事件（攻击嘶吼 / 近战砸车 / 集群死亡），执行防抖、并发上限与迷雾边界过滤。
 */
export function evaluateHordeTransientEvent(
  {
    kind = 'death',
    x = 0,
    z = 0,
    count = 1,
    nowSec = 0,
    listenerPos = null,
    cameraRight = null,
    fogSnapshot = null,
    fogRevealOverride = false,
    activeEventVoices = 0,
    spanGain = 1.0,
  } = {},
  lastPlayedByKind = null,
) {
  if (activeEventVoices >= MAX_HORDE_EVENT_VOICES) {
    return { allowed: false, reason: 'voice_cap' };
  }
  const sGain = Number.isFinite(spanGain) ? clamp01(spanGain) : 1.0;
  if (sGain <= 0.005) {
    return { allowed: false, reason: 'span_muted' };
  }
  const cooldown = EVENT_COOLDOWN_SEC[kind] ?? 0.14;
  const lastT = lastPlayedByKind && Number.isFinite(lastPlayedByKind[kind]) ? lastPlayedByKind[kind] : -Infinity;
  if (nowSec - lastT < cooldown) {
    return { allowed: false, reason: 'throttled' };
  }

  const lx = Number.isFinite(listenerPos?.x) ? listenerPos.x : 0;
  const ly = Number.isFinite(listenerPos?.y) ? listenerPos.y : 120;
  const lz = Number.isFinite(listenerPos?.z) ? listenerPos.z : 0;
  const dx = (Number(x) || 0) - lx;
  const dz = (Number(z) || 0) - lz;
  const dist2D = Math.hypot(dx, dz);

  const useFog = !fogRevealOverride && Boolean(
    fogSnapshot && fogSnapshot.enabled && fogSnapshot.currRGBA && fogSnapshot.width >= 2 && fogSnapshot.height >= 2,
  );
  const visible = !useFog || sampleHordeFogVisibleExact(
    x,
    z,
    false,
    fogSnapshot.currRGBA,
    fogSnapshot.width,
    fogSnapshot.height,
    fogSnapshot.bounds?.minX ?? -4425,
    fogSnapshot.bounds?.minZ ?? -4150,
    Math.max(1, (fogSnapshot.bounds?.maxX ?? 4575) - (fogSnapshot.bounds?.minX ?? -4425)),
    Math.max(1, (fogSnapshot.bounds?.maxZ ?? 4850) - (fogSnapshot.bounds?.minZ ?? -4150)),
  );

  if (!visible && dist2D > HORDE_FOG_EVENT_MAX_M) {
    return { allowed: false, reason: 'fog_occluded' };
  }
  if (visible && dist2D > HORDE_AUDIBLE_MAX_M) {
    return { allowed: false, reason: 'out_of_range' };
  }

  const cnt = Math.max(1, Math.floor(Number(count) || 1));
  const polyAtten = 1 / Math.sqrt(Math.max(1, activeEventVoices + 1));
  const burstBoost = clamp(0.68 + 0.14 * Math.log2(cnt), 0.68, 1.15);

  let trackKey = 'death_fall';
  if (kind === 'melee') trackKey = 'melee_hit';
  else if (kind === 'attack') trackKey = cnt >= 6 ? 'swarm_attack' : 'attack_roar';

  if (visible) {
    const dist3D = Math.hypot(dx, ly * 0.45, dz);
    const distGain = computeVisibleDistGain(dist3D);
    if (distGain <= 0.015) return { allowed: false, reason: 'inaudible' };
    const rx = Number.isFinite(cameraRight?.x) ? cameraRight.x : 1;
    const rz = Number.isFinite(cameraRight?.z) ? cameraRight.z : 0;
    const rLen = Math.hypot(rx, rz) || 1;
    const pan = clamp(((dx * rx + dz * rz) / (rLen * Math.max(120, dist3D))) * 0.76, -0.68, 0.68);
    const baseGain = kind === 'melee' ? 0.34 : kind === 'death' ? 0.30 : 0.24;
    const gain = clamp(baseGain * distGain * burstBoost * polyAtten, 0, 0.38);
    if (lastPlayedByKind) lastPlayedByKind[kind] = nowSec;
    return {
      allowed: true,
      trackKey,
      bucket: selectBucketByDist(dist3D),
      dryRoute: dist3D <= HORDE_DRY_ROUTE_MAX_DIST_M,
      lpfHz: kind === 'melee' ? 3200 : kind === 'death' ? 2800 : 2400,
      pan: Number(pan.toFixed(4)),
      panLane: selectPanLane(pan),
      gain,
      rate: 0.92 + (((hashUint32(Math.floor(nowSec * 1000) ^ cnt) & 0xff) / 255) * 0.14),
      fogObfuscated: false,
      maxDurSec: kind === 'melee' ? 0.95 : kind === 'death' ? 1.35 : 1.05,
    };
  }

  // 迷雾内近距事件：仅允许低通模糊方位闷响，严禁泄露坐标与准确数量
  const hint = computeFogObfuscatedAudioHint(
    (Math.floor(x / 64) * 31 + Math.floor(z / 64)) | 0,
    x,
    z,
    listenerPos,
    cameraRight,
    nowSec,
    cnt,
  );
  if (!hint.audible) return { allowed: false, reason: 'fog_inaudible' };
  if (lastPlayedByKind) lastPlayedByKind[kind] = nowSec;
  return {
    allowed: true,
    trackKey: kind === 'melee' ? 'melee_hit' : 'attack_roar',
    bucket: 'far',
    dryRoute: false,
    lpfHz: 950,
    pan: hint.pan,
    panLane: hint.panLane,
    gain: clamp(hint.gain * 0.48 * polyAtten, 0, 0.20),
    rate: 0.90,
    fogObfuscated: true,
    maxDurSec: 1.05,
  };
}

/**
 * 裁剪首尾静音、对局部突刺做轻柔软膝盖压制，并为循环样本做长窗等功率交叉淡化（默认 0.75s），
 * 彻底消除短循环复读、硬切咔哒声与刺耳突刺。
 */
function softClipSample(v, knee = 0.30) {
  const av = Math.abs(v);
  if (av <= knee) return v;
  const excess = av - knee;
  const compressed = knee + (1 - knee) * Math.tanh(excess / Math.max(0.05, 1 - knee));
  return v < 0 ? -compressed : compressed;
}

function prepareHordeAudioBuffer(ctx, srcBuf, { loop = false, maxSec = 8.2, crossfadeSec = 0.75, downmixMono = true } = {}) {
  if (!ctx || !srcBuf || srcBuf.length <= 0) return srcBuf;
  const sr = srcBuf.sampleRate;
  const srcChs = Math.max(1, Math.min(2, srcBuf.numberOfChannels));
  const outChs = downmixMono ? 1 : srcChs;
  const len = srcBuf.length;
  const threshold = 0.006;

  let start = 0;
  let end = len - 1;
  const ch0 = srcBuf.getChannelData(0);
  const ch1 = srcChs > 1 ? srcBuf.getChannelData(1) : null;
  while (start < len - 1 && Math.abs(ch0[start]) < threshold) start++;
  while (end > start + 1 && Math.abs(ch0[end]) < threshold) end--;
  // 留 5ms 前导防止切掉起音瞬态
  start = Math.max(0, start - Math.floor(sr * 0.005));
  const maxFrames = Math.floor(sr * maxSec);
  const sliceLen = Math.max(Math.min(len - start, Math.floor(sr * 0.35)), Math.min(end - start + 1, maxFrames));

  const readSample = (c, idx) => (outChs === 1 && ch1)
    ? (ch0[idx] + ch1[idx]) * 0.5
    : srcBuf.getChannelData(c)[idx];

  if (!loop || sliceLen < Math.floor(sr * 0.5)) {
    const out = ctx.createBuffer(outChs, sliceLen, sr);
    const fadeEdge = Math.min(Math.floor(sr * 0.018), Math.floor(sliceLen * 0.15));
    for (let c = 0; c < outChs; c++) {
      const d = out.getChannelData(c);
      for (let i = 0; i < sliceLen; i++) {
        let v = softClipSample(readSample(c, start + i), 0.34);
        if (i < fadeEdge) v *= i / Math.max(1, fadeEdge);
        if (i >= sliceLen - fadeEdge) v *= (sliceLen - 1 - i) / Math.max(1, fadeEdge);
        d[i] = v;
      }
    }
    return out;
  }

  // 循环样本：尾端长窗 crossfadeSec（上限 18%）折返叠加到头部，实现无感平滑长循环
  const xf = Math.min(Math.floor(sr * crossfadeSec), Math.floor(sliceLen * 0.18));
  const loopLen = Math.max(Math.floor(sr * 0.35), sliceLen - xf);
  const out = ctx.createBuffer(outChs, loopLen, sr);
  for (let c = 0; c < outChs; c++) {
    const d = out.getChannelData(c);
    for (let i = 0; i < loopLen; i++) {
      d[i] = softClipSample(readSample(c, start + i), 0.28);
    }
    for (let i = 0; i < xf; i++) {
      const a = i / Math.max(1, xf);
      const headW = Math.sin(a * Math.PI * 0.5);
      const tailW = Math.cos(a * Math.PI * 0.5);
      const headV = softClipSample(readSample(c, start + i), 0.28);
      const tailV = softClipSample(readSample(c, start + loopLen + i), 0.28);
      d[i] = headV * headW + tailV * tailW;
    }
  }
  return out;
}

/**
 * 9km 尸群 3D 空间群声 WebAudio 执行器（三层克制声景：1 路统一可见底床 + 近景稀疏单发点缀 + 迷雾远距脱敏闷响）。
 * 严格寄生于 VehicleSpatialAudioController.battlefieldBus，零自建 AudioContext，零逐只建声源。
 * 可见近/中景走 hordeDryInput 绕开 3.6s 滚雷混响，直接汇入统一压缩限幅母线。
 */
export class HordeSpatialAudioEngine {
  constructor({ spatialAudio = null, manifestUrl = '/api/horde-audio-manifest', fetchImpl = null } = {}) {
    this.spatialAudio = spatialAudio || null;
    this.manifestUrl = manifestUrl;
    this._fetch = typeof fetchImpl === 'function'
      ? fetchImpl
      : (typeof fetch === 'function' ? (...args) => fetch(...args) : null);

    this.disposed = false;
    this.manifestStatus = 'idle'; // 'idle' | 'loading' | 'ready' | 'degraded' | 'error'
    this.manifest = null;
    this._manifestPromise = null;
    this.buffers = new Map();
    this._loadingTracks = new Map();

    this._planScratch = createHordeAcousticPlanScratch(MAX_CLUSTERS);
    this._prevActiveIds = new Set();
    this._nextActiveIds = new Set();
    this._lastStepSec = -Infinity;
    this._lastEventByKind = { attack: -Infinity, melee: -Infinity, death: -Infinity };
    this._acousticFrame = {
      ready: false,
      enabled: false,
      paused: false,
      volume: 0,
      spanGain: 0,
      context: null,
      bus: null,
      listenerPos: { x: 0, y: 120, z: 0 },
      cameraRight: { x: 1, y: 0, z: 0 },
    };

    // 4 个持久化声槽：Slot 0 专供统一可见底床（零切台），其余槽供迷雾远距模糊声按 ID 复用
    this._clusterVoices = Array.from({ length: MAX_CLUSTER_AMBIENCE_VOICES }, () => ({
      active: false,
      clusterId: -1,
      trackKey: '',
      bucket: '',
      dryRoute: false,
      panLane: -1,
      source: null,
      hpf: null,
      filter: null,
      panner: null,
      gainNode: null,
      connectedDest: null,
      targetGain: 0,
      fogObfuscated: false,
    }));

    this._activeEventNodes = new Set();
    this._eventsPlayed = 0;
    this._eventsThrottled = 0;
    this._ambientAccentsPlayed = 0;
    this._fogEventsObfuscated = 0;
    this._lastError = null;
    this._stepCalls = 0;
    this._lastAttackPulseSec = -Infinity;
    this._lastWakeRoarSec = -Infinity;
    this._lastGibImpactSec = -Infinity;
    this._gibImpactPlayed = 0;
    this._prevVisibleActiveRatio = 0;
    this._nextAmbientAccentSec = 1.6;
  }

  attachSpatialAudio(spatialAudio) {
    if (this.spatialAudio === spatialAudio) return;
    this._stopAllVoicesImmediate();
    this.spatialAudio = spatialAudio || null;
  }

  _readFrame() {
    const out = this._acousticFrame;
    const sp = this.spatialAudio;
    if (!sp || sp.disposed) {
      out.ready = false;
      out.enabled = false;
      out.paused = false;
      out.volume = 0;
      out.spanGain = 0;
      out.context = null;
      out.bus = null;
      return out;
    }
    if (typeof sp.getBattlefieldAcousticFrame === 'function') {
      return sp.getBattlefieldAcousticFrame(out);
    }
    const ctx = sp.listener?.context || null;
    const bus = sp.battlefieldBus || null;
    out.enabled = Boolean(sp.enabled);
    out.paused = Boolean(sp.paused);
    out.volume = Number.isFinite(sp.volume) ? sp.volume : 0;
    out.spanGain = Number.isFinite(sp.spanGain) ? sp.spanGain : 1;
    out.context = ctx;
    out.bus = bus;
    out.ready = Boolean(out.enabled && !out.paused && ctx && bus && ctx.state === 'running');
    if (sp._engineVirtualListenerPos) {
      out.listenerPos.x = sp._engineVirtualListenerPos.x;
      out.listenerPos.y = sp._engineVirtualListenerPos.y;
      out.listenerPos.z = sp._engineVirtualListenerPos.z;
    }
    return out;
  }

  async _ensureManifest() {
    if (this.disposed || this.manifestStatus === 'ready' || this.manifestStatus === 'degraded') {
      return this.manifest;
    }
    if (!this._fetch) {
      this.manifestStatus = 'degraded';
      return null;
    }
    if (!this._manifestPromise) {
      this.manifestStatus = 'loading';
      this._manifestPromise = this._fetch(this.manifestUrl, { cache: 'no-store' })
        .then(r => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then(data => {
          if (this.disposed) return null;
          this.manifest = data;
          this.manifestStatus = data?.available && data?.tracks && Object.keys(data.tracks).length > 0
            ? 'ready'
            : 'degraded';
          if (this.manifestStatus === 'ready') {
            const frame = this._readFrame();
            if (frame.ready && frame.context) {
              // 后台预热核心 4 轨：统一底床 + 稀疏点缀 + 死亡 + 砸车命中
              this._ensureTrackBuffer('swarm_loop', frame.context);
              this._ensureTrackBuffer('attack_roar', frame.context);
              this._ensureTrackBuffer('death_fall', frame.context);
              this._ensureTrackBuffer('melee_hit', frame.context);
            }
          }
          return data;
        })
        .catch(err => {
          this._lastError = err?.message || String(err);
          this.manifestStatus = 'degraded';
          this._manifestPromise = null;
          return null;
        });
    }
    return this._manifestPromise;
  }

  _ensureGibImpactBuffer(ctx) {
    if (this.disposed || !ctx || typeof ctx.createBuffer !== 'function') return null;
    const cached = this.buffers.get('gib_impact');
    if (cached) return cached;
    const sr = Math.max(16000, Math.min(48000, Math.round(ctx.sampleRate || 44100)));
    const len = Math.floor(sr * 0.16);
    const buf = ctx.createBuffer(1, len, sr);
    const ch = buf.getChannelData(0);
    // 确定性合成：低频闷击冲量 (145Hz -> 46Hz) + 湿润脆裂滤波噪声（零外部音频依赖）
    let lp = 0;
    let seed = 0x51a7c3d1;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const white = ((seed >>> 8) / 16777216) * 2 - 1;
      // 湿润中低频噪声（简易一阶低通）
      lp += (white - lp) * 0.24;
      const thumpEnv = Math.exp(-t * 34.0);
      const freq = 46 + 102 * Math.exp(-t * 42.0);
      const thump = Math.sin(2 * Math.PI * freq * t) * thumpEnv * 0.72;
      // 两段极短脆裂颗粒感（首击 0ms + 次溅 38ms）
      const crunch1 = Math.exp(-t * 48.0) * (white * 0.35 + lp * 0.65) * 0.75;
      const dt2 = t - 0.038;
      const crunch2 = dt2 > 0 ? Math.exp(-dt2 * 52.0) * (lp * 0.85) * 0.42 : 0;
      const fadeOut = i > len - 640 ? (len - i) / 640 : 1.0;
      ch[i] = clamp((thump + crunch1 + crunch2) * fadeOut, -0.92, 0.92);
    }
    this.buffers.set('gib_impact', buf);
    return buf;
  }

  _ensureTrackBuffer(trackKey, ctx) {
    if (this.disposed || !ctx || !trackKey) return null;
    if (trackKey === 'gib_impact') return this._ensureGibImpactBuffer(ctx);
    const cached = this.buffers.get(trackKey);
    if (cached) return cached;
    if (this.manifestStatus !== 'ready') {
      this._ensureManifest();
      return null;
    }
    const spec = this.manifest?.tracks?.[trackKey];
    if (!spec?.url || !this._fetch) return null;
    if (this._loadingTracks.has(trackKey)) return null;

    const p = this._fetch(spec.url)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then(arr => ctx.decodeAudioData(arr))
      .then(rawBuf => {
        if (this.disposed) return null;
        const prepared = prepareHordeAudioBuffer(ctx, rawBuf, {
          loop: Boolean(spec.loop),
          maxSec: spec.loop ? 8.2 : 1.9,
          crossfadeSec: 0.75,
        });
        this.buffers.set(trackKey, prepared);
        return prepared;
      })
      .catch(err => {
        this._lastError = err?.message || String(err);
        return null;
      })
      .finally(() => {
        this._loadingTracks.delete(trackKey);
      });
    this._loadingTracks.set(trackKey, p);
    return null;
  }

  _resolveBusInput(bus, bucket, panLane, dryRoute = false, hasLocalPanner = false) {
    if (dryRoute) {
      const dry = bus?.hordeDryInput || bus?.gunDryInput;
      if (dry) return dry;
    }
    const b = bus?.[bucket] || bus?.mid || bus?.far;
    if (!b) return null;
    if (hasLocalPanner && b.input) return b.input;
    const lane = clamp(panLane | 0, 0, (b.panInputs?.length || 1) - 1);
    return b.panInputs?.[lane] || b.input || null;
  }

  _releaseClusterVoice(v) {
    if (!v) return;
    if (v.source) {
      try { v.source.stop(); } catch {}
      try { v.source.disconnect(); } catch {}
      v.source = null;
    }
    if (v.hpf) {
      try { v.hpf.disconnect(); } catch {}
      v.hpf = null;
    }
    if (v.filter) {
      try { v.filter.disconnect(); } catch {}
      v.filter = null;
    }
    if (v.panner) {
      try { v.panner.disconnect(); } catch {}
      v.panner = null;
    }
    if (v.gainNode) {
      try { v.gainNode.disconnect(); } catch {}
      v.gainNode = null;
    }
    v.connectedDest = null;
    v.active = false;
    v.clusterId = -1;
    v.trackKey = '';
    v.bucket = '';
    v.dryRoute = false;
    v.panLane = -1;
    v.targetGain = 0;
    v.fogObfuscated = false;
  }

  _fadeOutAllClusterVoices(ctx) {
    const now = ctx?.currentTime ?? 0;
    for (let i = 0; i < this._clusterVoices.length; i++) {
      const v = this._clusterVoices[i];
      if (!v.active) continue;
      v.targetGain = 0;
      if (v.gainNode && ctx) {
        try {
          v.gainNode.gain.setTargetAtTime(0, now, 0.06);
        } catch {}
      }
    }
  }

  _stopAllVoicesImmediate() {
    for (let i = 0; i < this._clusterVoices.length; i++) {
      this._releaseClusterVoice(this._clusterVoices[i]);
    }
    for (const ev of [...this._activeEventNodes]) {
      try { ev.source?.stop?.(); } catch {}
      try { ev.source?.disconnect?.(); } catch {}
      try { ev.filter?.disconnect?.(); } catch {}
      try { ev.panner?.disconnect?.(); } catch {}
      try { ev.gainNode?.disconnect?.(); } catch {}
      this._activeEventNodes.delete(ev);
    }
    this._prevActiveIds.clear();
  }

  step({ state, clusters, fogSnapshot = null, fogRevealOverride = false, nowSec = 0, active = true } = {}) {
    if (this.disposed) return;
    const frame = this._readFrame();
    if (!active || !clusters || !(clusters.clusterCount > 0)) {
      if (frame.context) this._fadeOutAllClusterVoices(frame.context);
      else this._stopAllVoicesImmediate();
      this._planScratch.activeCount = 0;
      this._planScratch.visibleVoiceCount = 0;
      this._planScratch.fogObfuscatedVoiceCount = 0;
      return;
    }

    // 10Hz 调度节流（每 0.10s 更新一次声景参数，零主循环负担）
    const safeNow = Number.isFinite(nowSec) ? nowSec : 0;
    if (safeNow >= this._lastStepSec && safeNow - this._lastStepSec < 0.095) {
      return;
    }
    this._lastStepSec = safeNow;
    this._stepCalls++;

    // 先跑纯规则调度（即使音频被静音，也能维持只读规划遥测但不播放任何声音）
    const plan = planHordeAcousticVoices({
      clusters,
      state,
      listenerPos: frame.listenerPos,
      cameraRight: frame.cameraRight,
      fogSnapshot,
      fogRevealOverride,
      prevActiveIds: this._prevActiveIds,
      timeSec: safeNow,
      spanGain: frame.enabled && !frame.paused ? frame.spanGain : 0,
    }, this._planScratch);

    this._nextActiveIds.clear();
    for (let i = 0; i < plan.activeCount; i++) {
      this._nextActiveIds.add(plan.voices[i].clusterId);
    }
    const swap = this._prevActiveIds;
    this._prevActiveIds = this._nextActiveIds;
    this._nextActiveIds = swap;

    // 严格遵守开关、暂停与首次手势解锁边界
    if (!frame.ready || !frame.context || !frame.bus || frame.spanGain <= 0.005) {
      if (frame.context) this._fadeOutAllClusterVoices(frame.context);
      return;
    }

    const ctx = frame.context;
    const bus = frame.bus;
    const clock = ctx.currentTime;
    const canLocalPan = typeof ctx.createStereoPanner === 'function';

    if (this.manifestStatus === 'idle') {
      this._ensureManifest();
    }

    for (let slotIdx = 0; slotIdx < MAX_CLUSTER_AMBIENCE_VOICES; slotIdx++) {
      const desired = plan.voices[slotIdx];
      const v = this._clusterVoices[slotIdx];
      if (!desired.active || desired.gain <= 0.004) {
        if (v.active && v.gainNode) {
          v.targetGain = 0;
          try { v.gainNode.gain.setTargetAtTime(0, clock, 0.08); } catch {}
          if (v.gainNode.gain.value < 0.002) {
            this._releaseClusterVoice(v);
          }
        }
        continue;
      }

      const buf = this._ensureTrackBuffer(desired.trackKey, ctx);
      if (!buf) continue;

      const useLocalPan = canLocalPan && !desired.fogObfuscated;
      const dest = this._resolveBusInput(bus, desired.bucket, desired.panLane, desired.dryRoute, useLocalPan);
      if (!dest) continue;

      // 仅首次起播或音轨/声像模式切换时建链，日常运行全靠参数平滑调制，彻底消除切台噗声
      if (!v.source || v.trackKey !== desired.trackKey || Boolean(v.panner) !== useLocalPan) {
        this._releaseClusterVoice(v);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.playbackRate.value = desired.playbackRate;

        const hpf = ctx.createBiquadFilter();
        hpf.type = 'highpass';
        hpf.Q.value = 0.707;
        hpf.frequency.value = desired.hpfHz || 150;

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 0.707;
        filter.frequency.value = desired.lpfHz;

        const panner = useLocalPan ? ctx.createStereoPanner() : null;
        if (panner) panner.pan.value = desired.pan;

        const gainNode = ctx.createGain();
        gainNode.gain.value = 0.0001;

        src.connect(hpf);
        hpf.connect(filter);
        if (panner) {
          filter.connect(panner);
          panner.connect(gainNode);
        } else {
          filter.connect(gainNode);
        }
        gainNode.connect(dest);

        const offset = ((hashUint32((desired.clusterId | 0) + slotIdx * 17) & 0xffff) / 65535) * Math.max(0.05, buf.duration - 0.05);
        src.start(clock, offset);

        v.source = src;
        v.hpf = hpf;
        v.filter = filter;
        v.panner = panner;
        v.gainNode = gainNode;
        v.connectedDest = dest;
        v.trackKey = desired.trackKey;
        v.bucket = desired.bucket;
        v.dryRoute = desired.dryRoute;
        v.panLane = desired.panLane;
        v.active = true;
      } else if (v.connectedDest !== dest) {
        try {
          v.gainNode.disconnect();
          v.gainNode.connect(dest);
          v.connectedDest = dest;
          v.bucket = desired.bucket;
          v.dryRoute = desired.dryRoute;
          v.panLane = desired.panLane;
        } catch {}
      }

      v.clusterId = desired.clusterId;
      v.targetGain = desired.gain;
      v.fogObfuscated = desired.fogObfuscated;
      try {
        v.gainNode.gain.setTargetAtTime(desired.gain, clock, 0.14);
        if (v.hpf) v.hpf.frequency.setTargetAtTime(desired.hpfHz || 150, clock, 0.16);
        v.filter.frequency.setTargetAtTime(desired.lpfHz, clock, 0.16);
        v.source.playbackRate.setTargetAtTime(desired.playbackRate, clock, 0.16);
        if (v.panner) v.panner.pan.setTargetAtTime(desired.pan, clock, 0.12);
      } catch {}

      // 若视野内团簇处于近战攻击态，按克制冷却（1.45s）触发 1 次干声短促嘶吼点缀
      if (!desired.fogObfuscated && desired.behaviorKind === 'attack' && safeNow - this._lastAttackPulseSec >= 1.45) {
        this._lastAttackPulseSec = safeNow;
        this._spawnTransientFromPlan({
          kind: 'attack',
          trackKey: 'attack_roar',
          bucket: desired.bucket,
          dryRoute: desired.dryRoute,
          lpfHz: 2400,
          pan: desired.pan,
          panLane: desired.panLane,
          gain: clamp(desired.gain * 0.78, 0.05, 0.20),
          rate: 0.94 + ((hashUint32(slotIdx + Math.floor(safeNow * 10)) & 0xff) / 255) * 0.12,
          maxDurSec: 0.95,
          fogObfuscated: false,
        }, ctx, bus);
      }
    }

    // 惊醒脉冲：当可见尸群从静默待机瞬间跃迁为大规模惊醒冲锋时，触发 1 声干净干声惊醒低吼
    if (
      plan.visibleVoiceCount > 0 &&
      this._prevVisibleActiveRatio <= 0.04 &&
      plan.visibleActiveRatio >= 0.12 &&
      safeNow - this._lastWakeRoarSec >= 3.5
    ) {
      this._lastWakeRoarSec = safeNow;
      this._spawnTransientFromPlan({
        kind: 'wake_roar',
        trackKey: 'attack_roar',
        bucket: 'near',
        dryRoute: true,
        lpfHz: 2400,
        pan: plan.accentPan,
        panLane: plan.accentPanLane,
        gain: clamp(plan.accentGain * 1.15, 0.08, 0.18),
        rate: 0.92,
        maxDurSec: 1.05,
        fogObfuscated: false,
      }, ctx, bus);
    }
    this._prevVisibleActiveRatio = plan.visibleActiveRatio;

    // 第 2 层：近景稀疏偶发单发点缀（仅拉近且非纯静止待机时，每 2.4s ~ 4.4s 轻柔点缀 1 声短低吼）
    if (
      plan.visibleVoiceCount > 0 &&
      !plan.visibleRestingOnly &&
      plan.totalVisibleAlive >= 3 &&
      plan.nearestVisibleDist3D <= HORDE_AMBIENT_ACCENT_MAX_DIST_M &&
      frame.spanGain > 0.30 &&
      safeNow >= this._nextAmbientAccentSec
    ) {
      const h = hashUint32(Math.floor(safeNow * 100) ^ (plan.totalVisibleAlive * 31));
      const jitterSec = 2.4 + ((h & 0xff) / 255) * 2.0; // 2.4s ~ 4.4s 稀疏随机间隔
      this._nextAmbientAccentSec = safeNow + jitterSec;
      const accentGain = clamp(plan.accentGain * (plan.accentBehaviorKind === 'chase' ? 1.0 : 0.75), 0.04, 0.13);
      const played = this._spawnTransientFromPlan({
        kind: 'ambient_accent',
        trackKey: 'attack_roar',
        bucket: 'near',
        dryRoute: true,
        lpfHz: plan.accentBehaviorKind === 'chase' ? 2250 : 1900,
        pan: plan.accentPan,
        panLane: plan.accentPanLane,
        gain: accentGain,
        rate: 0.88 + (((h >>> 8) & 0xff) / 255) * 0.18,
        maxDurSec: 0.72 + (((h >>> 16) & 0xff) / 255) * 0.30,
        fogObfuscated: false,
      }, ctx, bus);
      if (played) this._ambientAccentsPlayed++;
    }
  }

  _spawnTransientFromPlan(evPlan, ctx, bus) {
    if (this.disposed || !ctx || !bus || !evPlan) return false;
    if (this._activeEventNodes.size >= MAX_HORDE_EVENT_VOICES) {
      this._eventsThrottled++;
      return false;
    }
    const buf = this._ensureTrackBuffer(evPlan.trackKey, ctx);
    if (!buf) return false;
    const useLocalPan = typeof ctx.createStereoPanner === 'function' && !evPlan.fogObfuscated;
    const dest = this._resolveBusInput(bus, evPlan.bucket, evPlan.panLane, Boolean(evPlan.dryRoute), useLocalPan);
    if (!dest) return false;

    const clock = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = false;
    src.playbackRate.value = evPlan.rate || 1.0;

    let filter = null;
    if (typeof ctx.createBiquadFilter === 'function' && Number.isFinite(evPlan.lpfHz)) {
      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.707;
      filter.frequency.value = evPlan.lpfHz;
    }

    const panner = useLocalPan ? ctx.createStereoPanner() : null;
    if (panner) panner.pan.value = clamp(Number(evPlan.pan) || 0, -0.72, 0.72);

    const gainNode = ctx.createGain();
    const dur = Math.min(buf.duration / Math.max(0.5, evPlan.rate || 1), evPlan.maxDurSec || 1.15);
    gainNode.gain.setValueAtTime(0.0001, clock);
    gainNode.gain.linearRampToValueAtTime(evPlan.gain, clock + 0.025);
    gainNode.gain.setValueAtTime(evPlan.gain, clock + Math.max(0.05, dur - 0.16));
    gainNode.gain.exponentialRampToValueAtTime(0.0001, clock + Math.max(0.10, dur));

    let chain = src;
    if (filter) {
      chain.connect(filter);
      chain = filter;
    }
    if (panner) {
      chain.connect(panner);
      chain = panner;
    }
    chain.connect(gainNode);
    gainNode.connect(dest);

    const record = { source: src, filter, panner, gainNode };
    this._activeEventNodes.add(record);
    const cleanup = () => {
      try { src.disconnect(); } catch {}
      try { filter?.disconnect?.(); } catch {}
      try { panner?.disconnect?.(); } catch {}
      try { gainNode.disconnect(); } catch {}
      this._activeEventNodes.delete(record);
    };
    src.onended = cleanup;

    try {
      src.start(clock, 0, dur + 0.02);
      this._eventsPlayed++;
      if (evPlan.fogObfuscated) this._fogEventsObfuscated++;
      return true;
    } catch {
      cleanup();
      return false;
    }
  }

  /**
   * 消费帧内合并后的群事件（集群死亡 / 近战砸车命中），零逐只声源，防抖 + 1/√n 压低。
   */
  notifyCombatBurst({
    kind = 'death',
    x = 0,
    z = 0,
    count = 1,
    gibCount = 0,
    nowSec = 0,
    fogSnapshot = null,
    fogRevealOverride = false,
  } = {}) {
    if (this.disposed || count <= 0) return false;
    const frame = this._readFrame();
    if (!frame.ready || !frame.context || !frame.bus) return false;
    const ev = evaluateHordeTransientEvent({
      kind,
      x,
      z,
      count,
      nowSec,
      listenerPos: frame.listenerPos,
      cameraRight: frame.cameraRight,
      fogSnapshot,
      fogRevealOverride,
      activeEventVoices: this._activeEventNodes.size,
      spanGain: frame.spanGain,
    }, this._lastEventByKind);
    if (!ev.allowed) {
      if (ev.reason === 'throttled' || ev.reason === 'voice_cap') this._eventsThrottled++;
      return false;
    }
    const played = this._spawnTransientFromPlan(ev, frame.context, frame.bus);
    // SCAV-61：可见区集群击杀 / 爆浆解体叠加低频闷脆打击瞬态层（严格不越过迷雾与声道硬顶）
    if (
      kind === 'death' &&
      !ev.fogObfuscated &&
      (gibCount > 0 || count >= 3) &&
      nowSec - this._lastGibImpactSec >= 0.11 &&
      this._activeEventNodes.size < MAX_HORDE_EVENT_VOICES
    ) {
      this._lastGibImpactSec = nowSec;
      const gibWeight = Math.min(1.0, (gibCount > 0 ? 0.55 + Math.log2(1 + gibCount) * 0.22 : 0.38));
      const crunchPlayed = this._spawnTransientFromPlan({
        kind: 'gib_impact',
        trackKey: 'gib_impact',
        bucket: ev.bucket,
        dryRoute: ev.dryRoute,
        lpfHz: gibCount > 0 ? 1850 : 1450,
        pan: ev.pan,
        panLane: ev.panLane,
        gain: clamp(ev.gain * (0.72 + gibWeight * 0.55), 0.06, 0.24),
        rate: clamp(0.86 + ((hashUint32(Math.floor(nowSec * 60) ^ (count * 17)) & 0xff) / 255) * 0.28, 0.82, 1.18),
        maxDurSec: 0.18,
        fogObfuscated: false,
      }, frame.context, frame.bus);
      if (crunchPlayed) this._gibImpactPlayed++;
    }
    return played;
  }

  getDebugStats() {
    const frame = this._readFrame();
    const sp = this.spatialAudio;
    if (sp && typeof sp.sampleAnalyserPeak === 'function') {
      sp.sampleAnalyserPeak();
    }
    let activeAmbience = 0;
    let dryRouteActive = false;
    let liveNodeCount = 0;
    for (let i = 0; i < this._clusterVoices.length; i++) {
      const v = this._clusterVoices[i];
      if (v.active && v.targetGain > 0.004) {
        activeAmbience++;
        if (v.dryRoute) dryRouteActive = true;
      }
      if (v.source) liveNodeCount++;
      if (v.hpf) liveNodeCount++;
      if (v.filter) liveNodeCount++;
      if (v.panner) liveNodeCount++;
      if (v.gainNode) liveNodeCount++;
    }
    for (const ev of this._activeEventNodes) {
      if (ev.source) liveNodeCount++;
      if (ev.filter) liveNodeCount++;
      if (ev.panner) liveNodeCount++;
      if (ev.gainNode) liveNodeCount++;
    }

    // 对外遥测严格脱敏：迷雾内槽位绝不暴露真实坐标或人数，只暴露模糊属性
    const plannedVoices = [];
    for (let i = 0; i < this._planScratch.activeCount; i++) {
      const pv = this._planScratch.voices[i];
      plannedVoices.push({
        slot: i,
        fogObfuscated: pv.fogObfuscated,
        dryRoute: pv.dryRoute,
        behaviorKind: pv.behaviorKind,
        trackKey: pv.trackKey,
        bucket: pv.bucket,
        pan: pv.pan,
        panLane: pv.panLane,
        gain: Number(pv.gain.toFixed(4)),
        lpfHz: pv.lpfHz,
        sizeTier: pv.sizeTier,
        coarseSector: pv.coarseSector,
      });
    }

    return {
      version: HORDE_AUDIO_VERSION,
      soundscapeMode: HORDE_SOUNDSCAPE_MODE,
      disposed: this.disposed,
      attachedToBattlefieldBus: Boolean(frame.bus),
      dryRouteActive,
      enabled: frame.enabled,
      audioEnabled: frame.enabled,
      audioPaused: frame.paused,
      audioVolume: Number((frame.volume || 0).toFixed(3)),
      spanGain: Number((frame.spanGain || 0).toFixed(4)),
      contextState: frame.context?.state || 'uninitialized',
      manifestStatus: this.manifestStatus,
      loadedTrackCount: this.buffers.size,
      loadedTracks: Array.from(this.buffers.keys()),
      maxAmbienceVoices: MAX_CLUSTER_AMBIENCE_VOICES,
      maxVisibleBedVoices: MAX_VISIBLE_BED_VOICES,
      maxEventVoices: MAX_HORDE_EVENT_VOICES,
      activeAmbienceVoices: activeAmbience,
      activeClusterSlots: activeAmbience,
      activeEventVoices: this._activeEventNodes.size,
      activeVoices: activeAmbience + this._activeEventNodes.size,
      totalActiveVoices: activeAmbience + this._activeEventNodes.size,
      plannedVoiceCount: this._planScratch.activeCount,
      visibleVoiceCount: this._planScratch.visibleVoiceCount,
      fogObfuscatedVoiceCount: this._planScratch.fogObfuscatedVoiceCount,
      plannedVoices,
      eventsPlayed: this._eventsPlayed,
      ambientAccentsPlayed: this._ambientAccentsPlayed,
      eventsThrottled: this._eventsThrottled,
      fogEventsObfuscated: this._fogEventsObfuscated,
      liveNodeCount,
      masterRms: Number((sp?.rms || 0).toFixed(6)),
      masterPeak: Number((sp?.peak || 0).toFixed(6)),
      maxObservedPeak: Number((sp?.maxObservedPeak || 0).toFixed(6)),
      stepCalls: this._stepCalls,
      lastError: this._lastError,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._stopAllVoicesImmediate();
    this.buffers.clear();
    this._loadingTracks.clear();
    this.manifest = null;
    this._manifestPromise = null;
    this.spatialAudio = null;
  }
}
