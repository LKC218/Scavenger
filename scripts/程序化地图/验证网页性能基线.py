"""Scavenger 网页端硬件 WebGL 性能基线与 Phase 1 门禁自动采集脚本（只读探针）。

覆盖项：
1. 普通玩家单次冷启动与后台全精度升级真实基线（不外部重复调用 waitForFullPrecision，
   分离记录冷启动 LongTask 观察项与 coreReady 后后台升级 LongTask / 峰值堆，作为 Phase 3 触发闸门）；
2. upgradeToFullPrecision() 并发重入单例锁校验 + WebGL 绘制探针核验道面网格仅提交 1 次；
3. 热路径每帧强制回流（#canvas-host clientWidth/Height）、getComputedStyle 与静止名牌 DOM 写入归零核验；
4. 正式 50 车满编（MAX_HERO_UNITS = 50）与修参 100 混编（50 己方）10Hz 纯模拟耗时及实时帧率/P95；
5. 460m 中景与快速缩放观察项（供 Phase 2 参考）；
6. /editor 放楼、清楼与地形笔刷后的战争迷雾遮挡实时局部失效闭环校验；
7. --memory-audit 只读内存与显存构成摸底模式（SCAV-52）：采集浏览器进程树真实 OS 内存、
   无侵入 WebGL GPU 显存分类账、CDP 强制 GC 前/后堆与大 ArrayBuffer 归属 Top 清单。
"""
from __future__ import annotations

import argparse
from collections import defaultdict
import json
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT_BASE = ROOT / "tmp" / "perf-opt-baseline"


INIT_PROBE_JS = r"""
(() => {
  const perfProbe = {
    navStart: performance.now(),
    longTasks: [],
    drawCaptureActive: false,
    drawCalls: [],
    totalTriangles: 0,
  };
  window.__SCV_PERF_PROBE__ = perfProbe;

  if (typeof PerformanceObserver === 'function') {
    try {
      const obs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          perfProbe.longTasks.push({
            startTime: Number(entry.startTime.toFixed(1)),
            duration: Number(entry.duration.toFixed(1)),
            name: entry.name || 'self',
          });
        }
      });
      obs.observe({ type: 'longtask', buffered: true });
    } catch {
      // 忽略不支持 longtask 的环境
    }
  }

  function wrapProto(proto) {
    if (!proto || proto.__scvPerfWrapped) return;
    proto.__scvPerfWrapped = true;
    const origDrawElements = proto.drawElements;
    if (typeof origDrawElements === 'function') {
      proto.drawElements = function (mode, count, type, offset) {
        if (perfProbe.drawCaptureActive) {
          const tris = mode === 4 ? Math.floor(count / 3) : 0;
          perfProbe.totalTriangles += tris;
          perfProbe.drawCalls.push({ fn: 'drawElements', mode, count, instances: 1, tris });
        }
        return origDrawElements.call(this, mode, count, type, offset);
      };
    }
    const origDrawElementsInstanced = proto.drawElementsInstanced;
    if (typeof origDrawElementsInstanced === 'function') {
      proto.drawElementsInstanced = function (mode, count, type, offset, instanceCount) {
        if (perfProbe.drawCaptureActive) {
          const tris = mode === 4 ? Math.floor(count / 3) * (instanceCount || 0) : 0;
          perfProbe.totalTriangles += tris;
          perfProbe.drawCalls.push({
            fn: 'drawElementsInstanced',
            mode,
            count,
            instances: instanceCount || 0,
            tris,
          });
        }
        return origDrawElementsInstanced.call(this, mode, count, type, offset, instanceCount);
      };
    }
  }
  if (typeof WebGL2RenderingContext !== 'undefined') wrapProto(WebGL2RenderingContext.prototype);
  if (typeof WebGLRenderingContext !== 'undefined') wrapProto(WebGLRenderingContext.prototype);
})();
"""


def _percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    idx = min(len(s) - 1, max(0, int(len(s) * p)))
    return float(s[idx])


def _launch_args(angle_backend: str) -> list[str]:
    args = [
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--use-gl=angle",
        f"--use-angle={angle_backend}",
        "--enable-precise-memory-info",
    ]
    if angle_backend != "swiftshader":
        args.append("--disable-gpu-vsync")
    return args


