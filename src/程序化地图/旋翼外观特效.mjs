/**
 * Scavenger 旋翼与倾转旋翼外观细节动效子模块（SCAV-121 方案 A + B）：
 *
 * 零外部依赖纯 ESM 模块，供 `载具动效控制.mjs` 与 Node 纯规则单测共享：
 * 1. 全库旋翼/倾转旋翼机型外观档案与实测尾桨倾角表（`CH-53K 21.28°/-2.91°` / `CH-53E 21.81°/-0.45°` / `MH-60M 20.0°` 等）、
 *    防 60Hz 车轮频闪转速及贴合实机坐标的航灯/双闪布局；
 * 2. 零贴图程序化径向条纹模糊桨盘 Shader（主桨暗炭碳纤条纹 + 尾桨红白安全警戒双环 + 重载推力亮度联动）；
 * 3. 单 DrawCall 航行/双闪防撞灯（垂尾顶红双闪 + 机腹红灯 + 机身背闪 + 左红右绿翼尖/浮筒航灯）；
 * 4. 单 DrawCall 多发涡轴排气热浪与极克制尾喷余辉羽流（直读 `unitMeta.hardpoints.exhausts`，严格严守 Bloom <= 1.22）。
 */

import { createRotorcraftNavStrobeRig, resolveVehicleLightProfile } from './载具指示灯系统.mjs';

export { createRotorcraftNavStrobeRig, resolveVehicleLightProfile };

const DEG2RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;
const BLOOM_SAFE_LINEAR_CAP = 1.22;
export const ROTOR_TIP_LIGHT_BLOOM_CAP = 1.16;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

/**
 * 实测校准的旋翼外观与尾桨倾角配置表（GLB 局部坐标系：-Z 机鼻前，+Y 上，-X 左/Port，+X 右/Starboard）。
 */
