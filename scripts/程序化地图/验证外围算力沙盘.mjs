#!/usr/bin/env node
/**
 * 9km 作战区外围「方案 A · 黑曜石珠粒算力沙盘」纯规则与状态机单元测试。
 * 零 DOM / 真实 Three.js / WebGL 依赖，使用最小 mock THREE 对象直测运行源码模块。
 */
import assert from 'node:assert/strict';

import {
  DEFAULT_OUTSKIRTS_CONFIG,
  OUTSKIRTS_PALETTE_PRESETS,
  createObsidianOutskirtsSandtableGroup,
  isOutskirtsVisibleForFrustum,
} from '../../src/程序化地图/外围算力沙盘.mjs';

function createMockThree() {
  class Vector2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    set(x, y) { this.x = x; this.y = y; return this; }
  }
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
    normalize() {
      const len = Math.hypot(this.x, this.y, this.z) || 1;
      this.x /= len; this.y /= len; this.z /= len;
      return this;
    }
  }
  class Vector4 {
    constructor(x = 0, y = 0, z = 0, w = 0) { this.x = x; this.y = y; this.z = z; this.w = w; }
    set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }
  }
  class BufferAttribute {
    constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; }
  }
  class InstancedBufferAttribute extends BufferAttribute {}
  class BufferGeometry {
    constructor() { this.attributes = {}; this.index = null; this.disposed = false; }
    setAttribute(name, attr) { this.attributes[name] = attr; return this; }
    setIndex(idx) { this.index = idx; return this; }
    dispose() { this.disposed = true; }
  }
  class InstancedBufferGeometry extends BufferGeometry {
    constructor() { super(); this.instanceCount = 0; }
  }
  class DataTexture {
    constructor(data, width, height, format) {
      this.data = data; this.width = width; this.height = height; this.format = format;
      this.disposed = false;
    }
    dispose() { this.disposed = true; }
  }
  class ShaderMaterial {
    constructor(opts = {}) {
      this.uniforms = opts.uniforms || {};
      this.vertexShader = opts.vertexShader || '';
      this.fragmentShader = opts.fragmentShader || '';
      this.depthWrite = opts.depthWrite ?? true;
      this.disposed = false;
    }
    dispose() { this.disposed = true; }
  }
  class Mesh {
    constructor(geometry, material) {
      this.geometry = geometry;
      this.material = material;
      this.name = '';
      this.visible = true;
      this.castShadow = true;
      this.receiveShadow = true;
      this.frustumCulled = true;
      this.renderOrder = 0;
    }
  }
  class Group {
    constructor() {
      this.name = '';
      this.children = [];
      this.visible = true;
      this.userData = {};
    }
    add(...objs) { this.children.push(...objs); }
  }

  return {
    Vector2,
    Vector3,
    Vector4,
    BufferAttribute,
    InstancedBufferAttribute,
    BufferGeometry,
    InstancedBufferGeometry,
    DataTexture,
    ShaderMaterial,
    Mesh,
    Group,
    DoubleSide: 2,
    RGBAFormat: 1023,
    NoColorSpace: '',
  };
}

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

check('预设配色包含冷钴电算/烟炭双金/冷蓝金锋且满足 HDR Bloom 阈值与蓝色主导特性', () => {
  assert.deepEqual(Object.keys(OUTSKIRTS_PALETTE_PRESETS).sort(), ['cobalt', 'gold', 'hybrid']);
  for (const preset of Object.values(OUTSKIRTS_PALETTE_PRESETS)) {
    for (const key of ['albedo', 'skyRim', 'sssDeep', 'sssShallow', 'emissive', 'giColor']) {
      assert.equal(preset[key].length, 3, `${preset.key}.${key} length`);
      assert.ok(preset[key].every(Number.isFinite), `${preset.key}.${key} finite`);
    }
    assert.ok(Math.max(...preset.emissive) > 1.35, `${preset.key} emissive exceeds 1.35 threshold`);
  }
  assert.ok(OUTSKIRTS_PALETTE_PRESETS.cobalt.sssDeep[2] > OUTSKIRTS_PALETTE_PRESETS.cobalt.sssDeep[0] * 10);
});

