"""第七批在正式 8800 战场和武器库的交互检查。只通过公开句柄和玩家输入控制游戏。"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from 验证无人机图鉴实机 import BASE, wait_for_map

U, J, OLD, RQ = "US_AC130U", "US_AC130J", "US_AC130_Base", "US_RQ170"
TRIPLE = [["gau12_25", 300], ["bofors_40", 256], ["m102_105", 100]]
DUAL = [["bushmaster_30", 1000], ["m102_105", 100]]
GUN_AUDIO = [
    ("SFX_AIR_AAG_25mm_GAU12_US", "SFX_Explosion_20-30mm_SupFAST_HE"),
    ("SFX_AIR_AUTOCANNON_40mm_Bofors_US", "SFX_Expl_ROUND_ROCKET_40-60"),
    ("SFX_GENERIC_105mm_GenericUS", "SFX_Expl_ROUND_SHELL_OBUS_80-105"),
]
LOADOUTS = {
    U: (160, 35, TRIPLE), J: (150, 33, DUAL), OLD: (150, 33, DUAL), RQ: (180, 40, []),
    "US_F15E": (360, 79, [["f15e_standoff_agm", 4], ["f15e_gbu31_jdam", 4]]),
    "US_B1B": (440, 97, [["b1b_gbu31_heavy", 8]]),
    "US_A10": (345, 76, [["gau8_30mm", 1150], ["hydra70_rocket", 21], ["agm65_maverick", 6], ["gbu31_jdam", 4]]),
    "US_F15C": (270, 59, [["f15c_m61", 94]]),
    "US_F16CJ": (330, 73, [["f16cj_m61", 51]]),
    "US_F22": (345, 76, [["f22_gbu53", 4], ["f22_gbu55", 1], ["f22_m61", 48]]),
}


def run(out, scenes, channel):
    out.mkdir(exist_ok=True, parents=True)
    report = {"checks": [], "errors": [], "passed": False, "scenes": scenes}
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel=channel, headless=True)
        report["browser"] = [channel, b.version]
        page = b.new_page(viewport={"width": 1600, "height": 900}, device_scale_factor=1)
        page.on("pageerror", lambda err: report["errors"].append(err.stack or str(err)))
        page.on("console", lambda m: report["errors"].append(m.text) if m.type == "error" else None)
        page.set_default_timeout(12000)
        page.add_init_script("""window.simPad={id:'Xbox 360 Controller',index:0,connected:false,mapping:'standard',
            axes:[0,0,0,0],buttons:Array.from({length:18},()=>({pressed:false,value:0,touched:false}))};
            Object.defineProperty(navigator,'getGamepads',{value:()=>simPad.connected?[simPad]:[]});""")
        ev, mouse, wait = page.evaluate, page.mouse, page.wait_for_function

        def check(name, ok, data=None):
            report["checks"].append({"name": name, "passed": bool(ok), "data": data})
            print("通过" if ok else "失败", name, str(data)[:190], flush=True)
            assert ok, (name, data)

        def press(key):
            page.keyboard.press(key)
            ev("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())))")

        def snap(name, frames=False):
            if not frames:
                page.wait_for_timeout(175)
            page.screenshot(path=out / (name + ".png"), timeout=30000)

        def boot(slug=None):
            page.set_viewport_size({"width": 1600, "height": 900})
            mode = "mode=air-lab&unit=" + slug if slug else "hordePop=0&noboot=1"
            wait_for_map(page, "/play?" + mode + "&aspect=16:9")
            ev("""async()=>{
              window.m=__SCV_MAP__; window.i=__SCV_INTERACTION__;
              await m.waitForFullPrecision();await m.waitForBootCurtainDismissed();
              window.g=()=>m.getGunshipState();window.u=()=>m.getUavState();
              window.a=()=>i.getActiveAirStrikeSpec()?.id;
              window.wep=()=>g().weapons.map(w=>w.ammo);
              window.step=(n,dt=.05,render=true)=>{
                for(let j=0;j<n;j++)m.stepSimAndRender(dt,performance.now()/1000,render && j===n-1);
              };
              window.keys=()=>m.getAirAudioTelemetry().recentEvents.filter(e=>e.played).map(e=>e.key);
            }""")
            if not slug:
                ev("m.setFogEnabled(true)")
                wait("m.getFogStats().passActive && !m.isBootCurtainVisible()")

        def pad(*buttons, axis=None):
            ev("""([keys,axes])=>{simPad.connected=true;simPad.axes=axes;simPad.buttons.forEach((t,i)=>{
              t.value=Number(keys.includes(i));t.pressed=!!t.value;t.touched=t.pressed;
            })}""", [list(buttons), axis or [0, 0, 0, 0]])
            page.wait_for_timeout(210)

        def kbm():
            ev("simPad.connected=false")
            mouse.move(812, 452, steps=8)
            wait("document.body.dataset.inputMode!=='gamepad'")

        def invoke_panel(key):
            press("F8")
            page.locator("[data-tab-id=vehicle-air]").first.click()
            page.locator("[data-action-id=" + key + "]").click()
            page.wait_for_timeout(300)
            press("F8")

        def layout(name, expected, width, scope):
            data = ev("""selector=>{
              const cards=[...document.querySelectorAll(selector)].filter(b=>b.offsetWidth);
              const rs=cards.map(el=>el.getBoundingClientRect());
              return {camera:m.getCameraState().w, count:rs.length,labels:cards.map(el=>el.innerText),
                clipped:cards.some(b=>b.scrollWidth>b.clientWidth+2||[...b.querySelectorAll('.c-txt')].some(t=>t.scrollWidth>t.clientWidth+1)),
                inside:rs.every(r=>r.x>=0&&r.y>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&r.width>15),
                overlap:rs.some((r,i)=>rs.slice(i+1).some(p=>Math.min(r.right,p.right)-Math.max(r.x,p.x)>1 &&
                    Math.min(r.bottom,p.bottom)-Math.max(r.y,p.y)>1))};
            }""", scope)
            check(name, data["camera"] == width and data["inside"] and data["count"] == expected
                  and not data["overlap"] and not data["clipped"], data)

        def aspect(w):
            page.set_viewport_size({"width": w, "height": 540})
            ev("m.setAspectProfile('" + ("21:9" if w == 1280 else "16:9") + "')")
            wait("m.getCameraState().w===" + str(w))
            page.wait_for_timeout(320)

        def armory():
            page.goto(BASE + "/armory?unit=" + U, wait_until="domcontentloaded")
            wait("window.__SCV_APP__?.getArmoryState().total>0", timeout=60000)
            ev("window.app=__SCV_APP__;window.stage=()=>app.getArmoryState().stage;void 0")
            for slug, (cost, _, guns) in LOADOUTS.items():
                ev("s=>app.selectVehicle(s,{syncUrl:true,scroll:true})", slug)
                page.locator("#armory-loading").wait_for(state="hidden")
                if not page.locator("#armory-dossier").is_visible():
                    page.locator("#archive-more").click()
                stage = ev("stage()")
                rows = page.locator("#armory-dossier .ui-vd-wep").evaluate_all(
                    "els=>els.map(b=>[b.dataset.airlabWeaponId,+b.dataset.ammo])")
                expect(page.locator(f'.armory-grid-card[data-slug="{slug}"] .armory-grid-cost')).to_have_text(f"{cost} 点")
                check(slug + " 武器库挂载、费用及模型", cost == int(page.locator("#armory-hero-cost-val").text_content())
                      and rows == guns and stage["meshCount"] > 0, [cost, rows, stage["meshCount"]])
                if slug in (U, J, OLD):
                    rig = stage["gunship"]
                    check(slug + " 炮管、螺旋桨重建", rig and rig["guns"] == [w[0] for w in guns]
                          and min(rig["removed"]) > 0, rig)
                if slug in (U, OLD, RQ, "US_F22"):
                    if guns:
                        page.locator("#armory-dossier .ui-vd-wep").last.scroll_into_view_if_needed()
                    snap("武器库-" + slug)
                if slug == OLD:
                    page.locator("#armory-toggle-roster").click()
                    roster = ev("app.getArmoryState().rosterSlugs")
                    check("兼容机体加入编队归入 J 型", OLD not in roster and roster.count(J) == 1, roster)
                if slug == U:
                    ev("app.setArmoryDemoEnabled(true)")
                    motion = ev("""async()=>{const samples=[];
                      for(let i=0;i<80;i++){await new Promise(r=>setTimeout(r,75));samples.push(stage().gunship)}
                      return [new Set(samples.map(x=>x.phase)).size,...[0,1,2].map(i=>Math.max(...samples.map(x=>x.recoil[i])))];
                    }""")
                    ev("app.setArmoryDemoEnabled(false)")
                    check("武器库桨叶与三门炮演示", motion[0] > 30 and min(motion[1:]) > .01, motion)

        def economy():
            boot()
            press("b")
            page.locator('#deploy-cat-pills [data-cat="plane"]').click()
            selector = '#deploy-vehicle-list .ui-portrait-card[data-slug="{}"]'
            expect(page.locator(selector.format(U))).to_have_count(1)
            check("增援仅保留一个 J 型入口", not page.locator(selector.format(OLD)).count()
                  and page.locator(selector.format(J)).count() == 1)
            for slug, (cost, again, guns) in LOADOUTS.items():
                if slug == OLD:
                    continue
                if slug == "US_F15E":
                    # 复飞实扣消耗初始预算，下一组重新开局，避免余额不足时价格变为差额。
                    boot()
                    press("b")
                    page.locator('#deploy-cat-pills [data-cat="plane"]').click()
                card = page.locator(selector.format(slug))
                badge = card.locator(".scv-card-cost-badge")
                expect(badge).to_have_text(f"{cost} 点")
                card.hover()
                tip = page.locator("#deploy-hover-pop")
                expect(tip.locator(".dhp-sub")).to_contain_text(f"部署费用 {cost} 点")
                names = tip.locator(".dhp-wep-name").all_text_contents()
                check(slug + " 增援武器和费用", len(names) == len(guns) and
                      (slug != U or all(str(mm) in label for mm, label in zip([25, 40, 105], names))), names)
                if slug in [U, J, RQ]:
                    snap("增援-" + slug)
                    mouse.move(0, 0)
                    fees = ev("""([s,old])=>{
                      const e=__SCV_ECONOMY__,o={vehicle:{slug:s,channel:'plane'},isFixedWing:true};
                      const q=e.quoteDeployment(o).totalCost,p=e.trySpendForDeployment(o).charged;
                      e.registerFixedWingRtbReady(old,'test-'+s);
                      return [q,p,e.quoteDeployment(o).totalCost];
                    }""", [slug, OLD if slug == J else slug])
                    expect(badge).to_have_text(f"再出动 {again} 点")
                    fees.extend(ev("""slug=>{
                      const e=__SCV_ECONOMY__,o={vehicle:{slug,channel:'plane'},isFixedWing:true};
                      return [e.trySpendForDeployment(o).charged,e.quoteDeployment(o).totalCost];
                    }""", slug))
                    check(slug + " 首购、复飞实扣、资格消费", fees == [cost, cost, again, again, cost], fees)

        def lab():
            for slug in (OLD, U, RQ):
                boot(slug)
                wait("window.__SCAVENGER_AIR_LAB__?.getUnitSummary()?.slug===" + json.dumps(slug))
                snap("试飞-" + slug)
                page.locator("#btn-airlab-collapse").click()
                if slug == RQ:
                    press("2")
                    check("RQ-170 试飞键 2 选择航线", ev("a()==='uav_sweep' && !u().weapons.length"))
                    press("Escape")
                    continue
                check(slug + " 试飞库存与禁用高度切换", ev("g().weapons.map(w=>[w.id,w.ammo])") == LOADOUTS[slug][2]
                      and not page.locator('[data-cmd-key="V"]').count(), ev("g().gunship"))
                for j, (wid, _) in enumerate(LOADOUTS[slug][2]):
                    press(str(j + 1))
                    check(slug + " 试飞切炮 " + wid, ev("a()") == wid)
                    press("Escape")
                press("o")
                press("3")
                check(slug + " 光电第三键按实际挂载生效", ev("g().view && g().weapon") ==
                      ("m102_105" if slug == U else "bushmaster_30"))
                mouse.click(800, 450)
                wait("g().shots > 0")
                check(slug + " 试飞机内击发", ev("g().lastShot.weaponId===g().weapon"), ev("g().lastShot"))
                press("Escape")

        def scout():
            boot()
            ev("m.setCameraView(1750,85,1500,0)")
            invoke_panel("uav-US_RQ170")
            wait("u()?.slug==='US_RQ170'")
            ev("step(940,.1)")
            wait("u().reconEstablished && u().coverage && document.querySelector('[data-uav-action=sweep]')")
            initial = ev("u()")
            check("RQ-170 在位，高空无武装，保留侦察任务", initial["coverage"]["radiusM"] == 1176
                  and initial["reconOnly"] and not initial["weapons"], initial)
            press("v")
            wait("u().coverage?.radiusM===756")
            check("低空半径", ev("u().altitudeMode==='low'"), ev("u().coverage"))
            press("v")
            wait("u().coverage?.radiusM===1176")
            for width in [1280, 960]:
                aspect(width)
                layout("侦察指令布局 " + str(width), 2, width, "[data-uav-action]")
            page.set_viewport_size({"width": 1600, "height": 900})
            ev("m.setCameraView(400,2100,4400,0)")
            mouse.move(800, 430)
            press("Space")
            slots = page.locator("#scv-wheel-host .ui-wheel-slot")
            slots.first.wait_for(state="visible")
            names = slots.all_text_contents()
            check("侦察轮盘含单次航线", any("航线" in w for w in names), names)
            slots.filter(has_text="航线").first.click()
            check("轮盘选择航线", ev("a()==='uav_sweep'"))
            press("Escape")
            page.locator("[data-uav-action=sweep]").first.click()
            mouse.move(305, 450)
            mouse.down()
            mouse.move(1295, 450, steps=24)
            snap("航线预览")
            mouse.up()
            wait("u().reconSweep")
            plan = ev("u().reconSweep")
            check("鼠标拖线大于两公里，首尾有序", plan["lengthM"] > 2000 and plan["end"]["x"] > plan["start"]["x"], plan)
            ev("""()=>{m.setManualLoop(true);window.dest=u().reconSweep.end;window.src=u().reconSweep.start;
              window.visible=p=>m.queryFogAt(p.x,p.z).visible}""")
            check("未飞抵的终点没有实时视野", not ev("visible(dest)"), ev("u()"))
            snap("航线入航")
            trace = ev("""()=>{
              const trace=[];
              for(let k=0;k<460;k++){
                step(5,.1,false);
                const s=u(),r=s.reconSweep;
                trace.push({phase:r?.phase??s.flightState,p:r?.progress,x:s.position.x,z:s.position.z,
                  visible:visible(s.position),first:visible(src),last:visible(dest),old:visible(s.orbitCenter)});
                if(r?.phase==='sweep'&&r.progress>=.48)break;
              }
              step(1);return trace;
            }""")
            check("扫掠至中段，旧区已脱离实时视野", ev("u().reconSweep?.phase==='sweep' && !visible(u().orbitCenter)")
                  and any(t["first"] for t in trace), trace[-1])
            snap("航线扫掠")
            tail = ev("""()=>{
              const trace=[];
              for(let k=0;k<500;k++){
                step(5,.1,false);
                const s=u(),r=s.reconSweep;
                trace.push({phase:r?.phase??s.flightState,p:r?.progress,x:s.position.x,z:s.position.z,
                  visible:visible(s.position),first:visible(src),last:visible(dest),old:visible(s.orbitCenter)});
                if(!r && s.reconEstablished)break;
              }
              step(3);return trace;
            }""")
            trace.extend(tail)
            report["sweepTrace"] = trace
            phases = list(dict.fromkeys(t["phase"] for t in trace))
            check("只扫一次，进度单调，返程后终点不再可见", phases == ["approach", "sweep", "return", "orbit"]
                  and all(i["p"] <= j["p"] for i, j in zip(trace, trace[1:]) if i.get("p") and j.get("p"))
                  and any(t["last"] for t in tail) and not tail[-1]["last"], [phases, tail[-1]])
            check("自动回到原区原半径", ev("u().reconEstablished && visible(u().orbitCenter)") and
                  ev("u().orbitCenter") == initial["orbitCenter"] and ev("u().orbitRadius") == initial["orbitRadius"])
            ev("m.setManualLoop(false)")
            snap("航线归位")
            invoke_panel("uav-sweep")
            wait("u().reconSweep")
            press("x")
            check("X 取消后回到原区", ev("!u().reconSweep || u().reconSweep.phase==='return'"), ev("u().reconSweep"))
            ev("step(950,.1)")
            wait("u().reconEstablished")
            ev("m.assignUavSweep(u().id,src,dest)")
            mouse.click(870, 455, button="right", delay=65)
            wait("!u().reconSweep")
            check("右键改令丢弃旧终点", ev("u().orbitCenter.z>1500"), ev("u().orbitCenter"))
            ev("step(750,.1)")
            wait("u().reconEstablished")
            pad(7)
            pad()
            pad(7)
            pad(7, 1)
            pad()
            check("手柄选择航线", ev("a()==='uav_sweep'"), [ev("a()"), page.locator("#hud-gp-context-bar").inner_text()])
            pad(7)
            pad(7, axis=[1, 0, 0, 0])
            pad()
            check("扳机拖线下令", ev("u().reconSweep?.lengthM>=8"), ev("u().reconSweep"))
            kbm()
            ev("m.setFixedWingFuelRatio(u().id,.001)")
            wait("u()?.bingoLockedRtb")
            check("低油返航中止，拒绝二次扫掠", ev("!u().reconSweep && !m.assignUavSweep(u().id,src,dest).ok"))

        def gunnery():
            boot()
            ev("m.setCameraView(0,85,650,0)")
            invoke_panel("veh-deploy-ac130u")
            wait("g()?.slug==='US_AC130U'")
            press("o")
            wait("g()?.view")
            press("2")
            mouse.click(800, 450)
            wait("g().queue===1")
            check("进场先排队，尚未扣弹", ev("g().shots===0 && g().flight==='approach' && wep()[1]===256"), ev("g().flight"))
            ev("step(690,.1)")
            wait("g().flight==='orbit' && g().impact?.caliberMm===40")
            check("到位只打一发 40 mm", ev("g().shots===1 && wep()[1]===255 && g().weapons[1].magazineRemaining===7"),
                  ev("g().impact"))
            press("Escape")
            scope = ".ui-cmd-wep-card[data-airlab-weapon-id]"
            for width in [960, 1280]:
                aspect(width)
                layout("战术三炮 " + str(width), 3, width, scope)
                check("空投支援与火控面板分离 " + str(width), ev("""()=>{
                  const dock=document.querySelector('#hud-fw-support-dock').getBoundingClientRect();
                  const panel=document.querySelector('#hud-inspector').getBoundingClientRect();
                  return dock.bottom <= panel.top || dock.left >= panel.right
                }"""))
                snap("三炮战术-" + str(width))
                press("o")
                wait("g()?.view")
                layout("光电三炮和停火回正 " + str(width), 5, width, ".gs-controls .gs-key")
                check("光电机型和匣量 " + str(width), "AC-130U" in page.locator(".gs-id").inner_text()
                      and "7/255" in page.locator('[data-act="1"] b').inner_text())
                snap("三炮光电-" + str(width))
                press("Escape")
            aspect(960)
            page.set_viewport_size({"width": 1600, "height": 900})
            mouse.move(800, 425)
            press("Space")
            slots = page.locator("#scv-wheel-host .ui-wheel-slot")
            slots.first.wait_for(state="visible")
            items = [s.strip() for s in slots.all_text_contents()]
            check("轮盘含三种武器和光电", len(items) == 8 and "25 mm" in items[0] and "40 mm" in items[5]
                  and "105 mm" in items[4] and "光电" in items[7], items)
            snap("三炮轮盘")
            slots.nth(4).click()
            wait("a()==='m102_105'")
            press("o")
            wait("g()?.view")
            check("带入轮盘选定的重炮", ev("g().weapon==='m102_105'"))
            pad()
            for button, wid in [(5, "gau12_25"), (5, "bofors_40"), (5, "m102_105"), (4, "bofors_40")]:
                pad(button)
                pad()
                check("肩键循环选炮 " + wid, ev("g().weapon") == wid)
            pad(7)
            wait("g().held")
            ev("m.setManualLoop(true)")
            ev("""()=>{for(let j=0;j<140 && g().weapons[1].magazineRemaining;j++)step(1,.05,false);step(1)}""")
            check("40 mm 打完一匣独立换匣", ev("g().weapons[1].magazineRemaining===0 && wep()[1]===248 && g().status==='换匣中'"),
                  ev("[wep(),g().status,g().weapons[1].cooldownRemaining]"))
            snap("速射炮换匣")
            ev("m.setManualLoop(false)")
            pad()
            pad(5)
            pad()
            pad(7)
            pad()
            wait("wep()[2]===99 && g().impact?.caliberMm===105")
            check("扳机重炮单发，换炮未重置备弹", ev("wep()[0]===300 && wep()[1]===248 && !g().held"), ev("wep()"))
            kbm()
            wait("g().weapons[1].magazineRemaining===8")
            page.locator('.gs-controls [data-act="0"]').click()
            wait("g().weapon==='gau12_25'")
            ev("""async()=>{
              window.h=__SCV_HORDE__;
              await h.waitForAssetsReady(18000);
              for(const t of m.getHeroVehiclesState()) if(t.role!=='fixed_wing') h.setHeroUnitRoe(t.id,'hold');
              await h.spawnPreset({preset:'airbase_default',count:200,focusCenter:{...g().orbit,radiusM:18}});
            }""")
            mouse.move(800, 450)
            mouse.down()
            wait("g().held && wep()[0]<=298")
            mouse.move(818, 450, steps=6)
            mouse.up()
            wait("g().impact?.caliberMm===25 && !g().held")
            snap("机炮命中")
            checkpoint = ev("g().shots")
            page.wait_for_timeout(580)
            check("25 mm 松手停火并触地", ev("g().shots") == checkpoint and ev("wep()[0]>282"), ev("[wep(),g().impact]"))
            wait("h.getCombatStats().killsBySource.fixed_wing>0")
            check("实际战果与迷雾隔离", ev("h.inspectRenderedInstances().leakCount===0"),
                  ev("h.getCombatStats().killsBySource"))
            sfx = ev("keys()")
            required = {key for pair in GUN_AUDIO for key in pair}
            check("三炮击发和弹着音源实际播放", required.issubset(sfx), sfx)
            press("n")
            check("白热", ev("g().mode===1"))
            snap("白热")
            press("n")
            check("黑热", ev("g().mode===2"))
            snap("黑热")
            press("n")
            press("1")
            ev("m.setManualLoop(true)")
            mouse.click(800, 450)
            page.keyboard.down("Shift")
            for digit in ["2", "3"]:
                press(digit)
                mouse.click(805, 450)
            page.keyboard.up("Shift")
            check("光电三种口径分别预留", ev("g().queue===3 && g().weapons.every((w,j)=>w.plannedCount===[18,1,1][j])"),
                  ev("g().weapons.map(w=>[w.id,w.ammo,w.plannedCount])"))
            press("x")
            ev("step(15)")
            check("X 清除待发命令并释放库存", ev("g().queue===0 && g().weapons.every(w=>!w.plannedCount)")
                  and ev("g().shots") == checkpoint)
            press("Escape")
            ev("m.setManualLoop(false)")
            page.locator(scope + "[data-airlab-weapon-id=bofors_40]").first.click()
            check("战术图可选择 40 mm", ev("a()==='bofors_40'"))
            pad(axis=[.3, 0, 0, 0])
            pad()
            hints = page.locator("#hud-gp-context-bar")
            expect(hints).to_contain_text("轻按单发 · 按住连射")
            check("手柄战术 40 mm 提示", "侧射火控" in hints.text_content(), hints.text_content())
            kbm()
            mouse.click(800, 450)
            wait("wep()[1]===247")
            press("Escape")
            before = ev("wep()")
            press("o")
            press("3")
            press("Escape")
            ev("m.setCameraView(0,85,3100,0)")
            page.wait_for_timeout(550)
            ev("m.setCameraView(0,85,175,0)")
            page.wait_for_timeout(550)
            check("镜头升降后库存与三炮挂点仍有效", ev("wep()") == before and len(ev("g().gunship.guns")) == 3,
                  ev("g().gunship"))
            ev("m.setCameraView(0,85,850,0)")
            res = ev("m.deployVehicle('US_AC130_Base',{x:320,z:90})")
            wait("g()?.slug==='US_AC130J'")
            press("o")
            wait("g()?.view")
            press("3")
            check("旧入口部署归并到 J，三炮切双炮不遗留第三槽", res["ok"] and len(ev("wep()")) == 2
                  and ev("g().weapon==='bushmaster_30'") and page.locator(".gs-controls .gs-key").count() == 4,
                  ev("[g().slug,g().weapon,wep()]"))
            press("Escape")
            invoke_panel("veh-deploy-ac130u")
            wait("g()?.slug==='US_AC130U'")
            press("o")
            press("2")
            mouse.move(800, 450)
            mouse.down()
            wait("g().held")
            ev("m.setFixedWingFuelRatio(g().id,.001)")
            wait("!g() && !document.querySelector('.is-gunship-view')")
            mouse.up()
            check("低油返航自动停火退出，不能重入", not ev("m.enterGunshipView()"))

        def film():
            from PIL import Image
            from io import BytesIO

            def capture(frames):
                frames.append(Image.open(BytesIO(page.screenshot())).convert("RGB"))

            def save(frames, name, delay):
                frames[0].save(out / (name + ".gif"), save_all=True, append_images=frames[1:],
                               duration=delay, loop=0, optimize=False, disposal=1)

            boot()
            aspect(960)
            ev("m.setCameraView(50,85,650,0)")
            ev("m.deployVehicle('US_AC130U',{x:50,z:85})")
            wait("g()?.slug==='US_AC130U'")
            ev("step(735,.1)")
            wait("g().flight==='orbit'")
            press("o")
            mouse.move(480, 270)
            ev("""async()=>{
                window.h=__SCV_HORDE__;await h.waitForAssetsReady(18000);
                for(const t of m.getHeroVehiclesState()) if(t.role!=='fixed_wing')h.setHeroUnitRoe(t.id,'hold');
                await h.spawnPreset({preset:'airbase_default',count:450,focusCenter:{x:50,z:85,radiusM:33}});
                m.setManualLoop(true);step(5);
            }""")
            frames, trace = [], []
            for j in range(102):
                if j in (1, 26, 40, 54):
                    press("1" if j == 1 else "3" if j == 54 else "2")
                    mouse.click(414 if j == 1 else 532 if j < 54 else 480, 269)
                if j == 23:
                    press("x")
                row = ev("""()=>{step(2,.025);const q=g();return {
                    gun:q.weapon,shots:q.shots,impact:q.impact,ammo:wep(),recoil:q.gunship.recoil,
                    kills:h.getCombatStats().killsBySource.fixed_wing,leaks:h.inspectRenderedInstances().leakCount}}""")
                trace.append(row)
                capture(frames)
                if j in [18, 40, 71, 79]:
                    frames[-1].save(out / f"击发{j:03d}.png")
            report["fireTrace"] = trace
            hits = sorted({r["impact"]["caliberMm"] for r in trace if r.get("impact")})
            check("录制三炮逐发弹着与余弹一致", hits == [25, 40, 105] and all(
                sum(r["ammo"]) + r["shots"] == 656 for r in trace), [hits, trace[-1]])
            check("录制三炮后坐与命中", all(max(r["recoil"][j] for r in trace) > .01 for j in range(3))
                  and trace[-1]["kills"] > 0 and not any(r["leaks"] for r in trace))
            save(frames, "三炮光电实射", 70)
            press("Escape")

            boot()
            aspect(960)
            ev("m.setCameraView(1700,150,1500,0)")
            ev("m.deployVehicle('US_RQ170',{x:1700,z:150})")
            wait("u()?.slug==='US_RQ170'")
            ev("step(930,.1)")
            wait("u().reconEstablished")
            ev("m.setCameraView(150,1450,5300,0)")
            page.wait_for_timeout(500)
            page.locator("[data-uav-action=sweep]").first.click()
            mouse.move(192, 280)
            mouse.down()
            mouse.move(693, 280, steps=10)
            frames = []
            capture(frames)
            mouse.up()
            wait("u().reconSweep")
            mouse.move(50, 285)
            ev("m.setManualLoop(true)")
            phases = []
            for _ in range(165):
                state = ev("()=>{step(5,.1);return u().reconSweep?.phase??u().flightState}")
                if not phases or state != phases[-1]:
                    phases.append(state)
                capture(frames)
                if state == "orbit":
                    break
            check("录制完整扫掠往返", phases == ["approach", "sweep", "return", "orbit"], [phases, len(frames)])
            save(frames, "航线侦察往返", 80)

        def vault():
            version = "0.9.0"
            file = Path(__file__).resolve().parents[2] / "reports/武器资料库" / f"武器资料库-v{version}.html"
            items = [("AIR-AC130U", "ac-130u", 7), ("UAV-RQ170", "rq-170", 5), ("AIR-AC130J", "ac-130j", 5)]
            for mode, url in [("在线", BASE + "/dev/weapon-vault"), ("离线", file.as_uri())]:
                page.context.set_offline(mode == "离线")
                page.goto(url, wait_until="domcontentloaded", timeout=60000)
                for code, slug, count in items:
                    selector = f'.wv-entry-card[data-id^="WPN-{code}-"]'
                    page.locator(selector).click()
                    page.locator(selector + ".is-selected").wait_for()
                    page.locator('[data-tab="gallery"]').click()
                    gallery = page.locator(".wv-gallery-grid img")
                    expect(gallery).to_have_count(count)
                    for img in gallery.all():
                        img.scroll_into_view_if_needed()
                        img.evaluate("a=>a.decode()")
                    check(mode + "图库解码 " + slug, ev("""async()=>{await document.fonts.ready;
                        return document.querySelector('#wv-hero-media img').naturalWidth>0 &&
                        [...document.fonts].every(f=>f.status!=='error') && [...document.querySelectorAll('.wv-gallery-grid img')].every(i=>i.naturalWidth>0)}"""), count)
                    snap(mode + "-" + slug)
            page.context.set_offline(False)
            for code, slug, count in items:
                page.goto(BASE + "/codex/" + slug, wait_until="domcontentloaded")
                imgs = page.locator(".cx-section img")
                expect(imgs).to_have_count(count, timeout=15000)
                for img in imgs.all():
                    img.scroll_into_view_if_needed()
                    img.evaluate("a=>a.decode()")
                check("百科 " + slug, imgs.count() == count, count)
            page.goto(BASE + "/ui-spec", wait_until="domcontentloaded")
            for state, hint in [("reconSweep", "拖线 · 松开提交"), ("sideHold", "轻按单发 · 按住连射"),
                                ("sidePoint", "单发 · 独立装填")]:
                sample = page.locator(f"[data-ctx-state={state}]")
                sample.wait_for(state="attached")
                sample.evaluate("b=>b.click()")
                demo = page.locator("#v22-gp-context-demo")
                expect(demo).to_contain_text(hint)
                check("活体规范实际切换 " + state, hint in demo.text_content(), demo.text_content())

        def performance():
            boot()
            aspect(960)
            ev("m.setCameraView(0,85,650,0)")
            ev("m.deployVehicle('US_AC130U',{x:0,z:85})")
            wait("g()?.slug==='US_AC130U'")
            ev("step(735,.1)")
            wait("g().flight==='orbit'")
            mouse.move(480, 270)
            ev("""()=>{
              window.frameLog=[];
              let prev=0;
              window.sampleFrames=t=>{
                if(prev) frameLog.push(t-prev);
                prev=t;
                window.sampleId=requestAnimationFrame(sampleFrames);
              };
              window.sampleId=requestAnimationFrame(sampleFrames);
            }""")
            wait("frameLog.length>=20")
            report["frames"] = {}

            def sample(label, action=None):
                ev("frameLog.length=0")
                if action:
                    action()
                wait("frameLog.length>=180", timeout=45000)
                times = ev("frameLog.slice(0,180)")
                order = sorted(times)
                stats = dict(count=len(order), medianMs=round(order[89], 2), p95Ms=round(order[170], 2),
                             maxMs=round(max(order), 2), over50Ms=sum(t > 50.01 for t in order),
                             shots=ev("g().shots"), view=ev("g().view"), mode=ev("g().mode"))
                report["frames"][label] = stats
                print(label, stats, flush=True)

            sample("战术驻区")
            sample("首次光电", lambda: press("o"))
            check("采样进入光电", ev("g().view && g().mode===0"))
            sample("首次白热", lambda: press("n"))
            check("采样白热", ev("g().mode===1"))
            press("1")
            sample("白热持续开火", mouse.down)
            mouse.up()
            check("采样有实际击发", ev("g().shots>=2 && !g().held"), ev("g().shots"))
            sample("停火", lambda: press("x"))
            sample("退出光电", lambda: press("Escape"))
            ev("cancelAnimationFrame(window.sampleId)")
            check("采样恢复战术视野", ev("!g().view && !g().held && !g().queue"))

        def audio():
            # 只在录音页旁路接取实际混音，关闭页面后移除录音探针。
            import base64
            from 验证AC130J光电切换 import RECORD
            from contextlib import closing
            with closing(b.new_page(viewport={"width": 1600, "height": 900})) as sound:
                sound.on("pageerror", lambda exc: report["errors"].append(str(exc)))
                sound.on("console", lambda msg: report["errors"].append(msg.text) if msg.type == "error" else None)
                sound.add_init_script(RECORD)
                wait_for_map(sound, "/play?hordePop=0&noboot=1&aspect=16:9")
                sound.evaluate("""async()=>{
                  window.m=__SCV_MAP__;window.g=()=>m.getGunshipState();
                  await m.waitForFullPrecision();await m.waitForBootCurtainDismissed();
                  m.setCameraView(0,85,650,0);m.deployVehicle('US_AC130U',{x:0,z:85});
                }""")
                sound.wait_for_function("g()?.slug==='US_AC130U'")
                sound.evaluate("""()=>{m.setManualLoop(true);
                  try { for(let j=0;j<730;j++)m.stepSimAndRender(.1,performance.now()/1000,j===729); }
                  finally { m.setManualLoop(false); }
                }""")
                sound.wait_for_function("g().flight==='orbit'")
                sound.keyboard.press("o")
                sound.wait_for_function("g().view && window.mic && rec.context.state==='running'")
                sound.mouse.move(800, 450)
                sound.wait_for_timeout(900)
                sound.evaluate("mic.start()")
                sound.wait_for_timeout(300)
                sound.keyboard.press("1")
                sound.mouse.down()
                sound.wait_for_function("g().shots>=3")
                sound.mouse.up()
                sound.wait_for_function("g().impact?.caliberMm===25")
                sound.wait_for_timeout(900)
                sound.keyboard.press("2")
                sound.mouse.down()
                sound.wait_for_function("g().weapons[1].ammo<=254")
                sound.mouse.up()
                sound.wait_for_function("g().impact?.caliberMm===40")
                sound.wait_for_timeout(1200)
                sound.keyboard.press("3")
                sound.mouse.click(800, 450)
                sound.wait_for_function("g().impact?.caliberMm===105")
                sound.wait_for_timeout(2200)
                data = sound.evaluate("saveMix()")
                payload = base64.b64decode(data.pop("audio"))
                (out / "三炮光电实机.webm").write_bytes(payload)
                data["ammo"] = sound.evaluate("g().weapons.map(w=>w.ammo)")
                data["events"] = sound.evaluate("m.getAirAudioTelemetry().recentEvents")
                report["mix"] = data
                events = [e["key"] for e in data["events"] if e["played"]]
                check("光电混音存在非空的真实发声记录", len(payload) > 8192 and len(data["sources"]) >= 12, len(payload))
                for j, (fire, hit) in enumerate(GUN_AUDIO):
                    count = TRIPLE[j][1] - data["ammo"][j]
                    check(TRIPLE[j][0] + " 逐发对应一次击发与一次弹着",
                          events.count(fire) == events.count(hit) == count > 0, count)
            page.bring_to_front()

        def follow():
            boot()
            ev("m.setCameraView(0,85,680,0)")
            invoke_panel("veh-deploy-ac130u")
            wait("g()?.slug==='US_AC130U'")
            ev("step(730,.1)")
            wait("g().flight==='orbit'")
            press("g")
            wait("i.getState().followUnitId===g().id")
            weapon = page.locator(".ui-cmd-wep-card[data-airlab-weapon-id=bofors_40]").first
            for key in ["Escape", "t"]:
                weapon.click()
                wait("i.getState().gamepad.pausedFollowUnitId===g().id")
                check("瞄准期间暂停跟随 " + key, ev("!i.getState().followUnitId && i.getState().followModeActive"))
                press(key)
                wait("i.getState().mode==='play' && !i.getState().gamepad.pausedFollowUnitId")
                if key == "Escape":
                    check("普通取消瞄准恢复跟随", ev("i.getState().followUnitId===g().id"))
                else:
                    wait("!g()")
                    check("撤离时不重新抓回镜头", ev("!i.getState().followUnitId && !i.getState().followModeActive"))
            invoke_panel("uav-US_RQ170")
            wait("u()?.slug==='US_RQ170'")
            press("g")
            wait("i.getState().followUnitId===u().id")
            page.locator("[data-uav-action=sweep]").first.click()
            wait("i.getState().gamepad.pausedFollowUnitId===u().id")
            ev("m.setFixedWingFuelRatio(u().id,.001)")
            wait("u()?.bingoLockedRtb && i.getState().mode==='play' && !i.getState().gamepad.pausedFollowUnitId")
            check("低油撤销航线编辑和跟随", ev("!i.getState().followModeActive && !i.getState().followUnitId && !a()"))

        def sortie():
            # 使用正式增援按钮。跳过等待的墙钟时间，返航、入库、整备和扣点都由战场推进。
            for slug in [U, J, RQ]:
                boot()
                ev("""id=>{
                  window.slug=id;
                  window.spent=()=>__SCV_ECONOMY__.getSnapshot().totalSpent;
                  window.air=()=>slug==='US_RQ170'?u():g();
                  window.cd=()=>m.getFixedWingRearmCooldown(slug);
                  window.fee=()=>__SCV_ECONOMY__.quoteDeployment({vehicle:{slug,channel:'plane'},isFixedWing:true}).totalCost;
                }""", slug)
                price, rearm, _ = LOADOUTS[slug]
                for cycle, amount in enumerate([price, rearm]):
                    ev("m.setCameraView(0,85,650,0)")
                    before = ev("spent()")
                    press("b")
                    page.locator('#deploy-cat-pills [data-cat="plane"]').click()
                    card = page.locator(f'#deploy-vehicle-list .ui-portrait-card[data-slug="{slug}"]')
                    expect(card.locator(".scv-card-cost-badge")).to_have_text(("再出动 " if cycle else "") + str(amount) + " 点")
                    card.click()
                    wait("m.getDeployPickState().activeSlug===slug")
                    mouse.click(800, 450)
                    wait("air()?.slug===slug")
                    charged = ev("spent()") - before
                    check(slug + (" 实际复飞" if cycle else " 实际首飞"),
                          charged == amount and ev("fee()") == price, [amount, charged, ev("air().id")])
                    if cycle:
                        break
                    ev("step(840,.1)")
                    wait("air()?.flight==='orbit' || air()?.flightState==='orbit'")
                    press("t")
                    cool = ev("""()=>{
                      for(let j=0;j<400 && !cd();j++)step(5,.1,false);
                      step(1);return cd();
                    }""")
                    check(slug + " 真实离场触发整备和复飞资格", cool and cool["remainSec"] > 0 and ev("fee()") == rearm, cool)
                    old = OLD if slug == J else slug
                    blocked = ev("id=>m.deployVehicle(id,{x:0,z:85})", old)
                    check(old + " 整备期拒绝重复出动且不扣费",
                          blocked.get("rearming") and ev("spent()") == before + price and ev("fee()") == rearm, blocked)
                    ev("step(Math.ceil(cd().remainSec*10)+3,.1)")
                    wait("!cd()")

        cases = {case.__name__: case for case in (
            performance, follow, lab, armory, economy, sortie, scout, gunnery, film, vault, audio,
        )}
        try:
            for scene in scenes:
                cases[scene]()
            check("浏览器无报错", not report["errors"], report["errors"])
            report["passed"] = True
        except Exception:
            snap("异常现场")
            print("错误", report["errors"][:5], flush=True)
            raise
        finally:
            (out / "检查记录.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf8")
            b.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--channel", default="chrome")
    parser.add_argument("--scenes", nargs="+", default=[
        "performance", "follow", "lab", "armory", "economy", "sortie", "scout", "gunnery", "film", "vault", "audio",
    ])
    args = parser.parse_args()
    run(args.out_dir, args.scenes, args.channel)
