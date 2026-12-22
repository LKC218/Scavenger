import { loadUiPrefs, setSheetFilter } from '/ui/交互控件.mjs';
import { snap, settle } from '/ui/制图终端/kinetics.mjs';

import { installFieldTerminal } from './入口.mjs';
import { animate, p } from './适配.mjs';

const root = document.documentElement;
root.dataset.uiMotion ||= loadUiPrefs().motionLevel;
const index = document.querySelector('.ui-sheet-index');
if (index?.matches('.ui-field-trigger')) {
  index.title = '单击打开转盘 (T) · 长按或拖动快速导航 (N)';
  index.setAttribute('aria-keyshortcuts','T N');
  installFieldTerminal({
    blocked: () => Boolean(document.querySelector('.ui-select.is-open, #asset-drawer:not([hidden]), #wv-lightbox:not([hidden]), .devp-root')),
  });
}
const sample = document.getElementById('sheet-example');
if (sample) {
  setSheetFilter(sample, [['00','规范台'],['01','技术资料库'],['03','无线电音频库'],['05','音效索引']]);
  sample.addEventListener('change', () => { index.textContent = sample.value; strike(); });
}

// 只给标题和工作区执行一次入场，场景画布、浮层定位和业务控件的 transform 由原模块管理。
const parts = '.tv-sidebar,.tv-inspector,.wv-sidebar,.wv-hero,.rv-sidebar,.rv-main-head,.index-head,.inspect-head,.context-head,.catalog,.hero,.section-head,.lab-card,.lab-controls,.airlab-title,.hud-card';
const actions = '.wv-entry-card,.tv-entry-item,.rv-tab,.wv-tab-btn,.tv-tab,.model,.sound-index-row,.result-item,.seg-btn,button.ui-sheet-index';
function strike() {
  if (!index || p.reduce) return;
  index.getAnimations().forEach(a => a.cancel());
  animate(index,[{translate:'0 -7px',rotate:'-7deg'},{translate:'0 0',rotate:'0deg'}],410,0,snap);
}
if (!p.reduce) {
  strike();
  [...document.querySelectorAll(parts)].slice(0,9).forEach((el,i) => {
    animate(el,[{opacity:0,translate:'0 13px'},{opacity:1,translate:'0 0'}],480,32*i,settle);
  });
}
document.addEventListener('click', e => {
  const row = e.target.closest(actions);
  if (!row || p.reduce || row.closest('#terminal') || row.matches(':disabled,[aria-disabled=true]')) return;
  strike();
  if (row !== index) animate(row,[{translate:'-5px 0'},{translate:'0 0'}],380,0,snap);
},true);
