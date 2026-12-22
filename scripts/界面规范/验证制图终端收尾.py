"""复用 8800，实测七种视口、遮挡停帧、输入中断与重复切页。所有输出写入独立目录。"""
from __future__ import annotations

import argparse
import base64
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
BASE = "http://127.0.0.1:8800"
SIZES = [(1280, 720), (1366, 768), (1920, 1080), (2560, 1440),
         (2560, 1080), (3440, 1440), (3840, 2160)]
ROUTES = {
    "home": "/", "armory": "/armory", "settings": "/settings", "codex": "/codex",
    "play": "/play", "editor": "/editor", "manual": "/ui-spec",
    "tech": "/dev/tech-vault", "archive": "/dev/weapon-vault", "radio": "/dev/radio-vault",
    "library": "/dev/library/", "audio": "/dev/audio/", "sample": "/dev/air-audio",
    "rotor": "/dev/audio/旋翼运输音效对比试听.html", "pad": "/dev/dualsense-lab",
    "zombies": "/dev/zombies-lab", "mixer": "/dev/battlefield", "drop": "/dev/airdrop-lab",
    "flight": "/air-lab", "horde": "/horde-lab",
}
READY = {
    "home": "window.__SCV_APP__?.getAirHomeState().ready",
    "armory": "window.__SCV_APP__?.getArmoryState().stage.meshCount > 0",
    "settings": "window.__SCV_APP__ && document.querySelector('.set-cat-btn.is-active')",
    "codex": "document.querySelector('.cx-film [aria-pressed=true]')",
    "manual": "window.uiSpec?.ready",
    **dict.fromkeys(("play", "editor", "flight", "horde"),
                    "window.__SCV_MAP__?.getBootCurtainState().dismissed"),
}
# 只在实际使用全幅场景的页面检查画布。研发工具有独立的小窗和波形画布。
CANVAS = {"home": "#air-scene", "armory": "#armory-3d-canvas",
          "play": "#canvas-host > canvas", "editor": "#canvas-host > canvas"}


def shot(page, cdp, dest):
    view = page.viewport_size
    result = cdp.send("Page.captureScreenshot", {"format": "webp", "quality": 86,
        "clip": {"x": 0, "y": 0, **view, "scale": min(1, 1280 / view["width"])}})
    dest.write_bytes(base64.b64decode(result["data"]))


def measure(page, key):
    return page.evaluate("""([key, selector]) => {
      const errors = [], doc = document.documentElement, cv = selector && document.querySelector(selector);
      if (doc.scrollWidth > innerWidth + 1) errors.push('整页横向溢出');
      if (selector && cv?.height !== 540) errors.push('画布高度');
      if (cv && getComputedStyle(cv).filter !== 'none') errors.push('画布滤镜');
      if (document.querySelector('select')) errors.push('原生下拉');
      const index = document.querySelector('.ui-sheet-index');
      if (index) {
        const ink = getComputedStyle(index).getPropertyValue('--ui-ink').trim();
        const probe = document.createElement('span');
        probe.style.color = ink;
        document.body.append(probe);
        if (getComputedStyle(index).color !== getComputedStyle(probe).color) errors.push('页码未使用墨黑');
        probe.remove();
      }
      const inside = el => {
        const r = el.getBoundingClientRect();
        return r.width && r.height && r.left>=-1 && r.right<=innerWidth+1 && r.top>=-1 && r.bottom<=innerHeight+1;
      };
      for (const item of ({home:['#btn-deploy-main','#air-tools','#air-sites','.air-head .ui-field-trigger'],
          armory:['#armory-catalog-open','#archive-more'],settings:['.set-cat-btn.is-active'],
          codex:['.cx-film [aria-pressed=true]'],play:['#btn-unit-detail-toggle'],
          manual:['.spec-topbar .ui-field-trigger']}[key] || [])) {
        const el = document.querySelector(item);
        if (!el || !inside(el)) { errors.push(item+' 超出视口'); continue; }
        const r = el.getBoundingClientRect();
        if (!el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) errors.push(item+' 中心遮挡');
      }
      if (key==='play') {
        const rect = id=>document.getElementById(id).getBoundingClientRect();
        if (rect('hud-top-center-notch').right>rect('hud-top-right-notch').left+1 ||
            rect('hud-fw-support-dock').bottom>rect('hud-inspector').top+1) errors.push('HUD 相交');
      }
      return {errors, width:doc.scrollWidth, sheet:document.body.dataset.sheet,
              canvas:cv ? [cv.width, cv.height] : null, title:document.title};
    }""", [key, CANVAS.get(key)])


