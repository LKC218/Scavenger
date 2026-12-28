/** 按仿真时间推进实战控制器，保留逐步事件，不依赖真实帧率。 */
import assert from 'node:assert/strict';
import { FixedWingBaseController } from '../../src/程序化地图/固定翼底座.mjs';

export const pt = (x, z = 0) => ({ x, z });
export function fly(slug, dt = 0.05) {
  const unit = { id: slug, slug, role: 'fixed_wing', alive: true, node: {
    visible: true, rotation: { x: 0, y: 0, z: 0 }, updateMatrixWorld() {},
    position: { set(x, y, z) { Object.assign(this, { x, y, z }); } },
  } };
  const base = new FixedWingBaseController();
  // 模拟器默认为明确的全视野，失锁场景单独注入查询或撤销授权。
  base.fogQuery = () => ({ visible: true, explored: true });
  const state = base.attachUnit(unit, { orbitCenter: pt(0) });
  const impacts = [], events = [], audio = [], lost = [];
  let frame = 0;
  const options = { terrainSupport: { heightAt: () => 2, safeHeightAt: () => 2 },
    audioBridge: { scheduleWorldEvent: key => audio.push(key), startOrdnanceWhistle: (_, _p, _v, {key}) => audio.push(key) },
    onStrikeLockLost: (_, e) => lost.push(e), onTargetImpact: e => impacts.push(e) };
  function tick() {
    const { x, z } = unit.node.position;
    base.step(unit, dt, ++frame * dt, options);
    events.push(...state.lastEvents.map(e => ({ ...e, at: frame * dt })));
    assert.ok(Math.hypot(unit.node.position.x - x, unit.node.position.z - z) < 400 * dt, '飞行不瞬移');
  }
  function until(predicate, sec = 120) {
    const end = frame + Math.ceil(sec / dt);
    while (frame < end && !predicate()) tick();
    assert.ok(predicate(), slug + ' 超时 ' + state.flightState + '/' + state.activeStrike?.phase);
  }
  const finish = sec => until(() => !state.activeStrike && !state.strikeQueue.length && !state.projectiles.length, sec);
  const issue = order => base.issueStrikeCommand(unit, order);
  const weapons = () => base.getWeaponsTelemetry(unit);
  return { base, unit, state, issue, weapons, tick, until, finish, events, impacts, lost, audio };
}
