import { COMMAND_KEYS } from '../../交互系统/契约与仲裁.mjs';
/**
 * Scavenger V004 固定翼独立特种支援面板（SCAV-127）：
 * - 红队修补 #1：挂接于右上角小地图正下方右缘（#hud-fw-support-dock），严防与战术小地图及左耳条碰撞；
 * - [F1] C-17A 战略整排空降（3 套预设 + 12 权重单架限 1 重甲自由整排、券免运/无券 150s 冷却 + 60 起飞费、2000m 走廊扫雾）；
 * - [F2] C-130J 一机三载荷（共享 45s 冷却：野战补给箱 90 / 重型声光诱饵舱 60 上限 2 枚 / LAPES 5m 选车 +45% + 120m OBB/坡度 ±30° 自动磁吸）；
 * - 第二批支援服务并入同一入口：KC-130J 补给、MC-130H 特战投送、EA-6B 电战压制，各自独立冷却与费用；
 * - 红队修补 #3：支持单点左键默认安全航向直投、左键按住拖线 >15px 自由定角、R 键步进转角与 PS5 手柄 ◀/▶ + 右摇杆旋转全适配。
 */

import { resolveUnitDeployCost } from '/src/程序化地图/经济与增援规则.mjs';
import {
  C17_PRESET_PLATOONS,
  C130_PAYLOAD_TYPES,
  evaluateC17Manifest,
  evaluateC130SupportOrder,
  evaluateLapesCorridorWithSnap,
} from '/src/程序化地图/空运三档与特种支援规则.mjs';
import { computeCorridorDropOffsets } from '/src/程序化地图/运输机空投.mjs';
import { FIXED_WING_SUPPORT_BASE_PROFILES } from '/src/程序化地图/数值基底与倍率规范.mjs';
import { playUiSfx } from '/ui/交互控件.mjs';

const C17_CANDIDATE_ROSTER = Object.freeze([
  { slug: 'US_M1A2SEP2', name: 'M1A2', iconKind: 'mbt', weight: 8, heavy: true },
  { slug: 'US_M109a7', name: 'M109A7', iconKind: 'arty', weight: 8, heavy: true },
  { slug: 'US_M2A3', name: 'Bradley', iconKind: 'ifv', weight: 5, heavy: false },
  { slug: 'US_STRYKER_ICV', name: 'Stryker', iconKind: 'ifv', weight: 4, heavy: false },
  { slug: 'US_LMTV', name: 'LMTV 补给', iconKind: 'supply', weight: 3, heavy: false },
  { slug: 'US_HMMWV_BASE', name: 'HMMWV', iconKind: 'recon', weight: 2, heavy: false },
]);

const LAPES_CANDIDATES = Object.freeze([
  { slug: 'US_M1A2SEP2', name: 'M1A2', iconKind: 'mbt' },
  { slug: 'US_M109a7', name: 'M109A7', iconKind: 'arty' },
  { slug: 'US_M2A3', name: 'Bradley', iconKind: 'ifv' },
  { slug: 'US_STRYKER_ICV', name: 'Stryker', iconKind: 'ifv' },
  { slug: 'US_LMTV', name: 'LMTV', iconKind: 'supply' },
]);

const ewProfile = FIXED_WING_SUPPORT_BASE_PROFILES.ea6b;
const ewText = `${ewProfile.pulseRadiusM}m 热区 · ${ewProfile.pulseDurationSec}s`;
const NEXT_FIXED_WING_SERVICES = Object.freeze([
  Object.freeze({
    id: 'kc130_resupply',
    mode: 'kc130_resupply',
    slug: 'US_KC130_HarvestHawk',
    name: 'KC-130J 前线补给',
    short: '900物资 · 120s',
    detail: '补给箱半径 70m，停稳友军自动补弹抢修',
    color: '#38e5c0',
  }),
  Object.freeze({
    id: 'mc130_special_ops',
    mode: 'mc130_special_ops',
    slug: 'US_MC130H',
    name: 'MC-130H 特战投送',
    short: 'HMMWV侦察车 · 低可见',
    detail: '沿固定翼航线低空投送一辆 HMMWV 侦察车',
    color: '#ff8c3a',
  }),
  Object.freeze({
    id: 'ea6b_ew_pulse',
    mode: 'ea6b_ew_pulse',
    slug: 'US_EA6B_Prowler',
    name: 'EA-6B 电战压制',
    short: ewText,
    detail: '脉冲写入宏观态势热区，保留 3D 精细迷雾',
    color: '#b197fc',
  }),
]);

