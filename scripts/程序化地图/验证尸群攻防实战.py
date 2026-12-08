"""SCAV-38：9km 实战全武器攻防、残骸防死锁与 680p 双画幅验收脚本。

特性：
- 默认通过 UnifiedServer(("127.0.0.1", 0)) 自起独立随机临时端口，严禁绑定或触碰 127.0.0.1:8800；
- 支持 --static 运行无浏览器静态语法/挂载审计 + 全量 Node 规则单测（尸群攻防、固定翼底座、尸群流场）；
- 完整 Playwright 680p 硬件 WebGL 实机验收覆盖 8 大核心维度并强断言 pageerror === 0 & console.error === 0：
  1. 静态语法、挂载审计与 Node 规则全绿；
  2. 地空全武器真实清群（M1A2 ground / AH-64D heli / A-10C fixed_wing 经 onTargetImpact）& 战争迷雾防盲射；
  3. 血雾反馈 & VFX 6 DC / 0 光源硬红线（vfxVersion === "3.0"，覆盖 bloom=1 与 bloom=0）；
  4. 尸体池上限 FIFO 淘汰（maxCorpses=24）与自然超时回收（ttlSec=3.5）+ zoneDeadCounts 单调守恒；
  5. 载具围攻损毁（真实近战掉血 + SMOKE → FIRE → DESTROYED）、不挡路残骸与全链路防死锁（跟随退出、名牌清除、迷雾光源 -1、全灭 PiP 待机零报错）；
  6. 重型履带（M1A2）高速碾压击杀（killsBySource.crush > 0）且无卡死；
  7. 1000 只 16:9 (1208×680) + 21:9 (1588×680) 双画幅实机性能 & 2 轮部署→爆毁→残骸回收零显存泄漏（geometries/textures 净增为 0）+ 关键帧截图非黑体检；
  8. 四模式严格隔离（air-lab / 100_mixed_combat 往返 / editor / fastboot 零尸群/攻防/残骸 DC 与请求）。
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import re
import struct
import subprocess
import sys
import threading
import time
import zlib
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SCREENSHOT_DIR = ROOT / "local-data" / "程序化地图" / "SCAV-4-尸群攻防验收-1553a05b"


INIT_WEBGL_PROBE_JS = r"""
(() => {
  const probe = {
    capturing: false,
    calls: 0,
    instancedCalls: 0,
    triangles: 0,
  };
  window.__SCV_DC_PROBE__ = probe;
  function wrap(proto) {
    if (!proto || proto.__scvDcWrapped) return;
    proto.__scvDcWrapped = true;
    const origDE = proto.drawElements;
    if (typeof origDE === 'function') {
      proto.drawElements = function (mode, count, type, offset) {
        if (probe.capturing) {
          probe.calls++;
          if (mode === 4) probe.triangles += Math.floor(count / 3);
        }
        return origDE.call(this, mode, count, type, offset);
      };
    }
    const origDEI = proto.drawElementsInstanced;
    if (typeof origDEI === 'function') {
      proto.drawElementsInstanced = function (mode, count, type, offset, instanceCount) {
        if (probe.capturing) {
          probe.calls++;
          probe.instancedCalls++;
          if (mode === 4) probe.triangles += Math.floor(count / 3) * (instanceCount || 0);
        }
        return origDEI.call(this, mode, count, type, offset, instanceCount);
      };
    }
    const origDA = proto.drawArrays;
    if (typeof origDA === 'function') {
      proto.drawArrays = function (mode, first, count) {
        if (probe.capturing) {
          probe.calls++;
          if (mode === 4) probe.triangles += Math.floor(count / 3);
        }
        return origDA.call(this, mode, first, count);
      };
    }
    const origDAI = proto.drawArraysInstanced;
    if (typeof origDAI === 'function') {
      proto.drawArraysInstanced = function (mode, first, count, instanceCount) {
        if (probe.capturing) {
          probe.calls++;
          probe.instancedCalls++;
          if (mode === 4) probe.triangles += Math.floor(count / 3) * (instanceCount || 0);
        }
        return origDAI.call(this, mode, first, count, instanceCount);
      };
    }
  }
  if (typeof WebGL2RenderingContext !== 'undefined') wrap(WebGL2RenderingContext.prototype);
  if (typeof WebGLRenderingContext !== 'undefined') wrap(WebGLRenderingContext.prototype);
})();
"""


def _percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(len(ordered) * p)))
    return float(ordered[idx])


def _inspect_png_non_black(png_path: Path) -> dict:
    """无第三方依赖解析 8-bit PNG（RGB/RGBA）并检验非黑有效像素占比。"""
    raw = png_path.read_bytes()
    if raw[:8] != b"\x89PNG\r\n\x1a\n":
        return {"valid_png": False, "reason": "invalid_signature"}
    pos = 8
    width = height = bit_depth = color_type = 0
    idat_parts: list[bytes] = []
    while pos + 8 <= len(raw):
        length = struct.unpack(">I", raw[pos:pos + 4])[0]
        ctype = raw[pos + 4:pos + 8]
        data = raw[pos + 8:pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type = struct.unpack(">IIBB", data[:10])
        elif ctype == b"IDAT":
            idat_parts.append(data)
        elif ctype == b"IEND":
            break
    if width <= 0 or height <= 0 or bit_depth != 8 or color_type not in (2, 6):
        return {"valid_png": False, "width": width, "height": height, "bit_depth": bit_depth, "color_type": color_type}
    bpp = 3 if color_type == 2 else 4
    stride = width * bpp
    decompressed = zlib.decompress(b"".join(idat_parts))
    prev_row = bytearray(stride)
    sampled = 0
    non_black = 0
    luma_sum = 0.0
    row_step = max(1, height // 64)
    col_step = max(1, width // 64)
    offset = 0
    for y in range(height):
        filt = decompressed[offset]
        offset += 1
        cur = bytearray(decompressed[offset:offset + stride])
        offset += stride
        if filt == 1:
            for i in range(bpp, stride):
                cur[i] = (cur[i] + cur[i - bpp]) & 0xFF
        elif filt == 2:
            for i in range(stride):
                cur[i] = (cur[i] + prev_row[i]) & 0xFF
        elif filt == 3:
            for i in range(stride):
                left = cur[i - bpp] if i >= bpp else 0
                cur[i] = (cur[i] + ((left + prev_row[i]) >> 1)) & 0xFF
        elif filt == 4:
            for i in range(stride):
                a = cur[i - bpp] if i >= bpp else 0
                b = prev_row[i]
                c = prev_row[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                cur[i] = (cur[i] + pr) & 0xFF
        prev_row = cur
        if y % row_step == 0:
            for x in range(0, width, col_step):
                p_off = x * bpp
                r, g, b = cur[p_off], cur[p_off + 1], cur[p_off + 2]
                luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
                sampled += 1
                luma_sum += luma
                if luma >= 12.0:
                    non_black += 1
    ratio = non_black / max(1, sampled)
    mean_luma = luma_sum / max(1, sampled)
    return {
        "valid_png": True,
        "width": width,
        "height": height,
        "sampled_pixels": sampled,
        "non_black_ratio": round(ratio, 4),
        "mean_luma": round(mean_luma, 2),
        "ok": ratio >= 0.35 and mean_luma >= 14.0,
    }


def run_static_checks() -> dict:
    """无浏览器静态语法、SCAV-4 挂载审计与 Node 规则全量回归（--static）。"""
    checks = []

    def rec(name: str, passed: bool, details=None):
        checks.append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"mode": "static", "check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"[static] 校验失败：{name} -> {details}")

    scene_file = ROOT / "src/程序化地图/场景运行.mjs"
    html_file = ROOT / "src/程序化地图/预览入口.html"
    combat_file = ROOT / "src/程序化地图/尸群/攻防与尸体结算.mjs"
    flow_file = ROOT / "src/程序化地图/尸群/流场与行为引擎.mjs"
    ssot_file = ROOT / "src/程序化地图/数值基底与倍率规范.mjs"
    vfx_file = ROOT / "src/程序化地图/写实爆炸特效.mjs"
    fw_file = ROOT / "src/程序化地图/固定翼底座.mjs"
    render_file = ROOT / "src/程序化地图/尸群/尸群分级渲染.mjs"
    rig_file = ROOT / "src/程序化地图/载具动效控制.mjs"
    support_file = ROOT / "src/程序化地图/高度支撑.mjs"

    core_files = (scene_file, html_file, combat_file, flow_file, ssot_file, vfx_file, fw_file, render_file, rig_file, support_file)
    rec(
        "SCAV-4全链路核心文件存在",
        all(p.is_file() for p in core_files),
        [str(p.relative_to(ROOT)) for p in core_files],
    )

    # 1) ESM 语法校验
    node_syntax = {}
    for fp in (scene_file, combat_file, flow_file, ssot_file, vfx_file, fw_file, render_file, rig_file, support_file):
        proc = subprocess.run(
            ["node", "--check", str(fp)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
        )
        node_syntax[str(fp.relative_to(ROOT))] = {"returncode": proc.returncode, "stderr": proc.stderr.strip()}
    rec("全部核心ESM文件 node --check 语法零错误", all(v["returncode"] == 0 for v in node_syntax.values()), node_syntax)

    # 2) 场景运行.mjs 契约与 SSOT / 残骸 / 武器池 / 零分配解耦挂载审计
    s_text = scene_file.read_text(encoding="utf-8")
    play_dir = ROOT / "src/程序化地图/实战"
    h_parts = [html_file.read_text(encoding="utf-8")]
    if play_dir.is_dir():
        h_parts.extend(p.read_text(encoding="utf-8") for p in sorted(play_dir.glob("*.mjs")))
    h_text = "\n".join(h_parts)
    sup_text = support_file.read_text(encoding="utf-8")
    combat_text = combat_file.read_text(encoding="utf-8")

    required_scene_tokens = [
        "createHordeCombat",
        "deriveVehicleCombatStats",
        "deriveWeaponStatsFromSourceRef",
        "WEAPON_BLAST_BASE_BY_ID",
        "_sharedWreckMaterial",
        "handleWeaponImpact(",
        "resolveDirectSegmentHit(",
        "_handleUnitDestroyed(",
        "_stepGroundAndHeliWeapons(",
        "_stepDamagedUnitSmoke(",
        "_stepWrecks(",
        "getCombatStats()",
        "setCorpsePolicy(",
        "setWreckTtlSec(",
        "getWrecksSnapshot()",
        "triggerDebugImpact(",
        "sampleFogVisibleExact(",
        "isHordeCombatActive()",
        "_adaptFallbackHordeEngine(",
        "queryZeroAlloc(",
        "_onDrainPresentationEvent",
        "_onDrainVehicleEvent",
        "_hordeSoundScratch",
        "clearWrecks?.()",
    ]
    missing_scene = [t for t in required_scene_tokens if t not in s_text]
    has_old_hp_floor = "Math.max(10, Math.min(100, (unit.hp ?? 100) - delta))" in s_text
    decoupled_support = (
        "queryZeroAlloc(" in sup_text
        and "PATCH_CHUNK_KEYS" in sup_text
        and "tile.data" not in s_text
        and "function clearWrecks()" in combat_text
    )
    rec(
        "场景运行.mjs 全武器攻防/共享残骸/零分配解耦/降级适配契约完整且已移除10HP锁",
        len(missing_scene) == 0 and not has_old_hp_floor and decoupled_support,
        {"missing": missing_scene, "has_old_hp_floor": has_old_hp_floor, "decoupled_support": decoupled_support},
    )

    # 3) 预览入口.html 极薄挂载与同帧更新顺序审计
    combat_mount_hits = len(re.findall(r"\[SCAV-4 combat mount\]", h_text))
    horde_mount_hits = len(re.findall(r"\[SCAV-34 horde mount\]", h_text))
    has_vfx_bind = "combatSystem.vfxEngine = vfxEngine;" in h_text
    has_fw_hooks = (
        "const onFixedWingTargetImpact =" in h_text
        and "const resolveFixedWingDirectHit =" in h_text
        and h_text.count("onTargetImpact: hordeCombatActive ? onFixedWingTargetImpact : null") == 2
        and h_text.count("resolveDirectSegmentHit: hordeCombatActive ? resolveFixedWingDirectHit : null") == 2
    )
    has_deadlock_hooks = (
        "stopFollowing({ notify: true })" in h_text
        and "interaction.exitToPlay?.()" in h_text
        and "已损毁" in h_text
    )
    # 校验两处主循环中 combatSystem.update 严格位于 vfxEngine.update 之前
    order_pairs = re.findall(
        r"combatSystem\.update\([^\n]+\n\s*vfxEngine\.update\(",
        h_text,
    )
    rec(
        "预览入口.html 极薄挂载(含SCAV-4标记、双循环顺序combatSystem先于vfxEngine、隔离门控零闭包与防死锁钩子)",
        10 <= combat_mount_hits <= 26
        and horde_mount_hits >= 5
        and has_vfx_bind
        and has_fw_hooks
        and has_deadlock_hooks
        and len(order_pairs) == 2,
        {
            "combat_mount_hits": combat_mount_hits,
            "horde_mount_hits": horde_mount_hits,
            "has_vfx_bind": has_vfx_bind,
            "has_fw_hooks": has_fw_hooks,
            "has_deadlock_hooks": has_deadlock_hooks,
            "combat_before_vfx_loops": len(order_pairs),
        },
    )

    # 4) Node 规则测试全量回归
    for test_rel in (
        "scripts/程序化地图/验证尸群攻防规则.mjs",
        "scripts/程序化地图/验证固定翼底座规则.mjs",
        "scripts/程序化地图/验证尸群流场规则.mjs",
    ):
        tp = ROOT / test_rel
        proc = subprocess.run(
            ["node", "--test", str(tp)],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
        )
        rec(
            f"Node规则回归: {tp.name}",
            proc.returncode == 0,
            {"returncode": proc.returncode, "tail": (proc.stdout + "\n" + proc.stderr)[-400:]},
        )

    return {"mode": "static", "passed": True, "checks": checks}


@contextmanager
def start_ephemeral_server(assets_source: str = "auto"):
    """以端口 0 启动独立 UnifiedServer，严禁绑定 8800。"""
    server_script = ROOT / "scripts/启动主服务.py"
    spec = importlib.util.spec_from_file_location("scv_unified_server_scav38", server_script)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    httpd = mod.UnifiedServer(("127.0.0.1", 0), mod.UnifiedHandler, verbose=False, run_mode="ephemeral", assets_source=assets_source)
    port = int(httpd.server_address[1])
    assert port != 8800, "严禁在临时验证中绑定 8800"
    thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{port}", httpd.effective_assets
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=3.0)


def _measure_single_frame_dc(page, dt_sec: float = 0.0001) -> dict:
    return page.evaluate(
        """(dt) => {
            const p = window.__SCV_DC_PROBE__;
            if (!p) return { calls: -1, instancedCalls: -1, triangles: -1 };
            p.calls = 0;
            p.instancedCalls = 0;
            p.triangles = 0;
            p.capturing = true;
            window.__SCV_MAP__.stepSimAndRender(dt, performance.now() * 0.001, true);
            p.capturing = false;
            return { calls: p.calls, instancedCalls: p.instancedCalls, triangles: p.triangles };
        }""",
        dt_sec,
    )


def _wait_ready(page, *, wait_horde: bool = True, wait_full_precision: bool = True, timeout_ms: int = 60000):
    page.wait_for_function("() => window.__SCV_MAP__ && window.__SCV_MAP__.isCoreReady() === true", timeout=timeout_ms)
    if wait_full_precision:
        page.evaluate("() => window.__SCV_MAP__.waitForFullPrecision()")
    if wait_horde:
        page.wait_for_function("() => Boolean(window.__SCV_HORDE__)", timeout=15000)
        page.evaluate("() => window.__SCV_HORDE__.waitForAssetsReady(25000)")
    page.wait_for_timeout(150)


def _detect_webgl_info(page) -> dict:
    return page.evaluate(
        """() => {
            const cv = document.querySelector('#canvas-host > canvas');
            const gl = cv?.getContext('webgl2') || cv?.getContext('webgl');
            if (!gl) return { renderer: 'unknown', vendor: 'unknown', isSoftware: true };
            const dbg = gl.getExtension('WEBGL_debug_renderer_info');
            const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
            const vendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '') : String(gl.getParameter(gl.VENDOR) || '');
            const isSoftware = /swiftshader|llvmpipe|software|basic render/i.test(renderer);
            return { renderer, vendor, isSoftware };
        }"""
    )


def _launch_browser(pw, channel: str, angle: str, headed: bool):
    backends = ["d3d11", "swiftshader"] if angle == "auto" else [angle]
    last_err = None
    for backend in backends:
        args = [
            "--enable-webgl",
            "--ignore-gpu-blocklist",
            "--use-gl=angle",
            f"--use-angle={backend}",
        ]
        if backend != "swiftshader":
            args.append("--disable-gpu-vsync")
        try:
            browser = pw.chromium.launch(channel=channel, headless=not headed, args=args)
            return browser, backend
        except Exception as err:
            last_err = err
    raise RuntimeError(f"无法启动浏览器 channel={channel} angle={angle}: {last_err}")


def _attach_error_collectors(page, page_errors: list[str], console_errors: list[str]):
    page.on("pageerror", lambda e: page_errors.append(f"pageerror: {e}"))
    page.on("console", lambda msg: console_errors.append(f"console.error: {msg.text}") if msg.type == "error" else None)


def run_browser_verification(
    *,
    base_url: str,
    screenshot_dir: Path,
    channel: str,
    angle: str,
    headed: bool,
) -> dict:
    from playwright.sync_api import sync_playwright

    screenshot_dir.mkdir(parents=True, exist_ok=True)
    report: dict = {
        "base_url": base_url,
        "channel": channel,
        "requested_angle": angle,
        "checks": [],
        "metrics": {},
        "screenshots": [],
        "screenshot_health": {},
        "started_at": time.time(),
    }

    def rec(name: str, passed: bool, details=None):
        report["checks"].append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"验收未通过：{name} -> {details}")

    def take_shot(page, filename: str) -> dict:
        out_path = screenshot_dir / filename
        page.screenshot(path=str(out_path))
        health = _inspect_png_non_black(out_path)
        report["screenshots"].append(str(out_path))
        report["screenshot_health"][filename] = health
        return health

    with sync_playwright() as pw:
        browser, used_angle = _launch_browser(pw, channel, angle, headed)
        report["used_angle"] = used_angle
        report["browser_version"] = browser.version

        try:
            ctx = browser.new_context(viewport={"width": 1600, "height": 900}, device_scale_factor=1)
            ctx.add_init_script(INIT_WEBGL_PROBE_JS)
            page = ctx.new_page()
            page_errors: list[str] = []
            console_errors: list[str] = []
            _attach_error_collectors(page, page_errors, console_errors)

            page.goto(f"{base_url}/play?aspect=16:9", wait_until="domcontentloaded", timeout=45000)
            _wait_ready(page, wait_horde=True)
            webgl_info = _detect_webgl_info(page)
            report["webgl"] = webgl_info

            # 切换手动步进 + 静态 PiP 以实现毫秒级确定性步进
            page.evaluate("() => { window.__SCV_MAP__.setManualLoop(true); window.__SCV_MAP__.setPipStaticMode(true); }")

            # --- 维度 2：地空全武器真实清群 & 迷雾防盲射 ---
            combat_weapons_res = page.evaluate(
                """async () => {
                    const cv = document.querySelector('#canvas-host > canvas');
                    let t = performance.now() * 0.001 + 10.0;
                    const stepMany = (n, dt = 0.03333, renderLastOnly = true) => {
                        for (let i = 0; i < n; i++) {
                            t += dt;
                            window.__SCV_MAP__.stepSimAndRender(dt, t, !renderLastOnly || i === n - 1);
                        }
                    };

                    // 2A. 战争迷雾防盲射验证：三区 airbase_default，Zone 2 在 (3400, 2800)；
                    // 将 M1A2 放于 (2880, 2800) —— 距丧尸 520m（远小于主炮 1400m 射程，但大于 392m 视野圈）
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 300 });
                    window.__SCV_HORDE__.setFogRevealOverride(false);
                    window.__SCV_MAP__.setFogEnabled(true);
                    window.__SCV_HORDE__.setHeroUnitRoe('US_M1A2_01', 'free');
                    window.__SCV_HORDE__.setHeroUnitRoe('US_AH64D_01', 'hold');
                    window.__SCV_MAP__.resetHeroVehiclePos('US_M1A2_01', 2880, 2800, 0);
                    window.__SCV_MAP__.resetHeroVehiclePos('US_AH64D_01', -55, 102, 26);
                    await window.__SCV_MAP__.setCameraView(3140, 2800, 240, 0);
                    stepMany(24, 0.05, true);
                    const fogBlindStats = window.__SCV_HORDE__.getCombatStats();
                    const m1FogSnap = window.__SCV_HORDE__.getUnitsCombatSnapshot().find(u => u.id === 'US_M1A2_01');

                    // 2B. 地面 M1A2 真实清群（ground kills > 0）
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 140, focusCenter: { x: 25, z: 85, radiusM: 22 } });
                    window.__SCV_MAP__.resetHeroVehiclePos('US_M1A2_01', -25, 85, 0);
                    window.__SCV_MAP__.resetHeroVehiclePos('US_AH64D_01', -55, 102, 26);
                    window.__SCV_HORDE__.setHeroUnitRoe('US_M1A2_01', 'free');
                    window.__SCV_HORDE__.setHeroUnitRoe('US_AH64D_01', 'hold');
                    await window.__SCV_MAP__.setCameraView(5, 85, 145, 0);
                    const aliveBeforeGround = window.__SCV_HORDE__.getCombatStats().aliveCount;
                    stepMany(75, 0.03333, false);
                    const afterGround = window.__SCV_HORDE__.getCombatStats();

                    // 2C. 武装直升机 AH-64D 真实清群（heli kills > 0）
                    window.__SCV_HORDE__.setHeroUnitRoe('US_M1A2_01', 'hold');
                    window.__SCV_HORDE__.setHeroUnitRoe('US_AH64D_01', 'free');
                    window.__SCV_MAP__.resetHeroVehiclePos('US_AH64D_01', -18, 96, 26);
                    stepMany(80, 0.03333, false);
                    const afterHeli = window.__SCV_HORDE__.getCombatStats();

                    // 2D. 固定翼 A-10C 经 onTargetImpact 真实清群（fixed_wing kills > 0）
                    window.__SCV_HORDE__.setHeroUnitRoe('US_M1A2_01', 'hold');
                    window.__SCV_HORDE__.setHeroUnitRoe('US_AH64D_01', 'hold');
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 160, focusCenter: { x: 0, z: 85, radiusM: 24 } });
                    window.__SCV_MAP__.resetHeroVehiclePos('US_M1A2_01', -45, 85, 0);
                    await window.__SCV_MAP__.setCameraView(0, 85, 165, 0);
                    const aliveBeforeAir = window.__SCV_HORDE__.getCombatStats().aliveCount;
                    const fwCmd = window.__SCV_HORDE__.triggerFixedWingStrike('US_A10C_01', 'bomb', { x: 0, z: 85 });
                    let afterAir = window.__SCV_HORDE__.getCombatStats();
                    for (let k = 0; k < 360; k++) {
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.05, t, k % 12 === 0 || k === 359);
                        afterAir = window.__SCV_HORDE__.getCombatStats();
                        if (afterAir.killsBySource.fixed_wing > 0 && k > 8) {
                            window.__SCV_MAP__.stepSimAndRender(0.03333, t + 0.033, true);
                            afterAir = window.__SCV_HORDE__.getCombatStats();
                            break;
                        }
                    }

                    return {
                        canvasAttr: cv ? [cv.width, cv.height] : null,
                        engineKind: afterAir.engineKind,
                        fogBlindKills: fogBlindStats.killsBySource.ground,
                        fogBlindProjectiles: fogBlindStats.groundProjectilesActive,
                        fogBlindHasAim: Boolean(m1FogSnap?.hasAimPoint),
                        aliveBeforeGround,
                        groundKills: afterGround.killsBySource.ground,
                        aliveAfterGround: afterGround.aliveCount,
                        heliKills: afterHeli.killsBySource.heli,
                        aliveAfterHeli: afterHeli.aliveCount,
                        fwCmdOk: Boolean(fwCmd?.ok),
                        aliveBeforeAir,
                        fixedWingKills: afterAir.killsBySource.fixed_wing,
                        aliveAfterAir: afterAir.aliveCount,
                        bloodBurstsEmitted: afterAir.bloodBurstsEmitted,
                        activeBloodChunks: afterAir.activeBloodChunks,
                        vfxStats: window.__SCV_MAP__.getVfxStats(),
                        vfxLights: window.__SCV_HORDE__.inspectVfxLights(),
                    };
                }"""
            )
            shot_air_combat = take_shot(page, "01-16x9-air-ground-combat.png")
            report["metrics"]["weapons_and_fog"] = combat_weapons_res
            rec(
                "维度2: 16:9(1208×680)地空全武器真实清群(ground/heli/fixed_wing)与迷雾防盲射",
                combat_weapons_res["canvasAttr"] == [1208, 680]
                and combat_weapons_res["engineKind"] == "flow_engine"
                and combat_weapons_res["fogBlindKills"] == 0
                and combat_weapons_res["fogBlindProjectiles"] == 0
                and combat_weapons_res["fogBlindHasAim"] is False
                and combat_weapons_res["groundKills"] > 0
                and combat_weapons_res["aliveAfterGround"] < combat_weapons_res["aliveBeforeGround"]
                and combat_weapons_res["heliKills"] > 0
                and combat_weapons_res["aliveAfterHeli"] < combat_weapons_res["aliveAfterGround"]
                and combat_weapons_res["fwCmdOk"] is True
                and combat_weapons_res["fixedWingKills"] > 0
                and combat_weapons_res["aliveAfterAir"] < combat_weapons_res["aliveBeforeAir"]
                and shot_air_combat["ok"],
                combat_weapons_res,
            )

            # --- 维度 3：血雾反馈 & VFX 6 DC / 0 光源硬红线（bloom=1 & bloom=0） ---
            vfx_bloom_res = page.evaluate(
                """async () => {
                    let t = performance.now() * 0.001 + 40.0;
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 120, focusCenter: { x: 0, z: 85, radiusM: 18 } });
                    await window.__SCV_MAP__.setCameraView(0, 85, 135, 0);
                    window.__SCV_HORDE__.setFogRevealOverride(true);

                    window.__SCV_MAP__.setBloomEnabled(true, false);
                    window.__SCV_HORDE__.triggerDebugImpact({ x: 0, z: 85, damage: 12, splashInnerM: 6, splashOuterM: 16, edgeMultiplier: 0.5, canBlastThroughWalls: true, sourceKind: 'ground', tier: 'medium' });
                    for (let i = 0; i < 4; i++) { t += 0.03333; window.__SCV_MAP__.stepSimAndRender(0.03333, t, true); }
                    const bloomOnVfx = window.__SCV_MAP__.getVfxStats();
                    const bloomOnCombat = window.__SCV_HORDE__.getCombatStats();
                    const bloomOnPost = window.__SCV_MAP__.getPostprocessState();

                    const prevDofMode = bloomOnPost.dofMode || 'soft';
                    const prevFogEnabled = Boolean(bloomOnPost.fogEnabled);
                    const prevShimmer = Boolean(bloomOnPost.heatShimmerEnabled);
                    window.__SCV_MAP__.setDofMode('off', false);
                    window.__SCV_MAP__.setFogEnabled(false);
                    window.__SCV_MAP__.setHeatShimmerEnabled(false);
                    window.__SCV_MAP__.setBloomEnabled(false, false);
                    window.__SCV_HORDE__.triggerDebugImpact({ x: 5, z: 88, damage: 12, splashInnerM: 6, splashOuterM: 16, edgeMultiplier: 0.5, canBlastThroughWalls: true, sourceKind: 'ground', tier: 'light_api' });
                    for (let i = 0; i < 4; i++) { t += 0.03333; window.__SCV_MAP__.stepSimAndRender(0.03333, t, true); }
                    const bloomOffVfx = window.__SCV_MAP__.getVfxStats();
                    const bloomOffCombat = window.__SCV_HORDE__.getCombatStats();
                    const bloomOffPost = window.__SCV_MAP__.getPostprocessState();

                    window.__SCV_MAP__.setDofMode(prevDofMode, false);
                    window.__SCV_MAP__.setFogEnabled(prevFogEnabled);
                    window.__SCV_MAP__.setHeatShimmerEnabled(prevShimmer);
                    window.__SCV_MAP__.setBloomEnabled(true, false);
                    window.__SCV_HORDE__.setFogRevealOverride(false);
                    const lights = window.__SCV_HORDE__.inspectVfxLights();
                    return {
                        bloomOn: {
                            poolDrawCalls: bloomOnVfx.poolDrawCalls,
                            vfxVersion: bloomOnVfx.vfxVersion,
                            bloomEnabled: bloomOnPost.bloomEnabled,
                            bloomPassEnabled: bloomOnPost.bloomPassEnabled,
                            composerActive: bloomOnPost.composerActive,
                            dioramaGradeActive: Boolean(bloomOnPost.dioramaGradeActive),
                            vfxLinearOutput: bloomOnPost.vfxLinearOutput,
                            bloodBurstsEmitted: bloomOnCombat.bloodBurstsEmitted,
                            activeBloodChunks: bloomOnCombat.activeBloodChunks,
                        },
                        bloomOff: {
                            poolDrawCalls: bloomOffVfx.poolDrawCalls,
                            vfxVersion: bloomOffVfx.vfxVersion,
                            bloomEnabled: bloomOffPost.bloomEnabled,
                            bloomPassEnabled: bloomOffPost.bloomPassEnabled,
                            composerActive: bloomOffPost.composerActive,
                            dioramaGradeActive: Boolean(bloomOffPost.dioramaGradeActive),
                            vfxLinearOutput: bloomOffPost.vfxLinearOutput,
                            bloodBurstsEmitted: bloomOffCombat.bloodBurstsEmitted,
                            activeBloodChunks: bloomOffCombat.activeBloodChunks,
                        },
                        lights,
                    };
                }"""
            )
            report["metrics"]["vfx_blood_and_bloom"] = vfx_bloom_res
            rec(
                "维度3: 血雾反馈与VFX<=6 DC / 0光源 / v3.0硬红线(bloom=1与bloom=0双路径)",
                vfx_bloom_res["bloomOn"]["bloodBurstsEmitted"] > 0
                and vfx_bloom_res["bloomOn"]["activeBloodChunks"] <= 96
                and vfx_bloom_res["bloomOn"]["poolDrawCalls"] <= 6
                and vfx_bloom_res["bloomOn"]["vfxVersion"] == "3.0"
                and vfx_bloom_res["bloomOn"]["bloomEnabled"] is True
                and vfx_bloom_res["bloomOn"]["bloomPassEnabled"] is True
                and vfx_bloom_res["bloomOn"]["composerActive"] is True
                and vfx_bloom_res["bloomOn"]["vfxLinearOutput"] is True
                and vfx_bloom_res["bloomOff"]["activeBloodChunks"] <= 96
                and vfx_bloom_res["bloomOff"]["poolDrawCalls"] <= 6
                and vfx_bloom_res["bloomOff"]["vfxVersion"] == "3.0"
                and vfx_bloom_res["bloomOff"]["bloomEnabled"] is False
                and vfx_bloom_res["bloomOff"]["bloomPassEnabled"] is False
                and vfx_bloom_res["bloomOff"]["vfxLinearOutput"] is bool(vfx_bloom_res["bloomOff"]["composerActive"])
                and (
                    vfx_bloom_res["bloomOff"]["composerActive"] is True
                    if vfx_bloom_res["bloomOff"]["dioramaGradeActive"]
                    else vfx_bloom_res["bloomOff"]["composerActive"] is False
                )
                and vfx_bloom_res["lights"]["pointLightCount"] == 0
                and vfx_bloom_res["lights"]["spotLightCount"] == 0
                and vfx_bloom_res["lights"]["vfxRootLightCount"] == 0,
                vfx_bloom_res,
            )

            # --- 维度 4：尸体池上限 FIFO 淘汰与自然超时回收 ---
            corpse_res = page.evaluate(
                """async () => {
                    let t = performance.now() * 0.001 + 60.0;
                    window.__SCV_HORDE__.setHeroUnitRoe('US_M1A2_01', 'hold');
                    window.__SCV_HORDE__.setHeroUnitRoe('US_AH64D_01', 'hold');
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 140, focusCenter: { x: 0, z: 85, radiusM: 20 } });
                    window.__SCV_HORDE__.setCorpsePolicy({ maxCorpses: 24, ttlSec: 3.5 });
                    for (const [bx, bz] of [[0, 85], [10, 85], [-10, 85], [0, 95], [0, 75]]) {
                        window.__SCV_HORDE__.triggerDebugImpact({
                            x: bx, z: bz, damage: 56, splashInnerM: 16, splashOuterM: 34, edgeMultiplier: 0.5,
                            canBlastThroughWalls: true, sourceKind: 'fixed_wing', tier: 'heavy',
                        });
                    }
                    for (let i = 0; i < 6; i++) {
                        t += 0.03333;
                        window.__SCV_MAP__.stepSimAndRender(0.03333, t, i === 5);
                    }
                    const afterBlast = window.__SCV_HORDE__.getCombatStats();
                    const snapAfterBlast = window.__SCV_HORDE__.getSnapshot();
                    const zoneDeadBefore = afterBlast.zoneDeadCounts.reduce((a, b) => a + b, 0);

                    // 推进 4.5s（> 3.5s TTL），验证自然过期清空且 zoneDeadCounts 不减
                    for (let i = 0; i < 90; i++) {
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.05, t, i === 89);
                    }
                    const afterTtl = window.__SCV_HORDE__.getCombatStats();
                    const zoneDeadAfter = afterTtl.zoneDeadCounts.reduce((a, b) => a + b, 0);
                    // 恢复默认尸体池上限
                    window.__SCV_HORDE__.setCorpsePolicy({ maxCorpses: 192, ttlSec: 349 / 30 });
                    return {
                        totalKills: afterBlast.totalKills,
                        activeCorpsesAfterBlast: afterBlast.activeCorpses,
                        maxCorpses: afterBlast.maxCorpses,
                        corpsesEvictedByCap: afterBlast.corpsesEvictedByCap,
                        conservationOk: snapAfterBlast.conservationOk,
                        activeCorpsesAfterTtl: afterTtl.activeCorpses,
                        corpsesRecycledByTtl: afterTtl.corpsesRecycledByTtl,
                        zoneDeadBefore,
                        zoneDeadAfter,
                    };
                }"""
            )
            report["metrics"]["corpse_pool"] = corpse_res
            rec(
                "维度4: 尸体池上限FIFO淘汰(<=24)与自然超时回收(TTL=3.5s)及zoneDeadCounts守恒",
                corpse_res["totalKills"] > 24
                and corpse_res["activeCorpsesAfterBlast"] <= 24
                and corpse_res["corpsesEvictedByCap"] > 0
                and corpse_res["conservationOk"] is True
                and corpse_res["activeCorpsesAfterTtl"] == 0
                and corpse_res["corpsesRecycledByTtl"] > 0
                and corpse_res["zoneDeadAfter"] >= corpse_res["zoneDeadBefore"]
                and corpse_res["zoneDeadBefore"] > 24,
                corpse_res,
            )

            # --- 维度 5：载具围攻损毁、不挡路残骸与全链路防死锁 ---
            # 先打开跟随模式并核验纯近战围攻自然推进 HEALTHY(0) -> SMOKE(1) -> FIRE(2) -> DESTROYED(3)、不挡路残骸、自动过期与全灭待机
            page.evaluate(
                """async () => {
                    await window.__SCV_MAP__.resetDefaultRoster();
                    window.__SCV_HORDE__.setWreckTtlSec(4.0);
                    window.__SCV_HORDE__.setHeroUnitRoe('US_M1A2_01', 'hold');
                    window.__SCV_HORDE__.setHeroUnitRoe('US_AH64D_01', 'hold');
                    window.__SCV_MAP__.resetHeroVehiclePos('US_M1A2_01', 0, 85, 0);
                    window.__SCV_MAP__.resetHeroVehiclePos('US_AH64D_01', -65, 110, 26);
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 48, focusCenter: { x: 0, z: 85, radiusM: 9 } });
                    await window.__SCV_MAP__.setCameraView(0, 85, 135, 0);
                }"""
            )
            # 通过快捷键 G 激活 followMode（右上方案 A 已精简非地图按钮）
            page.keyboard.press("g")
            page.wait_for_timeout(80)

            wreck_res = page.evaluate(
                """async () => {
                    let t = performance.now() * 0.001 + 85.0;
                    const followBefore = window.__SCV_MAP__.getUiHudState().followUnitId;
                    const fogBefore = window.__SCV_MAP__.getFogStats().emitterCount;
                    const m1Init = window.__SCV_HORDE__.getUnitsCombatSnapshot().find(u => u.id === 'US_M1A2_01');
                    let sawSmokeTier = -1;
                    let sawFireTier = -1;
                    let maxMeleeDmgTaken = 0;

                    // 1) 让近身尸群真实近战围攻 M1A2，逐帧采样完整经历 SMOKE(1) -> FIRE(2) -> DESTROYED(3)
                    for (let i = 0; i < 240; i++) {
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.05, t, i % 10 === 0);
                        const cur = window.__SCV_HORDE__.getUnitsCombatSnapshot().find(u => u.id === 'US_M1A2_01');
                        if (cur) {
                            if (m1Init) maxMeleeDmgTaken = Math.max(maxMeleeDmgTaken, m1Init.hp - cur.hp);
                            if (cur.damageTier === 1 && sawSmokeTier < 0) sawSmokeTier = 1;
                            if (cur.damageTier === 2 && sawFireTier < 0) sawFireTier = 2;
                        } else {
                            if (m1Init) maxMeleeDmgTaken = m1Init.hp;
                            break;
                        }
                    }
                    // 兜底渲染 2 帧确保爆毁后残骸与 HUD 同步完成
                    for (let k = 0; k < 2; k++) {
                        t += 0.03333;
                        window.__SCV_MAP__.stepSimAndRender(0.03333, t, true);
                    }

                    const uiAfterDestroy = window.__SCV_MAP__.getUiHudState();
                    const fogAfterDestroy = window.__SCV_MAP__.getFogStats().emitterCount;
                    const labelDomCount = document.querySelectorAll('[data-unit-id="US_M1A2_01"].ground-mark').length;
                    const wrecksNow = window.__SCV_HORDE__.getWrecksSnapshot();
                    const statsAfterDestroy = window.__SCV_HORDE__.getCombatStats();
                    const w0 = wrecksNow[0] || { x: 0, z: 85 };
                    const navThroughWreck = window.__SCV_HORDE__.checkNavThroughPoint(w0.x - 24, w0.z, w0.x + 24, w0.z, w0.x, w0.z);

                    return {
                        followBefore,
                        followAfterDestroy: uiAfterDestroy.followUnitId,
                        fogBefore,
                        fogAfterDestroy,
                        meleeDmgTaken: Number(maxMeleeDmgTaken.toFixed(3)),
                        smokeTier: sawSmokeTier,
                        fireTier: sawFireTier,
                        labelDomCount,
                        activeWrecksAfterDestroy: statsAfterDestroy.activeWrecks,
                        vehiclesDestroyed: statsAfterDestroy.vehiclesDestroyed,
                        navThroughWreck,
                    };
                }"""
            )
            shot_wreck = take_shot(page, "02-16x9-wreck-charred-smoke.png")

            wreck_expire_and_wipeout = page.evaluate(
                """async () => {
                    let t = performance.now() * 0.001 + 110.0;
                    // 推进 wreckTtlSec(4.0) + 2.0s = 6.0s 验证残骸下沉消失
                    for (let i = 0; i < 125; i++) {
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.05, t, i === 124);
                    }
                    const statsAfterExpire = window.__SCV_HORDE__.getCombatStats();

                    // 全灭待机测试（开启 Live PiP 验证全灭后 selectedUnitId === null 且 PiP 零报错）
                    window.__SCV_MAP__.setPipStaticMode(false);
                    window.__SCV_HORDE__.damageHeroUnit('US_AH64D_01', 999);
                    await window.__SCV_MAP__.removeSelectedVehicle('US_A10C_01');
                    for (let i = 0; i < 5; i++) {
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.05, t, true);
                    }
                    const wipeoutUi = window.__SCV_MAP__.getUiHudState();
                    const wrecksBeforeClearAll = window.__SCV_HORDE__.getCombatStats().activeWrecks;
                    // 回归 2（P1）：全灭后编制为空时调用正式清空全部，必须清空残留残骸与在飞弹池
                    const clearAllRes = window.__SCV_MAP__.clearDeployCategory('all');
                    const afterClearAllStats = window.__SCV_HORDE__.getCombatStats();

                    // 回归 1（P1）：连续 66 次部署并致命伤害（突破 64 结算槽上限），第 65/66 辆车仍须正常受伤爆毁
                    window.__SCV_HORDE__.setWreckTtlSec(18.0);
                    let slotRecycleDestroyed = 0;
                    let slot65HpAfter = -1;
                    let slot66HpAfter = -1;
                    for (let k = 0; k < 66; k++) {
                        const dep = await window.__SCV_MAP__.deployVehicle('US_M1A2', { x: -20 + (k % 5) * 6, z: 92 }, { autoSelect: false, loadRealGlb: false });
                        if (!dep?.ok || !dep.unitId) break;
                        const hpAfter = window.__SCV_HORDE__.damageHeroUnit(dep.unitId, 999);
                        const stillAlive = window.__SCV_HORDE__.getUnitsCombatSnapshot().some(u => u.id === dep.unitId);
                        if (k === 64) slot65HpAfter = hpAfter;
                        if (k === 65) slot66HpAfter = hpAfter;
                        if (!stillAlive && hpAfter === 0) slotRecycleDestroyed++;
                    }
                    window.__SCV_MAP__.clearDeployCategory('all');
                    const after66ClearStats = window.__SCV_HORDE__.getCombatStats();

                    window.__SCV_MAP__.setPipStaticMode(true);
                    await window.__SCV_MAP__.resetDefaultRoster();
                    return {
                        activeWrecksAfterExpire: statsAfterExpire.activeWrecks,
                        wipeoutSelectedUnitId: wipeoutUi.selectedUnitId,
                        wipeoutHeroCount: wipeoutUi.heroCount,
                        wrecksBeforeClearAll,
                        clearAllOk: Boolean(clearAllRes?.ok),
                        wrecksAfterClearAll: afterClearAllStats.activeWrecks,
                        authoritativeWrecksAfterClearAll: afterClearAllStats.authoritativeWrecks,
                        projectilesAfterClearAll: afterClearAllStats.groundProjectilesActive,
                        slotRecycleDestroyed,
                        slot65HpAfter,
                        slot66HpAfter,
                        wrecksAfter66Clear: after66ClearStats.activeWrecks,
                        authoritativeWrecksAfter66Clear: after66ClearStats.authoritativeWrecks,
                    };
                }"""
            )
            wreck_combined = {**wreck_res, **wreck_expire_and_wipeout}
            report["metrics"]["vehicle_destruction_and_wrecks"] = wreck_combined
            rec(
                "维度5: 载具近战围攻损毁(SMOKE->FIRE->DESTROYED)、不挡路残骸、全灭双层清空与66连毁槽位回收",
                wreck_combined["followBefore"] == "US_M1A2_01"
                and wreck_combined["followAfterDestroy"] is None
                and wreck_combined["meleeDmgTaken"] > 0
                and wreck_combined["smokeTier"] == 1
                and wreck_combined["fireTier"] == 2
                and wreck_combined["labelDomCount"] == 0
                and wreck_combined["fogAfterDestroy"] == wreck_combined["fogBefore"] - 1
                and wreck_combined["activeWrecksAfterDestroy"] >= 1
                and wreck_combined["navThroughWreck"]["blockedAtCheck"] is False
                and wreck_combined["navThroughWreck"]["pathFound"] is True
                and wreck_combined["activeWrecksAfterExpire"] == 0
                and wreck_combined["wipeoutSelectedUnitId"] is None
                and wreck_combined["wipeoutHeroCount"] == 0
                and wreck_combined["wrecksBeforeClearAll"] >= 1
                and wreck_combined["clearAllOk"] is True
                and wreck_combined["wrecksAfterClearAll"] == 0
                and wreck_combined["authoritativeWrecksAfterClearAll"] == 0
                and wreck_combined["projectilesAfterClearAll"] == 0
                and wreck_combined["slotRecycleDestroyed"] == 66
                and wreck_combined["slot65HpAfter"] == 0
                and wreck_combined["slot66HpAfter"] == 0
                and wreck_combined["wrecksAfter66Clear"] == 0
                and wreck_combined["authoritativeWrecksAfter66Clear"] == 0
                and shot_wreck["ok"],
                wreck_combined,
            )

            # --- 维度 6：重型履带高速碾压 ---
            crush_res = page.evaluate(
                """async () => {
                    let t = performance.now() * 0.001 + 140.0;
                    window.__SCV_HORDE__.setHeroUnitRoe('US_M1A2_01', 'hold');
                    window.__SCV_HORDE__.setHeroUnitRoe('US_AH64D_01', 'hold');
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 90, focusCenter: { x: 18, z: 85, radiusM: 10 } });
                    window.__SCV_MAP__.resetHeroVehiclePos('US_M1A2_01', -18, 85, 0);
                    await window.__SCV_MAP__.setCameraView(12, 85, 135, 0);
                    // 先同步一次静止位姿，消除瞬移残留
                    window.__SCV_MAP__.stepSimAndRender(0.03333, t, true);
                    const killsBefore = window.__SCV_HORDE__.getCombatStats().killsBySource.crush;
                    const moveAck = window.__SCV_MAP__.issueVehicleMove('US_M1A2_01', 54, 85);
                    for (let i = 0; i < 210; i++) {
                        t += 0.03333;
                        window.__SCV_MAP__.stepSimAndRender(0.03333, t, i === 209);
                    }
                    const statsAfter = window.__SCV_HORDE__.getCombatStats();
                    const m1End = window.__SCV_HORDE__.getUnitsCombatSnapshot().find(u => u.id === 'US_M1A2_01');
                    return {
                        moveFound: Boolean(moveAck?.found),
                        crushKillsDelta: statsAfter.killsBySource.crush - killsBefore,
                        m1EndX: m1End?.x ?? -999,
                        m1Alive: Boolean(m1End),
                    };
                }"""
            )
            report["metrics"]["tracked_crush"] = crush_res
            rec(
                "维度6: 重型履带M1A2高速碾压击杀(crush > 0)且平稳驶过无卡死",
                crush_res["moveFound"] is True
                and crush_res["crushKillsDelta"] > 0
                and crush_res["m1Alive"] is True
                and crush_res["m1EndX"] > 30.0,
                crush_res,
            )

            # --- 维度 6B：精准边界回归（地面弹丸寿命截断 / return ROE 防误击声源警觉 / 桥面补丁零分配采样） ---
            edge_probes = page.evaluate(
                """async () => {
                    const THREE = await import('three');
                    const { TacticalVehicleAndCombatSystem } = await import('/src/程序化地图/场景运行.mjs');
                    const { HORDE_ENTITY_FLAGS, HORDE_STATES, createHordeState, DEFAULT_HORDE_CONFIG } = await import('/src/程序化地图/尸群/尸群契约.mjs');
                    const { createHordeCombat } = await import('/src/程序化地图/尸群/攻防与尸体结算.mjs');
                    const { HybridTerrainSupport } = await import('/src/程序化地图/高度支撑.mjs');
                    const { TriangleSupportTile } = await import('/src/地图验证/精细支撑.mjs');

                    // 1) 构造 1 个真实 TriangleSupportTile 桥面补丁（cx=35, cz=33 -> key "35-33", 中心 x=12.5, z=37.5, y=7.25）
                    const hf = {
                        width: 16, height: 16, minX: -4425, minZ: -4150, maxX: 4575, maxZ: 4850,
                        stepX: 9000 / 15, stepZ: 9000 / 15, minH: -40, maxH: 120,
                        qGrid: new Uint16Array(16 * 16).fill(16384),
                    };
                    const sup = new HybridTerrainSupport(hf);
                    // 构造标准 BAGE 1 三角形支撑页（覆盖整块 125m 格的水平桥面 y=7.25, role=2）
                    const tileBuf = new ArrayBuffer(32 + 44 * 2 + 4 * (65 + 2));
                    const dv = new DataView(tileBuf);
                    dv.setUint32(0, 0x45474142, true);
                    dv.setUint32(4, 1, true);
                    dv.setUint32(8, 2, true);
                    dv.setUint32(12, 8, true);
                    dv.setUint32(16, 2, true);
                    const tileCx = -4425 + 35 * 125 + 62.5;
                    const tileCz = -4150 + 33 * 125 + 62.5;
                    dv.setFloat32(20, tileCx, true);
                    dv.setFloat32(24, tileCz, true);
                    dv.setFloat32(28, 125, true);
                    const writeTri = (idx, ax, ay, az, bx, by, bz, cx, cy, cz, role) => {
                        const off = 32 + idx * 44;
                        dv.setFloat32(off + 0, ax, true); dv.setFloat32(off + 4, ay, true); dv.setFloat32(off + 8, az, true);
                        dv.setFloat32(off + 12, bx, true); dv.setFloat32(off + 16, by, true); dv.setFloat32(off + 20, bz, true);
                        dv.setFloat32(off + 24, cx, true); dv.setFloat32(off + 28, cy, true); dv.setFloat32(off + 32, cz, true);
                        dv.setUint32(off + 36, 0, true);
                        dv.setUint32(off + 40, role, true);
                    };
                    writeTri(0, -60, 7.25, -60, 60, 7.25, -60, 60, 7.25, 60, 2);
                    writeTri(1, -60, 7.25, -60, 60, 7.25, 60, -60, 7.25, 60, 2);
                    const offArr = new Uint32Array(tileBuf, 32 + 88, 65);
                    for (let c = 0; c <= 64; c++) offArr[c] = c <= 36 ? 0 : 2;
                    const refArr = new Uint32Array(tileBuf, 32 + 88 + 65 * 4, 2);
                    refArr[0] = 0; refArr[1] = 1;
                    const patchTile = new TriangleSupportTile(tileBuf);
                    const cid = sup.chunkIdAt(tileCx, tileCz);
                    sup.setPatchTile(cid, patchTile);
                    const expectedBridge = sup.query(tileCx + 8, tileCz + 2, { referenceY: 7.0 });

                    let supQueryCalls = 0;
                    let tileQueryCalls = 0;
                    const origSupQuery = sup.query.bind(sup);
                    const origSupQuerySupport = sup.querySupport.bind(sup);
                    const origTileQuery = patchTile.query.bind(patchTile);
                    sup.query = (...a) => { supQueryCalls++; return origSupQuery(...a); };
                    sup.querySupport = (...a) => { supQueryCalls++; return origSupQuerySupport(...a); };
                    patchTile.query = (...a) => { tileQueryCalls++; return origTileQuery(...a); };

                    const miniScene = new THREE.Scene();
                    const miniCam = new THREE.PerspectiveCamera(45, 1, 1, 1000);
                    const host = document.createElement('div');
                    const sys = new TacticalVehicleAndCombatSystem({
                        scene: miniScene,
                        camera: miniCam,
                        hostElement: host,
                        support: sup,
                        physicsEngine: { isPointBlockedByBuildingOBB: () => false },
                        loader: null,
                        hordeOptions: { enabled: true, fogRevealOverride: true },
                    });
                    sys.fogOfWar.enabled = false;

                    const outSup = { state: '', supported: false, y: 0, height: 0, role: 0, normalY: 0, waterHeight: NaN, waterDepth: 0, isWater: false };
                    const okBridge = sys._sampleSupportZeroAlloc(tileCx + 8, tileCz + 2, 7.0, outSup);
                    const bridgeHeightErr = Math.abs(outSup.y - expectedBridge.height);

                    // 2) 地面弹丸寿命截断回归（剩余寿命仅够飞 5m，dt=0.2s 步进绝不命中 10m 目标，但能命中 3m 目标）
                    const state = createHordeState(DEFAULT_HORDE_CONFIG);
                    state.count = 1;
                    state.aliveCount = 1;
                    state.id[0] = 1;
                    state.x[0] = 10; state.y[0] = 0; state.z[0] = 0;
                    state.hp[0] = 100; state.maxHp[0] = 100; state.scale[0] = 1; state.roleIdx[0] = 0;
                    state.flags[0] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
                    state.state[0] = HORDE_STATES.ROAM;
                    const mockEngine = {
                        getState: () => state,
                        getClusters: () => null,
                        setCombatHooks: () => {},
                        emitSound: () => true,
                    };
                    sys.hordeEngine = mockEngine;
                    sys._hordeEngineKind = 'flow_engine';
                    sys._hordeCombat = createHordeCombat({ engine: mockEngine });
                    let impactCount = 0;
                    sys.handleWeaponImpact = () => { impactCount++; return true; };

                    const p0 = sys._groundProjectiles[0];
                    p0.active = true;
                    p0.x = p0.prevX = 0; p0.y = p0.prevY = 1.0; p0.z = p0.prevZ = 0;
                    p0.vx = 50; p0.vy = 0; p0.vz = 0;
                    p0.age = 0.9; p0.maxLife = 1.0; // 剩余 0.1s -> 最多飞 5m
                    p0.traveledDist = 0; p0.damage = 10; p0.explosionTier = 'none'; p0.visualKind = 'tracer30mm';
                    sys._stepGroundAndHeliWeapons(0.2, 10.0);
                    const hitsBeyondLife = impactCount;
                    const activeAfterBeyond = p0.active;

                    // 3m 目标在 5m 寿命内应命中且回收槽位
                    state.x[0] = 3.0;
                    p0.active = true;
                    p0.x = p0.prevX = 0; p0.y = p0.prevY = 1.0; p0.z = p0.prevZ = 0;
                    p0.vx = 50; p0.vy = 0; p0.vz = 0;
                    p0.age = 0.9; p0.maxLife = 1.0;
                    p0.traveledDist = 0;
                    sys._stepGroundAndHeliWeapons(0.2, 10.2);
                    const hitsWithinLife = impactCount - hitsBeyondLife;
                    const activeAfterWithin = p0.active;

                    // 3) return ROE 回归：50m 处可见目标在 ROAM / INVESTIGATE_SOUND+AGGRO / SEARCH+AGGRO / CHASE(他车) 均 0 发；CHASE(本车) 开火
                    let emittedSoundCount = 0;
                    let soundEvtSameRef = true;
                    let firstSoundRef = null;
                    mockEngine.emitSound = (evt) => {
                        emittedSoundCount++;
                        if (!firstSoundRef) firstSoundRef = evt;
                        else if (evt !== firstSoundRef) soundEvtSameRef = false;
                        return true;
                    };
                    state.x[0] = 50; state.y[0] = 0; state.z[0] = 0;
                    state.flags[0] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
                    state.state[0] = HORDE_STATES.ROAM;
                    state.targetId[0] = 0;
                    const testUnit = {
                        id: 'TEST_M1', combatUnitId: 77, role: 'ground', iconKind: 'mbt',
                        alive: true, destroyed: false, evacuated: false, usesFuelConstraint: false,
                        roe: 'return', _lastDamagedSec: -Infinity,
                        node: { visible: true, position: new THREE.Vector3(0, 0, 0), rotation: { y: 0 } },
                        combatAimPoint: null, _combatAimScratch: { x: 0, y: 0, z: 0 },
                        combatWeapons: [{
                            weaponId: 'm240', minRangeM: 0, maxRangeM: 600, projectileSpeedMps: 520,
                            cooldownSec: 0.1, nextFireSec: 0, damage: 2, splashInnerM: 0, splashOuterM: 0,
                            edgeMultiplier: 0, canBlastThroughWalls: false, explosionTier: 'none',
                            caliberTier: 'light', tracerColor: 'red', visualKind: 'tracer30mm', sourceKind: 'ground',
                        }],
                    };
                    sys.heroUnits = [testUnit];
                    const probeShots = (stCode, extraFlags, tgtId, tNow) => {
                        sys._clearGroundProjectiles();
                        testUnit.combatWeapons[0].nextFireSec = 0;
                        state.state[0] = stCode;
                        state.flags[0] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE | extraFlags;
                        state.targetId[0] = tgtId;
                        sys._stepGroundAndHeliWeapons(0.016, tNow);
                        return sys._groundProjectilesActive;
                    };
                    const shotsRoam = probeShots(HORDE_STATES.ROAM, 0, 0, 20.0);
                    const shotsSoundAggro = probeShots(HORDE_STATES.INVESTIGATE_SOUND, HORDE_ENTITY_FLAGS.AGGRO, 0, 21.0);
                    const shotsSearchAggro = probeShots(HORDE_STATES.SEARCH, HORDE_ENTITY_FLAGS.AGGRO, 0, 22.0);
                    const shotsChaseOther = probeShots(HORDE_STATES.CHASE, HORDE_ENTITY_FLAGS.AGGRO, 99, 23.0);
                    const shotsChaseSelf = probeShots(HORDE_STATES.CHASE, HORDE_ENTITY_FLAGS.AGGRO, 77, 24.0);
                    // 降级模式下受击 0.01s 后，12m 处 INVESTIGATE_SOUND+AGGRO 必须 0 发，12m 处 CHASE 才还击
                    sys._hordeEngineKind = 'fallback_sim';
                    state.x[0] = 12; state.y[0] = 0; state.z[0] = 0;
                    testUnit._lastDamagedSec = 25.0;
                    const fbSoundAfterDmg = probeShots(HORDE_STATES.INVESTIGATE_SOUND, HORDE_ENTITY_FLAGS.AGGRO, 0, 25.01);
                    const fbChaseAfterDmg = probeShots(HORDE_STATES.CHASE, HORDE_ENTITY_FLAGS.AGGRO, 0, 25.02);
                    sys._hordeEngineKind = 'flow_engine';
                    // 再发一次声源确认复用同一个 _hordeSoundScratch
                    sys.triggerHordeSoundEvent(10, 20, 200, 0.8, 'gunfire');

                    // 4) 地面弹丸中途山脊遮挡回归（4m 处高 4m 地形必须拦截 1m 高度飞往 10m 的弹丸，绝不穿山命中 8m 目标）
                    const ridgeHf = {
                        width: 4, height: 4, minX: 0, minZ: -6, maxX: 12, maxZ: 6,
                        stepX: 4, stepZ: 4, minH: 0, maxH: 4,
                        qGrid: new Uint16Array(16).fill(0),
                    };
                    for (let rz = 0; rz < 4; rz++) ridgeHf.qGrid[rz * 4 + 1] = 65534; // x=4m 整列隆起至 4m
                    const ridgeSup = new HybridTerrainSupport(ridgeHf);
                    sys.support = ridgeSup;
                    sys.heroUnits = [];
                    state.x[0] = 8.0; state.y[0] = 0; state.z[0] = 0;
                    state.hp[0] = 10; state.maxHp[0] = 10;
                    state.flags[0] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
                    let ridgeDirectSlot = -99;
                    let ridgeImpactX = -1;
                    sys.handleWeaponImpact = (imp) => {
                        ridgeDirectSlot = imp.directSlot;
                        ridgeImpactX = imp.x;
                        sys._hordeCombat.applyWeaponImpact(imp);
                        return true;
                    };
                    const pr = sys._groundProjectiles[0];
                    pr.active = true;
                    pr.x = pr.prevX = 0; pr.y = pr.prevY = 1.0; pr.z = pr.prevZ = 0;
                    pr.vx = 50; pr.vy = 0; pr.vz = 0;
                    pr.age = 0; pr.maxLife = 1.0;
                    pr.traveledDist = 0; pr.damage = 2; pr.splashInnerM = 0; pr.splashOuterM = 0;
                    pr.edgeMultiplier = 0; pr.canBlastThroughWalls = false; pr.explosionTier = 'none'; pr.visualKind = 'tracer30mm';
                    sys._stepGroundAndHeliWeapons(0.2, 30.0);
                    const ridge4DirectSlot = ridgeDirectSlot;
                    const ridge4ImpactX = ridgeImpactX;
                    const ridgeTargetHpAfter = state.hp[0];
                    const ridgeProjActiveAfter = pr.active;

                    // 5) 终审 3 项微边界回归：
                    // 5A: 撞地截断保持原弹道高度（绝不把直击检测终点抬到地形顶面）：陡坡在 x=4m(高4m)，y=1m 水平弹丸
                    //     必须命中 x=3m 地面目标(y=0)，且绝不误击抬高至 y=2.6m 的悬空目标
                    const cliffTileBuf = new ArrayBuffer(32 + 44 * 4 + 4 * (65 + 4));
                    const cdv = new DataView(cliffTileBuf);
                    cdv.setUint32(0, 0x45474142, true);
                    cdv.setUint32(4, 1, true);
                    cdv.setUint32(8, 4, true);
                    cdv.setUint32(12, 8, true);
                    cdv.setUint32(16, 4, true);
                    const cTileX = 62.5, cTileZ = 62.5;
                    cdv.setFloat32(20, cTileX, true); cdv.setFloat32(24, cTileZ, true); cdv.setFloat32(28, 125, true);
                    const writeCTri = (idx, ax, ay, az, bx, by, bz, cx, cy, cz, role) => {
                        const off = 32 + idx * 44;
                        cdv.setFloat32(off + 0, ax, true); cdv.setFloat32(off + 4, ay, true); cdv.setFloat32(off + 8, az, true);
                        cdv.setFloat32(off + 12, bx, true); cdv.setFloat32(off + 16, by, true); cdv.setFloat32(off + 20, bz, true);
                        cdv.setFloat32(off + 24, cx, true); cdv.setFloat32(off + 28, cy, true); cdv.setFloat32(off + 32, cz, true);
                        cdv.setUint32(off + 36, 0, true); cdv.setUint32(off + 40, role, true);
                    };
                    // 窄高 4m 陡凸起（世界 x ∈ [4.51, 5.03]，即局部 px ∈ [-57.99, -57.47]，z ∈ [0, 10] -> pz ∈ [-62.5, -52.5]，落于 cell 0）
                    writeCTri(0, -57.99, 4.0, -62.5, -57.47, 4.0, -62.5, -57.47, 4.0, -52.5, 4);
                    writeCTri(1, -57.99, 4.0, -62.5, -57.47, 4.0, -52.5, -57.99, 4.0, -52.5, 4);
                    // 同格水面 role=5 位于 y=5.5（供 5C 非有限 referenceY 校验）
                    writeCTri(2, -57.99, 5.5, -62.5, -57.47, 5.5, -62.5, -57.47, 5.5, -52.5, 5);
                    writeCTri(3, -57.99, 5.5, -62.5, -57.47, 5.5, -52.5, -57.99, 5.5, -52.5, 5);
                    const cOff = new Uint32Array(cliffTileBuf, 32 + 44 * 4, 65);
                    cOff[0] = 0;
                    for (let c = 1; c <= 64; c++) cOff[c] = 4;
                    const cRef = new Uint32Array(cliffTileBuf, 32 + 44 * 4 + 65 * 4, 4);
                    cRef[0] = 0; cRef[1] = 1; cRef[2] = 2; cRef[3] = 3;
                    const cliffTile = new TriangleSupportTile(cliffTileBuf);
                    const flatHf = {
                        width: 16, height: 16, minX: 0, minZ: 0, maxX: 125, maxZ: 125,
                        stepX: 125 / 15, stepZ: 125 / 15, minH: 0, maxH: 10,
                        qGrid: new Uint16Array(16 * 16).fill(0),
                    };
                    const cliffSup = new HybridTerrainSupport(flatHf);
                    cliffSup.setPatchTile('00-00', cliffTile);
                    sys.support = cliffSup;

                    // 5A-1: 目标在 x=3m, y=0（陡凸起前，应命中）
                    state.x[0] = 3.0; state.y[0] = 0.0; state.z[0] = 5.0;
                    state.hp[0] = 10; state.maxHp[0] = 10;
                    state.flags[0] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
                    pr.active = true; pr.x = pr.prevX = 0; pr.y = pr.prevY = 1.0; pr.z = pr.prevZ = 5.0;
                    pr.vx = 540; pr.vy = 0; pr.vz = 0; pr.age = 0; pr.maxLife = 1.0; pr.damage = 5;
                    sys._stepGroundAndHeliWeapons(0.1, 31.0); // 54m 长帧弹段
                    const cliffFrontGroundHp = state.hp[0];

                    // 5A-2: 目标在 x=3m, y=2.6（高于 y=1m 弹道，绝不可因撞地抬高而误击）
                    state.x[0] = 3.0; state.y[0] = 2.6; state.z[0] = 5.0;
                    state.hp[0] = 10; state.maxHp[0] = 10;
                    state.flags[0] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
                    pr.active = true; pr.x = pr.prevX = 0; pr.y = pr.prevY = 1.0; pr.z = pr.prevZ = 5.0;
                    pr.vx = 540; pr.vy = 0; pr.vz = 0; pr.age = 0; pr.maxLife = 1.0; pr.damage = 5;
                    sys._stepGroundAndHeliWeapons(0.1, 31.2);
                    const cliffFrontHighHp = state.hp[0];

                    // 5B: 54m 长帧弹段必须被 x∈[4.51,5.03] 的 0.52m 窄 4m 凸起拦截，后方 x=8m 目标不掉血
                    state.x[0] = 8.0; state.y[0] = 0.0; state.z[0] = 5.0;
                    state.hp[0] = 10; state.maxHp[0] = 10;
                    state.flags[0] = HORDE_ENTITY_FLAGS.ALIVE | HORDE_ENTITY_FLAGS.ACTIVE;
                    pr.active = true; pr.x = pr.prevX = 0; pr.y = pr.prevY = 1.0; pr.z = pr.prevZ = 5.0;
                    pr.vx = 540; pr.vy = 0; pr.vz = 0; pr.age = 0; pr.maxLife = 1.0; pr.damage = 5;
                    sys._stepGroundAndHeliWeapons(0.1, 31.4);
                    const narrowBumpBehindHp = state.hp[0];
                    const narrowBumpImpactX = ridgeImpactX;

                    // 5C: 非有限 referenceY (NaN / Infinity) 与 HybridTerrainSupport.query 一致
                    const qNaN = cliffSup.query(4.75, 5.0, { referenceY: NaN });
                    const qInf = cliffSup.query(4.75, 5.0, { referenceY: Infinity });
                    const qUndef = cliffSup.query(4.75, 5.0, {});
                    const zNaN = {}; cliffSup.queryZeroAlloc(4.75, 5.0, NaN, zNaN);
                    const zInf = {}; cliffSup.queryZeroAlloc(4.75, 5.0, Infinity, zInf);
                    const zUndef = {}; cliffSup.queryZeroAlloc(4.75, 5.0, undefined, zUndef);
                    const nonFiniteRefMatch = (
                        Math.abs(zNaN.height - qNaN.height) < 1e-5
                        && Math.abs(zNaN.waterDepth - qNaN.waterDepth) < 1e-5
                        && Math.abs(zInf.height - qInf.height) < 1e-5
                        && Math.abs(zInf.waterDepth - qInf.waterDepth) < 1e-5
                        && Math.abs(zUndef.height - qUndef.height) < 1e-5
                        && Math.abs(zUndef.waterDepth - qUndef.waterDepth) < 1e-5
                    );

                    sys.dispose();
                    return {
                        okBridge,
                        bridgeHeightErr,
                        supQueryCalls,
                        tileQueryCalls,
                        hitsBeyondLife,
                        activeAfterBeyond,
                        hitsWithinLife,
                        activeAfterWithin,
                        shotsRoam,
                        shotsSoundAggro,
                        shotsSearchAggro,
                        shotsChaseOther,
                        shotsChaseSelf,
                        fbSoundAfterDmg,
                        fbChaseAfterDmg,
                        emittedSoundCount,
                        soundEvtSameRef,
                        ridgeDirectSlot: ridge4DirectSlot,
                        ridgeImpactX: ridge4ImpactX,
                        ridgeTargetHpAfter,
                        ridgeProjActiveAfter,
                        cliffFrontGroundHp,
                        cliffFrontHighHp,
                        narrowBumpBehindHp,
                        narrowBumpImpactX,
                        nonFiniteRefMatch,
                    };
                }"""
            )
            report["metrics"]["qa_edge_probes"] = edge_probes
            rec(
                "维度6B: 弹丸寿命/原道截断/54m窄凸起遮挡、流场/降级return ROE自卫、queryZeroAlloc零分配与非有限refY一致",
                edge_probes["okBridge"] is True
                and edge_probes["bridgeHeightErr"] < 1e-4
                and edge_probes["supQueryCalls"] == 0
                and edge_probes["tileQueryCalls"] == 0
                and edge_probes["hitsBeyondLife"] == 0
                and edge_probes["activeAfterBeyond"] is False
                and edge_probes["hitsWithinLife"] == 1
                and edge_probes["activeAfterWithin"] is False
                and edge_probes["shotsRoam"] == 0
                and edge_probes["shotsSoundAggro"] == 0
                and edge_probes["shotsSearchAggro"] == 0
                and edge_probes["shotsChaseOther"] == 0
                and edge_probes["shotsChaseSelf"] >= 1
                and edge_probes["fbSoundAfterDmg"] == 0
                and edge_probes["fbChaseAfterDmg"] >= 1
                and edge_probes["emittedSoundCount"] >= 2
                and edge_probes["soundEvtSameRef"] is True
                and edge_probes["ridgeDirectSlot"] == -1
                and 0.0 < edge_probes["ridgeImpactX"] <= 4.0
                and edge_probes["ridgeTargetHpAfter"] == 10
                and edge_probes["ridgeProjActiveAfter"] is False
                and edge_probes["cliffFrontGroundHp"] == 5
                and edge_probes["cliffFrontHighHp"] == 10
                and edge_probes["narrowBumpBehindHp"] == 10
                and 4.50 <= edge_probes["narrowBumpImpactX"] <= 5.04
                and edge_probes["nonFiniteRefMatch"] is True,
                edge_probes,
            )

            # --- 维度 7：2 轮部署→爆毁→残骸回收零泄漏 + 1000 只 16:9 & 21:9 双画幅性能与截图 ---
            leak_res = page.evaluate(
                """async () => {
                    let t = performance.now() * 0.001 + 170.0;
                    window.__SCV_HORDE__.setWreckTtlSec(2.0);
                    // 清空前序维度残留尸群并暂离盘旋固定翼（排除盘旋视野引发的环境流式块±4波动），执行 1 轮预热稳态后测 2 轮精确零泄漏
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 0 });
                    await window.__SCV_MAP__.resetDefaultRoster();
                    await window.__SCV_MAP__.removeSelectedVehicle('US_A10C_01');
                    window.__SCV_HORDE__.setHeroUnitRoe('US_M1A2_01', 'hold');
                    window.__SCV_HORDE__.setHeroUnitRoe('US_AH64D_01', 'hold');
                    const runCycle = async (slug, xPos) => {
                        const dep = await window.__SCV_MAP__.deployVehicle(slug, { x: xPos, z: 108 }, { autoSelect: false });
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.05, t, true);
                        window.__SCV_HORDE__.damageHeroUnit(dep.unitId, 999);
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.05, t, true);
                        const wrecksPeak = window.__SCV_HORDE__.getCombatStats().activeWrecks;
                        for (let i = 0; i < 65; i++) {
                            t += 0.05;
                            window.__SCV_MAP__.stepSimAndRender(0.05, t, i === 64);
                        }
                        const wrecksAfter = window.__SCV_HORDE__.getCombatStats().activeWrecks;
                        const memRound = window.__SCV_MAP__.getTransitionAndMemoryMetrics();
                        return {
                            slug,
                            deployedId: dep.unitId,
                            wrecksPeak,
                            wrecksAfter,
                            geoEnd: memRound.geometriesCount,
                            texEnd: memRound.texturesCount,
                        };
                    };
                    await runCycle('US_M1A2', -24);
                    const memBefore = window.__SCV_MAP__.getTransitionAndMemoryMetrics();

                    const roundSummaries = [];
                    for (let r = 0; r < 2; r++) {
                        const res = await runCycle('US_M1A2', -12 + r * 14);
                        roundSummaries.push({ round: r + 1, ...res });
                    }
                    const memAfter = window.__SCV_MAP__.getTransitionAndMemoryMetrics();
                    const liveM1Intact = window.__SCV_HORDE__.getUnitsCombatSnapshot().some(u => u.id === 'US_M1A2_01' && u.hp > 0);
                    window.__SCV_HORDE__.setWreckTtlSec(18.0);
                    await window.__SCV_MAP__.resetDefaultRoster();
                    return {
                        geoBefore: memBefore.geometriesCount,
                        geoAfter: memAfter.geometriesCount,
                        geoDelta: memAfter.geometriesCount - memBefore.geometriesCount,
                        geoRound1To2Delta: roundSummaries[1].geoEnd - roundSummaries[0].geoEnd,
                        texBefore: memBefore.texturesCount,
                        texAfter: memAfter.texturesCount,
                        texDelta: memAfter.texturesCount - memBefore.texturesCount,
                        texRound1To2Delta: roundSummaries[1].texEnd - roundSummaries[0].texEnd,
                        liveM1Intact,
                        rounds: roundSummaries,
                    };
                }"""
            )
            report["metrics"]["zero_leak_recycle"] = leak_res
            rec(
                "维度7A: 2轮部署->爆毁->残骸回收零GPU资源泄漏(geometries/textures净增为0)",
                leak_res["geoDelta"] == 0
                and leak_res["texDelta"] == 0
                and leak_res["geoRound1To2Delta"] == 0
                and leak_res["texRound1To2Delta"] == 0
                and leak_res["liveM1Intact"] is True
                and all(r["wrecksPeak"] >= 1 and r["wrecksAfter"] == 0 for r in leak_res["rounds"]),
                leak_res,
            )

            # 1000 只实战性能（16:9 & 21:9）
            perf_dual = {}
            for aspect_key, vw, exp_wh, shot_name in (
                ("16:9", 1600, [1208, 680], "03-16x9-1000-combat.png"),
                ("21:9", 1700, [1588, 680], "04-21x9-1000-combat.png"),
            ):
                page.set_viewport_size({"width": vw, "height": 900})
                page.evaluate(
                    """async (asp) => {
                        window.__SCV_MAP__.setAspectProfile(asp);
                        await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 1000, focusCenter: { x: 0, z: 85, radiusM: 58 } });
                        window.__SCV_HORDE__.setHeroUnitRoe('US_M1A2_01', 'free');
                        window.__SCV_HORDE__.setHeroUnitRoe('US_AH64D_01', 'free');
                        window.__SCV_MAP__.resetHeroVehiclePos('US_M1A2_01', -38, 85, 0);
                        window.__SCV_MAP__.resetHeroVehiclePos('US_AH64D_01', -55, 102, 26);
                        await window.__SCV_MAP__.setCameraView(0, 85, 145, 0);
                        window.__SCV_MAP__.setManualLoop(false);
                    }""",
                    aspect_key,
                )
                page.wait_for_timeout(260)
                samples = page.evaluate(
                    """() => new Promise(resolve => {
                        const frameDts = [];
                        const simMs = [];
                        const syncMs = [];
                        let last = performance.now();
                        let frames = 0;
                        function tick(now) {
                            const dt = now - last;
                            last = now;
                            if (frames > 4) {
                                frameDts.push(dt);
                                const s = window.__SCV_HORDE__.getSnapshot();
                                simMs.push(s.lastSimMs || 0);
                                syncMs.push(s.lastSyncMs || 0);
                            }
                            frames++;
                            if (frameDts.length >= 60) {
                                const cv = document.querySelector('#canvas-host > canvas');
                                resolve({
                                    canvasAttr: cv ? [cv.width, cv.height] : null,
                                    frameDts,
                                    simMs,
                                    syncMs,
                                    horde: window.__SCV_HORDE__.getSnapshot(),
                                    combat: window.__SCV_HORDE__.getCombatStats(),
                                    vfx: window.__SCV_MAP__.getVfxStats(),
                                });
                                return;
                            }
                            requestAnimationFrame(tick);
                        }
                        requestAnimationFrame(tick);
                    })"""
                )
                page.evaluate("() => window.__SCV_MAP__.setManualLoop(true)")
                shot_health = take_shot(page, shot_name)
                avg_dt = sum(samples["frameDts"]) / max(1, len(samples["frameDts"]))
                avg_fps = 1000.0 / avg_dt if avg_dt > 0 else 0.0
                p95_cpu = _percentile([a + b for a, b in zip(samples["simMs"], samples["syncMs"])], 0.95)
                perf_dual[aspect_key] = {
                    "canvasAttr": samples["canvasAttr"],
                    "expectedAttr": exp_wh,
                    "avg_fps": round(avg_fps, 2),
                    "p95_frame_ms": round(_percentile(samples["frameDts"], 0.95), 2),
                    "p95_sim_plus_sync_ms": round(p95_cpu, 3),
                    "totalKills": samples["combat"]["totalKills"],
                    "poolDrawCalls": samples["vfx"]["poolDrawCalls"],
                    "conservationOk": samples["horde"]["conservationOk"],
                    "screenshot_ok": shot_health["ok"],
                }

            report["metrics"]["dual_aspect_performance"] = perf_dual
            ok_dual = all(
                row["canvasAttr"] == row["expectedAttr"]
                and row["conservationOk"] is True
                and row["poolDrawCalls"] <= 6
                and row["screenshot_ok"] is True
                and (True if webgl_info["isSoftware"] else row["avg_fps"] >= 35.0)
                for row in perf_dual.values()
            )
            rec("维度7B: 1000只尸群16:9(1208×680)+21:9(1588×680)双画幅实战性能与截图非黑体检", ok_dual, perf_dual)

            # --- 维度 8A：100_mixed_combat 往返隔离 ---
            mixed_iso = page.evaluate(
                """async () => {
                    window.__SCV_MAP__.setAspectProfile('16:9');
                    await window.__SCV_MAP__.setCameraView(0, 85, 135, 0);
                    let t = performance.now() * 0.001 + 220.0;
                    // 制造 1 个残骸并确保尸群活跃
                    const dep = await window.__SCV_MAP__.deployVehicle('US_M1A2', { x: -16, z: 105 }, { autoSelect: false });
                    window.__SCV_HORDE__.damageHeroUnit(dep.unitId, 999);
                    window.__SCV_MAP__.stepSimAndRender(0.03333, t, true);
                    const wrecksBefore = window.__SCV_HORDE__.getWrecksSnapshot();

                    window.__SCV_MAP__.setLoadMode('100_mixed_combat');
                    window.__SCV_MAP__.stepSimAndRender(0.03333, t + 0.05, true);
                    const p = window.__SCV_DC_PROBE__;
                    window.__SCV_HORDE__.resetRenderDrawCounter();
                    p.calls = 0; p.capturing = true;
                    window.__SCV_MAP__.stepSimAndRender(0.0001, t + 0.06, true);
                    p.capturing = false;
                    const callsWith1000 = p.calls;
                    const mixedHordeDraws = window.__SCV_HORDE__.getRenderDrawCounter();
                    const mixedSnap = window.__SCV_HORDE__.getSnapshot();
                    const mixedCombat = window.__SCV_HORDE__.getCombatStats();
                    const mixedWrecks = window.__SCV_HORDE__.getWrecksSnapshot();

                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 0 });
                    p.calls = 0; p.capturing = true;
                    window.__SCV_MAP__.stepSimAndRender(0.0001, t + 0.07, true);
                    p.capturing = false;
                    const callsWith0 = p.calls;

                    // 切回 g01_vehicles 确认恢复
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 200, focusCenter: { x: 0, z: 85, radiusM: 30 } });
                    window.__SCV_MAP__.setLoadMode('g01_vehicles');
                    window.__SCV_MAP__.stepSimAndRender(0.03333, t + 0.12, true);
                    const backSnap = window.__SCV_HORDE__.getSnapshot();
                    const backWrecks = window.__SCV_HORDE__.getWrecksSnapshot();
                    return {
                        wrecksBeforeCount: wrecksBefore.length,
                        mixedActive: mixedSnap.active,
                        mixedHordeDraws,
                        mixedWebglDcDelta: callsWith1000 - callsWith0,
                        mixedGroundProjectiles: mixedCombat.groundProjectilesActive,
                        mixedWrecksHidden: mixedWrecks.every(w => w.visible === false),
                        backActive: backSnap.active,
                        backWrecksVisible: backWrecks.length > 0 && backWrecks.every(w => w.visible === true),
                    };
                }"""
            )

            rec("主实战页面全程零 pageerror 与零 console.error", len(page_errors) == 0 and len(console_errors) == 0, {
                "page_errors": page_errors,
                "console_errors": console_errors,
            })
            ctx.close()

            # --- 维度 8B：air-lab / editor / fastboot 三隔离模式 ---
            iso_results = {}
            for mode_name, path_q, wait_fp in (
                ("air-lab", "/play?mode=air-lab&aspect=16:9", True),
                ("editor", "/play?mode=editor&aspect=16:9", True),
                ("fastboot", "/play?fastboot=1&aspect=16:9", False),
            ):
                ctx_iso = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
                ctx_iso.add_init_script(INIT_WEBGL_PROBE_JS)
                p_iso = ctx_iso.new_page()
                iso_page_errs: list[str] = []
                iso_console_errs: list[str] = []
                zom_reqs: list[str] = []
                _attach_error_collectors(p_iso, iso_page_errs, iso_console_errs)
                p_iso.on("request", lambda req: zom_reqs.append(req.url) if "/zombies-v1/" in req.url else None)
                p_iso.goto(f"{base_url}{path_q}", wait_until="domcontentloaded", timeout=45000)
                _wait_ready(p_iso, wait_horde=False, wait_full_precision=wait_fp)
                p_iso.evaluate("() => { window.__SCV_MAP__.setManualLoop(true); window.__SCV_HORDE__?.resetRenderDrawCounter?.(); }")
                dc_iso = _measure_single_frame_dc(p_iso, 0.0001)
                horde_draws = p_iso.evaluate("() => window.__SCV_HORDE__?.getRenderDrawCounter?.() ?? 0")
                combat_iso = p_iso.evaluate("() => window.__SCV_HORDE__?.getCombatStats?.() || null")
                snap_iso = p_iso.evaluate("() => window.__SCV_HORDE__?.getSnapshot?.() || null")
                iso_results[mode_name] = {
                    "webgl_calls": dc_iso["calls"],
                    "horde_draws": horde_draws,
                    "zom_requests": len(zom_reqs),
                    "active": snap_iso["active"] if snap_iso else None,
                    "est_dc": snap_iso["estimatedTotalDrawCalls"] if snap_iso else None,
                    "totalKills": combat_iso["totalKills"] if combat_iso else 0,
                    "activeWrecks": combat_iso["activeWrecks"] if combat_iso else 0,
                    "groundProjectilesActive": combat_iso["groundProjectilesActive"] if combat_iso else 0,
                    "page_errors": iso_page_errs,
                    "console_errors": iso_console_errs,
                }
                ctx_iso.close()

            all_iso = {"100_mixed_combat": mixed_iso, **iso_results}
            report["metrics"]["four_mode_isolation"] = all_iso
            ok_iso = (
                mixed_iso["wrecksBeforeCount"] >= 1
                and mixed_iso["mixedActive"] is False
                and mixed_iso["mixedHordeDraws"] == 0
                and mixed_iso["mixedWebglDcDelta"] == 0
                and mixed_iso["mixedGroundProjectiles"] == 0
                and mixed_iso["mixedWrecksHidden"] is True
                and mixed_iso["backActive"] is True
                and mixed_iso["backWrecksVisible"] is True
                and all(
                    v["webgl_calls"] > 0
                    and v["horde_draws"] == 0
                    and v["zom_requests"] == 0
                    and v["active"] is False
                    and v["est_dc"] == 0
                    and v["totalKills"] == 0
                    and v["activeWrecks"] == 0
                    and v["groundProjectilesActive"] == 0
                    and len(v["page_errors"]) == 0
                    and len(v["console_errors"]) == 0
                    for v in iso_results.values()
                )
            )
            rec("维度8: 四模式严格隔离(air-lab/100_mixed_combat往返/editor/fastboot全零尸群与攻防开销)", ok_iso, all_iso)

            # --- 维度 8C：流场模块加载失败自动降级至 fallback_sim 且攻防与尸体回收可用 ---
            ctx_fb = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
            p_fb = ctx_fb.new_page()
            fb_page_errs: list[str] = []
            fb_console_errs: list[str] = []
            _attach_error_collectors(p_fb, fb_page_errs, fb_console_errs)
            p_fb.route(
                re.compile(r".*(流场与行为引擎|%E6%B5%81%E5%9C%BA%E4%B8%8E%E8%A1%8C%E4%B8%BA%E5%BC%95%E6%93%8E)\.mjs.*"),
                lambda route: route.abort(),
            )
            p_fb.goto(f"{base_url}/play?aspect=16:9", wait_until="domcontentloaded", timeout=45000)
            _wait_ready(p_fb, wait_horde=True, wait_full_precision=True)
            fb_res = p_fb.evaluate(
                """async () => {
                    window.__SCV_MAP__.setManualLoop(true);
                    window.__SCV_MAP__.setPipStaticMode(true);
                    window.__SCV_HORDE__.setHeroUnitRoe('US_M1A2_01', 'hold');
                    window.__SCV_HORDE__.setHeroUnitRoe('US_AH64D_01', 'hold');
                    const initSnap = window.__SCV_HORDE__.getSnapshot();
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 60, focusCenter: { x: 0, z: 85, radiusM: 18 } });
                    window.__SCV_HORDE__.setCorpsePolicy({ maxCorpses: 24, ttlSec: 1.5 });
                    window.__SCV_HORDE__.triggerDebugImpact({
                        x: 0, z: 85, damage: 150, splashInnerM: 18, splashOuterM: 32, edgeMultiplier: 0.8,
                        canBlastThroughWalls: true, sourceKind: 'fixed_wing', tier: 'heavy',
                    });
                    let t = performance.now() * 0.001 + 30.0;
                    for (let i = 0; i < 6; i++) {
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.05, t, i === 5);
                    }
                    const afterHit = window.__SCV_HORDE__.getCombatStats();
                    for (let i = 0; i < 50; i++) {
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.05, t, i === 49);
                    }
                    const afterTtl = window.__SCV_HORDE__.getCombatStats();

                    // 降级模式双向近战伤害校验：24 只尸群贴近 M1A2 围攻 6s，M1A2 必须真实掉血
                    window.__SCV_MAP__.resetHeroVehiclePos('US_M1A2_01', 0, 85, 0);
                    await window.__SCV_HORDE__.spawnPreset({ preset: 'airbase_default', count: 24, focusCenter: { x: 0, z: 85, radiusM: 8 } });
                    const m1BeforeMelee = window.__SCV_HORDE__.getUnitsCombatSnapshot().find(u => u.id === 'US_M1A2_01')?.hp ?? -1;
                    for (let i = 0; i < 120; i++) {
                        t += 0.05;
                        window.__SCV_MAP__.stepSimAndRender(0.05, t, i === 119);
                    }
                    const m1SnapAfterMelee = window.__SCV_HORDE__.getUnitsCombatSnapshot().find(u => u.id === 'US_M1A2_01');
                    const m1AfterMelee = m1SnapAfterMelee ? m1SnapAfterMelee.hp : 0;

                    // 降级引擎连续 8 个同优先级声源零对象分配复用校验
                    const storedRefs = new Set();
                    for (let k = 0; k < 8; k++) {
                        const s = window.__SCV_HORDE__.triggerSoundEvent(k * 2, 85, 220, 0.8, 'explosion');
                        if (s) storedRefs.add(s);
                    }
                    return {
                        engineKind: initSnap.engineKind,
                        aliveAfterInit: initSnap.aliveCount,
                        killsAfterHit: afterHit.totalKills,
                        corpsesAfterHit: afterHit.activeCorpses,
                        corpsesAfterTtl: afterTtl.activeCorpses,
                        corpsesRecycledByTtl: afterTtl.corpsesRecycledByTtl,
                        m1BeforeMelee,
                        m1AfterMelee,
                        distinctStoredSoundObjects: storedRefs.size,
                    };
                }"""
            )
            ctx_fb.close()
            fb_has_typeerror = any("TypeError" in e or "setCombatHooks" in e for e in fb_console_errs)
            fb_res["page_errors"] = fb_page_errs
            fb_res["has_typeerror"] = fb_has_typeerror
            report["metrics"]["fallback_engine_degradation"] = fb_res
            rec(
                "维度8C: 流场模块加载失败自动降级fallback_sim(零TypeError/双向近战掉血/尸体TTL/声源零分配)",
                fb_res["engineKind"] == "fallback_sim"
                and fb_res["aliveAfterInit"] > 0
                and fb_res["killsAfterHit"] > 0
                and fb_res["corpsesAfterHit"] > 0
                and fb_res["corpsesAfterTtl"] == 0
                and fb_res["corpsesRecycledByTtl"] > 0
                and fb_res["m1BeforeMelee"] > 0
                and fb_res["m1AfterMelee"] < fb_res["m1BeforeMelee"]
                and fb_res["distinctStoredSoundObjects"] == 1
                and len(fb_page_errs) == 0
                and fb_has_typeerror is False,
                fb_res,
            )

        finally:
            browser.close()

    report["finished_at"] = time.time()
    report["passed"] = True
    (screenshot_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="SCAV-38 实战全武器攻防、残骸防死锁与 680p 双画幅验收脚本")
    parser.add_argument("--static", action="store_true", help="仅运行静态语法、挂载审计与 Node 规则全量回归")
    parser.add_argument("--base-url", default="", help="复用已启动的服务地址；留空则自动起随机端口 0")
    parser.add_argument("--assets-source", default="auto", choices=("auto", "local", "public"), help="临时服务资产来源")
    parser.add_argument("--channel", default="msedge", choices=("msedge", "chrome"), help="Playwright 浏览器通道")
    parser.add_argument("--angle", default="auto", choices=("auto", "d3d11", "swiftshader"), help="ANGLE WebGL 后端")
    parser.add_argument("--screenshot-dir", default=str(DEFAULT_SCREENSHOT_DIR), help="关键帧截图与报告输出目录")
    parser.add_argument("--headed", action="store_true", help="有头窗口模式运行")
    args = parser.parse_args(argv)

    static_res = run_static_checks()
    if args.static:
        print(json.dumps(static_res, ensure_ascii=False, indent=2))
        return 0

    screenshot_dir = Path(args.screenshot_dir).resolve()
    if args.base_url:
        base_url = args.base_url.rstrip("/")
        report = run_browser_verification(
            base_url=base_url,
            screenshot_dir=screenshot_dir,
            channel=args.channel,
            angle=args.angle,
            headed=args.headed,
        )
    else:
        with start_ephemeral_server(assets_source=args.assets_source) as (base_url, eff_assets):
            print(json.dumps({"ephemeral_server": base_url, "effective_assets": eff_assets}, ensure_ascii=False), flush=True)
            report = run_browser_verification(
                base_url=base_url,
                screenshot_dir=screenshot_dir,
                channel=args.channel,
                angle=args.angle,
                headed=args.headed,
            )

    print(
        json.dumps(
            {
                "passed": report["passed"],
                "checks_passed": len(report["checks"]),
                "webgl": report.get("webgl"),
                "metrics": report.get("metrics"),
                "screenshots": report.get("screenshots"),
                "screenshot_health": report.get("screenshot_health"),
                "report_path": str(screenshot_dir / "report.json"),
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
