"""用正式主服务核对固定翼第三批武器库、实战增援与单机试飞。"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = ROOT / "tmp/固定翼第三批无人机实装-V001-261226-d3b6/图鉴"
BASE = "http://127.0.0.1:8800"
# 原价、再出动价、高低空侦察半径、武器 ID、单架载弹量。
CASES = {
    "US_RQ7": (50, 11, "672/432m", None, 0),
    "US_RQ4B": (150, 33, "1344/864m", None, 0),
    "US_MQ1B": (85, 19, "952/612m", "mq1b_agm114m", 2),
    "US_MQ1C": (110, 24, "1008/648m", "mq1c_agm114m", 4),
    "US_MQ9": (120, 26, "1064/684m", "mq9_agm114", 4),
    "US_RQ170": (180, 40, "1176/756m", None, 0),
}
SERVICES = ("US_C17_GLOBEMASTER", "US_C130_SuperHercules", "US_KC130_HarvestHawk", "US_MC130H", "US_EA6B_Prowler")
VARIANTS = {"US_MQ1B": "MQ-1B Predator", "US_RQ4B": "RQ-4B Global Hawk"}


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def wait_for_map(page: Page, path: str) -> None:
    page.goto(BASE + path, wait_until="domcontentloaded", timeout=60000)
    page.wait_for_function("() => window.__SCV_MAP__?.isCoreReady?.()", timeout=90000)
    page.locator("#scv-boot-curtain").wait_for(state="hidden", timeout=90000)


def check_armory(page: Page, record) -> None:
    page.goto(BASE + "/armory?unit=US_RQ7", wait_until="domcontentloaded", timeout=60000)
    page.wait_for_function("() => window.__SCV_APP__?.getArmoryState().total > 0", timeout=60000)
    for slug in [*CASES, *SERVICES]:
        page.evaluate("slug => window.__SCV_APP__.selectVehicle(slug, { syncUrl: true, scroll: true })", slug)
        page.locator("#armory-loading").wait_for(state="hidden")
        state = page.evaluate("() => window.__SCV_APP__.getArmoryState()")
        stage = state["stage"]
        require(state["selectedSlug"] == slug and stage["meshCount"] > 0 and stage["dimensions"],
                f"{slug} 未载入机体 {stage}")
        dossier = page.locator("#armory-dossier")
        if not dossier.is_visible():
            page.locator("#archive-more").click()
        expect(dossier).to_be_visible()
        hero = int(page.locator("#armory-hero-cost-val").text_content())
        rows = dossier.locator(".ui-vd-wep")
        actual = rows.evaluate_all("""els => els.map(el => [el.dataset.airlabWeaponId,
            Number(el.dataset.ammo), Number(el.dataset.maxAmmo), el.querySelector('.ui-vd-wep-r1 b').textContent])""")
        expected = []
        sight = None
        if slug in CASES:
            cost, _, sight, weapon_id, ammo = CASES[slug]
            require(hero == cost, f"{slug} 武器库价格 {hero}，期望 {cost}")
            expect(page.locator(f'.armory-grid-card[data-slug="{slug}"] .armory-grid-cost')).to_have_text(f"{cost} 点")
            if slug in VARIANTS:
                expect(page.locator("#armory-stage-title")).to_have_text(re.compile(VARIANTS[slug], re.I))
            expect(dossier.locator(".ui-vd-kpi").filter(has_text="高/低空视野").locator("b")).to_have_text(sight)
            if weapon_id:
                expected = [[weapon_id, ammo, ammo, f"{ammo}/{ammo}"]]
                rows.first.scroll_into_view_if_needed()
        require(actual == expected, f"{slug} 武器库挂载 {actual}，期望 {expected}")
        if not expected:
            expect(dossier.locator(".ui-vd-caps")).to_have_count(0)
            expect(dossier).to_contain_text("0 项")
        record("武器库", slug, {"cost": hero, "weapons": actual, "vision": sight, "meshes": stage["meshCount"]},
               capture=slug in CASES or slug == "US_EA6B_Prowler")


def check_deployment(page: Page, record) -> None:
    wait_for_map(page, "/play?fastboot=1&aspect=16:9")
    page.wait_for_function("() => Boolean(window.__SCV_ECONOMY__)")
    page.evaluate("() => window.__SCV_MAP__.setDeployDrawerOpen(true)")
    page.locator('#deploy-cat-pills [data-cat="plane"]').click()
    for slug, (cost, rearm, _, weapon_id, _) in CASES.items():
        card = page.locator(f'#deploy-vehicle-list .ui-portrait-card[data-slug="{slug}"]')
        badge = card.locator(".scv-card-cost-badge")
        expect(badge).to_have_text(f"{cost} 点", timeout=15000)
        page.mouse.move(0, 0)
        card.hover()
        pop = page.locator("#deploy-hover-pop")
        expect(pop).to_be_visible()
        expect(pop.locator(".dhp-sub")).to_contain_text(f"部署费用 {cost} 点")
        if slug in VARIANTS:
            expect(pop.locator(".dhp-title-row strong")).to_have_text(VARIANTS[slug])
        names = pop.locator(".dhp-wep-name").all_text_contents()
        require(len(names) == int(bool(weapon_id)), f"{slug} 增援挂载 {names}")
        if weapon_id:
            require("AGM-114" in names[0], f"{slug} 的导弹名称错误")
        quote = page.evaluate("""slug => window.__SCV_ECONOMY__.quoteDeployment({
            vehicle: {slug, channel: 'plane'}, isFixedWing: true
        })""", slug)
        require(quote["totalCost"] == cost and quote["freightCost"] == 0, f"{slug} 首购报价 {quote}")
        record("增援", slug, {"cost": cost, "weapons": names, "badge": badge.inner_text()},
               capture=slug in ("US_RQ7", "US_MQ1C"))
        page.mouse.move(0, 0)
        result = page.evaluate("""slug => {
            const economy = window.__SCV_ECONOMY__;
            const order = {vehicle: {slug, channel: 'plane'}, isFixedWing: true};
            const purchase = economy.trySpendForDeployment(order);
            economy.registerFixedWingRtbReady(slug, 'verify-' + slug);
            return [purchase.charged, economy.quoteDeployment(order).totalCost];
        }""", slug)
        require(result == [cost, rearm], f"{slug} 首购扣费与再出动报价 {result}")
        expect(badge).to_have_text(f"再出动 {rearm} 点", timeout=12000)
        card.hover()
        expect(pop.locator(".dhp-sub")).to_contain_text(f"再次出动 {rearm} 点")
        entry = record("复飞", slug, {"rearm": rearm, "badge": badge.inner_text()}, capture=slug == "US_MQ1B")
        paid = page.evaluate("""slug => window.__SCV_ECONOMY__.trySpendForDeployment({
            vehicle: {slug, channel: 'plane'}, isFixedWing: true
        }).charged""", slug)
        require(paid == rearm, f"{slug} 再出动扣费 {paid}，期望 {rearm}")
        expect(badge).to_have_text(f"{cost} 点", timeout=12000)
        entry["paid"] = paid


def check_lab(page: Page, record) -> None:
    for slug in CASES:
        wait_for_map(page, f"/play?mode=air-lab&unit={slug}&aspect=16:9")
        page.wait_for_function("""slug => window.__SCAVENGER_AIR_LAB__?.getUnitSummary()?.slug === slug
            && window.__SCAVENGER_AIR_LAB__.getVfxStats()?.atlasReady""", arg=slug, timeout=65000)
        page.evaluate("() => window.__SCV_MAP__.waitForFullPrecision?.()")
        weapons = page.evaluate("""() => window.__SCAVENGER_AIR_LAB__.getWeaponsState()
            .map(w => [w.id, w.ammo, w.maxAmmo])""")
        _, _, _, weapon_id, ammo = CASES[slug]
        expected = [[weapon_id, ammo, ammo]] if weapon_id else []
        require(weapons == expected, f"{slug} 单机实测挂载 {weapons}，期望 {expected}")
        labels = page.locator("[data-airlab-group=fuel] [data-airlab-action]").evaluate_all(
            "items=>items.map(i=>i.dataset.airlabAction)")
        require("fuel-bingo" in labels, f"{slug} 缺少低油调试")
        require(("deplete-ammo" in labels) == bool(weapon_id), f"{slug} 清空弹药入口错误 {labels}")
        require(("toggle-auto-rtb-winchester" in labels) == (slug == "US_MQ9"), f"{slug} 弹罄自返入口错误 {labels}")
        if not weapon_id:
            denied = page.evaluate("() => __SCAVENGER_AIR_LAB__.executeAction('deplete-ammo')")
            require(denied["ok"] is False, f"{slug} 纯侦察不可触发弹罄")
        record("试飞", slug, {"weapons": weapons, "fuelActions": labels}, capture=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--channel", choices=["chrome", "msedge"], default="chrome")
    args = parser.parse_args()
    output = args.out_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    report = {"checks": [], "errors": [], "passed": False}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.channel, headless=True)
        page = browser.new_page(viewport={"width": 1600, "height": 900}, device_scale_factor=1)
        page.set_default_timeout(20000)
        page.on("pageerror", lambda error: report["errors"].append(str(error)))
        page.on("console", lambda msg: report["errors"].append(msg.text) if msg.type == "error" else None)

        def record(scene: str, slug: str, details: dict, capture: bool) -> dict:
            item = {"scene": scene, "slug": slug, "url": page.url, **details}
            if capture:
                item["screenshot"] = f"{scene}-{slug}.png"
                page.screenshot(path=output / item["screenshot"], animations="disabled")
            report["checks"].append(item)
            print(scene, slug, details, flush=True)
            return item

        try:
            check_armory(page, record)
            check_deployment(page, record)
            check_lab(page, record)
            require(not report["errors"], f"检测到浏览器错误 {report['errors']}")
            report["passed"] = True
        except Exception as error:
            report["errors"].append(f"{page.url} {error}")
            page.screenshot(path=output / "未通过.png", animations="disabled")
            raise
        finally:
            browser.close()
            (output / "验收.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"通过 {len(report['checks'])} 项，证据保存在 {output}")


if __name__ == "__main__":
    main()
