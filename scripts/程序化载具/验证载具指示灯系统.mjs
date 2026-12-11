/**
 * SCAV-129 全库 129 车航灯、车灯与战术指示灯系统纯规则单测（Node ESM，无浏览器依赖）：
 * - 验证 20 旋翼 + 32 固定翼/UAV 100% 命中实机 preset 档案、全系固定翼含错位翼尖白闪、9 款运输/通用直升机补齐机鼻着陆灯且基础色值 <= 1.16；
 * - 验证 77 地面载具生成前大灯(z<0)/刹车尾灯(z>0)/战术防空缝微光，且宽度切片求解器不受炮管与天线拉偏；
 * - 验证 on / blackout 两态切换、AdditiveBlending 去白雾微缩灯珠、uLandingLight 按需工况、固定翼运输机频闪时钟推进及吊运/阵亡载荷自动熄灯与资源释放。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createRotorcraftNavStrobeRig,
  createVehicleLightsRig,
  getGlobalVehicleLightMode,
  resolveEffectiveVehicleLightMode,
  resolveVehicleLightProfile,
  setGlobalVehicleLightMode,
  solveGroundVehicleLightsFromHull,
  VEHICLE_LIGHT_MODES,
} from '../../src/程序化地图/载具指示灯系统.mjs';
import { resolveRotorcraftVisualProfile } from '../../src/程序化地图/旋翼外观特效.mjs';
import { mountTransportRotorRig, stepVehicleAnimations } from '../../src/程序化地图/载具动效控制.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const META_DIR = path.join(ROOT, 'local-data/程序化载具/V001-b4570e71/V2-全库编译/meta');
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

function loadAllMetas() {
  const files = fs.readdirSync(META_DIR).filter(f => f.endsWith('.json')).sort();
  return files.map(f => JSON.parse(fs.readFileSync(path.join(META_DIR, f), 'utf8')));
}

function createLightMockThree() {
  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    applyMatrix4() { return this; }
  }
  class Mat4 {
    copy() { return this; }
    invert() { return this; }
    multiplyMatrices() { return this; }
  }
  class Euler { constructor() { this.x = 0; this.y = 0; this.z = 0; this.order = 'XYZ'; } }
  class Obj {
    constructor() {
      this.name = '';
      this.position = new Vec3();
      this.rotation = new Euler();
      this.matrixWorld = new Mat4();
      this.children = [];
      this.parent = null;
      this.userData = {};
      this.visible = true;
    }
    add(c) {
      if (!c) return this;
      if (c.parent && c.parent !== this) c.parent.remove(c);
      c.parent = this;
      if (!this.children.includes(c)) this.children.push(c);
      return this;
    }
    remove(c) {
      const idx = this.children.indexOf(c);
      if (idx >= 0) this.children.splice(idx, 1);
      if (c && c.parent === this) c.parent = null;
      return this;
    }
    updateMatrixWorld() {}
    traverse(fn) { fn(this); for (const c of this.children) c.traverse(fn); }
    clone() {
      const copy = new this.constructor(this.geometry, this.material);
      copy.name = this.name;
      copy.position.copy(this.position);
      copy.userData = { ...this.userData };
      for (const ch of this.children) copy.add(ch.clone());
      return copy;
    }
  }
  class Group extends Obj {}
  class BufferAttribute { constructor(arr, itemSize) { this.array = arr; this.itemSize = itemSize; this.count = arr.length / itemSize; } getX(i) { return this.array[i * 3]; } getY(i) { return this.array[i * 3 + 1]; } getZ(i) { return this.array[i * 3 + 2]; } }
  class BufferGeometry {
    constructor() { this.attributes = {}; this.index = null; this.disposed = false; }
    setAttribute(k, v) { this.attributes[k] = v; }
    setIndex(i) { this.index = i; }
    rotateX() { return this; }
    rotateY() { return this; }
    dispose() { this.disposed = true; }
  }
  class RingGeometry extends BufferGeometry {}
  class PlaneGeometry extends BufferGeometry {}
  class ShaderMaterial {
    constructor(opts = {}) { Object.assign(this, opts); this.disposed = false; }
    dispose() { this.disposed = true; }
  }
  class MeshBasicMaterial extends ShaderMaterial {}
  class Mesh extends Obj {
    constructor(geometry, material) { super(); this.isMesh = true; this.geometry = geometry; this.material = material; }
  }
  return { Vector3: Vec3, Matrix4: Mat4, Euler, Group, BufferAttribute, BufferGeometry, RingGeometry, PlaneGeometry, ShaderMaterial, MeshBasicMaterial, Mesh, DoubleSide: 2, AdditiveBlending: 2 };
}

test('01. 全库 20 旋翼机与 32 固定翼/UAV 100% 命中实机档案、全系固定翼含翼尖白闪、9 运输直升机含机鼻灯且基础色 <= 1.22', () => {
  const metas = loadAllMetas();
  const rotor = metas.filter(m => m.role === 'rotorcraft');
  const planes = metas.filter(m => m.role === 'fixed_wing' || m.role === 'uav');
  assert.equal(rotor.length, 20);
  assert.equal(planes.length, 32);

  for (const m of [...rotor, ...planes]) {
    const prof = resolveVehicleLightProfile(m);
    assert.equal(prof.presetSource, 'preset', `${m.slug} 须命中实机 preset 档案`);
    assert.ok(prof.lights.length >= 3, `${m.slug} 至少 3 盏指示灯`);
    const navs = prof.lights.filter(l => l.kind === 2);
    assert.equal(navs.length, 2, `${m.slug} 须含左红右绿两盏航灯`);
    const left = navs.find(l => l.pos[0] < 0);
    const right = navs.find(l => l.pos[0] > 0);
    assert.ok(left && left.color[0] > left.color[1], `${m.slug} 左航灯须为红灯`);
    assert.ok(right && right.color[1] > right.color[0], `${m.slug} 右航灯须为绿灯`);
    for (const lt of prof.lights) {
      assert.ok(Math.max(...lt.color) <= 1.22, `${m.slug} 灯色线性上限须 <= 1.22`);
    }
  }
  for (const m of planes) {
    const prof = resolveVehicleLightProfile(m);
    const strobes = prof.lights.filter(l => l.kind === 1);
    assert.ok(strobes.length >= 2, `${m.slug} 须含全系解锁的翼尖白色强爆闪`);
  }
  for (const heliSlug of ['US_CH53K', 'US_CH53', 'US_Ch47', 'US_MH47', 'US_MV-22_b', 'US_CV-22_b', 'US_MH60M_IDAP', 'US_MH60M_SOAR', 'US_UH60M']) {
    const prof = resolveVehicleLightProfile({ slug: heliSlug, role: 'rotorcraft' });
    assert.ok(prof.lights.some(l => l.kind === 3 && l.pos[2] < -4.0), `${heliSlug} 须含机鼻着陆灯`);
  }
  const c17 = resolveVehicleLightProfile({ slug: 'US_C17_GLOBEMASTER', role: 'fixed_wing' });
  assert.ok(c17.lights.some(l => l.kind === 3 && l.pos[2] < -20), 'C-17 须含机鼻着陆灯');
  const b2 = resolveVehicleLightProfile({ slug: 'US_B2', role: 'fixed_wing' });
  assert.ok(b2.lights.some(l => l.kind === 5), 'B-2 飞翼须含编队微光示廓灯');
});

test('02. 77 款地面载具生成前大灯/刹车尾灯/防空缝且宽度切片不受长炮管与高天线欺骗', () => {
  const metas = loadAllMetas();
  const ground = metas.filter(m => m.role === 'ground');
  assert.equal(ground.length, 77);
  for (const m of ground) {
    const prof = resolveVehicleLightProfile(m);
    assert.equal(prof.domain, 'ground');
    assert.equal(prof.lights.filter(l => l.kind === 3 && l.pos[2] < 0).length, 2, `${m.slug} 须含前左右大灯`);
    assert.equal(prof.lights.filter(l => l.kind === 4 && l.pos[2] > 0).length, 2, `${m.slug} 须含后左右尾灯`);
    assert.equal(prof.lights.filter(l => l.kind === 5).length, 2, `${m.slug} 须含 2 枚防空缝示廓灯`);
  }

  // 构造带 5.5m 超前炮管与 4.6m 高鞭状天线的模拟坦克 hull
  const THREE = createLightMockThree();
  const hullNode = new THREE.Group();
  const pts = [];
  for (let zi = -3.6; zi <= 3.6; zi += 0.6) {
    for (const xi of [-1.65, -0.8, 0.8, 1.65]) {
      for (const yi of [0.5, 1.0, 1.5]) {
        pts.push(xi, yi, zi);
      }
    }
  }
  // 添加超长前伸细炮管 (-Z 至 -6.8) 与超高鞭状天线 (Y 至 4.6)
  for (let zi = -6.8; zi <= -2.0; zi += 0.3) pts.push(-0.08, 1.85, zi, 0.08, 1.85, zi);
  for (let yi = 1.6; yi <= 4.6; yi += 0.3) pts.push(-1.35, yi, 2.2, -1.33, yi, 2.2);

  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), {});
  mesh.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
  hullNode.add(mesh);

  const solved = solveGroundVehicleLightsFromHull(THREE, hullNode, null);
  assert.equal(solved.presetSource, 'ground-hull-solver');
  const hl = solved.lights.filter(l => l.kind === 3);
  assert.ok(hl.every(l => l.pos[2] > -4.2 && l.pos[2] < -3.0), `前大灯应落于真实车首(~-3.6)，不得被炮管(-6.8)拉偏，实得 ${hl.map(l => l.pos[2])}`);
  assert.ok(hl.every(l => l.pos[1] >= 0.55 && l.pos[1] <= 1.85), '大灯高度不得被高天线拉偏');
});

test('03. on / blackout 两态切换（含历史模式兼容）、Billboard 属性、灯火管制与刹车信号正确', () => {
  assert.deepEqual([...VEHICLE_LIGHT_MODES], ['on', 'blackout']);
  assert.equal(getGlobalVehicleLightMode(), 'on');
  setGlobalVehicleLightMode('auto');
  assert.equal(getGlobalVehicleLightMode(), 'on');
  setGlobalVehicleLightMode('day');
  assert.equal(getGlobalVehicleLightMode(), 'on');
  assert.equal(resolveEffectiveVehicleLightMode('night'), 'on');
  assert.equal(resolveEffectiveVehicleLightMode('day'), 'on');

  const THREE = createLightMockThree();
  const planeRig = createVehicleLightsRig(THREE, { slug: 'US_F22', role: 'fixed_wing' });
  const groundRig = createVehicleLightsRig(THREE, { slug: 'US_M1A2', role: 'ground' });
  assert.ok(planeRig && groundRig);
  assert.equal(planeRig.mesh.material.uniforms.uBloomCap.value, 1.16);
  assert.equal(planeRig.mesh.material.uniforms.uCoreBloomCap.value, 1.68);
  assert.equal(planeRig.mesh.material.uniforms.uLandingLight.value, 1.0);
  assert.equal(planeRig.mesh.material.blending, THREE.AdditiveBlending);
  assert.ok(planeRig.mesh.geometry.attributes.aCorner && planeRig.mesh.geometry.attributes.aSize);
  assert.equal(planeRig.mesh.geometry.attributes.position.array.length, planeRig.lightCount * 4 * 3);

  planeRig.update(1.0, { active: true, envMode: 'day', landingLight: false });
  assert.equal(planeRig.mesh.material.uniforms.uBlackout.value, 0.0);
  assert.equal(planeRig.mesh.material.uniforms.uLandingLight.value, 0.0);
  assert.equal(planeRig.mesh.visible, true);

  planeRig.update(1.5, { active: true, envMode: 'day', landingLight: true });
  assert.equal(planeRig.mesh.material.uniforms.uLandingLight.value, 1.0);

  setGlobalVehicleLightMode('blackout');
  assert.equal(resolveEffectiveVehicleLightMode('day'), 'blackout');
  planeRig.update(2.0, { active: true, envMode: 'night' });
  groundRig.update(2.0, { active: true, envMode: 'day', moving: true, braking: true });
  assert.equal(planeRig.mesh.visible, false, '灯火管制下航空器必须全暗隐身');
  assert.equal(planeRig.mesh.material.uniforms.uBlackout.value, 1.0);
  assert.equal(groundRig.mesh.visible, true, '灯火管制下地面载具保持挂载以渲染遮光防空缝微光');
  assert.equal(groundRig.mesh.material.uniforms.uBlackout.value, 1.0);
  assert.equal(groundRig.mesh.material.uniforms.uBraking.value, 1.0);
  assert.equal(groundRig.mesh.material.uniforms.uMoving.value, 1.0);

  setGlobalVehicleLightMode('on');
});

test('04. 1 DrawCall Billboard 合批、SCAV-121 别名兼容与模板共享几何零误释放', () => {
  const THREE = createLightMockThree();
  const ch53kMeta = JSON.parse(fs.readFileSync(path.join(META_DIR, 'US_CH53K.json'), 'utf8'));
  const prof = resolveRotorcraftVisualProfile(ch53kMeta);
  assert.equal(prof.navStrobes.length, 6);
  const compatNav = createRotorcraftNavStrobeRig(THREE, ch53kMeta);
  assert.equal(compatNav.mesh.geometry.attributes.position.array.length, 6 * 4 * 3);

  const tmplGeo = new THREE.BufferGeometry();
  const tmplMat = new THREE.MeshBasicMaterial();
  const scene = new THREE.Group();
  const hull = new THREE.Mesh(tmplGeo, tmplMat);
  hull.name = 'hull';
  scene.add(hull);

  const mount = mountTransportRotorRig(
    { scene },
    { slug: 'US_C17_GLOBEMASTER', role: 'fixed_wing', bounds: { min: [-26, 0.6, -26], max: [26, 17.6, 27] } },
    { THREE, isScvveh: true, enableExteriorFx: true },
  );
  assert.ok(mount.rig.navStrobeFx?.mesh, '固定翼经 mountTransportRotorRig/buildVehicleRigHierarchy 亦须挂载 1 DC 航灯');
  assert.equal(mount.rig.navStrobeFx.mesh.userData.ownsGeoMat, true);

  // 验证固定翼运输机即使 spinEnabled: false 亦能通过 lightsActive: true 推进频闪时钟并响应着陆灯工况
  mount.step(0.25, { spinEnabled: false, lightsActive: true, landingLight: true });
  assert.ok(Math.abs(mount.rig.navStrobeFx.mesh.material.uniforms.uTime.value - 0.25) < 1e-6);
  assert.equal(mount.rig.navStrobeFx.mesh.material.uniforms.uActive.value, 1.0);
  assert.equal(mount.rig.navStrobeFx.mesh.material.uniforms.uLandingLight.value, 1.0);
  mount.step(0.35, { spinEnabled: false, lightsActive: true, landingLight: false });
  assert.ok(Math.abs(mount.rig.navStrobeFx.mesh.material.uniforms.uTime.value - 0.60) < 1e-6);
  assert.equal(mount.rig.navStrobeFx.mesh.material.uniforms.uLandingLight.value, 0.0);

  mount.dispose();
  assert.equal(mount.rig.navStrobeFx.mesh.geometry.disposed, true);
  assert.equal(mount.rig.navStrobeFx.mesh.material.disposed, true);
  assert.equal(tmplGeo.disposed, false, '释放灯光不得误释放外部共享模型几何');
  assert.equal(tmplMat.disposed, false);
});

test('05. 工况灯语：吊运/伞降载荷及阵亡单位自动熄灯、落地复明，巡航固定翼自动关着陆灯', () => {
  const THREE = createLightMockThree();
  const groundRig = { navStrobeFx: createVehicleLightsRig(THREE, { slug: 'US_M1A2', role: 'ground' }) };
  const jetRig = { navStrobeFx: createVehicleLightsRig(THREE, { slug: 'US_A10', role: 'fixed_wing' }) };

  const slungUnit = {
    role: 'ground',
    alive: true,
    deployInbound: { kind: 'airdrop', locked: true },
    node: { position: new THREE.Vector3(0, 35, 0), rotation: new THREE.Euler() },
    rig: groundRig,
  };
  const cruiseJet = {
    role: 'fixed_wing',
    alive: true,
    node: { position: new THREE.Vector3(0, 220, 0), rotation: new THREE.Euler() },
    rig: jetRig,
    orbitPhase: 0,
  };

  stepVehicleAnimations([slungUnit, cruiseJet], { dt: 0.016, nowSec: 1.5 });
  assert.equal(groundRig.navStrobeFx.mesh.visible, false, '吊运/伞降期间地面载荷必须熄灯');
  assert.equal(groundRig.navStrobeFx.mesh.material.uniforms.uActive.value, 0.0);
  assert.equal(jetRig.navStrobeFx.mesh.visible, true, '巡航固定翼保持航灯/频闪点亮');
  assert.equal(jetRig.navStrobeFx.mesh.material.uniforms.uLandingLight.value, 0.0, '巡航固定翼必须关闭机鼻着陆灯');

  // 触地解绑后恢复车灯，阵亡后再次熄灭
  slungUnit.deployInbound = null;
  slungUnit.node.position.set(0, 0, 0);
  stepVehicleAnimations([slungUnit], { dt: 0.016, nowSec: 2.0 });
  assert.equal(groundRig.navStrobeFx.mesh.visible, true, '落地解绑后恢复地面载具指示灯');
  assert.equal(groundRig.navStrobeFx.mesh.material.uniforms.uActive.value, 1.0);

  slungUnit.alive = false;
  stepVehicleAnimations([slungUnit], { dt: 0.016, nowSec: 2.5 });
  assert.equal(groundRig.navStrobeFx.mesh.visible, false, '阵亡单位必须熄灭指示灯');
  assert.equal(groundRig.navStrobeFx.mesh.material.uniforms.uActive.value, 0.0);
});

if (process.exitCode && process.exitCode !== 0) {
  console.error(`\n载具指示灯系统单测失败 (通过 ${passed})`);
} else {
  console.log(`\n载具指示灯系统单测全部通过：${passed}/5`);
}
