// SCAV-151：投送、战斗和动画共用的纯规则。坐标以米计，时间以秒计。
import {
  GLOBAL_BALANCE_SCALES, WEAPON_BLAST_BASE_BY_ID, balanceScale, deriveVehicleCombatStats,
} from './数值基底与倍率规范.mjs';

export const SPECIAL_UNIT_CONTRACT_VERSION = 'special-unit-contract-v1';
export const SPECIAL_UNIT_SLUGS = Object.freeze({ ZHONGYA_04_FLAME: 'SP_ZHONGYA_04_FLAME' });
const ZY04 = SPECIAL_UNIT_SLUGS.ZHONGYA_04_FLAME;
const dimensions = Object.freeze({ wid: 3.16, hei: 4.4, len: 3.17 });
// 避免多次叠加固定步长后，在理论切换帧仍差一个浮点尾数。
const TIME_EPS = 1e-9;

export const SPECIAL_ANIM_CLIPS = Object.freeze({
  IDLE: '待机', PATROL: '四足巡逻', ALERT_DEPLOY: '警备展开', DUAL_PULSE: '双侧脉冲',
  WAKEUP: '休眠唤醒', ANTENNA_SCAN: '天线扫描', HOP_CHECK: '弹跳自检', EXPLODE_VIEW: '分解展示',
});

export const SPECIAL_UNIT_META = Object.freeze({
  [ZY04]: Object.freeze({
    slug: ZY04,
    modelUrl: '/public/assets/special-units/ZHONGYA-04-flame.glb',
    portraitUrl: '/public/assets/special-units/portraits/SP_ZHONGYA_04_FLAME.webp',
    flameNozzleHint: '火焰外饰',
    dimensions,
    clips: Object.freeze(Object.values(SPECIAL_ANIM_CLIPS)),
  }),
});

// ZHONGYA-04 主动攻击技能表（对齐 A-10C 2×2 攻击面板，第 4 槽固定保留 [K] 强制攻地）
export const SPECIAL_UNIT_ACTIVE_SKILLS = Object.freeze([
  Object.freeze({
    id: 'zy04_napalm_sweep',
    hotkey: '1',
    name: '凝油扫射',
    shortLabel: '凝油扫射',
    categoryLabel: '扇形拖线扫射',
    actionCmd: 'zy04_sweep',
    inputMode: 'drag_line',
    isSpecialSkill: true,
    minRangeM: 2,
    maxRangeM: 28,
    splashInnerM: 3.0,
    splashOuterM: 6.5,
    cooldownSec: 8,
    durationSec: 2.6,
    heatCost: 20,
    ammo: 1,
    maxAmmo: 1,
  }),
  Object.freeze({
    id: 'zy04_fire_wall',
    hotkey: '2',
    name: '封路火墙',
    shortLabel: '封路火墙',
    categoryLabel: '横向阻断火带',
    actionCmd: 'zy04_firewall',
    inputMode: 'drag_line',
    isSpecialSkill: true,
    minRangeM: 3,
    maxRangeM: 32,
    splashInnerM: 3.4,
    splashOuterM: 7.2,
    cooldownSec: 14,
    durationSec: 1.4,
    patchCount: 5,
    patchRadiusM: 3.5,
    patchDurationSec: 8.5,
    patchDps: 0.85,
    heatCost: 45,
    ammo: 1,
    maxAmmo: 1,
  }),
  Object.freeze({
    id: 'zy04_high_pressure_burst',
    hotkey: '3',
    name: '高压点喷',
    shortLabel: '高压点喷',
    categoryLabel: '远距爆燃液柱',
    actionCmd: 'zy04_burst',
    inputMode: 'point_target',
    isSpecialSkill: true,
    minRangeM: 4,
    maxRangeM: 38,
    splashInnerM: 3.5,
    splashOuterM: 7.5,
    cooldownSec: 10,
    durationSec: 0.9,
    damage: 5.5,
    edgeMultiplier: 0.35,
    heatCost: 30,
    ammo: 1,
    maxAmmo: 1,
  }),
]);

