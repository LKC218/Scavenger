/**
 * 固定翼首批与第二批支援机的机型专用武器工厂。
 * 这里只保留机型载荷与声画身份，数值仍经 ba-source-ssot-v1 派生。
 */

import { deriveWeaponStatsFromSourceRef } from './数值基底与倍率规范.mjs';
import { createUavWeapons } from './无人机任务配置.mjs';

import { createA10Loadout, createF15ELoadout, createB1BLoadout } from './固定翼对地挂载.mjs';

function deriveMount(mount) {
  return mount.canTargetGround ? deriveWeaponStatsFromSourceRef(mount.sourceRef, mount) : mount;
}

export const createA10WeaponsSpec = () => createA10Loadout().map(deriveMount);
export const createF15EWeaponsSpec = () => createF15ELoadout().map(deriveMount);
export const createB1BWeaponsSpec = () => createB1BLoadout().map(deriveMount);


/**
 * MQ-9 首批 V001 察打配装。
 * 侦察半径来自机体 sourceRef，导弹仍要求实时视野，避免 UAV 侦察被误当作盲射许可。
 */
export function createMQ9WeaponsSpec() {
  return createUavWeapons('US_MQ9');
}

/**
 * 运输与服务机不挂固定翼攻击武器，实际载荷由对应支援服务处理。
 */
export function createSupportOnlyWeaponsSpec() {
  return [];
}

/**
 * KC-130J 补给服务机不挂对地攻击武器，补给实体由 kc130_resupply 服务订单生成。
 */
export function createKC130ServiceWeaponsSpec() {
  return [];
}

/**
 * MC-130H 特战投送机不挂对地攻击武器，投送单位由 mc130_special_ops 服务订单生成。
 */
export function createMC130ServiceWeaponsSpec() {
  return [];
}

/**
 * EA-6B 电子战机不挂对地攻击武器，电战脉冲由 ea6b_ew_pulse 服务订单与 heavy_support_ew 视野源处理。
 */
export function createEA6BServiceWeaponsSpec() {
  return [];
}
