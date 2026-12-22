"""通过 8800 主服务复测外围休眠、变焦、浮球实际可见性和 F8 控件。仅内存截图。"""
import argparse
from io import BytesIO

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright


def verify(browser):
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto("http://127.0.0.1:8800/play?noboot=1&fastboot=1", wait_until="domcontentloaded")
    page.wait_for_function("window.__SCV_MAP__?.isCoreReady() && !window.__SCV_MAP__.isBootCurtainVisible()", timeout=60000)
    page.evaluate("() => { const m = window.__SCV_MAP__; m.setAspectProfile('16:9'); m.setManualLoop(true); }")

    def frame(x, z, span, yaw=0, now=4):
        return page.evaluate("""async ([x,z,span,yaw,now]) => {
            const m = window.__SCV_MAP__;
            await m.setCameraView(x,z,span,yaw);
            m.stepSimAndRender(0,now,true);
            return m.getOutskirtsState();
        }""", [x, z, span, yaw, now])

    assert frame(75, 350, 7400)["autoSleeping"]
    assert frame(75, 350, 7400, 0.785)["activeDrawCalls"] == 3
    for span in (65, 300, 800, 1200, 1400, 1450, 2650, 6500, 9000):
        frame(-4500, -380, span)
    assert frame(75, 350, 140)["activeDrawCalls"] == 0

    # 西侧未探索草地在画面 x≈180 处截止。雾色要一直覆盖到包框，不能露出黄绿地表。
    frame(-4500, 0, 480, now=6)
    edge = Image.open(BytesIO(page.screenshot(clip={"x": 186, "y": 300, "width": 16, "height": 100}))).convert("RGB")
    _, green, blue = ImageStat.Stat(edge).mean
    assert green < blue, "西缘未探索区域泄出地表色"

    # 斜看西北角，关闭浮球单独检查底面的暗珠、钴蓝反光和稀疏白芯。固定时间可回放。
    page.evaluate("window.__SCV_MAP__.setOutskirtsConfig({palette:'cobalt',activeRatio:0.11,floatingBeads:false})")
    def ridge(now):
        assert frame(-4500, -4500, 2900, -.65, now)["activeDrawCalls"] == 2
        clip = {"x": 0, "y": 100, "width": 472, "height": 212}
        return Image.open(BytesIO(page.screenshot(clip=clip))).convert("RGB")

    slope = ridge(6)
    red, _, blue = slope.split()
    cobalt = sum(ImageChops.subtract(blue, red).histogram()[46:])
    cores = sum(red.histogram()[156:])
    assert 1500 < cobalt < 35000 and 10 < cores < 2000, f"亮簇分布异常 {cobalt=} {cores=}"
    moved = ImageChops.difference(blue, ridge(12).getchannel("B"))
    assert sum(moved.histogram()[24:]) > 2500, "调速开启后山脊亮簇没有移动"
    replay = ImageChops.difference(blue, ridge(6).getchannel("B"))
    assert sum(replay.histogram()[9:]) < 100, "斜角同帧回放漂移"
    print(f"西北角底面蓝色像素 {cobalt}，亮芯像素 {cores}，同帧回放通过")

    # 同一动画时刻，截取南缘实际外露的区域，避开牌组、命令栏和 3D 战区。
    frame(0, 4900, 1350)
    def south(floating):
        calls = page.evaluate("""on => {
            const m = window.__SCV_MAP__;
            m.setOutskirtsConfig({floatingBeads:on,activeRatio:0.34});
            m.stepSimAndRender(0,4,true);
            return m.getOutskirtsState().activeDrawCalls;
        }""", floating)
        assert calls == (3 if floating else 2)
        return Image.open(BytesIO(page.screenshot(clip={"x": 310, "y": 580, "width": 590, "height": 135}))).convert("L")

    base = south(False)
    diff = ImageChops.difference(base, south(True))
    changed = sum(diff.histogram()[9:])
    assert changed > 100, f"南缘浮球未显现，差异仅 {changed} 像素"
    assert sum(ImageChops.difference(base, south(False)).histogram()[9:]) < 100, "固定时刻基准画面不稳定"
    print(f"南缘同帧 A/C 亮度差超过 8 的像素数 {changed} / {diff.width * diff.height}")

    page.evaluate("window.__SCV_MAP__.setOutskirtsConfig({activeRatio:0.11})")
    frame(75, 350, 140)
    page.keyboard.press("F8")
    page.locator('[data-tab-id="render-perf"]').click()
    page.locator('[data-action-id="perf-aspect-219"]').click()
    assert page.evaluate("window.__SCV_MAP__.getCameraState().w") == 1280
    page.locator('[data-toggle-id="outskirts-floating-beads"]').click()
    page.locator('[data-action-id="outskirts-wake-demo"]').click()
    assert frame(75, 350, 140, now=5)["wakeDemoPending"]
    page.keyboard.press("F8")
    for index, (x, z, yaw) in enumerate([(-4500, -4300, .76), (4700, -4300, -.89),
                                         (4700, 5000, -.69), (-4600, 5000, 1.08)]):
        state = frame(x, z, 1500, yaw, 6 + index)
        assert state["wakeDemoActive"] and state["activeDrawCalls"] == 3, state
    assert not frame(0, 0, 140, now=12.5)["wakeDemoActive"]
    assert page.evaluate("window.__SCV_MAP__.getRuntimeFrameErrors().count") == 0
    assert not errors, errors
    print("通过双画幅、四角、逐帧休眠、变焦及 F8 演示回归")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--channel", choices=["msedge", "chrome"], default="msedge")
    args = parser.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel=args.channel, headless=True, args=["--enable-webgl"])
        try:
            verify(browser)
        finally:
            browser.close()
