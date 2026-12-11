"""Scavenger 运输机镜头锁定追踪 & 地面部署标记多方案 HTML 预览真机端到端验收脚本。"""
from __future__ import annotations

import argparse
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT_DIR = ROOT / "tmp" / "transport-lock-verify-8078407d"
PREVIEW_HTML = ROOT / "docs" / "界面预览" / "部署界面重构" / "地面部署标记多方案对比预览-V001.html"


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
            return pw.chromium.launch(**kwargs), (ch or "chromium")
        except Exception as exc:  # noqa: BLE001
            last_err = exc
    raise RuntimeError(f"无法启动浏览器：{last_err}") from last_err


def step_sim(page, total_sec: float, dt: float = 0.08, render_last: bool = True):
    steps = max(1, int(round(total_sec / dt)))
    page.evaluate(
        """({ steps, dt, renderLast }) => {
          const map = window.__SCV_MAP__;
          const inter = window.__SCV_INTERACTION__;
          for (let i = 0; i < steps; i += 1) {
            const render = renderLast && (i === steps - 1);
            map.stepSimAndRender(dt, performance.now() * 0.001, render);
            inter?.step?.(dt * 1000, performance.now());
          }
          if (renderLast) {
            map.stepSimAndRender(0.016, performance.now() * 0.001, true);
          }
        }""",
        {"steps": steps, "dt": dt, "renderLast": render_last},
    )