export function isSpecialUnitSlug(slugOrRec) {
  const slug = typeof slugOrRec === 'string' ? slugOrRec : slugOrRec?.slug ?? slugOrRec?.id;
  return slug === ZY04 || slug === 'special:' + ZY04;
}

export const SPECIAL_UNIT_RUNTIME_CAPS = Object.freeze({
  maxActivePerField: 6,
  lodFullAnimDistM: 180, lodHalfRateDistM: 350, lodFrozenDistM: 520,
  halfRateIntervalSec: 1 / 15, farRateIntervalSec: 1 / 6,
});

// 距离触及分界时进入较远一档。仅限骨骼采样，战斗与生命周期仍按仿真步长推进。
export function resolveSpecialAnimUpdateInterval(distM, caps = SPECIAL_UNIT_RUNTIME_CAPS) {
  if (distM < caps.lodFullAnimDistM) return 0;
  if (distM < caps.lodHalfRateDistM) return caps.halfRateIntervalSec;
  if (distM < caps.lodFrozenDistM) return caps.farRateIntervalSec;
  return Infinity;
}

export const SPECIAL_AIRLIFT_SLING_PROFILE = Object.freeze({
  rigKind: 'compact_single_hook', harnessType: 'COMPACT_BOT_CRADLE',
  dimensions, massTons: 14.5, weightClass: 'heavy',
  frontZ: 1.42, rearZ: -1.42, halfWidth: 1.52,
  chassisAnchorY: 2.95, turretClearY: 4.46, slingAttachY: 4.02,
  pendantMinM: 2.0, pendantMaxM: 4.2, unhookBounceClearanceM: 0.22,
  wakeupSec: 1.85, selfCheckSec: 1.45,
  allowedRotorTiers: Object.freeze(['ch47', 'ch53', 'v22']),
});

const locomotion = Object.freeze({
  maxSpeedMps: 5.0, turnRateRadPerSec: 1.05, turnAccelRadPerSec2: 2.2, accelMps2: 2.6, decelMps2: 4.0,
  gaitNominalSpeedMps: 6.8, gaitScaleMin: 0.42, gaitScaleMax: 0.82,
});

// 保留载具通用生存字段，连续伤害保留浮点精度，由结算端乘以实际作用时长。
export function deriveSpecialUnitCombatProfile(slug = ZY04, scales = GLOBAL_BALANCE_SCALES) {
  if (!isSpecialUnitSlug(slug)) throw new RangeError('未登记的特殊战备型号');
  const flame = WEAPON_BLAST_BASE_BY_ID.zy04_flamethrower;
  const patch = flame.residualFire;
  const blast = WEAPON_BLAST_BASE_BY_ID.zy04_fuel_cookoff;
  const damage = balanceScale(scales, 'damageScale');
  const radius = balanceScale(scales, 'splashRadiusScale');
  const time = balanceScale(scales, 'combatTimeScale');
  const coneHalfAngleRad = flame.coneHalfAngleDeg * Math.PI / 180;
  return Object.freeze({
    slug: ZY04,
    ...deriveVehicleCombatStats({}, { slug: ZY04, archetype: 'special_bot' }, scales),
    collisionRadiusM: 2.05, halfWidthM: 1.58, halfLengthM: 1.59, heightM: dimensions.hei,
    visionRangeM: 42 * balanceScale(scales, 'closeCombatRangeScale'),
    locomotion,
    flamethrower: Object.freeze({
      weaponId: 'zy04_flamethrower',
      rangeM: flame.groundRangeM * balanceScale(scales, 'closeCombatRangeScale'),
      minRangeM: flame.minRangeM, coneHalfAngleDeg: flame.coneHalfAngleDeg,
      coneHalfAngleRad, cosHalfAngle: Math.cos(coneHalfAngleRad),
      directDps: flame.damage * damage, tickIntervalSec: flame.tickIntervalSec,
      igniteDurationSec: flame.igniteDurationSec * time, burnDps: flame.burnDps * damage,
      slowFactor: flame.slowFactor, flinchSec: flame.flinchSec, friendlyFire: false, heat: flame.heat,
    }),
    residualFire: Object.freeze({
      ...patch, radiusM: patch.radiusM * radius, durationSec: patch.durationSec * time,
      dps: patch.dps * damage, friendlyFire: false,
    }),
    cookOff: Object.freeze({
      enabled: true, weaponId: 'zy04_fuel_cookoff', damage: blast.damage * damage,
      splashInnerM: blast.splashInnerM * radius, splashOuterM: blast.splashOuterM * radius,
      edgeMultiplier: blast.edgeMultiplier, residualPatchCount: blast.residualPatchCount, friendlyFire: false,
    }),
  });
}

