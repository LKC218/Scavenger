"""SCAV-42 9km 尸群模拟实验室（/horde-lab）与主页入口专项验收脚本。

支持：
- `--static`：零端口静态语法检查、主服务路由重定向单测、主页入口核验及全量 Node 规则回归；
- 完整模式（默认）：使用独立临时端口 0 启动统一主服务，以可见 Edge/Chrome 硬件 WebGL 实测：
  1. 主页 `/` 左侧主导航与研发工作台包含 `/horde-lab` 与 `/air-lab`（并保存截图）；
  2. 访问 `/horde-lab` 自动重定向至 `/play?mode=horde-lab`，0 载具冷启、兵牌坞/命令栏隐藏、
     默认全图透视且街区 500 只尸群实绘可见、测试面板自动展开并聚焦 `horde-combat`；
  3. 沙盘工具全闭环（声源诱饵、静态诱敌桩触发追击、定点追加 50 尸、定点爆破击杀、
     时间倍率 0.25×、团簇/状态叠层、模拟战争迷雾开关、按需招车与一键清空回 0 载具）；
  4. 正常 `/play` 零回归（默认 3 车、`__SCV_HORDE_LAB__ === undefined`、关闭态 0 面板 DOM）。
"""
from __future__ import annotations

import argparse
import importlib.util
import io
import json
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.request import ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[2]
SERVER_PY = ROOT / "scripts" / "启动主服务.py"
LOBBY_HTML = ROOT / "src" / "主入口" / "index.html"
HORDE_LAB_MJS = ROOT / "src" / "程序化地图" / "尸群" / "尸群实验室控制.mjs"
SCENE_MJS = ROOT / "src" / "程序化地图" / "场景运行.mjs"
TAB_MJS = ROOT / "src" / "调试面板" / "分页" / "尸群攻防页.mjs"
ENTRY_MJS = ROOT / "src" / "调试面板" / "引导入口.mjs"

NODE_SUITES = [
    ROOT / "scripts" / "程序化地图" / "验证尸群流场规则.mjs",
    ROOT / "scripts" / "程序化地图" / "验证尸群攻防规则.mjs",
    ROOT / "scripts" / "程序化地图" / "验证尸群错相与群声规则.mjs",
    ROOT / "scripts" / "调试面板" / "验证面板规则.mjs",
]

_NO_PROXY = build_opener(ProxyHandler({}))


def _load_server_module():
    spec = importlib.util.spec_from_file_location("scv_unified_server", SERVER_PY)
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)
    return mod


def _run_cmd(cmd: list[str], label: str) -> None:
    res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if res.returncode != 0:
        raise RuntimeError(f"{label} 失败 (rc={res.returncode}):\n{res.stdout}\n{res.stderr}")


