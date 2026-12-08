/**
 * Scavenger 全局共享交互控件库 (Code SSOT V2.3)
 * 职责：严格 LIFO ESC 栈、定制战术下拉 .ui-select（自动底部空间探测 .is-dropup）、三档原生物理尺码联动、V2.3 物理弹力流体（M2 Kinetic Spring）动效控制器与交互原语、方案 B 翻页动效与方案 A 连续八扇区战术轮盘引擎。
 */

import {
  HUD_ICONS,
  VEHICLE_SILHOUETTES,
  WEAPON_ICONS,
  createBrandLogoSvg,
  createSilhouetteSvg,
  resolveWeaponIconKind,
  readSemanticPalette,
  buildGamepadGlyphMarkup,
  resolveInputPromptLabel,
} from './图标与标绘.mjs';

export const UI_SIZE_LABELS = Object.freeze({
  compact: '紧凑 680p',
  lg: '标准大号',
  xl: '超大高分',
});

export const UI_MOTION_LABELS = Object.freeze({
  spring: '物理弹力 (默认)',
  esports: '电竞极速',
  reduced: '极简无障碍',
});

export const UI_GLASS_LABELS = Object.freeze({
  glass: 'L1 轻烟炭毛玻璃',
  solid: '极速实底',
});

const VALID_GLASS_MODES = new Set(['glass', 'solid']);

export const UI_MOTION_SPEC = Object.freeze({
  id: 'kinetic-spring-v2.3',
  scheme: 'spring',
  label: 'M2 物理弹力流体（Kinetic Spring）',
  durationsMs: Object.freeze({
    instant: 90,
    micro: 150,
    standard: 290,
    panel: 420,
    exit: 185,
    cinematic: 580,
  }),
  easings: Object.freeze({
    enter: 'cubic-bezier(0.22, 1.28, 0.36, 1)',
    exit: 'cubic-bezier(0.42, 0, 0.72, 1)',
    flip: 'cubic-bezier(0.32, 1.32, 0.44, 1)',
    mech: 'cubic-bezier(0.24, 1.18, 0.38, 1)',
    inOut: 'cubic-bezier(0.65, 0, 0.35, 1)',
  }),
  offsetsPx: Object.freeze({
    hoverLift: -4,
    pressY: 2,
    navShift: 6,
    modalOffset: 28,
    menuOffset: -12,
  }),
  tiers: Object.freeze({
    expressive: '主菜单、武器库与发牌桌等低频表达面，启用完整弹力微过冲与 FLIP 过渡',
    standard: '弹窗、抽屉、下拉、Toast 与开关等常规控件，入场弹力 + 离场 65% 快撤',
    productive: '9km 实战高频操作 HUD（兵牌/命令格/轮盘），走 instant/micro 零阻滞响应',
  }),
});

const VALID_SIZES = new Set(['compact', 'lg', 'xl']);
const VALID_MOTION_LEVELS = new Set(['spring', 'esports', 'reduced']);

/**
 * 创建严格后进先出（LIFO）的 ESC 回退栈。
 * 后注册（或更靠栈顶）的交互浮层会优先响应 ESC 并被关闭。
 */
export function createEscStack() {
  const entries = [];

  function unregister(id) {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (entries[i].id === id) entries.splice(i, 1);
    }
  }

  function register(id, isOpenFn, closeFn) {
    unregister(id);
    entries.push({ id, isOpenFn, closeFn });
    return () => unregister(id);
  }

  function closeTop() {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const item = entries[i];
      if (item.isOpenFn && item.isOpenFn()) {
        item.closeFn?.();
        return item.id;
      }
    }
    return null;
  }

  function handleKeydown(event) {
    if (event.key !== 'Escape' && event.code !== 'Escape') return false;
    const closedId = closeTop();
    if (closedId) {
      event.preventDefault();
      return true;
    }
    return false;
  }

  return Object.freeze({
    register,
    unregister,
    closeTop,
    handleKeydown,
  });
}

/**
 * 绑定单个定制战术下拉框 `.ui-select`。
 * 自动在视口/容器底沿空间不足时添加 `.is-dropup` 向上弹出，并支持键盘与鼠标双导航。
 */
export function bindUiSelect(rootEl, options = {}) {
  const {
    dropupThreshold = 190,
    boundaryEl = null,
    onChange = null,
    escStack = null,
    escId = null,
    onOpen = null,
  } = options;

  const trig = rootEl.querySelector('.ui-select-trigger');
  const menu = rootEl.querySelector('.ui-select-menu');
  const opts = Array.from(rootEl.querySelectorAll('.ui-select-option'));
  const txtEl = rootEl.querySelector('.ui-select-txt');
  const dotEl = rootEl.querySelector('.ui-select-trigger .ui-select-dot');
  if (!trig || !menu || !opts.length) return null;

  let focusIdx = Math.max(0, opts.findIndex(o => o.getAttribute('aria-selected') === 'true'));

  const setFocus = idx => {
    focusIdx = (idx + opts.length) % opts.length;
    opts.forEach((opt, i) => opt.classList.toggle('is-focused', i === focusIdx));
  };

  const close = () => {
    rootEl.classList.remove('is-open');
    menu.hidden = true;
    trig.setAttribute('aria-expanded', 'false');
    opts.forEach(opt => opt.classList.remove('is-focused'));
  };

  const open = () => {
    onOpen?.(rootEl);
    const tRect = trig.getBoundingClientRect();
    const bBottom = boundaryEl
      ? Math.min(window.innerHeight, boundaryEl.getBoundingClientRect().bottom)
      : window.innerHeight;
    rootEl.classList.toggle('is-dropup', bBottom - tRect.bottom < dropupThreshold);
    rootEl.classList.add('is-open');
    menu.hidden = false;
    trig.setAttribute('aria-expanded', 'true');
    setFocus(Math.max(0, opts.findIndex(o => o.getAttribute('aria-selected') === 'true')));
  };

  const setValue = (val, emit = false) => {
    const target = opts.find(o => o.dataset.val === String(val)) || opts[0];
    opts.forEach(o => o.setAttribute('aria-selected', String(o === target)));
    rootEl.dataset.value = target.dataset.val || '';
    const title = target.querySelector('.ui-select-option-title')?.textContent?.trim()
      || target.querySelector('span')?.textContent?.trim()
      || target.textContent.trim();
    if (txtEl) txtEl.textContent = title;
    if (dotEl && target.dataset.dot) dotEl.style.color = target.dataset.dot;
    if (emit) {
      const payload = { value: rootEl.dataset.value, label: title };
      onChange?.(payload.value, payload.label);
      rootEl.dispatchEvent(new CustomEvent('ui-select-change', { detail: payload }));
    }
    return rootEl.dataset.value;
  };

  Object.defineProperty(rootEl, 'value', {
    configurable: true,
    get: () => rootEl.dataset.value || '',
    set: v => setValue(v, false),
  });

  trig.addEventListener('click', e => {
    e.stopPropagation();
    if (menu.hidden) open();
    else close();
  });

  opts.forEach((opt, idx) => {
    opt.addEventListener('pointerenter', () => setFocus(idx));
    opt.addEventListener('click', e => {
      e.stopPropagation();
      setValue(opt.dataset.val, true);
      close();
      trig.focus();
    });
  });

  rootEl.addEventListener('keydown', e => {
    if (menu.hidden && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      open();
      return;
    }
    if (menu.hidden) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocus(focusIdx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocus(focusIdx - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setValue(opts[focusIdx].dataset.val, true);
      close();
      trig.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      trig.focus();
    }
  });

  const api = Object.freeze({
    el: rootEl,
    open,
    close,
    isOpen: () => !menu.hidden,
    setValue,
    getValue: () => rootEl.dataset.value || '',
    focusTrigger: () => trig.focus(),
  });

  if (escStack) {
    const key = escId || rootEl.id || `ui-select-${Math.random().toString(36).slice(2, 8)}`;
    escStack.register(key, api.isOpen, () => {
      api.close();
      api.focusTrigger();
    });
  }

  return api;
}

/**
 * 批量绑定容器内的全部 `.ui-select` 实例，并挂载一次全局空白点击收起。
 */
export function bindAllUiSelects(root = document, options = {}) {
  const instances = [];
  const closeAll = (except = null) => {
    for (const inst of instances) {
      if (inst.el !== except) inst.close();
    }
  };

  root.querySelectorAll('.ui-select').forEach((box, idx) => {
    const inst = bindUiSelect(box, {
      ...options,
      escId: box.id ? `select:${box.id}` : `select:#${idx}`,
      onOpen: target => closeAll(target),
    });
    if (inst) instances.push(inst);
  });

  if (options.escStack && instances.length) {
    options.escStack.register(
      'ui-select-global',
      () => instances.some(s => s.isOpen()),
      () => {
        const opened = instances.find(s => s.isOpen());
        if (opened) {
          opened.close();
          opened.focusTrigger();
        }
      },
    );
  }

  const onDocClick = () => closeAll();
  document.addEventListener('click', onDocClick);

  return Object.freeze({
    instances,
    closeAll,
    destroy: () => document.removeEventListener('click', onDocClick),
  });
}

/**
 * 创建三档原生物理尺码控制器（compact / lg / xl）。
 * 在全屏下默认标准大号 `lg`；切入 16:9 / 21:9 680p 框时自动切换 `compact` 防止挤压。
 */
export function createUiSizeController(stageEl, options = {}) {
  const {
    defaultSize = 'lg',
    segContainer = null,
    onChange = null,
  } = options;

  let currentSize = VALID_SIZES.has(stageEl.dataset.uiSize) ? stageEl.dataset.uiSize : defaultSize;
  let savedDesktopSize = currentSize === 'compact' ? 'lg' : currentSize;

  function syncSegButtons(activeSize) {
    if (!segContainer) return;
    segContainer.querySelectorAll('[data-size]').forEach(btn => {
      const hit = btn.dataset.size === activeSize;
      btn.classList.toggle('active', hit);
      btn.setAttribute('aria-pressed', String(hit));
    });
  }

  function setSize(size, opts = {}) {
    const { silent = false, isAuto = false } = opts;
    if (!VALID_SIZES.has(size)) return currentSize;
    currentSize = size;
    stageEl.dataset.uiSize = size;
    if (!isAuto && (stageEl.dataset.aspect || 'full') === 'full') {
      savedDesktopSize = size;
    }
    syncSegButtons(size);
    if (!silent) {
      onChange?.({ size, label: UI_SIZE_LABELS[size], isAuto });
    }
    return currentSize;
  }

  function syncForAspect(aspect, opts = {}) {
    stageEl.dataset.aspect = aspect;
    const next = aspect === 'full' ? savedDesktopSize : 'compact';
    return setSize(next, { silent: opts.silent ?? false, isAuto: true });
  }

  if (segContainer) {
    segContainer.addEventListener('click', e => {
      const btn = e.target.closest('[data-size]');
      if (btn) setSize(btn.dataset.size, { silent: false, isAuto: false });
    });
  }

  setSize(currentSize, { silent: true, isAuto: true });
  const segFlip = segContainer && options.flip !== false
    ? enhanceSegmentedFlip(segContainer)
    : null;

  return Object.freeze({
    getSize: () => currentSize,
    getSavedDesktopSize: () => savedDesktopSize,
    setSize,
    syncForAspect,
    updateFlip: () => segFlip?.update(),
  });
}

/* ==========================================================================
   V2.2 持久化偏好、分级 Toast 通知管理与离线 Web Audio 交互音效契约
   ========================================================================== */
export const UI_PREF_STORAGE_KEY = 'scavenger.ui.prefs.v2';
const UI_PREF_SCHEMA_VERSION = 2;
const VALID_ASPECT_MODES = new Set(['full', '16:9', '21:9']);
const VALID_DOF_MODES = new Set(['off', 'soft', 'standard']);
const VALID_MINIMAP_THEME_MODES = new Set(['auto', 'military_glow', 'phosphor_radar']);
const VALID_INPUT_PROMPT_MODES = new Set(['auto', 'kbm', 'ps5', 'xbox']);
export const DEFAULT_UI_PREFS = Object.freeze({
  uiSize: 'lg',
  motionLevel: 'spring',
  hudGlassMode: 'glass',
  aspect: 'full',
  bloomEnabled: true,
  dofMode: 'soft',
  minimapThemeMode: 'auto',
  sfxEnabled: true,
  volume: 0.35,
  vehicleAudioEnabled: true,
  vehicleAudioVolume: 0.45,
  inputPromptMode: 'auto',
  psConfirmSwap: false,
  dualsenseTriggerIntensity: 0.85,
  dualsenseHapticIntensity: 0.80,
  dualsenseGyroEnabled: true,
  dualsenseSpeakerEnabled: false,
});

function normalizeUiPrefs(raw = {}) {
  const clampUnit = (v, fb) => (Number.isFinite(Number(v)) ? Math.min(1, Math.max(0, Number(v))) : fb);
  return {
    uiSize: VALID_SIZES.has(raw.uiSize) ? raw.uiSize : DEFAULT_UI_PREFS.uiSize,
    motionLevel: VALID_MOTION_LEVELS.has(raw.motionLevel) ? raw.motionLevel : DEFAULT_UI_PREFS.motionLevel,
    hudGlassMode: VALID_GLASS_MODES.has(raw.hudGlassMode) ? raw.hudGlassMode : DEFAULT_UI_PREFS.hudGlassMode,
    aspect: VALID_ASPECT_MODES.has(raw.aspect) ? raw.aspect : DEFAULT_UI_PREFS.aspect,
    bloomEnabled: typeof raw.bloomEnabled === 'boolean' ? raw.bloomEnabled : DEFAULT_UI_PREFS.bloomEnabled,
    dofMode: VALID_DOF_MODES.has(raw.dofMode) ? raw.dofMode : DEFAULT_UI_PREFS.dofMode,
    minimapThemeMode: raw.minimapThemeMode === 'amber_cic'
      ? 'phosphor_radar'
      : (VALID_MINIMAP_THEME_MODES.has(raw.minimapThemeMode)
        ? raw.minimapThemeMode
        : DEFAULT_UI_PREFS.minimapThemeMode),
    sfxEnabled: typeof raw.sfxEnabled === 'boolean' ? raw.sfxEnabled : DEFAULT_UI_PREFS.sfxEnabled,
    volume: clampUnit(raw.volume, DEFAULT_UI_PREFS.volume),
    vehicleAudioEnabled: typeof raw.vehicleAudioEnabled === 'boolean' ? raw.vehicleAudioEnabled : DEFAULT_UI_PREFS.vehicleAudioEnabled,
    vehicleAudioVolume: clampUnit(raw.vehicleAudioVolume, DEFAULT_UI_PREFS.vehicleAudioVolume),
    inputPromptMode: VALID_INPUT_PROMPT_MODES.has(raw.inputPromptMode) ? raw.inputPromptMode : DEFAULT_UI_PREFS.inputPromptMode,
    psConfirmSwap: typeof raw.psConfirmSwap === 'boolean' ? raw.psConfirmSwap : DEFAULT_UI_PREFS.psConfirmSwap,
    dualsenseTriggerIntensity: clampUnit(raw.dualsenseTriggerIntensity, DEFAULT_UI_PREFS.dualsenseTriggerIntensity),
    dualsenseHapticIntensity: clampUnit(raw.dualsenseHapticIntensity, DEFAULT_UI_PREFS.dualsenseHapticIntensity),
    dualsenseGyroEnabled: typeof raw.dualsenseGyroEnabled === 'boolean' ? raw.dualsenseGyroEnabled : DEFAULT_UI_PREFS.dualsenseGyroEnabled,
    dualsenseSpeakerEnabled: typeof raw.dualsenseSpeakerEnabled === 'boolean' ? raw.dualsenseSpeakerEnabled : DEFAULT_UI_PREFS.dualsenseSpeakerEnabled,
  };
}

export function loadUiPrefs() {
  try {
    const raw = localStorage.getItem(UI_PREF_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_UI_PREFS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_UI_PREFS };
    // V2 存量平滑迁移：旧版默认落盘的 aspect='16:9' 自动升级为全屏自适应 'full'，保留已选 '21:9'；升级后手动改选 '16:9' 将忠实持久化
    if (Number(parsed.prefSchemaVersion || 1) < UI_PREF_SCHEMA_VERSION) {
      const migrated = normalizeUiPrefs({
        ...parsed,
        aspect: parsed.aspect === '21:9' ? '21:9' : DEFAULT_UI_PREFS.aspect,
      });
      try {
        localStorage.setItem(UI_PREF_STORAGE_KEY, JSON.stringify({ ...migrated, prefSchemaVersion: UI_PREF_SCHEMA_VERSION }));
      } catch {
        // 隐私模式或只读上下文静默忽略
      }
      return migrated;
    }
    return normalizeUiPrefs(parsed);
  } catch {
    return { ...DEFAULT_UI_PREFS };
  }
}

export function saveUiPrefs(patch = {}) {
  const next = normalizeUiPrefs({ ...loadUiPrefs(), ...patch });
  try {
    localStorage.setItem(UI_PREF_STORAGE_KEY, JSON.stringify({ ...next, prefSchemaVersion: UI_PREF_SCHEMA_VERSION }));
  } catch {
    // 隐私模式或只读上下文静默忽略
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('scv-ui-prefs-change', { detail: next }));
  }
  return next;
}

