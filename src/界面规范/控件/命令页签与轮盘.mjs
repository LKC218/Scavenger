/**
 * 方案 B 命令盘翻页过渡控制器与方案 A 八扇区军工仪表盘战术轮盘引擎。
 */

import {
  HUD_ICONS,
  WEAPON_ICONS,
  resolveWeaponIconKind,
  readSemanticPalette,
  resolveInputPromptLabel,
} from '../图标与标绘.mjs';
import { degToRad, escapeXmlText } from './常量与基础工具.mjs';

const cmdPageAnimStates = new WeakMap();

/**
 * 同步右下角竖向翻页器滑动指示条的轨道数量、当前索引与通道色调。
 * 就地更新 CSS 变量而非重建节点，以保留平滑过渡动画。
 */
export function syncCmdPagerIndicator(pagerEl, { activeIndex = 0, count = 2, activeTone = 'select' } = {}) {
  if (!pagerEl) return null;
  const total = Math.max(1, Number(count) || 1);
  const clamped = Math.max(0, Math.min(total - 1, Number(activeIndex) || 0));
  let indicator = pagerEl.querySelector('.ui-cmd-pager-indicator');
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = 'ui-cmd-pager-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    pagerEl.prepend(indicator);
  }
  pagerEl.classList.add('has-indicator');
  pagerEl.style.setProperty('--pager-count', String(total));
  pagerEl.style.setProperty('--pager-index', String(clamped));
  pagerEl.dataset.activeTone = activeTone || 'select';
  return indicator;
}

/**
 * 为方案 B 命令盘执行可中断的方向性切页动画（纯 translateY + opacity，支持 reduced-motion）。
 */
export function runCmdPageTransition(gridEl, { direction = 'down', exitLayerEl = null, renderContent }) {
  if (!gridEl || typeof renderContent !== 'function') return;
  const dir = direction === 'up' ? 'up' : 'down';
  let state = cmdPageAnimStates.get(gridEl);
  if (!state) {
    state = { enterTimer: 0, exitTimer: 0, token: 0 };
    cmdPageAnimStates.set(gridEl, state);
  }
  state.token += 1;
  const myToken = state.token;
  if (state.enterTimer) {
    window.clearTimeout(state.enterTimer);
    state.enterTimer = 0;
  }
  if (state.exitTimer) {
    window.clearTimeout(state.exitTimer);
    state.exitTimer = 0;
  }
  if (exitLayerEl) {
    exitLayerEl.replaceChildren();
  }

  const prefersReduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

  if (!prefersReduced && exitLayerEl && gridEl.children.length > 0) {
    const snap = document.createElement('div');
    snap.className = 'ui-cmd-exit-snapshot ui-cmd-grid is-partitioned';
    snap.setAttribute('aria-hidden', 'true');
    for (const child of Array.from(gridEl.children)) {
      const cloned = child.cloneNode(true);
      if (cloned.removeAttribute) cloned.removeAttribute('id');
      cloned.querySelectorAll?.('[id]').forEach(node => node.removeAttribute('id'));
      if (cloned.tagName === 'BUTTON') cloned.setAttribute('tabindex', '-1');
      cloned.querySelectorAll?.('button').forEach(btn => btn.setAttribute('tabindex', '-1'));
      snap.append(cloned);
    }
    snap.classList.add(dir === 'down' ? 'is-exiting-up' : 'is-exiting-down');
    exitLayerEl.append(snap);
    const cleanupExit = () => {
      if (state.token !== myToken) return;
      if (state.exitTimer) {
        window.clearTimeout(state.exitTimer);
        state.exitTimer = 0;
      }
      if (snap.parentNode === exitLayerEl) snap.remove();
    };
    snap.addEventListener('animationend', cleanupExit, { once: true });
    state.exitTimer = window.setTimeout(cleanupExit, 240);
  }

  renderContent();

  gridEl.querySelectorAll('.ui-cmd-wep-card').forEach((card, idx) => {
    card.style.setProperty('--cmd-idx', String(idx));
  });
  gridEl.dataset.cmdPageDir = dir;
  gridEl.classList.remove('is-entering-from-bottom', 'is-entering-from-top');

  if (prefersReduced) {
    gridEl.dataset.cmdPageAnim = 'idle';
    return;
  }

  void gridEl.offsetWidth;
  const enterCls = dir === 'down' ? 'is-entering-from-bottom' : 'is-entering-from-top';
  gridEl.classList.add(enterCls);
  gridEl.dataset.cmdPageAnim = 'running';
  state.enterTimer = window.setTimeout(() => {
    if (state.token !== myToken) return;
    state.enterTimer = 0;
    gridEl.classList.remove('is-entering-from-bottom', 'is-entering-from-top');
    gridEl.dataset.cmdPageAnim = 'idle';
  }, 260);
}

