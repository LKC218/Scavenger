import { buildGunshipRig } from './AC130J机体.mjs';
import { isGunshipSlug } from './固定翼炮艇档案.mjs';
/**
 * Scavenger 9km 战场载具动效控制模块（Stage 2）：
 * - 129 车通用刚体姿态动画（地面 4 点高程贴坡 + 加减速点头抬头；旋翼悬停呼吸 + 速度前倾/侧倾；固定翼/无人机角速度压坡度滚转）；
 * - 已有 37+ 车可动部件驱动（main_rotor + 防频闪模糊圆盘、tail_rotor、tilt_nacelle_left/right、rotor_left/right、turret、barrel、gun、radar）；
 * - 支持 6 款旋翼/倾转旋翼运输机型（CH-53K/E、CH-47/MH-47G 纵列反向双桨、MV-22B/CV-22B 0°↔90° 倾转短舱+双桨）挂载与驱动；
 * - 采用外层 u.node（世界位置 + 水平航向 +Z）与内层 rigBodyGroup/modelAlignGroup（-Z -> +Z 校准 + 局部姿态）防万向锁分层。
 * - 无顶层 Three.js / DOM 依赖，支持在 Node ESM 纯规则测试中直接导入求值。
 */

import { wrapAngleRad } from '../交互系统/契约与仲裁.mjs';
import {
  createProceduralRotorBlurDisc,
  createRotorcraftExhaustHeatRig,
  createTiltrotorNacelleExhaustRigs,
  createRotorTipLightRig,
  estimateMainRotorDiscMetrics,
  estimateTailRotorDiscMetrics,
  resolveRotorcraftVisualProfile,
  updateRotorBlurDiscUniforms,
} from './旋翼外观特效.mjs';
import { createVehicleLightsRig } from './载具指示灯系统.mjs';

const DEG2RAD = Math.PI / 180;
export const TILTROTOR_MIN_DEG = 0;
export const TILTROTOR_MAX_DEG = 90;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function expDampFactor(lambda, dt) {
  return 1 - Math.exp(-Math.max(0, lambda) * Math.max(0, dt));
}

function lerp(a, b, alpha) {
  return a + (b - a) * alpha;
}

function lerpAngle(current, target, alpha) {
  return wrapAngleRad(current + wrapAngleRad(target - current) * alpha);
}

/**
 * 纯数值 4 点高程差分贴坡求解器（供地面载具使用，可在 Node 单测）。
 * 约定外层容器局部 +Z 为行进前方，+X 为车身左侧（Right-Hand Y-up）。
 * - 上坡（前方高于后方）时车头上仰 -> rotation.x < 0；
 * - 左侧高于右侧时左侧抬起 -> rotation.z > 0。
 */
export function computeGroundTerrainTilt(support, x, z, yaw = 0, halfLen = 2.4, halfWid = 1.4) {
  const queryH = (sx, sz) => {
    const h = support?.heightAt?.(sx, sz);
    return Number.isFinite(h) ? h : null;
  };
  const hCenter = queryH(x, z) ?? 0;
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  const leftX = Math.cos(yaw);
  const leftZ = -Math.sin(yaw);

  const hF = queryH(x + fwdX * halfLen, z + fwdZ * halfLen) ?? hCenter;
  const hB = queryH(x - fwdX * halfLen, z - fwdZ * halfLen) ?? hCenter;
  const hL = queryH(x + leftX * halfWid, z + leftZ * halfWid) ?? hCenter;
  const hR = queryH(x - leftX * halfWid, z - leftZ * halfWid) ?? hCenter;

  const rawPitch = -Math.atan2(hF - hB, Math.max(0.5, 2 * halfLen));
  const rawRoll = Math.atan2(hL - hR, Math.max(0.5, 2 * halfWid));
  const maxPitch = 22 * DEG2RAD;
  const maxRoll = 18 * DEG2RAD;

  return {
    pitch: clamp(rawPitch, -maxPitch, maxPitch) || 0,
    roll: clamp(rawRoll, -maxRoll, maxRoll) || 0,
    hCenter,
    hF,
    hB,
    hL,
    hR,
  };
}

/**
 * 纯数值固定翼与无人机压坡度滚转求解器。
 * 当向右/左盘旋（yawRate != 0）时，按角速度压出 35°~46° 内侧坡度：
 * 左转 yawRate > 0 -> 左翼 (+X) 下沉 -> rotation.z < 0。
 */
export function computeAircraftBankRoll(yawRate, gain = 1.65, maxDeg = 46) {
  const maxRad = Math.max(1, Number(maxDeg) || 46) * DEG2RAD;
  const yr = Number.isFinite(yawRate) ? yawRate : 0;
  return clamp(-yr * gain, -maxRad, maxRad);
}

/**
 * 纯数值倾转旋翼短舱角度求解器（支持在 Node 单测）：
 * - 约定 0° 为水平巡航前飞态（短舱与桨轴沿航向），90° 为垂直悬停/机降态（旋翼朝天）；
 * - 优先使用显式 targetDeg（钳位 [0, maxDeg]），否则按 mode（hover/transition/cruise）或飞行速度 auto 平滑映射；
 * - 按 slewRateRadPerSec * dt 限速过渡（instant=true 或 dt<=0 时立即到位）。
 */
export function computeTiltrotorNacelleAngle({
  speedMps = 0,
  cruiseSpeedMps = 26,
  mode = 'auto',
  targetDeg = null,
  currentRad = 0,
  dt = 0.016,
  maxDeg = TILTROTOR_MAX_DEG,
  slewRateRadPerSec = 1.35,
  instant = false,
} = {}) {
  const safeMaxDeg = clamp(Number.isFinite(Number(maxDeg)) ? Number(maxDeg) : TILTROTOR_MAX_DEG, 0, 110);
  const maxRad = safeMaxDeg * DEG2RAD;
  let desiredDeg;
  if (targetDeg !== null && targetDeg !== undefined && Number.isFinite(Number(targetDeg))) {
    desiredDeg = clamp(Number(targetDeg), TILTROTOR_MIN_DEG, safeMaxDeg);
  } else {
    const m = String(mode || 'auto').toLowerCase();
    if (m === 'hover' || m === 'vtol' || m === 'vertical') {
      desiredDeg = Math.min(90, safeMaxDeg);
    } else if (m === 'transition' || m === 'approach') {
      desiredDeg = Math.min(45, safeMaxDeg);
    } else if (m === 'cruise' || m === 'airplane' || m === 'horizontal') {
      desiredDeg = 0;
    } else {
      const spd = Math.max(0, Number(speedMps) || 0);
      const cruise = Math.max(8, Number(cruiseSpeedMps) || 26);
      // <=4 m/s 保持 90° 垂直悬停；随速度升至巡航速线性收平至 0°
      const t = clamp((spd - 4) / Math.max(4, cruise - 4), 0, 1);
      desiredDeg = Math.min(90, safeMaxDeg) * (1 - t);
    }
  }
  const targetRad = clamp(desiredDeg * DEG2RAD, 0, maxRad);
  const cur = Number.isFinite(Number(currentRad)) ? clamp(Number(currentRad), 0, maxRad) : targetRad;
  let nextRad = targetRad;
  if (!instant && dt > 0 && Number.isFinite(slewRateRadPerSec) && slewRateRadPerSec > 0) {
    const maxStep = slewRateRadPerSec * dt;
    const diff = targetRad - cur;
    nextRad = Math.abs(diff) <= maxStep ? targetRad : cur + Math.sign(diff) * maxStep;
  }
  return {
    targetRad,
    angleRad: nextRad,
    angleDeg: nextRad / DEG2RAD,
    mode: String(mode || 'auto'),
  };
}

