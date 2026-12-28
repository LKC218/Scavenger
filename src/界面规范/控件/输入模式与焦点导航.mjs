/**
 * 全局输入模态切换（键鼠 / PS5 / Xbox）、空间焦点导航与手柄底部情景提示条。
 */

import {
  buildGamepadGlyphMarkup,
  resolveInputPromptLabel,
} from '../图标与标绘.mjs';
import { escapeCtxHtml, VALID_INPUT_PROMPT_MODES } from './常量与基础工具.mjs';
import {
  UI_PREF_STORAGE_KEY,
  normalizeUiPrefs,
  loadUiPrefs,
  saveUiPrefs,
} from './基础控件与偏好.mjs';

const KEYCAP_PRIMITIVE_SELECTOR = [
  '.ui-keycap[data-gp-key]',
  '.c-kbd[data-gp-key]',
  '.ui-kbd[data-gp-key]',
  '.scv-detail-kbd[data-gp-key]',
  '.scv-mm-key-gold[data-gp-key]',
  '.scv-drail-kbd[data-gp-key]',
  '[data-gp-key]',
].join(',');

/**
 * 同步容器内全部携带 data-gp-key 的 5 类键帽原语（不触发任何 UI 提示音）。
 * 支持语义键标（confirm/cancel 随 psConfirmSwap 翻转）与物理键标（face_* / r2_* 永不翻转）。
 */
export function applyInputKeycaps(container = typeof document !== 'undefined' ? document : null, state = null) {
  if (!container || typeof container.querySelectorAll !== 'function') return 0;
  const bodyDs = typeof document !== 'undefined' ? document.body?.dataset : null;
  const mode = state?.mode || bodyDs?.inputMode || 'kbm';
  const style = state?.style === 'xbox' ? 'xbox' : ((state?.style || bodyDs?.gamepadStyle) === 'xbox' ? 'xbox' : 'ps5');
  const psConfirmSwap = state?.psConfirmSwap ?? (bodyDs?.psConfirmSwap === '1');
  let updated = 0;

  container.querySelectorAll(KEYCAP_PRIMITIVE_SELECTOR).forEach(el => {
    if (!el.dataset.kbmKey) {
      el.dataset.kbmKey = el.textContent.trim();
    }
    const gpKey = el.dataset.gpKey;
    if (!gpKey) return;
    if (mode === 'gamepad') {
      const sz = Number(el.dataset.gpSize) || (el.classList.contains('ui-keycap') ? 15 : 13);
      const markup = buildGamepadGlyphMarkup(gpKey, { style, psConfirmSwap, size: sz });
      const label = resolveInputPromptLabel(gpKey, { mode: 'gamepad', style, psConfirmSwap });
      el.innerHTML = markup;
      el.classList.add('is-gp-glyph-cap');
      el.classList.toggle('is-gp-wide', label.length >= 3);
      el.setAttribute('aria-label', label);
    } else {
      el.textContent = el.dataset.kbmKey;
      el.classList.remove('is-gp-glyph-cap', 'is-gp-wide');
      el.removeAttribute('aria-label');
    }
    updated += 1;
  });

  // 同步携带 data-gp-text / data-kbm-text 的纯文案提示（如轮盘/隐界面恢复条）
  container.querySelectorAll('[data-gp-text]').forEach(el => {
    if (!el.dataset.kbmText) el.dataset.kbmText = el.textContent;
    if (mode === 'gamepad') {
      const tpl = style === 'xbox' && el.dataset.gpTextXbox ? el.dataset.gpTextXbox : el.dataset.gpText;
      el.textContent = tpl
        .replace(/\{confirm\}/g, resolveInputPromptLabel('confirm', { mode: 'gamepad', style, psConfirmSwap }))
        .replace(/\{cancel\}/g, resolveInputPromptLabel('cancel', { mode: 'gamepad', style, psConfirmSwap }))
        .replace(/\{wheel\}/g, resolveInputPromptLabel('l1_r1', { mode: 'gamepad', style, psConfirmSwap }));
    } else {
      el.textContent = el.dataset.kbmText;
    }
  });
  return updated;
}

/**
 * 创建全局输入模态控制器，维护 body[data-input-mode] / [data-gamepad-style] / [data-ps-confirm-swap]。
 */