check('默认配置锁定方案 A 与冷钴电算基线参数', () => {
  assert.equal(DEFAULT_OUTSKIRTS_CONFIG.palette, 'cobalt');
  assert.equal(DEFAULT_OUTSKIRTS_CONFIG.activeRatio, 0.11);
  assert.equal(DEFAULT_OUTSKIRTS_CONFIG.waveSpeed, 0.80);
  assert.equal(DEFAULT_OUTSKIRTS_CONFIG.beadScale, 1.0);
  assert.equal(DEFAULT_OUTSKIRTS_CONFIG.floatingBeads, true);
  assert.equal(DEFAULT_OUTSKIRTS_CONFIG.autoSleepInsideMap, true);
});

check('正交视锥与 9km 边界休眠判定精确工作（全图内休眠 / 边沿与宏观唤醒 / NaN 容错）', () => {
  const bounds = { minX: -4425, maxX: 4575, minZ: -4150, maxZ: 4850, minH: -40, maxH: 120 };
  assert.equal(
    isOutskirtsVisibleForFrustum({ center: { x: 0, z: 85 }, halfW: 120, halfH: 67.5, bounds }),
    false,
    '地图中央常规视野应休眠'
  );
  assert.equal(
    isOutskirtsVisibleForFrustum({ center: { x: -4160, z: -420 }, halfW: 1325, halfH: 745, bounds }),
    true,
    '西缘大视野应唤醒外围'
  );
  assert.equal(
    isOutskirtsVisibleForFrustum({ center: { x: 4500, z: 4800 }, halfW: 150, halfH: 85, bounds }),
    true,
    '东北角边框特写应唤醒外围'
  );
  assert.equal(
    isOutskirtsVisibleForFrustum({ center: { x: 0, z: 85 }, halfW: 4800, halfH: 2700, bounds }),
    true,
    '9km 全景视图应唤醒外围'
  );
  assert.equal(
    isOutskirtsVisibleForFrustum({ center: { x: Number.NaN, z: 0 }, halfW: 100, halfH: 100, bounds }),
    true,
    '非法坐标应安全放行'
  );
  const clampedTiltResult = isOutskirtsVisibleForFrustum({
    center: { x: 0, z: 85 },
    halfW: 100,
    halfH: 100,
    bounds,
    tiltRad: 0,
  });
  assert.equal(typeof clampedTiltResult, 'boolean');
});

check('沙盘组结构满足 <=3 DC、禁投阴影且悬浮珠粒禁写深度防 540p 黑边', () => {
  const mockTHREE = createMockThree();
  const group = createObsidianOutskirtsSandtableGroup({
    THREE: mockTHREE,
    bounds: { minX: -4425, maxX: 4575, minZ: -4150, maxZ: 4850, minH: -40, maxH: 120 },
  });
  assert.equal(group.name, 'MapOutskirtsTacticalSandtable');
  assert.equal(group.children.length, 3);
  const byName = Object.fromEntries(group.children.map((c) => [c.name, c]));
  const bezel = byName.OutskirtsCutawayBezel;
  const sea = byName.OutskirtsHolographicTerrain;
  const floating = byName.OutskirtsFloatingBeads;
  assert.ok(bezel && sea && floating, '必须包含三个指定命名子网格');
  assert.equal(floating.material.depthWrite, false, '悬浮 3D 珠粒必须禁用深度写入防描边黑圈');
  assert.ok(!floating.material.fragmentShader.includes('gl_FragDepth'), '禁止写入 gl_FragDepth');
  for (const child of group.children) {
    assert.equal(child.castShadow, false);
    assert.equal(child.frustumCulled, false);
  }
  assert.equal(floating.geometry.instanceCount, 96 * 96);
});

check('山脊环网无退化、翻面或越界，近场加密且保持 16 位索引', () => {
  const group = createObsidianOutskirtsSandtableGroup({ THREE: createMockThree() });
  const { attributes, index: attr } = group.children.find(c => c.name === 'OutskirtsHolographicTerrain').geometry;
  const index = attr.array;
  assert.ok(index instanceof Uint16Array);
  const p = attributes.position.array;
  const n = p.length / 3;
  assert.ok(n < 65535 && index.length / 3 < 125000);
  assert.ok(p.every(Number.isFinite));
  const rings = new Set();
  for (let i = 0; i < p.length; i += 3) {
    const d = Math.max(Math.abs(p[i] - 75), Math.abs(p[i + 2] - 350)) - 4500;
    assert.ok(d >= 10 && d <= 5500);
    rings.add(d);
  }
  const distances = [...rings].sort((a, b) => a - b);
  assert.equal(distances[0], 10);
  assert.equal(distances.at(-1), 5500);
  for (let i = 1; distances[i - 1] < 500; i += 1) {
    assert.ok(distances[i] - distances[i - 1] <= 32);
  }
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
    const area = (p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[c] - p[a]) * (p[b + 2] - p[a + 2]);
    assert.ok(area < 0, `山脊三角形 ${i / 3} 退化、翻面或索引越界`);
  }
  group.userData.outskirtsController.dispose();
});

