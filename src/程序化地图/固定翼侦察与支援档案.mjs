/**
 * 固定翼注册表、武器库详情与经济共用的原值。这里只保存数据，派生统一由数值基底执行。
 * Broken Arrow Stats · steam-27085931。groundOpticsM 保留原站地面光学，
 * opticsM 延用 9km 战场的侦察档位，经 opticsScale 和迷雾原型派生高低空半径。
 */

const NO_WEAPONS = Object.freeze([]);
const AGM114M = Object.freeze({
  groundRangeM: 1900, minRangeM: 700, damage: 18, pen: 90,
  aimTimeSec: 1, salvoIntervalSec: Object.freeze([6, 8]),
});

// 原站未列弹速与爆炸范围，沿用现有 MQ-9 的弹道和声画表现。各机独立分配弹药。
function hellfire(id, aircraft, ammo, sourceRef = AGM114M) {
  const modelLabel = sourceRef === AGM114M ? 'AGM-114M' : 'AGM-114';
  return Object.freeze([Object.freeze({
    id, name: `${aircraft} ${modelLabel} 察打导弹`, modelLabel, sourceRef,
    categoryLabel: '视野锁定导弹', shortLabel: '点选精打', hotkey: '1',
    kind: 'agm', actionCmd: 'missile', inputMode: 'point_target',
    canTargetAir: false, canTargetGround: true, requiresLiveVision: true,
    ammo, maxAmmo: ammo, salvoCount: 1, burstAxisLenM: 0,
    projectileSpeedMps: 290, boostAccelSec: 0.9, gravityScale: 0,
    splashInnerM: 5, splashOuterM: 14, edgeMultiplier: 0.25,
    cooldownSec: sourceRef.salvoIntervalSec?.[0] ?? 0.48,
    fireAudioKey: 'SFX_GENERIC_ATGM_Missile_US',
    impactAudioKey: 'SFX_Expl_MISSILE_AA-A2A-A2G_Medium',
    explosionTier: 'medium',
  })]);
}

function uav({ unit, cost, speedKmh, groundOpticsM, opticsM, extra = {},
  taskFamily, missionProfile, subTitle, supportsPatrol = false, retainReconOnWinchester = false, weapons = NO_WEAPONS }) {
  const reconOnly = weapons.length === 0;
  return Object.freeze({
    taskFamily, subTitle, reconOnly, supportsPatrol, retainReconOnWinchester, weapons,
    missionProfile: Object.freeze(missionProfile),
    attackBehaviors: Object.freeze(reconOnly ? ['ReconMark'] : ['ReconMark', 'StandoffMissile']),
    sourceRef: Object.freeze({
      url: `https://brokenarrowstats.com/unit/${unit}/`,
      cost, speedKmh, groundOpticsM, opticsM, hp: 10, ...extra,
    }),
  });
}

export const UAV_MISSION_PROFILES = Object.freeze({
  US_RQ7: uav({
    unit: 'rq-7-shadow-447', cost: 50, speedKmh: 200, groundOpticsM: 2000, opticsM: 2400,
    taskFamily: 'tactical_recon', missionProfile: ['tactical_recon'],
    subTitle: '近线侦察 · 无武装',
  }),
  US_RQ4B: uav({
    unit: 'rq-4-global-hawk-264', cost: 150, speedKmh: 450, groundOpticsM: 5500, opticsM: 4800,
    taskFamily: 'wide_area_recon', missionProfile: ['wide_area_recon'],
    subTitle: '高空广域侦察 · 无武装',
  }),
  US_MQ1B: uav({
    unit: 'mq-1-predator-362', cost: 85, speedKmh: 200, groundOpticsM: 4000, opticsM: 3400,
    taskFamily: 'light_precision_strike', missionProfile: ['tactical_recon', 'precision_missile'],
    subTitle: '轻型察打 · 视野锁定', retainReconOnWinchester: true, weapons: hellfire('mq1b_agm114m', 'MQ-1B', 2),
  }),
  US_MQ1C: uav({
    unit: 'mq-1c-gray-eagle-363', cost: 110, speedKmh: 200, groundOpticsM: 4500, opticsM: 3600,
    taskFamily: 'armed_patrol', missionProfile: ['armed_patrol', 'precision_missile'],
    subTitle: '武装巡逻 · 视野锁定', supportsPatrol: true, retainReconOnWinchester: true,
    weapons: hellfire('mq1c_agm114m', 'MQ-1C', 4),
  }),
  US_MQ9: uav({
    // 默认双 GBU-54 换装项目首批四枚 Hellfire，保留首批导弹基底与电抗配置。
    unit: 'mq-9-reaper-103', cost: 110 - 10 + 20, speedKmh: 270, groundOpticsM: 4500, opticsM: 3800,
    extra: { ecmPct: 12 }, taskFamily: 'persistent_uav_recon',
    missionProfile: ['persistent_recon', 'precision_missile'], subTitle: '持续察打 · 视野锁定',
    weapons: hellfire('mq9_agm114', 'MQ-9', 4, Object.freeze({
      groundRangeM: 1400, minRangeM: 280, damage: 18, pen: 700, projectileSpeedMps: 290,
    })),
  }),
  US_RQ170: uav({
    // 低可探测仅保留原值。航线侦察沿用实际光电视野，无武装。
    unit: 'rq-170-sentinel-395', cost: 180, speedKmh: 540, groundOpticsM: 4500, opticsM: 4200,
    extra: { stealth: 2.0 }, taskFamily: 'route_recon', missionProfile: ['single_sweep'], subTitle: '单次航线侦察 · 无武装',
  }),
});

// 无武装机不继承原型的对地火力评分。五型运输与服务机的实际订单仍由支援系统计价。
const NO_STRIKE = Object.freeze({ weapons: NO_WEAPONS, caps: Object.freeze([]) });
function support(subTitle) {
  return Object.freeze({ ...NO_STRIKE, subTitle, fuelArchetype: 'heavy_support_ew' });
}

export const RECON_AND_SUPPORT_DETAILS = Object.freeze({
  ...Object.fromEntries(Object.entries(UAV_MISSION_PROFILES).map(([slug, mission]) => [slug, Object.freeze({
    ...mission.sourceRef, subTitle: mission.subTitle, sourceBadge: '原站精校',
    fuelArchetype: 'fixed_wing_uav', weapons: mission.weapons,
    ...(mission.reconOnly ? NO_STRIKE : {}),
  })])),
  US_C17_GLOBEMASTER: support('战略空投 · 运输支援'),
  US_C130_SuperHercules: support('多载荷空投 · 运输支援'),
  US_KC130_HarvestHawk: support('前线补给 · 地面整备'),
  US_MC130H: support('特战投送 · 侦察车空投'),
  US_EA6B_Prowler: support('电子战支援 · 宏观态势'),
});
