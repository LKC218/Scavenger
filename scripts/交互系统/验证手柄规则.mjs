/**
 * Scavenger 操作交互系统 —— Tier 1 通用手柄仲裁规则与状态机 Node ESM 单元测试（SCAV-20）。
 */
import assert from 'node:assert/strict';
import {
  GAMEPAD_BUTTON,
  applyStickDeadzone,
  hasGamepadActivity,
  resolveSemanticConfirmCancelIndices,
  resolveR2PhysicalSlotAction,
  createR2ReloadLock,
  createGamepadCombatController,
  computeSonarRadiusPx,
  resolveCancelKeyAction,
  resolveDeployDrawerAction,
} from '../../src/交互系统/手柄控制.mjs';
import { resolveGamepadContextHints } from '../../src/界面规范/交互控件.mjs';
import { createCameraController, ZOOM_PRESET_TIERS } from '../../src/交互系统/镜头控制.mjs';
import { createSelectionAndGroupController } from '../../src/交互系统/选区与编组.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`[PASS] ${name}`);
}

test('1. 径向死区与模拟摇杆比例速度保留（严禁单位化抹平轻推）', () => {
  const dead = applyStickDeadzone(0.08, -0.08, 0.12);
  assert.equal(dead.active, false);
  assert.equal(dead.x, 0);
  assert.equal(dead.y, 0);

  const gentle = applyStickDeadzone(0.35, 0, 0.12);
  const full = applyStickDeadzone(1.0, 0, 0.12);
  assert.equal(gentle.active, true);
  assert.ok(gentle.x > 0.05 && gentle.x < 0.35, `轻推速度应明显低于满推: ${gentle.x}`);
  assert.ok(Math.abs(full.x - 1.0) < 1e-6);

  const diag = applyStickDeadzone(1.0, 1.0, 0.12);
  assert.ok(Math.abs(Math.hypot(diag.x, diag.y) - 1.0) < 1e-6, '对角线幅值应钳位在 1.0');
});

test('2. 语义确认/取消互换与 R2 固定物理四键严格双轨隔离', () => {
  const defPs5 = resolveSemanticConfirmCancelIndices({ gamepadStyle: 'ps5', psConfirmSwap: false });
  assert.equal(defPs5.confirmIndex, GAMEPAD_BUTTON.SOUTH); // ×
  assert.equal(defPs5.cancelIndex, GAMEPAD_BUTTON.EAST); // ○

  const swappedPs5 = resolveSemanticConfirmCancelIndices({ gamepadStyle: 'ps5', psConfirmSwap: true });
  assert.equal(swappedPs5.confirmIndex, GAMEPAD_BUTTON.EAST); // ○ 确认
  assert.equal(swappedPs5.cancelIndex, GAMEPAD_BUTTON.SOUTH); // × 取消

  // Xbox 模式下即使 psConfirmSwap=true 也不翻转
  const xbox = resolveSemanticConfirmCancelIndices({ gamepadStyle: 'xbox', psConfirmSwap: true });
  assert.equal(xbox.confirmIndex, GAMEPAD_BUTTON.SOUTH);
  assert.equal(xbox.cancelIndex, GAMEPAD_BUTTON.EAST);

  // R2 战术命令层始终按物理几何位绑定 △/○/□/×，不受 psConfirmSwap 影响
  assert.deepEqual(resolveR2PhysicalSlotAction(GAMEPAD_BUTTON.NORTH), { kind: 'cmd', index: 0 });
  assert.deepEqual(resolveR2PhysicalSlotAction(GAMEPAD_BUTTON.EAST), { kind: 'cmd', index: 1 });
  assert.deepEqual(resolveR2PhysicalSlotAction(GAMEPAD_BUTTON.WEST), { kind: 'cmd', index: 2 });
  assert.deepEqual(resolveR2PhysicalSlotAction(GAMEPAD_BUTTON.SOUTH), { kind: 'cmd', index: 3 });
  assert.deepEqual(resolveR2PhysicalSlotAction(GAMEPAD_BUTTON.L1), { kind: 'util', index: 0 });
  assert.deepEqual(resolveR2PhysicalSlotAction(GAMEPAD_BUTTON.R1), { kind: 'util', index: 1 });
  assert.deepEqual(resolveR2PhysicalSlotAction(GAMEPAD_BUTTON.DPAD_LEFT), { kind: 'page', dir: -1 });
  assert.deepEqual(resolveR2PhysicalSlotAction(GAMEPAD_BUTTON.DPAD_RIGHT), { kind: 'page', dir: 1 });
});

