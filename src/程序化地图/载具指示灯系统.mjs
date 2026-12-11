/**
 * Scavenger 全库 129 车统一航灯、车灯与战术指示灯系统（SCAV-129 · 方向 A 拟真微缩灯珠光学版）：
 *
 * 零外部依赖纯 ESM 模块，按「航空器实机坐标档案 + 地面载具实测车体切片求解」统一 1 DrawCall 渲染三域灯效：
 * 1. 全库 20 款旋翼/倾转旋翼（含运输/通用直升机机鼻着陆灯）与 32 款固定翼/UAV（全系含错位翼尖白爆闪）实机 hull 灯位；
 * 2. 全库 77 款地面载具车体宽度切片防天线/炮管偏置求解器（动静自适应前大灯 + 刹车爆亮尾灯 + 管制防空缝示廓灯）；
 * 3. 全局两态灯控单源控制（`on` 全站拟真高显 / `blackout` 战术灯火管制），挂载 `window.__SCV_VEHICLE_LIGHTS__`；
 * 4. 每车 1 DrawCall 朝向相机屏幕自适应微缩灯珠（Pure Additive 去白雾 + 0%→100% 强反差红白错相真频闪 + 按需工况控制），
 *    全部常亮灯严格低于 Bloom 阈值（<= 1.16 < 1.35）杜绝糊屏白棉球，仅频闪爆闪瞬间 1–2px 峰值轻触 `1.68`。
 */

const BLOOM_SAFE_LINEAR_CAP = 1.16;
const CORE_BLOOM_PEAK_CAP = 1.68;

export const VEHICLE_LIGHT_MODES = Object.freeze(['on', 'blackout']);

let _globalLightMode = 'on';
const _lightStats = {
  lastEffectiveMode: 'on',
  lastDomain: 'rotorcraft',
  lastLightCount: 0,
  createdCount: 0,
};

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function cleanSlug(unitMeta = null, slugHint = '') {
  return String(slugHint || unitMeta?.slug || unitMeta?.id || '').replace(/^model:/i, '').trim();
}

/** 获取全局载具指示灯模式（'on' | 'blackout'）。 */
export function getGlobalVehicleLightMode() {
  return _globalLightMode;
}

/** 设置全局载具指示灯模式（自动兼容历史 'auto'/'night'/'day' 映射为 'on'）。 */
export function setGlobalVehicleLightMode(mode) {
  const norm = String(mode || '').trim().toLowerCase();
  if (norm === 'blackout' || norm === 'off') {
    _globalLightMode = 'blackout';
  } else if (norm === 'on' || norm === 'auto' || norm === 'night' || norm === 'day') {
    _globalLightMode = 'on';
  }
  return _globalLightMode;
}

/** 解析当前生效指示灯模式：取消白天/晚上分化压暗，仅区分常亮高显 ('on') 与灯火管制 ('blackout')。 */
export function resolveEffectiveVehicleLightMode(_envMode = 'day', strategyMode = _globalLightMode) {
  const norm = String(strategyMode || _globalLightMode).trim().toLowerCase();
  return (norm === 'blackout' || norm === 'off') ? 'blackout' : 'on';
}

/** 构造标准单灯描述对象（type: 0红双闪/1白瞬闪/2红绿航灯/3大灯着陆/4刹车尾灯/5微光防空缝）。 */
function makeLight(pos, kind, sizeM, phase, color) {
  return Object.freeze({
    pos: Object.freeze([Number(pos[0].toFixed(3)), Number(pos[1].toFixed(3)), Number(pos[2].toFixed(3))]),
    kind,
    sizeM,
    phase,
    color: Object.freeze([color[0], color[1], color[2]]),
  });
}

const C_RED_BEACON = [1.16, 0.08, 0.04];
const C_WHITE_STROBE = [1.16, 1.14, 1.08];
const C_PORT_RED = [1.16, 0.08, 0.04];
const C_STBD_GREEN = [0.06, 1.08, 0.50];
const C_LANDING_WARM = [1.14, 1.02, 0.78];
const C_HEADLIGHT = [1.14, 1.02, 0.78];
const C_TAILLIGHT = [1.16, 0.07, 0.04];
const C_AIR_FORMATION = [0.28, 0.96, 0.40];
const C_GROUND_BLACKOUT = [0.88, 0.50, 0.12];

/** 组合旋翼机实机航灯（垂尾/双垂尾顶红双闪 + 背/腹防撞 + 左红右绿航灯 + 可选机鼻着陆灯）。 */
function buildHeliLights({ fins, belly, dorsal = null, wingL, wingR, nose = null, scale = 1.0 }) {
  const out = [];
  const s = clamp(scale, 0.65, 1.25);
  fins.forEach((f, idx) => out.push(makeLight(f, 0, 0.34 * s, idx * 0.5, C_RED_BEACON)));
  if (belly) out.push(makeLight(belly, 0, 0.30 * s, 0.5, C_RED_BEACON));
  if (dorsal) out.push(makeLight(dorsal, 1, 0.36 * s, 0.25, C_WHITE_STROBE));
  if (wingL) out.push(makeLight(wingL, 2, 0.30 * s, 0.0, C_PORT_RED));
  if (wingR) out.push(makeLight(wingR, 2, 0.30 * s, 0.0, C_STBD_GREEN));
  if (nose) out.push(makeLight(nose, 3, 0.32 * s, 0.0, C_LANDING_WARM));
  return Object.freeze(out);
}

/** 组合固定翼/无人机实机航灯（左红右绿翼尖 + 错位翼尖白闪 + 垂尾红信标 + 背腹防撞 + 可选机鼻着陆灯/编队条）。 */
function buildPlaneLights({
  wingL,
  wingR,
  fins = [],
  dorsal = null,
  belly = null,
  nose = null,
  formation = null,
  scale = 1.0,
}) {
  const out = [];
  const s = clamp(scale, 0.55, 1.45);
  if (wingL) out.push(makeLight(wingL, 2, 0.30 * s, 0.0, C_PORT_RED));
  if (wingR) out.push(makeLight(wingR, 2, 0.30 * s, 0.0, C_STBD_GREEN));
  if (wingL) out.push(makeLight([wingL[0] * 0.98, wingL[1] + 0.04 * s, wingL[2] + 0.16 * s], 1, 0.38 * s, 0.06, C_WHITE_STROBE));
  if (wingR) out.push(makeLight([wingR[0] * 0.98, wingR[1] + 0.04 * s, wingR[2] + 0.16 * s], 1, 0.38 * s, 0.06, C_WHITE_STROBE));
  fins.forEach((f, idx) => out.push(makeLight(f, 0, 0.34 * s, idx * 0.45, C_RED_BEACON)));
  if (dorsal) out.push(makeLight(dorsal, 1, 0.32 * s, 0.52, C_WHITE_STROBE));
  if (belly) out.push(makeLight(belly, 0, 0.28 * s, 0.65, C_RED_BEACON));
  if (nose) out.push(makeLight(nose, 3, 0.34 * s, 0.0, C_LANDING_WARM));
  if (formation) {
    formation.forEach(fm => out.push(makeLight(fm, 5, 0.22 * s, 0.0, C_AIR_FORMATION)));
  }
  return Object.freeze(out);
}