function extractSlotMetaMap(unitMeta) {
  const map = new Map();
  if (Array.isArray(unitMeta?.sl)) {
    for (const item of unitMeta.sl) {
      if (Array.isArray(item) && item[0]) {
        map.set(item[0], {
          pivot: Array.isArray(item[1]) ? item[1] : [0, 0, 0],
          axis: item[2] || 'y',
        });
      }
    }
  }
  if (Array.isArray(unitMeta?.slots)) {
    for (const s of unitMeta.slots) {
      if (s?.slot && !map.has(s.slot)) {
        map.set(s.slot, {
          pivot: Array.isArray(s.pivot) ? s.pivot : [0, 0, 0],
          axis: s.axis || 'y',
        });
      }
    }
  }
  return map;
}

function estimateRotorRadiusAndOffset(THREE, slotNode, axis = 'y', pivotArr = [0, 0, 0]) {
  const defaultRadius = 5.4;
  const defaultOffset = axis === 'z' ? 0.62 : 0.04;
  if (!THREE || !slotNode || typeof THREE.Box3 !== 'function') {
    return { radius: defaultRadius, offset: defaultOffset };
  }
  try {
    slotNode.updateMatrixWorld?.(true);
    const box = new THREE.Box3().setFromObject(slotNode);
    const px = Number(pivotArr?.[0]) || 0;
    const py = Number(pivotArr?.[1]) || 0;
    const pz = Number(pivotArr?.[2]) || 0;
    const minX = box.min.x - px;
    const maxX = box.max.x - px;
    const minY = box.min.y - py;
    const maxY = box.max.y - py;
    const minZ = box.min.z - pz;
    const maxZ = box.max.z - pz;
    if (axis === 'z') {
      const rx = Math.max(Math.abs(minX), Math.abs(maxX));
      const ry = Math.max(Math.abs(minY), Math.abs(maxY));
      const r = Math.max(rx, ry);
      const midZ = (minZ + maxZ) * 0.5;
      return {
        radius: clamp(Number.isFinite(r) ? r : defaultRadius, 2.2, 12.5),
        offset: Number.isFinite(midZ) ? clamp(midZ, 0.12, 1.25) : defaultOffset,
      };
    }
    if (axis === 'x') {
      const ry = Math.max(Math.abs(minY), Math.abs(maxY));
      const rz = Math.max(Math.abs(minZ), Math.abs(maxZ));
      const r = Math.max(ry, rz);
      const midX = (minX + maxX) * 0.5;
      return {
        radius: clamp(Number.isFinite(r) ? r : 1.6, 0.6, 5.0),
        offset: Number.isFinite(midX) ? midX : 0,
      };
    }
    const rx = Math.max(Math.abs(minX), Math.abs(maxX));
    const rz = Math.max(Math.abs(minZ), Math.abs(maxZ));
    const r = Math.max(rx, rz);
    return {
      radius: clamp(Number.isFinite(r) ? r : defaultRadius, 2.2, 12.5),
      offset: defaultOffset,
    };
  } catch {
    return { radius: defaultRadius, offset: defaultOffset };
  }
}

