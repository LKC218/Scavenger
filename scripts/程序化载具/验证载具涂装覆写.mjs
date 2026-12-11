/**
 * 载具空运专机涂装覆写模块（US_CH53K / US_Ch47 / US_MH47 / US_MV-22_b / US_CV-22_b）Node ESM 纯规则与材质池隔离验证。
 */
import assert from 'node:assert/strict';
import {
  DEFAULT_AIRLIFT_LIVERY_ID,
  VEHICLE_LIVERY_PRESETS,
  VEHICLE_LIVERY_PRESET_LIST,
  AIRLIFT_LIVERY_OVERRIDE_OPTIONS,
  AIRLIFT_LIVERY_PROFILES,
  hasVehicleLiverySupport,
  resolveVehicleLiveryForAirdrop,
  normalizeAirdropLiveryOverride,
  evaluateHullLiveryZone,
  evaluateNacelleLiveryZone,
  computeLiveryDecalUv,
  applyVehicleLiveryOverride,
  syncVehicleLiveryEnvMap,
  disposeVehicleLiveryCache,
  createArmoryLiveryController,
} from '../../src/程序化载具/载具涂装覆写.mjs';

class FakeMatrix4 {
  constructor(tx = 0, ty = 0, tz = 0, s = 1) {
    this.elements = [
      s, 0, 0, 0,
      0, s, 0, 0,
      0, 0, s, 0,
      tx, ty, tz, 1,
    ];
  }
  clone() {
    const m = new FakeMatrix4();
    m.elements = [...this.elements];
    return m;
  }
  invert() {
    const s = this.elements[0] || 1;
    const inv = 1 / s;
    this.elements = [
      inv, 0, 0, 0,
      0, inv, 0, 0,
      0, 0, inv, 0,
      -this.elements[12] * inv, -this.elements[13] * inv, -this.elements[14] * inv, 1,
    ];
    return this;
  }
  multiply(other) {
    const a = this.elements;
    const b = other.elements;
    const s = a[0] * b[0];
    this.elements = [
      s, 0, 0, 0,
      0, s, 0, 0,
      0, 0, s, 0,
      a[0] * b[12] + a[12], a[5] * b[13] + a[13], a[10] * b[14] + a[14], 1,
    ];
    return this;
  }
}

class FakeColor { constructor(hex) { this.hex = hex; } }
class FakeVec2 { constructor(x, y) { this.x = x; this.y = y; } }
class FakeVec3 { constructor(x, y, z) { this.x = x; this.y = y; this.z = z; } }
class FakeVec4 { constructor(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; } }
class FakeDataTexture {
  constructor(data, w, h) { this.data = data; this.width = w; this.height = h; this.disposed = false; }
  dispose() { this.disposed = true; }
}

const FAKE_THREE = {
  Color: FakeColor,
  Vector2: FakeVec2,
  Vector3: FakeVec3,
  Vector4: FakeVec4,
  DataTexture: FakeDataTexture,
};

function makeFakeMat(name, opts = {}) {
  return {
    name,
    isMeshStandardMaterial: opts.isStandard !== false,
    transparent: Boolean(opts.transparent),
    alphaTest: opts.alphaTest || 0,
    metalness: 0.12,
    roughness: 0.72,
    envMap: opts.envMap || null,
    userData: {},
    needsUpdate: false,
    disposed: false,
    clone() {
      return makeFakeMat(this.name, {
        isStandard: this.isMeshStandardMaterial,
        transparent: this.transparent,
        alphaTest: this.alphaTest,
        envMap: this.envMap,
      });
    },
    dispose() { this.disposed = true; },
  };
}

function makeNode(name, { isMesh = false, material = null, matrixWorld = new FakeMatrix4(), userData = {}, children = [] } = {}) {
  const node = {
    name,
    isMesh,
    material,
    matrixWorld,
    userData,
    parent: null,
    children: [],
    updateMatrixWorld() {},
    traverse(fn) {
      fn(this);
      for (const c of this.children) c.traverse(fn);
    },
  };
  for (const c of children) {
    c.parent = node;
    node.children.push(c);
  }
  return node;
}

