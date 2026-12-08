/**
 * Scavenger 多页响应式开发者测试面板 —— 声明式分页注册表与契约校验（Code SSOT）。
 *
 * 约束：
 * - 零 DOM / 零 Three.js / 零定时器依赖，可被 Node 纯规则测试与浏览器端共同导入；
 * - 强制区分 `persistent`（长期核心分页）与 `experimental`（临时实验项，必填 ownerTask 防膨胀）；
 * - 按路由（play / editor / air-lab / lobby / armory / settings / *）筛选并按 order 稳定排序。
 */

export const DEV_PANEL_CONTRACT_VERSION = 'dev-panel-v1';

export const DEV_TAB_LIFECYCLES = Object.freeze(['persistent', 'experimental']);

export const DEV_PANEL_ROUTES = Object.freeze([
  '*',
  'play',
  'editor',
  'air-lab',
  'airdrop-lab',
  'lobby',
  'armory',
  'settings',
]);

const _registry = new Map();
const _listeners = new Set();

function _notifyRegistryChange() {
  for (const fn of _listeners) {
    try {
      fn();
    } catch {
      // 注册监听者异常不得影响注册表本身
    }
  }
}

/**
 * 校验并标准化分页定义。
 */
export function validateDevTabDefinition(def) {
  if (!def || typeof def !== 'object') {
    throw new TypeError('registerDevTab 需要传入对象定义');
  }
  const id = String(def.id || '').trim();
  if (!id || !/^[a-z0-9][a-z0-9_-]{1,47}$/i.test(id)) {
    throw new TypeError(`无效的测试分页 id：${String(def.id)}（仅允许 2-48 位字母/数字/短横/下划线）`);
  }
  const title = String(def.title || '').trim();
  if (!title) {
    throw new TypeError(`测试分页 ${id} 缺少 title`);
  }
  const lifecycle = def.lifecycle === 'experimental' ? 'experimental' : 'persistent';
  if (def.lifecycle !== undefined && !DEV_TAB_LIFECYCLES.includes(def.lifecycle)) {
    throw new TypeError(`测试分页 ${id} 的 lifecycle 仅允许 persistent 或 experimental`);
  }
  const ownerTask = String(def.ownerTask || '').trim();
  if (lifecycle === 'experimental' && !ownerTask) {
    throw new TypeError(`临时实验分页 ${id}（experimental）必须声明 ownerTask（如 SCAV-40）以便结单清理`);
  }
  if (typeof def.render !== 'function') {
    throw new TypeError(`测试分页 ${id} 缺少 render(ctx) 函数`);
  }
  const rawRoutes = Array.isArray(def.routes) && def.routes.length > 0 ? def.routes : ['*'];
  const routes = Object.freeze(rawRoutes.map(r => String(r || '*').trim().toLowerCase() || '*'));
  const order = Number.isFinite(Number(def.order)) ? Number(def.order) : 100;

  return Object.freeze({
    id,
    title,
    shortTitle: String(def.shortTitle || title).trim(),
    description: String(def.description || '').trim(),
    order,
    routes,
    lifecycle,
    ownerTask,
    expiresNote: String(def.expiresNote || '').trim(),
    render: def.render,
    refresh: typeof def.refresh === 'function' ? def.refresh : null,
    getDiagnostics: typeof def.getDiagnostics === 'function' ? def.getDiagnostics : null,
  });
}

/**
 * 注册或更新一个开发者测试分页。
 */
export function registerDevTab(tabDef) {
  const normalized = validateDevTabDefinition(tabDef);
  _registry.set(normalized.id, normalized);
  _notifyRegistryChange();
  return normalized;
}

/**
 * 卸载指定 id 的测试分页。
 */
export function unregisterDevTab(id) {
  const removed = _registry.delete(String(id || '').trim());
  if (removed) _notifyRegistryChange();
  return removed;
}

/**
 * 读取指定路由下可见的已排序测试分页列表。
 */
export function listDevTabs(route = '*') {
  const target = String(route || '*').trim().toLowerCase() || '*';
  const items = [];
  for (const tab of _registry.values()) {
    if (target === '*' || tab.routes.includes('*') || tab.routes.includes(target)) {
      items.push(tab);
    }
  }
  items.sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));
  return items;
}

/**
 * 按 id 获取单个分页定义。
 */
export function getDevTab(id) {
  return _registry.get(String(id || '').trim()) || null;
}

/**
 * 订阅注册表变更（用于运行态动态注册新分页即时刷新页签栏）。
 */
export function subscribeDevRegistry(listener) {
  if (typeof listener !== 'function') return () => {};
  _listeners.add(listener);
  return () => { _listeners.delete(listener); };
}

/**
 * 响应视口尺寸解析三档响应式布局模式：
 * - wide:    width >= 1280 且 height >= 620 -> 左侧悬浮抽屉
 * - medium:  900 <= width < 1280 且 height >= 620 -> 顶部横向页签抽屉
 * - compact: width < 900 或 height < 620 -> 底部可收起抽屉
 */
export function resolveDevPanelLayout(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w < 900 || h < 620) return 'compact';
  if (w < 1280) return 'medium';
  return 'wide';
}
