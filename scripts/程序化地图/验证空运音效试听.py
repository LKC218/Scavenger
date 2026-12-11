"""在唯一正式端口 127.0.0.1:8800 上使用无头浏览器端到端验证旋翼/倾转/固定翼空运与脱钩音效对比试听台。"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BASE_URL = "http://127.0.0.1:8800"
DEFAULT_OUT_DIR = ROOT / "tmp/空运与脱钩音效试听-V001-8c568e2b"
TARGET_PATH = "/dev/audio/旋翼运输音效对比试听.html"


def is_server_ready(base_url: str) -> bool:
    try:
        with urlopen(f"{base_url}/api/vehicle-audio-map", timeout=2) as resp:
            return resp.status == 200
    except Exception:
        return False


def ensure_main_server(base_url: str) -> subprocess.Popen | None:
    if is_server_ready(base_url):
        return None
    proc = subprocess.Popen(
        [sys.executable, "-X", "utf8", "-B", str(ROOT / "scripts/启动主服务.py")],
        cwd=str(ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    deadline = time.time() + 25.0
    while time.time() < deadline:
        if is_server_ready(base_url):
            return proc
        if proc.poll() is not None:
            raise RuntimeError(f"主服务提前退出，返回码={proc.returncode}")
        time.sleep(0.25)
    proc.terminate()
    raise TimeoutError("等待 127.0.0.1:8800 主服务就绪超时")


def run_verification(base_url: str, out_dir: Path, channel: str = "msedge") -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    server_proc = ensure_main_server(base_url)

    report: dict = {
        "baseUrl": base_url,
        "targetUrl": f"{base_url}{TARGET_PATH}",
        "channel": channel,
        "checks": [],
        "consoleErrors": [],
        "pageErrors": [],
        "httpErrors": [],
    }

    def record(name: str, passed: bool, detail: object = None) -> None:
        report["checks"].append({"name": name, "passed": bool(passed), "detail": detail})
        if not passed:
            raise AssertionError(f"断言失败 [{name}]: {detail}")

    def sample_window_peak(page, samples: int = 12, interval_ms: int = 20) -> dict:
        return page.evaluate(
            """async ({ samples, intervalMs }) => {
                let maxPeak = 0;
                let maxRms = 0;
                for (let i = 0; i < samples; i += 1) {
                    const res = window.__ROTOR_AUDIO_LAB__.samplePeak();
                    if (res.peak > maxPeak) maxPeak = res.peak;
                    if (res.rms > maxRms) maxRms = res.rms;
                    if (i + 1 < samples) {
                        await new Promise((r) => setTimeout(r, intervalMs));
                    }
                }
                return {
                    maxPeak: Number(maxPeak.toFixed(5)),
                    maxRms: Number(maxRms.toFixed(5)),
                };
            }""",
            {"samples": samples, "intervalMs": interval_ms},
        )

    try:
        with sync_playwright() as p:
            launch_kwargs = {
                "headless": True,
                "args": [
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-unsafe-swiftshader",
                    "--autoplay-policy=no-user-gesture-required",
                    "--mute-audio",
                ],
            }
            if channel:
                launch_kwargs["channel"] = channel
            try:
                browser = p.chromium.launch(**launch_kwargs)
            except Exception:
                launch_kwargs.pop("channel", None)
                browser = p.chromium.launch(**launch_kwargs)
                report["channel"] = "chromium-fallback"

            context = browser.new_context(viewport={"width": 1440, "height": 900})
            page = context.new_page()

            page.on(
                "console",
                lambda msg: report["consoleErrors"].append(msg.text)
                if msg.type == "error"
                else None,
            )
            page.on("pageerror", lambda exc: report["pageErrors"].append(str(exc)))
            page.on(
                "response",
                lambda resp: report["httpErrors"].append(
                    {"url": resp.url, "status": resp.status}
                )
                if resp.status >= 400
                else None,
            )

            page.goto(f"{base_url}{TARGET_PATH}", wait_until="networkidle")
            page.wait_for_function("() => Boolean(window.__ROTOR_AUDIO_LAB__)")

            # 1. DOM 布局完整性检查
            dom_counts = page.evaluate(
                """() => ({
                    missions: document.querySelectorAll('#missionGrid .mission-card').length,
                    models: document.querySelectorAll('#modelSelector [data-pick-model]').length,
                    events: document.querySelectorAll('#eventsGrid .event-card').length,
                    ingredients: document.querySelectorAll('#rawIngredientStrip [data-play-ing]').length,
                    mixLegacyBtn: Boolean(document.getElementById('playMixLegacyBtn')),
                    mixGovBtn: Boolean(document.getElementById('playMixGovBtn')),
                    pickSummary: (document.getElementById('pickSummaryText')?.textContent || '').trim(),
                })"""
            )
            record(
                "dom_layout_complete",
                dom_counts["missions"] == 6
                and dom_counts["models"] == 8
                and dom_counts["events"] == 6
                and dom_counts["ingredients"] == 7
                and dom_counts["mixLegacyBtn"]
                and dom_counts["mixGovBtn"],
                dom_counts,
            )

            # 2. 解锁并逐个校验 7 条底层实录切片（前置静音已切除，即时出声）
            ing_keys = page.evaluate(
                """() => Array.from(document.querySelectorAll('#rawIngredientStrip [data-play-ing]'))
                    .map((el) => el.dataset.playIng).filter(Boolean)"""
            )
            ing_results = {}
            for key in ing_keys:
                page.evaluate("() => window.__ROTOR_AUDIO_LAB__.stopAll()")
                page.wait_for_timeout(40)
                page.locator(f"#rawIngredientStrip [data-play-ing='{key}']").click()
                page.wait_for_timeout(30)
                pk = sample_window_peak(page, samples=10, interval_ms=25)
                ing_results[key] = pk
                record(
                    f"ingredient_audible_{key}",
                    0.005 < pk["maxPeak"] < 1.0,
                    pk,
                )

            # 校验 trimAudioBuffer 已切除 FMOD 前置静音（BA_DropBomb 原始约 0.89s，切除 0.171s 后应 < 0.82s）
            decoded_summary = page.evaluate("() => window.__ROTOR_AUDIO_LAB__.getDecodedSummary()")
            report["decodedSummary"] = decoded_summary
            drop_entry = next(
                (item for item in decoded_summary if "7edd062e" in item["key"]), None
            )
            chaff_entry = next(
                (item for item in decoded_summary if "593bd85a" in item["key"]), None
            )
            record(
                "fmod_lead_silence_trimmed",
                drop_entry is not None
                and 0.45 < drop_entry["duration"] < 0.82
                and chaff_entry is not None
                and 0.80 < chaff_entry["duration"] < 1.28,
                {"BA_DropBomb": drop_entry, "BA_Chaff_Trap": chaff_entry},
            )

            # 3. 校验 6 类核心事件 × 4 方案 (0 / A / B / C)
            categories = ["touchdown", "sling", "ramp", "tilt", "downwash", "airdrop_fw"]
            event_results = {}
            for cat in categories:
                event_results[cat] = {}
                for scheme in ["0", "A", "B", "C"]:
                    page.evaluate(
                        """async ({ cat, scheme }) => {
                            window.__ROTOR_AUDIO_LAB__.stopAll();
                            await new Promise((r) => setTimeout(r, 30));
                            await window.__ROTOR_AUDIO_LAB__.playEventSample(cat, scheme);
                        }""",
                        {"cat": cat, "scheme": scheme},
                    )
                    sample_count = 20 if cat in ("sling", "airdrop_fw") else 14
                    pk = sample_window_peak(page, samples=sample_count, interval_ms=18)
                    event_results[cat][scheme] = pk
                    if cat == "touchdown" and scheme == "0":
                        now_text = page.locator("#nowPlaying").text_content() or ""
                        record(
                            "touchdown_v1_baseline_silent",
                            "静默" in now_text,
                            {"nowPlaying": now_text, **pk},
                        )
                    else:
                        record(
                            f"event_{cat}_scheme_{scheme}",
                            0.005 < pk["maxPeak"] < 1.0,
                            pk,
                        )
            report["eventResults"] = event_results

            # 4. 校验全流程任务演练（CH-53K 吊运 与 C-17A 伞降）
            page.evaluate("() => window.__ROTOR_AUDIO_LAB__.stopAll()")
            page.wait_for_timeout(60)
            page.locator("#missionGrid [data-play-mission='mission_ch53k']").click()
            page.wait_for_timeout(200)
            st_ch53 = page.evaluate("() => window.__ROTOR_AUDIO_LAB__.getState()")
            pk_ch53 = sample_window_peak(page, samples=8, interval_ms=30)
            record(
                "mission_ch53k_plays",
                st_ch53["missionPlayingId"] == "mission_ch53k" and 0.005 < pk_ch53["maxPeak"] < 1.0,
                {"state": st_ch53, **pk_ch53},
            )

            page.locator("#missionGrid [data-play-mission='mission_c17']").click()
            page.wait_for_timeout(200)
            st_c17 = page.evaluate("() => window.__ROTOR_AUDIO_LAB__.getState()")
            pk_c17 = sample_window_peak(page, samples=8, interval_ms=30)
            record(
                "mission_c17_plays",
                st_c17["missionPlayingId"] == "mission_c17" and 0.005 < pk_c17["maxPeak"] < 1.0,
                {"state": st_c17, **pk_c17},
            )

            # 5. 切回默认 C-17 / CH-53K 状态并停声截图，目视核验布局
            page.evaluate("() => window.__ROTOR_AUDIO_LAB__.stopAll()")
            page.locator("#modelSelector [data-pick-model='US_CH53K']").click()
            page.wait_for_timeout(120)

            shot_viewport = out_dir / "试听台验收截图-首屏.png"
            shot_full = out_dir / "试听台验收截图-全页.png"
            page.screenshot(path=str(shot_viewport), full_page=False)
            page.screenshot(path=str(shot_full), full_page=True)
            report["screenshots"] = [
                str(shot_viewport.relative_to(ROOT)),
                str(shot_full.relative_to(ROOT)),
            ]

            record("zero_console_errors", len(report["consoleErrors"]) == 0, report["consoleErrors"])
            record("zero_page_errors", len(report["pageErrors"]) == 0, report["pageErrors"])
            record("zero_http_errors", len(report["httpErrors"]) == 0, report["httpErrors"])

            # 6. 实机验证 3D 空运审核台 (/dev/airdrop-lab) 方案 A 全链路落地
            lab_page = context.new_page()
            lab_page.on(
                "console",
                lambda msg: report["consoleErrors"].append(f"[airdrop-lab] {msg.text}")
                if msg.type == "error"
                else None,
            )
            lab_page.on("pageerror", lambda exc: report["pageErrors"].append(f"[airdrop-lab] {exc}"))
            lab_page.on(
                "response",
                lambda resp: report["httpErrors"].append(
                    {"page": "airdrop-lab", "url": resp.url, "status": resp.status}
                )
                if resp.status >= 400
                else None,
            )
            lab_page.goto(f"{base_url}/dev/airdrop-lab", wait_until="domcontentloaded")
            lab_page.wait_for_function("() => Boolean(window.__SCV_AIRDROP_LAB__)", timeout=30000)
            lab_page.evaluate(
                """() => {
                    const lab = window.__SCV_AIRDROP_LAB__;
                    lab.setAudioEnabled(true, { fromGesture: true });
                    lab.setTimeScale(1);
                }"""
            )
            lab_page.locator("canvas").first.click()
            lab_page.wait_for_function(
                """() => {
                    const t = window.__SCV_AIRDROP_LAB__.getAudioTelemetry();
                    return Boolean(t?.air?.unlocked) && (t?.air?.decodedKeysCount || 0) >= 7;
                }""",
                timeout=20000,
            )
            # 依次演练 CH-53(悬停接地+脱钩), MH-47G(尾舱液压), V-22(双向倾转+接地+脱钩), C-17(抛伞+爬升)
            for sc, wait_deliver, wait_egress in [
                ("ch53", True, True),
                ("mh47", True, False),
                ("v22", True, True),
                ("c17", True, True),
            ]:
                lab_page.evaluate("() => window.__SCV_AIRDROP_LAB__.clearAll()")
                lab_page.evaluate("async (m) => { await window.__SCV_AIRDROP_LAB__.launchScenario(m); }", sc)
                if wait_deliver:
                    lab_page.evaluate("async () => { await window.__SCV_AIRDROP_LAB__.fastForwardToStage('deliver'); }")
                    lab_page.wait_for_timeout(120)
                if wait_egress:
                    lab_page.evaluate("async () => { await window.__SCV_AIRDROP_LAB__.fastForwardToStage('egress'); }")
                    lab_page.wait_for_timeout(120)

            lab_aud = lab_page.evaluate("() => window.__SCV_AIRDROP_LAB__.getAudioTelemetry()")
            report["airdropLabAudio"] = lab_aud
            air_obj = lab_aud.get("air") or {}
            stats = air_obj.get("airdropAudioStats") or {}
            last_nodes = (air_obj.get("nodeAllocationStats") or {}).get("lastEventNodes") or {}
            recent_events = air_obj.get("recentEvents") or []
            played_keys = [e.get("key") for e in recent_events if e.get("played")]
            sp_aud = lab_aud.get("spatial") or {}
            record(
                "runtime_airdrop_lab_scheme_A_verified",
                bool(air_obj.get("unlocked"))
                and air_obj.get("decodedKeysCount", 0) >= 7
                and len(played_keys) >= 6
                and stats.get("scheme") == "A_real_mech_v3"
                and stats.get("cargoTouchdownCount", 0) >= 1
                and stats.get("slingUnhookCount", 0) >= 1
                and stats.get("heliRampDeployCount", 0) >= 1
                and stats.get("tiltrotorConvertCount", 0) >= 2
                and stats.get("airdropClimbCount", 0) >= 1
                and last_nodes.get("biquadFilters", 0) == 0
                and last_nodes.get("convolvers", 0) == 0
                and sp_aud.get("maxObservedPeak", 0) <= 1.0,
                {
                    "unlocked": air_obj.get("unlocked"),
                    "decodedKeysCount": air_obj.get("decodedKeysCount"),
                    "playedCount": len(played_keys),
                    "stats": stats,
                    "lastEventNodes": last_nodes,
                    "maxObservedPeak": sp_aud.get("maxObservedPeak"),
                },
            )
            record("zero_console_errors_after_lab", len(report["consoleErrors"]) == 0, report["consoleErrors"])
            record("zero_page_errors_after_lab", len(report["pageErrors"]) == 0, report["pageErrors"])
            record("zero_http_errors_after_lab", len(report["httpErrors"]) == 0, report["httpErrors"])
            lab_page.close()

            browser.close()
    finally:
        if server_proc is not None:
            server_proc.terminate()

    report_path = out_dir / "试听台验收报告.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="验证空运与脱钩音效对比试听台")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--channel", default="msedge")
    args = parser.parse_args()

    res = run_verification(args.base_url.rstrip("/"), args.out_dir, args.channel)
    passed = sum(1 for c in res["checks"] if c["passed"])
    print(f"试听台无头验收通过：{passed}/{len(res['checks'])} 项，已解码实录 {len(res.get('decodedSummary', []))} 条。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
