import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from '../../public/assets/vendor/three/0.187.0/build/three.module.js';
import { buildAirspaceThunderIR, fillAirspaceThunderIR } from '../../src/音效索引/机炮物理声学引擎.mjs';
import { pushTracer } from '../../src/程序化地图/曳光弹表现.mjs';
import { buildGunshipRig } from '../../src/程序化地图/AC130J机体.mjs';
import { RealisticVfxEngine } from '../../src/程序化地图/写实爆炸特效.mjs';
import { sideDischarge, sideImpact } from '../../src/程序化地图/AC130J火力表现.mjs';
import { FixedWingBaseController, getFixedWingSpec } from '../../src/程序化地图/固定翼底座.mjs';
import { orderSideFire, releaseSideFire, sideWindow } from '../../src/程序化地图/AC130J侧射.mjs';

const center = { x: 0, z: 0 };
function rig(inboundEntry = null) {
  const f = new FixedWingBaseController({ defaultTargetPos: center });
  const node = { position:{ set(x,y,z){Object.assign(this,{x,y,z});} }, rotation:{} };
  const u = { id:'test', slug:'US_AC130J', node };
  const st = f.attachUnit(u, { orbitCenter:center, inboundEntry });
  const [gun, shell] = st.weapons, c = st.side, hits = [];
  let stamp = 0;
  function run(seconds) {
    for (let i=0; i<Math.round(seconds*60); i++) {
      f.step(u,1/60,++stamp/60,{ onTargetImpact:p => hits.push(p) });
    }
  }
  function issue(w, targetPos=center, queue=false) {
    return f.issueStrikeCommand(u, { weaponId:w.id, targetPos, queue });
  }
  return { f, u, st, c, gun, shell, run, issue, hits };
}
test('并行与主线程使用相同的共享混响数据，保持两种采样率的双声道一致', () => {
  for (const sampleRate of [44100,48000]) {
    const frames=Math.round(3.6*sampleRate);
    const ctx={sampleRate,createBuffer(ch,n,sr){
      assert.deepEqual([ch,n,sr],[2,frames,sampleRate]);
      const tracks=[new Float32Array(n),new Float32Array(n)];
      return {getChannelData:i=>tracks[i]};
    }};
    const main=buildAirspaceThunderIR(ctx);
    const l=new Float32Array(frames),r=new Float32Array(frames);
    fillAirspaceThunderIR(l,r,sampleRate);
    assert.deepEqual(l,main.getChannelData(0));
    assert.deepEqual(r,main.getChannelData(1));
    assert.ok(l.some(v=>v>0) && r.some(v=>v<0));
  }
});

test('炮艇不接收高度命令，其他固定翼仍能切回原高度', () => {
  const { f, u, st } = rig();
  const initial = st.orbitAltitude;
  assert.equal(f.toggleAltitudeMode(u).ok, false);
  assert.equal(f.triggerCommand(u,'toggleAltitude').ok, false);
  assert.equal(st.orbitAltitude, initial);
  assert.equal(st.altitudeMode, 'high');
  const other = { ...u, id:'a10', slug:'US_A10' };
  const normal = f.attachUnit(other, { orbitCenter:center });
  assert.equal(f.toggleAltitudeMode(other).altitudeMode,'low');
  assert.equal(normal.orbitAltitude,normal.arch.lowAltitudeM);
  assert.equal(f.triggerCommand(other,'toggleAltitude').altitudeMode,'high');
  assert.equal(normal.orbitAltitude,normal.arch.highAltitudeM);
});

test('侧射曳光不超过已飞距离，混色按实际击发计数，气痕及普通机炮仍走原通道', () => {
  const calls = [];
  const fx = { tracerColorMode:'mixed', tracerEmittedGreen:0, tracerEmittedRed:0, fumerEmittedCount:0,
    _ordnanceFrameCount:0, _pushFrameCone:(...args)=>calls.push(args) };
  const draw = p => {
    pushTracer(fx,p,1,0,0,0);
    return calls.at(-1);
  };
  const shot = {kind:'tracer30mm', weaponId:'bushmaster_30', x:1,y:2,z:3, traveledDist:5,roundIndex:1};
  let r=draw(shot);
  assert.equal(r[0],7);
  assert.equal(r[4],-1);
  assert.equal(r[9],5);
  assert.ok(r[11]<0);
  assert.ok(draw({...shot, roundIndex:2})[11]>0);
  assert.equal(draw({...shot, weaponId:'gau8_30mm'})[0],4);
  fx.tracerColorMode='auto';
  const shell={...shot,kind:'shell105',traveledDist:60};
  r=draw(shell);
  assert.equal(r[0],8);
  assert.equal(r[11],20);
  assert.ok(r[9]<draw({...shot,traveledDist:60})[9]);
  fx.tracerColorMode='green';
  assert.ok(draw(shell)[11]<0);
  fx.tracerColorMode='none';
  assert.ok(draw(shot)[11]>=50 && draw(shell)[11]>=50);
  assert.equal(fx.fumerEmittedCount,2);
  assert.equal(calls.length,8);
});