export function registerFixedWingSupportModule(rt) {
  const {
    combatSystem,
    escStack,
    isAirLabMode,
    isHordeLabMode,
    minimapEngine,
    physicsEngine,
    renderer,
    specialPayloads,
    state,
    support,
    transportAirdrop,
  } = rt;
  const pushHudToast = (...args) => rt.fn.pushHudToast?.(...args);
  const pulseTopbarEconomyShortage = (...args) => rt.fn.pulseTopbarEconomyShortage?.(...args);
  const shouldEnforceEconomy = () => (typeof rt.fn.shouldEnforceEconomy === 'function' ? rt.fn.shouldEnforceEconomy() : (!isAirLabMode && !isHordeLabMode));

  const dockEl = document.getElementById('hud-fw-support-dock');
  const btnC17El = document.getElementById('btn-fw-c17');
  const btnC130El = document.getElementById('btn-fw-c130');
  const ticketEl = document.getElementById('fw-c17-ticket');
  const c17SubEl = document.getElementById('fw-c17-sub');
  const c17CdBarEl = document.getElementById('fw-c17-cd-bar');
  const c130BadgeEl = document.getElementById('fw-c130-badge');
  const c130SubEl = document.getElementById('fw-c130-sub');
  const c130CdBarEl = document.getElementById('fw-c130-cd-bar');
  const popoverEl = document.getElementById('fw-support-popover');

  let openPanel = null; // null | 'c17' | 'c130'
  let targetingMode = null; // null | 'c17' | 'c130_supply' | 'c130_decoy' | 'c130_lapes' | 第二批服务
  let c17PresetId = C17_PRESET_PLATOONS[0].id;
  let c17Items = C17_PRESET_PLATOONS[0].items.map(it => ({ ...it }));
  let c130Payload = C130_PAYLOAD_TYPES.SUPPLY_CRATE;
  let nextServiceId = NEXT_FIXED_WING_SERVICES[0].id;
  let lapesVehicleSlug = LAPES_CANDIDATES[0].slug;
  let headingRad = 0;
  let lastWorldPt = null;
  let dragStartScreen = null;
  let dragAnchorWorld = null;
  let isDraggingHeading = false;
  let altHeld = false;
  let escHandle = null;

  function getEcoRunner() {
    return combatSystem?.getEconomyRunner?.() || null;
  }

  function getLapesVehicleObj() {
    return LAPES_CANDIDATES.find(v => v.slug === lapesVehicleSlug) || LAPES_CANDIDATES[0];
  }

  function getNextService() {
    return NEXT_FIXED_WING_SERVICES.find(service => service.id === nextServiceId) || NEXT_FIXED_WING_SERVICES[0];
  }

  function isHiddenByMode() {
    return Boolean(isAirLabMode || isHordeLabMode || state.editorMode || state.hudHidden);
  }

  function evaluateCurrentLapesAt(pt) {
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.z)) return null;
    const isBlockedOBB = (x, z) => Boolean(
      physicsEngine?.isPointBlockedByBuildingOBB?.(x, z)
      || physicsEngine?.isPointBlocked?.(x, z, 2.5),
    );
    const sampleHeight = (x, z) => (typeof support?.heightAt === 'function' ? support.heightAt(x, z) : 0);
    return evaluateLapesCorridorWithSnap({
      centerX: pt.x,
      centerZ: pt.z,
      headingRad,
      sampleHeight,
      isBlockedOBB,
      allowAutoSnap: !altHeld,
    });
  }

  function updateSupportPreview3D(pt = lastWorldPt) {
    if (!targetingMode || !pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.z)) {
      if (rt.v.activeSupportPreview && rt.v.activeSupportPreview.mode !== 'v22_downwash') {
        rt.v.activeSupportPreview = null;
      }
      return null;
    }
    if (targetingMode === 'c17') {
      rt.v.activeSupportPreview = {
        mode: 'c17_corridor',
        x: pt.x,
        z: pt.z,
        headingRad,
        corridorWidthM: FIXED_WING_SUPPORT_BASE_PROFILES.c17.sweepCorridorWidthM,
        unitCount: c17Items.length,
      };
      return rt.v.activeSupportPreview;
    }
    if (targetingMode === 'c130_lapes') {
      const check = evaluateCurrentLapesAt(pt);
      rt.v.activeSupportPreview = {
        mode: 'c130_lapes',
        x: pt.x,
        z: pt.z,
        headingRad: check?.valid ? check.resolvedHeadingRad : headingRad,
        valid: Boolean(check?.valid),
        snapped: Boolean(check?.snapped),
        snapDeltaDeg: check?.snapDeltaDeg || 0,
        corridorLengthM: FIXED_WING_SUPPORT_BASE_PROFILES.c130.lapes.corridorLengthM,
        corridorHalfWidthM: FIXED_WING_SUPPORT_BASE_PROFILES.c130.lapes.corridorHalfWidthM,
        reason: check?.reason || '',
      };
      return rt.v.activeSupportPreview;
    }
    if (targetingMode === 'c130_supply') {
      rt.v.activeSupportPreview = {
        mode: 'c130_supply',
        x: pt.x,
        z: pt.z,
        radiusM: FIXED_WING_SUPPORT_BASE_PROFILES.c130.supplyCrate.auraRadiusM,
      };
      return rt.v.activeSupportPreview;
    }
    if (targetingMode === 'c130_decoy') {
      rt.v.activeSupportPreview = {
        mode: 'c130_decoy',
        x: pt.x,
        z: pt.z,
        radiusM: FIXED_WING_SUPPORT_BASE_PROFILES.c130.decoyPod.soundRadiusM,
      };
      return rt.v.activeSupportPreview;
    }
    if (targetingMode === 'kc130_resupply') {
      rt.v.activeSupportPreview = {
        mode: 'kc130_resupply',
        x: pt.x,
        z: pt.z,
        radiusM: FIXED_WING_SUPPORT_BASE_PROFILES.kc130.supplyCrate.auraRadiusM,
      };
      return rt.v.activeSupportPreview;
    }
    if (targetingMode === 'mc130_special_ops') {
      rt.v.activeSupportPreview = {
        mode: 'mc130_special_ops',
        x: pt.x,
        z: pt.z,
        headingRad,
        radiusM: FIXED_WING_SUPPORT_BASE_PROFILES.mc130.landingRadiusM,
      };
      return rt.v.activeSupportPreview;
    }
    if (targetingMode === 'ea6b_ew_pulse') {
      rt.v.activeSupportPreview = {
        mode: 'ea6b_ew_pulse',
        x: pt.x,
        z: pt.z,
        radiusM: FIXED_WING_SUPPORT_BASE_PROFILES.ea6b.pulseRadiusM,
        durationSec: FIXED_WING_SUPPORT_BASE_PROFILES.ea6b.pulseDurationSec,
      };
      return rt.v.activeSupportPreview;
    }
    return null;
  }

  function releaseEscRegistration() {
    if (escHandle) {
      try { escHandle.unregister?.(); } catch {}
      escHandle = null;
    }
  }

  function registerEscLayer() {
    releaseEscRegistration();
    if (!escStack || typeof escStack.register !== 'function') return;
    escHandle = escStack.register('fw_support_panel', () => {
      if (targetingMode) {
        exitTargeting(true);
        return true;
      }
      if (openPanel) {
        closePopover();
        return true;
      }
      return false;
    });
  }

  function closePopover() {
    openPanel = null;
    if (popoverEl) popoverEl.hidden = true;
    btnC17El?.setAttribute('aria-expanded', 'false');
    btnC130El?.setAttribute('aria-expanded', 'false');
    btnC17El?.classList.remove('is-open');
    btnC130El?.classList.remove('is-open');
    if (!targetingMode) releaseEscRegistration();
  }

  function exitTargeting(silent = false) {
    const prev = targetingMode;
    targetingMode = null;
    dragStartScreen = null;
    dragAnchorWorld = null;
    isDraggingHeading = false;
    if (rt.v.activeSupportPreview && rt.v.activeSupportPreview.mode !== 'v22_downwash') {
      rt.v.activeSupportPreview = null;
    }
    document.body.classList.remove('is-fw-support-targeting');
    btnC17El?.classList.remove('is-targeting');
    btnC130El?.classList.remove('is-targeting');
    if (!openPanel) releaseEscRegistration();
    if (prev && !silent) {
      pushHudToast('已取消特种支援瞄准', '', 'var(--ui-state-select)');
    }
  }

  function enterTargeting(mode) {
    if (rt.v.interaction?.getState?.()?.mode === 'deploy') {
      rt.v.interaction.exitToPlay?.();
    }
    closePopover();
    targetingMode = mode;
    document.body.classList.add('is-fw-support-targeting');
    btnC17El?.classList.toggle('is-targeting', mode === 'c17');
    btnC130El?.classList.toggle('is-targeting', mode !== 'c17');
    registerEscLayer();

    const anchor = lastWorldPt || { x: state.center?.x || 0, z: state.center?.z || 85 };
    lastWorldPt = anchor;
    updateSupportPreview3D(anchor);

    const tips = {
      c17: ['C-17A 战略整排空降瞄准', '单点直投 / 按住拖线定航向 / R 键转角 · 附 2000m 扫雾走廊 · 右键取消'],
      c130_supply: ['C-130J 野战补给箱瞄准', '左键点选落点（700 物资池 · 60m 停稳修补 · 90s）· 右键取消'],
      c130_decoy: ['C-130J 重型声光诱饵舱瞄准', '左键投向迷雾或跑道（3s 启动 · 450m 强聚怪）· 右键取消'],
      c130_lapes: ['C-130J 低空投送区域', '绿灯放行 / 红灯拦截 · 遇障自动 ±30° 磁吸（按住 Alt 解除）· R 键转角'],
      kc130_resupply: ['KC-130J 前线补给瞄准', '左键点选补给落点（900 物资池 · 70m 停稳修补 · 120s）· 右键取消'],
      mc130_special_ops: ['MC-130H 特战投送瞄准', '左键点选低可见投送落点（HMMWV 侦察车）· 拖线定航向 · 右键取消'],
      ea6b_ew_pulse: ['EA-6B 电战压制瞄准', `左键点选干扰中心（${ewText}）· 右键取消`],
    };
    const [t, s] = tips[mode] || ['特种支援瞄准', '左键确认 · 右键取消'];
    pushHudToast(t, s, 'var(--ui-ch-plane)');
  }

  function renderPopover() {
    if (!popoverEl || !openPanel) return;
    const runner = getEcoRunner();
    const snap = runner?.getSnapshot?.() || { balance: 1000, c17Tickets: 1, c17CooldownSec: 0, c130CooldownSec: 0, sandboxInfinitePoints: false };
    const isInf = !shouldEnforceEconomy() || Boolean(snap.sandboxInfinitePoints);

    if (openPanel === 'c17') {
      const ev = evaluateC17Manifest(c17Items, {
        tickets: snap.c17Tickets,
        cooldownRemainingSec: snap.c17CooldownSec,
      });
      const short = isInf ? 0 : Math.max(0, ev.totalCost - (snap.balance || 0));
      const canLaunch = ev.valid && short <= 0;

      const presetsHtml = C17_PRESET_PLATOONS.map(p => `
        <button type="button" class="scv-fw-preset-btn${c17PresetId === p.id ? ' is-active' : ''}" data-c17-preset="${p.id}" title="${p.summary}">${p.name}</button>
      `).join('');

      const countsBySlug = new Map();
      for (const it of c17Items) countsBySlug.set(it.slug, (countsBySlug.get(it.slug) || 0) + 1);
      const rosterHtml = C17_CANDIDATE_ROSTER.map(cand => {
        const qty = countsBySlug.get(cand.slug) || 0;
        const unitCost = resolveUnitDeployCost(cand);
        const addDisabled = (ev.totalWeight + cand.weight > ev.maxWeight) || (cand.heavy && ev.heavyCount >= ev.maxHeavy);
        return `
          <div class="scv-fw-roster-row">
            <span class="scv-fw-roster-nm">${cand.name}<small>${cand.heavy ? '重甲8' : `重${cand.weight}`} · ${unitCost}</small></span>
            <span class="scv-fw-stepper">
              <button type="button" class="scv-fw-step-btn" data-c17-step="-1" data-slug="${cand.slug}" ${qty <= 0 ? 'disabled' : ''}>−</button>
              <b class="ui-mono">${qty}</b>
              <button type="button" class="scv-fw-step-btn" data-c17-step="1" data-slug="${cand.slug}" ${addDisabled ? 'disabled' : ''}>+</button>
            </span>
          </div>
        `;
      }).join('');

      const feeLabel = ev.useTicket
        ? '消耗战略券 · 0% 免运费'
        : `无券常规起飞费 +${ev.launchFee}（冷却 150s）`;
      const warnMsg = !ev.valid ? ev.reason : (short > 0 ? `点数不足（缺 ${short} 点）` : `较 V-22 省 ${ev.savedVsV22} 点 · 不占旋翼 8 槽`);

      popoverEl.innerHTML = `
        <div class="scv-fw-pop-head">
          <strong>C-17A 战略整排空降</strong>
          <span class="scv-fw-pop-meta ui-mono">容量 ${ev.totalWeight}/${ev.maxWeight} · 重甲 ${ev.heavyCount}/${ev.maxHeavy}</span>
          <button type="button" class="scv-fw-pop-close" data-fw-close>收起</button>
        </div>
        <div class="scv-fw-preset-row">${presetsHtml}</div>
        <div class="scv-fw-roster-list">${rosterHtml}</div>
        <div class="scv-fw-pop-foot">
          <div class="scv-fw-pop-summary">
            <b class="ui-mono">合计 ${ev.totalCost} 点</b>
            <small class="${!canLaunch ? 'is-warn' : ''}">${feeLabel} · ${warnMsg}</small>
          </div>
          <button type="button" class="ui-btn ui-btn--sm ui-btn--primary" data-fw-launch="c17" ${canLaunch ? '' : 'disabled'}>拉线空降</button>
        </div>
      `;
      popoverEl.hidden = false;
      return;
    }

    // C-130 一机三载荷浮层
    const activeDecoys = specialPayloads?.getActiveDecoyCount?.() || 0;
    const lapesVeh = getLapesVehicleObj();
    const ordSupply = evaluateC130SupportOrder({ payloadType: C130_PAYLOAD_TYPES.SUPPLY_CRATE, cooldownRemainingSec: snap.c130CooldownSec });
    const ordDecoy = evaluateC130SupportOrder({ payloadType: C130_PAYLOAD_TYPES.DECOY_POD, cooldownRemainingSec: snap.c130CooldownSec, activeDecoyCount: activeDecoys });
    const ordLapes = evaluateC130SupportOrder({ payloadType: C130_PAYLOAD_TYPES.LAPES, vehicle: lapesVeh, cooldownRemainingSec: snap.c130CooldownSec });
    const activeOrd = c130Payload === C130_PAYLOAD_TYPES.DECOY_POD
      ? ordDecoy
      : (c130Payload === C130_PAYLOAD_TYPES.LAPES ? ordLapes : ordSupply);
    const short = isInf ? 0 : Math.max(0, activeOrd.totalCost - (snap.balance || 0));
    const canLaunch = activeOrd.valid && short <= 0;
    const serviceCardsHtml = NEXT_FIXED_WING_SERVICES.map(service => {
      const order = runner?.quoteFixedWingService?.(service.id) || {
        valid: true,
        totalCost: FIXED_WING_SUPPORT_BASE_PROFILES[service.id === 'kc130_resupply' ? 'kc130' : (service.id === 'mc130_special_ops' ? 'mc130' : 'ea6b')]?.costBase || 0,
        reason: '',
      };
      const serviceShort = isInf ? 0 : Math.max(0, order.totalCost - (snap.balance || 0));
      const usable = order.valid && serviceShort <= 0;
      const cd = Math.max(0, Number(order.cooldownRemainingSec) || 0);
      return `
        <button type="button" class="scv-fw-service-card${nextServiceId === service.id ? ' is-active' : ''}" data-fw-service="${service.id}" style="--service-accent:${service.color}" ${usable ? '' : 'aria-disabled="true"'}>
          <span class="scv-fw-service-top"><b>${service.name}</b><span class="ui-mono">${order.totalCost} 点</span></span>
          <small>${service.detail} · ${cd > 0.1 ? `冷却 ${Math.ceil(cd)}s` : service.short}</small>
        </button>
      `;
    }).join('');

    const lapesChips = LAPES_CANDIDATES.map(v => `
      <button type="button" class="scv-fw-lapes-chip${v.slug === lapesVehicleSlug ? ' is-active' : ''}" data-lapes-slug="${v.slug}">${v.name}</button>
    `).join('');

    popoverEl.innerHTML = `
      <div class="scv-fw-pop-head">
        <strong>C-130J 前线特种支援</strong>
        <span class="scv-fw-pop-meta ui-mono">${snap.c130CooldownSec > 0.1 ? `冷却 ${Math.ceil(snap.c130CooldownSec)}s` : '共享 45s 就绪'}</span>
        <button type="button" class="scv-fw-pop-close" data-fw-close>收起</button>
      </div>
      <div class="scv-fw-payload-list">
        <button type="button" class="scv-fw-payload-card${c130Payload === 'supply_crate' ? ' is-active' : ''}" data-c130-payload="supply_crate">
          <span class="scv-fw-payload-top"><b>① 野战补给箱</b><span class="ui-mono is-safe">${ordSupply.totalCost} 点</span></span>
          <small>伞降绿烟 · 700 物资池 / 90s · 半径 60m 停稳友军快速补弹抢修</small>
        </button>
        <button type="button" class="scv-fw-payload-card${c130Payload === 'decoy_pod' ? ' is-active' : ''}" data-c130-payload="decoy_pod">
          <span class="scv-fw-payload-top"><b>② 重型声光诱饵舱</b><span class="ui-mono is-warn">${ordDecoy.totalCost} 点 · ${activeDecoys}/${ordDecoy.maxActiveDecoys}</span></span>
          <small>3s 启动 · 450m 强声源聚怪 28s · 320 装甲耐久（可被尸潮拆毁）</small>
        </button>
        <div class="scv-fw-payload-card${c130Payload === 'lapes' ? ' is-active' : ''}" data-c130-payload="lapes" role="button" tabindex="0">
          <span class="scv-fw-payload-top"><b>③ 低空投送（LAPES）</b><span class="ui-mono is-express">${ordLapes.totalCost} 点 (+45%)</span></span>
          <small>高于 V-22(${ordLapes.v22CompareTotal}) 防倒挂 · 120m 净空自动磁吸 + 滑行清扫</small>
          <div class="scv-fw-lapes-row">${lapesChips}</div>
        </div>
      </div>
      <div class="scv-fw-service-section">
        <div class="scv-fw-service-title"><span>第二批支援机服务</span><small class="ui-mono">独立冷却 · 空对空关闭</small></div>
        <div class="scv-fw-service-list">${serviceCardsHtml}</div>
      </div>
      <div class="scv-fw-pop-foot">
        <div class="scv-fw-pop-summary">
          <b class="ui-mono">合计 ${activeOrd.totalCost} 点</b>
          <small class="${!canLaunch ? 'is-warn' : ''}">${!activeOrd.valid ? activeOrd.reason : (short > 0 ? `点数不足（缺 ${short} 点）` : '起飞即锁定 · 不占旋翼 8 槽')}</small>
        </div>
        <button type="button" class="ui-btn ui-btn--sm ui-btn--primary" data-fw-launch="c130" ${canLaunch ? '' : 'disabled'}>进入投送</button>
      </div>
    `;
    popoverEl.hidden = false;
  }

  function togglePanel(which) {
    if (isHiddenByMode()) return null;
    if (targetingMode) exitTargeting(true);
    if (openPanel === which) {
      closePopover();
      return null;
    }
    openPanel = which;
    btnC17El?.setAttribute('aria-expanded', String(which === 'c17'));
    btnC130El?.setAttribute('aria-expanded', String(which === 'c130'));
    btnC17El?.classList.toggle('is-open', which === 'c17');
    btnC130El?.classList.toggle('is-open', which === 'c130');
    registerEscLayer();
    if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('click');
    renderPopover();
    return openPanel;
  }

  function syncDockUi() {
    if (!dockEl) return;
    const hide = isHiddenByMode();
    dockEl.hidden = hide;
    if (hide) return;

    const isGp = document.body.dataset.inputMode === 'gamepad';
    const kbd17 = dockEl.querySelector('[data-fw-kbd="c17"]');
    const kbd130 = dockEl.querySelector('[data-fw-kbd="c130"]');
    if (kbd17) kbd17.textContent = isGp ? `${COMMAND_KEYS.support}+←` : 'F1';
    if (kbd130) kbd130.textContent = isGp ? `${COMMAND_KEYS.support}+→` : 'F2';

    const snap = getEcoRunner()?.getSnapshot?.() || {
      c17Tickets: 1,
      c17CooldownSec: 0,
      c130CooldownSec: 0,
      kc130CooldownSec: 0,
      mc130CooldownSec: 0,
      ea6bCooldownSec: 0,
    };
    const tks = Math.max(0, Number(snap.c17Tickets) || 0);
    const cd17 = Math.max(0, Number(snap.c17CooldownSec) || 0);
    const cd130 = Math.max(0, Number(snap.c130CooldownSec) || 0);
    const c17Max = FIXED_WING_SUPPORT_BASE_PROFILES.c17.cooldownSec;
    const c130Max = FIXED_WING_SUPPORT_BASE_PROFILES.c130.cooldownSec;

    if (ticketEl) {
      ticketEl.textContent = tks > 0 ? `券×${tks}` : (cd17 > 0.1 ? `${Math.ceil(cd17)}s` : '+60起飞');
      ticketEl.classList.toggle('is-has-ticket', tks > 0);
      ticketEl.classList.toggle('is-cd', tks <= 0 && cd17 > 0.1);
    }
    if (c17SubEl) {
      c17SubEl.textContent = tks > 0 ? '免运 · 2000m扫雾' : (cd17 > 0.1 ? '战略冷却中' : '2000m扫雾 · 限1重');
    }
    if (c17CdBarEl) {
      c17CdBarEl.style.width = (tks <= 0 && cd17 > 0.1) ? `${Math.min(100, (cd17 / c17Max) * 100).toFixed(1)}%` : '0%';
    }

    if (c130BadgeEl) {
      c130BadgeEl.textContent = cd130 > 0.1 ? `${Math.ceil(cd130)}s` : '就绪';
      c130BadgeEl.classList.toggle('is-cd', cd130 > 0.1);
    }
    if (c130SubEl) {
      const decCnt = specialPayloads?.getActiveDecoyCount?.() || 0;
      const nextReady = [snap.kc130CooldownSec, snap.mc130CooldownSec, snap.ea6bCooldownSec].every(v => Number(v || 0) <= 0.1);
      c130SubEl.textContent = decCnt > 0
        ? `诱饵 ${decCnt}/2 · 补给/低空投送 · ${nextReady ? 'KC/MC/EA就绪' : '服务冷却中'}`
        : `补给 / 诱饵 / 低空投送 · ${nextReady ? 'KC/MC/EA就绪' : '服务冷却中'}`;
    }
    if (c130CdBarEl) {
      c130CdBarEl.style.width = cd130 > 0.1 ? `${Math.min(100, (cd130 / c130Max) * 100).toFixed(1)}%` : '0%';
    }
    if (openPanel && popoverEl && !popoverEl.hidden) {
      renderPopover();
    }
  }

  async function commitSupportAt(worldPt, overrideHeadingRad = null) {
    if (!targetingMode || !worldPt || !Number.isFinite(worldPt.x) || !Number.isFinite(worldPt.z)) {
      return { ok: false, reason: '无效目标落点' };
    }
    const mode = targetingMode;
    const useHeading = Number.isFinite(overrideHeadingRad) ? overrideHeadingRad : headingRad;
    const runner = getEcoRunner();
    const enforce = shouldEnforceEconomy();

    const commitNextFixedWingService = async (serviceMode) => {
      const service = NEXT_FIXED_WING_SERVICES.find(item => item.mode === serviceMode);
      if (!service) return { ok: false, reason: '未登记的第二批固定翼服务' };
      const fog = combatSystem?.fogOfWar || rt.v?.fogOfWar || rt.fogOfWar;
      if (serviceMode === ewProfile.serviceId && !fog?.addEwPulse) {
        pushHudToast('无法展开电战', '战场态势尚未就绪，请稍后重试', 'var(--ui-state-warn)');
        return { ok: false, reason: '战场态势尚未就绪' };
      }
      const serviceOrder = runner?.quoteFixedWingService?.(service.id);
      if (serviceOrder && !serviceOrder.valid) {
        pushHudToast('无法呼叫固定翼服务', serviceOrder.reason, 'var(--ui-state-warn)');
        return { ok: false, reason: serviceOrder.reason };
      }
      if (enforce && runner) {
        const spent = runner.trySpendForFixedWingService(service.id);
        if (!spent.ok) {
          pulseTopbarEconomyShortage();
          pushHudToast('增援点数不足', spent.reason || '无法支付固定翼服务订单', 'var(--ui-state-danger)');
          return { ok: false, reason: spent.reason };
        }
      }

      const aircraft = await combatSystem.deployVehicle(service.slug, worldPt, {
        fixedWingService: service.id,
        autoSelect: false,
        loadRealGlb: !rt.fastColdStartOnly,
        centerHint: state.center,
        inboundMode: 'edge',
        facingYaw: useHeading,
        skipSafeSpotSearch: true,
      });

      if (serviceMode === 'kc130_resupply') {
        const res = specialPayloads?.scheduleSupplyCrate?.({ targetPos: worldPt, serviceKind: 'kc130' });
        minimapEngine?.triggerDropZonePing?.([worldPt], '#38e5c0', 2800);
        pushHudToast('KC-130J 已接入前线补给', '补给箱伞降中 · 900 物资池 / 70m 停稳修补 / 120s', 'var(--ui-state-safe)');
        return { ok: Boolean(res?.ok), serviceId: service.id, aircraftId: aircraft?.unitId, payloadId: res?.id };
      }

      if (serviceMode === 'mc130_special_ops') {
        const drop = await combatSystem.deployVehicle('US_HMMWV_BASE', worldPt, {
          autoSelect: false,
          loadRealGlb: !rt.fastColdStartOnly,
          centerHint: state.center,
          inboundMode: 'airdrop',
          facingYaw: useHeading,
          skipSafeSpotSearch: true,
        });
        if (drop?.ok) {
          transportAirdrop?.scheduleAirdrop?.({
            unitId: drop.unitId,
            slug: drop.slug,
            iconKind: drop.iconKind,
            deployCategory: drop.deployCategory,
            preferredTier: FIXED_WING_SUPPORT_BASE_PROFILES.mc130.deliveryTier,
            targetPos: { x: worldPt.x, y: support?.heightAt?.(worldPt.x, worldPt.z) || 0, z: worldPt.z },
            facingYaw: useHeading,
            customYaw: useHeading,
            allowMerge: false,
            nowSec: rt.v.globalSimNowSec,
          });
        }
        minimapEngine?.triggerDropZonePing?.([worldPt], '#ff8c3a', 2800);
        pushHudToast('MC-130H 已开始特战投送', '低可见航线锁定 · HMMWV 侦察车正在进入投送走廊', 'var(--ui-ch-plane)');
        return { ok: Boolean(drop?.ok), serviceId: service.id, aircraftId: aircraft?.unitId, unitId: drop?.unitId };
      }

      fog.addEwPulse(worldPt.x, worldPt.z, ewProfile.pulseRadiusM, ewProfile.pulseStrength, {
        ringBoost: true, durationSec: ewProfile.pulseDurationSec, nowSec: rt.v.globalSimNowSec,
      });
      minimapEngine?.triggerDropZonePing?.([worldPt], '#b197fc', 3200);
      pushHudToast('EA-6B 已展开电战压制', `${ewText} · 保留精细迷雾`, 'var(--ui-ch-plane)');
      return { ok: true, serviceId: service.id, aircraftId: aircraft?.unitId };
    };

    if (mode === 'c17') {
      const ev = evaluateC17Manifest(c17Items, {
        tickets: runner?.getSnapshot?.()?.c17Tickets ?? 1,
        cooldownRemainingSec: runner?.getSnapshot?.()?.c17CooldownSec ?? 0,
      });
      if (!ev.valid) {
        pushHudToast('无法呼叫 C-17', ev.reason, 'var(--ui-state-warn)');
        return { ok: false, reason: ev.reason };
      }
      let usedTicket = ev.useTicket;
      if (enforce && runner) {
        const sp = runner.trySpendForC17Support(c17Items);
        if (!sp.ok) {
          pulseTopbarEconomyShortage();
          pushHudToast('增援点数不足', sp.reason || '无法支付 C-17 整排空降', 'var(--ui-state-danger)');
          return { ok: false, reason: sp.reason };
        }
        usedTicket = Boolean(sp.usedTicket);
      }

      const cos = Math.cos(useHeading);
      const sin = Math.sin(useHeading);
      const offsets = computeCorridorDropOffsets(c17Items.length, 24);
      const batchItems = [];
      for (let i = 0; i < c17Items.length; i += 1) {
        const it = c17Items[i];
        const off = offsets[i] || 0;
        const candX = worldPt.x + cos * off;
        const candZ = worldPt.z + sin * off;
        const safe = combatSystem.resolveSafeDeployPoint('ground', candX, candZ, { isExplicitPoint: true });
        const pt = safe?.ok ? { x: safe.x, z: safe.z } : { x: candX, z: candZ };
        const unitCost = resolveUnitDeployCost(it);
        const r = await combatSystem.deployVehicle(it.slug, pt, {
          autoSelect: i === 0,
          loadRealGlb: !rt.fastColdStartOnly,
          deferRealGlbMs: i * 90,
          centerHint: state.center,
          inboundMode: 'airdrop',
          facingYaw: useHeading,
          skipSafeSpotSearch: true,
        });
        if (!r?.ok) continue;
        const uRef = combatSystem.heroUnits.find(u => u.id === r.unitId);
        if (uRef) {
          uRef.deployCost = unitCost;
          if (uRef.deployInbound) {
            uRef.deployInbound.orderCost = {
              unitCostTotal: unitCost,
              freightCost: i === 0 ? ev.launchFee : 0,
              tier: 'c17',
              usedTicket,
            };
          }
        }
        batchItems.push({
          unitId: r.unitId,
          slug: r.slug,
          iconKind: r.iconKind,
          deployCategory: r.deployCategory,
          targetPos: { x: pt.x, y: support?.heightAt?.(pt.x, pt.z) || 0, z: pt.z },
          facingYaw: useHeading,
        });
      }
      if (batchItems.length > 0) {
        transportAirdrop.scheduleAirdropBatch({
          items: batchItems,
          preferredTier: 'c17',
          customYaw: useHeading,
          nowSec: rt.v.globalSimNowSec,
          bypassCargoManifest: true,
        });
        minimapEngine?.triggerDropZonePing?.(batchItems.map(b => b.targetPos), '#b197fc', 3000);
        pushHudToast(
          `C-17A 战略整排已升空（${batchItems.length} 辆）`,
          `${usedTicket ? '消耗战略券 · 免运费' : `起飞费 ${ev.launchFee}`} · 沿航线展开 2000m 迷雾侦察走廊`,
          'var(--ui-ch-plane)',
        );
      }
      exitTargeting(true);
      syncDockUi();
      return { ok: batchItems.length > 0, mode: 'c17', count: batchItems.length, usedTicket };
    }

    if (mode === 'kc130_resupply' || mode === 'mc130_special_ops' || mode === 'ea6b_ew_pulse') {
      const serviceRes = await commitNextFixedWingService(mode);
      if (serviceRes.ok) {
        exitTargeting(true);
        syncDockUi();
      }
      return { ...serviceRes, mode };
    }

    if (mode === 'c130_supply') {
      if (enforce && runner) {
        const sp = runner.trySpendForC130Support({ payloadType: C130_PAYLOAD_TYPES.SUPPLY_CRATE });
        if (!sp.ok) {
          pulseTopbarEconomyShortage();
          pushHudToast('无法呼叫野战补给箱', sp.reason || '点数不足或冷却中', 'var(--ui-state-danger)');
          return { ok: false, reason: sp.reason };
        }
      }
      const res = specialPayloads?.scheduleSupplyCrate?.({ targetPos: worldPt });
      minimapEngine?.triggerDropZonePing?.([worldPt], '#38e5c0', 2600);
      pushHudToast('C-130J 已空投野战补给箱', '绿烟伞降中 · 落地激活 700 物资池 / 60m 停稳友军修补', 'var(--ui-state-safe)');
      exitTargeting(true);
      syncDockUi();
      return { ok: Boolean(res?.ok), mode: 'c130_supply', id: res?.id };
    }

    if (mode === 'c130_decoy') {
      const activeDecoys = specialPayloads?.getActiveDecoyCount?.() || 0;
      if (enforce && runner) {
        const sp = runner.trySpendForC130Support({ payloadType: C130_PAYLOAD_TYPES.DECOY_POD, activeDecoyCount: activeDecoys });
        if (!sp.ok) {
          pulseTopbarEconomyShortage();
          pushHudToast('无法呼叫声光诱饵舱', sp.reason || '点数不足、冷却或已达 2 枚上限', 'var(--ui-state-danger)');
          return { ok: false, reason: sp.reason };
        }
      }
      const res = specialPayloads?.scheduleDecoyPod?.({ targetPos: worldPt });
      if (!res?.ok) {
        pushHudToast('无法投放声光诱饵舱', res?.reason || '已达并发上限', 'var(--ui-state-warn)');
        return { ok: false, reason: res?.reason };
      }
      minimapEngine?.triggerDropZonePing?.([worldPt], '#ffca4b', 2600);
      pushHudToast('C-130J 已空投重型声光诱饵舱', '落地 3s 后启动 450m 高分贝聚怪警报（持续 28s）', 'var(--ui-state-warn)');
      exitTargeting(true);
      syncDockUi();
      return { ok: true, mode: 'c130_decoy', id: res.id };
    }

    // C-130 LAPES 5m 强投
    const check = evaluateCurrentLapesAt(worldPt);
    if (!check?.valid) {
      pushHudToast('低空投送区域有障碍', check?.reason || '120m 直线跑道撞击建筑或地形过陡', 'var(--ui-state-danger)');
      return { ok: false, reason: check?.reason || '净空走廊受阻' };
    }
    const veh = getLapesVehicleObj();
    if (enforce && runner) {
      const sp = runner.trySpendForC130Support({ payloadType: C130_PAYLOAD_TYPES.LAPES, vehicle: veh });
      if (!sp.ok) {
        pulseTopbarEconomyShortage();
        pushHudToast('无法呼叫 低空投送', sp.reason || '点数不足或冷却中', 'var(--ui-state-danger)');
        return { ok: false, reason: sp.reason };
      }
    }
    const unitCost = resolveUnitDeployCost(veh);
    const resolvedYaw = check.resolvedHeadingRad;
    const r = await combatSystem.deployVehicle(veh.slug, worldPt, {
      autoSelect: true,
      loadRealGlb: !rt.fastColdStartOnly,
      centerHint: state.center,
      inboundMode: 'airdrop',
      facingYaw: resolvedYaw,
      skipSafeSpotSearch: true,
    });
    if (r?.ok) {
      const uRef = combatSystem.heroUnits.find(u => u.id === r.unitId);
      if (uRef) {
        uRef.deployCost = unitCost;
        if (uRef.deployInbound) {
          uRef.deployInbound.orderCost = { unitCostTotal: unitCost, freightCost: Math.round(unitCost * 0.45), tier: 'c130', usedTicket: false };
        }
      }
      transportAirdrop.scheduleAirdrop({
        unitId: r.unitId,
        slug: r.slug,
        iconKind: r.iconKind,
        deployCategory: r.deployCategory,
        preferredTier: 'c130',
        targetPos: { x: worldPt.x, y: support?.heightAt?.(worldPt.x, worldPt.z) || 0, z: worldPt.z },
        facingYaw: resolvedYaw,
        customYaw: resolvedYaw,
        allowMerge: false,
        nowSec: rt.v.globalSimNowSec,
      });
      minimapEngine?.triggerDropZonePing?.([worldPt], '#c4b5fd', 2600);
      const snapTxt = check.snapped ? ` · 已磁吸 ${check.snapDeltaDeg > 0 ? '+' : ''}${check.snapDeltaDeg}° 避障` : '';
      pushHudToast(`C-130J 低空投送：${veh.name}`, `低空投送后滑行${snapTxt}`, 'var(--ui-ch-plane)');
    }
    exitTargeting(true);
    syncDockUi();
    return { ok: Boolean(r?.ok), mode: 'c130_lapes', unitId: r?.unitId, snapped: check.snapped };
  }

  function queryCanvasWorld(clientX, clientY) {
    const canvas = renderer?.domElement;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const hit = rt.v.interaction?.adapter?.queryGroundAt?.(lx, ly);
    return hit?.point && Number.isFinite(hit.point.x) ? hit.point : null;
  }

  const publicApi = {
    togglePanel,
    closeAll: () => { exitTargeting(true); closePopover(); },
    enterTargeting,
    exitTargeting,
    commitAt: commitSupportAt,
    isTargeting: () => Boolean(targetingMode),
    rotateHeading: (deltaRad) => {
      if (!targetingMode) return;
      headingRad += Number(deltaRad) || 0;
      updateSupportPreview3D();
    },
    selectC17Preset: (id) => {
      const hit = C17_PRESET_PLATOONS.find(p => p.id === id);
      if (!hit) return false;
      c17PresetId = hit.id;
      c17Items = hit.items.map(it => ({ ...it }));
      renderPopover();
      return true;
    },
    selectC130Payload: (mode, vehicleSlug = null) => {
      c130Payload = mode;
      if (vehicleSlug && LAPES_CANDIDATES.some(v => v.slug === vehicleSlug)) lapesVehicleSlug = vehicleSlug;
      renderPopover();
    },
    selectNextService: (serviceId) => {
      if (!NEXT_FIXED_WING_SERVICES.some(service => service.id === serviceId)) return false;
      nextServiceId = serviceId;
      renderPopover();
      return true;
    },
    syncUi: syncDockUi,
    getState: () => ({
      openPanel,
      targetingMode,
      c17PresetId,
      c17Items: c17Items.map(it => it.slug),
      c130Payload,
      lapesVehicleSlug,
      nextServiceId,
      headingRad,
      activePreview: rt.v.activeSupportPreview,
      specialPayloads: specialPayloads?.getSnapshot?.() || null,
    }),
  };

  rt.fwSupport = publicApi;
  rt.fn.syncFixedWingSupportUi = syncDockUi;

  return {
    mount() {
      btnC17El?.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        togglePanel('c17');
      });
      btnC130El?.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        togglePanel('c130');
      });

      popoverEl?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (ev.target?.closest?.('[data-fw-close]')) {
          closePopover();
          return;
        }
        const presetBtn = ev.target?.closest?.('[data-c17-preset]');
        if (presetBtn) {
          publicApi.selectC17Preset(presetBtn.dataset.c17Preset);
          return;
        }
        const stepBtn = ev.target?.closest?.('[data-c17-step]');
        if (stepBtn && !stepBtn.disabled) {
          const slug = stepBtn.dataset.slug;
          const delta = Number(stepBtn.dataset.c17Step) || 0;
          if (delta > 0) {
            const cand = C17_CANDIDATE_ROSTER.find(c => c.slug === slug);
            if (cand) {
              c17Items.push({ slug: cand.slug, name: cand.name, iconKind: cand.iconKind });
              c17PresetId = 'custom';
            }
          } else if (delta < 0) {
            const idx = c17Items.findIndex(it => it.slug === slug);
            if (idx >= 0) {
              c17Items.splice(idx, 1);
              c17PresetId = 'custom';
            }
          }
          renderPopover();
          return;
        }
        const lapesChip = ev.target?.closest?.('[data-lapes-slug]');
        if (lapesChip) {
          lapesVehicleSlug = lapesChip.dataset.lapesSlug;
          c130Payload = C130_PAYLOAD_TYPES.LAPES;
          renderPopover();
          return;
        }
        const serviceCard = ev.target?.closest?.('[data-fw-service]');
        if (serviceCard) {
          const service = NEXT_FIXED_WING_SERVICES.find(item => item.id === serviceCard.dataset.fwService);
          if (service) {
            nextServiceId = service.id;
            enterTargeting(service.mode);
          }
          return;
        }
        const payloadCard = ev.target?.closest?.('[data-c130-payload]');
        if (payloadCard) {
          c130Payload = payloadCard.dataset.c130Payload;
          renderPopover();
          return;
        }
        const launchBtn = ev.target?.closest?.('[data-fw-launch]');
        if (launchBtn && !launchBtn.disabled) {
          const kind = launchBtn.dataset.fwLaunch;
          if (kind === 'c17') {
            enterTargeting('c17');
          } else {
            const mapMode = c130Payload === C130_PAYLOAD_TYPES.DECOY_POD
              ? 'c130_decoy'
              : (c130Payload === C130_PAYLOAD_TYPES.LAPES ? 'c130_lapes' : 'c130_supply');
            enterTargeting(mapMode);
          }
        }
      });

      // F1 / F2 呼出双胶囊 + 瞄准态 R 键旋转航向 + Alt 临时关闭 LAPES 自动磁吸
      window.addEventListener('keydown', (ev) => {
        if (ev.key === 'Alt') {
          altHeld = true;
          if (targetingMode === 'c130_lapes') updateSupportPreview3D();
        }
        if (state.paused || isHiddenByMode()) return;
        const tag = ev.target?.tagName?.toLowerCase?.() || '';
        if (tag === 'input' || tag === 'textarea') return;
        if (ev.code === 'F1') {
          ev.preventDefault();
          togglePanel('c17');
          return;
        }
        if (ev.code === 'F2') {
          ev.preventDefault();
          togglePanel('c130');
          return;
        }
        if (targetingMode && ev.key.toLowerCase() === 'r') {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          headingRad += (ev.shiftKey ? -15 : 15) * (Math.PI / 180);
          updateSupportPreview3D();
        }
      }, true);

      window.addEventListener('keyup', (ev) => {
        if (ev.key === 'Alt') {
          altHeld = false;
          if (targetingMode === 'c130_lapes') updateSupportPreview3D();
        }
      });

      // 画布交互：特种支援单点直投 / 按住拖线 >15px 自由定角 + PLAY 态右键在途信标紧急撤单
      const canvas = renderer?.domElement;
      if (canvas) {
        canvas.addEventListener('pointerdown', (ev) => {
          if (targetingMode) {
            if (ev.button === 2) {
              ev.preventDefault();
              ev.stopImmediatePropagation();
              exitTargeting(false);
              return;
            }
            if (ev.button === 0) {
              const pt = queryCanvasWorld(ev.clientX, ev.clientY);
              if (!pt) return;
              ev.preventDefault();
              ev.stopImmediatePropagation();
              dragStartScreen = { x: ev.clientX, y: ev.clientY };
              dragAnchorWorld = pt;
              lastWorldPt = pt;
              isDraggingHeading = false;
              updateSupportPreview3D(pt);
            }
            return;
          }
          // PLAY 态右键点击在途落点信标 → 紧急撤单（退车价、扣沉没运费）
          if (ev.button === 2 && rt.v.interaction?.getState?.()?.mode === 'play') {
            const pt = queryCanvasWorld(ev.clientX, ev.clientY);
            if (pt) {
              const res = rt.fn.tryCancelInboundBeaconAt?.(pt, 36);
              if (res?.handled) {
                ev.preventDefault();
                ev.stopImmediatePropagation();
              }
            }
          }
        }, true);

        canvas.addEventListener('pointermove', (ev) => {
          if (!targetingMode) return;
          const pt = queryCanvasWorld(ev.clientX, ev.clientY);
          if (!pt) return;
          if (dragStartScreen && dragAnchorWorld) {
            const pxDist = Math.hypot(ev.clientX - dragStartScreen.x, ev.clientY - dragStartScreen.y);
            if (pxDist > 15) {
              isDraggingHeading = true;
              const dx = pt.x - dragAnchorWorld.x;
              const dz = pt.z - dragAnchorWorld.z;
              if (Math.hypot(dx, dz) > 2) {
                headingRad = Math.atan2(dz, dx);
              }
            }
            updateSupportPreview3D(dragAnchorWorld);
          } else {
            lastWorldPt = pt;
            updateSupportPreview3D(pt);
          }
        });

        canvas.addEventListener('pointerup', (ev) => {
          if (!targetingMode || ev.button !== 0 || !dragAnchorWorld) return;
          ev.preventDefault();
          ev.stopImmediatePropagation();
          const commitPt = dragAnchorWorld;
          dragStartScreen = null;
          dragAnchorWorld = null;
          isDraggingHeading = false;
          commitSupportAt(commitPt, headingRad);
        }, true);
      }

      syncDockUi();
    },
  };
}
