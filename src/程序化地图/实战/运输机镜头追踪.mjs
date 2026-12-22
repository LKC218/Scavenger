// 运输机镜头锁定追踪、小地图/三维点选、交接与自动追踪切换模块
import { createHudIconSvg } from '../../界面规范/图标与标绘.mjs';
import { worldToMinimapPx } from '../战术小地图.mjs';

export const AIRFLIGHT_FOLLOW_PREFIX = 'airflight:';

export function registerTransportCameraModule(rt) {
  const { state, dom } = rt;
  const syncCombatHud = (...args) => rt.fn.syncCombatHud?.(...args);
  const pushHudToast = (...args) => rt.fn.pushHudToast?.(...args);

  let activeLock = null;
  let hoveredFlightId = null;

  function isExternalFollowTarget(id) {
    return typeof id === 'string' && id.startsWith(AIRFLIGHT_FOLLOW_PREFIX);
  }

  function makeFollowKey(flightId) {
    return `${AIRFLIGHT_FOLLOW_PREFIX}${flightId}`;
  }

  const getTransportAirdrop = () => rt.transportAirdrop || rt.v.activeTransportAirdropRef || null;
  const getCombatSystem = () => rt.combatSystem || rt.v.activeCombatSystemRef || null;
  const getMinimapEngine = () => rt.minimapEngine || null;

  function resolveTelemetryIndex() {
    const list = getTransportAirdrop()?.getFlightTelemetryList?.() || [];
    const byId = new Map();
    for (const fl of list) {
      if (fl?.flightId) byId.set(fl.flightId, fl);
    }
    return { list, byId };
  }

  function resolveCanonicalFlight(flight, byId) {
    if (!flight) return null;
    if (flight.tandemLeaderId && byId.has(flight.tandemLeaderId)) {
      const lead = byId.get(flight.tandemLeaderId);
      if (lead && !lead.isEgressing && !flight.isEgressing) {
        return lead;
      }
    }
    return flight;
  }

  function buildFlightAnchor(flight, byId) {
    if (!flight?.pos) return null;
    const role = flight.aircraftClass === 'fixed_wing' ? 'fixed_wing' : 'helicopter';
    if (flight.tandemPartnerId && byId.has(flight.tandemPartnerId)) {
      const partner = byId.get(flight.tandemPartnerId);
      if (partner?.pos && !flight.isEgressing && !partner.isEgressing) {
        return {
          x: (flight.pos.x + partner.pos.x) * 0.5,
          y: (flight.pos.y + partner.pos.y) * 0.5,
          z: (flight.pos.z + partner.pos.z) * 0.5,
          role,
        };
      }
    }
    return {
      x: flight.pos.x,
      y: flight.pos.y,
      z: flight.pos.z,
      role,
    };
  }

  function pickPreferredLockSpan(flight) {
    const curSpan = Number(rt.v.interaction?.cameraCtrl?.camTarget?.span ?? state.span) || 135;
    if (flight?.aircraftClass === 'fixed_wing') {
      return curSpan > 280 ? 225 : Math.max(145, curSpan);
    }
    if (flight?.tandemPartnerId || flight?.tandemRole) {
      return curSpan > 235 ? 180 : Math.max(120, curSpan);
    }
    return curSpan > 200 ? 150 : Math.max(100, curSpan);
  }

  function getActiveLockIfAlive() {
    if (!activeLock) return null;
    const curFollow = rt.v.interaction?.cameraCtrl?.getFollowUnitId?.() || null;
    if (curFollow !== activeLock.followKey) {
      activeLock = null;
      return null;
    }
    return activeLock;
  }

  function findFlightIdByUnitId(unitId) {
    if (!unitId) return null;
    const uRef = (getCombatSystem()?.heroUnits || []).find(u => u && u.id === unitId);
    if (uRef?.deployInbound?.flightId) return uRef.deployInbound.flightId;
    const { list, byId } = resolveTelemetryIndex();
    for (const fl of list) {
      const match = (fl.drops || []).some(d => d?.unitId === unitId);
      if (match) {
        const canon = resolveCanonicalFlight(fl, byId);
        return canon?.flightId || fl.flightId;
      }
    }
    return null;
  }

  function syncHoverCursor(nextHoverId) {
    hoveredFlightId = nextHoverId || null;
    const hostEl = rt.host || dom?.host || (typeof document !== 'undefined' ? document.getElementById('canvas-host') : null);
    if (hostEl?.dataset) {
      hostEl.dataset.scvTransportHover = hoveredFlightId ? '1' : '0';
    }
  }

  function lockTransportFlight(flightId, { mode = 'aircraft', linkedUnitIds = [], source = 'manual', silent = false } = {}) {
    if (!flightId || !rt.v.interaction?.cameraCtrl) return null;
    const { byId } = resolveTelemetryIndex();
    const rawFl = byId.get(flightId);
    const canon = resolveCanonicalFlight(rawFl, byId);
    if (!canon) return null;

    const unitSet = new Set(Array.isArray(linkedUnitIds) ? linkedUnitIds.filter(Boolean) : []);
    for (const d of canon.drops || []) {
      if (d?.unitId && !d.released) unitSet.add(d.unitId);
    }

    const followKey = makeFollowKey(canon.flightId);
    const alreadyLocked = activeLock?.followKey === followKey && rt.v.interaction.cameraCtrl.getFollowUnitId?.() === followKey;
    const isTandem = Boolean(canon.tandemPartnerId && byId.has(canon.tandemPartnerId) && !canon.isEgressing);
    const labelBase = `${canon.label || canon.tier || '运输机'}${isTandem ? ' 联吊' : ''}`;

    if (alreadyLocked) {
      if (mode === 'delivery' && unitSet.size > 0) {
        for (const uid of unitSet) activeLock.linkedUnitIds.add(uid);
        activeLock.mode = 'delivery';
      }
      rt.v.interaction.cameraCtrl.resetFollowOffset?.();
      if (!silent) {
        pushHudToast(`镜头正在跟随${labelBase}`, 'Q/E 旋转 · 滚轮缩放 · 按 G 停止跟随', 'var(--ui-state-select)');
      }
      syncCombatHud();
      return followKey;
    }

    activeLock = {
      followKey,
      flightId: canon.flightId,
      mode: mode === 'delivery' ? 'delivery' : 'aircraft',
      linkedUnitIds: unitSet,
      label: labelBase,
      tier: canon.tier || '',
      aircraftClass: canon.aircraftClass || 'rotorcraft',
      tandem: isTandem,
      source,
    };

    const targetSpan = pickPreferredLockSpan(canon);
    rt.v.interaction.cameraCtrl.setFollowUnit(followKey, { notify: true, targetSpan });
    syncHoverCursor(null);

    if (!silent) {
      const desc = activeLock.mode === 'delivery'
        ? '着陆后自动移交至该地面单位 · F 归中 · G 解除'
        : '全程追踪（含离场出界自动解除） · F 归中 · G 解除';
      const tone = canon.aircraftClass === 'fixed_wing' ? 'var(--ui-ch-plane)' : 'var(--ui-ch-heli)';
      pushHudToast(`已锁定运输机：${labelBase}`, desc, tone);
    }
    syncCombatHud();
    return followKey;
  }

  function lockTransportByUnitId(unitId, { silent = false } = {}) {
    const fid = findFlightIdByUnitId(unitId);
    if (!fid) return null;
    return lockTransportFlight(fid, {
      mode: 'delivery',
      linkedUnitIds: [unitId],
      source: 'deck_eye',
      silent,
    });
  }

  function unlockTransportFollow({ notify = true, silent = false, toastTitle = null, toastDesc = '' } = {}) {
    const prev = activeLock;
    activeLock = null;
    if (rt.v.interaction?.cameraCtrl && isExternalFollowTarget(rt.v.interaction.cameraCtrl.getFollowUnitId?.())) {
      rt.v.interaction.cameraCtrl.stopFollowing({ notify });
    }
    if (!silent && toastTitle) {
      pushHudToast(toastTitle, toastDesc, 'var(--ui-state-select)');
    }
    if (prev) syncCombatHud();
  }

  function getExtraUnitFocus(id) {
    if (!isExternalFollowTarget(id)) return null;
    const flightId = id.slice(AIRFLIGHT_FOLLOW_PREFIX.length);
    const { byId } = resolveTelemetryIndex();
    const raw = byId.get(flightId);
    if (!raw) return null;
    const canon = resolveCanonicalFlight(raw, byId);
    return buildFlightAnchor(canon || raw, byId);
  }

  function stepTransportTracker() {
    if (!activeLock) return;
    const { byId } = resolveTelemetryIndex();
    const fl = byId.get(activeLock.flightId);
    const curFollow = rt.v.interaction?.cameraCtrl?.getFollowUnitId?.() || null;
    if (!fl) {
      const prev = activeLock;
      activeLock = null;
      if (isExternalFollowTarget(curFollow)) {
        rt.v.interaction?.cameraCtrl?.stopFollowing?.({ notify: true });
      }
      if (prev.mode === 'aircraft') {
        pushHudToast(`${prev.label || '运输机'} 已飞离战区边界`, '已自动解除运输机镜头锁定', 'var(--ui-state-select)');
      } else {
        pushHudToast('空投航线已结束', '已自动解除镜头锁定', 'var(--ui-state-select)');
      }
      syncCombatHud();
      return;
    }
    if (curFollow && curFollow !== activeLock.followKey) {
      activeLock = null;
      syncCombatHud();
    }
  }

  function onUnitArrived(unit) {
    if (!unit?.id) return;
    const lock = getActiveLockIfAlive();
    if (!lock || lock.mode !== 'delivery') return;
    const matched = lock.linkedUnitIds.has(unit.id)
      || (unit.lastAirdropFlightId && unit.lastAirdropFlightId === lock.flightId);
    if (!matched) return;

    activeLock = null;
    const inter = rt.v.interaction;
    if (!inter) return;
    inter.cameraCtrl?.stopFollowing?.({ notify: false });
    inter.setSelection?.([unit.id], { silent: true });
    inter.toggleFollow?.();
    syncCombatHud();
  }

  function onUnitCancelledOrRemoved(unitId) {
    if (!unitId) return;
    const lock = getActiveLockIfAlive();
    if (!lock) return;
    lock.linkedUnitIds.delete(unitId);
    if (lock.mode !== 'delivery') return;
    const hasLockedInbound = (getCombatSystem()?.heroUnits || []).some(
      u => u && !u.evacuated && u.deployInbound?.locked && lock.linkedUnitIds.has(u.id),
    );
    if (!hasLockedInbound && lock.linkedUnitIds.size === 0) {
      unlockTransportFollow({
        notify: true,
        toastTitle: '空投任务已撤消',
        toastDesc: '已自动解除运输机镜头锁定',
      });
    }
  }

  function onAirdropDispatched({ flightIds = [], unitIds = [] } = {}) {
    if (!rt.v.autoFollowTransport || !Array.isArray(flightIds) || !flightIds.length) return null;
    const targetFlightId = flightIds[flightIds.length - 1];
    return lockTransportFlight(targetFlightId, {
      mode: 'delivery',
      linkedUnitIds: unitIds,
      source: 'auto_deploy',
      silent: false,
    });
  }

  function pickFlightAtLocalPt(localX, localY) {
    if (!Number.isFinite(localX) || !Number.isFinite(localY) || !rt.v.interaction?.projectWorld) return null;
    const { list, byId } = resolveTelemetryIndex();
    let best = null;
    let bestScore = Infinity;
    for (const fl of list) {
      if (!fl?.pos) continue;
      const scr = rt.v.interaction.projectWorld(fl.pos.x, fl.pos.y, fl.pos.z);
      if (!scr?.visible) continue;
      const ppm = Number(scr.ppm) || 1.0;
      const bodyRadiusM = fl.aircraftClass === 'fixed_wing' ? 14 : 9.5;
      const hitRadiusPx = Math.max(22, Math.min(68, bodyRadiusM * ppm + 10));
      const d = Math.hypot(scr.x - localX, scr.y - localY);
      if (d <= hitRadiusPx) {
        const canon = resolveCanonicalFlight(fl, byId);
        const egressPenalty = fl.isEgressing ? 6 : 0;
        const score = d + egressPenalty;
        if (score < bestScore) {
          bestScore = score;
          best = canon || fl;
        }
      }
    }
    return best;
  }

  function sampleHoverTransportFlight(localX, localY) {
    if (localX === null || localY === null || !Number.isFinite(localX) || !Number.isFinite(localY)) {
      syncHoverCursor(null);
      return null;
    }
    const hit = pickFlightAtLocalPt(localX, localY);
    syncHoverCursor(hit?.flightId || null);
    return hoveredFlightId;
  }

  function tryClickTransportFlight(localPt) {
    if (!localPt) return { handled: false };
    const hit = pickFlightAtLocalPt(localPt.x, localPt.y);
    if (!hit) return { handled: false };
    const followKey = lockTransportFlight(hit.flightId, {
      mode: 'aircraft',
      source: 'canvas_click',
    });
    return { handled: Boolean(followKey), result: [] };
  }

  function tryClickMinimapTransport(ev, _worldPt, minimapBox) {
    const mmEngine = getMinimapEngine();
    if (!ev || !minimapBox || !mmEngine?.getViewportWorldBounds) return false;
    const rect = minimapBox.getBoundingClientRect();
    if (!rect || rect.width < 8 || rect.height < 8) return false;
    const clickX = ev.clientX - rect.left;
    const clickY = ev.clientY - rect.top;
    const vp = mmEngine.getViewportWorldBounds(state);
    const { list, byId } = resolveTelemetryIndex();

    let best = null;
    let bestDist = 15.5;
    for (const fl of list) {
      if (!fl?.pos) continue;
      const mp = worldToMinimapPx(fl.pos.x, fl.pos.z, vp, rect.width, rect.height);
      const d = Math.hypot(mp.x - clickX, mp.y - clickY);
      if (d <= bestDist) {
        bestDist = d;
        best = resolveCanonicalFlight(fl, byId) || fl;
      }
    }
    if (!best) return false;
    const hasLockedDrops = (best.drops || []).some(d => d && !d.released);
    const lockMode = !best.isEgressing && hasLockedDrops ? 'delivery' : 'aircraft';
    return Boolean(lockTransportFlight(best.flightId, {
      mode: lockMode,
      linkedUnitIds: (best.drops || []).map(d => d?.unitId).filter(Boolean),
      source: 'minimap_click',
    }));
  }

  function tryFallbackFollowTransport() {
    const { list, byId } = resolveTelemetryIndex();
    if (!list.length) return null;
    const inboundCandidate = [...list].reverse().find(fl => !fl.isEgressing) || list[list.length - 1];
    const canon = resolveCanonicalFlight(inboundCandidate, byId);
    if (!canon) return null;
    const unitIds = (canon.drops || []).filter(d => d && !d.released).map(d => d.unitId).filter(Boolean);
    return lockTransportFlight(canon.flightId, {
      mode: unitIds.length > 0 && !canon.isEgressing ? 'delivery' : 'aircraft',
      linkedUnitIds: unitIds,
      source: 'hotkey_fallback',
    });
  }

  function buildFlightOverlayItem(flightId, isLocked, byId) {
    const fl = byId.get(flightId);
    if (!fl || !rt.v.interaction?.projectWorld) return null;
    const scr = rt.v.interaction.projectWorld(fl.pos.x, fl.pos.y, fl.pos.z);
    if (!scr?.visible) return null;
    let partnerPt = null;
    if (fl.tandemPartnerId && byId.has(fl.tandemPartnerId)) {
      const partner = byId.get(fl.tandemPartnerId);
      if (partner?.pos && !fl.isEgressing && !partner.isEgressing) {
        const ps = rt.v.interaction.projectWorld(partner.pos.x, partner.pos.y, partner.pos.z);
        if (ps?.visible) partnerPt = ps;
      }
    }
    const baseName = fl.label || fl.tier || '运输机';
    const etaSuffix = (!fl.isEgressing && Number(fl.remainSec) > 0) ? ` ${Math.max(1, Math.ceil(fl.remainSec))}s` : '';
    const label = isLocked
      ? `${baseName}${fl.tandemPartnerId ? ' 联吊' : ''} · 跟随${etaSuffix}`
      : `${baseName} · 点击跟随`;
    return {
      flightId: fl.flightId,
      locked: isLocked,
      screenPt: scr,
      partnerPt,
      radiusPx: fl.aircraftClass === 'fixed_wing' ? 32 : 24,
      label,
    };
  }

  function getTransportOverlaySnapshot() {
    const lock = getActiveLockIfAlive();
    const lockId = lock?.flightId || null;
    const hoverId = (hoveredFlightId && hoveredFlightId !== lockId) ? hoveredFlightId : null;
    if (!lockId && !hoverId) return null;
    const { byId } = resolveTelemetryIndex();
    return {
      locked: lockId ? buildFlightOverlayItem(lockId, true, byId) : null,
      hovered: hoverId ? buildFlightOverlayItem(hoverId, false, byId) : null,
    };
  }

  function isUnitTransportLocked(unitId) {
    const lock = getActiveLockIfAlive();
    if (!lock || !unitId) return false;
    if (lock.linkedUnitIds.has(unitId)) return true;
    const uRef = (getCombatSystem()?.heroUnits || []).find(u => u && u.id === unitId);
    if (uRef?.deployInbound?.flightId && uRef.deployInbound.flightId === lock.flightId) return true;
    return false;
  }

  function getTransportLockState() {
    const lock = getActiveLockIfAlive();
    if (!lock) {
      return {
        locked: false,
        followKey: null,
        flightId: null,
        mode: null,
        label: '',
        tier: '',
        aircraftClass: '',
        tandem: false,
        remainSec: 0,
        phase: null,
        isEgressing: false,
        linkedUnitIds: [],
        autoFollowTransport: Boolean(rt.v.autoFollowTransport),
      };
    }
    const { byId } = resolveTelemetryIndex();
    const fl = byId.get(lock.flightId);
    return {
      locked: true,
      followKey: lock.followKey,
      flightId: lock.flightId,
      mode: lock.mode,
      label: lock.label,
      tier: lock.tier,
      aircraftClass: lock.aircraftClass,
      tandem: lock.tandem,
      remainSec: Number(fl?.remainSec || 0),
      phase: fl?.flightPhase || fl?.phase || null,
      isEgressing: Boolean(fl?.isEgressing),
      linkedUnitIds: [...lock.linkedUnitIds],
      autoFollowTransport: Boolean(rt.v.autoFollowTransport),
    };
  }

  function syncAutoFollowButtonUi() {
    const btn = document.getElementById('btn-deploy-autofollow');
    if (!btn) return;
    const on = Boolean(rt.v.autoFollowTransport);
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on
      ? '已开启自动跟随运输机，点击关闭'
      : '点击开启，之后每次呼叫空投时镜头会跟随运输机';
  }

  function setAutoFollowTransport(enabled, { quiet = false } = {}) {
    rt.v.autoFollowTransport = Boolean(enabled);
    syncAutoFollowButtonUi();
    if (!quiet) {
      pushHudToast(
        rt.v.autoFollowTransport ? '已开启自动跟随运输机' : '已关闭自动跟随运输机',
        rt.v.autoFollowTransport ? '呼叫空投后，镜头会跟随运输机' : '点击在途单位的跟随按钮或运输机可手动跟随',
        'var(--ui-state-select)',
      );
    }
    syncCombatHud();
    return rt.v.autoFollowTransport;
  }

  function mount() {
    rt.v.autoFollowTransport = Boolean(rt.v.autoFollowTransport);
    const btn = document.getElementById('btn-deploy-autofollow');
    if (btn && !btn.dataset.mounted) {
      btn.dataset.mounted = '1';
      btn.innerHTML = '';
      btn.appendChild(createHudIconSvg('focus', 12));
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        setAutoFollowTransport(!rt.v.autoFollowTransport);
      });
      syncAutoFollowButtonUi();
    }
  }

  rt.fn.isExternalFollowTarget = isExternalFollowTarget;
  rt.fn.isTransportLocked = () => Boolean(getActiveLockIfAlive());
  rt.fn.isUnitTransportLocked = isUnitTransportLocked;
  rt.fn.getTransportLockState = getTransportLockState;
  rt.fn.lockTransportFlight = lockTransportFlight;
  rt.fn.lockTransportByUnitId = lockTransportByUnitId;
  rt.fn.unlockTransportFollow = unlockTransportFollow;
  rt.fn.getExtraUnitFocus = getExtraUnitFocus;
  rt.fn.stepTransportTracker = stepTransportTracker;
  rt.fn.onUnitArrived = onUnitArrived;
  rt.fn.onUnitCancelledOrRemoved = onUnitCancelledOrRemoved;
  rt.fn.onAirdropDispatched = onAirdropDispatched;
  rt.fn.tryClickTransportFlight = tryClickTransportFlight;
  rt.fn.sampleHoverTransportFlight = sampleHoverTransportFlight;
  rt.fn.tryClickMinimapTransport = tryClickMinimapTransport;
  rt.fn.tryFallbackFollowTransport = tryFallbackFollowTransport;
  rt.fn.getTransportOverlaySnapshot = getTransportOverlaySnapshot;
  rt.fn.setAutoFollowTransport = setAutoFollowTransport;

  return { mount };
}
