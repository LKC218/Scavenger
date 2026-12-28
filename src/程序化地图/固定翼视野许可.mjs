// 只有明确关闭迷雾的场景可以跳过查询。战场传感器尚未就绪时不能给制导武器授权。
export function createStrikeFogQuery(state, combat, airLab) {
  return (x, z) => {
    if (airLab || state.editorMode || state.fogEnabled === false) return { visible: true, explored: true };
    if (!combat?.fogOfWar?.enabled) return null;
    return combat.queryFogAt?.(x, z) ?? null;
  };
}

/**
 * SCAV-26：统一只读判定固定翼武器在指定目标点的战争迷雾锁定 / 盲射许可（下令校验、发射窗口与 2D 标绘层唯一同源）。
 * - 制导锁定类武器（actionCmd === 'missile' || requiresLiveVision）：强制要求目标位于实时己方视野 R 内；
 * - 坐标面杀伤类武器（strafe / rocket / bomb）：允许对迷雾或未探索区盲射。
 * @param {{ name?: string, shortLabel?: string, actionCmd?: string, kind?: string, requiresLiveVision?: boolean } | null} weaponSpec
 * @param {{ x: number, z: number } | null} targetPos
 * @param {((wx: number, wz: number) => { visible?: boolean, explored?: boolean } | null) | null} fogQuery
 */
export function evaluateWeaponFogAccess(weaponSpec, targetPos, fogQuery) {
  const requiresLiveVision = Boolean(
    weaponSpec && (weaponSpec.actionCmd === 'missile' || weaponSpec.kind === 'missile' || weaponSpec.kind === 'agm' || weaponSpec.requiresLiveVision === true)
  );
  const label = weaponSpec?.name || weaponSpec?.shortLabel || '制导武器';
  const vis = typeof fogQuery === 'function' && Number.isFinite(targetPos?.x) && Number.isFinite(targetPos?.z)
    ? fogQuery(targetPos.x, targetPos.z) : null;
  const isVisible = vis?.visible === true;
  const fogState = typeof vis?.visible !== 'boolean' ? 'unknown'
    : isVisible ? 'visible' : vis.explored ? 'explored' : 'unexplored';

  if (requiresLiveVision && !isVisible) {
    return {
      requiresLiveVision: true,
      fogState,
      allowed: false,
      fogBlocked: true,
      blindFire: false,
      shortTag: fogState === 'unknown' ? '视野不可用' : '迷雾禁锁 · 需侦察点亮',
      reason: fogState === 'unknown' ? '暂时无法核实目标视野，请稍后重试'
        : label + ' 需要实时视野，请先派无人机或侦察部队点亮目标区',
    };
  }
  if (!requiresLiveVision && !isVisible) {
    return {
      requiresLiveVision: false,
      fogState,
      allowed: true,
      fogBlocked: false,
      blindFire: true,
      shortTag: '坐标盲射',
      reason: '',
    };
  }
  return {
    requiresLiveVision,
    fogState: 'visible',
    allowed: true,
    fogBlocked: false,
    blindFire: false,
    shortTag: requiresLiveVision ? '视野锁定' : '',
    reason: '',
  };
}