def check_states(page, cdp, key, out):
    def capture(name):
        page.wait_for_timeout(760)
        shot(page, cdp, out / (name + ".webp"))

    if key in ("home", "armory"):
        state = "getAirHomeState()" if key == "home" else "getArmoryState().stage"
        rendering = "window.__SCV_APP__." + state + ".rendering"
        page.wait_for_function(rendering)
        trigger = page.locator("button.ui-field-trigger:visible").first
        trigger.focus()
        for hotkey, panel in [("n", "#field-compass"), ("t", "#terminal")]:
            page.keyboard.press(hotkey)
            page.locator(panel + "[open]").wait_for()
            page.wait_for_function("!" + rendering)
            if key == "home":
                capture(panel[1:])
            page.emulate_media(reduced_motion="reduce")
            page.wait_for_function("""s=>!document.querySelector(s).getAnimations({subtree:true})
                .some(a=>a.playState==='running')""", arg=panel)
            page.keyboard.press("Escape")
            page.wait_for_function("!document.querySelector('dialog[open]')")
            assert trigger.evaluate("e=>e===document.activeElement"), "焦点未归还"
            page.emulate_media(reduced_motion="no-preference")
            page.wait_for_function(rendering)
    if key == "home":
        page.locator("#air-map").click()
        page.wait_for_function("window.__SCV_APP__.getAirHomeState().overviewSettled", timeout=7000)
        capture("overview")
        page.locator("#air-map").click()
        page.keyboard.press("F8")
        page.locator(".devp-root").wait_for()
        capture("debug")
        page.keyboard.press("Escape")
    elif key == "armory":
        page.locator("#archive-more").click()
        capture("details")
        page.keyboard.press("Escape")
        page.locator("#armory-catalog-open").click()
        page.locator("#armory-search").fill("NO_MATCH_009")
        page.locator("#armory-empty").wait_for()
        capture("empty")
        page.locator("#armory-reset-filter").click()
        assert page.evaluate("document.activeElement.id==='armory-search'"), "重置后搜索焦点丢失"
        capture("catalog")
    elif key == "codex":
        page.keyboard.press("Control+k")
        page.locator("#cx-search-input").wait_for()
        capture("search")
    elif key == "play":
        page.keyboard.press("Escape")
        page.wait_for_function("window.__SCV_MAP__.getUiHudState().paused")
        capture("pause")
    elif key == "manual":
        page.locator(".field-recipes summary").click()
        capture("recipes")
        # 在同一事件循环里截断光圈，检查交接恰好执行一次、立即收回画布。
        test = page.evaluate("""async()=>{
          const iris = document.getElementById('field-iris'), angle = document.getElementById('field-angle');
          const before = angle.value, mode = document.getElementById('field-motion-mode');
          const set = level => document.querySelector('#v23-motion-seg [data-motion="'+level+'"]').click();
          const shown = ()=>!!document.querySelector('.ui-field-iris,.ui-field-wipe');
          iris.click();
          const started = shown();
          set('esports');
          await new Promise(requestAnimationFrame);
          const done = !shown() && mode.value==='即时响应' && angle.value!==before;
          set('reduced');
          iris.click();
          const reduced = !shown() && angle.value===before;
          set('spring');
          await new Promise(requestAnimationFrame);
          document.getElementById('field-replay').click();
          return {started,done,reduced,restored:shown() && mode.value==='机械动效'};
        }""")
        if not all(test.values()):
            raise AssertionError(test)
        page.emulate_media(reduced_motion="reduce")
        page.wait_for_function("""()=>document.getElementById('field-motion-mode').value==='即时响应' &&
            !document.querySelector('.ui-field-wipe,.ui-field-iris')""")
        page.emulate_media(reduced_motion="no-preference")
        page.wait_for_function("document.getElementById('field-motion-mode').value==='机械动效'")