/* ==========================================================================
   V2.2 方案 A：连续八扇区军工仪表盘战术轮盘（纯几何规则 + 共享 SVG 渲染器）
   ========================================================================== */
export const TACTICAL_WHEEL_CONFIG = Object.freeze({
  slotCount: 8,
  deadzonePx: 38,
  innerRadius: 55,
  outerRadius: 134,
  visualRadius: 148,
  edgePaddingPx: 16,
  gapDeg: 2.0,
  sectorAngles: Object.freeze([-90, -45, 0, 45, 90, 135, 180, -135]),
  compassLabels: Object.freeze(['000°', '045°', '090°', '135°', '180°', '225°', '270°', '315°']),
});


/**
 * 纯规则：由相对向量 (dx, dy) 计算无限外延 45° 扇区索引（死区内返回 index: -1）。
 */
export function resolveWheelSectorFromVector(dx, dy, deadzonePx = TACTICAL_WHEEL_CONFIG.deadzonePx) {
  const vx = Number(dx) || 0;
  const vy = Number(dy) || 0;
  const dz = Math.max(0, Number(deadzonePx) || 0);
  const dist = Math.hypot(vx, vy);
  if (dist < dz) {
    return { index: -1, dist, angleDeg: 0, inDeadzone: true };
  }
  const angleDeg = (Math.atan2(vy, vx) * 180) / Math.PI;
  const rel = (((angleDeg + 90 + 22.5) % 360) + 360) % 360;
  const index = Math.floor(rel / 45) % 8;
  return { index, dist, angleDeg, inDeadzone: false };
}

/**
 * 纯规则：按轮盘实际外径与视口安全边距自动内推视觉圆心，确保 16:9 / 21:9 四角零裁切。
 */
export function clampWheelVisualCenter(originPt, boundsW, boundsH, options = {}) {
  const w = Math.max(1, Number(boundsW) || 1208);
  const h = Math.max(1, Number(boundsH) || 680);
  const ox = Number.isFinite(originPt?.x) ? originPt.x : w * 0.5;
  const oy = Number.isFinite(originPt?.y) ? originPt.y : h * 0.5;
  const outerRadius = Number.isFinite(options.outerRadius) ? options.outerRadius : TACTICAL_WHEEL_CONFIG.visualRadius;
  const safePadding = Number.isFinite(options.safePadding) ? options.safePadding : TACTICAL_WHEEL_CONFIG.edgePaddingPx;
  const pad = outerRadius + safePadding;
  const minX = Math.min(w * 0.5, pad);
  const maxX = Math.max(w * 0.5, w - pad);
  const minY = Math.min(h * 0.5, pad);
  const maxY = Math.max(h * 0.5, h - pad);
  const x = Math.max(minX, Math.min(maxX, ox));
  const y = Math.max(minY, Math.min(maxY, oy));
  const offsetX = x - ox;
  const offsetY = y - oy;
  return {
    x,
    y,
    offsetX,
    offsetY,
    clamped: Math.abs(offsetX) > 0.5 || Math.abs(offsetY) > 0.5,
  };
}

/**
 * 纯规则：释放或点击提交前重新校验槽位可执行性（拒绝空槽、禁用态、冷却态）。
 */
