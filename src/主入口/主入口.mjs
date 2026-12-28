/**
 * Scavenger 正式统一主入口控制器（4A 大厅 + 4B 129 型 540p 全景沙盘武器库 + 系统设置）。
 * 完全遵循 Code SSOT V3.0，所有 UI 样式、制图终端动效与交互源自 /ui/* 单源，3D 展台复用 /src/程序化载具/载具流式加载器.mjs。
 */
import { installFieldTerminal } from '/ui/制图终端/入口.mjs';
import { p as fieldPrefs, watchFieldMotion } from '/ui/制图终端/适配.mjs';
import { playFieldGate, revealFieldTitle } from '/ui/制图终端/转场.mjs';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { canonicalFixedWingSlug, canonicalRoster } from '/src/程序化地图/固定翼炮艇构型.mjs';
import { applyStylized540pCanvas, RENDER_STYLE_BASELINE } from '/src/程序化地图/渲染基线.mjs';
import { deriveVehicleDetailSpec, resolveVehicleDisplayName, resolveVehicleKindFromRecord } from '/src/程序化地图/数值基底与倍率规范.mjs';
import { buildVehicleRigHierarchy, setVehicleTiltAngle, stepVehicleRotorRig } from '/src/程序化地图/载具动效控制.mjs';
import { buildTacticalDisplayPylons } from '/src/程序化地图/固定翼挂架.mjs';
import { ProceduralVehicleLoader } from '/src/程序化载具/载具流式加载器.mjs';
import { createArmoryLiveryController } from '/src/程序化载具/载具涂装覆写.mjs';
import { createArmorySandboxStage } from './武器库沙盘环境.mjs';
import { frameArchive, mountArchive, archiveDevTab } from './机库档案.mjs';
import { createAirHome, airHomeDevTab } from './机场大厅.mjs';
import {
  buildGamepadGlyphMarkup,
  createBrandLogoSvg,
  createSilhouetteSvg,
  readSemanticPalette,
} from '/ui/图标与标绘.mjs';
import {
  animateNumberDelta,
  attachFlipIndicator,
  attachPointerSpotlight,
  bindAllUiSelects,
  createEscStack,
  createFocusNavigator,
  createInputModeController,
  createToastManager,
  createUiGlassController,
  createUiMotionController,
  createUiSizeController,
  createVehiclePortraitEl,
  enhanceSegmentedFlip,
  ensurePortraitAtlasLoaded,
  loadUiPrefs,
  playUiSfx,
  renderVehicleDetailCard,
  saveUiPrefs,
  scrambleText,
  toggleOverlayMotion,
  UI_SIZE_LABELS,
} from '/ui/交互控件.mjs';
import { getSharedDualSenseDriver } from '/src/交互系统/DualSense驱动.mjs';
import { mountSystemSettingsPanel } from '/src/界面规范/系统设置面板.mjs';
import { mountDevPanelEntry } from '/src/调试面板/引导入口.mjs';
import { syncArmoryCodexButton } from './百科入口联动.mjs';
import { loadSpecialUnitsCatalog, loadSpecialUnitRig, createSpecialPortraitEl, syncArmoryRosterButton } from './特殊战备加载器.mjs';

const ROSTER_STORAGE_KEY = 'scavenger.roster.v1';
const DEV_WORKBENCH_STORAGE_KEY = 'scavenger.lobby.devOpen.v1';
const DEFAULT_ROSTER_SLUGS = ['US_M1A2', 'US_AH64D', 'US_A10'];
const ROUTES = new Set(['/', '/armory', '/settings']);

const KIND_LABELS = Object.freeze({ mbt: '主战坦克', ifv: '装甲战车', arty: '自行火炮', aa: '防空系统', atgm: '反坦克载具', supply: '后勤补给', recon: '侦察突击车', attack_heli: '武装直升机', trans_heli: '运输直升机', fighter: '制空战斗机', cas: '对地攻击机', uav: '无人机', special_bot: '特种无人战备' });
const KIND_SHORT_LABELS = Object.freeze({ mbt: '主战', ifv: '步战', arty: '火炮', aa: '防空', atgm: '反坦', supply: '后勤', recon: '侦察', attack_heli: '武装', trans_heli: '运输', fighter: '战斗', cas: '攻击', uav: '无人', special_bot: '战备' });
const KIND_SORT_ORDER = Object.freeze(['mbt', 'ifv', 'recon', 'atgm', 'arty', 'aa', 'supply', 'attack_heli', 'trans_heli', 'cas', 'fighter', 'uav', 'special_bot']);
const SLOT_LABELS = Object.freeze({ propellers: '四副六叶桨', side_guns: '左舷双炮', eo_turret: '光电转塔', hull: '车体', turret: '炮塔', barrel: '炮管', main_rotor: '主旋翼', tail_rotor: '尾桨', tilt_nacelle_left: '左倾转短舱', tilt_nacelle_right: '右倾转短舱', rotor_left: '左倾转旋翼', rotor_right: '右倾转旋翼', gun: '机炮', radar: '雷达', special_quadruped: '四足步态关节', special_flamethrower: '双联火焰外饰' });

const appShell = document.getElementById('app-shell');
const toastCtrl = createToastManager(document.getElementById('app-toast-stack'));
const escStack = createEscStack();

const sigilEl = document.getElementById('app-brand-sigil');
if (sigilEl) sigilEl.append(createBrandLogoSvg({ variant: 'sigil', size: 22 }));
const lobbySigilEl = document.getElementById('lobby-brand-sigil');
if (lobbySigilEl) lobbySigilEl.append(createBrandLogoSvg({ variant: 'sigil', size: 30 }));

const LOBBY_MODES = Object.freeze({
  clearance: {
    eyebrow: 'ACTIVE THEATER // AIRBASE 9KM',
    title: '三区肃清',
    desc: '肃清三个区域的尸群，合理分配增援点数。',
    ctaLabel: '开始作战',
    href: '/play',
    accentVar: 'var(--ui-state-select)',
  },
  sandbox: {
    eyebrow: 'TACTICAL SANDBOX // FREE DEPLOY',
    title: '自由演训 · 129 型载具练习',
    desc: '练习指挥和部署。增援不扣点数，单位数量仍有上限。',
    ctaLabel: '进入演训',
    href: '/play?mode=sandbox',
    accentVar: 'var(--ui-ch-ground)',
  },
  editor: {
    eyebrow: 'MAP WORKSHOP // 2M HEIGHTFIELD',
    title: '战场地图工坊 · 9×9 KM 编辑',
    desc: '调整地形、放置建筑并导出场景数据。',
    ctaLabel: '启动工坊',
    href: '/editor',
    accentVar: 'var(--ui-ch-plane)',
  },
});
let activeLobbyMode = 'clearance';
/* ====== 制图大厅与动效偏好 ====== */
const airHome = createAirHome(document.getElementById('lobby-stage-root'));
/* ====== 偏好与全局尺度/动效联动 ====== */
let prefs = loadUiPrefs();
let settingsPanel = null;
const sizeCtrl = createUiSizeController(appShell, {
  defaultSize: prefs.uiSize,
  segContainer: null,
  onChange: () => {
    prefs = loadUiPrefs();
    syncPrefBadges();
  },
});
const motionCtrl = createUiMotionController(document.documentElement, {
  defaultLevel: prefs.motionLevel || 'spring',
  segContainer: null,
  onChange: () => {
    prefs = loadUiPrefs();
    syncPrefBadges();
  },
});
const glassCtrl = createUiGlassController(document.documentElement, {
  defaultMode: prefs.hudGlassMode || 'glass',
  segContainer: null,
  onChange: () => {
    prefs = loadUiPrefs();
    syncPrefBadges();
  },
});

bindAllUiSelects(document.getElementById('view-armory') || document, { escStack, dropupThreshold: 190 });
const inputModeCtrl = createInputModeController({});
const dualsenseDriver = getSharedDualSenseDriver();

function syncPrefBadges() {
  const sum = document.getElementById('kpi-pref-summary');
  const aspectLabel = prefs.aspect === 'full' ? '自适应' : prefs.aspect;
  const prefText = `${aspectLabel} · ${UI_SIZE_LABELS[prefs.uiSize] || UI_SIZE_LABELS.lg}`;
  if (sum) sum.textContent = prefText;
  if (prefs.uiSize && sizeCtrl.getSize() !== prefs.uiSize) {
    sizeCtrl.setSize(prefs.uiSize, { silent: true, isAuto: false });
  }
  if (prefs.motionLevel && motionCtrl.getLevel() !== prefs.motionLevel) {
    motionCtrl.setLevel(prefs.motionLevel, { silent: true });
  }
  if (prefs.hudGlassMode && glassCtrl.getMode() !== prefs.hudGlassMode) {
    glassCtrl.setMode(prefs.hudGlassMode, { silent: true });
  }
  settingsPanel?.syncFromPrefs?.(prefs);
}
/* ====== 编队持久化状态 ====== */
function loadRoster() {
  try {
    const raw = localStorage.getItem(ROSTER_STORAGE_KEY);
    const arr = raw && JSON.parse(raw);
    if (Array.isArray(arr) && arr.length) return canonicalRoster(arr);
  } catch {}
  return [...DEFAULT_ROSTER_SLUGS];
}

let rosterSaved = true;
function saveRoster(slugs) {
  const next = canonicalRoster(slugs);
  try {
    localStorage.setItem(ROSTER_STORAGE_KEY, JSON.stringify(next));
    rosterSaved = true;
  } catch {
    rosterSaved = false;
    toastCtrl.push('出击编队未保存', '本页仍可编辑。请允许保存网站数据后重新调整编队。', 'warn');
  }
  return next;
}

let rosterSlugs = loadRoster();
let catalogVehicles = [];
const vehicleMetaBySlug = new Map();
let selectedSlug = rosterSlugs[0] || 'US_M1A2';
let filterCat = 'all';
let filterSubKind = 'all';
let rosterOnly = false;
let filterQuery = '';
let sortMode = 'index';
let currentView = ROUTES.has(location.pathname) ? location.pathname : '/';
/* ====== 载具兵种分类与元数据单源缓存（复用 数值基底与倍率规范.mjs） ====== */
function resolveChannel(rec) {
  if (rec?.category === 'special' || rec?.channel === 'special' || rec?.isSpecialUnit) return 'special';
  if (rec?.category !== 'air') return 'ground';
  const k = resolveVehicleKindFromRecord(rec);
  return (k === 'attack_heli' || k === 'trans_heli') ? 'heli' : 'plane';
}

function formatChannelLabel(ch) {
  if (ch === 'special') return '特殊战备';
  if (ch === 'ground') return '地面装甲';
  if (ch === 'heli') return '旋翼航空';
  return '固定翼';
}

function buildVehicleMeta(rec) {
  const kind = resolveVehicleKindFromRecord(rec);
  const channel = resolveChannel(rec);
  const kindLabel = KIND_LABELS[kind] || formatChannelLabel(channel);
  const baseSpec = deriveVehicleDetailSpec(
    {
      ...rec,
      iconKind: kind,
      channel,
      shortName: rec?.name || rec?.slug,
      fullModelName: rec?.name || rec?.slug,
    },
    { mode: 'armory' },
  );
  return {
    kind,
    channel,
    kindLabel,
    cost: Math.round(Number(baseSpec?.cost) || 0),
    subTitle: baseSpec?.subTitle || kindLabel,
  };
}

