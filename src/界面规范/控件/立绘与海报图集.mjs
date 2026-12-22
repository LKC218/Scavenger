/**
 * 129 车立绘与 2:3 兵牌海报雪碧图异步加载器及缩略元素工厂。
 */

import { createSilhouetteSvg } from '../图标与标绘.mjs';

const PORTRAIT_ATLAS_MANIFEST_URL = '/portraits/atlas/portraits-atlas.json';
const POSTER_ATLAS_MANIFEST_URL = '/portraits/posters/posters-atlas.json';

function createAtlasRuntimeState(cols, rows, cellWidth, cellHeight) {
  return {
    promise: null,
    ready: false,
    loaded: false,
    failed: false,
    version: '',
    imageUrl: '',
    cols,
    rows,
    cellWidth,
    cellHeight,
    total: 0,
    slots: new Map(),
    waiters: new Set(),
    preloadedImg: null,
  };
}

const portraitAtlasState = createAtlasRuntimeState(12, 11, 168, 126);
const posterAtlasState = createAtlasRuntimeState(12, 11, 240, 360);

/** 同步读取当前兵牌双单图集加载状态与网格元信息。 */
export function getPortraitAtlasState() {
  return {
    ready: portraitAtlasState.ready,
    loaded: portraitAtlasState.loaded,
    failed: portraitAtlasState.failed,
    total: portraitAtlasState.total,
    version: portraitAtlasState.version,
    imageUrl: portraitAtlasState.imageUrl,
    cols: portraitAtlasState.cols,
    rows: portraitAtlasState.rows,
    cellWidth: portraitAtlasState.cellWidth,
    cellHeight: portraitAtlasState.cellHeight,
    posterReady: posterAtlasState.ready,
    posterTotal: posterAtlasState.total,
    posterVersion: posterAtlasState.version,
  };
}

/** 同步读取 2:3 流派 B 军事职能海报单图集加载状态与网格元信息。 */
export function getPosterAtlasState() {
  return {
    ready: posterAtlasState.ready,
    loaded: posterAtlasState.loaded,
    failed: posterAtlasState.failed,
    total: posterAtlasState.total,
    version: posterAtlasState.version,
    imageUrl: posterAtlasState.imageUrl,
    cols: posterAtlasState.cols,
    rows: posterAtlasState.rows,
    cellWidth: posterAtlasState.cellWidth,
    cellHeight: posterAtlasState.cellHeight,
  };
}

function resolveAtlasSlotCoord(atlasState, slug, mode) {
  if (!atlasState.ready) return null;
  const slot = atlasState.slots.get(String(slug || ''));
  if (!Array.isArray(slot) || slot.length < 2) return null;
  const col = Number(slot[0]) || 0;
  const row = Number(slot[1]) || 0;
  const cols = Math.max(2, atlasState.cols || 12);
  const rows = Math.max(2, atlasState.rows || 11);
  const xPct = (col / (cols - 1)) * 100;
  const yPct = (row / (rows - 1)) * 100;
  return {
    mode,
    col,
    row,
    xPct,
    yPct,
    xCss: `${xPct.toFixed(6)}%`,
    yCss: `${yPct.toFixed(6)}%`,
  };
}

/** 计算指定载具 slug 在单张图集中的精确百分比偏移（优先 2:3 流派 B 海报，未覆盖单位回退 4:3 银白微浮雕）。 */
export function resolveVehicleSpriteStyle(slug) {
  return (
    resolveAtlasSlotCoord(posterAtlasState, slug, 'poster')
    || resolveAtlasSlotCoord(portraitAtlasState, slug, 'clay')
  );
}

