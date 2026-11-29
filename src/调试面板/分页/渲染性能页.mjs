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
      secShell.appendChild(createInfoNote('当前非 9km 3D 实战页，显示窗口、DPR 与内存实时快照。', 'muted'));
      const shellTele = createTelemetryGrid([
        { key: 'vp', label: '窗口尺寸 / DPR' },
        { key: 'heap', label: 'JS Heap 占用' },
        { key: 'route', label: '当前路由' },
        { key: 'layout', label: '面板响应式态' },
      ]);
      secShell.appendChild(shellTele.el);
      frag.appendChild(secShell);
      return {
        el: frag,
        refresh() {
          const heap = performance.memory
            ? `${(performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1)} MiB`
            : '浏览器未暴露';
          shellTele.update({
            vp: `${window.innerWidth}×${window.innerHeight} @${(window.devicePixelRatio || 1).toFixed(2)}x`,
            heap,
            route: ctx.route,
            layout: window.__SCV_DEV_PANEL__?.getLayoutMode?.() || '-',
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
    frag.appendChild(secCtrl);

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
        bloomToggle.setChecked(Boolean(pp.bloomEnabled));
        shimmerToggle.setChecked(Boolean(pp.heatShimmerEnabled));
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
    };
  },
});
