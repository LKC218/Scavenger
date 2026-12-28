/**
 * 固定翼第四至六批和第八批。按 Broken Arrow Stats 的 steam-27085931 构型记录。
 * sourceRef 的射程取站点面板米制值，弹种编号、初速、伤害半径、间隔与机炮份数取同页 graph。
 * 机炮按游戏脉冲计，开火时每脉冲只扣一份。飞行、伤害、报价等倍率由数值基底统一应用。
 */

function weapon(source, card) {
  const { ammo, cooldownSec } = source;
  return Object.freeze({
    tactical: true, canTargetAir: false, canTargetGround: true, requiresLiveVision: false,
    ammo, maxAmmo: ammo, cooldownSec, salvoCount: 1, hotkey: '1',
    boostAccelSec: 0, gravityScale: 0, explosionTier: 'medium',
    sourceRef: Object.freeze({ minRangeM: 0, ...source }), ...card,
  });
}

function gun(id, modelLabel, caliber, fireAudioKey, source, hotkey = '2') {
  return weapon({
    groundRangeM: 2000, projectileSpeedMps: 640, splashOuterM: 17, ...source,
  }, {
    id, modelLabel, name: `${modelLabel} ${caliber}mm 机炮`, categoryLabel: `${caliber}mm 机炮`,
    kind: 'autocannon', actionCmd: 'strafe', inputMode: 'drag_line', shortLabel: '机炮扫射',
    hotkey, fireAudioKey, impactAudioKey: 'SFX_Explosion_20-30mm_SupFAST_HE',
    explosionTier: 'light', tracerEveryN: 1,
  });
}

const GAU12 = gun('av8b_gau12', 'GAU-12', 25, 'SFX_AIR_AAG_25mm_GAU12_US', {
  ammoId: 146, ammo: 25, burstLimit: 25, cooldownSec: 0.2, damage: 4, pen: 120, penAtRange: 60,
});
function m61(id, ammo, hotkey) {
  return gun(id, 'M61', 20, 'SFX_AIR_PLANEGUN_20mm_M61_US', {
    ammoId: 295, ammo, burstLimit: 20, cooldownSec: 0.1, damage: 1.25, pen: 40, penAtRange: 20,
  }, hotkey);
}
const M61 = m61('f16_m61', 51);
const HORNET_M61 = m61('fa18_m61', 58);
// 仓内没有 GAU-22 专属录音。沿用已入包的 25 mm 声源，射击节拍和弹道仍依 GAU-22。
const GAU22 = gun('f35a_gau22', 'GAU-22', 25, 'SFX_AIR_AAG_25mm_GAU12_US', {
  ammoId: 305, ammo: 18, burstLimit: 5, cooldownSec: 0.1, damage: 3, pen: 40, penAtRange: 20,
  splashOuterM: 25,
});

const HYDRA = weapon({
  ammoId: 294, ammo: 42 + 28, cooldownSec: 0.2, groundRangeM: 2500,
  damage: 3.5, pen: 70, projectileSpeedMps: 450, splashOuterM: 14,
}, {
  id: 'av8b_hydra70', modelLabel: 'Hydra 70', name: 'Hydra 70 火箭弹', categoryLabel: '火箭弹',
  shortLabel: '火箭覆盖', kind: 'rocket', actionCmd: 'rocket', inputMode: 'drag_line',
  // 采用中侧吊舱的 14 发一组，保留外壳，按左右交替的挂点循环发射。
  salvoCount: 14, caliberMm: 70, keepPylonWhenEmpty: true,
  fireAudioKey: 'SFX_GENERIC_ROCKETPOD_Small', impactAudioKey: 'SFX_Expl_ROCKETPOD_62-77',
});

