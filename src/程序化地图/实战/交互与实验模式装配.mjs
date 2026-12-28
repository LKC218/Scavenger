import { isGunshipSlug } from '../固定翼炮艇档案.mjs';
import { COMMAND_KEYS } from '../../交互系统/契约与仲裁.mjs';
// 战术交互器装配、AirLab/HordeLab 实验控制器与视角控制（SCAV-119 拆解自 预览入口.html）
import * as THREE from 'three';
import { computeHorPlusCameraFrustum } from '/src/程序化地图/渲染基线.mjs';
import { resolveWeaponIconKind } from '/ui/图标与标绘.mjs';
import { createTacticalInteraction } from '/src/交互系统/入口接入.mjs';
import { resolveVehicleArchetype } from '/src/交互系统/契约与仲裁.mjs';
import {
  getFixedWingSpec,
  resolveFixedWingInboundSpeedMps,
} from '/src/程序化地图/固定翼底座.mjs';
import { evaluateAirdropCargoManifest } from '/src/程序化地图/运输机空投.mjs';
import { FixedWingAirLabController } from '/src/程序化地图/固定翼调试模式.mjs';
import { createUavCommands } from './无人机指挥.mjs';
import { dispatchAirStrikes, showStrikeResult, weaponWheelSlot } from './固定翼战术支援指挥.mjs';
export function registerInteractionLabsModule(rt) {
  rt.uav = createUavCommands(rt);
  const {
    ROE_CN_SHORT,
    airAudio,
    airLabUnit,
    b1Manifest,
    b3Manifest,
    buildingSystem,
    camera,
    combatSystem,
    editor,
    escStack,
    fixedWingBase,
    hordeLabInitSimFog,
    host,
    initialHordePopulation,
    isAirLabMode,
    isHordeLabMode,
    minimapEngine,
    physicsEngine,
    renderer,
    scene,
    spatialAudio,
    state,
    sun,
    support,
    syncHordeLabHudVisibility,
    tacticalLines3D,
    terrainPool,
    transitionCtrl,
    transitionPipeline,
    vfxEngine,
  } = rt;
  const cycleDeployCategory = (...args) => rt.fn.cycleDeployCategory(...args);
  const cycleDeployTransportTier = (...args) => rt.fn.cycleDeployTransportTier(...args);
  const cycleSelectedRoe = (...args) => rt.fn.cycleSelectedRoe(...args);
  const deployVehicleFlow = (...args) => rt.fn.deployVehicleFlow(...args);
  const getActiveHeroUnits = (...args) => rt.fn.getActiveHeroUnits(...args);
  const getPrimaryActiveUnit = (...args) => rt.fn.getPrimaryActiveUnit(...args);
  const handleFixedWingBingoFuel = (...args) => rt.fn.handleFixedWingBingoFuel(...args);
  const handleFixedWingEvacuated = (...args) => rt.fn.handleFixedWingEvacuated(...args);
  const handleFixedWingWinchester = (...args) => rt.fn.handleFixedWingWinchester(...args);
  const patchDeployCardsQuotaInPlace = (...args) => rt.fn.patchDeployCardsQuotaInPlace(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const renderCardDeck = (...args) => rt.fn.renderCardDeck(...args);
  const renderCmdGrid = (...args) => rt.fn.renderCmdGrid(...args);
  const renderCmdPager = (...args) => rt.fn.renderCmdPager(...args);
  const renderInspector = (...args) => rt.fn.renderInspector(...args);
  const renderPipWindow = (...args) => rt.fn.renderPipWindow(...args);
  const renderUnitDetailCard = (...args) => rt.fn.renderUnitDetailCard(...args);
  const resolveDeployBatchLimits = (...args) => rt.fn.resolveDeployBatchLimits(...args);
  const setAspectProfile = (...args) => rt.fn.setAspectProfile(...args);
  const setDeckExpanded = (...args) => rt.fn.setDeckExpanded(...args);
  const setDeployBatchCount = (...args) => rt.fn.setDeployBatchCount(...args);
  const setDeployDrawerOpen = (...args) => rt.fn.setDeployDrawerOpen(...args);
  const setEditorDrawerOpen = (...args) => rt.fn.setEditorDrawerOpen(...args);
  const setHudHidden = (...args) => rt.fn.setHudHidden(...args);
  const setMinimapExpanded = (...args) => rt.fn.setMinimapExpanded(...args);
  const setPaused = (...args) => rt.fn.setPaused(...args);
  const setUnitDetailOpen = (...args) => rt.fn.setUnitDetailOpen(...args);
  const syncAirLabHeaderBadges = (...args) => rt.fn.syncAirLabHeaderBadges(...args);
  const syncCombatHud = (...args) => rt.fn.syncCombatHud(...args);
  const syncDeployLayoutMode = (...args) => rt.fn.syncDeployLayoutMode(...args);
  const syncEditorDrawer = (...args) => rt.fn.syncEditorDrawer(...args);
  const syncGamepadHudChrome = (...args) => rt.fn.syncGamepadHudChrome(...args);
  const syncHudRestoreChipLabel = (...args) => rt.fn.syncHudRestoreChipLabel(...args);
  const triggerFixedWingEvacuate = (...args) => rt.fn.triggerFixedWingEvacuate(...args);
  const updateHudText = (...args) => rt.fn.updateHudText(...args);


  function flyCameraTo(x, z, span, angle) {
    rt.v.interaction.cameraCtrl.flyTo(x, z, span, angle);
  }

  async function setCameraView(x, z, span, angle = state.angle, opts = {}) {
    return rt.v.interaction.setView({
      focus: {x, z},
      span,
      yaw: angle,
      immediate: opts.immediate !== false,
    });
  }

  rt.fn.flyCameraTo = flyCameraTo;
  rt.fn.setCameraView = setCameraView;

  return {
    async mount() {
      rt.v.interaction = createTacticalInteraction({
        host,
        canvas: renderer.domElement,
        camera,
        sun,
        state,
        terrainPool,
        support,
        physics: physicsEngine,
        combatSystem,
        editor,
        b1Manifest,
        b3Manifest,
        transitionCtrl,
        transitionPipeline,
        buildingSystem,
        computeHorPlusCameraFrustum,
        THREE,
        escStack,
        minimapBox: document.getElementById('hud-minimap-box'),
        minimapScreenToWorld: (e, boxEl) => minimapEngine.screenEventToWorld(e, boxEl, state),
        hudBridge: {
          queryStrikeFog: fixedWingBase.fogQuery,
          get gunship() { return rt.gunship; },
          onPrimarySelection: id => rt.radio?.select(id),
          onMovement: (result, planes) => rt.radio?.command(result, planes),
          onUnitsStopped: ids => rt.radio?.stop(ids),
          syncCombatHud,
          requestRosterReset: () => rt.fn.requestRosterReset(),
          pushToast: pushHudToast,
          updateHudText,
          syncEditorDrawer,
          setEditorDrawerOpen,
          setDeployDrawerOpen,
          cycleDeployCategory,
          handleSettingsPad: (...args) => rt.v.pauseSettingsOpen && rt.v.pauseSettingsCtrl?.handlePad(...args),
          cycleDeployTransportTier,
          isExternalCardDragging: () => Boolean(rt.fn.isExternalCardDragging?.()),
          isExternalFollowTarget: id => Boolean(rt.fn.isExternalFollowTarget?.(id)),
          tryClickTransportFlight: (pt, meta) => rt.fn.tryClickTransportFlight?.(pt, meta),
          tryFallbackFollowTransport: () => rt.fn.tryFallbackFollowTransport?.(),
          sampleHoverTransportFlight: (lx, ly) => rt.fn.sampleHoverTransportFlight?.(lx, ly),
          tryClickMinimapTransport: (ev, pt, box) => Boolean(rt.fn.tryClickMinimapTransport?.(ev, pt, box)),
          handleDeployOverlayKeydown: (ev) => Boolean(rt.fn.handleDeployOverlayKeydown?.(ev)),
          toggleFixedWingSupport: (which) => rt.fwSupport?.togglePanel?.(which),
          isFixedWingSupportTargeting: () => Boolean(rt.fwSupport?.isTargeting?.()),
          rotateFixedWingSupportHeading: (deltaRad) => rt.fwSupport?.rotateHeading?.(deltaRad),
          commitFixedWingSupportAt: (pt) => rt.fwSupport?.commitAt?.(pt),
          cancelFixedWingSupport: () => rt.fwSupport?.closeAll?.(),
          deployVehicleAt: (slug, worldPt, opts) => deployVehicleFlow(slug, worldPt, opts),
          getDeployBatchCount: () => rt.v.deployBatchCount,
          setDeployBatchCount: (n) => setDeployBatchCount(n),
          resolveDeployPreviewMeta: (slug) => {
            if (rt.v.activePickCargoItems && rt.v.activePickCargoItems.length > 0) {
              const cm = evaluateAirdropCargoManifest(rt.v.activePickCargoItems, rt.v.deployCargoPreferredTier);
              const first = rt.v.activePickCargoItems[0];
              rt.v.interaction?.overlayLayer?.setDeployPreferredTier?.(cm.tier || rt.v.deployCargoPreferredTier);
              return {
                name: cm.isMixed ? `${cm.label} 混编` : (first.name || first.slug),
                iconKind: first.iconKind || 'mbt',
                role: 'ground',
                channel: 'ground',
                deployCategory: first.deployCategory || 'armor',
                count: cm.count,
                spacingM: cm.spacingM,
                preferredTier: cm.tier || rt.v.deployCargoPreferredTier,
                batchItems: rt.v.activePickCargoItems.map(it => ({
                  slug: it.slug,
                  iconKind: it.iconKind,
                  deployCategory: it.deployCategory,
                  preferredTier: cm.tier || rt.v.deployCargoPreferredTier,
                })),
              };
            }
            const limits = resolveDeployBatchLimits(slug);
            if (limits.isGround) {
              rt.v.interaction?.overlayLayer?.setDeployPreferredTier?.(limits.preferredTier);
            } else {
              rt.v.interaction?.overlayLayer?.setDeployPreferredTier?.(null);
            }
            const rec = rt.v.deployCatalogCache.find(it => it.slug === slug);
            if (rec) {
              return {
                name: rec.name || slug,
                iconKind: rec.iconKind || 'mbt',
                role: rec.channel === 'heli' ? 'helicopter' : (rec.channel === 'plane' ? 'fixed_wing' : 'ground'),
                channel: rec.channel || 'ground',
                deployCategory: rec.deployCategory || '',
                count: limits.isGround ? Math.min(rt.v.deployBatchCount, limits.maxCount) : 1,
                spacingM: limits.spec?.spacingM,
                preferredTier: limits.isGround ? limits.preferredTier : null,
                orbitRadiusM: rec.channel === 'plane' ? (getFixedWingSpec(slug)?.flightProfile?.orbitRadiusM || 150) : undefined,
                inboundSpeedMps: rec.channel === 'plane' ? resolveFixedWingInboundSpeedMps(slug) : undefined,
              };
            }
            const arch = resolveVehicleArchetype({ slug });
            const ch = arch.channel || 'ground';
            const cat = (ch === 'heli' || ch === 'plane')
              ? ch
              : (arch.iconKind === 'mbt' ? 'armor' : ((arch.iconKind === 'arty' || arch.iconKind === 'aa') ? 'support' : 'recon_ifv'));
            return {
              name: slug,
              iconKind: arch.iconKind || 'mbt',
              role: arch.role || 'ground',
              channel: ch,
              deployCategory: cat,
              count: limits.isGround ? Math.min(rt.v.deployBatchCount, limits.maxCount) : 1,
              spacingM: limits.spec?.spacingM,
              preferredTier: limits.isGround ? limits.preferredTier : null,
              orbitRadiusM: ch === 'plane' ? (getFixedWingSpec(slug)?.flightProfile?.orbitRadiusM || 150) : undefined,
              inboundSpeedMps: ch === 'plane' ? resolveFixedWingInboundSpeedMps(slug) : undefined,
            };
          },
          checkDeployPointValid: (slug, worldPt) => {
            if (!worldPt || !Number.isFinite(worldPt.x) || !Number.isFinite(worldPt.z)) {
              return { valid: false, reason: '请将准星移至 9km 有效地形内部' };
            }
            const bounds = physicsEngine?.b3Manifest?.bounds || b3Manifest?.bounds || { minX: -4425, maxX: 4575, minZ: -4150, maxZ: 4850 };
            const margin = 20.0;
            if (
              worldPt.x < bounds.minX + margin || worldPt.x > bounds.maxX - margin
              || worldPt.z < bounds.minZ + margin || worldPt.z > bounds.maxZ - margin
            ) {
              return { valid: false, reason: '超出 9km 战区有效部署边界' };
            }
            const rec = rt.v.deployCatalogCache.find(it => it.slug === slug);
            const isAir = !(rt.v.activePickCargoItems && rt.v.activePickCargoItems.length > 0) && (rec?.channel === 'heli' || rec?.channel === 'plane');
            if (!isAir && physicsEngine?.isPointBlocked?.(worldPt.x, worldPt.z, 5.5)) {
              return { valid: false, reason: '存在建筑或障碍物占用，无法落地' };
            }
            return { valid: true, reason: '' };
          },
          onDeployPickCancelled: (reason) => {
            if (rt.v.shiftRapidReenterTimer) {
              window.clearTimeout(rt.v.shiftRapidReenterTimer);
              rt.v.shiftRapidReenterTimer = 0;
            }
            rt.v.shiftRapidDropCount = 0;
            rt.v.deployPickTempOverride = false;
            rt.v.activePickCargoItems = null;
            rt.v.deployPreferredTier = null;
            if (rt.v.activeSupportPreview?.mode === 'v22_downwash') rt.v.activeSupportPreview = null;
            rt.v.interaction?.overlayLayer?.setDeployPreferredTier?.(null);
            if (reason === 'right_click' && state.deployPickReturnTable) {
              state.deployPickReturnTable = false;
              setDeployDrawerOpen(true);
              pushHudToast('已返回增援面板', '可继续选择单位或更换运输方案', 'var(--ui-state-select)');
              return true;
            }
            state.deployPickReturnTable = false;
            syncDeployLayoutMode();
            return false;
          },
          setPaused,
          setHudHidden,
          setAspectProfile,
          toggleUnitDetailCard: (open) => setUnitDetailOpen(open ?? !state.unitDetailOpen),
          // 试飞台的单机快捷键由专用监听器处理。仅在所选机型有对应对地武器时占用裸数字键。
          invokeTacticalWeapon: index => {
            if (isAirLabMode || state.deployOpen || state.editorMode || rt.fwSupport?.isTargeting?.()) return false;
            const u = getPrimaryActiveUnit();
            if (!u || u.fixedWingController !== fixedWingBase) return false;
            const w = fixedWingBase.getWeaponsTelemetry(u).filter(it => it.canTargetGround && it.maxAmmo > 0)[index];
            if (!w?.tactical) return false;
            if (state.cmdPage !== 'attack') {
              state.cmdPage = 'attack';
              renderCmdPager();
            }
            renderCmdGrid({ force: true });
            const card = rt.v.lastRenderedCmdCards[index];
            if (card?.weaponId === w.id) card.act();
            return true;
          },
          issueFixedWingStrike: ({ spec, startPos = null, endPos = null, targetPos = null, dropPoints = null, queue = false } = {}) => {
            if (!spec) return null;
            if (spec.actionCmd === 'recon') {
              if (!combatSystem.selectedIds.has(spec.ownerId) || combatSystem.selectedUnitId !== spec.ownerId) {
                return rt.uav.notify(rt.uav.missing());
              }
              if (spec.inputMode === 'drag_line') return rt.uav.api.assignUavSweep(spec.ownerId, startPos, endPos);
              return rt.uav.api.assignUavZone(spec.ownerId, targetPos, spec.append || queue);
            }
            if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) {
              spatialAudio.unlockByGesture?.();
            }
            const selIds = [...combatSystem.selectedIds];
            if (!selIds.length && combatSystem.selectedUnitId) selIds.push(combatSystem.selectedUnitId);
            if (spec.isSpecialSkill) {
              const res = rt.fn.issueSpecialUnitSkill?.({ unitIds: selIds, spec, startPos, endPos, targetPos });
              if (res?.ok) {
                pushHudToast(
                  `ZHONGYA-04：${spec.shortLabel || spec.name}`,
                  `${spec.categoryLabel || '主动燃烧技能'}已执行 · 冷却 ${spec.cooldownSec || 10}s`,
                  'var(--ui-ch-ground)',
                );
              } else {
                pushHudToast('主动技能未执行', res?.reason || '技能冷却中或超出射程', 'var(--ui-state-warn)');
              }
              syncCombatHud();
              return res || null;
            }
            if (spec.tactical && spec.ownerId && (combatSystem.selectedUnitId !== spec.ownerId || !selIds.includes(spec.ownerId))) {
              pushHudToast('已切换主选单位', '请重新选择武器', 'var(--ui-state-warn)');
              return { ok: false, reason: '已切换主选单位' };
            }
            const planes = getActiveHeroUnits().filter(u => selIds.includes(u.id) && u.role === 'fixed_wing');
            for (const u of planes) airAudio?.preloadFixedWingAudio?.(u.slug);
            if (!planes.length) {
              pushHudToast('未选中固定翼', '请先选择固定翼战机再执行空中打击', 'var(--ui-state-warn)');
              return null;
            }
            if (spec.actionCmd === 'sprint') {
              const pt = targetPos || startPos || endPos;
              let lastSprintRes = null;
              for (const p of planes) {
                if (p.fixedWingController !== fixedWingBase) {
                  fixedWingBase.attachUnit(p, { orbitCenter: p.orbitCenter || { x: 0, z: 85 }, THREE });
                }
                lastSprintRes = fixedWingBase.issueDirectSprint(p, pt, { audioBridge: airAudio });
              }
              if (lastSprintRes?.ok === false) {
                pushHudToast('直飞未执行', lastSprintRes.reason, 'var(--ui-state-warn)');
                return lastSprintRes;
              }
              const tPath = fixedWingBase.getOrbitTransitPath(planes[0]);
              const etaTxt = tPath ? ` · ETA ${tPath.etaSec}s` : '';
              pushHudToast(
                `${planes.length > 1 ? `${planes.length} 架战机` : planes[0].shortName}：高速直飞`,
                `最高极速直线赶赴目的地${etaTxt}，抵达自动降速盘旋`,
                'var(--ui-ch-plane)',
              );
              syncCombatHud();
              return lastSprintRes;
            }
            const simSec = rt.v.airLabController ? rt.v.airLabController.simNowSec : rt.v.globalSimNowSec;
            const result = dispatchAirStrikes(planes, p => {
              if (p.fixedWingController !== fixedWingBase) {
                fixedWingBase.attachUnit(p, { orbitCenter: p.orbitCenter || { x: 0, z: 85 }, THREE });
              }
              return fixedWingBase.issueStrikeCommand(
                p,
                { weaponId: spec.id, cmd: spec.actionCmd, startPos, endPos, targetPos, dropPoints, queue },
                { simNowSec: simSec, terrainSupport: support, audioBridge: airAudio, vfxEngine },
              );
            });
            const { plane, ...receipt } = result;
            showStrikeResult(result, spec, result.ok ? fixedWingBase.getPredictedFlightPath(plane) : null, pushHudToast);
            syncCombatHud();
            return receipt;
          },
          setFixedWingOrbitZone: (ids, point, orbitRadius = null, append = false) => {
            if (!Array.isArray(ids) || !point) return { handled: false, toasted: false };
            const accepted = [];
            const rejected = new Map();
            let observed = false;
            let anySprint = false, queuedTransfers = 0, refused = false;
            let firstPlane = null;
            for (const id of ids) {
              const u = getActiveHeroUnits().find(it => it.id === id && it.role === 'fixed_wing');
              if (u && u.fixedWingController === fixedWingBase) {
                if (!firstPlane) firstPlane = u;
                const recon = rt.uav.isUav(u);
                const res = recon ? rt.uav.api.assignUavZone(id, point, append, orbitRadius)
                  : fixedWingBase.setOrbitZone(u, point, orbitRadius, { sprint: 'auto', audioBridge: airAudio, append });
                if (res?.ok) {
                  accepted.push(id);
                  if (!res.queued) {
                    u.waypoints = [];
                    u.wpIndex = 0;
                    u.job = null;
                    u.queue = [];
                    u.commandStatus = null;
                  }
                } else {
                  refused = true;
                  rejected.set(id, res?.reason || '转场命令未执行');
                  if (!recon) {
                    u.orbitCenter = { ...fixedWingBase.getUnitState(u).orbitCenter };
                    pushHudToast('无法转场', rejected.get(id), 'var(--ui-state-warn)');
                  }
                }
                if (recon) { observed = true; continue; }
                if (res?.queued) queuedTransfers = res.queueLength;
                if (res?.sprinting) anySprint = true;
              }
            }
            let toasted = refused || observed;
            if (queuedTransfers) {
              pushHudToast('已追加转场', `待执行 ${queuedTransfers} 处 · 当前火力任务完成后转场`, 'var(--ui-ch-plane)');
              toasted = true;
            } else if (!accepted.length) {
              return { accepted, rejected, handled: Boolean(firstPlane), toasted };
            } else if (anySprint && firstPlane) {
              const tPath = fixedWingBase.getOrbitTransitPath(firstPlane);
              const etaTxt = tPath ? ` · ETA ${tPath.etaSec}s` : '';
              pushHudToast('固定翼高速直飞转场', `最高速度切入目标盘旋圈${etaTxt}，抵达后自动降速盘旋`, 'var(--ui-ch-plane)');
              toasted = true;
            } else if (Number.isFinite(orbitRadius)) {
              pushHudToast('固定翼自定义盘旋区已更新', `盘旋半径 R${Math.round(orbitRadius)}m`, 'var(--ui-ch-plane)');
              toasted = true;
            }
            return {
              accepted, rejected,
              handled: Boolean(firstPlane),
              sprinting: anySprint,
              customRadius: Number.isFinite(orbitRadius),
              toasted,
            };
          },
          cancelFixedWingStrike: (ids) => {
            if (!Array.isArray(ids)) return;
            const simSec = rt.v.airLabController ? rt.v.airLabController.simNowSec : rt.v.globalSimNowSec;
            for (const id of ids) {
              const u = getActiveHeroUnits().find(it => it.id === id && it.role === 'fixed_wing');
              if (u && u.fixedWingController === fixedWingBase) {
                fixedWingBase.triggerCommand(u, isGunshipSlug(u.slug) ? 'abortSide' : 'orbit', u.orbitCenter, {
                  simNowSec: simSec,
                  terrainSupport: support,
                  audioBridge: airAudio,
                  vfxEngine,
                });
              }
            }
            syncCombatHud();
          },
          toggleAirStrip: () => {
            setDeckExpanded(!state.deckExpanded);
          },
          toggleMinimapExpanded: () => {
            setMinimapExpanded(!state.minimapExpanded);
          },
          getMinimapEngine: () => minimapEngine,
          invokeCmdSlot: (slotIndex) => {
            const card = rt.v.lastRenderedCmdCards[slotIndex];
            if (!card || card.standbySlot || card.empty || typeof card.act !== 'function') return false;
            const result = card.act();
            renderCmdGrid({ force: true });
            return result !== false;
          },
          invokeUtilSlot: (slotIndex) => {
            const util = rt.v.lastRenderedCmdUtils[slotIndex];
            if (!util || typeof util.act !== 'function') return false;
            util.act();
            renderCmdGrid({ force: true });
            return true;
          },
          toggleCmdPage: (dir = 1) => {
            const next = state.cmdPage === 'attack' ? 'move' : 'attack';
            state.cmdPage = next;
            renderCmdPager();
            renderCmdGrid({ force: true, animateDir: dir >= 0 ? 'down' : 'up' });
            syncAirLabHeaderBadges();
            return next;
          },
          setR2CommandLayer: (active) => {
            const next = Boolean(active);
            if (Boolean(state.r2CmdLayer) === next) return;
            state.r2CmdLayer = next;
            renderCmdGrid({ force: true });
            syncGamepadHudChrome();
          },
          onInputModeChange: (info) => {
            if (info?.mode === 'gamepad') {
              rt.v.deckHoverCtrl?.hide?.();
            }
            syncHudRestoreChipLabel();
            renderCardDeck({ metricsOnly: false });
            renderCmdGrid({ force: true });
            syncGamepadHudChrome();
            renderPipWindow(performance.now(), { force: true });
          },
          onFirstGamepadGesture: () => {
            if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) {
              spatialAudio.unlockByGesture?.();
            }
            airAudio?.preloadFixedWingAudio?.(getActiveHeroUnits().find(u => u.id === combatSystem.selectedUnitId)?.slug);
          },
          getUnitFuelTelemetry: (u) => {
            if (!u || u.role !== 'fixed_wing') return null;
            return u.fuelTelemetry || (u.fixedWingController === fixedWingBase ? fixedWingBase.getUnitTelemetry(u) : null);
          },
          getWeaponCooldown: (u, spec) => {
            if (!u || !spec || u.fixedWingController !== fixedWingBase) return 0;
            const list = fixedWingBase.getWeaponsTelemetry(u) || [];
            const hit = list.find(w => w.id === spec.id);
            return Number(hit?.cooldownRemaining) || 0;
          },
          getWheelModel: () => {
            const selIds = [...combatSystem.selectedIds];
            const activeUnits = getActiveHeroUnits();
            const selUnits = selIds.length
              ? activeUnits.filter(it => selIds.includes(it.id))
              : (combatSystem.selectedUnitId ? activeUnits.filter(it => it.id === combatSystem.selectedUnitId) : []);
            const u = getPrimaryActiveUnit();
            const iState = rt.v.interaction?.getState?.();
            const followOn = Boolean(iState?.followModeActive || iState?.followUnitId);
            const targetingOn = iState?.mode === 'targeting';
            const activeAirSpec = rt.v.interaction?.getActiveAirStrikeSpec?.() || null;

            if (!u) {
              return {
                eyebrow: '待命 · 无选中',
                eyebrowTone: 'select',
                slots: [
                  {
                    id: 'deployDrawer',
                    label: '增援面板',
                    key: 'B',
                    modeTag: '抽屉',
                    iconType: 'hud',
                    iconName: 'layers',
                    tone: 'neutral',
                    status: state.deployOpen ? 'active' : 'ready',
                    charge: state.deployOpen ? '已开' : '',
                  },
                  null,
                  {
                    id: 'defaultRoster',
                    label: '替换为默认编队',
                    key: COMMAND_KEYS.replace,
                    modeTag: '替换',
                    iconType: 'hud',
                    iconName: 'reset',
                    tone: 'neutral',
                    status: 'ready',
                  },
                  {
                    id: 'resetView',
                    label: '视野复位',
                    key: 'R',
                    modeTag: '瞬发',
                    iconType: 'hud',
                    iconName: 'focus',
                    tone: 'neutral',
                    status: 'ready',
                  },
                  null,
                  null,
                  null,
                  null,
                ],
              };
            }

            const roles = new Set(selUnits.map(it => it.role));
            if (roles.size > 1) {
              return {
                eyebrow: `混选 · ${selUnits.length} 单位`,
                eyebrowTone: 'select',
                slots: [
                  null,
                  null,
                  { id: 'stop', label: '停航待命', key: 'X', modeTag: '全组', iconType: 'hud', iconName: 'stop', tone: 'neutral', status: 'ready' },
                  { id: 'resetView', label: '视野复位', key: 'R', modeTag: '瞬发', iconType: 'hud', iconName: 'reset', tone: 'neutral', status: 'ready' },
                  { id: 'follow', label: '持续跟随', key: 'G', modeTag: '开关', iconType: 'hud', iconName: 'follow', tone: 'neutral', status: followOn ? 'active' : 'ready', charge: followOn ? '跟随' : '' },
                  { id: 'focus', label: '聚焦视野', key: 'F', modeTag: '选区', iconType: 'hud', iconName: 'focus', tone: 'neutral', status: 'ready' },
                  document.body.dataset.inputMode === 'gamepad'
                    ? { id: 'unitDetail', label: '详情档案', key: 'I', modeTag: '卡片', iconType: 'hud', iconName: 'info', tone: 'neutral', status: state.unitDetailOpen ? 'active' : 'ready' }
                    : null,
                  null,
                ],
              };
            }

            const isFixedWing = Boolean(u.role === 'fixed_wing' && u.fixedWingController === fixedWingBase);
            if (isFixedWing) {
              const fwTel = fixedWingBase.getUnitTelemetry(u);
              const groundWeapons = fixedWingBase.getWeaponsTelemetry(u).filter(w => w.canTargetGround && w.maxAmmo > 0);
              const activeId = targetingOn ? activeAirSpec?.id : '';
              const weaponSlot = index => weaponWheelSlot(groundWeapons[index], index, activeId, resolveWeaponIconKind(groundWeapons[index].kind));
              const sprintArming = Boolean(targetingOn && activeAirSpec?.id === 'fw_direct_sprint');
              const sprinting = fwTel?.flightState === 'sprint' && !fwTel.reconSweep;
              const isSprintActive = sprintArming || sprinting;
              const isRtb = fwTel?.flightState === 'rtb';
              const isEvac = fwTel?.flightState === 'evacuated';
              const isLowAlt = fwTel?.altitudeMode === 'low';
              const lowAltM = fwTel?.gameStats?.lowAltitudeM || 135;
              const highAltM = fwTel?.gameStats?.highAltitudeM || 215;

              return {
                eyebrow: selUnits.length > 1 ? `固定翼 · ${selUnits.length} 架` : `${u.shortName} · 固定翼`,
                eyebrowTone: 'plane',
                slots: [
                  groundWeapons.length ? weaponSlot(0) : rt.uav.wheel(u, fwTel),
                  {
                    id: 'fw_sprint',
                    label: sprinting ? '直飞中' : '高速直飞',
                    key: 'M',
                    modeTag: '点选',
                    iconType: 'hud',
                    iconName: 'sprint',
                    tone: 'plane',
                    status: isSprintActive ? 'active' : 'ready',
                    charge: sprintArming ? '选点' : (sprinting ? '极速' : ''),
                  },
                  {
                    id: 'stop',
                    label: '停航待命',
                    key: 'X',
                    modeTag: '瞬发',
                    iconType: 'hud',
                    iconName: 'stop',
                    tone: 'neutral',
                    status: 'ready',
                  },
                  {
                    id: 'fw_evacuate',
                    label: fwTel?.bingoLockedRtb ? '低油返航' : isRtb ? '取消撤离' : (isEvac ? '重新进场' : '撤离战区'),
                    key: 'T',
                    modeTag: '返航',
                    iconType: 'hud',
                    iconName: 'evacuate',
                    tone: 'danger',
                    status: (isRtb || isEvac) ? 'active' : 'ready',
                    charge: isRtb ? '返航' : (isEvac ? '离场' : ''),
                  },
                  groundWeapons[2] && (groundWeapons[2].tactical || isGunshipSlug(u.slug)) ? weaponSlot(2) : {
                    id: 'follow',
                    label: '持续跟随',
                    key: 'G',
                    modeTag: '开关',
                    iconType: 'hud',
                    iconName: 'follow',
                    tone: 'neutral',
                    status: followOn ? 'active' : 'ready',
                    charge: followOn ? '跟随' : '',
                  },
                  groundWeapons[1] && (groundWeapons[1].tactical || isGunshipSlug(u.slug)) ? weaponSlot(1) : {
                    id: 'focus',
                    label: '聚焦视野',
                    key: 'F',
                    modeTag: '瞬发',
                    iconType: 'hud',
                    iconName: 'focus',
                    tone: 'neutral',
                    status: 'ready',
                  },
                  rt.uav.wheel(u, fwTel, true) ?? {
                    id: 'fw_flare',
                    label: '热诱弹',
                    key: 'C',
                    modeTag: '瞬发',
                    iconType: 'hud',
                    iconName: 'flare',
                    tone: 'plane',
                    status: 'ready',
                  },
                  isGunshipSlug(u.slug) ? {
                    id: 'fw_optics', label: '光电火控', key: 'O', modeTag: '视角',
                    iconType: 'hud', iconName: 'focus', tone: 'plane', status: 'ready',
                  } : {
                    id: 'fw_altitude',
                    label: isLowAlt ? `低空 ${lowAltM}m` : `高空 ${highAltM}m`,
                    key: 'V',
                    modeTag: '开关',
                    iconType: 'hud',
                    iconName: 'altitude',
                    tone: 'plane',
                    status: isLowAlt ? 'active' : 'ready',
                  },
                ],
              };
            }

            const isHeli = u.role === 'helicopter' || u.role === 'heli';
            const unitTone = isHeli ? 'heli' : 'ground';
            const isGroundAtk = Boolean(targetingOn && !activeAirSpec);
            const isGuard = Boolean(u.groundGuard);

            const shortModelTag = String(u.shortName || u.id || '').split(' ')[0];
            return {
              eyebrow: selUnits.length > 1 ? `${isHeli ? '旋翼' : '地面'} · ${selUnits.length} 单位` : `${shortModelTag} · ${isHeli ? '旋翼' : '地面'}`,
              eyebrowTone: unitTone,
              slots: [
                {
                  id: 'attackGround',
                  label: '强制攻地',
                  key: 'K',
                  modeTag: '瞄准',
                  iconType: 'hud',
                  iconName: 'attack',
                  tone: unitTone,
                  status: isGroundAtk ? 'active' : 'ready',
                  charge: isGroundAtk ? '瞄准' : '',
                },
                {
                  id: 'guard',
                  label: isGuard ? '警戒中' : '警戒守备',
                  key: 'Z',
                  modeTag: '开关',
                  iconType: 'hud',
                  iconName: 'shield',
                  tone: unitTone,
                  status: isGuard ? 'active' : 'ready',
                  charge: isGuard ? '已开' : '',
                },
                {
                  id: 'stop',
                  label: '停航待命',
                  key: 'X',
                  modeTag: '瞬发',
                  iconType: 'hud',
                  iconName: 'stop',
                  tone: 'neutral',
                  status: 'ready',
                },
                {
                  id: 'resetView',
                  label: '视野复位',
                  key: 'R',
                  modeTag: '瞬发',
                  iconType: 'hud',
                  iconName: 'reset',
                  tone: 'neutral',
                  status: 'ready',
                },
                {
                  id: 'follow',
                  label: '持续跟随',
                  key: 'G',
                  modeTag: '开关',
                  iconType: 'hud',
                  iconName: 'follow',
                  tone: 'neutral',
                  status: followOn ? 'active' : 'ready',
                  charge: followOn ? '跟随' : '',
                },
                {
                  id: 'focus',
                  label: '聚焦视野',
                  key: 'F',
                  modeTag: '瞬发',
                  iconType: 'hud',
                  iconName: 'focus',
                  tone: 'neutral',
                  status: 'ready',
                },
                document.body.dataset.inputMode === 'gamepad'
                  ? {
                    id: 'unitDetail',
                    label: '详情档案',
                    key: 'I',
                    modeTag: '卡片',
                    iconType: 'hud',
                    iconName: 'info',
                    tone: 'neutral',
                    status: state.unitDetailOpen ? 'active' : 'ready',
                  }
                  : null,
                document.body.dataset.inputMode === 'gamepad'
                  ? {
                    id: 'cycleRoe',
                    label: `交战:${ROE_CN_SHORT[u.roe || 'free'] || '自由'}`,
                    key: 'ROE',
                    modeTag: '切换',
                    iconType: 'hud',
                    iconName: 'attack',
                    tone: (u.roe || 'free') === 'free' ? 'danger' : ((u.roe || 'free') === 'return' ? 'select' : 'ground'),
                    status: 'ready',
                  }
                  : null,
              ],
            };
          },
          executeWheelCommand: (slot) => {
            if (!slot || !slot.id) return false;
            const u = getPrimaryActiveUnit();
            const iState = rt.v.interaction?.getState?.();
            const targetingOn = iState?.mode === 'targeting';
            const activeAirSpec = rt.v.interaction?.getActiveAirStrikeSpec?.() || null;

            if (slot.id === 'unitDetail') {
              setUnitDetailOpen(!state.unitDetailOpen);
              return true;
            }
            if (slot.id === 'cycleRoe') {
              return cycleSelectedRoe();
            }

            if (slot.id === 'deployDrawer') {
              setDeployDrawerOpen(!state.deployOpen);
              return true;
            }
            if (slot.id === 'defaultRoster') {
              rt.fn.requestRosterReset();
              return true;
            }
            if (slot.id === 'resetView') {
              rt.v.interaction?.cameraCtrl?.flyTo?.(isAirLabMode ? -10 : 0, isAirLabMode ? 36 : 85, isAirLabMode ? 280 : 135, 0);
              pushHudToast(isAirLabMode ? '视野已复位至跑道靶区' : '视野已复位至跑道核心战区');
              return true;
            }
            if (slot.id === 'focus') {
              rt.v.interaction?.focusSelection?.();
              return true;
            }
            if (slot.id === 'follow') {
              rt.v.interaction?.toggleFollow?.();
              return true;
            }
            if (slot.id === 'stop') {
              rt.v.interaction?.cancelSelectedUnits?.();
              return true;
            }
            if (slot.id === 'attackGround') {
              if (targetingOn && !activeAirSpec) rt.v.interaction?.exitToPlay?.();
              else rt.v.interaction?.enterTargetingMode?.();
              return true;
            }
            if (slot.id === 'guard') {
              if (!u) return false;
              u.groundGuard = !u.groundGuard;
              syncCombatHud();
              pushHudToast(`${u.shortName} 警戒守备：${u.groundGuard ? '开启' : '关闭'}`, '主武器射程圈已同步', 'var(--ui-ch-ground)');
              return true;
            }
            if (slot.id?.startsWith('uav_')) return rt.uav.handle(u, slot.id.slice(4));
            if (['fw_primary_weapon', 'fw_secondary_weapon', 'fw_tertiary_weapon'].includes(slot.id) && u && u.fixedWingController === fixedWingBase) {
              const groundWeapons = fixedWingBase.getWeaponsTelemetry(u).filter(w => w.canTargetGround && w.maxAmmo > 0);
              const w = groundWeapons.find(it => it.id === slot.weaponId);
              if (!w || w.ammo <= 0) return false;
              if (targetingOn && activeAirSpec?.id === w.id) {
                rt.v.interaction?.exitToPlay?.();
                return true;
              }
              if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) spatialAudio.unlockByGesture?.();
              airAudio?.preloadFixedWingAudio?.(u.slug);
              return Boolean(rt.v.interaction?.enterAirStrikeTargeting?.(w));
            }
            if (slot.id === 'fw_optics') return rt.gunship.open();
            if (slot.id === 'fw_sprint' && u && u.fixedWingController === fixedWingBase) {
              const fwTel = fixedWingBase.getUnitTelemetry(u);
              const sprintSpec = {
                id: 'fw_direct_sprint',
                name: '最高速度直飞',
                shortLabel: '高速直飞',
                actionCmd: 'sprint',
                inputMode: 'point_target',
                minRangeM: 0,
                maxRangeM: 9000,
                splashInnerM: 0,
                splashOuterM: fwTel?.orbitRadius || 150,
                ammo: 1,
                maxAmmo: 1,
              };
              if (targetingOn && activeAirSpec?.id === 'fw_direct_sprint') {
                rt.v.interaction?.exitToPlay?.();
              } else {
                rt.v.interaction?.enterAirStrikeTargeting?.(sprintSpec);
                pushHudToast('高速直飞选点模式', '左键点选目的地：最高极速直飞，抵达后自动降速进入盘旋', 'var(--ui-ch-plane)');
              }
              return true;
            }
            if (slot.id === 'fw_flare' && u && u.fixedWingController === fixedWingBase) {
              if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) spatialAudio.unlockByGesture?.();
              airAudio?.preloadFixedWingAudio?.(u.slug);
              fixedWingBase.triggerCommand(u, 'flare', null, {
                simNowSec: rt.v.airLabController ? rt.v.airLabController.simNowSec : rt.v.globalSimNowSec,
                terrainSupport: support,
                audioBridge: airAudio,
                vfxEngine,
              });
              rt.v.interaction?.emitHapticEvent?.({ type: 'air_flare', unitId: u.id });
              pushHudToast(`${u.shortName} 抛洒红外热诱弹`, '6 发连抛干扰防空锁定', 'var(--ui-ch-plane)');
              syncCombatHud();
              return true;
            }
            if (slot.id === 'fw_altitude' && u && !isGunshipSlug(u.slug) && u.fixedWingController === fixedWingBase) {
              rt.fn.toggleFixedWingAltitude(u);
              return true;
            }
            if (slot.id === 'fw_evacuate' && u && u.fixedWingController === fixedWingBase) {
              triggerFixedWingEvacuate(u);
              return true;
            }
            return false;
          },
          isEditableTarget: target => Boolean(target?.closest?.('input, textarea, [contenteditable="true"]')),
          onInteractionModeChange: (mode, activeBrush) => {
            document.getElementById('btn-ed-tool-bldg')?.classList.toggle('is-tool-active', mode === 'editor' && activeBrush === 'add_building');
            document.getElementById('btn-ed-tool-hill')?.classList.toggle('is-tool-active', mode === 'editor' && activeBrush === 'raise_terrain');
            if (mode !== 'deploy' && state.deployPickReturnTable && !state.deployOpen) {
              state.deployPickReturnTable = false;
            }
            syncDeployLayoutMode();
            if (state.deployOpen && mode !== 'deploy') patchDeployCardsQuotaInPlace();
            syncGamepadHudChrome();
            if (mode === 'play' && document.body.dataset.inputMode === 'gamepad') {
              renderPipWindow(performance.now(), { force: true });
            }
          },
        },
      });
      rt.v.activeInteractionRef = rt.v.interaction;
      window.__SCV_INTERACTION__ = rt.v.interaction;
      rt.v.interaction?.setExtraFocusProvider?.(id => rt.fn.getExtraUnitFocus?.(id) || null);
      rt.v.interaction?.setTransportOverlayProvider?.(() => rt.fn.getTransportOverlaySnapshot?.() || null);
      const wheelHostEl = document.getElementById('scv-wheel-host');
      if (wheelHostEl) wheelHostEl.dataset.motionTier = 'productive';

      // 轻包装空中声效关键发射点，向 SCAV-20/22 触觉事件总线无侵入转发（零破坏原音频逻辑）
      if (airAudio && !airAudio.__scvHapticWrapped) {
        airAudio.__scvHapticWrapped = true;
        const origStartGau8 = airAudio.startGau8Burst?.bind(airAudio);
        if (origStartGau8) {
          airAudio.startGau8Burst = (...args) => {
            rt.v.interaction?.emitHapticEvent?.({ type: 'air_cannon_burst', unitId: args[0] || null });
            const sp = args[1] || state.center; // [SCAV-34 horde mount]
            if (Number.isFinite(sp?.x) && Number.isFinite(sp?.z)) combatSystem?.triggerHordeSoundEvent?.(sp.x, sp.z, 240, 0.8, 'gunfire');
            return origStartGau8(...args);
          };
        }
        const origImpact = airAudio.triggerGroundImpactCrack?.bind(airAudio);
        if (origImpact) {
          airAudio.triggerGroundImpactCrack = (...args) => {
            rt.v.interaction?.emitHapticEvent?.({ type: 'air_explosion', gain: args[1]?.gain ?? 0.5 });
            const ip = args[0]; // [SCAV-34 horde mount]
            if (Number.isFinite(ip?.x) && Number.isFinite(ip?.z)) combatSystem?.triggerHordeSoundEvent?.(ip.x, ip.z, 300, args[1]?.gain ?? 0.85, 'explosion');
            return origImpact(...args);
          };
        }
      }
      if (isAirLabMode) {
        rt.v.airLabController = new FixedWingAirLabController({
          THREE,
          scene,
          camera,
          renderer,
          terrainSupport: support,
          combatSystem,
          fixedWingBase,
          vfxEngine,
          tacticalLines3D,
          airAudio,
          spatialAudio,
          interaction: rt.v.interaction,
          state,
          unitSlug: airLabUnit,
          onTelemetryChange: () => {
            syncAirLabHeaderBadges();
            renderCardDeck();
            renderInspector();
            renderCmdGrid();
            if (state.unitDetailOpen) renderUnitDetailCard();
          },
          onUnitEvacuated: (evacUnit) => handleFixedWingEvacuated(evacUnit),
          onBingoFuel: (bingoUnit, st) => handleFixedWingBingoFuel(bingoUnit, st),
          onWinchester: (winUnit, st) => handleFixedWingWinchester(winUnit, st),
          onStrikeLockLost: (unit, event) => rt.fn.handleFixedWingLockLost(unit, event),
        });
      } else if (isHordeLabMode) {
        document.title = 'Scavenger · 9km 尸群模拟实验室 (0 载具沙盘)';
        const { HordeLabController } = await import('/src/程序化地图/尸群/尸群实验室控制.mjs');
        rt.v.hordeLabController = new HordeLabController({
          THREE,
          scene,
          combatSystem,
          terrainSupport: support,
          setCameraView: (x, z, span, angle = 0) => setCameraView(x, z, span, angle),
          getCameraCenter: () => state.center,
          initialPopulation: initialHordePopulation,
          initialSimFog: hordeLabInitSimFog,
          onSpawnSpecialBot: async (spec) => {
            const sp = typeof window !== 'undefined' ? window.__SCV_SPECIAL_UNITS__ : null;
            if (!sp?.deployAt) return false;
            const res = await sp.deployAt(spec.x, spec.z);
            if (!res?.ok) return { ok: false, reason: res?.reason || '机器人蜘蛛投放失败' };
            const hero = (combatSystem?.heroUnits || []).find(u => u.id === res.unitId);
            return { ok: true, external: true, combatUnitId: hero?.combatUnitId || spec.combatUnitId };
          },
          onClearSpecialBots: () => {
            if (typeof window !== 'undefined') window.__SCV_SPECIAL_UNITS__?.clear?.();
          },
          onStateChange: snap => {
            state.fogEnabled = Boolean(snap?.simFogEnabled);
            syncHordeLabHudVisibility();
          },
        });
        escStack.register(
          'horde-lab-tool',
          () => Boolean(rt.v.hordeLabController && rt.v.hordeLabController.toolMode !== 'observe'),
          () => {
            rt.v.hordeLabController?.setToolMode('observe');
            pushHudToast('尸群实验室', '已退出沙盘工具，恢复自由观察模式', 'var(--ui-state-select)');
          },
        );

        // 捕获阶段监听单点左键（拖动不拦截），在非 observe 工具下精准拾取地形并执行沙盘操作
        const labRaycaster = new THREE.Raycaster();
        const labNdc = new THREE.Vector2();
        let labDownPos = null;
        const pickGroundFromClient = (clientX, clientY) => {
          const rect = renderer.domElement.getBoundingClientRect();
          if (!(rect.width > 0 && rect.height > 0)) return null;
          labNdc.set(
            ((clientX - rect.left) / rect.width) * 2 - 1,
            -(((clientY - rect.top) / rect.height) * 2 - 1),
          );
          labRaycaster.setFromCamera(labNdc, camera);
          const orig = labRaycaster.ray.origin;
          const dir = labRaycaster.ray.direction;
          if (!Number.isFinite(dir.y) || Math.abs(dir.y) < 1e-4) return null;
          let hitY = support.heightAt(state.center.x, state.center.z);
          if (!Number.isFinite(hitY)) hitY = 0;
          let wx = state.center.x;
          let wz = state.center.z;
          for (let iter = 0; iter < 3; iter++) {
            const t = (hitY - orig.y) / dir.y;
            if (!Number.isFinite(t) || t <= 0) return null;
            wx = orig.x + dir.x * t;
            wz = orig.z + dir.z * t;
            const nextH = support.heightAt(wx, wz);
            if (Number.isFinite(nextH)) hitY = nextH;
          }
          return { x: wx, y: hitY, z: wz };
        };
        const onLabPointerDown = e => {
          if (!rt.v.hordeLabController || rt.v.hordeLabController.toolMode === 'observe') return;
          if (e.button !== 0 || e.target !== renderer.domElement) return;
          labDownPos = { x: e.clientX, y: e.clientY };
        };
        const onLabPointerUp = e => {
          if (!labDownPos || !rt.v.hordeLabController || rt.v.hordeLabController.toolMode === 'observe') {
            labDownPos = null;
            return;
          }
          const movePx = Math.hypot(e.clientX - labDownPos.x, e.clientY - labDownPos.y);
          labDownPos = null;
          if (e.button !== 0 || movePx > 6) return;
          const worldPos = pickGroundFromClient(e.clientX, e.clientY);
          if (!worldPos) return;
          e.stopPropagation();
          if (spatialAudio?.enabled && !spatialAudio?.runtime?.unlocked) spatialAudio.unlockByGesture?.();
          rt.v.hordeLabController.handleGroundClick(worldPos).then(res => {
            if (res?.handled && res.message) {
              pushHudToast('尸群实验室', res.message, 'var(--ui-state-warn)');
            }
          }).catch(() => {});
        };
        renderer.domElement.addEventListener('pointerdown', onLabPointerDown, true);
        renderer.domElement.addEventListener('pointerup', onLabPointerUp, true);
        rt.v.hordeLabCanvasClickCleanup = () => {
          renderer.domElement.removeEventListener('pointerdown', onLabPointerDown, true);
          renderer.domElement.removeEventListener('pointerup', onLabPointerUp, true);
        };
      }
    },
  };
}