def run_probe(
    *,
    channel: str,
    base_url: str,
    out_dir: Path,
    angle_backend: str,
    headed: bool,
    sim_peak_limit_ms: float,
    min_fps: float,
    check_phase3: bool = False,
    max_upgrade_longtask_ms: float = 60.0,
    max_peak_heap_mib: float = 380.0,
) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict = {
        "channel": channel,
        "angle_backend": angle_backend,
        "headed": headed,
        "base_url": base_url,
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "checks": [],
        "errors": [],
        "metrics": {},
    }

    def record(name: str, passed: bool, details=None) -> None:
        report["checks"].append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel, headless=not headed, args=_launch_args(angle_backend))
        report["browser_version"] = browser.version
        try:
            # =========================================================================
            # Run A: 普通玩家单次冷启动与后台全精度升级基线（绝不外部重复调用 waitForFullPrecision）
            # =========================================================================
            ctx_a = browser.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
            ctx_a.add_init_script(INIT_PROBE_JS)
            page = ctx_a.new_page()
            page.on("pageerror", lambda err: report["errors"].append(f"pageerror: {err}"))
            page.on(
                "console",
                lambda msg: report["errors"].append(f"console.{msg.type}: {msg.text}")
                if msg.type == "error"
                else None,
            )
            page.on(
                "response",
                lambda resp: report["errors"].append(f"http.{resp.status}: {resp.url}")
                if resp.status >= 400
                else None,
            )

            t_nav = time.perf_counter()
            page.goto(f"{base_url}/play?aspect=16:9", wait_until="domcontentloaded", timeout=60000)

            core_ready_ms = None
            full_ready_ms = None
            peak_heap_mib = 0.0
            peak_heap_at_ms = 0.0
            heap_samples: list[dict] = []

            deadline = time.perf_counter() + 90.0
            while time.perf_counter() < deadline:
                snap = page.evaluate(
                    """() => {
                        const m = window.__SCV_MAP__;
                        const heap = performance.memory ? performance.memory.usedJSHeapSize / (1024 * 1024) : 0;
                        return {
                            nowMs: performance.now(),
                            core: Boolean(m && m.isCoreReady && m.isCoreReady()),
                            full: Boolean(m && m.isFullPrecisionReady && m.isFullPrecisionReady()),
                            heapMiB: Number(heap.toFixed(2)),
                        };
                    }"""
                )
                if snap["heapMiB"] > peak_heap_mib:
                    peak_heap_mib = snap["heapMiB"]
                    peak_heap_at_ms = snap["nowMs"]
                heap_samples.append({"tMs": round(snap["nowMs"], 1), "heapMiB": snap["heapMiB"]})
                if core_ready_ms is None and snap["core"]:
                    core_ready_ms = snap["nowMs"]
                if snap["full"]:
                    full_ready_ms = snap["nowMs"]
                    break
                page.wait_for_timeout(80)

            if full_ready_ms is None:
                raise RuntimeError("等待普通玩家自然完成 fullPrecisionReady 超时 (>90s)")

            page.wait_for_timeout(600)

            boot_data = page.evaluate(
                r"""({ coreReadyMs, fullReadyMs }) => {
                    const probe = window.__SCV_PERF_PROBE__;
                    const resources = performance.getEntriesByType('resource');
                    let transferBytes = 0;
                    for (const r of resources) {
                        transferBytes += (r.transferSize || r.encodedBodySize || 0);
                    }
                    const bootMetrics = window.__SCV_MAP__.getBootMetrics();
                    const windowStartMs = (bootMetrics?.perfDiag?.bootEndMs > 0)
                        ? bootMetrics.perfDiag.bootEndMs
                        : coreReadyMs;
                    const coldTasks = probe.longTasks.filter(t => t.startTime < windowStartMs - 2);
                    const postCoreTasks = probe.longTasks.filter(
                        t => t.startTime >= windowStartMs - 2 && t.startTime <= fullReadyMs + 500
                    );
                    const maxCold = coldTasks.reduce((a, b) => Math.max(a, b.duration), 0);
                    const maxPostCore = postCoreTasks.reduce((a, b) => Math.max(a, b.duration), 0);
                    const slowResources = resources
                        .map(r => ({
                            name: String(r.name || '').replace(/^https?:\/\/[^/]+/, ''),
                            startMs: Number((r.startTime || 0).toFixed(1)),
                            durMs: Number((r.duration || 0).toFixed(1)),
                            sizeKiB: Number(((r.transferSize || r.encodedBodySize || 0) / 1024).toFixed(1)),
                        }))
                        .sort((a, b) => b.durMs - a.durMs)
                        .slice(0, 10);
                    const steadyHeap = performance.memory ? performance.memory.usedJSHeapSize / (1024 * 1024) : 0;
                    const glCanvas = document.querySelector('#canvas-host > canvas');
                    let glRenderer = 'unknown';
                    try {
                        const gl = glCanvas?.getContext('webgl2') || glCanvas?.getContext('webgl');
                        const ext = gl?.getExtension('WEBGL_debug_renderer_info');
                        if (gl && ext) glRenderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
                        else if (gl) glRenderer = gl.getParameter(gl.RENDERER);
                    } catch {}

                    // 捕获单帧 WebGL 绘制调用核验道面网格提交次数
                    probe.drawCalls = [];
                    probe.totalTriangles = 0;
                    probe.drawCaptureActive = true;
                    window.__SCV_MAP__.stepSimAndRender(0.01667, performance.now() * 0.001, true);
                    probe.drawCaptureActive = false;

                    const roadDraws = probe.drawCalls.filter(d => d.count === 491229);
                    return {
                        glRenderer,
                        bootMetrics,
                        windowStartMs: Number(windowStartMs.toFixed(1)),
                        resourceCount: resources.length,
                        transferMiB: Number((transferBytes / (1024 * 1024)).toFixed(2)),
                        steadyHeapMiB: Number(steadyHeap.toFixed(2)),
                        coldLongTaskCount: coldTasks.length,
                        coldMaxLongTaskMs: Number(maxCold.toFixed(1)),
                        postCoreLongTaskCount: postCoreTasks.length,
                        postCoreMaxLongTaskMs: Number(maxPostCore.toFixed(1)),
                        postCoreTopTasks: postCoreTasks.slice().sort((a, b) => b.duration - a.duration).slice(0, 8),
                        slowResources,
                        singleFrameDrawCalls: probe.drawCalls.length,
                        singleFrameTriangles: probe.totalTriangles,
                        roadMeshDrawCount: roadDraws.length,
                    };
                }""",
                {"coreReadyMs": core_ready_ms or 0.0, "fullReadyMs": full_ready_ms},
            )

            report["metrics"]["clean_single_pass_boot"] = {
                "wallElapsedSec": round(time.perf_counter() - t_nav, 2),
                "coreReadyMs": round(core_ready_ms or 0.0, 1),
                "fullPrecisionReadyMs": round(full_ready_ms, 1),
                "upgradeWindowMs": round(full_ready_ms - (core_ready_ms or 0.0), 1),
                "peakJsHeapMiB": round(peak_heap_mib, 2),
                "peakHeapAtMs": round(peak_heap_at_ms, 1),
                **boot_data,
                "phase3_gate_triggered": (
                    boot_data["postCoreMaxLongTaskMs"] > 60.0 or peak_heap_mib > 380.0
                ),
            }
            record(
                "道面网格(491229索引)仅提交1次(无重复叠画)",
                boot_data["roadMeshDrawCount"] == 1,
                {"roadMeshDrawCount": boot_data["roadMeshDrawCount"], "glRenderer": boot_data["glRenderer"]},
            )
            if check_phase3:
                record(
                    f"后台全精度升级单次最长LongTask<={max_upgrade_longtask_ms}ms",
                    boot_data["postCoreMaxLongTaskMs"] <= max_upgrade_longtask_ms,
                    {
                        "postCoreMaxLongTaskMs": boot_data["postCoreMaxLongTaskMs"],
                        "postCoreLongTaskCount": boot_data["postCoreLongTaskCount"],
                        "scvhUsedWorker": bool(boot_data.get("bootMetrics", {}).get("perfDiag", {}).get("scvhUsedWorker")),
                        "topTasks": boot_data["postCoreTopTasks"][:5],
                    },
                )
                record(
                    f"/play全链路JS堆峰值<={max_peak_heap_mib}MiB",
                    peak_heap_mib <= max_peak_heap_mib,
                    {
                        "peakJsHeapMiB": round(peak_heap_mib, 2),
                        "steadyHeapMiB": boot_data["steadyHeapMiB"],
                    },
                )

            # =========================================================================
            # Run B: 热路径强制回流 / CSS 查询 / 静止名牌 DOM 写入归零核验
            # =========================================================================
            hotpath = page.evaluate(
                """async () => {
                    const host = document.getElementById('canvas-host');
                    const origCW = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');
                    const origCH = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight');
                    const origGCS = window.getComputedStyle;
                    const origText = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');

                    let hostClientReads = 0;
                    let gcsCalls = 0;
                    let labelTextWrites = 0;

                    Object.defineProperty(Element.prototype, 'clientWidth', {
                        configurable: true,
                        get() {
                            if (this === host) hostClientReads += 1;
                            return origCW.get.call(this);
                        },
                    });
                    Object.defineProperty(Element.prototype, 'clientHeight', {
                        configurable: true,
                        get() {
                            if (this === host) hostClientReads += 1;
                            return origCH.get.call(this);
                        },
                    });
                    window.getComputedStyle = function (...args) {
                        gcsCalls += 1;
                        return origGCS.apply(this, args);
                    };
                    Object.defineProperty(Node.prototype, 'textContent', {
                        configurable: true,
                        get() { return origText.get.call(this); },
                        set(v) {
                            const el = this.nodeType === 1 ? this : this.parentElement;
                            if (el && el.closest && el.closest('.scv-label')) {
                                labelTextWrites += 1;
                            }
                            return origText.set.call(this, v);
                        },
                    });

                    try {
                        // 先稳态跑 3 帧让初次缓存稳定，再归零计数
                        for (let i = 0; i < 3; i++) {
                            await new Promise(r => requestAnimationFrame(r));
                        }
                        hostClientReads = 0;
                        gcsCalls = 0;
                        labelTextWrites = 0;

                        // 阶段 1：60 帧静止稳态（手动隔离 UI 140ms 定时刷新以外的纯主循环帧）
                        window.__SCV_MAP__.setManualLoop(true);
                        const baseSec = performance.now() * 0.001;
                        for (let f = 0; f < 60; f++) {
                            window.__SCV_MAP__.stepSimAndRender(0.01667, baseSec + f * 0.01667, true);
                        }
                        const steady = {
                            hostClientReads,
                            gcsCalls,
                            labelTextWrites,
                        };

                        // 阶段 2：30 帧连续平移 + 镜头步进
                        hostClientReads = 0;
                        gcsCalls = 0;
                        const camCtrl = window.__SCV_INTERACTION__?.cameraCtrl;
                        for (let f = 0; f < 30; f++) {
                            camCtrl?.panByPixels?.(8, 5);
                            camCtrl?.step?.(16.67, performance.now(), new Set());
                            window.__SCV_INTERACTION__?.renderOverlay?.();
                        }
                        camCtrl?.endPointerDrag?.();
                        const panning = {
                            hostClientReads,
                            gcsCalls,
                        };
                        window.__SCV_MAP__.setManualLoop(false);
                        return { steady, panning };
                    } finally {
                        Object.defineProperty(Element.prototype, 'clientWidth', origCW);
                        Object.defineProperty(Element.prototype, 'clientHeight', origCH);
                        window.getComputedStyle = origGCS;
                        Object.defineProperty(Node.prototype, 'textContent', origText);
                    }
                }"""
            )
            report["metrics"]["hotpath_probe"] = hotpath
            ok_hotpath = (
                hotpath["steady"]["hostClientReads"] == 0
                and hotpath["steady"]["gcsCalls"] == 0
                and hotpath["steady"]["labelTextWrites"] == 0
                and hotpath["panning"]["hostClientReads"] == 0
                and hotpath["panning"]["gcsCalls"] == 0
            )
            record("热路径强制回流/getComputedStyle/静止名牌写DOM全归零", ok_hotpath, hotpath)

            # =========================================================================
            # Run C1: 正式 50 车满编（MAX_HERO_UNITS = 50）10Hz 纯模拟与实时 rAF 性能
            # =========================================================================
            deploy_50 = page.evaluate(
                """async () => {
                    await window.__SCV_MAP__.resetDefaultRoster();
                    await window.__SCV_MAP__.setCameraView(0, 85, 220, 0, { immediate: true });
                    // 填满 5 大配额合计 50 车（默认已有 1 重甲 + 1 旋翼 + 1 固定翼）
                    const plan = [
                        ['US_M1A2', 11],
                        ['US_LAV25', 16],
                        ['US_M109A7', 8],
                        ['US_AH64D', 7],
                        ['US_A10', 5],
                    ];
                    let idx = 0;
                    for (const [slug, count] of plan) {
                        for (let k = 0; k < count; k++) {
                            const col = idx % 10;
                            const row = Math.floor(idx / 10);
                            const wx = -90 + col * 20;
                            const wz = 20 + row * 22;
                            await window.__SCV_MAP__.deployVehicle(slug, { x: wx, z: wz }, { select: false, notify: false });
                            idx += 1;
                        }
                    }
                    // 预热 8 帧（8 * 16.67ms = 133ms >= 100ms），确保至少完成 1 次真实 10Hz 迷雾首次局部块填充
                    window.__SCV_MAP__.setManualLoop(true);
                    const tBase = performance.now() * 0.001 + 10;
                    const warmupSteps = [];
                    for (let w = 0; w < 8; w++) {
                        const tw0 = performance.now();
                        window.__SCV_MAP__.stepSimAndRender(0.01667, tBase + w * 0.01667, false);
                        warmupSteps.push(Number((performance.now() - tw0).toFixed(3)));
                    }

                    // 连续 24 步纯模拟（覆盖 4 次 10Hz 迷雾节拍）
                    const simSteps = [];
                    for (let i = 0; i < 24; i++) {
                        const t0 = performance.now();
                        window.__SCV_MAP__.stepSimAndRender(0.01667, tBase + 0.2 + i * 0.01667, false);
                        simSteps.push(Number((performance.now() - t0).toFixed(3)));
                    }

                    // 单帧真实 WebGL 绘制统计
                    const probe = window.__SCV_PERF_PROBE__;
                    probe.drawCalls = [];
                    probe.totalTriangles = 0;
                    probe.drawCaptureActive = true;
                    window.__SCV_MAP__.stepSimAndRender(0.01667, tBase + 0.7, true);
                    probe.drawCaptureActive = false;
                    const webglDrawCalls = probe.drawCalls.length;
                    const webglTriangles = probe.totalTriangles;

                    // 实时 120 帧 rAF 采样
                    window.__SCV_MAP__.setManualLoop(false);
                    const rafDeltas = [];
                    await new Promise((resolve) => {
                        let last = performance.now();
                        let count = 0;
                        function tick(now) {
                            if (count > 5) rafDeltas.push(now - last);
                            last = now;
                            count += 1;
                            if (rafDeltas.length >= 120) resolve();
                            else requestAnimationFrame(tick);
                        }
                        requestAnimationFrame(tick);
                    });

                    const hud = window.__SCV_MAP__.getUiHudState();
                    const mem = window.__SCV_MAP__.getTransitionAndMemoryMetrics();
                    const fog = window.__SCV_MAP__.getFogStats();
                    return {
                        heroCount: hud.heroCount,
                        emitterCount: fog.emitterCount,
                        warmupMaxMs: Number(Math.max(...warmupSteps).toFixed(3)),
                        simSteps,
                        simMaxMs: Number(Math.max(...simSteps).toFixed(3)),
                        simAvgMs: Number((simSteps.reduce((a, b) => a + b, 0) / simSteps.length).toFixed(3)),
                        rafDeltas,
                        webglDrawCalls,
                        webglTriangles,
                        jsHeapMiB: mem.jsHeapMiB,
                    };
                }"""
            )
            raf50 = deploy_50.pop("rafDeltas")
            avg50 = sum(raf50) / max(1, len(raf50))
            fps50 = 1000.0 / avg50 if avg50 > 0 else 0.0
            deploy_50["avgFrameMs"] = round(avg50, 2)
            deploy_50["p95FrameMs"] = round(_percentile(raf50, 0.95), 2)
            deploy_50["maxFrameMs"] = round(max(raf50) if raf50 else 0.0, 2)
            deploy_50["avgFps"] = round(fps50, 1)
            report["metrics"]["hero_50_full_roster"] = deploy_50
            record(
                f"正式50车满编10Hz模拟峰值<={sim_peak_limit_ms}ms且帧率>={min_fps}FPS",
                deploy_50["heroCount"] == 50
                and deploy_50["simMaxMs"] <= sim_peak_limit_ms
                and deploy_50["avgFps"] >= min_fps,
                {
                    "heroCount": deploy_50["heroCount"],
                    "simMaxMs": deploy_50["simMaxMs"],
                    "avgFps": deploy_50["avgFps"],
                    "p95FrameMs": deploy_50["p95FrameMs"],
                },
            )

            # =========================================================================
            # Run C2: 修参 100 混编（50 己方）10Hz 纯模拟与实时 rAF 性能
            # =========================================================================
            mixed_100 = page.evaluate(
                """async () => {
                    window.__SCV_MAP__.setLoadMode('100_mixed_combat');
                    await window.__SCV_MAP__.setCameraView(0, 85, 220, 0, { immediate: true });
                    window.__SCV_MAP__.setManualLoop(true);
                    const tBase = performance.now() * 0.001 + 50;
                    const warmupSteps = [];
                    for (let w = 0; w < 8; w++) {
                        const tw0 = performance.now();
                        window.__SCV_MAP__.stepSimAndRender(0.01667, tBase + w * 0.01667, false);
                        warmupSteps.push(Number((performance.now() - tw0).toFixed(3)));
                    }

                    const simSteps = [];
                    for (let i = 0; i < 24; i++) {
                        const t0 = performance.now();
                        window.__SCV_MAP__.stepSimAndRender(0.01667, tBase + 0.2 + i * 0.01667, false);
                        simSteps.push(Number((performance.now() - t0).toFixed(3)));
                    }

                    const probe = window.__SCV_PERF_PROBE__;
                    probe.drawCalls = [];
                    probe.totalTriangles = 0;
                    probe.drawCaptureActive = true;
                    window.__SCV_MAP__.stepSimAndRender(0.01667, tBase + 0.7, true);
                    probe.drawCaptureActive = false;
                    const webglDrawCalls = probe.drawCalls.length;
                    const webglTriangles = probe.totalTriangles;

                    window.__SCV_MAP__.setManualLoop(false);
                    const rafDeltas = [];
                    await new Promise((resolve) => {
                        let last = performance.now();
                        let count = 0;
                        function tick(now) {
                            if (count > 5) rafDeltas.push(now - last);
                            last = now;
                            count += 1;
                            if (rafDeltas.length >= 120) resolve();
                            else requestAnimationFrame(tick);
                        }
                        requestAnimationFrame(tick);
                    });

                    const mem = window.__SCV_MAP__.getTransitionAndMemoryMetrics();
                    const fog = window.__SCV_MAP__.getFogStats();
                    return {
                        squadCount: window.__SCV_MAP__.getUiHudState().squadCount,
                        emitterCount: fog.emitterCount,
                        warmupMaxMs: Number(Math.max(...warmupSteps).toFixed(3)),
                        simSteps,
                        simMaxMs: Number(Math.max(...simSteps).toFixed(3)),
                        simAvgMs: Number((simSteps.reduce((a, b) => a + b, 0) / simSteps.length).toFixed(3)),
                        rafDeltas,
                        webglDrawCalls,
                        webglTriangles,
                        jsHeapMiB: mem.jsHeapMiB,
                    };
                }"""
            )
            raf100 = mixed_100.pop("rafDeltas")
            avg100 = sum(raf100) / max(1, len(raf100))
            fps100 = 1000.0 / avg100 if avg100 > 0 else 0.0
            mixed_100["avgFrameMs"] = round(avg100, 2)
            mixed_100["p95FrameMs"] = round(_percentile(raf100, 0.95), 2)
            mixed_100["maxFrameMs"] = round(max(raf100) if raf100 else 0.0, 2)
            mixed_100["avgFps"] = round(fps100, 1)
            report["metrics"]["mixed_100_combat"] = mixed_100
            record(
                f"100混编(50己方过滤)10Hz模拟峰值<={sim_peak_limit_ms}ms且帧率>={min_fps}FPS",
                mixed_100["squadCount"] == 100
                and mixed_100["emitterCount"] == 50
                and mixed_100["simMaxMs"] <= sim_peak_limit_ms
                and mixed_100["avgFps"] >= min_fps,
                {
                    "squadCount": mixed_100["squadCount"],
                    "emitterCount": mixed_100["emitterCount"],
                    "simMaxMs": mixed_100["simMaxMs"],
                    "avgFps": mixed_100["avgFps"],
                    "p95FrameMs": mixed_100["p95FrameMs"],
                },
            )

            # =========================================================================
            # Run C3: 460m 中景城镇 & 快速缩放观察项（供 Phase 2 参考）
            # =========================================================================
            obs_mid_zoom = page.evaluate(
                """async () => {
                    window.__SCV_MAP__.setLoadMode('g01_vehicles');
                    await window.__SCV_MAP__.resetDefaultRoster();
                    await window.__SCV_MAP__.setCameraView(-362.5, -462.5, 460, 0.2, { immediate: true });
                    await new Promise(r => setTimeout(r, 200));
                    const probe = window.__SCV_PERF_PROBE__;
                    probe.drawCalls = [];
                    probe.totalTriangles = 0;
                    probe.drawCaptureActive = true;
                    window.__SCV_MAP__.stepSimAndRender(0.01667, performance.now() * 0.001, true);
                    probe.drawCaptureActive = false;
                    const mid460DrawCalls = probe.drawCalls.length;
                    const mid460Triangles = probe.totalTriangles;

                    // 快速缩放观察：从 9000m 切回 135m
                    await window.__SCV_MAP__.setCameraView(75, 350, 9000, 0, { immediate: true });
                    await new Promise(r => setTimeout(r, 150));
                    const zoomDeltas = [];
                    const stopZoom = { flag: false };
                    const trackPromise = new Promise((resolve) => {
                        let last = performance.now();
                        function tick(now) {
                            zoomDeltas.push(now - last);
                            last = now;
                            if (stopZoom.flag) resolve();
                            else requestAnimationFrame(tick);
                        }
                        requestAnimationFrame(tick);
                    });
                    for (const [x, z, sp] of [[-362.5, -462.5, 900], [-362.5, -462.5, 460], [-362.5, -462.5, 135]]) {
                        await window.__SCV_MAP__.setCameraView(x, z, sp, 0, { immediate: true });
                        await new Promise(r => setTimeout(r, 180));
                    }
                    stopZoom.flag = true;
                    await trackPromise;
                    return {
                        mid460DrawCalls,
                        mid460Triangles,
                        rapidZoomMaxFrameMs: Number(Math.max(...zoomDeltas, 0).toFixed(1)),
                    };
                }"""
            )
            report["metrics"]["phase2_observations"] = obs_mid_zoom

            # =========================================================================
            # Run D: /editor 放楼、删楼与地形抬升笔刷的迷雾遮挡实时局部失效闭环
            # =========================================================================
            editor_fog = page.evaluate(
                """async () => {
                    await window.__SCV_MAP__.resetDefaultRoster();
                    window.__SCV_MAP__.setFogEnabled(true);
                    await window.__SCV_MAP__.setCameraView(0, 85, 220, 0, { immediate: true });
                    // 将空中两机移到远处，确保仅由地面 M1A2 照亮 (0..250, 85)
                    window.__SCV_MAP__.resetHeroVehiclePos('US_M1A2_01', 0, 85, 0);
                    window.__SCV_MAP__.resetHeroVehiclePos('US_AH64D_01', -2800, -2800, 24);
                    window.__SCV_MAP__.resetHeroVehiclePos('US_A10C_01', -2800, -2800, 200);
                    window.__SCV_MAP__.setManualLoop(true);
                    window.__SCV_MAP__.stepSimAndRender(0.01667, performance.now() * 0.001 + 200, false);

                    const before = window.__SCV_MAP__.queryFogAt(190, 85);
                    const b3 = window.__SCV_MAP__.getB3Manifest();
                    const wideWall = b3.building_prototypes.find(p => {
                        const dx = (p.bounds_max[0] - p.bounds_min[0]);
                        const dy = (p.bounds_max[1] - p.bounds_min[1]);
                        const dz = (p.bounds_max[2] - p.bounds_min[2]);
                        return dy >= 10 && Math.max(dx, dz) >= 24;
                    }) || b3.building_prototypes[0];

                    // 在 M1A2 正前方 x=95, z=85 沿 Z 轴放一排建筑形成阻挡墙
                    await window.__SCV_MAP__.addObstacleBuilding({
                        id: 'perf_fog_wall_0',
                        prototype_id: wideWall.id,
                        x: 95,
                        z: 85,
                        yaw_rad: 0,
                        scale: [1.2, 1.2, 2.5],
                    });
                    const afterAdd = window.__SCV_MAP__.queryFogAt(190, 85);

                    await window.__SCV_MAP__.clearObstacleBuildings();
                    const afterClear = window.__SCV_MAP__.queryFogAt(190, 85);

                    const verBeforeBrush = window.__SCV_MAP__.getFogStats().gridVersion;
                    window.__SCV_MAP__.applyTerrainBrush({ x: 80, z: 85, radius: 22, deltaH: 6.0, mode: 'raise' });
                    const verAfterBrush = window.__SCV_MAP__.getFogStats().gridVersion;
                    window.__SCV_MAP__.setManualLoop(false);

                    return {
                        beforeVisible: Boolean(before?.visible),
                        afterAddVisible: Boolean(afterAdd?.visible),
                        afterClearVisible: Boolean(afterClear?.visible),
                        brushRefreshedFog: verAfterBrush > verBeforeBrush,
                        protoUsed: wideWall.id,
                    };
                }"""
            )
            report["metrics"]["editor_fog_invalidation"] = editor_fog
            ok_editor_fog = (
                editor_fog["beforeVisible"] is True
                and editor_fog["afterAddVisible"] is False
                and editor_fog["afterClearVisible"] is True
                and editor_fog["brushRefreshedFog"] is True
            )
            record("编辑器放楼/删楼/地形笔刷后迷雾遮挡实时局部失效闭环", ok_editor_fog, editor_fog)
            ctx_a.close()

            # =========================================================================
            # Run E: 并发重入锁实测（coreReady 后并发调用两次 waitForFullPrecision 返回同一 Promise 且道面仅 1 次）
            # =========================================================================
            ctx_e = browser.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
            ctx_e.add_init_script(INIT_PROBE_JS)
            page_e = ctx_e.new_page()
            page_e.on("pageerror", lambda err: report["errors"].append(f"pageerror(E): {err}"))
            page_e.goto(f"{base_url}/play?aspect=16:9", wait_until="domcontentloaded", timeout=60000)
            page_e.wait_for_function("() => window.__SCV_MAP__ && window.__SCV_MAP__.isCoreReady() === true", timeout=60000)
            reentry = page_e.evaluate(
                """async () => {
                    const p1 = window.__SCV_MAP__.waitForFullPrecision();
                    const p2 = window.__SCV_MAP__.waitForFullPrecision();
                    const samePromise = (p1 === p2);
                    await Promise.all([p1, p2]);
                    const probe = window.__SCV_PERF_PROBE__;
                    probe.drawCalls = [];
                    probe.totalTriangles = 0;
                    probe.drawCaptureActive = true;
                    window.__SCV_MAP__.stepSimAndRender(0.01667, performance.now() * 0.001, true);
                    probe.drawCaptureActive = false;
                    const roadDraws = probe.drawCalls.filter(d => d.count === 491229).length;
                    return { samePromise, roadDraws, ready: window.__SCV_MAP__.isFullPrecisionReady() };
                }"""
            )
            report["metrics"]["reentrancy_lock"] = reentry
            record(
                "并发调用waitForFullPrecision返回同一Promise且道面仅提交1次",
                reentry["samePromise"] is True and reentry["roadDraws"] == 1 and reentry["ready"] is True,
                reentry,
            )
            ctx_e.close()

            record("全流程零未捕获异常与控制台错误", len(report["errors"]) == 0, report["errors"])
        finally:
            browser.close()

    report["passed"] = all(c["passed"] for c in report["checks"])
    out_file = out_dir / "性能基线报告.json"
    out_file.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"REPORT_PATH={out_file}", flush=True)
    return report


