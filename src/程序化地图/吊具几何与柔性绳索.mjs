/**
 * Scavenger 旋翼吊运分级防悬空吊具与三态柔性绳索子模块（SCAV-121）：
 *
 * 零外部依赖纯 ESM 模块，供 `旋翼吊运渲染.mjs` 与 Node 纯规则单测共享：
 * 1. 车体实锚求解器（车型覆盖表 + 一次性 hull 节点分位数剥离天线/炮管 + unitMeta 兜底）；
 * 2. 分级防悬空吊具：重型履带采用外展 H 型承重架 + 侧防磨垫 + 车底宽幅兜底托带，
 *    轮式/轻中载具采用真实底盘四角卸扣 + 工业黄/橙汇流环；
 * 3. 三态解析柔性曲线（热路径严格零堆分配）：承重悬链与迎风尾弓、触地卸力松弛弯折、脱钩衰减行波甩尾。
 */

const TWO_PI = Math.PI * 2;
import { emitCompactBotSlingRigExt, emitDualHookSlingRigExt, emitTiltrotorShortSlingRigExt } from './吊具构型扩展.mjs';
import { SPECIAL_AIRLIFT_SLING_PROFILE as bot } from './特殊战备契约.mjs';

export const CABLE_STYLE = Object.freeze({
  STEEL_BRAID: 0,
  NYLON_WEAVE: 1,
  APEX_HIVIS: 2,
  HEAVY_PENDANT: 3,
});

const DEG2RAD = Math.PI / 180;

/** 吊具构型枚举：重型外展 H 架、四角底盘卸扣和机器人蜘蛛微吊架。 */
export const HARNESS_TYPES = Object.freeze({
  COMPACT_BOT_CRADLE: 'COMPACT_BOT_CRADLE',
  CRADLE_H_FRAME: 'cradle_h_frame',
  CHASSIS_SHACKLES: 'chassis_shackles',
});

/** 触地卸力松弛阶段持续秒数（与旋翼降落缓冲节奏同源）。 */
export const SLING_LANDING_SLACK_SEC = 0.38;
/** 脱钩甩尾衰减行波持续秒数（与火工脱钩动画同源）。 */
export const SLING_UNHOOK_WHIP_SEC = 0.38;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * 旋转欧拉角 YXZ（与 `载具动效控制.mjs` / `旋翼吊运渲染.mjs` 同源）。
 * 将局部向量 `(lx, ly, lz)` 变换并叠加 `(ox, oy, oz)` 后写入目标数组，零堆分配。
 */
export function transformLocalYXZInto(lx, ly, lz, ox, oy, oz, yaw, rx, rz, outArr, offset = 0) {
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);

  const x1 = lx * cz - ly * sz;
  const y1 = lx * sz + ly * cz;
  const z1 = lz;

  const x2 = x1;
  const y2 = y1 * cx - z1 * sx;
  const z2 = y1 * sx + z1 * cx;

  outArr[offset] = ox + x2 * cy + z2 * sy;
  outArr[offset + 1] = oy + y2;
  outArr[offset + 2] = oz - x2 * sy + z2 * cy;
}

/**
 * 空运常客车体实锚与吊具几何覆盖表（坐标系为运行时 payloadNode 局部系：+Z 车头，-Z 车尾，+Y 向上）。
 * 所有高度基于实车底盘/翼子板与炮塔顶实测值，彻底剔除鞭状天线与前伸炮管干扰。
 */
export const VEHICLE_SLING_RIG_OVERRIDES = Object.freeze([
  Object.freeze({
    prefixes: ['SP_ZHONGYA_04', 'SPECIAL:SP_ZHONGYA_04'],
    rig: Object.freeze({
      harnessType: HARNESS_TYPES.COMPACT_BOT_CRADLE,
      halfW: bot.halfWidth, frontZ: bot.frontZ, rearZ: bot.rearZ,
      chassisAnchorY: bot.chassisAnchorY, turretClearY: bot.turretClearY,
      slingAttachY: bot.slingAttachY, hullTopY: bot.slingAttachY,
      bellyY: 0.45, cradleHalfW: 1.66,
      pendantMinM: bot.pendantMinM, pendantMaxM: bot.pendantMaxM,
      unhookBounceClearanceM: bot.unhookBounceClearanceM,
    }),
  }),
  Object.freeze({
    prefixes: ['US_M1A2', 'US_M1A1', 'US_M1_'],
    rig: Object.freeze({
      harnessType: HARNESS_TYPES.CRADLE_H_FRAME,
      halfW: 1.80,
      hullTopY: 1.50,
      chassisAnchorY: 1.44,
      bellyY: 0.28,
      frontZ: 2.35,
      rearZ: -2.42,
      turretClearY: 3.22,
      cradleHalfW: 2.12,
    }),
  }),
  Object.freeze({
    prefixes: ['US_M109', 'US_M270', 'US_M88', 'US_ABV'],
    rig: Object.freeze({
      harnessType: HARNESS_TYPES.CRADLE_H_FRAME,
      halfW: 1.66,
      hullTopY: 1.85,
      chassisAnchorY: 1.72,
      bellyY: 0.30,
      frontZ: 2.32,
      rearZ: -2.46,
      turretClearY: 3.45,
      cradleHalfW: 1.98,
    }),
  }),
  Object.freeze({
    prefixes: ['US_M2A', 'US_M3A', 'US_AMPV', 'US_M113', 'US_AAV', 'US_ACV'],
    rig: Object.freeze({
      harnessType: HARNESS_TYPES.CHASSIS_SHACKLES,
      halfW: 1.56,
      hullTopY: 1.76,
      chassisAnchorY: 1.42,
      bellyY: 0.28,
      frontZ: 2.38,
      rearZ: -2.36,
      turretClearY: 3.12,
      cradleHalfW: 1.88,
    }),
  }),
  Object.freeze({
    prefixes: ['US_LAV'],
    rig: Object.freeze({
      harnessType: HARNESS_TYPES.CHASSIS_SHACKLES,
      halfW: 1.24,
      hullTopY: 1.80,
      chassisAnchorY: 1.14,
      bellyY: 0.36,
      frontZ: 2.40,
      rearZ: -2.42,
      turretClearY: 2.75,
      cradleHalfW: 1.54,
    }),
  }),
  Object.freeze({
    prefixes: ['US_STRYKER', 'US_M1126', 'US_M1128', 'US_M1134'],
    rig: Object.freeze({
      harnessType: HARNESS_TYPES.CHASSIS_SHACKLES,
      halfW: 1.38,
      hullTopY: 2.02,
      chassisAnchorY: 1.28,
      bellyY: 0.42,
      frontZ: 2.60,
      rearZ: -2.60,
      turretClearY: 2.95,
      cradleHalfW: 1.68,
    }),
  }),
  Object.freeze({
    prefixes: ['US_IFAV', 'US_GMV', 'US_ISV', 'US_DAGOR', 'US_LSV'],
    rig: Object.freeze({
      harnessType: HARNESS_TYPES.CHASSIS_SHACKLES,
      halfW: 0.98,
      hullTopY: 1.34,
      chassisAnchorY: 0.78,
      bellyY: 0.32,
      frontZ: 1.82,
      rearZ: -1.76,
      turretClearY: 2.15,
      cradleHalfW: 1.24,
    }),
  }),
  Object.freeze({
    prefixes: ['US_HMMWV', 'US_HUMVEE'],
    rig: Object.freeze({
      harnessType: HARNESS_TYPES.CHASSIS_SHACKLES,
      halfW: 1.06,
      hullTopY: 1.52,
      chassisAnchorY: 0.86,
      bellyY: 0.36,
      frontZ: 1.96,
      rearZ: -1.90,
      turretClearY: 2.38,
      cradleHalfW: 1.34,
    }),
  }),
  Object.freeze({
    prefixes: ['US_JLTV', 'US_MATV', 'US_MRAP', 'US_COUGAR'],
    rig: Object.freeze({
      harnessType: HARNESS_TYPES.CHASSIS_SHACKLES,
      halfW: 1.15,
      hullTopY: 1.80,
      chassisAnchorY: 0.98,
      bellyY: 0.42,
      frontZ: 2.14,
      rearZ: -2.06,
      turretClearY: 2.65,
      cradleHalfW: 1.44,
    }),
  }),
  Object.freeze({
    prefixes: ['US_LMTV', 'US_MTVR', 'US_HEMTT', 'US_FMTV', 'US_LVSR'],
    rig: Object.freeze({
      harnessType: HARNESS_TYPES.CHASSIS_SHACKLES,
      halfW: 1.42,
      hullTopY: 2.35,
      chassisAnchorY: 1.32,
      bellyY: 0.44,
      frontZ: 3.16,
      rearZ: -3.22,
      turretClearY: 3.75,
      cradleHalfW: 1.66,
    }),
  }),
]);

function quantileSorted(arr, q) {
  if (!arr.length) return 0;
  const idx = clamp(Math.floor((arr.length - 1) * q), 0, arr.length - 1);
  return arr[idx];
}

/**
 * 一次性扫描 `payloadNode` 内 `hull` 子网格顶点分位数（仅在挂载时调用一次，零每帧开销），
 * 自动过滤鞭状天线与细长炮管。
 */