check('控制器支持中央自动休眠 0 DC、边界 3 DC、A/C 降级与参数上下限限幅', () => {
  const mockTHREE = createMockThree();
  const group = createObsidianOutskirtsSandtableGroup({
    THREE: mockTHREE,
    bounds: { minX: -4425, maxX: 4575, minZ: -4150, maxZ: 4850, minH: -40, maxH: 120 },
  });
  const ctrl = group.userData.outskirtsController;

  // 中央视图自动休眠
  const dcCenter = ctrl.updateFrame({
    center: { x: 0, y: 0, z: 85 },
    span: 135,
    internalHeight: 540,
    nowSec: 1.0,
  });
  assert.equal(dcCenter, 0);
  assert.equal(ctrl.getState().autoSleeping, true);
  assert.equal(group.visible, false);

  // 西缘实战视图唤醒至 3 DC
  const dcWest = ctrl.updateFrame({
    center: { x: -4160, y: 0, z: -420 },
    span: 2650,
    internalHeight: 540,
    nowSec: 2.0,
  });
  assert.equal(dcWest, 3);
  assert.equal(ctrl.getState().autoSleeping, false);
  assert.equal(ctrl.getState().scheme, 'A');

  // 参数限幅与 C 方案切换（关闭悬浮 3D 珠粒）
  const next = ctrl.setConfig({
    palette: 'hybrid',
    activeRatio: 0.99,
    waveSpeed: 0.01,
    beadScale: 9.0,
    floatingBeads: false,
  });
  assert.equal(next.palette, 'hybrid');
  assert.equal(next.activeRatio, 0.34);
  assert.equal(next.waveSpeed, 0.1);
  assert.equal(next.beadScale, 1.6);
  assert.equal(next.scheme, 'C');
  assert.equal(next.activeDrawCalls, 2);

  // 非法配色与关闭自动休眠
  ctrl.setConfig({ palette: 'invalid_palette', autoSleepInsideMap: false });
  assert.equal(ctrl.getState().palette, 'hybrid');
  const dcForced = ctrl.updateFrame({
    center: { x: 0, y: 0, z: 85 },
    span: 135,
    internalHeight: 540,
    nowSec: 3.0,
  });
  assert.equal(dcForced, 2);
});

check('越界飞机尾波（空运编队 / 固定翼英雄单位）与演示脉冲单向衰减及 dispose 释放', () => {
  const mockTHREE = createMockThree();
  const group = createObsidianOutskirtsSandtableGroup({
    THREE: mockTHREE,
    bounds: { minX: -4425, maxX: 4575, minZ: -4150, maxZ: 4850, minH: -40, maxH: 120 },
  });
  const ctrl = group.userData.outskirtsController;
  const u = group.userData.proceduralSkirtUniforms;

  // 触发演示波纹
  assert.equal(ctrl.triggerWakeDemo(), true);
  ctrl.updateFrame({
    center: { x: -4160, y: 0, z: -420 },
    span: 2650,
    nowSec: 10.0,
    transportAirdrop: {
      _activeFlights: [{ pos: { x: -4900, z: -300 }, yaw: Math.PI * 0.5, disposed: false }],
    },
    heroUnits: [
      { role: 'ground', alive: true, position: { x: -5000, z: 0 } },
      { role: 'fixed_wing', alive: true, position: { x: -4600, z: 200 }, yaw: 0 },
    ],
  });
  assert.ok(ctrl.getState().wakeDemoActive);
  assert.notEqual(u.uWake0.value.z, 0, '槽 0 应分配给演示波纹');
  assert.equal(u.uWake1.value.x, -4900, '槽 1 应分配给越界运输机');

  // 跳帧后按绝对时间完成衰减，空出的槽位应立即交给真实单位。
  const frame = { center: { x: -4160, z: -420 }, span: 2650 };
  ctrl.updateFrame({ ...frame, nowSec: 16 });
  assert.ok(u.uWake0Weight.value > 0 && u.uWake0Weight.value < 1);
  ctrl.updateFrame({ ...frame, nowSec: 16.5, heroUnits: [
    { role: 'fixed_wing', alive: true, position: { x: -4600, z: 200 }, yaw: 0 },
  ] });
  assert.equal(ctrl.getState().wakeDemoActive, false);
  assert.equal(u.uWake0.value.x, -4600);
  assert.equal(u.uWake0Weight.value, 1);

  // dispose 释放全部几何、材质与后备纹理
  ctrl.dispose();
  for (const child of group.children) {
    assert.equal(child.geometry.disposed, true);
    assert.equal(child.material.disposed, true);
  }
});