function createRotorBlurDisc(THREE, radiusMeters, { axis = 'y', offset = 0.04, opacity = 0.16 } = {}) {
  const geo = new THREE.RingGeometry(radiusMeters * 0.16, radiusMeters * 0.96, 36);
  if (axis === 'y') {
    geo.rotateX?.(-Math.PI / 2);
  } else if (axis === 'x') {
    geo.rotateY?.(Math.PI / 2);
  }
  const mat = new THREE.MeshBasicMaterial({
    color: 0x1e2422,
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'rotor_blur_disc';
  if (mesh.position?.set) {
    if (axis === 'z') mesh.position.set(0, 0, offset);
    else if (axis === 'x') mesh.position.set(offset, 0, 0);
    else mesh.position.set(0, offset, 0);
  } else if (mesh.position) {
    mesh.position.y = offset;
  }
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.ownsGeoMat = true;
  return mesh;
}

function buildPivotWrapper(THREE, slotNode, slotName, pivotArr) {
  const piv = new THREE.Group();
  piv.name = `pivot_${slotName}`;
  const px = Number(pivotArr?.[0]) || 0;
  const py = Number(pivotArr?.[1]) || 0;
  const pz = Number(pivotArr?.[2]) || 0;
  piv.position.set(px, py, pz);
  if (slotNode) {
    slotNode.position.set(
      slotNode.position.x - px,
      slotNode.position.y - py,
      slotNode.position.z - pz,
    );
    piv.add(slotNode);
  }
  return piv;
}

/**
 * 构建主桨/纵列双桨前倾双层枢轴：外层 tiltGroup 绕局部 -X 前倾对齐实机转轴，
 * 内层 pivot 绕局部 Y 自转，restAlign 反向 +X 抵消使得静止零位移、动态零摆动。
 */
function buildTiltedYawRotorRig(THREE, slotNode, slotName, pivotArr, tiltXDeg = 0) {
  const tiltDeg = Number(tiltXDeg) || 0;
  const tiltRad = tiltDeg * DEG2RAD;
  const px = Number(pivotArr?.[0]) || 0;
  const py = Number(pivotArr?.[1]) || 0;
  const pz = Number(pivotArr?.[2]) || 0;

  if (Math.abs(tiltRad) <= 1e-4) {
    return {
      tiltGroup: null,
      rotorPivot: buildPivotWrapper(THREE, slotNode, slotName, pivotArr),
      tiltDeg: 0,
    };
  }

  const tiltGroup = new THREE.Group();
  tiltGroup.name = `tilt_${slotName}`;
  tiltGroup.position.set(px, py, pz);
  tiltGroup.rotation.x = -tiltRad;

  const rotorPivot = new THREE.Group();
  rotorPivot.name = `pivot_${slotName}`;

  const restAlign = new THREE.Group();
  restAlign.name = `rest_${slotName}`;
  restAlign.rotation.x = tiltRad;

  if (slotNode) {
    slotNode.position.set(
      slotNode.position.x - px,
      slotNode.position.y - py,
      slotNode.position.z - pz,
    );
    restAlign.add(slotNode);
  }
  rotorPivot.add(restAlign);
  tiltGroup.add(rotorPivot);
  return { tiltGroup, rotorPivot, tiltDeg };
}

const KNOWN_VEHICLE_SLOTS = new Set([
  'hull',
  'turret',
  'barrel',
  'main_rotor',
  'tail_rotor',
  'tilt_nacelle_left',
  'tilt_nacelle_right',
  'rotor_left',
  'rotor_right',
  'gun',
  'radar',
]);

/**
 * 构建防万向锁两层容器及 `.scvveh` / 降级模型的精确枢轴部件树：
 * - `rigBodyGroup`：负责地形贴坡 pitch/roll、加减速俯仰、悬停呼吸与固定翼压坡度滚转；
 * - `modelAlignGroup`：负责将 Unity 导出 `.scvveh` 局部车头 `-Z` 旋转 `Math.PI` 对齐外层航向 `+Z`；
 * - 可动部件：`turretPivot` -> `barrelPivot`（炮盾零脱节联动）、`mainRotorPivot`（+ 防频闪模糊圆盘）、`tailRotorPivot`、
 *   `tiltNacelleLeftPivot` -> `rotorLeftPivot`（+ 模糊圆盘）、`tiltNacelleRightPivot` -> `rotorRightPivot`（+ 模糊圆盘）、`gunPivot`、`radarPivot`。
 */
export function buildVehicleRigHierarchy(
  parsedOrScene,
  unitMeta = null,
  { THREE = null, isScvveh = true, linearOutput = true, enableExteriorFx = true } = {},
) {
  const T = THREE || (typeof globalThis !== 'undefined' ? globalThis.THREE : null);
  if (!T) {
    throw new Error('buildVehicleRigHierarchy 需要传入 Three.js 实例 { THREE }');
  }

  const rigBodyGroup = new T.Group();
  rigBodyGroup.name = 'rigBodyGroup';
  rigBodyGroup.rotation.order = 'YXZ';

  const modelAlignGroup = new T.Group();
  modelAlignGroup.name = 'modelAlignGroup';
  modelAlignGroup.rotation.y = isScvveh ? Math.PI : 0;
  rigBodyGroup.add(modelAlignGroup);

  const emptyRig = (slots = [], hull = null) => ({
    rigBodyGroup,
    modelAlignGroup,
    hull,
    turretPivot: null,
    barrelPivot: null,
    mainRotorPivot: null,
    mainTiltGroup: null,
    mainTiltXDeg: 0,
    tailRotorPivot: null,
    tailCantGroup: null,
    tailTiltGroup: null,
    tailCantDeg: 0,
    tailTiltXDeg: 0,
    tailAxis: 'x',
    tailPhaseOffsetRad: 0,
    tiltNacelleLeftPivot: null,
    tiltNacelleRightPivot: null,
    tiltNacelleAxis: 'x',
    rotorLeftPivot: null,
    rotorRightPivot: null,
    rotorLeftAxis: 'z',
    rotorRightAxis: 'z',
    gunPivot: null,
    radarPivot: null,
    rotorBlurDisc: null,
    tailBlurDisc: null,
    rotorLeftBlurDisc: null,
    rotorRightBlurDisc: null,
    navStrobeFx: null,
    exhaustHeatFx: null,
    rotorTipLightFx: null,
    hasTiltrotor: false,
    isTandemRotor: false,
    slotsPresent: slots,
  });

  const sourceRoot = parsedOrScene?.scene ? parsedOrScene.scene.clone(true) : parsedOrScene;
  if (!sourceRoot) {
    return emptyRig([], null);
  }

  sourceRoot.traverse?.(obj => {
    if (!obj.isMesh) return;
    if (obj.userData?.isStylizedOutline) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.renderOrder = -1;
      return;
    }
    obj.castShadow = true;
    obj.receiveShadow = true;
  });

  if (!isScvveh) {
    modelAlignGroup.add(sourceRoot);
    return emptyRig(['hull'], sourceRoot);
  }

  sourceRoot.updateMatrixWorld?.(true);
  const visualProf = resolveRotorcraftVisualProfile(unitMeta);
  const slotMetaMap = extractSlotMetaMap(unitMeta);
  const directChildren = [...(sourceRoot.children || [])];
  const slotNodes = new Map();
  const extraNodes = [];
  for (const child of directChildren) {
    if (KNOWN_VEHICLE_SLOTS.has(child.name)) {
      slotNodes.set(child.name, child);
    } else {
      extraNodes.push(child);
    }
  }

  const slotsPresent = [];
  const hullNode = slotNodes.get('hull') || null;
  const gunshipRig = isGunshipSlug(unitMeta?.slug) && hullNode ? buildGunshipRig(T, hullNode, rigBodyGroup, unitMeta.slug) : null;
  if (hullNode) {
    modelAlignGroup.add(hullNode);
    slotsPresent.push('hull');
    if (gunshipRig) slotsPresent.push('propellers', 'side_guns', 'eo_turret');
  }
  for (const extra of extraNodes) {
    modelAlignGroup.add(extra);
  }

  let turretPivot = null;
  let turretMetaPivot = [0, 0, 0];
  const turretNode = slotNodes.get('turret');
  if (turretNode) {
    const info = slotMetaMap.get('turret');
    turretMetaPivot = info?.pivot || [turretNode.position.x, turretNode.position.y, turretNode.position.z];
    turretPivot = buildPivotWrapper(T, turretNode, 'turret', turretMetaPivot);
    modelAlignGroup.add(turretPivot);
    slotsPresent.push('turret');
  }

  let barrelPivot = null;
  const barrelNode = slotNodes.get('barrel');
  if (barrelNode) {
    const info = slotMetaMap.get('barrel');
    const bPiv = info?.pivot || [barrelNode.position.x, barrelNode.position.y, barrelNode.position.z];
    if (turretPivot) {
      // 炮管作为炮塔子节点挂载于相对支点，公转+俯仰绝不脱节
      barrelPivot = new T.Group();
      barrelPivot.name = 'pivot_barrel';
      barrelPivot.position.set(
        bPiv[0] - turretMetaPivot[0],
        bPiv[1] - turretMetaPivot[1],
        bPiv[2] - turretMetaPivot[2],
      );
      barrelNode.position.set(
        barrelNode.position.x - bPiv[0],
        barrelNode.position.y - bPiv[1],
        barrelNode.position.z - bPiv[2],
      );
      barrelPivot.add(barrelNode);
      turretPivot.add(barrelPivot);
    } else {
      barrelPivot = buildPivotWrapper(T, barrelNode, 'barrel', bPiv);
      modelAlignGroup.add(barrelPivot);
    }
    slotsPresent.push('barrel');
  }

  let mainRotorPivot = null;
  let mainTiltGroup = null;
  let mainTiltXDeg = 0;
  let rotorBlurDisc = null;
  const mainRotorNode = slotNodes.get('main_rotor');
  if (mainRotorNode) {
    const info = slotMetaMap.get('main_rotor');
    const mPiv = info?.pivot || [mainRotorNode.position.x, mainRotorNode.position.y, mainRotorNode.position.z];
    mainTiltXDeg = visualProf.mainTiltXDeg || 0;
    const mMetrics = estimateMainRotorDiscMetrics(T, mainRotorNode, mPiv, mainTiltXDeg);
    const builtMain = buildTiltedYawRotorRig(T, mainRotorNode, 'main_rotor', mPiv, mainTiltXDeg);
    mainTiltGroup = builtMain.tiltGroup;
    mainRotorPivot = builtMain.rotorPivot;
    rotorBlurDisc = createProceduralRotorBlurDisc(T, mMetrics.radius, {
      axis: 'y',
      offset: mMetrics.offset,
      opacity: 0.22,
      bladeCount: visualProf.mainBladeCount,
      isTail: false,
      linearOutput,
    });
    (mainTiltGroup || mainRotorPivot).add(rotorBlurDisc);
    modelAlignGroup.add(mainTiltGroup || mainRotorPivot);
    slotsPresent.push('main_rotor');
  }

  let tailRotorPivot = null;
  let tailCantGroup = null;
  let tailTiltGroup = null;
  let tailBlurDisc = null;
  let tailAxis = 'x';
  let tailCantDeg = 0;
  let tailYawDeg = 0;
  let tailTiltXDeg = 0;
  const tailRotorNode = slotNodes.get('tail_rotor');
  if (tailRotorNode) {
    const info = slotMetaMap.get('tail_rotor');
    tailAxis = info?.axis || 'x';
    const tPiv = info?.pivot || [tailRotorNode.position.x, tailRotorNode.position.y, tailRotorNode.position.z];
    if (tailAxis === 'y') {
      tailTiltXDeg = visualProf.tailTiltXDeg || 0;
      const tMetrics = estimateMainRotorDiscMetrics(T, tailRotorNode, tPiv, tailTiltXDeg);
      const builtTail = buildTiltedYawRotorRig(T, tailRotorNode, 'tail_rotor', tPiv, tailTiltXDeg);
      tailTiltGroup = builtTail.tiltGroup;
      tailRotorPivot = builtTail.rotorPivot;
      tailBlurDisc = createProceduralRotorBlurDisc(T, tMetrics.radius, {
        axis: 'y',
        offset: tMetrics.offset,
        opacity: 0.22,
        bladeCount: visualProf.tailBladeCount,
        isTail: false,
        linearOutput,
      });
      (tailTiltGroup || tailRotorPivot).add(tailBlurDisc);
      modelAlignGroup.add(tailTiltGroup || tailRotorPivot);
    } else {
      tailCantDeg = visualProf.tailCantDeg || 0;
      tailYawDeg = visualProf.tailYawDeg || 0;
      const cantRad = tailCantDeg * DEG2RAD;
      const yawRad = tailYawDeg * DEG2RAD;
      const td = estimateTailRotorDiscMetrics(T, tailRotorNode, tPiv, tailCantDeg, tailYawDeg);
      // 统一挂载静止外层 tailCantGroup：既对齐双轴倾斜尾柱，又让 tailBlurDisc 仅由 uPhase 驱动、圆心零公转
      tailCantGroup = new T.Group();
      tailCantGroup.name = 'cant_tail_rotor';
      tailCantGroup.position.set(tPiv[0], tPiv[1], tPiv[2]);
      tailCantGroup.rotation.order = 'YXZ';
      tailCantGroup.rotation.y = yawRad;
      tailCantGroup.rotation.z = cantRad;
      tailRotorPivot = new T.Group();
      tailRotorPivot.name = 'pivot_tail_rotor';
      tailRotorNode.position.set(
        tailRotorNode.position.x - tPiv[0],
        tailRotorNode.position.y - tPiv[1],
        tailRotorNode.position.z - tPiv[2],
      );
      if (Math.abs(cantRad) > 1e-4 || Math.abs(yawRad) > 1e-4) {
        const restAlign = new T.Group();
        restAlign.name = 'rest_tail_rotor';
        restAlign.rotation.order = 'ZXY';
        restAlign.rotation.z = -cantRad;
        restAlign.rotation.y = -yawRad;
        restAlign.add(tailRotorNode);
        tailRotorPivot.add(restAlign);
      } else {
        tailRotorPivot.add(tailRotorNode);
      }
      tailCantGroup.add(tailRotorPivot);
      modelAlignGroup.add(tailCantGroup);
      tailBlurDisc = createProceduralRotorBlurDisc(T, td.radius, {
        axis: 'x',
        offset: td.offset,
        centerU: td.centerU,
        centerV: td.centerV,
        opacity: 0.34,
        bladeCount: visualProf.tailBladeCount,
        isTail: true,
        linearOutput,
      });
      tailCantGroup.add(tailBlurDisc);
    }
    slotsPresent.push('tail_rotor');
  }

  // 倾转旋翼左右翼尖短舱与旋翼子节点联动挂载
  const mountTiltSide = (nacelleSlotName, rotorSlotName) => {
    let nacellePivot = null;
    let nacelleMetaPivot = [0, 0, 0];
    let nacelleAxis = 'x';
    const nacelleNode = slotNodes.get(nacelleSlotName);
    if (nacelleNode) {
      const info = slotMetaMap.get(nacelleSlotName);
      nacelleAxis = info?.axis || 'x';
      nacelleMetaPivot = info?.pivot || [nacelleNode.position.x, nacelleNode.position.y, nacelleNode.position.z];
      nacellePivot = buildPivotWrapper(T, nacelleNode, nacelleSlotName, nacelleMetaPivot);
      modelAlignGroup.add(nacellePivot);
      slotsPresent.push(nacelleSlotName);
    }

    let rotorPivot = null;
    let rotorBlur = null;
    let rotorAxis = 'z';
    let rotorMetrics = null;
    const rotorNode = slotNodes.get(rotorSlotName);
    if (rotorNode) {
      const info = slotMetaMap.get(rotorSlotName);
      rotorAxis = info?.axis || 'z';
      const rPiv = info?.pivot || [rotorNode.position.x, rotorNode.position.y, rotorNode.position.z];
      rotorMetrics = estimateRotorRadiusAndOffset(T, rotorNode, rotorAxis, rPiv);
      rotorBlur = createProceduralRotorBlurDisc(T, rotorMetrics.radius, {
        axis: rotorAxis,
        offset: rotorMetrics.offset,
        opacity: 0.22,
        bladeCount: visualProf.mainBladeCount,
        isTail: false,
        linearOutput,
      });
      if (nacellePivot) {
        rotorPivot = new T.Group();
        rotorPivot.name = `pivot_${rotorSlotName}`;
        rotorPivot.position.set(
          rPiv[0] - nacelleMetaPivot[0],
          rPiv[1] - nacelleMetaPivot[1],
          rPiv[2] - nacelleMetaPivot[2],
        );
        rotorNode.position.set(
          rotorNode.position.x - rPiv[0],
          rotorNode.position.y - rPiv[1],
          rotorNode.position.z - rPiv[2],
        );
        rotorPivot.add(rotorNode);
        rotorPivot.add(rotorBlur);
        nacellePivot.add(rotorPivot);
      } else {
        rotorPivot = buildPivotWrapper(T, rotorNode, rotorSlotName, rPiv);
        rotorPivot.add(rotorBlur);
        modelAlignGroup.add(rotorPivot);
      }
      slotsPresent.push(rotorSlotName);
    }
    return { nacellePivot, nacelleMetaPivot, nacelleAxis, rotorPivot, rotorBlur, rotorAxis, rotorMetrics };
  };

  const tiltLeft = mountTiltSide('tilt_nacelle_left', 'rotor_left');
  const tiltRight = mountTiltSide('tilt_nacelle_right', 'rotor_right');
  const tiltNacelleLeftPivot = tiltLeft.nacellePivot;
  const tiltNacelleRightPivot = tiltRight.nacellePivot;
  const tiltNacelleAxis = tiltLeft.nacelleAxis || tiltRight.nacelleAxis || 'x';
  const rotorLeftPivot = tiltLeft.rotorPivot;
  const rotorRightPivot = tiltRight.rotorPivot;
  const rotorLeftBlurDisc = tiltLeft.rotorBlur;
  const rotorRightBlurDisc = tiltRight.rotorBlur;
  const rotorLeftAxis = tiltLeft.rotorAxis;
  const rotorRightAxis = tiltRight.rotorAxis;

  let gunPivot = null;
  const gunNode = slotNodes.get('gun');
  if (gunNode) {
    const info = slotMetaMap.get('gun');
    const gPiv = info?.pivot || [gunNode.position.x, gunNode.position.y, gunNode.position.z];
    gunPivot = buildPivotWrapper(T, gunNode, 'gun', gPiv);
    modelAlignGroup.add(gunPivot);
    slotsPresent.push('gun');
  }

  let radarPivot = null;
  const radarNode = slotNodes.get('radar');
  if (radarNode) {
    const info = slotMetaMap.get('radar');
    const rPiv = info?.pivot || [radarNode.position.x, radarNode.position.y, radarNode.position.z];
    radarPivot = buildPivotWrapper(T, radarNode, 'radar', rPiv);
    modelAlignGroup.add(radarPivot);
    slotsPresent.push('radar');
  }

  const hasTiltrotor = Boolean(
    tiltNacelleLeftPivot || tiltNacelleRightPivot || rotorLeftPivot || rotorRightPivot,
  );
  const isTandemRotor = Boolean(mainRotorPivot && tailRotorPivot && tailAxis === 'y');
  const tailPhaseOffsetRad = (Number(visualProf.tailPhaseOffsetDeg) || 0) * DEG2RAD;
  const hasAnyRotor = Boolean(mainRotorPivot || tailRotorPivot || hasTiltrotor);

  let navStrobeFx = null;
  let exhaustHeatFx = null;
  let rotorTipLightFx = null;
  if (enableExteriorFx) {
    navStrobeFx = createVehicleLightsRig(T, unitMeta, {
      slugHint: visualProf.slug,
      role: unitMeta?.role,
      hullNode,
      linearOutput,
    });
    if (navStrobeFx?.mesh) modelAlignGroup.add(navStrobeFx.mesh);
  }
  if (enableExteriorFx && hasAnyRotor) {
    if (hasTiltrotor) {
      exhaustHeatFx = createTiltrotorNacelleExhaustRigs(T, unitMeta, {
        slugHint: visualProf.slug,
        leftPivot: tiltNacelleLeftPivot || modelAlignGroup,
        rightPivot: tiltNacelleRightPivot || modelAlignGroup,
        linearOutput,
      });
      if (rotorLeftPivot || rotorRightPivot) {
        rotorTipLightFx = createRotorTipLightRig(T, {
          leftRadius: tiltLeft.rotorMetrics?.radius || 5.65,
          leftOffset: tiltLeft.rotorMetrics?.offset || 0,
          rightRadius: tiltRight.rotorMetrics?.radius || 5.65,
          rightOffset: tiltRight.rotorMetrics?.offset || 0,
          bladeCount: visualProf.mainBladeCount,
          linearOutput,
        });
        if (rotorTipLightFx?.leftMesh && rotorLeftPivot) rotorLeftPivot.add(rotorTipLightFx.leftMesh);
        if (rotorTipLightFx?.rightMesh && rotorRightPivot) rotorRightPivot.add(rotorTipLightFx.rightMesh);
      }
    } else {
      exhaustHeatFx = createRotorcraftExhaustHeatRig(T, unitMeta, {
        slugHint: visualProf.slug,
        isTiltrotor: false,
        linearOutput,
      });
      if (exhaustHeatFx?.mesh) modelAlignGroup.add(exhaustHeatFx.mesh);
    }
  }

  return {
    rigBodyGroup,
    modelAlignGroup,
    hull: hullNode,
    gunshipRig,
    turretPivot,
    barrelPivot,
    mainRotorPivot,
    mainTiltGroup,
    mainTiltXDeg,
    tailRotorPivot,
    tailCantGroup,
    tailTiltGroup,
    tailCantDeg,
    tailYawDeg,
    tailTiltXDeg,
    tailAxis,
    tailPhaseOffsetRad,
    tiltNacelleLeftPivot,
    tiltNacelleRightPivot,
    tiltNacelleAxis,
    rotorLeftPivot,
    rotorRightPivot,
    rotorLeftAxis,
    rotorRightAxis,
    gunPivot,
    radarPivot,
    rotorBlurDisc,
    tailBlurDisc,
    rotorLeftBlurDisc,
    rotorRightBlurDisc,
    navStrobeFx,
    exhaustHeatFx,
    rotorTipLightFx,
    hasTiltrotor,
    isTandemRotor,
    slotsPresent,
  };
}

/**
 * 直接设置倾转旋翼左右短舱倾转角（0° 水平平飞 ↔ 90° 垂直悬停）。
 */
export function setVehicleTiltAngle(rig, tiltDeg = 0, { maxDeg = 97 } = {}) {
  const safeMax = clamp(Number.isFinite(Number(maxDeg)) ? Number(maxDeg) : 97, 0, 110);
  const clampedDeg = clamp(Number(tiltDeg) || 0, TILTROTOR_MIN_DEG, safeMax);
  const rad = clampedDeg * DEG2RAD;
  if (rig?.tiltNacelleLeftPivot?.rotation) {
    rig.tiltNacelleLeftPivot.rotation.x = rad;
  }
  if (rig?.tiltNacelleRightPivot?.rotation) {
    rig.tiltNacelleRightPivot.rotation.x = rad;
  }
  return { angleDeg: clampedDeg, angleRad: rad };
}

/**
 * 统一步进旋翼/倾转旋翼部件树动画与防频闪模糊圆盘状态（兼容常规直升机、纵列双桨 CH-47/MH-47 与倾转旋翼 MV-22/CV-22）。
 */
export function stepVehicleRotorRig(rig, state = null, dt = 0.016, options = {}) {
  if (!rig) return state;
  const st = state || {};
  const safeDt = Math.max(0, Number(dt) || 0);
  const mainSpeed = Number.isFinite(options.mainSpeed) ? options.mainSpeed : 26.0;
  // 37.5 rad/s 避开 60Hz 四叶尾桨车轮频闪停转区
  const tailSpeed = Number.isFinite(options.tailSpeed) ? options.tailSpeed : 37.5;
  const proprotorSpeed = Number.isFinite(options.proprotorSpeed) ? options.proprotorSpeed : 28.0;
  const spinEnabled = options.spinEnabled !== false;
  const blurVisible = options.blurDiscVisible !== undefined ? Boolean(options.blurDiscVisible) : spinEnabled;
  const thrustLoad = clamp(Number.isFinite(options.throttle01) ? options.throttle01 : (spinEnabled ? 0.85 : 0.2), 0.15, 1.2);
  const downwash01 = clamp(Number.isFinite(options.downwash01) ? options.downwash01 : 0.45, 0, 1.2);

  if (!Number.isFinite(st.mainRotorAngle)) st.mainRotorAngle = 0;
  if (!Number.isFinite(st.tailRotorAngle)) st.tailRotorAngle = 0;
  if (!Number.isFinite(st.proprotorAngle)) st.proprotorAngle = 0;
  if (!Number.isFinite(st.tiltAngleRad)) st.tiltAngleRad = 0;
  if (!Number.isFinite(st.fxClockSec)) st.fxClockSec = 0;

  st.fxClockSec += safeDt;
  if (spinEnabled && safeDt > 0) {
    st.mainRotorAngle = (st.mainRotorAngle + mainSpeed * safeDt) % (Math.PI * 2);
    st.tailRotorAngle = (st.tailRotorAngle + tailSpeed * safeDt) % (Math.PI * 2);
    st.proprotorAngle = (st.proprotorAngle + proprotorSpeed * safeDt) % (Math.PI * 2);
  }

  if (rig.mainRotorPivot?.rotation) {
    rig.mainRotorPivot.rotation.y = st.mainRotorAngle;
  }
  const tandemTailPhase = -st.mainRotorAngle + (rig.tailPhaseOffsetRad || 0);
  if (rig.tailRotorPivot?.rotation) {
    if (rig.tailAxis === 'y') {
      rig.tailRotorPivot.rotation.y = tandemTailPhase;
    } else {
      rig.tailRotorPivot.rotation.x = st.tailRotorAngle;
    }
  }
  if (rig.rotorBlurDisc) {
    rig.rotorBlurDisc.visible = blurVisible && Boolean(rig.mainRotorPivot);
    updateRotorBlurDiscUniforms(rig.rotorBlurDisc, st.mainRotorAngle, thrustLoad);
  }
  if (rig.tailBlurDisc) {
    rig.tailBlurDisc.visible = blurVisible && Boolean(rig.tailRotorPivot);
    const tailPhase = rig.tailAxis === 'y' ? tandemTailPhase : st.tailRotorAngle;
    updateRotorBlurDiscUniforms(rig.tailBlurDisc, tailPhase, thrustLoad);
  }

  if (rig.hasTiltrotor || rig.rotorLeftPivot || rig.rotorRightPivot || rig.tiltNacelleLeftPivot || rig.tiltNacelleRightPivot) {
    const hasTiltControl =
      options.tiltDeg !== undefined ||
      options.targetDeg !== undefined ||
      options.tiltMode !== undefined ||
      options.speedMps !== undefined;
    if (hasTiltControl) {
      const tiltRes = computeTiltrotorNacelleAngle({
        speedMps: options.speedMps,
        cruiseSpeedMps: options.cruiseSpeedMps,
        mode: options.tiltMode || 'auto',
        targetDeg: options.tiltDeg !== undefined ? options.tiltDeg : options.targetDeg,
        currentRad: st.tiltAngleRad,
        dt: safeDt,
        maxDeg: options.maxTiltDeg ?? 97,
        slewRateRadPerSec: options.slewRateRadPerSec ?? 1.35,
        instant: Boolean(options.instantTilt),
      });
      st.tiltAngleRad = tiltRes.angleRad;
    }
    if (rig.tiltNacelleLeftPivot?.rotation) rig.tiltNacelleLeftPivot.rotation.x = st.tiltAngleRad;
    if (rig.tiltNacelleRightPivot?.rotation) rig.tiltNacelleRightPivot.rotation.x = st.tiltAngleRad;
    if (rig.rotorLeftPivot?.rotation) rig.rotorLeftPivot.rotation.z = st.proprotorAngle;
    if (rig.rotorRightPivot?.rotation) rig.rotorRightPivot.rotation.z = -st.proprotorAngle;
    if (rig.rotorLeftBlurDisc) {
      rig.rotorLeftBlurDisc.visible = blurVisible && Boolean(rig.rotorLeftPivot);
      updateRotorBlurDiscUniforms(rig.rotorLeftBlurDisc, st.proprotorAngle, thrustLoad);
    }
    if (rig.rotorRightBlurDisc) {
      rig.rotorRightBlurDisc.visible = blurVisible && Boolean(rig.rotorRightPivot);
      updateRotorBlurDiscUniforms(rig.rotorRightBlurDisc, -st.proprotorAngle, thrustLoad);
    }
  }

  const lightsActive = options.lightsActive !== undefined ? Boolean(options.lightsActive) : spinEnabled;
  rig.navStrobeFx?.update?.(st.fxClockSec, { active: lightsActive, envMode: options.envMode || 'day', moving: spinEnabled, landingLight: options.landingLight !== false });
  rig.exhaustHeatFx?.update?.(st.fxClockSec, { throttle01: thrustLoad, downwash01, active: spinEnabled });
  rig.rotorTipLightFx?.update?.(st.fxClockSec, { active: spinEnabled, throttle01: thrustLoad, envMode: options.envMode || 'day' });

  return st;
}

/**
 * 面向空投运输与旋翼吊运的轻量挂载辅助函数：
 * - 统一封装 6 款运输旋翼/倾转旋翼（CH-53K/E、CH-47/MH-47G 纵列反桨、MV-22B/CV-22B 倾转双桨）的装配、模糊圆盘与每帧驱动；
 * - dispose() 仅清理自建模糊圆盘几何与材质，不误释放外部缓存模板共享几何/材质。
 */
export function mountTransportRotorRig(
  parsedOrScene,
  unitMeta = null,
  {
    THREE = null,
    isScvveh = true,
    initialTiltDeg = 0,
  linearOutput = true,
  enableExteriorFx = true,
  blurDiscVisible = true,
  blurDiscOpacity = 0.22,
} = {}) {
  const rig = buildVehicleRigHierarchy(parsedOrScene, unitMeta, { THREE, isScvveh, linearOutput, enableExteriorFx });
  const blurDiscs = [rig.rotorBlurDisc, rig.tailBlurDisc, rig.rotorLeftBlurDisc, rig.rotorRightBlurDisc].filter(Boolean);
  let defaultBlurVisible = Boolean(blurDiscVisible);
  for (const disc of blurDiscs) {
    disc.visible = defaultBlurVisible;
    if (disc.material && Number.isFinite(blurDiscOpacity)) {
      disc.material.opacity = clamp(Number(blurDiscOpacity), 0, 1);
    }
  }
  const kind = rig.hasTiltrotor
    ? 'tiltrotor'
    : rig.isTandemRotor
      ? 'tandem'
      : (rig.mainRotorPivot || rig.tailRotorPivot)
        ? 'conventional'
        : 'fixed_wing';
  const hasRotors = kind !== 'fixed_wing';
  const state = {
    mainRotorAngle: 0,
    tailRotorAngle: 0,
    proprotorAngle: 0,
    tiltAngleRad: 0,
  };
  if (rig.hasTiltrotor) {
    const applied = setVehicleTiltAngle(rig, initialTiltDeg);
    state.tiltAngleRad = applied.angleRad;
  }

  return {
    rig,
    root: rig.rigBodyGroup,
    kind,
    hasRotors,
    hasTiltrotor: rig.hasTiltrotor,
    state,
    setTiltDeg(deg, opts = {}) {
      const applied = setVehicleTiltAngle(rig, deg, opts);
      state.tiltAngleRad = applied.angleRad;
      return applied;
    },
    setBlurDiscVisible(visible) {
      defaultBlurVisible = Boolean(visible);
      for (const disc of blurDiscs) disc.visible = defaultBlurVisible;
    },
    setBlurDiscOpacity(opacity) {
      if (!Number.isFinite(Number(opacity))) return;
      const clamped = clamp(Number(opacity), 0, 1);
      for (const disc of blurDiscs) {
        if (!disc?.material) continue;
        const scale = disc.userData?.isTailBlur ? 2.35 : 1.0;
        disc.material.opacity = clamp(clamped * scale, 0, 0.85);
      }
    },
    step(dt = 0.016, opts = {}) {
      return stepVehicleRotorRig(rig, state, dt, {
        blurDiscVisible: defaultBlurVisible,
        ...opts,
      });
    },
    dispose() {
      rig.gunshipRig?.dispose();
      const seenGeo = new Set();
      const seenMat = new Set();
      rig.rigBodyGroup?.traverse?.(obj => {
        if (!obj?.isMesh || !obj.userData?.ownsGeoMat) return;
        if (obj.geometry && !seenGeo.has(obj.geometry)) {
          seenGeo.add(obj.geometry);
          obj.geometry.dispose?.();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !seenMat.has(m)) {
            seenMat.add(m);
            m.dispose?.();
          }
        }
      });
      rig.rigBodyGroup?.parent?.remove?.(rig.rigBodyGroup);
    },
  };
}