# =============================================================================
# SCAV-52: 只读内存与 GPU 显存构成摸底探针（零修改游戏运行时代码）
# =============================================================================

MEMORY_AUDIT_INIT_JS = r"""
(() => {
  if (window.__SCV_MEM_AUDIT__) return;

  const textures = new Map();       // tex -> meta
  const renderbuffers = new Map();  // rb -> meta
  const buffers = new Map();        // buf -> meta
  let nextTexId = 1;
  let nextRbId = 1;
  let nextBufId = 1;

  // WebGL2 / WebGL1 常见格式每像素字节数估算表
  const INTERNAL_FORMAT_BPP = {
    // 8-bit / single channel
    0x1903: 1, // RED
    0x8229: 1, // R8
    0x8F94: 1, // R8_SNORM
    0x1906: 1, // ALPHA
    0x1909: 1, // LUMINANCE
    // 16-bit
    0x8227: 2, // RG
    0x822B: 2, // RG8
    0x822D: 2, // R16F
    0x190A: 2, // LUMINANCE_ALPHA
    0x8056: 2, // RGBA4
    0x8057: 2, // RGB5_A1
    0x8D62: 2, // RGB565
    0x81A5: 2, // DEPTH_COMPONENT16
    // 24-bit / 32-bit
    0x1907: 4, // RGB (GPU 通常按 4 字节对齐)
    0x8051: 4, // RGB8
    0x8C41: 4, // SRGB8
    0x1908: 4, // RGBA
    0x8058: 4, // RGBA8
    0x8C43: 4, // SRGB8_ALPHA8
    0x8F97: 4, // RGBA8_SNORM
    0x8059: 4, // RGB10_A2
    0x8C3A: 4, // R11F_G11F_B10F
    0x822E: 4, // R32F
    0x822F: 4, // RG16F
    0x1902: 4, // DEPTH_COMPONENT
    0x81A6: 4, // DEPTH_COMPONENT24
    0x8CAC: 4, // DEPTH_COMPONENT32F
    0x84F9: 4, // DEPTH_STENCIL
    0x88F0: 4, // DEPTH24_STENCIL8
    0x8CAD: 8, // DEPTH32F_STENCIL8
    // 64-bit / HalfFloat RGBA
    0x881A: 8, // RGBA16F
    0x881B: 8, // RGB16F (GPU 通常 4 通道对齐)
    0x8230: 8, // RG32F
    // 128-bit / Float RGBA
    0x8814: 16, // RGBA32F
    0x8815: 16, // RGB32F
  };

  // GPU 块压缩纹理格式每像素等效字节数（用于 texStorage2D + compressedTexSubImage2D 精确识别）
  const COMPRESSED_FORMAT_BPP = {
    0x8E8C: 1.0, // COMPRESSED_RGBA_BPTC_UNORM (BC7)
    0x8E8D: 1.0, // COMPRESSED_SRGB_ALPHA_BPTC_UNORM (BC7 sRGB)
    0x83F3: 1.0, // COMPRESSED_RGBA_S3TC_DXT5_EXT (BC3)
    0x83F2: 1.0, // COMPRESSED_RGBA_S3TC_DXT3_EXT (BC2)
    0x83F1: 0.5, // COMPRESSED_RGBA_S3TC_DXT1_EXT (BC1)
    0x83F0: 0.5, // COMPRESSED_RGB_S3TC_DXT1_EXT (BC1)
    0x8C4C: 0.5, // COMPRESSED_SRGB_S3TC_DXT1_EXT
    0x8C4D: 0.5, // COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT
    0x8C4E: 1.0, // COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT
    0x8C4F: 1.0, // COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT
    0x9274: 0.5, // COMPRESSED_RGB8_ETC2
    0x9275: 0.5, // COMPRESSED_SRGB8_ETC2
    0x9278: 1.0, // COMPRESSED_RGBA8_ETC2_EAC
    0x9279: 1.0, // COMPRESSED_SRGB8_ALPHA8_ETC2_EAC
    0x93B0: 1.0, // COMPRESSED_RGBA_ASTC_4x4_KHR
    0x93D0: 1.0, // COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR
  };

  function isCompressedFormat(internalFormat) {
    return Object.prototype.hasOwnProperty.call(COMPRESSED_FORMAT_BPP, internalFormat);
  }

  function inferBpp(internalFormat, format, type) {
    if (isCompressedFormat(internalFormat)) return COMPRESSED_FORMAT_BPP[internalFormat];
    if (INTERNAL_FORMAT_BPP[internalFormat]) return INTERNAL_FORMAT_BPP[internalFormat];
    const isHalfFloat = type === 0x140B || type === 0x8D61; // HALF_FLOAT / HALF_FLOAT_OES
    const isFloat = type === 0x1406; // FLOAT
    const isU16 = type === 0x1403; // UNSIGNED_SHORT
    const isU32 = type === 0x1405; // UNSIGNED_INT
    let channels = 4;
    if (format === 0x1903 || format === 0x1906 || format === 0x1909 || format === 0x1902) channels = 1;
    else if (format === 0x8227 || format === 0x190A) channels = 2;
    else if (format === 0x1907) channels = 4; // RGB GPU 对齐
    if (isFloat || isU32) return channels * 4;
    if (isHalfFloat || isU16) return channels * 2;
    return channels;
  }

  function isDepthFmt(internalFormat, format) {
    return (
      internalFormat === 0x1902 ||
      internalFormat === 0x81A5 ||
      internalFormat === 0x81A6 ||
      internalFormat === 0x8CAC ||
      internalFormat === 0x84F9 ||
      internalFormat === 0x88F0 ||
      internalFormat === 0x8CAD ||
      format === 0x1902 ||
      format === 0x84F9
    );
  }

  function formatName(code) {
    const names = {
      0x881A: 'RGBA16F',
      0x8814: 'RGBA32F',
      0x8058: 'RGBA8',
      0x8C43: 'SRGB8_ALPHA8',
      0x1908: 'RGBA',
      0x1907: 'RGB',
      0x8051: 'RGB8',
      0x8229: 'R8',
      0x822B: 'RG8',
      0x81A5: 'DEPTH16',
      0x81A6: 'DEPTH24',
      0x8CAC: 'DEPTH32F',
      0x88F0: 'DEPTH24_STENCIL8',
      0x1902: 'DEPTH_COMPONENT',
      0x8E8C: 'BC7_RGBA',
      0x8E8D: 'BC7_SRGB_ALPHA',
      0x83F3: 'BC3_DXT5',
      0x83F1: 'BC1_DXT1',
      0x9278: 'ETC2_RGBA8',
      0x93B0: 'ASTC_4x4',
    };
    return names[code] || ('0x' + Number(code || 0).toString(16));
  }

  function bindSlotKey(target) {
    if (target === 0x8C1A) return 'tex2dArray';
    if (target === 0x806F) return 'tex3d';
    if (target === 0x8513 || (target >= 0x8515 && target <= 0x851A)) return 'texCube';
    return 'tex2d';
  }

  function wrapCtxProto(proto) {
    if (!proto || proto.__scvMemAuditWrapped) return;
    proto.__scvMemAuditWrapped = true;

    const ctxState = new WeakMap();
    function getState(gl) {
      let s = ctxState.get(gl);
      if (!s) {
        s = {
          activeUnit: 0,
          units: new Map(), // unit -> { tex2d, tex2dArray, tex3d, texCube }
          boundRb: null,
          boundBuffers: new Map(), // target -> WebGLBuffer
        };
        ctxState.set(gl, s);
      }
      return s;
    }
    function getBoundTex(gl, target) {
      const s = getState(gl);
      const u = s.units.get(s.activeUnit);
      if (!u) return null;
      return u[bindSlotKey(target)] || null;
    }

    const origActiveTexture = proto.activeTexture;
    if (typeof origActiveTexture === 'function') {
      proto.activeTexture = function (unit) {
        getState(this).activeUnit = (unit - 0x84C0) | 0;
        return origActiveTexture.apply(this, arguments);
      };
    }

    const origCreateTexture = proto.createTexture;
    if (typeof origCreateTexture === 'function') {
      proto.createTexture = function () {
        const tex = origCreateTexture.apply(this, arguments);
        if (tex) {
          textures.set(tex, {
            id: nextTexId++,
            target: 0,
            width: 0,
            height: 0,
            depth: 1,
            levels: 1,
            internalFormat: 0,
            bpp: 0,
            isDepth: false,
            compressed: false,
            mipBytesByLevel: new Map(),
            bytes: 0,
          });
        }
        return tex;
      };
    }

    const origDeleteTexture = proto.deleteTexture;
    if (typeof origDeleteTexture === 'function') {
      proto.deleteTexture = function (tex) {
        if (tex) textures.delete(tex);
        return origDeleteTexture.apply(this, arguments);
      };
    }

    const origBindTexture = proto.bindTexture;
    if (typeof origBindTexture === 'function') {
      proto.bindTexture = function (target, tex) {
        const s = getState(this);
        let u = s.units.get(s.activeUnit);
        if (!u) {
          u = {};
          s.units.set(s.activeUnit, u);
        }
        u[bindSlotKey(target)] = tex || null;
        return origBindTexture.apply(this, arguments);
      };
    }

    function recalcTexBytes(meta) {
      let sum = 0;
      for (const b of meta.mipBytesByLevel.values()) sum += b;
      if (meta.hasGeneratedMipmap && meta.mipBytesByLevel.size <= 1) {
        sum = Math.round(sum * 1.3333);
      }
      meta.bytes = sum;
    }

    const origTexImage2D = proto.texImage2D;
    if (typeof origTexImage2D === 'function') {
      proto.texImage2D = function (...args) {
        const res = origTexImage2D.apply(this, args);
        try {
          const target = args[0];
          const level = args[1] || 0;
          const internalFormat = args[2];
          let w = 0, h = 0, format = internalFormat, type = 0x1401;
          if (args.length === 6) {
            format = args[3];
            type = args[4];
            const src = args[5];
            w = src?.videoWidth || src?.naturalWidth || src?.width || 0;
            h = src?.videoHeight || src?.naturalHeight || src?.height || 0;
          } else if (args.length >= 9) {
            w = args[3] || 0;
            h = args[4] || 0;
            format = args[6];
            type = args[7];
          }
          const tex = getBoundTex(this, target);
          const meta = tex && textures.get(tex);
          if (meta && w > 0 && h > 0) {
            const bpp = inferBpp(internalFormat, format, type);
            const faceMult = (target >= 0x8515 && target <= 0x851A) ? 6 : 1;
            if (level === 0) {
              meta.target = target;
              meta.width = w;
              meta.height = h;
              meta.depth = faceMult;
              meta.internalFormat = internalFormat;
              meta.bpp = bpp;
              meta.isDepth = isDepthFmt(internalFormat, format);
              meta.compressed = false;
              meta.hasGeneratedMipmap = false;
              meta.mipBytesByLevel.clear();
            }
            const levelKey = `${target}:${level}`;
            meta.mipBytesByLevel.set(levelKey, w * h * bpp);
            recalcTexBytes(meta);
          }
        } catch {}
        return res;
      };
    }

    const origTexImage3D = proto.texImage3D;
    if (typeof origTexImage3D === 'function') {
      proto.texImage3D = function (...args) {
        const res = origTexImage3D.apply(this, args);
        try {
          const target = args[0];
          const level = args[1] || 0;
          const internalFormat = args[2];
          const w = args[3] || 0;
          const h = args[4] || 0;
          const d = args[5] || 1;
          const format = args[7];
          const type = args[8];
          const tex = getBoundTex(this, target);
          const meta = tex && textures.get(tex);
          if (meta && w > 0 && h > 0) {
            const bpp = inferBpp(internalFormat, format, type);
            if (level === 0) {
              meta.target = target;
              meta.width = w;
              meta.height = h;
              meta.depth = d;
              meta.internalFormat = internalFormat;
              meta.bpp = bpp;
              meta.isDepth = isDepthFmt(internalFormat, format);
              meta.compressed = false;
              meta.hasGeneratedMipmap = false;
              meta.mipBytesByLevel.clear();
            }
            meta.mipBytesByLevel.set(`${target}:${level}`, w * h * d * bpp);
            recalcTexBytes(meta);
          }
        } catch {}
        return res;
      };
    }

    const origTexStorage2D = proto.texStorage2D;
    if (typeof origTexStorage2D === 'function') {
      proto.texStorage2D = function (target, levels, internalFormat, w, h) {
        const res = origTexStorage2D.apply(this, arguments);
        try {
          const tex = getBoundTex(this, target);
          const meta = tex && textures.get(tex);
          if (meta && w > 0 && h > 0) {
            const bpp = inferBpp(internalFormat, internalFormat, 0x1401);
            const faces = target === 0x8513 ? 6 : 1;
            meta.target = target;
            meta.width = w;
            meta.height = h;
            meta.depth = faces;
            meta.levels = levels || 1;
            meta.internalFormat = internalFormat;
            meta.bpp = bpp;
            meta.isDepth = isDepthFmt(internalFormat, internalFormat);
            meta.compressed = isCompressedFormat(internalFormat);
            meta.mipBytesByLevel.clear();
            let cw = w, ch = h;
            for (let lv = 0; lv < Math.max(1, levels || 1); lv++) {
              const levelBytes = meta.compressed
                ? Math.max(16, Math.ceil(cw / 4) * Math.ceil(ch / 4) * (bpp >= 1.0 ? 16 : 8)) * faces
                : cw * ch * faces * bpp;
              meta.mipBytesByLevel.set(`s:${lv}`, levelBytes);
              cw = Math.max(1, cw >> 1);
              ch = Math.max(1, ch >> 1);
            }
            meta.hasGeneratedMipmap = false;
            recalcTexBytes(meta);
          }
        } catch {}
        return res;
      };
    }

    const origTexStorage3D = proto.texStorage3D;
    if (typeof origTexStorage3D === 'function') {
      proto.texStorage3D = function (target, levels, internalFormat, w, h, d) {
        const res = origTexStorage3D.apply(this, arguments);
        try {
          const tex = getBoundTex(this, target);
          const meta = tex && textures.get(tex);
          if (meta && w > 0 && h > 0) {
            const bpp = inferBpp(internalFormat, internalFormat, 0x1401);
            meta.target = target;
            meta.width = w;
            meta.height = h;
            meta.depth = d || 1;
            meta.levels = levels || 1;
            meta.internalFormat = internalFormat;
            meta.bpp = bpp;
            meta.isDepth = isDepthFmt(internalFormat, internalFormat);
            meta.compressed = false;
            meta.mipBytesByLevel.clear();
            let cw = w, ch = h, cd = d || 1;
            const is2dArray = target === 0x8C1A;
            for (let lv = 0; lv < Math.max(1, levels || 1); lv++) {
              meta.mipBytesByLevel.set(`s3:${lv}`, cw * ch * cd * bpp);
              cw = Math.max(1, cw >> 1);
              ch = Math.max(1, ch >> 1);
              if (!is2dArray) cd = Math.max(1, cd >> 1);
            }
            meta.hasGeneratedMipmap = false;
            recalcTexBytes(meta);
          }
        } catch {}
        return res;
      };
    }

    const origCompressedTexImage2D = proto.compressedTexImage2D;
    if (typeof origCompressedTexImage2D === 'function') {
      proto.compressedTexImage2D = function (...args) {
        const res = origCompressedTexImage2D.apply(this, args);
        try {
          const target = args[0];
          const level = args[1] || 0;
          const internalFormat = args[2];
          const w = args[3] || 0;
          const h = args[4] || 0;
          const data = args[6];
          const byteLen = data?.byteLength || (typeof data === 'number' ? data : 0);
          const tex = getBoundTex(this, target);
          const meta = tex && textures.get(tex);
          if (meta && byteLen > 0) {
            if (level === 0) {
              meta.target = target;
              meta.width = w;
              meta.height = h;
              meta.depth = 1;
              meta.internalFormat = internalFormat;
              meta.bpp = Number((byteLen / Math.max(1, w * h)).toFixed(3));
              meta.isDepth = false;
              meta.compressed = true;
              meta.hasGeneratedMipmap = false;
              meta.mipBytesByLevel.clear();
            }
            meta.mipBytesByLevel.set(`${target}:${level}`, byteLen);
            recalcTexBytes(meta);
          }
        } catch {}
        return res;
      };
    }

    const origGenerateMipmap = proto.generateMipmap;
    if (typeof origGenerateMipmap === 'function') {
      proto.generateMipmap = function (target) {
        const res = origGenerateMipmap.apply(this, arguments);
        try {
          const tex = getBoundTex(this, target);
          const meta = tex && textures.get(tex);
          if (meta) {
            meta.hasGeneratedMipmap = true;
            recalcTexBytes(meta);
          }
        } catch {}
        return res;
      };
    }

    // Renderbuffer (含 4x MSAA 渲染缓冲)
    const origCreateRb = proto.createRenderbuffer;
    if (typeof origCreateRb === 'function') {
      proto.createRenderbuffer = function () {
        const rb = origCreateRb.apply(this, arguments);
        if (rb) {
          renderbuffers.set(rb, {
            id: nextRbId++,
            width: 0,
            height: 0,
            samples: 1,
            internalFormat: 0,
            bpp: 0,
            isDepth: false,
            bytes: 0,
          });
        }
        return rb;
      };
    }
    const origDeleteRb = proto.deleteRenderbuffer;
    if (typeof origDeleteRb === 'function') {
      proto.deleteRenderbuffer = function (rb) {
        if (rb) renderbuffers.delete(rb);
        return origDeleteRb.apply(this, arguments);
      };
    }
    const origBindRb = proto.bindRenderbuffer;
    if (typeof origBindRb === 'function') {
      proto.bindRenderbuffer = function (target, rb) {
        getState(this).boundRb = rb || null;
        return origBindRb.apply(this, arguments);
      };
    }
    const origRbStorage = proto.renderbufferStorage;
    if (typeof origRbStorage === 'function') {
      proto.renderbufferStorage = function (target, internalFormat, w, h) {
        const res = origRbStorage.apply(this, arguments);
        try {
          const rb = getState(this).boundRb;
          const meta = rb && renderbuffers.get(rb);
          if (meta) {
            const bpp = inferBpp(internalFormat, internalFormat, 0x1401);
            meta.width = w;
            meta.height = h;
            meta.samples = 1;
            meta.internalFormat = internalFormat;
            meta.bpp = bpp;
            meta.isDepth = isDepthFmt(internalFormat, internalFormat);
            meta.bytes = w * h * bpp;
          }
        } catch {}
        return res;
      };
    }
    const origRbStorageMsaa = proto.renderbufferStorageMultisample;
    if (typeof origRbStorageMsaa === 'function') {
      proto.renderbufferStorageMultisample = function (target, samples, internalFormat, w, h) {
        const res = origRbStorageMsaa.apply(this, arguments);
        try {
          const rb = getState(this).boundRb;
          const meta = rb && renderbuffers.get(rb);
          if (meta) {
            const bpp = inferBpp(internalFormat, internalFormat, 0x1401);
            const smp = Math.max(1, samples || 1);
            meta.width = w;
            meta.height = h;
            meta.samples = smp;
            meta.internalFormat = internalFormat;
            meta.bpp = bpp;
            meta.isDepth = isDepthFmt(internalFormat, internalFormat);
            meta.bytes = w * h * bpp * smp;
          }
        } catch {}
        return res;
      };
    }

    // Geometry Buffers (VBO / IBO / Instanced)
    const origCreateBuf = proto.createBuffer;
    if (typeof origCreateBuf === 'function') {
      proto.createBuffer = function () {
        const buf = origCreateBuf.apply(this, arguments);
        if (buf) {
          buffers.set(buf, { id: nextBufId++, target: 0, bytes: 0 });
        }
        return buf;
      };
    }
    const origDeleteBuf = proto.deleteBuffer;
    if (typeof origDeleteBuf === 'function') {
      proto.deleteBuffer = function (buf) {
        if (buf) buffers.delete(buf);
        return origDeleteBuf.apply(this, arguments);
      };
    }
    const origBindBuf = proto.bindBuffer;
    if (typeof origBindBuf === 'function') {
      proto.bindBuffer = function (target, buf) {
        getState(this).boundBuffers.set(target, buf || null);
        return origBindBuf.apply(this, arguments);
      };
    }
    const origBufferData = proto.bufferData;
    if (typeof origBufferData === 'function') {
      proto.bufferData = function (target, srcData) {
        const res = origBufferData.apply(this, arguments);
        try {
          const buf = getState(this).boundBuffers.get(target);
          const meta = buf && buffers.get(buf);
          if (meta) {
            meta.target = target;
            if (typeof srcData === 'number') meta.bytes = srcData;
            else if (srcData && typeof srcData.byteLength === 'number') meta.bytes = srcData.byteLength;
          }
        } catch {}
        return res;
      };
    }
  }

  if (typeof WebGL2RenderingContext !== 'undefined') wrapCtxProto(WebGL2RenderingContext.prototype);
  if (typeof WebGLRenderingContext !== 'undefined') wrapCtxProto(WebGLRenderingContext.prototype);

  window.__SCV_MEM_AUDIT__ = {
    snapshot() {
      const glCanvas = document.querySelector('#canvas-host > canvas');
      const cw = glCanvas ? glCanvas.width : 0;
      const ch = glCanvas ? glCanvas.height : 0;
      const toMiB = (b) => Number((b / (1024 * 1024)).toFixed(2));

      function isScreenSized(w, h) {
        if (!cw || !ch) return false;
        // 匹配主屏幕尺寸、半分辨率 (DoF) 或 Bloom 2^k 降采样链
        for (const div of [1, 2, 4, 8, 16, 32]) {
          const ew = Math.max(1, Math.round(cw / div));
          const eh = Math.max(1, Math.round(ch / div));
          if (Math.abs(w - ew) <= 4 && Math.abs(h - eh) <= 4) return true;
        }
        return false;
      }

      const buckets = {
        screen_rt_and_msaa: 0,
        shadow_map: 0,
        terrain_and_world_data: 0,
        compressed_textures_ktx2: 0,
        uncompressed_textures_other: 0,
        geometry_buffers_vbo_ibo: 0,
      };
      const bucketCounts = {
        screen_rt_and_msaa: 0,
        shadow_map: 0,
        terrain_and_world_data: 0,
        compressed_textures_ktx2: 0,
        uncompressed_textures_other: 0,
        geometry_buffers_vbo_ibo: 0,
      };

      const texList = [];
      for (const m of textures.values()) {
        if (m.bytes <= 0) continue;
        let cat = 'uncompressed_textures_other';
        if (m.compressed) {
          cat = 'compressed_textures_ktx2';
        } else if (m.isDepth && m.width === m.height && (m.width === 2048 || m.width === 1024 || m.width === 4096)) {
          cat = 'shadow_map';
        } else if (isScreenSized(m.width, m.height) && m.depth === 1) {
          cat = 'screen_rt_and_msaa';
        } else if (
          m.target === 0x8C1A || // TEXTURE_2D_ARRAY (地形 12 层数组)
          m.width === 2251 || m.width === 4501 || m.width === 1126 ||
          (m.width === 1024 && m.height === 1024 && !m.isDepth)
        ) {
          cat = 'terrain_and_world_data';
        }
        buckets[cat] += m.bytes;
        bucketCounts[cat] += 1;
        texList.push({
          id: m.id,
          category: cat,
          dims: m.depth > 1 ? `${m.width}x${m.height}x${m.depth}` : `${m.width}x${m.height}`,
          format: formatName(m.internalFormat),
          compressed: m.compressed,
          mip: Boolean(m.hasGeneratedMipmap || m.mipBytesByLevel.size > 1),
          mib: toMiB(m.bytes),
          bytes: m.bytes,
        });
      }

      const rbList = [];
      for (const m of renderbuffers.values()) {
        if (m.bytes <= 0) continue;
        buckets.screen_rt_and_msaa += m.bytes;
        bucketCounts.screen_rt_and_msaa += 1;
        rbList.push({
          id: m.id,
          dims: `${m.width}x${m.height}`,
          samples: m.samples,
          format: formatName(m.internalFormat),
          mib: toMiB(m.bytes),
          bytes: m.bytes,
        });
      }

      const bufList = [];
      for (const m of buffers.values()) {
        if (m.bytes <= 0) continue;
        buckets.geometry_buffers_vbo_ibo += m.bytes;
        bucketCounts.geometry_buffers_vbo_ibo += 1;
        bufList.push({
          id: m.id,
          target: m.target === 0x8893 ? 'IBO' : 'VBO',
          mib: toMiB(m.bytes),
          bytes: m.bytes,
        });
      }

      // 主画布默认帧缓冲（未走 createRenderbuffer，单独估算）
      const defaultBackbufferBytes = cw * ch * ((4 + 4) * 4 + 4);
      const trackedGpuBytes = Object.values(buckets).reduce((a, b) => a + b, 0);

      // 统计页面中所有 2D/3D Canvas 像素缓存估算
      const canvases = [];
      let canvas2dBytes = 0;
      for (const cv of document.querySelectorAll('canvas')) {
        const bytes = (cv.width || 0) * (cv.height || 0) * 4;
        const isMain = cv === glCanvas;
        if (!isMain) canvas2dBytes += bytes;
        canvases.push({
          id: cv.id || cv.className || '(anon)',
          dims: `${cv.width}x${cv.height}`,
          rgbaMiB: toMiB(bytes),
          isMain3d: isMain,
        });
      }

      texList.sort((a, b) => b.bytes - a.bytes);
      rbList.sort((a, b) => b.bytes - a.bytes);
      bufList.sort((a, b) => b.bytes - a.bytes);

      return {
        canvasDims: [cw, ch],
        trackedGpuTotalMiB: toMiB(trackedGpuBytes),
        defaultBackbufferEstMiB: toMiB(defaultBackbufferBytes),
        gpuTotalWithBackbufferEstMiB: toMiB(trackedGpuBytes + defaultBackbufferBytes),
        gpuBucketsMiB: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, toMiB(v)])),
        gpuBucketCounts: bucketCounts,
        topTextures: texList.slice(0, 18).map(({ bytes, ...rest }) => rest),
        topRenderbuffers: rbList.slice(0, 8).map(({ bytes, ...rest }) => rest),
        topBuffers: bufList.slice(0, 12).map(({ bytes, ...rest }) => rest),
        domCanvases: canvases,
        domCanvas2dTotalMiB: toMiB(canvas2dBytes),
      };
    },
  };
})();
"""


