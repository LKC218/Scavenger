"""第四批实机。正式战场的公开句柄、键鼠与虚拟标准手柄，按仿真帧采集证据。"""
import argparse
import subprocess
from pathlib import Path

import imageio_ffmpeg
from 战术支援实机环境 import run_scenarios
from 验证战术支援图鉴实机 import CASES

NIGHT, PLUS, FALCON, VIPER = CASES
SOUNDS = {
    "av8b_hydra70":("SFX_GENERIC_ROCKETPOD_Small","SFX_Expl_ROCKETPOD_62-77"),
    "av8b_gau12":("SFX_AIR_AAG_25mm_GAU12_US","SFX_Explosion_20-30mm_SupFAST_HE"),
    "av8b_agm65h":("SFX_GENERIC_ATGM_Missile_US","SFX_Expl_MISSILE_AA-A2A-A2G_Medium"),
    "f16c_mk82se":("BA_DropBomb","SFX_Explosion_Cruise_Ballistic_Small"),
    "f16v_gbu54":("BA_DropBomb","SFX_Explosion_Cruise_Ballistic_Small"),
    "f16_m61":("SFX_AIR_PLANEGUN_20mm_M61_US","SFX_Explosion_20-30mm_SupFAST_HE"),
}
FLIGHTS = [(NIGHT,[1,2],False),(PLUS,[1],True),(FALCON,[1,2],False),(VIPER,[1],True)]


