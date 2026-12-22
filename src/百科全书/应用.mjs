/**
 * Scavenger 百科全书（/codex）前台入口（方案 B · 杂志长卷双主题）。
 *
 * - 首页：制图取景器 + 已阅进度 + 分类筛选 + 封面胶片；
 * - 条目页：电影杂志卷首、6 格首部规格带、严格三栏（左目录 + 底部兜底 Scrollspy /
 *   中正文 + 实拍↔3D滑杆 + 动态横评台 / 右双标签粘性栏：边缘旁注 Marginalia ↔ 完整要点速览）、
 *   双主题无缝切换（暗夜军刊 / 暖纸印本）、Ctrl+K 全库检索与灯箱蓝图反相。
 * - 数据只读来自 docs/武器资料库/，同时兼容 globalThis.__CODEX_OFFLINE__ 离线单文件模式。
 */
import { escHtml, estimateReadingMinutes, parseCodexMarkdown, renderCodexBody } from './正文渲染.mjs';
import {
  applyCodexTheme,
  createCommandPalette,
  findComparePair,
  loadCodexTheme,
  loadReadSlugs,
  markSlugRead,
  mountCompareSliders,
  renderCompareLab,
  renderCompareSlider,
  saveCodexTheme,
} from './检索与横评.mjs';

const OFFLINE = globalThis.__CODEX_OFFLINE__ || null;
const DOCS_PREFIX = 'docs/武器资料库/';
const DOCS_MOUNT = '/weapon-vault-docs/';
const NARROW_MQ = '(max-width: 1180px)';

const state = {
  index: null,
  theme: 'dark',
  homeCategory: '全部',
  homeSlug: '',
  articleCache: new Map(),
  compareSlugs: new Set(),
  figures: [],
  lightboxIndex: -1,
  lastLightboxFocus: null,
  articleAbort: null,
  progressRaf: 0,
  spyRaf: 0,
  spyLockId: '',
  spyLockTimer: 0,
  pendingAnchor: '',
  activeTermIdx: -1,
};

const dom = {
  main: document.getElementById('cx-main'),
  progress: document.getElementById('cx-progress'),
  progressBar: document.getElementById('cx-progress-bar'),
  searchInput: document.getElementById('cx-search-input'),
  searchResults: document.getElementById('cx-search-results'),
  themeToggle: document.getElementById('cx-theme-toggle'),
  cmdTrigger: document.getElementById('cx-cmd-trigger'),
  mobileCmd: document.getElementById('cx-mobile-cmd'),
  cmdModal: document.getElementById('cx-cmd-modal'),
  cmdBackdrop: document.getElementById('cx-cmd-backdrop'),
  cmdInput: document.getElementById('cx-cmd-input'),
  cmdList: document.getElementById('cx-cmd-list'),
  cmdClose: document.getElementById('cx-cmd-close'),
  lightbox: document.getElementById('cx-lightbox'),
  lbBackdrop: document.getElementById('cx-lb-backdrop'),
  lbStage: document.getElementById('cx-lb-stage'),
  lbImg: document.getElementById('cx-lb-img'),
  lbCaption: document.getElementById('cx-lb-caption'),
  lbCredit: document.getElementById('cx-lb-credit'),
  lbCount: document.getElementById('cx-lb-count'),
  lbPrev: document.getElementById('cx-lb-prev'),
  lbNext: document.getElementById('cx-lb-next'),
  lbClose: document.getElementById('cx-lb-close'),
};

let escStack = null;
let commandPalette = null;
let fieldTerminal;
let sheetEase = 'cubic-bezier(.18,.76,.19,1.1)';

/* ------------------------------ 数据源 ------------------------------ */

function toMountUrl(repoPath) {
  const rel = repoPath.startsWith(DOCS_PREFIX) ? repoPath.slice(DOCS_PREFIX.length) : repoPath;
  return DOCS_MOUNT + rel.split('/').map(encodeURIComponent).join('/');
}

function imageUrl(repoPath) {
  if (OFFLINE) return OFFLINE.images?.[repoPath] || '';
  return toMountUrl(repoPath);
}

