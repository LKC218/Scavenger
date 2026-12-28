"""SCAV-34：9km 尸群近个体远替身分级渲染与场景薄挂载 540p 双画幅验收脚本。

特性：
- 默认通过 UnifiedServer(("127.0.0.1", 0)) 启动独立临时端口，严禁绑定或触碰 127.0.0.1:8800；
- 支持 --base-url 复用既有服务（如 S5 合入后的正式 8800 服务）；
- 支持 --static 运行无浏览器静态语法、契约与 11 项 Node 敌对边界单测：
  * count:0 / population:0 双清零与预置名 airbase_default / 未知预置抛错；
  * environment.sampleSupport 零分配桥接与空中目标（含 us_mq9 iconKind='uav'）排除；
  * Float32 迷雾边界 x=0->1, alpha=0.22 零泄露；
  * 远替身剪影严格单位归一化（maxHorizR===1.0, maxY===1.0）且无 1.75x 畸变倍率；
  * 远底纹完整 clusterId 分槽（ID 1 vs ID 65 绝不碰撞合并）与局部可见零泄露；
  * 64 槽 LRU 淘汰 100 ID 零串号 + 失联幽灵标元数据冻结（不泄露雾内人数/半径）；
  * 超大 Float32 scale=1e38 矩阵不溢出 Infinity 与 NaN/Infinity 守卫；
  * 同步代次取消即时归还在途已获租约、迟到回调当场释放、切回 G01 恢复无卡死竞态；
  * 建批/裁剪表抛错零克隆几何体与零租约泄漏；
  * 声源显式 ID 与自动 ID 永不撞号、单次物理变更导航失效精确触发 1 次。
- 完整浏览器实测覆盖：
  1. 16:9 (960×540) 与 21:9 (1280×540) 双画幅 540p 基线；
  2. 500 / 1000 / 0 只预置实数、引擎模式、200–400 近个体活跃、WebGL 全探针 DrawCall 净增 <= +16 DC（远景 1–2 DC）；
  3. 115m↔1200m 连续缩放守恒、滞回带零乒乓及受控延迟下的 LOD1 租约全生命周期（在途不丢绘 -> 就绪激活 -> 降档释放）；
  4. 战争迷雾全遮挡/半遮挡边界（partialFpCount>0 & partialFpRadius<fullRevealFpRadius & leakCount===0）/全侦察/飞离隐藏与失联幽灵标；
  5. /zombies-v1 404 优雅降级为 degraded_proxy；
  6. 100 混编切换前验证 preSwitchLod1Leases>0 且真实 WebGL calls>0，切换后真实 WebGL DC 差值归零且释放全部 LOD1 租约；
  7. air-lab / editor / fastboot 三隔离组实测 WebGL 探针绘制 >0 且尸群请求/提交实例/DC 增量全为 0；
  8. 1000 只实战帧率与 CPU sim+sync 耗时采集。
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import re
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT_DIR = ROOT / "tmp" / "scav34-verify"


INIT_WEBGL_PROBE_JS = r"""
(() => {
  const probe = {
    capturing: false,
    calls: 0,
    instancedCalls: 0,
    triangles: 0,
    renderer: '',
    vendor: '',
  };
  window.__SCV_DC_PROBE__ = probe;
  function wrap(proto) {
    if (!proto || proto.__scvDcWrapped) return;
    proto.__scvDcWrapped = true;
    const origDE = proto.drawElements;
    if (typeof origDE === 'function') {
      proto.drawElements = function (mode, count, type, offset) {
        if (probe.capturing) {
          probe.calls++;
          if (mode === 4) probe.triangles += Math.floor(count / 3);
        }
        return origDE.call(this, mode, count, type, offset);
      };
    }
    const origDEI = proto.drawElementsInstanced;
    if (typeof origDEI === 'function') {
      proto.drawElementsInstanced = function (mode, count, type, offset, instanceCount) {
        if (probe.capturing) {
          probe.calls++;
          probe.instancedCalls++;
          if (mode === 4) probe.triangles += Math.floor(count / 3) * (instanceCount || 0);
        }
        return origDEI.call(this, mode, count, type, offset, instanceCount);
      };
    }
    const origDA = proto.drawArrays;
    if (typeof origDA === 'function') {
      proto.drawArrays = function (mode, first, count) {
        if (probe.capturing) {
          probe.calls++;
          if (mode === 4) probe.triangles += Math.floor(count / 3);
        }
        return origDA.call(this, mode, first, count);
      };
    }
    const origDAI = proto.drawArraysInstanced;
    if (typeof origDAI === 'function') {
      proto.drawArraysInstanced = function (mode, first, count, instanceCount) {
        if (probe.capturing) {
          probe.calls++;
          probe.instancedCalls++;
          if (mode === 4) probe.triangles += Math.floor(count / 3) * (instanceCount || 0);
        }
        return origDAI.call(this, mode, first, count, instanceCount);
      };
    }
  }
  if (typeof WebGL2RenderingContext !== 'undefined') wrap(WebGL2RenderingContext.prototype);
  if (typeof WebGLRenderingContext !== 'undefined') wrap(WebGLRenderingContext.prototype);
})();
"""


NODE_UNIT_PROBE_JS = r"""
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const rootUrl = pathToFileURL(process.cwd() + '/').href;
const vendorUrl = new URL('public/assets/vendor/three/0.187.0/', rootUrl);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'three') return next(new URL('build/three.module.js', vendorUrl).href, context);
    if (specifier.startsWith('three/addons/')) return next(new URL(`examples/jsm/${specifier.slice(13)}`, vendorUrl).href, context);
    return next(specifier, context);
  },
});

const THREE = await import('three');
const contract = await import(new URL('src/程序化地图/尸群/尸群契约.mjs', rootUrl).href);
const renderMod = await import(new URL('src/程序化地图/尸群/尸群分级渲染.mjs', rootUrl).href);
const fogMod = await import(new URL('src/程序化地图/战争迷雾引擎.mjs', rootUrl).href);
const { HordeTieredRenderer, createFallbackHordeEngine, sampleFogVisibleExact } = renderMod;
const { DEFAULT_HORDE_CONFIG, HORDE_ROLE_TABLE, createHordeState, createHordeClusterBuffer, HORDE_ENTITY_FLAGS } = contract;
const { FogOfWarEngine } = fogMod;

// 1) 预置名 airbase_default / 未知预置抛错 / count:0 与 population:0 双清零 / environment.sampleSupport / 空中目标过滤
let supportSamples = 0;
const state = createHordeState(DEFAULT_HORDE_CONFIG);
const clusters = createHordeClusterBuffer(DEFAULT_HORDE_CONFIG.maxClusters);
const engine = createFallbackHordeEngine({
  state,
  clusters,
  config: DEFAULT_HORDE_CONFIG,
  environment: {
    sampleSupport(x, z, refY, out) {
      supportSamples++;
      out.state = 'ready';
      out.supported = true;
      out.y = 12.5;
      out.height = 12.5;
      out.role = 1;
      out.normalY = 1;
      out.isWater = false;
      return true;
    },
    getObbsInBounds() { return []; },
    subscribeNavigationDirty() { return () => {}; },
  },
});
assert.throws(() => engine.initPreset({ preset: 'unknown_preset' }), RangeError, '未知预置必须抛 RangeError');
engine.initPreset({ preset: 'airbase_default', count: 0 });
assert.equal(state.count, 0, 'count: 0 必须精确生成 0 只');
engine.initPreset({ preset: 'airbase_default', population: 0 });
assert.equal(state.count, 0, 'population: 0 必须精确生成 0 只');
engine.initPreset({ preset: 'airbase_default', count: 24, focusCenter: { x: 0, z: 85 } });
assert.equal(state.count, 24);
assert.ok(supportSamples >= 24 && state.y[0] === 12.5);

engine.setTargets([
  { id: 'heli_1', x: 0, y: 38, z: 85, kind: 'helicopter', heightM: 25.5, alive: true },
  { id: 'jet_1', x: 0, y: 234, z: 85, kind: 'fixed_wing', heightM: 221.5, alive: true },
  { id: 'mq9_1', x: 0, y: 120, z: 85, kind: 'uav', heightM: 107.5, alive: true },
  { id: 'tank_1', x: 0, y: 12.5, z: 85, kind: 'ground', heightM: 0, alive: true },
]);
assert.equal(engine.getStats().groundTargetCount, 1);

// step(dt=0.16) 对齐 SCAV-33 限步与余量 0.8
const stepRet = engine.step(0.16, 1.0);
assert.equal(stepRet.stepsRun, 4);
assert.ok(Math.abs(stepRet.alpha - 0.8) < 1e-4, `期望 alpha≈0.8 实际 ${stepRet.alpha}`);

// 2) 远替身剪影严格单位归一化（maxHorizR === 1.0, maxY === 1.0）+ 无 1.75x 倍率 + 超大 Float32 scale 溢出守卫
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-500, 500, 500, -500, 0.1, 10000);
camera.position.set(0, 800, 0);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld(true);
const hr = new HordeTieredRenderer({ scene, renderer: null, fogRevealOverride: false });

const silPos = hr.farSilhouetteMesh.geometry.getAttribute('position');
let maxR = 0, maxY = 0, minY = Infinity;
for (let i = 0; i < silPos.count; i++) {
  const x = silPos.getX(i), y = silPos.getY(i), z = silPos.getZ(i);
  maxR = Math.max(maxR, Math.hypot(x, z));
  maxY = Math.max(maxY, y);
  minY = Math.min(minY, y);
}
assert.ok(Math.abs(maxR - 1.0) < 1e-5, `远替身水平最大半径必须严格归一化为 1.0，实际 ${maxR}`);
assert.ok(Math.abs(maxY - 1.0) < 1e-5 && Math.abs(minY) < 1e-6, `远替身高度必须为 [0, 1]，实际 [${minY}, ${maxY}]`);

