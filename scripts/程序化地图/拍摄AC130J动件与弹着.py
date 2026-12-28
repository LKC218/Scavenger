"""拍摄武器库演示、光电机炮和重炮画面。使用正式控制句柄推进仿真，截图时间不参与性能测量。"""
import argparse
import json
import subprocess
from pathlib import Path

import imageio_ffmpeg
from playwright.sync_api import sync_playwright


def save_motion(frames, path, fps=10):
    # 逐帧截图使用同一调色板，避免暗部随着闪光跳色。
    subprocess.run([
        imageio_ffmpeg.get_ffmpeg_exe(), '-loglevel', 'error', '-y',
        '-f', 'image2pipe', '-framerate', str(fps), '-i', 'pipe:0',
        '-filter_complex', 'split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle',
        '-loop', '0', str(path),
    ], input=b''.join(frames), check=True)


def capture(out, tracer_only=False):
    out.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True,
            args=['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist'])
        errors = []
        if not tracer_only:
            page = browser.new_page(viewport={'width':1440, 'height':810})
            page.on('pageerror', lambda e:errors.append(str(e)))
            page.clock.install()
            page.goto('http://127.0.0.1:8800/armory?unit=US_AC130J', wait_until='domcontentloaded')
            page.wait_for_function('window.__SCV_APP__?.getArmoryState()?.stage?.gunship', timeout=55000)
            page.wait_for_timeout(1200)
            page.evaluate('window.stage=()=>__SCV_APP__.getArmoryState().stage')
            for w,h in [(1280,800),(2000,948),(1440,810)]:
                page.set_viewport_size({'width':w,'height':h})
                page.wait_for_timeout(250)
                lines = page.locator('#armory-stage-title').evaluate(
                    'el=>Math.round(el.clientHeight/parseFloat(getComputedStyle(el).lineHeight))')
                assert lines == 2, (w,h,lines)
            page.evaluate("__SCV_APP__.setArmoryCameraView('hero')")
            if page.evaluate('stage().autoRotate'):
                page.locator('#armory-autorotate-toggle').click()
            page.mouse.move(436,381)
            page.mouse.wheel(0,-685)
            page.wait_for_timeout(510)
            page.screenshot(path=str(out/'01-左舷外观.png'))
            page.locator('#armory-demo-toggle').click()
            page.clock.pause_at(page.evaluate('Date.now()+150') / 1000)
            frames, poses = [], []
            for _ in range(56):
                page.clock.run_for(100)
                poses.append(page.evaluate('stage().gunship'))
                frames.append(page.screenshot(clip={'x':15,'y':75,'width':800,'height':580}))
            assert all(n>0 for n in poses[0]['removed'])
            assert all(max(p['recoil'][i] for p in poses) > .01 for i in (0,1))
            assert len(set(p['sensorYaw'] for p in poses)) > 30
            assert len(set(p['phase'] for p in poses)) > 30
            page.evaluate('__SCV_APP__.setArmoryDemoEnabled(false)')
            page.clock.run_for(100)
            assert page.evaluate('stage().gunship.recoil') == [0,0]
            page.close()
            save_motion(frames, out/'02-六叶桨与双炮.gif')
            print('武器库动件、停止复位和三种宽度通过', flush=True)
        page = browser.new_page(viewport={'width':1440, 'height':810})
        page.on('pageerror', lambda e:errors.append(str(e)))
        page.goto('http://127.0.0.1:8800/play?mode=air-lab&unit=US_AC130J', wait_until='domcontentloaded')
        page.wait_for_function('window.__SCV_MAP__?.isCoreReady()',timeout=75000)
        page.evaluate("""async()=>{
            window.api=__SCV_MAP__;
            await api.waitForFullPrecision();
            await api.waitForBootCurtainDismissed();
            window.j=()=>api.getGunshipState()
        }""")
        page.locator('#btn-airlab-collapse').click()
        page.keyboard.press('o')
        page.mouse.move(720,405)
        page.mouse.wheel(0,-200)
        page.wait_for_function('j().zoom>1.5')
        # 固定演示起点，避免加载用时改变观测方位，让前景机库挡住重炮落点。
        page.evaluate("""()=>{
            api.setManualLoop(true);
            __SCV_AIRLAB__.executeAction('reset');
            api.stepSimAndRender(.05,performance.now()/1000,true);
        }""")
        page.keyboard.press('1')
        # 偏离视轴拍摄斜向弹道，避免只检查近乎端视的亮点。原始画面逐帧裁取，无插帧。
        if tracer_only:
            frames=[]
            page.mouse.move(975,526)
            page.mouse.click(975,526)
            for k in range(36):
                page.evaluate('api.stepSimAndRender(.04,performance.now()/1000,true)')
                frames.append(page.screenshot(clip={'x':550,'y':297,'width':600,'height':356}))
                if k in (5,8,12,17,22):
                    (out/f'斜射-{k}.png').write_bytes(frames[-1])
            assert page.evaluate('j().shots===6&&j().impact?.heavy===false')
            assert not errors,errors
            browser.close()
            save_motion(frames,out/'30mm斜射与弹着.gif',25)
            print('光电斜射逐帧通过')
            return
        frames, states = [], []
        for k in range(46):
            if k == 1:
                page.mouse.click(720,405)
            if k == 21:
                page.keyboard.press('2')
                page.mouse.click(847,312)
            page.evaluate("""()=>{
                api.stepSimAndRender(.05,performance.now()/1000,false);
                api.stepSimAndRender(.05,performance.now()/1000,true);
            }""")
            states.append(page.evaluate('j()'))
            if k in (3, 4, 7, 26, 27, 29, 32):
                page.screenshot(path=str(out/('光学-'+str(k)+'.png')))
            frames.append(page.screenshot(clip={'x':304,'y':100,'width':832,'height':576}))
        assert states[-1]['shots']==7 and states[-1]['impact']['heavy']
        assert all(max(p['gunship']['recoil'][i] for p in states) > 0 for i in (0,1))
        assert not errors,errors
        (out/'动件与击发.json').write_text(json.dumps({'armory':poses,'battle':states}, ensure_ascii=False),encoding='utf8')
        browser.close()
        save_motion(frames,out/'03-机炮点射与重炮弹着.gif')
        print('实机机炮与重炮动画通过')


