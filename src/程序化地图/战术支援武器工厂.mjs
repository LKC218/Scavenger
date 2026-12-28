/** 战术固定构型。武器数据和出处由战术支援档案维护，此处只装配机体与运行挂点。 */
import { TACTICAL_MISSION_PROFILES } from './固定翼战术支援档案.mjs';
import { deriveAircraftStatsFromSourceRef, deriveWeaponStatsFromSourceRef } from './数值基底与倍率规范.mjs';

// 正式库 V8 的 256 机体。枪口与内舱出口按 shell_spawn，翼下按 turret_1…4 及挂架子节点。
// 运行挂点为机头 +Z、左翼 +X。排气口和旧装配包围盒保留原模型坐标。
const HARRIER = {
  archetype: 'cas_gunship', defaultEngineAudio: 'SFX_Harrier_A6_Turbine_New',
  muzzle: [0.393, 1.092, 1.032], flareOrigin: [0, 1.29, -3.97],
  wingtips: [[4.62, 1.204, -2.881], [-4.63, 1.244, -2.885]],
  stations: [[1.919, 1.546, -0.482], [-1.919, 1.57, -0.484], [3.299, 1.404, -0.798], [-3.272, 1.404, -0.798]],
};
const FALCON = {
  archetype: 'supersonic_multirole', defaultEngineAudio: 'US_F16_Turbine_New',
  muzzle: [0.765, 1.996, 2.35], flareOrigin: [0, 1.674, -2.72],
  wingtips: [[4.551, 1.811, -1.722], [-4.617, 1.827, -1.665]],
  stations: [[1.87, 1.456, -0.694], [-1.875, 1.456, -0.694], [3.104, 1.457, -1.252], [-3.087, 1.457, -1.252]],
};

const HORNET = {
  archetype: 'supersonic_multirole', defaultEngineAudio: 'US_F18_Turbine_New',
  replaceWingAdapters: true,
  muzzle: [0.032, 2.185, 6.726], flareOrigin: [0, 1.65, -6.64],
  wingtips: [[5.48, 1.862, -3.918], [-5.66, 1.862, -3.928]],
  stations: [[2.234, 1.39, -1.726], [-2.233, 1.395, -1.734], [3.426, 1.347, -1.83], [-3.43, 1.351, -1.83]],
};
const LIGHTNING = {
  archetype: 'supersonic_multirole', defaultEngineAudio: 'US_F35_Turbine_New',
  flareOrigin: [0, 2.06, -5.15], wingtips: [[5.31, 2.123, -2.92], [-5.4, 2.123, -2.88]],
};