export function isPointInFlameCone(originX, originZ, yawRad, targetX, targetZ, rangeM, cosHalfAngle, minRangeM = 0) {
  const dx = targetX - originX, dz = targetZ - originZ;
  const distSq = dx * dx + dz * dz;
  if (distSq === 0 || distSq < minRangeM * minRangeM || distSq > rangeM * rangeM) return false;
  // 与吊具及尸群碰撞共用前向：零偏航指向 +Z，正偏航转向 +X。
  const forward = dx * Math.sin(yawRad) + dz * Math.cos(yawRad);
  return forward >= Math.sqrt(distSq) * cosHalfAngle;
}

// 返回步末是否允许开火。持续按住扳机也须散热到恢复线，且最短锁定时间必须已满。
export function stepFlameHeat(state, firing, dt, heatProfile = WEAPON_BLAST_BASE_BY_ID.zy04_flamethrower.heat) {
  const seconds = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  state.lockTimerSec = state.lockTimerSec > seconds + TIME_EPS ? state.lockTimerSec - seconds : 0;
  if (firing && !state.overheated && state.lockTimerSec === 0) {
    state.heat = Math.min(heatProfile.maxHeat, state.heat + seconds * heatProfile.heatPerSec);
    if (state.heat >= heatProfile.maxHeat) {
      state.overheated = true;
      state.lockTimerSec = heatProfile.overheatLockSec;
    }
  } else {
    state.heat = Math.max(0, state.heat - seconds * heatProfile.coolPerSec);
    if (state.heat <= heatProfile.resumeHeat && state.lockTimerSec === 0) state.overheated = false;
  }
  return !state.overheated && state.lockTimerSec === 0;
}

export function computeGaitTimeScale(speedMps, profile = locomotion) {
  const stride = Math.abs(speedMps) / profile.gaitNominalSpeedMps;
  return Math.max(profile.gaitScaleMin, Math.min(profile.gaitScaleMax, stride));
}

export const SPECIAL_UNIT_LIFECYCLE = Object.freeze({
  AIRLIFT_SLUNG: 'AIRLIFT_SLUNG', LANDING_WAKE: 'LANDING_WAKE', SELF_CHECK: 'SELF_CHECK',
  IDLE: 'IDLE', SCANNING: 'SCANNING', MOVING: 'MOVING', ENGAGING: 'ENGAGING',
  OVERHEAT_VENT: 'OVERHEAT_VENT', DEAD: 'DEAD',
});
const L = SPECIAL_UNIT_LIFECYCLE;
const C = SPECIAL_ANIM_CLIPS;
const { wakeupSec, selfCheckSec } = SPECIAL_AIRLIFT_SLING_PROFILE;
const IDLE_SEC = 4.5, SCAN_SEC = 3.2, PULSE_SEC = 0.65;