/**
 * 全库 20 款旋翼/倾转旋翼机精确 `hull` 坐标档案（严格贴合实机顶点，修正 CH-53 垂尾顶与 V-22 翼尖）。
 */
const ROTORCRAFT_LIGHT_PRESETS = Object.freeze([
  Object.freeze({
    prefixes: ['US_CH53K'],
    lights: buildHeliLights({
      fins: [[-0.95, 6.82, 15.08]],
      belly: [0.0, 0.71, 2.17],
      dorsal: [0.0, 4.95, 1.78],
      wingL: [-2.54, 2.28, 0.32],
      wingR: [2.54, 2.28, 0.32],
      nose: [0.0, 0.96, -6.05],
      scale: 1.18,
    }),
  }),
  Object.freeze({
    prefixes: ['US_CH53'],
    lights: buildHeliLights({
      fins: [[-1.29, 6.86, 15.01]],
      belly: [0.0, 0.62, 0.75],
      dorsal: [0.0, 4.86, 0.99],
      wingL: [-3.44, 1.54, 2.52],
      wingR: [3.44, 1.54, 2.52],
      nose: [0.0, 1.05, -6.05],
      scale: 1.16,
    }),
  }),
  Object.freeze({
    prefixes: ['US_CH47'],
    lights: buildHeliLights({
      fins: [[0.0, 5.75, 7.43]],
      dorsal: [0.0, 3.60, -2.50],
      wingL: [-1.92, 1.16, 2.50],
      wingR: [1.92, 1.16, 2.50],
      nose: [0.0, 1.40, -7.08],
      scale: 1.08,
    }),
  }),
  Object.freeze({
    prefixes: ['US_MH47'],
    lights: buildHeliLights({
      fins: [[0.0, 5.42, 6.42]],
      dorsal: [0.0, 4.50, 3.49],
      wingL: [-1.35, 0.99, -0.21],
      wingR: [1.36, 0.99, -0.21],
      nose: [0.0, 1.37, -7.40],
      scale: 1.08,
    }),
  }),
  Object.freeze({
    prefixes: ['US_MV-22', 'US_CV-22'],
    lights: buildHeliLights({
      fins: [[-2.62, 5.82, 10.12], [2.62, 5.82, 10.12]],
      belly: [0.0, 0.46, -1.69],
      dorsal: [0.0, 4.18, 0.10],
      wingL: [-6.48, 4.30, -0.35],
      wingR: [6.48, 4.30, -0.35],
      nose: [0.0, 0.96, -6.46],
      scale: 0.96,
    }),
  }),
  Object.freeze({
    prefixes: ['US_AH64E'],
    lights: buildHeliLights({
      fins: [[0.0, 5.26, 9.39]],
      belly: [0.0, 0.66, 2.73],
      dorsal: [0.0, 1.80, 4.12],
      wingL: [-2.67, 1.42, -0.51],
      wingR: [2.67, 1.42, -0.51],
      scale: 0.88,
    }),
  }),
  Object.freeze({
    prefixes: ['US_AH64'],
    lights: buildHeliLights({
      fins: [[0.0, 5.26, 9.39]],
      belly: [0.0, 0.66, 2.73],
      dorsal: [0.0, 1.80, 4.12],
      wingL: [-2.67, 1.03, -0.69],
      wingR: [2.67, 1.03, -0.69],
      scale: 0.88,
    }),
  }),
  Object.freeze({
    prefixes: ['US_AH-1W'],
    lights: buildHeliLights({
      fins: [[0.19, 2.98, 8.80]],
      belly: [0.0, 0.56, -0.40],
      wingL: [-1.78, 1.15, 0.14],
      wingR: [1.78, 1.15, 0.14],
      scale: 0.82,
    }),
  }),
  Object.freeze({
    prefixes: ['US_AH-1Z'],
    lights: buildHeliLights({
      fins: [[0.03, 3.07, 9.67]],
      belly: [0.0, 0.40, -2.57],
      wingL: [-2.46, 1.50, 0.07],
      wingR: [2.46, 1.50, 0.07],
      scale: 0.86,
    }),
  }),
  Object.freeze({
    prefixes: ['US_MH60M_IDAP'],
    lights: buildHeliLights({
      fins: [[-0.56, 5.18, 10.72]],
      belly: [0.0, 0.57, -2.52],
      dorsal: [0.0, 3.01, 2.14],
      wingL: [-2.91, 1.29, -0.65],
      wingR: [2.91, 1.29, -0.65],
      nose: [0.0, 0.72, -4.72],
      scale: 0.90,
    }),
  }),
  Object.freeze({
    prefixes: ['US_MH60M_SOAR', 'US_UH60'],
    lights: buildHeliLights({
      fins: [[-0.56, 5.18, 10.72]],
      belly: [0.0, 0.62, -0.27],
      dorsal: [0.0, 2.95, 2.14],
      wingL: [-2.14, 1.66, -1.63],
      wingR: [2.14, 1.66, -1.63],
      nose: [0.0, 0.88, -4.68],
      scale: 0.88,
    }),
  }),
  Object.freeze({
    prefixes: ['US_MH60X'],
    lights: buildHeliLights({
      fins: [[0.07, 3.88, 10.32]],
      dorsal: [0.0, 2.85, 2.20],
      wingL: [-1.34, 1.19, -0.94],
      wingR: [1.40, 1.19, -0.94],
      scale: 0.85,
    }),
  }),
  Object.freeze({
    prefixes: ['US_UH-1Y'],
    lights: buildHeliLights({
      fins: [[-0.25, 3.82, 8.69]],
      belly: [0.0, 0.96, 2.77],
      wingL: [-1.90, 1.73, -0.15],
      wingR: [1.90, 1.73, -0.15],
      scale: 0.85,
    }),
  }),
  Object.freeze({
    prefixes: ['US_OH58'],
    lights: buildHeliLights({
      fins: [[0.17, 2.68, 5.65]],
      belly: [0.01, 0.35, -0.76],
      wingL: [-1.51, 0.77, -0.95],
      wingR: [1.52, 0.77, -0.95],
      scale: 0.72,
    }),
  }),
  Object.freeze({
    prefixes: ['US_AH6'],
    lights: buildHeliLights({
      fins: [[-0.60, 2.45, 4.51], [0.82, 2.45, 4.55]],
      belly: [-0.01, 0.30, -0.37],
      wingL: [-1.52, 0.62, 0.07],
      wingR: [1.48, 0.62, 0.07],
      scale: 0.68,
    }),
  }),
  Object.freeze({
    prefixes: ['US_MH6'],
    lights: buildHeliLights({
      fins: [[-0.60, 2.46, 4.51], [0.82, 2.46, 4.55]],
      belly: [-0.01, 0.30, -0.38],
      wingL: [-0.90, 1.21, -0.09],
      wingR: [0.87, 1.22, -0.08],
      scale: 0.68,
    }),
  }),
  Object.freeze({
    prefixes: ['US_RAH66'],
    lights: buildHeliLights({
      fins: [[-1.29, 4.16, 7.88], [1.38, 4.16, 7.88]],
      belly: [0.0, 0.47, -0.80],
      wingL: [-1.57, 0.93, 0.48],
      wingR: [1.57, 0.93, 0.48],
      scale: 0.76,
    }),
  }),
]);