def build_cases(ctx):
    out,page,ev,press,mouse = ctx.out,ctx.page,ctx.ev,ctx.press,ctx.mouse
    boot,deploy,select,drag,pad = ctx.boot,ctx.deploy,ctx.select,ctx.drag,ctx.pad
    snap,check,check_banner,finish = ctx.snap,ctx.check,ctx.check_banner,ctx.finish

    def line():
        boot()
        uid=deploy(FALCON,"panel")
        select(1)
        drag(500,1100,hold=True)
        before=ev("logAir()")
        preview=before["preview"]
        check("拖线预览与未扣弹",preview and len(preview["points"])>=3 and before["weapons"][0][1:]==[12,0,12],before)
        check_banner("减速航弹")
        snap("01-F16C-布弹预览")
        press("Escape")
        mouse.up()
        check("Esc 拖线取消不迟发", ev("!s().activeStrike && s().weapons[0].availableAmmo===12 && !active()"),ev("logAir()"))
        select(1)
        drag(500,1100)
        page.wait_for_function("s()?.activeStrike",timeout=2600)
        n=len(preview["points"])
        check("确认后预留等于预览",ev("s().weapons[0].plannedCount")==n,ev("logAir()"))
        page.locator(".scv-unit-card:not(.active)").first.click()
        check("切换地面单位保持任务",ev("id=>!s() && s(id)?.activeStrike",uid))
        page.locator(f".scv-unit-card:is([data-unit-id='{uid}'],[data-primary-unit-id='{uid}'])").first.click()
        page.wait_for_function("s()?.activeStrike")
        snap("02-F16C-执行航线")
        result=finish()
        drops=[e for e in result["events"] if e["type"]=="bomb_dropped"]
        hits=[e for e in result["events"] if e["type"]=="impact"]
        visible=sum(p["visible"] for p in result["mounts"])
        check("离架、挂架、余弹和触地对账",len(drops)==n==len(hits) and visible==12-n==result["weapons"][0]["ammo"],
              dict(drops=drops,hits=hits,visible=visible))
        select(2)
        mouse.click(800,450)
        page.wait_for_function("s()?.activeStrike",timeout=2600)
        press("x")
        ev("step(300)")
        check("X 取消机炮无迟发",ev("s().weapons[1].ammo===51 && !s().activeStrike"),ev("logAir()"))
        for width,aspect in [(960,"16:9"),(1280,"21:9")]:
            page.set_viewport_size(dict(width=width,height=540))
            ev("a=>m.setAspectProfile(a)",aspect)
            page.wait_for_function("w=>m.getCameraState().w===w",arg=width)
            page.wait_for_timeout(360)
            layout=ev("""()=>{
              const cards=[...document.querySelectorAll('.ui-cmd-wep-card[data-airlab-weapon-id]')].filter(c=>c.offsetWidth);
              return {res:m.getRenderBaseline().activeResolution,cards:cards.map(c=>{
                const b=c.getBoundingClientRect();
                return {inside:b.x>=0&&b.right<=innerWidth+.5&&b.y>=0&&b.bottom<=innerHeight+.5,
                  label:c.innerText,clipped:[...c.querySelectorAll('.c-txt')].some(k=>k.scrollWidth>k.clientWidth+1)};
              })};
            }""")
            check(aspect+" 双武器卡与内部分辨率",layout["res"]==[width,540] and len(layout["cards"])==2
                  and all(c["inside"] and not c["clipped"] for c in layout["cards"]),layout)
            select(1)
            check_banner(aspect)
            snap("03-画幅-"+str(width))
            press("Escape")

    def guided():
        boot()
        # 甲、丙共用一个观察区，乙点由独立无人机照亮，进入航线后调离。
        deploy("US_RQ4B",x=1650,z=820)
        observer=deploy("US_RQ7",x=1650,z=-910)
        deploy(VIPER,"b")
        ev("m.setCameraView(1650,85,1600,0)")
        select(1)
        for x,z in [(1330,85),(1650,-910),(1950,85)]:
            ev("([x,z])=>m.setCameraView(x,z,1600,0)",[x,z])
            page.wait_for_function("([x,z])=>m.queryFogAt(x,z).visible",arg=[x,z])
            mouse.click(800,450)
        ev("m.setCameraView(1650,-350,3000,0)")
        page.wait_for_timeout(330)
        preview=ev("ui().bombPreview")
        check("三点顺序、编号和自动分趟",len(preview["points"])==3 and preview["passes"]==3,preview)
        check_banner("制导航弹")
        snap("04-F16V-多点")
        press("Enter")
        page.wait_for_function("s()?.activeStrike")
        check("三点均预留",ev("s().weapons[0].plannedCount===3 && s().strikeQueueLength===2"),ev("logAir()"))
        result=ev("id=>m.issueVehicleMove(id,3350,-2140)",observer)
        assert result.get("ok"),result
        ev("step(64,.05)")
        snap("05-F16V-视野交接")
        data=finish()
        events=data["events"]
        check("友机转场后仅跳过乙点", [e["targetIndex"] for e in events if e["type"]=="bomb_lock_lost"]==[1]
              and [e["dropIndex"] for e in events if e["type"]=="bomb_dropped"]==[0,2]
              and len([e for e in events if e["type"]=="impact"])==2 and data["weapons"][0]["ammo"]==6
              and data["weapons"][0]["visiblePylonCount"]==6,events)
        snap("06-F16V-两枚已投")
        ev("m.setCameraView(1650,85,1300,0)")
        select(1)
        for x in (600,800,955):
            mouse.click(x,450)
        press("Space")
        check("空格提前提交不打开轮盘",ev("!i.getState().wheelOpen && s().weapons[0].plannedCount===3"),ev("logAir()"))
        press("x")
        select(1)
        for x in (575,665,760,845,950,1050):
            mouse.click(x,455)
        check("余弹上限自动提交",ev("s().weapons[0].plannedCount===6 && !active()"),ev("logAir()"))
        press("x")
        ev("m.setCameraView(-3000,1800,1000,0)")
        select(1)
        mouse.click(800,450)
        check("灰雾点不计入草案",ev("!s().activeStrike && !!active() && !ui().bombPreview?.points.length"),ev("logAir()"))
        press("Escape")

    def lock():
        boot()
        scout=deploy("US_RQ7",x=3350,z=-1800)
        deploy(PLUS)
        ev("m.setCameraView(-3000,2000,1500,0)")
        select(1)
        mouse.click(800,450)
        check("小牛禁止灰雾锁定",ev("!s().activeStrike && !!active() && s().weapons[0].ammo===4"),ev("logAir()"))
        ev("m.setCameraView(3350,-1800,1500,0)")
        page.wait_for_function("m.queryFogAt(3350,-1800).visible")
        mouse.click(800,450)
        page.wait_for_function("s()?.activeStrike")
        ev("id=>m.issueVehicleMove(id,3200,1600)",scout)
        abandoned=finish()
        check("小牛入航失锁宽限后不扣弹",abandoned["weapons"][0]["ammo"]==4 and
              any(e["type"]=="missile_lock_lost" for e in abandoned["events"]),abandoned["events"])
        ev("m.setCameraView(1650,85,1500,0)")
        ev("id=>m.issueVehicleMove(id,1650,85)",scout)
        ev("step(490)")
        page.wait_for_function("m.queryFogAt(1650,85).visible")
        select(1)
        page.keyboard.down("Shift")
        for x in (720,785,865,940):
            mouse.click(x,450)
        page.keyboard.up("Shift")
        dat=ev("logAir()")
        check("Shift 连点预留四枚",dat["weapons"][0][2:]==[4,0],dat)
        snap("07-AV8BPlus-协同打击")
        if ev("!!active()"):
            press("Escape")
        end=finish()
        check("四枚分次离架后保留吊舱和机炮",end["weapons"][0]["ammo"]==0 and end["weapons"][1]["ammo"]==25
              and sum(p["visible"] for p in end["mounts"])==1 and end["flightState"]!="rtb",end["events"])


    def control():
        boot()
        deploy(NIGHT)
        mouse.move(800,430)
        press("Space")
        slots=page.locator("#scv-wheel-host .ui-wheel-slot")
        slots.first.wait_for(state="visible")
        names=slots.all_text_contents()
        check("轮盘主副武器", len(names)==8 and "Hydra" in names[0] and "GAU" in names[5],names)
        snap("08-AV8B-轮盘")
        slots.nth(5).click()
        check("轮盘实际选择副武器",ev("active()==='av8b_gau12'"),ev("logAir()"))
        press("Escape")
        pad(7)
        pad()
        pad(7)
        pad(7,3)
        pad()
        hint=page.locator("#hud-gp-context-bar").inner_text()
        check("手柄主武器预览",ev("active()==='av8b_hydra70'"),hint)
        pad(7)
        ev("m.setCameraView(1840,85,1600,0)")
        pad(7)
        pad()
        check("手柄拖线确认",ev("s().weapons[0].plannedCount===14 && !active()"),ev("logAir()"))
        pad(7)
        pad(7,1)
        pad()
        check("手柄选择机炮不打断航线",ev("active()==='av8b_gau12' && s().activeStrike"),ev("logAir()"))
        pad(1)
        pad()
        check("手柄取消预览保留已提交齐射",ev("!active() && s().weapons[0].plannedCount===14"),ev("logAir()"))
        ev("pad.connected=false")
        mouse.move(760,440,steps=9)
        page.wait_for_function("document.body.dataset.inputMode!=='gamepad'")
        d=finish()
        launches=[e for e in d["events"] if e["type"]=="rocket_fired"]
        check("14 发交替离架，吊舱保留",len(launches)==14 and d["weapons"][0]["ammo"]==56 and
              d["weapons"][1]["ammo"]==25 and sum(p["visible"] for p in d["mounts"])==10
              and abs(launches[0]["targetPos"]["x"]-launches[-1]["targetPos"]["x"])>135,launches)
        boot()
        deploy("US_RQ7")
        deploy(VIPER)
        pad(7)
        pad()
        pad(7)
        pad(7,3)
        pad()
        pad(7)
        pad()
        ev("m.setCameraView(1850,85,1600,0)")
        pad(7)
        pad()
        check("手柄重复点选不提前提交",ev("ui().bombPreview?.points.length===2 && !s().activeStrike"),ev("logAir()"))
        snap("09-F16V-手柄")
        pad(3)
        pad()
        check("手柄三角提前确认",ev("s().weapons[0].plannedCount===2 && !active()"),ev("logAir()"))

    def film():
        boot(combat=True)
        deploy("US_RQ4B")
        deploy(FALCON)
        ev("m.setCameraView(1030,300,1120,0)")
        page.wait_for_timeout(1600)
        select(1)
        drag(332,1268,hold=True)
        points=ev("ui().bombPreview.points")
        snap("11-减速航弹-落点")
        mouse.up()
        page.wait_for_function("s()?.activeStrike")
        mouse.move(24,412)
        # 在有实时照射的跑道上沿预定走廊布置密集目标，画面来自实际仿真。
        info=ev("""async points=>{
          m.setManualLoop(true);
          window.h=__SCV_HORDE__;
          for(let k=0;k<1200&&!s().inFlight.length;k++)step(1,.03,false);
          const first=points[0];
          const wave=await h.spawnPreset({preset:'airbase_default',count:180,focusCenter:{x:first.x,z:first.z,radiusM:28}});
          let count=wave.aliveCount;
          for(const {x,z} of points.slice(1)){
            const added=await h.spawnPatchAt({x,z,radiusM:50,count:180});
            count+=added.spawned||0;
          }
          step(1,.04);
          return {start:s().inFlight.length,alive:count,craters:h.getCraterStats()};
        }""",points)
        check("录像场景就绪",info["start"]==1 and info["alive"]>0,info)
        frames=out/"录制"
        frames.mkdir(exist_ok=True)
        trace=[]
        # 先用全景交代离架与余量，再移到第一处路面，沿实际落弹顺序跟拍。
        for j in range(96):
            if j>=19:
                t=min(1,(j-19)/18)
                ease=t*t*(3-2*t)
                follow=min(1,max(0,(j-50)/30))
                x=1030+ease*(points[0]["x"]-1030+(points[-1]["x"]-points[0]["x"])*follow)
                ev("args=>m.setCameraView(...args)",[x,points[0]["z"],1120-795*ease,0])
            item=ev("""dt=>{
              step(3,dt);
              const a=s();
              return {ammo:a.weapons[0].ammo,air:a.inFlight.length,
                hudAmmo:Number(document.querySelector('[data-airlab-weapon-id=f16c_mk82se].ui-cmd-wep-card .c-charge')?.textContent),
                hits:a.events.filter(e=>e.type==='impact').length,kills:h.getCombatStats().killsBySource.fixed_wing,
                blast:m.getVfxStats().pools.blastShell,
                leaks:h.inspectRenderedInstances().leakCount,craters:h.getCraterStats().activeCraters};
            }""",.06 if j<36 else .035)
            trace.append(item)
            page.screenshot(path=frames/f"{j:03}.jpg",type="jpeg",quality=92)
            if j==6 or (j>0 and item["hits"]!=trace[-2]["hits"]):
                snap("12-连续投放-"+str(item["hits"]))
        ev("m.setManualLoop(false)")
        check("逐帧核对指令盘余弹",all(t["ammo"]==t["hudAmmo"] for t in trace),
              [(i,t) for i,t in enumerate(trace) if t["ammo"]!=t["hudAmmo"]][:4])
        check("连续投放、分段触地、弹坑与视野",trace[-1]["hits"]==len(points) and trace[-1]["kills"]>0 and
              trace[-1]["craters"]>=len(points) and any(t["blast"] for t in trace) and
              not any(t["leaks"] for t in trace),trace)
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),"-y","-loglevel","error","-framerate","12",
                        "-i",str(frames/"%03d.jpg"),"-filter_complex",
                        "scale=704:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
                        "-loop","0",str(out/"走廊投弹.gif")],check=True)

    return {"line":line, "guided":guided, "lock":lock, "control":control, "film":film,
            "combat":lambda:ctx.combat(FLIGHTS,SOUNDS), "performance":lambda:ctx.performance(FALCON)}


def run(out, scenes, package_audio=False):
    run_scenarios(out, scenes, package_audio, CASES, build_cases)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir",type=Path,required=True)
    parser.add_argument("--scenes",nargs="+",choices=["line","guided","lock","control","combat","film","performance"])
    parser.add_argument("--package-audio",action="store_true",help="仅用仓内运行包音频执行战场伤害与声音验证")
    args=parser.parse_args()
    if args.package_audio and args.scenes is not None and args.scenes!=["combat"]:
        parser.error("--package-audio 只适用于 combat 场景")
    run(args.out_dir,["combat"] if args.package_audio else args.scenes,args.package_audio)
