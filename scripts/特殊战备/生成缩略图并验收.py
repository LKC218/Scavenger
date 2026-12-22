"""为特殊战备生成 240x360 WebP 缩略图，并在 8800 主服务上执行 /armory 与 /ui-spec 实机验收。"""
from __future__ import annotations

import pathlib
import subprocess
import sys
import time
import urllib.request
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT_PORTRAIT = ROOT / "public/assets/special-units/portraits/SP_ZHONGYA_04_FLAME.webp"
TMP_SHOTS = ROOT / "tmp/特殊战备喷火机器人入库-V001-abf6f78e/shots"
BASE_URL = "http://127.0.0.1:8800"


_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def server_alive() -> bool:
    try:
        with _NO_PROXY_OPENER.open(f"{BASE_URL}/healthz", timeout=2) as r:
            return r.status == 200
    except Exception:
        return False


def ensure_server() -> bool:
    if server_alive():
        return False
    subprocess.run(
        [sys.executable, "-X", "utf8", "-B", str(ROOT / "scripts/启动主服务.py"), "start"],
        cwd=str(ROOT),
        check=True,
        timeout=30,
    )
    for _ in range(40):
        if server_alive():
            return True
        time.sleep(0.25)
    raise RuntimeError("8800 主服务启动超时")


def main() -> None:
    TMP_SHOTS.mkdir(parents=True, exist_ok=True)
    OUT_PORTRAIT.parent.mkdir(parents=True, exist_ok=True)
    started_here = ensure_server()
    errors: list[str] = []

    try:
        with sync_playwright() as p:
            browser = None
            for ch in ("chrome", "msedge"):
                try:
                    browser = p.chromium.launch(channel=ch, headless=True, args=["--enable-webgl", "--ignore-gpu-blocklist"])
                    break
                except Exception:
                    continue
            if browser is None:
                browser = p.chromium.launch(headless=True, args=["--enable-webgl", "--ignore-gpu-blocklist"])

            page = browser.new_page(viewport={"width": 1280, "height": 720})
            page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
            page.on("console", lambda msg: errors.append(f"console.error: {msg.text}") if msg.type == "error" else None)

            # 1. 打开特殊战备展台
            page.goto(f"{BASE_URL}/armory?unit=SP_ZHONGYA_04_FLAME", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_function("() => window.__SCV_APP__ && window.__SCV_APP__.ready", timeout=30000)
            page.wait_for_function(
                "() => document.getElementById('armory-loading')?.hidden === true && document.getElementById('armory-stage-title')?.textContent?.includes('ZHONGYA-04')",
                timeout=30000,
            )
            page.wait_for_timeout(800)

            # 临时隐藏非 3D 画布浮层，截取干净无穿帮的 2:3 机器人特写缩略图
            page.evaluate("""() => {
                document.querySelectorAll('#armory-canvas-wrap > :not(#armory-3d-canvas)').forEach(el => {
                    el.dataset._prevVis = el.style.visibility || '';
                    el.style.visibility = 'hidden';
                });
            }""")
            page.wait_for_timeout(120)
            canvas_shot = TMP_SHOTS / "canvas-raw.png"
            page.locator("#armory-3d-canvas").screenshot(path=str(canvas_shot))
            page.evaluate("""() => {
                document.querySelectorAll('#armory-canvas-wrap > :not(#armory-3d-canvas)').forEach(el => {
                    el.style.visibility = el.dataset._prevVis || '';
                    delete el.dataset._prevVis;
                });
            }""")
            im = Image.open(canvas_shot).convert("RGBA")
            w, h = im.size
            crop_h = int(h * 0.50)
            crop_w = int(crop_h * 2 / 3)
            cx = int(w * 0.305)
            cy = int(h * 0.37)
            x0 = max(0, min(w - crop_w, cx - crop_w // 2))
            y0 = max(0, min(h - crop_h, cy - crop_h // 2))
            portrait = im.crop((x0, y0, x0 + crop_w, y0 + crop_h)).resize((240, 360), Image.Resampling.LANCZOS)
            portrait.save(OUT_PORTRAIT, format="WEBP", quality=88)
            print(f"[缩略图] 已生成 {OUT_PORTRAIT.relative_to(ROOT)} ({OUT_PORTRAIT.stat().st_size} bytes)")

            # 重新加载页面确保缩略图无 404 且完整渲染
            errors.clear()
            page.reload(wait_until="domcontentloaded", timeout=30000)
            page.wait_for_function("() => window.__SCV_APP__ && window.__SCV_APP__.ready", timeout=30000)
            page.wait_for_function(
                "() => document.getElementById('armory-loading')?.hidden === true && document.getElementById('armory-stage-title')?.textContent?.includes('ZHONGYA-04')",
                timeout=30000,
            )
            page.wait_for_timeout(600)

            # 2. 机库夜光全屏截图（默认方案 A 隔离护卫生化涂装）
            page.screenshot(path=str(TMP_SHOTS / "01-armory-bio-night.png"))

            # 2b. 侧视轮廓截图（检查肩侧三叶生化标与斜切双色）
            side_btn = page.locator('[data-cam-view="side"]')
            if side_btn.count() > 0:
                side_btn.first.click()
                page.wait_for_timeout(500)
                page.screenshot(path=str(TMP_SHOTS / "01b-armory-bio-side.png"))
            hero_btn = page.locator('[data-cam-view="hero"]')
            if hero_btn.count() > 0:
                hero_btn.first.click()
                page.wait_for_timeout(400)

            # 2c. 沙盘日光截图（检查白天户外军绿灰+赭黄发色）
            light_btn = page.locator("#armory-lighting-toggle")
            if light_btn.count() > 0:
                light_btn.click()
                page.wait_for_timeout(450)
                page.screenshot(path=str(TMP_SHOTS / "01c-armory-bio-day.png"))
                light_btn.click()
                page.wait_for_timeout(350)

            # 2d. 测试涂装切换按钮（隔离护卫 -> 原版白甲 -> 隔离护卫）
            livery_btn = page.locator("#armory-livery-toggle")
            assert livery_btn.is_visible(), "特殊战备应展示涂装切换按钮"
            livery_mode_init = page.evaluate("() => window.__SCV_APP__.getArmoryState().stage.liveryMode")
            assert livery_mode_init == "airlift_bio_escort", f"默认应为隔离护卫生化涂装，实得: {livery_mode_init}"
            livery_btn.click()
            page.wait_for_timeout(350)
            livery_mode_orig = page.evaluate("() => window.__SCV_APP__.getArmoryState().stage.liveryMode")
            assert livery_mode_orig == "original", f"点击后应切为原版白甲，实得: {livery_mode_orig}"
            page.screenshot(path=str(TMP_SHOTS / "01d-armory-original-compare.png"))
            livery_btn.click()
            page.wait_for_timeout(350)

            # 3. 切动态演示（四足巡逻 + 喷火）并截图
            demo_btn = page.locator("#armory-demo-toggle")
            if demo_btn.count() > 0:
                demo_btn.click()
                page.wait_for_timeout(900)
                page.screenshot(path=str(TMP_SHOTS / "02-armory-demo-flame.png"))

            # 4. 展开左侧目录，点击「特殊战备」分类并截图
            open_btn = page.locator("#armory-catalog-open")
            if open_btn.is_visible():
                open_btn.click()
                page.wait_for_timeout(400)
            page.locator('#armory-cat-seg button[data-cat="special"]').click()
            page.wait_for_timeout(500)
            special_cards = page.locator('#armory-list .armory-grid-card[data-slug="SP_ZHONGYA_04_FLAME"]').count()
            toggle_disabled = page.locator("#armory-toggle-roster").is_disabled()
            state = page.evaluate("() => window.__SCV_APP__.getArmoryState()")
            print(f"[验收] special_cards={special_cards}, toggle_disabled={toggle_disabled}, armoryState={state}")
            page.screenshot(path=str(TMP_SHOTS / "03-armory-special-catalog.png"))

            # 5. 访问 /ui-spec 验证特殊战备通道色与四足剪影
            page.goto(f"{BASE_URL}/ui-spec", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(800)
            has_special_token = page.evaluate("() => document.body.innerText.includes('特殊战备通道') && document.body.innerText.includes('特种无人战备')")
            print(f"[验收] ui-spec 同源展示={has_special_token}")

            assert special_cards == 1, f"特殊战备目录未显示 SP_ZHONGYA_04_FLAME: {special_cards}"
            assert toggle_disabled is True, "仅武器库展示单位应禁用加入编队按钮"
            assert has_special_token is True, "/ui-spec 未展示特殊战备通道或剪影"
            assert not errors, f"页面出现错误: {errors}"

            browser.close()
    finally:
        if started_here:
            subprocess.run(
                [sys.executable, "-X", "utf8", "-B", str(ROOT / "scripts/启动主服务.py"), "stop"],
                cwd=str(ROOT),
                check=False,
                timeout=15,
            )


if __name__ == "__main__":
    main()