function sampleHullPercentiles(payloadNode, THREE) {
  if (!payloadNode || !THREE?.Matrix4 || !THREE?.Vector3) return null;
  try {
    payloadNode.updateMatrixWorld?.(true);
    const invRoot = new THREE.Matrix4().copy(payloadNode.matrixWorld).invert();
    const mat = new THREE.Matrix4();
    const v = new THREE.Vector3();
    const xs = [];
    const ys = [];
    const zs = [];
    const hullMeshes = [];
    const fallbackMeshes = [];

    payloadNode.traverse?.((obj) => {
      if (!obj?.isMesh || !obj.geometry?.attributes?.position) return;
      let cur = obj;
      let tagged = '';
      while (cur && cur !== payloadNode) {
        const nm = String(cur.name || '').toLowerCase();
        if (nm === 'turret' || nm === 'barrel' || nm === 'radar' || nm === 'gun') {
          tagged = nm;
          break;
        }
        if (nm === 'hull') tagged = 'hull';
        cur = cur.parent;
      }
      if (tagged === 'hull') hullMeshes.push(obj);
      else if (!tagged) fallbackMeshes.push(obj);
    });

    const targets = hullMeshes.length > 0 ? hullMeshes : fallbackMeshes;
    if (targets.length === 0) return null;

    for (const mesh of targets) {
      mat.multiplyMatrices(invRoot, mesh.matrixWorld);
      const pos = mesh.geometry.attributes.position;
      const count = pos.count;
      const stride = Math.max(1, Math.floor(count / 600));
      for (let i = 0; i < count; i += stride) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mat);
        if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) continue;
        xs.push(Math.abs(v.x));
        ys.push(v.y);
        zs.push(v.z);
      }
    }
    if (ys.length < 16) return null;
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    zs.sort((a, b) => a - b);

    const halfW = clamp(quantileSorted(xs, 0.96), 0.78, 2.25);
    const minY = clamp(quantileSorted(ys, 0.04), 0.0, 0.6);
    const hullTopY = clamp(quantileSorted(ys, 0.84), 1.15, 2.55);
    const maxY = clamp(quantileSorted(ys, 0.97), hullTopY + 0.1, 3.85);
    const frontZ = clamp(quantileSorted(zs, 0.94), 1.35, 3.45);
    const rearZ = clamp(quantileSorted(zs, 0.06), -3.45, -1.35);
    return { halfW, minY, hullTopY, maxY, frontZ, rearZ };
  } catch {
    return null;
  }
}

/** 按载体运载分级（heavy / medium / light）构造默认防悬空吊具参数兜底。 */
export function createDefaultSlingRig(payloadClass = 'medium') {
  const cls = String(payloadClass || 'medium').toLowerCase();
  if (cls === 'heavy') {
    return {
      harnessType: HARNESS_TYPES.CRADLE_H_FRAME,
      halfW: 1.76,
      hullTopY: 1.56,
      chassisAnchorY: 1.46,
      bellyY: 0.28,
      frontZ: 2.35,
      rearZ: -2.40,
      turretClearY: 3.18,
      cradleHalfW: 2.08,
    };
  }
  if (cls === 'light') {
    return {
      harnessType: HARNESS_TYPES.CHASSIS_SHACKLES,
      halfW: 1.08,
      hullTopY: 1.48,
      chassisAnchorY: 0.86,
      bellyY: 0.34,
      frontZ: 1.92,
      rearZ: -1.88,
      turretClearY: 2.30,
      cradleHalfW: 1.36,
    };
  }
  return {
    harnessType: HARNESS_TYPES.CHASSIS_SHACKLES,
    halfW: 1.32,
    hullTopY: 1.88,
    chassisAnchorY: 1.22,
    bellyY: 0.38,
    frontZ: 2.45,
    rearZ: -2.45,
    turretClearY: 2.85,
    cradleHalfW: 1.62,
  };
}

/**
 * 纯规则 + 可选一次性网格分位数求解：返回贴合真实车体的防悬空吊具参数。
 */
export function resolveVehicleSlingRigGeometry({
  unitMeta = null,
  payloadNode = null,
  payloadClass = 'medium',
  slug = '',
  deliveryMode = 'long_sling',
  THREE = null,
} = {}) {
  const rawSlug = String(slug || unitMeta?.slug || unitMeta?.id || '')
    .replace(/^model:/i, '')
    .trim()
    .toUpperCase();
  const isTandem = String(deliveryMode || '').toLowerCase() === 'tandem_heavy_sling';
  const cls = String(payloadClass || 'medium').toLowerCase();

  for (const item of VEHICLE_SLING_RIG_OVERRIDES) {
    if (rawSlug && item.prefixes.some((p) => rawSlug.startsWith(p))) {
      const out = { ...item.rig };
      if (isTandem && out.harnessType !== HARNESS_TYPES.COMPACT_BOT_CRADLE && (cls === 'heavy' || out.halfW >= 1.50)) {
        out.harnessType = HARNESS_TYPES.CRADLE_H_FRAME;
      }
      return out;
    }
  }

  const sampled = sampleHullPercentiles(payloadNode, THREE);
  const turretSlot = Array.isArray(unitMeta?.slots)
    ? unitMeta.slots.find((s) => s && (s.slot === 'turret' || s[0] === 'turret'))
    : null;
  const turretPivotY = turretSlot
    ? Number(Array.isArray(turretSlot.pivot) ? turretSlot.pivot[1] : turretSlot[1]?.[1])
    : NaN;

  let halfW;
  let hullTopY;
  let frontZ;
  let rearZ;
  let turretClearY;

  if (sampled) {
    halfW = sampled.halfW;
    hullTopY = Number.isFinite(turretPivotY) && turretPivotY > 0.8 && turretPivotY < 2.6
      ? clamp(turretPivotY, 1.1, 2.4)
      : sampled.hullTopY;
    frontZ = sampled.frontZ;
    rearZ = sampled.rearZ;
    turretClearY = clamp(Math.max(sampled.maxY + 0.25, hullTopY + 1.15), 2.15, 3.65);
  } else {
    const b = unitMeta?.bounds;
    const sx = Number(b?.size?.[0]);
    const sy = Number(b?.size?.[1]);
    const sz = Number(b?.size?.[2]);
    if (Number.isFinite(sx) && Number.isFinite(sy) && Number.isFinite(sz) && sx > 0.4 && sy > 0.4 && sz > 0.4) {
      halfW = clamp(sx * 0.46, 0.82, 2.10);
      // 若含 turret 槽位则以真实车体甲板高为准；否则按 0.50 削去典型鞭状天线高度
      hullTopY = Number.isFinite(turretPivotY) && turretPivotY > 0.8 && turretPivotY < 2.6
        ? clamp(turretPivotY, 1.1, 2.4)
        : clamp(sy * 0.50, 1.25, 2.25);
      // 剔除前伸炮管：若 min/max 明显前偏且有炮塔，以前后较短端为真车体参考
      const rawMinZ = Number(b?.min?.[2]);
      const rawMaxZ = Number(b?.max?.[2]);
      const symHalfL = (Number.isFinite(rawMinZ) && Number.isFinite(rawMaxZ))
        ? Math.min(Math.abs(rawMinZ), Math.abs(rawMaxZ))
        : (sz * 0.5);
      const hullHalfL = clamp(symHalfL * 0.72, 1.55, 2.95);
      frontZ = hullHalfL;
      rearZ = -hullHalfL;
      turretClearY = clamp(hullTopY + (cls === 'heavy' ? 1.65 : 0.95), 2.20, 3.55);
    } else {
      const def = createDefaultSlingRig(cls);
      if (isTandem && cls === 'heavy') def.harnessType = HARNESS_TYPES.CRADLE_H_FRAME;
      return def;
    }
  }

  const useCradle = (cls === 'heavy') || (isTandem && halfW >= 1.48);
  const chassisAnchorY = useCradle
    ? clamp(hullTopY * 0.94, 1.15, 2.10)
    : clamp(hullTopY * 0.58, 0.72, 1.48);

  return {
    harnessType: useCradle ? HARNESS_TYPES.CRADLE_H_FRAME : HARNESS_TYPES.CHASSIS_SHACKLES,
    halfW,
    hullTopY,
    chassisAnchorY,
    bellyY: useCradle ? 0.28 : 0.36,
    frontZ,
    rearZ,
    turretClearY,
    cradleHalfW: halfW + 0.32,
  };
}

/**
 * 真两级稳态欠阻尼双摆 + 缓慢单点气动偏航微摇动力学步进器（档位 2 均衡沉重标定，零堆分配）：
 * - 一级主摆：回归真实 13m 重锤单摆周期（~6.7s），阻尼比 ζ≈0.62（刹车一次柔和过冲即沉稳收敛，绝不撞墙乱甩），
 *   湍流主频（0.44~0.89 rad/s）严格避开固有共振峰；
 * - 悬停 settle 主动抑摆：模拟 CH-53K 电传 Active Load Stabilization，温和增强回中刚度并配近临界阻尼快速端正；
 * - 二级车体姿态：紧随四腿金字塔法向温和顺势倾角（<= ±5°），杜绝独立剧烈点头；
 * - 单点气动偏航：沉重缓慢风标微偏（±2.5°~3.5°，< 2°/s），双钩/双机自动归零抑制。
 */