export function createToastManager(containerEl, options = {}) {
  const { maxItems = 4, durationMs = 2600 } = options;

  function push(title, desc = '', tone = 'select') {
    if (!containerEl) return null;
    while (containerEl.children.length >= maxItems) {
      containerEl.firstElementChild?.remove();
    }
    const item = document.createElement('div');
    item.className = 'ui-toast';
    item.dataset.tone = tone;
    const dot = document.createElement('span');
    dot.className = 'ui-toast-dot';
    dot.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = String(title || '');
    body.append(strong);
    if (desc) {
      const span = document.createElement('span');
      span.textContent = String(desc);
      body.append(span);
    }
    item.append(dot, body);
    containerEl.append(item);
    window.setTimeout(() => {
      if (!item.isConnected) return;
      const reduced = isUiMotionReduced(containerEl);
      if (reduced) {
        item.remove();
        return;
      }
      item.classList.add('is-leaving');
      window.setTimeout(() => item.remove(), 200);
    }, durationMs);
    return item;
  }

  return Object.freeze({ push });
}

let sharedAudioCtx = null;
const SFX_RECIPES = Object.freeze({
  hover:   { freq: 620, endFreq: 760, dur: 0.045, type: 'triangle', gain: 0.16 },
  confirm: { freq: 520, endFreq: 880, dur: 0.11,  type: 'triangle', gain: 0.28 },
  toggle:  { freq: 440, endFreq: 660, dur: 0.075, type: 'sine',     gain: 0.24 },
  denied:  { freq: 190, endFreq: 130, dur: 0.14,  type: 'sawtooth', gain: 0.24 },
  alert:   { freq: 740, endFreq: 520, dur: 0.18,  type: 'square',   gain: 0.20 },
  back:    { freq: 420, endFreq: 260, dur: 0.085, type: 'sine',     gain: 0.22 },
});

export function playUiSfx(kind = 'confirm', options = {}) {
  try {
    const prefs = loadUiPrefs();
    const enabled = options.enabled ?? prefs.sfxEnabled;
    const vol = Number.isFinite(Number(options.volume)) ? Number(options.volume) : prefs.volume;
    if (!enabled || vol <= 0.001) return false;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return false;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
    if (sharedAudioCtx.state === 'suspended' && options.resume) {
      sharedAudioCtx.resume().catch(() => {});
    }
    if (sharedAudioCtx.state !== 'running' && !options.resume) return false;
    const r = SFX_RECIPES[kind] || SFX_RECIPES.confirm;
    const t0 = sharedAudioCtx.currentTime;
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.type = r.type;
    osc.frequency.setValueAtTime(r.freq, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, r.endFreq), t0 + r.dur);
    gain.gain.setValueAtTime(Math.max(0.0001, r.gain * vol), t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + r.dur);
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + r.dur + 0.01);
    return true;
  } catch {
    return false;
  }
}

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

function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

