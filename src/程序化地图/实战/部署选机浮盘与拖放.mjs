// 路线 A 左上极简发牌侧栏交互：3 机选运力浮盘、详情悬停浮卡、老手直拖甩牌与键盘/滚轮桥接
import { resolveDeployCategory } from '/src/程序化地图/场景运行.mjs';
import {
  createVehiclePortraitEl,
  ensurePortraitAtlasLoaded,
  getPortraitAtlasState,
  playUiSfx,
  toggleOverlayMotion,
  attachPointerSpotlight,
} from '/ui/交互控件.mjs';
import {
  createHudIconSvg,
  createSilhouetteSvg,
  createWeaponIconSvg,
  resolveWeaponIconKind,
} from '/ui/图标与标绘.mjs';
import { resolveAirdropPayloadQuota } from '/src/程序化地图/运输机空投.mjs';
import { computeDeploymentQuote, resolveUnitDeployCost } from '/src/程序化地图/经济与增援规则.mjs';
import {
  V004_ROTOR_TIER_ORDER,
  V004_ROTOR_AIRSPACE_CAP,
  normalizeRotorTier,
  getRotorTierProfile,
  estimateRotorTierArrivalSec,
  computeRotorPercentageFreight,
} from '/src/程序化地图/空运三档与特种支援规则.mjs';

const CARRIER_CLAY_SLUGS = Object.freeze({
  ch47: 'US_Ch47',
  ch53: 'US_CH53K',
  v22: 'US_MV-22_b',
});

const TIER_META_UI = Object.freeze({
  ch47: {
    id: 'ch47',
    name: 'CH-47 支奴干',
    shortName: 'CH-47',
    tag: '经济投送',
    cssClass: 'tier-ch47',
    badgeClass: 'is-tier-ch47',
    hex: '#38e5c0',
  },
  ch53: {
    id: 'ch53',
    name: 'CH-53K 种马王',
    shortName: 'CH-53K',
    tag: '标准投送',
    cssClass: 'tier-ch53',
    badgeClass: 'is-tier-ch53',
    hex: '#f0d372',
  },
  v22: {
    id: 'v22',
    name: 'V-22 鱼鹰',
    shortName: 'V-22',
    tag: '落地击退尸群',
    cssClass: 'tier-v22',
    badgeClass: 'is-tier-v22',
    hex: '#ff8c3a',
  },
});

export function describeRotorLanding(tier) {
  const effect = getRotorTierProfile(tier).downwashImpulse;
  return effect ? `载荷落地时，旋翼气流会推开落点周围 ${effect.radiusM} 米内的丧尸，并使其减速 ${effect.slowSec} 秒。` : '';
}

export function rotorFreightRateText(tier) {
  const rate = getRotorTierProfile(tier).freightRate;
  return rate ? `运费 ${Math.round(rate * 100)}%` : '免运费';
}

export function isGroundAirliftChannel(channel = 'ground') {
  return channel === 'ground' || channel === 'special';
}

export function getCostBadgeIconSvg(channel = 'ground', iconKind = '') {
  if (isGroundAirliftChannel(channel)) {
    return '<i class="scv-cost-dot" aria-hidden="true"></i>';
  }
  if (typeof document !== 'undefined') {
    const silKind = channel === 'heli'
      ? (iconKind === 'trans_heli' ? 'trans_heli' : 'attack_heli')
      : (iconKind === 'fighter' ? 'fighter' : (iconKind === 'uav' ? 'uav' : 'cas'));
    return createSilhouetteSvg(silKind, { size: 11, className: 'scv-cost-ico' }).outerHTML;
  }
  return '<i class="scv-cost-dot" aria-hidden="true"></i>';
}

export function getTierBadgeCssClass(channel = 'ground', tier = 'ch53') {
  if (!isGroundAirliftChannel(channel)) return 'is-air-self';
  const norm = normalizeRotorTier(tier || 'ch53');
  return TIER_META_UI[norm]?.badgeClass || 'is-tier-ch53';
}

let clayAtlasPromise = null;
let clayAtlasMeta = null;

function ensureClayAtlasLoaded() {
  if (clayAtlasMeta) return Promise.resolve(clayAtlasMeta);
  if (clayAtlasPromise) return clayAtlasPromise;
  clayAtlasPromise = fetch('/portraits/atlas/portraits-atlas.json', { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null))
    .then(manifest => {
      if (!manifest || !manifest.slots) return null;
      clayAtlasMeta = {
        cols: Math.max(2, Number(manifest.cols) || 12),
        rows: Math.max(2, Number(manifest.rows) || 11),
        slots: new Map(Object.entries(manifest.slots)),
      };
      return clayAtlasMeta;
    })
    .catch(() => null);
  return clayAtlasPromise;
}

function applyClayMetaToNode(containerEl, slug, meta) {
  if (!containerEl || !slug || !meta?.slots) return false;
  const slot = meta.slots.get(String(slug));
  if (!Array.isArray(slot) || slot.length < 2) return false;
  const col = Number(slot[0]) || 0;
  const row = Number(slot[1]) || 0;
  const xCss = `${((col / (meta.cols - 1)) * 100).toFixed(6)}%`;
  const yCss = `${((row / (meta.rows - 1)) * 100).toFixed(6)}%`;
  const stage = containerEl.querySelector?.('.ui-veh-sprite-stage') || (containerEl.classList?.contains('ui-veh-sprite-stage') ? containerEl : null);
  const sprite = stage?.querySelector?.('.ui-veh-sprite') || containerEl.querySelector?.('.ui-veh-sprite');
  if (!sprite) return false;
  sprite.style.setProperty('--sp-x', xCss);
  sprite.style.setProperty('--sp-y', yCss);
  sprite.classList.add('is-ready');
  sprite.classList.remove('is-poster');
  if (stage) {
    stage.classList.add('has-sprite');
    stage.classList.remove('is-poster');
    stage.dataset.portraitMode = 'clay';
  }
  return true;
}

export function applyClayPortraitToContainer(containerEl, slug) {
  if (!containerEl || !slug) return;
  if (clayAtlasMeta) {
    applyClayMetaToNode(containerEl, slug, clayAtlasMeta);
    if (!getPortraitAtlasState().posterReady) {
      ensurePortraitAtlasLoaded().then(() => {
        if (clayAtlasMeta && containerEl.isConnected) {
          applyClayMetaToNode(containerEl, slug, clayAtlasMeta);
        }
      });
    }
    return;
  }
  Promise.all([ensureClayAtlasLoaded(), ensurePortraitAtlasLoaded()]).then(([meta]) => {
    if (meta && containerEl.isConnected) {
      applyClayMetaToNode(containerEl, slug, meta);
    }
  });
}