function rebuildVehicleMetaCache(vehicles = []) {
  vehicleMetaBySlug.clear();
  for (const rec of vehicles) {
    if (!rec?.slug) continue;
    vehicleMetaBySlug.set(rec.slug, buildVehicleMeta(rec));
  }
}

function getVehicleMeta(rec) {
  const cached = rec?.slug ? vehicleMetaBySlug.get(rec.slug) : null;
  return cached || buildVehicleMeta(rec);
}
/* ====== 540p full 复古微缩 + 默认 Airbase 沙盘日光 3D 展台 ====== */
const armoryStage = (() => {
  const canvas = document.getElementById('armory-3d-canvas');
  const wrap = document.getElementById('armory-canvas-wrap');
  const loadingEl = document.getElementById('armory-loading');
  const lightingBtn = document.getElementById('armory-lighting-toggle');
  const resetBtn = document.getElementById('armory-cam-reset');
  const demoBtn = document.getElementById('armory-demo-toggle');
  const autoRotateBtn = document.getElementById('armory-autorotate-toggle');
  const liveryCtrl = createArmoryLiveryController({ button: document.getElementById('armory-livery-toggle'), THREE, onToggle: () => playUiSfx('toggle', { resume: true }) });
  const camViewButtons = [...document.querySelectorAll('[data-cam-view]')];
  let renderer = null;
  let scene = null;
  let camera = null;
  let controls = null;
  let previewRoot = null;
  let loader = null;
  let sandboxStage = null;
  let activeRig = null;
  let readyPromise = null;
  let lightingMode = 'armory';
  let camView = 'hero';
  let demoEnabled = false;
  let autoRotateEnabled = true;
  let demoPhase = 0;
  let manualTiltDeg = null;
  let currentTiltDeg = 0;
  const demoRotorState = { mainRotorAngle: 0, tailRotorAngle: 0, proprotorAngle: 0, tiltAngleRad: 0 };
  let lastFrameMs = performance.now();
  let loadSeq = 0;
  let currentMeshCount = 0;
  let currentOutlineCount = 0;
  let currentSlotsPresent = [];
  let currentDimensions = null;
  let currentBoundsSize = new THREE.Vector3(6.5, 2.8, 9.6);
  let canvasSize = [960, 540];
  let wrapSize = [960, 540];
  let rafId = 0;
  let covered = false;
  let wrapResizeObserver = null;
  let gyroTargetYaw = 0;
  let gyroTargetPitch = 0;
  let gyroAppliedYaw = 0;
  let gyroAppliedPitch = 0;
  const _orbitVec = new THREE.Vector3();
  const _orbitSph = new THREE.Spherical();
  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (controls) controls.enabled = false;
  }
  function startLoop() {
    if (covered || document.hidden || currentView !== '/armory' || !renderer || !scene || !camera || rafId) return;
    if (controls) controls.enabled = true;
    lastFrameMs = performance.now();
    const tick = (now) => {
      if (currentView !== '/armory' || !renderer || !scene || !camera) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.08, Math.max(0.001, (now - lastFrameMs) / 1000));
      lastFrameMs = now;
      updateDemoAnimation(dt);
      // SCAV-23：DualSense 陀螺仪微视差平滑阻尼（仅施加于 previewRoot，绝不与 OrbitControls 冲突）
      if (!prefs.dualsenseGyroEnabled) {
        gyroTargetYaw = 0;
        gyroTargetPitch = 0;
      } else {
        const decay = Math.exp(-3.2 * dt);
        gyroTargetYaw *= decay;
        gyroTargetPitch *= decay;
      }
      const alpha = 1 - Math.exp(-10 * dt);
      gyroAppliedYaw += (gyroTargetYaw - gyroAppliedYaw) * alpha;
      gyroAppliedPitch += (gyroTargetPitch - gyroAppliedPitch) * alpha;
      if (previewRoot) {
        previewRoot.rotation.y = gyroAppliedYaw;
        previewRoot.rotation.x = gyroAppliedPitch;
      }
      controls?.update();
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }
  function disposePreviewRoot() {
    if (!previewRoot) return;
    activeRig?.gunshipRig?.dispose();
    activeRig?.pylonVisuals?.dispose();
    activeRig?.specialCtrl?.dispose?.();
    previewRoot.traverse(o => {
      if (o.isMesh && o.userData?.ownsGeoMat) {
        o.geometry?.dispose?.();
        if (Array.isArray(o.material)) o.material.forEach(m => m?.dispose?.());
        else o.material?.dispose?.();
      }
    });
    previewRoot.clear();
    liveryCtrl.clear();
    activeRig = null;
  }
  function syncViewportLayout() {
    if (!wrap || !renderer || currentView !== '/armory') return;
    if (!wrap.clientWidth || !wrap.clientHeight) return;
    const w = Math.max(320, wrap.clientWidth);
    const h = Math.max(1, renderer.domElement.clientHeight);
    const spec = applyStylized540pCanvas(renderer, 'full', w, h);
    canvasSize = [spec.width, spec.height];
    wrapSize = [w, h];
    if (camera) {
      frameArchive(camera, wrap, w, h);
    }
    loader?.setResolution?.(spec.width, spec.height);
    activeRig?.specialCtrl?.setResolution?.(spec.width, spec.height);
  }
  function syncToolbarState() {
    camViewButtons.forEach(btn => {
      const active = btn.dataset.camView === camView;
      btn.classList.toggle('is-active', active);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (demoBtn) {
      demoBtn.classList.toggle('is-active', demoEnabled);
      demoBtn.setAttribute('aria-pressed', String(demoEnabled));
    }
    if (autoRotateBtn) {
      autoRotateBtn.classList.toggle('is-active', autoRotateEnabled);
      autoRotateBtn.setAttribute('aria-pressed', String(autoRotateEnabled));
    }
    if (lightingBtn) {
      const isSand = lightingMode !== 'armory';
      lightingBtn.textContent = isSand ? '☀ 沙盘日光' : '☾ 机库夜光';
      lightingBtn.classList.toggle('is-sandbox', isSand);
      lightingBtn.classList.remove('ui-btn--primary', 'is-active');
    }
    if (wrap) {
      wrap.dataset.lighting = lightingMode;
    }
  }

  function applyLightingMode(mode) {
    lightingMode = mode === 'armory' ? 'armory' : 'sandbox';
    if (sandboxStage) {
      sandboxStage.setMode(lightingMode);
      const nextEnv = sandboxStage.getEnvMap();
      loader?.setEnvMap?.(nextEnv);
      liveryCtrl.syncEnvMap(nextEnv);
      activeRig?.specialCtrl?.setEnvMap?.(nextEnv);
    }
    syncToolbarState();
  }

  function setCameraView(viewKey = 'hero', { preserveAutoRotate = false } = {}) {
    camView = ['hero', 'side', 'top'].includes(viewKey) ? viewKey : 'hero';
    if (!camera || !controls) {
      syncToolbarState();
      return;
    }
    const sz = currentBoundsSize;
    const diag = Math.max(2.6, sz.length());
    const spread = Math.max(sz.x * 1.18, sz.z * 1.05, diag);
    const targetY = Math.max(0.24, sz.y * 0.22);

    if (camView === 'side') {
      const sideDist = Math.max(7.8, Math.max(sz.z, sz.y * 1.7) * 1.98);
      controls.target.set(0, targetY, 0);
      camera.position.set(sideDist, targetY + sz.y * 0.18, 0.01);
    } else if (camView === 'top') {
      const topDist = Math.max(8.5, Math.max(sz.x, sz.z) * 1.56);
      controls.target.set(0, Math.max(0.16, sz.y * 0.14), 0);
      camera.position.set(0.01, targetY + topDist, topDist * 0.28);
    } else {
      const heroDist = Math.max(6.8, spread * 1.46);
      controls.target.set(0, targetY, 0);
      camera.position.set(heroDist * 0.72, targetY + heroDist * 0.34, heroDist * 0.72);
    }

    if (!preserveAutoRotate) {
      autoRotateEnabled = camView === 'hero';
      controls.autoRotate = autoRotateEnabled;
    }
    controls.minDistance = Math.max(2.6, diag * 0.42);
    controls.maxDistance = Math.max(68, diag * 4.5);
    controls.update();
    syncToolbarState();
  }

  function resetCamera() {
    autoRotateEnabled = true;
    if (controls) controls.autoRotate = true;
    setCameraView('hero');
  }

  function setTiltDeg(deg) {
    if (deg === null || deg === undefined) {
      manualTiltDeg = null;
      if (!demoEnabled && activeRig?.hasTiltrotor) {
        currentTiltDeg = setVehicleTiltAngle(activeRig, 0).angleDeg;
        demoRotorState.tiltAngleRad = currentTiltDeg * (Math.PI / 180);
      }
      return currentTiltDeg;
    }
    const clamped = Math.max(0, Math.min(90, Number(deg) || 0));
    manualTiltDeg = clamped;
    currentTiltDeg = clamped;
    if (activeRig?.hasTiltrotor) {
      setVehicleTiltAngle(activeRig, clamped);
      demoRotorState.tiltAngleRad = clamped * (Math.PI / 180);
    }
    return currentTiltDeg;
  }

  function setDemoEnabled(enabled) {
    demoEnabled = Boolean(enabled);
    if (!demoEnabled && activeRig) {
      if (activeRig.turretPivot) activeRig.turretPivot.rotation.y = 0;
      if (activeRig.barrelPivot) activeRig.barrelPivot.rotation.x = 0;
      if (activeRig.gunPivot) activeRig.gunPivot.rotation.y = 0;
      if (activeRig.hasTiltrotor && manualTiltDeg === null) {
        currentTiltDeg = setVehicleTiltAngle(activeRig, 0).angleDeg;
        demoRotorState.tiltAngleRad = 0;
      }
      if (activeRig.rotorBlurDisc) activeRig.rotorBlurDisc.visible = false;
      if (activeRig.tailBlurDisc) activeRig.tailBlurDisc.visible = false;
      if (activeRig.rotorLeftBlurDisc) activeRig.rotorLeftBlurDisc.visible = false;
      if (activeRig.rotorRightBlurDisc) activeRig.rotorRightBlurDisc.visible = false;
    }
    syncToolbarState();
  }
  function updateDemoAnimation(dt) {
    if (!activeRig) return;
    activeRig.gunshipRig?.demo(dt, demoEnabled);
    if (activeRig.specialCtrl) {
      activeRig.specialCtrl.update(dt, demoEnabled);
      return;
    }
    activeRig.navStrobeFx?.update?.(performance.now() * 0.001, { active: true, envMode: lightingMode === 'armory' ? 'night' : 'day', moving: demoEnabled, landingLight: true });
    if (!demoEnabled) {
      for (const d of [activeRig.rotorBlurDisc, activeRig.tailBlurDisc, activeRig.rotorLeftBlurDisc, activeRig.rotorRightBlurDisc]) { if (d) d.visible = false; }
      if (activeRig.hasTiltrotor && manualTiltDeg !== null) {
        currentTiltDeg = setVehicleTiltAngle(activeRig, manualTiltDeg).angleDeg;
      }
      return;
    }
    demoPhase += dt;
    if (activeRig.turretPivot) {
      activeRig.turretPivot.rotation.y = Math.sin(demoPhase * 0.85) * 0.65;
    }
    if (activeRig.barrelPivot) {
      activeRig.barrelPivot.rotation.x = 0.08 + Math.sin(demoPhase * 1.45) * 0.10;
    }
    if (activeRig.mainRotorPivot || activeRig.tailRotorPivot || activeRig.hasTiltrotor) {
      const targetTiltDeg = activeRig.hasTiltrotor
        ? (manualTiltDeg !== null ? manualTiltDeg : (0.5 - 0.5 * Math.cos(demoPhase * 1.15)) * 90)
        : undefined;
      stepVehicleRotorRig(activeRig, demoRotorState, dt, {
        mainSpeed: 14.5,
        tailSpeed: 24.0,
        proprotorSpeed: 18.0,
        spinEnabled: true,
        blurDiscVisible: true,
        tiltDeg: targetTiltDeg,
        instantTilt: true,
      });
      if (activeRig.hasTiltrotor && Number.isFinite(targetTiltDeg)) {
        currentTiltDeg = Number(targetTiltDeg.toFixed(2));
      }
    }
    if (activeRig.gunPivot) {
      activeRig.gunPivot.rotation.y = Math.sin(demoPhase * 1.4) * 0.55;
    }
    if (activeRig.radarPivot) {
      activeRig.radarPivot.rotation.y += dt * 2.2;
    }
  }

  function ensureRenderer() {
    if (renderer || !canvas) return;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = RENDER_STYLE_BASELINE.webgl.exposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.15, 900);
    sandboxStage = createArmorySandboxStage(scene, renderer);
    sandboxStage.setMode(lightingMode);
    if (wrap) wrap.dataset.lighting = lightingMode;

    previewRoot = new THREE.Group();
    scene.add(previewRoot);

    const w = Math.max(320, wrap?.clientWidth || 1208);
    const h = Math.max(240, renderer.domElement.clientHeight || 680);
    const spec = applyStylized540pCanvas(renderer, 'full', w, h);
    canvasSize = [spec.width, spec.height];
    wrapSize = [w, h];
    frameArchive(camera, wrap, w, h);

    loader = new ProceduralVehicleLoader(renderer, {
      mode: 'archive',
      archiveBaseUrl: '/v3',
      baseUrl: '/v2',
      envMap: sandboxStage.getEnvMap(),
      width: spec.width,
      height: spec.height,
    });

    controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.maxPolarAngle = Math.PI * 0.482;
    controls.autoRotate = autoRotateEnabled;
    controls.autoRotateSpeed = 0.65;
    controls.addEventListener('start', () => {
      if (autoRotateEnabled) {
        autoRotateEnabled = false;
        controls.autoRotate = false;
        syncToolbarState();
      }
    });

    setCameraView('hero', { preserveAutoRotate: true });
    if (wrap && typeof ResizeObserver !== 'undefined') {
      wrapResizeObserver = new ResizeObserver(syncViewportLayout);
      wrapResizeObserver.observe(renderer.domElement);
    }
    syncToolbarState();

    window.addEventListener('beforeunload', () => {
      stopLoop();
      wrapResizeObserver?.disconnect?.();
      wrapResizeObserver = null;
      controls?.dispose?.();
      disposePreviewRoot();
      sandboxStage?.dispose?.();
      loader?.dispose?.();
      renderer?.dispose?.();
    });

    if (currentView === '/armory') {
      startLoop();
    }
  }

  lightingBtn?.addEventListener('click', () => {
    playUiSfx('toggle', { resume: true });
    applyLightingMode(lightingMode === 'sandbox' ? 'armory' : 'sandbox');
  });

  resetBtn?.addEventListener('click', () => {
    playUiSfx('confirm', { resume: true });
    resetCamera();
  });

  demoBtn?.addEventListener('click', () => {
    playUiSfx('toggle', { resume: true });
    setDemoEnabled(!demoEnabled);
  });

  autoRotateBtn?.addEventListener('click', () => {
    playUiSfx('toggle', { resume: true });
    autoRotateEnabled = !autoRotateEnabled;
    if (controls) controls.autoRotate = autoRotateEnabled;
    syncToolbarState();
  });

  camViewButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      playUiSfx('confirm', { resume: true });
      setCameraView(btn.dataset.camView);
    });
  });

  async function initLoader() {
    ensureRenderer();
    if (!readyPromise && loader) {
      const p = (async () => {
        await loader.loadIndex();
        await loader.ensureFarBase();
      })();
      readyPromise = p;
      p.catch(() => {
        if (readyPromise === p) readyPromise = null;
      });
    }
    if (readyPromise) await readyPromise;
  }

  async function showVehicle(slug, onLoadedInfo = null) {
    const seq = ++loadSeq;
    if (loadingEl) loadingEl.hidden = false;
    try {
      await initLoader();
      syncViewportLayout();
      if (seq !== loadSeq || !loader || !previewRoot) return;
      const targetRec = catalogVehicles.find(v => v.slug === slug) || null;
      let rig;
      if (targetRec?.isSpecialUnit) {
        rig = await loadSpecialUnitRig(targetRec, {
          envMap: sandboxStage?.getEnvMap?.() || null,
          resolution: canvasSize,
        });
        if (seq !== loadSeq) {
          rig.specialCtrl?.dispose?.();
          return;
        }
        disposePreviewRoot();
      } else {
        const [parsed, meta] = await Promise.all([
          loader.loadVehicleLod(slug, 0),
          loader.loadVehicleMeta(slug).catch(() => null),
        ]);
        if (seq !== loadSeq) return;

        disposePreviewRoot();
        manualTiltDeg = null;
        currentTiltDeg = 0;
        demoRotorState.mainRotorAngle = 0;
        demoRotorState.tailRotorAngle = 0;
        demoRotorState.proprotorAngle = 0;
        demoRotorState.tiltAngleRad = 0;
        rig = buildVehicleRigHierarchy(parsed, meta, { THREE, isScvveh: true });
        rig.pylonVisuals = buildTacticalDisplayPylons(THREE, rig, slug);
        if (rig.rotorBlurDisc) rig.rotorBlurDisc.visible = demoEnabled;
        if (rig.tailBlurDisc) rig.tailBlurDisc.visible = demoEnabled;
        if (rig.rotorLeftBlurDisc) rig.rotorLeftBlurDisc.visible = demoEnabled;
        if (rig.rotorRightBlurDisc) rig.rotorRightBlurDisc.visible = demoEnabled;
      }

      let meshCount = 0;
      let outlineCount = 0;
      rig.rigBodyGroup.traverse(o => {
        if (!o.isMesh) return;
        if (o.userData?.isStylizedOutline) outlineCount += 1;
        else if (!o.userData?.ownsGeoMat) meshCount += 1;
      });

      rig.rigBodyGroup.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(rig.rigBodyGroup);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      rig.rigBodyGroup.position.set(-center.x, -box.min.y, -center.z);

      previewRoot.add(rig.rigBodyGroup);
      if (rig.specialCtrl) liveryCtrl.bindCustom({ setMode: m => rig.specialCtrl.setLiveryMode(m) }, 'airlift_bio_escort');
      else liveryCtrl.bindVehicle(slug, rig.rigBodyGroup, 'original');
      activeRig = rig;
      currentMeshCount = meshCount;
      currentOutlineCount = outlineCount;
      currentSlotsPresent = [...(rig.slotsPresent || [])];
      currentBoundsSize.copy(size);
      currentDimensions = {
        len: Number(size.z.toFixed(1)),
        wid: Number(size.x.toFixed(1)),
        hei: Number(size.y.toFixed(1)),
      };

      sandboxStage?.fitShadowToRadius(Math.max(size.x, size.z, size.y) * 0.55);
      setCameraView(camView, { preserveAutoRotate: true });
      if (onLoadedInfo) {
        onLoadedInfo({ dimensions: currentDimensions, slotsPresent: currentSlotsPresent });
      }
    } catch (err) {
      toastCtrl.push('载具模型加载失败', '请重新选择此载具，或刷新页面重试。', 'warn');
    } finally {
      if (seq === loadSeq && loadingEl) loadingEl.hidden = true;
    }
  }

  function setRouteActive(active) {
    if (active) {
      startLoop();
    } else {
      loadSeq += 1;
      gyroTargetYaw = 0;
      gyroTargetPitch = 0;
      gyroAppliedYaw = 0;
      gyroAppliedPitch = 0;
      stopLoop();
      if (loadingEl) loadingEl.hidden = true;
    }
  }

  function orbitAnalog(yawRate = 0, pitchRate = 0, zoomRate = 0, dtSec = 0.016) {
    if (!camera || !controls || currentView !== '/armory') return false;
    const dt = Math.min(0.05, Math.max(0.001, Number(dtSec) || 0.016));
    if (autoRotateEnabled && (Math.abs(yawRate) > 0.02 || Math.abs(pitchRate) > 0.02 || Math.abs(zoomRate) > 0.02)) {
      autoRotateEnabled = false;
      controls.autoRotate = false;
      syncToolbarState();
    }
    _orbitVec.copy(camera.position).sub(controls.target);
    _orbitSph.setFromVector3(_orbitVec);
    _orbitSph.theta -= (Number(yawRate) || 0) * 2.1 * dt;
    _orbitSph.phi = Math.max(0.22, Math.min(Math.PI * 0.475, _orbitSph.phi + (Number(pitchRate) || 0) * 1.25 * dt));
    const minD = Math.max(2.6, Number(controls.minDistance) || 3);
    const maxD = Math.max(minD + 2, Number(controls.maxDistance) || 68);
    _orbitSph.radius = Math.max(minD, Math.min(maxD, _orbitSph.radius * Math.exp((Number(zoomRate) || 0) * 1.35 * dt)));
    _orbitVec.setFromSpherical(_orbitSph);
    camera.position.copy(controls.target).add(_orbitVec);
    controls.update();
    return true;
  }

  function applyGyroSample(yawRate = 0, pitchRate = 0) {
    if (currentView !== '/armory' || !prefs.dualsenseGyroEnabled) return false;
    const y = Number(yawRate) || 0;
    const p = Number(pitchRate) || 0;
    if (Math.abs(y) < 0.05 && Math.abs(p) < 0.05) return false;
    gyroTargetYaw = Math.max(-0.095, Math.min(0.095, gyroTargetYaw - y * 0.032));
    gyroTargetPitch = Math.max(-0.055, Math.min(0.055, gyroTargetPitch + p * 0.024));
    return true;
  }
  function hasMovableParts() {
    return currentSlotsPresent.some(s => s !== 'hull');
  }

  function toggleDemoWithFeedback() {
    if (!demoEnabled && !hasMovableParts()) {
      toastCtrl.push('此载具没有可演示的活动部件', '请选择含炮塔、旋翼或雷达组件的载具演示', 'warn');
      return { ok: false, demoEnabled: false, reason: 'hull_only' };
    }
    setDemoEnabled(!demoEnabled);
    return { ok: true, demoEnabled };
  }

  function getCameraSpherical() {
    if (!camera || !controls) return null;
    _orbitVec.copy(camera.position).sub(controls.target);
    _orbitSph.setFromVector3(_orbitVec);
    return {
      radius: Number(_orbitSph.radius.toFixed(3)),
      theta: Number(_orbitSph.theta.toFixed(4)),
      phi: Number(_orbitSph.phi.toFixed(4)),
      gyroYaw: Number(gyroAppliedYaw.toFixed(4)),
      gyroPitch: Number(gyroAppliedPitch.toFixed(4)),
    };
  }
  return Object.freeze({
    showVehicle,
    syncLayout: syncViewportLayout,
    setRouteActive,
    setCovered(next) {
      if (covered === next) return;
      covered = next;
      if (covered) stopLoop();
      else startLoop();
    },
    setLightingMode: applyLightingMode,
    setCameraView,
    setDemoEnabled,
    setTiltDeg,
    toggleDemoWithFeedback,
    hasMovableParts,
    orbitAnalog,
    applyGyroSample,
    getCameraSpherical,
    resetCamera,
    setLiveryMode: mode => liveryCtrl.setMode(mode),
    getState: () => ({
      rendering: Boolean(rafId), meshCount: currentMeshCount, outlineCount: currentOutlineCount, lightingMode, liveryMode: liveryCtrl.getMode(),
      envReady: Boolean(sandboxStage?.hasBothEnvs?.()), demoEnabled, tiltDeg: currentTiltDeg, autoRotate: autoRotateEnabled, camView,
      canvasSize: [...canvasSize], wrapSize: [...wrapSize],
      dimensions: currentDimensions ? { ...currentDimensions } : null,
      slotsPresent: [...currentSlotsPresent], gunship: activeRig?.gunshipRig?.snapshot(),
      tacticalPylons: activeRig?.pylonVisuals?.snapshot() ?? null,
      rangeRequests: loader?.stats?.rangeRequests ?? 0,
    }),
  });
})();

