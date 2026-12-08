/**
 * Scavenger 开发者测试面板 —— 首批 5 个核心持久化分页统一装配器。
 * 仅在面板首次唤醒加载外壳时调用，避免关闭态提前加载业务分页代码。
 */

import { registerDevTab } from './注册表与契约.mjs';
import { HORDE_DEV_TAB } from './分页/尸群攻防页.mjs';
import { VEHICLE_AIR_DEV_TAB } from './分页/载具空战页.mjs';
import { FOG_TACTICAL_DEV_TAB } from './分页/迷雾态势页.mjs';
import { RENDER_PERF_DEV_TAB } from './分页/渲染性能页.mjs';
import { INPUT_PLAY_EXT_DEV_TAB } from './分页/输入与玩法扩展页.mjs';
import { AIRDROP_DIRECTOR_DEV_TAB } from './分页/空运导演台页.mjs';
import { AIRDROP_FLIGHT_TUNING_DEV_TAB } from './分页/空运飞行调优页.mjs';
import { AIRDROP_DELIVERY_VFX_DEV_TAB } from './分页/空运投放视效页.mjs';
import { ECONOMY_SANDBOX_DEV_TAB } from './分页/经济与增援页.mjs';

let _registered = false;

export const DEFAULT_DEV_TABS = Object.freeze([
  HORDE_DEV_TAB,
  VEHICLE_AIR_DEV_TAB,
  FOG_TACTICAL_DEV_TAB,
  RENDER_PERF_DEV_TAB,
  INPUT_PLAY_EXT_DEV_TAB,
  ECONOMY_SANDBOX_DEV_TAB,
  AIRDROP_DIRECTOR_DEV_TAB,
  AIRDROP_FLIGHT_TUNING_DEV_TAB,
  AIRDROP_DELIVERY_VFX_DEV_TAB,
]);

export function ensureDefaultDevTabsRegistered() {
  if (_registered) return DEFAULT_DEV_TABS;
  _registered = true;
  for (const tab of DEFAULT_DEV_TABS) {
    registerDevTab(tab);
  }
  return DEFAULT_DEV_TABS;
}