export function registerDeployFlyoutAndDragModule(rt) {
  const {
    DEPLOY_ROLE_TAG_MAP,
    b1Manifest,
    combatSystem,
    deployDrawerEl,
    deployFilterState,
    escStack,
    host,
    hudGridEl,
    physicsEngine,
    state,
    transportAirdrop,
  } = rt;

  const deployVehicleFlow = (...args) => rt.fn.deployVehicleFlow(...args);
  const enterDeployPickFlow = (...args) => rt.fn.enterDeployPickFlow(...args);
  const getCachedDeploySpec = (...args) => rt.fn.getCachedDeploySpec(...args);
  const getCardLiveDeployState = (...args) => rt.fn.getCardLiveDeployState(...args);
  const pulseTopbarEconomyShortage = (...args) => rt.fn.pulseTopbarEconomyShortage(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const resolveCardEconomyDisplay = (...args) => rt.fn.resolveCardEconomyDisplay(...args);
  const resolveDeployBatchLimits = (...args) => rt.fn.resolveDeployBatchLimits(...args);
  const resolveDeployCardDisplayName = (...args) => rt.fn.resolveDeployCardDisplayName(...args);
  const setDeployDockLockedTier = (...args) => rt.fn.setDeployDockLockedTier(...args);
  const shouldEnforceEconomy = (...args) => rt.fn.shouldEnforceEconomy(...args);

  const flyoutEl = document.getElementById('airlift-flyout');
  const hoverPopEl = document.getElementById('deploy-hover-pop');
  const dragGhostEl = document.getElementById('deploy-drag-ghost');
  const cursorTagEl = document.getElementById('deploy-drag-cursor-tag');

  let flyoutState = null; // { slug, rec, anchorEl, dom }
  let hoverPopTimer = 0;
  let hoverPopState = null; // { slug, pinned, anchorEl }
  let activeDrag = null;
  let lastWheelCycleAt = 0;
  let lastPricePulseTimer = 0;
  let escRegistered = false;
  let flyoutSpotlightHandle = null;

  function isGamepadMode() {
    return document.body.dataset.inputMode === 'gamepad';
  }

  function isDesktopLeftRailActive() {
    return !isGamepadMode() && Boolean(state.deployOpen) && Boolean(hudGridEl?.classList.contains('is-deploy-table'));
  }

  /** 三档实飞到达秒数（口径与落点标绘、运输机实际航迹同源 estimateGroundAirliftArrival）。 */
  function estimateTierEtaSec(tier, rec, worldPt = null) {
    const bounds = physicsEngine?.b3Manifest?.bounds || b1Manifest.bounds;
    const x = Number.isFinite(worldPt?.x) ? worldPt.x : (Number.isFinite(state.center?.x) ? state.center.x : 0);
    const z = Number.isFinite(worldPt?.z) ? worldPt.z : (Number.isFinite(state.center?.z) ? state.center.z : 85);
    const info = { slug: rec?.slug, iconKind: rec?.iconKind || 'ifv', deployCategory: rec?.deployCategory || resolveDeployCategory(rec) };
    return estimateRotorTierArrivalSec(tier, x, z, info, { bounds });
  }

  function getEconomyStatus() {
    const snap = combatSystem?.getEconomySnapshot?.() || null;
    const enforce = shouldEnforceEconomy() && Boolean(snap);
    const isInfinite = !enforce || Boolean(snap?.sandboxInfinitePoints);
    return {
      balance: Number(snap?.balance) || 0,
      isInfinite,
    };
  }

  function rememberRotorTier(nextTier, { pulseCards = false, notify = false } = {}) {
    const normalized = normalizeRotorTier(nextTier || 'ch53');
    const prev = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
    setDeployDockLockedTier(normalized);
    if (pulseCards && deployDrawerEl) {
      if (lastPricePulseTimer) window.clearTimeout(lastPricePulseTimer);
      deployDrawerEl.classList.remove('is-tier-pulsing');
      void deployDrawerEl.offsetWidth;
      deployDrawerEl.classList.add('is-tier-pulsing');
      lastPricePulseTimer = window.setTimeout(() => {
        lastPricePulseTimer = 0;
        deployDrawerEl.classList.remove('is-tier-pulsing');
      }, 360);
    }
    if (notify && prev !== normalized) {
      const meta = TIER_META_UI[normalized];
      pushHudToast(`默认运输机已切换为 ${meta.name}`, `${rotorFreightRateText(normalized)} · 地面单位已按此方案报价`, meta.hex);
    }
    return normalized;
  }

  function syncFlyoutCardHighlight() {
    const listEl = document.getElementById('deploy-vehicle-list');
    if (!listEl) return;
    const openSlug = flyoutState?.slug || '';
    for (const card of listEl.querySelectorAll('.ui-portrait-card[data-slug]')) {
      card.classList.toggle('is-flyout-open', Boolean(openSlug && card.dataset.slug === openSlug));
    }
  }

  function hideDeployHoverPop(force = true, immediate = false) {
    if (hoverPopTimer) {
      window.clearTimeout(hoverPopTimer);
      hoverPopTimer = 0;
    }
    if (!force && hoverPopState?.pinned) return;
    hoverPopState = null;
    if (hoverPopEl) {
      hoverPopEl.classList.remove('is-pinned');
      delete hoverPopEl.dataset.lastPosKey;
      toggleOverlayMotion(null, hoverPopEl, false, { immediate, exitDurationMs: 145 });
    }
  }

  function positionAsideNextToRail(el, anchorEl) {
    if (!el || !deployDrawerEl) return;
    const slugHint = el === flyoutEl ? flyoutState?.slug : (el === hoverPopEl ? hoverPopState?.slug : null);
    let resolvedAnchor = anchorEl;
    if ((!resolvedAnchor || !resolvedAnchor.isConnected) && slugHint && typeof CSS !== 'undefined') {
      resolvedAnchor = document.querySelector(`#deploy-vehicle-list .ui-portrait-card[data-slug="${CSS.escape(slugHint)}"]`) || resolvedAnchor;
    }
    const hostRect = host?.getBoundingClientRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const railRect = deployDrawerEl.getBoundingClientRect();
    const anchorRect = (resolvedAnchor && resolvedAnchor.isConnected)
      ? resolvedAnchor.getBoundingClientRect()
      : railRect;
    const popW = el.offsetWidth || 274;
    const popH = el.offsetHeight || 220;

    let leftPx = railRect.right - hostRect.left + 10;
    if (leftPx + popW > hostRect.width - 12) {
      leftPx = Math.max(12, hostRect.width - popW - 12);
    }
    const anchorCenterY = anchorRect.top + anchorRect.height * 0.5 - hostRect.top;
    const minTop = 44;
    let maxTop = Math.max(minTop, hostRect.height - popH - 14);
    const deckEl = document.getElementById('hud-card-deck');
    if (deckEl && !deckEl.hidden && getComputedStyle(deckEl).display !== 'none') {
      const dr = deckEl.getBoundingClientRect();
      if (dr.width > 0 && leftPx < dr.right - hostRect.left + 8) {
        const deckTopLocal = dr.top - hostRect.top - popH - 10;
        if (deckTopLocal >= minTop) {
          maxTop = Math.min(maxTop, deckTopLocal);
        }
      }
    }
    const topPx = Math.max(minTop, Math.min(maxTop, Math.round(anchorCenterY - popH * 0.5)));
    const arrowY = Math.max(22, Math.min(popH - 22, Math.round(anchorCenterY - topPx)));

    const rLeft = Math.round(leftPx);
    const rTop = Math.round(topPx);
    const posKey = `${rLeft}|${rTop}|${arrowY}`;
    if (el.dataset.lastPosKey === posKey) return;
    el.dataset.lastPosKey = posKey;
    el.style.left = `${rLeft}px`;
    el.style.top = `${rTop}px`;
    el.style.setProperty('--af-arrow-y', `${arrowY}px`);
  }

  function pickSpecKpi(spec, keywords) {
    const list = Array.isArray(spec?.kpis) ? spec.kpis : [];
    for (const kw of keywords) {
      const hit = list.find(it => String(it?.k || '').includes(kw));
      if (hit && hit.v) return String(hit.v);
    }
    return '';
  }

  function showDeployHoverPop(rec, anchorEl, { pinned = false } = {}) {
    if (!hoverPopEl || !rec || activeDrag || !isDesktopLeftRailActive()) return;
    if (!pinned && flyoutState) return;
    if (pinned && flyoutState) closeAirliftFlyout(true, { immediate: true });

    const spec = getCachedDeploySpec(rec);
    const live = getCardLiveDeployState(rec);
    const eco = resolveCardEconomyDisplay(rec);
    const name = resolveDeployCardDisplayName(rec);
    const roleTag = DEPLOY_ROLE_TAG_MAP[rec.iconKind] || (rec.channel === 'plane' ? '固定翼' : (rec.channel === 'heli' ? '旋翼' : '单位'));
    const hpVal = Number(spec?.maxHp) || Number(spec?.hp) || Number(rec.hp) || 0;
    const moveVal = pickSpecKpi(spec, ['机动', '航速'])
      || (Number(spec?.speedKmh || rec.speedKmh) > 0 ? `${Math.round(Number(spec?.speedKmh || rec.speedKmh))} km/h` : '--');
    const armorVal = pickSpecKpi(spec, ['装甲']) || rec.armorText || '--';
    const fuelVal = pickSpecKpi(spec, ['续航', '余油']) || '--';
    const burnVal = pickSpecKpi(spec, ['油耗']) || '--';
    const weps = (spec?.weapons || []).slice(0, spec?.channel === 'plane' ? 4 : 3);
    const caps = Array.isArray(spec?.caps) ? spec.caps.slice(0, 3) : [];
    const isPlane = rec.channel === 'plane';
    const isHeli = rec.channel === 'heli';

    hoverPopEl.innerHTML = '';
    hoverPopEl.dataset.channel = rec.channel || 'ground';
    hoverPopEl.classList.toggle('is-pinned', Boolean(pinned));

    const head = document.createElement('div');
    head.className = 'dhp-head';
    const dhpThumb = createVehiclePortraitEl(rec.slug, {
      kind: rec.iconKind || 'ifv',
      stageClass: 'dhp-thumb',
      iconSize: 36,
      alt: name,
    });
    head.append(dhpThumb);
    applyClayPortraitToContainer(dhpThumb, rec.slug);
    const titleWrap = document.createElement('div');
    titleWrap.className = 'dhp-title-wrap';
    titleWrap.innerHTML = `
      <div class="dhp-title-row">
        <strong>${name}</strong>
        <span class="dhp-role ui-mono">${roleTag}</span>
      </div>
      <div class="dhp-sub">${eco.tooltipCost}</div>
    `;
    head.append(titleWrap);
    hoverPopEl.append(head);

    const stats = document.createElement('div');
    stats.className = `dhp-stats ui-mono${(!isPlane && !isHeli) ? ' is-grid-2x2' : ''}`;
    const quotaTxt = live.catQuotaInfo ? `${live.catQuotaInfo.count}/${live.catQuotaInfo.quota}` : '--';
    if (isPlane) {
      stats.innerHTML = `
        <div><span>满油续航</span><b>${fuelVal}</b></div>
        <div><span>油耗倍率</span><b>${burnVal}</b></div>
        <div><span>兵种名额</span><b>${quotaTxt}</b></div>
      `;
    } else if (isHeli) {
      stats.innerHTML = `
        <div><span>耐久</span><b>${hpVal > 0 ? hpVal : '--'}</b></div>
        <div><span>航速</span><b>${moveVal}</b></div>
        <div><span>兵种名额</span><b>${quotaTxt}</b></div>
      `;
    } else {
      stats.innerHTML = `
        <div><span title="动能防护 / 化学能防护">装甲（动能/化学能）</span><b>${armorVal}</b></div>
        <div><span>公路速度</span><b>${moveVal}</b></div>
        <div><span>耐久</span><b>${hpVal > 0 ? hpVal : '--'}</b></div>
        <div><span>兵种名额</span><b>${quotaTxt}</b></div>
      `;
    }
    hoverPopEl.append(stats);

    if (caps.length > 0) {
      const capsWrap = document.createElement('div');
      capsWrap.className = 'dhp-caps';
      for (const cap of caps) {
        const score = Math.max(1, Math.min(10, Math.round(Number(cap?.score) || 5)));
        const tone = cap?.tone || 'select';
        const row = document.createElement('div');
        row.className = 'dhp-cap-row';
        const lbl = document.createElement('span');
        lbl.className = 'dhp-cap-lbl';
        lbl.textContent = cap?.k || '战力';
        const pips = document.createElement('span');
        pips.className = 'ui-rating-pips';
        pips.setAttribute('aria-label', `${cap?.k || '评分'} ${score}/10`);
        for (let i = 0; i < 10; i += 1) {
          const pip = document.createElement('i');
          pip.className = `ui-rating-pip${i < score ? ' is-lit' : ''}`;
          pip.dataset.tone = tone;
          pips.append(pip);
        }
        const num = document.createElement('b');
        num.className = 'dhp-cap-val ui-mono';
        num.textContent = String(score);
        row.append(lbl, pips, num);
        capsWrap.append(row);
      }
      hoverPopEl.append(capsWrap);
    }

    if (weps.length > 0) {
      const wepList = document.createElement('div');
      wepList.className = 'dhp-weps';
      for (const w of weps) {
        const row = document.createElement('div');
        row.className = 'dhp-wep-row';
        const left = document.createElement('span');
        left.className = 'dhp-wep-left';
        const icoSvg = createWeaponIconSvg(resolveWeaponIconKind(w.kind), { size: 13, className: 'dhp-wep-ico' });
        const nameSpan = document.createElement('span');
        nameSpan.className = 'dhp-wep-name';
        nameSpan.textContent = w.name || w.roleTag || '主武器';
        left.append(icoSvg, nameSpan);
        const rngSpan = document.createElement('span');
        rngSpan.className = 'dhp-wep-rng ui-mono';
        const rngVal = Number(w.maxRangeM || w.rangeM) || 0;
        rngSpan.textContent = rngVal > 0 ? `${Math.round(rngVal)}m` : '';
        row.append(left, rngSpan);
        wepList.append(row);
      }
      hoverPopEl.append(wepList);
    }

    const foot = document.createElement('div');
    foot.className = 'dhp-foot';
    foot.textContent = isGroundAirliftChannel(rec.channel)
      ? '点击选择运输方案，或拖到地图按默认方案部署'
      : '点击后在地图上选点，或拖到战场呼叫';
    hoverPopEl.append(foot);

    hoverPopState = { slug: rec.slug, pinned: Boolean(pinned), anchorEl };
    delete hoverPopEl.dataset.lastPosKey;
    toggleOverlayMotion(null, hoverPopEl, true);
    positionAsideNextToRail(hoverPopEl, anchorEl);
  }

  function scheduleDeployHoverPop(rec, anchorEl) {
    if (hoverPopTimer) window.clearTimeout(hoverPopTimer);
    if (!rec || activeDrag || flyoutState || hoverPopState?.pinned || !isDesktopLeftRailActive()) return;
    hoverPopTimer = window.setTimeout(() => {
      hoverPopTimer = 0;
      showDeployHoverPop(rec, anchorEl, { pinned: false });
    }, 220);
  }

  function closeAirliftFlyout(silent = false, { immediate = false } = {}) {
    if (!flyoutState && (!flyoutEl || flyoutEl.hidden)) return false;
    flyoutState = null;
    flyoutSpotlightHandle?.destroy?.();
    flyoutSpotlightHandle = null;
    syncFlyoutCardHighlight();
    if (flyoutEl) {
      delete flyoutEl.dataset.patchSig;
      delete flyoutEl.dataset.lastPosKey;
      toggleOverlayMotion(null, flyoutEl, false, {
        immediate: Boolean(immediate || silent),
        exitDurationMs: 155,
        onClosed: () => {
          if (!flyoutState && flyoutEl && flyoutEl.hidden) {
            flyoutEl.innerHTML = '';
          }
        },
      });
    }
    if (!silent && rt.v.activePrefs?.sfxEnabled) playUiSfx?.('back');
    return true;
  }

  function pickFromFlyout(rec, tierId) {
    if (!rec) return false;
    const tier = normalizeRotorTier(tierId);
    const eco = getEconomyStatus();
    const unitCost = resolveUnitDeployCost(rec);
    const freight = computeRotorPercentageFreight(unitCost, tier);
    const total = unitCost + freight;
    if (!eco.isInfinite && total > eco.balance) {
      pulseTopbarEconomyShortage();
      pushHudToast('增援点数不足', `${resolveDeployCardDisplayName(rec)} (${TIER_META_UI[tier].shortName}) 需 ${total} 点，仍缺 ${total - eco.balance} 点`, 'var(--ui-state-danger)');
      return false;
    }
    rememberRotorTier(tier, { pulseCards: true });
    closeAirliftFlyout(true);
    if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
    enterDeployPickFlow(rec.slug, { preferredTier: tier });
    return true;
  }

  function collectFlyoutSnapshot(rec) {
    const unitCost = resolveUnitDeployCost(rec);
    const activeDefault = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
    const eco = getEconomyStatus();
    const fleet = transportAirdrop?.getFleetAvailability?.() || null;
    const ra = fleet?.rotorAirspace || {
      used: fleet?.globalDeliveringCount || 0,
      cap: V004_ROTOR_AIRSPACE_CAP,
      remaining: fleet?.globalRemaining ?? 8,
      slots: [],
    };
    const catKey = rec.deployCategory || resolveDeployCategory(rec);
    const rows = V004_ROTOR_TIER_ORDER.map((tierId) => {
      const meta = TIER_META_UI[tierId];
      const spec = resolveAirdropPayloadQuota({
        slug: rec.slug,
        iconKind: rec.iconKind || 'ifv',
        deployCategory: catKey,
      }, tierId);
      const freight = computeRotorPercentageFreight(unitCost, tierId);
      const total = unitCost + freight;
      const etaSec = estimateTierEtaSec(tierId, rec);
      const isLastUsed = tierId === activeDefault;
      const isTandem = Number(spec?.aircraftPerVehicle) >= 2;
      const neededSlots = isTandem ? 2 : 1;
      const isShort = !eco.isInfinite && total > eco.balance;
      const isAirspaceFull = ra.remaining < neededSlots;
      const freightText = freight > 0 ? `${eco.isInfinite ? '参考运费' : '运费'} ${freight} 点` : '免运费';
      const priceText = eco.isInfinite ? '免扣点数' : `合计 ${total} 点`;
      const etaText = `约 ${etaSec} 秒送达`;
      const statusText = [
        isShort ? `还差 ${total - eco.balance} 点` : '',
        isAirspaceFull ? `空位不足，需 ${neededSlots} 个` : '',
      ].filter(Boolean).join(' · ');
      const description = [
        `${meta.name}${isLastUsed ? '（默认）' : ''}`,
        isTandem ? '两架运输机合吊一个单位' : '单机运输',
        priceText, freightText, `按当前画面中心估算，${etaText}，选点后随位置更新`, statusText, describeRotorLanding(tierId),
      ].filter(Boolean).join('。');
      return {
        tierId,
        meta,
        isLastUsed,
        isTandem,
        isShort,
        isAirspaceFull,
        priceText, freightText, etaText, statusText, description,
      };
    });
    const pipSig = Array.from({ length: ra.cap || 8 }, (_, i) => ra.slots?.[i]?.colorHex || '').join(',');
    const sig = `${rec.slug}|${ra.used}/${ra.cap}|${pipSig}|${rows.map(u => u.description).join('|')}`;
    return { unitCost, ra, rows, sig };
  }

  function renderAirliftFlyoutContent({ isFreshOpen = false } = {}) {
    if (!flyoutEl || !flyoutState) return;
    const { rec, anchorEl } = flyoutState;
    const name = resolveDeployCardDisplayName(rec);
    const snap = collectFlyoutSnapshot(rec);
    const { unitCost, ra, rows, sig } = snap;

    flyoutEl.classList.toggle('is-fresh-open', Boolean(isFreshOpen));
    flyoutEl.innerHTML = '';

    const pointer = document.createElement('i');
    pointer.className = 'af-pointer';
    pointer.setAttribute('aria-hidden', 'true');
    flyoutEl.append(pointer);

    const head = document.createElement('div');
    head.className = 'af-head';
    head.innerHTML = `
      <div class="af-head-main">
        <strong class="af-unit-name">${name}</strong>
        <span class="af-unit-base ui-mono">基础费用 ${unitCost} 点</span>
      </div>
      <button type="button" class="af-close-btn" id="btn-airlift-flyout-close" title="关闭运输方案（Esc）" aria-label="关闭运输方案">✕</button>
    `;
    head.querySelector('#btn-airlift-flyout-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAirliftFlyout();
    });
    flyoutEl.append(head);

    flyoutSpotlightHandle?.destroy?.();
    flyoutSpotlightHandle = null;
    const list = document.createElement('div');
    list.className = 'af-list';
    const createdRows = [];
    const rowsByTier = new Map();

    rows.forEach((u, idx) => {
      const { tierId, meta } = u;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `af-row ui-spotlight ${meta.cssClass}${u.isLastUsed ? ' is-last-used' : ''}${u.isShort ? ' is-shortage' : ''}${u.isAirspaceFull ? ' is-airspace-full' : ''}`;
      row.dataset.flyoutTier = tierId;
      row.dataset.flyoutSlug = rec.slug;
      row.style.setProperty('--af-stagger-i', String(idx));

      row.title = u.description;
      row.setAttribute('aria-label', `按 ${idx + 1} 选择 ${u.description}`);

      const kbdEl = document.createElement('span');
      kbdEl.className = 'af-kbd ui-mono';
      kbdEl.textContent = String(idx + 1);

      const craftBoxEl = document.createElement('span');
      craftBoxEl.className = 'af-craft-box';
      const craftSlug = CARRIER_CLAY_SLUGS[tierId] || 'US_CH53K';
      const craftStageEl = createVehiclePortraitEl(craftSlug, {
        kind: 'trans_heli',
        stageClass: 'af-craft-stage',
        iconSize: 30,
        alt: meta.name,
      });
      craftBoxEl.append(craftStageEl);
      applyClayPortraitToContainer(craftStageEl, craftSlug);
      const x2Badge = document.createElement('span');
      x2Badge.className = 'af-craft-x2 ui-mono';
      x2Badge.textContent = '双机吊运';
      x2Badge.hidden = !u.isTandem;
      craftBoxEl.append(x2Badge);

      const infoEl = document.createElement('span');
      infoEl.className = 'af-info';
      const nameLineEl = document.createElement('span');
      nameLineEl.className = 'af-name-line';
      const nameStrongEl = document.createElement('strong');
      nameStrongEl.textContent = meta.shortName;
      const lastTagEl = document.createElement('span');
      lastTagEl.className = 'af-last-tag';
      lastTagEl.textContent = '默认';
      lastTagEl.hidden = !u.isLastUsed;
      nameLineEl.append(nameStrongEl, lastTagEl);

      const subLineEl = document.createElement('span');
      subLineEl.className = 'af-sub-line';
      subLineEl.textContent = meta.tag;
      const statusEl = document.createElement('small');
      statusEl.className = 'af-status';
      statusEl.textContent = u.statusText;
      statusEl.hidden = !u.statusText;
      infoEl.append(nameLineEl, subLineEl, statusEl);

      const metricsEl = document.createElement('span');
      metricsEl.className = 'af-metrics ui-mono';
      const priceEl = document.createElement('strong');
      priceEl.className = 'af-price';
      priceEl.textContent = u.priceText;
      const freightEl = document.createElement('small');
      freightEl.className = 'af-eta';
      freightEl.textContent = u.freightText;
      const etaEl = document.createElement('small');
      etaEl.className = 'af-eta';
      etaEl.textContent = u.etaText;
      metricsEl.append(priceEl, freightEl, etaEl);

      row.append(kbdEl, craftBoxEl, infoEl, metricsEl);
      bindFlyoutRowInteraction(row, rec, tierId);
      list.append(row);
      createdRows.push(row);
      rowsByTier.set(tierId, {
        rowEl: row,
        lastTagEl,
        x2Badge,
        statusEl,
        freightEl,
        priceEl,
        etaEl,
      });
    });

    flyoutEl.append(list);
    flyoutSpotlightHandle = attachPointerSpotlight(createdRows);

    const foot = document.createElement('div');
    foot.className = 'af-foot';
    const airspaceWrap = document.createElement('span');
    airspaceWrap.className = 'af-airspace ui-mono';
    const airspaceTextEl = document.createElement('span');
    airspaceTextEl.textContent = `运输机占用 ${ra.used}/${ra.cap}`;
    airspaceWrap.title = '执行投送的旋翼运输机各占一个名额，双机吊运占两个名额。';
    const pipsWrap = document.createElement('span');
    pipsWrap.className = 'af-pips';
    pipsWrap.setAttribute('aria-hidden', 'true');
    const pipEls = [];
    for (let i = 0; i < (ra.cap || 8); i += 1) {
      const pip = document.createElement('i');
      const slot = ra.slots?.[i];
      if (slot?.colorHex) {
        pip.style.background = slot.colorHex;
        pip.style.opacity = '1';
      }
      pipsWrap.append(pip);
      pipEls.push(pip);
    }
    airspaceWrap.append(airspaceTextEl, pipsWrap);
    const hintEl = document.createElement('span');
    hintEl.className = 'af-hint';
    hintEl.textContent = '1–3 选运输机 · 拖到地图部署';
    foot.append(airspaceWrap, hintEl);
    flyoutEl.append(foot);

    flyoutState.dom = {
      slug: rec.slug,
      rowsByTier,
      airspaceTextEl,
      pipEls,
    };
    flyoutEl.dataset.patchSig = sig;
    delete flyoutEl.dataset.lastPosKey;

    toggleOverlayMotion(null, flyoutEl, true);
    positionAsideNextToRail(flyoutEl, anchorEl);
  }

  /**
   * 仅在动态数值变化时原地差量更新浮盘文字与样式，严禁高频重构 DOM 导致悬停动画打断或闪烁。
   */
  function patchAirliftFlyoutInPlace() {
    if (!flyoutState || !flyoutEl || flyoutEl.hidden) return false;
    const dom = flyoutState.dom;
    if (!dom || dom.slug !== flyoutState.slug) {
      renderAirliftFlyoutContent({ isFreshOpen: false });
      return true;
    }
    const { ra, rows, sig } = collectFlyoutSnapshot(flyoutState.rec);
    if (flyoutEl.dataset.patchSig === sig) return false;
    flyoutEl.dataset.patchSig = sig;

    for (const u of rows) {
      const refs = dom.rowsByTier.get(u.tierId);
      if (!refs) continue;
      refs.rowEl.classList.toggle('is-last-used', u.isLastUsed);
      refs.rowEl.classList.toggle('is-shortage', u.isShort);
      refs.rowEl.classList.toggle('is-airspace-full', u.isAirspaceFull);
      if (refs.lastTagEl.hidden === u.isLastUsed) refs.lastTagEl.hidden = !u.isLastUsed;
      if (refs.x2Badge.hidden === u.isTandem) refs.x2Badge.hidden = !u.isTandem;
      if (refs.rowEl.title !== u.description) {
        refs.rowEl.title = u.description;
        refs.rowEl.setAttribute('aria-label', `按 ${V004_ROTOR_TIER_ORDER.indexOf(u.tierId) + 1} 选择 ${u.description}`);
      }
      if (refs.statusEl.textContent !== u.statusText) {
        refs.statusEl.textContent = u.statusText;
        refs.statusEl.hidden = !u.statusText;
      }
      if (refs.freightEl.textContent !== u.freightText) refs.freightEl.textContent = u.freightText;
      if (refs.priceEl.textContent !== u.priceText) refs.priceEl.textContent = u.priceText;
      if (refs.etaEl.textContent !== u.etaText) refs.etaEl.textContent = u.etaText;
    }

    const airTxt = `运输机占用 ${ra.used}/${ra.cap}`;
    if (dom.airspaceTextEl && dom.airspaceTextEl.textContent !== airTxt) {
      dom.airspaceTextEl.textContent = airTxt;
    }
    for (let i = 0; i < dom.pipEls.length; i += 1) {
      const pip = dom.pipEls[i];
      const nextColor = ra.slots?.[i]?.colorHex || '';
      const nextOpacity = nextColor ? '1' : '';
      if (pip.style.background !== nextColor) pip.style.background = nextColor;
      if (pip.style.opacity !== nextOpacity) pip.style.opacity = nextOpacity;
    }
    return true;
  }

  function openAirliftFlyout(recOrSlug, anchorEl = null) {
    if (!flyoutEl || isGamepadMode()) return false;
    const rec = typeof recOrSlug === 'string'
      ? rt.v.deployCatalogCache.find(it => it.slug === recOrSlug)
      : recOrSlug;
    if (!rec || !isGroundAirliftChannel(rec.channel)) return false;

    const live = getCardLiveDeployState(rec);
    if (live.deployDisabled) {
      pushHudToast('该兵种当前不可部署', live.blockedReason, 'var(--ui-state-warn)');
      return false;
    }

    if (flyoutState && flyoutState.slug === rec.slug) {
      closeAirliftFlyout();
      return false;
    }

    hideDeployHoverPop(true, true);
    const resolvedAnchor = anchorEl || document.querySelector(`#deploy-vehicle-list .ui-portrait-card[data-slug="${rec.slug}"]`);
    flyoutState = { slug: rec.slug, rec, anchorEl: resolvedAnchor };
    renderAirliftFlyoutContent({ isFreshOpen: true });
    syncFlyoutCardHighlight();
    if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('toggle');
    return true;
  }

  function bindFlyoutRowInteraction(rowEl, rec, tierId) {
    rowEl.addEventListener('pointerdown', (downEv) => {
      if (downEv.button !== 0) return;
      downEv.preventDefault();
      downEv.stopPropagation();
      const pointerId = downEv.pointerId;
      const sx = downEv.clientX;
      const sy = downEv.clientY;
      let promotedToDrag = false;

      const onMove = (mvEv) => {
        if (mvEv.pointerId !== pointerId || promotedToDrag) return;
        if (Math.hypot(mvEv.clientX - sx, mvEv.clientY - sy) >= 8) {
          promotedToDrag = true;
          cleanupLocal();
          closeAirliftFlyout(true);
          startDirectCardDrag(rec, mvEv, { initialTier: tierId, fromFlyout: true });
        }
      };
      const onUp = (upEv) => {
        if (upEv.pointerId !== pointerId) return;
        cleanupLocal();
        if (!promotedToDrag) {
          pickFromFlyout(rec, tierId);
        }
      };
      const onCancel = (cEv) => {
        if (cEv.pointerId !== pointerId) return;
        cleanupLocal();
      };
      const cleanupLocal = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    });
  }

  function isPointerInsideRail(clientX, clientY) {
    if (!deployDrawerEl || deployDrawerEl.hidden) return false;
    const rect = deployDrawerEl.getBoundingClientRect();
    return clientX >= rect.left - 4 && clientX <= rect.right + 4 && clientY >= rect.top - 4 && clientY <= rect.bottom + 4;
  }

  function checkWorldDeployPoint(slug, worldPt) {
    if (!worldPt || !Number.isFinite(worldPt.x) || !Number.isFinite(worldPt.z)) {
      return { valid: false, reason: '请将单位拖到战区内' };
    }
    const bounds = physicsEngine?.b3Manifest?.bounds || b1Manifest.bounds;
    const margin = 20.0;
    if (
      worldPt.x < bounds.minX + margin || worldPt.x > bounds.maxX - margin
      || worldPt.z < bounds.minZ + margin || worldPt.z > bounds.maxZ - margin
    ) {
      return { valid: false, reason: '超出 9km 战区边界' };
    }
    const rec = rt.v.deployCatalogCache.find(it => it.slug === slug);
    const isAir = rec?.channel === 'heli' || rec?.channel === 'plane';
    if (!isAir && physicsEngine?.isPointBlocked?.(worldPt.x, worldPt.z, 5.5)) {
      return { valid: false, reason: '落点有障碍，请换个位置' };
    }
    return { valid: true, reason: '' };
  }

  function updateDragBattlefieldProjection() {
    if (!activeDrag) return;
    const d = activeDrag;
    const rec = d.rec;
    const isGround = isGroundAirliftChannel(rec.channel);
    const insideRail = isPointerInsideRail(d.clientX, d.clientY);

    if (!insideRail) {
      d.hasExitedRail = true;
    }
    const isCancelZone = Boolean(d.hasExitedRail && insideRail);
    d.outsideRail = !insideRail;
    d.inCancelZone = isCancelZone;

    deployDrawerEl?.classList.toggle('is-drag-faded', !insideRail);
    deployDrawerEl?.classList.toggle('is-cancel-zone', isCancelZone);

    // 侧栏内显示跟手卡影；出栏后隐身卡影并启用战场 2D 吊运投影 + 跟随胶囊
    if (dragGhostEl) {
      dragGhostEl.hidden = false;
      dragGhostEl.classList.toggle('is-morphed', !insideRail);
      dragGhostEl.style.transform = `translate3d(${Math.round(d.clientX - 58)}px, ${Math.round(d.clientY - 28)}px, 0)`;
    }

    if (insideRail) {
      d.worldPt = null;
      d.valid = false;
      d.invalidReason = isCancelZone ? '松手取消呼叫' : '';
      rt.v.interaction?.clearExternalDeployPreview?.();
      if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;
      if (cursorTagEl) cursorTagEl.hidden = true;
      return;
    }

    const hit = rt.v.interaction?.screenClientToWorld?.(d.clientX, d.clientY) || null;
    const worldPt = hit?.point || null;
    const check = checkWorldDeployPoint(rec.slug, worldPt);
    d.worldPt = worldPt;
    d.valid = check.valid;
    d.invalidReason = check.reason;

    const limits = resolveDeployBatchLimits(rec.slug, isGround ? d.tier : null);
    const maxQty = isGround ? Math.max(1, Math.min(4, limits.maxCount || 1)) : 1;
    d.qty = Math.max(1, Math.min(maxQty, d.qty));
    const spec = limits.spec || null;
    const isTandem = Boolean(isGround && Number(spec?.aircraftPerVehicle) >= 2);

    if (worldPt) {
      rt.v.interaction?.setExternalDeployPreview?.({
        slug: rec.slug,
        name: resolveDeployCardDisplayName(rec),
        iconKind: rec.iconKind || 'ifv',
        role: rec.channel === 'heli' ? 'helicopter' : (rec.channel === 'plane' ? 'fixed_wing' : 'ground'),
        channel: rec.channel || 'ground',
        deployCategory: rec.deployCategory || resolveDeployCategory(rec),
        point: worldPt,
        valid: check.valid,
        reason: check.reason,
        preferredTier: isGround ? d.tier : null,
        count: d.qty,
        spacingM: spec?.spacingM,
        tandemHeavy: isTandem,
        hideCanvasTag: true,
      });
      // V-22 28m 下洗范围统一由 2D 原生高清层（方案 H）绘制，不再叠加 3D 下洗环；仅清理残留
      if (rt.v.activeSupportPreview?.mode === 'v22_downwash') {
        rt.v.activeSupportPreview = null;
      }
    } else {
      rt.v.interaction?.clearExternalDeployPreview?.();
      if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;
    }

    renderDragCursorTag(d, maxQty, isTandem);
  }

  // 整单运费只取整一次，拖动预览和松手时的余额检查必须与结算一致。
  function dragOrderTotal(d) {
    return isGroundAirliftChannel(d.rec.channel)
      ? computeDeploymentQuote({ vehicle: d.rec, tier: d.tier, dispatchGroups: d.qty }).totalCost
      : resolveCardEconomyDisplay(d.rec).effectiveCost;
  }

  function renderDragCursorTag(d, maxQty, isTandem) {
    if (!cursorTagEl) return;
    const rec = d.rec;
    const isGround = isGroundAirliftChannel(rec.channel);
    const name = resolveDeployCardDisplayName(rec);
    const eco = getEconomyStatus();
    const totalCost = dragOrderTotal(d);
    let etaSec;
    let tierStripHtml = '';

    if (isGround) {
      etaSec = estimateTierEtaSec(d.tier, rec, d.worldPt);
      tierStripHtml = `<div class="dct-tier-strip">${V004_ROTOR_TIER_ORDER.map((tid) => {
        const m = TIER_META_UI[tid];
        return `<span class="dct-t-chip ${m.cssClass}${tid === d.tier ? ' active' : ''}">${m.shortName} ${rotorFreightRateText(tid)}</span>`;
      }).join('')}</div>`;
    } else {
      tierStripHtml = `<div class="dct-tier-strip"><span class="dct-t-chip active is-air-self">${rec.channel === 'plane' ? '✈ 固定翼自飞' : '✈ 旋翼自飞'} · 免运费</span></div>`;
    }

    const shortage = eco.isInfinite ? 0 : Math.max(0, totalCost - eco.balance);
    const qtyBadge = d.qty > 1 ? ` ×${d.qty}` : '';
    const tandemNote = isTandem ? ' · 双机吊运' : '';
    const statusLine = !d.valid
      ? `<span class="dct-warn">✕ ${d.invalidReason || '不可部署'}</span>`
      : (shortage > 0
        ? `<span class="dct-warn">还差 ${shortage} 点</span>`
        : `<span class="dct-ok">${eco.isInfinite ? '免扣点数' : `合计 <b>${totalCost}</b> 点`}${isGround ? ` · 约 ${etaSec} 秒送达${tandemNote}` : ''}</span>`);
    const hintLine = isGround
      ? `松开部署 · 滚轮或 Tab 换运输机${maxQty > 1 ? ` · 1–${maxQty} 选数量` : ''} · 右键取消`
      : '松手立即呼叫 · 右键或拖回增援面板取消';

    cursorTagEl.className = `scv-drag-cursor-tag ${isGround ? TIER_META_UI[d.tier].cssClass : 'is-air-self'}${(!d.valid || shortage > 0) ? ' is-invalid' : ''}`;
    cursorTagEl.innerHTML = `
      <div class="dct-top">
        <strong>${name}${qtyBadge}</strong>
        ${statusLine}
      </div>
      ${tierStripHtml}
      <div class="dct-hint">${hintLine}</div>
    `;
    cursorTagEl.hidden = false;

    const hostRect = host?.getBoundingClientRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const tagW = cursorTagEl.offsetWidth || 232;
    const tagH = cursorTagEl.offsetHeight || 72;
    let tx = d.clientX - hostRect.left + 20;
    let ty = d.clientY - hostRect.top + 18;
    if (tx + tagW > hostRect.width - 10) tx = d.clientX - hostRect.left - tagW - 18;
    if (ty + tagH > hostRect.height - 10) ty = d.clientY - hostRect.top - tagH - 18;
    cursorTagEl.style.transform = `translate3d(${Math.max(8, Math.round(tx))}px, ${Math.max(8, Math.round(ty))}px, 0)`;
  }

  function cycleActiveDragTier(dir = 1) {
    if (!activeDrag || !isGroundAirliftChannel(activeDrag.rec.channel)) return false;
    const idx = Math.max(0, V004_ROTOR_TIER_ORDER.indexOf(activeDrag.tier));
    const nextTier = V004_ROTOR_TIER_ORDER[(idx + (dir >= 0 ? 1 : -1) + V004_ROTOR_TIER_ORDER.length) % V004_ROTOR_TIER_ORDER.length];
    activeDrag.tier = nextTier;
    if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('toggle');
    updateDragBattlefieldProjection();
    return true;
  }

  function setActiveDragQty(qty) {
    if (!activeDrag || !isGroundAirliftChannel(activeDrag.rec.channel)) return false;
    const limits = resolveDeployBatchLimits(activeDrag.rec.slug, activeDrag.tier);
    const maxQty = Math.max(1, Math.min(4, limits.maxCount || 1));
    const clamped = Math.max(1, Math.min(maxQty, Math.floor(Number(qty) || 1)));
    activeDrag.qty = clamped;
    if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
    updateDragBattlefieldProjection();
    return true;
  }

  function finishDirectCardDrag(commit = false) {
    if (!activeDrag) return;
    const d = activeDrag;
    activeDrag = null;
    rt.v.activeExternalDeployDrag = null;
    rt.v.activeCardDragSession = null;

    window.removeEventListener('pointermove', d.onMove);
    window.removeEventListener('pointerup', d.onUp);
    window.removeEventListener('pointercancel', d.onCancel);
    window.removeEventListener('wheel', d.onWheel, true);
    window.removeEventListener('mousedown', d.onMouseDown, true);
    window.removeEventListener('contextmenu', d.onContextMenu, true);
    window.removeEventListener('blur', d.onBlur);

    document.body.classList.remove('is-ui-card-dragging', 'is-route-a-dragging');
    deployDrawerEl?.classList.remove('is-drag-faded', 'is-cancel-zone');
    d.sourceEl?.classList?.remove('is-drag-source');
    if (dragGhostEl) {
      dragGhostEl.hidden = true;
      dragGhostEl.classList.remove('is-morphed');
    }
    if (cursorTagEl) cursorTagEl.hidden = true;
    rt.v.interaction?.clearExternalDeployPreview?.();
    if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;

    if (!commit || !d.outsideRail || d.inCancelZone || !d.worldPt || !d.valid) {
      if (commit && d.outsideRail && !d.inCancelZone && d.invalidReason) {
        pushHudToast('该落点无法部署', d.invalidReason, 'var(--ui-state-warn)');
      }
      return;
    }

    const isGround = isGroundAirliftChannel(d.rec.channel);
    const eco = getEconomyStatus();
    const totalCost = dragOrderTotal(d);
    if (!eco.isInfinite && totalCost > eco.balance) {
      pulseTopbarEconomyShortage();
      pushHudToast('增援点数不足', `${resolveDeployCardDisplayName(d.rec)} 需 ${totalCost} 点，仍缺 ${totalCost - eco.balance} 点`, 'var(--ui-state-danger)');
      return;
    }

    if (isGround) {
      rememberRotorTier(d.tier, { pulseCards: true });
    }
    deployVehicleFlow(d.rec.slug, d.worldPt, {
      preferredTier: isGround ? d.tier : null,
      count: d.qty,
      keepRailOpen: true,
    });
  }

  function startDirectCardDrag(rec, startEv, { initialTier = null, sourceEl = null, fromFlyout = false } = {}) {
    if (!rec || activeDrag) return false;
    const live = getCardLiveDeployState(rec);
    if (live.deployDisabled) {
      pushHudToast('当前单位不可部署', live.isRearming ? '机场整备冷却中' : '兵种配额已达上限', 'var(--ui-state-warn)');
      return false;
    }

    hideDeployHoverPop(true, true);
    closeAirliftFlyout(true, { immediate: true });

    const tier = isGroundAirliftChannel(rec.channel)
      ? normalizeRotorTier(initialTier || rt.v.deployDefaultRotorTier || 'ch53')
      : null;

    if (dragGhostEl) {
      const name = resolveDeployCardDisplayName(rec);
      const roleTag = DEPLOY_ROLE_TAG_MAP[rec.iconKind] || (rec.channel === 'plane' ? '固定翼' : (rec.channel === 'heli' ? '旋翼' : '单位'));
      dragGhostEl.dataset.channel = rec.channel || 'ground';
      dragGhostEl.innerHTML = '';
      dragGhostEl.append(createVehiclePortraitEl(rec.slug, {
        kind: rec.iconKind || 'ifv',
        stageClass: 'sdg-thumb',
        iconSize: 28,
        alt: name,
      }));
      applyClayPortraitToContainer(dragGhostEl, rec.slug);
      const txt = document.createElement('div');
      txt.className = 'sdg-info';
      txt.innerHTML = `<strong>${name}</strong><span>${roleTag}${tier ? ` · ${TIER_META_UI[tier].shortName}` : ' · 自飞'}</span>`;
      dragGhostEl.append(txt);
    }

    const d = {
      rec,
      tier,
      qty: 1,
      pointerId: startEv.pointerId,
      clientX: startEv.clientX,
      clientY: startEv.clientY,
      hasExitedRail: Boolean(fromFlyout),
      outsideRail: false,
      inCancelZone: false,
      worldPt: null,
      valid: false,
      invalidReason: '',
      sourceEl,
    };

    d.onMove = (mvEv) => {
      if (mvEv.pointerId !== d.pointerId) return;
      d.clientX = mvEv.clientX;
      d.clientY = mvEv.clientY;
      updateDragBattlefieldProjection();
    };
    d.onUp = (upEv) => {
      if (upEv.pointerId !== d.pointerId) return;
      d.clientX = upEv.clientX;
      d.clientY = upEv.clientY;
      updateDragBattlefieldProjection();
      finishDirectCardDrag(true);
    };
    d.onCancel = (cEv) => {
      if (cEv.pointerId !== d.pointerId) return;
      finishDirectCardDrag(false);
    };
    d.onWheel = (wEv) => {
      if (!activeDrag || !activeDrag.outsideRail) return;
      wEv.preventDefault();
      wEv.stopPropagation();
      const now = performance.now();
      if (now - lastWheelCycleAt < 75) return;
      lastWheelCycleAt = now;
      cycleActiveDragTier(wEv.deltaY > 0 ? 1 : -1);
    };
    d.onMouseDown = (mEv) => {
      if (mEv.button === 2) {
        mEv.preventDefault();
        mEv.stopPropagation();
        finishDirectCardDrag(false);
      }
    };
    d.onContextMenu = (ctxEv) => {
      ctxEv.preventDefault();
      ctxEv.stopPropagation();
      finishDirectCardDrag(false);
    };
    d.onBlur = () => finishDirectCardDrag(false);

    activeDrag = d;
    rt.v.activeExternalDeployDrag = d;
    rt.v.activeCardDragSession = { kind: 'route-a-direct', slug: rec.slug };
    document.body.classList.add('is-ui-card-dragging', 'is-route-a-dragging');
    sourceEl?.classList?.add('is-drag-source');

    window.addEventListener('pointermove', d.onMove);
    window.addEventListener('pointerup', d.onUp);
    window.addEventListener('pointercancel', d.onCancel);
    window.addEventListener('wheel', d.onWheel, { passive: false, capture: true });
    window.addEventListener('mousedown', d.onMouseDown, true);
    window.addEventListener('contextmenu', d.onContextMenu, true);
    window.addEventListener('blur', d.onBlur);

    updateDragBattlefieldProjection();
    return true;
  }

  function bindRailCardGesture(cardEl, rec) {
    if (!cardEl || !rec) return;
    cardEl.addEventListener('pointerenter', () => {
      if (!isDesktopLeftRailActive() || activeDrag || flyoutState) return;
      rt.v.deployHoverSlug = rec.slug;
      scheduleDeployHoverPop(rec, cardEl);
    });
    cardEl.addEventListener('pointerleave', () => {
      if (rt.v.deployHoverSlug === rec.slug) rt.v.deployHoverSlug = null;
      if (hoverPopTimer) {
        window.clearTimeout(hoverPopTimer);
        hoverPopTimer = 0;
      }
      if (!hoverPopState?.pinned) hideDeployHoverPop(true);
    });
    cardEl.addEventListener('contextmenu', (e) => {
      if (!isDesktopLeftRailActive()) return;
      e.preventDefault();
      e.stopPropagation();
      if (hoverPopState?.pinned && hoverPopState.slug === rec.slug) {
        hideDeployHoverPop(true);
      } else {
        showDeployHoverPop(rec, cardEl, { pinned: true });
      }
    });
    cardEl.addEventListener('pointerdown', (downEv) => {
      if (downEv.button !== 0 || !isDesktopLeftRailActive()) return;
      if (downEv.target?.closest?.('button')) return;
      const pointerId = downEv.pointerId;
      const sx = downEv.clientX;
      const sy = downEv.clientY;
      let startedDrag = false;

      const onMove = (mvEv) => {
        if (mvEv.pointerId !== pointerId || startedDrag) return;
        if (Math.hypot(mvEv.clientX - sx, mvEv.clientY - sy) >= 8) {
          startedDrag = true;
          cardEl.dataset.suppressClick = '1';
          cleanupLocal();
          startDirectCardDrag(rec, mvEv, { sourceEl: cardEl });
        }
      };
      const onUp = (upEv) => {
        if (upEv.pointerId !== pointerId) return;
        cleanupLocal();
        if (!startedDrag) {
          cardEl.dataset.suppressClick = '1';
          window.setTimeout(() => { cardEl.dataset.suppressClick = '0'; }, 80);
          handleRailCardClick(cardEl, rec);
        } else {
          window.setTimeout(() => { cardEl.dataset.suppressClick = '0'; }, 80);
        }
      };
      const onCancel = (cEv) => {
        if (cEv.pointerId !== pointerId) return;
        cleanupLocal();
      };
      const cleanupLocal = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    });
  }

  function handleRailCardClick(cardEl, rec) {
    if (!rec) return;
    const live = getCardLiveDeployState(rec);
    const name = resolveDeployCardDisplayName(rec);
    if (live.deployDisabled) {
      pushHudToast(`${name} 暂时无法部署`, live.blockedReason, 'var(--ui-state-warn)');
      return;
    }
    if (isGroundAirliftChannel(rec.channel)) {
      openAirliftFlyout(rec, cardEl);
      return;
    }
    // 空中单位（旋翼/固定翼）：零中转直入地图选点
    const eco = resolveCardEconomyDisplay(rec);
    if (eco.shortage > 0) {
      pulseTopbarEconomyShortage();
      pushHudToast('增援点数不足', `${name} 需 ${eco.effectiveCost} 点，仍缺 ${eco.shortage} 点`, 'var(--ui-state-danger)');
      return;
    }
    closeAirliftFlyout(true);
    hideDeployHoverPop(true);
    enterDeployPickFlow(rec.slug);
  }

  function handleDeployOverlayKeydown(ev) {
    if (activeDrag) {
      if (ev.code === 'Escape' || ev.key === 'Escape') {
        ev.preventDefault();
        finishDirectCardDrag(false);
        return true;
      }
      if (ev.code === 'Tab') {
        ev.preventDefault();
        cycleActiveDragTier(ev.shiftKey ? -1 : 1);
        return true;
      }
      const m = /^Digit([1-4])$/.exec(ev.code);
      if (m && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        setActiveDragQty(Number(m[1]));
        return true;
      }
      return false;
    }

    if (flyoutState) {
      if (ev.code === 'Escape' || ev.key === 'Escape') {
        ev.preventDefault();
        closeAirliftFlyout();
        return true;
      }
      if (ev.code === 'Digit1' || ev.code === 'Digit2' || ev.code === 'Digit3') {
        ev.preventDefault();
        const idx = Number(ev.code.slice(5)) - 1;
        const tier = V004_ROTOR_TIER_ORDER[idx];
        if (tier) pickFromFlyout(flyoutState.rec, tier);
        return true;
      }
      if (ev.code === 'Tab') {
        ev.preventDefault();
        const cur = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
        const idx = Math.max(0, V004_ROTOR_TIER_ORDER.indexOf(cur));
        const next = V004_ROTOR_TIER_ORDER[(idx + (ev.shiftKey ? -1 : 1) + V004_ROTOR_TIER_ORDER.length) % V004_ROTOR_TIER_ORDER.length];
        rememberRotorTier(next, { pulseCards: true });
        return true;
      }
      if (ev.code === 'Enter' || ev.code === 'Space') {
        ev.preventDefault();
        const cur = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
        pickFromFlyout(flyoutState.rec, cur);
        return true;
      }
      return false;
    }

    // 侧栏打开且无浮盘时，Tab 快捷切换左栏默认记忆旋翼档位并实时刷新价格角标
    if (ev.code === 'Tab' && isDesktopLeftRailActive() && rt.v.interaction?.getState?.()?.mode === 'play') {
      ev.preventDefault();
      const cur = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
      const idx = Math.max(0, V004_ROTOR_TIER_ORDER.indexOf(cur));
      const next = V004_ROTOR_TIER_ORDER[(idx + (ev.shiftKey ? -1 : 1) + V004_ROTOR_TIER_ORDER.length) % V004_ROTOR_TIER_ORDER.length];
      rememberRotorTier(next, { pulseCards: true, notify: true });
      return true;
    }

    return false;
  }

  function getRouteADeployState() {
    const railRect = deployDrawerEl && !deployDrawerEl.hidden ? deployDrawerEl.getBoundingClientRect() : null;
    const flyRect = flyoutEl && !flyoutEl.hidden ? flyoutEl.getBoundingClientRect() : null;
    return {
      railOpen: Boolean(state.deployOpen),
      railWidth: railRect ? Math.round(railRect.width) : 0,
      railHeight: railRect ? Math.round(railRect.height) : 0,
      defaultRotorTier: normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53'),
      flyoutOpen: Boolean(flyoutState && flyoutEl && !flyoutEl.hidden),
      flyoutSlug: flyoutState?.slug || null,
      flyoutWidth: flyRect ? Math.round(flyRect.width) : 0,
      hoverPopOpen: Boolean(hoverPopState && hoverPopEl && !hoverPopEl.hidden),
      hoverPopPinned: Boolean(hoverPopState?.pinned),
      dragging: Boolean(activeDrag),
      dragSlug: activeDrag?.rec?.slug || null,
      dragTier: activeDrag?.tier || null,
      dragQty: activeDrag?.qty || 0,
      dragOutsideRail: Boolean(activeDrag?.outsideRail),
      dragInCancelZone: Boolean(activeDrag?.inCancelZone),
    };
  }

  rt.fn.activateRailCard = handleRailCardClick;
  rt.fn.applyClayPortraitToContainer = applyClayPortraitToContainer;
  rt.fn.bindRailCardGesture = bindRailCardGesture;
  rt.fn.closeAirliftFlyout = closeAirliftFlyout;
  rt.fn.getRouteADeployState = getRouteADeployState;
  rt.fn.handleDeployOverlayKeydown = handleDeployOverlayKeydown;
  rt.fn.hideDeployHoverPop = hideDeployHoverPop;
  rt.fn.isExternalCardDragging = () => Boolean(activeDrag);
  rt.fn.openAirliftFlyout = openAirliftFlyout;
  rt.fn.refreshAirliftFlyoutIfOpen = patchAirliftFlyoutInPlace;
  rt.fn.rememberRotorTier = rememberRotorTier;

  return {
    mount() {
      ensureClayAtlasLoaded();
      ensurePortraitAtlasLoaded();
      const railEmblemEl = document.getElementById('deploy-rail-emblem');
      if (railEmblemEl && !railEmblemEl.querySelector('svg')) {
        railEmblemEl.append(createHudIconSvg('airdrop', { size: 15 }));
      }

      if (!escRegistered && escStack && typeof escStack.register === 'function') {
        escRegistered = true;
        escStack.register(
          'route-a-deploy-overlay',
          () => Boolean(activeDrag || flyoutState || hoverPopState?.pinned),
          () => {
            if (activeDrag) {
              finishDirectCardDrag(false);
              return;
            }
            if (flyoutState) {
              closeAirliftFlyout();
              return;
            }
            if (hoverPopState?.pinned) {
              hideDeployHoverPop(true);
            }
          },
        );
      }

      // 点击浮盘/侧栏外部时自动关闭浮盘或固定详情浮卡
      window.addEventListener('pointerdown', (ev) => {
        const target = ev.target;
        if (flyoutState && flyoutEl && !flyoutEl.hidden) {
          if (!flyoutEl.contains(target) && !target?.closest?.('.ui-portrait-card[data-slug]')) {
            closeAirliftFlyout(true);
          }
        }
        if (hoverPopState?.pinned && hoverPopEl && !hoverPopEl.hidden) {
          if (!hoverPopEl.contains(target) && !target?.closest?.('.ui-portrait-card[data-slug]')) {
            hideDeployHoverPop(true);
          }
        }
      }, true);

      // 列表滚动或视口缩放时同步浮盘锚点位置
      document.getElementById('deploy-vehicle-list')?.addEventListener('scroll', () => {
        if (flyoutState && flyoutEl && !flyoutEl.hidden) {
          positionAsideNextToRail(flyoutEl, flyoutState.anchorEl);
        }
      }, { passive: true });

      window.addEventListener('resize', () => {
        if (flyoutState && flyoutEl && !flyoutEl.hidden) {
          positionAsideNextToRail(flyoutEl, flyoutState.anchorEl);
        }
      });
    },
  };
}
