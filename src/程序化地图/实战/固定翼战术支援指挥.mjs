/** 固定翼指令盘与轮盘共用操作语义。遥测只描述本次选定的挂载。 */
export function weaponInputLabel(weapon) {
  if (weapon.inputMode === 'drag_line') return weapon.actionCmd === 'bomb' ? '布弹' : '拖线';
  if (weapon.inputMode === 'multi_point') return weapon.requiresLiveVision ? '精投' : '连点';
  if (weapon.magazineSize && !weapon.magazineRemaining && weapon.ammo > 0) return '换匣';
  if (weapon.inputMode === 'side_hold') return '点按 / 按住';
  if (weapon.inputMode === 'side_point' && weapon.cooldownRemaining > 0) return `装填 ${Math.ceil(weapon.cooldownRemaining)}s`;
  return '点选';
}

export function weaponCommandTip(w) {
  const name = w.name + (w.categoryLabel || w.shortLabel ? `（${w.categoryLabel || w.shortLabel}）` : '');
  const prompt = {
    side_hold: w.magazineSize ? '单击单发，按住连射，每匣 ' + w.magazineSize + ' 发' : '单击点射，按住移动压制，松开停火',
    side_point: '单击单发，独立装填',
    drag_line: w.actionCmd === 'bomb' ? '单击投一枚，拖线预览布弹，松开提交'
      : w.actionCmd === 'strafe' && w.tactical ? '单击短扫，或拖出火力带，松开提交' : '拖出火力带，松开提交',
    multi_point: w.maxAmmo === 1 ? '左键选点即提交，Esc 取消瞄准' : '左键连点，右键 / Space / Enter 确认，Esc 取消',
  }[w.inputMode] || '左键点选打击点';
  const permit = w.requiresLiveVision || w.actionCmd === 'missile' ? '需实时视野' : '可坐标盲射';
  const queued = w.plannedCount > 0 ? ` · 已排 ${w.plannedCount} · 可追加 ${w.availableAmmo}` : '';
  return `${name} | 射程 ${w.minRangeM}–${w.maxRangeM}m | 爆破 ${w.splashInnerM}/${w.splashOuterM}m | ${prompt} · ${permit} · Shift 排队${queued}`;
}

export function weaponWheelSlot(w, index, activeId, iconName) {
  // 战术支援可在上一枚装填时安排后续航线，离架窗口仍由飞机复核冷却。
  const cd = w.tactical || w.inputMode?.startsWith('side_') ? 0 : Number(w.cooldownRemaining) || 0;
  return {
    id: ['fw_primary_weapon', 'fw_secondary_weapon', 'fw_tertiary_weapon'][index],
    weaponId: w.id,
    label: (w.modelLabel || w.name || w.shortLabel).slice(0, 8),
    key: w.inputMode?.startsWith('side_') ? '' : w.hotkey || String(index + 1),
    modeTag: weaponInputLabel(w),
    iconType: 'weapon', iconName, tone: 'plane',
    status: w.ammo <= 0 ? 'disabled' : cd > 0.05 ? 'cooling' : activeId === w.id ? 'active' : 'ready',
    charge: String(w.ammo),
    cooldownSec: cd,
    cooldownTotalSec: Math.max(cd, Number(w.cooldownSec) || 1),
    reason: w.ammo <= 0 ? '弹药已耗尽，返航后整备' : '',
  };
}

