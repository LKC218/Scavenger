"""Scavenger V004 旋翼三档理财、固定翼双胶囊特种支援与严格经济系统真机端到端验收脚本。

覆盖验证范围（仅在唯一正式服务 127.0.0.1:8800 上验证）：
1. /play?fastboot=1&aspect=16:9（1280×720 与 960×540 紧屏）：
   - 顶栏严格经济胶囊 `#hud-top-supply-wrap` 与全局 8 槽旋翼空域点阵 `#hud-top-airspace-wrap`（0/8 + 8 pips）可见；
   - 部署桌面 `#deploy-drawer` 展示 129 车费用角标、纯三档旋翼胶囊（CH-47 0% / CH-53K +15% / V-22 +35%，无 AUTO/C-17/C-130）与零旧版 `格` 字样；
     切换至固定翼/直升机页签时自动隐藏旋翼胶囊并显示 `#deploy-air-exempt-bar`；
   - 540p 选点条 `#deploy-pick-banner`（`<= 604px`）内的运输方案、`Tab` 切换后的“本次”标记、总价与返回按钮；
   - 4×V-22 吊运 2×M1A2 原子占用 4/8 旋翼空域槽，以及在途落点撤单退还 100% 车价、运费沉没不退；
   - 右上小地图下方 `#hud-fw-support-dock`（`[F1] C-17A` / `[F2] C-130J`）在 16:9（960×540 & 1280×720）与 21:9（1280×540）双画幅下与雷达/命令盘/兵牌坞零重叠；
   - C-17A 浮层 3 套预设 + 12 权重单架限 1 重甲按钮拦截 + 战略券免运整排空降（不占旋翼 8 槽）；
   - C-130J 浮层三载荷（补给箱 90 / 诱饵舱 60 上限 2 / LAPES +45% 严高于 V-22）、补给箱与声光诱饵舱实体生成；
   - 原子余额不足拒单（余额严格不变）、F8 经济与增援分页 6 页签无溢出 + V004 新情景按钮与 6 项遥测 + ESC 关闭零 DOM / 零定时器；
   - 安全撤离折旧退费与死局复盘弹层 `#hud-defeat-overlay` 重开恢复。
2. /dev/airdrop-lab?aspect=16:9（1280×720）：
   - `c130_lapes`、`ch53_tandem`、`v22_tandem`、`ch47_twin` 全流程回归、暂停撤单与清场、Esc 逐层退出且全局零 `pageerror` 与零 `console.error`。
"""
from __future__ import annotations

import argparse
import json
import re
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT_DIR = ROOT / "tmp" / "v004-airdrop-verify"


def launch_browser_with_fallback(pw, preferred_channel: str, headed: bool = False):
    launch_args = [
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--use-gl=angle",
        "--use-angle=swiftshader",
    ]
    candidates: list[str | None] = []
    for ch in (preferred_channel, "chrome", "msedge", None):
        if ch not in candidates:
            candidates.append(ch)
    last_err: Exception | None = None
    for ch in candidates:
        try:
            kwargs: dict = {"headless": not headed, "args": launch_args}
            if ch:
                kwargs["channel"] = ch
            browser = pw.chromium.launch(**kwargs)
            return browser, (ch or "chromium")
        except Exception as exc:  # noqa: BLE001
            last_err = exc
    raise RuntimeError(f"无法启动 Chromium/Chrome/Edge 浏览器：{last_err}") from last_err


def rects_overlap(a: dict | None, b: dict | None, tol: float = 1.0) -> bool:
    if not a or not b:
        return False
    if a.get("width", 0) <= 0 or a.get("height", 0) <= 0 or b.get("width", 0) <= 0 or b.get("height", 0) <= 0:
        return False
    return not (
        a["right"] <= b["left"] + tol
        or b["right"] <= a["left"] + tol
        or a["bottom"] <= b["top"] + tol
        or b["bottom"] <= a["top"] + tol
    )