test('仅 Ghostrider 默认挂双炮，弹药对象互相独立', () => {
  const { gun, shell } = rig();
  assert.deepEqual([gun.ammo,shell.ammo], [1000,100]);
  assert.deepEqual([gun.damage,shell.damage,gun.pen ?? gun.sourceRef.pen,shell.sourceRef.pen], [3,11,30,105]);
  assert.equal(gun.maxRangeM,1600);
  assert.equal(shell.cooldownSec,7);
  assert.ok(!getFixedWingSpec('US_AC130U').createWeapons().some(w => w.id === gun.id));
  gun.ammo = 0;
  assert.equal(rig().gun.ammo,1000);
});
test('左舷朝向圆心，持续两圈保持高度与半径，绝不自动射击', () => {
  const { f, u, st, c, gun, run } = rig();
  for (let i=0; i<28; i++) {
    run(1);
    const {x,z} = u.node.position;
    assert.ok(Math.abs(Math.hypot(x,z)-195)<2);
    assert.ok(st.rollDeg > 0);
    assert.ok(sideWindow(st,gun,center).ready);
  }
  assert.equal(c.shots,0);
  assert.equal(f.toggleOrbitAutoFire(u).ok,false);
});
test('坐标命令不改变盘旋，逐弹经公共弹道结算', () => {
  const { c, gun, st, run, issue, hits } = rig();
  assert.ok(issue(gun,{x:9,z:15}).ok);
  run(5);
  assert.equal(c.shots,6);
  assert.equal(gun.ammo,994);
  assert.deepEqual(st.orbitCenter,center);
  assert.equal(hits.length,6);
  assert.ok(hits.every(h=>h.damage===3 && h.weaponId===gun.id && h.pen===30));
});
test('射界外单发等待转入，覆盖外拒绝且保留原队列', () => {
  const { shell, st, run, issue, c } = rig();
  const p={ x:350,z:140 };
  const view=sideWindow(st,shell,p,true);
  assert.equal(view.label,'等待转入');
  assert.ok(view.arcs.some(a=>a.open)&&view.arcs.some(a=>!a.open));
  assert.ok(issue(shell,p).ok);
  assert.equal(issue(shell,{x:2800,z:0}).ok,false);
  run(.5); assert.equal(shell.ammo,100);
  run(14); assert.equal(shell.ammo,99);
  assert.equal(c.queue.length,0);
});
test('持续压制松开后没有补射，未入射界时松开也不留意图', () => {
  const { gun, st, c, run } = rig();
  orderSideFire(st,gun,{x:350,z:140},{hold:true});
  run(.2); releaseSideFire(st); run(14);
  assert.equal(gun.ammo,1000);
  orderSideFire(st,gun,center,{hold:true});
  run(1); c.hold.target={x:32,z:-4}; run(2.5);
  assert.ok(c.shots>6);
  assert.equal(c.lastShot.x,32);
  releaseSideFire(st);
  const n = c.shots;
  run(4); assert.equal(n,c.shots);
});
test('独立装填、混合排队、切换目标与余弹预留', () => {
  const { f,u, gun, shell, issue, run, c } = rig();
  issue(shell); issue(gun,center,true); issue(shell,center,true);
  run(2); assert.equal(shell.ammo,99); assert.equal(gun.ammo,994);
  assert.ok(shell.cooldownRemaining>4);
  assert.equal(f.getPlannedWeaponTargetCount(u,shell.id),1);
  run(6); assert.equal(shell.ammo,98);
  gun.ammo=7;
  assert.equal(issue(gun).plannedCount,6);
  assert.equal(issue(gun,center,true).plannedCount,1);
  assert.equal(issue(gun,center,true).ok,false);
  run(5); assert.equal(c.queue.length,0); assert.equal(gun.ammo,0);
  assert.equal(issue(gun).ammoExhausted,true);
});
test('停火清除火力队列，保留待执行转场，取消转场后无补射', () => {
  const { f,u,st,c,gun,shell,issue,run } = rig();
  issue(gun); issue(shell,center,true);
  run(.25);
  f.setOrbitZone(u,{x:820,z:440},200,{append:true});
  assert.equal(c.transfers.length,1);
  assert.deepEqual(st.orbitCenter,center);
  f.triggerCommand(u,'stopFire');
  const n=c.shots;
  assert.equal(c.queue.length,0);
  run(.1); assert.equal(st.flightState,'sprint');
  f.triggerCommand(u,'abortSide');
  run(2); assert.equal(c.shots,n);
  assert.equal(st.flightState,'orbit');
});
test('右键覆盖和追加转场顺序生效，半径按机型约束，抵达后才开火', () => {
  const { f,u,st,c,gun,issue,run } = rig();
  issue(gun);
  f.setOrbitZone(u,{x:600,z:700},800);
  assert.equal(c.queue.length,0);
  assert.equal(st.orbitRadius,340);
  f.setOrbitZone(u,{x:-400,z:700},30,{append:true});
  run(44);
  assert.equal(st.flightState,'orbit');
  assert.deepEqual(st.orbitCenter,{x:-400,z:700});
  assert.equal(st.orbitRadius,140);
  assert.equal(c.shots,0);
  issue(gun,st.orbitCenter); run(3);
  assert.equal(c.shots,6);
});
test('四向进场中只等待，转入左舷后打击', () => {
  for (const [spawnX,spawnZ] of [[0,4500],[0,-4500],[4500,0],[-4500,0]]) {
    const {st,c,gun,issue,run}=rig({spawnX,spawnZ});
    issue(gun); run(8);
    assert.equal(c.shots,0);
    run(46);
    assert.equal(st.flightState,'orbit');
    assert.equal(c.shots,6);
    assert.ok(st.rollDeg>0);
  }
});
test('失焦只解除持续意图，取消和返航清除待执行命令，燃油红线无法召回', () => {
  const { f,u,st,c,shell,issue,run } = rig();
  issue(shell); issue(shell,center,true);
  releaseSideFire(st); assert.equal(c.queue.length,2);
  f.setFuelRatio(u,0.01); run(.2);
  assert.ok(st.bingoLockedRtb);
  assert.equal(st.flightState,'rtb');
  assert.equal(c.queue.length,0);
  assert.equal(f.setOrbitZone(u,center).ok,false);
  assert.equal(f.triggerCommand(u,'orbit',center).ok,false);
  assert.equal(issue(shell).ok,false);
  assert.equal(shell.ammo,100);
});
test('仅双炮全部耗尽自动返航，允许召回和重置', () => {
  const { f,u,st,gun,shell,issue,run } = rig();
  gun.ammo = 0;
  run(.5); assert.equal(st.flightState,'orbit');
  shell.ammo = 1;
  issue(shell); run(.1);
  assert.equal(st.rtbReason,'winchester');
  assert.equal(f.cancelEvacuate(u).ok,true);
  f.triggerCommand(u,'reset'); run(.5);
  assert.deepEqual([gun.ammo,shell.ammo,shell.cooldownRemaining],[1000,100,0]);
});