export function stepSlingDoublePendulum(
  pendState,
  {
    accelX = 0,
    accelZ = 0,
    velX = 0,
    velZ = 0,
    windX = 0,
    windZ = 0,
    slingLenM = 13.0,
    pendantRatio = 0.24,
    yaw = 0,
    dt = 0.016,
    maxPitchRad = 16 * DEG2RAD,
    maxRollRad = 10 * DEG2RAD,
    damping = 1.15,
    dragGain = 0.0026,
    allowYawSway = true,
    hoverSettle = false,
    turbulenceGain = 1.0,
  } = {},
) {
  const st = pendState || {
    anglePitch: 0,
    angleRoll: 0,
    velPitch: 0,
    velRoll: 0,
    subPitch: 0,
    subRoll: 0,
    subVelPitch: 0,
    subVelRoll: 0,
    yawOffset: 0,
    yawVel: 0,
    phaseSeed: 0.7,
    simTimeSec: 0,
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    apexOffsetX: 0,
    apexOffsetY: 0,
    apexOffsetZ: 0,
    apexValid: false,
    pitchRad: 0,
    rollRad: 0,
    effectiveLenM: 0,
    pendantLenM: 0,
  };
  if (!Number.isFinite(st.subPitch)) st.subPitch = 0;
  if (!Number.isFinite(st.subRoll)) st.subRoll = 0;
  if (!Number.isFinite(st.subVelPitch)) st.subVelPitch = 0;
  if (!Number.isFinite(st.subVelRoll)) st.subVelRoll = 0;
  if (!Number.isFinite(st.yawOffset)) st.yawOffset = 0;
  if (!Number.isFinite(st.yawVel)) st.yawVel = 0;
  if (!Number.isFinite(st.phaseSeed)) st.phaseSeed = 0.7;
  if (!Number.isFinite(st.simTimeSec)) st.simTimeSec = 0;

  const len = Math.max(0, Number(slingLenM) || 0);
  const safeDt = clamp(Number(dt) || 0.016, 0.0005, 0.08);
  const safeYaw = Number.isFinite(yaw) ? yaw : 0;
  const fwdX = Math.sin(safeYaw);
  const fwdZ = Math.cos(safeYaw);
  const leftX = Math.cos(safeYaw);
  const leftZ = -Math.sin(safeYaw);

  if (len <= 0.1) {
    st.anglePitch = 0;
    st.angleRoll = 0;
    st.velPitch = 0;
    st.velRoll = 0;
    st.subPitch = 0;
    st.subRoll = 0;
    st.subVelPitch = 0;
    st.subVelRoll = 0;
    st.yawOffset = 0;
    st.yawVel = 0;
    st.offsetX = 0;
    st.offsetY = 0;
    st.offsetZ = 0;
    st.apexOffsetX = 0;
    st.apexOffsetY = 0;
    st.apexOffsetZ = 0;
    st.apexValid = false;
    st.pitchRad = 0;
    st.rollRad = 0;
    st.effectiveLenM = 0;
    st.pendantLenM = 0;
    return st;
  }

  const ax = Number.isFinite(accelX) ? accelX : 0;
  const az = Number.isFinite(accelZ) ? accelZ : 0;
  const vx = Number.isFinite(velX) ? velX : 0;
  const vz = Number.isFinite(velZ) ? velZ : 0;
  const wx = Number.isFinite(windX) ? windX : 0;
  const wz = Number.isFinite(windZ) ? windZ : 0;

  const accelFwd = clamp(ax * fwdX + az * fwdZ, -18, 18);
  const accelLeft = clamp(ax * leftX + az * leftZ, -18, 18);
  const relAirFwd = clamp((wx - vx) * fwdX + (wz - vz) * fwdZ, -85, 85);
  const relAirLeft = clamp((wx - vx) * leftX + (wz - vz) * leftZ, -85, 85);
  const airSpd = Math.hypot(relAirFwd, relAirLeft);

  const effLen = Math.max(2.0, len);
  const baseOmegaSq = (9.81 / effLen) * 1.15;
  const omegaSq = hoverSettle ? (baseOmegaSq * 4.2) : baseOmegaSq;
  const baseDamp = Math.max(0.2, Number(damping) || 1.15);
  // 悬停 settle 模拟电传 Active Load Stabilization：温和增强回中刚度并配 ζ≈0.85 近临界阻尼平稳回正
  const damp = hoverSettle ? Math.max(baseDamp, 2.0 * Math.sqrt(omegaSq) * 0.85) : baseDamp;
  const seed = st.phaseSeed;
  const turbScale = clamp(Number(turbulenceGain) || 0, 0, 2.0)
    * (hoverSettle ? 0.08 : clamp(0.25 + airSpd / 35.0, 0.25, 1.20));

  // 子步半隐式欧拉积分，确保在任意帧率/倍速下严格稳定
  const subSteps = Math.max(1, Math.min(5, Math.ceil(safeDt / 0.016)));
  const h = safeDt / subSteps;
  for (let s = 0; s < subSteps; s += 1) {
    st.simTimeSec += h;
    const t = st.simTimeSec;

    // 慢呼吸低频湍流（0.44~0.89 rad/s 严格避开 13m 固有频率 ~0.93 rad/s，杜绝共振抽风）
    const turbP = (0.018 * Math.sin(t * 0.52 + seed) + 0.009 * Math.sin(t * 0.89 + seed * 1.73)) * turbScale;
    const turbR = (0.024 * Math.sin(t * 0.44 + seed * 2.31) + 0.012 * Math.sin(t * 0.76 + seed * 0.89)) * turbScale;

    const eqScale = hoverSettle ? 0.15 : 1.0;
    const targetPitchEq = clamp(((accelFwd / 9.81) * 0.36 - relAirFwd * dragGain) * eqScale + turbP, -maxPitchRad, maxPitchRad);
    const targetRollEq = clamp(((-accelLeft / 9.81) * 0.38 + relAirLeft * dragGain) * eqScale + turbR, -maxRollRad, maxRollRad);

    const accP = (targetPitchEq - st.anglePitch) * omegaSq - st.velPitch * damp;
    const accR = (targetRollEq - st.angleRoll) * omegaSq - st.velRoll * damp;
    st.velPitch = clamp(st.velPitch + accP * h, -1.6, 1.6);
    st.velRoll = clamp(st.velRoll + accR * h, -1.6, 1.6);
    st.anglePitch = clamp(st.anglePitch + st.velPitch * h, -maxPitchRad, maxPitchRad);
    st.angleRoll = clamp(st.angleRoll + st.velRoll * h, -maxRollRad, maxRollRad);

    // 二级车体姿态：温和顺势贴合四腿金字塔法向（<= ±5°），杜绝独立高频点头翻滚
    const tgtSubP = clamp(-st.anglePitch * 0.36 - turbP * 0.20, -maxPitchRad * 0.42, maxPitchRad * 0.42);
    const tgtSubR = clamp(st.angleRoll * 0.40 + turbR * 0.22, -maxRollRad * 0.42, maxRollRad * 0.42);
    st.subVelPitch = clamp(st.subVelPitch + ((tgtSubP - st.subPitch) * 3.8 - st.subVelPitch * 2.8) * h, -1.2, 1.2);
    st.subVelRoll = clamp(st.subVelRoll + ((tgtSubR - st.subRoll) * 3.8 - st.subVelRoll * 2.8) * h, -1.2, 1.2);
    st.subPitch = clamp(st.subPitch + st.subVelPitch * h, -maxPitchRad * 0.45, maxPitchRad * 0.45);
    st.subRoll = clamp(st.subRoll + st.subVelRoll * h, -maxRollRad * 0.45, maxRollRad * 0.45);

    // 单点气动偏航微偏（沉重缓慢风标效应 ±2.5°~3.5°，频率 0.42/0.73 rad/s 零共振）
    const tgtYaw = (allowYawSway && !hoverSettle)
      ? clamp(
          relAirLeft * 0.0018
          + (0.045 * Math.sin(t * 0.42 + seed * 1.41) + 0.020 * Math.sin(t * 0.73 + seed * 2.17)) * turbScale,
          -0.095,
          0.095,
        )
      : 0;
    const yDamp = hoverSettle ? 2.8 : 1.7;
    st.yawVel = clamp(st.yawVel + ((tgtYaw - st.yawOffset) * 1.4 - st.yawVel * yDamp) * h, -0.6, 0.6);
    st.yawOffset = clamp(st.yawOffset + st.yawVel * h, -0.105, 0.105);
  }

  // 真两级铰链坐标解：机腹挂钩 ->(pendantLen)-> 汇流环 ->(legLen)-> 车体中心，严守定长零折角
  const pRatio = clamp(Number(pendantRatio) || 0.24, 0.12, 0.85);
  const pLen = pRatio <= 0.45
    ? clamp(len * pRatio, 1.35, Math.min(3.15, len * 0.40))
    : clamp(len * pRatio, 1.5, Math.max(1.5, len - 1.6));
  const lLen = Math.max(0.4, len - pLen);

  const sinP1 = Math.sin(st.anglePitch);
  const cosP1 = Math.cos(st.anglePitch);
  const sinR1 = Math.sin(st.angleRoll);
  const cosR1 = Math.cos(st.angleRoll);

  const apLocalZ = -sinP1 * pLen;
  const apLocalX = sinR1 * pLen;
  const apLocalY = -cosP1 * cosR1 * pLen;
  st.apexOffsetX = fwdX * apLocalZ + leftX * apLocalX;
  st.apexOffsetZ = fwdZ * apLocalZ + leftZ * apLocalX;
  st.apexOffsetY = apLocalY;
  st.apexValid = true;

  // 下段四腿仅叠加极柔和二级滞后微差，保持重装沉稳直挺
  const legPitch = clamp(st.anglePitch - (st.subPitch + st.anglePitch * 0.36) * 0.32, -maxPitchRad * 1.05, maxPitchRad * 1.05);
  const legRoll = clamp(st.angleRoll + (st.subRoll - st.angleRoll * 0.40) * 0.32, -maxRollRad * 1.05, maxRollRad * 1.05);
  const sinP2 = Math.sin(legPitch);
  const cosP2 = Math.cos(legPitch);
  const sinR2 = Math.sin(legRoll);
  const cosR2 = Math.cos(legRoll);

  const legLocalZ = -sinP2 * lLen;
  const legLocalX = sinR2 * lLen;
  const legLocalY = -cosP2 * cosR2 * lLen;

  st.offsetX = st.apexOffsetX + fwdX * legLocalZ + leftX * legLocalX;
  st.offsetZ = st.apexOffsetZ + fwdZ * legLocalZ + leftZ * legLocalX;
  st.offsetY = st.apexOffsetY + legLocalY;
  st.pitchRad = clamp(st.subPitch, -maxPitchRad * 0.45, maxPitchRad * 0.45);
  st.rollRad = clamp(st.subRoll, -maxRollRad * 0.45, maxRollRad * 0.45);
  st.effectiveLenM = len;
  st.pendantLenM = pLen;
  return st;
}