/* ====== 目录折叠交互 ====== */
function applyArmoryFilter({ cat, subKind, query, reset = false, autoSelect = false } = {}) {
  if (reset) {
    filterCat = 'all';
    filterSubKind = 'all';
    rosterOnly = false;
    filterQuery = '';
    const inp = document.getElementById('armory-search');
    if (inp) inp.value = '';
    const rosterBtn = document.getElementById('armory-roster-only-btn');
    if (rosterBtn) {
      rosterBtn.classList.remove('is-active');
      rosterBtn.setAttribute('aria-pressed', 'false');
    }
  } else {
    if (cat !== undefined) {
      filterCat = cat;
      filterSubKind = subKind !== undefined ? subKind : 'all';
    } else if (subKind !== undefined) {
      filterSubKind = subKind;
    }
    if (query !== undefined) {
      filterQuery = query;
      const inp = document.getElementById('armory-search');
      if (inp && inp.value !== query) inp.value = query;
    }
  }
  document.querySelectorAll('#armory-cat-seg button').forEach(b => b.classList.toggle('active', b.dataset.cat === filterCat));
  armoryCatFlip?.update();
  renderSubKindBar();
  renderArmoryList();
  if (autoSelect) {
    const rows = getFilteredVehicles();
    if (rows.length && !rows.some(v => v.slug === selectedSlug)) {
      selectVehicle(rows[0].slug, { syncUrl: true });
    }
  }
}

