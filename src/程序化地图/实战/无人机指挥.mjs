// 指令卡、轮盘、地图与开发面板共用同一套观察区命令，视野只从迷雾引擎读取。
import { reconSweepLabel } from '../无人机巡逻.mjs';

export function createUavCommands(rt) {
  const { fixedWingBase: base, airAudio, combatSystem } = rt;
  const isUav = u => u?.fixedWingSpec?.archetype === 'fixed_wing_uav' && u.fixedWingController === base;
  const pageLabel = u => isUav(u) ? (u.fixedWingSpec.reconOnly ? '侦察' : '察打') : '攻击';
  const find = id => rt.fn.getActiveHeroUnits().find(u => u.id === id && isUav(u));
  const missing = () => ({ ok: false, reason: '请重新选择在场无人机' });
  const zone = p => p?.legIndex ? '乙区' : '甲区';

  function badge(u) {
    if (!isUav(u)) return '';
    const st = base.getUnitState(u);
    if (!st || st.activeStrike || !['orbit', 'damaged', 'sprint', 'inbound'].includes(st.flightState)) return '';
    const { reconEstablished, reconPatrol, reconSweep } = base.getReconStatus(u);
    if (reconSweep) return reconSweepLabel(reconSweep);
    return reconEstablished ? (reconPatrol?.active ? zone(reconPatrol) : '侦察') : '转场';
  }

  function getUavState(id = combatSystem.selectedUnitId) {
    const u = find(id);
    if (!u) return null;
    const st = base.getUnitState(u);
    const em = combatSystem.getFogSnapshot()?.emitters?.find(e => e.unitId === id && e.active);
    const { x, y, z } = u.node.position;
    return {
      id, slug: u.slug, simNowSec: rt.v.airLabController?.simNowSec ?? rt.v.globalSimNowSec,
      position: { x, y, z }, flightState: st.flightState, altitudeMode: st.altitudeMode,
      orbitCenter: { ...st.orbitCenter }, orbitRadius: st.orbitRadius, ...base.getReconStatus(u),
      reconOnly: !!st.spec.reconOnly, fuelPct: st.fuelPct, bingoLockedRtb: !!st.bingoLockedRtb,
      winchesterState: st.winchesterState, strikeQueueLength: st.strikeQueue.length,
      activeStrike: !!st.activeStrike, weapons: base.getWeaponsTelemetry(u).map(({ id, ammo, maxAmmo, kind }) => ({ id, ammo, maxAmmo, kind })),
      coverage: em ? { x: em.orbitCenterX ?? em.x, z: em.orbitCenterZ ?? em.z, radiusM: em.liveRadiusM, penetration: em.penetrationTier } : null,
    };
  }

  function notify(res, title) {
    rt.fn.pushHudToast(res.ok ? title : '观察指令未执行',
      res.ok ? (res.queued ? '保留当前观察区，驻留后自动往返' : '以机载光电圈为准，离开后仅保留探索记录') : res.reason,
      res.ok ? 'var(--ui-ch-plane)' : 'var(--ui-state-warn)');
    rt.fn.syncCombatHud();
    return res;
  }

  function assignUavZone(id, point, append = false, radius = null) {
    const u = find(id);
    const res = u ? base.setOrbitZone(u, point, radius, { append, sprint: 'auto', audioBridge: airAudio }) : missing();
    return notify(res, append ? '已追加乙区' : '已指派观察区');
  }

  function assignUavSweep(id, start, end) {
    const u = find(id);
    const res = u ? base.issueReconSweep(u, start, end) : missing();
    return notify(res, '单次侦察 ' + Math.round(res.lengthM || 0) + 'm · 完成后返回原区');
  }

  function cancelUavPatrol(id) {
    const u = find(id);
    return notify(u ? base.cancelReconPatrol(u) : missing(), '已取消往返，保留当前观察区');
  }

  function handle(u, action) {
    if (!isUav(u) || !['assign', 'append', 'cancel', 'sweep'].includes(action)) return false;
    const input = rt.v.interaction;
    const cur = input?.getActiveAirStrikeSpec?.();
    if (action === 'cancel') {
      if (cur?.actionCmd === 'recon') input.exitToPlay();
      return cancelUavPatrol(u.id).ok;
    }
    const append = action === 'append';
    const sweep = action === 'sweep';
    if (sweep && !u.fixedWingSpec.missionProfile.includes('single_sweep')) return false;
    const id = 'uav_' + action;
    if (cur?.id === id && cur.ownerId === u.id) {
      input.exitToPlay();
      return true;
    }
    const st = base.getUnitState(u);
    if (st.bingoLockedRtb) return notify({ ok: false, reason: '低油强制返航中' }).ok;
    if (sweep && st.flightState === 'rtb') return notify({ ok: false, reason: '请先取消返航' }).ok;
    const profile = st.spec.gameStats.reconProfile;
    return input?.enterAirStrikeTargeting({
      id, ownerId: u.id, append, name: sweep ? '航线侦察' : append ? '追加乙区' : '指派观察区',
      actionCmd: 'recon', inputMode: sweep ? 'drag_line' : 'point_target',
      radiusM: st.altitudeMode === 'low' ? profile.lowRadiusM : profile.highRadiusM,
    });
  }

  function handleLabDigit(u, idx, event) {
    if (idx > 1 || !u.fixedWingSpec?.missionProfile?.includes('single_sweep')) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    handle(u, idx === 0 ? 'assign' : 'sweep');
    rt.fn.syncCombatHud();
    return true;
  }

  function cards(u, tel, spec) {
    if (!isUav(u)) return [];
    const patrol = tel.reconPatrol;
    const low = tel.altitudeMode === 'low';
    const p = u.fixedWingSpec.gameStats.reconProfile;
    const radius = low ? p.lowRadiusM : p.highRadiusM;
    const label = tel.bingoLockedRtb ? '低油返航' : tel.flightState === 'rtb' ? '返航中' : tel.reconSweep ? '重新指派'
      : tel.reconEstablished ? '在位侦察' : base.getUnitState(u).activeStrike ? '打击中' : '飞往观察区';
    const card = (action, txt, subTxt, modeTag, charge, tip) => ({
      uavAction: action, txt, subTxt, modeTag, charge, tip, iconType: 'hud',
      iconName: action === 'cancel' ? 'stop' : 'focus', tone: 'plane',
      activeMode: spec?.ownerId === u.id && spec.id === 'uav_' + action,
      empty: tel.bingoLockedRtb, act: () => handle(u, action),
    });
    const items = [card('assign', document.body.dataset.inputMode === 'gamepad' ? '选区' : '观察区', label, low ? '低空精察' : '高空广域',
      radius + 'm', '指派观察区 · 右键重新指派 · V 切换高低空 · 离开视野后无法制导')];
    if (u.fixedWingSpec.missionProfile.includes('single_sweep')) {
      const rtb = tel.flightState === 'rtb';
      const status = rtb ? '返航中' : tel.reconSweep ? reconSweepLabel(tel.reconSweep) : '拖线定向';
      const sweep = card('sweep', '航线侦察', status, '单次', '',
        '拖线扫掠一次后自动返回原观察区 · 右键改派 · X 中止并返回原区');
      sweep.empty ||= rtb;
      if (rt.isAirLabMode) { items[0].key = '1'; sweep.key = '2'; }
      items.push(sweep);
    }
    if (patrol) items.push(patrol.active
      ? card('cancel', '取消往返', (tel.reconEstablished ? '驻留' : '飞往') + zone(patrol), '双区巡逻', '2/2', '仅取消下一站，当前观察区继续有效')
      : card('append', '追加乙区', '保留当前区', '双区巡逻', '1/2', 'Shift + 右键追加乙区 · 两区轮流侦察，打击后续巡'));
    return items;
  }

  function wheel(u, tel, patrol = false) {
    if (!isUav(u)) return null;
    const item = cards(u, tel, rt.v.interaction?.getActiveAirStrikeSpec?.())[patrol ? 1 : 0];
    return item && { id: 'uav_' + item.uavAction, label: patrol ? item.txt : '指派观察区', modeTag: item.modeTag,
      iconType: 'hud', iconName: item.iconName, tone: 'plane', charge: item.charge,
      status: item.empty ? 'disabled' : (item.activeMode ? 'active' : 'ready') };
  }

  return { isUav, pageLabel, badge, handle, handleLabDigit, cards, wheel, notify, missing, api: { getUavState, assignUavZone, assignUavSweep, cancelUavPatrol } };
}
