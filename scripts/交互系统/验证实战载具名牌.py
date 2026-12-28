"""在唯一主服务验证 F/G/02 标注，使用公开调测句柄布置陆空编队并保留原生像素实机画面。"""
import argparse
import json
import math
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8800"
M1, AH, A10 = "US_M1A2_01", "US_AH64D_01", "US_A10C_01"
MH, AT, LAV, M2 = "US_MH47_01", "US_STRYKER_ATGM_01", "US_LAV25_01", "US_M2A3_01"
TEAM = [MH, AT, M1, LAV, M2, AH]
CROP = {"x": 444, "y": 248, "width": 712, "height": 396}


def frames(page, count=3):
    page.evaluate("""n => new Promise(resolve => {
        function step() { if (--n > 0) requestAnimationFrame(step); else resolve() }
        requestAnimationFrame(step);
    })""", count)


def tick(page, dt=.016):
    page.evaluate("dt => __SCV_MAP__.stepSimAndRender(dt)", dt)


def view(page, x, z, span, yaw=0):
    page.evaluate("""([x,z,span,yaw]) =>
        __SCV_INTERACTION__.setView({focus:{x,z},span,yaw,immediate:true})""", [x,z,span,yaw])


def select(page, *ids):
    page.evaluate("ids => __SCV_INTERACTION__.setSelection(ids)", list(ids))


def position(page, points):
    page.evaluate("""points => {
        for (const [id, x, z, y] of points) {
            if (!__SCV_MAP__.resetHeroVehiclePos(id,x,z,y)) throw Error(id);
        }
    }""", points)


def audit(page):
    return page.evaluate("""() => {
        const marks = __SCV_MAP__.getVehicleMarkState();
        const models = __SCV_MAP__.getVehicleMarkState({modelsOnly:true});
        const surface = document.querySelector('.scv-nameplate-host');
        const host = surface.getBoundingClientRect();
        const nodes = __SCV_INTERACTION__.getState().overlay.nodes.flatMap(n=>n.unitIds);
        const overlaps = (a,b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
        const boxes = [];
        const visible = [...document.querySelectorAll('.ground-mark.vehicle-mark')].filter(e=>e.getClientRects().length);
        if (visible.length !== marks.length) throw Error('标注数据和 DOM 数量不符');
        for (const mark of marks) {
            const el = visible.find(e=>e.dataset.unitId===mark.id);
            const r = el.getBoundingClientRect();
            const box = {l:r.left-host.left,t:r.top-host.top,r:r.right-host.left,b:r.bottom-host.top};
            if (nodes.includes(mark.id)) throw Error('机身重复图标 '+mark.id);
            if (box.l<0 || box.t<0 || box.r>host.width || box.b>host.height) throw Error('越界 '+mark.id);
            if (Math.abs(box.l-mark.box.l)>1 || Math.abs(box.t-mark.box.t)>1 ||
                box.r>mark.box.r+1 || box.b>mark.box.b+1) throw Error('实测尺寸越过布局预算 '+JSON.stringify({mark,box}));
            if (boxes.some(b=>overlaps(b,box))) throw Error('名牌叠字 '+mark.id);
            if (models.some(m=>overlaps(m,box))) throw Error('遮住模型 '+mark.id);
            if (mark.selectionStyle === 'double-arrow' && !mark.selectionBounds) throw Error('选中标记未提供顶部双箭头占位 '+mark.id);
            boxes.push(box);
        }
        return marks;
    }""")


def capture(page, path, scene, crop=True):
    labels = audit(page)
    page.screenshot(path=path / (scene + ".png"))
    if crop:
        page.screenshot(path=path / (scene + "-局部.png"), clip=CROP)
    return labels


def record(page, path):
    """从逐帧的 Playwright 原生截图直接编码，不放大名牌或插帧。"""
    import imageio_ffmpeg
    args = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y", "-f", "image2pipe",
            "-framerate", "24", "-vcodec", "png", "-i", "pipe:0", "-an", "-c:v", "libx264",
            "-crf", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(path / "跟随与变焦.mp4")]
    with subprocess.Popen(args, stdin=subprocess.PIPE) as encoder:
        try:
            for n in range(120):
                if n in (0, 38, 76):
                    select(page, *{0:[MH],38:[AT],76:TEAM}[n])
                t = (1-math.cos(math.pi*n/119))/2
                view(page, -46+3*t, 37, 122+76*t, .16*math.sin(math.pi*t))
                tick(page, 1/24)
                rows = audit(page)
                assert any(row["id"] == (AT if 38 <= n < 76 else MH) for row in rows)
                encoder.stdin.write(page.screenshot(clip={"x":324,"y":176,"width":952,"height":540}))
        finally:
            encoder.stdin.close()
        assert encoder.wait() == 0