const archive = mountArchive({
  select: selectVehicle,
  meta: getVehicleMeta,
  getFilter: () => ({ cat: filterCat, subKind: filterSubKind, query: filterQuery, rosterOnly }),
  applyFilter: applyArmoryFilter,
  kindOrder: KIND_SORT_ORDER,
  kindShortLabels: KIND_SHORT_LABELS,
  kindLabels: KIND_LABELS,
});
let catalogCollapsed = true;
function setCatalogCollapsed(collapsed) {
  catalogCollapsed = Boolean(collapsed);
  const wrap = document.getElementById('armory-canvas-wrap');
  const drawer = document.getElementById('armory-drawer-left');
  const openBtn = document.getElementById('armory-catalog-open');
  if (wrap) wrap.classList.toggle('is-catalog-collapsed', catalogCollapsed);
  drawer.inert = catalogCollapsed;
  drawer.classList.toggle('is-collapsed', catalogCollapsed);
  armoryStage.syncLayout();
  if (!catalogCollapsed) syncArmoryListSelection({scroll:true});
  if (openBtn) {
    openBtn.hidden = !catalogCollapsed;
    openBtn.setAttribute('aria-expanded', String(!catalogCollapsed));
  }
  if (currentView === '/armory') (collapsed ? openBtn : drawer.querySelector('input'))?.focus({preventScroll:true});
}

document.getElementById('armory-catalog-close')?.addEventListener('click', () => {
  playUiSfx('toggle', { resume: true });
  setCatalogCollapsed(true);
});

document.getElementById('armory-catalog-open')?.addEventListener('click', () => {
  playUiSfx('toggle', { resume: true });
  setCatalogCollapsed(false);
});

/* ====== 视图与渲染刷新 ====== */
const ARMORY_MAX_ROSTER = 6;
let lastRosterCount = rosterSlugs.length;

function createPortraitThumbEl(slug, kind, { wrapClass, imgClass, fallbackClass, iconSize = 16, portraitUrl = '' }) {
  if (portraitUrl) {
    return createSpecialPortraitEl(portraitUrl, kind, { wrapClass, imgClass, fallbackClass, iconSize, createSilhouetteSvg });
  }
  return createVehiclePortraitEl(slug, { kind, stageClass: wrapClass, spriteClass: imgClass, fallbackClass, iconSize });
}

function syncArmoryListRosterBadges() {
  if (!armoryListRoot) return;
  if (rosterOnly || sortMode === 'roster') {
    renderArmoryList();
    return;
  }
  const rosterSet = new Set(rosterSlugs);
  const cards = armoryListRoot.querySelectorAll('.armory-grid-card[data-slug]');
  for (const card of cards) {
    const slug = card.dataset.slug;
    const btn = card.querySelector('.armory-grid-roster-btn');
    if (!btn) continue;
    const inRoster = rosterSet.has(canonicalFixedWingSlug(slug));
    const title = card.dataset.name || slug;
    btn.classList.toggle('is-in-roster', inRoster);
    btn.setAttribute('aria-pressed', inRoster ? 'true' : 'false');
    btn.title = inRoster ? `移出出击编队 (${title})` : `加入出击编队 (${title})`;
    btn.setAttribute('aria-label', btn.title);
    const idleEl = btn.querySelector('.roster-glyph-idle');
    if (idleEl) idleEl.textContent = inRoster ? '★' : '+';
  }
}

function refreshArmoryRosterUi({ addedSlug = '' } = {}) {
  rosterSlugs = saveRoster(rosterSlugs);
  syncArmoryListRosterBadges();
  renderRosterViews({ addedSlug });
  const st = armoryStage.getState();
  renderDossier(catalogVehicles.find(v => v.slug === selectedSlug), {
    dimensions: st.dimensions,
    slotsPresent: st.slotsPresent,
  });
}

function addSlugToRoster(key) {
  const slug = canonicalFixedWingSlug(key);
  if (!slug) return false;
  const rec = catalogVehicles.find(v => v.slug === slug);
  if (rec?.armoryOnly) {
    playUiSfx('denied', { resume: true });
    toastCtrl.push('特殊战备暂仅限武器库展示', '该战备尚未接入 9km 实战编队', 'warn');
    return false;
  }
  if (rosterSlugs.includes(slug)) {
    toastCtrl.push('当前载具已在出击编队中', '请在左侧目录点选其他载具后再填入空位', 'select');
    return false;
  }
  if (rosterSlugs.length >= ARMORY_MAX_ROSTER) {
    playUiSfx('denied', { resume: true });
    toastCtrl.push('出击编队已满（6/6）', '请先移出 1 个单位再添加', 'warn');
    return false;
  }
  rosterSlugs.push(slug);
  playUiSfx('confirm', { resume: true });
  refreshArmoryRosterUi({ addedSlug: slug });
  return true;
}

function removeSlugFromRoster(slug) {
  const idx = rosterSlugs.indexOf(slug);
  if (idx < 0) return false;
  if (rosterSlugs.length <= 1) {
    playUiSfx('denied', { resume: true });
    toastCtrl.push('出击编队至少保留 1 个单位', '请先添加其他单位，再移出此单位', 'warn');
    return false;
  }
  rosterSlugs.splice(idx, 1);
  playUiSfx('back', { resume: true });
  refreshArmoryRosterUi();
  return true;
}

function toggleSlugInRoster(slug) {
  if (!slug) return false;
  const key = canonicalFixedWingSlug(slug);
  return rosterSlugs.includes(key) ? removeSlugFromRoster(key) : addSlugToRoster(key);
}

function renderRosterViews({ addedSlug = '' } = {}) {
  const bySlug = new Map(catalogVehicles.map(v => [v.slug, v]));
  const armorySlots = document.getElementById('armory-roster-slots');
  const countBadge = document.getElementById('armory-roster-count');
  if (countBadge) {
    if (lastRosterCount !== rosterSlugs.length && !motionCtrl.isReduced()) {
      animateNumberDelta(countBadge, lastRosterCount, rosterSlugs.length, { durationMs: 200 });
    } else {
      countBadge.textContent = String(rosterSlugs.length);
    }
  }
  lastRosterCount = rosterSlugs.length;
  if (armorySlots) {
    armorySlots.replaceChildren();
    for (const slug of rosterSlugs) {
      const rec = bySlug.get(slug) || { slug, name: slug, category: 'ground' };
      const meta = getVehicleMeta(rec);
      const kind = meta.kind;
      const ch = meta.channel;
      const slot = document.createElement('div');
      slot.setAttribute('role', 'button');
      slot.tabIndex = 0;
      slot.className = `armory-squad-slot${selectedSlug === slug ? ' is-active' : ''}${addedSlug === slug ? ' is-slot-enter' : ''}`;
      slot.dataset.channel = ch;
      slot.dataset.slug = slug;
      slot.setAttribute('aria-label', `${rec.name || slug}（点击检视）`);

      const thumb = createPortraitThumbEl(slug, kind, {
        wrapClass: 'armory-squad-thumb',
        imgClass: 'armory-squad-img',
        fallbackClass: 'armory-squad-fallback',
        iconSize: 20,
        lazy: false,
      });
      const nameEl = document.createElement('span');
      nameEl.className = 'armory-squad-name';
      nameEl.textContent = rec.name || slug;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'armory-squad-remove';
      removeBtn.title = `移出 ${rec.name || slug}`;
      removeBtn.setAttribute('aria-label', `将 ${rec.name || slug} 移出出击编队`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', e => {
        e.stopPropagation();
        removeSlugFromRoster(slug);
      });

      const activateSlot = () => {
        selectedSlug = slug;
        selectVehicle(slug, { syncUrl: true, scroll: true });
      };
      slot.addEventListener('click', e => {
        if (e.target.closest('.armory-squad-remove')) return;
        activateSlot();
      });
      slot.addEventListener('keydown', e => {
        if (e.target === slot && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          activateSlot();
        }
      });
      slot.append(thumb, nameEl, removeBtn);
      armorySlots.append(slot);
    }

    const emptyCount = Math.max(0, ARMORY_MAX_ROSTER - rosterSlugs.length);
    for (let i = 0; i < emptyCount; i += 1) {
      const emptySlot = document.createElement('button');
      emptySlot.type = 'button';
      emptySlot.className = 'armory-squad-slot is-empty';
      emptySlot.title = '点击将当前选中载具加入出击编队';
      emptySlot.innerHTML = '<span class="armory-squad-plus">+</span><span class="armory-squad-empty-lbl">空位</span>';
      emptySlot.addEventListener('click', () => addSlugToRoster(selectedSlug));
      armorySlots.append(emptySlot);
    }
  }
}

