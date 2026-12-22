/**
 * Scavenger 百科全书辅助交互模块：
 * - 局部阅读偏好（scavenger.codex.theme.v1）与已阅记录（scavenger.codex.read.v1）
 * - Ctrl/Cmd + K 全局命令检索面板（条目 + 术语）
 * - 按需「实拍 ↔ 本仓 3D」对比滑杆
 * - 基于真实 `facts` 动态抽取的多装备横评工作台
 */
import { escHtml } from './正文渲染.mjs';

export const CODEX_THEME_KEY = 'scavenger.codex.theme.v1';
export const CODEX_READ_KEY = 'scavenger.codex.read.v1';

/* ------------------------------ 局部偏好与已阅记录 ------------------------------ */

export function loadCodexTheme() {
  try {
    return localStorage.getItem(CODEX_THEME_KEY) === 'paper' ? 'paper' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveCodexTheme(theme) {
  try {
    localStorage.setItem(CODEX_THEME_KEY, theme === 'paper' ? 'paper' : 'dark');
  } catch {
    // 隐私模式静默忽略
  }
}

export function applyCodexTheme(theme) {
  const isPaper = theme === 'paper';
  document.documentElement.dataset.cxTheme = isPaper ? 'paper' : '';
  return isPaper ? 'paper' : 'dark';
}

export function loadReadSlugs() {
  try {
    const raw = localStorage.getItem(CODEX_READ_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((s) => typeof s === 'string') : []);
  } catch {
    return new Set();
  }
}

export function markSlugRead(slug) {
  const set = loadReadSlugs();
  if (!slug || set.has(slug)) return set;
  set.add(slug);
  try {
    localStorage.setItem(CODEX_READ_KEY, JSON.stringify([...set]));
  } catch {
    // 静默忽略
  }
  return set;
}

/* ------------------------------ 实拍 ↔ 本仓 3D 对比滑杆 ------------------------------ */

/** 从图库中自动匹配「外观全景」与「本仓模型实拍对照」，无成对图则返回 null。 */
export function findComparePair(galleryItems, entryDir, resolveUrl) {
  const items = Array.isArray(galleryItems) ? galleryItems : [];
  const realItem = items.find((it) => it.bucket === '外观全景');
  const modelItem = items.find((it) => it.bucket === '本仓模型实拍对照');
  if (!realItem || !modelItem) return null;
  const realUrl = resolveUrl(`${entryDir}/图库/${realItem.file}`);
  const modelUrl = resolveUrl(`${entryDir}/图库/${modelItem.file}`);
  if (!realUrl || !modelUrl) return null;
  return {
    real: { ...realItem, url: realUrl },
    model: { ...modelItem, url: modelUrl },
  };
}

export function renderCompareSlider(pair) {
  if (!pair) return '';
  return `
    <div class="cx-compare-card" data-cx-compare style="--cx-split: 52%;">
      <div class="cx-compare-head">
        <span class="cx-compare-eyebrow">REALITY VS IN-GAME · 实拍 ↔ 游戏模型 对照</span>
        <span class="cx-compare-hint">拖动或按 ← / → 对比还原度</span>
      </div>
      <div class="cx-compare-stage" data-cx-stage>
        <img class="cx-compare-img cx-compare-img--model" src="${escHtml(pair.model.url)}" alt="Scavenger 3D：${escHtml(pair.model.variant || pair.model.caption)}" decoding="async" />
        <img class="cx-compare-img cx-compare-img--real" src="${escHtml(pair.real.url)}" alt="真实装备：${escHtml(pair.real.variant || pair.real.caption)}" decoding="async" />
        <span class="cx-compare-tag cx-compare-tag--real">实拍 · ${escHtml(pair.real.variant || '')}</span>
        <span class="cx-compare-tag cx-compare-tag--model">游戏模型 · ${escHtml(pair.model.variant || '')}</span>
        <div class="cx-compare-divider" aria-hidden="true"></div>
        <button type="button" class="cx-compare-knob" role="slider" aria-label="实拍与游戏模型 对比滑杆" aria-valuemin="8" aria-valuemax="92" aria-valuenow="52" data-cx-knob>
          <span aria-hidden="true">◀ ▶</span>
        </button>
      </div>
      <div class="cx-compare-foot">
        <span>左：${escHtml(pair.real.caption)}</span>
        <span>右：${escHtml(pair.model.caption)}</span>
      </div>
    </div>`;
}

export function mountCompareSliders(root, signal) {
  if (!root) return;
  root.querySelectorAll('[data-cx-compare]').forEach((card) => {
    const stage = card.querySelector('[data-cx-stage]');
    const knob = card.querySelector('[data-cx-knob]');
    if (!stage || !knob) return;

    let pct = 52;
    const setSplit = (next) => {
      pct = Math.max(8, Math.min(92, Math.round(next)));
      card.style.setProperty('--cx-split', `${pct}%`);
      knob.setAttribute('aria-valuenow', String(pct));
    };

    const updateFromClientX = (clientX) => {
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0) return;
      setSplit(((clientX - rect.left) / rect.width) * 100);
    };

    let dragging = false;
    stage.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      dragging = true;
      stage.setPointerCapture?.(ev.pointerId);
      updateFromClientX(ev.clientX);
    }, { signal });
    stage.addEventListener('pointermove', (ev) => {
      if (dragging) updateFromClientX(ev.clientX);
    }, { signal });
    const stopDrag = () => { dragging = false; };
    stage.addEventListener('pointerup', stopDrag, { signal });
    stage.addEventListener('pointercancel', stopDrag, { signal });

    knob.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowLeft') { ev.preventDefault(); setSplit(pct - 5); }
      else if (ev.key === 'ArrowRight') { ev.preventDefault(); setSplit(pct + 5); }
      else if (ev.key === 'Home') { ev.preventDefault(); setSplit(8); }
      else if (ev.key === 'End') { ev.preventDefault(); setSplit(92); }
    }, { signal });
  });
}