export function canCommitWheelSlot(slot) {
  if (!slot || typeof slot !== 'object' || slot.empty || slot.status === 'empty') {
    return { ok: false, status: 'empty', reason: '当前兵种无对应指令' };
  }
  if (slot.status === 'disabled' || slot.disabled) {
    return { ok: false, status: 'disabled', reason: slot.reason || '当前指令不可用' };
  }
  const cdRem = Number(slot.cooldownSec) || 0;
  if (slot.status === 'cooling' || cdRem > 0.05) {
    return {
      ok: false,
      status: 'cooling',
      reason: slot.reason || `冷却中 ${Math.max(0.1, cdRem).toFixed(1)}s`,
    };
  }
  return { ok: true, status: slot.status === 'active' ? 'active' : 'ready', reason: '' };
}

/**
 * 纯几何：生成 SVG 环形扇区路径（rIn ~ rOut，startDeg -> endDeg）。
 */
export function buildWheelAnnularSectorPath(rIn, rOut, startDeg, endDeg) {
  const a0 = degToRad(startDeg);
  const a1 = degToRad(endDeg);
  const x0 = rOut * Math.cos(a0);
  const y0 = rOut * Math.sin(a0);
  const x1 = rOut * Math.cos(a1);
  const y1 = rOut * Math.sin(a1);
  const x2 = rIn * Math.cos(a1);
  const y2 = rIn * Math.sin(a1);
  const x3 = rIn * Math.cos(a0);
  const y3 = rIn * Math.sin(a0);
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${rOut} ${rOut} 0 ${largeArc} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)} A ${rIn} ${rIn} 0 ${largeArc} 0 ${x3.toFixed(2)} ${y3.toFixed(2)} Z`;
}

/**
 * 纯几何：生成 SVG 圆弧路径。
 */
export function buildWheelArcPath(r, startDeg, endDeg) {
  const a0 = degToRad(startDeg);
  const a1 = degToRad(endDeg);
  const x0 = r * Math.cos(a0);
  const y0 = r * Math.sin(a0);
  const x1 = r * Math.cos(a1);
  const y1 = r * Math.sin(a1);
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function buildWheelIconGroupMarkup(iconType, iconName, cx, cy, size, color) {
  const scale = size / 24;
  const tx = (cx - size * 0.5).toFixed(2);
  const ty = (cy - size * 0.5).toFixed(2);
  if (iconType === 'weapon') {
    const resolved = resolveWeaponIconKind(iconName);
    const d = WEAPON_ICONS[resolved]?.d || WEAPON_ICONS.cannon.d;
    return `<g transform="translate(${tx},${ty}) scale(${scale.toFixed(4)})"><path d="${d}" fill="${color}" fill-rule="evenodd"/></g>`;
  }
  const strokes = HUD_ICONS[iconName] || HUD_ICONS.focus;
  const inner = strokes.map(d => `<path d="${d}"/>`).join('');
  return `<g transform="translate(${tx},${ty}) scale(${scale.toFixed(4)})" fill="none" stroke="${color}" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;
}

function resolveWheelToneColor(tone, pal) {
  if (tone === 'ground') return pal.ground;
  if (tone === 'heli') return pal.heli;
  if (tone === 'plane') return pal.plane;
  if (tone === 'danger') return pal.danger;
  if (tone === 'warn') return pal.warn;
  if (tone === 'safe') return pal.safe;
  if (tone === 'select') return pal.select;
  return pal.textSecondary;
}

