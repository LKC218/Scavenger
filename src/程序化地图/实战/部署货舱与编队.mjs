// 部署运力档位、混载货舱与编制限额计算（SCAV-119 拆解自 预览入口.html）
import {
  MAX_HERO_UNITS,
  resolveDeployCategory,
} from '/src/程序化地图/场景运行.mjs';
import {
  createVehiclePortraitEl,
  applyVehicleSpriteSlot,
  playUiSfx,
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
  const deployTrayFootEl = document.getElementById('deploy-tray-foot');
  const deployTransportDockEl = document.getElementById('deploy-transport-dock');
  const deployTransportCardsEl = document.getElementById('deploy-transport-cards');
  const btnTransportAutoEl = document.getElementById('btn-transport-auto');
  const deployDockFleetChipEl = document.getElementById('deploy-dock-fleet-chip');
  const deployFootDefaultHintEl = document.getElementById('deploy-foot-default-hint');
  const deployCargoBarEl = document.getElementById('deploy-cargo-bar');
  const deployCargoMeterEl = document.getElementById('deploy-cargo-meter');
  const deployCargoCarrierEl = document.getElementById('deploy-cargo-carrier');
  const deployCargoFillBarEl = document.getElementById('deploy-cargo-fill-bar');
  const deployCargoSlotsEl = document.getElementById('deploy-cargo-slots');
  const deployCargoChipsEl = document.getElementById('deploy-cargo-chips');
  const btnCargoPickMapEl = document.getElementById('btn-cargo-pick-map');
  const deployDockCardRefs = new Map();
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
      const vehicleInfo = {
        slug: rec?.slug || '',
        iconKind: rec?.iconKind || 'ifv',
        deployCategory: rec?.deployCategory || resolveDeployCategory(rec || {}),
      };
      const locked = rt.v.deployDockLockedTier ? normalizeDeliveryTier(rt.v.deployDockLockedTier) : null;
      const opts = resolveDeliveryOptionsForVehicle(vehicleInfo);
      let minFreight = Infinity;
      let checkFreight = null;
      for (const opt of opts) {
        const ls = resolveSortieLoadSpec(opt.tier, vehicleInfo);
        const fCost = ls?.freightCost ?? deriveSortieFreightCost(opt.tier, {
          vehicleInfo,
          deliveryMode: opt.deliveryMode,
          aircraftCount: ls?.aircraftPerVehicle || 1,
        });
        if (fCost < minFreight) minFreight = fCost;
        if (locked && opt.tier === locked) checkFreight = fCost;
      }
      const effectiveFreight = checkFreight !== null ? checkFreight : (Number.isFinite(minFreight) ? minFreight : 30);
      const minTotalCheck = unitCost + effectiveFreight;
      const shortage = (enforce && !isSandbox) ? Math.max(0, minTotalCheck - balance) : 0;
      return {
        unitCost,
        effectiveCost: minTotalCheck,
        freightCost: effectiveFreight,
        shortage,
        isRearmDiscount: false,
        badgeText: shortage > 0 ? `缺 ${shortage}` : String(unitCost),
        tooltipCost: `单价 ${unitCost}（含运费起 ${minTotalCheck} 点）`,
      };
    }

    const isPlane = channel === 'plane';
    const isRearmReady = Boolean(isPlane && runner?.hasReadyFixedWing?.(rec?.slug));
    const effectiveCost = isRearmReady ? computeFixedWingRearmCost(unitCost) : unitCost;
    const shortage = (enforce && !isSandbox) ? Math.max(0, effectiveCost - balance) : 0;
    return {
      unitCost,
      effectiveCost,
      freightCost: 0,
      shortage,
      isRearmDiscount: isRearmReady,
      badgeText: shortage > 0 ? `缺 ${shortage}` : (isRearmReady ? `整备 ${effectiveCost}` : String(effectiveCost)),
      tooltipCost: isRearmReady ? `机库复飞整备 22% = ${effectiveCost} 点（原价 ${unitCost}）` : `出动造价 ${effectiveCost} 点`,
    };
  }

  function applyCardEconomyState(card, rec) {
    if (!card || !rec) return null;
    const eco = resolveCardEconomyDisplay(rec);
    card.classList.toggle('is-cant-afford', eco.shortage > 0);
    card.dataset.ecoShortage = String(eco.shortage);
    const badge = card.querySelector('.scv-card-cost-badge');
    if (badge) {
      if (badge.textContent !== eco.badgeText) badge.textContent = eco.badgeText;
      badge.classList.toggle('is-rearm-discount', eco.isRearmDiscount && eco.shortage <= 0);
      badge.classList.toggle('is-shortage', eco.shortage > 0);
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

  function applyCardCargoVisualState(card, rec, hasCargo) {
    if (!card || !rec) return;
    const isGround = (rec.channel || 'ground') === 'ground';
    const stagedQty = isGround ? getCargoCountBySlug(rec.slug) : 0;
    const addCheck = isGround ? canAddRecToCargo(rec) : { ok: false, reason: '' };
    const cardDisplayName = resolveDeployCardDisplayName(rec);
    card.classList.toggle('is-cargo-selected', stagedQty > 0);
    card.classList.toggle('is-cargo-unfit', Boolean(hasCargo && isGround && stagedQty === 0 && !addCheck.ok));

    const addBtn = card.querySelector('.ui-portrait-add-btn');
    if (addBtn) {
      addBtn.hidden = !isGround || stagedQty > 0;
      addBtn.disabled = !addCheck.ok;
      addBtn.title = addCheck.ok
        ? `将 ${cardDisplayName} 加入同机空运待发舱`
        : (addCheck.reason || '本架次货舱已满');
    }
    const stepper = card.querySelector('.ui-portrait-cargo-stepper');
    if (stepper) {
      stepper.hidden = !isGround || stagedQty <= 0;
      const valEl = stepper.querySelector('.ui-portrait-cargo-step-val');
      if (valEl) valEl.textContent = `×${stagedQty}`;
      const plusBtn = stepper.querySelector('[data-cargo-step="+1"]');
      if (plusBtn) {
        plusBtn.disabled = !addCheck.ok;
        plusBtn.title = addCheck.ok ? `再加 1 辆 ${cardDisplayName}` : (addCheck.reason || '本架次货舱已满');
      }
    }
  }

  function syncDeployCargoUi() {
    const prevHasCargo = Boolean(deployTrayFootEl?.classList.contains('has-cargo'));
    const hasCargo = rt.v.deployCargoItems.length > 0;
    const compatTiers = hasCargo ? resolveCompatibleCargoTiers(rt.v.deployCargoItems) : [];
    if (!hasCargo) {
      rt.v.deployCargoPreferredTier = null;
    } else if (rt.v.deployCargoPreferredTier && !compatTiers.some(t => t.tier === rt.v.deployCargoPreferredTier)) {
      rt.v.deployCargoPreferredTier = null;
    }
    const manifest = evaluateAirdropCargoManifest(rt.v.deployCargoItems, rt.v.deployCargoPreferredTier);
    if (hasCargo && manifest?.spec?.tier) {
      rt.v.deployCargoPreferredTier = manifest.spec.tier;
    }
    deployDrawerEl?.classList.toggle('has-cargo', hasCargo);
    deployTrayFootEl?.classList.toggle('has-cargo', hasCargo);
    if (deployCargoBarEl) deployCargoBarEl.hidden = !hasCargo;

    if (hasCargo && manifest.spec) {
      const isHeavy = manifest.spec.tier === 'c17';
      const isFull = manifest.remainingSlots < 1 - 1e-6;
      const canSwitch = compatTiers.length > 1;
      const fleet = transportAirdrop.getFleetAvailability();
      const ts = fleet?.tierSummary?.[manifest.spec.tier];
      const quote = computeDeploymentQuote({
        items: rt.v.deployCargoItems.map(it => ({ ...it, cost: resolveUnitDeployCost(it) })),
        tier: manifest.spec.tier,
        deliveryMode: manifest.spec.deliveryMode,
      });
      const sorties = quote.sortieCount || manifest.requiredSorties || 1;
      const slotHint = ts ? ` · 并发余量 ${ts.remaining}/${ts.limit}` : '';
      if (deployCargoMeterEl) {
        deployCargoMeterEl.classList.toggle('is-heavy', isHeavy);
        deployCargoMeterEl.classList.toggle('is-full', isFull);
        deployCargoMeterEl.title = `${manifest.label} · ${sorties} 架次 (${rt.v.deployCargoItems.length} 辆) · 车价 ${quote.unitCostTotal} + 运费 ${quote.freightCost} = ${quote.totalCost}${slotHint}`;
      }
      if (deployCargoCarrierEl) {
        const cap = resolveTierPillCaption(manifest.spec.tier, manifest.spec.modelSlug);
        deployCargoCarrierEl.textContent = canSwitch ? `${cap} ⇄` : cap;
        deployCargoCarrierEl.classList.toggle('is-switchable', canSwitch);
        deployCargoCarrierEl.dataset.cargoTier = manifest.spec.tier;
        deployCargoCarrierEl.title = canSwitch
          ? `当前承运：${manifest.label}${slotHint} · 点击循环切换兼容机型（${compatTiers.map(t => resolveTierPillCaption(t.tier, t.spec?.modelSlug)).join(' / ')}）`
          : `当前清单锁定兼容承运机：${manifest.label}${slotHint}`;
      }
      if (deployCargoFillBarEl) {
        const pct = Math.min(100, Math.round((manifest.usedSlots / Math.max(1, manifest.capacitySlots)) * 100));
        deployCargoFillBarEl.style.width = `${pct}%`;
      }
      if (deployCargoSlotsEl) {
        deployCargoSlotsEl.textContent = `${sorties} 架次 · ${rt.v.deployCargoItems.length} 辆 · 合计 ${quote.totalCost} (${quote.unitCostTotal}+${quote.freightCost})`;
      }
      if (deployCargoChipsEl) {
        const grouped = new Map();
        for (const it of rt.v.deployCargoItems) {
          const cur = grouped.get(it.slug);
          if (cur) cur.qty += 1;
          else grouped.set(it.slug, { slug: it.slug, name: it.name || it.slug, qty: 1 });
        }
        const frag = document.createDocumentFragment();
        for (const entry of grouped.values()) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'ui-deploy-cargo-chip';
          chip.dataset.cargoRemove = entry.slug;
          chip.title = `点击移出 1 辆 ${entry.name}`;
          const nm = document.createElement('span');
          nm.textContent = entry.name;
          const qt = document.createElement('span');
          qt.className = 'ui-deploy-cargo-chip-qty';
          qt.textContent = `×${entry.qty}`;
          const xEl = document.createElement('span');
          xEl.className = 'ui-deploy-cargo-chip-x';
          xEl.textContent = '×';
          chip.append(nm, qt, xEl);
          chip.addEventListener('click', (ev) => {
            ev.stopPropagation();
            removeOneFromDeployCargo(entry.slug);
          });
          frag.append(chip);
        }
        deployCargoChipsEl.replaceChildren(frag);
      }
      if (btnCargoPickMapEl) {
        btnCargoPickMapEl.textContent = `地图选点 (${manifest.count})`;
      }
    }

    // 原地刷新可见兵牌卡片的加选高亮、步进器与满舱禁用态（0 DOM 重建）
    const listEl = document.getElementById('deploy-vehicle-list');
    if (listEl) {
      const recBySlug = new Map(rt.v.deployCatalogCache.map(it => [it.slug, it]));
      listEl.querySelectorAll('.ui-portrait-card[data-slug]').forEach(card => {
        const rec = recBySlug.get(card.dataset.slug);
        if (rec) applyCardCargoVisualState(card, rec, hasCargo);
      });
    }
    syncDeployTransportDockUi();
    syncDeployCardsTierCompatibility();
    if (prevHasCargo !== hasCargo && hudGridEl?.classList.contains('is-deploy-table')) {
      syncDeployTableGridMetrics();
    }
    return manifest;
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
    const rawOptions = resolveDeliveryOptionsForVehicle(vehicleInfo);
    const orderRank = new Map(AIRDROP_DELIVERY_TIER_ORDER.map((t, idx) => [t, idx]));
    const options = [...rawOptions].sort((a, b) => (orderRank.get(a.tier) ?? 99) - (orderRank.get(b.tier) ?? 99));
    const requested = preferredTierOverride !== undefined
      ? normalizeDeliveryTier(preferredTierOverride)
      : normalizeDeliveryTier(rt.v.deployPreferredTier);
    const validRequested = requested && options.some(o => o.tier === requested) ? requested : null;
    const defaultTier = options.find(o => o.recommended)?.tier
      || resolveDefaultDeliveryTier(vehicleInfo)
      || options[0]?.tier
      || 'c130';
    const activeTier = validRequested || defaultTier;
    const spec = resolveAirdropPayloadQuota(vehicleInfo, activeTier);
    const quota = combatSystem.getDeployQuotaSummary();
    const catRemain = quota?.categories?.[info.deployCategory]?.remaining ?? MAX_HERO_UNITS;
    const totalRemain = Math.max(0, (quota?.maxTotal || MAX_HERO_UNITS) - (quota?.total || 0));
    const availQuota = Math.max(0, Math.min(catRemain, totalRemain));
    const maxCount = Math.max(1, Math.min(spec.maxPerFlight, Math.max(1, availQuota)));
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

  function ensureDeployTransportDockBuilt() {
    if (!deployTransportCardsEl || deployDockCardRefs.size >= AIRDROP_DELIVERY_TIER_ORDER.length) return;
    const frag = document.createDocumentFragment();
    for (const tier of AIRDROP_DELIVERY_TIER_ORDER) {
      const tierDef = AIRDROP_DELIVERY_TIERS[tier];
      if (!tierDef) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'scv-transport-card';
      btn.dataset.transportTier = tier;
      btn.setAttribute('aria-pressed', 'false');

      const artWrap = document.createElement('span');
      artWrap.className = 'scv-transport-card-art';
      const artStage = createVehiclePortraitEl(tierDef.defaultSlug, {
        kind: tierDef.aircraftClass === 'fixed_wing' ? 'plane' : 'heli',
        iconSize: 22,
        alt: tierDef.label,
      });
      artStage.dataset.activeSlug = tierDef.defaultSlug;
      artWrap.append(artStage);

      const infoWrap = document.createElement('span');
      infoWrap.className = 'scv-transport-card-info';

      const topRow = document.createElement('span');
      topRow.className = 'scv-transport-card-top';
      const recEl = document.createElement('span');
      recEl.className = 'scv-transport-rec';
      recEl.textContent = '荐';
      recEl.hidden = true;
      const nameEl = document.createElement('span');
      nameEl.className = 'scv-transport-name';
      nameEl.textContent = TIER_SHORT_LABELS[tier] || tierDef.label;
      const ratioEl = document.createElement('span');
      ratioEl.className = 'scv-transport-ratio';
      ratioEl.textContent = '×1';
      const quotaEl = document.createElement('span');
      quotaEl.className = 'scv-transport-quota';
      quotaEl.textContent = `${tierDef.maxConcurrent}/${tierDef.maxConcurrent}`;
      topRow.append(recEl, nameEl, ratioEl, quotaEl);

      const subRow = document.createElement('span');
      subRow.className = 'scv-transport-card-sub';
      const modeEl = document.createElement('span');
      modeEl.className = 'scv-transport-mode';
      modeEl.textContent = TIER_SHORT_MODES[tierDef.deliveryMode] || '空投';
      const freightEl = document.createElement('span');
      freightEl.className = 'scv-transport-freight';
      freightEl.textContent = `+${AIRDROP_FREIGHT_BASE_COSTS[tier] || 30}`;
      const etaEl = document.createElement('span');
      etaEl.className = 'scv-transport-eta';
      etaEl.textContent = '~25s';
      subRow.append(modeEl, freightEl, etaEl);

      infoWrap.append(topRow, subRow);
      btn.append(artWrap, infoWrap);
      frag.append(btn);
      deployDockCardRefs.set(tier, { btn, artStage, recEl, nameEl, ratioEl, quotaEl, modeEl, freightEl, etaEl });
    }
    deployTransportCardsEl.replaceChildren(frag);
  }

  function syncDeployTransportDockUi() {
    ensureDeployTransportDockBuilt();
    if (!deployTransportDockEl || !deployTransportCardsEl) return null;
    const showDock = !isDeployAirOnlyTab();
    deployTransportDockEl.hidden = !showDock;
    if (deployFootDefaultHintEl) {
      deployFootDefaultHintEl.hidden = showDock;
    }

    const fleet = transportAirdrop.getFleetAvailability();
    if (deployDockFleetChipEl) {
      deployDockFleetChipEl.textContent = `空运 ${fleet.globalDeliveringCount}/${fleet.globalLimit}`;
      deployDockFleetChipEl.classList.toggle('is-full', fleet.globalRemaining <= 0);
      deployDockFleetChipEl.title = `战区空运走廊实时并发 ${fleet.globalDeliveringCount}/${fleet.globalLimit} 架 · 离场折返 ${fleet.egressingCount} 架 · 总在空 ${fleet.totalInAirCount}/${fleet.totalLimit}`;
    }

    const hasCargo = rt.v.deployCargoItems.length > 0;
    const compatCargo = hasCargo ? resolveCompatibleCargoTiers(rt.v.deployCargoItems) : [];
    const compatCargoMap = new Map(compatCargo.map(c => [c.tier, c]));
    const cargoAutoSpec = hasCargo ? evaluateAirdropCargoManifest(rt.v.deployCargoItems, null) : null;
    const activeCargoTier = hasCargo ? (rt.v.deployCargoPreferredTier || cargoAutoSpec?.tier || null) : null;
    const recCargoTier = hasCargo ? (cargoAutoSpec?.tier || null) : null;

    let hoverGroundInfo = null;
    let hoverOptionsMap = null;
    let hoverRecommendedTier = null;
    if (!hasCargo && rt.v.deployHoverSlug) {
      const info = resolveDeployVehicleInfo(rt.v.deployHoverSlug);
      if (info.channel === 'ground') {
        hoverGroundInfo = info;
        const limits = resolveDeployBatchLimits(rt.v.deployHoverSlug, rt.v.deployDockLockedTier);
        hoverOptionsMap = new Map((limits.options || []).map(o => [o.tier, o]));
        hoverRecommendedTier = limits.recommendedTier || null;
      }
    }

    if (btnTransportAutoEl) {
      const isAutoMode = hasCargo ? (!rt.v.deployCargoPreferredTier || rt.v.deployCargoPreferredTier === recCargoTier) : !rt.v.deployDockLockedTier;
      btnTransportAutoEl.textContent = hasCargo ? '自动配机' : '自动推荐';
      btnTransportAutoEl.classList.toggle('is-active', isAutoMode);
      btnTransportAutoEl.setAttribute('aria-pressed', String(isAutoMode));
    }

    for (const tier of AIRDROP_DELIVERY_TIER_ORDER) {
      const refs = deployDockCardRefs.get(tier);
      if (!refs) continue;
      const tierDef = AIRDROP_DELIVERY_TIERS[tier];
      const ts = fleet.tierSummary?.[tier] || {
        remaining: tierDef?.maxConcurrent || 1,
        limit: tierDef?.maxConcurrent || 1,
        used: 0,
      };

      let isCompat = true;
      let isRecommended = false;
      let isLocked = false;
      let spec = null;
      let modelSlug = tierDef?.defaultSlug || '';
      let maxPerFlight = tierDef?.maxVehicles || 1;
      let ratioLabel = `×${maxPerFlight}`;
      let freightVal = AIRDROP_FREIGHT_BASE_COSTS[tier] || tierDef?.freightBase || 30;
      let requiredSlots = 1;

      if (hasCargo) {
        const hit = compatCargoMap.get(tier);
        isCompat = Boolean(hit);
        isRecommended = tier === recCargoTier;
        isLocked = tier === activeCargoTier;
        spec = hit?.spec || resolveAirdropPayloadQuota({ slug: '' }, tier);
        modelSlug = spec?.modelSlug || modelSlug;
        maxPerFlight = hit?.manifest?.count || spec?.maxPerFlight || maxPerFlight;
        requiredSlots = Math.max(1, Number(spec?.aircraftPerVehicle) || 1);
        const mQuote = computeDeploymentQuote({
          items: rt.v.deployCargoItems.map(it => ({ ...it, cost: resolveUnitDeployCost(it) })),
          tier,
          deliveryMode: spec?.deliveryMode,
        });
        freightVal = mQuote.freightCost || freightVal;
        ratioLabel = requiredSlots === 2 ? '需2架' : `${mQuote.sortieCount || 1}架`;
      } else if (hoverOptionsMap) {
        const opt = hoverOptionsMap.get(tier);
        isCompat = Boolean(opt);
        isRecommended = tier === hoverRecommendedTier;
        isLocked = Boolean(rt.v.deployDockLockedTier && rt.v.deployDockLockedTier === tier);
        spec = opt?.spec || resolveAirdropPayloadQuota({ slug: '' }, tier);
        modelSlug = opt?.modelSlug || spec?.modelSlug || modelSlug;
        maxPerFlight = opt?.maxPerFlight || spec?.maxPerFlight || maxPerFlight;
        const loadSpec = resolveSortieLoadSpec(tier, hoverGroundInfo?.rec);
        requiredSlots = Math.max(1, Number(loadSpec?.aircraftPerVehicle || spec?.aircraftPerVehicle) || 1);
        freightVal = loadSpec?.freightCost ?? deriveSortieFreightCost(tier, {
          vehicleInfo: hoverGroundInfo?.rec,
          deliveryMode: spec?.deliveryMode,
          aircraftCount: requiredSlots,
        });
        ratioLabel = requiredSlots === 2 ? '需2架' : `×${maxPerFlight}`;
      } else {
        isCompat = true;
        isRecommended = false;
        isLocked = Boolean(rt.v.deployDockLockedTier && rt.v.deployDockLockedTier === tier);
        spec = resolveAirdropPayloadQuota({ slug: '' }, tier);
        modelSlug = spec?.modelSlug || modelSlug;
        requiredSlots = Math.max(1, Number(spec?.aircraftPerVehicle) || 1);
        freightVal = deriveSortieFreightCost(tier, { aircraftCount: requiredSlots });
        ratioLabel = maxPerFlight > 1 ? `×${maxPerFlight}` : '×1';
      }
      const isBusy = ts.remaining < requiredSlots || fleet.globalRemaining < requiredSlots;

      if (modelSlug && refs.artStage.dataset.activeSlug !== modelSlug) {
        refs.artStage.dataset.activeSlug = modelSlug;
        applyVehicleSpriteSlot(refs.artStage, modelSlug);
      }

      const caption = resolveTierPillCaption(tier, modelSlug);
      const modeText = TIER_SHORT_MODES[spec?.deliveryMode || tierDef?.deliveryMode] || '空投';
      const etaSec = estimateDeployTierEtaSec(spec);
      const isPressed = isLocked || (!hasCargo && !rt.v.deployDockLockedTier && isRecommended);

      refs.nameEl.textContent = caption;
      if (refs.ratioEl) refs.ratioEl.textContent = ratioLabel;
      refs.quotaEl.textContent = `${ts.remaining}/${ts.limit}`;
      refs.modeEl.textContent = modeText;
      if (refs.freightEl) refs.freightEl.textContent = `+${freightVal}`;
      refs.etaEl.textContent = `~${etaSec}s`;
      refs.recEl.hidden = !isRecommended;

      refs.btn.classList.toggle('is-locked', isLocked);
      refs.btn.classList.toggle('is-recommended', isRecommended);
      refs.btn.classList.toggle('is-compat', (hasCargo || Boolean(hoverOptionsMap)) && isCompat);
      refs.btn.classList.toggle('is-incompat', (hasCargo || Boolean(hoverOptionsMap)) && !isCompat);
      refs.btn.classList.toggle('is-busy', isBusy);
      refs.btn.setAttribute('aria-pressed', String(isPressed));
      const hoverPrefix = hoverGroundInfo
        ? `${resolveDeployCardDisplayName(hoverGroundInfo.rec) || hoverGroundInfo.slug} ${isCompat ? '可配' : '不可配'} · `
        : '';
      const slotReqNote = requiredSlots > 1 ? `需 ${requiredSlots} 并发名额 · ` : '';
      refs.btn.title = `${hoverPrefix}${spec?.label || caption}（${resolveDeliveryActionVerb(spec)} · ${ratioLabel} · 运费 +${freightVal} · ${slotReqNote}余量 ${ts.remaining}/${ts.limit} · 预计 ~${etaSec}s）${hasCargo ? (isCompat ? ' · 点击切为混编承运机' : ' · 当前混编清单不兼容') : ' · 点击锁定/解锁偏好机型'}`;
    }
    return { showDock, fleet };
  }

  function syncDeployCardsTierCompatibility() {
    const listEl = document.getElementById('deploy-vehicle-list');
    if (!listEl) return;
    const activeLock = rt.v.deployCargoItems.length > 0 ? null : normalizeDeliveryTier(rt.v.deployDockLockedTier);
    const cards = listEl.querySelectorAll('.ui-portrait-card[data-slug]');
    if (!activeLock) {
      for (const card of cards) {
        card.classList.remove('is-tier-compat', 'is-tier-incompat');
      }
      return;
    }
    const recBySlug = new Map(rt.v.deployCatalogCache.map(it => [it.slug, it]));
    for (const card of cards) {
      const slug = card.dataset.slug;
      const rec = recBySlug.get(slug);
      const ch = rec?.channel || card.dataset.channel || 'ground';
      if (ch !== 'ground') {
        card.classList.remove('is-tier-compat', 'is-tier-incompat');
        continue;
      }
      const opts = resolveDeliveryOptionsForVehicle({
        slug,
        iconKind: rec?.iconKind || 'ifv',
        deployCategory: rec?.deployCategory || card.dataset.deployCat || 'armor',
      });
      const ok = opts.some(o => o.tier === activeLock);
      card.classList.toggle('is-tier-compat', ok);
      card.classList.toggle('is-tier-incompat', !ok);
    }
  }

  function setDeployDockLockedTier(nextTier = null) {
    const normalized = nextTier ? normalizeDeliveryTier(nextTier) : null;
    rt.v.deployDockLockedTier = normalized && AIRDROP_DELIVERY_TIERS[normalized] ? normalized : null;
    syncDeployTransportDockUi();
    syncDeployCardsTierCompatibility();
    return rt.v.deployDockLockedTier;
  }

  function syncDeployPickCarrierChip(slug = null, cargoManifest = null, limits = null) {
    if (!deployPickCarrierChipEl) return { compatCount: 0, tier: null, spec: null };
    const activeSlug = slug || rt.v.interaction?.getState?.()?.deploySlug || '';
    const isCargo = Boolean(cargoManifest && cargoManifest.spec);
    let tier = null;
    let spec = null;
    let compatCount = 0;
    if (isCargo) {
      spec = cargoManifest.spec;
      tier = cargoManifest.tier || spec.tier;
      compatCount = resolveCompatibleCargoTiers(rt.v.activePickCargoItems || []).length;
    } else {
      const lim = limits || resolveDeployBatchLimits(activeSlug);
      if (!lim?.isGround || !lim.spec) {
        deployPickCarrierChipEl.hidden = true;
        return { compatCount: 0, tier: null, spec: null };
      }
      spec = lim.spec;
      tier = lim.preferredTier || spec.tier;
      compatCount = (lim.options || []).length;
    }

    const tierDef = AIRDROP_DELIVERY_TIERS[tier];
    const modelSlug = spec?.modelSlug || tierDef?.defaultSlug || '';
    const fleet = transportAirdrop.getFleetAvailability();
    const ts = fleet.tierSummary?.[tier] || { remaining: 1, limit: 1, used: 0 };
    const isBusy = ts.remaining <= 0 || fleet.globalRemaining <= 0;
    const etaSec = estimateDeployTierEtaSec(spec);
    const caption = resolveTierPillCaption(tier, modelSlug);

    if (deployPickCarrierArtEl) {
      if (!deployPickCarrierStageEl) {
        deployPickCarrierStageEl = createVehiclePortraitEl(modelSlug, {
          kind: spec?.aircraftClass === 'fixed_wing' ? 'plane' : 'heli',
          iconSize: 16,
          alt: caption,
        });
        deployPickCarrierStageEl.dataset.activeSlug = modelSlug;
        deployPickCarrierArtEl.replaceChildren(deployPickCarrierStageEl);
      } else if (deployPickCarrierStageEl.dataset.activeSlug !== modelSlug) {
        deployPickCarrierStageEl.dataset.activeSlug = modelSlug;
        applyVehicleSpriteSlot(deployPickCarrierStageEl, modelSlug);
      }
    }

    if (deployPickCarrierNameEl) deployPickCarrierNameEl.textContent = caption;
    if (deployPickCarrierQuotaEl) deployPickCarrierQuotaEl.textContent = `${ts.remaining}/${ts.limit}`;
    if (deployPickCarrierEtaEl) deployPickCarrierEtaEl.textContent = `~${etaSec}s`;
    deployPickCarrierChipEl.dataset.deployTier = tier || '';
    deployPickCarrierChipEl.dataset.compatCount = String(compatCount);
    deployPickCarrierChipEl.classList.toggle('is-busy', isBusy);
    deployPickCarrierChipEl.classList.toggle('is-switchable', compatCount > 1);
    deployPickCarrierChipEl.hidden = false;
    deployPickCarrierChipEl.title = compatCount > 1
      ? `${spec?.label || caption}（${resolveDeliveryActionVerb(spec)} · 余量 ${ts.remaining}/${ts.limit} · 预计 ~${etaSec}s）· 按 Tab 轮切兼容机型`
      : `${spec?.label || caption}（${resolveDeliveryActionVerb(spec)} · 余量 ${ts.remaining}/${ts.limit} · 预计 ~${etaSec}s · 唯一兼容机型）`;
    return { compatCount, tier, spec };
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
    const normalized = normalizeDeliveryTier(nextTier);
    if (!normalized) return null;
    const activeSlug = slug || rt.v.interaction?.getState?.()?.deploySlug || '';
    if (rt.v.activePickCargoItems && rt.v.activePickCargoItems.length > 0) {
      const compat = resolveCompatibleCargoTiers(rt.v.activePickCargoItems);
      if (!compat.some(t => t.tier === normalized)) return rt.v.deployCargoPreferredTier;
      rt.v.deployCargoPreferredTier = normalized;
    } else {
      const limits = resolveDeployBatchLimits(activeSlug, normalized);
      if (!limits.isGround) return null;
      rt.v.deployPreferredTier = limits.preferredTier;
      rt.v.deployBatchCount = Math.max(1, Math.min(limits.maxCount, rt.v.deployBatchCount));
    }
    const activeTier = rt.v.activePickCargoItems && rt.v.activePickCargoItems.length > 0
      ? rt.v.deployCargoPreferredTier
      : rt.v.deployPreferredTier;
    rt.v.interaction?.overlayLayer?.setDeployPreferredTier?.(activeTier);
    syncDeployPickQtyUi(activeSlug);
    rt.v.interaction?.refreshDeployPreview?.();
    const fleet = transportAirdrop.getFleetAvailability(activeTier);
    const ts = fleet?.tierSummary?.[activeTier];
    if (fleet.globalRemaining <= 0) {
      pushHudToast(
        `战区空运走廊已满（${fleet.globalDeliveringCount}/${fleet.globalLimit}）`,
        '待在途运输机完成投送进入离场折返后即刻释放名额',
        'var(--ui-state-warn)',
      );
    } else if (ts && ts.remaining <= 0) {
      pushHudToast(
        `${ts.label || resolveTierPillCaption(activeTier)} 已达并发上限（${ts.used}/${ts.limit}）`,
        '可按 Tab 切换其他兼容运输机，或待本机型离场后呼叫',
        'var(--ui-state-warn)',
      );
    }
    return activeTier;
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
        deployPickHintEl.textContent = '左键呼叫 · 按住拖定方向 · 右键返回发牌桌';
      }
      return limits;
    }
    rt.v.deployPreferredTier = limits.preferredTier;
    const chipRes = syncDeployPickCarrierChip(activeSlug, cargoManifest, limits);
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
      const modeVerb = resolveDeliveryActionVerb(limits.spec);
      deployPickHintEl.textContent = chipRes.compatCount > 1
        ? `左键呼叫${modeVerb} · 按住拖定方向 · Tab 切机 · 右键返桌`
        : `左键呼叫${modeVerb} · 按住拖定方向 · 右键返桌`;
    }
    return limits;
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

  return {
    mount() {
      const btnCargoClearEl = document.getElementById('btn-cargo-clear');

      if (deployCargoCarrierEl) {
        deployCargoCarrierEl.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (!rt.v.deployCargoItems.length) return;
          const compat = resolveCompatibleCargoTiers(rt.v.deployCargoItems);
          if (compat.length <= 1) {
            const only = compat[0];
            pushHudToast(
              `当前货舱已锁定 ${only?.spec?.label || '兼容运输机'}`,
              '多车混编或重装车辆仅支持兼容承运机型',
              'var(--ui-state-select)',
            );
            return;
          }
          const curTier = rt.v.deployCargoPreferredTier || evaluateAirdropCargoManifest(rt.v.deployCargoItems).tier;
          const curIdx = compat.findIndex(t => t.tier === curTier);
          const nextEntry = compat[(curIdx + 1) % compat.length];
          rt.v.deployCargoPreferredTier = nextEntry.tier;
          if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
          syncDeployCargoUi();
        });
      }

      if (btnCargoClearEl) {
        btnCargoClearEl.addEventListener('click', (ev) => {
          ev.stopPropagation();
          clearDeployCargo();
        });
      }
      if (btnCargoPickMapEl) {
        btnCargoPickMapEl.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (!rt.v.deployCargoItems.length) return;
          enterDeployCargoPickFlow([...deployCargoItems], rt.v.deployCargoPreferredTier);
        });
      }

      if (deployTransportCardsEl) {
        deployTransportCardsEl.addEventListener('click', (ev) => {
          const cardBtn = ev.target?.closest?.('.scv-transport-card[data-transport-tier]');
          if (!cardBtn) return;
          ev.preventDefault();
          ev.stopPropagation();
          const tier = normalizeDeliveryTier(cardBtn.dataset.transportTier);
          if (!tier) return;
          if (rt.v.deployCargoItems.length > 0) {
            const compat = resolveCompatibleCargoTiers(rt.v.deployCargoItems);
            if (!compat.some(t => t.tier === tier)) {
              pushHudToast(
                `当前混编舱不兼容 ${TIER_SHORT_LABELS[tier] || tier.toUpperCase()}`,
                '重装或超格混编仅可使用高亮兼容机型',
                'var(--ui-state-warn)',
              );
              return;
            }
            rt.v.deployCargoPreferredTier = tier;
            if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
            syncDeployCargoUi();
            return;
          }
          if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
          setDeployDockLockedTier(rt.v.deployDockLockedTier === tier ? null : tier);
        });
      }

      if (btnTransportAutoEl) {
        btnTransportAutoEl.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
          if (rt.v.deployCargoItems.length > 0) {
            rt.v.deployCargoPreferredTier = null;
            syncDeployCargoUi();
            return;
          }
          setDeployDockLockedTier(null);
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