const ROTORCRAFT_VISUAL_PRESETS = Object.freeze([
  Object.freeze({
    prefixes: ['US_CH53K'],
    tailCantDeg: 21.28,
    tailYawDeg: -2.91,
    mainBladeCount: 7,
    tailBladeCount: 4,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-2.192, 3.57, 1.075]) }),
      Object.freeze({ name: 'exhaust_center', pos: Object.freeze([-1.256, 3.9216, 3.975]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([2.18, 3.6276, 0.84]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_CH53'],
    tailCantDeg: 21.81,
    tailYawDeg: -0.45,
    mainBladeCount: 7,
    tailBladeCount: 4,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-1.757, 3.4044, 0.83]) }),
      Object.freeze({ name: 'exhaust_center', pos: Object.freeze([-0.873, 3.7094, 4.778]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([1.861, 3.4814, 0.769]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_CH47'],
    tailCantDeg: 0.0,
    mainTiltXDeg: 4.84,
    tailTiltXDeg: 5.53,
    tailPhaseOffsetDeg: -1.35,
    mainBladeCount: 3,
    tailBladeCount: 3,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-1.24, 3.3124, 6.62]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([1.23, 3.3224, 6.54]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_MH47'],
    tailCantDeg: 0.0,
    mainTiltXDeg: 7.66,
    tailTiltXDeg: 0.0,
    tailPhaseOffsetDeg: -1.95,
    mainBladeCount: 3,
    tailBladeCount: 3,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-1.24, 3.6704, 6.837]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([1.23, 3.6804, 6.757]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_MV-22'],
    tailCantDeg: 0.0,
    mainBladeCount: 3,
    tailBladeCount: 3,
    nacellePivots: Object.freeze({
      left: Object.freeze([-6.3138, 4.1047, -0.4651]),
      right: Object.freeze([6.3151, 4.1047, -0.4651]),
    }),
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-7.30, 3.6747, 2.4549]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([7.32, 3.8347, 2.4349]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_CV-22'],
    tailCantDeg: 0.0,
    mainBladeCount: 3,
    tailBladeCount: 3,
    nacellePivots: Object.freeze({
      left: Object.freeze([-6.3138, 4.1047, -0.4651]),
      right: Object.freeze([6.3151, 4.1047, -0.4651]),
    }),
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-7.22, 3.4547, 2.6149]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([7.4851, 3.5647, 2.3949]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_MH60M_IDAP', 'US_MH60M_SOAR'],
    tailCantDeg: 20.0,
    mainBladeCount: 4,
    tailBladeCount: 4,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-1.15, 2.3426, 3.125]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([1.15, 2.3426, 3.125]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_MH60X'],
    tailCantDeg: 5.0,
    mainBladeCount: 4,
    tailBladeCount: 5,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-0.312, 2.0276, 4.7]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([0.38, 1.9986, 4.658]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_UH60', 'US_MH60'],
    tailCantDeg: 0.0,
    mainBladeCount: 4,
    tailBladeCount: 4,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-0.65, 2.9876, 2.85]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([0.65, 2.9876, 2.85]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_AH64'],
    tailCantDeg: 0.0,
    mainBladeCount: 4,
    tailBladeCount: 4,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-1.05, 2.2059, 2.72]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([1.071, 2.3029, 2.678]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_AH-1Z'],
    tailCantDeg: 0.0,
    mainTiltXDeg: 0.0,
    mainBladeCount: 4,
    tailBladeCount: 4,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-0.63, 2.169, 3.31]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([0.68, 2.169, 3.31]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_UH-1Y'],
    tailCantDeg: 0.0,
    mainTiltXDeg: 3.7,
    mainBladeCount: 4,
    tailBladeCount: 4,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust_left', pos: Object.freeze([-0.71, 2.4954, 2.8304]) }),
      Object.freeze({ name: 'exhaust_right', pos: Object.freeze([0.65, 2.4954, 2.8304]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_RAH66'],
    tailCantDeg: 9.17,
    mainBladeCount: 5,
    tailBladeCount: 6,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust', pos: Object.freeze([0.0, 2.5396, 2.337]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_OH58'],
    tailCantDeg: 0.0,
    mainBladeCount: 4,
    tailBladeCount: 2,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust', pos: Object.freeze([0.0127, 2.0508, 1.0878]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_AH6', 'US_MH6'],
    tailCantDeg: 17.55,
    tailYawDeg: 1.33,
    mainBladeCount: 5,
    tailBladeCount: 4,
    exhausts: Object.freeze([
      Object.freeze({ name: 'exhaust', pos: Object.freeze([-0.0289, 0.9351, 1.7025]) }),
    ]),
  }),
  Object.freeze({
    prefixes: ['US_AH-1W'],
    tailCantDeg: 0.0,
    mainBladeCount: 2,
    tailBladeCount: 2,
  }),
]);

/**
 * 解析旋翼/倾转旋翼视觉动效参数（支持 CH-53K/E、CH-47/MH-47G、MV-22/CV-22 与全库通用直升机）。
 */
export function resolveRotorcraftVisualProfile(unitMeta = null, slugHint = '') {
  const rawSlug = String(slugHint || unitMeta?.slug || unitMeta?.id || '').replace(/^model:/i, '').trim();
  const upper = rawSlug.toUpperCase();
  const matched = ROTORCRAFT_VISUAL_PRESETS.find(p => upper && p.prefixes.some(px => upper.startsWith(px.toUpperCase()))) || null;
  const isCh47 = upper.startsWith('US_CH47') || upper.startsWith('US_MH47');
  const fullExhausts = Array.isArray(unitMeta?.hardpoints?.exhausts) && unitMeta.hardpoints.exhausts.length
    ? unitMeta.hardpoints.exhausts
    : (matched?.exhausts || []);
  return {
    slug: rawSlug,
    tailCantDeg: matched ? matched.tailCantDeg : 0,
    tailYawDeg: matched?.tailYawDeg ?? 0,
    mainTiltXDeg: matched?.mainTiltXDeg ?? 0,
    tailTiltXDeg: matched?.tailTiltXDeg ?? 0,
    tailPhaseOffsetDeg: matched?.tailPhaseOffsetDeg ?? 0,
    mainBladeCount: matched ? matched.mainBladeCount : (isCh47 ? 3 : 4),
    tailBladeCount: matched ? matched.tailBladeCount : (isCh47 ? 3 : 4),
    antiStrobeTailSpeed: 37.5,
    navStrobes: resolveVehicleLightProfile(unitMeta, { slugHint: rawSlug, role: 'rotorcraft' }).lights,
    nacellePivots: matched?.nacellePivots || null,
    exhausts: fullExhausts,
  };
}

/**
 * 在主旋翼/纵列旋翼前倾轴坐标系 `(eX=(1,0,0), eN=(0, cos t, -sin t), eZ=(0, sin t, cos t))` 中
 * 估算真实叶尖极径与共面轴向偏置，确保倾转旋翼轴的模糊圆盘与桨叶 100% 共面。
 */
export function estimateMainRotorDiscMetrics(THREE, slotNode, pivotArr = [0, 0, 0], tiltXDeg = 0) {
  const px = Number(pivotArr?.[0]) || 0;
  const py = Number(pivotArr?.[1]) || 0;
  const pz = Number(pivotArr?.[2]) || 0;
  const tiltRad = (Number(tiltXDeg) || 0) * DEG2RAD;
  const cosT = Math.cos(tiltRad);
  const sinT = Math.sin(tiltRad);

  let maxR = 0;
  let outerSumN = 0;
  let outerCnt = 0;

  if (slotNode?.traverse && THREE?.Matrix4 && THREE?.Vector3) {
    try {
      slotNode.updateMatrixWorld?.(true);
      const m4 = new THREE.Matrix4();
      const v3 = new THREE.Vector3();
      const parentInv = slotNode.parent?.matrixWorld
        ? new THREE.Matrix4().copy(slotNode.parent.matrixWorld).invert()
        : new THREE.Matrix4();
      const pts = [];
      slotNode.traverse(obj => {
        if (!obj?.isMesh || !obj.geometry?.attributes?.position || obj.userData?.isStylizedOutline || obj.userData?.ownsGeoMat) return;
        const posAttr = obj.geometry.attributes.position;
        if (typeof posAttr.getX !== 'function') return;
        m4.multiplyMatrices(parentInv, obj.matrixWorld);
        const step = posAttr.count > 8000 ? Math.max(1, Math.floor(posAttr.count / 4000)) : 1;
        for (let i = 0; i < posAttr.count; i += step) {
          v3.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).applyMatrix4(m4);
          const rx = v3.x - px;
          const ry = v3.y - py;
          const rz = v3.z - pz;
          const alongN = ry * cosT - rz * sinT;
          const inZ = ry * sinT + rz * cosT;
          const pr = Math.hypot(rx, inZ);
          if (pr > maxR) maxR = pr;
          pts.push([pr, alongN]);
        }
      });
      if (maxR > 1.2 && pts.length > 0) {
        const threshR = maxR * 0.45;
        for (const [pr, alongN] of pts) {
          if (pr >= threshR) {
            outerSumN += alongN;
            outerCnt += 1;
          }
        }
        const meanN = outerCnt > 0 ? outerSumN / outerCnt : 0;
        return {
          radius: clamp(maxR, 2.2, 13.0),
          offset: clamp((Number.isFinite(meanN) ? meanN : 0) + 0.035, -0.35, 0.40),
        };
      }
    } catch {
      maxR = 0;
    }
  }

  if (THREE?.Box3 && slotNode) {
    try {
      slotNode.updateMatrixWorld?.(true);
      const box = new THREE.Box3().setFromObject(slotNode);
      const rx = Math.max(Math.abs(box.max.x - px), Math.abs(box.min.x - px));
      const rz = Math.max(Math.abs(box.max.z - pz), Math.abs(box.min.z - pz));
      return { radius: clamp(Math.max(rx, rz, 5.4), 2.2, 13.0), offset: 0.04 };
    } catch {
      // fall through
    }
  }
  return { radius: 5.4, offset: 0.04 };
}