def capture_plumes(out, *, motion=True, reference=True, thermal=True):
    """按首次弹着对齐各次射击。战术镜头与航弹共用视距，光电额外核对两种热像。"""
    out.mkdir(exist_ok=True, parents=True)
    report, errors = {}, []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True,
            args=['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist'])
        scenes = [('US_AC130J', True), ('US_AC130J', False)]
        if reference:
            scenes.append(('US_A10', False))
        for slug, sight in scenes:
            page = browser.new_page(viewport={'width':1440, 'height':810})
            page.on('pageerror', lambda e:errors.append(str(e)))
            page.on('console', lambda msg:errors.append(msg.text) if msg.type=='error' else None)
            page.goto('http://127.0.0.1:8800/play?mode=air-lab&unit='+slug, wait_until='domcontentloaded')
            page.wait_for_function('window.__SCV_MAP__?.isCoreReady()',timeout=75000)
            page.evaluate("""async()=>{
                window.api=__SCV_MAP__;
                await api.waitForFullPrecision();
                await api.waitForBootCurtainDismissed();
                window.lab=__SCAVENGER_AIR_LAB__;
                window.j=()=>api.getGunshipState();
                window.advance=(count,render=true)=>{
                  for(let i=1;i<=count;i++) api.stepSimAndRender(1/60,++window.tick/60,render&&i===count);
                };
            }""")
            page.wait_for_function("lab.getVfxStats().atlasReady")
            page.locator('#btn-airlab-collapse').click()
            bomb = slug=='US_A10'
            if sight:
                page.keyboard.press('o')
                page.mouse.move(720,405)
                page.mouse.wheel(0,-160)
                page.wait_for_function('j().zoom>1.5')
            page.evaluate('api.setManualLoop(true)')
            for weapon in (['航弹'] if bomb else ['30mm','105mm']):
                name = weapon if sight or bomb else '战术-' + weapon
                page.evaluate("""()=>{
                    lab.executeAction('reset');
                    window.tick=Math.round(lab.getConfig().simNowSec*60);
                    advance(3);
                }""")
                if not sight:
                    page.evaluate('api.setCameraView(-10,36,165,0)')
                if bomb:
                    page.evaluate("""async()=>{
                        if(!lab.getConfig().fastApproachMode)lab.executeAction('fast-approach');
                        lab.executeAction('bomb',{targetPos:{x:-10,z:36},fastApproach:true});
                    }""")
                else:
                    page.keyboard.press('1' if weapon=='30mm' else '2')
                    page.mouse.click(720,405)
                    page.mouse.move(1110,498)
                # 每次以真实的首次触地为零点，不用固定的飞行时长猜测落点。
                steps=page.evaluate("""bomb=>{
                    for(let i=0;i<900;i++){
                        advance(1,false);
                        if(bomb?lab.getVfxStats().activeCraters>0:j().impact) return i+1;
                    }
                    return -1;
                }""",bomb)
                assert steps>0, (name,steps)
                clip={'x':420,'y':142,'width':600,'height':424}
                keys={3,15,36,60,96,150,210,300}
                frames, rows = [], []
                prev=0
                ticks=set(keys)
                if motion and sight:
                    # 爆闪与初始膨胀以 20 帧拍摄，后段缓慢飘移以 10 帧采样并保持等长播放。
                    ticks.update(range(3,61,3))
                    ticks.update(range(66,241,6))
                for tick in sorted(ticks):
                    page.evaluate('n=>advance(n)',tick-prev)
                    elapsed=tick-prev
                    prev=tick
                    row=page.evaluate("""()=>{
                        const v=lab.getVfxStats();
                        return {dc:v.poolDrawCalls,smoke:v.pools.smokeChunk,depth:v.lastFrameUsedDepth,
                            lights:lab.getRenderAudit().vfxRootLightCount,craters:v.activeCraters,
                            lod:v.lodTier,span:v.spanMeters,view:j()?.view,zoom:j()?.zoom,shots:j()?.shots};
                    }""")
                    rows.append({'frame':tick,**row})
                    png=page.screenshot(clip=clip)
                    if tick in keys:
                        (out/f'{name}-{tick:03d}.png').write_bytes(png)
                    if not bomb and tick in (36,96):
                        page.screenshot(path=str(out/f'{name}-全景-{tick:03d}.png'))
                    if motion and sight and tick<=240:
                        frames.extend([png]*(elapsed//3))
                    if thermal and sight and tick==36:
                        for code, mode in ((1,'白热'),(2,'黑热'),(0,'光学')):
                            page.keyboard.press('n')
                            page.evaluate('api.stepSimAndRender(0,tick/60,true)')
                            assert page.evaluate('j().mode') == code, mode
                            if mode!='光学':
                                page.screenshot(path=str(out/f'{name}-{mode}.png'),clip=clip)
                if not sight:
                    assert all(abs(r['span']-165)<.1 for r in rows), (name, rows[0])
                if not bomb:
                    assert rows[-1]['shots']==(6 if weapon=='30mm' else 1),rows[-1]
                    assert all(r['view']==sight and r['lod']=='near' for r in rows)
                    if sight:
                        assert all(r['zoom']==rows[0]['zoom'] for r in rows)
                    assert rows[0]['craters']>0 and rows[0]['smoke']>0
                    if frames:
                        assert len(frames)==80
                        save_motion(frames,out/f'{name}-弹着.gif',20)
                report[name]={'impactStep':steps,'frames':rows}
                assert all(r['dc']<=6 and r['lights']==0 for r in rows)
                assert any(r['smoke'] and r['depth'] for r in rows)
                print(name,steps,'烟尘池峰值',max(r['smoke'] for r in rows),'绘制峰值',max(r['dc'] for r in rows),flush=True)
            assert not page.evaluate('api.getRuntimeFrameErrors().count')
            page.close()
        browser.close()
    (out/'弹着采样.json').write_text(json.dumps(report,ensure_ascii=False,indent=2), encoding='utf8')
    assert not errors,errors


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, type=Path)
    how=parser.add_mutually_exclusive_group()
    how.add_argument('--plumes',action='store_true',help='按首次弹着时间拍摄双炮尘浪、烟柱和航弹对照')
    how.add_argument('--tracer-only',action='store_true',help='只拍摄机炮斜射')
    args=parser.parse_args()
    if args.plumes:
        capture_plumes(args.output)
    else:
        capture(args.output,args.tracer_only)
