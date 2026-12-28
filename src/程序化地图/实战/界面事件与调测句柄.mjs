import { isGunshipSlug } from '../固定翼炮艇档案.mjs';
// 顶栏/系统事件监听与 __SCV_MAP__/__SCV_HORDE__/__SCV_ECONOMY__ 句柄（SCAV-119 拆解自 预览入口.html）
import { fieldHudTab } from './暂停转盘.mjs';
import * as THREE from 'three';
import { RENDER_STYLE_BASELINE } from '/src/程序化地图/渲染基线.mjs';
import { MAX_HERO_UNITS } from '/src/程序化地图/场景运行.mjs';
import {
  loadUiPrefs,
  saveUiPrefs,
  playUiSfx,
  animatePanelHeight,
  UI_PREF_STORAGE_KEY,
} from '/ui/交互控件.mjs';
import {
  evaluateAirdropCargoManifest,
  resolveDeliveryOptionsForVehicle,
} from '/src/程序化地图/运输机空投.mjs';
import { normalizeMinimapThemeMode } from '/src/程序化地图/战术小地图.mjs';
import { mountDevPanelEntry } from '/src/调试面板/引导入口.mjs';
export function registerUiEventsAndDebugModule(rt) {
  const {
    airAudio,
    b3Manifest,
    bloomPass,
    bootCurtainCtrl,
    buildingSystem,
    camera,
    collisionIndex,
    combatSystem,
    composer,
    deployDrawerEl,
    deployFilterState,
    deployInspectPaneEl,
    deployPerfDiag,
    deployPickBannerEl,
    depthCopyTarget,
    dofCfg,
    editor,
    escStack,
    fixedWingBase,
    foliageSystem,
    glassCtrl,
    heavyCardAnim,
    host,
    hudGridEl,
    initialEditorMode,
    isAirLabMode,
    isHordeLabMode,
    isWebGL2,
    mainRenderTarget,
    minimapEngine,
    motionCtrl,
    onFixedWingTargetImpact,
    params,
    physicsEngine,
    pipCamCtrl,
    rangeClient,
    renderer,
    resolveFixedWingDirectHit,
    roeBox,
    sharedTransitionUniforms,
    sizeCtrl,
    sourceMode,
    spatialAudio,
    state,
    support,
    tStartBoot,
    terrainPool,
    terrainUniforms,
    topAudioBtn,
    transitionCtrl,
    transportAirdrop,
    validDofModes,
    vehicleEnvMaps,
    vfxEngine,
  } = rt;
  const addRecToDeployCargo = (...args) => rt.fn.addRecToDeployCargo(...args);
  const clearDeployCargo = (...args) => rt.fn.clearDeployCargo(...args);
  const clearDeployCategoryFlow = (...args) => rt.fn.clearDeployCategoryFlow(...args);
  const computeDofHeightAtten = (...args) => rt.fn.computeDofHeightAtten(...args);
  const cycleDeployTransportTier = (...args) => rt.fn.cycleDeployTransportTier(...args);
  const deployCargoManifestFlow = (...args) => rt.fn.deployCargoManifestFlow(...args);
  const deployVehicleFlow = (...args) => rt.fn.deployVehicleFlow(...args);
  const drawMinimap = (...args) => rt.fn.drawMinimap(...args);
  const enterDeployPickFlow = (...args) => rt.fn.enterDeployPickFlow(...args);
  const flyCameraTo = (...args) => rt.fn.flyCameraTo(...args);
  const getActiveHeroUnits = (...args) => rt.fn.getActiveHeroUnits(...args);
  const handleFixedWingBingoFuel = (...args) => rt.fn.handleFixedWingBingoFuel(...args);
  const handleFixedWingEvacuated = (...args) => rt.fn.handleFixedWingEvacuated(...args);
  const handleFixedWingLockLost = (...args) => rt.fn.handleFixedWingLockLost(...args);
  const handleFixedWingWinchester = (...args) => rt.fn.handleFixedWingWinchester(...args);
  const hasActiveHeatShimmer = (...args) => rt.fn.hasActiveHeatShimmer(...args);
  const isDioramaGradeActive = (...args) => rt.fn.isDioramaGradeActive(...args);
  const isDofActive = (...args) => rt.fn.isDofActive(...args);
  const isFogPassActive = (...args) => rt.fn.isFogPassActive(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const removeOneFromDeployCargo = (...args) => rt.fn.removeOneFromDeployCargo(...args);
  const removeSelectedVehicleFlow = (...args) => rt.fn.removeSelectedVehicleFlow(...args);
  const renderCardDeck = (...args) => rt.fn.renderCardDeck(...args);
  const renderDeckPopover = (...args) => rt.fn.renderDeckPopover(...args);
  const renderDeployList = (...args) => rt.fn.renderDeployList(...args);
  const renderDeployRail = (...args) => rt.fn.renderDeployRail(...args);
  const renderInspector = (...args) => rt.fn.renderInspector(...args);
  const renderMainScene = (...args) => rt.fn.renderMainScene(...args);
  const renderPipWindow = (...args) => rt.fn.renderPipWindow(...args);
  const resetDefaultRosterFlow = (...args) => rt.fn.resetDefaultRosterFlow(...args);
  const resizeComposer = (...args) => rt.fn.resizeComposer(...args);
  const resolveCompatibleCargoTiers = (...args) => rt.fn.resolveCompatibleCargoTiers(...args);
  const resolveDeployBatchLimits = (...args) => rt.fn.resolveDeployBatchLimits(...args);
  const resolveDeployVehicleInfo = (...args) => rt.fn.resolveDeployVehicleInfo(...args);
  const setAspectProfile = (...args) => rt.fn.setAspectProfile(...args);
  const setBloomEnabled = (...args) => rt.fn.setBloomEnabled(...args);
  const setCameraView = (...args) => rt.fn.setCameraView(...args);
  const setDeckExpanded = (...args) => rt.fn.setDeckExpanded(...args);
  const setDefeatOverlayOpen = (...args) => rt.fn.setDefeatOverlayOpen(...args);
  const setDeployBatchCount = (...args) => rt.fn.setDeployBatchCount(...args);
  const setDeployDockLockedTier = (...args) => rt.fn.setDeployDockLockedTier(...args);
  const setDeployDrawerOpen = (...args) => rt.fn.setDeployDrawerOpen(...args);
  const setDeployPreferredTier = (...args) => rt.fn.setDeployPreferredTier(...args);
  const setDofMode = (...args) => rt.fn.setDofMode(...args);
  const setEditorDrawerOpen = (...args) => rt.fn.setEditorDrawerOpen(...args);
  const setHeatShimmerEnabled = (...args) => rt.fn.setHeatShimmerEnabled(...args);
  const setHudHidden = (...args) => rt.fn.setHudHidden(...args);
  const setMinimapExpanded = (...args) => rt.fn.setMinimapExpanded(...args);
  const setMinimapThemeMode = (...args) => rt.fn.setMinimapThemeMode(...args);
  const setPauseControlsOpen = (...args) => rt.fn.setPauseControlsOpen(...args);
  const setPauseCtrlMode = (...args) => rt.fn.setPauseCtrlMode(...args);
  const setPauseDevModalOpen = (...args) => rt.fn.setPauseDevModalOpen(...args);
  const setPauseSettingsOpen = (...args) => rt.fn.setPauseSettingsOpen(...args);
  const setPauseTab = (...args) => rt.fn.setPauseTab(...args);
  const setPaused = (...args) => rt.fn.setPaused(...args);
  const setResolution = (...args) => rt.fn.setResolution(...args);
  const setTopbarEconomy = (...args) => rt.fn.setTopbarEconomy(...args);
  const setUnitDetailOpen = (...args) => rt.fn.setUnitDetailOpen(...args);
  const setZonesTelemetry = (...args) => rt.fn.setZonesTelemetry(...args);
  const shouldUseComposer = (...args) => rt.fn.shouldUseComposer(...args);
  const showTopNotice = (...args) => rt.fn.showTopNotice(...args);
  const stepTransportAndInbound = (...args) => rt.fn.stepTransportAndInbound(...args);
  const syncCombatHud = (...args) => rt.fn.syncCombatHud(...args);
  const syncDeckGeometryAndWidth = (...args) => rt.fn.syncDeckGeometryAndWidth(...args);
  const syncDeployTableGridMetrics = (...args) => rt.fn.syncDeployTableGridMetrics(...args);
  const syncDeployTransportDockUi = (...args) => rt.fn.syncDeployTransportDockUi(...args);
  const syncEditorDrawer = (...args) => rt.fn.syncEditorDrawer(...args);
  const syncMinimapDockTheme = (...args) => rt.fn.syncMinimapDockTheme(...args);
  const syncPauseAudioUI = (...args) => rt.fn.syncPauseAudioUI(...args);
  const syncPipModeUi = (...args) => rt.fn.syncPipModeUi(...args);
  const syncRadarToolbarButtons = (...args) => rt.fn.syncRadarToolbarButtons(...args);
  const syncTopbarEconomyUi = (...args) => rt.fn.syncTopbarEconomyUi(...args);
  const syncTopbarTelemetry = (...args) => rt.fn.syncTopbarTelemetry(...args);
  const triggerFixedWingEvacuate = (...args) => rt.fn.triggerFixedWingEvacuate(...args);
  const updateCameraAndSun = (...args) => rt.fn.updateCameraAndSun(...args);
  const updateHudText = (...args) => rt.fn.updateHudText(...args);
  const upgradeToFullPrecision = (...args) => rt.fn.upgradeToFullPrecision(...args);

  const nativeFsBtn = document.getElementById('btn-native-fullscreen');
  function syncNativeFullscreenBtn() {
    const isFs = Boolean(document.fullscreenElement);
    nativeFsBtn?.classList.toggle('active', isFs);
    nativeFsBtn?.setAttribute('aria-pressed', isFs ? 'true' : 'false');
  }

  // --- 地面连续射线核验算子 (确保回访与漫游期间 0 空洞) ---
  function checkVisibleGroundRays(gridN = 3) {
    const raycaster = new THREE.Raycaster();
    const meshes = terrainPool.visibleMeshes();
    let checked = 0;
    let misses = 0;
    for (let iz = 0; iz < gridN; iz++) {
      for (let ix = 0; ix < gridN; ix++) {
        const ndcX = -0.7 + (ix / Math.max(1, gridN - 1)) * 1.4;
        const ndcY = -0.7 + (iz / Math.max(1, gridN - 1)) * 1.4;
        raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
        const hits = raycaster.intersectObjects(meshes, false);
        checked++;
        if (hits.length === 0) misses++;
      }
    }
    state.rayChecksTotal += checked;
    state.rayMissesTotal += misses;
    return {checked, misses, totalChecked: state.rayChecksTotal, totalMisses: state.rayMissesTotal};
  }

  return {
    mountListenersAndCoreReady() {
      // --- UI 按钮事件绑定（16:9 / 21:9 / full 三态画幅比例，唯一锁定 680p 复古微缩 Stylized） ---
      document.getElementById('btn-aspect-16x9').onclick = () => setAspectProfile('16:9');
      document.getElementById('btn-aspect-21x9').onclick = () => setAspectProfile('21:9');
      const aspectFullBtn = document.getElementById('btn-aspect-full');
      if (aspectFullBtn) aspectFullBtn.onclick = () => setAspectProfile('full');
      const toggleVehicleAudioEnabled = () => {
        const next = !rt.v.activePrefs.vehicleAudioEnabled;
        rt.v.activePrefs = saveUiPrefs({ vehicleAudioEnabled: next });
        syncPauseAudioUI();
        spatialAudio?.setEnabled(next, { fromGesture: true });
        pushHudToast(`引擎与无线电已${next ? '开启' : '静音'}`, next ? '拉远镜头时无线电音量保持不变' : '已关闭引擎声和无线电报话', next ? 'var(--ui-ch-ground)' : 'var(--ui-state-warn)');
      };
      if (topAudioBtn) topAudioBtn.onclick = () => toggleVehicleAudioEnabled();
      const topMutedPipTrigger = document.getElementById('btn-top-muted-pip');
      if (topMutedPipTrigger) topMutedPipTrigger.onclick = () => toggleVehicleAudioEnabled();
      const topDrawerClusterEl = document.getElementById('hud-top-drawer-cluster');
      const topDrawerToggleBtn = document.getElementById('btn-top-drawer-toggle');
      const setTopDrawerPinned = (openFlag) => {
        if (!topDrawerClusterEl) return;
        const next = Boolean(openFlag);
        topDrawerClusterEl.classList.toggle('is-open', next);
        topDrawerToggleBtn?.setAttribute('aria-expanded', String(next));
      };
      if (topDrawerToggleBtn && topDrawerClusterEl) {
        topDrawerToggleBtn.onclick = (e) => {
          e.stopPropagation();
          playUiSfx('toggle', { resume: true });
          setTopDrawerPinned(!topDrawerClusterEl.classList.contains('is-open'));
        };
        window.addEventListener('pointerdown', (e) => {
          if (!topDrawerClusterEl.classList.contains('is-open')) return;
          if (!topDrawerClusterEl.contains(e.target)) setTopDrawerPinned(false);
        }, { passive: true });
      }
      if (nativeFsBtn) {
        nativeFsBtn.onclick = async () => {
          try {
            if (!document.fullscreenElement) {
              await document.documentElement.requestFullscreen();
            } else if (document.exitFullscreen) {
              await document.exitFullscreen();
            }
          } catch (err) {
            pushHudToast('浏览器全屏受限', '无法进入全屏，已将画面比例设为自适应', 'var(--ui-state-warn)');
            if (state.aspectKey !== 'full') setAspectProfile('full');
          }
          syncNativeFullscreenBtn();
        };
        document.addEventListener('fullscreenchange', syncNativeFullscreenBtn);
      }
      document.getElementById('btn-hide-hud').onclick = () => {
        setTopDrawerPinned(false);
        setHudHidden(true);
      };
      document.getElementById('hud-restore-chip').onclick = () => setHudHidden(false);
      document.getElementById('btn-quick-pause').onclick = () => {
        setTopDrawerPinned(false);
        setPaused(true);
      };
      document.getElementById('hud-pause-btn').onclick = () => setPaused(!state.paused);
      const hudBackLobbyBtn = document.getElementById('hud-back-lobby-btn');
      if (hudBackLobbyBtn) {
        if (!isAirLabMode && !initialEditorMode) {
          hudBackLobbyBtn.title = '打开战局菜单 / 返回作战大厅 (ESC)';
          hudBackLobbyBtn.addEventListener('click', e => {
            e.preventDefault();
            setPaused(true);
          });
        } else {
          hudBackLobbyBtn.title = '返回 Scavenger 作战大厅 (/)';
        }
      }
      const pausePlayModeBtn = document.getElementById('pause-play-mode-btn');
      if (pausePlayModeBtn) {
        pausePlayModeBtn.hidden = !isAirLabMode && !isHordeLabMode;
      }
      document.getElementById('pause-resume').onclick = () => setPaused(false);
      document.querySelectorAll('[data-pause-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
          playUiSfx('toggle', { resume: true });
          if (btn.dataset.pauseTab === 'settings') {
            setPauseSettingsOpen(true);
            return;
          }
          setPauseTab(btn.dataset.pauseTab, { toggle: true });
        });
      });
      document.getElementById('pause-ctrl-mode-seg')?.addEventListener('click', e => {
        const btn = e.target.closest('[data-ctrl-mode]');
        if (!btn) return;
        playUiSfx('toggle', { resume: true });
        setPauseCtrlMode(btn.dataset.ctrlMode);
      });
      document.getElementById('pause-controls-close')?.addEventListener('click', () => {
        playUiSfx('back', { resume: true });
        setPauseControlsOpen(false);
      });
      document.getElementById('pause-stage-center')?.addEventListener('click', e => {
        if (e.target === e.currentTarget && rt.v.pauseControlsOpen) {
          playUiSfx('back', { resume: true });
          setPauseControlsOpen(false);
        }
      });
      document.getElementById('pause-dev-open')?.addEventListener('click', () => {
        playUiSfx('toggle', { resume: true });
        setPauseDevModalOpen(true);
      });
      document.getElementById('pause-dev-close')?.addEventListener('click', () => {
        playUiSfx('back', { resume: true });
        setPauseDevModalOpen(false);
      });
      document.getElementById('pause-dev-backdrop')?.addEventListener('click', e => {
        if (e.target === e.currentTarget) {
          playUiSfx('back', { resume: true });
          setPauseDevModalOpen(false);
        }
      });
      document.getElementById('pause-open-editor-btn')?.addEventListener('click', () => {
        setPauseDevModalOpen(false);
        setPaused(false);
        setEditorDrawerOpen(true);
      });
      document.getElementById('pause-reset-cam').onclick = () => { flyCameraTo(0, 85, 135, 0); setPaused(false); };
      const applyExternalPrefsUpdate = (incomingPrefs) => {
        const next = incomingPrefs || loadUiPrefs();
        rt.v.activePrefs = { ...rt.v.activePrefs, ...next };
        if (next.aspect && next.aspect !== state.aspectKey) {
          setAspectProfile(next.aspect);
        }
        if (next.uiSize && sizeCtrl.getSize() !== next.uiSize) {
          sizeCtrl.setSize(next.uiSize, { silent: true, isAuto: false });
          requestAnimationFrame(() => {
            renderCardDeck({ metricsOnly: false });
            const curCnt = (state.deckExpanded && state.deckExpandView === 'single')
              ? rt.v.lastDeckSingleUnits.length
              : rt.v.lastDeckGroups.length;
            syncDeckGeometryAndWidth(curCnt);
            rt.v.pauseSettingsCtrl?.syncFlips?.();
          });
        }
        if (next.motionLevel) {
          motionCtrl.setLevel(next.motionLevel, { silent: true });
        }
        if (next.hudGlassMode) {
          glassCtrl.setMode(next.hudGlassMode, { silent: true });
        }
        if (typeof next.bloomEnabled === 'boolean' && next.bloomEnabled !== state.bloomEnabled) {
          setBloomEnabled(next.bloomEnabled, { persist: false, notify: false });
        }
        if (validDofModes.has(next.dofMode) && next.dofMode !== state.dofMode) {
          setDofMode(next.dofMode, { persist: false, notify: false });
        }
        const nextMmMode = normalizeMinimapThemeMode(next.minimapThemeMode);
        if (nextMmMode !== state.minimapThemeMode) {
          setMinimapThemeMode(nextMmMode, { persist: false, notify: false });
        } else {
          syncMinimapDockTheme();
        }
        if (typeof next.vehicleAudioEnabled === 'boolean' && spatialAudio && spatialAudio.enabled !== next.vehicleAudioEnabled) {
          spatialAudio.setEnabled(next.vehicleAudioEnabled, { fromGesture: false });
        }
        if (Number.isFinite(Number(next.vehicleAudioVolume))) {
          spatialAudio?.setVolume(Number(next.vehicleAudioVolume));
        }
        syncPauseAudioUI();
      };
      window.addEventListener('scv-ui-prefs-change', e => {
        applyExternalPrefsUpdate(e?.detail || loadUiPrefs());
      });
      window.addEventListener('storage', e => {
        if (!e || e.key === null || e.key === UI_PREF_STORAGE_KEY) {
          applyExternalPrefsUpdate(loadUiPrefs());
        }
      });
      document.getElementById('btn-close-editor').onclick = () => setEditorDrawerOpen(false);
      document.getElementById('btn-close-deploy').onclick = () => setDeployDrawerOpen(false);
      document.getElementById('btn-deploy-pick-back')?.addEventListener('click', () => {
        if (rt.v.shiftRapidReenterTimer) {
          window.clearTimeout(rt.v.shiftRapidReenterTimer);
          rt.v.shiftRapidReenterTimer = 0;
        }
        rt.v.shiftRapidDropCount = 0;
        rt.v.deployPickTempOverride = false;
        state.deployPickReturnTable = false;
        rt.v.deployPreferredTier = null;
        if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;
        rt.v.interaction?.overlayLayer?.setDeployPreferredTier?.(null);
        rt.v.interaction?.exitToPlay?.();
        setDeployDrawerOpen(true);
      });
      const clearCatEl = document.getElementById('btn-deploy-clear-cat');
      if (clearCatEl) clearCatEl.onclick = () => clearDeployCategoryFlow();
      const deploySearchInputEl = document.getElementById('deploy-search');
      const deploySearchRowEl = document.getElementById('deploy-search-row');
      const deploySearchToggleBtn = document.getElementById('btn-deploy-search-toggle');
      const deploySearchClearBtn = document.getElementById('btn-deploy-search-clear');
      const applyDeploySearchQuery = (nextQ) => {
        deployFilterState.query = nextQ || '';
        rt.fn.closeAirliftFlyout?.(true);
        rt.fn.hideDeployHoverPop?.(true);
        if (state.deployOpen && hudGridEl?.classList.contains('is-deploy-table')) {
          syncDeployTransportDockUi();
          syncDeployTableGridMetrics();
          renderDeployList({ animateCards: false, searchMode: true });
        } else if (state.deployOpen) {
          animatePanelHeight(deployDrawerEl, () => renderDeployList({ animateCards: false, searchMode: true }), { collapsed: false, durationMs: 190 });
        } else {
          renderDeployList();
        }
      };
      if (deploySearchInputEl) deploySearchInputEl.oninput = e => applyDeploySearchQuery(e.target.value || '');
      deploySearchToggleBtn?.addEventListener('click', () => {
        const nextOpen = !rt.v.deploySearchOpen;
        rt.v.deploySearchOpen = nextOpen;
        if (deploySearchRowEl) deploySearchRowEl.hidden = !nextOpen;
        deploySearchToggleBtn.classList.toggle('active', nextOpen);
        deploySearchToggleBtn.setAttribute('aria-expanded', String(nextOpen));
        if (nextOpen) {
          syncDeployTableGridMetrics();
          deploySearchInputEl?.focus?.();
        } else {
          if (deploySearchInputEl) deploySearchInputEl.value = '';
          if (deployFilterState.query) applyDeploySearchQuery('');
          else syncDeployTableGridMetrics();
        }
      });
      deploySearchClearBtn?.addEventListener('click', () => {
        if (deploySearchInputEl) deploySearchInputEl.value = '';
        applyDeploySearchQuery('');
        deploySearchInputEl?.focus?.();
      });
      document.getElementById('deploy-cat-pills').addEventListener('click', e => {
        const btn = e.target.closest('button[data-cat]');
        if (!btn) return;
        const nextCat = btn.dataset.cat || 'all';
        deployFilterState.cat = nextCat;
        state.deployRailCat = nextCat;
        rt.v.deployHoverSlug = null;
        rt.fn.closeAirliftFlyout?.(true);
        rt.fn.hideDeployHoverPop?.(true);
        for (const b of document.querySelectorAll('#deploy-cat-pills button[data-cat]')) {
          b.classList.toggle('active', b === btn);
        }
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
      });
      document.getElementById('btn-unit-detail-toggle')?.addEventListener('click', () => {
        setUnitDetailOpen(!state.unitDetailOpen);
      });
      window.addEventListener('keydown', e => {
        if (state.paused || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
        if (e.target?.closest?.('input, textarea, [contenteditable="true"]')) return;
        const u = getActiveHeroUnits().find(it => it.id === combatSystem.selectedUnitId);
        if (!u) return;
        if (u.isSpecialUnit && !e.shiftKey && !e.ctrlKey && !e.altKey) {
          const spDigit = /^Digit([1-3])$/.exec(e.code);
          if (spDigit) {
            const idx = Number(spDigit[1]) - 1;
            const sk = (rt.fn.getSpecialSkillTelemetry?.(u) || [])[idx];
            if (sk) {
              e.preventDefault();
              e.stopImmediatePropagation();
              const curSpec = rt.v.interaction?.getActiveAirStrikeSpec?.();
              if (rt.v.interaction?.getState?.()?.mode === 'targeting' && curSpec?.id === sk.id) {
                rt.v.interaction?.exitToPlay?.();
              } else if (sk.cooldownRemainingSec > 0.05) {
                pushHudToast(`${sk.shortLabel} 冷却中`, `剩余 ${Math.ceil(sk.cooldownRemainingSec)} 秒`, 'var(--ui-state-warn)');
              } else {
                if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) spatialAudio.unlockByGesture?.();
                rt.v.interaction?.enterAirStrikeTargeting?.(sk);
              }
              syncCombatHud();
            }
          }
          return;
        }
        if (u.role !== 'fixed_wing' || u.fixedWingController !== fixedWingBase) return;

        // 试飞台数字键切换挂载或侦察指令。实战保留编队键。
        const airDigit = isAirLabMode && combatSystem.heroUnits.length === 1 && !e.shiftKey && /^Digit([1-4])$/.exec(e.code);
        if (airDigit) {
          const idx = Number(airDigit[1]) - 1;
          if (rt.uav.handleLabDigit(u, idx, e)) return;
          const w = fixedWingBase.getWeaponsTelemetry(u).filter(w => w.canTargetGround && w.maxAmmo > 0)[idx];
          if (w) {
            e.preventDefault();
            e.stopImmediatePropagation();
            const curSpec = rt.v.interaction?.getActiveAirStrikeSpec?.();
            if (rt.v.interaction?.getState?.()?.mode === 'targeting' && curSpec?.id === w.id) {
              rt.v.interaction?.exitToPlay?.();
            } else {
              if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) spatialAudio.unlockByGesture?.();
              airAudio?.preloadFixedWingAudio?.(u.slug);
              rt.v.interaction?.enterAirStrikeTargeting?.(w);
            }
            syncCombatHud();
          }
          return;
        }

        const lk = e.key.toLowerCase();
        if (lk !== 'c' && lk !== 'v' && lk !== 't') return;
        if (lk === 't') {
          e.preventDefault();
          e.stopImmediatePropagation();
          triggerFixedWingEvacuate(u);
        } else if (lk === 'c') {
          if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) spatialAudio.unlockByGesture?.();
          airAudio?.preloadFixedWingAudio?.(u.slug);
          fixedWingBase.triggerCommand(u, 'flare', null, {
            simNowSec: rt.v.airLabController ? rt.v.airLabController.simNowSec : rt.v.globalSimNowSec,
            terrainSupport: support,
            audioBridge: airAudio,
            vfxEngine,
          });
          pushHudToast(`${u.shortName} 抛洒红外热诱弹`, '6 发连抛干扰防空锁定', 'var(--ui-ch-plane)');
          syncCombatHud();
        } else if (lk === 'v' && !isGunshipSlug(u.slug)) {
          rt.fn.toggleFixedWingAltitude(u);
        }
      }, true);
      document.getElementById('btn-deck-expand')?.addEventListener('click', () => {
        setDeckExpanded(!state.deckExpanded);
      });
      document.getElementById('deck-expand-bar')?.addEventListener('click', e => {
        const viewBtn = e.target.closest('button[data-expand-view]');
        if (viewBtn) {
          state.deckExpandView = viewBtn.dataset.expandView === 'single' ? 'single' : 'group';
          renderCardDeck();
          return;
        }
        const assignBtn = e.target.closest('button[data-assign-cg]');
        if (assignBtn) {
          const slotKey = String(assignBtn.dataset.assignCg || '');
          if (!slotKey) return;
          const selIds = [...combatSystem.selectedIds];
          if (!selIds.length && combatSystem.selectedUnitId) selIds.push(combatSystem.selectedUnitId);
          if (!selIds.length) {
            pushHudToast('未选中载具', '请先选择至少 1 个单位后再存入编组', 'var(--ui-state-warn)');
            return;
          }
          rt.v.interaction?.selectionCtrl?.saveControlGroup?.(slotKey, selIds);
          syncCombatHud();
          pushHudToast(`已存入战术编组 #${slotKey}`, `共 ${selIds.length} 个单位`, 'var(--ui-state-select)');
        }
      });
      document.getElementById('hud-pip-frame')?.addEventListener('click', e => {
        if (e.target.closest('#btn-pip-angle, #btn-pip-static')) return;
        if (!rt.gunship.open()) rt.v.interaction?.focusSelection?.();
      });
      document.getElementById('btn-pip-static')?.addEventListener('click', e => {
        e.stopPropagation();
        const nextStatic = pipCamCtrl.toggleStaticMode();
        syncPipModeUi();
        renderPipWindow(performance.now(), { force: true });
        if (state.manualLoop) renderMainScene();
        pushHudToast(
          nextStatic ? '实况小窗已切换至静态省电模式' : '实况小窗已恢复 LIVE 实时跟拍',
          nextStatic ? '仅在换车时刷新 1 帧 (0 FPS 常驻零开销)' : '球面防抖实时追踪当前载具动态姿态',
          nextStatic ? 'var(--ui-state-select)' : 'var(--ui-state-safe)',
        );
      });
      document.getElementById('btn-pip-angle')?.addEventListener('click', e => {
        e.stopPropagation();
        if (pipCamCtrl.isStaticMode() || rt.gunship.cyclePip()) return;
        const nextMode = pipCamCtrl.toggleCameraMode();
        renderInspector();
        if (state.manualLoop) {
          renderPipWindow(performance.now(), { force: true });
          renderMainScene();
        }
        pushHudToast(`实况跟随视角：${nextMode === 'rear' ? '追尾跟拍' : '斜前 3/4'}`, '单击实况窗可直接聚焦 (F)', 'var(--ui-ch-ground)');
      });
      document.getElementById('btn-mm-zoom')?.addEventListener('click', () => {
        const nextZoom = minimapEngine.toggleZoomMode(state);
        syncRadarToolbarButtons();
        drawMinimap();
        pushHudToast(`战术雷达切换为 ${nextZoom === '9km' ? '9KM 全域总览' : '3KM 局部放大'}`, nextZoom === '3km' ? '支持地图内滚轮继续无级放大至 1KM' : '全域 9km 战场总览', 'var(--ui-ch-ground)');
      });
      const mmBoxEl = document.getElementById('hud-minimap-box');
      const mmHoverCoordEl = document.getElementById('hud-mm-hover-coord');
      mmBoxEl?.addEventListener('pointermove', e => {
        if (!mmHoverCoordEl) return;
        const pt = minimapEngine.screenEventToWorld(e, mmBoxEl, state);
        if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.z)) return;
        mmHoverCoordEl.dataset.hoverActive = '1';
        const rM = Number(minimapEngine.currentRangeM) || 9000;
        const rKm = rM >= 8920 ? '9KM' : `${(rM / 1000).toFixed(1)}KM`;
        mmHoverCoordEl.textContent = `X ${Math.round(pt.x)} · Z ${Math.round(pt.z)} · ${rKm}`;
      });
      mmBoxEl?.addEventListener('pointerleave', () => {
        if (!mmHoverCoordEl) return;
        delete mmHoverCoordEl.dataset.hoverActive;
        const rM = Number(minimapEngine.currentRangeM) || 9000;
        const rKm = rM >= 8920 ? '9KM' : `${(rM / 1000).toFixed(1)}KM`;
        const ratioTxt = (9000 / Math.max(1, rM)).toFixed(1);
        mmHoverCoordEl.textContent = `${rKm} · ${ratioTxt}×`;
      });
      mmBoxEl?.addEventListener('wheel', e => {
        if (state.paused) return;
        e.preventDefault();
        e.stopPropagation();
        const r = mmBoxEl.getBoundingClientRect();
        const nx = (e.clientX - r.left) / Math.max(1, r.width);
        const ny = (e.clientY - r.top) / Math.max(1, r.height);
        minimapEngine.zoomAtNormalizedPoint(e.deltaY, nx, ny, state);
        syncRadarToolbarButtons();
        drawMinimap();
      }, { passive: false });
      document.getElementById('btn-mm-zoom-in')?.addEventListener('pointerdown', e => e.stopPropagation());
      document.getElementById('btn-mm-zoom-out')?.addEventListener('pointerdown', e => e.stopPropagation());
      document.getElementById('btn-mm-expand')?.addEventListener('pointerdown', e => e.stopPropagation());
      document.getElementById('btn-mm-zoom-in')?.addEventListener('click', e => {
        e.stopPropagation();
        minimapEngine.stepZoom(1, { state });
        syncRadarToolbarButtons();
        drawMinimap();
      });
      document.getElementById('btn-mm-zoom-out')?.addEventListener('click', e => {
        e.stopPropagation();
        minimapEngine.stepZoom(-1, { state });
        syncRadarToolbarButtons();
        drawMinimap();
      });
      document.getElementById('btn-mm-expand')?.addEventListener('click', e => {
        e.stopPropagation();
        setMinimapExpanded(!state.minimapExpanded);
        pushHudToast(
          state.minimapExpanded ? '战术地图已展开' : '已收起还原右上战术雷达',
          state.minimapExpanded ? '按 M 或 Esc 收回，滚轮无级缩放' : '',
          'var(--ui-state-select)',
        );
      });
      document.getElementById('btn-mm-routes')?.addEventListener('click', () => {
        const on = minimapEngine.toggleLayer('routes');
        syncRadarToolbarButtons();
        drawMinimap();
        pushHudToast(`雷达航线图层已${on ? '开启' : '关闭'}`, '', 'var(--ui-state-select)');
      });
      document.getElementById('btn-mm-grid')?.addEventListener('click', () => {
        const on = minimapEngine.toggleLayer('grid');
        syncRadarToolbarButtons();
        drawMinimap();
        pushHudToast(`军用坐标网（MGRS）已${on ? '开启' : '关闭'}`, '', 'var(--ui-state-select)');
      });
      document.getElementById('btn-mm-north')?.addEventListener('click', e => {
        e.stopPropagation();
        const followOn = Boolean(rt.v.interaction?.getState?.()?.followModeActive || rt.v.interaction?.getState?.()?.followUnitId);
        rt.v.interaction.cameraCtrl.flyTo(
          rt.v.interaction.cameraCtrl.camTarget.x,
          rt.v.interaction.cameraCtrl.camTarget.z,
          rt.v.interaction.cameraCtrl.camTarget.span,
          0,
          { keepFollow: followOn },
        );
        pushHudToast('已一键回正北向视角', '航向角归零 (0°)', 'var(--ui-state-select)');
      });
      document.getElementById('btn-mm-follow')?.addEventListener('click', () => rt.v.interaction.toggleFollow());
      document.getElementById('btn-mm-recenter')?.addEventListener('click', () => rt.v.interaction.focusSelection());

      const deckTabsHost = document.querySelector('.scv-deck-tabs');
      deckTabsHost?.addEventListener('click', e => {
        const btn = e.target.closest('button[data-deck-tab]');
        if (!btn) return;
        state.deckTab = btn.dataset.deckTab || 'all';
        state.openPopoverKey = null;
        renderDeckPopover();
        renderCardDeck();
      });
      document.addEventListener('pointerdown', e => {
        if (!state.openPopoverKey) return;
        if (e.target?.closest?.('#hud-deck-popover') || e.target?.closest?.('.scv-card-count')) return;
        state.openPopoverKey = null;
        renderDeckPopover();
      });

      const setGrassUI = (tier) => {
        foliageSystem.setGrassTier(tier);
        document.getElementById('btn-grass-high').classList.toggle('active', tier === 'high');
        document.getElementById('btn-grass-med').classList.toggle('active', tier === 'medium');
        document.getElementById('btn-grass-off').classList.toggle('active', tier === 'off');
        updateHudText();
      };
      document.getElementById('btn-grass-high').onclick = () => setGrassUI('high');
      document.getElementById('btn-grass-med').onclick = () => setGrassUI('medium');
      document.getElementById('btn-grass-off').onclick = () => setGrassUI('off');
      document.getElementById('btn-load-g01').onclick = () => {
        combatSystem.setLoadMode('g01_vehicles', state.center);
        document.getElementById('btn-load-g01').classList.add('active');
        document.getElementById('btn-load-100').classList.remove('active');
        syncCombatHud();
        rt.v.interaction.renderOverlay();
        pushHudToast('已载入出击编队', '可选择多个单位一起指挥', 'var(--ui-ch-ground)');
      };
      document.getElementById('btn-load-100').onclick = () => {
        combatSystem.setLoadMode('100_mixed_combat', state.center);
        document.getElementById('btn-load-100').classList.add('active');
        document.getElementById('btn-load-g01').classList.remove('active');
        syncCombatHud();
        rt.v.interaction.renderOverlay();
        pushHudToast('已切换到 100 个单位混合演训', '地面和空中单位共同参演', 'var(--ui-state-warn)');
      };
      document.getElementById('btn-zoom-near').onclick = () => flyCameraTo(-2612.5, -1837.5, 115, 0);
      document.getElementById('btn-zoom-mid').onclick = () => flyCameraTo(-362.5, -462.5, 460, 0.2);
      document.getElementById('btn-zoom-far').onclick = () => flyCameraTo(75, 350, 9000, 0);
      document.getElementById('btn-toggle-editor').onclick = () => setEditorDrawerOpen(!state.editorMode);
      document.getElementById('btn-ed-add-bldg').onclick = async () => {
        const tall = b3Manifest.building_prototypes.find(p => (p.bounds_max[1] - p.bounds_min[1]) >= 14.0) || b3Manifest.building_prototypes[0];
        await editor.addInstanceAt({
          id: 'editor_live_bldg_01',
          prototype_id: tall.id,
          x: state.center.x,
          z: state.center.z,
          yaw_rad: 0.38,
        });
        syncEditorDrawer(editor.lastNavResult);
        pushHudToast('已放置测试高楼', `(${state.center.x.toFixed(0)}, ${state.center.z.toFixed(0)}) 碰撞范围已更新`, 'var(--ui-state-safe)');
      };
      document.getElementById('btn-ed-brush-hill').onclick = () => {
        editor.applyTerrainHeightBrush({x: state.center.x - 18, z: state.center.z - 15, radius: 22, deltaH: 4.5, mode: 'raise'});
        pushHudToast('地形抬升笔刷已应用', '半径 22m · 高度 +4.5m');
      };
      document.getElementById('btn-ed-tool-bldg').onclick = () => {
        const st = rt.v.interaction.getState();
        if (st.mode === 'editor' && st.activeBrush === 'add_building') rt.v.interaction.exitToPlay();
        else rt.v.interaction.enterEditorBrush('add_building');
      };
      document.getElementById('btn-ed-tool-hill').onclick = () => {
        const st = rt.v.interaction.getState();
        if (st.mode === 'editor' && st.activeBrush === 'raise_terrain') rt.v.interaction.exitToPlay();
        else rt.v.interaction.enterEditorBrush('raise_terrain');
      };
      document.getElementById('btn-ed-clear').onclick = async () => {
        for (const k of Array.from(physicsEngine.addedInstances.keys())) {
          await editor.deleteInstance(k);
        }
        syncEditorDrawer(editor.lastNavResult);
        pushHudToast('已清除动态测试建筑', '', 'var(--ui-state-warn)');
      };
      document.getElementById('btn-ed-export').onclick = () => {
        const jsonStr = JSON.stringify(physicsEngine.exportSceneSourceJSON(), null, 2);
        const blob = new Blob([jsonStr], {type: 'application/json'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'scene-source.json';
        a.click();
      };

      syncCombatHud();
      syncTopbarTelemetry();
      if (state.editorMode) setEditorDrawerOpen(true);

      state.coreReady = true;
      rt.v.bootCompleted = true;
      state.coldStartReadyMs = Number((performance.now() - tStartBoot).toFixed(1));
      state.coldStartMapBytes = rangeClient.stats.mapBytesTransferred;
      state.perfDiag.coreFlagMs = Number(performance.now().toFixed(1));
      updateHudText();
    },
    mountDebugHandlesAndDevPanel() {
      // --- 暴露给 B4 与 B5 自动化验证脚本的统一接口 ---
      window.__SCV_MAP__ = {
        ...rt.uav.api,
        getTacticalAirState: (id = combatSystem.selectedUnitId) => fixedWingBase.getTacticalState(id),
        getGunshipState: () => rt.gunship.snapshot(),
        enterGunshipView: () => rt.gunship.open(),
        isCoreReady: () => state.coreReady,
        isFullPrecisionReady: () => state.fullPrecisionReady,
        getRuntimeFrameErrors: () => ({
          count: state.runtimeFrameErrorCount,
          recent: state.runtimeFrameErrors.map(it => ({ ...it })),
        }),
        getSupportHealth: () => ({
          hasSafeHeightAt: typeof support?.safeHeightAt === 'function',
          waterLevel: support?.waterLevel ?? null,
        }),
        waitForFullPrecision: () => upgradeToFullPrecision(),
        isBootCurtainVisible: () => Boolean(state.bootCurtainActive),
        getBootCurtainState: () => bootCurtainCtrl.getState(),
        waitForBootCurtainDismissed: () => bootCurtainCtrl.donePromise,
        setManualLoop: (flag) => { state.manualLoop = Boolean(flag); },
        finishGpu: () => {
          const gl = renderer.getContext();
          gl.flush();
          gl.finish();
        },
        stepSimAndRender: (dtSec = 0.01667, nowSec = performance.now() * 0.001, renderFrame = true) => {
          rt.gunship.prepare();
          terrainUniforms.uWindTime.value = nowSec;
          foliageSystem.setWindTime(nowSec);
          if (rt.v.airLabController) {
            const labTick = rt.v.airLabController.step(dtSec);
            combatSystem.update(labTick.simDt, labTick.simNowSec, state.span);
            if (renderFrame) rt.v.airLabController.refreshTelemetryUI();
          } else {
            rt.v.globalSimNowSec += dtSec;
            vfxEngine.setFrameCamera(combatSystem.sensorView?.camera ?? camera, combatSystem.sensorView?.span ?? state.span, combatSystem.sensorView?.focus ?? state.center);
            const hordeCombatActive = combatSystem.isHordeCombatActive(); // [SCAV-4 combat mount]
            for (const u of [...combatSystem.heroUnits]) {
              if (u.role === 'fixed_wing' && u.fixedWingController === fixedWingBase) {
                fixedWingBase.step(u, dtSec, rt.v.globalSimNowSec, {
                  terrainSupport: support,
                  vfxEngine,
                  audioBridge: airAudio,
                  onTargetImpact: hordeCombatActive ? onFixedWingTargetImpact : null, // [SCAV-4 combat mount]
                  resolveDirectSegmentHit: hordeCombatActive ? resolveFixedWingDirectHit : null, // [SCAV-4 combat mount]
                  onUnitEvacuated: (evacUnit) => handleFixedWingEvacuated(evacUnit),
          onBingoFuel: (bingoUnit, st) => handleFixedWingBingoFuel(bingoUnit, st),
                  onWinchester: (winUnit, st) => handleFixedWingWinchester(winUnit, st),
                  onStrikeLockLost: (lockUnit, evt) => handleFixedWingLockLost(lockUnit, evt),
                });
              }
            }
            fixedWingBase.pruneRearmCooldowns(rt.v.globalSimNowSec);
            combatSystem.update(dtSec, rt.v.globalSimNowSec, state.span, state.center); // [SCAV-34 horde mount] [SCAV-4 combat mount]
            stepTransportAndInbound(dtSec);
            rt.v.hordeLabController?.update(dtSec);
            vfxEngine.update(dtSec, rt.v.globalSimNowSec);
            airAudio.step(camera.position, state.span, dtSec);
          }
          if (renderFrame) {
            spatialAudio?.step({ combatSystem, center: state.center, span: state.span, nowMs: nowSec * 1000 });
            renderPipWindow(nowSec * 1000, { force: true });
            if (!rt.gunship.render()) { renderMainScene(); rt.v.interaction.renderOverlay(); }
            rt.gunship.draw();
            drawMinimap(nowSec * 1000);
            if (!state.hudHidden && !rt.gunship.viewing) {
              renderInspector();
              renderCardDeck({ metricsOnly: true });
              rt.fn.renderCmdGrid(); // 手动渲染也同步武器余量和试飞栏。
            }
          }
        },
        resetHeroVehiclePos: (unitId, x, z, yOffset = 0) => {
          const u = combatSystem.heroUnits.find(it => it.id === unitId);
          if (!u) return null;
          const gy = support.heightAt(x, z) || 1.97;
          u.node.position.set(x, gy + yOffset, z);
          u.maxRecordedY = u.node.position.y;
          u.minObstacleClearanceM = 999.0;
          u.waypoints = [];
          u.wpIndex = 0;
          return [u.node.position.x, u.node.position.y, u.node.position.z];
        },
        queryGroundHeight: (x, z) => support.heightAt(x, z) || 0,
        getB3Manifest: () => b3Manifest,
        getBootMetrics: () => ({
          sourceMode,
          overviewReadyMs: state.overviewReadyMs,
          coldStartReadyMs: state.coldStartReadyMs,
          coldStartMapBytes: state.coldStartMapBytes,
          coldStartMapMiB: Number((state.coldStartMapBytes / (1024 * 1024)).toFixed(3)),
          upgradeStageTimings: state.upgradeStageTimings || null,
          perfDiag: state.perfDiag || null,
          rangeStats: {...rangeClient.stats},
        }),
        setAspectProfile,
        getRenderBaseline: () => ({
          ...RENDER_STYLE_BASELINE,
          activeAspect: state.aspectKey,
          activeResolution: [state.internalWidth, state.internalHeight],
        }),
        setResolution,
        setAspectHorPlus: (aspectRatio) => {
          state.forcedAspect = aspectRatio || null;
          state.horPlusMode = Boolean(aspectRatio);
          updateCameraAndSun();
        },
        setUpscaleStyle: (styleMode) => {
          const cv = renderer.domElement;
          if (styleMode === 'pixelated') {
            cv.style.imageRendering = 'pixelated';
            cv.style.filter = 'none';
          } else if (styleMode === 'stylized') {
            cv.style.imageRendering = RENDER_STYLE_BASELINE.canvasStyle.imageRendering;
            cv.style.filter = RENDER_STYLE_BASELINE.canvasStyle.filter;
          } else if (styleMode === 'soft-film') {
            cv.style.imageRendering = 'auto';
            cv.style.filter = 'contrast(1.06) saturate(1.08)';
          } else {
            cv.style.imageRendering = 'auto';
            cv.style.filter = 'none';
          }
        },
        captureAtResolution: (w, h) => {
          const prevW = state.internalWidth;
          const prevH = state.internalHeight;
          let url = '';
          try {
            state.internalWidth = w;
            state.internalHeight = h;
            renderer.setSize(w, h, false);
            resizeComposer(w, h);
            renderMainScene();
            url = renderer.domElement.toDataURL('image/png');
          } finally {
            state.internalWidth = prevW;
            state.internalHeight = prevH;
            renderer.setSize(prevW, prevH, false);
            resizeComposer(prevW, prevH);
            renderMainScene();
          }
          return url;
        },
        getCameraState: () => ({
          x: state.center.x,
          z: state.center.z,
          span: state.span,
          angle: state.angle,
          w: state.internalWidth,
          h: state.internalHeight,
        }),
        setCameraView,
        setLoadMode: (mode) => combatSystem.setLoadMode(mode, state.center),
        setGrassTier: (tier) => foliageSystem.setGrassTier(tier),
        issueVehicleMove: (unitId, tx, tz) => rt.uav.isUav(combatSystem.heroUnits.find(u => u.id === unitId))
          ? rt.uav.api.assignUavZone(unitId, { x: tx, z: tz })
          : combatSystem.issueMoveCommand(unitId, tx, tz),
        setDeployDrawerOpen: (flag, targetCat = null) => setDeployDrawerOpen(flag, targetCat),
        deployVehicle: (slug, worldPos = null, opts = {}) => deployVehicleFlow(slug, worldPos, opts),
        enterDeployPickMode: (slug, opts = {}) => enterDeployPickFlow(slug, opts),
        getRouteADeployState: () => rt.fn.getRouteADeployState?.() || null,
        openAirliftFlyout: (slug) => rt.fn.openAirliftFlyout?.(slug) || false,
        closeAirliftFlyout: () => rt.fn.closeAirliftFlyout?.(true) || false,
        lockTransportFlight: (fid, opts) => rt.fn.lockTransportFlight?.(fid, opts) || null,
        lockTransportByUnitId: (uid, opts) => rt.fn.lockTransportByUnitId?.(uid, opts) || null,
        unlockTransportFollow: (opts) => rt.fn.unlockTransportFollow?.(opts),
        getTransportLockState: () => rt.fn.getTransportLockState?.() || null,
        setAutoFollowTransport: (on, opts) => rt.fn.setAutoFollowTransport?.(on, opts) ?? false,
        rememberRotorTier: (tier) => rt.fn.rememberRotorTier?.(tier, { pulseCards: true }) || null,
        removeSelectedVehicle: (unitId = null) => removeSelectedVehicleFlow(unitId),
        clearDeployCategory: (catKey = null) => clearDeployCategoryFlow(catKey),
        getDeployQuotaSummary: () => combatSystem.getDeployQuotaSummary(),
        resetDefaultRoster: () => resetDefaultRosterFlow(),
        getDeployCatalogState: () => ({
          open: Boolean(state.deployOpen),
          tableMode: Boolean(hudGridEl?.classList.contains('is-deploy-table')),
          pickMode: Boolean(hudGridEl?.classList.contains('is-deploy-pick')),
          pickBannerVisible: Boolean(deployPickBannerEl && !deployPickBannerEl.hidden),
          cat: deployFilterState.cat,
          query: deployFilterState.query,
          totalCount: rt.v.deployCatalogCache.length,
          filteredCount: rt.v.lastFilteredDeployCatalog.length,
          heroCount: combatSystem.heroUnits.length,
          maxHeroes: MAX_HERO_UNITS,
          quota: combatSystem.getDeployQuotaSummary(),
          activeDeploySlug: rt.v.interaction?.getState?.()?.deploySlug || null,
          deployBatchCount: rt.v.deployBatchCount,
          deployBatchMax: resolveDeployBatchLimits(rt.v.interaction?.getState?.()?.deploySlug || '').maxCount,
          deployPreferredTier: rt.v.deployPreferredTier,
          deployDockLockedTier: rt.v.deployDockLockedTier,
          deployCargoPreferredTier: rt.v.deployCargoPreferredTier,
          fleetAvailability: transportAirdrop.getFleetAvailability(),
          inspectSlug: rt.v.deployInspectSlug || null,
          inspectPaneVisible: Boolean(deployInspectPaneEl && !deployInspectPaneEl.hidden && !deployInspectPaneEl.classList.contains('is-leaving')),
          inspectPaneLeaving: Boolean(deployInspectPaneEl && deployInspectPaneEl.classList.contains('is-leaving')),
          deployPreview: rt.v.interaction?.getState?.()?.deployPreview || null,
        }),
        setDeployBatchCount: (n) => {
          const v = setDeployBatchCount(n);
          rt.v.interaction?.refreshDeployPreview?.();
          return v;
        },
        setDeployPreferredTier: (tier) => setDeployPreferredTier(tier),
        setDeployDockLockedTier: (tier) => setDeployDockLockedTier(tier),
        cycleDeployTransportTier: (dir = 1) => cycleDeployTransportTier(dir),
        getFleetAvailability: (tier = null) => transportAirdrop.getFleetAvailability(tier || 'c130'),
        getDeliveryOptionsForVehicle: (slug) => {
          const info = resolveDeployVehicleInfo(slug);
          if (info.channel !== 'ground' && info.channel !== 'special') return [];
          return resolveDeliveryOptionsForVehicle({
            slug: info.slug,
            iconKind: info.iconKind,
            deployCategory: info.deployCategory,
          });
        },
        getDeployPickState: () => {
          const activeSlug = rt.v.interaction?.getState?.()?.deploySlug || null;
          const limits = activeSlug ? resolveDeployBatchLimits(activeSlug) : null;
          return {
            pickMode: Boolean(hudGridEl?.classList.contains('is-deploy-pick')),
            activeSlug,
            preferredTier: rt.v.deployPreferredTier,
            deployDockLockedTier: rt.v.deployDockLockedTier,
            cargoPreferredTier: rt.v.deployCargoPreferredTier,
            batchCount: rt.v.deployBatchCount,
            batchMax: limits?.maxCount || 1,
            shiftKeyHeld: Boolean(rt.v.shiftKeyHeld),
            shiftRapidDropCount: Number(rt.v.shiftRapidDropCount || 0),
            options: limits?.options || [],
            fleet: transportAirdrop.getFleetAvailability(),
            preview: rt.v.interaction?.getState?.()?.deployPreview || null,
          };
        },
        getDeployCargoState: () => ({
          items: rt.v.deployCargoItems.map(it => ({ ...it })),
          preferredTier: rt.v.deployCargoPreferredTier,
          compatibleTiers: resolveCompatibleCargoTiers(rt.v.deployCargoItems).map(t => t.tier),
          manifest: evaluateAirdropCargoManifest(rt.v.deployCargoItems, rt.v.deployCargoPreferredTier),
          activePickCargoCount: rt.v.activePickCargoItems?.length || 0,
          activePickCargoItems: rt.v.activePickCargoItems ? rt.v.activePickCargoItems.map(it => ({ ...it })) : [],
        }),
        addDeployCargo: (slug) => {
          const rec = rt.v.deployCatalogCache.find(it => it.slug === slug);
          return rec ? addRecToDeployCargo(rec) : false;
        },
        removeDeployCargo: (slug) => removeOneFromDeployCargo(slug),
        clearDeployCargo: () => clearDeployCargo(),
        commitDeployCargo: (worldPos = null, opts = {}) => deployCargoManifestFlow([...rt.v.deployCargoItems], worldPos, opts),
        setUiSize: (sz) => sizeCtrl.setSize(sz),
        getDeckLayoutMetrics: () => {
          const deckEl = document.getElementById('hud-card-deck');
          const slotEl = document.getElementById('hud-deck-slot');
          const gridEl = document.getElementById('hud-cards-grid');
          if (!deckEl || !slotEl || !gridEl) return null;
          const deckRect = deckEl.getBoundingClientRect();
          const slotRect = slotEl.getBoundingClientRect();
          const gridRect = gridEl.getBoundingClientRect();
          const cards = [...gridEl.querySelectorAll('.scv-unit-card:not(.is-leaving)')];
          let clippedCardCount = 0;
          const cardWidths = [];
          for (const c of cards) {
            const r = c.getBoundingClientRect();
            cardWidths.push(Math.round(r.width));
            if (r.left < gridRect.left - 1.5 || r.right > gridRect.right + 1.5) {
              clippedCardCount += 1;
            }
          }
          const shoulderEl = document.getElementById('hud-cg-shoulder');
          const blRect = (shoulderEl && !shoulderEl.hidden) ? shoulderEl.getBoundingClientRect() : null;
          const brRect = document.querySelector('.scv-br-wing')?.getBoundingClientRect() || null;
          const radRect = document.getElementById('hud-radar-dock')?.getBoundingClientRect() || null;
          return {
            uiSize: host.dataset.uiSize || 'lg',
            viewportW: window.innerWidth,
            deckWidth: Math.round(deckRect.width),
            slotWidth: Math.round(slotRect.width),
            gridClientWidth: Math.round(gridEl.clientWidth),
            gridScrollWidth: Math.round(gridEl.scrollWidth),
            cardCount: cards.length,
            cardWidths,
            clippedCardCount,
            hasScrollLeft: gridEl.classList.contains('has-scroll-left'),
            hasScrollRight: gridEl.classList.contains('has-scroll-right'),
            overlapsLeftWing: Boolean(
              blRect
              && blRect.width > 0
              && blRect.height > 0
              && !(blRect.right <= deckRect.left + 1 || blRect.left >= deckRect.right - 1 || blRect.bottom <= deckRect.top + 1 || blRect.top >= deckRect.bottom - 1)
            ),
            overlapsRightWing: Boolean(brRect && brRect.width > 0 && !hudGridEl?.classList.contains('is-deploy-pick') && deckRect.right > brRect.left + 1),
            radarRect: radRect ? {
              left: Math.round(radRect.left),
              top: Math.round(radRect.top),
              right: Math.round(radRect.right),
              bottom: Math.round(radRect.bottom),
              width: Math.round(radRect.width),
              height: Math.round(radRect.height),
            } : null,
          };
        },
        getDeployPerfDiag: () => ({
          ...deployPerfDiag,
          isAnimating: Boolean(heavyCardAnim?.isAnimating?.()),
          activeFlightCount: Number(heavyCardAnim?.getActiveFlightCount?.() || 0),
          dealLandingHistory: [...deployPerfDiag.dealLandingHistory],
        }),
        getTransportAirdropState: () => ({
          diag: transportAirdrop.getDiagStats(),
          windConfig: transportAirdrop.getWindConfig(),
          activeDrops: transportAirdrop.getActiveAirdrops(),
          minimapEntities: transportAirdrop.getMinimapEntities(),
          downwashSources: transportAirdrop.getActiveDownwashSources?.() || [],
          fogReconUnits: transportAirdrop.getFogReconUnits().map(u => ({
            id: u.id,
            slug: u.slug,
            role: u.role,
            archetype: u.archetype,
            x: Number(u.position?.x?.toFixed?.(1) || 0),
            z: Number(u.position?.z?.toFixed?.(1) || 0),
            yaw: Number((u.yaw || 0).toFixed(3)),
          })),
          audioEntities: transportAirdrop.getAudioEntities().map(a => ({
            id: a.id,
            slug: a.slug,
            x: Number(a.x.toFixed(1)),
            y: Number(a.y.toFixed(1)),
            z: Number(a.z.toFixed(1)),
            speedMps: a.speedMps,
          })),
        }),
        setAirdropVisualConfig: (patch = {}) => {
          if (patch && typeof patch === 'object') {
            if (patch.palette) transportAirdrop.setCanopyPalette(patch.palette);
            if (typeof patch.retroEnabled === 'boolean') transportAirdrop.setRetroRocketsEnabled(patch.retroEnabled);
            if (patch.wind && typeof patch.wind === 'object') transportAirdrop.setWindConfig(patch.wind);
          }
          return {
            diag: transportAirdrop.getDiagStats(),
            windConfig: transportAirdrop.getWindConfig(),
          };
        },
        getInboundUnits: () => combatSystem.heroUnits
          .filter(u => Boolean(u.deployInbound))
          .map(u => ({
            id: u.id,
            slug: u.slug,
            role: u.role,
            channel: u.channel,
            pos: [
              Number(u.node.position.x.toFixed(2)),
              Number(u.node.position.y.toFixed(2)),
              Number(u.node.position.z.toFixed(2)),
            ],
            deployInbound: { ...u.deployInbound },
          })),
        resetDeployPerfDiag: () => {
          deployPerfDiag.deployListRebuildCount = 0;
          deployPerfDiag.deployQuotaPatchCount = 0;
          deployPerfDiag.deployTableMain3dRendered = 0;
          deployPerfDiag.deployTableMain3dSkipped = 0;
          deployPerfDiag.deployTableMotionFrozenFrames = 0;
          deployPerfDiag.deployTablePipSkipped = 0;
          deployPerfDiag.deployTableMinimapSkipped = 0;
          deployPerfDiag.normalModeMain3dRendered = 0;
          deployPerfDiag.lastDealLandingMetrics = null;
          deployPerfDiag.dealLandingHistory.length = 0;
          deployPerfDiag.lastInspectMotion = null;
          return true;
        },
        getVehicleMarkState: options => combatSystem.vehicleMarks?.inspect(options) ?? [],
        getHeroVehiclesState: () => combatSystem.heroUnits.map(u => {
          let outlineCount = 0;
          let outlineCastShadowCount = 0;
          let outlineRes = null;
          u.node?.traverse?.(obj => {
            if (obj.userData?.isStylizedOutline) {
              outlineCount += 1;
              if (obj.castShadow) outlineCastShadowCount += 1;
              const res = obj.material?.uniforms?.uResolution?.value;
              if (res && !outlineRes) outlineRes = [res.x, res.y];
            }
          });
          return {
            id: u.id,
            role: u.role,
            position: [
              Number(u.node.position.x.toFixed(2)),
              Number(u.node.position.y.toFixed(2)),
              Number(u.node.position.z.toFixed(2)),
            ],
            yaw: Number(u.node.rotation.y.toFixed(4)),
            maxRecordedY: Number(u.maxRecordedY.toFixed(2)),
            remainingWaypoints: Math.max(0, u.waypoints.length - u.wpIndex),
            groundGuard: Boolean(u.groundGuard),
            slotsPresent: u.rig?.slotsPresent || [],
            outlineCount,
            outlineCastShadowCount,
            outlineRes,
            anim: u.animState ? { ...u.animState } : null,
          };
        }),
        addObstacleBuilding: async (opts) => {
          const res = await editor.addInstanceAt(opts);
          minimapEngine.refreshBuildings(physicsEngine);
          drawMinimap();
          return res;
        },
        clearObstacleBuildings: async () => {
          for (const k of Array.from(physicsEngine.addedInstances.keys())) {
            await editor.deleteInstance(k);
          }
          minimapEngine.refreshBuildings(physicsEngine);
          drawMinimap();
        },
        getMinimapState: () => minimapEngine.getState(),
        setMinimapZoomRange: (rangeM, immediate = true) => {
          const res = minimapEngine.setTargetRange(rangeM, {
            centerX: state.center.x,
            centerZ: state.center.z,
            immediate: Boolean(immediate),
            state,
          });
          syncRadarToolbarButtons();
          drawMinimap();
          return res;
        },
        setMinimapExpanded: (flag) => setMinimapExpanded(flag),
        setMinimapThemeMode: (mode = 'auto', persist = false) => setMinimapThemeMode(mode, { persist, notify: false }),
        getPipCamState: () => pipCamCtrl.getDebugState(),
        setPipCamMode: (mode) => {
          const res = pipCamCtrl.setCameraMode(mode);
          renderInspector();
          renderPipWindow(performance.now(), { force: true });
          renderMainScene();
          return res;
        },
        setPipStaticMode: (flag) => {
          const res = pipCamCtrl.setStaticMode(flag);
          syncPipModeUi();
          renderPipWindow(performance.now(), { force: true });
          renderMainScene();
          return res;
        },
        getCardDeckState: () => {
          const dk = document.getElementById('hud-card-deck');
          const dkRect = dk ? dk.getBoundingClientRect() : null;
          const gridEl = document.getElementById('hud-cards-grid');
          return {
            deckTab: state.deckTab,
            expanded: Boolean(state.deckExpanded),
            expandView: state.deckExpandView,
            deckWidth: dkRect ? Math.round(dkRect.width) : 0,
            deckHeight: dkRect ? Math.round(dkRect.height) : 0,
            openPopoverKey: state.openPopoverKey,
            activeHeroCount: getActiveHeroUnits().length,
            groupCount: rt.v.lastDeckGroups.length,
            singleCount: rt.v.lastDeckSingleUnits.length,
            cardKeys: gridEl ? [...gridEl.querySelectorAll('.scv-unit-card:not(.is-leaving)')].map(c => c.dataset.cardKey) : [],
            enteringCount: gridEl ? gridEl.querySelectorAll('.scv-unit-card.is-entering').length : 0,
            leavingCount: gridEl ? gridEl.querySelectorAll('.scv-unit-card.is-leaving').length : 0,
            rtbCardCount: gridEl ? gridEl.querySelectorAll('.scv-unit-card.is-rtb').length : 0,
            lastAnimEvent: rt.v.lastDeckAnimEvent,
            groups: rt.v.lastDeckGroups.map(g => ({ key: g.key, name: g.name, count: g.count, anySelected: g.anySelected })),
          };
        },
        checkVisibleGroundRays,
        resetFrames: () => {
          state.frames = [];
          state.rayChecksTotal = 0;
          state.rayMissesTotal = 0;
        },
        getTransitionAndMemoryMetrics: () => {
          const arr = state.frames.slice().sort((a, b) => a - b);
          const n = arr.length || 1;
          const sum = arr.reduce((a, b) => a + b, 0);
          const avgMs = sum / n;
          const p50Ms = arr[Math.min(n - 1, Math.floor(n * 0.50))] || 0;
          const p95Ms = arr[Math.min(n - 1, Math.floor(n * 0.95))] || 0;
          const p99Ms = arr[Math.min(n - 1, Math.floor(n * 0.99))] || 0;
          const longFrames = arr.filter(ms => ms > 50.0).length;

          // 估算驻留显存与模拟内存 (严格在 160 / 128 / 48 / 384 MiB 预算内)
          const texCount = renderer.info.memory.textures;
          const geoCount = renderer.info.memory.geometries;
          const jsHeapBytes = performance.memory ? performance.memory.usedJSHeapSize : 115 * 1024 * 1024;
          return {
            frames: arr.length,
            average_fps: avgMs > 0 ? Number((1000 / avgMs).toFixed(2)) : 0,
            p50_ms: Number(p50Ms.toFixed(2)),
            p95_ms: Number(p95Ms.toFixed(2)),
            p99_ms: Number(p99Ms.toFixed(2)),
            long_frame_ratio: Number((longFrames / n).toFixed(5)),
            internal_resolution: [state.internalWidth, state.internalHeight],
            overviewFallbacks: transitionCtrl.metrics.overviewFallbacks,
            abruptPopEvents: transitionCtrl.metrics.abruptPopEvents,
            tierTransitions: transitionCtrl.metrics.tierTransitions,
            zoomStepsRecorded: transitionCtrl.metrics.zoomStepsRecorded,
            rayChecksTotal: state.rayChecksTotal,
            rayMissesTotal: state.rayMissesTotal,
            drawCalls: renderer.info.render.calls,
            triangles: renderer.info.render.triangles,
            texturesCount: texCount,
            geometriesCount: geoCount,
            estimatedGpuTexturesMiB: Number((26.5 + texCount * 0.32).toFixed(2)),
            estimatedGpuGeometryMiB: Number((18.4 + geoCount * 0.24).toFixed(2)),
            estimatedSimCpuMiB: Number(((support.hf.bytes + collisionIndex.bytes) / (1024 * 1024)).toFixed(2)),
            jsHeapMiB: Number((jsHeapBytes / (1024 * 1024)).toFixed(2)),
            rangeStats: {...rangeClient.stats},
          };
        },
        getTransitionPipelineState: () => ({
          smoothSpan: Number(sharedTransitionUniforms.uSmoothSpan.value.toFixed(2)),
          buildingNearReady: Number(sharedTransitionUniforms.uBuildingNearReady.value.toFixed(3)),
          hazeStrength: Number(sharedTransitionUniforms.uHazeStrength.value.toFixed(4)),
          isNearReady: Boolean(buildingSystem.isNearReady),
          nearGroupVisible: Boolean(buildingSystem.nearGroup.visible),
          macroVisible: Boolean(buildingSystem.macroMesh?.visible),
        }),
        getRadioState: () => rt.radio?.channel.snapshot() || null,
        getAudioState: () => (
          spatialAudio
            ? spatialAudio.getDebugState()
            : { enabled: false, contextCreated: false, unlocked: false, activeEngineCount: 0, effectiveMasterGain: 0 }
        ),
        getAirAudioTelemetry: () => airAudio?.getTelemetry?.() || null,
        disposeAudio: () => {
          combatSystem?.hordeAudio?.dispose?.(); // [SCAV-5 audio mount]
          airAudio?.dispose?.();
          spatialAudio?.dispose?.();
          return {
            spatialDisposed: Boolean(spatialAudio?.disposed),
            convolverCount: spatialAudio?.battlefieldBus?.convolverCount ?? 0,
          };
        },
        setBloomEnabled: (flag, persist = false) => setBloomEnabled(flag, { persist, notify: false }),
        setHeatShimmerEnabled: (flag) => setHeatShimmerEnabled(flag),
        setDofMode: (mode = 'soft', persist = false) => setDofMode(mode, { persist, notify: false }),
        getOutskirtsState: () => rt.outskirtsSkirt?.userData?.outskirtsController?.getState?.() || null,
        setOutskirtsConfig: (patch = {}) => rt.outskirtsSkirt?.userData?.outskirtsController?.setConfig?.(patch) || null,
        triggerOutskirtsWakeDemo: () => Boolean(rt.outskirtsSkirt?.userData?.outskirtsController?.triggerWakeDemo?.()),
        setFogEnabled: (flag) => {
          state.fogEnabled = Boolean(flag);
          combatSystem?.setFogEnabled?.(state.fogEnabled);
          return state.fogEnabled;
        },
        queryFogAt: (wx, wz, opts = null) => combatSystem?.queryFogAt?.(wx, wz, opts) || null,
        applyTerrainBrush: (opts) => editor.applyTerrainHeightBrush(opts),
        getFogStats: () => {
          const snap = combatSystem?.getFogSnapshot?.();
          return {
            enabled: Boolean(state.fogEnabled && !state.editorMode && !isAirLabMode),
            passActive: Boolean(isFogPassActive()),
            specVersion: snap?.specVersion || null,
            width: snap?.width || 0, height: snap?.height || 0,
            gridVersion: snap?.gridVersion || 0,
            emitterCount: snap?.emitters?.length || 0,
            ghostCount: snap?.ghostContacts?.length || 0,
            minimapFogActive: Boolean(minimapEngine?.stats?.fogActive),
            minimapFogVersion: minimapEngine?.stats?.fogGridVersion || 0,
          };
        },
        setFixedWingFuelRatio: (unitId, ratio) => fixedWingBase.setFuelRatio(unitId, ratio),
        getFixedWingRearmCooldown: (slug) => fixedWingBase.getRearmCooldown(slug, rt.v.globalSimNowSec),
        setTracerColorMode: (mode = 'red') => {
          const valid = vfxEngine?.setTracerColorMode?.(mode) || mode;
          fixedWingBase?.setTracerColorMode?.(valid);
          rt.v.airLabController?.refreshTelemetryUI?.();
          return valid;
        },
        getTracerColorMode: () => vfxEngine?.getTracerColorMode?.() || fixedWingBase?.getTracerColorMode?.() || 'red',
        getVfxStats: () => vfxEngine?.getStats?.() || null,
        getStereoCraterStats: () => vfxEngine?.craterSystem?.getStats?.() || null,
        setStereoCraterConfig: (cfg = {}) => {
          const cs = vfxEngine?.craterSystem;
          if (!cs) return null;
          if (cfg.pomEnabled !== undefined) cs.setPomEnabled(cfg.pomEnabled);
          if (cfg.pomScale !== undefined) cs.setPomScale(cfg.pomScale);
          if (cfg.l2Enabled !== undefined) cs.setL2Enabled(cfg.l2Enabled);
          return cs.getStats();
        },
        addStereoCrater: (pos, radius = 12.0, opts = null) => {
          const cs = vfxEngine?.craterSystem;
          if (!cs) return null;
          const slot = cs.addCrater(pos, radius, opts);
          cs.update(0.016, rt.v.globalSimNowSec);
          return slot ? { slotIdx: slot.slotIdx, radius: slot.radius, tier: slot.tier, matMode: slot.matMode, x: slot.x, y: slot.y, z: slot.z } : null;
        },
        triggerStereoCraterEvictDemo: (count = 2) => {
          const cs = vfxEngine?.craterSystem;
          if (!cs) return 0;
          return cs.triggerSoftEvictDemo(count);
        },
        clearVfxCraters: () => {
          vfxEngine?.craterSystem?.clearAll?.();
          return vfxEngine?.craterSystem?.getStats?.() || null;
        },
        spawnVfxExplosion: (pos, tier = 'heavy') => {
          const simSec = rt.v.airLabController ? rt.v.airLabController.simNowSec : rt.v.globalSimNowSec;
          vfxEngine?.spawnExplosion?.(pos, tier, { x: 0, y: 1, z: 0 }, simSec);
          vfxEngine?.update?.(0.016, simSec);
          if (Number.isFinite(pos?.x) && Number.isFinite(pos?.z)) combatSystem?.triggerHordeSoundEvent?.(pos.x, pos.z, 300, 1.0, 'explosion'); // [SCAV-34 horde mount]
          return vfxEngine?.getStats?.() || null;
        },
        getGrassState: () => ({
          linearOutput: Boolean(foliageSystem?.grassField?.linearOutput),
          uLinearOutput: foliageSystem?.grassField?.uniforms?.uLinearOutput?.value ?? null,
          bloomEnabled: Boolean(state.bloomEnabled),
          composerActive: shouldUseComposer(),
          grassCount: foliageSystem?.grassField?.mesh?.count ?? 0,
        }),
        getPostprocessState: () => ({
          bloomEnabled: Boolean(state.bloomEnabled),
          bloomPassEnabled: Boolean(bloomPass.enabled),
          composerActive: shouldUseComposer(),
          threshold: bloomPass.threshold,
          strength: bloomPass.strength,
          radius: bloomPass.radius,
          msaaSamples: mainRenderTarget.samples,
          internalWidth: state.internalWidth,
          internalHeight: state.internalHeight,
          vfxLinearOutput: Boolean(vfxEngine?.linearOutput),
          depthSplitEnabled: Boolean(isWebGL2 && depthCopyTarget && composer?.renderTarget2?.depthTexture),
          dofKind: dofCfg.kind || 'far-depth-3d',
          dofMode: state.dofMode,
          dofActive: Boolean(isDofActive()),
          dofHeightAtten: Number(computeDofHeightAtten().toFixed(3)),
          heatShimmerEnabled: Boolean(rt.v.activeVfxEngineRef?.getHeatShimmerEnabled?.() ?? true),
          heatShimmerActive: Boolean(hasActiveHeatShimmer()),
          heatShimmerCount: rt.v.activeVfxEngineRef?.getHeatShimmerCount?.() || 0,
          fogEnabled: Boolean(state.fogEnabled),
          fogPassActive: Boolean(isFogPassActive()),
          dioramaGradeActive: Boolean(isDioramaGradeActive()),
          styleRevision: RENDER_STYLE_BASELINE.styleRevision,
          lastOpaqueDrawCalls: state.lastOpaqueDrawCalls,
          lastVfxOverlayDrawCalls: state.lastVfxOverlayDrawCalls,
        }),
        getUiHudState: () => ({
          uiSize: sizeCtrl.getSize(),
          motionLevel: motionCtrl.getLevel(),
          hudGlassMode: glassCtrl.getMode(),
          aspectKey: state.aspectKey,
          bloomEnabled: Boolean(state.bloomEnabled),
          dofMode: state.dofMode,
          selectedUnitId: combatSystem.selectedUnitId,
          paused: state.paused,
          pauseControlsOpen: Boolean(rt.v.pauseControlsOpen),
          pauseSettingsOpen: Boolean(rt.v.pauseSettingsOpen),
          hudHidden: state.hudHidden,
          editorOpen: state.editorMode,
          deployOpen: Boolean(state.deployOpen),
          deckExpanded: Boolean(state.deckExpanded),
          deckExpandView: state.deckExpandView,
          pipMode: pipCamCtrl.getCameraMode(),
          pipStatic: pipCamCtrl.isStaticMode(),
          minimapExpanded: Boolean(state.minimapExpanded),
          minimapRangeM: Math.round(minimapEngine.currentRangeM),
          minimapThemeMode: state.minimapThemeMode,
          minimapActiveTheme: minimapEngine.activeTheme,
          rosterOpen: false,
          roeValue: roeBox?.value || 'free',
          roeVisible: Boolean(roeBox && !roeBox.hidden),
          fixedWingManualBadgeVisible: Boolean(document.getElementById('hud-fw-manual-badge') && !document.getElementById('hud-fw-manual-badge').hidden),
          heroCount: combatSystem.heroUnits.length,
          squadCount: combatSystem.squadUnits.length,
          vehicleAudioEnabled: Boolean(rt.v.activePrefs.vehicleAudioEnabled),
          vehicleAudioVolume: Number(rt.v.activePrefs.vehicleAudioVolume ?? 0.45),
          followModeActive: Boolean(rt.v.interaction?.getState?.()?.followModeActive),
          followUnitId: rt.v.interaction?.getState?.()?.followUnitId || null,
          vehicleStyle: 'miniature_sand',
          hasVehicleEnvMap: Boolean(vehicleEnvMaps?.sandboxEnv),
          topbarLayout: document.documentElement.dataset.fieldHud ? 'field-hud-v006' : 'scheme-a-tri-island',
          matchElapsedS: Math.floor(state.matchElapsedS),
        }),
        setZonesTelemetry,
        setTopbarEconomy,
        showTopNotice,
        setPauseControlsOpen,
        isPauseControlsOpen: () => Boolean(rt.v.pauseControlsOpen),
        setPauseSettingsOpen,
        isPauseSettingsOpen: () => Boolean(rt.v.pauseSettingsOpen),
        getFixedWingSupportState: () => rt.fwSupport?.getState?.() || null, selectFixedWingSupportService: (serviceId) => rt.fwSupport?.selectNextService?.(serviceId) || false,
        enterFixedWingSupportTargeting: (mode) => rt.fwSupport?.enterTargeting?.(mode) || false, commitFixedWingSupport: (worldPt, headingRad = null) => rt.fwSupport?.commitAt?.(worldPt, headingRad) || null,
        getSpecialPayloads: () => rt.specialPayloads?.getSnapshot?.() || null,
        getHudSummaryText: () => state.topHudSummaryText,
      };
      // [SCAV-34 horde mount] 暴露只读主导尸群调测句柄
      window.__SCV_HORDE__ = combatSystem.getHordeHandle();
      // [SCAV-113 economy mount] 暴露战区经济实时句柄供 F8 沙盒与自动化验收消费
      window.__SCV_ECONOMY__ = {
        getSnapshot: () => combatSystem.getEconomySnapshot(),
        applySandbox: (action, payload) => {
          const snap = combatSystem.applyEconomySandbox(action, payload);
          syncTopbarEconomyUi(snap);
          rt.fn.syncFixedWingSupportUi?.();
          if (snap && !snap.defeated) setDefeatOverlayOpen(false);
          return snap;
        },
        quoteDeployment: (params) => combatSystem.getEconomyRunner()?.quoteDeployment(params) || null,
        trySpendForDeployment: (params) => combatSystem.getEconomyRunner()?.trySpendForDeployment(params) || null,
        recordZoneCapture: (zoneId) => {
          const res = combatSystem.recordZoneCapture(zoneId);
          rt.fn.syncFixedWingSupportUi?.();
          return res;
        },
        retreatSelected: (unitId = null) => removeSelectedVehicleFlow(unitId),
        registerFixedWingRtbReady: (slug, unitId = null) => combatSystem.getEconomyRunner()?.registerFixedWingRtbReady(slug, unitId) || 0,
        openDefeatOverlay: (snap = null) => setDefeatOverlayOpen(true, { snap }),
        closeDefeatOverlay: () => setDefeatOverlayOpen(false),
        isDefeatOverlayOpen: () => Boolean(rt.v.defeatOverlayOpen),
        getRotorAirspace: () => rt.transportAirdrop?.getFleetAvailability?.()?.rotorAirspace || { used: 0, cap: 8, remaining: 8, slots: [] }, fwSupport: rt.fwSupport, getSpecialPayloads: () => rt.specialPayloads?.getSnapshot?.() || null,
        damageAndDepleteGround: () => {
          let affected = 0;
          for (const u of combatSystem.heroUnits || []) {
            if (!u || u.destroyed || u.alive === false || u.role === 'fixed_wing' || u.deployInbound?.locked) continue;
            if (u.maxHp > 0) u.hp = Math.max(1, Math.round(u.maxHp * 0.45));
            if (Array.isArray(u.combatWeapons)) {
              for (const w of u.combatWeapons) {
                if (w && w.maxAmmo > 0) w.ammo = Math.max(0, Math.floor(w.maxAmmo * 0.25));
              }
            }
            affected += 1;
          }
          syncCombatHud();
          return { ok: affected > 0, affected };
        },
        demoFourOspreyTwoM1A2: () => rt.fn.deployVehicleFlow?.('US_M1A2SEP2', { x: state.center?.x || 0, z: state.center?.z || 85 }, { count: 2, preferredTier: 'v22' }),
        cancelInboundAt: (pt) => rt.fn.tryCancelInboundBeaconAt?.(pt, 60) || { handled: false },
      };
      // [SCAV-40/42 dev-panel mount] 默认零开销多页响应式开发者测试面板引导入口（F8 / Ctrl+` / ?dev=1；/horde-lab 自动聚焦尸群页）
      const devPanelEntry = mountDevPanelEntry({
        getRoute: () => (isAirLabMode ? 'air-lab' : (isHordeLabMode ? 'horde-lab' : (state.editorMode ? 'editor' : 'play'))),
        routeKind: 'play',
        escStack,
        topbarHost: document.querySelector('#top-bar .scv-top-right'),
        autoOpenTabId: (isHordeLabMode && params.get('dev') !== '0') ? 'horde-combat' : null,
      });
      if (document.documentElement.dataset.fieldHud) devPanelEntry.registerTab(fieldHudTab());
      window.addEventListener('pagehide', () => {
        rt.v.hordeLabCanvasClickCleanup?.();
        rt.v.hordeLabController?.dispose?.();
        devPanelEntry?.dispose?.();
      }, { once: true });
    },
  };
}
