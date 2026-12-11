// 发牌卡飞牌拖拽、编队召回与货舱投放流转（SCAV-119 拆解自 预览入口.html）
import {
  MAX_HERO_UNITS,
  normalizeDeployCategoryKey,
  resolveDeployCategory,
} from '/src/程序化地图/场景运行.mjs';
import {
  playUiSfx,
  animatePanelHeight,
  resolveCardWeightProfile,
} from '/ui/交互控件.mjs';
import { computeNearestEdgeInbound } from '/src/程序化地图/固定翼底座.mjs';
import {
  MAX_CONCURRENT_AIRDROP_FLIGHTS,
  AIRDROP_DELIVERY_MODES,
  normalizeDeliveryTier,
  evaluateAirdropCargoManifest,
  computeCorridorDropOffsets,
  AIRDROP_DROGUE_SEC,
  AIRDROP_DESCENT_SPEED_MPS,
} from '/src/程序化地图/运输机空投.mjs';
import { resolveUnitDeployCost } from '/src/程序化地图/经济与增援规则.mjs';
export function registerDeployDragModule(rt) {
  const {
    DEPLOY_ROLE_TAG_MAP,
    ROE_CN_SHORT,
    b1Manifest,
    combatSystem,
    deployDrawerEl,
    deployFilterState,
    deployPerfDiag,
    fastColdStartOnly,
    fixedWingBase,
    heavyCardAnim,
    hudGridEl,
    inFlightDealByCat,
    minimapEngine,
    pendingNewDealSlugs,
    physicsEngine,
    spatialAudio,
    state,
    support,
    transportAirdrop,
  } = rt;
  const clearDeployCargo = (...args) => rt.fn.clearDeployCargo(...args);
  const computeNextBottomCardTargetRect = (...args) => rt.fn.computeNextBottomCardTargetRect(...args);
  const createHeavyFlyCardEl = (...args) => rt.fn.createHeavyFlyCardEl(...args);
  const deployVehicleFlow = (...args) => rt.fn.deployVehicleFlow(...args);
  const ensureDeployCatalogLoaded = (...args) => rt.fn.ensureDeployCatalogLoaded(...args);
  const enterDeployPickFlow = (...args) => rt.fn.enterDeployPickFlow(...args);
  const findBottomHandCardBySlug = (...args) => rt.fn.findBottomHandCardBySlug(...args);
  const findUpperDeployCardBySlug = (...args) => rt.fn.findUpperDeployCardBySlug(...args);
  const getActiveHeroUnits = (...args) => rt.fn.getActiveHeroUnits(...args);
  const getCardLiveDeployState = (...args) => rt.fn.getCardLiveDeployState(...args);
  const patchDeployCardsQuotaInPlace = (...args) => rt.fn.patchDeployCardsQuotaInPlace(...args);
  const pulseTopbarEconomyShortage = (...args) => rt.fn.pulseTopbarEconomyShortage(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const removeSelectedVehicleFlow = (...args) => rt.fn.removeSelectedVehicleFlow(...args);
  const renderCmdGrid = (...args) => rt.fn.renderCmdGrid(...args);
  const renderDeployList = (...args) => rt.fn.renderDeployList(...args);
  const renderDeployRail = (...args) => rt.fn.renderDeployRail(...args);
  const renderPipWindow = (...args) => rt.fn.renderPipWindow(...args);
  const resolveDeliveryActionVerb = (...args) => rt.fn.resolveDeliveryActionVerb(...args);
  const setDeployInspectSlug = (...args) => rt.fn.setDeployInspectSlug(...args);
  const setEditorDrawerOpen = (...args) => rt.fn.setEditorDrawerOpen(...args);
  const setMinimapExpanded = (...args) => rt.fn.setMinimapExpanded(...args);
  const setUnitDetailOpen = (...args) => rt.fn.setUnitDetailOpen(...args);
  const shouldEnforceEconomy = (...args) => rt.fn.shouldEnforceEconomy(...args);
  const syncCombatHud = (...args) => rt.fn.syncCombatHud(...args);
  const syncDeployLayoutMode = (...args) => rt.fn.syncDeployLayoutMode(...args);
  const syncDeployQuotaBadge = (...args) => rt.fn.syncDeployQuotaBadge(...args);
  const syncDeployTableGridMetrics = (...args) => rt.fn.syncDeployTableGridMetrics(...args);
  const syncDeployTransportDockUi = (...args) => rt.fn.syncDeployTransportDockUi(...args);
  const syncGamepadHudChrome = (...args) => rt.fn.syncGamepadHudChrome(...args);

  function scheduleCardPulseClass(el, clsName, durationMs = 440) {
    if (!el) return;
    if (el.classList.contains(clsName)) {
      el.classList.remove(clsName);
      window.requestAnimationFrame(() => {
        if (!el.isConnected) return;
        el.classList.add(clsName);
        window.setTimeout(() => el.classList.remove(clsName), durationMs);
      });
    } else {
      el.classList.add(clsName);
      window.setTimeout(() => el.classList.remove(clsName), durationMs);
    }
  }

  async function runHeavyDeployFlow(rec, originElOrRect, { fastSlam = false } = {}) {
    if (!rec?.slug) return { ok: false };
    const rearmCd = fixedWingBase.getRearmCooldown(rec.slug, rt.v.globalSimNowSec);
    if (rearmCd) {
      pushHudToast(
        `${rec.name} 正在机场整备`,
        `补油补弹冷却中，剩余 ${Math.ceil(rearmCd.remainSec)}s`,
        'var(--ui-state-warn)',
      );
      return { ok: false, rearming: true };
    }
    const quotaSummary = combatSystem.getDeployQuotaSummary();
    const catKey = rec.deployCategory || resolveDeployCategory(rec);
    const catInfo = quotaSummary.categories?.[catKey];
    const catInFlight = inFlightDealByCat.get(catKey) || 0;
    const effTotal = (quotaSummary.totalCount || 0) + rt.v.inFlightDealTotal;
    const effCatCount = (catInfo?.count || 0) + catInFlight;
    if (effTotal >= (quotaSummary.maxTotal || MAX_HERO_UNITS) || (catInfo && effCatCount >= catInfo.quota)) {
      pushHudToast(
        '当前兵种已达配额上限',
        `${catInfo?.label || '战区'} ${Math.min(effCatCount, catInfo?.quota ?? quotaSummary.maxTotal)}/${catInfo?.quota ?? quotaSummary.maxTotal}`,
        'var(--ui-state-warn)',
      );
      return { ok: false, quotaFull: true };
    }

    if ((rec.channel || 'ground') === 'ground') {
      const airGate = transportAirdrop.canAcceptAirdrop({
        slug: rec.slug,
        iconKind: rec.iconKind,
        deployCategory: catKey,
        targetPos: state.center,
        count: 1,
        allowMerge: true,
      });
      if (!airGate.ok) {
        transportAirdrop.recordBusyRejection?.();
        pushHudToast(
          airGate.reason || `空运走廊繁忙（${MAX_CONCURRENT_AIRDROP_FLIGHTS}/${MAX_CONCURRENT_AIRDROP_FLIGHTS} 架执飞中）`,
          '待在途运输机完成抛伞离场后恢复呼叫',
          'var(--ui-state-warn)',
        );
        return { ok: false, blocked: true, reason: airGate.reason };
      }
    }

    // 登记在途预约，保障快速连点连发不超额、新卡槽位有序顺延且零并发乱序
    rt.v.inFlightDealTotal += 1;
    inFlightDealByCat.set(catKey, catInFlight + 1);
    const existedBeforeDeal = Boolean(findBottomHandCardBySlug(rec.slug));
    let reservedNewSlug = false;
    let extraSlotOffset = 0;
    if (!existedBeforeDeal) {
      const existingPendingIdx = pendingNewDealSlugs.indexOf(rec.slug);
      if (existingPendingIdx >= 0) {
        extraSlotOffset = existingPendingIdx;
      } else {
        extraSlotOffset = pendingNewDealSlugs.length;
        pendingNewDealSlugs.push(rec.slug);
        reservedNewSlug = true;
      }
    }

    const releaseNewSlugReservation = () => {
      if (!reservedNewSlug) return;
      reservedNewSlug = false;
      const idx = pendingNewDealSlugs.indexOf(rec.slug);
      if (idx >= 0) pendingNewDealSlugs.splice(idx, 1);
    };

    const profile = resolveCardWeightProfile(rec);
    const originEl = (originElOrRect instanceof Element) ? originElOrRect : null;
    const startRect = originEl
      ? originEl.getBoundingClientRect()
      : (originElOrRect && Number.isFinite(originElOrRect.left)
        ? originElOrRect
        : { left: window.innerWidth * 0.5 - 56, top: window.innerHeight * 0.35, width: 112, height: 112 });

    try {
      // 1. 蓄力下沉与起牌音效（不触发 GLB 解析）
      if (!fastSlam && originEl) {
        originEl.classList.add('is-anticipate');
        heavyCardAnim.playCardSfx('lift', profile);
        await new Promise(r => window.setTimeout(r, 64));
        originEl.classList.remove('is-anticipate');
      }

      // 2. 精确计算底部手牌落点矩形（绝不从 0px 过渡中的 .ui-deal-placeholder 读坐标）
      const targetRect = computeNextBottomCardTargetRect(rec.slug, extraSlotOffset);

      const roleTag = DEPLOY_ROLE_TAG_MAP[rec.iconKind] || (rec.channel === 'plane' ? 'AIR' : (rec.channel === 'heli' ? 'HELI' : 'UNIT'));
      const cardInfo = {
        slug: rec.slug,
        name: rec.name,
        roleTag,
        iconKind: rec.iconKind || 'ifv',
        weightProfile: profile,
      };

      const enqueueLandCommit = () => {
        const runCommit = () => deployVehicleFlow(rec.slug, null, {
          fromHeavyDeal: true,
          deferGlbMs: 120,
        }).finally(() => {
          releaseNewSlugReservation();
        });
        const p = rt.v.heavyDealCommitQueue.then(runCommit, runCommit);
        rt.v.heavyDealCommitQueue = p.catch(() => null);
        return p;
      };

      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      if (reduced) {
        const res = await enqueueLandCommit();
        if (res?.ok) {
          heavyCardAnim.playCardSfx('slam', profile);
        }
        return res;
      }

      // 3. 飞行全程纯跑 GPU 合成动效，落地 onLand 瞬间播砸槽特效并错峰落位（120ms 后异步挂载真实 GLB）
      let commitPromise = null;
      await heavyCardAnim.animateHeavyCardFlight(startRect, targetRect, cardInfo, {
        isRecall: false,
        fastSlam,
        onLand: () => {
          heavyCardAnim.triggerDockRecoil(profile);
          heavyCardAnim.spawnSlamVfx(targetRect, profile, rec.channel || 'ground');
          heavyCardAnim.spawnFloatDelta(targetRect, `+1 ${rec.name}`, false);
          heavyCardAnim.playCardSfx('slam', profile);
          commitPromise = enqueueLandCommit();
        },
      });

      const res = await (commitPromise || enqueueLandCommit());
      if (res?.ok) {
        const landedCard = findBottomHandCardBySlug(rec.slug);
        if (landedCard) {
          const actualRect = landedCard.getBoundingClientRect();
          const targetCenterX = targetRect.left + targetRect.width * 0.5;
          const actualCenterX = actualRect.left + actualRect.width * 0.5;
          const metrics = {
            slug: rec.slug,
            isNewCard: !existedBeforeDeal,
            targetLeft: Number(targetRect.left.toFixed(1)),
            targetCenterX: Number(targetCenterX.toFixed(1)),
            actualLeft: Number(actualRect.left.toFixed(1)),
            actualCenterX: Number(actualCenterX.toFixed(1)),
            deltaCenterX: Number(Math.abs(targetCenterX - actualCenterX).toFixed(2)),
          };
          deployPerfDiag.lastDealLandingMetrics = metrics;
          deployPerfDiag.dealLandingHistory.push(metrics);
          if (deployPerfDiag.dealLandingHistory.length > 24) {
            deployPerfDiag.dealLandingHistory.shift();
          }
          heavyCardAnim.triggerNeighborRipple(landedCard, profile);
          scheduleCardPulseClass(landedCard, 'is-heavy-landed', 440);
        }
      }
      return res;
    } finally {
      releaseNewSlugReservation();
      rt.v.inFlightDealTotal = Math.max(0, rt.v.inFlightDealTotal - 1);
      const curCat = inFlightDealByCat.get(catKey) || 0;
      if (curCat <= 1) inFlightDealByCat.delete(catKey);
      else inFlightDealByCat.set(catKey, curCat - 1);
    }
  }

  async function runHeavyRecallFlow(slug, originElOrRect, preferredUnitId = null) {
    if (!slug) return { ok: false };
    const active = getActiveHeroUnits();
    const matches = active.filter(u => u.slug === slug);
    if (!matches.length) return { ok: false };
    const targetUnit = (preferredUnitId && matches.find(u => u.id === preferredUnitId))
      || matches.find(u => u.id === combatSystem.selectedUnitId)
      || matches[matches.length - 1];
    const rec = rt.v.deployCatalogCache.find(it => it.slug === slug) || {
      slug,
      name: targetUnit.shortName || targetUnit.name || slug,
      channel: targetUnit.channel || 'ground',
      iconKind: targetUnit.iconKind || 'tank',
    };
    const profile = resolveCardWeightProfile(rec);

    const originEl = (originElOrRect instanceof Element) ? originElOrRect : findBottomHandCardBySlug(slug);
    const startRect = originEl
      ? originEl.getBoundingClientRect()
      : (originElOrRect && Number.isFinite(originElOrRect.left)
        ? originElOrRect
        : { left: window.innerWidth * 0.5 - 34, top: window.innerHeight - 110, width: 68, height: 96 });

    const upperCard = findUpperDeployCardBySlug(slug);
    const trayRect = deployDrawerEl?.getBoundingClientRect();
    const targetRect = upperCard
      ? upperCard.getBoundingClientRect()
      : (trayRect && trayRect.height > 40
        ? { left: trayRect.left + trayRect.width * 0.5 - 56, top: trayRect.top + trayRect.height * 0.5 - 50, width: 112, height: 100 }
        : { left: window.innerWidth * 0.5 - 56, top: 140, width: 112, height: 100 });

    heavyCardAnim.playCardSfx('lift', profile);
    if (originEl) {
      originEl.classList.add('is-recalling-lift');
      if (matches.length <= 1) {
        originEl.classList.add('is-collapsing');
      }
    }

    const roleTag = DEPLOY_ROLE_TAG_MAP[rec.iconKind] || (rec.channel === 'plane' ? 'AIR' : (rec.channel === 'heli' ? 'HELI' : 'UNIT'));
    const cardInfo = {
      slug: rec.slug,
      name: rec.name,
      roleTag,
      iconKind: rec.iconKind || 'ifv',
      weightProfile: profile,
    };

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    let res = null;
    if (reduced) {
      res = removeSelectedVehicleFlow(targetUnit.id);
      if (res?.ok) {
        heavyCardAnim.playCardSfx('recallLock', profile);
        if (state.deployOpen) patchDeployCardsQuotaInPlace();
      }
      return res;
    }

    // 立即执行真实撤编以防止快速连点重入（onRosterChanged 仅原地差量刷新配额，零 129 卡 DOM 重建）
    res = removeSelectedVehicleFlow(targetUnit.id);

    await heavyCardAnim.animateHeavyCardFlight(startRect, targetRect, cardInfo, {
      isRecall: true,
      fastSlam: false,
      onLand: () => {
        if (originEl) originEl.classList.remove('is-recalling-lift', 'is-collapsing');
        if (state.deployOpen) patchDeployCardsQuotaInPlace();
        heavyCardAnim.spawnFloatDelta(targetRect, `−1 ${rec.name}`, true);
        heavyCardAnim.playCardSfx('recallLock', profile);
        const refreshedUpper = findUpperDeployCardBySlug(slug);
        if (refreshedUpper) {
          scheduleCardPulseClass(refreshedUpper, 'is-recall-hit', 440);
        }
      },
    });
    return res || { ok: true };
  }

  function bindUpperCardSpringDrag(cardEl, rec) {
    cardEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || document.body.dataset.inputMode === 'gamepad') return;
      if (e.target.closest('.ui-portrait-info-btn')) return;
      if (rt.v.activeCardDragSession) return;
      if (getCardLiveDeployState(rec).deployDisabled) return;
      const startX = e.clientX;
      const startY = e.clientY;
      const pointerId = e.pointerId;
      const origRect = cardEl.getBoundingClientRect();
      const profile = resolveCardWeightProfile(rec);
      let started = false;
      let flyEl = null;
      let shadowEl = null;
      let lastX = startX;
      let lastY = startY;
      let curRotX = 0;
      let curRotY = 0;
      let curRotZ = 0;
      let isOverDrop = false;

      const clearDropHover = () => {
        document.getElementById('hud-card-deck')?.classList.remove('is-drop-ready');
      };

      const onMove = (ev) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!started) {
          if (Math.hypot(dx, dy) < 8) return;
          started = true;
          rt.v.activeCardDragSession = { dir: 'deal', slug: rec.slug };
          document.body.classList.add('is-ui-card-dragging');
          cardEl.classList.add('is-drag-source');
          cardEl.dataset.suppressClick = '1';
          try { cardEl.setPointerCapture(pointerId); } catch {}
          heavyCardAnim.playCardSfx('lift', profile);

          shadowEl = document.createElement('div');
          shadowEl.className = 'ui-fly-shadow';
          flyEl = createHeavyFlyCardEl(rec, {
            width: 112,
            height: 116,
            isRecall: false,
          });
          document.body.append(shadowEl, flyEl);
        }

        const vx = ev.clientX - lastX;
        const vy = ev.clientY - lastY;
        lastX = ev.clientX;
        lastY = ev.clientY;

        const deckEl = document.getElementById('hud-card-deck');
        const dRect = deckEl?.getBoundingClientRect();
        isOverDrop = Boolean(
          dRect
          && ev.clientY >= dRect.top - 48
          && ev.clientX >= dRect.left - 24
          && ev.clientX <= dRect.right + 24,
        );

        const targetRotY = isOverDrop ? 0 : Math.max(-24, Math.min(24, vx * 1.4));
        const targetRotX = isOverDrop ? 4 : Math.max(-20, Math.min(22, -vy * 1.1 + 8));
        const targetRotZ = isOverDrop ? 0 : Math.max(-14, Math.min(14, vx * 0.65));
        curRotX += (targetRotX - curRotX) * 0.32;
        curRotY += (targetRotY - curRotY) * 0.32;
        curRotZ += (targetRotZ - curRotZ) * 0.32;

        const fw = 112;
        const fh = 116;
        const tx = ev.clientX - fw * 0.5;
        const ty = ev.clientY - fh * 0.5;
        const liftZ = isOverDrop ? 28 : 54;
        flyEl.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) perspective(880px) translateZ(${liftZ}px) rotateX(${curRotX.toFixed(1)}deg) rotateY(${curRotY.toFixed(1)}deg) rotateZ(${curRotZ.toFixed(1)}deg)`;
        shadowEl.style.opacity = isOverDrop ? '0.45' : '0.68';
        shadowEl.style.transform = `translate3d(${(tx - 2).toFixed(1)}px, ${(ty + (isOverDrop ? 8 : 22)).toFixed(1)}px, 0) scale(${isOverDrop ? '0.98' : '1.08'})`;

        if (deckEl) deckEl.classList.toggle('is-drop-ready', isOverDrop);
      };

      const cleanup = (ev, commit) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        if (!started) return;
        rt.v.activeCardDragSession = null;
        document.body.classList.remove('is-ui-card-dragging');
        cardEl.classList.remove('is-drag-source');
        try { if (cardEl.hasPointerCapture(pointerId)) cardEl.releasePointerCapture(pointerId); } catch {}
        const dropRect = flyEl ? flyEl.getBoundingClientRect() : origRect;
        if (flyEl) flyEl.remove();
        if (shadowEl) shadowEl.remove();
        clearDropHover();
        window.setTimeout(() => { cardEl.dataset.suppressClick = '0'; }, 80);

        if (commit && isOverDrop) {
          if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
          setDeployInspectSlug(null, { toggle: false, instant: true });
          enterDeployPickFlow(rec.slug);
        } else {
          // 无效区松手柔和弹回原位提示
          heavyCardAnim.animateHeavyCardFlight(dropRect, origRect, {
            slug: rec.slug,
            name: rec.name,
            iconKind: rec.iconKind || 'ifv',
            weightProfile: profile,
          }, { isRecall: true, fastSlam: true });
        }
      };

      const onUp = (ev) => { if (ev.pointerId === pointerId) cleanup(ev, true); };
      const onCancel = (ev) => { if (ev.pointerId === pointerId) cleanup(ev, false); };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    });
  }

  function ensureBottomDeckRecallDragBound() {
    if (rt.v.bottomDeckRecallDragBound) return;
    const gridEl = document.getElementById('hud-cards-grid');
    if (!gridEl) return;
    rt.v.bottomDeckRecallDragBound = true;

    gridEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || document.body.dataset.inputMode === 'gamepad') return;
      if (!hudGridEl?.classList.contains('is-deploy-table')) return;
      if (e.target.closest('.scv-card-count, .scv-card-eye-btn, .ui-card-recall-btn')) return;
      const cardEl = e.target.closest('.scv-unit-card[data-slug]');
      if (!cardEl || rt.v.activeCardDragSession) return;
      const slug = cardEl.dataset.slug;
      const preferredUnitId = cardEl.dataset.unitId || cardEl.dataset.primaryUnitId || null;
      if (!slug) return;
      const rec = rt.v.deployCatalogCache.find(it => it.slug === slug) || {
        slug,
        name: cardEl.querySelector('.scv-card-name')?.textContent || slug,
        channel: cardEl.dataset.channel || 'ground',
      };
      const profile = resolveCardWeightProfile(rec);
      const startX = e.clientX;
      const startY = e.clientY;
      const pointerId = e.pointerId;
      const origRect = cardEl.getBoundingClientRect();
      let started = false;
      let flyEl = null;
      let shadowEl = null;
      let lastX = startX;
      let lastY = startY;
      let curRotX = 0;
      let curRotY = 0;
      let curRotZ = 0;
      let isOverRecall = false;

      const onMove = (ev) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!started) {
          if (Math.hypot(dx, dy) < 9 || dy > 6) return;
          started = true;
          rt.v.activeCardDragSession = { dir: 'recall', slug };
          document.body.classList.add('is-ui-card-dragging');
          cardEl.classList.add('is-drag-source');
          cardEl.dataset.suppressClick = '1';
          try { cardEl.setPointerCapture(pointerId); } catch {}
          heavyCardAnim.playCardSfx('lift', profile);

          shadowEl = document.createElement('div');
          shadowEl.className = 'ui-fly-shadow';
          flyEl = createHeavyFlyCardEl(rec, {
            width: 112,
            height: 116,
            isRecall: true,
          });
          document.body.append(shadowEl, flyEl);
        }

        const vx = ev.clientX - lastX;
        const vy = ev.clientY - lastY;
        lastX = ev.clientX;
        lastY = ev.clientY;

        const deckEl = document.getElementById('hud-card-deck');
        const dRect = deckEl?.getBoundingClientRect();
        isOverRecall = Boolean(dRect && ev.clientY < dRect.top - 18);

        const targetRotY = Math.max(-22, Math.min(22, vx * 1.3));
        const targetRotX = Math.max(-20, Math.min(20, -vy * 1.0 - 6));
        const targetRotZ = Math.max(-14, Math.min(14, vx * 0.6));
        curRotX += (targetRotX - curRotX) * 0.32;
        curRotY += (targetRotY - curRotY) * 0.32;
        curRotZ += (targetRotZ - curRotZ) * 0.32;

        const fw = 112;
        const fh = 116;
        const tx = ev.clientX - fw * 0.5;
        const ty = ev.clientY - fh * 0.5;
        flyEl.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) perspective(880px) translateZ(48px) rotateX(${curRotX.toFixed(1)}deg) rotateY(${curRotY.toFixed(1)}deg) rotateZ(${curRotZ.toFixed(1)}deg)`;
        shadowEl.style.opacity = '0.58';
        shadowEl.style.transform = `translate3d(${(tx - 2).toFixed(1)}px, ${(ty + 18).toFixed(1)}px, 0) scale(1.06)`;

        deployDrawerEl?.classList.toggle('is-recall-ready', isOverRecall);
      };

      const cleanup = (ev, commit) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        if (!started) return;
        rt.v.activeCardDragSession = null;
        document.body.classList.remove('is-ui-card-dragging');
        cardEl.classList.remove('is-drag-source');
        deployDrawerEl?.classList.remove('is-recall-ready');
        try { if (cardEl.hasPointerCapture(pointerId)) cardEl.releasePointerCapture(pointerId); } catch {}
        const releaseRect = flyEl ? flyEl.getBoundingClientRect() : origRect;
        if (flyEl) flyEl.remove();
        if (shadowEl) shadowEl.remove();
        window.setTimeout(() => { cardEl.dataset.suppressClick = '0'; }, 80);

        if (commit && isOverRecall) {
          runHeavyRecallFlow(slug, releaseRect, preferredUnitId);
        } else {
          heavyCardAnim.animateHeavyCardFlight(releaseRect, origRect, {
            slug: rec.slug,
            name: rec.name,
            iconKind: rec.iconKind || 'ifv',
            weightProfile: profile,
          }, { isRecall: false, fastSlam: true });
        }
      };

      const onUp = (ev) => { if (ev.pointerId === pointerId) cleanup(ev, true); };
      const onCancel = (ev) => { if (ev.pointerId === pointerId) cleanup(ev, false); };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    });
  }

  function setDeployDrawerOpen(flag, targetCat = null) {
    const next = Boolean(flag);
    if (rt.v.deployDrawerHideTimer) {
      window.clearTimeout(rt.v.deployDrawerHideTimer);
      rt.v.deployDrawerHideTimer = 0;
    }
    if (!next) {
      rt.v.deployHoverSlug = null;
      rt.fn.closeAirliftFlyout?.(true);
      rt.fn.hideDeployHoverPop?.(true);
      rt.v.deploySearchOpen = false;
      const searchRowEl = document.getElementById('deploy-search-row');
      if (searchRowEl) searchRowEl.hidden = true;
      const searchToggleBtn = document.getElementById('btn-deploy-search-toggle');
      if (searchToggleBtn) {
        searchToggleBtn.classList.remove('active');
        searchToggleBtn.setAttribute('aria-expanded', 'false');
      }
      const searchInputEl = document.getElementById('deploy-search');
      if (searchInputEl && searchInputEl.value) searchInputEl.value = '';
      if (deployFilterState.query) deployFilterState.query = '';
      const searchCountEl = document.getElementById('deploy-search-count');
      if (searchCountEl) { searchCountEl.hidden = true; searchCountEl.textContent = ''; }
      const searchClearEl = document.getElementById('btn-deploy-search-clear');
      if (searchClearEl) searchClearEl.hidden = true;
      setDeployInspectSlug(null, { toggle: false, instant: true });
    }
    if (next && state.unitDetailOpen) {
      setUnitDetailOpen(false);
    }
    if (next && state.editorMode) {
      setEditorDrawerOpen(false);
    }
    if (next && state.deckExpanded) {
      state.deckExpanded = false;
    }
    if (next && state.minimapExpanded) {
      setMinimapExpanded(false);
    }
    state.deployOpen = next;
    if (targetCat !== null) {
      const norm = (targetCat === 'all' || targetCat === 'deck') ? targetCat : normalizeDeployCategoryKey(targetCat);
      deployFilterState.cat = norm;
      state.deployRailCat = norm;
      for (const b of document.querySelectorAll('#deploy-cat-pills button[data-cat]')) {
        b.classList.toggle('active', b.dataset.cat === norm);
      }
    }
    const curInterMode = rt.v.interaction?.getState?.()?.mode || 'play';
    if (rt.v.shiftRapidReenterTimer) {
      window.clearTimeout(rt.v.shiftRapidReenterTimer);
      rt.v.shiftRapidReenterTimer = 0;
    }
    if (!state.deployOpen && curInterMode === 'deploy') {
      state.deployPickReturnTable = false;
      rt.v.shiftRapidDropCount = 0;
      rt.v.interaction.exitToPlay();
    }
    if (state.deployOpen) {
      rt.v.shiftRapidDropCount = 0;
      if (curInterMode !== 'play') {
        rt.v.interaction?.exitToPlay?.();
      }
      rt.fwSupport?.closeAll?.();
    }
    renderDeployRail();
    syncDeployLayoutMode();
    const isGamepad = document.body.dataset.inputMode === 'gamepad';
    if (state.deployOpen) {
      const hasCache = rt.v.deployCatalogCache.length > 0;
      if (!isGamepad) {
        // 桌面发牌桌态：零逐帧 height 重排，纯 GPU translate3d + opacity 瞬滑入场（彻底消灭开桌毛玻璃纹理每帧重建）
        deployDrawerEl.style.transition = '';
        deployDrawerEl.style.height = '';
        deployDrawerEl.style.paddingTop = '';
        deployDrawerEl.style.paddingBottom = '';
        deployDrawerEl.hidden = false;
        deployDrawerEl.classList.add('is-collapsed');
        syncDeployTransportDockUi();
        syncDeployTableGridMetrics();
        renderDeployList({ animateCards: hasCache, baseDelayMs: 20 });
        window.requestAnimationFrame(() => {
          if (!state.deployOpen) return;
          deployDrawerEl.classList.remove('is-collapsed');
        });
      } else {
        animatePanelHeight(deployDrawerEl, () => {
          syncDeployTransportDockUi();
          syncDeployTableGridMetrics();
          renderDeployList({ animateCards: hasCache, baseDelayMs: 40 });
        }, { collapsed: false, durationMs: 230, onDone: () => syncDeployTableGridMetrics() });
      }
      if (!hasCache) {
        ensureDeployCatalogLoaded().then(() => {
          if (!state.deployOpen) return;
          syncDeployTransportDockUi();
          syncDeployTableGridMetrics();
          renderDeployList({ animateCards: true });
        });
      }
    } else {
      if (!isGamepad) {
        deployDrawerEl.style.height = '';
        deployDrawerEl.style.paddingTop = '';
        deployDrawerEl.style.paddingBottom = '';
        deployDrawerEl.classList.add('is-collapsed');
        rt.v.deployDrawerHideTimer = window.setTimeout(() => {
          rt.v.deployDrawerHideTimer = 0;
          if (!state.deployOpen) deployDrawerEl.hidden = true;
        }, 170);
      } else {
        animatePanelHeight(deployDrawerEl, null, { collapsed: true, durationMs: 210 });
        renderPipWindow(performance.now(), { force: true });
      }
    }
    renderCmdGrid();
    syncGamepadHudChrome();
  }

  const DEPLOY_CAT_CYCLE = Object.freeze(['deck', 'all', 'armor', 'recon_ifv', 'support', 'heli', 'plane']);
  function cycleDeployCategory(dir = 1) {
    const curIdx = Math.max(0, DEPLOY_CAT_CYCLE.indexOf(deployFilterState.cat || 'all'));
    const nextCat = DEPLOY_CAT_CYCLE[(curIdx + (dir >= 0 ? 1 : -1) + DEPLOY_CAT_CYCLE.length) % DEPLOY_CAT_CYCLE.length];
    deployFilterState.cat = nextCat;
    state.deployRailCat = nextCat;
    for (const b of document.querySelectorAll('#deploy-cat-pills button[data-cat]')) {
      b.classList.toggle('active', b.dataset.cat === nextCat);
    }
    rt.v.deployHoverSlug = null;
    rt.fn.closeAirliftFlyout?.(true);
    rt.fn.hideDeployHoverPop?.(true);
    renderDeployRail();
    syncDeployTransportDockUi();
    if (state.deployOpen && hudGridEl?.classList.contains('is-deploy-table')) {
      syncDeployTableGridMetrics();
      renderDeployList({ animateCards: true });
    } else if (state.deployOpen) {
      animatePanelHeight(deployDrawerEl, () => renderDeployList({ animateCards: true }), { collapsed: false, durationMs: 220 });
    } else {
      renderDeployList();
    }
    return nextCat;
  }

  const ROE_CYCLE_ORDER = Object.freeze(['free', 'return', 'hold']);
  function cycleSelectedRoe() {
    const selIds = [...combatSystem.selectedIds];
    const active = getActiveHeroUnits();
    const targets = selIds.length
      ? active.filter(u => selIds.includes(u.id) && u.role !== 'fixed_wing')
      : active.filter(u => u.id === combatSystem.selectedUnitId && u.role !== 'fixed_wing');
    if (!targets.length) return false;
    const cur = targets[0].roe || 'free';
    const idx = Math.max(0, ROE_CYCLE_ORDER.indexOf(cur));
    const next = ROE_CYCLE_ORDER[(idx + 1) % ROE_CYCLE_ORDER.length];
    for (const u of targets) u.roe = next;
    syncCombatHud();
    pushHudToast(`交战规则：${ROE_CN_SHORT[next] || next}`, `已应用至 ${targets.length} 辆载具`, 'var(--ui-state-select)');
    return true;
  }

  async function deployCargoManifestFlow(
    items,
    worldPos = null,
    {
      preferredTier = null,
      tier = null,
      beaconPreset = null,
      yaw = null,
      hasCustomYaw = false,
      customYaw = null,
      fromHeavyDeal = false,
      deferGlbMs = 0,
    } = {},
  ) {
    const list = Array.isArray(items) ? items.filter(it => it && it.slug) : [];
    if (!list.length) return { ok: false, reason: '待发舱为空' };
    if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) {
      spatialAudio.unlockByGesture?.();
    }

    const requestedTier = normalizeDeliveryTier(preferredTier || tier || rt.v.deployCargoPreferredTier || null);
    const manifest = evaluateAirdropCargoManifest(list, requestedTier);
    if (!manifest.fits || !manifest.spec) {
      pushHudToast('混编空投未执行', manifest.reason || '待发舱超载', 'var(--ui-state-warn)');
      return { ok: false, reason: manifest.reason || '待发舱超载' };
    }

    const spec = manifest.spec;
    const batchGate = transportAirdrop.canAcceptAirdrop({
      items: list,
      slug: list[0].slug,
      iconKind: list[0].iconKind,
      deployCategory: list[0].deployCategory,
      preferredTier: spec.tier,
      count: manifest.count,
      allowMerge: false,
    });
    if (!batchGate.ok) {
      transportAirdrop.recordBusyRejection?.();
      pushHudToast(
        batchGate.reason || `空运走廊繁忙（${MAX_CONCURRENT_AIRDROP_FLIGHTS}/${MAX_CONCURRENT_AIRDROP_FLIGHTS} 架投送中）`,
        '待在途运输机完成投送进入离场折返后即刻释放名额',
        'var(--ui-state-warn)',
      );
      return { ok: false, blocked: true, reason: batchGate.reason, reasonCode: batchGate.reasonCode };
    }

    const resolvedFacingYaw = Number.isFinite(customYaw)
      ? customYaw
      : (hasCustomYaw && Number.isFinite(yaw) ? yaw : null);
    const mapBounds = physicsEngine?.b3Manifest?.bounds || b1Manifest.bounds;
    const hasExplicit = Boolean(worldPos && Number.isFinite(worldPos.x) && Number.isFinite(worldPos.z));
    const primaryUnit = combatSystem.heroUnits.find(u => u.id === combatSystem.selectedUnitId) || combatSystem.heroUnits[0];
    const baseX = hasExplicit ? worldPos.x : (Number.isFinite(state.center?.x) ? state.center.x : (primaryUnit?.node?.position?.x ?? -20));
    const baseZ = hasExplicit ? worldPos.z : (Number.isFinite(state.center?.z) ? state.center.z : (primaryUnit?.node?.position?.z ?? 85));

    const isFixedWingDrop = (spec.deliveryMode || AIRDROP_DELIVERY_MODES.PARACHUTE) === AIRDROP_DELIVERY_MODES.PARACHUTE;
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

    const offsets = computeCorridorDropOffsets(list.length, manifest.spacingM);
    const plannedPts = [];
    const minBatchSep = Math.min(14, Math.max(10, manifest.spacingM * 0.65));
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

    const spawnCount = Math.min(list.length, plannedPts.length);
    if (shouldEnforceEconomy() && combatSystem?.getEconomyRunner?.()) {
      const spendRes = combatSystem.getEconomyRunner().trySpendForDeployment({
        items: list.slice(0, spawnCount).map(it => ({ ...it, cost: resolveUnitDeployCost(it) })),
        tier: spec.tier,
        deliveryMode: spec.deliveryMode,
      });
      if (!spendRes.ok) {
        pulseTopbarEconomyShortage();
        pushHudToast('增援点数不足', spendRes.reason || '无法支付混编空运费用', 'var(--ui-state-danger)');
        return { ok: false, blocked: true, reasonCode: spendRes.reasonCode, reason: spendRes.reason };
      }
    }

    const spawnedResults = [];
    const batchItems = [];
    for (let i = 0; i < spawnCount; i += 1) {
      const item = list[i];
      const pt = plannedPts[i];
      const r = await combatSystem.deployVehicle(item.slug, pt, {
        autoSelect: i === 0,
        loadRealGlb: !fastColdStartOnly,
        deferRealGlbMs: deferGlbMs + i * 85,
        centerHint: state.center,
        inboundMode: 'airdrop',
        facingYaw: resolvedFacingYaw ?? corridorInbound.entryYaw,
        inboundInfo: corridorInbound,
        skipSafeSpotSearch: true,
      });
      if (!r?.ok) {
        if (spawnedResults.length === 0) {
          pushHudToast('载具部署未执行', r?.reason || '当前编制已满', 'var(--ui-state-danger)');
          if (state.deployOpen) patchDeployCardsQuotaInPlace();
          else syncDeployQuotaBadge();
          return r;
        }
        continue;
      }
      const uRefSpawn = combatSystem.heroUnits.find(u => u.id === r.unitId);
      if (uRefSpawn) uRefSpawn.deployCost = resolveUnitDeployCost(item);
      spawnedResults.push(r);
      batchItems.push({
        unitId: r.unitId,
        slug: r.slug,
        iconKind: r.iconKind || item.iconKind,
        deployCategory: r.deployCategory || item.deployCategory,
        targetPos: {
          x: r.inbound?.targetX ?? pt.x,
          y: r.inbound?.targetY ?? (support.heightAt(pt.x, pt.z) || 0),
          z: r.inbound?.targetZ ?? pt.z,
        },
        facingYaw: r.inbound?.facingYaw ?? resolvedFacingYaw ?? corridorInbound.entryYaw,
      });
    }

    if (!spawnedResults.length) {
      pushHudToast('载具部署未执行', '编制不足或落点受阻', 'var(--ui-state-danger)');
      return { ok: false, reason: '编制不足或落点受阻' };
    }

    const batchJob = transportAirdrop.scheduleAirdropBatch({
      items: batchItems,
      preferredTier: spec.tier,
      beaconPreset,
      customYaw: resolvedFacingYaw,
      inboundInfo: batchItems.length > 1 ? corridorInbound : null,
      nowSec: rt.v.globalSimNowSec,
    });
    if (batchJob?.ok) {
      const dropRemainByUnit = new Map((batchJob.drops || []).map(d => [d.unitId, d.remainSec]));
      for (const r of spawnedResults) {
        const uRef = combatSystem.heroUnits.find(u => u.id === r.unitId);
        if (uRef?.deployInbound) {
          uRef.deployInbound.aircraftLabel = batchJob.aircraftLabel;
          const rem = dropRemainByUnit.get(r.unitId);
          if (Number.isFinite(rem)) {
            uRef.deployInbound.etaSec = rem;
            uRef.deployInbound.remainSec = rem;
          }
        }
      }
    }
    minimapEngine.triggerDropZonePing(
      batchItems.map(it => ({ x: it.targetPos.x, z: it.targetPos.z })),
      '#38e5c0',
      2500,
    );

    const nameCounts = new Map();
    for (const r of spawnedResults) {
      const recMatch = rt.v.deployCatalogCache.find(it => it.slug === r.slug);
      const rawNm = recMatch?.name || r.shortName || r.name || r.slug;
      const nm = String(rawNm).replace(/\s*#\d+$/, '').trim() || rawNm;
      nameCounts.set(nm, (nameCounts.get(nm) || 0) + 1);
    }
    const cargoSummary = [...nameCounts.entries()]
      .map(([nm, cnt]) => (cnt > 1 ? `${nm} ×${cnt}` : nm))
      .join(' + ');
    const posTxt = `(${Math.round(baseX)}, ${Math.round(baseZ)})`;
    const actionVerb = resolveDeliveryActionVerb(spec);
    pushHudToast(
      `已呼叫 ${batchJob?.aircraftLabel || manifest.label}${manifest.isMixed ? ' 混编' : ''} ×${spawnedResults.length} ${actionVerb}`,
      `${cargoSummary} · ${batchJob?.edgeLabel || corridorInbound.edgeLabel}航线 ~${Math.max(1, Math.round(batchJob?.etaSec ?? corridorInbound.etaSec ?? 20))}s ${posTxt}`,
      'var(--ui-ch-ground)',
    );

    rt.v.deployBatchCount = 1;
    clearDeployCargo();
    if (worldPos) {
      state.deployPickReturnTable = false;
      if (state.deployOpen) {
        syncDeployQuotaBadge();
        setDeployDrawerOpen(false);
      } else {
        syncDeployQuotaBadge();
        syncDeployLayoutMode();
      }
    } else if (state.deployOpen) {
      patchDeployCardsQuotaInPlace();
    } else {
      syncDeployQuotaBadge();
    }
    if (!fromHeavyDeal) {
      const firstRec = rt.v.deployCatalogCache.find(it => it.slug === list[0].slug);
      const prof = resolveCardWeightProfile(firstRec || { channel: 'ground', iconKind: spawnedResults[0].iconKind });
      heavyCardAnim.playCardSfx('slam', prof);
      heavyCardAnim.triggerDockRecoil(prof);
    }
    return {
      ...spawnedResults[0],
      ok: true,
      count: spawnedResults.length,
      isMixed: manifest.isMixed,
      unitIds: spawnedResults.map(r => r.unitId),
      airdropJob: batchJob,
      batchResults: spawnedResults,
    };
  }

  function enterDeployCargoPickFlow(items, preferredTier = null) {
    if (!rt.v.interaction) return null;
    const list = Array.isArray(items) ? items.filter(it => it && it.slug) : [];
    if (!list.length) return null;
    rt.v.deployHoverSlug = null;
    const fromTable = Boolean(state.deployOpen) && document.body.dataset.inputMode !== 'gamepad';
    state.deployPickReturnTable = fromTable;
    rt.v.activePickCargoItems = list.map(it => ({ ...it }));
    if (preferredTier) rt.v.deployCargoPreferredTier = normalizeDeliveryTier(preferredTier);
    rt.v.deployBatchCount = list.length;
    setDeployInspectSlug(null, { toggle: false, instant: true });
    rt.v.interaction.enterDeployMode(list[0].slug);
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
    return 'deploy';
  }

  rt.fn.bindUpperCardSpringDrag = bindUpperCardSpringDrag;
  rt.fn.cycleDeployCategory = cycleDeployCategory;
  rt.fn.cycleSelectedRoe = cycleSelectedRoe;
  rt.fn.deployCargoManifestFlow = deployCargoManifestFlow;
  rt.fn.ensureBottomDeckRecallDragBound = ensureBottomDeckRecallDragBound;
  rt.fn.enterDeployCargoPickFlow = enterDeployCargoPickFlow;
  rt.fn.runHeavyRecallFlow = runHeavyRecallFlow;
  rt.fn.setDeployDrawerOpen = setDeployDrawerOpen;

  return {
    mount() {
    },
  };
}