export function createInputModeController(options = {}) {
  const rootEl = options.root || (typeof document !== 'undefined' ? document.body : null);
  const scopeContainer = options.container || (typeof document !== 'undefined' ? document : null);
  const onChange = typeof options.onChange === 'function' ? options.onChange : null;

  let detectedMode = options.defaultMode === 'gamepad' ? 'gamepad' : 'kbm';
  let detectedStyle = options.defaultStyle === 'xbox' ? 'xbox' : 'ps5';
  let prefs = loadUiPrefs();
  const listeners = new Set();

  function computeEffective() {
    const prefMode = prefs.inputPromptMode || 'auto';
    let mode = detectedMode;
    let style = detectedStyle;
    if (prefMode === 'kbm') {
      mode = 'kbm';
    } else if (prefMode === 'ps5') {
      mode = 'gamepad';
      style = 'ps5';
    } else if (prefMode === 'xbox') {
      mode = 'gamepad';
      style = 'xbox';
    }
    return {
      mode,
      style,
      psConfirmSwap: Boolean(prefs.psConfirmSwap),
      prefMode,
      detectedMode,
      detectedStyle,
    };
  }

  let current = computeEffective();

  function syncDom(force = false) {
    const next = computeEffective();
    const changed = force
      || next.mode !== current.mode
      || next.style !== current.style
      || next.psConfirmSwap !== current.psConfirmSwap
      || next.prefMode !== current.prefMode;
    current = next;
    if (rootEl?.dataset) {
      rootEl.dataset.inputMode = next.mode;
      rootEl.dataset.gamepadStyle = next.style;
      rootEl.dataset.psConfirmSwap = next.psConfirmSwap ? '1' : '0';
    }
    if (scopeContainer) {
      applyInputKeycaps(scopeContainer, next);
    }
    if (changed) {
      onChange?.(next);
      for (const fn of listeners) {
        try { fn(next); } catch { /* 隔离订阅异常 */ }
      }
    }
    return next;
  }

  const onPrefsEvt = (e) => {
    prefs = e?.detail ? normalizeUiPrefs(e.detail) : loadUiPrefs();
    syncDom(true);
  };
  const onStorageEvt = (e) => {
    if (!e.key || e.key === UI_PREF_STORAGE_KEY) {
      prefs = loadUiPrefs();
      syncDom(true);
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('scv-ui-prefs-change', onPrefsEvt);
    window.addEventListener('storage', onStorageEvt);
  }

  syncDom(true);

  return Object.freeze({
    getState: () => ({ ...current }),
    setDetectedMode: (mode, style = null) => {
      detectedMode = mode === 'gamepad' ? 'gamepad' : 'kbm';
      if (style === 'ps5' || style === 'xbox') detectedStyle = style;
      return syncDom(false);
    },
    setPromptPreference: (prefMode, psConfirmSwap = undefined) => {
      const patch = {};
      if (VALID_INPUT_PROMPT_MODES.has(prefMode)) patch.inputPromptMode = prefMode;
      if (typeof psConfirmSwap === 'boolean') patch.psConfirmSwap = psConfirmSwap;
      prefs = saveUiPrefs(patch);
      return syncDom(true);
    },
    refreshKeycaps: (target = scopeContainer) => applyInputKeycaps(target, current),
    subscribe: (fn) => {
      if (typeof fn === 'function') listeners.add(fn);
      return () => listeners.delete(fn);
    },
    destroy: () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('scv-ui-prefs-change', onPrefsEvt);
        window.removeEventListener('storage', onStorageEvt);
      }
      listeners.clear();
    },
  });
}

/* ==========================================================================
   V2.2 跨页共享 DOM 二维焦点导航器（支持 .ui-select / .ui-range / 模态焦点陷阱，零提示音）
   ========================================================================== */
const DEFAULT_FOCUS_SELECTOR = [
  'button:not(:disabled):not([tabindex="-1"]):not(.ui-select-option)',
  'a[href]:not([tabindex="-1"])',
  'input:not(:disabled):not([type="hidden"])',
  '.ui-select-trigger:not(:disabled)',
  '[data-gp-focusable="true"]',
].join(',');

