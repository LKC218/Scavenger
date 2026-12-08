/**
 * Code SSOT V2.3 物理弹力流体（M2 Kinetic Spring）动效控制器与交互原语。
 */

import {
  UI_MOTION_LABELS,
  UI_GLASS_LABELS,
  VALID_GLASS_MODES,
  UI_MOTION_SPEC,
  VALID_MOTION_LEVELS,
  isUiMotionReduced,
} from './常量与基础工具.mjs';

/**
 * 创建全局动效档位控制器（spring / esports / reduced），同步 data-ui-motion 属性与分段按钮。
 */
export function createUiMotionController(targetEl = document.documentElement, options = {}) {
  const {
    defaultLevel = 'spring',
    segContainer = null,
    onChange = null,
  } = options;

  const host = targetEl || document.documentElement;
  let currentLevel = VALID_MOTION_LEVELS.has(host.dataset.uiMotion)
    ? host.dataset.uiMotion
    : (VALID_MOTION_LEVELS.has(defaultLevel) ? defaultLevel : 'spring');

  function syncSegButtons(level) {
    if (!segContainer) return;
    segContainer.querySelectorAll('[data-motion]').forEach(btn => {
      const hit = btn.dataset.motion === level;
      btn.classList.toggle('active', hit);
      btn.classList.toggle('is-active', hit);
      btn.setAttribute('aria-pressed', String(hit));
    });
  }

  function setLevel(level, opts = {}) {
    const { silent = false } = opts;
    if (!VALID_MOTION_LEVELS.has(level)) return currentLevel;
    currentLevel = level;
    host.dataset.uiMotion = level;
    syncSegButtons(level);
    if (!silent) {
      onChange?.({ level, label: UI_MOTION_LABELS[level] });
    }
    return currentLevel;
  }

  const onSegClick = e => {
    const btn = e.target?.closest?.('[data-motion]');
    if (btn) setLevel(btn.dataset.motion, { silent: false });
  };
  if (segContainer) {
    segContainer.addEventListener('click', onSegClick);
  }

  setLevel(currentLevel, { silent: true });
  const segFlip = segContainer && options.flip !== false
    ? enhanceSegmentedFlip(segContainer)
    : null;

  return Object.freeze({
    getLevel: () => currentLevel,
    setLevel,
    isReduced: () => isUiMotionReduced(host),
    isEsports: () => currentLevel === 'esports',
    updateFlip: () => segFlip?.update(),
    destroy: () => {
      segFlip?.destroy();
      if (segContainer) segContainer.removeEventListener('click', onSegClick);
    },
  });
}

/**
 * 创建全局 HUD 材质控制器（glass 轻烟炭毛玻璃 / solid 极速实底），同步 data-ui-glass 属性与分段按钮。
 */
export function createUiGlassController(targetEl = document.documentElement, options = {}) {
  const {
    defaultMode = 'glass',
    segContainer = null,
    onChange = null,
  } = options;

  const host = targetEl || document.documentElement;
  let currentMode = VALID_GLASS_MODES.has(host.dataset.uiGlass)
    ? host.dataset.uiGlass
    : (VALID_GLASS_MODES.has(defaultMode) ? defaultMode : 'glass');

  function isSystemReducedTransparency() {
    try {
      return Boolean(window.matchMedia?.('(prefers-reduced-transparency: reduce)')?.matches);
    } catch {
      return false;
    }
  }

  function syncSegButtons(mode) {
    if (!segContainer) return;
    segContainer.querySelectorAll('[data-glass]').forEach(btn => {
      const hit = btn.dataset.glass === mode;
      btn.classList.toggle('active', hit);
      btn.classList.toggle('is-active', hit);
      btn.setAttribute('aria-pressed', String(hit));
    });
  }

  function setMode(mode, opts = {}) {
    const { silent = false } = opts;
    if (!VALID_GLASS_MODES.has(mode)) return currentMode;
    currentMode = mode;
    host.dataset.uiGlass = mode;
    syncSegButtons(mode);
    if (!silent) {
      onChange?.({ mode, label: UI_GLASS_LABELS[mode] });
    }
    return currentMode;
  }

  const onSegClick = e => {
    const btn = e.target?.closest?.('[data-glass]');
    if (btn) setMode(btn.dataset.glass, { silent: false });
  };
  if (segContainer) {
    segContainer.addEventListener('click', onSegClick);
  }

  setMode(currentMode, { silent: true });
  const segFlip = segContainer && options.flip !== false
    ? enhanceSegmentedFlip(segContainer)
    : null;

  return Object.freeze({
    getMode: () => currentMode,
    setMode,
    isSolid: () => currentMode === 'solid' || isSystemReducedTransparency(),
    isGlass: () => currentMode === 'glass' && !isSystemReducedTransparency(),
    isSystemReducedTransparency,
    updateFlip: () => segFlip?.update(),
    destroy: () => {
      segFlip?.destroy();
      if (segContainer) segContainer.removeEventListener('click', onSegClick);
    },
  });
}

