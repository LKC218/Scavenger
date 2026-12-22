"""ZHONGYA-04 喷火型 Wave 3 全链路实机浏览器验收（/armory 编队解锁 + /horde-lab 喷火残火 + /play 空运与扇形标绘）。"""
from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
SHOTS_DIR = ROOT / "tmp" / "ZHONGYA04实战接入-V001-3fe30d1c" / "shots"
SHOTS_DIR.mkdir(parents=True, exist_ok=True)
BASE_URL = "http://127.0.0.1:8800"


def is_server_alive() -> bool:
    try:
        with urllib.request.urlopen(f"{BASE_URL}/public/assets/special-units/manifest.json", timeout=2) as r:
            return r.status == 200
    except Exception:
        return False


def ensure_server():
    if is_server_alive():
        return None
    proc = subprocess.Popen(
        [sys.executable, "-X", "utf8", "-B", str(ROOT / "scripts" / "启动主服务.py"), "--no-open"],
        cwd=str(ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        env={**os.environ, "PYTHONUNBUFFERED": "1"},
    )
    for _ in range(40):
        if is_server_alive():
            return proc
        time.sleep(0.25)
    proc.terminate()
    raise RuntimeError("主服务 127.0.0.1:8800 启动超时")


def run_browser_suite(channel: str | None = None) -> dict:
    errors: list[str] = []
    failed_reqs: list[str] = []
    report: dict = {"channel": channel or "chromium"}

    with sync_playwright() as p:
        launch_args = [
            "--use-gl=angle",
            "--use-angle=d3d11",
            "--enable-webgl",
            "--ignore-gpu-blocklist",
        ]
        browser = p.chromium.launch(headless=True, channel=channel, args=launch_args) if channel else p.chromium.launch(headless=True, args=launch_args)
        ctx = browser.new_context(viewport={"width": 1280, "height": 720})
        page = ctx.new_page()

        page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
        page.on("console", lambda msg: errors.append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)
        page.on("response", lambda res: failed_reqs.append(f"{res.status} {res.url}") if res.status >= 400 and "favicon" not in res.url else None)

        # 1) /armory 编队锁解除验证
        page.goto(f"{BASE_URL}/armory?unit=SP_ZHONGYA_04_FLAME", wait_until="domcontentloaded", timeout=30000)
        page.wait_for_function("() => !!document.querySelector('#armory-toggle-roster') && document.querySelector('#armory-toggle-roster').textContent.trim().length > 0", timeout=25000)
        time.sleep(1.0)
        armory_before = page.evaluate("""() => {
            const btn = document.querySelector('#armory-toggle-roster');
            return {
                disabled: Boolean(btn?.disabled),
                text: btn?.textContent?.trim() || '',
                roster: JSON.parse(localStorage.getItem('scavenger.roster.v1') || '[]'),
            };
        }""")
        assert not armory_before["disabled"], f"武器库编队按钮仍处于禁用态: {armory_before}"
        if "SP_ZHONGYA_04_FLAME" not in armory_before["roster"]:
            page.click("#armory-toggle-roster")
            time.sleep(0.4)
        armory_after = page.evaluate("""() => JSON.parse(localStorage.getItem('scavenger.roster.v1') || '[]')""")
        assert "SP_ZHONGYA_04_FLAME" in armory_after, f"点击后未加入出击编队: {armory_after}"
        report["armory"] = {"unlocked": True, "rosterCount": len(armory_after)}

        # 2) /horde-lab 尸群实验室：一键投放 4.4m 重型喷火机甲 ZHONGYA-04、正式 GLB + 凝固汽油喷火 + 黑烟 + 残油
        page.goto(f"{BASE_URL}/play?mode=horde-lab&dev=0", wait_until="domcontentloaded", timeout=45000)
        page.wait_for_function("() => window.__SCV_MAP__?.isCoreReady?.() && window.__SCV_MAP__?.isFullPrecisionReady?.() && !!window.__SCV_HORDE_LAB__ && !!window.__SCV_SPECIAL_UNITS__ && (window.__SCV_HORDE__?.getSnapshot?.()?.aliveCount || 0) > 0", timeout=45000)
        time.sleep(0.8)
        lab_spawn = page.evaluate("""async () => {
            await window.__SCV_MAP__.setCameraView?.(24, 86, 46, 0.25);
            return await window.__SCV_HORDE_LAB__.spawnSpecialBotAt(24, 86);
        }""")
        assert lab_spawn.get("ok"), f"尸群实验室投放战犬失败: {lab_spawn}"
        assert not lab_spawn.get("fallbackReason"), f"实验室未加载正式 GLB: {lab_spawn}"
        time.sleep(1.35)
        lab_snap = page.evaluate("""() => ({
            botState: window.__SCV_HORDE_LAB__.getSpecialBotState(),
            combatStats: window.__SCV_HORDE__?.getCombatStats?.() || null,
            frameErrors: window.__SCV_MAP__.getRuntimeFrameErrors?.() || { count: 0 },
            renderer: (() => {
                const c = document.querySelector('canvas');
                const gl = c?.getContext('webgl2') || c?.getContext('webgl');
                const ext = gl?.getExtension('WEBGL_debug_renderer_info');
                return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
            })(),
        })""")
        if channel == "chrome":
            page.screenshot(path=str(SHOTS_DIR / "01-horde-lab-flame.png"))
        assert lab_snap["frameErrors"]["count"] == 0, f"实验室帧循环报错: {lab_snap['frameErrors']}"
        report["hordeLab"] = {
            "spawnOk": True,
            "formalGlb": not lab_spawn.get("fallbackReason"),
            "botCount": lab_snap["botState"]["count"],
            "activePatches": lab_snap["botState"]["activePatches"],
            "burningZombies": lab_snap["botState"]["burningZombies"],
            "flameKills": (lab_snap["combatStats"] or {}).get("killsBySource", {}).get("flame", 0),
            "renderer": lab_snap["renderer"],
        }

        # 3) /play 实战：验证呼叫增援 130 车目录恢复 + 「07 特殊」大类 + CH-53K 空运 + 2D 扇形标绘
        page.goto(f"{BASE_URL}/play?dev=0", wait_until="domcontentloaded", timeout=45000)
        page.wait_for_function("() => window.__SCV_MAP__?.isCoreReady?.() && window.__SCV_MAP__?.isFullPrecisionReady?.() && !!window.__SCV_SPECIAL_UNITS__ && (!document.querySelector('#boot-curtain') || document.querySelector('#boot-curtain').hidden || getComputedStyle(document.querySelector('#boot-curtain')).opacity === '0' || getComputedStyle(document.querySelector('#boot-curtain')).display === 'none')", timeout=45000)
        time.sleep(0.8)

        # 3a) 打开呼叫增援面板，确认「常用」「重甲」卡片完整且「07 特殊」可筛选出 ZHONGYA-04
        page.click("#btn-deploy-trigger")
        page.wait_for_function("() => document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-slug]').length > 0", timeout=15000)
        deck_cards = page.evaluate("""() => ({
            deckCount: document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-slug]').length,
            hasSpecialTab: !!document.querySelector('#deploy-cat-pills button[data-cat="special"]'),
        })""")
        assert deck_cards["deckCount"] >= 4, f"常用分类卡片异常偏少: {deck_cards}"
        assert deck_cards["hasSpecialTab"], "缺少 07 特殊分类标签"
        page.click('#deploy-cat-pills button[data-cat="armor"]')
        time.sleep(0.35)
        armor_cards = page.evaluate("() => document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-slug]').length")
        assert armor_cards >= 5, f"重甲分类卡片丢失: {armor_cards}"
        page.click('#deploy-cat-pills button[data-cat="special"]')
        time.sleep(0.35)
        special_cards = page.evaluate("() => Array.from(document.querySelectorAll('#deploy-vehicle-list .ui-portrait-card[data-slug]')).map(el => el.dataset.slug)")
        assert "SP_ZHONGYA_04_FLAME" in special_cards, f"特殊分类未列出 ZHONGYA-04: {special_cards}"
        if channel == "chrome":
            page.screenshot(path=str(SHOTS_DIR / "03-play-deploy-special-cat.png"))
        page.click("#btn-close-deploy")
        time.sleep(0.35)

        play_res = page.evaluate("""async () => {
            await window.__SCV_MAP__.setCameraView?.(24, 86, 56, 0.2);
            const airdrop = await window.__SCV_SPECIAL_UNITS__.airdropAt(14, 84, 'ch53');
            const instant = await window.__SCV_SPECIAL_UNITS__.deployAt(28, 88);
            return {
                airdropOk: Boolean(airdrop?.ok),
                airdropTier: airdrop?.airdropJob?.aircraftLabel || '',
                instantOk: Boolean(instant?.ok),
                unitId: instant?.unitId || null,
            };
        }""")
        assert play_res["airdropOk"], f"/play CH-53K 空运战犬失败: {play_res}"
        assert play_res["instantOk"], f"/play 直接部署战犬失败: {play_res}"
        time.sleep(1.5)
        play_snap = page.evaluate("""() => ({
            special: window.__SCV_SPECIAL_UNITS__.getSnapshot(),
            frameErrors: window.__SCV_MAP__.getRuntimeFrameErrors?.() || { count: 0 },
        })""")
        if channel == "chrome":
            page.screenshot(path=str(SHOTS_DIR / "02-play-zy04-cone.png"))
        assert play_snap["frameErrors"]["count"] == 0, f"/play 帧循环报错: {play_snap['frameErrors']}"
        report["play"] = {
            "deployDeckCards": deck_cards["deckCount"],
            "deployArmorCards": armor_cards,
            "deploySpecialCards": special_cards,
            "airdropOk": play_res["airdropOk"],
            "airdropLabel": play_res["airdropTier"],
            "instantOk": play_res["instantOk"],
            "poolActive": (play_snap["special"]["pool"] or {}).get("activeCount", 0),
        }

        browser.close()

    assert not errors, f"浏览器控制台/页面报错: {errors}"
    assert not failed_reqs, f"存在失败请求: {failed_reqs}"
    return report


def main() -> None:
    proc = ensure_server()
    try:
        res_chrome = run_browser_suite("chrome")
        print("CHROME_OK:", json.dumps(res_chrome, ensure_ascii=False))
        res_edge = run_browser_suite("msedge")
        print("EDGE_OK:", json.dumps(res_edge, ensure_ascii=False))
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()


if __name__ == "__main__":
    main()