def verify_play_transport_lock(browser, base_url: str, out_dir: Path) -> None:
    context = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
    page = context.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
    page.on("console", lambda msg: errors.append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)

    url = f"{base_url.rstrip('/')}/play?fastboot=1&aspect=16:9"
    page.goto(url, wait_until="domcontentloaded", timeout=60000)
    page.wait_for_function(
        "() => Boolean(window.__SCV_MAP__?.isCoreReady?.() === true && window.__SCV_ECONOMY__ && !window.__SCV_MAP__?.isBootCurtainVisible?.())",
        timeout=60000,
    )
    page.wait_for_function(
        "() => { const c = document.getElementById('scv-boot-curtain'); return !c || c.hidden || getComputedStyle(c).display === 'none'; }",
        polling=250,
        timeout=45000,
    )
    page.evaluate("() => window.__SCV_ECONOMY__?.applySandbox('set_infinite', { enabled: true })")
    page.wait_for_timeout(200)

    # 1. 触发路径 A：底坞在途兵牌 👁 锁定（V-22 双机联吊 M1A2 -> Q/E/F -> 落地无缝移交地面载具）
    dep1 = page.evaluate(
        """async () => {
          const r = await window.__SCV_MAP__.deployVehicle('US_M1A2_SEPv3', { x: 0, z: 85 }, { preferredTier: 'v22' });
          return { ok: Boolean(r?.ok), unitId: r?.unitId || null, slug: r?.slug || 'US_M1A2_SEPv3', flightId: r?.airdropJob?.flightId || null };
        }"""
    )
    assert dep1["ok"] and dep1["unitId"], f"M1A2 V-22 部署失败: {dep1}"
    eye_sel = f".scv-card-eye-btn[data-eye-unit-id='{dep1['unitId']}'], #hud-card-deck .scv-unit-card[data-slug='{dep1['slug']}'] .scv-card-eye-btn"
    page.wait_for_selector(eye_sel, timeout=6000)
    page.click(eye_sel)
    page.wait_for_timeout(120)

    lock1 = page.evaluate("() => window.__SCV_MAP__.getTransportLockState()")
    assert lock1 and lock1["locked"], f"点击在途兵牌眼睛未锁定运输机: {lock1}"
    assert lock1["mode"] == "delivery", f"底坞触发应为 delivery 模式: {lock1}"
    assert lock1["tandem"], f"V-22 重坦联吊应标记 tandem=true: {lock1}"

    # 推进至飞机飞临战区腹地再截图并测试 Q/E 旋转与 F 归中
    for _ in range(18):
        step_sim(page, 2.0, dt=0.08, render_last=False)
        st_mid = page.evaluate("() => window.__SCV_MAP__.getTransportLockState()")
        if st_mid["locked"] and st_mid["remainSec"] <= 14:
            break
    step_sim(page, 0.08, dt=0.08, render_last=True)

    # 步进一帧让 Three.js/叠加画布同步
    page.evaluate("() => window.__SCV_MAP__.stepSimAndRender(0.05, performance.now() * 0.001, true)")
    page.wait_for_timeout(80)
    lock_mid = page.evaluate("() => window.__SCV_MAP__.getTransportLockState()")
    assert lock_mid["locked"], f"投送途中锁机意外脱落: {lock_mid}"
    locked_card_info = page.evaluate(
        """(slug) => {
          const card = document.querySelector(`#hud-card-deck .scv-unit-card.is-transport-locked`) || document.querySelector(`#hud-card-deck .scv-unit-card[data-slug='${slug}']`);
          if (!card) return null;
          return {
            hasCls: card.classList.contains('is-transport-locked'),
            badge: card.querySelector('.ui-card-inbound-badge')?.textContent || '',
            tag: card.querySelector('.scv-card-state-tag')?.textContent || '',
          };
        }""",
        dep1["slug"],
    )
    assert locked_card_info and locked_card_info["hasCls"], f"在途锁机卡片状态未高亮: {locked_card_info}"
    assert ("锁机" in locked_card_info["badge"]) or ("锁机" in locked_card_info["tag"]), f"兵牌应显示'锁机': {locked_card_info}"
    page.screenshot(path=str(out_dir / "01_delivery_lock_inbound.png"))

    yaw_before = page.evaluate("() => window.__SCV_INTERACTION__.getState().view.yaw")
    page.keyboard.down("KeyE")
    page.wait_for_function(
        "(y0) => Math.abs((window.__SCV_INTERACTION__?.getState?.()?.view?.yaw ?? y0) - y0) > 0.04",
        arg=yaw_before,
        timeout=5000,
    )
    page.keyboard.up("KeyE")
    page.keyboard.press("KeyF")
    page.wait_for_timeout(80)
    st_after_rot = page.evaluate(
        "() => ({ yaw: window.__SCV_INTERACTION__.getState().view.yaw, lock: window.__SCV_MAP__.getTransportLockState() })"
    )
    assert abs(st_after_rot["yaw"] - yaw_before) > 0.04, f"锁定期间 E 键旋转未生效: {yaw_before} -> {st_after_rot['yaw']}"
    assert st_after_rot["lock"]["locked"], "旋转与 F 归中后锁机不应脱落"

    # 步进直至该 M1A2 落地解锁参战，验证方案 A 无缝移交
    handed_off = False
    for _ in range(70):
        step_sim(page, 1.0, dt=0.08, render_last=False)
        check = page.evaluate(
            """(uid) => {
              const lock = window.__SCV_MAP__.getTransportLockState();
              const ist = window.__SCV_INTERACTION__.getState();
              return { locked: lock.locked, followModeActive: ist.followModeActive, followUnitId: ist.followUnitId, primaryUnitId: ist.primaryUnitId };
            }""",
            dep1["unitId"],
        )
        if (not check["locked"]) and check["followModeActive"] and check["followUnitId"] == dep1["unitId"]:
            handed_off = True
            break
    assert handed_off, f"空投着陆后未能无缝移交持续跟随给 {dep1['unitId']}"
    step_sim(page, 0.08, dt=0.08, render_last=True)
    page.wait_for_timeout(80)
    page.screenshot(path=str(out_dir / "02_handoff_landed_follow.png"))

    # 2. 触发路径 B：G 退出 -> 直接左键点击 3D 空中 CH-47 -> aircraft 模式含离场并出界自动释放
    page.keyboard.press("KeyG")
    page.wait_for_timeout(100)
    after_g = page.evaluate("() => window.__SCV_INTERACTION__.getState()")
    assert (not after_g["followModeActive"]) and (after_g["followUnitId"] is None), f"按 G 应退出持续跟随: {after_g}"

    dep2 = page.evaluate(
        """async () => {
          const r = await window.__SCV_MAP__.deployVehicle('US_M2A3', { x: -30, z: 95 }, { preferredTier: 'ch47' });
          return { ok: Boolean(r?.ok), unitId: r?.unitId || null };
        }"""
    )
    assert dep2["ok"], f"CH-47 部署失败: {dep2}"

    # 推进直到 CH-47 进入战区中部，再将镜头对齐其空中投影并在三维画布上真实左键点中
    step_sim(page, 28.0, dt=0.08, render_last=False)
    scr_hit = page.evaluate(
        """async () => {
          const st = window.__SCV_MAP__.getTransportAirdropState();
          const fl = (st.audioEntities || []).find(a => /ch47|chinook/i.test(a.slug || '')) || (st.audioEntities || [])[st.audioEntities.length - 1];
          if (!fl) return null;
          const tan48 = Math.tan(48 * Math.PI / 180);
          await window.__SCV_INTERACTION__.setView({
            focus: { x: fl.x, z: fl.z - (fl.y || 30) / tan48 },
            span: 155,
            yaw: 0,
            immediate: true,
          });
          window.__SCV_MAP__.stepSimAndRender(0.02, performance.now() * 0.001, true);
          const scr = window.__SCV_INTERACTION__.projectWorld(fl.x, fl.y, fl.z);
          return scr && scr.visible ? { x: scr.x, y: scr.y, id: fl.id } : null;
        }"""
    )
    assert scr_hit and 60 < scr_hit["x"] < 1220 and 60 < scr_hit["y"] < 640, f"未能定位 3D CH-47 屏幕投影坐标: {scr_hit}"
    page.evaluate("() => window.__SCV_MAP__.setManualLoop(true)")
    scr_frozen = page.evaluate(
        """() => {
          const st = window.__SCV_MAP__.getTransportAirdropState();
          const fl = (st.audioEntities || []).find(a => /ch47|chinook/i.test(a.slug || '')) || (st.audioEntities || [])[st.audioEntities.length - 1];
          const scr = fl ? window.__SCV_INTERACTION__.projectWorld(fl.x, fl.y, fl.z) : null;
          return scr && scr.visible ? { x: scr.x, y: scr.y } : null;
        }"""
    ) or scr_hit
    page.mouse.move(scr_frozen["x"], scr_frozen["y"])
    page.wait_for_timeout(80)
    hover_flag = page.evaluate("() => document.getElementById('canvas-host')?.dataset?.scvTransportHover || '0'")
    assert hover_flag == "1", f"悬停 3D CH-47 应激活 pointer 光标态: hover={hover_flag}"
    page.mouse.click(scr_frozen["x"], scr_frozen["y"])
    page.wait_for_timeout(100)
    page.evaluate("() => window.__SCV_MAP__.setManualLoop(false)")

    lock2 = page.evaluate("() => window.__SCV_MAP__.getTransportLockState()")
    assert lock2["locked"] and lock2["mode"] == "aircraft", f"直接点击 3D 运输机应进入 aircraft 锁机模式: {lock2}"
    page.screenshot(path=str(out_dir / "03_aircraft_canvas_click_lock.png"))

    # 持续推进直到 CH-47 完成投送并彻底飞离 9km 战区边界，校验自动解除锁机
    auto_released = False
    for _ in range(140):
        step_sim(page, 1.0, dt=0.08, render_last=False)
        st2 = page.evaluate("() => ({ lock: window.__SCV_MAP__.getTransportLockState(), follow: window.__SCV_INTERACTION__.getState().followUnitId })")
        if (not st2["lock"]["locked"]) and (st2["follow"] is None):
            auto_released = True
            break
    assert auto_released, "aircraft 模式下运输机飞离边界后未自动解除锁机"

    # 3. 触发路径 C：点击右上角小地图运输机航标锁定 + G 空选兜底 + 自动锁机开关
    dep3 = page.evaluate(
        """async () => {
          const r = await window.__SCV_MAP__.deployVehicle('US_LAV25', { x: 25, z: 80 }, { preferredTier: 'ch53' });
          return { ok: Boolean(r?.ok), unitId: r?.unitId || null };
        }"""
    )
    assert dep3["ok"], f"CH-53K 部署失败: {dep3}"
    step_sim(page, 6.0, dt=0.08, render_last=True)

    mm_pt = page.evaluate(
        """() => {
          const box = document.getElementById('hud-minimap-box');
          const r = box.getBoundingClientRect();
          const ent = (window.__SCV_MAP__.getTransportAirdropState().minimapEntities || [])[0];
          const mm = window.__SCV_MAP__.getMinimapState();
          if (!ent || !r) return null;
          const range = mm.currentRangeM || 9000;
          const minX = -4425;
          const minZ = -4150;
          const nx = (ent.x - minX) / range;
          const ny = (ent.z - minZ) / range;
          return { x: r.left + nx * r.width, y: r.top + ny * r.height };
        }"""
    )
    assert mm_pt, "未能计算小地图运输机航标坐标"
    page.mouse.click(mm_pt["x"], mm_pt["y"])
    page.wait_for_timeout(120)
    lock3 = page.evaluate("() => window.__SCV_MAP__.getTransportLockState()")
    assert lock3["locked"], f"点击小地图运输机航标未锁定运输机: {lock3}"
    page.evaluate("() => window.__SCV_MAP__.stepSimAndRender(0.05, performance.now() * 0.001, true)")
    page.wait_for_timeout(60)
    page.screenshot(path=str(out_dir / "04_minimap_click_lock.png"))

    # 按 G 解锁 -> 清空选区 -> 再按 G 自动追踪最新在空运输机
    page.keyboard.press("KeyG")
    page.wait_for_timeout(80)
    assert not page.evaluate("() => window.__SCV_MAP__.getTransportLockState().locked"), "G 键未解除锁机"
    page.evaluate("() => window.__SCV_INTERACTION__.setSelection([])")
    page.keyboard.press("KeyG")
    page.wait_for_timeout(100)
    assert page.evaluate("() => window.__SCV_MAP__.getTransportLockState().locked"), "空选按 G 应兜底锁定最近在空运输机"
    page.keyboard.press("KeyG")
    page.wait_for_timeout(80)

    # 打开左栏开启「自动追踪」按钮后呼叫一次，验证自动锁定
    page.keyboard.press("KeyB")
    page.wait_for_selector("#btn-deploy-autofollow", timeout=4000)
    page.click("#btn-deploy-autofollow")
    page.wait_for_timeout(60)
    assert page.get_attribute("#btn-deploy-autofollow", "aria-pressed") == "true", "自动追踪开关未点亮"
    page.evaluate(
        """async () => {
          await window.__SCV_MAP__.deployVehicle('US_M2A3', { x: -10, z: 60 }, { preferredTier: 'v22' });
        }"""
    )
    page.wait_for_timeout(120)
    lock4 = page.evaluate("() => window.__SCV_MAP__.getTransportLockState()")
    assert lock4["locked"], f"开启自动追踪后部署未能自动锁定运输机: {lock4}"

    assert not errors, f"/play 验收出现报错: {errors}"
    context.close()