check('7400m 中央视图随镜头旋转和 Hor+ 宽度正确休眠与唤醒', () => {
  const view = { center: { x: 75, z: 350 }, halfW: 3700, halfH: 2081.25 };
  assert.equal(isOutskirtsVisibleForFrustum({ ...view, yawRad: 0 }), false);
  assert.equal(isOutskirtsVisibleForFrustum({ ...view, yawRad: Math.PI / 4 }), true);
  assert.equal(isOutskirtsVisibleForFrustum({ ...view, yawRad: Math.PI / 2 }), false);
  assert.equal(isOutskirtsVisibleForFrustum({ ...view, halfW: 4933, yawRad: 0 }), true);
  assert.equal(isOutskirtsVisibleForFrustum(view), true, '方位未知时保守放行');
});

check('近景不再被 4.5m 下限放大，变焦跨档前淡出非共用格点，调速保持相位', () => {
  const group = createObsidianOutskirtsSandtableGroup({ THREE: createMockThree() });
  const { outskirtsController: ctrl, proceduralSkirtUniforms: u } = group.userData;
  function frame(span) {
    const camera = {
      left: -span / 2, right: span / 2, top: span * 9 / 32, bottom: -span * 9 / 32,
      position: { x: -4400, y: 1000, z: 900 },
    };
    ctrl.updateFrame({ center: { x: -4400, z: 0 }, camera, span, nowSec: 80 });
  }
  frame(300);
  assert.ok(Math.abs(u.uCellSize.value - 2.875) < 1e-6);
  const phase = u.uWindTime.value * u.uWaveSpeed.value + u.uPhaseOffset.value;
  assert.equal(ctrl.setConfig({ waveSpeed: 1.5, palette: 'constructor' }).palette, 'cobalt');
  assert.equal(u.uWindTime.value * u.uWaveSpeed.value + u.uPhaseOffset.value, phase);
  // 覆盖余量会随浮起高度调整，在区间内定位真实跨档点。
  let lo = 1200;
  let hi = 1600;
  for (let i = 0; i < 18; i += 1) {
    const mid = (lo + hi) / 2;
    frame(mid);
    if (u.uStepM.value === 16) lo = mid;
    else hi = mid;
  }
  frame(lo);
  assert.equal(u.uStepM.value, 16);
  assert.ok(u.uLodFade.value > 0.999);
  frame(hi);
  assert.equal(u.uStepM.value, 32);
  assert.equal(u.uLodFade.value, 0);
});

check('演示等待边缘出现，从当前四边向内移动，移回图内也能按时结束', () => {
  const group = createObsidianOutskirtsSandtableGroup({ THREE: createMockThree() });
  const { outskirtsController: ctrl, proceduralSkirtUniforms: u } = group.userData;
  const center = { x: 75, z: 350 };
  for (const [x, z, dx, dz] of [[-4300, 350, 1, 0], [4450, 350, -1, 0], [75, -4050, 0, 1], [75, 4750, 0, -1]]) {
    ctrl.triggerWakeDemo();
    ctrl.updateFrame({ center, span: 140, nowSec: 1 });
    assert.equal(ctrl.getState().wakeDemoPending, true);
    assert.equal(ctrl.getState().wakeDemoActive, false);
    ctrl.updateFrame({ center: { x, z }, span: 1600, nowSec: 20 });
    assert.equal(ctrl.getState().wakeDemoActive, true);
    assert.ok(u.uWake0.value.z * dx + u.uWake0.value.w * dz > 0.99);
    ctrl.updateFrame({ center, span: 140, nowSec: 27 });
    assert.equal(ctrl.getState().wakeDemoActive, false);
  }
});

console.log(`ALL PASSED (${passed}/${passed})`);
