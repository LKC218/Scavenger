// 模型档案参考 YHMX 3.0.1 的 bench 与 chapters。许可见界面规范/制图终端/LICENSE.md。
import { animate, p } from '/ui/制图终端/适配.mjs';
import { settle, snap, glide, accelerate } from '/ui/制图终端/kinetics.mjs';
import { icon } from '/ui/制图终端/icons.mjs';
import { createVehiclePortraitEl, animatePanelHeight } from '/ui/交互控件.mjs';
import { createSilhouetteSvg } from '/ui/图标与标绘.mjs';

const CHANNEL_TABS = Object.freeze([
  { id: 'all', short: '全部', label: '全部战备', color: 'var(--ui-signal)' },
  { id: 'ground', short: '地面', label: '地面载具', color: 'var(--ui-ch-ground)' },
  { id: 'heli', short: '旋翼', label: '旋翼机群', color: 'var(--ui-ch-heli)' },
  { id: 'plane', short: '固定翼', label: '固定翼', color: 'var(--ui-ch-plane)' },
  { id: 'special', short: '特殊', label: '特殊战备', color: 'var(--ui-ch-special)' },
]);
const CHANNEL_COLOR = Object.freeze({
  all: 'var(--ui-signal)',
  ground: 'var(--ui-ch-ground)',
  heli: 'var(--ui-ch-heli)',
  plane: 'var(--ui-ch-plane)',
  special: 'var(--ui-ch-special)',
});
const CHANNEL_SHORT = Object.freeze({ all: '全部', ground: '地面', heli: '旋翼', plane: '固定翼', special: '特殊战备' });
const CHANNEL_SEC = Object.freeze({ ground: 'SEC-01 // GROUND', heli: 'SEC-02 // ROTOR', plane: 'SEC-03 // FIXED', special: 'SEC-04 // SPECIAL' });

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