function escapeXmlText(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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
function formatVdClock(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function buildVdVehicleSvg(kind, size = 15) {
  const d = VEHICLE_SILHOUETTES[kind] || VEHICLE_SILHOUETTES.mbt;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="${d}"/></svg>`;
}

function buildVdWeaponSvg(rawKind, size = 14) {
  const key = resolveWeaponIconKind(rawKind);
  const d = (WEAPON_ICONS[key] || WEAPON_ICONS.cannon).d;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="${d}"/></svg>`;
}

function buildVdPipsHtml(score, tone = 'select', segments = 5) {
  const segCount = segments === 10 ? 10 : 5;
  const rawScore = Number(score) || 0;
  const lit = segCount === 10
    ? Math.max(1, Math.min(10, Math.round(rawScore)))
    : Math.max(1, Math.min(5, Math.round(rawScore / 2)));
  const t = escapeXmlText(tone || 'select');
  const segAttr = segCount === 10 ? ' data-segments="10"' : '';
  let html = `<span class="ui-vd-pips"${segAttr} aria-label="${Math.round(rawScore)} / 10">`;
  for (let i = 0; i < segCount; i += 1) {
    html += `<i class="${i < lit ? 'is-lit is-on' : ''}" data-tone="${t}"></i>`;
  }
  return `${html}</span>`;
}

/**
 * 渲染共享载具参数详情卡（同时服务 /play 右下舱上浮宽体卡、/armory 右侧档案与 /ui-spec 活体演示）。
 */
export function renderVehicleDetailCard(containerEl, spec, options = {}) {
  if (!containerEl || !spec) return null;
  const {
    narrow = false,
    dossier = false,
    showClose = true,
    hideHead = false,
    foldOpen = false,
    onClose = null,
    onWeaponClick = null,
  } = options;

  const isArmory = spec.mode === 'armory';
  const isDossier = Boolean(dossier);
  const isPlane = Boolean(spec.usesFuel && spec.fuel);
  const channel = spec.channel || 'ground';
  const fuel = isPlane ? spec.fuel : null;
  const fuelIsBingo = Boolean(isPlane && !isArmory && (fuel.bingoState === 'bingo' || fuel.bingoState === 'rtb_bingo'));
  const fuelIsLow = Boolean(isPlane && !isArmory && !fuelIsBingo && fuel.bingoState === 'low');

  let statusLbl = '机体耐久 (HP)';
  let statusVal = '';
  let statusValHtml = '';
  let statusValCls = '';
  let barPct = 100;
  let barColor = `var(--ui-ch-${channel})`;
  let bonusHtml = '';
  let bingoTickHtml = '';

  if (isPlane && fuel) {
    barPct = Math.max(0, Math.min(100, Math.round(fuel.pct ?? 100)));
    const rateTxt = Number(fuel.burnRate || 1).toFixed(2).replace(/\.00$/, '.0');
    statusLbl = isArmory
      ? '战术燃油 · 满油巡航'
      : `战术燃油 · ${escapeXmlText(fuel.modeLabel || '巡航')} ${rateTxt}×`;
    statusVal = isArmory
      ? `100% · ${formatVdClock(fuel.maxSec)} (红线 ${Math.round(fuel.bingoThresholdPct)}%)`
      : `${barPct}% · ${formatVdClock(fuel.remainSec)}${fuelIsBingo ? ' [BINGO]' : ` (红线 ${Math.round(fuel.bingoThresholdPct)}%)`}`;
    statusValHtml = (isDossier && isArmory)
      ? `<strong>100%</strong><span class="ui-vd-unit"> · ${escapeXmlText(formatVdClock(fuel.maxSec))}</span><span class="ui-vd-bingo-pill">Bingo ${Math.round(fuel.bingoThresholdPct)}%</span>`
      : escapeXmlText(statusVal);
    barColor = fuelIsBingo ? 'var(--ui-state-danger)' : (fuelIsLow ? 'var(--ui-state-warn)' : 'var(--ui-ch-plane)');
    statusValCls = fuelIsBingo ? 'is-danger' : (fuelIsLow ? 'is-warn' : 'is-plane');
    const tickLeft = Math.max(5, Math.min(95, Number(fuel.bingoThresholdPct) || 14));
    bingoTickHtml = `<div class="ui-vd-bingo-tick" style="left:${tickLeft}%" title="动态 Bingo 返航红线 ${Math.round(tickLeft)}%"></div>`;
  } else {
    const maxHp = Math.max(1, Number(spec.maxHp) || 100);
    const curHp = Math.max(0, Math.min(maxHp, Number.isFinite(spec.hp) ? spec.hp : maxHp));
    barPct = Math.round((curHp / maxHp) * 100);
    const bonus = Math.max(0, Math.min(40, Number(spec.bonusArmorPct) || 0));
    statusVal = `${curHp} / ${maxHp}${bonus > 0 ? ` +${bonus}%` : ''}`;
    statusValHtml = (isDossier && isArmory)
      ? `<strong>${maxHp}</strong><span class="ui-vd-unit"> HP</span>${bonus > 0 ? `<span class="ui-vd-bonus-pill">+${bonus}% 反应甲</span>` : ''}`
      : escapeXmlText(statusVal);
    barColor = barPct < 25 ? 'var(--ui-state-danger)' : `var(--ui-ch-${channel})`;
    statusValCls = barPct < 25 ? 'is-danger' : '';
    if (bonus > 0) {
      bonusHtml = `<div class="ui-vd-bonus" style="left:${Math.max(0, 100 - bonus)}%;width:${bonus}%"></div>`;
    }
  }

  const extraBadge = (isPlane && !narrow)
    ? `<span class="ui-badge" data-tone="${fuelIsBingo ? 'danger' : (fuelIsLow ? 'warn' : 'plane')}">${fuelIsBingo ? '低油返航' : `整备 ${fuel.rearmCooldownSec}s`}</span>`
    : '';

  const kpis = Array.isArray(spec.kpis) ? spec.kpis.slice(0, 4) : [];
  const caps = Array.isArray(spec.caps) ? spec.caps.slice(0, 3) : [];
  const weapons = Array.isArray(spec.weapons) ? spec.weapons : [];
  const foldMeta = Array.isArray(spec.foldMeta) ? spec.foldMeta : [];
  const sameKindOnly = weapons.length > 1 && weapons.every(w => resolveWeaponIconKind(w.kind) === resolveWeaponIconKind(weapons[0].kind));

  const capsHtml = caps.length
    ? (isDossier
        ? `
    <div class="ui-vd-section">
      <div class="ui-vd-sec-head"><span>战力评估</span><span class="ui-mono">10 分制</span></div>
      <div class="ui-vd-caps">
        ${caps.map(c => `
          <div class="ui-vd-cap">
            <span>${escapeXmlText(c.k)}</span>
            ${buildVdPipsHtml(c.score, c.tone, 10)}
            <b>${Math.round(Number(c.score) || 0)}/10</b>
          </div>
        `).join('')}
      </div>
    </div>`
        : `
    <div class="ui-vd-caps">
      ${caps.map(c => `
        <div class="ui-vd-cap">
          <div class="ui-vd-cap-top"><span>${escapeXmlText(c.k)}</span><b>${Math.round(Number(c.score) || 0)}/10</b></div>
          ${buildVdPipsHtml(c.score, c.tone, 5)}
        </div>
      `).join('')}
    </div>`)
    : '';

  const weaponsListHtml = `
    <div class="ui-vd-weps">
      ${weapons.map((w, idx) => {
        const rangeTxt = w.maxRangeM > 0 ? `${w.minRangeM > 0 ? `${w.minRangeM}–` : ''}${w.maxRangeM}m` : '电子对抗';
        const splashTxt = w.splashOuterM > 0 ? ` · 爆${w.splashInnerM}/${w.splashOuterM}m` : (w.damage > 0 ? ` · 伤${w.damage}` : '');
        const ammoTxt = w.maxAmmo > 0 ? `${w.ammo}/${w.maxAmmo}` : '常驻吊舱';
        const clickable = Boolean(w.clickable && typeof onWeaponClick === 'function');
        const tag = clickable ? 'button' : 'div';
        const typeAttr = clickable ? 'type="button"' : '';
        const wepKind = resolveWeaponIconKind(w.kind);
        const icoElHtml = (isDossier && sameKindOnly)
          ? `<span class="ui-vd-wep-ico is-slot-num">${String(idx + 1).padStart(2, '0')}</span>`
          : `<span class="ui-vd-wep-ico" data-wep-kind="${escapeXmlText(wepKind)}">${buildVdWeaponSvg(w.kind, isDossier ? 15 : 14)}</span>`;
        return `
          <${tag} ${typeAttr} class="ui-vd-wep${clickable ? ' is-clickable' : ''}"
            data-airlab-weapon-id="${escapeXmlText(w.id || '')}"
            data-ammo="${Number(w.ammo) || 0}"
            data-max-ammo="${Number(w.maxAmmo) || 0}"
            data-can-target-air="${String(Boolean(w.canTargetAir))}"
            data-detail-weapon-cmd="${escapeXmlText(w.actionCmd || '')}">
            ${icoElHtml}
            <span class="ui-vd-wep-body">
              <span class="ui-vd-wep-r1">
                <strong>${escapeXmlText(w.name)}</strong>
                <b>${escapeXmlText(ammoTxt)}</b>
              </span>
              <span class="ui-vd-wep-r2">
                <span>${escapeXmlText(`${rangeTxt}${splashTxt}`)}</span>
                <span class="ui-vd-role-tag">${escapeXmlText(w.roleTag || '常规')}</span>
              </span>
            </span>
          </${tag}>`;
      }).join('')}
    </div>`;

  const weaponsBlockHtml = isDossier
    ? `<div class="ui-vd-section">
      <div class="ui-vd-sec-head"><span>武器配置</span><span class="ui-mono">${weapons.length} 项</span></div>
      ${weaponsListHtml}
    </div>`
    : weaponsListHtml;

  const foldItems = isDossier
    ? [...foldMeta, ['规范版本', spec.specVersion || 'ba-source-ssot-v1']]
    : foldMeta;

  const innerHtml = `
    ${hideHead ? '' : `<div class="ui-vd-head">
      <div class="ui-vd-id">
        <span class="ui-vd-ico">${buildVdVehicleSvg(spec.iconKind, 15)}</span>
        <div class="ui-vd-titles">
          <strong>${escapeXmlText(spec.shortName || spec.slug)}</strong>
          <small>${escapeXmlText(spec.subTitle || spec.channelLabel || '')}</small>
        </div>
      </div>
      <div class="ui-vd-badges">
        <span class="ui-badge" data-tone="${escapeXmlText(channel)}">${escapeXmlText(spec.channelLabel || channel)}</span>
        <span class="ui-badge" data-tone="select">${Math.round(Number(spec.cost) || 0)} pt</span>
        ${extraBadge}
        ${showClose ? '<button type="button" class="ui-vd-close" data-vd-close="1" title="收起 [I / Esc]" aria-label="收起载具详情卡">✕</button>' : ''}
      </div>
    </div>`}

    <div class="ui-vd-status">
      <div class="ui-vd-status-head">
        <span class="ui-vd-status-lbl">${statusLbl}</span>
        <span class="ui-vd-status-val ${statusValCls}">${statusValHtml}</span>
      </div>
      <div class="ui-vd-track">
        <div class="ui-vd-fill" style="width:${barPct}%;background:${barColor}"></div>
        ${bonusHtml}
        ${bingoTickHtml}
      </div>
    </div>

    <div class="ui-vd-kpi-row">
      ${kpis.map(it => `<div class="ui-vd-kpi"><span>${escapeXmlText(it.k)}</span><b>${escapeXmlText(it.v)}</b></div>`).join('')}
    </div>

    ${capsHtml}

    ${weaponsBlockHtml}

    ${foldItems.length ? `
    <details class="ui-vd-fold"${foldOpen ? ' open' : ''}>
      <summary>
        <span><span class="ui-vd-fold-caret" aria-hidden="true">▸</span> 更多原始参数与基底</span>
        ${isDossier ? '<span class="ui-vd-fold-hint">展开</span>' : `<span class="ui-mono">${escapeXmlText(spec.specVersion || 'ba-source-ssot-v1')}</span>`}
      </summary>
      <div class="ui-vd-fold-grid">
        ${foldItems.map(([k, v]) => `<div class="ui-vd-fold-row"><span>${escapeXmlText(k)}</span><b>${escapeXmlText(v)}</b></div>`).join('')}
      </div>
    </details>` : ''}
  `;

  const cardEl = containerEl.classList.contains('ui-vd-card')
    ? containerEl
    : (() => {
        let inner = containerEl.querySelector(':scope > .ui-vd-card');
        if (!inner) {
          inner = document.createElement('div');
          inner.className = 'ui-vd-card';
          containerEl.replaceChildren(inner);
        }
        return inner;
      })();

  cardEl.dataset.channel = channel;
  cardEl.classList.toggle('is-narrow', Boolean(narrow));
  cardEl.classList.toggle('ui-vd-card--dossier', isDossier);
  cardEl.classList.toggle('is-fuel-low', fuelIsLow);
  cardEl.classList.toggle('is-bingo', fuelIsBingo);
  cardEl.innerHTML = innerHtml;

  if (typeof onClose === 'function') {
    cardEl.querySelector('[data-vd-close]')?.addEventListener('click', () => onClose());
  }
  if (typeof onWeaponClick === 'function') {
    cardEl.querySelectorAll('.ui-vd-wep.is-clickable').forEach(btn => {
      const wid = btn.getAttribute('data-airlab-weapon-id');
      btn.addEventListener('click', () => {
        const target = weapons.find(it => it.id === wid);
        if (target) onWeaponClick(target);
      });
    });
  }
  return cardEl;
}

/**
 * 渲染共享兵牌悬停精简浮卡（用于 /play 底部单机卡或 ×N 聚合卡悬停速览，以及 /ui-spec 活体演示）。
 */
export function renderVehicleHoverCard(containerEl, spec, options = {}) {
  if (!containerEl || !spec) return null;
  const isGroup = Boolean(options.isGroup && (options.count || 0) > 1);
  const count = Math.max(1, Number(options.count) || 1);
  const isPlane = Boolean(spec.usesFuel && spec.fuel);
  const channel = spec.channel || 'ground';
  const fuel = isPlane ? spec.fuel : null;
  const fuelIsBingo = Boolean(isPlane && (fuel.bingoState === 'bingo' || fuel.bingoState === 'rtb_bingo'));
  const fuelIsLow = Boolean(isPlane && !fuelIsBingo && fuel.bingoState === 'low');

  const barPct = Number.isFinite(options.avgPct)
    ? Math.max(0, Math.min(100, Math.round(options.avgPct)))
    : (isPlane
        ? Math.max(0, Math.min(100, Math.round(fuel.pct ?? 100)))
        : Math.max(0, Math.min(100, Math.round(((spec.hp ?? spec.maxHp ?? 100) / Math.max(1, spec.maxHp ?? 100)) * 100))));

  const barColor = isPlane
    ? (fuelIsBingo ? 'var(--ui-state-danger)' : (fuelIsLow ? 'var(--ui-state-warn)' : 'var(--ui-ch-plane)'))
    : (barPct < 25 ? 'var(--ui-state-danger)' : `var(--ui-ch-${channel})`);

  const rateTxt = isPlane ? Number(fuel.burnRate || 1).toFixed(2).replace(/\.00$/, '.0') : '';
  const statusRight = isPlane
    ? (isGroup
        ? `均油 ${barPct}% · ×${count} 架`
        : `${barPct}% · ${formatVdClock(fuel.remainSec)} (${fuel.modeLabel || '巡航'} ${rateTxt}×)`)
    : (isGroup
        ? `均血 ${barPct}% · 在场 ×${count}`
        : `HP ${spec.hp ?? 0} / ${spec.maxHp ?? 0}`);

  const quickStats = isPlane
    ? [['留空', formatVdClock(fuel.maxSec)], ['红线', `${Math.round(fuel.bingoThresholdPct)}%`], ['整备', `${fuel.rearmCooldownSec}s`]]
    : (Array.isArray(spec.kpis) ? spec.kpis.slice(0, 3).map(it => [String(it.k || '').slice(-2) || it.k, it.v]) : []);

  const topWeapons = Array.isArray(spec.weapons) ? spec.weapons.slice(0, 3) : [];
  const cardEl = containerEl.classList.contains('ui-vd-card')
    ? containerEl
    : (() => {
        let inner = containerEl.querySelector(':scope > .ui-vd-card');
        if (!inner) {
          inner = document.createElement('div');
          inner.className = 'ui-vd-card ui-vd-hover';
          containerEl.replaceChildren(inner);
        }
        return inner;
      })();

  cardEl.classList.add('ui-vd-card', 'ui-vd-hover');
  cardEl.dataset.channel = channel;
  cardEl.classList.toggle('is-fuel-low', fuelIsLow);
  cardEl.classList.toggle('is-bingo', fuelIsBingo);
  cardEl.innerHTML = `
    <div class="ui-vd-head" style="padding-bottom:4px">
      <div class="ui-vd-id">
        <span class="ui-vd-ico" style="width:22px;height:22px">${buildVdVehicleSvg(spec.iconKind, 13)}</span>
        <div class="ui-vd-titles">
          <strong style="font-size:12px">${escapeXmlText(spec.shortName || spec.slug)}${isGroup ? ` ×${count}` : ''}</strong>
          <small>${escapeXmlText(isGroup ? '同型聚合编队 · 点击 ×N 展开单机' : (spec.subTitle || spec.channelLabel || ''))}</small>
        </div>
      </div>
      <span class="ui-badge" data-tone="${escapeXmlText(channel)}">${escapeXmlText(spec.channelLabel || channel)}</span>
    </div>

    <div class="ui-vd-status">
      <div class="ui-vd-status-head" style="font-size:9.5px">
        <span class="ui-vd-status-lbl">${isPlane ? '战术燃油' : '耐久状态'}</span>
        <span class="ui-vd-status-val ${fuelIsBingo ? 'is-danger' : (fuelIsLow ? 'is-warn' : '')}" style="font-size:10px">${escapeXmlText(statusRight)}</span>
      </div>
      <div class="ui-vd-track" style="height:6px">
        <div class="ui-vd-fill" style="width:${barPct}%;background:${barColor}"></div>
        ${isPlane ? `<div class="ui-vd-bingo-tick" style="left:${Math.max(5, Math.min(95, Number(fuel.bingoThresholdPct) || 14))}%"></div>` : ''}
      </div>
    </div>

    <div class="ui-vd-hover-stats">
      ${quickStats.map(([k, v]) => `<span>${escapeXmlText(k)} <b>${escapeXmlText(v)}</b></span>`).join('')}
    </div>

    ${topWeapons.length ? `
    <div class="ui-vd-hover-weps">
      ${topWeapons.map(w => {
        const ammoStr = w.maxAmmo > 0 ? `${w.ammo}/${w.maxAmmo}` : '';
        const rightStr = [ammoStr, w.roleTag].filter(Boolean).join(' · ');
        return `
          <div class="ui-vd-hover-wep">
            <span class="ui-vd-hover-wep-l">
              <span style="color:var(--vd-ch);display:inline-flex">${buildVdWeaponSvg(w.kind, 11)}</span>
              <span>${escapeXmlText(w.name)}</span>
            </span>
            <span class="ui-vd-hover-wep-r">${escapeXmlText(rightStr)}</span>
          </div>`;
      }).join('')}
    </div>` : ''}
  `;
  return cardEl;
}

/**
 * 底部兵牌悬停精简浮卡控制器（180ms 防扫过误闪 + 自动横向边界钳制 + 外部弹窗互斥）。
 */
export function attachDeckHoverCardController({
  deckEl,
  hoverCardEl,
  resolvePayload,
  shouldSuppress = null,
  delayMs = 180,
} = {}) {
  if (!deckEl || !hoverCardEl || typeof resolvePayload !== 'function') {
    return Object.freeze({ hide: () => {}, destroy: () => {} });
  }
  let timer = 0;
  let activeCardEl = null;

  const hide = () => {
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
    activeCardEl = null;
    hoverCardEl.hidden = true;
  };

  const showForCard = (cardEl) => {
    if (!cardEl || !document.contains(cardEl) || (shouldSuppress && shouldSuppress())) {
      hide();
      return;
    }
    const payload = resolvePayload(cardEl);
    if (!payload || !payload.spec) {
      hide();
      return;
    }
    renderVehicleHoverCard(hoverCardEl, payload.spec, payload.options || {});
    hoverCardEl.hidden = false;
    const cRect = cardEl.getBoundingClientRect();
    const dRect = deckEl.getBoundingClientRect();
    const hW = hoverCardEl.offsetWidth || 260;
    const rawLeft = (cRect.left - dRect.left) + (cRect.width - hW) * 0.5;
    const maxLeft = Math.max(0, dRect.width - hW);
    const clampedLeft = Math.max(0, Math.min(maxLeft, rawLeft));
    hoverCardEl.style.left = `${Math.round(clampedLeft)}px`;
  };

  const onPointerOver = (e) => {
    if (shouldSuppress && shouldSuppress()) {
      hide();
      return;
    }
    const cardEl = e.target?.closest?.('.scv-unit-card, .ui-banner-card');
    if (!cardEl || !deckEl.contains(cardEl)) return;
    if (cardEl === activeCardEl && !hoverCardEl.hidden) return;
    activeCardEl = cardEl;
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = 0;
      showForCard(cardEl);
    }, Math.max(0, Number(delayMs) || 0));
  };

  const onPointerOut = (e) => {
    if (!activeCardEl) return;
    const rel = e.relatedTarget;
    if (rel && activeCardEl.contains(rel)) return;
    const nextCard = rel?.closest?.('.scv-unit-card, .ui-banner-card');
    if (nextCard && deckEl.contains(nextCard)) return;
    hide();
  };

  const onPointerDown = () => hide();

  deckEl.addEventListener('pointerover', onPointerOver);
  deckEl.addEventListener('pointerout', onPointerOut);
  deckEl.addEventListener('pointerdown', onPointerDown);

  return Object.freeze({
    hide,
    destroy: () => {
      hide();
      deckEl.removeEventListener('pointerover', onPointerOver);
      deckEl.removeEventListener('pointerout', onPointerOut);
      deckEl.removeEventListener('pointerdown', onPointerDown);
    },
  });
}