function syncSpriteElement(spriteEl, stageEl, slug) {
  if (!spriteEl) return false;
  const cleanSlug = String(slug || '').trim();
  spriteEl.dataset.slug = cleanSlug;
  const pos = resolveVehicleSpriteStyle(cleanSlug);
  if (pos) {
    const isPoster = pos.mode === 'poster';
    spriteEl.style.setProperty('--sp-x', pos.xCss);
    spriteEl.style.setProperty('--sp-y', pos.yCss);
    spriteEl.classList.add('is-ready');
    spriteEl.classList.toggle('is-poster', isPoster);
    stageEl?.classList.add('has-sprite');
    stageEl?.classList.toggle('is-poster', isPoster);
    if (stageEl) stageEl.dataset.portraitMode = pos.mode;
    portraitAtlasState.waiters.delete(spriteEl);
    if (isPoster) {
      posterAtlasState.waiters.delete(spriteEl);
    } else if (!posterAtlasState.ready && !posterAtlasState.failed && cleanSlug) {
      // 海报图集尚未就绪前先以银白白模占位，海报解锁后原地瞬时升级为 2:3 海报
      posterAtlasState.waiters.add(spriteEl);
    } else {
      posterAtlasState.waiters.delete(spriteEl);
    }
    return true;
  }
  spriteEl.classList.remove('is-ready', 'is-poster');
  stageEl?.classList.remove('has-sprite', 'is-poster');
  if (stageEl) delete stageEl.dataset.portraitMode;
  if (cleanSlug) {
    if (!posterAtlasState.ready && !posterAtlasState.failed) posterAtlasState.waiters.add(spriteEl);
    if (!portraitAtlasState.ready && !portraitAtlasState.failed) portraitAtlasState.waiters.add(spriteEl);
  }
  return false;
}

function flushAtlasWaiters(atlasState) {
  for (const spriteEl of Array.from(atlasState.waiters)) {
    const stageEl = spriteEl.closest?.('.ui-veh-sprite-stage') || spriteEl.parentElement || null;
    syncSpriteElement(spriteEl, stageEl, spriteEl.dataset.slug || '');
  }
  atlasState.waiters.clear();
}

