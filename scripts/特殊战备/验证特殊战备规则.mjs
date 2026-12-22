// 从仓内清单和 129 车元数据校验纯规则，无需启动主服务或加载模型。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import {
  GLOBAL_BALANCE_SCALES, WEAPON_BLAST_BASE_BY_ID, deriveVehicleCombatStats, deriveVehicleDetailSpec,
} from '../../src/程序化地图/数值基底与倍率规范.mjs';
import {
  SPECIAL_UNIT_CONTRACT_VERSION, SPECIAL_UNIT_SLUGS, SPECIAL_UNIT_META, SPECIAL_UNIT_RUNTIME_CAPS,
  SPECIAL_ANIM_CLIPS as C, SPECIAL_UNIT_LIFECYCLE as L, SPECIAL_AIRLIFT_SLING_PROFILE as sling,
  isSpecialUnitSlug, resolveSpecialAnimUpdateInterval, deriveSpecialUnitCombatProfile,
  createSpecialAnimState, stepSpecialAnimState, isPointInFlameCone, stepFlameHeat, computeGaitTimeScale,
} from '../../src/程序化地图/特殊战备契约.mjs';

const slug = 'SP_ZHONGYA_04_FLAME';
const base = deriveSpecialUnitCombatProfile();
const custom = { hpScale: 2, damageScale: 1.5, closeCombatRangeScale: 1.2, splashRadiusScale: 1.5, combatTimeScale: 0.5 };
const scaled = deriveSpecialUnitCombatProfile(slug, custom);
const assets = new URL('../../public/assets/', import.meta.url);
const readJson = url => JSON.parse(readFileSync(url, 'utf8'));

function frozenTree(value) {
  if (!value || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value), JSON.stringify(value));
  for (const child of Object.values(value)) frozenTree(child);
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, actual + ' 应接近 ' + expected);
}

test('版本、单位身份、资源路径、尺寸和八段动画与清单一致，所有配置递归冻结', () => {
  assert.equal(SPECIAL_UNIT_CONTRACT_VERSION, 'special-unit-contract-v1');
  assert.deepEqual(SPECIAL_UNIT_SLUGS, { ZHONGYA_04_FLAME: slug });
  const unit = readJson(new URL('special-units/manifest.json', assets)).units.find(u => u.slug === slug);
  assert.ok(unit);
  for (const value of [slug, unit, { slug }, { id: unit.id }]) assert.equal(isSpecialUnitSlug(value), true);
  for (const value of [null, undefined, 'US_A10', 'SP_UNKNOWN', { channel: 'special' }, 'constructor']) {
    assert.equal(isSpecialUnitSlug(value), false);
  }
  assert.throws(() => deriveSpecialUnitCombatProfile('US_A10'), RangeError);
  const meta = SPECIAL_UNIT_META[slug];
  for (const key of ['slug', 'modelUrl', 'portraitUrl', 'flameNozzleHint', 'dimensions', 'clips']) {
    assert.deepEqual(meta[key], unit[key], key);
  }
  assert.deepEqual(C, {
    IDLE: '待机', PATROL: '四足巡逻', ALERT_DEPLOY: '警备展开', DUAL_PULSE: '双侧脉冲',
    WAKEUP: '休眠唤醒', ANTENNA_SCAN: '天线扫描', HOP_CHECK: '弹跳自检', EXPLODE_VIEW: '分解展示',
  });
  assert.deepEqual(Object.values(C), unit.clips);
  assert.equal(meta.flameNozzleHint, '火焰外饰');
  assert.deepEqual(meta.dimensions, { wid: 1.15, hei: 1.6, len: 1.16 });
  assert.deepEqual(Object.values(L), [
    'AIRLIFT_SLUNG', 'LANDING_WAKE', 'SELF_CHECK', 'IDLE', 'SCANNING', 'MOVING', 'ENGAGING', 'OVERHEAT_VENT', 'DEAD',
  ]);
  for (const item of [SPECIAL_UNIT_SLUGS, SPECIAL_UNIT_META, SPECIAL_UNIT_RUNTIME_CAPS, C, L, sling, base, scaled,
    WEAPON_BLAST_BASE_BY_ID.zy04_flamethrower, WEAPON_BLAST_BASE_BY_ID.zy04_fuel_cookoff]) frozenTree(item);
});

