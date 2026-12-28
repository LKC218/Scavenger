/** 第四批。输入与弹药、实际离架、落点、声效逐项对账。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fly, pt } from './战术支援飞行模拟.mjs';
import { planBombLine } from '../../src/程序化地图/固定翼投弹规划.mjs';
import { AIR_EVENT_AUDIO_CATALOG } from '../../src/程序化地图/载具空间音效.mjs';

const night = 'US_AV8B_NightAttack', plus = 'US_AV8B_Plus', falcon = 'US_F16block52', viper = 'US_F16block70';

for (const [slug, cost, count] of [[night, 135, 70], [plus, 190, 4], [falcon, 265, 12], [viper, 300, 8]]) {
  test(slug + ' 固定构型、音源与指令', () => {
    const f = fly(slug);
    const [w, gun] = f.weapons();
    assert.equal(f.state.spec.sourceRef.cost, cost);
    assert.equal(w.ammo, count);
    assert.equal(gun.id, slug.startsWith('US_AV') ? 'av8b_gau12' : 'f16_m61');
    for (const spec of f.state.weapons) {
      for (const key of [spec.fireAudioKey, spec.impactAudioKey, spec.whistleAudioKey].filter(Boolean)) {
        assert.ok(AIR_EVENT_AUDIO_CATALOG[key], key);
      }
    }
    assert.equal(f.issue({ weaponId: w.id, cmd: 'strafe', targetPos: pt(1) }).ok, false);
    assert.equal(f.issue({ cmd: w.actionCmd, targetPos: pt(9000) }).ok, false);
    assert.equal(f.state.activeStrike, null);
    assert.equal(f.issue({ cmd: 'strafe', targetPos: pt(85) }).ok, true);
    const rounds = f.weapons()[1].plannedCount;
    f.finish();
    assert.equal(rounds, gun.ammo - f.weapons()[1].ammo);
    assert.equal(rounds, f.impacts.length);
    assert.ok(f.impacts.every(e => e.damage === gun.damage && e.weaponId === gun.id));
    assert.equal(f.audio.filter(key => key === f.state.weapons[1].fireAudioKey).length, rounds);
    assert.ok(!f.state.strafeRecoilActive && !f.state.strafeAudioActive);
  });
}

test('短线与长线布弹、拖线反向、单击、余弹上限和实际落点', () => {
  for (const [a, b, count] of [[pt(0), pt(0), 1], [pt(100), pt(370), 2], [pt(550), pt(-575), 6],
    [pt(0, -1100), pt(0, 1375), 12], [pt(0), pt(500, 500), 4]]) {
    const f = fly(falcon, 0.1);
    const [w] = f.weapons();
    const p = planBombLine(w, a, b);
    const result = f.issue({ cmd: 'bomb', startPos: a, endPos: b });
    assert.equal(p.points.length, count);
    assert.equal(result.acceptedDrops, count);
    assert.equal(result.corridorBatches, p.batches.length);
    assert.equal(f.weapons()[0].availableAmmo, 12 - count);
    f.finish();
    assert.equal(f.impacts.length, count);
    assert.equal(f.weapons()[0].visiblePylonCount, 12 - count);
    const drops = f.events.filter(e => e.type === 'bomb_dropped');
    for (const [i, point] of p.points.entries()) {
      const q = f.impacts[i].pos;
      assert.ok(Math.hypot(point.x - q.x, point.z - q.z) < 4, JSON.stringify({point,q}));
      if (i) assert.ok(drops[i].at - drops[i - 1].at >= w.cooldownSec - 1e-6);
    }
  }
});

test('多点补锁逐点复核，失锁仅跳过乙，挂弹和预留一致', () => {
  const f = fly(viper);
  const points = [pt(-225), pt(0), pt(225)];
  let lit = false;
  f.base.fogQuery = x => ({ visible: lit || x !== 0 });
  const order = { cmd: 'bomb', dropPoints: points };
  assert.equal(f.issue(order).targetIndex, 1);
  assert.equal(f.state.activeStrike, null);
  lit = true;
  assert.ok(f.issue(order).ok);
  lit = false;
  f.finish();
  assert.deepEqual(f.lost.map(e => e.targetIndex), [1]);
  assert.deepEqual(f.events.filter(e => e.type === 'bomb_dropped').map(e => e.dropIndex), [0, 2]);
  assert.equal(f.weapons()[0].ammo, 6);
  assert.equal(f.weapons()[0].visiblePylonCount, 6);
  assert.equal(f.impacts.length, 2);
  assert.equal(f.audio.filter(key => key === 'BA_DropBomb').length, 2);
});

test('多趟、追加编号、超额拒绝保留旧任务、撤销不迟发、已离架弹继续结算', () => {
  const f = fly(viper);
  const order = { cmd: 'bomb', dropPoints: [pt(-400), pt(-100), pt(800), pt(800, 350)] };
  assert.equal(f.issue(order).corridorBatches, 2);
  const old = f.state.activeStrike;
  assert.equal(f.issue({ ...order, queue: true }).plannedCount, 8);
  assert.equal(f.weapons()[0].nextDropOffset, 8);
  assert.equal(f.issue({ cmd: 'bomb', targetPos: pt(200), queue: true }).ammoExhausted, true);
  assert.equal(f.issue({ cmd: 'bomb', dropPoints: Array(9).fill(pt(200)) }).ok, false);
  assert.equal(old, f.state.activeStrike);
  f.until(() => f.weapons()[0].ammo < 8);
  f.base.setOrbitZone(f.unit, pt(100));
  f.finish();
  assert.equal(f.impacts.length, 1);
  assert.equal(f.weapons()[0].availableAmmo, 7);
});

test('AV-8B 叠加五组火箭、交替吊舱、打空保留机炮', () => {
  const f = fly(night);
  for (let i = 0; i < 5; i++) {
    assert.ok(f.issue({ cmd: 'rocket', startPos: pt(0), endPos: pt(i % 2 ? 400 : -100), queue: true }).ok);
  }
  assert.equal(f.weapons()[0].availableAmmo, 0);
  assert.equal(f.issue({ cmd: 'rocket', targetPos: pt(20), queue: true }).ok, false);
  f.finish();
  const shots = f.events.filter(e => e.type === 'rocket_fired');
  assert.equal(shots.length, 70);
  assert.equal(f.impacts.length, 70);
  assert.equal(f.weapons()[0].visiblePylonCount, 10);
  assert.ok(shots.every((e, i) => e.pylonIndex === i % 10));
  assert.equal(f.weapons()[1].ammo, 25);
  assert.notEqual(f.state.flightState, 'rtb');
});

test('小牛失锁等待后取消，复照后四目标按序发射，不重复预留', () => {
  const f = fly(plus);
  const missile = { cmd: 'missile', targetPos: pt(300) };
  assert.ok(f.issue(missile).ok);
  f.base.fogQuery = () => ({ visible: false });
  f.finish();
  assert.equal(f.lost.length, 1);
  assert.equal(f.weapons()[0].ammo, 4);
  f.base.fogQuery = () => ({ visible: true });
  for (let i = 0; i < 4; i++) assert.ok(f.issue({ ...missile, targetPos: pt(300 + i * 50), queue: true }).ok);
  assert.equal(f.issue({ ...missile, queue: true }).ok, false);
  f.finish();
  const shots = f.events.filter(e => e.type === 'missile_fired');
  assert.deepEqual(shots.map(e => e.targetPos.x), [300, 350, 400, 450]);
  assert.equal(f.impacts.length, 4);
  assert.equal(f.weapons()[0].visiblePylonCount, 0);
  assert.equal(f.weapons()[1].ammo, 25);
});

test('小牛同向远点按射程与装填窗口分趟，批量与逐一追加顺序相同', () => {
  for (const queue of [true, false]) {
    const f = fly(plus);
    const points = [500, 550, 600, 4200].map(x => pt(x));
    f.base.fogQuery = () => ({ visible: true });
    if (queue) {
      for (const targetPos of points) assert.ok(f.issue({ cmd: 'missile', targetPos, queue }).ok);
    } else {
      assert.ok(f.issue({ cmd: 'missile', missileTargets: points }).ok);
    }
    assert.deepEqual([f.state.activeStrike, ...f.state.strikeQueue].map(p => p.missileTargets.length), [2, 1, 1]);
    assert.equal(f.weapons()[0].plannedCount, 4);
    f.finish();
    const shots = f.events.filter(e => e.type === 'missile_fired');
    assert.deepEqual(shots.map(e => e.targetPos.x), points.map(p => p.x));
    assert.ok(shots.slice(1).every((shot, i) => shot.at - shots[i].at >= 4 - 1e-6));
    assert.equal(f.weapons()[0].ammo, 0);
    assert.equal(f.impacts.length, 4);
  }
});

test('装填使当前窗口过期，下一趟保留剩余目标且不重复第一枚', () => {
  const f = fly(plus);
  f.base.fogQuery = () => ({ visible: true });
  f.issue({ cmd: 'missile', missileTargets: [pt(500), pt(1350)] });
  f.until(() => f.weapons()[0].ammo === 3);
  f.state.runTimer = 12;
  f.tick();
  assert.equal(f.weapons()[0].plannedCount, 1);
  f.finish();
  assert.deepEqual(f.events.filter(e => e.type === 'missile_fired').map(e => e.targetPos.x), [500, 1350]);
  assert.equal(f.weapons()[0].ammo, 2);
});
