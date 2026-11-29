/**
 * 首批核心分页 2：载具与空战（与 /play?mode=air-lab 专属面板隔离）。
 * 仅调用公开句柄 window.__SCV_MAP__ 与 window.__SCV_HORDE__。
 */

import {
  createSection,
  createScenarioGrid,
  createToggleRow,
  createRangeRow,
  createSelectRow,
  createTelemetryGrid,
  createInfoNote,
} from '../标准积木.mjs';

function getMap() {
  return typeof window !== 'undefined' ? window.__SCV_MAP__ || null : null;
}

function getHorde() {
  return typeof window !== 'undefined' ? window.__SCV_HORDE__ || null : null;
}

export const VEHICLE_AIR_DEV_TAB = Object.freeze({
  id: 'vehicle-air',
  title: '载具与空战',
  shortTitle: '载具空战',
  description: '129 车快速增援、燃油与损毁测试、4 档曳光与 PiP 实况切换',
  order: 20,
  routes: ['play', 'editor', 'air-lab'],
  lifecycle: 'persistent',
  ownerTask: 'SCAV-40',
  render(ctx) {
    const frag = document.createDocumentFragment();
    const map = getMap();
    if (!map) {
      frag.appendChild(createInfoNote('当前页面未挂载 window.__SCV_MAP__（仅实战/编辑页可用）。', 'warn'));
      return { el: frag };
    }

    if (ctx.route === 'air-lab') {
      frag.appendChild(createInfoNote(
        '当前为固定翼单机调试模式（/air-lab），武器试射与靶场控制请使用右侧专属【AIR LAB 调试控制台】（已与本面板物理隔离）。',
        'warn',
      ));
    }

    const hud0 = map.getUiHudState?.() || {};

    // 1. 载具部署与编队场景卡
    const secScen = createSection('快速增援与战损演练', '129 车库', 'heli');
    secScen.appendChild(createScenarioGrid([
      {
        id: 'veh-deploy-m1a2',
        label: '部署 M1A2',
        hint: '主战坦克 @ 镜头',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          await map.deployVehicle?.('US_M1A2', { x: cam.x + 8, z: cam.z });
          return '已部署 US_M1A2 至镜头附近';
        },
      },
      {
        id: 'veh-deploy-ah64',
        label: '部署 AH-64D',
        hint: '武装直升机',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          await map.deployVehicle?.('US_AH64D', { x: cam.x - 8, z: cam.z });
          return '已部署 US_AH64D 至镜头附近';
        },
      },
      {
        id: 'veh-deploy-a10',
        label: '部署 A-10C',
        hint: '对地攻击机',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          await map.deployVehicle?.('US_A10', { x: cam.x, z: cam.z - 12 });
          return '已部署 US_A10 进场';
        },
      },
      {
        id: 'veh-reset-roster',
        label: '重置默认编队',
        hint: '恢复 F9 初始编制',
        tone: 'safe',
        run: async () => {
          await map.resetDefaultRoster?.();
          return '已重置为默认初始编队';
        },
      },
      {
        id: 'veh-damage-selected',
        label: '选中单位受创 -35%',
        hint: '检验冒烟/起火/残骸',
        tone: 'danger',
        run: () => {
          const selId = map.getUiHudState?.()?.selectedUnitId;
          const horde = getHorde();
          if (!selId || !horde?.damageHeroUnit) return '请先在战场中选中一辆地面/旋翼单位';
          horde.damageHeroUnit(selId, 35);
          return `已对选中单位 (${selId}) 施加 35 点测试伤害`;
        },
      },
      {
        id: 'veh-spawn-vfx',
        label: '镜头处触发重爆',
        hint: 'VFX 3.0 + 空间声学',
        tone: 'warn',
        run: () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const y = map.queryGroundHeight?.(cam.x, cam.z) || 0;
          map.spawnVfxExplosion?.({ x: cam.x, y: y + 0.4, z: cam.z }, 'heavy');
          return `已在 (${Math.round(cam.x)}, ${Math.round(cam.z)}) 触发重型爆炸`;
        },
      },
    ], ctx));
    frag.appendChild(secScen);

    // 2. 空战与实况窗控制
    const secCtrl = createSection('固定翼与实况窗控制', 'SSOT V2.2');
    const tracerSel = createSelectRow({
      id: 'tracer-color',
      label: '曳光弹色阶',
      value: map.getTracerColorMode?.() || 'red',
      options: [
        { value: 'red', label: '北约红 4:1 (red)' },
        { value: 'green', label: '俄系绿 4:1 (green)' },
        { value: 'mixed', label: '红绿混编 (mixed)' },
        { value: 'none', label: '无曳光 (none)' },
        { value: 'auto', label: '按弹药属性 (auto)' },
      ],
      onChange: val => map.setTracerColorMode?.(val),
    }, ctx);
    secCtrl.appendChild(tracerSel.el);

    const pipSel = createSelectRow({
      id: 'pip-mode',
      label: 'PiP 实况镜头模式',
      value: hud0.pipMode || 'front',
      options: [
        { value: 'front', label: '前置 3/4 (front)' },
        { value: 'rear', label: '机尾追拍 (rear)' },
      ],
      onChange: val => map.setPipCamMode?.(val),
    }, ctx);
    secCtrl.appendChild(pipSel.el);

    const pipStaticToggle = createToggleRow({
      id: 'pip-static',
      label: 'PiP 静态低耗模式',
      desc: '锁定实况窗减少离屏渲染开销',
      checked: Boolean(hud0.pipStatic),
      onChange: next => map.setPipStaticMode?.(next),
    }, ctx);
    secCtrl.appendChild(pipStaticToggle.el);

    const fuelRange = createRangeRow({
      id: 'fw-fuel-ratio',
      label: '选中固定翼燃油比（测试 Bingo）',
      min: 5,
      max: 100,
      step: 5,
      value: 80,
      format: v => `${v}%`,
      commitOnChange: true,
      onChange: v => {
        const units = map.getHeroVehiclesState?.() || [];
        const selId = map.getUiHudState?.()?.selectedUnitId;
        const target = units.find(u => u.id === selId && u.role === 'fixed_wing')
          || units.find(u => u.role === 'fixed_wing');
        if (!target) throw new Error('当前无在场固定翼单位');
        map.setFixedWingFuelRatio?.(target.id, v / 100);
      },
    }, ctx);
    secCtrl.appendChild(fuelRange.el);
    frag.appendChild(secCtrl);

    // 3. 4Hz 遥测
    const secTele = createSection('4Hz 载具与特效遥测', 'LIVE', 'plane');
    const tele = createTelemetryGrid([
      { key: 'heroes', label: '在场单位 / 上限' },
      { key: 'selected', label: '当前主选单位' },
      { key: 'vfx', label: 'VFX 活跃 / 爆炸' },
      { key: 'audio', label: '空间引擎声 / 音量' },
    ]);
    secTele.appendChild(tele.el);
    frag.appendChild(secTele);

    return {
      el: frag,
      refresh() {
        const m = getMap();
        if (!m) return;
        const hud = m.getUiHudState?.() || {};
        const vfx = m.getVfxStats?.() || {};
        const aud = m.getAudioState?.() || {};
        const quota = m.getDeployQuotaSummary?.() || {};
        pipStaticToggle.setChecked(Boolean(hud.pipStatic));
        tele.update({
          heroes: `${hud.heroCount ?? 0} / ${quota.maxTotal ?? 50}`,
          selected: hud.selectedUnitId || '无选中',
          vfx: `${vfx.activeEffects ?? vfx.activeCount ?? 0} / DC ${vfx.drawCalls ?? '-'}`,
          audio: `${aud.activeEngineCount ?? 0} 路 · ${Math.round((hud.vehicleAudioVolume ?? 0) * 100)}%`,
        });
      },
    };
  },
  getDiagnostics() {
    const m = getMap();
    if (!m) return { available: false };
    return {
      available: true,
      heroCount: m.getUiHudState?.()?.heroCount ?? 0,
      selectedUnitId: m.getUiHudState?.()?.selectedUnitId || null,
      tracerColor: m.getTracerColorMode?.() || null,
      vfxStats: m.getVfxStats?.() || null,
      audioState: m.getAudioState?.() || null,
    };
  },
});
