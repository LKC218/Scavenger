/**
 * Scavenger 多页响应式开发者测试面板 —— 懒加载外壳（仅首次唤醒时加载）。
 *
 * 特性：
 * - 按需加载样式表 `/src/调试面板/面板样式.css`（不污染关闭态页面）；
 * - 关闭时彻底销毁面板根 DOM 与 4Hz 遥测定时器，回归零 DOM / 零定时器开销；
 * - 单分页 render / refresh / getDiagnostics 全程独立 try/catch 故障隔离；
 * - 响应窗口尺寸在 wide / medium / compact 三档间自动切换并阻断滚轮与点击穿透至 3D 场景。
 */

import {
  DEV_PANEL_CONTRACT_VERSION,
  listDevTabs,
  subscribeDevRegistry,
  resolveDevPanelLayout,
} from './注册表与契约.mjs';
import { ensureDefaultDevTabsRegistered } from './默认分页装配.mjs';
import { enhanceSegmentedFlip, toggleOverlayMotion } from '/ui/交互控件.mjs';

const STYLE_LINK_ID = 'scv-dev-panel-stylesheet';
const STYLE_HREF = '/src/调试面板/面板样式.css?v=v2-layout';
const REFRESH_INTERVAL_MS = 250; // 4Hz 节流只读遥测
const POS_STORAGE_PREFIX = 'scavenger.devPanel.pos.v1.';
const VIEWPORT_MARGIN_PX = 8;

function loadStoredPos(routeKind) {
  try {
    const raw = localStorage.getItem(`${POS_STORAGE_PREFIX}${routeKind}`);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (Number.isFinite(obj?.x) && Number.isFinite(obj?.y)) {
      return { x: Math.round(obj.x), y: Math.round(obj.y) };
    }
  } catch {
    // 忽略隐私模式存储限制
  }
  return null;
}

function saveStoredPos(routeKind, pos) {
  try {
    const key = `${POS_STORAGE_PREFIX}${routeKind}`;
    if (!pos) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }));
  } catch {
    // 忽略存储限制
  }
}

function ensureStylesheetLoaded() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_LINK_ID)) return;
  const link = document.createElement('link');
  link.id = STYLE_LINK_ID;
  link.rel = 'stylesheet';
  link.href = STYLE_HREF;
  document.head.appendChild(link);
}

