/** 战术对地支援。无浏览器、无联网。用实战控制器与项目自带的 Three.js 核对装配、扣费和离架。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { closeSync, openSync, readFileSync, readSync } from 'node:fs';
import { registerHooks } from 'node:module';
import * as THREE from '../../public/assets/vendor/three/0.187.0/build/three.module.js';
import { FIXED_WING_REGISTRY, FixedWingBaseController } from '../../src/程序化地图/固定翼底座.mjs';
import { buildTacticalDisplayPylons } from '../../src/程序化地图/固定翼挂架.mjs';
import { TACTICAL_MISSION_PROFILES } from '../../src/程序化地图/固定翼战术支援档案.mjs';
import { AIR_EVENT_AUDIO_CATALOG } from '../../src/程序化地图/载具空间音效.mjs';
import {
  deriveAircraftStatsFromSourceRef, deriveVehicleDetailSpec, GLOBAL_BALANCE_SCALES,
} from '../../src/程序化地图/数值基底与倍率规范.mjs';
import {
  computeDeploymentQuote, computeFixedWingRearmCost, resolveUnitDeployCost,
} from '../../src/程序化地图/经济与增援规则.mjs';
import { BattlefieldEconomyRunner } from '../../src/程序化地图/战区经济运行器.mjs';

// 原站 steam-27085931 选项及基准值。按单次点击模拟首轮打击，另测非默认倍率。
const cases = {
  US_F15C: {
    cost: 270, repeat: 59, options: [824, 831, 834], speed: 900, ecm: 5, ids: ['f15c_m61'],
    ammo: [94], first: [10], vision: [false], mounts: 0, groups: [],
  },
  US_F16CJ: {
    cost: 330, repeat: 73, options: [877, 882], speed: 810, ecm: 5, ids: ['f16cj_m61'],
    ammo: [51], first: [10], vision: [false], mounts: 0, groups: [],
  },
  US_F22: {
    cost: 345, repeat: 76, options: [1065, 1068], speed: 900, ecm: 20, internal: true,
    ids: ['f22_gbu53', 'f22_gbu55', 'f22_m61'], ammo: [4, 1, 48], first: [1, 1, 10],
    mounts: 5, groups: [['gbu53', 4, true], ['gbu55', 1, true]], vision: [true, true, false],
  },
  US_AV8B_NightAttack: {
    cost: 135, repeat: 30, options: [286, 929, 921, 909], speed: 540, ecm: 0,
    ids: ['av8b_hydra70', 'av8b_gau12'], ammo: [70, 25], first: [14, 5],
    stockName: 'Mk82_2', mounts: 10, attachment: 'rocket_pod',
  },
  US_AV8B_Plus: {
    cost: 190, repeat: 42, options: [953, 943, 939, 932], speed: 540, ecm: 0,
    ids: ['av8b_agm65h', 'av8b_gau12'], ammo: [4, 25], first: [1, 5],
    stockName: 'GBU55_single', mounts: 4, attachment: 'agm65', pod: true,
  },
  US_F16block52: {
    cost: 265, repeat: 58, options: [870, 865, 856, 872], speed: 810, ecm: 0,
    ids: ['f16c_mk82se', 'f16_m61'], ammo: [12, 51], first: [1, 10],
    stockName: 'CBU78_3', mounts: 12, attachment: 'mk82se',
  },
  US_F16block70: {
    cost: 300, repeat: 66, options: [848, 843, 841, 852, 1928], speed: 810, ecm: 5,
    ids: ['f16v_gbu54', 'f16_m61'], ammo: [8, 51], first: [1, 10],
    stockName: 'JSOW_LOD', mounts: 8, attachment: 'gbu54', pod: true,
  },
  US_FA18C: {
    cost: 275, repeat: 61, options: [990, 989, 984], speed: 810, ecm: 10,
    ids: ['fa18c_zuni127', 'fa18_m61'], ammo: [32, 58], first: [8, 10],
    stockName: 'Zuni_2', mounts: 8, attachment: 'zuni_pod',
  },
  US_FA18D: {
    cost: 365, repeat: 80, options: [1922, 1016, 1789, 1791], speed: 810, ecm: 10,
    ids: ['fa18d_gbu55', 'fa18_m61'], ammo: [4, 58], first: [1, 10],
    stockName: 'GBU54_double', mounts: 4, attachment: 'gbu55', pod: true,
  },
  US_F35A: {
    cost: 280, repeat: 62, options: [1031, 1036], speed: 810, ecm: 20,
    ids: ['f35a_gbu53', 'f35a_gau22'], ammo: [8, 18], first: [1, 5],
    internal: true, mounts: 8, attachment: 'gbu53',
  },
  US_F35B: {
    cost: 305, repeat: 67, options: [1041, 1044], speed: 810, ecm: 20,
    ids: ['f35b_gbu53', 'f35b_gbu55'], ammo: [3, 1], first: [1, 1],
    internal: true, mixed: true, mounts: 4, attachment: 'gbu53',
  },
  US_B52H: {
    cost: 350, repeat: 77, options: [1086, 1089, 1925], speed: 630, ecm: 0,
    ids: ['b52h_mk82', 'b52h_mk84'], ammo: [45, 18], first: [1, 1], mounts: 63,
    groups: [['mk82', 45, true], ['mk84', 18, false]], stockName: 'AGM86.001', vision: [false, false],
  },
  US_B2: {
    cost: 650, repeat: 143, options: [1079], speed: 630, ecm: 20, internal: true,
    ids: ['b2_gbu56'], ammo: [16], first: [1], mounts: 16, groups: [['gbu56', 16, true]], vision: [true],
  },
  US_F117: {
    cost: 240, repeat: 53, options: [1073], speed: 540, ecm: 20, internal: true, stockName: 'JASSM',
    ids: ['f117_gbu56'], ammo: [2], first: [1], mounts: 2, groups: [['gbu56', 2, true]], vision: [true],
  },
  US_F15EX: {
    cost: 425, repeat: 94, options: [971, 965, 959, 1901], speed: 810, ecm: 15,
    ids: ['f15ex_gbu54', 'f15ex_gbu56', 'f15ex_m61'], ammo: [9, 2, 94], first: [1, 1, 10],
    pod: true, mounts: 11, stockName: '370Fuel.001', vision: [true, true, false],
    groups: [['gbu54', 9, false], ['gbu56', 2, false]],
  },
};
const scales = {
  ...GLOBAL_BALANCE_SCALES, costScale: 1.5, damageScale: 2, splashRadiusScale: 0.5,
  weaponRangeScale: 0.8, projectileSpeedScale: 1.2, airSpeedScale: 1.2, rearmCooldownScale: 0.75,
};

test('独立运行包能按正式库摘要读回十五型发动机和全部武器音效', () => {
  const base = new URL('../../public/assets/audio/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('runtime-audio-manifest.json', base), 'utf8'));
  const urls = new Set([AIR_EVENT_AUDIO_CATALOG.BA_Chaff_Trap]);
  for (const slug of Object.keys(cases)) {
    const engine = manifest.vehicle_audio_map.vehicles[slug];
    assert.equal(engine.source_name, FIXED_WING_REGISTRY[slug].defaultEngineAudio);
    urls.add(engine.url);
    for (const weapon of TACTICAL_MISSION_PROFILES[slug].weapons) {
      for (const key of [weapon.fireAudioKey, weapon.impactAudioKey, weapon.whistleAudioKey].filter(Boolean)) {
        assert.ok(AIR_EVENT_AUDIO_CATALOG[key], key);
        urls.add(AIR_EVENT_AUDIO_CATALOG[key]);
      }
    }
  }
  for (const url of urls) {
    const file = manifest.media_routes[url];
    assert.equal(file, url.slice(1), url);
    const bytes = readFileSync(new URL(file, base));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), url.split('/').pop().split('.')[0]);
  }
});

test('十五型生产归档的三个细节层级均按构型处理挂载，保留机翼、描边与其他实例', async () => {
  const vendor = new URL('../../public/assets/vendor/three/0.187.0/', import.meta.url);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'three') return next(new URL('build/three.module.js', vendor).href, context);
      if (specifier.startsWith('three/addons/')) {
        return next(new URL(specifier.replace('three/addons/', 'examples/jsm/'), vendor).href, context);
      }
      return next(specifier, context);
    },
  });
  try {
    const { ProceduralVehicleLoader } = await import('../../src/程序化载具/载具流式加载器.mjs');
    const { applyVehicleStyleToObject } = await import('../../src/程序化载具/载具风格化材质.mjs');
    const { buildVehicleRigHierarchy } = await import('../../src/程序化地图/载具动效控制.mjs');
    // 只替换浏览器的 HTTP Range 读取，索引、解压、Meshopt 解码与运行时同源。
    const root = new URL('../../public/assets/vehicles-v3/v3/', import.meta.url);
    const loader = Object.create(ProceduralVehicleLoader.prototype);
    const data = readFileSync(new URL('vehicles-index.scvi', root));
    const idx = await loader._parseScvi(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
    loader._fetchEntryBytes = async key => {
      const entry = idx.entriesByKey.get(key);
      const archive = idx.archives.find(a => a.id === entry.archiveId);
      const file = openSync(new URL(archive.file, root), 'r');
      const bytes = new Uint8Array(entry.length);
      try {
        assert.equal(readSync(file, bytes, 0, entry.length, entry.offset), entry.length);
      } finally {
        closeSync(file);
      }
      return loader._maybeDecompress(bytes.buffer, entry.kind);
    };
    // 以当前 V3 归档为验收基准。更新归档后按原始挂点与保留件复核，不把这些计数写入运行时。
    const expected = {
      US_AV8B_NightAttack: [7, 2147, 312, 268], US_AV8B_Plus: [7, 4134, 683, 284],
      US_F16block52: [4, 3160, 260, 322], US_F16block70: [4, 614, 200, 120],
      US_FA18C: [6, 11029, 1206, 482], US_FA18D: [6, 5477, 936, 293],
      US_B52H: [2, 2378, 918, 195], US_B2: [0, 0, 0, 0],
      US_F117: [2, 496, 153, 141], US_F15EX: [6, 1864, 371, 135],
      US_F15C: [0, 0, 0, 0], US_F16CJ: [0, 0, 0, 0], US_F22: [0, 0, 0, 0],
      US_F35A: [0, 0, 0, 0], US_F35B: [0, 0, 0, 0],
    };
    assert.deepEqual(Object.keys(expected).sort(), Object.keys(cases).sort());
    for (const [slug, [groups, ...triangles]] of Object.entries(expected)) {
      const ctrl = new FixedWingBaseController({ THREE });
      ctrl.fogQuery = () => ({ visible: true });
      const unit = { slug, id: slug, role: 'fixed_wing', node: new THREE.Group(), rig: { rigBodyGroup: new THREE.Group() } };
      const state = ctrl.attachUnit(unit);
      const live = state.pylonVisuals;
      // 在换模前实际投出三枚，逐档核对实战库存、挂点及未消耗的展示副本。
      if (slug === 'US_F35A') {
        const dropPoints = [100, 400, 700].map(x => ({ x, z: 100 }));
        assert.ok(ctrl.issueStrikeCommand(unit, { cmd: 'bomb', dropPoints }).ok);
        for (let t = 1; t <= 1800 && state.weapons[0].ammo > 5; t++) {
          ctrl.step(unit, 0.05, t * 0.05, { terrainSupport: { heightAt: () => 0 } });
        }
        assert.equal(state.weapons[0].ammo, 5);
      } else if (cases[slug].mounts) live.setPylonVisible(0, false);
      let previous = [];
      for (const lod of [2, 1, 0]) {
        const scene = await loader.loadUntexturedScene(slug, lod);
        applyVehicleStyleToObject(scene, { outlineEnabled: true });
        const makeRig = () => buildVehicleRigHierarchy({ scene }, idx.vehiclesBySlug.get(slug),
          { THREE, isScvveh: true, enableExteriorFx: false });
        const rig = makeRig(), display = makeRig();
        const originals = [];
        rig.hull.traverse(mesh => { if (mesh.isMesh) originals.push([mesh, mesh.geometry]); });
        const preview = buildTacticalDisplayPylons(THREE, display, slug);
        if (!cases[slug].mounts) {
          assert.equal(live, null);
          assert.equal(preview, null);
          assert.ok(originals.length > 0);
          for (const [mesh, source] of originals) assert.equal(mesh.geometry, source);
          assert.equal(ctrl.getTacticalState(unit).weapons[0].ammo, cases[slug].ammo[0]);
          continue;
        }
        assert.equal(preview.hiddenStock, groups);
        assert.equal(preview.hiddenTriangles, triangles[lod]);
        assert.deepEqual(preview.snapshot(), {
          hiddenStock: groups, hiddenTriangles: triangles[lod], mounts: cases[slug].mounts,
        });
        assert.equal(preview.itemsByIndex.size, live.itemsByIndex.size);
        for (const [mesh, source] of originals) assert.equal(mesh.geometry, source);
        rig.rigBodyGroup.add(live.root);
        live.root.userData.bindStock(rig);
        unit.rig = rig;
        for (const [mesh, source] of previous) assert.equal(mesh.geometry, source, '换模后应释放上一实例');
        previous = originals;
        assert.equal(ctrl.getTacticalState(unit).hiddenStock, groups);
        assert.equal(live.hiddenTriangles, triangles[lod]);
        assert.equal(live.itemsByIndex.get(0).visible, false, '换模不能使已发射挂点重新出现');
        assert.equal(preview.itemsByIndex.get(0).visible, true);
        if (slug === 'US_F35A') {
          assert.equal(ctrl.getTacticalState(unit).weapons[0].ammo, 5);
          assert.equal(live.snapshot().mounts, 5);
          assert.equal(preview.snapshot().mounts, 8);
        }
        let removed = 0;
        for (const [mesh, source] of originals) {
          assert.equal(scene.getObjectByName(mesh.name).geometry, source, '不得改动缓存几何体');
          if (mesh.userData.isStylizedOutline) assert.equal(mesh.geometry, mesh.parent.geometry);
          else removed += (source.index.count - mesh.geometry.index.count) / 3;
        }
        assert.equal(removed, triangles[lod]);
        preview.dispose();
      }
      ctrl.detachUnit(unit);
      for (const [mesh, source] of previous) assert.equal(mesh.geometry, source);
    }
  } finally {
    hooks.deregister();
  }
});

test('十五套批准构型及通用固定翼跨页成本只乘一次倍率', () => {
  assert.deepEqual(Object.keys(TACTICAL_MISSION_PROFILES).sort(), Object.keys(cases).sort());
  const ac130 = deriveVehicleDetailSpec({ slug: 'US_AC130U' }, { mode: 'armory', scales });
  assert.equal(ac130.cost, 240);
  assert.equal(resolveUnitDeployCost(ac130, scales), 240, '跨页的 240 点不可重复计为 360 点');
  assert.equal(resolveUnitDeployCost({ slug: 'US_HMMWV_BASE', cost: 100 }, scales), 150);
});

test('第五批 · 按弹种核对原站编号、射程、伤害、穿深、作用半径与射击间隔', () => {
  const expected = {
    Zuni: [145, 2500, 6.5, 130, 26, 0.2],
    M61: [295, 2000, 1.25, 40, 17, 0.1],
    'GAU-22': [305, 2000, 3, 40, 25, 0.1],
    'GBU-53': [297, 3000, 17, 45, 32, 1],
    'GBU-55': [290, 3000, 36, 65, 60, 1],
  };
  const seen = new Set();
  for (const slug of ['US_FA18C', 'US_FA18D', 'US_F35A', 'US_F35B']) {
    const profile = TACTICAL_MISSION_PROFILES[slug];
    assert.equal(profile.internalBay, !!cases[slug].internal);
    assert.equal(profile.designationPod, !!cases[slug].pod);
    for (const w of FIXED_WING_REGISTRY[slug].createWeapons()) {
      const { ammoId, groundRangeM, damage, pen, splashOuterM, cooldownSec } = w.sourceRef;
      assert.deepEqual([ammoId, groundRangeM, damage, pen, splashOuterM, cooldownSec], expected[w.modelLabel], w.id);
      seen.add(w.modelLabel);
      if (w.kind === 'bomb') {
        assert.equal(w.inputMode, 'multi_point');
        assert.equal(w.explosionTier, w.modelLabel === 'GBU-55' ? 'heavy' : 'medium');
      } else if (w.kind === 'rocket') {
        assert.equal(w.caliberMm, 127);
        assert.equal(w.salvoCount, 8);
        assert.equal(w.projectileSpeedMps, 450);
      } else {
        assert.equal(w.actionCmd, 'strafe');
        assert.equal(w.projectileSpeedMps, 640);
        assert.equal(w.strafeRoundsMax, w.modelLabel === 'GAU-22' ? 5 : 20);
      }
    }
  }
  assert.deepEqual(seen, new Set(Object.keys(expected)));
});

for (const [slug, setup] of Object.entries(cases)) {
  const { cost, repeat, options, ids, ammo, attachment, mounts, stockName, pod = false, internal = false, mixed = false } = setup;
  const spec = FIXED_WING_REGISTRY[slug];
  const { sourceRef, gameStats, hardpoints } = spec;
  const model = { id: 'model:' + slug };

  test(slug + ' · 原站构型、武器库、实战详情和非默认倍率', () => {
    assert.equal(sourceRef.build, 'steam-27085931');
    assert.match(sourceRef.url, /^https:\/\/brokenarrowstats\.com\/unit\//);
    assert.deepEqual(sourceRef.options.map(o => o.optionId), options);
    assert.equal(sourceRef.options.reduce((sum, o) => sum + o.cost, sourceRef.baseCost), cost);
    assert.equal(gameStats.cost, cost);
    assert.equal(gameStats.attackSpeedKmh, setup.speed);
    assert.equal(sourceRef.ecmPct, setup.ecm);
    assert.equal(sourceRef.stealth, internal ? 0.571 : 1);
    assert.equal(spec.attackBehaviors.includes('VtolHover'), false);
    assert.equal(spec.manualFireOnly, true);
    const weapons = spec.createWeapons();
    assert.deepEqual(weapons.map(w => w.id), ids);
    assert.deepEqual(weapons.map(w => w.ammo), ammo);
    assert.deepEqual(weapons.map(w => w.hotkey), ids.map((_, i) => String(i + 1)));
    assert.deepEqual(weapons.map(w => w.requiresLiveVision), setup.vision ?? [pod || internal, mixed]);
    const hasGun = ids.some(id => /_(?:gau12|gau22|m61)$/.test(id));
    assert.equal(spec.attackBehaviors.includes('DiveStrafe'), hasGun);
    assert.equal(spec.missionProfile.includes('strafe'), hasGun);
    assert.ok(weapons.every(w => w.canTargetGround && !w.canTargetAir && w.tactical));
    const armory = deriveVehicleDetailSpec(model, { mode: 'armory' });
    const live = deriveVehicleDetailSpec(spec, { runtimeTelemetry: { gameStats }, runtimeWeapons: weapons });
    assert.equal(armory.cost, cost);
    assert.equal(live.cost, cost);
    assert.deepEqual(armory.caps, live.caps);
    assert.deepEqual(armory.caps.slice(weapons.length < 3 ? 1 : 0).map(c => c.k), weapons.map(w => w.shortLabel));
    assert.deepEqual(armory.weapons, live.weapons.map(w => ({ ...w, clickable: false })));
    assert.ok(live.weapons.every(w => w.clickable));
    assert.deepEqual(armory.foldMeta.slice(1, 5), live.foldMeta.slice(1, 5));
    const scaled = deriveVehicleDetailSpec(model, { mode: 'armory', scales });
    const derived = deriveAircraftStatsFromSourceRef(sourceRef, { archetype: spec.archetype }, scales);
    assert.equal(scaled.cost, derived.cost);
    assert.equal(scaled.fuel.rearmCooldownSec, derived.rearmCooldownSec);
    for (const [i, w] of spec.createWeapons(scales).entries()) {
      for (const k of ['id', 'ammo', 'maxAmmo', 'minRangeM', 'maxRangeM', 'damage', 'splashInnerM', 'splashOuterM']) {
        assert.equal(scaled.weapons[i][k], w[k], w.id + ' 的 ' + k + ' 与武器库不一致');
      }
      assert.equal(w.damage, weapons[i].damage * scales.damageScale);
      assert.equal(w.projectileSpeedMps, weapons[i].projectileSpeedMps * scales.projectileSpeedScale);
      assert.equal(w.splashOuterM, weapons[i].splashOuterM * scales.splashRadiusScale);
      assert.equal(w.maxRangeM, weapons[i].maxRangeM * scales.weaponRangeScale);
      if (w.actionCmd === 'strafe') {
        const duration = w.id === 'f35a_gau22' ? 0.5 : 1;
        assert.equal(w.defaultStrafeLenM, derived.attackSpeedMps * duration);
      }
    }
    weapons[0].ammo = 0;
    assert.equal(spec.createWeapons()[0].ammo, ammo[0], '不同架次不能共享余弹');
    assert.equal(deriveVehicleDetailSpec(spec, { runtimeWeapons: weapons }).weapons[0].ammo, 0);
  });

  test(slug + ' · 首购、入库、欠费拒单、复飞实扣与损失', () => {
    assert.equal(resolveUnitDeployCost(model), cost);
    assert.equal(computeFixedWingRearmCost(slug), repeat);
    for (const config of [GLOBAL_BALANCE_SCALES, scales]) {
      const full = Math.round(cost * config.costScale);
      const discounted = Math.round(full * 0.22);
      const rec = { slug, role: 'fixed_wing', cost: full };
      const runner = new BattlefieldEconomyRunner({ scales: config });
      for (const vehicle of [model, slug, rec, { modelSlug: slug }, { short_id: slug }]) {
        const quote = computeDeploymentQuote({ vehicle, scales: config });
        assert.equal(quote.totalCost, full);
        assert.equal(quote.freightCost, 0);
        assert.equal(quote.isAirCombat, true);
        assert.equal(computeFixedWingRearmCost(vehicle, config), discounted);
      }
      const before = runner.state.balance;
      assert.equal(runner.trySpendForDeployment({ vehicle: rec }).charged, full);
      assert.equal(runner.state.balance, before - full);
      runner.registerFixedWingRtbReady(slug, 'first');
      assert.equal(runner.quoteDeployment({ vehicle: rec }).totalCost, discounted);
      runner.state.balance = discounted - 1;
      assert.equal(runner.trySpendForDeployment({ items: [model] }).ok, false);
      assert.equal(runner.getReadyFixedWingCount(slug), 1);
      runner.state.balance = discounted;
      assert.equal(runner.trySpendForDeployment({ items: [model] }).charged, discounted);
      assert.equal(runner.state.balance, 0);
      assert.equal(runner.getReadyFixedWingCount(slug), 0);
      assert.equal(runner.getSnapshot().totalRearmSpent, discounted);
      runner.registerFixedWingRtbReady(slug, 'lost');
      runner.markFixedWingLost(slug, 'lost');
      assert.equal(runner.quoteDeployment({ vehicle: rec }).totalCost, full);
    }
  });

  for (const slot of ids.keys()) test(slug + ' · ' + ids[slot] + ' 独立消耗与挂架复位', () => {
    const ctrl = new FixedWingBaseController({ THREE });
    ctrl.fogQuery = () => ({ visible: true });
    const unit = { slug, id: slug, role: 'fixed_wing', node: new THREE.Group(), rig: { rigBodyGroup: new THREE.Group() } };
    const { rigBodyGroup } = unit.rig;
    unit.node.add(rigBodyGroup);
    const stock = new THREE.Group(), hidden = new THREE.Group();
    stock.name = stockName ?? 'hull';
    hidden.name = stock.name + '_hidden';
    hidden.visible = false;
    rigBodyGroup.add(stock, hidden);
    const st = ctrl.attachUnit(unit);
    const w = st.weapons[slot];
    const stations = hardpoints.pylons.filter(p => p.ordnanceType !== 'pod');
    assert.equal(stations.length, mounts);
    assert.equal(hardpoints.pylons.length, mounts + Number(pod));
    assert.equal(stock.visible, !stockName);
    const groups = setup.groups ?? (mixed ? [['gbu53', 3, true], ['gbu55', 1, true]] : [[attachment, mounts, internal]]);
    let i = 0;
    for (const [index, [type, count, inBay]] of groups.entries()) {
      const indices = Array.from({ length: count }, (_, j) => i + j);
      assert.deepEqual(st.weapons[index].pylonIndices, indices);
      for (let j = 0; j < count; j++, i++) {
        const p = stations[i];
        assert.equal(p.ordnanceType, type);
        assert.equal(p.weaponId, ids[index]);
        if (!setup.groups) assert.equal(Math.sign(p.pos[0]), (mixed ? index : j % 2) ? -1 : 1, '挂架顺序或左右舱不符');
        assert.equal(!!p.internal, inBay);
        const holder = st.pylonVisuals.itemsByIndex.get(p.index);
        assert.deepEqual(holder.position.toArray(), p.pos);
        assert.equal(holder.children.length === 0, inBay, '内舱记录库存，外部挂弹必须可见');
      }
    }
    for (const gun of st.weapons.slice(groups.length)) {
      assert.deepEqual(gun.muzzleLocal, hardpoints.muzzle);
      assert.equal(gun.pylonIndices.length, 0);
    }
    const result = ctrl.issueStrikeCommand(unit, {
      cmd: w.actionCmd, weaponId: w.id, targetPos: { x: 1500, z: 200 },
    });
    assert.equal(result.ok, true, result.reason);
    const impacts = [], launches = [];
    const options = { terrainSupport: { heightAt: () => 0 }, onTargetImpact: e => impacts.push(e) };
    for (let t = 1; t <= 45 * 60; t++) {
      ctrl.step(unit, 1 / 60, t / 60, options);
      launches.push(...st.lastEvents.filter(e => e.weaponId === w.id && e.type !== 'impact'));
    }
    const expected = setup.first[slot];
    assert.equal(launches.length, expected);
    assert.equal(impacts.length, expected);
    assert.equal(w.maxAmmo - w.ammo, expected);
    assert.ok(impacts.every(hit => hit.weaponId === w.id && hit.damage === w.damage &&
      hit.radius === w.splashOuterM && hit.innerRadius === w.splashInnerM && hit.pen === w.sourceRef.pen));
    for (const i of ids.keys()) if (i !== slot) assert.equal(st.weapons[i].ammo, ammo[i], '不能消耗未选择的弹种');
    if (w.pylonIndices.length) assert.deepEqual(launches.map(e => e.pylonIndex),
      launches.map((_, i) => w.pylonIndices[i % w.pylonIndices.length]));
    const visible = () => stations.filter(p => st.pylonVisuals.itemsByIndex.get(p.index).visible).length;
    assert.equal(visible(), !w.pylonIndices.length || w.keepPylonWhenEmpty ? mounts : mounts - 1);
    const telemetry = ctrl.getWeaponsTelemetry(unit);
    for (const item of telemetry) {
      assert.equal(item.visiblePylonCount, stations.filter(p => p.weaponId === item.id && st.pylonVisuals.itemsByIndex.get(p.index).visible).length);
    }
    assert.equal(ctrl.depleteGroundAmmo(unit).ok, true);
    assert.equal(visible(), ['rocket_pod', 'zuni_pod'].includes(attachment) ? mounts : 0);
    if (pod) assert.ok(st.pylonVisuals.itemsByIndex.get(mounts).visible, '目标指示吊舱不随消耗件离架');
    assert.equal(ctrl.triggerCommand(unit, 'resetAmmo').ok, true);
    assert.equal(visible(), mounts);
    assert.deepEqual(st.weapons.map(weapon => weapon.ammo), ammo);
    ctrl.detachUnit(unit);
    assert.equal(stock.visible, true);
    assert.equal(hidden.visible, false);
    assert.equal(rigBodyGroup.getObjectByName('fixed_wing_pylons_root'), undefined);
  });
}
