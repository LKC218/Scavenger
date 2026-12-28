// 9km 实战总线装配与帧主循环入口（SCAV-119 拆解自 预览入口.html）
import { initSceneCore, runColdStartBoot } from './加载帷幕与冷启动.mjs';
import { registerGunship } from './炮艇火控.mjs';
import { initPostPipeline } from './后处理管线.mjs';
import { initUiContextAndWidgets } from './战场上下文与DOM.mjs';
import { registerPauseAndSettingsModule } from './暂停与系统设置.mjs';
import { registerStageViewportModule } from './舞台视口与顶栏通知.mjs';
import { registerDeployCargoModule } from './部署货舱与编队.mjs';
import { registerDeployTableModule } from './部署发牌桌视图.mjs';
import { registerDeployFlyoutAndDragModule } from './部署选机浮盘与拖放.mjs';
import { registerDeployDragModule } from './部署拖拽与货舱投送.mjs';
import { registerDeploySortieModule } from './部署出击与空战流转.mjs';
import { registerFixedWingSupportModule } from './固定翼支援面板.mjs';
import { registerBattleDeckModule } from './实战兵牌坞.mjs';
import { registerUnitDetailModule } from './单位详情与空战调试栏.mjs';
import { registerCmdRadarModule } from './指令盘与雷达实况.mjs';
import { registerInteractionLabsModule } from './交互与实验模式装配.mjs';
import { registerTransportCameraModule } from './运输机镜头追踪.mjs';
import { registerFullPrecisionModule } from './流式全精度升级.mjs';
import { registerUiEventsAndDebugModule } from './界面事件与调测句柄.mjs';
import { registerSpecialUnitsBridgeModule } from './特殊战备实战桥接.mjs';
function createBattleRuntime() {
  return {
    v: {
      activeCardDragSession: null,
      activeExternalDeployDrag: null,
      activeCombatSystemRef: null,
      activeFogBoundsRef: null,
      activeInteractionRef: null,
      activePackedHeightRef: null,
      activePickCargoItems: null,
      activePrefs: null,
      activeSupportPreview: null,
      activeTerrainUniformsRef: null,
      activeTransportAirdropRef: null,
      activeVfxEngineRef: null,
      airLabController: null,
      bootCompleted: false,
      bottomDeckRecallDragBound: false,
      deckHoverCtrl: null,
      deckWheelBound: false,
      defeatOverlayOpen: false,
      deployBatchCount: 1,
      deployCargoItems: [],
      deployCargoPreferredTier: null,
      deployCatalogCache: [],
      deployDefaultRotorTier: 'ch53',
      deployDockLockedTier: 'ch53',
      deployDrawerHideTimer: 0,
      deployFlipActiveUntilMs: 0,
      deployHoverSlug: null,
      deployInspectSlug: null,
      deployPickTempOverride: false,
      deployPreferredTier: 'ch53',
      deploySearchOpen: false,
      shiftKeyHeld: false,
      shiftRapidDropCount: 0,
      shiftRapidReenterTimer: 0,
      globalSimNowSec: 0,
      heavyDealCommitQueue: Promise.resolve(),
      hordeLabCanvasClickCleanup: null,
      hordeLabController: null,
      inFlightDealTotal: 0,
      interaction: null,
      isUnloading: false,
      lastCardClickId: null,
      lastCardEcoSignature: '',
      lastDeckAnimEvent: null,
      lastDeckGroupCounts: new Map(),
      lastDeckGroups: [],
      lastDeckSingleUnits: [],
      lastDeployTableRenderMs: 0,
      lastFilteredDeployCatalog: [],
      lastRenderedCmdCards: [],
      lastRenderedCmdUtils: [],
      pauseControlsOpen: false,
      pauseSettingsCtrl: null,
      pauseSettingsOpen: false,
      pipStandbyRendered: false,
      psoKeepAliveHandles: null,
      resourcesDisposed: false,
      shimmerMaskTarget: null,
      splatCtrl: null,
    },
    fn: {},
  };
}

let rafHandle = 0;