/**
 * 三态解析柔性绳索求解器（零堆分配）：
 * - Phase 1 承重飞行：克制悬链/顺风弧 + 双频气动横向摆波与下洗微颤（满载挺直有力、非硬香蕉弓）；
 * - Phase 2 触地卸力松弛（tension01 1.0 -> 0.12）：四腿与主带显著下垂并沿 buckleDir 向外弯折；
 * - Phase 3 脱钩甩尾（unhooked）：衰减行波鞭甩沿自由索传播并随下洗气流尾飘。
 */
export function computeFlexibleCablePoints(
  ax, ay, az, bx, by, bz,
  {
    segs = 8,
    baseSagM = 0.05,
    tension01 = 1.0,
    unhooked = false,
    unhookAgeSec = 0,
    simClock = 0,
    phaseSeed = 0,
    airX = 0,
    airZ = 0,
    buckleX = 0,
    buckleZ = 0,
    flutterAmp = 0.028,
    swayAmp = 0.0,
    aeroBowScale = 1.0,
    whipGain = 0.52,
    pinWhipEnd = false,
  } = {},
  outPts,
  outCumLen = null,
) {
  const n = clamp(Math.floor(segs) || 6, 1, 24);
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const chordLen = Math.hypot(dx, dy, dz);
  const tens = clamp(Number.isFinite(tension01) ? tension01 : 1.0, 0.05, 1.0);
  const slack = 1.0 - tens;

  // 水平相对迎风弓弯方向（满载受力紧绷，仅在高速/松弛时现克制气动弧，杜绝僵硬大肚子）
  const airSpd = Math.hypot(airX, airZ);
  const airUx = airSpd > 1e-4 ? (airX / airSpd) : 0;
  const airUz = airSpd > 1e-4 ? (airZ / airSpd) : 0;
  const bowScale = clamp(Number(aeroBowScale) || 1.0, 0.1, 1.5);
  const aeroBowM = clamp(airSpd * 0.009, 0, Math.min(0.24, chordLen * 0.065)) * lerp(bowScale, 1.0, slack);

  // 垂直于弦与世界 Y 的横向基向量，供行波甩尾与双频气动摆振使用
  let perpX = -dz;
  let perpZ = dx;
  const perpL = Math.hypot(perpX, perpZ);
  if (perpL > 1e-4) {
    perpX /= perpL;
    perpZ /= perpL;
  } else {
    perpX = Math.cos(phaseSeed);
    perpZ = Math.sin(phaseSeed);
  }

  // 卸力松弛弯折 + 脱钩行波包络
  const slackSagM = slack * Math.min(1.15, chordLen * 0.24);
  const slackBowM = slack * Math.min(0.82, chordLen * 0.20);
  const whipEnv = unhooked
    ? Math.exp(-Math.max(0, unhookAgeSec) * 3.8) * smoothstep(0.0, 0.035, Math.max(0, unhookAgeSec))
    : 0;
  const whipAmp = whipEnv * Math.min(0.95, chordLen * 0.22) * whipGain;
  const airDynGain = clamp(0.45 + airSpd / 32.0, 0.45, 1.45);

  let accum = 0;
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    const arch = Math.sin(t * Math.PI);
    const sag = (baseSagM * (0.45 + 0.55 * (1.0 + slack * 2.5)) + slackSagM) * arch;

    // 承重双频气动摆波：低频涡激柔摆（清晰可读）+ 中高频下洗振颤（两端锁死）
    const lowSway = !unhooked && swayAmp > 0
      ? Math.sin(t * Math.PI * 1.15 - simClock * 3.9 + phaseSeed) * swayAmp * arch * airDynGain * (0.75 + 0.75 * slack)
      : 0;
    const flutter = !unhooked && flutterAmp > 0
      ? Math.sin(t * 7.2 - simClock * 13.5 + phaseSeed) * flutterAmp * arch * (0.65 + 0.85 * slack)
      : 0;

    // 脱钩行波鞭甩（靠近自由端幅度更大，并带轻度横向交叉拍动）
    // 微吊架索端仍连在定位框上，行波在两端归零。普通自由索尾沿用原包络。
    const amplitude = pinWhipEnd ? whipAmp * arch : whipAmp;
    const whipWave = amplitude > 1e-4
      ? Math.sin(t * 9.6 - unhookAgeSec * 22.0 + phaseSeed) * amplitude * Math.pow(t, 0.85)
      : 0;
    const whipCross = amplitude > 1e-4
      ? Math.cos(t * 6.8 - unhookAgeSec * 17.5 + phaseSeed * 1.37) * amplitude * 0.45 * t
      : 0;

    const px = lerp(ax, bx, t)
      + airUx * (aeroBowM * arch)
      + buckleX * (slackBowM * arch)
      + perpX * (lowSway + flutter + whipWave)
      + airUz * whipCross;
    const py = lerp(ay, by, t) - sag;
    const pz = lerp(az, bz, t)
      + airUz * (aeroBowM * arch)
      + buckleZ * (slackBowM * arch)
      + perpZ * (lowSway + flutter + whipWave)
      - airUx * whipCross;

    const o = i * 3;
    outPts[o] = px;
    outPts[o + 1] = py;
    outPts[o + 2] = pz;

    if (outCumLen) {
      if (i > 0) {
        accum += Math.hypot(px - outPts[o - 3], py - outPts[o - 2], pz - outPts[o - 1]);
      }
      outCumLen[i] = accum;
    }
  }
  return n;
}

/**
 * 将求解出的柔性折线以平滑连续共节点的方式写入 Batch 1 相机朝向宽带（零折角缝隙，零堆分配）。
 */
export function writeFlexibleCableCurve(ctx, ax, ay, az, bx, by, bz, opts) {
  const pts = ctx.ptsTmp;
  const dists = ctx.distTmp;
  const segs = computeFlexibleCablePoints(ax, ay, az, bx, by, bz, opts, pts, dists);
  const halfWidth = opts.halfWidth || 0.04;
  const cr = opts.cr ?? 0.28;
  const cg = opts.cg ?? 0.30;
  const cb = opts.cb ?? 0.33;
  const style = opts.style ?? CABLE_STYLE.STEEL_BRAID;

  // 逐节点计算平滑单位世界切线与朝向明暗度，存进 ctx.sideTmp（stride 4: tx, ty, tz, shade），由 GPU 着色器实时生成屏幕空间法向
  const sides = ctx.sideTmp;
  for (let i = 0; i <= segs; i += 1) {
    const iPrev = i > 0 ? (i - 1) * 3 : 0;
    const iNext = i < segs ? (i + 1) * 3 : segs * 3;
    let tx = pts[iNext] - pts[iPrev];
    let ty = pts[iNext + 1] - pts[iPrev + 1];
    let tz = pts[iNext + 2] - pts[iPrev + 2];
    const tl = Math.hypot(tx, ty, tz);
    if (tl > 1e-5) {
      tx /= tl;
      ty /= tl;
      tz /= tl;
    } else if (i > 0) {
      const p4 = (i - 1) * 4;
      tx = sides[p4];
      ty = sides[p4 + 1];
      tz = sides[p4 + 2];
    } else {
      tx = 0;
      ty = -1;
      tz = 0;
    }

    const o4 = i * 4;
    sides[o4] = tx;
    sides[o4 + 1] = ty;
    sides[o4 + 2] = tz;
    sides[o4 + 3] = clamp(0.62 + 0.38 * (ty * 0.35 + 0.65), 0.35, 1.0);
  }

  for (let i = 0; i < segs; i += 1) {
    const o0 = i * 3;
    const o1 = (i + 1) * 3;
    const s0 = i * 4;
    const s1 = (i + 1) * 4;
    ctx.pushCableQuad(
      pts[o0], pts[o0 + 1], pts[o0 + 2],
      sides[s0], sides[s0 + 1], sides[s0 + 2],
      sides[s0 + 3], dists[i],
      pts[o1], pts[o1 + 1], pts[o1 + 2],
      sides[s1], sides[s1 + 1], sides[s1 + 2],
      sides[s1 + 3], dists[i + 1],
      halfWidth, cr, cg, cb, style,
    );
  }
}