/**
 * 全库 26 款固定翼与 6 款 UAV 实机 `hull` 坐标档案。
 */
const FIXED_WING_LIGHT_PRESETS = Object.freeze([
  Object.freeze({
    prefixes: ['US_A10'],
    lights: buildPlaneLights({
      wingL: [-8.72, 2.65, 1.52], wingR: [8.70, 2.65, 1.53],
      fins: [[-2.88, 4.82, 7.76], [2.88, 4.82, 7.76]],
      dorsal: [-0.20, 3.28, 2.74], belly: [0.0, 1.30, 0.19], nose: [0.0, 1.66, -7.12],
      scale: 0.95,
    }),
  }),
  Object.freeze({
    prefixes: ['US_C17'],
    lights: buildPlaneLights({
      wingL: [-25.95, 7.50, 3.57], wingR: [25.95, 7.50, 3.57],
      fins: [[0.0, 17.46, 21.61]],
      dorsal: [0.0, 8.86, 11.63], belly: [0.0, 0.84, -6.33], nose: [0.0, 3.70, -26.20],
      formation: [[-1.35, 7.74, -12.23], [1.35, 7.74, -12.23]],
      scale: 1.55,
    }),
  }),
  Object.freeze({
    prefixes: ['US_C130'],
    lights: buildPlaneLights({
      wingL: [-20.29, 4.60, -0.31], wingR: [20.30, 4.59, -0.33],
      fins: [[0.0, 11.63, 17.15]],
      dorsal: [0.0, 4.88, -0.14], belly: [0.0, 0.68, -1.60], nose: [0.0, 2.06, -14.34],
      formation: [[-1.15, 4.36, -4.43], [1.15, 4.36, -4.43]],
      scale: 1.35,
    }),
  }),
  Object.freeze({
    prefixes: ['US_AC130_Base'],
    lights: buildPlaneLights({
      wingL: [-20.09, 4.53, -0.42], wingR: [20.09, 4.53, -0.33],
      fins: [[0.0, 11.50, 14.68]],
      dorsal: [0.0, 4.87, -2.22], belly: [-0.81, 0.66, -2.99], nose: [0.07, 2.06, -12.15],
      scale: 1.32,
    }),
  }),
  Object.freeze({
    prefixes: ['US_AC130J', 'US_AC130U'],
    lights: buildPlaneLights({
      wingL: [-20.16, 5.02, -2.33], wingR: [20.16, 5.02, -2.36],
      fins: [[0.05, 11.91, 12.18]],
      dorsal: [0.04, 5.12, -1.72], belly: [-0.90, 0.68, -3.16], nose: [0.05, 2.08, -14.98],
      scale: 1.32,
    }),
  }),
  Object.freeze({
    prefixes: ['US_KC130', 'US_MC130'],
    lights: buildPlaneLights({
      wingL: [-20.29, 4.60, -0.39], wingR: [20.29, 4.60, -0.38],
      fins: [[0.0, 11.64, 14.97]],
      dorsal: [0.0, 4.88, -0.06], belly: [0.02, 0.16, -3.00], nose: [0.0, 1.74, -13.14],
      scale: 1.32,
    }),
  }),
  Object.freeze({
    prefixes: ['US_AV8B'],
    lights: buildPlaneLights({
      wingL: [-4.55, 1.36, 2.22], wingR: [4.55, 1.36, 2.22],
      fins: [[0.0, 3.77, 6.83]],
      dorsal: [0.0, 3.16, -2.76], belly: [0.0, 0.62, 0.15],
      scale: 0.78,
    }),
  }),
  Object.freeze({
    prefixes: ['US_B1B'],
    lights: buildPlaneLights({
      wingL: [-21.14, 3.25, 5.00], wingR: [21.14, 3.25, 5.00],
      fins: [[-0.04, 9.96, 19.46]],
      dorsal: [0.0, 5.78, 9.33], belly: [0.0, 2.86, -0.10], nose: [0.02, 3.45, -22.56],
      scale: 1.40,
    }),
  }),
  Object.freeze({
    prefixes: ['US_B2'],
    lights: buildPlaneLights({
      wingL: [-26.12, 2.72, 7.84], wingR: [26.12, 2.72, 7.84],
      dorsal: [0.0, 4.84, 1.02], belly: [0.08, 1.80, -0.46],
      formation: [[-4.86, 2.97, -2.40], [4.86, 2.97, -2.40]],
      scale: 1.35,
    }),
  }),
  Object.freeze({
    prefixes: ['US_B52'],
    lights: buildPlaneLights({
      wingL: [-28.20, 3.18, 12.99], wingR: [28.18, 3.32, 10.24],
      fins: [[0.0, 13.08, 23.98]],
      dorsal: [0.01, 6.25, 11.89], belly: [0.30, 1.77, 1.31], nose: [0.0, 3.15, -22.30],
      scale: 1.55,
    }),
  }),
  Object.freeze({
    prefixes: ['US_EA6B'],
    lights: buildPlaneLights({
      wingL: [-7.93, 2.48, 1.90], wingR: [7.93, 2.48, 1.92],
      fins: [[0.0, 5.99, 9.88]],
      dorsal: [0.0, 4.05, -2.74], belly: [0.12, 1.32, -1.12],
      scale: 0.92,
    }),
  }),
  Object.freeze({
    prefixes: ['US_F117'],
    lights: buildPlaneLights({
      wingL: [-6.43, 1.97, 8.15], wingR: [6.43, 1.97, 8.15],
      fins: [[-1.59, 4.04, 10.98], [1.59, 4.04, 10.98]],
      dorsal: [0.0, 3.82, -2.74], belly: [0.0, 1.72, 0.24],
      scale: 0.86,
    }),
  }),
  Object.freeze({
    prefixes: ['US_F15'],
    lights: buildPlaneLights({
      wingL: [-6.48, 2.51, 4.22], wingR: [6.58, 2.51, 4.24],
      fins: [[-1.70, 5.76, 7.75], [1.80, 5.74, 7.85]],
      dorsal: [0.05, 3.58, -3.70], belly: [0.05, 1.20, 1.35],
      formation: [[-2.62, 2.26, 2.38], [2.62, 2.26, 2.38]],
      scale: 0.88,
    }),
  }),
  Object.freeze({
    prefixes: ['US_F16'],
    lights: buildPlaneLights({
      wingL: [-5.05, 1.77, 2.46], wingR: [5.04, 1.77, 2.46],
      fins: [[0.0, 5.16, 6.34]],
      dorsal: [0.01, 2.96, -2.10], belly: [0.02, 0.92, -0.70],
      scale: 0.82,
    }),
  }),
  Object.freeze({
    prefixes: ['US_F22'],
    lights: buildPlaneLights({
      wingL: [-6.62, 2.05, 3.88], wingR: [6.62, 2.05, 3.88],
      fins: [[-3.03, 5.65, 5.48], [3.03, 5.65, 5.48]],
      dorsal: [0.0, 3.09, -4.09], belly: [-0.20, 1.42, -1.13],
      formation: [[-2.48, 2.12, 2.03], [2.48, 2.12, 2.03]],
      scale: 0.86,
    }),
  }),
  Object.freeze({
    prefixes: ['US_F35A'],
    lights: buildPlaneLights({
      wingL: [-5.27, 2.31, 3.44], wingR: [5.26, 2.20, 3.36],
      fins: [[-2.11, 4.38, 7.20], [2.20, 4.33, 7.16]],
      dorsal: [-0.04, 3.23, -2.33], belly: [0.02, 1.17, 2.04],
      scale: 0.82,
    }),
  }),
  Object.freeze({
    prefixes: ['US_F35B'],
    lights: buildPlaneLights({
      wingL: [-5.22, 2.18, 3.37], wingR: [5.22, 2.18, 3.36],
      fins: [[-2.13, 4.29, 7.09], [2.13, 4.29, 7.05]],
      dorsal: [0.05, 3.12, -2.09], belly: [-0.02, 1.11, 1.41],
      scale: 0.82,
    }),
  }),
  Object.freeze({
    prefixes: ['US_FA18'],
    lights: buildPlaneLights({
      wingL: [-5.90, 1.84, 2.67], wingR: [5.90, 1.84, 2.67],
      fins: [[-1.88, 4.50, 6.02], [1.88, 4.49, 6.08]],
      dorsal: [0.0, 3.18, -2.70], belly: [-0.01, 0.90, 1.40],
      scale: 0.84,
    }),
  }),
  Object.freeze({
    prefixes: ['US_MQ1B'],
    lights: buildPlaneLights({
      wingL: [-8.40, 1.41, -0.16], wingR: [8.41, 1.41, -0.17],
      fins: [[-0.01, 2.54, 3.27]], dorsal: [-0.02, 2.18, -0.45],
      scale: 0.62,
    }),
  }),
  Object.freeze({
    prefixes: ['US_MQ1C'],
    lights: buildPlaneLights({
      wingL: [-8.48, 1.51, 0.19], wingR: [8.48, 1.51, 0.18],
      fins: [[0.0, 2.88, 1.57]], dorsal: [0.0, 2.81, 0.71],
      scale: 0.64,
    }),
  }),
  Object.freeze({
    prefixes: ['US_MQ9'],
    lights: buildPlaneLights({
      wingL: [-10.02, 1.39, 0.33], wingR: [10.03, 1.39, 0.24],
      fins: [[-2.25, 2.62, 3.27], [2.25, 2.62, 3.26]],
      dorsal: [0.0, 1.86, -0.66],
      scale: 0.66,
    }),
  }),
  Object.freeze({
    prefixes: ['US_RQ170'],
    lights: buildPlaneLights({
      wingL: [-5.90, 1.06, 1.96], wingR: [5.91, 1.06, 1.96],
      dorsal: [0.01, 1.30, -0.09], belly: [0.01, 0.56, -0.68],
      scale: 0.56,
    }),
  }),
  Object.freeze({
    prefixes: ['US_RQ4'],
    lights: buildPlaneLights({
      wingL: [-19.85, 1.39, 1.55], wingR: [19.85, 1.39, 1.55],
      fins: [[-3.11, 4.86, 6.37], [3.12, 4.86, 6.37]],
      dorsal: [0.0, 3.96, 2.34],
      scale: 0.92,
    }),
  }),
  Object.freeze({
    prefixes: ['US_RQ7'],
    lights: buildPlaneLights({
      wingL: [-2.05, 0.50, 0.34], wingR: [2.05, 0.50, 0.34],
      fins: [[0.0, 0.91, 2.11]],
      scale: 0.48,
    }),
  }),
]);

