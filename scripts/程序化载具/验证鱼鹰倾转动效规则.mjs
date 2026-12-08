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
      assert.ok(mount.rig.mainRotorPivot.rotation.y > 0.5);
      assert.ok(Math.abs(mount.rig.tailRotorPivot.rotation.y + mount.rig.mainRotorPivot.rotation.y) < 1e-6, `${tc.slug} 纵列双桨应严格反向`);
      assert.equal(mount.rig.rotorBlurDisc.visible, true);
      assert.equal(mount.rig.tailBlurDisc.visible, true);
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

if (process.exitCode && process.exitCode !== 0) {
  console.error(`\n鱼鹰倾转动效单测失败 (通过 ${passed}/4)`);
} else {
  console.log(`\n鱼鹰倾转动效单测全部通过：${passed}/4`);
}