function writeOutriggerHFrameAndCradle(ctx, slot, rig, fade, spX, spY, spZ, spHalf, airX, airZ, simClock) {
  const anc = slot._anchorTmp;
  const cx = slot.cargoX;
  const cy = slot.cargoY;
  const cz = slot.cargoZ;
  const cYaw = slot.cargoYaw;
  const cPitch = slot.cargoPitchRad;
  const cRoll = slot.cargoRollRad;
  const tens = slot.tension01 ?? 1.0;

  const hw = rig.halfW;
  const chW = rig.cradleHalfW;
  const fZ = rig.frontZ;
  const rZ = rig.rearZ;
  const topY = rig.hullTopY;
  const belY = rig.bellyY;
  const sidePadW = hw + 0.09;

  // 1. 刚性正交焊合的 H 型承重架（全部对齐车体朝向 cYaw，绝无斜交错位）
  const outriggerLenHalf = Math.max(1.4, (fZ - rZ) * 0.5);
  const midZ = (fZ + rZ) * 0.5;
  const subY = -0.14;
  const fPitch = cPitch * 0.3;
  const fRoll = cRoll * 0.3;
  transformLocalYXZInto(0, 0, midZ, spX, spY, spZ, cYaw, fPitch, fRoll, anc, 0);
  transformLocalYXZInto(-spHalf, 0.04, midZ, spX, spY, spZ, cYaw, fPitch, fRoll, anc, 3);
  transformLocalYXZInto(spHalf, 0.04, midZ, spX, spY, spZ, cYaw, fPitch, fRoll, anc, 6);
  // 主横梁 + 左右醒目工业黄/橙色合金汇流端头（线性值 <= 0.85，严守 1.22 Bloom 限幅）
  ctx.pushHwBox(anc[0], anc[1], anc[2], cYaw, fPitch, fRoll, spHalf, 0.13, 0.16, 0.22, 0.24, 0.21, fade);
  ctx.pushHwBox(anc[3], anc[4], anc[5], cYaw, fPitch, fRoll, 0.22, 0.19, 0.22, 0.78, 0.48, 0.07, fade);
  ctx.pushHwBox(anc[6], anc[7], anc[8], cYaw, fPitch, fRoll, 0.22, 0.19, 0.22, 0.78, 0.48, 0.07, fade);

  // 左右外展纵梁 + 前后横向连杆（正交闭环矩形框架，稳健避开炮塔与遥控武器站）
  transformLocalYXZInto(-chW, subY, midZ, spX, spY, spZ, cYaw, fPitch, fRoll, anc, 0);
  transformLocalYXZInto(chW, subY, midZ, spX, spY, spZ, cYaw, fPitch, fRoll, anc, 3);
  transformLocalYXZInto(0, subY, fZ, spX, spY, spZ, cYaw, fPitch, fRoll, anc, 6);
  transformLocalYXZInto(0, subY, rZ, spX, spY, spZ, cYaw, fPitch, fRoll, anc, 9);
  ctx.pushHwBox(anc[0], anc[1], anc[2], cYaw, fPitch, fRoll, 0.10, 0.11, outriggerLenHalf, 0.20, 0.22, 0.20, fade);
  ctx.pushHwBox(anc[3], anc[4], anc[5], cYaw, fPitch, fRoll, 0.10, 0.11, outriggerLenHalf, 0.20, 0.22, 0.20, fade);
  ctx.pushHwBox(anc[6], anc[7], anc[8], cYaw, fPitch, fRoll, chW, 0.08, 0.09, 0.23, 0.24, 0.21, fade);
  ctx.pushHwBox(anc[9], anc[10], anc[11], cYaw, fPitch, fRoll, chW, 0.08, 0.09, 0.23, 0.24, 0.21, fade);

  // 2. 四角垂落尼龙宽带 -> 翼子板防磨护垫 -> 贴履带侧裙包绕 -> 2 条车底宽幅兜底托带
  const corners = [
    [-1, fZ, 1.1],
    [1, fZ, 2.7],
    [-1, rZ, 4.3],
    [1, rZ, 5.9],
  ];
  const leftX = Math.cos(cYaw);
  const leftZ = -Math.sin(cYaw);
  const pt = ctx.pt12Tmp;
  for (let i = 0; i < 4; i += 1) {
    const [side, zLocal, seed] = corners[i];
    // H 架角点 -> 车体肩部防磨垫 -> 车体下腹边缘
    transformLocalYXZInto(side * chW, subY - 0.08, zLocal, spX, spY, spZ, cYaw, fPitch, fRoll, pt, 0);
    transformLocalYXZInto(side * sidePadW, topY, zLocal, cx, cy, cz, cYaw, cPitch, cRoll, pt, 3);
    transformLocalYXZInto(side * (hw + 0.05), belY, zLocal, cx, cy, cz, cYaw, cPitch, cRoll, pt, 6);

    // H 架角部微型卸扣 + 翼子板防磨护垫
    ctx.pushHwBox(pt[0], pt[1], pt[2], cYaw, 0, 0, 0.12, 0.10, 0.12, 0.72, 0.45, 0.08, fade);
    ctx.pushHwBox(pt[3], pt[4], pt[5], cYaw, cPitch, cRoll, 0.08, 0.13, 0.16, 0.12, 0.13, 0.13, fade);

    // 上段承重扁平尼龙带（暗军橄榄工业色，支持触地卸力向外弯折松弛）
    writeFlexibleCableCurve(ctx, pt[0], pt[1], pt[2], pt[3], pt[4], pt[5], {
      segs: 6,
      halfWidth: 0.056,
      cr: 0.16, cg: 0.155, cb: 0.12,
      style: CABLE_STYLE.NYLON_WEAVE,
      baseSagM: 0.02,
      tension01: tens,
      unhooked: false,
      simClock,
      phaseSeed: seed,
      airX, airZ,
      buckleX: leftX * side,
      buckleZ: leftZ * side,
      flutterAmp: 0.018,
      swayAmp: 0.025,
      aeroBowScale: 0.40,
    });
    // 贴裙板竖直包覆托带
    writeFlexibleCableCurve(ctx, pt[3], pt[4], pt[5], pt[6], pt[7], pt[8], {
      segs: 3,
      halfWidth: 0.080,
      cr: 0.145, cg: 0.14, cb: 0.11,
      style: CABLE_STYLE.NYLON_WEAVE,
      baseSagM: 0.01,
      tension01: Math.max(0.55, tens),
      unhooked: false,
      simClock,
      phaseSeed: seed + 0.5,
      airX: 0, airZ: 0,
      flutterAmp: 0.004,
      aeroBowScale: 0.25,
    });
  }

  // 2 条横向车底宽幅兜底承重带（前/后腹板下合拢）
  for (const zLocal of [fZ, rZ]) {
    transformLocalYXZInto(-(hw + 0.05), belY, zLocal, cx, cy, cz, cYaw, cPitch, cRoll, pt, 0);
    transformLocalYXZInto(hw + 0.05, belY, zLocal, cx, cy, cz, cYaw, cPitch, cRoll, pt, 3);
    writeFlexibleCableCurve(ctx, pt[0], pt[1], pt[2], pt[3], pt[4], pt[5], {
      segs: 4,
      halfWidth: 0.122,
      cr: 0.14, cg: 0.135, cb: 0.105,
      style: CABLE_STYLE.NYLON_WEAVE,
      baseSagM: 0.015,
      tension01: Math.max(0.65, tens),
      unhooked: false,
      simClock,
      phaseSeed: zLocal,
      airX: 0, airZ: 0,
      flutterAmp: 0,
      aeroBowScale: 0.2,
    });
  }
}

/** 竖向修长工业安全黄主吊钩 + 暗钢防脱锁舌 + 底部深钢汇流环总成（6 盒零新增 DC，替代扁黄方砖）。 */
function writeVerticalHookAndApexAssembly(ctx, spX, spY, spZ, yaw, rx, rz, fade) {
  const pt = ctx.pt12Tmp;
  // 1. 上连接颈（暗钢）
  transformLocalYXZInto(0, 0.42, 0, spX, spY, spZ, yaw, rx, rz, pt, 0);
  ctx.pushHwBox(pt[0], pt[1], pt[2], yaw, rx, rz, 0.10, 0.12, 0.10, 0.14, 0.15, 0.17, fade);
  // 2. 竖向安全黄主钩身（高 > 宽，匹配实拍醒目金黄大型主吊钩；严守 <= 1.22 Bloom 上限）
  transformLocalYXZInto(0, 0.14, 0, spX, spY, spZ, yaw, rx, rz, pt, 0);
  ctx.pushHwBox(pt[0], pt[1], pt[2], yaw, rx, rz, 0.15, 0.25, 0.14, 0.92, 0.62, 0.08, fade);
  // 3. 安全黄钩底承重鞍座
  transformLocalYXZInto(0, -0.10, 0, spX, spY, spZ, yaw, rx, rz, pt, 0);
  ctx.pushHwBox(pt[0], pt[1], pt[2], yaw, rx, rz, 0.17, 0.085, 0.15, 0.86, 0.56, 0.07, fade);
  // 4. 侧面暗钢防脱锁舌（增加金属工业细节辨识度）
  transformLocalYXZInto(0.11, 0.03, 0, spX, spY, spZ, yaw, rx, rz, pt, 0);
  ctx.pushHwBox(pt[0], pt[1], pt[2], yaw, rx, rz, 0.05, 0.16, 0.095, 0.10, 0.11, 0.13, fade);
  // 5-6. 底部深钢梨形汇流环体 + 下横销（4 条细长腿精准汇入底端同一点）
  transformLocalYXZInto(0, -0.24, 0, spX, spY, spZ, yaw, rx, rz, pt, 0);
  ctx.pushHwBox(pt[0], pt[1], pt[2], yaw, rx, rz, 0.12, 0.095, 0.095, 0.14, 0.15, 0.17, fade);
  transformLocalYXZInto(0, -0.35, 0, spX, spY, spZ, yaw, rx, rz, pt, 0);
  ctx.pushHwBox(pt[0], pt[1], pt[2], yaw, rx, rz, 0.16, 0.06, 0.105, 0.16, 0.17, 0.19, fade);
}

