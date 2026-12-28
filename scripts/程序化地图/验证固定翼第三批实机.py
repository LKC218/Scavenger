"""在正式 8800 实战中验收第三批无人机。只用公开句柄、真实输入和渲染帧。"""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path
from statistics import median

import imageio_ffmpeg
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
BASE = "http://127.0.0.1:8800"
DEFAULT_OUT = ROOT / "tmp/固定翼第三批无人机实装-V001-261226-d3b6/实战"


def run(out: Path, channel: str, performance_only: bool):
    out.mkdir(parents=True, exist_ok=True)
    report = {"checks": [], "errors": [], "screenshots": [], "channel": channel}
    errors = report["errors"]

    def check(name, condition, details=None):
        report["checks"].append(dict(name=name, passed=bool(condition), details=details))
        print("通过" if condition else "失败", name, flush=True)
        if not condition:
            raise AssertionError((name, details))

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel, headless=True)
        page = browser.new_page(viewport={"width": 1600, "height": 900}, device_scale_factor=1)
        page.set_default_timeout(12000)
        page.add_init_script("""window.testPad={id:'Xbox 360 Controller',index:0,connected:false,mapping:'standard',
            axes:[0,0,0,0],buttons:Array.from({length:18},()=>({pressed:false,value:0,touched:false}))};
            Object.defineProperty(navigator,'getGamepads',{value:()=>testPad.connected?[testPad]:[]});""")
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        ev = page.evaluate
        press = page.keyboard.press

        def boot(combat=False):
            mode = "hordePop=0" if combat else "fastboot=1"
            page.goto(BASE + f"/play?{mode}&noboot=1&aspect=16:9", wait_until="domcontentloaded", timeout=60000)
            page.wait_for_function("window.__SCV_MAP__?.isCoreReady?.()", timeout=75000)
            ev("""async () => {
              window.m = __SCV_MAP__;
              await m.waitForFullPrecision();
              await m.waitForBootCurtainDismissed();
              window.u = (id) => m.getUavState(id);
              window.advance = (frames,dt=.1,render=true) => {
                const t=performance.now();
                for(let i=0;i<frames;i++) m.stepSimAndRender(dt,performance.now()/1000,render&&i===frames-1);
                return performance.now()-t;
              };
              m.setFogEnabled(true);
              await m.setCameraView(1650,85,1600,0);
            }""")
            page.wait_for_function("m.getFogStats().passActive && !m.isBootCurtainVisible()")

        def snap(name):
            page.wait_for_timeout(260)
            page.screenshot(path=str(out / (name + ".png")), timeout=30000)
            report["screenshots"].append(name + ".png")

        def step(frames, dt=0.1):
            ev("([f,dt])=>advance(f,dt)", [frames, dt])

        def deploy(slug, x=1650, z=85):
            result = ev("([slug,x,z])=>m.deployVehicle(slug,{x,z})", [slug, x, z])
            assert result.get("ok"), result
            page.wait_for_function("s=>u()?.slug===s", arg=slug)
            step(1000)
            page.wait_for_function("u().reconEstablished && u().coverage && !!document.querySelector('[data-uav-action=assign]')")
            return result["unitId"]

        def pad(*keys):
            ev("""keys=>{testPad.connected=true;testPad.buttons.forEach((t,i)=>{
              t.value=Number(keys.includes(i));t.pressed=!!t.value;t.touched=t.pressed;
            })}""", list(keys))
            page.wait_for_timeout(220)

        def right(x, y, append=False):
            if append:
                page.keyboard.down("Shift")
            try:
                page.mouse.click(x, y, button="right", delay=65)
            finally:
                if append:
                    page.keyboard.up("Shift")

        def action(kind):
            page.locator(f"[data-uav-action='{kind}']").first.click()

        def shoot():
            page.locator(".ui-cmd-wep-card[data-airlab-weapon-id]").first.click()
            page.mouse.click(800, 450)
            page.wait_for_function("u()?.activeStrike")

        def sight():
            return ev("""()=>({state:u(),normal:m.queryFogAt(1650,85),cover:m.queryFogAt(1650,85,{inCover:true})})""")

        def layout(name, camera_width):
            data = ev("""()=>{
                const pane = document.querySelector('#hud-cmd-paged').getBoundingClientRect();
                const cards = [...document.querySelectorAll('.ui-cmd-wep-card,[data-util-slot-index]')].filter(b=>b.offsetWidth);
                const rects = cards.map(b=>b.getBoundingClientRect());
                return {camera:m.getCameraState(),width:innerWidth,height:innerHeight,count:cards.length,
                  clipped:cards.filter(b=>b.dataset.uavAction).some(b=>{const t=b.querySelector('.c-txt');return t.scrollWidth>t.clientWidth+1}),
                  inside:rects.every(r=>r.x>=0&&r.y>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&r.width>15&&r.height>15),
                  overlap:rects.some((r,i)=>rects.slice(i+1).some(p=>Math.min(r.right,p.right)-Math.max(r.x,p.x)>1 &&
                    Math.min(r.bottom,p.bottom)-Math.max(r.y,p.y)>1)), pane:[pane.width,pane.height]};
            }""")
            check(name, data["camera"]["w"] == camera_width and data["camera"]["h"] == 540
                  and data["count"] >= 3 and data["inside"] and not data["overlap"] and not data["clipped"], data)

        def recon():
            boot()
            rq = deploy("US_RQ7")
            hi = sight()
            check("RQ-7 高空观察空地，掩体未点亮", hi["normal"]["visible"] and not hi["cover"]["visible"]
                  and hi["state"]["coverage"]["radiusM"] == 672, hi)
            press("i")
            snap("01-RQ7-高空侦察")
            press("i")
            press("k")
            check("无武装、无攻击卡，K 不进入攻地", not ev("u().weapons.length || u().activeStrike || u().strikeQueueLength")
                  and not page.locator(".ui-cmd-wep-card[data-airlab-weapon-id]").count()
                  and "无武装" in page.locator("#hud-fw-manual-badge").inner_text()
                  and not page.locator(".scv-mode-banner").first.is_visible(), ev("u()"))
            press("v")
            step(50)
            lo = sight()
            check("RQ-7 低空缩圈并穿透掩体", lo["cover"]["visible"] and lo["state"]["coverage"]["radiusM"] == 432
                  and lo["state"]["coverage"]["penetration"] == 255, lo)
            layout("16:9 实战指令盘布局", 960)
            snap("02-RQ7-低空精察")
            right(1050, 420, True)
            check("单区机拒绝追加，保留当前观察区", ev("u().orbitCenter.x===1650 && !u().reconPatrol"), ev("u()"))
            action("assign")
            page.mouse.move(980, 420)
            press("Escape")
            check("取消预览不改动任务", ev("u().orbitCenter.x===1650 && !m.getUiHudState().paused"))
            ev("m.setCameraView(2850,85,1750,0)")
            action("assign")
            page.mouse.move(800, 450)
            check("预览未提前写入真实视野", not ev("m.queryFogAt(2850,85).visible"))
            page.mouse.click(800, 450)
            check("选点后进入转场", ev("!u().reconEstablished && Math.abs(u().orbitCenter.x-2850)<5"), ev("u()"))
            step(460)
            old = ev("m.queryFogAt(1650,85)")
            check("到位点亮，原区只留下探索记录", old["explored"] and not old["visible"]
                  and ev("u().reconEstablished && m.queryFogAt(2850,85).visible"), old)
            press("t")
            page.wait_for_function("u()?.flightState==='rtb'")
            press("t")
            page.wait_for_function("u()?.flightState!=='rtb'")
            check("主动返航允许途中召回", ev("!u().bingoLockedRtb"))
            ev("m.setFixedWingFuelRatio(u().id,.01)")
            step(4)
            press("t")
            press("x")
            locked = ev("""()=>({locked:u().bingoLockedRtb,state:u().flightState,
                reject:m.assignUavZone(u().id,{x:0,z:85}),current:u().orbitCenter})""")
            check("低油触发后 T、X 和重定向均不可撤销返航", locked["locked"] and locked["state"] == "rtb"
                  and not locked["reject"]["ok"], locked)
            snap("03-RQ7-低油返航")
            step(950)
            check("撤出后视野与单位均回收", not ev("id=>u(id)", rq) and not ev("m.queryFogAt(2850,85).visible"))
            ev("m.setCameraView(1650,85,2850,0)")
            deploy("US_RQ4B")
            wide = sight()
            check("RQ-4B 广域无武装，实际覆盖大于 RQ-7", wide["state"]["coverage"]["radiusM"] > 672
                  and ev("m.queryFogAt(2450,85).visible") and not wide["state"]["weapons"]
                  and wide["state"]["winchesterState"] == "nominal", wide)
            snap("04-RQ4B-广域搜索")
            check("开迷雾的地图、小地图同源", ev("m.getFogStats().passActive && m.getFogStats().minimapFogActive"), ev("m.getFogStats()"))

        def strike():
            boot()
            deploy("US_MQ1B")
            check("MQ-1B 初始两枚，无巡逻入口", ev("u().weapons[0].ammo===2 && !u().reconPatrol")
                  and not page.locator("[data-uav-action=append]").count())
            ev("m.setCameraView(3300,85,1600,0)")
            page.locator(".ui-cmd-wep-card[data-airlab-weapon-id]").first.click()
            page.mouse.move(800, 450)
            page.mouse.click(800, 450)
            step(4)
            blocked = ev("u()")
            check("未点亮区域禁锁，保持选点且不扣弹", not blocked["activeStrike"] and blocked["weapons"][0]["ammo"] == 2
                  and not ev("m.queryFogAt(3300,85).visible") and page.locator(".scv-mode-banner").first.is_visible(), blocked)
            snap("05-MQ1B-迷雾禁锁")
            press("Escape")
            ev("m.setCameraView(1650,85,1600,0)")
            press("v")
            step(55)
            shoot()
            step(1000, .05)
            check("低空入航后失锁不扣弹", ev("!u().activeStrike && u().weapons[0].ammo===2 && !u().strikeQueueLength"), ev("u()"))
            press("v")
            step(600, .05)
            for remaining in (1, 0):
                shoot()
                step(1220, .05)
                now = ev("u()")
                check(f"MQ-1B 可见点精打后余弹 {remaining}", now["weapons"][0]["ammo"] == remaining
                      and not now["activeStrike"], now)
            check("MQ-1B 弹罄留场，继续提供视野", ev("""u().flightState==='orbit' && u().reconEstablished &&
                    u().winchesterState==='winchester' && m.queryFogAt(1650,85).visible"""), ev("u()"))
            snap("06-MQ1B-弹罄留场")

        def combat():
            # 快启会禁用尸群，独立加载正式战场。先让导弹离架，再生成可重复的着弹区靶群。
            boot(combat=True)
            ev("m.setCameraView(1650,85,850,0)")
            press("b")
            page.locator('#deploy-cat-pills [data-cat="plane"]').click()
            page.locator('#deploy-vehicle-list .ui-portrait-card[data-slug="US_MQ1B"]').click()
            page.wait_for_function("m.getDeployPickState().activeSlug==='US_MQ1B'")
            page.mouse.click(800, 450)
            page.wait_for_function("u()?.slug==='US_MQ1B' && !m.getUiHudState().deployOpen")
            check("B 增援实际点选 MQ-1B 进场", ev("u().flightState==='approach' && u().weapons[0].ammo===2"), ev("u()"))
            step(900)
            page.wait_for_function("u().reconEstablished")
            ev("__SCV_HORDE__.waitForAssetsReady(18000)")
            shoot()
            page.wait_for_function("m.getAirAudioTelemetry().loadedAssets.includes('SFX_GENERIC_ATGM_Missile_US')")
            engine = page.wait_for_function("m.getAudioState().activeEngines.find(e=>e.slug==='US_MQ1B' && e.playing)").json_value()
            combat_info = ev("""async()=>{
              m.setManualLoop(true);
              for(let i=0;i<600&&u().weapons[0].ammo===2;i++)advance(1,.05,false);
              const fired = u().weapons[0].ammo===1 && m.getVfxStats().pools.ordnance>0;
              advance(52,.05,false);
              const h=__SCV_HORDE__;
              const target=await h.spawnPreset({preset:'airbase_default',count:500,focusCenter:{x:1650,z:85,radiusM:14}});
              let blast=false;
              for(let i=0;i<100;i++){
                advance(1,.05,false);
                blast ||= m.getVfxStats().pools.blastShell>0;
                if(h.getCombatStats().killsBySource.fixed_wing>0)break;
              }
              advance(2,.05);
              return {fired,blast:blast||m.getVfxStats().pools.blastShell>0,count:target?.aliveCount,
                  kills:h.getCombatStats().killsBySource,leaks:h.inspectRenderedInstances().leakCount};
            }""")
            check("MQ-1B 实弹离架、爆炸、固定翼战果与迷雾隔离", combat_info["fired"] and combat_info["blast"]
                  and combat_info["count"] == 500 and combat_info["kills"]["fixed_wing"] > 0 and combat_info["leaks"] == 0, combat_info)
            snap("10-MQ1B-实弹命中")
            ev("m.setManualLoop(false)")
            page.wait_for_function("""['SFX_GENERIC_ATGM_Missile_US','SFX_Expl_MISSILE_AA-A2A-A2G_Medium'].every(
                key=>m.getAirAudioTelemetry().recentEvents.some(e=>e.key===key&&e.played))""")
            audio = {"engine": engine, "events": ev("m.getAirAudioTelemetry().recentEvents.filter(e=>e.played&&/Missile|MISSILE/.test(e.key))")}
            check("推进、发射与命中音源触发", audio["engine"]["playing"] and len(audio["events"]) >= 2, audio)

        def patrol():
            boot()
            press("F8")
            page.locator("[data-tab-id=vehicle-air]").first.click()
            page.locator("[data-action-id=uav-US_MQ1C]").click()
            page.wait_for_function("u()?.slug==='US_MQ1C'")
            press("F8")
            step(1000)
            check("F8 走正式部署，MQ-1C 四枚并到位", ev("u().reconEstablished && u().weapons[0].ammo===4"), ev("u()"))
            ev("m.setCameraView(1840,85,1600,0)")
            pad(7)
            pad()
            pad(7)
            pad(7, 2)
            pad()
            hint = page.locator("#hud-gp-context-bar").inner_text()
            check("虚拟手柄指令层第三槽为观察区", "确认观察区" in hint and "发射" not in hint, hint)
            snap("07-MQ1C-手柄选点")
            pad(7)
            pad()
            check("扳机确认追加，不改甲区且不耗弹", ev("""u().reconPatrol.active && u().orbitCenter.x===1650 &&
                Math.abs(u().reconPatrol.next.x-1840)<3 && u().weapons[0].ammo===4"""), ev("u()"))
            ev("testPad.connected=false")
            page.mouse.move(920, 380, steps=8)
            page.wait_for_function("document.body.dataset.inputMode!=='gamepad'")
            action("cancel")
            check("仅取消下一站，当前观察区保留", ev("!u().reconPatrol.active && u().orbitCenter.x===1650"))
            right(1080, 446, True)
            patrol0 = ev("u().reconPatrol")
            right(1170, 438, True)
            check("Shift 追加与第三站拒绝均不抢写当前圆心", patrol0["active"] and patrol0["current"]["x"] == 1650
                  and ev("u().reconPatrol.next") == patrol0["next"] and ev("u().orbitCenter") == patrol0["current"], patrol0)
            uid = ev("u().id")
            page.locator(".scv-unit-card:not(.active)").first.click()
            check("切换其他单位不丢队列", ev("id=>!u() && u(id)?.reconPatrol.active", uid))
            page.locator(f".scv-unit-card:is([data-unit-id='{uid}'],[data-primary-unit-id='{uid}'])").first.click()
            page.wait_for_function("u()?.reconPatrol.active")
            press("x")
            check("X 中止往返并清空打击队列", ev("!u().reconPatrol.active && !u().strikeQueueLength && !u().activeStrike"), ev("u()"))
            right(1080, 420, True)
            right(825, 445)
            check("普通右键以新观察区替换双区", ev("!u().reconPatrol.active && Math.abs(u().orbitCenter.x-1865)<4"), ev("u()"))
            ev("m.setCameraView(1650,85,1600,0)")
            right(800, 450)
            step(490)
            action("append")
            page.mouse.click(1130, 450)
            active = ev("u().reconPatrol")
            check("指令卡追加甲乙两区", active["active"] and 1960 < active["next"]["x"] < 2000, active)
            shoot()
            step(70, .05)
            check("精打时暂停往返，保留下一区", ev("u().activeStrike && u().reconPatrol.legIndex===0") and ev("u().reconPatrol.next") == active["next"], ev("u()"))
            transit = ev("""()=>{
              const trace=[];let last='';
              for(let i=0;i<1550;i++){
                advance(2,.05,false);
                const s=u(),p=s.reconPatrol;
                const key=[p.legIndex,p.established,s.activeStrike,s.weapons[0].ammo].join('/');
                if(key!==last)trace.push({key,sec:Math.round(s.simNowSec*10)/10,x:p.current.x});
                last=key;
                if(key==='0/true/false/3' && trace.some(t=>t.key==='1/true/false/3')) break;
              }
              advance(1);
              return trace;
            }""")
            tags = [t["key"] for t in transit]
            check("打击用一枚后完成甲→乙→甲，转场与驻留分开", "1/false/false/3" in tags
                  and "1/true/false/3" in tags and tags[-1] == "0/true/false/3", transit)
            ev("m.setCameraView(1815,85,1310,0)")
            page.mouse.move(780, 380)
            snap("08-MQ1C-双区巡逻")
            page.set_viewport_size({"width": 1920, "height": 810})
            ev("m.setAspectProfile('21:9')")
            page.wait_for_function("m.getCameraState().w===1280")
            page.wait_for_timeout(300)
            layout("21:9 实战指令盘布局", 1280)
            snap("09-MQ1C-宽屏")
            for width, aspect in ((960, "16:9"), (1280, "21:9")):
                page.set_viewport_size({"width": width, "height": 540})
                ev("a=>m.setAspectProfile(a)", aspect)
                page.wait_for_function("w=>m.getCameraState().w===w", arg=width)
                ev("m.setCameraView(1930,85,1650,0)")
                page.wait_for_timeout(330)
                layout(f"{width}×540 窄屏操作区无越界、遮叠或文字截断", width)
                snap(f"11-MQ1C-{width}x540")
            page.set_viewport_size({"width": 1920, "height": 810})
            ev("m.setCameraView(1815,85,1310,0)")
            page.wait_for_timeout(320)
            # 浏览器按顺序渲染完整实战帧。只压缩时间，不内插机体或图像。
            frames = out / "巡逻帧"
            frames.mkdir(exist_ok=True)
            for i in range(48):
                step(8, .1)
                page.screenshot(path=str(frames / f"{i:02d}.png"))
            subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y", "-framerate", "8",
                            "-i", str(frames / "%02d.png"), "-filter_complex",
                            "fps=8,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=bayer",
                            "-frames:v", "48", "-loop", "0", str(out / "甲乙巡逻.gif")], check=True)
            sample = ev("""async()=>{
              const frames=[];
              for(let i=0;i<64;i++) frames.push(await new Promise(r=>requestAnimationFrame(r)));
              const spans=frames.slice(1).map((v,i)=>+(v-frames[i]).toFixed(2));
              const cost=Array.from({length:12},()=>advance(100,.05,false)/100);
              return {spans,cost,post:m.getPostprocessState(),fog:m.getFogStats()};
            }""")
            report["perf"] = {"帧间隔中位数ms": median(sample["spans"]), "帧间隔P95ms": sorted(sample["spans"])[59],
                              "模拟单步中位数ms": round(median(sample["cost"]), 4), "样本": sample}
            check("宽屏巡逻持续更新，无丢失任务", ev("u().reconPatrol.active") and sample["fog"]["passActive"], ev("u()"))
            action("cancel")
            press("t")
            step(1300)
            check("实飞离场并完成整备冷却", ev("id=>!u(id)", uid) and not ev("m.getFixedWingRearmCooldown('US_MQ1C')"),
                  ev("m.getFixedWingRearmCooldown('US_MQ1C')"))
            order = ev("""()=>__SCV_ECONOMY__.quoteDeployment({vehicle:{slug:'US_MQ1C',channel:'plane'},isFixedWing:true})""")
            check("实飞返场后的 MQ-1C 复飞报价", order["totalCost"] == 24, order)
            page.set_viewport_size({"width": 1600, "height": 900})

        def ew():
            boot()
            result = ev("""async()=>{
              const point={x:2900,z:1850},mode='ea6b_ew_pulse';
              m.selectFixedWingSupportService(mode);
              m.enterFixedWingSupportTargeting(mode);
              const order=await m.commitFixedWingSupport(point);
              m.setManualLoop(true);
              const samples=[];
              for(const [time,frames] of [[1,10],[16,150],[44,280],[46,20]]) {
                advance(frames,.1,false);
                samples.push({time,center:m.queryFogAt(2900,1850),inside:m.queryFogAt(3400,1850),outside:m.queryFogAt(4100,1850)});
              }
              m.setManualLoop(false);
              return {order,samples};
            }""")
            samples = result["samples"]
            check("EA-6B 16 秒和 44 秒仍有热区，46 秒消失", result["order"]["ok"]
                  and all(i["center"]["ewPulse"] > 0 and i["inside"]["ewPulse"] > 0 for i in samples[:-1])
                  and samples[-1]["center"]["ewPulse"] == samples[-1]["inside"]["ewPulse"] == 0, result)
            check("EA-6B 不提供制导视野，不永久探索或超半径显影",
                  all(not i["inside"]["visible"] and not i["inside"]["explored"] and not i["outside"]["ewPulse"] for i in samples), samples)

        def performance():
            # 独立运行以免与图鉴、试飞和录像争用。各阶段均在同一画幅和同一视图内采集。
            page.set_viewport_size({"width": 1920, "height": 810})
            boot()
            ev("m.setAspectProfile('21:9')")
            page.wait_for_function("m.getCameraState().w===1280")
            ev("m.setCameraView(1815,85,1310,0)")

            def sample():
                return ev("""async()=>{
                  const ts=[],start=u();
                  for(let i=0;i<181;i++)ts.push(await new Promise(r=>requestAnimationFrame(r)));
                  const dt=ts.slice(1).map((t,i)=>+(t-ts[i]).toFixed(2));
                  const sorted=[...dt].sort((a,b)=>a-b);
                  return {median:sorted[89],p95:sorted[170],max:sorted.at(-1),dt,camera:m.getCameraState(),
                    fog:m.getFogStats().passActive,start,end:u()};
                }""")

            perf = {"browser": browser.version, "基线": sample()}
            uid = deploy("US_MQ1C")
            perf["单区"] = sample()
            assert ev("m.assignUavZone(u().id,{x:1980,z:85},true).ok")
            perf["双区"] = sample()
            ev("()=>{for(let i=0;i<160&&u().reconPatrol.legIndex===0;i++)advance(1,.05,false)}")
            perf["换区"] = sample()
            assert ev("m.cancelUavPatrol(u().id).ok")
            step(160)
            perf["取消"] = sample()
            press("t")
            step(1300)
            perf["离场"] = sample()
            check("独立性能采样覆盖单区、双区、转场、取消与撤离", perf["双区"]["end"]["reconPatrol"]["active"]
                  and perf["换区"]["start"]["reconPatrol"]["legIndex"] == 1
                  and not perf["换区"]["start"]["reconEstablished"] and not perf["取消"]["end"]["reconPatrol"]["active"]
                  and not ev("id=>u(id)", uid) and not errors, perf)
            for name, data in perf.items():
                if isinstance(data, dict):
                    print(name, data["median"], data["p95"], data["max"], flush=True)

        def spec():
            page.goto(BASE + "/ui-spec", wait_until="domcontentloaded", timeout=45000)
            button = page.locator("[data-ctx-state=recon]")
            button.wait_for(state="attached")
            button.evaluate("b=>b.click()")
            page.wait_for_function("document.querySelector('#v22-gp-context-demo')?.textContent.includes('确认观察区')")
            check("规范台手柄示例与实战共用观察区文案", "确认观察区" in page.locator("#v22-gp-context-demo").text_content())

        try:
            if performance_only:
                performance()
                return
            recon()
            strike()
            patrol()
            combat()
            ew()
            spec()
            check("未出现页面或控制台错误", not errors, errors)
            print("FIXED_WING_THIRD_BATCH_E2E_PASS", flush=True)
        except Exception:
            snap("失败定位")
            print(errors, flush=True)
            raise
        finally:
            name = "独立性能.json" if performance_only else "验收.json"
            (out / name).write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf8")
            browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--channel", default="chrome", choices=("chrome", "msedge"))
    parser.add_argument("--performance-only", action="store_true", help="独立采集 6 个阶段的帧间隔")
    args = parser.parse_args()
    run(args.out_dir, args.channel, args.performance_only)
