/**
 * 面板高度过渡插值、重型兵牌物理动效、发牌桌翻转入场、单次 FLIP 让位与详情侧栏动效。
 */

import { escapeCtxHtml, getSharedUiAudioCtx } from './常量与基础工具.mjs';
import { loadUiPrefs } from './基础控件与偏好.mjs';
import { createVehiclePortraitEl } from './立绘与海报图集.mjs';

const PANEL_HEIGHT_ANIM_TIMERS = new WeakMap();

/**
 * 面板平滑高度收缩与展开插值器（支持分类切换、搜索筛选、演训管理折叠与抽屉开关零硬切）。
 * 可随时打断，严格遵守 prefers-reduced-motion，并在收起完成时自动同步 panelEl.hidden = true。
 */
export function animatePanelHeight(
  panelEl,
  mutateFn,
  { collapsed = false, durationMs = 230, onDone = null } = {},
) {
  if (!panelEl) {
    mutateFn?.();
    onDone?.();
    return;
  }

  const prevTid = PANEL_HEIGHT_ANIM_TIMERS.get(panelEl);
  if (prevTid) {
    window.clearTimeout(prevTid);
    PANEL_HEIGHT_ANIM_TIMERS.delete(panelEl);
  }

  const reducedMotion = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const wasHidden = panelEl.hidden;
  const wasCollapsed = wasHidden || panelEl.classList.contains('is-collapsed');
  const fromH = wasHidden ? 0 : Math.round(panelEl.getBoundingClientRect().height * 10) / 10;

  if (reducedMotion) {
    panelEl.style.transition = '';
    panelEl.style.paddingTop = '';
    panelEl.style.paddingBottom = '';
    panelEl.style.opacity = '';
    mutateFn?.();
    if (collapsed) {
      panelEl.classList.add('is-collapsed');
      panelEl.style.height = '0px';
      panelEl.hidden = true;
    } else {
      panelEl.hidden = false;
      panelEl.classList.remove('is-collapsed');
      panelEl.style.height = '';
    }
    onDone?.();
    return;
  }

  panelEl.style.transition = 'none';

  if (collapsed) {
    mutateFn?.();
    if (wasHidden || fromH < 1) {
      panelEl.classList.add('is-collapsed');
      panelEl.style.height = '0px';
      panelEl.style.paddingTop = '';
      panelEl.style.paddingBottom = '';
      panelEl.style.transition = '';
      panelEl.hidden = true;
      onDone?.();
      return;
    }
    panelEl.hidden = false;
    panelEl.style.height = `${fromH}px`;
    void panelEl.offsetHeight;
    panelEl.style.transition = `height ${durationMs}ms var(--ui-ease-out), opacity 180ms var(--ui-ease-out), padding ${durationMs}ms var(--ui-ease-out), border-color 180ms`;
    panelEl.classList.add('is-collapsed');
    panelEl.style.height = '0px';
    panelEl.style.paddingTop = '0px';
    panelEl.style.paddingBottom = '0px';
    const tid = window.setTimeout(() => {
      panelEl.style.transition = '';
      panelEl.style.paddingTop = '';
      panelEl.style.paddingBottom = '';
      panelEl.hidden = true;
      PANEL_HEIGHT_ANIM_TIMERS.delete(panelEl);
      onDone?.();
    }, durationMs + 40);
    PANEL_HEIGHT_ANIM_TIMERS.set(panelEl, tid);
    return;
  }

  panelEl.hidden = false;
  panelEl.classList.remove('is-collapsed');
  panelEl.style.height = 'auto';
  panelEl.style.paddingTop = '';
  panelEl.style.paddingBottom = '';
  mutateFn?.();
  const toH = Math.round(panelEl.getBoundingClientRect().height * 10) / 10;

  if (!wasCollapsed && Math.abs(toH - fromH) < 1.5) {
    panelEl.style.height = '';
    panelEl.style.transition = '';
    onDone?.();
    return;
  }

  const startH = wasCollapsed ? 0 : fromH;
  panelEl.style.height = `${startH}px`;
  if (wasCollapsed) {
    panelEl.style.opacity = '0';
    panelEl.style.paddingTop = '0px';
    panelEl.style.paddingBottom = '0px';
  }
  void panelEl.offsetHeight;
  panelEl.style.transition = `height ${durationMs}ms var(--ui-ease-out), opacity 190ms var(--ui-ease-out), padding ${durationMs}ms var(--ui-ease-out)`;
  panelEl.style.height = `${toH}px`;
  if (wasCollapsed) {
    panelEl.style.opacity = '';
    panelEl.style.paddingTop = '';
    panelEl.style.paddingBottom = '';
  }

  const tid = window.setTimeout(() => {
    panelEl.style.transition = '';
    panelEl.style.height = '';
    PANEL_HEIGHT_ANIM_TIMERS.delete(panelEl);
    onDone?.();
  }, durationMs + 45);
  PANEL_HEIGHT_ANIM_TIMERS.set(panelEl, tid);
}

/**
 * 方案 B 炉石式重金属兵牌三级重量物理参数（重锤 / 装甲 / 空勤）。
 */