const AIRFRAMES = {
  US_B52H: {
    family: {
      archetype: 'strategic_stealth_bomber', defaultEngineAudio: 'US_B52_Strato_Turbine', replaceWingAdapters: true,
      flareOrigin: [0, 2.5838, -1.7381], wingtips: [[28.2, 5.7, -12], [-28.2, 5.7, -12]],
    },
    name: 'B-52H Stratofortress', cnName: 'B-52H 同温层堡垒轰炸机', size: [56.6141, 12.9405, 50.0803],
    exhausts: [[-17.9297, 2.5838, 1.7381], [-9.9297, 2.7838, -3.8619], [10.0703, 2.8038, -3.7719], [18.1303, 2.5938, 1.7281]],
    capabilities: { supersonic: false, afterburner: false, contrail: true, sonicBoom: false },
    stock: ['AGM86'], stockBounds: [[4.04, 6.5, 1.1, 2.86, -12.3, 1.15]],
    bays: [{ slot: 0, type: 'mk82', count: 45, pos: [-0.01, 1.62, 1.67] }],
    // 两座 SUU-67，沿翼梁三组，每组三枚，各排左右交替。
    external: [{ slot: 1, type: 'mk84', positions: [0.7, 5.2, 9.7].flatMap(z =>
      [[4.58, 2.24], [5.96, 2.24], [5.27, 1.58]].flatMap(([x, y]) => [[x, y, z], [-x, y, z]])) }],
  },
  US_B2: {
    family: {
      archetype: 'strategic_stealth_bomber', defaultEngineAudio: 'US_B2_Turbine',
      flareOrigin: [0, 2.8891, -5.0353], wingtips: [[26.1, 2.43, -8], [-26.1, 2.43, -8]],
    },
    name: 'B-2 Spirit', cnName: 'B-2 幽灵隐身轰炸机', size: [52.4, 3.4615, 21.0301],
    exhausts: [[-4.05, 2.8891, 5.0353], [4.1, 2.9391, 4.9853]],
    capabilities: { supersonic: false, afterburner: false, contrail: true, sonicBoom: false },
    bays: [{ slot: 0, type: 'gbu56', count: 16, pos: [0, 1.28, 1.92] }],
  },
  US_F117: {
    family: {
      archetype: 'strategic_stealth_bomber', defaultEngineAudio: 'US_F117_Turbine', replaceWingAdapters: true,
      flareOrigin: [0, 2.0167, -6.662], wingtips: [[6.4, 2.3, -5], [-6.4, 2.3, -5]],
    },
    name: 'F-117 Nighthawk', cnName: 'F-117 夜鹰隐身攻击机', size: [12.8985, 2.5184, 19.4317],
    exhausts: [[-1.372, 2.0167, 6.662], [1.402, 2.0057, 6.612]],
    capabilities: { supersonic: false, afterburner: false, contrail: false, sonicBoom: false },
    stock: ['JASSM', 'AGM158'], stockBounds: [[0.1, 0.84, 1.74, 2.28, -1.48, 2.88]],
    bays: [
      { slot: 0, type: 'gbu56', count: 1, pos: [0.45, 1.2, -0.73] },
      { slot: 0, type: 'gbu56', count: 1, pos: [-0.45, 1.2, -0.73] },
    ],
  },
  US_F15C: {
    family: {
      archetype: 'supersonic_multirole', defaultEngineAudio: 'US_F14-15_Turbine_New',
      flareOrigin: [0, 2.0707, -6.3], wingtips: [[6.38, 2.5337, -4.3], [-6.52, 2.5497, -4.2]],
    },
    name: 'F-15C Eagle', cnName: 'F-15C 鹰式战斗机', size: [13.0163, 4.6981, 19.1424],
    exhausts: [[-0.66, 2.2507, 7], [0.76, 2.2507, 6.94]], muzzle: [-1.735, 2.5317, 1.936],
  },
  US_F15EX: {
    family: {
      archetype: 'supersonic_multirole', defaultEngineAudio: 'US_F14-15_Turbine_New', replaceWingAdapters: true,
      flareOrigin: [0, 2.3007, -6.52], wingtips: [[6.5, 2.44, -4], [-6.5, 2.44, -4]],
    },
    name: 'F-15EX Eagle II', cnName: 'F-15EX 鹰 II 战斗机', size: [13.2165, 5.1687, 19.4359],
    exhausts: [[-0.65, 2.3007, 6.52], [0.77, 2.3107, 6.52]],
    muzzle: [-1.74, 2.53, 1.94], pod: [0.93, 1.09, 2.04],
    stock: ['370Fuel', 'AIM_120.002', 'AIM_120.003', 'AIM_120.004', 'AIM_120.005'],
    stockBounds: [
      [1.4, 2.09, 0.55, 1.25, -2.5, 1.25], [1.4, 2.09, 0.63, 1.68, 2.62, 6.45],
      [2.49, 3.42, 1.1, 2.04, -1.56, 4.4],
    ],
    external: [
      { slot: 0, type: 'gbu54', positions: [
        [1.68, 0.9, 0.62], [-1.81, 0.9, 0.62], [1.68, 0.9, -4.52], [-1.81, 0.9, -4.52],
        [2.1, 1.2, -0.09], [-2.21, 1.2, -0.09], [2.1, 1.2, -2.57], [-2.21, 1.2, -2.57],
        [-0.04, 0.94, -1.41],
      ] },
      { slot: 1, type: 'gbu56', positions: [[2.87, 1.45, -1.5], [-3, 1.45, -1.5]] },
    ],
  },
  US_AV8B_NightAttack: {
    family: HARRIER, name: 'AV-8B Night attack', cnName: 'AV-8B 夜袭型鹞式攻击机',
    size: [9.2459, 3.2716, 14.2877], exhausts: [[-0.893, 1.597, 1], [0.891, 1.636, 1]],
    stock: ['Mk82_'], ordnanceType: 'rocket_pod',
    stockBounds: [
      [1.51, 2.34, 0.75, 1.73, -0.59, 1.71], [2.86, 3.72, 0.90, 1.56, -0.24, 2.03],
      [3.79, 4.12, 0.86, 1.42, 0.37, 2.64], [0, 0.42, 0.50, 1.18, -1.4, 0.87],
    ],
  },
  US_AV8B_Plus: {
    family: HARRIER, name: 'AV-8B Harrier II Plus', cnName: 'AV-8B II+ 鹞式攻击机',
    size: [9.2468, 3.3121, 14.555], exhausts: [[-0.893, 1.63, 1.486], [0.891, 1.643, 1.5]],
    stock: ['AGM65_1', 'GBU55_single', 'AIM120_single', 'US_SniperXR'], ordnanceType: 'agm65',
    adapterSize: [0.14, 0.14, 1.56], adapterDrop: 0.15,
    stockBounds: [
      [1.67, 2.17, 0.93, 1.77, -0.95, 2.28], [3.0, 3.58, 0.68, 1.59, -0.42, 2.14],
      [3.71, 4.2, 0.61, 1.47, -0.51, 3.22], [0, 0.15, 0.48, 1.13, -1.49, 0.73],
    ],
    pod: [0, 0.805, 0.357],
  },
  US_F16CJ: {
    // V8 中机炮和翼尖位置与另外两型相同，热焰节点不同。保留原机静态挂载。
    family: { ...FALCON, flareOrigin: [0, 1.574, -3.68] },
    name: 'F-16CJ', cnName: 'F-16CJ 野鼬鼠战机', size: [10.2433, 4.8686, 15.1006],
    exhausts: [[0, 1.904, 4.93]],
  },
  US_F16block52: {
    family: FALCON, name: 'F-16C Fighting Falcon', cnName: 'F-16C Block 52 战隼战斗机',
    size: [10.2433, 4.7108, 15.1006], exhausts: [[0, 1.904, 4.88]],
    stock: ['CBU78_3', 'Mk82_SE_3'], ordnanceType: 'mk82se',
    stockBounds: [
      [1.28, 2.47, 0.67, 1.54, -0.52, 1.86], [2.67, 3.51, 0.80, 1.54, 0.25, 2.5],
    ],
  },
  US_F16block70: {
    family: FALCON, name: 'F-16V Viper', cnName: 'F-16V Block 70 蝰蛇战斗机',
    size: [10.2433, 4.7105, 15.1006], exhausts: [[0, 1.904, 4.86]],
    stock: ['JSOW_LOD', 'Laser'], ordnanceType: 'gbu54', pod: [-0.547, 0.732, 2.783],
    adapterSize: [0.64, 0.12, 1.22], adapterDrop: 0.045,
    stockBounds: [
      [1.6, 2.15, 1.02, 1.54, -1.42, 2.7], [2.81, 3.38, 1.02, 1.54, -0.86, 3.25],
    ],
  },
  US_FA18C: {
    family: HORNET, name: 'F/A-18C Hornet', cnName: 'F/A-18C 大黄蜂战机',
    size: [11.9793, 3.9198, 17.0492], exhausts: [[-0.487, 1.8664, 7.4878], [0.497, 1.8534, 7.4878]],
    stock: ['Zuni_2', 'AIM120_double', 'AIM120_single'], ordnanceType: 'zuni_pod',
    adapterSize: [0.77, 0.18, 1.74], adapterDrop: 0.065,
    stockBounds: [
      [1.65, 2.81, 0.72, 1.5, -0.10, 3.60], [2.82, 4.07, 0.98, 1.53, -0.10, 3.70],
      [0.75, 1.55, 0.74, 1.5, 0.79, 4.57],
    ],
  },
  US_FA18D: {
    family: HORNET, name: 'F/A-18D Hornet', cnName: 'F/A-18D 双座大黄蜂战机',
    size: [11.9793, 3.7459, 17.048], exhausts: [[-0.54, 1.7891, 7.046], [0.57, 1.7491, 7.046]],
    stock: ['GBU54_double', 'AGM84_SLAMER', 'AIM120_single'], ordnanceType: 'gbu55',
    adapterSize: [0.16, 0.13, 1.32], adapterDrop: 0.04, pod: [0, 1.045, -0.4],
    stockBounds: [
      [1.72, 2.75, 0.80, 1.48, 0.63, 3.22], [3.03, 3.82, 0.72, 1.55, -0.42, 4.10],
      [0.75, 1.55, 0.74, 1.5, 0.79, 4.57],
    ],
  },
  // 内置弹舱按机体版的 shell_spawn 释放，不向原模型追加外露弹体。每侧多枚共用同一出口。
  US_F22: {
    family: {
      archetype: 'supersonic_multirole', defaultEngineAudio: 'US_F35_Turbine_New',
      flareOrigin: [0, 1.793, -3.68], wingtips: [[6.66, 1.993, -3.51], [-6.66, 1.993, -3.45]],
    },
    name: 'F-22 Raptor', cnName: 'F-22 猛禽隐身战斗机', size: [13.2501, 4.7369, 18.8906],
    exhausts: [[-0.65, 2.199, 6.05], [0.699, 2.209, 6.083]], muzzle: [-1.363, 2.243, 3.12],
    bays: [
      { slot: 0, type: 'gbu53', count: 4, pos: [0.682, 1.6, 0.228] },
      { slot: 1, type: 'gbu55', count: 1, pos: [-0.681, 1.6, 0.228] },
    ],
  },
  US_F35A: {
    family: LIGHTNING, name: 'F-35A', cnName: 'F-35A 闪电 II 战机',
    size: [10.6285, 3.4444, 15.6926], exhausts: [[0.02, 2.0421, 5.61]], muzzle: [1.36, 2.431, 2.11],
    bays: [
      { slot: 0, type: 'gbu53', count: 4, pos: [1.134, 1.028, -0.791] },
      { slot: 0, type: 'gbu53', count: 4, pos: [-0.852, 1.033, -0.791] },
    ],
  },
  US_F35B: {
    family: LIGHTNING, name: 'F-35B', cnName: 'F-35B 闪电 II 战机',
    size: [10.513, 3.298, 15.5377], exhausts: [[0.02, 2.0421, 5.51]],
    bays: [
      { slot: 0, type: 'gbu53', count: 3, pos: [1.211, 0.614, -0.791] },
      { slot: 1, type: 'gbu55', count: 1, pos: [-0.903, 0.619, -0.791] },
    ],
  },
};