def run(pw, channel, path, video):
    errors = []
    browser = pw.chromium.launch(channel=channel, headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width":1600,"height":900}, device_scale_factor=1)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("response", lambda res: errors.append(res.url) if res.status >= 400 and
            res.request.resource_type in ("script","stylesheet") else None)
    page.goto(BASE + "/play", wait_until="domcontentloaded")
    page.wait_for_function("""() => window.__SCV_MAP__?.isCoreReady() &&
        !__SCV_MAP__.isBootCurtainVisible() && window.__SCV_INTERACTION__""", timeout=90000)
    ev = page.evaluate
    ev("document.fonts.ready")
    frames(page)
    result = {"browser":browser.version, "errors":errors}
    view(page,-47,85,135)
    frames(page)
    result["初始"] = audit(page)
    assert {row["id"] for row in result["初始"]} >= {M1, AH}
    box = page.locator('.ground-mark[data-field-slot="2"]').bounding_box()
    x,y = box["x"]+10,box["y"]+10
    page.mouse.move(x,y)
    frames(page,8)
    assert ev("()=>__SCV_INTERACTION__.getState().hoveredUnitId") == AH
    page.mouse.click(x,y)
    frames(page)
    assert ev("()=>__SCV_INTERACTION__.getState().selectedIds") == [AH]
    page.mouse.move(6,200)
    frames(page)
    page.keyboard.down("Shift")
    page.locator('.ground-mark[data-field-slot="1"]').click(timeout=4000)
    page.keyboard.up("Shift")
    assert set(ev("()=>__SCV_INTERACTION__.getState().selectedIds")) == {M1,AH}
    page.mouse.move(6,200)
    page.keyboard.press("F5")
    frames(page)
    assert not audit(page)
    page.keyboard.press("F5")
    frames(page)
    assert audit(page)
    page.keyboard.press("F8")
    page.locator('[data-tab-id="vehicle-air"]').click(timeout=6000)
    page.get_by_text("图纸引注 / 六角编号 / 主选折叠", exact=True).wait_for(timeout=5000)
    page.keyboard.press("F8")
    frames(page)
    select(page, M1)
    view(page,-47,85,460)
    frames(page)
    assert [m["id"] for m in audit(page)] == [M1]
    node = next(n for n in ev("()=>__SCV_INTERACTION__.getState().overlay.nodes") if AH in n["unitIds"])
    page.mouse.click(node["x"],node["y"])
    frames(page)
    assert ev("()=>__SCV_INTERACTION__.getState().selectedIds") == [AH]
    page.mouse.move(6,200)
    for span in (651,2400):
        view(page,0,85,span)
        frames(page)
        assert not audit(page) and ev("()=>__SCV_INTERACTION__.getState().overlay.iconCount") > 0
    print(channel, "点选、悬停、Shift 多选、HUD、面板、远近视距通过", flush=True)
    ev("()=>__SCV_MAP__.setManualLoop(true)")
    for slug in ["US_MH47","US_STRYKER_ATGM","US_LAV25","US_M2A3"]:
        deployed = ev("async slug=>(await __SCV_MAP__.deployVehicle(slug,null,{inboundMode:'instant'})).ok",slug)
        assert deployed, slug
    tick(page)
    # 实战机场跑道。上方旋翼和下方地面车在同一镜头内，使用正常渲染路径。
    page.mouse.move(16,250)
    frames(page,4)
    page.mouse.move(32,240)
    position(page,[(M1,-18,50,0),(AH,-22,40,28),(MH,-53,55,29),
                   (AT,-40,44,0),(LAV,-69,46,0),(M2,-40,57,0)])
    select(page,MH)
    view(page,-52,31,135)
    for _ in range(22):
        tick(page,.04)
    page.wait_for_function("""()=>!document.querySelector('#hud-top-toast.is-visible')""", timeout=12000)
    result["旋翼"] = capture(page,path,"01-旋翼与编号")
    assert any(m["id"] == MH and not m["compact"] for m in result["旋翼"])
    select(page,AT)
    view(page,-46,34,158)
    tick(page)
    result["地面"] = capture(page,path,"02-反坦克车")
    assert any(m["id"] == AT and "Stryker" in m["full"] for m in result["地面"])
    if video:
        record(page,path)
    select(page,*TEAM)
    view(page,-43,35,215)
    tick(page)
    result["多选"] = capture(page,path,"03-陆空多选")
    assert len(result["多选"]) >= 6
    print(channel, "实战截图与陆空多选通过", flush=True)
    counts = []
    for aspect,w,h,internal in [("16:9",1600,900,960),("21:9",2560,1080,1280),("16:9",1024,576,960)]:
        page.set_viewport_size({"width":w,"height":h})
        ev("key=>__SCV_MAP__.setAspectProfile(key)",aspect)
        frames(page)
        tick(page)
        camera = ev("()=>__SCV_MAP__.getCameraState()")
        assert [camera["w"],camera["h"]] == [internal,540],camera
        for span in [135,190,260,261,460,650]:
            for turn in range(8):
                view(page,-43,37,span,turn*math.pi/4)
                marks = audit(page)
                assert any(m["id"] == MH for m in marks), (w,span,turn,marks)
                counts.append(len(marks))
    result["旋转变焦"] = {"组数":len(counts),"标注检查次数":sum(counts),"最少同屏标注":min(counts)}
    print(channel, result["旋转变焦"], flush=True)
    select(page,M1,A10)
    ev("()=>__SCV_MAP__.setFixedWingFuelRatio('US_A10C_01',.05)")
    tick(page)
    x,y,z = ev("()=>__SCV_MAP__.getHeroVehiclesState().find(u=>u.id==='US_A10C_01').position")
    view(page,x,z-.9*y,165)
    tick(page)
    result["低油"] = capture(page,path,"04-返航折叠",False)
    assert any(m["folded"] and 'BINGO' in m["full"] for m in result["低油"])
    page.locator('.ground-mark .more').first.click(timeout=4000)
    tick(page)
    assert ev("()=>__SCV_INTERACTION__.getState().primaryUnitId") == A10
    assert set(ev("()=>__SCV_INTERACTION__.getState().selectedIds")) == {M1,A10}
    line = page.locator("#unit-detail-card .vehicle-states")
    assert line.is_visible() and all(key in line.text_content() for key in ['返航','高度','BINGO'])
    page.keyboard.press("Escape")
    assert not line.is_visible()
    select(page,A10)
    page.mouse.move(6,200)
    view(page,x,z-.9*y,155)
    tick(page)
    result["换行"] = audit(page)
    assert any(m["rows"] == 2 for m in result["换行"])
    page.set_viewport_size({"width":1600,"height":900})
    frames(page)
    view(page,x,z-.9*y,155)
    tick(page)
    result["返航"] = capture(page,path,"05-固定翼低油")
    page.goto(BASE + "/ui-spec", wait_until="domcontentloaded")
    page.wait_for_selector("#vehicle-mark-demo .vehicle-mark", timeout=15000)
    for mode in ["idle","selected","busy"]:
        page.locator(f'[data-vm="{mode}"]').click()
        assert page.locator("#vehicle-mark-demo .vehicle-mark:visible").count() == 3
    page.locator("#vehicle-mark-demo .more").first.click()
    assert "维修待命" in page.locator("#vehicle-mark-summary").inner_text()
    result["长文本"] = ev("""async () => {
        const {planVehicleMark} = await import('/src/界面规范/制图终端/载具标注.mjs');
        const states = Array.from({length:58},(_,i)=>({kind:i===57?'danger':'info',text:'状态'+i}));
        let checked=0;
        for(const w of [94,110,135,172,240,330]) for(const two of [true,false]) {
            const p = planVehicleMark('超长型号'.repeat(24),states,w,two);
            const first = p.head[0] || p.tail[0];
            const retained = [...p.head,...p.tail].filter(s=>!s.kind.startsWith('more'));
            if(p.w>w || !p.full.includes('状态57') || !p.full.includes('状态56') || !p.hidden ||
                (first.kind !== 'danger' && first.kind !== 'more urgent') ||
                p.hidden + retained.length !== states.length) throw Error(JSON.stringify(p));
            checked++;
        }
        return checked;
    }""")
    browser.close()
    assert not errors, errors
    (path / "验收.json").write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    print(channel,"通过",flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--channel",choices=["chrome","msedge","both"],default="both")
    parser.add_argument("--video",action="store_true")
    args = parser.parse_args()
    with sync_playwright() as pw:
        for channel in (["chrome","msedge"] if args.channel == "both" else [args.channel]):
            path = args.out / channel
            path.mkdir(exist_ok=True,parents=True)
            run(pw,channel,path,args.video and channel=="chrome")
