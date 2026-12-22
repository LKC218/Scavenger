import { loadUiPrefs, playUiSfx } from '../交互控件.mjs';
import { routes, p } from './适配.mjs';
import { dialMarkup } from './表盘.mjs';
import { fillIcons } from './icons.mjs';
import { initTerminal } from './dial.mjs';

// 单个页面只挂载一次。关闭时停止地形刷新，保留 Worker 结果供再次打开。
export function mountTerminal(navigate) {
  document.body.insertAdjacentHTML('beforeend', dialMarkup);
  const dialog = document.getElementById('terminal');
  const live = document.createElement('span');
  live.className = 'sr';
  live.setAttribute('aria-live', 'polite');
  dialog.append(live);
  fillIcons(dialog);
  const start = initTerminal();
  const sync = () => dialog.dispatchEvent(new Event('fieldstate'));
  dialog.addEventListener('close', sync);
  dialog.addEventListener('click', event => {
    if (event.target.closest('[data-close]')) dialog.close();
    const item = event.target.closest('[data-place]');
    if (!item) return;
    dialog.close();
    playUiSfx('confirm', { resume: true });
    const target = routes[Number(item.dataset.place)];
    if (target !== location.pathname) navigate(target);
  });
  return playLabel => {
    p.dialDay = loadUiPrefs().dialDay;
    if (playLabel) dialog.querySelector('[data-place="1"] b').textContent = playLabel;
    dialog.showModal();
    start();
    sync();
  };
}
