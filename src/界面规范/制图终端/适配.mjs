import { loadUiPrefs, saveUiPrefs, playUiSfx } from '../交互控件.mjs';

export const routes = ['/armory','/play','/editor','/codex','/settings','/'];
export const $ = (selector, root = document.getElementById('terminal')) =>
  selector === '#terminal' ? root : root.querySelector(selector);
export const $$ = (selector, root = $('#terminal')) => [...root.querySelectorAll(selector)];
export const popup = () => $('#terminal')?.open ? $('#terminal') : null;
export const cycle = (value, count) => (value % count + count) % count;
export const number = value => String(value).padStart(2, '0');
// 地形为制图装饰，定位到第三站机场，不冒充真实地图状态。
export const here = () => 2;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
let systemReduced = reduce.matches;
export const p = {
  dialDay: loadUiPrefs().dialDay,
  get reduce() {
    return systemReduced || ['esports', 'reduced'].includes(document.documentElement.dataset.uiMotion);
  },
};
export const syncSettings = () => saveUiPrefs({ dialDay: p.dialDay });
// 系统与站内偏好共用一处监听。按实际减动状态通知，短时转场结束时退订。
const listeners = new Set();
let reduced = p.reduce;
function syncMotion() {
  if (reduced === p.reduce) return;
  reduced = p.reduce;
  for (const notify of [...listeners]) notify(reduced);
}
reduce.addEventListener('change', event => {
  systemReduced = event.matches;
  syncMotion();
});
new MutationObserver(syncMotion).observe(document.documentElement, {
  attributes: true, attributeFilter: ['data-ui-motion'],
});
export function watchFieldMotion(notify) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}
export const say = text => { $('.sr').textContent = text; };
export const beep = () => false;
export function animate(node, frames, duration, delay = 0, easing = 'cubic-bezier(.18,.78,.21,1)') {
  if (p.reduce) return null;
  const motion = node.animate(frames, { duration, delay, easing, fill: 'backwards' });
  const off = watchFieldMotion(still => { if (still) motion.cancel(); });
  motion.finished.then(off, off);
  return motion;
}