const ZUNI = weapon({
  ammoId: 145, ammo: 16 + 16, cooldownSec: 0.2, groundRangeM: 2500,
  damage: 6.5, pen: 130, projectileSpeedMps: 450, splashOuterM: 26,
}, {
  id: 'fa18c_zuni127', modelLabel: 'Zuni', name: 'Zuni 127mm 火箭弹', categoryLabel: '重型火箭弹',
  shortLabel: '重火箭覆盖', kind: 'rocket', actionCmd: 'rocket', inputMode: 'drag_line',
  salvoCount: 8, caliberMm: 127, keepPylonWhenEmpty: true,
  fireAudioKey: 'SFX_GENERIC_ROCKETPOD_Medium', impactAudioKey: 'SFX_Expl_ROCKET_MISSILE-AT_80-105',
});

const MAVERICK = weapon({
  ammoId: 147, ammo: 2 + 2, cooldownSec: 4, groundRangeM: 2500, minRangeM: 400,
  damage: 22, pen: 900, projectileSpeedMps: 350, accelerationMps2: 150, burnTimeSec: 3, splashOuterM: 10,
}, {
  id: 'av8b_agm65h', modelLabel: 'AGM-65H', name: 'AGM-65H 小牛导弹', categoryLabel: '视野锁定导弹',
  shortLabel: '点选精打', kind: 'agm', actionCmd: 'missile', inputMode: 'point_target',
  requiresLiveVision: true, fireAudioKey: 'SFX_GENERIC_ATGM_Missile_US',
  impactAudioKey: 'SFX_Expl_MISSILE_AA-A2A-A2G_Medium',
});

function bomb(source, card) {
  return weapon({
    damage: 26, pen: 48, cooldownSec: 1, splashOuterM: 48, ...source,
  }, {
    kind: 'bomb', actionCmd: 'bomb', gravityScale: 1, explosionTier: 'heavy',
    fireAudioKey: 'BA_DropBomb', whistleAudioKey: 'BA_Whistle_Bomb_Medium',
    impactAudioKey: 'SFX_Explosion_Cruise_Ballistic_Small', ...card,
  });
}

const SNAKE_EYE = bomb({ ammoId: 284, ammo: 6 + 6, groundRangeM: 1000 }, {
  id: 'f16c_mk82se', retarded: true, modelLabel: 'Mk.82 SE', name: 'Mk.82 SnakeEye 减速航弹',
  categoryLabel: '减速航弹', shortLabel: '拖线布弹', inputMode: 'drag_line',
});
const LJDAM = bomb({ ammoId: 288, ammo: 4 + 4, groundRangeM: 3000 }, {
  id: 'f16v_gbu54', modelLabel: 'GBU-54', name: 'GBU-54 LJDAM 制导航弹',
  categoryLabel: '视野锁定航弹', shortLabel: '多点精投', inputMode: 'multi_point', requiresLiveVision: true,
});

function stormBreaker(id, ammo) {
  return bomb({ ammoId: 297, ammo, groundRangeM: 3000, damage: 17, pen: 45, splashOuterM: 32 }, {
    id, modelLabel: 'GBU-53', name: 'GBU-53 StormBreaker 小直径航弹', categoryLabel: '视野锁定航弹',
    shortLabel: '轻弹精投', inputMode: 'multi_point', requiresLiveVision: true,
    explosionTier: 'medium', whistleAudioKey: 'BA_Whistle_Bomb_Small',
  });
}

function heavyLJdam(id, ammo, hotkey) {
  return bomb({ ammoId: 290, ammo, groundRangeM: 3000, damage: 36, pen: 65, splashOuterM: 60 }, {
    id, modelLabel: 'GBU-55', name: 'GBU-55 LJDAM 重型航弹', categoryLabel: '视野锁定航弹',
    hotkey, shortLabel: '重弹精投', inputMode: 'multi_point', requiresLiveVision: true,
    whistleAudioKey: 'BA_Whistle_Bomb_Big', impactAudioKey: 'SFX_Explosion_Cruise_Ballistic_Big',
  });
}

const HEAVY_BOMB = { damage: 56, pen: 85, splashOuterM: 75 };
const HEAVY_AUDIO = { whistleAudioKey: 'BA_Whistle_Bomb_Big', impactAudioKey: 'SFX_Explosion_Cruise_Ballistic_Big' };

