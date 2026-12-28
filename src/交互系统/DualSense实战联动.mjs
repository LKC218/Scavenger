/**
 * Scavenger 操作交互系统 —— /play 实战 PS5 DualSense WebHID 硬件深度联动（SCAV-22）。
 * 设计边界：
 * - 纯订阅者架构：仅消费 SCAV-20 冻结暴露的 getTelemetrySnapshot / onHapticEvent / getHardwareControlApi，
 *   绝不反向修改预览入口.html、入口接入.mjs 或 手柄控制.mjs；
 * - 触控板 1920×943 居中 1:1 战术微缩板（左右掌缘死区防误触），双指捏合直控主 3D 视距 9000m↔115m，
 *   滑动 >18px 静默按压微动，静止按压立即回滚微抖跳镜并三区路由（部署/雷达/详情）；
 * - 动态扳机仅映射已实装固定翼 4 类武器与射程/弹药/冷却硬锁（不挂接未实装地面主炮）；
 * - RGB 灯条全部直接消费 Code SSOT V2.2 readSemanticPalette() 语义色（无生化迷雾灯效）。
 */

import {
  DUALSENSE_TOUCHPAD_WIDTH,
  DUALSENSE_TOUCHPAD_HEIGHT,
  getSharedDualSenseDriver,
} from './DualSense驱动.mjs';
import { readSemanticPalette } from '../界面规范/图标与标绘.mjs';
import { loadUiPrefs } from '../界面规范/交互控件.mjs';

export const TOUCHPAD_SQUARE_SIZE = DUALSENSE_TOUCHPAD_HEIGHT; // 943
export const TOUCHPAD_SQUARE_X_MIN = (DUALSENSE_TOUCHPAD_WIDTH - TOUCHPAD_SQUARE_SIZE) * 0.5; // 488.5
export const TOUCHPAD_SQUARE_X_MAX = TOUCHPAD_SQUARE_X_MIN + TOUCHPAD_SQUARE_SIZE; // 1431.5
export const TOUCHPAD_SLIDE_CLICK_LOCK_PX = 18;
export const TOUCHPAD_CLICK_LEFT_MAX = 860;
export const TOUCHPAD_CLICK_RIGHT_MIN = 1060;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

/**
 * 纯规则：将 1920×943 触控板坐标映射至居中 943×943 1:1 有效区，左右各留 488.5px 掌缘死区。
 */
export function mapTouchpadToCenteredSquare(rawX, rawY) {
  const x = clamp(Number(rawX) || 0, 0, DUALSENSE_TOUCHPAD_WIDTH);
  const y = clamp(Number(rawY) || 0, 0, DUALSENSE_TOUCHPAD_HEIGHT);
  const inSquare = x >= TOUCHPAD_SQUARE_X_MIN && x <= TOUCHPAD_SQUARE_X_MAX;
  const nx = clamp((x - TOUCHPAD_SQUARE_X_MIN) / TOUCHPAD_SQUARE_SIZE, 0, 1);
  const ny = clamp(y / TOUCHPAD_SQUARE_SIZE, 0, 1);
  const zone = x < TOUCHPAD_SQUARE_X_MIN
    ? 'left_deadzone'
    : (x > TOUCHPAD_SQUARE_X_MAX ? 'right_deadzone' : 'square');
  return { inSquare, nx, ny, zone, x, y };
}

/**
 * 纯规则：触控板静止物理按压三区路由（左部署 B / 中展开雷达 M / 右详情卡 I）。
 */
export function resolveTouchpadClickZone(rawX) {
  const x = Number.isFinite(Number(rawX)) ? Number(rawX) : (DUALSENSE_TOUCHPAD_WIDTH * 0.5);
  if (x < TOUCHPAD_CLICK_LEFT_MAX) return 'deploy';
  if (x > TOUCHPAD_CLICK_RIGHT_MIN) return 'detail';
  return 'minimap';
}

/**
 * 纯规则：依据冻结遥测快照与用户扳机强度偏好，计算当前 L2/R2 自适应扳机预设。
 * 严格红线：仅对已实装固定翼 4 类武器及拒收/超距/冷却/无弹态施加 R2 阻力，不挂接未实装地面主炮 40Hz。
 */