test('炮艇动件与描边使用实例私有网格，归档和别的实例保持原样', () => {
  const geo = new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute([
    4.5,4.5,-6.05, 4.7,4.5,-6.05, 4.6,5.5,-6.05,
    -3,1.6,-7.4, -2.4,1.6,-7.4, -3,1.7,-7.4,
    -1,2,0, 1,2,0, 1,3,0,
  ],3));
  geo.setIndex([0,1,2,3,4,5,6,7,8]);
  const source = new T.Mesh(geo), child = new T.Mesh(geo);
  child.userData.isStylizedOutline = true;
  source.add(child);
  const copy = source.clone(), body = new T.Group();
  const animation = buildGunshipRig(T,copy,body);
  assert.deepEqual(animation.snapshot().removed,[1,1]);
  assert.equal(copy.geometry.index.count,3);
  assert.equal(copy.children[0].geometry,copy.geometry);
  assert.equal(source.geometry.index.count,9);
  assert.equal(body.getObjectByName('six_blade_propellers').count,4);
  let released = false;
  copy.geometry.addEventListener('dispose',()=>{ released = true; });
  animation.dispose();
  assert.ok(released);
  assert.equal(body.children.length,0);
});

test('两炮后坐独立，随动炮口落在左舷，停止演示后归零', () => {
  const body = new T.Group(), animation = buildGunshipRig(T,new T.Group(),body);
  const side = {aim:{x:100,z:0}};
  animation.step(.1,side,0);
  const front = animation.fire('bushmaster_30');
  animation.step(.025,side,0);
  const [a,b] = animation.snapshot().recoil;
  assert.ok(a>0 && b===0);
  const rear = animation.fire('m102_105');
  assert.ok(front.x>0 && rear.x>front.x && rear.z<0 && front.z>0);
  animation.step(.18,side,0);
  const [c,d] = animation.snapshot().recoil;
  assert.ok(c===0 && d>a);
  animation.demo(.1,true);
  animation.demo(.1,false);
  assert.deepEqual(animation.snapshot().recoil.map(Math.abs),[0,0]);
  assert.equal(animation.snapshot().phase,0);
  animation.dispose();
});