function ironBomb(id, modelLabel, ammoId, ammo, heavy) {
  return bomb({ ammoId, ammo, groundRangeM: 2000, ...(heavy && HEAVY_BOMB) }, {
    id, modelLabel, name: modelLabel + ' 自由落体航弹', categoryLabel: '无制导航弹',
    shortLabel: heavy ? '重弹布线' : '长线布弹', hotkey: heavy ? '2' : '1', inputMode: 'drag_line',
    ...(heavy && HEAVY_AUDIO),
  });
}

function gbu56(id, ammoId, ammo, hotkey = '1') {
  return bomb({ ammoId, ammo, groundRangeM: 3000, ...HEAVY_BOMB }, {
    id, modelLabel: 'GBU-56', name: 'GBU-56 LJDAM 重型航弹', categoryLabel: '视野锁定航弹',
    hotkey, shortLabel: '重弹精投', inputMode: 'multi_point', requiresLiveVision: true, ...HEAVY_AUDIO,
  });
}

// 每个槽只选一项。保留原站选项编号，外侧空空武器计入整机费用，当前战场不开放空战。
function profile({ unit, baseCost, slots, speedKmh, opticsM, highOpticsM, ecmPct = 0, designationPod = false,
  taskFamily, subTitle, primary, secondary, tertiary, attack, hp = 20, strategic = false, internalBay = false, stealth = 1, afterburner = false }) {
  const options = Object.freeze(slots.map(([optionId, cost]) => Object.freeze({ optionId, cost })));
  const cost = options.reduce((sum, option) => sum + option.cost, baseCost);
  const weapons = Object.freeze([primary, secondary, tertiary].filter(Boolean));
  const hasGun = weapons.some(w => w.actionCmd === 'strafe');
  return Object.freeze({
    subTitle, taskFamily, designationPod, internalBay, afterburner, strategic,
    missionProfile: Object.freeze(hasGun ? [taskFamily, 'strafe'] : [taskFamily]),
    attackBehaviors: Object.freeze(hasGun && attack !== 'DiveStrafe' ? [attack, 'DiveStrafe'] : [attack]),
    weapons,
    sourceRef: Object.freeze({
      url: `https://brokenarrowstats.com/unit/${unit}/`, build: 'steam-27085931',
      cost, baseCost, options, speedKmh, hp, ecmPct, stealth,
      // opticsM 沿用 9km 战场的固定翼窄带档位，吊舱不扩大地面视野。
      opticsM, highOpticsM, lowOpticsM: 4000, groundOpticsM: 0,
    }),
  });
}

