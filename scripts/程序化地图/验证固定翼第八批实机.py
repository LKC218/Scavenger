"""第八批。在正式 9km 战场验证 F-15C、F-16CJ、F-22 构型、越界整单拒绝与混合内舱实弹反馈。"""
import argparse
import subprocess
from pathlib import Path

import imageio_ffmpeg
from 战术支援实机环境 import run_scenarios
from 验证战术支援图鉴实机 import EIGHTH_CASES

EAGLE_C, WEASEL, RAPTOR = EIGHTH_CASES
FLIGHTS = [(EAGLE_C, [1], False), (WEASEL, [1], False), (RAPTOR, [1, 2, 3], True)]
M61_AUDIO = ("SFX_AIR_PLANEGUN_20mm_M61_US", "SFX_Explosion_20-30mm_SupFAST_HE")
LIGHT_BOMB = ("BA_DropBomb", "SFX_Explosion_Cruise_Ballistic_Small")
HEAVY_BOMB = ("BA_DropBomb", "SFX_Explosion_Cruise_Ballistic_Big")
SOUNDS = {
    "f15c_m61": M61_AUDIO,
    "f16cj_m61": M61_AUDIO,
    "f22_gbu53": LIGHT_BOMB,
    "f22_gbu55": HEAVY_BOMB,
    "f22_m61": M61_AUDIO,
}