function resolveWheelCenterReadout(model, slots, hoveredIndex, interactionMode, pal, inputCtx = {}) {
  const isGp = inputCtx.inputMode === 'gamepad';
  const style = inputCtx.gamepadStyle === 'xbox' ? 'xbox' : 'ps5';
  const swap = Boolean(inputCtx.psConfirmSwap);
  const wheelHoldLbl = isGp ? resolveInputPromptLabel('l1_r1', { mode: 'gamepad', style, psConfirmSwap: swap }) : 'Space';
  const cancelLbl = isGp ? resolveInputPromptLabel('cancel', { mode: 'gamepad', style, psConfirmSwap: swap }) : 'ESC';
  const eyebrowBase = model?.eyebrow || '战术轮盘';
  const eyebrowColor = resolveWheelToneColor(model?.eyebrowTone || 'select', pal);
  if (hoveredIndex < 0 || hoveredIndex >= 8) {
    const isFlick = interactionMode === 'hold_flick';
    return {
      eyebrow: eyebrowBase,
      eyebrowColor,
      title: isFlick ? '死区取消' : '战术轮盘',
      sub: isFlick ? (isGp ? '松开取消 · 推 RS 甩选' : '松开取消 · 划向扇区') : `触发 · ${cancelLbl} 退出`,
      subColor: pal.textMuted,
      ringColor: 'rgba(255, 255, 255, 0.28)',
    };
  }
  const slot = slots[hoveredIndex];
  const slotKeyDisp = isGp && slot?.gpKey
    ? resolveInputPromptLabel(slot.gpKey, { mode: 'gamepad', style, psConfirmSwap: swap })
    : (slot?.key || '-');
  if (!slot || slot.empty || slot.status === 'empty') {
    return {
      eyebrow: `${eyebrowBase} · ${TACTICAL_WHEEL_CONFIG.compassLabels[hoveredIndex]}`,
      eyebrowColor: pal.textMuted,
      title: '空置槽位',
      sub: '当前兵种无对应指令',
      subColor: pal.textMuted,
      ringColor: 'rgba(255, 255, 255, 0.16)',
    };
  }
  const commit = canCommitWheelSlot(slot);
  if (commit.status === 'disabled') {
    return {
      eyebrow: `${slotKeyDisp} · 不可用`,
      eyebrowColor: pal.danger,
      title: slot.label || '',
      sub: commit.reason,
      subColor: pal.danger,
      ringColor: pal.danger,
    };
  }
  if (commit.status === 'cooling') {
    return {
      eyebrow: `${slotKeyDisp} · 冷却中`,
      eyebrowColor: pal.warn,
      title: slot.label || '',
      sub: `${commit.reason} · 不可触发`,
      subColor: pal.warn,
      ringColor: pal.warn,
    };
  }
  if (commit.status === 'active') {
    return {
      eyebrow: `${slotKeyDisp} · 已激活`,
      eyebrowColor: pal.safe,
      title: slot.label || '',
      sub: slot.activeHint || (interactionMode === 'hold_flick' ? `松开 ${wheelHoldLbl} 切换` : '触发切换状态'),
      subColor: pal.safe,
      ringColor: pal.select,
    };
  }
  return {
    eyebrow: `${slotKeyDisp} · ${slot.modeTag || '指令'}`,
    eyebrowColor: pal.select,
    title: slot.label || '',
    sub: slot.readyHint || (interactionMode === 'hold_flick' ? `松开 ${wheelHoldLbl} 执行` : '立即执行'),
    subColor: pal.selectInner,
    ringColor: pal.select,
  };
}

let wheelHatchUid = 0;

/**
 * 共享方案 A（连续八扇区军工仪表盘）SVG 渲染器。
 * 供 `/play` 实战轮盘与 `/ui-spec` 活体规范台 100% 同源复用；零 backdrop-filter、零 transform:scale、零 UI 提示音。
 */
