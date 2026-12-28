"""在正式 8800 主服务上验收首批固定翼五型 Air-Lab 入口、任务身份和武器状态。"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BASE_URL = "http://127.0.0.1:8800"
DEFAULT_OUT_DIR = ROOT / "tmp/固定翼首批实机修复与验收-V002-261226-793e-fixed-wing"

EXPECTED = {
    "US_F15E": {
        "name": "F-15E",
        "archetype": "supersonic_multirole",
        "behaviors": {"StandoffMissile", "BombingRun"},
        "weapon_ids": {"f15e_standoff_agm", "f15e_gbu31_jdam"},
        "heavy_weapon": True,
    },
    "US_MQ9": {
        "name": "MQ-9",
        "archetype": "fixed_wing_uav",
        "behaviors": {"ReconMark", "StandoffMissile"},
        "weapon_ids": {"mq9_agm114"},
        "heavy_weapon": False,
    },
    "US_C17_GLOBEMASTER": {
        "name": "C-17",
        "archetype": "heavy_support_ew",
        "behaviors": {"AirdropSupport"},
        "weapon_ids": set(),
        "heavy_weapon": False,
    },
    "US_C130_SuperHercules": {
        "name": "C-130J",
        "archetype": "heavy_support_ew",
        "behaviors": {"AirdropSupport"},
        "weapon_ids": set(),
        "heavy_weapon": False,
    },
    "US_B1B": {
        "name": "B-1B",
        "archetype": "strategic_stealth_bomber",
        "behaviors": {"BombingRun"},
        "weapon_ids": {"b1b_gbu31_heavy"},
        "heavy_weapon": True,
    },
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
        pixels = list(sample.get_flattened_data() if hasattr(sample, "get_flattened_data") else sample.getdata())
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
    report = {
        "base_url": base_url,
        "channel": channel,
        "started_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "checks": [],
        "screenshots": [],
        "errors": [],
    }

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
            page.goto(
                f"{base_url}/play?mode=air-lab&unit={slug}&aspect=16:9",
                wait_until="domcontentloaded",
                timeout=50000,
            )
            page.wait_for_function(
                """() => Boolean(
                    window.__SCV_MAP__
                    && window.__SCV_MAP__.isCoreReady?.() === true
                    && window.__SCAVENGER_AIR_LAB__
                    && window.__SCAVENGER_AIR_LAB__.getVfxStats?.().atlasReady === true
                )""",
                timeout=65000,
            )
            page.wait_for_function(
                """() => {
                    const curtain = document.getElementById('scv-boot-curtain');
                    return !curtain || curtain.hidden || getComputedStyle(curtain).display === 'none';
                }""",
                timeout=120000,
            )
            page.evaluate("async () => { await window.__SCV_MAP__.waitForFullPrecision?.(); }")
            page.wait_for_timeout(180)
            state = page.evaluate(
                """() => {
                    const lab = window.__SCAVENGER_AIR_LAB__;
                    const summary = lab.getUnitSummary();
                    const weapons = lab.getWeaponsState();
                    const vfx = lab.getVfxStats();
                    return {
                        summary,
                        weapons,
                        vfx: {
                            atlasReady: Boolean(vfx?.atlasReady),
                            contrailEmittedCount: Number(vfx?.contrailEmittedCount || 0),
                            heatShimmerCount: Number(vfx?.heatShimmerCount || 0),
                            lodTier: vfx?.lodTier || '',
                        },
                    };
                }"""
            )
            summary = state["summary"] or {}
            weapons = state["weapons"] or []
            weapon_ids = {str(item.get("id")) for item in weapons}
            behaviors = set(summary.get("attackBehaviors") or [])
            heavy_weapon = any(item.get("explosionTier") == "heavy" for item in weapons)
            screenshot_path = out_dir / f"{slug}.png"
            page.screenshot(path=str(screenshot_path), animations="disabled", timeout=60000)
            visual = screenshot_health(screenshot_path)
            screenshot_rel = str(screenshot_path.relative_to(ROOT)).replace("\\", "/")
            report["screenshots"].append(screenshot_rel)
            details = {
                "slug": summary.get("slug"),
                "name": summary.get("name"),
                "role": summary.get("role"),
                "archetype": summary.get("archetype"),
                "attackBehaviors": sorted(behaviors),
                "flightState": summary.get("flightState"),
                "altitudeMode": summary.get("altitudeMode"),
                "fuelPct": summary.get("fuelPct"),
                "weaponIds": sorted(weapon_ids),
                "weaponAmmo": {item.get("id"): item.get("ammo") for item in weapons},
                "heavyWeapon": heavy_weapon,
                "vfx": state.get("vfx", {}),
                "visual": visual,
                "consoleErrors": list(console_errors),
                "pageErrors": list(page_errors),
            }
            passed = (
                summary.get("slug") == slug
                and summary.get("role") == "fixed_wing"
                and summary.get("archetype") == expected["archetype"]
                and expected["behaviors"].issubset(behaviors)
                and weapon_ids == expected["weapon_ids"]
                and all(int(item.get("ammo", 0)) > 0 for item in weapons)
                and heavy_weapon == expected["heavy_weapon"]
                and summary.get("flightState") == "orbit"
                and summary.get("altitudeMode") == "high"
                and float(summary.get("fuelPct", 0)) > 0
                and state.get("vfx", {}).get("atlasReady") is True
                and visual["healthy"]
                and not console_errors
                and not page_errors
            )
            record(f"{expected['name']} Air-Lab 任务身份、挂载和画面健康", passed, details)

        browser.close()

    report["finished_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
    report_path = out_dir / "report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    if not all(item["passed"] for item in report["checks"]):
        raise AssertionError("首批固定翼实机验收存在失败项")
    print("FIXED_WING_FIRST_BATCH_E2E_PASS", flush=True)
    return report


if __name__ == "__main__":
    args = parse_args()
    run_suite(args.base_url.rstrip("/"), args.out_dir, args.channel)
