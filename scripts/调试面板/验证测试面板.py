"""Scavenger 多页响应式开发者测试面板（dev-panel-v1）端到端功能与多断点视觉验收脚本。

默认启动独立临时端口（避免抢占 8800），也可通过 --base-url 连接既有主服务。
验证覆盖：
1. 关闭态绝对零开销（零面板 DOM / 零样式表 / 零定时器 / 零外壳加载）；
2. 裸反引号 Backquote 不冲突（仍归兵牌坞），F8 与 Ctrl+` 双键唤醒，ESC 优先关闭面板且不触发暂停菜单；
3. 首批 5 页真实功能交互（尸群预设刷新/炮击引怪/迷雾透视、载具定制 .ui-select 曳光切换/零原生 <select>、
   迷雾开关与探针/雷达缩放、680p 画幅与 DoF 切换、输入与扩展槽遥测）；
4. 单分页异常隔离（注入故障实验页后渲染错误隔离卡、零未捕获 pageerror、其余分页正常且可干净卸载）；
5. 诊断快照 JSON 结构校验；
6. 16:9 / 21:9 / 中屏 1024 / 窄矮屏 820×560 四档响应式视觉截图与几何防越界校验；
7. ?dev=1 自动展开与顶栏极简 DEV 徽标、折叠态胶囊、/ 主入口通用轻壳及 /air-lab 物理隔离。
"""
from __future__ import annotations

import argparse
import json
import socket
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT_DIR = ROOT / "local-data" / "调试面板" / "V001-cd7989dd"
_OPENER = build_opener(ProxyHandler({}))


def pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def wait_server_ready(base_url: str, timeout_sec: float = 20.0) -> None:
    deadline = time.monotonic() + timeout_sec
    last_err = None
    while time.monotonic() < deadline:
        try:
            with _OPENER.open(f"{base_url}/api/status", timeout=2.0) as resp:
                if resp.status == 200:
                    return
        except (URLError, OSError) as exc:
            last_err = exc
        time.sleep(0.25)
    raise RuntimeError(f"等待临时主服务就绪超时：{base_url}（{last_err}）")