const overlayMotionStates = new WeakMap();

/**
 * 读取节点当前生效的 --ui-motion-scale（兼容实验室慢放与 esports/reduced 档位）。
 */
function resolveMotionScale(el) {
  if (isUiMotionReduced(el)) return 0;
  try {
    const raw = getComputedStyle(el || document.documentElement).getPropertyValue('--ui-motion-scale').trim();
    const num = Number.parseFloat(raw);
    if (Number.isFinite(num) && num > 0) return num;
  } catch {
    // 忽略非 DOM 或脱离文档上下文
  }
  const host = el?.closest?.('[data-ui-motion]') || document.documentElement;
  return host?.dataset?.uiMotion === 'esports' ? 0.42 : 1;
}

/**
 * 统一可中断弹层/抽屉进退场控制器（V2.3）：
 * - open=true：立即打断未结束退场，移除 .is-leaving 并设 hidden=false 播放入场动画；
 * - open=false：在 reduced 档瞬间隐藏，否则挂 .is-leaving 播放快撤离场，结束后设 hidden=true（中途再开可无闪烁打断）。
 * 支持同时传入 backdropEl + panelEl，也支持仅传其一（如独立暂停抽屉 backdropEl=null）。
 */
export function toggleOverlayMotion(backdropEl, panelEl, open, options = {}) {
  const anchor = backdropEl || panelEl;
  if (!anchor) return { open: Boolean(open), leaving: false, skipped: true };

  let st = overlayMotionStates.get(anchor);
  if (!st) {
    st = { token: 0, timerId: 0, cleanupEnd: null, leaving: false };
    overlayMotionStates.set(anchor, st);
  }

  const clearPending = () => {
    if (st.timerId) {
      window.clearTimeout(st.timerId);
      st.timerId = 0;
    }
    if (st.cleanupEnd) {
      st.cleanupEnd();
      st.cleanupEnd = null;
    }
  };

  st.token += 1;
  const myToken = st.token;
  clearPending();

  const targets = [];
  if (backdropEl) targets.push(backdropEl);
  if (panelEl && panelEl !== backdropEl) targets.push(panelEl);

  if (open) {
    const wasLeaving = st.leaving || targets.some(el => el.classList.contains('is-leaving'));
    st.leaving = false;
    targets.forEach(el => el.classList.remove('is-leaving'));
    anchor.hidden = false;
    if (panelEl && panelEl !== anchor && panelEl.hidden) {
      panelEl.hidden = false;
    }
    if (wasLeaving) {
      // 中途打断退场时强制重排一次，确保重新播放入场动画而非停在离场帧
      void (panelEl || anchor).offsetWidth;
    }
    options.onOpened?.();
    return { open: true, leaving: false, interrupted: wasLeaving, skipped: false };
  }

  if (anchor.hidden && !st.leaving) {
    targets.forEach(el => el.classList.remove('is-leaving'));
    return { open: false, leaving: false, skipped: true };
  }

  const scale = options.immediate ? 0 : resolveMotionScale(panelEl || anchor);
  if (scale <= 0.02) {
    st.leaving = false;
    targets.forEach(el => el.classList.remove('is-leaving'));
    anchor.hidden = true;
    if (panelEl && panelEl !== anchor && options.hidePanel) {
      panelEl.hidden = true;
    }
    options.onClosed?.();
    return { open: false, leaving: false, skipped: true };
  }

  const baseExitMs = Number(options.exitDurationMs) || UI_MOTION_SPEC.durationsMs.exit;
  const durMs = Math.max(40, Math.round(baseExitMs * scale));
  st.leaving = true;
  targets.forEach(el => el.classList.add('is-leaving'));

  const finishClose = () => {
    if (st.token !== myToken) return;
    clearPending();
    st.leaving = false;
    targets.forEach(el => el.classList.remove('is-leaving'));
    anchor.hidden = true;
    if (panelEl && panelEl !== anchor && options.hidePanel) {
      panelEl.hidden = true;
    }
    options.onClosed?.();
  };

  const watchEl = panelEl || backdropEl;
  const onAnimEnd = ev => {
    if (ev.target !== watchEl) return;
    finishClose();
  };
  watchEl.addEventListener('animationend', onAnimEnd);
  st.cleanupEnd = () => watchEl.removeEventListener('animationend', onAnimEnd);
  st.timerId = window.setTimeout(finishClose, durMs + 50);

  return { open: false, leaving: true, durMs, skipped: false };
}

