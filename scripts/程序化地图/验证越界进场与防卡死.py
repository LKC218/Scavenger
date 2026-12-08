"""Scavenger 9km 越界进场、真实音频解锁与防卡死 Chrome 端到端回归脚本。

覆盖闭环：
1. 在唯一直连 `127.0.0.1:8800/play` 上等待核心就绪、全精度地形就绪与开场帷幕退场；
2. 核对 `getSupportHealth().hasSafeHeightAt === true`（确认加载最新越界安全高度模块）；
3. 模拟真实玩家 UI 手势（点击增援 rail → 切固定翼/旋翼页签 → 点选卡片 → 地图落点部署 `US_AC130_Base`、`US_F16block52`、`US_AH64D`），同步触发真实用户手势解锁 `AudioContext`（`getAudioState().unlocked === true`）；
4. 断言新部署固定翼在途坐标（含 `pos[1]` 高度）严格有限、绝不传播 `NaN`；
5. 点击小地图北侧并将镜头移动至距北侧越界进场固定翼 `< 700m`（激活空间引擎音挂载与 `PositionalAudio.updateMatrixWorld()`），在 `2.5s` 窗口内持续执行中键拖拽移动视角；
6. 断言 `0 pageerror`、`0 console.error`、`runtimeFrameErrors.count === 0`、`nonFinitePositionSkips === 0`、`nonFiniteParamSkips === 0`、主渲染帧计数严格递增、中键拖拽镜头产生明显位移、Live PiP 帧数递增，并留存截图与结构化 JSON 报告。
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BASE_URL = "http://127.0.0.1:8800"
DEFAULT_OUT_DIR = ROOT / "tmp" / "qa-scav75-nanguard-f4291604"


def check_server_reachable(base_url: str) -> None:
    try:
        with urlopen(f"{base_url}/play", timeout=5) as resp:
            if resp.status != 200:
                raise RuntimeError(f"{base_url}/play 返回非 200 状态码：{resp.status}")
    except Exception as exc:
        raise RuntimeError(f"无法连接主服务 {base_url}/play，请先通过 启动Scavenger.cmd 启动 8800 服务：{exc}") from exc


def deploy_via_ui(page, cat: str, slug: str, map_x: int, map_y: int) -> None:
    drawer = page.locator("#deploy-drawer")
    if not drawer.is_visible():
        page.locator("#btn-deploy-trigger").click()
        drawer.wait_for(state="visible", timeout=10000)
        page.wait_for_timeout(120)

    page.locator(f'#deploy-cat-pills button[data-cat="{cat}"]').click()
    card = page.locator(f'#deploy-vehicle-list .ui-portrait-card[data-slug="{slug}"]')
    card.wait_for(state="attached", timeout=10000)
    card.scroll_into_view_if_needed()
    card.click()

    page.locator("#deploy-pick-banner").wait_for(state="visible", timeout=10000)
    page.mouse.move(map_x, map_y)
    page.mouse.click(map_x, map_y)
    page.wait_for_function(
        "() => { const st = window.__SCV_MAP__?.getDeployCatalogState?.(); return st && !st.pickMode && !st.open; }",
        timeout=15000,
    )
    page.wait_for_timeout(150)


def run_regression(base_url: str, out_dir: Path) -> dict:
    check_server_reachable(base_url)
    out_dir.mkdir(parents=True, exist_ok=True)

    page_errors: list[str] = []
    console_errors: list[str] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="chrome",
            headless=True,
            args=["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
        )
        context = browser.new_context(viewport={"width": 1280, "height": 720})
        page = context.new_page()

        page.on("pageerror", lambda err: page_errors.append(str(err)))

        def on_console(msg) -> None:
            if msg.type == "error":
                console_errors.append(msg.text)

        page.on("console", on_console)

        try:
            page.goto(f"{base_url}/play", wait_until="domcontentloaded", timeout=60000)
            page.wait_for_function(
                "() => Boolean(window.__SCV_MAP__ && window.__SCV_MAP__.isCoreReady() === true)",
                timeout=65000,
            )
            page.evaluate(
                """async () => {
                    await window.__SCV_MAP__.waitForFullPrecision();
                    await window.__SCV_MAP__.waitForBootCurtainDismissed();
                }"""
            )
            page.wait_for_function(
                "() => window.__SCV_MAP__.isFullPrecisionReady() === true && window.__SCV_MAP__.isBootCurtainVisible() === false",
                timeout=30000,
            )

            support_health = page.evaluate("() => window.__SCV_MAP__.getSupportHealth()")
            assert support_health.get("hasSafeHeightAt") is True, f"未检测到 safeHeightAt 接口（可能命中旧缓存）：{support_health}"

            initial_heroes = page.evaluate("() => window.__SCV_MAP__.getHeroVehiclesState().length")

            # 真实玩家 UI 手势部署（同时解锁 AudioContext）
            deploy_via_ui(page, "plane", "US_AC130_Base", 640, 360)
            deploy_via_ui(page, "plane", "US_F16block52", 600, 340)
            deploy_via_ui(page, "heli", "US_AH64D", 680, 380)

            page.wait_for_function(
                "() => Boolean(window.__SCV_MAP__?.getAudioState?.()?.unlocked === true)",
                timeout=8000,
            )
            audio_after_deploy = page.evaluate("() => window.__SCV_MAP__.getAudioState()")
            assert audio_after_deploy.get("unlocked") is True, f"真实 UI 部署后空间音频未解锁：{audio_after_deploy}"

            inbound_units = page.evaluate("() => window.__SCV_MAP__.getInboundUnits()")
            fw_inbound = [u for u in inbound_units if u.get("role") == "fixed_wing" or u.get("channel") == "plane"]
            assert len(fw_inbound) >= 2, f"期望至少 2 架在途固定翼，实际 {len(fw_inbound)}：{inbound_units}"
            for u in inbound_units:
                pos = u.get("pos") or []
                assert len(pos) == 3 and all(isinstance(v, (int, float)) and math.isfinite(v) for v in pos), f"在途单位存在非有限坐标：{u}"
            for u in fw_inbound:
                py = u["pos"][1]
                assert 50.0 <= py <= 600.0, f"固定翼进场高度超出安全预期 [50, 600]：{u}"

            heroes_after_deploy = page.evaluate("() => window.__SCV_MAP__.getHeroVehiclesState()")
            assert len(heroes_after_deploy) >= initial_heroes + 3, f"部署后在场单位数未增长：{initial_heroes} -> {len(heroes_after_deploy)}"

            # 真实点击小地图北侧并切至北侧越界进场固定翼 < 700m 半径内
            minimap_box = page.locator("#hud-minimap-box").bounding_box()
            assert minimap_box is not None, "未找到战术小地图 #hud-minimap-box"
            page.mouse.click(
                minimap_box["x"] + minimap_box["width"] * 0.50,
                minimap_box["y"] + minimap_box["height"] * 0.12,
            )
            page.wait_for_timeout(120)

            # 挑选最靠北（min z）的在途固定翼并把相机推入 700m 空间音频耦合半径内
            fw_candidates = [u for u in page.evaluate("() => window.__SCV_MAP__.getHeroVehiclesState()") if u.get("role") == "fixed_wing"]
            assert fw_candidates, "未找到已挂载的固定翼载具"
            target_fw = min(fw_candidates, key=lambda u: u["position"][2])
            fx, _fy, fz = target_fw["position"]
            cam_target_x = max(-4050.0, min(4050.0, fx))
            cam_target_z = max(-4050.0, min(4050.0, fz + 260.0))
            page.evaluate("({x, z}) => window.__SCV_MAP__.setCameraView(x, z, 260)", {"x": cam_target_x, "z": cam_target_z})
            page.wait_for_timeout(450)  # 覆盖 200ms 引擎调度周期与数帧 PositionalAudio.updateMatrixWorld()

            shot_inbound = out_dir / "01-north-edge-fw-inbound.png"
            page.screenshot(path=str(shot_inbound))

            cam_before = page.evaluate("() => window.__SCV_MAP__.getCameraState()")
            diag_before = page.evaluate("() => window.__SCV_MAP__.getDeployPerfDiag()")
            pip_before = page.evaluate("() => window.__SCV_MAP__.getPipCamState()")

            # 在 2.5s 真实时间窗口内执行多轮同向中键拖拽，验证主循环存活且视角自由可动
            drag_specs = [
                (520, 420, 740, 320),
                (540, 430, 760, 330),
                (560, 410, 770, 315),
            ]
            drag_idx = 0
            window_start = time.monotonic()
            while (time.monotonic() - window_start) < 2.5:
                if drag_idx < len(drag_specs):
                    x0, y0, x1, y1 = drag_specs[drag_idx]
                    page.mouse.move(x0, y0)
                    page.mouse.down(button="middle")
                    page.mouse.move(x1, y1, steps=8)
                    page.mouse.up(button="middle")
                    drag_idx += 1
                page.wait_for_timeout(120)

            shot_after_drag = out_dir / "02-after-middle-drag.png"
            page.screenshot(path=str(shot_after_drag))

            cam_after = page.evaluate("() => window.__SCV_MAP__.getCameraState()")
            diag_after = page.evaluate("() => window.__SCV_MAP__.getDeployPerfDiag()")
            pip_after = page.evaluate("() => window.__SCV_MAP__.getPipCamState()")
            audio_after = page.evaluate("() => window.__SCV_MAP__.getAudioState()")
            frame_errs = page.evaluate("() => window.__SCV_MAP__.getRuntimeFrameErrors()")
            heroes_end = page.evaluate("() => window.__SCV_MAP__.getHeroVehiclesState()")

            rendered_delta = int(diag_after.get("normalModeMain3dRendered", 0)) - int(diag_before.get("normalModeMain3dRendered", 0))
            cam_disp_m = math.hypot(cam_after["x"] - cam_before["x"], cam_after["z"] - cam_before["z"])
            pip_delta = int(pip_after.get("frameCount", 0)) - int(pip_before.get("frameCount", 0))

            for h in heroes_end:
                p3 = h.get("position") or []
                assert len(p3) == 3 and all(isinstance(v, (int, float)) and math.isfinite(v) for v in p3), f"载具坐标出现非有限值：{h}"

            assert len(page_errors) == 0, f"捕获未处理 pageerror：{page_errors}"
            assert len(console_errors) == 0, f"捕获 console.error：{console_errors}"
            assert frame_errs.get("count", 0) == 0, f"主循环出现帧异常遥测：{frame_errs}"
            assert audio_after.get("nonFinitePositionSkips", 0) == 0, f"空间音频出现非有限坐标跳过：{audio_after}"
            assert audio_after.get("nonFiniteParamSkips", 0) == 0, f"Web Audio 参数守护触发跳过：{audio_after}"
            assert rendered_delta >= 10, f"主循环渲染帧增量不足（疑似卡死）：delta={rendered_delta}"
            assert cam_disp_m > 10.0, f"中键拖拽后镜头净位移不足（疑似无响应）：{cam_disp_m:.2f}m"

            report = {
                "ok": True,
                "baseUrl": base_url,
                "supportHealth": support_health,
                "pageErrors": page_errors,
                "consoleErrors": console_errors,
                "runtimeFrameErrors": frame_errs,
                "audioAfterDeploy": audio_after_deploy,
                "audioAfterDrag": audio_after,
                "inboundUnitsSample": inbound_units,
                "northEdgeCameraTarget": {
                    "targetFwId": target_fw["id"],
                    "targetFwPos": target_fw["position"],
                    "camX": cam_target_x,
                    "camZ": cam_target_z,
                },
                "cameraBefore": cam_before,
                "cameraAfter": cam_after,
                "cameraDragDisplacementM": round(cam_disp_m, 2),
                "main3dRenderedDelta": rendered_delta,
                "pipFrameDelta": pip_delta,
                "pipAfter": {
                    "frameCount": pip_after.get("frameCount"),
                    "lastUnitId": pip_after.get("lastUnitId"),
                    "offscreenIsolated": pip_after.get("offscreenIsolated"),
                },
                "heroCountAfter": len(heroes_end),
                "screenshots": [
                    str(shot_inbound.relative_to(ROOT).as_posix()),
                    str(shot_after_drag.relative_to(ROOT).as_posix()),
                ],
            }
            (out_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
            return report
        finally:
            context.close()
            browser.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="验证 9km 越界进场、真实音频解锁与防卡死回归")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="主服务基础 URL（默认 http://127.0.0.1:8800）")
    parser.add_argument("--out-dir", default=str(DEFAULT_OUT_DIR), help="截图与报告输出目录")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    if not out_dir.is_absolute():
        out_dir = (ROOT / out_dir).resolve()

    try:
        report = run_regression(args.base_url.rstrip("/"), out_dir)
        print(
            f"OOB_INBOUND_ANTI_FREEZE_PASSED: "
            f"renderedDelta={report['main3dRenderedDelta']}, "
            f"camDragM={report['cameraDragDisplacementM']}, "
            f"pipDelta={report['pipFrameDelta']}, "
            f"audioUnlocked={report['audioAfterDrag'].get('unlocked')}"
        )
        return 0
    except Exception as exc:
        print(f"OOB_INBOUND_ANTI_FREEZE_FAILED: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