function writeChassisShackleLegs(ctx, slot, rig, fade, apexPts, airX, airZ, simClock) {
  const anc = slot._anchorTmp;
  const hw = rig.halfW * 0.92;
  const fZ = rig.frontZ;
  const rZ = rig.rearZ;
  const aY = rig.chassisAnchorY;
  const cx = slot.cargoX;
  const cy = slot.cargoY;
  const cz = slot.cargoZ;
  const cYaw = slot.cargoYaw;
  const cPitch = slot.cargoPitchRad;
  const cRoll = slot.cargoRollRad;
  const tens = slot.tension01 ?? 1.0;

  transformLocalYXZInto(-hw, aY, fZ, cx, cy, cz, cYaw, cPitch, cRoll, anc, 0);
  transformLocalYXZInto(hw, aY, fZ, cx, cy, cz, cYaw, cPitch, cRoll, anc, 3);
  transformLocalYXZInto(-hw, aY, rZ, cx, cy, cz, cYaw, cPitch, cRoll, anc, 6);
  transformLocalYXZInto(hw, aY, rZ, cx, cy, cz, cYaw, cPitch, cRoll, anc, 9);

  const leftX = Math.cos(cYaw);
  const leftZ = -Math.sin(cYaw);
  const fwdX = Math.sin(cYaw);
  const fwdZ = Math.cos(cYaw);

  for (let k = 0; k < 4; k += 1) {
    const j = k * 3;
    const ax = apexPts[k * 3];
    const ay = apexPts[k * 3 + 1];
    const az = apexPts[k * 3 + 2];
    const side = (k === 0 || k === 2) ? -1 : 1;
    const fore = (k === 0 || k === 1) ? 1 : -1;

    // 真实底盘四角深钢卸扣（零悬空、肉眼可见扣合点）
    ctx.pushHwBox(anc[j], anc[j + 1] + 0.04, anc[j + 2], cYaw, cPitch, cRoll, 0.09, 0.10, 0.09, 0.15, 0.16, 0.18, fade);
    // 纤细深枪灰承重分索腿（8 段柔性，满载绷直如钢+克制微振，触地松弛显著向外弯折）
    writeFlexibleCableCurve(ctx, ax, ay, az, anc[j], anc[j + 1] + 0.06, anc[j + 2], {
      segs: 8,
      halfWidth: 0.024,
      cr: 0.125, cg: 0.132, cb: 0.138,
      style: CABLE_STYLE.NYLON_WEAVE,
      baseSagM: 0.010,
      tension01: tens,
      unhooked: false,
      simClock,
      phaseSeed: k * 1.67 + 0.4,
      airX, airZ,
      buckleX: leftX * side * 0.78 + fwdX * fore * 0.45,
      buckleZ: leftZ * side * 0.78 + fwdZ * fore * 0.45,
      flutterAmp: 0.007,
      swayAmp: 0.012,
      aeroBowScale: 0.28,
    });
  }
}

/**
 * 全机型分级吊具与三态柔性绳索合批写入主入口（Batch 1 + Batch 2，零新增 DrawCall，零每帧堆分配）。
 */
/** 绘制双机协同超重联合吊运（CH-53K / CH-47 / V-22 双机 + 外展 H 型架 + 车底兜底带），热路径零分配。 */
function emitTandemHeavySlingRig(ctx, slot, rig, fade, effLen, scaleLen, airX, airZ, tens, unhookAge, simClock) {
  const prof = slot.profile;
  const lx = slot.leftHookX || slot.hookX;
  const ly = slot.leftHookY || slot.hookY;
  const lz = slot.leftHookZ || slot.hookZ;
  const rx = slot.rightHookX || slot.hookX;
  const ry = slot.rightHookY || slot.hookY;
  const rz = slot.rightHookZ || slot.hookZ;
  const lYaw = slot.leftAircraftYaw || slot.aircraftYaw;
  const rYaw = slot.rightAircraftYaw || slot.aircraftYaw;

  ctx.pushHwBox(lx, ly, lz, lYaw, 0, 0, 0.24, 0.16, 0.24, 0.16, 0.18, 0.20, fade);
  ctx.pushHwBox(rx, ry, rz, rYaw, 0, 0, 0.24, 0.16, 0.24, 0.16, 0.18, 0.20, fade);

  const midHookX = (lx + rx) * 0.5;
  const midHookY = (ly + ry) * 0.5;
  const midHookZ = (lz + rz) * 0.5;
  const cYaw = slot.cargoYaw;
  const midZ = (rig.frontZ + rig.rearZ) * 0.5;
  const spHalf = clamp(rig.cradleHalfW + 0.18, 2.05, 2.85);
  const leftX = Math.cos(cYaw);
  const leftZ = -Math.sin(cYaw);
  // 确保左右主机钢缆按最近端接入对应黄橙端头，避免左右编队交叉
  const endNegX = -leftX * spHalf;
  const endNegZ = -leftZ * spHalf;
  const dLNeg = (lx - (midHookX + endNegX)) ** 2 + (lz - (midHookZ + endNegZ)) ** 2;
  const dLPos = (lx - (midHookX - endNegX)) ** 2 + (lz - (midHookZ - endNegZ)) ** 2;
  const lSign = dLNeg <= dLPos ? -1 : 1;
  const rSign = -lSign;
  const pt = ctx.pt12Tmp;

  if (!slot.unhooked) {
    // H 架高度锁在炮塔/机枪净空上方 + 合适垂距，落地卸力时随张力下降微沉 0.42m 增强松弛可读性
    const slackDrop = (1.0 - tens) * 0.42;
    const desiredSpY = slot.cargoY + rig.turretClearY + 1.25 - slackDrop;
    const spY = clamp(desiredSpY, slot.cargoY + rig.turretClearY + 0.45, midHookY - 1.35);
    const spX = lerp(slot.cargoX, midHookX, 0.16);
    const spZ = lerp(slot.cargoZ, midHookZ, 0.16);
    const fPitch = slot.cargoPitchRad * 0.3;
    const fRoll = slot.cargoRollRad * 0.3;
    transformLocalYXZInto(lSign * spHalf, 0.16, midZ, spX, spY, spZ, cYaw, fPitch, fRoll, pt, 0);
    transformLocalYXZInto(rSign * spHalf, 0.16, midZ, spX, spY, spZ, cYaw, fPitch, fRoll, pt, 3);

    // 左右主承重绞股钢缆（10 段柔性 + 暗枪钢色阶 + 克制气流微摆）
    writeFlexibleCableCurve(ctx, lx, ly, lz, pt[0], pt[1], pt[2], {
      segs: 10,
      halfWidth: 0.046,
      cr: 0.145, cg: 0.155, cb: 0.168,
      style: CABLE_STYLE.STEEL_BRAID,
      baseSagM: 0.045,
      tension01: tens,
      unhooked: false,
      simClock,
      phaseSeed: 0.7,
      airX, airZ,
      buckleX: leftX * lSign, buckleZ: leftZ * lSign,
      flutterAmp: 0.010,
      swayAmp: 0.016,
      aeroBowScale: 0.35,
    });
    writeFlexibleCableCurve(ctx, rx, ry, rz, pt[3], pt[4], pt[5], {
      segs: 10,
      halfWidth: 0.046,
      cr: 0.145, cg: 0.155, cb: 0.168,
      style: CABLE_STYLE.STEEL_BRAID,
      baseSagM: 0.045,
      tension01: tens,
      unhooked: false,
      simClock,
      phaseSeed: 2.3,
      airX, airZ,
      buckleX: leftX * rSign, buckleZ: leftZ * rSign,
      flutterAmp: 0.010,
      swayAmp: 0.016,
      aeroBowScale: 0.35,
    });

    writeOutriggerHFrameAndCradle(ctx, slot, rig, fade, spX, spY, spZ, spHalf, airX, airZ, simClock);
    return;
  }

  // 脱钩收索 + 行波鞭甩：保留完整正交 H 架连体上收，4 条松垂托带自四角同步向内收拢甩尾（零跳变）
  const tailDirX = -Math.sin(slot.aircraftYaw);
  const tailDirZ = -Math.cos(slot.aircraftYaw);
  const mainLen = Math.max(0.25, effLen - (prof.bridleLenM || 3.4) * scaleLen * 0.65);
  const spX = midHookX + tailDirX * (1.65 * scaleLen);
  const spY = midHookY - mainLen;
  const spZ = midHookZ + tailDirZ * (1.65 * scaleLen);
  const curScale = Math.max(0.50, scaleLen);
  const curHalf = spHalf * curScale;
  const curChW = rig.cradleHalfW * curScale;
  const curFz = rig.frontZ * curScale;
  const curRz = rig.rearZ * curScale;
  const curOutHalf = Math.max(0.75, (curFz - curRz) * 0.5);
  const curMidZ = (curFz + curRz) * 0.5;
  const uYaw = slot.aircraftYaw;

  transformLocalYXZInto(lSign * curHalf, 0.14, curMidZ, spX, spY, spZ, uYaw, 0.06, 0, pt, 0);
  transformLocalYXZInto(rSign * curHalf, 0.14, curMidZ, spX, spY, spZ, uYaw, 0.06, 0, pt, 3);
  writeFlexibleCableCurve(ctx, lx, ly, lz, pt[0], pt[1], pt[2], {
    segs: 10, halfWidth: 0.044, cr: 0.145, cg: 0.155, cb: 0.168,
    style: CABLE_STYLE.STEEL_BRAID, baseSagM: 0.18, tension01: 0.35,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 0.9, airX, airZ, whipGain: 0.65,
  });
  writeFlexibleCableCurve(ctx, rx, ry, rz, pt[3], pt[4], pt[5], {
    segs: 10, halfWidth: 0.044, cr: 0.145, cg: 0.155, cb: 0.168,
    style: CABLE_STYLE.STEEL_BRAID, baseSagM: 0.18, tension01: 0.35,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 2.8, airX, airZ, whipGain: 0.65,
  });

  const anc = slot._anchorTmp;
  transformLocalYXZInto(0, 0, curMidZ, spX, spY, spZ, uYaw, 0.06, 0, anc, 0);
  ctx.pushHwBox(anc[0], anc[1], anc[2], uYaw, 0.06, 0, curHalf, 0.12, 0.15, 0.22, 0.24, 0.21, fade);
  ctx.pushHwBox(pt[0], pt[1] - 0.10, pt[2], uYaw, 0.06, 0, 0.20, 0.18, 0.20, 0.78, 0.48, 0.07, fade);
  ctx.pushHwBox(pt[3], pt[4] - 0.10, pt[5], uYaw, 0.06, 0, 0.20, 0.18, 0.20, 0.78, 0.48, 0.07, fade);

  transformLocalYXZInto(-curChW, -0.14, curMidZ, spX, spY, spZ, uYaw, 0.06, 0, anc, 0);
  transformLocalYXZInto(curChW, -0.14, curMidZ, spX, spY, spZ, uYaw, 0.06, 0, anc, 3);
  transformLocalYXZInto(0, -0.14, curFz, spX, spY, spZ, uYaw, 0.06, 0, anc, 6);
  transformLocalYXZInto(0, -0.14, curRz, spX, spY, spZ, uYaw, 0.06, 0, anc, 9);
  ctx.pushHwBox(anc[0], anc[1], anc[2], uYaw, 0.06, 0, 0.09, 0.10, curOutHalf, 0.20, 0.22, 0.20, fade);
  ctx.pushHwBox(anc[3], anc[4], anc[5], uYaw, 0.06, 0, 0.09, 0.10, curOutHalf, 0.20, 0.22, 0.20, fade);
  ctx.pushHwBox(anc[6], anc[7], anc[8], uYaw, 0.06, 0, curChW, 0.07, 0.08, 0.23, 0.24, 0.21, fade);
  ctx.pushHwBox(anc[9], anc[10], anc[11], uYaw, 0.06, 0, curChW, 0.07, 0.08, 0.23, 0.24, 0.21, fade);

  const strapDrop = 2.85 * scaleLen;
  if (strapDrop > 0.25) {
    const shrink = lerp(0.88, 0.24, smoothstep(0.0, 0.65, slot.retractProgress));
    const cPts = [[-curChW, curFz], [curChW, curFz], [-curChW, curRz], [curChW, curRz]];
    for (let k = 0; k < 4; k += 1) {
      transformLocalYXZInto(cPts[k][0], -0.22, cPts[k][1], spX, spY, spZ, uYaw, 0.06, 0, pt, 0);
      const endX = lerp(pt[0], spX, 1 - shrink) + tailDirX * (1.45 * scaleLen);
      const endZ = lerp(pt[2], spZ, 1 - shrink) + tailDirZ * (1.45 * scaleLen);
      writeFlexibleCableCurve(ctx, pt[0], pt[1], pt[2], endX, pt[1] - strapDrop, endZ, {
        segs: 6, halfWidth: 0.050, cr: 0.155, cg: 0.150, cb: 0.120,
        style: CABLE_STYLE.NYLON_WEAVE, baseSagM: 0.14, tension01: 0.22,
        unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: k * 1.9 + 1.1, airX, airZ, whipGain: 1.05,
      });
    }
  }
}