function renderSubKindBar() {
  const subBar = document.getElementById('armory-subkind-bar');
  if (!subBar) return;
  if (filterCat === 'all') {
    subBar.hidden = true;
    subBar.replaceChildren();
    return;
  }
  const counts = new Map();
  let totalInCat = 0;
  for (const rec of catalogVehicles) {
    const meta = getVehicleMeta(rec);
    if (meta.channel !== filterCat) continue;
    totalInCat += 1;
    counts.set(meta.kind, (counts.get(meta.kind) || 0) + 1);
  }
  const frag = document.createDocumentFragment();
  const makePill = (subKind, label, cnt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `armory-subkind-pill${filterSubKind === subKind ? ' is-active' : ''}`;
    btn.dataset.subkind = subKind;
    btn.setAttribute('aria-pressed', filterSubKind === subKind ? 'true' : 'false');
    btn.textContent = label;
    const num = document.createElement('span');
    num.textContent = String(cnt);
    btn.append(num);
    return btn;
  };
  frag.append(makePill('all', '全部', totalInCat));
  for (const kind of KIND_SORT_ORDER) {
    const cnt = counts.get(kind) || 0;
    if (cnt <= 0) continue;
    frag.append(makePill(kind, KIND_SHORT_LABELS[kind] || KIND_LABELS[kind] || kind, cnt));
  }
  subBar.replaceChildren(frag);
  subBar.hidden = false;
}

function getFilteredVehicles() {
  const q = filterQuery.trim().toLowerCase();
  const rosterSet = new Set(rosterSlugs);
  const list = catalogVehicles.filter(v => {
    const meta = getVehicleMeta(v);
    if (filterCat !== 'all' && meta.channel !== filterCat) return false;
    if (filterSubKind !== 'all' && meta.kind !== filterSubKind) return false;
    if (rosterOnly && !rosterSet.has(v.slug)) return false;
    if (!q) return true;
    return [v.slug, v.name, v.id, v.category, meta.kindLabel, meta.subTitle].join(' ').toLowerCase().includes(q);
  });
  if (sortMode === 'kind') {
    return list.sort((a, b) => {
      const ka = KIND_SORT_ORDER.indexOf(getVehicleMeta(a).kind);
      const kb = KIND_SORT_ORDER.indexOf(getVehicleMeta(b).kind);
      return (ka < 0 ? 99 : ka) - (kb < 0 ? 99 : kb) || ((a.index ?? 0) - (b.index ?? 0));
    });
  }
  if (sortMode === 'cost-desc') {
    return list.sort((a, b) => getVehicleMeta(b).cost - getVehicleMeta(a).cost || ((a.index ?? 0) - (b.index ?? 0)));
  }
  if (sortMode === 'cost-asc') {
    return list.sort((a, b) => getVehicleMeta(a).cost - getVehicleMeta(b).cost || ((a.index ?? 0) - (b.index ?? 0)));
  }
  if (sortMode === 'roster') {
    return list.sort((a, b) => Number(rosterSet.has(b.slug)) - Number(rosterSet.has(a.slug)) || ((a.index ?? 0) - (b.index ?? 0)));
  }
  if (sortMode === 'name') {
    return list.sort((a, b) => String(a.name || a.slug).localeCompare(String(b.name || b.slug)));
  }
  return list.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
}

// 4B 目录列表单监听器委托写入 --mx/--my，避免 129 车每卡绑定监听器
const armoryListRoot = document.getElementById('armory-list');
armoryListRoot?.addEventListener('pointermove', e => {
  const card = e.target?.closest?.('.ui-unit-card.ui-spotlight');
  if (!card) return;
  const r = card.getBoundingClientRect();
  if (!r.width || !r.height) return;
  card.style.setProperty('--mx', `${(e.clientX - r.left).toFixed(1)}px`);
  card.style.setProperty('--my', `${(e.clientY - r.top).toFixed(1)}px`);
}, { passive: true });

function syncArmoryListSelection({ scroll = false } = {}) {
  if (!armoryListRoot) return;
  let activeCard = null;
  for (const card of armoryListRoot.querySelectorAll('.armory-grid-card[data-slug]')) {
    const isSelected = card.dataset.slug === selectedSlug;
    card.classList.toggle('active', isSelected);
    card.setAttribute('aria-current', isSelected ? 'true' : 'false');
    if (isSelected) activeCard = card;
  }
  if (scroll && activeCard && currentView === '/armory' && !catalogCollapsed) {
    activeCard.scrollIntoView({
      block: 'nearest',
      behavior: fieldPrefs.reduce ? 'auto' : 'smooth',
    });
  }
}

function renderArmoryList() {
  const listEl = armoryListRoot;
  const emptyEl = document.getElementById('armory-empty');
  const badgeEl = document.getElementById('armory-count-badge');
  if (!listEl || !emptyEl) return;
  const rows = getFilteredVehicles();
  archive.render(rows, selectedSlug, catalogVehicles);
  const rosterSet = new Set(rosterSlugs);
  if (badgeEl) badgeEl.textContent = `${rows.length} / ${catalogVehicles.length} 型`;
  emptyEl.hidden = rows.length > 0;
  listEl.hidden = rows.length === 0;
  if (rows.length === 0) {
    listEl.replaceChildren();
    return;
  }
  const frag = document.createDocumentFragment();
  for (const rec of rows) {
    const meta = getVehicleMeta(rec);
    const inRoster = rosterSet.has(canonicalFixedWingSlug(rec.slug));
    const displayName = rec.name || rec.slug;

    const card = document.createElement('div');
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.className = `armory-grid-card ui-unit-card ui-spotlight${selectedSlug === rec.slug ? ' active' : ''}`;
    card.dataset.channel = meta.channel;
    card.dataset.slug = rec.slug;
    card.dataset.name = displayName;
    card.setAttribute('aria-current', selectedSlug === rec.slug ? 'true' : 'false');
    card.setAttribute('aria-label', `${displayName} · ${meta.kindLabel} · ${meta.cost} 点`);

    const reticle = document.createElement('span');
    reticle.className = 'ui-reticle-brackets';
    reticle.setAttribute('aria-hidden', 'true');
    reticle.innerHTML = '<i></i><i></i><i></i><i></i>';

    const thumbWrap = createPortraitThumbEl(rec.slug, meta.kind, {
      wrapClass: 'armory-grid-thumb',
      imgClass: 'armory-grid-img',
      fallbackClass: 'ui-unit-icon',
      iconSize: 24,
      lazy: true,
      portraitUrl: rec.portraitUrl || '',
    });

    const topRow = document.createElement('div');
    topRow.className = 'armory-grid-top';

    const costEl = document.createElement('span');
    costEl.className = 'armory-grid-cost';
    costEl.textContent = `${meta.cost} 点`;

    const rosterBtn = document.createElement('button');
    rosterBtn.type = 'button';
    const isArmoryOnly = Boolean(rec.armoryOnly);
    rosterBtn.className = `armory-grid-roster-btn${inRoster ? ' is-in-roster' : ''}${isArmoryOnly ? ' is-armory-only' : ''}`;
    rosterBtn.title = isArmoryOnly
      ? '特殊战备暂仅限武器库展示'
      : (inRoster ? `移出出击编队 (${displayName})` : `加入出击编队 (${displayName})`);
    rosterBtn.setAttribute('aria-label', rosterBtn.title);
    rosterBtn.setAttribute('aria-pressed', inRoster ? 'true' : 'false');
    const idleGlyph = document.createElement('span');
    idleGlyph.className = 'roster-glyph-idle';
    idleGlyph.setAttribute('aria-hidden', 'true');
    idleGlyph.textContent = isArmoryOnly ? '展' : (inRoster ? '★' : '+');
    const hoverGlyph = document.createElement('span');
    hoverGlyph.className = 'roster-glyph-hover';
    hoverGlyph.setAttribute('aria-hidden', 'true');
    hoverGlyph.textContent = '×';
    rosterBtn.append(idleGlyph, hoverGlyph);
    rosterBtn.addEventListener('click', e => {
      e.stopPropagation();
      toggleSlugInRoster(rec.slug);
    });
    topRow.append(costEl, rosterBtn);

    const foot = document.createElement('div');
    foot.className = 'armory-grid-foot';
    const title = document.createElement('strong');
    title.textContent = displayName;
    const sub = document.createElement('small');
    sub.textContent = meta.kindLabel;
    foot.append(title, sub);

    card.append(reticle, thumbWrap, topRow, foot);
    card.addEventListener('click', e => {
      if (e.target.closest('.armory-grid-roster-btn')) return;
      selectVehicle(rec.slug, {syncUrl:true}); setCatalogCollapsed(true);
    });
    card.addEventListener('keydown', e => {
      if (e.target === card && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        selectVehicle(rec.slug, {syncUrl:true}); setCatalogCollapsed(true);
      }
    });
    frag.append(card);
  }
  listEl.replaceChildren(frag);
}

let lastDossierAnimatedSlug = '';
const prevDossierNumericValues = new Map();

function animateArmoryDossierReadouts(box) {
  if (!box || motionCtrl.isReduced()) return;
  const durationMs = 220;
  const statNodes = box.querySelectorAll('.ui-vd-kpi b, .ui-vd-cap-top b, .ui-vd-cap > b');
  statNodes.forEach((node, idx) => {
    const raw = (node.textContent || '').trim();
    const match = raw.match(/^([^0-9.-]*)(-?\d+(?:\.\d+)?)(.*)$/);
    if (!match) return;
    const [, prefix, numStr, suffix] = match;
    const toVal = Number(numStr);
    if (!Number.isFinite(toVal)) return;
    const decimals = numStr.includes('.') ? (numStr.split('.')[1]?.length || 0) : 0;
    const key = `stat-${idx}`;
    const prev = prevDossierNumericValues.has(key) ? prevDossierNumericValues.get(key) : Math.max(0, toVal * 0.65);
    prevDossierNumericValues.set(key, toVal);
    if (Math.abs(prev - toVal) > 0.01) {
      animateNumberDelta(node, prev, toVal, { durationMs, decimals, prefix, suffix });
    }
  });
  box.querySelectorAll('.ui-vd-pips, .ui-rating-pips').forEach(row => {
    const lit = row.querySelectorAll('.is-on');
    lit.forEach((pip, idx) => pip.style.setProperty('--pip-idx', String(idx)));
    row.classList.remove('is-pip-stagger');
    void row.offsetWidth;
    row.classList.add('is-pip-stagger');
  });
}