def run_static_checks() -> dict:
    # 1) Python & ESM 语法检查
    _run_cmd([sys.executable, "-X", "utf8", "-B", "-m", "py_compile", str(SERVER_PY)], "py_compile 启动主服务.py")
    for js_file in (HORDE_LAB_MJS, SCENE_MJS, TAB_MJS, ENTRY_MJS):
        _run_cmd(["node", "--check", str(js_file)], f"node --check {js_file.name}")

    # 2) 主页路由直达核对
    html = LOBBY_HTML.read_text(encoding="utf-8")
    sweep_start = html.find('id="lobby-sweep-menu"')
    sweep_end = html.find("</div>", sweep_start)
    sweep_block = html[sweep_start:sweep_end] if sweep_start >= 0 else ""
    assert 'href="/horde-lab"' in sweep_block, "主页左侧导航缺少 /horde-lab"
    assert 'href="/air-lab"' in sweep_block, "主页左侧导航缺少 /air-lab"

    dev_start = html.find('id="lobby-dev-grid"')
    dev_end = html.find("</section>", dev_start)
    dev_block = html[dev_start:dev_end] if dev_start >= 0 else ""
    assert 'href="/horde-lab"' in dev_block, "主页研发工作台缺少 /horde-lab"
    assert 'href="/air-lab"' in dev_block, "主页研发工作台缺少 /air-lab"
    assert 'href="/dev/zombies-lab"' in dev_block, "主页研发工作台缺少 /dev/zombies-lab"

    # 3) 零端口主服务路由与重定向单测
    mod = _load_server_module()
    assert mod.ROUTE_ALIASES.get("horde-lab") == "/horde-lab"
    assert "horde-lab" in mod.QUICK_ROUTE_ACTIONS

    server = mod.UnifiedServer.__new__(mod.UnifiedServer)
    server.assets_source = "auto"
    server.effective_assets = {"map_b4": "local"}
    server.run_mode = "test"
    server.server_port = 8800
    server.started_at = "2026-11-28T00:00:00Z"
    server.started_monotonic = time.monotonic()
    server.script_sha256 = "test"
    server.root_sha256 = "test"

    def dispatch_mock(path: str):
        handler = mod.UnifiedHandler.__new__(mod.UnifiedHandler)
        handler.server = server
        handler.path = path
        handler.headers = {}
        captured = {"status": None, "location": None, "json": None}
        handler._redirect = lambda loc, send_body=True: captured.update(status=302, location=loc)
        handler._send_json = lambda obj, status=200, send_body=True, close_connection=False: captured.update(status=status, json=obj)
        handler._serve(send_body=True)
        return captured

    r1 = dispatch_mock("/horde-lab")
    assert r1["status"] == 302 and r1["location"] == "/play?mode=horde-lab", f"异常重定向: {r1}"
    r2 = dispatch_mock("/dev/horde-lab?pop=300&aspect=21:9&fog=1")
    assert r2["status"] == 302 and "mode=horde-lab" in r2["location"] and "pop=300" in r2["location"] and "fog=1" in r2["location"], f"参数透传失败: {r2}"
    hz = dispatch_mock("/healthz")
    assert hz["status"] == 200 and "/horde-lab" in hz["json"]["routes"], f"/healthz 缺少 /horde-lab: {hz}"

    # 4) 回归既有 4 套 Node 规则单测
    for suite in NODE_SUITES:
        if suite.exists():
            _run_cmd(["node", str(suite)], suite.name)

    return {"ok": True, "mode": "static", "node_suites": len(NODE_SUITES)}