/**
 * 在倾斜尾桨正交基底 `M_tail = Ry(yaw) * Rz(cant)` 中
 * 一次估算尾桨真实盘面极径与轴向偏置（全叶尖极径采样，避免 45° X 型尾桨被 AABB 缩水）。
 */
export function estimateTailRotorDiscMetrics(THREE, slotNode, pivotArr = [0, 0, 0], tailCantDeg = 0, tailYawDeg = 0) {
  const px = Number(pivotArr?.[0]) || 0;
  const py = Number(pivotArr?.[1]) || 0;
  const pz = Number(pivotArr?.[2]) || 0;
  const cantRad = (Number(tailCantDeg) || 0) * DEG2RAD;
  const yawRad = (Number(tailYawDeg) || 0) * DEG2RAD;
  const cosC = Math.cos(cantRad);
  const sinC = Math.sin(cantRad);
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);
  const exX = cosY * cosC, exY = sinC, exZ = -sinY * cosC;
  const eyX = -cosY * sinC, eyY = cosC, eyZ = sinY * sinC;
  const ezX = sinY, ezZ = cosY;

  let minN = Infinity; let maxN = -Infinity;
  let minU = Infinity; let maxU = -Infinity;
  let minV = Infinity; let maxV = -Infinity;

  if (slotNode?.traverse && THREE?.Matrix4 && THREE?.Vector3) {
    try {
      slotNode.updateMatrixWorld?.(true);
      const m4 = new THREE.Matrix4();
      const v3 = new THREE.Vector3();
      const parentInv = slotNode.parent?.matrixWorld
        ? new THREE.Matrix4().copy(slotNode.parent.matrixWorld).invert()
        : new THREE.Matrix4();
      const cachedPts = [];
      slotNode.traverse(obj => {
        if (!obj?.isMesh || !obj.geometry?.attributes?.position || obj.userData?.isStylizedOutline || obj.userData?.ownsGeoMat) return;
        const posAttr = obj.geometry.attributes.position;
        if (typeof posAttr.getX !== 'function') return;
        m4.multiplyMatrices(parentInv, obj.matrixWorld);
        const step = posAttr.count > 8000 ? Math.max(1, Math.floor(posAttr.count / 4000)) : 1;
        for (let i = 0; i < posAttr.count; i += step) {
          v3.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).applyMatrix4(m4);
          const rx = v3.x - px;
          const ry = v3.y - py;
          const rz = v3.z - pz;
          const alongN = rx * exX + ry * exY + rz * exZ;
          const inU = rx * eyX + ry * eyY + rz * eyZ;
          const inV = rx * ezX + rz * ezZ;
          if (alongN < minN) minN = alongN; if (alongN > maxN) maxN = alongN;
          if (inU < minU) minU = inU; if (inU > maxU) maxU = inU;
          if (inV < minV) minV = inV; if (inV > maxV) maxV = inV;
          cachedPts.push([alongN, inU, inV]);
        }
      });

      if (cachedPts.length > 0 && Number.isFinite(minU)) {
        const rawCenterU = (minU + maxU) * 0.5;
        const rawCenterV = (minV + maxV) * 0.5;
        const centerU = clamp(Math.abs(rawCenterU) < 0.35 ? rawCenterU : 0, -0.35, 0.35);
        const centerV = clamp(Math.abs(rawCenterV) < 0.35 ? rawCenterV : 0, -0.35, 0.35);
        let maxTipR = 0;
        for (const [, inU, inV] of cachedPts) {
          const pr = Math.hypot(inU - centerU, inV - centerV);
          if (pr > maxTipR) maxTipR = pr;
        }
        if (maxTipR > 0.25) {
          const threshR = maxTipR * 0.55;
          let outerSumN = 0;
          let outerCnt = 0;
          for (const [alongN, inU, inV] of cachedPts) {
            if (Math.hypot(inU - centerU, inV - centerV) >= threshR) {
              outerSumN += alongN;
              outerCnt += 1;
            }
          }
          const offsetN = outerCnt > 0 ? (outerSumN / outerCnt) : ((minN + maxN) * 0.5);
          return {
            radius: clamp(maxTipR * 1.01, 0.45, 3.6),
            offset: clamp(Number.isFinite(offsetN) ? offsetN : 0, -1.6, 1.6),
            centerU,
            centerV,
          };
        }
      }
    } catch {
      // fall through
    }
  }

  // Mock THREE 或仅 Box3 回退路径
  if (THREE?.Box3 && slotNode) {
    try {
      slotNode.updateMatrixWorld?.(true);
      const box = new THREE.Box3().setFromObject(slotNode);
      const ry = Math.max(Math.abs(box.max.y - py), Math.abs(box.min.y - py));
      const rz = Math.max(Math.abs(box.max.z - pz), Math.abs(box.min.z - pz));
      const rxMid = ((box.min.x + box.max.x) * 0.5) - px;
      const ryMid = ((box.min.y + box.max.y) * 0.5) - py;
      const offsetProj = rxMid * cosC + ryMid * sinC;
      const r = clamp(Math.max(ry, rz, 1.15), 0.6, 3.6);
      return { radius: r, offset: clamp(Number.isFinite(offsetProj) ? offsetProj : 0, -1.5, 1.5), centerU: 0, centerV: 0 };
    } catch {
      // fall through
    }
  }
  return { radius: 1.25, offset: 0, centerU: 0, centerV: 0 };
}

