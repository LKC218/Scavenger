import { vehicleMarkStates } from './载具名牌.mjs';
import { COMMAND_KEYS } from '../../交互系统/契约与仲裁.mjs';
// 编组浮窗、手柄焦点栏、画中画模式与空战实验面板（SCAV-119 拆解自 预览入口.html）
import { MAX_HERO_UNITS } from '/src/程序化地图/场景运行.mjs';
import {
  createSilhouetteSvg,
  createHudIconSvg,
} from '/ui/图标与标绘.mjs';
import {
  renderVehicleDetailCard,
  attachDeckHoverCardController,
  renderGamepadContextBar,
} from '/ui/交互控件.mjs';
import { deriveVehicleDetailSpec, VEHICLE_DETAIL_OVERRIDES } from '/src/程序化地图/数值基底与倍率规范.mjs';
import { FIXED_WING_FLIGHT_STATE_LABELS } from '/src/程序化地图/固定翼调试模式.mjs';
import { airLabLoadout } from './固定翼战术支援指挥.mjs';
export function registerUnitDetailModule(rt) {
  const {
    ROE_CN_SHORT,
    airAudio,
    combatSystem,
    fixedWingBase,
    isAirLabMode,
    pipCamCtrl,
    roeBox,
    state,
  } = rt;
  const getActiveHeroUnits = (...args) => rt.fn.getActiveHeroUnits(...args);
  const getPrimaryActiveUnit = (...args) => rt.fn.getPrimaryActiveUnit(...args);
  const renderPipWindow = (...args) => rt.fn.renderPipWindow(...args);
  const resolveDeckCardDisplayName = (...args) => rt.fn.resolveDeckCardDisplayName(...args);
  const selectHeroUnit = (...args) => rt.fn.selectHeroUnit(...args);
  const syncCombatHud = (...args) => rt.fn.syncCombatHud(...args);
  const syncDeckGeometryAndWidth = (...args) => rt.fn.syncDeckGeometryAndWidth(...args);

  const lastGroupEyeFocusMap = new Map();

  function pickNextGroupEyeUnit(liveGroup) {
    const units = liveGroup?.units || [];
    if (!units.length) return null;
    if (units.length === 1) {
      lastGroupEyeFocusMap.set(liveGroup.key, units[0].id);
      return units[0];
    }
    const prevId = lastGroupEyeFocusMap.get(liveGroup.key) || '';
    const prevIdx = prevId ? units.findIndex(u => u.id === prevId) : -1;
    const curPrimaryId = combatSystem.selectedUnitId || '';
    let picked = null;
    if (prevIdx >= 0 && curPrimaryId === prevId) {
      picked = units[(prevIdx + 1) % units.length];
    } else {
      const curInGroup = units.find(u => u.id === curPrimaryId);
      picked = curInGroup || units[0];
    }
    lastGroupEyeFocusMap.set(liveGroup.key, picked.id);
    return picked;
  }

  function createCardEyeButton({ title, ariaLabel, dataAttrKey, dataAttrVal, onLocate }) {
    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = 'scv-card-eye-btn';
    eyeBtn.title = title;
    eyeBtn.setAttribute('aria-label', ariaLabel || title);
    if (dataAttrKey && dataAttrVal !== undefined) {
      eyeBtn.dataset[dataAttrKey] = String(dataAttrVal);
    }
    eyeBtn.append(createHudIconSvg('eye', { size: 12 }));
    eyeBtn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      onLocate?.(e);
    });
    eyeBtn.addEventListener('dblclick', e => {
      e.stopPropagation();
      e.preventDefault();
    });
    return eyeBtn;
  }

  function getControlGroupsSnapshot() {
    const map = {};
    for (let k = 1; k <= COMMAND_KEYS.groups; k++) {
      const key = String(k);
      map[key] = rt.v.interaction?.selectionCtrl?.getControlGroupAliveIds?.(key) || [];
    }
    return map;
  }

  function renderDeckPopover() {
    const popEl = document.getElementById('hud-deck-popover');
    const deckEl = document.getElementById('hud-card-deck');
    if (!popEl || !deckEl) return;
    if (!state.openPopoverKey || state.deckExpanded) {
      popEl.hidden = true;
      popEl.replaceChildren();
      return;
    }
    const group = rt.v.lastDeckGroups.find(g => g.key === state.openPopoverKey);
    if (!group || !group.units.length) {
      state.openPopoverKey = null;
      popEl.hidden = true;
      popEl.replaceChildren();
      return;
    }
    popEl.hidden = false;
    rt.v.deckHoverCtrl?.hide?.();
    const maxLeft = Math.max(8, deckEl.clientWidth - 236);
    popEl.style.left = `${Math.max(8, Math.min(maxLeft, state.popoverAnchorLeft || 8))}px`;

    popEl.replaceChildren();
    const head = document.createElement('div');
    head.className = 'scv-pop-head';
    const groupDispName = resolveDeckCardDisplayName(group.slug || group.units[0]?.slug, group.name);
    const title = document.createElement('span');
    title.textContent = `${groupDispName} (${group.count})`;
    const btnAll = document.createElement('button');
    btnAll.type = 'button';
    btnAll.className = 'scv-radar-micro-btn is-on';
    btnAll.dataset.selectGroupAll = group.key;
    btnAll.textContent = '全选同型';
    btnAll.addEventListener('click', e => {
      e.stopPropagation();
      const ids = group.units.filter(u => !u.deployInbound?.locked).map(u => u.id);
      if (!ids.length) {
        selectHeroUnit(group.units[0].id, { focusCam: false });
        return;
      }
      state.openPopoverKey = null;
      if (rt.v.interaction) {
        rt.v.interaction.setChannelFilter('all');
        rt.v.interaction.setSelection(ids);
      } else {
        combatSystem.setSelection(ids, ids[0]);
      }
      syncCombatHud();
    });
    head.append(title, btnAll);
    popEl.append(head);

    const listWrap = document.createElement('div');
    listWrap.className = 'scv-pop-list';
    for (const u of group.units) {
      const isSel = combatSystem.selectedIds.has(u.id) || u.id === combatSystem.selectedUnitId;
      const uDispName = resolveDeckCardDisplayName(u.slug, u.shortName || u.name);
      const row = document.createElement('div');
      row.className = `scv-pop-row${isSel ? ' active' : ''}`;
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.dataset.popUnitId = u.id;
      row.title = `单击选中 ${uDispName}（不跳转镜头）`;
      const leftSpan = document.createElement('span');
      leftSpan.className = 'scv-pop-name';
      const ic = createSilhouetteSvg(u.iconKind, { size: 13 });
      ic.style.color = `var(--ui-ch-${u.channel})`;
      leftSpan.append(ic, document.createTextNode(uDispName));
      const rightWrap = document.createElement('span');
      rightWrap.className = 'scv-pop-row-right';
      const rightMeta = document.createElement('small');
      rightMeta.textContent = `${u.node.position.y.toFixed(0)}m · ${Math.round(((u.hp ?? u.maxHp ?? 100) / (u.maxHp || 100)) * 100)}%`; // [SCAV-4 combat mount]
      const eyeBtn = document.createElement('button');
      eyeBtn.type = 'button';
      eyeBtn.className = 'scv-pop-eye-btn';
      eyeBtn.dataset.popEyeUnitId = u.id;
      eyeBtn.title = `定位视野至 ${uDispName} [F]`;
      eyeBtn.setAttribute('aria-label', `定位视野至 ${uDispName}`);
      eyeBtn.append(createHudIconSvg('eye', { size: 12 }));
      eyeBtn.addEventListener('click', e => {
        e.stopPropagation();
        e.preventDefault();
        state.openPopoverKey = null;
        lastGroupEyeFocusMap.set(group.key, u.id);
        selectHeroUnit(u.id, { focusCam: true });
      });
      rightWrap.append(rightMeta, eyeBtn);
      row.append(leftSpan, rightWrap);
      const selectRowOnly = e => {
        if (e.target?.closest?.('.scv-pop-eye-btn')) return;
        e.stopPropagation();
        state.openPopoverKey = null;
        selectHeroUnit(u.id, { focusCam: false });
      };
      row.addEventListener('click', selectRowOnly);
      row.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectRowOnly(e);
        }
      });
      listWrap.append(row);
    }
    popEl.append(listWrap);
  }

  let lastGpFocalCardKey = null;

  function rescuePipFrameToHome() {
    const pipFrame = document.getElementById('hud-pip-frame');
    const pipHero = document.getElementById('hud-pip-hero');
    if (pipFrame && pipHero && pipFrame.parentElement !== pipHero) {
      pipHero.prepend(pipFrame);
    }
  }

  function createGamepadFocalPanelEl() {
    const panel = document.createElement('div');
    panel.className = 'scv-gp-focal-panel';
    panel.innerHTML = `
      <div class="scv-gp-focal-pip-slot"></div>
      <div class="scv-gp-focal-meta">
        <div class="scv-gp-focal-head">
          <span class="scv-gp-focal-name">--</span>
          <span class="scv-gp-focal-cnt" hidden>×1</span>
        </div>
        <div class="scv-gp-focal-sub">
          <span class="scv-gp-focal-state">待命</span>
          <span class="scv-gp-focal-roe" data-roe="free">自由开火</span>
        </div>
        <div class="scv-gp-focal-bars">
          <div class="scv-gp-focal-bar-hd">
            <span class="scv-gp-focal-bar-lbl">耐久</span>
            <b class="scv-gp-focal-bar-val">100%</b>
          </div>
          <div class="scv-gp-focal-track">
            <div class="scv-gp-focal-fill" style="width:100%;background:var(--ui-ch-ground)"></div>
            <div class="scv-fuel-bingo-tick scv-gp-focal-bingo" hidden></div>
          </div>
          <div class="scv-gp-focal-ammo-track" hidden>
            <div class="scv-gp-focal-ammo-fill" style="width:100%"></div>
          </div>
        </div>
      </div>
    `;
    return panel;
  }

  function syncGamepadFocalPipDock() {
    const gridEl = document.getElementById('hud-cards-grid');
    const pipFrame = document.getElementById('hud-pip-frame');
    if (!gridEl || !pipFrame) return;
    const isGp = document.body.dataset.inputMode === 'gamepad';
    const primary = getPrimaryActiveUnit();

    if (!isGp || !primary || state.deckExpanded) {
      for (const c of gridEl.querySelectorAll('.scv-unit-card.is-gp-live-focal')) {
        c.classList.remove('is-gp-live-focal');
      }
      rescuePipFrameToHome();
      lastGpFocalCardKey = null;
      return;
    }

    const targetCard = gridEl.querySelector('.scv-unit-card[data-has-primary="1"]:not(.is-leaving)')
      || gridEl.querySelector('.scv-unit-card.active:not(.is-leaving)');
    if (!targetCard) {
      for (const c of gridEl.querySelectorAll('.scv-unit-card.is-gp-live-focal')) {
        c.classList.remove('is-gp-live-focal');
      }
      rescuePipFrameToHome();
      lastGpFocalCardKey = null;
      return;
    }

    for (const c of gridEl.querySelectorAll('.scv-unit-card.is-gp-live-focal')) {
      if (c !== targetCard) c.classList.remove('is-gp-live-focal');
    }
    targetCard.classList.add('is-gp-live-focal');

    const slot = targetCard.querySelector('.scv-gp-focal-pip-slot');
    if (slot && pipFrame.parentElement !== slot) {
      slot.append(pipFrame);
    }

    // 同步焦点活化卡右栏实时遥测 / ROE / 燃油 Bingo / 弹药
    const nameEl = targetCard.querySelector('.scv-gp-focal-name');
    if (nameEl) nameEl.textContent = resolveDeckCardDisplayName(primary.slug, primary.shortName || primary.name || '--');
    const cntEl = targetCard.querySelector('.scv-gp-focal-cnt');
    const selCount = combatSystem.selectedIds.size;
    if (cntEl) {
      const grpCnt = Number(targetCard.dataset.groupCount) || 1;
      const showCnt = selCount > 1 ? `已选×${selCount}` : (grpCnt > 1 ? `×${grpCnt}` : '');
      cntEl.hidden = !showCnt;
      if (showCnt) cntEl.textContent = showCnt;
    }

    const isFw = primary.role === 'fixed_wing' && primary.fixedWingController === fixedWingBase;
    const fwTel = isFw ? (primary.fuelTelemetry || fixedWingBase.getUnitTelemetry(primary)) : null;
    const stateEl = targetCard.querySelector('.scv-gp-focal-state');
    if (stateEl) {
      const iSt = rt.v.interaction?.getState?.();
      const followOn = Boolean((iSt?.followModeActive || iSt?.followUnitId) && combatSystem.selectedUnitId === primary.id);
      const remWp = Math.max(0, (primary.waypoints?.length || 0) - (primary.wpIndex || 0));
      stateEl.textContent = isFw
        ? (rt.uav.badge(primary) || FIXED_WING_FLIGHT_STATE_LABELS[fwTel?.flightState] || '盘旋')
        : (followOn ? '跟随中' : (remWp > 0 ? `机动 · 余${remWp}` : '待命警戒'));
    }

    const roeEl = targetCard.querySelector('.scv-gp-focal-roe');
    if (roeEl) {
      const roeKey = isFw ? 'manual' : (primary.roe || 'free');
      roeEl.dataset.roe = roeKey;
      roeEl.textContent = ROE_CN_SHORT[roeKey] || '自由开火';
    }

    const lblEl = targetCard.querySelector('.scv-gp-focal-bar-lbl');
    const valEl = targetCard.querySelector('.scv-gp-focal-bar-val');
    const fillEl = targetCard.querySelector('.scv-gp-focal-fill');
    const bingoEl = targetCard.querySelector('.scv-gp-focal-bingo');
    if (isFw && fwTel) {
      const fuelPct = Math.max(0, Math.min(100, Math.round(fwTel.fuelPct ?? 100)));
      const bingoSt = fwTel.bingoState || 'nominal';
      const isBingo = bingoSt === 'bingo' || bingoSt === 'rtb_bingo';
      const isLow = bingoSt === 'low';
      if (lblEl) lblEl.textContent = '战术燃油';
      if (valEl) {
        valEl.textContent = isBingo ? `低油 ${fuelPct}%` : `${fuelPct}%`;
        valEl.style.color = isBingo ? 'var(--ui-state-danger)' : (isLow ? 'var(--ui-state-warn)' : 'var(--ui-text-primary)');
      }
      if (fillEl) {
        fillEl.style.width = `${fuelPct}%`;
        fillEl.style.background = isBingo ? 'var(--ui-state-danger)' : (isLow ? 'var(--ui-state-warn)' : 'var(--ui-ch-plane)');
      }
      if (bingoEl) {
        bingoEl.hidden = false;
        bingoEl.style.left = `${Math.max(5, Math.min(95, Number(fwTel.bingoThresholdPct) || 14))}%`;
      }
    } else {
      const maxHp = Number.isFinite(primary.maxHp) && primary.maxHp > 0 ? primary.maxHp : 100;
      const curHp = Number.isFinite(primary.hp) ? primary.hp : maxHp;
      const hpPct = Math.max(0, Math.min(100, Math.round((curHp / maxHp) * 100)));
      const crit = hpPct < 25;
      if (lblEl) lblEl.textContent = '耐久装甲';
      if (valEl) {
        valEl.textContent = `${hpPct}%`;
        valEl.style.color = crit ? 'var(--ui-state-danger)' : 'var(--ui-text-primary)';
      }
      if (fillEl) {
        fillEl.style.width = `${hpPct}%`;
        fillEl.style.background = crit ? 'var(--ui-state-danger)' : `var(--ui-ch-${primary.channel || 'ground'})`;
      }
      if (bingoEl) bingoEl.hidden = true;
    }

    const ammoTrack = targetCard.querySelector('.scv-gp-focal-ammo-track');
    const ammoFill = targetCard.querySelector('.scv-gp-focal-ammo-fill');
    if (ammoTrack && ammoFill) {
      if (isFw) {
        const ws = fixedWingBase.getWeaponsTelemetry(primary).filter(w => w.maxAmmo > 0);
        let ratioSum = 0;
        for (const w of ws) ratioSum += Math.max(0, Math.min(1, w.ammo / w.maxAmmo));
        const ammoPct = ws.length ? Math.round((ratioSum / ws.length) * 100) : 0;
        ammoTrack.hidden = !ws.length;
        ammoFill.style.width = `${ammoPct}%`;
      } else {
        ammoTrack.hidden = true;
      }
    }

    const cardKey = targetCard.dataset.cardKey || '';
    if (cardKey && lastGpFocalCardKey !== cardKey) {
      lastGpFocalCardKey = cardKey;
      targetCard.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: 'instant' });
      renderPipWindow(performance.now(), { force: true });
    }
  }

  function syncGamepadHudChrome() {
    const isGp = document.body.dataset.inputMode === 'gamepad';
    const heroes = getActiveHeroUnits();
    const quotaEl = document.getElementById('gp-top-quota');
    if (quotaEl) quotaEl.textContent = `编制 ${heroes.length}/${MAX_HERO_UNITS}`;

    const iState = rt.v.interaction?.getState?.();
    const curMode = iState?.mode || 'play';
    const activeAirSpec = rt.v.interaction?.getActiveAirStrikeSpec?.() || null;
    const gpDebug = iState?.gamepad || {};
    const primary = getPrimaryActiveUnit();

    const centerPill = document.getElementById('gp-top-center-pill');
    const modeLbl = document.getElementById('gp-top-mode-lbl');
    const spanLbl = document.getElementById('gp-top-span-lbl');
    const padPageLbl = document.getElementById('gp-pad-page-lbl');
    const padTitle = document.getElementById('gp-pad-title');

    if (modeLbl) {
      modeLbl.textContent = state.paused
        ? '已暂停'
        : (state.deployOpen
          ? '增援部署'
          : (curMode === 'targeting'
            ? (activeAirSpec?.shortLabel || activeAirSpec?.name || '瞄准中')
            : (curMode === 'deploy'
              ? '地图落点'
              : (state.r2CmdLayer ? (document.body.dataset.gamepadStyle === 'xbox' ? 'RT 指令层' : 'R2 指令层') : '实战中'))));
    }
    if (centerPill) {
      centerPill.classList.toggle('is-r2-on', Boolean(state.r2CmdLayer));
      centerPill.classList.toggle('is-aim-on', curMode === 'targeting' || curMode === 'deploy');
    }
    if (spanLbl) spanLbl.textContent = `${Math.round(state.span || 135)}m`;
    if (padPageLbl) padPageLbl.textContent = state.cmdPage === 'move' ? '机动' : rt.uav.pageLabel(primary);
    if (padTitle) padTitle.textContent = state.r2CmdLayer ? '指令就绪' : '指令菜单';

    if (!isGp) return;
    const ctxBar = document.getElementById('hud-gp-context-bar');
    if (ctxBar) {
      const pendingDrops = typeof rt.v.interaction?.getAirStrikePreview === 'function'
        ? (rt.v.interaction.getAirStrikePreview()?.dropPoints?.length || 0)
        : 0;
      renderGamepadContextBar(ctxBar, {
        mode: curMode,
        style: document.body.dataset.gamepadStyle === 'xbox' ? 'xbox' : 'ps5',
        psConfirmSwap: document.body.dataset.psConfirmSwap === '1',
        r2LayerHeld: Boolean(state.r2CmdLayer || gpDebug.r2LayerHeld),
        wheelOpen: Boolean(iState?.wheelOpen),
        sonarActive: Boolean(gpDebug.sonarActive),
        deployDrawerOpen: Boolean(state.deployOpen),
        unitDetailOpen: Boolean(state.unitDetailOpen),
        selectedCount: combatSystem.selectedIds.size,
        airAction: activeAirSpec?.actionCmd,
        airSalvoCount: activeAirSpec?.salvoCount,
        airInputMode: activeAirSpec?.actionCmd === 'recon'
          ? (activeAirSpec.inputMode === 'drag_line' ? 'recon_sweep' : 'recon_point') : activeAirSpec?.inputMode || '',
        pendingDrops,
        channel: primary?.channel || 'ground',
      });
    }
  }
  function renderCgStrip() {
    const shoulderEl = document.getElementById('hud-cg-shoulder');
    const hostCg = document.getElementById('hud-cg-strip');
    if (!hostCg) return;
    const prevHidden = shoulderEl ? shoulderEl.hidden : true;
    hostCg.replaceChildren();
    const activeSlots = [];
    for (let slot = 1; slot <= COMMAND_KEYS.groups; slot++) {
      const slotKey = String(slot);
      const savedIds = rt.v.interaction?.selectionCtrl?.getControlGroupAliveIds?.(slotKey) || [];
      if (savedIds.length > 0) {
        activeSlots.push({ slotKey, savedIds });
      }
    }
    if (activeSlots.length === 0) {
      if (shoulderEl) shoulderEl.hidden = true;
    } else {
      if (shoulderEl) shoulderEl.hidden = false;
      for (const { slotKey, savedIds } of activeSlots) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.cgSlot = slotKey;
        const allSelected = savedIds.every(id => combatSystem.selectedIds.has(id));
        btn.className = `scv-cg-btn has-group${allSelected ? ' active' : ''}`;
        btn.innerHTML = `<span class="scv-cg-num">${slotKey}</span><em class="scv-cg-badge">×${savedIds.length}</em>`;
        btn.title = `快捷编组 ${slotKey}（${savedIds.length} 个单位 · 单击选中，双击定位，${COMMAND_KEYS.save}+${slotKey} 覆盖）`;
        btn.addEventListener('click', () => {
          rt.v.interaction?.selectionCtrl?.recallControlGroup?.(slotKey);
          syncCombatHud();
        });
        btn.addEventListener('dblclick', () => {
          rt.v.interaction?.selectionCtrl?.recallControlGroup?.(slotKey);
          rt.v.interaction?.focusSelection?.();
          syncCombatHud();
        });
        hostCg.append(btn);
      }
    }
    if (shoulderEl && shoulderEl.hidden !== prevHidden) {
      window.requestAnimationFrame(() => {
        const curCnt = (state.deckExpanded && state.deckExpandView === 'single')
          ? rt.v.lastDeckSingleUnits.length
          : rt.v.lastDeckGroups.length;
        syncDeckGeometryAndWidth(curCnt);
      });
    }
  }

  function syncPipModeUi() {
    const isStatic = pipCamCtrl.isStaticMode();
    const staticBtn = document.getElementById('btn-pip-static');
    const modeTxt = document.getElementById('pip-mode-txt');
    if (staticBtn) {
      staticBtn.classList.toggle('is-static', isStatic);
      staticBtn.classList.toggle('is-live', !isStatic);
      staticBtn.setAttribute('aria-pressed', isStatic ? 'true' : 'false');
    }
    if (modeTxt) {
      modeTxt.textContent = isStatic ? '静态' : '实时';
    }
    const angleBtn = document.getElementById('btn-pip-angle');
    if (angleBtn) {
      const gunship = rt.gunship?.pipLabel;
      angleBtn.title = gunship ? '切换跟拍、光电和弹着区' : '切换斜前与追尾跟拍';
      const frame = document.getElementById('hud-pip-frame');
      if (frame) frame.title = gunship ? '点击进入光电火控（O）' : '点击或按 F 定位单位';
      angleBtn.disabled = isStatic;
      angleBtn.textContent = isStatic ? '已冻结' : rt.gunship?.pipLabel || (pipCamCtrl.getCameraMode() === 'rear' ? '追尾' : '斜前');
    }
  }

  function buildPipBarHtml(score, tone = 'select') {
    const n = Math.max(0, Math.min(10, Math.round(Number(score) || 0)));
    let html = '<span class="ui-rating-pips" aria-label="' + n + ' / 10">';
    for (let i = 0; i < 10; i += 1) {
      html += `<i class="ui-rating-pip${i < n ? ' is-lit' : ''}" data-tone="${tone}"></i>`;
    }
    html += '</span>';
    return html;
  }

  function buildPlayUnitDetailSpec(u) {
    if (!u) return null;
    const isFw = u.role === 'fixed_wing' && u.fixedWingController === fixedWingBase;
    const runtimeTelemetry = isFw ? fixedWingBase.getUnitTelemetry(u) : null;
    const runtimeWeapons = isFw ? fixedWingBase.getWeaponsTelemetry(u) : null;
    return deriveVehicleDetailSpec(u, {
      mode: 'play',
      runtimeTelemetry,
      runtimeWeapons,
    });
  }
  function ensureDeckHoverController() {
    if (rt.v.deckHoverCtrl) return rt.v.deckHoverCtrl;
    const deckEl = document.getElementById('hud-card-deck');
    const hoverCardEl = document.getElementById('hud-deck-hover-card');
    if (!deckEl || !hoverCardEl) return null;
    rt.v.deckHoverCtrl = attachDeckHoverCardController({
      deckEl,
      hoverCardEl,
      delayMs: 180,
      shouldSuppress: () => Boolean(
        state.openPopoverKey
        || state.deckExpanded
        || document.body.dataset.inputMode === 'gamepad'
      ),
      resolvePayload: (cardEl) => {
        const slugKey = cardEl.dataset.slugKey;
        if (slugKey) {
          const grp = rt.v.lastDeckGroups.find(g => g.key === slugKey);
          const first = grp?.units?.[0];
          if (!grp || !first) return null;
          const spec = buildPlayUnitDetailSpec(first);
          let avgPct = grp.avgHp;
          if (first.role === 'fixed_wing' && first.fixedWingController === fixedWingBase) {
            let sum = 0;
            for (const it of grp.units) {
              const ft = it.fuelTelemetry || fixedWingBase.getUnitTelemetry(it);
              sum += Math.max(0, Math.min(100, Math.round(ft?.fuelPct ?? 100)));
            }
            avgPct = Math.round(sum / grp.units.length);
          }
          return {
            spec,
            options: {
              isGroup: grp.count > 1,
              count: grp.count,
              avgPct,
            },
          };
        }
        const uid = cardEl.dataset.unitId || cardEl.dataset.primaryUnitId;
        const unit = uid ? getActiveHeroUnits().find(it => it.id === uid) : null;
        if (!unit) return null;
        return {
          spec: buildPlayUnitDetailSpec(unit),
          options: { isGroup: false, count: 1 },
        };
      },
    });
    return rt.v.deckHoverCtrl;
  }

  function setUnitDetailOpen(flag) {
    const next = Boolean(flag);
    state.unitDetailOpen = next;
    const card = document.getElementById('unit-detail-card');
    const btn = document.getElementById('btn-unit-detail-toggle');
    if (card) card.hidden = !state.unitDetailOpen;
    if (btn) {
      btn.classList.toggle('active', state.unitDetailOpen);
      btn.setAttribute('aria-expanded', state.unitDetailOpen ? 'true' : 'false');
    }
    if (state.unitDetailOpen) renderUnitDetailCard({ force: true });
    syncGamepadHudChrome();
  }

  function renderUnitDetailCard({ force = false } = {}) {
    ensureDeckHoverController();
    const u = getPrimaryActiveUnit();
    const card = document.getElementById('unit-detail-card');
    if (!card || !state.unitDetailOpen || !u) return;

    const spec = buildPlayUnitDetailSpec(u);
    if (!spec) return;
    const metricSig = spec.usesFuel && spec.fuel
      ? `fuel:${spec.fuel.pct}:${spec.fuel.remainSec}:${spec.fuel.bingoState}:${spec.fuel.burnRate}`
      : `hp:${spec.hp}/${spec.maxHp}`;
    const sig = `${u.id}|${metricSig}|${spec.weapons.map(w => `${w.id}:${w.ammo}`).join(',')}`;
    const states = vehicleMarkStates(u).map(s => s.label || s.text).join(' · ');
    if (!force && card.dataset.detailSig === sig) {
      const line = card.querySelector('.vehicle-states');
      if (line && line.textContent !== states) {
        line.textContent = states;
        line.hidden = !states;
      }
      return;
    }
    const prevFoldOpen = Boolean(card.querySelector('.ui-vd-fold')?.open);
    card.dataset.detailSig = sig;

    renderVehicleDetailCard(card, spec, {
      narrow: false,
      showClose: true,
      foldOpen: prevFoldOpen,
      onClose: () => setUnitDetailOpen(false),
      onWeaponClick: spec.usesFuel
        ? (wSpec) => rt.v.interaction?.enterAirStrikeTargeting?.(wSpec)
        : null,
    });
    const line = document.createElement('div');
    line.className = 'vehicle-states';
    line.textContent = states;
    line.hidden = !states;
    card.querySelector('.ui-vd-head')?.after(line);
  }

  function renderInspector() {
    const selCount = combatSystem.selectedIds.size;
    const u = getPrimaryActiveUnit();
    const fwManualBadge = document.getElementById('hud-fw-manual-badge');
    syncPipModeUi();
    const multiBadge = document.getElementById('pip-multi-badge');
    if (multiBadge) {
      multiBadge.hidden = selCount <= 1;
      if (selCount > 1) multiBadge.textContent = `+${selCount - 1} 编队`;
    }
    if (!u) {
      if (fwManualBadge) fwManualBadge.hidden = true;
      if (roeBox) {
        roeBox.hidden = false;
        roeBox.classList.remove('is-open');
      }
      const toggleUnitEl = document.getElementById('detail-toggle-unit');
      if (toggleUnitEl) toggleUnitEl.textContent = '待命';
      const ico = document.getElementById('insp-ico');
      if (ico) {
        ico.replaceChildren();
        ico.style.color = 'var(--ui-text-muted)';
      }
      const nameEl = document.getElementById('insp-name');
      if (nameEl) nameEl.textContent = '无在场单位';
      const subEl = document.getElementById('insp-sub');
      if (subEl) subEl.textContent = isAirLabMode ? '战机已撤离战区 · 可点击重新进场' : '按 B 打开增援面板新载具';
      const chBadgeEl = document.getElementById('insp-ch-badge');
      if (chBadgeEl) {
        chBadgeEl.textContent = 'STANDBY';
        chBadgeEl.style.color = 'var(--ui-text-secondary)';
      }
      const posEl = document.getElementById('insp-pos');
      if (posEl) posEl.textContent = '--';
      const altEl = document.getElementById('insp-alt');
      if (altEl) altEl.textContent = '--';
      const speedEl = document.getElementById('insp-speed');
      if (speedEl) speedEl.textContent = '--';
      const motionEl = document.getElementById('insp-motion');
      if (motionEl) motionEl.textContent = '空域待命';
      const hpTxt = document.getElementById('insp-hp-txt');
      if (hpTxt) {
        hpTxt.textContent = '--';
        hpTxt.style.color = 'var(--ui-text-muted)';
      }
      document.getElementById('insp-hp-track')?.classList.remove('is-critical');
      const fill = document.getElementById('insp-hp-fill');
      const trail = document.getElementById('insp-hp-trail');
      const bonus = document.getElementById('insp-hp-bonus');
      if (trail) trail.style.width = '0%';
      if (fill) fill.style.width = '0%';
      if (bonus) bonus.hidden = true;
      if (state.unitDetailOpen) setUnitDetailOpen(false);
      return;
    }

    const toggleUnitEl = document.getElementById('detail-toggle-unit');
    if (toggleUnitEl) toggleUnitEl.textContent = u.shortName || u.name;

    const ico = document.getElementById('insp-ico');
    if (ico) {
      ico.replaceChildren(createSilhouetteSvg(u.iconKind, {size: 18}));
      ico.style.color = `var(--ui-ch-${u.channel})`;
    }
    const nameEl = document.getElementById('insp-name');
    if (nameEl) nameEl.textContent = u.shortName || u.name;

    const subEl = document.getElementById('insp-sub');
    if (subEl) {
      const chText = u.channel === 'heli' ? '旋翼通道' : (u.channel === 'plane' ? '固定翼通道' : '地面通道');
      const hasDistinctFull = Boolean(u.fullModelName && u.fullModelName !== u.modelCode);
      subEl.textContent = hasDistinctFull ? u.fullModelName : `${u.archLabel || '战术单位'} · ${chText}`;
    }

    const chBadgeEl = document.getElementById('insp-ch-badge');
    if (chBadgeEl) {
      chBadgeEl.textContent = u.channel === 'heli' ? '旋翼' : (u.channel === 'plane' ? '固定翼' : '地面');
      chBadgeEl.style.color = `var(--ui-ch-${u.channel})`;
    }

    const posEl = document.getElementById('insp-pos');
    if (posEl) {
      posEl.textContent = `${Math.round(u.node.position.x)},${Math.round(u.node.position.z)}`;
    }

    const altEl = document.getElementById('insp-alt');
    if (altEl) {
      altEl.textContent = `${Math.round(u.node.position.y)}m`;
    }

    const speedEl = document.getElementById('insp-speed');
    if (speedEl) {
      const rawMps = u.role === 'fixed_wing' && Number.isFinite(u.flightAttitude?.speedMps)
        ? u.flightAttitude.speedMps
        : (u._anim?.speedMps || 0);
      const speedKmh = Math.round(rawMps * 3.6);
      speedEl.textContent = `${speedKmh} km/h`;
    }

    const rem = Math.max(0, u.waypoints.length - u.wpIndex);
    const qCnt = u.queue?.length || 0;
    const iState = rt.v.interaction?.getState?.();
    const followOn = Boolean((iState?.followModeActive || iState?.followUnitId) && combatSystem.selectedUnitId === u.id);
    const motionEl = document.getElementById('insp-motion');
    if (motionEl) {
      let cmdTxt;
      if (u.role === 'fixed_wing' && u.fixedWingController === fixedWingBase) {
        const tel = fixedWingBase.getUnitTelemetry(u);
        const lbl = FIXED_WING_FLIGHT_STATE_LABELS[tel?.flightState] || '标准盘旋';
        const qStr = tel?.strikeQueueLength > 0 ? `+${tel.strikeQueueLength}` : '';
        cmdTxt = tel?.reconSweep ? rt.uav.badge(u) : tel?.flightState === 'orbit'
          ? `${rt.uav.badge(u) || '盘旋'} R${Math.round(tel.orbitRadius || 135)}m`
          : `${lbl}${qStr}`;
      } else {
        cmdTxt = u.commandStatus?.status === 'rejected'
          ? `操作未完成:${u.commandStatus.reason}`
          : u.commandStatus?.status === 'pending'
            ? '规划路径'
            : followOn
              ? '持续跟随'
              : rem > 0
                ? `航路余 ${rem}${qCnt > 0 ? `+${qCnt}` : ''}`
                : u.role === 'fixed_wing' ? '闭合盘旋' : '待命警戒';
      }
      motionEl.textContent = cmdTxt;
    }

    const isFw = u.role === 'fixed_wing';
    const fwFuel = isFw ? (u.fuelTelemetry || fixedWingBase.getUnitTelemetry(u)) : null;
    const hpTrackEl = document.getElementById('insp-hp-track');
    const bingoTickEl = document.getElementById('insp-fuel-bingo-tick');
    const hpTxt = document.getElementById('insp-hp-txt');
    const fill = document.getElementById('insp-hp-fill');
    const trail = document.getElementById('insp-hp-trail');
    const bonus = document.getElementById('insp-hp-bonus');
    if (isFw && fwFuel) {
      const fuelPct = Math.max(0, Math.min(100, Math.round(fwFuel.fuelPct ?? 100)));
      const bingoState = fwFuel.bingoState || 'nominal';
      const isBingo = bingoState === 'bingo' || bingoState === 'rtb_bingo';
      const isLow = bingoState === 'low';
      const barCol = isBingo ? 'var(--ui-state-danger)' : (isLow ? 'var(--ui-state-warn)' : 'var(--ui-ch-plane)');
      if (hpTxt) {
        hpTxt.textContent = isBingo ? `低油 ${fuelPct}%` : `油${fuelPct}%`;
        hpTxt.style.color = isBingo ? 'var(--ui-state-danger)' : (isLow ? 'var(--ui-state-warn)' : 'var(--ui-text-primary)');
      }
      hpTrackEl?.classList.toggle('is-critical', isBingo);
      if (trail) trail.style.width = `${fuelPct}%`;
      if (fill) {
        fill.style.width = `${fuelPct}%`;
        fill.style.background = barCol;
      }
      if (bonus) bonus.hidden = true;
      if (bingoTickEl) {
        bingoTickEl.hidden = false;
        bingoTickEl.style.left = `${Math.max(5, Math.min(95, Number(fwFuel.bingoThresholdPct) || 14))}%`;
      }
    } else {
      const maxHp = Number.isFinite(u.maxHp) && u.maxHp > 0 ? u.maxHp : 100;
      const curHp = Number.isFinite(u.hp) ? u.hp : maxHp;
      const hpPct = Math.max(0, Math.min(100, Math.round((curHp / maxHp) * 100)));
      const crit = hpPct < 25;
      if (hpTxt) {
        hpTxt.textContent = `${hpPct}%`;
        hpTxt.style.color = crit ? 'var(--ui-state-danger)' : 'var(--ui-text-primary)';
      }
      hpTrackEl?.classList.toggle('is-critical', crit);
      if (trail) trail.style.width = `${hpPct}%`;
      if (fill) {
        fill.style.width = `${hpPct}%`;
        fill.style.background = crit ? 'var(--ui-state-danger)' : `var(--ui-ch-${u.channel})`;
      }
      if (bonus) {
        bonus.hidden = !(u.bonus > 0);
        if (u.bonus > 0) {
          bonus.style.left = `${Math.max(0, hpPct - u.bonus)}%`;
          bonus.style.width = `${Math.min(u.bonus, hpPct)}%`;
        }
      }
      if (bingoTickEl) bingoTickEl.hidden = true;
    }
    if (isFw) u.roe = 'manual';
    if (fwManualBadge) {
      fwManualBadge.hidden = !isFw;
      const label = fwManualBadge.lastElementChild;
      const weapons = isFw && fixedWingBase.getUnitState(u)?.weapons;
      const pad = document.body.dataset.inputMode === 'gamepad';
      const txt = weapons?.[0]?.tactical
        ? (pad ? VEHICLE_DETAIL_OVERRIDES[u.slug]?.subTitle || '攻击页选武器' : weapons.map(w => w.hotkey + ' ' + w.shortLabel).join(' · '))
        : weapons?.[0]?.inputMode?.startsWith('side_') ? '左舷侧射 · O 光电火控'
        : u.fixedWingSpec?.missionProfile?.includes('single_sweep') ? '航线侦察 · 拖线扫掠一次'
        : u.fixedWingSpec?.reconOnly ? '无武装侦察 · V 切换覆盖范围'
        : u.fixedWingSpec?.retainReconOnWinchester ? '实时视野制导 · 弹罄后继续侦察'
        : weapons?.length === 0 ? '支援任务 · 无对地挂载' : '手动精确打击 · 禁止自动开火';
      if (isFw && label && label.textContent !== txt) label.textContent = txt;
    }
    if (roeBox) {
      roeBox.hidden = isFw;
      if (isFw) {
        roeBox.classList.remove('is-open');
        roeBox.querySelector('.ui-select-trigger')?.setAttribute('aria-expanded', 'false');
        const menuEl = roeBox.querySelector('.ui-select-menu');
        if (menuEl) menuEl.hidden = true;
      } else if (roeBox.value !== (u.roe || 'free')) {
        roeBox.value = u.roe || 'free';
      }
    }
    if (state.unitDetailOpen) renderUnitDetailCard();
  }

  let airLabPanelEl = null;
  let airLabPanelCollapsed = false;

  function ensureAirLabDebugPanel() {
    if (!isAirLabMode || !rt.v.airLabController) return null;
    if (airLabPanelEl && document.body.contains(airLabPanelEl)) return airLabPanelEl;

    const hostRoot = document.getElementById('canvas-host') || document.body;
    const panel = document.createElement('aside');
    panel.id = 'airlab-debug-panel';
    panel.className = 'ui-pod scv-airlab-debug-panel';
    panel.setAttribute('aria-label', 'AIR LAB 独立可拖拽调试控制台');
    panel.setAttribute('data-airlab-panel', 'floating');
    panel.setAttribute('data-flight-state', 'orbit');
    panel.setAttribute('data-time-scale', '1');
    panel.innerHTML = `
      <div class="scv-airlab-panel-head" id="airlab-panel-drag-handle" title="按住拖拽调整面板位置">
        <span class="scv-airlab-panel-title"><span class="scv-airlab-tag">AIR LAB</span>调试控制台</span>
        <button type="button" class="scv-airlab-panel-toggle" id="btn-airlab-collapse" aria-expanded="true">收起 ▴</button>
      </div>
      <div class="scv-airlab-panel-body">
        <div class="scv-airlab-mini-kpi">
          <span class="kpi-item"><span>状态</span><strong data-airlab-telemetry="flight-state">标准盘旋</strong></span>
          <span class="kpi-item"><span>坡度</span><strong data-airlab-telemetry="bank-deg">0°</strong></span>
          <span class="kpi-item"><span>VFX</span><strong data-airlab-telemetry="vfx-drawcalls">0/6</strong></span>
          <span class="kpi-item"><span>标靶</span><strong data-airlab-telemetry="target-count">6靶</strong></span>
          <span class="kpi-item"><span>倍速</span><strong data-airlab-telemetry="time-scale">1.00×</strong></span>
          <span class="kpi-item"><span>峰值</span><strong data-airlab-telemetry="audio-peak">0.00</strong></span>
        </div>
        <div class="scv-airlab-sec" data-airlab-loadout hidden></div>
        <div class="scv-airlab-sec">
          <span class="scv-airlab-sec-lbl">靶区与复原</span>
          <div class="scv-airlab-btn-grid" data-airlab-group="range"></div>
        </div>
        <div class="scv-airlab-sec">
          <span class="scv-airlab-sec-lbl">飞行与工况</span>
          <div class="scv-airlab-btn-grid" data-airlab-group="flight"></div>
        </div>
        <div class="scv-airlab-sec">
          <span class="scv-airlab-sec-lbl">战术燃油与弹药</span>
          <div class="scv-airlab-btn-grid is-4col" data-airlab-group="fuel"></div>
        </div>
      </div>
    `;
    hostRoot.append(panel);
    airLabPanelEl = panel;

    const collapseBtn = panel.querySelector('#btn-airlab-collapse');
    const setCollapsed = (next) => {
      airLabPanelCollapsed = Boolean(next);
      panel.classList.toggle('is-collapsed', airLabPanelCollapsed);
      if (collapseBtn) {
        collapseBtn.textContent = airLabPanelCollapsed ? '展开 ▾' : '收起 ▴';
        collapseBtn.setAttribute('aria-expanded', airLabPanelCollapsed ? 'false' : 'true');
      }
    };
    collapseBtn?.addEventListener('click', e => {
      e.stopPropagation();
      setCollapsed(!airLabPanelCollapsed);
    });
    const topPill = document.getElementById('airlab-top-pill');
    if (topPill && !topPill.dataset.toggleBound) {
      topPill.dataset.toggleBound = '1';
      topPill.addEventListener('click', () => setCollapsed(!airLabPanelCollapsed));
    }

    // 标题栏自由拖拽（自动限位在视口安全区内，绝不穿透至 3D 画布）
    const dragHandle = panel.querySelector('#airlab-panel-drag-handle');
    let dragState = null;
    dragHandle?.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target?.closest?.('#btn-airlab-collapse')) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = panel.getBoundingClientRect();
      dragState = {
        pointerId: e.pointerId,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
      };
      panel.classList.add('is-dragging');
      dragHandle.setPointerCapture?.(e.pointerId);
    });
    dragHandle?.addEventListener('pointermove', e => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      e.preventDefault();
      const hostRect = hostRoot === document.body
        ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
        : hostRoot.getBoundingClientRect();
      const w = panel.offsetWidth || 284;
      const h = panel.offsetHeight || 220;
      const topBarRect = document.getElementById('top-bar')?.getBoundingClientRect?.();
      const minTop = Math.max(48, Math.round(((topBarRect?.bottom ?? (hostRect.top + 48)) - hostRect.top) + 8));
      const maxLeft = Math.max(8, Math.round(hostRect.width - w - 8));
      const maxTop = Math.max(minTop, Math.round(hostRect.height - h - 8));
      const nextLeft = Math.max(8, Math.min(maxLeft, e.clientX - dragState.offsetX - hostRect.left));
      const nextTop = Math.max(minTop, Math.min(maxTop, e.clientY - dragState.offsetY - hostRect.top));
      panel.style.left = `${Math.round(nextLeft)}px`;
      panel.style.top = `${Math.round(nextTop)}px`;
      panel.style.right = 'auto';
    });
    const endDrag = (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      dragState = null;
      panel.classList.remove('is-dragging');
      try { dragHandle.releasePointerCapture?.(e.pointerId); } catch {}
    };
    dragHandle?.addEventListener('pointerup', endDrag);
    dragHandle?.addEventListener('pointercancel', endDrag);

    return panel;
  }

  function renderAirLabDebugPanel() {
    if (!isAirLabMode || !rt.v.airLabController) return;
    const panel = ensureAirLabDebugPanel();
    if (!panel) return;
    const d = rt.v.airLabController.getSummaryBadgeData();
    const u = combatSystem.heroUnits.find(it => it.id === combatSystem.selectedUnitId) || combatSystem.heroUnits[0];
    const fwTel = (u && u.fixedWingController === fixedWingBase) ? fixedWingBase.getUnitTelemetry(u) : null;
    const audioTel = airAudio?.getTelemetry?.() || null;

    panel.setAttribute('data-flight-state', d.flightState);
    panel.setAttribute('data-time-scale', String(d.timeScale));
    const setTele = (key, val) => {
      const el = panel.querySelector(`[data-airlab-telemetry="${key}"]`);
      if (el) el.textContent = val;
    };
    setTele('flight-state', d.flightStateLabel);
    setTele('bank-deg', `${Math.round(Math.abs(fwTel?.anim?.bankDeg || 0))}°`);
    setTele('vfx-drawcalls', d.vfxDrawCallsText);
    setTele('target-count', d.targetsText);
    setTele('time-scale', `${d.timeScale.toFixed(2)}×`);
    setTele('audio-peak', Number(audioTel?.maxObservedPeak || 0).toFixed(2));

    const groups = {
      range: [
        { txt: '刷静态靶', tip: '跑道主轴刷新 6 座装甲标靶', action: 'spawn-targets' },
        { txt: '刷尸群', tip: '跑道刷新 100 只单 DrawCall 模拟尸群', action: 'spawn-horde' },
        { txt: '重置', tip: '满弹复原战机、清除弹坑并刷新靶区', action: 'reset' },
      ],
      flight: [
        { txt: d.timeScale < 0.5 ? '1.0x常速' : '0.25x慢放', tip: '切换 0.25x 物理慢动作观察特效与姿态', action: 'slowmo', active: d.timeScale < 0.5 },
        { txt: d.fastApproachMode ? '近距入航✓' : '真实入航', tip: '开启后就近拉入航点方便看特效；关闭时严格真实物理转弯入航', action: 'fast-approach', active: d.fastApproachMode },
        { txt: '进场', tip: '演示进场切入标准航路（已撤离时可一键呼回）', action: 'approach', active: d.flightState === 'approach' },
        { txt: '盘旋', tip: '立即切回标准盘旋等待', action: 'orbit', active: d.flightState === 'orbit' },
        { txt: d.flightState === 'rtb' ? '取消撤离' : (d.flightState === 'evacuated' ? '呼回进场' : '撤离'), tip: 'T：加速爬升直飞战场边界撤离（飞离前再次点击可召回）', action: 'rtb', active: d.flightState === 'rtb' || d.flightState === 'evacuated' },
        { txt: '受击冒烟', tip: '模拟机体受击冒烟与低耐久状态', action: 'smoke', active: d.damagedSmokeActive },
        { txt: '强制坠毁', tip: '触发失控翻滚坠毁与撞地爆燃', action: 'crash', danger: true, active: d.flightState === 'crashing' || d.flightState === 'crashed' },
      ],
      tracer: [
        { txt: '红4:1', tip: '现实 4:1 Combat Mix（红曳光+HEI爆闪）', action: 'tracer-red', active: d.tracerColorMode === 'red' },
        { txt: '绿4:1', tip: '4:1 绿曳光混编', action: 'tracer-green', active: d.tracerColorMode === 'green' },
        { txt: '红绿混', tip: '4:1 红绿交替混编曳光', action: 'tracer-mixed', active: d.tracerColorMode === 'mixed' },
        { txt: '无曳光', tip: '极致写实美军无曳光 Combat Mix', action: 'tracer-none', active: d.tracerColorMode === 'none' },
      ],
      fuel: [
        { txt: '满油', tip: '重置为 100% 满油并解除低油/返航锁定', action: 'fuel-full', active: d.fuelPct >= 99 },
        { txt: '模拟低油', tip: '将余油设为当前动态 Bingo 红线 +5%，验证低油预警', action: 'fuel-low', active: d.bingoState === 'low' },
        { txt: '触发Bingo', tip: '将余油压低至动态 Bingo 红线下方，触发自动强制返航整备', action: 'fuel-bingo', danger: true, active: d.bingoState === 'bingo' || d.bingoState === 'rtb_bingo' },
        { txt: d.fuelPaused ? '已冻结✓' : '冻结耗油', tip: '暂停或恢复固定翼燃油消耗（便于长时调特效）', action: 'fuel-freeze', active: d.fuelPaused },
        { txt: d.autoRtbOnWinchester ? '弹罄自返✓' : '弹罄自返关', tip: '切换全对地弹药耗尽后是否自动返航（可按 T/右键召回）', action: 'toggle-auto-rtb-winchester', active: Boolean(d.autoRtbOnWinchester) },
        { txt: '清空弹药', tip: '一键打空全部对地弹药，验证 Winchester 弹罄提示与自动返航', action: 'deplete-ammo', danger: true, active: d.winchesterState !== 'nominal' },
      ],
    };

    const spec = u?.fixedWingSpec;
    const input = document.body.dataset.inputMode === 'gamepad'
      ? (document.body.dataset.gamepadStyle === 'xbox' ? 'xbox' : 'ps5') : 'kbm';
    const reconOnly = spec?.reconOnly;
    if (reconOnly || spec?.retainReconOnWinchester) groups.fuel = groups.fuel.filter(item =>
      item.action !== 'toggle-auto-rtb-winchester' && (!reconOnly || item.action !== 'deplete-ammo'));
    const sig = `${u?.slug}|${!!fwTel}|${input}|${!!reconOnly}|${!!spec?.retainReconOnWinchester}|${d.flightState}|${d.timeScale}|${d.fastApproachMode ? 1 : 0}|${d.damagedSmokeActive ? 1 : 0}|${d.tracerColorMode}|${d.bingoState}|${d.fuelPaused ? 1 : 0}|${d.fuelPct >= 99 ? 1 : 0}|${d.autoRtbOnWinchester ? 1 : 0}|${d.winchesterState}`;
    if (panel.dataset.btnSig === sig) return;
    panel.dataset.btnSig = sig;

    const { mix, rows, hint, side } = airLabLoadout(fwTel ? fixedWingBase.getWeaponsTelemetry(u) : [], input);
    const section = panel.querySelector('[data-airlab-loadout]');
    section.replaceChildren();
    section.hidden = !mix && !rows.length;
    if (mix || rows.length) {
      const title = document.createElement('span');
      title.className = 'scv-airlab-sec-lbl';
      const loadout = VEHICLE_DETAIL_OVERRIDES[u.slug]?.subTitle || '对地武器';
      title.textContent = mix ? mix.categoryLabel.replace(' 机炮', '') + ' 曳光混编'
        : side ? '左舷火控' : input === 'kbm' ? loadout : '攻击页 · ' + loadout;
      section.append(title);
      const body = document.createElement('div');
      body.dataset.airlabGroup = mix ? 'tracer' : 'weapons';
      body.className = mix ? 'scv-airlab-btn-grid is-4col' : 'scv-airlab-weapons';
      for (const { key, name, detail } of rows) {
        const row = document.createElement('div');
        const label = document.createElement('strong');
        const action = document.createElement('span');
        label.textContent = key + '  ' + name;
        action.textContent = detail;
        row.append(label, action);
        body.append(row);
      }
      if (rows.length) body.append(hint);
      section.append(body);
    }

    for (const [grpName, items] of Object.entries(groups)) {
      const box = panel.querySelector(`[data-airlab-group="${grpName}"]`);
      if (!box) continue;
      box.replaceChildren();
      for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = [
          'scv-airlab-btn',
          item.active ? 'is-active' : '',
          item.danger ? 'is-danger' : '',
        ].filter(Boolean).join(' ');
        btn.setAttribute('data-airlab-action', item.action);
        btn.title = item.tip;
        btn.textContent = item.txt;
        btn.addEventListener('click', () => rt.v.airLabController.executeAction(item.action));
        box.append(btn);
      }
    }
  }

  function syncAirLabHeaderBadges() {
    const topPill = document.getElementById('airlab-top-pill');
    const miniKpi = document.getElementById('airlab-mini-kpi');
    if (miniKpi) miniKpi.hidden = true;
    if (!isAirLabMode || !rt.v.airLabController) {
      if (topPill) topPill.hidden = true;
      return;
    }
    const d = rt.v.airLabController.getSummaryBadgeData();
    if (topPill) {
      topPill.hidden = Boolean(state.unitDetailOpen);
      const stEl = document.getElementById('airlab-top-state');
      const dcEl = document.getElementById('airlab-top-dc');
      const tgEl = document.getElementById('airlab-top-tgt');
      const scEl = document.getElementById('airlab-top-scale');
      if (stEl) stEl.textContent = d.flightStateLabel;
      if (dcEl) dcEl.textContent = d.vfxDrawCallsText;
      if (tgEl) tgEl.textContent = d.targetsText;
      if (scEl) scEl.textContent = `${d.timeScale.toFixed(2)}×`;
    }
    renderAirLabDebugPanel();
  }

  rt.fn.createCardEyeButton = createCardEyeButton;
  rt.fn.createGamepadFocalPanelEl = createGamepadFocalPanelEl;
  rt.fn.ensureDeckHoverController = ensureDeckHoverController;
  rt.fn.getControlGroupsSnapshot = getControlGroupsSnapshot;
  rt.fn.pickNextGroupEyeUnit = pickNextGroupEyeUnit;
  rt.fn.renderCgStrip = renderCgStrip;
  rt.fn.renderDeckPopover = renderDeckPopover;
  rt.fn.renderInspector = renderInspector;
  rt.fn.renderUnitDetailCard = renderUnitDetailCard;
  rt.fn.rescuePipFrameToHome = rescuePipFrameToHome;
  rt.fn.setUnitDetailOpen = setUnitDetailOpen;
  rt.fn.syncAirLabHeaderBadges = syncAirLabHeaderBadges;
  rt.fn.syncGamepadFocalPipDock = syncGamepadFocalPipDock;
  rt.fn.syncGamepadHudChrome = syncGamepadHudChrome;
  rt.fn.syncPipModeUi = syncPipModeUi;

  return {
    mount() {
    },
  };
}
