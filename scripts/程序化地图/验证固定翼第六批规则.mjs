/** 第六批。计数必须覆盖整架次，场内离架与目标边界分别校验。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fly, pt } from './战术支援飞行模拟.mjs';
import { insideBattlefield, planBombLine } from '../../src/程序化地图/固定翼投弹规划.mjs';
import { FIXED_WING_REGISTRY as registry } from '../../src/程序化地图/固定翼底座.mjs';
import { buildBombPreview } from '../../src/交互系统/固定翼指令预览.mjs';
import { airLabLoadout, weaponWheelSlot } from '../../src/程序化地图/实战/固定翼战术支援指挥.mjs';
import { deriveVehicleDetailSpec } from '../../src/程序化地图/数值基底与倍率规范.mjs';

const status = f => f.base.getTacticalState(f.unit);
const events = (f, type) => f.events.filter(e => e.type === type);
const line = (weaponId, a, b, z = 0) => ({ weaponId, startPos: pt(a, z), endPos: pt(b, z), queue: true });
const submit = (f, order) => {
  const result = f.issue(order);
  assert.ok(result.ok, result.reason);
};
const light = 'b52h_mk82', heavy = 'b52h_mk84';

for (const [slug, hp, fuel, rearm, ids, fire] of [
  ['US_B52H', 30, 540, 45, [518, 708], [[26,48,48],[56,85,75]]],
  ['US_B2', 30, 540, 45, [705], [[56,85,75]]],
  ['US_F117', 20, 540, 45, [291], [[56,85,75]]],
  ['US_F15EX', 20, 360, 40, [288,291,295], [[26,48,48],[56,85,75],[1.25,40,17]]],
]) test(slug + ' · 来源字段、燃油档位、命令与试飞提示', () => {
  const spec = registry[slug], weapons = spec.createWeapons();
  assert.equal(spec.sourceRef.hp, hp);
  assert.deepEqual(weapons.map(w => w.sourceRef.ammoId), ids);
  assert.deepEqual(weapons.map(w => [w.damage, w.sourceRef.pen, w.splashOuterM]), fire);
  const detail = deriveVehicleDetailSpec(spec);
  assert.deepEqual([detail.fuel.maxSec, detail.fuel.rearmCooldownSec], [fuel, rearm]);
  assert.equal(spec.capabilities.afterburner, slug === 'US_F15EX');
  assert.equal(spec.capabilities.contrail, slug !== 'US_F117');
  for (const [kind, keys] of [['kbm', ['1','2','3']], ['xbox', ['RT+Y','RT+B','RT+X']], ['ps5', ['R2+△','R2+○','R2+□']]]) {
    assert.deepEqual(airLabLoadout(weapons, kind).rows.map(w => w.key), keys.slice(0, ids.length));
  }
  const slots = weapons.map((w,i) => weaponWheelSlot(w, i, w.id, ''));
  assert.equal(new Set(slots.map(s => s.id)).size, weapons.length);
  assert.deepEqual(slots.map(s => s.weaponId), weapons.map(w => w.id));
});

test('拖线预览与提交同界，拒绝超额、图外、非数坐标不干扰旧计划', () => {
  const f = fly('US_B52H');
  const w = f.weapons()[0];
  assert.equal(w.dropSpacingM, 175);
  assert.equal(planBombLine(w, pt(-875), pt(875)).points.length, 11);
  assert.equal(planBombLine(w, pt(0), pt(2)).points.length, 1);
  submit(f, line(heavy,-175,175));
  const before = status(f);
  for (const [a,b] of [[-3850,4025], [-4426,-4250], [4574,4576], [0,NaN]]) {
    const order = line(light,a,b);
    assert.ok(buildBombPreview(w,order,true).reason);
    assert.equal(f.issue(order).ok,false);
    assert.deepEqual(status(f),before);
  }
});

for (const dt of [1/60,0.08,0.095,0.1]) test('两条贴边反向走廊 45 + 18，步长 ' + dt, () => {
  const f = fly('US_B52H', dt);
  f.base.fogQuery = () => ({ visible: false });
  submit(f, line(light,-4425,3275,-4150));
  submit(f, line(heavy,4575,1600,4850));
  assert.deepEqual(f.weapons().map(w => w.availableAmmo), [0,0]);
  f.finish(260);
  const drops = events(f,'bomb_dropped'), hits = events(f,'impact'), state = status(f);
  assert.equal(drops.length,63);
  assert.deepEqual(drops.map(e => e.dropIndex), Array.from({length:63}, (_,i) => i));
  assert.deepEqual(drops.map(e => e.pylonIndex), drops.map(e => e.dropIndex));
  assert.equal(hits.length, drops.length);
  for (const [i,event] of drops.entries()) {
    assert.ok(insideBattlefield(event.origin));
    assert.ok(insideBattlefield(event.targetPos));
    const { x,z } = event.targetPos;
    assert.ok(Math.hypot(x-hits[i].pos.x,z-hits[i].pos.z)<3);
  }
  assert.equal(state.events.length,96);
  assert.deepEqual(state.counts, {fired:63,impacts:63,lost:0,byWeapon:{
    [light]:{fired:45,impacts:45,lost:0}, [heavy]:{fired:18,impacts:18,lost:0},
  }});
  state.counts.byWeapon[light].fired=0;
  assert.equal(status(f).counts.byWeapon[light].fired,45);
  if (state.evacuated) assert.equal(f.base.triggerCommand(f.unit,'resetAmmo').ok, false);
  assert.ok(f.base.triggerCommand(f.unit,'reset').ok);
  assert.equal(status(f).counts.fired,0);
  assert.equal(status(f).events.length,0);
  assert.deepEqual(f.weapons().map(w=>w.visiblePylonCount),[45,18]);
});

test('普通航弹保持离架航向，减速弹继续按减速曲线下落', () => {
  for (const slug of ['US_B52H','US_F16block52']) {
    const f=fly(slug);
    submit(f,{cmd:'bomb',weaponId:f.weapons()[0].id,targetPos:pt(500)});
    f.until(()=>f.state.projectiles.length>0);
    const p=f.state.projectiles[0];
    const speed=()=>Math.hypot(p.vx,p.vz), initial=speed();
    for(let i=0;i<12;i++) f.tick();
    if(slug==='US_B52H') {
      assert.equal(speed(),initial);
      assert.ok(p.levelFall && !p.retarded);
    } else assert.ok(p.retarded && speed()<initial);
  }
});

test('B-2 的第八点在离架前失锁，保留一枚并继续后八点', () => {
  const f=fly('US_B2');
  const dropPoints=Array.from({length:16},(_,i)=>pt(i*175-1225));
  submit(f,{cmd:'bomb',dropPoints});
  f.base.fogQuery=x=>({visible:x!==0});
  f.finish();
  assert.deepEqual(f.lost.map(e=>e.targetIndex),[7]);
  assert.deepEqual(events(f,'bomb_dropped').map(e=>e.dropIndex),dropPoints.map((_,i)=>i).filter(i=>i!==7));
  const {counts,weapons}=status(f);
  assert.deepEqual([counts.fired,counts.impacts,counts.lost],[15,15,1]);
  assert.deepEqual([weapons[0].availableAmmo,weapons[0].visiblePylonCount],[1,1]);
});

test('F-117 拒绝失联点，两枚用完不能凭空补充', () => {
  const f=fly('US_F117');
  const order={cmd:'bomb',dropPoints:[pt(-350),pt(50)]};
  f.base.fogQuery=x=>({visible:x<0});
  assert.equal(f.issue(order).fogBlocked,true);
  f.base.fogQuery=()=>({visible:true});
  submit(f,order);
  f.finish();
  assert.equal(status(f).counts.impacts,2);
  assert.equal(f.issue(order).ok,false);
  assert.equal(f.weapons()[0].ammo,0);
});

test('F-15EX 两种精投弹按队列独立分配，失去视野后机炮仍可扫射', () => {
  const f=fly('US_F15EX');
  const [a,b,c]=f.weapons();
  for(const [i,w] of [a,b,a,b].entries()) submit(f,{weaponId:w.id,targetPos:pt(i*300),queue:true});
  assert.deepEqual(f.weapons().map(w=>w.availableAmmo),[7,0,94]);
  assert.equal(f.issue({weaponId:b.id,targetPos:pt(0),queue:true}).ok,false);
  f.finish(240);
  assert.deepEqual(events(f,'bomb_dropped').map(e=>e.pylonIndex),[0,9,1,10]);
  f.base.fogQuery=()=>({visible:false});
  submit(f,line(c.id,-112.5,112.5));
  f.finish();
  assert.deepEqual(f.weapons().map(w=>w.ammo),[7,0,84]);
  assert.equal(status(f).counts.byWeapon[c.id].impacts,10);
  assert.equal(status(f).counts.impacts,14);
});