const segmentedFlipInstances = new WeakMap();

/**
 * 零侵入升级存量 .ui-seg / .ui-size-seg / .ui-skew-tabs 为共享弹簧 FLIP 滑块（V2.3）。
 * 自动挂载 .is-flip-enhanced 与 .ui-flip-ink，监听点击、MutationObserver 与 ResizeObserver，不改原业务事件。
 */
export function enhanceSegmentedFlip(containerEl, options = {}) {
  if (!containerEl) return null;
  const existing = segmentedFlipInstances.get(containerEl);
  if (existing) {
    existing.update();
    return existing;
  }

  const {
    itemSelector = 'button, [role="tab"]',
    activeSelector = '.is-active, .active, [aria-selected="true"], [aria-pressed="true"]',
  } = options;

  containerEl.classList.add('is-flip-enhanced');
  let ink = containerEl.querySelector(':scope > .ui-flip-ink');
  if (!ink) {
    ink = document.createElement('span');
    ink.className = 'ui-flip-ink';
    ink.setAttribute('aria-hidden', 'true');
    containerEl.prepend(ink);
  }

  let ready = false;
  let rafPending = 0;

  const findActive = () => {
    const items = Array.from(containerEl.querySelectorAll(itemSelector));
    return items.find(el => el.matches(activeSelector)) || items[0] || null;
  };

  function update(explicitEl = null) {
    const active = explicitEl || findActive();
    if (!active) return false;
    const w = active.offsetWidth;
    const h = active.offsetHeight;
    if (w <= 0 || h <= 0) return false;
    const x = active.offsetLeft;
    const y = active.offsetTop;
    ink.style.width = `${w}px`;
    ink.style.height = `${h}px`;
    ink.style.setProperty('--flip-x', `${x}px`);
    ink.style.setProperty('--flip-y', `${y}px`);
    ink.dataset.flipX = String(Math.round(x));
    ink.dataset.flipY = String(Math.round(y));
    ink.dataset.flipW = String(Math.round(w));
    if (!ready) {
      ready = true;
      requestAnimationFrame(() => {
        if (containerEl.isConnected) containerEl.classList.add('is-flip-ready');
      });
    }
    return true;
  }

  const scheduleUpdate = () => {
    if (rafPending) return;
    rafPending = requestAnimationFrame(() => {
      rafPending = 0;
      update();
    });
  };

  let mo = null;
  if (typeof MutationObserver === 'function') {
    mo = new MutationObserver(scheduleUpdate);
    mo.observe(containerEl, {
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'aria-pressed', 'aria-selected'],
    });
  }

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(scheduleUpdate);
    ro.observe(containerEl);
  }

  const onResize = () => scheduleUpdate();
  window.addEventListener('resize', onResize, { passive: true });
  requestAnimationFrame(() => update());

  const api = Object.freeze({
    ink,
    update,
    destroy: () => {
      if (rafPending) cancelAnimationFrame(rafPending);
      mo?.disconnect();
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
      segmentedFlipInstances.delete(containerEl);
    },
  });
  segmentedFlipInstances.set(containerEl, api);
  return api;
}