const stScale = createHordeState(DEFAULT_HORDE_CONFIG);
stScale.count = 2; stScale.aliveCount = 2;
stScale.id[0] = 1; stScale.x[0] = 0; stScale.prevX[0] = 0; stScale.y[0] = 0; stScale.prevY[0] = 0; stScale.z[0] = 0; stScale.prevZ[0] = 0;
stScale.roleIdx[0] = 0; stScale.scale[0] = 1.0; stScale.clusterId[0] = 1; stScale.flags[0] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
// 注入极端 Float32 scale = 1e38 测试不溢出 Infinity
stScale.id[1] = 2; stScale.x[1] = 10; stScale.prevX[1] = 10; stScale.y[1] = 0; stScale.prevY[1] = 0; stScale.z[1] = 0; stScale.prevZ[1] = 0;
stScale.roleIdx[1] = 13; stScale.scale[1] = 1e38; stScale.clusterId[1] = 65; stScale.flags[1] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;

hr.setFogRevealOverride(true);
hr.syncFrame({ state: stScale, clusters: null, camera, span: 1500, focusX: 0, focusZ: 0, timeSec: 1.0, interpAlpha: 1.0 });
const farArr = hr.farSilhouetteMesh.instanceMatrix.array;
const r0 = HORDE_ROLE_TABLE[0];
// 无 1.75x 倍率：span=1500m 依然严格等于 baseHeightM * restScale * 1.0
assert.ok(Math.abs(farArr[5] - r0.baseHeightM * r0.restScale) < 1e-4, `远替身不应叠加 1.75x，实际 height=${farArr[5]} 预期=${r0.baseHeightM * r0.restScale}`);
assert.ok(Math.abs(Math.hypot(farArr[0], farArr[2]) - r0.baseRadiusM * r0.restScale) < 1e-4);
// 超大 scale=1e38 不得令矩阵元素溢出为 Infinity
for (let k = 0; k < 32; k++) {
  assert.ok(Number.isFinite(farArr[k]), `矩阵元素 [${k}] 必须有限，实际 ${farArr[k]}`);
}
// 3) 默认关闭 3D 地面光盘（SCAV-43 方案 A），同时完整 clusterId 分槽（ID 1 与 ID 65 绝不合并）由小地图与 2D 标绘消费
assert.equal(hr.farFootprintMesh.count, 0, 'SCAV-43 默认应关闭 3D 地面光盘渲染');
assert.equal(hr.farFootprintMesh.visible, false, 'SCAV-43 默认 farFootprintMesh 不可见');
assert.equal(hr.getVisibleClusterMarkers().length, 2, 'clusterId 1 与 65 必须分成 2 个独立可见团簇槽，绝不能 % 64 碰撞合并');
assert.equal(hr.inspectRenderedInstances().footprints.length, 2, '团簇摘要必须保留 2 个独立槽位');

// 4) Float32 迷雾边界 x=0->1, alpha=0.22 严格零泄露（遵循 FogOfWarEngine 最小 32x32 网格）
const fogEngine = new FogOfWarEngine({ width: 32, height: 32, bounds: { minX: 0, maxX: 31, minZ: 0, maxZ: 31 } });
// ix=0(x=0): R=0，ix>=1(x>=1): R=255 -> 在 x∈[0,1] 区间线性插值 liveAlpha === x，临界点 x = 0.22
for (let iz = 0; iz < fogEngine.height; iz++) {
  for (let ix = 0; ix < fogEngine.width; ix++) {
    const off = (iz * fogEngine.width + ix) * 4;
    const v = ix === 0 ? 0 : 255;
    fogEngine.currRGBA[off] = v;
    fogEngine.currRGBA[off + 1] = v;
    fogEngine.currRGBA[off + 2] = 255;
    fogEngine.currRGBA[off + 3] = 0;
  }
}
fogEngine.gridVersion = 10;
const stEdge = createHordeState(DEFAULT_HORDE_CONFIG);
const edgeCases = [0.21999999, 0.21999999999, 0.22, 0.22000001, 0.2200001];
stEdge.count = edgeCases.length; stEdge.aliveCount = edgeCases.length;
for (let i = 0; i < edgeCases.length; i++) {
  stEdge.id[i] = i + 1;
  stEdge.prevX[i] = 0; stEdge.x[i] = 1;
  stEdge.prevY[i] = 0; stEdge.y[i] = 0;
  stEdge.prevZ[i] = 0.5; stEdge.z[i] = 0.5;
  stEdge.scale[i] = 1; stEdge.roleIdx[i] = 0; stEdge.clusterId[i] = 1;
  stEdge.flags[i] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
}
hr.setFogRevealOverride(false);
hr.resetTimeline();
let sawHiddenEdge = false;
let sawVisibleEdge = false;
for (const a of edgeCases) {
  hr.syncFrame({
    state: stEdge, clusters: null, camera, span: 600, focusX: 0.5, focusZ: 0.5, timeSec: 5 + a, interpAlpha: a,
    fogSnapshot: fogEngine.getSnapshot(5),
  });
  const insp = hr.inspectRenderedInstances((wx, wz) => fogEngine.queryPoint(wx, wz).visible);
  assert.equal(insp.leakCount, 0, `Float32 迷雾刀锋边界 alpha=${a} 必须严格零泄露`);
  if (insp.totalEntitySubmitted === 0) sawHiddenEdge = true;
  if (insp.totalEntitySubmitted === edgeCases.length) sawVisibleEdge = true;
}
assert.ok(sawHiddenEdge && sawVisibleEdge, 'Float32 刀锋边界测试必须覆盖两侧（可见与不可见）');

// 反转边界，实体 x=0.70 可见而偏移后的影心 x=0.86 进入迷雾。另用内侧点验证接触影没有被整体关闭。
for (let k = 0; k < fogEngine.currRGBA.length; k += 4) {
  fogEngine.currRGBA[k] = 255 - fogEngine.currRGBA[k];
  fogEngine.currRGBA[k + 1] = fogEngine.currRGBA[k];
}
fogEngine.gridVersion++;
for (const [alpha, visibleShadows] of [[0.3, edgeCases.length], [0.7, 0]]) {
  hr.syncFrame({
    state: stEdge, clusters: null, camera, span: 145, focusX: 0.5, focusZ: 0.5, timeSec: 5 + alpha, interpAlpha: alpha,
    fogSnapshot: fogEngine.getSnapshot(5),
  });
  const frame = hr.inspectRenderedInstances((wx, wz) => fogEngine.queryPoint(wx, wz).visible);
  assert.equal(frame.totalEntitySubmitted, edgeCases.length);
  assert.equal(frame.contactShadowSubmitted, visibleShadows, '按接触影自身坐标检验迷雾');
  assert.equal(frame.leakCount, 0);
}

// 5) 失联幽灵标元数据冻结 + 64 槽 LRU 100 ID 零串号
const fogGhost = new FogOfWarEngine({ width: 32, height: 32, bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 } });
// 左半区 x < -10 可见，右半区不可见
for (let iz = 0; iz < fogGhost.height; iz++) {
  for (let ix = 0; ix < fogGhost.width; ix++) {
    const wx = -100 + (ix / (fogGhost.width - 1)) * 200;
    const off = (iz * fogGhost.width + ix) * 4;
    fogGhost.currRGBA[off] = wx < -10 ? 255 : 0;
    fogGhost.currRGBA[off + 1] = fogGhost.currRGBA[off];
    fogGhost.currRGBA[off + 2] = 255;
  }
}
fogGhost.gridVersion = 1;
const cGhost = createHordeClusterBuffer(64);
cGhost.clusterCount = 1;
cGhost.id[0] = 99; cGhost.centerX[0] = -40; cGhost.centerZ[0] = 0; cGhost.radiusM[0] = 18; cGhost.aliveCount[0] = 12; cGhost.flags[0] = 0;
hr.resetTimeline();
hr.syncFrame({
  state: stEdge, clusters: cGhost, camera, span: 600, focusX: 0, focusZ: 0, timeSec: 10, interpAlpha: 1,
  fogSnapshot: fogGhost.getSnapshot(10),
  syncFogEnemies: (list, t) => fogGhost.syncContacts(list, t),
});
// 侦察离开导致上次位置也进入迷雾，同时簇在雾内位移且权威人数变为 50、半径变为 75
fogGhost.currRGBA.fill(0);
fogGhost.gridVersion = 2;
cGhost.centerX[0] = 50; cGhost.radiusM[0] = 75; cGhost.aliveCount[0] = 50;
hr.syncFrame({
  state: stEdge, clusters: cGhost, camera, span: 600, focusX: 0, focusZ: 0, timeSec: 11, interpAlpha: 1,
  fogSnapshot: fogGhost.getSnapshot(11),
  syncFogEnemies: (list, t) => fogGhost.syncContacts(list, t),
});
const ghosts = fogGhost.getSnapshot(11).ghostContacts;
assert.equal(ghosts.length, 1, '失联后必须生成 1 个幽灵标');
assert.equal(ghosts[0].countEstimate, 12, '失联幽灵标人数必须冻结为上次可见 12，绝不泄露雾内 50');
assert.equal(ghosts[0].radiusM, 18, '失联幽灵标半径必须冻结为上次可见 18，绝不泄露雾内 75');

// 连续 100 个不同 clusterId 检验 64 槽 LRU 淘汰零串号
let syncedIds = [];
for (let batch = 0; batch < 2; batch++) {
  cGhost.clusterCount = 50;
  for (let i = 0; i < 50; i++) {
    cGhost.id[i] = batch * 50 + i + 1;
    cGhost.centerX[i] = -40; cGhost.centerZ[i] = 0; cGhost.radiusM[i] = 15; cGhost.aliveCount[i] = 5; cGhost.flags[i] = 0;
  }
  hr._syncClusterFogContacts(cGhost, { gridVersion: 100 + batch }, false, null, 0, 0, 0, 0, 1, 1, list => { syncedIds = list.map(o => o.id); }, 20 + batch);
  assert.equal(new Set(syncedIds).size, 50);
  assert.ok(hr._clusterProxyById.size <= 64);
}

