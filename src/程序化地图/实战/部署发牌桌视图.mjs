// 全屏部署发牌桌目录、网格度量与详情侧栏（SCAV-119 拆解自 预览入口.html）
import {
  normalizeDeployCategoryKey,
  resolveDeployCategory,
  readStoredRosterSlugs,
} from '/src/程序化地图/场景运行.mjs';
import {
  attachPointerSpotlight,
  createVehiclePortraitEl,
  enhanceSegmentedFlip,
  loadUiPrefs,
  renderVehicleDetailCard,
  resolveCardWeightProfile,
  wrapCardForDeployFlipEntrance,
  runDeployCardsFlipEntrance,
  runDeployInspectPaneMotion,
} from '/ui/交互控件.mjs';
import { deriveVehicleDetailSpec } from '/src/程序化地图/数值基底与倍率规范.mjs';
import { evaluateAirdropCargoManifest } from '/src/程序化地图/运输机空投.mjs';
export function registerDeployTableModule(rt) {
  const {
    DEPLOY_ROLE_TAG_MAP,
    combatSystem,
    deployDrawerEl,
    deployFilterState,
    deployInspectPaneEl,
    deployPerfDiag,
    deployPickBannerEl,
    fixedWingBase,
    host,
    hudGridEl,
    inFlightDealByCat,
    motionCtrl,
    pendingNewDealSlugs,
    state,
  } = rt;
  const applyCardEconomyState = (...args) => rt.fn.applyCardEconomyState(...args);
  const activateRailCard = (...args) => rt.fn.activateRailCard?.(...args);
  const bindRailCardGesture = (...args) => rt.fn.bindRailCardGesture?.(...args);
  const bindUpperCardSpringDrag = (...args) => rt.fn.bindUpperCardSpringDrag(...args);
  const enterDeployPickFlow = (...args) => rt.fn.enterDeployPickFlow(...args);
  const getActiveHeroUnits = (...args) => rt.fn.getActiveHeroUnits(...args);
  const pulseTopbarEconomyShortage = (...args) => rt.fn.pulseTopbarEconomyShortage(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const renderCardDeck = (...args) => rt.fn.renderCardDeck(...args);
  const resolveCardEconomyDisplay = (...args) => rt.fn.resolveCardEconomyDisplay(...args);
  const syncDeckGeometryAndWidth = (...args) => rt.fn.syncDeckGeometryAndWidth(...args);
  const syncDeployCardsTierCompatibility = (...args) => rt.fn.syncDeployCardsTierCompatibility(...args);
  const syncDeployPickQtyUi = (...args) => rt.fn.syncDeployPickQtyUi(...args);
  const syncDeployTransportDockUi = (...args) => rt.fn.syncDeployTransportDockUi(...args);


  const SLOT_CN_LABELS = {
    turret: '炮塔',
    barrel: '俯仰管',
    main_rotor: '主旋翼',
    tail_rotor: '尾桨',
    gun: '机炮',
    radar: '雷达',
  };

  const DEPLOY_SHORT_CAT_LABELS = Object.freeze({
    armor: '重甲',
    recon_ifv: '战车',
    support: '支援',
    heli: '直升机',
    plane: '固定翼',
    special: '特殊',
  });

  const DEPLOY_CARD_NAME_DISAMBIG = Object.freeze({
    US_M1A2: 'M1A2 Abrams',
    US_M1A2C: 'M1A2 SEP v3',
    US_PATRIOT_PAC3MSE: 'Patriot PAC-3 MSE',
  });
  function resolveDeployCardDisplayName(rec) {
    if (!rec) return '';
    return DEPLOY_CARD_NAME_DISAMBIG[rec.slug] || rec.name || rec.slug || '';
  }
  function resolveDeckCardDisplayName(slug, fallbackName = '') {
    const s = String(slug || '').trim();
    if (s && DEPLOY_CARD_NAME_DISAMBIG[s]) return DEPLOY_CARD_NAME_DISAMBIG[s];
    return String(fallbackName || s || '');
  }

  const deploySpecCache = new Map();
  const deployVehicleListEl = document.getElementById('deploy-vehicle-list');
  const deployInspectHeroEl = document.getElementById('deploy-inspect-hero');
  const deployInspectBodyEl = document.getElementById('deploy-inspect-body');
  const btnInspectPickEl = document.getElementById('btn-inspect-pick');
  let catTabsFlip = null;
  let railSpotlightHandle = null;

  function ensureCatTabsFlip() {
    const pillsEl = document.getElementById('deploy-cat-pills');
    if (!pillsEl) return null;
    if (!catTabsFlip) {
      catTabsFlip = enhanceSegmentedFlip(pillsEl, {
        itemSelector: '.ui-deploy-cat-pill:not(.scv-gp-only-pill)',
        activeSelector: '.active',
      });
    }
    return catTabsFlip;
  }

  function getCachedDeploySpec(rec) {
    if (!rec || !rec.slug) return null;
    let spec = deploySpecCache.get(rec.slug);
    if (!spec) {
      spec = deriveVehicleDetailSpec(rec, { mode: 'armory' });
      deploySpecCache.set(rec.slug, spec);
    }
    return spec;
  }

  const DEFAULT_ROUTE_A_DECK_SLUGS = Object.freeze([
    'US_M1A2',
    'US_M1A2SEP2',
    'US_M2A3',
    'US_LAV25',
    'US_HIMARS',
    'US_PATRIOT_PAC3MSE',
    'US_AH64D',
    'US_AH-1Z_Viper',
    'US_A10',
    'US_F16block52',
  ]);

  function getDeployDeckSlugSet() {
    const stored = readStoredRosterSlugs();
    const set = new Set(Array.isArray(stored) ? stored : []);
    if (set.size >= 10) return set;

    for (const u of getActiveHeroUnits()) {
      if (u?.slug && set.size < 10) set.add(u.slug);
    }
    if (rt.v.deployCatalogCache.length > 0) {
      const bySlug = new Map(rt.v.deployCatalogCache.map(it => [it.slug, it]));
      for (const slug of DEFAULT_ROUTE_A_DECK_SLUGS) {
        if (set.size >= 10) break;
        if (bySlug.has(slug)) set.add(slug);
      }
      const catTargets = [
        ['armor', 2],
        ['recon_ifv', 2],
        ['support', 2],
        ['heli', 2],
        ['plane', 2],
      ];
      for (const [cat, want] of catTargets) {
        if (set.size >= 10) break;
        let cur = 0;
        for (const s of set) {
          const r = bySlug.get(s);
          if (r && (r.deployCategory || resolveDeployCategory(r)) === cat) cur += 1;
        }
        for (const r of rt.v.deployCatalogCache) {
          if (set.size >= 10 || cur >= want) break;
          if ((r.deployCategory || resolveDeployCategory(r)) === cat && !set.has(r.slug)) {
            set.add(r.slug);
            cur += 1;
          }
        }
      }
      return set;
    }
    for (const slug of DEFAULT_ROUTE_A_DECK_SLUGS) {
      if (set.size >= 10) break;
      set.add(slug);
    }
    return set;
  }

  function syncDeployInspectCardHighlights() {
    const listEl = document.getElementById('deploy-vehicle-list');
    if (!listEl) return;
    for (const card of listEl.querySelectorAll('.ui-portrait-card[data-slug]')) {
      const hit = Boolean(rt.v.deployInspectSlug && card.dataset.slug === rt.v.deployInspectSlug);
      card.classList.toggle('is-inspecting', hit);
      const btn = card.querySelector('.ui-portrait-info-btn');
      if (btn) {
        btn.classList.toggle('is-active', hit);
        btn.setAttribute('aria-pressed', hit ? 'true' : 'false');
      }
    }
  }

  function syncDeployInspectPaneActions(quotaSummary = null) {
    if (!rt.v.deployInspectSlug || !deployInspectPaneEl || deployInspectPaneEl.hidden) return;
    const rec = rt.v.deployCatalogCache.find(it => it.slug === rt.v.deployInspectSlug);
    if (!rec) return;
    const live = getCardLiveDeployState(rec, quotaSummary);
    const qEl = deployInspectHeroEl?.querySelector('[data-inspect-quota]');
    if (qEl && live.catQuotaInfo) {
      qEl.textContent = `${live.catQuotaInfo.label} ${live.catQuotaInfo.count}/${live.catQuotaInfo.quota}`;
    }
    if (btnInspectPickEl) {
      btnInspectPickEl.disabled = live.deployDisabled;
      btnInspectPickEl.title = live.blockedReason || `在地图上选择 ${rec.name} 的部署位置`;
    }
  }

  function setDeployInspectSlug(slug, { toggle = true, instant = false } = {}) {
    if (!deployInspectPaneEl || !deployInspectHeroEl || !deployInspectBodyEl) return null;
    const next = (!slug || (toggle && slug === rt.v.deployInspectSlug)) ? null : String(slug);
    if (!next) {
      const hadOpen = Boolean(rt.v.deployInspectSlug) || (!deployInspectPaneEl.hidden && !deployInspectPaneEl.classList.contains('is-leaving'));
      rt.v.deployInspectSlug = null;
      syncDeployInspectCardHighlights();
      const refreshGridClose = () => {
        if (hudGridEl?.classList.contains('is-deploy-table')) {
          syncDeployTableGridMetrics({ inspectOpen: false });
        }
      };
      const res = runDeployInspectPaneMotion(deployInspectPaneEl, deployVehicleListEl, {
        mode: (instant || !hadOpen) ? 'instant-close' : 'leave',
        mutateLayout: refreshGridClose,
        onLeaveDone: refreshGridClose,
        isSfxEnabled: () => Boolean(rt.v.activePrefs?.sfxEnabled),
      });
      deployPerfDiag.lastInspectMotion = res;
      if (!res.skipped && res.durMs > 0) {
        rt.v.deployFlipActiveUntilMs = Math.max(rt.v.deployFlipActiveUntilMs, performance.now() + res.durMs + 60);
      }
      return null;
    }
    const rec = rt.v.deployCatalogCache.find(it => it.slug === next);
    if (!rec) return null;
    const spec = getCachedDeploySpec(rec);
    if (!spec) return null;

    const wasClosed = deployInspectPaneEl.hidden || deployInspectPaneEl.classList.contains('is-leaving');
    rt.v.deployInspectSlug = next;
    const live = getCardLiveDeployState(rec);
    const cardDisplayName = resolveDeployCardDisplayName(rec);
    const roleTag = DEPLOY_ROLE_TAG_MAP[rec.iconKind] || (rec.channel === 'plane' ? '固定翼' : (rec.channel === 'heli' ? '旋翼' : '单位'));

    const populateInspectContent = () => {
      deployInspectHeroEl.dataset.channel = rec.channel || 'ground';
      deployInspectHeroEl.innerHTML = '';

      const heroImg = createVehiclePortraitEl(rec.slug, {
        kind: rec.iconKind || 'ifv',
        stageClass: 'ui-deploy-inspect-hero-img',
        iconSize: 42,
        alt: cardDisplayName,
      });

      const heroMain = document.createElement('div');
      heroMain.className = 'ui-deploy-inspect-hero-main';

      const heroTop = document.createElement('div');
      heroTop.className = 'ui-deploy-inspect-hero-top';
      const tags = document.createElement('div');
      tags.className = 'ui-portrait-tags';
      const rBadge = document.createElement('span');
      rBadge.className = 'ui-portrait-role';
      rBadge.textContent = roleTag;
      const chBadge = document.createElement('span');
      chBadge.className = 'ui-badge';
      chBadge.dataset.tone = rec.channel || 'ground';
      chBadge.textContent = spec.channelLabel || (rec.channel === 'plane' ? '固定翼' : (rec.channel === 'heli' ? '旋翼' : '地面'));
      const costBadge = document.createElement('span');
      costBadge.className = 'ui-deploy-inspect-cost';
      const quote = rec.channel === 'plane' ? rt.fn.resolveCardEconomyDisplay(rec) : null;
      costBadge.textContent = quote?.isRearmDiscount || quote?.isFree ? quote.badgeText : `${Math.round(Number(spec.cost) || 0)} pt`;
      tags.append(rBadge, chBadge, costBadge);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ui-deploy-inspect-close';
      closeBtn.id = 'btn-inspect-close';
      closeBtn.textContent = '✕';
      closeBtn.title = '收起速览 [ESC]';
      closeBtn.setAttribute('aria-label', '收起载具参数速览');
      closeBtn.addEventListener('click', () => setDeployInspectSlug(null, { toggle: false }));
      heroTop.append(tags, closeBtn);

      const heroTitle = document.createElement('div');
      heroTitle.className = 'ui-deploy-inspect-hero-title';
      const nameStrong = document.createElement('strong');
      nameStrong.textContent = cardDisplayName;
      const subSmall = document.createElement('small');
      subSmall.textContent = spec.subTitle || spec.channelLabel || roleTag;
      heroTitle.append(nameStrong, subSmall);

      const heroMeta = document.createElement('div');
      heroMeta.className = 'ui-deploy-inspect-hero-meta';
      const quotaSpan = document.createElement('span');
      quotaSpan.dataset.inspectQuota = '1';
      quotaSpan.textContent = live.catQuotaInfo
        ? `${live.catQuotaInfo.label} ${live.catQuotaInfo.count}/${live.catQuotaInfo.quota}`
        : `${rec.label || roleTag}`;
      heroMeta.append(quotaSpan);

      heroMain.append(heroTop, heroTitle, heroMeta);
      deployInspectHeroEl.append(heroImg, heroMain);
      renderVehicleDetailCard(deployInspectBodyEl, spec, { narrow: true, showClose: false, hideHead: true });
      deployInspectBodyEl.scrollTop = 0;
      if (hudGridEl?.classList.contains('is-deploy-table')) {
        syncDeployTableGridMetrics({ inspectOpen: true });
      }
    };

    const res = runDeployInspectPaneMotion(deployInspectPaneEl, deployVehicleListEl, {
      mode: wasClosed ? 'enter' : 'switch',
      mutateLayout: populateInspectContent,
      isSfxEnabled: () => Boolean(rt.v.activePrefs?.sfxEnabled),
    });
    deployPerfDiag.lastInspectMotion = res;
    if (!res.skipped && res.durMs > 0) {
      rt.v.deployFlipActiveUntilMs = Math.max(rt.v.deployFlipActiveUntilMs, performance.now() + res.durMs + 60);
    }
    syncDeployInspectPaneActions();
    syncDeployInspectCardHighlights();
    return rt.v.deployInspectSlug;
  }

  function isSpecialCatalogRecord(rec) {
    return Boolean(rec && (rec.channel === 'special' || rec.iconKind === 'special_bot' || rec.deployCategory === 'special' || rec.isSpecialUnit));
  }

  function matchDeployCategory(rec, catKey) {
    if (!catKey || catKey === 'all') return true;
    if (catKey === 'deck') {
      const deckSet = getDeployDeckSlugSet();
      return deckSet.has(rec.slug);
    }
    if (catKey === 'special') {
      return isSpecialCatalogRecord(rec);
    }
    if (isSpecialCatalogRecord(rec)) return false;
    const normKey = normalizeDeployCategoryKey(catKey);
    const recCat = rec.deployCategory || resolveDeployCategory(rec);
    return recCat === normKey;
  }

  function syncDeployQuotaBadge() {
    const summary = combatSystem.getDeployQuotaSummary();
    const badge = document.getElementById('deploy-quota-badge');
    if (badge) badge.textContent = `在场编制 ${summary.totalCount}/${summary.maxTotal}`;
    const topRosterEl = document.getElementById('hud-top-roster-val');
    if (topRosterEl) topRosterEl.textContent = `${summary.totalCount}/${summary.maxTotal}`;
    const clearCatBtn = document.getElementById('btn-deploy-clear-cat');
    if (clearCatBtn) {
      if (!deployFilterState.cat || deployFilterState.cat === 'all' || deployFilterState.cat === 'deck') {
        clearCatBtn.textContent = summary.totalCount > 0 ? `清空全部 (${summary.totalCount})` : '清空全部';
        clearCatBtn.disabled = summary.totalCount === 0;
      } else {
        const normCat = normalizeDeployCategoryKey(deployFilterState.cat);
        const catInfo = summary.categories[normCat];
        const cnt = catInfo?.count || 0;
        clearCatBtn.textContent = cnt > 0 ? `清空本类 (${cnt})` : '清空本类';
        clearCatBtn.disabled = cnt === 0;
      }
    }
    const deckCount = getDeployDeckSlugSet().size;
    const totalCatalog = rt.v.deployCatalogCache.length || 129;
    const isGamepad = document.body.dataset.inputMode === 'gamepad';
    for (const btn of document.querySelectorAll('#deploy-cat-pills button[data-cat]')) {
      const rawCat = btn.dataset.cat || 'all';
      if (rawCat === 'deck') {
        if (isGamepad) {
          btn.innerHTML = `常用单位 <span class="ui-cat-quota">${deckCount}</span>`;
        } else {
          btn.textContent = '常用';
          btn.title = `常用单位，共 ${deckCount} 型`;
        }
        btn.classList.remove('is-cat-full');
      } else if (rawCat === 'all') {
        if (isGamepad) {
          btn.innerHTML = `全部 ${totalCatalog} <span class="ui-cat-quota">${summary.totalCount}/${summary.maxTotal}</span>`;
        } else {
          btn.textContent = '全部';
          btn.title = `全部 ${totalCatalog} 型载具 · 在场编制 ${summary.totalCount}/${summary.maxTotal}`;
        }
        btn.classList.toggle('is-cat-full', summary.isTotalFull);
      } else if (rawCat === 'special') {
        const spActive = rt.specialUnitPool?.getActiveCount?.() || 0;
        const spMax = 6;
        if (isGamepad) {
          btn.innerHTML = `特殊 <span class="ui-cat-quota">${spActive}/${spMax}</span>`;
        } else {
          btn.textContent = '特殊';
          btn.title = `特殊战备（重型机甲等） · 在场 ${spActive}/${spMax}`;
        }
        btn.classList.toggle('is-cat-full', spActive >= spMax);
      } else {
        const normCat = normalizeDeployCategoryKey(rawCat);
        const info = summary.categories[normCat];
        if (info) {
          const shortLbl = DEPLOY_SHORT_CAT_LABELS[normCat] || info.label;
          if (isGamepad) {
            btn.innerHTML = `${shortLbl} <span class="ui-cat-quota">${info.count}/${info.quota}</span>`;
          } else {
            btn.textContent = shortLbl;
            btn.title = `${info.label} ${info.count}/${info.quota}`;
          }
          btn.classList.toggle('is-cat-full', info.isFull);
        }
      }
    }
    return summary;
  }
  let lastRenderedDeckSlugsKey = '';

  function getCardLiveDeployState(rec, quotaSummary = null) {
    const summary = quotaSummary || combatSystem.getDeployQuotaSummary();
    const catKey = rec.deployCategory || resolveDeployCategory(rec);
    const catQuotaInfo = summary.categories?.[catKey] || null;
    const isCatFull = Boolean(catQuotaInfo?.isFull || summary.isTotalFull);
    const rearmCd = rec.channel === 'plane'
      ? fixedWingBase.getRearmCooldown(rec.slug, rt.v.globalSimNowSec)
      : null;
    const isRearming = Boolean(rearmCd);
    let blockedReason = '';
    if (isRearming) blockedReason = `机场整备中，还需 ${Math.ceil(rearmCd.remainSec)} 秒`;
    else if (summary.isTotalFull) blockedReason = `在场编制已满（${summary.totalCount}/${summary.maxTotal}）`;
    else if (catQuotaInfo?.isFull) blockedReason = `${catQuotaInfo.label}名额已满（${catQuotaInfo.count}/${catQuotaInfo.quota}）`;
    return {
      catKey,
      catQuotaInfo,
      isCatFull,
      rearmCd,
      isRearming,
      deployDisabled: isCatFull || isRearming,
      blockedReason,
    };
  }

  function deployCardHint(rec, live) {
    if (live.blockedReason) return live.blockedReason;
    if (document.body.dataset.inputMode === 'gamepad') return '选择单位后在地图上部署，打开详情可查看单位参数';
    return (rec.channel === 'ground' || rec.channel === 'special')
      ? '点击选择运输方案，或拖到地图按默认方案部署。右键固定单位详情。'
      : '点击选择部署位置，或拖到地图呼叫。右键固定单位详情。';
  }

  function applyDeployCardQuotaState(card, rec, liveState, activePickSlug) {
    const { catQuotaInfo, isCatFull, rearmCd, isRearming, deployDisabled } = liveState;
    card.classList.toggle('is-picking', activePickSlug === rec.slug);
    card.classList.toggle('is-quota-full', isCatFull);
    card.classList.toggle('is-rearming', isRearming);
    card.tabIndex = deployDisabled ? -1 : 0;
    card.dataset.deployDisabled = deployDisabled ? '1' : '0';
    const nextTitle = deployCardHint(rec, liveState);
    if (card.title !== nextTitle) card.title = nextTitle;

    const quotaEl = card.querySelector('.ui-portrait-quota');
    const nextQuotaText = catQuotaInfo ? `${catQuotaInfo.count}/${catQuotaInfo.quota}` : '';
    if (quotaEl && quotaEl.textContent !== nextQuotaText) {
      quotaEl.textContent = nextQuotaText;
    }

    let cdVeil = card.querySelector('.ui-portrait-cd');
    if (isRearming) {
      if (!cdVeil) {
        cdVeil = document.createElement('div');
        cdVeil.className = 'ui-portrait-cd';
        const cdBadge = document.createElement('span');
        cdBadge.className = 'ui-portrait-cd-badge';
        cdVeil.append(cdBadge);
        card.append(cdVeil);
      }
      const badgeEl = cdVeil.querySelector('.ui-portrait-cd-badge');
      const nextCdText = `整备 ${Math.ceil(rearmCd.remainSec)}s`;
      if (badgeEl && badgeEl.textContent !== nextCdText) badgeEl.textContent = nextCdText;
    } else if (cdVeil) {
      cdVeil.remove();
    }
  }

  /**
   * 原地差量刷新 129 车发牌桌配额、满额态、选点态与固定翼整备遮罩（0 DOM 重建、0 图片重解码）。
   * 仅当当前处于「★ 出击编队」且编队车型集合发生增删变化时按需重建列表。
   */
  function patchDeployCardsQuotaInPlace() {
    const quotaSummary = syncDeployQuotaBadge();
    const listEl = document.getElementById('deploy-vehicle-list');
    if (!listEl) return quotaSummary;

    if (deployFilterState.cat === 'deck') {
      const nextDeckKey = [...getDeployDeckSlugSet()].sort().join(',');
      if (nextDeckKey !== lastRenderedDeckSlugsKey) {
        renderDeployList({ animateCards: false });
        return quotaSummary;
      }
    }

    const cards = listEl.querySelectorAll('.ui-portrait-card[data-slug]');
    if (!cards.length) {
      if (rt.v.deployCatalogCache.length > 0 && state.deployOpen) {
        renderDeployList({ animateCards: false });
      }
      return quotaSummary;
    }

    const activePickSlug = rt.v.interaction?.getState?.()?.mode === 'deploy'
      ? rt.v.interaction?.getState?.()?.deploySlug
      : null;
    const catalogMap = new Map();
    for (const rec of rt.v.deployCatalogCache) {
      if (rec?.slug) catalogMap.set(rec.slug, rec);
    }

    for (const card of cards) {
      const slug = card.dataset.slug;
      const rec = catalogMap.get(slug) || {
        slug,
        name: card.querySelector('.ui-portrait-name')?.textContent || slug,
        channel: card.dataset.channel || 'ground',
        deployCategory: card.dataset.deployCat || 'armor',
      };
      const liveState = getCardLiveDeployState(rec, quotaSummary);
      applyDeployCardQuotaState(card, rec, liveState, activePickSlug);
      applyCardEconomyState(card, rec);
    }
    deployPerfDiag.deployQuotaPatchCount += 1;
    syncDeployInspectPaneActions(quotaSummary);
    syncDeployTransportDockUi();
    syncDeployCardsTierCompatibility();
    return quotaSummary;
  }

  function triggerDeployCardsFade(listEl, {
    searchMode = false,
    baseDelayMs = 0,
    prewrapped = null,
  } = {}) {
    if (!listEl) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || motionCtrl.isReduced()) {
      deployPerfDiag.lastFlipEntrance = { skipped: true, reason: 'reduced-motion', totalMs: 0 };
      return;
    }
    listEl.classList.remove('is-cards-enter', 'is-cards-search-enter');
    if (searchMode) {
      void listEl.offsetWidth;
      listEl.classList.add('is-cards-search-enter');
      return;
    }
    const isEsports = motionCtrl.isEsports();
    const res = runDeployCardsFlipEntrance(listEl, {
      stepMs: isEsports ? 7 : 15,
      durMs: isEsports ? 210 : 460,
      delayCapMs: isEsports ? 110 : 260,
      baseDelayMs: isEsports ? Math.round(baseDelayMs * 0.45) : baseDelayMs,
      viewportOnly: true,
      isSfxEnabled: () => loadUiPrefs().sfxEnabled,
      prewrappedCount: prewrapped?.count || 0,
      prewrappedMaxDelayMs: prewrapped?.maxDelayMs || 0,
      prewrappedCols: prewrapped?.cols || 0,
      prewrappedVisRows: prewrapped?.visRows || 0,
      prewrappedTotalCards: prewrapped?.totalCards || 0,
    });
    deployPerfDiag.lastFlipEntrance = res;
    if (res && !res.skipped && res.totalMs > 0) {
      rt.v.deployFlipActiveUntilMs = performance.now() + res.totalMs + 40;
    }
  }

  function renderDeployList({ animateCards = false, searchMode = false, baseDelayMs = 0 } = {}) {
    const listEl = document.getElementById('deploy-vehicle-list');
    if (!listEl) return;
    deployPerfDiag.deployListRebuildCount += 1;
    lastRenderedDeckSlugsKey = [...getDeployDeckSlugSet()].sort().join(',');
    const quotaSummary = syncDeployQuotaBadge();
    const q = deployFilterState.query.trim().toLowerCase();
    const isGamepad = document.body.dataset.inputMode === 'gamepad';
    const crossCatSearch = Boolean(q && !isGamepad);
    const activePickSlug = rt.v.interaction?.getState?.()?.mode === 'deploy'
      ? rt.v.interaction?.getState?.()?.deploySlug
      : null;

    rt.v.lastFilteredDeployCatalog = rt.v.deployCatalogCache.filter(rec => {
      if (!crossCatSearch && !matchDeployCategory(rec, deployFilterState.cat)) return false;
      if (!q) return true;
      const spec = getCachedDeploySpec(rec);
      const wepNames = (spec?.weapons || []).map(w => `${w.name || ''} ${w.roleTag || ''}`).join(' ');
      const partLabels = (rec.slots || []).map(s => SLOT_CN_LABELS[s] || s).join(' ');
      const cardDisplayName = resolveDeployCardDisplayName(rec);
      const hay = `${rec.slug} ${cardDisplayName} ${rec.name} ${rec.fullModel || ''} ${rec.label} ${partLabels} ${wepNames}`.toLowerCase();
      return hay.includes(q);
    });

    const searchCountEl = document.getElementById('deploy-search-count');
    if (searchCountEl) {
      if (q) {
        searchCountEl.hidden = false;
        searchCountEl.textContent = `找到 ${rt.v.lastFilteredDeployCatalog.length} 型`;
      } else {
        searchCountEl.hidden = true;
        searchCountEl.textContent = '';
      }
    }
    const searchClearEl = document.getElementById('btn-deploy-search-clear');
    if (searchClearEl) searchClearEl.hidden = !q;

    const showChannelSections = deployFilterState.cat === 'all' && !q;
    const channelCounts = { ground: 0, heli: 0, plane: 0, special: 0 };
    if (showChannelSections && rt.v.lastFilteredDeployCatalog.length) {
      const chOrder = { ground: 0, heli: 1, plane: 2, special: 3 };
      rt.v.lastFilteredDeployCatalog.sort((a, b) => (chOrder[a.channel] ?? 9) - (chOrder[b.channel] ?? 9));
      for (const rec of rt.v.lastFilteredDeployCatalog) {
        const ch = rec.channel === 'special' ? 'special' : (rec.channel === 'plane' ? 'plane' : (rec.channel === 'heli' ? 'heli' : 'ground'));
        channelCounts[ch] += 1;
      }
    }

    if (hudGridEl?.classList.contains('is-deploy-table')) {
      syncDeployTableGridMetrics();
    }

    railSpotlightHandle?.destroy?.();
    railSpotlightHandle = null;
    listEl.replaceChildren();
    if (!isGamepad) {
      ensureCatTabsFlip()?.update();
    }
    if (!rt.v.lastFilteredDeployCatalog.length) {
      const empty = document.createElement('div');
      empty.className = 'scv-deploy-empty';
      empty.textContent = rt.v.deployCatalogCache.length ? (q ? '未找到匹配的单位，试试其他型号或武器名称' : '当前分类没有可选单位') : '正在加载载具列表…';
      listEl.append(empty);
      return;
    }

    // 单遍建树预计算首屏行列数，直接在 DocumentFragment 内完成前 visCount 卡的 180° 翻牌包装（零二次 DOM 搬移与强回流）
    const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || motionCtrl.isReduced());
    const esportsMotion = Boolean(!reducedMotion && motionCtrl.isEsports());
    const flipStepMs = esportsMotion ? 7 : 15;
    const flipDurMs = esportsMotion ? 210 : 460;
    const flipDelayCapMs = esportsMotion ? 110 : 260;
    const effBaseDelayMs = esportsMotion ? Math.round(Math.max(0, baseDelayMs) * 0.45) : Math.max(0, baseDelayMs);
    const useSinglePassFlip = Boolean(animateCards && !searchMode && !reducedMotion && isGamepad);
    let flipCols = 1;
    let flipVisRows = 4;
    let flipMaxAnimated = 0;
    let flipMaxDelayMs = 0;
    if (useSinglePassFlip) {
      if (!isGamepad && hudGridEl?.classList.contains('is-deploy-table')) {
        flipCols = 2;
        const cssRows = parseInt(deployDrawerEl?.style?.getPropertyValue('--scv-tray-rows') || '0', 10);
        flipVisRows = cssRows > 0 ? cssRows : 4;
        flipMaxAnimated = Math.min(rt.v.lastFilteredDeployCatalog.length, flipCols * flipVisRows);
      } else {
        const minCardW = host.dataset.uiSize === 'compact' ? 108 : (host.dataset.uiSize === 'xl' ? 134 : 122);
        const gap = 8;
        const padX = 22;
        const paneW = (deployInspectPaneEl && !deployInspectPaneEl.hidden)
          ? (host.dataset.uiSize === 'compact' ? 302 : (host.dataset.uiSize === 'xl' ? 378 : 346))
          : 0;
        const availW = Math.max(minCardW, (listEl.clientWidth || ((deployDrawerEl?.clientWidth || host.clientWidth || 1280) - 24 - paneW)) - padX);
        flipCols = Math.max(1, Math.floor((availW + gap) / (minCardW + gap)));
        const cssRows = parseInt(deployDrawerEl?.style?.getPropertyValue('--scv-tray-rows') || '0', 10);
        flipVisRows = cssRows > 0 ? cssRows : 4;
        flipMaxAnimated = Math.min(rt.v.lastFilteredDeployCatalog.length, flipCols * flipVisRows);
      }
    }

    const CHANNEL_SECTION_META = Object.freeze({
      ground: '地面载具',
      heli: '旋翼航空',
      plane: '固定翼航空',
    });
    const frag = document.createDocumentFragment();
    const createdDesktopCards = [];
    let cardIdx = 0;
    let lastSectionCh = '';
    for (const rec of rt.v.lastFilteredDeployCatalog) {
      if (showChannelSections) {
        const secCh = rec.channel === 'plane' ? 'plane' : (rec.channel === 'heli' ? 'heli' : 'ground');
        if (secCh !== lastSectionCh) {
          lastSectionCh = secCh;
          const secBar = document.createElement('div');
          secBar.className = 'ui-deploy-section-bar';
          secBar.dataset.channel = secCh;
          const dot = document.createElement('span');
          dot.className = 'ui-deploy-section-dot';
          dot.setAttribute('aria-hidden', 'true');
          const lbl = document.createElement('span');
          lbl.textContent = CHANNEL_SECTION_META[secCh] || secCh;
          const cnt = document.createElement('span');
          cnt.className = 'ui-deploy-section-count';
          cnt.textContent = `· ${channelCounts[secCh] || 0}`;
          secBar.append(dot, lbl, cnt);
          frag.append(secBar);
        }
      }
      const idxNow = cardIdx++;
      const isAboveFold = idxNow < Math.max(24, flipMaxAnimated);
      const liveInit = getCardLiveDeployState(rec, quotaSummary);
      const { catKey, catQuotaInfo, isCatFull, rearmCd, isRearming, deployDisabled } = liveInit;
      const spec = getCachedDeploySpec(rec);
      const cardDisplayName = resolveDeployCardDisplayName(rec);
      const roleTag = DEPLOY_ROLE_TAG_MAP[rec.iconKind] || (rec.channel === 'plane' ? '固定翼' : (rec.channel === 'heli' ? '旋翼' : '单位'));
      const wepSummary = (() => {
        const weps = spec?.weapons || [];
        const firstRole = weps.map(w => w.roleTag).find(Boolean);
        return firstRole || rec.label || roleTag;
      })();

      const isInspecting = Boolean(rt.v.deployInspectSlug && rt.v.deployInspectSlug === rec.slug);
      const card = document.createElement('div');
      card.className = `ui-portrait-card scv-deploy-item${activePickSlug === rec.slug ? ' is-picking' : ''}${isInspecting ? ' is-inspecting' : ''}${isCatFull ? ' is-quota-full' : ''}${isRearming ? ' is-rearming' : ''}`;
      card.dataset.slug = rec.slug;
      card.dataset.channel = rec.channel;
      card.dataset.deployCat = catKey;
      card.dataset.deployPick = rec.slug;
      card.dataset.deployDisabled = deployDisabled ? '1' : '0';
      card.setAttribute('role', 'listitem');
      card.tabIndex = deployDisabled ? -1 : 0;
      card.title = deployCardHint(rec, liveInit);

      // 1. 2:3 军事职能兵牌海报单图集（兼容 3/4 银白微浮雕与自动剪影降级）
      const portraitWrap = document.createElement('div');
      portraitWrap.className = 'ui-portrait-wrap';
      portraitWrap.append(createVehiclePortraitEl(rec.slug, {
        kind: rec.iconKind || 'ifv',
        iconSize: 42,
        alt: cardDisplayName,
      }));

      // 2. 顶部条：左军标角色 + 费用角标，右仅保留 i 速览微钮（彻底移除旧混装 +/步进器防遮挡）
      const topRow = document.createElement('div');
      topRow.className = 'ui-portrait-top';
      const tagsWrap = document.createElement('div');
      tagsWrap.className = 'ui-portrait-tags';
      const roleEl = document.createElement('span');
      roleEl.className = 'ui-portrait-role';
      roleEl.textContent = roleTag;
      const costBadgeEl = document.createElement('span');
      costBadgeEl.className = 'scv-card-cost-badge';
      tagsWrap.append(roleEl, costBadgeEl);

      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'ui-portrait-actions';

      const btnInfo = document.createElement('button');
      btnInfo.type = 'button';
      btnInfo.className = `ui-portrait-info-btn${isInspecting ? ' is-active' : ''}`;
      btnInfo.dataset.deployInspect = rec.slug;
      btnInfo.textContent = 'i';
      btnInfo.setAttribute('aria-label', `速览 ${cardDisplayName} 详细数值`);
      btnInfo.setAttribute('aria-pressed', isInspecting ? 'true' : 'false');
      btnInfo.title = `在右侧速览 ${cardDisplayName} 详细数值`;
      btnInfo.addEventListener('pointerdown', (e) => e.stopPropagation());
      btnInfo.addEventListener('click', (e) => {
        e.stopPropagation();
        setDeployInspectSlug(rec.slug, { toggle: true });
      });

      actionsWrap.append(btnInfo);
      topRow.append(tagsWrap, actionsWrap);

      // 3. 底部信息层（叠加在消隐黑底之上，保持高对比度）
      const foot = document.createElement('div');
      foot.className = 'ui-portrait-foot';
      const nameEl = document.createElement('div');
      nameEl.className = 'ui-portrait-name';
      nameEl.textContent = cardDisplayName;
      const metaRow = document.createElement('div');
      metaRow.className = 'ui-portrait-meta';
      const wepEl = document.createElement('span');
      wepEl.className = 'ui-portrait-wep';
      wepEl.textContent = wepSummary;
      const quotaEl = document.createElement('span');
      quotaEl.className = 'ui-portrait-quota';
      quotaEl.textContent = catQuotaInfo ? `${catQuotaInfo.count}/${catQuotaInfo.quota}` : '';
      metaRow.append(wepEl, quotaEl);
      foot.append(nameEl, metaRow);

      card.append(portraitWrap, topRow, foot);
      if (rec.channel === 'ground' || rec.channel === 'special') {
        const arrowEl = document.createElement('span');
        arrowEl.className = 'scv-rail-card-arrow';
        arrowEl.setAttribute('aria-hidden', 'true');
        arrowEl.textContent = '▸';
        card.append(arrowEl);
      }

      // 4. 固定翼机场整备斜纹遮罩（z-index:2 位于文字之下，琥珀倒计时胶囊 z-index:5 居中）
      if (isRearming) {
        const cdVeil = document.createElement('div');
        cdVeil.className = 'ui-portrait-cd';
        const cdBadge = document.createElement('span');
        cdBadge.className = 'ui-portrait-cd-badge';
        cdBadge.textContent = `整备 ${Math.ceil(rearmCd.remainSec)}s`;
        cdVeil.append(cdBadge);
        card.append(cdVeil);
      }

      applyCardEconomyState(card, rec);

      if (!isGamepad) {
        // V2.3 M2 四角战术弹簧锁框（零容器 scale，纯 translate3d 过冲咬合）
        const reticle = document.createElement('span');
        reticle.className = 'ui-reticle-brackets';
        reticle.setAttribute('aria-hidden', 'true');
        reticle.innerHTML = '<i></i><i></i><i></i><i></i>';
        card.append(reticle);
        createdDesktopCards.push(card);
        // 路线 A 桌面窄侧栏：单击地面卡展开 3 机选运力浮盘，按住直拖出栏即刻甩牌，右键固定速览浮卡
        bindRailCardGesture(card, rec);
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            activateRailCard(card, rec);
          }
        });
      } else {
        // 手柄/主机模式完整保留旧选点与右侧速览链路
        card.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          setDeployInspectSlug(rec.slug, { toggle: true });
        });
        card.addEventListener('click', () => {
          if (card.dataset.suppressClick === '1') {
            card.dataset.suppressClick = '0';
            return;
          }
          const live = getCardLiveDeployState(rec);
          if (live.deployDisabled) {
            pushHudToast(`${cardDisplayName} 暂时无法部署`, live.blockedReason, 'var(--ui-state-warn)');
            return;
          }
          const ecoCheck = applyCardEconomyState(card, rec);
          if (ecoCheck && ecoCheck.shortage > 0) {
            pulseTopbarEconomyShortage();
            pushHudToast('增援点数不足', `${cardDisplayName} 至少需 ${ecoCheck.effectiveCost} 点（仍缺 ${ecoCheck.shortage} 点）`, 'var(--ui-state-danger)');
            return;
          }
          setDeployInspectSlug(null, { toggle: false });
          enterDeployPickFlow(rec.slug);
        });
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            card.click();
          }
        });
        bindUpperCardSpringDrag(card, rec);
      }

      if (useSinglePassFlip && idxNow < flipMaxAnimated) {
        const row = Math.floor(idxNow / flipCols);
        const col = idxNow % flipCols;
        const order = row * 1.15 + col * 0.78;
        const delayMs = effBaseDelayMs + Math.min(flipDelayCapMs, Math.round(order * flipStepMs));
        if (delayMs > flipMaxDelayMs) flipMaxDelayMs = delayMs;
        frag.append(wrapCardForDeployFlipEntrance(card, { delayMs, durMs: flipDurMs }));
      } else {
        frag.append(card);
      }
    }
    listEl.append(frag);
    if (!isGamepad && createdDesktopCards.length > 0) {
      railSpotlightHandle = attachPointerSpotlight(createdDesktopCards);
    }
    if (useSinglePassFlip && flipMaxAnimated > 0) {
      triggerDeployCardsFade(listEl, {
        searchMode: false,
        baseDelayMs,
        prewrapped: {
          count: flipMaxAnimated,
          maxDelayMs: flipMaxDelayMs,
          cols: flipCols,
          visRows: flipVisRows,
          totalCards: rt.v.lastFilteredDeployCatalog.length,
        },
      });
    } else if (animateCards && !searchMode && reducedMotion) {
      deployPerfDiag.lastFlipEntrance = { skipped: true, reason: 'reduced-motion', totalMs: 0 };
    } else if (searchMode) {
      triggerDeployCardsFade(listEl, { searchMode: true });
    }
    syncDeployTransportDockUi();
    syncDeployCardsTierCompatibility();
  }

  let fullDeployCatalogLoaded = false;
  async function ensureDeployCatalogLoaded() {
    if (fullDeployCatalogLoaded && rt.v.deployCatalogCache.length >= 120) {
      rt.fn.injectSpecialUnitsIntoCatalog?.(rt.v.deployCatalogCache);
      return rt.v.deployCatalogCache;
    }
    const baseList = await combatSystem.getVehicleCatalog();
    rt.v.deployCatalogCache = Array.isArray(baseList) ? baseList.filter(rec => rec.slug !== 'US_AC130_Base') : [];
    rt.fn.injectSpecialUnitsIntoCatalog?.(rt.v.deployCatalogCache);
    fullDeployCatalogLoaded = rt.v.deployCatalogCache.length > 0;
    return rt.v.deployCatalogCache;
  }
  let deployTableResizeObserverBound = false;

  function syncDeployTableGridMetrics({ inspectOpen = null } = {}) {
    if (!deployDrawerEl || !hudGridEl) return null;
    const isTable = hudGridEl.classList.contains('is-deploy-table');
    if (!isTable) {
      // 桌面侧栏淡出期间保留实测行高和间距，避免退场首帧跳回默认尺寸。
      if (!deployDrawerEl.hidden && document.body.dataset.inputMode !== 'gamepad') return null;
      deployDrawerEl.style.removeProperty('--scv-tray-card-h');
      deployDrawerEl.style.removeProperty('--scv-tray-rows');
      deployDrawerEl.style.removeProperty('--scv-tray-grid-h');
      deployDrawerEl.style.removeProperty('--scv-tray-gap');
      deployDrawerEl.style.removeProperty('--scv-rail-max-h');
      return null;
    }
    const midEl = deployDrawerEl.closest('.scv-hud-middle');
    const midRect = midEl?.getBoundingClientRect();
    const midH = Math.floor(midRect?.height || 0);
    const isGamepad = document.body.dataset.inputMode === 'gamepad';
    // 540p 下中间行可能不足 200px，桌面侧栏仍需按左下兵牌坞的位置计算可用高度。
    if (midH <= 0 || (isGamepad && midH < 200)) return null;

    const trayCs = getComputedStyle(deployDrawerEl);
    const trayPadY = (parseFloat(trayCs.paddingTop) || 8) + (parseFloat(trayCs.paddingBottom) || 8);
    const trayBorderY = (parseFloat(trayCs.borderTopWidth) || 1) + (parseFloat(trayCs.borderBottomWidth) || 1);
    const trayGap = parseFloat(trayCs.rowGap || trayCs.gap) || 6;
    const headEl = deployDrawerEl.querySelector('.ui-deploy-tray-head');
    const headH = Math.ceil(Math.max(headEl?.scrollHeight || 0, headEl?.getBoundingClientRect().height || 0)) || 58;

    // 路线 A 桌面左上窄侧栏：直接延展至左下兵牌坞/编组栏上方，结合紧凑横牌释放 10~20 张同屏预览
    if (!isGamepad) {
      const hostW = host.clientWidth || window.innerWidth || 1280;
      const is540pHint = midH < 410 || hostW <= 1080;
      const bottomSafeGap = is540pHint ? 6 : 10;
      let bottomLeftTopY = null;
      for (const elId of ['hud-cg-shoulder', 'hud-card-deck']) {
        const bEl = document.getElementById(elId);
        if (!bEl || bEl.hidden) continue;
        if (getComputedStyle(bEl).display === 'none') continue;
        const br = bEl.getBoundingClientRect();
        if (br.height > 4 && br.top > midRect.top + 120) {
          bottomLeftTopY = bottomLeftTopY === null ? br.top : Math.min(bottomLeftTopY, br.top);
        }
      }
      const availRailH = bottomLeftTopY !== null
        ? Math.max(200, Math.floor(bottomLeftTopY - midRect.top - bottomSafeGap))
        : midH;
      deployDrawerEl.style.setProperty('--scv-rail-max-h', `${availRailH}px`);

      const chromeH = Math.ceil(trayPadY + trayBorderY + headH + trayGap + 2);
      const gridAvailH = Math.max(120, availRailH - chromeH);
      const is540p = availRailH < 390 || hostW <= 1080;
      const isCompactW = !is540p && (host.dataset.uiSize === 'compact' || hostW <= 1380);
      const isXl = !is540p && !isCompactW && host.dataset.uiSize === 'xl';
      const gap = is540p ? 5 : (isCompactW ? 5 : (isXl ? 7 : 6));
      const padY = is540p ? 8 : (isCompactW ? 8 : 10);
      const minCardH = is540p ? 50 : (isCompactW ? 60 : (isXl ? 80 : 74));
      const maxCardH = is540p ? 66 : (isCompactW ? 74 : (isXl ? 96 : 88));
      const idealRows = is540p ? 4 : (isCompactW ? 6 : (isXl ? 10 : 8));
      const idealCardH = Math.floor((gridAvailH - padY - (idealRows - 1) * gap) / idealRows);
      const cardH = Math.max(minCardH, Math.min(maxCardH, idealCardH));
      const itemCount = Math.max(1, rt.v.lastFilteredDeployCatalog.length || 10);
      const contentRows = Math.max(1, Math.ceil(itemCount / 2));
      const maxRows = Math.max(2, Math.floor((gridAvailH - padY + gap) / (cardH + gap)));
      const rows = Math.min(maxRows, contentRows);
      const fitNoScroll = contentRows <= maxRows;
      const rawGridH = padY + rows * cardH + Math.max(0, rows - 1) * gap + (fitNoScroll ? 2 : 0);
      const exactGridH = Math.min(gridAvailH, rawGridH);

      deployVehicleListEl?.classList.toggle('is-fit-no-scroll', fitNoScroll);
      deployDrawerEl.style.setProperty('--scv-tray-gap', `${gap}px`);
      deployDrawerEl.style.setProperty('--scv-tray-rows', String(rows));
      deployDrawerEl.style.setProperty('--scv-tray-card-h', `${cardH}px`);
      deployDrawerEl.style.setProperty('--scv-tray-grid-h', `${exactGridH}px`);
      ensureCatTabsFlip()?.update();
      return { midH, availRailH, gridAvailH, rows, maxRows, cardH, exactGridH, fitNoScroll };
    }

    const footEl = deployDrawerEl.querySelector('.ui-deploy-tray-foot');
    const footH = Math.ceil(Math.max(footEl?.scrollHeight || 0, footEl?.getBoundingClientRect().height || 0)) || 34;
    const chromeH = Math.ceil(trayPadY + trayBorderY + headH + footH + trayGap * 2);
    const gridAvailH = Math.max(96, midH - chromeH);

    const padY = 16;
    const gap = 8;
    const isAllUnfiltered = (!deployFilterState.cat || deployFilterState.cat === 'all') && !deployFilterState.query.trim();
    const sectionBarReserve = isAllUnfiltered ? (24 + gap) : 0;
    const cardAvailH = Math.max(96, gridAvailH - sectionBarReserve);
    const minCardH = (host.dataset.uiSize === 'compact' || midH < 380) ? 124 : 174;
    const maxCardH = 212;
    const minRows = cardAvailH >= (minCardH * 2 + padY + gap) ? 2 : 1;
    let maxRows = Math.max(minRows, Math.floor((cardAvailH - padY + gap) / (minCardH + gap)));
    let cardH = Math.floor((cardAvailH - padY - (maxRows - 1) * gap) / maxRows);
    while (cardH > maxCardH && maxRows < 8) {
      maxRows += 1;
      cardH = Math.floor((cardAvailH - padY - (maxRows - 1) * gap) / maxRows);
    }
    cardH = Math.max(96, Math.min(maxCardH, cardH));

    const isInspectOpen = inspectOpen !== null
      ? Boolean(inspectOpen)
      : (Boolean(rt.v.deployInspectSlug) || Boolean(deployInspectPaneEl && !deployInspectPaneEl.hidden && !deployInspectPaneEl.classList.contains('is-leaving')));

    let rows = maxRows;
    if (!isAllUnfiltered) {
      const minCardW = host.dataset.uiSize === 'compact' ? 108 : (host.dataset.uiSize === 'xl' ? 134 : 122);
      const paneW = isInspectOpen
        ? (host.dataset.uiSize === 'compact' ? 302 : (host.dataset.uiSize === 'xl' ? 378 : 346))
        : 0;
      const drawerW = deployDrawerEl.clientWidth || Math.min(host.clientWidth || 1280, 1680);
      const availW = Math.max(minCardW, drawerW - 24 - paneW - 22);
      const cols = Math.max(1, Math.floor((availW + gap) / (minCardW + gap)));
      const itemCount = Math.max(1, rt.v.lastFilteredDeployCatalog.length || 1);
      const contentRows = Math.max(1, Math.ceil(itemCount / cols));
      const minDesiredRows = isInspectOpen ? Math.min(maxRows, 3) : 1;
      rows = Math.min(maxRows, Math.max(minDesiredRows, contentRows));
    }
    const exactGridH = padY + sectionBarReserve + rows * cardH + (rows - 1) * gap;

    deployDrawerEl.style.setProperty('--scv-tray-gap', `${gap}px`);
    deployDrawerEl.style.setProperty('--scv-tray-rows', String(rows));
    deployDrawerEl.style.setProperty('--scv-tray-card-h', `${cardH}px`);
    deployDrawerEl.style.setProperty('--scv-tray-grid-h', `${exactGridH}px`);
    return { midH, gridAvailH, rows, maxRows, cardH, exactGridH };
  }

  function resolveDeployChannelColor(channel) {
    if (channel === 'heli') return 'var(--ui-ch-heli)';
    if (channel === 'plane' || channel === 'air') return 'var(--ui-ch-plane)';
    return 'var(--ui-ch-ground)';
  }

  function resolveDeployChannelHex(channel) {
    if (channel === 'heli') return '#64b5f6';
    if (channel === 'plane' || channel === 'air') return '#c084fc';
    return '#48c78e';
  }

  function createHeavyFlyCardEl(rec, { width = 112, height = 116, isRecall = false } = {}) {
    const profile = resolveCardWeightProfile(rec);
    const roleTag = DEPLOY_ROLE_TAG_MAP[rec?.iconKind] || (rec?.channel === 'plane' ? '固定翼' : (rec?.channel === 'heli' ? '旋翼' : '单位'));
    const el = document.createElement('div');
    el.className = `ui-fly-card${isRecall ? ' is-recall' : ''}`;
    el.dataset.channel = rec?.channel || 'ground';
    el.style.width = `${Math.round(width)}px`;
    el.style.height = `${Math.round(height)}px`;

    const sheen = document.createElement('div');
    sheen.className = 'ui-fly-sheen';
    const top = document.createElement('div');
    top.className = 'ui-fly-card-top';
    const actTag = document.createElement('span');
    actTag.className = 'ui-fly-card-tag';
    actTag.textContent = isRecall ? '↑ 撤回' : `↓ ${profile.label}`;
    const rTag = document.createElement('span');
    rTag.className = 'ui-fly-card-tag';
    rTag.textContent = roleTag;
    top.append(actTag, rTag);

    const spriteArt = createVehiclePortraitEl(rec?.slug || '', {
      kind: rec?.iconKind || 'ifv',
      stageClass: 'ui-fly-card-art',
      fallback: false,
    });

    const nameEl = document.createElement('span');
    nameEl.className = 'ui-fly-card-name';
    nameEl.textContent = rec?.name || rec?.slug || '';

    el.append(sheen, top, spriteArt, nameEl);
    return el;
  }

  function syncDeployLayoutMode() {
    if (!hudGridEl) return;
    const isGamepad = document.body.dataset.inputMode === 'gamepad';
    const mode = rt.v.interaction?.getState?.()?.mode || 'play';
    const isPickMode = !isGamepad && mode === 'deploy';
    const isTableMode = !isGamepad && Boolean(state.deployOpen) && !isPickMode;

    const prevTable = hudGridEl.classList.contains('is-deploy-table');
    const prevPick = hudGridEl.classList.contains('is-deploy-pick');
    hudGridEl.classList.toggle('is-deploy-table', isTableMode);
    hudGridEl.classList.toggle('is-deploy-pick', isPickMode);

    if (isTableMode && state.deckExpanded) {
      state.deckExpanded = false;
      renderCardDeck();
    }

    if (deployPickBannerEl) {
      if (isPickMode) {
        const pickSlug = rt.v.interaction?.getState?.()?.deploySlug || '';
        const rec = rt.v.deployCatalogCache.find(it => it.slug === pickSlug);
        const pickName = resolveDeployCardDisplayName(rec) || pickSlug || '增援单位';
        const dotEl = document.getElementById('deploy-pick-dot');
        const titleEl = document.getElementById('deploy-pick-title');
        const cargoManifest = rt.v.activePickCargoItems && rt.v.activePickCargoItems.length > 0
          ? evaluateAirdropCargoManifest(rt.v.activePickCargoItems, rt.v.deployCargoPreferredTier)
          : null;
        if (dotEl) dotEl.style.background = resolveDeployChannelColor(cargoManifest ? 'ground' : (rec?.channel || 'ground'));
        if (titleEl) {
          if (cargoManifest && cargoManifest.isMixed) {
            const names = [...new Set(rt.v.activePickCargoItems.map(it => it.name || it.slug))];
            titleEl.textContent = `混编空投：${names.join(' + ')}`;
          } else {
            titleEl.textContent = `部署 ${pickName}`;
          }
          titleEl.title = titleEl.textContent;
        }
        syncDeployPickQtyUi(pickSlug);
        deployPickBannerEl.hidden = false;
      } else {
        deployPickBannerEl.hidden = true;
      }
    }

    if (!deployTableResizeObserverBound && typeof ResizeObserver !== 'undefined') {
      const midEl = deployDrawerEl?.closest('.scv-hud-middle');
      if (midEl) {
        deployTableResizeObserverBound = true;
        const ro = new ResizeObserver(() => {
          if (hudGridEl.classList.contains('is-deploy-table') && state.deployOpen) {
            syncDeployTableGridMetrics();
          }
        });
        ro.observe(midEl);
        const deckEl = document.getElementById('hud-card-deck');
        const shoulderEl = document.getElementById('hud-cg-shoulder');
        if (deckEl) ro.observe(deckEl);
        if (shoulderEl) ro.observe(shoulderEl);
      }
    }

    if (isTableMode) {
      syncDeployTableGridMetrics();
    } else {
      rt.v.lastDeployTableRenderMs = 0;
      rt.fn.closeAirliftFlyout?.(true);
      rt.fn.hideDeployHoverPop?.(true);
      syncDeployTableGridMetrics();
    }

    if (prevTable !== isTableMode || prevPick !== isPickMode) {
      const curCnt = (state.deckExpanded && state.deckExpandView === 'single')
        ? rt.v.lastDeckSingleUnits.length
        : rt.v.lastDeckGroups.length;
      syncDeckGeometryAndWidth(curCnt);
      window.setTimeout(() => {
        const cnt2 = (state.deckExpanded && state.deckExpandView === 'single')
          ? rt.v.lastDeckSingleUnits.length
          : rt.v.lastDeckGroups.length;
        syncDeckGeometryAndWidth(cnt2);
        if (hudGridEl.classList.contains('is-deploy-table')) {
          syncDeployTableGridMetrics();
        }
      }, 260);
    }
  }

  function findBottomHandCardBySlug(slug) {
    const gridEl = document.getElementById('hud-cards-grid');
    if (!gridEl || !slug) return null;
    return gridEl.querySelector(`.scv-unit-card[data-slug="${CSS.escape(slug)}"]:not(.is-leaving)`);
  }

  function findUpperDeployCardBySlug(slug) {
    const listEl = document.getElementById('deploy-vehicle-list');
    if (!listEl || !slug) return null;
    return listEl.querySelector(`.ui-portrait-card[data-slug="${CSS.escape(slug)}"]`);
  }

  function computeNextBottomCardTargetRect(slug, extraSlotOffset = 0) {
    const gridEl = document.getElementById('hud-cards-grid');
    const deckEl = document.getElementById('hud-card-deck');
    const existingCard = findBottomHandCardBySlug(slug);
    if (existingCard) {
      existingCard.scrollIntoView({ behavior: 'auto', inline: 'nearest', block: 'nearest' });
      const r = existingCard.getBoundingClientRect();
      if (r.width >= 20 && r.height >= 40) {
        return { left: r.left, top: r.top, width: r.width, height: r.height, isExisting: true };
      }
    }

    const isCompact = host.dataset.uiSize === 'compact' || (host.clientWidth || 1280) <= 1380;
    const isXl = host.dataset.uiSize === 'xl';
    const fallbackCardW = isCompact ? 60 : (isXl ? 76 : 68);
    const slotOffset = Math.max(0, Number(extraSlotOffset) || 0);

    if (gridEl) {
      const gridCs = getComputedStyle(gridEl);
      const gap = parseFloat(gridCs.columnGap || gridCs.gap) || 6;
      const padLeft = parseFloat(gridCs.paddingLeft) || 0;
      const padRight = parseFloat(gridCs.paddingRight) || 0;
      const padTop = parseFloat(gridCs.paddingTop) || 0;
      const padBottom = parseFloat(gridCs.paddingBottom) || 0;

      if (gridEl.scrollWidth > gridEl.clientWidth + 1) {
        gridEl.scrollLeft = gridEl.scrollWidth;
      }
      const gridRect = gridEl.getBoundingClientRect();
      const visibleCards = [...gridEl.querySelectorAll('.scv-unit-card:not(.is-leaving)')];
      if (visibleCards.length > 0) {
        const lastCard = visibleCards[visibleCards.length - 1];
        const lastRect = lastCard.getBoundingClientRect();
        const cardW = lastRect.width >= 20 ? lastRect.width : fallbackCardW;
        const cardH = lastRect.height >= 40
          ? lastRect.height
          : Math.max(76, gridRect.height - padTop - padBottom);
        const rawLeft = lastRect.right + gap + slotOffset * (cardW + gap);
        const maxLeft = Math.max(gridRect.left + padLeft, gridRect.right - padRight - cardW);
        return {
          left: Math.min(rawLeft, maxLeft),
          top: lastRect.top,
          width: cardW,
          height: cardH,
          isExisting: false,
        };
      }
      const cardH = Math.max(76, gridRect.height - padTop - padBottom);
      const rawLeft = gridRect.left + padLeft + slotOffset * (fallbackCardW + gap);
      const maxLeft = Math.max(gridRect.left + padLeft, gridRect.right - padRight - fallbackCardW);
      return {
        left: Math.min(rawLeft, maxLeft),
        top: gridRect.top + padTop,
        width: fallbackCardW,
        height: cardH,
        isExisting: false,
      };
    }

    const dRect = deckEl?.getBoundingClientRect()
      || { left: window.innerWidth * 0.5 - 40, top: window.innerHeight - 110, width: 80, height: 96 };
    return {
      left: dRect.left + 12 + slotOffset * (fallbackCardW + 6),
      top: dRect.top + 32,
      width: fallbackCardW,
      height: 94,
      isExisting: false,
    };
  }

  rt.fn.computeNextBottomCardTargetRect = computeNextBottomCardTargetRect;
  rt.fn.createHeavyFlyCardEl = createHeavyFlyCardEl;
  rt.fn.ensureDeployCatalogLoaded = ensureDeployCatalogLoaded;
  rt.fn.findBottomHandCardBySlug = findBottomHandCardBySlug;
  rt.fn.findUpperDeployCardBySlug = findUpperDeployCardBySlug;
  rt.fn.getCachedDeploySpec = getCachedDeploySpec;
  rt.fn.getCardLiveDeployState = getCardLiveDeployState;
  rt.fn.patchDeployCardsQuotaInPlace = patchDeployCardsQuotaInPlace;
  rt.fn.renderDeployList = renderDeployList;
  rt.fn.resolveDeckCardDisplayName = resolveDeckCardDisplayName;
  rt.fn.resolveDeployCardDisplayName = resolveDeployCardDisplayName;
  rt.fn.setDeployInspectSlug = setDeployInspectSlug;
  rt.fn.syncDeployLayoutMode = syncDeployLayoutMode;
  rt.fn.syncDeployQuotaBadge = syncDeployQuotaBadge;
  rt.fn.syncDeployTableGridMetrics = syncDeployTableGridMetrics;

  return {
    mount() {

      btnInspectPickEl?.addEventListener('click', () => {
        if (!rt.v.deployInspectSlug) return;
        const slug = rt.v.deployInspectSlug;
        setDeployInspectSlug(null, { toggle: false, instant: true });
        enterDeployPickFlow(slug);
      });

      if (deployVehicleListEl) {
        deployVehicleListEl.addEventListener('pointerover', (ev) => {
          const card = ev.target?.closest?.('.ui-portrait-card[data-slug]');
          const nextHover = card?.dataset?.slug || null;
          if (nextHover !== rt.v.deployHoverSlug) {
            rt.v.deployHoverSlug = nextHover;
            syncDeployTransportDockUi();
          }
        });
        deployVehicleListEl.addEventListener('mouseleave', () => {
          if (rt.v.deployHoverSlug) {
            rt.v.deployHoverSlug = null;
            syncDeployTransportDockUi();
          }
        });
      }
    },
  };
}