/**
 * 共享元素 FLIP 滑块指示器（.ui-flip-strip + .ui-flip-ink）。
 * 仅驱动 translate3d 与 width，自动监听 ResizeObserver 防止宽屏切换错位。
 */
export function attachFlipIndicator(stripEl, options = {}) {
  if (!stripEl) return null;
  const {
    inkSelector = '.ui-flip-ink',
    itemSelector = 'button, [role="tab"]',
    activeSelector = '.is-active, .active, [aria-selected="true"]',
  } = options;

  let ink = stripEl.querySelector(inkSelector);
  if (!ink) {
    ink = document.createElement('span');
    ink.className = 'ui-flip-ink';
    ink.setAttribute('aria-hidden', 'true');
    stripEl.prepend(ink);
  }

  function update(explicitEl = null) {
    const active = explicitEl
      || stripEl.querySelector(`${itemSelector}`.split(',').map(s => `${s.trim()}:is(${activeSelector})`).join(', '))
      || stripEl.querySelector(activeSelector)
      || stripEl.querySelector(itemSelector);
    if (!active) return false;
    const x = active.offsetLeft;
    const w = active.offsetWidth;
    if (w <= 0) return false;
    ink.style.width = `${w}px`;
    ink.style.transform = `translate3d(${x}px, 0, 0)`;
    return true;
  }

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => update());
    ro.observe(stripEl);
  }
  const onResize = () => update();
  window.addEventListener('resize', onResize, { passive: true });
  requestAnimationFrame(() => update());

  return Object.freeze({
    ink,
    update,
    destroy: () => {
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
    },
  });
}

/**
 * 为 .ui-spotlight 或指定目标绑定鼠标跟随径向高光（被动 pointermove 写入 --mx / --my）。
 */
export function attachPointerSpotlight(targetOrSelector = '.ui-spotlight', root = document) {
  const elements = typeof targetOrSelector === 'string'
    ? Array.from((root || document).querySelectorAll(targetOrSelector))
    : (Array.isArray(targetOrSelector) ? targetOrSelector : (targetOrSelector ? [targetOrSelector] : []));

  const cleanups = [];
  for (const el of elements) {
    if (!el || typeof el.addEventListener !== 'function') continue;
    const onMove = e => {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      el.style.setProperty('--mx', `${(e.clientX - rect.left).toFixed(1)}px`);
      el.style.setProperty('--my', `${(e.clientY - rect.top).toFixed(1)}px`);
    };
    el.addEventListener('pointermove', onMove, { passive: true });
    cleanups.push(() => el.removeEventListener('pointermove', onMove));
  }

  return Object.freeze({
    count: cleanups.length,
    destroy: () => cleanups.forEach(fn => fn()),
  });
}

const numberDeltaTokens = new WeakMap();

/**
 * 物理弹力数值跳动插值器（用于战备读数、装甲/火力/燃油统计及遥测差值）。
 * 自动中断同节点旧动画，reduced 模式下瞬间落位。
 */