function matchPreset(presets, slug) {
  const upper = slug.toUpperCase();
  if (!upper) return null;
  return presets.find(p => p.prefixes.some(px => upper.startsWith(px.toUpperCase()))) || null;
}

function buildFallbackAircraftLights(unitMeta, role) {
  const bMin = unitMeta?.bounds?.min || [-3.0, 0.3, -6.0];
  const bMax = unitMeta?.bounds?.max || [3.0, 4.5, 8.0];
  const maxY = clamp(Number(bMax[1]) || 4.5, 1.0, 16.0);
  const minY = clamp(Number(bMin[1]) || 0.4, 0.1, maxY - 0.3);
  const maxZ = clamp(Number(bMax[2]) || 8.0, 1.5, 24.0);
  const sideW = clamp(Math.min(Math.abs(Number(bMin[0]) || 2.0), Math.abs(Number(bMax[0]) || 2.0)) * 0.65, 1.0, 26.0);
  if (role === 'fixed_wing' || role === 'uav') {
    return buildPlaneLights({
      wingL: [-sideW, (minY + maxY) * 0.48, maxZ * 0.12],
      wingR: [sideW, (minY + maxY) * 0.48, maxZ * 0.12],
      fins: [[0, maxY * 0.96, maxZ * 0.85]],
      dorsal: [0, maxY * 0.62, 0],
      scale: 0.85,
    });
  }
  return buildHeliLights({
    fins: [[0, maxY * 0.95, maxZ * 0.88]],
    belly: [0, minY + 0.12, 0.4],
    dorsal: [0, maxY * 0.68, 0.8],
    wingL: [-sideW * 0.35, minY + (maxY - minY) * 0.34, 0.4],
    wingR: [sideW * 0.35, minY + (maxY - minY) * 0.34, 0.4],
    scale: 0.85,
  });
}