const GLSL_ROTOR_FINALIZE = `
  vec3 rotorAcesFilm(vec3 x) {
    x *= 1.05;
    float a = 2.51; float b = 0.03; float c = 2.43; float d = 0.59; float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }
  vec4 finalizeRotorColor(vec3 linCol, float alpha, float linearOut, float bloomCap) {
    vec3 safe = min(max(linCol, vec3(0.0)), vec3(bloomCap));
    if (linearOut > 0.5) return vec4(safe, alpha);
    return vec4(pow(rotorAcesFilm(safe), vec3(1.0 / 2.2)), alpha);
  }
`;

const ROTOR_DISC_VERT = /* glsl */ `
  uniform float uOuterRadius;
  uniform float uAxisMode;
  varying vec2 vRingUv;
  void main() {
    float rSafe = max(0.25, uOuterRadius);
    if (uAxisMode < 0.5) {
      vRingUv = vec2(position.x, position.z) / rSafe;
    } else if (uAxisMode < 1.5) {
      vRingUv = vec2(position.z, position.y) / rSafe;
    } else {
      vRingUv = vec2(position.x, position.y) / rSafe;
    }
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ROTOR_DISC_FRAG = /* glsl */ `
  uniform float uPhase;
  uniform float uOpacity;
  uniform float uBladeCount;
  uniform float uIsTail;
  uniform float uThrustLoad;
  uniform float uLinearOutput;
  uniform float uBloomCap;
  varying vec2 vRingUv;
  ${GLSL_ROTOR_FINALIZE}

  void main() {
    float r = length(vRingUv);
    if (r < 0.13 || r > 1.0) discard;
    float theta = atan(vRingUv.y, vRingUv.x);
    float radialEnv = smoothstep(0.14, 0.25, r) * (1.0 - smoothstep(0.91, 1.0, r));
    float blades = max(2.0, uBladeCount);
    float sector = theta * blades - uPhase;
    float sweep = pow(0.5 + 0.5 * cos(sector), 2.1);
    float trail = pow(0.5 + 0.5 * sin(sector * 2.0 + r * 4.0), 1.6);

    vec3 darkCarbon = vec3(0.048, 0.054, 0.060);
    vec3 sweepLight = vec3(0.115, 0.125, 0.138) * (0.48 + 0.52 * uThrustLoad);
    vec3 col = darkCarbon + sweepLight * (sweep * 0.72 + trail * 0.28);

    float tipAlphaBoost = 0.0;
    if (uIsTail > 0.5) {
      // 尾桨高辨识安全警戒双环（内白环 + 外安全红环），受旋转扇区调制
      float bandWhite = smoothstep(0.68, 0.72, r) * (1.0 - smoothstep(0.79, 0.83, r));
      float bandRed   = smoothstep(0.83, 0.87, r) * (1.0 - smoothstep(0.95, 0.99, r));
      float modSweep = mix(0.72, 1.18, sweep);
      col = mix(col, vec3(0.62, 0.62, 0.60) * modSweep, bandWhite * 0.88);
      col = mix(col, vec3(0.82, 0.12, 0.07) * modSweep, bandRed * 0.92);
      tipAlphaBoost = (bandWhite + bandRed) * 0.54;
    } else {
      // 主桨/倾转桨克制外缘微黄灰示警线 + 桨尖涡流提亮
      float tipBand = smoothstep(0.89, 0.92, r) * (1.0 - smoothstep(0.96, 0.99, r));
      col = mix(col, vec3(0.32, 0.30, 0.22), tipBand * 0.48 * (0.65 + 0.35 * sweep));
      tipAlphaBoost = tipBand * 0.18;
    }

    float baseAlpha = clamp(uOpacity * radialEnv * mix(0.65, 1.50, sweep * 0.72 + trail * 0.28) + tipAlphaBoost * max(0.32, uOpacity), 0.0, 0.86);
    gl_FragColor = finalizeRotorColor(col, baseAlpha, uLinearOutput, uBloomCap);
  }
