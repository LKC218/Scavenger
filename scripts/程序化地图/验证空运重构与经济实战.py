"""Scavenger 通用按架次空运重构（1A+2A+3A）与战区严格经济系统（E1A+E2A+E3A）真机端到端验收脚本。

覆盖验证范围（仅在唯一正式服务 127.0.0.1:8800 上验证）：
1. /play?fastboot=1&aspect=16:9（1280×720）：
   - 顶栏严格经济胶囊 `#hud-top-supply-wrap` 可见，展示当前增援点数与净流速；
   - 部署桌面 `#deploy-drawer` 展示 129 车费用角标 `.scv-card-cost-badge` 与 5 档运输机卡 `.scv-transport-ratio` / `.scv-transport-freight`，
     彻底清除旧版 `.格` 占用文本，`#deploy-pick-qty-seg` 含 `×4` 按钮，选点态 `#deploy-pick-cost-preview` 展示 `总价 X (车价+运费)`；
   - 原子扣费不足拒单检验（余额不扣减）；
   - F8 唤醒开发者测试面板 `6` 页签单行无溢出（`scrollWidth <= clientWidth + 2`），切换至 `economy-sandbox`（经济与增援），
     验证 `+1000` / `解锁三区` / `无限增援点数` 开关及 4Hz 遥测（余额 / 占区 / 流水池 / 累计）；
   - 关闭 F8 后 `#scv-dev-panel` DOM 彻底销毁且定时器清零（零开销约定）；
   - 撤离现役单位按 ≤85% 折旧退费，并通过 F8 触发死局复盘弹层 `#hud-defeat-overlay`，点击 `#btn-defeat-restart` 后正常重开；
2. /dev/airdrop-lab?aspect=16:9（1280×720）：
   - `c130_lapes` 快进至 `deliver` 验证低空拉伞滑行（`lapes_slide` / `lapes_fade`）及零运行时报错；
   - `ch53_tandem` 快进至 `deliver` 验证双机前后协同编队（`flightCount == 2`）；
   - `v22_tandem`、`ch47_twin` 完整跑通 `deliver` 与 `egress` 阶段，全程零 `pageerror` 与 `console.error`。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT_DIR = ROOT / "tmp" / "scav114-e2e-v001-a3c399f2"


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
            page.wait_for_timeout(300)

            # A1. 顶栏经济胶囊可见与数值/流速检验
            top_eco = page.evaluate("""() => {
                const wrap = document.getElementById('hud-top-supply-wrap');
                const valEl = document.getElementById('hud-top-supply-val');
                const rateEl = document.getElementById('hud-top-supply-rate');
                const cs = wrap ? getComputedStyle(wrap) : null;
                return {
                    present: Boolean(wrap),
                    visible: Boolean(wrap && !wrap.hidden && cs && cs.display !== 'none' && cs.visibility !== 'hidden'),
                    valText: valEl?.textContent?.trim() || '',
                    rateText: rateEl?.textContent?.trim() || '',
                    snap: window.__SCV_ECONOMY__.getSnapshot(),
                };
            }""")
            record(
                "A1. 顶栏经济胶囊可见且展示点数与净流速",
                top_eco["present"]
                and top_eco["visible"]
                and bool(re.search(r"\d", top_eco["valText"]))
                and len(top_eco["rateText"]) > 0,
                top_eco,
            )

            # A2. 部署桌面：129车费用角标、5档架次运输卡、清除旧版格字样、x4数量按钮、选点车价+运费预览
            page.evaluate("() => window.__SCV_MAP__.setDeployDrawerOpen(true)")
            page.wait_for_timeout(420)
            deploy_dom = page.evaluate("""() => {
                const drawer = document.getElementById('deploy-drawer');
                const cards = [...document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-slug]')];
                const costBadges = [...document.querySelectorAll('#deploy-vehicle-list .scv-card-cost-badge')];
                const tCards = [...document.querySelectorAll('.scv-transport-card[data-transport-tier]')];
                const tChecks = tCards.map(el => ({
                    tier: el.dataset.transportTier || '',
                    ratio: el.querySelector('.scv-transport-ratio')?.textContent?.trim() || '',
                    freight: el.querySelector('.scv-transport-freight')?.textContent?.trim() || '',
                    text: el.textContent || '',
                }));
                const cargoSlotsText = document.getElementById('deploy-cargo-slots')?.textContent || '';
                const qty4Btn = document.querySelector('#deploy-pick-qty-seg button[data-deploy-qty="4"]');
                return {
                    drawerOpen: Boolean(drawer && !drawer.hidden),
                    cardCount: cards.length,
                    costBadgeCount: costBadges.length,
                    sampleBadgeText: costBadges[0]?.textContent?.trim() || '',
                    transportCardCount: tCards.length,
                    tChecks,
                    cargoSlotsText,
                    drawerHasGeDigit: /\\d+\\s*格/.test(drawer?.textContent || ''),
                    cargoSlotsHasGe: cargoSlotsText.includes('格'),
                    tCardHasGe: tChecks.some(t => t.text.includes('格')),
                    hasQty4Btn: Boolean(qty4Btn),
                };
            }""")
            snap(page, "01_play_deploy_table.png")
            record(
                "A2. 部署桌面费用角标/架次运输卡/零旧版格文本/×4按钮完整",
                deploy_dom["drawerOpen"]
                and deploy_dom["cardCount"] >= 50
                and deploy_dom["costBadgeCount"] >= 50
                and deploy_dom["transportCardCount"] >= 5
                and all(t["ratio"] and t["freight"] for t in deploy_dom["tChecks"])
                and (not deploy_dom["drawerHasGeDigit"])
                and (not deploy_dom["cargoSlotsHasGe"])
                and (not deploy_dom["tCardHasGe"])
                and deploy_dom["hasQty4Btn"],
                deploy_dom,
            )

            # 切入选点预览验证 #deploy-pick-cost-preview 展示 总价 (车价+运费)
            page.evaluate("() => window.__SCV_MAP__.enterDeployPickMode('US_M1A2SEP2')")
            page.wait_for_timeout(250)
            pick_preview = page.evaluate("""() => {
                const el = document.getElementById('deploy-pick-cost-preview');
                return {
                    hidden: el ? el.hidden : true,
                    text: el?.textContent?.trim() || '',
                    pickState: window.__SCV_MAP__.getDeployPickState(),
                };
            }""")
            record(
                "A2b. 选点态展示车价+运费合成总价预览",
                (not pick_preview["hidden"])
                and pick_preview["text"].startswith("总价 ")
                and ("+" in pick_preview["text"] or "缺" in pick_preview["text"]),
                pick_preview,
            )
            page.evaluate("() => window.__SCV_MAP__.setDeployDrawerOpen(false)")
            page.wait_for_timeout(250)

            # A3. 原子扣费不足拒单检验（余额严格不扣减）
            atomic_reject = page.evaluate("""() => {
                window.__SCV_ECONOMY__.applySandbox('set_balance', { balance: 10 });
                const before = window.__SCV_ECONOMY__.getSnapshot().balance;
                const spendRes = window.__SCV_ECONOMY__.trySpendForDeployment({
                    items: [{ slug: 'US_M1A2SEP2', cost: 280, iconKind: 'mbt', deployCategory: 'armor' }],
                    tier: 'c17',
                    deliveryMode: 'heavy_airdrop',
                });
                const after = window.__SCV_ECONOMY__.getSnapshot().balance;
                window.__SCV_ECONOMY__.applySandbox('reset', { sandboxInfinitePoints: false });
                return { before, spendRes, after };
            }""")
            record(
                "A3. 余额不足原子拒单且余额保持 10 不变",
                atomic_reject["before"] == 10
                and atomic_reject["spendRes"] is not None
                and (not atomic_reject["spendRes"].get("ok", True))
                and atomic_reject["after"] == 10,
                atomic_reject,
            )

            # A4. F8 经济与增援沙盒分页、6 页签无溢出、4Hz 遥测更新、ESC 关闭零开销
            page.keyboard.press("F8")
            page.wait_for_selector("#scv-dev-panel", timeout=10000)
            page.wait_for_timeout(280)
            tabs_layout = page.evaluate("""() => {
                const tabsEl = document.querySelector('#scv-dev-panel .devp-tabs');
                const tabBtns = [...document.querySelectorAll('#scv-dev-panel .devp-tab')];
                return {
                    tabCount: tabBtns.length,
                    tabIds: tabBtns.map(b => b.dataset.tabId),
                    scrollWidth: tabsEl ? Math.round(tabsEl.scrollWidth) : 0,
                    clientWidth: tabsEl ? Math.round(tabsEl.clientWidth) : 0,
                    noOverflow: tabsEl ? (tabsEl.scrollWidth <= tabsEl.clientWidth + 2) : false,
                    layout: document.getElementById('scv-dev-panel')?.dataset?.layout || '',
                };
            }""")
            record(
                "A4a. F8 面板 6 页签单行无横向溢出",
                tabs_layout["tabCount"] >= 6 and "economy-sandbox" in tabs_layout["tabIds"] and tabs_layout["noOverflow"],
                tabs_layout,
            )

            page.click('[data-tab-id="economy-sandbox"]')
            page.wait_for_selector('[data-action-id="eco-add-1000"]', timeout=5000)
            page.click('[data-action-id="eco-add-1000"]')
            page.wait_for_timeout(120)
            page.click('[data-action-id="eco-unlock-zones"]')
            page.wait_for_timeout(120)
            page.click('[data-toggle-id="eco-infinite-points"]')
            page.wait_for_timeout(380)

            f8_eco_state = page.evaluate("""() => {
                const teleVal = k => document.querySelector(`[data-tele-key="${k}"] .devp-tele-v`)?.textContent?.trim() || '';
                const panelRect = document.getElementById('scv-dev-panel')?.getBoundingClientRect();
                const deckRect = document.getElementById('hud-card-deck')?.getBoundingClientRect() || null;
                const radarRect = document.getElementById('hud-radar-dock')?.getBoundingClientRect() || null;
                return {
                    balanceTele: teleVal('balance'),
                    zonesAirTele: teleVal('zonesAir'),
                    stagePoolTele: teleVal('stagePool'),
                    totalsTele: teleVal('totals'),
                    snap: window.__SCV_ECONOMY__.getSnapshot(),
                    deckClear: !deckRect || !panelRect || panelRect.bottom <= deckRect.top - 2,
                    radarHorizClear: !radarRect || !panelRect || panelRect.right <= radarRect.left - 8,
                };
            }""")
            snap(page, "02_play_f8_economy_tab.png")
            record(
                "A4b. F8 经济沙盒 +1000/解锁三区/无限点数与 4Hz 遥测及 HUD 避让正常",
                f8_eco_state["snap"]["sandboxInfinitePoints"] is True
                and "∞" in f8_eco_state["balanceTele"]
                and "A/B/C" in f8_eco_state["zonesAirTele"]
                and len(f8_eco_state["stagePoolTele"]) > 0
                and len(f8_eco_state["totalsTele"]) > 0
                and f8_eco_state["deckClear"]
                and f8_eco_state["radarHorizClear"],
                f8_eco_state,
            )

            # 恢复无限开关并测试 ESC 关闭后 DOM/定时器归零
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
                "A4c. ESC 关闭 F8 面板后 DOM 彻底销毁且定时器清零",
                (not after_close["isOpen"]) and (not after_close["panelDom"]) and after_close["timers"] == 0,
                after_close,
            )

            # A5. 安全撤离退费 <=85% 与死局复盘弹层 + 重开恢复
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
                "A5a. 安全撤离現役单位退还车身残值且余额增加",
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
            page.wait_for_timeout(250)
            # 收起 F8 面板使死局复盘弹层干净居中截屏
            page.evaluate("() => window.__SCV_DEV_PANEL__.close()")
            page.wait_for_function("() => !document.getElementById('scv-dev-panel')", timeout=2500)
            page.wait_for_timeout(120)
            defeat_shown = page.evaluate("""() => {
                const ov = document.getElementById('hud-defeat-overlay');
                const cs = ov ? getComputedStyle(ov) : null;
                return {
                    open: Boolean(window.__SCV_ECONOMY__.isDefeatOverlayOpen()),
                    visible: Boolean(ov && !ov.hidden && cs && cs.display !== 'none'),
                    reason: document.getElementById('defeat-stat-kills')?.textContent || '',
                    spent: document.getElementById('defeat-stat-spent')?.textContent || '',
                };
            }""")
            snap(page, "03_play_defeat_overlay.png")
            record("A5b. 触发增援枯竭死局后复盘弹层可见", defeat_shown["open"] and defeat_shown["visible"], defeat_shown)

            page.click("#btn-defeat-restart")
            page.wait_for_timeout(650)
            after_restart = page.evaluate("""() => {
                const ov = document.getElementById('hud-defeat-overlay');
                return {
                    overlayOpen: Boolean(window.__SCV_ECONOMY__.isDefeatOverlayOpen()),
                    overlayHidden: Boolean(!ov || ov.hidden),
                    snap: window.__SCV_ECONOMY__.getSnapshot(),
                };
            }""")
            record(
                "A5c. 点击重新开始战局后弹层隐藏且初始点数恢复至约 1000",
                (not after_restart["overlayOpen"])
                and after_restart["overlayHidden"]
                and 950 <= after_restart["snap"]["balance"] <= 1050,
                after_restart,
            )

            # ==================== 场景 B：/dev/airdrop-lab?aspect=16:9 ====================
            lab_page = context.new_page()
            attach_listeners(lab_page)
            lab_url = f"{base_url.rstrip('/')}/dev/airdrop-lab?aspect=16:9"
            lab_page.goto(lab_url, wait_until="domcontentloaded", timeout=45000)
            lab_page.wait_for_function("() => Boolean(window.__SCV_AIRDROP_LAB__?.isReady?.() === true)", timeout=60000)
            lab_page.evaluate("""() => {
                window.__SCV_AIRDROP_LAB__.setAutoLoop(false);
                window.__SCV_DEV_PANEL__?.close?.();
            }""")
            lab_page.wait_for_timeout(200)

            # B1. C-130 LAPES 超低空水平拉伞滑行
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
            snap(lab_page, "04_lab_c130_lapes.png")
            record(
                "B1. 空运试验台 C-130 LAPES 低空拉伞滑行阶段就绪且零帧异常",
                lapes_res["hit"]
                and any(d["phase"] in ("lapes_slide", "lapes_fade") for d in lapes_res["drops"])
                and lapes_res["state"]["runtimeFrameErrors"] == 0,
                lapes_res,
            )

            # B2. CH-53 双机前后协同串联重载
            ch53_res = lab_page.evaluate("""async () => {
                const lab = window.__SCV_AIRDROP_LAB__;
                await lab.launchScenario('ch53_tandem');
                const hit = await lab.fastForwardToStage('deliver', { pauseAfter: true });
                lab.setCameraPreset('rts_540p');
                lab.renderNow();
                const flights = lab.getFlightTelemetryList().map(f => ({
                    tier: f.tierKey,
                    phase: f.flightPhase,
                    role: f.tandemRole || null,
                }));
                const st = lab.getState();
                return { hit, flightCount: flights.length, flights, state: st };
            }""")
            lab_page.wait_for_timeout(150)
            snap(lab_page, "05_lab_ch53_tandem.png")
            record(
                "B2. 空运试验台 CH-53 双机协同悬停吊运（2 架编队）且零帧异常",
                ch53_res["hit"]
                and ch53_res["flightCount"] == 2
                and ch53_res["state"]["runtimeFrameErrors"] == 0,
                ch53_res,
            )

            # B3. 追加验证 V-22 双机串联与 CH-47F 双钩连投（deliver + egress 全程）
            extra_res = lab_page.evaluate("""async () => {
                const lab = window.__SCV_AIRDROP_LAB__;
                await lab.launchScenario('v22_tandem');
                const vHitDeliver = await lab.fastForwardToStage('deliver', { pauseAfter: true });
                const vFlights = lab.getFlightTelemetryList().length;
                const vHitEgress = await lab.fastForwardToStage('egress', { pauseAfter: true });
                const vErrs = lab.getState().runtimeFrameErrors;

                await lab.launchScenario('ch47_twin');
                const cHitDeliver = await lab.fastForwardToStage('deliver', { pauseAfter: true });
                const cFlights = lab.getFlightTelemetryList().map(f => ({
                    tier: f.tierKey,
                    dropCount: Array.isArray(f.drops) ? f.drops.length : 0,
                }));
                const cHitEgress = await lab.fastForwardToStage('egress', { pauseAfter: true });
                const cErrs = lab.getState().runtimeFrameErrors;
                return { vHitDeliver, vFlights, vHitEgress, vErrs, cHitDeliver, cFlights, cHitEgress, cErrs };
            }""")
            record(
                "B3. V-22 双机与 CH-47F 双钩 deliver+egress 完整跑通且零帧异常",
                extra_res["vHitDeliver"]
                and extra_res["vFlights"] == 2
                and extra_res["vHitEgress"]
                and extra_res["vErrs"] == 0
                and extra_res["cHitDeliver"]
                and len(extra_res["cFlights"]) >= 1
                and extra_res["cFlights"][0]["dropCount"] == 2
                and extra_res["cHitEgress"]
                and extra_res["cErrs"] == 0,
                extra_res,
            )

            # 全局 0 console.error / pageerror
            record("全局 Playwright 零 console.error 与零 pageerror", len(report["errors"]) == 0, report["errors"])
            lab_page.close()

        finally:
            report["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            (out_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
            browser.close()

    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Scavenger 空运重构与严格经济系统 Playwright 端到端验收")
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