function registerLifecycleHandlers(rt) {

  function releasePsoKeepAlive() {
    if (!rt.v.psoKeepAliveHandles) return;
    const { mats, tex } = rt.v.psoKeepAliveHandles;
    rt.v.psoKeepAliveHandles = null;
    for (const m of mats) m?.dispose?.();
    tex?.dispose?.();
  }

  function disposePlayResources() {
    if (rt.v.resourcesDisposed) return;
    rt.v.resourcesDisposed = true;
    rt.v.isUnloading = true;
    releasePsoKeepAlive();
    if (rafHandle) {
      cancelAnimationFrame(rafHandle);
      rafHandle = 0;
    }
    rt.gunship?.dispose();
    rt.airAudio?.dispose?.();
    rt.spatialAudio?.dispose?.();
    rt.fn.disposeSpecialUnits?.();
    rt.specialPayloads?.dispose?.();
    rt.v.activeTransportAirdropRef?.dispose?.();
    rt.v.activeCombatSystemRef?.dispose?.();
    rt.v.activeInteractionRef?.adapter?.dispose?.();
    rt.v.activeInteractionRef?.cameraCtrl?.dispose?.();
    rt.v.activeInteractionRef?.dispose?.();
    rt.outskirtsSkirt?.userData?.outskirtsController?.dispose?.();
    rt.v.activeVfxEngineRef?.dispose?.();
    rt.pipCamCtrl?.dispose?.();
    rt.vehicleEnvMaps?.dispose?.();
    const allDepths = new Set([
      rt.composer?.renderTarget1?.depthTexture,
      rt.composer?.renderTarget2?.depthTexture,
      rt.depthCopyTarget?.depthTexture,
    ]);
    for (const dt of allDepths) dt?.dispose?.();
    rt.depthCopyTarget?.dispose?.();
    rt.v.shimmerMaskTarget?.dispose?.();
    rt.fogOfWarPass?.dispose?.();
    rt.heatShimmerPass?.dispose?.();
    rt.tiltShiftDofPass?.dispose?.();
    rt.dioramaGradePass?.dispose?.();
    rt.composer?.dispose?.();
    rt.mainRenderTarget?.dispose?.();
  }
  rt.fn.releasePsoKeepAlive = releasePsoKeepAlive;
  rt.fn.disposePlayResources = disposePlayResources;
  window.addEventListener('beforeunload', () => {
    rt.v.isUnloading = true;
    if (rafHandle) {
      cancelAnimationFrame(rafHandle);
      rafHandle = 0;
    }
  });
  window.addEventListener('pagehide', disposePlayResources);
}