test('炮艇专用声源、光电回传和弹着大小互相独立，视锥外只留弹坑', () => {
  const {gun,shell,st} = rig();
  const events=[], blasts=[], smoke=[], cones=[], craters=[];
  const audio={scheduleWorldEvent:(key,p,o)=>events.push({key,...o})};
  const take=list=>{const slot={};list.push(slot);return slot;};
  const fx={_allocBlast:()=>take(blasts),_allocSmoke:()=>take(smoke),_allocFreeSmokeOnly:()=>take(smoke),_allocCone:()=>take(cones),
    _isInFrustum:()=>true, _addCrater:(_,r)=>craters.push(r), sparkStreakEmittedCount:0};
  const pos={x:1,y:1,z:0}, dir={x:1,y:0,z:0};
  const round={kind:'tracer30mm',vx:100,vz:0,impactAudioKey:gun.impactAudioKey,explosionTier:gun.explosionTier};
  sideDischarge(fx,audio,st,gun,pos,dir,0);
  assert.equal(events[0].monitor,null);
  assert.equal(events[0].key,'SFX_VEH_AUTOCANNON_30mm_Bushmaster2_US');
  assert.equal(events[0].pitchJitter,0);
  assert.ok(events[0].maxDurationSec>1 && !events[0].subPunch);
  st.side.focus=center;
  sideDischarge(fx,audio,st,shell,pos,dir,1);
  assert.ok(events[1].monitor && events[1].maxDurationSec>events[0].maxDurationSec);
  assert.ok(cones[1].sz>cones[0].sz);
  sideImpact(fx,audio,st,round,pos,2);
  sideImpact(fx,audio,st,round,pos,2.16);
  assert.equal(events.length,3);
  assert.equal(events[2].key,'SFX_Explosion_30mm_RadioFuse');
  assert.ok(!events[2].subPunch && !events[2].pitchJitter);
  sideImpact(fx,audio,st,{...round,kind:'shell105',impactAudioKey:shell.impactAudioKey},pos,3);
  assert.equal(new Set(events.map(e=>e.key)).size,4);
  assert.ok(craters[2]>craters[0] && blasts.some(b=>b.layerKind===5));
  const total=blasts.length+cones.length+smoke.length;
  fx._isInFrustum=()=>false;
  sideImpact(fx,audio,st,round,pos,4);
  assert.equal(craters.length,4);
  assert.equal(blasts.length+cones.length+smoke.length,total);
});

function impactFixture(t) {
  const fx = new RealisticVfxEngine({THREE:T,scene:new T.Scene()});
  t.after(()=>fx.dispose());
  const {st} = rig();
  const pos = {x:0, y:.15, z:0};
  function fire(heavy, index=1, time=0) {
    const round = {kind:heavy?'shell105':'tracer30mm',roundIndex:index,vx:100,vz:0,
      explosionTier:heavy?'medium':'light'};
    sideImpact(fx,null,st,round,pos,time);
    return fx._smokeSlots.filter(s=>s.active);
  }
  function step(n) {
    for (let i=0; i<n; i++) fx.update(1/60);
  }
  return {fx,fire,step};
}