test('轻型单钩吊具、同场上限和四档骨骼采样边界', () => {
  assert.deepEqual(sling, {
    rigKind: 'compact_single_hook', harnessType: 'COMPACT_BOT_CRADLE', dimensions: SPECIAL_UNIT_META[slug].dimensions,
    massTons: 1.4, weightClass: 'ultralight', frontZ: 0.52, rearZ: -0.52, halfWidth: 0.56,
    chassisAnchorY: 1.12, turretClearY: 1.62, slingAttachY: 1.48, pendantMinM: 2.1, pendantMaxM: 3.6,
    unhookBounceClearanceM: 0.12, wakeupSec: 1.35, selfCheckSec: 1.05, allowedRotorTiers: ['ch47', 'ch53', 'v22'],
  });
  assert.equal(SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField, 6);
  for (const [distance, interval] of [[0, 0], [179.99, 0], [180, 1 / 15], [349.99, 1 / 15],
    [350, 1 / 6], [519.99, 1 / 6], [520, Infinity], [1000, Infinity]]) {
    assert.equal(resolveSpecialAnimUpdateInterval(distance), interval);
  }
  assert.equal(resolveSpecialAnimUpdateInterval(100, { ...SPECIAL_UNIT_RUNTIME_CAPS, lodFullAnimDistM: 50 }), 1 / 15);
});

test('生存、机动和双联喷火器基底，三类伤害均关闭友伤', () => {
  assert.deepEqual(base, deriveSpecialUnitCombatProfile(slug, GLOBAL_BALANCE_SCALES));
  assert.deepEqual([base.maxHp, base.smokeHp, base.fireHp], [12, 6.6, 3]);
  assert.deepEqual([base.collisionRadiusM, base.halfWidthM, base.halfLengthM, base.heightM], [0.85, 0.58, 0.58, 1.6]);
  assert.deepEqual(base.locomotion, {
    maxSpeedMps: 11.5, turnRateRadPerSec: 3.2, accelMps2: 8, decelMps2: 11,
    gaitNominalSpeedMps: 6.5, gaitScaleMin: 0.65, gaitScaleMax: 1.65,
  });
  const rad = 28 * Math.PI / 180;
  assert.deepEqual(base.flamethrower, {
    weaponId: 'zy04_flamethrower', rangeM: 28, minRangeM: 1, coneHalfAngleDeg: 28,
    coneHalfAngleRad: rad, cosHalfAngle: Math.cos(rad), directDps: 1.65, tickIntervalSec: 0.1,
    igniteDurationSec: 3.5, burnDps: 0.45, slowFactor: 0.55, flinchSec: 0.45, friendlyFire: false,
    heat: { maxHeat: 100, heatPerSec: 22, coolPerSec: 28, resumeHeat: 35, overheatLockSec: 1.6 },
  });
  assert.deepEqual(base.residualFire, {
    spawnIntervalSec: 0.35, maxPatchesPerUnit: 8, maxGlobalPatches: 48, radiusM: 3.2,
    durationSec: 5, dps: 0.55, slowFactor: 0.65, friendlyFire: false,
  });
  assert.deepEqual(base.cookOff, {
    enabled: true, weaponId: 'zy04_fuel_cookoff', damage: 6, splashInnerM: 4, splashOuterM: 9.5,
    edgeMultiplier: 0.3, residualPatchCount: 3, friendlyFire: false,
  });
  for (const profile of [base, scaled]) {
    assert.equal(profile.usesFuelConstraint, false);
    assert.equal(profile.canTrackedCrush, false);
    for (const w of [profile.flamethrower, profile.residualFire, profile.cookOff]) assert.equal(w.friendlyFire, false);
  }
});

test('五项倍率独立生效，兼容部分覆盖、零值和非法值回退', () => {
  assert.deepEqual([scaled.maxHp, scaled.smokeHp, scaled.fireHp], [24, 13.2, 6]);
  const { flamethrower: f, residualFire: r, cookOff: c } = scaled;
  near(f.rangeM, 33.6);
  near(f.directDps, 2.475);
  near(f.igniteDurationSec, 1.75);
  near(f.burnDps, 0.675);
  near(r.radiusM, 4.8);
  near(r.durationSec, 2.5);
  near(r.dps, 0.825);
  assert.deepEqual([c.damage, c.splashInnerM, c.splashOuterM], [9, 6, 14.25]);
  assert.deepEqual(deriveSpecialUnitCombatProfile(slug, { weaponRangeScale: 4, damageScale: NaN }), base);
  const zero = deriveSpecialUnitCombatProfile(slug, { damageScale: 0, closeCombatRangeScale: -1, hpScale: 0 });
  assert.deepEqual([zero.maxHp, zero.flamethrower.rangeM, zero.flamethrower.directDps, zero.residualFire.dps,
    zero.cookOff.damage], [0, 0, 0, 0, 0]);
});

