import { planBombLine, groupBombPoints, insideBattlefield } from '../程序化地图/固定翼投弹规划.mjs';
import { evaluateWeaponFogAccess } from '../程序化地图/固定翼视野许可.mjs';

export const isBombLine = sp => sp?.actionCmd === 'bomb' && sp.inputMode === 'drag_line';

/** 替换计划可以重用原任务的预留。追加只使用尚未被分配的余量。 */
export function strikeCapacity(sp, append) {
  const total = Math.max(0, Number(sp.ammo) || 0);
  if (!append) return total;
  return Math.max(0, Math.min(total, sp.availableAmmo ?? total - (sp.plannedCount || 0)));
}

/** 扫射画线允许自动伸缩和单点推导航向，航弹由投弹计划独立判断长度和弹间距。 */
export function strikeDragPoints(sp, start, end = start) {
  // 不将越界的鼠标落点缩短成合法攻击，交由命令层拒绝原始输入。
  if (isBombLine(sp) || sp.actionCmd === 'recon' || !insideBattlefield(start) || !insideBattlefield(end)) {
    return { startPos: start, endPos: end, targetPos: start };
  }
  const dx = end.x - start.x, dz = end.z - start.z;
  const len = Math.hypot(dx, dz);
  if (len < 8) return { startPos: null, endPos: null, targetPos: start };
  const ratio = Math.min(sp.strafeLenMaxM || Infinity, Math.max(sp.strafeLenMinM || 0, len)) / len;
  const endPos = { x: start.x + dx * ratio, y: end.y, z: start.z + dz * ratio };
  return { startPos: start, endPos, targetPos: { x: (start.x + endPos.x) / 2, z: (start.z + endPos.z) / 2 } };
}

export function buildBombPreview(sp, {startPos, endPos, hoverPos, dropPoints = []}, append, fogQuery) {
  const capacity = strikeCapacity(sp, append);
  const line = isBombLine(sp);
  const start = startPos || hoverPos;
  const plan = line && start ? planBombLine(sp, start, endPos || start, capacity)
    : { points: dropPoints, batches: groupBombPoints(sp, dropPoints), ok: dropPoints.length <= capacity };
  const access = plan.points.map(pt => evaluateWeaponFogAccess(sp, pt, fogQuery));
  const blocked = access.findIndex(a => a.fogBlocked);
  const blind = access.some(a => a.blindFire);
  const label = line ? `${plan.points.length} 枚` : `已选 ${plan.points.length}/${capacity}`;
  const offset = append ? sp.nextDropOffset || 0 : 0;
  const passes = plan.batches.length;
  const outside = plan.points.some(pt => !insideBattlefield(pt)) || (!line && hoverPos && !insideBattlefield(hoverPos));
  const reason = plan.reason || (outside ? '落点在战区外' : !plan.ok ? '可分配余弹不足' : blocked >= 0 ? `第 ${offset + blocked + 1} 点失锁` : '');
  const text = reason || [label, passes && `${passes} 趟`, blind && '坐标盲投'].filter(Boolean).join(' · ');
  return { points: plan.points, passes, access, capacity, offset, text, reason, blind };
}

/**
 * 纯规则：计算固定翼拖线预览的实时预估耗弹与余弹不足告警文案。
 */
export function formatDragLineAmmoPreview(sp, dragLen) {
  const rawLen = sp?.tactical && dragLen < 8
    ? Number(sp.defaultStrafeLenM) || 0 : Math.max(0, Number(dragLen) || 0);
  const minLen = Number(sp?.strafeLenMinM) || 0;
  const maxLen = Number(sp?.strafeLenMaxM) || 0;
  const effLen = (minLen > 0 && maxLen >= minLen) ? Math.max(minLen, Math.min(maxLen, rawLen)) : rawLen;
  const ammoCap = Math.max(0, Number(sp?.ammo) || 0);

  if (sp?.kind === 'autocannon' || sp?.actionCmd === 'strafe') {
    const roundsPerM = Number(sp?.roundsPerMeter) || 0.85;
    const est = Math.min(sp.strafeRoundsMax || Infinity, Math.max(sp.strafeRoundsMin || 1, Math.round(effLen * roundsPerM)));
    if (sp.tactical) {
      const count = Math.min(est, ammoCap);
      return { estimatedRounds: count, insufficient: !ammoCap,
        text: count ? `${Math.round(effLen)}m · ${count} 脉冲` : '无可分配弹药' };
    }
    if (est > ammoCap) {
      return {
        text: `${Math.round(effLen)}m · 余弹仅 ${ammoCap}`,
        insufficient: true,
        estimatedRounds: est,
      };
    }
    return {
      text: `${Math.round(effLen)}m · ~${est}发`,
      insufficient: false,
      estimatedRounds: est,
    };
  }

  if (sp?.kind === 'rocket' || sp?.actionCmd === 'rocket') {
    const salvo = Math.max(1, Number(sp?.salvoCount) || 7);
    if (sp.tactical) {
      const count = Math.min(salvo, ammoCap);
      return { estimatedRounds: count, insufficient: !ammoCap,
        text: count ? `${Math.round(effLen)}m · ${count} 发齐射` : '无可分配弹药' };
    }
    if (salvo > ammoCap) {
      return {
        text: `${Math.round(effLen)}m · 余弹仅 ${ammoCap}`,
        insufficient: true,
        estimatedRounds: salvo,
      };
    }
    return {
      text: `${Math.round(effLen)}m · ${salvo}发齐射`,
      insufficient: false,
      estimatedRounds: salvo,
    };
  }

  return {
    text: `${Math.round(rawLen)}m`,
    insufficient: false,
    estimatedRounds: 0,
  };
}