function buildFakeCh53Rig(sharedMats) {
  const hullMain = makeNode('hull_0', { isMesh: true, material: sharedMats.main, matrixWorld: new FakeMatrix4(0.4, 3.7, 3.3, 12.7) });
  const hullGlass = makeNode('hull_1', { isMesh: true, material: sharedMats.glass });
  const hullExt0 = makeNode('hull_2', { isMesh: true, material: sharedMats.ext0 });
  const hullExt1 = makeNode('hull_3', { isMesh: true, material: sharedMats.ext1 });
  const hullOutline = makeNode('hull_0_outline', { isMesh: true, material: sharedMats.outline, userData: { isStylizedOutline: true } });
  const hull = makeNode('hull', { children: [hullMain, hullGlass, hullExt0, hullExt1, hullOutline] });

  const mrMesh = makeNode('mr_0', { isMesh: true, material: sharedMats.main, matrixWorld: new FakeMatrix4(0, 5.4, 0, 12.0) });
  const blurDisc = makeNode('rotor_blur_disc', { isMesh: true, material: sharedMats.blur, userData: { ownsGeoMat: true } });
  const mainRotor = makeNode('main_rotor', { children: [mrMesh] });
  const mainPivot = makeNode('pivot_main_rotor', { matrixWorld: new FakeMatrix4(0, 5.37, 0, 1), children: [mainRotor, blurDisc] });

  const trMesh = makeNode('tr_0', { isMesh: true, material: sharedMats.main, matrixWorld: new FakeMatrix4(-1.5, 6.0, 15.0, 2.95) });
  const tailRotor = makeNode('tail_rotor', { children: [trMesh] });
  const tailPivot = makeNode('pivot_tail_rotor', { matrixWorld: new FakeMatrix4(-1.15, 6.04, 15.02, 1), children: [tailRotor] });

  const align = makeNode('modelAlignGroup', { children: [hull, mainPivot, tailPivot] });
  const root = makeNode('rigBodyGroup', { children: [align] });
  return { root, hullMain, hullGlass, hullExt0, hullExt1, hullOutline, mrMesh, blurDisc, trMesh };
}

