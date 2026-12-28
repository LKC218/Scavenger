"""第五批实机。沿用共用战场、公开句柄和实弹采样，覆盖双弹舱任务与失锁。"""
import argparse
import subprocess
from pathlib import Path

import imageio_ffmpeg
from 战术支援实机环境 import run_scenarios
from 验证战术支援图鉴实机 import FIFTH_CASES

C, D, A, B = FIFTH_CASES
FLIGHTS = [(C,[1,2],False),(D,[1,2],True),(A,[1,2],True),(B,[1,2],True)]
LIGHT = ("BA_DropBomb","SFX_Explosion_Cruise_Ballistic_Small")
HEAVY = ("BA_DropBomb","SFX_Explosion_Cruise_Ballistic_Big")
SOUNDS = {
    "fa18c_zuni127": ("SFX_GENERIC_ROCKETPOD_Medium","SFX_Expl_ROCKET_MISSILE-AT_80-105"),
    "fa18_m61": ("SFX_AIR_PLANEGUN_20mm_M61_US","SFX_Explosion_20-30mm_SupFAST_HE"),
    "fa18d_gbu55": HEAVY, "f35a_gbu53": LIGHT, "f35b_gbu53": LIGHT, "f35b_gbu55": HEAVY,
    "f35a_gau22": ("SFX_AIR_AAG_25mm_GAU12_US","SFX_Explosion_20-30mm_SupFAST_HE"),
}


