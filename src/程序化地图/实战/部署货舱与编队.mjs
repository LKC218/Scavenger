// 部署运力档位、混载货舱与编制限额计算（SCAV-119 拆解自 预览入口.html）
import {
  MAX_HERO_UNITS,
  resolveDeployCategory,
} from '/src/程序化地图/场景运行.mjs';
import {
  createVehiclePortraitEl,
  applyVehicleSpriteSlot,
  playUiSfx,
  animateNumberDelta,
} from '/ui/交互控件.mjs';
import { resolveVehicleArchetype } from '/src/交互系统/契约与仲裁.mjs';
import { computeNearestEdgeInbound } from '/src/程序化地图/固定翼底座.mjs';
import {
  AIRDROP_DELIVERY_TIERS,
  AIRDROP_DELIVERY_TIER_ORDER,
  AIRDROP_DELIVERY_MODES,
  AIRDROP_FREIGHT_BASE_COSTS,
  normalizeDeliveryTier,
  resolveAirdropPayloadQuota,
  evaluateAirdropCargoManifest,
  canAddToAirdropCargo,
  resolveDeliveryOptionsForVehicle,
  resolveDefaultDeliveryTier,
  deriveSortieFreightCost,
  resolveSortieLoadSpec,
  AIRDROP_DROGUE_SEC,
  AIRDROP_DESCENT_SPEED_MPS,
} from '/src/程序化地图/运输机空投.mjs';
import {
  resolveUnitDeployCost,
  computeDeploymentQuote,
  computeFixedWingRearmCost,
} from '/src/程序化地图/经济与增援规则.mjs';
import {
  V004_ROTOR_TIER_ORDER,
  V004_ROTOR_AIRSPACE_CAP,
  normalizeRotorTier,
  getRotorTierProfile,
  computeRotorEtaSec,
  computeRotorPercentageFreight,
  evaluateInFlightCancelEligibility,
} from '/src/程序化地图/空运三档与特种支援规则.mjs';
import {
  getCostBadgeIconSvg,
  getTierBadgeCssClass,
} from './部署选机浮盘与拖放.mjs';
export function registerDeployCargoModule(rt) {
  const {
    TIER_SHORT_LABELS,
    b1Manifest,
    bottomHelpEl,
    combatSystem,
    deployDrawerEl,
    deployFilterState,
    deployPickBannerEl,
    deployRailEl,
    heavyCardAnim,
    hudGridEl,
    isAirLabMode,
    isHordeLabMode,
    minimapDomRefs,
    minimapEngine,
    mmCanvas,
    pauseOverlayEl,
    physicsEngine,
    pipCamCtrl,
    pipCanvas,
    state,
    toastStackEl,
    transportAirdrop,
  } = rt;
  const enterDeployCargoPickFlow = (...args) => rt.fn.enterDeployCargoPickFlow(...args);
  const getCardLiveDeployState = (...args) => rt.fn.getCardLiveDeployState(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const resolveDeployCardDisplayName = (...args) => rt.fn.resolveDeployCardDisplayName(...args);
  const syncDeployTableGridMetrics = (...args) => rt.fn.syncDeployTableGridMetrics(...args);

  const deployPickQtySegEl = document.getElementById('deploy-pick-qty-seg');
  const deployPickAircraftLblEl = document.getElementById('deploy-pick-aircraft-lbl');
  const deployPickHintEl = document.getElementById('deploy-pick-hint');
  const deployPickCarrierChipEl = document.getElementById('deploy-pick-carrier-chip');
  const deployPickCarrierArtEl = document.getElementById('deploy-pick-carrier-art');
  const deployPickCarrierNameEl = document.getElementById('deploy-pick-carrier-name');
  const deployPickCarrierQuotaEl = document.getElementById('deploy-pick-carrier-quota');
  const deployPickCarrierEtaEl = document.getElementById('deploy-pick-carrier-eta');
  const deployPickTierPillsEl = document.getElementById('deploy-pick-tier-pills');
  const deployTrayFootEl = document.getElementById('deploy-tray-foot');
  const deployTransportDockEl = document.getElementById('deploy-transport-dock');
  const deployTransportCardsEl = document.getElementById('deploy-transport-cards');
  const deployAirExemptBarEl = document.getElementById('deploy-air-exempt-bar');
  const deployDockAirspacePipsEl = document.getElementById('deploy-dock-airspace-pips');
  const deployDockFleetChipEl = document.getElementById('deploy-dock-fleet-chip');
  const deployFootDefaultHintEl = document.getElementById('deploy-foot-default-hint');
  const deployDockCardRefs = new Map();
  const deployPickTierBtnRefs = new Map();
  let deployPickCarrierStageEl = null;

  const TIER_SHORT_MODES = Object.freeze({
    parachute: '重型伞降',
    lapes_extract: 'LAPES 拉投',
    tiltrotor_hover: '倾转短索',
    long_sling: '长索重吊',
    dual_hook_sling: '双钩吊运',
    tandem_heavy_sling: '双机重吊',
    long_sling_twin: '长索双车',
    dual_hook_twin_sling: '双钩双车',
    specops_ramp: '特战机降',
  });

  function shouldEnforceEconomy() {
    return !isAirLabMode && !isHordeLabMode;
  }

  function resolveCardEconomyDisplay(rec) {
    const runner = combatSystem?.getEconomyRunner?.() || null;
    const snap = runner?.getSnapshot?.() || null;
    const enforce = shouldEnforceEconomy() && Boolean(snap);
    const isSandbox = Boolean(snap?.sandboxInfinitePoints);
    const balance = Number(snap?.balance) || 0;
    const unitCost = resolveUnitDeployCost(rec || { slug: '', iconKind: 'ifv' });
    const channel = rec?.channel || 'ground';

    if (channel === 'ground') {
      const activeRotor = normalizeRotorTier(rt.v.deployDefaultRotorTier || rt.v.deployDockLockedTier || 'ch53');
      const effectiveFreight = computeRotorPercentageFreight(unitCost, activeRotor);
      const minTotalCheck = unitCost + effectiveFreight;
      const shortage = (enforce && !isSandbox) ? Math.max(0, minTotalCheck - balance) : 0;
      const prof = getRotorTierProfile(activeRotor);
      const ratePct = Math.round(prof.freightRate * 100);
      const isGamepad = document.body.dataset.inputMode === 'gamepad';
      return {
        channel: 'ground',
        activeTier: activeRotor,
        unitCost,
        effectiveCost: minTotalCheck,
        freightCost: effectiveFreight,
        shortage,
        isRearmDiscount: false,
        badgeText: shortage > 0 ? `缺 ${shortage}` : String(isGamepad ? unitCost : minTotalCheck),
        tooltipCost: `底价 ${unitCost} · ${prof.label}${ratePct > 0 ? ` +${ratePct}%` : ' 免运'} = 总计 ${minTotalCheck} 点`,
      };
    }

    const isPlane = channel === 'plane';
    const isRearmReady = Boolean(isPlane && runner?.hasReadyFixedWing?.(rec?.slug));
    const effectiveCost = isRearmReady ? computeFixedWingRearmCost(unitCost) : unitCost;
    const shortage = (enforce && !isSandbox) ? Math.max(0, effectiveCost - balance) : 0;
    return {
      channel,
      activeTier: null,
      unitCost,
      effectiveCost,
      freightCost: 0,
      shortage,
      isRearmDiscount: isRearmReady,
      badgeText: shortage > 0 ? `缺 ${shortage}` : (isRearmReady ? `整备 ${effectiveCost}` : String(effectiveCost)),
      tooltipCost: isRearmReady ? `机库复飞整备 22% = ${effectiveCost} 点（原价 ${unitCost}）` : `自飞出动造价 ${effectiveCost} 点（免运费）`,
    };
  }

  function applyCardEconomyState(card, rec) {
    if (!card || !rec) return null;
    const eco = resolveCardEconomyDisplay(rec);
    card.classList.toggle('is-cant-afford', eco.shortage > 0);
    card.dataset.ecoShortage = String(eco.shortage);
    const badge = card.querySelector('.scv-card-cost-badge');
    if (badge) {
      const isGamepad = document.body.dataset.inputMode === 'gamepad';
      const tierCls = getTierBadgeCssClass(eco.channel, eco.activeTier);
      badge.classList.remove('is-tier-ch47', 'is-tier-ch53', 'is-tier-v22', 'is-air-self');
      badge.classList.add(tierCls);
      badge.classList.toggle('is-rearm-discount', eco.isRearmDiscount && eco.shortage <= 0);
      badge.classList.toggle('is-shortage', eco.shortage > 0);
      if (badge.title !== eco.tooltipCost) badge.title = eco.tooltipCost;
      const renderKey = `${isGamepad ? 'gp' : 'ra'}|${eco.channel}|${eco.activeTier || ''}|${eco.badgeText}`;
      if (badge.dataset.ecoRenderKey !== renderKey) {
        badge.dataset.ecoRenderKey = renderKey;
        if (isGamepad) {
          delete badge.dataset.ecoStructureKey;
          delete badge.dataset.ecoPrevCost;
          badge.textContent = eco.badgeText;
        } else {
          const structureKey = `${eco.channel}|${rec.iconKind || ''}`;
          const prevCost = Number(badge.dataset.ecoPrevCost || 0);
          let valEl = badge.querySelector('.scv-cost-val');
          if (!valEl || badge.dataset.ecoStructureKey !== structureKey) {
            badge.dataset.ecoStructureKey = structureKey;
            badge.innerHTML = `${getCostBadgeIconSvg(eco.channel, rec.iconKind)}<span class="scv-cost-val">${eco.badgeText}</span>`;
          } else if (
            eco.shortage <= 0
            && !eco.isRearmDiscount
            && prevCost > 0
            && prevCost !== eco.effectiveCost
          ) {
            animateNumberDelta(valEl, prevCost, eco.effectiveCost, { durationMs: 240 });
          } else {
            valEl.textContent = eco.badgeText;
          }
          badge.dataset.ecoPrevCost = String(eco.effectiveCost);
        }
      }
    }
    return eco;
  }

  function resolveDeployVehicleInfo(slug) {
    const s = slug || rt.v.interaction?.getState?.()?.deploySlug || '';
    const rec = rt.v.deployCatalogCache.find(it => it.slug === s) || null;
    const arch = rec
      ? {
          iconKind: rec.iconKind || 'ifv',
          channel: rec.channel || 'ground',
          role: rec.channel === 'heli' ? 'helicopter' : (rec.channel === 'plane' ? 'fixed_wing' : 'ground'),
        }
      : resolveVehicleArchetype({ slug: s });
    const channel = arch.channel || 'ground';
    const deployCategory = channel === 'ground'
      ? (rec?.deployCategory || resolveDeployCategory({ slug: s, ...arch }))
      : channel;
    return { slug: s, rec, arch, channel, iconKind: arch.iconKind, deployCategory };
  }

  function resolveCompatibleCargoTiers(items) {
    if (!Array.isArray(items) || items.length === 0) return [];
    const out = [];
    for (const tier of AIRDROP_DELIVERY_TIER_ORDER) {
      const m = evaluateAirdropCargoManifest(items, tier);
      if (m && m.fits && m.tier === tier) {
        out.push({ tier, manifest: m, spec: m.spec });
      }
    }
    return out;
  }

  function estimateDeployTierEtaSec(spec, anchorPos = null) {
    if (!spec) return 18;
    const mapBounds = physicsEngine?.b3Manifest?.bounds || b1Manifest.bounds;
    const previewPt = rt.v.interaction?.getState?.()?.deployPreview?.point || null;
    const ax = Number.isFinite(anchorPos?.x)
      ? anchorPos.x
      : (Number.isFinite(previewPt?.x) ? previewPt.x : (Number.isFinite(state.center?.x) ? state.center.x : 0));
    const az = Number.isFinite(anchorPos?.z)
      ? anchorPos.z
      : (Number.isFinite(previewPt?.z) ? previewPt.z : (Number.isFinite(state.center?.z) ? state.center.z : 0));
    const isFixedWingDrop = (spec.deliveryMode || AIRDROP_DELIVERY_MODES.PARACHUTE) === AIRDROP_DELIVERY_MODES.PARACHUTE;
    const inb = computeNearestEdgeInbound(ax, az, mapBounds, {
      kind: isFixedWingDrop ? 'airdrop' : (spec.aircraftClass === 'tiltrotor' ? 'fixed_wing' : 'helicopter'),
      cruiseSpeedMps: spec.cruiseSpeedMps,
      dropSpeedMps: spec.dropSpeedMps,
      decelDistM: spec.decelDistM,
      leadDistM: spec.leadDistM,
      dropAltM: spec.dropAltM,
      drogueSec: AIRDROP_DROGUE_SEC,
      descentSpeedMps: spec.descentSpeedMps || AIRDROP_DESCENT_SPEED_MPS,
    });
    const extraDeliver = isFixedWingDrop
      ? 0
      : (spec.deliveryMode === AIRDROP_DELIVERY_MODES.SPECOPS_RAMP ? 3.8 : 3.2);
    return Math.max(1, Math.round((Number(inb?.etaSec) || 14) + extraDeliver));
  }

  function resolveTierPillCaption(tier, modelSlug = '') {
    const upperSlug = String(modelSlug || '').toUpperCase();
    if (tier === 'ch47' && upperSlug.includes('MH47')) return 'MH-47G';
    if (tier === 'v22' && upperSlug.includes('CV-22')) return 'CV-22B';
    return TIER_SHORT_LABELS[tier] || String(tier || 'C-130').toUpperCase();
  }

  function resolveDeliveryActionVerb(spec) {
    const mode = spec?.deliveryMode || AIRDROP_DELIVERY_MODES.PARACHUTE;
    if (mode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT) return 'LAPES拉投';
    if (mode === AIRDROP_DELIVERY_MODES.TANDEM_HEAVY_SLING) return '双机重吊';
    if (mode === AIRDROP_DELIVERY_MODES.LONG_SLING_TWIN) return '长索双车';
    if (mode === AIRDROP_DELIVERY_MODES.DUAL_HOOK_TWIN_SLING) return '双钩双车';
    if (mode === AIRDROP_DELIVERY_MODES.TILTROTOR_HOVER) return '倾转投放';
    if (mode === AIRDROP_DELIVERY_MODES.LONG_SLING) return '长索吊运';
    if (mode === AIRDROP_DELIVERY_MODES.DUAL_HOOK_SLING) return '双钩吊运';
    if (mode === AIRDROP_DELIVERY_MODES.SPECOPS_RAMP) return '特战机降';
    return '空投';
  }

  function getCargoCountBySlug(slug) {
    let n = 0;
    for (let i = 0; i < rt.v.deployCargoItems.length; i += 1) {
      if (rt.v.deployCargoItems[i]?.slug === slug) n += 1;
    }
    return n;
  }

  function canAddRecToCargo(rec) {
    if (!rec || (rec.channel || 'ground') !== 'ground') {
      return { ok: false, reason: '仅地面载具支持编入运输机货舱' };
    }
    const live = getCardLiveDeployState(rec);
    if (live.deployDisabled) {
      return { ok: false, reason: live.isCatFull ? '该兵种已达配额上限' : '当前不可部署' };
    }
    const summary = combatSystem.getDeployQuotaSummary();
    const catKey = live.catKey || rec.deployCategory || resolveDeployCategory(rec);
    const catInfo = summary?.categories?.[catKey] || null;
    const stagedTotal = rt.v.deployCargoItems.length;
    const stagedCat = rt.v.deployCargoItems.filter(it => it.deployCategory === catKey).length;
    if ((summary.total + stagedTotal) >= (summary.maxTotal || MAX_HERO_UNITS)) {
      return { ok: false, reason: `已达战区总编制上限 (${summary.maxTotal || MAX_HERO_UNITS})` };
    }
    if (catInfo && (catInfo.count + stagedCat) >= catInfo.quota) {
      return { ok: false, reason: `${catInfo.label} 待发数量已达分类上限 (${catInfo.quota})` };
    }
    return canAddToAirdropCargo(rt.v.deployCargoItems, {
      slug: rec.slug,
      iconKind: rec.iconKind || 'ifv',
      deployCategory: catKey,
    });
  }

  function applyCardCargoVisualState(card) {
    if (!card) return;
    card.classList.remove('is-cargo-selected', 'is-cargo-unfit');
  }

  function syncDeployCargoUi() {
    deployDrawerEl?.classList.remove('has-cargo');
    deployTrayFootEl?.classList.remove('has-cargo');
    syncDeployTransportDockUi();
    syncDeployCardsTierCompatibility();
    return evaluateAirdropCargoManifest(rt.v.deployCargoItems, rt.v.deployCargoPreferredTier);
  }

  function addRecToDeployCargo(rec) {
    if (!rec) return false;
    const check = canAddRecToCargo(rec);
    if (!check.ok) {
      pushHudToast('无法加入空运待发舱', check.reason || '本架次货舱已满', 'var(--ui-state-warn)');
      return false;
    }
    const catKey = rec.deployCategory || resolveDeployCategory(rec);
    rt.v.deployCargoItems.push({
      slug: rec.slug,
      name: resolveDeployCardDisplayName(rec),
      iconKind: rec.iconKind || 'ifv',
      deployCategory: catKey,
      channel: 'ground',
    });
    if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
    syncDeployCargoUi();
    return true;
  }

  function removeOneFromDeployCargo(slug) {
    for (let i = rt.v.deployCargoItems.length - 1; i >= 0; i -= 1) {
      if (rt.v.deployCargoItems[i]?.slug === slug) {
        rt.v.deployCargoItems.splice(i, 1);
        if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
        syncDeployCargoUi();
        return true;
      }
    }
    return false;
  }

  function clearDeployCargo() {
    rt.v.deployCargoItems.length = 0;
    rt.v.activePickCargoItems = null;
    rt.v.deployCargoPreferredTier = null;
    syncDeployCargoUi();
  }

  function resolveDeployBatchLimits(slug, preferredTierOverride = undefined) {
    const info = resolveDeployVehicleInfo(slug);
    if (info.channel !== 'ground') {
      return {
        isGround: false,
        channel: info.channel,
        deployCategory: info.channel,
        maxPerFlight: 1,
        maxCount: 1,
        spec: null,
        options: [],
        preferredTier: null,
      };
    }
    const vehicleInfo = {
      slug: info.slug,
      iconKind: info.iconKind,
      deployCategory: info.deployCategory,
    };
    const rawOptions = resolveDeliveryOptionsForVehicle(vehicleInfo).filter(o => V004_ROTOR_TIER_ORDER.includes(o.tier));
    const orderRank = new Map(V004_ROTOR_TIER_ORDER.map((t, idx) => [t, idx]));
    const options = [...rawOptions].sort((a, b) => (orderRank.get(a.tier) ?? 99) - (orderRank.get(b.tier) ?? 99));
    const defaultTier = normalizeRotorTier(rt.v.deployDefaultRotorTier || rt.v.deployDockLockedTier || 'ch53');
    const requested = preferredTierOverride !== undefined && preferredTierOverride !== null
      ? normalizeRotorTier(preferredTierOverride)
      : normalizeRotorTier(rt.v.deployPreferredTier || defaultTier);
    const activeTier = options.some(o => o.tier === requested) ? requested : defaultTier;
    const spec = resolveAirdropPayloadQuota(vehicleInfo, activeTier);
    const quota = combatSystem.getDeployQuotaSummary();
    const catRemain = quota?.categories?.[info.deployCategory]?.remaining ?? MAX_HERO_UNITS;
    const totalRemain = Math.max(0, (quota?.maxTotal || MAX_HERO_UNITS) - (quota?.total || 0));
    const availQuota = Math.max(0, Math.min(catRemain, totalRemain));
    // V004 同一落点允许 1~4 辆成组呼叫（重甲双机联吊 ×2 即 4 架鱼鹰）
    const maxCount = Math.max(1, Math.min(4, Math.max(1, availQuota)));
    return {
      isGround: true,
      channel: info.channel,
      iconKind: info.iconKind,
      deployCategory: info.deployCategory,
      maxPerFlight: spec.maxPerFlight,
      availQuota,
      maxCount,
      spec,
      options,
      preferredTier: activeTier,
      recommendedTier: defaultTier,
    };
  }

  function isDeployAirOnlyTab() {
    return deployFilterState.cat === 'heli' || deployFilterState.cat === 'plane';
  }

  function estimateRotorDistanceM(anchorPos = null) {
    const mapBounds = physicsEngine?.b3Manifest?.bounds || b1Manifest.bounds || { minX: -4425, maxX: 4575, minZ: -4150, maxZ: 4850 };
    const previewPt = rt.v.interaction?.getState?.()?.deployPreview?.point || null;
    const ax = Number.isFinite(anchorPos?.x)
      ? anchorPos.x
      : (Number.isFinite(previewPt?.x) ? previewPt.x : (Number.isFinite(state.center?.x) ? state.center.x : 0));
    const az = Number.isFinite(anchorPos?.z)
      ? anchorPos.z
      : (Number.isFinite(previewPt?.z) ? previewPt.z : (Number.isFinite(state.center?.z) ? state.center.z : 85));
    const dEdge = Math.min(
      Math.abs(ax - mapBounds.minX),
      Math.abs(mapBounds.maxX - ax),
      Math.abs(az - mapBounds.minZ),
      Math.abs(mapBounds.maxZ - az),
    );
    return Math.max(900, Math.min(4800, dEdge));
  }

  function ensureDeployTransportDockBuilt() {
    if (!deployTransportCardsEl || deployDockCardRefs.size >= V004_ROTOR_TIER_ORDER.length) return;
    const frag = document.createDocumentFragment();
    for (const tier of V004_ROTOR_TIER_ORDER) {
      const tierDef = AIRDROP_DELIVERY_TIERS[tier];
      const prof = getRotorTierProfile(tier);
      if (!tierDef || !prof) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `scv-transport-card scv-rotor-pill is-tier-${tier}`;
      btn.dataset.transportTier = tier;
      btn.setAttribute('aria-pressed', 'false');

      const artWrap = document.createElement('span');
      artWrap.className = 'scv-transport-card-art';
      const artStage = createVehiclePortraitEl(tierDef.defaultSlug, {
        kind: 'heli',
        iconSize: 20,
        alt: prof.label,
      });
      artStage.dataset.activeSlug = tierDef.defaultSlug;
      artWrap.append(artStage);

      const infoWrap = document.createElement('span');
      infoWrap.className = 'scv-transport-card-info';

      const topRow = document.createElement('span');
      topRow.className = 'scv-transport-card-top';
      const dotEl = document.createElement('i');
      dotEl.className = 'scv-rotor-dot';
      dotEl.style.background = prof.colorHex;
      const nameEl = document.createElement('span');
      nameEl.className = 'scv-transport-name';
      nameEl.textContent = prof.label;
      const freightEl = document.createElement('span');
      freightEl.className = 'scv-transport-freight';
      freightEl.textContent = prof.freightRate > 0 ? `+${Math.round(prof.freightRate * 100)}%` : '免运';
      topRow.append(dotEl, nameEl, freightEl);

      const subRow = document.createElement('span');
      subRow.className = 'scv-transport-card-sub';
      const modeEl = document.createElement('span');
      modeEl.className = 'scv-transport-mode';
      modeEl.textContent = `${prof.speedLabel} ${prof.dispatchSpeedMps}m/s · ${prof.perkLabel}`;
      const etaEl = document.createElement('span');
      etaEl.className = 'scv-transport-eta';
      etaEl.textContent = '~35s';
      subRow.append(modeEl, etaEl);

      infoWrap.append(topRow, subRow);
      btn.append(artWrap, infoWrap);
      frag.append(btn);
      deployDockCardRefs.set(tier, { btn, artStage, nameEl, modeEl, freightEl, etaEl });
    }
    deployTransportCardsEl.replaceChildren(frag);
  }

  function ensurePickTierPillsBuilt() {
    if (!deployPickTierPillsEl || deployPickTierBtnRefs.size >= V004_ROTOR_TIER_ORDER.length) return;
    const frag = document.createDocumentFragment();
    for (const tier of V004_ROTOR_TIER_ORDER) {
      const prof = getRotorTierProfile(tier);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `scv-pick-tier-btn is-tier-${tier}`;
      btn.dataset.pickTier = tier;
      btn.setAttribute('aria-pressed', 'false');
      const dot = document.createElement('i');
      dot.className = 'scv-rotor-dot';
      dot.style.background = prof.colorHex;
      const nm = document.createElement('span');
      nm.className = 'scv-pick-tier-nm';
      nm.textContent = prof.label;
      const eta = document.createElement('span');
      eta.className = 'scv-pick-tier-eta ui-mono';
      eta.textContent = '30s';
      const badge1x = document.createElement('span');
      badge1x.className = 'scv-pick-tier-once';
      badge1x.textContent = '1×';
      badge1x.hidden = true;
      btn.append(dot, nm, eta, badge1x);
      frag.append(btn);
      deployPickTierBtnRefs.set(tier, { btn, eta, badge1x });
    }
    deployPickTierPillsEl.replaceChildren(frag);
  }

  function syncDeployTransportDockUi() {
    ensureDeployTransportDockBuilt();
    if (!deployTransportDockEl || !deployTransportCardsEl) return null;
    const isAirTab = isDeployAirOnlyTab();
    const hoverInfo = rt.v.deployHoverSlug ? resolveDeployVehicleInfo(rt.v.deployHoverSlug) : null;
    const hoverIsAir = Boolean(hoverInfo && hoverInfo.channel !== 'ground');
    const showExempt = isAirTab || hoverIsAir;
    deployTransportDockEl.hidden = showExempt;
    if (deployAirExemptBarEl) deployAirExemptBarEl.hidden = !showExempt;
    if (deployFootDefaultHintEl) deployFootDefaultHintEl.hidden = true;

    const fleet = transportAirdrop.getFleetAvailability();
    const ra = fleet?.rotorAirspace || { used: fleet.globalDeliveringCount || 0, cap: V004_ROTOR_AIRSPACE_CAP, remaining: fleet.globalRemaining ?? 8, slots: [] };
    if (deployDockFleetChipEl) {
      deployDockFleetChipEl.textContent = `空域 ${ra.used}/${ra.cap}`;
      deployDockFleetChipEl.classList.toggle('is-full', ra.remaining <= 0);
      deployDockFleetChipEl.title = `全局 8 槽旋翼空域实时并发 ${ra.used}/${ra.cap}（固定翼 C-17 / C-130 不占旋翼槽）`;
    }
    if (deployDockAirspacePipsEl) {
      const nodes = deployDockAirspacePipsEl.children;
      for (let i = 0; i < nodes.length; i += 1) {
        const slot = ra.slots?.[i] || null;
        nodes[i].dataset.tier = slot?.tier || '';
        nodes[i].style.background = slot ? slot.colorHex : '';
      }
    }

    const activeDefault = normalizeRotorTier(rt.v.deployDefaultRotorTier || rt.v.deployDockLockedTier || 'ch53');
    const distM = estimateRotorDistanceM();
    const hoverCost = (hoverInfo && hoverInfo.channel === 'ground')
      ? resolveUnitDeployCost(hoverInfo.rec || { slug: hoverInfo.slug, iconKind: hoverInfo.iconKind })
      : 0;

    for (const tier of V004_ROTOR_TIER_ORDER) {
      const refs = deployDockCardRefs.get(tier);
      if (!refs) continue;
      const prof = getRotorTierProfile(tier);
      const isSelected = tier === activeDefault;
      const etaSec = Math.round(computeRotorEtaSec(tier, distM));
      const ratePct = Math.round(prof.freightRate * 100);
      const hoverFreight = hoverCost > 0 ? computeRotorPercentageFreight(hoverCost, tier) : 0;

      refs.freightEl.textContent = hoverCost > 0
        ? (hoverFreight > 0 ? `+${hoverFreight}` : '免运')
        : (ratePct > 0 ? `+${ratePct}%` : '免运');
      refs.etaEl.textContent = `~${etaSec}s`;
      refs.btn.classList.toggle('is-locked', isSelected);
      refs.btn.classList.toggle('is-compat', true);
      refs.btn.classList.toggle('is-incompat', false);
      refs.btn.classList.toggle('is-busy', ra.remaining <= 0);
      refs.btn.setAttribute('aria-pressed', String(isSelected));
      refs.btn.title = `${prof.label}（${prof.shortLabel} · ${prof.dispatchSpeedMps}m/s · ${ratePct > 0 ? `运费 +${ratePct}%` : '0% 免运费'} · 预计 ~${etaSec}s${tier === 'v22' ? ' · 落地 2.2s 强下洗震退' : ''}）· 点击设为默认投送档`;
    }
    return { showDock: !showExempt, fleet };
  }

  function syncDeployCardsTierCompatibility() {
    const listEl = document.getElementById('deploy-vehicle-list');
    if (!listEl) return;
    const recBySlug = new Map(rt.v.deployCatalogCache.map(it => [it.slug, it]));
    const cards = listEl.querySelectorAll('.ui-portrait-card[data-slug]');
    for (const card of cards) {
      card.classList.remove('is-tier-compat', 'is-tier-incompat');
      const rec = recBySlug.get(card.dataset.slug);
      if (rec) applyCardEconomyState(card, rec);
    }
  }

  function setDeployDockLockedTier(nextTier = 'ch53') {
    const normalized = normalizeRotorTier(nextTier || 'ch53');
    rt.v.deployDefaultRotorTier = normalized;
    rt.v.deployDockLockedTier = normalized;
    if (!rt.v.deployPickTempOverride) {
      rt.v.deployPreferredTier = normalized;
    }
    syncDeployTransportDockUi();
    syncDeployCardsTierCompatibility();
    rt.fn.refreshAirliftFlyoutIfOpen?.();
    return normalized;
  }

  function syncDeployPickCarrierChip(slug = null, cargoManifest = null, limits = null) {
    ensurePickTierPillsBuilt();
    const activeSlug = slug || rt.v.interaction?.getState?.()?.deploySlug || '';
    const lim = limits || resolveDeployBatchLimits(activeSlug);
    if (deployPickCarrierChipEl) deployPickCarrierChipEl.hidden = true;
    if (!lim?.isGround) {
      if (deployPickTierPillsEl) deployPickTierPillsEl.hidden = true;
      if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;
      return { compatCount: 0, tier: null, spec: null };
    }

    const activeTier = normalizeRotorTier(lim.preferredTier || rt.v.deployPreferredTier || rt.v.deployDefaultRotorTier || 'ch53');
    const distM = estimateRotorDistanceM();
    if (deployPickTierPillsEl) {
      deployPickTierPillsEl.hidden = false;
      for (const tier of V004_ROTOR_TIER_ORDER) {
        const ref = deployPickTierBtnRefs.get(tier);
        if (!ref) continue;
        const isAct = tier === activeTier;
        const eta = Math.round(computeRotorEtaSec(tier, distM));
        ref.eta.textContent = `${eta}s`;
        ref.btn.classList.toggle('is-active', isAct);
        ref.btn.setAttribute('aria-pressed', String(isAct));
        ref.badge1x.hidden = !(isAct && rt.v.deployPickTempOverride);
      }
    }
    // V-22 28m 下洗范围统一由 2D 原生高清层（空运吊运标绘.mjs · 方案 H）逐帧绘制；
    // 本函数仅 ~4Hz 刷新，不再写 3D 下洗环，避免低频位置滞后形成拖影双环。仅清理残留。
    if (rt.v.activeSupportPreview?.mode === 'v22_downwash') {
      rt.v.activeSupportPreview = null;
    }
    return { compatCount: 3, tier: activeTier, spec: lim.spec };
  }

  function syncDeployLiveTransportAvailability() {
    if (state.deployOpen && deployTransportDockEl && !deployTransportDockEl.hidden) {
      syncDeployTransportDockUi();
    }
    if (deployPickBannerEl && !deployPickBannerEl.hidden) {
      const activeSlug = rt.v.interaction?.getState?.()?.deploySlug || '';
      const cargoManifest = rt.v.activePickCargoItems && rt.v.activePickCargoItems.length > 0
        ? evaluateAirdropCargoManifest(rt.v.activePickCargoItems, rt.v.deployCargoPreferredTier)
        : null;
      const limits = (!cargoManifest && activeSlug) ? resolveDeployBatchLimits(activeSlug) : null;
      syncDeployPickCarrierChip(activeSlug, cargoManifest, limits);
    }
  }

  function cycleDeployTransportTier(dir = 1) {
    if (rt.v.interaction?.getState?.()?.mode !== 'deploy') return null;
    const step = dir >= 0 ? 1 : -1;
    const activeSlug = rt.v.interaction?.getState?.()?.deploySlug || '';
    if (rt.v.activePickCargoItems && rt.v.activePickCargoItems.length > 0) {
      const compat = resolveCompatibleCargoTiers(rt.v.activePickCargoItems);
      if (compat.length <= 1) {
        const only = compat[0];
        if (only) {
          pushHudToast(`当前混编仅兼容 ${resolveTierPillCaption(only.tier, only.spec?.modelSlug)}`, '无需切换其他承运机型', 'var(--ui-state-select)');
        }
        return only?.tier || null;
      }
      const curTier = rt.v.deployCargoPreferredTier || evaluateAirdropCargoManifest(rt.v.activePickCargoItems).tier;
      const curIdx = Math.max(0, compat.findIndex(t => t.tier === curTier));
      const nextEntry = compat[(curIdx + step + compat.length) % compat.length];
      return setDeployPreferredTier(nextEntry.tier, activeSlug);
    }
    const limits = resolveDeployBatchLimits(activeSlug);
    if (!limits.isGround || !limits.options.length) return null;
    if (limits.options.length <= 1) {
      const only = limits.options[0];
      pushHudToast(`该载具仅兼容 ${resolveTierPillCaption(only.tier, only.modelSlug)}`, '重装平台不支持旋翼或轻型运输机', 'var(--ui-state-select)');
      return only?.tier || null;
    }
    const curIdx = Math.max(0, limits.options.findIndex(o => o.tier === limits.preferredTier));
    const nextOpt = limits.options[(curIdx + step + limits.options.length) % limits.options.length];
    return setDeployPreferredTier(nextOpt.tier, activeSlug);
  }

  function setDeployPreferredTier(nextTier, slug = null) {
    const normalized = normalizeRotorTier(nextTier);
    const activeSlug = slug || rt.v.interaction?.getState?.()?.deploySlug || '';
    const limits = resolveDeployBatchLimits(activeSlug, normalized);
    if (!limits.isGround) return null;
    rt.v.deployPreferredTier = normalized;
    rt.v.deployPickTempOverride = normalized !== normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
    rt.v.deployBatchCount = Math.max(1, Math.min(limits.maxCount, rt.v.deployBatchCount));
    rt.v.interaction?.overlayLayer?.setDeployPreferredTier?.(normalized);
    syncDeployPickQtyUi(activeSlug);
    rt.v.interaction?.refreshDeployPreview?.();
    const fleet = transportAirdrop.getFleetAvailability(normalized);
    if ((fleet?.rotorAirspace?.remaining ?? fleet.globalRemaining) <= 0) {
      pushHudToast(
        `旋翼空域已满（${fleet.globalDeliveringCount}/${fleet.globalLimit}）`,
        '待在途旋翼机脱钩离场后即刻释放名额',
        'var(--ui-state-warn)',
      );
    }
    return normalized;
  }

  function syncDeployPickQtyUi(slug = null) {
    const activeSlug = slug || rt.v.interaction?.getState?.()?.deploySlug || '';
    const cargoManifest = rt.v.activePickCargoItems && rt.v.activePickCargoItems.length > 0
      ? evaluateAirdropCargoManifest(rt.v.activePickCargoItems, rt.v.deployCargoPreferredTier)
      : null;

    // 混编整舱落点态：单行展示承运机微标与架次总价预览（废除小数格数）
    const pickCostEl = document.getElementById('deploy-pick-cost-preview');
    const snap = combatSystem?.getEconomySnapshot?.() || null;
    const balance = Number(snap?.balance) || 0;
    const isInf = !shouldEnforceEconomy() || Boolean(snap?.sandboxInfinitePoints);

    if (cargoManifest && cargoManifest.isMixed && cargoManifest.spec) {
      const chipRes = syncDeployPickCarrierChip(activeSlug, cargoManifest, null);
      const mixedQuote = computeDeploymentQuote({
        items: rt.v.activePickCargoItems.map(it => ({ ...it, cost: resolveUnitDeployCost(it) })),
        tier: cargoManifest.spec.tier,
        deliveryMode: cargoManifest.spec.deliveryMode,
      });
      if (deployPickQtySegEl) {
        deployPickQtySegEl.hidden = false;
        if (deployPickAircraftLblEl) {
          deployPickAircraftLblEl.textContent = `混编 ${mixedQuote.sortieCount || 1}架 · ${cargoManifest.count}辆`;
        }
        deployPickQtySegEl.querySelectorAll('.ui-deploy-qty-btn').forEach(btn => {
          btn.hidden = true;
        });
      }
      if (pickCostEl) {
        pickCostEl.hidden = false;
        const short = isInf ? 0 : Math.max(0, mixedQuote.totalCost - balance);
        pickCostEl.textContent = short > 0
          ? `总价 ${mixedQuote.totalCost} (缺${short})`
          : `总价 ${mixedQuote.totalCost} (${mixedQuote.unitCostTotal}+${mixedQuote.freightCost})`;
        pickCostEl.classList.toggle('is-cant-afford', short > 0);
      }
      if (deployPickHintEl) {
        deployPickHintEl.textContent = chipRes.compatCount > 1
          ? '左键呼叫混编空投 · 按住拖定方向 · Tab 切机 · 右键返桌'
          : '左键呼叫混编空投 · 按住拖定方向 · 右键返桌';
      }
      return { isGround: true, isMixedCargo: true, maxCount: cargoManifest.count, spec: cargoManifest.spec };
    }

    const limits = resolveDeployBatchLimits(activeSlug);
    const info = resolveDeployVehicleInfo(activeSlug);
    const rapidWaves = Math.max(0, Number(rt.v.shiftRapidDropCount) || 0);
    const isShiftRapid = Boolean(rt.v.shiftKeyHeld || rapidWaves > 0);
    deployPickBannerEl?.classList.toggle('is-shift-rapid', isShiftRapid);
    const shiftHintText = rapidWaves > 0
      ? `Shift 连拍 · 已派 ${rapidWaves} 波 · 松开完成`
      : 'Shift 连拍 · 连续左键投送 · 松开完成';

    if (!limits.isGround) {
      rt.v.deployBatchCount = 1;
      syncDeployPickCarrierChip(activeSlug, null, limits);
      if (deployPickQtySegEl) deployPickQtySegEl.hidden = true;
      if (pickCostEl) {
        const eco = resolveCardEconomyDisplay(info.rec || { slug: activeSlug, channel: info.channel, iconKind: info.iconKind });
        pickCostEl.hidden = false;
        pickCostEl.textContent = eco.shortage > 0
          ? `${eco.isRearmDiscount ? '复飞整备' : '造价'} ${eco.effectiveCost} (缺${eco.shortage})`
          : `${eco.isRearmDiscount ? '复飞整备 22% · ' : '出动 '}${eco.effectiveCost} 点`;
        pickCostEl.classList.toggle('is-cant-afford', eco.shortage > 0);
      }
      if (deployPickHintEl) {
        deployPickHintEl.textContent = isShiftRapid ? shiftHintText : '左键单拍 · 按住 Shift 连拍 · 右键返桌';
      }
      return limits;
    }
    rt.v.deployPreferredTier = limits.preferredTier;
    syncDeployPickCarrierChip(activeSlug, cargoManifest, limits);
    rt.v.deployBatchCount = Math.max(1, Math.min(limits.maxCount, Math.floor(Number(rt.v.deployBatchCount) || 1)));
    const unitCost = resolveUnitDeployCost(info.rec || { slug: activeSlug, iconKind: info.iconKind });
    const pickQuote = computeDeploymentQuote({
      items: Array.from({ length: rt.v.deployBatchCount }, () => ({
        slug: activeSlug,
        iconKind: info.iconKind,
        deployCategory: limits.deployCategory,
        cost: unitCost,
      })),
      tier: limits.preferredTier,
      deliveryMode: limits.spec?.deliveryMode,
    });
    if (pickCostEl) {
      pickCostEl.hidden = false;
      const short = isInf ? 0 : Math.max(0, pickQuote.totalCost - balance);
      pickCostEl.textContent = short > 0
        ? `总价 ${pickQuote.totalCost} (缺${short})`
        : `总价 ${pickQuote.totalCost} (${pickQuote.unitCostTotal}+${pickQuote.freightCost})`;
      pickCostEl.classList.toggle('is-cant-afford', short > 0);
    }
    if (deployPickQtySegEl) {
      deployPickQtySegEl.hidden = false;
      if (deployPickAircraftLblEl) {
        deployPickAircraftLblEl.textContent = limits.spec?.aircraftPerVehicle === 2 ? '双机' : '单机';
      }
      deployPickQtySegEl.querySelectorAll('.ui-deploy-qty-btn').forEach(btn => {
        const q = Number(btn.dataset.deployQty) || 1;
        btn.hidden = q === 4 && limits.maxCount < 4;
        const overLimit = q > limits.maxCount;
        btn.disabled = overLimit;
        btn.classList.toggle('active', q === rt.v.deployBatchCount);
        btn.setAttribute('aria-pressed', String(q === rt.v.deployBatchCount));
        btn.title = overLimit
          ? `${limits.spec.label} 承运此车型单机上限 ${limits.maxCount} 辆`
          : `点击切换为单机空投 ${q} 辆`;
      });
    }
    if (deployPickHintEl) {
      deployPickHintEl.textContent = isShiftRapid ? shiftHintText : '左键单拍 · 按住 Shift 连拍 · 滚轮缩放 · Tab 切档';
    }
    return limits;
  }

  /**
   * V004 在途落点信标右键紧急撤单（旋翼 >4s / C-17 >6s 退还 100% 车价、运费沉没不退；C-130 起飞即锁定）
   */
  function tryCancelInboundBeaconAt(worldPt, maxDistM = 36) {
    if (!worldPt || !Number.isFinite(worldPt.x) || !Number.isFinite(worldPt.z)) return { handled: false };
    const activeAirdrops = transportAirdrop?.getActiveAirdrops?.() || [];
    let bestDrop = null;
    let bestDist = maxDistM;
    for (const d of activeAirdrops) {
      if (!d || d.released || !d.targetPos) continue;
      const dist = Math.hypot(d.targetPos.x - worldPt.x, d.targetPos.z - worldPt.z);
      if (dist <= bestDist) {
        bestDist = dist;
        bestDrop = d;
      }
    }
    if (!bestDrop) return { handled: false };

    const unit = combatSystem?.heroUnits?.find(u => u.id === bestDrop.unitId) || null;
    const orderCost = unit?.deployInbound?.orderCost || null;
    const tier = orderCost?.tier || bestDrop.spec?.tier || 'ch53';
    const etaRem = Number.isFinite(bestDrop.remainSec) ? bestDrop.remainSec : Number(unit?.deployInbound?.remainSec || 0);
    const unitCostTotal = Number(orderCost?.unitCostTotal ?? unit?.deployCost ?? resolveUnitDeployCost(unit || { slug: bestDrop.slug }));
    const freightCost = Number(orderCost?.freightCost ?? computeRotorPercentageFreight(unitCostTotal, tier));
    const usedTicket = Boolean(orderCost?.usedTicket);

    const evalRes = evaluateInFlightCancelEligibility({
      tier,
      etaRemainingSec: etaRem,
      unitCostTotal,
      freightCost,
      usedTicket,
    });
    if (!evalRes.allowed) {
      pushHudToast('无法撤单', evalRes.reason || '已进入进近锁定窗口', 'var(--ui-state-warn)');
      return { handled: true, cancelled: false, reason: evalRes.reason };
    }

    transportAirdrop?.cancelUnitAirdrop?.(bestDrop.unitId);
    if (unit) {
      combatSystem?.removeVehicle?.(unit.id);
    }
    const credit = combatSystem?.getEconomyRunner?.()?.refundInFlightCancel?.({
      tier,
      etaRemainingSec: etaRem,
      unitCostTotal,
      freightCost,
      usedTicket,
    }) || { refund: unitCostTotal, sunkFreight: freightCost };
    pushHudToast(
      `已紧急撤单：${unit?.shortName || bestDrop.slug}`,
      `退还车价 +${credit.refund} 点（沉没运费 ${credit.sunkFreight} 点不退）`,
      'var(--ui-state-safe)',
    );
    syncDeployLiveTransportAvailability();
    return { handled: true, cancelled: true, refund: credit.refund, sunkFreight: credit.sunkFreight, unitId: bestDrop.unitId };
  }

  function setDeployBatchCount(nextCount, slug = null) {
    const limits = resolveDeployBatchLimits(slug);
    if (!limits.isGround) {
      rt.v.deployBatchCount = 1;
    } else {
      rt.v.deployBatchCount = Math.max(1, Math.min(limits.maxCount, Math.floor(Number(nextCount) || 1)));
    }
    if (rt.v.activePickCargoItems && !evaluateAirdropCargoManifest(rt.v.activePickCargoItems).isMixed) {
      const baseItem = rt.v.activePickCargoItems[0];
      if (baseItem) {
        rt.v.activePickCargoItems = Array.from({ length: rt.v.deployBatchCount }, () => ({ ...baseItem }));
      }
    }
    syncDeployPickQtyUi(slug);
    return rt.v.deployBatchCount;
  }

  rt.fn.addRecToDeployCargo = addRecToDeployCargo;
  rt.fn.applyCardCargoVisualState = applyCardCargoVisualState;
  rt.fn.applyCardEconomyState = applyCardEconomyState;
  rt.fn.clearDeployCargo = clearDeployCargo;
  rt.fn.cycleDeployTransportTier = cycleDeployTransportTier;
  rt.fn.removeOneFromDeployCargo = removeOneFromDeployCargo;
  rt.fn.resolveCardEconomyDisplay = resolveCardEconomyDisplay;
  rt.fn.resolveCompatibleCargoTiers = resolveCompatibleCargoTiers;
  rt.fn.resolveDeliveryActionVerb = resolveDeliveryActionVerb;
  rt.fn.resolveDeployBatchLimits = resolveDeployBatchLimits;
  rt.fn.resolveDeployVehicleInfo = resolveDeployVehicleInfo;
  rt.fn.resolveTierPillCaption = resolveTierPillCaption;
  rt.fn.setDeployBatchCount = setDeployBatchCount;
  rt.fn.setDeployDockLockedTier = setDeployDockLockedTier;
  rt.fn.setDeployPreferredTier = setDeployPreferredTier;
  rt.fn.shouldEnforceEconomy = shouldEnforceEconomy;
  rt.fn.syncDeployCardsTierCompatibility = syncDeployCardsTierCompatibility;
  rt.fn.syncDeployCargoUi = syncDeployCargoUi;
  rt.fn.syncDeployLiveTransportAvailability = syncDeployLiveTransportAvailability;
  rt.fn.syncDeployPickQtyUi = syncDeployPickQtyUi;
  rt.fn.syncDeployTransportDockUi = syncDeployTransportDockUi;
  rt.fn.tryCancelInboundBeaconAt = tryCancelInboundBeaconAt;

  function handleShiftRapidRelease() {
    const hadShift = Boolean(rt.v.shiftKeyHeld);
    rt.v.shiftKeyHeld = false;
    if (rt.v.shiftRapidReenterTimer) {
      window.clearTimeout(rt.v.shiftRapidReenterTimer);
      rt.v.shiftRapidReenterTimer = 0;
    }
    const curMode = rt.v.interaction?.getState?.()?.mode;
    if ((rt.v.shiftRapidDropCount || 0) > 0) {
      rt.v.shiftRapidDropCount = 0;
      rt.v.deployBatchCount = 1;
      rt.v.deployPickTempOverride = false;
      rt.v.deployPreferredTier = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
      if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;
      state.deployPickReturnTable = false;
      rt.v.interaction?.overlayLayer?.setDeployPreferredTier?.(null);
      if (curMode === 'deploy') {
        rt.v.interaction.exitToPlay();
      }
      if (state.deployOpen) {
        rt.fn.setDeployDrawerOpen?.(false);
      } else {
        rt.fn.syncDeployLayoutMode?.();
      }
      return;
    }
    if (hadShift && curMode === 'deploy') {
      syncDeployPickQtyUi();
    }
  }

  return {
    mount() {
      // 跟踪 Shift 连拍态（松键自动退回常规指挥）、DEPLOY 态数字 1~4 数量键与 Alt+滚轮切档（裸滚轮 100% 归还 3D 镜头缩放）
      window.addEventListener('keydown', (ev) => {
        if (ev.key === 'Shift') {
          const wasHeld = Boolean(rt.v.shiftKeyHeld);
          rt.v.shiftKeyHeld = true;
          if (!wasHeld && rt.v.interaction?.getState?.()?.mode === 'deploy') {
            syncDeployPickQtyUi();
          }
        }
        if (rt.v.interaction?.getState?.()?.mode !== 'deploy') return;
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        const m = /^Digit([1-4])$/.exec(ev.code);
        if (m && !ev.shiftKey) {
          ev.preventDefault();
          setDeployBatchCount(Number(m[1]));
          rt.v.interaction?.refreshDeployPreview?.();
        }
      });
      window.addEventListener('keyup', (ev) => {
        if (ev.key === 'Shift') handleShiftRapidRelease();
      });
      window.addEventListener('blur', () => {
        handleShiftRapidRelease();
      });
      window.addEventListener('wheel', (ev) => {
        if (!ev.altKey) return;
        if (rt.v.interaction?.getState?.()?.mode !== 'deploy') return;
        ev.preventDefault();
        ev.stopPropagation();
        cycleDeployTransportTier(ev.deltaY > 0 ? 1 : -1);
      }, { passive: false, capture: true });

      if (deployPickTierPillsEl) {
        deployPickTierPillsEl.addEventListener('click', (ev) => {
          const btn = ev.target?.closest?.('.scv-pick-tier-btn[data-pick-tier]');
          if (!btn) return;
          ev.preventDefault();
          ev.stopPropagation();
          if (rt.v.interaction?.getState?.()?.mode !== 'deploy') return;
          if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
          setDeployPreferredTier(btn.dataset.pickTier);
        });
      }

      if (deployTransportCardsEl) {
        deployTransportCardsEl.addEventListener('click', (ev) => {
          const cardBtn = ev.target?.closest?.('.scv-transport-card[data-transport-tier]');
          if (!cardBtn) return;
          ev.preventDefault();
          ev.stopPropagation();
          const tier = normalizeRotorTier(cardBtn.dataset.transportTier);
          if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
          setDeployDockLockedTier(tier);
        });
      }

      if (deployPickCarrierChipEl) {
        deployPickCarrierChipEl.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (rt.v.interaction?.getState?.()?.mode !== 'deploy') return;
          cycleDeployTransportTier(1);
        });
      }

      if (deployPickQtySegEl) {
        deployPickQtySegEl.addEventListener('click', (ev) => {
          const btn = ev.target?.closest?.('.ui-deploy-qty-btn');
          if (!btn || btn.disabled) return;
          ev.preventDefault();
          ev.stopPropagation();
          const q = Number(btn.dataset.deployQty) || 1;
          setDeployBatchCount(q);
          rt.v.interaction?.refreshDeployPreview?.();
        });
      }
    },
  };
}