test('机炮逐发掀土，重炮外尘先行、烟柱上升，散去后归还实例池', t=>{
  const {fx,fire,step} = impactFixture(t);
  const light = fire(false);
  const tip = light.find(s=>s.layerKind===5 && s.vy>15);
  assert.ok(tip?.vx>0 && light.some(s=>s.layerKind===2 && s.y<tip.y));
  const shape = light.map(s=>[s.vx,s.vy,s.vz,s.seed,s.life]);
  fx.clearAll();
  assert.deepEqual(fire(false,1,123).map(s=>[s.vx,s.vy,s.vz,s.seed,s.life]),shape);
  fx.clearAll();
  assert.notDeepEqual(fire(false,2).map(s=>[s.vx,s.vy,s.vz,s.seed,s.life]),shape);
  step(120);
  assert.equal(fx.smokeChunkPool.count,0);
  const shell = fire(true);
  const dust = shell.filter(s=>s.layerKind===5);
  const warm = dust.filter(s=>s.heatGain>.6), edge = dust.filter(s=>s.heatGain<.5);
  const crown = shell.filter(s=>s.layerKind===2 && s.clusterHeightNorm>.7);
  const radius = s=>Math.hypot(s.x,s.z);
  const meanRadius = group=>group.reduce((sum,s)=>sum+radius(s),0)/group.length;
  assert.ok(crown.length && warm.length && edge.length);
  step(36);
  assert.ok(meanRadius(edge)>meanRadius(warm)*1.35);
  assert.ok(Math.min(...crown.map(s=>s.y))>Math.max(...dust.map(s=>s.y)));
  assert.ok(fx.getStats().poolDrawCalls<=6);
  step(144);
  assert.ok(crown.some(s=>s.active) && dust.every(s=>!s.active));
  step(130);
  assert.ok(shell.every(s=>!s.active),'双炮的烟尘均应归还，弹坑会独立补发余烟');
  step(110);
  assert.equal(fx.smokeChunkPool.count,0);
});

test('双炮随视距减少实例，烟尘池饱和时只保留必要层', t=>{
  const {fx,fire} = impactFixture(t);
  for (const heavy of [false,true]) {
    const [near,mid,far] = [74,720,1600].map(span=>{
      fx.clearAll();
      fx.setFrameCamera(null,span);
      const slots = fire(heavy);
      assert.ok(slots.some(s=>s.layerKind===0) && slots.some(s=>s.layerKind===2));
      return slots.length;
    });
    assert.ok(near>mid && mid>far && near<=(heavy?56:9));
    fx.clearAll();
    fx.setFrameCamera(null,74);
    for (const s of fx._smokeSlots) {
      s.active=true; s.age=.8; s.life=1; s.layerKind=3;
    }
    const used = fire(heavy).filter(s=>s.age===0);
    assert.ok(used.length<= (heavy?22:2) && used.some(s=>s.layerKind===2));
    assert.ok(!used.some(s=>s.layerKind===1));
  }
});

test('光电在整圈方位、四倍弹着小窗与双画幅保持正立，指针和地形拾取同向', async () => {
  const { registerHooks } = await import('node:module');
  const root = new URL('../../public/assets/vendor/three/0.187.0/', import.meta.url);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'three') return next(new URL('build/three.module.js',root).href,context);
      if (specifier.startsWith('three/addons/')) return next(new URL(specifier.replace('three/addons/','examples/jsm/'),root).href,context);
      return next(specifier, context);
    },
  });
  try {
    const { createSensor } = await import('../../src/程序化地图/实战/光电镜头.mjs');
    const sensor = createSensor({ camera:new T.OrthographicCamera(-1,1,1,-1,.1,6000), support:{ heightAt:()=>0 } });
    const st = { unit:{ node:{ position:new T.Vector3() } } };
    const pos = st.unit.node.position;
    const pip = sensor.view.clone();
    for (const aspect of [960/540,1280/540]) for (const zoom of [.6,1.5,4,8]) {
      for (let deg=0; deg<360; deg+=15) {
        const a = deg*Math.PI/180, x = Math.sin(a), z = -Math.cos(a);
        pos.set(-195*x-.62,215-.67,-195*z-12.9);
        for (const cam of [sensor.view,pip]) {
          sensor.orient(st,center,zoom,aspect,cam);
          const roof = new T.Vector3(0,10,0).project(cam);
          const foot = new T.Vector3(0,0,0).project(cam);
          assert.ok(roof.y > foot.y && Math.abs(roof.x-foot.x)<1e-7, '屋顶应在墙脚正上方');
          assert.ok(Math.abs(foot.x)+Math.abs(foot.y)<1e-7, '观测点应保持居中');
          assert.ok(Math.abs(Math.sin((sensor.bearing(cam)-deg)*Math.PI/360))<1e-6);
        }
        const top = sensor.pick(.5,.25), right = sensor.pick(.75,.5);
        assert.ok(top.x*x+top.z*z>0 && right.z*x-right.x*z>0, '向上看向远方，向右移到镜头右侧');
      }
    }
    const prev = sensor.bearing();
    pos.set(-.62,215-.67,-12.9);
    sensor.orient(st,center,4,16/9);
    assert.ok(Math.abs(sensor.bearing()-prev)<1e-6, '垂直俯视时应保留原方位');
    assert.ok(sensor.view.matrixWorld.elements.every(Number.isFinite));
    sensor.dispose();
  } finally {
    hooks.deregister();
  }
});