/* ------------------------------ 动态多装备横评台 ------------------------------ */

function pickFact(facts, keywords, fallback = '—') {
  for (const kw of keywords) {
    const hit = (facts || []).find((f) => String(f.label).includes(kw));
    if (hit) return hit.note ? `${hit.value}（${hit.note}）` : hit.value;
  }
  return fallback;
}

export function extractCompareMetrics(entry, doc) {
  const facts = doc?.facts || [];
  return {
    slug: entry.codexSlug,
    name: entry.shortTitle || entry.title,
    category: entry.category || '未分类',
    role: pickFact(facts, ['定位'], entry.teaser || '—'),
    era: pickFact(facts, ['服役', '首飞'], entry.era || '—'),
    powerSpeed: pickFact(facts, ['动力', '极限平飞速度', '速度', '核心动力', '双倾转旋翼'], '—'),
    payload: pickFact(facts, ['最大吊运', '最大外挂', '外挂能力', '主武器', '载员', '典型转场航程'], '—'),
    origin: pickFact(facts, ['研制'], entry.origin || '—'),
  };
}

export function renderCompareLab(entries, articleMap, selectedSlugs, currentSlug, hrefFor) {
  const allEntries = (entries || []).filter((e) => e.codexSlug);
  if (allEntries.length < 2) return '';
  const activeSet = selectedSlugs.size ? selectedSlugs : new Set(allEntries.slice(0, 3).map((e) => e.codexSlug));
  const selected = allEntries.filter((e) => activeSet.has(e.codexSlug));

  const checks = allEntries.map((e) => {
    const on = activeSet.has(e.codexSlug);
    return `<button type="button" class="cx-cmp-check${on ? ' is-on' : ''}" data-cx-cmp="${escHtml(e.codexSlug)}" aria-pressed="${on}">${on ? '✓ ' : ''}${escHtml(e.shortTitle || e.title)}</button>`;
  }).join('');

  const rows = selected.map((e) => {
    const bundle = articleMap.get(e.id);
    const m = extractCompareMetrics(e, bundle?.doc);
    const isCur = e.codexSlug === currentSlug;
    return `
      <tr class="${isCur ? 'is-current' : ''}">
        <td><a class="cx-cmp-link" href="${hrefFor(e.codexSlug)}" data-cx-link="${escHtml(e.codexSlug)}">${escHtml(m.name)}</a>${isCur ? ' <span class="cx-cmp-badge">当前</span>' : ''}</td>
        <td>${escHtml(m.category)}</td>
        <td>${escHtml(m.era)}</td>
        <td>${escHtml(m.powerSpeed)}</td>
        <td>${escHtml(m.payload)}</td>
        <td>${escHtml(m.role)}</td>
      </tr>`;
  }).join('');

  return `
    <section class="cx-lab" id="cx-sec-lab" data-cx-spy="cx-sec-lab" aria-labelledby="cx-lab-h">
      <div class="cx-lab-head">
        <div>
          <span class="cx-lab-eyebrow">CROSS-CRAFT COMPARISON · 装备对比</span>
          <h2 id="cx-lab-h">多装备核心规格对照</h2>
        </div>
        <span class="cx-lab-sub">数据实时抽取自各条目档案 · 已勾选 ${selected.length} 项</span>
      </div>
      <div class="cx-cmp-checks" role="group" aria-label="勾选参与对比的装备">${checks}</div>
      <div class="cx-table-wrap">
        <table class="cx-table cx-cmp-table">
          <thead><tr><th>装备名称</th><th>分类</th><th>服役 / 年代</th><th>动力与速度</th><th>核心挂载 / 载运</th><th>作战定位</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>`;
}