function renderDossier(rec, stageInfo = null, { animate = false } = {}) {
  const box = document.getElementById('armory-dossier');
  const toggleBtn = document.getElementById('armory-toggle-roster');
  const titleEl = document.getElementById('armory-stage-title');
  const subEl = document.getElementById('armory-stage-sub');
  const heroIconEl = document.getElementById('armory-hero-icon');
  const costValEl = document.getElementById('armory-hero-cost-val');
  if (!rec || !box) return;
  const meta = getVehicleMeta(rec);
  const kind = meta.kind;
  const ch = meta.channel;
  const kindLabel = meta.kindLabel;
  const inRoster = rosterSlugs.includes(canonicalFixedWingSlug(rec.slug));
  const pal = readSemanticPalette();
  const chColor = ch === 'special' ? pal.special : (ch === 'ground' ? pal.ground : ch === 'heli' ? pal.heli : pal.plane);
  const shouldAnimate = Boolean(animate && currentView === '/armory' && lastDossierAnimatedSlug !== rec.slug);
  if (shouldAnimate) lastDossierAnimatedSlug = rec.slug;
  const rawSlots = (stageInfo?.slotsPresent || []).filter(s => s !== 'hull');
  const labels = rec.slug === 'US_AC130U' ? { ...SLOT_LABELS, side_guns: '左舷三炮', propellers: '四副四叶桨' } : SLOT_LABELS;
  const slotText = rawSlots.length ? rawSlots.map(s => labels[s] || s).join(' · ') : '无可动部件';
  const spec = deriveVehicleDetailSpec(
    {
      ...rec,
      iconKind: kind,
      channel: ch,
      shortName: rec.name || rec.slug,
      fullModelName: rec.name || rec.slug,
    },
    {
      mode: 'armory',
      stageInfo: {
        dimensions: stageInfo?.dimensions || null,
        slotText,
        rosterText: inRoster ? '已加入出击编队' : '未加入出击编队',
      },
    },
  );
  const displayTitle = rec.name || rec.slug;
  if (shouldAnimate) archive.reveal(displayTitle);
  else if (titleEl) titleEl.textContent = displayTitle;
  if (subEl) subEl.textContent = spec.subTitle || kindLabel;
  if (costValEl) costValEl.textContent = String(Math.round(Number(spec.cost) || 0));
  const accentEl = document.getElementById('armory-dossier-accent');
  if (accentEl) {
    accentEl.style.background = chColor;
    accentEl.style.boxShadow = `0 0 12px ${chColor}`;
  }
  if (heroIconEl) heroIconEl.replaceChildren();
  const specCodeEl = document.getElementById('archive-spec-code');
  if (specCodeEl && stageInfo?.dimensions?.len) {
    const d = stageInfo.dimensions;
    const sec = { ground: 'SEC-01 // GROUND', heli: 'SEC-02 // ROTOR', plane: 'SEC-03 // FIXED', special: 'SEC-04 // SPECIAL' }[ch] || 'SEC-00 // ARMORY';
    specCodeEl.textContent = `${sec} · L ${Number(d.len).toFixed(2)}m × W ${Number(d.wid).toFixed(2)}m × H ${Number(d.hei).toFixed(2)}m`;
  }
  const airLabBtn = document.getElementById('armory-airlab-btn');
  if (airLabBtn) {
    const isPlane = ch === 'plane';
    airLabBtn.hidden = !isPlane;
    if (isPlane) airLabBtn.href = `/air-lab?unit=${encodeURIComponent(rec.slug)}`;
  }
  syncArmoryCodexButton(document.getElementById('armory-codex-btn'), rec.slug);
  syncArmoryRosterButton(toggleBtn, { isArmoryOnly: Boolean(rec.armoryOnly), inRoster });
  renderVehicleDetailCard(box, spec, { narrow: true, dossier: true, showClose: false, foldOpen: false });
  if (shouldAnimate) animateArmoryDossierReadouts(box);
}

async function selectVehicle(slug, { syncUrl = false, scroll = false } = {}) {
  const rec = catalogVehicles.find(v => v.slug === slug) || catalogVehicles[0];
  if (!rec) return;
  selectedSlug = rec.slug;
  archive.render(getFilteredVehicles(), selectedSlug, catalogVehicles);
  syncArmoryListSelection({ scroll });
  renderRosterViews();
  renderDossier(rec, null, { animate: true });
  if (syncUrl && currentView === '/armory') {
    const nextUrl = `/armory?unit=${encodeURIComponent(rec.slug)}`;
    if (`${location.pathname}${location.search}` !== nextUrl) {
      history.replaceState({ view: '/armory', unit: rec.slug }, '', nextUrl);
    }
  }
  if (currentView === '/armory') {
    await armoryStage.showVehicle(rec.slug, info => {
      if (selectedSlug === rec.slug) renderDossier(rec, info, { animate: false });
    });
  }
}

// 工坊在转盘中有独立入口，作战项沿用大厅选中的对局模式。
const playMode = () => activeLobbyMode === 'sandbox' ? 'sandbox' : 'clearance';
const fieldTerminal = installFieldTerminal({
  getPlayLabel: () => LOBBY_MODES[playMode()].ctaLabel,
  getContext: () => ({ siteIndex: airHome.getState().siteIndex, playMode: playMode(), rosterSlugs: [...rosterSlugs] }),
  blocked: () => devModalOpen || lobbyDeploying || settingsPanel?.hasLayer?.() || !!document.querySelector('.ui-select.is-open, dialog[open]:not(#terminal)'),
  navigate(route) {
    if (ROUTES.has(route)) setView(route);
    else if (route === '/play') navigateDeployWithShutter(LOBBY_MODES[playMode()].href, playMode());
    else if (route === '/editor') navigateDeployWithShutter(route, 'editor');
    else location.assign(route);
  },
});
let lastRenderedView = '', viewFrame = 0;
const navTabsFlip = enhanceSegmentedFlip(document.getElementById('app-nav-tabs'));
const armoryCatFlip = enhanceSegmentedFlip(document.getElementById('armory-cat-seg'));
const armoryCamFlip = enhanceSegmentedFlip(document.getElementById('armory-cam-seg'));

function setView(route, push = true, unitSlug = '') {
  const target = ROUTES.has(route) ? route : '/';
  const prevView = lastRenderedView;
  currentView = target;
  document.title = "Scavenger · " + ({ "/": "作战大厅", "/armory": "武器库", "/settings": "系统设置" })[target];
  lastRenderedView = target;
  appShell?.classList.toggle('is-lobby', target === '/');
  appShell?.classList.toggle('is-armory', target === '/armory');
  appShell?.classList.toggle('is-settings', target === '/settings');
  if (target !== '/') setDevModalOpen(false);
  if (target !== '/armory') archive.closeQuickSearch();
  if (unitSlug && catalogVehicles.some(v => v.slug === unitSlug)) {
    selectedSlug = unitSlug;
  }
  const targetUrl = (target === '/armory' && (unitSlug || selectedSlug))
    ? `/armory?unit=${encodeURIComponent(unitSlug || selectedSlug)}`
    : target;
  if (push && `${location.pathname}${location.search}` !== targetUrl) {
    history.pushState({ view: target, unit: unitSlug || selectedSlug }, '', targetUrl);
  }
  document.querySelectorAll('#app-nav-tabs .ui-skew-tab').forEach(btn => {
    const active = btn.dataset.route === target;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });
  fieldTerminal.cancel();
  cancelAnimationFrame(viewFrame);
  let enteringEl = null;
  document.querySelectorAll('[data-view]').forEach(el => {
    const isTarget = el.dataset.view === target;
    el.hidden = !isTarget;
    if (isTarget) enteringEl = el;
  });
  playFieldGate(enteringEl, target, Boolean(prevView && prevView !== target));
  const isArmory = target === '/armory';
  const armoryWrap = document.getElementById('armory-canvas-wrap');
  if (target === '/settings') settingsPanel?.open?.({ animate: !fieldPrefs.reduce });
  else settingsPanel?.close?.();
  airHome.activate(target === '/');
  armoryStage.setRouteActive(isArmory);
  if (!isArmory || fieldPrefs.reduce) armoryWrap.classList.toggle('is-armory-ready', isArmory);
  if (isArmory && selectedSlug) selectVehicle(selectedSlug, { syncUrl: Boolean(unitSlug), scroll: true });

  // 路由与输入立即生效。合并下一帧的几何读取，只给最后到达的页面播放入场。
  viewFrame = requestAnimationFrame(() => {
    navTabsFlip?.update();
    if (isArmory) {
      armoryCatFlip?.update();
      armoryCamFlip?.update();
      if (selectedSlug) {
        armoryStage.syncLayout();
        syncArmoryListSelection({ scroll: true });
      }
      armoryWrap.classList.add('is-armory-ready');
    } else if (target === '/') {
      updateLobbyModeInk();
      triggerLobbyIntro();
    }
    if (shellFocusNav?.isActive?.()) shellFocusNav.ensureFocus();
  });
}

/* ====== SCAV-23：/ 大厅、/armory 武器库与 /settings 跨视图手柄导航、展台操控与陀螺仪微视差 ====== */
const VIEW_ORDER = Object.freeze(['/', '/armory', '/settings']);
const ARMORY_CAM_ORDER = Object.freeze(['hero', 'side', 'top']);
const shellFocusNav = createFocusNavigator({
  getRoot: () => document.querySelector('main[data-view]:not([hidden])') || document.body,
  onCancel: () => {
    if (currentView !== '/') setView('/');
  },
});

function syncTopbarGpHints() {
  const st = inputModeCtrl.getState();
  const style = st.style === 'xbox' ? 'xbox' : 'ps5';
  const l1Html = buildGamepadGlyphMarkup('l1', { style, size: 13 });
  const r1Html = buildGamepadGlyphMarkup('r1', { style, size: 13 });
  for (const id of ['nav-gp-l1', 'armory-gp-l1', 'settings-gp-l1']) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = l1Html;
  }
  for (const id of ['nav-gp-r1', 'armory-gp-r1', 'settings-gp-r1']) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = r1Html;
  }
}
inputModeCtrl.subscribe(info => {
  syncTopbarGpHints();
  if (info.mode === 'gamepad') {
    shellFocusNav.setActive(true);
  } else {
    shellFocusNav.setActive(false);
  }
});
syncTopbarGpHints();

let shellLastMousePt = null;
window.addEventListener('pointerdown', () => {
  if (inputModeCtrl.getState().mode === 'gamepad') {
    inputModeCtrl.setDetectedMode('kbm');
  }
}, { passive: true });
window.addEventListener('pointermove', e => {
  if (inputModeCtrl.getState().mode !== 'gamepad') return;
  if (!shellLastMousePt) {
    shellLastMousePt = { x: e.clientX, y: e.clientY };
    return;
  }
  if (Math.hypot(e.clientX - shellLastMousePt.x, e.clientY - shellLastMousePt.y) > 12) {
    shellLastMousePt = null;
    inputModeCtrl.setDetectedMode('kbm');
  }
}, { passive: true });

dualsenseDriver?.onInput?.(inp => {
  if (currentView === '/armory' && inp?.fullReport && inp.gyro && prefs.dualsenseGyroEnabled) {
    armoryStage.applyGyroSample(inp.gyro.yawRate, inp.gyro.pitchRate);
  }
});

const shellGpPrevBtns = new Array(18).fill(false);
let shellGpLastMs = performance.now();
let shellGpNavRepeatAt = 0;
let shellGpNavLastDir = '';
let shellGpR2Prev = false;