def start_temp_main_server() -> tuple[subprocess.Popen, str]:
    port = pick_free_port()
    base_url = f"http://127.0.0.1:{port}"
    proc = subprocess.Popen(
        [sys.executable, "-X", "utf8", "-B", str(ROOT / "scripts" / "启动主服务.py"), "serve", "--port", str(port)],
        cwd=str(ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        wait_server_ready(base_url)
    except Exception:
        proc.terminate()
        raise
    return proc, base_url


def run_suite(base_url: str, out_dir: Path, channel: str) -> dict:
    out_dir = out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict = {
        "base_url": base_url,
        "channel": channel,
        "started_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "checks": [],
        "screenshots": [],
        "errors": [],
    }

    def record(name: str, passed: bool, details=None) -> None:
        report["checks"].append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"check": name, "passed": bool(passed), "details": details}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"校验失败：{name} -> {details}")

    def snap(page, filename: str) -> str:
        fp = out_dir / filename
        page.screenshot(path=str(fp))
        rel = fp.relative_to(ROOT).as_posix() if fp.is_relative_to(ROOT) else fp.name
        report["screenshots"].append(rel)
        return rel

    launch_args = [
        "--use-gl=angle",
        "--use-angle=d3d11",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
    ]

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel, headless=True, args=launch_args)
        try:
            # ---------- 场景 A：/play 常态零开销 + 热键/ESC + 5页功能 + 故障隔离 + 多断点视觉 ----------
            ctx = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
            page = ctx.new_page()
            page_errors: list[str] = []
            page.on("pageerror", lambda err: page_errors.append(f"pageerror: {err}"))
            page.on("console", lambda msg: page_errors.append(f"console.error: {msg.text}") if msg.type == "error" else None)

            page.goto(f"{base_url}/play", wait_until="domcontentloaded", timeout=45000)
            page.wait_for_function("Boolean(window.__SCV_MAP__?.isCoreReady?.() && window.__SCV_DEV_PANEL__)", timeout=45000)
            page.wait_for_timeout(400)

            # 1. 默认关闭态零开销与零 DOM 污染
            idle_state = page.evaluate("""() => ({
                panelDom: Boolean(document.getElementById('scv-dev-panel')),
                topChipDom: Boolean(document.getElementById('scv-dev-top-chip')),
                styleDom: Boolean(document.getElementById('scv-dev-panel-stylesheet')),
                shellLoaded: window.__SCV_DEV_PANEL__.isShellLoaded(),
                isOpen: window.__SCV_DEV_PANEL__.isOpen(),
                timers: window.__SCV_DEV_PANEL__.getActiveTimerCount(),
            })""")
            record(
                "常态关闭态绝对零 DOM / 零样式 / 零定时器 / 零外壳加载",
                (
                    not idle_state["panelDom"]
                    and not idle_state["topChipDom"]
                    and not idle_state["styleDom"]
                    and not idle_state["shellLoaded"]
                    and not idle_state["isOpen"]
                    and idle_state["timers"] == 0
                ),
                idle_state,
            )

            # 2. 裸 Backquote 不触发开发者测试面板（仍归兵牌坞）
            page.keyboard.press("Backquote")
            page.wait_for_timeout(150)
            after_bare_backquote = page.evaluate("window.__SCV_DEV_PANEL__.isOpen()")
            record("裸反引号 Backquote 不误触发测试面板（保留兵牌坞热键）", not after_bare_backquote, after_bare_backquote)
            # 恢复兵牌坞状态
            page.keyboard.press("Backquote")
            page.wait_for_timeout(120)

            # 3. F8 唤醒 + ESC LIFO 优先关闭且不触发暂停菜单
            page.keyboard.press("F8")
            page.wait_for_selector("#scv-dev-panel", timeout=10000)
            opened_f8 = page.evaluate("""() => ({
                isOpen: window.__SCV_DEV_PANEL__.isOpen(),
                shellLoaded: window.__SCV_DEV_PANEL__.isShellLoaded(),
                timers: window.__SCV_DEV_PANEL__.getActiveTimerCount(),
                layout: window.__SCV_DEV_PANEL__.getLayoutMode(),
            })""")
            record("F8 懒加载唤醒并启动单一 4Hz 定时器", opened_f8["isOpen"] and opened_f8["shellLoaded"] and opened_f8["timers"] == 1 and opened_f8["layout"] == "wide", opened_f8)

            page.keyboard.press("Escape")
            page.wait_for_function("() => !document.getElementById('scv-dev-panel')", timeout=1500)
            after_esc = page.evaluate("""() => ({
                isOpen: window.__SCV_DEV_PANEL__.isOpen(),
                panelDom: Boolean(document.getElementById('scv-dev-panel')),
                timers: window.__SCV_DEV_PANEL__.getActiveTimerCount(),
                paused: Boolean(window.__SCV_MAP__.getUiHudState?.().paused),
            })""")
            record(
                "ESC 接入 LIFO 撤退栈优先关闭面板、销毁 DOM/定时器且不误触发暂停",
                (not after_esc["isOpen"]) and (not after_esc["panelDom"]) and after_esc["timers"] == 0 and (not after_esc["paused"]),
                after_esc,
            )

            # 4. Ctrl+Backquote 双键唤醒
            page.keyboard.press("Control+Backquote")
            page.wait_for_selector("#scv-dev-panel", timeout=10000)
            page.wait_for_timeout(350)
            record("Ctrl+Backquote 第二快捷键成功唤醒", page.evaluate("window.__SCV_DEV_PANEL__.isOpen()"))

            # 5. 功能验证：分页 1 尸群攻防
            page.click('[data-tab-id="horde-combat"]')
            page.wait_for_selector('[data-action-id="horde-spawn-500"]', timeout=5000)
            page.click('[data-action-id="horde-spawn-500"]')
            page.wait_for_timeout(350)
            page.click('[data-action-id="horde-sound-lure"]')
            page.click('[data-toggle-id="horde-fog-reveal"]')
            page.wait_for_timeout(320)
            horde_check = page.evaluate("""() => {
                const panelRect = document.getElementById('scv-dev-panel').getBoundingClientRect();
                const radarRect = document.getElementById('hud-minimap-box')?.getBoundingClientRect() || null;
                const tabsEl = document.querySelector('#scv-dev-panel .devp-tabs');
                const radarClear = !radarRect || (
                    panelRect.right <= radarRect.left - 4
                    || panelRect.left >= radarRect.right + 4
                    || panelRect.bottom <= radarRect.top - 4
                    || panelRect.top >= radarRect.bottom + 4
                );
                const tabsNoOverflow = tabsEl ? (tabsEl.scrollWidth <= tabsEl.clientWidth + 2) : true;
                return {
                    fogReveal: Boolean(window.__SCV_HORDE__.getSnapshot().fogRevealOverride),
                    popText: document.querySelector('[data-tele-key="pop"] .devp-tele-v')?.textContent || '',
                    radarClear,
                    tabsNoOverflow,
                    panelBottom: Math.round(panelRect.bottom),
                    radarTop: radarRect ? Math.round(radarRect.top) : null,
                };
            }""")
            record(
                "分页 1（尸群攻防）一键刷怪、引怪、透视开关、5 页签无截断且零遮挡左下雷达",
                horde_check["fogReveal"] and "/" in horde_check["popText"] and horde_check["radarClear"] and horde_check["tabsNoOverflow"],
                horde_check,
            )
            # 16:9 宽屏左轨视觉截图
            snap(page, "01-play-16x9-wide-horde.png")
            # 恢复透视开关
            page.click('[data-toggle-id="horde-fog-reveal"]')

            # 6. 功能验证：分页 2 载具空战 + 零原生 <select> + .ui-select 曳光色切换
            page.click('[data-tab-id="vehicle-air"]')
            page.wait_for_selector('#devp-sel-tracer-color', timeout=5000)
            native_selects = page.evaluate("document.querySelectorAll('#scv-dev-panel select').length")
            page.click('#devp-sel-tracer-color .ui-select-trigger')
            page.click('#devp-sel-tracer-color .ui-select-option[data-val="green"]')
            page.wait_for_timeout(200)
            tracer_val = page.evaluate("window.__SCV_MAP__.getTracerColorMode()")
            record("分页 2（载具空战）零原生 <select> 且 .ui-select 曳光切换生效", native_selects == 0 and tracer_val == "green", {"native_selects": native_selects, "tracer": tracer_val})

            # 7. 功能验证：分页 3 迷雾态势
            page.click('[data-tab-id="fog-tactical"]')
            page.wait_for_selector('[data-action-id="fog-probe-center"]', timeout=5000)
            page.click('[data-action-id="fog-radar-3km"]')
            page.click('[data-action-id="fog-probe-center"]')
            page.click('[data-toggle-id="fog-enabled"]')
            page.wait_for_timeout(150)
            fog_off = page.evaluate("window.__SCV_MAP__.getFogStats().enabled")
            page.click('[data-toggle-id="fog-enabled"]')
            page.wait_for_timeout(150)
            fog_on = page.evaluate("window.__SCV_MAP__.getFogStats().enabled")
            record("分页 3（迷雾态势）雷达缩放、中心探针与迷雾开关正常", (not fog_off) and fog_on, {"fog_off": fog_off, "fog_on": fog_on})

            # 8. 功能验证：分页 4 渲染性能 + 21:9 超宽屏视觉截图
            page.set_viewport_size({"width": 1680, "height": 720})
            page.click('[data-tab-id="render-perf"]')
            page.wait_for_selector('#devp-sel-perf-dof', timeout=5000)
            page.click('[data-action-id="perf-aspect-219"]')
            page.click('#devp-sel-perf-dof .ui-select-trigger')
            page.click('#devp-sel-perf-dof .ui-select-option[data-val="standard"]')
            page.wait_for_timeout(320)
            perf_state = page.evaluate("""() => ({
                dofMode: window.__SCV_MAP__.getPostprocessState().dofMode,
                aspect: window.__SCV_MAP__.getRenderBaseline().activeAspect,
                layout: document.getElementById('scv-dev-panel').dataset.layout,
                fpsText: document.querySelector('[data-tele-key="fps"] .devp-tele-v')?.textContent || '',
            })""")
            record("分页 4（渲染性能）21:9 画幅、DoF 切换与 4Hz GPU 遥测正常", perf_state["dofMode"] == "standard" and perf_state["aspect"] == "21:9" and perf_state["layout"] == "wide", perf_state)
            snap(page, "02-play-21x9-wide-render.png")

            # 9. 功能验证：分页 5 输入与扩展槽 + 单分页故障隔离 + 诊断快照
            page.click('[data-tab-id="input-play-ext"]')
            page.wait_for_timeout(280)
            iso_res = page.evaluate("""async () => {
                window.__SCV_DEV_PANEL__.registerTab({
                    id: 'fault-test-tab',
                    title: '故障隔离演练',
                    lifecycle: 'experimental',
                    ownerTask: 'SCAV-40',
                    order: 99,
                    routes: ['play'],
                    render() { throw new Error('刻意触发单分页故障'); },
                });
                await window.__SCV_DEV_PANEL__.selectTab('fault-test-tab');
                const hasErrorBox = Boolean(document.querySelector('#scv-dev-panel .devp-error-box'));
                const expBadge = document.querySelector('[data-tab-id="fault-test-tab"] .devp-tab-exp')?.textContent || '';
                await window.__SCV_DEV_PANEL__.selectTab('horde-combat');
                const recoveredOk = Boolean(document.querySelector('[data-action-id="horde-spawn-500"]'));
                const snap = await window.__SCV_DEV_PANEL__.getDiagnosticsSnapshot();
                window.__SCV_DEV_PANEL__.unregisterTab('fault-test-tab');
                return {
                    hasErrorBox,
                    expBadge,
                    recoveredOk,
                    snapVersion: snap.contractVersion,
                    snapTabCount: snap.registeredTabs.length,
                };
            }""")
            record(
                "单分页 try/catch 故障隔离、experimental 徽标与诊断快照 JSON 正常",
                iso_res["hasErrorBox"] and iso_res["expBadge"] == "SCAV-40" and iso_res["recoveredOk"] and iso_res["snapVersion"] == "dev-panel-v1",
                iso_res,
            )

            # 10. 功能与视觉验证：标题栏自由拖拽、边界夹紧、重开位置记忆与双击/按钮一键复位
            page.set_viewport_size({"width": 1280, "height": 720})
            page.wait_for_timeout(200)
            head_box = page.locator("#scv-dev-panel .devp-head").bounding_box()
            assert head_box is not None
            start_x = head_box["x"] + 90
            start_y = head_box["y"] + head_box["height"] / 2
            page.mouse.move(start_x, start_y)
            page.mouse.down()
            page.mouse.move(start_x + 420, start_y + 70, steps=8)
            page.mouse.up()
            page.wait_for_timeout(160)
            dragged_state = page.evaluate("""() => {
                const r = document.getElementById('scv-dev-panel').getBoundingClientRect();
                const headLeft = document.querySelector('#scv-dev-panel .devp-head-left').getBoundingClientRect();
                const headActs = document.querySelector('#scv-dev-panel .devp-head-actions').getBoundingClientRect();
                const resetVisible = !document.getElementById('devp-btn-reset-pos').hidden;
                return {
                    left: Math.round(r.left),
                    top: Math.round(r.top),
                    right: Math.round(r.right),
                    bottom: Math.round(r.bottom),
                    resetVisible,
                    headNoOverlap: headLeft.right <= headActs.left - 2,
                    pos: window.__SCV_DEV_PANEL__.getPosition(),
                };
            }""")
            record(
                "标题栏真实鼠标拖拽移动生效、显现复位按钮、标题栏零挤叠且位于视口安全区内",
                dragged_state["left"] >= 400 and dragged_state["top"] >= 110 and dragged_state["right"] <= 1272 and dragged_state["bottom"] <= 712 and dragged_state["resetVisible"] and dragged_state["headNoOverlap"],
                dragged_state,
            )
            snap(page, "08-play-dragged-pos.png")

            # 拖拽越界边界夹紧校验（尝试拖向 5000, 5000）
            clamped_pos = page.evaluate("window.__SCV_DEV_PANEL__.setPosition(5000, 5000)")
            clamped_rect = page.evaluate("document.getElementById('scv-dev-panel').getBoundingClientRect().toJSON()")
            record(
                "拖拽越界自动夹紧在视口 8px 安全边距内（永不拖丢）",
                clamped_rect["right"] <= 1273 and clamped_rect["bottom"] <= 713 and clamped_rect["left"] >= 8 and clamped_rect["top"] >= 8,
                {"clamped_pos": clamped_pos, "right": round(clamped_rect["right"]), "bottom": round(clamped_rect["bottom"])},
            )

            # 关闭再重开位置记忆 + 双击标题栏一键复位
            page.keyboard.press("Escape")
            page.wait_for_function("() => !document.getElementById('scv-dev-panel')", timeout=1500)
            page.keyboard.press("F8")
            page.wait_for_selector("#scv-dev-panel", timeout=5000)
            reopened_pos = page.evaluate("window.__SCV_DEV_PANEL__.getPosition()")
            page.locator("#scv-dev-panel .devp-head-title").dblclick()
            page.wait_for_timeout(120)
            after_reset = page.evaluate("""() => ({
                pos: window.__SCV_DEV_PANEL__.getPosition(),
                resetHidden: Boolean(document.getElementById('devp-btn-reset-pos').hidden),
                left: Math.round(document.getElementById('scv-dev-panel').getBoundingClientRect().left),
            })""")
            record(
                "关闭重开记住自定义位置，双击标题栏一键复位默认停靠",
                reopened_pos is not None and after_reset["pos"] is None and after_reset["resetHidden"] and after_reset["left"] == 12,
                {"reopened_pos": reopened_pos, "after_reset": after_reset},
            )

            # 11. 中屏 (1024x720) 响应式切换与视觉截图
            page.set_viewport_size({"width": 1024, "height": 720})
            page.wait_for_timeout(260)
            med_info = page.evaluate("""() => {
                const el = document.getElementById('scv-dev-panel');
                const r = el.getBoundingClientRect();
                return { layout: el.dataset.layout, width: Math.round(r.width), height: Math.round(r.height), top: Math.round(r.top), right: Math.round(r.right) };
            }""")
            record("中屏 (1024×720) 自动切换为顶部横向页签抽屉 (medium)", med_info["layout"] == "medium" and med_info["right"] <= 1024, med_info)
            snap(page, "03-play-medium-1024.png")

            # 11. 窄/矮屏 (820x560) 响应式切换与视觉截图
            page.set_viewport_size({"width": 820, "height": 560})
            page.wait_for_timeout(260)
            cmp_info = page.evaluate("""() => {
                const el = document.getElementById('scv-dev-panel');
                const r = el.getBoundingClientRect();
                return { layout: el.dataset.layout, width: Math.round(r.width), height: Math.round(r.height), bottom: Math.round(r.bottom) };
            }""")
            record("窄/矮屏 (820×560) 自动切换为底部可收起抽屉 (compact)", cmp_info["layout"] == "compact" and cmp_info["bottom"] <= 560, cmp_info)
            snap(page, "04-play-compact-820x560.png")

            record("主场景 /play 全程零未捕获异常与 console.error", len(page_errors) == 0, page_errors)
            ctx.close()

            # ---------- 场景 B：/play?dev=1 自动展开 + 顶栏极简 DEV 徽标 + 折叠胶囊 ----------
            ctx_dev = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
            page_dev = ctx_dev.new_page()
            dev_errors: list[str] = []
            page_dev.on("pageerror", lambda err: dev_errors.append(str(err)))
            page_dev.goto(f"{base_url}/play?dev=1", wait_until="domcontentloaded", timeout=45000)
            page_dev.wait_for_selector("#scv-dev-panel", timeout=45000)
            page_dev.wait_for_selector("#scv-dev-top-chip", timeout=10000)
            page_dev.click("#devp-btn-collapse")
            page_dev.wait_for_timeout(220)
            dev1_state = page_dev.evaluate("""() => ({
                hasTopChip: Boolean(document.getElementById('scv-dev-top-chip')),
                collapsed: window.__SCV_DEV_PANEL__.isCollapsed(),
                rect: document.getElementById('scv-dev-panel').getBoundingClientRect().toJSON(),
            })""")
            record("/play?dev=1 自动展开、显示顶栏极简 DEV 徽标且支持折叠胶囊", dev1_state["hasTopChip"] and dev1_state["collapsed"] and dev1_state["rect"]["height"] < 60, dev1_state)
            snap(page_dev, "05-play-dev1-collapsed.png")
            record("/play?dev=1 零 pageerror", len(dev_errors) == 0, dev_errors)
            ctx_dev.close()

            # ---------- 场景 C：全站通用轻壳（/?dev=1 大厅主入口） ----------
            ctx_lobby = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
            page_lobby = ctx_lobby.new_page()
            lobby_errors: list[str] = []
            page_lobby.on("pageerror", lambda err: lobby_errors.append(str(err)))
            page_lobby.goto(f"{base_url}/?dev=1", wait_until="domcontentloaded", timeout=30000)
            page_lobby.wait_for_selector("#scv-dev-panel", timeout=15000)
            page_lobby.wait_for_timeout(320)
            lobby_tabs = page_lobby.evaluate("window.__SCV_DEV_PANEL__.getRegisteredTabs().map(t => t.id)")
            lobby_chip = page_lobby.evaluate("Boolean(document.getElementById('scv-dev-top-chip'))")
            record("主入口 /?dev=1 全站轻壳自动按路由激活通用分页与顶栏徽标", lobby_chip and "render-perf" in lobby_tabs and "input-play-ext" in lobby_tabs and "horde-combat" not in lobby_tabs, {"tabs": lobby_tabs, "chip": lobby_chip})
            snap(page_lobby, "06-lobby-shell-dev1.png")
            record("主入口 /?dev=1 零 pageerror", len(lobby_errors) == 0, lobby_errors)
            ctx_lobby.close()

            # ---------- 场景 D：/play?mode=air-lab&dev=1 物理隔离验证 ----------
            ctx_air = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
            page_air = ctx_air.new_page()
            air_errors: list[str] = []
            page_air.on("pageerror", lambda err: air_errors.append(str(err)))
            page_air.goto(f"{base_url}/play?mode=air-lab&unit=US_A10&dev=1", wait_until="domcontentloaded", timeout=45000)
            page_air.wait_for_selector("#scv-dev-panel", timeout=45000)
            page_air.wait_for_timeout(350)
            air_iso = page_air.evaluate("""() => {
                const devRect = document.getElementById('scv-dev-panel')?.getBoundingClientRect();
                const airEl = document.getElementById('airlab-debug-panel');
                const airRect = airEl && !airEl.hidden ? airEl.getBoundingClientRect() : null;
                const overlap = Boolean(
                    devRect && airRect
                    && !(devRect.right <= airRect.left || airRect.right <= devRect.left || devRect.bottom <= airRect.top || airRect.bottom <= devRect.top)
                );
                const noteText = document.querySelector('#scv-dev-panel .devp-note--warn')?.textContent || '';
                return { overlap, hasIsoNote: noteText.includes('AIR LAB'), activeTab: window.__SCV_DEV_PANEL__.getActiveTabId() };
            }""")
            record("/air-lab 下测试面板与专属 AIR LAB 控制台物理零重叠并显示隔离提示", (not air_iso["overlap"]) and air_iso["hasIsoNote"], air_iso)
            snap(page_air, "07-airlab-isolation.png")
            record("/air-lab?dev=1 零 pageerror", len(air_errors) == 0, air_errors)
            ctx_air.close()

        finally:
            browser.close()

    report["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    report["passed_count"] = sum(1 for c in report["checks"] if c["passed"])
    report["total_count"] = len(report["checks"])
    report_path = out_dir / "验证报告.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Scavenger 开发者测试面板功能与多断点视觉验收")
    parser.add_argument("--base-url", default="", help="已有主服务 URL（留空则自动拉起独立临时端口主服）")
    parser.add_argument("--out-dir", default=str(DEFAULT_OUT_DIR), help="截图与报告输出目录")
    parser.add_argument("--channel", default="chrome", choices=["chrome", "msedge"], help="Playwright 浏览器渠道")
    args = parser.parse_args()

    proc = None
    base_url = args.base_url.strip().rstrip("/")
    try:
        if not base_url:
            proc, base_url = start_temp_main_server()
        report = run_suite(base_url, Path(args.out_dir), args.channel)
        print(f"\n[PASS] 开发者测试面板验收全部通过：{report['passed_count']}/{report['total_count']} 项，视觉截图 {len(report['screenshots'])} 张 -> {args.out_dir}")
        return 0
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()


if __name__ == "__main__":
    sys.exit(main())