def _query_windows_browser_processes(channel: str) -> list[dict]:
    """只读查询本机指定通道（msedge/chrome）当前全部进程及其内存指标（零第三方依赖）。"""
    exe_name = "msedge.exe" if channel == "msedge" else "chrome.exe"
    ps_script = (
        f"Get-CimInstance Win32_Process -Filter \"Name='{exe_name}'\" | "
        "Select-Object ProcessId,ParentProcessId,WorkingSetSize,PrivatePageCount,CommandLine | "
        "ConvertTo-Json -Compress"
    )
    try:
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps_script],
            stderr=subprocess.DEVNULL,
            timeout=15,
            text=True,
            encoding="utf-8",
            errors="replace",
        ).strip()
    except Exception:
        return []
    if not out:
        return []
    try:
        parsed = json.loads(out)
    except Exception:
        return []
    return parsed if isinstance(parsed, list) else [parsed]


def _sample_browser_process_tree(channel: str, baseline_pids: set[int]) -> dict:
    """隔离本次 Playwright 测试拉起的浏览器进程树，汇总 Browser/GPU/Renderer/Utility 真实 OS 内存。"""
    procs = _query_windows_browser_processes(channel)
    new_procs = [p for p in procs if int(p.get("ProcessId") or 0) not in baseline_pids]
    by_role: dict[str, dict] = {}
    details: list[dict] = []
    total_ws = 0
    total_priv = 0
    for p in new_procs:
        cmd = str(p.get("CommandLine") or "")
        role = "browser"
        if "--type=gpu-process" in cmd:
            role = "gpu"
        elif "--type=renderer" in cmd:
            role = "renderer"
        elif "--type=utility" in cmd:
            role = "utility"
        elif "--type=" in cmd:
            role = "other"
        ws = int(p.get("WorkingSetSize") or 0)
        priv = int(p.get("PrivatePageCount") or 0)
        total_ws += ws
        total_priv += priv
        slot = by_role.setdefault(role, {"count": 0, "workingSetMiB": 0.0, "privateMiB": 0.0})
        slot["count"] += 1
        slot["workingSetMiB"] = round(slot["workingSetMiB"] + ws / (1024 * 1024), 2)
        slot["privateMiB"] = round(slot["privateMiB"] + priv / (1024 * 1024), 2)
        details.append(
            {
                "pid": int(p.get("ProcessId") or 0),
                "role": role,
                "workingSetMiB": round(ws / (1024 * 1024), 2),
                "privateMiB": round(priv / (1024 * 1024), 2),
            }
        )
    details.sort(key=lambda d: d["privateMiB"], reverse=True)
    return {
        "processCount": len(new_procs),
        "totalWorkingSetMiB": round(total_ws / (1024 * 1024), 2),
        "totalPrivateMiB": round(total_priv / (1024 * 1024), 2),
        "byRole": by_role,
        "processes": details,
    }