const SLING_EXT_HELPERS = Object.freeze({
  CABLE_STYLE,
  HARNESS_TYPES,
  clamp,
  lerp,
  smoothstep,
  transformLocalYXZInto,
  writeFlexibleCableCurve,
  writeVerticalHookAndApexAssembly,
  writeChassisShackleLegs,
});

/** 绘制单挂点模式（CH-53K/E 写实 25:75 短粗深黑主吊带+高位安全黄大钩+修长金字塔四腿、V-22 短索、重型 H 架分层）。 */
function emitSingleHookSlingRig(ctx, slot, rig, fade, effLen, scaleLen, airX, airZ, tens, unhookAge, simClock) {
  const prof = slot.profile;
  const hx = slot.hookX;
  const hy = slot.hookY;
  const hz = slot.hookZ;
  const isCradle = rig.harnessType === HARNESS_TYPES.CRADLE_H_FRAME;

  // 机腹紧凑暗钢挂钩井口基座
  ctx.pushHwBox(hx, hy, hz, slot.aircraftYaw, 0, 0, 0.22, 0.14, 0.22, 0.10, 0.11, 0.12, fade);

  if (!slot.unhooked) {
    const netSpan = Math.max(2.6, hy - (slot.cargoY + rig.chassisAnchorY));
    const pend = slot.pendulum;
    let spX;
    let spY;
    let spZ;

    if (isCradle) {
      // 重型履带外展 H 架：贴合炮塔净空上方（不飘上高空），上方用暗枪钢主缆拉至机腹
      const slackDrop = (1.0 - tens) * 0.42;
      const desiredSpY = slot.cargoY + rig.turretClearY + 1.25 - slackDrop;
      spY = clamp(desiredSpY, slot.cargoY + rig.turretClearY + 0.48, hy - 1.35);
      const tC = clamp((spY - slot.cargoY) / Math.max(0.5, hy - slot.cargoY), 0.12, 0.88);
      spX = lerp(slot.cargoX, hx, tC);
      spZ = lerp(slot.cargoZ, hz, tC);
      slot._lastPendantLenM = Math.max(1.2, hy - spY);
      slot._lastLegLenM = Math.max(1.4, spY - (slot.cargoY + rig.chassisAnchorY));

      writeFlexibleCableCurve(ctx, hx, hy, hz, spX, spY + 0.24, spZ, {
        segs: 10, halfWidth: 0.048, cr: 0.145, cg: 0.155, cb: 0.168,
        style: CABLE_STYLE.STEEL_BRAID, baseSagM: 0.05, tension01: tens,
        unhooked: false, simClock, phaseSeed: 1.3, airX, airZ, flutterAmp: 0.024, swayAmp: 0.048, aeroBowScale: 0.45,
      });
      // H 架顶部紧凑安全黄主钩块（2 盒，确保单机重型 H 架总计 <= 18 盒不超 648 顶点预算）
      ctx.pushHwBox(spX, spY + 0.04, spZ, slot.cargoYaw, slot.cargoPitchRad * 0.35, slot.cargoRollRad * 0.35, 0.14, 0.18, 0.13, 0.76, 0.49, 0.06, fade);
      ctx.pushHwBox(spX, spY - 0.14, spZ, slot.cargoYaw, slot.cargoPitchRad * 0.35, slot.cargoRollRad * 0.35, 0.16, 0.07, 0.14, 0.13, 0.14, 0.16, fade);
      writeOutriggerHFrameAndCradle(
        ctx, slot, rig, fade, spX, spY - 0.24, spZ,
        rig.cradleHalfW + 0.18, airX, airZ, simClock,
      );
      return;
    }

    // 轮式/轻中载具：还原真实 CH-53K 吊运（图 2 / IMG-08）25:75 黄金比例：
    // 短粗深炭黑单点延伸主带（2.4~3.1m）-> 高位竖向安全黄大型吊钩+暗钢汇流环 -> 超长纤细金字塔 4 腿（6.5~9.0m）
    const pLenNom = clamp(netSpan * 0.24, 1.35, Math.min(3.15, netSpan * 0.40));
    const minApexY = slot.cargoY + rig.turretClearY + 1.45;
    const maxApexY = hy - 1.25;
    if (pend && pend.apexValid && Number.isFinite(pend.apexOffsetY)) {
      // 真两级双摆第一级铰链输出（防折角，仅在超低距地安全边界内柔和钳位）
      const rawSpY = hy + pend.apexOffsetY;
      spY = maxApexY >= minApexY ? clamp(rawSpY, minApexY, maxApexY) : Math.min(maxApexY, rawSpY);
      const scaleA = Math.abs(pend.apexOffsetY) > 0.2 ? clamp((hy - spY) / Math.max(0.2, -pend.apexOffsetY), 0.5, 1.35) : 1.0;
      spX = hx + pend.apexOffsetX * scaleA;
      spZ = hz + pend.apexOffsetZ * scaleA;
    } else {
      spY = maxApexY >= minApexY ? clamp(hy - pLenNom, minApexY, maxApexY) : (hy - pLenNom);
      // 修正：按真实高度占比线性共线插值（不再截断在 0.42），彻底杜绝折尺角
      const tApex = clamp((spY - slot.cargoY) / Math.max(0.5, hy - slot.cargoY), 0.15, 0.90);
      spX = lerp(slot.cargoX, hx, tApex);
      spZ = lerp(slot.cargoZ, hz, tApex);
    }
    slot._lastPendantLenM = Math.max(1.2, Math.hypot(hx - spX, hy - spY, hz - spZ));
    slot._lastLegLenM = Math.max(2.0, Math.hypot(spX - slot.cargoX, (spY - 0.34) - (slot.cargoY + rig.chassisAnchorY), spZ - slot.cargoZ));

    const hookPitch = (pend && Number.isFinite(pend.anglePitch)) ? pend.anglePitch * 0.55 : -slot.cargoPitchRad * 0.5;
    const hookRoll = (pend && Number.isFinite(pend.angleRoll)) ? pend.angleRoll * 0.55 : slot.cargoRollRad * 0.5;

    // 1. 机腹短粗深炭黑重型主吊带（Pendant，2.5× 粗细对比，满载紧绷挺直）
    const midX = lerp(hx, spX, 0.52);
    const midY = lerp(hy, spY + 0.38, 0.52);
    const midZ = lerp(hz, spZ, 0.52);
    ctx.pushHwBox(midX, midY, midZ, slot.aircraftYaw, hookPitch, hookRoll, 0.085, 0.11, 0.085, 0.13, 0.14, 0.15, fade);
    writeFlexibleCableCurve(ctx, hx, hy, hz, spX, spY + 0.42, spZ, {
      segs: 6,
      halfWidth: prof.mode === 'long_sling' ? 0.068 : 0.058,
      cr: 0.072, cg: 0.076, cb: 0.082,
      style: CABLE_STYLE.HEAVY_PENDANT,
      baseSagM: 0.010,
      tension01: tens,
      unhooked: false,
      simClock,
      phaseSeed: 1.3,
      airX, airZ,
      flutterAmp: 0.005,
      swayAmp: 0.006,
      aeroBowScale: 0.22,
    });
    // 2. 吊带底端接驳钢缆短链环 + 竖向安全黄大型吊钩 + 暗钢汇流环
    writeFlexibleCableCurve(ctx, spX, spY + 0.46, spZ, spX, spY + 0.24, spZ, {
      segs: 2,
      halfWidth: 0.040,
      cr: 0.145, cg: 0.155, cb: 0.168,
      style: CABLE_STYLE.STEEL_BRAID,
      baseSagM: 0.0,
      tension01: 1.0,
      unhooked: false,
      simClock,
      phaseSeed: 0,
      flutterAmp: 0,
    });
    writeVerticalHookAndApexAssembly(ctx, spX, spY, spZ, slot.cargoYaw, hookPitch, hookRoll, fade);

    // 3. 四条修长纤细暗枪钢吊索腿从汇流环底端同一点呈金字塔状直达底盘四角卸扣
    const ap = ctx.pt12Tmp;
    const ringPt = slot._anchorTmp;
    transformLocalYXZInto(0, -0.34, 0, spX, spY, spZ, slot.cargoYaw, hookPitch, hookRoll, ringPt, 0);
    for (let k = 0; k < 4; k += 1) {
      ap[k * 3] = ringPt[0];
      ap[k * 3 + 1] = ringPt[1];
      ap[k * 3 + 2] = ringPt[2];
    }
    writeChassisShackleLegs(ctx, slot, rig, fade, ap, airX, airZ, simClock);
    return;
  }

  // 脱钩零跳变连续收索：严格承接脱钩瞬间的实际主带长与四腿长，避免吊钩 1 帧向下瞬移！
  const tailDirX = -Math.sin(slot.aircraftYaw);
  const tailDirZ = -Math.cos(slot.aircraftYaw);
  const basePendLen = Number.isFinite(slot.unhookPendantLenM) && slot.unhookPendantLenM > 0.3
    ? slot.unhookPendantLenM
    : (Number.isFinite(slot._lastPendantLenM) && slot._lastPendantLenM > 0.3
      ? slot._lastPendantLenM
      : clamp(effLen * 0.25, 1.35, 3.1));
  const baseLegLen = Number.isFinite(slot.unhookLegLenM) && slot.unhookLegLenM > 0.4
    ? slot.unhookLegLenM
    : (Number.isFinite(slot._lastLegLenM) && slot._lastLegLenM > 0.4
      ? slot._lastLegLenM
      : Math.max(2.2, effLen - basePendLen));

  const mainLen = Math.max(0.22, basePendLen * scaleLen);
  const trailGain = smoothstep(0.0, 0.35, unhookAge);
  const spX = hx + tailDirX * (0.75 * trailGain * scaleLen);
  const spY = hy - mainLen;
  const spZ = hz + tailDirZ * (0.75 * trailGain * scaleLen);

  writeFlexibleCableCurve(ctx, hx, hy, hz, spX, spY + 0.26, spZ, {
    segs: 6, halfWidth: 0.062, cr: 0.072, cg: 0.076, cb: 0.082,
    style: CABLE_STYLE.HEAVY_PENDANT, baseSagM: 0.08, tension01: 0.35,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 1.5, airX, airZ, whipGain: 0.55,
  });
  writeFlexibleCableCurve(ctx, spX, spY + 0.30, spZ, spX, spY + 0.12, spZ, {
    segs: 2, halfWidth: 0.036, cr: 0.145, cg: 0.155, cb: 0.168,
    style: CABLE_STYLE.STEEL_BRAID, baseSagM: 0, tension01: 0.5,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 0.2, airX, airZ, whipGain: 0.2,
  });
  writeVerticalHookAndApexAssembly(ctx, spX, spY, spZ, slot.aircraftYaw, 0.12 * trailGain, 0, fade);

  const tailDrop = baseLegLen * scaleLen;
  if (tailDrop > 0.20) {
    const spread = lerp(1.15, 0.10, smoothstep(0.0, 0.72, slot.retractProgress)) * scaleLen;
    const leftX = Math.cos(slot.aircraftYaw);
    const leftZ = -Math.sin(slot.aircraftYaw);
    for (let k = 0; k < 4; k += 1) {
      const sX = (k % 2 === 0 ? -1 : 1) * spread;
      const sF = (k < 2 ? 0.65 : -0.65) * spread;
      const endX = spX + leftX * sX + tailDirX * (1.85 * trailGain * scaleLen - sF);
      const endZ = spZ + leftZ * sX + tailDirZ * (1.85 * trailGain * scaleLen - sF);
      writeFlexibleCableCurve(ctx, spX, spY - 0.32, spZ, endX, spY - 0.32 - tailDrop, endZ, {
        segs: 8, halfWidth: 0.024, cr: 0.125, cg: 0.132, cb: 0.138,
        style: CABLE_STYLE.NYLON_WEAVE, baseSagM: 0.12, tension01: 0.18,
        unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: k * 1.7 + 0.6, airX, airZ, whipGain: 1.15,
      });
    }
  }
}