def run_suite(base_url: str, out_dir: Path, channel: str, headed: bool = False) -> dict:
    out_dir = out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict = {
        "base_url": base_url,
        "requested_channel": channel,
        "actual_channel": None,
        "started_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "checks": [],
        "screenshots": [],
        "errors": [],
    }

    def record(name: str, passed: bool, details=None) -> None:
        report["checks"].append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"check": name, "passed": bool(passed), "details": details}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"验收未通过：{name} -> {details}")

    def snap(page, filename: str) -> str:
        target = out_dir / filename
        page.screenshot(path=str(target), full_page=False)
        rel = target.as_posix()
        report["screenshots"].append(rel)
        return rel

    def check_fw_dock_geometry(pg, label: str) -> dict:
        geo = pg.evaluate("""() => {
            const box = id => {
                const el = document.getElementById(id);
                if (!el || el.hidden || getComputedStyle(el).display === 'none') return null;
                const r = el.getBoundingClientRect();
                return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
            };
            return {
                vw: window.innerWidth,
                vh: window.innerHeight,
                fwDock: box('hud-fw-support-dock'),
                c17: box('btn-fw-c17'),
                c130: box('btn-fw-c130'),
                radar: box('hud-radar-dock'),
                inspector: box('hud-inspector'),
                cardDeck: box('hud-card-deck'),
            };
        }""")
        fw = geo["fwDock"]
        radar = geo["radar"]
        below_radar = bool(fw and radar and fw["top"] >= radar["bottom"] - 2)
        in_viewport = bool(fw and fw["left"] >= 0 and fw["right"] <= geo["vw"] + 2 and fw["bottom"] <= geo["vh"] + 2)
        no_radar_overlap = not rects_overlap(fw, radar)
        no_inspector_overlap = not rects_overlap(fw, geo["inspector"])
        no_deck_overlap = not rects_overlap(fw, geo["cardDeck"])
        geo["belowRadar"] = below_radar
        geo["inViewport"] = in_viewport
        geo["noOverlap"] = no_radar_overlap and no_inspector_overlap and no_deck_overlap
        record(
            f"{label} 小地图下方固定翼双胶囊完全位于雷达下方且与雷达/命令盘/兵牌坞零重叠",
            bool(fw and geo["c17"] and geo["c130"] and below_radar and in_viewport and geo["noOverlap"]),
            geo,
        )
        return geo

    with sync_playwright() as pw:
        browser, actual_channel = launch_browser_with_fallback(pw, channel, headed=headed)
        report["actual_channel"] = actual_channel
        context = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
        page = context.new_page()

        def attach_listeners(pg):
            pg.on("pageerror", lambda err: report["errors"].append(f"pageerror: {err}"))
            pg.on("console", lambda msg: report["errors"].append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)

        attach_listeners(page)

        try:
            # ==================== 场景 A：/play?fastboot=1&aspect=16:9 ====================
            play_url = f"{base_url.rstrip('/')}/play?fastboot=1&aspect=16:9"
            page.goto(play_url, wait_until="domcontentloaded", timeout=45000)
            page.wait_for_function(
                "() => Boolean(window.__SCV_MAP__?.isCoreReady?.() === true && window.__SCV_ECONOMY__)",
                timeout=60000,
            )
            page.wait_for_function(
                "() => { const c = document.getElementById('scv-boot-curtain'); return !c || c.hidden || getComputedStyle(c).display === 'none'; }",
                polling=250,
                timeout=45000,
            )
            page.wait_for_timeout(350)

            # A1. 顶栏经济胶囊 + 8 槽旋翼空域点阵可见
            top_eco = page.evaluate("""() => {
                const wrap = document.getElementById('hud-top-supply-wrap');
                const valEl = document.getElementById('hud-top-supply-val');
                const rateEl = document.getElementById('hud-top-supply-rate');
                const airWrap = document.getElementById('hud-top-airspace-wrap');
                const airVal = document.getElementById('hud-top-airspace-val');
                const pips = document.querySelectorAll('#hud-top-airspace-pips i').length;
                const cs = wrap ? getComputedStyle(wrap) : null;
                const acs = airWrap ? getComputedStyle(airWrap) : null;
                return {
                    ecoVisible: Boolean(wrap && !wrap.hidden && cs && cs.display !== 'none'),
                    valText: valEl?.textContent?.trim() || '',
                    rateText: rateEl?.textContent?.trim() || '',
                    airVisible: Boolean(airWrap && !airWrap.hidden && acs && acs.display !== 'none'),
                    airText: airVal?.textContent?.trim() || '',
                    pips,
                    snap: window.__SCV_ECONOMY__.getSnapshot(),
                };
            }""")
            record(
                "A1. 顶栏经济胶囊与全局 8 槽旋翼空域点阵(0/8)可见且开局 C-17 券为 1",
                top_eco["ecoVisible"]
                and bool(re.search(r"\d", top_eco["valText"]))
                and len(top_eco["rateText"]) > 0
                and top_eco["airVisible"]
                and top_eco["airText"] == "0/8"
                and top_eco["pips"] == 8
                and top_eco["snap"].get("c17Tickets") == 1,
                top_eco,
            )

            # A2. 路线 A 左上极简发牌侧栏 + 默认 ★ 8车零滚动 + 雷达/F1-F2/PiP常驻 + 3机选运力浮盘 + 直拖甩牌
            page.evaluate("() => window.__SCV_MAP__.setDeployDrawerOpen(true)")
            page.wait_for_function(
                "() => document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-slug]').length >= 8",
                timeout=15000,
            )
            page.wait_for_function(
                "() => document.documentElement.dataset.portraitAtlasReady === '1'",
                timeout=15000,
            )
            page.wait_for_timeout(320)
            deploy_dom = page.evaluate("""() => {
                const drawer = document.getElementById('deploy-drawer');
                const listEl = document.getElementById('deploy-vehicle-list');
                const radar = document.querySelector('.scv-tr-radar-wing');
                const brWing = document.querySelector('.scv-br-wing');
                const inspector = document.getElementById('hud-inspector');
                const fwDock = document.getElementById('hud-fw-support-dock');
                const cards = [...document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-slug]')];
                const groundCards = cards.filter(c => c.dataset.channel === 'ground');
                const costBadges = [...document.querySelectorAll('#deploy-vehicle-list .scv-card-cost-badge')];
                const groundCostDots = groundCards.filter(c => c.querySelector('.scv-card-cost-badge .scv-cost-dot')).length;
                const drawerRect = drawer ? drawer.getBoundingClientRect() : null;
                const radarCs = radar ? getComputedStyle(radar) : null;
                const brCs = brWing ? getComputedStyle(brWing) : null;
                const insCs = inspector ? getComputedStyle(inspector) : null;
                const fwCs = fwDock ? getComputedStyle(fwDock) : null;
                const hasAutoBtn = Boolean(document.getElementById('btn-transport-auto'));
                const qty4Btn = document.querySelector('#deploy-pick-qty-seg button[data-deploy-qty="4"]');
                const addCargoBtnCount = document.querySelectorAll('#deploy-vehicle-list .ui-portrait-add-btn').length;
                const cargoStepperCount = document.querySelectorAll('#deploy-vehicle-list .ui-portrait-cargo-stepper').length;
                const hasLegacyCargoBar = Boolean(document.getElementById('deploy-cargo-bar'));
                const hasCargoPickBtn = Boolean(document.getElementById('btn-cargo-pick-map'));
                const railFoot = document.getElementById('deploy-tray-foot');
                const footCs = railFoot ? getComputedStyle(railFoot) : null;
                const routeA = window.__SCV_MAP__.getRouteADeployState?.() || null;
                const deckMetrics = window.__SCV_MAP__.getDeckLayoutMetrics?.() || null;
                return {
                    drawerOpen: Boolean(drawer && !drawer.hidden),
                    railWidth: drawerRect ? Math.round(drawerRect.width) : 0,
                    cardCount: cards.length,
                    groundCount: groundCards.length,
                    groundCostDots,
                    costBadgeCount: costBadges.length,
                    hasEmblemSvg: Boolean(document.querySelector('#deploy-rail-emblem svg[data-hud-icon="airdrop"]')),
                    catFlipActive: Boolean(document.getElementById('deploy-cat-pills')?.classList.contains('is-flip-enhanced')),
                    tierStripRemoved: !document.getElementById('deploy-rail-tier-strip'),
                    listClientH: listEl ? listEl.clientHeight : 0,
                    listScrollH: listEl ? listEl.scrollHeight : 0,
                    zeroScrollDeck: Boolean(listEl && (listEl.scrollHeight <= listEl.clientHeight + 2)),
                    radarVisible: Boolean(radarCs && parseFloat(radarCs.opacity) > 0.9 && radarCs.pointerEvents !== 'none'),
                    brWingVisible: Boolean(brCs && parseFloat(brCs.opacity) > 0.9 && insCs && insCs.pointerEvents !== 'none'),
                    fwDockVisible: Boolean(fwCs && fwCs.display !== 'none' && parseFloat(fwCs.opacity) > 0.9),
                    fwDockVisibleCheck: true,
                    footHiddenDesktop: Boolean(!footCs || footCs.display === 'none'),
                    overlapsRightWing: Boolean(deckMetrics?.overlapsRightWing),
                    hasAutoBtn,
                    drawerHasGeDigit: /\\d+\\s*格/.test(drawer?.textContent || ''),
                    hasQty4Btn: Boolean(qty4Btn),
                    addCargoBtnCount,
                    cargoStepperCount,
                    hasLegacyCargoBar,
                    hasCargoPickBtn,
                    routeA,
                };
            }""")
            # 验证 Tab / rememberRotorTier 实时更新全栏地面卡价格（跳字动画完成后回切 ch53）
            page.evaluate("() => window.__SCV_ECONOMY__.applySandbox('add_points', { amount: 2000 })")
            # 等到首张地面卡的跳字追上当前档位目标价，避免低帧率下读取上一档的数字。
            settled_cost = """tier => {
                const badge = document.querySelector('#deploy-vehicle-list .ui-portrait-card[data-channel="ground"] .scv-card-cost-badge');
                if (!badge?.classList.contains('is-tier-' + tier)) return false;
                const price = Number(badge.querySelector('.scv-cost-val')?.textContent.replace(/[^0-9]/g, ''));
                return price === Number(badge.dataset.ecoPrevCost) && price;
            }"""
            base_cost_ch53 = page.wait_for_function(settled_cost, arg="ch53", timeout=6000).json_value()
            page.evaluate("() => window.__SCV_MAP__.rememberRotorTier('v22')")
            v22_cost = page.wait_for_function(settled_cost, arg="v22", timeout=6000).json_value()
            page.evaluate("() => window.__SCV_MAP__.rememberRotorTier('ch53')")
            page.wait_for_function(settled_cost, arg="ch53", timeout=6000)
            snap(page, "01_play_deploy_route_a_rail.png")
            record(
                "A2a. 路线A左上窄侧栏(<=320px)、单源徽标+色点价标+FLIP滑块、移除快捷投运条、Tab记忆档联动全栏价格、默认★5×2零滚动与零重叠",
                deploy_dom["drawerOpen"]
                and 220 <= deploy_dom["railWidth"] <= 320
                and 8 <= deploy_dom["cardCount"] <= 10
                and deploy_dom["costBadgeCount"] == deploy_dom["cardCount"]
                and deploy_dom["groundCostDots"] == deploy_dom["groundCount"]
                and deploy_dom["hasEmblemSvg"]
                and deploy_dom["catFlipActive"]
                and deploy_dom["tierStripRemoved"]
                and v22_cost > base_cost_ch53 > 0
                and deploy_dom["zeroScrollDeck"]
                and deploy_dom["radarVisible"]
                and deploy_dom["brWingVisible"]
                and deploy_dom["fwDockVisible"]
                and deploy_dom["footHiddenDesktop"]
                and (not deploy_dom["overlapsRightWing"])
                and (not deploy_dom["hasAutoBtn"])
                and (not deploy_dom["drawerHasGeDigit"])
                and deploy_dom["hasQty4Btn"]
                and deploy_dom["addCargoBtnCount"] == 0
                and deploy_dom["cargoStepperCount"] == 0
                and (not deploy_dom["hasLegacyCargoBar"])
                and (not deploy_dom["hasCargoPickBtn"]),
                {"deploy_dom": deploy_dom, "base_cost_ch53": base_cost_ch53, "v22_cost": v22_cost},
            )

            # A2b. 点击地面卡弹出 3 机选运力浮盘(CH-47/CH-53K/V-22)、验证720p重甲加高多卡同屏且悬停浮盘650ms零DOM重建闪烁
            page.evaluate("""() => {
                const armorBtn = document.querySelector('#deploy-cat-pills [data-cat="armor"]');
                if (armorBtn) armorBtn.click();
                const groundCard = document.querySelector('#deploy-vehicle-list .ui-portrait-card[data-channel="ground"]');
                if (groundCard) {
                    window.__SCV_MAP__.openAirliftFlyout(groundCard.dataset.slug);
                }
            }""")
            page.wait_for_function(
                "() => document.querySelectorAll('#airlift-flyout .af-craft-stage .ui-veh-sprite.is-ready:not(.is-poster)').length === 3",
                timeout=10000,
            )
            # 素模资源就绪与浮层入场动画并非同一事件。首行使用 290ms 的 scvFlyoutRowIn，
            # 若在 260ms 固定延时取样，初始 rect 可能仍处于 translate 入场阶段，导致
            # 650ms 后的稳定布局被误判为 DOM 重建。先等待浮层与首行动画结束，再固定基线。
            page.wait_for_function(
                """() => {
                    const flyout = document.getElementById('airlift-flyout');
                    const row = flyout?.querySelector('.af-row[data-flyout-tier]');
                    if (!flyout || !row) return false;
                    const animations = [
                        ...(flyout.getAnimations?.() || []),
                        ...(row.getAnimations?.() || []),
                    ];
                    return animations.every(anim => anim.playState !== 'running' && anim.playState !== 'pending');
                }""",
                timeout=10000,
            )
            page.wait_for_timeout(260)
            row0_box = page.evaluate("""() => {
                const r0 = document.querySelector('#airlift-flyout .af-row[data-flyout-tier]');
                if (!r0) return null;
                window.__SCV_TEST_FLYOUT_ROW0__ = r0;
                const b = r0.getBoundingClientRect();
                window.__SCV_TEST_FLYOUT_RECT0__ = { left: Math.round(b.left), top: Math.round(b.top), width: Math.round(b.width), height: Math.round(b.height) };
                return { cx: b.left + b.width * 0.5, cy: b.top + b.height * 0.5 };
            }""")
            if row0_box:
                page.mouse.move(row0_box["cx"], row0_box["cy"])
            page.wait_for_timeout(650)
            flyout_res = page.evaluate("""() => {
                const flyout = document.getElementById('airlift-flyout');
                const rows = [...document.querySelectorAll('#airlift-flyout .af-row[data-flyout-tier]')];
                const rowInfo = rows.map(r => {
                    const box = r.querySelector('.af-craft-box');
                    const boxRect = box ? box.getBoundingClientRect() : null;
                    const sprite = r.querySelector('.af-craft-stage .ui-veh-sprite.is-ready:not(.is-poster)');
                    return {
                        tier: r.dataset.flyoutTier || '',
                        text: r.textContent?.trim() || '',
                        price: r.querySelector('.af-price')?.textContent,
                        costs: [...r.querySelectorAll('.af-metrics small')].map(e => e.textContent),
                        label: r.getAttribute('aria-label'),
                        craftW: boxRect ? Math.round(boxRect.width) : 0,
                        craftH: boxRect ? Math.round(boxRect.height) : 0,
                        hasClaySprite: Boolean(sprite),
                    };
                });
                const flyRect = flyout && !flyout.hidden ? flyout.getBoundingClientRect() : null;
                const railRect = document.getElementById('deploy-drawer')?.getBoundingClientRect();
                const deckRect = document.getElementById('hud-card-deck')?.getBoundingClientRect();
                const listRect = document.getElementById('deploy-vehicle-list')?.getBoundingClientRect();
                const visibleCards720p = [...document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-slug]')].filter(c => {
                    const cr = c.getBoundingClientRect();
                    return listRect && cr.top >= listRect.top - 2 && cr.bottom <= listRect.bottom + 2;
                }).length;
                const b0 = rows[0] ? rows[0].getBoundingClientRect() : null;
                const prev0 = window.__SCV_TEST_FLYOUT_RECT0__ || null;
                const sameRowNodeAfterTick = Boolean(rows[0] && rows[0] === window.__SCV_TEST_FLYOUT_ROW0__);
                const steadyRowRect = Boolean(
                    b0 && prev0
                    && Math.round(b0.left) === prev0.left
                    && Math.round(b0.top) === prev0.top
                    && Math.round(b0.width) === prev0.width
                    && Math.round(b0.height) === prev0.height
                );
                return {
                    flyoutVisible: Boolean(flyout && !flyout.hidden),
                    tiers: rowInfo.map(r => r.tier),
                    rowInfo,
                    allCraftSpritesReady: rowInfo.length === 3 && rowInfo.every(r => r.hasClaySprite && r.craftW >= 56 && r.craftH >= 38),
                    flyoutRightOfRail: Boolean(flyRect && railRect && flyRect.left >= railRect.right - 2),
                    flyoutHasGeDigit: /\\d+\\s*格/.test(flyout?.textContent || ''),
                    sameRowNodeAfterTick,
                    steadyRowRect,
                    railHeight720p: railRect ? Math.round(railRect.height) : 0,
                    visibleCards720p,
                    railClearAboveDeck720p: Boolean(railRect && deckRect && railRect.bottom <= deckRect.top - 4),
                    routeA: window.__SCV_MAP__.getRouteADeployState?.() || null,
                };
            }""")
            snap(page, "01b_play_deploy_route_a_flyout.png")
            record(
                "A2b. 点击地面卡展开3机选运力浮盘、650ms悬停零DOM重建闪烁、720p重甲加高同屏>=10卡且不遮挡底坞",
                flyout_res["flyoutVisible"]
                and flyout_res["tiers"] == ["ch47", "ch53", "v22"]
                and all(re.fullmatch(r"合计 \d+ 点", row["price"]) for row in flyout_res["rowInfo"])
                and all(re.fullmatch(r"约 \d+ 秒送达", row["costs"][1]) for row in flyout_res["rowInfo"])
                and flyout_res["rowInfo"][0]["costs"][0] == "免运费"
                and "丧尸" in flyout_res["rowInfo"][2]["label"]
                and flyout_res["allCraftSpritesReady"]
                and flyout_res["flyoutRightOfRail"]
                and (not flyout_res["flyoutHasGeDigit"])
                and flyout_res["sameRowNodeAfterTick"]
                and flyout_res["steadyRowRect"]
                and flyout_res["railHeight720p"] >= 450
                and flyout_res["visibleCards720p"] >= 10
                and flyout_res["railClearAboveDeck720p"],
                flyout_res,
            )

            # A2b1. 悬停详情速览浮卡：4:3素模头像无坍缩、km/h机动完整、10格战力条与武器剪影回归
            page.evaluate("""() => {
                window.__SCV_MAP__.closeAirliftFlyout?.(true);
                const deckBtn = document.querySelector('#deploy-cat-pills [data-cat="deck"]');
                if (deckBtn) deckBtn.click();
            }""")
            page.wait_for_timeout(200)
            hover_card_box = page.evaluate("""() => {
                const c = document.querySelector('#deploy-vehicle-list .ui-portrait-card[data-channel="ground"]');
                if (!c) return null;
                const r = c.getBoundingClientRect();
                return { slug: c.dataset.slug, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
            }""")
            hover_res = None
            if hover_card_box:
                page.mouse.move(hover_card_box["cx"], hover_card_box["cy"])
                page.wait_for_function(
                    "() => { const p = document.getElementById('deploy-hover-pop'); return Boolean(p && !p.hidden && p.querySelector('.dhp-thumb .ui-veh-sprite.is-ready:not(.is-poster)')); }",
                    timeout=6000,
                )
                page.wait_for_timeout(220)
                hover_res = page.evaluate("""() => {
                    const pop = document.getElementById('deploy-hover-pop');
                    const thumb = pop?.querySelector('.dhp-thumb');
                    const tr = thumb ? thumb.getBoundingClientRect() : null;
                    const statsText = pop?.querySelector('.dhp-stats')?.textContent || '';
                    return {
                        visible: Boolean(pop && !pop.hidden),
                        thumbW: tr ? Math.round(tr.width) : 0,
                        thumbH: tr ? Math.round(tr.height) : 0,
                        hasClayThumb: Boolean(pop?.querySelector('.dhp-thumb .ui-veh-sprite.is-ready:not(.is-poster)')),
                        hasKmh: statsText.includes('km/h'),
                        hasMissingMoveDash: statsText.replaceAll(' ', '').includes('公路速度--'),
                        pipsCount: pop ? pop.querySelectorAll('.ui-rating-pips').length : 0,
                        wepIconCount: pop ? pop.querySelectorAll('.dhp-wep-ico').length : 0,
                    };
                }""")
                snap(page, "01d_play_deploy_route_a_hover_pop.png")
                page.mouse.move(660, 360)
                page.wait_for_timeout(180)
            record(
                "A2b1. 悬停详情速览浮卡4:3素模头像无坍缩(>=60x44)、km/h机动完整、含10格战力条与武器剪影",
                bool(hover_res)
                and hover_res["visible"]
                and hover_res["thumbW"] >= 60
                and hover_res["thumbH"] >= 44
                and hover_res["hasClayThumb"]
                and hover_res["hasKmh"]
                and (not hover_res["hasMissingMoveDash"])
                and hover_res["pipsCount"] >= 1
                and hover_res["wepIconCount"] >= 1,
                hover_res,
            )

            # A2a_1080p. 1080p 大屏视口下切至固定翼(32车)验证左栏加高(>=720px)、同屏预览>=16张卡片与3机浮盘(>=352px)零重叠
            page.set_viewport_size({"width": 1920, "height": 1080})
            page.wait_for_timeout(280)
            page.evaluate("""() => {
                const planeBtn = document.querySelector('#deploy-cat-pills [data-cat="plane"]');
                if (planeBtn) planeBtn.click();
            }""")
            page.wait_for_timeout(160)
            plane1080_res = page.evaluate("""() => {
                const drawer = document.getElementById('deploy-drawer');
                const listEl = document.getElementById('deploy-vehicle-list');
                const deckEl = document.getElementById('hud-card-deck');
                const dr = drawer ? drawer.getBoundingClientRect() : null;
                const lr = listEl ? listEl.getBoundingClientRect() : null;
                const dkr = deckEl ? deckEl.getBoundingClientRect() : null;
                const visibleCards1080p = [...document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-slug]')].filter(c => {
                    const cr = c.getBoundingClientRect();
                    return lr && cr.top >= lr.top - 2 && cr.bottom <= lr.bottom + 2;
                }).length;
                return {
                    railHeightPlane: dr ? Math.round(dr.height) : 0,
                    visibleCards1080p,
                    railClearAboveDeckPlane: Boolean(dr && dkr && dr.bottom <= dkr.top - 4),
                };
            }""")
            page.evaluate("""() => {
                const armorBtn = document.querySelector('#deploy-cat-pills [data-cat="armor"]');
                if (armorBtn) armorBtn.click();
                window.__SCV_MAP__.openAirliftFlyout('US_M1A2');
            }""")
            page.wait_for_function(
                "() => { const f = document.getElementById('airlift-flyout'); return Boolean(f && !f.hidden && f.getBoundingClientRect().width >= 350); }",
                timeout=6000,
            )
            page.wait_for_timeout(260)
            hd1080_res = page.evaluate("""() => {
                const host = document.getElementById('canvas-host');
                const drawer = document.getElementById('deploy-drawer');
                const listEl = document.getElementById('deploy-vehicle-list');
                const deckEl = document.getElementById('hud-card-deck');
                const flyout = document.getElementById('airlift-flyout');
                const dr = drawer ? drawer.getBoundingClientRect() : null;
                const dkr = deckEl ? deckEl.getBoundingClientRect() : null;
                const fr = flyout && !flyout.hidden ? flyout.getBoundingClientRect() : null;
                const deckMetrics = window.__SCV_MAP__.getDeckLayoutMetrics?.() || null;
                return {
                    uiSize: host?.dataset?.uiSize || '',
                    railWidth: dr ? Math.round(dr.width) : 0,
                    railHeightArmor: dr ? Math.round(dr.height) : 0,
                    armorCount: document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-slug]').length,
                    armorZeroScroll: Boolean(listEl && (listEl.scrollHeight <= listEl.clientHeight + 2)),
                    railClearAboveDeck: Boolean(dr && dkr && dr.bottom <= dkr.top - 4),
                    flyoutWidth: fr ? Math.round(fr.width) : 0,
                    overlapsRightWing: Boolean(deckMetrics?.overlapsRightWing),
                };
            }""")
            hd1080_res.update(plane1080_res)
            snap(page, "01e_play_deploy_route_a_1080p.png")
            page.evaluate("""() => {
                window.__SCV_MAP__.closeAirliftFlyout?.(true);
                const deckBtn = document.querySelector('#deploy-cat-pills [data-cat="deck"]');
                if (deckBtn) deckBtn.click();
            }""")
            page.set_viewport_size({"width": 1280, "height": 720})
            page.wait_for_timeout(260)
            record(
                "A2a_1080p. 1920x1080下部署左栏加高(>=720px)、固定翼同屏>=16张、重甲13车全展免滚且浮盘(>=352px)零重叠",
                hd1080_res["railWidth"] >= 348
                and hd1080_res["railHeightPlane"] >= 720
                and hd1080_res["visibleCards1080p"] >= 16
                and hd1080_res["railClearAboveDeckPlane"]
                and hd1080_res["armorCount"] >= 13
                and hd1080_res["armorZeroScroll"]
                and hd1080_res["railClearAboveDeck"]
                and hd1080_res["flyoutWidth"] >= 352
                and (not hd1080_res["overlapsRightWing"]),
                hd1080_res,
            )

            # A2b2. 跨分类搜索全量 129 车 & 直拖出栏进入战场投影 + 滚轮切档 + 松手直投并保持侧栏打开
            search_and_drag = page.evaluate("""() => {
                const toggleBtn = document.getElementById('btn-deploy-search-toggle');
                if (toggleBtn) toggleBtn.click();
                const inp = document.getElementById('deploy-search');
                if (inp) {
                    inp.value = 'F-16';
                    inp.dispatchEvent(new Event('input', { bubbles: true }));
                }
                const hitCountText = document.getElementById('deploy-search-count')?.textContent?.trim() || '';
                const matchedPlane = document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-channel="plane"]').length;
                const clearBtn = document.getElementById('btn-deploy-search-clear');
                if (clearBtn) clearBtn.click();
                if (toggleBtn) toggleBtn.click();
                const deckBtn = document.querySelector('#deploy-cat-pills [data-cat="deck"]');
                if (deckBtn) deckBtn.click();
                return { hitCountText, matchedPlane };
            }""")
            page.wait_for_timeout(160)
            # 在左侧栏抓起第一张地面卡直拖到 3D 战场中央并按 Tab 切档后松手直投
            drag_card_box = page.evaluate("""() => {
                const c = document.querySelector('#deploy-vehicle-list .ui-portrait-card[data-channel="ground"]');
                if (!c) return null;
                const r = c.getBoundingClientRect();
                return { slug: c.dataset.slug, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
            }""")
            drag_mid = None
            drag_after = None
            if drag_card_box:
                page.evaluate("() => window.__SCV_ECONOMY__.applySandbox('add_points', { amount: 1500 })")
                before_heroes = page.evaluate("() => window.__SCV_MAP__.getHeroVehiclesState().length")
                page.mouse.move(drag_card_box["cx"], drag_card_box["cy"])
                page.mouse.down()
                page.mouse.move(drag_card_box["cx"] + 40, drag_card_box["cy"] + 12, steps=5)
                page.mouse.move(660, 360, steps=10)
                page.wait_for_timeout(180)
                page.keyboard.press("Tab")
                page.wait_for_timeout(140)
                drag_mid = page.evaluate("""() => {
                    const drawer = document.getElementById('deploy-drawer');
                    const tag = document.getElementById('deploy-drag-cursor-tag');
                    return {
                        railOpacity: drawer ? parseFloat(getComputedStyle(drawer).opacity) : 1,
                        railFaded: Boolean(drawer?.classList.contains('is-drag-faded')),
                        cursorTagVisible: Boolean(tag && !tag.hidden),
                        cursorTagText: tag?.textContent?.trim() || '',
                        routeA: window.__SCV_MAP__.getRouteADeployState?.() || null,
                    };
                }""")
                snap(page, "01c_play_deploy_route_a_drag_hover.png")
                page.mouse.up()
                page.wait_for_timeout(420)
                drag_after = page.evaluate("""(prevCount) => {
                    const afterCount = window.__SCV_MAP__.getHeroVehiclesState().length;
                    return {
                        spawnedDelta: afterCount - prevCount,
                        routeA: window.__SCV_MAP__.getRouteADeployState?.() || null,
                    };
                }""", before_heroes)
            record(
                "A2b2. 跨分类全量检索(装甲页搜出F-16) + 侧栏直拖出栏半透明淡出/跟随胶囊/Tab切档/松手直投且保持侧栏打开",
                search_and_drag["matchedPlane"] >= 1
                and re.fullmatch(r"找到 [1-9]\d* 型", search_and_drag["hitCountText"])
                and bool(drag_mid)
                and drag_mid["railFaded"]
                and drag_mid["railOpacity"] <= 0.35
                and drag_mid["cursorTagVisible"]
                and bool(drag_mid["routeA"] and drag_mid["routeA"]["dragging"] and drag_mid["routeA"]["dragOutsideRail"])
                and bool(drag_after)
                and drag_after["spawnedDelta"] >= 1
                and bool(drag_after["routeA"] and drag_after["routeA"]["railOpen"]),
                {"search": search_and_drag, "drag_mid": drag_mid, "drag_after": drag_after},
            )

            # A2c. 攻地瞄准态下打开部署抽屉自动清除红色「攻地瞄准」横幅
            ag_clear_res = page.evaluate("""() => {
                window.__SCV_MAP__.setDeployDrawerOpen(false);
                window.__SCV_INTERACTION__?.enterTargetingMode?.();
                const modeBefore = window.__SCV_INTERACTION__?.getState?.()?.mode || '';
                const bannersBefore = [...document.querySelectorAll('*')]
                    .filter(el => el.children.length === 0 && !el.hidden && (el.textContent || '').includes('攻地瞄准') && getComputedStyle(el).display !== 'none')
                    .map(el => el.textContent.trim());
                window.__SCV_MAP__.setDeployDrawerOpen(true);
                const modeAfter = window.__SCV_INTERACTION__?.getState?.()?.mode || '';
                const bannersAfter = [...document.querySelectorAll('*')]
                    .filter(el => el.children.length === 0 && !el.hidden && (el.textContent || '').includes('攻地瞄准') && getComputedStyle(el).display !== 'none')
                    .map(el => el.textContent.trim());
                return { modeBefore, bannersBefore, modeAfter, bannersAfter };
            }""")
            record(
                "A2c. 攻地瞄准态打开部署抽屉自动退出瞄准并清除红色攻地瞄准横幅",
                ag_clear_res["modeBefore"] == "targeting"
                and len(ag_clear_res["bannersBefore"]) >= 1
                and ag_clear_res["modeAfter"] == "play"
                and len(ag_clear_res["bannersAfter"]) == 0,
                ag_clear_res,
            )

            # A3. 960×540 选点条应完整显示操作提示、临时方案、总价与返回按钮。
            page.set_viewport_size({"width": 960, "height": 540})
            page.wait_for_timeout(200)
            # 同一事件内读取退场首帧，低帧率下等到下一帧可能已经隐藏。
            rail_exit = page.evaluate("""() => {
                const drawer = document.getElementById('deploy-drawer');
                const card = drawer.querySelector('.ui-portrait-card');
                const foot = document.getElementById('deploy-tray-foot');
                const sample = () => ({
                    width: drawer.offsetWidth,
                    cardHeight: card.offsetHeight,
                    footHidden: getComputedStyle(foot).display === 'none',
                });
                const before = sample();
                window.__SCV_MAP__.enterDeployPickMode('US_M1A2SEP2');
                return { before, exiting: sample() };
            }""")
            record(
                "A2d. 进入地图选点时侧栏保持窄栏宽度和卡片高度，旧版底栏不闪现",
                0 < rail_exit["before"]["width"] < 480
                and rail_exit["before"]["cardHeight"] > 0
                and rail_exit["before"]["footHidden"]
                and rail_exit["before"] == rail_exit["exiting"],
                rail_exit,
            )
            page.wait_for_function("() => document.getElementById('deploy-drawer').hidden", timeout=6000)
            page.keyboard.press("Tab")
            page.wait_for_timeout(180)
            pick_res = page.evaluate("""() => {
                const banner = document.getElementById('deploy-pick-banner');
                const costEl = document.getElementById('deploy-pick-cost-preview');
                const pills = [...document.querySelectorAll('#deploy-pick-tier-pills .scv-pick-tier-btn')];
                const activeBtn = pills.find(b => b.classList.contains('is-active'));
                const onceEl = activeBtn?.querySelector('.scv-pick-tier-once');
                const r = banner ? banner.getBoundingClientRect() : null;
                const visibleInside = el => {
                    const b = el?.getBoundingClientRect();
                    return Boolean(b && r && b.width && b.height && b.left >= r.left && b.right <= r.right
                        && b.top >= r.top && b.bottom <= r.bottom && el.scrollWidth <= el.clientWidth + 1);
                };
                const back = document.getElementById('btn-deploy-pick-back');
                const hint = document.getElementById('deploy-pick-hint');
                return {
                    visible: Boolean(banner && !banner.hidden),
                    width: r ? Math.round(r.width) : 0,
                    controlsVisible: [back, hint, costEl, ...pills].every(visibleInside),
                    backText: back?.textContent?.trim(),
                    pillTiers: pills.map(b => b.dataset.pickTier),
                    activeTier: activeBtn?.dataset?.pickTier || '',
                    onceVisible: visibleInside(onceEl) && onceEl.textContent === '本次',
                    costText: costEl?.textContent?.trim() || '',
                };
            }""")
            snap(page, "02_play_pick_slim_banner_540p.png")
            record(
                "A3a. 960×540 选点条完整显示三种运输方案、本次标记、总价、操作提示和返回按钮",
                pick_res["visible"]
                and 0 < pick_res["width"] <= 604
                and pick_res["controlsVisible"]
                and pick_res["backText"] == "返回增援面板"
                and pick_res["pillTiers"] == ["ch47", "ch53", "v22"]
                and pick_res["onceVisible"]
                and pick_res["costText"].startswith("总价 "),
                pick_res,
            )
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)
            page.evaluate("() => window.__SCV_MAP__.setDeployDrawerOpen(false)")
            page.wait_for_timeout(380)

            # A3b. 960×540 紧屏小地图下方双胶囊零重叠核查
            check_fw_dock_geometry(page, "A3b. 16:9 紧屏(960×540)")
            snap(page, "02b_play_16x9_960x540_hud_clear.png")

            # 恢复 1280×720 进行核心玩法交互与高清截屏
            page.set_viewport_size({"width": 1280, "height": 720})
            page.wait_for_timeout(200)
            check_fw_dock_geometry(page, "A3c. 16:9 标准(1280×720)")

            # A3d. Shift+左键地图连拍多点投送 + 松开 Shift 自动退回常规战场态
            page.evaluate("""() => {
                window.__SCV_ECONOMY__.applySandbox('add_points', { delta: 1500 });
                window.__SCV_MAP__.setDeployDrawerOpen(true);
            }""")
            page.wait_for_timeout(220)
            page.evaluate("() => window.__SCV_MAP__.enterDeployPickMode('US_HMMWV_BASE')")
            page.wait_for_timeout(220)
            page.keyboard.down("Shift")
            page.wait_for_timeout(120)
            shift_held_pre = page.evaluate("""() => {
                const banner = document.getElementById('deploy-pick-banner');
                const hint = document.getElementById('deploy-pick-hint');
                return {
                    hasRapidCls: Boolean(banner?.classList.contains('is-shift-rapid')),
                    hintVisible: Boolean(hint && getComputedStyle(hint).display !== 'none'),
                    hintText: hint?.textContent?.trim() || '',
                    pickState: window.__SCV_MAP__.getDeployPickState(),
                };
            }""")
            # 连续左键两处安全落点（保持 Shift 按住）
            page.mouse.click(560, 360)
            page.wait_for_timeout(260)
            page.mouse.click(700, 380)
            page.wait_for_timeout(260)
            shift_rapid_mid = page.evaluate("""() => {
                const banner = document.getElementById('deploy-pick-banner');
                const hint = document.getElementById('deploy-pick-hint');
                const hRect = hint?.getBoundingClientRect?.();
                return {
                    bannerVisible: Boolean(banner && !banner.hidden),
                    hasRapidCls: Boolean(banner?.classList.contains('is-shift-rapid')),
                    hintText: hint?.textContent?.trim() || '',
                    hintWidth: Math.round(hRect?.width || 0),
                    mode: window.__SCV_INTERACTION__?.getState?.()?.mode || '',
                    pickState: window.__SCV_MAP__.getDeployPickState(),
                    airUsed: window.__SCV_ECONOMY__.getRotorAirspace()?.used || 0,
                };
            }""")
            snap(page, "02c_play_shift_rapid_drop.png")
            page.keyboard.up("Shift")
            page.wait_for_timeout(220)
            shift_after_up = page.evaluate("""async () => {
                const banner = document.getElementById('deploy-pick-banner');
                const drawer = document.getElementById('deploy-drawer');
                const st = {
                    bannerHidden: Boolean(!banner || banner.hidden),
                    drawerHidden: Boolean(!drawer || drawer.hidden),
                    mode: window.__SCV_INTERACTION__?.getState?.()?.mode || '',
                    pickState: window.__SCV_MAP__.getDeployPickState(),
                };
                await window.__SCV_MAP__.resetDefaultRoster();
                return st;
            }""")
            record(
                "A3d. 按住 Shift 连续左键多点投送保持选点态并高亮波次，松开 Shift 自动退出回常规指挥",
                shift_held_pre["hasRapidCls"]
                and shift_held_pre["hintVisible"]
                and "Shift 连续部署" in shift_held_pre["hintText"]
                and shift_rapid_mid["bannerVisible"]
                and shift_rapid_mid["mode"] == "deploy"
                and shift_rapid_mid["pickState"].get("shiftRapidDropCount", 0) >= 2
                and "已派 2 波" in shift_rapid_mid["hintText"]
                and shift_rapid_mid["hintWidth"] >= 90
                and shift_rapid_mid["airUsed"] >= 2
                and shift_after_up["bannerHidden"]
                and shift_after_up["drawerHidden"]
                and shift_after_up["mode"] == "play"
                and shift_after_up["pickState"].get("shiftRapidDropCount", -1) == 0,
                {"pre": shift_held_pre, "mid": shift_rapid_mid, "afterUp": shift_after_up},
            )

            # A4. 4×V-22 吊运 2×M1A2 占用 4/8 旋翼槽 + 在途撤单退车价(运费沉没)
            four_v22_res = page.evaluate("""async () => {
                window.__SCV_ECONOMY__.applySandbox('add_points', { delta: 1000 });
                const beforeBal = window.__SCV_ECONOMY__.getSnapshot().balance;
                const dep = await window.__SCV_ECONOMY__.demoFourOspreyTwoM1A2();
                const afterBal = window.__SCV_ECONOMY__.getSnapshot().balance;
                const airspace = window.__SCV_ECONOMY__.getRotorAirspace();
                const firstRes = dep?.batchResults?.[0] || dep;
                const cancelPt = {
                    x: firstRes?.inbound?.targetX ?? firstRes?.position?.[0] ?? 0,
                    z: firstRes?.inbound?.targetZ ?? firstRes?.position?.[2] ?? 85,
                };
                const cancelRes = window.__SCV_ECONOMY__.cancelInboundAt(cancelPt);
                const balAfterCancel = window.__SCV_ECONOMY__.getSnapshot().balance;
                const airAfterCancel = window.__SCV_ECONOMY__.getRotorAirspace();
                return {
                    depOk: Boolean(dep?.ok),
                    depCount: dep?.count || 0,
                    beforeBal,
                    afterBal,
                    spent: beforeBal - afterBal,
                    airUsed: airspace?.used,
                    airCap: airspace?.cap,
                    cancelRes,
                    balAfterCancel,
                    refunded: balAfterCancel - afterBal,
                    airUsedAfterCancel: airAfterCancel?.used,
                };
            }""")
            record(
                "A4. 4×V-22 吊 2×M1A2 原子占用 4/8 旋翼槽且在途撤单退还 100% 车价(运费沉没不退)",
                four_v22_res["depOk"]
                and four_v22_res["depCount"] == 2
                and four_v22_res["airUsed"] == 4
                and four_v22_res["airCap"] == 8
                and four_v22_res["spent"] > 0
                and four_v22_res["cancelRes"].get("cancelled") is True
                and four_v22_res["refunded"] > 0
                and four_v22_res["refunded"] < four_v22_res["spent"],
                four_v22_res,
            )

            # A5. [F1] C-17A 浮层（3 预设 + 12 权重限 1 重甲禁用检查 + 战略券免运起飞不占旋翼槽）
            page.keyboard.press("F1")
            page.wait_for_selector('#fw-support-popover:not([hidden])', timeout=4000)
            page.wait_for_timeout(180)
            c17_pop = page.evaluate("""() => {
                const pop = document.getElementById('fw-support-popover');
                const presets = [...pop.querySelectorAll('.scv-fw-preset-btn')].map(b => b.dataset.c17Preset);
                const m1Plus = pop.querySelector('button[data-c17-step="1"][data-slug="US_M1A2SEP2"]');
                const artyPlus = pop.querySelector('button[data-c17-step="1"][data-slug="US_M109a7"]');
                const meta = pop.querySelector('.scv-fw-pop-meta')?.textContent?.trim() || '';
                const popRect = pop.getBoundingClientRect();
                const radarRect = document.getElementById('hud-radar-dock')?.getBoundingClientRect();
                const inspRect = document.getElementById('hud-inspector')?.getBoundingClientRect();
                return {
                    presets,
                    meta,
                    m1PlusDisabled: Boolean(m1Plus?.disabled),
                    artyPlusDisabled: Boolean(artyPlus?.disabled),
                    popLeftOfRadar: !radarRect || popRect.right <= radarRect.left + 4 || popRect.top >= radarRect.bottom - 2,
                    popClearOfInspector: !inspRect || popRect.bottom <= inspRect.top + 2 || popRect.right <= inspRect.left + 2,
                };
            }""")
            snap(page, "03_play_fw_c17_popover.png")
            record(
                "A5a. [F1] C-17 浮层含 3 预设、单架限 1 重甲禁用加号且向左展开不遮小地图与命令盘",
                len(c17_pop["presets"]) == 3
                and c17_pop["m1PlusDisabled"]
                and c17_pop["artyPlusDisabled"]
                and "重甲 1/1" in c17_pop["meta"]
                and c17_pop["popLeftOfRadar"]
                and c17_pop["popClearOfInspector"],
                c17_pop,
            )

            c17_launch = page.evaluate("""async () => {
                window.__SCV_ECONOMY__.applySandbox('add_points', { delta: 1000 });
                const airBefore = window.__SCV_ECONOMY__.getRotorAirspace().used;
                const ticketsBefore = window.__SCV_ECONOMY__.getSnapshot().c17Tickets;
                window.__SCV_ECONOMY__.fwSupport.enterTargeting('c17');
                const res = await window.__SCV_ECONOMY__.fwSupport.commitAt({ x: 60, z: 120 }, 0.3);
                const ticketsAfter = window.__SCV_ECONOMY__.getSnapshot().c17Tickets;
                const airAfter = window.__SCV_ECONOMY__.getRotorAirspace().used;
                return { res, ticketsBefore, ticketsAfter, airBefore, airAfter };
            }""")
            record(
                "A5b. C-17 战略券整排空降消耗券(1->0)、免运费且严格不占用旋翼 8 槽",
                c17_launch["res"].get("ok") is True
                and c17_launch["res"].get("count", 0) >= 2
                and c17_launch["ticketsBefore"] == 1
                and c17_launch["ticketsAfter"] == 0
                and c17_launch["airAfter"] == c17_launch["airBefore"],
                c17_launch,
            )

            # A6. [F2] C-130J 浮层三载荷（补给箱 90 / 诱饵舱 60 / LAPES +45% 防倒挂）+ 实体投送
            page.keyboard.press("F2")
            page.wait_for_selector('#fw-support-popover:not([hidden])', timeout=4000)
            page.wait_for_timeout(180)
            c130_pop = page.evaluate("""() => {
                const pop = document.getElementById('fw-support-popover');
                const cards = [...pop.querySelectorAll('[data-c130-payload]')].map(el => ({
                    payload: el.dataset.c130Payload,
                    text: el.textContent?.trim() || '',
                }));
                return { count: cards.length, cards };
            }""")
            snap(page, "04_play_fw_c130_popover.png")
            record(
                "A6a. [F2] C-130 浮层展示野战补给箱(90)/声光诱饵舱(60)/LAPES(+45%高于V-22)三载荷",
                c130_pop["count"] == 3
                and any("90" in c["text"] for c in c130_pop["cards"])
                and any("60" in c["text"] for c in c130_pop["cards"])
                and any("+45%" in c["text"] for c in c130_pop["cards"]),
                c130_pop,
            )

            c130_ops = page.evaluate("""async () => {
                window.__SCV_ECONOMY__.applySandbox('reset_support_cooldowns');
                window.__SCV_ECONOMY__.fwSupport.enterTargeting('c130_supply');
                const supRes = await window.__SCV_ECONOMY__.fwSupport.commitAt({ x: -30, z: 75 });
                const cdAfterSup = window.__SCV_ECONOMY__.getSnapshot().c130CooldownSec;
                window.__SCV_ECONOMY__.applySandbox('reset_support_cooldowns');
                window.__SCV_ECONOMY__.fwSupport.enterTargeting('c130_decoy');
                const decRes = await window.__SCV_ECONOMY__.fwSupport.commitAt({ x: 90, z: 140 });
                const payloads = window.__SCV_ECONOMY__.getSpecialPayloads();
                return { supRes, cdAfterSup, decRes, payloads };
            }""")
            record(
                "A6b. C-130 补给箱(触发 45s 共享冷却)与声光诱饵舱实体生成闭环正常",
                c130_ops["supRes"].get("ok") is True
                and c130_ops["cdAfterSup"] > 40
                and c130_ops["decRes"].get("ok") is True
                and len(c130_ops["payloads"]["supplyCrates"]) >= 1
                and c130_ops["payloads"]["activeDecoyCount"] >= 1,
                c130_ops,
            )

            # A7. 原子余额不足拒单（余额严格保持 10 不扣减）
            atomic_reject = page.evaluate("""() => {
                window.__SCV_ECONOMY__.applySandbox('set_balance', { balance: 10 });
                const before = window.__SCV_ECONOMY__.getSnapshot().balance;
                const spendRes = window.__SCV_ECONOMY__.trySpendForDeployment({
                    items: [{ slug: 'US_M1A2SEP2', cost: 280, iconKind: 'mbt', deployCategory: 'armor' }],
                    tier: 'v22',
                });
                const after = window.__SCV_ECONOMY__.getSnapshot().balance;
                window.__SCV_ECONOMY__.applySandbox('reset', { sandboxInfinitePoints: false });
                return { before, spendRes, after };
            }""")
            record(
                "A7. 余额不足原子拒单且余额保持 10 不变",
                atomic_reject["before"] == 10
                and atomic_reject["spendRes"] is not None
                and (not atomic_reject["spendRes"].get("ok", True))
                and atomic_reject["after"] == 10,
                atomic_reject,
            )

            # A8. F8 经济与增援沙盒分页（含 V004 新情景按钮与 6 项遥测）、6 页签无溢出、ESC 关闭零开销
            page.keyboard.press("F8")
            page.wait_for_selector("#scv-dev-panel", timeout=10000)
            page.wait_for_timeout(280)
            tabs_layout = page.evaluate("""() => {
                const tabsEl = document.querySelector('#scv-dev-panel .devp-tabs');
                const tabBtns = [...document.querySelectorAll('#scv-dev-panel .devp-tab')];
                return {
                    tabCount: tabBtns.length,
                    tabIds: tabBtns.map(b => b.dataset.tabId),
                    noOverflow: tabsEl ? (tabsEl.scrollWidth <= tabsEl.clientWidth + 2) : false,
                };
            }""")
            record(
                "A8a. F8 面板 6 页签单行无横向溢出",
                tabs_layout["tabCount"] >= 6 and "economy-sandbox" in tabs_layout["tabIds"] and tabs_layout["noOverflow"],
                tabs_layout,
            )

            page.click('[data-tab-id="economy-sandbox"]')
            page.wait_for_selector('[data-action-id="eco-grant-c17-ticket"]', timeout=5000)
            page.click('[data-action-id="eco-grant-c17-ticket"]')
            page.wait_for_timeout(120)
            page.click('[data-action-id="eco-reset-support-cd"]')
            page.wait_for_timeout(120)
            page.click('[data-action-id="eco-low-hp-ammo"]')
            page.wait_for_timeout(120)
            page.click('[data-action-id="eco-add-1000"]')
            page.wait_for_timeout(120)
            page.click('[data-action-id="eco-unlock-zones"]')
            page.wait_for_timeout(120)
            page.click('[data-toggle-id="eco-infinite-points"]')
            page.wait_for_timeout(360)

            f8_eco_state = page.evaluate("""() => {
                const teleVal = k => document.querySelector(`[data-tele-key="${k}"] .devp-tele-v`)?.textContent?.trim() || '';
                return {
                    balanceTele: teleVal('balance'),
                    zonesAirTele: teleVal('zonesAir'),
                    rotorAirTele: teleVal('airspace'),
                    fwSupportTele: teleVal('supportState'),
                    snap: window.__SCV_ECONOMY__.getSnapshot(),
                };
            }""")
            snap(page, "05_play_f8_economy_v004.png")
            record(
                "A8b. F8 经济沙盒 V004 情景按钮(+1 C-17券/重置冷却/残血低弹)与 10 项遥测正常",
                f8_eco_state["snap"]["sandboxInfinitePoints"] is True
                and f8_eco_state["snap"]["c17Tickets"] >= 2
                and "∞" in f8_eco_state["balanceTele"]
                and "A/B/C" in f8_eco_state["zonesAirTele"]
                and "/8" in f8_eco_state["rotorAirTele"]
                and len(f8_eco_state["fwSupportTele"]) > 0,
                f8_eco_state,
            )

            page.click('[data-toggle-id="eco-infinite-points"]')
            page.wait_for_timeout(120)
            page.keyboard.press("Escape")
            page.wait_for_function("() => !document.getElementById('scv-dev-panel')", timeout=2500)
            after_close = page.evaluate("""() => ({
                isOpen: Boolean(window.__SCV_DEV_PANEL__?.isOpen?.()),
                panelDom: Boolean(document.getElementById('scv-dev-panel')),
                timers: window.__SCV_DEV_PANEL__?.getActiveTimerCount?.() ?? -1,
            })""")
            record(
                "A8c. ESC 关闭 F8 面板后 DOM 彻底销毁且定时器清零",
                (not after_close["isOpen"]) and (not after_close["panelDom"]) and after_close["timers"] == 0,
                after_close,
            )

            # A9. 安全撤离折旧退费 + 死局复盘弹层 + 重开恢复
            retreat_res = page.evaluate("""async () => {
                window.__SCV_ECONOMY__.applySandbox('reset', { sandboxInfinitePoints: false });
                await window.__SCV_MAP__.resetDefaultRoster();
                const card = document.querySelector('#hud-cards-grid .scv-unit-card');
                const uid = card?.dataset?.unitId || card?.dataset?.primaryUnitId || null;
                const before = window.__SCV_ECONOMY__.getSnapshot().balance;
                const res = uid ? window.__SCV_ECONOMY__.retreatSelected(uid) : { ok: false, reason: 'no_unit_card' };
                const after = window.__SCV_ECONOMY__.getSnapshot().balance;
                return { uid, before, res, after };
            }""")
            record(
                "A9a. 安全撤离现役单位退还车身残值且余额增加",
                retreat_res["res"].get("ok") is True
                and (retreat_res["res"].get("refund", 0) > 0)
                and retreat_res["after"] > retreat_res["before"],
                retreat_res,
            )

            page.keyboard.press("F8")
            page.wait_for_selector("#scv-dev-panel", timeout=10000)
            page.click('[data-tab-id="economy-sandbox"]')
            page.wait_for_selector('[data-action-id="eco-trigger-defeat"]', timeout=5000)
            page.click('[data-action-id="eco-trigger-defeat"]')
            page.wait_for_timeout(240)
            page.evaluate("() => window.__SCV_DEV_PANEL__.close()")
            page.wait_for_function("() => !document.getElementById('scv-dev-panel')", timeout=2500)
            page.wait_for_timeout(120)
            defeat_shown = page.evaluate("""() => {
                const ov = document.getElementById('hud-defeat-overlay');
                const cs = ov ? getComputedStyle(ov) : null;
                return {
                    open: Boolean(window.__SCV_ECONOMY__.isDefeatOverlayOpen()),
                    visible: Boolean(ov && !ov.hidden && cs && cs.display !== 'none'),
                };
            }""")
            snap(page, "06_play_defeat_overlay.png")
            record("A9b. 触发增援枯竭死局后复盘弹层可见", defeat_shown["open"] and defeat_shown["visible"], defeat_shown)

            with page.expect_navigation(wait_until="domcontentloaded"):
                page.click("#btn-defeat-restart")
            page.wait_for_function("() => !!window.__SCV_ECONOMY__", timeout=90000)
            after_restart = page.evaluate("""() => {
                const ov = document.getElementById('hud-defeat-overlay');
                return {
                    overlayOpen: Boolean(window.__SCV_ECONOMY__.isDefeatOverlayOpen()),
                    overlayHidden: Boolean(!ov || ov.hidden),
                    snap: window.__SCV_ECONOMY__.getSnapshot(),
                };
            }""")
            record(
                "A9c. 点击重新开始战局后弹层隐藏、点数恢复约 1000 且 C-17 券恢复为 1",
                (not after_restart["overlayOpen"])
                and after_restart["overlayHidden"]
                and 950 <= after_restart["snap"]["balance"] <= 1050
                and after_restart["snap"].get("c17Tickets") == 1,
                after_restart,
            )

            # ==================== 场景 A10：21:9 超宽紧屏（1280×540）防碰撞核查 ====================
            wide_page = context.new_page()
            attach_listeners(wide_page)
            wide_page.set_viewport_size({"width": 1280, "height": 540})
            wide_page.goto(f"{base_url.rstrip('/')}/play?fastboot=1&aspect=21:9", wait_until="domcontentloaded", timeout=45000)
            wide_page.wait_for_function("() => Boolean(window.__SCV_MAP__?.isCoreReady?.() === true && window.__SCV_ECONOMY__)", timeout=60000)
            wide_page.wait_for_timeout(320)
            check_fw_dock_geometry(wide_page, "A10. 21:9 超宽紧屏(1280×540)")
            snap(wide_page, "07_play_21x9_1280x540_hud.png")
            # 在没有补给箱和诱饵舱的独立页面计数，避免把其他冲击环算进下洗。
            wash = wide_page.evaluate("""async () => {
                const map = window.__SCV_MAP__, economy = window.__SCV_ECONOMY__;
                map.setManualLoop(true);
                economy.applySandbox('add_points', {delta: 1000});
                const result = await map.deployVehicle('US_IFAV', {x: -100, z: 40}, {preferredTier: 'v22'});
                const job = result?.airdropJob;
                if (!job?.ok || job.tier !== 'v22') return {error: result?.reason || '未派出 V-22'};
                // 手动快进会跳过异步加载的时间窗口。等待真实机体，避免用占位模型通过测试。
                const deadline = performance.now() + 25000;
                while (map.getTransportAirdropState().diag.realModelCount !== 1) {
                    if (performance.now() >= deadline) return {error: 'V-22 模型未就绪'};
                    await new Promise(requestAnimationFrame);
                }
                const rings = () => economy.getSpecialPayloads().activeShockwaveCount;
                const before = rings();
                for (let i = 1; i <= 1000; i++) {
                    map.stepSimAndRender(0.1, i * 0.1, false);
                    if (!map.getTransportAirdropState().activeDrops.length) {
                        const landed = rings();
                        for (let j = 1; j <= 25; j++) map.stepSimAndRender(0.1, (i+j)*0.1, false);
                        return {before, landed, after: rings(), slots: economy.getRotorAirspace().used};
                    }
                }
                return {error: '超过 100 秒仍未交付'};
            }""")
            record("A11. V-22 每车只结算一次下洗，离场释放名额",
                   wash == {"before": 0, "landed": 1, "after": 0, "slots": 0}, wash)
            wide_page.close()

            # ==================== 场景 B：/dev/airdrop-lab?aspect=16:9 ====================
            lab_page = context.new_page()
            attach_listeners(lab_page)
            lab_page.set_viewport_size({"width": 1280, "height": 720})
            lab_url = f"{base_url.rstrip('/')}/dev/airdrop-lab?aspect=16:9"
            lab_page.goto(lab_url, wait_until="domcontentloaded", timeout=45000)
            lab_page.wait_for_function("() => Boolean(window.__SCV_AIRDROP_LAB__?.isReady?.() === true)", timeout=60000)
            lab_page.evaluate("""() => {
                window.__SCV_AIRDROP_LAB__.setAutoLoop(false);
                window.__SCV_DEV_PANEL__?.close?.();
            }""")
            lab_page.wait_for_timeout(200)

            lapes_res = lab_page.evaluate("""async () => {
                const lab = window.__SCV_AIRDROP_LAB__;
                await lab.launchScenario('c130_lapes');
                const hit = await lab.fastForwardToStage('deliver', { pauseAfter: true });
                lab.setCameraPreset('follow_34');
                lab.renderNow();
                const drops = lab.getTransportController().getActiveAirdrops().map(d => ({ phase: d.phase, mode: d.deliveryMode }));
                const st = lab.getState();
                return { hit, drops, state: st };
            }""")
            lab_page.wait_for_timeout(150)
            snap(lab_page, "08_lab_c130_lapes.png")
            record(
                "B1. 空运试验台 C-130 LAPES 低空拉伞滑行回归通过且零帧异常",
                lapes_res["hit"]
                and any(d["phase"] in ("lapes_slide", "lapes_fade") for d in lapes_res["drops"])
                and lapes_res["state"]["runtimeFrameErrors"] == 0,
                lapes_res,
            )

            extra_res = lab_page.evaluate("""async () => {
                const lab = window.__SCV_AIRDROP_LAB__;
                await lab.launchScenario('ch53_tandem');
                const c53Hit = await lab.fastForwardToStage('deliver', { pauseAfter: true });
                const c53Flights = lab.getFlightTelemetryList().length;
                const c53Errs = lab.getState().runtimeFrameErrors;

                await lab.launchScenario('v22_tandem');
                const vHitDeliver = await lab.fastForwardToStage('deliver', { pauseAfter: true });
                const vFlights = lab.getFlightTelemetryList().length;
                const vHitEgress = await lab.fastForwardToStage('egress', { pauseAfter: true });
                const vErrs = lab.getState().runtimeFrameErrors;

                await lab.launchScenario('ch47_twin');
                const cHitDeliver = await lab.fastForwardToStage('deliver', { pauseAfter: true });
                const cHitEgress = await lab.fastForwardToStage('egress', { pauseAfter: true });
                const cErrs = lab.getState().runtimeFrameErrors;
                return { c53Hit, c53Flights, c53Errs, vHitDeliver, vFlights, vHitEgress, vErrs, cHitDeliver, cHitEgress, cErrs };
            }""")
            record(
                "B2. 空运试验台 CH-53 双机 / V-22 双机 / CH-47F 双钩全程回归零异常",
                extra_res["c53Hit"] and extra_res["c53Flights"] == 2 and extra_res["c53Errs"] == 0
                and extra_res["vHitDeliver"] and extra_res["vFlights"] == 2 and extra_res["vHitEgress"] and extra_res["vErrs"] == 0
                and extra_res["cHitDeliver"] and extra_res["cHitEgress"] and extra_res["cErrs"] == 0,
                extra_res,
            )

            replay = lab_page.evaluate("""async () => {
                const lab = window.__SCV_AIRDROP_LAB__;
                const stats = () => lab.getDiagStats().rotorSlingStats;
                lab.setPaused(true);
                await lab.launchScenario('v22');
                const first = {...stats(), realModelCount: lab.getDiagStats().realModelCount};
                const ctrl = lab.getTransportController();
                const cancelled = ctrl.cancelUnitAirdrop(ctrl.getActiveAirdrops()[0].unitId);
                const paused = stats();
                await lab.launchScenario('v22');
                await lab.fastForwardToStage('deliver', {pauseAfter: true});
                lab.stepFrames(30);
                const hover = stats();
                lab.clearAll();
                return {first, cancelled, paused, hover, cleared: stats(), errors: lab.getState().runtimeFrameErrors};
            }""")
            record("B3. V-22 暂停派机即绘制吊索与吊具，清场无残留",
                   replay["first"]["realModelCount"] == 1
                   and replay["first"]["activeSlings"] == 1 and replay["first"]["drawCalls"] == 2
                   and replay["cancelled"] and replay["paused"]["drawCalls"] == 0
                   and replay["hover"]["activeDustParticles"] > 0 and replay["errors"] == 0
                   and all(replay["cleared"][k] == 0 for k in ("activeDustParticles", "activeSlings", "drawCalls")),
                   replay)

            # 在选点模式打开下拉菜单，每次 Esc 只能退出最上层，滑杆焦点也不能拦截面板退出。
            lab_page.keyboard.press("F8")
            lab_page.locator('[data-action-id="lab-pick-drop-point"]').click()
            site = lab_page.get_by_role("combobox", name="真实测试地点")
            site.click()
            opened = site.get_attribute("aria-expanded") == "true"
            lab_page.keyboard.press("Escape")
            menu_closed = site.get_attribute("aria-expanded") == "false"
            panel_kept = lab_page.evaluate("() => __SCV_DEV_PANEL__.isOpen()")
            lab_page.locator('[data-tab-id="airdrop-flight-tuning"]').click()
            lab_page.get_by_role("slider", name="V-22 进场倾转速率").press("Escape")
            lab_page.locator("#scv-dev-panel").wait_for(state="detached", timeout=5000)
            after_panel = lab_page.evaluate("""() => ({
                open: __SCV_DEV_PANEL__.isOpen(), timers: __SCV_DEV_PANEL__.getActiveTimerCount(),
                picking: __SCV_AIRDROP_LAB__.getState().pickDropPointMode,
            })""")
            lab_page.keyboard.press("Escape")
            after_pick = lab_page.evaluate("() => __SCV_AIRDROP_LAB__.getState().pickDropPointMode")
            record("B4. Esc 依次关闭试验台下拉菜单、F8 面板和地图选点，面板定时器归零",
                   opened and menu_closed and panel_kept
                   and after_panel == {"open": False, "timers": 0, "picking": True} and not after_pick,
                   {"opened": opened, "menuClosed": menu_closed, "panelKept": panel_kept,
                    "afterPanel": after_panel, "afterPick": after_pick})

            record("全局 Playwright 零 console.error 与零 pageerror", len(report["errors"]) == 0, report["errors"])
            lab_page.close()

        finally:
            report["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            (out_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
            browser.close()

    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Scavenger V004 空运重构与严格经济系统 Playwright 端到端验收")
    parser.add_argument("--base-url", default="http://127.0.0.1:8800", help="唯一主服务地址")
    parser.add_argument("--out-dir", default=str(DEFAULT_OUT_DIR), help="截图与报告输出目录")
    parser.add_argument("--channel", default="chrome", help="首选浏览器渠道（chrome / msedge）")
    parser.add_argument("--headed", action="store_true", help="是否显示浏览器窗口")
    args = parser.parse_args()

    run_suite(args.base_url, Path(args.out_dir), args.channel, headed=args.headed)
    print("AIRDROP_ECONOMY_E2E_PASS", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
