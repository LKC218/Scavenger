/** 第五批。覆盖实际发射、途中失锁、混合弹药预留和指令序号。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fly, pt } from './战术支援飞行模拟.mjs';
import { FIXED_WING_REGISTRY } from '../../src/程序化地图/固定翼底座.mjs';
import { buildBombPreview, collectFixedWingStrikeNodes } from '../../src/交互系统/固定翼指令预览.mjs';
import { dispatchAirStrikes } from '../../src/程序化地图/实战/固定翼战术支援指挥.mjs';

const light = 'f35b_gbu53', heavy = 'f35b_gbu55';
const order = (weaponId, x, queue = true) => ({ cmd: 'bomb', weaponId, targetPos: pt(x), queue });
const nodes = f => collectFixedWingStrikeNodes(f.base.getPredictedFlightPath(f.unit));
const drops = f => f.events.filter(e => e.type === 'bomb_dropped');
const ammo = f => f.weapons().map(w => [w.ammo, w.plannedCount, w.availableAmmo]);

test('32 个注册标识均有正式构型，A-10C 独立实现，RQ-170 无武装', () => {
  const all = Object.values(FIXED_WING_REGISTRY);
  assert.equal(all.length, 32);
  assert.deepEqual(all.filter(x => !x.taskFamily).map(x => x.slug), ['US_A10']);
  assert.equal(all.filter(x => x.createWeapons().some(w => w.id.endsWith('_ground_std'))).length, 0);
  assert.deepEqual(FIXED_WING_REGISTRY.US_RQ170.createWeapons(), []);
});

for (const dt of [1/60, 0.1]) {
  test('大黄蜂 8 枚齐射、左右交替、四组后保留空筒及机炮，步长 ' + dt, () => {
    const f = fly('US_FA18C', dt);
    f.base.fogQuery = () => ({ visible: false });
    const axis = { cmd: 'rocket', startPos: pt(-150), endPos: pt(150), queue: true };
    for (let n = 0; n < 4; n++) assert.equal(f.issue(axis).ok, true);
    assert.deepEqual(ammo(f), [[32,32,0],[58,0,58]]);
    assert.equal(f.issue(axis).ok, false);
    f.until(() => f.weapons()[0].ammo === 24);
    f.finish(200);
    assert.deepEqual(ammo(f), [[0,0,0],[58,0,58]]);
    assert.equal(f.weapons()[0].visiblePylonCount, 8);
    const events = f.events.filter(e => e.type === 'rocket_fired');
    const ports = f.state.spec.hardpoints.pylons;
    assert.deepEqual(events.map(e => e.pylonIndex), Array.from({length:32}, (_, i) => i % 8));
    for (let i = 0; i < 8; i+=2) assert.ok(ports[i].pos[0] * ports[i+1].pos[0] < 0);
    assert.equal(f.impacts.length, 32);
    assert.equal(f.audio.filter(k => k === 'SFX_GENERIC_ROCKETPOD_Medium').length, 32);
    assert.equal(f.issue({ cmd:'strafe', targetPos:pt(30) }).ok, true);
    f.finish();
    assert.equal(f.weapons()[1].ammo,48);
  });
}
test('火箭齐射中止只结算已离架弹，重设盘旋后不补射', () => {
  const f = fly('US_FA18C');
  assert.ok(f.issue({ cmd:'rocket', startPos:pt(-150), endPos:pt(150) }).ok);
  f.until(() => f.weapons()[0].ammo === 29);
  assert.ok(f.base.setOrbitZone(f.unit, pt(10)).ok);
  f.finish();
  for (let k = 0; k < 100; k++) f.tick();
  assert.equal(f.impacts.length, 3);
  assert.equal(f.events.filter(e => e.type === 'rocket_fired').length, 3);
  assert.deepEqual(ammo(f), [[29,0,29],[58,0,58]]);
});

test('双座型仅跳过失锁的第二枚重弹，余下挂点及吊舱保持一致', () => {
  const f = fly('US_FA18D');
  let lit = true;
  f.base.fogQuery = x => ({visible:lit || x !== 0});
  assert.ok(f.issue({cmd:'bomb',dropPoints:[pt(-270),pt(0),pt(270),pt(540)]}).ok);
  lit = false;
  f.finish();
  assert.deepEqual(f.lost.map(e=>e.targetIndex), [1]);
  assert.deepEqual(drops(f).map(e=>e.dropIndex), [0,2,3]);
  assert.equal(f.impacts.length, 3);
  assert.deepEqual(ammo(f), [[1,0,1],[58,0,58]]);
  assert.equal(f.weapons()[0].visiblePylonCount,1);
  assert.equal(f.state.spec.hardpoints.pylons.filter(p=>p.weaponId==='designation_pod').length,1);
});

test('F-35A 两舱交替，八点预留与消耗分开，余弹耗尽后仍能短点射', () => {
  const f = fly('US_F35A');
  assert.ok(f.issue({cmd:'bomb',dropPoints:Array.from({length:8},(_,i)=>pt(250*i-880))}).ok);
  assert.deepEqual(ammo(f),[[8,8,0],[18,0,18]]);
  f.until(()=>drops(f).length===3);
  assert.deepEqual(ammo(f),[[5,5,0],[18,0,18]]);
  f.finish(200);
  const ports = f.state.spec.hardpoints.pylons;
  assert.equal(f.impacts.length,8);
  assert.ok(ports.every(p=>p.internal));
  const indices = drops(f).map(e=>e.pylonIndex);
  assert.equal(new Set(indices).size,8);
  assert.ok(indices.every((n,i)=>i===0 || ports[n].pos[0]*ports[indices[i-1]].pos[0]<0));
  assert.equal(f.issue({cmd:'strafe',targetPos:pt(0)}).ok,true);
  f.finish();
  assert.equal(f.weapons()[1].ammo,13);
});

test('混装必须显式选弹，试飞快捷入口与正式指令相同，不得自动换弹', () => {
  const f = fly('US_F35B');
  assert.equal(f.issue({cmd:'bomb',targetPos:pt(0)}).ok,false);
  assert.equal(f.base.triggerCommand(f.unit,'bomb',pt(0)).ok,false);
  assert.equal(f.base.triggerCommand(f.unit,'bomb',pt(0),{weaponId:'fake'}).ok,false);
  assert.ok(f.base.triggerCommand(f.unit,'bomb',pt(0),{weaponId:heavy}).ok);
  f.finish();
  assert.deepEqual(ammo(f),[[3,0,3],[0,0,0]]);
  assert.equal(f.issue(order(heavy,10)).ok,false);
  assert.equal(f.issue({cmd:'strafe',targetPos:pt(10)}).ok,false);
  assert.equal(f.impacts[0].weaponId,heavy);
});

test('轻重轻轻三次提交统一编号，失锁跳过第 2 点，重弹解锁后可重新指定', () => {
  const f = fly('US_F35B');
  let lit = true;
  f.base.fogQuery = x => ({visible:lit || x!==0});
  assert.ok(f.issue(order(light,-300,false)).ok);
  const preview = buildBombPreview(f.weapons()[1],{dropPoints:[pt(0)]},true,f.base.fogQuery);
  assert.equal(preview.offset,1);
  assert.equal(preview.capacity,1);
  assert.ok(f.issue(order(heavy,0)).ok);
  assert.ok(f.issue({weaponId:light,cmd:'bomb',dropPoints:[pt(300),pt(600)],queue:true}).ok);
  const before = nodes(f);
  const target = { ...f.state.targetPos };
  assert.equal(f.base.triggerCommand(f.unit, 'bomb', pt(124)).ok, false);
  assert.deepEqual(f.state.targetPos, target);
  assert.deepEqual(before.map(n=>n.pointIndex),[1,2,3,4]);
  assert.deepEqual(before.map(n=>n.modelLabel),['GBU-53','GBU-55','GBU-53','GBU-53']);
  assert.ok(before[1].outerR>before[0].outerR);
  assert.deepEqual(ammo(f),[[3,3,0],[1,1,0]]);
  assert.equal(f.issue(order(heavy,50)).ammoExhausted,true);
  assert.equal(f.issue(order(light,4800,false)).ok,false);
  assert.deepEqual(nodes(f),before);
  lit=false;
  f.until(()=>f.lost.length>0);
  assert.deepEqual(nodes(f).map(n=>n.pointIndex),[3,4]);
  assert.equal(f.weapons()[1].availableAmmo,1);
  assert.equal(f.weapons()[1].nextDropOffset,4);
  f.finish(200);
  assert.deepEqual(f.lost.map(e=>[e.weaponId,e.targetIndex]),[[heavy,1]]);
  assert.deepEqual(drops(f).map(e=>e.dropIndex),[0,2,3]);
  assert.deepEqual(ammo(f),[[0,0,0],[1,0,1]]);
  assert.equal(f.issue(order(heavy,0)).fogBlocked,true);
  lit=true;
  assert.ok(f.issue(order(heavy,0,false)).ok);
  f.finish();
  assert.deepEqual(f.impacts.map(e=>e.weaponId),[light,light,light,heavy]);
  assert.deepEqual(ammo(f),[[0,0,0],[0,0,0]]);
  assert.equal(new Set(drops(f).map(e=>e.pylonIndex)).size,4);
  assert.equal(f.audio.filter(k=>k==='BA_Whistle_Bomb_Big').length,1);
  assert.equal(f.audio.filter(k=>k==='BA_Whistle_Bomb_Small').length,3);
});

test('混选逐机验弹，改派清空预留，中止不吞掉已离架弹', () => {
  const f=fly('US_F35B'), g=fly('US_F35A');
  const receipt=dispatchAirStrikes([g,f], plane=>plane.issue(order(heavy,200,false)));
  assert.equal(receipt.acceptedCount,1);
  assert.equal(receipt.rejectedCount,1);
  assert.deepEqual(ammo(g),[[8,0,8],[18,0,18]]);
  assert.ok(f.issue(order(light,0,false)).ok);
  assert.deepEqual(ammo(f),[[3,1,2],[1,0,1]]);
  assert.ok(f.issue(order(heavy,700)).ok);
  f.until(()=>drops(f).length===1);
  f.base.setOrbitZone(f.unit,pt(10));
  f.finish();
  assert.deepEqual(ammo(f),[[2,0,2],[1,0,1]]);
  assert.deepEqual(f.impacts.map(e=>e.weaponId),[light]);
});

for (const slug of ['US_FA18C', 'US_FA18D', 'US_F35A', 'US_F35B']) {
  test(slug + ' 低油强制返航取消未发任务，不得召回、改派或扣弹', () => {
    const f = fly(slug, 0.1);
    const initial = ammo(f);
    const attack = { weaponId: f.weapons()[0].id, targetPos: pt(1450) };
    f.until(() => f.state.fuelPct <= f.state.bingoThresholdPct + 0.5, 400);
    assert.ok(f.issue(attack).ok);
    if (slug === 'US_F35B') assert.ok(f.issue(order(heavy, 300)).ok);
    f.until(() => f.state.bingoLockedRtb, 6);
    assert.equal(f.state.flightState, 'rtb');
    assert.equal(f.base.cancelEvacuate(f.unit).bingoLocked, true);
    assert.equal(f.issue(attack).bingoLocked, true);
    for (const cmd of ['approach', 'orbit', 'sprint']) {
      assert.equal(f.base.triggerCommand(f.unit, cmd, pt(0)).bingoLocked, true);
    }
    assert.equal(f.state.flightState, 'rtb');
    assert.deepEqual(ammo(f), initial);
    f.until(() => f.state.evacuated, 60);
    assert.equal(f.impacts.length, 0);
    assert.equal(f.issue(attack).ok, false);
  });
}

test('混装任务中坠毁，未离架弹不得继续投放或用快捷命令复活', () => {
  const f = fly('US_F35B');
  assert.ok(f.issue(order(light, 300)).ok);
  assert.ok(f.issue(order(heavy, -400)).ok);
  assert.ok(f.base.triggerCommand(f.unit, 'crash', pt(0)).ok);
  assert.equal(f.issue(order(light, 200)).ok, false);
  assert.equal(f.base.cancelEvacuate(f.unit).ok, false);
  assert.equal(f.base.issueDirectSprint(f.unit, pt(0)).ok, false);
  f.until(() => f.state.crashed);
  assert.equal(f.base.triggerCommand(f.unit, 'bomb', pt(0), {weaponId: heavy}).ok, false);
  assert.equal(f.state.flightState, 'crashed');
  assert.equal(f.impacts.length, 0);
  assert.deepEqual(ammo(f), [[3,0,3], [1,0,1]]);
});