function loadSingleAtlas(manifestUrl, atlasState, { fallbackImgUrl, defaultCols, defaultRows, defaultW, defaultH, cssUrlVar, cssColsVar, cssRowsVar, readyDatasetKey }) {
  if (atlasState.promise) return atlasState.promise;
  atlasState.promise = (async () => {
    try {
      const resp = await fetch(manifestUrl, { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const manifest = await resp.json();
      const imageUrl = String(manifest?.imageUrl || fallbackImgUrl);
      const cols = Math.max(2, Number(manifest?.cols) || defaultCols);
      const rows = Math.max(2, Number(manifest?.rows) || defaultRows);
      atlasState.version = String(manifest?.version || '');
      atlasState.imageUrl = imageUrl;
      atlasState.cols = cols;
      atlasState.rows = rows;
      atlasState.cellWidth = Number(manifest?.cellWidth) || defaultW;
      atlasState.cellHeight = Number(manifest?.cellHeight) || defaultH;
      atlasState.total = Number(manifest?.total) || Object.keys(manifest?.slots || {}).length;
      atlasState.slots = new Map(Object.entries(manifest?.slots || {}));

      await new Promise((resolve, reject) => {
        const probe = new Image();
        atlasState.preloadedImg = probe;
        probe.decoding = 'async';
        probe.onload = () => {
          if (typeof probe.decode === 'function') {
            probe.decode().then(resolve, resolve);
          } else {
            resolve();
          }
        };
        probe.onerror = () => reject(new Error(`单图集纹理加载失败: ${imageUrl}`));
        probe.src = imageUrl;
      });

      const safeCssUrl = imageUrl.replace(/["\\]/g, '\\$&');
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty(cssUrlVar, `url("${safeCssUrl}")`);
      rootStyle.setProperty(cssColsVar, String(cols));
      rootStyle.setProperty(cssRowsVar, String(rows));

      atlasState.ready = true;
      atlasState.loaded = true;
      atlasState.failed = false;
      document.documentElement.dataset[readyDatasetKey] = '1';
      flushAtlasWaiters(atlasState);
    } catch {
      atlasState.failed = true;
      atlasState.ready = false;
      atlasState.waiters.clear();
    }
    return atlasState;
  })();
  return atlasState.promise;
}

let dualAtlasPromise = null;

/** 单例并行拉取并预解码双兵牌单图集（4:3 银白微浮雕 + 2:3 流派 B 军事海报），完成后原地刷新全部槽位。 */
export function ensurePortraitAtlasLoaded() {
  if (dualAtlasPromise) return dualAtlasPromise;
  const clayP = loadSingleAtlas(PORTRAIT_ATLAS_MANIFEST_URL, portraitAtlasState, {
    fallbackImgUrl: '/portraits/atlas/portraits-atlas.webp',
    defaultCols: 12,
    defaultRows: 11,
    defaultW: 168,
    defaultH: 126,
    cssUrlVar: '--ui-portrait-atlas-url',
    cssColsVar: '--ui-atlas-cols',
    cssRowsVar: '--ui-atlas-rows',
    readyDatasetKey: 'portraitAtlasReady',
  });
  const posterP = loadSingleAtlas(POSTER_ATLAS_MANIFEST_URL, posterAtlasState, {
    fallbackImgUrl: '/portraits/posters/posters-atlas.webp',
    defaultCols: 12,
    defaultRows: 11,
    defaultW: 240,
    defaultH: 360,
    cssUrlVar: '--ui-poster-atlas-url',
    cssColsVar: '--ui-poster-cols',
    cssRowsVar: '--ui-poster-rows',
    readyDatasetKey: 'posterAtlasReady',
  });
  dualAtlasPromise = Promise.all([clayP, posterP]).then(() => getPortraitAtlasState());
  return dualAtlasPromise;
}

/** 原地切换已有 .ui-veh-sprite-stage / .ui-veh-sprite 的载具槽位，零 DOM 重建。 */
export function applyVehicleSpriteSlot(el, slug) {
  if (!el) return false;
  ensurePortraitAtlasLoaded();
  const stageEl = el.classList?.contains('ui-veh-sprite-stage') ? el : el.closest?.('.ui-veh-sprite-stage') || null;
  const spriteEl = el.classList?.contains('ui-veh-sprite') ? el : stageEl?.querySelector?.('.ui-veh-sprite') || null;
  if (!spriteEl) return false;
  return syncSpriteElement(spriteEl, stageEl, slug);
}

/**
 * 创建单图集载具兵牌舞台节点（.ui-veh-sprite-stage > .ui-veh-sprite + .ui-veh-sprite-fallback）。
 * 绝不发起散图 <img> HTTP 请求；图集预解码就绪后首帧瞬出，未就绪或缺失时自动回退至兵种单源剪影。
 */
export function createVehiclePortraitEl(slug, options = {}) {
  const {
    kind = 'ifv',
    stageClass = '',
    spriteClass = '',
    fallbackClass = '',
    iconSize = 20,
    alt = '',
    fallback = true,
  } = options || {};

  ensurePortraitAtlasLoaded();

  const stage = document.createElement('span');
  stage.className = ['ui-veh-sprite-stage', stageClass].filter(Boolean).join(' ');
  if (alt) {
    stage.setAttribute('role', 'img');
    stage.setAttribute('aria-label', alt);
  } else {
    stage.setAttribute('aria-hidden', 'true');
  }

  if (fallback) {
    const fbWrap = document.createElement('span');
    fbWrap.className = ['ui-veh-sprite-fallback', fallbackClass].filter(Boolean).join(' ');
    fbWrap.append(createSilhouetteSvg(kind, { size: iconSize }));
    stage.append(fbWrap);
  }

  const slugText = String(slug || '').trim();
  if (slugText.startsWith('SP_')) {
    stage.classList.add('is-poster', 'has-sprite');
    const img = document.createElement('img');
    img.className = ['ui-veh-sprite', 'is-ready', 'is-poster', spriteClass].filter(Boolean).join(' ');
    img.src = `/public/assets/special-units/portraits/${encodeURIComponent(slugText)}.webp`;
    img.alt = alt || '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'cover';
    img.style.objectPosition = 'center';
    img.addEventListener('error', () => {
      img.remove();
      stage.classList.remove('is-poster', 'has-sprite');
    }, { once: true });
    stage.append(img);
    return stage;
  }

  const sprite = document.createElement('span');
  sprite.className = ['ui-veh-sprite', spriteClass].filter(Boolean).join(' ');
  syncSpriteElement(sprite, stage, slug);
  stage.append(sprite);

  return stage;
}
