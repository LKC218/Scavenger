import { canonicalFixedWingSlug } from '../固定翼炮艇构型.mjs';
// 载具部署落地、固定翼油弹返航与编队重整（SCAV-119 拆解自 预览入口.html）
import {
  MAX_HERO_UNITS,
  DEPLOY_CATEGORY_LABELS,
  normalizeDeployCategoryKey,
  resolveDeployCategory,
} from '/src/程序化地图/场景运行.mjs';
import { resolveCardWeightProfile } from '/ui/交互控件.mjs';
import { resolveVehicleArchetype } from '/src/交互系统/契约与仲裁.mjs';
import { computeNearestEdgeInbound } from '/src/程序化地图/固定翼底座.mjs';
import {
  MAX_CONCURRENT_AIRDROP_FLIGHTS,
  AIRDROP_DELIVERY_MODES,
  normalizeDeliveryTier,
  resolveAirdropPayloadQuota,
  computeCorridorDropOffsets,
  AIRDROP_DROGUE_SEC,
  AIRDROP_DESCENT_SPEED_MPS,
} from '/src/程序化地图/运输机空投.mjs';
import { resolveUnitDeployCost } from '/src/程序化地图/经济与增援规则.mjs';
import {
  normalizeRotorTier,
  computeRotorPercentageFreight,
  evaluateRotorAirspaceGate,
} from '/src/程序化地图/空运三档与特种支援规则.mjs';
import {
  SPECIAL_UNIT_RUNTIME_CAPS,
  SPECIAL_AIRLIFT_SLING_PROFILE,
  isSpecialUnitSlug,
} from '/src/程序化地图/特殊战备契约.mjs';
export function registerDeploySortieModule(rt) {
  const {
    TIER_SHORT_LABELS,
    airAudio,
    b1Manifest,
    combatSystem,
    deployDrawerEl,
    deployFilterState,
    deployPickBannerEl,
    fastColdStartOnly,
    fixedWingBase,
    heavyCardAnim,
    isAirLabMode,
    isHordeLabMode,
    minimapEngine,
    physicsEngine,
    spatialAudio,
    state,
    support,
    transportAirdrop,
    vfxEngine,
  } = rt;
  const deployCargoManifestFlow = (...args) => rt.fn.deployCargoManifestFlow(...args);
  const patchDeployCardsQuotaInPlace = (...args) => rt.fn.patchDeployCardsQuotaInPlace(...args);
  const pulseTopbarEconomyShortage = (...args) => rt.fn.pulseTopbarEconomyShortage(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const resolveDeliveryActionVerb = (...args) => rt.fn.resolveDeliveryActionVerb(...args);
  const resolveDeployBatchLimits = (...args) => rt.fn.resolveDeployBatchLimits(...args);
  const resolveDeployCardDisplayName = (...args) => rt.fn.resolveDeployCardDisplayName(...args);
  const resolveDeployVehicleInfo = (...args) => rt.fn.resolveDeployVehicleInfo(...args);
  const resolveTierPillCaption = (...args) => rt.fn.resolveTierPillCaption(...args);
  const setDeployDrawerOpen = (...args) => rt.fn.setDeployDrawerOpen(...args);
  const setDeployInspectSlug = (...args) => rt.fn.setDeployInspectSlug(...args);
  const shouldEnforceEconomy = (...args) => rt.fn.shouldEnforceEconomy(...args);
  const syncCombatHud = (...args) => rt.fn.syncCombatHud(...args);
  const syncDeployLayoutMode = (...args) => rt.fn.syncDeployLayoutMode(...args);
  const syncDeployPickQtyUi = (...args) => rt.fn.syncDeployPickQtyUi?.(...args);
  const syncDeployQuotaBadge = (...args) => rt.fn.syncDeployQuotaBadge(...args);

  const getSpecialUnitPool = () => rt.specialUnitPool || rt.v?.specialUnitPool || null;
  let specialPoolSeq = 0;
  let pendingSpecialSlots = 0;
  const heroToSpecialPoolId = new Map();
  const slingNodeToPoolId = new WeakMap();

  const resolveSpecialPoolId = heroUnitId => heroToSpecialPoolId.get(heroUnitId) || heroUnitId;

  function countActiveSpecialUnits() {
    const pool = getSpecialUnitPool();
    const poolCount = Number(pool?.getActiveCount?.() || 0);
    let heroCount = 0;
    const units = combatSystem.heroUnits || [];
    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      if (u && !u.evacuated && !u.destroyed && isSpecialUnitSlug(u.slug)) heroCount += 1;
    }
    return Math.max(poolCount, heroCount);
  }

  function checkSpecialUnitCap(addCount = 1) {
    const cap = SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField;
    const active = countActiveSpecialUnits() + pendingSpecialSlots;
    if (active + Math.max(1, addCount) > cap) {
      pushHudToast('特殊战备在场数量已达上限', `ZHONGYA-04 同场最多部署 ${cap} 台（当前 ${active}/${cap}）`, 'var(--ui-state-warn)');
      return { ok: false, blocked: true, reason: 'cap_reached', reasonCode: 'SPECIAL_UNIT_CAP_REACHED', cap, activeCount: active };
    }
    return { ok: true, cap, activeCount: active, remain: cap - active };
  }

  function reserveSpecialSlots(addCount = 1) {
    const req = Math.max(1, Math.floor(Number(addCount) || 1));
    const gate = checkSpecialUnitCap(req);
    if (!gate.ok) return gate;
    pendingSpecialSlots += req;
    let remaining = req;
    return {
      ok: true,
      cap: gate.cap,
      consume(n = 1) {
        const take = Math.min(remaining, Math.max(0, n));
        remaining -= take;
        pendingSpecialSlots = Math.max(0, pendingSpecialSlots - take);
      },
      releaseAll() {
        if (remaining > 0) {
          pendingSpecialSlots = Math.max(0, pendingSpecialSlots - remaining);
          remaining = 0;
        }
      },
    };
  }

  function resolveSpecialRotorTier(requestedTier) {
    const allowed = SPECIAL_AIRLIFT_SLING_PROFILE.allowedRotorTiers;
    if (requestedTier && allowed.includes(requestedTier)) return requestedTier;
    const fallback = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
    return allowed.includes(fallback) ? fallback : 'ch53';
  }

  function suppressGenericHeroVisual(unitRef) {
    if (!unitRef) return;
    unitRef.isSpecialUnit = true;
    unitRef.skipGenericVisual = true;
    if (unitRef.rig?.rigBodyGroup) unitRef.rig.rigBodyGroup.visible = false;
    if (unitRef.node) unitRef.node.visible = false;
  }

  function removeSpecialPoolByHeroId(heroUnitId, explicitPoolId = null) {
    if (!heroUnitId && !explicitPoolId) return false;
    const pool = getSpecialUnitPool();
    const poolId = explicitPoolId || heroToSpecialPoolId.get(heroUnitId);
    if (heroUnitId) heroToSpecialPoolId.delete(heroUnitId);
    if (!pool) return false;
    if (poolId) return Boolean(pool.removeUnit?.(poolId));
    return Boolean(pool.removeUnit?.(heroUnitId));
  }

  function refundDeploySpend(economyRunner, charged, freight = 0) {
    const amt = Number(charged);
    const fr = Number.isFinite(Number(freight)) ? Math.max(0, Number(freight)) : 0;
    if (!economyRunner || !Number.isFinite(amt) || amt <= 0) return;
    if (typeof economyRunner.refundDeployFailure === 'function') {
      economyRunner.refundDeployFailure(amt, fr);
    } else if (economyRunner.state && Number.isFinite(economyRunner.state.balance)) {
      economyRunner.state.balance += amt;
      if (Number.isFinite(economyRunner.state.totalSpent)) {
        economyRunner.state.totalSpent = Math.max(0, economyRunner.state.totalSpent - amt);
      }
      if (fr > 0 && Number.isFinite(economyRunner.state.totalFreightSpent)) {
        economyRunner.state.totalFreightSpent = Math.max(0, economyRunner.state.totalFreightSpent - fr);
      }
      economyRunner._notify?.('deploy_rollback');
    } else {
      economyRunner.refundInFlightCancel?.({ unitCostTotal: amt, freightCost: fr });
    }
  }

  function rollbackDeployUnits(unitIds, { economyRunner = null, chargedAmount = 0, freightAmount = 0, continuedShiftRapid = false } = {}) {
    for (let i = 0; i < unitIds.length; i += 1) {
      const id = unitIds[i];
      if (!id) continue;
      transportAirdrop?.cancelUnitAirdrop?.(id);
      removeSpecialPoolByHeroId(id);
      combatSystem.removeVehicle?.(id);
    }
    refundDeploySpend(economyRunner, chargedAmount, freightAmount);
    if (continuedShiftRapid) rollbackShiftRapidContinuation();
  }

  function ensureSpecialAirdropHooks() {
    if (!transportAirdrop) return;
    const slingVfx = transportAirdrop.rotorSlingVfx;
    if (slingVfx && typeof slingVfx.updateSlingSlot === 'function' && !slingVfx._specialUnitSlingHooked) {
      const prevUpdate = slingVfx.updateSlingSlot.bind(slingVfx);
      slingVfx._specialUnitSlingHooked = true;
      slingVfx.updateSlingSlot = (slotId, patch) => {
        const res = prevUpdate(slotId, patch);
        const pool = getSpecialUnitPool();
        const slot = pool ? slingVfx._slingById?.get?.(slotId) : null;
        if (slot?.payloadNode && !slot.unhooked) {
          const poolId = slingNodeToPoolId.get(slot.payloadNode);
          if (poolId) {
            pool.setSlungPose?.(poolId, {
              x: slot.cargoX, y: slot.cargoY, z: slot.cargoZ,
              yaw: slot.cargoYaw, pitch: slot.cargoPitchRad, roll: slot.cargoRollRad, visible: true,
            });
          }
        }
        return res;
      };
    }
    if (!transportAirdrop._specialUnitReleaseHooked) {
      const prevRelease = transportAirdrop.onPayloadRelease;
      transportAirdrop._specialUnitReleaseHooked = true;
      transportAirdrop.onPayloadRelease = (unitId) => {
        const payload = prevRelease?.(unitId);
        const pool = getSpecialUnitPool();
        if (!payload || !pool || !unitId) return payload;
        const poolId = resolveSpecialPoolId(unitId);
        const poolUnit = pool.getUnit?.(poolId);
        if (!poolUnit) return payload;
        suppressGenericHeroVisual(payload.unit);
        const vis = pool.getVisual?.(poolId);
        if (vis?.rootNode) {
          slingNodeToPoolId.set(vis.rootNode, poolId);
          pool.setSlungPose?.(poolId, {
            x: payload.targetX, y: payload.targetY, z: payload.targetZ, yaw: payload.facingYaw, visible: true,
          });
          return { ...payload, node: vis.rootNode };
        }
        return payload;
      };
    }
    if (!transportAirdrop._specialUnitTouchdownHooked) {
      const prevTouchdown = transportAirdrop.onPayloadTouchdown;
      transportAirdrop._specialUnitTouchdownHooked = true;
      transportAirdrop.onPayloadTouchdown = (unitId, pos, yaw) => {
        const out = prevTouchdown?.(unitId, pos, yaw);
        const pool = getSpecialUnitPool();
        if (pool && unitId) {
          const uRef = combatSystem.heroUnits.find(u => u.id === unitId);
          const poolId = resolveSpecialPoolId(unitId);
          if (pool.getUnit?.(poolId) || (uRef && isSpecialUnitSlug(uRef.slug))) {
            suppressGenericHeroVisual(uRef);
            pool.notifyLanded?.(poolId, {
              x: pos?.x ?? uRef?.node?.position?.x,
              y: pos?.y ?? uRef?.node?.position?.y,
              z: pos?.z ?? uRef?.node?.position?.z,
              yaw: Number.isFinite(yaw) ? yaw : uRef?.node?.rotation?.y,
            });
          }
        }
        return out;
      };
    }
  }

  function registerSpecialPoolUnit(heroUnitId, slug, { x = 0, y = null, z = 0, yaw = 0, slung = false } = {}, heroUnitRef = null) {
    if (!heroUnitId || !isSpecialUnitSlug(slug)) return { ok: true, skipped: true };
    const pool = getSpecialUnitPool();
    if (!pool) return { ok: false, reason: 'special_pool_unavailable' };
    ensureSpecialAirdropHooks();
    const poolUnitId = `${heroUnitId}#sp${++specialPoolSeq}`;
    const spawned = pool.spawnUnit?.({ unitId: poolUnitId, slug, x, y, z, yaw, slung });
    if (!spawned?.ok) {
      return { ok: false, reason: spawned?.reason || 'special_pool_register_failed', cap: spawned?.cap };
    }
    heroToSpecialPoolId.set(heroUnitId, poolUnitId);
    if (heroUnitRef) {
      heroUnitRef.specialPoolId = poolUnitId;
      suppressGenericHeroVisual(heroUnitRef);
    }
    if (!slung) pool.notifyLanded?.(poolUnitId, { x, y, z, yaw });
    return { ok: true, poolUnitId, spawned, readyPromise: spawned?.readyPromise || null };
  }

  function beginShiftRapidContinuation(slug, {
    preserveCount = 1,
    preserveTier = null,
    preserveTempOverride = false,
  } = {}) {
    state.deployPickReturnTable = false;
    state.deployOpen = false;
    if (deployDrawerEl) {
      deployDrawerEl.classList.add('is-collapsed');
      deployDrawerEl.hidden = true;
    }
    rt.v.shiftRapidDropCount = (rt.v.shiftRapidDropCount || 0) + 1;
    if (rt.v.shiftRapidReenterTimer) {
      window.clearTimeout(rt.v.shiftRapidReenterTimer);
      rt.v.shiftRapidReenterTimer = 0;
    }
    enterDeployPickFlow(slug, {
      fromShiftRapid: true,
      preserveCount,
      preserveTier,
      preserveTempOverride,
    });
    return true;
  }

  function rollbackShiftRapidContinuation() {
    rt.v.shiftRapidDropCount = Math.max(0, (rt.v.shiftRapidDropCount || 1) - 1);
    syncDeployPickQtyUi();
  }

  async function deployVehicleFlow(
    slug,
    worldPos = null,
    {
      keepMode = false,
      count = 1,
      preferredTier = null,
      tier = null,
      beaconPreset = null,
      allowMerge = true,
      yaw = null,
      hasCustomYaw = false,
      customYaw = null,
      fromHeavyDeal = false,
      deferGlbMs = 0,
      inboundMode = null,
      keepRailOpen = false,
    } = {},
  ) {
    if (worldPos && rt.v.activePickCargoItems && rt.v.activePickCargoItems.length > 0) {
      const cargoSnapshot = rt.v.activePickCargoItems.map(it => ({ ...it }));
      const cargoTierSnapshot = normalizeDeliveryTier(preferredTier || tier || rt.v.deployCargoPreferredTier || null);
      rt.v.activePickCargoItems = null;
      return deployCargoManifestFlow(cargoSnapshot, worldPos, {
        preferredTier: cargoTierSnapshot,
        beaconPreset,
        yaw,
        hasCustomYaw,
        customYaw,
        fromHeavyDeal,
        deferGlbMs,
      });
    }
    slug = canonicalFixedWingSlug(slug);
    const rearmCd = fixedWingBase.getRearmCooldown(slug, rt.v.globalSimNowSec);
    if (rearmCd) {
      pushHudToast(
        `${rearmCd.shortName || slug} 正在机场整备`,
        `补油补弹冷却中，剩余 ${Math.ceil(rearmCd.remainSec)}s 后可再次部署`,
        'var(--ui-state-warn)',
      );
      if (state.deployOpen) patchDeployCardsQuotaInPlace();
      return { ok: false, rearming: true, remainSec: rearmCd.remainSec };
    }

    const rec = rt.v.deployCatalogCache.find(it => it.slug === slug) || null;
    const isSpecial = isSpecialUnitSlug(slug);
    const arch = isSpecial
      ? { iconKind: 'special_bot', channel: 'ground', role: 'ground', isSpecialUnit: true }
      : (rec
        ? {
            iconKind: rec.iconKind || 'ifv',
            channel: rec.channel || 'ground',
            role: rec.channel === 'heli' ? 'helicopter' : (rec.channel === 'plane' ? 'fixed_wing' : 'ground'),
          }
        : resolveVehicleArchetype({ slug }));
    const effectiveInboundMode = inboundMode || (arch.role === 'ground' ? 'airdrop' : 'edge');
    const resolvedFacingYaw = Number.isFinite(customYaw)
      ? customYaw
      : (hasCustomYaw && Number.isFinite(yaw) ? yaw : null);
    const mapBounds = physicsEngine?.b3Manifest?.bounds || b1Manifest.bounds;

    // 地面空运投送路径：统一执行 5 架次总并发与 5 档分机型门禁、单机多车沿航线一字排布/双钩外挂、快投顺延合单与 2.5s 小地图脉冲圈
    if (arch.role === 'ground' && effectiveInboundMode === 'airdrop') {
      if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) {
        spatialAudio.unlockByGesture?.();
      }
      const explicitTier = normalizeDeliveryTier(preferredTier || tier || null);
      const requestedTier = explicitTier || (worldPos ? normalizeDeliveryTier(rt.v.deployPreferredTier) : null);
      const limits = resolveDeployBatchLimits(slug, requestedTier);
      const airdropIconKind = isSpecial ? 'light' : arch.iconKind;
      const airdropCategory = isSpecial ? 'recon' : limits.deployCategory;
      const specialTier = isSpecial ? resolveSpecialRotorTier(requestedTier) : null;
      const spec = isSpecial
        ? ((limits.spec && SPECIAL_AIRLIFT_SLING_PROFILE.allowedRotorTiers.includes(limits.spec.tier))
          ? limits.spec
          : resolveAirdropPayloadQuota({ slug, iconKind: airdropIconKind, deployCategory: airdropCategory }, specialTier))
        : (limits.spec || resolveAirdropPayloadQuota({ slug, iconKind: airdropIconKind, deployCategory: airdropCategory }, requestedTier));
      const activeTier = isSpecial ? specialTier : spec.tier;
      const isFixedWingDrop = !isSpecial && (spec.deliveryMode || AIRDROP_DELIVERY_MODES.PARACHUTE) === AIRDROP_DELIVERY_MODES.PARACHUTE;
      const actionVerb = resolveDeliveryActionVerb(spec);
      const maxBatchCount = isSpecial ? SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField : (limits.maxCount || 1);
      const reqCount = Math.max(1, Math.min(maxBatchCount, Math.floor(Number(count) || 1)));
      const specialReservation = isSpecial ? reserveSpecialSlots(reqCount) : null;
      if (specialReservation && !specialReservation.ok) return specialReservation;

      try {
      // 1) 多车成组投送（reqCount > 1）：含双机协同重吊多组（如 4×V-22 吊 2×M1A2 原子占 4/8 槽）与单机多车批投
      if (reqCount > 1) {
        const isTandemMulti = Number(spec?.aircraftPerVehicle) >= 2;
        const neededSlots = isTandemMulti ? reqCount * 2 : reqCount;
        const isRotorTier = activeTier === 'ch47' || activeTier === 'ch53' || activeTier === 'v22';
        if (isRotorTier) {
          const rGate = evaluateRotorAirspaceGate(transportAirdrop._activeFlights || [], neededSlots, activeTier);
          if (!rGate.allowed) {
            transportAirdrop.recordBusyRejection?.();
            pushHudToast(rGate.reason || '旋翼空域不足', '运输机卸货离场后会释放名额', 'var(--ui-state-warn)');
            return { ok: false, blocked: true, reason: rGate.reason, reasonCode: 'ROTOR_AIRSPACE_FULL' };
          }
        } else {
          const batchGate = transportAirdrop.canAcceptAirdrop({
            slug,
            iconKind: airdropIconKind,
            deployCategory: airdropCategory,
            preferredTier: activeTier,
            count: reqCount,
            allowMerge: false,
          });
          if (!batchGate.ok) {
            transportAirdrop.recordBusyRejection?.();
            pushHudToast(
              batchGate.reason || '空运走廊繁忙',
              '运输机完成投送并离场后会释放名额',
              'var(--ui-state-warn)',
            );
            return { ok: false, blocked: true, reason: batchGate.reason, reasonCode: batchGate.reasonCode };
          }
        }

        const hasExplicit = Boolean(worldPos && Number.isFinite(worldPos.x) && Number.isFinite(worldPos.z));
        const primaryUnit = combatSystem.heroUnits.find(u => u.id === combatSystem.selectedUnitId) || combatSystem.heroUnits[0];
        const baseX = hasExplicit ? worldPos.x : (Number.isFinite(state.center?.x) ? state.center.x : (primaryUnit?.node?.position?.x ?? -20));
        const baseZ = hasExplicit ? worldPos.z : (Number.isFinite(state.center?.z) ? state.center.z : (primaryUnit?.node?.position?.z ?? 85));

        const corridorInbound = computeNearestEdgeInbound(baseX, baseZ, mapBounds, {
          kind: isFixedWingDrop ? 'airdrop' : (spec.aircraftClass === 'tiltrotor' ? 'fixed_wing' : 'helicopter'),
          customYaw: resolvedFacingYaw,
          cruiseSpeedMps: spec.cruiseSpeedMps,
          dropSpeedMps: spec.dropSpeedMps,
          decelDistM: spec.decelDistM,
          leadDistM: spec.leadDistM,
          dropAltM: spec.dropAltM,
          drogueSec: AIRDROP_DROGUE_SEC,
          descentSpeedMps: spec.descentSpeedMps || AIRDROP_DESCENT_SPEED_MPS,
          fireAltM: spec.fireAltM,
        });
        const offsets = computeCorridorDropOffsets(reqCount, spec.spacingM);
        const plannedPts = [];
        const minBatchSep = Math.min(14, Math.max(10, spec.spacingM * 0.65));
        for (let i = 0; i < offsets.length; i += 1) {
          const off = offsets[i];
          const candX = baseX + corridorInbound.dirX * off;
          const candZ = baseZ + corridorInbound.dirZ * off;
          const safe = combatSystem.resolveSafeDeployPoint('ground', candX, candZ, {
            isExplicitPoint: hasExplicit,
            excludePoints: plannedPts,
            minBatchSep,
          });
          if (safe?.ok) {
            plannedPts.push({ x: safe.x, z: safe.z });
          }
        }
        if (!plannedPts.length) {
          pushHudToast('载具部署未执行', '空投走廊及周边均存在障碍或超出边界', 'var(--ui-state-danger)');
          return { ok: false, reason: '空投走廊及周边均存在障碍或超出边界' };
        }

        const quotaCheck = combatSystem.getDeployQuotaSummary();
        const catCheck = quotaCheck?.categories?.[limits.deployCategory];
        if (quotaCheck?.isTotalFull || (quotaCheck && (quotaCheck.total + plannedPts.length) > quotaCheck.maxTotal) || (catCheck && (catCheck.count + plannedPts.length) > catCheck.max)) {
          pushHudToast('在场编制或兵种名额不足', `${catCheck?.label || ''} 剩余名额不足 ${plannedPts.length} 辆`, 'var(--ui-state-warn)');
          return { ok: false, reason: '当前编制配额不足' };
        }

        const unitDeployCost = resolveUnitDeployCost(rec || { slug, iconKind: arch.iconKind });
        const batchEconomy = shouldEnforceEconomy() ? combatSystem?.getEconomyRunner?.() : null;
        let batchCharged = 0;
        let batchFreight = 0;
        if (batchEconomy) {
          const batchSpend = batchEconomy.trySpendForDeployment({
            items: plannedPts.map(() => ({ slug, iconKind: arch.iconKind, deployCategory: limits.deployCategory, cost: unitDeployCost })),
            tier: activeTier,
            deliveryMode: spec.deliveryMode,
          });
          if (!batchSpend.ok) {
            pulseTopbarEconomyShortage();
            pushHudToast('增援点数不足', batchSpend.reason || '无法支付多车空投总价', 'var(--ui-state-danger)');
            return { ok: false, blocked: true, reasonCode: batchSpend.reasonCode, reason: batchSpend.reason };
          }
          batchCharged = Number(batchSpend.charged) || 0;
          batchFreight = Number(batchSpend.freightCost) || 0;
        }

        const keepCount = reqCount;
        const keepTier = activeTier;
        const keepTempOverride = Boolean(rt.v.deployPickTempOverride);
        const continuedShiftRapid = Boolean(worldPos && rt.v.shiftKeyHeld)
          && beginShiftRapidContinuation(slug, {
            preserveCount: keepCount,
            preserveTier: keepTier,
            preserveTempOverride: keepTempOverride,
          });

        const spawnedResults = [];
        const batchItems = [];
        for (let i = 0; i < plannedPts.length; i += 1) {
          const pt = plannedPts[i];
          const r = await combatSystem.deployVehicle(slug, pt, {
            autoSelect: i === 0,
            loadRealGlb: isSpecial ? false : !fastColdStartOnly,
            deferRealGlbMs: deferGlbMs + i * 85,
            centerHint: state.center,
            inboundMode: 'airdrop',
            facingYaw: resolvedFacingYaw ?? corridorInbound.entryYaw,
            inboundInfo: corridorInbound,
            skipSafeSpotSearch: true,
          });
          if (!r?.ok) {
            if (spawnedResults.length === 0) {
              rollbackDeployUnits([], { economyRunner: batchEconomy, chargedAmount: batchCharged, continuedShiftRapid });
              pushHudToast('载具部署未执行', r?.reason || '当前编制已满', 'var(--ui-state-danger)');
              if (state.deployOpen) patchDeployCardsQuotaInPlace();
              else syncDeployQuotaBadge();
              return r;
            }
            break;
          }
          const uRefBatch = combatSystem.heroUnits.find(u => u.id === r.unitId);
          if (uRefBatch) uRefBatch.deployCost = unitDeployCost;
          const batchTargetPos = {
            x: r.inbound?.targetX ?? pt.x,
            y: r.inbound?.targetY ?? (support.heightAt(pt.x, pt.z) || 0),
            z: r.inbound?.targetZ ?? pt.z,
          };
          const batchYaw = r.inbound?.facingYaw ?? resolvedFacingYaw ?? corridorInbound.entryYaw;
          if (isSpecial) {
            const reg = registerSpecialPoolUnit(r.unitId, r.slug || slug, { ...batchTargetPos, yaw: batchYaw, slung: true }, uRefBatch);
            const ready = reg.ok && reg.readyPromise ? await reg.readyPromise : { ok: reg.ok, reason: reg.reason };
            if (!reg.ok || !ready?.ok) {
              rollbackDeployUnits([...spawnedResults.map(s => s.unitId), r.unitId], {
                economyRunner: batchEconomy, chargedAmount: batchCharged, freightAmount: batchFreight, continuedShiftRapid,
              });
              const reason = !reg.ok ? reg.reason : (ready?.reason || 'visual_create_failed');
              pushHudToast('特殊战备注册失败', reason === 'cap_reached' ? '在场特殊战备已达 6 台上限' : (reason || '实例池注册失败'), 'var(--ui-state-warn)');
              return { ok: false, blocked: true, reason, cap: reg.cap };
            }
            specialReservation?.consume(1);
          }
          spawnedResults.push(r);
          batchItems.push({
            unitId: r.unitId,
            slug: r.slug,
            iconKind: isSpecial ? airdropIconKind : r.iconKind,
            deployCategory: isSpecial ? airdropCategory : r.deployCategory,
            targetPos: batchTargetPos,
            facingYaw: batchYaw,
          });
        }

        let batchJob = null;
        const failedScheduleIds = [];
        const maxPerSortie = Math.max(1, Number(spec?.maxPerFlight) || 1);
        if (isTandemMulti) {
          const tandemJobs = [];
          for (let i = 0; i < batchItems.length; i += 1) {
            const bi = batchItems[i];
            const tj = transportAirdrop.scheduleAirdrop({
              unitId: bi.unitId,
              slug: bi.slug,
              iconKind: bi.iconKind,
              deployCategory: bi.deployCategory,
              preferredTier: activeTier,
              beaconPreset,
              targetPos: bi.targetPos,
              facingYaw: bi.facingYaw,
              customYaw: resolvedFacingYaw,
              allowMerge: false,
              nowSec: rt.v.globalSimNowSec,
            });
            if (tj?.ok) {
              tandemJobs.push(tj);
              const uRef = combatSystem.heroUnits.find(u => u.id === bi.unitId);
              if (uRef?.deployInbound) {
                uRef.deployInbound.aircraftLabel = tj.aircraftLabel || `${spec.label}×2`;
                if (Number.isFinite(tj.etaSec)) {
                  uRef.deployInbound.etaSec = tj.etaSec;
                  uRef.deployInbound.remainSec = tj.etaSec;
                }
                uRef.deployInbound.orderCost = {
                  unitCostTotal: unitDeployCost,
                  freightCost: computeRotorPercentageFreight(unitDeployCost, activeTier),
                  tier: activeTier,
                  usedTicket: false,
                };
              }
            } else {
              failedScheduleIds.push(bi.unitId);
            }
          }
          batchJob = {
            ok: tandemJobs.length > 0,
            aircraftLabel: `${spec.label} ×${tandemJobs.length * 2}（${tandemJobs.length}组双机）`,
            etaSec: tandemJobs[0]?.etaSec ?? corridorInbound.etaSec,
            edgeLabel: tandemJobs[0]?.edgeLabel ?? corridorInbound.edgeLabel,
            tandemJobs,
          };
        } else if (batchItems.length > maxPerSortie) {
          const multiJobs = [];
          for (let i = 0; i < batchItems.length; i += maxPerSortie) {
            const chunk = batchItems.slice(i, i + maxPerSortie);
            const subJob = chunk.length === 1
              ? transportAirdrop.scheduleAirdrop({
                  unitId: chunk[0].unitId,
                  slug: chunk[0].slug,
                  iconKind: chunk[0].iconKind,
                  deployCategory: chunk[0].deployCategory,
                  preferredTier: activeTier,
                  beaconPreset,
                  targetPos: chunk[0].targetPos,
                  facingYaw: chunk[0].facingYaw,
                  customYaw: resolvedFacingYaw,
                  allowMerge: false,
                  nowSec: rt.v.globalSimNowSec,
                })
              : transportAirdrop.scheduleAirdropBatch({
                  items: chunk,
                  preferredTier: activeTier,
                  beaconPreset,
                  customYaw: resolvedFacingYaw,
                  nowSec: rt.v.globalSimNowSec,
                });
            if (subJob?.ok) {
              multiJobs.push(subJob);
              for (const bi of chunk) {
                const uRef = combatSystem.heroUnits.find(u => u.id === bi.unitId);
                if (uRef?.deployInbound) {
                  if (subJob.flightId) {
                    uRef.deployInbound.flightId = subJob.flightId;
                    uRef.lastAirdropFlightId = subJob.flightId;
                  }
                  uRef.deployInbound.aircraftLabel = subJob.aircraftLabel || spec.label;
                  if (Number.isFinite(subJob.etaSec)) {
                    uRef.deployInbound.etaSec = subJob.etaSec;
                    uRef.deployInbound.remainSec = subJob.etaSec;
                  }
                  uRef.deployInbound.orderCost = {
                    unitCostTotal: unitDeployCost,
                    freightCost: computeRotorPercentageFreight(unitDeployCost, activeTier),
                    tier: activeTier,
                    usedTicket: false,
                  };
                }
              }
            } else {
              for (const bi of chunk) failedScheduleIds.push(bi.unitId);
            }
          }
          batchJob = {
            ok: multiJobs.length > 0,
            aircraftLabel: `${spec.label} ×${multiJobs.length}`,
            etaSec: multiJobs[0]?.etaSec ?? corridorInbound.etaSec,
            edgeLabel: multiJobs[0]?.edgeLabel ?? corridorInbound.edgeLabel,
            multiJobs,
          };
        } else {
          try {
            batchJob = transportAirdrop.scheduleAirdropBatch({
              items: batchItems,
              preferredTier: activeTier,
              beaconPreset,
              customYaw: resolvedFacingYaw,
              inboundInfo: corridorInbound,
              nowSec: rt.v.globalSimNowSec,
            });
          } catch (err) {
            batchJob = { ok: false, reason: err?.message || '空运调度异常', reasonCode: 'dispatch_error' };
          }
          if (batchJob?.ok) {
            const dropRemainByUnit = new Map((batchJob.drops || []).map(d => [d.unitId, d.remainSec]));
            for (const r of spawnedResults) {
              const uRef = combatSystem.heroUnits.find(u => u.id === r.unitId);
              if (uRef?.deployInbound) {
                if (batchJob.flightId) {
                  uRef.deployInbound.flightId = batchJob.flightId;
                  uRef.lastAirdropFlightId = batchJob.flightId;
                }
                uRef.deployInbound.aircraftLabel = batchJob.aircraftLabel;
                const rem = dropRemainByUnit.get(r.unitId);
                if (Number.isFinite(rem)) {
                  uRef.deployInbound.etaSec = rem;
                  uRef.deployInbound.remainSec = rem;
                }
                uRef.deployInbound.orderCost = {
                  unitCostTotal: unitDeployCost,
                  freightCost: computeRotorPercentageFreight(unitDeployCost, activeTier),
                  tier: activeTier,
                  usedTicket: false,
                };
              }
            }
          } else {
            for (const bi of batchItems) failedScheduleIds.push(bi.unitId);
          }
        }
        if (!batchJob?.ok) {
          rollbackDeployUnits(spawnedResults.map(r => r.unitId), {
            economyRunner: batchEconomy, chargedAmount: batchCharged, freightAmount: batchFreight, continuedShiftRapid,
          });
          pushHudToast('空运调度未执行', batchJob?.reason || '运输机空域门禁拒绝，已回滚编队与费用', 'var(--ui-state-warn)');
          if (state.deployOpen) patchDeployCardsQuotaInPlace();
          else syncDeployQuotaBadge();
          return { ok: false, blocked: true, reason: batchJob?.reason || '空运调度失败', reasonCode: batchJob?.reasonCode };
        }
        if (failedScheduleIds.length > 0) {
          const ratio = failedScheduleIds.length / Math.max(1, plannedPts.length);
          rollbackDeployUnits(failedScheduleIds, {
            economyRunner: batchEconomy,
            chargedAmount: Math.round(batchCharged * ratio),
            freightAmount: Math.round(batchFreight * ratio),
          });
          const failedSet = new Set(failedScheduleIds);
          for (let i = spawnedResults.length - 1; i >= 0; i -= 1) {
            if (failedSet.has(spawnedResults[i].unitId)) spawnedResults.splice(i, 1);
          }
        }
        minimapEngine.triggerDropZonePing(plannedPts, isFixedWingDrop ? '#38e5c0' : '#68c8ff', 2500);
        const firstRes = spawnedResults[0];
        const posTxt = `(${Math.round(baseX)}, ${Math.round(baseZ)})`;
        pushHudToast(
          `已呼叫 ${batchJob?.aircraftLabel || spec.label} ${actionVerb} · ${firstRes.shortName || firstRes.name} ×${spawnedResults.length}`,
          `${batchJob?.edgeLabel || corridorInbound.edgeLabel}航线 · 约 ${Math.max(1, Math.round(batchJob?.etaSec ?? corridorInbound.etaSec ?? 20))} 秒送达 ${posTxt}`,
          'var(--ui-ch-ground)',
        );

        if (worldPos) {
          state.deployPickReturnTable = false;
          if (continuedShiftRapid) {
            syncDeployQuotaBadge();
            syncDeployPickQtyUi();
          } else {
            rt.v.shiftRapidDropCount = 0;
            rt.v.deployBatchCount = 1;
            rt.v.deployPickTempOverride = false;
            rt.v.deployPreferredTier = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
            if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;
            if (state.deployOpen) {
              if (keepRailOpen) {
                patchDeployCardsQuotaInPlace();
                rt.fn.refreshAirliftFlyoutIfOpen?.();
              } else {
                syncDeployQuotaBadge();
                setDeployDrawerOpen(false);
              }
            } else {
              syncDeployQuotaBadge();
              syncDeployLayoutMode();
            }
          }
        } else {
          rt.v.deployBatchCount = 1;
          rt.v.deployPickTempOverride = false;
          rt.v.deployPreferredTier = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
          if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;
          if (state.deployOpen) patchDeployCardsQuotaInPlace();
          else syncDeployQuotaBadge();
        }
        if (worldPos && !fromHeavyDeal) {
          const prof = resolveCardWeightProfile(rec || { channel: 'ground', iconKind: firstRes.iconKind });
          heavyCardAnim.playCardSfx('slam', prof);
          heavyCardAnim.triggerDockRecoil(prof);
        }
        const dispatchedFlightIds = Array.isArray(batchJob?.multiJobs)
          ? batchJob.multiJobs.map(j => j?.flightId).filter(Boolean)
          : (batchJob?.flightId ? [batchJob.flightId] : []);
        if (dispatchedFlightIds.length > 0) {
          rt.fn.onAirdropDispatched?.({
            flightIds: dispatchedFlightIds,
            unitIds: spawnedResults.map(r => r.unitId),
          });
        }
        return {
          ...firstRes,
          ok: true,
          count: spawnedResults.length,
          unitIds: spawnedResults.map(r => r.unitId),
          airdropJob: batchJob,
          batchResults: spawnedResults,
        };
      }

      // 2) 单辆地面空运投送（地图点选 ×1 或发牌桌快投：检查同机沿航线顺延合单与 5/5 + 分机型并发拦截）
      const isQuickDrop = !worldPos || !Number.isFinite(worldPos.x) || !Number.isFinite(worldPos.z);
      const anchorHint = isQuickDrop
        ? {
            x: Number.isFinite(state.center?.x) ? state.center.x : -20,
            z: Number.isFinite(state.center?.z) ? state.center.z : 85,
          }
        : worldPos;
      const singleGate = transportAirdrop.canAcceptAirdrop({
        slug,
        iconKind: airdropIconKind,
        deployCategory: airdropCategory,
        preferredTier: activeTier,
        targetPos: anchorHint,
        count: 1,
        allowMerge: Boolean(allowMerge && isFixedWingDrop),
      });
      if (!singleGate.ok) {
        transportAirdrop.recordBusyRejection?.();
        pushHudToast(
          singleGate.reason || `空运走廊繁忙（${MAX_CONCURRENT_AIRDROP_FLIGHTS}/${MAX_CONCURRENT_AIRDROP_FLIGHTS} 架投送中）`,
          '运输机完成投送并离场后会释放名额',
          'var(--ui-state-warn)',
        );
        return { ok: false, blocked: true, reason: singleGate.reason, reasonCode: singleGate.reasonCode };
      }

      let targetSpotPos = worldPos;
      let skipSpotSearch = false;
      let singleFacingYaw = resolvedFacingYaw;
      if (isQuickDrop) {
        const existingFlightDrops = singleGate.canMerge && singleGate.hostFlight
          ? singleGate.hostFlight.drops.map(d => ({ x: d.targetPos.x, z: d.targetPos.z }))
          : [];
        const desiredX = singleGate.canMerge && singleGate.lastDropPos
          ? singleGate.lastDropPos.x + singleGate.dirX * spec.spacingM
          : anchorHint.x;
        const desiredZ = singleGate.canMerge && singleGate.lastDropPos
          ? singleGate.lastDropPos.z + singleGate.dirZ * spec.spacingM
          : anchorHint.z;
        const safeQuick = combatSystem.resolveSafeDeployPoint('ground', desiredX, desiredZ, {
          isExplicitPoint: false,
          excludePoints: existingFlightDrops,
          minBatchSep: Math.min(14, Math.max(10, spec.spacingM * 0.65)),
        });
        targetSpotPos = { x: safeQuick.x, z: safeQuick.z };
        skipSpotSearch = true;
        if (singleGate.canMerge && Number.isFinite(singleGate.yaw)) {
          singleFacingYaw = singleGate.yaw;
        }
      }

      const singleQuota = combatSystem.getDeployQuotaSummary();
      const singleCatQuota = singleQuota?.categories?.[limits.deployCategory];
      if (singleQuota?.isTotalFull || singleCatQuota?.isFull) {
        pushHudToast('在场编制或兵种名额已满', `${singleCatQuota?.label || '该兵种'}已达上限`, 'var(--ui-state-warn)');
        return { ok: false, reason: '当前编制配额已满' };
      }

      const singleUnitCost = resolveUnitDeployCost(rec || { slug, iconKind: arch.iconKind });
      const singleEconomy = shouldEnforceEconomy() ? combatSystem?.getEconomyRunner?.() : null;
      let singleCharged = 0;
      let singleFreight = 0;
      if (singleEconomy) {
        const singleSpend = singleEconomy.trySpendForDeployment({
          vehicle: rec || { slug, iconKind: arch.iconKind, cost: singleUnitCost },
          tier: activeTier,
          deliveryMode: spec.deliveryMode,
          dispatchGroups: 1,
        });
        if (!singleSpend.ok) {
          pulseTopbarEconomyShortage();
          pushHudToast('增援点数不足', singleSpend.reason || '无法支付当前单车与运费', 'var(--ui-state-danger)');
          return { ok: false, blocked: true, reasonCode: singleSpend.reasonCode, reason: singleSpend.reason };
        }
        singleCharged = Number(singleSpend.charged) || 0;
        singleFreight = Number(singleSpend.freightCost) || 0;
      }

      const keepTierSingle = activeTier;
      const keepTempOverrideSingle = Boolean(rt.v.deployPickTempOverride);
      const continuedShiftRapidSingle = Boolean(worldPos && rt.v.shiftKeyHeld)
        && beginShiftRapidContinuation(slug, {
          preserveCount: 1,
          preserveTier: keepTierSingle,
          preserveTempOverride: keepTempOverrideSingle,
        });

      const res = await combatSystem.deployVehicle(slug, targetSpotPos, {
        autoSelect: true,
        loadRealGlb: isSpecial ? false : !fastColdStartOnly,
        deferRealGlbMs: deferGlbMs,
        centerHint: state.center,
        inboundMode: 'airdrop',
        facingYaw: singleFacingYaw,
        skipSafeSpotSearch: skipSpotSearch,
      });
      if (!res?.ok) {
        rollbackDeployUnits([], { economyRunner: singleEconomy, chargedAmount: singleCharged, freightAmount: singleFreight, continuedShiftRapid: continuedShiftRapidSingle });
        pushHudToast('载具部署未执行', res?.reason || '目标位置不可用', 'var(--ui-state-danger)');
        if (state.deployOpen) patchDeployCardsQuotaInPlace();
        else syncDeployQuotaBadge();
        return res;
      }

      const unitRef = combatSystem.heroUnits.find(u => u.id === res.unitId) || res.unit || null;
      if (unitRef) unitRef.deployCost = singleUnitCost;
      const dropX = res.inbound?.targetX ?? res.position?.[0] ?? 0;
      const dropY = res.inbound?.targetY ?? (support.heightAt(dropX, res.inbound?.targetZ ?? res.position?.[2] ?? 0) || 0);
      const dropZ = res.inbound?.targetZ ?? res.position?.[2] ?? 0;
      const dropYaw = res.inbound?.facingYaw ?? singleFacingYaw ?? 0;
      if (isSpecial) {
        const reg = registerSpecialPoolUnit(res.unitId, res.slug || slug, { x: dropX, y: dropY, z: dropZ, yaw: dropYaw, slung: true }, unitRef);
        const ready = reg.ok && reg.readyPromise ? await reg.readyPromise : { ok: reg.ok, reason: reg.reason };
        if (!reg.ok || !ready?.ok) {
          rollbackDeployUnits([res.unitId], { economyRunner: singleEconomy, chargedAmount: singleCharged, freightAmount: singleFreight, continuedShiftRapid: continuedShiftRapidSingle });
          const reason = !reg.ok ? reg.reason : (ready?.reason || 'visual_create_failed');
          pushHudToast('特殊战备注册失败', reason === 'cap_reached' ? '在场特殊战备已达 6 台上限' : (reason || '实例池注册失败'), 'var(--ui-state-warn)');
          return { ok: false, blocked: true, reason, cap: reg.cap };
        }
        specialReservation?.consume(1);
      }
      let job = null;
      try {
        job = transportAirdrop.scheduleAirdrop({
          unitId: res.unitId,
          slug: res.slug,
          iconKind: isSpecial ? airdropIconKind : res.iconKind,
          deployCategory: isSpecial ? airdropCategory : res.deployCategory,
          preferredTier: activeTier,
          beaconPreset,
          targetPos: { x: dropX, y: res.inbound?.targetY ?? 0, z: dropZ },
          facingYaw: dropYaw,
          customYaw: resolvedFacingYaw,
          inboundInfo: null,
          batchFlightId: singleGate.canMerge ? singleGate.flightId : null,
          allowMerge: Boolean(allowMerge && isFixedWingDrop),
          nowSec: rt.v.globalSimNowSec,
        });
      } catch (err) {
        job = { ok: false, reason: err?.message || '空运调度异常', reasonCode: 'dispatch_error' };
      }
      if (!job?.ok) {
        rollbackDeployUnits([res.unitId], { economyRunner: singleEconomy, chargedAmount: singleCharged, freightAmount: singleFreight, continuedShiftRapid: continuedShiftRapidSingle });
        pushHudToast('空运调度未执行', job?.reason || '空运走廊拒绝派机，已回滚编队与费用', 'var(--ui-state-warn)');
        if (state.deployOpen) patchDeployCardsQuotaInPlace();
        else syncDeployQuotaBadge();
        return { ok: false, blocked: true, reason: job?.reason || '空运调度失败', reasonCode: job?.reasonCode };
      }
      res.airdropJob = job;
      if (unitRef?.deployInbound) {
        if (job.flightId) {
          unitRef.deployInbound.flightId = job.flightId;
          unitRef.lastAirdropFlightId = job.flightId;
        }
        unitRef.deployInbound.aircraftLabel = job.aircraftLabel;
        if (Number.isFinite(job.etaSec)) {
          unitRef.deployInbound.etaSec = job.etaSec;
          unitRef.deployInbound.remainSec = job.etaSec;
        }
        unitRef.deployInbound.orderCost = {
          unitCostTotal: singleUnitCost,
          freightCost: computeRotorPercentageFreight(singleUnitCost, activeTier),
          tier: activeTier,
          usedTicket: false,
        };
      }
      minimapEngine.triggerDropZonePing([{ x: dropX, z: dropZ }], isFixedWingDrop ? '#38e5c0' : '#68c8ff', 2500);
      const posTxt = `(${Math.round(dropX)}, ${Math.round(dropZ)})`;
      const slideNote = res.slid && worldPos ? ' · 自动避障滑移至安全点' : '';
      const mergeNote = job?.merged ? ' · 已并入同机一字连投' : '';
      pushHudToast(
        `已呼叫 ${job?.aircraftLabel || spec.label} ${actionVerb}：${res.shortName || res.name}`,
        `${job?.edgeLabel || res.inbound?.edgeLabel || ''}航线 · 约 ${Math.max(1, Math.round(job?.etaSec ?? res.inbound?.etaSec ?? 20))} 秒送达 ${posTxt}${mergeNote}${slideNote}`,
        `var(--ui-ch-${res.channel || 'ground'})`,
      );

      if (worldPos) {
        state.deployPickReturnTable = false;
        if (continuedShiftRapidSingle) {
          syncDeployQuotaBadge();
          syncDeployPickQtyUi();
        } else {
          rt.v.shiftRapidDropCount = 0;
          rt.v.deployBatchCount = 1;
          rt.v.deployPickTempOverride = false;
          rt.v.deployPreferredTier = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
          if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;
          if (state.deployOpen) {
            if (keepRailOpen) {
              patchDeployCardsQuotaInPlace();
              rt.fn.refreshAirliftFlyoutIfOpen?.();
            } else {
              syncDeployQuotaBadge();
              setDeployDrawerOpen(false);
            }
          } else {
            syncDeployQuotaBadge();
            syncDeployLayoutMode();
          }
        }
      } else {
        rt.v.deployBatchCount = 1;
        rt.v.deployPickTempOverride = false;
        rt.v.deployPreferredTier = normalizeRotorTier(rt.v.deployDefaultRotorTier || 'ch53');
        if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;
        if (state.deployOpen) patchDeployCardsQuotaInPlace();
        else syncDeployQuotaBadge();
      }
      if (worldPos && !fromHeavyDeal) {
        const prof = resolveCardWeightProfile(rec || { channel: res.channel, iconKind: res.iconKind });
        heavyCardAnim.playCardSfx('slam', prof);
        heavyCardAnim.triggerDockRecoil(prof);
      }
      if (job?.ok && job.flightId) {
        rt.fn.onAirdropDispatched?.({
          flightIds: [job.flightId],
          unitIds: res.unitId ? [res.unitId] : [],
        });
      }
      return res;
      } finally {
        specialReservation?.releaseAll();
      }
    }

    // 旋翼 / 固定翼 / 特殊战备实验室直接落地 / 即时回退部署路径
    const directReservation = isSpecial ? reserveSpecialSlots(1) : null;
    if (directReservation && !directReservation.ok) return directReservation;
    try {
    const airDeployCat = rec?.deployCategory || resolveDeployCategory({ slug, ...arch });
    const airQuota = combatSystem.getDeployQuotaSummary();
    const airCatQuota = airQuota?.categories?.[airDeployCat];
    if (airQuota?.isTotalFull || airCatQuota?.isFull) {
      pushHudToast('在场编制或兵种名额已满', `${airCatQuota?.label || '该兵种'}已达上限`, 'var(--ui-state-warn)');
      return { ok: false, reason: '当前编制配额已满' };
    }

    const airUnitCost = resolveUnitDeployCost(rec || { slug, channel: arch.channel, iconKind: arch.iconKind });
    const airEconomy = shouldEnforceEconomy() ? combatSystem?.getEconomyRunner?.() : null;
    let airSpend = null;
    if (airEconomy) {
      airSpend = airEconomy.trySpendForDeployment({
        vehicle: rec || { slug, channel: arch.channel, iconKind: arch.iconKind, cost: airUnitCost },
        slug,
        isFixedWing: arch.role === 'fixed_wing',
        isCombatRotor: arch.role === 'helicopter',
      });
      if (!airSpend.ok) {
        pulseTopbarEconomyShortage();
        pushHudToast('增援点数不足', airSpend.reason || '余额不足，无法部署空中编队', 'var(--ui-state-danger)');
        return { ok: false, blocked: true, reasonCode: airSpend.reasonCode, reason: airSpend.reason };
      }
    }

    const continuedShiftRapidAir = Boolean(worldPos && rt.v.shiftKeyHeld)
      && beginShiftRapidContinuation(slug, { preserveCount: 1 });

    const res = await combatSystem.deployVehicle(slug, worldPos, {
      autoSelect: true,
      loadRealGlb: isSpecial ? false : !fastColdStartOnly,
      deferRealGlbMs: deferGlbMs,
      centerHint: state.center,
      inboundMode: effectiveInboundMode,
      facingYaw: resolvedFacingYaw,
    });
    if (!res?.ok) {
      rollbackDeployUnits([], { economyRunner: airEconomy, chargedAmount: Number(airSpend?.charged) || 0, continuedShiftRapid: continuedShiftRapidAir });
      pushHudToast('载具部署未执行', res?.reason || '目标位置不可用', 'var(--ui-state-danger)');
      if (state.deployOpen) patchDeployCardsQuotaInPlace();
      else syncDeployQuotaBadge();
      return res;
    }
    const airUnitRef = combatSystem.heroUnits.find(u => u.id === res.unitId);
    if (airUnitRef) airUnitRef.deployCost = airUnitCost;
    if (isSpecial) {
      const lx = res.position?.[0] ?? worldPos?.x ?? 0;
      const lz = res.position?.[2] ?? worldPos?.z ?? 0;
      const ly = res.position?.[1] ?? (support.heightAt(lx, lz) || 0);
      const reg = registerSpecialPoolUnit(res.unitId, res.slug || slug, {
        x: lx, y: ly, z: lz, yaw: resolvedFacingYaw ?? airUnitRef?.node?.rotation?.y ?? 0, slung: false,
      }, airUnitRef);
      const ready = reg.ok && reg.readyPromise ? await reg.readyPromise : { ok: reg.ok, reason: reg.reason };
      if (!reg.ok || !ready?.ok) {
        rollbackDeployUnits([res.unitId], { economyRunner: airEconomy, chargedAmount: Number(airSpend?.charged) || 0, freightAmount: Number(airSpend?.freightCost) || 0, continuedShiftRapid: continuedShiftRapidAir });
        const reason = !reg.ok ? reg.reason : (ready?.reason || 'visual_create_failed');
        pushHudToast('特殊战备注册失败', reason === 'cap_reached' ? '在场特殊战备已达 6 台上限' : (reason || '实例池注册失败'), 'var(--ui-state-warn)');
        return { ok: false, blocked: true, reason, cap: reg.cap };
      }
      directReservation?.consume(1);
    }

    if (res.inbound?.kind === 'heli_edge' || res.inbound?.kind === 'fixed_wing_edge') {
      const pingX = res.inbound.targetX ?? res.position?.[0] ?? 0;
      const pingZ = res.inbound.targetZ ?? res.position?.[2] ?? 0;
      minimapEngine.triggerDropZonePing([{ x: pingX, z: pingZ }], res.channel === 'plane' ? '#b197fc' : '#68c8ff', 2500);
      pushHudToast(
        `已呼叫 ${res.shortName || res.name} 进场`,
        `${res.inbound.edgeLabel || ''}航线 · 约 ${Math.max(1, Math.round(res.inbound.etaSec || 25))} 秒抵达战区 · 在场编制 ${res.heroCount}/${MAX_HERO_UNITS}`,
        `var(--ui-ch-${res.channel || 'heli'})`,
      );
    } else {
      const posTxt = `(${res.position[0].toFixed(0)}, ${res.position[2].toFixed(0)})`;
      const slideNote = res.slid && worldPos ? ' · 自动避障滑移至安全点' : '';
      const qCat = res.quota?.categories?.[res.deployCategory];
      const quotaNote = qCat
        ? `${qCat.label} ${qCat.count}/${qCat.quota} · 总 ${res.heroCount}/${MAX_HERO_UNITS}`
        : `编制 ${res.heroCount} / ${MAX_HERO_UNITS}`;
      pushHudToast(
        `已部署：${res.shortName || res.name}`,
        `位置 ${posTxt}${slideNote} · ${quotaNote}`,
        `var(--ui-ch-${res.channel || 'ground'})`,
      );
    }

    rt.v.deployBatchCount = 1;
    if (worldPos) {
      state.deployPickReturnTable = false;
      if (continuedShiftRapidAir) {
        syncDeployQuotaBadge();
        syncDeployPickQtyUi();
      } else {
        rt.v.shiftRapidDropCount = 0;
        if (state.deployOpen) {
          if (keepRailOpen) {
            patchDeployCardsQuotaInPlace();
            rt.fn.refreshAirliftFlyoutIfOpen?.();
          } else {
            syncDeployQuotaBadge();
            setDeployDrawerOpen(false);
          }
        } else {
          syncDeployQuotaBadge();
          syncDeployLayoutMode();
        }
      }
    } else if (state.deployOpen) {
      patchDeployCardsQuotaInPlace();
    } else {
      syncDeployQuotaBadge();
    }
    if (worldPos && !fromHeavyDeal) {
      const matched = rt.v.deployCatalogCache.find(it => it.slug === slug);
      const prof = resolveCardWeightProfile(matched || { channel: res.channel, iconKind: res.iconKind });
      heavyCardAnim.playCardSfx('slam', prof);
      heavyCardAnim.triggerDockRecoil(prof);
    }
    return res;
    } finally {
      directReservation?.releaseAll();
    }
  }

  function enterDeployPickFlow(slug, {
    fromShiftRapid = false,
    preserveCount = null,
    preserveTier = null,
    preserveTempOverride = false,
    preferredTier = null,
  } = {}) {
    if (!rt.v.interaction) return null;
    if (rt.v.shiftRapidReenterTimer) {
      window.clearTimeout(rt.v.shiftRapidReenterTimer);
      rt.v.shiftRapidReenterTimer = 0;
    }
    const st = rt.v.interaction.getState();
    if (!fromShiftRapid && st.mode === 'deploy' && st.deploySlug === slug) {
      rt.v.shiftRapidDropCount = 0;
      rt.v.interaction.exitToPlay();
      syncDeployLayoutMode();
      patchDeployCardsQuotaInPlace();
      return 'play';
    }
    rt.v.deployHoverSlug = null;
    const fromTable = !fromShiftRapid && Boolean(state.deployOpen) && document.body.dataset.inputMode !== 'gamepad';
    if (!fromShiftRapid) {
      rt.v.shiftRapidDropCount = 0;
      state.deployPickReturnTable = fromTable;
    } else {
      state.deployPickReturnTable = false;
    }
    rt.v.activePickCargoItems = null;
    rt.v.deployBatchCount = (fromShiftRapid && Number.isFinite(preserveCount))
      ? Math.max(1, Math.min(4, Math.floor(preserveCount)))
      : 1;

    const info = resolveDeployVehicleInfo(slug);
    const isSpecialPick = isSpecialUnitSlug(slug);
    if (isSpecialPick && !checkSpecialUnitCap(1).ok) return null;
    const isGroundPick = info.channel === 'ground' || isSpecialPick;
    let initialPreferred = null;
    if (isGroundPick) {
      initialPreferred = preferredTier
        ? normalizeRotorTier(preferredTier)
        : ((fromShiftRapid && preserveTier)
          ? normalizeRotorTier(preserveTier)
          : normalizeRotorTier(rt.v.deployDefaultRotorTier || rt.v.deployDockLockedTier || 'ch53'));
    }
    rt.v.deployPickTempOverride = Boolean(fromShiftRapid && preserveTempOverride);
    rt.v.deployPreferredTier = initialPreferred;
    rt.v.interaction?.overlayLayer?.setDeployPreferredTier?.(rt.v.deployPreferredTier);

    rt.fn.closeAirliftFlyout?.(true);
    rt.fn.hideDeployHoverPop?.(true);
    setDeployInspectSlug(null, { toggle: false, instant: true });
    rt.v.interaction.enterDeployMode(slug);
    if (fromTable) {
      if (rt.v.deployDrawerHideTimer) {
        window.clearTimeout(rt.v.deployDrawerHideTimer);
        rt.v.deployDrawerHideTimer = 0;
      }
      deployDrawerEl.classList.add('is-collapsed');
      rt.v.deployDrawerHideTimer = window.setTimeout(() => {
        rt.v.deployDrawerHideTimer = 0;
        if (rt.v.interaction?.getState?.()?.mode === 'deploy') deployDrawerEl.hidden = true;
      }, 165);
    }
    syncDeployLayoutMode();
    if (!fromShiftRapid && (!deployPickBannerEl || deployPickBannerEl.hidden)) {
      const matched = rt.v.deployCatalogCache.find(it => it.slug === slug);
      pushHudToast(`选择部署位置 · ${matched?.name || slug}`, '左键部署 · 按住 Shift 连续部署' + (isGroundPick ? ' · Tab 切换运输方案' : ''), 'var(--ui-state-select)');
    }
    return 'deploy';
  }

  function getActiveHeroUnits() {
    return (combatSystem.heroUnits || []).filter(u => !u?.evacuated);
  }

  function getPrimaryActiveUnit() {
    const unlocked = getActiveHeroUnits().filter(u => !u.deployInbound?.locked);
    if (!unlocked.length) return null;
    return unlocked.find(it => it.id === combatSystem.selectedUnitId) || unlocked[0] || null;
  }

  function removeSelectedVehicleFlow(unitId = null) {
    const targetId = unitId || combatSystem.selectedUnitId;
    const preHero = targetId ? (combatSystem.heroUnits || []).find(u => u.id === targetId) : null;
    const prePoolId = preHero?.specialPoolId || null;
    const res = shouldEnforceEconomy() && combatSystem?.retreatUnitWithRefund
      ? combatSystem.retreatUnitWithRefund(targetId)
      : combatSystem.removeVehicle(targetId);
    if (!res?.ok) {
      pushHudToast('无法撤回单位', res?.reason || '请先选择在场存活载具', 'var(--ui-state-warn)');
      return res;
    }
    if (targetId) {
      rt.v.interaction?.releaseUnitFollow(targetId);
      rt.fn.onUnitCancelledOrRemoved?.(targetId);
      transportAirdrop?.cancelUnitAirdrop?.(targetId);
      removeSpecialPoolByHeroId(targetId, prePoolId);
    }
    const refundNote = Number.isFinite(res.refund) && res.refund > 0
      ? `撤回退还${res.refund} 点（运费不退）· 编制 ${res.heroCount}/${MAX_HERO_UNITS}`
      : `当前编制 ${res.heroCount} / ${MAX_HERO_UNITS}`;
    pushHudToast(`已安全撤离：${res.removedName}`, refundNote, Number(res.refund) > 0 ? 'var(--ui-state-safe)' : 'var(--ui-state-warn)');
    return res;
  }

  function triggerFixedWingEvacuate(unit) {
    if (!unit || unit.role !== 'fixed_wing' || unit.fixedWingController !== fixedWingBase) return null;
    const fwTel = fixedWingBase.getUnitTelemetry(unit);
    const simSec = rt.v.airLabController ? rt.v.airLabController.simNowSec : rt.v.globalSimNowSec;
    if (fwTel?.flightState === 'rtb') {
      const res = fixedWingBase.cancelEvacuate(unit, { audioBridge: airAudio });
      if (res?.ok) {
        pushHudToast(`${unit.shortName} 已取消撤离`, '已召回并恢复当前空域盘旋', 'var(--ui-ch-plane)');
        syncCombatHud();
      } else if (res?.bingoLocked) {
        pushHudToast(`${unit.shortName} 燃油不足，正在返航`, res.reason || '强制返航整备中，无法召回', 'var(--ui-state-danger)');
      }
      return res;
    }
    if (fwTel?.flightState === 'evacuated') {
      if (isAirLabMode && rt.v.airLabController) {
        const res = rt.v.airLabController.executeAction('approach');
        pushHudToast(`${unit.shortName} 重新进场`, '已呼回战区切入盘旋空域', 'var(--ui-ch-plane)');
        syncCombatHud();
        return res;
      }
      return null;
    }
    if (rt.v.interaction?.getState?.()?.mode === 'targeting' || rt.v.interaction?.getState?.()?.wheelOpen) {
      rt.v.interaction.exitToPlay?.();
    }
    if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) spatialAudio.unlockByGesture?.();
    airAudio?.preloadFixedWingAudio?.(unit.slug);
    const res = fixedWingBase.issueEvacuate(unit, { simNowSec: simSec, audioBridge: airAudio });
    if (res?.ok) {
      if (rt.v.interaction?.releaseUnitFollow(unit.id)) {
        pushHudToast('已解除持续跟随', '战机正在加速脱离战区', 'var(--ui-ch-plane)');
      }
      pushHudToast(
        `${unit.shortName} 奉命撤离战区`,
        `正全速爬升直飞边界（预计 ${res.etaSec}s 离场 · 按 T/X 或右键可召回）`,
        'var(--ui-ch-plane)',
      );
      syncCombatHud();
    } else if (res?.reason) {
      pushHudToast('无法执行撤离', res.reason, 'var(--ui-state-warn)');
    }
    return res;
  }

  function handleFixedWingBingoFuel(unit, st) {
    if (!unit) return;
    if (rt.v.interaction?.getState?.()?.mode === 'targeting' || rt.v.interaction?.getState?.()?.wheelOpen) {
      rt.v.interaction.exitToPlay?.();
    }
    rt.v.interaction?.releaseUnitFollow(unit.id);
    rt.radio?.bingo(unit, st);
    const pct = Math.round(st?.fuelPct ?? unit.fuelTelemetry?.fuelPct ?? 18);
    rt.v.interaction?.emitHapticEvent?.({ type: 'bingo_alert', unitId: unit.id, fuelPct: pct });
    pushHudToast(
      `${unit.shortName || unit.name} 燃油不足（剩余 ${pct}%）`,
      '已中止任务，自动返航补油',
      'var(--ui-state-danger)',
    );
    syncCombatHud();
  }

  function handleFixedWingWinchester(unit, st) {
    if (!unit) return;
    const autoRtb = Boolean(fixedWingBase?.isAutoRtbOnWinchester?.(unit) && !st?.winchesterRecalled);
    if (autoRtb) rt.v.interaction?.releaseUnitFollow(unit.id);
    pushHudToast(
      `${unit.shortName || unit.name} 弹药耗尽`,
      autoRtb
        ? '对地武器已打空 · 自动返航整备（按 T/右键可召回留场侦察）'
        : '对地武器已全部打空 · 可按 T 返航整备或继续盘旋侦察',
      'var(--ui-state-warn)',
    );
    syncCombatHud();
  }

  function handleFixedWingLockLost(unit, evt) {
    if (!unit) return;
    const wName = evt?.weaponName || '精确制导武器';
    const bomb = evt?.type === 'bomb_lock_lost';
    pushHudToast(
      `${unit.shortName || unit.name} · ${bomb ? '航弹跳过失锁点' : '目标失锁已中止'}`,
      bomb ? `${wName} · ${evt.reason}，其余目标照常复核`
        : `${wName} 目标退入战争迷雾，已中止发射（未耗弹，请派无人机或侦察单位重新点亮）`,
      'var(--ui-state-warn)',
    );
    syncCombatHud();
  }

  function handleFixedWingEvacuated(unit) {
    if (!unit) return;
    rt.v.interaction?.releaseUnitFollow(unit.id);
    if (rt.v.interaction?.getState?.()?.mode === 'targeting' || rt.v.interaction?.getState?.()?.wheelOpen) {
      rt.v.interaction.exitToPlay?.();
    }
    if (isAirLabMode) {
      unit.evacuated = true;
      if (unit.labelEl) unit.labelEl.style.display = 'none';
      unit.labelAnchorOffset = null;
      combatSystem.selectedIds.delete(unit.id);
      if (combatSystem.hoveredUnitId === unit.id) combatSystem.hoveredUnitId = null;
      if (combatSystem.selectedUnitId === unit.id) {
        const remain = getActiveHeroUnits();
        combatSystem.selectedUnitId = combatSystem.selectedIds.values().next().value || remain[0]?.id || null;
      }
      if (combatSystem.selectedUnitId && combatSystem.selectedIds.size === 0) {
        combatSystem.selectedIds.add(combatSystem.selectedUnitId);
      }
      if (rt.v.interaction) {
        rt.v.interaction.setSelection([...combatSystem.selectedIds], { silent: true });
      }
      spatialAudio?._releaseEngine?.(unit.id);
      pushHudToast(
        `${unit.shortName || unit.name} 已飞离战区`,
        '已从底部编队移出 · 点击【重新进场】或调试台【进场/重置】可满油满弹呼回',
        'var(--ui-ch-plane)',
      );
      syncCombatHud();
      return;
    }
    const rearmEntry = fixedWingBase.registerRearmCooldown(unit.slug, rt.v.globalSimNowSec, null, {
      name: unit.name,
      shortName: unit.shortName || unit.name,
    });
    combatSystem.getEconomyRunner?.()?.registerFixedWingRtbReady?.(unit.slug, unit.id);
    fixedWingBase.detachUnit(unit.id, { audioBridge: airAudio, vfxEngine });
    const res = combatSystem.removeVehicle(unit.id);
    if (res?.ok) {
      const cdTxt = rearmEntry ? ` · 机场整备 ${rearmEntry.totalSec}s · 下次复飞仅收 22% 挂弹费` : '';
      pushHudToast(
        `${unit.shortName || unit.name} 已安全返航离场`,
        `已释放在场名额 (${res.heroCount}/${MAX_HERO_UNITS})${cdTxt}`,
        'var(--ui-state-safe)',
      );
    }
    if (state.deployOpen) patchDeployCardsQuotaInPlace();
    syncCombatHud();
  }

  function clearDeployCategoryFlow(categoryKey = null) {
    const rawCat = categoryKey || deployFilterState.cat || 'all';
    const targetCat = rawCat === 'deck' ? 'all' : rawCat;
    if (rt.v.interaction?.getState?.()?.mode === 'deploy') {
      rt.v.interaction.exitToPlay();
    }
    const beforeIds = combatSystem.heroUnits.map(u => u.id);
    const res = combatSystem.clearDeployCategory(targetCat);
    if (!res?.ok) {
      pushHudToast('未清理任何载具', res?.reason || '目标分类当前无在场载具', 'var(--ui-state-warn)');
      return res;
    }
    if (targetCat === 'all') {
      transportAirdrop?.clearAllFlights?.();
      for (const id of beforeIds) removeSpecialPoolByHeroId(id);
    } else {
      const afterSet = new Set(combatSystem.heroUnits.map(u => u.id));
      for (const id of beforeIds) {
        if (!afterSet.has(id)) {
          transportAirdrop?.cancelUnitAirdrop?.(id);
          removeSpecialPoolByHeroId(id);
        }
      }
    }
    const catLabel = targetCat === 'all' ? '全部在场载具' : (DEPLOY_CATEGORY_LABELS[normalizeDeployCategoryKey(targetCat)] || targetCat);
    pushHudToast(`已清空：${catLabel}`, `移除 ${res.removedCount} 个单位 · 剩余编制 ${res.heroCount} / ${MAX_HERO_UNITS}`, 'var(--ui-state-warn)');
    if (state.deployOpen) patchDeployCardsQuotaInPlace();
    else syncDeployQuotaBadge();
    return res;
  }

  async function resetDefaultRosterFlow() {
    rt.radio?.reset();
    if (rt.v.interaction?.getState?.()?.mode === 'deploy') {
      rt.v.interaction.exitToPlay();
    }
    transportAirdrop?.clearAllFlights?.();
    const specialPool = getSpecialUnitPool();
    if (specialPool) {
      for (const u of (specialPool.getActiveUnits?.() || [])) specialPool.removeUnit?.(u.id);
    }
    heroToSpecialPoolId.clear();
    const res = await combatSystem.resetDefaultRoster(!fastColdStartOnly);
    pushHudToast('已恢复默认编队', 'M1A2 · AH-64D · A-10C', 'var(--ui-ch-ground)');
    return res;
  }

  rt.fn.clearDeployCategoryFlow = clearDeployCategoryFlow;
  rt.fn.deployVehicleFlow = deployVehicleFlow;
  rt.fn.enterDeployPickFlow = enterDeployPickFlow;
  rt.fn.getActiveHeroUnits = getActiveHeroUnits;
  rt.fn.getPrimaryActiveUnit = getPrimaryActiveUnit;
  rt.fn.handleFixedWingBingoFuel = handleFixedWingBingoFuel;
  rt.fn.handleFixedWingEvacuated = handleFixedWingEvacuated;
  rt.fn.handleFixedWingLockLost = handleFixedWingLockLost;
  rt.fn.handleFixedWingWinchester = handleFixedWingWinchester;
  rt.fn.removeSelectedVehicleFlow = removeSelectedVehicleFlow;
  // 所有玩家入口共用二次确认，调试句柄仍可直接恢复编队。
  let pendingResetUntil = 0;
  let replacing = false;
  rt.fn.requestRosterReset = async () => {
    if (replacing || state.paused || state.editorMode || isAirLabMode || isHordeLabMode || state.deployOpen) return;
    const now = performance.now();
    if (now >= pendingResetUntil) {
      pendingResetUntil = now + 4000;
      pushHudToast('将替换全部单位并取消在途增援', '4 秒内再次执行以恢复默认编队，超时自动取消', 'var(--ui-state-warn)');
      return;
    }
    pendingResetUntil = 0;
    replacing = true;
    try {
      await resetDefaultRosterFlow();
    } finally {
      replacing = false;
    }
  };
  rt.fn.notifySpecialUnitLanded = (unitId, pos = null, yaw = null) => getSpecialUnitPool()?.notifyLanded?.(resolveSpecialPoolId(unitId), {
    x: pos?.x,
    y: pos?.y,
    z: pos?.z,
    yaw,
  });
  rt.fn.resetDefaultRosterFlow = resetDefaultRosterFlow;
  rt.fn.triggerFixedWingEvacuate = triggerFixedWingEvacuate;
  rt.fn.toggleFixedWingAltitude = u => {
    const res = fixedWingBase.toggleAltitudeMode(u);
    const low = res.altitudeMode === 'low';
    const recon = rt.uav.isUav(u);
    const label = recon ? (low ? '低空精察' : '高空广域') : (low ? '低空突防' : '高空巡航');
    let hint = label + ' (' + res.targetAltitudeM + 'm)';
    if (recon) {
      const profile = u.fixedWingSpec.gameStats.reconProfile;
      const radius = low ? profile.lowRadiusM : profile.highRadiusM;
      const preview = rt.v.interaction?.getActiveAirStrikeSpec?.();
      if (preview?.actionCmd === 'recon' && preview.ownerId === u.id) preview.radiusM = radius;
      hint = label + ' · 覆盖 ' + radius + 'm' + (low && u.fixedWingSpec.retainReconOnWinchester ? ' · 制导需友军照射' : '');
    }
    pushHudToast(u.shortName + ' 切换飞行高度', hint, 'var(--ui-ch-plane)');
    syncCombatHud();
  };

  return {
    mount() {
      ensureSpecialAirdropHooks();
    },
  };
}