export function resolveCombatTriggerDecision(telemetry, triggerIntensity = 0.85) {
  const k = clamp(Number.isFinite(Number(triggerIntensity)) ? Number(triggerIntensity) : 0.85, 0, 1);
  const t = telemetry?.targeting || {};
  const mode = telemetry?.mode || 'play';
  const selCount = Number(telemetry?.selectedCount) || 0;

  let r2 = { preset: 'off', intensity: 0, progress: 0 };
  if (t.active && k > 0.01) {
    const isAirWeapon = ['cannon', 'autocannon', 'rocket', 'missile', 'agm', 'bomb'].includes(t.weaponIconKind);
    const hasAmmoCap = Number(t.maxAmmo) > 0;
    const hardLocked = Boolean(
      t.rejected
      || (hasAmmoCap && Number(t.ammoRemain) <= 0)
      || (!t.deferredRelease && (t.rangeState === 'out_of_range' || Number(t.cooldownSec) > 0.05))
    );
    if (hardLocked) {
      r2 = { preset: 'hard_lock', intensity: k, progress: 0 };
    } else if (isAirWeapon) {
      if (t.weaponIconKind === 'cannon' || t.weaponIconKind === 'autocannon') {
        r2 = { preset: 'cannon', intensity: k, progress: clamp(Number(t.dragLengthNorm) || 0, 0, 1) };
      } else if (t.weaponIconKind === 'rocket') {
        r2 = { preset: 'rocket', intensity: k, progress: 0 };
      } else if (t.weaponIconKind === 'missile' || t.weaponIconKind === 'agm') {
        r2 = { preset: 'missile', intensity: k, progress: 0 };
      } else if (t.weaponIconKind === 'bomb') {
        r2 = { preset: 'bomb', intensity: k, progress: 0 };
      }
    }
  }

  let l2 = { preset: 'off', intensity: 0 };
  if (k > 0.01 && selCount > 0 && (mode === 'play' || mode === 'targeting') && !(t.kind === 'recon' && t.releaseMode === 'drag_line')) {
    l2 = { preset: 'light_queue', intensity: k * 0.85 };
  }

  return { r2, l2 };
}

/**
 * 纯规则：依据冻结遥测快照与 V2.2 语义调色盘计算 RGB 灯条颜色与 5 白灯状态。
 */
export function resolveCombatLightbarAndLeds(telemetry, palette = null, nowMs = 0) {
  const pal = palette || {
    ground: '#38e5c0',
    heli: '#68c8ff',
    plane: '#b197fc',
    select: '#f0d372',
    warn: '#ffb800',
    danger: '#ff5266',
  };
  const fuel = telemetry?.fuel || {};
  const targeting = telemetry?.targeting || {};
  const isBingo = Boolean(fuel.usesFuel && (fuel.bingoState === 'bingo' || fuel.bingoState === 'rtb_bingo'));
  const blinkPhase = Math.floor((Number(nowMs) || 0) / 180) % 2 === 0;

  let lightbar = '#1d2638';
  if (isBingo) {
    lightbar = blinkPhase ? pal.danger : pal.warn;
  } else if (targeting.active && targeting.kind === 'recon') {
    lightbar = pal.plane;
  } else if (targeting.active) {
    lightbar = targeting.rangeState === 'out_of_range' ? pal.warn : pal.danger;
  } else if (telemetry?.dominantChannel === 'ground') {
    lightbar = pal.ground;
  } else if (telemetry?.dominantChannel === 'heli') {
    lightbar = pal.heli;
  } else if (telemetry?.dominantChannel === 'plane') {
    lightbar = pal.plane;
  } else if (telemetry?.dominantChannel === 'mixed') {
    lightbar = pal.select;
  }

  let playerLeds = { mode: 'count', count: 0, blinkOn: true };
  if (targeting.active && targeting.releaseMode === 'multi_point') {
    playerLeds = { mode: 'count', count: clamp(Number(targeting.queuedCount) || 0, 0, 5), blinkOn: true };
  } else if (fuel.usesFuel) {
    if (isBingo) {
      playerLeds = { mode: 'count', count: 1, blinkOn: blinkPhase };
    } else {
      const bars = clamp(Math.ceil((Number(fuel.pct) || 0) / 20), 1, 5);
      playerLeds = { mode: 'count', count: bars, blinkOn: true };
    }
  } else if ((Number(telemetry?.activeGroupSlot) || 0) >= 1 && (Number(telemetry?.activeGroupSlot) || 0) <= 6) {
    playerLeds = { mode: 'group', groupSlot: Number(telemetry.activeGroupSlot) };
  }

  return { lightbar, playerLeds };
}