/* ==========================================================================
   V2.2 全局输入模态切换（键鼠 / PS5 / Xbox · 5 类键帽原语自动无裁切同步）
   ========================================================================== */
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
      modeTag: '战术轮盘',
      tone: 'select',
      style,
      psConfirmSwap,
      items: [
        { keys: ['rs'], label: '甩选扇区' },
        { keys: ['l1_r1'], label: '松开执行' },
        { keys: ['cancel'], label: '取消' },
      ],
    };
  }

  if (sonarActive) {
    return {
      modeTag: '声呐刷选',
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
      return {
        modeTag: '拖线扫射',
        tone: 'plane',
        style,
        psConfirmSwap,
        items: [
          { keys: ['ls'], label: '定起点' },
          { keys: ['r2'], label: '按住拉线 · 松手发射' },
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
          { keys: ['face_north'], label: '立即齐投' },
          { keys: ['cancel'], label: '退出瞄准' },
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
          { keys: ['r2'], label: '半压看射程 · 深压发射' },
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
      modeTag: 'R2 武器层',
      tone: 'select',
      style,
      psConfirmSwap,
      items: [
        { keys: ['face_north', 'face_east', 'face_west', 'face_south'], label: '菱盘直出' },
        { keys: ['l1', 'r1'], label: '辅助动作' },
        { keys: ['dpad_lr'], label: '切换攻/机' },
      ],
    };
  }

  if (selectedCount > 0) {
    const chTone = channel === 'plane' || channel === 'heli' || channel === 'ground' ? channel : 'select';
    return {
      modeTag: selectedCount > 1 ? `编队 ×${selectedCount}` : '单车指挥',
      tone: chTone,
      style,
      psConfirmSwap,
      items: [
        { keys: ['l1', 'r1'], label: '切载具' },
        { keys: ['l1_r1'], label: '轮盘' },
        { keys: ['confirm'], label: '选/声呐' },
        { keys: ['face_west'], label: '移/朝向' },
        { keys: ['r2'], label: '武器菱盘' },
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
      { keys: ['confirm'], label: '点选/声呐' },
      { keys: ['dpad_ud'], label: '三档视距' },
      { keys: ['create'], label: '增援部署' },
      { keys: ['dpad_lr'], label: '召回编组' },
    ],
  };
}

/**
 * 渲染共享主机手柄底部极简情景提示条（.ui-gp-context-bar），带签名去重，零多余重排。
 */
function escapeCtxHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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

const PANEL_HEIGHT_ANIM_TIMERS = new WeakMap();

/**
 * 面板平滑高度收缩与展开插值器（支持分类切换、搜索筛选、演训管理折叠与抽屉开关零硬切）。
 * 可随时打断，严格遵守 prefers-reduced-motion，并在收起完成时自动同步 panelEl.hidden = true。
 */
export function animatePanelHeight(
  panelEl,
  mutateFn,
  { collapsed = false, durationMs = 230, onDone = null } = {},
) {
  if (!panelEl) {
    mutateFn?.();
    onDone?.();
    return;
  }

  const prevTid = PANEL_HEIGHT_ANIM_TIMERS.get(panelEl);
  if (prevTid) {
    window.clearTimeout(prevTid);
    PANEL_HEIGHT_ANIM_TIMERS.delete(panelEl);
  }

  const reducedMotion = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const wasHidden = panelEl.hidden;
  const wasCollapsed = wasHidden || panelEl.classList.contains('is-collapsed');
  const fromH = wasHidden ? 0 : Math.round(panelEl.getBoundingClientRect().height * 10) / 10;

  if (reducedMotion) {
    panelEl.style.transition = '';
    panelEl.style.paddingTop = '';
    panelEl.style.paddingBottom = '';
    panelEl.style.opacity = '';
    mutateFn?.();
    if (collapsed) {
      panelEl.classList.add('is-collapsed');
      panelEl.style.height = '0px';
      panelEl.hidden = true;
    } else {
      panelEl.hidden = false;
      panelEl.classList.remove('is-collapsed');
      panelEl.style.height = '';
    }
    onDone?.();
    return;
  }

  panelEl.style.transition = 'none';

  if (collapsed) {
    mutateFn?.();
    if (wasHidden || fromH < 1) {
      panelEl.classList.add('is-collapsed');
      panelEl.style.height = '0px';
      panelEl.style.paddingTop = '';
      panelEl.style.paddingBottom = '';
      panelEl.style.transition = '';
      panelEl.hidden = true;
      onDone?.();
      return;
    }
    panelEl.hidden = false;
    panelEl.style.height = `${fromH}px`;
    void panelEl.offsetHeight;
    panelEl.style.transition = `height ${durationMs}ms var(--ui-ease-out), opacity 180ms var(--ui-ease-out), padding ${durationMs}ms var(--ui-ease-out), border-color 180ms`;
    panelEl.classList.add('is-collapsed');
    panelEl.style.height = '0px';
    panelEl.style.paddingTop = '0px';
    panelEl.style.paddingBottom = '0px';
    const tid = window.setTimeout(() => {
      panelEl.style.transition = '';
      panelEl.style.paddingTop = '';
      panelEl.style.paddingBottom = '';
      panelEl.hidden = true;
      PANEL_HEIGHT_ANIM_TIMERS.delete(panelEl);
      onDone?.();
    }, durationMs + 40);
    PANEL_HEIGHT_ANIM_TIMERS.set(panelEl, tid);
    return;
  }

  panelEl.hidden = false;
  panelEl.classList.remove('is-collapsed');
  panelEl.style.height = 'auto';
  panelEl.style.paddingTop = '';
  panelEl.style.paddingBottom = '';
  mutateFn?.();
  const toH = Math.round(panelEl.getBoundingClientRect().height * 10) / 10;

  if (!wasCollapsed && Math.abs(toH - fromH) < 1.5) {
    panelEl.style.height = '';
    panelEl.style.transition = '';
    onDone?.();
    return;
  }

  const startH = wasCollapsed ? 0 : fromH;
  panelEl.style.height = `${startH}px`;
  if (wasCollapsed) {
    panelEl.style.opacity = '0';
    panelEl.style.paddingTop = '0px';
    panelEl.style.paddingBottom = '0px';
  }
  void panelEl.offsetHeight;
  panelEl.style.transition = `height ${durationMs}ms var(--ui-ease-out), opacity 190ms var(--ui-ease-out), padding ${durationMs}ms var(--ui-ease-out)`;
  panelEl.style.height = `${toH}px`;
  if (wasCollapsed) {
    panelEl.style.opacity = '';
    panelEl.style.paddingTop = '';
    panelEl.style.paddingBottom = '';
  }

  const tid = window.setTimeout(() => {
    panelEl.style.transition = '';
    panelEl.style.height = '';
    PANEL_HEIGHT_ANIM_TIMERS.delete(panelEl);
    onDone?.();
  }, durationMs + 45);
  PANEL_HEIGHT_ANIM_TIMERS.set(panelEl, tid);
}

/**
 * 方案 B 炉石式重金属兵牌三级重量物理参数（重锤 / 装甲 / 空勤）。
 */
export const CARD_WEIGHT_PROFILES = Object.freeze({
  heavy: Object.freeze({
    key: 'heavy',
    label: '重锤',
    anticipateMs: 85,
    flyMs: 440,
    apexStart: 0.42,
    apexEnd: 0.58,
    zPeak: 158,
    hitStopMs: 28,
    dockRecoilPx: 5.5,
    neighborPushPx: 6.5,
    sparkCount: 10,
    thumpStartHz: 76,
    thumpEndHz: 28,
    thumpGain: 0.32,
  }),
  medium: Object.freeze({
    key: 'medium',
    label: '装甲',
    anticipateMs: 68,
    flyMs: 385,
    apexStart: 0.42,
    apexEnd: 0.54,
    zPeak: 128,
    hitStopMs: 22,
    dockRecoilPx: 3.8,
    neighborPushPx: 4.6,
    sparkCount: 8,
    thumpStartHz: 98,
    thumpEndHz: 38,
    thumpGain: 0.24,
  }),
  light: Object.freeze({
    key: 'light',
    label: '空勤',
    anticipateMs: 55,
    flyMs: 335,
    apexStart: 0.43,
    apexEnd: 0.51,
    zPeak: 108,
    hitStopMs: 16,
    dockRecoilPx: 2.6,
    neighborPushPx: 3.2,
    sparkCount: 6,
    thumpStartHz: 124,
    thumpEndHz: 52,
    thumpGain: 0.19,
  }),
});

/** 根据载具记录/兵种通道自动映射三级重量级物理档位。 */
export function resolveCardWeightProfile(rec = {}) {
  const ch = String(rec?.channel || rec?.ch || '').toLowerCase();
  const cat = String(rec?.deployCategory || rec?.cat || '').toLowerCase();
  const icon = String(rec?.iconKind || rec?.role || '').toLowerCase();
  if (ch === 'plane' || ch === 'heli' || cat === 'plane' || cat === 'heli') {
    if (icon === 'trans_heli' || String(rec?.slug || '').includes('AC130')) {
      return CARD_WEIGHT_PROFILES.medium;
    }
    return CARD_WEIGHT_PROFILES.light;
  }
  if (cat === 'armor' || icon === 'mbt' || icon === 'arty' || icon === 'supply') {
    return CARD_WEIGHT_PROFILES.heavy;
  }
  return CARD_WEIGHT_PROFILES.medium;
}

/**
 * 方案 B 炉石式厚重发牌/收牌物理动效与程序化金属砸槽音效引擎（同源供 /play 与 /ui-spec 8.7 复用）。
 * 3D perspective+translateZ 严格仅作用于临时 .ui-fly-card，落地即移除；完整尊重 prefers-reduced-motion。
 */
export function createHeavyCardAnimator({
  getDeckShellEl = null,
  getDeckStripEl = null,
  isSfxEnabled = () => true,
} = {}) {
  let audioCtx = null;
  let dockRecoilRaf = 0;
  let activeFlightCount = 0;

  const ensureAudio = () => {
    if (typeof window === 'undefined' || !isSfxEnabled?.()) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch {
      return null;
    }
  };

  const makeNoise = (ac, sec) => {
    const len = Math.max(1, Math.floor(ac.sampleRate * sec));
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
    return buf;
  };

  const playCardSfx = (kind, weight = CARD_WEIGHT_PROFILES.medium) => {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    try {
      if (kind === 'lift') {
        const src = ac.createBufferSource();
        src.buffer = makeNoise(ac, 0.06);
        const bp = ac.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2100, now);
        bp.frequency.exponentialRampToValueAtTime(3300, now + 0.055);
        bp.Q.value = 3.2;
        const g = ac.createGain();
        g.gain.setValueAtTime(0.08, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
        src.connect(bp).connect(g).connect(ac.destination);
        src.start(now);
      } else if (kind === 'slam') {
        const osc = ac.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(weight.thumpStartHz || 88, now);
        osc.frequency.exponentialRampToValueAtTime(weight.thumpEndHz || 34, now + 0.16);
        const og = ac.createGain();
        og.gain.setValueAtTime(weight.thumpGain || 0.25, now);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        osc.connect(og).connect(ac.destination);
        osc.start(now);
        osc.stop(now + 0.21);

        const n = ac.createBufferSource();
        n.buffer = makeNoise(ac, 0.085);
        const lp = ac.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(420, now);
        const ng = ac.createGain();
        ng.gain.setValueAtTime((weight.thumpGain || 0.25) * 0.48, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
        n.connect(lp).connect(ng).connect(ac.destination);
        n.start(now);

        const click = ac.createOscillator();
        click.type = 'triangle';
        click.frequency.setValueAtTime(1650, now);
        click.frequency.exponentialRampToValueAtTime(620, now + 0.022);
        const cg = ac.createGain();
        cg.gain.setValueAtTime(0.1, now);
        cg.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
        click.connect(cg).connect(ac.destination);
        click.start(now);
        click.stop(now + 0.027);
      } else if (kind === 'recallLock' || kind === 'recall') {
        const osc = ac.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(180, now);
        osc.frequency.exponentialRampToValueAtTime(75, now + 0.08);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.2, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.connect(g).connect(ac.destination);
        osc.start(now);
        osc.stop(now + 0.095);
      } else if (kind === 'tick') {
        const osc = ac.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1180, now);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.04, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.015);
        osc.connect(g).connect(ac.destination);
        osc.start(now);
        osc.stop(now + 0.018);
      }
    } catch {
      // 无音频硬件或未解锁时静默降级
    }
  };

  const isReducedMotion = () => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  const triggerDockRecoil = (pxOrProfile = 4) => {
    const deckEl = getDeckShellEl?.();
    if (!deckEl || isReducedMotion()) return;
    const px = (typeof pxOrProfile === 'object' && pxOrProfile !== null)
      ? (Number(pxOrProfile.dockRecoilPx) || 4)
      : (Number(pxOrProfile) || 4);
    window.cancelAnimationFrame(dockRecoilRaf);
    deckEl.classList.add('is-slam-flash');
    const dur = 240;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      let y = 0;
      if (p < 0.24) y = px * (p / 0.24);
      else if (p < 0.68) {
        const u = (p - 0.24) / 0.44;
        y = px * (1 - u) - px * 0.22 * Math.sin(u * Math.PI);
      } else {
        const u = (p - 0.68) / 0.32;
        y = -px * 0.12 * (1 - u);
      }
      deckEl.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
      if (p < 1) {
        dockRecoilRaf = window.requestAnimationFrame(step);
      } else {
        deckEl.style.transform = '';
        deckEl.classList.remove('is-slam-flash');
      }
    };
    dockRecoilRaf = window.requestAnimationFrame(step);
  };

  const triggerNeighborRipple = (landedCardEl, pushPxOrProfile = 4.5) => {
    const stripEl = getDeckStripEl?.();
    if (!stripEl || !landedCardEl || isReducedMotion()) return;
    const pushPx = (typeof pushPxOrProfile === 'object' && pushPxOrProfile !== null)
      ? (Number(pushPxOrProfile.neighborPushPx) || 4.5)
      : (Number(pushPxOrProfile) || 4.5);
    const cards = [...stripEl.querySelectorAll('.ui-banner-card')];
    const idx = cards.indexOf(landedCardEl);
    if (idx < 0) return;
    const nudge = (el, dir, factor) => {
      if (!el) return;
      el.style.transform = `translate3d(${(dir * pushPx * factor).toFixed(1)}px, 0, 0)`;
      window.setTimeout(() => {
        if (el.style.transform) el.style.transform = '';
      }, 165);
    };
    nudge(cards[idx - 1], -1, 1.0);
    nudge(cards[idx - 2], -1, 0.45);
    nudge(cards[idx + 1], 1, 1.0);
    nudge(cards[idx + 2], 1, 0.45);
  };

  const spawnFloatDelta = (rect, text, isRecall = false) => {
    if (!rect || isReducedMotion()) return;
    const el = document.createElement('div');
    el.className = `ui-deal-delta${isRecall ? ' is-recall' : ''}`;
    el.textContent = text;
    const cx = rect.left + rect.width * 0.5;
    const y = rect.top - 8;
    el.dataset.targetCenterX = cx.toFixed(1);
    document.body.append(el);
    const dur = 500;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      el.style.transform = `translate3d(${cx.toFixed(1)}px, ${(y - p * 34).toFixed(1)}px, 0) translateX(-50%)`;
      el.style.opacity = (1 - p).toFixed(3);
      if (p < 1) window.requestAnimationFrame(step);
      else el.remove();
    };
    window.requestAnimationFrame(step);
  };

  const spawnSlamVfx = (rect, weight = CARD_WEIGHT_PROFILES.medium, channel = 'ground') => {
    if (!rect || isReducedMotion()) return;
    const col = channel === 'plane' ? '#b197fc' : (channel === 'heli' ? '#68c8ff' : '#f0d372');
    const baseW = Math.max(24, Number(rect.width) || 68);
    const baseH = Math.max(24, Number(rect.height) || 92);
    const ring = document.createElement('div');
    ring.className = 'ui-slam-ring';
    ring.style.borderColor = col;
    // 初始化一次性锚定布局矩形，帧循环内严禁触碰 left/top/width/height，仅走纯 GPU transform + opacity（临时 VFX 节点，绝不作用于常驻 HUD 容器）
    ring.style.left = `${rect.left.toFixed(1)}px`;
    ring.style.top = `${rect.top.toFixed(1)}px`;
    ring.style.width = `${baseW.toFixed(1)}px`;
    ring.style.height = `${baseH.toFixed(1)}px`;
    ring.style.transform = 'translate3d(0, 0, 0) scale(1, 1)';
    ring.dataset.targetCenterX = (rect.left + baseW * 0.5).toFixed(1);
    document.body.append(ring);
    const rDur = 220;
    const rt0 = performance.now();
    const maxPad = (weight.dockRecoilPx || 4) * 4.0;
    const stepRing = (now) => {
      const p = Math.min(1, (now - rt0) / rDur);
      const e = 1 - Math.pow(1 - p, 2);
      const pad = e * maxPad;
      const sx = 1 + (pad * 2) / baseW;
      const sy = 1 + (pad * 1.4) / baseH;
      ring.style.transform = `translate3d(0, 0, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      ring.style.opacity = (0.88 * (1 - p)).toFixed(3);
      if (p < 1) window.requestAnimationFrame(stepRing);
      else ring.remove();
    };
    window.requestAnimationFrame(stepRing);

    const sparkCount = weight.sparkCount || 8;
    const cx = rect.left + baseW * 0.5;
    const cy = rect.top + baseH * 0.68;
    for (let i = 0; i < sparkCount; i += 1) {
      const isDust = i >= Math.ceil(sparkCount * 0.65);
      const sp = document.createElement('div');
      sp.className = `ui-slam-spark${isDust ? ' is-dust' : ''}`;
      if (!isDust) sp.style.background = i % 2 === 0 ? '#ffe9a3' : col;
      document.body.append(sp);
      const side = i % 2 === 0 ? -1 : 1;
      const spread = 0.25 + (i / sparkCount) * 0.85;
      const vx = side * (32 + spread * ((weight.dockRecoilPx || 4) * 10));
      const vy = -(16 + (i % 4) * 12);
      const rot = Math.atan2(vy, vx) * (180 / Math.PI);
      const sDur = isDust ? 300 : 230;
      const st0 = performance.now();
      const stepSpark = (now) => {
        const p = Math.min(1, (now - st0) / sDur);
        const e = 1 - Math.pow(1 - p, 2);
        const x = cx + side * (baseW * 0.34) + vx * e;
        const y = cy + vy * e + (isDust ? -8 * p : 36 * p * p);
        sp.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${rot.toFixed(0)}deg)`;
        sp.style.opacity = (1 - p).toFixed(3);
        if (p < 1) window.requestAnimationFrame(stepSpark);
        else sp.remove();
      };
      window.requestAnimationFrame(stepSpark);
    }
  };

  const animateHeavyCardFlight = (
    fromRect,
    toRect,
    cardInfo,
    { isRecall = false, fastSlam = false, onLand = null } = {},
  ) => new Promise((resolve) => {
    const w = cardInfo?.weightProfile || resolveCardWeightProfile(cardInfo);
    if (!fromRect || !toRect || isReducedMotion()) {
      onLand?.();
      resolve();
      return;
    }

    activeFlightCount += 1;
    let settled = false;
    const finishFlight = () => {
      if (settled) return;
      settled = true;
      activeFlightCount = Math.max(0, activeFlightCount - 1);
      card.remove();
      shadow.remove();
      onLand?.();
      resolve();
    };

    const shadow = document.createElement('div');
    shadow.className = 'ui-fly-shadow';
    document.body.append(shadow);

    const card = document.createElement('div');
    card.className = `ui-fly-card${isRecall ? ' is-recall' : ''}`;
    const safeName = escapeCtxHtml(cardInfo?.name || cardInfo?.slug || '');
    const safeRole = escapeCtxHtml(cardInfo?.roleTag || '');
    const safeSlug = String(cardInfo?.slug || '').trim();
    const safePortrait = escapeCtxHtml(cardInfo?.portraitUrl || '');
    card.innerHTML = `
      <div class="ui-fly-sheen"></div>
      <div class="ui-fly-card-top">
        <span class="ui-fly-card-tag">${isRecall ? '↑ 回锁' : `↓ ${escapeCtxHtml(w.label)}`}</span>
        ${safeRole ? `<span class="ui-fly-card-tag">${safeRole}</span>` : ''}
      </div>
      ${(!safeSlug && safePortrait) ? `<img src="${safePortrait}" draggable="false" alt="${safeName}" />` : ''}
      <span class="ui-fly-card-name">${safeName}</span>`;
    if (safeSlug) {
      const spriteStage = createVehiclePortraitEl(safeSlug, {
        kind: cardInfo?.iconKind || 'ifv',
        stageClass: 'ui-fly-card-art',
        fallback: false,
      });
      const nameEl = card.querySelector('.ui-fly-card-name');
      if (nameEl) card.insertBefore(spriteStage, nameEl);
      else card.append(spriteStage);
    }
    const sheen = card.querySelector('.ui-fly-sheen');
    document.body.append(card);

    const sx = fromRect.left + fromRect.width * 0.5 - 58;
    const sy = fromRect.top + fromRect.height * 0.5 - 59;
    const ex = toRect.left + toRect.width * 0.5 - 58;
    const ey = toRect.top + toRect.height * 0.5 - 59;
    const cx = (sx + ex) * 0.5 + (isRecall ? -64 : 64);
    const cy = Math.min(sy, ey) - (fastSlam ? 26 : 92);
    const dur = fastSlam ? 125 : w.flyMs;
    const t0 = performance.now();

    const tick = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      let u = p;
      let z = 0;
      let rx = 0;
      let ry = 0;
      let rz = 0;

      if (fastSlam) {
        u = p * p;
        z = (1 - u) * 54;
        rx = -10 * (1 - u);
      } else if (p < w.apexStart) {
        const k = p / w.apexStart;
        const ek = 1 - Math.pow(1 - k, 3);
        u = ek * 0.52;
        z = ek * w.zPeak;
        rx = 22 * Math.sin(k * Math.PI * 0.8);
        ry = (isRecall ? -15 : 15) * Math.sin(k * Math.PI);
        rz = (isRecall ? 8 : -8) * ek;
      } else if (p < w.apexEnd) {
        const k = (p - w.apexStart) / (w.apexEnd - w.apexStart);
        u = 0.52 + k * 0.04;
        z = w.zPeak + Math.sin(k * Math.PI) * 10;
        rx = 8 * (1 - k);
        ry = (isRecall ? -4 : 4) * (1 - k);
        rz = (isRecall ? 6 : -6) * (1 - k * 0.5);
        if (sheen) sheen.style.transform = `translate3d(${(-120 + k * 250).toFixed(1)}%, 0, 0)`;
      } else {
        const k = (p - w.apexEnd) / (1 - w.apexEnd);
        const ek = k * k * (0.4 + 0.6 * k);
        u = 0.56 + ek * 0.44;
        z = w.zPeak * (1 - ek);
        rx = -16 * Math.sin(k * Math.PI * 0.85);
        ry = (isRecall ? 8 : -8) * (1 - ek);
        rz = (isRecall ? 3 : -3) * (1 - ek);
      }

      const omt = 1 - u;
      const x = omt * omt * sx + 2 * omt * u * cx + u * u * ex;
      const y = omt * omt * sy + 2 * omt * u * cy + u * u * ey;

      card.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) perspective(880px) translateZ(${z.toFixed(1)}px) rotateX(${rx.toFixed(1)}deg) rotateY(${ry.toFixed(1)}deg) rotateZ(${rz.toFixed(1)}deg)`;
      // 预烘焙径向渐变软影：纯 GPU transform(translate3d+scale) + opacity，零 filter:blur 动态重算
      const shDx = -4 + z * 0.16;
      const shDy = -2 + z * 0.24;
      const shScale = 0.92 + z * 0.0024;
      const shOp = Math.max(0.22, 0.72 - z * 0.0028);
      shadow.style.transform = `translate3d(${(x + shDx).toFixed(1)}px, ${(y + shDy).toFixed(1)}px, 0) scale(${shScale.toFixed(3)})`;
      shadow.style.opacity = shOp.toFixed(3);

      if (p < 1) {
        window.requestAnimationFrame(tick);
      } else {
        card.style.transform = `translate3d(${ex.toFixed(1)}px, ${(ey + 3).toFixed(1)}px, 0)`;
        shadow.style.transform = `translate3d(${(ex - 4).toFixed(1)}px, ${(ey + 2).toFixed(1)}px, 0) scale(0.92)`;
        shadow.style.opacity = '0.82';
        window.setTimeout(finishFlight, w.hitStopMs);
      }
    };
    window.requestAnimationFrame(tick);
  });

  return Object.freeze({
    animateHeavyCardFlight,
    triggerDockRecoil,
    triggerNeighborRipple,
    spawnSlamVfx,
    spawnFloatDelta,
    playCardSfx,
    isAnimating: () => activeFlightCount > 0,
    getActiveFlightCount: () => activeFlightCount,
  });
}

const DEPLOY_FLIP_STATE_MAP = new WeakMap();

function unwrapDeployFlipSlotsNow(listEl) {
  if (!listEl) return;
  const slots = listEl.querySelectorAll('.ui-portrait-flip-slot');
  for (const slot of slots) {
    const card = slot.querySelector('.ui-portrait-card');
    if (card) {
      if (card.classList.contains('is-drag-source')) continue;
      slot.replaceWith(card);
    } else {
      slot.remove();
    }
  }
}

/** 分帧静默拆包（每帧最多 8 张），彻底消灭 50 张卡同帧拆包尾帧尖峰。 */
function scheduleChunkedUnwrap(listEl, st, myToken) {
  const slots = [...listEl.querySelectorAll('.ui-portrait-flip-slot')];
  if (!slots.length) return;
  let cursor = 0;
  const step = () => {
    if (st.token !== myToken || !listEl.isConnected) return;
    const end = Math.min(slots.length, cursor + 8);
    for (; cursor < end; cursor += 1) {
      const slot = slots[cursor];
      if (!slot.isConnected) continue;
      const card = slot.querySelector('.ui-portrait-card');
      if (card) {
        if (card.classList.contains('is-drag-source')) continue;
        slot.replaceWith(card);
      } else {
        slot.remove();
      }
    }
    if (cursor < slots.length) {
      st.rafId = window.requestAnimationFrame(step);
    } else {
      st.rafId = 0;
    }
  };
  st.rafId = window.requestAnimationFrame(step);
}

/** 单张卡片预包装辅助器：供 DocumentFragment 建树阶段一步装配，零二次 DOM 搬移与强制回流。 */
export function wrapCardForDeployFlipEntrance(cardEl, { delayMs = 0, durMs = 460 } = {}) {
  const slot = document.createElement('div');
  slot.className = 'ui-portrait-flip-slot is-flip-entering';
  slot.style.setProperty('--ui-card-delay', `${Math.max(0, Math.round(delayMs))}ms`);
  slot.style.setProperty('--ui-card-flip-dur', `${Math.max(160, Math.round(durMs))}ms`);

  const wrap = document.createElement('div');
  wrap.className = 'ui-portrait-flip-wrap is-flip-entering';
  wrap.style.setProperty('--ui-card-delay', `${Math.max(0, Math.round(delayMs))}ms`);
  wrap.style.setProperty('--ui-card-flip-dur', `${Math.max(160, Math.round(durMs))}ms`);

  const front = document.createElement('div');
  front.className = 'ui-portrait-face-front';
  front.append(cardEl);

  // 三楔盾徽标走 CSS Data-URI 伪元素，零 SVG DOM 开销
  const back = document.createElement('div');
  back.className = 'ui-portrait-face-back';
  back.setAttribute('aria-hidden', 'true');
  const lbl = document.createElement('span');
  lbl.className = 'ui-portrait-face-back-lbl';
  lbl.textContent = 'SCAVENGER';
  back.append(lbl);

  wrap.append(front, back);
  slot.append(wrap);
  return slot;
}

function playDeployFlipRippleSfx(cardCount, isSfxEnabled) {
  try {
    const prefs = loadUiPrefs();
    const enabled = typeof isSfxEnabled === 'function' ? Boolean(isSfxEnabled()) : prefs.sfxEnabled;
    const vol = Number.isFinite(Number(prefs.volume)) ? Number(prefs.volume) : 0.35;
    if (!enabled || vol <= 0.001) return false;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return false;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    if (sharedAudioCtx.state !== 'running') return false;
    const ticks = Math.min(5, Math.max(2, Math.round(cardCount / 12) + 2));
    const t0 = sharedAudioCtx.currentTime;
    const gainScale = Math.max(0.008, 0.075 * vol);
    for (let i = 0; i < ticks; i += 1) {
      const dt = i * 0.042;
      const osc = sharedAudioCtx.createOscillator();
      const g = sharedAudioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(580 + i * 95, t0 + dt);
      osc.frequency.exponentialRampToValueAtTime(240 + i * 40, t0 + dt + 0.032);
      g.gain.setValueAtTime(gainScale, t0 + dt);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.036);
      osc.connect(g).connect(sharedAudioCtx.destination);
      osc.start(t0 + dt);
      osc.stop(t0 + dt + 0.04);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 方案 B 发牌桌 180° 双面三楔盾金属卡背对角波浪入场翻转引擎（同源供 /play 与 /ui-spec 8.7 复用）。
 * 支持两种模式：① 建树阶段预包装（prewrappedCount > 0，零二次 DOM 搬移与强回流）；② 已挂载网格原地触发。
 * 翻转结束后按每帧 8 张分帧静默拆包还原裸 .ui-portrait-card DOM，释放全部 3D 合成层与背面节点，动画途中零输入锁死。
 */
export function runDeployCardsFlipEntrance(listEl, {
  stepMs = 15,
  durMs = 460,
  delayCapMs = 260,
  baseDelayMs = 0,
  viewportOnly = true,
  isSfxEnabled = null,
  prewrappedCount = 0,
  prewrappedMaxDelayMs = 0,
  prewrappedCols = 0,
  prewrappedVisRows = 0,
  prewrappedTotalCards = 0,
} = {}) {
  if (!listEl) return { animatedCount: 0, totalMs: 0, skipped: true };
  let st = DEPLOY_FLIP_STATE_MAP.get(listEl);
  if (!st) {
    st = { token: 0, timerId: 0, rafId: 0 };
    DEPLOY_FLIP_STATE_MAP.set(listEl, st);
  }
  st.token += 1;
  const myToken = st.token;
  if (st.timerId) {
    window.clearTimeout(st.timerId);
    st.timerId = 0;
  }
  if (st.rafId) {
    window.cancelAnimationFrame(st.rafId);
    st.rafId = 0;
  }

  const reduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    unwrapDeployFlipSlotsNow(listEl);
    return { animatedCount: 0, totalMs: 0, skipped: true };
  }

  const safeDur = Math.max(160, Number(durMs) || 460);

  // 快路径：已在 DocumentFragment 建树期一步完成首屏预包装，零二次 DOM 搬移与强制回流
  if (prewrappedCount > 0) {
    const totalMs = Math.round(Math.max(0, Number(prewrappedMaxDelayMs) || 0) + safeDur);
    playDeployFlipRippleSfx(prewrappedCount, isSfxEnabled);
    st.timerId = window.setTimeout(() => {
      if (st.token !== myToken) return;
      st.timerId = 0;
      scheduleChunkedUnwrap(listEl, st, myToken);
    }, totalMs + 90);
    return {
      animatedCount: prewrappedCount,
      totalCards: prewrappedTotalCards || prewrappedCount,
      cols: prewrappedCols,
      visRows: prewrappedVisRows,
      totalMs,
      skipped: false,
      singlePass: true,
    };
  }

  unwrapDeployFlipSlotsNow(listEl);
  const cards = [...listEl.querySelectorAll('.ui-portrait-card')];
  if (!cards.length) {
    return { animatedCount: 0, totalMs: 0, skipped: true };
  }

  const cs = getComputedStyle(listEl);
  const cols = Math.max(1, (cs.gridTemplateColumns || '').split(' ').filter(Boolean).length || 1);
  const firstRectH = cards[0].getBoundingClientRect().height;
  const cardH = firstRectH > 32 ? firstRectH : (parseFloat(cs.gridAutoRows) || 124);
  const gap = parseFloat(cs.rowGap || cs.gap) || 8;
  const visH = Math.max(listEl.clientHeight || 0, parseFloat(cs.height) || 0, cardH * 3);
  const visRows = Math.max(1, Math.ceil((visH + gap) / (cardH + gap)));
  const maxAnimated = viewportOnly ? Math.min(cards.length, cols * visRows) : cards.length;
  const safeStep = Math.max(4, Number(stepMs) || 15);
  const safeCap = Math.max(80, Number(delayCapMs) || 260);
  const safeBase = Math.max(0, Number(baseDelayMs) || 0);

  let maxDelay = 0;
  for (let i = 0; i < maxAnimated; i += 1) {
    const card = cards[i];
    if (!card || !card.parentNode) continue;
    const row = Math.floor(i / cols);
    const col = i % cols;
    const order = row * 1.15 + col * 0.78;
    const delayMs = safeBase + Math.min(safeCap, Math.round(order * safeStep));
    if (delayMs > maxDelay) maxDelay = delayMs;
    const parent = card.parentNode;
    const nextSib = card.nextSibling;
    const slot = wrapCardForDeployFlipEntrance(card, { delayMs, durMs: safeDur });
    parent.insertBefore(slot, nextSib);
  }

  const totalMs = Math.round(maxDelay + safeDur);
  playDeployFlipRippleSfx(maxAnimated, isSfxEnabled);

  st.timerId = window.setTimeout(() => {
    if (st.token !== myToken) return;
    st.timerId = 0;
    scheduleChunkedUnwrap(listEl, st, myToken);
  }, totalMs + 90);

  return {
    animatedCount: maxAnimated,
    totalCards: cards.length,
    cols,
    visRows,
    totalMs,
    skipped: false,
    singlePass: false,
  };
}

const DEPLOY_GRID_FLIP_STATE_MAP = new WeakMap();
const DEPLOY_INSPECT_MOTION_STATE_MAP = new WeakMap();

function playInspectPaneSfx(kind, isSfxEnabled) {
  try {
    const prefs = loadUiPrefs();
    const enabled = typeof isSfxEnabled === 'function' ? Boolean(isSfxEnabled()) : prefs.sfxEnabled;
    const vol = Number.isFinite(Number(prefs.volume)) ? Number(prefs.volume) : 0.35;
    if (!enabled || vol <= 0.001) return false;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return false;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    if (sharedAudioCtx.state !== 'running') return false;
    const t0 = sharedAudioCtx.currentTime;
    const gainScale = Math.max(0.006, 0.055 * vol);
    const osc = sharedAudioCtx.createOscillator();
    const g = sharedAudioCtx.createGain();
    if (kind === 'enter') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(320, t0);
      osc.frequency.exponentialRampToValueAtTime(620, t0 + 0.065);
      g.gain.setValueAtTime(gainScale, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.078);
      osc.connect(g).connect(sharedAudioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.082);
    } else if (kind === 'leave') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(480, t0);
      osc.frequency.exponentialRampToValueAtTime(210, t0 + 0.06);
      g.gain.setValueAtTime(gainScale * 0.85, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.072);
      osc.connect(g).connect(sharedAudioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.076);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(640, t0);
      osc.frequency.exponentialRampToValueAtTime(420, t0 + 0.028);
      g.gain.setValueAtTime(gainScale * 0.65, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.034);
      osc.connect(g).connect(sharedAudioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.038);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 方案 A 首屏可见卡单次 FLIP 顺滑让位引擎（零逐帧重排、仅 1 次 Layout + 纯 GPU translate3d，随时可打断零漂移）。
 */
export function animateDeployGridFlip(gridEl, mutateLayout, {
  durMs = 240,
  easing = 'cubic-bezier(0.22, 1, 0.36, 1)',
} = {}) {
  const runMutate = typeof mutateLayout === 'function' ? mutateLayout : () => {};
  const reduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!gridEl || !gridEl.isConnected || reduced) {
    runMutate();
    return { movedCount: 0, durMs: 0, skipped: true };
  }

  let st = DEPLOY_GRID_FLIP_STATE_MAP.get(gridEl);
  if (!st) {
    st = { token: 0, timerId: 0, activeEls: [] };
    DEPLOY_GRID_FLIP_STATE_MAP.set(gridEl, st);
  }
  st.token += 1;
  const myToken = st.token;
  if (st.timerId) {
    window.clearTimeout(st.timerId);
    st.timerId = 0;
  }
  // 打断上一次未完成的 FLIP，先清零残留 transform 再采样，确保快速连点绝不累积偏移
  if (st.activeEls.length) {
    for (const prev of st.activeEls) {
      if (!prev || !prev.isConnected) continue;
      prev.style.transition = '';
      prev.style.transform = '';
      prev.style.willChange = '';
    }
    st.activeEls = [];
  }

  const gridRect = gridEl.getBoundingClientRect();
  if (gridRect.width <= 0 || gridRect.height <= 0) {
    runMutate();
    return { movedCount: 0, durMs: 0, skipped: true };
  }

  // First：仅采集视口内及上下各 1 行缓冲卡片，屏外卡零计算
  const topBound = gridRect.top - 170;
  const bottomBound = gridRect.bottom + 200;
  const firstMap = new Map();
  const children = gridEl.children;
  for (let i = 0; i < children.length; i += 1) {
    const el = children[i];
    if (!(el instanceof HTMLElement)) continue;
    if (el.classList.contains('is-drag-source') || el.classList.contains('is-flip-entering')) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.bottom < topBound) continue;
    if (r.top > bottomBound) break;
    firstMap.set(el, { left: r.left, top: r.top });
  }

  // 一次性布局变更（全程唯一 1 次 Layout）
  runMutate();

  if (!firstMap.size) {
    return { movedCount: 0, durMs: 0, skipped: false };
  }

  // Last + Invert：先全批读取新坐标，再全批写入反向位移，零 Layout Thrashing
  const deltas = [];
  for (const [el, first] of firstMap.entries()) {
    if (!el.isConnected) continue;
    const last = el.getBoundingClientRect();
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    deltas.push([el, dx, dy]);
  }
  if (!deltas.length) {
    return { movedCount: 0, durMs: 0, skipped: false };
  }

  const safeDur = Math.max(120, Math.round(Number(durMs) || 240));
  for (let i = 0; i < deltas.length; i += 1) {
    const [el, dx, dy] = deltas[i];
    el.style.transition = 'none';
    el.style.willChange = 'transform';
    el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
  }

  // 提交起始帧并全批释放纯 GPU 平滑归位
  void gridEl.offsetHeight;
  const activeEls = [];
  for (let i = 0; i < deltas.length; i += 1) {
    const [el] = deltas[i];
    el.style.transition = `transform ${safeDur}ms ${easing}`;
    el.style.transform = 'translate3d(0, 0, 0)';
    activeEls.push(el);
  }
  st.activeEls = activeEls;

  st.timerId = window.setTimeout(() => {
    if (st.token !== myToken) return;
    st.timerId = 0;
    for (const el of st.activeEls) {
      if (!el || !el.isConnected) continue;
      el.style.transition = '';
      el.style.transform = '';
      el.style.willChange = '';
    }
    st.activeEls = [];
  }, safeDur + 45);

  return { movedCount: activeEls.length, durMs: safeDur, skipped: false };
}

/**
 * 方案 A 速览侧栏三态统一动效协调器（供 /play 与 /ui-spec 8.8 同源复用）：
 * - enter：右侧全幅滑轨进场 + 左侧首屏 FLIP 顺滑收拢让位
 * - switch：外框稳住 + 内部立绘/标题/参数双层微过渡
 * - leave：右侧脱离占位锚定右缘同步滑出 + 左侧首屏反向 FLIP 铺回全宽，动画结束后设 hidden=true（随时可打断）
 * - instant-close：整桌关闭或切选点模式时零延迟即刻清理
 */
export function runDeployInspectPaneMotion(paneEl, gridEl, {
  mode = 'enter',
  mutateLayout = null,
  enterDurMs = 240,
  leaveDurMs = 185,
  switchDurMs = 175,
  isSfxEnabled = null,
  onLeaveDone = null,
} = {}) {
  const runMutate = typeof mutateLayout === 'function' ? mutateLayout : () => {};
  if (!paneEl) {
    runMutate();
    return { mode, movedCount: 0, durMs: 0, skipped: true };
  }

  let st = DEPLOY_INSPECT_MOTION_STATE_MAP.get(paneEl);
  if (!st) {
    st = { token: 0, timerId: 0 };
    DEPLOY_INSPECT_MOTION_STATE_MAP.set(paneEl, st);
  }
  st.token += 1;
  const myToken = st.token;
  if (st.timerId) {
    window.clearTimeout(st.timerId);
    st.timerId = 0;
  }

  const reduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (mode === 'instant-close' || (mode === 'leave' && reduced)) {
    paneEl.classList.remove('is-entering', 'is-leaving', 'is-switching');
    paneEl.hidden = true;
    runMutate();
    if (typeof onLeaveDone === 'function') onLeaveDone();
    return { mode: 'instant-close', movedCount: 0, durMs: 0, skipped: true };
  }

  if (mode === 'enter') {
    const flip = animateDeployGridFlip(gridEl, () => {
      paneEl.classList.remove('is-leaving', 'is-switching', 'is-entering');
      paneEl.hidden = false;
      runMutate();
    }, { durMs: enterDurMs });

    if (!reduced) {
      void paneEl.offsetWidth;
      paneEl.classList.add('is-entering');
      st.timerId = window.setTimeout(() => {
        if (st.token !== myToken) return;
        st.timerId = 0;
        paneEl.classList.remove('is-entering');
      }, enterDurMs + 110);
    }
    playInspectPaneSfx('enter', isSfxEnabled);
    return { mode: 'enter', movedCount: flip.movedCount, durMs: reduced ? 0 : enterDurMs, skipped: reduced };
  }

  if (mode === 'switch') {
    paneEl.classList.remove('is-leaving', 'is-entering', 'is-switching');
    paneEl.hidden = false;
    runMutate();
    if (!reduced) {
      void paneEl.offsetWidth;
      paneEl.classList.add('is-switching');
      st.timerId = window.setTimeout(() => {
        if (st.token !== myToken) return;
        st.timerId = 0;
        paneEl.classList.remove('is-switching');
      }, switchDurMs + 40);
    }
    playInspectPaneSfx('switch', isSfxEnabled);
    return { mode: 'switch', movedCount: 0, durMs: reduced ? 0 : switchDurMs, skipped: reduced };
  }

  if (mode === 'leave') {
    if (paneEl.hidden) {
      paneEl.classList.remove('is-entering', 'is-leaving', 'is-switching');
      runMutate();
      if (typeof onLeaveDone === 'function') onLeaveDone();
      return { mode: 'leave', movedCount: 0, durMs: 0, skipped: true };
    }
    // 退场瞬间把 pane 切入 .is-leaving（绝对定位右缘、脱离 Flex 占位），左侧卡片立刻反向 FLIP 铺回全宽
    const flip = animateDeployGridFlip(gridEl, () => {
      paneEl.classList.remove('is-entering', 'is-switching');
      paneEl.classList.add('is-leaving');
      runMutate();
    }, { durMs: Math.max(200, leaveDurMs + 25) });

    playInspectPaneSfx('leave', isSfxEnabled);
    st.timerId = window.setTimeout(() => {
      if (st.token !== myToken) return;
      st.timerId = 0;
      paneEl.classList.remove('is-leaving');
      paneEl.hidden = true;
      if (typeof onLeaveDone === 'function') onLeaveDone();
    }, leaveDurMs + 20);
    return { mode: 'leave', movedCount: flip.movedCount, durMs: leaveDurMs, skipped: false };
  }

  runMutate();
  return { mode, movedCount: 0, durMs: 0, skipped: true };
}

/* ==========================================================================
   V2.3 物理弹力流体（M2 Kinetic Spring）全局动效控制器与共享交互原语
   ========================================================================== */

function isUiMotionReduced(el = null) {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return true;
  }
  const node = el?.closest?.('[data-ui-motion]') || document.documentElement;
  return node?.dataset?.uiMotion === 'reduced';
}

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

const PORTRAIT_ATLAS_MANIFEST_URL = '/portraits/atlas/portraits-atlas.json';
const POSTER_ATLAS_MANIFEST_URL = '/portraits/posters/posters-atlas.json';

function createAtlasRuntimeState(cols, rows, cellWidth, cellHeight) {
  return {
    promise: null,
    ready: false,
    loaded: false,
    failed: false,
    version: '',
    imageUrl: '',
    cols,
    rows,
    cellWidth,
    cellHeight,
    total: 0,
    slots: new Map(),
    waiters: new Set(),
    preloadedImg: null,
  };
}

const portraitAtlasState = createAtlasRuntimeState(12, 11, 168, 126);
const posterAtlasState = createAtlasRuntimeState(12, 11, 240, 360);

/** 同步读取当前兵牌双单图集加载状态与网格元信息。 */
export function getPortraitAtlasState() {
  return {
    ready: portraitAtlasState.ready,
    loaded: portraitAtlasState.loaded,
    failed: portraitAtlasState.failed,
    total: portraitAtlasState.total,
    version: portraitAtlasState.version,
    imageUrl: portraitAtlasState.imageUrl,
    cols: portraitAtlasState.cols,
    rows: portraitAtlasState.rows,
    cellWidth: portraitAtlasState.cellWidth,
    cellHeight: portraitAtlasState.cellHeight,
    posterReady: posterAtlasState.ready,
    posterTotal: posterAtlasState.total,
    posterVersion: posterAtlasState.version,
  };
}

/** 同步读取 2:3 流派 B 军事职能海报单图集加载状态与网格元信息。 */
export function getPosterAtlasState() {
  return {
    ready: posterAtlasState.ready,
    loaded: posterAtlasState.loaded,
    failed: posterAtlasState.failed,
    total: posterAtlasState.total,
    version: posterAtlasState.version,
    imageUrl: posterAtlasState.imageUrl,
    cols: posterAtlasState.cols,
    rows: posterAtlasState.rows,
    cellWidth: posterAtlasState.cellWidth,
    cellHeight: posterAtlasState.cellHeight,
  };
}

function resolveAtlasSlotCoord(atlasState, slug, mode) {
  if (!atlasState.ready) return null;
  const slot = atlasState.slots.get(String(slug || ''));
  if (!Array.isArray(slot) || slot.length < 2) return null;
  const col = Number(slot[0]) || 0;
  const row = Number(slot[1]) || 0;
  const cols = Math.max(2, atlasState.cols || 12);
  const rows = Math.max(2, atlasState.rows || 11);
  const xPct = (col / (cols - 1)) * 100;
  const yPct = (row / (rows - 1)) * 100;
  return {
    mode,
    col,
    row,
    xPct,
    yPct,
    xCss: `${xPct.toFixed(6)}%`,
    yCss: `${yPct.toFixed(6)}%`,
  };
}

/** 计算指定载具 slug 在单张图集中的精确百分比偏移（优先 2:3 流派 B 海报，未覆盖单位回退 4:3 银白微浮雕）。 */
export function resolveVehicleSpriteStyle(slug) {
  return (
    resolveAtlasSlotCoord(posterAtlasState, slug, 'poster')
    || resolveAtlasSlotCoord(portraitAtlasState, slug, 'clay')
  );
}

function syncSpriteElement(spriteEl, stageEl, slug) {
  if (!spriteEl) return false;
  const cleanSlug = String(slug || '').trim();
  spriteEl.dataset.slug = cleanSlug;
  const pos = resolveVehicleSpriteStyle(cleanSlug);
  if (pos) {
    const isPoster = pos.mode === 'poster';
    spriteEl.style.setProperty('--sp-x', pos.xCss);
    spriteEl.style.setProperty('--sp-y', pos.yCss);
    spriteEl.classList.add('is-ready');
    spriteEl.classList.toggle('is-poster', isPoster);
    stageEl?.classList.add('has-sprite');
    stageEl?.classList.toggle('is-poster', isPoster);
    if (stageEl) stageEl.dataset.portraitMode = pos.mode;
    portraitAtlasState.waiters.delete(spriteEl);
    if (isPoster) {
      posterAtlasState.waiters.delete(spriteEl);
    } else if (!posterAtlasState.ready && !posterAtlasState.failed && cleanSlug) {
      // 海报图集尚未就绪前先以银白白模占位，海报解锁后原地瞬时升级为 2:3 海报
      posterAtlasState.waiters.add(spriteEl);
    } else {
      posterAtlasState.waiters.delete(spriteEl);
    }
    return true;
  }
  spriteEl.classList.remove('is-ready', 'is-poster');
  stageEl?.classList.remove('has-sprite', 'is-poster');
  if (stageEl) delete stageEl.dataset.portraitMode;
  if (cleanSlug) {
    if (!posterAtlasState.ready && !posterAtlasState.failed) posterAtlasState.waiters.add(spriteEl);
    if (!portraitAtlasState.ready && !portraitAtlasState.failed) portraitAtlasState.waiters.add(spriteEl);
  }
  return false;
}

function flushAtlasWaiters(atlasState) {
  for (const spriteEl of Array.from(atlasState.waiters)) {
    const stageEl = spriteEl.closest?.('.ui-veh-sprite-stage') || spriteEl.parentElement || null;
    syncSpriteElement(spriteEl, stageEl, spriteEl.dataset.slug || '');
  }
  atlasState.waiters.clear();
}

function loadSingleAtlas(manifestUrl, atlasState, { fallbackImgUrl, defaultCols, defaultRows, defaultW, defaultH, cssUrlVar, cssColsVar, cssRowsVar, readyDatasetKey }) {
  if (atlasState.promise) return atlasState.promise;
  atlasState.promise = (async () => {
    try {
      const resp = await fetch(manifestUrl, { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const manifest = await resp.json();
      const imageUrl = String(manifest?.imageUrl || fallbackImgUrl);
      const cols = Math.max(2, Number(manifest?.cols) || defaultCols);
      const rows = Math.max(2, Number(manifest?.rows) || defaultRows);
      atlasState.version = String(manifest?.version || '');
      atlasState.imageUrl = imageUrl;
      atlasState.cols = cols;
      atlasState.rows = rows;
      atlasState.cellWidth = Number(manifest?.cellWidth) || defaultW;
      atlasState.cellHeight = Number(manifest?.cellHeight) || defaultH;
      atlasState.total = Number(manifest?.total) || Object.keys(manifest?.slots || {}).length;
      atlasState.slots = new Map(Object.entries(manifest?.slots || {}));

      await new Promise((resolve, reject) => {
        const probe = new Image();
        atlasState.preloadedImg = probe;
        probe.decoding = 'async';
        probe.onload = () => {
          if (typeof probe.decode === 'function') {
            probe.decode().then(resolve, resolve);
          } else {
            resolve();
          }
        };
        probe.onerror = () => reject(new Error(`单图集纹理加载失败: ${imageUrl}`));
        probe.src = imageUrl;
      });

      const safeCssUrl = imageUrl.replace(/["\\]/g, '\\$&');
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty(cssUrlVar, `url("${safeCssUrl}")`);
      rootStyle.setProperty(cssColsVar, String(cols));
      rootStyle.setProperty(cssRowsVar, String(rows));

      atlasState.ready = true;
      atlasState.loaded = true;
      atlasState.failed = false;
      document.documentElement.dataset[readyDatasetKey] = '1';
      flushAtlasWaiters(atlasState);
    } catch {
      atlasState.failed = true;
      atlasState.ready = false;
      atlasState.waiters.clear();
    }
    return atlasState;
  })();
  return atlasState.promise;
}

let dualAtlasPromise = null;

/** 单例并行拉取并预解码双兵牌单图集（4:3 银白微浮雕 + 2:3 流派 B 军事海报），完成后原地刷新全部槽位。 */
export function ensurePortraitAtlasLoaded() {
  if (dualAtlasPromise) return dualAtlasPromise;
  const clayP = loadSingleAtlas(PORTRAIT_ATLAS_MANIFEST_URL, portraitAtlasState, {
    fallbackImgUrl: '/portraits/atlas/portraits-atlas.webp',
    defaultCols: 12,
    defaultRows: 11,
    defaultW: 168,
    defaultH: 126,
    cssUrlVar: '--ui-portrait-atlas-url',
    cssColsVar: '--ui-atlas-cols',
    cssRowsVar: '--ui-atlas-rows',
    readyDatasetKey: 'portraitAtlasReady',
  });
  const posterP = loadSingleAtlas(POSTER_ATLAS_MANIFEST_URL, posterAtlasState, {
    fallbackImgUrl: '/portraits/posters/posters-atlas.webp',
    defaultCols: 12,
    defaultRows: 11,
    defaultW: 240,
    defaultH: 360,
    cssUrlVar: '--ui-poster-atlas-url',
    cssColsVar: '--ui-poster-cols',
    cssRowsVar: '--ui-poster-rows',
    readyDatasetKey: 'posterAtlasReady',
  });
  dualAtlasPromise = Promise.all([clayP, posterP]).then(() => getPortraitAtlasState());
  return dualAtlasPromise;
}

/** 原地切换已有 .ui-veh-sprite-stage / .ui-veh-sprite 的载具槽位，零 DOM 重建。 */
export function applyVehicleSpriteSlot(el, slug) {
  if (!el) return false;
  ensurePortraitAtlasLoaded();
  const stageEl = el.classList?.contains('ui-veh-sprite-stage') ? el : el.closest?.('.ui-veh-sprite-stage') || null;
  const spriteEl = el.classList?.contains('ui-veh-sprite') ? el : stageEl?.querySelector?.('.ui-veh-sprite') || null;
  if (!spriteEl) return false;
  return syncSpriteElement(spriteEl, stageEl, slug);
}

/**
 * 创建单图集载具兵牌舞台节点（.ui-veh-sprite-stage > .ui-veh-sprite + .ui-veh-sprite-fallback）。
 * 绝不发起散图 <img> HTTP 请求；图集预解码就绪后首帧瞬出，未就绪或缺失时自动回退至兵种单源剪影。
 */
export function createVehiclePortraitEl(slug, options = {}) {
  const {
    kind = 'ifv',
    stageClass = '',
    spriteClass = '',
    fallbackClass = '',
    iconSize = 20,
    alt = '',
    fallback = true,
  } = options || {};

  ensurePortraitAtlasLoaded();

  const stage = document.createElement('span');
  stage.className = ['ui-veh-sprite-stage', stageClass].filter(Boolean).join(' ');
  if (alt) {
    stage.setAttribute('role', 'img');
    stage.setAttribute('aria-label', alt);
  } else {
    stage.setAttribute('aria-hidden', 'true');
  }

  if (fallback) {
    const fbWrap = document.createElement('span');
    fbWrap.className = ['ui-veh-sprite-fallback', fallbackClass].filter(Boolean).join(' ');
    fbWrap.append(createSilhouetteSvg(kind, { size: iconSize }));
    stage.append(fbWrap);
  }

  const sprite = document.createElement('span');
  sprite.className = ['ui-veh-sprite', spriteClass].filter(Boolean).join(' ');
  syncSpriteElement(sprite, stage, slug);
  stage.append(sprite);

  return stage;
}

