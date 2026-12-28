/** 无人机实战挂载工厂。原值与跨页详情共用，实战弹药和挂点逐架分配。 */
import { UAV_MISSION_PROFILES } from './固定翼侦察与支援档案.mjs';
import { deriveWeaponStatsFromSourceRef } from './数值基底与倍率规范.mjs';

export { UAV_MISSION_PROFILES };

export function createUavWeapons(slug, scales) {
  const loadout = UAV_MISSION_PROFILES[slug]?.weapons ?? [];
  return loadout.map(({ sourceRef, ...weapon }) => deriveWeaponStatsFromSourceRef(
    sourceRef,
    { ...weapon, pylonIndices: [], muzzleLocal: [0, 1.6, 0.55] },
    scales,
  ));
}