/* ------------------------------ Ctrl/Cmd + K 全局检索浮层 ------------------------------ */

export function createCommandPalette({ modal, backdrop, input, list, closeBtn, getEntries, getArticleCache, onSelect, escStack }) {
  if (!modal || !input || !list) return null;

  let activeIdx = 0;
  let revision = 0;
  let loading = false;
  let incomplete = false;
  let hits = [];
  let lastFocus = null;

  function buildSearchPool() {
    const entries = getEntries() || [];
    const cache = getArticleCache();
    const pool = entries.map((e) => ({
      kind: '条目',
      title: e.shortTitle || e.title,
      sub: `${e.category} · ${e.englishTitle || ''}`,
      keywords: [e.shortTitle, e.title, e.englishTitle, e.category, e.teaser, e.origin, ...(e.tags || [])].join(' ').toLowerCase(),
      slug: e.codexSlug,
      anchor: '',
    }));
    for (const bundle of cache.values()) {
      const slug = bundle.entry.codexSlug;
      const entryTitle = bundle.entry.shortTitle || bundle.entry.title;
      for (const g of bundle.doc.glossary || []) {
        pool.push({
          kind: '术语',
          title: g.term,
          sub: `${entryTitle} · ${g.desc}`,
          keywords: `${g.term} ${g.desc} ${entryTitle}`.toLowerCase(),
          slug,
          anchor: `term:${g.term}`,
        });
      }
      for (const sec of bundle.doc.sections || []) {
        pool.push({
          kind: '章节',
          title: `${entryTitle} · ${sec.title}`,
          sub: '跳转至小节',
          keywords: `${sec.title} ${entryTitle}`.toLowerCase(),
          slug,
          anchor: sec.id,
        });
      }
    }
    return pool;
  }

  function renderHits() {
    const q = input.value.trim().toLowerCase();
    const pool = buildSearchPool();
    hits = (q ? pool.filter((item) => item.keywords.includes(q)) : pool.filter((item) => item.kind === '条目')).slice(0, 12);
    if (activeIdx >= hits.length) activeIdx = 0;
    list.setAttribute('aria-busy', String(loading));
    const status = loading ? '正在加载术语…' : incomplete ? '部分术语未能加载，请重新打开搜索重试。' : '';
    list.innerHTML = hits.length
      ? hits.map((item, idx) => `
          <li role="option" aria-selected="${idx === activeIdx}">
            <button type="button" class="cx-cmd-item${idx === activeIdx ? ' is-selected' : ''}" data-cmd-idx="${idx}">
              <span class="cx-cmd-kind">${escHtml(item.kind)}</span>
              <span class="cx-cmd-main">
                <strong>${escHtml(item.title)}</strong>
                <span>${escHtml(item.sub)}</span>
              </span>
              <kbd aria-hidden="true">↵</kbd>
            </button>
          </li>`).join('') + (status ? `<li class="cx-cmd-empty" role="status">${status}</li>` : '')
      : `<li class="cx-cmd-empty" role="status">${status || '未找到匹配的装备或术语，请换个关键词。'}</li>`;
  }

  function open(initialQuery = '', pending = null) {
    if (!modal.hidden) { input.focus(); return; }
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modal.hidden = false;
    const current = ++revision;
    loading = Boolean(pending);
    incomplete = false;
    if (pending) {
      const finish = (failed) => {
        if (current !== revision || modal.hidden) return;
        loading = false;
        incomplete = failed || getEntries().some(entry => !getArticleCache().has(entry.id));
        renderHits();
      };
      Promise.resolve(pending).then(() => finish(false), () => finish(true));
    }
    input.value = initialQuery;
    activeIdx = 0;
    renderHits();
    requestAnimationFrame(() => input.focus({ preventScroll: true }));
  }

  function close() {
    if (modal.hidden) return;
    modal.hidden = true;
    revision++;
    if (lastFocus && document.contains(lastFocus)) {
      lastFocus.focus({ preventScroll: true });
    }
    lastFocus = null;
  }

  function commit(idx) {
    const item = hits[idx];
    if (!item) return;
    close();
    onSelect(item);
  }

  input.addEventListener('input', () => { activeIdx = 0; renderHits(); });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (hits.length) { activeIdx = (activeIdx + 1) % hits.length; renderHits(); }
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (hits.length) { activeIdx = (activeIdx - 1 + hits.length) % hits.length; renderHits(); }
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      commit(activeIdx);
    }
  });
  list.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-cmd-idx]');
    if (btn) commit(Number(btn.dataset.cmdIdx));
  });
  backdrop?.addEventListener('click', close);
  closeBtn?.addEventListener('click', close);
  escStack?.register?.('cx-cmd', () => !modal.hidden, close);

  return { open, close, isOpen: () => !modal.hidden };
}
