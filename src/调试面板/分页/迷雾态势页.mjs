/**
 * 首批核心分页 3：迷雾与态势（SCAV-8 / SCAV-9）。
 * 仅调用公开句柄 window.__SCV_MAP__。
 */

import {
  createSection,
  createScenarioGrid,
  createToggleRow,
  createSelectRow,
  createTelemetryGrid,
  createInfoNote,
} from '../标准积木.mjs';

function getMap() {
  return typeof window !== 'undefined' ? window.__SCV_MAP__ || null : null;
}

export const FOG_TACTICAL_DEV_TAB = Object.freeze({
  id: 'fog-tactical',
  title: '迷雾与态势',
  shortTitle: '迷雾态势',
  description: 'SCAV-8/9 战争迷雾开关、点位视野探针与战术小地图双态控制',
  order: 30,
  routes: ['play', 'horde-lab', 'editor'],
  lifecycle: 'persistent',
  ownerTask: 'SCAV-40',
  render(ctx) {
    const frag = document.createDocumentFragment();
    const map = getMap();
    if (!map) {
      frag.appendChild(createInfoNote('当前页面未挂载 window.__SCV_MAP__（仅 9km 实战页可用）。', 'warn'));
      return { el: frag };
    }

    const fog0 = map.getFogStats?.() || {};
    const hud0 = map.getUiHudState?.() || {};
    let lastProbeText = '未探测（点击“探针查询镜头中心”）';

    const secScen = createSection('雷达视距与迷雾探针', 'SCAV-8/9', 'select');
    secScen.appendChild(createScenarioGrid([
      {
        id: 'fog-radar-1km',
        label: '战术雷达 1KM',
        hint: '局部高精近战',
        run: () => {
          map.setMinimapZoomRange?.(1000, true);
          return '小地图缩放已切至 1KM';
        },
      },
      {
        id: 'fog-radar-3km',
        label: '战术雷达 3KM',
        hint: '中距战区态势',
        run: () => {
          map.setMinimapZoomRange?.(3000, true);
          return '小地图缩放已切至 3KM';
        },
      },
      {
        id: 'fog-radar-9km',
        label: '战术雷达 9KM',
        hint: '全图战略总览',
        run: () => {
          map.setMinimapZoomRange?.(9000, true);
          return '小地图缩放已切至 9KM 全图';
        },
      },
      {
        id: 'fog-probe-center',
        label: '探针查询镜头中心',
        hint: 'queryFogAt(cx, cz)',
        tone: 'safe',
        run: () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const res = map.queryFogAt?.(cam.x, cam.z);
          if (!res) {
            lastProbeText = `(${Math.round(cam.x)}, ${Math.round(cam.z)}) 无迷雾数据`;
          } else {
            lastProbeText = `(${Math.round(cam.x)}, ${Math.round(cam.z)}) vis=${res.visible ? '可见' : '遮蔽'} exp=${res.explored ? '已探' : '未探'}`;
          }
          probeNote.textContent = lastProbeText;
          return `迷雾探针：${lastProbeText}`;
        },
      },
    ], ctx));
    frag.appendChild(secScen);

    const secCtrl = createSection('迷雾与双态雷达切换', 'fog-of-war-v1');
    const fogToggle = createToggleRow({
      id: 'fog-enabled',
      label: '启用战争迷雾 (fogEnabled)',
      desc: '实时切换地表迷雾通道与小地图同步',
      checked: Boolean(fog0.enabled),
      onChange: next => map.setFogEnabled?.(next),
    }, ctx);
    secCtrl.appendChild(fogToggle.el);

    const expandToggle = createToggleRow({
      id: 'minimap-expanded',
      label: '展开战术大地图 (M)',
      desc: '校验双态主题与视野框联动',
      checked: Boolean(hud0.minimapExpanded),
      onChange: next => {
        map.setMinimapExpanded?.(next);
        return next;
      },
    }, ctx);
    secCtrl.appendChild(expandToggle.el);

    const themeSel = createSelectRow({
      id: 'minimap-theme',
      label: '雷达视觉主题',
      value: hud0.minimapThemeMode || 'auto',
      options: [
        { value: 'auto', label: '自动双态 (auto)' },
        { value: 'military_glow', label: '军图微光 B+' },
        { value: 'phosphor_radar', label: '暗 P31 磷光绿' },
      ],
      onChange: val => map.setMinimapThemeMode?.(val, false),
    }, ctx);
    secCtrl.appendChild(themeSel.el);

    const probeNote = createInfoNote(lastProbeText, 'muted');
    secCtrl.appendChild(probeNote);
    frag.appendChild(secCtrl);

    const secTele = createSection('4Hz 迷雾与小地图遥测', 'LIVE', 'ground');
    const tele = createTelemetryGrid([
      { key: 'state', label: '迷雾通道 / 版本' },
      { key: 'grid', label: '网格尺寸 / 同步' },
      { key: 'emitters', label: '发射源 / 幽灵标' },
      { key: 'radar', label: '雷达视距 / 激活主题' },
    ]);
    secTele.appendChild(tele.el);
    frag.appendChild(secTele);

    return {
      el: frag,
      refresh() {
        const m = getMap();
        if (!m) return;
        const f = m.getFogStats?.() || {};
        const h = m.getUiHudState?.() || {};
        fogToggle.setChecked(Boolean(f.enabled));
        expandToggle.setChecked(Boolean(h.minimapExpanded));
        tele.update({
          state: `${f.passActive ? 'ACTIVE' : 'OFF'} · v${f.gridVersion ?? 0}`,
          grid: `${f.width ?? 0}×${f.height ?? 0} · ${f.minimapFogActive ? '同步' : '关闭'}`,
          emitters: `${f.emitterCount ?? 0} 源 / ${f.ghostCount ?? 0} 幽灵`,
          radar: `${h.minimapRangeM ?? 0}m · ${h.minimapActiveTheme || h.minimapThemeMode || '-'}`,
        });
      },
    };
  },
  getDiagnostics() {
    const m = getMap();
    if (!m) return { available: false };
    return {
      available: true,
      fogStats: m.getFogStats?.() || null,
      minimapState: m.getMinimapState?.() || null,
    };
  },
});
