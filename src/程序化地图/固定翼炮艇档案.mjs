// Broken Arrow Stats，steam-27085931，https://brokenarrowstats.com/unit/ac-130-301/
// 默认 Ghostrider 为机身 2071，Spooky II 为 2072。射程按页面米制读数，弹量按该机实际挂载。
// 单位库存、弹匣和冷却由侧射工厂分别创建。预热和详情直接读取这些只读条目。
function gun(source, card) {
  return Object.freeze({
    canTargetGround: true, canTargetAir: false, gravityScale: 0,
    ammo: source.rounds, maxAmmo: source.rounds, sourceRef: Object.freeze(source),
    salvoCount: source.burst ? Math.round((source.burst[0] + source.burst[1]) / 2) : 1,
    kind: 'autocannon', inputMode: 'side_hold', explosionTier: 'light', tracerColor: 'red',
    ...card,
  });
}

const heavy = {
  id: 'm102_105', weaponId: 'm256_he', caliberMm: 105, name: 'M102 105mm', modelLabel: '105 mm',
  categoryLabel: '榴弹炮', shortLabel: '重炮单发', kind: 'howitzer',
  actionCmd: 'sideShell', inputMode: 'side_point', explosionTier: 'medium', tracerColor: 'yellow',
  fireAudioKey: 'SFX_GENERIC_105mm_GenericUS', impactAudioKey: 'SFX_Expl_ROUND_SHELL_OBUS_80-105',
};
const shell = { ammoId: 57, groundRangeM: 1600, damage: 11, pen: 105, rounds: 100, reload: Object.freeze([6, 8]) };

// J 型沿用已验收的扇角、组内节拍、弹速和同级爆破参数。
const ghostrider = Object.freeze([
  gun({
    ammoId: 74, groundRangeM: 1600, damage: 3, pen: 30, rounds: 1000,
    burst: Object.freeze([4, 8]), pause: Object.freeze([1, 2]),
  }, {
    id: 'bushmaster_30', weaponId: 'ifv_ac', caliberMm: 30, name: 'Bushmaster II 30mm', modelLabel: '30 mm',
    categoryLabel: '机炮', shortLabel: '机炮压制', hotkey: '1', actionCmd: 'sideBurst',
    shotInterval: 0.16, halfArc: 48, projectileSpeedMps: 1010,
    fireAudioKey: 'SFX_VEH_AUTOCANNON_30mm_Bushmaster2_US', impactAudioKey: 'SFX_Explosion_30mm_RadioFuse',
  }),
  gun(shell, { ...heavy, hotkey: '2', halfArc: 31, projectileSpeedMps: 490 }),
]);

// U 型炮位 102、103、104，武器 82、80、81。25 mm 的额定弹匣大于整机备弹，不额外补弹。
const spooky = Object.freeze([
  gun({
    ammoId: 56, groundRangeM: 1600, damage: 2.5, pen: 25, rounds: 300,
    burst: Object.freeze([10, 25]), pause: Object.freeze([1, 2]), shotInterval: 0.4,
    projectileSpeedMps: 600, splashOuterM: 7.5,
  }, {
    id: 'gau12_25', weaponId: 'ifv_ac', caliberMm: 25, name: 'GAU-12 25mm', modelLabel: '25 mm',
    categoryLabel: '机炮', shortLabel: '机炮扫射', hotkey: '1', actionCmd: 'sideBurst', halfArc: 45,
    fireAudioKey: 'SFX_AIR_AAG_25mm_GAU12_US', impactAudioKey: 'SFX_Explosion_20-30mm_SupFAST_HE',
  }),
  gun({
    ammoId: 55, groundRangeM: 1600, damage: 4, pen: 40, rounds: 256,
    magazineSize: 8, pause: Object.freeze([0.6, 0.6]), reload: Object.freeze([1, 2]),
    projectileSpeedMps: 600, splashOuterM: 12,
  }, {
    id: 'bofors_40', weaponId: 'ifv_ac', caliberMm: 40, name: 'Bofors 40mm', modelLabel: '40 mm',
    categoryLabel: '速射炮', shortLabel: '速射压制', hotkey: '2', actionCmd: 'sideBofors', halfArc: 45,
    fireAudioKey: 'SFX_AIR_AUTOCANNON_40mm_Bofors_US', impactAudioKey: 'SFX_Expl_ROUND_ROCKET_40-60',
  }),
  gun({ ...shell, projectileSpeedMps: 500, splashOuterM: 25 }, { ...heavy, hotkey: '3', halfArc: 45 }),
]);

export const GUNSHIP_GUNS = Object.freeze({
  US_AC130_Base: ghostrider, US_AC130J: ghostrider, US_AC130U: spooky,
});
export const isGunshipSlug = slug => Object.hasOwn(GUNSHIP_GUNS, slug);

// V3 生产网格的左舷炮口，+X 向左，+Z 向前。Base 旧机体的炮位和桨毂与 J 有偏移。
// 前四项为轴心与管长，后两项为表现用的后坐行程及回位时间。无动件时也由同一轴心推导炮口。
function mount(x, y, z, length, recoil, duration) {
  return Object.freeze({ x, y, z, length, recoil, duration });
}
const rear = mount(2.02, 1.765, -2.036, 2.88, .39, .59);
export const GUNSHIP_MOUNTS = Object.freeze({
  US_AC130J: Object.freeze({ bushmaster_30: mount(2.04, 1.60, 7.42, 1.94, .123, .145), m102_105: rear }),
  US_AC130_Base: Object.freeze({
    bushmaster_30: mount(2.04, 1.60, 5.477, 1.97, .123, .145),
    m102_105: mount(2.34, 1.82, -4.965, 1.92, .39, .59),
  }),
  US_AC130U: Object.freeze({
    gau12_25: mount(2.39, 1.59, 7.42, .82, .067, .13),
    bofors_40: mount(2.07, 1.70, -.61, 1.36, .16, .29),
    m102_105: mount(2.02, 1.765, -2.036, 1.59, .32, .59),
  }),
});