export function renderTacticalWheel(containerEl, model = {}, options = {}) {
  if (!containerEl) return null;
  const pal = readSemanticPalette();
  const slots = Array.from({ length: 8 }, (_, i) => (Array.isArray(model?.slots) ? model.slots[i] || null : null));
  const hoveredIndex = Number.isInteger(options.hoveredIndex) ? options.hoveredIndex : -1;
  const interactionMode = options.interactionMode || 'tap_click';
  const hasPointerAngle = Boolean(options.hasPointerAngle);
  const pointerAngleDeg = Number.isFinite(options.pointerAngleDeg) ? options.pointerAngleDeg : 0;
  const hatchId = containerEl.dataset.wheelHatchId || `ui-wheel-hatch-${++wheelHatchUid}`;
  containerEl.dataset.wheelHatchId = hatchId;

  const { innerRadius: rIn, outerRadius: rOut, gapDeg, sectorAngles } = TACTICAL_WHEEL_CONFIG;
  const bodyDs = typeof document !== 'undefined' ? document.body?.dataset : null;
  const inputCtx = {
    inputMode: options.inputMode || bodyDs?.inputMode || 'kbm',
    gamepadStyle: options.gamepadStyle || bodyDs?.gamepadStyle || 'ps5',
    psConfirmSwap: options.psConfirmSwap ?? (bodyDs?.psConfirmSwap === '1'),
  };
  const center = resolveWheelCenterReadout(model, slots, hoveredIndex, interactionMode, pal, inputCtx);

  let outerTicks = `<circle cx="0" cy="0" r="${rOut + 6}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>`;
  for (let a = 0; a < 360; a += 15) {
    const isBoundary = ((a + 22.5) % 45) === 0;
    const r1 = rOut + 3;
    const r2 = rOut + (isBoundary ? 9 : 6);
    const rad = degToRad(a);
    outerTicks += `<line x1="${(r1 * Math.cos(rad)).toFixed(1)}" y1="${(r1 * Math.sin(rad)).toFixed(1)}" x2="${(r2 * Math.cos(rad)).toFixed(1)}" y2="${(r2 * Math.sin(rad)).toFixed(1)}" stroke="${isBoundary ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.10)'}" stroke-width="${isBoundary ? 1.2 : 1}"/>`;
  }

  const sectorMarkup = sectorAngles.map((cDeg, idx) => {
    const slot = slots[idx];
    const a0 = cDeg - 22.5 + gapDeg * 0.5;
    const a1 = cDeg + 22.5 - gapDeg * 0.5;
    const isHov = hoveredIndex === idx;
    const pathD = buildWheelAnnularSectorPath(rIn, rOut, a0, a1);

    if (!slot || slot.empty || slot.status === 'empty') {
      return `
        <g class="ui-wheel-slot is-empty${isHov ? ' is-hovered' : ''}" data-sector-index="${idx}" data-slot-state="empty" role="menuitem" aria-disabled="true">
          <path class="ui-wheel-sector-bg" d="${pathD}" fill="rgba(13,14,20,0.52)" stroke="${isHov ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.06)'}" stroke-width="1"/>
          <path d="${buildWheelArcPath((rIn + rOut) * 0.5, cDeg - 7, cDeg + 7)}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1.5" stroke-dasharray="2 3"/>
        </g>`;
    }

    const commit = canCommitWheelSlot(slot);
    const isDis = commit.status === 'disabled';
    const isCool = commit.status === 'cooling';
    const isAct = commit.status === 'active';
    const isDanger = slot.tone === 'danger';

    let fill = 'rgba(19, 20, 28, 0.94)';
    let stroke = 'rgba(255, 255, 255, 0.16)';
    let strokeW = 1;
    if (isDis) {
      fill = 'rgba(14, 15, 22, 0.92)';
      stroke = 'rgba(255, 82, 102, 0.26)';
    } else if (isAct) {
      fill = 'rgba(20, 34, 34, 0.95)';
      stroke = 'rgba(60, 214, 159, 0.58)';
    } else if (isDanger) {
      fill = 'rgba(34, 18, 24, 0.94)';
      stroke = 'rgba(255, 82, 102, 0.36)';
    }
    if (isHov) {
      if (isDis || isCool) {
        fill = 'rgba(42, 19, 26, 0.96)';
        stroke = pal.danger;
        strokeW = 1.8;
      } else {
        fill = 'rgba(46, 41, 24, 0.96)';
        stroke = pal.select;
        strokeW = 1.8;
      }
    }

    const rad = degToRad(cDeg);
    const midR = 91;
    const mx = midR * Math.cos(rad);
    const my = midR * Math.sin(rad);
    // 严格 8 方位同心正八点外弧骑缝微键帽（r = rOut = 134，零角度偏移）
    const kbdR = rOut;
    const kx = kbdR * Math.cos(rad);
    const ky = kbdR * Math.sin(rad);

    const iconColor = isDis
      ? '#646a7a'
      : (isHov && !isCool)
        ? pal.selectInner
        : isAct
          ? pal.safe
          : isDanger
            ? pal.danger
            : (slot.tone && slot.tone !== 'neutral' ? resolveWheelToneColor(slot.tone, pal) : '#d8dce6');
    const textColor = isDis ? '#757b8c' : (isHov && !isCool ? pal.selectInner : pal.textPrimary);

    const activeInnerArc = isAct
      ? `<path class="ui-wheel-active-arc" d="${buildWheelAnnularSectorPath(rIn + 1.5, rIn + 6.5, a0 + 1.5, a1 - 1.5)}" fill="${pal.safe}"/>`
      : '';
    const hoverOuterArc = isHov
      ? `<path class="ui-wheel-hover-arc" d="${buildWheelArcPath(rOut + 1.5, a0, a1)}" fill="none" stroke="${(isDis || isCool) ? pal.danger : pal.select}" stroke-width="3.2" stroke-linecap="round"/>`
      : '';

    let coolOverlay = '';
    if (isCool) {
      const cdRem = Math.max(0.05, Number(slot.cooldownSec) || 0.1);
      const cdTotal = Math.max(cdRem, Number(slot.cooldownTotalSec) || cdRem);
      const ratio = Math.max(0.05, Math.min(1, cdRem / cdTotal));
      const sweepEnd = a0 + (a1 - a0) * ratio;
      coolOverlay = `
        <path d="${buildWheelAnnularSectorPath(rIn + 1, rOut - 1, a0, sweepEnd)}" fill="rgba(255, 184, 0, 0.22)"/>
        <path d="${buildWheelArcPath(rIn + 4, a0, sweepEnd)}" fill="none" stroke="${pal.warn}" stroke-width="3"/>`;
    }

    const hatchOverlay = isDis ? `<path d="${pathD}" fill="url(#${hatchId})"/>` : '';
    const kbdBg = isHov && !isDis && !isCool ? pal.select : '#0d0e13';
    const kbdFg = isHov && !isDis && !isCool ? '#0d0e13' : pal.textSecondary;
    const kbdStroke = isHov
      ? ((isDis || isCool) ? pal.danger : pal.select)
      : (isAct ? pal.safe : 'rgba(255,255,255,0.28)');
    const subText = isCool
      ? `${(Number(slot.cooldownSec) || 0).toFixed(1)}s`
      : isDis
        ? (slot.charge === '0' ? '0 发' : '禁用')
        : (slot.charge || '');
    const subColor = isCool ? pal.warn : isDis ? pal.danger : (isAct ? pal.safe : '#9aa0b0');

    const cls = [
      'ui-wheel-slot',
      isHov ? 'is-hovered' : '',
      isAct ? 'is-active' : '',
      isCool ? 'is-cooling' : '',
      isDis ? 'is-disabled' : '',
      isDanger ? 'is-danger' : '',
    ].filter(Boolean).join(' ');

    const resolvedSlotKey = inputCtx.inputMode === 'gamepad' && slot.gpKey
      ? resolveInputPromptLabel(slot.gpKey, {
          mode: 'gamepad',
          style: inputCtx.gamepadStyle,
          psConfirmSwap: inputCtx.psConfirmSwap,
          kbmLabel: slot.key || '',
        })
      : (slot.key || '');
    const keyLabel = escapeXmlText(resolvedSlotKey);
    const mainLabel = escapeXmlText(slot.label || '');
    const subLabel = escapeXmlText(subText);
    const hasSub = Boolean(subLabel);
    const iconY = hasSub ? my - 13 : my - 8;
    const labelY = hasSub ? my + 6 : my + 11;
    const subY = my + 18;
    const rawKeyLen = String(resolvedSlotKey || '').length;
    const kbdW = rawKeyLen >= 5 ? 36 : (rawKeyLen >= 4 ? 30 : (rawKeyLen >= 3 ? 25 : (rawKeyLen >= 2 ? 20 : 15)));
    const kbdH = 14;

    return `
      <g class="${cls}" data-sector-index="${idx}" data-wheel-action="${escapeXmlText(slot.id || '')}" data-slot-state="${commit.status}" role="menuitem" aria-disabled="${isDis || isCool ? 'true' : 'false'}">
        <path class="ui-wheel-sector-bg" d="${pathD}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeW}"/>
        ${hatchOverlay}
        ${coolOverlay}
        ${activeInnerArc}
        ${hoverOuterArc}
        ${buildWheelIconGroupMarkup(slot.iconType || 'hud', slot.iconName || 'focus', mx, iconY, 17, iconColor)}
        <text x="${mx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" fill="${textColor}" font-size="11" font-weight="800" font-family="var(--ui-font-sans)">${mainLabel}</text>
        ${hasSub ? `<text x="${mx.toFixed(1)}" y="${subY.toFixed(1)}" text-anchor="middle" fill="${subColor}" font-size="9.5" font-weight="800" font-family="var(--ui-font-mono)">${subLabel}</text>` : ''}
        ${keyLabel ? `<g class="ui-wheel-keycap" transform="translate(${kx.toFixed(1)},${ky.toFixed(1)})">
          <rect x="${(-kbdW * 0.5).toFixed(1)}" y="${(-kbdH * 0.5).toFixed(1)}" width="${kbdW}" height="${kbdH}" rx="3" fill="${kbdBg}" stroke="${kbdStroke}" stroke-width="1"/>
          <text x="0" y="2.9" text-anchor="middle" fill="${kbdFg}" font-size="8.5" font-weight="900" font-family="var(--ui-font-mono)">${keyLabel}</text>
        </g>` : ''}
      </g>`;
  }).join('');

  let pointerNeedle = '';
  if (hasPointerAngle && hoveredIndex >= 0) {
    const pr = degToRad(pointerAngleDeg);
    const p1x = (50 * Math.cos(pr)).toFixed(1);
    const p1y = (50 * Math.sin(pr)).toFixed(1);
    const p2x = (43 * Math.cos(pr - 0.14)).toFixed(1);
    const p2y = (43 * Math.sin(pr - 0.14)).toFixed(1);
    const p3x = (43 * Math.cos(pr + 0.14)).toFixed(1);
    const p3y = (43 * Math.sin(pr + 0.14)).toFixed(1);
    pointerNeedle = `<polygon class="ui-wheel-needle" points="${p1x},${p1y} ${p2x},${p2y} ${p3x},${p3y}" fill="${center.ringColor}"/>`;
  }

  const hubMarkup = `
    <g class="ui-wheel-center" data-wheel-cancel="1" role="button" aria-label="中心取消死区">
      <circle cx="0" cy="0" r="49" fill="#12131b" stroke="${center.ringColor}" stroke-width="1.6"/>
      <circle cx="0" cy="0" r="${TACTICAL_WHEEL_CONFIG.deadzonePx}" fill="none" stroke="rgba(255,255,255,0.09)" stroke-dasharray="3 3" stroke-width="1"/>
      ${pointerNeedle}
      <text x="0" y="-15" text-anchor="middle" fill="${center.eyebrowColor}" font-size="8.8" font-weight="800" font-family="var(--ui-font-mono)">${escapeXmlText(String(center.eyebrow || '').slice(0, 12))}</text>
      <text x="0" y="4" text-anchor="middle" fill="${pal.textPrimary}" font-size="13" font-weight="800" font-family="var(--ui-font-sans)">${escapeXmlText(center.title)}</text>
      <text x="0" y="18" text-anchor="middle" fill="${center.subColor}" font-size="8.6" font-weight="700" font-family="var(--ui-font-mono)">${escapeXmlText(String(center.sub || '').slice(0, 12))}</text>
    </g>`;

  containerEl.innerHTML = `
    <svg class="ui-wheel-svg" width="296" height="296" viewBox="-148 -148 296 296" role="menu" aria-label="8 槽战术指令轮盘">
      <defs>
        <pattern id="${hatchId}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
          <line x1="0" y1="0" x2="0" y2="7" stroke="rgba(255,255,255,0.09)" stroke-width="2"/>
        </pattern>
      </defs>
      ${outerTicks}
      ${sectorMarkup}
      ${hubMarkup}
    </svg>`;

  if (typeof options.onSelect === 'function') {
    containerEl.querySelectorAll('.ui-wheel-slot').forEach(node => {
      node.addEventListener('click', e => {
        e.stopPropagation();
        const idx = Number(node.dataset.sectorIndex);
        options.onSelect(slots[idx] || null, idx);
      });
    });
  }
  if (typeof options.onCancel === 'function') {
    containerEl.querySelector('[data-wheel-cancel]')?.addEventListener('click', e => {
      e.stopPropagation();
      options.onCancel();
    });
  }
  return containerEl.querySelector('.ui-wheel-svg');
}

