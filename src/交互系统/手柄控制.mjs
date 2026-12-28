/**
 * Scavenger 操作交互系统 —— Tier 1 通用标准手柄核心控制器（无冲突完整闭环）与纯仲裁规则导出。
 * 约束：
 * - 纯规则函数无 DOM 顶层依赖，供 Node ESM 单测与浏览器实战共用；
 * - 语义确认/取消（×/○ 互换）与 R2 右下 2×2 物理固定四键（△/○/□/×）严格双轨隔离；
 * - 瞄准态启用 R2 释放重装锁（需回弹 < 0.12 才接受首次扣动），防切入误射；
 * - 日常点选/下令/焦点移动全程零 UI 提示音；
 * - 当 WebHID (SCAV-22) 接管时静默标准 vibrationActuator 震动通道，避免双通道覆写。
 */

import { COMMAND_KEYS, INTERACTION_MODES } from './契约与仲裁.mjs';
import { evaluateRangeState } from '../程序化地图/三维战术标绘.mjs';
import {
  loadUiPrefs,
  createFocusNavigator,
} from '../界面规范/交互控件.mjs';

export function detectGamepadStyleFromId(id = '') {
  const s = String(id || '').toLowerCase();
  if (s.includes('xbox') || s.includes('xinput') || s.includes('045e')) return 'xbox';
  return 'ps5';
}

export const GAMEPAD_BUTTON = Object.freeze({
  SOUTH: 0, // × / A
  EAST: 1, // ○ / B
  WEST: 2, // □ / X
  NORTH: 3, // △ / Y
  L1: 4,
  R1: 5,
  L2: 6,
  R2: 7,
  CREATE: 8, // Create / Share / View
  OPTIONS: 9, // Options / Menu
  L3: 10,
  R3: 11,
  DPAD_UP: 12,
  DPAD_DOWN: 13,
  DPAD_LEFT: 14,
  DPAD_RIGHT: 15,
  HOME: 16,
  TOUCHPAD: 17,
});

export const GAMEPAD_DEADZONE = 0.12;
export const R2_RELOAD_RELEASE_THRESHOLD = 0.12;
export const R2_LAYER_ENGAGE_THRESHOLD = 0.35;
export const R2_LAYER_RELEASE_THRESHOLD = 0.18;
export const R2_HALF_PULL_MIN = 0.22;
export const R2_FULL_PULL_THRESHOLD = 0.72;
export const R2_TRIGGER_EDGE_THRESHOLD = 0.62;
export const L2_QUEUE_THRESHOLD = 0.35;

/**
 * 径向死区 + 柔顺响应曲线（保留轻推比例速度，严禁单位化抹平慢推手感）。
 */
export function applyStickDeadzone(rawX, rawY, deadzone = GAMEPAD_DEADZONE) {
  const x = Number(rawX) || 0;
  const y = Number(rawY) || 0;
  const mag = Math.hypot(x, y);
  if (mag <= deadzone) {
    return { x: 0, y: 0, magnitude: 0, active: false };
  }
  const clamped = Math.min(1, mag);
  const norm = (clamped - deadzone) / (1 - deadzone);
  const curved = Math.pow(norm, 1.32);
  const scale = curved / mag;
  return {
    x: x * scale,
    y: y * scale,
    magnitude: curved,
    active: true,
  };
}

/**
 * 判断手柄帧快照是否超过唤醒阈值（摇杆 > 12% 或任意有效按键/扳机动作）。
 */
export function hasGamepadActivity(pad, deadzone = GAMEPAD_DEADZONE) {
  if (!pad || !pad.connected) return false;
  const axes = pad.axes || [];
  if (Math.hypot(axes[0] || 0, axes[1] || 0) > deadzone) return true;
  if (Math.hypot(axes[2] || 0, axes[3] || 0) > deadzone) return true;
  const btns = pad.buttons || [];
  for (let i = 0; i < Math.min(18, btns.length); i += 1) {
    const b = btns[i];
    if (!b) continue;
    if (b.pressed || (Number(b.value) || 0) > 0.15) return true;
  }
  return false;
}

/**
 * 解析语义确认 / 取消物理键索引：仅在 PS5 模式且开启 psConfirmSwap 时互换 ×(0) 与 ○(1)。
 */
export function resolveSemanticConfirmCancelIndices({ gamepadStyle = 'ps5', psConfirmSwap = false } = {}) {
  const swapped = gamepadStyle === 'ps5' && Boolean(psConfirmSwap);
  return {
    confirmIndex: swapped ? GAMEPAD_BUTTON.EAST : GAMEPAD_BUTTON.SOUTH,
    cancelIndex: swapped ? GAMEPAD_BUTTON.SOUTH : GAMEPAD_BUTTON.EAST,
    swapped,
  };
}

/**
 * 解析 R2 战术指令层固定物理槽位映射（严禁受 psConfirmSwap 影响）：
 * - 物理 △(3) -> 槽位 0；物理 ○(1) -> 槽位 1；物理 □(2) -> 槽位 2；物理 ×(0) -> 槽位 3；
 * - 物理 L1(4) -> 辅助槽 0；物理 R1(5) -> 辅助槽 1；
 * - 物理 D-pad Left(14) / Right(15) -> 切换攻击/机动页。
 */
export function resolveR2PhysicalSlotAction(buttonIndex) {
  if (buttonIndex === GAMEPAD_BUTTON.NORTH) return { kind: 'cmd', index: 0 };
  if (buttonIndex === GAMEPAD_BUTTON.EAST) return { kind: 'cmd', index: 1 };
  if (buttonIndex === GAMEPAD_BUTTON.WEST) return { kind: 'cmd', index: 2 };
  if (buttonIndex === GAMEPAD_BUTTON.SOUTH) return { kind: 'cmd', index: 3 };
  if (buttonIndex === GAMEPAD_BUTTON.L1) return { kind: 'util', index: 0 };
  if (buttonIndex === GAMEPAD_BUTTON.R1) return { kind: 'util', index: 1 };
  if (buttonIndex === GAMEPAD_BUTTON.DPAD_LEFT) return { kind: 'page', dir: -1 };
  if (buttonIndex === GAMEPAD_BUTTON.DPAD_RIGHT) return { kind: 'page', dir: 1 };
  return null;
}

/**
 * R2 瞄准释放重装锁纯状态机：
 * 切入瞄准态时若 R2 尚未回弹（>= 0.12），必须先完全松手至 < 0.12 才允许触发首次开火/钉选。
 */
export function createR2ReloadLock() {
  let locked = false;
  return {
    armOnTargetingEnter(currentR2Value) {
      locked = (Number(currentR2Value) || 0) >= R2_RELOAD_RELEASE_THRESHOLD;
      return locked;
    },
    update(currentR2Value) {
      if (locked && (Number(currentR2Value) || 0) < R2_RELOAD_RELEASE_THRESHOLD) {
        locked = false;
      }
      return locked;
    },
    reset() {
      locked = false;
    },
    isLocked() {
      return locked;
    },
  };
}

/**
 * 纯规则：声呐圈半径随按住时长扩张曲线（起点 32px，上限 220px）。
 */
