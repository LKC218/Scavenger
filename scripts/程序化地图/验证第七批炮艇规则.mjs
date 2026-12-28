/** 纯 Node。使用生产控制器、三档机体归档、弹道和战场特效池。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { closeSync, openSync, readFileSync, readSync } from 'node:fs';
import { registerHooks } from 'node:module';
import * as THREE from '../../public/assets/vendor/three/0.187.0/build/three.module.js';
import { FixedWingBaseController, getFixedWingSpec } from '../../src/程序化地图/固定翼底座.mjs';
import { GUNSHIP_GUNS, GUNSHIP_MOUNTS } from '../../src/程序化地图/固定翼炮艇档案.mjs';
import { createGunshipWeapons, orderSideFire, releaseSideFire, sideWindow } from '../../src/程序化地图/AC130J侧射.mjs';
import { sideImpact } from '../../src/程序化地图/AC130J火力表现.mjs';
import { AirEventAudioEngine, AIR_EVENT_AUDIO_CATALOG } from '../../src/程序化地图/载具空间音效.mjs';
import { RealisticVfxEngine } from '../../src/程序化地图/写实爆炸特效.mjs';
import { pushTracer } from '../../src/程序化地图/曳光弹表现.mjs';
import { GLOBAL_BALANCE_SCALES } from '../../src/程序化地图/数值基底与倍率规范.mjs';

const center = { x: 0, z: 0 };
const slugU = 'US_AC130U';
const uIds = ['gau12_25', 'bofors_40', 'm102_105'];
const jIds = ['bushmaster_30', 'm102_105'];
function fixture(slug = slugU, orbitCenter = center) {
  const base = new FixedWingBaseController({ defaultTargetPos: orbitCenter });
  const unit = { id: 'test', slug, node: new THREE.Group() };
  const st = base.attachUnit(unit, { orbitCenter });
  const hits = [], sounds = [];
  let frame = 0;
  const events = {
    audioBridge: { scheduleWorldEvent: (key, p, opts) => sounds.push({ key, p, opts, frame }) },
    onTargetImpact: hit => hits.push(hit),
  };
  return {
    unit, base, st, hits, sounds,
    run(frames) {
      const end = frame + frames;
      while (frame < end) base.step(unit, 1 / 60, ++frame / 60, events);
    },
    order(slot, queue = false, targetPos = orbitCenter) {
      return base.issueStrikeCommand(unit, { weaponId: st.weapons[slot].id, targetPos, queue });
    },
  };
}

test('U 型三炮、J 型和旧型号的武器顺序及库存独立，其他机型无侧射工厂回退', () => {
  assert.deepEqual(createGunshipWeapons('US_A10'), []);
  for (const slug of Object.keys(GUNSHIP_GUNS)) {
    const { st, order, run } = fixture(slug);
    assert.ok(st.side);
    const list = st.weapons;
    assert.deepEqual(list.map(w => w.id), slug === slugU ? uIds : jIds);
    assert.deepEqual(list.map(w => w.ammo), slug === slugU ? [300,256,100] : [1000,100]);
    assert.ok(list.every(w => w.canTargetGround && !w.canTargetAir && w.maxRangeM === 1600));
    run(180);
    assert.equal(st.side.shots, 0);
    assert.ok(order(0).ok);
    run(1);
    assert.equal(list[0].ammo, list[0].maxAmmo - 1);
    assert.equal(getFixedWingSpec(slug).createWeapons()[0].ammo, list[0].maxAmmo);
  }
});

test('全局倍率分别作用一次，点射、匣数和总库存保持整数', () => {
  const scaled = createGunshipWeapons(slugU, {
    ...GLOBAL_BALANCE_SCALES, damageScale: 2, weaponRangeScale: .5, projectileSpeedScale: 1.5,
    combatTimeScale: .5, splashRadiusScale: 2,
  });
  assert.deepEqual(scaled.map(w => w.damage), [5,8,22]);
  assert.deepEqual(scaled.map(w => w.maxRangeM), [800,800,800]);
  assert.deepEqual(scaled.map(w => w.splashOuterM), [15,24,50]);
  assert.deepEqual(scaled.map(w => w.projectileSpeedMps), [900,900,750]);
  assert.deepEqual(scaled.map(w => w.cooldownSec), [.75,.3,3.5]);
  assert.deepEqual(scaled.map(w => w.salvoCount), [18,1,1]);
  assert.equal(scaled[0].shotInterval, .2);
  assert.equal(scaled[1].reloadSec, .75);
  assert.equal(scaled[1].magazineSize, 8);
});

test('三炮实际击发、弹着、伤害和音频随同一事件结算，匣内弹包含在库存里', () => {
  const { base, unit, st, run, hits, sounds } = fixture();
  st.side.focus = center;
  for (const w of st.weapons) {
    const result = base.triggerCommand(unit, w.actionCmd, center, { queue: true });
    assert.equal(result.plannedCount, w.salvoCount);
  }
  run(60*9);
  assert.deepEqual(st.weapons.map(w => w.ammo), [282,255,99]);
  assert.equal(st.weapons[1].magazineRemaining, 7);
  assert.equal(st.side.shots, 20);
  assert.equal(hits.length, 20);
  assert.equal(new Set(hits.map(h => h.projectileId)).size, 20);
  for (const w of st.weapons) {
    const impacts = hits.filter(h => h.weaponId === w.id);
    assert.equal(impacts.length, w.salvoCount);
    assert.ok(impacts.every(h => h.damage === w.damage && h.radius === w.splashOuterM && h.pen === w.sourceRef.pen));
    assert.ok(impacts.every(h => Math.hypot(h.pos.x,h.pos.z) < 1));
    for (const key of [w.fireAudioKey,w.impactAudioKey]) {
      const track = sounds.filter(e => e.key === key);
      assert.equal(track.length, w.salvoCount, key);
      assert.ok(track.every(e => e.opts.monitor && e.opts.gain > 0));
    }
  }
});

test('40 mm 第八发后换匣，切到 105 mm 可立刻单发，松手不补射，重置回满匣', () => {
  const { st, base, unit, run, order, sounds } = fixture();
  const [,gun,heavy] = st.weapons;
  assert.ok(orderSideFire(st,gun,center,{ hold: true }).ok);
  run(7*36+1);
  assert.deepEqual(sounds.filter(e => e.key === gun.fireAudioKey).map(e => e.frame), [1,37,73,109,145,181,217,253]);
  assert.equal(gun.ammo, 248);
  assert.equal(gun.magazineRemaining, 0);
  assert.equal(sideWindow(st,gun,center).label, '换匣中');
  releaseSideFire(st);
  assert.ok(order(2).ok);
  run(89);
  assert.equal(heavy.ammo, 99);
  assert.equal(gun.magazineRemaining, 0);
  run(1);
  assert.equal(gun.magazineRemaining, 8);
  assert.equal(gun.ammo, 248);
  assert.ok(order(1).ok);
  run(1);
  assert.equal(gun.ammo, 247);
  assert.ok(heavy.cooldownRemaining > 5);
  base.triggerCommand(unit, 'resetAmmo');
  assert.deepEqual(st.weapons.map(w => w.ammo), [300,256,100]);
  assert.equal(gun.magazineRemaining, 8);
  assert.equal(gun.cooldownRemaining, 0);
});

test('混合排队逐炮预留，拒绝多排、错配、跨机和重炮长按，保留先前意图', () => {
  const { st, base, unit, order, run } = fixture();
  const [g,b,m] = st.weapons;
  g.ammo = 19;
  assert.equal(order(0).plannedCount, 18);
  assert.equal(order(1,true).plannedCount, 1);
  assert.equal(order(0,true).plannedCount, 1);
  assert.equal(order(0,true).ok, false);
  assert.equal(orderSideFire(st, m, center, { hold: true }).ok, false);
  assert.equal(orderSideFire(st, fixture().st.weapons[0], center).ok, false);
  assert.equal(base.issueStrikeCommand(unit,{cmd:g.actionCmd,weaponId:b.id,targetPos:center}).ok,false);
  assert.deepEqual(base.getWeaponsTelemetry(unit).map(w => w.plannedCount), [19,1,0]);
  assert.equal(st.side.queue.length, 3);
  run(60*10);
  assert.deepEqual(st.weapons.map(w => w.ammo), [0,255,100]);
  assert.equal(st.side.queue.length, 0);
  assert.equal(order(0).ok, false);
});

test('贴边驻区时预览和真实命令同时拒绝出界点，长按移出不继续耗弹', () => {
  const edge = { x: 4390, z: 0 }, outside = { x: 4576, z: 0 };
  const { st, order, run } = fixture(slugU, edge);
  for (const w of st.weapons) {
    const p = sideWindow(st,w,outside,true);
    assert.equal(p.label, '超出战区');
    assert.equal(p.ready || p.allowed || p.arcs.length > 0, false);
  }
  assert.ok(order(2).ok);
  assert.equal(order(0,false,outside).ok,false);
  assert.equal(st.side.queue.length,1);
  assert.equal(order(1,false,{x:1800,z:0}).ok,false);
  assert.ok(orderSideFire(st,st.weapons[0],edge,{hold:true}).ok);
  run(1);
  st.side.hold.target = outside;
  run(120);
  assert.equal(st.side.shots, 1);
  releaseSideFire(st);
  run(120);
  assert.equal(st.side.shots, 1);
});

test('三炮全库存依次耗尽，剩余任意一炮仍可驻区，最后一发返航途中结算', () => {
  const { unit, base, st, hits, run, order } = fixture();
  for (const [i,w] of st.weapons.entries()) {
    assert.equal(st.flightState, 'orbit');
    // 本项检验弹药耗尽。按轮恢复燃油，另测正常油量下的强制返航。
    base.setFuelRatio(unit,1);
    if (w.inputMode === 'side_hold') {
      assert.ok(orderSideFire(st,w,center,{hold:true}).ok);
      run(210*60);
      assert.equal(st.side.hold, null);
    } else {
      for (let n=0;n<w.maxAmmo;n++) {
        if (n%20 === 0) base.setFuelRatio(unit,1);
        assert.ok(order(i).ok);
        run(420);
      }
    }
    assert.equal(w.ammo,0);
    assert.equal(hits.filter(h => h.weaponId === w.id).length,w.maxAmmo);
  }
  assert.equal(st.rtbReason, 'winchester');
  assert.equal(st.side.shots, 656);
  assert.equal(hits.length, 656);
});

test('转场、低油与坠毁中断持续火力，已出膛的弹独立落地', () => {
  const { st, base, unit, order, run, hits } = fixture();
  assert.ok(order(0).ok);
  run(1);
  assert.ok(base.setOrbitZone(unit,{x:600,z:400},200).ok);
  run(60);
  assert.equal(st.side.shots,1);
  assert.equal(hits.length,1);
  assert.equal(st.side.queue.length,0);
  assert.ok(order(1).ok);
  base.setFuelRatio(unit,.01);
  run(10);
  assert.equal(st.bingoLockedRtb,true);
  assert.equal(st.side.queue.length,0);
  for (const cmd of ['approach','orbit','sideBofors','bomb']) assert.equal(base.triggerCommand(unit,cmd,center).ok,false);
  base.triggerCommand(unit,'reset');
  base.triggerCommand(unit,'crash');
  for (const cmd of ['approach','sideBurst','sideBofors','sideShell']) assert.equal(base.triggerCommand(unit,cmd,center).ok,false);
});

test('各型预热只登记本机构型的炮声与弹着，未解锁时不解码', async () => {
  for (const slug of Object.keys(GUNSHIP_GUNS)) {
    const sound = new AirEventAudioEngine(null);
    const keys = GUNSHIP_GUNS[slug].flatMap(w => [w.fireAudioKey,w.impactAudioKey]);
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(keys.every(key => /^\/media\/[0-9a-f]{64}\.ogg$/.test(AIR_EVENT_AUDIO_CATALOG[key])));
    await sound.preloadFixedWingAudio(slug);
    assert.deepEqual(sound.pendingPreloadKeys, new Set([...keys,'BA_Chaff_Trap']));
    assert.equal(sound.buffers.size, 0);
  }
});

test('独立包缺少的炮声不会逐发重复请求，临时网络错误仍可重试', async t => {
  const sound = new AirEventAudioEngine({ listener:{ context:{} } });
  const gun = GUNSHIP_GUNS.US_AC130U[1];
  const requests = [];
  t.mock.method(globalThis,'fetch', async url => {
    requests.push(url);
    return { ok:false, status:url === AIR_EVENT_AUDIO_CATALOG[gun.fireAudioKey] ? 404 : 503 };
  });
  for (let i=0;i<3;i++) await sound.preloadKeys([gun.fireAudioKey,gun.impactAudioKey]);
  assert.equal(requests.filter(p => p === AIR_EVENT_AUDIO_CATALOG[gun.fireAudioKey]).length,1);
  assert.equal(requests.filter(p => p === AIR_EVENT_AUDIO_CATALOG[gun.impactAudioKey]).length,3);
  assert.equal(sound.buffers.size,0);
});

test('小口径短曳光、中口径贴地尘浪、重炮烟柱分级，远景降量，池满保持核心反馈', t => {
  const fx = new RealisticVfxEngine({ THREE, scene: new THREE.Scene() });
  t.after(() => fx.dispose());
  const { st } = fixture();
  const draw = w => {
    const heavy = w.caliberMm === 105;
    const shot = {
      kind: heavy ? 'shell105' : 'tracer30mm', weaponId: w.id, caliberMm: w.caliberMm,
      x: 0, y: .15, z: 0, vx: 100, vz: 0, traveledDist: 60, roundIndex: 1, explosionTier: w.explosionTier,
    };
    let cone;
    pushTracer({ tracerColorMode: 'auto', _pushFrameCone: (...args) => { cone = args; } },shot,1,0,0,0);
    function plume(span, saturated = false) {
      fx.clearAll();
      fx.setFrameCamera(null, span);
      if (saturated) for (const s of fx._smokeSlots) Object.assign(s,{ active:true, age:.8, life:1 });
      sideImpact(fx,null,st,shot,shot,1);
      const slots = fx._smokeSlots.filter(s=>s.active && s.age === 0);
      assert.equal(st.side.impact.weaponId,w.id);
      assert.ok(slots.some(s=>s.layerKind === 2));
      if (w.caliberMm === 40 && !saturated) assert.ok(slots.filter(s=>s.layerKind === 5).length >= 3);
      if (heavy) assert.ok(slots.some(s=>s.layerKind === 2 && s.clusterHeightNorm > .7));
      return slots.length;
    }
    const count = plume(80);
    assert.ok(plume(1600) < count);
    assert.ok(plume(80,true) < count);
    return { count, width:cone[7], length:cone[9] };
  };
  const [rotary,bofors,heavy] = st.weapons.map(draw);
  assert.ok(rotary.count < bofors.count && bofors.count < heavy.count);
  assert.ok(rotary.width < bofors.width && bofors.width < heavy.width);
  assert.ok(rotary.length < bofors.length);
});

test('生产归档三型三档，炮位、后坐和桨叶各自独立，换模保留库存，演示不消耗弹药', async t => {
  const vendor = new URL('../../public/assets/vendor/three/0.187.0/', import.meta.url);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'three') return next(new URL('build/three.module.js',vendor).href,context);
      if (specifier.startsWith('three/addons/')) return next(new URL(specifier.replace('three/addons/','examples/jsm/'),vendor).href,context);
      return next(specifier,context);
    },
  });
  t.after(() => hooks.deregister());
  const { ProceduralVehicleLoader } = await import('../../src/程序化载具/载具流式加载器.mjs');
  const { applyVehicleStyleToObject } = await import('../../src/程序化载具/载具风格化材质.mjs');
  const { buildVehicleRigHierarchy } = await import('../../src/程序化地图/载具动效控制.mjs');
  const path = new URL('../../public/assets/vehicles-v3/v3/',import.meta.url);
  const loader = Object.create(ProceduralVehicleLoader.prototype);
  const data = readFileSync(new URL('vehicles-index.scvi',path));
  const idx = await loader._parseScvi(data.buffer.slice(data.byteOffset,data.byteOffset+data.length));
  loader._fetchEntryBytes = async key => {
    const e = idx.entriesByKey.get(key), bytes = new Uint8Array(e.length);
    const archive = idx.archives.find(a => a.id === e.archiveId);
    const fd = openSync(new URL(archive.file,path),'r');
    try { assert.equal(readSync(fd,bytes,0,e.length,e.offset),e.length); }
    finally { closeSync(fd); }
    return loader._maybeDecompress(bytes.buffer,e.kind);
  };
  // 当前 V3 合并网格中剥离的旧桨叶和炮管三角面。低精度模型部分细杆已由简化工具去除。
  const triangles = {
    US_AC130U: [[809,2132],[246,33],[2,0]],
    US_AC130J: [[903,402],[276,50],[4,0]],
    US_AC130_Base: [[1029,197],[364,66],[35,4]],
  };
  for (const [slug,expected] of Object.entries(triangles)) {
    const { unit, st, run, order } = fixture(slug);
    const ids = slug === slugU ? uIds : jIds;
    assert.ok(order(0).ok);
    run(1);
    releaseSideFire(st,true);
    const inventory = st.weapons.map(w => w.ammo);
    for (const lod of [2,1,0]) {
      const scene = await loader.loadUntexturedScene(slug,lod);
      applyVehicleStyleToObject(scene,{outlineEnabled:true});
      const source = new Map();
      scene.traverse(o => { if (o.isMesh) source.set(o.geometry,o.geometry.index.count); });
      const build = () => buildVehicleRigHierarchy({scene},idx.vehiclesBySlug.get(slug),{ THREE,enableExteriorFx:false });
      const rig = build(), display = build(), animation = rig.gunshipRig;
      unit.rig = rig;
      unit.node.add(rig.rigBodyGroup);
      const info = animation.snapshot();
      assert.deepEqual(info.removed,expected[lod]);
      assert.deepEqual(info.guns,ids);
      assert.equal(info.blades,slug === slugU ? 4 : 6);
      assert.ok(rig.rigBodyGroup.getObjectByName(slug === slugU ? 'four_blade_propellers' : 'six_blade_propellers').isInstancedMesh);
      assert.equal(animation.fire('未挂载'),null);
      for (const [slot,id] of ids.entries()) {
        const p = new THREE.Vector3(12,2,9);
        const origin = animation.fire(id,p);
        const {x,y,z,length} = GUNSHIP_MOUNTS[slug][id];
        const pivot = rig.rigBodyGroup.localToWorld(new THREE.Vector3(x,y,z));
        const delta = new THREE.Vector3().copy(origin).sub(pivot);
        assert.ok(Math.abs(delta.length()-length)<1e-5);
        assert.ok(delta.normalize().dot(p.sub(pivot).normalize())> .99999);
        animation.step(.03,st.side,0);
        assert.deepEqual(animation.snapshot().recoil.map(x=>x>0),ids.map((_,i)=>i === slot));
        assert.ok(display.gunshipRig.snapshot().recoil.every(x=>x === 0));
        if (id === 'gau12_25') assert.ok(animation.snapshot().rotaryPhase > 0);
        animation.step(.9,st.side,0);
      }
      display.gunshipRig.demo(1.23,true);
      assert.ok(display.gunshipRig.snapshot().recoil[0]>0);
      display.gunshipRig.demo(.01,false);
      assert.equal(display.gunshipRig.snapshot().phase,0);
      assert.deepEqual(st.weapons.map(w => w.ammo),inventory);
      animation.dispose();
      display.gunshipRig.dispose();
      unit.node.remove(rig.rigBodyGroup);
      for (const [g,count] of source) assert.equal(g.index.count,count);
    }
  }
});
