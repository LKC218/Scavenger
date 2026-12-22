// 模型档案参考 YHMX 3.0.1 的 bench 与 chapters。许可见界面规范/制图终端/LICENSE.md。
import { animate, p } from '/ui/制图终端/适配.mjs';
import { settle } from '/ui/制图终端/kinetics.mjs';
import { icon } from '/ui/制图终端/icons.mjs';
import { createVehiclePortraitEl } from '/ui/交互控件.mjs';

// 使用全画幅的偏轴投影，目录展开时移动取景中心，不改变用户的环视角度。
export function frameArchive(camera, wrap, width, height) {
  const left = wrap.classList.contains('is-catalog-collapsed') ? 0 : wrap.querySelector('#armory-drawer-left').offsetWidth;
  const narrow = width <= 780;
  const available = narrow ? width : width * .59 - left;
  const center = narrow ? .5 : (left + available / 2) / width;
  camera.zoom = Math.min(available / height * .89, narrow ? .65 : .88);
  camera.setViewOffset(width, height, width * (.5 - center), height * (narrow ? 0 : .085), width, height);
  wrap.style.setProperty('--archive-center', center * 100 + '%');
  wrap.style.setProperty('--archive-ring', Math.min(available * .91, height * .67) + 'px');
}

export function mountArchive({ select, meta }) {
  const rail = document.getElementById('archive-strip');
  const title = document.getElementById('armory-stage-title');
  // 以实际展示字体测量两行断点，防止窄屏把单词的最后一个字母挤到下一行。
  const measure = document.createElement('canvas').getContext('2d');
  function fitTitle() {
    if (!measure || !title.getClientRects().length) return;
    const style = getComputedStyle(title);
    measure.font = style.fontWeight + ' 100px ' + style.fontFamily;
    const words = title.textContent.toUpperCase().split(/\s+/);
    const width = text => measure.measureText(text).width / 100;
    let span = width(words.join(' '));
    for (let i = 1; i < words.length; i++) {
      span = Math.min(span, Math.max(width(words.slice(0,i).join(' ')), width(words.slice(i).join(' '))));
    }
    title.style.setProperty('--archive-span', Math.max(3.5,span).toFixed(2));
  }
  document.fonts.addEventListener('loadingdone', fitTitle);
  const more = document.getElementById('archive-more');
  const details = document.getElementById('armory-dossier');
  const bindEsc = stack => stack.register('armory-detail', () => !details.hidden && !document.getElementById('view-armory').hidden, () => {
    more.click();
    more.focus({preventScroll:true});
  });
  more.addEventListener('click', () => {
    details.hidden = !details.hidden;
    details.scrollTop = 0;
    if (details.hidden) fitTitle();
    more.setAttribute('aria-expanded', String(!details.hidden));
    more.textContent = details.hidden ? '详细档案' : '收起档案';
    if (!details.hidden) animate(details,[{clipPath:'inset(0 0 100%)'},{clipPath:'inset(0)'}],380,0,settle);
  });
  const badge = document.getElementById('archive-number');
  const ring = document.querySelector('.archive-ring');
  const label = document.querySelector('#armory-catalog-open i');
  label.innerHTML = icon('projects');
  let rows = [], current = -1, lastWheel = -Infinity;
  const count = 5;
  function move(delta, focus) {
    if (!rows.length) return;
    const index = (current + delta + rows.length) % rows.length;
    if (index === current) return;
    select(rows[index].slug, {syncUrl:true, scroll:true});
    if (focus) rail.querySelector('[aria-current=true]')?.focus({preventScroll:true});
  }
  rail.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (button) move(Number(button.dataset.index) - current, true);
  });
  rail.addEventListener('keydown', e => {
    if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    move(e.key === 'ArrowLeft' ? -1 : 1, true);
  });
  rail.addEventListener('wheel', e => {
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const dir = Math.sign(Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX);
    const now = performance.now();
    if (!dir || now - lastWheel < 240) return;
    lastWheel = now;
    move(current < 0 ? 1 : dir, rail.contains(document.activeElement));
  }, {passive:false});
  function render(list, slug, all) {
    rows = list;
    current = rows.findIndex(row => row.slug === slug);
    const first = Math.max(0, Math.min(current - 2, rows.length - count));
    const serial = row => String(all.indexOf(row) + 1).padStart(3,'0');
    badge.textContent = 'MDL–' + serial(all.find(row => row.slug === slug)) + '   /   ' + all.length;
    rail.hidden = !rows.length;
    rail.replaceChildren(...rows.slice(first,first + count).map((row,i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = row.name;
      btn.dataset.index = first + i;
      btn.setAttribute('aria-label',row.name);
      btn.setAttribute('aria-current',String(row.slug === slug));
      const code = document.createElement('b');
      code.textContent = serial(row);
      btn.append(createVehiclePortraitEl(row.slug,{kind:meta(row).kind}),code);
      return btn;
    }));
  }
  function reveal(name) {
    title.textContent = name;
    details.scrollTop = 0;
    fitTitle();
    for (const el of [title, ring, badge]) el.getAnimations().forEach(a => a.cancel());
    animate(title,[{opacity:0,translate:'0 24px',clipPath:'inset(0 0 100%)'},
      {opacity:1,translate:'0 0',clipPath:'inset(0)'}],485,0,settle);
    animate(badge,[{translate:'24px 0',opacity:0},{translate:'0 0',opacity:1}],360,65,settle);
    animate(ring,[{rotate:'-32deg',opacity:0},{rotate:'0deg',opacity:1}],720,120,settle);
  }
  return {render, reveal, bindEsc};
}