def verify_marker_html_preview(browser, out_dir: Path) -> None:
    context = browser.new_context(viewport={"width": 1440, "height": 860}, device_scale_factor=1)
    page = context.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
    page.on("console", lambda msg: errors.append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)

    page.goto(PREVIEW_HTML.as_uri(), wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(300)
    page.screenshot(path=str(out_dir / "05_markers_compare_baseline_vs_A_v22.png"))

    page.click(".scn-btn:has-text('多车编队连投')")
    page.click(".tab-btn[data-scheme='B']")
    page.wait_for_timeout(200)
    page.screenshot(path=str(out_dir / "06_markers_scheme_B_batch3.png"))

    page.click(".scn-btn:has-text('补给箱 60m')")
    page.click(".tab-btn[data-scheme='C']")
    page.click("#btn-compare")
    page.wait_for_timeout(200)
    page.screenshot(path=str(out_dir / "07_markers_scheme_C_f2_supply.png"))

    page.click("#btn-compare")
    page.click(".tab-btn[data-scheme='A']")
    page.click(".scn-btn:has-text('红框阻挡态')")
    page.wait_for_timeout(200)
    page.screenshot(path=str(out_dir / "08_markers_compare_blocked_red.png"))

    assert not errors, f"HTML 预览报错: {errors}"
    context.close()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:8800")
    parser.add_argument("--channel", default="chrome")
    parser.add_argument("--out-dir", default=str(DEFAULT_OUT_DIR))
    parser.add_argument("--headed", action="store_true")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    with sync_playwright() as pw:
        browser, used = launch_browser_with_fallback(pw, args.channel, args.headed)
        try:
            verify_play_transport_lock(browser, args.base_url, out_dir)
            verify_marker_html_preview(browser, out_dir)
        finally:
            browser.close()
    print(f"TRANSPORT_LOCK_AND_MARKERS_E2E_PASS ({used}, {time.time() - t0:.1f}s) -> {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
