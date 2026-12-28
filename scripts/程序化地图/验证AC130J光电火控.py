"""在已运行的正式 8800 服务验收 AC-130J，输出目录使用本轮已保护的独立路径。"""
import argparse
from io import BytesIO
import json
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright


def run(out: Path) -> None:
    out.mkdir(exist_ok=True, parents=True)
    errors = []
    report = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True,
            args=["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"])
        page = browser.new_page(viewport={"width": 1440, "height": 810})
        page.on("pageerror", lambda err: errors.append(err.stack))
        page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
        page.set_default_timeout(12000)
        page.add_init_script("""
          window.testPad = { id:'Xbox 360 Controller', index:0, connected:false, mapping:'standard',
            axes:[0,0,0,0], buttons:Array.from({length:18},()=>({pressed:false,value:0,touched:false})) };
          Object.defineProperty(navigator,'getGamepads',{value:()=>testPad.connected?[testPad]:[]});
        """)

        def boot(suffix):
            page.goto("http://127.0.0.1:8800/play"+suffix, wait_until="domcontentloaded", timeout=60000)
            page.wait_for_function("window.__SCV_MAP__?.isCoreReady()", timeout=75000)
            page.evaluate("""async () => {
                window.mapApi = __SCV_MAP__;
                await mapApi.waitForFullPrecision();
                await mapApi.waitForBootCurtainDismissed();
                window.statusJ = () => mapApi.getGunshipState();
            }""")
            page.wait_for_function("!mapApi.isBootCurtainVisible()")

        def status():
            return page.evaluate("statusJ()")

        def snap(name):
            page.screenshot(path=str(out / (name + ".png")))

        def wait(condition):
            page.wait_for_function("() => " + condition)

        def press(key):
            page.keyboard.press(key)
            page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())))")

        def advance(frames):
            page.evaluate("""frames => {
                for(let i=0;i<frames;i++) mapApi.stepSimAndRender(1/20,performance.now()/1000,i===frames-1);
            }""", frames)

        def pad(button=None):
            page.evaluate("""b=>{testPad.connected=true;testPad.buttons.forEach((t,i)=>{
                t.value=Number(i===b);t.pressed=i===b;t.touched=t.pressed;
            });}""", button)
            page.wait_for_timeout(190)

        try:
            boot("?mode=air-lab&unit=US_AC130J")
            assert status()["shots"] == 0
            assert [w["ammo"] for w in status()["weapons"]] == [1000, 100]
            page.locator("#btn-airlab-collapse").click()
            assert not page.evaluate("__SCV_AIRLAB__.executeAction('toggle-altitude').ok")
            assert not page.locator('[data-cmd-key="V"]').count()
            page.locator("[data-airlab-weapon-id=bushmaster_30]").first.click()
            mouse = page.mouse
            mouse.move(720, 405)
            mouse.click(720, 405)
            wait("statusJ().shots === 6 && statusJ().queue === 0")
            wait("__SCV_AIRLAB__.getTargetsState().targets[0].hp < __SCV_AIRLAB__.getTargetsState().targets[0].maxHp")
            report["点射"] = status()["shots"]
            mouse.down()
            wait("statusJ().held && statusJ().shots > 6")
            mouse.move(803, 435, steps=8)
            mouse.up()
            count = status()["shots"]
            page.wait_for_timeout(700)
            assert not status()["held"] and status()["shots"] == count
            mouse.down()
            wait("statusJ().held")
            page.evaluate("window.dispatchEvent(new Event('blur'))")
            mouse.up()
            assert not status()["held"]
            press("Escape")
            for mode in [1, 2, 0]:
                page.locator("#btn-pip-angle").click()
                wait(f"statusJ().pip === {mode}")
            page.locator("#hud-pip-canvas").click()
            wait("statusJ().view")
            camera = page.evaluate("mapApi.getCameraState()")
            mouse.move(720,405)
            mouse.wheel(0,-240)
            wait("statusJ().zoom > 1.5")
            snap("01-光学")
            # 全屏光电不应反复更新隐藏的指令和详情面板。保留战局时钟、事件与性能统计。
            writes = page.evaluate("""async()=>{
                const hud=document.getElementById('hud-grid');
                if(getComputedStyle(hud).visibility!=='hidden') throw Error('光电未遮住战术面板');
                let count=0;
                const watch=new MutationObserver(rows=>count+=rows.length);
                for(const id of ['hud-cmd-pager','insp-pos','btn-pip-angle']){
                    watch.observe(document.getElementById(id),{attributes:true,childList:true,subtree:true});
                }
                await new Promise(resolve=>setTimeout(resolve,500));
                watch.disconnect();
                return count;
            }""")
            assert writes == 0, writes
            report["光电隐藏面板轮询写入"] = writes
            press("n")
            assert status()["mode"] == 1
            press("2")
            assert status()["weapon"] == "m102_105"
            snap("02-白热")
            mouse.click(720,405)
            wait("statusJ().weapons[1].ammo === 99")
            page.keyboard.down("Shift")
            mouse.click(885,398)
            mouse.click(623,400)
            page.keyboard.up("Shift")
            assert status()["queue"] == 2
            snap("03-重炮装填")
            press("1")
            assert status()["queue"] == 2
            press("x")
            assert not status()["queue"]
            press("n")
            assert status()["mode"] == 2
            snap("04-黑热")
            mouse.move(720,405)
            mouse.down(button="right")
            mouse.move(820,460,steps=5)
            mouse.up(button="right")
            assert status()["focus"] != status()["orbit"]
            press("r")
            assert status()["focus"] == status()["orbit"]
            press("Escape")
            assert not status()["view"] and not page.evaluate("mapApi.getUiHudState().paused")
            assert camera == page.evaluate("mapApi.getCameraState()")
            assert page.locator("#hud-grid").evaluate("el => getComputedStyle(el).visibility") == "visible"
            pip=page.locator("#hud-pip-canvas")
            def follow_frame():
                return pip.evaluate("el=>el.toDataURL()")
            before=follow_frame()
            page.wait_for_timeout(320)
            after=follow_frame()
            assert len(after)>3000 and before!=after, "退出光电后跟拍图像没有更新"
            page.locator("#btn-pip-static").click()
            frozen=follow_frame()
            page.wait_for_timeout(200)
            assert frozen==follow_frame(), "静态小窗被旧帧覆盖"
            page.locator("#btn-pip-static").click()
            report["跟拍读回"]="退出后实时更新，转静态后画面保持不变"
            print("双炮、三路小窗、视轴和 Esc 通过", flush=True)
            press("o")
            pad(5)
            wait("statusJ().weapon === 'm102_105'")
            pad()
            pad(4)
            wait("statusJ().weapon === 'bushmaster_30'")
            pad()
            pad(7)
            wait("statusJ().held")
            pad()
            assert not status()["held"]
            pad(7)
            wait("statusJ().held")
            page.evaluate("Object.assign(testPad.buttons[9],{pressed:true,value:1,touched:true})")
            wait("mapApi.getUiHudState().paused && !statusJ().held")
            page.locator("#pause-resume").wait_for(state="visible")
            paused_shots = status()["shots"]
            pad()
            press("Escape")
            wait("!mapApi.getUiHudState().paused && statusJ().view && !statusJ().held")
            assert status()["shots"] == paused_shots
            report["暂停"] = "压制中暂停立即停火，Esc 恢复光电且不补射"
            page.evaluate("testPad.connected=false")
            press("Escape")
            report["手柄"] = "虚拟手柄切炮、扳机压制和释放通过"
            mouse.move(710,405)
            mouse.move(740,405)
            page.evaluate("mapApi.setManualLoop(true)")
            page.evaluate("__SCV_AIRLAB__.executeAction('reset')")
            advance(2)
            press("o")
            # 绕同一辆靶车盘旋，核对实际光电相机的竖直投影和横向倾斜。
            orientations = page.evaluate("""()=>{
                const rows=[];
                for(let i=0;i<100;i++){
                    for(let k=0;k<4;k++)mapApi.stepSimAndRender(.05,performance.now()/1000,k===3);
                    rows.push(statusJ().orientation);
                }
                return rows;
            }""")
            quadrants = {int(r["bearing"] // 90) for r in orientations}
            assert quadrants == {0, 1, 2, 3}
            assert all(r["upY"] > 0 and abs(r["rightY"]) < 1e-6 for r in orientations)
            report["方向"] = {"样本":len(orientations), "方位象限":len(quadrants),
                             "竖直投影最小值":min(r["upY"] for r in orientations),
                             "横向倾斜最大值":max(abs(r["rightY"]) for r in orientations)}
            page.evaluate("__SCV_AIRLAB__.executeAction('reset')")
            advance(2)
            press("n")
            advance(1)
            mouse.move(690,406)
            mouse.down()
            page.wait_for_timeout(205)
            frames = []
            for k in range(24):
                mouse.move(690 + k*5, 406 - k)
                advance(2)
                if k == 14:
                    mouse.up()
                frames.append(Image.open(BytesIO(page.screenshot())).convert("RGB"))
            assert status()["shots"] > 0 and not status()["held"]
            frames[0].save(out / "05-光电压制.gif", save_all=True, append_images=frames[1:],
                           duration=100, loop=0, optimize=False)
            press("Escape")
            page.evaluate("mapApi.setManualLoop(false)")
            page.evaluate("mapApi.setCameraView(-10,36,940,0)")
            press("2")
            mouse.move(282,438)
            page.wait_for_timeout(250)
            snap("06-战术射界")
            press("Escape")
            mouse.move(730,410)
            mouse.down(button="right")
            mouse.move(970,410,steps=9)
            mouse.up(button="right")
            wait("statusJ().radius !== 195")
            assert 140 <= status()["radius"] <= 340
            page.keyboard.down("Shift")
            mouse.click(490,405,button="right")
            page.keyboard.up("Shift")
            wait("statusJ().orbit.x < -90 || statusJ().transfers === 1")
            report["自定义半径"] = status()["radius"]
            press("x")
            assert status()["transfers"] == 0
            print("虚拟手柄、压制回放、战术射界和转场通过",flush=True)

            boot("")
            result = page.evaluate("mapApi.deployVehicle('US_AC130J',{x:0,z:85})")
            assert result.get("ok"), result.get("reason")
            wait("statusJ()?.flight === 'approach'")
            page.locator("[data-cmd-key=O]").first.click()
            wait("statusJ().view")
            press("2")
            mouse.click(720,405)
            wait("statusJ().queue === 1 && statusJ().shots === 0")
            page.evaluate("mapApi.setManualLoop(true)")
            advance(900)
            assert status()["shots"] == 1 and status()["flight"] == "orbit", status()
            assert page.evaluate("mapApi.getFogStats().passActive")
            page.evaluate("""async () => {
                const h = __SCV_HORDE__;
                await h.waitForAssetsReady(18000);
                for (const u of mapApi.getHeroVehiclesState()) if(u.role !== 'fixed_wing') h.setHeroUnitRoe(u.id,'hold');
                await h.spawnPreset({preset:'airbase_default',count:180,focusCenter:{x:25,z:85,radiusM:20}});
            }""")
            advance(5)
            page.evaluate("mapApi.setManualLoop(false)")
            page.set_viewport_size({"width":1728,"height":729})
            page.evaluate("mapApi.setAspectProfile('21:9')")
            wait("mapApi.getCameraState().w === 1280")
            press("n")
            assert status()["mode"] == 1
            page.wait_for_timeout(450)
            obs = page.evaluate("__SCV_HORDE__.inspectRenderedInstances()")
            assert obs["totalEntitySubmitted"] > 0 and obs["leakCount"] == 0, obs
            report["迷雾"] = {k:obs[k] for k in ("leakCount","totalEntitySubmitted")}
            mouse.move(1020,352)
            page.wait_for_timeout(230)
            snap("07-正式实战宽屏")
            press("n")
            assert page.evaluate("__SCV_HORDE__.inspectRenderedInstances().leakCount") == 0
            page.evaluate("""async () => {
                await __SCV_HORDE__.spawnPreset({preset:'airbase_default',count:140,focusCenter:{x:0,z:85,radiusM:10}});
            }""")
            mouse.click(864,365)
            wait("statusJ().shots === 2")
            wait("__SCV_HORDE__.getCombatStats().killsBySource.fixed_wing > 0")
            report["固定翼命中结算"] = page.evaluate("__SCV_HORDE__.getCombatStats().killsBySource.fixed_wing")
            page.evaluate("""async () => {
                await __SCV_HORDE__.spawnPreset({preset:'airbase_default',count:100,focusCenter:{x:2850,z:2730,radiusM:24}});
            }""")
            wait("!mapApi.queryFogAt(2850,2730).visible && __SCV_HORDE__.inspectRenderedInstances().totalEntitySubmitted === 0")
            report["远处未揭示"] = True
            press("1")
            mouse.move(864,365)
            mouse.down()
            wait("statusJ().held")
            plane_id = status()["id"]
            page.evaluate("""() => {
                const ground = mapApi.getHeroVehiclesState().find(u => u.role !== 'fixed_wing');
                __SCV_INTERACTION__.setSelection([ground.id]);
            }""")
            wait("!statusJ() && !document.querySelector('#canvas-host').classList.contains('is-gunship-view')")
            mouse.up()
            page.evaluate("id => __SCV_INTERACTION__.setSelection([id])", plane_id)
            wait("statusJ() && !statusJ().view && !statusJ().held && !statusJ().queue")
            report["切选"] = "压制中切选地面单位退出光电，重选后无残留命令"
            press("F8")
            page.locator("#scv-dev-panel [data-tab-id=vehicle-air]").first.click()
            page.locator("[data-action-id=veh-deploy-ac130j]").click()
            wait("statusJ().view")
            press("F8")
            page.locator("#scv-dev-panel").wait_for(state="hidden")
            assert status()["view"]
            report["测试面板"] = "F8 载具与空战场景卡进入已选炮艇光电"
            press("t")
            wait("!statusJ() && !document.querySelector('#canvas-host').classList.contains('is-gunship-view')")
            press("t")
            wait("statusJ()?.flight === 'orbit' && !statusJ().view")
            assert not page.locator('[data-cmd-key="V"]').count()
            page.evaluate("window.planeY = () => mapApi.getHeroVehiclesState().find(u=>u.id===statusJ().id).position[1]")
            # 召回时已经恢复盘旋状态，但离场爬升造成的高度差尚在消退。先确认回到目标高度。
            target_height = status()["orbitAltitude"]
            report["召回后高度"] = [page.evaluate("planeY()"), target_height]
            wait("Math.abs(planeY()-statusJ().orbitAltitude)<1")
            initial_height = page.evaluate("planeY()")
            for in_view in (False, True):
                if in_view:
                    press("o")
                    wait("statusJ().view")
                press("v")
                page.wait_for_timeout(750)
                after_height = page.evaluate("planeY()")
                report["召回后高度"].append(after_height)
                assert status()["orbitAltitude"] == target_height and status()["view"] == in_view
                assert abs(after_height-initial_height)<2, report["召回后高度"]
            report["飞行控制"] = "光电内 T 返航退出，召回恢复盘旋。未显示高度命令，战术与光电内 V 不改高度"
            press("1")
            mouse.move(864,365)
            mouse.down()
            wait("statusJ().held")
            page.evaluate("mapApi.setFixedWingFuelRatio(statusJ().id,0.001)")
            wait("!statusJ()")
            mouse.up()
            wait("!document.querySelector('#canvas-host').classList.contains('is-gunship-view')")
            assert not page.evaluate("mapApi.getUiHudState().paused")
            press("t")
            assert not status(), "低油返航不允许召回"
            report["正式部署"] = "进场等待、入圈开火、双热像、低油强制返航退出通过"
            assert not errors, errors[:4]
            report["运行错误"] = errors
            (out / "验收.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
            print(json.dumps(report,ensure_ascii=False))
        except Exception:
            snap("异常现场")
            print("异常记录", errors[:4], page.evaluate("window.statusJ?.()?.flight"), flush=True)
            raise
        finally:
            browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    run(parser.parse_args().output)
