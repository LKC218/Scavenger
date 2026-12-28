import { COMMAND_KEYS } from '../../交互系统/契约与仲裁.mjs';
// 底部兵牌卡坞分组、发牌滑轨与布局适应（SCAV-119 拆解自 预览入口.html）
import { createHudIconSvg } from '/ui/图标与标绘.mjs';
import { createVehiclePortraitEl } from '/ui/交互控件.mjs';
import { FIXED_WING_FLIGHT_STATE_LABELS } from '/src/程序化地图/固定翼调试模式.mjs';
import {
  filterDeckUnits,
  aggregateDeckUnitsBySlug,
} from '/src/程序化地图/战术小地图.mjs';
export function registerBattleDeckModule(rt) {
  const {
    combatSystem,
    deployRailEl,
    fixedWingBase,
    host,
    hudGridEl,
    isAirLabMode,
    recentlyArrivedUntilMs,
    state,
  } = rt;
  const createCardEyeButton = (...args) => rt.fn.createCardEyeButton(...args);
  const createGamepadFocalPanelEl = (...args) => rt.fn.createGamepadFocalPanelEl(...args);
  const ensureBottomDeckRecallDragBound = (...args) => rt.fn.ensureBottomDeckRecallDragBound(...args);
  const ensureDeckHoverController = (...args) => rt.fn.ensureDeckHoverController(...args);
  const getActiveHeroUnits = (...args) => rt.fn.getActiveHeroUnits(...args);
  const getControlGroupsSnapshot = (...args) => rt.fn.getControlGroupsSnapshot(...args);
  const getPrimaryActiveUnit = (...args) => rt.fn.getPrimaryActiveUnit(...args);
  const pickNextGroupEyeUnit = (...args) => rt.fn.pickNextGroupEyeUnit(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const renderDeckPopover = (...args) => rt.fn.renderDeckPopover(...args);
  const rescuePipFrameToHome = (...args) => rt.fn.rescuePipFrameToHome(...args);
  const resolveDeckCardDisplayName = (...args) => rt.fn.resolveDeckCardDisplayName(...args);
  const runHeavyRecallFlow = (...args) => rt.fn.runHeavyRecallFlow(...args);
  const setDeployDrawerOpen = (...args) => rt.fn.setDeployDrawerOpen(...args);
  const syncCombatHud = (...args) => rt.fn.syncCombatHud(...args);
  const syncGamepadFocalPipDock = (...args) => rt.fn.syncGamepadFocalPipDock(...args);


  function selectHeroUnit(unitId, {focusCam = false} = {}) {
    const target = getActiveHeroUnits().find(u => u.id === unitId);
    if (!target) return;
    if (target.deployInbound?.locked) {
      if (focusCam) {
        if (rt.fn.lockTransportByUnitId?.(target.id)) return;
        if (rt.v.interaction?.setView && Number.isFinite(target.deployInbound.targetX) && Number.isFinite(target.deployInbound.targetZ)) {
          rt.v.interaction.setView({
            focus: { x: target.deployInbound.targetX, z: target.deployInbound.targetZ },
            span: state.span,
            yaw: state.angle,
            immediate: false,
          });
          return;
        }
      }
      const remS = Math.max(1, Math.ceil(Number(target.deployInbound.remainSec) || 0));
      pushHudToast(
        `${target.shortName || target.name} ${target.deployInbound.aircraftLabel || '运输机'}空投中`,
        `预计 ${remS}s 后着陆 · 双击卡片或点右上 👁 锁定追踪运输机`,
        `var(--ui-ch-${target.channel || 'ground'})`,
      );
      return;
    }
    if (rt.v.interaction) {
      const curFilter = rt.v.interaction.getState().channelFilter;
      if (curFilter !== 'all' && curFilter !== target.channel && !(curFilter === 'air' && target.role !== 'ground')) {
        rt.v.interaction.setChannelFilter('all');
      }
      rt.v.interaction.setSelection([target.id]);
      if (focusCam) {
        if (rt.v.interaction.getState().followModeActive) {
          rt.v.interaction.resetFollowOffset?.();
        } else {
          rt.v.interaction.focusSelection();
        }
      }
    } else {
      combatSystem.setSelection([target.id], target.id);
    }
    syncCombatHud();
  }

  function renderDeployTriggerContent(btn, isOpen) {
    if (!btn) return;
    const dot = document.createElement('span');
    dot.className = 'ui-deploy-trigger-dot';
    dot.setAttribute('aria-hidden', 'true');
    if (isOpen) {
      dot.textContent = '−';
    } else {
      dot.append(createHudIconSvg('airdrop', { size: 17 }));
    }
    const lbl = document.createElement('span');
    lbl.className = 'ui-deploy-trigger-label';
    lbl.textContent = isOpen ? '收起增援面板' : '呼叫增援';
    const kbd = document.createElement('span');
    kbd.className = 'ui-deploy-trigger-kbd';
    kbd.textContent = 'B';
    btn.replaceChildren(dot, lbl, kbd);
  }

  function renderDeployRail() {
    if (!deployRailEl) return;
    const quota = combatSystem.getDeployQuotaSummary();
    let btn = document.getElementById('btn-deploy-trigger');
    const isOpen = Boolean(state.deployOpen);
    if (!btn || btn.parentElement !== deployRailEl) {
      deployRailEl.replaceChildren();
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'btn-deploy-trigger';
      btn.className = 'ui-deploy-trigger';
      btn.addEventListener('click', () => {
        setDeployDrawerOpen(!state.deployOpen);
      });
      deployRailEl.append(btn);
    }
    const prevOpen = btn.dataset.triggerOpen === (isOpen ? '1' : '0');
    btn.classList.toggle('is-open', isOpen);
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    btn.title = isOpen
      ? '收起增援面板 [B]'
      : `展开增援面板 [B]（当前在场 ${quota.totalCount}/${quota.maxTotal}）`;
    if (!prevOpen || !btn.querySelector('.ui-deploy-trigger-dot')) {
      btn.dataset.triggerOpen = isOpen ? '1' : '0';
      renderDeployTriggerContent(btn, isOpen);
    }
  }

  function setDeckExpanded(flag, { forceView = null } = {}) {
    const next = Boolean(flag);
    state.deckExpanded = next;
    state.openPopoverKey = null;
    if (forceView) {
      state.deckExpandView = forceView;
    } else {
      // 工程师确认：展开时默认进入「单车全展」多行矩阵，收起时切回低矮单排「同型聚合」
      state.deckExpandView = state.deckExpanded ? 'single' : 'group';
    }
    renderDeckPopover();
    renderCardDeck();
  }
  function syncDeckOverflowHints() {
    const deckEl = document.getElementById('hud-card-deck');
    const gridEl = document.getElementById('hud-cards-grid');
    if (!deckEl || !gridEl) return;
    if (state.deckExpanded) {
      gridEl.classList.remove('has-scroll-left', 'has-scroll-right');
      deckEl.classList.add('is-no-overflow');
      return;
    }
    const isGamepad = document.body.dataset.inputMode === 'gamepad';
    const isDeployTable = Boolean(hudGridEl?.classList.contains('is-deploy-table'));
    const overflowPx = gridEl.scrollWidth - gridEl.clientWidth;
    const hasOverflow = overflowPx > 2;
    if (!isGamepad && !isDeployTable && deckEl.dataset.needsScrollWings !== undefined) {
      deckEl.classList.toggle('is-no-overflow', deckEl.dataset.needsScrollWings !== '1');
    } else {
      deckEl.classList.toggle('is-no-overflow', !hasOverflow);
    }
    if (!hasOverflow) {
      gridEl.classList.remove('has-scroll-left', 'has-scroll-right');
      return;
    }
    gridEl.classList.toggle('has-scroll-left', gridEl.scrollLeft > 2);
    gridEl.classList.toggle('has-scroll-right', gridEl.scrollLeft < overflowPx - 2);
  }

  function measureDeckTabsNaturalWidth(deckEl, deckChromeX) {
    const tabsEl = deckEl.querySelector('.scv-deck-tabs');
    if (!tabsEl) return 260;
    const tabsCs = window.getComputedStyle(tabsEl);
    const tabsGap = parseFloat(tabsCs.columnGap || tabsCs.gap) || 8;
    let total = 0;
    let visibleGrps = 0;
    for (const grp of tabsEl.children) {
      const gcs = window.getComputedStyle(grp);
      if (gcs.display === 'none' || gcs.visibility === 'hidden') continue;
      let grpW = 0;
      let visibleBtns = 0;
      const grpGap = parseFloat(gcs.columnGap || gcs.gap) || 3;
      for (const child of grp.children) {
        const ccs = window.getComputedStyle(child);
        if (ccs.display === 'none' || ccs.visibility === 'hidden') continue;
        const cw = child.offsetWidth || child.scrollWidth || 0;
        if (cw > 0) {
          grpW += cw;
          visibleBtns += 1;
        }
      }
      if (visibleBtns > 1) grpW += (visibleBtns - 1) * grpGap;
      if (grpW > 0) {
        total += grpW;
        visibleGrps += 1;
      }
    }
    if (visibleGrps > 1) total += (visibleGrps - 1) * tabsGap;
    return Math.max(248, Math.ceil(total + deckChromeX + 4));
  }

  const KBM_CARD_WIDTH_TIERS = Object.freeze({
    compact: Object.freeze({ ideal: 72, min: 62 }),
    lg: Object.freeze({ ideal: 84, min: 68 }),
    xl: Object.freeze({ ideal: 96, min: 78 }),
  });

  function syncDeckGeometryAndWidth(itemCount) {
    const deckEl = document.getElementById('hud-card-deck');
    const slotEl = document.getElementById('hud-deck-slot');
    const gridEl = document.getElementById('hud-cards-grid');
    if (!deckEl || !slotEl) return;

    const prevW = deckEl.getBoundingClientRect().width;
    if (state.deckExpanded) {
      const expandH = Math.min(410, Math.max(264, (host.clientHeight || 720) - 220));
      deckEl.style.height = `${Math.round(expandH)}px`;
    } else {
      deckEl.style.height = '';
    }

    const maxMidW = Math.max(244, Math.floor(slotEl.clientWidth || 680));
    const isGamepad = document.body.dataset.inputMode === 'gamepad';
    let targetW;
    if (state.deckExpanded) {
      delete deckEl.dataset.needsScrollWings;
      deckEl.style.removeProperty('--scv-card-w');
      targetW = maxMidW;
    } else {
      const deckCs = window.getComputedStyle(deckEl);
      const deckChromeX =
        (parseFloat(deckCs.paddingLeft) || 0)
        + (parseFloat(deckCs.paddingRight) || 0)
        + (parseFloat(deckCs.borderLeftWidth) || 0)
        + (parseFloat(deckCs.borderRightWidth) || 0);

      const rowEl = deckEl.querySelector('.scv-gp-deck-row');
      let wingsChromeX = 0;
      let rowElGap = 5;
      if (rowEl) {
        const rowCs = window.getComputedStyle(rowEl);
        rowElGap = parseFloat(rowCs.columnGap || rowCs.gap) || 5;
        let visibleCaps = 0;
        for (const cap of rowEl.querySelectorAll('.scv-gp-wing-cap')) {
          const capCs = window.getComputedStyle(cap);
          if (capCs.display === 'none' || capCs.visibility === 'hidden') continue;
          const capW = cap.offsetWidth || parseFloat(capCs.minWidth) || 24;
          if (capW > 0) {
            wingsChromeX += capW;
            visibleCaps += 1;
          }
        }
        if (visibleCaps > 0) {
          wingsChromeX += visibleCaps * rowElGap;
        }
      }

      const uiSize = host.dataset.uiSize || 'lg';
      const isCompact = uiSize === 'compact';
      const isXl = uiSize === 'xl';
      let effectiveWingsX = wingsChromeX;
      let cardsTrackW = 0;
      if (gridEl) {
        const gridCs = window.getComputedStyle(gridEl);
        const gridGap = parseFloat(gridCs.columnGap || gridCs.gap) || (isCompact ? 4 : (isXl ? 6 : 5));
        const gridPadX = (parseFloat(gridCs.paddingLeft) || 0) + (parseFloat(gridCs.paddingRight) || 0);
        const liveCards = [...gridEl.querySelectorAll('.scv-unit-card:not(.is-leaving)')];
        const liveCount = liveCards.length > 0 ? liveCards.length : Math.max(0, Number(itemCount) || 0);

        if (!isGamepad) {
          const tier = KBM_CARD_WIDTH_TIERS[uiSize] || KBM_CARD_WIDTH_TIERS.lg;
          const capBaseW = isCompact ? 22 : (isXl ? 28 : 26);
          const potentialWingsX = capBaseW * 2 + rowElGap * 2;
          const minTrackNoWings = liveCount > 0 ? (liveCount * tier.min + Math.max(0, liveCount - 1) * gridGap + gridPadX) : 0;
          const needsScrollWings = liveCount > 0 && (deckChromeX + minTrackNoWings + 4 > maxMidW);
          deckEl.dataset.needsScrollWings = needsScrollWings ? '1' : '0';
          deckEl.classList.toggle('is-no-overflow', !needsScrollWings);
          effectiveWingsX = needsScrollWings ? (wingsChromeX > 0 ? wingsChromeX : potentialWingsX) : 0;
          if (liveCount > 0) {
            const availForCards = Math.max(
              tier.min,
              maxMidW - deckChromeX - effectiveWingsX - gridPadX - Math.max(0, liveCount - 1) * gridGap - 4
            );
            const resolvedCardW = Math.max(tier.min, Math.min(tier.ideal, Math.floor(availForCards / liveCount)));
            deckEl.style.setProperty('--scv-card-w', `${resolvedCardW}px`);
            cardsTrackW = liveCount * resolvedCardW + Math.max(0, liveCount - 1) * gridGap + gridPadX;
          } else {
            deckEl.style.removeProperty('--scv-card-w');
          }
        } else {
          delete deckEl.dataset.needsScrollWings;
          deckEl.style.removeProperty('--scv-card-w');
          if (liveCards.length > 0) {
            let sumCardW = 0;
            for (const c of liveCards) {
              const cCs = window.getComputedStyle(c);
              const cw = c.offsetWidth || parseFloat(cCs.flexBasis) || parseFloat(cCs.minWidth) || 58;
              sumCardW += cw;
            }
            cardsTrackW = sumCardW + Math.max(0, liveCards.length - 1) * gridGap + gridPadX;
          } else if (itemCount > 0) {
            const fallbackCardW = isCompact ? 52 : (isXl ? 64 : 58);
            cardsTrackW = itemCount * fallbackCardW + Math.max(0, itemCount - 1) * gridGap + gridPadX;
          }
        }
      } else {
        delete deckEl.dataset.needsScrollWings;
        deckEl.style.removeProperty('--scv-card-w');
      }

      const tabsMinW = measureDeckTabsNaturalWidth(deckEl, deckChromeX);
      const cardsTotalW = cardsTrackW > 0 ? Math.ceil(deckChromeX + effectiveWingsX + cardsTrackW + 2) : tabsMinW;
      const idealW = Math.max(tabsMinW, cardsTotalW);
      targetW = Math.min(maxMidW, idealW);
    }

    const roundedTarget = Math.round(targetW);
    const nextWidthCss = `${roundedTarget}px`;
    if (deckEl.style.width !== nextWidthCss) {
      if (prevW > 40 && Math.abs(prevW - roundedTarget) > 1.5) {
        deckEl.style.width = `${Math.round(prevW)}px`;
        void deckEl.offsetWidth;
      }
      deckEl.style.width = nextWidthCss;
    }
    syncDeckOverflowHints();
  }

  // 编号对应交互适配器的实际数字槽。过滤目录不会改变快捷键，合并卡片不冒充单一槽位。
  let slotSignature = null;
  function syncFieldSlots(grid, reconciled) {
    if (!document.documentElement.dataset.fieldHud || !rt.v.interaction?.adapter) return;
    const units = rt.v.interaction.adapter.getUnits().slice(0,6);
    const signature = units.map(unit => unit.id).join('|');
    if (!reconciled && signature === slotSignature) return;
    slotSignature = signature;
    const keys = new Map(units.map((unit,i) => [unit.id,String(i+1)]));
    for (const unit of combatSystem.heroUnits) {
      if (!unit.labelEl) continue;
      const key = keys.get(unit.id);
      if (key) unit.labelEl.dataset.fieldSlot = key;
      else delete unit.labelEl.dataset.fieldSlot;
    }
    for (const card of grid.querySelectorAll('.scv-unit-card')) {
      const key = keys.get(card.dataset.unitId || card.dataset.primaryUnitId);
      if (key && card.dataset.groupCount === '1') card.dataset.fieldSlot = key;
      else delete card.dataset.fieldSlot;
    }
  }
  function renderCardDeck({ metricsOnly = false } = {}) {
    const deckEl = document.getElementById('hud-card-deck');
    const gridEl = document.getElementById('hud-cards-grid');
    const expandBtn = document.getElementById('btn-deck-expand');
    const expandBar = document.getElementById('deck-expand-bar');
    if (!deckEl || !gridEl) return;
    ensureDeckHoverController();
    ensureBottomDeckRecallDragBound();

    if (!rt.v.deckWheelBound) {
      rt.v.deckWheelBound = true;
      const onDeckWheel = e => {
        if (state.deckExpanded || e.target?.closest?.('.scv-deck-popover')) return;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (delta !== 0) {
          e.preventDefault();
          e.stopPropagation();
          gridEl.scrollLeft += delta * 1.15;
        }
      };
      deckEl.addEventListener('wheel', onDeckWheel, { passive: false });
      gridEl.addEventListener('scroll', () => syncDeckOverflowHints(), { passive: true });
      deckEl.addEventListener('transitionend', (ev) => {
        if (ev.target === deckEl && ev.propertyName === 'width') {
          syncDeckOverflowHints();
        }
      });
      if (typeof ResizeObserver !== 'undefined') {
        const slotEl = document.getElementById('hud-deck-slot');
        if (slotEl) {
          const ro = new ResizeObserver(() => {
            const curCnt = (state.deckExpanded && state.deckExpandView === 'single')
              ? rt.v.lastDeckSingleUnits.length
              : rt.v.lastDeckGroups.length;
            syncDeckGeometryAndWidth(curCnt);
          });
          ro.observe(slotEl);
        }
      }
    }

    deckEl.classList.toggle('is-expanded', Boolean(state.deckExpanded));
    if (expandBtn) {
      expandBtn.classList.toggle('active', Boolean(state.deckExpanded));
      expandBtn.textContent = state.deckExpanded ? '收起 ▾' : '展开 ▴';
    }
    if (expandBar) expandBar.hidden = !state.deckExpanded;
    for (const vb of document.querySelectorAll('.scv-view-seg-btn')) {
      vb.classList.toggle('active', vb.dataset.expandView === state.deckExpandView);
    }

    const cgMap = getControlGroupsSnapshot();
    const unitCgSlotMap = new Map();
    for (let slot = 1; slot <= COMMAND_KEYS.groups; slot += 1) {
      const slotKey = String(slot);
      const ids = cgMap?.[slotKey] || [];
      for (const uid of ids) {
        if (!unitCgSlotMap.has(uid)) unitCgSlotMap.set(uid, slotKey);
      }
    }
    const primaryActive = getPrimaryActiveUnit();
    const primaryActiveId = primaryActive?.id || '';
    const heroes = getActiveHeroUnits();
    const filterTabsEl = document.getElementById('deck-filter-tabs');
    if (filterTabsEl) {
      const allTab = filterTabsEl.querySelector('[data-deck-tab="all"]');
      if (allTab) allTab.textContent = `全军 (${heroes.length})`;
      for (const btn of filterTabsEl.querySelectorAll('[data-deck-tab]')) {
        btn.classList.toggle('active', btn.dataset.deckTab === state.deckTab);
      }
    }

    const useSingleView = Boolean(state.deckExpanded && state.deckExpandView === 'single');
    const groups = aggregateDeckUnitsBySlug(heroes, {
      filterTab: state.deckTab,
      controlGroups: cgMap,
      selectedIds: combatSystem.selectedIds,
    });
    rt.v.lastDeckGroups = groups;

    const singleUnits = filterDeckUnits(heroes, {
      filterTab: state.deckTab,
      controlGroups: cgMap,
    });
    rt.v.lastDeckSingleUnits = singleUnits;

    const iState = rt.v.interaction?.getState?.();
    const followActive = Boolean(iState?.followModeActive || iState?.followUnitId);

    const deckViewKey = `${useSingleView ? 'single' : 'group'}::${state.deckTab}`;
    const structSig = useSingleView
      ? `single::${state.deckTab}::${singleUnits.map(u => `${u.id}:${u.shortName}`).join('|')}`
      : `group::${state.deckTab}::${groups.map(g => `${g.key}:${g.name}`).join('|')}`;
    const viewChanged = gridEl.dataset.deckViewKey !== deckViewKey;
    const needReconcile = viewChanged || gridEl.dataset.deckSig !== structSig;

    const formatFuelClock = (sec) => {
      const s = Math.max(0, Math.round(Number(sec) || 0));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${m}:${String(r).padStart(2, '0')}`;
    };

    const computeUnitBarMetric = (u) => {
      if (u?.role === 'fixed_wing' && u.fixedWingController === fixedWingBase) {
        const ft = u.fuelTelemetry || fixedWingBase.getUnitTelemetry(u);
        const pct = Math.max(0, Math.min(100, Math.round(ft?.fuelPct ?? 100)));
        const bingoState = ft?.bingoState || 'nominal';
        const isBingo = bingoState === 'bingo' || bingoState === 'rtb_bingo';
        const isLow = bingoState === 'low';
        const bingoThresholdPct = Math.max(5, Math.min(95, Number(ft?.bingoThresholdPct) || 14));
        return {
          isFuel: true,
          pct,
          bingoThresholdPct,
          bingoState,
          isLow,
          isBingo,
          color: isBingo ? 'var(--ui-state-danger)' : (isLow ? 'var(--ui-state-warn)' : 'var(--ui-ch-plane)'),
        };
      }
      const maxHp = Number.isFinite(u?.maxHp) && u.maxHp > 0 ? u.maxHp : 100;
      const curHp = Number.isFinite(u?.hp) ? u.hp : maxHp;
      const pct = Math.max(0, Math.min(100, Math.round((curHp / maxHp) * 100)));
      return {
        isFuel: false,
        pct,
        bingoThresholdPct: null,
        bingoState: 'nominal',
        isLow: false,
        isBingo: false,
        color: pct < 25 ? 'var(--ui-state-danger)' : `var(--ui-ch-${u.channel})`,
      };
    };

    const computeUnitAmmoPct = (u) => {
      if (!u || u.role !== 'fixed_wing' || u.fixedWingController !== fixedWingBase) return null;
      const ws = fixedWingBase.getWeaponsTelemetry(u).filter(w => w.maxAmmo > 0);
      if (!ws.length) return null;
      let ratioSum = 0;
      for (const w of ws) ratioSum += Math.max(0, Math.min(1, w.ammo / w.maxAmmo));
      return Math.round((ratioSum / ws.length) * 100);
    };

    const isUnitRtb = (u) => Boolean(
      u && u.role === 'fixed_wing' && u.fixedWingController === fixedWingBase
      && fixedWingBase.getUnitTelemetry(u)?.flightState === 'rtb'
    );
    const isUnitWinchester = (u) => Boolean(
      u && u.role === 'fixed_wing' && u.fixedWingController === fixedWingBase
      && ['winchester', 'rtb_winchester'].includes(u.fuelTelemetry?.winchesterState || fixedWingBase.getUnitTelemetry(u)?.winchesterState)
    );
    const isGroupRtb = (g) => Boolean(g?.units?.length && g.units.some(isUnitRtb));
    const isGroupWinchester = (g) => Boolean(g?.units?.length && g.units.every(isUnitWinchester));

    const createEmptyDeckEl = () => {
      const empty = document.createElement('div');
      empty.className = 'scv-deck-empty';
      if (state.deckTab.startsWith('cg')) {
        empty.textContent = `该编组为空。选中单位后按 ${COMMAND_KEYS.save}+1–${COMMAND_KEYS.groups} 保存`;
      } else if (isAirLabMode) {
        empty.textContent = '战机已撤离战区（点击右下【重新进场】或调试台【进场】呼回）';
      } else {
        empty.textContent = '当前分类暂无在场载具（按 B 打开增援面板）';
      }
      return empty;
    };

    const nowInboundCheckMs = performance.now();
    for (const [arrId, untilMs] of recentlyArrivedUntilMs.entries()) {
      if (untilMs <= nowInboundCheckMs) recentlyArrivedUntilMs.delete(arrId);
    }

    const resolveUnitInboundBadge = (u) => {
      const ib = u?.deployInbound;
      if (!ib) return null;
      const sec = Math.max(0, Math.ceil(Number(ib.remainSec) || 0));
      if (ib.kind === 'airdrop') {
        const ac = ib.aircraftLabel || 'C-17';
        const isRetroPhase = ib.phase === 'retro';
        const isDropPhase = ib.phase === 'descending' || ib.phase === 'drogue' || ib.phase === 'inflate' || ib.phase === 'descent' || ib.phase === 'canopy' || ib.phase === 'chute' || isRetroPhase;
        const rawText = isRetroPhase ? '反推着陆' : (isDropPhase ? (sec > 0 ? `伞降 ${sec}s` : '即将着陆') : `${ac} ${Math.max(1, sec)}s`);
        const lockPrefix = rt.fn.isUnitTransportLocked?.(u.id) ? '跟随·' : '';
        return {
          inbound: true,
          locked: Boolean(ib.locked),
          text: `${lockPrefix}${rawText}`,
        };
      }
      if (ib.kind === 'heli_edge') {
        return { inbound: true, locked: false, text: sec > 0 ? `进场 ${sec}s` : '即将悬停' };
      }
      if (ib.kind === 'fixed_wing_edge') {
        return { inbound: true, locked: false, text: sec > 0 ? `切入 ${sec}s` : '切入盘旋' };
      }
      return null;
    };

    const resolveGroupInboundBadge = (g) => {
      const units = g?.units || [];
      let best = null;
      let allLocked = units.length > 0;
      let anyArrived = false;
      for (const u of units) {
        if (!u.deployInbound?.locked) allLocked = false;
        if ((recentlyArrivedUntilMs.get(u.id) || 0) > nowInboundCheckMs) anyArrived = true;
        const b = resolveUnitInboundBadge(u);
        if (b && !best) best = b;
      }
      return {
        inbound: Boolean(best),
        locked: Boolean(best && allLocked),
        justArrived: !best && anyArrived,
        text: best ? best.text : '',
      };
    };

    const createSingleCardEl = (u) => {
      const isSel = combatSystem.selectedIds.has(u.id);
      const isFollow = followActive && combatSystem.selectedUnitId === u.id;
      const remWp = Math.max(0, (u.waypoints?.length || 0) - (u.wpIndex || 0));
      const fwSt = u.role === 'fixed_wing' ? (rt.uav.badge(u) || FIXED_WING_FLIGHT_STATE_LABELS[u.flightAttitude?.flightState] || '盘旋') : null;
      const ibInfo = resolveUnitInboundBadge(u);
      const justArrived = !ibInfo && (recentlyArrivedUntilMs.get(u.id) || 0) > nowInboundCheckMs;
      const trLocked = Boolean(rt.fn.isUnitTransportLocked?.(u.id));
      const stateTxt = ibInfo
        ? (trLocked ? '跟随' : (u.deployInbound?.kind === 'airdrop' ? '空投' : '进场'))
        : (isFollow ? '跟随' : (fwSt || (remWp > 0 ? '机动' : '待命')));
      const stateCls = trLocked ? 'follow' : (ibInfo ? 'moving' : (isFollow ? 'follow' : (remWp > 0 ? 'moving' : '')));
      const barM = computeUnitBarMetric(u);
      const ammoPct = computeUnitAmmoPct(u);
      const rtbOn = isUnitRtb(u);
      const winOn = isUnitWinchester(u);
      const dispName = resolveDeckCardDisplayName(u.slug, u.shortName || u.name);

      const card = document.createElement('div');
      card.className = `ui-banner-card scv-unit-card${isSel ? ' active' : ''}${rtbOn ? ' is-rtb' : ''}${winOn ? ' is-winchester' : ''}${barM.isLow ? ' is-fuel-low' : ''}${barM.isBingo ? ' is-fuel-bingo' : ''}${ibInfo ? ' is-inbound' : ''}${ibInfo?.locked ? ' is-inbound-locked' : ''}${trLocked ? ' is-transport-locked' : ''}${justArrived ? ' is-just-arrived' : ''}`;
      card.dataset.cardKey = u.id;
      card.dataset.unitId = u.id;
      card.dataset.slug = u.slug || '';
      card.dataset.channel = u.channel;
      card.dataset.groupCount = '1';
      card.dataset.hasPrimary = u.id === primaryActiveId ? '1' : '0';
      card.tabIndex = 0;
      card.setAttribute('aria-label', `${u.fullModelName || dispName} · 单击选中不跳镜 · Shift连选 / Ctrl多选 · 点眼睛定位视野`);

      const cgBadge = document.createElement('span');
      cgBadge.className = 'ui-card-cg-badge';
      const cgSlot = unitCgSlotMap.get(u.id) || '';
      cgBadge.textContent = cgSlot;
      cgBadge.hidden = !cgSlot;

      const bars = document.createElement('div');
      bars.className = 'scv-card-bars';
      const hpTrack = document.createElement('div');
      hpTrack.className = 'scv-card-hp-track';
      const hpFill = document.createElement('div');
      hpFill.className = 'scv-card-hp-fill';
      hpFill.style.width = `${barM.pct}%`;
      hpFill.style.background = barM.color;
      const bingoTick = document.createElement('div');
      bingoTick.className = 'scv-fuel-bingo-tick';
      bingoTick.hidden = barM.bingoThresholdPct === null;
      if (barM.bingoThresholdPct !== null) bingoTick.style.left = `${barM.bingoThresholdPct}%`;
      hpTrack.append(hpFill, bingoTick);
      bars.append(hpTrack);

      if (ammoPct !== null) {
        const ammoTrack = document.createElement('div');
        ammoTrack.className = 'scv-card-ammo-track';
        const ammoFill = document.createElement('div');
        ammoFill.className = 'scv-card-ammo-fill';
        ammoFill.style.width = `${ammoPct}%`;
        ammoTrack.append(ammoFill);
        bars.append(ammoTrack);
      }

      const stTag = document.createElement('span');
      stTag.className = `scv-card-state-tag${stateCls ? ` ${stateCls}` : ''}`;
      stTag.textContent = stateTxt.slice(0, 2);

      const singleEyeBtn = createCardEyeButton({
        title: `定位视野至 ${dispName} [F]`,
        ariaLabel: `定位视野至 ${u.fullModelName || dispName}`,
        dataAttrKey: 'eyeUnitId',
        dataAttrVal: u.id,
        onLocate: () => {
          rt.v.lastCardClickId = u.id;
          selectHeroUnit(u.id, { focusCam: true });
        },
      });

      const singleRecallBtn = document.createElement('button');
      singleRecallBtn.type = 'button';
      singleRecallBtn.className = 'ui-card-recall-btn';
      singleRecallBtn.textContent = '×';
      singleRecallBtn.title = `撤回 1 个 ${dispName}（按折旧退款，运费不退）`;
      singleRecallBtn.setAttribute('aria-label', `撤回 ${dispName}`);
      singleRecallBtn.addEventListener('pointerdown', e => e.stopPropagation());
      singleRecallBtn.addEventListener('click', e => {
        e.stopPropagation();
        runHeavyRecallFlow(u.slug, card, u.id);
      });

      // 方案 B 顶部独立战况帽檐：[编组] [粗血/油条+弹药条] [状态] [👁 / ×]
      const top = document.createElement('div');
      top.className = 'scv-card-top scv-card-hdr';
      top.append(cgBadge, bars, stTag, singleEyeBtn, singleRecallBtn);

      const artWrap = document.createElement('div');
      artWrap.className = 'ui-banner-card-art';
      if (u.slug) {
        artWrap.append(createVehiclePortraitEl(u.slug, {
          kind: u.iconKind || 'ifv',
          iconSize: 32,
          alt: dispName,
        }));
      }

      const footer = document.createElement('div');
      footer.className = 'scv-card-footer';
      const rtbTag = document.createElement('span');
      const showStatusTag = rtbOn || winOn;
      rtbTag.className = `scv-card-rtb-tag${(!barM.isBingo && winOn) ? ' is-winchester' : ''}`;
      rtbTag.textContent = rtbOn
        ? (barM.isBingo ? '低油返航' : (winOn ? '弹罄返航' : '撤离中'))
        : (winOn ? '弹罄' : '撤离中');
      rtbTag.hidden = !showStatusTag;
      const inboundBadge = document.createElement('span');
      inboundBadge.className = 'ui-card-inbound-badge';
      inboundBadge.hidden = !ibInfo;
      if (ibInfo) inboundBadge.textContent = ibInfo.text;
      const alertSlot = document.createElement('div');
      alertSlot.className = 'scv-card-alert-slot';
      alertSlot.append(rtbTag, inboundBadge);
      const nameRow = document.createElement('div');
      nameRow.className = 'scv-card-name-row';
      const chDot = document.createElement('span');
      chDot.className = 'scv-card-ch-dot';
      const nameEl = document.createElement('div');
      nameEl.className = 'scv-card-name';
      nameEl.textContent = dispName;
      nameRow.append(chDot, nameEl);
      footer.append(alertSlot, nameRow);

      card.addEventListener('click', e => {
        if (card.dataset.suppressClick === '1') {
          card.dataset.suppressClick = '0';
          return;
        }
        if (e.target.closest('.scv-card-eye-btn, .ui-card-recall-btn')) return;
        if (hudGridEl?.classList.contains('is-deploy-table')) {
          rt.fn.closeAirliftFlyout?.(true);
          rt.fn.hideDeployHoverPop?.(true);
        }
        if (u.deployInbound?.locked) {
          rt.v.lastCardClickId = u.id;
          selectHeroUnit(u.id, { focusCam: false });
          return;
        }
        if (e.shiftKey && rt.v.lastCardClickId) {
          const i0 = rt.v.lastDeckSingleUnits.findIndex(it => it.id === rt.v.lastCardClickId);
          const i1 = rt.v.lastDeckSingleUnits.findIndex(it => it.id === u.id);
          if (i0 >= 0 && i1 >= 0) {
            const [lo, hi] = i0 < i1 ? [i0, i1] : [i1, i0];
            const nextSet = new Set(combatSystem.selectedIds);
            for (let idx = lo; idx <= hi; idx++) {
              if (!rt.v.lastDeckSingleUnits[idx]?.deployInbound?.locked) nextSet.add(rt.v.lastDeckSingleUnits[idx].id);
            }
            const arr = [...nextSet];
            if (rt.v.interaction) {
              rt.v.interaction.setSelection(arr, { primaryId: u.id });
            } else {
              combatSystem.setSelection(arr, u.id);
            }
            syncCombatHud();
            return;
          }
        }
        if ((e.ctrlKey || e.metaKey) && rt.v.interaction) {
          rt.v.interaction.selectionCtrl.toggleUnit(u.id, true);
          rt.v.lastCardClickId = u.id;
          syncCombatHud();
          return;
        }
        rt.v.lastCardClickId = u.id;
        selectHeroUnit(u.id, { focusCam: false });
      });
      card.addEventListener('dblclick', e => {
        if (e.target.closest('.scv-card-eye-btn, .ui-card-recall-btn')) return;
        if (u.deployInbound?.locked) {
          e.stopPropagation();
          selectHeroUnit(u.id, { focusCam: true });
        }
      });

      card.append(top, artWrap, footer, createGamepadFocalPanelEl());
      return card;
    };

    const createGroupCardEl = (g) => {
      const rtbOn = isGroupRtb(g);
      const winOn = isGroupWinchester(g);
      const gBar = computeGroupBarMetric(g);
      const gib = resolveGroupInboundBadge(g);
      const gTrLocked = g.units.some(it => rt.fn.isUnitTransportLocked?.(it.id));
      const gSlug = g.slug || g.units[0]?.slug || '';
      const gDispName = resolveDeckCardDisplayName(gSlug, g.name);
      const card = document.createElement('div');
      card.className = `ui-banner-card scv-unit-card${g.anySelected ? ' active' : ''}${rtbOn ? ' is-rtb' : ''}${winOn ? ' is-winchester' : ''}${gBar.isLow ? ' is-fuel-low' : ''}${gBar.isBingo ? ' is-fuel-bingo' : ''}${gib.inbound ? ' is-inbound' : ''}${gib.locked ? ' is-inbound-locked' : ''}${gTrLocked ? ' is-transport-locked' : ''}${gib.justArrived ? ' is-just-arrived' : ''}`;
      card.dataset.cardKey = g.key;
      card.dataset.slugKey = g.key;
      card.dataset.slug = gSlug || g.key;
      card.dataset.channel = g.channel;
      card.dataset.primaryUnitId = g.units[0]?.id || '';
      card.dataset.groupCount = String(g.count || 1);
      card.dataset.hasPrimary = g.units.some(it => it.id === primaryActiveId) ? '1' : '0';
      card.tabIndex = 0;
      card.setAttribute('aria-label', `${gDispName} (×${g.count}) · 单击选中不跳镜 · 双击全选同型 · 点眼睛定位视野 · 点右上角展开单机`);

      const cgBadge = document.createElement('span');
      cgBadge.className = 'ui-card-cg-badge';
      const gCgSlot = g.units.map(it => unitCgSlotMap.get(it.id)).find(Boolean) || '';
      cgBadge.textContent = gCgSlot;
      cgBadge.hidden = !gCgSlot;

      const bars = document.createElement('div');
      bars.className = 'scv-card-bars';
      const hpTrack = document.createElement('div');
      hpTrack.className = 'scv-card-hp-track';
      const hpFill = document.createElement('div');
      hpFill.className = 'scv-card-hp-fill';
      hpFill.style.width = `${gBar.pct}%`;
      hpFill.style.background = gBar.color;
      const minTick = document.createElement('div');
      minTick.className = 'ui-card-min-tick';
      minTick.hidden = !gBar.showMinTick;
      if (gBar.showMinTick) minTick.style.left = `${gBar.minPct}%`;
      const bingoTick = document.createElement('div');
      bingoTick.className = 'scv-fuel-bingo-tick';
      bingoTick.hidden = gBar.bingoThresholdPct === null;
      if (gBar.bingoThresholdPct !== null) bingoTick.style.left = `${gBar.bingoThresholdPct}%`;
      hpTrack.append(hpFill, minTick, bingoTick);
      bars.append(hpTrack);

      const firstAmmoPct = computeUnitAmmoPct(g.units[0]);
      if (firstAmmoPct !== null) {
        const ammoTrack = document.createElement('div');
        ammoTrack.className = 'scv-card-ammo-track';
        const ammoFill = document.createElement('div');
        ammoFill.className = 'scv-card-ammo-fill';
        ammoFill.style.width = `${firstAmmoPct}%`;
        ammoTrack.append(ammoFill);
        bars.append(ammoTrack);
      }

      const cntBtn = document.createElement('button');
      cntBtn.type = 'button';
      cntBtn.className = 'scv-card-count';
      cntBtn.dataset.popToggle = g.key;
      cntBtn.textContent = `×${g.count}`;
      cntBtn.title = `展开 ${gDispName} 全部 ${g.count} 个单位`;
      cntBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (state.openPopoverKey === g.key) {
          state.openPopoverKey = null;
        } else {
          state.openPopoverKey = g.key;
          const cRect = card.getBoundingClientRect();
          const dRect = deckEl.getBoundingClientRect();
          state.popoverAnchorLeft = Math.max(8, cRect.left - dRect.left);
        }
        renderDeckPopover();
      });

      const groupEyeBtn = createCardEyeButton({
        title: g.count > 1 ? `定位视野至 ${gDispName}（连续点击轮巡同型） [F]` : `定位视野至 ${gDispName} [F]`,
        ariaLabel: `定位视野至 ${gDispName}`,
        dataAttrKey: 'eyeGroupKey',
        dataAttrVal: g.key,
        onLocate: () => {
          const liveGroup = rt.v.lastDeckGroups.find(it => it.key === g.key);
          const target = pickNextGroupEyeUnit(liveGroup);
          if (!target) return;
          state.openPopoverKey = null;
          renderDeckPopover();
          selectHeroUnit(target.id, { focusCam: true });
        },
      });

      const groupRecallBtn = document.createElement('button');
      groupRecallBtn.type = 'button';
      groupRecallBtn.className = 'ui-card-recall-btn';
      groupRecallBtn.textContent = '×';
      groupRecallBtn.title = `撤回 1 个 ${gDispName}（按折旧退款，运费不退）`;
      groupRecallBtn.setAttribute('aria-label', `撤回 1 个 ${gDispName}`);
      groupRecallBtn.addEventListener('pointerdown', e => e.stopPropagation());
      groupRecallBtn.addEventListener('click', e => {
        e.stopPropagation();
        runHeavyRecallFlow(gSlug || g.key, card, g.units?.[g.units.length - 1]?.id || null);
      });

      // 方案 B 顶部独立战况帽檐：[编组] [粗血/油条+弹药条] [×N] [👁 / ×]
      const top = document.createElement('div');
      top.className = 'scv-card-top scv-card-hdr';
      top.append(cgBadge, bars, cntBtn, groupEyeBtn, groupRecallBtn);

      const artWrap = document.createElement('div');
      artWrap.className = 'ui-banner-card-art';
      if (gSlug) {
        artWrap.append(createVehiclePortraitEl(gSlug, {
          kind: g.iconKind || 'ifv',
          iconSize: 32,
          alt: gDispName,
        }));
      }

      const footer = document.createElement('div');
      footer.className = 'scv-card-footer';
      const rtbTag = document.createElement('span');
      const showStatusTag = rtbOn || winOn;
      rtbTag.className = `scv-card-rtb-tag${(!gBar.isBingo && winOn) ? ' is-winchester' : ''}`;
      rtbTag.textContent = rtbOn
        ? (gBar.isBingo ? '低油返航' : (winOn ? '弹罄返航' : '撤离中'))
        : (winOn ? '弹罄' : '撤离中');
      rtbTag.hidden = !showStatusTag;
      const groupInboundBadge = document.createElement('span');
      groupInboundBadge.className = 'ui-card-inbound-badge';
      groupInboundBadge.hidden = !gib.inbound;
      if (gib.inbound) groupInboundBadge.textContent = gib.text;
      const alertSlot = document.createElement('div');
      alertSlot.className = 'scv-card-alert-slot';
      alertSlot.append(rtbTag, groupInboundBadge);
      const nameRow = document.createElement('div');
      nameRow.className = 'scv-card-name-row';
      const chDot = document.createElement('span');
      chDot.className = 'scv-card-ch-dot';
      const nameEl = document.createElement('div');
      nameEl.className = 'scv-card-name';
      nameEl.textContent = gDispName;
      nameRow.append(chDot, nameEl);
      footer.append(alertSlot, nameRow);

      card.addEventListener('click', e => {
        if (card.dataset.suppressClick === '1') {
          card.dataset.suppressClick = '0';
          return;
        }
        if (e.target.closest('.scv-card-count, .scv-card-eye-btn, .ui-card-recall-btn')) return;
        if (hudGridEl?.classList.contains('is-deploy-table')) {
          rt.fn.closeAirliftFlyout?.(true);
          rt.fn.hideDeployHoverPop?.(true);
        }
        const liveGroup = rt.v.lastDeckGroups.find(it => it.key === g.key);
        const first = liveGroup?.units?.find(u => !u.deployInbound?.locked) || liveGroup?.units?.[0];
        if (!first) return;
        state.openPopoverKey = null;
        renderDeckPopover();
        selectHeroUnit(first.id, { focusCam: false });
      });
      card.addEventListener('dblclick', e => {
        if (e.target.closest('.scv-card-count, .scv-card-eye-btn, .ui-card-recall-btn')) return;
        if (hudGridEl?.classList.contains('is-deploy-table')) {
          rt.fn.closeAirliftFlyout?.(true);
          rt.fn.hideDeployHoverPop?.(true);
        }
        const liveGroup = rt.v.lastDeckGroups.find(it => it.key === g.key);
        if (!liveGroup?.units?.length) return;
        const ids = liveGroup.units.filter(u => !u.deployInbound?.locked).map(u => u.id);
        if (!ids.length) {
          selectHeroUnit(liveGroup.units[0].id, { focusCam: true });
          return;
        }
        state.openPopoverKey = null;
        renderDeckPopover();
        if (rt.v.interaction) {
          rt.v.interaction.setChannelFilter('all');
          rt.v.interaction.setSelection(ids);
        } else {
          combatSystem.setSelection(ids, ids[0]);
        }
        syncCombatHud();
        pushHudToast(`已全选同型：${gDispName}`, `共 ${ids.length} 个单位`, `var(--ui-ch-${liveGroup.channel})`);
      });

      card.append(top, artWrap, footer, createGamepadFocalPanelEl());
      return card;
    };

    const computeGroupBarMetric = (g) => {
      if (g.channel === 'plane' && g.units?.length) {
        let sum = 0;
        let minPct = 100;
        let anyLow = false;
        let anyBingo = false;
        let bingoThresholdPct = null;
        for (const u of g.units) {
          const bm = computeUnitBarMetric(u);
          sum += bm.pct;
          if (bm.pct < minPct) minPct = bm.pct;
          if (bm.bingoThresholdPct !== null && bingoThresholdPct === null) bingoThresholdPct = bm.bingoThresholdPct;
          if (bm.isBingo) anyBingo = true;
          else if (bm.isLow) anyLow = true;
        }
        const avg = Math.round(sum / g.units.length);
        const showMinTick = g.units.length > 1 && (minPct <= avg - 6 || minPct < 30);
        return {
          pct: avg,
          minPct,
          showMinTick,
          bingoThresholdPct,
          isLow: anyLow,
          isBingo: anyBingo,
          color: anyBingo ? 'var(--ui-state-danger)' : (anyLow ? 'var(--ui-state-warn)' : 'var(--ui-ch-plane)'),
        };
      }
      let minPct = 100;
      if (g.units?.length) {
        for (const u of g.units) {
          const bm = computeUnitBarMetric(u);
          if (bm.pct < minPct) minPct = bm.pct;
        }
      } else {
        minPct = g.avgHp;
      }
      const showMinTick = (g.units?.length || 0) > 1 && (minPct <= g.avgHp - 6 || minPct < 30);
      return {
        pct: g.avgHp,
        minPct,
        showMinTick,
        bingoThresholdPct: null,
        isLow: false,
        isBingo: false,
        color: g.avgHp < 25 ? 'var(--ui-state-danger)' : `var(--ui-ch-${g.channel})`,
      };
    };

    const updateSingleCardMetrics = (card, u) => {
      card.classList.toggle('active', combatSystem.selectedIds.has(u.id));
      card.dataset.hasPrimary = u.id === primaryActiveId ? '1' : '0';
      const cgBadge = card.querySelector('.ui-card-cg-badge');
      if (cgBadge) {
        const cgSlot = unitCgSlotMap.get(u.id) || '';
        cgBadge.textContent = cgSlot;
        cgBadge.hidden = !cgSlot;
      }
      const rtbOn = isUnitRtb(u);
      const winOn = isUnitWinchester(u);
      const barM = computeUnitBarMetric(u);
      const ibInfo = resolveUnitInboundBadge(u);
      const trLocked = Boolean(rt.fn.isUnitTransportLocked?.(u.id));
      const justArrived = !ibInfo && (recentlyArrivedUntilMs.get(u.id) || 0) > performance.now();
      card.classList.toggle('is-rtb', rtbOn);
      card.classList.toggle('is-winchester', winOn);
      card.classList.toggle('is-fuel-low', barM.isLow);
      card.classList.toggle('is-fuel-bingo', barM.isBingo);
      card.classList.toggle('is-inbound', Boolean(ibInfo));
      card.classList.toggle('is-inbound-locked', Boolean(ibInfo?.locked));
      card.classList.toggle('is-transport-locked', trLocked);
      card.classList.toggle('is-just-arrived', justArrived);
      const inboundBadge = card.querySelector('.ui-card-inbound-badge');
      if (inboundBadge) {
        inboundBadge.hidden = !ibInfo;
        if (ibInfo && inboundBadge.textContent !== ibInfo.text) {
          inboundBadge.textContent = ibInfo.text;
        }
      }
      const rtbTag = card.querySelector('.scv-card-rtb-tag');
      if (rtbTag) {
        const showTag = rtbOn || winOn;
        rtbTag.hidden = !showTag;
        rtbTag.classList.toggle('is-winchester', !barM.isBingo && winOn);
        rtbTag.textContent = rtbOn
          ? (barM.isBingo ? '低油返航' : (winOn ? '弹罄返航' : '撤离中'))
          : (winOn ? '弹罄' : '撤离中');
      }
      const hpFill = card.querySelector('.scv-card-hp-fill');
      if (hpFill) {
        hpFill.style.width = `${barM.pct}%`;
        hpFill.style.background = barM.color;
      }
      const bingoTick = card.querySelector('.scv-fuel-bingo-tick');
      if (bingoTick) {
        bingoTick.hidden = barM.bingoThresholdPct === null;
        if (barM.bingoThresholdPct !== null) bingoTick.style.left = `${barM.bingoThresholdPct}%`;
      }
      const ammoPct = computeUnitAmmoPct(u);
      const ammoFill = card.querySelector('.scv-card-ammo-fill');
      if (ammoFill && ammoPct !== null) ammoFill.style.width = `${ammoPct}%`;
      const stTag = card.querySelector('.scv-card-state-tag');
      if (stTag) {
        const isFollow = followActive && combatSystem.selectedUnitId === u.id;
        const remWp = Math.max(0, (u.waypoints?.length || 0) - (u.wpIndex || 0));
        const fwSt = u.role === 'fixed_wing' ? (rt.uav.badge(u) || FIXED_WING_FLIGHT_STATE_LABELS[u.flightAttitude?.flightState] || '盘旋') : null;
        const txt = ibInfo
          ? (trLocked ? '跟随' : (u.deployInbound?.kind === 'airdrop' ? '空投' : '进场'))
          : (isFollow ? '跟随' : (fwSt || (remWp > 0 ? '机动' : '待命')));
        stTag.textContent = txt.slice(0, 2);
        stTag.className = `scv-card-state-tag${trLocked ? ' follow' : (ibInfo ? ' moving' : (isFollow ? ' follow' : (remWp > 0 ? ' moving' : '')))}`;
      }
    };

    const updateGroupCardMetrics = (card, g) => {
      card.classList.toggle('active', g.anySelected);
      card.dataset.primaryUnitId = g.units[0]?.id || '';
      card.dataset.groupCount = String(g.count || 1);
      card.dataset.hasPrimary = g.units.some(it => it.id === primaryActiveId) ? '1' : '0';
      const cgBadge = card.querySelector('.ui-card-cg-badge');
      if (cgBadge) {
        const gCgSlot = g.units.map(it => unitCgSlotMap.get(it.id)).find(Boolean) || '';
        cgBadge.textContent = gCgSlot;
        cgBadge.hidden = !gCgSlot;
      }
      const gBar = computeGroupBarMetric(g);
      const minTick = card.querySelector('.ui-card-min-tick');
      if (minTick) {
        minTick.hidden = !gBar.showMinTick;
        if (gBar.showMinTick) minTick.style.left = `${gBar.minPct}%`;
      }
      const bingoTick = card.querySelector('.scv-fuel-bingo-tick');
      if (bingoTick) {
        bingoTick.hidden = gBar.bingoThresholdPct === null;
        if (gBar.bingoThresholdPct !== null) bingoTick.style.left = `${gBar.bingoThresholdPct}%`;
      }
      const rtbOn = isGroupRtb(g);
      const winOn = isGroupWinchester(g);
      const gib = resolveGroupInboundBadge(g);
      card.classList.toggle('is-rtb', rtbOn);
      card.classList.toggle('is-winchester', winOn);
      card.classList.toggle('is-fuel-low', gBar.isLow);
      card.classList.toggle('is-fuel-bingo', gBar.isBingo);
      card.classList.toggle('is-inbound', gib.inbound);
      card.classList.toggle('is-inbound-locked', gib.locked);
      card.classList.toggle('is-transport-locked', g.units.some(it => rt.fn.isUnitTransportLocked?.(it.id)));
      card.classList.toggle('is-just-arrived', gib.justArrived);
      const inboundBadge = card.querySelector('.ui-card-inbound-badge');
      if (inboundBadge) {
        inboundBadge.hidden = !gib.inbound;
        if (gib.inbound && inboundBadge.textContent !== gib.text) {
          inboundBadge.textContent = gib.text;
        }
      }
      const rtbTag = card.querySelector('.scv-card-rtb-tag');
      if (rtbTag) {
        const showTag = rtbOn || winOn;
        rtbTag.hidden = !showTag;
        rtbTag.classList.toggle('is-winchester', !gBar.isBingo && winOn);
        rtbTag.textContent = rtbOn
          ? (gBar.isBingo ? '低油返航' : (winOn ? '弹罄返航' : '撤离中'))
          : (winOn ? '弹罄' : '撤离中');
      }
      const cntBtn = card.querySelector('.scv-card-count');
      if (cntBtn) {
        const nextText = `×${g.count}`;
        const prevCount = rt.v.lastDeckGroupCounts.get(g.key);
        if (cntBtn.textContent !== nextText) cntBtn.textContent = nextText;
        if (prevCount !== undefined && prevCount !== g.count) {
          cntBtn.classList.remove('is-bump');
          void cntBtn.offsetWidth;
          cntBtn.classList.add('is-bump');
          setTimeout(() => cntBtn.classList.remove('is-bump'), 280);
        }
      }
      const hpFill = card.querySelector('.scv-card-hp-fill');
      const nextW = `${gBar.pct}%`;
      if (hpFill && hpFill.style.width !== nextW) hpFill.style.width = nextW;
      if (hpFill) hpFill.style.background = gBar.color;
      const ammoPct = computeUnitAmmoPct(g.units[0]);
      const ammoFill = card.querySelector('.scv-card-ammo-fill');
      if (ammoFill && ammoPct !== null) ammoFill.style.width = `${ammoPct}%`;
    };

    const scheduleCardLeave = (cardEl, cardKey) => {
      if (!cardEl || cardEl.dataset.leaving === '1') return;
      const pipFrame = document.getElementById('hud-pip-frame');
      if (pipFrame && cardEl.contains(pipFrame)) {
        rescuePipFrameToHome();
      }
      cardEl.dataset.leaving = '1';
      cardEl.classList.remove('is-entering', 'active', 'is-rtb', 'is-winchester', 'is-gp-live-focal', 'is-inbound', 'is-inbound-locked', 'is-just-arrived');
      cardEl.classList.add('is-leaving');
      cardEl.removeAttribute('tabindex');
      rt.v.lastDeckAnimEvent = { type: 'leave', key: cardKey, ts: performance.now() };
      const cleanupLeave = () => {
        if (!cardEl.isConnected) return;
        cardEl.remove();
        const alive = gridEl.querySelectorAll('.scv-unit-card:not(.is-leaving)');
        if (alive.length === 0 && !gridEl.querySelector('.scv-deck-empty')) {
          gridEl.append(createEmptyDeckEl());
        }
      };
      cardEl.addEventListener('animationend', e => {
        if (e.target === cardEl) cleanupLeave();
      }, { once: true });
      setTimeout(cleanupLeave, 320);
    };

    const scheduleCardEnter = (cardEl, cardKey) => {
      if (!cardEl) return;
      cardEl.classList.remove('is-leaving');
      cardEl.classList.add('is-entering');
      rt.v.lastDeckAnimEvent = { type: 'enter', key: cardKey, ts: performance.now() };
      const cleanupEnter = () => cardEl.classList.remove('is-entering');
      cardEl.addEventListener('animationend', e => {
        if (e.target === cardEl) cleanupEnter();
      }, { once: true });
      setTimeout(cleanupEnter, 360);
    };

    const desiredItems = useSingleView ? singleUnits : groups;
    if (needReconcile) {
      const prevScrollLeft = gridEl.scrollLeft;
      gridEl.dataset.deckViewKey = deckViewKey;
      gridEl.dataset.deckSig = structSig;

      if (viewChanged) {
        rescuePipFrameToHome();
        gridEl.replaceChildren();
        if (!desiredItems.length) {
          gridEl.append(createEmptyDeckEl());
        } else {
          const frag = document.createDocumentFragment();
          for (const item of desiredItems) {
            frag.append(useSingleView ? createSingleCardEl(item) : createGroupCardEl(item));
          }
          gridEl.append(frag);
        }
      } else {
        // 选项 A：同视图 Keyed 增量协调，离场播「抽卡滑出」、进场播「发牌入位」
        const existingByKey = new Map();
        for (const c of [...gridEl.querySelectorAll('.scv-unit-card')]) {
          if (c.dataset.leaving === '1' || c.classList.contains('is-leaving')) continue;
          const k = c.dataset.cardKey;
          if (k && !existingByKey.has(k)) {
            existingByKey.set(k, c);
          } else {
            c.remove();
          }
        }

        const desiredKeys = desiredItems.map(it => (useSingleView ? it.id : it.key));
        const desiredSet = new Set(desiredKeys);

        for (const [oldKey, oldCard] of existingByKey.entries()) {
          if (!desiredSet.has(oldKey)) {
            scheduleCardLeave(oldCard, oldKey);
            existingByKey.delete(oldKey);
          }
        }

        const oldEmpty = gridEl.querySelector('.scv-deck-empty');
        if (desiredItems.length > 0 && oldEmpty) {
          oldEmpty.remove();
        }

        if (desiredItems.length === 0) {
          const stillLeaving = gridEl.querySelectorAll('.scv-unit-card.is-leaving').length > 0;
          if (!stillLeaving && !gridEl.querySelector('.scv-deck-empty')) {
            gridEl.append(createEmptyDeckEl());
          }
        } else {
          let anchorNode = null;
          for (let i = desiredItems.length - 1; i >= 0; i -= 1) {
            const item = desiredItems[i];
            const itemKey = useSingleView ? item.id : item.key;
            let cardEl = existingByKey.get(itemKey);
            if (!cardEl) {
              cardEl = useSingleView ? createSingleCardEl(item) : createGroupCardEl(item);
              scheduleCardEnter(cardEl, itemKey);
              gridEl.insertBefore(cardEl, anchorNode);
            } else {
              if (useSingleView) updateSingleCardMetrics(cardEl, item);
              else updateGroupCardMetrics(cardEl, item);
              const nextAlive = (() => {
                let n = cardEl.nextElementSibling;
                while (n && (n.classList.contains('is-leaving') || !n.classList.contains('scv-unit-card'))) {
                  n = n.nextElementSibling;
                }
                return n;
              })();
              if (nextAlive !== anchorNode) {
                gridEl.insertBefore(cardEl, anchorNode);
              }
            }
            anchorNode = cardEl;
          }
        }
      }
      gridEl.scrollLeft = prevScrollLeft;
    } else {
      const cardMap = new Map();
      for (const c of gridEl.querySelectorAll('.scv-unit-card:not(.is-leaving)')) {
        if (c.dataset.cardKey) cardMap.set(c.dataset.cardKey, c);
      }
      if (useSingleView) {
        for (const u of singleUnits) {
          const card = cardMap.get(u.id);
          if (card) updateSingleCardMetrics(card, u);
        }
      } else {
        for (const g of groups) {
          const card = cardMap.get(g.key);
          if (card) updateGroupCardMetrics(card, g);
        }
      }
    }

    syncFieldSlots(gridEl, !metricsOnly || needReconcile);
    rt.v.lastDeckGroupCounts = new Map(groups.map(g => [g.key, g.count]));
    syncGamepadFocalPipDock();
    if (!metricsOnly || needReconcile) {
      syncDeckGeometryAndWidth(desiredItems.length);
    }
    if (!metricsOnly && state.openPopoverKey) {
      renderDeckPopover();
    }
  }

  rt.fn.renderCardDeck = renderCardDeck;
  rt.fn.renderDeployRail = renderDeployRail;
  rt.fn.selectHeroUnit = selectHeroUnit;
  rt.fn.setDeckExpanded = setDeckExpanded;
  rt.fn.syncDeckGeometryAndWidth = syncDeckGeometryAndWidth;

  return {
    mount() {
      const DEPLOY_RAIL_SPECS = [
        { key: 'armor', label: '重甲', color: 'var(--ui-ch-ground)' },
        { key: 'recon_ifv', label: '战车', color: 'var(--ui-ch-ground)' },
        { key: 'support', label: '支援', color: 'var(--ui-ch-ground)' },
        { key: 'heli', label: '旋翼', color: 'var(--ui-ch-heli)' },
        { key: 'plane', label: '固定翼', color: 'var(--ui-ch-plane)' },
      ];
    },
  };
}