function buildGroundLightsFromCorners(hlL, hlR, tlL, tlR, halfW) {
  const s = clamp(halfW * 0.19, 0.22, 0.34);
  const shYL = clamp(tlL[1] + 0.06, 0.70, 1.85);
  const shYR = clamp(tlR[1] + 0.06, 0.70, 1.85);
  return Object.freeze([
    makeLight(hlL, 3, s, 0.0, C_HEADLIGHT),
    makeLight(hlR, 3, s, 0.0, C_HEADLIGHT),
    makeLight(tlL, 4, s * 0.94, 0.0, C_TAILLIGHT),
    makeLight(tlR, 4, s * 0.94, 0.0, C_TAILLIGHT),
    makeLight([tlL[0] * 0.94, shYL, tlL[2] * 0.98], 5, s * 0.74, 0.0, C_GROUND_BLACKOUT),
    makeLight([tlR[0] * 0.94, shYR, tlR[2] * 0.98], 5, s * 0.74, 0.0, C_GROUND_BLACKOUT),
  ]);
}

/**
 * 基于真实 `hull` 网格顶点按宽度切片提取全库 77 款地面载具前大灯、刹车尾灯与防空缝示廓灯：
 * - 统计下中车身 (`y ∈ [0.35, 2.45]`) 94 分位半宽 `halfW`，按 0.25m 切片过滤细长炮管与高鞭状天线；
 * - 严格贴合真实前/后保险杠外角顶点；无 Three.js 或无网格单测路径回退 `unitMeta.bounds`。
 */
export function solveGroundVehicleLightsFromHull(THREE, hullNode, unitMeta = null) {
  const bMin = unitMeta?.bounds?.min || [-1.45, 0.0, -3.5];
  const bMax = unitMeta?.bounds?.max || [1.45, 2.8, 3.5];

  if (hullNode?.traverse && THREE?.Matrix4 && THREE?.Vector3) {
    try {
      hullNode.parent?.updateMatrixWorld?.(true);
      if (!hullNode.parent) hullNode.updateMatrixWorld?.(true);
      const parentInv = hullNode.parent?.matrixWorld
        ? new THREE.Matrix4().copy(hullNode.parent.matrixWorld).invert()
        : new THREE.Matrix4();
      const m4 = new THREE.Matrix4();
      const v3 = new THREE.Vector3();
      const bodyPts = [];
      hullNode.traverse(obj => {
        if (!obj?.isMesh || !obj.geometry?.attributes?.position || obj.userData?.isStylizedOutline || obj.userData?.ownsGeoMat) return;
        const posAttr = obj.geometry.attributes.position;
        if (typeof posAttr.getX !== 'function') return;
        m4.multiplyMatrices(parentInv, obj.matrixWorld);
        const step = posAttr.count > 6000 ? Math.max(1, Math.floor(posAttr.count / 3000)) : 1;
        for (let i = 0; i < posAttr.count; i += step) {
          v3.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).applyMatrix4(m4);
          if (v3.y >= 0.35 && v3.y <= 2.45) {
            bodyPts.push([v3.x, v3.y, v3.z]);
          }
        }
      });

      if (bodyPts.length >= 24) {
        const absXs = bodyPts.map(p => Math.abs(p[0])).sort((a, b) => a - b);
        const halfW = clamp(absXs[Math.floor(absXs.length * 0.94)] || 1.3, 0.75, 3.4);
        const bins = new Map();
        for (const p of bodyPts) {
          const b = Math.round(p[2] * 4);
          let rec = bins.get(b);
          if (!rec) {
            rec = { minX: Infinity, maxX: -Infinity, count: 0 };
            bins.set(b, rec);
          }
          if (p[0] < rec.minX) rec.minX = p[0];
          if (p[0] > rec.maxX) rec.maxX = p[0];
          rec.count += 1;
        }
        const validZ = [];
        for (const [b, rec] of bins.entries()) {
          if (rec.count >= 6 && (rec.maxX - rec.minX) >= halfW * 1.15 && rec.minX < -halfW * 0.35 && rec.maxX > halfW * 0.35) {
            validZ.push(b / 4);
          }
        }
        if (validZ.length >= 4) {
          validZ.sort((a, b) => a - b);
          const zFront = validZ[0];
          const zRear = validZ[validZ.length - 1];
          const pickCorner = (zTarget, signX, isFront) => {
            let band = bodyPts.filter(p => Math.abs(p[2] - zTarget) <= 0.45 && p[0] * signX >= halfW * 0.42 && p[1] >= 0.55 && p[1] <= 1.85);
            if (!band.length) {
              band = bodyPts.filter(p => Math.abs(p[2] - zTarget) <= 1.1 && p[0] * signX >= halfW * 0.22);
            }
            if (!band.length) {
              return [signX * halfW * 0.74, 1.06, zTarget + (isFront ? -0.05 : 0.05)];
            }
            band.sort((a, b) => a[1] - b[1]);
            const yMid = band[Math.floor(band.length * 0.56)][1];
            const targetX = signX * halfW * 0.78;
            let bestPt = band[0];
            let bestScore = Infinity;
            for (const p of band) {
              const dzExt = isFront ? (p[2] - zTarget) : (zTarget - p[2]);
              const sc = Math.abs(p[0] - targetX) * 0.65 + Math.abs(p[1] - yMid) * 0.55 + dzExt * 1.4;
              if (sc < bestScore) { bestScore = sc; bestPt = p; }
            }
            return [bestPt[0], bestPt[1], bestPt[2] + (isFront ? -0.04 : 0.04)];
          };
          return {
            lights: buildGroundLightsFromCorners(
              pickCorner(zFront, -1, true),
              pickCorner(zFront, 1, true),
              pickCorner(zRear, -1, false),
              pickCorner(zRear, 1, false),
              halfW,
            ),
            presetSource: 'ground-hull-solver',
          };
        }
      }
    } catch {
      // fall through to bounds fallback
    }
  }

  const hw = clamp(Math.min(Math.abs(Number(bMin[0]) || 1.4), Math.abs(Number(bMax[0]) || 1.4)), 0.75, 2.4);
  const zF = (Number(bMin[2]) || -3.5) * 0.86;
  const zR = (Number(bMax[2]) || 3.5) * 0.88;
  const yLamp = clamp(((Number(bMin[1]) || 0) + (Number(bMax[1]) || 2.8)) * 0.38, 0.78, 1.45);
  return {
    lights: buildGroundLightsFromCorners(
      [-hw * 0.76, yLamp, zF],
      [hw * 0.76, yLamp, zF],
      [-hw * 0.78, yLamp + 0.04, zR],
      [hw * 0.78, yLamp + 0.04, zR],
      hw,
    ),
    presetSource: 'ground-bounds-fallback',
  };
}