function pollMainShellGamepad(now) {
  const dtSec = Math.min(0.05, Math.max(0.001, (now - shellGpLastMs) / 1000));
  shellGpLastMs = now;
  let pads = [];
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      pads = Array.from(navigator.getGamepads() || []);
    }
  } catch {
    pads = [];
  }
  const pad = pads.find(p => p && p.connected) || null;
  if (pad) {
    const axes = pad.axes || [];
    const btns = pad.buttons || [];
    const readBtn = idx => Boolean(btns[idx]?.pressed || (Number(btns[idx]?.value) || 0) >= 0.5);
    const readVal = idx => {
      const v = Number(btns[idx]?.value);
      return Number.isFinite(v) ? v : (btns[idx]?.pressed ? 1 : 0);
    };
    const active = Math.hypot(axes[0] || 0, axes[1] || 0) > 0.14
      || Math.hypot(axes[2] || 0, axes[3] || 0) > 0.14
      || btns.some(b => b && (b.pressed || (Number(b.value) || 0) > 0.18));
    if (active) {
      const style = /xbox|xinput|045e/i.test(String(pad.id || '')) ? 'xbox' : 'ps5';
      inputModeCtrl.setDetectedMode('gamepad', style);
    }

    if (inputModeCtrl.getState().mode === 'gamepad') {
      if (!shellFocusNav.isActive()) shellFocusNav.setActive(true);
      const st = inputModeCtrl.getState();
      const swapped = st.style === 'ps5' && Boolean(prefs.psConfirmSwap);
      const confirmIdx = swapped ? 1 : 0;
      const cancelIdx = swapped ? 0 : 1;

      const justPressed = idx => readBtn(idx) && !shellGpPrevBtns[idx];
      if (fieldTerminal.handlePad(justPressed, confirmIdx, cancelIdx, axes)
          || (currentView === '/settings' && settingsPanel?.handlePad(pad, justPressed, confirmIdx, cancelIdx))) {
        for (let i = 0; i < 18; i += 1) shellGpPrevBtns[i] = readBtn(i);
        requestAnimationFrame(pollMainShellGamepad);
        return;
      }
      // L1 / R1 顶栏三视图顺畅切换
      if (justPressed(4)) {
        const curIdx = Math.max(0, VIEW_ORDER.indexOf(currentView));
        setView(VIEW_ORDER[(curIdx - 1 + VIEW_ORDER.length) % VIEW_ORDER.length]);
      } else if (justPressed(5)) {
        const curIdx = Math.max(0, VIEW_ORDER.indexOf(currentView));
        setView(VIEW_ORDER[(curIdx + 1) % VIEW_ORDER.length]);
      }

      // D-pad / LS 二维焦点移动（全区零死角）
      const lx = Number(axes[0]) || 0;
      const ly = Number(axes[1]) || 0;
      let dir = '';
      if (readBtn(12) || (ly < -0.45 && Math.abs(ly) >= Math.abs(lx))) dir = 'up';
      else if (readBtn(13) || (ly > 0.45 && Math.abs(ly) >= Math.abs(lx))) dir = 'down';
      else if (readBtn(14) || (lx < -0.45 && Math.abs(lx) > Math.abs(ly))) dir = 'left';
      else if (readBtn(15) || (lx > 0.45 && Math.abs(lx) > Math.abs(ly))) dir = 'right';
      if (dir) {
        if (dir !== shellGpNavLastDir || now >= shellGpNavRepeatAt) {
          shellFocusNav.move(dir);
          shellGpNavRepeatAt = now + (dir !== shellGpNavLastDir ? 260 : 120);
          shellGpNavLastDir = dir;
        }
      } else {
        shellGpNavLastDir = '';
      }

      if (justPressed(confirmIdx)) {
        shellFocusNav.confirm();
      } else if (justPressed(cancelIdx)) {
        shellFocusNav.cancel();
      }

      // /armory 3D 展台专属操控：RS 360° 环视缩放、R2 37车机械演示（一体机Toast降级）、△ 编队、□ 视角
      if (currentView === '/armory') {
        const rx = Math.abs(axes[2] || 0) > 0.14 ? (axes[2] || 0) : 0;
        const ry = Math.abs(axes[3] || 0) > 0.14 ? (axes[3] || 0) : 0;
        if (rx !== 0 || ry !== 0) {
          armoryStage.orbitAnalog(rx, 0, ry, dtSec);
        }
        const r2Down = readVal(7) >= 0.55;
        if (r2Down && !shellGpR2Prev) {
          armoryStage.toggleDemoWithFeedback();
        }
        shellGpR2Prev = r2Down;
        if (justPressed(3)) {
          document.getElementById('armory-toggle-roster')?.click();
        }
        if (justPressed(2)) {
          const curCam = armoryStage.getState().camView || 'hero';
          const nextCam = ARMORY_CAM_ORDER[(ARMORY_CAM_ORDER.indexOf(curCam) + 1) % ARMORY_CAM_ORDER.length];
          armoryStage.setCameraView(nextCam);
        }
      } else {
        shellGpR2Prev = readVal(7) >= 0.55;
      }
    }
    for (let i = 0; i < 18; i += 1) shellGpPrevBtns[i] = readBtn(i);
  }
  requestAnimationFrame(pollMainShellGamepad);
}
requestAnimationFrame(pollMainShellGamepad);

/* ====== 事件绑定与 LIFO ESC 栈 ====== */
document.getElementById('app-nav-tabs')?.addEventListener('click', e => {
  const btn = e.target.closest('[data-route]');
  if (!btn) return;
  playUiSfx('confirm', { resume: true });
  setView(btn.dataset.route);
});

document.addEventListener('click', e => {
  const gotoBtn = e.target.closest('[data-goto]');
  if (gotoBtn) {
    if (gotoBtn.tagName === 'A') e.preventDefault();
    playUiSfx('confirm', { resume: true });
    setView(gotoBtn.dataset.goto);
  }
});

window.addEventListener('popstate', () => {
  const unitParam = new URLSearchParams(location.search).get('unit') || '';
  setView(location.pathname, false, unitParam);
});

document.getElementById('armory-cat-seg')?.addEventListener('click', e => {
  const btn = e.target.closest('[data-cat]');
  if (!btn) return;
  applyArmoryFilter({ cat: btn.dataset.cat, subKind: 'all', autoSelect: false });
});

document.getElementById('armory-subkind-bar')?.addEventListener('click', e => {
  const btn = e.target.closest('[data-subkind]');
  if (!btn) return;
  playUiSfx('toggle', { resume: true });
  applyArmoryFilter({ subKind: btn.dataset.subkind || 'all', autoSelect: false });
});

document.getElementById('armory-roster-only-btn')?.addEventListener('click', e => {
  rosterOnly = !rosterOnly;
  const btn = e.currentTarget;
  btn.classList.toggle('is-active', rosterOnly);
  btn.setAttribute('aria-pressed', rosterOnly ? 'true' : 'false');
  playUiSfx('toggle', { resume: true });
  renderArmoryList();
});

document.getElementById('armory-search')?.addEventListener('input', e => {
  filterQuery = e.target.value || '';
  renderArmoryList();
});

document.getElementById('armory-reset-filter')?.addEventListener('click', () => {
  applyArmoryFilter({ reset: true, autoSelect: false });
  document.getElementById('armory-search')?.focus({ preventScroll: true });
});

document.getElementById('armory-sort-select')?.addEventListener('ui-select-change', e => {
  sortMode = e.detail.value || 'index';
  renderArmoryList();
});

document.getElementById('armory-toggle-roster')?.addEventListener('click', () => {
  toggleSlugInRoster(selectedSlug);
});

document.getElementById('armory-clear-roster')?.addEventListener('click', () => {
  rosterSlugs = [...DEFAULT_ROSTER_SLUGS];
  playUiSfx('toggle', { resume: true });
  refreshArmoryRosterUi();
  toastCtrl.push('已恢复默认出击编队', 'M1A2 · AH-64D · A-10', 'ground');
});

settingsPanel = mountSystemSettingsPanel(document.getElementById('view-settings'), {
  mode: 'shell',
  idPrefix: 'set',
  backLabel: '返回大厅',
  backTitle: '返回作战大厅',
  backGoto: '/',
  headerNavHtml: '<button type="button" class="ui-field-trigger" aria-haspopup="dialog" aria-keyshortcuts="T N" title="打开导航转盘 (T) · 长按快速导航 (N)"><span aria-hidden="true"></span>导航<kbd>T</kbd></button>',
  blocked: () => fieldTerminal.isOpen() || devModalOpen,
  escStack,
  sizeCtrl,
  motionCtrl,
  glassCtrl,
  dualsenseDriver,
  isActive: () => currentView === '/settings',
  notify: (title, detail = '', tone = 'select') => toastCtrl.push(title, detail, tone),
  onPrefsApplied: (_, nextPrefs) => {
    prefs = { ...nextPrefs };
    syncPrefBadges();
  },
});

syncTopbarGpHints();

window.addEventListener('scv-ui-prefs-change', e => {
  prefs = e?.detail ? { ...prefs, ...e.detail } : loadUiPrefs();
  syncPrefBadges();
});
window.addEventListener('storage', e => {
  if (!e || e.key === null || e.key === 'scavenger.ui.prefs.v2') {
    prefs = loadUiPrefs();
    syncPrefBadges();
  }
});

const devModalBackdrop = document.getElementById('lobby-dev-modal-backdrop');
// 仅在页面不可见或模态遮挡时停帧，不切换路由，不中断正在加载的展件。
function syncSceneVisibility() {
  const covered = document.hidden || !!document.querySelector('dialog[open]') || devModalBackdrop?.hidden === false;
  airHome.setCovered(covered);
  armoryStage.setCovered(covered);
}
const sceneOverlays = new MutationObserver(syncSceneVisibility);
sceneOverlays.observe(document.body, {subtree:true, attributes:true, attributeFilter:['open']});
if (devModalBackdrop) sceneOverlays.observe(devModalBackdrop, {attributes:true, attributeFilter:['hidden']});
document.addEventListener('visibilitychange', syncSceneVisibility);
syncSceneVisibility();
const devModalPanel = document.getElementById('lobby-dev-workbench');
const devOpenBtn = document.getElementById('lobby-dev-open');
const devCloseBtn = document.getElementById('lobby-dev-close');
let devModalOpen = false;

function setDevModalOpen(open) {
  devModalOpen = Boolean(open);
  if (devModalBackdrop) toggleOverlayMotion(devModalBackdrop, devModalPanel, devModalOpen);
  if (devOpenBtn) devOpenBtn.setAttribute('aria-expanded', String(devModalOpen));
}

const lobbyStageRoot = document.getElementById('lobby-stage-root');
const lobbyModeStrip = document.getElementById('lobby-mode-strip');
const lobbyBrandSubEl = document.getElementById('lobby-brand-sub');
const lobbyShutter = document.getElementById('lobby-shutter-overlay');
const lobbyShutterTitle = document.getElementById('lobby-shutter-title');
let lobbyIntroPlayed = false;
let lobbyDeploying = false;
// 从浏览器前进后退缓存回到大厅时，解除离场时闭合的快门。
window.addEventListener('pageshow', event => {
  if (!event.persisted || !lobbyDeploying) return;
  lobbyDeploying = false;
  lobbyStageRoot?.classList.remove('is-deploying');
  lobbyShutter?.classList.remove('is-closed');
  airHome.activate(currentView === '/');
});

const lobbyModeFlipCtrl = attachFlipIndicator(lobbyModeStrip, {
  inkSelector: '#lobby-mode-ink-pill',
  itemSelector: '.lobby-mode-pill',
  activeSelector: '.is-active',
});
function updateLobbyModeInk() {
  lobbyModeFlipCtrl?.update();
}

function triggerLobbyIntro() {
  if (lobbyIntroPlayed || !lobbyStageRoot) return;
  lobbyIntroPlayed = true;
  if (fieldPrefs.reduce) return;
  revealFieldTitle(lobbyStageRoot.querySelector('.lobby-brand-name'), document.getElementById('btn-deploy-main'));
  const text = lobbyBrandSubEl.textContent;
  const stop = scrambleText(lobbyBrandSubEl, text, 540);
  const off = watchFieldMotion(() => {
    stop();
    lobbyBrandSubEl.textContent = text;
    off();
  });
  setTimeout(off, 600);
}

