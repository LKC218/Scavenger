"""第四、五批固定翼的武器库、部署、再出动、单机试飞及可见挂点对账。"""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from 验证无人机图鉴实机 import BASE, wait_for_map

CASES = {
    "US_AV8B_NightAttack": (135, 30, "av8b_hydra70", 70, 10, "av8b_gau12", 25),
    "US_AV8B_Plus": (190, 42, "av8b_agm65h", 4, 4, "av8b_gau12", 25),
    "US_F16block52": (265, 58, "f16c_mk82se", 12, 12, "f16_m61", 51),
    "US_F16block70": (300, 66, "f16v_gbu54", 8, 8, "f16_m61", 51),
}


FIFTH_CASES = {
    "US_FA18C": (275, 61, "fa18c_zuni127", 32, 8, "fa18_m61", 58),
    "US_FA18D": (365, 80, "fa18d_gbu55", 4, 4, "fa18_m61", 58),
    "US_F35A": (280, 62, "f35a_gbu53", 8, 8, "f35a_gau22", 18),
    "US_F35B": (305, 67, "f35b_gbu53", 3, 4, "f35b_gbu55", 1),
}
SIXTH_CASES = {
    "US_B52H": (350, 77, "b52h_mk82", 45, 63, "b52h_mk84", 18),
    "US_B2": (650, 143, "b2_gbu56", 16, 16),
    "US_F117": (240, 53, "f117_gbu56", 2, 2),
    "US_F15EX": (425, 94, "f15ex_gbu54", 9, 11, "f15ex_gbu56", 2, "f15ex_m61", 94),
}
EIGHTH_CASES = {
    "US_F15C": (270, 59, "f15c_m61", 94, 0),
    "US_F16CJ": (330, 73, "f16cj_m61", 51, 0),
    "US_F22": (345, 76, "f22_gbu53", 4, 5, "f22_gbu55", 1, "f22_m61", 48),
}
BATCHES = {4: CASES, 5: FIFTH_CASES, 6: SIXTH_CASES, 8: EIGHTH_CASES}
INTERNAL = {"US_F35A", "US_F35B", "US_B2", "US_F117", "US_F22"}
NO_STOCK = (INTERNAL - {"US_F117"}) | {"US_F15C", "US_F16CJ"}
LABELS = {"gau12":"GAU-12", "gau22":"GAU-22", "m61":"M61", "gbu53":"GBU-53", "gbu55":"GBU-55",
          "gbu54":"GBU-54", "gbu56":"GBU-56", "mk82":"Mk.82", "mk84":"Mk.84"}


def armament(case):
    pairs = case[2:4] + case[5:]
    return [[wid, n, n] for wid, n in zip(pairs[::2], pairs[1::2], strict=True)]