export const CARD_WEIGHT_PROFILES = Object.freeze({
  heavy: Object.freeze({
    key: 'heavy',
    label: '重锤',
    anticipateMs: 85,
    flyMs: 440,
    apexStart: 0.42,
    apexEnd: 0.58,
    zPeak: 158,
    hitStopMs: 28,
    dockRecoilPx: 5.5,
    neighborPushPx: 6.5,
    sparkCount: 10,
    thumpStartHz: 76,
    thumpEndHz: 28,
    thumpGain: 0.32,
  }),
  medium: Object.freeze({
    key: 'medium',
    label: '装甲',
    anticipateMs: 68,
    flyMs: 385,
    apexStart: 0.42,
    apexEnd: 0.54,
    zPeak: 128,
    hitStopMs: 22,
    dockRecoilPx: 3.8,
    neighborPushPx: 4.6,
    sparkCount: 8,
    thumpStartHz: 98,
    thumpEndHz: 38,
    thumpGain: 0.24,
  }),
  light: Object.freeze({
    key: 'light',
    label: '空勤',
    anticipateMs: 55,
    flyMs: 335,
    apexStart: 0.43,
    apexEnd: 0.51,
    zPeak: 108,
    hitStopMs: 16,
    dockRecoilPx: 2.6,
    neighborPushPx: 3.2,
    sparkCount: 6,
    thumpStartHz: 124,
    thumpEndHz: 52,
    thumpGain: 0.19,
  }),
});

/** 根据载具记录/兵种通道自动映射三级重量级物理档位。 */
export function resolveCardWeightProfile(rec = {}) {
  const ch = String(rec?.channel || rec?.ch || '').toLowerCase();
  const cat = String(rec?.deployCategory || rec?.cat || '').toLowerCase();
  const icon = String(rec?.iconKind || rec?.role || '').toLowerCase();
  if (ch === 'plane' || ch === 'heli' || cat === 'plane' || cat === 'heli') {
    if (icon === 'trans_heli' || String(rec?.slug || '').includes('AC130')) {
      return CARD_WEIGHT_PROFILES.medium;
    }
    return CARD_WEIGHT_PROFILES.light;
  }
  if (cat === 'armor' || icon === 'mbt' || icon === 'arty' || icon === 'supply') {
    return CARD_WEIGHT_PROFILES.heavy;
  }
  return CARD_WEIGHT_PROFILES.medium;
}

/**
 * 方案 B 炉石式厚重发牌/收牌物理动效与程序化金属砸槽音效引擎（同源供 /play 与 /ui-spec 8.7 复用）。
 * 3D perspective+translateZ 严格仅作用于临时 .ui-fly-card，落地即移除；完整尊重 prefers-reduced-motion。
 */