export function mountSettingsSheet(root) {
  const nav = root.querySelector('.set-cat-nav');
  const preview = root.querySelector('.set-preview-col');
  const tabs = [...nav.querySelectorAll('[data-cat]')];
  const number = document.createElement('span');
  number.className = 'sheet-number';
  number.setAttribute('aria-hidden','true');
  preview.prepend(number);
  const update = () => {
    const index = tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true');
    const code = String(index + 1).padStart(2,'0');
    if (number.textContent === code) return;
    number.textContent = code;
    const pane = root.querySelector('.set-cat-pane:not([hidden])');
    if (!pane || p.reduce || root.hidden) return;
    animate(number,[{translate:'0 22%',opacity:0},{translate:'0 0',opacity:1}],520,0,settle);
    pane.querySelectorAll('.set-row').forEach((row,i) => {
      animate(row,[{translate:'-16px 0',opacity:0},{translate:'0 0',opacity:1}],330,Math.min(i,6)*32,settle);
    });
  };
  nav.addEventListener('keydown', e => {
    const index = tabs.indexOf(e.target);
    if (index < 0) return;
    const to = {ArrowUp:index-1,ArrowLeft:index-1,ArrowDown:index+1,ArrowRight:index+1,Home:0,End:tabs.length-1}[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const tab = tabs[(to + tabs.length) % tabs.length];
    tab.focus();tab.click();
  });
  new MutationObserver(update).observe(nav,{subtree:true,attributeFilter:['aria-selected']});
  update();
}

export function archiveDevTab(app) {
  return {
    id:'archive-sheet', title:'档案与设置', routes:['armory','settings'], lifecycle:'persistent', order:13,
    render() {
      const el = document.createElement('pre');
      const state = app.getArmoryState();
      el.textContent = [
        '档案与设置  /  V005', '', '目录  ' + state.filtered + ' / ' + state.total,
        '抽屉  ' + (state.catalogCollapsed ? '收起' : '展开'),
        '当前展件  ' + state.selectedSlug, '编队  ' + state.rosterSlugs.length + ' / 6',
        '设置分类  ' + app.getSettingsCategory(), '',
        'H 打开目录，Esc 逐层关闭', '缩略图支持左右键与滚轮', '设置分类支持方向键与 Home / End',
      ].join('\n');
      return {el};
    },
  };
}