function inferRole(unitMeta, slug, explicitRole = '') {
  const raw = String(explicitRole || unitMeta?.role || '').toLowerCase();
  if (raw === 'fixed_wing' || raw === 'uav' || raw === 'ground' || raw === 'rotorcraft') return raw;
  const u = slug.toUpperCase();
  if (matchPreset(ROTORCRAFT_LIGHT_PRESETS, u)) return 'rotorcraft';
  if (matchPreset(FIXED_WING_LIGHT_PRESETS, u)) return /MQ|RQ/.test(u) ? 'uav' : 'fixed_wing';
  return 'ground';
}

/**
 * 解析全库 129 车任一载具的完整指示灯布局（`rotorcraft` / `fixed_wing` / `uav` / `ground`）。
 */
export function resolveVehicleLightProfile(unitMeta = null, { slugHint = '', role = '', THREE = null, hullNode = null } = {}) {
  const slug = cleanSlug(unitMeta, slugHint);
  const resolvedRole = inferRole(unitMeta, slug, role);

  if (resolvedRole === 'rotorcraft') {
    const matched = matchPreset(ROTORCRAFT_LIGHT_PRESETS, slug);
    return {
      slug,
      domain: 'rotorcraft',
      presetSource: matched ? 'preset' : 'aircraft-fallback',
      lights: matched ? matched.lights : buildFallbackAircraftLights(unitMeta, 'rotorcraft'),
    };
  }

  if (resolvedRole === 'fixed_wing' || resolvedRole === 'uav') {
    const matched = matchPreset(FIXED_WING_LIGHT_PRESETS, slug);
    return {
      slug,
      domain: resolvedRole,
      presetSource: matched ? 'preset' : 'aircraft-fallback',
      lights: matched ? matched.lights : buildFallbackAircraftLights(unitMeta, resolvedRole),
    };
  }

  const solved = solveGroundVehicleLightsFromHull(THREE, hullNode, unitMeta);
  return {
    slug,
    domain: 'ground',
    presetSource: solved.presetSource,
    lights: solved.lights,
  };
}

const GLSL_STROBE_FN = `
  float computeVehicleStrobeFlash(float kind, float phase, float timeSec) {
    if (kind < 0.5) {
      float ph = fract(timeSec * 0.80 + phase);
      float d = ph - 0.18;
      float sigma = d < 0.0 ? 0.022 : 0.072;
      return exp(-pow(d / sigma, 2.0));
    }
    if (kind < 1.5) {
      float ph = fract(timeSec * 0.725 + phase);
      float p1 = exp(-pow((ph - 0.12) / 0.017, 2.0));
      float p2 = exp(-pow((ph - 0.23) / 0.015, 2.0)) * 0.90;
      return max(p1, p2);
    }
    return 1.0;
  }
`;

const GLSL_FINALIZE = `
  vec3 vehAcesFilm(vec3 x) {
    x *= 1.05;
    float a = 2.51; float b = 0.03; float c = 2.43; float d = 0.59; float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }
  vec4 finalizeVehLight(vec3 linCol, float linearOut, float bloomCap) {
    vec3 safe = min(max(linCol, vec3(0.0)), vec3(bloomCap));
    if (linearOut > 0.5) return vec4(safe, 1.0);
    return vec4(pow(vehAcesFilm(safe), vec3(1.0 / 2.2)), 1.0);
  }
`;

