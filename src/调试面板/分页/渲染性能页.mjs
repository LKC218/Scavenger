/**
 * 首批核心分页 4：渲染与性能（680p A1 微缩沙盘 / Bloom / DoF / 热浪 / GPU 计数）。
 * 仅调用公开句柄 window.__SCV_MAP__（或在主入口页优雅读取基础环境指标）。
 */

import {
  createSection,
  createScenarioGrid,
  createToggleRow,
  createSelectRow,
  createRangeRow,
  createTelemetryGrid,
  createInfoNote,
} from '../标准积木.mjs';

function getMap() {
  return typeof window !== 'undefined' ? window.__SCV_MAP__ || null : null;
}

function getVehicleLights() {
  return typeof window !== 'undefined' ? window.__SCV_VEHICLE_LIGHTS__ || null : null;
}

function createLightModeRow(ctx) {
  const api = getVehicleLights();
  return createSelectRow({
    id: 'perf-veh-light-mode',
    label: '全库载具指示灯策略',
    value: api?.getMode?.() || 'on',
    options: [
      { value: 'on', label: '常亮高显 (on)' },
      { value: 'blackout', label: '战术灯火管制 (blackout)' },
    ],
    onChange: val => getVehicleLights()?.setMode?.(val),
  }, ctx);
}

