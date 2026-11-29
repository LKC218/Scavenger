/**
 * 首批核心分页 5：输入与玩法扩展槽（DualSense / 主入口状态 / SCAV-1 & SCAV-2 扩展槽）。
 * 同时支持全站主入口（/、/armory、/settings）与 9km 实战页。
 */

import {
  createSection,
  createScenarioGrid,
  createTelemetryGrid,
  createInfoNote,
} from '../标准积木.mjs';
import { listDevTabs } from '../注册表与契约.mjs';

function getInteraction() {
  return typeof window !== 'undefined' ? window.__SCV_INTERACTION__ || null : null;
}

function getDualSenseLink() {
  return typeof window !== 'undefined' ? window.__SCV_DUALSENSE_LINK__ || null : null;
}

function getApp() {
  return typeof window !== 'undefined' ? window.__SCV_APP__ || null : null;
}

export const INPUT_PLAY_EXT_DEV_TAB = Object.freeze({
  id: 'input-play-ext',
  title: '输入与玩法槽',
  shortTitle: '输入扩展',
  description: 'DualSense 手柄联动遥测、主入口状态及 SCAV-1/2 玩法扩展注册槽',
  order: 50,
  routes: ['*'],
  lifecycle: 'persistent',
  ownerTask: 'SCAV-40',
  render(ctx) {
    const frag = document.createDocumentFragment();
    const app = getApp();

    // 1. 快捷跳转与主入口/手柄操作
    const secQuick = createSection('输入诊断与快捷入口', '全站通用', 'heli');
    const actions = [
      {
        id: 'ext-open-dualsense',
        label: '打开 DualSense 试验台',
        hint: '/dev/dualsense-lab',
        run: () => {
          window.open('/dev/dualsense-lab', '_blank', 'noopener');
          return '已在新标签页打开 /dev/dualsense-lab';
        },
      },
      {
        id: 'ext-open-uispec',
        label: '打开活体 UI 规范台',
        hint: '/ui-spec',
        run: () => {
          window.open('/ui-spec', '_blank', 'noopener');
          return '已在新标签页打开 /ui-spec';
        },
      },
    ];

    if (app) {
      actions.push(
        {
          id: 'ext-app-armory',
          label: '切至 4B 武器库',
          hint: 'window.__SCV_APP__',
          run: () => {
            app.setView?.('/armory');
            return '主入口已切换至 /armory';
          },
        },
        {
          id: 'ext-app-refresh-gp',
          label: '刷新手柄诊断',
          hint: 'refreshGamepadDiagnostics',
          run: () => {
            app.refreshGamepadDiagnostics?.();
            return '已触发主入口手柄诊断刷新';
          },
        },
      );
    } else {
      actions.push(
        {
          id: 'ext-jump-play-dev',
          label: '带 ?dev=1 重载',
          hint: '自动展开 + 顶栏徽标',
          run: () => {
            const url = new URL(location.href);
            url.searchParams.set('dev', '1');
            location.href = url.toString();
            return '正在跳转至 ?dev=1 模式…';
          },
        },
        {
          id: 'ext-jump-airlab',
          label: '打开固定翼试飞台',
          hint: '/air-lab (物理隔离)',
          run: () => {
            window.open('/air-lab', '_blank', 'noopener');
            return '已在新标签页打开 /air-lab';
          },
        },
      );
    }
    secQuick.appendChild(createScenarioGrid(actions, ctx));
    frag.appendChild(secQuick);

    // 2. 输入与手柄 4Hz 遥测
    const secTele = createSection('4Hz 输入与注册表遥测', 'LIVE', 'select');
    const tele = createTelemetryGrid([
      { key: 'input', label: '输入模态 / 键标风格' },
      { key: 'ds', label: 'DualSense 联动状态' },
      { key: 'tabs', label: '已注册分页 (永驻/实验)' },
      { key: 'shell', label: '主壳 / 武器库状态' },
    ]);
    secTele.appendChild(tele.el);
    frag.appendChild(secTele);

    // 3. 玩法扩展槽指引（SCAV-1 / SCAV-2 等后续功能零侵入挂载位）
    const secSlot = createSection('玩法扩展槽（SCAV-1 / SCAV-2 预留）', 'registerDevTab', 'ground');
    secSlot.appendChild(createInfoNote(
      '后续三区肃清状态机、补给点数经济与新玩法功能，请独立新增模块并调用 registerDevTab({ id, title, lifecycle, ownerTask, routes, render, refresh, getDiagnostics }) 挂入本面板，严禁直接堆砌在主页面脚本内。',
      'muted',
    ));
    frag.appendChild(secSlot);

    return {
      el: frag,
      refresh() {
        const inter = getInteraction();
        const ds = getDualSenseLink();
        const a = getApp();
        const interSnap = inter?.getTelemetrySnapshot?.() || inter?.getState?.() || null;
        const appShell = a?.getGamepadShellState?.() || null;
        const dsTp = ds?.getTouchpadState?.() || null;
        const tabs = listDevTabs('*');
        const pers = tabs.filter(t => t.lifecycle === 'persistent').length;
        const exp = tabs.length - pers;

        const modeLabel = interSnap?.inputMode || appShell?.mode || 'kbm';
        const styleLabel = interSnap?.gamepadStyle || appShell?.style || '-';
        const dsLabel = ds
          ? (dsTp?.active ? '触控板激活' : '实战已挂载')
          : (a?.getDualSenseDriver?.()?.isConnected?.() ? 'WebHID 已连' : '未连接');
        const shellLabel = a
          ? `${a.getView?.() || '/'} · ${a.getArmoryState?.()?.selectedSlug || '-'}`
          : `路由 ${ctx.route}`;

        tele.update({
          input: `${modeLabel} / ${styleLabel}`,
          ds: dsLabel,
          tabs: `${tabs.length} 页 (${pers} 永驻 / ${exp} 实验)`,
          shell: shellLabel,
        });
      },
    };
  },
  getDiagnostics() {
    const inter = getInteraction();
    const a = getApp();
    return {
      input: inter?.getTelemetrySnapshot?.() || a?.getGamepadShellState?.() || null,
      dualSenseMounted: Boolean(getDualSenseLink()),
      appView: a?.getView?.() || null,
      registeredTabIds: listDevTabs('*').map(t => `${t.id}:${t.lifecycle}`),
    };
  },
});