test('3. R2 释放重装锁（切入瞄准态未归零前绝不误射）', () => {
  const lock = createR2ReloadLock();
  assert.equal(lock.armOnTargetingEnter(0.85), true);
  assert.equal(lock.isLocked(), true);
  assert.equal(lock.update(0.45), true);
  assert.equal(lock.update(0.15), true);
  assert.equal(lock.update(0.11), false);
  assert.equal(lock.isLocked(), false);
  // 再次压下不会重新触发重装锁
  assert.equal(lock.update(0.92), false);
  // 松手状态进入瞄准态不锁定
  assert.equal(lock.armOnTargetingEnter(0.02), false);
  assert.equal(lock.isLocked(), false);
});

test('4. 语义取消键严格分层仲裁（栈空清选，绝不触发暂停）', () => {
  assert.equal(resolveCancelKeyAction({ sonarActive: true, squarePreviewActive: true, selectedCount: 2 }), 'cancel_sonar');
  assert.equal(resolveCancelKeyAction({ squarePreviewActive: true, selectedCount: 2 }), 'cancel_square_preview');
  assert.equal(resolveCancelKeyAction({ hudHidden: true, selectedCount: 2 }), 'restore_hud');
  assert.equal(resolveCancelKeyAction({ poppedCancelLayer: 'deploy-drawer', selectedCount: 2 }), 'popped:deploy-drawer');
  assert.equal(resolveCancelKeyAction({ selectedCount: 2, mode: 'play' }), 'clear_selection');
  assert.equal(resolveCancelKeyAction({ selectedCount: 0, mode: 'play' }), 'noop');
});

test('5. 声呐圈扩张曲线与模态活动防抖阈值', () => {
  assert.equal(computeSonarRadiusPx(0), 32);
  assert.ok(computeSonarRadiusPx(500) > 100 && computeSonarRadiusPx(500) < 160);
  assert.equal(computeSonarRadiusPx(5000), 220);

  assert.equal(hasGamepadActivity({ connected: true, axes: [0.05, -0.05, 0, 0], buttons: [{ pressed: false, value: 0 }] }), false);
  assert.equal(hasGamepadActivity({ connected: true, axes: [0.25, 0, 0, 0], buttons: [{ pressed: false, value: 0 }] }), true);
  assert.equal(hasGamepadActivity({ connected: true, axes: [0, 0, 0, 0], buttons: [{ pressed: true, value: 1 }] }), true);
});

