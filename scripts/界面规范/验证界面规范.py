"""在独立无窗口 Chrome 与 Edge 下串行验证全局 UI/UX 活体规范台（V3.0）。"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SPEC_DIR = ROOT / "src/界面规范"
OUTPUT_ROOT = ROOT / "local-data/界面规范/V003-c7c1e6f7/验证"
DEFAULT_BASE_URL = "http://127.0.0.1:8800"

EXPECTED_TOKENS = {
    "--ui-signal": "#ffef00",
    "--ui-paper": "#f5f5f3",
    "--ui-ink": "#171819",
    "--ui-graphite": "#777a7d",
    "--ui-ch-ground": "#38e5c0",
    "--ui-ch-heli": "#68c8ff",
    "--ui-ch-plane": "#b197fc",
    "--ui-state-select": "#ffef00",
    "--ui-state-warn": "#ffb800",
    "--ui-state-danger": "#ff5266",
    "--ui-state-toxic": "#a8f22c",
    "--ui-state-safe": "#3cd69f",
}


def compute_expected_source_sha() -> str:
    names = sorted([
        "index.html",
        "令牌.css",
        "组件.css",
        "场内视觉.css",
        "图标与标绘.mjs",
        "交互控件.mjs",
        "控件/常量与基础工具.mjs",
        "控件/立绘与海报图集.mjs",
        "控件/弹力流体动效原语.mjs",
        "控件/基础控件与偏好.mjs",
        "控件/命令页签与轮盘.mjs",
        "控件/载具详情与悬停卡.mjs",
        "控件/输入模式与焦点导航.mjs",
        "控件/重型卡片与部署动效.mjs",
        "规范页.css",
        "规范页.mjs",
    ])
    names.extend(p.relative_to(SPEC_DIR).as_posix() for p in (SPEC_DIR / '制图终端').rglob('*') if p.suffix in ('.css', '.mjs'))
    files = {}
    for name in names:
        with (SPEC_DIR / name).open("rb") as stream:
            files[name] = hashlib.file_digest(stream, "sha256").hexdigest()
    return hashlib.sha256(json.dumps(files, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


def run_browser(channel: str, out_dir: Path, expected_sha: str, base_url: str) -> dict:
    with urlopen(f"{base_url}/api/status", timeout=5) as resp:
        live_status = json.load(resp)
    if live_status.get("version") != "V3.0" or live_status.get("app") != "scavenger-ui-ux-live-spec" or live_status.get("source_sha256") != expected_sha:
        raise RuntimeError(f"规范路由服务身份或源码摘要不一致：{live_status}")
    out_dir.mkdir(parents=True, exist_ok=False)

    report = {
        "channel": channel,
        "base_url": base_url,
        "identity": live_status,
        "checks": [],
        "errors": [],
        "started_at": time.time(),
        "scope": "无窗口双浏览器自动化功能与同源核验；最终视觉美学审阅由工程师在本机打开 8800/ui-spec 完成",
    }

    def record(name: str, passed: bool, details=None) -> None:
        report["checks"].append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"channel": channel, "check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"[{channel}] 校验未通过：{name} -> {details}")

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel, headless=True)
        page = browser.new_page(viewport={"width": 1600, "height": 1000}, device_scale_factor=2)
        page.on("pageerror", lambda err: report["errors"].append(f"pageerror: {err}"))
        page.on("console", lambda msg: report["errors"].append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)

        try:
            # 1. 核对 /ui-spec 入口与 V3.0 全组件及动效实验室初始化就绪
            page.goto(f"{base_url}/ui-spec", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_function("window.uiSpec?.ready === true && window.uiSpec.getStatusIdentity() !== null", timeout=15000)
            report["browser_version"] = browser.version
            components_ok = page.evaluate("window.uiSpec.ready === true && window.uiSpec.version === 'V3.0' && window.uiSpec.getV22ComponentsReady() === true && window.uiSpec.getV23MotionReady() === true")
            record("/ui-spec V3.0 全组件与物理弹力动效实验室初始化就绪", components_ok)

            # 工作台使用浏览器顶层弹出列表，验证选择、取消及焦点归还。
            sample = page.locator("#sheet-example .ui-sheet-filter")
            key = sample.locator(".ui-select-trigger")
            key.press("Enter")
            sample.locator(".ui-select-menu:popover-open").wait_for()
            key.press("ArrowDown")
            key.press("Enter")
            key.press("Enter")
            key.press("ArrowUp")
            key.press("Escape")
            record("工作台编号与筛选键盘选择、取消及焦点归还",
                   page.locator(".ui-sheet-index").inner_text() == "01"
                   and sample.evaluate("el => el.value === '01' && !el.querySelector(':popover-open')")
                   and key.evaluate("el => el === document.activeElement && el.getAttribute('aria-expanded') === 'false'"))
            key.press("Enter")
            key.press("ArrowUp")
            key.press("Enter")

            # 从实际入口演练懒加载、机械导航、昼夜偏好与关闭后的焦点归还。
            field = page.locator("#terminal")
            trigger = page.locator(".ui-field-trigger").first
            fan = page.locator("#field-compass")
            record("导航初始零挂载", field.count() == 0 and fan.count() == 0)
            page.keyboard.press("n")
            fan.wait_for()
            page.keyboard.press("End")
            record("五站罗盘键盘选择且不挂载转盘", field.count() == 0 and
                   fan.locator(".fan-stop").count() == 5 and
                   fan.locator(".armed:focus b").text_content() == "设置")
            page.keyboard.press("ArrowRight")
            record("罗盘方向键环绕", fan.locator(".armed:focus b").text_content() == "大厅")
            page.keyboard.press("Escape")
            record("罗盘关闭归还焦点", fan.is_hidden() and trigger.evaluate("el => el === document.activeElement"))
            trigger.hover()
            page.mouse.down()
            fan.wait_for()
            page.mouse.up()
            record("长按松手单次展开", fan.is_visible() and field.count() == 0)
            page.keyboard.press("Escape")
            trigger.hover()
            page.mouse.down()
            box = trigger.bounding_box()
            x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            page.mouse.move(x, y + 22)
            fan.wait_for()
            page.mouse.move(x, y)
            page.mouse.up()
            record("拖回原点取消且无二次点击", fan.is_hidden() and field.count() == 0)
            trigger.hover()
            page.mouse.down()
            fan.wait_for()
            page.keyboard.press("Escape")
            page.mouse.up()
            record("长按时按 Esc 后松手不误开转盘", fan.is_hidden() and field.count() == 0 and
                   trigger.evaluate("el => !el.hasAttribute('data-fan-covered')"))
            trigger.click()
            # 中央视窗也用 data-place 同步当前栏目，只统计可操作的导航按钮。
            places = field.locator("button[data-place]")
            selected = field.locator("button[data-place].is-focus:focus")
            selected.wait_for()
            before = selected.get_attribute("data-place")
            page.keyboard.press("ArrowDown")
            after = selected.get_attribute("data-place")
            routes = places.evaluate_all("buttons => buttons.map(el => el.dataset.place).sort()")
            record("六项导航与方向键", routes == ["0", "1", "2", "3", "4", "5"] and after != before,
                   {"routes": routes, "before": before, "after": after})
            field.locator(".dial-light").click()
            page.keyboard.press("Escape")
            field.wait_for(state="hidden")
            record("转盘归还焦点", trigger.evaluate("el => el === document.activeElement"))
            page.keyboard.press("t")
            page.locator('#terminal[open][data-light="day"]').wait_for()
            field.locator(".dial-light").click()
            page.keyboard.press("Escape")
            field.wait_for(state="hidden")
            record("昼夜偏好在重新打开后保留", field.get_attribute("data-light") == "night")
            page.locator("#field-replay").click()
            page.locator(".ui-field-wipe").wait_for(state="detached")
            record("套印转场清场与令牌样本", page.locator(".field-samples span").count() == 4 and
                   page.locator(".field-recipes dd").evaluate_all("nodes => nodes.length === 8 && nodes.every(n => n.textContent.trim())"))

            before_iris = page.locator("#field-manual input").input_value()
            page.locator("#field-iris").click()
            page.wait_for_function("old => document.querySelector('#field-manual input').value !== old", arg=before_iris)
            page.locator(".ui-field-iris").wait_for(state="detached")
            record("实战九叶光圈闭合切换与画布释放", page.locator("#field-manual input").input_value() != before_iris)

            # 2. 核对同源源码指纹一致性
            live_id = page.evaluate("window.uiSpec.getStatusIdentity()")
            record("页面同源源码摘要一致", live_id.get("source_sha256") == expected_sha, live_id.get("source_sha256"))

            # 3. 色彩令牌同源读取验证
            token_result = page.evaluate(
                """expected => {
                    const cs = getComputedStyle(document.documentElement);
                    const actual = {};
                    const matched = {};
                    for (const [k, v] of Object.entries(expected)) {
                        actual[k] = cs.getPropertyValue(k).trim().toLowerCase();
                        matched[k] = actual[k] === v.toLowerCase();
                    }
                    const cardValues = {};
                    document.querySelectorAll('.swatch-card, .field-samples [data-token-name]').forEach(el => {
                        cardValues[el.dataset.tokenName] = (el.dataset.tokenValue || '').toLowerCase();
                    });
                    return { actual, matched, cardMatched: Object.keys(expected).every(k => cardValues[k] === expected[k].toLowerCase()) };
                }""",
                EXPECTED_TOKENS,
            )
            record(
                "制图基础色与语义令牌同源及页面色卡一致",
                all(token_result["matched"].values()) and token_result["cardMatched"],
                token_result,
            )

            # 4. 12 类武器库兵种剪影 ＋ 4 大通用武器剪影 ＋ 4 枚情景警示图标 ＋ 27 枚功能图标验证
            silhouette_info = page.evaluate(
                """() => {
                    const kinds = ['mbt', 'ifv', 'recon', 'arty', 'aa', 'atgm', 'supply', 'attack_heli', 'trans_heli', 'cas', 'fighter', 'uav'];
                    const out = {};
                    for (const k of kinds) {
                        const svgs = [...document.querySelectorAll(`#silhouette-mount svg[data-silhouette="${k}"]`)];
                        const p = svgs[0]?.querySelector('path');
                        const box = svgs[0]?.getBoundingClientRect();
                        out[k] = {
                            count: svgs.length,
                            fillRule: p?.getAttribute('fill-rule'),
                            width: box?.width ?? 0,
                            height: box?.height ?? 0,
                        };
                    }
                    const weaponKinds = ['cannon', 'rocket', 'missile', 'bomb'];
                    const weapons = {};
                    for (const w of weaponKinds) {
                        const svgs = [...document.querySelectorAll(`#weapon-icon-mount svg[data-weapon-icon="${w}"]`)];
                        const p = svgs[0]?.querySelector('path');
                        const box = svgs[0]?.getBoundingClientRect();
                        weapons[w] = {
                            count: svgs.length,
                            fillRule: p?.getAttribute('fill-rule'),
                            width: box?.width ?? 0,
                            height: box?.height ?? 0,
                        };
                    }
                    const hazards = ['biohazard', 'radiation', 'gasmask', 'horde'];
                    const haz = {};
                    for (const h of hazards) {
                        const svg = document.querySelector(`#hazard-icon-mount svg[data-hazard="${h}"]`);
                        const box = svg?.getBoundingClientRect();
                        haz[h] = { exists: Boolean(svg), width: box?.width ?? 0, height: box?.height ?? 0 };
                    }
                    const reqHud = ['flare', 'altitude', 'evacuate', 'sprint', 'autofire', 'follow', 'wheel', 'stop', 'focus', 'eye', 'airdrop'];
                    const hudIcons = {};
                    for (const h of reqHud) {
                        const svg = document.querySelector(`#hud-icon-mount svg[data-hud-icon="${h}"]`);
                        const box = svg?.getBoundingClientRect();
                        hudIcons[h] = { exists: Boolean(svg), width: box?.width ?? 0, height: box?.height ?? 0 };
                    }
                    return {
                        vehicles: out,
                        weapons,
                        hazards: haz,
                        hudIcons,
                        totalHudCount: document.querySelectorAll('#hud-icon-mount svg[data-hud-icon]').length,
                    };
                }"""
            )
            ok_sil = all(
                v["count"] >= 4 and v["fillRule"] == "evenodd" and v["width"] > 0 and v["height"] > 0
                for v in silhouette_info["vehicles"].values()
            ) and all(
                v["count"] >= 2 and v["fillRule"] == "evenodd" and v["width"] > 0 and v["height"] > 0
                for v in silhouette_info["weapons"].values()
            ) and all(
                v["exists"] and v["width"] > 0 and v["height"] > 0
                for v in silhouette_info["hazards"].values()
            ) and all(
                v["exists"] and v["width"] > 0 and v["height"] > 0
                for v in silhouette_info["hudIcons"].values()
            ) and silhouette_info["totalHudCount"] >= 28
            record("12类兵种与4大武器剪影及4枚情景和28枚HUD图标均正常渲染", ok_sil, silhouette_info)

            # 4.1 品牌标识（秃鹫 V.02）4 档光学尺码、色调切换、顶栏 Sigil 与 Path2D 停机坪实绘校验
            brand_before = page.evaluate(
                """() => {
                    const idMeta = window.uiSpec.getBrandIdentity();
                    const topSvg = document.querySelector('#brand-sigil svg[data-brand-logo="scavenger-vulture-v2"]');
                    const variants = ['mark', 'sigil', 'favicon', 'stencil'];
                    const variantOk = {};
                    for (const v of variants) {
                        const el = document.querySelector(`#brand-identity-mount svg[data-brand-variant="${v}"]`);
                        const r = el?.getBoundingClientRect();
                        variantOk[v] = Boolean(el && r && r.width > 0 && r.height > 0);
                    }
                    const lockup = document.querySelector('#brand-identity-mount .ui-brand-lockup');
                    const canvas = document.getElementById('brand-stencil-canvas');
                    // 取样颈部实色与眼孔，避免只画了底纹也通过。
                    const ctx = canvas.getContext('2d');
                    const pixel = (x, y) => ctx.getImageData(
                        (114 + x * 52 / 120) * canvas.width / 196,
                        (10 + y * 52 / 120) * canvas.height / 76, 1, 1
                    ).data;
                    const yellow = ([r, g, b]) => r > 220 && g > 205 && b < 40;
                    const nonEmptyCanvas = yellow(pixel(50, 52)) && !yellow(pixel(67, 33));
                    const glyph = topSvg?.querySelector('.brand-vulture')?.getAttribute('d');
                    const sameGlyph = Boolean(glyph) && [...document.querySelectorAll('#brand-identity-mount [data-brand-logo]')]
                        .every(el => el.querySelector('path[fill-rule="evenodd"]')?.getAttribute('d') === glyph);
                    return {
                        id: idMeta?.id,
                        topSigilOk: Boolean(topSvg && topSvg.dataset.brandVariant === 'sigil'),
                        variantOk,
                        lockupOk: Boolean(lockup),
                        nonEmptyCanvas, sameGlyph,
                    };
                }"""
            )
            page.locator('#brand-tone-seg button[data-tone="tridomain"]').click()
            page.wait_for_timeout(60)
            brand_tridomain = page.evaluate(
                """() => {
                    const mark = document.querySelector('#brand-identity-mount svg[data-brand-variant="mark"]');
                    const bands = [...mark.querySelectorAll('linearGradient stop')].map(p => p.getAttribute('stop-color'));
                    return { tone: mark?.dataset?.brandTone, bands };
                }"""
            )
            page.locator('#brand-tone-seg button[data-tone="a3"]').click()
            page.wait_for_timeout(40)
            ok_brand = (
                brand_before["id"] == "scavenger-vulture-v2"
                and brand_before["topSigilOk"]
                and all(brand_before["variantOk"].values())
                and brand_before["lockupOk"]
                and brand_before["nonEmptyCanvas"]
                and brand_before["sameGlyph"]
                and brand_tridomain["tone"] == "tridomain"
                and len(set(brand_tridomain["bands"])) == 3
            )
            record("品牌标识秃鹫 V.02 四档光学尺码与三域切换及Path2D实绘", ok_brand, {"before": brand_before, "tridomain": brand_tridomain})

            # 4.2 Section 08.2 全页统一方案 B 翻页命令栏交互与切页动效校验（攻击 -> 机动 -> 攻击）
            paged_snap = """() => {
                const grid = document.getElementById('v22-paged-cmd-grid');
                const pager = document.getElementById('v22-cmd-pager');
                const cards = [...document.querySelectorAll('#v22-paged-cmd-grid .ui-cmd-wep-card')];
                const utils = [...document.querySelectorAll('#v22-paged-cmd-grid .ui-cmd-util-btn')];
                return {
                    isPartitioned: Boolean(grid?.classList.contains('is-partitioned')),
                    gridHeight: Math.round((grid?.getBoundingClientRect().height || 0) * 10) / 10,
                    cardCount: cards.length,
                    wepIconKinds: cards.map(c => c.querySelector('svg[data-weapon-icon]')?.dataset?.weaponIcon || ''),
                    cardHudIcons: cards.map(c => c.querySelector('svg[data-hud-icon]')?.dataset?.hudIcon || ''),
                    hasDangerT: cards.some(c => c.dataset.cmdKey === 'T' && c.classList.contains('is-danger-cmd')),
                    utilCount: utils.length,
                    utilHudIcons: utils.map(u => u.querySelector('svg[data-hud-icon]')?.dataset?.hudIcon || ''),
                    pagerHasIndicator: Boolean(pager?.classList.contains('has-indicator') && pager?.querySelector('.ui-cmd-pager-indicator')),
                    pages: [...pager.querySelectorAll('[role="tab"]')].map(el => el.dataset.page),
                    pagerIndex: pager?.style?.getPropertyValue('--pager-index')?.trim() || '',
                    pagerTone: pager?.dataset?.activeTone || '',
                    pageDir: grid?.dataset?.cmdPageDir || '',
                };
            }"""
            paged_atk = page.evaluate(paged_snap)
            page.locator('#v22-cmd-pager .ui-cmd-pager-tab[data-page="move"]').click()
            page.wait_for_timeout(80)
            paged_move = page.evaluate(paged_snap)
            page.locator('#v22-cmd-pager .ui-cmd-pager-tab[data-page="attack"]').click()
            page.wait_for_timeout(300)
            paged_back = page.evaluate(paged_snap)
            ok_paged_b = (
                paged_atk["isPartitioned"] is True
                and paged_atk["cardCount"] == 4
                and paged_atk["wepIconKinds"] == ["cannon", "rocket", "missile", "bomb"]
                and paged_atk["utilCount"] == 2
                and paged_atk["utilHudIcons"] == ["flare", "altitude"]
                and paged_atk["pagerHasIndicator"] is True
                and paged_atk["pagerIndex"] == "0"
                and paged_move["isPartitioned"] is True
                and paged_move["cardCount"] == 4
                and paged_move["cardHudIcons"] == ["sprint", "stop", "reset", "evacuate"]
                and paged_move["hasDangerT"] is True
                and paged_move["utilCount"] == 2
                and paged_move["utilHudIcons"] == ["focus", "follow"]
                and paged_move["pagerIndex"] == "1"
                and paged_move["pageDir"] == "down"
                and paged_atk["pages"] == ["attack", "move"]
                and paged_atk["pagerTone"] == paged_move["pagerTone"] == "select"
                and paged_back["pagerIndex"] == "0"
                and paged_back["pageDir"] == "up"
                and abs(paged_atk["gridHeight"] - paged_move["gridHeight"]) <= 1.0
                and abs(paged_atk["gridHeight"] - paged_back["gridHeight"]) <= 1.0
            )
            record("命令栏限攻击、机动两页，双向切页与指示条同步且等高", ok_paged_b, {"attack": paged_atk, "move": paged_move, "back": paged_back})

            # 4.2b Section 08.5 跨页共享载具参数详情组件（三落点同源 + 固定翼去血量燃油制与 Bingo 态）
            page.locator('#v22-vd-unit-seg button[data-vd-unit="plane"]').click()
            page.wait_for_timeout(60)
            vd_plane = page.evaluate(
                """() => {
                    const full = document.querySelector('#v22-vd-full-mount .ui-vd-card');
                    const hov = document.querySelector('#v22-vd-hover-mount .ui-vd-hover');
                    const arm = document.querySelector('#v22-vd-armory-mount .ui-vd-card.is-narrow');
                    const lbl = full?.querySelector('.ui-vd-status-lbl')?.textContent || '';
                    return {
                        fullCh: full?.dataset?.channel || '',
                        hovCh: hov?.dataset?.channel || '',
                        armCh: arm?.dataset?.channel || '',
                        hasFuelLabel: lbl.includes('燃油') && !lbl.includes('HP'),
                        hasBingoTick: Boolean(full?.querySelector('.ui-vd-bingo-tick')),
                        wepCount: full?.querySelectorAll('.ui-vd-wep')?.length || 0,
                    };
                }"""
            )
            page.locator('#v22-vd-bingo-btn').click()
            page.wait_for_timeout(60)
            vd_bingo_on = page.evaluate("Boolean(document.querySelector('#v22-vd-full-mount .ui-vd-card.is-bingo'))")
            page.locator('#v22-vd-unit-seg button[data-vd-unit="ground"]').click()
            page.wait_for_timeout(50)
            ok_vd = (
                vd_plane["fullCh"] == "plane"
                and vd_plane["hovCh"] == "plane"
                and vd_plane["armCh"] == "plane"
                and vd_plane["hasFuelLabel"] is True
                and vd_plane["hasBingoTick"] is True
                and vd_plane["wepCount"] == 4
                and vd_bingo_on is True
            )
            record("跨页共享载具详情卡与悬停精简浮卡（三落点同源+固定翼燃油Bingo态）", ok_vd, {"plane": vd_plane, "bingoOn": vd_bingo_on})

            # 4.3 方案 A 连续八扇区 8 槽战术轮盘同源渲染与兵种/四态切换校验
            page.locator("#v22-wheel").scroll_into_view_if_needed()
            page.wait_for_timeout(80)
            wheel_ground = page.evaluate("window.uiSpec.getWheelMetrics()")
            page.locator('#v22-wheel-unit-seg button[data-unit="plane"]').click()
            page.locator('#v22-wheel-state-seg button[data-wstate="cooling"]').click()
            page.wait_for_timeout(60)
            wheel_plane_cd = page.evaluate("window.uiSpec.getWheelMetrics()")
            page.locator('#v22-wheel-state-seg button[data-wstate="disabled"]').click()
            page.wait_for_timeout(60)
            wheel_plane_dis = page.evaluate("window.uiSpec.getWheelMetrics()")
            page.locator('#v22-wheel-unit-seg button[data-unit="mixed"]').click()
            page.locator('#v22-wheel-state-seg button[data-wstate="normal"]').click()
            page.wait_for_timeout(60)
            wheel_mixed = page.evaluate("window.uiSpec.getWheelMetrics()")
            page.locator('#v22-wheel-unit-seg button[data-unit="ground"]').click()
            page.wait_for_timeout(40)
            ok_wheel = (
                wheel_ground["hasSvg"]
                and wheel_ground["slotCount"] == 8
                and wheel_ground["activeCount"] >= 1
                and wheel_ground["emptyCount"] == 2
                and wheel_ground["hasCenter"]
                and wheel_ground["clampCornerOk"]
                and wheel_plane_cd["emptyCount"] == 0
                and wheel_plane_cd["coolingCount"] >= 1
                and wheel_plane_dis["disabledCount"] >= 1
                and wheel_mixed["emptyCount"] == 4
            )
            record(
                "方案A连续八扇区战术轮盘同源渲染及兵种四态与边角内推校验",
                ok_wheel,
                {"ground": wheel_ground, "plane_cd": wheel_plane_cd, "plane_dis": wheel_plane_dis, "mixed": wheel_mixed},
            )

            # 5. 直边仪表、材质切换与帧率状态。
            page.locator("#v22-topbar-tri-card").scroll_into_view_if_needed()
            page.wait_for_timeout(80)
            glass_default = page.evaluate("window.uiSpec.getHudGlassMetrics()")
            page.locator('#v22-topbar-glass-seg button[data-glass="solid"]').click()
            page.wait_for_timeout(40)
            glass_solid = page.evaluate("window.uiSpec.getHudGlassMetrics()")
            page.locator('#v22-topbar-glass-seg button[data-glass="glass"]').click()
            page.wait_for_timeout(40)
            glass_restored = page.evaluate("window.uiSpec.getHudGlassMetrics()")
            fps_states = []
            for fps_key in ("warn", "low", "good"):
                page.locator(f'#v22-topbar-fps-seg button[data-tb-fps="{fps_key}"]').click()
                page.wait_for_timeout(40)
                fps_states.append(page.evaluate("() => ({ text: document.getElementById('v22-tb-fps-demo')?.textContent?.trim(), cls: document.getElementById('v22-tb-fps-demo')?.className || '' })"))
            ok_topbar_fps = (
                glass_default["hudGlassMode"] == "glass"
                and "blur(10px)" in glass_default["notchBeforeBlur"]
                and all(state["railStraight"] for state in (glass_default, glass_solid, glass_restored))
                and "blur(10px)" in glass_default["toastBlur"]
                and "blur(10px)" in glass_default["triggerBlur"]
                and glass_solid["hudGlassMode"] == "solid"
                and glass_solid["notchBeforeBlur"] == "none"
                and glass_solid["toastBlur"] == "none"
                and glass_solid["triggerBlur"] == "none"
                and glass_restored["hudGlassMode"] == "glass"
                and "blur(10px)" in glass_restored["notchBeforeBlur"]
                and fps_states[0]["text"] == "46FPS" and "is-warn" in fps_states[0]["cls"]
                and fps_states[1]["text"] == "24FPS" and "is-low" in fps_states[1]["cls"]
                and fps_states[2]["text"] == "142FPS" and "is-good" in fps_states[2]["cls"]
            )
            record(
                "直边仪表条 L1 毛玻璃与实底切换及 FPS 三档联动正常",
                ok_topbar_fps,
                {"fps": fps_states, "glass_default": glass_default, "glass_solid": glass_solid, "glass_restored": glass_restored},
            )
            page.locator("#v22-topbar-tri-card").screenshot(path=str(out_dir / "04-直边仪表条.png"))

            # 旧控件也不能藏在折叠区或切换分类后动态生成。
            retired = page.locator(
                "#debug-drawer, .ui-cat-rail, .ui-cmd-slot, .ui-capsule, .ui-command-list, .ui-cap-bar, "
                "#v22-sfx-toggle, [data-sfx], .ui-sweep-list, .ui-sweep-row, .ui-cmd-blade, .ui-pause-grid, "
                ".ui-pause-blade, .ui-pause-sitrep-blade, .ui-deploy-cargo-bar, .ui-portrait-cargo-stepper, "
                ".ui-portrait-add-btn, .ui-portrait-airdrop, #v22-deploy-inspect-deal"
            )
            record("规范台不挂载已弃用的界面示例", retired.count() == 0)
            audio = page.get_by_role("switch", name="引擎与无线电开关")
            audio_pref = "window.uiSpec.getV22CombatHudMetrics().vehicleAudioEnabled"
            initial_audio = page.evaluate(audio_pref)
            audio.click()
            toggled = page.evaluate(audio_pref)
            audio.click()
            record("引擎与无线电偏好仍可切换和恢复", toggled is not initial_audio
                   and page.evaluate(audio_pref) is initial_audio
                   and audio.get_attribute("aria-checked") == str(initial_audio).lower())
            drawer = page.locator("#v22-topbar-drawer-btn")
            drawer.click()
            shortcuts = page.locator("#v22-tb-drawer-cluster.is-open .ui-topbar-sat")
            record("系统抽屉保留三个直边快捷按钮", shortcuts.count() == 3 and shortcuts.evaluate_all(
                "els => els.every(el => getComputedStyle(el).borderRadius === '0px')"))
            drawer.click()
            trigger = page.locator("#v22-deploy-trigger-demo")
            trigger.click()
            page.locator("#v22-deploy-tray-demo").wait_for(state="hidden")
            record("增援面板收起后显示呼叫入口", trigger.get_attribute("aria-expanded") == "false"
                   and trigger.locator('svg[data-hud-icon="airdrop"]').count() == 1)
            trigger.click()
            page.locator('#v22-deploy-cat-demo [data-demo-cat="ground"]').click()
            cards = page.locator("#v22-deploy-cards-demo .ui-portrait-card")
            record("地面分类保留两张载具卡和速览入口", cards.count() == 2
                   and cards.locator(".ui-portrait-info-btn").count() == 2 and retired.count() == 0)
            cards.first.locator(".ui-portrait-info-btn").click()
            page.locator("#v22-deploy-inspect-pick").click()
            record("速览可进入地图选点", cards.first.evaluate("el => el.classList.contains('is-picking')")
                   and "M1A2" in page.locator("#v22-deploy-pick-title-demo").inner_text())
            qty = page.locator("#v22-deploy-qty-seg-demo")
            qty.locator('[data-demo-qty="1"]').click()
            record("选点保留投送数量选择及上限", qty.locator(".active").get_attribute("data-demo-qty") == "1"
                   and qty.locator(".ui-deploy-qty-aircraft").inner_text() == "数量 ×1"
                   and qty.locator('[data-demo-qty="3"]').is_disabled())
            page.locator("#v22-deploy-pick-back-demo").click()
            page.locator('#v22-deploy-cat-demo [data-demo-cat="air"]').click()
            record("空中分类保留整备状态且不挂载弃用控件", cards.count() == 4
                   and cards.locator(".ui-portrait-cd").count() == 1 and retired.count() == 0)
            page.locator('#v22-deploy-cat-demo [data-demo-cat="all"]').click()
            record("返回增援面板后恢复完整目录", cards.count() == 6 and retired.count() == 0
                   and page.evaluate("window.uiSpec.getV22ComponentsReady()"))

            # 6. 540p 双层分离高清沙盒与固定翼无地面双环验证
            page.locator("#sec-sandbox").scroll_into_view_if_needed()
            page.wait_for_timeout(120)
            before_sb = page.evaluate("window.uiSpec.getSandboxMetrics()")
            page.locator("#sandbox-pixel-toggle").click()
            page.wait_for_timeout(120)
            after_sb = page.evaluate("window.uiSpec.getSandboxMetrics()")
            dual_layer_ok = (
                not before_sb["pixelSim"]
                and after_sb["pixelSim"]
                and after_sb["groundCanvasHeight"] == 540
                and after_sb["vehicleCanvasHeight"] == 540
                and after_sb["airCanvasWidth"] == after_sb["stageCssWidth"] * 2
                and not before_sb["planeRingVisible"]
                and not after_sb["planeRingVisible"]
            )
            record("540p微缩模拟下UI标绘层保持原生DPR高清且固定翼无地面双环", dual_layer_ok, {"before": before_sb, "after": after_sb})
            page.screenshot(path=str(out_dir / "05-沙盒双层高清对照.png"))

            # 7. 密集编队车底锚定防叠字、悬停展开与 Tab 循环验证
            page.locator("#sec-cluster").scroll_into_view_if_needed()
            page.evaluate("window.uiSpec.setClusterSpacing(8)")
            page.wait_for_timeout(100)
            dense = page.evaluate("window.uiSpec.getClusterMetrics()")
            has_degraded = any(r["mode"] in ("compact", "dimmed") for r in dense["rows"])
            anchors_fixed = all(not r["anchorMoved"] for r in dense["rows"])
            compact_target = next((r["id"] for r in dense["rows"] if r["mode"] == "compact"), None)
            hovered_expanded = False
            if compact_target:
                page.locator(f'#cluster-ui-layer .ground-mark[data-cluster-id="{compact_target}"]').hover(force=True)
                page.wait_for_timeout(80)
                after_hover = page.evaluate("window.uiSpec.getClusterMetrics()")
                row = next((r for r in after_hover["rows"] if r["id"] == compact_target), None)
                hovered_expanded = bool(row and row["mode"] == "full")
            before_sel = page.evaluate("window.uiSpec.getClusterMetrics().selectedId")
            page.locator("#cluster-stage").focus()
            page.keyboard.press("Tab")
            after_sel = page.evaluate("window.uiSpec.getClusterMetrics().selectedId")
            record(
                "密集编队车底锚定不跳槽、紧凑降级、悬停展开及Tab循环",
                has_degraded and anchors_fixed and hovered_expanded and before_sel != after_sel,
                {
                    "has_degraded": has_degraded,
                    "anchors_fixed": anchors_fixed,
                    "compact_target": compact_target,
                    "hovered_expanded": hovered_expanded,
                    "before_sel": before_sel,
                    "after_sel": after_sel,
                },
            )
            page.screenshot(path=str(out_dir / "06-密集防叠字试验.png"))

            # 8. 定制战术下拉同源交互、底沿自动 .is-dropup 与严格 LIFO ESC
            page.evaluate(
                """() => {
                    const trig = document.querySelector('#scale-roe-select .ui-select-trigger');
                    const r = trig.getBoundingClientRect();
                    window.scrollTo(0, Math.max(0, window.scrollY + r.bottom - (window.innerHeight - 90)));
                }"""
            )
            page.wait_for_timeout(120)
            roe_trig = page.locator("#scale-roe-select .ui-select-trigger")
            roe_trig.click()
            dropup_state = page.evaluate(
                """() => {
                    const box = document.getElementById('scale-roe-select');
                    const menu = box.querySelector('.ui-select-menu');
                    const rect = menu.getBoundingClientRect();
                    return {
                        isOpen: box.classList.contains('is-open'),
                        isDropup: box.classList.contains('is-dropup'),
                        menuVisible: !menu.hidden,
                        inViewport: rect.top >= 0 && rect.bottom <= window.innerHeight,
                    };
                }"""
            )
            page.locator('#scale-roe-select .ui-select-option[data-val="return"]').click()
            selected_after_click = page.evaluate("document.getElementById('scale-roe-select').value")
            roe_trig.click()
            page.keyboard.press("Escape")
            esc_closed = page.evaluate(
                """() => {
                    const box = document.getElementById('scale-roe-select');
                    return !box.classList.contains('is-open') && box.querySelector('.ui-select-menu').hidden === true;
                }"""
            )
            record(
                "定制战术下拉同源交互、自动向上弹出与LIFO ESC优先收起",
                dropup_state["isOpen"]
                and dropup_state["isDropup"]
                and dropup_state["menuVisible"]
                and dropup_state["inViewport"]
                and selected_after_click == "return"
                and esc_closed,
                {"dropup_state": dropup_state, "selected_after_click": selected_after_click, "esc_closed": esc_closed},
            )

            # 9. 三档原生物理尺码无损放大验证（compact < lg < xl 且零 transform:scale）
            page.locator("#sec-hud-scale").scroll_into_view_if_needed()
            page.wait_for_timeout(100)
            scale_samples = {}
            for sz in ("compact", "lg", "xl"):
                page.locator(f'#spec-size-seg button[data-size="{sz}"]').click()
                page.wait_for_timeout(80)
                scale_samples[sz] = page.evaluate("window.uiSpec.getHudScaleMetrics()")
            scale_ok = (
                scale_samples["compact"]["btnHeight"] < scale_samples["lg"]["btnHeight"] < scale_samples["xl"]["btnHeight"]
                and scale_samples["compact"]["cmdHeight"] < scale_samples["lg"]["cmdHeight"] < scale_samples["xl"]["cmdHeight"]
                and scale_samples["compact"]["selectHeight"] < scale_samples["lg"]["selectHeight"] < scale_samples["xl"]["selectHeight"]
                and all(m["stageTransform"] == "none" for m in scale_samples.values())
                and page.evaluate("""() => {
                    const rect = id => document.getElementById(id).getBoundingClientRect();
                    const radar = rect('scale-demo-minimap');
                    const launch = rect('scale-demo-btn');
                    return radar.left > launch.right && radar.bottom <= rect('scale-cmd-shell').top;
                }""")
            )
            record("三档原生物理尺码严格递增且零transform缩放", scale_ok, scale_samples)
            page.screenshot(path=str(out_dir / "07-三档物理尺码与HUD骨架.png"))

            # 10. V3.0 物理弹力流体动效实验室、enhanceSegmentedFlip 与 toggleOverlayMotion 可中断退场验证
            page.locator("#sec-motion-lab").scroll_into_view_if_needed()
            page.wait_for_timeout(120)
            page.locator('#v23-flip-strip button[data-mode="airstrike"]').click()
            page.locator("#v23-toggle-drawer").click()
            page.locator("#v23-toggle-modal").click()
            page.locator('#v23-motion-seg button[data-motion="esports"]').click()
            page.wait_for_timeout(120)
            m_esports = page.evaluate("window.uiSpec.getV23MotionMetrics()")
            page.locator('#v23-motion-seg button[data-motion="spring"]').click()
            page.wait_for_timeout(120)
            m_spring = page.evaluate("window.uiSpec.getV23MotionMetrics()")

            # 10.1 验证 toggleOverlayMotion：打开 -> 触发快撤(.is-leaving) -> 半途打断重开 -> 最终关闭 hidden=true
            overlay_probe = page.evaluate(
                """() => {
                    window.uiSpec.toggleDemoOverlayModal(true);
                    const opened = window.uiSpec.getV23MotionMetrics();
                    window.uiSpec.toggleDemoOverlayModal(false);
                    const leaving = window.uiSpec.getV23MotionMetrics();
                    window.uiSpec.toggleDemoOverlayModal(true);
                    const interrupted = window.uiSpec.getV23MotionMetrics();
                    window.uiSpec.toggleDemoOverlayModal(false);
                    return { opened, leaving, interrupted };
                }"""
            )
            page.wait_for_timeout(320)
            overlay_after = page.evaluate("window.uiSpec.getV23MotionMetrics()")

            motion_ok = (
                m_esports["motionLevel"] == "esports"
                and m_spring["motionLevel"] == "spring"
                and "1.28" in m_spring["easeEnter"]
                and m_spring["drawerOpen"] is True
                and m_spring["modalOpen"] is True
                and m_spring["flipInkWidth"] > 40
                and m_spring["motionSegFlipEnhanced"] is True
                and m_spring["slowSegFlipEnhanced"] is True
                and m_esports["motionSegFlipX"] > m_spring["motionSegFlipX"]
                and m_spring["motionSegFlipW"] > 40
                and overlay_probe["opened"]["overlayBackdropHidden"] is False
                and overlay_probe["opened"]["overlayBackdropLeaving"] is False
                and overlay_probe["leaving"]["overlayBackdropHidden"] is False
                and overlay_probe["leaving"]["overlayBackdropLeaving"] is True
                and overlay_probe["interrupted"]["overlayBackdropHidden"] is False
                and overlay_probe["interrupted"]["overlayBackdropLeaving"] is False
                and overlay_after["overlayBackdropHidden"] is True
                and overlay_after["overlayBackdropLeaving"] is False
            )
            record(
                "V3.0动效实验室FLIP分段滑块与toggleOverlayMotion可中断退场",
                motion_ok,
                {"esports": m_esports, "spring": m_spring, "overlay_probe": overlay_probe, "overlay_after": overlay_after},
            )
            page.screenshot(path=str(out_dir / "09-V3_0动效实验室.png"))

            page.evaluate("window.scrollTo(0, 0)")
            page.wait_for_timeout(100)
            page.screenshot(path=str(out_dir / "01-规范页首屏全貌.png"), full_page=False)

            record("控制台与页面零报错", len(report["errors"]) == 0, report["errors"])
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
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="活体规范台所在服务根地址（默认 8800 主端口）")
    parser.add_argument("--channel", choices=["chrome", "msedge", "both"], default="both")
    parser.add_argument("--out-base", default=str(OUTPUT_ROOT), help="输出根目录")
    parser.add_argument("--run", required=True, help="本轮独立输出目录名（禁止覆盖既有目录）")
    args = parser.parse_args()
    if Path(args.run).name != args.run or not args.run:
        raise ValueError("--run 只接受单个目录名")

    out_base = Path(args.out_base)
    if not out_base.is_absolute():
        out_base = ROOT / out_base
    run_root = out_base / args.run
    if run_root.exists():
        raise FileExistsError(f"输出目录已存在，拒绝覆盖：{run_root.relative_to(ROOT).as_posix()}")

    expected_sha = compute_expected_source_sha()
    base_url = args.base_url.rstrip("/")
    channels = ["chrome", "msedge"] if args.channel == "both" else [args.channel]
    summary = {"run": args.run, "base_url": base_url, "expected_source_sha256": expected_sha, "channels": {}}
    for ch in channels:
        report = run_browser(ch, run_root / ch, expected_sha, base_url)
        summary["channels"][ch] = {"passed": report["passed"], "checks": len(report["checks"])}

    (run_root / "汇总摘要.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