def build_cases(ctx):
    out, page, ev, press, mouse = ctx.out, ctx.page, ctx.ev, ctx.press, ctx.mouse
    boot, deploy, select, drag, pad = ctx.boot, ctx.deploy, ctx.select, ctx.drag, ctx.pad
    snap, check, finish = ctx.snap, ctx.check, ctx.finish

    def strafe():
        boot()
        deploy(EAGLE_C, "panel")
        ctx.layout(EAGLE_C, 1)
        ev("m.setCameraView(1650,85,1600,0)")
        # 单击短扫 + Shift 追加拖线 -> 验证预留，再按 X 取消释放预留
        select(1)
        mouse.click(720, 450)
        page.wait_for_function("s()?.activeStrike")
        select(1)
        page.keyboard.down("Shift")
        drag(760, 1020, 450)
        page.keyboard.up("Shift")
        planned = ev("s().weapons[0].plannedCount")
        avail = ev("s().weapons[0].availableAmmo")
        check("F-15C 短扫追加正确预留", planned > 10 and avail == 94 - planned, dict(planned=planned, avail=avail))
        snap("01-F15C扫射排队")
        press("x")
        page.wait_for_function("!s()?.activeStrike && s()?.weapons[0].plannedCount===0")
        check("F-15C 取消任务释放预留", ev("s().weapons[0].ammo===94 && s().weapons[0].availableAmmo===94"))
        # 正式盲射扫射一次
        select(1)
        drag(650, 960, 450)
        page.wait_for_function("s()?.activeStrike")
        data = finish()
        fired = 94 - data["weapons"][0]["ammo"]
        check("F-15C 机炮实射与计数一致", fired > 0 and data["counts"]["byWeapon"]["f15c_m61"]["impacts"] == fired, data["counts"])

        # F-16CJ 迷雾盲射支援
        boot()
        deploy(WEASEL, "b")
        ctx.layout(WEASEL, 1)
        ev("m.setCameraView(1650,85,1600,0)")
        select(1)
        drag(660, 940, 450)
        page.wait_for_function("s()?.activeStrike")
        snap("02-F16CJ迷雾扫射")
        data = finish()
        fired_cj = 51 - data["weapons"][0]["ammo"]
        check("F-16CJ 51脉冲独立扣减", fired_cj > 0 and data["counts"]["byWeapon"]["f16cj_m61"]["impacts"] == fired_cj, data["counts"])

    def mixed():
        boot()
        deploy("US_RQ4B", x=1650, z=85)
        observer = deploy("US_RQ170", x=1650, z=-2410)
        deploy(RAPTOR, "panel")
        ctx.layout(RAPTOR, 3)
        ev("m.setCameraView(1650,85,1600,0)")
        # 2 枚 GBU-53 + 1 枚 GBU-55（单枚自动提交）
        select(1)
        mouse.click(640, 450)
        mouse.click(860, 450)
        press("Enter")
        page.wait_for_function("s()?.activeStrike")
        select(2)
        page.keyboard.down("Shift")
        mouse.click(1020, 450)
        page.keyboard.up("Shift")
        page.wait_for_function("s()?.weapons[1].plannedCount===1")
        check("F-22 轻重弹独立预留", ev("s().weapons.map(w=>w.plannedCount)") == [2, 1, 0], ev("logAir()"))
        snap("03-F22轻重精投")
        data = finish()
        drops = [e for e in data["events"] if e["type"] == "bomb_dropped"]
        check("F-22 轻重弹落地且余量 2/0", [w["ammo"] for w in data["weapons"]] == [2, 0, 48] and
              [e["pylonIndex"] for e in drops] == [0, 1, 4] and
              data["counts"]["impacts"] == 3, data["counts"])
        # 机炮清扫，前两弹种保持 2/0
        select(3)
        drag(660, 940, 450)
        data = finish()
        gun_fired = 48 - data["weapons"][2]["ammo"]
        check("F-22 机炮只消耗自身脉冲", [w["ammo"] for w in data["weapons"][:2]] == [2, 0] and
              gun_fired > 0 and data["counts"]["byWeapon"]["f22_m61"]["impacts"] == gun_fired, data["counts"])
        # 剩余 2 枚 GBU-53 失锁保弹测试：第一点在 RQ-4B 视野内，第二点在 RQ-170 视野内，令 RQ-170 撤离
        select(1)
        for x, z in [(1650, 85), (1650, -2410)]:
            ev("([x,z])=>m.setCameraView(x,z,1600,0)", [x, z])
            page.wait_for_function("([x,z])=>m.queryFogAt(x,z).visible", arg=[x, z])
            mouse.click(800, 450)
        check("剩余2枚自动提交", ev("s().weapons[0].plannedCount===2 && !active()"), ev("logAir()"))
        check("观察机飞离第二点", ev("id=>m.issueVehicleMove(id,3800,-3800)", observer)["ok"])
        data = finish()
        check("F-22 失锁保弹且不串舱", data["counts"]["lost"] == 1 and data["weapons"][0]["ammo"] == 1 and
              [p["index"] for p in data["mounts"] if p["visible"]] == [3], data["events"])
        press("F8")
        page.locator("[data-tab-id=vehicle-air]").first.click()
        page.locator("[data-action-id=tactical-US_F22]").scroll_into_view_if_needed()
        page.wait_for_timeout(450)
        snap("04-F8架次统计")
        press("F8")

    def bounds():
        boot()
        deploy("US_RQ4B", x=1650, z=85)
        deploy(RAPTOR, "panel")
        # 1) 建立合法任务，确保后续非法操作不会覆盖或污染原任务与预留
        ev("m.setCameraView(1650,85,1600,0)")
        select(3)
        drag(680, 920, 450)
        page.wait_for_function("s()?.activeStrike")
        before = ev("({planned:s().weapons.map(w=>w.plannedCount),ammo:s().weapons.map(w=>w.ammo),phase:s().predictedPath?.phase,target:s().predictedPath?.startPos})")
        # 2) 将镜头移至西边界附近（相机中心会被钳位在约 -3849），屏幕左缘 x=200 位于西界 -4425 外侧，实机点击与拖线必须整单拒绝且保留原任务
        ev("m.setCameraView(-4425,85,1800,0)")
        page.wait_for_timeout(200)
        select(1)
        mouse.click(200, 450)
        page.wait_for_timeout(200)
        press("Escape")
        select(3)
        drag(200, 520, 450)
        page.wait_for_timeout(200)
        after = ev("({planned:s().weapons.map(w=>w.plannedCount),ammo:s().weapons.map(w=>w.ammo),phase:s().predictedPath?.phase,target:s().predictedPath?.startPos})")
        check("战区外实机点击与拖线整单拒绝且原任务不变", after["planned"] == before["planned"] and after["ammo"] == before["ammo"] and
              after["target"] == before["target"], dict(before=before, after=after))
        snap("05-战区越界拒绝")
        press("Escape")
        press("x")
        page.wait_for_function("!s()?.activeStrike")
        # 3) 验证 F-22 在迷雾盲区点击被拦截并保留全额余弹
        ev("m.setCameraView(-3200,-3000,1600,0)")
        page.wait_for_function("!m.queryFogAt(-3200,-3000).visible")
        select(1)
        mouse.click(800, 450)
        page.wait_for_timeout(200)
        check("F-22 迷雾盲区点选被拒绝", ev("s().weapons[0].plannedCount===0 && s().weapons[0].ammo===4"), ev("logAir()"))
        snap("05b-迷雾禁锁拒绝")
        press("Escape")

    def control():
        boot()
        deploy("US_RQ4B")
        deploy(RAPTOR, "panel")
        ctx.layout(RAPTOR, 3)
        mouse.move(800, 430)
        press("Space")
        slots = page.locator("#scv-wheel-host .ui-wheel-slot")
        slots.first.wait_for(state="visible")
        names = slots.all_text_contents()
        check("F-22 八槽轮盘含三种武器", len(names) == 8 and "GBU-53" in names[0] and "GBU-55" in names[5] and "M61" in names[4], names)
        snap("06-F22三武器轮盘")
        slots.nth(4).click()
        check("轮盘选炮", ev("active()==='f22_m61'"), ev("logAir()"))
        press("Escape")
        pad(7)
        pad()
        pad(7)
        pad(7, 2)
        pad()
        check("手柄扳机加西键选炮", ev("active()==='f22_m61'"), ev("logAir()"))
        snap("07-F22手柄选炮")
        pad(1)
        pad()
        ev("pad.connected=false")
        mouse.move(740, 420, steps=10)
        page.wait_for_function("document.body.dataset.inputMode!=='gamepad'")
        press("x")

    def film():
        boot(combat=True)
        deploy("US_RQ4B", x=1650, z=85)
        deploy(RAPTOR)
        ev("m.setCameraView(1650,85,1200,0)")
        # 下达 2 枚 GBU-53 + 1 枚 GBU-55
        select(1)
        mouse.click(640, 450)
        mouse.click(820, 450)
        press("Enter")
        page.wait_for_function("s()?.activeStrike")
        select(2)
        page.keyboard.down("Shift")
        mouse.click(980, 450)
        page.keyboard.up("Shift")
        page.wait_for_function("s()?.weapons[1].plannedCount===1")
        mouse.move(35, 450)
        start = ev("""async()=>{
          const {projectAirAnchorToGroundFocus}=await import('/src/交互系统/镜头控制.mjs');
          window.trackPoint=projectAirAnchorToGroundFocus;
          m.setManualLoop(true);
          window.h=__SCV_HORDE__;
          for(let j=0;j<2500&&!s().inFlight.length;j++)step(1,.025,false);
          const first=s().inFlight[0];
          window.target={x:first.targetX,z:first.targetZ};
          const drops=[target,...(s().predictedPath?.dropPoints||[]),...(s().predictedPath?.queuedStrikes||[]).flatMap(q=>q.dropPoints||[])];
          await h.spawnPreset({preset:'airbase_default',count:320,
            focusCenter:{x:target.x,z:target.z,radiusM:36}});
          for(const p of drops.slice(1))await h.spawnPatchAt({x:p.x,z:p.z,radiusM:32,count:160});
          return {first,drops};
        }""")
        check("F-22 混合精投跟拍就绪", len(start["drops"]) >= 2 and start["first"]["weaponId"] == "f22_gbu53", start)
        trace = []
        frames = out / "F22跟拍帧"
        frames.mkdir(exist_ok=True)
        for j in range(95):
            item = ev("""async ([j])=>{
              const a=s(),[x,y,z]=a.position;
              const focus=trackPoint({x,y,z,role:'fixed_wing'},0);
              const t=Math.max(0,Math.min(1,(j-14)/22)),blend=t*t*(3-2*t);
              await m.setCameraView(focus.x+25+(target.x-focus.x-25)*blend,
                    focus.z+(target.z-focus.z)*blend,165+320*blend,0);
              step(4,0.035);
              const b=s();
              return {ammo53:b.weapons[0].ammo,ammo55:b.weapons[1].ammo,shots:b.counts.fired,
                hud53:Number(document.querySelector('[data-airlab-weapon-id=f22_gbu53].ui-cmd-wep-card .c-charge')?.textContent),
                hud55:Number(document.querySelector('[data-airlab-weapon-id=f22_gbu55].ui-cmd-wep-card .c-charge')?.textContent),
                hits:b.counts.impacts,kills:h.getCombatStats().killsBySource.fixed_wing,
                blast:m.getVfxStats().pools.blastShell,leaks:h.inspectRenderedInstances().leakCount};
            }""", [j])
            trace.append(item)
            page.screenshot(path=frames / f"{j:03}.jpg", type="jpeg", quality=90)
            if j in (5, 20, 45, 70, 90):
                snap("F22跟拍-" + str(j))
        ev("m.setManualLoop(false)")
        check("F-22 指令盘与每帧库存一致", all(t["hud53"] == t["ammo53"] and t["hud55"] == t["ammo55"] for t in trace), trace[-3:])
        check("F-22 实弹命中、击杀与迷雾隔离", trace[-1]["hits"] >= 1 and trace[-1]["kills"] > 0 and
              any(t["blast"] for t in trace) and not any(t["leaks"] for t in trace), trace[-1])
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-framerate", "15",
                        "-i", str(frames / "%03d.jpg"), "-filter_complex",
                        "scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=192[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
                        "-loop", "0", str(out / "F22混合打击.gif")], check=True)
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-framerate", "15",
                        "-i", str(frames / "%03d.jpg"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "24",
                        "-movflags", "+faststart", str(out / "F22混合打击.mp4")], check=True)

    return {
        "strafe": strafe,
        "mixed": mixed,
        "bounds": bounds,
        "control": control,
        "combat": lambda: ctx.combat(FLIGHTS, SOUNDS),
        "film": film,
        "performance": lambda: ctx.performance(RAPTOR, True),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--scenes", nargs="+", choices=["strafe", "mixed", "bounds", "control", "combat", "film", "performance"])
    parser.add_argument("--package-audio", action="store_true")
    args = parser.parse_args()
    if args.package_audio and args.scenes not in (None, ["combat"]):
        parser.error("--package-audio 只适用于 combat 场景")
    run_scenarios(args.out_dir, ["combat"] if args.package_audio else args.scenes,
                  args.package_audio, EIGHTH_CASES, build_cases)
