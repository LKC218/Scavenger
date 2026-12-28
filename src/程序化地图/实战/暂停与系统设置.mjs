import { createPauseDial } from './暂停转盘.mjs';
import { renderCommandGuide } from '../../交互系统/操作指南.mjs';
// 暂停菜单、系统设置与战败结算覆盖层（SCAV-119 拆解自 预览入口.html）
import {
  createBrandLogoSvg,
  createHudIconSvg,
  buildGamepadGlyphMarkup,
} from '/ui/图标与标绘.mjs';
import {
  attachPointerSpotlight,
  bindAllUiSelects,
  enhanceSegmentedFlip,
  loadUiPrefs,
  saveUiPrefs,
  playUiSfx,
  toggleOverlayMotion,
} from '/ui/交互控件.mjs';
import { normalizeMinimapThemeMode } from '/src/程序化地图/战术小地图.mjs';
import { mountSystemSettingsPanel } from '/src/界面规范/系统设置面板.mjs';
export function registerPauseAndSettingsModule(rt) {
  const {
    bloomPass,
    combatSystem,
    escStack,
    glassCtrl,
    isAirLabMode,
    isHordeLabMode,
    motionCtrl,
    params,
    pauseOverlayEl,
    roeBox,
    savedPrefs,
    sizeCtrl,
    spatialAudio,
    state,
    topAudioBtn,
    validDofModes,
  } = rt;
  const applyCardEconomyState = (...args) => rt.fn.applyCardEconomyState(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const renderCardDeck = (...args) => rt.fn.renderCardDeck(...args);
  const renderDeckPopover = (...args) => rt.fn.renderDeckPopover(...args);
  const renderMainScene = (...args) => rt.fn.renderMainScene(...args);
  const setAspectProfile = (...args) => rt.fn.setAspectProfile(...args);
  const setDeckExpanded = (...args) => rt.fn.setDeckExpanded(...args);
  const setDeployDrawerOpen = (...args) => rt.fn.setDeployDrawerOpen(...args);
  const setDeployInspectSlug = (...args) => rt.fn.setDeployInspectSlug(...args);
  const setEditorDrawerOpen = (...args) => rt.fn.setEditorDrawerOpen(...args);
  const setMinimapExpanded = (...args) => rt.fn.setMinimapExpanded(...args);
  const setMinimapThemeMode = (...args) => rt.fn.setMinimapThemeMode(...args);
  const setUnitDetailOpen = (...args) => rt.fn.setUnitDetailOpen(...args);
  const shouldEnforceEconomy = (...args) => rt.fn.shouldEnforceEconomy(...args);
  const shouldUseComposer = (...args) => rt.fn.shouldUseComposer(...args);
  const syncDeckGeometryAndWidth = (...args) => rt.fn.syncDeckGeometryAndWidth(...args);
  const syncLinearOutputMode = (...args) => rt.fn.syncLinearOutputMode(...args);
  const syncMinimapDockTheme = (...args) => rt.fn.syncMinimapDockTheme(...args);
  const syncTopbarEconomyUi = (...args) => rt.fn.syncTopbarEconomyUi(...args);

  let pauseCtrlModeFlip = null;
  function syncPauseFlipSliders() {
    pauseCtrlModeFlip?.update?.();
  }
  function syncPauseAudioUI() {
    const enabled = Boolean(rt.v.activePrefs.vehicleAudioEnabled);
    const topAudioBtn = document.getElementById('btn-top-audio');
    if (topAudioBtn) {
      topAudioBtn.replaceChildren(createHudIconSvg(enabled ? 'soundOn' : 'soundOff', { size: 17 }));
      topAudioBtn.classList.toggle('is-muted', !enabled);
      topAudioBtn.setAttribute('aria-pressed', String(enabled));
      topAudioBtn.title = enabled ? '点击静音引擎与无线电' : '已静音 · 点击恢复引擎与无线电';
    }
    const mutedPipBtn = document.getElementById('btn-top-muted-pip');
    if (mutedPipBtn) {
      mutedPipBtn.hidden = enabled;
    }
    rt.v.pauseSettingsCtrl?.syncFromPrefs?.(rt.v.activePrefs);
  }

  function setBloomEnabled(flag, { persist = true, notify = false } = {}) {
    state.bloomEnabled = Boolean(flag);
    bloomPass.enabled = state.bloomEnabled;
    const stillInComposer = shouldUseComposer();
    syncLinearOutputMode(stillInComposer);
    if (persist) {
      rt.v.activePrefs = saveUiPrefs({ bloomEnabled: state.bloomEnabled });
    }
    syncPauseAudioUI();
    if (state.manualLoop) renderMainScene();
    if (notify) {
      const offDesc = stillInComposer
        ? '不再增强亮部，保留其他画面效果'
        : '不再增强亮部';
      pushHudToast(
        `辉光 已${state.bloomEnabled ? '开启' : '关闭'}`,
        state.bloomEnabled ? '增强发光物体周围的光晕' : offDesc,
        state.bloomEnabled ? 'var(--ui-ch-ground)' : 'var(--ui-state-warn)',
      );
    }
    return state.bloomEnabled;
  }

  function setHeatShimmerEnabled(flag = true) {
    const enabled = Boolean(rt.v.activeVfxEngineRef?.setHeatShimmerEnabled?.(flag) ?? flag);
    syncLinearOutputMode(shouldUseComposer());
    if (state.manualLoop) renderMainScene();
    return enabled;
  }

  function setDofMode(mode = 'soft', { persist = true, notify = false } = {}) {
    const next = validDofModes.has(mode) ? mode : 'soft';
    state.dofMode = next;
    syncLinearOutputMode(shouldUseComposer());
    if (persist) {
      rt.v.activePrefs = saveUiPrefs({ dofMode: next });
    }
    syncPauseAudioUI();
    if (state.manualLoop) renderMainScene();
    if (notify) {
      const labels = { off: '关闭', soft: '柔和', standard: '标准' };
      pushHudToast(
        `远景自然景深已设为：${labels[next]}`,
        next === 'off' ? '远景不再虚化' : '仅柔化远景，前景单位保持清晰',
        next === 'off' ? 'var(--ui-state-warn)' : 'var(--ui-state-select)',
      );
    }
    return state.dofMode;
  }
  const defeatOverlayEl = document.getElementById('hud-defeat-overlay');
  const defeatReasonEl = document.getElementById('hud-defeat-reason');

  function setDefeatOverlayOpen(flag, { snap = null } = {}) {
    const next = Boolean(flag);
    rt.v.defeatOverlayOpen = next;
    if (defeatOverlayEl) defeatOverlayEl.hidden = !next;
    if (next) {
      const d = snap || combatSystem?.getEconomySnapshot?.() || {};
      if (defeatReasonEl) defeatReasonEl.textContent = d.defeatReason || '没有可用或在途的单位，剩余点数不足以部署增援。';
      const killsEl = document.getElementById('defeat-stat-kills');
      const zonesEl = document.getElementById('defeat-stat-zones');
      const spentEl = document.getElementById('defeat-stat-spent');
      const refundEl = document.getElementById('defeat-stat-refund');
      if (killsEl) killsEl.textContent = String(Math.round(d.killsRecorded || 0));
      if (zonesEl) zonesEl.textContent = (Array.isArray(d.capturedZones) && d.capturedZones.length) ? d.capturedZones.join(' / ') : '无';
      if (spentEl) spentEl.textContent = String(Math.round(d.totalSpent || 0));
      if (refundEl) refundEl.textContent = String(Math.round(d.totalRetreatRefunded || 0));
    }
    return rt.v.defeatOverlayOpen;
  }
  let pauseDevModalOpen = false;
  let pauseSigilMounted = false;
  let pauseDial;

  function resolvePauseModeSummaryText() {
    if (isAirLabMode) return 'AIR LAB · 靶场演训';
    if (isHordeLabMode) return 'HORDE LAB · 尸群实验';
    if (state.editorMode) return 'MAP WORKSHOP · 地图工坊';
    if (params.get('mode') === 'sandbox') return 'AIRBASE 9KM · 自由演训';
    return 'AIRBASE 9KM · 三区肃清';
  }

  function setPauseDevModalOpen(flag, { immediate = false } = {}) {
    pauseDevModalOpen = Boolean(flag);
    const bd = document.getElementById('pause-dev-backdrop');
    const modal = bd?.querySelector('.ui-dev-modal') || null;
    if (bd) toggleOverlayMotion(bd, modal, pauseDevModalOpen, { immediate });
  }

  function setPauseControlsOpen(flag, { immediate = false } = {}) {
    const next = Boolean(flag);
    rt.v.pauseControlsOpen = next;
    const layoutEl = pauseOverlayEl?.querySelector('.scv-pause-layout') || null;
    const drawer = document.getElementById('pause-drawer');
    const ctrlBtn = document.getElementById('pause-tab-controls');
    if (layoutEl) layoutEl.classList.toggle('is-controls-open', next);
    if (ctrlBtn) {
      ctrlBtn.classList.toggle('is-active', next);
      ctrlBtn.setAttribute('aria-pressed', String(next));
    }
    if (next) {
      setPauseDevModalOpen(false, { immediate: true });
    }
    if (drawer) {
      toggleOverlayMotion(null, drawer, next, { immediate });
      if (next) {
        syncPauseFlipSliders();
        requestAnimationFrame(() => syncPauseFlipSliders());
      }
    }
  }

  function setPauseTab(tabKey, { toggle = false } = {}) {
    if (tabKey === 'settings') {
      setPauseSettingsOpen(true);
      return;
    }
    if (tabKey === 'controls') {
      const next = toggle ? !rt.v.pauseControlsOpen : true;
      setPauseControlsOpen(next);
      return;
    }
    setPauseControlsOpen(false);
  }

  function setPauseCtrlMode(mode) {
    renderCommandGuide(pauseOverlayEl, rt.v.activePrefs);
    const m = mode === 'gamepad' ? 'gamepad' : 'kbm';
    const seg = document.getElementById('pause-ctrl-mode-seg');
    if (seg) {
      seg.querySelectorAll('[data-ctrl-mode]').forEach(btn => {
        const hit = btn.dataset.ctrlMode === m;
        btn.classList.toggle('active', hit);
        btn.setAttribute('aria-pressed', String(hit));
      });
    }
    const kbmGrid = document.getElementById('pause-ctrl-kbm');
    const gpGrid = document.getElementById('pause-ctrl-gamepad');
    if (kbmGrid) kbmGrid.hidden = m !== 'kbm';
    if (gpGrid) gpGrid.hidden = m !== 'gamepad';
    syncPauseFlipSliders();
  }

  function syncPauseLiveOverview() {
    const clockTxt = document.getElementById('hud-clock-val')?.textContent?.trim() || '00:00';
    const hordeTxt = document.getElementById('hud-horde-val')?.textContent?.trim() || '--';
    const rosterTxt = document.getElementById('hud-top-roster-val')?.textContent?.trim() || '0/50';
    const sitrepClock = document.getElementById('pause-sitrep-clock');
    const compactClock = document.getElementById('pause-compact-clock');
    const compactRoster = document.getElementById('pause-compact-roster');
    const sitrepMode = document.getElementById('pause-sitrep-mode');
    const modeEyebrow = document.getElementById('pause-mode-eyebrow');
    if (sitrepClock) sitrepClock.textContent = clockTxt;
    if (compactClock) compactClock.textContent = clockTxt;
    if (compactRoster) compactRoster.textContent = rosterTxt;
    if (sitrepMode) sitrepMode.textContent = resolvePauseModeSummaryText();
    if (modeEyebrow) {
      modeEyebrow.textContent = isAirLabMode
        ? 'AIR LAB // PAUSED'
        : (isHordeLabMode ? 'HORDE LAB // PAUSED' : (state.editorMode ? 'MAP WORKSHOP // PAUSED' : resolvePauseModeSummaryText()));
    }

    const units = Array.isArray(combatSystem?.heroUnits) ? combatSystem.heroUnits : [];
    let nGround = 0;
    let nHeli = 0;
    let nPlane = 0;
    for (const u of units) {
      if (!u || u.alive === false) continue;
      if (u.role === 'fixed_wing' || u.channel === 'plane') nPlane += 1;
      else if (u.role === 'heli' || u.role === 'attack_heli' || u.role === 'trans_heli' || u.channel === 'heli') nHeli += 1;
      else nGround += 1;
    }
    const fTotal = document.getElementById('pause-force-total');
    const fGround = document.getElementById('pause-force-ground');
    const fHeli = document.getElementById('pause-force-heli');
    const fPlane = document.getElementById('pause-force-plane');
    const fHorde = document.getElementById('pause-force-horde');
    if (fTotal) fTotal.textContent = rosterTxt;
    if (fGround) fGround.textContent = String(nGround);
    if (fHeli) fHeli.textContent = String(nHeli);
    if (fPlane) fPlane.textContent = String(nPlane);
    if (fHorde) fHorde.textContent = hordeTxt;

    for (const zid of ['A', 'B', 'C']) {
      const srcChip = document.querySelector(`#hud-zones-strip [data-zone-id="${zid}"]`);
      const row = document.querySelector(`#pause-zone-grid [data-pause-zone="${zid}"]`);
      const cz = document.querySelector(`#pause-compact-zones [data-compact-zone="${zid}"]`);
      const metaTxt = srcChip?.querySelector('.scv-zone-meta')?.textContent?.trim() || '';
      const isCleared = Boolean(srcChip?.classList.contains('is-cleared') || srcChip?.classList.contains('is-safe'));
      const isHostile = Boolean(srcChip?.classList.contains('is-hostile') || srcChip?.classList.contains('is-danger'));
      const isActive = Boolean(srcChip?.classList.contains('is-active') || srcChip?.classList.contains('is-contested'));
      const stateCls = isCleared ? 'is-cleared' : (isHostile ? 'is-hostile' : (isActive ? 'is-active' : 'is-pending'));
      const pctMatch = metaTxt.match(/(\d+)\s*%/);
      const pct = isCleared ? 100 : (pctMatch ? Math.min(100, Math.max(0, Number(pctMatch[1]))) : (isActive ? 50 : (isHostile ? 18 : 0)));
      const statLabel = isCleared ? '已肃清' : (metaTxt || (isActive ? '交战中' : (isHostile ? '敌控' : '待侦察')));
      if (row) {
        row.classList.remove('is-pending', 'is-active', 'is-cleared', 'is-hostile');
        row.classList.add(stateCls);
        const statEl = row.querySelector('[data-zone-stat]');
        const fillEl = row.querySelector('[data-zone-fill]');
        if (statEl) statEl.textContent = statLabel;
        if (fillEl) fillEl.style.width = `${pct}%`;
      }
      if (cz) {
        cz.classList.remove('is-pending', 'is-active', 'is-cleared', 'is-hostile');
        cz.classList.add(stateCls);
        cz.textContent = `${zid}${isCleared ? '✓' : (metaTxt ? ` ${metaTxt}` : '')}`;
      }
    }
  }

  function setPauseSettingsOpen(flag, { immediate = false } = {}) {
    const next = Boolean(flag);
    rt.v.pauseSettingsOpen = next;
    const layoutEl = pauseOverlayEl?.querySelector('.scv-pause-layout') || null;
    const shellEl = document.getElementById('pause-settings-shell');
    if (layoutEl) layoutEl.hidden = next;
    if (shellEl) shellEl.hidden = !next;
    pauseOverlayEl?.classList.toggle('is-settings-open', next);
    if (next) {
      setPauseControlsOpen(false, { immediate: true });
      setPauseDevModalOpen(false, { immediate: true });
      document.querySelectorAll('[data-pause-tab]').forEach(btn => {
        const hit = btn.dataset.pauseTab === 'settings';
        btn.classList.toggle('is-active', hit);
        btn.setAttribute('aria-pressed', String(hit));
      });
      rt.v.pauseSettingsCtrl?.open?.({ animate: !immediate && !motionCtrl.isReduced() });
    } else {
      rt.v.pauseSettingsCtrl?.close?.();
      setPauseControlsOpen(false, { immediate: true });
      document.querySelectorAll('[data-pause-tab]').forEach(btn => {
        btn.classList.remove('is-active');
        btn.setAttribute('aria-pressed', 'false');
      });
      syncPauseLiveOverview();
    }
  }

  function setPaused(flag) {
    state.paused = Boolean(flag);
    if (state.paused) rt.gunship?.release();
    spatialAudio?.setPaused(state.paused);
    if (document.documentElement.dataset.fieldHud && state.paused) {
      pauseDial ??= createPauseDial();
      pauseDial.show();
    } else pauseDial?.hide();
    const layoutEl = pauseOverlayEl?.querySelector('.scv-pause-layout') || null;
    const pauseBladeEl = document.getElementById('pause-blade') || pauseOverlayEl?.querySelector('.ui-pause-blade') || null;
    if (pauseOverlayEl) {
      toggleOverlayMotion(pauseOverlayEl, pauseBladeEl, state.paused);
    }
    const pBtn = document.getElementById('hud-pause-btn');
    pBtn?.classList.toggle('is-paused', state.paused);
    if (state.paused) {
      if (!pauseSigilMounted) {
        const sigilEl = document.getElementById('pause-brand-sigil');
        if (sigilEl) {
          sigilEl.replaceChildren(createBrandLogoSvg({ variant: 'sigil', size: 24 }));
          pauseSigilMounted = true;
        }
      }
      setPauseControlsOpen(false, { immediate: true });
      setPauseDevModalOpen(false, { immediate: true });
      setPauseSettingsOpen(false, { immediate: true });
      setPauseCtrlMode(document.body.dataset.inputMode === 'gamepad' ? 'gamepad' : 'kbm');
      syncPauseAudioUI();
      syncPauseLiveOverview();
      syncPauseFlipSliders();
      requestAnimationFrame(() => syncPauseFlipSliders());
      if (layoutEl) {
        if (motionCtrl.isReduced()) {
          layoutEl.classList.add('is-pause-ready');
        } else {
          layoutEl.classList.remove('is-pause-ready');
          void layoutEl.offsetWidth;
          requestAnimationFrame(() => {
            if (state.paused) layoutEl.classList.add('is-pause-ready');
          });
        }
      }
    } else {
      setPauseControlsOpen(false, { immediate: true });
      setPauseSettingsOpen(false, { immediate: true });
      setPauseDevModalOpen(false, { immediate: true });
    }
    const summary = document.getElementById('pause-tele-summary');
    if (summary) {
      summary.textContent = `540p ${state.aspectKey} (${state.internalWidth}×${state.internalHeight}) · (${state.center.x.toFixed(0)}, ${state.center.z.toFixed(0)}) · ${state.span.toFixed(0)}m`;
    }
  }

  function syncHudRestoreChipLabel() {
    const restoreBtn = document.getElementById('hud-restore-chip');
    if (!restoreBtn) return;
    const inGp = document.body.dataset.inputMode === 'gamepad';
    const style = document.body.dataset.gamepadStyle === 'xbox' ? 'xbox' : 'ps5';
    if (inGp) {
      restoreBtn.innerHTML = `${buildGamepadGlyphMarkup('cancel', { style, size: 14 })}<span>恢复界面（或 Options / 长按 Create）</span>`;
    } else {
      restoreBtn.innerHTML = `<span class="ui-keycap">F5</span><span>恢复界面</span>`;
    }
  }

  function setHudHidden(flag) {
    state.hudHidden = Boolean(flag);
    document.getElementById('hud-grid')?.classList.toggle('is-hidden-hud', state.hudHidden);
    const restoreBtn = document.getElementById('hud-restore-chip');
    if (restoreBtn) {
      syncHudRestoreChipLabel();
      restoreBtn.hidden = !state.hudHidden;
    }
  }

  rt.fn.setBloomEnabled = setBloomEnabled;
  rt.fn.setDefeatOverlayOpen = setDefeatOverlayOpen;
  rt.fn.setDofMode = setDofMode;
  rt.fn.setHeatShimmerEnabled = setHeatShimmerEnabled;
  rt.fn.setHudHidden = setHudHidden;
  rt.fn.setPauseControlsOpen = setPauseControlsOpen;
  rt.fn.setPauseCtrlMode = setPauseCtrlMode;
  rt.fn.setPauseDevModalOpen = setPauseDevModalOpen;
  rt.fn.setPauseSettingsOpen = setPauseSettingsOpen;
  rt.fn.setPauseTab = setPauseTab;
  rt.fn.setPaused = setPaused;
  rt.fn.syncHudRestoreChipLabel = syncHudRestoreChipLabel;
  rt.fn.syncPauseAudioUI = syncPauseAudioUI;

  return {
    mountEarly() {
      pauseCtrlModeFlip = enhanceSegmentedFlip(document.getElementById('pause-ctrl-mode-seg'));
      attachPointerSpotlight('.scv-pause-nav-row', document.getElementById('pause-blade'));
      syncPauseAudioUI();

      if (spatialAudio) {
        const tryUnlockSpatialAudio = event => {
          if (spatialAudio.enabled && !spatialAudio.runtime?.unlocked) {
            const enterSight = rt.gunship?.selected && (event.code === 'KeyO'
              || event.target?.closest?.('#hud-pip-frame,[data-cmd-key="O"]'));
            spatialAudio.unlockByGesture({ asyncOutput: Boolean(enterSight) });
          }
        };
        window.addEventListener('pointerdown', tryUnlockSpatialAudio, { capture: true, passive: true });
        window.addEventListener('keydown', tryUnlockSpatialAudio, { capture: true, passive: true });
      }
    },
    mountLate() {
      const btnDefeatRestartEl = document.getElementById('btn-defeat-restart');
      if (params.get('mode') === 'sandbox' && !state.editorMode) {
        combatSystem.applyEconomySandbox('set_infinite', { enabled: true });
        syncTopbarEconomyUi();
      }

      // 重新走冷启动，清空时钟、尸群、在途任务与本局编组，保留战前编队及偏好。
      btnDefeatRestartEl?.addEventListener('click', () => window.location.reload());
      if (combatSystem?.getEconomyRunner?.()) {
        combatSystem.getEconomyRunner().onDefeat = (snap) => {
          if (shouldEnforceEconomy()) {
            setDefeatOverlayOpen(true, { snap });
          }
        };
        combatSystem.subscribeEconomy((snap) => {
          syncTopbarEconomyUi(snap);
          if (state.deployOpen) {
            const ecoSig = `${Boolean(snap.sandboxInfinitePoints)}_${Math.floor(Number(snap.balance) || 0)}_${snap.readyFixedWingCount || 0}`;
            if (ecoSig !== rt.v.lastCardEcoSignature) {
              rt.v.lastCardEcoSignature = ecoSig;
              const listEl = document.getElementById('deploy-vehicle-list');
              if (listEl) {
                const catalogMap = new Map(rt.v.deployCatalogCache.map(it => [it.slug, it]));
                listEl.querySelectorAll('.ui-portrait-card[data-slug]').forEach(card => {
                  const rec = catalogMap.get(card.dataset.slug);
                  if (rec) applyCardEconomyState(card, rec);
                });
              }
            }
          }
        });
      }

      // 严格 LIFO 注册 ESC 回退层：下拉选框 -> 全屏设置双刃 -> 操作指南图层 -> 暂停研发弹窗 -> 暂停主刃 -> 抽屉 -> 详情卡 -> 卡片坞展开矩阵 -> 交互模式栈
      escStack.register('defeat-overlay', () => Boolean(rt.v.defeatOverlayOpen), () => setDefeatOverlayOpen(false));
      escStack.register('pause-overlay', () => Boolean(state.paused && !pauseOverlayEl?.classList.contains('is-leaving')), () => setPaused(false));
      escStack.register('editor-drawer', () => state.editorMode, () => setEditorDrawerOpen(false));
      escStack.register('deploy-drawer', () => state.deployOpen, () => setDeployDrawerOpen(false));
      escStack.register('deploy-inspect-pane', () => Boolean(state.deployOpen && rt.v.deployInspectSlug), () => setDeployInspectSlug(null, { toggle: false }));
      escStack.register('unit-detail-card', () => Boolean(state.unitDetailOpen), () => setUnitDetailOpen(false));
      escStack.register('minimap-expanded', () => Boolean(state.minimapExpanded), () => setMinimapExpanded(false));
      escStack.register('deck-expanded', () => Boolean(state.deckExpanded), () => setDeckExpanded(false));
      escStack.register('deck-popover', () => Boolean(state.openPopoverKey), () => {
        state.openPopoverKey = null;
        renderDeckPopover();
      });
      const selectCtrl = bindAllUiSelects(document.getElementById('hud-grid') || document, {escStack, dropupThreshold: 240});
      escStack.register('pause-dev-modal', () => Boolean(state.paused && pauseDevModalOpen && !document.getElementById('pause-dev-backdrop')?.classList.contains('is-leaving')), () => setPauseDevModalOpen(false));
      escStack.register(
        'pause-controls-drawer',
        () => Boolean(state.paused && !rt.v.pauseSettingsOpen && rt.v.pauseControlsOpen),
        () => {
          playUiSfx('back', { resume: true });
          setPauseControlsOpen(false);
        },
      );
      escStack.register(
        'pause-settings-shell',
        () => Boolean(state.paused && rt.v.pauseSettingsOpen),
        () => {
          playUiSfx('back', { resume: true });
          setPauseSettingsOpen(false);
        },
      );
      rt.v.pauseSettingsCtrl = mountSystemSettingsPanel(document.getElementById('pause-settings-shell'), {
        mode: 'battle',
        idPrefix: 'pause-set',
        idOverrides: {
          dsAuth: 'pause-dualsense-auth',
          vehAudioToggle: 'pause-veh-audio-toggle',
          vehVolRange: 'pause-veh-vol-range',
          vehVolTxt: 'pause-veh-vol-txt',
        },
        backLabel: '返回暂停',
        backTitle: '返回暂停菜单 (ESC)',
        headerNavHtml: '<span class="ui-settings-context-tag ui-mono">战局已暂停 · 实时生效</span>',
        escStack,
        sizeCtrl,
        motionCtrl,
        glassCtrl,
        isActive: () => Boolean(state.paused && rt.v.pauseSettingsOpen),
        notify: (title, detail = '', tone = 'select') => {
          const color = tone === 'ground'
            ? 'var(--ui-ch-ground)'
            : (tone === 'warn' ? 'var(--ui-state-warn)' : 'var(--ui-state-select)');
          pushHudToast(title, detail, color);
        },
        onBack: () => {
          playUiSfx('back', { resume: true });
          setPauseSettingsOpen(false);
        },
        onPrefsApplied: (changedKeys, nextPrefs) => {
          const next = nextPrefs || loadUiPrefs();
          const keySet = new Set(Array.isArray(changedKeys) ? changedKeys : Object.keys(next));
          rt.v.activePrefs = { ...rt.v.activePrefs, ...next };
          if (keySet.has('aspect') && next.aspect && next.aspect !== state.aspectKey) {
            setAspectProfile(next.aspect);
          }
          if (keySet.has('uiSize')) {
            requestAnimationFrame(() => {
              renderCardDeck({ metricsOnly: false });
              const curCnt = (state.deckExpanded && state.deckExpandView === 'single')
                ? rt.v.lastDeckSingleUnits.length
                : rt.v.lastDeckGroups.length;
              syncDeckGeometryAndWidth(curCnt);
              rt.v.pauseSettingsCtrl?.syncFlips?.();
            });
          }
          if (keySet.has('bloomEnabled') && typeof next.bloomEnabled === 'boolean' && next.bloomEnabled !== state.bloomEnabled) {
            setBloomEnabled(next.bloomEnabled, { persist: false, notify: false });
          }
          if (keySet.has('dofMode') && validDofModes.has(next.dofMode) && next.dofMode !== state.dofMode) {
            setDofMode(next.dofMode, { persist: false, notify: false });
          }
          if (keySet.has('minimapThemeMode')) {
            const nextMm = normalizeMinimapThemeMode(next.minimapThemeMode);
            if (nextMm !== state.minimapThemeMode) {
              setMinimapThemeMode(nextMm, { persist: false, notify: false });
            } else {
              syncMinimapDockTheme();
            }
          }
          if (keySet.has('vehicleAudioEnabled')) {
            spatialAudio?.setEnabled(Boolean(next.vehicleAudioEnabled), { fromGesture: true });
          }
          if (keySet.has('vehicleAudioVolume') && Number.isFinite(Number(next.vehicleAudioVolume))) {
            spatialAudio?.setVolume(Number(next.vehicleAudioVolume));
          }
          if (next.hudGlassMode) {
            glassCtrl.setMode(next.hudGlassMode, { silent: true });
          }
          syncPauseAudioUI();
          syncMinimapDockTheme();
        },
      });
      roeBox?.addEventListener('ui-select-change', e => {
        const selIds = combatSystem.selectedIds.size ? [...combatSystem.selectedIds] : [combatSystem.selectedUnitId];
        const targets = combatSystem.heroUnits.filter(it => selIds.includes(it.id) && it.role !== 'fixed_wing');
        for (const u of targets) u.roe = e.detail.value;
        if (targets.length) {
          pushHudToast(`${targets.length > 1 ? `${targets.length} 个单位` : targets[0].shortName} 交战规则`, e.detail.label);
        }
      });
    },
  };
}