export function mountArchive({ select, meta, getFilter, applyFilter, kindOrder = [], kindShortLabels = {}, kindLabels = {} }) {
  const rail = document.getElementById('archive-strip');
  const title = document.getElementById('armory-stage-title');
  const more = document.getElementById('archive-more');
  const details = document.getElementById('armory-dossier');
  const badge = document.getElementById('archive-number');
  const ring = document.querySelector('.archive-ring');
  const label = document.querySelector('#armory-catalog-open i');
  const catChip = document.getElementById('archive-cat-chip');
  const catChipIco = document.getElementById('archive-cat-chip-ico');
  const catChipLabel = document.getElementById('archive-cat-chip-label');
  const specRail = document.getElementById('archive-spec-rail');
  const specCode = document.getElementById('archive-spec-code');
  const catTabsEl = document.getElementById('archive-cat-tabs');
  const subBarEl = document.getElementById('archive-sub-bar');
  const posEl = document.getElementById('archive-strip-pos');
  const stepPrev = document.getElementById('archive-step-prev');
  const stepNext = document.getElementById('archive-step-next');
  const stripEmpty = document.getElementById('archive-strip-empty');
  const stripReset = document.getElementById('archive-strip-reset');
  const quickSheet = document.getElementById('archive-quick-sheet');
  const quickInput = document.getElementById('archive-quick-input');
  const quickClose = document.getElementById('archive-quick-close');
  const quickList = document.getElementById('archive-quick-list');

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
      span = Math.min(span, Math.max(width(words.slice(0, i).join(' ')), width(words.slice(i).join(' '))));
    }
    title.style.setProperty('--archive-span', Math.max(3.5, span).toFixed(2));
  }
  document.fonts.addEventListener('loadingdone', fitTitle);

  let rows = [], allRows = [], currentSlug = '', current = -1, lastWheel = -Infinity;
  let quickOpen = false, quickIdx = 0, quickHits = [], quickCloseAnim = null;
  let lastFilterSig = '', lastSubCat = 'all', lastWindowKey = '', lastPosText = '';
  let pendingStepDir = 0;
  let catInk = null, catTabBtns = new Map(), quickToggleBtn = null;
  let subInk = null, stripCursor = null;
  const count = 5;

  function syncCatInk(immediate = false) {
    if (!catTabsEl || !catInk) return;
    const active = catTabsEl.querySelector('.archive-cat-tab.is-active');
    if (!active || active.offsetWidth <= 0) return;
    if (immediate) catTabsEl.classList.remove('is-ink-ready');
    catInk.style.setProperty('--ink-x', `${active.offsetLeft}px`);
    catInk.style.setProperty('--ink-w', `${active.offsetWidth}px`);
    catInk.style.setProperty('--ink-h', `${active.offsetHeight}px`);
    catInk.style.setProperty('--archive-ink-ch', active.style.getPropertyValue('--archive-ch') || 'var(--ui-signal)');
    if (immediate) {
      requestAnimationFrame(() => catTabsEl.classList.add('is-ink-ready'));
    } else if (!catTabsEl.classList.contains('is-ink-ready')) {
      requestAnimationFrame(() => catTabsEl.classList.add('is-ink-ready'));
    }
  }

  function syncSubInk(immediate = false) {
    if (!subBarEl || !subInk || subBarEl.hidden) return;
    const active = subBarEl.querySelector('.archive-sub-pill.is-active');
    if (!active || active.offsetWidth <= 0) return;
    if (immediate) subBarEl.classList.remove('is-sub-ready');
    subInk.style.setProperty('--sub-x', `${active.offsetLeft}px`);
    subInk.style.setProperty('--sub-w', `${active.offsetWidth}px`);
    subInk.style.setProperty('--sub-h', `${active.offsetHeight}px`);
    if (immediate) {
      requestAnimationFrame(() => subBarEl.classList.add('is-sub-ready'));
    } else if (!subBarEl.classList.contains('is-sub-ready')) {
      requestAnimationFrame(() => subBarEl.classList.add('is-sub-ready'));
    }
  }

  function syncStripCursor(immediate = false) {
    if (!rail || !stripCursor || rail.hidden) return;
    const active = rail.querySelector('button[aria-current="true"]');
    if (!active || active.offsetWidth <= 0) {
      stripCursor.style.opacity = '0';
      return;
    }
    stripCursor.style.opacity = '';
    if (immediate) rail.classList.remove('is-cursor-ready');
    stripCursor.style.setProperty('--cur-x', `${active.offsetLeft}px`);
    stripCursor.style.setProperty('--cur-w', `${active.offsetWidth}px`);
    if (immediate) {
      requestAnimationFrame(() => rail.classList.add('is-cursor-ready'));
    } else if (!rail.classList.contains('is-cursor-ready')) {
      requestAnimationFrame(() => rail.classList.add('is-cursor-ready'));
    }
  }

  // 持久化初始化一级 5 通道活页标签，使 FLIP 滑块可在按钮间连续滑行。
  function ensureCatTabsMounted() {
    if (!catTabsEl || catInk) return;
    catInk = document.createElement('span');
    catInk.className = 'archive-cat-ink';
    catInk.setAttribute('aria-hidden', 'true');
    catTabsEl.append(catInk);
    for (const tab of CHANNEL_TABS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = 'archive-cat-tab';
      btn.dataset.catId = tab.id;
      btn.style.setProperty('--archive-ch', tab.color);
      const dot = document.createElement('i');
      dot.setAttribute('aria-hidden', 'true');
      const txt = document.createElement('span');
      txt.textContent = tab.short;
      const cnt = document.createElement('b');
      cnt.textContent = '0';
      btn.append(dot, txt, cnt);
      btn.addEventListener('click', () => applyFilter?.({ cat: tab.id, subKind: 'all', autoSelect: true }));
      catTabBtns.set(tab.id, { btn, cnt, tab });
      catTabsEl.append(btn);
    }
    quickToggleBtn = document.createElement('button');
    quickToggleBtn.type = 'button';
    quickToggleBtn.id = 'archive-quick-toggle';
    quickToggleBtn.className = 'archive-quick-toggle';
    quickToggleBtn.setAttribute('aria-expanded', 'false');
    quickToggleBtn.setAttribute('aria-controls', 'archive-quick-sheet');
    quickToggleBtn.title = '纸面快速检索 [/]';
    quickToggleBtn.textContent = '/';
    quickToggleBtn.addEventListener('click', () => setQuickSearchOpen(!quickOpen, { focusInput: !quickOpen }));
    catTabsEl.append(quickToggleBtn);
  }

  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      syncCatInk(true);
      syncSubInk(true);
      syncStripCursor(true);
    });
    if (catTabsEl) ro.observe(catTabsEl);
    if (subBarEl) ro.observe(subBarEl);
    if (rail) ro.observe(rail);
  }

  function setQuickSearchOpen(open, { focusInput = false, restoreFocus = false } = {}) {
    const nextOpen = Boolean(open);
    if (quickCloseAnim) {
      quickCloseAnim.cancel();
      quickCloseAnim = null;
    }
    quickOpen = nextOpen;
    if (!quickSheet) return;
    if (quickOpen && details && !details.hidden) {
      details.hidden = true;
      more.setAttribute('aria-expanded', 'false');
      more.textContent = '详细档案';
    }
    quickToggleBtn?.classList.toggle('is-active', quickOpen);
    quickToggleBtn?.setAttribute('aria-expanded', String(quickOpen));
    if (quickOpen) {
      quickSheet.hidden = false;
      if (quickInput && getFilter) {
        const q = getFilter().query || '';
        if (quickInput.value !== q) quickInput.value = q;
      }
      renderQuickList({ stagger: true });
      animate(quickSheet, [
        { opacity: 0, translate: '0 10px', clipPath: 'inset(100% 0 0 0)' },
        { opacity: 1, translate: '0 0', clipPath: 'inset(0)' },
      ], 260, 0, settle);
      if (focusInput) quickInput?.focus({ preventScroll: true });
    } else {
      const finishClose = () => {
        quickCloseAnim = null;
        if (!quickOpen) {
          quickSheet.hidden = true;
          fitTitle();
          if (restoreFocus) quickToggleBtn?.focus({ preventScroll: true });
        }
      };
      if (quickSheet.hidden || p.reduce) {
        finishClose();
      } else {
        quickCloseAnim = animate(quickSheet, [
          { opacity: 1, translate: '0 0', clipPath: 'inset(0)' },
          { opacity: 0, translate: '0 8px', clipPath: 'inset(36% 0 0 0)' },
        ], 160, 0, accelerate);
        if (quickCloseAnim) quickCloseAnim.finished.then(finishClose, () => {});
        else finishClose();
      }
    }
  }

  const bindEsc = stack => {
    stack.register('armory-detail', () => !details.hidden && !document.getElementById('view-armory').hidden, () => {
      more.click();
      more.focus({ preventScroll: true });
    });
    stack.register('armory-quick-search', () => quickOpen && !document.getElementById('view-armory').hidden, () => {
      setQuickSearchOpen(false, { restoreFocus: true });
    });
  };

  more.addEventListener('click', () => {
    const nextOpen = details.hidden;
    if (nextOpen && quickOpen) setQuickSearchOpen(false);
    details.hidden = !nextOpen;
    details.scrollTop = 0;
    if (details.hidden) fitTitle();
    more.setAttribute('aria-expanded', String(!details.hidden));
    more.textContent = details.hidden ? '详细档案' : '收起档案';
    if (!details.hidden) animate(details, [{ clipPath: 'inset(0 0 100%)' }, { clipPath: 'inset(0)' }], 380, 0, settle);
  });

  if (label) label.innerHTML = icon('projects');

  function serialOf(row) {
    const idx = allRows.indexOf(row);
    return String(idx >= 0 ? idx + 1 : 1).padStart(3, '0');
  }

  function move(delta, focus) {
    if (!rows.length) return;
    const base = current < 0 ? 0 : current;
    const index = (base + delta + rows.length) % rows.length;
    if (index === current) return;
    pendingStepDir = Math.sign(delta);
    select(rows[index].slug, { syncUrl: true, scroll: true });
    if (focus) rail.querySelector('[aria-current=true]')?.focus({ preventScroll: true });
  }

  function pickQuickHit(row) {
    if (!row) return;
    const m = meta(row);
    applyFilter?.({ cat: m.channel, subKind: 'all', query: '', autoSelect: false });
    select(row.slug, { syncUrl: true, scroll: true });
    setQuickSearchOpen(false);
  }

  function renderQuickList({ stagger = false } = {}) {
    if (!quickList) return;
    const q = (quickInput?.value || '').trim().toLowerCase();
    quickHits = allRows.filter(v => {
      if (!q) return true;
      const m = meta(v);
      const num = serialOf(v);
      return [v.slug, v.name, v.id, num, CHANNEL_SHORT[m.channel] || '', m.kindLabel, m.subTitle].join(' ').toLowerCase().includes(q);
    }).slice(0, 24);
    quickIdx = Math.min(quickIdx, Math.max(0, quickHits.length - 1));
    if (!quickHits.length) {
      quickList.innerHTML = '<div class="archive-quick-empty">未找到匹配的型号或兵种，试试输入 M1A2、防空、旋翼或喷火。</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    const nodes = [];
    quickHits.forEach((row, idx) => {
      const m = meta(row);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'option';
      btn.className = `archive-quick-hit${idx === quickIdx ? ' is-active' : ''}`;
      btn.style.setProperty('--archive-ch', CHANNEL_COLOR[m.channel] || 'var(--ui-signal)');
      btn.setAttribute('aria-selected', String(idx === quickIdx));
      const ico = createSilhouetteSvg(m.kind, { size: 17 });
      const main = document.createElement('div');
      main.className = 'archive-quick-hit-main';
      const strong = document.createElement('strong');
      strong.textContent = row.name || row.slug;
      const sub = document.createElement('span');
      sub.textContent = `${CHANNEL_SHORT[m.channel] || m.channel} · ${m.kindLabel} · #${serialOf(row)}`;
      main.append(strong, sub);
      const cost = document.createElement('span');
      cost.className = 'archive-quick-hit-cost';
      cost.textContent = `${Math.round(Number(m.cost) || 0)}点`;
      btn.append(ico, main, cost);
      btn.addEventListener('click', () => pickQuickHit(row));
      frag.append(btn);
      nodes.push(btn);
    });
    quickList.replaceChildren(frag);
    if (stagger && !p.reduce) {
      nodes.slice(0, 8).forEach((el, i) => {
        animate(el, [{ opacity: 0, translate: '-10px 0' }, { opacity: 1, translate: '0 0' }], 210, 40 + i * 18, settle);
      });
    }
  }

  quickInput?.addEventListener('input', () => {
    quickIdx = 0;
    applyFilter?.({ query: quickInput.value || '', autoSelect: false });
    renderQuickList();
  });
  quickInput?.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!quickHits.length) return;
      e.preventDefault();
      quickIdx = (quickIdx + (e.key === 'ArrowDown' ? 1 : -1) + quickHits.length) % quickHits.length;
      renderQuickList();
      quickList?.querySelector('.archive-quick-hit.is-active')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && quickHits.length) {
      e.preventDefault();
      pickQuickHit(quickHits[quickIdx] || quickHits[0]);
    }
  });
  quickClose?.addEventListener('click', () => setQuickSearchOpen(false, { restoreFocus: true }));

  catChip?.addEventListener('click', () => {
    const curRec = allRows.find(r => r.slug === currentSlug);
    if (!curRec || !applyFilter) return;
    const m = meta(curRec);
    const f = getFilter?.() || { cat: 'all', subKind: 'all' };
    animate(catChip, [{ translate: '0 2px' }, { translate: '0 0' }], 220, 0, snap);
    if (f.cat === m.channel && f.subKind === m.kind) {
      applyFilter({ cat: 'all', subKind: 'all', autoSelect: false });
    } else {
      applyFilter({ cat: m.channel, subKind: m.kind, autoSelect: false });
    }
  });

  stepPrev?.addEventListener('click', () => move(-1, false));
  stepNext?.addEventListener('click', () => move(1, false));
  stripReset?.addEventListener('click', () => applyFilter?.({ reset: true, autoSelect: true }));

  rail.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (button) move(Number(button.dataset.index) - current, true);
  });
  rail.addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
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
  }, { passive: false });

  function renderCategoryNav(slug) {
    ensureCatTabsMounted();
    const f = getFilter?.() || { cat: 'all', subKind: 'all', query: '', rosterOnly: false };
    const chCounts = { all: allRows.length, ground: 0, heli: 0, plane: 0, special: 0 };
    const kindCounts = new Map();
    for (const r of allRows) {
      const m = meta(r);
      if (chCounts[m.channel] !== undefined) chCounts[m.channel] += 1;
      if (f.cat !== 'all' && m.channel === f.cat) {
        kindCounts.set(m.kind, (kindCounts.get(m.kind) || 0) + 1);
      }
    }

    for (const [id, entry] of catTabBtns) {
      const active = f.cat === id;
      entry.btn.classList.toggle('is-active', active);
      entry.btn.setAttribute('aria-selected', String(active));
      entry.btn.title = `${entry.tab.label}（${chCounts[id] || 0} 型）`;
      entry.cnt.textContent = String(chCounts[id] || 0);
    }
    syncCatInk(!catTabsEl?.classList.contains('is-ink-ready'));

    if (subBarEl) {
      if (f.cat === 'all') {
        if (lastSubCat !== 'all' || !subBarEl.hidden) {
          lastSubCat = 'all';
          subBarEl.classList.remove('is-sub-ready');
          animatePanelHeight(subBarEl, () => {}, {
            collapsed: true,
            durationMs: 190,
            onDone: () => {
              if (lastSubCat === 'all') {
                subBarEl.replaceChildren();
                subInk = null;
              }
            },
          });
        }
      } else {
        const catChanged = lastSubCat !== f.cat || subBarEl.hidden || !subInk;
        lastSubCat = f.cat;
        if (catChanged) {
          const pills = [];
          const rebuild = () => {
            subInk = document.createElement('span');
            subInk.className = 'archive-sub-ink';
            subInk.setAttribute('aria-hidden', 'true');
            const frag = document.createDocumentFragment();
            frag.append(subInk);
            const mkSub = (id, text, cnt) => {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.dataset.subId = id;
              btn.className = `archive-sub-pill${f.subKind === id ? ' is-active' : ''}`;
              btn.setAttribute('aria-pressed', String(f.subKind === id));
              btn.textContent = text;
              const b = document.createElement('b');
              b.textContent = String(cnt);
              btn.append(b);
              btn.addEventListener('click', () => applyFilter?.({ subKind: id, autoSelect: true }));
              pills.push(btn);
              return btn;
            };
            frag.append(mkSub('all', '全部', chCounts[f.cat] || 0));
            for (const k of kindOrder) {
              const c = kindCounts.get(k) || 0;
              if (c <= 0) continue;
              frag.append(mkSub(k, kindShortLabels[k] || kindLabels[k] || k, c));
            }
            subBarEl.replaceChildren(frag);
          };
          animatePanelHeight(subBarEl, rebuild, { collapsed: false, durationMs: 210 });
          syncSubInk(true);
          if (!p.reduce) {
            pills.slice(0, 8).forEach((el, i) => {
              animate(el, [{ opacity: 0, translate: '-10px 0' }, { opacity: 1, translate: '0 0' }], 230, i * 22, settle);
            });
          }
        } else {
          for (const pill of subBarEl.querySelectorAll('.archive-sub-pill')) {
            const on = pill.dataset.subId === f.subKind;
            pill.classList.toggle('is-active', on);
            pill.setAttribute('aria-pressed', String(on));
          }
          syncSubInk(false);
        }
      }
    }

    if (posEl) {
      const catName = f.subKind !== 'all'
        ? `${CHANNEL_SHORT[f.cat] || f.cat}·${kindShortLabels[f.subKind] || kindLabels[f.subKind] || f.subKind}`
        : (CHANNEL_SHORT[f.cat] || '全部');
      const flags = [f.rosterOnly ? '编队' : '', f.query ? `“${f.query}”` : ''].filter(Boolean).join(' ');
      const posTxt = rows.length ? `${current >= 0 ? current + 1 : 1} / ${rows.length}` : '0 / 0';
      const nextText = `${catName}${flags ? ' · ' + flags : ''}（${posTxt}）`;
      if (nextText !== lastPosText) {
        lastPosText = nextText;
        posEl.textContent = nextText;
        animate(posEl, [{ opacity: 0.45, translate: '6px 0' }, { opacity: 1, translate: '0 0' }], 170, 0, glide);
      }
    }

    const curRec = allRows.find(r => r.slug === slug);
    if (catChip && curRec) {
      const m = meta(curRec);
      const chColorVar = CHANNEL_COLOR[m.channel] || 'var(--ui-ink)';
      catChip.hidden = false;
      catChip.style.setProperty('--archive-ch', chColorVar);
      catChip.classList.toggle('is-pinned', f.cat === m.channel && f.subKind === m.kind);
      if (catChipIco) catChipIco.replaceChildren(createSilhouetteSvg(m.kind, { size: 14 }));
      if (catChipLabel) catChipLabel.textContent = `${CHANNEL_SHORT[m.channel] || m.channel} · ${m.kindLabel}`;
      if (specRail) specRail.style.setProperty('--archive-ch', chColorVar);
      if (specCode) {
        const dim = curRec.dimensions;
        const dimTxt = dim && dim.len && dim.wid && dim.hei
          ? `L ${Number(dim.len).toFixed(2)}m × W ${Number(dim.wid).toFixed(2)}m × H ${Number(dim.hei).toFixed(2)}m`
          : m.kind.toUpperCase();
        specCode.textContent = `${CHANNEL_SEC[m.channel] || 'SEC-00 // ARMORY'} · ${dimTxt}`;
      }
    } else if (catChip) {
      catChip.hidden = true;
    }

    if (quickOpen) renderQuickList();
  }

  function render(list, slug, all) {
    const f = getFilter?.() || { cat: 'all', subKind: 'all', query: '', rosterOnly: false };
    const filterSig = `${f.cat}|${f.subKind}|${f.query}|${f.rosterOnly}`;
    const filterChanged = Boolean(lastFilterSig && lastFilterSig !== filterSig);
    lastFilterSig = filterSig;

    rows = list;
    allRows = all;
    currentSlug = slug;
    current = rows.findIndex(row => row.slug === slug);
    const first = Math.max(0, Math.min(current - 2, rows.length - count));
    const curRec = all.find(row => row.slug === slug);
    badge.textContent = 'MDL–' + (curRec ? serialOf(curRec) : '001') + '   /   ' + all.length;
    rail.hidden = !rows.length;
    if (stripEmpty) stripEmpty.hidden = rows.length > 0;

    const slice = rows.slice(first, first + count);
    const windowKey = slice.map(r => r.slug).join(',');
    const sameWindow = Boolean(stripCursor && windowKey && windowKey === lastWindowKey && !filterChanged);

    if (sameWindow) {
      let activeBtn = null;
      rail.querySelectorAll('button[data-slug]').forEach((btn, i) => {
        btn.dataset.index = first + i;
        const on = btn.dataset.slug === slug;
        btn.setAttribute('aria-current', String(on));
        if (on) activeBtn = btn;
      });
      syncStripCursor(false);
      if (activeBtn && !p.reduce) {
        animate(activeBtn, [{ translate: '0 -3px' }, { translate: '0 0' }], 240, 0, snap);
      }
    } else {
      lastWindowKey = windowKey;
      stripCursor = document.createElement('span');
      stripCursor.className = 'archive-strip-cursor';
      stripCursor.setAttribute('aria-hidden', 'true');
      const cards = slice.map((row, i) => {
        const m = meta(row);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.title = `${row.name} · ${m.kindLabel}`;
        btn.dataset.index = first + i;
        btn.dataset.slug = row.slug;
        btn.style.setProperty('--archive-ch', CHANNEL_COLOR[m.channel] || 'transparent');
        btn.setAttribute('aria-label', row.name);
        btn.setAttribute('aria-current', String(row.slug === slug));
        const code = document.createElement('b');
        code.textContent = serialOf(row);
        if (row.portraitUrl) {
          const stage = document.createElement('span');
          stage.className = 'ui-veh-sprite-stage is-poster';
          const img = document.createElement('img');
          img.className = 'ui-portrait-img';
          img.src = row.portraitUrl;
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          img.style.width = '100%';
          img.style.height = '100%';
          img.style.objectFit = 'cover';
          img.style.objectPosition = 'center';
          img.addEventListener('error', () => {
            img.remove();
            stage.append(createSilhouetteSvg(m.kind, { size: 22 }));
          }, { once: true });
          stage.append(img);
          btn.append(stage, code);
        } else {
          btn.append(createVehiclePortraitEl(row.slug, { kind: m.kind }), code);
        }
        return btn;
      });
      rail.replaceChildren(stripCursor, ...cards);
      syncStripCursor(true);
      if (!p.reduce && cards.length) {
        if (filterChanged) {
          cards.forEach((btn, i) => {
            animate(btn, [
              { opacity: 0, translate: '0 10px', clipPath: 'inset(100% 0 0 0)' },
              { opacity: 1, translate: '0 0', clipPath: 'inset(0)' },
            ], 270, i * 26, settle);
          });
        } else if (pendingStepDir !== 0) {
          const offset = pendingStepDir > 0 ? '16px 0' : '-16px 0';
          cards.forEach((btn, i) => {
            const delay = pendingStepDir > 0 ? i * 16 : (cards.length - 1 - i) * 16;
            animate(btn, [
              { opacity: 0.4, translate: offset },
              { opacity: 1, translate: '0 0' },
            ], 210, delay, glide);
          });
        }
      }
    }
    pendingStepDir = 0;
    renderCategoryNav(slug);
  }

  function reveal(name) {
    title.textContent = name;
    details.scrollTop = 0;
    fitTitle();
    for (const el of [title, ring, badge]) el.getAnimations().forEach(a => a.cancel());
    animate(title, [{ opacity: 0, translate: '0 24px', clipPath: 'inset(0 0 100%)' },
      { opacity: 1, translate: '0 0', clipPath: 'inset(0)' }], 485, 0, settle);
    animate(badge, [{ translate: '24px 0', opacity: 0 }, { translate: '0 0', opacity: 1 }], 360, 65, settle);
    animate(ring, [{ rotate: '-32deg', opacity: 0 }, { rotate: '0deg', opacity: 1 }], 720, 120, settle);
  }

  return {
    render,
    reveal,
    bindEsc,
    openQuickSearch: () => setQuickSearchOpen(true, { focusInput: true }),
    closeQuickSearch: () => setQuickSearchOpen(false),
    isQuickSearchOpen: () => quickOpen,
  };
}