export function computeSonarRadiusPx(heldMs, { minRadiusPx = 32, maxRadiusPx = 220, speedPxPerSec = 195 } = {}) {
  const sec = Math.max(0, (Number(heldMs) || 0) / 1000);
  return Math.min(maxRadiusPx, minRadiusPx + sec * speedPxPerSec);
}

/**
 * 纯规则：语义取消键在战场态的严格分级仲裁（严禁落到暂停菜单）。
 */
export function resolveCancelKeyAction({
  sonarActive = false,
  squarePreviewActive = false,
  hudHidden = false,
  poppedCancelLayer = null,
  selectedCount = 0,
  mode = INTERACTION_MODES.PLAY,
} = {}) {
  if (sonarActive) return 'cancel_sonar';
  if (squarePreviewActive) return 'cancel_square_preview';
  if (hudHidden) return 'restore_hud';
  if (poppedCancelLayer) return `popped:${poppedCancelLayer}`;
  if (mode === INTERACTION_MODES.PLAY && selectedCount > 0) return 'clear_selection';
  return 'noop';
}

/**
 * 纯规则：部署抽屉手柄专属快捷键仲裁（L1/R1 切兵种页签，物理 □ 进入地图落点部署）。
 */
export function resolveDeployDrawerAction(buttonIndex, { confirmIndex = GAMEPAD_BUTTON.SOUTH, cancelIndex = GAMEPAD_BUTTON.EAST } = {}) {
  if (buttonIndex === GAMEPAD_BUTTON.L1) return { kind: 'category', dir: -1 };
  if (buttonIndex === GAMEPAD_BUTTON.R1) return { kind: 'category', dir: 1 };
  if (buttonIndex === confirmIndex) return { kind: 'confirm' };
  if (buttonIndex === cancelIndex) return { kind: 'cancel' };
  if (buttonIndex === GAMEPAD_BUTTON.WEST) return { kind: 'pick_drop' };
  return null;
}

function readButtonPressed(pad, idx, threshold = 0.5) {
  const b = pad?.buttons?.[idx];
  if (!b) return false;
  return Boolean(b.pressed || (Number(b.value) || 0) >= threshold);
}

function readButtonValue(pad, idx) {
  const b = pad?.buttons?.[idx];
  if (!b) return 0;
  const v = Number(b.value);
  if (Number.isFinite(v)) return v;
  return b.pressed ? 1 : 0;
}

function pickPrimaryGamepad() {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
  let pads = [];
  try {
    pads = Array.from(navigator.getGamepads() || []);
  } catch {
    return null;
  }
  const connected = pads.filter(p => p && p.connected);
  if (!connected.length) return null;
  const dualsense = connected.find(p => /dualsense|054c|0ce6|0df2|wireless controller/i.test(String(p.id || '')));
  return dualsense || connected[0];
}

/**
 * 创建 /play 实战场景 Tier 1 通用标准手柄控制器。
 */
