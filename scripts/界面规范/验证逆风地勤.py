from __future__ import annotations

"""通过首页的正式 F8 入口复核逆风地勤 V003，所有探针只安装在验收页。"""

import argparse
import hashlib
import json
import math
import shutil
import subprocess
from pathlib import Path
from urllib.parse import unquote

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
HOME = ROOT / "src/主入口"
MODEL = HOME / "地标建模/逆风地勤"
STATE = "window.__SCV_APP__.getAirHomeState()"
ACTION = '[data-action-id="air-crew-v003"]'
PANEL = 'window.__SCV_DEV_PANEL__'
URL = "http://127.0.0.1:8800/"


def sources():
    files = [*sorted(MODEL.glob("*.mjs")), *(HOME / name for name in (
        "主入口.mjs", "机场大厅.mjs", "机场大厅.css", "大厅展件引擎.mjs", "地标建模/双站小剧场.mjs",
        "地标建模/场景-空军基地.mjs", "地标建模/场景-城区湖岸.mjs"))]
    return {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in files}


def save(out, name, data):
    with (out / name).open("x", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def state(page):
    return page.evaluate(STATE)


def settle(page, frames=3):
    page.evaluate("""n => new Promise(done => {
        function step() { if (--n > 0) requestAnimationFrame(step); else done(); }
        requestAnimationFrame(step);
    })""", frames)


def open_page(browser, width, height=1080):
    page = browser.new_page(viewport=dict(width=width, height=height), device_scale_factor=1)
    errors, requests = [], []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    page.on("response", lambda res: errors.append(f"{res.status} {unquote(res.url)}") if res.status >= 400 else None)
    page.context.on("request", lambda req: requests.append(req)
                    if "/逆风地勤/" in unquote(req.url) else None)
    page.goto(URL, wait_until="domcontentloaded")
    page.wait_for_function("window.__SCV_APP__?.getAirHomeState()?.ready")
    page.evaluate("document.fonts.ready")
    settle(page, 20)
    s = state(page)
    assert not requests and not s["crew"] and not s["crewLoading"] and s["rendering"], (requests, s)
    assert s["canvas"][1] == 540 and s["siteIndex"] == 0
    return page, errors, requests


def panel(page):
    page.keyboard.press("F8")
    page.wait_for_function(PANEL + ".isOpen()")
    if page.evaluate(PANEL + ".getActiveTabId()") != "air-home":
        page.locator('[data-tab-id="air-home"]').click()
    button = page.locator(ACTION)
    button.wait_for()
    return button


def ready(page):
    page.wait_for_function(STATE + ".crew?.calls > 0 && !" + PANEL + ".isOpen()", timeout=10000)
    settle(page)
    return state(page)["crew"]


def show(page):
    panel(page).click()
    return ready(page)


def cached(page):
    page.wait_for_function(STATE + ".crew?.cached && " + STATE + ".crew.calls === 1")
    s = state(page)
    actor = s["crew"]
    assert actor["peakCalls"] <= 4 and actor["peakTriangles"] <= 24000
    assert actor["colorBytes"] == math.prod(s["canvas"])*4
    assert actor["bufferBytes"] + actor["colorBytes"] < 12 * 1024**2
    return actor


def seek(page, time):
    assert page.evaluate("t=>window.__SCV_APP__.seekAirCrew(t)", time)
    settle(page, 2)
    actor = state(page)["crew"]
    assert not actor["playing"] and abs(actor["playhead"] - time % actor["duration"]) < .0001
    return actor


def exit_crew(page):
    page.keyboard.press("Escape")
    settle(page)
    s = state(page)
    assert not s["crew"] and not s["crewLoading"] and s["rendering"] and not s["clean"], s


def switch(page, index):
    page.locator("#air-sites [data-landmark]").nth(index).click()
    page.wait_for_function(STATE + f".siteIndex === {index}")
    settle(page, 15)
    assert not state(page)["crew"]


def renderer_name(page):
    return page.evaluate("""() => {
        const gl = document.querySelector('#air-scene').getContext('webgl2');
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    }""")


def cold(page, requests):
    btn = panel(page)
    assert not requests
    # 点击事件的捕获阶段起算，截止到首次提交后的下一次帧回调。收集该窗口内的长任务。
    btn.evaluate("""btn => {
        const tasks = [];
        const obs = new PerformanceObserver(list => tasks.push(...list.getEntries()));
        obs.observe({type: 'longtask'});
        btn.addEventListener('click', () => {
            const t = performance.now();
            window.crewSample = new Promise(resolve => {
                function next() {
                    if (!window.__SCV_APP__.getAirHomeState().crew?.calls) return requestAnimationFrame(next);
                    const end = performance.now();
                    requestAnimationFrame(() => {
                        tasks.push(...obs.takeRecords());
                        obs.disconnect();
                        resolve({observedMs: end-t, longTasks: tasks.filter(e => e.startTime < end &&
                            e.startTime+e.duration > t).map(e => [e.startTime-t, e.duration])});
                    });
                }
                requestAnimationFrame(next);
            });
        }, {capture: true, once: true});
    }""")
    btn.click()
    stats = ready(page)
    record = page.evaluate("window.crewSample")
    sizes = []
    for req in list(requests):
        name = unquote(req.url).split("/")[-1]
        res = req.response()
        assert res.ok or res.status == 304
        amounts = req.sizes()
        # Chrome 有时把 Worker 入口或复用缓存的模块报成 0，另给各请求按源码长度计的保守值。
        sizes.append(dict(name=name, status=res.status, **amounts, sourceBytes=(MODEL / name).stat().st_size))
    assert {s["name"] for s in sizes} == {f.name for f in MODEL.glob("*.mjs")}, sizes
    network = sum(s["responseBodySize"] + s["responseHeadersSize"] for s in sizes)
    budget = sum(max(s["sourceBytes"], s["responseBodySize"]) + s["responseHeadersSize"]
                 + s["requestHeadersSize"] for s in sizes)
    assert budget <= 2 * 1024**2 and stats["bufferBytes"] < 12 * 1024**2
    assert stats["calls"] <= 4 and stats["triangles"] <= 24000
    return dict(beforeClickRequests=0, renderer=renderer_name(page), network=network, upperBytes=budget,
                requests=sizes, **stats, **record)


def metrics(dt):
    ordered = sorted(dt)
    n = len(ordered)
    return dict(n=n, p50=ordered[math.ceil(.5*n)-1], p95=ordered[math.ceil(.95*n)-1],
                slowPct=round(100*sum(v > 33.5 for v in ordered)/n, 3))


def sample(page, ms):
    # 在同一相位，等面板和遮罩退场后只采浏览器帧时间戳，不逐帧读场景统计或截图。
    page.wait_for_selector(".devp-tab", state="detached")
    settle(page, 24)
    s = state(page)
    assert s["paused"] and not s["clean"] and s["rendering"] and s["zoom"] == 1 and s["yaw"] == 0
    dt = page.evaluate("""ms => new Promise(done => {
        const stamps = [];
        function frame(t) {
            stamps.push(t);
            if (t-stamps[0] < ms) requestAnimationFrame(frame);
            else done(stamps.slice(1).map((x,i) => +(x-stamps[i]).toFixed(2)));
        }
        requestAnimationFrame(frame);
    })""", ms)
    end = state(page)
    assert end["theater"]["time"] == s["theater"]["time"]
    if s["crew"] and s["crew"]["playing"]:
        # 远景分时更新，记录角色自己的完整绘制，避免把跳过的影子扣入角色开销。
        for snap in [s, end]:
            assert snap["crew"]["calls"] == 4 and snap["crew"]["triangles"] <= 24000
            assert snap["crew"]["playing"] and not snap["crew"]["cached"]
    else:
        assert end["calls"] == s["calls"] and end["triangles"] == s["triangles"]
    return dict(phase=s["theater"]["time"], calls=s["calls"], triangles=s["triangles"],
                endCalls=end["calls"], endTriangles=end["triangles"], **metrics(dt)), dt


def benchmark(browser, out, width, ms):
    page, errors, requests = open_page(browser, width)
    idle = 0
    if width == 1920:
        idle = page.evaluate("""() => new Promise(done => {
            const start = performance.now();
            function frame(now) {
                if (now-start >= 31000) done(now-start);
                else requestAnimationFrame(frame);
            }
            requestAnimationFrame(frame);
        })""")
        assert not requests and not state(page)["crew"]
    initial = cold(page, requests)
    assert initial["playing"] and not initial["cached"]
    page.keyboard.press("p")
    print(width, initial["renderer"], "首次提交", round(initial["firstFrameMs"], 2),
          "长任务", initial["longTasks"], flush=True)
    exit_crew(page)
    results = []
    for site in (0, 1):
        if site:
            switch(page, site)
            show(page)
            exit_crew(page)
        groups = {"off": [], "on": [], "still": []}
        runs = []
        for turn in range(3):
            order = [("off","on","still"),("on","still","off"),("still","off","on")][turn]
            row = {}
            for mode in order:
                if mode != "off":
                    show(page)
                    if mode == "on":
                        page.keyboard.press("Space")
                        settle(page)
                        active = state(page)["crew"]
                        assert active["playing"] and active["colorBytes"] == math.prod(state(page)["canvas"])*4
                    else:
                        crew = cached(page)
                row[mode], dt = sample(page, min(ms, 2400) if mode == "still" else ms)
                groups[mode].extend(dt)
                if mode != "off":
                    exit_crew(page)
            assert row["on"]["phase"] == row["off"]["phase"] == row["still"]["phase"]
            for key in ("calls", "triangles"):
                assert row["still"][key] - row["off"][key] == crew[key], (row, crew)
                assert row["on"][key] <= row["off"][key]+active[key]
            runs.append(row)
        assert len({r["on"]["phase"] for r in runs}) == 1
        off, on, still = (metrics(values) for values in groups.values())
        delta = round(on["p95"]-off["p95"], 2)
        still_delta = round(still["p95"]-off["p95"], 2)
        print(width, site, off, on, "P95 差值", delta, "静态", still_delta, flush=True)
        results.append(dict(site=state(page)["slug"], canvas=state(page)["canvas"], runs=runs, steady=crew,
                            active=active, off=off, on=on, still=still, p95Delta=delta,
                            stillDelta=still_delta, withinBudget=max(delta,still_delta) <= 2))
    assert not errors, errors
    page.context.close()
    save(out, f"性能-{width}.json", dict(browser=browser.version, width=width, height=1080, dpr=1,
         idleMs=idle, sliceMs=ms, cold=initial, results=results, errors=errors, sources=sources()))
    return all(r["withinBudget"] for r in results) and not initial["longTasks"]


def track_gpu(page):
    # 仅在开关回收测试中记录大厅上下文新建的对象。避免 WebGL 同步读回影响性能组。
    page.evaluate("""() => {
        const gl = document.querySelector('#air-scene').getContext('webgl2');
        const live = {}, bound = new Map(), sizes = new Map();
        for (const type of ['Buffer', 'Program', 'VertexArray', 'Texture', 'Framebuffer', 'Renderbuffer']) {
            const refs = live[type] = new Set();
            const create = gl['create'+type].bind(gl), remove = gl['delete'+type].bind(gl);
            gl['create'+type] = (...args) => {
                const obj = create(...args);
                refs.add(obj);
                return obj;
            };
            gl['delete'+type] = obj => {
                refs.delete(obj);
                if (type === 'Buffer') sizes.delete(obj);
                return remove(obj);
            };
        }
        const bind = gl.bindBuffer.bind(gl), data = gl.bufferData.bind(gl);
        gl.bindBuffer = (target, obj) => { bound.set(target, obj); return bind(target, obj); };
        gl.bufferData = (target, src, ...args) => {
            const obj = bound.get(target);
            if (live.Buffer.has(obj)) sizes.set(obj, src.byteLength ?? src);
            return data(target, src, ...args);
        };
        window.crewGpu = () => ({
            bytes: [...sizes.values()].reduce((a,b) => a+b, 0),
            ...Object.fromEntries(Object.entries(live).map(([k,v]) => [k,v.size]))
        });
    }""")


def drag(page, dx, dy=0):
    page.mouse.move(570, 380)
    page.mouse.down()
    page.mouse.move(570+dx, 380+dy, steps=5)
    page.mouse.up()
    settle(page)


def check(browser, out):
    page, errors, requests = open_page(browser, 1280, 720)
    cdp = page.context.new_cdp_session(page)
    page.keyboard.press("p")

    # locator 的元素句柄会被 DevTools console 保留，回收组只传布尔值。真实指针点击另在性能组和交互组复核。
    def start():
        page.keyboard.press("F8")
        page.wait_for_function(f"!!document.querySelector('{ACTION}')")
        page.evaluate(f"document.querySelector('{ACTION}').click()")

    def closed():
        page.wait_for_function("!document.querySelector('.devp-tab')")
        settle(page)

    start()
    ready(page)
    cached(page)
    exit_crew(page)
    closed()
    baseline = state(page)
    track_gpu(page)

    def tally():
        # 大厅时钟更新会替换文字节点。先等渲染队列排空，再取两次回收后的计数，保留首读以便诊断。
        cdp.send("HeapProfiler.collectGarbage")
        first = cdp.send("Memory.getDOMCounters")
        settle(page, 5)
        canvases = page.evaluate("document.querySelectorAll('canvas').length")
        cdp.send("HeapProfiler.collectGarbage")
        counts = cdp.send("Memory.getDOMCounters")
        return dict(gpu=page.evaluate("window.crewGpu()"), workers=len(page.workers),
                    canvases=canvases, firstNodes=first["nodes"], **counts)

    initial = tally()
    log = []
    for _ in range(10):
        start()
        ready(page)
        s = cached(page)
        page.keyboard.press("Space")
        settle(page, 12)
        live = state(page)["crew"]
        assert live["playing"] and not live["cached"] and live["calls"] == 4
        page.keyboard.press("Space")
        s = cached(page)
        current = page.evaluate("window.crewGpu()")
        assert current["bytes"] == s["bufferBytes"] and current["Texture"] == 1, (current, s)
        assert state(page)["calls"] == baseline["calls"] + s["calls"]
        exit_crew(page)
        closed()
        after = tally()
        assert after["gpu"] == initial["gpu"] and after["workers"] == initial["workers"], after
        assert after["canvases"] == initial["canvases"] and state(page)["calls"] == baseline["calls"]
        log.append(dict(live=current, after=after, geometries=s["gpuGeometries"], textures=s["gpuTextures"]))
    assert len({r["geometries"] for r in log}) == 1 and len({r["textures"] for r in log}) == 1
    print("开关 10 次", initial, log[-1], flush=True)

    # 在模块 Worker 已创建、建模尚未返回时按 Esc，覆盖异步取消分支。
    for _ in range(10):
        with page.expect_worker(timeout=5000):
            start()
        assert state(page)["crewLoading"]
        page.keyboard.press("Escape")
        closed()
        assert not state(page)["crewLoading"] and not state(page)["crew"]
    cancelled = tally()
    assert cancelled["gpu"] == initial["gpu"] and cancelled["workers"] == initial["workers"], cancelled
    for item in [r["after"] for r in log] + [cancelled]:
        assert item["jsEventListeners"] == initial["jsEventListeners"], (initial, item)
        assert item["nodes"] == initial["nodes"], (initial, item)

    show(page)
    cached(page)
    drag(page, 85, 36)
    s = state(page)
    assert s["crew"]["yaw"] > .7 and s["crew"]["pitch"] > .2 and s["yaw"] == 0
    assert not s["crew"]["cached"] and s["crew"]["calls"] == 4
    cached(page)
    page.mouse.wheel(0, -250)
    page.wait_for_function(STATE + ".crew.zoom > 1.2")
    page.keyboard.press("r")
    s = state(page)
    assert s["crew"]["yaw"] == s["crew"]["pitch"] == 0 and s["crew"]["zoom"] == s["zoom"] == 1
    page.keyboard.press("x")
    for idx, mode in enumerate(["smile", "front", "side", "back", "hand"], 1):
        page.keyboard.press(str(idx))
        settle(page)
        s = state(page)
        assert s["clean"] and not s["rendering"] and s["crew"]["mode"] == mode
        assert not s["crew"]["cached"] and s["crew"]["colorBytes"] == 0
        assert s["calls"] == (1 if mode == "hand" else 3), s
    drag(page, 320)
    assert state(page)["crew"]["yaw"] > 2.8
    exit_crew(page)
    show(page)
    page.locator("#air-tools").click()
    page.locator("#lobby-dev-open").click()
    page.wait_for_function("!" + STATE + ".rendering")
    assert state(page)["calls"] == 0 and state(page)["crew"]
    page.locator("#lobby-dev-close").click()
    page.wait_for_function(STATE + ".rendering")
    page.locator("#air-map").click()
    page.wait_for_function(STATE + ".overviewSettled")
    assert not state(page)["crew"]
    page.keyboard.press("Escape")
    page.wait_for_function(STATE + ".rendering && !" + STATE + ".overview")
    show(page)
    switch(page, 1)
    show(page)
    panel(page).click()
    page.wait_for_function("!" + PANEL + ".isOpen() && !" + STATE + ".crew")
    show(page)
    page.locator('.air-actions [data-goto="/settings"]').click()
    page.wait_for_url("**/settings")
    page.wait_for_function("!" + STATE + ".active")
    assert not state(page)["crew"] and not state(page)["rendering"]
    page.go_back()
    page.wait_for_function(STATE + ".rendering")
    assert not state(page)["crew"] and not errors, errors
    page.keyboard.press("p")
    assert not state(page)["paused"]
    assert not page.evaluate("window.__SCV_APP__.seekAirCrew(1)")
    active = show(page)
    assert active["playing"] and not active["cached"]
    page.wait_for_function(STATE + ".crew.playhead>.25")
    page.keyboard.press("Space")
    stopped = cached(page)
    assert not stopped["playing"] and stopped["playhead"] >= .25
    page.keyboard.press("x")
    settle(page)
    assert not state(page)["rendering"] and state(page)["crew"]["playhead"] == stopped["playhead"]
    page.keyboard.press("Space")
    settle(page, 12)
    s = state(page)
    assert s["rendering"] and s["crew"]["playhead"] > stopped["playhead"] and not s["crew"]["cached"]
    page.keyboard.press("r")
    settle(page)
    assert 0 <= state(page)["crew"]["playhead"] < .25
    names = []
    for _ in range(6):
        page.keyboard.press("]")
        settle(page)
        frame = state(page)
        assert not frame["rendering"] and not frame["crew"]["playing"]
        names.append(frame["crew"]["beat"])
    assert names == ["发现玩家", "歪头笑", "盯鼻尖", "挤脸", "手滑", "犯困"], names
    page.keyboard.press("[")
    assert state(page)["crew"]["beat"] == "手滑"
    seek(page, active["duration"]-.1)
    page.keyboard.press("Space")
    page.wait_for_function(STATE + ".crew.playhead < .5")
    page.keyboard.press("x")
    page.locator("#air-tools").click()
    page.locator("#lobby-dev-open").click()
    page.wait_for_function("!" + STATE + ".rendering")
    blocked_time = state(page)["crew"]["playhead"]
    settle(page, 48)
    assert state(page)["crew"]["playhead"] == blocked_time
    page.locator("#lobby-dev-close").click()
    page.wait_for_function(STATE + ".rendering")
    assert abs(state(page)["crew"]["playhead"]-blocked_time) < .25
    exit_crew(page)
    page.emulate_media(reduced_motion="reduce")
    settle(page)
    assert not show(page)["playing"]
    cached(page)
    page.keyboard.press("5")
    page.keyboard.press("Space")
    settle(page)
    assert state(page)["crew"]["playing"] and state(page)["crew"]["mode"] == "smile"
    exit_crew(page)
    page.emulate_media(reduced_motion="no-preference")
    settle(page)
    assert not errors, errors
    save(out, "交互与回收.json", dict(browser=browser.version, baseline=initial, cycles=log,
        cancellations=10, afterCancel=cancelled, passed=["拖动", "缩放", "复位", "五种视角", "按需绘制",
        "Esc", "自动播放", "减动静止", "掌面返回播放", "暂停复播", "循环", "六个表情", "模态遮挡停帧", "战区总览", "切站", "面板关闭样机", "系统设置往返"], errors=errors, sources=sources()))
    page.context.close()


def live_test(browser, out):
    # 与同相位性能组分开。这里让沙盘和角色同时运动，采集完整循环及真实的远景更新次数。
    rows = []
    page, errors, requests = open_page(browser, 1920)
    for width in (1920, 2560):
        page.set_viewport_size(dict(width=width, height=1080))
        for site in (0, 1):
            if state(page)["siteIndex"] != site:
                switch(page, site)
            show(page)
            page.wait_for_function("!document.querySelector('.devp-tab')")
            s = state(page)
            assert not s["paused"] and s["crew"]["playing"]
            data = page.evaluate("""() => new Promise((resolve, reject) => {
                const stamps=[], beats=new Set();
                let refreshed=0, last, wraps=0;
                function tick(t) {
                    const s=window.__SCV_APP__.getAirHomeState();
                    const c=s.crew;
                    if (!s.rendering || !c?.playing || c.cached || c.calls!==4 || c.triangles>24000)
                        return reject(new Error('播放中丢失实时绘制'));
                    if (!c.backdrop) refreshed++;
                    if (c.playhead<last) wraps++;
                    last=c.playhead;
                    stamps.push(t);
                    beats.add(c.beat);
                    if (t-stamps[0] < c.duration*1000) requestAnimationFrame(tick);
                    else resolve({refreshed, wraps, beats:[...beats], elapsed:t-stamps[0],
                                  dt:stamps.slice(1).map((x,i)=>+(x-stamps[i]).toFixed(2))});
                }
                requestAnimationFrame(tick);
            })""")
            end = state(page)
            assert len(data["beats"]) == 6 and data["wraps"] >= 1 and data["refreshed"] > 0
            assert s["theater"]["time"] != end["theater"]["time"]
            dt = data.pop("dt")
            rows.append(dict(site=s["slug"], canvas=s["canvas"], startPhase=s["theater"]["time"],
                             endPhase=end["theater"]["time"], **data, **metrics(dt)))
            print("整段播放", rows[-1], flush=True)
            exit_crew(page)
    assert not errors, errors
    save(out, "双站同步播放.json", dict(browser=browser.version, renderer=renderer_name(page), rows=rows,
                                    errors=errors, sources=sources()))
    page.context.close()


def record(page, out, duration):
    # 用公开时间轴逐帧截取实机。视频帧率只用于回放，不参与性能统计。
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        from imageio_ffmpeg import get_ffmpeg_exe
        ffmpeg = get_ffmpeg_exe()
    args = [ffmpeg, "-loglevel", "error", "-n", "-f", "image2pipe", "-framerate", "24",
            "-vcodec", "png", "-i", "-", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-crf", "16", "-movflags", "+faststart", str(out / "逆风地勤贴脸.mp4")]
    with subprocess.Popen(args, stdin=subprocess.PIPE) as proc:
        for frame in range(round(duration*24)):
            seek(page, frame/24)
            proc.stdin.write(page.screenshot())
        proc.stdin.close()
        assert proc.wait(timeout=60) == 0


def views(browser, out):
    page, errors, requests = open_page(browser, 1920)
    duration = show(page)["duration"]
    sizes = []

    def snap(name):
        target = out / (name+".png")
        assert not target.exists(), target
        page.wait_for_function("!document.querySelector('.devp-tab')")
        page.evaluate("""async () => Promise.all(document.getAnimations()
            .filter(a => a.effect?.getTiming().iterations !== Infinity)
            .map(a => a.finished.catch(()=>{})))""")
        settle(page)
        page.screenshot(path=target)

    def home(width, height, name):
        page.set_viewport_size(dict(width=width, height=height))
        settle(page)
        page.keyboard.press("1")
        cached(page)
        snap(name)
        hit = page.evaluate("""() => ['#btn-deploy-main', '#air-map', '#air-tools', '#air-sites button',
                '#air-sites button:last-child', '.air-actions [data-goto="/settings"]'].every(selector=>{
            const el = document.querySelector(selector), r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        })""")
        assert hit, name
        sizes.append(dict(name=name, viewport=[width,height], canvas=state(page)["canvas"], controls=hit))

    home(1920, 1080, "机场首页")
    switch(page, 1)
    show(page)
    home(2560, 1080, "湖岸超宽屏")
    home(960, 540, "湖岸小窗")
    home(390, 844, "湖岸竖屏")
    page.set_viewport_size(dict(width=1280, height=720))
    page.keyboard.press("x")
    page.mouse.click(580, 350)
    snap("静态歪头笑")
    page.keyboard.press("r")
    seek(page,0)
    # 用面板同源的方括号控制取六张定格，避免把动作时间再抄一遍。
    page.keyboard.press("[")
    poses = []
    for i in range(6):
        page.keyboard.press("]")
        settle(page)
        actor = state(page)["crew"]
        poses.append(dict(name=actor["beat"], time=actor["playhead"]))
        snap(str(i+1)+"-"+actor["beat"])
    for key, name in [("2", "正面"), ("3", "侧面"), ("4", "背面"), ("5", "五指掌心")]:
        page.keyboard.press(key)
        snap(name)
    drag(page, 349)
    snap("手背")
    page.keyboard.press("2")
    drag(page, -76, 24)
    snap("斜侧")
    page.keyboard.press("1")
    page.keyboard.press("x")
    page.mouse.click(750,330)
    page.keyboard.press("p")
    seek(page,poses[4]["time"])
    snap("湖岸贴脸")
    seek(page,poses[5]["time"])
    snap("手滑残痕")
    record(page, out, duration)
    assert not errors, errors
    page.context.close()
    save(out, "实机画幅.json", dict(browser=browser.version, sizes=sizes, poses=poses, duration=duration, errors=errors, sources=sources()))


def gpu_test(browser, out, rotating=False, animated=False):
    # 另起页面计时，以免查询本身影响帧间隔。只在大厅清深度到近景最后一批之间计量。
    page, errors, requests = open_page(browser, 1920)
    page.keyboard.press("p")
    show(page)
    rows = []
    for width in (1920, 2560):
        page.set_viewport_size(dict(width=width, height=1080))
        for index in (0, 1):
            if state(page)["siteIndex"] != index:
                switch(page, index)
                show(page)
            page.wait_for_function("!document.querySelector('.devp-tab')")
            settle(page, 30)
            if animated:
                page.keyboard.press("Space")
                settle(page)
                assert state(page)["crew"]["playing"]
            else:
                cached(page)
            if rotating:
                page.mouse.move(820, 540)
                page.mouse.down()
                page.mouse.move(825, 540)
                settle(page, 2)
            s = state(page)
            assert s["crew"]["calls"] == (4 if rotating or animated else 1)
            result = page.evaluate("""async ({calls, triangles, rotating}) => {
                const gl = document.querySelector('#air-scene').getContext('webgl2');
                const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
                if (!ext) return null;
                const clear = gl.clear, draw = gl.drawElements;
                const times = [], pending = [], stamps = [];
                const start = performance.now();
                let q, batches, indices, mismatch = false;
                const target = ext.TIME_ELAPSED_EXT;
                gl.getParameter(ext.GPU_DISJOINT_EXT);
                gl.clear = function(mask) {
                    if (mask === gl.DEPTH_BUFFER_BIT && !q && times.length+pending.length < 240) {
                        q = gl.createQuery();
                        batches = indices = 0;
                        gl.beginQuery(target,q);
                    }
                    clear.call(gl, mask);
                };
                gl.drawElements = function(...args) {
                    draw.apply(gl, args);
                    if (!q) return;
                    indices += args[1];
                    if (++batches === calls) {
                        gl.endQuery(target);
                        if (indices !== triangles*3) mismatch = true;
                        pending.push(q);
                        q = null;
                    }
                };
                try {
                    while (times.length < 240) {
                        const stamp = await new Promise(resolve=>requestAnimationFrame(resolve));
                        stamps.push(stamp);
                        // 已由 Playwright 真鼠标按住画布，沿同一指针逐帧推进一周。
                        if (rotating) gl.canvas.dispatchEvent(new PointerEvent('pointermove',{
                            pointerId:1, pointerType:'mouse', isPrimary:true, buttons:1,
                            clientX:825+Math.min(1,stamps.length/240)*2*Math.PI/.009, clientY:540
                        }));
                        if (rotating && stamps.length === 120 &&
                            Math.abs(window.__SCV_APP__.getAirHomeState().crew.yaw - Math.PI) > .1)
                            throw Error('拖动半程未转到背面');
                        if (performance.now()-start > 20000 || mismatch || q)
                            throw Error('近景绘制批次或索引不符合计时区间');
                        if (gl.getParameter(ext.GPU_DISJOINT_EXT)) throw Error('GPU 计时中断');
                        while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
                            const item = pending.shift();
                            times.push(gl.getQueryParameter(item, gl.QUERY_RESULT)/1e6);
                            gl.deleteQuery(item);
                        }
                    }
                    return {times, intervals: stamps.slice(1).map((x,i)=>+(x-stamps[i]).toFixed(2))};
                } finally {
                    if (q) { gl.endQuery(target); gl.deleteQuery(q); }
                    for (const item of pending) gl.deleteQuery(item);
                    gl.clear = clear;
                    gl.drawElements = draw;
                }
            }""", dict(s["crew"], rotating=rotating))
            if rotating:
                page.mouse.up()
            if result is None:
                print("该设备未提供 GPU 计时扩展")
                break
            if rotating:
                yaw = state(page)["crew"]["yaw"]
                assert abs(math.remainder(yaw-s["crew"]["yaw"], math.tau)) < .02
            t = sorted(result["times"])
            assert len(t) == 240 and t[119] > 0
            rows.append(dict(site=s["slug"], canvas=s["canvas"], frames=metrics(result["intervals"]),
                             n=len(t), p50Ms=t[119], p95Ms=t[227],
                             minMs=t[0], maxMs=t[-1], calls=s["crew"]["calls"], triangles=s["crew"]["triangles"]))
            print("GPU", rows[-1], flush=True)
    assert not errors, errors
    renderer = renderer_name(page)
    page.context.close()
    name = "动画GPU计时.json" if animated else "回转GPU计时.json" if rotating else "近景GPU计时.json"
    save(out, name, dict(browser=browser.version, renderer=renderer, extension="EXT_disjoint_timer_query_webgl2",
                                     rows=rows, errors=errors, sources=sources()))


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--out", type=Path, required=True, help="已保护的 tmp 或 reports 下的本轮独立输出目录")
    args.add_argument("--test", choices=["perf", "gpu", "rotate", "motion", "live", "check", "views", "all"], default="all")
    args.add_argument("--channel", choices=["chrome", "msedge"], default="chrome")
    args.add_argument("--adapter-luid", help="可选，Windows D3D11 测试显卡的十进制高位,低位")
    args.add_argument("--ms", type=int, default=10000, help="每段采样毫秒数，每站三对")
    opt = args.parse_args()
    out = opt.out.resolve()
    if not any(base in out.parents for base in (ROOT / "tmp", ROOT / "reports")) or opt.ms < 1000:
        args.error("请指定独立的项目输出路径，采样段至少 1000 毫秒")
    out.mkdir(exist_ok=True, parents=True)
    before = sources()
    passed = True
    with sync_playwright() as pw:
        flags = ["--enable-webgl", "--ignore-gpu-blocklist", "--use-gl=angle"]
        if opt.adapter_luid:
            high, low = map(int, opt.adapter_luid.split(","))
            flags.extend(["--use-angle=d3d11", f"--use-adapter-luid={high},{low}"])
        browser = pw.chromium.launch(channel=opt.channel, headless=True, args=flags)
        if opt.test in ("all", "perf"):
            for width in (1920, 2560):
                passed &= benchmark(browser, out, width, opt.ms)
        if opt.test in ("all", "gpu"):
            gpu_test(browser, out)
        if opt.test in ("all", "live"):
            live_test(browser, out)
        if opt.test in ("all", "motion"):
            gpu_test(browser, out, animated=True)
        if opt.test in ("all", "rotate"):
            gpu_test(browser, out, rotating=True)
        if opt.test in ("all", "check"):
            check(browser, out)
        if opt.test in ("all", "views"):
            views(browser, out)
        browser.close()
    assert before == sources(), "验收期间运行源码已变更，需重测"
    if not passed:
        raise SystemExit("帧间隔超出目标或首帧窗口出现长任务，见采样文件")
    print("逆风地勤验收完成", opt.test)


if __name__ == "__main__":
    main()