function navigateDeployWithShutter(href, modeKey) {
  if (lobbyDeploying) return;
  try {
    sessionStorage.setItem('scv.boot.handoff', JSON.stringify({
      mode: String(modeKey || 'clearance'),
      at: Date.now(),
    }));
  } catch {}
  if (fieldPrefs.reduce || !lobbyShutter) {
    location.href = href;
    return;
  }
  lobbyDeploying = true;
  if (currentView === '/') {
    lobbyStageRoot?.classList.add('is-deploying');
  }
  if (lobbyShutterTitle) {
    lobbyShutterTitle.textContent = `正在进入${LOBBY_MODES[modeKey]?.title || '战场'}`;
  }
  setTimeout(() => {
    lobbyShutter.classList.add('is-closed');
  }, currentView === '/' ? 80 : 20);
  setTimeout(() => {
    location.href = href;
  }, currentView === '/' ? 320 : 260);
}


const deployMainBtn = document.getElementById('btn-deploy-main');
deployMainBtn?.addEventListener('click', e => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  playUiSfx('confirm', { resume: true });
  const spec = LOBBY_MODES[activeLobbyMode] || LOBBY_MODES.clearance;
  navigateDeployWithShutter(spec.href, activeLobbyMode);
});

document.querySelectorAll('#lobby-sweep-menu a.lobby-nav-row[href="/editor"]').forEach(linkEl => {
  linkEl.addEventListener('click', e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    playUiSfx('confirm', { resume: true });
    navigateDeployWithShutter(linkEl.getAttribute('href') || '/editor', 'editor');
  });
});

document.querySelectorAll('.armory-deploy-btn, .app-top-actions a[href="/play"]').forEach(linkEl => {
  linkEl.addEventListener('click', e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    playUiSfx('confirm', { resume: true });
    navigateDeployWithShutter(linkEl.getAttribute('href') || '/play', currentView === '/armory' ? 'armory-squad' : 'airbase');
  });
});

window.addEventListener('resize', () => {
  if (currentView === '/') updateLobbyModeInk();
});

function setLobbyMode(modeKey, { animate = false } = {}) {
  const key = Object.prototype.hasOwnProperty.call(LOBBY_MODES, modeKey) ? modeKey : 'clearance';
  activeLobbyMode = key;
  const spec = LOBBY_MODES[key];
  document.querySelectorAll('#lobby-mode-strip .lobby-mode-pill').forEach(btn => {
    const active = btn.dataset.mode === key;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  updateLobbyModeInk();
  const ctaLink = document.getElementById('btn-deploy-main');
  const ctaLbl = document.getElementById('btn-deploy-main-label');
  if (ctaLink) {
    ctaLink.setAttribute('href', spec.href);
    ctaLink.title = spec.desc;
  }
  if (ctaLbl) ctaLbl.textContent = spec.ctaLabel;
  if (animate) airHome.pulse();
}

document.getElementById('lobby-mode-strip')?.addEventListener('click', e => {
  const btn = e.target.closest('[data-mode]');
  if (!btn) return;
  playUiSfx('toggle', { resume: true });
  setLobbyMode(btn.dataset.mode, { animate: true });
});
setLobbyMode(activeLobbyMode, { animate: false });

devOpenBtn?.addEventListener('click', () => {
  playUiSfx('toggle', { resume: true });
  setDevModalOpen(true);
});
devCloseBtn?.addEventListener('click', () => {
  playUiSfx('back', { resume: true });
  setDevModalOpen(false);
});
devModalBackdrop?.addEventListener('click', e => {
  if (e.target === devModalBackdrop) {
    playUiSfx('back', { resume: true });
    setDevModalOpen(false);
  }
});

escStack.register('sub-view-to-lobby', () => currentView === '/armory', () => {
  playUiSfx('back', { resume: true });
  setView('/');
});
archive.bindEsc(escStack);
escStack.register('armory-catalog', () => currentView === '/armory' && !catalogCollapsed, () => setCatalogCollapsed(true));
escStack.register('lobby-dev-modal', () => devModalOpen, () => {
  playUiSfx('back', { resume: true });
  setDevModalOpen(false);
});

window.addEventListener('keydown', e => {
  if (fieldTerminal.isOpen() || e.defaultPrevented) return;
  escStack.handleKeydown(e);
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = document.activeElement?.tagName;
  if (currentView === '/armory' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
    const low = e.key.toLowerCase();
    if (e.key === '/') {
      e.preventDefault();
      playUiSfx('toggle', { resume: true });
      archive.openQuickSearch();
      return;
    }
    if (low === 'h') {
      playUiSfx('toggle', { resume: true });
      setCatalogCollapsed(!catalogCollapsed);
      return;
    }
    if (low === 'l') {
      playUiSfx('toggle', { resume: true });
      const curMode = armoryStage.getState().lightingMode;
      armoryStage.setLightingMode(curMode === 'armory' ? 'sandbox' : 'armory');
      return;
    }
    const camKeys = { '1': 'hero', '2': 'side', '3': 'top' };
    if (camKeys[e.key]) {
      playUiSfx('confirm', { resume: true });
      armoryStage.setCameraView(camKeys[e.key]);
      armoryCamFlip?.update();
      return;
    }
    if (e.key === 'Enter' && (!tag || tag === 'BODY' || tag === 'HTML')) {
      playUiSfx('confirm', { resume: true });
      navigateDeployWithShutter('/play', 'armory-squad');
      return;
    }
  }
  if (e.key === 'Enter' && currentView === '/' && !devModalOpen && !airHome.getState().overview && !airHome.getState().clean) {
    if (!tag || tag === 'BODY' || tag === 'HTML') {
      playUiSfx('confirm', { resume: true });
      const spec = LOBBY_MODES[activeLobbyMode] || LOBBY_MODES.clearance;
      navigateDeployWithShutter(spec.href, activeLobbyMode);
    }
  }
});

/* ====== 初始化加载底层简报与 129 车清单 ====== */
async function boot() {
  ensurePortraitAtlasLoaded();
  syncPrefBadges();
  dualsenseDriver?.tryReconnect?.().catch(() => {}).finally(() => settingsPanel?.refreshDiagnostics?.());
  settingsPanel?.refreshDiagnostics?.();
  const healthBadge = document.getElementById('app-health-badge');
  const shaBadge = document.getElementById('brief-sha-badge');
  try {
    const h = await (await fetch('/healthz', { cache: 'no-store' })).json();
    if (healthBadge) healthBadge.textContent = `单端口 ${h.port} 在线 · ${h.ui_spec_version || 'V2.2'}`;
    if (shaBadge) shaBadge.textContent = `SHA ${String(h.source_sha256 || '').slice(0, 10)}`;
  } catch {
    if (healthBadge) healthBadge.textContent = '离线模式';
  }

  try {
    const [b0, specialUnits] = await Promise.all([
      (await fetch('/v0/基线凭证.json', { cache: 'no-store' })).json(),
      loadSpecialUnitsCatalog(),
    ]);
    const baseList = Array.isArray(b0.vehicles)
      ? b0.vehicles.map(v => ({ ...v, name: resolveVehicleDisplayName(v) }))
      : [];
    catalogVehicles = [...baseList, ...specialUnits];
    rebuildVehicleMetaCache(catalogVehicles);
    const kpi = document.getElementById('kpi-veh-total');
    if (kpi) kpi.textContent = `${catalogVehicles.length} 型`;
    const armoryTab = document.querySelector('.armory-float-tab.is-active');
    if (armoryTab && catalogVehicles.length > 0) {
      armoryTab.textContent = `武器库 · ${catalogVehicles.length} 型`;
    }
  } catch {
    catalogVehicles = [];
    vehicleMetaBySlug.clear();
  }
  const initUnitParam = new URLSearchParams(location.search).get('unit') || '';
  if (initUnitParam && catalogVehicles.some(v => v.slug === initUnitParam)) {
    selectedSlug = initUnitParam;
  }
  setCatalogCollapsed(true);
  renderRosterViews();
  renderSubKindBar();
  renderArmoryList();
  const initRec = catalogVehicles.find(v => v.slug === selectedSlug) || catalogVehicles[0];
  if (initRec) renderDossier(initRec);
  setView(currentView, false, initUnitParam);
}

await boot();

window.__SCV_APP__ = Object.freeze({
  ready: true,
  getView: () => currentView,
  setView: v => setView(v),
  getLobbyMode: () => activeLobbyMode,
  setLobbyMode,
  getAirHomeState: airHome.getState,
  seekAirCrew: airHome.seekCrew,
  isDevModalOpen: () => devModalOpen,
  setDevModalOpen,
  getArmoryState: () => ({
    total: catalogVehicles.length,
    filtered: getFilteredVehicles().length,
    filterCat,
    filterSubKind,
    quickSearchOpen: archive.isQuickSearchOpen(),
    selectedSlug,
    rosterSlugs: [...rosterSlugs],
    catalogCollapsed,
    stage: armoryStage.getState(),
  }),
  selectVehicle,
  setArmoryLightingMode: mode => armoryStage.setLightingMode(mode),
  setArmoryCameraView: (view, opts) => armoryStage.setCameraView(view, opts),
  setArmoryDemoEnabled: on => armoryStage.setDemoEnabled(on),
  setArmoryTiltDeg: deg => armoryStage.setTiltDeg(deg),
  setArmoryLiveryMode: mode => armoryStage.setLiveryMode(mode),
  setArmoryCatalogCollapsed: collapsed => setCatalogCollapsed(collapsed),
  resetArmoryCamera: () => armoryStage.resetCamera(),
  getPrefs: () => ({ ...prefs }),
  getSettingsCategory: () => settingsPanel?.getCategory?.() || 'video',
  setSettingsCategory: cat => settingsPanel?.switchCategory?.(cat, { silent: true }),
  getUiSizeLabel: () => UI_SIZE_LABELS[sizeCtrl.getSize()] || sizeCtrl.getSize(),
  getGamepadDiagnostics: () => settingsPanel?.getDiagnosticsSnapshot?.() || {},
  refreshGamepadDiagnostics: () => settingsPanel?.refreshDiagnostics?.() || {},
  getDualSenseDriver: () => dualsenseDriver,
  getInputModeState: () => ({ ...inputModeCtrl.getState() }),
  getArmoryCameraSpherical: () => armoryStage.getCameraSpherical(),
  getGamepadShellState: () => ({
    ...inputModeCtrl.getState(),
    focusActive: shellFocusNav.isActive(),
    focusedId: shellFocusNav.getFocused()?.id || null,
    focusedTag: shellFocusNav.getFocused()?.tagName || null,
    armoryHasMovableParts: armoryStage.hasMovableParts(),
  }),
});

// [SCAV-40 dev-panel mount] 全站 8800 通用零开销开发者测试面板引导入口（F8 / Ctrl+` / ?dev=1）
const shellPanel = mountDevPanelEntry({
  getRoute: () => (currentView === '/armory' ? 'armory' : (currentView === '/settings' ? 'settings' : 'lobby')),
  routeKind: 'shell',
  escStack,
  topbarHost: document.querySelector('.app-top-actions'),
});
shellPanel.registerTab(airHomeDevTab(airHome));
shellPanel.registerTab(archiveDevTab(window.__SCV_APP__));