/** 选点是可撤回的草稿。按下和松开追加键时，要与提交端使用同一种余量口径。 */
export function resolveStrikePreview(draft, append, fogQuery) {
  if (!draft?.spec) return null;
  const { spec, startPos, endPos } = draft;
  const preview = { ...draft, append };
  if (spec.actionCmd === 'bomb') {
    const bomb = buildBombPreview(spec, draft, append, fogQuery);
    return { ...preview, bomb, dropPoints: bomb.points };
  }
  if (spec.inputMode === 'drag_line') {
    if (startPos && endPos) {
      const drag = strikeDragPoints(spec, startPos, endPos);
      preview.endPos = drag.endPos || startPos;
    }
    if (spec.tactical) {
      const length = startPos && preview.endPos
        ? Math.hypot(preview.endPos.x - startPos.x, preview.endPos.z - startPos.z) : 0;
      preview.fire = (startPos && !insideBattlefield(startPos)) || (preview.endPos && !insideBattlefield(preview.endPos))
        ? { text: '目标在战区外', insufficient: true, estimatedRounds: 0 }
        : formatDragLineAmmoPreview({ ...spec, ammo: strikeCapacity(spec, append) }, length);
    }
  }
  return preview;
}

export function tacticalAimHint(preview, gamepad) {
  const { spec, append, bomb } = preview;
  const queue = append ? '追加' : (gamepad ? '左扳机追加' : 'Shift 追加');
  const action = spec.inputMode === 'multi_point' && bomb.capacity === 1 ? (gamepad ? '确认键选点即提交' : '左键选点即提交')
    : spec.inputMode === 'multi_point' ? (gamepad ? '确认键选点 · 上方键提交' : '左键连点 · 右键/Space/Enter 提交')
    : spec.inputMode === 'drag_line' ? (gamepad ? '右扳机拖线 · 松开提交' : '单击或拖线 · 松开提交')
    : (gamepad ? '确认键或深压扳机选点' : '左键选点');
  const vision = spec.requiresLiveVision ? '需实时视野' : '可盲射';
  const count = spec.inputMode === 'multi_point' ? ` ${bomb.points.length}/${bomb.capacity}` : '';
  return [(spec.modelLabel || spec.shortLabel) + count, vision, action, queue, gamepad ? '取消键退出' : 'Esc 取消'].join(' · ');
}

/** 已下令标记只来自底座返回的待投、待射目标。投完或跳过后不回退到旧瞄准点。 */
export function collectFixedWingStrikeNodes(path) {
  if (!path?.active || path.kind === 'orbit_transit') return [];
  const nodes = [];
  function addBatch(batch, isActivePass) {
    const { weaponId, startPos, endPos, targetPos, inputMode, dropPoints, missileTargets } = batch;
    const weaponKind = batch.weaponKind || batch.cmd || 'bomb';
    const outerR = batch.splashOuterM || 18;
    const common = { weaponId, weaponKind, modelLabel: batch.modelLabel, innerR: batch.splashInnerM || 6, outerR,
      etaSec: Number(batch.etaSec) || 0, isActivePass, showEta: true, requiresLiveVision: !!batch.requiresLiveVision };
    if (weaponKind === 'bomb' || inputMode === 'multi_point') {
      dropPoints?.forEach((pt, idx) => nodes.push({ ...common, pt, showEta: idx === 0,
        pointIndex: (batch.dropIndexOffset || 0) + idx + 1 }));
    } else if (weaponKind === 'missile' || weaponKind === 'agm' || missileTargets?.length) {
      missileTargets?.forEach((pt, idx) => nodes.push({ ...common, pt, showEta: idx === 0 }));
    } else if (inputMode === 'drag_line' && startPos && endPos) {
      nodes.push({ ...common, isBox: true, startPos, endPos, pt: targetPos || startPos,
        halfW: Math.max(5, (batch.strafeWidthM || (outerR * 2)) * 0.5) });
    } else if (targetPos) {
      nodes.push({ ...common, pt: targetPos });
    }
  }
  if (path.kind === 'strike') addBatch(path, true);
  for (const batch of path.queuedStrikes || []) addBatch(batch, false);
  return nodes;
}