async function loadText(repoPath) {
  if (OFFLINE) {
    const text = OFFLINE.texts?.[repoPath];
    if (text === undefined) throw new Error(`离线包缺少 ${repoPath}`);
    return text;
  }
  const resp = await fetch(toMountUrl(repoPath), { cache: 'no-cache' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.text();
}

async function loadJson(repoPath) {
  return JSON.parse(await loadText(repoPath));
}

function dirOf(repoPath) {
  return repoPath.slice(0, repoPath.lastIndexOf('/'));
}

let indexReady;
function codexEntries() {
  return (state.index?.entries || []).filter((e) => e.codexPath && e.codexSlug);
}

function channelForCategory(category) {
  const c = String(category || '');
  if (c.includes('空中火力') || c.includes('固定翼')) return 'plane';
  if (c.includes('装甲') || c.includes('地面')) return 'ground';
  return 'heli';
}

/* ------------------------------ 主题与路由 ------------------------------ */

function syncThemeUi() {
  const isPaper = state.theme === 'paper';
  if (!dom.themeToggle) return;
  dom.themeToggle.setAttribute('aria-pressed', String(isPaper));
  dom.themeToggle.textContent = isPaper ? '暗夜军刊' : '暖纸印本';
}

function toggleTheme() {
  const next = state.theme === 'paper' ? 'dark' : 'paper';
  state.theme = applyCodexTheme(next);
  saveCodexTheme(state.theme);
  syncThemeUi();
}

function currentSlug() {
  if (OFFLINE) return decodeURIComponent(window.location.hash.replace(/^#\/?/, ''));
  const m = window.location.pathname.match(/^\/codex\/?(.*)$/);
  return m ? decodeURIComponent(m[1].replace(/\/$/, '')) : '';
}

function hrefFor(slug) {
  if (OFFLINE) return slug ? `#/${encodeURIComponent(slug)}` : '#/';
  return slug ? `/codex/${encodeURIComponent(slug)}` : '/codex';
}

function navigate(slug, anchor = '') {
  state.pendingAnchor = anchor || '';
  if (OFFLINE) {
    const nextHash = slug ? `#/${encodeURIComponent(slug)}` : '#/';
    if (window.location.hash === nextHash) {
      renderRoute();
    } else {
      window.location.hash = nextHash;
    }
    return;
  }
  window.history.pushState(null, '', hrefFor(slug));
  renderRoute();
}

/* ------------------------------ 首页 ------------------------------ */

function renderEntryCard(entry, { readSet = new Set() } = {}) {
  const ch = channelForCategory(entry.category);
  const read = readSet.has(entry.codexSlug);
  const cls = 'cx-entry-card';
  return `
    <a class="${cls}" href="${hrefFor(entry.codexSlug)}" data-cx-link="${escHtml(entry.codexSlug)}" data-ch="${ch}">
      <span class="cx-entry-media">
        <img src="${escHtml(imageUrl(entry.coverImage))}" alt="" decoding="async" />
        <span class="cx-entry-read-badge${read ? ' is-read' : ''}">${read ? '已阅' : '未阅'}</span>
      </span>
      <span class="cx-entry-body">
        <span class="cx-entry-cat">${escHtml(entry.category)}</span>
        <strong class="cx-entry-title">${escHtml(entry.shortTitle || entry.title)}</strong>
        <span class="cx-entry-en">${escHtml(entry.englishTitle)}</span>
        <span class="cx-entry-teaser">${escHtml(entry.teaser || '')}</span>
        <span class="cx-entry-meta"><span>${escHtml(entry.origin || '')}</span><span>${escHtml(entry.era || '')}</span></span>
      </span>
    </a>`;
}

function renderHome() {
  const entries = codexEntries();
  const cats = state.index?.categories || [];
  const readSet = loadReadSlugs();
  const readCount = entries.filter((e) => readSet.has(e.codexSlug)).length;
  const visible = state.homeCategory === '全部' ? entries : entries.filter((e) => e.category === state.homeCategory);
  const chips = ['全部', ...cats].map((cat) => {
    const count = cat === '全部' ? entries.length : entries.filter((e) => e.category === cat).length;
    const active = cat === state.homeCategory;
    const empty = count === 0;
    return `<button type="button" class="cx-chip${active ? ' is-active' : ''}${empty ? ' is-empty' : ''}" data-cat="${escHtml(cat)}" aria-pressed="${active}">${escHtml(cat)}<span>${empty ? '筹备中' : count}</span></button>`;
  }).join('');

  document.title = 'Scavenger 百科全书';
  dom.progress.classList.remove('is-active');
  // 取景器沿用 YHMX 的胶片齿孔、双侧刻度与帧号，封面复用项目图集。
  const number = n => String(n).padStart(2, '0');
  dom.main.innerHTML = `
    <section class="cx-finder" aria-label="百科封面">
      <div class="cx-exposure"></div>
      <div class="cx-finder-head">
        <div><span>SCV / CODEX</span><h1>百科全书</h1></div>
        <div class="cx-chip-row" role="group" aria-label="按类别筛选">${chips}</div>
      </div>
      <div class="cx-registration" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      <div class="cx-shot" aria-live="polite" aria-atomic="true"></div>
      <div class="cx-tray">
        <span class="cx-tally">已阅 <b>${number(readCount)} / ${number(entries.length)}</b></span>
        <div class="cx-film" role="group" aria-label="选择封面，方向键切换" ${visible.length ? '' : 'hidden'}>
          ${visible.map((e,i) => `<button type="button" aria-label="${escHtml(e.shortTitle || e.title)}">
            <img src="${escHtml(imageUrl(e.coverImage))}" alt=""><small>${number(i+1)}</small>
          </button>`).join('')}
        </div>
        <a class="cx-shutter" ${visible.length ? '' : 'hidden'}>阅读</a>
      </div>
    </section>`;
  window.scrollTo(0, 0);
  const shot = dom.main.querySelector('.cx-shot');
  if (!visible.length) {
    shot.textContent = '这个类别的条目正在编写中。';
    return;
  }
  const exposure = dom.main.querySelector('.cx-exposure');
  const shutter = dom.main.querySelector('.cx-shutter');
  const film = dom.main.querySelector('.cx-film');
  const buttons = [...film.querySelectorAll('button')];
  let current = -1;
  function showFrame(index, focus = false) {
    const next = (index + visible.length) % visible.length;
    if (current === next) return;
    const first = current < 0;
    const direction = next < current ? -1 : 1;
    current = next;
    const entry = visible[current];
    state.homeSlug = entry.codexSlug;
    shutter.href = hrefFor(entry.codexSlug);
    shutter.dataset.cxLink = entry.codexSlug;
    const title = entry.shortTitle || entry.title;
    shutter.setAttribute('aria-label', '阅读 ' + title);
    const photo = buttons[current].querySelector('img').cloneNode();
    photo.style.objectPosition = entry.codexSlug === 'ch-53' ? '34% 32%' : '50% 42%';
    exposure.replaceChildren(photo);
    shot.innerHTML = `<span>${number(current+1)} / ${number(visible.length)}　${escHtml(entry.category)}　${readSet.has(entry.codexSlug) ? '已阅' : '未阅'}</span>
      <h2><a href="${shutter.getAttribute('href')}" data-cx-link="${escHtml(entry.codexSlug)}">${escHtml(title)}</a></h2>
      <p>${escHtml(entry.englishTitle)}</p>`;
    buttons.forEach((button,i) => {
      button.setAttribute('aria-pressed', String(i === current));
      button.tabIndex = i === current ? 0 : -1;
    });
    if (focus) buttons[current].focus({preventScroll:true});
    film.scrollLeft = buttons[current].offsetLeft - (film.clientWidth - buttons[current].offsetWidth)/2;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches ||
        ['reduced','esports'].includes(document.documentElement.dataset.uiMotion)) return;
    shot.getAnimations().forEach(job => job.cancel());
    const easing = 'cubic-bezier(.17,.77,.17,1)';
    if (first) {
      // 对应原站 chapters.js 里胶片、挡位、编号与快门的四拍入场。
      [film,dom.main.querySelector('.cx-tally'),shot,shutter].forEach((node,i) => {
        node.animate([{opacity:0,translate:'54px 16px'},{opacity:1,translate:'0 0'}],
          {duration:500,delay:188+32*i,easing:sheetEase,fill:'backwards'});
      });
      return;
    }
    photo.animate([{translate: direction*32+'px 0',opacity:.35},{translate:'0 0',opacity:1}],{duration:395,easing});
    shot.animate([{translate:'-14px 0',opacity:0},{translate:'0 0',opacity:1}],{duration:300,easing});
  }
  buttons.forEach((button,i) => button.onclick = () => showFrame(i));
  // 在触屏取景区横划过片，纵向手势仍交给浏览器。
  const finder = dom.main.querySelector('.cx-registration');
  let startX = null;
  finder.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    startX = e.clientX;
    finder.setPointerCapture(e.pointerId);
  };
  finder.onpointercancel = () => { startX = null; };
  finder.onpointerup = e => {
    if (startX === null || !e.isPrimary) return;
    const dx = e.clientX - startX;
    startX = null;
    if (Math.abs(dx) > 36) showFrame(current - Math.sign(dx));
  };
  film.onkeydown = e => {
    const index = {ArrowLeft:current-1,ArrowRight:current+1,Home:0,End:visible.length-1}[e.key];
    if (index === undefined) return;
    e.preventDefault();
    showFrame(index,true);
  };
  let lastWheel = -Infinity;
  film.addEventListener('wheel', e => {
    if (e.ctrlKey || e.metaKey || visible.length < 2) return;
    e.preventDefault();
    const now = performance.now();
    if (now - lastWheel < 240) return;
    lastWheel = now;
    showFrame(current + Math.sign(Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX));
  }, {passive:false});
  showFrame(Math.max(0,visible.findIndex(e => e.codexSlug === state.homeSlug)));
}

/* ------------------------------ 条目加载与侧栏 ------------------------------ */

async function loadArticle(entry) {
  if (state.articleCache.has(entry.id)) return state.articleCache.get(entry.id);
  const [md, gallery] = await Promise.all([
    loadText(entry.codexPath),
    loadJson(entry.galleryManifestPath).catch(() => ({ items: [] })),
  ]);
  const doc = parseCodexMarkdown(md);
  const galleryItems = Array.isArray(gallery.items) ? gallery.items : [];
  const galleryByFile = new Map(galleryItems.map((it) => [it.file, it]));
  const bundle = { entry, doc, galleryItems, galleryByFile, minutes: estimateReadingMinutes(doc) };
  state.articleCache.set(entry.id, bundle);
  return bundle;
}

async function preloadRemainingArticles(currentEntryId) {
  const pending = codexEntries().filter((e) => e.id !== currentEntryId && !state.articleCache.has(e.id));
  if (!pending.length) return false;
  await Promise.all(pending.map((e) => loadArticle(e).catch(() => null)));
  return true;
}

function buildCredit(meta) {
  if (!meta) return '';
  const author = String(meta.author || '').replace(/\s+/g, ' ').trim();
  const shortAuthor = author.length > 64 ? `${author.slice(0, 62)}…` : author;
  return [shortAuthor, meta.license].filter(Boolean).join(' · ');
}

function renderSideRail(entry, doc, body) {
  const matched = body.matchedTerms || [];
  const unmatched = body.unmatchedTerms || [];
  const hasTerms = matched.length > 0 || unmatched.length > 0;
  const defaultTab = matched.length ? 'marginalia' : 'facts';

  const marginaliaCards = matched.length
    ? `<div class="cx-margin-list">${matched.map((t) => `
        <button type="button" class="cx-margin-card" data-term-idx="${t.index}" data-term="${escHtml(t.term)}">
          <div class="cx-margin-tag">MARGINALIA #${String(t.index).padStart(2, '0')}</div>
          <strong>${escHtml(t.term)}</strong>
          <p>${escHtml(t.desc)}</p>
        </button>`).join('')}</div>`
    : '<p class="cx-empty">以下为核心术语全表（本卷默认先展示要点速览）：</p>';

  const extraGlossary = unmatched.length
    ? `<details class="cx-margin-extra"${matched.length ? '' : ' open'}><summary>${matched.length ? `扩展术语表（${unmatched.length} 条）` : `本卷术语词典（${unmatched.length} 条）`}</summary><dl>${unmatched.map((g) => `<dt>${escHtml(g.term)}</dt><dd>${escHtml(g.desc)}</dd>`).join('')}</dl></details>`
    : '';

  const factRows = doc.facts.map((f) => `
    <div class="cx-fact-row">
      <dt>${escHtml(f.label)}</dt>
      <dd><strong>${escHtml(f.value)}</strong>${f.note ? `<span>${escHtml(f.note)}</span>` : ''}</dd>
    </div>`).join('');

  const unit = (entry.scavengerUnitIds || [])[0];
  const action = unit && !OFFLINE
    ? `<a class="ui-btn ui-btn--sm ui-btn--primary cx-facts-action" href="/armory?unit=${encodeURIComponent(unit)}">在武器库查看 3D 模型</a>`
    : '';

  return `
    <aside class="cx-side-card" aria-label="阅读伴侣与核心参数">
      <div class="cx-side-tabs" role="tablist">
        <button type="button" class="cx-side-tab${defaultTab === 'marginalia' ? ' is-active' : ''}" role="tab" aria-selected="${defaultTab === 'marginalia'}" data-cx-tab="marginalia">术语注释 (${hasTerms ? doc.glossary.length : 0})</button>
        <button type="button" class="cx-side-tab${defaultTab === 'facts' ? ' is-active' : ''}" role="tab" aria-selected="${defaultTab === 'facts'}" data-cx-tab="facts">要点速览 (${doc.facts.length})</button>
      </div>
      <div class="cx-facts-body-wrap">
        <div class="cx-facts-body">
          <div class="cx-side-pane" data-cx-pane="marginalia" role="tabpanel"${defaultTab === 'marginalia' ? '' : ' hidden'}>
            ${marginaliaCards}
            ${extraGlossary}
          </div>
          <div class="cx-side-pane" data-cx-pane="facts" role="tabpanel"${defaultTab === 'facts' ? '' : ' hidden'}>
            <dl class="cx-facts-dl">${factRows}</dl>
          </div>
        </div>
      </div>
      ${action ? `<div class="cx-facts-foot">${action}</div>` : ''}
    </aside>`;
}

function renderFactsStrip(doc) {
  const headFacts = (doc.facts || []).slice(0, 6);
  if (!headFacts.length) return '';
  return `<section class="cx-facts-strip" aria-label="核心规格摘要">${headFacts.map((f) => `
    <div class="cx-fact-cell">
      <span>${escHtml(f.label)}</span>
      <strong>${escHtml(f.value)}</strong>
    </div>`).join('')}</section>`;
}

function ensureCompareDefaults(currentSlugValue) {
  const allSlugs = codexEntries().map((e) => e.codexSlug);
  const valid = new Set([...state.compareSlugs].filter((s) => allSlugs.includes(s)));
  if (!valid.size) {
    if (allSlugs.includes(currentSlugValue)) valid.add(currentSlugValue);
    for (const s of allSlugs) {
      if (valid.size >= Math.min(3, allSlugs.length)) break;
      valid.add(s);
    }
  } else if (allSlugs.includes(currentSlugValue)) {
    valid.add(currentSlugValue);
  }
  state.compareSlugs = valid;
}

/* ------------------------------ 条目页渲染 ------------------------------ */

function renderArticle(bundle) {
  const { entry, doc, galleryItems, galleryByFile, minutes } = bundle;
  markSlugRead(entry.codexSlug);
  ensureCompareDefaults(entry.codexSlug);
  state.activeTermIdx = -1;

  const entryDir = dirOf(entry.codexPath);
  const resolveImage = (rel) => {
    const clean = rel.replace(/^\.\//, '');
    const repoPath = `${entryDir}/${clean}`;
    const file = clean.split('/').pop();
    const meta = galleryByFile.get(file);
    const url = imageUrl(repoPath);
    if (!url) return null;
    return {
      url,
      credit: buildCredit(meta),
      width: meta?.width,
      height: meta?.height,
      sourcePageUrl: meta?.sourcePageUrl || '',
      isBlueprint: meta?.bucket === '三视图与线图',
    };
  };

  const comparePair = findComparePair(galleryItems, entryDir, imageUrl);
  const compareHtml = renderCompareSlider(comparePair);
  const body = renderCodexBody(doc, { resolveImage, offline: Boolean(OFFLINE), compareHtml });

  const coverUrl = imageUrl(entry.coverImage);
  const figures = [...body.figures];
  if (coverUrl && !figures.some((f) => f.url === coverUrl)) {
    const coverFile = entry.coverImage.split('/').pop();
    const coverMeta = galleryByFile.get(coverFile);
    figures.unshift({
      url: coverUrl,
      credit: buildCredit(coverMeta),
      width: coverMeta?.width,
      height: coverMeta?.height,
      sourcePageUrl: coverMeta?.sourcePageUrl || '',
      isBlueprint: coverMeta?.bucket === '三视图与线图',
      caption: coverMeta?.caption || doc.title || entry.title,
    });
  }
  state.figures = figures;

  const allEntries = codexEntries();
  const issueIdx = Math.max(0, allEntries.findIndex((e) => e.id === entry.id));
  const issueNo = String(issueIdx + 1).padStart(2, '0');
  const prevEntry = issueIdx > 0 ? allEntries[issueIdx - 1] : null;
  const nextEntry = issueIdx + 1 < allEntries.length ? allEntries[issueIdx + 1] : null;
  const usedImages = figures.filter((f, idx, arr) => arr.findIndex((x) => x.url === f.url) === idx);

  const labHtml = renderCompareLab(allEntries, state.articleCache, state.compareSlugs, entry.codexSlug, hrefFor);

  const glossary = doc.glossary.length ? `
    <section class="cx-glossary" aria-labelledby="cx-glossary-h">
      <h2 id="cx-glossary-h" class="cx-minor-h">术语表</h2>
      <dl>${doc.glossary.map((g) => `<div><dt>${escHtml(g.term)}</dt><dd>${escHtml(g.desc)}</dd></div>`).join('')}</dl>
    </section>` : '';

  const refs = `
    <details class="cx-refs">
      <summary>参考来源与图片版权<span>${doc.footnotes.length} 条来源 · ${usedImages.length} 张图片</span></summary>
      ${doc.footnotes.length ? `<h3>参考来源</h3><ol class="cx-fn-list">${doc.footnotes.map((f) => `
        <li id="cx-fn-${escHtml(f.id)}">${escHtml(f.text)}${f.url ? ` <a href="${escHtml(f.url)}" target="_blank" rel="noopener">链接</a>` : ''}</li>`).join('')}</ol>` : ''}
      <h3>图片版权</h3>
      <ol class="cx-credit-list">${usedImages.map((f) => `<li>${escHtml(f.caption)}<span>${escHtml(f.credit || '项目自制')}</span>${f.sourcePageUrl ? ` <a href="${escHtml(f.sourcePageUrl)}" target="_blank" rel="noopener">出处</a>` : ''}</li>`).join('')}</ol>
      ${OFFLINE ? '' : `<p class="cx-refs-dev">完整参数、公开手册 PDF 与考据资料见 <a href="/dev/weapon-vault?id=${encodeURIComponent(entry.id)}">研究档案</a>（研发资料）。</p>`}
    </details>`;

  const pager = (prevEntry || nextEntry) ? `
    <nav class="cx-pager" aria-label="相邻档案翻页">
      ${prevEntry
        ? `<a class="cx-pager-card cx-pager-card--prev" href="${hrefFor(prevEntry.codexSlug)}" data-cx-link="${escHtml(prevEntry.codexSlug)}"><span>← 上一篇</span><strong>${escHtml(prevEntry.shortTitle || prevEntry.title)}</strong></a>`
        : '<div></div>'}
      ${nextEntry
        ? `<a class="cx-pager-card cx-pager-card--next" href="${hrefFor(nextEntry.codexSlug)}" data-cx-link="${escHtml(nextEntry.codexSlug)}"><span>下一篇 →</span><strong>${escHtml(nextEntry.shortTitle || nextEntry.title)}</strong></a>`
        : '<div></div>'}
    </nav>` : '';

  const readSet = loadReadSlugs();
  const others = allEntries.filter((e) => e.id !== entry.id).slice(0, 3);
  const related = others.length ? `
    <section class="cx-related" aria-labelledby="cx-related-h">
      <h2 id="cx-related-h" class="cx-minor-h">继续阅读</h2>
      <div class="cx-entry-grid cx-entry-grid--compact">${others.map((e) => renderEntryCard(e, { readSet })).join('')}</div>
    </section>` : '';

  document.title = `${entry.shortTitle || entry.title} · Scavenger 百科全书`;
  dom.main.innerHTML = `
    <header class="cx-hero">
      <img class="cx-hero-bg" src="${escHtml(coverUrl)}" alt="" decoding="async" />
      <div class="cx-hero-scrim" aria-hidden="true"></div>
      <div class="cx-hero-inner">
        <nav class="cx-crumbs" aria-label="当前位置">
          <a href="${hrefFor('')}" data-cx-link="">百科全书</a><span aria-hidden="true">›</span>
          <span>${escHtml(entry.category)}</span><span aria-hidden="true">›</span>
          <span aria-current="page">${escHtml(entry.shortTitle || entry.title)}</span>
        </nav>
        <div class="cx-hero-issue"><span class="cx-issue-dot" aria-hidden="true"></span>ISSUE NO. ${issueNo} // ${escHtml(entry.category)}</div>
        <h1>${escHtml(doc.title || entry.title)}</h1>
        <p class="cx-hero-en">${escHtml(entry.englishTitle)}</p>
        ${doc.lead ? `<p class="cx-hero-lead">${escHtml(doc.lead)}</p>` : ''}
        <div class="cx-hero-foot">
          <div class="cx-hero-meta">
            <span>${escHtml(entry.origin || '')}</span>
            <span>${escHtml(entry.era || '')}</span>
            <span>阅读约 ${minutes} 分钟</span>
            <span>${usedImages.length} 张图档</span>
          </div>
          <button type="button" class="ui-btn ui-btn--sm" data-hero-open>放大查看封面图</button>
        </div>
      </div>
    </header>
    <div class="cx-container">
      <div class="cx-article-grid">
        <details class="cx-toc" id="cx-toc" open>
          <summary>目录</summary>
          <span class="cx-toc-title" aria-hidden="true">本文目录</span>
          <ol id="cx-toc-list"></ol>
        </details>
        <div class="cx-facts-rail">${renderSideRail(entry, doc, body)}</div>
        <article class="cx-article" id="cx-article">
          ${renderFactsStrip(doc)}
          ${body.sectionsHtml}
          <div id="cx-lab-host">${labHtml}</div>
          ${glossary}
          ${refs}
        </article>
      </div>
      ${pager}
      ${related}
    </div>`;

  if (window.matchMedia(NARROW_MQ).matches) document.getElementById('cx-toc')?.removeAttribute('open');
  bindArticle(entry);
  window.scrollTo(0, 0);
  updateProgress();
  applyPendingAnchor();
}

/* ------------------------------ 目录同步与双向交互 ------------------------------ */

function syncFactsScrollHint(factsBody, factsWrap) {
  if (!factsBody || !factsWrap) return;
  const maxScroll = Math.max(0, factsBody.scrollHeight - factsBody.clientHeight);
  const scrollable = maxScroll > 2;
  factsWrap.classList.toggle('is-scrollable', scrollable);
  factsWrap.classList.toggle('has-more-top', scrollable && factsBody.scrollTop > 4);
  factsWrap.classList.toggle('has-more-bottom', scrollable && factsBody.scrollTop < maxScroll - 4);
  if (scrollable) factsBody.setAttribute('tabindex', '0');
  else factsBody.removeAttribute('tabindex');
}

function syncArticleOutline(signal) {
  const tocList = document.getElementById('cx-toc-list');
  const article = document.getElementById('cx-article');
  if (!tocList || !article) return { spyEls: [], tocLinks: new Map() };

  const spyEls = Array.from(article.querySelectorAll('[data-cx-spy]'));
  tocList.innerHTML = spyEls.map((el, idx) => {
    const h2 = el.querySelector('h2');
    let title = '';
    if (h2) {
      const clone = h2.cloneNode(true);
      clone.querySelectorAll('.cx-sec-num').forEach((n) => n.remove());
      title = clone.textContent.trim();
    }
    const id = el.dataset.cxSpy || el.id;
    return `<li><a href="#${escHtml(id)}" data-toc="${escHtml(id)}"><span>${String(idx + 1).padStart(2, '0')}</span>${escHtml(title || id)}</a></li>`;
  }).join('');

  const tocLinks = new Map(Array.from(tocList.querySelectorAll('[data-toc]')).map((a) => [a.dataset.toc, a]));
  tocLinks.forEach((a) => {
    a.addEventListener('click', (ev) => {
      ev.preventDefault();
      const targetId = a.dataset.toc;
      const target = document.getElementById(targetId);
      if (!target) return;
      state.spyLockId = targetId;
      clearTimeout(state.spyLockTimer);
      state.spyLockTimer = window.setTimeout(() => { state.spyLockId = ''; }, 750);
      for (const [id, link] of tocLinks) link.classList.toggle('is-active', id === targetId);
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (window.matchMedia(NARROW_MQ).matches) document.getElementById('cx-toc')?.removeAttribute('open');
    }, { signal });
  });

  return { spyEls, tocLinks };
}

function scrollInsidePanel(panel, target) {
  if (!panel || !target) return;
  const panelRect = panel.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const nextTop = panel.scrollTop + (targetRect.top - panelRect.top) - (panel.clientHeight - target.offsetHeight) / 2;
  panel.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
}

function activateSideTab(tabName) {
  const rail = dom.main.querySelector('.cx-side-card');
  if (!rail) return;
  rail.querySelectorAll('[data-cx-tab]').forEach((btn) => {
    const active = btn.dataset.cxTab === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  rail.querySelectorAll('[data-cx-pane]').forEach((pane) => {
    pane.hidden = pane.dataset.cxPane !== tabName;
  });
  const factsBody = rail.querySelector('.cx-facts-body');
  const factsWrap = rail.querySelector('.cx-facts-body-wrap');
  requestAnimationFrame(() => syncFactsScrollHint(factsBody, factsWrap));
}

function highlightTerm(termIdx, { scrollArticle = false, scrollRail = false } = {}) {
  state.activeTermIdx = termIdx;
  dom.main.querySelectorAll('.cx-term[data-term-idx]').forEach((el) => {
    el.classList.toggle('is-active', Number(el.dataset.termIdx) === termIdx);
  });
  dom.main.querySelectorAll('.cx-margin-card[data-term-idx]').forEach((card) => {
    card.classList.toggle('is-active', Number(card.dataset.termIdx) === termIdx);
  });
  if (scrollRail) {
    activateSideTab('marginalia');
    const factsBody = dom.main.querySelector('.cx-facts-body');
    const card = dom.main.querySelector(`.cx-margin-card[data-term-idx="${termIdx}"]`);
    if (card) requestAnimationFrame(() => scrollInsidePanel(factsBody, card));
  }
  if (scrollArticle) {
    const inlineTerm = dom.main.querySelector(`.cx-term[data-term-idx="${termIdx}"]`);
    inlineTerm?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function applyPendingAnchor() {
  const anchor = state.pendingAnchor;
  state.pendingAnchor = '';
  if (!anchor) return;
  requestAnimationFrame(() => {
    if (anchor.startsWith('term:')) {
      const termName = anchor.slice(5);
      const target = Array.from(dom.main.querySelectorAll('.cx-term[data-term]')).find((el) => el.dataset.term === termName);
      if (target) {
        highlightTerm(Number(target.dataset.termIdx), { scrollArticle: true, scrollRail: true });
        return;
      }
      const card = Array.from(dom.main.querySelectorAll('.cx-margin-card[data-term]')).find((el) => el.dataset.term === termName);
      if (card) highlightTerm(Number(card.dataset.termIdx), { scrollRail: true });
      return;
    }
    const secEl = document.getElementById(anchor);
    if (secEl) secEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function bindArticle(entry) {
  state.articleAbort?.abort();
  state.articleAbort = new AbortController();
  const { signal } = state.articleAbort;

  const factsBody = dom.main.querySelector('.cx-facts-body');
  const factsWrap = dom.main.querySelector('.cx-facts-body-wrap');
  const updateFactsHint = () => syncFactsScrollHint(factsBody, factsWrap);
  if (factsBody && factsWrap) {
    updateFactsHint();
    requestAnimationFrame(updateFactsHint);
    factsBody.addEventListener('scroll', updateFactsHint, { passive: true, signal });
    window.addEventListener('resize', updateFactsHint, { passive: true, signal });
  }

  dom.main.querySelectorAll('[data-cx-tab]').forEach((btn) => {
    btn.addEventListener('click', () => activateSideTab(btn.dataset.cxTab), { signal });
  });

  dom.main.querySelectorAll('.cx-term[data-term-idx]').forEach((termEl) => {
    const trigger = () => highlightTerm(Number(termEl.dataset.termIdx), { scrollRail: true });
    termEl.addEventListener('click', trigger, { signal });
    termEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); trigger(); }
    }, { signal });
  });

  dom.main.querySelectorAll('.cx-margin-card[data-term-idx]').forEach((card) => {
    card.addEventListener('click', () => {
      highlightTerm(Number(card.dataset.termIdx), { scrollArticle: true });
    }, { signal });
  });

  const heroBtn = dom.main.querySelector('[data-hero-open]');
  if (heroBtn) {
    heroBtn.addEventListener('click', () => {
      const heroBg = dom.main.querySelector('.cx-hero-bg');
      const idx = state.figures.findIndex((f) => f.url === heroBg?.getAttribute('src'));
      openLightbox(idx >= 0 ? idx : 0);
    }, { signal });
  }

  dom.main.querySelectorAll('.cx-fn-ref a').forEach((a) => {
    a.addEventListener('click', (ev) => {
      const refs = dom.main.querySelector('.cx-refs');
      if (refs && !refs.open) refs.open = true;
      const targetId = a.getAttribute('href')?.slice(1);
      const targetEl = targetId ? document.getElementById(targetId) : null;
      if (targetEl) {
        ev.preventDefault();
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, { signal });
  });

  mountCompareSliders(dom.main, signal);

  let outline = syncArticleOutline(signal);
  const refreshScrollSpy = () => {
    state.spyRaf = 0;
    const { spyEls, tocLinks } = outline;
    if (!spyEls.length || !tocLinks.size) return;
    let activeId = state.spyLockId;
    if (!activeId) {
      const docEl = document.documentElement;
      const atBottom = window.innerHeight + window.scrollY >= docEl.scrollHeight - 28;
      if (atBottom) {
        activeId = spyEls[spyEls.length - 1].dataset.cxSpy || spyEls[spyEls.length - 1].id;
      } else {
        activeId = spyEls[0].dataset.cxSpy || spyEls[0].id;
        for (const el of spyEls) {
          if (el.getBoundingClientRect().top <= 128) {
            activeId = el.dataset.cxSpy || el.id;
          }
        }
      }
    }
    for (const [id, a] of tocLinks) a.classList.toggle('is-active', id === activeId);
  };
  refreshScrollSpy();
  window.addEventListener('scroll', () => {
    if (!state.spyRaf) state.spyRaf = requestAnimationFrame(refreshScrollSpy);
  }, { passive: true, signal });

  const labHost = document.getElementById('cx-lab-host');
  const rerenderLab = () => {
    if (!labHost) return;
    labHost.innerHTML = renderCompareLab(codexEntries(), state.articleCache, state.compareSlugs, entry.codexSlug, hrefFor);
    outline = syncArticleOutline(signal);
    refreshScrollSpy();
  };

  if (labHost) {
    labHost.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-cx-cmp]');
      if (!btn) return;
      const slug = btn.dataset.cxCmp;
      if (state.compareSlugs.has(slug)) {
        if (state.compareSlugs.size <= 1) return;
        state.compareSlugs.delete(slug);
      } else {
        state.compareSlugs.add(slug);
      }
      rerenderLab();
    }, { signal });
  }

  preloadRemainingArticles(entry.id).then((loadedAny) => {
    if (loadedAny && !signal.aborted && currentSlug() === entry.codexSlug) {
      rerenderLab();
    }
  });

  dom.progress.classList.add('is-active');
}

function updateProgress() {
  state.progressRaf = 0;
  const article = document.getElementById('cx-article');
  if (!article) return;
  const rect = article.getBoundingClientRect();
  const total = Math.max(1, rect.height - window.innerHeight * 0.6);
  const ratio = Math.min(1, Math.max(0, (-rect.top + 96) / total));
  dom.progressBar.style.width = `${(ratio * 100).toFixed(1)}%`;
}

/* ------------------------------ 灯箱 ------------------------------ */

function openLightbox(index) {
  if (!state.figures.length) return;
  state.lastLightboxFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  state.lightboxIndex = Math.max(0, Math.min(index, state.figures.length - 1));
  updateLightbox();
  dom.lightbox.hidden = false;
  dom.lbClose.focus({ preventScroll: true });
}

function closeLightbox() {
  if (dom.lightbox.hidden) return;
  dom.lightbox.hidden = true;
  if (state.lastLightboxFocus && document.contains(state.lastLightboxFocus)) {
    state.lastLightboxFocus.focus({ preventScroll: true });
  }
  state.lastLightboxFocus = null;
}

function stepLightbox(delta) {
  const n = state.figures.length;
  if (!n) return;
  state.lightboxIndex = (state.lightboxIndex + delta + n) % n;
  updateLightbox();
}

function updateLightbox() {
  const fig = state.figures[state.lightboxIndex];
  if (!fig) return;
  dom.lbStage?.classList.toggle('is-blueprint', Boolean(fig.isBlueprint));
  dom.lbImg.src = fig.url;
  dom.lbImg.alt = fig.caption;
  dom.lbCaption.textContent = fig.caption;
  dom.lbCredit.textContent = fig.credit ? `图片：${fig.credit}` : '';
  dom.lbCount.textContent = `${state.lightboxIndex + 1} / ${state.figures.length}`;
}

/* ------------------------------ 搜索 ------------------------------ */

function closeSearch() {
  dom.searchResults.hidden = true;
  dom.searchInput.setAttribute('aria-expanded', 'false');
}

function searchMatches(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return codexEntries().filter((e) => [e.shortTitle, e.title, e.englishTitle, e.category, e.teaser, ...(e.tags || [])]
    .join(' ').toLowerCase().includes(q)).slice(0, 6);
}

function renderSearch() {
  const hits = searchMatches(dom.searchInput.value);
  if (!dom.searchInput.value.trim()) { closeSearch(); return; }
  dom.searchResults.innerHTML = hits.length
    ? hits.map((e) => `
        <li role="option"><a href="${hrefFor(e.codexSlug)}" data-cx-link="${escHtml(e.codexSlug)}">
          <strong>${escHtml(e.shortTitle || e.title)}</strong><span>${escHtml(e.category)}</span>
        </a></li>`).join('')
    : '<li class="cx-search-empty">没有找到相关条目</li>';
  dom.searchResults.hidden = false;
  dom.searchInput.setAttribute('aria-expanded', 'true');
}

/* ------------------------------ 主流程 ------------------------------ */

async function renderRoute() {
  closeSearch();
  closeLightbox();
  commandPalette?.close?.();
  clearTimeout(state.spyLockTimer);
  state.spyLockId = '';
  state.articleAbort?.abort();
  state.articleAbort = null;
  const slug = currentSlug();
  if (!slug) { renderHome(); return; }
  const entry = codexEntries().find((e) => e.codexSlug === slug);
  if (!entry) {
    dom.progress.classList.remove('is-active');
    dom.main.innerHTML = `<div class="cx-loading">没有找到这个条目。<a href="${hrefFor('')}" data-cx-link="">返回百科首页</a></div>`;
    return;
  }
  dom.main.innerHTML = '<div class="cx-loading">正在加载条目…</div>';
  try {
    const bundle = await loadArticle(entry);
    if (currentSlug() === slug) renderArticle(bundle);
  } catch (err) {
    if (currentSlug() !== slug) return;
    dom.main.innerHTML = `<div class="cx-loading">条目加载失败：${escHtml(err.message)}</div>`;
  }
}

function bindGlobal() {
  document.addEventListener('click', (ev) => {
    const link = ev.target.closest('a[data-cx-link]');
    if (link && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
      ev.preventDefault();
      dom.searchInput.value = '';
      navigate(link.dataset.cxLink);
      return;
    }
    const chip = ev.target.closest('.cx-chip[data-cat]');
    if (chip) {
      state.homeCategory = chip.dataset.cat;
      renderHome();
      dom.main.querySelector('.cx-chip.is-active')?.focus({preventScroll:true});
      return;
    }
    const fig = ev.target.closest('[data-figure-index]');
    if (fig) openLightbox(Number(fig.dataset.figureIndex));
  });

  dom.themeToggle?.addEventListener('click', toggleTheme);
  dom.searchInput.addEventListener('input', renderSearch);
  dom.searchInput.addEventListener('focus', renderSearch);
  dom.searchInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      const first = searchMatches(dom.searchInput.value)[0];
      if (first) { dom.searchInput.value = ''; dom.searchInput.blur(); navigate(first.codexSlug); }
    }
  });
  document.addEventListener('pointerdown', (ev) => {
    if (!ev.target.closest('#cx-search')) closeSearch();
  });

  dom.lbClose.addEventListener('click', closeLightbox);
  dom.lbBackdrop.addEventListener('click', closeLightbox);
  dom.lbPrev.addEventListener('click', () => stepLightbox(-1));
  dom.lbNext.addEventListener('click', () => stepLightbox(1));

  escStack?.register('cx-search', () => !dom.searchResults.hidden, closeSearch);

  commandPalette = createCommandPalette({
    modal: dom.cmdModal,
    backdrop: dom.cmdBackdrop,
    input: dom.cmdInput,
    list: dom.cmdList,
    closeBtn: dom.cmdClose,
    getEntries: codexEntries,
    getArticleCache: () => state.articleCache,
    escStack,
    onSelect: (item) => {
      if (item.slug !== currentSlug()) {
        navigate(item.slug, item.anchor);
      } else if (item.anchor) {
        state.pendingAnchor = item.anchor;
        applyPendingAnchor();
      }
    },
  });

  escStack?.register('cx-lightbox', () => !dom.lightbox.hidden, closeLightbox);

  const openCmd = () => {
    closeSearch();
    closeLightbox();
    commandPalette?.open(dom.searchInput.value || '', indexReady.then(() => preloadRemainingArticles('')));
  };
  dom.cmdTrigger?.addEventListener('click', openCmd);
  dom.mobileCmd?.addEventListener('click', openCmd);

  const closeTopmost = () => {
    if (!dom.lightbox.hidden) { closeLightbox(); return true; }
    if (commandPalette?.isOpen?.()) { commandPalette.close(); return true; }
    if (!dom.searchResults.hidden) { closeSearch(); return true; }
    return false;
  };

  window.addEventListener('keydown', (ev) => {
    if (fieldTerminal?.isOpen()) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      if (commandPalette?.isOpen?.()) commandPalette.close();
      else openCmd();
      return;
    }
    if (ev.key === 'Escape') {
      if (escStack ? escStack.handleKeydown(ev) : closeTopmost()) return;
    }
    if (dom.lightbox.hidden) return;
    if (ev.key === 'ArrowLeft') stepLightbox(-1);
    else if (ev.key === 'ArrowRight') stepLightbox(1);
  });

  window.addEventListener('scroll', () => {
    if (!state.progressRaf) state.progressRaf = requestAnimationFrame(updateProgress);
  }, { passive: true });
  window.addEventListener(OFFLINE ? 'hashchange' : 'popstate', renderRoute);
}

// 离线图鉴不请求站内样式，也不创建跨页入口。
async function mountOnlineNavigation() {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/ui/制图终端/表盘.css';
  const ready = new Promise((resolve,reject) => { css.onload = resolve; css.onerror = reject; });
  document.head.append(css);
  const [{installFieldTerminal}] = await Promise.all([import('/ui/制图终端/入口.mjs'),ready]);
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'ui-field-trigger';
  trigger.setAttribute('aria-haspopup','dialog');
  trigger.setAttribute('aria-label','机械导航');
  trigger.setAttribute('aria-keyshortcuts','T N');
  trigger.title = '单击打开转盘 (T) · 长按或拖动快速导航 (N)';
  trigger.innerHTML = '<span aria-hidden="true"></span>';
  document.querySelector('.cx-topbar-right').prepend(trigger);
  fieldTerminal = installFieldTerminal({
    blocked: () => !dom.lightbox.hidden || !dom.cmdModal.hidden || !dom.searchResults.hidden || !!document.querySelector('.devp-root'),
  });
}

async function init() {
  state.theme = applyCodexTheme(loadCodexTheme());
  syncThemeUi();

  if (!OFFLINE) {
    mountOnlineNavigation().catch(err => console.warn('[百科全书] 机械导航不可用',err));
    try {
      const ui = await import('/ui/交互控件.mjs');
      const prefs = ui.loadUiPrefs();
      ui.createUiMotionController(document.documentElement, { defaultLevel: prefs.motionLevel || 'spring' });
      ui.createUiGlassController(document.documentElement, { defaultMode: prefs.uiGlass || 'glass' });
      escStack = ui.createEscStack();
      const [{ mountDevPanelEntry }, { settle }] = await Promise.all([
        import('/src/调试面板/引导入口.mjs'), import('/ui/制图终端/kinetics.mjs'),
      ]);
      sheetEase = settle;
      const panel = mountDevPanelEntry({route:'codex',routeKind:'shell',escStack,topbarHost:document.querySelector('.cx-topbar-right')});
      panel.registerTab({
        id:'codex-film', title:'百科取景器', routes:['codex'], lifecycle:'persistent', order:13,
        render() {
          const el = document.createElement('pre');
          el.textContent = [
            '百科取景器  /  V005', '', '分类  ' + state.homeCategory, '主题  ' + state.theme,
            '当前档案  ' + (currentSlug() || dom.main.querySelector('.cx-shutter')?.dataset.cxLink || '无'),
            '封面数  ' + dom.main.querySelectorAll('.cx-film button').length,
            '', '胶片上滚轮或方向键切换', '点击阅读打开条目，Ctrl + K 搜索',
          ].join('\n');
          return {el};
        },
      });
    } catch (err) {
      console.warn('[百科全书] 共享交互控件加载失败，使用基础 ESC 处理', err);
    }
  } else {
    document.documentElement.classList.add('cx-offline');
  }
  indexReady = OFFLINE ? Promise.resolve(OFFLINE.index) : loadJson(`${DOCS_PREFIX}索引.json`);
  bindGlobal();
  try {
    state.index = await indexReady;
  } catch (err) {
    dom.main.innerHTML = `<div class="cx-loading">百科目录加载失败，请刷新页面重试。</div>`;
    return;
  }
  await renderRoute();
}

init();