function isElementFocusableVisible(el) {
  if (!el || !el.isConnected) return false;
  if (el.hidden || el.getAttribute('aria-hidden') === 'true' || el.disabled) return false;
  if (el.closest('[hidden]')) return false;
  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
  if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 1 && r.height > 1;
}

/**
 * 共享 DOM 二维几何焦点导航器：供 /ui-spec、/、/armory、/settings 与 /play 全浮层复用。
 * 全程静默零 UI 提示音，支持 .ui-select 展开选择、.ui-range 左右步进与模态焦点陷阱。
 */
export function createFocusNavigator(options = {}) {
  const getRoot = typeof options.getRoot === 'function'
    ? options.getRoot
    : () => options.root || (typeof document !== 'undefined' ? document.body : null);
  const itemSelector = options.itemSelector || DEFAULT_FOCUS_SELECTOR;
  const onCancel = typeof options.onCancel === 'function' ? options.onCancel : null;
  const onFocusChange = typeof options.onFocusChange === 'function' ? options.onFocusChange : null;

  let active = Boolean(options.active);
  let currentEl = null;

  function clearFocusClass() {
    if (currentEl) {
      currentEl.classList.remove('is-gp-focus');
    }
  }

  function getOpenSelectBox(root) {
    return root?.querySelector?.('.ui-select.is-open') || null;
  }

  function getCandidates() {
    const root = getRoot();
    if (!root) return [];
    const list = [];
    root.querySelectorAll(itemSelector).forEach(el => {
      if (isElementFocusableVisible(el)) list.push(el);
    });
    return list;
  }

  function focusElement(el, { scroll = true } = {}) {
    clearFocusClass();
    currentEl = el && isElementFocusableVisible(el) ? el : null;
    if (currentEl) {
      currentEl.classList.add('is-gp-focus');
      try {
        currentEl.focus({ preventScroll: true });
      } catch {
        // 忽略无焦点能力节点
      }
      if (scroll && typeof currentEl.scrollIntoView === 'function') {
        currentEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
    onFocusChange?.(currentEl);
    return currentEl;
  }

  function ensureFocus() {
    if (currentEl && isElementFocusableVisible(currentEl)) {
      const root = getRoot();
      if (root && root.contains(currentEl)) return currentEl;
    }
    const candidates = getCandidates();
    if (!candidates.length) {
      clearFocusClass();
      currentEl = null;
      return null;
    }
    const preferred = candidates.find(el => el.dataset.gpDefaultFocus === 'true') || candidates[0];
    return focusElement(preferred, { scroll: false });
  }

  function adjustRange(el, dir) {
    const min = Number.isFinite(Number(el.min)) ? Number(el.min) : 0;
    const max = Number.isFinite(Number(el.max)) ? Number(el.max) : 100;
    const rawStep = Number(el.step);
    const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : Math.max(1, (max - min) / 20);
    const cur = Number(el.value) || 0;
    const next = Math.max(min, Math.min(max, cur + (dir === 'right' ? step : -step)));
    if (next !== cur) {
      el.value = String(next);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return true;
  }

  function move(dir) {
    const root = getRoot();
    if (!root) return null;

    // 1. 优先拦截已展开的定制 .ui-select 菜单上下选择
    const openSelect = getOpenSelectBox(root);
    if (openSelect) {
      const opts = Array.from(openSelect.querySelectorAll('.ui-select-option'));
      if (opts.length && (dir === 'up' || dir === 'down')) {
        let idx = opts.findIndex(o => o.classList.contains('is-focused'));
        if (idx < 0) idx = Math.max(0, opts.findIndex(o => o.getAttribute('aria-selected') === 'true'));
        const nextIdx = (idx + (dir === 'down' ? 1 : -1) + opts.length) % opts.length;
        opts.forEach((o, i) => o.classList.toggle('is-focused', i === nextIdx));
        opts[nextIdx]?.scrollIntoView?.({ block: 'nearest' });
        return opts[nextIdx];
      }
      return openSelect;
    }

    const cur = ensureFocus();
    if (!cur) return null;

    // 2. 滑块 .ui-range 支持左右步进调节
    if (cur.tagName === 'INPUT' && cur.type === 'range' && (dir === 'left' || dir === 'right')) {
      adjustRange(cur, dir);
      return cur;
    }

    const candidates = getCandidates();
    if (candidates.length <= 1) return cur;

    const r0 = cur.getBoundingClientRect();
    const cx0 = r0.left + r0.width * 0.5;
    const cy0 = r0.top + r0.height * 0.5;

    let best = null;
    let bestScore = Infinity;

    for (const cand of candidates) {
      if (cand === cur) continue;
      const r = cand.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const dx = cx - cx0;
      const dy = cy - cy0;

      let primary = 0;
      let ortho = 0;
      if (dir === 'right') { primary = dx; ortho = Math.abs(dy); }
      else if (dir === 'left') { primary = -dx; ortho = Math.abs(dy); }
      else if (dir === 'down') { primary = dy; ortho = Math.abs(dx); }
      else if (dir === 'up') { primary = -dy; ortho = Math.abs(dx); }
      if (primary <= 4) continue;

      const score = primary + ortho * 2.4;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    if (!best) {
      // 同方向边界回退：按 DOM 顺序循环，避免焦点卡死
      const curIdx = candidates.indexOf(cur);
      const delta = (dir === 'down' || dir === 'right') ? 1 : -1;
      best = candidates[(curIdx + delta + candidates.length) % candidates.length];
    }
    return focusElement(best);
  }

  function confirm() {
    const root = getRoot();
    if (!root) return false;
    const openSelect = getOpenSelectBox(root);
    if (openSelect) {
      const focusedOpt = openSelect.querySelector('.ui-select-option.is-focused')
        || openSelect.querySelector('.ui-select-option[aria-selected="true"]')
        || openSelect.querySelector('.ui-select-option');
      if (focusedOpt) {
        focusedOpt.click();
        focusElement(openSelect.querySelector('.ui-select-trigger'), { scroll: false });
        return true;
      }
    }
    const cur = ensureFocus();
    if (!cur) return false;
    if (typeof cur.click === 'function') {
      cur.click();
      return true;
    }
    return false;
  }

  function cancel() {
    const root = getRoot();
    const openSelect = getOpenSelectBox(root);
    if (openSelect) {
      const trig = openSelect.querySelector('.ui-select-trigger');
      openSelect.classList.remove('is-open');
      const menu = openSelect.querySelector('.ui-select-menu');
      if (menu) menu.hidden = true;
      trig?.setAttribute('aria-expanded', 'false');
      if (trig) focusElement(trig, { scroll: false });
      return true;
    }
    if (onCancel) {
      onCancel();
      return true;
    }
    return false;
  }

  function setActive(nextActive, { focusFirst = true } = {}) {
    active = Boolean(nextActive);
    if (!active) {
      clearFocusClass();
      currentEl = null;
      return;
    }
    if (focusFirst) ensureFocus();
  }

  return Object.freeze({
    isActive: () => active,
    setActive,
    getFocused: () => currentEl,
    getCandidates,
    focusElement,
    ensureFocus,
    move,
    confirm,
    cancel,
    destroy: () => {
      clearFocusClass();
      currentEl = null;
      active = false;
    },
  });
}

/* ==========================================================================
   V2.2 主机手柄底部情景提示条（AoE IV 极简胶囊 · 方案 II 共享原语）
   ========================================================================== */

/**
 * 纯规则：根据当前战场/交互状态解析主机手柄底部情景提示条数据模型。
 * 语义确认/取消键（confirm/cancel）受 psConfirmSwap 控制；物理四键（face_*）永不翻转。
 */
export function resolveGamepadContextHints(ctx = {}) {
  const mode = String(ctx.mode || 'play');
  const style = ctx.style === 'xbox' ? 'xbox' : 'ps5';
  const psConfirmSwap = Boolean(ctx.psConfirmSwap);
  const r2LayerHeld = Boolean(ctx.r2LayerHeld);
  const wheelOpen = Boolean(ctx.wheelOpen);
  const sonarActive = Boolean(ctx.sonarActive);
  const deployDrawerOpen = Boolean(ctx.deployDrawerOpen);
  const unitDetailOpen = Boolean(ctx.unitDetailOpen);
  const selectedCount = Math.max(0, Number(ctx.selectedCount) || 0);
  const airInputMode = String(ctx.airInputMode || '');
  const channel = String(ctx.channel || 'ground');
  const pendingDrops = Math.max(0, Number(ctx.pendingDrops) || 0);

  if (deployDrawerOpen) {
    return {
      modeTag: '部署抽屉',
      tone: 'select',
      style,
      psConfirmSwap,
      items: [
        { keys: ['l1', 'r1'], label: '切换兵种' },
        { keys: ['dpad_ud'], label: '选择载具' },
        { keys: ['confirm'], label: '即时部署' },
        { keys: ['face_west'], label: '地图落点' },
        { keys: ['cancel'], label: '收起' },
      ],
    };
  }

  if (unitDetailOpen) {
    return {
      modeTag: '单位档案',
      tone: channel === 'plane' || channel === 'heli' ? channel : 'select',
      style,
      psConfirmSwap,
      items: [
        { keys: ['dpad_ud'], label: '浏览武装' },
        { keys: ['confirm'], label: '选用武器' },
        { keys: ['cancel'], label: '收起详情' },
      ],
    };
  }

  if (wheelOpen) {
    return {
      modeTag: '指令轮盘',
      tone: 'select',
      style,
      psConfirmSwap,
      items: [
        { keys: ['rs'], label: '选择指令' },
        { keys: ['l1_r1'], label: '松开执行' },
        { keys: ['cancel'], label: '取消' },
      ],
    };
  }

  if (sonarActive) {
    return {
      modeTag: '范围多选',
      tone: 'select',
      style,
      psConfirmSwap,
      items: [
        { keys: ['confirm'], label: '按住扩圈 · 松开多选' },
        { keys: ['l2'], label: '追加选区' },
        { keys: ['cancel'], label: '取消' },
      ],
    };
  }

  if (mode === 'deploy') {
    return {
      modeTag: '地图落点',
      tone: 'safe',
      style,
      psConfirmSwap,
      items: [
        { keys: ['ls'], label: '移动落点' },
        { keys: ['confirm', 'r2'], label: '确认投放' },
        { keys: ['l2'], label: '按住连投' },
        { keys: ['cancel'], label: '返回抽屉' },
      ],
    };
  }

  if (mode === 'targeting') {
    if (airInputMode === 'drag_line') {
      const bombing = ctx.airAction === 'bomb';
      return {
        modeTag: bombing ? '拖线布弹' : ctx.airAction === 'rocket' ? '火箭覆盖' : '拖线扫射',
        tone: 'plane',
        style,
        psConfirmSwap,
        items: [
          { keys: ['ls'], label: '定起点' },
          { keys: ['r2'], label: bombing ? '短按单投 · 拖线布弹' : '按住拉线 · 松手提交' },
          { keys: ['l2'], label: '排队连打' },
          { keys: ['cancel'], label: '退出瞄准' },
        ],
      };
    }
    if (airInputMode === 'multi_point') {
      return {
        modeTag: pendingDrops > 0 ? `多点投弹 (${pendingDrops})` : '多点投弹',
        tone: 'plane',
        style,
        psConfirmSwap,
        items: [
          { keys: ['confirm', 'r2'], label: '标定弹着点' },
          { keys: ['face_north'], label: '提交计划' },
          { keys: ['l2'], label: '追加' },
          { keys: ['cancel'], label: '退出瞄准' },
        ],
      };
    }
    if (airInputMode === 'side_hold' || airInputMode === 'side_point') {
      const continuous = airInputMode === 'side_hold';
      const fire = ctx.airSalvoCount > 1 ? '轻按点射' : '轻按单发';
      return {
        modeTag: '侧射火控', tone: 'plane', style, psConfirmSwap,
        items: [
          { keys: ['ls'], label: '移动准星' },
          { keys: ['r2'], label: continuous ? fire + ' · 按住连射' : '单发 · 独立装填' },
          { keys: ['l2'], label: '追加指令' },
          { keys: ['cancel'], label: '退出瞄准' },
        ],
      };
    }
    if (airInputMode === 'recon_sweep') {
      return {
        modeTag: '航线侦察', tone: 'plane', style, psConfirmSwap,
        items: [
          { keys: ['ls'], label: '定起点' },
          { keys: ['r2'], label: '拖线 · 松开提交' },
          { keys: ['cancel'], label: '取消航线编辑' },
        ],
      };
    }
    if (airInputMode === 'recon_point') {
      return {
        modeTag: '观察区', tone: 'plane', style, psConfirmSwap,
        items: [
          { keys: ['ls'], label: '移动准星' },
          { keys: ['confirm', 'r2'], label: '确认观察区' },
          { keys: ['cancel'], label: '取消选点' },
        ],
      };
    }
    if (airInputMode === 'point_target') {
      return {
        modeTag: '精确打击',
        tone: 'plane',
        style,
        psConfirmSwap,
        items: [
          { keys: ['ls'], label: '移动准星' },
          { keys: ['r2'], label: '半压看射程 · 深压下令' },
          { keys: ['l2'], label: '排队' },
          { keys: ['cancel'], label: '退出瞄准' },
        ],
      };
    }
    return {
      modeTag: '强制攻地',
      tone: 'danger',
      style,
      psConfirmSwap,
      items: [
        { keys: ['ls'], label: '瞄准目标' },
        { keys: ['confirm', 'r2'], label: '确认开火' },
        { keys: ['cancel'], label: '退出瞄准' },
      ],
    };
  }

  if (r2LayerHeld) {
    return {
      modeTag: 'R2 指令菜单',
      tone: 'select',
      style,
      psConfirmSwap,
      items: [
        { keys: ['face_north', 'face_east', 'face_west', 'face_south'], label: '执行指令' },
        { keys: ['l1', 'r1'], label: '辅助动作' },
        { keys: ['dpad_lr'], label: '切换指令页' },
      ],
    };
  }

  if (selectedCount > 0) {
    const chTone = channel === 'plane' || channel === 'heli' || channel === 'ground' ? channel : 'select';
    return {
      modeTag: selectedCount > 1 ? `编队 ×${selectedCount}` : '单个单位',
      tone: chTone,
      style,
      psConfirmSwap,
      items: [
        { keys: ['l1', 'r1'], label: '切换单位' },
        { keys: ['l1_r1'], label: '轮盘' },
        { keys: ['confirm'], label: '选 / 长按多选' },
        { keys: ['face_west'], label: '移动 / 朝向' },
        { keys: ['r2'], label: '指令菜单' },
        { keys: ['dpad_lr'], label: '编组' },
      ],
    };
  }

  return {
    modeTag: '战场待命',
    tone: 'neutral',
    style,
    psConfirmSwap,
    items: [
      { keys: ['ls'], label: '移动视野' },
      { keys: ['confirm'], label: '点选 / 长按多选' },
      { keys: ['dpad_ud'], label: '三档视距' },
      { keys: ['create'], label: '增援面板' },
      { keys: ['dpad_lr'], label: '切换编组' },
    ],
  };
}

/**
 * 渲染共享主机手柄底部极简情景提示条（.ui-gp-context-bar），带签名去重，零多余重排。
 */

export function renderGamepadContextBar(hostEl, ctx = {}) {
  if (!hostEl) return null;
  const model = resolveGamepadContextHints(ctx);
  const sig = `${model.modeTag}|${model.tone}|${model.style}|${model.psConfirmSwap ? 1 : 0}|${model.items.map(it => `${it.keys.join('+')}:${it.label}`).join(';')}`;
  if (hostEl.dataset.ctxSig === sig) return model;
  hostEl.dataset.ctxSig = sig;
  hostEl.dataset.tone = model.tone;

  const parts = [
    `<span class="ui-gp-ctx-mode" data-tone="${escapeCtxHtml(model.tone)}">${escapeCtxHtml(model.modeTag)}</span>`,
  ];
  for (const item of model.items) {
    const glyphHtml = item.keys
      .map(k => buildGamepadGlyphMarkup(k, {
        style: model.style,
        psConfirmSwap: model.psConfirmSwap,
        size: 13,
      }))
      .join('<span class="ui-gp-ctx-sep">/</span>');
    parts.push(`<span class="ui-gp-ctx-item"><span class="ui-gp-ctx-keys">${glyphHtml}</span><span class="ui-gp-ctx-lbl">${escapeCtxHtml(item.label)}</span></span>`);
  }
  hostEl.innerHTML = parts.join('');
  return model;
}