def _collect_cdp_metrics(cdp) -> dict:
    raw = cdp.send("Performance.getMetrics")
    m = {item["name"]: item["value"] for item in raw.get("metrics", [])}
    return {
        "jsHeapUsedMiB": round(m.get("JSHeapUsedSize", 0.0) / (1024 * 1024), 2),
        "jsHeapTotalMiB": round(m.get("JSHeapTotalSize", 0.0) / (1024 * 1024), 2),
        "domNodes": int(m.get("Nodes", 0)),
        "jsEventListeners": int(m.get("JSEventListeners", 0)),
        "documents": int(m.get("Documents", 0)),
        "frames": int(m.get("Frames", 0)),
    }


def _capture_and_summarize_heap_snapshot(cdp) -> dict:
    """流式采集并解析 V8 HeapSnapshot（不落盘大文件），聚合构造函数分布与大 ArrayBuffer 持有链。"""
    chunks: list[str] = []

    def _on_chunk(params: dict) -> None:
        c = params.get("chunk")
        if c:
            chunks.append(c)

    cdp.on("HeapProfiler.addHeapSnapshotChunk", _on_chunk)
    try:
        cdp.send("HeapProfiler.takeHeapSnapshot", {"reportProgress": False, "treatGlobalObjectsAsRoots": True})
    finally:
        try:
            cdp.remove_listener("HeapProfiler.addHeapSnapshotChunk", _on_chunk)
        except Exception:
            pass

    snap = json.loads("".join(chunks))
    chunks.clear()

    meta = snap["snapshot"]["meta"]
    node_fields: list[str] = meta["node_fields"]
    node_types_table: list[str] = meta["node_types"][0]
    edge_fields: list[str] = meta["edge_fields"]
    edge_types_table: list[str] = meta["edge_types"][0]

    nf_len = len(node_fields)
    ef_len = len(edge_fields)
    idx_type = node_fields.index("type")
    idx_name = node_fields.index("name")
    idx_self = node_fields.index("self_size")
    idx_edge_cnt = node_fields.index("edge_count")

    e_idx_type = edge_fields.index("type")
    e_idx_name = edge_fields.index("name_or_index")
    e_idx_to = edge_fields.index("to_node")

    nodes: list[int] = snap["nodes"]
    edges: list[int] = snap["edges"]
    strings: list[str] = snap["strings"]
    node_count = len(nodes) // nf_len

    # 1) 按构造函数/类型聚合 self_size，并记录单块 >= 256 KiB 的大节点
    by_name_bytes: dict[str, int] = defaultdict(int)
    by_name_count: dict[str, int] = defaultdict(int)
    by_type_bytes: dict[str, int] = defaultdict(int)
    total_self_bytes = 0
    large_node_indices: list[int] = []  # node_idx (0..node_count-1)

    for ni in range(node_count):
        base = ni * nf_len
        ntype = node_types_table[nodes[base + idx_type]]
        name = strings[nodes[base + idx_name]]
        sz = nodes[base + idx_self]
        total_self_bytes += sz
        by_type_bytes[ntype] += sz
        key = name if name else f"<{ntype}>"
        by_name_bytes[key] += sz
        by_name_count[key] += 1
        if sz >= 256 * 1024:
            large_node_indices.append(ni)

    # 2) 构建反向引用表（仅保留到目标大节点及其 3 跳以内父链）
    #    为了速度和内存，先按全图建一次轻量的“每个节点的首个非隐藏/有意义父边”
    first_parent: dict[int, tuple[int, str, str]] = {}  # child_ni -> (parent_ni, edge_type, edge_label)
    edge_cursor = 0
    for parent_ni in range(node_count):
        base = parent_ni * nf_len
        ec = nodes[base + idx_edge_cnt]
        for _ in range(ec):
            et = edge_types_table[edges[edge_cursor + e_idx_type]]
            en_raw = edges[edge_cursor + e_idx_name]
            to_off = edges[edge_cursor + e_idx_to]
            child_ni = to_off // nf_len
            edge_cursor += ef_len
            if et in ("weak", "invisible"):
                continue
            prev = first_parent.get(child_ni)
            # 优先记录 property / internal / element 边，跳过已有清晰 property 边的覆盖
            if prev is None or (prev[1] in ("hidden", "shortcut") and et in ("property", "internal", "context", "element")):
                label = str(en_raw) if et in ("element", "hidden") else strings[en_raw]
                first_parent[child_ni] = (parent_ni, et, label)

    def trace_owner(ni: int, max_hops: int = 5) -> str:
        parts: list[str] = []
        cur = ni
        seen = {cur}
        for _ in range(max_hops):
            p = first_parent.get(cur)
            if not p:
                break
            p_ni, p_et, p_lbl = p
            if p_ni in seen:
                break
            seen.add(p_ni)
            p_base = p_ni * nf_len
            p_name = strings[nodes[p_base + idx_name]] or f"<{node_types_table[nodes[p_base + idx_type]]}>"
            parts.append(f"{p_name}.{p_lbl}")
            cur = p_ni
        return " <- ".join(parts) if parts else "(root/detached)"

    large_nodes: list[dict] = []
    owner_group_bytes: dict[str, int] = defaultdict(int)
    owner_group_count: dict[str, int] = defaultdict(int)

    for ni in large_node_indices:
        base = ni * nf_len
        ntype = node_types_table[nodes[base + idx_type]]
        name = strings[nodes[base + idx_name]] or f"<{ntype}>"
        sz = nodes[base + idx_self]
        chain = trace_owner(ni, max_hops=5)
        # 归并键取前两跳，便于看出同一类数组/纹理的大宗合计
        short_group = " <- ".join(chain.split(" <- ")[:3])
        owner_group_bytes[short_group] += sz
        owner_group_count[short_group] += 1
        large_nodes.append(
            {
                "name": name,
                "type": ntype,
                "mib": round(sz / (1024 * 1024), 2),
                "bytes": sz,
                "ownerChain": chain,
            }
        )

    large_nodes.sort(key=lambda x: x["bytes"], reverse=True)
    top_by_name = sorted(by_name_bytes.items(), key=lambda kv: kv[1], reverse=True)[:18]
    top_owner_groups = sorted(owner_group_bytes.items(), key=lambda kv: kv[1], reverse=True)[:15]

    return {
        "totalSnapshotSelfMiB": round(total_self_bytes / (1024 * 1024), 2),
        "nodeCount": node_count,
        "byNodeTypeMiB": {
            k: round(v / (1024 * 1024), 2)
            for k, v in sorted(by_type_bytes.items(), key=lambda kv: kv[1], reverse=True)
        },
        "topConstructors": [
            {
                "name": (k[:64] + "...") if len(k) > 64 else k.replace("\n", " "),
                "count": by_name_count[k],
                "mib": round(v / (1024 * 1024), 2),
            }
            for k, v in top_by_name
        ],
        "largeBuffersCountGe256KiB": len(large_nodes),
        "largeBuffersTotalMiB": round(sum(x["bytes"] for x in large_nodes) / (1024 * 1024), 2),
        "topLargeBuffers": [
            {k: v for k, v in item.items() if k != "bytes"} for item in large_nodes[:20]
        ],
        "topLargeBufferGroups": [
            {
                "ownerGroup": k,
                "count": owner_group_count[k],
                "mib": round(v / (1024 * 1024), 2),
            }
            for k, v in top_owner_groups
        ],
    }


