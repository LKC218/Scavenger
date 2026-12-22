/**
 * Scavenger 全局共享交互控件库 (Code SSOT V3.0 · 聚合门面)
 * 按职责域拆分为 src/界面规范/控件/ 下 8 个零循环依赖子模块，本文件保持全站 54 个既有导出 100% 兼容。
 */

export {
  UI_SIZE_LABELS,
  UI_MOTION_LABELS,
  UI_GLASS_LABELS,
  UI_MOTION_SPEC,
} from './控件/常量与基础工具.mjs';

export {
  createEscStack,
  bindUiSelect,
  setSheetFilter,
  bindAllUiSelects,
  createUiSizeController,
  UI_PREF_STORAGE_KEY,
  DEFAULT_UI_PREFS,
  loadUiPrefs,
  saveUiPrefs,
  createToastManager,
  playUiSfx,
} from './控件/基础控件与偏好.mjs';

export {
  syncCmdPagerIndicator,
  runCmdPageTransition,
  TACTICAL_WHEEL_CONFIG,
  resolveWheelSectorFromVector,
  clampWheelVisualCenter,
  canCommitWheelSlot,
  buildWheelAnnularSectorPath,
  buildWheelArcPath,
  renderTacticalWheel,
  renderTacticalWheelRay,
} from './控件/命令页签与轮盘.mjs';

export {
  renderVehicleDetailCard,
  renderVehicleHoverCard,
  attachDeckHoverCardController,
} from './控件/载具详情与悬停卡.mjs';

export {
  applyInputKeycaps,
  createInputModeController,
  createFocusNavigator,
  resolveGamepadContextHints,
  renderGamepadContextBar,
} from './控件/输入模式与焦点导航.mjs';

export {
  animatePanelHeight,
  CARD_WEIGHT_PROFILES,
  resolveCardWeightProfile,
  createHeavyCardAnimator,
  wrapCardForDeployFlipEntrance,
  runDeployCardsFlipEntrance,
  animateDeployGridFlip,
  runDeployInspectPaneMotion,
} from './控件/重型卡片与部署动效.mjs';

export {
  createUiMotionController,
  createUiGlassController,
  toggleOverlayMotion,
  enhanceSegmentedFlip,
  attachFlipIndicator,
  attachPointerSpotlight,
  animateNumberDelta,
  scrambleText,
} from './控件/弹力流体动效原语.mjs';

export {
  getPortraitAtlasState,
  getPosterAtlasState,
  resolveVehicleSpriteStyle,
  ensurePortraitAtlasLoaded,
  applyVehicleSpriteSlot,
  createVehiclePortraitEl,
} from './控件/立绘与海报图集.mjs';