def build_cases(ctx):
    out,page,ev,press,mouse = ctx.out,ctx.page,ctx.ev,ctx.press,ctx.mouse
    boot,deploy,select,drag,pad = ctx.boot,ctx.deploy,ctx.select,ctx.drag,ctx.pad
    snap,check,finish = ctx.snap,ctx.check,ctx.finish

    def aim(x,z):
        ev("([x,z])=>m.setCameraView(x,z,1600,0)",[x,z])
        page.wait_for_function("([x,z])=>m.queryFogAt(x,z).visible",arg=[x,z])
        mouse.click(800,450)

    def withdraw_observer(observer):
        # 飞机、侦察机和地形都影响可见性。用实际落点确认灰雾先于投放窗口出现。
        result=ev("id=>m.issueVehicleMove(id,3800,-3800)",observer)
        assert result.get("ok"),result
        lock=ev("""()=>{
          const path=s().predictedPath;
          const plan=[path,...path.queuedStrikes].find(t=>t.dropIndexOffset<=1 &&
            t.dropIndexOffset+t.dropPoints.length>1);
          const pt=plan.dropPoints[1-plan.dropIndexOffset];
          for(let j=0;j<500;j++){
            step(1,.05,false);
            if(!m.queryFogAt(pt.x,pt.z).visible)break;
          }
          step(6,.05);
          return {pt,lit:m.queryFogAt(pt.x,pt.z).visible,markers:ui().selectedStrikeMarkers};
        }""")
        check("第二点在投放前实际转入灰雾",not lock["lit"] and
              any(p["number"]==2 and p["lost"] for p in lock["markers"]),lock)

    def mixed():
        boot()
        deploy("US_RQ4B",x=1650,z=820)
        observer=deploy("US_RQ170",x=1650,z=-2410)
        deploy(B,"b")
        select(1)
        aim(1140,85)
        press("Enter")
        select(2)
        page.keyboard.down("Shift")
        aim(1650,-2410)
        page.keyboard.up("Shift")
        check("单枚重弹自动提交，不占用轻弹",ev("s().weapons.map(w=>w.plannedCount)")==[1,1],ev("logAir()"))
        select(1)
        page.keyboard.down("Shift")
        aim(1790,85)
        aim(2180,85)
        page.keyboard.up("Shift")
        press("Escape")
        ev("m.setCameraView(1650,-1100,4850,0)")
        page.wait_for_timeout(300)
        markers=ev("ui().selectedStrikeMarkers")
        check("弹种、四点编号、库存与预留",ev("s().weapons.map(w=>[w.ammo,w.availableAmmo])")==[[3,0],[1,0]] and
              [(p["number"],p["modelLabel"]) for p in markers]==list(enumerate(["GBU-53","GBU-55","GBU-53","GBU-53"],1)),markers)
        snap("01-F35B-轻重混装")
        withdraw_observer(observer)
        snap("02-F35B-失锁复核")
        data=finish()
        events=data["events"]
        check("仅第2点失锁，三枚轻弹实际命中，保留右舱重弹",
              [e["targetIndex"] for e in events if e["type"]=="bomb_lock_lost"]==[1] and
              [e["dropIndex"] for e in events if e["type"]=="bomb_dropped"]==[0,2,3] and
              [e["weaponId"] for e in events if e["type"]=="impact"]==["f35b_gbu53"]*3 and
              [[w["ammo"],w["availableAmmo"]] for w in data["weapons"]]==[[0,0],[1,1]] and
              [p["index"] for p in data["mounts"] if p["internal"] and p["visible"]]==[3],events)
        snap("03-F35B-重弹保留")
        select(2)
        aim(1650,85)
        data=finish()
        check("保留弹二次指派后实际命中",data["weapons"][1]["ammo"]==0 and
              any(e["type"]=="impact" and e["weaponId"]=="f35b_gbu55" for e in data["events"]),
              data["events"][-2:])

    def layout(slug):
        ctx.layout(slug, 2 if slug==B else 1)

    def control():
        boot()
        deploy("US_RQ4B")
        deploy(B,"panel")
        layout(B)
        mouse.move(800,430)
        press("Space")
        slots=page.locator("#scv-wheel-host .ui-wheel-slot")
        slots.first.wait_for(state="visible")
        names=slots.all_text_contents()
        check("轮盘明确区分两种航弹",len(names)==8 and "GBU-53" in names[0] and "GBU-55" in names[5],names)
        snap("04-F35B-轮盘")
        slots.nth(5).click()
        check("轮盘选择重弹",ev("active()==='f35b_gbu55'"),ev("logAir()"))
        press("Escape")
        pad(7)
        pad()
        pad(7)
        pad(7,3)
        pad()
        pad(7)
        pad()
        check("手柄扳机选轻弹落点",ev("active()==='f35b_gbu53' && ui().bombPreview?.points.length===1"),ev("logAir()"))
        pad(3)
        pad()
        check("手柄确认第一枚",ev("s().weapons[0].plannedCount===1 && !active()"),ev("logAir()"))
        ev("m.setCameraView(1950,85,1280,0)")
        pad(7)
        pad(7,1)
        pad()
        check("右动作键选择重弹",ev("active()==='f35b_gbu55'"),ev("logAir()"))
        pad(6,7)
        pad()
        check("左扳机按弹种追加",ev("s().weapons.map(w=>w.plannedCount)")==[1,1],ev("logAir()"))
        snap("05-F35B-手柄")
        pad(1)
        pad()
        ev("pad.connected=false")
        mouse.move(741,422,steps=10)
        page.wait_for_function("document.body.dataset.inputMode!=='gamepad'")
        press("x")
        check("X 撤回预留，无迟发",ev("step(220); !s().activeStrike && s().weapons.every(w=>!w.plannedCount&&w.ammo===w.maxAmmo)"),ev("logAir()"))

    def hornet():
        boot()
        deploy(C,"panel")
        layout(C)
        ev("m.setCameraView(1650,85,1250,0)")
        select(1)
        drag(590,1010,hold=True)
        snap("06-大黄蜂-火箭覆盖")
        mouse.up()
        page.wait_for_function("s()?.activeStrike")
        data=finish()
        shots=[e for e in data["events"] if e["type"]=="rocket_fired"]
        check("实战齐射 8 发，保留空筒及机炮",len(shots)==8 and
              [w["ammo"] for w in data["weapons"]]==[24,58] and
              sum(p["visible"] for p in data["mounts"])==8 and
              [e["pylonIndex"] for e in shots]==list(range(8)),shots)
        boot()
        deploy("US_RQ4B",x=1650,z=820)
        observer=deploy("US_RQ170",x=1650,z=-2410)
        deploy(D,"panel")
        layout(D)
        select(1)
        for x,z in [(1140,85),(1650,-2410),(1790,85),(2180,85)]:
            aim(x,z)
        check("重弹满四点提交",ev("s().weapons[0].plannedCount===4 && !active()"),ev("logAir()"))
        withdraw_observer(observer)
        snap("07-大黄蜂-第二点失锁")
        data=finish()
        check("重弹第二点失锁，余一枚和中线吊舱",
              [e["dropIndex"] for e in data["events"] if e["type"]=="bomb_dropped"]==[0,2,3] and
              [e["targetIndex"] for e in data["events"] if e["type"]=="bomb_lock_lost"]==[1] and
              data["weapons"][0]["ammo"]==1 and
              sorted(p["weaponId"] for p in data["mounts"] if p["visible"])==["designation_pod","fa18d_gbu55"],data["events"])
        snap("07-大黄蜂-保留挂载")
        boot()
        deploy("US_RQ4B")
        uid=deploy(A,"panel")
        layout(A)
        ev("m.setCameraView(1650,85,1900,0)")
        select(1)
        for x in range(240,1361,160):
            mouse.click(x,450)
        check("八枚轻弹全预留",ev("s().weapons[0].plannedCount===8 && !active()"),ev("logAir()"))
        snap("08-F35A-八点精投")
        third=ev("""()=>{m.setManualLoop(true);
            for(let j=0;j<2000 && s().weapons[0].ammo>5;j++)step(1,.05,false);
            step(1,.01);
            return [s().weapons[0].ammo,s().mounts.filter(p=>p.visible&&p.internal).length];
        }""")
        check("第三枚离架后剩五枚",third==[5,5],third)
        snap("09-F35A-第三枚离架")
        data=finish()
        check("八枚命中后机炮保留",sum(e["type"]=="impact" for e in data["events"])==8 and
              [w["ammo"] for w in data["weapons"]]==[0,18],data["events"])
        press("t")
        ev("step(1200)")
        check("T 返航释放飞机实例",ev("id=>!s(id)",uid))

    def switching():
        boot()
        ground=deploy("US_LAV25",x=25,z=80)
        deploy("US_RQ4B")
        uid=deploy(A)
        ev("m.setCameraView(1650,85,1600,0)")
        select(1)
        for x in (490,800,1110):
            mouse.click(x,450)
        press("Enter")
        page.wait_for_function("s()?.activeStrike")
        data=finish()
        check("切换前实投三枚",data["weapons"][0]["ammo"]==5 and
              sum(e["type"]=="impact" for e in data["events"])==3,data["events"])
        measured=ev("""async ([ground,air])=>{
          const dt=[],samples=[];
          let prev=await new Promise(requestAnimationFrame);
          for(let j=0;j<180;j++){
            if(j%15===0)i.setSelection([j%30===0?ground:air]);
            const t=await new Promise(requestAnimationFrame);
            dt.push(+(t-prev).toFixed(2));prev=t;
            if(j%15===14){
              const plane=s(air);
              samples.push({selected:i.getState().selectedIds,ammo:plane.weapons[0].ammo,
                mounts:plane.mounts.filter(p=>p.internal&&p.visible).length});
            }
          }
          const sorted=[...dt].sort((a,b)=>a-b);
          return {dt,samples,median:sorted[89],p95:sorted[170],max:sorted.at(-1)};
        }""",[ground,uid])
        check("地面与空中往返选中六次，五枚库存和舱位保持同步",
              all(t["selected"]==[uid if j%2 else ground] and t["ammo"]==t["mounts"]==5
                  for j,t in enumerate(measured["samples"])) and len(measured["samples"])==12,measured)
        ev("m.setCameraView(25,80,600,0)")
        ev("m.setCameraView(1650,85,1600,0)")
        check("切回战机，指令盘与弹舱一致",ev("""()=>s()?.weapons[0].ammo===5 &&
              document.querySelector('.ui-cmd-wep-card[data-airlab-weapon-id=f35a_gbu53] .c-charge')?.textContent==='5'"""),
              ev("logAir()"))
        snap("切换后-F35A-五枚余弹")

    def film():
        boot(combat=True)
        deploy("US_RQ4B")
        deploy(C)
        ev("m.setCameraView(1650,300,1050,0)")
        page.wait_for_timeout(1250)
        select(1)
        drag(607,993)
        page.wait_for_function("s()?.activeStrike")
        mouse.move(35,450)
        # 仅驱动公开相机与仿真时钟。以真实发射位置和地面命中点组织跟拍。
        start=ev("""async()=>{
          const {projectAirAnchorToGroundFocus}=await import('/src/交互系统/镜头控制.mjs');
          window.trackPoint=projectAirAnchorToGroundFocus;
          m.setManualLoop(true);
          window.h=__SCV_HORDE__;
          for(let j=0;j<1900&&!s().inFlight.length;j++)step(1,.025,false);
          const first=s().inFlight[0];
          window.target={x:first.targetX,z:first.targetZ};
          const wave=await h.spawnPreset({preset:'airbase_default',count:160,
            focusCenter:{x:target.x,z:target.z,radiusM:22}});
          let count=wave.aliveCount;
          for(let k=1;k<8;k++){
            const patch=await h.spawnPatchAt({x:target.x+36*k,z:target.z,radiusM:20,count:100});
            count+=patch.spawned||0;
          }
          return {count,first};
        }""")
        check("火箭跟拍目标就绪",start["count"]>=700 and start["first"]["weaponId"]=="fa18c_zuni127",start)
        trace=[]
        frames=out/"火箭跟拍帧"
        frames.mkdir(exist_ok=True)
        for j in range(100):
            item=ev("""async j=>{
              const a=s(),[x,y,z]=a.position;
              const focus=trackPoint({x,y,z,role:'fixed_wing'},0);
              const t=Math.max(0,Math.min(1,(j-14)/26)),blend=t*t*(3-2*t);
              const follow=Math.max(0,Math.min(1,(j-43)/36));
              const dest=target.x+25+195*follow;
              await m.setCameraView(focus.x+20+(dest-focus.x-20)*blend,
                    focus.z+(target.z-focus.z)*blend,160+185*blend+545*4*blend*(1-blend),0);
              step(2,j<40?.016:.026);
              const b=s();
              return {ammo:b.weapons[0].ammo,shots:b.events.filter(e=>e.type==='rocket_fired').length,
                hud:Number(document.querySelector('[data-airlab-weapon-id=fa18c_zuni127].ui-cmd-wep-card .c-charge')?.textContent),
                hits:b.events.filter(e=>e.type==='impact').length,kills:h.getCombatStats().killsBySource.fixed_wing,
                blast:m.getVfxStats().pools.blastShell,leaks:h.inspectRenderedInstances().leakCount};
            }""",j)
            trace.append(item)
            page.screenshot(path=frames/f"{j:03}.jpg",type="jpeg",quality=92)
            if j in (10,26,54,67,82):
                snap("火箭跟拍-"+str(j))
        ev("m.setManualLoop(false)")
        check("实际离架、指令盘与库存逐帧一致",all(t["hud"]==t["ammo"]==32-t["shots"] for t in trace),trace)
        check("齐射八枚触地、击杀及迷雾隔离",trace[-1]["hits"]==8 and trace[-1]["kills"]>0 and
              any(t["blast"] for t in trace) and not any(t["leaks"] for t in trace),trace[-1])
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),"-y","-loglevel","error","-framerate","15",
                        "-i",str(frames/"%03d.jpg"),"-filter_complex",
                        "scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=192[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
                        "-loop","0",str(out/"大黄蜂八发齐射.gif")],check=True)

    return {"film":film, "switch":switching, "mixed":mixed, "control":control, "hornet":hornet, "combat":lambda:ctx.combat(FLIGHTS,SOUNDS),
            "performance":lambda:ctx.performance(A,True)}


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir",type=Path,required=True)
    parser.add_argument("--scenes",nargs="+",choices=["mixed","control","hornet","combat","film","switch","performance"])
    parser.add_argument("--package-audio",action="store_true")
    args=parser.parse_args()
    if args.package_audio and args.scenes not in (None,["combat"]):
        parser.error("--package-audio 只适用于 combat 场景")
    run_scenarios(args.out_dir,["combat"] if args.package_audio else args.scenes,
                  args.package_audio,FIFTH_CASES,build_cases)