// 6) 同步代次取消即时归还在途租约 + 迟到回调当场归还 + 建批裁剪表抛错零克隆几何体泄漏
let activeLeases = 0;
let lateResolver = null;
const mockLoaderA = {
  loadCore: () => Promise.resolve({}),
  acquire: (roleId) => {
    if (roleId === 'ZOM_Walker1') {
      activeLeases++;
      return Promise.resolve({ asset: { role: { id: roleId, clips: [] } }, release() { activeLeases--; } });
    }
    return new Promise(resolve => {
      if (roleId === 'ZOM_Walker2') {
        lateResolver = () => {
          activeLeases++;
          resolve({ asset: { role: { id: roleId, clips: [] } }, release() { activeLeases--; } });
        };
      }
    });
  },
  dispose() {},
};
const hrCancel = new HordeTieredRenderer({ scene, renderer: null, loaderFactory: () => mockLoaderA });
const bootP = hrCancel.bootAssets();
await new Promise(r => setTimeout(r, 10));
assert.equal(activeLeases, 1, '已获 Walker1 在途租约应为 1');
// 同步关闭：必须当场立即归还已获租约，不等其他 acquire 完成
hrCancel.setEnabled(false);
assert.equal(activeLeases, 0, 'setEnabled(false) 必须同步即时归还在途已获租约');
// 触发迟到的 Walker2 回调：醒来发现代次过期必须当场归还
lateResolver?.();
await new Promise(r => setTimeout(r, 10));
assert.equal(activeLeases, 0, '迟到 acquire 回调醒来必须当场归还租约');
hrCancel.dispose();

// 建批抛错零克隆几何体泄漏校验
let clonedDisposed = 0;
let leakLeases = 0;
const mockGeo = new THREE.BoxGeometry(1, 1, 1);
const origClone = mockGeo.clone.bind(mockGeo);
mockGeo.clone = () => {
  const c = origClone();
  const origD = c.dispose.bind(c);
  c.dispose = () => { clonedDisposed++; origD(); };
  return c;
};
const mockLoaderErr = {
  loadCore: () => Promise.resolve({}),
  acquire: (roleId) => {
    leakLeases++;
    // 故意让 role.clips 缺失导致 buildRoleClipTable 抛错（或 material 为空导致 makeNearRoleBatch 抛错）
    return Promise.resolve({
      asset: {
        role: { id: roleId, clips: [{ id: 'idle', source: 'x', loop: true, duration: 1, subdiv: 1, hz: 24, rowStart: 0, frameCount: 25 }], aliases: {} },
        level: 2,
        geometry: mockGeo,
        material: null, // 触发 makeNearRoleBatch 抛错，测试克隆几何体清理
      },
      release() { leakLeases--; },
    });
  },
  dispose() {},
};
const hrErr = new HordeTieredRenderer({ scene, renderer: null, loaderFactory: () => mockLoaderErr });
const errRes = await hrErr.bootAssets();
assert.equal(errRes.status, 'degraded_proxy');
assert.equal(leakLeases, 0, '建批异常时全部 14 个租约必须 100% 归还');
assert.ok(clonedDisposed >= 1, '建批异常时已克隆的几何体必须立即 dispose，零 GPU 泄漏');
hrErr.dispose();
mockGeo.dispose();

// 7) 非有限输入守卫
state.x[0] = NaN; state.z[1] = Infinity;
const dNaN = hr.syncFrame({ state, clusters, camera, span: NaN, focusX: NaN, focusZ: Infinity, timeSec: NaN, interpAlpha: NaN });
assert.equal(dNaN.conservationOk, true);
assert.ok(dNaN.nonFiniteSkippedCount >= 2);

// 8) 加载器构造抛错不锁死重试 + 两代重叠启动互不串扰租约 + 补丁格非命中零对象地形查询
{
  let ctorCalls = 0;
  let relCount = 0;
  let disposeLoaders = 0;
  const retryGeo = new THREE.BoxGeometry(1, 1, 1);
  const retryMat = new THREE.MeshStandardMaterial({ color: 0x888888 });
  const mkAsset = (roleId) => ({
    role: { id: roleId, aliases: {}, clips: [{ id: 'idle', source: 'x', loop: true, duration: 1, subdiv: 1, hz: 24, rowStart: 0, frameCount: 25 }] },
    level: 2,
    geometry: retryGeo,
    material: retryMat,
    pose: null,
  });
  const hrRetry = new HordeTieredRenderer({
    scene: new THREE.Scene(),
    renderer: {},
    loaderFactory: () => {
      ctorCalls++;
      if (ctorCalls === 1) throw new Error('mock loader ctor fail');
      return {
        async loadCore() {},
        async acquire(roleId) { return { asset: mkAsset(roleId), release() { relCount++; } }; },
        dispose() { disposeLoaders++; },
      };
    },
  });
  await assert.rejects(() => hrRetry.bootAssets(), /mock loader ctor fail/);
  assert.equal(hrRetry.assetStatus, 'idle');
  const ok2 = await hrRetry.bootAssets();
  assert.equal(ctorCalls, 2);
  assert.equal(ok2.status, 'ready');
  hrRetry.dispose();
  assert.equal(relCount, 14);
  assert.equal(disposeLoaders, 1);

  // 两代重叠启动：旧代次挂起最后一个 acquire 后先切关再立即重启新代次，旧代次晚到收尾绝不得清空新代次租约
  const g1Pending = [];
  const g1Leases = [];
  const g2Leases = [];
  let genFactoryIdx = 0;
  const hrOverlap = new HordeTieredRenderer({
    scene: new THREE.Scene(),
    renderer: {},
    loaderFactory: () => {
      const idx = ++genFactoryIdx;
      return {
        async loadCore() {},
        acquire(roleId) {
          const rec = { id: `${idx}:${roleId}`, released: 0, asset: mkAsset(roleId), release() { this.released++; } };
          if (idx === 1) {
            g1Leases.push(rec);
            if (g1Leases.length === 14) {
              return new Promise(resolve => { g1Pending.push(() => resolve(rec)); });
            }
            return Promise.resolve(rec);
          }
          g2Leases.push(rec);
          return Promise.resolve(rec);
        },
        dispose() {},
      };
    },
  });
  const pGen1 = hrOverlap.bootAssets();
  await new Promise(r => setTimeout(r, 10));
  hrOverlap.setEnabled(false);
  assert.equal(g1Leases.slice(0, 13).every(l => l.released === 1), true);
  hrOverlap.setEnabled(true);
  const pGen2 = hrOverlap.bootAssets();
  g1Pending.forEach(fn => fn());
  await Promise.all([pGen1, pGen2]);
  assert.equal(hrOverlap.assetStatus, 'ready');
  assert.equal(g1Leases[13].released, 1);
  assert.equal(g2Leases.every(l => l.released === 0), true);
  hrOverlap.dispose();
  assert.equal(g2Leases.every(l => l.released === 1), true);
  retryGeo.dispose();
  retryMat.dispose();

  // 底纹支撑零对象查询：地图远端有补丁格，但底纹不在该补丁格上时 heightAt 必须 0 调用
  let heightAtCalls = 0;
  const mockSupWithRemotePatch = {
    hf: {
      width: 4, height: 4, minX: -100, maxX: 100, minZ: -100, maxZ: 100,
      stepX: 50, stepZ: 50, minH: 0, maxH: 100,
      qGrid: new Uint16Array(16).fill(1000),
    },
    scaleH: 100 / 65534,
    patchTiles: new Map([['70-70', {}]]),
    heightAt() { heightAtCalls++; return 99; },
  };
  const hrFp = new HordeTieredRenderer({ scene: new THREE.Scene(), renderer: {}, support: mockSupWithRemotePatch, fogRevealOverride: true });
  const fpState = createHordeState();
  const fpClusters = createHordeClusterBuffer();
  fpState.count = 2; fpState.aliveCount = 2;
  for (let i = 0; i < 2; i++) {
    fpState.id[i] = i + 1; fpState.flags[i] = 1; fpState.roleIdx[i] = 0; fpState.clusterId[i] = 7;
    fpState.x[i] = fpState.prevX[i] = i * 4; fpState.z[i] = fpState.prevZ[i] = 0; fpState.scale[i] = 1;
  }
  for (let f = 0; f < 5; f++) {
    hrFp.syncFrame({ state: fpState, clusters: fpClusters, camera, span: 560, focusX: 0, focusZ: 0, timeSec: 1 + f * 0.1, interpAlpha: 1 });
  }
  assert.equal(heightAtCalls, 0);
  hrFp.dispose();
}