const VEHICLE_LIGHT_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uIsGround;
  uniform float uBlackout;
  attribute vec2 aCorner;
  attribute vec3 aColor;
  attribute vec2 aMeta;
  attribute vec2 aSize;
  varying vec3 vColor;
  varying vec2 vMeta;
  varying vec2 vUv;
  ${GLSL_STROBE_FN}
  void main() {
    vColor = aColor;
    vMeta = aMeta;
    vUv = uv;
    vec4 mvCenter = modelViewMatrix * vec4(position, 1.0);
    float isOrtho = step(0.5, 1.0 - abs(projectionMatrix[2][3]));
    float projY = max(abs(projectionMatrix[1][1]), 1e-4);
    float clipW = isOrtho > 0.5 ? (2.0 / projY) : max(0.5, -mvCenter.z);
    float viewBias = clamp(aSize.x * 0.45, 0.08, 0.22) + min(clipW * 0.00045, 0.14);
    float mvLen = length(mvCenter.xyz);
    vec3 perspDir = mvLen > 1e-4 ? (-mvCenter.xyz / mvLen) : vec3(0.0, 0.0, 1.0);
    vec3 toCam = mix(perspDir, vec3(0.0, 0.0, 1.0), isOrtho);
    mvCenter.xyz += toCam * viewBias;

    float pulseScale = 1.0;
    if (uBlackout < 0.5 && aMeta.x < 1.5) {
      float flash = computeVehicleStrobeFlash(aMeta.x, aMeta.y, uTime);
      pulseScale = 1.0 + 0.62 * smoothstep(0.15, 0.95, flash);
    }

    float minWorldHalf = (aSize.y * (isOrtho > 0.5 ? 1.0 : max(0.5, -mvCenter.z)) / projY) * pulseScale;
    float baseHalf = aSize.x * pulseScale;
    float maxWorldHalf = aSize.x * (uIsGround > 0.5 ? 1.85 : 2.35) * pulseScale;
    float worldHalf = clamp(max(baseHalf, minWorldHalf), baseHalf, maxWorldHalf);
    mvCenter.xy += aCorner * worldHalf;
    gl_Position = projectionMatrix * mvCenter;
  }
`;

const VEHICLE_LIGHT_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uActive;
  uniform float uBlackout;
  uniform float uMoving;
  uniform float uBraking;
  uniform float uIsGround;
  uniform float uLandingLight;
  uniform float uLinearOutput;
  uniform float uBloomCap;
  uniform float uCoreBloomCap;
  varying vec3 vColor;
  varying vec2 vMeta;
  varying vec2 vUv;
  ${GLSL_STROBE_FN}
  ${GLSL_FINALIZE}

  void main() {
    if (uActive < 0.5) discard;
    vec2 d = (vUv - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 > 1.0) discard;
    float r = sqrt(r2);
    float core = exp(-r2 * 14.0) * smoothstep(0.56, 0.0, r);
    float rim = exp(-r2 * 7.2) * smoothstep(0.95, 0.35, r);
    float hStreak = exp(-abs(d.y) * 26.0) * exp(-abs(d.x) * 4.0);
    float vStreak = exp(-abs(d.x) * 28.0) * exp(-abs(d.y) * 6.0);

    float kind = vMeta.x;
    float flash = 1.0;
    float intensity = 1.0;
    float glintWeight = 0.0;
    float coreWhiteMix = 0.18;
    float localCap = uBloomCap;

    if (uBlackout > 0.5) {
      // 灯火管制（战术静默）：航空器全暗；地面车仅保留克制遮光防空缝微光 (kind == 5)
      if (uIsGround > 0.5 && kind > 4.5) {
        intensity = 0.48;
        coreWhiteMix = 0.12;
        localCap = 0.72;
      } else {
        discard;
      }
    } else if (kind < 0.5) {
      // 红色防撞信标：48 FPM，暗期彻底归零，爆闪急升缓降
      flash = computeVehicleStrobeFlash(kind, vMeta.y, uTime);
      if (flash < 0.03) discard;
      intensity = 1.38 * flash;
      glintWeight = 0.38 * flash;
      coreWhiteMix = 0.28 * flash;
      localCap = mix(uBloomCap, min(uCoreBloomCap, 1.60), smoothstep(0.45, 0.95, flash) * smoothstep(0.20, 0.72, core));
    } else if (kind < 1.5) {
      // 翼尖 / 机背白色双爆闪：43.5 组/分，与红闪错拍，暗期彻底归零
      flash = computeVehicleStrobeFlash(kind, vMeta.y, uTime);
      if (flash < 0.03) discard;
      intensity = 1.48 * flash;
      glintWeight = 0.68 * flash;
      coreWhiteMix = 0.86;
      localCap = mix(uBloomCap, uCoreBloomCap, smoothstep(0.35, 0.92, flash) * smoothstep(0.18, 0.72, core));
    } else if (kind < 2.5) {
      // 左红右绿翼尖常亮微缩灯珠（严格低于 Bloom 阈值防糊屏白雾）
      intensity = 1.05;
      glintWeight = 0.0;
      coreWhiteMix = 0.28;
      localCap = 1.14;
    } else if (kind < 3.5) {
      if (uIsGround < 0.5) {
        // 航空器机鼻着陆灯：巡航态关闭，仅低空进场/悬停/机库展示开启
        if (uLandingLight < 0.5) discard;
        intensity = 1.04;
        glintWeight = 0.24;
        coreWhiteMix = 0.52;
        localCap = uBloomCap;
      } else if (uMoving < 0.5) {
        // 地面静止待命：极克制暖白灯珠微亮
        intensity = 0.36;
        glintWeight = 0.0;
        coreWhiteMix = 0.22;
        localCap = 0.62;
      } else {
        // 地面行军中：清晰暖白前灯灯珠（无糊屏 Bloom）
        intensity = 0.96;
        glintWeight = 0.16;
        coreWhiteMix = 0.46;
        localCap = 1.12;
      }
    } else if (kind < 4.5) {
      // 地面尾灯：静止微点 → 行进略亮 → 急刹纯红爆亮
      if (uBraking > 0.5) {
        intensity = 1.14;
        glintWeight = 0.10;
        coreWhiteMix = 0.24;
        localCap = 1.16;
      } else if (uMoving > 0.5) {
        intensity = 0.58;
        glintWeight = 0.0;
        coreWhiteMix = 0.16;
        localCap = 0.82;
      } else {
        intensity = 0.38;
        glintWeight = 0.0;
        coreWhiteMix = 0.12;
        localCap = 0.64;
      }
    } else {
      // 地面防空缝在常态关闭避免与尾灯重叠成橙糊团；仅航空器保留微弱编队示廓条
      if (uIsGround > 0.5) discard;
      intensity = 0.58;
      glintWeight = 0.0;
      coreWhiteMix = 0.14;
      localCap = 0.85;
    }

    float glint = glintWeight * max(hStreak, vStreak * 0.48) * smoothstep(1.0, 0.76, r);
    float profile = clamp(core * 0.92 + rim * 0.52 + glint * 0.55, 0.0, 1.35);
    float shapeWeight = profile * intensity;
    if (shapeWeight < 0.008) discard;

    vec3 haloRgb = vColor;
    vec3 coreRgb = mix(vColor, vec3(1.0, 0.98, 0.94), coreWhiteMix);
    vec3 tintRgb = mix(haloRgb, coreRgb, smoothstep(0.08, 0.72, core + glint * 0.35));
    vec3 linCol = tintRgb * shapeWeight;
    gl_FragColor = finalizeVehLight(linCol, uLinearOutput, localCap);
  }
`;

