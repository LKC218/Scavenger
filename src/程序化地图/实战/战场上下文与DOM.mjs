// 实战共享 DOM 上下文、静态配置表与公共 UI 组件初始化（SCAV-119 拆解自 预览入口.html）
import * as THREE from 'three';
import {
  createEscStack,
  createUiGlassController,
  createUiMotionController,
  createUiSizeController,
  loadUiPrefs,
  createHeavyCardAnimator,
} from '/ui/交互控件.mjs';
import { TacticalMinimapEngine } from '/src/程序化地图/战术小地图.mjs';
import { createLivePipCameraController } from '/src/程序化地图/实时实况镜头.mjs';
export function initUiContextAndWidgets(rt) {
  const {
    b1Manifest,
    host,
    savedPrefs,
    state,
  } = rt;
  const pushHudToast = (...args) => rt.fn.pushHudToast(...args);
  const renderCardDeck = (...args) => rt.fn.renderCardDeck(...args);
  const syncDeckGeometryAndWidth = (...args) => rt.fn.syncDeckGeometryAndWidth(...args);

  rt.v.activePrefs = { ...savedPrefs };

  const motionCtrl = createUiMotionController(document.documentElement, {
    defaultLevel: savedPrefs.motionLevel || 'spring',
    segContainer: null,
    onChange: () => {
      rt.v.activePrefs = loadUiPrefs();
    },
  });
  const glassCtrl = createUiGlassController(document.documentElement, {
    defaultMode: savedPrefs.hudGlassMode || 'glass',
    segContainer: null,
    onChange: () => {
      rt.v.activePrefs = loadUiPrefs();
    },
  });
  const hudGridEl = document.getElementById('hud-grid');
  const toastStackEl = document.getElementById('hud-toast-stack');
  const bottomHelpEl = document.getElementById('bottom-help');
  const deployRailEl = document.getElementById('hud-deploy-rail');
  const deployDrawerEl = document.getElementById('deploy-drawer');
  const deployPickBannerEl = document.getElementById('deploy-pick-banner');
  const TIER_SHORT_LABELS = Object.freeze({
    c17: 'C-17',
    c130: 'C-130',
    v22: 'V-22',
    ch53: 'CH-53',
    ch47: 'CH-47',
  });
  const heavyCardAnim = createHeavyCardAnimator({
    getDeckShellEl: () => document.getElementById('hud-card-deck'),
    getDeckStripEl: () => document.getElementById('hud-cards-grid'),
    isSfxEnabled: () => Boolean(rt.v.activePrefs?.sfxEnabled),
  });
  const pauseOverlayEl = document.getElementById('pause-overlay');
  const mmCanvas = document.getElementById('hud-minimap-canvas');
  const pipCanvas = document.getElementById('hud-pip-canvas');
  const pipCamCtrl = createLivePipCameraController({
    THREE,
    width: 224,
    height: 176,
    targetFps: 30,
    far: 240,
    backgroundHex: 0x161d28,
  });
  const minimapDomRefs = {
    compassSvg: document.getElementById('mm-compass-svg'),
    compassBtn: document.getElementById('btn-mm-north'),
    hoverCoordEl: document.getElementById('hud-mm-hover-coord'),
    modeLbl: document.getElementById('mm-mode-lbl'),
    hintEl: document.getElementById('hud-mm-hint'),
    hzEl: document.getElementById('mm-hz-lbl'),
  };
  const minimapEngine = new TacticalMinimapEngine({
    bounds: b1Manifest.bounds,
    offscreenSize: 512,
    themeMode: state.minimapThemeMode,
  });
  const escStack = createEscStack();
  const sizeCtrl = createUiSizeController(host, {
    defaultSize: savedPrefs.uiSize || 'lg',
    segContainer: document.getElementById('hud-size-seg'),
    onChange: ({size, label}) => {
      const pv = document.getElementById('pause-size-val');
      if (pv) pv.textContent = label;
      requestAnimationFrame(() => {
        renderCardDeck({ metricsOnly: false });
        const curCnt = (state.deckExpanded && state.deckExpandView === 'single')
          ? rt.v.lastDeckSingleUnits.length
          : rt.v.lastDeckGroups.length;
        syncDeckGeometryAndWidth(curCnt);
      });
      pushHudToast(`界面物理尺码：${label}`, `原生 CSS [${size}] 生效，零缩放模糊`);
    },
  });
  const deployFilterState = { cat: 'deck', query: '' };
  const DEPLOY_ROLE_TAG_MAP = Object.freeze({
    mbt: '坦克',
    tank: '坦克',
    ifv: '战车',
    recon: '侦察',
    arty: '炮兵',
    aa: '防空',
    atgm: '反装甲',
    supply: '补给',
    attack_heli: '武装直升机',
    heli: '直升机',
    trans_heli: '运输直升机',
    cas: '对地支援',
    fighter: '战机',
    plane: '固定翼',
    uav: '无人机',
  });
  const deployInspectPaneEl = document.getElementById('deploy-inspect-pane');
  const deployPerfDiag = {
    deployListRebuildCount: 0,
    deployQuotaPatchCount: 0,
    deployTableMain3dRendered: 0,
    deployTableMain3dSkipped: 0,
    deployTableMotionFrozenFrames: 0,
    deployTablePipSkipped: 0,
    deployTableMinimapSkipped: 0,
    normalModeMain3dRendered: 0,
    lastDealLandingMetrics: null,
    dealLandingHistory: [],
    lastFlipEntrance: null,
    lastInspectMotion: null,
  };
  const inFlightDealByCat = new Map();
  const pendingNewDealSlugs = [];
  const ROE_CN_SHORT = Object.freeze({
    free: '自由开火',
    return: '仅还击',
    hold: '停火隐蔽',
    manual: '纯手操',
  });
  const roeBox = document.getElementById('hud-roe-select');
  const topAudioBtn = document.getElementById('btn-top-audio');

  rt.DEPLOY_ROLE_TAG_MAP = DEPLOY_ROLE_TAG_MAP;
  rt.ROE_CN_SHORT = ROE_CN_SHORT;
  rt.TIER_SHORT_LABELS = TIER_SHORT_LABELS;
  rt.bottomHelpEl = bottomHelpEl;
  rt.deployDrawerEl = deployDrawerEl;
  rt.deployFilterState = deployFilterState;
  rt.deployInspectPaneEl = deployInspectPaneEl;
  rt.deployPerfDiag = deployPerfDiag;
  rt.deployPickBannerEl = deployPickBannerEl;
  rt.deployRailEl = deployRailEl;
  rt.escStack = escStack;
  rt.glassCtrl = glassCtrl;
  rt.heavyCardAnim = heavyCardAnim;
  rt.hudGridEl = hudGridEl;
  rt.inFlightDealByCat = inFlightDealByCat;
  rt.minimapDomRefs = minimapDomRefs;
  rt.minimapEngine = minimapEngine;
  rt.mmCanvas = mmCanvas;
  rt.motionCtrl = motionCtrl;
  rt.pauseOverlayEl = pauseOverlayEl;
  rt.pendingNewDealSlugs = pendingNewDealSlugs;
  rt.pipCamCtrl = pipCamCtrl;
  rt.pipCanvas = pipCanvas;
  rt.roeBox = roeBox;
  rt.sizeCtrl = sizeCtrl;
  rt.toastStackEl = toastStackEl;
  rt.topAudioBtn = topAudioBtn;
}