/**
 * 纯规则：将战场触觉事件映射为 DualSense 单一合帧马达脉冲参数。
 */
export function resolveHapticPulseSpec(evt, hapticIntensity = 0.8) {
  const k = clamp(Number.isFinite(Number(hapticIntensity)) ? Number(hapticIntensity) : 0.8, 0, 1);
  if (k <= 0.01 || !evt?.type) return null;
  const table = {
    magnet_snap: { strong: 14, weak: 96, durationMs: 26 },
    zoom_tier_step: { strong: 36, weak: 132, durationMs: 38 },
    command_commit: { strong: 72, weak: 112, durationMs: 52 },
    command_reject: { strong: 178, weak: 64, durationMs: 95 },
    air_cannon_burst: { strong: 168, weak: 214, durationMs: 110 },
    air_explosion: { strong: 246, weak: 152, durationMs: 175 },
    air_flare: { strong: 62, weak: 172, durationMs: 65 },
    bingo_alert: { strong: 118, weak: 188, durationMs: 92 },
  };
  const base = table[evt.type];
  if (!base) return null;
  return {
    motorLeft: Math.round(clamp(base.strong * k, 0, 255)),
    motorRight: Math.round(clamp(base.weak * k, 0, 255)),
    durationMs: base.durationMs,
  };
}

/**
 * 挂载 DualSense /play 实战联动订阅器（由 入口接入.mjs 动态加载调用）。
 */