/**
 * 绘制战术轮盘边角内推「按键原点 → 视觉圆心」偏移虚线与无限外延甩选方向射线。
 */
export function renderTacticalWheelRay(raySvgEl, {
  open = false,
  originPt = null,
  visualCenter = null,
  pointerPt = null,
  hoveredIndex = -1,
  slots = [],
  isLiveFlick = false,
} = {}) {
  if (!raySvgEl) return;
  if (!open || !originPt || !visualCenter) {
    raySvgEl.innerHTML = '';
    return;
  }
  const pal = readSemanticPalette();
  const parts = [];
  const offsetDist = Math.hypot(visualCenter.x - originPt.x, visualCenter.y - originPt.y);
  if (offsetDist > 2) {
    parts.push(`
      <line x1="${originPt.x.toFixed(1)}" y1="${originPt.y.toFixed(1)}" x2="${visualCenter.x.toFixed(1)}" y2="${visualCenter.y.toFixed(1)}"
            stroke="${pal.ground}" stroke-opacity="0.52" stroke-width="1.2" stroke-dasharray="4 3"/>
      <g class="ui-wheel-origin-mark" transform="translate(${originPt.x.toFixed(1)},${originPt.y.toFixed(1)})">
        <circle cx="0" cy="0" r="3.5" fill="none" stroke="${pal.ground}" stroke-width="1.4"/>
        <line x1="-7" y1="0" x2="7" y2="0" stroke="${pal.ground}" stroke-width="1.1"/>
        <line x1="0" y1="-7" x2="0" y2="7" stroke="${pal.ground}" stroke-width="1.1"/>
      </g>`);
  }
  if (pointerPt && hoveredIndex >= 0) {
    const refCenter = isLiveFlick ? originPt : visualCenter;
    const dist = Math.hypot(pointerPt.x - refCenter.x, pointerPt.y - refCenter.y);
    if (dist >= TACTICAL_WHEEL_CONFIG.deadzonePx) {
      const slot = Array.isArray(slots) ? slots[hoveredIndex] : null;
      const commit = canCommitWheelSlot(slot);
      const rayCol = commit.status === 'empty'
        ? 'rgba(255,255,255,0.22)'
        : (commit.status === 'disabled' || commit.status === 'cooling')
          ? pal.danger
          : pal.select;
      parts.push(`
        <line x1="${refCenter.x.toFixed(1)}" y1="${refCenter.y.toFixed(1)}" x2="${pointerPt.x.toFixed(1)}" y2="${pointerPt.y.toFixed(1)}"
              stroke="${rayCol}" stroke-opacity="0.72" stroke-width="1.5" stroke-dasharray="5 4"/>
        <circle cx="${pointerPt.x.toFixed(1)}" cy="${pointerPt.y.toFixed(1)}" r="3.5" fill="${rayCol}"/>`);
    }
  }
  raySvgEl.innerHTML = parts.join('');
}

/* ==========================================================================
   V2.2 跨页共享载具参数详情组件（.ui-vd-card 完整/窄栏档 + .ui-vd-hover 悬停精简档）
   ========================================================================== */
