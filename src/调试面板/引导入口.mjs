/**
 * Scavenger 多页响应式开发者测试面板 —— 零开销常驻引导入口。
 *
 * 铁律：
 * 1. 默认关闭态（未携带 ?dev=1 且未按唤醒键）严格零面板 DOM、零样式注入、零定时器、零 DrawCall、零外壳模块加载；
 * 2. 双键唤醒：`F8` 与 `Ctrl+\``（`Ctrl+Backquote`，避开 src/交互系统/入口接入.mjs 已占用的裸反引号兵牌坞热键）；
 * 3. 接入既有 `createEscStack()` LIFO 撤退栈，ESC 优先关闭面板而不误触发暂停菜单；
 * 4. 仅当 URL 携带 `?dev=1` 时自动展开并在顶栏挂载一枚极简 `DEV` 徽标入口；
 * 5. 暴露统一公开接口 `window.__SCV_DEV_PANEL__`（供新功能扩展注册与自动化验收使用）。
 */

const _pendingTabs = [];
let _mountedSingleton = null;

function isEditableElement(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.isContentEditable);
}

function isDevQueryEnabled() {
  if (typeof location === 'undefined') return false;
  try {
    const val = new URLSearchParams(location.search).get('dev');
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}

export function mountDevPanelEntry(options = {}) {
  if (_mountedSingleton) return _mountedSingleton;

  const getRoute = typeof options.getRoute === 'function'
    ? options.getRoute
    : () => String(options.route || 'play');
  const escStack = options.escStack || null;
  const routeKind = options.routeKind || 'play';
  const topbarHost = options.topbarHost || null;
  const autoOpenTabId = typeof options.autoOpenTabId === 'string' && options.autoOpenTabId.trim()
    ? options.autoOpenTabId.trim()
    : null;

  let shellPromise = null;
  let shellInstance = null;
  let registryMod = null;
  let topbarChipBtn = null;
  let disposed = false;

  async function ensureShellLoaded() {
    if (shellInstance) return shellInstance;
    if (!shellPromise) {
      shellPromise = Promise.all([
        import('./注册表与契约.mjs'),
        import('./面板外壳.mjs'),
      ]).then(([reg, shellMod]) => {
        registryMod = reg;
        shellInstance = shellMod.createDevPanelShell({
          getRoute,
          escStack,
          routeKind,
          onOpenStateChange: openFlag => {
            if (topbarChipBtn) {
              topbarChipBtn.setAttribute('aria-pressed', String(Boolean(openFlag)));
            }
          },
        });
        while (_pendingTabs.length > 0) {
          const item = _pendingTabs.shift();
          try {
            registryMod.registerDevTab(item);
          } catch (err) {
            console.warn('[DevPanel] 延迟注册分页失败:', err);
          }
        }
        return shellInstance;
      });
    }
    return shellPromise;
  }

  async function open(tabId = null) {
    if (disposed) return false;
    const shell = await ensureShellLoaded();
    return shell.open(tabId);
  }

  function close() {
    if (!shellInstance) return false;
    return shellInstance.close();
  }

  async function toggle() {
    if (shellInstance?.isOpen()) {
      return shellInstance.close();
    }
    return open();
  }

  function registerTab(tabDef) {
    if (registryMod) {
      return registryMod.registerDevTab(tabDef);
    }
    _pendingTabs.push(tabDef);
    return tabDef;
  }

  function unregisterTab(id) {
    if (registryMod) {
      return registryMod.unregisterDevTab(id);
    }
    const idx = _pendingTabs.findIndex(t => t?.id === id);
    if (idx >= 0) {
      _pendingTabs.splice(idx, 1);
      return true;
    }
    return false;
  }

  // 接入全局 LIFO ESC 撤退栈（必须在面板打开时优先接管 ESC）
  const unregEsc = escStack?.register
    ? escStack.register('dev-panel', () => Boolean(shellInstance?.isOpen()), () => { shellInstance?.close(); })
    : null;

  // 双键唤醒：F8 与 Ctrl+`（忽略输入框焦点，防与裸 Backquote 兵牌坞冲突）
  const onKeydown = e => {
    if (disposed || e.repeat) return;
    if (isEditableElement(e.target)) return;
    const isF8 = e.code === 'F8' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const isCtrlBackquote = e.code === 'Backquote' && e.ctrlKey && !e.altKey && !e.metaKey;
    if (!isF8 && !isCtrlBackquote) return;
    e.preventDefault();
    e.stopPropagation();
    toggle();
  };
  window.addEventListener('keydown', onKeydown, true);

  // 仅当 URL 含 ?dev=1 或专项实验室显式指定 autoOpenTabId 时挂载极简顶栏徽标并自动展开（常态顶栏零新增 DOM）
  const devParamOn = isDevQueryEnabled();
  const shouldAutoOpen = devParamOn || Boolean(autoOpenTabId);
  if (shouldAutoOpen) {
    if (topbarHost && topbarHost instanceof HTMLElement && !document.getElementById('scv-dev-top-chip')) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.id = 'scv-dev-top-chip';
      chip.className = 'ui-btn ui-btn--sm devp-top-chip';
      chip.textContent = autoOpenTabId ? 'LAB · F8' : 'DEV · F8';
      chip.title = '展开或收起开发者测试面板（F8 / Ctrl+`）';
      chip.setAttribute('aria-pressed', 'false');
      chip.addEventListener('click', () => { toggle(); });
      topbarHost.appendChild(chip);
      topbarChipBtn = chip;
    }
    // 下一宏任务自动展开，避免阻塞主场景冷启动首帧
    setTimeout(() => {
      if (!disposed) open(autoOpenTabId || null);
    }, 0);
  }

  const api = Object.freeze({
    open,
    close,
    toggle,
    selectTab: async tabId => {
      const shell = await ensureShellLoaded();
      if (!shell.isOpen()) shell.open(tabId);
      return shell.selectTab(tabId);
    },
    setCollapsed: flag => shellInstance?.setCollapsed?.(flag),
    setPosition: (x, y, opts) => shellInstance?.setPosition?.(x, y, opts) || null,
    resetPosition: () => shellInstance?.resetPosition?.() || false,
    getPosition: () => shellInstance?.getPosition?.() || null,
    registerTab,
    unregisterTab,
    getRegisteredTabs: () => (registryMod ? registryMod.listDevTabs(getRoute()) : [..._pendingTabs]),
    copyDiagnostics: async () => {
      const shell = await ensureShellLoaded();
      return shell.copyDiagnosticsSnapshot();
    },
    getDiagnosticsSnapshot: async () => {
      const shell = await ensureShellLoaded();
      return shell.buildDiagnosticSnapshot();
    },
    isShellLoaded: () => Boolean(shellInstance),
    isOpen: () => Boolean(shellInstance?.isOpen()),
    isCollapsed: () => Boolean(shellInstance?.isCollapsed()),
    getActiveTabId: () => shellInstance?.getActiveTabId?.() || null,
    getActiveTimerCount: () => shellInstance?.getActiveTimerCount?.() || 0,
    getLayoutMode: () => shellInstance?.getLayoutMode?.() || null,
    isDevQueryEnabled: () => devParamOn,
    dispose() {
      if (disposed) return;
      disposed = true;
      window.removeEventListener('keydown', onKeydown, true);
      unregEsc?.();
      shellInstance?.close?.();
      topbarChipBtn?.remove();
      topbarChipBtn = null;
      if (window.__SCV_DEV_PANEL__ === api) {
        delete window.__SCV_DEV_PANEL__;
      }
      _mountedSingleton = null;
    },
  });

  _mountedSingleton = api;
  if (typeof window !== 'undefined') {
    window.__SCV_DEV_PANEL__ = api;
  }
  return api;
}