test('6. 镜头比例平移、原地三档缩放（保留焦点与跟随）与触控板跳镜回滚', () => {
  const state = {
    paused: false,
    center: { x: 120, y: 0, z: 240 },
    span: 135,
    angle: 0,
    forcedAspect: 16 / 9,
  };
  const camera = {
    position: { set() {} },
    lookAt() {},
    updateProjectionMatrix() {},
    updateMatrixWorld() {},
  };
  const camCtrl = createCameraController({
    host: { clientWidth: 1208, clientHeight: 680 },
    camera,
    sun: null,
    state,
    support: { heightAt: () => 0 },
    computeHorPlusCameraFrustum: (span, aspect) => ({ halfW: span * aspect * 0.5, halfH: span * 0.5 }),
  });

  // 慢推 vs 快推速度比例保留
  const x0 = camCtrl.camTarget.x;
  camCtrl.panAnalog(0.25, 0, 0.016);
  const dxSlow = camCtrl.camTarget.x - x0;
  const x1 = camCtrl.camTarget.x;
  camCtrl.panAnalog(1.0, 0, 0.016);
  const dxFast = camCtrl.camTarget.x - x1;
  assert.ok(dxSlow > 0 && dxFast > dxSlow * 3.5, `轻推应显著慢于满推: slow=${dxSlow}, fast=${dxFast}`);

  // 持续跟随状态下原地三档缩放（115 ↔ 460 ↔ 9000）不解除跟随，且中近档保留当前焦点
  camCtrl.setFollowUnit('u1', { anchorFn: () => ({ x: 180, y: 0, z: 260, role: 'ground' }) });
  assert.equal(camCtrl.getFollowUnitId(), 'u1');
  const stepOut1 = camCtrl.stepZoomPresetInPlace(1);
  assert.equal(stepOut1.changed, true);
  assert.equal(stepOut1.toSpan, ZOOM_PRESET_TIERS[1]); // 460
  assert.equal(camCtrl.getFollowUnitId(), 'u1');

  const stepOut2 = camCtrl.stepZoomPresetInPlace(1);
  assert.equal(stepOut2.toSpan, ZOOM_PRESET_TIERS[2]); // 9000
  assert.equal(camCtrl.getFollowUnitId(), 'u1');

  const stepIn1 = camCtrl.stepZoomPresetInPlace(-1);
  assert.equal(stepIn1.toSpan, ZOOM_PRESET_TIERS[1]); // 460
  const stepIn2 = camCtrl.stepZoomPresetInPlace(-1);
  assert.equal(stepIn2.toSpan, ZOOM_PRESET_TIERS[0]); // 115

  // 触控板聚焦与按压即刻回滚
  camCtrl.stopFollowing({ notify: false });
  const beforeX = state.center.x;
  const beforeZ = state.center.z;
  camCtrl.focusWorldPoint(900, -500, { recordRollback: true, immediate: true });
  assert.ok(Math.abs(state.center.x - 900) < 1);
  assert.equal(camCtrl.rollbackLastTouchJump(), true);
  assert.ok(Math.abs(state.center.x - beforeX) < 1 && Math.abs(state.center.z - beforeZ) < 1);
  assert.equal(camCtrl.rollbackLastTouchJump(), false);
});

test('7. 声呐圆形刷选、簇内单机循环与编组槽位双击聚焦', () => {
  const units = [
    { id: 'u_m1a2', slug: 'US_M1A2', name: 'M1A2', shortName: 'M1A2', role: 'ground', channel: 'ground', alive: true },
    { id: 'u_bradley', slug: 'US_M2A3', name: 'M2A3', shortName: 'M2A3', role: 'ground', channel: 'ground', alive: true },
    { id: 'u_a10', slug: 'US_A10', name: 'A-10C', shortName: 'A-10C', role: 'fixed_wing', channel: 'plane', alive: true },
  ];
  const projMap = {
    u_m1a2: { visible: true, x: 600, y: 340 },
    u_bradley: { visible: true, x: 630, y: 350 },
    u_a10: { visible: true, x: 980, y: 200 },
  };
  let flyCount = 0;
  const mockAdapter = {
    getUnits: () => units,
    projectUnit: id => projMap[id],
    getUnitFocus: id => ({ x: id === 'u_a10' ? 400 : 10, y: 0, z: 20, role: id === 'u_a10' ? 'fixed_wing' : 'ground' }),
    queryGroundHeight: () => 0,
    pickUnits: () => [],
    pickClusterAt: () => null,
    setSelection: () => {},
    setHoveredUnit: () => {},
    setChannelFilter: () => {},
  };
  const mockCam = {
    camTarget: { span: 135, angle: 0 },
    getFollowUnitId: () => null,
    stopFollowing: () => {},
    flyTo: () => { flyCount += 1; },
  };
  const primaryChanges = [];
  const selCtrl = createSelectionAndGroupController({
    host: null,
    adapter: mockAdapter,
    cameraCtrl: mockCam,
    onPrimarySelection: id => primaryChanges.push(id),
  });

  // 声呐半径 60px 命中地面两车，不命中远处的 A-10C
  const sonarPicked = selCtrl.selectInCircle({ x: 604, y: 340 }, 60);
  assert.deepEqual(sonarPicked, ['u_m1a2', 'u_bradley']);
  assert.deepEqual(primaryChanges, ['u_m1a2']);

  // △ 簇内单机循环
  const cyc1 = selCtrl.cycleClusterOrOverlap({ x: 604, y: 340 }, 60);
  assert.equal(cyc1, 'u_bradley');
  const cyc2 = selCtrl.cycleClusterOrOverlap({ x: 604, y: 340 }, 60);
  assert.equal(cyc2, 'u_m1a2');

  // 编组保存 + 单击召回 + 双击聚焦
  selCtrl.setSelection(['u_m1a2', 'u_bradley']);
  selCtrl.saveControlGroup('1');
  selCtrl.setSelection(['u_a10']);
  const r1 = selCtrl.recallOrFocusGroupSlot('1', { nowMs: 1000 });
  assert.equal(r1.source, 'group');
  assert.equal(r1.focused, false);
  assert.equal(flyCount, 0);
  const r2 = selCtrl.recallOrFocusGroupSlot('1', { nowMs: 1180 });
  assert.equal(r2.focused, true);
  assert.equal(flyCount, 1);
  // 编组保存、同主选的二次聚焦和静默恢复不重复发点选回执。
  selCtrl.setSelection(['u_bradley'], { silent: true });
  selCtrl.setSelection(['u_bradley']);
  assert.deepEqual(primaryChanges, ['u_m1a2', 'u_bradley', 'u_m1a2', 'u_a10', 'u_m1a2']);
});

