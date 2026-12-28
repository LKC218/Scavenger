"""第四至六批共用实机环境。正式战场的公开句柄、键鼠与虚拟标准手柄，按仿真帧采集证据。"""
from __future__ import annotations

import json
from types import SimpleNamespace
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from 验证战术支援图鉴实机 import BASE, armament


def use_packaged_audio(page):
    """把本次浏览器的音频请求限定在仓内清单，不切换主服务的共享资产模式。"""
    audio = Path(__file__).resolve().parents[2] / "public/assets/audio"
    manifest = json.loads((audio / "runtime-audio-manifest.json").read_text("utf8"))
    files = manifest["media_routes"]
    loaded = set()
    missing = set()

    def serve(route):
        path = urlsplit(route.request.url).path
        if path == "/api/vehicle-audio-map":
            route.fulfill(json=manifest["vehicle_audio_map"])
        elif path in files:
            loaded.add(path)
            route.fulfill(path=audio / files[path])
        elif path.lower().endswith((".ogg", ".flac", ".wav")):
            missing.add(path)
            route.fulfill(status=404)
        else:
            route.continue_()

    page.route(BASE + "/api/vehicle-audio-map*", serve)
    page.route(BASE + "/media/*", serve)
    return loaded, missing


def run_scenarios(out, scenes, package_audio, catalog, build):
    out.mkdir(parents=True,exist_ok=True)
    report = {"checks": [], "errors": [], "screenshots": [], "passed": False}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome",headless=True)
        page = browser.new_page(viewport=dict(width=1600,height=900),device_scale_factor=1)
        page.set_default_timeout(12000)
        page.add_init_script("""window.pad={id:'Xbox 360 Controller',index:0,connected:false,mapping:'standard',
            axes:[0,0,0,0],buttons:Array.from({length:18},()=>({pressed:false,value:0,touched:false}))};
            Object.defineProperty(navigator,'getGamepads',{value:()=>pad.connected?[pad]:[]});""")
        page.on("pageerror", lambda e: report["errors"].append(str(e)))
        page.on("console", lambda m: report["errors"].append(m.text) if m.type=="error" else None)
        if package_audio:
            loaded, missing = use_packaged_audio(page)
        ev, press, mouse = page.evaluate, page.keyboard.press, page.mouse

        def check(name, yes, data=None):
            report["checks"].append(dict(name=name, passed=bool(yes), data=data))
            print("通过" if yes else "失败", name, str(data)[:250] if data is not None else "", flush=True)
            assert yes, (name,data)

        def snap(name):
            page.wait_for_timeout(185)
            page.screenshot(path=out / (name + ".png"))
            report["screenshots"].append(name + ".png")

        def boot(combat=False):
            page.set_viewport_size(dict(width=1600,height=900))
            mode = "hordePop=0" if combat else "fastboot=1"
            page.goto(BASE+f"/play?{mode}&noboot=1&aspect=16:9", wait_until="domcontentloaded",timeout=60000)
            page.wait_for_function("window.__SCV_MAP__?.isCoreReady?.()",timeout=80000)
            ev("""async()=>{
              window.m=__SCV_MAP__;window.i=__SCV_INTERACTION__;
              await m.waitForFullPrecision();await m.waitForBootCurtainDismissed();
              window.s=(id)=>m.getTacticalAirState(id);
              window.active=()=>i.getActiveAirStrikeSpec()?.id;
              window.ui=()=>i.getState().overlay;
              window.step=(frames,dt=.1,render=true)=>{
                for(let k=0;k<frames;k++)m.stepSimAndRender(dt,performance.now()/1000,render&&k===frames-1)
              };
              window.logAir=()=>{const t=s();return {id:t?.id,mode:i.getState().mode,active:active(),
                flight:t?.flightState,phase:t?.predictedPath?.phase,queue:t?.strikeQueueLength,
                weapons:t?.weapons.map(w=>[w.id,w.ammo,w.plannedCount,w.availableAmmo]),
                path:t?.predictedPath?.dropPoints,events:t?.events?.slice(-3),preview:ui().bombPreview,
                fog:m.queryFogAt(1650,85),focus:m.getCameraState()}};
              m.setFogEnabled(true);await m.setCameraView(1650,85,1600,0);
            }""")
            page.wait_for_function("m.getFogStats().passActive && !m.isBootCurtainVisible()")
            check("战场加载与迷雾",ev("m.getFogStats().minimapFogActive && m.getRenderBaseline().activeResolution[1]===540"),
                  ev("m.getBootMetrics().coldStartReadyMs"))
            if combat:
                ev("__SCV_HORDE__.waitForAssetsReady(25000)")

        def deploy(slug, via="api", x=1650, z=85):
            if via=="panel":
                press("F8")
                page.locator("[data-tab-id=vehicle-air]").first.click()
                page.locator(f"[data-action-id=tactical-{slug}]").click()
                page.wait_for_function("slug=>s()?.slug===slug",arg=slug)
                press("F8")
            elif via=="b":
                press("b")
                page.locator('#deploy-cat-pills [data-cat="plane"]').click()
                page.locator(f'#deploy-vehicle-list .ui-portrait-card[data-slug="{slug}"]').click()
                page.wait_for_function("slug=>m.getDeployPickState().activeSlug===slug",arg=slug)
                mouse.click(800,450)
            else:
                result=ev("([slug,x,z])=>m.deployVehicle(slug,{x,z})",[slug,x,z])
                assert result.get("ok"),result
                if slug not in catalog:
                    ev("step(700)")
                    return result["unitId"]
            page.wait_for_function("slug=>s()?.slug===slug && !m.getUiHudState().deployOpen",arg=slug)
            ev("step(710)")
            page.wait_for_function("s() && document.querySelector('.ui-cmd-wep-card[data-airlab-weapon-id]')")
            data=ev("logAir()")
            check(via+" 出动 "+slug, [w[:2] for w in data["weapons"]]==[w[:2] for w in armament(catalog[slug])]
                  and data["flight"]=="orbit", data["weapons"])
            return data["id"]

        def select(slot):
            press(str(slot))
            page.wait_for_function("slot=>active()===s().weapons[slot-1].id",arg=slot,timeout=2500)

        def drag(x1=640,x2=960,y=450,hold=False):
            mouse.move(x1,y)
            mouse.down()
            mouse.move(x2,y,steps=10)
            page.wait_for_timeout(100)
            if not hold:
                mouse.up()

        def pad(*buttons):
            ev("""keys=>{pad.connected=true;pad.buttons.forEach((b,k)=>{
              b.value=Number(keys.includes(k));b.pressed=b.touched=!!b.value;
            })}""",list(buttons))
            page.wait_for_timeout(215)

        def finish():
            return ev("""()=>{m.setManualLoop(true);
              for(let j=0;j<6000;j++){
                const t=s();
                if(!t.activeStrike&&!t.strikeQueueLength&&!t.inFlight.length)break;
                step(1,.05,false);
              }
              step(1,.05);m.setManualLoop(false);return s();
            }""")

        def check_banner(name):
            layout=ev("""()=>{
              const banner=document.querySelector('#scv-mode-banner');
              const toast=document.querySelector('#hud-top-toast.is-visible');
              const b=banner.getBoundingClientRect();
              return {hint:banner.textContent,top:b.top,width:b.width,
                inside:b.left>=0&&b.right<=innerWidth,toastBottom:toast?.getBoundingClientRect().bottom||0};
            }""")
            check(name+" 编辑提示避让通知",layout["width"]>0 and layout["inside"] and
                  layout["top"]>=layout["toastBottom"], layout)
            return layout["toastBottom"]>0

        def layout(slug, slot=1):
            for width,aspect in [(960,"16:9"),(1280,"21:9")]:
                page.set_viewport_size(dict(width=width,height=540))
                ev("a=>m.setAspectProfile(a)",aspect)
                page.wait_for_function("w=>m.getCameraState().w===w",arg=width)
                page.wait_for_timeout(315)
                info=ev("""()=>{
                    const cards=[...document.querySelectorAll('.ui-cmd-wep-card[data-airlab-weapon-id]')].filter(c=>c.offsetWidth);
                    return {res:m.getRenderBaseline().activeResolution,cards:cards.map(c=>{
                        const b=c.getBoundingClientRect();
                        return {inside:b.x>=0&&b.right<=innerWidth+.5&&b.y>=0&&b.bottom<=innerHeight+.5,
                            label:c.innerText,id:c.dataset.airlabWeaponId,
                            clipped:[...c.querySelectorAll('.c-txt,.c-charge')].some(k=>k.scrollWidth>k.clientWidth+1)};
                    })};
                }""")
                check(slug+" "+aspect+" 武器卡与画幅",info["res"]==[width,540] and
                      [c["id"] for c in info["cards"]]==[row[0] for row in armament(catalog[slug])] and
                      all(c["inside"] and not c["clipped"] for c in info["cards"]),info)
                select(slot)
                check_banner(slug+" "+aspect)
                snap("画幅-"+slug+"-"+str(width))
                press("Escape")
            page.set_viewport_size(dict(width=1600,height=900))
            ev("m.setAspectProfile('16:9')")
            page.wait_for_function("m.getCameraState().w===960")

        def combat(flights, sounds):
            for slug,slots,scout in flights:
                boot(combat=True)
                if scout:
                    deploy("US_RQ4B")
                deploy(slug,"b")
                ev("m.setCameraView(1650,85,950,0)")
                for slot in slots:
                    wid=armament(catalog[slug])[slot-1][0]
                    fire,impact=sounds[wid]
                    # 混装的轻、重弹共用离架声。旧事件和第一枚哨音均不能替第二枚通过。
                    before=ev("""k=>{const a=m.getAirAudioTelemetry();return {
                       fire:a.recentEvents.find(e=>e.key===k)?.scheduledAtMs??-1,
                       whistle:a.whistleStartedCount||0}}""",fire)
                    select(slot)
                    mouse.click(800,450)
                    if ev("active() && i.getActiveAirStrikeSpec().inputMode==='multi_point'"):
                        mouse.click(800,450,button="right")
                    page.wait_for_function("s()?.activeStrike")
                    page.wait_for_function("key=>m.getAirAudioTelemetry().loadedAssets.includes(key)",arg=fire)
                    # 远程轰炸机第二趟可能从声场以外入航，先将监听位置移回实际机体。
                    ev("()=>{const [x,,z]=s().position;return m.setCameraView(x,z,950,0)}")
                    engine=page.wait_for_function("slug=>m.getAudioState().activeEngines.find(e=>e.slug===slug && e.playing)",arg=slug).json_value()
                    # 近听离架音，切回目标听弹着。避免被小型声源的 780 米距离裁剪。
                    ev("""async()=>{const p=s().predictedPath.entryPoint;await m.setCameraView(p.x,p.z,420,0)}""")
                    page.wait_for_timeout(165)
                    launch=ev("""()=>{
                      m.setManualLoop(true);
                      for(let j=0;j<1000 && !s().inFlight.length;j++)step(1,.05,false);
                      step(1,.03);
                      const p=s().inFlight[0];window.h=__SCV_HORDE__;
                      return {p,ordnance:m.getVfxStats().pools.ordnance,ammo:s().weapons.map(w=>w.ammo)}
                    }""")
                    check(wid+" 实际离架",launch.get("p",{}).get("weaponId")==wid,launch)
                    page.wait_for_timeout(150)
                    fire_audio=ev("([k,t])=>m.getAirAudioTelemetry().recentEvents.find(e=>e.key===k&&e.scheduledAtMs>t)",[fire,before["fire"]])
                    ev("m.setCameraView(1650,85,700,0)")
                    ev("step(1,.02)")
                    result=ev("""async()=>{
                      const round=s().inFlight[0],d=Math.hypot(round.targetX-round.x,round.targetZ-round.z);
                      const seconds=/^(f16c|b52h)_/.test(round.weaponId) ? 6 : round.weaponId.includes('gbu') ? 3 :
                        round.weaponId.endsWith('65h') ? 2.4 : 0.55;
                      step(Math.floor(seconds/.05),.05,false);
                      const target=await h.spawnPreset({preset:'airbase_default',count:420,
                        focusCenter:{x:round.targetX,z:round.targetZ,radiusM:12}});
                      const health=()=>h.getSoAAndClusters().state.hp.reduce((a,b)=>a+Math.max(0,b),0);
                      const hp=health(),kills=h.getCombatStats().killsBySource.fixed_wing;
                      let blast=false;
                      for(let j=0;j<235;j++){
                        step(1,.04,false);
                        blast ||= m.getVfxStats().pools.blastShell>0;
                        if(health()<hp-.01)break;
                      }
                      step(4,.04);
                      const damage=hp-health();
                      return {count:target?.aliveCount,hp,damage,blast,range:d,
                        kills:h.getCombatStats().killsBySource.fixed_wing-kills,
                        leaks:h.inspectRenderedInstances().leakCount,craters:h.getCraterStats(),events:s().events.slice(-5)};
                    }""")
                    check(wid+" 目标侧生命损失与迷雾隔离",result["count"]==420 and result["damage"]>0 and result["leaks"]==0,result)
                    snap("10-命中-"+slug+"-"+wid if wid=="fa18_m61" else "10-命中-"+wid)
                    sound=ev("""key=>{const a=m.getAirAudioTelemetry();return {
                      impact:a.recentEvents.find(e=>e.key===key&&e.played),whistle:a.whistleStartedCount,
                      events:a.recentEvents.map(e=>e.key)}}""",impact)
                    check(wid+" 推进、发射、命中声音",fire_audio and fire_audio["played"] and sound.get("impact") and engine["playing"] and
                          (fire!="BA_DropBomb" or sound["whistle"]>before["whistle"]),dict(engine=engine,fire=fire_audio,sound=sound))
                    final=finish()
                    ev("m.setCameraView(1650,85,950,0)")
                    stats=ev("h.getCombatStats().killsBySource")
                    check(wid+" 完成打击且无待结算弹体",not final["inFlight"] and not final["activeStrike"],stats)

        def performance(slug, guided=False):
            boot()

            def sample(name):
                data=ev("""async()=>{
                  const ts=[],start=s()?.flightState;
                  for(let j=0;j<181;j++)ts.push(await new Promise(requestAnimationFrame));
                  const dt=ts.slice(1).map((v,j)=>+(v-ts[j]).toFixed(2));
                  const sorted=[...dt].sort((a,b)=>a-b);
                  return {median:sorted[89],p95:sorted[170],max:sorted.at(-1),dt,start,end:s()?.flightState,
                    fog:m.getFogStats().passActive,draws:m.getVfxStats().pools.ordnance};
                }""")
                check(name, data["fog"] and len(data["dt"])==180,data)

            sample("基线")
            if guided: deploy("US_RQ4B")
            uid=deploy(slug)
            sample("首次出动")
            select(1)
            if guided:
                for x in (470,690,910,1130):
                    mouse.click(x,450)
                press("Enter")
            else:
                drag(403,1197)
            page.wait_for_function("s()?.activeStrike")
            sample("下令与入航")
            ev("()=>{for(let j=0;j<800&&!s().inFlight.length;j++)step(1,.05,false)}")
            sample("连续离架")
            ev("()=>{for(let j=0;j<800&&!s().events.some(e=>e.type==='impact');j++)step(1,.05,false)}")
            sample("连续弹着")
            finish()
            press("t")
            ev("step(1200)")
            check("撤离释放",ev("id=>!s(id)",uid))
            sample("撤离恢复")

        cases=build(SimpleNamespace(
            out=out, page=page, ev=ev, press=press, mouse=mouse, boot=boot, deploy=deploy, select=select,
            drag=drag, pad=pad, snap=snap, check=check, check_banner=check_banner, layout=layout, finish=finish, combat=combat, performance=performance))
        try:
            for scene in scenes or cases:
                print("实机",scene,flush=True)
                cases[scene]()
                check(scene+" 无运行错误", not report["errors"] and ev("m.getRuntimeFrameErrors().count===0"),report["errors"][:])
            if package_audio:
                required = ev("""async()=>{
                  const { AIR_EVENT_AUDIO_CATALOG: sounds } = await import('/src/程序化地图/载具空间音效.mjs');
                  return [sounds.SFX_AIR_PLANEGUN_20mm_M61_US, sounds.SFX_Explosion_Cruise_Ballistic_Small];
                }""")
                check("仓内音频实际请求与清单一致",set(required).issubset(loaded) and not missing,
                      dict(loaded=sorted(loaded),missing=sorted(missing)))
            report["passed"]=True
        except Exception as exc:
            report["errors"].append(str(exc)[:2000])
            try:
                print(ev("logAir()"),flush=True)
                page.screenshot(path=out/"未通过.png",timeout=5000)
            except Exception:
                pass
            raise
        finally:
            (out/"验收.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf8")
            browser.close()