export const RENDER_PERF_DEV_TAB = Object.freeze({
  id: 'render-perf',
  title: '渲染与性能',
  shortTitle: '渲染性能',
  description: '680p A1 渲染基线画幅、Bloom/DoF/热浪开关、FPS/P95 与 GPU 计数',
  order: 40,
  routes: ['*'],
  lifecycle: 'persistent',
  ownerTask: 'SCAV-40',
  render(ctx) {
    const frag = document.createDocumentFragment();
    const map = getMap();

    if (!map) {
      const secShell = createSection('运行环境与视口快照', '全站轻壳', 'select');
      secShell.appendChild(createInfoNote('当前非 9km 3D 实战页，显示窗口、DPR 与载具指示灯实时策略。', 'muted'));
      secShell.appendChild(createLightModeRow(ctx).el);
      const shellTele = createTelemetryGrid([
        { key: 'vp', label: '窗口尺寸 / DPR' },
        { key: 'heap', label: 'JS Heap 占用' },
        { key: 'route', label: '当前路由' },
        { key: 'lights', label: '指示灯生效态' },
      ]);
      secShell.appendChild(shellTele.el);
      frag.appendChild(secShell);
      return {
        el: frag,
        refresh() {
          const heap = performance.memory
            ? `${(performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1)} MiB`
            : '浏览器未暴露';
          const ls = getVehicleLights()?.getStats?.();
          shellTele.update({
            vp: `${window.innerWidth}×${window.innerHeight} @${(window.devicePixelRatio || 1).toFixed(2)}x`,
            heap,
            route: ctx.route,
            lights: ls ? `${ls.activeMode}→${ls.lastEffectiveMode} (${ls.lastLightCount})` : '-',
          });
        },
      };
    }

    const pp0 = map.getPostprocessState?.() || {};

    // 1. 680p 双画幅与帧统计场景卡
    const secScen = createSection('680p 双画幅与统计复位', 'stylized-680p-v1', 'select');
    secScen.appendChild(createScenarioGrid([
      {
        id: 'perf-aspect-169',
        label: '16:9 (1208×680)',
        hint: '标准宽屏基线',
        run: () => {
          map.setAspectProfile?.('16:9');
          return '画幅已锁定 16:9 (1208×680)';
        },
      },
      {
        id: 'perf-aspect-219',
        label: '21:9 (1588×680)',
        hint: '超宽屏 Hor+ 基线',
        run: () => {
          map.setAspectProfile?.('21:9');
          return '画幅已锁定 21:9 (1588×680)';
        },
      },
      {
        id: 'perf-aspect-full',
        label: '自适应全屏 680p',
        hint: '按窗口纵横比延展',
        run: () => {
          map.setAspectProfile?.('full');
          return '画幅已切至全屏自适应 680p';
        },
      },
      {
        id: 'perf-reset-frames',
        label: '清零 FPS/P95 统计',
        hint: '重新采样当前视角',
        tone: 'safe',
        run: () => {
          map.resetFrames?.();
          return '已清零帧耗时统计缓冲区';
        },
      },
    ], ctx));
    frag.appendChild(secScen);

    // 2. 后处理与草丛控制
    const secCtrl = createSection('A1 后处理与植被档位', pp0.styleRevision || 'a1-v2');
    const bloomToggle = createToggleRow({
      id: 'perf-bloom',
      label: 'HDR 阈值 Bloom 泛光',
      checked: Boolean(pp0.bloomEnabled),
      onChange: next => {
        map.setBloomEnabled?.(next, false);
        return next;
      },
    }, ctx);
    secCtrl.appendChild(bloomToggle.el);

    const shimmerToggle = createToggleRow({
      id: 'perf-shimmer',
      label: '固定翼喷口热浪扭曲',
      checked: Boolean(pp0.heatShimmerEnabled),
      onChange: next => {
        map.setHeatShimmerEnabled?.(next);
        return next;
      },
    }, ctx);
    secCtrl.appendChild(shimmerToggle.el);

    const dofSel = createSelectRow({
      id: 'perf-dof',
      label: '远景 3D 移轴景深 (DoF)',
      value: pp0.dofMode || 'soft',
      options: [
        { value: 'off', label: '关闭 (off)' },
        { value: 'soft', label: '柔和 (soft)' },
        { value: 'standard', label: '标准 (standard)' },
      ],
      onChange: val => map.setDofMode?.(val, false),
    }, ctx);
    secCtrl.appendChild(dofSel.el);

    const grassRange = createRangeRow({
      id: 'perf-grass-tier',
      label: '近景立体草丛档位',
      min: 0,
      max: 3,
      step: 1,
      value: 2,
      format: v => `${v} 档`,
      onChange: v => map.setGrassTier?.(v),
    }, ctx);
    secCtrl.appendChild(grassRange.el);
    secCtrl.appendChild(createLightModeRow(ctx).el);
    frag.appendChild(secCtrl);

    // 2.5 外围黑曜石算力沙盘（方案 A）
    const ok0 = getMap()?.getOutskirtsState?.() || {};
    const secOutskirts = createSection('外围黑曜石算力沙盘（方案 A）', ok0.palette || 'cobalt');
    const outPaletteRow = createSelectRow({
      id: 'outskirts-palette',
      label: '外围算力配色预设',
      value: ok0.palette || 'cobalt',
      options: [
        { value: 'cobalt', label: '冷钴电算（默认 · COBALT）' },
        { value: 'gold', label: '烟炭双金（AMBER GOLD）' },
        { value: 'hybrid', label: '冷蓝金锋（HYBRID）' },
      ],
      onChange: (value) => getMap()?.setOutskirtsConfig?.({ palette: value }),
    }, ctx);
    secOutskirts.appendChild(outPaletteRow.el);
    const outFloatingToggle = createToggleRow({
      id: 'outskirts-floating-beads',
      label: '悬浮 3D 珠粒脉冲（关闭可降级为方案 C）',
      checked: ok0.floatingBeads !== false,
      onChange: (checked) => getMap()?.setOutskirtsConfig?.({ floatingBeads: checked }),
    }, ctx);
    secOutskirts.appendChild(outFloatingToggle.el);
    const outSleepToggle = createToggleRow({
      id: 'outskirts-auto-sleep',
      label: '地图中央视图自动零算力休眠',
      checked: ok0.autoSleepInsideMap !== false,
      onChange: (checked) => getMap()?.setOutskirtsConfig?.({ autoSleepInsideMap: checked }),
    }, ctx);
    secOutskirts.appendChild(outSleepToggle.el);
    secOutskirts.appendChild(createRangeRow({
      id: 'outskirts-active-ratio',
      label: '粒子激活脉冲比例',
      min: 0.04,
      max: 0.34,
      step: 0.01,
      value: Number(ok0.activeRatio ?? 0.11),
      format: (v) => `${Math.round(Number(v) * 100)}%`,
      onChange: (v) => getMap()?.setOutskirtsConfig?.({ activeRatio: Number(v) }),
    }, ctx).el);
    secOutskirts.appendChild(createRangeRow({
      id: 'outskirts-wave-speed',
      label: '谐波脉冲扫掠流速',
      min: 0.1,
      max: 2.0,
      step: 0.05,
      value: Number(ok0.waveSpeed ?? 0.8),
      format: (v) => `${Number(v).toFixed(2)}×`,
      onChange: (v) => getMap()?.setOutskirtsConfig?.({ waveSpeed: Number(v) }),
    }, ctx).el);
    secOutskirts.appendChild(createScenarioGrid([
      {
        id: 'outskirts-wake-demo',
        label: '触发外围激活脉冲演示',
        hint: '边界方向释放 6.5s 单向扫描波纹（不驻留定时器）',
        run: () => getMap()?.triggerOutskirtsWakeDemo?.(),
      },
    ], ctx));
    const teleOutskirts = createTelemetryGrid([
      { key: 'scheme', label: '方案 / 休眠态' },
      { key: 'drawCalls', label: '外围 DrawCall / 演示波' },
    ]);
    secOutskirts.appendChild(teleOutskirts.el);
    frag.appendChild(secOutskirts);

    // 3. 4Hz 性能遥测
    const secTele = createSection('4Hz 渲染与 GPU 遥测', 'LIVE', 'safe');
    const tele = createTelemetryGrid([
      { key: 'fps', label: '平均 FPS / P95' },
      { key: 'res', label: '内部分辨率 / MSAA' },
      { key: 'dc', label: 'DrawCalls / Opaque+VFX' },
      { key: 'tri', label: 'Triangles / 草丛数' },
      { key: 'mem', label: 'Tex+Geo 估算 / Heap' },
      { key: 'pass', label: 'A1 调色 / DoF / 热浪' },
    ]);
    secTele.appendChild(tele.el);
    frag.appendChild(secTele);

    return {
      el: frag,
      refresh() {
        const m = getMap();
        if (!m) return;
        const met = m.getTransitionAndMemoryMetrics?.() || {};
        const pp = m.getPostprocessState?.() || {};
        const gr = m.getGrassState?.() || {};
        const ok = m.getOutskirtsState?.() || {};
        bloomToggle.setChecked(Boolean(pp.bloomEnabled));
        shimmerToggle.setChecked(Boolean(pp.heatShimmerEnabled));
        outPaletteRow.setValue?.(ok.palette || 'cobalt');
        outFloatingToggle.setChecked(ok.floatingBeads !== false);
        outSleepToggle.setChecked(ok.autoSleepInsideMap !== false);
        teleOutskirts.update({
          scheme: `${ok.scheme || 'A'} · ${ok.autoSleeping ? '休眠(0)' : (ok.visible ? '激活' : '裁剪')}`,
          drawCalls: `${ok.activeDrawCalls ?? 0} DC · ${ok.wakeDemoActive ? '脉冲中' : '常驻'}`,
        });
        tele.update({
          fps: `${met.average_fps ?? 0} FPS · ${met.p95_ms ?? 0}ms`,
          res: `${pp.internalWidth ?? 0}×${pp.internalHeight ?? 0} · ${pp.msaaSamples ?? 0}x`,
          dc: `${met.drawCalls ?? 0} (${pp.lastOpaqueDrawCalls ?? 0}+${pp.lastVfxOverlayDrawCalls ?? 0})`,
          tri: `${Math.round((met.triangles ?? 0) / 1000)}k · ${gr.grassCount ?? 0}`,
          mem: `${((met.estimatedGpuTexturesMiB || 0) + (met.estimatedGpuGeometryMiB || 0)).toFixed(0)}M / ${met.jsHeapMiB ?? 0}M`,
          pass: `${pp.dioramaGradeActive ? 'A1' : '-'} / ${pp.dofActive ? pp.dofMode : 'off'} / ${pp.heatShimmerCount ?? 0}`,
        });
      },
    };
  },
  getDiagnostics() {
    const m = getMap();
    if (!m) {
      return {
        available: false,
        viewport: [window.innerWidth, window.innerHeight],
      };
    }
    return {
      available: true,
      baseline: m.getRenderBaseline?.() || null,
      metrics: m.getTransitionAndMemoryMetrics?.() || null,
      postprocess: m.getPostprocessState?.() || null,
      outskirts: m.getOutskirtsState?.() || null,
      vehicleLights: getVehicleLights()?.getStats?.() || null,
    };
  },
});