/**
 * 统一发射单条吊运槽位全套分级防悬空吊具与三态柔性索几何（供渲染器与无头单测共调）。
 * 约束：热路径严格零堆分配，全部写入传入 ctx 预分配 TypedArray。
 */
export function emitSlingRigVisuals(ctx, slot, simClock = 0) {
  const prof = slot.profile;
  const len = slot.currentCableLenM;
  if (len <= 0.12) return;

  const fade = slot.retracting ? (1.0 - smoothstep(0.75, 1.0, slot.retractProgress)) : 1.0;
  if (fade <= 0.02) return;

  const scaleLen = slot.retracting ? (1.0 - smoothstep(0.0, 1.0, slot.retractProgress)) : 1.0;
  const effLen = len * scaleLen;
  if (effLen <= 0.12) return;

  const rig = slot.rig || createDefaultSlingRig(slot.payloadClass);
  const airX = (slot.windX || 0) - (slot.velX || 0);
  const airZ = (slot.windZ || 0) - (slot.velZ || 0);
  const tens = slot.tension01 ?? 1.0;
  const unhookAge = slot.unhookAgeSec || 0;

  if (rig.harnessType === HARNESS_TYPES.COMPACT_BOT_CRADLE) {
    emitCompactBotSlingRigExt(ctx, slot, rig, fade, effLen, scaleLen, airX, airZ, tens, unhookAge, simClock, SLING_EXT_HELPERS);
    return;
  }
  if (prof.mode === 'tandem_heavy_sling') {
    emitTandemHeavySlingRig(ctx, slot, rig, fade, effLen, scaleLen, airX, airZ, tens, unhookAge, simClock);
    return;
  }
  if (prof.mode === 'dual_hook_sling' && !slot.dualCargo) {
    emitDualHookSlingRigExt(ctx, slot, rig, fade, effLen, scaleLen, airX, airZ, tens, unhookAge, simClock, SLING_EXT_HELPERS);
    return;
  }
  if (prof.mode === 'tiltrotor_hover') {
    emitTiltrotorShortSlingRigExt(ctx, slot, rig, fade, effLen, scaleLen, airX, airZ, tens, unhookAge, simClock, SLING_EXT_HELPERS);
    return;
  }
  emitSingleHookSlingRig(ctx, slot, rig, fade, effLen, scaleLen, airX, airZ, tens, unhookAge, simClock);
}