test('吊运、唤醒、自检、巡逻、点火、泄压与阵亡优先级，状态对象原地复用', () => {
  const state = createSpecialAnimState();
  function step(input, dt, lifecycle, clip, canCommand = true) {
    assert.equal(stepSpecialAnimState(state, { alive: true, ...input }, dt), state);
    assert.equal(state.lifecycle, lifecycle);
    assert.equal(state.clipName, clip);
    assert.equal(state.flameActive, lifecycle === L.ENGAGING);
    assert.equal(state.canCommand, canCommand);
    assert.ok(state.blendSec >= 0 && state.stateAgeSec >= 0);
  }
  step({ slung: true, firing: true }, 1, L.AIRLIFT_SLUNG, C.IDLE, false);
  assert.equal(state.timeScale, 0.25);
  step({ justLanded: true }, 0, L.LANDING_WAKE, C.WAKEUP, false);
  assert.equal(state.loop, false);
  step({ moving: true, firing: true }, 1.34, L.LANDING_WAKE, C.WAKEUP, false);
  step({}, 0.01, L.SELF_CHECK, C.HOP_CHECK);
  assert.equal(state.loop, false);
  step({}, 1.05, L.IDLE, C.IDLE);
  step({}, 4.5, L.SCANNING, C.ANTENNA_SCAN);
  step({}, 2.4, L.IDLE, C.IDLE);
  step({ hasTarget: true }, 5, L.IDLE, C.IDLE);
  step({ speedMps: 0.26 }, 0.1, L.MOVING, C.PATROL);
  assert.equal(state.timeScale, 0.65);
  step({ speedMps: 6.5 }, 0.1, L.MOVING, C.PATROL);
  assert.equal(state.timeScale, 1);
  step({ speedMps: 11.5 }, 0.1, L.MOVING, C.PATROL);
  assert.equal(state.timeScale, 1.65);
  assert.equal(computeGaitTimeScale(4, { ...base.locomotion, gaitNominalSpeedMps: 5 }), 0.8);
  step({ firing: true, moving: true }, 0.44, L.ENGAGING, C.DUAL_PULSE);
  step({ firing: true }, 0.01, L.ENGAGING, C.ALERT_DEPLOY);
  step({ firing: true, pulseTrigger: true }, 0.1, L.ENGAGING, C.DUAL_PULSE);
  step({ firing: true }, 0.45, L.ENGAGING, C.ALERT_DEPLOY);
  near(state.stateAgeSec, 1);
  step({ firing: true, overheated: true }, 0.1, L.OVERHEAT_VENT, C.DUAL_PULSE);
  step({ firing: true, overheated: true, moving: true }, 0.1, L.MOVING, C.PATROL);
  step({ alive: false, slung: true, firing: true }, 0.1, L.DEAD, null, false);
  assert.equal(state.loop, false);
  assert.equal(state.timeScale, 0);
  step({ firing: true }, 1, L.DEAD, null, false);
});

test('自检可打断，跨阶段保留剩余时间，60Hz 固定步在临界帧切换', () => {
  const check = createSpecialAnimState(L.SELF_CHECK);
  assert.equal(stepSpecialAnimState({ ...check }, { moving: true }, 0.1).lifecycle, L.MOVING);
  assert.equal(stepSpecialAnimState({ ...check }, { firing: true }, 0.1).lifecycle, L.ENGAGING);
  assert.equal(check.lifecycle, L.SELF_CHECK);
  const idle = stepSpecialAnimState(createSpecialAnimState(), { justLanded: true }, 2.5);
  assert.equal(idle.lifecycle, L.IDLE);
  near(idle.stateAgeSec, 0.1);
  for (const [phase, frames, clip] of [[L.LANDING_WAKE, 81, C.HOP_CHECK], [L.SELF_CHECK, 63, C.IDLE],
    [L.IDLE, 270, C.ANTENNA_SCAN], [L.SCANNING, 144, C.IDLE], [L.ENGAGING, 27, C.ALERT_DEPLOY]]) {
    const state = createSpecialAnimState(phase);
    const input = { firing: phase === L.ENGAGING };
    for (let i = 1; i < frames; i++) stepSpecialAnimState(state, input, 1 / 60);
    assert.notEqual(state.clipName, clip);
    assert.equal(stepSpecialAnimState(state, input, 1 / 60).clipName, clip);
  }
});