// 分解展示仅供武器库使用。阵亡停播，模型倒伏由表现层处理。
function applyAnimation(state, lifecycle, age, speedMps, pulseTrigger) {
  const changed = state.lifecycle !== lifecycle;
  state.lifecycle = lifecycle;
  state.stateAgeSec = age;
  state.canCommand = lifecycle !== L.DEAD && lifecycle !== L.AIRLIFT_SLUNG && lifecycle !== L.LANDING_WAKE;
  state.flameActive = lifecycle === L.ENGAGING;
  state.blendSec = 0.32;
  state.loop = true;
  state.timeScale = 0.58;
  switch (lifecycle) {
    case L.DEAD:
      state.clipName = null;
      state.loop = false;
      state.timeScale = state.blendSec = 0;
      break;
    case L.AIRLIFT_SLUNG:
      state.clipName = C.IDLE;
      state.timeScale = 0.18;
      break;
    case L.LANDING_WAKE:
      state.clipName = C.WAKEUP;
      state.loop = false;
      state.timeScale = 0.72;
      break;
    case L.SELF_CHECK:
      state.clipName = C.HOP_CHECK;
      state.loop = false;
      state.timeScale = 0.70;
      break;
    case L.SCANNING:
      state.clipName = C.ANTENNA_SCAN;
      state.loop = false;
      state.timeScale = 0.68;
      break;
    case L.MOVING:
      state.clipName = C.PATROL;
      state.timeScale = computeGaitTimeScale(speedMps);
      break;
    case L.ENGAGING:
      if (changed) state.pulseUntilSec = PULSE_SEC;
      if (pulseTrigger) state.pulseUntilSec = age + PULSE_SEC;
      state.clipName = age + TIME_EPS < state.pulseUntilSec ? C.DUAL_PULSE : C.ALERT_DEPLOY;
      state.loop = state.clipName === C.ALERT_DEPLOY;
      state.timeScale = state.clipName === C.DUAL_PULSE ? 0.68 : 0.65;
      break;
    case L.OVERHEAT_VENT:
      state.clipName = C.DUAL_PULSE;
      state.timeScale = 0.42;
      break;
    default:
      state.clipName = C.IDLE;
      state.timeScale = 0.58;
  }
  return state;
}

export function createSpecialAnimState(initialLifecycle = L.IDLE) {
  if (!Object.hasOwn(L, initialLifecycle)) throw new RangeError('未知的特殊战备生命周期');
  return applyAnimation({ pulseUntilSec: 0 }, initialLifecycle, 0, 0, false);
}

// 原地复用；需要保留旧帧时可传入状态浅拷贝。跨阶段保留本步剩余时间。
export function stepSpecialAnimState(state, input, dt) {
  const { alive = true, slung, justLanded, speedMps = 0, firing, overheated, hasTarget, moving, pulseTrigger } = input;
  const walking = moving || Math.abs(speedMps) > 0.25;
  let seconds = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  let phase = state.lifecycle;
  if (!alive || phase === L.DEAD) phase = L.DEAD;
  else if (slung) phase = L.AIRLIFT_SLUNG;
  else if (justLanded) phase = L.LANDING_WAKE;
  let age = phase === state.lifecycle && !justLanded ? state.stateAgeSec + seconds : seconds;
  if (phase === L.DEAD || phase === L.AIRLIFT_SLUNG) return applyAnimation(state, phase, age);
  if (phase === L.LANDING_WAKE) {
    if (age + TIME_EPS < wakeupSec) return applyAnimation(state, phase, age);
    phase = L.SELF_CHECK;
    seconds = age = Math.max(0, age - wakeupSec);
  }
  if (phase === L.SELF_CHECK && !walking && !firing) {
    if (age + TIME_EPS < selfCheckSec) return applyAnimation(state, phase, age);
    phase = L.IDLE;
    age = Math.max(0, age - selfCheckSec);
  }

  let work;
  if (firing && !overheated) work = L.ENGAGING;
  else if (walking) work = L.MOVING;
  else if (overheated) work = L.OVERHEAT_VENT;
  if (work) return applyAnimation(state, work, phase === work ? age : seconds, speedMps, pulseTrigger);

  // 锁定目标时保持待命，不主动扫视或点火。
  if (hasTarget) return applyAnimation(state, L.IDLE, phase === L.IDLE ? age : seconds);
  if (phase === L.SCANNING) {
    if (age + TIME_EPS < SCAN_SEC) return applyAnimation(state, phase, age);
    age = Math.max(0, age - SCAN_SEC);
  } else if (phase !== L.IDLE) age = seconds;
  const cycleSec = IDLE_SEC + SCAN_SEC;
  if (age + TIME_EPS >= cycleSec) age = Math.max(0, age - Math.floor((age + TIME_EPS) / cycleSec) * cycleSec);
  return age + TIME_EPS < IDLE_SEC
    ? applyAnimation(state, L.IDLE, age)
    : applyAnimation(state, L.SCANNING, Math.max(0, age - IDLE_SEC));
}