test('8. 方案 II 部署抽屉 L1/R1 分类切换、□ 地图落点仲裁与底部动态情景提示条规则', () => {
  assert.deepEqual(resolveDeployDrawerAction(GAMEPAD_BUTTON.L1), { kind: 'category', dir: -1 });
  assert.deepEqual(resolveDeployDrawerAction(GAMEPAD_BUTTON.R1), { kind: 'category', dir: 1 });
  assert.deepEqual(resolveDeployDrawerAction(GAMEPAD_BUTTON.WEST), { kind: 'pick_drop' });
  assert.deepEqual(resolveDeployDrawerAction(GAMEPAD_BUTTON.SOUTH, { confirmIndex: GAMEPAD_BUTTON.SOUTH, cancelIndex: GAMEPAD_BUTTON.EAST }), { kind: 'confirm' });
  assert.deepEqual(resolveDeployDrawerAction(GAMEPAD_BUTTON.EAST, { confirmIndex: GAMEPAD_BUTTON.SOUTH, cancelIndex: GAMEPAD_BUTTON.EAST }), { kind: 'cancel' });

  // 底部情景提示条覆盖全部关键子状态
  const playHints = resolveGamepadContextHints({ mode: 'play', selectedCount: 1, channel: 'plane', style: 'ps5', psConfirmSwap: false });
  assert.equal(playHints.modeTag, '单个单位');
  assert.equal(playHints.tone, 'plane');
  assert.ok(playHints.items.some(it => it.keys.includes('r2')));

  const r2Hints = resolveGamepadContextHints({ mode: 'play', selectedCount: 1, r2LayerHeld: true, style: 'ps5', psConfirmSwap: true });
  assert.equal(r2Hints.modeTag, 'R2 指令菜单');
  assert.equal(r2Hints.psConfirmSwap, true);
  assert.deepEqual(r2Hints.items[0].keys, ['face_north', 'face_east', 'face_west', 'face_south']);

  const strafeHints = resolveGamepadContextHints({ mode: 'targeting', airInputMode: 'drag_line', selectedCount: 1 });
  assert.equal(strafeHints.modeTag, '拖线扫射');
  assert.equal(strafeHints.tone, 'plane');

  const line = resolveGamepadContextHints({ mode: 'targeting', airInputMode: 'drag_line', airAction: 'bomb' });
  assert.equal(line.modeTag, '拖线布弹');
  assert.match(line.items[1].label, /单投/);
  const rocket = resolveGamepadContextHints({ mode: 'targeting', airInputMode: 'drag_line', airAction: 'rocket' });
  assert.equal(rocket.modeTag, '火箭覆盖');

  for (const [airInputMode, airSalvoCount, hint] of [
    ['side_hold', 3, '轻按点射 · 按住连射'], ['side_hold', 1, '轻按单发 · 按住连射'],
    ['side_point', 1, '单发 · 独立装填'], ['recon_sweep', 0, '拖线 · 松开提交'],
  ]) {
    const ctx = resolveGamepadContextHints({ mode: 'targeting', airInputMode, airSalvoCount });
    assert.equal(ctx.items[1].label, hint);
    assert.equal(ctx.items.some(i => i.keys.includes('l2')), airInputMode !== 'recon_sweep');
  }

  const recon = resolveGamepadContextHints({ mode: 'targeting', airInputMode: 'recon_point', selectedCount: 1 });
  assert.equal(recon.modeTag, '观察区');
  assert.deepEqual(recon.items[1].keys, ['confirm', 'r2']);
  assert.doesNotMatch(JSON.stringify(recon.items), /射程|投弹|发射/);

  const multiDropHints = resolveGamepadContextHints({ mode: 'targeting', airInputMode: 'multi_point', pendingDrops: 2 });
  assert.equal(multiDropHints.modeTag, '多点投弹 (2)');
  assert.equal(multiDropHints.items.find(item => item.keys.includes('face_north')).label, '提交计划');
  assert.equal(multiDropHints.items.find(item => item.keys.includes('l2')).label, '追加');

  const drawerHints = resolveGamepadContextHints({ deployDrawerOpen: true, style: 'xbox' });
  assert.equal(drawerHints.modeTag, '部署抽屉');
  assert.equal(drawerHints.style, 'xbox');
  assert.ok(drawerHints.items.some(it => it.keys.includes('l1') && it.keys.includes('r1')));
  assert.ok(drawerHints.items.some(it => it.keys.includes('face_west')));

  const idleHints = resolveGamepadContextHints({ mode: 'play', selectedCount: 0 });
  assert.equal(idleHints.modeTag, '战场待命');
});

