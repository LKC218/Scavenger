/**
 * SCAV-102 倾转旋翼拆分与 6 款旋翼运输动效规则单测（Node ESM，无浏览器依赖）：
 * - 验证 computeTiltrotorNacelleAngle 纯数学倾转求解（0°↔90° 模式、速度映射、限速平滑与钳位）；
 * - 验证 buildVehicleRigHierarchy 对 US_MV-22_b / US_CV-22_b 5 槽位真实元数据建立父子联动树与 Z 轴模糊圆盘；
 * - 验证 mountTransportRotorRig 统一挂载与驱动全 6 款旋翼运输机型（CH-53K/E、CH-47/MH-47G 纵列反向、MV-22B/CV-22B 倾转反向）；
 * - 验证 stepVehicleAnimations 倾转模式与已有坦克/直升机/固定翼刚体兼容。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildVehicleRigHierarchy,
  computeTiltrotorNacelleAngle,
  mountTransportRotorRig,
  setVehicleTiltAngle,
  stepVehicleAnimations,
  stepVehicleRotorRig,
} from '../../src/程序化地图/载具动效控制.mjs';
import {
  ROTOR_TIP_LIGHT_BLOOM_CAP,
  createRotorcraftExhaustHeatRig,
  createRotorcraftNavStrobeRig,
  resolveRotorcraftVisualProfile,
} from '../../src/程序化地图/旋翼外观特效.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DEG2RAD = Math.PI / 180;
let passed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

function createMockThree() {
  class MockVec3 {
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    set(x, y, z) {
      this.x = x;
      this.y = y;
      this.z = z;
      return this;
    }
    copy(v) {
      this.x = v.x;
      this.y = v.y;
      this.z = v.z;
      return this;
    }
  }
  class MockEuler {
    constructor(x = 0, y = 0, z = 0, order = 'XYZ') {
      this.x = x;
      this.y = y;
      this.z = z;
      this.order = order;
    }
  }
  class MockObject3D {
    constructor() {
      this.name = '';
      this.position = new MockVec3();
      this.rotation = new MockEuler();
      this.children = [];
      this.parent = null;
      this.userData = {};
      this.visible = true;
      this.castShadow = false;
      this.receiveShadow = false;
      this.renderOrder = 0;
    }
    add(child) {
      if (!child) return this;
      if (child.parent && child.parent !== this) {
        child.parent.remove(child);
      }
      child.parent = this;
      if (!this.children.includes(child)) this.children.push(child);
      return this;
    }
    remove(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      if (child && child.parent === this) child.parent = null;
      return this;
    }
    traverse(cb) {
      cb(this);
      for (const ch of [...this.children]) ch.traverse(cb);
    }
    updateMatrixWorld() {}
    clone(recursive = true) {
      const copy = new this.constructor();
      copy.name = this.name;
      copy.position.copy(this.position);
      copy.rotation = new MockEuler(this.rotation.x, this.rotation.y, this.rotation.z, this.rotation.order);
      copy.userData = { ...this.userData };
      copy.visible = this.visible;
      copy.isMesh = this.isMesh;
      copy.geometry = this.geometry;
      copy.material = this.material;
      if (recursive) {
        for (const ch of this.children) copy.add(ch.clone(true));
      }
      return copy;
    }
  }
  class Group extends MockObject3D {}
  class RingGeometry {
    constructor(innerRadius, outerRadius, thetaSegments) {
      this.innerRadius = innerRadius;
      this.outerRadius = outerRadius;
      this.thetaSegments = thetaSegments;
      this.rotatedX = 0;
      this.rotatedY = 0;
      this.disposed = false;
    }
    rotateX(rad) {
      this.rotatedX += rad;
    }
    rotateY(rad) {
      this.rotatedY += rad;
    }
    dispose() {
      this.disposed = true;
    }
  }
  class MeshBasicMaterial {
    constructor(opts = {}) {
      Object.assign(this, opts);
      this.disposed = false;
    }
    dispose() {
      this.disposed = true;
    }
  }
  class Mesh extends MockObject3D {
    constructor(geometry, material) {
      super();
      this.isMesh = true;
      this.geometry = geometry;
      this.material = material;
    }
  }
  return { Group, Mesh, RingGeometry, MeshBasicMaterial };
}

function createShaderMockThree() {
  const base = createMockThree();
  class BufferAttribute {
    constructor(array, itemSize) {
      this.array = array;
      this.itemSize = itemSize;
    }
  }
  class BufferGeometry {
    constructor() {
      this.attributes = {};
      this.index = null;
      this.disposed = false;
    }
    setAttribute(name, attr) { this.attributes[name] = attr; }
    setIndex(idx) { this.index = idx; }
    dispose() { this.disposed = true; }
  }
  class ShaderMaterial {
    constructor(opts = {}) {
      this.uniforms = opts.uniforms || {};
      this.transparent = Boolean(opts.transparent);
      this.depthWrite = Boolean(opts.depthWrite);
      this.toneMapped = Boolean(opts.toneMapped);
      this.side = opts.side;
      this.disposed = false;
    }
    dispose() { this.disposed = true; }
  }
  return { ...base, BufferAttribute, BufferGeometry, ShaderMaterial, DoubleSide: 2, AdditiveBlending: 2 };
}

function buildMockParsedFromMeta(THREE, meta) {
  const scene = new THREE.Group();
  scene.name = 'vehicle';
  const templateGeos = [];
  const templateMats = [];
  for (const s of meta.slots || []) {
    const slotNode = new THREE.Group();
    slotNode.name = s.slot;
    slotNode.position.set(s.pivot[0], s.pivot[1], s.pivot[2]);
    const g = { disposed: false, dispose() { this.disposed = true; } };
    const m = { disposed: false, dispose() { this.disposed = true; } };
    templateGeos.push(g);
    templateMats.push(m);
    const mesh = new THREE.Mesh(g, m);
    mesh.name = `${s.slot}_mesh`;
    slotNode.add(mesh);
    scene.add(slotNode);
  }
  return { parsed: { scene }, templateGeos, templateMats };
}

function loadMeta(slug) {
  const localMeta = path.join(ROOT, 'local-data/程序化载具/V001-b4570e71/V2-全库编译/meta', `${slug}.json`);
  const pubMeta = path.join(ROOT, 'public/assets/vehicles-v3/v2/meta', `${slug}.json`);
  const p = fs.existsSync(localMeta) ? localMeta : pubMeta;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

test('01. computeTiltrotorNacelleAngle 模式、速度映射、限速与钳位正确', () => {
  const hover = computeTiltrotorNacelleAngle({ mode: 'hover', instant: true });
  assert.ok(Math.abs(hover.angleDeg - 90) < 1e-6);

  const trans = computeTiltrotorNacelleAngle({ mode: 'transition', instant: true });
  assert.ok(Math.abs(trans.angleDeg - 45) < 1e-6);

  const cruise = computeTiltrotorNacelleAngle({ mode: 'cruise', instant: true });
  assert.ok(Math.abs(cruise.angleDeg - 0) < 1e-6);

  const slowAuto = computeTiltrotorNacelleAngle({ mode: 'auto', speedMps: 2, cruiseSpeedMps: 26, instant: true });
  assert.ok(Math.abs(slowAuto.angleDeg - 90) < 1e-6);

  const midAuto = computeTiltrotorNacelleAngle({ mode: 'auto', speedMps: 15, cruiseSpeedMps: 26, instant: true });
  assert.ok(Math.abs(midAuto.angleDeg - 45) < 1e-6);

  const fastAuto = computeTiltrotorNacelleAngle({ mode: 'auto', speedMps: 30, cruiseSpeedMps: 26, instant: true });
  assert.ok(Math.abs(fastAuto.angleDeg - 0) < 1e-6);

  const clampedHi = computeTiltrotorNacelleAngle({ targetDeg: 145, instant: true });
  assert.ok(Math.abs(clampedHi.angleDeg - 90) < 1e-6);

  const slewed = computeTiltrotorNacelleAngle({ targetDeg: 90, currentRad: 0, dt: 0.1, slewRateRadPerSec: 1.0 });
  assert.ok(Math.abs(slewed.angleRad - 0.1) < 1e-6);
});

test('02. buildVehicleRigHierarchy 对 MV-22B 与 CV-22B 建立 5 槽位父子联动与精确枢轴', () => {
  const THREE = createMockThree();
  for (const slug of ['US_MV-22_b', 'US_CV-22_b']) {
    const meta = loadMeta(slug);
    assert.deepEqual(
      meta.slots.map(s => s.slot).sort(),
      ['hull', 'rotor_left', 'rotor_right', 'tilt_nacelle_left', 'tilt_nacelle_right'],
    );
    const { parsed } = buildMockParsedFromMeta(THREE, meta);
    const rig = buildVehicleRigHierarchy(parsed, meta, { THREE, isScvveh: true });
    assert.equal(rig.hasTiltrotor, true);
    assert.ok(rig.tiltNacelleLeftPivot && rig.tiltNacelleRightPivot);
    assert.ok(rig.rotorLeftPivot && rig.rotorRightPivot);
    assert.equal(rig.rotorLeftPivot.parent, rig.tiltNacelleLeftPivot, `${slug} 左桨必须挂载在左短舱枢轴下`);
    assert.equal(rig.rotorRightPivot.parent, rig.tiltNacelleRightPivot, `${slug} 右桨必须挂载在右短舱枢轴下`);
    assert.ok(rig.rotorLeftBlurDisc && rig.rotorRightBlurDisc, `${slug} 必须生成左右防频闪模糊圆盘`);
    assert.equal(rig.rotorLeftBlurDisc.geometry.rotatedX, 0, 'Z 轴倾转桨模糊圆盘不应绕 X 轴放平');
    assert.ok(rig.rotorLeftBlurDisc.position.z > 0.1, 'Z 轴模糊圆盘应偏移到桨叶平面');

    const lRot = meta.slots.find(s => s.slot === 'tilt_nacelle_left').pivot;
    const lProp = meta.slots.find(s => s.slot === 'rotor_left').pivot;
    assert.ok(Math.abs(rig.rotorLeftPivot.position.x - (lProp[0] - lRot[0])) < 1e-4);
    assert.ok(Math.abs(rig.rotorLeftPivot.position.y - (lProp[1] - lRot[1])) < 1e-4);
    assert.ok(Math.abs(rig.rotorLeftPivot.position.z - (lProp[2] - lRot[2])) < 1e-4);

    setVehicleTiltAngle(rig, 90);
    assert.ok(Math.abs(rig.tiltNacelleLeftPivot.rotation.x - Math.PI / 2) < 1e-6);
    assert.ok(Math.abs(rig.tiltNacelleRightPivot.rotation.x - Math.PI / 2) < 1e-6);
  }
});

test('03. mountTransportRotorRig 统一支持全部 6 款旋翼运输机型并保护模板共享几何', () => {
  const THREE = createMockThree();
  const cases = [
    { slug: 'US_CH53K', kind: 'conventional' },
    { slug: 'US_CH53', kind: 'conventional' },
    { slug: 'US_Ch47', kind: 'tandem' },
    { slug: 'US_MH47', kind: 'tandem' },
    { slug: 'US_MV-22_b', kind: 'tiltrotor' },
    { slug: 'US_CV-22_b', kind: 'tiltrotor' },
  ];
  for (const tc of cases) {
    const meta = loadMeta(tc.slug);
    const { parsed, templateGeos, templateMats } = buildMockParsedFromMeta(THREE, meta);
    const mount = mountTransportRotorRig(parsed, meta, { THREE, initialTiltDeg: 45, blurDiscVisible: true });
    assert.equal(mount.kind, tc.kind, `${tc.slug} 类型匹配`);
    assert.equal(mount.hasRotors, true);
    mount.step(0.05);

    if (tc.kind === 'tandem') {
      const expectedOffsetRad = (tc.slug === 'US_MH47' ? -1.95 : -1.35) * DEG2RAD;
      assert.ok(mount.rig.mainRotorPivot.rotation.y > 0.5);
      assert.ok(Math.abs(mount.rig.tailPhaseOffsetRad - expectedOffsetRad) < 1e-6, `${tc.slug} 纵列 60° 错相偏置未对齐`);
      assert.ok(Math.abs((mount.rig.tailRotorPivot.rotation.y + mount.rig.mainRotorPivot.rotation.y) - mount.rig.tailPhaseOffsetRad) < 1e-6, `${tc.slug} 纵列双桨应保持严格反向与标定错相`);
      assert.equal(mount.rig.rotorBlurDisc.visible, true);
      assert.equal(mount.rig.tailBlurDisc.visible, true);
      const shaderThree = createShaderMockThree();
      const shaderMount = mountTransportRotorRig(buildMockParsedFromMeta(shaderThree, meta).parsed, meta, { THREE: shaderThree });
      shaderMount.step(0.05);
      assert.ok(Math.abs(shaderMount.rig.tailBlurDisc.material.uniforms.uPhase.value - shaderMount.rig.tailRotorPivot.rotation.y) < 1e-6, `${tc.slug} 尾桨模糊圆盘着色器相位应同步错相`);
      shaderMount.dispose();
    } else if (tc.kind === 'conventional') {
      assert.ok(mount.rig.mainRotorPivot.rotation.y > 0.5);
      assert.ok(mount.rig.tailRotorPivot.rotation.x > 0.5);
      assert.equal(mount.rig.rotorBlurDisc.visible, true);
    } else {
      assert.ok(Math.abs(mount.rig.tiltNacelleLeftPivot.rotation.x - 45 * DEG2RAD) < 1e-6);
      assert.ok(mount.rig.rotorLeftPivot.rotation.z > 0.5);
      assert.ok(Math.abs(mount.rig.rotorRightPivot.rotation.z + mount.rig.rotorLeftPivot.rotation.z) < 1e-6, `${tc.slug} 左右旋翼应反向`);
      assert.equal(mount.rig.rotorLeftBlurDisc.visible, true);
      assert.equal(mount.rig.rotorRightBlurDisc.visible, true);

      mount.setTiltDeg(90);
      assert.ok(Math.abs(mount.rig.tiltNacelleRightPivot.rotation.x - 90 * DEG2RAD) < 1e-6);
      mount.setBlurDiscVisible(false);
      assert.equal(mount.rig.rotorLeftBlurDisc.visible, false);
    }

    mount.dispose();
    for (const g of templateGeos) assert.equal(g.disposed, false, 'dispose 不得销毁模板缓存几何');
    for (const m of templateMats) assert.equal(m.disposed, false, 'dispose 不得销毁模板缓存材质');
  }
});

test('04. stepVehicleAnimations 驱动鱼鹰速度自动倾转与显式目标角倾转', () => {
  const THREE = createMockThree();
  const meta = loadMeta('US_MV-22_b');
  const { parsed } = buildMockParsedFromMeta(THREE, meta);
  const rig = buildVehicleRigHierarchy(parsed, meta, { THREE, isScvveh: true });

  const osprey = {
    id: 'MV22_01',
    role: 'helicopter',
    speed: 32,
    x: 0,
    y: 45,
    z: 0,
    yaw: 0,
    tiltTargetDeg: 90,
    rig,
  };
  for (let i = 0; i < 40; i += 1) {
    stepVehicleAnimations([osprey], { dt: 0.05, nowSec: i * 0.05 });
  }
  assert.ok(Math.abs(osprey.animState.tiltAngleDeg - 90) < 0.5, `应收敛至 90° 悬停态，实际 ${osprey.animState.tiltAngleDeg}`);
  assert.ok(osprey.rig.rotorLeftPivot.rotation.z > 0 || osprey.animState.proprotorAngle > 0);
  assert.ok(Math.abs(osprey.rig.rotorLeftPivot.rotation.z + osprey.rig.rotorRightPivot.rotation.z) < 1e-6);

  // 切至高速水平巡航
  osprey.tiltTargetDeg = null;
  osprey.tiltMode = 'auto';
  for (let i = 0; i < 60; i += 1) {
    osprey.z += 32 * 0.05;
    stepVehicleAnimations([osprey], { dt: 0.05, nowSec: (40 + i) * 0.05 });
  }
  assert.ok(osprey.animState.tiltAngleDeg < 2.0, `高速前飞应自动放平短舱至 0°，实际 ${osprey.animState.tiltAngleDeg}`);

  // stepVehicleRotorRig 静态关闭旋翼时应正确隐藏模糊圆盘
  stepVehicleRotorRig(rig, { mainRotorAngle: 0, tailRotorAngle: 0, proprotorAngle: 0, tiltAngleRad: 0 }, 0, {
    spinEnabled: false,
    blurDiscVisible: false,
  });
  assert.equal(rig.rotorLeftBlurDisc.visible, false);
});

test('05. CH-53K/E 双轴斜置尾桨枢轴、单旋翼尾桨模糊盘与抗频闪默认转速正确', () => {
  const THREE = createMockThree();
  for (const [slug, expectedCant, expectedYaw] of [['US_CH53K', 21.28, -2.91], ['US_CH53', 21.81, -0.45], ['US_AH64D', 0, 0]]) {
    const meta = loadMeta(slug);
    const { parsed, templateGeos, templateMats } = buildMockParsedFromMeta(THREE, meta);
    const mount = mountTransportRotorRig(parsed, meta, { THREE, blurDiscVisible: true, blurDiscOpacity: 0.16 });
    const rig = mount.rig;

    assert.equal(rig.tailCantDeg, expectedCant, `${slug} 尾桨倾角应匹配实机`);
    assert.equal(rig.tailYawDeg, expectedYaw, `${slug} 尾桨偏航角应匹配实机`);
    assert.ok(rig.tailBlurDisc, `${slug} 常规尾桨必须创建 tailBlurDisc`);
    assert.ok(rig.tailCantGroup, `${slug} 必须构建静止外层 tailCantGroup 以固定模糊盘圆心`);
    assert.equal(rig.tailBlurDisc.parent, rig.tailCantGroup, `${slug} tailBlurDisc 必须挂于静止 tailCantGroup 以消除偏心公转`);
    assert.ok(rig.tailBlurDisc.geometry.rotatedY > 1.5, 'X 轴尾桨模糊盘须绕 Y 旋转至 YZ 盘面');

    const saveDiscPos = [rig.tailBlurDisc.position.x, rig.tailBlurDisc.position.y, rig.tailBlurDisc.position.z];
    if (Math.abs(expectedCant) > 0 || Math.abs(expectedYaw) > 0) {
      assert.equal(rig.tailCantGroup.rotation.order, 'YXZ');
      assert.ok(Math.abs(rig.tailCantGroup.rotation.y - expectedYaw * DEG2RAD) < 1e-6);
      assert.ok(Math.abs(rig.tailCantGroup.rotation.z - expectedCant * DEG2RAD) < 1e-6);
      assert.equal(rig.tailRotorPivot.parent, rig.tailCantGroup);
      const restAlign = rig.tailRotorPivot.children.find(c => c.name === 'rest_tail_rotor');
      assert.ok(restAlign, `${slug} 须包含反向静止补偿节点 rest_tail_rotor`);
      assert.equal(restAlign.rotation.order, 'ZXY');
      assert.ok(Math.abs(restAlign.rotation.y + expectedYaw * DEG2RAD) < 1e-6);
      assert.ok(Math.abs(restAlign.rotation.z + expectedCant * DEG2RAD) < 1e-6);
    } else {
      assert.ok(Math.abs(rig.tailCantGroup.rotation.y) < 1e-6);
      assert.ok(Math.abs(rig.tailCantGroup.rotation.z) < 1e-6);
      assert.equal(rig.tailRotorPivot.parent, rig.tailCantGroup);
    }

    const st = mount.step(0.02);
    assert.deepEqual(
      [rig.tailBlurDisc.position.x, rig.tailBlurDisc.position.y, rig.tailBlurDisc.position.z],
      saveDiscPos,
      `${slug} 旋转尾桨时 tailBlurDisc 圆心局部坐标不得位移`,
    );
    // 抗频闪默认尾桨转速 37.5 rad/s * 0.02s = 0.75 rad (而非 48 * 0.02 = 0.96)
    assert.ok(Math.abs(st.tailRotorAngle - 0.75) < 1e-6, `期望抗频闪尾桨角 0.75 rad，实际 ${st.tailRotorAngle}`);
    assert.equal(rig.tailBlurDisc.visible, true);

    mount.setBlurDiscOpacity(0.16);
    assert.ok(rig.tailBlurDisc.material.opacity > 0.25, '尾桨盘透明度须按比例放大以保证 540p 下清晰');

    mount.setBlurDiscVisible(false);
    assert.equal(rig.tailBlurDisc.visible, false);

    mount.dispose();
    for (const g of templateGeos) assert.equal(g.disposed, false);
    for (const m of templateMats) assert.equal(m.disposed, false);
  }
});

test('06. 旋翼外观特效子模块（程序化桨盘 Shader + 航灯/双闪 1 DC + 3 发排气热浪 1 DC + 安全释放）', () => {
  const THREE = createShaderMockThree();
  const meta = loadMeta('US_CH53K');
  const prof = resolveRotorcraftVisualProfile(meta);
  assert.equal(prof.mainBladeCount, 7);
  assert.equal(prof.tailBladeCount, 4);
  assert.equal(prof.navStrobes.length, 6);
  assert.equal(prof.exhausts.length, 3);
  const compactProf = resolveRotorcraftVisualProfile({ slug: 'US_CH53K' });
  assert.equal(compactProf.exhausts.length, 3, '精简 .scvi 元数据下亦须回退解析出 3 处涡轴排气管');

  const nav = createRotorcraftNavStrobeRig(THREE, meta, { linearOutput: true });
  const exhaust = createRotorcraftExhaustHeatRig(THREE, meta, { linearOutput: true });
  assert.ok(nav?.mesh && exhaust?.mesh);
  assert.equal(nav.mesh.userData.ownsGeoMat, true);
  assert.equal(exhaust.mesh.userData.ownsGeoMat, true);
  assert.equal(exhaust.portCount, 3);
  assert.equal(nav.mesh.geometry.attributes.position.array.length, 6 * 4 * 3);

  const { parsed, templateGeos, templateMats } = buildMockParsedFromMeta(THREE, meta);
  const mount = mountTransportRotorRig(parsed, meta, { THREE, linearOutput: true });
  assert.ok(mount.rig.rotorBlurDisc.material.uniforms?.uPhase);
  assert.ok(mount.rig.tailBlurDisc.material.uniforms?.uIsTail?.value === 1.0);
  assert.ok(mount.rig.navStrobeFx && mount.rig.exhaustHeatFx);

  mount.step(0.05, { throttle01: 0.95, downwash01: 0.8 });
  assert.ok(mount.rig.rotorBlurDisc.material.uniforms.uPhase.value > 1.0);
  assert.ok(mount.rig.exhaustHeatFx.mesh.material.uniforms.uThrottle.value > 0.9);

  const ownedGeos = [];
  const ownedMats = [];
  mount.root.traverse(o => {
    if (o.isMesh && o.userData?.ownsGeoMat) {
      ownedGeos.push(o.geometry);
      ownedMats.push(o.material);
    }
  });
  assert.ok(ownedGeos.length >= 4, '应挂载主盘、尾盘、航灯、排气热浪 4 套独立几何材质');
  mount.dispose();
  for (const g of ownedGeos) assert.equal(g.disposed, true);
  for (const m of ownedMats) assert.equal(m.disposed, true);
  for (const g of templateGeos) assert.equal(g.disposed, false);
  for (const m of templateMats) assert.equal(m.disposed, false);
});

test('07. 纵列前倾主桨双层倾轴(CH-47F/MH-47G/UH-1Y)与全库斜置尾桨配置解析正确', () => {
  const THREE = createMockThree();

  const ch47Meta = loadMeta('US_Ch47');
  const ch47Parsed = buildMockParsedFromMeta(THREE, ch47Meta).parsed;
  const ch47Rig = buildVehicleRigHierarchy(ch47Parsed, ch47Meta, { THREE, isScvveh: true });
  assert.ok(Math.abs(ch47Rig.mainTiltXDeg - 4.84) < 1e-4);
  assert.ok(Math.abs(ch47Rig.tailTiltXDeg - 5.53) < 1e-4);
  assert.ok(ch47Rig.mainTiltGroup && ch47Rig.tailTiltGroup, 'CH-47F 前后纵列双桨均须建立前倾外层组');
  assert.ok(Math.abs(ch47Rig.mainTiltGroup.rotation.x + 4.84 * DEG2RAD) < 1e-6);
  assert.ok(Math.abs(ch47Rig.tailTiltGroup.rotation.x + 5.53 * DEG2RAD) < 1e-6);
  assert.equal(ch47Rig.rotorBlurDisc.parent, ch47Rig.mainTiltGroup);
  assert.equal(ch47Rig.tailBlurDisc.parent, ch47Rig.tailTiltGroup);
  const ch47RestMain = ch47Rig.mainRotorPivot.children.find(c => c.name === 'rest_main_rotor');
  const ch47RestTail = ch47Rig.tailRotorPivot.children.find(c => c.name === 'rest_tail_rotor');
  assert.ok(ch47RestMain && Math.abs(ch47RestMain.rotation.x - 4.84 * DEG2RAD) < 1e-6);
  assert.ok(ch47RestTail && Math.abs(ch47RestTail.rotation.x - 5.53 * DEG2RAD) < 1e-6);

  const mh47Meta = loadMeta('US_MH47');
  const mh47Rig = buildVehicleRigHierarchy(buildMockParsedFromMeta(THREE, mh47Meta).parsed, mh47Meta, { THREE, isScvveh: true });
  assert.ok(Math.abs(mh47Rig.mainTiltXDeg - 7.66) < 1e-4);
  assert.equal(mh47Rig.tailTiltXDeg, 0);
  assert.ok(mh47Rig.mainTiltGroup && !mh47Rig.tailTiltGroup);

  const uh1yMeta = loadMeta('US_UH-1Y');
  const uh1yRig = buildVehicleRigHierarchy(buildMockParsedFromMeta(THREE, uh1yMeta).parsed, uh1yMeta, { THREE, isScvveh: true });
  assert.ok(Math.abs(uh1yRig.mainTiltXDeg - 3.7) < 1e-4);
  assert.ok(uh1yRig.mainTiltGroup);
  const uh1yRest = uh1yRig.mainRotorPivot.children.find(c => c.name === 'rest_main_rotor');
  assert.ok(uh1yRest && Math.abs(uh1yRest.rotation.x + uh1yRig.mainTiltGroup.rotation.x) < 1e-6);

  const pRah = resolveRotorcraftVisualProfile({ slug: 'US_RAH66' });
  assert.equal(pRah.tailCantDeg, 9.17);
  assert.equal(pRah.tailBladeCount, 6);

  const pMh60m = resolveRotorcraftVisualProfile({ slug: 'US_MH60M_SOAR' });
  assert.equal(pMh60m.tailCantDeg, 20.0);
  assert.equal(pMh60m.tailBladeCount, 4);

  const pMh60x = resolveRotorcraftVisualProfile({ slug: 'US_MH60X' });
  assert.equal(pMh60x.tailCantDeg, 5.0);
  assert.equal(pMh60x.tailBladeCount, 5);

  const pAh6 = resolveRotorcraftVisualProfile({ slug: 'US_AH6' });
  assert.equal(pAh6.tailCantDeg, 17.55);
  assert.equal(pAh6.tailYawDeg, 1.33);
  assert.equal(pAh6.tailBladeCount, 4);

  const pAh1z = resolveRotorcraftVisualProfile({ slug: 'US_AH-1Z_Viper' });
  assert.equal(pAh1z.mainTiltXDeg, 0);
  assert.equal(pAh1z.tailCantDeg, 0);
});

test('08. V-22 短舱随动 AE 1107C 热排气与 <=1.16 零白雾 38ft 桨尖微光弧联动校验', () => {
  const THREE = createShaderMockThree();
  assert.ok(ROTOR_TIP_LIGHT_BLOOM_CAP <= 1.16, `桨尖微光弧上限不得超过 1.16，实际=${ROTOR_TIP_LIGHT_BLOOM_CAP}`);

  for (const slug of ['US_MV-22_b', 'US_CV-22_b']) {
    const meta = loadMeta(slug);
    const { parsed, templateGeos, templateMats } = buildMockParsedFromMeta(THREE, meta);
    const mount = mountTransportRotorRig(parsed, meta, { THREE, initialTiltDeg: 52, linearOutput: true });
    const rig = mount.rig;

    assert.ok(rig.exhaustHeatFx && rig.exhaustHeatFx.isNacelleMounted, `${slug} 必须挂接短舱随动热排气`);
    assert.equal(rig.exhaustHeatFx.leftMesh.parent, rig.tiltNacelleLeftPivot, `${slug} 左排气必须随左短舱联动`);
    assert.equal(rig.exhaustHeatFx.rightMesh.parent, rig.tiltNacelleRightPivot, `${slug} 右排气必须随右短舱联动`);

    assert.ok(rig.rotorTipLightFx, `${slug} 必须挂接 38ft 桨尖微光弧`);
    assert.equal(rig.rotorTipLightFx.leftMesh.parent, rig.rotorLeftPivot, `${slug} 左桨尖微光弧须挂于左旋翼枢轴`);
    assert.equal(rig.rotorTipLightFx.rightMesh.parent, rig.rotorRightPivot, `${slug} 右桨尖微光弧须挂于右旋翼枢轴`);
    assert.ok(rig.rotorTipLightFx.bloomCap <= 1.16);
    assert.ok(rig.rotorTipLightFx.leftMesh.material.uniforms.uBloomCap.value <= 1.16);
    assert.ok(rig.rotorTipLightFx.rightMesh.material.uniforms.uBloomCap.value <= 1.16);

    mount.setTiltDeg(96);
    assert.ok(Math.abs(rig.tiltNacelleLeftPivot.rotation.x - 96 * DEG2RAD) < 1e-6);
    assert.ok(Math.abs(rig.tiltNacelleRightPivot.rotation.x - 96 * DEG2RAD) < 1e-6);

    mount.step(0.05, { throttle01: 0.95, downwash01: 0.95, envMode: 'night' });
    assert.equal(rig.exhaustHeatFx.leftMesh.visible, true);
    assert.equal(rig.rotorTipLightFx.leftMesh.visible, true);

    const ownedGeos = [];
    const ownedMats = [];
    mount.root.traverse(o => {
      if (o.isMesh && o.userData?.ownsGeoMat) {
        ownedGeos.push(o.geometry);
        ownedMats.push(o.material);
      }
    });
    assert.ok(ownedGeos.length >= 6, `${slug} 应包含双桨盘、航灯、双短舱排气、双桨尖光弧全部自建网格`);
    mount.dispose();
    for (const g of ownedGeos) assert.equal(g.disposed, true);
    for (const m of ownedMats) assert.equal(m.disposed, true);
    for (const g of templateGeos) assert.equal(g.disposed, false);
    for (const m of templateMats) assert.equal(m.disposed, false);
  }
});

if (process.exitCode && process.exitCode !== 0) {
  console.error(`\n鱼鹰与旋翼外观动效单测失败 (通过 ${passed})`);
} else {
  console.log(`\n鱼鹰与旋翼外观动效单测全部通过：${passed}/${passed}`);
}