def run(out, scenes, batch=4):
    cases = BATCHES[batch]
    out.mkdir(exist_ok=True, parents=True)
    report = {"checks": [], "errors": [], "passed": False}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page(viewport=dict(width=1600, height=900))
        page.set_default_timeout(15000)
        page.on("pageerror", lambda e: report["errors"].append(str(e)))
        page.on("console", lambda m: report["errors"].append(m.text) if m.type == "error" else None)
        ev = page.evaluate

        def record(name, slug, ok, data, snap=False):
            print(name, slug, ok, str(data)[:320], flush=True)
            report["checks"].append(dict(name=name, slug=slug, passed=ok, data=data))
            assert ok, data
            if snap:
                page.screenshot(path=out / (name + "-" + slug + ".png"))

        try:
            if "armory" in scenes:
                page.goto(BASE + "/armory?unit=US_AV8B_NightAttack", wait_until="domcontentloaded")
                page.wait_for_function("window.__SCV_APP__?.getArmoryState().total>0", timeout=60000)
                for slug, case in cases.items():
                    price = case[0]
                    ev("slug=>__SCV_APP__.selectVehicle(slug,{syncUrl:true,scroll:true})", slug)
                    page.locator("#armory-loading").wait_for(state="hidden")
                    stage = ev("__SCV_APP__.getArmoryState().stage")
                    if not page.locator("#armory-dossier").is_visible():
                        page.locator("#archive-more").click()
                    cost = int(page.locator("#armory-hero-cost-val").text_content())
                    expect(page.locator(f'.armory-grid-card[data-slug="{slug}"] .armory-grid-cost')).to_have_text(f"{price} 点")
                    rows = page.locator("#armory-dossier .ui-vd-wep").evaluate_all(
                        "els=>els.map(el=>[el.dataset.airlabWeaponId,+el.dataset.ammo,+el.dataset.maxAmmo])")
                    page.wait_for_timeout(450)
                    pylons = stage["tacticalPylons"]
                    pylon_ok = (pylons is None) if (cases[slug][4] == 0 and slug in NO_STOCK) else (
                        pylons is not None and pylons["mounts"] == cases[slug][4] and (pylons["hiddenTriangles"] == 0) == (slug in NO_STOCK)
                    )
                    record("武器库", slug, cost == price and stage["meshCount"] > 0 and rows == armament(case) and pylon_ok,
                           dict(meshes=stage["meshCount"], weapons=rows, cost=cost, pylons=pylons), True)
            if "deploy" in scenes:
                wait_for_map(page, "/play?fastboot=1&aspect=16:9")
                page.keyboard.press("b")
                page.locator('#deploy-cat-pills [data-cat="plane"]').click()
                for slug, case in cases.items():
                    price, again = case[:2]
                    if slug in {"US_F16block52","US_F35A","US_B2","US_F117","US_F22"}:
                        # 两组各用一局初始预算，确保能核实真实扣款和再出动资格。
                        page.reload(wait_until="domcontentloaded")
                        page.wait_for_function("window.__SCV_MAP__?.isCoreReady?.()", timeout=90000)
                        page.locator("#scv-boot-curtain").wait_for(state="hidden", timeout=90000)
                        page.keyboard.press("b")
                        page.locator('#deploy-cat-pills [data-cat="plane"]').click()
                    card = page.locator(f'#deploy-vehicle-list .ui-portrait-card[data-slug="{slug}"]')
                    badge = card.locator(".scv-card-cost-badge")
                    expect(badge).to_have_text(f"{price} 点")
                    card.hover()
                    tip = page.locator("#deploy-hover-pop")
                    expect(tip.locator(".dhp-sub")).to_contain_text(f"部署费用 {price} 点")
                    names = tip.locator(".dhp-wep-name").all_text_contents()
                    weapons = armament(case)
                    record("增援", slug, len(names)==len(weapons) and all(
                        LABELS[wid.split("_")[-1]] in names[j] for j,(wid,_,_) in enumerate(weapons) if batch in (6, 8) or j==1),
                           dict(names=names, badge=badge.inner_text()), True)
                    page.mouse.move(0, 0)
                    fees = ev("""slug=>{
                      const e=__SCV_ECONOMY__,order={vehicle:{slug,channel:'plane'},isFixedWing:true};
                      const quote=e.quoteDeployment(order).totalCost, paid=e.trySpendForDeployment(order).charged;
                      e.registerFixedWingRtbReady(slug,'check-'+slug);
                      return [quote,paid,e.quoteDeployment(order).totalCost];
                    }""", slug)
                    expect(badge).to_have_text(f"再出动 {again} 点")
                    fees.append(ev("slug=>__SCV_ECONOMY__.trySpendForDeployment({vehicle:{slug,channel:'plane'},isFixedWing:true}).charged",slug))
                    record("实扣与复飞", slug, fees == [price,price,again,again], fees)
            if "lab" in scenes:
                for slug, case in cases.items():
                    mounts = case[4]
                    wait_for_map(page, f"/play?mode=air-lab&unit={slug}&aspect=16:9")
                    page.wait_for_function("slug=>window.__SCAVENGER_AIR_LAB__?.getUnitSummary()?.slug===slug",arg=slug,timeout=60000)
                    ev("__SCV_MAP__.waitForFullPrecision()")
                    ev("window.lab=__SCAVENGER_AIR_LAB__;window.m=__SCV_MAP__;window.s=()=>m.getTacticalAirState(lab.getUnitSummary().id);void 0")
                    expect(page.locator("[data-airlab-group=weapons]")).to_be_visible()
                    expect(page.locator("[data-airlab-group=tracer]")).to_have_count(0)
                    data = ev("""()=>({weapons:lab.getWeaponsState().map(w=>[w.id,w.ammo,w.maxAmmo]),
                        mounts:s()?.mounts?.filter(p=>p.visible&&p.weaponId!=='designation_pod')?.length,
                        internal:s().mounts.filter(p=>p.internal).length,stock:s()?.hiddenStock, id:lab.getUnitSummary().id})""")
                    record("试飞", slug, data["weapons"] == armament(case) and data.get("mounts")==mounts
                           and (data["stock"]==0)==(slug in NO_STOCK)
                           and data["internal"]==(mounts if slug in INTERNAL else 45 if slug=="US_B52H" else 0), data, True)
                    if batch in (6, 8):
                        # 试飞台默认对准地面靶场。单独检查近景跟拍，避免只拍到面板和名牌。
                        pose = ev("""async span=>{
                            const {projectAirAnchorToGroundFocus}=await import('/src/交互系统/镜头控制.mjs');
                            m.setManualLoop(true);
                            const [x,y,z]=s().position;
                            const focus=projectAirAnchorToGroundFocus({x,y,z,role:'fixed_wing'});
                            await m.setCameraView(focus.x,focus.z,span,0);
                            m.stepSimAndRender(.001,performance.now()/1000,true);
                            return {x,y,z,view:m.getCameraState()};
                        }""", 165 if slug in ("US_B52H","US_B2") else 95)
                        record("近景", slug, pose["y"]>0 and pose["view"]["span"]<=165, pose, True)
                        ev("m.setManualLoop(false)")
                    for key, (wid, _, _) in enumerate(armament(case), 1):
                        page.keyboard.press(str(key))
                        page.wait_for_function("id=>__SCV_INTERACTION__.getActiveAirStrikeSpec()?.id===id",arg=wid,timeout=3000)
                        page.keyboard.press("Escape")
                        page.wait_for_function("!__SCV_INTERACTION__.getActiveAirStrikeSpec()",timeout=2500)
                    record("试飞键盘", slug, ev("s().weapons.every(w=>w.ammo===w.maxAmmo)&&!s().activeStrike"),
                           armament(case))
                wait_for_map(page, "/play?mode=air-lab&unit=US_A10&aspect=16:9")
                page.wait_for_function("window.__SCAVENGER_AIR_LAB__?.getUnitSummary()?.slug==='US_A10'",timeout=60000)
                expect(page.locator("[data-airlab-group=tracer]")).to_be_visible()
                expect(page.locator("[data-airlab-group=weapons]")).to_have_count(0)
                ev("window.lab=__SCAVENGER_AIR_LAB__;window.m=__SCV_MAP__;void 0")
                before = ev("lab.getWeaponsState().find(w=>w.id==='gau8_30mm').ammo")
                page.keyboard.press("1")
                page.wait_for_function("__SCV_INTERACTION__.getActiveAirStrikeSpec()?.id==='gau8_30mm'",timeout=3000)
                page.mouse.click(800,450)
                after = ev("""()=>{
                  for(let k=0;k<1400;k++){
                    m.stepSimAndRender(.05,performance.now()/1000,false);
                    if(lab.getWeaponsState().find(w=>w.id==='gau8_30mm').ammo<1150)break;
                  }
                  m.stepSimAndRender(.05,performance.now()/1000,true);
                  return lab.getWeaponsState().find(w=>w.id==='gau8_30mm').ammo;
                }""")
                record("混编与机炮扫射","US_A10",before>after>=0,dict(before=before,after=after),True)
            if "vault" in scenes:
                version = {4:"0.6.0",5:"0.7.0",6:"0.8.0",8:"0.10.0"}[batch]
                file=Path(__file__).resolve().parents[2] / "reports/武器资料库" / f"武器资料库-v{version}.html"
                for name, url in [("活体",BASE+"/dev/weapon-vault"),("离线",file.as_uri())]:
                    page.context.set_offline(name=="离线")
                    page.goto(url,wait_until="domcontentloaded",timeout=45000)
                    codes = ("AV8BNA","AV8BPLUS","F16C52","F16V70") if batch==4 else ("FA18C","FA18D","F35A","F35B")
                    if batch==6:
                        codes = ("B52H","B2","F117","F15EX")
                    elif batch==8:
                        codes = ("F15C","F16CJ","F22")
                    for code in codes:
                        card=page.locator(f'.wv-entry-card[data-id^="WPN-AIR-{code}-"]')
                        card.click()
                        page.wait_for_function("code=>document.querySelector('.wv-entry-card.is-selected')?.dataset.id.includes(code)",
                                               arg=code,timeout=5000)
                        page.locator('[data-tab="gallery"]').click()
                        gallery=page.locator(".wv-gallery-grid img")
                        expect(gallery).to_have_count(5 if batch in (6, 8) else 6)
                        for img in gallery.all():
                            img.scroll_into_view_if_needed()
                            img.evaluate("a=>a.decode()")
                        state=ev("""async()=>{await document.fonts.ready;
                            return {title:document.querySelector('.wv-hero-title').textContent,
                            cover:document.querySelector('#wv-hero-media img')?.naturalWidth,
                            photos:[...document.querySelectorAll('.wv-gallery-grid img')].map(a=>a.naturalWidth),
                            fontErrors:[...document.fonts].filter(f=>f.status==='error').length}}""")
                        record(name+"图鉴",code,bool(state["cover"]) and all(state["photos"]) and not state["fontErrors"],
                               state,code==codes[-1])
                    page.context.set_offline(False)
                if batch in (6, 8):
                    codex_slugs = ("b-52h","b-2","f-117","f-15ex") if batch==6 else ("f-15c","f-16cj","f-22")
                    for slug in codex_slugs:
                        page.goto(BASE+"/codex/"+slug,wait_until="domcontentloaded")
                        photos=page.locator(".cx-section img")
                        expect(photos).to_have_count(5)
                        for img in photos.all():
                            img.scroll_into_view_if_needed()
                            img.evaluate("node=>node.decode()")
                        sizes=photos.evaluate_all("nodes=>nodes.map(n=>n.naturalWidth)")
                        record("玩家百科",slug,all(sizes),sizes)
            if "spec" in scenes:
                page.goto(BASE+"/ui-spec",wait_until="domcontentloaded",timeout=60000)
                for key, text in [("bombLine","拖线布弹"),("bombPlan","提交计划")]:
                    button=page.locator(f'[data-ctx-state="{key}"]')
                    button.wait_for(state="attached")
                    button.evaluate("b=>b.click()")
                    expect(page.locator("#v22-gp-context-demo")).to_contain_text(text)
                    record("手柄规范",key,True,{"label":text})
            assert not report["errors"], report["errors"]
            report["passed"] = True
        except Exception as exc:
            report["errors"].append(str(exc))
            page.screenshot(path=out / "未通过.png")
            raise
        finally:
            (out / "验收.json").write_text(json.dumps(report, ensure_ascii=False, indent=2),encoding="utf8")
            browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir",type=Path,required=True)
    parser.add_argument("--scenes",nargs="+",default=["armory","deploy","lab","vault","spec"],choices=["armory","deploy","lab","vault","spec"])
    parser.add_argument("--batch", type=int, choices=list(BATCHES), default=4)
    args = parser.parse_args()
    run(args.out_dir,args.scenes,args.batch)