test('喷火扇区按 +Z 前向和正偏航 +X 判定，含近远边界及扇缘两侧', () => {
  const f = base.flamethrower;
  const hit = (x, z, yaw = 0) => isPointInFlameCone(10, -7, yaw, x + 10, z - 7, f.rangeM, f.cosHalfAngle, f.minRangeM);
  assert.ok(hit(0, 1) && hit(0, 28) && hit(10, 0, Math.PI / 2) && hit(-10, 0, -Math.PI / 2));
  assert.ok(!hit(0, 0) && !hit(0, 0.99) && !hit(0, 28.01) && !hit(0, -10) && !hit(10, 0));
  for (const sign of [-1, 1]) {
    for (const deg of [27.99, 28, 28.01]) {
      const a = sign * deg * Math.PI / 180;
      assert.equal(hit(10 * Math.sin(a), 10 * Math.cos(a)), deg <= 28);
    }
  }
});

test('连续点火至过热，锁定时间和恢复线双重约束，松开后冷却至零', () => {
  const state = { heat: 0, overheated: false, lockTimerSec: 0 };
  const step = (firing, dt) => stepFlameHeat(state, firing, dt, base.flamethrower.heat);
  assert.equal(step(true, 4.5), true);
  assert.equal(state.heat, 99);
  assert.equal(step(true, 0.1), false);
  assert.deepEqual(state, { heat: 100, overheated: true, lockTimerSec: 1.6 });
  assert.equal(step(true, 1.6), false);
  near(state.heat, 55.2);
  assert.equal(step(true, 0.75), true);
  assert.equal(state.overheated, false);
  assert.equal(step(true, 0.1), true);
  near(state.heat, 36.4);
  step(false, 2);
  assert.equal(state.heat, 0);
  Object.assign(state, { heat: 35, overheated: true, lockTimerSec: 0.2 });
  assert.equal(step(true, 0.1), false);
  assert.equal(step(true, 0.1), true);
});

test('129 车在两组倍率下的通用生存、燃油、实战与武器库详情一致', () => {
  const dir = new URL('vehicles-v3/v2/meta/', assets);
  const records = readdirSync(dir).filter(file => file.endsWith('.json')).map(file => readJson(new URL(file, dir)));
  assert.equal(new Set(records.map(rec => rec.slug)).size, 129);
  for (const rec of records) {
    assert.equal(isSpecialUnitSlug(rec), false);
    for (const scales of [GLOBAL_BALANCE_SCALES, { ...GLOBAL_BALANCE_SCALES, ...custom }]) {
      const stats = deriveVehicleCombatStats({}, rec, scales);
      const play = deriveVehicleDetailSpec(rec, { scales });
      const armory = deriveVehicleDetailSpec(rec, { scales, mode: 'armory' });
      assert.equal(play.usesFuel, stats.usesFuelConstraint, rec.slug);
      assert.equal(play.maxHp, play.usesFuel ? null : stats.maxHp, rec.slug);
      assert.equal(armory.maxHp, play.maxHp, rec.slug);
      assert.equal(armory.channel, play.channel, rec.slug);
      assert.deepEqual(armory.weapons, play.weapons, rec.slug);
      assert.ok(play.weapons.every(w => !w.id.startsWith('zy04_')), rec.slug);
    }
  }
  for (const [slug, hp, crush, channel, cost, weapon] of [
    ['US_M1A2', 20, true, 'ground', 285, 'm256_he'], ['US_A10', 30, false, 'plane', 345, 'gau8_30mm'],
    ['US_CH47', 16, false, 'heli', 160, 'theli_mg'],
  ]) {
    const stats = deriveVehicleCombatStats({}, { slug });
    const spec = deriveVehicleDetailSpec({ slug });
    assert.deepEqual([stats.maxHp, stats.canTrackedCrush, spec.channel, spec.cost, spec.weapons[0].id],
      [hp, crush, channel, cost, weapon]);
  }
});
