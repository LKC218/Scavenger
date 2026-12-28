/** 第八批：F-15C、F-16CJ、F-22 正式构型，以及越界整单拒绝与视野许可统一。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fly, pt } from './战术支援飞行模拟.mjs';
import {
  DEFAULT_BATTLEFIELD_BOUNDS as BOUNDS,
  FIXED_WING_REGISTRY as registry,
  FixedWingBaseController,
} from '../../src/程序化地图/固定翼底座.mjs';
import { createStrikeFogQuery, evaluateWeaponFogAccess } from '../../src/程序化地图/固定翼视野许可.mjs';
import { buildBombPreview, collectFixedWingStrikeNodes, strikeDragPoints } from '../../src/交互系统/固定翼指令预览.mjs';
import { airLabLoadout, weaponCommandTip, weaponWheelSlot } from '../../src/程序化地图/实战/固定翼战术支援指挥.mjs';
import { deriveVehicleDetailSpec } from '../../src/程序化地图/数值基底与倍率规范.mjs';
import { computeFixedWingRearmCost } from '../../src/程序化地图/经济与增援规则.mjs';

const status = f => f.base.getTacticalState(f.unit);
const drops = f => f.events.filter(e => e.type === 'bomb_dropped');
const ammo = f => f.weapons().map(w => [w.ammo, w.plannedCount, w.availableAmmo]);

for (const [slug, cost, repeat, hp, speed, ecm, stealth, ids, counts, subPattern] of [
  ['US_F15C', 270, 59, 20, 900, 5, 1, ['f15c_m61'], [94], /制空未开放/],
  ['US_F16CJ', 330, 73, 20, 810, 5, 1, ['f16cj_m61'], [51], /反辐射未开放/],
  ['US_F22', 345, 76, 20, 900, 20, 0.571, ['f22_gbu53', 'f22_gbu55', 'f22_m61'], [4, 1, 48], /隐身未启用/],
]) test(slug + ' · 原站构型、报价、燃油档位、轮盘与试飞提示', () => {
  const spec = registry[slug];
  const weapons = spec.createWeapons();
  const detail = deriveVehicleDetailSpec({ slug }, { mode: 'armory' });
  assert.equal(spec.sourceRef.cost, cost);
  assert.equal(detail.cost, cost);
  assert.equal(computeFixedWingRearmCost(detail), repeat);
  assert.equal(spec.sourceRef.hp, hp);
  assert.equal(spec.sourceRef.speedKmh, speed);
  assert.equal(spec.sourceRef.ecmPct, ecm);
  assert.equal(spec.sourceRef.stealth, stealth);
  assert.match(detail.subTitle, subPattern);
  assert.deepEqual([detail.fuel.maxSec, detail.fuel.rearmCooldownSec], [360, 40]);
  assert.deepEqual(weapons.map(w => w.id), ids);
  assert.deepEqual(weapons.map(w => w.ammo), counts);
  assert.ok(weapons.every(w => !w.canTargetAir && w.canTargetGround));

  const kbmKeys = ['1', '2', '3'].slice(0, ids.length);
  const xboxKeys = ['RT+Y', 'RT+B', 'RT+X'].slice(0, ids.length);
  const ps5Keys = ['R2+△', 'R2+○', 'R2+□'].slice(0, ids.length);
  for (const [kind, keys] of [['kbm', kbmKeys], ['xbox', xboxKeys], ['ps5', ps5Keys]]) {
    const lab = airLabLoadout(weapons, kind);
    assert.equal(lab.mix, undefined);
    assert.deepEqual(lab.rows.map(r => r.key), keys);
    assert.equal(lab.hint.includes('多点'), slug === 'US_F22');
  }
  const slots = weapons.map((w, i) => weaponWheelSlot(w, i, w.id, ''));
  assert.deepEqual(slots.map(s => s.weaponId), ids);
  assert.equal(new Set(slots.map(s => s.id)).size, ids.length);
  if (slug === 'US_F22') {
    assert.match(weaponCommandTip(weapons[1]), /左键选点即提交/);
  }
});

test('F-15C 高速机炮：单击短扫、拖线追加、取消释放预留及 94 脉冲耗尽触发返航', () => {
  const f = fly('US_F15C');
  f.base.fogQuery = () => ({ visible: false });
  const gunId = 'f15c_m61';
  // 单击短扫 + Shift 追加拖线
  const single = strikeDragPoints(f.weapons()[0], pt(-120, 0), pt(-120, 0));
  assert.ok(f.issue({ weaponId: gunId, cmd: 'strafe', ...single }).ok);
  const drag = strikeDragPoints(f.weapons()[0], pt(150, 0), pt(380, 0));
  assert.ok(f.issue({ weaponId: gunId, cmd: 'strafe', ...drag, queue: true }).ok);
  const planned = f.weapons()[0].plannedCount;
  assert.ok(planned > 10 && f.weapons()[0].availableAmmo === 94 - planned);

  // 取消未执行任务释放预留，恢复余弹可用口径
  f.base.setOrbitZone(f.unit, pt(0, 0));
  assert.deepEqual(ammo(f), [[94, 0, 94]]);

  // 连续扫射打空全部 94 脉冲（补油不补弹，仅测弹药守恒与空弹返航）
  for (let pass = 0; pass < 12 && f.weapons()[0].ammo > 0; pass += 1) {
    f.state.fuelRemainSec = f.state.fuelMaxSec;
    const beforeAmmo = f.weapons()[0].ammo;
    const line = strikeDragPoints(f.weapons()[0], pt(-140, 0), pt(220, 0));
    assert.ok(f.issue({ weaponId: gunId, cmd: 'strafe', ...line }).ok);
    f.finish(120);
    assert.ok(f.weapons()[0].ammo < beforeAmmo, '每趟应实际扣弹');
  }
  assert.equal(f.weapons()[0].ammo, 0);
  assert.equal(status(f).counts.byWeapon[gunId].fired, 94);
  assert.equal(status(f).counts.byWeapon[gunId].impacts, 94);
  // 空弹后应触发返航并拒绝新攻击
  f.until(() => f.state.flightState === 'rtb' || f.state.evacuated, 15);
  assert.equal(f.issue({ weaponId: gunId, cmd: 'strafe', targetPos: pt(0) }).ok, false);
});

test('F-16CJ 有限机炮支援 51 脉冲独立结算，AGM-88 与非机炮指令全部拒绝', () => {
  const f = fly('US_F16CJ');
  f.base.fogQuery = () => ({ visible: false });
  // 反辐射或非机炮命令不能接受尸群、普通地面坐标或 EA-6B 热区
  for (const bad of [
    { cmd: 'missile', targetPos: pt(0, 0) },
    { cmd: 'bomb', targetPos: pt(0, 0) },
    { weaponId: 'agm88_harm', cmd: 'missile', targetPos: pt(120, -40) },
    { weaponId: 'ea6b_ew_pulse', cmd: 'missile', targetPos: pt(300, 200) },
  ]) {
    assert.equal(f.issue(bad).ok, false);
  }
  assert.deepEqual(ammo(f), [[51, 0, 51]]);

  // 盲射完成单次拖线扫射
  const drag = strikeDragPoints(f.weapons()[0], pt(-100, 0), pt(160, 0));
  assert.ok(f.issue({ weaponId: 'f16cj_m61', cmd: 'strafe', ...drag }).ok);
  f.finish(120);
  const fired = 51 - f.weapons()[0].ammo;
  assert.ok(fired >= 10 && fired <= 20, `单趟脉冲应在 10..20，实际 ${fired}`);
  assert.equal(status(f).counts.byWeapon.f16cj_m61.fired, fired);
  assert.equal(status(f).counts.byWeapon.f16cj_m61.impacts, fired);
  assert.ok(f.audio.includes('SFX_AIR_PLANEGUN_20mm_M61_US'));
});

test('F-22 混合内舱：2 轻弹 + 1 重弹 + 机炮，余量 2/0 且失锁保弹、不串舱', () => {
  const f = fly('US_F22');
  const [light, heavy, gun] = f.weapons().map(w => w.id);
  // 混装必须显式指定弹种
  assert.equal(f.issue({ cmd: 'bomb', targetPos: pt(0) }).ok, false);
  assert.equal(f.base.triggerCommand(f.unit, 'bomb', pt(0)).ok, false);

  // 依次投放 2 枚 GBU-53 与 1 枚 GBU-55
  assert.ok(f.issue({ weaponId: light, cmd: 'bomb', dropPoints: [pt(-300), pt(0)] }).ok);
  assert.ok(f.issue({ weaponId: heavy, cmd: 'bomb', targetPos: pt(300), queue: true }).ok);
  assert.deepEqual(ammo(f), [[4, 2, 2], [1, 1, 0], [48, 0, 48]]);
  // 重弹已排满 1/1，再追加应返回 ammoExhausted
  assert.equal(f.issue({ weaponId: heavy, cmd: 'bomb', targetPos: pt(500), queue: true }).ammoExhausted, true);
  const plannedNodes = collectFixedWingStrikeNodes(f.base.getPredictedFlightPath(f.unit));
  assert.deepEqual(plannedNodes.map(n => n.pointIndex), [1, 2, 3]);
  assert.deepEqual(plannedNodes.map(n => n.modelLabel), ['GBU-53', 'GBU-53', 'GBU-55']);

  f.finish(200);
  assert.deepEqual(ammo(f), [[2, 0, 2], [0, 0, 0], [48, 0, 48]]);
  assert.deepEqual(drops(f).map(e => e.pylonIndex), [0, 1, 4]);
  const ports = f.state.spec.hardpoints.pylons;
  assert.ok(ports.every(p => p.internal));
  assert.ok(ports[0].pos[0] > 0 && ports[4].pos[0] < 0, '轻重弹应分置左右内舱出口');
  assert.equal(f.audio.filter(k => k === 'BA_Whistle_Bomb_Small').length, 2);
  assert.equal(f.audio.filter(k => k === 'BA_Whistle_Bomb_Big').length, 1);

  // 失去实时视野后：剩余 2 枚 GBU-53 被拒，M61 机炮仍可坐标扫射
  f.base.fogQuery = () => ({ visible: false });
  assert.equal(f.issue({ weaponId: light, cmd: 'bomb', targetPos: pt(0) }).fogBlocked, true);
  assert.ok(f.issue({ weaponId: gun, cmd: 'strafe', targetPos: pt(0) }).ok);
  f.finish(120);
  const gunFired = 48 - f.weapons()[2].ammo;
  assert.ok(gunFired > 0);
  assert.deepEqual(f.weapons().slice(0, 2).map(w => w.ammo), [2, 0]);
  assert.equal(status(f).counts.byWeapon[gun].impacts, gunFired);

  // 恢复视野下发剩余 2 枚轻弹，中途第 1 点失锁跳过并保留 1 枚轻弹
  let firstLit = true;
  f.base.fogQuery = x => ({ visible: firstLit || x > 0 });
  assert.ok(f.issue({ weaponId: light, cmd: 'bomb', dropPoints: [pt(-200), pt(250)] }).ok);
  firstLit = false;
  f.finish(160);
  assert.equal(f.lost.length, 1);
  assert.equal(f.lost[0].weaponId, light);
  assert.equal(f.weapons()[0].ammo, 1);
  assert.equal(f.weapons()[0].visiblePylonCount, 1);
});

test('越界 1 米整单拒绝：覆盖 A-10C、F-15E、B-1B 及第八批三型，不污染原任务与预留', () => {
  const outside = [
    pt(BOUNDS.minX - 1, 0),
    pt(BOUNDS.maxX + 1, 0),
    pt(0, BOUNDS.minZ - 1),
    pt(0, BOUNDS.maxZ + 1),
  ];
  for (const slug of ['US_A10', 'US_F15E', 'US_B1B', 'US_F15C', 'US_F16CJ', 'US_F22']) {
    const f = fly(slug);
    const w = f.weapons()[0];
    assert.ok(f.issue({ weaponId: w.id, cmd: w.actionCmd, targetPos: pt(0, 0) }).ok, slug + ' 合法任务应受理');
    const beforePlan = f.state.activeStrike;
    const beforeTarget = { ...f.state.targetPos };
    const beforeAmmo = ammo(f);
    for (const badPt of outside) {
      const orders = [
        { weaponId: w.id, cmd: w.actionCmd, targetPos: badPt },
        { weaponId: w.id, cmd: w.actionCmd, startPos: pt(0, 0), endPos: badPt, targetPos: pt(0, 0) },
      ];
      if (w.actionCmd === 'bomb') orders.push({ weaponId: w.id, cmd: 'bomb', dropPoints: [pt(0, 0), badPt] });
      if (w.actionCmd === 'missile') orders.push({ weaponId: w.id, cmd: 'missile', missileTargets: [pt(0, 0), badPt] });
      for (const order of orders) {
        const res = f.issue(order);
        assert.equal(res.ok, false, `${slug} 越界目标应整单拒绝: ${JSON.stringify(badPt)}`);
        assert.equal(f.state.activeStrike, beforePlan, `${slug} 拒绝不得覆盖原任务`);
        assert.deepEqual(f.state.targetPos, beforeTarget);
        assert.deepEqual(ammo(f), beforeAmmo);
      }
    }
  }
});

test('视野许可统一：正式迷雾查询缺失拒绝制导，试飞/关雾显式放行，预览提交同口径', () => {
  const f22 = fly('US_F22');
  const [gbu53, , m61] = f22.weapons();

  // 1) 正式迷雾开启但底层雾系统未就绪 / 返回 null -> 拒绝制导、允许机炮盲射
  const brokenFog = createStrikeFogQuery({ fogEnabled: true, editorMode: false }, { fogOfWar: { enabled: false } }, false);
  assert.equal(brokenFog(0, 0), null);
  const guidedBroken = evaluateWeaponFogAccess(gbu53, pt(0, 0), brokenFog);
  assert.equal(guidedBroken.allowed, false);
  assert.equal(guidedBroken.fogBlocked, true);
  assert.equal(guidedBroken.fogState, 'unknown');
  const gunBroken = evaluateWeaponFogAccess(m61, pt(0, 0), brokenFog);
  assert.equal(gunBroken.allowed, true);
  assert.equal(gunBroken.blindFire, true);

  // 2) 预览与提交同口径拒绝
  const preview = buildBombPreview(gbu53, { dropPoints: [pt(0, 0)] }, false, brokenFog);
  assert.match(preview.reason, /第 1 点失锁/);
  f22.base.fogQuery = brokenFog;
  const submit = f22.issue({ weaponId: gbu53.id, cmd: 'bomb', dropPoints: [pt(0, 0)] });
  assert.equal(submit.ok, false);
  assert.equal(submit.fogBlocked, true);
  assert.equal(submit.fogState, 'unknown');

  // 3) 明确授权的试飞全视野 / 编辑模式 / 显式关雾 -> 放行
  for (const q of [
    createStrikeFogQuery({ fogEnabled: true, editorMode: false }, null, true),
    createStrikeFogQuery({ fogEnabled: true, editorMode: true }, null, false),
    createStrikeFogQuery({ fogEnabled: false, editorMode: false }, null, false),
  ]) {
    const okAccess = evaluateWeaponFogAccess(gbu53, pt(0, 0), q);
    assert.equal(okAccess.allowed, true);
    assert.equal(okAccess.fogState, 'visible');
  }
});

test('32 个注册标识（31 独立构型 + Base 兼容）零临时航弹、零对空开火', () => {
  const entries = Object.entries(registry);
  assert.equal(entries.length, 32);
  for (const [slug, spec] of entries) {
    const list = spec.createWeapons();
    assert.ok(Array.isArray(list), slug);
    for (const w of list) {
      assert.equal(w.id.endsWith('_ground_std'), false, `${slug} 不得存在临时航弹 ${w.id}`);
      assert.equal(Boolean(w.canTargetAir), false, `${slug} 当前战场不得开放对空武器 ${w.id}`);
    }
  }
  const ctl = new FixedWingBaseController();
  assert.equal(ctl.fogQuery ?? null, null);
  const f = fly('US_F22');
  f.base.fogQuery = null;
  assert.equal(f.issue({ weaponId: 'f22_gbu53', cmd: 'bomb', targetPos: pt(0) }).fogState, 'unknown');
});

test('第八批三型低油强制返航取消未发任务且不扣弹', () => {
  for (const slug of ['US_F15C', 'US_F16CJ', 'US_F22']) {
    const f = fly(slug, 0.1);
    const initial = ammo(f);
    const w0 = f.weapons()[0];
    f.until(() => f.state.fuelPct <= f.state.bingoThresholdPct + 0.5, 400);
    assert.ok(f.issue({ weaponId: w0.id, cmd: w0.actionCmd, targetPos: pt(1450) }).ok);
    f.until(() => f.state.bingoLockedRtb, 6);
    assert.equal(f.state.flightState, 'rtb');
    assert.equal(f.base.cancelEvacuate(f.unit).bingoLocked, true);
    assert.equal(f.issue({ weaponId: w0.id, cmd: w0.actionCmd, targetPos: pt(1450) }).bingoLocked, true);
    assert.deepEqual(ammo(f), initial);
    f.until(() => f.state.evacuated, 60);
    assert.equal(f.impacts.length, 0);
  }
});