export function attachDualSenseCombatLink(interactionApi, options = {}) {
  if (!interactionApi || typeof interactionApi.getTelemetrySnapshot !== 'function') {
    return () => {};
  }
  const driver = options.driver || getSharedDualSenseDriver();
  const controlApi = interactionApi.getHardwareControlApi?.();
  if (!driver || !controlApi) return () => {};

  let prefs = loadUiPrefs();
  let palette = readSemanticPalette();
  let disposed = false;

  // 触控板状态机（含掌缘死区、双指捏合与按压物理冲突隔离）
  const tp = {
    activeSingle: false,
    startX: 0,
    startY: 0,
    lastX: DUALSENSE_TOUCHPAD_WIDTH * 0.5,
    lastY: DUALSENSE_TOUCHPAD_HEIGHT * 0.5,
    totalSlidePx: 0,
    jumpedThisStroke: false,
    drawingThisStroke: false,
    pinching: false,
    prevPinchDist: 0,
    prevClick: false,
  };

  const stats = {
    syncedFrames: 0,
    touchJumps: 0,
    touchPinches: 0,
    touchClicksRouted: 0,
    touchClicksSuppressed: 0,
    touchRollbacks: 0,
    gyroNudges: 0,
    hapticsForwarded: 0,
    lastClickZone: null,
  };

  const onPrefsChange = () => {
    prefs = loadUiPrefs();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('scv-ui-prefs-change', onPrefsChange);
    window.addEventListener('storage', onPrefsChange);
  }

  function syncWebHidClaim(st) {
    controlApi.setWebHidActive?.(Boolean(st?.connected));
  }

  const unsubState = driver.onStateChange(st => {
    syncWebHidClaim(st);
    if (st?.connected) {
      syncTelemetryToHardware(performance.now());
    }
  });
  syncWebHidClaim(driver.getState());

  // 订阅 SCAV-20 触觉事件总线并直通 DualSense 合帧管线
  const unsubHaptic = interactionApi.onHapticEvent?.(evt => {
    if (disposed || !driver.isConnected()) return;
    const pulse = resolveHapticPulseSpec(evt, prefs.dualsenseHapticIntensity);
    if (!pulse) return;
    stats.hapticsForwarded += 1;
    driver.pulseRumble(pulse);
  }) || (() => {});

  function syncTelemetryToHardware(nowMs = performance.now()) {
    if (disposed || !driver.isConnected()) return;
    const tele = interactionApi.getTelemetrySnapshot();
    const { r2, l2 } = resolveCombatTriggerDecision(tele, prefs.dualsenseTriggerIntensity);
    const { lightbar, playerLeds } = resolveCombatLightbarAndLeds(tele, palette, nowMs);
    driver.setR2Trigger(r2);
    driver.setL2Trigger(l2);
    driver.setLightbar(lightbar);
    driver.setPlayerLeds(playerLeds);
    stats.syncedFrames += 1;
  }

  function handleTouchpadInput(inp, tele) {
    const t0 = inp.touches?.[0];
    const t1 = inp.touches?.[1];
    const clickNow = Boolean(inp.buttons?.touchpadClick);
    const clickEdge = clickNow && !tp.prevClick;
    tp.prevClick = clickNow;

    // 1. 物理微动按压优先裁决：滑动 >18px 彻底静默；静止按压回滚微抖跳镜并三区路由
    if (clickEdge) {
      if (tp.totalSlidePx > TOUCHPAD_SLIDE_CLICK_LOCK_PX || tp.pinching) {
        stats.touchClicksSuppressed += 1;
      } else {
        if (tp.jumpedThisStroke || controlApi.rollbackLastTouchJump?.()) {
          stats.touchRollbacks += 1;
          tp.jumpedThisStroke = false;
        }
        const clickX = t0?.active ? t0.x : (t1?.active ? t1.x : tp.lastX);
        const zone = resolveTouchpadClickZone(clickX);
        stats.lastClickZone = zone;
        stats.touchClicksRouted += 1;
        if (zone === 'deploy') controlApi.toggleDeployDrawer?.();
        else if (zone === 'detail') controlApi.toggleDetailCard?.();
        else controlApi.toggleMinimapExpand?.();
      }
      return;
    }

    // 2. 双指捏合：直控主 3D 视距 span（9000m ↔ 115m，绝不受小地图 1000m 下限约束）
    if (t0?.active && t1?.active) {
      const dist = Math.hypot(t1.x - t0.x, t1.y - t0.y);
      if (tp.drawingThisStroke) {
        tp.drawingThisStroke = false;
        controlApi.touchpadDrawCancel?.();
      }
      if (tp.pinching && tp.prevPinchDist > 18 && dist > 18) {
        const rawRatio = tp.prevPinchDist / dist;
        if (Math.abs(rawRatio - 1) > 0.008) {
          const safeRatio = clamp(rawRatio, 0.55, 1.85);
          controlApi.zoomCameraByFactor?.(safeRatio, { minSpan: 115, maxSpan: 9000 });
          stats.touchPinches += 1;
        }
      }
      tp.pinching = true;
      tp.prevPinchDist = dist;
      tp.activeSingle = false;
      return;
    }

    if (tp.pinching) {
      tp.pinching = false;
      tp.prevPinchDist = 0;
    }

    const activeTouch = t0?.active ? t0 : (t1?.active ? t1 : null);
    const inAirDrawMode = Boolean(
      tele?.targeting?.active
      && (tele.targeting.releaseMode === 'drag_line' || tele.targeting.releaseMode === 'multi_point')
    );

    if (activeTouch) {
      const sq = mapTouchpadToCenteredSquare(activeTouch.x, activeTouch.y);
      if (!tp.activeSingle) {
        tp.activeSingle = true;
        tp.startX = activeTouch.x;
        tp.startY = activeTouch.y;
        tp.lastX = activeTouch.x;
        tp.lastY = activeTouch.y;
        tp.totalSlidePx = 0;
        tp.jumpedThisStroke = false;
        tp.drawingThisStroke = false;
        controlApi.clearTouchJumpRollback?.();
        if (inAirDrawMode && sq.inSquare) {
          tp.drawingThisStroke = Boolean(controlApi.touchpadDrawBegin?.(sq.nx, sq.ny));
        }
      } else {
        const stepDist = Math.hypot(activeTouch.x - tp.lastX, activeTouch.y - tp.lastY);
        tp.totalSlidePx += stepDist;
        tp.lastX = activeTouch.x;
        tp.lastY = activeTouch.y;
        if (tp.drawingThisStroke && inAirDrawMode) {
          controlApi.touchpadDrawMove?.(sq.nx, sq.ny);
        } else if (!inAirDrawMode && sq.inSquare && tp.totalSlidePx >= 12) {
          const mm = controlApi.getMinimapEngine?.();
          const pt = mm?.normToWorld?.(sq.nx, sq.ny);
          if (pt) {
            controlApi.focusWorldPoint?.(pt.x, pt.z, { recordRollback: true, immediate: true });
            tp.jumpedThisStroke = true;
            stats.touchJumps += 1;
          }
        }
      }
    } else if (tp.activeSingle) {
      // 单指抬起：若处于画线态收尾提交；若常规态短轻触居中 1:1 区且未按压微动，则单点跳镜
      if (tp.drawingThisStroke) {
        controlApi.touchpadDrawEnd?.();
      } else if (!inAirDrawMode && !tp.jumpedThisStroke && tp.totalSlidePx < 12) {
        const sq = mapTouchpadToCenteredSquare(tp.lastX, tp.lastY);
        if (sq.inSquare) {
          const mm = controlApi.getMinimapEngine?.();
          const pt = mm?.normToWorld?.(sq.nx, sq.ny);
          if (pt) {
            controlApi.focusWorldPoint?.(pt.x, pt.z, { recordRollback: true, immediate: true });
            tp.jumpedThisStroke = true;
            stats.touchJumps += 1;
          }
        }
      }
      tp.activeSingle = false;
      tp.drawingThisStroke = false;
      tp.totalSlidePx = 0;
    }
  }

  const unsubInput = driver.onInput(inp => {
    if (disposed || !inp || !inp.fullReport) return;
    const tele = interactionApi.getTelemetrySnapshot();
    handleTouchpadInput(inp, tele);

    // 瞄准态陀螺仪手腕微调（受 dualsenseGyroEnabled 开关控制）
    if (prefs.dualsenseGyroEnabled && tele?.aimAssistGyroEligible && inp.gyro) {
      const yaw = Number(inp.gyro.yawRate) || 0;
      const pitch = Number(inp.gyro.pitchRate) || 0;
      if (Math.abs(yaw) > 0.06 || Math.abs(pitch) > 0.06) {
        const dxPx = clamp(-yaw * 4.2, -14, 14);
        const dyPx = clamp(-pitch * 4.2, -14, 14);
        controlApi.nudgeAimReticle?.(dxPx, dyPx);
        stats.gyroNudges += 1;
      }
    }
  });

  // 50ms 周期同步遥测 -> 扳机/灯条/5白灯（驱动层自动做脏检查零冗余下发）
  const syncTimer = typeof setInterval === 'function'
    ? setInterval(() => syncTelemetryToHardware(performance.now()), 50)
    : null;

  // 静默重连先前已授权的 DualSense 手柄
  driver.tryReconnect().then(ok => {
    if (ok && !disposed) {
      syncWebHidClaim(driver.getState());
      syncTelemetryToHardware(performance.now());
    }
  }).catch(() => {});

  const debugHandle = Object.freeze({
    driver,
    syncNow: () => syncTelemetryToHardware(performance.now()),
    getStats: () => ({ ...stats }),
    getTouchpadState: () => ({ ...tp }),
  });
  if (typeof window !== 'undefined') {
    window.__SCV_DUALSENSE_LINK__ = debugHandle;
  }

  return function cleanupDualSenseCombatLink() {
    if (disposed) return;
    disposed = true;
    if (syncTimer !== null && typeof clearInterval === 'function') clearInterval(syncTimer);
    unsubState();
    unsubHaptic();
    unsubInput();
    controlApi.setWebHidActive?.(false);
    if (typeof window !== 'undefined') {
      window.removeEventListener('scv-ui-prefs-change', onPrefsChange);
      window.removeEventListener('storage', onPrefsChange);
      if (window.__SCV_DUALSENSE_LINK__ === debugHandle) {
        delete window.__SCV_DUALSENSE_LINK__;
      }
    }
  };
}