def repeat(page, cdp):
    cdp.send("Performance.enable")
    def sample():
        cdp.send("HeapProfiler.collectGarbage")
        metrics = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
        counts = page.evaluate("""()=>({dialogs:document.querySelectorAll('#terminal,#field-compass').length,
            masks:document.querySelectorAll('.ui-field-wipe,.ui-field-iris,dialog[open]').length})""")
        return {**counts, **{k: metrics[k] for k in ("JSHeapUsedSize", "JSEventListeners", "Nodes", "LayoutCount")}}

    samples = []
    for count in range(21):
        for key in ("n", "Escape", "t", "Escape"):
            page.keyboard.press(key)
        page.evaluate("""()=>{for(const path of ['/armory','/settings','/']) window.__SCV_APP__.setView(path)}""")
        if count % 10 == 0:
            page.wait_for_timeout(1550)
            samples.append(sample())
    return samples


def run(browser, out, keys):
    out.mkdir(parents=True, exist_ok=False)
    report = {"browser": browser.version, "pages": {}, "errors": []}
    for key in keys:
        info = report["pages"][key] = {"path": ROUTES[key], "sizes": {}, "errors": []}
        page = browser.new_page(viewport={"width": 1280, "height": 720})
        page.set_default_timeout(15000)
        cdp = page.context.new_cdp_session(page)
        page.on("pageerror", lambda e: info["errors"].append(str(e)[:240]))
        page.on("console", lambda msg: info["errors"].append(msg.text[:240]) if msg.type == "error" else None)
        page.on("response", lambda r: info["errors"].append(str(r.status)+" "+r.url[:150]) if r.status >= 400 else None)
        try:
            page.goto(BASE + ROUTES[key], wait_until="domcontentloaded", timeout=60000)
            if key in READY:
                page.wait_for_function(READY[key], timeout=60000)
            page.evaluate("document.fonts.ready.then(()=>true)")
            page.wait_for_timeout(1450)
            if key in ("play", "editor"):
                page.evaluate("window.__SCV_MAP__.setAspectProfile('full')")
            for w, h in SIZES:
                page.set_viewport_size({"width": w, "height": h})
                page.wait_for_timeout(450)
                result = measure(page, key)
                info["sizes"][f"{w}x{h}"] = result
                if result["errors"]:
                    info["errors"].append(f"{w}x{h} {result['errors']}")
                if w == 1280 or (w, h) == (3440, 1440) or result["errors"]:
                    shot(page, cdp, out / f"{key}-{w}x{h}.webp")
            page.set_viewport_size({"width": 1280, "height": 720})
            page.wait_for_timeout(550)
            check_states(page, cdp, key, out)
            if key == "home":
                info["samples"] = samples = repeat(page, cdp)
                if any(s["masks"] or s["dialogs"] != 2 for s in samples):
                    info["errors"].append("导航或转场残留")
                if samples[-1]["JSEventListeners"] > samples[1]["JSEventListeners"] + 5:
                    info["errors"].append("连续切页监听器增长，请复核")
        except Exception as exc:
            info["errors"].append(str(exc)[:400])
            if not page.is_closed():
                page.screenshot(path=out / f"{key}-failure.png", timeout=5000)
        finally:
            page.close()
            if info["errors"]:
                report["errors"].append(key)
            print(key, len(info["sizes"]), info["errors"][:3], flush=True)
            (out / "结果.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), "utf-8")
    return not report["errors"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--channel", choices=["chrome", "msedge"], default="chrome")
    parser.add_argument("--run", required=True)
    parser.add_argument("--out-base", type=Path, default=ROOT / "tmp")
    parser.add_argument("--pages", nargs="+", choices=list(ROUTES), default=list(ROUTES))
    args = parser.parse_args()
    if args.run in ("", ".", "..") or Path(args.run).name != args.run:
        parser.error("--run 只能是单个目录名")
    with sync_playwright() as pw:
        instance = pw.chromium.launch(channel=args.channel, args=["--enable-unsafe-swiftshader"])
        try:
            passed = run(instance, args.out_base / args.run / args.channel, args.pages)
        finally:
            instance.close()
    raise SystemExit(0 if passed else 1)