function buildFakeV22Rig(sharedMats) {
  const hullMain = makeNode('hull_0', { isMesh: true, material: sharedMats.main, matrixWorld: new FakeMatrix4(0, 2.5, 0, 1) });
  const hullGlass = makeNode('hull_1', { isMesh: true, material: sharedMats.glass });
  const hullOutline = makeNode('hull_0_outline', { isMesh: true, material: sharedMats.outline, userData: { isStylizedOutline: true } });
  const hull = makeNode('hull', { children: [hullMain, hullGlass, hullOutline] });

  const rlMesh = makeNode('rl_0', { isMesh: true, material: sharedMats.main, matrixWorld: new FakeMatrix4(-7.2, 4.18, -3.35, 1) });
  const rotorLeft = makeNode('rotor_left', { children: [rlMesh] });
  const pivotRotorLeft = makeNode('pivot_rotor_left', { matrixWorld: new FakeMatrix4(-7.2, 4.18, -3.35, 1), children: [rotorLeft] });
  const nlMesh = makeNode('nl_0', { isMesh: true, material: sharedMats.main, matrixWorld: new FakeMatrix4(-6.31, 4.10, -0.47, 1) });
  const nacLeft = makeNode('tilt_nacelle_left', { children: [nlMesh] });
  const pivotNacLeft = makeNode('pivot_tilt_nacelle_left', { matrixWorld: new FakeMatrix4(-6.31, 4.10, -0.47, 1), children: [nacLeft, pivotRotorLeft] });

  const rrMesh = makeNode('rr_0', { isMesh: true, material: sharedMats.main, matrixWorld: new FakeMatrix4(7.2, 4.18, -3.35, 1) });
  const rotorRight = makeNode('rotor_right', { children: [rrMesh] });
  const pivotRotorRight = makeNode('pivot_rotor_right', { matrixWorld: new FakeMatrix4(7.2, 4.18, -3.35, 1), children: [rotorRight] });
  const nrMesh = makeNode('nr_0', { isMesh: true, material: sharedMats.main, matrixWorld: new FakeMatrix4(6.31, 4.10, -0.47, 1) });
  const nacRight = makeNode('tilt_nacelle_right', { children: [nrMesh] });
  const pivotNacRight = makeNode('pivot_tilt_nacelle_right', { matrixWorld: new FakeMatrix4(6.31, 4.10, -0.47, 1), children: [nacRight, pivotRotorRight] });

  const align = makeNode('modelAlignGroup', { children: [hull, pivotNacLeft, pivotNacRight] });
  const root = makeNode('rigBodyGroup', { children: [align] });
  return { root, hullMain, hullGlass, hullOutline, nlMesh, nrMesh, rlMesh, rrMesh };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('=== 验证载具空运专机涂装覆写（5 机型统一隔离护卫方案 A · D350） ===');

test('Case 1: 预设目录移除方案 B 与全甲勤务，5 款空运专机收口二态（常规 ↔ 隔离护卫）', () => {
  assert.equal(DEFAULT_AIRLIFT_LIVERY_ID, 'airlift_bio_escort');
  assert.equal(VEHICLE_LIVERY_PRESETS.airlift_bio_tactical, undefined);
  assert.equal(VEHICLE_LIVERY_PRESETS.airlift_bio_hazmat, undefined);
  assert.equal(VEHICLE_LIVERY_PRESETS.airlift_bio_escort.primaryHex, '#424b46');
  assert.equal(VEHICLE_LIVERY_PRESETS.airlift_bio_escort.secondaryHex, '#d9a434');
  assert.deepEqual(VEHICLE_LIVERY_PRESET_LIST.map(p => p.id), ['airlift_bio_escort', 'original']);
  assert.deepEqual(AIRLIFT_LIVERY_OVERRIDE_OPTIONS.map(o => o.value), ['auto', 'original']);

  for (const slug of ['US_CH53K', 'us_ch53k', 'US_Ch47', 'us_ch47', 'US_MH47', 'US_MV-22_b', 'US_CV-22_b']) {
    assert.equal(hasVehicleLiverySupport(slug), true, `${slug} 应启用空运专机涂装支持`);
    assert.equal(resolveVehicleLiveryForAirdrop(slug, 'auto'), 'airlift_bio_escort', `${slug} 应统一默认方案 A`);
    assert.equal(resolveVehicleLiveryForAirdrop(slug, 'airlift_bio_tactical'), 'airlift_bio_escort', `${slug} 旧方案 B 回落至方案 A`);
    assert.equal(resolveVehicleLiveryForAirdrop(slug, 'airlift_bio_hazmat'), 'airlift_bio_escort', `${slug} 已移除全甲勤务回落至方案 A`);
  }
  assert.equal(hasVehicleLiverySupport('US_CH53'), false);
  assert.equal(hasVehicleLiverySupport('US_M1A2'), false);

  assert.equal(resolveVehicleLiveryForAirdrop('US_Ch47', 'original'), 'original');
  assert.equal(resolveVehicleLiveryForAirdrop('US_M1A2', 'auto'), null);
  assert.equal(normalizeAirdropLiveryOverride('airlift_bio_tactical'), 'auto');
  assert.equal(normalizeAirdropLiveryOverride('airlift_bio_hazmat'), 'auto');
  assert.equal(normalizeAirdropLiveryOverride('invalid_xyz'), 'auto');
});

test('Case 2: 5 机型隔离护卫几何分区精确性（CH-53K / CH-47 / MH-47G / MV-22B / CV-22B + 短舱）', () => {
  const ch53 = AIRLIFT_LIVERY_PROFILES.US_CH53K;
  assert.equal(evaluateHullLiveryZone([0.0, 1.8, -6.2], ch53, 'airlift_bio_escort'), 'nose');
  assert.equal(evaluateHullLiveryZone([0.5, 1.15, -8.6], ch53, 'airlift_bio_escort'), 'accent');
  assert.equal(evaluateHullLiveryZone([0.0, 0.90, 0.0], ch53, 'airlift_bio_escort'), 'belly');
  assert.equal(evaluateHullLiveryZone([-2.3, 1.65, -0.8], ch53, 'airlift_bio_escort'), 'primary');
  assert.equal(evaluateHullLiveryZone([0.0, 4.1, 2.5], ch53, 'airlift_bio_escort'), 'secondary');
  assert.equal(evaluateHullLiveryZone([0.0, 4.85, 0.0], ch53, 'airlift_bio_escort'), 'trim');
  assert.equal(evaluateHullLiveryZone([2.6, 6.2, 14.5], ch53, 'airlift_bio_escort'), 'secondary');

  // CH-47F（layoutType=1 纵列双塔）
  const ch47 = AIRLIFT_LIVERY_PROFILES.US_CH47;
  assert.equal(evaluateHullLiveryZone([0.0, 1.8, -6.2], ch47, 'airlift_bio_escort'), 'nose');
  assert.equal(evaluateHullLiveryZone([0.0, 4.0, -4.8], ch47, 'airlift_bio_escort'), 'trim');
  assert.equal(evaluateHullLiveryZone([-1.6, 1.7, -1.0], ch47, 'airlift_bio_escort'), 'primary');
  assert.equal(evaluateHullLiveryZone([0.0, 4.9, 6.2], ch47, 'airlift_bio_escort'), 'secondary');

  // MH-47G（超长受油探管 + 统一方案 A 隔离护卫斜切双色）
  const mh47 = AIRLIFT_LIVERY_PROFILES.US_MH47;
  assert.equal(evaluateHullLiveryZone([-0.4, 1.6, -8.8], mh47, 'airlift_bio_escort'), 'accent');
  assert.equal(evaluateHullLiveryZone([0.0, 1.6, -10.2], mh47, 'airlift_bio_escort'), 'nose');
  assert.equal(evaluateHullLiveryZone([-1.9, 1.35, -1.2], mh47, 'airlift_bio_escort'), 'primary');
  assert.equal(evaluateHullLiveryZone([0.0, 4.6, 5.4], mh47, 'airlift_bio_escort'), 'secondary');
  assert.equal(evaluateHullLiveryZone([0.0, 3.6, 5.4], mh47, 'airlift_bio_escort'), 'nose');

  // MV-22B / CV-22B（layoutType=2 高单翼与双垂尾 + 短舱）
  const mv22 = AIRLIFT_LIVERY_PROFILES['US_MV-22_B'];
  assert.equal(evaluateHullLiveryZone([0.0, 1.8, -5.2], mv22, 'airlift_bio_escort'), 'nose');
  assert.equal(evaluateHullLiveryZone([-3.2, 3.8, -1.3], mv22, 'airlift_bio_escort'), 'nose');
  assert.equal(evaluateHullLiveryZone([-5.4, 3.9, 0.2], mv22, 'airlift_bio_escort'), 'secondary');
  assert.equal(evaluateHullLiveryZone([-2.3, 4.9, 9.6], mv22, 'airlift_bio_escort'), 'secondary');
  assert.equal(evaluateNacelleLiveryZone([0.0, 0.1, -1.2], 'airlift_bio_escort'), 'nose');
  assert.equal(evaluateNacelleLiveryZone([0.0, 0.3, 0.2], 'airlift_bio_escort'), 'secondary');
  assert.equal(evaluateNacelleLiveryZone([0.0, 0.1, 2.1], 'airlift_bio_escort'), 'nose');
});

test('Case 3: 左右双舷防裁剪非镜像正向丝印、V-22 机翼与 H 双垂尾内侧防误投校核', () => {
  for (const key of ['US_CH53K', 'US_CH47', 'US_MH47', 'US_MV-22_B', 'US_CV-22_B']) {
    const prof = AIRLIFT_LIVERY_PROFILES[key];
    const sideW = prof.sideDecalMaxZ - prof.sideDecalMinZ;
    const sideH = prof.sideDecalMaxY - prof.sideDecalMinY;
    assert.ok(Math.abs(sideW / sideH - 3.2) < 0.05, `${key} 侧舷丝印比例需对齐 3.20:1，实际 ${(sideW / sideH).toFixed(2)}`);

    const sideX = key.includes('22')
      ? 1.18
      : (prof.sideDecalMinAbsX + Math.min(prof.sideDecalMaxAbsX || 3, prof.sideDecalMinAbsX + 0.8)) * 0.5;
    const midY = (prof.sideDecalMinY + prof.sideDecalMaxY) * 0.5;
    const z1 = prof.sideDecalMinZ + 0.4;
    const z2 = prof.sideDecalMaxZ - 0.4;
    const port1 = computeLiveryDecalUv([-sideX, midY, z1], [-0.95, 0, 0], prof);
    const port2 = computeLiveryDecalUv([-sideX, midY, z2], [-0.95, 0, 0], prof);
    assert.equal(port1.region, 'side', `${key} 左舷丝印未命中`);
    assert.ok(port2.u > port1.u, `${key} 左舷应从机头向机尾递增 U`);

    const stbdTail = computeLiveryDecalUv([sideX, midY, z2], [0.95, 0, 0], prof);
    const stbdNose = computeLiveryDecalUv([sideX, midY, z1], [0.95, 0, 0], prof);
    assert.equal(stbdTail.region, 'side', `${key} 右舷丝印未命中`);
    assert.ok(stbdNose.u > stbdTail.u, `${key} 右舷应反向映射防反字`);
  }

  // MH-47G / CH-47F 侧舷丝印盒上界严防跨过 Y=1.80m 油箱顶棚折棱被裁
  assert.ok(AIRLIFT_LIVERY_PROFILES.US_MH47.sideDecalMaxY <= 1.72, 'MH-47G 侧舷丝印需限位在 1.72m 内防顶棚折棱裁剪');
  assert.ok(AIRLIFT_LIVERY_PROFILES.US_CH47.sideDecalMaxY <= 1.74, 'CH-47F 侧舷丝印需限位在 1.74m 内防顶棚折棱裁剪');

  // V-22 高单翼外侧（|X|=4.0）不应被侧舷丝印误命中，H 型双垂尾仅外侧面命中（内侧面拒投）
  const mv22 = AIRLIFT_LIVERY_PROFILES['US_MV-22_B'];
  const wingMiss = computeLiveryDecalUv([-4.0, 1.45, -2.5], [-0.95, 0, 0], mv22);
  assert.equal(wingMiss.region, 'none');

  const v22Top = computeLiveryDecalUv([0.0, 3.9, 0.0], [0, 0.96, 0], mv22);
  assert.equal(v22Top.region, 'top');
  const v22FinOuterL = computeLiveryDecalUv([-2.7, 4.75, 9.75], [-0.95, 0, 0], mv22);
  const v22FinOuterR = computeLiveryDecalUv([2.7, 4.75, 9.75], [0.95, 0, 0], mv22);
  const v22FinInnerL = computeLiveryDecalUv([-2.6, 4.75, 9.75], [0.95, 0, 0], mv22);
  assert.equal(v22FinOuterL.region, 'fin');
  assert.equal(v22FinOuterR.region, 'fin');
  assert.equal(v22FinInnerL.region, 'none');
});

test('Case 4: CH-53K / CH-47 / V-22（5 槽位）同屏材质隔离、池化复用、配件保护与无损还原', () => {
  const envA = { id: 'env_sandbox' };
  const envB = { id: 'env_armory' };
  const sharedMats = {
    main: makeFakeMat('m_main', { envMap: envA }),
    glass: makeFakeMat('m_glass_stylized', { transparent: true }),
    ext0: makeFakeMat('m_ext_0'),
    ext1: makeFakeMat('m_ext_1', { alphaTest: 0.5 }),
    outline: makeFakeMat('scv_stylized_outline', { isStandard: false }),
    blur: makeFakeMat('rotor_blur', { isStandard: false }),
  };

  const regularRig = buildFakeCh53Rig(sharedMats);
  const airliftRig1 = buildFakeCh53Rig(sharedMats);
  const airliftRig2 = buildFakeCh53Rig(sharedMats);

  const res1 = applyVehicleLiveryOverride(airliftRig1.root, { slug: 'US_CH53K', liveryId: 'airlift_bio_escort', THREE: FAKE_THREE });
  assert.equal(res1.applied, true);
  assert.equal(res1.replacedMeshCount, 3);
  assert.deepEqual(res1.slots.sort(), ['hull', 'main_rotor', 'tail_rotor']);

  assert.equal(regularRig.hullMain.material, sharedMats.main);
  assert.equal(airliftRig1.hullGlass.material, sharedMats.glass);
  assert.equal(airliftRig1.hullOutline.material, sharedMats.outline);
  assert.equal(airliftRig1.blurDisc.material, sharedMats.blur);

  const res2 = applyVehicleLiveryOverride(airliftRig2.root, { slug: 'US_CH53K', liveryId: 'airlift_bio_escort', THREE: FAKE_THREE });
  assert.equal(res2.applied, true);
  assert.equal(airliftRig2.hullMain.material, airliftRig1.hullMain.material);

  syncVehicleLiveryEnvMap(envB);
  assert.equal(airliftRig1.hullMain.material.envMap, envB);
  assert.equal(regularRig.hullMain.material.envMap, envA);

  // V-22 5 槽位（hull + nacelle_left + nacelle_right + proprotor）全部覆写与一键还原
  const v22Regular = buildFakeV22Rig(sharedMats);
  const v22Escort = buildFakeV22Rig(sharedMats);
  const resV22 = applyVehicleLiveryOverride(v22Escort.root, { slug: 'US_MV-22_b', liveryId: 'auto', THREE: FAKE_THREE });
  assert.equal(resV22.applied, true);
  assert.equal(resV22.liveryId, 'airlift_bio_escort');
  assert.equal(resV22.replacedMeshCount, 5);
  assert.deepEqual(resV22.slots.sort(), ['hull', 'nacelle_left', 'nacelle_right', 'proprotor']);
  assert.equal(v22Regular.hullMain.material, sharedMats.main);
  assert.equal(v22Escort.hullGlass.material, sharedMats.glass);
  assert.equal(v22Escort.hullOutline.material, sharedMats.outline);
  assert.notEqual(v22Escort.nlMesh.material, v22Escort.hullMain.material);
  assert.notEqual(v22Escort.rlMesh.material, v22Escort.nlMesh.material);

  const resV22Orig = applyVehicleLiveryOverride(v22Escort.root, { slug: 'US_MV-22_b', liveryId: 'original', THREE: FAKE_THREE });
  assert.equal(resV22Orig.applied, false);
  assert.equal(v22Escort.hullMain.material, sharedMats.main);
  assert.equal(v22Escort.nlMesh.material, sharedMats.main);
  assert.equal(v22Escort.rlMesh.material, sharedMats.main);

  // CH-47 覆写与 auto 解析
  const ch47Rig = buildFakeCh53Rig(sharedMats);
  const resCh47 = applyVehicleLiveryOverride(ch47Rig.root, { slug: 'US_Ch47', liveryId: 'auto', THREE: FAKE_THREE });
  assert.equal(resCh47.applied, true);
  assert.equal(resCh47.liveryId, 'airlift_bio_escort');
  assert.notEqual(ch47Rig.hullMain.material, airliftRig1.hullMain.material);

  // 实机材质边界 1：MH-47G 主体 m_main 带 alphaTest=0.383 仍须覆写（跳过 ext_0/ext_1）
  const mh47Mats = {
    main: makeFakeMat('m_main', { alphaTest: 0.383, envMap: envA }),
    glass: sharedMats.glass,
    ext0: sharedMats.ext0,
    ext1: sharedMats.ext1,
    outline: sharedMats.outline,
    blur: sharedMats.blur,
  };
  const mh47Rig = buildFakeCh53Rig(mh47Mats);
  const resMh47 = applyVehicleLiveryOverride(mh47Rig.root, { slug: 'US_MH47', liveryId: 'auto', THREE: FAKE_THREE });
  assert.equal(resMh47.applied, true);
  assert.equal(resMh47.liveryId, 'airlift_bio_escort');
  assert.equal(resMh47.replacedMeshCount, 3);
  assert.equal(mh47Rig.hullExt0.material, sharedMats.ext0);

  // 实机材质边界 2：MV-22B / CV-22B 机身与短舱/旋翼使用 m_ext_0、内饰使用 m_ext_1；历史遗留方案 B 自动安全回落至方案 A
  const v22RealMats = {
    main: sharedMats.ext0,
    glass: sharedMats.glass,
    ext0: sharedMats.ext1,
    ext1: sharedMats.ext1,
    outline: sharedMats.outline,
    blur: sharedMats.blur,
  };
  const cv22RealRig = buildFakeV22Rig(v22RealMats);
  const resCv22Real = applyVehicleLiveryOverride(cv22RealRig.root, { slug: 'US_CV-22_b', liveryId: 'auto', THREE: FAKE_THREE });
  assert.equal(resCv22Real.applied, true);
  assert.equal(resCv22Real.liveryId, 'airlift_bio_escort');
  assert.equal(resCv22Real.replacedMeshCount, 5);
  assert.deepEqual(resCv22Real.slots.sort(), ['hull', 'nacelle_left', 'nacelle_right', 'proprotor']);

  const resCv22LegacyB = applyVehicleLiveryOverride(cv22RealRig.root, { slug: 'US_CV-22_b', liveryId: 'airlift_bio_tactical', THREE: FAKE_THREE });
  assert.equal(resCv22LegacyB.applied, true);
  assert.equal(resCv22LegacyB.liveryId, 'airlift_bio_escort');

  const resCv22LegacyHazmat = applyVehicleLiveryOverride(cv22RealRig.root, { slug: 'US_CV-22_b', liveryId: 'airlift_bio_hazmat', THREE: FAKE_THREE });
  assert.equal(resCv22LegacyHazmat.applied, true);
  assert.equal(resCv22LegacyHazmat.liveryId, 'airlift_bio_escort');

  // 武器库按钮控制器二态循环（original -> airlift_bio_escort -> original）
  const clickHandlers = [];
  const activeClasses = new Set();
  const attrs = {};
  const fakeButton = {
    hidden: true,
    textContent: '',
    title: '',
    classList: {
      toggle(cls, force) {
        if (force) activeClasses.add(cls);
        else activeClasses.delete(cls);
      },
    },
    setAttribute(k, v) { attrs[k] = v; },
    addEventListener(evt, fn) { if (evt === 'click') clickHandlers.push(fn); },
  };
  const armoryCtrl = createArmoryLiveryController({ button: fakeButton, THREE: FAKE_THREE });
  armoryCtrl.bindVehicle('US_MH47', mh47Rig.root, 'original');
  assert.equal(fakeButton.hidden, false);
  assert.equal(armoryCtrl.getMode(), 'original');
  assert.equal(fakeButton.textContent, '涂装 · 常规');
  assert.equal(attrs['aria-pressed'], 'false');

  clickHandlers[0]();
  assert.equal(armoryCtrl.getMode(), 'airlift_bio_escort');
  assert.equal(fakeButton.textContent, '空运 · 隔离护卫');
  assert.equal(attrs['aria-pressed'], 'true');
  assert.equal(activeClasses.has('is-active'), true);

  clickHandlers[0]();
  assert.equal(armoryCtrl.getMode(), 'original');
  assert.equal(fakeButton.textContent, '涂装 · 常规');
  assert.equal(attrs['aria-pressed'], 'false');
  assert.equal(activeClasses.has('is-active'), false);

  armoryCtrl.bindVehicle('US_M1A2', regularRig.root, 'original');
  assert.equal(fakeButton.hidden, true);

  disposeVehicleLiveryCache();
});

console.log(`=== 全部 ${passed}/${passed} 项 5 机型涂装覆写校验通过 ===`);
