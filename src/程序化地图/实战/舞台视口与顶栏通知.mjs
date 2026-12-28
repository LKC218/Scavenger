// 舞台视口缩放、顶栏遥测与 Toast 通知（SCAV-119 拆解自 预览入口.html）
import { tacticalViewDistance } from '../../交互系统/镜头控制.mjs';
import {
  RENDER_STYLE_BASELINE,
  getStandardAspectSpec,
  applyStylized680pCanvas,
  computeHorPlusCameraFrustum,
  layoutAspectFrameBox,
} from '/src/程序化地图/渲染基线.mjs';
import {
  createBrandLogoSvg,
  createHazardIconSvg,
  createSilhouetteSvg,
  createHudIconSvg,
} from '/ui/图标与标绘.mjs';
import {
  animateNumberDelta,
  saveUiPrefs,
} from '/ui/交互控件.mjs';
import { normalizeMinimapThemeMode } from '/src/程序化地图/战术小地图.mjs';
export function registerStageViewportModule(rt) {
  const {
    TILT,
    b1Manifest,
    bottomHelpEl,
    buildingSystem,
    camera,
    combatSystem,
    editor,
    editorDrawer,
    escStack,
    foliageSystem,
    host,
    hudGridEl,
    initialEditorMode,
    isAirLabMode,
    isHordeLabMode,
    macroTint,
    minimapEngine,
    motionCtrl,
    physicsEngine,
    renderer,
    savedPrefs,
    sizeCtrl,
    state,
    support,
    toastStackEl,
    topEditorBtn,
    topToastEl,
    transitionCtrl,
  } = rt;
  const drawMinimap = (...args) => rt.fn.drawMinimap(...args);
  const renderCardDeck = (...args) => rt.fn.renderCardDeck(...args);
  const renderCmdGrid = (...args) => rt.fn.renderCmdGrid(...args);
  const renderMainScene = (...args) => rt.fn.renderMainScene(...args);
  const resizeComposer = (...args) => rt.fn.resizeComposer(...args);
  const setDeployDrawerOpen = (...args) => rt.fn.setDeployDrawerOpen(...args);
  const syncDeckGeometryAndWidth = (...args) => rt.fn.syncDeckGeometryAndWidth(...args);
  const syncPauseAudioUI = (...args) => rt.fn.syncPauseAudioUI(...args);


  function layoutStageContainer() {
    let stageW = Math.max(480, window.innerWidth || 1280);
    let stageH = Math.max(320, window.innerHeight || state.internalHeight || 680);
    if (state.aspectKey === 'full') {
      host.style.width = '100vw';
      host.style.height = '100vh';
      stageW = Math.max(480, host.clientWidth || stageW);
      stageH = Math.max(320, host.clientHeight || stageH);
    } else {
      const spec = getStandardAspectSpec(state.aspectKey, window.innerWidth, window.innerHeight);
      const box = layoutAspectFrameBox(spec.ratio, window.innerWidth, window.innerHeight);
      host.style.width = `${box.width}px`;
      host.style.height = `${box.height}px`;
      stageW = Math.max(480, Math.round(box.width) || host.clientWidth || stageW);
      stageH = Math.max(320, Math.round(box.height) || host.clientHeight || stageH);
    }
    if (document.documentElement.dataset.fieldHud) {
      host.toggleAttribute('data-field-short', stageH < 720);
      host.toggleAttribute('data-field-low', stageH < 840);
      host.toggleAttribute('data-field-narrow', stageW < 1130);
    }
    host.style.setProperty('--scv-stage-h', `${stageH}px`);
    const maxExp = Math.max(256, Math.min(468, stageH - 244, stageW - 460));
    host.style.setProperty('--scv-mm-expanded-size', `${Math.round(maxExp)}px`);
  }

  function updateCameraAndSun() {
    if (rt.v.interaction?.cameraCtrl) {
      rt.v.interaction.cameraCtrl.updateCameraAndSun();
      return;
    }
    const aspect = state.forcedAspect || ((host.clientWidth || 1280) / (host.clientHeight || 720));
    const {halfW, halfH} = computeHorPlusCameraFrustum(state.span, aspect);
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.updateProjectionMatrix();
    const dist = tacticalViewDistance(state.span);
    camera.position.set(
      state.center.x + Math.sin(state.angle) * Math.cos(TILT) * dist,
      state.center.y + Math.sin(TILT) * dist,
      state.center.z + Math.cos(state.angle) * Math.cos(TILT) * dist
    );
    camera.lookAt(state.center);
  }

  function setAspectProfile(aspectKey) {
    const prevW = state.internalWidth;
    const prevH = state.internalHeight;
    const prevKey = state.aspectKey;
    const spec = applyStylized680pCanvas(renderer, aspectKey, window.innerWidth, window.innerHeight);
    state.aspectKey = spec.key;
    state.forcedAspect = spec.ratio;
    state.horPlusMode = true;
    state.internalWidth = spec.width;
    state.internalHeight = spec.height;
    const resized = resizeComposer(state.internalWidth, state.internalHeight);
    host.dataset.aspect = spec.key;
    layoutStageContainer();
    combatSystem?.syncHostSize?.();
    rt.v.interaction?.adapter?.syncHostSize?.();
    rt.v.interaction?.cameraCtrl?.syncHostSize?.();
    rt.v.interaction?.overlayLayer?.syncSize?.();
    updateCameraAndSun();
    combatSystem?.setVehicleRenderResolution?.(state.internalWidth, state.internalHeight);
    document.getElementById('btn-aspect-16x9')?.classList.toggle('active', spec.key === '16:9');
    document.getElementById('btn-aspect-21x9')?.classList.toggle('active', spec.key === '21:9');
    document.getElementById('btn-aspect-full')?.classList.toggle('active', spec.key === 'full');
    const shortLbl = spec.shortLabel || (spec.key === 'full' ? '自适应' : spec.key);
    const quickLbl = document.getElementById('quick-aspect-lbl');
    if (quickLbl) quickLbl.textContent = shortLbl;
    const pauseAspect = document.getElementById('pause-aspect-val');
    if (pauseAspect) pauseAspect.textContent = shortLbl;
    updateHudText();
    // SCAV-13：画幅或画布尺寸变化后同步补绘一帧，杜绝 WebGL 清屏后等待下一次 rAF 造成黑闪
    if (rt.v.bootCompleted && (resized || spec.width !== prevW || spec.height !== prevH || spec.key !== prevKey)) {
      renderMainScene();
    }
    rt.v.interaction?.renderOverlay?.();
  }

  function setResolution(w, h) {
    // 指定内部分辨率输出（主试玩入口默认锁定 680p 复古微缩基线）
    const prevW = state.internalWidth;
    const prevH = state.internalHeight;
    state.internalWidth = w;
    state.internalHeight = h;
    if (renderer.domElement.width !== w || renderer.domElement.height !== h) {
      renderer.setSize(w, h, false);
    }
    const resized = resizeComposer(w, h);
    updateCameraAndSun();
    combatSystem?.setVehicleRenderResolution?.(w, h);
    if (rt.v.bootCompleted && (resized || w !== prevW || h !== prevH)) {
      renderMainScene();
    }
    rt.v.interaction?.renderOverlay?.();
  }

  function syncEditorDrawer(ov) {
    document.getElementById('ui-ed-obb').textContent = `${physicsEngine.stats.activeDynamicOBBs} 个动态 (${ov?.activeOBBsCount ?? 0} 局部)`;
    document.getElementById('ui-ed-nav').textContent = ov?.navFound ? `可达 (${ov.navWaypointsCount} 航点)` : '阻断';
    document.getElementById('ui-ed-heli').textContent = `${(ov?.maxHeliAltitudeY ?? 22.0).toFixed(1)} m`;
    document.getElementById('ui-ed-ms').textContent = `${physicsEngine.stats.lastRecalcMs} ms`;
    minimapEngine?.refreshBuildings?.(physicsEngine);
  }

  const bearing = document.documentElement.dataset.fieldHud ? document.getElementById('field-bearing') : null;
  let heading = -1;
  function updateHudText() {
    if (bearing && !state.hudHidden) {
      const degree = ((Math.round(-state.angle * 180 / Math.PI) % 360) + 360) % 360;
      if (degree !== heading) {
        heading = degree;
        bearing.hidden = false;
        bearing.querySelector('b').textContent = String(degree).padStart(3, '0') + '°';
        bearing.style.setProperty('--tick-shift', -(degree % 15) + 'px');
      }
    }
    const fStats = foliageSystem.stats;
    const bStats = buildingSystem.stats;
    const grassDesc = fStats.grassShellLayers === 0
      ? '已关闭(0DC)'
      : (fStats.grassTufts > 0 ? `地表+${fStats.grassTufts}团` : '地表微绒(0DC)');
    state.topHudSummaryText =
      `程序化大地图 (${RENDER_STYLE_BASELINE.name}) | ` +
      `画幅:${state.aspectKey} (${state.internalWidth}×${state.internalHeight}) | ` +
      `中心:(${state.center.x.toFixed(0)}, ${state.center.z.toFixed(0)}) 跨度:${state.span.toFixed(0)}m | ` +
      `3D树:${fStats.nearTreeInstances} G4草:${grassDesc} | ` +
      `建筑:${bStats.nearBuildingInstances}/${bStats.macroBuildings} | ` +
      `回退闪屏:${transitionCtrl.metrics.overviewFallbacks}`;
    if (state.paused) {
      const summary = document.getElementById('pause-tele-summary');
      if (summary) {
        summary.textContent = `540p ${state.aspectKey} (${state.internalWidth}×${state.internalHeight}) · (${state.center.x.toFixed(0)}, ${state.center.z.toFixed(0)}) · ${state.span.toFixed(0)}m`;
      }
    }
  }

  // --- 方案 3 贴顶居中超级灵动刘海顶栏：单源图标挂载 + 微环遥测 / 时钟 / 三区 / 尸群实时同步 ---
  const TOPBAR_MINI_RING_CIRC = Number((2 * Math.PI * 9).toFixed(2));
  const TOPBAR_ZONE_RING_CIRC = Number((2 * Math.PI * 9.5).toFixed(2));

  function formatMatchClock(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = n => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  const zoneFlashTimers = new WeakMap();
  function setZonesTelemetry(zones = []) {
    const strip = document.getElementById('hud-zones-strip');
    if (!strip || !Array.isArray(zones)) return;
    for (const z of zones) {
      const id = String(z?.id || '').toUpperCase();
      const chip = strip.querySelector(`.scv-zone-chip[data-zone-id="${id}"]`);
      if (!chip) continue;
      const tone = z?.state === 'safe' || z?.state === 'warn' || z?.state === 'hostile' ? z.state : 'pending';
      const prevTone = chip.dataset.zoneTone || '';
      chip.dataset.zoneTone = tone;
      chip.classList.remove('is-pending', 'is-safe', 'is-warn', 'is-hostile');
      chip.classList.add(`is-${tone}`);
      const arcEl = chip.querySelector('.ui-zone-ring-arc');
      if (arcEl) {
        let pct = 0;
        if (tone === 'safe' || tone === 'hostile') {
          pct = 100;
        } else if (tone === 'warn') {
          const rawProg = Number(z?.progress);
          if (Number.isFinite(rawProg)) {
            pct = Math.max(8, Math.min(96, rawProg));
          } else {
            const m = String(z?.meta || '').match(/(\d+(?:\.\d+)?)\s*%/);
            pct = m ? Math.max(8, Math.min(96, Number(m[1]))) : 55;
          }
        }
        arcEl.style.strokeDashoffset = (TOPBAR_ZONE_RING_CIRC * (1 - pct / 100)).toFixed(2);
      }
      if (prevTone && prevTone !== tone && !motionCtrl.isReduced()) {
        const oldTimer = zoneFlashTimers.get(chip);
        if (oldTimer) window.clearTimeout(oldTimer);
        chip.classList.remove('is-state-flash');
        void chip.offsetWidth;
        chip.classList.add('is-state-flash');
        zoneFlashTimers.set(chip, window.setTimeout(() => {
          chip.classList.remove('is-state-flash');
          zoneFlashTimers.delete(chip);
        }, 380));
      }
      const metaEl = chip.querySelector('.scv-zone-meta');
      if (metaEl) metaEl.textContent = z?.meta ? String(z.meta) : '';
      if (tone === 'safe' && prevTone !== 'safe') {
        combatSystem?.recordZoneCapture?.(id);
      }
      if (z?.title) {
        chip.title = String(z.title);
      } else {
        const fallbackLbl = tone === 'safe' ? '已控' : (tone === 'warn' ? `激战中 ${z?.meta || ''}`.trim() : (tone === 'hostile' ? '尸潮占领' : '待侦察肃清'));
        chip.title = `占领区 ${id} · ${fallbackLbl}`;
      }
    }
  }

  let shortagePulseTimer = 0;
  function pulseTopbarEconomyShortage() {
    const wrap = document.getElementById('hud-top-supply-wrap');
    if (!wrap || motionCtrl.isReduced()) return;
    wrap.classList.remove('is-shortage-pulse');
    void wrap.offsetWidth;
    wrap.classList.add('is-shortage-pulse');
    if (shortagePulseTimer) window.clearTimeout(shortagePulseTimer);
    shortagePulseTimer = window.setTimeout(() => {
      wrap.classList.remove('is-shortage-pulse');
      shortagePulseTimer = 0;
    }, 520);
  }

  function syncTopbarEconomyUi(snap = null) {
    const wrap = document.getElementById('hud-top-supply-wrap');
    const sep = document.getElementById('hud-top-supply-sep');
    const valEl = document.getElementById('hud-top-supply-val');
    const rateEl = document.getElementById('hud-top-supply-rate');
    const hiddenByMode = Boolean(isAirLabMode || state.editorMode || isHordeLabMode);
    const data = snap || combatSystem?.getEconomySnapshot?.() || null;
    const show = !hiddenByMode && Boolean(data);
    if (wrap) wrap.hidden = !show;
    if (sep) sep.hidden = !show;
    if (!show) return;

    const isInf = Boolean(data.sandboxInfinitePoints);
    const balStr = isInf ? '∞' : Math.max(0, Math.round(Number(data.balance) || 0)).toLocaleString('en-US');
    if (valEl && valEl.textContent !== balStr) valEl.textContent = balStr;

    const exhausted = !isInf && Number(data.stagePoolRemaining) <= 1e-3;
    const rateStr = isInf
      ? '免扣点数'
      : (exhausted ? '自动收入暂停' : `+${Number(data.netIncomePerSec || 0).toFixed(1)}/s`);
    if (rateEl) {
      if (rateEl.textContent !== rateStr) rateEl.textContent = rateStr;
      rateEl.classList.toggle('is-exhausted', exhausted);
      rateEl.classList.toggle('is-sandbox', isInf);
    }
    if (wrap) {
      const zonesTxt = Array.isArray(data.capturedZones) && data.capturedZones.length ? data.capturedZones.join('/') : '无';
      wrap.title = `增援点数 ${balStr} · 每秒净收入 ${rateStr}\n维护费使收入减少${Number(data.taxPenaltyPct || 0).toFixed(1)}%（在场单位价值 ${Math.round(data.activeFieldValue || 0)} / ${data.upkeepTaxCap || 2400}）\n本阶段剩余自动收入 ${Math.round(data.stagePoolRemaining || 0)} / ${data.stagePoolUnlockedTotal || 600} · 剩余击杀奖励 ${Math.round(data.killBountyPoolRemaining || 0)} / ${data.killBountyPoolCap || 1000}\n已占区 ${zonesTxt} · C-17 战略券 ${data.c17Tickets ?? 0} 张 · 机库固定翼 ${data.readyFixedWingCount || 0} 架`;
    }

    // V004 全局 8 槽分色旋翼空域实时同步
    const airWrap = document.getElementById('hud-top-airspace-wrap');
    const airSep = document.getElementById('hud-top-airspace-sep');
    const airVal = document.getElementById('hud-top-airspace-val');
    const airPips = document.getElementById('hud-top-airspace-pips');
    if (airWrap && airSep) {
      airWrap.hidden = !show;
      airSep.hidden = !show;
      const fleet = rt.transportAirdrop?.getFleetAvailability?.() || null;
      const ra = fleet?.rotorAirspace || { used: 0, cap: 8, slots: [] };
      const txt = `${ra.used}/${ra.cap}`;
      if (airVal && airVal.textContent !== txt) airVal.textContent = txt;
      airWrap.classList.toggle('is-full', ra.used >= ra.cap);
      if (airPips) {
        const nodes = airPips.children;
        for (let i = 0; i < nodes.length; i += 1) {
          const slot = ra.slots?.[i] || null;
          const el = nodes[i];
          const t = slot?.tier || '';
          if (el.dataset.tier !== t) {
            el.dataset.tier = t;
            el.style.background = slot ? slot.colorHex : '';
          }
        }
      }
    }
  }

  function setTopbarEconomy({ supply = null } = {}) {
    if (supply === null || supply === undefined) {
      syncTopbarEconomyUi();
      return;
    }
    const wrap = document.getElementById('hud-top-supply-wrap');
    const sep = document.getElementById('hud-top-supply-sep');
    const valEl = document.getElementById('hud-top-supply-val');
    const show = Number.isFinite(Number(supply));
    if (wrap) wrap.hidden = !show;
    if (sep) sep.hidden = !show;
    if (show && valEl) valEl.textContent = Math.max(0, Math.round(Number(supply))).toLocaleString('en-US');
  }

  let lastHordeAliveVal = null;
  let lastHordeAnimAt = 0;
  function syncTopbarTelemetry() {
    syncTopbarEconomyUi();
    const clockEl = document.getElementById('hud-clock-val');
    if (clockEl) {
      const nextClock = formatMatchClock(state.matchElapsedS);
      if (clockEl.textContent !== nextClock) clockEl.textContent = nextClock;
    }
    const rosterEl = document.getElementById('hud-top-roster-val');
    if (rosterEl && combatSystem?.getDeploySummary) {
      const sum = combatSystem.getDeploySummary();
      const curCnt = Math.max(0, Math.round(Number(sum.totalCount) || 0));
      const maxCnt = Math.max(1, Math.round(Number(sum.maxTotal) || 50));
      const nextRoster = `${curCnt}/${maxCnt}`;
      if (rosterEl.textContent !== nextRoster) {
        const curSpan = document.getElementById('hud-top-roster-cur');
        const maxSpan = document.getElementById('hud-top-roster-max');
        if (curSpan && maxSpan) {
          curSpan.textContent = String(curCnt);
          maxSpan.textContent = `/${maxCnt}`;
        } else {
          rosterEl.textContent = nextRoster;
        }
      }
      const rosterRingEl = document.getElementById('hud-top-roster-ring');
      const rosterArcEl = document.getElementById('hud-top-roster-arc');
      const rosterPct = Math.max(0, Math.min(100, (curCnt / maxCnt) * 100));
      if (rosterArcEl) {
        rosterArcEl.style.strokeDashoffset = (TOPBAR_MINI_RING_CIRC * (1 - rosterPct / 100)).toFixed(2);
      }
      if (rosterRingEl) {
        const nextColor = curCnt >= Math.max(1, maxCnt - 2)
          ? 'var(--ui-state-danger)'
          : (curCnt >= Math.round(maxCnt * 0.8) ? 'var(--ui-state-warn)' : 'var(--ui-state-select)');
        if (rosterRingEl.style.color !== nextColor) rosterRingEl.style.color = nextColor;
      }
    }
    const nonBattleMode = Boolean(isAirLabMode || state.editorMode);
    const zonesStrip = document.getElementById('hud-zones-strip');
    const zonesSep = document.getElementById('hud-zones-sep');
    const hordePill = document.getElementById('hud-horde-pill');
    const hordeSep = document.getElementById('hud-horde-sep');
    const modePill = document.getElementById('hud-mode-pill');
    if (nonBattleMode) {
      if (zonesStrip) zonesStrip.hidden = true;
      if (zonesSep) zonesSep.hidden = true;
      if (hordePill) hordePill.hidden = true;
      if (hordeSep) hordeSep.hidden = true;
      if (modePill) {
        modePill.hidden = false;
        modePill.textContent = isAirLabMode ? 'AIR LAB 靶场' : '地图编辑模式';
      }
    } else {
      if (zonesStrip) zonesStrip.hidden = false;
      if (zonesSep) zonesSep.hidden = false;
      if (modePill) modePill.hidden = true;
      const hSnap = combatSystem?.getHordeHandle?.()?.getSnapshot?.();
      const hasHorde = Boolean(hSnap && (hSnap.populationCount > 0 || hSnap.enabled));
      if (hordePill) hordePill.hidden = !hasHorde;
      if (hordeSep) hordeSep.hidden = !hasHorde;
      if (hasHorde && hordePill) {
        const alive = Math.max(0, Math.round(Number(hSnap.aliveCount) || 0));
        const pop = Math.max(alive, Math.round(Number(hSnap.populationCount) || 0));
        const killed = Math.max(0, pop - alive);
        const cleared = pop > 0 && alive === 0;
        const valEl = document.getElementById('hud-horde-val');
        if (valEl) {
          const nowMs = performance.now();
          if (lastHordeAliveVal === null || motionCtrl.isReduced()) {
            const txt = alive.toLocaleString('en-US');
            if (valEl.textContent !== txt) valEl.textContent = txt;
            lastHordeAliveVal = alive;
          } else if (alive !== lastHordeAliveVal && (nowMs - lastHordeAnimAt >= 200 || alive === 0)) {
            const prevVal = lastHordeAliveVal;
            lastHordeAliveVal = alive;
            lastHordeAnimAt = nowMs;
            animateNumberDelta(valEl, prevVal, alive, {
              durationMs: 180,
              formatter: v => Math.max(0, Math.round(v)).toLocaleString('en-US'),
            });
          }
        }
        const hordeArcEl = document.getElementById('hud-horde-arc');
        if (hordeArcEl) {
          const hPct = cleared ? 100 : (pop > 0 ? Math.max(4, Math.min(100, (alive / pop) * 100)) : 0);
          hordeArcEl.style.strokeDashoffset = (TOPBAR_MINI_RING_CIRC * (1 - hPct / 100)).toFixed(2);
        }
        hordePill.classList.toggle('is-cleared', cleared);
        hordePill.title = `战区存活尸群 ${alive} / 初始 ${pop}（已清剿 ${killed}）`;
      }
    }
  }
  const syncMinimapDockTheme = () => {
    const dock = document.getElementById('hud-radar-dock');
    if (dock) dock.dataset.radarTheme = minimapEngine.activeTheme;
  };
  const setMinimapThemeMode = (mode = 'auto', { persist = true, notify = false } = {}) => {
    const next = normalizeMinimapThemeMode(mode);
    state.minimapThemeMode = next;
    minimapEngine.setThemeMode(next);
    if (persist) {
      rt.v.activePrefs = saveUiPrefs({ minimapThemeMode: next });
    }
    syncPauseAudioUI();
    syncMinimapDockTheme();
    drawMinimap();
    if (notify) {
      const labels = { auto: '自动', military_glow: '地形', phosphor_radar: '暗绿' };
      const desc = next === 'auto'
        ? '小地图显示地形，按 M 展开战术地图时切换为暗绿'
        : (next === 'phosphor_radar' ? '小地图和战术地图均使用暗绿样式' : '小地图和战术地图均显示地形');
      pushHudToast(`地图样式已设为${labels[next]}`, desc, 'var(--ui-state-select)');
    }
    return { themeMode: state.minimapThemeMode, activeTheme: minimapEngine.activeTheme };
  };

  const HUD_TOAST_CD_CIRC = Number((2 * Math.PI * 14).toFixed(2));
  const topToastAnchorEl = document.getElementById('hud-top-toast-anchor');
  const topToastCdArcEl = document.getElementById('hud-toast-cd-arc');
  const topToastIcoEl = document.getElementById('hud-toast-ico');
  const topToastKickerEl = document.getElementById('hud-toast-kicker');
  const topToastTitleEl = document.getElementById('hud-toast-title');
  const topToastMetricEl = document.getElementById('hud-toast-metric');

  const hudToastRt = {
    active: false,
    hovered: false,
    startMs: 0,
    durationMs: 3600,
    remainMs: 3600,
    rafId: 0,
    tetherTimer: 0,
  };

  function dismissHudToast() {
    hudToastRt.active = false;
    hudToastRt.hovered = false;
    state.topToastHideAt = 0;
    if (hudToastRt.rafId) {
      cancelAnimationFrame(hudToastRt.rafId);
      hudToastRt.rafId = 0;
    }
    if (hudToastRt.tetherTimer) {
      clearTimeout(hudToastRt.tetherTimer);
      hudToastRt.tetherTimer = 0;
    }
    topToastAnchorEl?.classList.remove('is-tethering');
    topToastEl?.classList.remove('is-visible');
  }

  function stepHudToastCountdown(now) {
    hudToastRt.rafId = 0;
    if (!hudToastRt.active) return;
    if (hudToastRt.hovered) {
      hudToastRt.rafId = requestAnimationFrame(stepHudToastCountdown);
      return;
    }
    const elapsed = Math.max(0, now - hudToastRt.startMs);
    const frac = Math.max(0, 1 - elapsed / Math.max(1, hudToastRt.durationMs));
    hudToastRt.remainMs = Math.max(0, hudToastRt.durationMs - elapsed);
    if (topToastCdArcEl) {
      topToastCdArcEl.style.strokeDashoffset = (HUD_TOAST_CD_CIRC * (1 - frac)).toFixed(2);
    }
    if (frac <= 0) {
      dismissHudToast();
      return;
    }
    hudToastRt.rafId = requestAnimationFrame(stepHudToastCountdown);
  }

  function resolveHudToastToneMeta(title, desc, toneColor) {
    const colorStr = String(toneColor || '').toLowerCase();
    const text = `${title} ${desc}`;
    if (colorStr.includes('danger') || colorStr.includes('#ff5266') || /损毁|低油|燃油不足|无法|受阻|未执行|失败|尸潮/.test(text)) {
      return {
        tone: 'danger',
        kicker: /尸|损毁/.test(text) ? '预警' : '操作未完成',
        icon: /尸|损毁/.test(text) ? createHazardIconSvg('horde', { size: 15 }) : createHudIconSvg('alert', { size: 15 }),
      };
    }
    if (colorStr.includes('safe') || colorStr.includes('ground') || colorStr.includes('#3cd69f') || colorStr.includes('#38e5c0')) {
      return {
        tone: 'safe',
        kicker: /占领|肃清|控制/.test(text) ? '占区' : '战况',
        icon: createHudIconSvg('shield', { size: 15 }),
      };
    }
    if (/空投|增援|部署|增援面板|C-17|C-130|混编|编组/.test(text) || colorStr.includes('select') || colorStr.includes('warn')) {
      const isAirdrop = /空投|增援|部署|增援面板|C-17|C-130|混编/.test(text);
      return {
        tone: 'airdrop',
        kicker: isAirdrop ? '增援' : (colorStr.includes('warn') ? '提示' : '战术'),
        icon: isAirdrop ? createHudIconSvg('airdrop', { size: 15 }) : createHudIconSvg('alert', { size: 15 }),
      };
    }
    return {
      tone: 'info',
      kicker: '系统',
      icon: createHudIconSvg('compass', { size: 15 }),
    };
  }

  function presentHudToast({ title, desc = '', toneColor = 'var(--ui-state-select)', metric = '', durationMs = 3400 } = {}) {
    const safeTitle = String(title ?? '').trim();
    const safeDesc = String(desc ?? '').trim();
    if ((!safeTitle && !safeDesc) || !topToastEl) return;
    const meta = resolveHudToastToneMeta(safeTitle, safeDesc, toneColor);
    topToastEl.dataset.tone = meta.tone;
    if (topToastKickerEl) topToastKickerEl.textContent = meta.kicker;
    if (topToastTitleEl) topToastTitleEl.textContent = safeTitle || safeDesc;
    if (bottomHelpEl) {
      bottomHelpEl.style.color = '';
      bottomHelpEl.textContent = safeTitle ? safeDesc : '';
    }
    if (topToastMetricEl) topToastMetricEl.textContent = String(metric || '').trim();
    if (topToastIcoEl) topToastIcoEl.replaceChildren(meta.icon);
    if (topToastCdArcEl) topToastCdArcEl.style.strokeDashoffset = '0';

    if (hudToastRt.rafId) {
      cancelAnimationFrame(hudToastRt.rafId);
      hudToastRt.rafId = 0;
    }
    if (hudToastRt.tetherTimer) {
      clearTimeout(hudToastRt.tetherTimer);
      hudToastRt.tetherTimer = 0;
    }
    const dur = Math.max(1200, Number(durationMs) || 3400);
    const now = performance.now();
    hudToastRt.active = true;
    hudToastRt.hovered = false;
    hudToastRt.startMs = now;
    hudToastRt.durationMs = dur;
    hudToastRt.remainMs = dur;
    state.topToastHideAt = now + dur;

    if (topToastAnchorEl && !motionCtrl.isReduced()) {
      topToastAnchorEl.classList.add('is-tethering');
      hudToastRt.tetherTimer = window.setTimeout(() => {
        topToastAnchorEl.classList.remove('is-tethering');
        hudToastRt.tetherTimer = 0;
      }, 320);
    }
    topToastEl.classList.add('is-visible');
    hudToastRt.rafId = requestAnimationFrame(stepHudToastCountdown);
  }

  function showTopNotice(text, durationMs = 2800) {
    const safe = String(text ?? '').trim();
    if (!safe) return;
    const parts = safe.split(' · ');
    const title = parts[0] || safe;
    const desc = parts.length > 1 ? parts.slice(1).join(' · ') : '';
    presentHudToast({ title, desc, toneColor: 'var(--ui-ch-heli)', durationMs });
  }

  function pushHudToast(title, desc = '', toneColor = 'var(--ui-state-select)', extra = null) {
    presentHudToast({
      title,
      desc,
      toneColor,
      metric: extra?.metric || '',
      durationMs: extra?.durationMs || 3400,
    });
  }

  function setEditorDrawerOpen(flag) {
    const next = Boolean(flag);
    if (next && state.deployOpen && host.clientWidth < 1380) {
      setDeployDrawerOpen(false);
    }
    state.editorMode = next;
    if (!state.editorMode && rt.v.interaction?.getState().mode === 'editor') {
      rt.v.interaction.exitToPlay();
    }
    editorDrawer.hidden = !state.editorMode;
    hudGridEl?.classList.toggle('has-editor-open', state.editorMode);
    editor.overlayRoot.visible = state.editorMode;
    combatSystem?.setHordeExternalDisabled?.(state.editorMode); // [SCAV-34 horde mount]
    if (topEditorBtn) {
      topEditorBtn.hidden = !(initialEditorMode || state.editorMode);
      topEditorBtn.classList.toggle('active', state.editorMode);
    }
    toastStackEl?.classList.toggle('drawer-shifted', state.editorMode);
    syncTopbarTelemetry();
    if (state.editorMode) {
      const ov = editor.refreshPhysicsAndNavOverlay();
      syncEditorDrawer(ov);
    }
    renderCmdGrid();
  }

  rt.fn.pulseTopbarEconomyShortage = pulseTopbarEconomyShortage;
  rt.fn.pushHudToast = pushHudToast;
  rt.fn.dismissHudToast = dismissHudToast;
  rt.fn.setAspectProfile = setAspectProfile;
  rt.fn.setEditorDrawerOpen = setEditorDrawerOpen;
  rt.fn.setMinimapThemeMode = setMinimapThemeMode;
  rt.fn.setResolution = setResolution;
  rt.fn.setTopbarEconomy = setTopbarEconomy;
  rt.fn.setZonesTelemetry = setZonesTelemetry;
  rt.fn.showTopNotice = showTopNotice;
  rt.fn.syncEditorDrawer = syncEditorDrawer;
  rt.fn.syncMinimapDockTheme = syncMinimapDockTheme;
  rt.fn.syncTopbarEconomyUi = syncTopbarEconomyUi;
  rt.fn.syncTopbarTelemetry = syncTopbarTelemetry;
  rt.fn.updateCameraAndSun = updateCameraAndSun;
  rt.fn.updateHudText = updateHudText;

  return {
    mount() {
      window.addEventListener('resize', () => {
        let sizeChanged = false;
        if (state.aspectKey === 'full') {
          const prevW = state.internalWidth;
          const prevH = state.internalHeight;
          const spec = applyStylized680pCanvas(renderer, 'full', window.innerWidth, window.innerHeight);
          state.forcedAspect = spec.ratio;
          state.internalWidth = spec.width;
          state.internalHeight = spec.height;
          const resized = resizeComposer(state.internalWidth, state.internalHeight);
          sizeChanged = resized || spec.width !== prevW || spec.height !== prevH;
          if (sizeChanged) {
            combatSystem?.setVehicleRenderResolution?.(state.internalWidth, state.internalHeight);
          }
        }
        layoutStageContainer();
        combatSystem?.syncHostSize?.();
        rt.v.interaction?.adapter?.syncHostSize?.();
        rt.v.interaction?.cameraCtrl?.syncHostSize?.();
        rt.v.interaction?.overlayLayer?.syncSize?.();
        updateCameraAndSun();
        if (rt.v.bootCompleted && sizeChanged) {
          renderMainScene();
        }
        rt.v.interaction?.renderOverlay?.();
      });
      const topBrandSigilEl = document.getElementById('hud-top-brand-sigil');
      if (topBrandSigilEl) {
        topBrandSigilEl.replaceChildren(createBrandLogoSvg({ variant: 'sigil', size: 20 }));
      }
      const topRosterIcoEl = document.getElementById('hud-top-roster-ico');
      if (topRosterIcoEl) {
        topRosterIcoEl.replaceChildren(createSilhouetteSvg('mbt', { size: 15 }));
      }
      const topHordeIcoEl = document.getElementById('hud-horde-ico');
      if (topHordeIcoEl) {
        topHordeIcoEl.replaceChildren(createHazardIconSvg('horde', { size: 15 }));
      }
      const topHideHudBtn = document.getElementById('btn-hide-hud');
      if (topHideHudBtn) {
        topHideHudBtn.replaceChildren(createHudIconSvg('eye', { size: 17 }));
      }
      const topMutedPipBtn = document.getElementById('btn-top-muted-pip');
      if (topMutedPipBtn) {
        topMutedPipBtn.replaceChildren(createHudIconSvg('soundOff', { size: 13 }));
      }
      syncPauseAudioUI();
      minimapEngine.bakeBaseLayer({
        macroTint,
        support,
        bounds: b1Manifest.bounds,
      });
      minimapEngine.refreshBuildings(physicsEngine);
      syncMinimapDockTheme();
      const topToastCloseBtn = document.getElementById('btn-hud-toast-close');

      if (topToastEl) {
        topToastEl.addEventListener('mouseenter', () => {
          if (!hudToastRt.active) return;
          hudToastRt.hovered = true;
          hudToastRt.remainMs = Math.max(400, hudToastRt.durationMs - (performance.now() - hudToastRt.startMs));
        });
        topToastEl.addEventListener('mouseleave', () => {
          if (!hudToastRt.active) return;
          hudToastRt.hovered = false;
          hudToastRt.startMs = performance.now();
          hudToastRt.durationMs = Math.max(500, hudToastRt.remainMs);
          state.topToastHideAt = hudToastRt.startMs + hudToastRt.durationMs;
        });
      }
      topToastCloseBtn?.addEventListener('click', () => dismissHudToast());
    },
  };
}
