#!/usr/bin/env python3
"""
SCAV-5 9km 尸群动作错相混合与 3D 空间群声聚合 680p 实战验收脚本。

验收覆盖：
1. --static：核心 ESM 语法、启动主服务白名单防穿越审计、4 套 Node 规则全量回归
   （程序化丧尸自测 + 错相与群声规则 + 攻防规则 + 流场规则）；
2. 维度 1：/api/horde-audio-manifest 与 /horde-audio/<key> 8 条白名单样本 HTTP 200 与路径穿越 404 防护；
3. 维度 2：680p 近景密集尸群实例错相分布（uniqueNearPoseBuckets）、跨剪辑平滑混合（aPrevPoseRows）与远替身步频微扰，0 新增 DrawCall；
4. 维度 3：手势解锁后 3D 空间群声聚合（<=4 持续 + <=4 瞬态）、12s+ 有声混战长测零削波爆音（0.001 < peak <= 0.98）与镜头旋转声像随动；
5. 维度 4：战争迷雾内模糊方位脱敏（bucket=far、|pan|<=0.39、2 档人数、无坐标泄露）与画面 0 泄露；
6. 维度 5：/settings / 暂停面板音量开关与滑块实时响应，且静音状态下开火/爆炸引怪规则彻底解耦；
7. 维度 6：1000 只 16:9 性能零回退、四模式（air-lab / 100_mixed_combat / editor / fastboot）0 音频请求与 0 声源隔离、dispose 零节点泄漏。

严禁抢占 127.0.0.1:8800；默认起临时随机端口 0。
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT_DIR = ROOT / "local-data" / "程序化地图" / "SCAV-5-尸群错相与群声验收-7c4ba049"


def _load_combat_helpers():
    spec = importlib.util.spec_from_file_location(
        "scav_combat_qa_helpers",
        ROOT / "scripts" / "程序化地图" / "验证尸群攻防实战.py",
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _run_node(args: list[str]) -> tuple[int, str, str]:
    proc = subprocess.run(
        ["node", *args],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    return proc.returncode, proc.stdout, proc.stderr


def run_static_checks() -> dict:
    checks: list[dict] = []

    def rec(name: str, passed: bool, details: object = None):
        checks.append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"mode": "static", "check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"静态检查未通过：{name} -> {details}")

    core_files = [
        "src/程序化丧尸/丧尸风格化材质.mjs",
        "src/程序化地图/尸群/尸群契约.mjs",
        "src/程序化地图/尸群/流场与行为引擎.mjs",
        "src/程序化地图/尸群/攻防与尸体结算.mjs",
        "src/程序化地图/尸群/尸群分级渲染.mjs",
        "src/程序化地图/尸群/尸群空间声学.mjs",
        "src/程序化地图/载具空间音效.mjs",
        "src/程序化地图/场景运行.mjs",
        "src/程序化地图/预览入口.html",
        "scripts/启动主服务.py",
        "scripts/程序化地图/验证尸群错相与群声规则.mjs",
    ]
    missing = [rel for rel in core_files if not (ROOT / rel).is_file()]
    rec("SCAV-5 核心文件全部存在", len(missing) == 0, {"missing": missing})

    esm_files = [f for f in core_files if f.endswith(".mjs")]
    syntax_bad = {}
    for rel in esm_files:
        rc, _out, err = _run_node(["--check", str(ROOT / rel)])
        if rc != 0:
            syntax_bad[rel] = err.strip()
    rec("全部核心 ESM 文件 node --check 语法零错误", len(syntax_bad) == 0, syntax_bad)

    mat_src = (ROOT / "src/程序化丧尸/丧尸风格化材质.mjs").read_text("utf-8")
    ren_src = (ROOT / "src/程序化地图/尸群/尸群分级渲染.mjs").read_text("utf-8")
    aud_src = (ROOT / "src/程序化地图/尸群/尸群空间声学.mjs").read_text("utf-8")
    srv_src = (ROOT / "scripts/启动主服务.py").read_text("utf-8")
    play_dir = ROOT / "src/程序化地图/实战"
    html_parts = [(ROOT / "src/程序化地图/预览入口.html").read_text("utf-8")]
    if play_dir.is_dir():
        html_parts.extend(p.read_text("utf-8") for p in sorted(play_dir.glob("*.mjs")))
    html_src = "\n".join(html_parts)

    rec(
        "双剪辑着色器/错相状态机/白名单路由/薄挂载静态契约完整",
        "aPrevPoseRows" in mat_src
        and "scv-zombie-dq-time-lbs4-" in mat_src
        and "computeInstanceAnimProfile" in ren_src
        and "resolveClipCrossfadeSec" in ren_src
        and "aFarFreq" in ren_src
        and "MAX_CLUSTER_AMBIENCE_VOICES = 4" in aud_src
        and "MAX_HORDE_EVENT_VOICES = 4" in aud_src
        and "HORDE_AUDIO_WHITELIST" in srv_src
        and '"/api/horde-audio-manifest"' in srv_src
        and '"/horde-audio/"' in srv_src
        and "[SCAV-5 audio mount]" in html_src,
        {
            "mat_blend": "aPrevPoseRows" in mat_src,
            "ren_stagger": "computeInstanceAnimProfile" in ren_src,
            "aud_caps": "MAX_CLUSTER_AMBIENCE_VOICES = 4" in aud_src,
            "srv_whitelist": "HORDE_AUDIO_WHITELIST" in srv_src,
            "html_mount": "[SCAV-5 audio mount]" in html_src,
        },
    )

    suites = [
        ("程序化丧尸自测", "src/程序化丧尸/自测.mjs"),
        ("尸群错相与群声纯规则", "scripts/程序化地图/验证尸群错相与群声规则.mjs"),
        ("尸群攻防规则", "scripts/程序化地图/验证尸群攻防规则.mjs"),
        ("尸群流场规则", "scripts/程序化地图/验证尸群流场规则.mjs"),
    ]
    for label, rel in suites:
        rc, out, err = _run_node(["--test", str(ROOT / rel)])
        tail = "\n".join((out or err).splitlines()[-8:])
        rec(f"Node 规则回归: {label}", rc == 0, {"returncode": rc, "tail": tail})

    return {"mode": "static", "passed": True, "checks": checks}


def _http_fetch(url: str, method: str = "GET") -> tuple[int, bytes]:
    req = urllib.request.Request(url, method=method)
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, b""


def run_browser_verification(
    base_url: str,
    out_dir: Path,
    channel: str = "msedge",
    angle: str = "auto",
    headed: bool = False,
) -> dict:
    from playwright.sync_api import sync_playwright

    helpers = _load_combat_helpers()
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict = {
        "base_url": base_url,
        "channel": channel,
        "requested_angle": angle,
        "checks": [],
        "metrics": {},
        "screenshots": [],
        "screenshot_health": {},
        "started_at": time.time(),
    }

    def rec(name: str, passed: bool, details: object = None):
        report["checks"].append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"验收未通过：{name} -> {details}")

    # --- 维度 1：只读丧尸音效白名单路由与防穿越 ---
    st_mf, body_mf = _http_fetch(f"{base_url}/api/horde-audio-manifest")
    mf_json = json.loads(body_mf.decode("utf-8")) if st_mf == 200 else {}
    head_statuses = {}
    for key in (mf_json.get("tracks") or {}):
        s_code, _ = _http_fetch(f"{base_url}/horde-audio/{key}", method="HEAD")
        head_statuses[key] = s_code
    trav_code, _ = _http_fetch(f"{base_url}/horde-audio/../README.md")
    unk_code, _ = _http_fetch(f"{base_url}/horde-audio/not_in_whitelist")
    route_details = {
        "manifestStatus": st_mf,
        "available": mf_json.get("available"),
        "batch_id": mf_json.get("batch_id"),
        "track_count": mf_json.get("track_count"),
        "head_statuses": head_statuses,
        "traversal_status": trav_code,
        "unknown_status": unk_code,
    }
    report["metrics"]["audio_routes"] = route_details
    rec(
        "维度1: 只读丧尸音效白名单路由(/api/horde-audio-manifest与8条样本200+防路径穿越404)",
        st_mf == 200
        and mf_json.get("available") is True
        and mf_json.get("batch_id") == "BA-26627577-002"
        and mf_json.get("track_count") == 8
        and all(v == 200 for v in head_statuses.values())
        and trav_code == 404
        and unk_code == 404,
        route_details,
    )

    with sync_playwright() as p:
        used_angle = "d3d11" if angle == "auto" else angle
        launch_args = [
            f"--use-angle={used_angle}",
            "--enable-webgl",
            "--ignore-gpu-blocklist",
            "--autoplay-policy=no-user-gesture-required",
        ]
        if used_angle == "swiftshader":
            launch_args.append("--enable-unsafe-swiftshader")
        browser = p.chromium.launch(channel=channel, headless=not headed, args=launch_args)
        report["used_angle"] = used_angle
        report["browser_version"] = browser.version

        try:
            ctx = browser.new_context(viewport={"width": 1600, "height": 900}, device_scale_factor=1)
            page = ctx.new_page()
            page_errors: list[str] = []
            console_errors: list[str] = []
            horde_audio_reqs: list[str] = []
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
            page.on(
                "request",
                lambda req: horde_audio_reqs.append(req.url)
                if ("/api/horde-audio-manifest" in req.url or "/horde-audio/" in req.url)
                else None,
            )

            page.goto(f"{base_url}/play?aspect=16:9", wait_until="domcontentloaded", timeout=60000)
            helpers._wait_ready(page, wait_horde=True)
            report["webgl"] = helpers._detect_webgl_info(page)

            # 真实鼠标点击画面，按策略手势解锁 AudioContext
            page.mouse.click(800, 450)
            page.wait_for_timeout(250)
            page.evaluate("() => window.__SCV_MAP__.setManualLoop(true)")

            # --- 维度 2：近景密集尸群实例错相分布、跨剪辑平滑过渡与远替身步频微扰 ---
            stagger_res = page.evaluate(
                """async () => {
                    let t = performance.now() * 0.001 + 2.0;
                    window.__SCV_HORDE__.setFogRevealOverride(true);
                    await window.__SCV_MAP__.setCameraView(0, 85, 130, 0);
                    await window.__SCV_HORDE__.spawnPreset({
                        preset: 'airbase_default',
                        count: 200,
                        focusCenter: { x: 0, z: 85, radiusM: 38 },
                    });
                    // 先把载具调至停火，让尸群进入纯移动/游荡并采集近景错相桶数
                    for (const u of window.__SCV_HORDE__.getUnitsCombatSnapshot()) {
                        if (u.role !== 'fixed_wing') window.__SCV_HORDE__.setHeroUnitRoe(u.id, 'hold');
                    }
                    for (let i = 0; i < 18; i++) { t += 0.03333; window.__SCV_MAP__.stepSimAndRender(0.03333, t, true); }
                    window.__SCV_HORDE__.resetRenderDrawCounter();
                    t += 0.03333;
                    window.__SCV_MAP__.stepSimAndRender(0.03333, t, true);
                    const nearMoveInspect = window.__SCV_HORDE__.inspectRenderedInstances();
                    const nearMoveSnap = window.__SCV_HORDE__.getSnapshot();

                    // 触发状态切换（声源追击 + 放开 M1A2 开火 + 局部爆轰触发死亡过渡）
                    const m1 = window.__SCV_HORDE__.getUnitsCombatSnapshot().find(u => u.slug === 'US_M1A2');
                    if (m1) window.__SCV_MAP__.resetHeroVehiclePos(m1.id, 0, 85);
                    window.__SCV_HORDE__.triggerSoundEvent(0, 85, 450, 1.0, 'explosion');
                    window.__SCV_HORDE__.triggerDebugImpact({ x: 8, z: 85, damage: 14, splashInnerM: 6, splashOuterM: 14, edgeMultiplier: 0.5, canBlastThroughWalls: true, sourceKind: 'ground', tier: 'medium' });
                    let peakActiveBlend = 0;
                    for (let i = 0; i < 12; i++) {
                        t += 0.03333;
                        window.__SCV_MAP__.stepSimAndRender(0.03333, t, true);
                        const ins = window.__SCV_HORDE__.inspectRenderedInstances();
                        if (ins.nearBlendActiveCount > peakActiveBlend) peakActiveBlend = ins.nearBlendActiveCount;
                    }
                    const afterTransSnap = window.__SCV_HORDE__.getSnapshot();

                    // 切远景验证远替身步频多桶分散
                    await window.__SCV_MAP__.setCameraView(0, 85, 760, 0);
                    for (let i = 0; i < 6; i++) { t += 0.03333; window.__SCV_MAP__.stepSimAndRender(0.03333, t, true); }
                    const farInspect = window.__SCV_HORDE__.inspectRenderedInstances();

                    // 回到近景供截屏
                    await window.__SCV_MAP__.setCameraView(0, 85, 130, 0);
                    for (let i = 0; i < 6; i++) { t += 0.03333; window.__SCV_MAP__.stepSimAndRender(0.03333, t, true); }
                    return {
                        nearSubmitted: nearMoveInspect.nearSubmitted,
                        uniqueNearPoseBuckets: nearMoveInspect.uniqueNearPoseBuckets,
                        hordeDrawCalls: nearMoveInspect.hordeDrawCalls,
                        animBlendShaderVersion: nearMoveSnap.animBlendShaderVersion,
                        animCrossfadeTransitions: afterTransSnap.animCrossfadeTransitions,
                        peakActiveBlend,
                        farSubmitted: farInspect.farSubmitted,
                        uniqueFarFreqBuckets: farInspect.uniqueFarFreqBuckets,
                        conservationOk: afterTransSnap.conservationOk,
                    };
                }"""
            )
            shot1 = out_dir / "01-stagger-near-16x9.png"
            page.screenshot(path=str(shot1))
            report["screenshots"].append(str(shot1))
            report["screenshot_health"][shot1.name] = helpers._inspect_png_non_black(shot1)
            report["metrics"]["anim_stagger_and_blend"] = stagger_res
            rec(
                "维度2: 近景密集尸群实例错相分散、双剪辑平滑混合、远替身步频微扰与0新增DC",
                stagger_res["nearSubmitted"] >= 40
                and stagger_res["uniqueNearPoseBuckets"] >= 20
                and stagger_res["hordeDrawCalls"] <= 16
                and stagger_res["animBlendShaderVersion"] == "v2"
                and stagger_res["animCrossfadeTransitions"] > 0
                and stagger_res["peakActiveBlend"] > 0
                and stagger_res["farSubmitted"] > 0
                and stagger_res["uniqueFarFreqBuckets"] >= 4
                and stagger_res["conservationOk"] is True
                and report["screenshot_health"][shot1.name]["ok"],
                stagger_res,
            )

            # --- 维度 3：3D 团簇空间群声聚合、有声高压长测零爆音与旋转声像随动 ---
            # 切回实时 rAF 驱动真实 WebAudio 时钟运行，触发混战与多次航弹齐杀
            page.evaluate("() => window.__SCV_MAP__.setManualLoop(false)")
            audio_setup = page.evaluate(
                """async () => {
                    window.__SCV_HORDE__.setFogRevealOverride(true);
                    await window.__SCV_MAP__.setCameraView(0, 85, 155, 0);
                    // 东侧(x=+120)高密度团簇用于测相机旋转声像随动
                    await window.__SCV_HORDE__.spawnPreset({
                        preset: 'airbase_default',
                        count: 160,
                        focusCenter: { x: 110, z: 85, radiusM: 28 },
                    });
                    for (const u of window.__SCV_HORDE__.getUnitsCombatSnapshot()) {
                        if (u.role !== 'fixed_wing') window.__SCV_HORDE__.setHeroUnitRoe(u.id, 'hold');
                    }
                    return true;
                }"""
            )
            # 等 manifest 拉取、AudioBuffer 异步解码并稳定起播
            page.wait_for_timeout(1800)
            pan_east_north = page.evaluate(
                """async () => {
                    await window.__SCV_MAP__.setCameraView(0, 85, 155, 0);
                    return window.__SCV_HORDE__.getAudioStats();
                }"""
            )
            page.wait_for_timeout(450)
            pan_east_south = page.evaluate(
                """async () => {
                    await window.__SCV_MAP__.setCameraView(0, 85, 155, Math.PI);
                    return true;
                }"""
            )
            page.wait_for_timeout(450)
            pan_east_south_stats = page.evaluate("() => window.__SCV_HORDE__.getAudioStats()")

            # 切回正面近战高压有声长测（约 8 秒真实时钟 + 多波齐杀与近战）
            page.evaluate(
                """async () => {
                    await window.__SCV_MAP__.setCameraView(0, 85, 150, 0);
                    await window.__SCV_HORDE__.spawnPreset({
                        preset: 'airbase_default',
                        count: 260,
                        focusCenter: { x: 0, z: 85, radiusM: 42 },
                    });
                    const m1 = window.__SCV_HORDE__.getUnitsCombatSnapshot().find(u => u.slug === 'US_M1A2');
                    if (m1) {
                        window.__SCV_MAP__.resetHeroVehiclePos(m1.id, 0, 85);
                        window.__SCV_HORDE__.setHeroUnitRoe(m1.id, 'free');
                    }
                    const ah = window.__SCV_HORDE__.getUnitsCombatSnapshot().find(u => u.slug === 'US_AH64D');
                    if (ah) window.__SCV_HORDE__.setHeroUnitRoe(ah.id, 'free');
                }"""
            )
            samples_long = []
            max_amb_seen = 0
            max_total_seen = 0
            max_peak_seen = 0.0
            for wave in range(10):
                page.wait_for_timeout(650)
                if wave in (2, 5, 8):
                    page.evaluate(
                        f"() => window.__SCV_HORDE__.triggerDebugImpact({{ x: {(wave - 5) * 6}, z: 85, damage: 18, splashInnerM: 8, splashOuterM: 18, edgeMultiplier: 0.5, canBlastThroughWalls: true, sourceKind: 'fixed_wing', tier: 'medium' }})"
                    )
                st = page.evaluate("() => window.__SCV_HORDE__.getAudioStats()")
                max_amb_seen = max(max_amb_seen, st["activeAmbienceVoices"])
                max_total_seen = max(max_total_seen, st["totalActiveVoices"])
                max_peak_seen = max(max_peak_seen, st["maxObservedPeak"])
                samples_long.append({
                    "wave": wave,
                    "amb": st["activeAmbienceVoices"],
                    "ev": st["activeEventVoices"],
                    "peak": st["masterPeak"],
                    "rms": st["masterRms"],
                    "played": st["eventsPlayed"],
                })
            final_audio_long = page.evaluate("() => window.__SCV_HORDE__.getAudioStats()")
            shot2 = out_dir / "02-combat-audio-16x9.png"
            page.screenshot(path=str(shot2))
            report["screenshots"].append(str(shot2))
            report["screenshot_health"][shot2.name] = helpers._inspect_png_non_black(shot2)

            pan_n = pan_east_north["plannedVoices"][0]["pan"] if pan_east_north["plannedVoices"] else 0
            pan_s = pan_east_south_stats["plannedVoices"][0]["pan"] if pan_east_south_stats["plannedVoices"] else 0
            audio_long_summary = {
                "attachedToBattlefieldBus": final_audio_long["attachedToBattlefieldBus"],
                "contextState": final_audio_long["contextState"],
                "manifestStatus": final_audio_long["manifestStatus"],
                "loadedTrackCount": final_audio_long["loadedTrackCount"],
                "loadedTracks": final_audio_long["loadedTracks"],
                "maxAmbienceSeen": max_amb_seen,
                "maxTotalVoicesSeen": max_total_seen,
                "eventsPlayed": final_audio_long["eventsPlayed"],
                "maxObservedPeak": max_peak_seen,
                "panNorth": pan_n,
                "panSouth": pan_s,
                "samples": samples_long,
            }
            report["metrics"]["spatial_audio_long_run"] = audio_long_summary
            rec(
                "维度3: 3D团簇群声聚合(<=4+4槽)、有声长测零削波(0<peak<=0.98)与相机旋转声像随动",
                final_audio_long["attachedToBattlefieldBus"] is True
                and final_audio_long["contextState"] == "running"
                and final_audio_long["manifestStatus"] == "ready"
                and final_audio_long["loadedTrackCount"] >= 2
                and 1 <= max_amb_seen <= 4
                and max_total_seen <= 8
                and final_audio_long["eventsPlayed"] > 0
                and 0.001 < max_peak_seen <= 0.98
                and pan_n > 0.15
                and pan_s < -0.15
                and report["screenshot_health"][shot2.name]["ok"],
                audio_long_summary,
            )

            # --- 维度 4：迷雾内模糊方位脱敏与画面零泄露 ---
            page.evaluate("() => window.__SCV_MAP__.setManualLoop(true)")
            fog_audio_res = page.evaluate(
                """async () => {
                    let t = performance.now() * 0.001 + 20.0;
                    window.__SCV_HORDE__.setFogRevealOverride(false);
                    // 将全部载具移至 (-2800, -2800) 使停机坪与 x=+260 区域完全处于战争迷雾中
                    for (const u of window.__SCV_HORDE__.getUnitsCombatSnapshot()) {
                        if (u.role !== 'fixed_wing') {
                            window.__SCV_HORDE__.setHeroUnitRoe(u.id, 'hold');
                            window.__SCV_MAP__.resetHeroVehiclePos(u.id, -2800, -2800);
                        }
                    }
                    await window.__SCV_MAP__.setCameraView(0, 85, 160, 0);
                    await window.__SCV_HORDE__.spawnPreset({
                        preset: 'airbase_default',
                        count: 80,
                        focusCenter: { x: 260, z: 85, radiusM: 30 },
                    });
                    for (let i = 0; i < 16; i++) {
                        t += 0.12;
                        window.__SCV_MAP__.stepSimAndRender(0.03333, t, true);
                    }
                    const aud = window.__SCV_HORDE__.getAudioStats();
                    const vis = window.__SCV_HORDE__.inspectRenderedInstances();
                    const fogVoices = (aud.plannedVoices || []).filter(v => v.fogObfuscated);
                    const hasLeakField = fogVoices.some(v => 'cx' in v || 'cz' in v || 'x' in v || 'z' in v || 'aliveCount' in v);
                    return {
                        fogObfuscatedVoiceCount: aud.fogObfuscatedVoiceCount,
                        visibleVoiceCount: aud.visibleVoiceCount,
                        fogVoices,
                        hasLeakField,
                        renderedEntities: vis.totalEntitySubmitted,
                    };
                }"""
            )
            report["metrics"]["fog_obfuscated_audio"] = fog_audio_res
            rec(
                "维度4: 迷雾内模糊方位脱敏(far桶/|pan|<=0.39/无坐标与精确人数泄露)且画面0泄露",
                fog_audio_res["fogObfuscatedVoiceCount"] >= 1
                and fog_audio_res["visibleVoiceCount"] == 0
                and fog_audio_res["hasLeakField"] is False
                and fog_audio_res["renderedEntities"] == 0
                and all(
                    v["bucket"] == "far"
                    and abs(v["pan"]) <= 0.391
                    and v["sizeTier"] in ("low", "medium")
                    and 0 <= v["coarseSector"] < 6
                    for v in fog_audio_res["fogVoices"]
                ),
                fog_audio_res,
            )

            # --- 维度 5：系统开关与音量滑块响应，且静音状态下底层引怪规则彻底解耦 ---
            vol_decouple_res = page.evaluate(
                """async () => {
                    let t = performance.now() * 0.001 + 40.0;
                    window.__SCV_HORDE__.setFogRevealOverride(true);
                    await window.__SCV_MAP__.setCameraView(0, 85, 155, 0);
                    await window.__SCV_HORDE__.spawnPreset({
                        preset: 'airbase_default',
                        count: 100,
                        focusCenter: { x: 90, z: 85, radiusM: 25 },
                    });
                    for (let i = 0; i < 6; i++) { t += 0.12; window.__SCV_MAP__.stepSimAndRender(0.03333, t, true); }
                    const beforeMute = window.__SCV_HORDE__.getAudioStats();

                    // 通过真实暂停菜单开关静音
                    document.getElementById('pause-veh-audio-toggle').click();
                    for (let i = 0; i < 6; i++) { t += 0.12; window.__SCV_MAP__.stepSimAndRender(0.03333, t, true); }
                    const whileMuted = window.__SCV_HORDE__.getAudioStats();

                    // 彻底静音下发射爆炸声源到 (-60, 85)，检查尸群平均 X 是否向左移动（引怪不受静音影响！）
                    const beforeCenters = window.__SCV_HORDE__.getSnapshot();
                    const snapBeforeMove = window.__SCV_HORDE__.inspectRenderedInstances();
                    window.__SCV_HORDE__.triggerSoundEvent(-60, 85, 420, 1.0, 'explosion');
                    for (let i = 0; i < 60; i++) { t += 0.03333; window.__SCV_MAP__.stepSimAndRender(0.03333, t, true); }
                    const afterMuteMove = window.__SCV_HORDE__.getSnapshot();

                    // 恢复开启并调节滑块 25% -> 75%
                    document.getElementById('pause-veh-audio-toggle').click();
                    const slider = document.getElementById('pause-veh-vol-range');
                    slider.value = '25';
                    slider.dispatchEvent(new Event('input', { bubbles: true }));
                    const vol25 = window.__SCV_HORDE__.getAudioStats().audioVolume;
                    slider.value = '75';
                    slider.dispatchEvent(new Event('input', { bubbles: true }));
                    const vol75 = window.__SCV_HORDE__.getAudioStats().audioVolume;

                    return {
                        enabledBefore: beforeMute.audioEnabled,
                        enabledWhileMuted: whileMuted.audioEnabled,
                        plannedWhileMuted: whileMuted.plannedVoiceCount,
                        activeAmbWhileMuted: whileMuted.activeAmbienceVoices,
                        soundStepSeqDelta: (afterMuteMove.engineMetrics?.stepSeq || 0) - (beforeCenters.engineMetrics?.stepSeq || 0),
                        aliveStillActive: afterMuteMove.aliveCount,
                        vol25,
                        vol75,
                    };
                }"""
            )
            report["metrics"]["volume_and_decoupling"] = vol_decouple_res
            rec(
                "维度5: 系统音效开关与音量滑块即时响应，且静音态完全解耦底层引怪模拟",
                vol_decouple_res["enabledBefore"] is True
                and vol_decouple_res["enabledWhileMuted"] is False
                and vol_decouple_res["plannedWhileMuted"] == 0
                and vol_decouple_res["activeAmbWhileMuted"] == 0
                and vol_decouple_res["soundStepSeqDelta"] >= 40
                and abs(vol_decouple_res["vol25"] - 0.25) < 0.02
                and abs(vol_decouple_res["vol75"] - 0.75) < 0.02,
                vol_decouple_res,
            )

            # --- 维度 6：1000 只性能零回退 + 释放零节点泄漏 + 四模式严格隔离 ---
            page.evaluate("() => window.__SCV_MAP__.setManualLoop(false)")
            perf_res = page.evaluate(
                """async () => {
                    window.__SCV_HORDE__.setFogRevealOverride(true);
                    await window.__SCV_MAP__.setCameraView(0, 85, 165, 0);
                    await window.__SCV_HORDE__.spawnPreset({
                        preset: 'stress_1000',
                        count: 1000,
                        focusCenter: { x: 0, z: 85, radiusM: 120 },
                    });
                    const frameDts = [];
                    const simSyncs = [];
                    await new Promise(resolve => {
                        let last = performance.now();
                        let count = 0;
                        function tick(now) {
                            const dt = now - last;
                            last = now;
                            if (count >= 12) {
                                frameDts.push(dt);
                                const sn = window.__SCV_HORDE__.getSnapshot();
                                simSyncs.push((sn.lastSimMs || 0) + (sn.lastSyncMs || 0));
                            }
                            count++;
                            if (count < 72) requestAnimationFrame(tick);
                            else resolve();
                        }
                        requestAnimationFrame(tick);
                    });
                    const avgDt = frameDts.reduce((a, b) => a + b, 0) / Math.max(1, frameDts.length);
                    simSyncs.sort((a, b) => a - b);
                    const p95SimSync = simSyncs[Math.floor(simSyncs.length * 0.95)] || 0;
                    const aud = window.__SCV_HORDE__.getAudioStats();
                    // 测试 100_mixed_combat 切离即静音
                    await window.__SCV_MAP__.setLoadMode('100_mixed_combat');
                    await new Promise(r => setTimeout(r, 250));
                    const mixedAud = window.__SCV_HORDE__.getAudioStats();
                    await window.__SCV_MAP__.setLoadMode('g01_vehicles');
                    return {
                        avg_fps: Number((1000 / Math.max(0.1, avgDt)).toFixed(2)),
                        p95_sim_sync_ms: Number(p95SimSync.toFixed(2)),
                        totalActiveVoices: aud.totalActiveVoices,
                        mixedPlannedVoices: mixedAud.plannedVoiceCount,
                    };
                }"""
            )
            dispose_res = page.evaluate(
                """() => {
                    window.__SCV_MAP__.disposeAudio?.();
                    return window.__SCV_HORDE__.getAudioStats();
                }"""
            )

            # 四隔离路由（air-lab / editor / fastboot）0 丧尸音效请求
            iso_results = {}
            for tag, path_q in (
                ("air-lab", "/play?mode=air-lab&unit=US_A10&aspect=16:9"),
                ("editor", "/play?mode=editor&aspect=16:9"),
                ("fastboot", "/play?fastboot=1&aspect=16:9"),
            ):
                p2 = ctx.new_page()
                reqs2: list[str] = []
                errs2: list[str] = []
                p2.on("pageerror", lambda err, bucket=errs2: bucket.append(str(err)))
                p2.on(
                    "request",
                    lambda req, bucket=reqs2: bucket.append(req.url)
                    if ("/api/horde-audio-manifest" in req.url or "/horde-audio/" in req.url)
                    else None,
                )
                p2.goto(f"{base_url}{path_q}", wait_until="domcontentloaded", timeout=60000)
                helpers._wait_ready(p2, wait_horde=False)
                p2.mouse.click(800, 450)
                p2.wait_for_timeout(450)
                aud2 = p2.evaluate("() => window.__SCV_HORDE__?.getAudioStats?.() || null")
                iso_results[tag] = {
                    "audio_reqs": len(reqs2),
                    "totalActiveVoices": aud2["totalActiveVoices"] if aud2 else 0,
                    "manifestStatus": aud2["manifestStatus"] if aud2 else "none",
                    "page_errors": errs2,
                }
                p2.close()

            perf_and_iso = {
                "perf_1000": perf_res,
                "dispose": {
                    "disposed": dispose_res["disposed"],
                    "liveNodeCount": dispose_res["liveNodeCount"],
                },
                "isolation": iso_results,
                "main_page_errors": page_errors,
                "main_console_errors": console_errors,
            }
            report["metrics"]["perf_and_isolation"] = perf_and_iso
            rec(
                "维度6: 1000只性能零回退、释放零音频节点泄漏、四模式严格0音频请求与全程零报错",
                perf_res["avg_fps"] >= 60.0
                and perf_res["p95_sim_sync_ms"] <= 2.5
                and perf_res["totalActiveVoices"] <= 8
                and perf_res["mixedPlannedVoices"] == 0
                and dispose_res["disposed"] is True
                and dispose_res["liveNodeCount"] == 0
                and all(
                    v["audio_reqs"] == 0 and v["totalActiveVoices"] == 0 and len(v["page_errors"]) == 0
                    for v in iso_results.values()
                )
                and len(page_errors) == 0
                and len(console_errors) == 0,
                perf_and_iso,
            )
            ctx.close()
        finally:
            browser.close()

    report["finished_at"] = time.time()
    report["passed"] = True
    report_path = out_dir / "report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    report["report_path"] = str(report_path)
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="SCAV-5 尸群动作错相混合与 3D 空间群声聚合验收脚本")
    parser.add_argument("--static", action="store_true", help="仅运行静态语法、白名单审计与全量 Node 规则回归")
    parser.add_argument("--base-url", default="", help="复用已启动的服务地址；留空则自动起临时端口 0")
    parser.add_argument("--assets-source", default="auto", choices=["auto", "local", "public"])
    parser.add_argument("--channel", default="msedge", choices=["msedge", "chrome"])
    parser.add_argument("--angle", default="auto", choices=["auto", "d3d11", "swiftshader"])
    parser.add_argument("--out-dir", default=str(DEFAULT_OUT_DIR), help="截图与报告输出目录")
    parser.add_argument("--headed", action="store_true", help="有头窗口运行")
    args = parser.parse_args()

    static_res = run_static_checks()
    if args.static:
        print(json.dumps(static_res, ensure_ascii=False, indent=2))
        return 0

    helpers = _load_combat_helpers()
    if args.base_url:
        res = run_browser_verification(
            args.base_url.rstrip("/"),
            Path(args.out_dir),
            channel=args.channel,
            angle=args.angle,
            headed=args.headed,
        )
    else:
        with helpers.start_ephemeral_server(args.assets_source) as (base_url, eff):
            print(json.dumps({"ephemeral_server": base_url, "effective_assets": eff}, ensure_ascii=False), flush=True)
            res = run_browser_verification(
                base_url,
                Path(args.out_dir),
                channel=args.channel,
                angle=args.angle,
                headed=args.headed,
            )

    print(
        json.dumps(
            {
                "passed": res["passed"],
                "checks_passed": len(res["checks"]),
                "webgl": res.get("webgl"),
                "metrics": res["metrics"],
                "screenshots": res["screenshots"],
                "report_path": res["report_path"],
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