export function animateNumberDelta(el, fromVal, toVal, options = {}) {
  if (!el) return () => {};
  const from = Number(fromVal);
  const to = Number(toVal);
  const {
    durationMs = UI_MOTION_SPEC.durationsMs.standard,
    decimals = 0,
    prefix = '',
    suffix = '',
    formatter = null,
  } = options;

  const format = v => (typeof formatter === 'function'
    ? formatter(v)
    : `${prefix}${decimals > 0 ? v.toFixed(decimals) : Math.round(v)}${suffix}`);

  const token = (numberDeltaTokens.get(el) || 0) + 1;
  numberDeltaTokens.set(el, token);

  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to || isUiMotionReduced(el)) {
    el.textContent = format(Number.isFinite(to) ? to : 0);
    return () => {};
  }

  const host = el.closest?.('[data-ui-motion]') || document.documentElement;
  const speedScale = host?.dataset?.uiMotion === 'esports' ? 0.45 : 1;
  const dur = Math.max(40, Number(durationMs) * speedScale);
  const start = performance.now();
  let rafId = 0;

  const tick = now => {
    if (numberDeltaTokens.get(el) !== token) return;
    const t = Math.min(1, (now - start) / dur);
    // 轻阻尼弹力缓出（末端精准收敛至目标值，无反复震荡）
    const eased = 1 - Math.pow(1 - t, 3);
    const val = from + (to - from) * eased;
    el.textContent = format(t >= 1 ? to : val);
    if (t < 1) {
      rafId = requestAnimationFrame(tick);
    }
  };
  rafId = requestAnimationFrame(tick);

  return () => {
    if (numberDeltaTokens.get(el) === token) {
      numberDeltaTokens.set(el, token + 1);
      if (rafId) cancelAnimationFrame(rafId);
    }
  };
}

const scrambleTokens = new WeakMap();

/**
 * 战术字符解码微动效（用于主菜单副标、战区简报标题与高光态揭示）。
 * 支持传入数字时长或配置对象；reduced 模式下立即显示终值。
 */
export function scrambleText(el, finalText, options = 360) {
  if (!el) return () => {};
  const text = String(finalText ?? '');
  const opts = typeof options === 'number' ? { durationMs: options } : (options || {});
  const chars = opts.chars || 'OX0123456789/+-#';
  const durationMs = Number(opts.durationMs) || 360;

  const token = (scrambleTokens.get(el) || 0) + 1;
  scrambleTokens.set(el, token);

  if (isUiMotionReduced(el)) {
    el.textContent = text;
    return () => {};
  }

  const host = el.closest?.('[data-ui-motion]') || document.documentElement;
  const speedScale = host?.dataset?.uiMotion === 'esports' ? 0.45 : 1;
  const dur = Math.max(60, durationMs * speedScale);
  const start = performance.now();
  let rafId = 0;

  const step = now => {
    if (scrambleTokens.get(el) !== token) return;
    const progress = Math.min(1, (now - start) / dur);
    const locked = Math.floor(progress * text.length);
    let out = '';
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (i < locked || ch === ' ' || ch === '·' || ch === '/' || ch === ':') {
        out += ch;
      } else {
        out += chars[(Math.floor(now * 0.03 + i * 7)) % chars.length];
      }
    }
    el.textContent = out;
    if (progress < 1) {
      rafId = requestAnimationFrame(step);
    } else {
      el.textContent = text;
    }
  };
  rafId = requestAnimationFrame(step);

  return () => {
    if (scrambleTokens.get(el) === token) {
      scrambleTokens.set(el, token + 1);
      if (rafId) cancelAnimationFrame(rafId);
    }
  };
}

/* ==========================================================================
   3/4 银白战术微浮雕 + 2:3 流派 B 军事职能海报 双单图集兵牌渲染引擎（Code SSOT V2.3 单请求零闪烁原语）
   ========================================================================== */