export function createHeavyCardAnimator({
  getDeckShellEl = null,
  getDeckStripEl = null,
  isSfxEnabled = () => true,
} = {}) {
  let audioCtx = null;
  let dockRecoilRaf = 0;
  let activeFlightCount = 0;

  const ensureAudio = () => {
    if (typeof window === 'undefined' || !isSfxEnabled?.()) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch {
      return null;
    }
  };

  const makeNoise = (ac, sec) => {
    const len = Math.max(1, Math.floor(ac.sampleRate * sec));
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
    return buf;
  };

  const playCardSfx = (kind, weight = CARD_WEIGHT_PROFILES.medium) => {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    try {
      if (kind === 'lift') {
        const src = ac.createBufferSource();
        src.buffer = makeNoise(ac, 0.06);
        const bp = ac.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2100, now);
        bp.frequency.exponentialRampToValueAtTime(3300, now + 0.055);
        bp.Q.value = 3.2;
        const g = ac.createGain();
        g.gain.setValueAtTime(0.08, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
        src.connect(bp).connect(g).connect(ac.destination);
        src.start(now);
      } else if (kind === 'slam') {
        const osc = ac.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(weight.thumpStartHz || 88, now);
        osc.frequency.exponentialRampToValueAtTime(weight.thumpEndHz || 34, now + 0.16);
        const og = ac.createGain();
        og.gain.setValueAtTime(weight.thumpGain || 0.25, now);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        osc.connect(og).connect(ac.destination);
        osc.start(now);
        osc.stop(now + 0.21);

        const n = ac.createBufferSource();
        n.buffer = makeNoise(ac, 0.085);
        const lp = ac.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(420, now);
        const ng = ac.createGain();
        ng.gain.setValueAtTime((weight.thumpGain || 0.25) * 0.48, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
        n.connect(lp).connect(ng).connect(ac.destination);
        n.start(now);

        const click = ac.createOscillator();
        click.type = 'triangle';
        click.frequency.setValueAtTime(1650, now);
        click.frequency.exponentialRampToValueAtTime(620, now + 0.022);
        const cg = ac.createGain();
        cg.gain.setValueAtTime(0.1, now);
        cg.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
        click.connect(cg).connect(ac.destination);
        click.start(now);
        click.stop(now + 0.027);
      } else if (kind === 'recallLock' || kind === 'recall') {
        const osc = ac.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(180, now);
        osc.frequency.exponentialRampToValueAtTime(75, now + 0.08);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.2, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.connect(g).connect(ac.destination);
        osc.start(now);
        osc.stop(now + 0.095);
      } else if (kind === 'tick') {
        const osc = ac.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1180, now);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.04, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.015);
        osc.connect(g).connect(ac.destination);
        osc.start(now);
        osc.stop(now + 0.018);
      }
    } catch {
      // 无音频硬件或未解锁时静默降级
    }
  };

  const isReducedMotion = () => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  const triggerDockRecoil = (pxOrProfile = 4) => {
    const deckEl = getDeckShellEl?.();
    if (!deckEl || isReducedMotion()) return;
    const px = (typeof pxOrProfile === 'object' && pxOrProfile !== null)
      ? (Number(pxOrProfile.dockRecoilPx) || 4)
      : (Number(pxOrProfile) || 4);
    window.cancelAnimationFrame(dockRecoilRaf);
    deckEl.classList.add('is-slam-flash');
    const dur = 240;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      let y = 0;
      if (p < 0.24) y = px * (p / 0.24);
      else if (p < 0.68) {
        const u = (p - 0.24) / 0.44;
        y = px * (1 - u) - px * 0.22 * Math.sin(u * Math.PI);
      } else {
        const u = (p - 0.68) / 0.32;
        y = -px * 0.12 * (1 - u);
      }
      deckEl.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
      if (p < 1) {
        dockRecoilRaf = window.requestAnimationFrame(step);
      } else {
        deckEl.style.transform = '';
        deckEl.classList.remove('is-slam-flash');
      }
    };
    dockRecoilRaf = window.requestAnimationFrame(step);
  };

  const triggerNeighborRipple = (landedCardEl, pushPxOrProfile = 4.5) => {
    const stripEl = getDeckStripEl?.();
    if (!stripEl || !landedCardEl || isReducedMotion()) return;
    const pushPx = (typeof pushPxOrProfile === 'object' && pushPxOrProfile !== null)
      ? (Number(pushPxOrProfile.neighborPushPx) || 4.5)
      : (Number(pushPxOrProfile) || 4.5);
    const cards = [...stripEl.querySelectorAll('.ui-banner-card')];
    const idx = cards.indexOf(landedCardEl);
    if (idx < 0) return;
    const nudge = (el, dir, factor) => {
      if (!el) return;
      el.style.transform = `translate3d(${(dir * pushPx * factor).toFixed(1)}px, 0, 0)`;
      window.setTimeout(() => {
        if (el.style.transform) el.style.transform = '';
      }, 165);
    };
    nudge(cards[idx - 1], -1, 1.0);
    nudge(cards[idx - 2], -1, 0.45);
    nudge(cards[idx + 1], 1, 1.0);
    nudge(cards[idx + 2], 1, 0.45);
  };

  const spawnFloatDelta = (rect, text, isRecall = false) => {
    if (!rect || isReducedMotion()) return;
    const el = document.createElement('div');
    el.className = `ui-deal-delta${isRecall ? ' is-recall' : ''}`;
    el.textContent = text;
    const cx = rect.left + rect.width * 0.5;
    const y = rect.top - 8;
    el.dataset.targetCenterX = cx.toFixed(1);
    document.body.append(el);
    const dur = 500;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      el.style.transform = `translate3d(${cx.toFixed(1)}px, ${(y - p * 34).toFixed(1)}px, 0) translateX(-50%)`;
      el.style.opacity = (1 - p).toFixed(3);
      if (p < 1) window.requestAnimationFrame(step);
      else el.remove();
    };
    window.requestAnimationFrame(step);
  };

  const spawnSlamVfx = (rect, weight = CARD_WEIGHT_PROFILES.medium, channel = 'ground') => {
    if (!rect || isReducedMotion()) return;
    const col = channel === 'plane' ? '#b197fc' : (channel === 'heli' ? '#68c8ff' : '#f0d372');
    const baseW = Math.max(24, Number(rect.width) || 68);
    const baseH = Math.max(24, Number(rect.height) || 92);
    const ring = document.createElement('div');
    ring.className = 'ui-slam-ring';
    ring.style.borderColor = col;
    // 初始化一次性锚定布局矩形，帧循环内严禁触碰 left/top/width/height，仅走纯 GPU transform + opacity（临时 VFX 节点，绝不作用于常驻 HUD 容器）
    ring.style.left = `${rect.left.toFixed(1)}px`;
    ring.style.top = `${rect.top.toFixed(1)}px`;
    ring.style.width = `${baseW.toFixed(1)}px`;
    ring.style.height = `${baseH.toFixed(1)}px`;
    ring.style.transform = 'translate3d(0, 0, 0) scale(1, 1)';
    ring.dataset.targetCenterX = (rect.left + baseW * 0.5).toFixed(1);
    document.body.append(ring);
    const rDur = 220;
    const rt0 = performance.now();
    const maxPad = (weight.dockRecoilPx || 4) * 4.0;
    const stepRing = (now) => {
      const p = Math.min(1, (now - rt0) / rDur);
      const e = 1 - Math.pow(1 - p, 2);
      const pad = e * maxPad;
      const sx = 1 + (pad * 2) / baseW;
      const sy = 1 + (pad * 1.4) / baseH;
      ring.style.transform = `translate3d(0, 0, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      ring.style.opacity = (0.88 * (1 - p)).toFixed(3);
      if (p < 1) window.requestAnimationFrame(stepRing);
      else ring.remove();
    };
    window.requestAnimationFrame(stepRing);

    const sparkCount = weight.sparkCount || 8;
    const cx = rect.left + baseW * 0.5;
    const cy = rect.top + baseH * 0.68;
    for (let i = 0; i < sparkCount; i += 1) {
      const isDust = i >= Math.ceil(sparkCount * 0.65);
      const sp = document.createElement('div');
      sp.className = `ui-slam-spark${isDust ? ' is-dust' : ''}`;
      if (!isDust) sp.style.background = i % 2 === 0 ? '#ffe9a3' : col;
      document.body.append(sp);
      const side = i % 2 === 0 ? -1 : 1;
      const spread = 0.25 + (i / sparkCount) * 0.85;
      const vx = side * (32 + spread * ((weight.dockRecoilPx || 4) * 10));
      const vy = -(16 + (i % 4) * 12);
      const rot = Math.atan2(vy, vx) * (180 / Math.PI);
      const sDur = isDust ? 300 : 230;
      const st0 = performance.now();
      const stepSpark = (now) => {
        const p = Math.min(1, (now - st0) / sDur);
        const e = 1 - Math.pow(1 - p, 2);
        const x = cx + side * (baseW * 0.34) + vx * e;
        const y = cy + vy * e + (isDust ? -8 * p : 36 * p * p);
        sp.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${rot.toFixed(0)}deg)`;
        sp.style.opacity = (1 - p).toFixed(3);
        if (p < 1) window.requestAnimationFrame(stepSpark);
        else sp.remove();
      };
      window.requestAnimationFrame(stepSpark);
    }
  };

  const animateHeavyCardFlight = (
    fromRect,
    toRect,
    cardInfo,
    { isRecall = false, fastSlam = false, onLand = null } = {},
  ) => new Promise((resolve) => {
    const w = cardInfo?.weightProfile || resolveCardWeightProfile(cardInfo);
    if (!fromRect || !toRect || isReducedMotion()) {
      onLand?.();
      resolve();
      return;
    }

    activeFlightCount += 1;
    let settled = false;
    const finishFlight = () => {
      if (settled) return;
      settled = true;
      activeFlightCount = Math.max(0, activeFlightCount - 1);
      card.remove();
      shadow.remove();
      onLand?.();
      resolve();
    };

    const shadow = document.createElement('div');
    shadow.className = 'ui-fly-shadow';
    document.body.append(shadow);

    const card = document.createElement('div');
    card.className = `ui-fly-card${isRecall ? ' is-recall' : ''}`;
    const safeName = escapeCtxHtml(cardInfo?.name || cardInfo?.slug || '');
    const safeRole = escapeCtxHtml(cardInfo?.roleTag || '');
    const safeSlug = String(cardInfo?.slug || '').trim();
    const safePortrait = escapeCtxHtml(cardInfo?.portraitUrl || '');
    card.innerHTML = `
      <div class="ui-fly-sheen"></div>
      <div class="ui-fly-card-top">
        <span class="ui-fly-card-tag">${isRecall ? '↑ 回锁' : `↓ ${escapeCtxHtml(w.label)}`}</span>
        ${safeRole ? `<span class="ui-fly-card-tag">${safeRole}</span>` : ''}
      </div>
      ${(!safeSlug && safePortrait) ? `<img src="${safePortrait}" draggable="false" alt="${safeName}" />` : ''}
      <span class="ui-fly-card-name">${safeName}</span>`;
    if (safeSlug) {
      const spriteStage = createVehiclePortraitEl(safeSlug, {
        kind: cardInfo?.iconKind || 'ifv',
        stageClass: 'ui-fly-card-art',
        fallback: false,
      });
      const nameEl = card.querySelector('.ui-fly-card-name');
      if (nameEl) card.insertBefore(spriteStage, nameEl);
      else card.append(spriteStage);
    }
    const sheen = card.querySelector('.ui-fly-sheen');
    document.body.append(card);

    const sx = fromRect.left + fromRect.width * 0.5 - 58;
    const sy = fromRect.top + fromRect.height * 0.5 - 59;
    const ex = toRect.left + toRect.width * 0.5 - 58;
    const ey = toRect.top + toRect.height * 0.5 - 59;
    const cx = (sx + ex) * 0.5 + (isRecall ? -64 : 64);
    const cy = Math.min(sy, ey) - (fastSlam ? 26 : 92);
    const dur = fastSlam ? 125 : w.flyMs;
    const t0 = performance.now();

    const tick = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      let u = p;
      let z = 0;
      let rx = 0;
      let ry = 0;
      let rz = 0;

      if (fastSlam) {
        u = p * p;
        z = (1 - u) * 54;
        rx = -10 * (1 - u);
      } else if (p < w.apexStart) {
        const k = p / w.apexStart;
        const ek = 1 - Math.pow(1 - k, 3);
        u = ek * 0.52;
        z = ek * w.zPeak;
        rx = 22 * Math.sin(k * Math.PI * 0.8);
        ry = (isRecall ? -15 : 15) * Math.sin(k * Math.PI);
        rz = (isRecall ? 8 : -8) * ek;
      } else if (p < w.apexEnd) {
        const k = (p - w.apexStart) / (w.apexEnd - w.apexStart);
        u = 0.52 + k * 0.04;
        z = w.zPeak + Math.sin(k * Math.PI) * 10;
        rx = 8 * (1 - k);
        ry = (isRecall ? -4 : 4) * (1 - k);
        rz = (isRecall ? 6 : -6) * (1 - k * 0.5);
        if (sheen) sheen.style.transform = `translate3d(${(-120 + k * 250).toFixed(1)}%, 0, 0)`;
      } else {
        const k = (p - w.apexEnd) / (1 - w.apexEnd);
        const ek = k * k * (0.4 + 0.6 * k);
        u = 0.56 + ek * 0.44;
        z = w.zPeak * (1 - ek);
        rx = -16 * Math.sin(k * Math.PI * 0.85);
        ry = (isRecall ? 8 : -8) * (1 - ek);
        rz = (isRecall ? 3 : -3) * (1 - ek);
      }

      const omt = 1 - u;
      const x = omt * omt * sx + 2 * omt * u * cx + u * u * ex;
      const y = omt * omt * sy + 2 * omt * u * cy + u * u * ey;

      card.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) perspective(880px) translateZ(${z.toFixed(1)}px) rotateX(${rx.toFixed(1)}deg) rotateY(${ry.toFixed(1)}deg) rotateZ(${rz.toFixed(1)}deg)`;
      // 预烘焙径向渐变软影：纯 GPU transform(translate3d+scale) + opacity，零 filter:blur 动态重算
      const shDx = -4 + z * 0.16;
      const shDy = -2 + z * 0.24;
      const shScale = 0.92 + z * 0.0024;
      const shOp = Math.max(0.22, 0.72 - z * 0.0028);
      shadow.style.transform = `translate3d(${(x + shDx).toFixed(1)}px, ${(y + shDy).toFixed(1)}px, 0) scale(${shScale.toFixed(3)})`;
      shadow.style.opacity = shOp.toFixed(3);

      if (p < 1) {
        window.requestAnimationFrame(tick);
      } else {
        card.style.transform = `translate3d(${ex.toFixed(1)}px, ${(ey + 3).toFixed(1)}px, 0)`;
        shadow.style.transform = `translate3d(${(ex - 4).toFixed(1)}px, ${(ey + 2).toFixed(1)}px, 0) scale(0.92)`;
        shadow.style.opacity = '0.82';
        window.setTimeout(finishFlight, w.hitStopMs);
      }
    };
    window.requestAnimationFrame(tick);
  });

  return Object.freeze({
    animateHeavyCardFlight,
    triggerDockRecoil,
    triggerNeighborRipple,
    spawnSlamVfx,
    spawnFloatDelta,
    playCardSfx,
    isAnimating: () => activeFlightCount > 0,
    getActiveFlightCount: () => activeFlightCount,
  });
}

const DEPLOY_FLIP_STATE_MAP = new WeakMap();

function unwrapDeployFlipSlotsNow(listEl) {
  if (!listEl) return;
  const slots = listEl.querySelectorAll('.ui-portrait-flip-slot');
  for (const slot of slots) {
    const card = slot.querySelector('.ui-portrait-card');
    if (card) {
      if (card.classList.contains('is-drag-source')) continue;
      slot.replaceWith(card);
    } else {
      slot.remove();
    }
  }
}

/** 分帧静默拆包（每帧最多 8 张），彻底消灭 50 张卡同帧拆包尾帧尖峰。 */
function scheduleChunkedUnwrap(listEl, st, myToken) {
  const slots = [...listEl.querySelectorAll('.ui-portrait-flip-slot')];
  if (!slots.length) return;
  let cursor = 0;
  const step = () => {
    if (st.token !== myToken || !listEl.isConnected) return;
    const end = Math.min(slots.length, cursor + 8);
    for (; cursor < end; cursor += 1) {
      const slot = slots[cursor];
      if (!slot.isConnected) continue;
      const card = slot.querySelector('.ui-portrait-card');
      if (card) {
        if (card.classList.contains('is-drag-source')) continue;
        slot.replaceWith(card);
      } else {
        slot.remove();
      }
    }
    if (cursor < slots.length) {
      st.rafId = window.requestAnimationFrame(step);
    } else {
      st.rafId = 0;
    }
  };
  st.rafId = window.requestAnimationFrame(step);
}

/** 单张卡片预包装辅助器：供 DocumentFragment 建树阶段一步装配，零二次 DOM 搬移与强制回流。 */
export function wrapCardForDeployFlipEntrance(cardEl, { delayMs = 0, durMs = 460 } = {}) {
  const slot = document.createElement('div');
  slot.className = 'ui-portrait-flip-slot is-flip-entering';
  slot.style.setProperty('--ui-card-delay', `${Math.max(0, Math.round(delayMs))}ms`);
  slot.style.setProperty('--ui-card-flip-dur', `${Math.max(160, Math.round(durMs))}ms`);

  const wrap = document.createElement('div');
  wrap.className = 'ui-portrait-flip-wrap is-flip-entering';
  wrap.style.setProperty('--ui-card-delay', `${Math.max(0, Math.round(delayMs))}ms`);
  wrap.style.setProperty('--ui-card-flip-dur', `${Math.max(160, Math.round(durMs))}ms`);

  const front = document.createElement('div');
  front.className = 'ui-portrait-face-front';
  front.append(cardEl);

  // 三楔盾徽标走 CSS Data-URI 伪元素，零 SVG DOM 开销
  const back = document.createElement('div');
  back.className = 'ui-portrait-face-back';
  back.setAttribute('aria-hidden', 'true');
  const lbl = document.createElement('span');
  lbl.className = 'ui-portrait-face-back-lbl';
  lbl.textContent = 'SCAVENGER';
  back.append(lbl);

  wrap.append(front, back);
  slot.append(wrap);
  return slot;
}

function playDeployFlipRippleSfx(cardCount, isSfxEnabled) {
  try {
    const prefs = loadUiPrefs();
    const enabled = typeof isSfxEnabled === 'function' ? Boolean(isSfxEnabled()) : prefs.sfxEnabled;
    const vol = Number.isFinite(Number(prefs.volume)) ? Number(prefs.volume) : 0.35;
    if (!enabled || vol <= 0.001) return false;
    const audioCtx = getSharedUiAudioCtx({ resume: true });
    if (!audioCtx || audioCtx.state !== 'running') return false;
    const ticks = Math.min(5, Math.max(2, Math.round(cardCount / 12) + 2));
    const t0 = audioCtx.currentTime;
    const gainScale = Math.max(0.008, 0.075 * vol);
    for (let i = 0; i < ticks; i += 1) {
      const dt = i * 0.042;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(580 + i * 95, t0 + dt);
      osc.frequency.exponentialRampToValueAtTime(240 + i * 40, t0 + dt + 0.032);
      g.gain.setValueAtTime(gainScale, t0 + dt);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.036);
      osc.connect(g).connect(audioCtx.destination);
      osc.start(t0 + dt);
      osc.stop(t0 + dt + 0.04);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 方案 B 发牌桌 180° 双面三楔盾金属卡背对角波浪入场翻转引擎（同源供 /play 与 /ui-spec 8.7 复用）。
 * 支持两种模式：① 建树阶段预包装（prewrappedCount > 0，零二次 DOM 搬移与强回流）；② 已挂载网格原地触发。
 * 翻转结束后按每帧 8 张分帧静默拆包还原裸 .ui-portrait-card DOM，释放全部 3D 合成层与背面节点，动画途中零输入锁死。
 */
export function runDeployCardsFlipEntrance(listEl, {
  stepMs = 15,
  durMs = 460,
  delayCapMs = 260,
  baseDelayMs = 0,
  viewportOnly = true,
  isSfxEnabled = null,
  prewrappedCount = 0,
  prewrappedMaxDelayMs = 0,
  prewrappedCols = 0,
  prewrappedVisRows = 0,
  prewrappedTotalCards = 0,
} = {}) {
  if (!listEl) return { animatedCount: 0, totalMs: 0, skipped: true };
  let st = DEPLOY_FLIP_STATE_MAP.get(listEl);
  if (!st) {
    st = { token: 0, timerId: 0, rafId: 0 };
    DEPLOY_FLIP_STATE_MAP.set(listEl, st);
  }
  st.token += 1;
  const myToken = st.token;
  if (st.timerId) {
    window.clearTimeout(st.timerId);
    st.timerId = 0;
  }
  if (st.rafId) {
    window.cancelAnimationFrame(st.rafId);
    st.rafId = 0;
  }

  const reduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    unwrapDeployFlipSlotsNow(listEl);
    return { animatedCount: 0, totalMs: 0, skipped: true };
  }

  const safeDur = Math.max(160, Number(durMs) || 460);

  // 快路径：已在 DocumentFragment 建树期一步完成首屏预包装，零二次 DOM 搬移与强制回流
  if (prewrappedCount > 0) {
    const totalMs = Math.round(Math.max(0, Number(prewrappedMaxDelayMs) || 0) + safeDur);
    playDeployFlipRippleSfx(prewrappedCount, isSfxEnabled);
    st.timerId = window.setTimeout(() => {
      if (st.token !== myToken) return;
      st.timerId = 0;
      scheduleChunkedUnwrap(listEl, st, myToken);
    }, totalMs + 90);
    return {
      animatedCount: prewrappedCount,
      totalCards: prewrappedTotalCards || prewrappedCount,
      cols: prewrappedCols,
      visRows: prewrappedVisRows,
      totalMs,
      skipped: false,
      singlePass: true,
    };
  }

  unwrapDeployFlipSlotsNow(listEl);
  const cards = [...listEl.querySelectorAll('.ui-portrait-card')];
  if (!cards.length) {
    return { animatedCount: 0, totalMs: 0, skipped: true };
  }

  const cs = getComputedStyle(listEl);
  const cols = Math.max(1, (cs.gridTemplateColumns || '').split(' ').filter(Boolean).length || 1);
  const firstRectH = cards[0].getBoundingClientRect().height;
  const cardH = firstRectH > 32 ? firstRectH : (parseFloat(cs.gridAutoRows) || 124);
  const gap = parseFloat(cs.rowGap || cs.gap) || 8;
  const visH = Math.max(listEl.clientHeight || 0, parseFloat(cs.height) || 0, cardH * 3);
  const visRows = Math.max(1, Math.ceil((visH + gap) / (cardH + gap)));
  const maxAnimated = viewportOnly ? Math.min(cards.length, cols * visRows) : cards.length;
  const safeStep = Math.max(4, Number(stepMs) || 15);
  const safeCap = Math.max(80, Number(delayCapMs) || 260);
  const safeBase = Math.max(0, Number(baseDelayMs) || 0);

  let maxDelay = 0;
  for (let i = 0; i < maxAnimated; i += 1) {
    const card = cards[i];
    if (!card || !card.parentNode) continue;
    const row = Math.floor(i / cols);
    const col = i % cols;
    const order = row * 1.15 + col * 0.78;
    const delayMs = safeBase + Math.min(safeCap, Math.round(order * safeStep));
    if (delayMs > maxDelay) maxDelay = delayMs;
    const parent = card.parentNode;
    const nextSib = card.nextSibling;
    const slot = wrapCardForDeployFlipEntrance(card, { delayMs, durMs: safeDur });
    parent.insertBefore(slot, nextSib);
  }

  const totalMs = Math.round(maxDelay + safeDur);
  playDeployFlipRippleSfx(maxAnimated, isSfxEnabled);

  st.timerId = window.setTimeout(() => {
    if (st.token !== myToken) return;
    st.timerId = 0;
    scheduleChunkedUnwrap(listEl, st, myToken);
  }, totalMs + 90);

  return {
    animatedCount: maxAnimated,
    totalCards: cards.length,
    cols,
    visRows,
    totalMs,
    skipped: false,
    singlePass: false,
  };
}

const DEPLOY_GRID_FLIP_STATE_MAP = new WeakMap();
const DEPLOY_INSPECT_MOTION_STATE_MAP = new WeakMap();

function playInspectPaneSfx(kind, isSfxEnabled) {
  try {
    const prefs = loadUiPrefs();
    const enabled = typeof isSfxEnabled === 'function' ? Boolean(isSfxEnabled()) : prefs.sfxEnabled;
    const vol = Number.isFinite(Number(prefs.volume)) ? Number(prefs.volume) : 0.35;
    if (!enabled || vol <= 0.001) return false;
    const audioCtx = getSharedUiAudioCtx({ resume: true });
    if (!audioCtx || audioCtx.state !== 'running') return false;
    const t0 = audioCtx.currentTime;
    const gainScale = Math.max(0.006, 0.055 * vol);
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    if (kind === 'enter') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(320, t0);
      osc.frequency.exponentialRampToValueAtTime(620, t0 + 0.065);
      g.gain.setValueAtTime(gainScale, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.078);
      osc.connect(g).connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.082);
    } else if (kind === 'leave') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(480, t0);
      osc.frequency.exponentialRampToValueAtTime(210, t0 + 0.06);
      g.gain.setValueAtTime(gainScale * 0.85, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.072);
      osc.connect(g).connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.076);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(640, t0);
      osc.frequency.exponentialRampToValueAtTime(420, t0 + 0.028);
      g.gain.setValueAtTime(gainScale * 0.65, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.034);
      osc.connect(g).connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.038);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 方案 A 首屏可见卡单次 FLIP 顺滑让位引擎（零逐帧重排、仅 1 次 Layout + 纯 GPU translate3d，随时可打断零漂移）。
 */
export function animateDeployGridFlip(gridEl, mutateLayout, {
  durMs = 240,
  easing = 'cubic-bezier(0.22, 1, 0.36, 1)',
} = {}) {
  const runMutate = typeof mutateLayout === 'function' ? mutateLayout : () => {};
  const reduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!gridEl || !gridEl.isConnected || reduced) {
    runMutate();
    return { movedCount: 0, durMs: 0, skipped: true };
  }

  let st = DEPLOY_GRID_FLIP_STATE_MAP.get(gridEl);
  if (!st) {
    st = { token: 0, timerId: 0, activeEls: [] };
    DEPLOY_GRID_FLIP_STATE_MAP.set(gridEl, st);
  }
  st.token += 1;
  const myToken = st.token;
  if (st.timerId) {
    window.clearTimeout(st.timerId);
    st.timerId = 0;
  }
  // 打断上一次未完成的 FLIP，先清零残留 transform 再采样，确保快速连点绝不累积偏移
  if (st.activeEls.length) {
    for (const prev of st.activeEls) {
      if (!prev || !prev.isConnected) continue;
      prev.style.transition = '';
      prev.style.transform = '';
      prev.style.willChange = '';
    }
    st.activeEls = [];
  }

  const gridRect = gridEl.getBoundingClientRect();
  if (gridRect.width <= 0 || gridRect.height <= 0) {
    runMutate();
    return { movedCount: 0, durMs: 0, skipped: true };
  }

  // First：仅采集视口内及上下各 1 行缓冲卡片，屏外卡零计算
  const topBound = gridRect.top - 170;
  const bottomBound = gridRect.bottom + 200;
  const firstMap = new Map();
  const children = gridEl.children;
  for (let i = 0; i < children.length; i += 1) {
    const el = children[i];
    if (!(el instanceof HTMLElement)) continue;
    if (el.classList.contains('is-drag-source') || el.classList.contains('is-flip-entering')) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.bottom < topBound) continue;
    if (r.top > bottomBound) break;
    firstMap.set(el, { left: r.left, top: r.top });
  }

  // 一次性布局变更（全程唯一 1 次 Layout）
  runMutate();

  if (!firstMap.size) {
    return { movedCount: 0, durMs: 0, skipped: false };
  }

  // Last + Invert：先全批读取新坐标，再全批写入反向位移，零 Layout Thrashing
  const deltas = [];
  for (const [el, first] of firstMap.entries()) {
    if (!el.isConnected) continue;
    const last = el.getBoundingClientRect();
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    deltas.push([el, dx, dy]);
  }
  if (!deltas.length) {
    return { movedCount: 0, durMs: 0, skipped: false };
  }

  const safeDur = Math.max(120, Math.round(Number(durMs) || 240));
  for (let i = 0; i < deltas.length; i += 1) {
    const [el, dx, dy] = deltas[i];
    el.style.transition = 'none';
    el.style.willChange = 'transform';
    el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
  }

  // 提交起始帧并全批释放纯 GPU 平滑归位
  void gridEl.offsetHeight;
  const activeEls = [];
  for (let i = 0; i < deltas.length; i += 1) {
    const [el] = deltas[i];
    el.style.transition = `transform ${safeDur}ms ${easing}`;
    el.style.transform = 'translate3d(0, 0, 0)';
    activeEls.push(el);
  }
  st.activeEls = activeEls;

  st.timerId = window.setTimeout(() => {
    if (st.token !== myToken) return;
    st.timerId = 0;
    for (const el of st.activeEls) {
      if (!el || !el.isConnected) continue;
      el.style.transition = '';
      el.style.transform = '';
      el.style.willChange = '';
    }
    st.activeEls = [];
  }, safeDur + 45);

  return { movedCount: activeEls.length, durMs: safeDur, skipped: false };
}

/**
 * 方案 A 速览侧栏三态统一动效协调器（供 /play 与 /ui-spec 8.8 同源复用）：
 * - enter：右侧全幅滑轨进场 + 左侧首屏 FLIP 顺滑收拢让位
 * - switch：外框稳住 + 内部立绘/标题/参数双层微过渡
 * - leave：右侧脱离占位锚定右缘同步滑出 + 左侧首屏反向 FLIP 铺回全宽，动画结束后设 hidden=true（随时可打断）
 * - instant-close：整桌关闭或切选点模式时零延迟即刻清理
 */
export function runDeployInspectPaneMotion(paneEl, gridEl, {
  mode = 'enter',
  mutateLayout = null,
  enterDurMs = 240,
  leaveDurMs = 185,
  switchDurMs = 175,
  isSfxEnabled = null,
  onLeaveDone = null,
} = {}) {
  const runMutate = typeof mutateLayout === 'function' ? mutateLayout : () => {};
  if (!paneEl) {
    runMutate();
    return { mode, movedCount: 0, durMs: 0, skipped: true };
  }

  let st = DEPLOY_INSPECT_MOTION_STATE_MAP.get(paneEl);
  if (!st) {
    st = { token: 0, timerId: 0 };
    DEPLOY_INSPECT_MOTION_STATE_MAP.set(paneEl, st);
  }
  st.token += 1;
  const myToken = st.token;
  if (st.timerId) {
    window.clearTimeout(st.timerId);
    st.timerId = 0;
  }

  const reduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (mode === 'instant-close' || (mode === 'leave' && reduced)) {
    paneEl.classList.remove('is-entering', 'is-leaving', 'is-switching');
    paneEl.hidden = true;
    runMutate();
    if (typeof onLeaveDone === 'function') onLeaveDone();
    return { mode: 'instant-close', movedCount: 0, durMs: 0, skipped: true };
  }

  if (mode === 'enter') {
    const flip = animateDeployGridFlip(gridEl, () => {
      paneEl.classList.remove('is-leaving', 'is-switching', 'is-entering');
      paneEl.hidden = false;
      runMutate();
    }, { durMs: enterDurMs });

    if (!reduced) {
      void paneEl.offsetWidth;
      paneEl.classList.add('is-entering');
      st.timerId = window.setTimeout(() => {
        if (st.token !== myToken) return;
        st.timerId = 0;
        paneEl.classList.remove('is-entering');
      }, enterDurMs + 110);
    }
    playInspectPaneSfx('enter', isSfxEnabled);
    return { mode: 'enter', movedCount: flip.movedCount, durMs: reduced ? 0 : enterDurMs, skipped: reduced };
  }

  if (mode === 'switch') {
    paneEl.classList.remove('is-leaving', 'is-entering', 'is-switching');
    paneEl.hidden = false;
    runMutate();
    if (!reduced) {
      void paneEl.offsetWidth;
      paneEl.classList.add('is-switching');
      st.timerId = window.setTimeout(() => {
        if (st.token !== myToken) return;
        st.timerId = 0;
        paneEl.classList.remove('is-switching');
      }, switchDurMs + 40);
    }
    playInspectPaneSfx('switch', isSfxEnabled);
    return { mode: 'switch', movedCount: 0, durMs: reduced ? 0 : switchDurMs, skipped: reduced };
  }

  if (mode === 'leave') {
    if (paneEl.hidden) {
      paneEl.classList.remove('is-entering', 'is-leaving', 'is-switching');
      runMutate();
      if (typeof onLeaveDone === 'function') onLeaveDone();
      return { mode: 'leave', movedCount: 0, durMs: 0, skipped: true };
    }
    // 退场瞬间把 pane 切入 .is-leaving（绝对定位右缘、脱离 Flex 占位），左侧卡片立刻反向 FLIP 铺回全宽
    const flip = animateDeployGridFlip(gridEl, () => {
      paneEl.classList.remove('is-entering', 'is-switching');
      paneEl.classList.add('is-leaving');
      runMutate();
    }, { durMs: Math.max(200, leaveDurMs + 25) });

    playInspectPaneSfx('leave', isSfxEnabled);
    st.timerId = window.setTimeout(() => {
      if (st.token !== myToken) return;
      st.timerId = 0;
      paneEl.classList.remove('is-leaving');
      paneEl.hidden = true;
      if (typeof onLeaveDone === 'function') onLeaveDone();
    }, leaveDurMs + 20);
    return { mode: 'leave', movedCount: flip.movedCount, durMs: leaveDurMs, skipped: false };
  }

  runMutate();
  return { mode, movedCount: 0, durMs: 0, skipped: true };
}

/* ==========================================================================
   V2.3 物理弹力流体（M2 Kinetic Spring）全局动效控制器与共享交互原语
   ========================================================================== */