function registerMainLoopController(rt) {
  const {
    airAudio,
    buildingSystem,
    camera,
    combatSystem,
    deployPerfDiag,
    fixedWingBase,
    foliageSystem,
    heavyCardAnim,
    hudGridEl,
    onFixedWingTargetImpact,
    resolveFixedWingDirectHit,
    spatialAudio,
    state,
    support,
    tacticalLines3D,
    terrainUniforms,
    transitionPipeline,
    vfxEngine,
  } = rt;
  const drawMinimap = (...args) => rt.fn.drawMinimap(...args);
  const getActiveHeroUnits = (...args) => rt.fn.getActiveHeroUnits(...args);
  const handleFixedWingBingoFuel = (...args) => rt.fn.handleFixedWingBingoFuel(...args);
  const handleFixedWingEvacuated = (...args) => rt.fn.handleFixedWingEvacuated(...args);
  const handleFixedWingLockLost = (...args) => rt.fn.handleFixedWingLockLost(...args);
  const handleFixedWingWinchester = (...args) => rt.fn.handleFixedWingWinchester(...args);
  const patchDeployCardsQuotaInPlace = (...args) => rt.fn.patchDeployCardsQuotaInPlace(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const renderCardDeck = (...args) => rt.fn.renderCardDeck(...args);
  const renderCmdGrid = (...args) => rt.fn.renderCmdGrid(...args);
  const renderInspector = (...args) => rt.fn.renderInspector(...args);
  const renderMainScene = (...args) => rt.fn.renderMainScene(...args);
  const renderPipWindow = (...args) => rt.fn.renderPipWindow(...args);
  const stepTransportAndInbound = (...args) => rt.fn.stepTransportAndInbound(...args);
  const syncAirLabHeaderBadges = (...args) => rt.fn.syncAirLabHeaderBadges(...args);
  const syncGamepadHudChrome = (...args) => rt.fn.syncGamepadHudChrome(...args);
  const syncTopbarTelemetry = (...args) => rt.fn.syncTopbarTelemetry(...args);
  const updateHudText = (...args) => rt.fn.updateHudText(...args);

  // --- 主渲染循环 ---
  let lastT = performance.now();
  let uiTickAcc = 0;
  let hudTextAcc = 0;
  let fpsFrames = 0;
  let fpsAccMs = 0;

  let firstRafMeasured = false;
  let rafFrameSeq = 0;
  function animate(now) {
    if (rt.v.isUnloading || rt.v.resourcesDisposed) return;
    try {
      rafFrameSeq += 1;
      const trackDiag = !state.fullPrecisionReady || rafFrameSeq <= 40;
      const rafT0 = trackDiag ? performance.now() : 0;
      let tAfterSim = 0;
      let tAfterPip = 0;
      let tAfterRender = 0;
      let tAfterOverlay = 0;
      const dtMs = now - lastT;
      lastT = now;
      if (!state.manualLoop) {
        if (state.coreReady) {
          state.frames.push(dtMs);
          if (state.frames.length > 18000) state.frames.shift();
          rt.v.interaction.step(dtMs, now);
          rt.gunship.prepare();
          transitionPipeline.syncFrame(state.center, state.span, dtMs * 0.001, {
            buildingReady: buildingSystem.isNearReady,
          });
        }
        const nowSec = now * 0.001;
        let microShake = null;
        if (!state.paused && !state.bootCurtainActive) {
          terrainUniforms.uWindTime.value = nowSec;
          foliageSystem.setWindTime(nowSec);
          if (rt.v.airLabController) {
            const labTick = rt.v.airLabController.step(dtMs * 0.001);
            microShake = labTick.shake;
            combatSystem.update(labTick.simDt, labTick.simNowSec, state.span);
          } else {
            const rawDtS = Math.min(0.1, Math.max(0, dtMs * 0.001));
            const dtS = rt.v.hordeLabController ? (rawDtS * rt.v.hordeLabController.timeScale) : rawDtS;
            rt.v.globalSimNowSec += dtS;
            vfxEngine.setFrameCamera(combatSystem.sensorView?.camera ?? camera, combatSystem.sensorView?.span ?? state.span, combatSystem.sensorView?.focus ?? state.center);
            const hordeCombatActive = combatSystem.isHordeCombatActive(); // [SCAV-4 combat mount]
            for (const u of [...combatSystem.heroUnits]) {
              if (u.role === 'fixed_wing' && u.fixedWingController === fixedWingBase) {
                fixedWingBase.step(u, dtS, rt.v.globalSimNowSec, {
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
            const readyRearms = fixedWingBase.pruneRearmCooldowns(rt.v.globalSimNowSec);
            if (readyRearms.length > 0) {
              for (const item of readyRearms) {
                pushHudToast(
                  `${item.shortName || item.name} 整备就绪`,
                  '机场补油补弹完成，可再次呼叫部署',
                  'var(--ui-state-safe)',
                );
              }
              if (state.deployOpen) patchDeployCardsQuotaInPlace();
            }
            combatSystem.update(dtS, rt.v.globalSimNowSec, state.span, state.center); // [SCAV-34 horde mount] [SCAV-4 combat mount]
            stepTransportAndInbound(dtS);
            rt.fn.stepSpecialUnits?.(dtS);
            rt.v.hordeLabController?.update(rawDtS);
            vfxEngine.update(dtS, rt.v.globalSimNowSec);
            try {
              microShake = airAudio.step(camera.position, state.span, dtS, { camera, groundCenter: state.center });
            } catch {
              microShake = null;
            }
          }
        }
        if (spatialAudio && state.coreReady) {
          try {
            spatialAudio.step({ combatSystem, center: state.center, span: state.span, nowMs: now });
          } catch {
            // 音频层故障不得中断 3D 渲染主循环
          }
        }
        if (trackDiag) tAfterSim = performance.now();
        const isDeployTable = Boolean(hudGridEl?.classList.contains('is-deploy-table'));
        const isDeployPick = Boolean(hudGridEl?.classList.contains('is-deploy-pick'));
        // 路线 A 左上极简窄侧栏释放 60%+ 实时 3D 战场，不再冻结/限帧主 3D、也不跳过雷达与 Live PiP
        const shouldRender3DFrame = true;
        rt.v.lastDeployTableRenderMs = 0;
        if (state.coreReady) {
          if (!isDeployPick && !rt.gunship.viewing) {
            renderPipWindow(now, { force: false });
          }
          if (trackDiag) tAfterPip = performance.now();
          if (shouldRender3DFrame && !rt.gunship.viewing) {
            const dt3D = (state.paused || state.bootCurtainActive)
              ? 0
              : Math.min(0.08, dtMs * 0.001 * (rt.v.airLabController ? rt.v.airLabController.timeScale : 1));
            tacticalLines3D.updateFrame({
              dt: dt3D,
              camera,
              viewportHeight: state.internalHeight || 680,
              units: getActiveHeroUnits().filter(u => !u.deployInbound?.locked),
              selectedIds: combatSystem.selectedIds,
              hoveredId: combatSystem.hoveredUnitId,
              interactionMode: rt.v.interaction?.arbiter?.getMode?.() || 'play',
              airStrikePreview: rt.v.interaction?.getAirStrikePreview?.() || null,
              supportPreview: rt.v.activeSupportPreview || null,
              queryGroundHeight: (x, z) => support.heightAt(x, z),
            });
          }
        }
        if (shouldRender3DFrame) {
          const applyShake = Boolean(microShake && microShake.magnitude > 0.001 && Number.isFinite(microShake.x));
          const savedCamX = camera.position.x;
          const savedCamY = camera.position.y;
          const savedCamZ = camera.position.z;
          if (applyShake) {
            camera.position.set(savedCamX + microShake.x, savedCamY + microShake.y, savedCamZ + microShake.z);
            camera.updateMatrixWorld();
          }
          if (!rt.gunship.render()) renderMainScene();
          rt.pipCamCtrl.finishFrame();
          if (isDeployTable) {
            deployPerfDiag.deployTableMain3dRendered += 1;
          } else {
            deployPerfDiag.normalModeMain3dRendered += 1;
          }
          if (trackDiag) tAfterRender = performance.now();
          if (applyShake) {
            camera.position.set(savedCamX, savedCamY, savedCamZ);
            camera.updateMatrixWorld();
          }
          if (state.coreReady) {
            if (!rt.gunship.viewing) rt.v.interaction.renderOverlay();
            rt.gunship.draw();
          }
        }
        if (state.coreReady) {
          drawMinimap(now);
        }
        if (trackDiag) tAfterOverlay = performance.now();

        if (state.coreReady && !state.paused && !state.editorMode && !state.bootCurtainActive) {
          state.matchElapsedS += Math.min(0.25, Math.max(0, dtMs * 0.001));
        }
        uiTickAcc += dtMs;
        hudTextAcc += dtMs;
        fpsFrames++;
        fpsAccMs += dtMs;
        if (fpsAccMs >= 450) {
          const fps = Math.round((fpsFrames * 1000) / Math.max(1, fpsAccMs));
          const shownFps = Math.min(240, fps);
          const fpsEl = document.getElementById('tele-fps-val');
          const fpsNumEl = document.getElementById('tele-fps-num');
          if (fpsNumEl) {
            fpsNumEl.textContent = String(shownFps);
          } else if (fpsEl) {
            fpsEl.textContent = `${shownFps}FPS`;
          }
          if (fpsEl) {
            const tier = fps >= 55 ? 'is-good' : (fps >= 35 ? 'is-warn' : 'is-low');
            if (fpsEl.dataset.fpsTier !== tier) {
              fpsEl.dataset.fpsTier = tier;
              fpsEl.classList.remove('is-good', 'is-warn', 'is-low');
              fpsEl.classList.add(tier);
            }
          }
          fpsFrames = 0;
          fpsAccMs = 0;
        }
        if (hudTextAcc >= 180) {
          hudTextAcc = 0;
          updateHudText();
        }
        // 光电全屏期间整块战术面板不可见。保留仿真和统计，退出后当帧补刷面板。
        if ((uiTickAcc >= 140 || rt.v.gunshipHudDirty) && !state.hudHidden && !rt.gunship.viewing) {
          rt.v.gunshipHudDirty = false;
          uiTickAcc = 0;
          renderInspector();
          renderCmdGrid();
          renderCardDeck({ metricsOnly: true });
          syncTopbarTelemetry();
          rt.fn.syncFixedWingSupportUi?.();
          rt.fn.refreshAirliftFlyoutIfOpen?.();
          syncAirLabHeaderBadges();
          syncGamepadHudChrome();
        }
      }
      if (trackDiag) {
        const rafT1 = performance.now();
        const rafDur = rafT1 - rafT0;
        if (!firstRafMeasured) {
          firstRafMeasured = true;
          state.perfDiag.firstRafStartMs = Number(rafT0.toFixed(1));
          state.perfDiag.firstRafEndMs = Number(rafT1.toFixed(1));
          state.perfDiag.firstRafDurMs = Number(rafDur.toFixed(1));
        }
        if (rafDur >= 30 && state.perfDiag.slowRafFrames.length < 16) {
          state.perfDiag.slowRafFrames.push({
            seq: rafFrameSeq,
            startMs: Number(rafT0.toFixed(1)),
            durMs: Number(rafDur.toFixed(1)),
            simMs: Number(((tAfterSim || rafT0) - rafT0).toFixed(1)),
            pipMs: Number(((tAfterPip || tAfterSim || rafT0) - (tAfterSim || rafT0)).toFixed(1)),
            renderMs: Number(((tAfterRender || tAfterPip || rafT0) - (tAfterPip || tAfterSim || rafT0)).toFixed(1)),
            overlayMs: Number(((tAfterOverlay || tAfterRender || rafT0) - (tAfterRender || rafT0)).toFixed(1)),
            uiMs: Number((rafT1 - (tAfterOverlay || rafT0)).toFixed(1)),
          });
        }
      }
    } catch (err) {
      state.runtimeFrameErrorCount += 1;
      state.runtimeFrameErrors.push({
        seq: rafFrameSeq,
        atMs: Math.round(now),
        message: err?.message || String(err),
        stack: String(err?.stack || '').slice(0, 600),
      });
      if (state.runtimeFrameErrors.length > 16) state.runtimeFrameErrors.shift();
      if (now - state.lastRuntimeErrorLogMs >= 2000) {
        state.lastRuntimeErrorLogMs = now;
        console.error('[SCV animate frame error]', err);
      }
    } finally {
      if (!rt.v.isUnloading && !rt.v.resourcesDisposed) {
        rafHandle = requestAnimationFrame(animate);
      }
    }
  }
  rt.fn.animate = animate;
  return {
    start() {
      rafHandle = requestAnimationFrame(animate);
    },
  };
}

async function bootBattlefield() {
  const rt = createBattleRuntime();
  initSceneCore(rt);
  initPostPipeline(rt);
  registerLifecycleHandlers(rt);
  await runColdStartBoot(rt);
  initUiContextAndWidgets(rt);

  const mPause = registerPauseAndSettingsModule(rt);
  const mStage = registerStageViewportModule(rt);
  const mDeployCargo = registerDeployCargoModule(rt);
  const mDeployTable = registerDeployTableModule(rt);
  const mDeployFlyout = registerDeployFlyoutAndDragModule(rt);
  const mDeployDrag = registerDeployDragModule(rt);
  const mDeploySortie = registerDeploySortieModule(rt);
  const mFwSupport = registerFixedWingSupportModule(rt);
  const mBattleDeck = registerBattleDeckModule(rt);
  const mUnitDetail = registerUnitDetailModule(rt);
  const mCmdRadar = registerCmdRadarModule(rt);
  const mInteractionLabs = registerInteractionLabsModule(rt);
  const mTransportCam = registerTransportCameraModule(rt);
  const mFullPrecision = registerFullPrecisionModule(rt);
  const mUiEvents = registerUiEventsAndDebugModule(rt);
  const mSpecialUnits = registerSpecialUnitsBridgeModule(rt);
  const mMainLoop = registerMainLoopController(rt);

  mPause.mountEarly();
  mStage.mount();
  mSpecialUnits.mount();
  mDeployCargo.mount();
  mDeployTable.mount();
  mDeployDrag.mount();
  mDeploySortie.mount();
  mFwSupport.mount();
  mBattleDeck.mount();
  mUnitDetail.mount();
  mPause.mountLate();
  mDeployFlyout.mount();
  mCmdRadar.mount();
  await mInteractionLabs.mount();
  registerGunship(rt);
  mTransportCam.mount();
  await mFullPrecision.mountPrewarm();
  mUiEvents.mountListenersAndCoreReady();
  mMainLoop.start();
  mUiEvents.mountDebugHandlesAndDevPanel();
  mFullPrecision.startBootReveal();
}

bootBattlefield().catch(err => {
  console.error('[SCV bootBattlefield fatal]', err);
});