function readUnitPose(u) {
  if (u?.node?.position) {
    return {
      x: Number(u.node.position.x) || 0,
      y: Number(u.node.position.y) || 0,
      z: Number(u.node.position.z) || 0,
      yaw: Number(u.node.rotation?.y) || 0,
    };
  }
  return {
    x: Number(u?.x) || 0,
    y: Number(u?.y) || 0,
    z: Number(u?.z) || 0,
    yaw: Number(u?.yaw) || 0,
  };
}

/**
 * 每帧驱动编队英雄载具刚体姿态与已有可动部件动画（严格隔离 100 混编 instanced 集群）。
 */
export function stepVehicleAnimations(units, { dt = 0.016, nowSec = 0, support = null } = {}) {
  const safeDt = clamp(Number(dt) || 0.016, 0.001, 0.1);
  const attAlpha = expDampFactor(8.0, safeDt);
  const velAlpha = expDampFactor(10.0, safeDt);
  const turretAlpha = expDampFactor(5.2, safeDt);

  for (let idx = 0; idx < (units || []).length; idx += 1) {
    const u = units[idx];
    if (!u || u.alive === false || u.deployInbound?.locked) {
      u?.rig?.navStrobeFx?.update?.(nowSec, { active: false });
      continue;
    }
    const pose = readUnitPose(u);
    const phase = Number.isFinite(u.orbitPhase) ? u.orbitPhase : idx * 1.15;

    if (!u._anim) {
      u._anim = {
        prevX: pose.x,
        prevY: pose.y,
        prevZ: pose.z,
        prevYaw: pose.yaw,
        speedMps: 0,
        prevSpeedMps: 0,
        yawRate: 0,
        pitch: 0,
        roll: 0,
        heaveY: 0,
        mainRotorAngle: idx * 0.7,
        tailRotorAngle: idx * 0.9,
        proprotorAngle: idx * 0.8,
        tiltAngleRad: 0,
        turretYaw: 0,
        barrelPitch: 0.02,
        gunYaw: 0,
        radarAngle: 0,
      };
    }

    const st = u._anim;
    const dx = pose.x - st.prevX;
    const dy = pose.y - st.prevY;
    const dz = pose.z - st.prevZ;
    const instSpeed = Math.hypot(dx, dz) / safeDt;
    const instVy = dy / safeDt;
    const rawYawRate = clamp(wrapAngleRad(pose.yaw - st.prevYaw) / safeDt, -4.0, 4.0);

    st.prevSpeedMps = st.speedMps;
    st.speedMps = lerp(st.speedMps, instSpeed, velAlpha);
    const accel = (st.speedMps - st.prevSpeedMps) / safeDt;
    st.yawRate = lerp(st.yawRate, rawYawRate, velAlpha);

    st.prevX = pose.x;
    st.prevY = pose.y;
    st.prevZ = pose.z;
    st.prevYaw = pose.yaw;

    const rig = u.rig || null;

    if (u.role === 'ground') {
      const tilt = computeGroundTerrainTilt(support, pose.x, pose.z, pose.yaw, 2.4, 1.4);
      // 正 rotation.x 为车头(+Z)向下点头；起步加速抬头取负，刹车点头取正
      const accelPitch = clamp(-accel * 0.0024, -2.5 * DEG2RAD, 3.0 * DEG2RAD);
      const turnRoll = clamp(-st.yawRate * st.speedMps * 0.0028, -4.0 * DEG2RAD, 4.0 * DEG2RAD);
      const targetPitch = clamp(tilt.pitch + accelPitch, -24 * DEG2RAD, 24 * DEG2RAD);
      const targetRoll = clamp(tilt.roll + turnRoll, -20 * DEG2RAD, 20 * DEG2RAD);

      st.pitch = lerp(st.pitch, targetPitch, attAlpha);
      st.roll = lerp(st.roll, targetRoll, attAlpha);
      st.heaveY = 0;

      // 炮塔、炮管与防空雷达动画
      const agPt = u.lastAttackGroundIntent?.point || null;
      const hasAgPt = Boolean(agPt && Number.isFinite(agPt.x) && Number.isFinite(agPt.z) && (agPt.y === undefined || Number.isFinite(agPt.y)));
      const cp = u.combatAimPoint;
      const hasCombatAim = !hasAgPt && Boolean(cp && Number.isFinite(cp.x) && Number.isFinite(cp.y) && Number.isFinite(cp.z));
      const aimPt = hasAgPt ? agPt : (hasCombatAim ? cp : null);
      const hasWp = Array.isArray(u.waypoints) && u.wpIndex < u.waypoints.length;
      const wp = hasWp ? u.waypoints[u.wpIndex] : null;
      let targetRelTurretYaw = 0;
      let targetBarrelPitch = 0.025;

      if (aimPt) {
        const worldAimYaw = Math.atan2(aimPt.x - pose.x, aimPt.z - pose.z);
        targetRelTurretYaw = wrapAngleRad(worldAimYaw - pose.yaw);
        targetBarrelPitch = hasAgPt ? 0.14 : 0.08;
      } else if (u.iconKind === 'aa' && rig?.turretPivot) {
        // 含一体化雷达炮塔的防空车持续扇区/周向扫描
        targetRelTurretYaw = wrapAngleRad(st.turretYaw + 1.8 * safeDt);
        targetBarrelPitch = 0.22;
      } else if (wp && Math.hypot(wp.x - pose.x, wp.z - pose.z) > 2.5) {
        const wpYaw = Math.atan2(wp.x - pose.x, wp.z - pose.z);
        targetRelTurretYaw = wrapAngleRad(wpYaw - pose.yaw + Math.sin(nowSec * 0.7 + phase) * 0.10);
        targetBarrelPitch = 0.04;
      } else if (Number.isFinite(u.targetFacing)) {
        targetRelTurretYaw = wrapAngleRad(u.targetFacing - pose.yaw);
        targetBarrelPitch = 0.03;
      } else if (u.groundGuard) {
        targetRelTurretYaw = Math.sin(nowSec * 0.55 + phase) * 0.22;
        targetBarrelPitch = 0.03 + Math.sin(nowSec * 1.1 + phase) * 0.015;
      }

      if (u.iconKind === 'aa' && !aimPt && rig?.turretPivot) {
        st.turretYaw = targetRelTurretYaw;
      } else {
        st.turretYaw = lerpAngle(st.turretYaw, targetRelTurretYaw, turretAlpha);
      }
      st.barrelPitch = lerp(st.barrelPitch, targetBarrelPitch, turretAlpha);
      st.radarAngle = wrapAngleRad(st.radarAngle + 1.8 * safeDt);

      if (rig?.turretPivot) rig.turretPivot.rotation.y = st.turretYaw;
      if (rig?.barrelPivot) rig.barrelPivot.rotation.x = st.barrelPitch;
      if (rig?.gunPivot && aimPt) {
        st.gunYaw = st.turretYaw;
        rig.gunPivot.rotation.y = st.gunYaw;
      }
      if (rig?.radarPivot) rig.radarPivot.rotation.y = st.radarAngle;
      rig?.navStrobeFx?.update?.(nowSec + phase, { active: true, envMode: 'day', moving: st.speedMps > 0.6, braking: accel < -1.8 });
    } else if (u.role === 'helicopter' || rig?.hasTiltrotor) {
      const hoverHeave = Math.sin(nowSec * Math.PI * 2 * 0.9 + phase) * 0.28;
      const hoverPitch = Math.cos(nowSec * 0.65 + phase) * (1.2 * DEG2RAD);
      const hoverRoll = Math.sin(nowSec * 0.78 + phase) * (1.6 * DEG2RAD);
      const speedRatio = clamp(st.speedMps / Math.max(1, u.speed || 26), 0, 1.1);
      // 前飞时旋翼机低头前倾（正 rotation.x 倾斜至 0°~14°）；若处于四向进场近距 Flare 刹车态则透传抬头角（负 rotation.x 约 -14°）
      const isHeliInbound = u.deployInbound?.kind === 'heli_edge';
      const inboundPhase = isHeliInbound ? u.deployInbound.phase : null;
      const movePitch = isHeliInbound && Number.isFinite(u.deployInbound?.flarePitchRad)
        ? u.deployInbound.flarePitchRad
        : inboundPhase === 'flare'
          ? (-14.0 * DEG2RAD)
          : (inboundPhase === 'approach' ? (12.0 * DEG2RAD) : (speedRatio * (13.0 * DEG2RAD)));
      const moveRoll = clamp(-st.yawRate * 0.55, -22 * DEG2RAD, 22 * DEG2RAD);

      st.heaveY = hoverHeave;
      st.pitch = lerp(st.pitch, hoverPitch + movePitch, attAlpha);
      st.roll = lerp(st.roll, hoverRoll + moveRoll, attAlpha);

      st.mainRotorAngle = (st.mainRotorAngle + 26.0 * safeDt) % (Math.PI * 2);
      st.tailRotorAngle = (st.tailRotorAngle + 37.5 * safeDt) % (Math.PI * 2);
      const showHeliBlur = u.blurDiscVisible !== false;
      const heliThrust = clamp(0.70 + speedRatio * 0.35, 0.65, 1.08);
      if (rig?.rotorBlurDisc) {
        rig.rotorBlurDisc.visible = showHeliBlur && Boolean(rig.mainRotorPivot);
        updateRotorBlurDiscUniforms(rig.rotorBlurDisc, st.mainRotorAngle, heliThrust);
      }
      const tandemTailPhase = -st.mainRotorAngle + (rig?.tailPhaseOffsetRad || 0);
      if (rig?.tailBlurDisc) {
        rig.tailBlurDisc.visible = showHeliBlur && Boolean(rig.tailRotorPivot);
        updateRotorBlurDiscUniforms(rig.tailBlurDisc, rig.tailAxis === 'y' ? tandemTailPhase : st.tailRotorAngle, heliThrust);
      }
      rig?.navStrobeFx?.update?.(nowSec + phase, { active: true, envMode: 'day', moving: st.speedMps > 1.2, landingLight: inboundPhase === 'flare' || st.speedMps < 10.0 });
      rig?.exhaustHeatFx?.update?.(nowSec + phase, {
        throttle01: heliThrust,
        downwash01: clamp(1.0 - speedRatio * 0.45, 0.25, 1.0),
        active: true,
      });
      rig?.rotorTipLightFx?.update?.(nowSec + phase, { active: true, throttle01: heliThrust, envMode: 'day' });
      const agPt = u.lastAttackGroundIntent?.point || null;
      const hasAgPt = Boolean(agPt && Number.isFinite(agPt.x) && Number.isFinite(agPt.z) && (agPt.y === undefined || Number.isFinite(agPt.y)));
      const cp = u.combatAimPoint;
      const hasCombatAim = Boolean(cp && Number.isFinite(cp.x) && Number.isFinite(cp.y) && Number.isFinite(cp.z));
      const heliAimPt = hasAgPt ? agPt : (hasCombatAim ? cp : null);
      if (heliAimPt) {
        const aimYaw = wrapAngleRad(Math.atan2(heliAimPt.x - pose.x, heliAimPt.z - pose.z) - pose.yaw);
        st.gunYaw = lerpAngle(st.gunYaw, clamp(aimYaw, -1.35, 1.35), turretAlpha);
      } else {
        st.gunYaw = Math.sin(nowSec * 1.05 + phase) * 0.42;
      }

      if (rig?.mainRotorPivot) rig.mainRotorPivot.rotation.y = st.mainRotorAngle;
      if (rig?.tailRotorPivot) {
        if (rig.tailAxis === 'y') rig.tailRotorPivot.rotation.y = tandemTailPhase;
        else rig.tailRotorPivot.rotation.x = st.tailRotorAngle;
      }
      if (rig?.hasTiltrotor || rig?.rotorLeftPivot || rig?.rotorRightPivot || rig?.tiltNacelleLeftPivot || rig?.tiltNacelleRightPivot) {
        const explicitDeg = Number.isFinite(Number(u.tiltTargetDeg))
          ? Number(u.tiltTargetDeg)
          : (Number.isFinite(Number(u.deployInbound?.tiltDeg)) ? Number(u.deployInbound.tiltDeg) : null);
        const tiltMode = typeof u.tiltMode === 'string'
          ? u.tiltMode
          : (inboundPhase === 'flare' ? 'hover' : (inboundPhase === 'approach' ? 'cruise' : 'auto'));
        const tiltRes = computeTiltrotorNacelleAngle({
          speedMps: st.speedMps,
          cruiseSpeedMps: Math.max(12, u.speed || 32),
          mode: tiltMode,
          targetDeg: explicitDeg,
          currentRad: st.tiltAngleRad,
          dt: safeDt,
          slewRateRadPerSec: Number.isFinite(u.tiltSlewRateRadPerSec) ? u.tiltSlewRateRadPerSec : 1.35,
          instant: Boolean(u.instantTilt),
        });
        st.tiltAngleRad = tiltRes.angleRad;
        st.proprotorAngle = (st.proprotorAngle + 28.0 * safeDt) % (Math.PI * 2);
        if (rig.tiltNacelleLeftPivot?.rotation) rig.tiltNacelleLeftPivot.rotation.x = st.tiltAngleRad;
        if (rig.tiltNacelleRightPivot?.rotation) rig.tiltNacelleRightPivot.rotation.x = st.tiltAngleRad;
        if (rig.rotorLeftPivot?.rotation) rig.rotorLeftPivot.rotation.z = st.proprotorAngle;
        if (rig.rotorRightPivot?.rotation) rig.rotorRightPivot.rotation.z = -st.proprotorAngle;
        const showBlur = u.blurDiscVisible !== false;
        if (rig.rotorLeftBlurDisc) {
          rig.rotorLeftBlurDisc.visible = showBlur && Boolean(rig.rotorLeftPivot);
          updateRotorBlurDiscUniforms(rig.rotorLeftBlurDisc, st.proprotorAngle, 0.85);
        }
        if (rig.rotorRightBlurDisc) {
          rig.rotorRightBlurDisc.visible = showBlur && Boolean(rig.rotorRightPivot);
          updateRotorBlurDiscUniforms(rig.rotorRightBlurDisc, -st.proprotorAngle, 0.85);
        }
      }
      if (rig?.gunPivot) rig.gunPivot.rotation.y = st.gunYaw;
    } else {
      // 固定翼与无人机：若由固定翼通用底座托管姿态（大迎角俯冲/拉起/失控翻滚），直接透传底座计算值，不施加 ±8°/±46° 钳位
      const fa = u.flightAttitude;
      if (fa && fa.customControlled) {
        st.heaveY = Number.isFinite(fa.heaveY) ? fa.heaveY : 0;
        st.pitch = Number.isFinite(fa.pitch) ? fa.pitch : st.pitch;
        st.roll = Number.isFinite(fa.roll) ? fa.roll : st.roll;
        if (Number.isFinite(fa.speedMps)) st.speedMps = fa.speedMps;
        if (Number.isFinite(fa.yawRate)) st.yawRate = fa.yawRate;
      } else {
        // 默认固定翼与无人机：角速度压坡度滚转（35°~46°）与轻量爬升俯仰
        const targetBankRoll = computeAircraftBankRoll(st.yawRate, 1.65, 46);
        const targetPitch = clamp(-instVy * 0.03 - accel * 0.003, -8 * DEG2RAD, 8 * DEG2RAD);
        st.heaveY = 0;
        st.roll = lerp(st.roll, targetBankRoll, expDampFactor(6.5, safeDt));
        st.pitch = lerp(st.pitch, targetPitch, expDampFactor(6.5, safeDt));
      }
      rig?.navStrobeFx?.update?.(nowSec + phase, { active: true, envMode: 'day', moving: true, landingLight: false });
    }

    if (rig?.rigBodyGroup) {
      rig.rigBodyGroup.position.y = st.heaveY;
      rig.rigBodyGroup.rotation.x = st.pitch;
      rig.rigBodyGroup.rotation.z = st.roll;
    }

    u.animState = {
      pitch: Number(st.pitch.toFixed(4)),
      roll: Number(st.roll.toFixed(4)),
      bankRoll: Number(st.roll.toFixed(4)),
      heaveY: Number(st.heaveY.toFixed(4)),
      mainRotorAngle: Number(st.mainRotorAngle.toFixed(4)),
      tailRotorAngle: Number(st.tailRotorAngle.toFixed(4)),
      proprotorAngle: Number((st.proprotorAngle || 0).toFixed(4)),
      tiltAngleRad: Number((st.tiltAngleRad || 0).toFixed(4)),
      tiltAngleDeg: Number((((st.tiltAngleRad || 0) / DEG2RAD)).toFixed(2)),
      turretYaw: Number(st.turretYaw.toFixed(4)),
      barrelPitch: Number(st.barrelPitch.toFixed(4)),
      gunYaw: Number(st.gunYaw.toFixed(4)),
      radarAngle: Number(st.radarAngle.toFixed(4)),
      speedMps: Number(st.speedMps.toFixed(2)),
      yawRate: Number(st.yawRate.toFixed(4)),
    };
  }
}