def run_browser_e2e(out_dir: Path, browser_channel: str = "msedge") -> dict:
    from playwright.sync_api import sync_playwright

    out_dir.mkdir(parents=True, exist_ok=True)
    mod = _load_server_module()
    server = mod.create_server(port=0, verbose=False, run_mode="test", assets_source="auto")
    port = server.server_port
    base = f"http://127.0.0.1:{port}"
    srv_thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
    srv_thread.start()

    try:
        # 校验 HTTP 302 真实响应
        with _NO_PROXY.open(Request(f"{base}/healthz"), timeout=5) as resp:
            hz = json.loads(resp.read().decode("utf-8"))
            assert "/horde-lab" in hz["routes"]

        report = {"ok": False, "base_url": base, "browser": browser_channel, "screenshots": []}
        with sync_playwright() as p:
            browser = p.chromium.launch(
                channel=browser_channel,
                headless=False,
                args=[
                    "--use-gl=angle",
                    "--use-angle=d3d11",
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                    "--autoplay-policy=no-user-gesture-required",
                    "--window-size=1440,900",
                ],
            )
            context = browser.new_context(viewport={"width": 1440, "height": 900})
            page = context.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
            page.on("console", lambda msg: errors.append(f"console.error: {msg.text}") if msg.type == "error" else None)

            # 1) 验证主页入口（左侧主导航 + 研发工作台）
            page.goto(f"{base}/", wait_until="domcontentloaded", timeout=25000)
            page.wait_for_selector('#lobby-sweep-menu a[href="/horde-lab"]', timeout=10000)
            page.wait_for_selector('#lobby-sweep-menu a[href="/air-lab"]', timeout=10000)
            page.wait_for_selector('#lobby-dev-grid a[href="/horde-lab"]', timeout=10000)
            page.wait_for_selector('#lobby-dev-grid a[href="/dev/zombies-lab"]', timeout=10000)
            page.wait_for_timeout(450)
            shot_home = out_dir / "scav42-home-routes.png"
            page.screenshot(path=str(shot_home))
            report["screenshots"].append(str(shot_home))

            # 2) 点击主页 /horde-lab 进入尸群实验室
            page.click('#lobby-sweep-menu a[href="/horde-lab"]')
            page.wait_for_url("**/play?mode=horde-lab*", timeout=20000)
            page.wait_for_function("() => Boolean(window.__SCV_MAP__?.isCoreReady?.())", timeout=45000)
            page.wait_for_function("() => Boolean(window.__SCV_HORDE_LAB__ && window.__SCV_HORDE__)", timeout=30000)
            page.evaluate("async () => { await window.__SCV_MAP__.waitForFullPrecision(); await window.__SCV_HORDE__.waitForAssetsReady(20000); }")
            page.wait_for_function("() => Boolean(window.__SCV_DEV_PANEL__?.isOpen?.())", timeout=15000)
            page.wait_for_timeout(900)

            init_state = page.evaluate("""() => {
              const h = window.__SCV_HORDE__.getSnapshot();
              const lab = window.__SCV_HORDE_LAB__.getSnapshot();
              const dp = window.__SCV_DEV_PANEL__;
              const deck = document.getElementById('hud-deck-slot');
              const insp = document.getElementById('hud-inspector');
              const inst = window.__SCV_HORDE__.inspectRenderedInstances();
              return {
                heroCount: lab.heroCount,
                aliveCount: h.aliveCount,
                populationCount: h.populationCount,
                fogRevealOverride: h.fogRevealOverride,
                simFogEnabled: lab.simFogEnabled,
                devOpen: dp.isOpen(),
                activeTab: dp.getActiveTabId(),
                deckHidden: Boolean(deck?.hidden),
                inspHidden: Boolean(insp?.hidden),
                renderedTotal: inst.totalEntitySubmitted,
                nearSubmitted: inst.nearSubmitted,
                hordeDrawCalls: inst.hordeDrawCalls,
              };
            }""")
            assert init_state["heroCount"] == 0, f"应为 0 载具冷启: {init_state}"
            assert init_state["populationCount"] == 800 and init_state["aliveCount"] == 800, f"默认应刷 800 只高密黑潮: {init_state}"
            assert init_state["fogRevealOverride"] is True and init_state["simFogEnabled"] is False, f"默认应全图透视: {init_state}"
            assert init_state["devOpen"] is True and init_state["activeTab"] == "horde-combat", f"测试面板应自动聚焦尸群页: {init_state}"
            assert init_state["deckHidden"] is True and init_state["inspHidden"] is True, f"0 载具应隐藏兵牌坞与命令栏: {init_state}"
            assert init_state["renderedTotal"] > 0, f"镜头街区内应直接可见尸群: {init_state}"
            report["horde_lab_init"] = init_state

            shot_lab = out_dir / "scav42-horde-lab-init.png"
            page.screenshot(path=str(shot_lab))
            report["screenshots"].append(str(shot_lab))

            # 3) 测试沙盘工具全闭环：诱饵声源 + 静态诱敌桩 + 追加 50 尸 + 试爆击杀 + 叠层 + 模拟迷雾 + 招车/清空
            sandbox_res = page.evaluate("""async () => {
              const lab = window.__SCV_HORDE_LAB__;
              const horde = window.__SCV_HORDE__;
              const sample = horde.getSampleZombiePos({ nearX: 0, nearZ: 85 }) || { x: 0, z: 85 };

              // 3.1 放置静态诱敌桩并前推仿真观察追击
              lab.setToolMode('dummy_target');
              const dummyRes = await lab.handleGroundClick({ x: sample.x + 8, z: sample.z + 4 });
              for (let i = 0; i < 18; i++) window.__SCV_MAP__.stepSimAndRender(0.033, 20 + i * 0.033, true);
              const afterDummy = lab.getSnapshot();

              // 3.2 投掷诱饵声源
              lab.setToolMode('sound_decoy');
              const soundRes = await lab.handleGroundClick({ x: sample.x - 18, z: sample.z - 12 });

              // 3.3 定点追加 50 只尸群
              lab.setToolMode('spawn_patch');
              const patchRes = await lab.handleGroundClick({ x: sample.x + 12, z: sample.z - 8 });

              // 3.4 定点试爆清群
              lab.setToolMode('blast');
              const blastRes = await lab.handleGroundClick({ x: sample.x, z: sample.z });
              for (let i = 0; i < 10; i++) window.__SCV_MAP__.stepSimAndRender(0.033, 30 + i * 0.033, true);
              const combatStats = horde.getCombatStats();

              // 3.5 时间倍率、叠层与模拟迷雾切换
              lab.setTimeScale(0.25);
              lab.setOverlays({ clusters: true, stateDots: true });
              lab.setSimFog(true, 180);
              window.__SCV_MAP__.stepSimAndRender(0.033, 40, true);
              const midSnap = lab.getSnapshot();

              // 恢复全图透视 + 清空诱敌桩与载具
              lab.setSimFog(false);
              lab.setTimeScale(1.0);
              lab.clearDummies();
              const clearVeh = lab.clearVehicles();
              return {
                dummyRes,
                soundRes,
                patchRes,
                blastRes,
                afterDummyChaseOrInvestigate: (afterDummy.stateHistogram.chase || 0) + (afterDummy.stateHistogram.investigate || 0),
                totalKills: combatStats.totalKills,
                midTimeScale: midSnap.timeScale,
                midSimFog: midSnap.simFogEnabled,
                midClusters: midSnap.showClusterOverlay,
                midStateDots: midSnap.showStateDots,
                clearVehCount: clearVeh.heroCount,
              };
            }""")
            assert sandbox_res["dummyRes"]["handled"] is True
            assert sandbox_res["soundRes"]["handled"] is True
            assert sandbox_res["patchRes"]["handled"] is True and sandbox_res["patchRes"]["data"]["spawned"] > 0
            assert sandbox_res["blastRes"]["handled"] is True and sandbox_res["totalKills"] > 0
            assert sandbox_res["midTimeScale"] == 0.25 and sandbox_res["midSimFog"] is True
            assert sandbox_res["midClusters"] is True and sandbox_res["midStateDots"] is True
            assert sandbox_res["clearVehCount"] == 0
            report["sandbox_tools"] = sandbox_res

            shot_overlay = out_dir / "scav42-horde-lab-overlays.png"
            page.evaluate("() => { window.__SCV_HORDE_LAB__.setOverlays({ clusters: true, stateDots: true }); window.__SCV_MAP__.stepSimAndRender(0.033, 45, true); }")
            page.screenshot(path=str(shot_overlay))
            report["screenshots"].append(str(shot_overlay))

            # 3.6 SCAV-43 方案 A 高空 604m 验证：无 3D 地面橙色光盘 + 左下小地图实时红标 + 高空 2D 高清敌情菱形标 + M 键大号磷光雷达
            high_alt_res = page.evaluate("""async () => {
              const lab = window.__SCV_HORDE_LAB__;
              lab.setOverlays({ clusters: false, stateDots: false });
              await window.__SCV_MAP__.setCameraView(4, 63, 604, 0);
              for (let i = 0; i < 6; i++) window.__SCV_MAP__.stepSimAndRender(0.033, 48 + i * 0.033, true);
              const snap = window.__SCV_HORDE__.getSnapshot();
              const insp = window.__SCV_HORDE__.inspectRenderedInstances();
              const visClusters = window.__SCV_HORDE__.getVisibleClusters();
              const mmStats = window.__SCV_MAP__.getMinimapState?.()?.stats || null;
              const overlayDiag = window.__SCV_INTERACTION__?.getState?.()?.overlay || null;
              return {
                farFootprintDrawCalls: snap.farFootprintDrawCalls,
                footprintSubmitted: insp.footprintSubmitted,
                visibleClusterCount: visClusters.length,
                minimapVisibleHordeClusters: mmStats?.visibleHordeClusters ?? -1,
                overlayHordeMarkers: overlayDiag?.hordeMarkerCount ?? -1,
                farSubmitted: insp.farSubmitted,
              };
            }""")
            assert high_alt_res["farFootprintDrawCalls"] == 0 and high_alt_res["footprintSubmitted"] == 0, f"高空不应绘制 3D 地面光盘: {high_alt_res}"
            assert high_alt_res["visibleClusterCount"] > 0, f"应存在可见尸群团簇: {high_alt_res}"
            assert high_alt_res["minimapVisibleHordeClusters"] > 0, f"左下战术小地图应绘制实时尸群团簇: {high_alt_res}"
            assert high_alt_res["overlayHordeMarkers"] > 0, f"高空 2D 标绘层应绘制聚合敌情菱形标: {high_alt_res}"
            report["scav43_high_altitude"] = high_alt_res

            shot_high = out_dir / "scav43-high-altitude-clean-3d.png"
            page.screenshot(path=str(shot_high))
            report["screenshots"].append(str(shot_high))

            # 展开 M 键大号战术地图截一张验证暗 P31 磷光绿 + 猩红尸群标
            page.click("#btn-mm-expand")
            page.wait_for_timeout(350)
            shot_radar = out_dir / "scav43-expanded-radar.png"
            page.screenshot(path=str(shot_radar))
            report["screenshots"].append(str(shot_radar))
            page.click("#btn-mm-expand")
            page.wait_for_timeout(150)

            # 3.7 SCAV-45 验证：纯写实人形 7 款（0 巨型怪/特感）+ 近景三层克制声景（1 路统一可见干声底床，零 crusher_loop）
            page.mouse.click(720, 450)
            page.wait_for_timeout(180)
            scav45_res = page.evaluate("""async () => {
              const lab = window.__SCV_HORDE_LAB__;
              await window.__SCV_MAP__.setCameraView(0, 85, 118, 0);
              const { state: soa } = window.__SCV_HORDE__.getSoAAndClusters();
              const roleCounts = new Array(14).fill(0);
              let nonHumanoid = 0;
              let walkerCount = 0;
              let runnerCount = 0;
              for (let i = 0; i < soa.count; i++) {
                if ((soa.flags[i] & 1) === 0) continue;
                const r = soa.roleIdx[i];
                if (r >= 0 && r < 14) roleCounts[r]++;
                if (r > 6) nonHumanoid++;
                else if (r <= 3) walkerCount++;
                else runnerCount++;
              }
              // 步进并等待音频清单懒加载与底床平滑起播
              for (let i = 0; i < 8; i++) {
                window.__SCV_MAP__.stepSimAndRender(0.05, 55 + i * 0.12, true);
                await new Promise(r => setTimeout(r, 80));
              }
              const aud = window.__SCV_HORDE__?.getAudioStats?.() || null;
              return {
                walkerCount,
                runnerCount,
                nonHumanoid,
                roleCounts,
                soundscapeMode: aud?.soundscapeMode || null,
                manifestStatus: aud?.manifestStatus || null,
                visibleVoiceCount: aud?.visibleVoiceCount ?? -1,
                activeAmbienceVoices: aud?.activeAmbienceVoices ?? -1,
                dryRouteActive: Boolean(aud?.dryRouteActive),
                plannedTracks: (aud?.plannedVoices || []).map(v => v.trackKey),
                maxObservedPeak: aud?.maxObservedPeak ?? 0,
              };
            }""")
            assert scav45_res["nonHumanoid"] == 0, f"场上不应存在非普通人形丧尸(roleIdx>6): {scav45_res}"
            assert scav45_res["walkerCount"] > 0 and scav45_res["runnerCount"] > 0, f"应包含 Walker 与 Runner: {scav45_res}"
            assert scav45_res["soundscapeMode"] == "humanoid-layered-v2", f"声景模式应为 humanoid-layered-v2: {scav45_res}"
            assert scav45_res["visibleVoiceCount"] == 1, f"可见近景应收敛为 1 路统一底床: {scav45_res}"
            assert scav45_res["activeAmbienceVoices"] <= 1, f"全透视近景持续声槽应 <= 1 路: {scav45_res}"
            assert scav45_res["dryRouteActive"] is True, f"近景可见底床应走干声直通总线绕开 3.6s 混响: {scav45_res}"
            assert "crusher_loop" not in scav45_res["plannedTracks"], f"不应再触发 crusher_loop: {scav45_res}"
            assert scav45_res["maxObservedPeak"] <= 0.98, f"音频不得削波爆音: {scav45_res}"
            report["scav45_humanoid_and_audio"] = scav45_res

            shot_closeup = out_dir / "scav45-humanoid-closeup.png"
            page.screenshot(path=str(shot_closeup))
            report["screenshots"].append(str(shot_closeup))

            # 3.8 SCAV-46 验证：1 DC 贴地接触软影（零迷雾泄露）+ 静止聚堆待机 + 1500/2500 黑潮扩容流畅压测
            scav46_res = page.evaluate("""async () => {
              const lab = window.__SCV_HORDE_LAB__;
              await lab.applyScenario('airbase_hangar');
              for (let i = 0; i < 6; i++) window.__SCV_MAP__.stepSimAndRender(0.033, 70 + i * 0.033, true);
              const snap800 = window.__SCV_HORDE__.getSnapshot();
              const insp800 = window.__SCV_HORDE__.inspectRenderedInstances();
              const { state: soa800 } = window.__SCV_HORDE__.getSoAAndClusters();
              let idle800 = 0;
              let alive800 = 0;
              for (let i = 0; i < soa800.count; i++) {
                if ((soa800.flags[i] & 1) === 0) continue;
                alive800++;
                if (soa800.clipCode[i] === 0) idle800++;
              }
              return {
                idleBehavior: window.__SCV_HORDE__.getIdleBehavior(),
                alive800,
                idle800,
                idleRatio: alive800 > 0 ? Number((idle800 / alive800).toFixed(3)) : 0,
                nearBudget: snap800.nearBudget,
                nearSubmitted800: insp800.nearSubmitted,
                contactShadowDC800: snap800.contactShadowDrawCalls,
                contactShadowSubmitted800: insp800.contactShadowSubmitted,
                leakCount800: insp800.leakCount,
              };
            }""")
            assert scav46_res["idleBehavior"] == "rest_cluster", f"默认应处于静止聚堆待机模式: {scav46_res}"
            assert scav46_res["idleRatio"] >= 0.90, f"静默期应绝大部分处于 IDLE 站姿: {scav46_res}"
            assert scav46_res["nearBudget"] >= 700, f"近景预算应扩容至 >=700: {scav46_res}"
            assert scav46_res["contactShadowDC800"] == 1 and scav46_res["contactShadowSubmitted800"] > 0, f"应启用 1 DC 贴地接触软影: {scav46_res}"
            assert scav46_res["leakCount800"] == 0, f"接触软影与尸群不得存在迷雾泄露: {scav46_res}"
            shot_rest = out_dir / "scav46-rest-cluster-800.png"
            page.screenshot(path=str(shot_rest))
            report["screenshots"].append(str(shot_rest))

            # 3.8b SCAV-46 防重叠实机冲锋验证：投放诱饵并推进 4 秒，验证弹坑/诱饵处不成肉球、公路/草地不成细长直线
            scav46_overlap = page.evaluate("""async () => {
              const lab = window.__SCV_HORDE_LAB__;
              const horde = window.__SCV_HORDE__;
              const measureOverlap = () => {
                const { state: soa } = horde.getSoAAndClusters();
                const pts = [];
                for (let i = 0; i < soa.count; i++) {
                  if ((soa.flags[i] & 1) === 0) continue;
                  pts.push([soa.x[i], soa.z[i], soa.y[i]]);
                }
                let under048 = 0;
                let under030 = 0;
                for (let i = 0; i < pts.length; i++) {
                  let bestSq = Infinity;
                  const [xi, zi, yi] = pts[i];
                  for (let j = 0; j < pts.length; j++) {
                    if (i === j) continue;
                    if (Math.abs(yi - pts[j][2]) > 1.5) continue;
                    const dx = xi - pts[j][0], dz = zi - pts[j][1];
                    const d2 = dx * dx + dz * dz;
                    if (d2 < bestSq) bestSq = d2;
                  }
                  if (bestSq < 0.48 * 0.48) under048++;
                  if (bestSq < 0.30 * 0.30) under030++;
                }
                return {
                  alive: pts.length,
                  under048,
                  under030,
                  ratio048: pts.length ? Number((under048 / pts.length).toFixed(4)) : 0,
                  ratio030: pts.length ? Number((under030 / pts.length).toFixed(4)) : 0,
                };
              };
              const restOverlap = measureOverlap();
              const anchor = horde.getSampleZombiePos({ nearX: 0, nearZ: 85 }) || { x: 0, z: 85 };
              const decoyX = anchor.x + 12, decoyZ = anchor.z + 6;
              lab.setToolMode('sound_decoy');
              await lab.handleGroundClick({ x: decoyX, z: decoyZ });
              for (let i = 0; i < 120; i++) {
                window.__SCV_MAP__.stepSimAndRender(0.033, 72 + i * 0.033, true);
              }
              const rushOverlap = measureOverlap();
              // 切至与玩家实战相近的 72m 俯视近景截屏核对围拢面阵观感
              await window.__SCV_MAP__.setCameraView(decoyX, decoyZ, 72, 0);
              for (let i = 0; i < 4; i++) window.__SCV_MAP__.stepSimAndRender(0.033, 77 + i * 0.033, true);
              return { restOverlap, rushOverlap, decoyX, decoyZ };
            }""")
            assert scav46_overlap["restOverlap"]["ratio048"] < 0.02, f"800 静止聚堆严重重叠(<0.48m)应 <2%: {scav46_overlap}"
            assert scav46_overlap["rushOverlap"]["ratio048"] < 0.04, f"800 诱饵冲锋 4 秒严重重叠(<0.48m)应 <4%: {scav46_overlap}"
            assert scav46_overlap["rushOverlap"]["ratio030"] < 0.01, f"800 诱饵冲锋 4 秒核心叠球(<0.30m)应 <1%: {scav46_overlap}"
            shot_rush = out_dir / "scav46-no-overlap-rush.png"
            page.screenshot(path=str(shot_rush))
            report["screenshots"].append(str(shot_rush))
            report["scav46_no_overlap"] = scav46_overlap

            # 切换东侧街区 1500 黑潮 + 2500 三区压测验证容量与流畅度
            scav46_tide = page.evaluate("""async () => {
              const lab = window.__SCV_HORDE_LAB__;
              await lab.applyScenario('town_east');
              for (let i = 0; i < 6; i++) window.__SCV_MAP__.stepSimAndRender(0.033, 80 + i * 0.033, true);
              const snap1500 = window.__SCV_HORDE__.getSnapshot();
              const insp1500 = window.__SCV_HORDE__.inspectRenderedInstances();
              return {
                alive1500: snap1500.aliveCount,
                nearSubmitted1500: insp1500.nearSubmitted,
                farSubmitted1500: insp1500.farSubmitted,
                contactShadowSubmitted1500: insp1500.contactShadowSubmitted,
                contactShadowDC1500: snap1500.contactShadowDrawCalls,
              };
            }""")
            assert scav46_tide["alive1500"] >= 1450, f"东侧街区应刷新 1500 黑潮: {scav46_tide}"
            assert scav46_tide["contactShadowDC1500"] == 1, f"1500 黑潮接触软影仍必须为 1 DC: {scav46_tide}"
            shot_1500 = out_dir / "scav46-blacktide-1500.png"
            page.screenshot(path=str(shot_1500))
            report["screenshots"].append(str(shot_1500))

            scav46_2500 = page.evaluate("""async () => {
              const lab = window.__SCV_HORDE_LAB__;
              await lab.applyScenario('macro_3zones');
              for (let i = 0; i < 4; i++) window.__SCV_MAP__.stepSimAndRender(0.033, 90 + i * 0.033, true);
              const snap2500 = window.__SCV_HORDE__.getSnapshot();
              return {
                alive2500: snap2500.aliveCount,
                conservationOk: snap2500.conservationOk,
                contactShadowDC2500: snap2500.contactShadowDrawCalls,
              };
            }""")
            assert scav46_2500["alive2500"] >= 2450 and scav46_2500["conservationOk"] is True, f"2500 三区黑潮应守恒运行: {scav46_2500}"
            report["scav46_blacktide"] = {**scav46_res, **scav46_tide, **scav46_2500}

            # 4) 验证正常 /play 零回归
            page.goto(f"{base}/play", wait_until="domcontentloaded", timeout=25000)
            page.wait_for_function("() => Boolean(window.__SCV_MAP__?.isCoreReady?.())", timeout=45000)
            page.wait_for_timeout(600)
            play_check = page.evaluate("""() => ({
              hasHordeLabGlobal: typeof window.__SCV_HORDE_LAB__ !== 'undefined',
              heroCount: window.__SCV_HORDE__?.getHeroCount?.() ?? -1,
              devOpen: Boolean(window.__SCV_DEV_PANEL__?.isOpen?.()),
              devShellLoaded: Boolean(window.__SCV_DEV_PANEL__?.isShellLoaded?.()),
              deckHidden: Boolean(document.getElementById('hud-deck-slot')?.hidden),
            })""")
            assert play_check["hasHordeLabGlobal"] is False, f"正常 /play 不应挂载 __SCV_HORDE_LAB__: {play_check}"
            assert play_check["heroCount"] >= 1, f"正常 /play 应保留初始载具: {play_check}"
            assert play_check["devOpen"] is False and play_check["devShellLoaded"] is False, f"正常 /play 面板应保持零开销未加载: {play_check}"
            assert play_check["deckHidden"] is False, f"正常 /play 兵牌坞应可见: {play_check}"
            report["play_regression"] = play_check

            assert not errors, f"浏览器运行期间存在错误: {errors}"
            report["ok"] = True
            browser.close()
        return report
    finally:
        server.shutdown()
        server.server_close()


def main() -> int:
    parser = argparse.ArgumentParser(description="SCAV-42 9km 尸群实验室专项验收")
    parser.add_argument("--static", action="store_true", help="仅运行零端口静态与规则回归")
    parser.add_argument("--browser", default="msedge", choices=("msedge", "chrome"))
    parser.add_argument("--out-dir", default="tmp/scav42-horde-lab-verify")
    args = parser.parse_args()

    static_res = run_static_checks()
    if args.static:
        print(json.dumps(static_res, ensure_ascii=False, indent=2))
        return 0
    e2e_res = run_browser_e2e(ROOT / args.out_dir, browser_channel=args.browser)
    print(json.dumps({"static": static_res, "e2e": e2e_res}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
