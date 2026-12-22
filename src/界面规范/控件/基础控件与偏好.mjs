/**
 * 共享基础交互控件：LIFO ESC 栈、战术下拉框、物理尺码、持久化偏好、Toast 与 Web Audio 提示音。
 */

import {
  UI_SIZE_LABELS,
  VALID_GLASS_MODES,
  VALID_SIZES,
  VALID_MOTION_LEVELS,
  VALID_ASPECT_MODES,
  VALID_DOF_MODES,
  VALID_MINIMAP_THEME_MODES,
  VALID_INPUT_PROMPT_MODES,
  isUiMotionReduced,
  getSharedUiAudioCtx,
} from './常量与基础工具.mjs';
import { enhanceSegmentedFlip } from './弹力流体动效原语.mjs';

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
    if (menu.hasAttribute('popover')) {
      const opt = opts[focusIdx];
      opt.id = menu.id + '-' + focusIdx;
      trig.setAttribute('aria-activedescendant', opt.id);
      opt.scrollIntoView({block:'nearest'});
    }
  };

  const close = () => {
    rootEl.classList.remove('is-open');
    if (menu.hidePopover && menu.matches(':popover-open')) menu.hidePopover();
    options.onClose?.();
    menu.hidden = true;
    trig.removeAttribute('aria-activedescendant');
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
    if (menu.hasAttribute('popover')) menu.showPopover?.();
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
    if (e.key === 'Tab') close();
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
    if (box.classList.contains('ui-sheet-filter')) return;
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
 * 在自适应比例下默认标准 `lg`；切入 16:9 / 21:9 540p 框时自动切换 `compact` 防止挤压。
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
export const DEFAULT_UI_PREFS = Object.freeze({
  dialDay: false,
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

export function normalizeUiPrefs(raw = {}) {
  const clampUnit = (v, fb) => (Number.isFinite(Number(v)) ? Math.min(1, Math.max(0, Number(v))) : fb);
  return {
    dialDay: typeof raw.dialDay === 'boolean' ? raw.dialDay : DEFAULT_UI_PREFS.dialDay,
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

// 存储受限时保留本页已生效的修改，下次写入时合并重试。
let unsavedPrefs = null;

export function loadUiPrefs() {
  if (unsavedPrefs) return { ...unsavedPrefs };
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

export function saveUiPrefs(patch = {}, { onPersist } = {}) {
  const next = normalizeUiPrefs({ ...loadUiPrefs(), ...patch });
  try {
    localStorage.setItem(UI_PREF_STORAGE_KEY, JSON.stringify({ ...next, prefSchemaVersion: UI_PREF_SCHEMA_VERSION }));
    unsavedPrefs = null;
  } catch {
    unsavedPrefs = { ...next };
  }
  onPersist?.(!unsavedPrefs);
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

// UI 点击与提示音效已按当前阶段统一退役静音，保留无副作用导出签名供后续音频专项接入。
export function playUiSfx() {
  return false;
}

// 资料页在滚动容器中重建筛选项。外层节点保持稳定，选项和事件随内部控件一起释放。
let openFilter;
export function setSheetFilter(host, rows) {
  if (!rows.length) rows = [['', '暂无选项']];
  const label = host.getAttribute('aria-label');
  const box = document.createElement('span');
  box.className = 'ui-select ui-sheet-filter';
  box.innerHTML = '<button type="button" class="ui-select-trigger" aria-haspopup="listbox" aria-expanded="false"><span class="ui-select-txt"></span><span aria-hidden="true">▾</span></button><span class="ui-select-menu" popover="manual" role="listbox" hidden></span>';
  const trigger = box.firstElementChild;
  const menu = box.lastElementChild;
  menu.id = host.id + '-list';
  menu.setAttribute('aria-label', label);
  trigger.setAttribute('aria-controls', menu.id);
  trigger.setAttribute('aria-label', label);
  trigger.setAttribute('aria-labelledby', host.id + '-label ' + host.id + '-text');
  const name = document.createElement('span');
  name.hidden = true;
  name.id = host.id + '-label';
  name.textContent = label;
  trigger.querySelector('.ui-select-txt').id = host.id + '-text';
  for (const [value, title] of rows) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'ui-select-option';
    option.setAttribute('role', 'option');
    option.tabIndex = -1;
    option.dataset.val = String(value);
    option.textContent = title;
    menu.append(option);
  }
  if (openFilter && host.contains(openFilter.el)) openFilter.close();
  const restore = host.contains(document.activeElement);
  host.replaceChildren(name, box);
  let listeners;
  const api = bindUiSelect(box, {
    onClose: () => {
      listeners?.abort();
      if (openFilter === api) openFilter = null;
    },
    onChange: () => host.dispatchEvent(new Event('change', { bubbles: true })),
    onOpen: () => {
      openFilter?.close();
      openFilter = api;
      listeners = new AbortController();
      const opts = {capture:true, signal:listeners.signal};
      document.addEventListener('pointerdown', e => { if (!box.contains(e.target)) api.close(); }, opts);
      document.addEventListener('scroll', e => { if (!menu.contains(e.target)) api.close(); }, opts);
      window.addEventListener('resize', api.close, opts);
      const rect = trigger.getBoundingClientRect();
      const below = innerHeight - rect.bottom;
      const up = below < 190 && rect.top > below;
      Object.assign(menu.style, {
        top: up ? 'auto' : rect.bottom + 4 + 'px',
        bottom: up ? innerHeight - rect.top + 4 + 'px' : 'auto',
        minWidth: rect.width + 'px',
        left: Math.max(4, Math.min(rect.left, innerWidth - Math.max(296,rect.width) - 4)) + 'px',
        maxHeight: Math.max(40, Math.min(260, (up ? rect.top : below) - 10)) + 'px',
      });
    },
  });
  api.setValue(rows[0][0]);
  Object.defineProperty(host, 'value', {configurable:true, get:api.getValue, set:v=>api.setValue(v)});
  if (restore) trigger.focus({preventScroll:true});
  return api;
}