/** 试飞台按挂载能力显示操作。没有混编弹链的机炮不提供混编调试。 */
export function airLabLoadout(weapons, input = 'kbm') {
  if (weapons[0]?.inputMode?.startsWith('side_')) {
    const pad = input !== 'kbm';
    return { rows: weapons.map(w => ({
      key: pad ? '' : w.hotkey, name: w.modelLabel,
      detail: w.magazineSize ? '按住连射 · 每匣 ' + w.magazineSize + ' 发'
        : w.inputMode === 'side_hold' ? '点射 / 按住压制' : '单发 · 独立装填',
    })), hint: pad ? '光电内肩键切炮 · 右扳机开火' : 'O 光电 · Shift 追加 · X 停火', side: true };
  }
  const mix = weapons.find(w => w.combatMixRatio?.length === 2);
  const list = weapons.filter(w => w.tactical && w.canTargetGround && w.maxAmmo > 0);
  const xbox = input === 'xbox', pad = xbox || input === 'ps5';
  const keys = xbox ? ['RT+Y', 'RT+B', 'RT+X'] : ['R2+△', 'R2+○', 'R2+□'];
  const rows = list.map((w, i) => {
    const key = pad ? keys[i] : w.hotkey || String(i + 1);
    const action = w.inputMode === 'multi_point' ? (w.maxAmmo === 1 ? '单点即投' : '连点精投') : w.actionCmd === 'bomb' ? '单投或拖线'
      : w.actionCmd === 'rocket' ? '拖线齐射' : w.actionCmd === 'strafe' ? '短扫或拖线' : '点选精打';
    return { key, name: w.modelLabel, detail: action + (w.requiresLiveVision ? ' · 需实时视野' : ' · 可盲射') };
  });
  const multi = list.some(w => w.inputMode === 'multi_point' && w.maxAmmo > 1);
  const hint = pad
    ? '选武器后松开扳机' + (multi ? (xbox ? ' · 多点用 Y 提交' : ' · 多点用 △ 提交') : ' · 再按下瞄准')
    : (multi ? '多点用 Space 提交' : '左键瞄准') + ' · Shift 追加 · Esc 取消';
  return { mix, rows, hint };
}

/** 混选时每架机独立校验。仅已接受任务的飞机贡献航线和状态，拒绝不会覆盖先前成功。 */
export function dispatchAirStrikes(planes, issue) {
  const accepted = [], rejected = [];
  for (const plane of planes) {
    const result = issue(plane);
    if (result?.ok) accepted.push({ plane, result });
    else rejected.push({ plane, result });
  }
  const first = accepted[0] ?? rejected[0];
  return {
    ...first?.result,
    ok: accepted.length > 0,
    plane: first?.plane,
    acceptedCount: accepted.length,
    rejectedCount: rejected.length,
    rejectReason: rejected[0]?.result?.reason || '挂载或任务条件不符',
  };
}

export function showStrikeResult(result, spec, route, toast) {
  const { plane, acceptedCount, rejectedCount, rejectReason } = result;
  if (!result.ok) {
    const title = result.fogBlocked ? '制导武器迷雾禁锁'
      : result.ammoExhausted ? '可用弹药不足' : '空中打击未执行';
    toast(title, rejectReason, 'var(--ui-state-warn)');
    return;
  }
  if (spec.inputMode?.startsWith('side_') && !rejectedCount) return;
  const count = acceptedCount + rejectedCount;
  const subject = count > 1 ? `${acceptedCount}/${count} 架已接受` : plane.shortName;
  const eta = route && !result.queued && Number.isFinite(route.etaSec) ? ` · 预计 ${route.etaSec}s` : '';
  const batch = result.corridorBatches > 1 ? ` · 分 ${result.corridorBatches} 趟`
    : result.mergedCorridor && result.passTargetCount > 1 ? ` · 同趟连射 ${result.passTargetCount} 发` : '';
  const queue = result.queued ? '已排队' : '入航中';
  const countText = result.acceptedDrops > 0 ? ` · ${result.acceptedDrops} 枚` : '';
  const partial = rejectedCount ? ` · ${rejectedCount} 架未执行，${rejectReason}` : '';
  toast(`${subject} · ${spec.shortLabel || spec.name}`, `${queue}${countText}${batch}${eta}${partial}`,
    rejectedCount ? 'var(--ui-state-warn)' : 'var(--ui-ch-plane)');
}