export function mountSettingsSheet(root) {
  const nav = root.querySelector('.set-cat-nav');
  const preview = root.querySelector('.set-preview-col');
  const tabs = [...nav.querySelectorAll('[data-cat]')];
  const number = document.createElement('span');
  number.className = 'sheet-number';
  number.setAttribute('aria-hidden', 'true');
  preview.prepend(number);
  const update = () => {
    const index = tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true');
    const code = String(index + 1).padStart(2, '0');
    if (number.textContent === code) return;
    number.textContent = code;
    const pane = root.querySelector('.set-cat-pane:not([hidden])');
    if (!pane || p.reduce || root.hidden) return;
    animate(number, [{ translate: '0 22%', opacity: 0 }, { translate: '0 0', opacity: 1 }], 520, 0, settle);
    pane.querySelectorAll('.set-row').forEach((row, i) => {
      animate(row, [{ translate: '-16px 0', opacity: 0 }, { translate: '0 0', opacity: 1 }], 330, Math.min(i, 6) * 32, settle);
    });
  };
  nav.addEventListener('keydown', e => {
    const index = tabs.indexOf(e.target);
    if (index < 0) return;
    const to = { ArrowUp: index - 1, ArrowLeft: index - 1, ArrowDown: index + 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const tab = tabs[(to + tabs.length) % tabs.length];
    tab.focus(); tab.click();
  });
  new MutationObserver(update).observe(nav, { subtree: true, attributeFilter: ['aria-selected'] });
  update();
}

export function archiveDevTab(app) {
  return {
    id: 'archive-sheet', title: '档案与设置', routes: ['armory', 'settings'], lifecycle: 'persistent', order: 13,
    render() {
      const el = document.createElement('pre');
      const state = app.getArmoryState();
      el.textContent = [
        '档案与设置  /  V005 + 方案 B 活页分类（V3.0 弹力动效）', '',
        '目录  ' + state.filtered + ' / ' + state.total,
        '当前筛选  ' + (state.filterCat || 'all') + ' / ' + (state.filterSubKind || 'all'),
        '纸面快检  ' + (state.quickSearchOpen ? '展开' : '收起'),
        '抽屉  ' + (state.catalogCollapsed ? '收起' : '展开'),
        '当前展件  ' + state.selectedSlug, '编队  ' + state.rosterSlugs.length + ' / 6',
        '设置分类  ' + app.getSettingsCategory(), '',
        'H 打开目录，/ 打开纸面快检，Esc 逐层关闭', '缩略图支持左右键、步进钮与滚轮', '设置分类支持方向键与 Home / End',
      ].join('\n');
      return { el };
    },
  };
}
