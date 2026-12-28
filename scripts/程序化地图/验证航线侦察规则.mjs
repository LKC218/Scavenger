/** 第七批。按实战机体运动与迷雾结果核验一次扫掠，所有时长由模拟帧时间戳决定。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fly, pt } from './战术支援飞行模拟.mjs';
import { DEFAULT_BATTLEFIELD_BOUNDS as bounds } from '../../src/程序化地图/固定翼底座.mjs';
import { checkSweepLine } from '../../src/程序化地图/无人机巡逻.mjs';
import { FogOfWarEngine } from '../../src/程序化地图/战争迷雾引擎.mjs';
import { createUavCommands } from '../../src/程序化地图/实战/无人机指挥.mjs';
import { cancelFleetUnits } from '../../src/交互系统/契约与仲裁.mjs';
import { resolveStrikePreview, strikeDragPoints } from '../../src/交互系统/固定翼指令预览.mjs';
import { resolveGamepadContextHints } from '../../src/界面规范/交互控件.mjs';
import { resolveCombatTriggerDecision, resolveCombatLightbarAndLeds } from '../../src/交互系统/DualSense实战联动.mjs';

const sentinel = dt => fly('US_RQ170', dt);
const start = pt(1640, -500), end = pt(3900, 1200);
const sweep = f => f.base.getReconStatus(f.unit).reconSweep;
const order = (f, a = start, b = end) => f.base.issueReconSweep(f.unit, a, b);

test('仅航线侦察机可接单，仍无武装和双区往返', () => {
  for (const slug of ['US_RQ7', 'US_RQ4B', 'US_MQ1B', 'US_MQ1C', 'US_MQ9', 'US_F15EX']) {
    const f = fly(slug);
    assert.equal(order(f).ok, false);
    assert.equal(f.state.flightState, 'orbit');
  }
  const f = sentinel();
  assert.ok(order(f).ok);
  assert.deepEqual(f.weapons(), []);
  assert.equal(f.issue({ cmd: 'bomb', targetPos: start }).ok, false);
  assert.equal(f.base.setOrbitZone(f.unit, end, null, { append: true }).ok, false);
  assert.equal(f.base.getUnitTelemetry(f.unit).reconSweep.phase, 'approach');
});

test('进场中无效航线不打断进场，接单后清除旧切点并开始实际耗油', () => {
  const f = sentinel();
  const home = pt(480, -200);
  const st = f.base.attachUnit(f.unit, { orbitCenter: home, inboundEntry: { spawnX: -2500, spawnZ: 0 } });
  assert.equal(st.flightState, 'approach');
  assert.equal(order(f, start, start).ok, false);
  assert.ok(st.inboundFreeFuel && st.inboundTangent && f.unit.deployInbound);
  assert.ok(order(f).ok);
  assert.equal(st.inboundTangent, null);
  assert.equal(st.inboundFreeFuel, false);
  assert.equal(f.unit.deployInbound, null);
  f.tick();
  assert.ok(st.fuelRemainSec < st.fuelMaxSec);
  f.until(() => !st.reconSweep && f.base.getReconStatus(f.unit).reconEstablished);
  assert.deepEqual(st.orbitCenter, home);
});

for (const dt of [1 / 60, 0.05, 0.1, 0.12]) {
  test('按方向经过起点和终点，仅扫掠一次，回原区并保留原半径，步长 ' + dt, () => {
    const f = sentinel(dt);
    const { base, unit, state, until, tick } = f;
    const home = pt(-120, 15), radius = state.arch.maxOrbitRadiusM;
    assert.ok(base.setOrbitZone(unit, home, radius).ok);
    for (const [a, b] of [[start, end], [end, start], [pt(-100, 60), pt(280, 120)]]) {
      const pos = unit.node.position;
      const from = { ...pos };
      assert.ok(order(f, a, b).ok);
      assert.deepEqual({ ...pos }, from);
      assert.equal(base.getOrbitTransitPath(unit), null);
      until(() => state.reconSweep.phase === 'sweep');
      assert.ok(Math.hypot(pos.x - a.x, pos.z - a.z) <= dt * 180);
      let previous = -1;
      while (state.reconSweep.phase === 'sweep') {
        const { progress } = state.reconSweep;
        assert.ok(progress >= 0 && progress < 1 && progress > previous);
        previous = progress;
        assert.ok(Math.abs(pos.x - (a.x + (b.x - a.x) * progress)) < 1e-5);
        assert.ok(Math.abs(pos.z - (a.z + (b.z - a.z) * progress)) < 1e-5);
        tick();
      }
      assert.equal(sweep(f).phase, 'return');
      assert.equal(sweep(f).progress, 1);
      assert.ok(Math.hypot(pos.x - b.x, pos.z - b.z) <= dt * 180);
      assert.deepEqual(base.getOrbitTransitPath(unit).orbitCenter, home);
      until(() => !state.reconSweep && base.getReconStatus(unit).reconEstablished);
      assert.deepEqual(unit.orbitCenter, home);
      assert.equal(unit.orbitRadius, radius);
      for (let i = 0; i < Math.ceil(18 / dt); ++i) {
        tick();
        assert.equal(state.flightState, 'orbit');
        assert.equal(state.reconSweep, null);
      }
    }
    assert.equal(f.impacts.length, 0);
    assert.equal(state.bingoLockedRtb, false);
  });
}

test('预览和下令使用同一条线，非法端点、短线、无效改派保留原任务', () => {
  const f = sentinel();
  const spec = { actionCmd: 'recon', inputMode: 'drag_line' };
  const a = { ...start }, b = { ...end };
  const { startPos, endPos } = strikeDragPoints(spec, a, b);
  const preview = resolveStrikePreview({ spec, startPos, endPos }, false);
  assert.deepEqual(preview.endPos, end);
  assert.ok(order(f, startPos, endPos).ok);
  a.x = NaN;
  b.z = 120;
  sweep(f).end.x = -1;
  const before = sweep(f);
  assert.deepEqual(before.start, start);
  assert.deepEqual(before.end, end);
  for (const point of [null, pt(NaN), pt(0, Infinity), pt(bounds.maxX + 1), pt(0, bounds.minZ - 1), start, pt(start.x + 2, start.z)]) {
    const bad = checkSweepLine(start, point, bounds);
    assert.equal(bad.ok, false);
    assert.deepEqual(order(f, start, point), bad);
    assert.equal(order(f, point, start).ok, false);
    assert.deepEqual(sweep(f), before);
  }
  assert.equal(f.base.setOrbitZone(f.unit, pt(bounds.minX - 1)).ok, false);
  assert.deepEqual(sweep(f), before);
});

test('真实迷雾只跟随机位，未飞到的远点不提前揭示，离开后只保留探索记录', () => {
  const f = sentinel(0.1);
  const fog = new FogOfWarEngine({ width: 256, height: 256, tickIntervalSec: 0.1 });
  const scan = n => fog.update({ units: [f.unit], nowSec: n * 0.1, force: true });
  const sight = p => fog.queryPoint(p.x, p.z);
  scan(0);
  assert.ok(sight(pt(0)).visible);
  assert.equal(sight(end).explored, false);
  assert.ok(order(f).ok);
  let changed = false, sawEnd = false;
  for (let n = 1; n < 1000 && f.state.reconSweep; ++n) {
    f.tick();
    scan(n);
    const em = fog.getSnapshot().emitters[0];
    const route = sweep(f);
    if (!route) break;
    const pos = f.unit.node.position;
    assert.equal(em.orbitCenterX, null);
    assert.equal(em.orbitCenterZ, null);
    assert.equal(em.x, pos.x);
    assert.equal(em.z, pos.z);
    assert.equal(em.liveRadiusM, changed ? 756 : 1176);
    assert.equal(em.penetrationTier, changed ? 255 : 128);
    if (route.phase === 'sweep' && !changed) {
      assert.ok(sight(start).visible && !sight(end).visible && !sight(pt(0)).visible);
      assert.ok(f.base.toggleAltitudeMode(f.unit).ok);
      changed = true;
    }
    if (route.phase === 'return' && !sawEnd) {
      assert.ok(sight(end).visible && !sight(start).visible);
      sawEnd = true;
    }
  }
  assert.ok(changed && sawEnd);
  assert.equal(sweep(f), null);
  assert.ok(sight(pt(0)).visible);
  for (const p of [start, end]) assert.ok(sight(p).explored && !sight(p).visible);
});

test('改观察区与重画航线立即替换未完成部分，X 中止回原区', () => {
  for (const phase of ['approach', 'sweep', 'return']) {
    const f = sentinel(0.1);
    assert.ok(order(f).ok);
    f.until(() => sweep(f).phase === phase);
    assert.ok(order(f, end, start).ok);
    assert.equal(sweep(f).phase, 'approach');
    assert.deepEqual(sweep(f).start, end);
    const next = pt(-1110, 70);
    assert.ok(f.base.setOrbitZone(f.unit, next).ok);
    assert.equal(sweep(f), null);
    f.until(() => f.base.getReconStatus(f.unit).reconEstablished);
    assert.ok(order(f).ok);
    f.until(() => sweep(f).phase === 'sweep');
    assert.deepEqual(cancelFleetUnits({ units: [f.unit], ids: [f.unit.id] }), [f.unit.id]);
    assert.deepEqual(f.unit.orbitCenter, next);
    assert.ok(f.base.triggerCommand(f.unit, 'orbit', f.unit.orbitCenter).ok);
    assert.equal(sweep(f), null);
    f.until(() => f.base.getReconStatus(f.unit).reconEstablished);
    assert.deepEqual(f.state.orbitCenter, next);
  }
});

test('手动返航、低油、重置与损毁清空航线，离场和强制返航均不可改派', () => {
  const f = sentinel(0.1);
  assert.ok(order(f).ok);
  assert.ok(f.base.issueEvacuate(f.unit).ok);
  assert.equal(sweep(f), null);
  assert.equal(order(f).ok, false);
  assert.ok(f.base.cancelEvacuate(f.unit).ok);
  assert.ok(order(f).ok);
  f.base.triggerCommand(f.unit, 'reset');
  assert.equal(sweep(f), null);
  assert.ok(order(f).ok);
  f.until(() => sweep(f).phase === 'sweep');
  f.base.setFuelRatio(f.unit, 0.01);
  f.tick();
  assert.equal(f.state.flightState, 'rtb');
  assert.equal(sweep(f), null);
  assert.equal(order(f).bingoLocked, true);
  assert.deepEqual(cancelFleetUnits({ units: [f.unit], ids: [f.unit.id] }), []);
  f.until(() => f.state.evacuated);
  assert.equal(order(f).ok, false);
  const g = sentinel();
  assert.ok(order(g).ok);
  g.base.triggerCommand(g.unit, 'crash');
  assert.equal(sweep(g), null);
  assert.equal(order(g).ok, false);
});

test('侦察页、轮盘和试飞台表示同一条航线命令，手柄提示无排队或武器文案', () => {
  const f = sentinel();
  let editing = null;
  const interaction = {
    getActiveAirStrikeSpec: () => editing,
    enterAirStrikeTargeting: spec => { editing = spec; return true; },
    exitToPlay: () => { editing = null; },
  };
  const uav = createUavCommands({
    fixedWingBase: f.base, combatSystem: { getFogSnapshot: () => null }, v: { interaction },
    fn: { getActiveHeroUnits: () => [f.unit], syncCombatHud() {}, pushHudToast() {} }, isAirLabMode: true,
  });
  const tel = f.base.getUnitTelemetry(f.unit);
  globalThis.document = { body: { dataset: { inputMode: 'gamepad' } } };
  try {
    const cards = uav.cards(f.unit, tel);
    assert.deepEqual(cards.map(c => c.uavAction), ['assign', 'sweep']);
    assert.equal(cards[1].key, '2');
    assert.equal(uav.wheel(f.unit, tel, true).id, 'uav_sweep');
    assert.ok(cards[1].act());
    assert.equal(editing.actionCmd, 'recon');
    assert.equal(editing.inputMode, 'drag_line');
    assert.equal(editing.ownerId, f.unit.id);
    assert.equal(uav.wheel(f.unit, tel, true).status, 'active');
    assert.ok(uav.handleLabDigit(f.unit, 1, { preventDefault() {}, stopImmediatePropagation() {} }));
    assert.equal(editing, null);
    assert.equal(uav.api.assignUavSweep('missing', start, end).ok, false);
    assert.ok(uav.api.assignUavSweep(f.unit.id, start, end).ok);
    assert.equal(uav.api.getUavState(f.unit.id).reconSweep.phase, 'approach');
    assert.equal(uav.badge(f.unit), '飞往起点');
    for (const style of ['ps5', 'xbox']) {
      const bar = resolveGamepadContextHints({ mode: 'targeting', selectedCount: 1, airInputMode: 'recon_sweep', style });
      assert.equal(bar.modeTag, '航线侦察');
      assert.deepEqual(bar.items.flatMap(i => i.keys), ['ls', 'r2', 'cancel']);
      assert.doesNotMatch(JSON.stringify(bar), /排队|扫射|武器/);
    }
  } finally { delete globalThis.document; }
});

test('DualSense 扫掠不启用武器或追加阻力，灯条为固定翼色，低油优先警告', () => {
  const tele = { mode: 'targeting', selectedCount: 1, targeting: { active: true, kind: 'recon', releaseMode: 'drag_line' } };
  const triggers = resolveCombatTriggerDecision(tele);
  assert.equal(triggers.r2.preset, 'off');
  assert.equal(triggers.l2.preset, 'off');
  const palette = { plane: 'air', danger: 'danger', warn: 'warning' };
  assert.equal(resolveCombatLightbarAndLeds(tele, palette).lightbar, 'air');
  tele.fuel = { usesFuel: true, bingoState: 'rtb_bingo' };
  assert.equal(resolveCombatLightbarAndLeds(tele, palette, 0).lightbar, 'danger');
});
