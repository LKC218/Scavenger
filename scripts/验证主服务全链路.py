"""Chrome 与 Edge 双浏览器串行验证 127.0.0.1:8800 单端口主服务全链路闭环。"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT_ROOT = ROOT / "local-data/主服务/V001-c7c1e6f7"


def run_browser(channel: str, base_url: str, out_dir: Path, headed: bool = False) -> dict:
    out_dir.mkdir(parents=True, exist_ok=False)
    report: dict = {
        "channel": channel,
        "base_url": base_url,
        "checks": [],
        "errors": [],
        "started_at": time.time(),
    }

    def record(name: str, passed: bool, details=None) -> None:
        report["checks"].append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"channel": channel, "check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"[{channel}] 校验未通过：{name} -> {details}")

    # 1. /healthz、/api/status 与白名单 /ui/* HTTP 状态检查
    with urlopen(f"{base_url}/healthz", timeout=5) as resp:
        health = json.load(resp)
    with urlopen(f"{base_url}/api/status", timeout=5) as resp:
        api_st = json.load(resp)
    ui_codes = {}
    for rt in ("/ui/令牌.css", "/ui/组件.css", "/ui/场内视觉.css", "/ui/交互控件.mjs", "/ui/图标与标绘.mjs", "/ui-spec"):
        with urlopen(base_url + quote(rt), timeout=5) as resp:
            ui_codes[rt] = resp.status
    ok_health = (
        health.get("status") == "ok"
        and health.get("ui_spec_version") == api_st.get("version") == "V3.0"
        and health.get("render_baseline") == "stylized-540p-v1"
        and health.get("source_sha256") == api_st.get("source_sha256")
        and api_st.get("app") == "scavenger-ui-ux-live-spec"
        and all(v == 200 for v in ui_codes.values())
    )
    record("/healthz、/api/status及/ui/*单源HTTP 200且摘要一致", ok_health, {"health": health, "ui_codes": ui_codes})

    # 大厅目录合并了基础载具和独立的特殊战备，分别核对基数和合计值。
    with urlopen(base_url + quote("/v0/基线凭证.json"), timeout=5) as resp:
        base_count = len(json.load(resp)["vehicles"])
    special_manifest = ROOT / "public/assets/special-units/manifest.json"
    special_count = len(json.loads(special_manifest.read_text(encoding="utf-8-sig"))["units"]) if special_manifest.is_file() else 0
    expected_total = base_count + special_count
    record("基础载具数量与特殊战备清单", base_count == 129, {"base": base_count, "special": special_count})

    launch_args = [
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--use-gl=angle",
        "--enable-unsafe-swiftshader",
    ]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel, headless=not headed, args=launch_args)
        page = browser.new_page(viewport={"width": 1600, "height": 960}, device_scale_factor=1)
        page.on("pageerror", lambda err: report["errors"].append(f"pageerror: {err}"))
        page.on("console", lambda msg: report["errors"].append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)

        try:
            # 2. 4A 主菜单大厅 (/) + /settings 偏好修改持久化
            page.goto(f"{base_url}/", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_function("() => window.__SCV_APP__?.ready === true", timeout=20000)
            report["browser_version"] = browser.version
            page.wait_for_function("window.__SCV_APP__.getAirHomeState().ready", timeout=30000)
            air = page.evaluate("window.__SCV_APP__.getAirHomeState()")
            no_video = page.evaluate("""() => !document.querySelector('#view-lobby video,#shell-optical-backdrop')
                && !performance.getEntriesByType('resource').some(e =>
                  /主菜单光学背景|[.]mp4|[.]webm/i.test(decodeURI(e.name)))""")
            record("机场大厅加载地图与展件且无旧视频请求", no_video and air["active"] and air["buildings"] > 0
                   and air["samples"] > 0 and air["triangles"] > 0 and air["canvas"][1] == 540, air)
            lobby_info = page.evaluate(
                """() => ({
                    view: window.__SCV_APP__.getView(),
                    armory: window.__SCV_APP__.getArmoryState(),
                    selectCount: document.querySelectorAll('select').length,
                })"""
            )
            page.evaluate("document.fonts.ready")
            page.wait_for_function("""() => !document.querySelector('.air-hero').getAnimations({subtree:true})
                .some(a => a.playState === 'running' && a.effect.getTiming().iterations !== Infinity)""")
            page.screenshot(path=str(out_dir / "01-4A主菜单大厅.png"))
            ruler = page.locator("#air-ruler")
            buttons = page.locator("#air-sites [data-landmark]")
            slugs = buttons.evaluate_all("els => els.map(el => el.dataset.landmark)")
            record("大厅仅保留机场与湖岸两站", slugs == ["airbase_hub", "lakeside_skyline"]
                   and air["slug"] == slugs[0] and ruler.get_attribute("aria-valuemax") == "2"
                   and ruler.locator("i").count() == 2, slugs)
            bounds = ruler.bounding_box()
            x, y = bounds["x"], bounds["y"] + bounds["height"] / 2
            page.mouse.move(x + 8, y)
            page.mouse.down()
            page.mouse.move(x + bounds["width"] - 2, y, steps=5)
            preview = ruler.get_attribute("data-preview")
            stayed = page.evaluate("window.__SCV_APP__.getAirHomeState().slug") == air["slug"]
            page.mouse.up()
            page.wait_for_function("window.__SCV_APP__.getAirHomeState().slug === 'lakeside_skyline'")
            ruler.press("Home")
            page.wait_for_function("window.__SCV_APP__.getAirHomeState().slug === 'airbase_hub'")
            page.mouse.wheel(0, 100)
            page.wait_for_function("window.__SCV_APP__.getAirHomeState().slug === 'lakeside_skyline'")
            record("标尺拖动预选、松手切换、键盘和滚轮换站", stayed and "东南湖岸天际" in (preview or "")
                   and ruler.get_attribute("aria-valuenow") == "2" and page.locator("#air-index").inner_text() == "02")
            for slug in slugs:
                page.locator(f'[data-landmark="{slug}"]').click()
                page.wait_for_function("slug => window.__SCV_APP__.getAirHomeState().slug === slug", arg=slug)
                page.wait_for_function("window.__SCV_APP__.getAirHomeState().theater?.time > 0")
                site = page.evaluate("window.__SCV_APP__.getAirHomeState()")
                record(f"{slug} 微缩人偶与双片段", len(site["theater"]["actors"]) == 4
                       and len(site["cues"]) == 2 and site["canvas"][1] == 540, site["theater"])
            buttons.last.press("ArrowRight")
            page.wait_for_function("window.__SCV_APP__.getAirHomeState().slug === 'airbase_hub'")
            buttons.first.press("ArrowLeft")
            page.wait_for_function("window.__SCV_APP__.getAirHomeState().slug === 'lakeside_skyline'")
            page.keyboard.press("t")
            pins = page.locator("#terminal .pin-dial")
            page.locator("#terminal .pin-dial.here").wait_for(state="attached")
            record("左右键双向循环，导航转盘同步湖岸", pins.count() == 2
                   and page.locator("#terminal .pin-dial.here em").text_content() == "02")
            page.keyboard.press("Escape")
            page.wait_for_function("window.__SCV_APP__.getAirHomeState().rendering")
            buttons.first.click()
            page.locator("#air-map").click()
            page.wait_for_function("window.__SCV_APP__.getAirHomeState().overviewSettled")
            overview = page.evaluate("window.__SCV_APP__.getAirHomeState().overview")
            page.keyboard.press("Escape")
            record("切换两站与总览返回", overview and not page.evaluate("window.__SCV_APP__.getAirHomeState().overview")
                   and page.evaluate("window.__SCV_APP__.getArmoryState().rosterSlugs") == lobby_info["armory"]["rosterSlugs"])
            page.keyboard.press("p")
            page.keyboard.press("x")
            clean = page.evaluate("window.__SCV_APP__.getAirHomeState()")
            page.wait_for_function("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))")
            frozen = page.evaluate("window.__SCV_APP__.getAirHomeState().theater.time")
            page.keyboard.press("Escape")
            page.keyboard.press("p")
            restored = page.evaluate("window.__SCV_APP__.getAirHomeState()")
            page.wait_for_function("t => window.__SCV_APP__.getAirHomeState().theater.time > t", arg=frozen)
            record("暂停冻结展台时间，隐藏界面可以独立恢复", clean["theater"]["time"] == frozen
                   and all(clean[k] and not restored[k] for k in ("paused", "clean")))

            # 切到系统设置调整物理尺码、HUD 材质与音效再切回默认以确认持久化
            page.locator('#lobby-sweep-menu button[data-goto="/settings"]').click()
            page.wait_for_timeout(120)
            page.locator('#set-cat-nav button[data-cat="video"]').focus()
            page.keyboard.press("End")
            page.wait_for_function("document.querySelector('.sheet-number').textContent === '04'")
            page.keyboard.press("Home")
            page.keyboard.press("ArrowDown")
            page.wait_for_function("document.querySelector('.sheet-number').textContent === '02'")
            record("设置分类键盘切换与预览页码同步", page.locator('.set-cat-pane[data-pane="hud"]').is_visible())
            page.locator('.set-row[data-preview="hudGlass"]').hover()
            page.locator('.set-row[data-preview="hudGlass"]').focus()
            page.wait_for_timeout(150)
            page.screenshot(path=str(out_dir / "01b-系统设置HUD材质.png"))
            page.locator('.set-cat-pane[data-pane="hud"] [data-set="size"][data-v="2"]').click()
            page.locator('.set-cat-pane[data-pane="hud"] [data-set="glass"][data-v="1"]').click()
            glass_dom_solid = page.evaluate("document.documentElement.dataset.uiGlass")
            page.locator('#set-cat-nav button[data-cat="audio"]').click()
            page.locator("#set-veh-audio-toggle").click()
            prefs_after = page.evaluate("window.__SCV_APP__.getPrefs()")
            page.locator("#set-reset-prefs").click()
            page.locator('#scvSet-veil [data-scope="1"]').click()
            page.locator('#scvSet-ok').click()
            page.wait_for_function("window.__SCV_APP__.getPrefs().hudGlassMode === 'glass'")
            glass_dom_reset = page.evaluate("document.documentElement.dataset.uiGlass")
            prefs_reset = page.evaluate("window.__SCV_APP__.getPrefs()")
            ok_lobby = (
                lobby_info["view"] == "/"
                and lobby_info["armory"]["total"] == expected_total
                and lobby_info["selectCount"] == 0
                and prefs_after["uiSize"] == "xl"
                and prefs_after["hudGlassMode"] == "solid"
                and glass_dom_solid == "solid"
                and prefs_reset["uiSize"] == "lg"
                and prefs_reset["hudGlassMode"] == "glass"
                and glass_dom_reset == "glass"
            )
            record("4A主菜单大厅加载与系统设置持久化闭环", ok_lobby, {"lobby": lobby_info, "prefs_after": prefs_after, "glass_dom_solid": glass_dom_solid, "glass_dom_reset": glass_dom_reset})

            # 用真实焦点与转盘切回大厅，验证机场恢复、过渡清理和前后页交接。
            page.keyboard.press("t")
            page.locator('#terminal[open] button[data-place="5"]').click()
            page.wait_for_function("location.pathname === '/' && window.__SCV_APP__.getAirHomeState().ready")
            page.locator(".ui-field-wipe").wait_for(state="detached")
            record("机械导航返回大厅与机场展台恢复", page.evaluate("window.__SCV_APP__.getAirHomeState().active"))

            # 同一转盘再次打开时应读取刚选中的模式，中心标签和最终路由都要跟随。
            page.locator('#lobby-mode-strip [data-mode="sandbox"]').click()
            page.keyboard.press("t")
            play_item = page.locator('#terminal[open] button[data-place="1"]')
            play_item.focus()
            label = page.locator('#terminal .dial-label strong').inner_text()
            play_item.click()
            # 确认主服务已响应此次跳转，完整地图在后续实战步骤加载。
            page.wait_for_url(f"{base_url}/play?mode=sandbox", wait_until="commit")
            record("转盘沿用大厅自由演训模式", label == "进入演训", {"label": label, "url": page.url})

            # 3. 4B 129车武器库 (/armory) 真3D流式渲染、搜索空态与编队持久化
            page.goto(f"{base_url}/armory", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_function("n => window.__SCV_APP__?.ready === true && window.__SCV_APP__.getArmoryState().total === n",
                                   arg=expected_total, timeout=20000)
            page.wait_for_function("() => window.__SCV_APP__.getArmoryState().stage.meshCount > 0", timeout=30000)
            m1a2_state = page.evaluate("window.__SCV_APP__.getArmoryState()")
            page.screenshot(path=str(out_dir / "02-4B武器库129载具3D整备.png"))

            selected = page.locator('#archive-strip [aria-current="true"]')
            page.wait_for_function("document.querySelectorAll('#archive-strip .ui-veh-sprite.is-ready').length === 5")
            selected.focus()
            page.keyboard.press("ArrowRight")
            switched = page.evaluate("window.__SCV_APP__.getArmoryState().selectedSlug")
            page.keyboard.press("ArrowLeft")
            page.locator("#archive-more").click()
            page.locator("#armory-dossier").wait_for(state="visible")
            page.keyboard.press("Escape")
            record("五张档案缩略图、方向键往返与详情独立退出",
                   switched != m1a2_state["selectedSlug"] and page.locator("#armory-dossier").is_hidden()
                   and page.evaluate("window.__SCV_APP__.getArmoryState().selectedSlug") == m1a2_state["selectedSlug"]
                   and page.evaluate("location.pathname") == "/armory")

            # 从档案展开目录，验证搜索空态、选择后自动收起和编队联动。
            page.locator("#armory-catalog-open").click()
            page.locator("#armory-search").fill("NOT_EXISTS_KEYWORD_999")
            page.wait_for_timeout(80)
            empty_shown = page.evaluate("document.getElementById('armory-empty').hidden === false")
            page.locator("#armory-reset-filter").click()
            page.locator("#armory-search").fill("US_LAV25")
            page.locator('#armory-list [data-slug="US_LAV25"]').first.click()
            page.locator("#armory-catalog-open").wait_for(state="visible")
            page.wait_for_function("() => window.__SCV_APP__.getArmoryState().selectedSlug === 'US_LAV25' && window.__SCV_APP__.getArmoryState().stage.meshCount > 0", timeout=30000)
            page.locator("#armory-toggle-roster").click()
            roster_after = page.evaluate("window.__SCV_APP__.getArmoryState().rosterSlugs")
            page.locator("#armory-clear-roster").click()
            ok_armory = (
                m1a2_state["total"] == expected_total
                and m1a2_state["stage"]["meshCount"] > 0
                and empty_shown
                and "US_LAV25" in roster_after
            )
            record("4B 129车武器库真3D Range流式展台、空态与编队选配", ok_armory, {"m1a2": m1a2_state, "empty": empty_shown, "roster": roster_after})

            # 跨过紧凑与常规布局的分界，逐个验证六槽中心没有被出击按钮遮住。
            for width, height in [(960, 540), (1199, 674), (1200, 675), (1201, 675), (1280, 540)]:
                page.set_viewport_size({"width": width, "height": height})
                page.wait_for_function("""() => {
                    const slots = document.querySelectorAll('.armory-squad-slot');
                    return slots.length === 6 && [...slots, document.querySelector('.armory-deploy-btn')].every(el => {
                        const r = el.getBoundingClientRect();
                        return r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 &&
                            r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 &&
                            el.contains(document.elementFromPoint(r.left + r.width/2, r.top + r.height/2));
                    });
                }""", timeout=5000)
            page.set_viewport_size({"width": 1600, "height": 960})
            record("五种画幅下六个编队槽与出击按钮均可点击", True)

            page.locator('#view-armory [data-goto="/settings"]').first.click()
            page.locator('#view-settings .set-cat-nav').wait_for(state="visible")
            page.goto(f"{base_url}/codex", wait_until="domcontentloaded")
            film = page.locator('.cx-film button')
            finder = page.locator(".cx-registration").bounding_box()
            x, y = finder["x"] + finder["width"] / 2, finder["y"] + finder["height"] / 2
            page.mouse.move(x, y)
            page.mouse.down()
            page.mouse.move(x - 90, y, steps=6)
            page.mouse.up()
            swiped = film.nth(1).get_attribute("aria-pressed") == "true"
            film.nth(1).focus()
            page.keyboard.press("ArrowLeft")
            rewound = film.first.get_attribute("aria-pressed") == "true"
            page.keyboard.press("ArrowRight")
            target = page.locator(".cx-shutter").get_attribute("href")
            page.locator(".cx-shutter").click()
            page.locator(".cx-hero h1").wait_for()
            opened = page.evaluate("location.pathname")
            page.locator('.cx-crumbs [data-cx-link]').first.click()
            page.locator('.cx-film [aria-pressed="true"]').wait_for()
            record("百科胶片切换、阅读、返回定位与进度",
                   swiped and rewound and opened == target and film.nth(1).get_attribute("aria-pressed") == "true"
                   and "已阅" in page.locator(".cx-shot").inner_text())

            # 4. 4C 9km大地图实战 (/play) + 过渡管线保留 + 暂停与LIFO ESC
            page.goto(f"{base_url}/play?aspect=16:9", wait_until="domcontentloaded", timeout=45000)
            page.wait_for_function("() => window.__SCV_MAP__ && window.__SCV_MAP__.isCoreReady() === true", timeout=60000)
            page.wait_for_function("window.__SCV_MAP__.getBootCurtainState().dismissed", timeout=45000)
            page.wait_for_selector('#hud-cards-grid [data-field-slot="1"]')
            record("入场后光圈释放，名牌快捷键与实战槽位同源",
                   page.locator('.ui-field-iris').count() == 0 and
                   page.evaluate('''() => {
                     const unit = window.__SCV_INTERACTION__.adapter.getUnits()[0];
                     return document.querySelector('.ground-mark[data-field-slot="1"]')?.dataset.unitId === unit.id &&
                       document.querySelector('#hud-cards-grid [data-field-slot="1"]').dataset.slug === unit.slug;
                   }'''))
            play_state = page.evaluate(
                """() => {
                    const cv = document.querySelector('#canvas-host > canvas');
                    return {
                        canvasAttr: cv ? [cv.width, cv.height] : null,
                        hud: window.__SCV_MAP__.getUiHudState(),
                        trans: window.__SCV_MAP__.getTransitionPipelineState?.() || null,
                    };
                }"""
            )
            page.keyboard.press("Escape")
            page.wait_for_timeout(120)
            pause_links = page.evaluate(
                """() => ({
                    paused: window.__SCV_MAP__.getUiHudState().paused,
                    hasLobbyLink: Boolean(document.querySelector('#pause-overlay a[href="/"]')),
                    hasArmoryLink: Boolean(document.querySelector('#pause-overlay a[href="/armory"]')),
                })"""
            )
            dial = page.locator("#pause-stage-center .field-knob")
            dial.focus()
            dial.press("ArrowRight")
            dial.press("Enter")
            page.wait_for_function("window.__SCV_MAP__.isPauseSettingsOpen()")
            page.keyboard.press("Escape")
            dial.wait_for(state="visible")
            dial.press("Home")
            dial.press("ArrowRight")
            dial.press("ArrowRight")
            dial.press("Enter")
            page.wait_for_function("window.__SCV_MAP__.isPauseControlsOpen()")
            page.keyboard.press("Escape")
            dial.wait_for(state="visible")
            record("暂停转盘依次进入设置与操作指南，Esc 逐层返回", page.evaluate("window.__SCV_MAP__.getUiHudState().paused"))
            page.keyboard.press("Escape")
            page.locator("#pause-overlay").wait_for(state="hidden")
            page.screenshot(path=str(out_dir / "03-4C实战9km大地图.png"))
            ok_play = (
                play_state["canvasAttr"] == [960, 540]
                and play_state["trans"] is not None
                and pause_links["paused"] is True
                and pause_links["hasLobbyLink"]
                and pause_links["hasArmoryLink"]
                and page.evaluate("window.__SCV_MAP__.getUiHudState().paused") is False
            )
            record("4C 9km大地图540p实战、过渡管线完整保留与暂停主入口闭环", ok_play, {"play": play_state, "pause": pause_links})

            page.evaluate("window.__SCV_ECONOMY__.openDefeatOverlay()")
            page.locator("#hud-defeat-overlay").wait_for(state="visible")
            page.keyboard.press("Escape")
            record("战报读取当前快照并可关闭", not page.evaluate("window.__SCV_ECONOMY__.isDefeatOverlayOpen()"))

            # 特大 UI 也要保留详情入口，检查实际点击位置而非只看是否在视口内。
            page.evaluate("window.__SCV_MAP__.setAspectProfile('full')")
            page.evaluate("window.__SCV_MAP__.setUiSize('xl')")
            for width, height in [(960, 540), (1120, 630), (1280, 540), (1280, 720), (1440, 810)]:
                page.set_viewport_size({"width": width, "height": height})
                page.wait_for_function("""() => {
                    const box = id => document.getElementById(id).getBoundingClientRect();
                    const detail = document.getElementById('btn-unit-detail-toggle');
                    const r = detail.getBoundingClientRect();
                    return box('hud-top-center-notch').right <= box('hud-top-right-notch').left + 1 &&
                        box('hud-fw-support-dock').bottom <= box('hud-inspector').top + 1 &&
                        detail.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
                }""", timeout=5000)
            page.evaluate("size => window.__SCV_MAP__.setUiSize(size)", play_state["hud"]["uiSize"])
            page.evaluate("aspect => window.__SCV_MAP__.setAspectProfile(aspect)", play_state["hud"]["aspectKey"])
            page.set_viewport_size({"width": 1600, "height": 960})
            record("五种特大界面尺寸下顶栏与右栏互不遮挡", True)

            # 5. /editor 自动展开地图编辑器抽屉并实时放置高楼验证物理派生
            page.goto(f"{base_url}/editor?aspect=16:9", wait_until="domcontentloaded", timeout=45000)
            page.wait_for_function("() => window.__SCV_MAP__ && window.__SCV_MAP__.isCoreReady() === true", timeout=60000)
            editor_open = page.evaluate("window.__SCV_MAP__.getUiHudState().editorOpen === true")
            page.locator("#btn-ed-add-bldg").click()
            page.wait_for_timeout(320)
            obb_txt = page.locator("#ui-ed-obb").inner_text()
            nav_txt = page.locator("#ui-ed-nav").inner_text()
            record("/editor自动展开地图编辑抽屉并实时物理派生阻断", editor_open and ("1 个动态" in obb_txt) and ("阻断" in nav_txt), {"editor_open": editor_open, "obb": obb_txt, "nav": nav_txt})

            # 6. /ui-spec V3.0 活体规范台全面检视
            page.goto(f"{base_url}/ui-spec", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_function("() => window.uiSpec?.ready === true", timeout=20000)
            spec_check = page.evaluate(
                """() => ({
                    version: window.uiSpec.version,
                    v22Ready: window.uiSpec.getV22ComponentsReady(),
                    v23Ready: window.uiSpec.getV23MotionReady(),
                    has640Text: document.body.innerText.includes('640px 3D 画布模拟'),
                    hasOldChamfer: document.querySelectorAll('.ui-pod--chamfer').length,
                })"""
            )
            page.locator("#v22-open-modal").click()
            page.wait_for_timeout(80)
            modal_open = page.evaluate("document.getElementById('v22-modal-backdrop').hidden === false")
            page.keyboard.press("Escape")
            page.wait_for_function("() => document.getElementById('v22-modal-backdrop')?.hidden === true", timeout=2500)
            modal_closed = page.evaluate("document.getElementById('v22-modal-backdrop').hidden === true")
            page.screenshot(path=str(out_dir / "04-UI规范台V3_0.png"))
            ok_spec = (
                spec_check["version"] == "V3.0"
                and spec_check["v22Ready"] is True
                and spec_check["v23Ready"] is True
                and spec_check["has640Text"] is False
                and spec_check["hasOldChamfer"] == 0
                and modal_open
                and modal_closed
            )
            record("/ui-spec V3.0无640px/死类名残留且全组件与动效实验室可用", ok_spec, spec_check)

            # 7. 并入的开发与工具子路由 HTTP 200 与零报错加载核验
            dev_states = {}
            for dev_path in ("/dev/battlefield", "/dev/library/", "/dev/audio/"):
                resp = page.goto(f"{base_url}{dev_path}", wait_until="domcontentloaded", timeout=30000)
                page.wait_for_timeout(350)
                dev_states[dev_path] = resp.status if resp else 0
            record("并入的3项/dev/*工具子路由均返回200且加载正常", all(s == 200 for s in dev_states.values()), dev_states)

            # 8. 全链路零报错断言
            record("全链路控制台与页面零报错", len(report["errors"]) == 0, report["errors"])
            report["passed"] = True
        except Exception as exc:
            report["passed"] = False
            report["failure"] = repr(exc)
            page.screenshot(path=str(out_dir / "失败现场.png"))
            raise
        finally:
            report["finished_at"] = time.time()
            (out_dir / "验证结果.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            browser.close()
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8800)
    parser.add_argument("--channel", choices=["chrome", "msedge", "both"], default="both")
    parser.add_argument("--out-base", default=str(OUT_ROOT), help="输出根目录")
    parser.add_argument("--run", required=True, help="本轮独立输出目录名")
    parser.add_argument("--headed", action="store_true", help="有窗口运行")
    args = parser.parse_args()
    if Path(args.run).name != args.run or not args.run:
        raise ValueError("--run 只接受单个目录名")

    out_base = Path(args.out_base)
    if not out_base.is_absolute():
        out_base = ROOT / out_base
    run_root = out_base / args.run
    if run_root.exists():
        raise FileExistsError(f"输出目录已存在，拒绝覆盖：{run_root.relative_to(ROOT).as_posix()}")

    base_url = f"http://127.0.0.1:{args.port}"
    with urlopen(f"{base_url}/healthz", timeout=3) as r:
        health = json.load(r)
    if health.get("status") != "ok":
        raise RuntimeError(f"主服务健康检查异常：{health}")

    channels = ["chrome", "msedge"] if args.channel == "both" else [args.channel]
    summary = {"run": args.run, "port": args.port, "channels": {}}
    for ch in channels:
        rep = run_browser(ch, base_url, run_root / ch, headed=args.headed)
        summary["channels"][ch] = {"passed": rep["passed"], "checks": len(rep["checks"])}

    (run_root / "汇总摘要.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