def _render_memory_audit_markdown(report: dict) -> str:
    stages = report.get("stages", {})
    lines = [
        "# Scavenger `/play` 主场景只读内存与显存构成摸底基线（SCAV-52）",
        "",
        f"- **采集时间**：`{report['timestamp']}`",
        f"- **测试环境**：`{report['channel']}` (`{report.get('browser_version', '')}`) · ANGLE `{report['angle_backend']}` · 视口 `1920×1080` · 画幅 `{report['aspect']}` · GPU `{report.get('glRenderer', 'unknown')}`",
        f"- **服务地址**：`{report['base_url']}/play?aspect={report['aspect']}`",
        "",
        "---",
        "",
        "## 一、四阶段总览（OS 真实内存 + V8 堆 + WebGL 存活显存）",
        "",
        "| 阶段 | 浏览器总私有内存 | Renderer 私有内存 | GPU 进程私有内存 | V8 JS 堆 | WebGL 追踪显存 (+Backbuffer) | Three 纹理/几何数 |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]

    stage_labels = [
        ("core_ready", "① coreReady 首屏粗模"),
        ("full_precision_raw", "② fullPrecisionReady（GC 前）"),
        ("full_precision_gc", "② fullPrecisionReady（强制 GC 后稳态）"),
        ("patrol_6zones_gc", "③ 9km 6区巡游（强制 GC 后）"),
        ("hero_50_gc", "④ 50车满编部署（强制 GC 后）"),
    ]
    for key, label in stage_labels:
        st = stages.get(key)
        if not st:
            continue
        os_mem = st.get("osProcessTree", {})
        by_role = os_mem.get("byRole", {})
        cdp_m = st.get("cdpMetrics", {})
        gpu_m = st.get("gpuAudit", {})
        app_m = st.get("appMetrics", {})
        lines.append(
            f"| {label} | **{os_mem.get('totalPrivateMiB', 0):.1f} MiB** (WS {os_mem.get('totalWorkingSetMiB', 0):.1f}) "
            f"| {by_role.get('renderer', {}).get('privateMiB', 0):.1f} MiB "
            f"| {by_role.get('gpu', {}).get('privateMiB', 0):.1f} MiB "
            f"| {cdp_m.get('jsHeapUsedMiB', 0):.1f} MiB "
            f"| {gpu_m.get('trackedGpuTotalMiB', 0):.1f} MiB ({gpu_m.get('gpuTotalWithBackbufferEstMiB', 0):.1f}) "
            f"| {app_m.get('texturesCount', 0)} / {app_m.get('geometriesCount', 0)} |"
        )

    # 二、GPU 显存分类账（取巡游后稳态与全精度稳态对比）
    ref_stage = stages.get("patrol_6zones_gc") or stages.get("full_precision_gc") or {}
    gpu_ref = ref_stage.get("gpuAudit", {})
    buckets = gpu_ref.get("gpuBucketsMiB", {})
    counts = gpu_ref.get("gpuBucketCounts", {})
    lines += [
        "",
        "## 二、WebGL GPU 显存精确分类账（以 9km 6区巡游稳态为准）",
        "",
        f"- **画布渲染分辨率**：`{gpu_ref.get('canvasDims', [0, 0])[0]} × {gpu_ref.get('canvasDims', [0, 0])[1]}`",
        f"- **默认帧缓冲估算（Backbuffer + 4×MSAA）**：`{gpu_ref.get('defaultBackbufferEstMiB', 0):.2f} MiB`",
        "",
        "| GPU 资源类别 | 存活对象数 | 显存占用 (MiB) | 对应后续子项 |",
        "| :--- | :---: | :---: | :--- |",
        f"| 屏幕分辨率 RT / MSAA / 深度 / Bloom / DoF | {counts.get('screen_rt_and_msaa', 0)} | **{buckets.get('screen_rt_and_msaa', 0):.2f}** | `SCAV-54`（540p + 轻后处理） |",
        f"| 太阳阴影贴图（ShadowMap） | {counts.get('shadow_map', 0)} | **{buckets.get('shadow_map', 0):.2f}** | `SCAV-54`（2048→1024） |",
        f"| 地形数组 / 高度纹理 / 小地图 / 血海等世界数据纹理 | {counts.get('terrain_and_world_data', 0)} | **{buckets.get('terrain_and_world_data', 0):.2f}** | `SCAV-55`（运行纹理降半） |",
        f"| 压缩贴图（KTX2 / BC / ETC 等） | {counts.get('compressed_textures_ktx2', 0)} | **{buckets.get('compressed_textures_ktx2', 0):.2f}** | `SCAV-53`（原型 LRU 淘汰） |",
        f"| 其他未压缩贴图（图集 / 姿态 RGBA16F / Canvas 等） | {counts.get('uncompressed_textures_other', 0)} | **{buckets.get('uncompressed_textures_other', 0):.2f}** | `SCAV-55` / `SCAV-56` |",
        f"| 几何顶点与索引缓冲（VBO / IBO / 实例缓冲） | {counts.get('geometry_buffers_vbo_ibo', 0)} | **{buckets.get('geometry_buffers_vbo_ibo', 0):.2f}** | `SCAV-53` / `SCAV-56` |",
    ]

    # Top 纹理
    lines += [
        "",
        "### Top 12 最大存活 GPU 纹理",
        "",
        "| 尺寸 | 格式 | 压缩 | Mipmap | 分类 | 显存 (MiB) |",
        "| :--- | :--- | :---: | :---: | :--- | :---: |",
    ]
    for t in (gpu_ref.get("topTextures") or [])[:12]:
        lines.append(
            f"| `{t['dims']}` | `{t['format']}` | {'是' if t['compressed'] else '否'} | {'是' if t['mip'] else '否'} | `{t['category']}` | {t['mib']:.2f} |"
        )

    # 三、V8 HeapSnapshot 大块聚合 Top 15
    heap_ref = (stages.get("patrol_6zones_gc") or {}).get("heapSummary") or (stages.get("full_precision_gc") or {}).get("heapSummary") or {}
    if heap_ref:
        lines += [
            "",
            "## 三、主线程 V8 堆与外部大缓冲（>=256 KiB）归属剖析（强制 GC 后）",
            "",
            f"- 快照总自占大小：`{heap_ref.get('totalSnapshotSelfMiB', 0):.2f} MiB`（节点数 `{heap_ref.get('nodeCount', 0)}`）",
            f"- `>= 256 KiB` 大缓冲总数：`{heap_ref.get('largeBuffersCountGe256KiB', 0)}` 个，合计 **`{heap_ref.get('largeBuffersTotalMiB', 0):.2f} MiB`**",
            "",
            "### Top 12 大缓冲归属分组（按引用链聚合）",
            "",
            "| 排名 | 持有引用链分组 | 块数 | 合计 (MiB) |",
            "| :---: | :--- | :---: | :---: |",
        ]
        for idx, g in enumerate((heap_ref.get("topLargeBufferGroups") or [])[:12], 1):
            lines.append(f"| {idx} | `{g['ownerGroup']}` | {g['count']} | **{g['mib']:.2f}** |")

        lines += [
            "",
            "### Top 15 单体最大大缓冲（>=256 KiB）明细",
            "",
            "| 排名 | 大小 (MiB) | 完整引用链（前 5 跳） |",
            "| :---: | :---: | :--- |",
        ]
        for idx, b in enumerate((heap_ref.get("topLargeBuffers") or [])[:15], 1):
            lines.append(f"| {idx} | **{b['mib']:.2f}** | `{b['ownerChain']}` |")

        lines += [
            "",
            "### Top 12 V8 构造类型占用",
            "",
            "| 排名 | 构造/节点名 | 实例数 | 自占大小 (MiB) |",
            "| :---: | :--- | :---: | :---: |",
        ]
        for idx, c in enumerate((heap_ref.get("topConstructors") or [])[:12], 1):
            lines.append(f"| {idx} | `{c['name']}` | {c['count']} | **{c['mib']:.2f}** |")

    # 四、巡游缓存增量与 SCAV-53~56 收益排序建议
    st_full = stages.get("full_precision_gc", {})
    st_patrol = stages.get("patrol_6zones_gc", {})
    st_50 = stages.get("hero_50_gc", {})
    d_patrol_priv = round(
        st_patrol.get("osProcessTree", {}).get("totalPrivateMiB", 0)
        - st_full.get("osProcessTree", {}).get("totalPrivateMiB", 0),
        2,
    )
    d_patrol_gpu = round(
        st_patrol.get("gpuAudit", {}).get("trackedGpuTotalMiB", 0)
        - st_full.get("gpuAudit", {}).get("trackedGpuTotalMiB", 0),
        2,
    )
    d_50_priv = round(
        st_50.get("osProcessTree", {}).get("totalPrivateMiB", 0)
        - st_patrol.get("osProcessTree", {}).get("totalPrivateMiB", 0),
        2,
    )
    lines += [
        "",
        "## 四、巡游增量与 `SCAV-53` ~ `SCAV-56` 实测参考",
        "",
        f"- **6 区巡游后净增**：浏览器总私有内存 `{d_patrol_priv:+.2f} MiB`，WebGL 追踪显存 `{d_patrol_gpu:+.2f} MiB`。",
        f"- **50 车满编部署后净增**：浏览器总私有内存 `{d_50_priv:+.2f} MiB`。",
        f"- **零控制台/页面错误**：`{len(report.get('errors', [])) == 0}`（错误数：`{len(report.get('errors', []))}`）。",
        "",
    ]
    return "\n".join(lines)


def run_memory_audit(
    *,
    channel: str,
    base_url: str,
    out_dir: Path,
    angle_backend: str,
    headed: bool,
    aspect: str = "full",
) -> dict:
    """SCAV-52 只读内存与 GPU 显存构成四阶段摸底采集。"""
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict = {
        "mode": "memory-audit",
        "channel": channel,
        "angle_backend": angle_backend,
        "headed": headed,
        "aspect": aspect,
        "base_url": base_url,
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "checks": [],
        "errors": [],
        "stages": {},
    }

    def record(name: str, passed: bool, details=None) -> None:
        report["checks"].append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)

    baseline_pids = {int(p.get("ProcessId") or 0) for p in _query_windows_browser_processes(channel)}

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel, headless=not headed, args=_launch_args(angle_backend))
        report["browser_version"] = browser.version
        try:
            ctx = browser.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
            ctx.add_init_script(INIT_PROBE_JS)
            ctx.add_init_script(MEMORY_AUDIT_INIT_JS)
            page = ctx.new_page()
            cdp = ctx.new_cdp_session(page)
            cdp.send("Performance.enable")
            cdp.send("HeapProfiler.enable")

            page.on("pageerror", lambda err: report["errors"].append(f"pageerror: {err}"))
            page.on(
                "console",
                lambda msg: report["errors"].append(f"console.{msg.type}: {msg.text}")
                if msg.type == "error"
                else None,
            )
            page.on(
                "response",
                lambda resp: report["errors"].append(f"http.{resp.status}: {resp.url}")
                if resp.status >= 400
                else None,
            )

            def sample_stage(stage_key: str, *, force_gc: bool = False, take_heap_summary: bool = False) -> dict:
                if force_gc:
                    cdp.send("HeapProfiler.collectGarbage")
                    page.wait_for_timeout(350)
                    cdp.send("HeapProfiler.collectGarbage")
                    page.wait_for_timeout(250)
                cdp_m = _collect_cdp_metrics(cdp)
                gpu_m = page.evaluate("() => window.__SCV_MEM_AUDIT__ ? window.__SCV_MEM_AUDIT__.snapshot() : {}")
                app_m = page.evaluate(
                    """() => {
                        const m = window.__SCV_MAP__;
                        const trans = m?.getTransitionAndMemoryMetrics?.() || {};
                        const hud = m?.getUiHudState?.() || {};
                        const boot = m?.getBootMetrics?.() || {};
                        return {
                            internal_resolution: trans.internal_resolution || [],
                            texturesCount: trans.texturesCount || 0,
                            geometriesCount: trans.geometriesCount || 0,
                            drawCalls: trans.drawCalls || 0,
                            triangles: trans.triangles || 0,
                            jsHeapMiB: trans.jsHeapMiB || 0,
                            estimatedSimCpuMiB: trans.estimatedSimCpuMiB || 0,
                            heroCount: hud.heroCount || 0,
                            perfDiag: boot.perfDiag || {},
                        };
                    }"""
                )
                os_m = _sample_browser_process_tree(channel, baseline_pids)
                stage_data = {
                    "osProcessTree": os_m,
                    "cdpMetrics": cdp_m,
                    "gpuAudit": gpu_m,
                    "appMetrics": app_m,
                }
                if take_heap_summary:
                    stage_data["heapSummary"] = _capture_and_summarize_heap_snapshot(cdp)
                report["stages"][stage_key] = stage_data
                print(
                    json.dumps(
                        {
                            "stage": stage_key,
                            "osPrivateMiB": os_m["totalPrivateMiB"],
                            "rendererPrivateMiB": os_m["byRole"].get("renderer", {}).get("privateMiB", 0),
                            "gpuProcessPrivateMiB": os_m["byRole"].get("gpu", {}).get("privateMiB", 0),
                            "jsHeapMiB": cdp_m["jsHeapUsedMiB"],
                            "gpuTrackedMiB": gpu_m.get("trackedGpuTotalMiB", 0),
                        },
                        ensure_ascii=False,
                    ),
                    flush=True,
                )
                return stage_data

            # 启动导航
            page.goto(f"{base_url}/play?aspect={aspect}", wait_until="domcontentloaded", timeout=60000)

            # 阶段 1: coreReady
            page.wait_for_function("() => window.__SCV_MAP__ && window.__SCV_MAP__.isCoreReady() === true", timeout=60000)
            gl_renderer = page.evaluate(
                """() => {
                    const cv = document.querySelector('#canvas-host > canvas');
                    try {
                        const gl = cv?.getContext('webgl2') || cv?.getContext('webgl');
                        const ext = gl?.getExtension('WEBGL_debug_renderer_info');
                        if (gl && ext) return gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
                        if (gl) return gl.getParameter(gl.RENDERER);
                    } catch {}
                    return 'unknown';
                }"""
            )
            report["glRenderer"] = gl_renderer
            sample_stage("core_ready", force_gc=False, take_heap_summary=False)

            # 阶段 2: 等待自然完成 fullPrecisionReady（不外部重复触发）
            page.wait_for_function(
                "() => window.__SCV_MAP__ && window.__SCV_MAP__.isFullPrecisionReady() === true",
                timeout=90000,
            )
            page.wait_for_timeout(600)
            sample_stage("full_precision_raw", force_gc=False, take_heap_summary=False)
            sample_stage("full_precision_gc", force_gc=True, take_heap_summary=True)

            # 阶段 3: 9km 6 区多景别平移巡游（触发近景建筑/支撑切片加载，观察缓存堆积）
            patrol_points = [
                (0, 85, 160),
                (-362.5, -462.5, 220),
                (620, -320, 180),
                (-1180, 640, 240),
                (1450, 920, 320),
                (75, 350, 900),
                (0, 85, 220),
            ]
            for wx, wz, span in patrol_points:
                page.evaluate(
                    "async ([x, z, sp]) => { await window.__SCV_MAP__.setCameraView(x, z, sp, 0, { immediate: true }); }",
                    [wx, wz, span],
                )
                page.wait_for_timeout(900)
            sample_stage("patrol_6zones_gc", force_gc=True, take_heap_summary=True)

            # 阶段 4: 正式 50 车满编部署后
            page.evaluate(
                """async () => {
                    await window.__SCV_MAP__.resetDefaultRoster();
                    await window.__SCV_MAP__.setCameraView(0, 85, 220, 0, { immediate: true });
                    const plan = [
                        ['US_M1A2', 11],
                        ['US_LAV25', 16],
                        ['US_M109A7', 8],
                        ['US_AH64D', 7],
                        ['US_A10', 5],
                    ];
                    let idx = 0;
                    for (const [slug, count] of plan) {
                        for (let k = 0; k < count; k++) {
                            const col = idx % 10;
                            const row = Math.floor(idx / 10);
                            await window.__SCV_MAP__.deployVehicle(
                                slug,
                                { x: -90 + col * 20, z: 20 + row * 22 },
                                { select: false, notify: false }
                            );
                            idx += 1;
                        }
                    }
                    await new Promise(r => setTimeout(r, 800));
                }"""
            )
            sample_stage("hero_50_gc", force_gc=True, take_heap_summary=False)

            record("四阶段内存与显存样本采集完整", len(report["stages"]) == 5, list(report["stages"].keys()))
            record(
                "浏览器进程树OS内存与WebGL显存账本非零有效",
                report["stages"]["full_precision_gc"]["osProcessTree"]["totalPrivateMiB"] > 0
                and report["stages"]["full_precision_gc"]["gpuAudit"].get("trackedGpuTotalMiB", 0) > 0,
                {
                    "osPrivateMiB": report["stages"]["full_precision_gc"]["osProcessTree"]["totalPrivateMiB"],
                    "gpuTrackedMiB": report["stages"]["full_precision_gc"]["gpuAudit"].get("trackedGpuTotalMiB", 0),
                },
            )
            record(
                "V8 HeapSnapshot 大缓冲聚合剖析成功",
                report["stages"]["patrol_6zones_gc"].get("heapSummary", {}).get("nodeCount", 0) > 0,
                {
                    "nodeCount": report["stages"]["patrol_6zones_gc"].get("heapSummary", {}).get("nodeCount", 0),
                    "largeBuffersTotalMiB": report["stages"]["patrol_6zones_gc"].get("heapSummary", {}).get("largeBuffersTotalMiB", 0),
                },
            )
            record("全流程零未捕获异常与控制台错误", len(report["errors"]) == 0, report["errors"])
            ctx.close()
        finally:
            browser.close()

    report["passed"] = all(c["passed"] for c in report["checks"])
    json_file = out_dir / "内存摸底报告.json"
    md_file = out_dir / "内存摸底报告.md"
    json_file.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    md_file.write_text(_render_memory_audit_markdown(report), encoding="utf-8")
    print(f"REPORT_JSON={json_file}", flush=True)
    print(f"REPORT_MD={md_file}", flush=True)
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Scavenger 网页端硬件 WebGL 性能基线与内存构成摸底采集脚本")
    parser.add_argument("--base-url", default="http://127.0.0.1:8800", help="8800 正式主服务地址")
    parser.add_argument("--channel", default="msedge", choices=("msedge", "chrome"), help="浏览器通道")
    parser.add_argument("--angle", default="d3d11", choices=("d3d11", "gl", "swiftshader"), help="ANGLE 后端")
    parser.add_argument("--out-base", default=str(DEFAULT_OUT_BASE), help="输出根目录（建议 tmp/perf-opt-phase<N>-<会话短ID>）")
    parser.add_argument("--run", required=True, help="本次采样独立子目录名")
    parser.add_argument("--headed", action="store_true", help="使用可见窗口运行")
    parser.add_argument("--sim-peak-limit", type=float, default=2.0, help="10Hz 纯模拟峰值门限 (ms)")
    parser.add_argument("--min-fps", type=float, default=60.0, help="50 车满编与 100 混编最低平均帧率门限")
    parser.add_argument("--check-phase3", action="store_true", help="启用 Phase 3 (SCAV-15) 后台升级长任务与堆峰值门禁校验")
    parser.add_argument("--max-upgrade-longtask", type=float, default=60.0, help="coreReady 后后台升级最长 LongTask 门限 (ms)")
    parser.add_argument("--max-peak-heap", type=float, default=380.0, help="/play 全链路 JS 堆峰值门限 (MiB)")
    parser.add_argument("--memory-audit", action="store_true", help="运行 SCAV-52 只读内存与显存构成四阶段摸底采集模式")
    parser.add_argument("--aspect", default="full", choices=("full", "16:9", "21:9"), help="--memory-audit 模式下的画幅参数（默认 full）")
    args = parser.parse_args()

    out_dir = Path(args.out_base) / args.run
    if args.memory_audit:
        report = run_memory_audit(
            channel=args.channel,
            base_url=args.base_url.rstrip("/"),
            out_dir=out_dir,
            angle_backend=args.angle,
            headed=args.headed,
            aspect=args.aspect,
        )
    else:
        report = run_probe(
            channel=args.channel,
            base_url=args.base_url.rstrip("/"),
            out_dir=out_dir,
            angle_backend=args.angle,
            headed=args.headed,
            sim_peak_limit_ms=args.sim_peak_limit,
            min_fps=args.min_fps,
            check_phase3=args.check_phase3,
            max_upgrade_longtask_ms=args.max_upgrade_longtask,
            max_peak_heap_mib=args.max_peak_heap,
        )
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
