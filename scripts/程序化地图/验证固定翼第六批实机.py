"""第六批。在正式 9km 战场验证长线布弹、内舱精投、三武器切换和实弹反馈。"""
import argparse
import subprocess
from pathlib import Path

import imageio_ffmpeg
from 战术支援实机环境 import run_scenarios
from 验证战术支援图鉴实机 import SIXTH_CASES

BUFF, SPIRIT, HAWK, EAGLE = SIXTH_CASES
FLIGHTS = [(BUFF,[1,2],False),(SPIRIT,[1],True),(HAWK,[1],True),(EAGLE,[1,2,3],True)]
LIGHT = ("BA_DropBomb","SFX_Explosion_Cruise_Ballistic_Small")
HEAVY = ("BA_DropBomb","SFX_Explosion_Cruise_Ballistic_Big")
SOUNDS = {
    "b52h_mk82": LIGHT, "b52h_mk84": HEAVY, "b2_gbu56": HEAVY, "f117_gbu56": HEAVY,
    "f15ex_gbu54": LIGHT, "f15ex_gbu56": HEAVY,
    "f15ex_m61": ("SFX_AIR_PLANEGUN_20mm_M61_US","SFX_Explosion_20-30mm_SupFAST_HE"),
}


def build_cases(ctx):
    out,page,ev,press,mouse = ctx.out,ctx.page,ctx.ev,ctx.press,ctx.mouse
    boot,deploy,select,drag,pad = ctx.boot,ctx.deploy,ctx.select,ctx.drag,ctx.pad
    snap,check,finish = ctx.snap,ctx.check,ctx.finish

    def line():
        boot()
        deploy(BUFF, "panel")
        ctx.layout(BUFF, 2)
        ev("m.setCameraView(1650,85,2100,0)")
        select(1)
        drag(360,1240,hold=True)
        points=ev("ui().bombPreview.points")
        check("内舱拖线先预览",len(points)>=5 and ev("s().weapons[0].ammo===45"),points)
        snap("01-长线布弹")
        mouse.up()
        page.wait_for_function("s()?.activeStrike")
        select(2)
        page.keyboard.down("Shift")
        drag(1000,600,510,hold=True)
        second=ev("ui().bombPreview.points")
        mouse.up()
        page.keyboard.up("Shift")
        check("反向重弹独立预留",len(second)>1 and ev("s().weapons.map(w=>w.plannedCount)")==[len(points),len(second)],ev("logAir()"))
        data=finish()
        n=len(points)+len(second)
        drops=[e for e in data["events"] if e["type"]=="bomb_dropped"]
        check("两条走廊分别扣除挂点和库存",data["counts"]["fired"]==data["counts"]["impacts"]==n and
              [e["pylonIndex"] for e in drops]==list(range(len(points)))+list(range(45,45+len(second))) and
              [w["ammo"] for w in data["weapons"]]==[45-len(points),18-len(second)] and
              sum(p["visible"] for p in data["mounts"])==63-n, data["counts"])
        press("F8")
        page.locator("[data-tab-id=vehicle-air]").first.click()
        page.locator("[data-action-id=tactical-US_F15EX]").scroll_into_view_if_needed()
        page.wait_for_timeout(450)
        snap("02-架次统计")
        press("F8")

    def full():
        boot()
        uid=deploy(BUFF,"b")
        ev("m.setCameraView(75,350,9000,0)")
        page.wait_for_function("m.getCameraState().span===9000")
        select(1)
        drag(116,1484,hold=True)
        preview=ev("ui().bombPreview")
        check("全图 45 枚预览",len(preview["points"])==45,preview)
        mouse.up()
        page.wait_for_function("s()?.activeStrike")
        select(2)
        page.keyboard.down("Shift")
        drag(1064,536,535,hold=True)
        preview=ev("ui().bombPreview")
        check("反向追加 18 枚",len(preview["points"])==18,preview)
        mouse.up()
        page.keyboard.up("Shift")
        check("两弹种均无可分配余量",ev("s().weapons.map(w=>w.availableAmmo)")==[0,0],ev("logAir()"))
        snap("07-全图两线")
        result=ev("""id=>{
            m.setManualLoop(true);
            let state=s(id), outside=0;
            const logged=new Set();
            for(let j=0;j<4000 && state && state.counts.impacts<63;j++){
                step(1,.08,false);
                state=s(id);
                if(!state)break;
                for(const e of state.events.slice(-3)){
                    if(e.type!=='bomb_dropped'||logged.has(e.dropIndex))continue;
                    logged.add(e.dropIndex);
                    const p=e.origin;
                    if(p.x < -4425 || p.x > 4575 || p.z < -4150 || p.z > 4850)outside++;
                }
            }
            step(1,.02);
            const summary={outside,indices:[...logged],counts:state?.counts,
                mounts:state?.mounts.filter(p=>p.visible).length,history:state?.events.length};
            m.setManualLoop(false);
            return summary;
        }""",uid)
        check("实战机体全载离架与完整架次计数",result.get("counts",{}).get("impacts")==63 and
              result["counts"]["fired"]==63 and result["indices"]==list(range(63)) and result["outside"]==0 and
              result["history"]==96 and result["mounts"]==0,result)

    def guided():
        boot()
        deploy("US_RQ4B")
        deploy(SPIRIT,"b")
        ctx.layout(SPIRIT)
        ev("m.setCameraView(1650,85,1900,0)")
        select(1)
        for x in range(200,1401,80):
            mouse.click(x,450)
        check("十六点全预留并自动提交",ev("s().weapons[0].plannedCount===16 && !active()"),ev("logAir()"))
        snap("03-十六点精投")
        data=finish()
        check("十六枚离架及弹着，内舱清空",data["counts"]["impacts"]==16 and
              not any(p["visible"] for p in data["mounts"]),data["counts"])
        boot()
        deploy("US_RQ4B",x=1650,z=820)
        observer=deploy("US_RQ170",x=1650,z=-2410)
        deploy(HAWK,"panel")
        ctx.layout(HAWK)
        select(1)
        for x,z in [(1140,85),(1650,-2410)]:
            ev("([x,z])=>m.setCameraView(x,z,1600,0)",[x,z])
            page.wait_for_function("([x,z])=>m.queryFogAt(x,z).visible",arg=[x,z])
            mouse.click(800,450)
        check("双弹自动提交",ev("s().weapons[0].plannedCount===2 && !active()"),ev("logAir()"))
        check("观察机离开第二点",ev("id=>m.issueVehicleMove(id,3800,-3800)",observer)["ok"])
        data=finish()
        check("第二点失锁且保留右舱",data["counts"]["lost"]==data["counts"]["impacts"]==1 and
              [e["targetIndex"] for e in data["events"] if e["type"]=="bomb_lock_lost"]==[1] and
              [p["index"] for p in data["mounts"] if p["visible"]]==[1],data["events"])
        ev("m.setCameraView(1650,85,1600,0)")
        select(1)
        mouse.click(800,450)
        check("保留弹重新分配后弹着",finish()["counts"]["impacts"]==2)

    def control():
        boot()
        deploy("US_RQ4B")
        deploy(EAGLE,"panel")
        ctx.layout(EAGLE,3)
        mouse.move(800,430)
        press("Space")
        slots=page.locator("#scv-wheel-host .ui-wheel-slot")
        slots.first.wait_for(state="visible")
        names=slots.all_text_contents()
        check("八槽轮盘包含三种武器",len(names)==8 and "GBU-54" in names[0] and "GBU-56" in names[5] and "M61" in names[4],names)
        snap("04-三武器轮盘")
        slots.nth(4).click()
        check("轮盘选炮",ev("active()==='f15ex_m61'"),ev("logAir()"))
        press("Escape")
        pad(7)
        pad()
        pad(7)
        pad(7,2)
        pad()
        check("手柄扳机加西键选炮",ev("active()==='f15ex_m61'"),ev("logAir()"))
        snap("05-手柄选炮")
        pad(1)
        pad()
        ev("pad.connected=false")
        mouse.move(740,420,steps=10)
        page.wait_for_function("document.body.dataset.inputMode!=='gamepad'")
        press("x")
        ev("m.setCameraView(1650,85,1600,0)")
        select(1)
        mouse.click(615,450)
        press("Enter")
        select(2)
        page.keyboard.down("Shift")
        mouse.click(1000,450)
        press("Enter")
        page.keyboard.up("Shift")
        check("两种精投弹独立排队",ev("s().weapons.map(w=>w.plannedCount)")==[1,1,0],ev("logAir()"))
        snap("06-轻重精投")
        data=finish()
        check("轻重弹各投一枚，机炮和吊舱保留",[w["ammo"] for w in data["weapons"]]==[8,1,94] and
              [p["index"] for p in data["mounts"] if not p["visible"]]==[0,9],data["counts"])
        select(3)
        drag()
        data=finish()
        check("机炮只消耗自身脉冲", [w["ammo"] for w in data["weapons"][:2]]==[8,1] and
              data["counts"]["byWeapon"]["f15ex_m61"]["impacts"]==94-data["weapons"][2]["ammo"]>0,data["counts"])

    def film():
        boot(combat=True)
        deploy("US_RQ4B")
        deploy(BUFF)
        ev("m.setCameraView(1650,85,1450,0)")
        select(2)
        drag(370,1230)
        page.wait_for_function("s()?.activeStrike")
        mouse.move(35,450)
        start=ev("""async()=>{
          const {projectAirAnchorToGroundFocus}=await import('/src/交互系统/镜头控制.mjs');
          window.trackPoint=projectAirAnchorToGroundFocus;
          m.setManualLoop(true);
          window.h=__SCV_HORDE__;
          for(let j=0;j<2000&&!s().inFlight.length;j++)step(1,.025,false);
          const first=s().inFlight[0];
          window.target={x:first.targetX,z:first.targetZ};
          const drops=[target,...s().predictedPath.dropPoints];
          const wave=await h.spawnPreset({preset:'airbase_default',count:300,
            focusCenter:{x:target.x,z:target.z,radiusM:32}});
          for(const p of drops.slice(1))await h.spawnPatchAt({x:p.x,z:p.z,radiusM:30,count:140});
          return {first,drops};
        }""")
        check("翼下重弹跟拍就绪",len(start["drops"])>=3 and start["first"]["weaponId"]=="b52h_mk84",start)
        trace=[]
        frames=out/"重弹跟拍帧"
        frames.mkdir(exist_ok=True)
        count=len(start["drops"])
        end=11+count
        for j in range(105):
            item=ev("""async ([j,count,end])=>{
              const a=s(),[x,y,z]=a.position;
              const focus=trackPoint({x,y,z,role:'fixed_wing'},0);
              const t=Math.max(0,Math.min(1,(j-18)/25)),blend=t*t*(3-2*t);
              const follow=Math.max(0,Math.min(1,(j*end/105-9.1)/(count-1)));
              const dest=target.x+175*(count-1)*follow;
              await m.setCameraView(focus.x+35+(dest-focus.x-35)*blend,
                    focus.z+(target.z-focus.z)*blend,225+265*blend+560*4*blend*(1-blend),0);
              step(4,end/420);
              const b=s();
              return {ammo:b.weapons[1].ammo,shots:b.counts.fired,
                hud:Number(document.querySelector('[data-airlab-weapon-id=b52h_mk84].ui-cmd-wep-card .c-charge')?.textContent),
                hits:b.counts.impacts,kills:h.getCombatStats().killsBySource.fixed_wing,
                blast:m.getVfxStats().pools.blastShell,leaks:h.inspectRenderedInstances().leakCount};
            }""",[j,count,end])
            trace.append(item)
            page.screenshot(path=frames/f"{j:03}.jpg",type="jpeg",quality=92)
            if j in (5,15,59,62,68,74,81,88):
                snap("重弹跟拍-"+str(j))
        ev("m.setManualLoop(false)")
        check("指令盘与每帧库存一致",all(t["hud"]==t["ammo"]==18-t["shots"] for t in trace),trace)
        check("实弹弹着、击杀及迷雾隔离",trace[-1]["hits"]==count and trace[-1]["kills"]>0 and
              any(t["blast"] for t in trace) and not any(t["leaks"] for t in trace),trace[-1])
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),"-n","-loglevel","error","-framerate","15",
                        "-i",str(frames/"%03d.jpg"),"-filter_complex",
                        "scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=192[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
                        "-loop","0",str(out/"B52H翼下重弹.gif")],check=True)

    return {"line":line, "full":full, "guided":guided, "control":control, "combat":lambda:ctx.combat(FLIGHTS,SOUNDS),
            "film":film, "performance":lambda:ctx.performance(SPIRIT,True)}


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir",type=Path,required=True)
    parser.add_argument("--scenes",nargs="+",choices=["line","full","guided","control","combat","film","performance"])
    parser.add_argument("--package-audio",action="store_true")
    args=parser.parse_args()
    if args.package_audio and args.scenes not in (None,["combat"]):
        parser.error("--package-audio 只适用于 combat 场景")
    run_scenarios(args.out_dir,["combat"] if args.package_audio else args.scenes,
                  args.package_audio,SIXTH_CASES,build_cases)