export function createGamepadCombatController({
  host,
  state,
  adapter,
  cameraCtrl,
  selectionCtrl,
  overlayLayer,
  arbiter,
  inputModeCtrl = null,
  hudBridge = {},
  popCancelStack = null,
  commitMoveCommand = null,
  cancelSelectedUnits = null,
  commitPendingMultiDrop = null,
  syncShiftHeld = null,
  getActiveAirStrikeSpec = () => null,
  getPendingDropPoints = () => [],
  pushMultiDropPoint = null,
  issueGroundAttackAt = null,
  issueAirPointStrikeAt = null,
  issueAirDragLineStrike = null,
  deployAtWorld = null,
  emitHapticEvent = null,
  onFirstGamepadGesture = null,
} = {}) {
  let prefs = loadUiPrefs();
  let webHidActive = false;
  let firstGestureUnlocked = false;
  let r2LayerHeld = false;
  let activeGroupSlot = 0; // 0 表示未显式选中 1~6 槽
  let lastGamepadId = '';
  let lastGamepadStyle = 'ps5';
  let lastConnected = false;

  // 陀螺仪微调偏置（由 SCAV-22 驱动，退出瞄准态自动归零）
  let aimReticleOffsetPx = { x: 0, y: 0 };

  // 瞄准/部署期间自动暂停并恢复持续跟随
  let pausedFollowUnitId = null;
  let prevArbiterMode = arbiter?.getMode?.() || INTERACTION_MODES.PLAY;
  let prevTargetSpec = null;
  let deployOriginWasDrawer = false;

  const r2ReloadLock = createR2ReloadLock();
  let r2PrevPressed = false;
  let r2DragLine = null; // { startWorld, endWorld, spec, append }

  // 按键历史与长按/双击状态
  const prevBtns = new Array(18).fill(false);
  const btnDownAt = new Array(18).fill(0);
  const btnLongConsumed = new Array(18).fill(false);

  let lastL3ClickAt = 0;
  let sonarState = { active: false, startedAt: 0, radiusPx: 0, hitIds: [], cancelled: false };
  let squareMove = null; // { anchorWorld, startedAt, previewActive, lastFacing, orbitRadius, cancelled }
  let shoulderCombo = { active: false, startedAt: 0, wheelOpened: false, consumedSingle: false };
  let lastMagnetUnitId = null;
  let lastMagnetClusterId = null;

  // 覆盖层共享二维焦点导航器（零 UI 提示音）
  const overlayFocusNav = createFocusNavigator({
    getRoot: () => getActiveOverlayContainer(),
    onCancel: () => {
      popCancelStack?.();
    },
  });
  let navRepeatAt = 0;
  let navLastDir = '';

  const onPrefsChange = () => {
    prefs = loadUiPrefs();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('scv-ui-prefs-change', onPrefsChange);
    window.addEventListener('storage', onPrefsChange);
  }

  function isGamepadMode() {
    return (inputModeCtrl?.getState?.()?.mode || 'kbm') === 'gamepad';
  }

  function getGamepadStyle() {
    return inputModeCtrl?.getState?.()?.style || lastGamepadStyle || 'ps5';
  }

  function getReticleLocalPt() {
    const w = Math.max(1, Number(host?.clientWidth) || 1208);
    const h = Math.max(1, Number(host?.clientHeight) || 680);
    const inTargeting = arbiter?.getMode?.() === INTERACTION_MODES.TARGETING;
    const ox = inTargeting ? aimReticleOffsetPx.x : 0;
    const oy = inTargeting ? aimReticleOffsetPx.y : 0;
    return {
      x: Math.max(16, Math.min(w - 16, w * 0.5 + ox)),
      y: Math.max(16, Math.min(h - 16, h * 0.5 + oy)),
    };
  }

  function triggerStandardRumble(strong = 0.25, weak = 0.15, durationMs = 70) {
    // 铁律：当 WebHID 驱动接管输出时静默标准震动，杜绝双路覆写
    if (webHidActive) return false;
    const scale = Number(prefs.dualsenseHapticIntensity);
    const k = Number.isFinite(scale) ? Math.max(0, Math.min(1, scale)) : 0.7;
    if (k <= 0.01) return false;
    const pad = pickPrimaryGamepad();
    const act = pad?.vibrationActuator;
    if (!act || typeof act.playEffect !== 'function') return false;
    try {
      act.playEffect('dual-rumble', {
        startDelay: 0,
        duration: Math.max(18, Math.round(durationMs)),
        strongMagnitude: Math.max(0, Math.min(1, strong * k)),
        weakMagnitude: Math.max(0, Math.min(1, weak * k)),
      });
      return true;
    } catch {
      return false;
    }
  }

  function notifyHaptic(type, payload = {}) {
    emitHapticEvent?.({ type, atMs: performance.now(), ...payload });
    if (!webHidActive) {
      if (type === 'magnet_snap') triggerStandardRumble(0.05, 0.16, 28);
      else if (type === 'zoom_tier_step') triggerStandardRumble(0.08, 0.20, 40);
      else if (type === 'command_commit') triggerStandardRumble(0.14, 0.22, 55);
      else if (type === 'command_reject') triggerStandardRumble(0.32, 0.18, 95);
      else if (type === 'air_explosion') triggerStandardRumble(0.55, 0.35, 160);
      else if (type === 'air_cannon_burst') triggerStandardRumble(0.28, 0.38, 90);
      else if (type === 'air_flare') triggerStandardRumble(0.12, 0.28, 65);
    }
  }

  function getActiveOverlayContainer() {
    if (typeof document === 'undefined') return null;
    const openSelect = document.querySelector('.ui-select.is-open');
    if (openSelect) return openSelect;
    const pauseEl = document.getElementById('pause-overlay');
    if (pauseEl && !pauseEl.hidden) return pauseEl;
    const deployEl = document.getElementById('deploy-drawer');
    if (deployEl && !deployEl.hidden) return deployEl;
    const editorEl = document.getElementById('editor-drawer');
    if (editorEl && !editorEl.hidden) return editorEl;
    const detailEl = document.getElementById('unit-detail-card');
    if (detailEl && !detailEl.hidden) return detailEl;
    const popoverEl = document.getElementById('hud-deck-popover');
    if (popoverEl && !popoverEl.hidden) return popoverEl;
    return null;
  }

  function collectOverlayFocusItems(container) {
    if (!container) return [];
    if (container.classList.contains('ui-select') && container.classList.contains('is-open')) {
      return [...container.querySelectorAll('.ui-select-option')].filter(el => !el.disabled && !el.hidden);
    }
    const sel = 'button:not(:disabled), a[href], input[type="range"]:not(:disabled), .ui-select-trigger:not(:disabled)';
    return [...container.querySelectorAll(sel)].filter(el => {
      if (el.hidden || el.closest('[hidden]')) return false;
      const r = el.getBoundingClientRect?.();
      return Boolean(r && r.width > 0 && r.height > 0);
    });
  }

  function clearR2CommandLayer() {
    if (r2LayerHeld) {
      r2LayerHeld = false;
      hudBridge.setR2CommandLayer?.(false);
    }
  }

  function clearTransientGamepadStates() {
    sonarState = { active: false, startedAt: 0, radiusPx: 0, hitIds: [], cancelled: false };
    if (squareMove) {
      squareMove = null;
      overlayLayer?.clearPreview?.();
    }
    if (r2DragLine) {
      r2ReloadLock.armOnTargetingEnter(readButtonValue(pickPrimaryGamepad(), GAMEPAD_BUTTON.R2));
      r2DragLine = null;
      const spec = getActiveAirStrikeSpec();
      if (spec) {
        overlayLayer?.setAirStrikePreview?.({
          spec,
          startPos: null,
          endPos: null,
          hoverPos: null,
          dropPoints: getPendingDropPoints(),
        });
      }
    }
    clearR2CommandLayer();
  }

  function handleModeTransition(curMode) {
    // 同一瞄准态中切换挂载也要等扳机回弹，防止松手时误投新武器。
    const spec = curMode === INTERACTION_MODES.TARGETING ? getActiveAirStrikeSpec() : null;
    if (curMode === prevArbiterMode && spec === prevTargetSpec) return;
    prevTargetSpec = spec;
    r2DragLine = null;
    const enteringPrecision = (curMode === INTERACTION_MODES.TARGETING || curMode === INTERACTION_MODES.DEPLOY);
    const leavingPrecision = (prevArbiterMode === INTERACTION_MODES.TARGETING || prevArbiterMode === INTERACTION_MODES.DEPLOY) && !enteringPrecision;

    if (enteringPrecision) {
      clearR2CommandLayer();
      const pad = pickPrimaryGamepad();
      const curR2 = readButtonValue(pad, GAMEPAD_BUTTON.R2);
      r2ReloadLock.armOnTargetingEnter(curR2);
      r2PrevPressed = curR2 >= R2_TRIGGER_EDGE_THRESHOLD;
      if (curMode === INTERACTION_MODES.DEPLOY) {
        deployOriginWasDrawer = Boolean(state?.deployOpen);
      }
      // 瞄准/部署期间自动暂停持续跟随，避免镜头拉扯准星
      const followId = cameraCtrl?.getFollowUnitId?.();
      if (followId && !pausedFollowUnitId) {
        pausedFollowUnitId = followId;
        cameraCtrl.stopFollowing({ notify: false });
      }
    }

    if (leavingPrecision) {
      r2ReloadLock.reset();
      aimReticleOffsetPx = { x: 0, y: 0 };
      if (pausedFollowUnitId) {
        const restoreId = pausedFollowUnitId;
        pausedFollowUnitId = null;
        const stillAlive = adapter?.getUnits?.()?.some(u => u.id === restoreId);
        if (stillAlive && selectionCtrl?.isFollowModeActive?.()) {
          cameraCtrl?.setFollowUnit?.(restoreId, {
            anchorFn: id => adapter?.getUnitFocus?.(id) || null,
            notify: true,
          });
        }
      }
    }

    prevArbiterMode = curMode;
  }

  function updateSquareMovePreview(reticlePt, appendFlag) {
    if (!squareMove) return;
    const ids = selectionCtrl.getSelectedIds();
    if (!ids.length) return;
    const endRes = adapter.queryGroundAt(reticlePt.x, reticlePt.y);
    const endPt = endRes?.point;
    const selUnits = adapter.getUnits().filter(u => ids.includes(u.id));
    const onlyFixedWings = selUnits.length > 0 && selUnits.every(u => u.role === 'fixed_wing');
    const distW = endPt ? Math.hypot(endPt.x - squareMove.anchorWorld.x, endPt.z - squareMove.anchorWorld.z) : 0;

    let cmd = { type: 'move', point: { ...squareMove.anchorWorld } };
    if (onlyFixedWings && endPt && distW > 18) {
      const range = selUnits[0].orbitRadiusRange || [100, 350];
      cmd.orbitRadius = Math.max(range[0], Math.min(range[1], Math.round(distW)));
    } else if (endPt && distW > 2.0) {
      cmd.facing = Math.atan2(endPt.x - squareMove.anchorWorld.x, endPt.z - squareMove.anchorWorld.z);
    }
    squareMove.lastCmd = cmd;
    const rows = adapter.planCommand(ids, cmd, appendFlag);
    squareMove.lastRows = rows;
    overlayLayer?.setPreview?.(rows, { append: appendFlag, command: cmd });
  }

  function computeTargetingRangeHighlight(reticleWorld, r2Val) {
    if (arbiter?.getMode?.() !== INTERACTION_MODES.TARGETING || !reticleWorld) return null;
    const spec = getActiveAirStrikeSpec();
    if (!spec || spec.inputMode !== 'point_target' || spec.actionCmd === 'recon') return null;
    if (r2Val < R2_HALF_PULL_MIN) return null;
    const selIds = selectionCtrl.getSelectedIds();
    const plane = adapter.getUnits().find(u => selIds.includes(u.id) && u.role === 'fixed_wing');
    if (!plane) return null;
    const pos = adapter.getUnitFocus(plane.id);
    if (!pos) return null;
    const distM = Math.hypot(reticleWorld.x - pos.x, reticleWorld.z - pos.z);
    const rEval = evaluateRangeState(distM, Number(spec.minRangeM) || 0, Number(spec.maxRangeM) || 420);
    return { active: true, state: rEval.state, distM };
  }

  function stepOverlayFocus(pad, dtSec, nowMs, confirmIdx, cancelIdx, overlayContainer = null) {
    if (!overlayFocusNav.isActive()) {
      overlayFocusNav.setActive(true);
    }
    const ls = applyStickDeadzone(pad.axes?.[0] || 0, pad.axes?.[1] || 0, 0.25);
    let dir = '';
    if (readButtonPressed(pad, GAMEPAD_BUTTON.DPAD_UP) || (ls.active && ls.y < -0.45 && Math.abs(ls.y) >= Math.abs(ls.x))) dir = 'up';
    else if (readButtonPressed(pad, GAMEPAD_BUTTON.DPAD_DOWN) || (ls.active && ls.y > 0.45 && Math.abs(ls.y) >= Math.abs(ls.x))) dir = 'down';
    else if (readButtonPressed(pad, GAMEPAD_BUTTON.DPAD_LEFT) || (ls.active && ls.x < -0.45 && Math.abs(ls.x) > Math.abs(ls.y))) dir = 'left';
    else if (readButtonPressed(pad, GAMEPAD_BUTTON.DPAD_RIGHT) || (ls.active && ls.x > 0.45 && Math.abs(ls.x) > Math.abs(ls.y))) dir = 'right';

    if (dir) {
      if (dir !== navLastDir || nowMs >= navRepeatAt) {
        overlayFocusNav.move(dir);
        navRepeatAt = nowMs + (dir !== navLastDir ? 260 : 120);
        navLastDir = dir;
      }
    } else {
      navLastDir = '';
    }

    const confirmDown = readButtonPressed(pad, confirmIdx);
    const cancelDown = readButtonPressed(pad, cancelIdx);
    const optionsDown = readButtonPressed(pad, GAMEPAD_BUTTON.OPTIONS);
    const createDown = readButtonPressed(pad, GAMEPAD_BUTTON.CREATE);

    if (overlayContainer?.id === 'deploy-drawer') {
      const l1Down = readButtonPressed(pad, GAMEPAD_BUTTON.L1);
      const r1Down = readButtonPressed(pad, GAMEPAD_BUTTON.R1);
      const westDown = readButtonPressed(pad, GAMEPAD_BUTTON.WEST);
      if (l1Down && !prevBtns[GAMEPAD_BUTTON.L1]) {
        hudBridge.cycleDeployCategory?.(-1);
        overlayFocusNav.ensureFocus();
      } else if (r1Down && !prevBtns[GAMEPAD_BUTTON.R1]) {
        hudBridge.cycleDeployCategory?.(1);
        overlayFocusNav.ensureFocus();
      } else if (westDown && !prevBtns[GAMEPAD_BUTTON.WEST] && GAMEPAD_BUTTON.WEST !== confirmIdx && GAMEPAD_BUTTON.WEST !== cancelIdx) {
        const focused = overlayFocusNav.getFocused();
        const itemRow = focused?.closest?.('.scv-deploy-item');
        const pickBtn = itemRow?.querySelector?.('.scv-deploy-pick-btn:not(:disabled)');
        if (pickBtn) pickBtn.click();
      }
    }

    if (confirmDown && !prevBtns[confirmIdx]) {
      overlayFocusNav.confirm();
    }
    if (cancelDown && !prevBtns[cancelIdx]) {
      overlayFocusNav.cancel();
    }
    if (optionsDown && !prevBtns[GAMEPAD_BUTTON.OPTIONS]) {
      hudBridge.setPaused?.(!state?.paused);
    }
    if (createDown && !prevBtns[GAMEPAD_BUTTON.CREATE] && state?.deployOpen) {
      hudBridge.setDeployDrawerOpen?.(false);
    }
  }

  function step(dtMs, nowMs = performance.now()) {
    const dtSec = Math.min(0.05, Math.max(0.001, (Number(dtMs) || 16) * 0.001));
    const curMode = arbiter?.getMode?.() || INTERACTION_MODES.PLAY;
    handleModeTransition(curMode);

    const pad = pickPrimaryGamepad();
    if (!pad || !pad.connected) {
      hudBridge.gunship?.gamepad(null);
      if (lastConnected) {
        if (isGamepadMode()) syncShiftHeld?.(false);
        lastConnected = false;
        clearTransientGamepadStates();
        overlayFocusNav.setActive(false);
        overlayLayer?.setGamepadOverlay?.({ visible: false });
      }
      return;
    }
    lastConnected = true;
    if (pad.id !== lastGamepadId) {
      lastGamepadId = String(pad.id || '');
      lastGamepadStyle = detectGamepadStyleFromId(lastGamepadId);
    }

    // 检查模态防抖唤醒
    if (hasGamepadActivity(pad, GAMEPAD_DEADZONE)) {
      inputModeCtrl?.setDetectedMode?.('gamepad', lastGamepadStyle);
      if (!firstGestureUnlocked) {
        const anyBtn = Array.from({ length: 16 }, (_, i) => readButtonPressed(pad, i)).some(Boolean);
        if (anyBtn) {
          firstGestureUnlocked = true;
          onFirstGamepadGesture?.();
        }
      }
    }

    if (!isGamepadMode()) {
      r2DragLine = null;
      overlayFocusNav.setActive(false);
      clearR2CommandLayer();
      overlayLayer?.setGamepadOverlay?.({ visible: false });
      for (let i = 0; i < 18; i += 1) prevBtns[i] = readButtonPressed(pad, i);
      return;
    }

    const gpStyle = getGamepadStyle();
    const { confirmIndex, cancelIndex } = resolveSemanticConfirmCancelIndices({
      gamepadStyle: gpStyle,
      psConfirmSwap: Boolean(prefs.psConfirmSwap),
    });

    // 若有覆盖层展开（暂停菜单/部署抽屉/详情卡/编辑抽屉/下拉框/单机浮卡），接管共享二维焦点导航
    const overlayContainer = getActiveOverlayContainer();
    if (overlayContainer) {
      if (r2DragLine) clearTransientGamepadStates();
      clearR2CommandLayer();
      overlayLayer?.setGamepadOverlay?.({ visible: false });
      const edge = i => readButtonPressed(pad, i) && !prevBtns[i];
      if (!hudBridge.handleSettingsPad?.(pad, edge, confirmIndex, cancelIndex)) {
        stepOverlayFocus(pad, dtSec, nowMs, confirmIndex, cancelIndex, overlayContainer);
      } else if (edge(GAMEPAD_BUTTON.OPTIONS)) {
        hudBridge.setPaused?.(false);
      }
      for (let i = 0; i < 18; i += 1) prevBtns[i] = readButtonPressed(pad, i);
      return;
    }
    overlayFocusNav.setActive(false);

    if (hudBridge.gunship?.gamepad(pad, dtSec, confirmIndex, cancelIndex)) {
      clearR2CommandLayer();
      overlayLayer?.setGamepadOverlay?.({ visible: false });
      for (let i = 0; i < 18; i++) prevBtns[i] = readButtonPressed(pad, i);
      return;
    }
    // 读取常用摇杆与扳机
    const ls = applyStickDeadzone(pad.axes?.[0] || 0, pad.axes?.[1] || 0, GAMEPAD_DEADZONE);
    const rs = applyStickDeadzone(pad.axes?.[2] || 0, pad.axes?.[3] || 0, GAMEPAD_DEADZONE);
    const l2Val = readButtonValue(pad, GAMEPAD_BUTTON[COMMAND_KEYS.support]);
    const r2Val = readButtonValue(pad, GAMEPAD_BUTTON.R2);
    const l2Held = l2Val >= L2_QUEUE_THRESHOLD;
    syncShiftHeld?.(l2Held);

    const isJustPressed = idx => readButtonPressed(pad, idx) && !prevBtns[idx];
    const isJustReleased = idx => !readButtonPressed(pad, idx) && prevBtns[idx];
    const isHeld = idx => readButtonPressed(pad, idx);

    for (let i = 0; i < 18; i += 1) {
      if (isJustPressed(i)) {
        btnDownAt[i] = nowMs;
        btnLongConsumed[i] = false;
      }
    }

    // 1. Options (btn 9)：唯一暂停菜单入口（若 HUD 隐藏则先恢复 HUD）
    if (isJustPressed(GAMEPAD_BUTTON.OPTIONS)) {
      if (state?.hudHidden) {
        hudBridge.setHudHidden?.(false);
      } else {
        clearTransientGamepadStates();
        hudBridge.setPaused?.(!state?.paused);
      }
      for (let i = 0; i < 18; i += 1) prevBtns[i] = readButtonPressed(pad, i);
      return;
    }

    // 2. Create (btn 8)：短按部署抽屉 / 长按 F5 纯净观战
    if (isHeld(GAMEPAD_BUTTON.CREATE) && !btnLongConsumed[GAMEPAD_BUTTON.CREATE] && (nowMs - btnDownAt[GAMEPAD_BUTTON.CREATE]) >= 420) {
      btnLongConsumed[GAMEPAD_BUTTON.CREATE] = true;
      hudBridge.setHudHidden?.(!state?.hudHidden);
    } else if (isJustReleased(GAMEPAD_BUTTON.CREATE) && !btnLongConsumed[GAMEPAD_BUTTON.CREATE]) {
      if (state?.hudHidden) {
        hudBridge.setHudHidden?.(false);
      } else {
        hudBridge.setDeployDrawerOpen?.(!state?.deployOpen);
      }
    }

    // 3. 若战术轮盘已展开：RS 驱动扇区，松开 L1/R1 提交，取消键关闭
    if (overlayLayer?.isWheelOpen?.()) {
      overlayLayer.updateWheelStick?.(rs.x, rs.y);
      if (isJustPressed(cancelIndex)) {
        overlayLayer.closeWheel?.();
        shoulderCombo.wheelOpened = false;
      } else if (!isHeld(GAMEPAD_BUTTON.L1) && !isHeld(GAMEPAD_BUTTON.R1)) {
        const res = overlayLayer.commitWheelGamepad?.();
        if (res?.outcome === 'executed') notifyHaptic('command_commit');
        else if (res?.outcome === 'blocked') notifyHaptic('command_reject');
        shoulderCombo.wheelOpened = false;
        shoulderCombo.active = false;
      }
      overlayLayer?.setGamepadOverlay?.({ visible: false });
      for (let i = 0; i < 18; i += 1) prevBtns[i] = readButtonPressed(pad, i);
      return;
    }

    // 4. 左右摇杆镜头控制（LS 平移，RS 旋转/缩放；若 □ 移动预览开启仍可移动准星调整朝向）
    if (ls.active) {
      cameraCtrl?.panAnalog?.(ls.x, -ls.y, dtSec);
    }
    if (rs.active) {
      if (Math.abs(rs.x) > 0.04) cameraCtrl?.rotateAnalog?.(rs.x, dtSec);
      if (Math.abs(rs.y) > 0.04) cameraCtrl?.zoomAnalogCenter?.(rs.y, dtSec);
    }

    // 5. L3 聚焦/跟随 & R3 复位
    if (isHeld(GAMEPAD_BUTTON.L3) && !btnLongConsumed[GAMEPAD_BUTTON.L3] && (nowMs - btnDownAt[GAMEPAD_BUTTON.L3]) >= 360) {
      btnLongConsumed[GAMEPAD_BUTTON.L3] = true;
      selectionCtrl?.toggleFollow?.();
    } else if (isJustReleased(GAMEPAD_BUTTON.L3) && !btnLongConsumed[GAMEPAD_BUTTON.L3]) {
      if ((nowMs - lastL3ClickAt) < 360) {
        lastL3ClickAt = 0;
        selectionCtrl?.toggleFollow?.();
      } else {
        lastL3ClickAt = nowMs;
        selectionCtrl?.focusSelection?.();
      }
    }
    if (isJustPressed(GAMEPAD_BUTTON.R3)) {
      if (cameraCtrl?.getFollowUnitId?.()) {
        cameraCtrl.resetFollowOffset();
      } else {
        cameraCtrl?.flyTo?.(0, 85, 135, 0);
      }
    }

    const reticlePt = getReticleLocalPt();
    const reticleGround = adapter?.queryGroundAt?.(reticlePt.x, reticlePt.y);
    const reticleWorld = reticleGround?.status !== 'unsupported' ? reticleGround?.point : null;

    // 6. TARGETING / DEPLOY 子模式闭环（含 R2 释放重装锁）
    if (curMode === INTERACTION_MODES.TARGETING || curMode === INTERACTION_MODES.DEPLOY) {
      clearR2CommandLayer();
      const r2Locked = r2ReloadLock.update(r2Val);
      const r2EdgePressed = !r2Locked && r2Val >= R2_TRIGGER_EDGE_THRESHOLD && !r2PrevPressed;
      const confirmEdge = isJustPressed(confirmIndex);
      const cancelEdge = isJustPressed(cancelIndex);
      const spec = getActiveAirStrikeSpec();

      if (curMode === INTERACTION_MODES.TARGETING) {
        if (spec) {
          if (r2DragLine && reticleWorld) {
            r2DragLine.endWorld = { ...reticleWorld };
            overlayLayer?.setAirStrikePreview?.({
              spec,
              startPos: r2DragLine.startWorld,
              endPos: r2DragLine.endWorld,
              append: r2DragLine.append,
              hoverPos: r2DragLine.endWorld,
              dropPoints: [],
            });
          } else {
            overlayLayer?.setAirStrikePreview?.({
              spec,
              startPos: null,
              endPos: null,
              hoverPos: reticleWorld,
              dropPoints: getPendingDropPoints(),
            });
          }
        } else {
          overlayLayer?.setTargetingPoint?.(reticleWorld);
        }
      }

      if (cancelEdge) {
        r2DragLine = null;
        const wasDeploy = curMode === INTERACTION_MODES.DEPLOY;
        popCancelStack?.();
        if (wasDeploy && deployOriginWasDrawer) {
          deployOriginWasDrawer = false;
          hudBridge.setDeployDrawerOpen?.(true);
        }
      } else if (curMode === INTERACTION_MODES.DEPLOY) {
        if (isJustPressed(GAMEPAD_BUTTON.L1)) {
          hudBridge.cycleDeployTransportTier?.(-1);
          notifyHaptic('tick');
        } else if (isJustPressed(GAMEPAD_BUTTON.R1)) {
          hudBridge.cycleDeployTransportTier?.(1);
          notifyHaptic('tick');
        }
        if ((r2EdgePressed || confirmEdge) && reticleWorld) {
          deployAtWorld?.(reticleWorld, { keepMode: l2Held });
          notifyHaptic('command_commit');
        }
      } else if (spec?.inputMode?.startsWith('side_')) {
        hudBridge.gunship?.padFire(reticleWorld, !r2Locked && r2Val > 0.55, l2Held, confirmEdge);
      } else if (spec) {
        if (spec.inputMode === 'drag_line') {
          if (!r2Locked && !r2DragLine && (r2Val >= 0.45 || confirmEdge) && reticleWorld) {
            r2DragLine = {
              startWorld: { ...reticleWorld },
              endWorld: { ...reticleWorld },
              spec,
              append: l2Held,
            };
            overlayLayer?.setAirStrikePreview?.({
              spec,
              startPos: r2DragLine.startWorld,
              endPos: r2DragLine.endWorld,
              append: r2DragLine.append,
              hoverPos: r2DragLine.endWorld,
              dropPoints: [],
            });
          } else if (r2DragLine && r2Val < 0.20 && !isHeld(confirmIndex)) {
            const finished = r2DragLine;
            r2DragLine = null;
            const res = reticleWorld && issueAirDragLineStrike?.(finished.spec, finished.startWorld, finished.endWorld, {
              keepMode: l2Held,
              queue: Boolean(l2Held || finished.append),
            });
            notifyHaptic(res?.ok ? 'command_commit' : 'command_reject');
          }
        } else if (spec.inputMode === 'multi_point') {
          if ((r2EdgePressed || confirmEdge) && reticleWorld) {
            const accepted = pushMultiDropPoint?.(reticleWorld, { queue: l2Held });
            const addedDraft = accepted && getPendingDropPoints().length > 0;
            notifyHaptic(addedDraft ? 'tick' : accepted ? 'command_commit' : 'command_reject');
          } else if (isJustPressed(GAMEPAD_BUTTON.NORTH) && getPendingDropPoints().length > 0) {
            btnLongConsumed[GAMEPAD_BUTTON.NORTH] = true;
            const accepted = commitPendingMultiDrop?.(l2Held, l2Held);
            notifyHaptic(accepted ? 'command_commit' : 'command_reject');
          }
        } else {
          // point_target (AGM-65E2 / 高速直飞): R2 深压或确认键发射
          const deepPullEdge = !r2Locked && r2Val >= R2_FULL_PULL_THRESHOLD && !r2PrevPressed;
          if ((deepPullEdge || confirmEdge) && reticleWorld) {
            const res = issueAirPointStrikeAt?.(spec, reticleWorld, { keepMode: l2Held });
            notifyHaptic(res?.ok ? 'command_commit' : 'command_reject');
          }
        }
      } else if ((r2EdgePressed || confirmEdge) && reticleWorld) {
        // 地面强制攻地 K
        issueGroundAttackAt?.(reticleWorld, { keepMode: l2Held });
        notifyHaptic('command_commit');
      }

      const rangeHighlight = computeTargetingRangeHighlight(reticleWorld, r2Locked ? 0 : r2Val);
      overlayLayer?.setGamepadOverlay?.({
        visible: !state?.hudHidden,
        reticlePt,
        mode: curMode,
        magnetUnitId: null,
        magnetCluster: null,
        sonarActive: false,
        sonarRadiusPx: 0,
        sonarHitIds: [],
        rangeHighlight,
        r2LayerHeld: false,
      });

      r2PrevPressed = r2Val >= (spec?.inputMode === 'point_target' ? R2_FULL_PULL_THRESHOLD : R2_TRIGGER_EDGE_THRESHOLD);
      for (let i = 0; i < 18; i += 1) prevBtns[i] = readButtonPressed(pad, i);
      return;
    }

    // 7. 战场 PLAY 态：R2 命令层仲裁（固定物理 △/○/□/× 与 L1/R1，严禁受 psConfirmSwap 影响）
    if (!r2LayerHeld && r2Val >= R2_LAYER_ENGAGE_THRESHOLD && !sonarState.active && !squareMove) {
      r2LayerHeld = true;
      hudBridge.setR2CommandLayer?.(true);
    } else if (r2LayerHeld && r2Val <= R2_LAYER_RELEASE_THRESHOLD) {
      clearR2CommandLayer();
    }

    if (r2LayerHeld) {
      const checkButtons = [
        GAMEPAD_BUTTON.NORTH,
        GAMEPAD_BUTTON.EAST,
        GAMEPAD_BUTTON.WEST,
        GAMEPAD_BUTTON.SOUTH,
        GAMEPAD_BUTTON.L1,
        GAMEPAD_BUTTON.R1,
        GAMEPAD_BUTTON.DPAD_LEFT,
        GAMEPAD_BUTTON.DPAD_RIGHT,
      ];
      for (const bi of checkButtons) {
        if (!isJustPressed(bi)) continue;
        const act = resolveR2PhysicalSlotAction(bi);
        if (!act) continue;
        // 切换指令页或执行指令后，松开 R2 也不再触发同一按键的短按或长按动作。
        btnLongConsumed[bi] = true;
        if (act.kind === 'cmd') {
          const ok = hudBridge.invokeCmdSlot?.(act.index);
          notifyHaptic(ok === false ? 'command_reject' : 'command_commit');
        } else if (act.kind === 'util') {
          const ok = hudBridge.invokeUtilSlot?.(act.index);
          notifyHaptic(ok === false ? 'command_reject' : 'command_commit');
        } else if (act.kind === 'page') {
          hudBridge.toggleCmdPage?.(act.dir);
        }
      }
    } else {
      // 8. 常规 PLAY 态：L1 / R1 兵牌切换 + L1+R1 频道循环/长按轮盘
      const l1Held = isHeld(GAMEPAD_BUTTON[COMMAND_KEYS.wheel[0]]);
      const r1Held = isHeld(GAMEPAD_BUTTON[COMMAND_KEYS.wheel[1]]);
      if (l1Held && r1Held) {
        if (!shoulderCombo.active) {
          shoulderCombo = { active: true, startedAt: nowMs, wheelOpened: false, consumedSingle: true };
        } else if (!shoulderCombo.wheelOpened && (nowMs - shoulderCombo.startedAt) >= 180) {
          shoulderCombo.wheelOpened = true;
          clearTransientGamepadStates();
          overlayLayer?.openWheel?.(reticlePt, {
            mode: 'hold_flick',
            inputMode: 'gamepad',
            gamepadStyle: gpStyle,
          });
        }
      } else if (shoulderCombo.active) {
        if (!l1Held && !r1Held) {
          if (!shoulderCombo.wheelOpened && (nowMs - shoulderCombo.startedAt) < 180) {
            selectionCtrl?.cycleChannelFilter?.(1);
          }
          shoulderCombo = { active: false, startedAt: 0, wheelOpened: false, consumedSingle: false };
        }
      } else {
        if (isJustReleased(GAMEPAD_BUTTON.L1) && !btnLongConsumed[GAMEPAD_BUTTON.L1] && (nowMs - btnDownAt[GAMEPAD_BUTTON.L1]) < 450) {
          selectionCtrl?.cycleDeckUnit?.(-1);
        }
        if (isJustReleased(GAMEPAD_BUTTON.R1) && !btnLongConsumed[GAMEPAD_BUTTON.R1] && (nowMs - btnDownAt[GAMEPAD_BUTTON.R1]) < 450) {
          selectionCtrl?.cycleDeckUnit?.(1);
        }
        // V004 固定翼独立特种支援手柄适配：按住 L2 再按 ◀/▶ 呼出 C-17/C-130，瞄准态右摇杆旋角、确认键投送、取消键退出
        if (hudBridge.isFixedWingSupportTargeting?.()) {
          if (Math.abs(rs.x) > 0.16) {
            hudBridge.rotateFixedWingSupportHeading?.(rs.x * dtSec * 1.9);
          }
          if ((r2Val >= R2_TRIGGER_EDGE_THRESHOLD && !r2PrevPressed) || isJustPressed(confirmIndex)) {
            if (reticleWorld) {
              hudBridge.commitFixedWingSupportAt?.(reticleWorld);
              notifyHaptic('command_commit');
            }
          } else if (isJustPressed(cancelIndex)) {
            hudBridge.cancelFixedWingSupport?.();
            notifyHaptic('tick');
          }
        } else if (l2Held) {
          if (isJustPressed(GAMEPAD_BUTTON.DPAD_LEFT)) {
            btnLongConsumed[GAMEPAD_BUTTON.DPAD_LEFT] = true;
            hudBridge.toggleFixedWingSupport?.('c17');
            notifyHaptic('tick');
          } else if (isJustPressed(GAMEPAD_BUTTON.DPAD_RIGHT)) {
            btnLongConsumed[GAMEPAD_BUTTON.DPAD_RIGHT] = true;
            hudBridge.toggleFixedWingSupport?.('c130');
            notifyHaptic('tick');
          }
        }
      }

      // 9. 语义取消键（○ / 互换时 ×）：严格取消声呐/预览 -> 恢复 HUD -> 退栈 -> 清选，绝不暂停
      if (isJustPressed(cancelIndex)) {
        const action = resolveCancelKeyAction({
          sonarActive: sonarState.active,
          squarePreviewActive: Boolean(squareMove),
          hudHidden: Boolean(state?.hudHidden),
          poppedCancelLayer: null,
          selectedCount: selectionCtrl?.getSelectedIds?.()?.length || 0,
          mode: curMode,
        });
        if (action === 'cancel_sonar') {
          sonarState.active = false;
          sonarState.cancelled = true;
          sonarState.radiusPx = 0;
          sonarState.hitIds = [];
        } else if (action === 'cancel_square_preview') {
          squareMove.cancelled = true;
          squareMove = null;
          overlayLayer?.clearPreview?.();
        } else if (action === 'restore_hud') {
          hudBridge.setHudHidden?.(false);
        } else {
          const popped = popCancelStack?.();
          if (!popped && (selectionCtrl?.getSelectedIds?.()?.length || 0) > 0) {
            selectionCtrl.setSelection([]);
          }
        }
      }

      // 10. 语义确认键（× / 互换时 ○）：短按点选/双击同类/簇整选；长按 >= 260ms 扩张金色声呐圈
      if (isJustPressed(confirmIndex)) {
        sonarState = { active: false, startedAt: nowMs, radiusPx: 0, hitIds: [], cancelled: false };
      } else if (isHeld(confirmIndex) && !btnLongConsumed[confirmIndex] && !sonarState.cancelled) {
        const heldMs = nowMs - btnDownAt[confirmIndex];
        if (heldMs >= 260) {
          sonarState.active = true;
          sonarState.radiusPx = computeSonarRadiusPx(heldMs - 260);
          sonarState.hitIds = selectionCtrl?.queryUnitsInCircle?.(reticlePt, sonarState.radiusPx) || [];
        }
      } else if (isJustReleased(confirmIndex) && !btnLongConsumed[confirmIndex]) {
        if (!sonarState.cancelled) {
          if (sonarState.active) {
            const ids = selectionCtrl?.queryUnitsInCircle?.(reticlePt, sonarState.radiusPx) || [];
            selectionCtrl?.commitSonarSelection?.(ids, { append: l2Held });
            if (ids.length) notifyHaptic('command_commit');
          } else {
            const res = selectionCtrl?.selectClusterOrPointWithMagnet?.(reticlePt, 36, {
              append: l2Held,
              nowMs,
            });
            if (res?.hit) notifyHaptic('magnet_snap');
          }
        }
        sonarState = { active: false, startedAt: 0, radiusPx: 0, hitIds: [], cancelled: false };
      }

      // 11. 物理 □ (WEST)：短按移动 / 长按 >= 220ms 拖动设定朝向或固定翼盘旋半径
      if (isJustPressed(GAMEPAD_BUTTON.WEST)) {
        if (reticleWorld && (selectionCtrl?.getSelectedIds?.()?.length || 0) > 0) {
          squareMove = {
            anchorWorld: { ...reticleWorld },
            startedAt: nowMs,
            previewActive: false,
            lastCmd: { type: 'move', point: { ...reticleWorld } },
            lastRows: null,
            cancelled: false,
          };
        }
      } else if (isHeld(GAMEPAD_BUTTON.WEST) && squareMove && !squareMove.cancelled) {
        if ((nowMs - squareMove.startedAt) >= 220) {
          squareMove.previewActive = true;
          updateSquareMovePreview(reticlePt, l2Held);
        }
      } else if (isJustReleased(GAMEPAD_BUTTON.WEST)) {
        if (squareMove && !squareMove.cancelled) {
          const cmd = squareMove.previewActive && squareMove.lastCmd
            ? squareMove.lastCmd
            : { type: 'move', point: { ...squareMove.anchorWorld } };
          const rows = squareMove.previewActive ? squareMove.lastRows : null;
          overlayLayer?.clearPreview?.();
          const res = commitMoveCommand?.(cmd, l2Held, rows);
          notifyHaptic(res?.accepted > 0 ? 'command_commit' : 'command_reject');
        }
        squareMove = null;
      }

      // 12. 物理 △ (NORTH)：短按重叠/簇内循环；长按 >= 360ms 急停清空队列
      if (isHeld(GAMEPAD_BUTTON[COMMAND_KEYS.cycle]) && !btnLongConsumed[GAMEPAD_BUTTON[COMMAND_KEYS.cycle]] && (nowMs - btnDownAt[GAMEPAD_BUTTON[COMMAND_KEYS.cycle]]) >= 360) {
        btnLongConsumed[GAMEPAD_BUTTON[COMMAND_KEYS.cycle]] = true;
        cancelSelectedUnits?.();
        notifyHaptic('command_commit');
      } else if (isJustReleased(GAMEPAD_BUTTON[COMMAND_KEYS.cycle]) && !btnLongConsumed[GAMEPAD_BUTTON[COMMAND_KEYS.cycle]]) {
        selectionCtrl?.cycleClusterOrOverlap?.(reticlePt, 36, false);
      }

      // 13. D-pad 上下：原地三档缩放（115m ↔ 460m ↔ 9000m）；左右：1~6 编组切换/双击聚焦/长按保存
      if (isJustPressed(GAMEPAD_BUTTON.DPAD_UP)) {
        const res = cameraCtrl?.stepZoomPresetInPlace?.(-1);
        if (res?.changed) notifyHaptic('zoom_tier_step', { tierIndex: res.tierIndex, span: res.toSpan });
      }
      if (isJustPressed(GAMEPAD_BUTTON.DPAD_DOWN)) {
        const res = cameraCtrl?.stepZoomPresetInPlace?.(1);
        if (res?.changed) notifyHaptic('zoom_tier_step', { tierIndex: res.tierIndex, span: res.toSpan });
      }
      for (const dirBtn of [GAMEPAD_BUTTON.DPAD_LEFT, GAMEPAD_BUTTON.DPAD_RIGHT]) {
        // 修饰键即使先松开，也不能把同一次按压再解释为编组操作。
        if (hudBridge.isFixedWingSupportTargeting?.() || l2Held) btnLongConsumed[dirBtn] = true;
        const stepDir = dirBtn === GAMEPAD_BUTTON.DPAD_RIGHT ? 1 : -1;
        if (isHeld(dirBtn) && !btnLongConsumed[dirBtn] && (nowMs - btnDownAt[dirBtn]) >= 450) {
          btnLongConsumed[dirBtn] = true;
          const slot = activeGroupSlot >= 1 && activeGroupSlot <= 6 ? activeGroupSlot : 1;
          activeGroupSlot = slot;
          selectionCtrl?.saveControlGroup?.(String(slot));
          notifyHaptic('command_commit');
        } else if (isJustReleased(dirBtn) && !btnLongConsumed[dirBtn]) {
          const nextSlot = activeGroupSlot >= 1 && activeGroupSlot <= 6
            ? (((activeGroupSlot - 1 + stepDir + 6) % 6) + 1)
            : (stepDir > 0 ? 1 : 6);
          activeGroupSlot = nextSlot;
          selectionCtrl?.recallOrFocusGroupSlot?.(String(nextSlot), { nowMs });
        }
      }
    }

    // 14. 更新软磁吸高亮与准星渲染状态
    const mag = selectionCtrl?.resolveMagnetCandidate?.(reticlePt, 36) || { cluster: null, unitId: null };
    const nextMagClusterId = mag.cluster?.id || null;
    const nextMagUnitId = mag.cluster ? null : (mag.unitId || null);
    if ((nextMagUnitId && nextMagUnitId !== lastMagnetUnitId) || (nextMagClusterId && nextMagClusterId !== lastMagnetClusterId)) {
      notifyHaptic('magnet_snap', { unitId: nextMagUnitId, clusterId: nextMagClusterId });
    }
    lastMagnetUnitId = nextMagUnitId;
    lastMagnetClusterId = nextMagClusterId;

    overlayLayer?.setGamepadOverlay?.({
      visible: !state?.hudHidden,
      reticlePt,
      mode: curMode,
      magnetUnitId: nextMagUnitId,
      magnetCluster: mag.cluster || null,
      sonarActive: sonarState.active,
      sonarRadiusPx: sonarState.radiusPx,
      sonarHitIds: sonarState.hitIds,
      rangeHighlight: null,
      r2LayerHeld,
    });

    r2PrevPressed = r2Val >= R2_TRIGGER_EDGE_THRESHOLD;
    for (let i = 0; i < 18; i += 1) prevBtns[i] = readButtonPressed(pad, i);
  }

  function nudgeAimReticle(dxPx, dyPx) {
    if (arbiter?.getMode?.() !== INTERACTION_MODES.TARGETING) return;
    const w = Math.max(320, Number(host?.clientWidth) || 1208);
    const h = Math.max(240, Number(host?.clientHeight) || 680);
    const maxX = w * 0.36;
    const maxY = h * 0.36;
    aimReticleOffsetPx.x = Math.max(-maxX, Math.min(maxX, aimReticleOffsetPx.x + (Number(dxPx) || 0)));
    aimReticleOffsetPx.y = Math.max(-maxY, Math.min(maxY, aimReticleOffsetPx.y + (Number(dyPx) || 0)));
  }

  function setWebHidActive(active) {
    webHidActive = Boolean(active);
  }

  function getDebugState() {
    return {
      connected: lastConnected,
      gamepadId: lastGamepadId,
      inputMode: inputModeCtrl?.getState?.()?.mode || 'kbm',
      gamepadStyle: getGamepadStyle(),
      r2LayerHeld,
      r2ReloadLocked: r2ReloadLock.isLocked(),
      activeGroupSlot,
      sonarActive: sonarState.active,
      sonarRadiusPx: Math.round(sonarState.radiusPx),
      squarePreviewActive: Boolean(squareMove?.previewActive),
      webHidActive,
      pausedFollowUnitId,
      aimReticleOffsetPx: { ...aimReticleOffsetPx },
      overlayFocusActive: overlayFocusNav.isActive(),
    };
  }

  function dispose() {
    clearTransientGamepadStates();
    overlayFocusNav.destroy();
    overlayLayer?.setGamepadOverlay?.({ visible: false });
    if (typeof window !== 'undefined') {
      window.removeEventListener('scv-ui-prefs-change', onPrefsChange);
      window.removeEventListener('storage', onPrefsChange);
    }
  }

  return Object.freeze({
    step,
    nudgeAimReticle,
    setWebHidActive,
    isWebHidActive: () => webHidActive,
    isR2LayerHeld: () => r2LayerHeld,
    // 返航或撤离时撤销这个单位的跟随预约，普通取消瞄准仍恢复跟随。
    discardPausedFollow(id) {
      if (!id || id !== pausedFollowUnitId) return false;
      pausedFollowUnitId = null;
      return true;
    },
    getActiveGroupSlot: () => activeGroupSlot,
    setActiveGroupSlot: (slot) => { activeGroupSlot = Math.max(0, Math.min(6, Number(slot) || 0)); },
    getReticleLocalPt,
    getDebugState,
    dispose,
  });
}
