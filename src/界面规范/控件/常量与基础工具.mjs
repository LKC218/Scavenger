/**
 * 全局共享 UI 常量、基础工具函数与共享 AudioContext 单例。
 */

export const UI_SIZE_LABELS = Object.freeze({
  compact: '紧凑 680p',
  lg: '标准大号',
  xl: '超大高分',
});

export const UI_MOTION_LABELS = Object.freeze({
  spring: '物理弹力 (默认)',
  esports: '电竞极速',
  reduced: '极简无障碍',
});

export const UI_GLASS_LABELS = Object.freeze({
  glass: 'L1 轻烟炭毛玻璃',
  solid: '极速实底',
});

const VALID_GLASS_MODES = new Set(['glass', 'solid']);

export const UI_MOTION_SPEC = Object.freeze({
  id: 'kinetic-spring-v2.3',
  scheme: 'spring',
  label: 'M2 物理弹力流体（Kinetic Spring）',
  durationsMs: Object.freeze({
    instant: 90,
    micro: 150,
    standard: 290,
    panel: 420,
    exit: 185,
    cinematic: 580,
  }),
  easings: Object.freeze({
    enter: 'cubic-bezier(0.22, 1.28, 0.36, 1)',
    exit: 'cubic-bezier(0.42, 0, 0.72, 1)',
    flip: 'cubic-bezier(0.32, 1.32, 0.44, 1)',
    mech: 'cubic-bezier(0.24, 1.18, 0.38, 1)',
    inOut: 'cubic-bezier(0.65, 0, 0.35, 1)',
  }),
  offsetsPx: Object.freeze({
    hoverLift: -4,
    pressY: 2,
    navShift: 6,
    modalOffset: 28,
    menuOffset: -12,
  }),
  tiers: Object.freeze({
    expressive: '主菜单、武器库与发牌桌等低频表达面，启用完整弹力微过冲与 FLIP 过渡',
    standard: '弹窗、抽屉、下拉、Toast 与开关等常规控件，入场弹力 + 离场 65% 快撤',
    productive: '9km 实战高频操作 HUD（兵牌/命令格/轮盘），走 instant/micro 零阻滞响应',
  }),
});

const VALID_SIZES = new Set(['compact', 'lg', 'xl']);
const VALID_MOTION_LEVELS = new Set(['spring', 'esports', 'reduced']);

export { VALID_GLASS_MODES, VALID_SIZES, VALID_MOTION_LEVELS };

export const VALID_ASPECT_MODES = new Set(['full', '16:9', '21:9']);
export const VALID_DOF_MODES = new Set(['off', 'soft', 'standard']);
export const VALID_MINIMAP_THEME_MODES = new Set(['auto', 'military_glow', 'phosphor_radar']);
export const VALID_INPUT_PROMPT_MODES = new Set(['auto', 'kbm', 'ps5', 'xbox']);

/** 角度转弧度。 */
export function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

/** 转义 XML/HTML 文本中的特殊字符。 */
export function escapeXmlText(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const escapeCtxHtml = escapeXmlText;

/** 判断当前宿主或系统是否处于极简无障碍降动效模式。 */
export function isUiMotionReduced(el = null) {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return true;
  }
  const node = el?.closest?.('[data-ui-motion]') || document.documentElement;
  return node?.dataset?.uiMotion === 'reduced';
}

let sharedAudioCtx = null;

/** 获取并按需唤醒界面共享 Web Audio 上下文（单例）。 */
export function getSharedUiAudioCtx({ resume = false } = {}) {
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
  if (sharedAudioCtx.state === 'suspended' && resume) {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}