// 同排左右交替离架。联装座偏移以原库挂架为参照，鹞式外侧的吊舱组只有两排。
function externalRows(type, stationIndex) {
  switch (type) {
    case 'agm65': return [[0, -0.318, -0.077]];
    case 'gbu55': return [[0, -0.267, 0]];
    case 'zuni_pod': return [[0.288, -0.36, -0.29], [-0.297, -0.36, -0.29]];
    case 'gbu54': return [[0.264, -0.172, 0], [-0.257, -0.172, 0]];
    case 'rocket_pod':
    case 'mk82se': {
      const rows = [[0.264, -0.172, 0], [-0.257, -0.172, 0]];
      if (type === 'mk82se' || stationIndex < 2) rows.push([0, -0.505, 0]);
      return rows;
    }
    default: throw new Error('固定翼外部挂载未配置 ' + type);
  }
}

function rigHardpoints(frame, weapons) {
  const pylons = [];
  const { family, stock = [], ordnanceType, pod, exhausts, bays } = frame;
  const add = (type, weaponId, pos, extra) => pylons.push(Object.freeze({
    index: pylons.length, ordnanceType: type, weaponId, pos: Object.freeze(pos), ...extra,
  }));
  if (bays) {
    // 同弹种左右交替，混装则按各武器自己的槽位编号和扣弹。
    for (const [slot, weapon] of weapons.entries()) {
      const outlets = bays.filter(b => b.slot === slot);
      const rows = Math.max(0, ...outlets.map(b => b.count));
      for (let row = 0; row < rows; row++) {
        for (const b of outlets) if (row < b.count) add(b.type, weapon.id, b.pos, { internal: true });
      }
    }
  }
  if (frame.external) {
    for (const { slot, type, positions } of frame.external) {
      for (const pos of positions) add(type, weapons[slot].id, pos);
    }
  } else if (ordnanceType) {
    const rows = family.stations.map((_, i) => externalRows(ordnanceType, i));
    const rowCount = Math.max(...rows.map(r => r.length));
    for (let row = 0; row < rowCount; row++) {
      family.stations.forEach(([x, y, z], i) => {
        if (!rows[i][row]) return;
        const [dx, dy, dz] = rows[i][row];
        add(ordnanceType, weapons[0].id, [x + dx * Math.sign(x), y + dy, z + dz],
          ordnanceType === 'zuni_pod' ? { launchOffsetZ: 1.52 } : undefined);
      });
    }
  }
  if (pod) add('pod', 'designation_pod', pod);
  return Object.freeze({
    muzzle: Object.freeze(frame.muzzle ?? family.muzzle ?? null), flareOrigin: Object.freeze(family.flareOrigin),
    wingtips: Object.freeze(family.wingtips.map(Object.freeze)),
    exhaustsNative: Object.freeze(exhausts.map(Object.freeze)),
    exhaustsRig: Object.freeze(exhausts.map(([x, y, z]) => Object.freeze([-x, y, -z]))),
    damageSmokeOrigin: Object.freeze(family.flareOrigin),
    stockPylonPrefixes: Object.freeze(stock), pylons: Object.freeze(pylons),
    // 原库节点在生产归档按材质合并，保留原生 -Z 机头下的挂载包围盒。|X|、Y、Z 各为一对边界。
    stockPylonBounds: Object.freeze((frame.stockBounds ?? []).map(Object.freeze)),
    replaceWingAdapters: family.replaceWingAdapters === true,
    // 保留原有翼梁。导轨和转接架在发射后留机。
    adapters: frame.adapterSize ? Object.freeze({
      size: Object.freeze(frame.adapterSize),
      positions: Object.freeze(family.stations.map(([x, y, z]) => Object.freeze([x, y - frame.adapterDrop, z]))),
    }) : null,
  });
}

