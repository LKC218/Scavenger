// 实战冷启动场景核心与资源预载（SCAV-119 拆解自 预览入口.html）
import { playFieldIris } from '/ui/制图终端/光圈.mjs';
import * as THREE from 'three';
import { BattlefieldRadio } from '../战场无线电.mjs';
import { createModelLoader } from '/compressed-loader.mjs';
import {
  RENDER_STYLE_BASELINE,
  getStandardAspectSpec,
  applyStylized680pCanvas,
} from '/src/程序化地图/渲染基线.mjs';
import {
  HybridTerrainSupport,
  loadTerrainArrayTexture,
  loadImageTextureWithData,
  createPackedHeightTexture,
  createProceduralTerrainMaterial,
  ProceduralTerrainPool,
  createMapOutskirtsSkirtMesh,
} from '/src/程序化地图/程序化地形.mjs';
import {
  createPrebakedGrassFieldTexture,
  ThreeTierFoliageSystem,
} from '/src/程序化地图/立体植被与草丛.mjs';
import {
  decodeSCVCCollisions,
  AutoPhysicsAndNavEngine,
} from '/src/程序化地图/自动物理派生.mjs';
import {
  ModularBuildingSystem,
  LightweightMapEditor,
} from '/src/程序化地图/地图编辑器.mjs';
import {
  SCVMapRangeClient,
  SmoothDistanceTransitionController,
} from '/src/程序化地图/平滑过渡与加载.mjs';
import {
  buildCoarseHeightfieldFallback,
  TacticalVehicleAndCombatSystem,
} from '/src/程序化地图/场景运行.mjs';
import {
  createSharedTransitionUniforms,
  LODTransitionPipeline,
} from '/src/程序化地图/过渡动画管线.mjs';
import {
  ensurePortraitAtlasLoaded,
  loadUiPrefs,
} from '/ui/交互控件.mjs';
import {
  VehicleSpatialAudioController,
  AirEventAudioEngine,
} from '/src/程序化地图/载具空间音效.mjs';
import { FixedWingBaseController } from '/src/程序化地图/固定翼底座.mjs';
import { TransportAirdropController } from '/src/程序化地图/运输机空投.mjs';
import { SpecialPayloadManager } from '/src/程序化地图/特种载荷实体管理.mjs';
import { RealisticVfxEngine } from '/src/程序化地图/写实爆炸特效.mjs';
import { TacticalLines3DEngine } from '/src/程序化地图/三维战术标绘.mjs';
import { appendLzBeaconFogUnits } from '/src/程序化地图/战争迷雾引擎.mjs';
import { normalizeMinimapThemeMode } from '/src/程序化地图/战术小地图.mjs';
import { createStylizedVehicleEnvMaps } from '/src/程序化载具/载具风格化材质.mjs';
export function initSceneCore(rt) {
  const tStartBoot = performance.now();
  const params = new URLSearchParams(window.location.search);
  const savedPrefs = loadUiPrefs();
  document.documentElement.dataset.uiMotion = savedPrefs.motionLevel || 'spring';
  ensurePortraitAtlasLoaded();
  const sourceMode = params.get('source') === 'scatter' ? 'scatter' : 'archive';
  const isAirLabMode = params.get('mode') === 'air-lab';
  const isHordeLabMode = !isAirLabMode && params.get('mode') === 'horde-lab';
  const rawAirLabUnit = (params.get('unit') || 'US_A10').trim();
  const airLabUnit = /^[A-Za-z0-9_-]{1,64}$/.test(rawAirLabUnit) ? rawAirLabUnit : 'US_A10';
  const initialEditorMode = !isAirLabMode && !isHordeLabMode && (params.get('mode') === 'editor' || window.location.pathname.startsWith('/editor'));
  const rawHordePop = params.has('hordePop') ? params.get('hordePop') : params.get('pop');
  const initialHordePopulation = (rawHordePop !== null && Number.isFinite(Number(rawHordePop)))
    ? Math.max(0, Math.min(24576, Math.floor(Number(rawHordePop))))
    : (isHordeLabMode ? 800 : 1200);
  const hordeLabInitSimFog = isHordeLabMode && params.get('fog') === '1';
  // 强制唯一渲染基线：680p + 复古微缩 Stylized，默认全屏自适应 680p（full），支持显式切换 16:9 (1208x680) 与 21:9 (1588x680)
  const VALID_ASPECT_KEYS = new Set(['16:9', '21:9', 'full']);
  const explicitAspect = params.get('aspect');
  const initialAspectKey = VALID_ASPECT_KEYS.has(explicitAspect)
    ? explicitAspect
    : (!explicitAspect && VALID_ASPECT_KEYS.has(savedPrefs.aspect))
      ? savedPrefs.aspect
      : RENDER_STYLE_BASELINE.defaultAspect;
  const initialSpec = getStandardAspectSpec(initialAspectKey, window.innerWidth, window.innerHeight);
  const fastColdStartOnly = params.get('fastboot') === '1';
  const bypassBootCurtain = fastColdStartOnly || params.get('noboot') === '1';

  // --- 方案 1 品牌三楔盾加载帷幕控制器（真实 5 段就绪闸门 + 最短保底时长 + 双叶对称开闸出场，严格时间戳差值无累计休眠） ---
  const bootCurtainCtrl = (() => {
    const el = document.getElementById('scv-boot-curtain');
    const arcEl = document.getElementById('scv-boot-ring-arc');
    const codeEl = document.getElementById('scv-boot-code');
    const descEl = document.getElementById('scv-boot-desc');
    const pctEl = document.getElementById('scv-boot-pct');
    const fillEl = document.getElementById('scv-boot-fill');
    const RING_CIRC = 408;
    let targetPct = 6;
    let shownPct = 6;
    let stageCode = '01/05';
    let stageDesc = '正在准备战场…';
    let dismissed = bypassBootCurtain || !el;
    let exiting = false;
    let failed = false;
    let phase = dismissed ? 'bypassed' : 'loading';
    let revealedAtMs = 0;
    let animRaf = 0;
    let stopIris;
    const exitTimers = [];
    let resolveDone;
    const donePromise = new Promise(res => { resolveDone = res; });

    const clearExitTimers = () => {
      while (exitTimers.length) {
        clearTimeout(exitTimers.pop());
      }
    };

    const scheduleExitTimer = (fn, delayMs) => {
      const id = setTimeout(() => {
        const idx = exitTimers.indexOf(id);
        if (idx >= 0) exitTimers.splice(idx, 1);
        fn();
      }, Math.max(0, Math.round(delayMs)));
      exitTimers.push(id);
      return id;
    };

    const paint = (pct) => {
      if (!el || dismissed) return;
      const clamped = Math.max(0, Math.min(100, pct));
      const rounded = Math.round(clamped);
      if (pctEl) pctEl.textContent = `${rounded}%`;
      if (fillEl) fillEl.style.width = `${clamped.toFixed(1)}%`;
      if (arcEl) arcEl.style.strokeDashoffset = (RING_CIRC * (1 - clamped / 100)).toFixed(1);
    };

    const stepSmooth = () => {
      if (dismissed || exiting || failed || !el) {
        animRaf = 0;
        return;
      }
      const diff = targetPct - shownPct;
      if (Math.abs(diff) > 0.15) {
        shownPct += diff * 0.18;
      } else {
        shownPct = targetPct;
      }
      paint(shownPct);
      animRaf = requestAnimationFrame(stepSmooth);
    };

    if (dismissed) {
      if (el) el.hidden = true;
      resolveDone({ dismissed: true, bypassed: true, totalMs: 0 });
    } else {
      paint(shownPct);
      animRaf = requestAnimationFrame(stepSmooth);
    }

    return {
      donePromise,
      setStage(code, desc, pct) {
        if (dismissed || failed) return;
        if (code) stageCode = code;
        if (desc) stageDesc = desc;
        if (Number.isFinite(pct) && pct > targetPct) targetPct = Math.min(100, pct);
        if (codeEl) codeEl.textContent = stageCode;
        if (descEl) descEl.textContent = stageDesc;
      },
      fail(msg) {
        failed = true;
        exiting = false;
        phase = 'loading';
        stopIris?.();
        el?.classList.remove('is-iris-open');
        clearExitTimers();
        if (animRaf) {
          cancelAnimationFrame(animRaf);
          animRaf = 0;
        }
        document.body.classList.remove('is-boot-hud-revealing');
        if (el) {
          el.classList.remove('is-locking', 'is-opening', 'is-esports-exit', 'is-reduced-exit');
        }
        if (codeEl) {
          codeEl.textContent = 'ERR';
          codeEl.style.color = '#ff5266';
        }
        if (descEl) {
          descEl.textContent = `场景初始化受阻（可尝试 Ctrl+F5 刷新）：${msg}`;
          descEl.style.color = '#ffb4a9';
        }
      },
      reveal(onBeforeExit, { instant = false, motionMode = 'spring', playSfx = null } = {}) {
        if (dismissed || exiting) return;
        exiting = true;
        if (animRaf) {
          cancelAnimationFrame(animRaf);
          animRaf = 0;
        }
        targetPct = 100;
        shownPct = 100;
        stageCode = '05/05';
        stageDesc = '全精度战区已就绪 · 战术快门解锁';
        if (codeEl) codeEl.textContent = stageCode;
        if (descEl) descEl.textContent = stageDesc;
        paint(100);
        revealedAtMs = Number(performance.now().toFixed(1));

        const finishHide = () => {
          if (dismissed) return;
          clearExitTimers();
          document.body.classList.remove('is-boot-hud-revealing');
          if (typeof onBeforeExit === 'function') onBeforeExit();
          dismissed = true;
          exiting = false;
          phase = 'dismissed';
          if (el) el.hidden = true;
          resolveDone({ dismissed: true, bypassed: false, revealedAtMs });
        };

        if (instant || !el) {
          finishHide();
          return;
        }

        const safeMode = (motionMode === 'reduced' || motionMode === 'esports') ? motionMode : 'spring';
        if (safeMode === 'reduced') {
          phase = 'opening';
          el.classList.add('is-reduced-exit');
          scheduleExitTimer(finishHide, 130);
          return;
        }

        if (safeMode === 'esports') {
          phase = 'opening';
          el.classList.add('is-esports-exit', 'is-opening');
          if (typeof playSfx === 'function') playSfx();
          scheduleExitTimer(finishHide, 240);
          return;
        }

        phase = 'locking';
        el.classList.add('is-locking');
        if (typeof playSfx === 'function') playSfx();
        if (document.documentElement.dataset.fieldHud) {
          stopIris = playFieldIris(() => {
            phase = 'opening';
            el.classList.add('is-iris-open');
            document.body.classList.add('is-boot-hud-revealing');
          }, finishHide);
          return;
        }
        scheduleExitTimer(() => {
          if (failed || dismissed) return;
          phase = 'opening';
          el.classList.add('is-opening');
        }, 140);
        scheduleExitTimer(() => {
          if (failed || dismissed) return;
          document.body.classList.add('is-boot-hud-revealing');
        }, 340);
        scheduleExitTimer(finishHide, 630);
      },
      getState() {
        return {
          active: !dismissed && !exiting,
          exiting,
          dismissed,
          phase,
          stageCode,
          stageDesc,
          targetPct,
          shownPct: Math.round(shownPct),
          revealedAtMs,
        };
      },
    };
  })();

  const host = document.getElementById('canvas-host');
  const editorDrawer = document.getElementById('editor-drawer');
  const topToastEl = document.getElementById('hud-top-toast');
  const topEditorBtn = document.getElementById('btn-toggle-editor');
  rt.v.bootCompleted = false;
  const reportBootFailure = (err) => {
    if (rt.v.bootCompleted) return;
    const msg = (err && (err.message || err.reason?.message || String(err.reason || err))) || '未知初始化错误';
    bootCurtainCtrl.fail(msg);
    const kickerEl = document.getElementById('hud-toast-kicker');
    const titleEl = document.getElementById('hud-toast-title');
    const helpSpan = document.getElementById('bottom-help');
    if (kickerEl) kickerEl.textContent = '异常';
    if (titleEl) titleEl.textContent = '场景初始化失败（可尝试 Ctrl+F5 刷新）';
    if (helpSpan) {
      helpSpan.style.color = '#ffb4a9';
      helpSpan.textContent = msg;
    }
    if (topToastEl) {
      topToastEl.dataset.tone = 'danger';
      topToastEl.classList.add('is-visible');
    }
  };
  window.addEventListener('error', e => reportBootFailure(e.error || e.message));
  window.addEventListener('unhandledrejection', e => reportBootFailure(e.reason || e));
  if (initialEditorMode) {
    editorDrawer.hidden = false;
    if (topEditorBtn) {
      topEditorBtn.hidden = false;
      topEditorBtn.classList.add('active');
    }
  }

  const renderer = new THREE.WebGLRenderer({
    antialias: RENDER_STYLE_BASELINE.webgl.antialias,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.domElement.addEventListener('webglcontextlost', e => {
    e.preventDefault();
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = RENDER_STYLE_BASELINE.webgl.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  applyStylized680pCanvas(renderer, initialAspectKey, window.innerWidth, window.innerHeight);
  host.insertBefore(renderer.domElement, host.firstChild);
  const vehicleEnvMaps = createStylizedVehicleEnvMaps(renderer);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d1216);
  const camera = new THREE.OrthographicCamera(-100, 100, 65, -65, 0.1, 30000);
  const lightCfg = RENDER_STYLE_BASELINE.lighting || {
    hemiSky: 0x9ec0e4,
    hemiGround: 0x3e4542,
    hemiIntensity: 0.86,
    sunColor: 0xffdfae,
    sunIntensity: 3.20,
  };
  const hemiLight = new THREE.HemisphereLight(lightCfg.hemiSky, lightCfg.hemiGround, lightCfg.hemiIntensity);
  scene.add(hemiLight);
  const sun = new THREE.DirectionalLight(lightCfg.sunColor, lightCfg.sunIntensity);
  sun.castShadow = true;
  const shadowMapDim = Math.max(512, Number(RENDER_STYLE_BASELINE.postprocess?.shadowMapSize) || 1024);
  sun.shadow.mapSize.set(shadowMapDim, shadowMapDim);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  const TILT = 48 * Math.PI / 180;
  const bloomParam = params.get('bloom');
  const initialBloomEnabled = bloomParam === '0'
    ? false
    : (bloomParam === '1'
      ? true
      : Boolean(savedPrefs.bloomEnabled ?? RENDER_STYLE_BASELINE.postprocess?.bloomEnabledByDefault ?? true));
  const dofParam = params.get('dof');
  const validDofModes = new Set(['off', 'soft', 'standard']);
  const initialDofMode = validDofModes.has(dofParam)
    ? dofParam
    : (validDofModes.has(savedPrefs.dofMode)
      ? savedPrefs.dofMode
      : (RENDER_STYLE_BASELINE.postprocess?.tiltShiftDof?.defaultMode || 'off'));
  const minimapThemeParam = params.get('minimapTheme');
  const validMinimapThemes = new Set(['auto', 'military_glow', 'phosphor_radar', 'amber_cic']);
  const initialMinimapThemeMode = validMinimapThemes.has(minimapThemeParam)
    ? normalizeMinimapThemeMode(minimapThemeParam)
    : normalizeMinimapThemeMode(savedPrefs.minimapThemeMode);
  const state = {
    center: new THREE.Vector3(0, 0, 85),
    span: 135,
    angle: 0,
    aspectKey: initialSpec.key,
    forcedAspect: initialSpec.ratio,
    horPlusMode: true,
    internalWidth: initialSpec.width,
    internalHeight: initialSpec.height,
    bloomEnabled: initialBloomEnabled,
    dofMode: initialDofMode,
    minimapThemeMode: initialMinimapThemeMode,
    fogEnabled: !initialEditorMode && !isAirLabMode && (!isHordeLabMode || hordeLabInitSimFog),
    editorMode: initialEditorMode,
    deployOpen: false,
    unitDetailOpen: false,
    cmdPage: 'attack',
    minimapExpanded: false,
    coreReady: false,
    fullPrecisionReady: false,
    bootCurtainActive: !bypassBootCurtain,
    overviewReadyMs: 0,
    coldStartReadyMs: 0,
    coldStartMapBytes: 0,
    paused: false,
    hudHidden: false,
    deployRailCat: 'all',
    deckTab: 'all',
    deckExpanded: false,
    deckExpandView: 'group',
    openPopoverKey: null,
    popoverAnchorLeft: 8,
    frames: [],
    runtimeFrameErrorCount: 0,
    runtimeFrameErrors: [],
    lastRuntimeErrorLogMs: 0,
    rayChecksTotal: 0,
    rayMissesTotal: 0,
    lastOpaqueDrawCalls: 0,
    lastVfxOverlayDrawCalls: 0,
    matchElapsedS: 0,
    topToastHideAt: 0,
    topHudSummaryText: '',
  };

  // --- 540p 阈值选择性 HDR Bloom + 2× MSAA + 按需半分辨率热浪 + 按需移轴 DoF 轻量化后处理管线 ---
  const ppCfg = RENDER_STYLE_BASELINE.postprocess || {
    bloomThreshold: 1.35,
    bloomStrength: 0.46,
    bloomRadius: 0.36,
    msaaSamples: 2,
    shadowMapSize: 1024,
    shimmerHalfResLazy: true,
  };
  const dofCfg = ppCfg.tiltShiftDof || {
    kind: 'far-depth-3d',
    defaultMode: 'off',
    modes: {
      off: { label: '关闭', maxBlurPx: 0, blurSpread: 0, farStartRatio: 1.0, farEndRatio: 1.0, farHazeStrength: 0.0 },
      soft: { label: '柔和', maxBlurPx: 3.6, blurSpread: 0.58, farStartRatio: 0.22, farEndRatio: 1.08, farHazeStrength: 0.035 },
      standard: { label: '标准', maxBlurPx: 6.2, blurSpread: 0.98, farStartRatio: 0.14, farEndRatio: 0.88, farHazeStrength: 0.055 },
    },
    spanFadeStartM: 360,
    spanFadeEndM: 1200,
  };

  rt.TILT = TILT;
  rt.airLabUnit = airLabUnit;
  rt.bootCurtainCtrl = bootCurtainCtrl;
  rt.bypassBootCurtain = bypassBootCurtain;
  rt.camera = camera;
  rt.dofCfg = dofCfg;
  rt.editorDrawer = editorDrawer;
  rt.fastColdStartOnly = fastColdStartOnly;
  rt.hordeLabInitSimFog = hordeLabInitSimFog;
  rt.host = host;
  rt.initialEditorMode = initialEditorMode;
  rt.initialHordePopulation = initialHordePopulation;
  rt.isAirLabMode = isAirLabMode;
  rt.isHordeLabMode = isHordeLabMode;
  rt.params = params;
  rt.ppCfg = ppCfg;
  rt.renderer = renderer;
  rt.savedPrefs = savedPrefs;
  rt.scene = scene;
  rt.sourceMode = sourceMode;
  rt.state = state;
  rt.sun = sun;
  rt.tStartBoot = tStartBoot;
  rt.topEditorBtn = topEditorBtn;
  rt.topToastEl = topToastEl;
  rt.validDofModes = validDofModes;
  rt.vehicleEnvMaps = vehicleEnvMaps;
}

export async function runColdStartBoot(rt) {
  const {
    _vfxSunDirTmp,
    airLabUnit,
    bootCurtainCtrl,
    camera,
    fastColdStartOnly,
    hordeLabInitSimFog,
    host,
    initialEditorMode,
    initialHordePopulation,
    isAirLabMode,
    isHordeLabMode,
    params,
    renderer,
    savedPrefs,
    scene,
    sourceMode,
    state,
    tStartBoot,
    vehicleEnvMaps,
  } = rt;
  const isDofActive = (...args) => rt.fn.isDofActive(...args);
  const syncVfxSunDirection = (...args) => rt.fn.syncVfxSunDirection(...args);
  const syncDeployLiveTransportAvailability = (...args) => rt.fn.syncDeployLiveTransportAvailability?.(...args);

  const rangeClient = new SCVMapRangeClient({archiveBaseUrl: '/b4/', mode: sourceMode});
  const loader = createModelLoader(renderer);

  async function loadGltfViaClient(logicalKey, opts = {}) {
    const blobUrl = await rangeClient.fetchBlobUrl(logicalKey, 'model/gltf-binary', opts);
    try {
      return await loader.loadAsync(blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  async function loadImageViaClient(logicalKey, opts) {
    const blobUrl = await rangeClient.fetchBlobUrl(logicalKey, 'image/webp');
    try {
      return await loadImageTextureWithData(blobUrl, opts);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  async function loadArrayTexViaClient(logicalKey) {
    const blobUrl = await rangeClient.fetchBlobUrl(logicalKey, 'image/webp');
    try {
      return await loadTerrainArrayTexture(blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  // --- 第一阶段 A：<= 1.5s 极速总览首帧 (单次 Range 拉取前 ~190 KB 清单与宏观底色纹理) ---
  bootCurtainCtrl.setStage('01/05', '正在读取战场地图…', 12);
  await rangeClient.preloadOverviewSegment();
  bootCurtainCtrl.setStage('01/05', '正在加载地形…', 20);
  const [b1Manifest, b2Manifest, b3Manifest, macroTint] = await Promise.all([
    rangeClient.fetchJSON('b1/地形与道路清单.json'),
    rangeClient.fetchJSON('b2/植被与草丛清单.json'),
    rangeClient.fetchJSON('b3/模块化建筑与场景清单.json'),
    loadImageViaClient('b1/splatmap/macro-tint.webp', {nearest: false, srgb: false}),
  ]);

  // 立即用宏观底色呈现总览基底首帧，确保 20Mbps/80ms 下 <= 1.5s 完成总览视觉反馈！
  renderer.setSize(state.internalWidth, state.internalHeight, false);
  const overviewPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({map: macroTint.texture})
  );
  scene.add(overviewPlane);
  renderer.render(scene, camera);
  scene.remove(overviewPlane);
  overviewPlane.geometry.dispose();
  overviewPlane.material.dispose();
  state.overviewReadyMs = Number((performance.now() - tStartBoot).toFixed(1));

  // --- 第一阶段 B：<= 6.0s 完整首屏冷启动 (拉取剩余 ~5.37 MiB 粗层高度、12层地表、林冠壳、草丛、水面、碰撞与16棵3D树/中景代理) ---
  bootCurtainCtrl.setStage('01/05', '正在加载森林和水域…', 26);
  await rangeClient.preloadCoreStartupSegment();
  bootCurtainCtrl.setStage('01/05', '正在加载地形和植被…', 34);
  const [
    coarseBuf,
    terrainArrayTex,
    canopyGlb,
    grassAtlas,
    waterGlb,
    scvcBuf,
    ...treeModels
  ] = await Promise.all([
    rangeClient.fetchBuffer('b1/heightfield/粗层高度.bin'),
    loadArrayTexViaClient('b1/splatmap/terrain-layers-12x512.webp'),
    loadGltfViaClient('b2/canopy/forest-canopy-clusters.glb'),
    loadImageViaClient('b2/grass/grass-tuft-atlas.webp', {nearest: false, srgb: true}),
    loadGltfViaClient('b1/roads/水面.glb'),
    rangeClient.fetchBuffer('b3/physics/collisions-spatial.scvc'),
    ...b2Manifest.tree_prototypes.map(p => loadGltfViaClient('b2/' + p.near_file)),
    ...b2Manifest.tree_prototypes.map(p => loadGltfViaClient('b2/' + p.mid_file)),
  ]);

  const initialHf = buildCoarseHeightfieldFallback(coarseBuf, b1Manifest.bounds);
  const support = new HybridTerrainSupport(initialHf);
  const packedHeight = createPackedHeightTexture(initialHf);

  // 首屏默认 Splat 控制纹理 (16x16 草地+沙土均匀基底，待第二阶段流式替换为 1152x1152 精确 SCVS)
  const dummyIdxArr = new Uint8Array(16 * 16 * 4);
  const dummyWgtArr = new Uint8Array(16 * 16 * 4);
  const dummyGrassArr = new Uint8Array(16 * 16).fill(140);
  for (let i = 0; i < 256; i++) {
    dummyIdxArr[i * 4] = 160;
    dummyIdxArr[i * 4 + 1] = 95;
  }
  const makeSmallTex = arr => {
    const t = new THREE.DataTexture(arr, 16, 16, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.needsUpdate = true;
    return t;
  };
  rt.v.splatCtrl = {
    width: 16,
    height: 16,
    indexTexture: makeSmallTex(dummyIdxArr),
    weightTexture: makeSmallTex(dummyWgtArr),
    indexData: dummyIdxArr,
    weightData: dummyWgtArr,
    grassData: dummyGrassArr,
  };

  const sharedTransitionUniforms = createSharedTransitionUniforms();
  const sharedGrassFieldTex = createPrebakedGrassFieldTexture(256);
  const {material: terrainMat, uniforms: terrainUniforms} = createProceduralTerrainMaterial({
    heightTex: packedHeight,
    terrainArrayTex,
    splatIndexTex: rt.v.splatCtrl.indexTexture,
    splatWeightTex: rt.v.splatCtrl.weightTexture,
    macroTintGrassTex: macroTint.texture,
    bounds: b1Manifest.bounds,
    splatConfig: b1Manifest.splatmap,
    grassFieldTex: sharedGrassFieldTex,
  });
  rt.v.activePackedHeightRef = packedHeight;
  rt.v.activeFogBoundsRef = b1Manifest.bounds;
  rt.v.activeTerrainUniformsRef = terrainUniforms;
  const terrainPool = new ProceduralTerrainPool(terrainMat, b1Manifest.bounds);
  scene.add(terrainPool.root);
  // 9km 作战区外围「方案 A · 黑曜石珠粒算力沙盘（实装优化版）」（自动休眠 0 DC，激活 ≤ 3 DC）
  const outskirtsSkirt = createMapOutskirtsSkirtMesh(
    b1Manifest.bounds,
    macroTint.texture,
    5500.0,
    packedHeight,
    sharedGrassFieldTex,
    sharedTransitionUniforms
  );
  outskirtsSkirt.userData?.outskirtsController?.setLinearOutput?.(
    Boolean(rt.fn.shouldUseComposer ? rt.fn.shouldUseComposer() : (state.bloomEnabled || isDofActive())),
  );
  rt.outskirtsSkirt = outskirtsSkirt;
  scene.add(outskirtsSkirt);

  const nearGlbs = treeModels.slice(0, 8);
  const midGlbs = treeModels.slice(8, 16);

  waterGlb.scene.traverse(o => { if (o.isMesh) o.receiveShadow = true; });
  scene.add(waterGlb.scene);

  // 初始化碰撞包与空树木/建筑索引占位，确保首屏立即进入可操作态
  const collisionIndex = await decodeSCVCCollisions(scvcBuf);
  const emptySpatialIndex = {
    gridX: 72, gridZ: 72, totalTrees: 0, totalInstances: 0,
    minX: -4425, minZ: -4150, chunkM: 125,
    cellOffsets: new Uint32Array(5184), cellCounts: new Uint32Array(5184),
    recordsView: new DataView(new ArrayBuffer(16)),
  };

  const foliageSystem = new ThreeTierFoliageSystem({
    b2Manifest,
    nearGlbs,
    midGlbs,
    canopyGlb,
    treeSpatialIndex: emptySpatialIndex,
    grassAtlasTex: grassAtlas.texture,
    heightTex: packedHeight,
    splatControl: rt.v.splatCtrl,
    macroTintTex: macroTint.texture,
    support,
    grassFieldTex: sharedGrassFieldTex,
    terrainGrassStrengthUniform: terrainUniforms.uTerrainGrassStrength,
    sharedUniforms: sharedTransitionUniforms,
    linearOutput: Boolean(state.bloomEnabled || isDofActive()),
  });
  scene.add(foliageSystem.root);
  terrainUniforms.uGrassMask.value = foliageSystem.grassMaskTex;

  const physicsEngine = new AutoPhysicsAndNavEngine({
    b3Manifest,
    b2Manifest,
    buildingIndex: emptySpatialIndex,
    collisionIndex,
    treeIndex: emptySpatialIndex,
    support,
  });

  const buildingSystem = new ModularBuildingSystem({
    b3Manifest,
    buildingIndex: emptySpatialIndex,
    physicsEngine,
    loader,
    baseUrl: '/b3/',
    rangeClient,
    sharedUniforms: sharedTransitionUniforms,
  });
  scene.add(buildingSystem.root);

  const transitionPipeline = new LODTransitionPipeline({
    sharedUniforms: sharedTransitionUniforms,
    terrainUniforms,
    hazeElement: document.getElementById('transition-haze-veil'),
  });

  const transitionCtrl = new SmoothDistanceTransitionController({
    terrainPool,
    foliageSystem,
    buildingSystem,
    rangeClient,
  });

  const editor = new LightweightMapEditor({
    scene,
    camera,
    renderer,
    support,
    packedHeight,
    splatCtrl: rt.v.splatCtrl,
    roadsData: {splines: []},
    foliageSystem,
    buildingSystem,
    physicsEngine,
  });
  editor.overlayRoot.visible = state.editorMode;

  const combatSystem = new TacticalVehicleAndCombatSystem({
    scene,
    camera,
    hostElement: host,
    support,
    physicsEngine,
    loader,
    renderer,
    vehicleEnvMap: vehicleEnvMaps.sandboxEnv,
    renderResolution: { width: state.internalWidth, height: state.internalHeight },
    // [SCAV-34/42 horde mount] 模式隔离、迷雾透视与尸群实验室默认街区落点透传
    hordeOptions: {
      enabled: !isAirLabMode && !initialEditorMode && !fastColdStartOnly && params.get('horde') !== '0',
      fogRevealOverride: isHordeLabMode ? !hordeLabInitSimFog : (params.get('hordeReveal') === '1'),
      population: initialHordePopulation,
      focusCenter: isHordeLabMode ? { x: 0, z: 85, radiusM: 82 } : null,
    },
  });
  rt.v.activeCombatSystemRef = combatSystem;
  // Phase 1A：物理建筑增删改与地形笔刷实时联动战争迷雾静态遮挡缓存局部失效（零改动地图编辑器红线文件）
  const invalidateAndRefreshFogRegion = (wx = null, wz = null, radiusM = null) => {
    if (!combatSystem?.fogOfWar) return;
    if (Number.isFinite(wx) && Number.isFinite(wz)) {
      combatSystem.fogOfWar.invalidateOcclusionRegion(wx, wz, Number.isFinite(radiusM) ? radiusM : 48);
    } else {
      combatSystem.fogOfWar.invalidateOcclusionCache();
    }
    combatSystem.fogOfWar.update({
      units: combatSystem._getActiveFogUnits ? combatSystem._getActiveFogUnits() : combatSystem.heroUnits,
      nowSec: combatSystem._fogLastNowSec || 0,
      force: true,
    });
  };
  physicsEngine.onOcclusionDirty?.(({ x, z, radiusM }) => {
    invalidateAndRefreshFogRegion(x, z, radiusM);
  });
  if (typeof editor.applyTerrainHeightBrush === 'function') {
    const origApplyTerrainHeightBrush = editor.applyTerrainHeightBrush.bind(editor);
    editor.applyTerrainHeightBrush = (opts = {}) => {
      const region = origApplyTerrainHeightBrush(opts);
      if (region) {
        const bx = Number(opts?.x);
        const bz = Number(opts?.z);
        const br = Math.max(48, (Number(opts?.radius) || 24) + 32);
        invalidateAndRefreshFogRegion(bx, bz, br);
        combatSystem.invalidateHordeNavigation?.(Number.isFinite(bx) && Number.isFinite(bz) ? { x: bx, z: bz, radiusM: br } : null); // [SCAV-34 horde mount]
      }
      return region;
    };
  }
  combatSystem.setFogEnabled(Boolean(state.fogEnabled));
  if (isHordeLabMode && !hordeLabInitSimFog) {
    combatSystem.setFogRevealAllDebug?.(true);
  }
  bootCurtainCtrl.setStage('02/05', '正在加载出击编队模型…', 40);
  await combatSystem.initHeroVehicles(
    !fastColdStartOnly,
    isAirLabMode ? [airLabUnit] : (isHordeLabMode ? [] : null),
  );
  bootCurtainCtrl.setStage('02/05', '出击编队已就绪，正在加载战场…', 48);
  combatSystem.fogOfWar?.update({ units: combatSystem._getActiveFogUnits ? combatSystem._getActiveFogUnits() : combatSystem.heroUnits, nowSec: 0, force: true });
  if (isAirLabMode) {
    const drEl = document.getElementById('hud-deploy-rail');
    if (drEl) drEl.hidden = true;
  }
  const syncHordeLabHudVisibility = () => {
    if (!isHordeLabMode) return;
    const zeroVehicles = combatSystem.heroUnits.length === 0;
    const deckSlot = document.getElementById('hud-deck-slot');
    const inspEl = document.getElementById('hud-inspector');
    const detailEl = document.getElementById('unit-detail-card');
    if (deckSlot) deckSlot.hidden = zeroVehicles;
    if (inspEl) inspEl.hidden = zeroVehicles;
    if (detailEl && zeroVehicles) detailEl.hidden = true;
    const modeLbl = document.getElementById('gp-top-mode-lbl');
    if (modeLbl) modeLbl.textContent = zeroVehicles ? '尸群实验室 · 0 载具' : `尸群实验室 · ${combatSystem.heroUnits.length} 载具`;
  };
  syncHordeLabHudVisibility();

  const spatialAudio = new VehicleSpatialAudioController({
    THREE,
    scene,
    camera,
    enabled: savedPrefs.vehicleAudioEnabled,
    volume: savedPrefs.vehicleAudioVolume,
  });
  if (!initialEditorMode && !isAirLabMode && !isHordeLabMode) {
    rt.radio = new BattlefieldRadio(spatialAudio, combatSystem);
    spatialAudio.radioChannel = rt.radio.channel;
    combatSystem.onRouteAdvanced = (unit, completed) => rt.radio.advance(unit, completed);
  }
  combatSystem.attachSpatialAudio?.(spatialAudio); // [SCAV-5 audio mount]

  // 6A：固定翼通用底座 V2 + 写实爆炸特效 + 空战音效全局挂载至正式 /play（与 air-lab 靶场严格解耦）
  const fixedWingBase = new FixedWingBaseController({
    THREE,
    defaultTargetPos: isAirLabMode ? { x: -10, z: 36 } : { x: 0, z: 85 },
  });
  fixedWingBase.fogQuery = (wx, wz) => (
    (isAirLabMode || state.editorMode || !state.fogEnabled)
      ? { visible: true, explored: true, liveAlpha: 1, exploredAlpha: 1, penetrationTier: 255, ewPulse: 0 }
      : combatSystem.queryFogAt(wx, wz)
  );
  const vfxEngine = new RealisticVfxEngine({
    THREE,
    scene,
    terrainSupport: support,
    physicsEngine,
    packedHeightRef: rt.v.activePackedHeightRef,
    mapBounds: b1Manifest.bounds,
    linearOutput: Boolean(state.bloomEnabled || isDofActive()),
  });
  rt.v.activeVfxEngineRef = vfxEngine;
  combatSystem.vfxEngine = vfxEngine; // [SCAV-4 combat mount]
  syncVfxSunDirection();
  const tacticalLines3D = new TacticalLines3DEngine({ THREE, scene, enabled: false });
  const airAudio = new AirEventAudioEngine(spatialAudio);
  rt.v.globalSimNowSec = 0;
  const onFixedWingTargetImpact = (impact) => combatSystem.handleWeaponImpact(impact, rt.v.globalSimNowSec); // [SCAV-4 combat mount]
  const resolveFixedWingDirectHit = (x0, y0, z0, x1, y1, z1, proj, out) => combatSystem.resolveDirectSegmentHit(x0, y0, z0, x1, y1, z1, proj, out); // [SCAV-4 combat mount]

  const specialPayloads = new SpecialPayloadManager({
    THREE,
    root: combatSystem.root,
    support,
    getHordeCombat: () => combatSystem.hordeCombat || combatSystem.getHordeCombat?.() || null,
    getHordeEngine: () => combatSystem.hordeEngine || combatSystem.getHordeEngine?.() || null,
    getHeroUnits: () => combatSystem.heroUnits || [],
    onToast: (title, sub, accent) => rt.fn.pushHudToast?.(title, sub, accent),
  });
  const recentlyArrivedUntilMs = new Map();
  const transportAirdrop = new TransportAirdropController({
    THREE,
    root: combatSystem.root,
    support,
    vfxEngine,
    linearOutput: Boolean(state.bloomEnabled || isDofActive()),
    sunDir: _vfxSunDirTmp,
    loadVehicleTemplate: (slug, lod) => combatSystem.loadVehicleTemplateAsset(slug, lod),
    getBounds: () => physicsEngine?.b3Manifest?.bounds || b1Manifest.bounds,
    getUnitWorldPos: (unitId) => combatSystem.heroUnits.find(it => it.id === unitId)?.node?.position || null,
    onPayloadRelease: (unitId) => combatSystem.attachAirdropPayload(unitId),
    onPayloadTouchdown: (unitId, pos, yaw) => combatSystem.completeAirdropUnit(unitId, pos, yaw),
    onAirdropEvent: (evtType, spec, pos, meta = {}) => {
      try {
        if (evtType === 'scheduled') {
          airAudio?.preloadAirdropAudio?.()?.catch?.(() => {});
        } else if (evtType === 'drogue_release' || evtType === 'lapes_extract_release') {
          airAudio?.triggerAirdropRelease?.(pos, spec);
        } else if (evtType === 'disreef') {
          airAudio?.triggerAirdropDisreef?.(pos, spec, meta);
        } else if (evtType === 'retro_ignite') {
          airAudio?.triggerAirdropRetroIgnite?.(pos, spec, meta);
        } else if (evtType === 'touchdown' || evtType === 'cutaway_touchdown') {
          airAudio?.triggerAirdropTouchdown?.(pos, spec, { retroEnabled: meta?.retroEnabled !== false });
          specialPayloads.handleAirdropTouchdown({
            tier: spec?.tier,
            deliveryMode: meta?.deliveryMode || spec?.deliveryMode,
            pos,
          });
        } else if (evtType === 'cargo_touchdown') {
          airAudio?.triggerCargoTouchdown?.(pos, spec, meta);
        } else if (evtType === 'sling_unhook') {
          // 解钩和触地在同一帧发出。此处只播解钩声，下洗震退由 touchdown 统一结算。
          airAudio?.triggerSlingUnhook?.(pos, spec, meta);
        } else if (evtType === 'heli_ramp_deploy') {
          airAudio?.triggerHeliRampDeploy?.(pos, spec, meta);
        } else if (evtType === 'tiltrotor_convert') {
          airAudio?.triggerTiltrotorConvert?.(pos, spec, meta);
        } else if (evtType === 'airdrop_egress_climb') {
          airAudio?.triggerAirdropClimb?.(pos, spec, meta);
        }
      } catch {
        // 空投音效不阻断伞降物理闭环
      }
      rt.radio?.flight(evtType, meta);
    },
  });
  rt.v.activeTransportAirdropRef = transportAirdrop;
  spatialAudio?.setExtraAudioUnitsProvider?.(() => transportAirdrop.getAudioEntities());
  // 迷雾附加视野源：在途运输机航线走廊 + 已下单落点引导组临时视野（落地 / 撤单自动移除）
  const extraFogUnitsScratch = [];
  const lzBeaconFogPool = new Map();
  combatSystem.setExtraFogUnitsProvider?.(() => {
    extraFogUnitsScratch.length = 0;
    const flights = transportAirdrop.getFogReconUnits();
    for (let i = 0; i < flights.length; i += 1) extraFogUnitsScratch.push(flights[i]);
    return appendLzBeaconFogUnits(combatSystem.heroUnits, extraFogUnitsScratch, lzBeaconFogPool);
  });
  combatSystem.setAirdropCountProvider?.(() => transportAirdrop.getFleetAvailability().globalDeliveringCount);

  let lastPickTierLiveSyncMs = 0;
  let lastDangerZoneScanMs = 0;
  function stepTransportAndInbound(dtSec) {
    if (!Number.isFinite(dtSec) || dtSec <= 0) return;
    transportAirdrop.update(dtSec, rt.v.globalSimNowSec, { camera });
    rt.fn.stepTransportTracker?.();
    specialPayloads.update(dtSec, rt.v.globalSimNowSec);
    const activeCrates = specialPayloads.getActiveSupplyCrates();
    if (activeCrates.length > 0) {
      combatSystem.getEconomyRunner?.()?._stepSupplyAuraPulse?.(combatSystem.heroUnits || [], activeCrates);
    }
    const activeAirdrops = transportAirdrop.getActiveAirdrops?.() || [];
    airAudio?.updateAirdropAmbience?.(
      activeAirdrops,
      transportAirdrop.getWindConfig?.(),
      transportAirdrop.getActiveDownwashSources?.(),
    );
    const activeMap = new Map(activeAirdrops.map(it => [it.unitId, it]));
    const nowPerfMs = performance.now();
    const shouldScanDanger = (nowPerfMs - lastDangerZoneScanMs >= 500) && activeAirdrops.length > 0;
    if (shouldScanDanger) lastDangerZoneScanMs = nowPerfMs;
    for (const u of combatSystem.heroUnits) {
      if (u?.deployInbound?.kind !== 'airdrop') continue;
      const jobState = activeMap.get(u.id);
      if (jobState?.phase) u.deployInbound.phase = jobState.phase;
      if (jobState?.aircraftLabel) u.deployInbound.aircraftLabel = jobState.aircraftLabel;
      if (Number.isFinite(jobState?.remainSec)) {
        u.deployInbound.remainSec = Math.max(0, jobState.remainSec);
      } else {
        u.deployInbound.remainSec = Math.max(0, (Number(u.deployInbound.remainSec) || 0) - dtSec);
      }
      if (shouldScanDanger && jobState?.targetPos && !jobState.released) {
        const nearbyZ = specialPayloads.countZombiesNearPoint(jobState.targetPos.x, jobState.targetPos.z, 45);
        const isDanger = nearbyZ >= 12;
        u.deployInbound.dangerAlert = isDanger;
        rt.radio?.flight(isDanger ? 'danger' : 'safe', jobState);
        if (isDanger && !u.deployInbound._dangerToastSent) {
          u.deployInbound._dangerToastSent = true;
          rt.fn.pushHudToast?.(
            `落点高危：${u.shortName || u.slug}`,
            `落点周边 45m 尸群逼近（${nearbyZ} 只）· 右键落点信标可取消增援并退还基础费用`,
            'var(--ui-state-danger)',
          );
        }
      }
    }
    // 发牌桌或地图选点开启期间以 ~4Hz 实时刷新 8 槽旋翼空域与三档 ETA
    if (
      typeof rt.fn.syncDeployLiveTransportAvailability === 'function'
      && (state.deployOpen || (rt.deployPickBannerEl && !rt.deployPickBannerEl.hidden))
    ) {
      if (nowPerfMs - lastPickTierLiveSyncMs >= 240) {
        lastPickTierLiveSyncMs = nowPerfMs;
        rt.fn.syncDeployLiveTransportAvailability();
      }
    }
  }

  function ensureAllFixedWingsAttached() {
    for (const u of combatSystem.heroUnits) {
      if (u.role === 'fixed_wing' && u.fixedWingController !== fixedWingBase) {
        const oc = u.orbitCenter || (isAirLabMode ? { x: -10, z: 36 } : { x: 0, z: 85 });
        fixedWingBase.attachUnit(u, { orbitCenter: oc, THREE });
      }
    }
    // 延后非关键空战音频预热至全精度升级完成后；常规 /play 仅登记核心 5 路（解锁前零网络拉取），air-lab 保留完整 17 路
    if (
      combatSystem.heroUnits.some(u => u.role === 'fixed_wing') &&
      (state.fullPrecisionReady || isAirLabMode || fastColdStartOnly)
    ) {
      airAudio.preloadA10CoreAudio({ full: Boolean(isAirLabMode) }).catch(() => {});
    }
  }
  ensureAllFixedWingsAttached();

  rt.airAudio = airAudio;
  rt.b1Manifest = b1Manifest;
  rt.b3Manifest = b3Manifest;
  rt.buildingSystem = buildingSystem;
  rt.collisionIndex = collisionIndex;
  rt.combatSystem = combatSystem;
  rt.editor = editor;
  rt.fixedWingBase = fixedWingBase;
  rt.foliageSystem = foliageSystem;
  rt.macroTint = macroTint;
  rt.onFixedWingTargetImpact = onFixedWingTargetImpact;
  rt.packedHeight = packedHeight;
  rt.physicsEngine = physicsEngine;
  rt.rangeClient = rangeClient;
  rt.recentlyArrivedUntilMs = recentlyArrivedUntilMs;
  rt.resolveFixedWingDirectHit = resolveFixedWingDirectHit;
  rt.sharedTransitionUniforms = sharedTransitionUniforms;
  rt.specialPayloads = specialPayloads;
  rt.spatialAudio = spatialAudio;
  rt.support = support;
  rt.syncHordeLabHudVisibility = syncHordeLabHudVisibility;
  rt.tacticalLines3D = tacticalLines3D;
  rt.terrainArrayTex = terrainArrayTex;
  rt.terrainPool = terrainPool;
  rt.terrainUniforms = terrainUniforms;
  rt.transitionCtrl = transitionCtrl;
  rt.transitionPipeline = transitionPipeline;
  rt.transportAirdrop = transportAirdrop;
  rt.vfxEngine = vfxEngine;
  rt.fn.loadGltfViaClient = loadGltfViaClient;
  rt.fn.syncHordeLabHudVisibility = syncHordeLabHudVisibility;
  rt.fn.stepTransportAndInbound = stepTransportAndInbound;
  rt.fn.ensureAllFixedWingsAttached = ensureAllFixedWingsAttached;
}