export const TACTICAL_MISSION_PROFILES = Object.freeze({
  US_AV8B_NightAttack: profile({
    unit: 'av-8b-night-attack-160', baseCost: 60, slots: [[286, 25], [929, 30], [921, 20], [909, 0]],
    speedKmh: 540, opticsM: 2500, highOpticsM: 6000,
    taskFamily: 'close_suppression', subTitle: '近距压制 · 火箭覆盖',
    primary: HYDRA, secondary: GAU12, attack: 'RocketSalvo',
  }),
  US_AV8B_Plus: profile({
    unit: 'av-8b-harrier-ii-plus-288', baseCost: 60, slots: [[953, 30], [943, 50], [939, 50], [932, 0]],
    speedKmh: 540, opticsM: 2600, highOpticsM: 12000, designationPod: true,
    taskFamily: 'forward_precision', subTitle: '前沿精打 · 目标指示吊舱',
    primary: MAVERICK, secondary: GAU12, attack: 'StandoffMissile',
  }),
  US_F16block52: profile({
    unit: 'f-16c-fighting-falcon-285', baseCost: 110, slots: [[870, 60], [865, 60], [856, 35], [872, 0]],
    speedKmh: 810, opticsM: 2400, highOpticsM: 12000, afterburner: true,
    taskFamily: 'area_bombing', subTitle: '高速轰炸 · 拖线布弹',
    primary: SNAKE_EYE, secondary: M61, attack: 'BombingRun',
  }),
  US_F16block70: profile({
    unit: 'f-16v-viper-284', baseCost: 135, slots: [[848, 50], [843, 50], [841, 45], [852, 0], [1928, 20]],
    speedKmh: 810, opticsM: 2400, highOpticsM: 12000, ecmPct: 5, designationPod: true, afterburner: true,
    taskFamily: 'multi_point_strike', subTitle: '多点精投 · 目标指示吊舱',
    primary: LJDAM, secondary: M61, attack: 'BombingRun',
  }),
  US_FA18C: profile({
    unit: 'f-a-18c-hornet-291', baseCost: 175, slots: [[990, 0], [989, 50], [984, 50]],
    speedKmh: 810, opticsM: 2400, highOpticsM: 12000, ecmPct: 10, afterburner: true,
    taskFamily: 'heavy_rocket_support', subTitle: '重型火箭 · 高速压制',
    primary: ZUNI, secondary: HORNET_M61, attack: 'RocketSalvo',
  }),
  US_FA18D: profile({
    unit: 'f-a-18d-hornet-292', baseCost: 165, slots: [[1922, 20], [1016, 0], [1789, 90], [1791, 90]],
    speedKmh: 810, opticsM: 2400, highOpticsM: 12000, ecmPct: 10, designationPod: true, afterburner: true,
    taskFamily: 'heavy_precision_strike', subTitle: '重弹精投 · 目标指示吊舱',
    primary: heavyLJdam('fa18d_gbu55', 2 + 2, '1'), secondary: HORNET_M61, attack: 'BombingRun',
  }),
  US_F35A: profile({
    unit: 'f-35a-294', baseCost: 240, slots: [[1031, 20], [1036, 20]],
    speedKmh: 810, opticsM: 2400, highOpticsM: 12000, ecmPct: 20, afterburner: true,
    internalBay: true, stealth: 0.571, taskFamily: 'small_diameter_strike', subTitle: '内置弹舱 · 多点轻弹精投',
    primary: stormBreaker('f35a_gbu53', 4 + 4), secondary: GAU22, attack: 'BombingRun',
  }),
  US_F35B: profile({
    unit: 'f-35b-295', baseCost: 240, slots: [[1041, 15], [1044, 50]],
    speedKmh: 810, opticsM: 2400, highOpticsM: 12000, ecmPct: 20, afterburner: true,
    internalBay: true, stealth: 0.571, taskFamily: 'mixed_bay_strike', subTitle: '混合弹舱 · 轻重弹分配',
    primary: stormBreaker('f35b_gbu53', 3), secondary: heavyLJdam('f35b_gbu55', 1, '2'), attack: 'BombingRun',
  }),
  US_B52H: profile({
    unit: 'b-52h-stratofortress-300', baseCost: 100, slots: [[1086, 50], [1089, 200], [1925, 0]],
    speedKmh: 630, hp: 30, opticsM: 2400, highOpticsM: 6000, strategic: true, internalBay: true,
    taskFamily: 'carpet_bombing', subTitle: '内舱长线 · 翼下重弹',
    primary: ironBomb('b52h_mk82', 'Mk.82', 518, 45, false),
    secondary: ironBomb('b52h_mk84', 'Mk.84', 708, 9 + 9, true), attack: 'BombingRun',
  }),
  US_B2: profile({
    unit: 'b-2-spirit-299', baseCost: 200, slots: [[1079, 450]],
    speedKmh: 630, hp: 30, opticsM: 2400, highOpticsM: 6000, ecmPct: 20, stealth: 0.571,
    strategic: true, internalBay: true, taskFamily: 'deep_precision', subTitle: '内舱重弹 · 纵深多点精投',
    primary: gbu56('b2_gbu56', 705, 16), attack: 'BombingRun',
  }),
  US_F117: profile({
    unit: 'f-117-nighthawk-298', baseCost: 140, slots: [[1073, 100]],
    speedKmh: 540, opticsM: 2400, highOpticsM: 6000, ecmPct: 20, stealth: 0.571,
    strategic: true, internalBay: true, taskFamily: 'limited_precision', subTitle: '内舱双弹 · 要点精投',
    primary: gbu56('f117_gbu56', 291, 2), attack: 'BombingRun',
  }),
  US_F15EX: profile({
    unit: 'f-15ex-eagle-ii-289', baseCost: 170, slots: [[971, 90], [965, 100], [959, 45], [1901, 20]],
    speedKmh: 810, opticsM: 2400, highOpticsM: 12000, ecmPct: 15, designationPod: true, afterburner: true,
    taskFamily: 'mixed_strike', subTitle: '轻重精投 · 机炮补射',
    primary: bomb({ ...LJDAM.sourceRef, ammo: 9 }, {
      id: 'f15ex_gbu54', modelLabel: 'GBU-54', name: LJDAM.name, categoryLabel: LJDAM.categoryLabel,
      shortLabel: '轻弹精投', inputMode: 'multi_point', requiresLiveVision: true,
    }),
    secondary: gbu56('f15ex_gbu56', 291, 2, '2'), tertiary: m61('f15ex_m61', 94, '3'), attack: 'BombingRun',
  }),
  // 空空弹和反辐射弹保留在原机装配和整机报价内，只有当前战场允许的武器进入命令列表。
  US_F15C: profile({
    unit: 'f-15c-eagle-283', baseCost: 145, slots: [[824, 45], [831, 60], [834, 20]],
    speedKmh: 900, opticsM: 2400, highOpticsM: 12000, ecmPct: 5, afterburner: true,
    taskFamily: 'fast_strafe', subTitle: '高速机炮扫射 · 制空未开放',
    primary: m61('f15c_m61', 94, '1'), attack: 'DiveStrafe',
  }),
  US_F16CJ: profile({
    unit: 'f-16cj-286', baseCost: 205, slots: [[877, 45], [882, 80]],
    speedKmh: 810, opticsM: 2400, highOpticsM: 12000, ecmPct: 5, afterburner: true,
    taskFamily: 'limited_strafe', subTitle: '机炮支援 · 反辐射未开放',
    primary: m61('f16cj_m61', 51, '1'), attack: 'DiveStrafe',
  }),
  US_F22: profile({
    unit: 'f-22-raptor-297', baseCost: 275, slots: [[1065, 20], [1068, 50]],
    speedKmh: 900, opticsM: 2400, highOpticsM: 12000, ecmPct: 20, afterburner: true,
    internalBay: true, stealth: 0.571, taskFamily: 'mixed_bay_strafe', subTitle: '混合内舱精投 · 隐身未启用',
    primary: stormBreaker('f22_gbu53', 4), secondary: heavyLJdam('f22_gbu55', 1, '2'),
    tertiary: m61('f22_m61', 48, '3'), attack: 'BombingRun',
  }),
});

export const TACTICAL_DETAILS = Object.freeze(Object.fromEntries(
  Object.entries(TACTICAL_MISSION_PROFILES).map(([slug, mission]) => [slug, Object.freeze({
    ...mission.sourceRef, weapons: mission.weapons, subTitle: mission.subTitle,
    channel: 'plane', sourceBadge: '原站构型', tactical: true,
    // 详情卡现有三格优先给可下令的武器，余下位置再显示机型特性。
    capLabels: Object.freeze([
      ...(mission.weapons.length < 3 ? [mission.strategic ? '远程轰炸' : mission.afterburner ? '高速突防' : '近距支援'] : []),
      ...mission.weapons.map(w => w.shortLabel),
    ]),
    ...(mission.strategic ? {
      fuelArchetype: 'strategic_stealth_bomber',
      lowAltitudeM: 240, highAltitudeM: 440, minOrbitRadiusM: 220, maxOrbitRadiusM: 560,
    } : mission.afterburner ? {
      lowAltitudeM: 165, highAltitudeM: 340, minOrbitRadiusM: 150, maxOrbitRadiusM: 420,
    } : {}),
  })]),
));