export function tacticalHardpoints(slug) {
  if (!Object.hasOwn(AIRFRAMES, slug)) return null;
  return rigHardpoints(AIRFRAMES[slug], TACTICAL_MISSION_PROFILES[slug].weapons);
}

export function tacticalRegistryOptions(slug) {
  const frame = AIRFRAMES[slug];
  const { family } = frame;
  const { weapons, sourceRef, missionProfile, taskFamily, attackBehaviors } = TACTICAL_MISSION_PROFILES[slug];
  const hardpoints = tacticalHardpoints(slug);
  const { name, cnName, size, exhausts } = frame;
  const { archetype, defaultEngineAudio } = family;
  return {
    slug, name, cnName, size, exhausts, archetype, defaultEngineAudio,
    capabilities: frame.capabilities, hardpoints, sourceRef, missionProfile, taskFamily, attackBehaviors,
    weaponsFactory(scales) {
      const { attackSpeedMps } = deriveAircraftStatsFromSourceRef(sourceRef, { archetype }, scales);
      return weapons.map(w => {
        const mounts = hardpoints.pylons.filter(p => p.weaponId === w.id);
        const spec = deriveWeaponStatsFromSourceRef(w.sourceRef, {
          ...w, muzzleLocal: [...(mounts[0]?.pos ?? hardpoints.muzzle)],
          pylonIndices: mounts.map(p => p.index),
        }, scales);
        if (w.sourceRef.accelerationMps2 > 0) {
          const deltaSpeed = Math.max(0, spec.projectileSpeedMps - attackSpeedMps);
          spec.boostAccelSec = Math.min(w.sourceRef.burnTimeSec, deltaSpeed / w.sourceRef.accelerationMps2);
        }
        if (w.inputMode === 'drag_line' && w.kind !== 'bomb') {
          // 扫射点距取本机航速与发射周期。单击最多使用一秒航程，并受该机单组上限约束。
          const spacing = attackSpeedMps * w.cooldownSec;
          spec.roundsPerMeter = 1 / spacing;
          spec.strafeRoundsMin = 2;
          spec.strafeRoundsMax = w.kind === 'rocket' ? w.salvoCount
            : Math.min(w.sourceRef.burstLimit, Math.round(2 / w.cooldownSec));
          spec.strafeLenMinM = spacing * spec.strafeRoundsMin;
          spec.strafeLenMaxM = spacing * spec.strafeRoundsMax;
          spec.burstAxisLenM = spec.defaultStrafeLenM = Math.min(attackSpeedMps, spec.strafeLenMaxM);
          spec.strafeWidthM = spec.splashOuterM * 2;
        }
        return spec;
      });
    },
  };
}
