"""在正式 8800 主服务验收 KC-130J、MC-130H、EA-6B 与第二批支援服务入口。"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BASE_URL = "http://127.0.0.1:8800"
DEFAULT_OUT_DIR = ROOT / "tmp/固定翼第二批支援机实装-V001-261226-793e"

EXPECTED = {
    "US_KC130_HarvestHawk": {"name": "KC-130J", "taskFamily": "frontline_resupply", "supportService": "kc130_resupply"},
    "US_MC130H": {"name": "MC-130H", "taskFamily": "special_ops_insertion", "supportService": "mc130_special_ops"},
    "US_EA6B_Prowler": {"name": "EA-6B", "taskFamily": "electronic_warfare", "supportService": "ea6b_ew_pulse"},
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--channel", default="chrome", choices=("chrome", "msedge"))
    return parser.parse_args()


def screenshot_health(path: Path) -> dict:
    with Image.open(path) as image:
        rgb = image.convert("RGB")
        width, height = rgb.size
        extrema = rgb.getextrema()
        spread = sum(high - low for low, high in extrema)
        sample = rgb.resize((max(1, width // 16), max(1, height // 16)))
        pixels = list(sample.getdata())
        non_black = sum(1 for red, green, blue in pixels if red + green + blue > 24)
        ratio = non_black / max(1, len(pixels))
    return {
        "size": [width, height],
        "spread": spread,
        "non_black_ratio": round(ratio, 3),
        "healthy": width >= 640 and height >= 360 and spread >= 40 and ratio >= 0.05,
    }


def run_suite(base_url: str, out_dir: Path, channel: str) -> dict:
    out_dir = out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    report = {"base_url": base_url, "channel": channel, "started_at": time.strftime("%Y-%m-%d %H:%M:%S"), "checks": [], "screenshots": [], "errors": []}

    def record(name: str, passed: bool, details: dict) -> None:
        item = {"name": name, "passed": bool(passed), "details": details}
        report["checks"].append(item)
        print(json.dumps({"check": name, "passed": bool(passed), "details": details}, ensure_ascii=False), flush=True)

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=channel, headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
        console_errors: list[str] = []
        page_errors: list[str] = []
        page.on("console", lambda message: console_errors.append(message.text) if message.type == "error" else None)
        page.on("pageerror", lambda error: page_errors.append(str(error)))

        for slug, expected in EXPECTED.items():
            console_errors.clear()
            page_errors.clear()
            page.goto(f"{base_url}/play?mode=air-lab&unit={slug}&aspect=16:9", wait_until="domcontentloaded", timeout=50000)
            page.wait_for_function(
                """() => Boolean(window.__SCV_MAP__ && window.__SCV_MAP__.isCoreReady?.() === true && window.__SCAVENGER_AIR_LAB__ && window.__SCAVENGER_AIR_LAB__.getVfxStats?.().atlasReady === true)""",
                timeout=65000,
            )
            page.wait_for_function("""() => { const c=document.getElementById('scv-boot-curtain'); return !c || c.hidden || getComputedStyle(c).display==='none'; }""", timeout=120000)
            page.evaluate("async () => { await window.__SCV_MAP__.waitForFullPrecision?.(); }")
            page.wait_for_timeout(180)
            state = page.evaluate(
                """() => { const lab=window.__SCAVENGER_AIR_LAB__; const s=lab.getUnitSummary()||{}; return {summary:s, weapons:lab.getWeaponsState?.()||[], vfx:lab.getVfxStats?.()||{}}; }"""
            )
            summary = state["summary"] or {}
            weapons = state["weapons"] or []
            screenshot_path = out_dir / f"{slug}.png"
            page.screenshot(path=str(screenshot_path), animations="disabled", timeout=60000)
            visual = screenshot_health(screenshot_path)
            report["screenshots"].append(str(screenshot_path.relative_to(ROOT)).replace("\\", "/"))
            details = {
                "slug": summary.get("slug"),
                "name": summary.get("name"),
                "taskFamily": summary.get("taskFamily"),
                "supportService": summary.get("supportService"),
                "archetype": summary.get("archetype"),
                "attackBehaviors": summary.get("attackBehaviors"),
                "weaponCount": len(weapons),
                "flightState": summary.get("flightState"),
                "altitudeMode": summary.get("altitudeMode"),
                "fuelPct": summary.get("fuelPct"),
                "visual": visual,
                "consoleErrors": list(console_errors),
                "pageErrors": list(page_errors),
            }
            passed = (
                summary.get("slug") == slug
                and summary.get("role") == "fixed_wing"
                and summary.get("archetype") == "heavy_support_ew"
                and summary.get("taskFamily") == expected["taskFamily"]
                and summary.get("supportService") == expected["supportService"]
                and len(weapons) == 0
                and summary.get("flightState") == "orbit"
                and summary.get("altitudeMode") == "high"
                and float(summary.get("fuelPct", 0)) > 0
                and visual["healthy"]
                and not console_errors
                and not page_errors
            )
            record(f"{expected['name']} Air-Lab 身份、服务契约与空挂载", passed, details)

        console_errors.clear()
        page_errors.clear()
        page.goto(f"{base_url}/play?fastboot=1&noboot=1&aspect=16:9", wait_until="domcontentloaded", timeout=50000)
        page.wait_for_function("""() => Boolean(window.__SCV_MAP__ && window.__SCV_MAP__.isCoreReady?.() === true && document.getElementById('btn-fw-c130'))""", timeout=65000)
        page.wait_for_timeout(900)
        page.locator("#btn-fw-c130").click()
        page.wait_for_selector("#fw-support-popover:not([hidden])", timeout=8000)
        service_names = page.locator("[data-fw-service]").all_text_contents()
        screenshot_path = out_dir / "support-services-panel.png"
        page.screenshot(path=str(screenshot_path), animations="disabled", timeout=60000)
        report["screenshots"].append(str(screenshot_path.relative_to(ROOT)).replace("\\", "/"))
        record(
            "F2 支援面板展示 KC-130 / MC-130 / EA-6B 三服务卡",
            len(service_names) == 3 and all(any(label in text for text in service_names) for label in ("KC-130J", "MC-130H", "EA-6B")),
            {"serviceCards": service_names, "visual": screenshot_health(screenshot_path), "consoleErrors": list(console_errors), "pageErrors": list(page_errors)},
        )

        service_results = {}
        for service_id, mode in (("kc130_resupply", "kc130_resupply"), ("mc130_special_ops", "mc130_special_ops"), ("ea6b_ew_pulse", "ea6b_ew_pulse")):
            console_errors.clear()
            page_errors.clear()
            result = page.evaluate(
                """async ({serviceId, mode}) => {
                    const map = window.__SCV_MAP__;
                    map.selectFixedWingSupportService?.(serviceId);
                    map.enterFixedWingSupportTargeting?.(mode);
                    return await map.commitFixedWingSupport?.({x: 0, z: 85}) || null;
                }""",
                {"serviceId": service_id, "mode": mode},
            )
            page.wait_for_timeout(1000)
            snapshot = page.evaluate(
                """() => ({
                    economy: window.__SCV_ECONOMY__?.getSnapshot?.() || null,
                    payloads: window.__SCV_MAP__?.getSpecialPayloads?.() || null,
                    transport: window.__SCV_MAP__?.getTransportAirdropState?.()?.activeDrops || [],
                    fog: window.__SCV_MAP__?.queryFogAt?.(0, 85) || null,
                    support: window.__SCV_MAP__?.getFixedWingSupportState?.() || null,
                })"""
            )
            service_results[service_id] = {"result": result, "snapshot": snapshot, "consoleErrors": list(console_errors), "pageErrors": list(page_errors)}

        screenshot_path = out_dir / "support-services-effects.png"
        page.screenshot(path=str(screenshot_path), animations="disabled", timeout=60000)
        report["screenshots"].append(str(screenshot_path.relative_to(ROOT)).replace("\\", "/"))
        kc = service_results["kc130_resupply"]
        mc = service_results["mc130_special_ops"]
        ea = service_results["ea6b_ew_pulse"]
        kc_payloads = kc["snapshot"].get("payloads") or {}
        mc_flights = mc["snapshot"].get("transport") or []
        ea_fog = ea["snapshot"].get("fog") or {}
        effects_pass = (
            (kc["result"] or {}).get("ok") is True
            and any(item.get("serviceKind") == "kc130" for item in kc_payloads.get("supplyCrates", []))
            and (mc["result"] or {}).get("ok") is True
            and ((mc["result"] or {}).get("unitId") or any(item.get("slug") == "US_HMMWV_BASE" for item in mc_flights))
            and (ea["result"] or {}).get("ok") is True
            and float(ea_fog.get("ewPulse", 0)) > 0
        )
        record("KC-130 / MC-130 / EA-6B 服务订单实战效果", effects_pass, {"serviceResults": service_results, "visual": screenshot_health(screenshot_path)})
        browser.close()

    report["finished_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
    report_path = out_dir / "report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    if not all(item["passed"] for item in report["checks"]):
        raise AssertionError("第二批固定翼实机验收存在失败项")
    print("FIXED_WING_SECOND_BATCH_E2E_PASS", flush=True)
    return report


if __name__ == "__main__":
    args = parse_args()
    run_suite(args.base_url.rstrip("/"), args.out_dir, args.channel)