function resolveMinNdcHalfHeight(domain, kind) {
  let base = 5.8 / 540.0;
  if (domain === 'rotorcraft') base = 6.8 / 540.0;
  else if (domain === 'fixed_wing' || domain === 'uav') base = 7.4 / 540.0;
  return kind === 5 ? base * 0.78 : base;
}

/**
 * 构建 1 DrawCall 全库三域载具指示灯合批对象（挂载于 GLB 局部坐标 `modelAlignGroup`）。
 */
export function createVehicleLightsRig(
  THREE,
  unitMeta = null,
  { slugHint = '', role = '', hullNode = null, linearOutput = true } = {},
) {
  if (!THREE?.BufferGeometry || !THREE?.BufferAttribute || !THREE?.ShaderMaterial || !THREE?.Mesh) {
    return null;
  }
  const prof = resolveVehicleLightProfile(unitMeta, { slugHint, role, THREE, hullNode });
  const lights = prof.lights || [];
  if (!lights.length) return null;

  const vertsPerLight = 4;
  const totalVerts = lights.length * vertsPerLight;
  const pos = new Float32Array(totalVerts * 3);
  const corner = new Float32Array(totalVerts * 2);
  const col = new Float32Array(totalVerts * 3);
  const meta = new Float32Array(totalVerts * 2);
  const sizeAttr = new Float32Array(totalVerts * 2);
  const uv = new Float32Array(totalVerts * 2);
  const indices = [];

  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
  let vi = 0;
  for (const lt of lights) {
    const [lx, ly, lz] = lt.pos;
    const [cr, cg, cb] = lt.color;
    const hs = lt.sizeM || 0.56;
    const kind = lt.kind ?? 0;
    const phase = lt.phase ?? 0;
    const minNdc = resolveMinNdcHalfHeight(prof.domain, kind);
    const baseV = vi;
    for (let k = 0; k < 4; k += 1) {
      const o3 = vi * 3;
      const o2 = vi * 2;
      pos[o3] = lx; pos[o3 + 1] = ly; pos[o3 + 2] = lz;
      corner[o2] = corners[k][0]; corner[o2 + 1] = corners[k][1];
      col[o3] = cr; col[o3 + 1] = cg; col[o3 + 2] = cb;
      meta[o2] = kind; meta[o2 + 1] = phase;
      sizeAttr[o2] = hs; sizeAttr[o2 + 1] = minNdc;
      uv[o2] = uvs[k][0]; uv[o2 + 1] = uvs[k][1];
      vi += 1;
    }
    indices.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aMeta', new THREE.BufferAttribute(meta, 2));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizeAttr, 2));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(indices);

  const isGround = prof.domain === 'ground';
  const uniforms = {
    uTime: { value: 0 },
    uActive: { value: 1 },
    uBlackout: { value: 0 },
    uMoving: { value: 0 },
    uBraking: { value: 0 },
    uIsGround: { value: isGround ? 1.0 : 0.0 },
    uLandingLight: { value: 1.0 },
    uLinearOutput: { value: linearOutput ? 1.0 : 0.0 },
    uBloomCap: { value: BLOOM_SAFE_LINEAR_CAP },
    uCoreBloomCap: { value: CORE_BLOOM_PEAK_CAP },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VEHICLE_LIGHT_VERT,
    fragmentShader: VEHICLE_LIGHT_FRAG,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.AdditiveBlending ?? 2,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'vehicle_nav_lights_fx';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.userData = mesh.userData || {};
  mesh.userData.ownsGeoMat = true;
  mesh.userData.lightDomain = prof.domain;
  mesh.userData.presetSource = prof.presetSource;

  _lightStats.createdCount += 1;
  _lightStats.lastDomain = prof.domain;
  _lightStats.lastLightCount = lights.length;

  return {
    mesh,
    domain: prof.domain,
    presetSource: prof.presetSource,
    lightCount: lights.length,
    profile: prof,
    update(simClockSec = 0, opts = true) {
      const isObj = opts && typeof opts === 'object';
      const active = isObj ? opts.active !== false : Boolean(opts);
      const envMode = isObj && opts.envMode ? opts.envMode : 'day';
      const effectiveMode = resolveEffectiveVehicleLightMode(envMode);
      const isBlackout = effectiveMode === 'blackout';
      const showMesh = Boolean(active) && (!isBlackout || isGround);

      uniforms.uTime.value = Number.isFinite(simClockSec) ? simClockSec : 0;
      uniforms.uActive.value = showMesh ? 1.0 : 0.0;
      uniforms.uBlackout.value = isBlackout ? 1.0 : 0.0;
      uniforms.uMoving.value = isObj && opts.moving ? 1.0 : 0.0;
      uniforms.uBraking.value = isObj && opts.braking ? 1.0 : 0.0;
      uniforms.uLandingLight.value = (isObj && opts.landingLight === false) ? 0.0 : 1.0;
      mesh.visible = showMesh;

      _lightStats.lastEffectiveMode = effectiveMode;
      _lightStats.lastDomain = prof.domain;
      _lightStats.lastLightCount = lights.length;
    },
  };
}

/** 兼容 SCAV-121 的别名：按旋翼角色创建 1 DrawCall 航行/双闪防撞灯。 */
export function createRotorcraftNavStrobeRig(THREE, unitMeta = null, opts = {}) {
  return createVehicleLightsRig(THREE, unitMeta, { ...opts, role: opts.role || 'rotorcraft' });
}

if (typeof window !== 'undefined' && !window.__SCV_VEHICLE_LIGHTS__) {
  window.__SCV_VEHICLE_LIGHTS__ = Object.freeze({
    getMode: getGlobalVehicleLightMode,
    setMode: setGlobalVehicleLightMode,
    resolveEffectiveMode: resolveEffectiveVehicleLightMode,
    listModes: () => [...VEHICLE_LIGHT_MODES],
    getStats: () => ({
      activeMode: _globalLightMode,
      lastEffectiveMode: _lightStats.lastEffectiveMode,
      lastDomain: _lightStats.lastDomain,
      lastLightCount: _lightStats.lastLightCount,
      createdCount: _lightStats.createdCount,
    }),
  });
}