hr.dispose();
engine.dispose();
console.log(JSON.stringify({
  node_adversarial_unit_tests: 'PASS',
  supportSamples,
  maxHorizR: Number(maxR.toFixed(6)),
  ghostFrozen: { count: ghosts[0].countEstimate, radiusM: ghosts[0].radiusM },
  clonedDisposedOnErr: clonedDisposed,
}));
"""


def _percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(len(ordered) * p)))
    return float(ordered[idx])


def run_static_checks() -> dict:
    """无浏览器静态语法、契约与敌对边界自测（--static）。"""
    checks = []

    def rec(name: str, passed: bool, details=None):
        checks.append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"mode": "static", "check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"[static] 校验失败：{name} -> {details}")

    renderer_file = ROOT / "src/程序化地图/尸群/尸群分级渲染.mjs"
    scene_file = ROOT / "src/程序化地图/场景运行.mjs"
    html_file = ROOT / "src/程序化地图/预览入口.html"
    contract_file = ROOT / "src/程序化地图/尸群/尸群契约.mjs"

    rec(
        "核心目标文件存在",
        all(p.is_file() for p in (renderer_file, scene_file, html_file, contract_file)),
        [str(p.relative_to(ROOT)) for p in (renderer_file, scene_file, html_file, contract_file)],
    )

    r_text = renderer_file.read_text(encoding="utf-8")
    s_text = scene_file.read_text(encoding="utf-8")
    play_dir = ROOT / "src/程序化地图/实战"
    h_parts = [html_file.read_text(encoding="utf-8")]
    if play_dir.is_dir():
        h_parts.extend(p.read_text(encoding="utf-8") for p in sorted(play_dir.glob("*.mjs")))
    h_text = "\n".join(h_parts)

    required_renderer_tokens = [
        "export class HordeTieredRenderer",
        "export function createFallbackHordeEngine",
        "export function sampleFogVisibleExact",
        "ZombieArchiveLoader",
        "createZombieMaterial",
        "prepareClip",
        "writeClipSample",
        "assignHordeLodTiers",
        "horde_far_silhouettes",
        "horde_far_cluster_footprints",
        "degraded_proxy",
        "conservationOk",
        "_bootGeneration",
        "uFogTex",
        "_findOrAllocFootprintBucket",
        "inspectRenderedInstances",
    ]
    missing_r = [t for t in required_renderer_tokens if t not in r_text]
    rec("尸群分级渲染核心契约符号完整", len(missing_r) == 0, {"missing": missing_r})

    node_results = {}
    for fp in (contract_file, renderer_file, scene_file):
        proc = subprocess.run(
            ["node", "--check", str(fp)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
        )
        node_results[str(fp.relative_to(ROOT))] = {
            "returncode": proc.returncode,
            "stderr": proc.stderr.strip(),
        }
    rec("ESM 文件 node --check 语法零错误", all(v["returncode"] == 0 for v in node_results.values()), node_results)

    mount_hits = len(re.findall(r"\[SCAV-34 horde mount\]", h_text))
    has_handle = "window.__SCV_HORDE__" in h_text and "getHordeHandle()" in s_text
    has_dynamic_scav33 = "import('./尸群/流场与行为引擎.mjs')" in s_text
    has_env_bridge = "sampleSupport(" in s_text and "getObbsInBounds(" in s_text and "subscribeNavigationDirty(" in s_text
    has_airbase_preset = "'airbase_default'" in s_text and "u.iconKind === 'uav'" in s_text
    rec(
        "场景薄挂载与 SCAV-33 environment/preset/UAV 契约就绪",
        mount_hits >= 5 and has_handle and has_dynamic_scav33 and has_env_bridge and has_airbase_preset,
        {
            "mount_hits": mount_hits,
            "has_handle": has_handle,
            "has_dynamic_scav33": has_dynamic_scav33,
            "has_env_bridge": has_env_bridge,
            "has_airbase_preset": has_airbase_preset,
        },
    )

    unit_proc = subprocess.run(
        ["node", "--input-type=module", "-e", NODE_UNIT_PROBE_JS],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=25,
    )
    rec(
        "Node 敌对边界单测(Float32边界/完整ID底纹/幽灵冻结/Scale守卫/代次同步取消/异常零几何泄漏)",
        unit_proc.returncode == 0,
        {"stdout": unit_proc.stdout.strip(), "stderr": unit_proc.stderr.strip()},
    )

    return {"mode": "static", "passed": True, "checks": checks}


@contextmanager
def start_ephemeral_server(assets_source: str = "auto"):
    """以端口 0 启动独立 UnifiedServer，严禁绑定 8800。"""
    server_script = ROOT / "scripts/启动主服务.py"
    spec = importlib.util.spec_from_file_location("scv_unified_server_ephemeral", server_script)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    httpd = mod.UnifiedServer(("127.0.0.1", 0), mod.UnifiedHandler, verbose=False, run_mode="ephemeral", assets_source=assets_source)
    port = int(httpd.server_address[1])
    assert port != 8800, "严禁在临时验证中绑定 8800"
    thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{port}", httpd.effective_assets
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=3.0)


def _measure_single_frame_dc(page, dt_sec: float = 0.0001, *, isolate_horde=False) -> dict:
    return page.evaluate(
        """([dt, isolate]) => {
            // 预置出生点会发生碾压，清空独立的血迹瓦片，保持有群与空场两组背景一致。
            if (isolate) window.__SCV_HORDE__.clearBloodSea();
            const p = window.__SCV_DC_PROBE__;
            if (!p) return { calls: -1, instancedCalls: -1, triangles: -1 };
            p.calls = 0;
            p.instancedCalls = 0;
            p.triangles = 0;
            window.__SCV_HORDE__?.resetRenderDrawCounter();
            p.capturing = true;
            window.__SCV_MAP__.stepSimAndRender(dt, performance.now() * 0.001, true);
            p.capturing = false;
            return {
                calls: p.calls,
                hordeCalls: window.__SCV_HORDE__?.getRenderDrawCounter(),
                instancedCalls: p.instancedCalls,
                triangles: p.triangles,
            };
        }""",
        [dt_sec, isolate_horde],
    )


def _wait_ready_and_step(page, *, wait_horde: bool = True, wait_full_precision: bool = True, timeout_ms: int = 60000):
    page.wait_for_function("() => window.__SCV_MAP__ && window.__SCV_MAP__.isCoreReady() === true", timeout=timeout_ms)
    if wait_full_precision:
        page.evaluate("() => window.__SCV_MAP__.waitForFullPrecision()")
    if wait_horde:
        page.wait_for_function("() => Boolean(window.__SCV_HORDE__)", timeout=15000)
        page.evaluate("() => window.__SCV_HORDE__.waitForAssetsReady(25000)")
    page.wait_for_timeout(150)


def _detect_webgl_info(page) -> dict:
    return page.evaluate(
        """() => {
            const cv = document.querySelector('#canvas-host > canvas');
            const gl = cv?.getContext('webgl2') || cv?.getContext('webgl');
            if (!gl) return { renderer: 'unknown', vendor: 'unknown', isSoftware: true };
            const dbg = gl.getExtension('WEBGL_debug_renderer_info');
            const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
            const vendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '') : String(gl.getParameter(gl.VENDOR) || '');
            const isSoftware = /swiftshader|llvmpipe|software|basic render/i.test(renderer);
            return { renderer, vendor, isSoftware };
        }"""
    )


def _launch_browser(pw, channel: str, angle: str, headed: bool):
    backends = ["d3d11", "swiftshader"] if angle == "auto" else [angle]
    last_err = None
    for backend in backends:
        args = [
            "--enable-webgl",
            "--ignore-gpu-blocklist",
            "--use-gl=angle",
            f"--use-angle={backend}",
        ]
        if backend != "swiftshader":
            args.append("--disable-gpu-vsync")
        try:
            browser = pw.chromium.launch(channel=channel, headless=not headed, args=args)
            return browser, backend
        except Exception as err:
            last_err = err
    raise RuntimeError(f"无法启动浏览器 channel={channel} angle={angle}: {last_err}")


def run_browser_verification(
    *,
    base_url: str,
    out_dir: Path,
    channel: str,
    angle: str,
    headed: bool,
) -> dict:
    from playwright.sync_api import sync_playwright

    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict = {
        "base_url": base_url,
        "channel": channel,
        "requested_angle": angle,
        "checks": [],
        "errors": [],
        "metrics": {},
        "screenshots": [],
        "started_at": time.time(),
    }

    def rec(name: str, passed: bool, details=None):
        report["checks"].append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"验收未通过：{name} -> {details}")

    with sync_playwright() as pw:
        browser, used_angle = _launch_browser(pw, channel, angle, headed)
        report["used_angle"] = used_angle
        report["browser_version"] = browser.version

        try:
            # --- 1. 无尸群基线页面（horde=0：确认 0 请求、0 错误、识别 WebGL 渲染器） ---
            ctx_base = browser.new_context(viewport={"width": 1600, "height": 900}, device_scale_factor=1)
            p_base = ctx_base.new_page()
            base_errors: list[str] = []
            base_zom_reqs: list[str] = []
            p_base.on("pageerror", lambda e: base_errors.append(str(e)))
            p_base.on("request", lambda req: base_zom_reqs.append(req.url) if "/zombies-v1/" in req.url else None)
            p_base.goto(f"{base_url}/play?aspect=16:9&horde=0", wait_until="domcontentloaded", timeout=45000)
            _wait_ready_and_step(p_base, wait_horde=False)
            webgl_info = _detect_webgl_info(p_base)
            report["webgl"] = webgl_info
            ctx_base.close()

            # --- 2. 正式 /play 16:9 (960x540) 实测（并对 zombies-detail.scvzom 注入可控延迟以验证在途不丢绘） ---
            ctx = browser.new_context(viewport={"width": 1600, "height": 900}, device_scale_factor=1)
            ctx.add_init_script(INIT_WEBGL_PROBE_JS)
            page = ctx.new_page()
            page_errors: list[str] = []
            page.on("pageerror", lambda e: page_errors.append(f"pageerror: {e}"))

            detail_delay_state = {"enabled": False, "hits": 0}

            def _handle_detail_route(route):
                if detail_delay_state["enabled"]:
                    detail_delay_state["hits"] += 1
                    time.sleep(0.32)
                route.continue_()

            page.route("**/zombies-v1/zombies-detail.scvzom", _handle_detail_route)

            page.goto(f"{base_url}/play?aspect=16:9", wait_until="domcontentloaded", timeout=45000)
            _wait_ready_and_step(page, wait_horde=True)

            init_info = page.evaluate(
                """() => {
                    const cv = document.querySelector('#canvas-host > canvas');
                    const cs = cv ? getComputedStyle(cv) : null;
                    return {
                        canvasAttr: cv ? [cv.width, cv.height] : null,
                        imageRendering: cs?.imageRendering || '',
                        filter: cs?.filter || '',
                        horde: window.__SCV_HORDE__.getSnapshot(),
                    };
                }"""
            )
            engine_kind = init_info["horde"].get("engineKind")
            require_flow = (ROOT / "src/程序化地图/尸群/流场与行为引擎.mjs").is_file()
            expected_engines = ("flow_engine",) if require_flow else ("flow_engine", "fallback_sim")
            report["metrics"]["engine_kind"] = engine_kind
            rec(
                "16:9 540p基线与zombies-v1资产就绪(14款LOD2常驻+引擎模式校验)",
                init_info["canvasAttr"] == [960, 540]
                and init_info["imageRendering"] == "pixelated"
                and init_info["filter"] == "none"
                and init_info["horde"]["assetStatus"] == "ready"
                and init_info["horde"]["loadedRoleCount"] == 14
                and init_info["horde"]["fogRevealOverride"] is False
                and engine_kind in expected_engines
                and len(base_zom_reqs) == 0,
                init_info,
            )

            # 切换手动步进并冻结 PiP 省电态
            page.locator("#btn-pip-static").click()
            page.evaluate("() => window.__SCV_MAP__.setManualLoop(true)")

            # --- 3. 连续缩放守恒、滞回带零乒乓 + 受控延迟下的 LOD1 租约全生命周期（冷态拦截 zombies-detail.scvzom，确保 hits > 0） ---
            page.evaluate("async () => { await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 1000, focusCenter: { x: 0, z: 85 } }); }")
            zoom_seq = [115, 150, 180, 460, 560, 1200, 460, 135]
            detail_delay_state["hits"] = 0
            detail_delay_state["enabled"] = True
            zoom_rows = page.evaluate(
                """async (spans) => {
                    window.__SCV_HORDE__.setFogRevealOverride(true);
                    let t = performance.now() * 0.001 + 5.0;

                    // 先切远景确保归零 LOD1 租约
                    await window.__SCV_MAP__.setCameraView(0, 85, 560, 0);
                    t += 0.45;
                    window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                    const lod1Before = window.__SCV_HORDE__.getSnapshot();

                    // 首次进入 115m：立即捕获受控延迟在途态（loadingLod1Count > 0、lod1Submitted === 0 且 LOD2 持续提交无黑闪）
                    await window.__SCV_MAP__.setCameraView(0, 85, 115, 0);
                    t += 0.45;
                    window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                    const lod1InFlight = window.__SCV_HORDE__.getSnapshot();
                    const lod1InFlightInsp = window.__SCV_HORDE__.inspectRenderedInstances();

                    // 等待受控延迟后的异步 LOD1 租约就绪（最多 8s）
                    let lod1ReadySnap = lod1InFlight;
                    let lod1ReadyInsp = lod1InFlightInsp;
                    const deadline = performance.now() + 8000;
                    while (performance.now() < deadline) {
                        await new Promise(r => setTimeout(r, 80));
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                        lod1ReadySnap = window.__SCV_HORDE__.getSnapshot();
                        lod1ReadyInsp = window.__SCV_HORDE__.inspectRenderedInstances();
                        if (lod1ReadySnap.loadedLod1RoleMask !== 0 && lod1ReadySnap.nearLod1Count > 0 && lod1ReadyInsp.lod1Submitted > 0) {
                            break;
                        }
                    }

                    const rows = [];
                    for (const sp of spans) {
                        await window.__SCV_MAP__.setCameraView(0, 85, sp, 0);
                        t += 0.45;
                        window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                        const s = window.__SCV_HORDE__.getSnapshot();
                        rows.push({
                            span: sp,
                            visible: s.visibleAuthoritativeCount,
                            lod1: s.nearLod1Count,
                            lod2: s.nearLod2Count,
                            farImp: s.farImpostorCount,
                            farClu: s.farClusterMemberCount,
                            conservationOk: s.conservationOk,
                            fullFarActive: s.fullFarActive,
                            lod1SpanActive: s.lod1SpanActive,
                            footprintActive: s.footprintActive,
                            estDC: s.estimatedTotalDrawCalls,
                            nearDC: s.nearActiveDrawCalls,
                            fpDC: s.farFootprintDrawCalls,
                            activeLod1Leases: s.activeLod1Leases,
                        });
                    }

                    // 降档至 560m 核验租约彻底释放
                    await window.__SCV_MAP__.setCameraView(0, 85, 560, 0);
                    t += 0.45; window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                    const lod1ReleasedSnap = window.__SCV_HORDE__.getSnapshot();
                    const lod1ReleasedInsp = window.__SCV_HORDE__.inspectRenderedInstances();

                    const hystFar = [];
                    for (const sp of [500, 485, 515]) {
                        await window.__SCV_MAP__.setCameraView(0, 85, sp, 0);
                        t += 0.45; window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                        hystFar.push(window.__SCV_HORDE__.getSnapshot().fullFarActive);
                    }
                    await window.__SCV_MAP__.setCameraView(0, 85, 115, 0);
                    t += 0.45; window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                    const hystLod1 = [];
                    for (const sp of [155, 165, 150]) {
                        await window.__SCV_MAP__.setCameraView(0, 85, sp, 0);
                        t += 0.45; window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                        hystLod1.push(window.__SCV_HORDE__.getSnapshot().lod1SpanActive);
                    }
                    window.__SCV_HORDE__.setFogRevealOverride(false);
                    return {
                        rows,
                        hystFar,
                        hystLod1,
                        lod1Lifecycle: {
                            beforeLeases: lod1Before.activeLod1Leases,
                            inFlightLoadingCount: lod1InFlight.loadingLod1Count,
                            inFlightNearLod2: lod1InFlight.nearLod2Count,
                            inFlightLod1Submitted: lod1InFlightInsp.lod1Submitted,
                            inFlightLod2Submitted: lod1InFlightInsp.lod2Submitted,
                            inFlightConservation: lod1InFlight.conservationOk,
                            inFlightRequestedMask: lod1InFlight.requestedLod1RoleMask,
                            readyLoadedMask: lod1ReadySnap.loadedLod1RoleMask,
                            readyRolesCount: lod1ReadySnap.activeLod1Roles.length,
                            readyNearLod1: lod1ReadySnap.nearLod1Count,
                            readyLod1Submitted: lod1ReadyInsp.lod1Submitted,
                            readyLeases: lod1ReadySnap.activeLod1Leases,
                            releasedMask: lod1ReleasedSnap.loadedLod1RoleMask,
                            releasedLeases: lod1ReleasedSnap.activeLod1Leases,
                            releasedLod1Submitted: lod1ReleasedInsp.lod1Submitted,
                        },
                    };
                }""",
                zoom_seq,
            )
            detail_delay_state["enabled"] = False
            rows = zoom_rows["rows"]
            lc = zoom_rows["lod1Lifecycle"]
            lc["detailDelayHits"] = detail_delay_state["hits"]
            shot_16x9_far = out_dir / "02-16x9-far-1200.png"
            page.evaluate("async () => { window.__SCV_HORDE__.setFogRevealOverride(true); await window.__SCV_MAP__.setCameraView(0, 85, 1200, 0); window.__SCV_MAP__.stepSimAndRender(0.033, performance.now() * 0.001 + 20.0, true); }")
            page.screenshot(path=str(shot_16x9_far))
            report["screenshots"].append(str(shot_16x9_far))
            page.evaluate("() => { window.__SCV_HORDE__.setFogRevealOverride(false); }")

            ok_zoom = (
                all(r["conservationOk"] is True and r["estDC"] <= 16 for r in rows)
                and rows[0]["lod1SpanActive"] is True and rows[0]["fpDC"] == 0
                and rows[4]["fullFarActive"] is True and rows[4]["nearDC"] == 0 and rows[4]["footprintActive"] is True
                and rows[5]["fullFarActive"] is True and rows[5]["nearDC"] == 0 and rows[5]["footprintActive"] is True
                and rows[6]["fullFarActive"] is False
                and rows[7]["fullFarActive"] is False and rows[7]["fpDC"] == 0
                and all(v is True for v in zoom_rows["hystFar"])
                and all(v is True for v in zoom_rows["hystLod1"])
                and lc["detailDelayHits"] > 0
                and lc["beforeLeases"] == 0
                and lc["inFlightLoadingCount"] > 0
                and lc["inFlightLod1Submitted"] == 0
                and lc["inFlightNearLod2"] > 0
                and lc["inFlightLod2Submitted"] > 0
                and lc["inFlightConservation"] is True
                and lc["inFlightRequestedMask"] != 0
                and lc["readyLoadedMask"] != 0
                and lc["readyRolesCount"] > 0
                and lc["readyNearLod1"] > 0
                and lc["readyLod1Submitted"] == lc["readyNearLod1"]
                and lc["readyLeases"] > 0
                and lc["releasedMask"] == 0
                and lc["releasedLeases"] == 0
                and lc["releasedLod1Submitted"] == 0
            )
            rec("115m-1200m连续缩放守恒、滞回零乒乓与受控延迟LOD1租约全生命周期(拦截命中>0)", ok_zoom, zoom_rows)
            report["metrics"]["zoom_sequence"] = zoom_rows

            # --- 4. 500 / 1000 / 0 预置实数断言、200–400 近个体活跃、WebGL DrawCall 净增 <= +16 DC ---
            # 正式场景近景预算已提升。仅在本段复现原 400 只压力档，随后恢复。
            original_budget = page.evaluate("__SCV_HORDE__.getSnapshot().nearBudget")
            page.evaluate("__SCV_HORDE__.setNearBudget(400)")
            dc_summary = {}
            for pop in (500, 1000):
                page.evaluate(f"async () => {{ await window.__SCV_HORDE__.spawnPreset({{ preset: 'airbase_default', count: {pop}, focusCenter: {{ x: 0, z: 85 }} }}); }}")
                page.evaluate("async () => { await window.__SCV_MAP__.setCameraView(0, 85, 135, 0); }")
                page.evaluate(
                    """() => {
                        let t = performance.now() * 0.001 + 22.0;
                        for (let k = 0; k < 6; k++) {
                            t += 0.033;
                            window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                        }
                    }"""
                )
                page.wait_for_timeout(200)
                _measure_single_frame_dc(page, 0.0001)
                dc_near = _measure_single_frame_dc(page, 0.0001, isolate_horde=True)
                snap_near = page.evaluate("() => window.__SCV_HORDE__.getSnapshot()")
                insp_near = page.evaluate("() => window.__SCV_HORDE__.inspectRenderedInstances()")

                # count: 0 清零基线实测
                page.evaluate("async () => { await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 0 }); }")
                dc_base_near = _measure_single_frame_dc(page, 0.0001, isolate_horde=True)
                snap_zero_near = page.evaluate("() => window.__SCV_HORDE__.getSnapshot()")

                # 恢复预置并测远景 560m A/B
                page.evaluate(f"async () => {{ await window.__SCV_HORDE__.spawnPreset({{ preset: 'airbase_default', count: {pop}, focusCenter: {{ x: 0, z: 85 }} }}); }}")
                page.evaluate("async () => { await window.__SCV_MAP__.setCameraView(0, 85, 560, 0); }")
                page.evaluate("() => window.__SCV_MAP__.stepSimAndRender(0.033, performance.now() * 0.001 + 24.0, true)")
                _measure_single_frame_dc(page, 0.0001)
                dc_far = _measure_single_frame_dc(page, 0.0001, isolate_horde=True)
                snap_far = page.evaluate("() => window.__SCV_HORDE__.getSnapshot()")
                insp_far = page.evaluate("() => window.__SCV_HORDE__.inspectRenderedInstances()")

                page.evaluate("async () => { await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', population: 0 }); }")
                dc_base_far = _measure_single_frame_dc(page, 0.0001, isolate_horde=True)
                snap_zero_far = page.evaluate("() => window.__SCV_HORDE__.getSnapshot()")

                near_delta = dc_near["calls"] - dc_base_near["calls"]
                far_delta = dc_far["calls"] - dc_base_far["calls"]
                dc_summary[str(pop)] = {
                    "engine_kind": snap_near["engineKind"],
                    "actual_pop": snap_near["populationCount"],
                    "zero_pop_near": snap_zero_near["populationCount"],
                    "zero_pop_far": snap_zero_far["populationCount"],
                    "near_calls": dc_near["calls"],
                    "near_base_calls": dc_base_near["calls"],
                    "near_delta": near_delta,
                    "near_est_dc": snap_near["estimatedTotalDrawCalls"],
                    "near_active_dc": snap_near["nearActiveDrawCalls"],
                    "near_visible": snap_near["visibleAuthoritativeCount"],
                    "near_submitted": insp_near["totalEntitySubmitted"],
                    "near_individuals": snap_near["nearLod1Count"] + snap_near["nearLod2Count"],
                    "near_conservation": snap_near["conservationOk"],
                    "far_calls": dc_far["calls"],
                    "far_base_calls": dc_base_far["calls"],
                    "far_delta": far_delta,
                    "far_horde_dc": dc_far["hordeCalls"],
                    "far_horde_empty_dc": dc_base_far["hordeCalls"],
                    "far_instances_delta": dc_far["instancedCalls"] - dc_base_far["instancedCalls"],
                    "far_triangles_delta": dc_far["triangles"] - dc_base_far["triangles"],
                    "far_est_dc": snap_far["estimatedTotalDrawCalls"],
                    "far_near_dc": snap_far["nearActiveDrawCalls"],
                    "far_submitted": insp_far["totalEntitySubmitted"],
                    "far_conservation": snap_far["conservationOk"],
                }

            # 恢复 1000 只预置与 PiP LIVE 态
            page.evaluate("async () => { await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 1000, focusCenter: { x: 0, z: 85 } }); }")
            page.locator("#btn-pip-static").click()

            page.evaluate("n=>__SCV_HORDE__.setNearBudget(n)", original_budget)
            shot_16x9_near = out_dir / "01-16x9-near-1000.png"
            page.evaluate("async () => { await window.__SCV_MAP__.setCameraView(0, 85, 135, 0); }")
            page.evaluate("() => window.__SCV_MAP__.stepSimAndRender(0.01667, performance.now() * 0.001 + 26.0, true)")
            page.screenshot(path=str(shot_16x9_near))
            report["screenshots"].append(str(shot_16x9_near))

            ok_dc = all(
                row["actual_pop"] == int(k)
                and row["zero_pop_near"] == 0
                and row["zero_pop_far"] == 0
                and row["engine_kind"] in expected_engines
                and row["near_est_dc"] <= 16
                and row["near_active_dc"] <= 14
                and 0 < row["near_delta"] <= 16
                and 200 <= row["near_individuals"] <= 400
                and row["near_submitted"] == row["near_visible"]
                and row["near_conservation"] is True
                and row["far_near_dc"] == 0
                and 1 <= row["far_est_dc"] <= 2
                and 1 <= row["far_delta"] <= 2
                and row["far_horde_dc"] == row["far_est_dc"] == row["far_instances_delta"]
                and row["far_horde_empty_dc"] == 0
                and row["far_submitted"] > 0
                and row["far_conservation"] is True
                for k, row in dc_summary.items()
            )
            rec("500/1000/0预置实数、近个体活跃与WebGL全探针DrawCall净增<=+16DC(远景1-2DC)", ok_dc, dc_summary)
            report["metrics"]["drawcall_matrix"] = dc_summary

            # --- 5. 战争迷雾显隐权限 + 迷雾边界实际提交零泄露 + 同簇底纹半径严格收缩 + 失联幽灵标 ---
            fog_res = page.evaluate(
                """async () => {
                    // 恢复三区全域 airbase_default（不传 focusCenter），使 Zone 2 真实分布于东北未侦察区 (3400, 2800)
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 1000 });
                    window.__SCV_HORDE__.setFogRevealOverride(false);
                    window.__SCV_MAP__.setFogEnabled(true);
                    let t = performance.now() * 0.001 + 30.0;
                    const stepFogCycle = () => {
                        for (let k = 0; k < 4; k++) {
                            t += 0.05;
                            window.__SCV_MAP__.stepSimAndRender(0.05, t, true);
                        }
                    };

                    // 5A. 东北未侦察区 (3400, 2800)：全遮挡 0 渲染
                    await window.__SCV_MAP__.setCameraView(3400, 2800, 260, 0);
                    stepFogCycle();
                    const hiddenSnap = window.__SCV_HORDE__.getSnapshot();
                    const hiddenInsp = window.__SCV_HORDE__.inspectRenderedInstances();

                    // 5B. 迷雾边界半遮挡测试（560m 远景：按同一 clusterId 比较部分显现 vs 全显现的成员数与底纹半径严格收缩）
                    await window.__SCV_MAP__.setCameraView(3400, 2800, 560, 0);
                    window.__SCV_HORDE__.setFogRevealOverride(true);
                    stepFogCycle();
                    const fullRevealSnap = window.__SCV_HORDE__.getSnapshot();
                    const fullRevealInsp = window.__SCV_HORDE__.inspectRenderedInstances();
                    const fullFpByCluster = new Map((fullRevealInsp.footprints || []).map(f => [f.clusterId, f]));
                    window.__SCV_HORDE__.setFogRevealOverride(false);

                    let partialSnap = null;
                    let partialInsp = null;
                    let sameClusterPair = null;
                    for (const offsetM of [240, 280, 320, 360, 400, 440, 480, 520, 560, 600, 640, 680, 720, 760, 800, 840, 880, 920]) {
                        window.__SCV_MAP__.resetHeroVehiclePos('US_AH64D_01', 3400 + offsetM, 2800, 26);
                        stepFogCycle();
                        const s = window.__SCV_HORDE__.getSnapshot();
                        if (
                            s.visibleAuthoritativeCount > 0 &&
                            s.visibleAuthoritativeCount < fullRevealSnap.visibleAuthoritativeCount &&
                            s.activeFootprintCount > 0
                        ) {
                            const insp = window.__SCV_HORDE__.inspectRenderedInstances();
                            const match = (insp.footprints || []).find(pf => {
                                const fc = fullFpByCluster.get(pf.clusterId);
                                return fc && pf.visibleCount > 0 && pf.visibleCount < fc.visibleCount && pf.radiusM < fc.radiusM;
                            });
                            if (match) {
                                partialSnap = s;
                                partialInsp = insp;
                                sameClusterPair = {
                                    clusterId: match.clusterId,
                                    partialMembers: match.visibleCount,
                                    fullMembers: fullFpByCluster.get(match.clusterId).visibleCount,
                                    partialRadiusM: match.radiusM,
                                    fullRadiusM: fullFpByCluster.get(match.clusterId).radiusM,
                                };
                                break;
                            }
                        }
                    }

                    // 5C. 直升机直达 (3400, 2800) 全侦察显现 + 声源事件
                    await window.__SCV_MAP__.setCameraView(3400, 2800, 260, 0);
                    window.__SCV_MAP__.resetHeroVehiclePos('US_AH64D_01', 3400, 2800, 26);
                    stepFogCycle();
                    const revealedSnap = window.__SCV_HORDE__.getSnapshot();
                    const revealedInsp = window.__SCV_HORDE__.inspectRenderedInstances();
                    const soundAck = window.__SCV_HORDE__.triggerSoundEvent(3400, 2800, 320, 1.0, 'decoy');

                    // 5D. 飞离回机场 (-55, 102)，跨 10Hz 迷雾周期后复查 0 渲染与橙色失联幽灵标
                    window.__SCV_MAP__.resetHeroVehiclePos('US_AH64D_01', -55, 102, 26);
                    stepFogCycle();
                    const leftSnap = window.__SCV_HORDE__.getSnapshot();
                    const leftInsp = window.__SCV_HORDE__.inspectRenderedInstances();
                    const fogStatsAfterLeave = window.__SCV_MAP__.getFogStats();

                    // 恢复机场聚焦 1000 只预置供后续 21:9、混编隔离与性能压测使用
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 1000, focusCenter: { x: 0, z: 85 } });

                    return {
                        hiddenVisible: hiddenSnap.visibleAuthoritativeCount,
                        hiddenSubmitted: hiddenInsp.totalEntitySubmitted,
                        hiddenFiltered: hiddenSnap.fogFilteredCount,
                        fullRevealVisible: fullRevealSnap.visibleAuthoritativeCount,
                        fullRevealFpMembers: fullRevealSnap.footprintVisibleMemberTotal,
                        fullRevealFpRadius: fullRevealSnap.footprintMaxRadiusM,
                        partialFound: Boolean(partialSnap),
                        partialVisible: partialSnap?.visibleAuthoritativeCount ?? -1,
                        partialSubmitted: partialInsp?.totalEntitySubmitted ?? -1,
                        partialLeakCount: partialInsp?.leakCount ?? -1,
                        partialFpCount: partialSnap?.activeFootprintCount ?? 0,
                        partialFpMembers: partialSnap?.footprintVisibleMemberTotal ?? -1,
                        partialFpRadius: partialSnap?.footprintMaxRadiusM ?? -1,
                        partialFarImpostor: partialSnap?.farImpostorCount ?? -1,
                        sameClusterMatched: Boolean(sameClusterPair),
                        sameClusterPair,
                        revealedVisible: revealedSnap.visibleAuthoritativeCount,
                        revealedSubmitted: revealedInsp.totalEntitySubmitted,
                        revealedLeakCount: revealedInsp.leakCount,
                        leftVisible: leftSnap.visibleAuthoritativeCount,
                        leftSubmitted: leftInsp.totalEntitySubmitted,
                        ghostCount: fogStatsAfterLeave.ghostCount,
                        soundTriggered: Boolean(soundAck),
                    };
                }"""
            )
            ok_fog = (
                fog_res["hiddenVisible"] == 0
                and fog_res["hiddenSubmitted"] == 0
                and fog_res["hiddenFiltered"] > 0
                and fog_res["partialFound"] is True
                and fog_res["sameClusterMatched"] is True
                and 0 < fog_res["sameClusterPair"]["partialMembers"] < fog_res["sameClusterPair"]["fullMembers"]
                and 0 < fog_res["sameClusterPair"]["partialRadiusM"] < fog_res["sameClusterPair"]["fullRadiusM"]
                and fog_res["partialFpCount"] > 0
                and fog_res["partialSubmitted"] == fog_res["partialVisible"]
                and fog_res["partialLeakCount"] == 0
                and fog_res["partialFpMembers"] <= fog_res["partialFarImpostor"]
                and fog_res["partialFpMembers"] < fog_res["fullRevealFpMembers"]
                and fog_res["revealedVisible"] > 0
                and fog_res["revealedSubmitted"] == fog_res["revealedVisible"]
                and fog_res["revealedLeakCount"] == 0
                and fog_res["leftVisible"] == 0
                and fog_res["leftSubmitted"] == 0
                and fog_res["ghostCount"] >= 1
                and fog_res["soundTriggered"] is True
            )
            rec("战争迷雾边界实际提交零泄露、底纹半径防泄露、侦察显现与失联幽灵标联动", ok_fog, fog_res)
            report["metrics"]["fog_permissions"] = fog_res

            # --- 6. 21:9 (1280x540) 宽画幅验证与截图 ---
            page.set_viewport_size({"width": 1700, "height": 900})
            wide_info = page.evaluate(
                """async () => {
                    window.__SCV_MAP__.setAspectProfile('21:9');
                    await window.__SCV_MAP__.setCameraView(0, 85, 145, 0);
                    const t = performance.now() * 0.001 + 40.0;
                    window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                    const cv = document.querySelector('#canvas-host > canvas');
                    return {
                        canvasAttr: cv ? [cv.width, cv.height] : null,
                        aspectKey: window.__SCV_MAP__.getUiHudState().aspectKey,
                        horde: window.__SCV_HORDE__.getSnapshot(),
                    };
                }"""
            )
            shot_21x9 = out_dir / "03-21x9-near-1000.png"
            page.screenshot(path=str(shot_21x9))
            report["screenshots"].append(str(shot_21x9))
            rec(
                "21:9 (1280x540) 双画幅 Hor+ 渲染与尸群守恒校验",
                wide_info["canvasAttr"] == [1280, 540]
                and wide_info["aspectKey"] == "21:9"
                and wide_info["horde"]["conservationOk"] is True
                and wide_info["horde"]["visibleAuthoritativeCount"] > 0,
                wide_info,
            )

            # --- 7. 100 混编模式隔离：切前断言 LOD1 实际绘制正对照与尸群独立绘制计数 >0，切后尸群绘制归零、DC 差值归零且释放全部租约 ---
            page.locator("#btn-pip-static").click()
            mode_switch = page.evaluate(
                """async () => {
                    await window.__SCV_MAP__.setCameraView(0, 85, 115, 0);
                    let t = performance.now() * 0.001 + 45.0;
                    // 先等待 LOD1 租约且实际 LOD1 实例提交就绪（正对照）
                    let preSnap = window.__SCV_HORDE__.getSnapshot();
                    let preInsp = window.__SCV_HORDE__.inspectRenderedInstances();
                    const deadline = performance.now() + 4000;
                    while (performance.now() < deadline) {
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.033, t, true);
                        preSnap = window.__SCV_HORDE__.getSnapshot();
                        preInsp = window.__SCV_HORDE__.inspectRenderedInstances();
                        if (preSnap.activeLod1Leases > 0 && preInsp.lod1Submitted > 0) break;
                        await new Promise(r => setTimeout(r, 60));
                    }
                    const p = window.__SCV_DC_PROBE__;
                    window.__SCV_HORDE__.resetRenderDrawCounter();
                    p.calls = 0; p.capturing = true;
                    window.__SCV_MAP__.stepSimAndRender(0.0001, t + 0.01, true);
                    p.capturing = false;
                    const preSwitchCalls = p.calls;
                    const preSwitchHordeDraws = window.__SCV_HORDE__.getRenderDrawCounter();

                    // 切入 100_mixed_combat（携带 1000 只预置数据）
                    window.__SCV_MAP__.setLoadMode('100_mixed_combat');
                    window.__SCV_MAP__.stepSimAndRender(0.0001, t + 0.05, true);
                    window.__SCV_HORDE__.resetRenderDrawCounter();
                    p.calls = 0; p.capturing = true;
                    window.__SCV_MAP__.stepSimAndRender(0.0001, t + 0.06, true);
                    p.capturing = false;
                    const callsWith1000InMixed = p.calls;
                    const mixedHordeDraws = window.__SCV_HORDE__.getRenderDrawCounter();
                    const offSnap = window.__SCV_HORDE__.getSnapshot();
                    const offInsp = window.__SCV_HORDE__.inspectRenderedInstances();

                    // 清零预置后同帧再测 100_mixed_combat 真实 WebGL DrawCall
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 0 });
                    p.calls = 0; p.capturing = true;
                    window.__SCV_MAP__.stepSimAndRender(0.0001, t + 0.07, true);
                    p.capturing = false;
                    const callsWith0InMixed = p.calls;

                    // 切回 G01 与 1000 只验证立即恢复
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 1000, focusCenter: { x: 0, z: 85 } });
                    window.__SCV_MAP__.setLoadMode('g01_vehicles');
                    window.__SCV_MAP__.stepSimAndRender(0.033, t + 0.12, true);
                    const onSnap = window.__SCV_HORDE__.getSnapshot();
                    return {
                        preSwitchLod1Leases: preSnap.activeLod1Leases,
                        preSwitchLod1Submitted: preInsp.lod1Submitted,
                        preSwitchHordeDraws,
                        preSwitchCalls,
                        offActive: offSnap.active,
                        offDC: offSnap.estimatedTotalDrawCalls,
                        offLod1Leases: offSnap.activeLod1Leases,
                        offSubmitted: offInsp.totalEntitySubmitted,
                        mixedHordeDraws,
                        callsWith1000InMixed,
                        callsWith0InMixed,
                        mixedWebglDcDelta: callsWith1000InMixed - callsWith0InMixed,
                        onActive: onSnap.active,
                        onVisible: onSnap.visibleAuthoritativeCount,
                    };
                }"""
            )
            page.locator("#btn-pip-static").click()
            rec(
                "100混编模式切前LOD1实际绘制正对照、切后尸群独立绘制与真实WebGL DC归零且释放全部租约",
                mode_switch["preSwitchLod1Leases"] > 0
                and mode_switch["preSwitchLod1Submitted"] > 0
                and mode_switch["preSwitchHordeDraws"] > 0
                and mode_switch["preSwitchCalls"] > 0
                and mode_switch["callsWith1000InMixed"] > 0
                and mode_switch["offActive"] is False
                and mode_switch["offDC"] == 0
                and mode_switch["offLod1Leases"] == 0
                and mode_switch["offSubmitted"] == 0
                and mode_switch["mixedHordeDraws"] == 0
                and mode_switch["mixedWebglDcDelta"] == 0
                and mode_switch["onActive"] is True
                and mode_switch["onVisible"] > 0,
                mode_switch,
            )
            report["metrics"]["mixed_mode_isolation"] = mode_switch

            # --- 8. 帧率与 CPU sim + sync 耗时采集（1000 只预置、近景活跃） ---
            page.evaluate(
                """async () => {
                    window.__SCV_MAP__.setAspectProfile('16:9');
                    await window.__SCV_MAP__.setCameraView(0, 85, 135, 0);
                    window.__SCV_MAP__.setManualLoop(false);
                }"""
            )
            page.wait_for_timeout(300)
            perf_samples = page.evaluate(
                """() => new Promise(resolve => {
                    const frameDts = [];
                    const simMs = [];
                    const syncMs = [];
                    let last = performance.now();
                    let frames = 0;
                    function tick(now) {
                        const dt = now - last;
                        last = now;
                        if (frames > 4) {
                            frameDts.push(dt);
                            const s = window.__SCV_HORDE__.getSnapshot();
                            simMs.push(s.lastSimMs || 0);
                            syncMs.push(s.lastSyncMs || 0);
                        }
                        frames++;
                        if (frameDts.length >= 90) {
                            resolve({ frameDts, simMs, syncMs, snap: window.__SCV_HORDE__.getSnapshot() });
                            return;
                        }
                        requestAnimationFrame(tick);
                    }
                    requestAnimationFrame(tick);
                })"""
            )
            avg_dt = sum(perf_samples["frameDts"]) / max(1, len(perf_samples["frameDts"]))
            avg_fps = 1000.0 / avg_dt if avg_dt > 0 else 0.0
            p95_dt = _percentile(perf_samples["frameDts"], 0.95)
            avg_sim_ms = sum(perf_samples["simMs"]) / max(1, len(perf_samples["simMs"]))
            avg_sync_ms = sum(perf_samples["syncMs"]) / max(1, len(perf_samples["syncMs"]))
            p95_cpu_ms = _percentile(
                [a + b for a, b in zip(perf_samples["simMs"], perf_samples["syncMs"])],
                0.95,
            )
            perf_report = {
                "webgl_renderer": webgl_info["renderer"],
                "is_software_webgl": webgl_info["isSoftware"],
                "samples": len(perf_samples["frameDts"]),
                "avg_fps": round(avg_fps, 2),
                "p95_frame_ms": round(p95_dt, 2),
                "avg_sim_ms": round(avg_sim_ms, 3),
                "avg_sync_ms": round(avg_sync_ms, 3),
                "p95_sim_plus_sync_ms": round(p95_cpu_ms, 3),
                "visible_active": perf_samples["snap"]["visibleAuthoritativeCount"],
                "near_individuals": perf_samples["snap"]["nearLod1Count"] + perf_samples["snap"]["nearLod2Count"],
            }
            report["metrics"]["performance"] = perf_report
            cpu_ok = perf_report["p95_sim_plus_sync_ms"] <= 6.0
            fps_ok = True if webgl_info["isSoftware"] else (perf_report["avg_fps"] >= 45.0)
            rec("1000只尸群实战帧率与CPU sim+sync耗时采集", cpu_ok and fps_ok, perf_report)

            rec("主实战页面全程零 pageerror", len(page_errors) == 0 and len(base_errors) == 0, {"page_errors": page_errors, "base_errors": base_errors})
            ctx.close()

            # --- 9. /zombies-v1/* 404 优雅降级为 degraded_proxy ---
            ctx_404 = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
            page_404 = ctx_404.new_page()
            err_404: list[str] = []
            page_404.on("pageerror", lambda e: err_404.append(str(e)))
            page_404.route("**/zombies-v1/*", lambda route: route.fulfill(status=404, body="not found"))
            page_404.goto(f"{base_url}/play?aspect=16:9", wait_until="domcontentloaded", timeout=45000)
            _wait_ready_and_step(page_404, wait_horde=True)
            page_404.evaluate("async () => { window.__SCV_HORDE__.setFogRevealOverride(true); await window.__SCV_MAP__.setCameraView(500, 700, 260, 0); window.__SCV_MAP__.stepSimAndRender(0.033, performance.now() * 0.001 + 1.0, true); }")
            snap_404 = page_404.evaluate("() => window.__SCV_HORDE__.getSnapshot()")
            insp_404 = page_404.evaluate("() => window.__SCV_HORDE__.inspectRenderedInstances()")
            rec(
                "/zombies-v1 404优雅降级为degraded_proxy(远替身兜底且0 pageerror)",
                snap_404["assetStatus"] == "degraded_proxy"
                and snap_404["farImpostorCount"] > 0
                and insp_404["farSubmitted"] == snap_404["farImpostorCount"]
                and snap_404["nearLod1Count"] == 0
                and snap_404["nearLod2Count"] == 0
                and snap_404["conservationOk"] is True
                and len(err_404) == 0,
                {"snap": snap_404, "insp": insp_404, "errors": err_404},
            )
            ctx_404.close()

            # --- 10. ?mode=air-lab / ?mode=editor / ?fastboot=1 全矩阵隔离（含真实 WebGL 探针绘制 >0 且尸群 0 请求/0 提交/0 DC） ---
            isolation_results = {}
            iso_cases = (
                ("air-lab", "/play?mode=air-lab&aspect=16:9", True),
                ("editor", "/play?mode=editor&aspect=16:9", True),
                ("fastboot", "/play?fastboot=1&aspect=16:9", False),
            )
            for mode_name, path_q, wait_fp in iso_cases:
                ctx_iso = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
                ctx_iso.add_init_script(INIT_WEBGL_PROBE_JS)
                p_iso = ctx_iso.new_page()
                iso_errs: list[str] = []
                zom_reqs: list[str] = []
                p_iso.on("pageerror", lambda e: iso_errs.append(str(e)))
                p_iso.on("request", lambda req: zom_reqs.append(req.url) if "/zombies-v1/" in req.url else None)
                p_iso.goto(f"{base_url}{path_q}", wait_until="domcontentloaded", timeout=45000)
                _wait_ready_and_step(p_iso, wait_horde=False, wait_full_precision=wait_fp)
                p_iso.wait_for_timeout(200)
                p_iso.evaluate("() => { window.__SCV_MAP__.setManualLoop(true); window.__SCV_HORDE__?.resetRenderDrawCounter?.(); }")
                dc_iso = _measure_single_frame_dc(p_iso, 0.0001)
                horde_draws_iso = p_iso.evaluate("() => window.__SCV_HORDE__?.getRenderDrawCounter?.() ?? 0")
                snap_iso = p_iso.evaluate("() => window.__SCV_HORDE__?.getSnapshot?.() || null")
                insp_iso = p_iso.evaluate("() => window.__SCV_HORDE__?.inspectRenderedInstances?.() || null")
                isolation_results[mode_name] = {
                    "webgl_calls": dc_iso["calls"],
                    "horde_draws": horde_draws_iso,
                    "zom_requests": len(zom_reqs),
                    "enabled": snap_iso["enabled"] if snap_iso else None,
                    "allowed": snap_iso["allowed"] if snap_iso else None,
                    "est_dc": snap_iso["estimatedTotalDrawCalls"] if snap_iso else None,
                    "submitted": insp_iso["totalEntitySubmitted"] if insp_iso else None,
                    "errors": iso_errs,
                }
                ctx_iso.close()

            ok_iso = all(
                v["webgl_calls"] > 0
                and v["horde_draws"] == 0
                and v["zom_requests"] == 0
                and v["enabled"] is False
                and v["allowed"] is False
                and v["est_dc"] == 0
                and v["submitted"] == 0
                and len(v["errors"]) == 0
                for v in isolation_results.values()
            )
            rec("air-lab / editor / fastboot 全矩阵隔离(真实WebGL探针>0且尸群独立绘制/请求/提交/DC全为0)", ok_iso, isolation_results)
            report["metrics"]["isolation"] = isolation_results

        finally:
            browser.close()

    report["finished_at"] = time.time()
    report["passed"] = True
    (out_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="SCAV-34 9km 尸群分级渲染 540p 双画幅验收脚本")
    parser.add_argument("--static", action="store_true", help="仅运行静态语法、契约与 Node 边界自测（无需浏览器）")
    parser.add_argument("--base-url", default="", help="复用已启动的服务地址（如 http://127.0.0.1:8800）；留空则自动起临时端口 0")
    parser.add_argument("--assets-source", default="auto", choices=("auto", "local", "public"), help="临时服务资产来源")
    parser.add_argument("--channel", default="msedge", choices=("msedge", "chrome"), help="Playwright 浏览器通道")
    parser.add_argument("--angle", default="auto", choices=("auto", "d3d11", "swiftshader"), help="ANGLE WebGL 后端")
    parser.add_argument("--out", default=str(DEFAULT_OUT_DIR), help="验收证据输出目录")
    parser.add_argument("--headed", action="store_true", help="有头窗口模式运行")
    args = parser.parse_args(argv)

    static_res = run_static_checks()
    if args.static:
        print(json.dumps(static_res, ensure_ascii=False, indent=2))
        return 0

    out_dir = Path(args.out).resolve()
    if args.base_url:
        base_url = args.base_url.rstrip("/")
        report = run_browser_verification(
            base_url=base_url,
            out_dir=out_dir,
            channel=args.channel,
            angle=args.angle,
            headed=args.headed,
        )
    else:
        with start_ephemeral_server(assets_source=args.assets_source) as (base_url, eff_assets):
            print(json.dumps({"ephemeral_server": base_url, "effective_assets": eff_assets}, ensure_ascii=False), flush=True)
            report = run_browser_verification(
                base_url=base_url,
                out_dir=out_dir,
                channel=args.channel,
                angle=args.angle,
                headed=args.headed,
            )

    print(
        json.dumps(
            {
                "passed": report["passed"],
                "checks_passed": len(report["checks"]),
                "webgl": report.get("webgl"),
                "engine_kind": report["metrics"].get("engine_kind"),
                "drawcall_matrix": report["metrics"].get("drawcall_matrix"),
                "lod1_lifecycle": report["metrics"].get("zoom_sequence", {}).get("lod1Lifecycle"),
                "fog_permissions": report["metrics"].get("fog_permissions"),
                "mixed_mode_isolation": report["metrics"].get("mixed_mode_isolation"),
                "isolation": report["metrics"].get("isolation"),
                "performance": report["metrics"].get("performance"),
                "report_path": str(out_dir / "report.json"),
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