test('9. 固定翼拖线换弹种等回弹，取消不补发，选点、拒收和接单反馈分离', () => {
  const { R2, L2, NORTH, EAST } = GAMEPAD_BUTTON;
  const pad = { id: 'DualSense', connected: true, axes: [0, 0, 0, 0] };
  const draft = [], orders = [], feedback = [];
  let spec = { inputMode: 'drag_line', actionCmd: 'bomb' };
  let cancelled = 0, accepts = false;
  const controller = createGamepadCombatController({
    state: {},
    inputModeCtrl: { getState: () => ({ mode: 'gamepad', style: 'ps5' }) },
    adapter: { queryGroundAt: (x, z) => ({ point: { x, z } }) },
    arbiter: { getMode: () => 'targeting' },
    getActiveAirStrikeSpec: () => spec,
    getPendingDropPoints: () => draft,
    pushMultiDropPoint: point => { draft.push(point); return true; },
    commitPendingMultiDrop: () => accepts,
    issueAirDragLineStrike: (w, start, end, opts) => {
      orders.push({ weapon: w.actionCmd, append: opts.queue });
      return { ok: accepts };
    },
    popCancelStack: () => { cancelled++; },
    emitHapticEvent: event => feedback.push(event.type),
  });
  function press(...held) {
    pad.buttons = Array.from({ length: 18 }, (_, i) => ({ pressed: held.includes(i) }));
    controller.step(16);
  }
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { getGamepads: () => [pad] } });
  try {
    press(R2); press(); // 选武器时扳机仍在按下
    press(R2);
    spec = { inputMode: 'drag_line', actionCmd: 'strafe' };
    press(R2); press(); // 另一输入设备在拖线期间切换武器
    press(R2); press(EAST); press();
    assert.equal(cancelled, 1);
    assert.deepEqual(orders, []);
    press(L2, R2); press();
    assert.deepEqual(orders, [{ weapon: 'strafe', append: true }]);
    spec = { inputMode: 'multi_point', actionCmd: 'bomb' };
    press(); press(R2); press(); press(NORTH); press();
    accepts = true;
    press(NORTH); press();
    assert.deepEqual(feedback, ['command_reject', 'tick', 'command_reject', 'command_commit']);
  } finally {
    controller.dispose();
    if (prior) Object.defineProperty(globalThis, 'navigator', prior);
    else delete globalThis.navigator;
  }
});

console.log(`\n[OK] 手柄操作交互规则单测全部通过（${passed}/${passed}）`);