`;

/**
 * 构建程序化径向条纹旋翼模糊圆盘（保持与现有 `createRotorBlurDisc` 完全向后兼容的旋转、位置与 `.opacity` API）。
 */
export function createProceduralRotorBlurDisc(
  THREE,
  radiusMeters,
  {
    axis = 'y',
    offset = 0.04,
    centerU = 0,
    centerV = 0,
    opacity = 0.22,
    bladeCount = 4,
    isTail = false,
    linearOutput = true,
  } = {},
) {
  const safeR = clamp(Number(radiusMeters) || (isTail ? 1.2 : 5.4), 0.5, 13.0);
  const geo = new THREE.RingGeometry(safeR * 0.14, safeR * 1.0, isTail ? 32 : 44);
  if (axis === 'y') {
    geo.rotateX?.(-Math.PI / 2);
  } else if (axis === 'x') {
    geo.rotateY?.(Math.PI / 2);
  }

  let mat;
  if (typeof THREE.ShaderMaterial === 'function') {
    const uniforms = {
      uOuterRadius: { value: safeR },
      uAxisMode: { value: axis === 'y' ? 0.0 : (axis === 'x' ? 1.0 : 2.0) },
      uPhase: { value: 0.0 },
      uOpacity: { value: clamp(Number(opacity) || 0.22, 0, 1) },
      uBladeCount: { value: clamp(Number(bladeCount) || 4, 2, 10) },
      uIsTail: { value: isTail ? 1.0 : 0.0 },
      uThrustLoad: { value: 0.8 },
      uLinearOutput: { value: linearOutput ? 1.0 : 0.0 },
      uBloomCap: { value: BLOOM_SAFE_LINEAR_CAP },
    };
    mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: ROTOR_DISC_VERT,
      fragmentShader: ROTOR_DISC_FRAG,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    Object.defineProperty(mat, 'opacity', {
      configurable: true,
      get: () => uniforms.uOpacity.value,
      set: v => {
        if (Number.isFinite(Number(v))) uniforms.uOpacity.value = clamp(Number(v), 0, 1);
      },
    });
  } else {
    mat = new THREE.MeshBasicMaterial({
      color: isTail ? 0x3b2828 : 0x1e2422,
      transparent: true,
      opacity: clamp(Number(opacity) || 0.22, 0, 1),
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = isTail ? 'tail_rotor_blur_disc' : 'rotor_blur_disc';
  if (mesh.position?.set) {
    if (axis === 'z') mesh.position.set(centerU, centerV, offset);
    else if (axis === 'x') mesh.position.set(offset, centerU, centerV);
    else mesh.position.set(centerU, offset, centerV);
  } else if (mesh.position) {
    mesh.position.y = offset;
  }
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = isTail ? 3 : 2;
  mesh.userData = mesh.userData || {};
  mesh.userData.ownsGeoMat = true;
  mesh.userData.isTailBlur = Boolean(isTail);
  return mesh;
}

/** 更新主/尾桨程序化模糊盘着色器相位与载荷强度均匀变量，零分配。 */
export function updateRotorBlurDiscUniforms(discMesh, phaseRad = 0, thrustLoad = 0.8) {
  const u = discMesh?.material?.uniforms;
  if (!u) return;
  if (u.uPhase) u.uPhase.value = Number.isFinite(phaseRad) ? phaseRad : 0;
  if (u.uThrustLoad) u.uThrustLoad.value = clamp(Number(thrustLoad) || 0.8, 0.2, 1.2);
}

const EXHAUST_HEAT_VERT = /* glsl */ `
  attribute float aSeed;
  varying float vSeed;
  varying vec2 vUv;
  void main() {
    vSeed = aSeed;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const EXHAUST_HEAT_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uThrottle;
  uniform float uDownwash;
  uniform float uLinearOutput;
  uniform float uBloomCap;
  varying float vSeed;
  varying vec2 vUv;
  ${GLSL_ROTOR_FINALIZE}

  void main() {
    float throttle = clamp(uThrottle, 0.0, 1.2);
    if (throttle < 0.05) discard;
    float across = abs(vUv.x - 0.5) * 2.0;
    float crossEnv = (1.0 - smoothstep(0.18, 1.0, across));
    float y = clamp(vUv.y, 0.0, 1.0);
    float lenEnv = smoothstep(0.0, 0.12, y) * (1.0 - smoothstep(0.28, 1.0, y));

    float spd = 7.5 + throttle * 4.5 + uDownwash * 2.5;
    float w1 = sin(y * 14.0 - uTime * spd + vSeed * 6.28 + sin(vUv.x * 7.5) * 0.9);
    float w2 = cos(y * 23.0 - uTime * (spd * 1.45) - vSeed * 4.1 + vUv.x * 9.0);
    float shimmer = 0.5 + 0.5 * (0.62 * w1 + 0.38 * w2);

    // 喷口根部克制高温琥珀余辉 + 后段流动热浪湍流（严守 Bloom <= 1.22 安全限幅）
    float nozzleGlow = exp(-y * 6.8) * (0.60 + 0.40 * throttle);
    vec3 sootHaze = vec3(0.38, 0.41, 0.44) * (0.72 + 0.48 * shimmer);
    vec3 heatAmber = vec3(0.96, 0.42, 0.10) * nozzleGlow;
    vec3 col = sootHaze + heatAmber;

    float alpha = clamp(crossEnv * lenEnv * (0.16 + 0.22 * shimmer) * (0.60 + 0.40 * throttle) + crossEnv * nozzleGlow * 0.32, 0.0, 0.52);
    gl_FragColor = finalizeRotorColor(col, alpha, uLinearOutput, uBloomCap);
  }
`;

function buildExhaustPlumeMesh(
  THREE,
  portDefs,
  { plumeLen = 3.4, baseRadius = 0.28, tipRadius = 0.78, dropScale = 0.42, linearOutput = true, meshName = 'rotorcraft_exhaust_heat_fx' } = {},
) {
  if (!portDefs.length || !THREE?.BufferGeometry || !THREE?.BufferAttribute || !THREE?.ShaderMaterial || !THREE?.Mesh) {
    return null;
  }
  const segsAlong = 5;
  const ribbonsPerPort = 2;
  const vertsPerRibbon = (segsAlong + 1) * 2;
  const totalVerts = portDefs.length * ribbonsPerPort * vertsPerRibbon;
  const pos = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const seed = new Float32Array(totalVerts);
  const indices = [];
  let vi = 0;

  for (let ei = 0; ei < portDefs.length; ei += 1) {
    const { ox, oy, oz, seed: portSeed } = portDefs[ei];
    let { dx, dy, dz } = portDefs[ei];
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy /= dl; dz /= dl;

    let rx = -dz; let ry = 0; let rz = dx;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; rz /= rl;
    const ux = dy * rz - dz * ry;
    const uy = dz * rx - dx * rz;
    const uz = dx * ry - dy * rx;

    for (let rb = 0; rb < ribbonsPerPort; rb += 1) {
      const bx = rb === 0 ? rx : ux;
      const by = rb === 0 ? ry : uy;
      const bz = rb === 0 ? rz : uz;
      const baseRow = vi;
      for (let s = 0; s <= segsAlong; s += 1) {
        const t = s / segsAlong;
        const along = t * plumeLen;
        const drop = t * t * dropScale;
        const rad = baseRadius + (tipRadius - baseRadius) * Math.pow(t, 0.8);
        const cx = ox + dx * along;
        const cy = oy + dy * along - drop;
        const cz = oz + dz * along;

        for (let side = 0; side < 2; side += 1) {
          const sign = side === 0 ? -1 : 1;
          const o3 = vi * 3;
          const o2 = vi * 2;
          pos[o3] = cx + bx * sign * rad;
          pos[o3 + 1] = cy + by * sign * rad;
          pos[o3 + 2] = cz + bz * sign * rad;
          uv[o2] = side;
          uv[o2 + 1] = t;
          seed[vi] = portSeed;
          vi += 1;
        }
        if (s < segsAlong) {
          const r0 = baseRow + s * 2;
          const r1 = r0 + 2;
          indices.push(r0, r0 + 1, r1 + 1, r0, r1 + 1, r1);
        }
      }
    }
  }

  if (vi === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setIndex(indices);

  const uniforms = {
    uTime: { value: 0 },
    uThrottle: { value: 0.8 },
    uDownwash: { value: 0.4 },
    uLinearOutput: { value: linearOutput ? 1.0 : 0.0 },
    uBloomCap: { value: BLOOM_SAFE_LINEAR_CAP },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: EXHAUST_HEAT_VERT,
    fragmentShader: EXHAUST_HEAT_FRAG,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = meshName;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.userData = mesh.userData || {};
  mesh.userData.ownsGeoMat = true;
  return { mesh, uniforms };
}

/**
 * 构建 1 DrawCall 多发涡轴排气热浪羽流合批对象（已解除倾转机屏蔽，直读 `unitMeta.hardpoints.exhausts` 与预设坐标）。
 */
export function createRotorcraftExhaustHeatRig(
  THREE,
  unitMeta = null,
  { slugHint = '', isTiltrotor = false, linearOutput = true } = {},
) {
  if (!THREE?.BufferGeometry || !THREE?.BufferAttribute || !THREE?.ShaderMaterial || !THREE?.Mesh) {
    return null;
  }
  const prof = resolveRotorcraftVisualProfile(unitMeta, slugHint);
  const exhausts = prof.exhausts || [];
  if (!exhausts.length) return null;

  const portDefs = [];
  for (let ei = 0; ei < exhausts.length; ei += 1) {
    const ep = exhausts[ei]?.pos;
    if (!Array.isArray(ep) || ep.length < 3) continue;
    const ox = Number(ep[0]) || 0;
    const oy = Number(ep[1]) || 0;
    const oz = Number(ep[2]) || 0;
    const sideSign = Math.abs(ox) > 0.25 ? Math.sign(ox) : 0;
    portDefs.push({
      ox, oy, oz,
      dx: sideSign * (isTiltrotor ? 0.14 : 0.22),
      dy: isTiltrotor ? -0.05 : -0.20,
      dz: 1.0,
      seed: ((ei * 0.37) + (ox * 0.13) + (oz * 0.07)) % 1.0,
    });
  }
  const built = buildExhaustPlumeMesh(THREE, portDefs, { linearOutput });
  if (!built) return null;
  const { mesh, uniforms } = built;

  return {
    mesh,
    slug: prof.slug || slugHint,
    portCount: portDefs.length,
    isNacelleMounted: false,
    update(simClockSec = 0, { throttle01 = 0.8, downwash01 = 0.4, active = true } = {}) {
      uniforms.uTime.value = Number.isFinite(simClockSec) ? simClockSec : 0;
      uniforms.uThrottle.value = active ? clamp(Number(throttle01) || 0.8, 0, 1.2) : 0;
      uniforms.uDownwash.value = clamp(Number(downwash01) || 0.4, 0, 1.2);
      mesh.visible = Boolean(active) && uniforms.uThrottle.value > 0.04;
    },
  };
}

/**
 * 构建 V-22 左右短舱随动 AE 1107C 排气热浪羽流：分别挂接至左右 `tiltNacellePivot`，
 * 飞机模式(0°)水平向尾喷出，半倾转(52°)斜向后下喷出，悬停/反推急刹(90°–96°)垂直直轰地表。
 */
export function createTiltrotorNacelleExhaustRigs(
  THREE,
  unitMeta = null,
  { slugHint = '', leftPivot = null, rightPivot = null, linearOutput = true } = {},
) {
  if (!THREE?.BufferGeometry || !THREE?.BufferAttribute || !THREE?.ShaderMaterial || !THREE?.Mesh) {
    return null;
  }
  const prof = resolveRotorcraftVisualProfile(unitMeta, slugHint);
  const exhausts = prof.exhausts || [];
  if (!exhausts.length) return null;

  const slotLeft = unitMeta?.slots?.find?.(s => s.slot === 'tilt_nacelle_left')?.pivot;
  const slotRight = unitMeta?.slots?.find?.(s => s.slot === 'tilt_nacelle_right')?.pivot;
  const lPiv = slotLeft || prof.nacellePivots?.left || [-6.3138, 4.1047, -0.4651];
  const rPiv = slotRight || prof.nacellePivots?.right || [6.3151, 4.1047, -0.4651];

  const leftPorts = [];
  const rightPorts = [];
  for (let ei = 0; ei < exhausts.length; ei += 1) {
    const item = exhausts[ei];
    const ep = item?.pos;
    if (!Array.isArray(ep) || ep.length < 3) continue;
    const isLeft = String(item.name || '').includes('left') || Number(ep[0]) < 0;
    const piv = isLeft ? lPiv : rPiv;
    const targetList = isLeft ? leftPorts : rightPorts;
    targetList.push({
      ox: (Number(ep[0]) || 0) - (Number(piv[0]) || 0),
      oy: (Number(ep[1]) || 0) - (Number(piv[1]) || 0),
      oz: (Number(ep[2]) || 0) - (Number(piv[2]) || 0),
      dx: isLeft ? -0.06 : 0.06,
      dy: -0.04,
      dz: 1.0,
      seed: ((ei * 0.41) + 0.17) % 1.0,
    });
  }

  const leftBuilt = buildExhaustPlumeMesh(THREE, leftPorts, {
    plumeLen: 4.2, baseRadius: 0.34, tipRadius: 0.88, dropScale: 0, linearOutput, meshName: 'tiltrotor_nacelle_exhaust_left',
  });
  const rightBuilt = buildExhaustPlumeMesh(THREE, rightPorts, {
    plumeLen: 4.2, baseRadius: 0.34, tipRadius: 0.88, dropScale: 0, linearOutput, meshName: 'tiltrotor_nacelle_exhaust_right',
  });

  if (leftBuilt?.mesh && leftPivot?.add) leftPivot.add(leftBuilt.mesh);
  if (rightBuilt?.mesh && rightPivot?.add) rightPivot.add(rightBuilt.mesh);

  const builtList = [leftBuilt, rightBuilt].filter(Boolean);
  if (!builtList.length) return null;

  return {
    mesh: leftBuilt?.mesh || rightBuilt?.mesh || null,
    meshes: builtList.map(b => b.mesh),
    leftMesh: leftBuilt?.mesh || null,
    rightMesh: rightBuilt?.mesh || null,
    slug: prof.slug || slugHint,
    portCount: leftPorts.length + rightPorts.length,
    isNacelleMounted: true,
    update(simClockSec = 0, { throttle01 = 0.8, downwash01 = 0.4, active = true } = {}) {
      const t = Number.isFinite(simClockSec) ? simClockSec : 0;
      const thr = active ? clamp(Number(throttle01) || 0.8, 0, 1.2) : 0;
      const dw = clamp(Number(downwash01) || 0.4, 0, 1.2);
      const vis = Boolean(active) && thr > 0.04;
      for (let i = 0; i < builtList.length; i += 1) {
        const b = builtList[i];
        b.uniforms.uTime.value = t;
        b.uniforms.uThrottle.value = thr;
        b.uniforms.uDownwash.value = dw;
        b.mesh.visible = vis;
      }
    },
  };
}

const ROTOR_TIP_LIGHT_VERT = /* glsl */ `
  uniform float uOuterRadius;
  varying vec2 vRingUv;
  void main() {
    vRingUv = position.xy / max(0.25, uOuterRadius);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ROTOR_TIP_LIGHT_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uThrottle;
  uniform float uBladeCount;
  uniform float uSpinSign;
  uniform float uEnvGain;
  uniform float uLinearOutput;
  uniform float uBloomCap;
  varying vec2 vRingUv;
  ${GLSL_ROTOR_FINALIZE}

  void main() {
    float r = length(vRingUv);
    if (r < 0.90 || r > 1.0) discard;
    float theta = atan(vRingUv.y, vRingUv.x);
    float ringBand = exp(-pow((r - 0.968) / 0.015, 2.0));
    float sector = theta * max(2.0, uBladeCount) - uSpinSign * uTime * 3.0;
    float arcTrail = pow(0.5 + 0.5 * cos(sector), 3.0);
    float arcMask = 0.28 + 0.72 * arcTrail;
    vec3 tipColor = vec3(0.24, 0.92, 0.64) * (0.72 + 0.36 * arcTrail) * uEnvGain;
    float alpha = clamp(ringBand * arcMask * (0.28 + 0.34 * clamp(uThrottle, 0.0, 1.2)), 0.0, 0.66);
    if (alpha <= 0.008) discard;
    gl_FragColor = finalizeRotorColor(tipColor, alpha, uLinearOutput, uBloomCap);
  }
`;

/**
 * 构建 V-22 38ft 巨桨叶尖微光弧（1-2 DC 合批，NormalBlending，线性亮度严格 <= 1.16 零 Bloom 白雾）。
 */
export function createRotorTipLightRig(
  THREE,
  { leftRadius = 5.65, leftOffset = 0, rightRadius = 5.65, rightOffset = 0, bladeCount = 3, linearOutput = true } = {},
) {
  if (!THREE?.RingGeometry || !THREE?.Mesh) return null;

  const makeSide = (radius, offset, spinSign, name) => {
    const safeR = clamp(Number(radius) || 5.65, 1.0, 10.0);
    const geo = new THREE.RingGeometry(safeR * 0.915, safeR * 1.015, 48);
    let uniforms = null;
    let mat;
    if (typeof THREE.ShaderMaterial === 'function') {
      uniforms = {
        uOuterRadius: { value: safeR },
        uTime: { value: 0 },
        uThrottle: { value: 0.85 },
        uBladeCount: { value: clamp(Number(bladeCount) || 3, 2, 8) },
        uSpinSign: { value: spinSign },
        uEnvGain: { value: 0.92 },
        uLinearOutput: { value: linearOutput ? 1.0 : 0.0 },
        uBloomCap: { value: ROTOR_TIP_LIGHT_BLOOM_CAP },
      };
      mat = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: ROTOR_TIP_LIGHT_VERT,
        fragmentShader: ROTOR_TIP_LIGHT_FRAG,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        blending: THREE.NormalBlending ?? 1,
        side: THREE.DoubleSide,
      });
    } else {
      mat = new THREE.MeshBasicMaterial({
        color: 0x3ceb9e,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.position?.set?.(0, 0, Number(offset) || 0);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 4;
    mesh.userData = mesh.userData || {};
    mesh.userData.ownsGeoMat = true;
    return { mesh, uniforms };
  };

  const left = makeSide(leftRadius, leftOffset, 1.0, 'rotor_tip_light_left');
  const right = makeSide(rightRadius, rightOffset, -1.0, 'rotor_tip_light_right');

  return {
    meshes: [left.mesh, right.mesh],
    leftMesh: left.mesh,
    rightMesh: right.mesh,
    bloomCap: ROTOR_TIP_LIGHT_BLOOM_CAP,
    update(simClockSec = 0, { active = true, throttle01 = 0.85, envMode = 'day' } = {}) {
      const t = Number.isFinite(simClockSec) ? simClockSec : 0;
      const thr = active ? clamp(Number(throttle01) || 0.85, 0, 1.2) : 0;
      const envGain = envMode === 'night' || envMode === 'dusk' ? 1.08 : 0.92;
      const vis = Boolean(active) && thr > 0.05;
      for (const side of [left, right]) {
        side.mesh.visible = vis;
        if (side.uniforms) {
          side.uniforms.uTime.value = t;
          side.uniforms.uThrottle.value = thr;
          side.uniforms.uEnvGain.value = envGain;
        }
      }
    },
  };
}