export function createDevPanelShell(options = {}) {
  ensureDefaultDevTabsRegistered();

  const getRoute = typeof options.getRoute === 'function'
    ? options.getRoute
    : () => String(options.route || 'play');
  const escStack = options.escStack || null;
  const routeKind = options.routeKind || 'play'; // 'play' | 'shell'
  const onOpenStateChange = typeof options.onOpenStateChange === 'function'
    ? options.onOpenStateChange
    : null;

  let rootEl = null;
  let tabsEl = null;
  let bodyEl = null;
  let statusEl = null;
  let collapseBtn = null;
  let resetPosBtn = null;
  let diagPreviewEl = null;

  let isOpenFlag = false;
  let isCollapsed = false;
  let customPos = loadStoredPos(routeKind);
  let activeTabId = null;
  let activeRefreshFn = null;
  let activeCleanupFns = [];
  let refreshTimer = null;
  let unsubRegistry = null;
  let resizeHandler = null;
  let tabsFlipCtrl = null;
  let bodyAnimTimer = 0;
  let lastErrorByTab = new Map();

  function clampPosToViewport(x, y, el = rootEl) {
    const rect = el ? el.getBoundingClientRect() : { width: 384, height: 320 };
    const w = Math.max(120, Math.round(rect.width || 384));
    const h = Math.max(40, Math.round(rect.height || 44));
    const maxX = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - w - VIEWPORT_MARGIN_PX);
    const maxY = Math.max(VIEWPORT_MARGIN_PX, window.innerHeight - h - VIEWPORT_MARGIN_PX);
    return {
      x: Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(maxX, x))),
      y: Math.round(Math.max(VIEWPORT_MARGIN_PX, Math.min(maxY, y))),
    };
  }

  function applyCustomPos({ clamp = true } = {}) {
    if (!rootEl) return;
    if (!customPos) {
      rootEl.classList.remove('is-custom-pos');
      rootEl.style.left = '';
      rootEl.style.top = '';
      if (resetPosBtn) resetPosBtn.hidden = true;
      return;
    }
    rootEl.classList.add('is-custom-pos');
    const next = clamp ? clampPosToViewport(customPos.x, customPos.y, rootEl) : customPos;
    customPos = next;
    rootEl.style.left = `${next.x}px`;
    rootEl.style.top = `${next.y}px`;
    if (resetPosBtn) resetPosBtn.hidden = false;
  }

  function setPosition(x, y, { persist = true } = {}) {
    if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return null;
    customPos = clampPosToViewport(Number(x), Number(y));
    applyCustomPos({ clamp: true });
    if (persist) saveStoredPos(routeKind, customPos);
    return { ...customPos };
  }

  function resetPosition() {
    customPos = null;
    saveStoredPos(routeKind, null);
    applyCustomPos({ clamp: false });
    setStatus('面板位置已复位至默认停靠位', 'select');
    return true;
  }

  function setStatus(text, tone = '') {
    if (!statusEl) return;
    statusEl.textContent = String(text || '');
    if (tone) statusEl.dataset.tone = tone;
    else delete statusEl.dataset.tone;
  }

  function clearActiveTabCleanup() {
    for (const fn of activeCleanupFns) {
      try { fn(); } catch { /* 清理异常隔离 */ }
    }
    activeCleanupFns = [];
    activeRefreshFn = null;
  }

  function stopRefreshTimer() {
    if (refreshTimer !== null) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
  }

  function startRefreshTimer() {
    stopRefreshTimer();
    refreshTimer = setInterval(() => {
      if (!isOpenFlag || isCollapsed) return;
      runActiveRefresh();
    }, REFRESH_INTERVAL_MS);
  }

  function syncLayoutMode() {
    if (!rootEl) return 'wide';
    const mode = resolveDevPanelLayout(window.innerWidth, window.innerHeight);
    rootEl.dataset.layout = mode;
    rootEl.dataset.routeKind = routeKind;
    if (customPos) {
      applyCustomPos({ clamp: true });
    }
    return mode;
  }

  function getVisibleTabs() {
    return listDevTabs(getRoute());
  }

  function renderErrorCard(tab, err) {
    if (!bodyEl) return;
    bodyEl.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'devp-error-box';
    const title = document.createElement('strong');
    title.textContent = `分页「${tab?.title || tab?.id || '未知'}」发生运行异常（已故障隔离）`;
    const pre = document.createElement('pre');
    pre.className = 'devp-error-pre';
    pre.textContent = err?.stack || err?.message || String(err);
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'ui-btn ui-btn--sm';
    retryBtn.textContent = '重试渲染该分页';
    retryBtn.addEventListener('click', () => renderActiveTab());
    box.append(title, pre, retryBtn);
    bodyEl.appendChild(box);
  }

  function runActiveRefresh() {
    if (!activeRefreshFn || !isOpenFlag) return;
    const tabs = getVisibleTabs();
    const tab = tabs.find(t => t.id === activeTabId);
    try {
      activeRefreshFn();
    } catch (err) {
      lastErrorByTab.set(activeTabId, String(err?.message || err));
      setStatus(`遥测刷新异常（${tab?.title || activeTabId}）：${err?.message || err}`, 'danger');
    }
  }

  function buildTabContext(tab) {
    return {
      route: getRoute(),
      escStack,
      setStatus,
      requestRefresh: () => runActiveRefresh(),
      onCleanup: fn => {
        if (typeof fn === 'function') activeCleanupFns.push(fn);
      },
      tab,
    };
  }

  function renderTabsBar(tabs) {
    if (!tabsEl) return;
    tabsEl.querySelectorAll('.devp-tab').forEach(node => node.remove());
    for (const tab of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'devp-tab';
      btn.setAttribute('role', 'tab');
      btn.dataset.tabId = tab.id;
      const isCur = tab.id === activeTabId;
      btn.classList.toggle('is-active', isCur);
      btn.setAttribute('aria-selected', String(isCur));
      btn.appendChild(document.createTextNode(tab.shortTitle || tab.title));
      if (tab.lifecycle === 'experimental') {
        const exp = document.createElement('span');
        exp.className = 'devp-tab-exp';
        exp.textContent = tab.ownerTask || 'EXP';
        exp.title = `临时实验分页（所属单据：${tab.ownerTask || '未标注'}）`;
        btn.appendChild(exp);
      }
      btn.addEventListener('click', () => selectTab(tab.id));
      tabsEl.appendChild(btn);
    }
    if (!tabsFlipCtrl) {
      tabsFlipCtrl = enhanceSegmentedFlip(tabsEl, {
        itemSelector: '.devp-tab',
        activeSelector: '.is-active',
      });
    }
    tabsFlipCtrl?.update();
    requestAnimationFrame(() => tabsFlipCtrl?.update());
  }

  function renderActiveTab() {
    if (!isOpenFlag || !bodyEl) return;
    clearActiveTabCleanup();
    diagPreviewEl = null;

    const tabs = getVisibleTabs();
    if (!tabs.length) {
      renderTabsBar([]);
      bodyEl.innerHTML = '<div class="devp-note">当前路由暂无已注册测试分页。</div>';
      return;
    }
    if (!activeTabId || !tabs.some(t => t.id === activeTabId)) {
      activeTabId = tabs[0].id;
    }
    renderTabsBar(tabs);

    const tab = tabs.find(t => t.id === activeTabId) || tabs[0];
    bodyEl.innerHTML = '';
    const ctx = buildTabContext(tab);
    try {
      const result = tab.render(ctx);
      if (result instanceof HTMLElement || result instanceof DocumentFragment) {
        bodyEl.appendChild(result);
      } else if (result && typeof result === 'object') {
        if (result.el instanceof HTMLElement || result.el instanceof DocumentFragment) {
          bodyEl.appendChild(result.el);
        }
        if (typeof result.refresh === 'function') {
          activeRefreshFn = () => result.refresh(ctx);
        }
        if (typeof result.cleanup === 'function') {
          activeCleanupFns.push(result.cleanup);
        }
      }
      if (!activeRefreshFn && typeof tab.refresh === 'function') {
        activeRefreshFn = () => tab.refresh(ctx);
      }
      lastErrorByTab.delete(tab.id);
      runActiveRefresh();
      setStatus(`分页：${tab.title}（${tab.lifecycle}）`);
    } catch (err) {
      lastErrorByTab.set(tab.id, String(err?.message || err));
      renderErrorCard(tab, err);
      setStatus(`分页异常已隔离：${tab.title}`, 'danger');
    }
  }

  function selectTab(tabId) {
    const tabs = getVisibleTabs();
    if (!tabs.some(t => t.id === tabId)) return false;
    const changed = activeTabId !== tabId;
    activeTabId = tabId;
    if (isOpenFlag) {
      renderActiveTab();
      if (changed && bodyEl) {
        if (bodyAnimTimer) {
          window.clearTimeout(bodyAnimTimer);
          bodyAnimTimer = 0;
        }
        bodyEl.classList.remove('is-tab-entering');
        void bodyEl.offsetWidth;
        bodyEl.classList.add('is-tab-entering');
        bodyAnimTimer = window.setTimeout(() => {
          bodyAnimTimer = 0;
          bodyEl?.classList.remove('is-tab-entering');
        }, 240);
      }
    }
    return true;
  }

  function buildDiagnosticSnapshot() {
    const tabs = getVisibleTabs();
    const perTab = {};
    for (const tab of tabs) {
      if (typeof tab.getDiagnostics !== 'function') continue;
      try {
        perTab[tab.id] = tab.getDiagnostics({ route: getRoute() });
      } catch (err) {
        perTab[tab.id] = { error: String(err?.message || err) };
      }
    }
    return {
      contractVersion: DEV_PANEL_CONTRACT_VERSION,
      capturedAt: new Date().toISOString(),
      url: typeof location !== 'undefined' ? location.href : '',
      route: getRoute(),
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        dpr: Number((window.devicePixelRatio || 1).toFixed(2)),
        layoutMode: resolveDevPanelLayout(window.innerWidth, window.innerHeight),
      },
      activeTabId,
      registeredTabs: tabs.map(t => ({
        id: t.id,
        title: t.title,
        lifecycle: t.lifecycle,
        ownerTask: t.ownerTask || null,
      })),
      tabErrors: Object.fromEntries(lastErrorByTab.entries()),
      diagnostics: perTab,
    };
  }

  async function copyDiagnosticsSnapshot() {
    const snapshot = buildDiagnosticSnapshot();
    const jsonText = JSON.stringify(snapshot, null, 2);
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(jsonText);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (copied) {
      setStatus(`已复制诊断快照 JSON（${jsonText.length} 字符）`, 'safe');
    } else {
      setStatus('剪贴板不可用，已在下方展开快照文本', 'warn');
    }

    if (bodyEl) {
      if (!diagPreviewEl || !diagPreviewEl.isConnected) {
        diagPreviewEl = document.createElement('pre');
        diagPreviewEl.className = 'devp-diag-preview';
        bodyEl.appendChild(diagPreviewEl);
      }
      diagPreviewEl.textContent = jsonText;
    }
    return snapshot;
  }

  function setCollapsed(flag) {
    isCollapsed = Boolean(flag);
    if (rootEl) rootEl.classList.toggle('is-collapsed', isCollapsed);
    if (collapseBtn) collapseBtn.textContent = isCollapsed ? '展开' : '折叠';
    if (customPos) applyCustomPos({ clamp: true });
    if (isOpenFlag && !isCollapsed) {
      runActiveRefresh();
    }
  }

  function open(tabId = null) {
    ensureStylesheetLoaded();
    if (tabId) activeTabId = tabId;
    if (rootEl && rootEl.isConnected) {
      const wasClosedOrLeaving = !isOpenFlag || rootEl.classList.contains('is-leaving');
      isOpenFlag = true;
      toggleOverlayMotion(null, rootEl, true);
      setCollapsed(false);
      if (wasClosedOrLeaving) {
        syncLayoutMode();
        if (!resizeHandler) {
          resizeHandler = () => syncLayoutMode();
          window.addEventListener('resize', resizeHandler);
        }
        if (!unsubRegistry) {
          unsubRegistry = subscribeDevRegistry(() => {
            if (isOpenFlag) renderActiveTab();
          });
        }
        renderActiveTab();
        if (customPos) applyCustomPos({ clamp: true });
        startRefreshTimer();
        onOpenStateChange?.(true);
      } else if (tabId) {
        renderActiveTab();
      }
      tabsFlipCtrl?.update();
      return true;
    }

    isOpenFlag = true;
    isCollapsed = false;

    const root = document.createElement('aside');
    root.id = 'scv-dev-panel';
    root.className = 'devp-root';
    root.setAttribute('aria-label', '开发者测试面板');
    root.setAttribute('data-dev-panel-version', DEV_PANEL_CONTRACT_VERSION);

    // 阻断面板内部鼠标与滚轮事件穿透到 3D 战场镜头/选区
    for (const evName of ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu', 'wheel']) {
      root.addEventListener(evName, e => { e.stopPropagation(); });
    }

    const head = document.createElement('div');
    head.className = 'devp-head';
    head.title = '按住标题栏拖拽移动位置 · 双击复位默认停靠';
    const headLeft = document.createElement('div');
    headLeft.className = 'devp-head-left';
    const grip = document.createElement('span');
    grip.className = 'devp-drag-grip';
    grip.setAttribute('aria-hidden', 'true');
    const devBadge = document.createElement('span');
    devBadge.className = 'ui-badge';
    devBadge.dataset.tone = 'select';
    devBadge.textContent = 'DEV';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'devp-head-title';
    titleSpan.textContent = '开发者测试面板';
    const keyBadge = document.createElement('span');
    keyBadge.className = 'ui-badge devp-key-badge';
    keyBadge.textContent = 'F8 / Ctrl+`';
    headLeft.append(grip, devBadge, titleSpan, keyBadge);

    const headActions = document.createElement('div');
    headActions.className = 'devp-head-actions';
    resetPosBtn = document.createElement('button');
    resetPosBtn.type = 'button';
    resetPosBtn.className = 'ui-btn ui-btn--sm devp-head-btn';
    resetPosBtn.id = 'devp-btn-reset-pos';
    resetPosBtn.textContent = '复位';
    resetPosBtn.title = '复位面板至默认响应式停靠位';
    resetPosBtn.hidden = !customPos;
    resetPosBtn.addEventListener('click', () => resetPosition());

    collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'ui-btn ui-btn--sm devp-head-btn';
    collapseBtn.id = 'devp-btn-collapse';
    collapseBtn.textContent = '折叠';
    collapseBtn.addEventListener('click', () => setCollapsed(!isCollapsed));

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ui-btn ui-btn--sm devp-head-btn';
    closeBtn.id = 'devp-btn-close';
    closeBtn.textContent = '关闭';
    closeBtn.addEventListener('click', () => close());

    headActions.append(resetPosBtn, collapseBtn, closeBtn);
    head.append(headLeft, headActions);

    // 标题栏指针拖拽（含视口防越界夹紧与双击复位，零 window 常驻泄漏）
    let dragState = null;
    head.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      if (e.target && e.target.closest?.('.devp-head-actions')) return;
      const rect = root.getBoundingClientRect();
      dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originLeft: rect.left,
        originTop: rect.top,
        moved: false,
      };
      try { head.setPointerCapture(e.pointerId); } catch { /* 合成事件降级 */ }
      root.classList.add('is-dragging');
      e.preventDefault();
    });
    head.addEventListener('pointermove', e => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) < 3) return;
      dragState.moved = true;
      customPos = clampPosToViewport(dragState.originLeft + dx, dragState.originTop + dy, root);
      applyCustomPos({ clamp: false });
    });
    const finishDrag = e => {
      if (!dragState || (e.pointerId !== undefined && e.pointerId !== dragState.pointerId)) return;
      const wasMoved = dragState.moved;
      const pid = dragState.pointerId;
      dragState = null;
      root.classList.remove('is-dragging');
      try { if (head.hasPointerCapture?.(pid)) head.releasePointerCapture(pid); } catch { /* ignore */ }
      if (wasMoved && customPos) {
        saveStoredPos(routeKind, customPos);
        setStatus(`已停靠至 (${customPos.x}, ${customPos.y}) · 双击标题栏复位`, 'select');
      }
    };
    head.addEventListener('pointerup', finishDrag);
    head.addEventListener('pointercancel', finishDrag);
    head.addEventListener('dblclick', e => {
      if (e.target && e.target.closest?.('.devp-head-actions')) return;
      resetPosition();
    });

    tabsEl = document.createElement('nav');
    tabsEl.className = 'devp-tabs';
    tabsEl.setAttribute('role', 'tablist');

    bodyEl = document.createElement('div');
    bodyEl.className = 'devp-body';

    const foot = document.createElement('div');
    foot.className = 'devp-foot';
    statusEl = document.createElement('span');
    statusEl.className = 'devp-status';
    statusEl.textContent = '就绪';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'ui-btn ui-btn--sm devp-head-btn';
    copyBtn.id = 'devp-btn-copy-diag';
    copyBtn.textContent = '复制诊断 JSON';
    copyBtn.addEventListener('click', () => { copyDiagnosticsSnapshot(); });
    foot.append(statusEl, copyBtn);

    root.append(head, tabsEl, bodyEl, foot);
    document.body.appendChild(root);
    rootEl = root;

    syncLayoutMode();
    resizeHandler = () => syncLayoutMode();
    window.addEventListener('resize', resizeHandler);
    unsubRegistry = subscribeDevRegistry(() => {
      if (isOpenFlag) renderActiveTab();
    });

    renderActiveTab();
    if (customPos) applyCustomPos({ clamp: true });
    startRefreshTimer();
    onOpenStateChange?.(true);
    return true;
  }

  function destroyPanelDom(targetEl) {
    if (!targetEl) return;
    if (rootEl === targetEl) {
      tabsFlipCtrl?.destroy?.();
      tabsFlipCtrl = null;
      targetEl.remove();
      rootEl = null;
      tabsEl = null;
      bodyEl = null;
      statusEl = null;
      collapseBtn = null;
      resetPosBtn = null;
      diagPreviewEl = null;
    } else if (targetEl.isConnected) {
      targetEl.remove();
    }
  }

  function close({ immediate = false } = {}) {
    if (!isOpenFlag && !rootEl) return false;
    isOpenFlag = false;
    stopRefreshTimer();
    if (bodyAnimTimer) {
      window.clearTimeout(bodyAnimTimer);
      bodyAnimTimer = 0;
    }
    clearActiveTabCleanup();
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      resizeHandler = null;
    }
    if (unsubRegistry) {
      unsubRegistry();
      unsubRegistry = null;
    }
    const leavingEl = rootEl;
    if (leavingEl) {
      toggleOverlayMotion(null, leavingEl, false, {
        immediate,
        onClosed: () => {
          if (!isOpenFlag) destroyPanelDom(leavingEl);
        },
      });
    }
    onOpenStateChange?.(false);
    return true;
  }

  return Object.freeze({
    open,
    close,
    toggle: () => (isOpenFlag ? close() : open()),
    selectTab,
    setCollapsed,
    setPosition,
    resetPosition,
    getPosition: () => (customPos ? { ...customPos } : null),
    copyDiagnosticsSnapshot,
    buildDiagnosticSnapshot,
    isOpen: () => isOpenFlag,
    isCollapsed: () => isCollapsed,
    getActiveTabId: () => activeTabId,
    getActiveTimerCount: () => (refreshTimer !== null ? 1 : 0),
    getLayoutMode: () => resolveDevPanelLayout(window.innerWidth, window.innerHeight),
  });
}
