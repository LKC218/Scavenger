"""在正式入口测量武器库、试飞场和实战的浏览器帧间隔，输出原始帧记录。"""
import argparse
from playwright.sync_api import sync_playwright
from pathlib import Path
import json

def measure(out):
    out.mkdir(exist_ok=True, parents=True)
    results, errors = {}, []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--use-gl=angle','--enable-webgl','--ignore-gpu-blocklist'])
        pg = browser.new_page(viewport={'width':1440,'height':810})
        pg.on('pageerror',lambda exc:errors.append(str(exc)))
        pg.on('console',lambda msg:errors.append(msg.text) if msg.type=='error' else None)
        pg.set_default_timeout(25000)
        pg.add_init_script("""(()=>{
          const gl=WebGL2RenderingContext.prototype, probe=window.perfJ={long:[],dc:0,rebind:0,changes:0,reads:0};
          for(const method of ['drawElements','drawArrays','drawArraysInstanced','drawElementsInstanced','bindFramebuffer']){
            const orig=gl[method];
            gl[method]=function(...args){if(method==='bindFramebuffer')probe.rebind++;else probe.dc++;return orig.apply(this,args)}
          }
          new PerformanceObserver(list=>{for(const e of list.getEntries())probe.long.push([e.startTime,e.duration])}).observe({type:'longtask',buffered:true});
          window.beginSample=()=>{
            const j=document.getElementById('gunship-sight');
            if(j&&!probe.mo){probe.mo=new MutationObserver(rows=>probe.changes+=rows.length);probe.mo.observe(j,{attributes:true,subtree:true,childList:true,characterData:true});}
            const epoch=probe.epoch=performance.now();
            const rows=probe.rows=[];
            probe.shots=window.__SCV_MAP__?.getGunshipState()?.shots||0;
            let prev=0;
            requestAnimationFrame(function loop(ts){
              if(probe.epoch!==epoch)return;
              if(prev) rows.push([+(ts-prev).toFixed(2),probe.dc,probe.rebind,probe.changes]);
              prev=ts;probe.dc=probe.rebind=probe.changes=0;requestAnimationFrame(loop);
            })
          };
          window.endSample=()=>{
            const start=probe.epoch; probe.epoch=null;
            const {rows}=probe, d=rows.map(r=>r[0]).sort((a,b)=>a-b),f=q=>d[Math.floor(q*d.length)],len=d.length;
            const mean=col=>+(rows.reduce((a,r)=>a+r[col],0)/len).toFixed(2), total=d.reduce((a,x)=>a+x,0), api=window.__SCV_MAP__,s=api?.getGunshipState();
            return {n:len,ms:Math.round(total),fps:+(1000*len/total).toFixed(1),p50:f(.5),p95:f(.95),p99:f(.99),worst:d.at(-1),
              over33:d.filter(v=>v>33.5).length,over50:d.filter(v=>v>50.5).length,avgDC:mean(1),avgBind:mean(2),avgSightWrites:mean(3),
              long:probe.long.filter(l=>l[0]>=start).map(v=>v[1]),shots:s?.shots-probe.shots||0,pip:s?.pip,mode:s?.mode,view:s?.view,rows};
          };
        })()""")
        def boot(path):
            # 首次启动消耗也单列记录，避免只观察移走编译负担后的帧间隔。
            pg.goto('http://127.0.0.1:8800/play'+path, wait_until='domcontentloaded',timeout=60000)
            pg.wait_for_function('window.__SCV_MAP__?.isCoreReady()',timeout=85000)
            pg.evaluate('''async()=>{window.a=window.__SCV_MAP__;await a.waitForFullPrecision();await a.waitForBootCurtainDismissed();window.j=()=>a.getGunshipState()}''')
            pg.wait_for_function('!a.isBootCurtainVisible()')
            results['试飞就绪毫秒' if path else '实战就绪毫秒']=round(pg.evaluate('performance.now()'))
        def sample(name,ms,act=None):
            pg.evaluate('beginSample()')
            if act: act()
            pg.wait_for_timeout(ms)
            data=pg.evaluate('endSample()')
            assert data['n']>5, (name,data)
            results[name]=data
            print(name,{k:v for k,v in data.items() if k not in ['rows']},flush=True)
        key=pg.keyboard.press
        mouse=pg.mouse
        def snap(name): pg.screenshot(path=str(out/(name+'.png')))
        def emit():
            results['errors']=errors
            (out/'性能采样.json').write_text(json.dumps(results,ensure_ascii=False),encoding='utf8')
        try:
            pg.goto("http://127.0.0.1:8800/armory?unit=US_AC130J",wait_until="domcontentloaded")
            pg.wait_for_function("window.__SCV_APP__?.getArmoryState()?.stage?.slotsPresent?.includes('hull')",timeout=60000)
            pg.wait_for_timeout(1200)
            pg.locator('#armory-demo-toggle').click()
            pg.wait_for_timeout(900)
            sample('武器库部件演示',3000)
            results['stage']=pg.evaluate("__SCV_APP__.getArmoryState().stage")
            assert results['stage'].get('gunship'),results['stage']
            snap('武器库')
            boot('?mode=air-lab&unit=US_AC130J')
            results['env']=pg.evaluate("""()=>{const gl=document.querySelector('#canvas-host > canvas')?.getContext('webgl2'),e=gl?.getExtension('WEBGL_debug_renderer_info');return {gpu:e?gl.getParameter(e.UNMASKED_RENDERER_WEBGL):'unknown',ua:navigator.userAgent,viewport:[innerWidth,innerHeight],cam:a.getCameraState()}}""")
            print(results['env'],flush=True)
            pg.locator('#btn-airlab-collapse').click()
            mouse.move(720,405)
            pg.wait_for_timeout(1500)
            sample('试飞战术',3600)
            sample('首次光电与热像',1800,lambda:(key('o'),key('n')))
            pg.wait_for_function('j().mode===1')
            mouse.wheel(0,-260)
            pg.wait_for_function('j().zoom>1.5')
            results['wheel']=pg.evaluate('j().zoom')
            sample('试飞白热',3600)
            key('1')
            mouse.move(720,405)
            sample('白热持续压制',5200,mouse.down)
            mouse.up()
            pg.wait_for_function('!j().held')
            key('2')
            sample('白热重炮',3100,lambda:mouse.click(891,423))
            results['sounds']=pg.evaluate('a.getAirAudioTelemetry().recentEvents.slice(-16)')
            snap('试飞重炮')
            key('Escape')
            pg.locator('#btn-pip-angle').click()
            pg.wait_for_function('j().pip===1')
            sample('光电小窗',3600)
            emit()
            boot('')
            assert pg.evaluate("a.deployVehicle('US_AC130J',{x:0,z:85})").get('ok')
            pg.wait_for_function("j()?.flight==='approach'")
            pg.locator("[data-cmd-key=O]").first.click()
            pg.wait_for_function('j().view')
            pg.evaluate("""async()=>{
               a.setManualLoop(true);
               for(let i=0;i<900;i++)a.stepSimAndRender(0.05,performance.now()/1000,i===899);
               const h=window.__SCV_HORDE__;
               await h.waitForAssetsReady(20000);
               for(const u of a.getHeroVehiclesState()) if(u.role!=='fixed_wing') h.setHeroUnitRoe(u.id,'hold');
               window.spawnJ=async count=>{await h.spawnPreset({preset:'airbase_default',count,focusCenter:{x:25,z:85,radiusM:21}})};
               await spawnJ(180);
               a.setManualLoop(false)
            }""")
            pg.wait_for_function("j().flight==='orbit'")
            pg.wait_for_timeout(1500)
            sample('实战180光学',3600)
            key('n')
            mouse.move(925,405)
            pg.wait_for_timeout(800)
            sample('实战180白热',3600)
            snap('实战180')
            for n in (180,1200):
                if n==1200:
                    pg.evaluate('spawnJ(1200)')
                    pg.wait_for_timeout(1200)
                results[str(n)+'可见']=pg.evaluate("(()=>{let r=__SCV_HORDE__.inspectRenderedInstances();return {count:r.totalEntitySubmitted,leaks:r.leakCount}})()")
                key('1')
                sample('实战'+str(n)+'热像压制',4500,mouse.down)
                mouse.up()
            results['mapErrors']=pg.evaluate('a.getRuntimeFrameErrors()')
            snap('实战密集')
            print('errors',errors,flush=True)
            emit()
            assert not errors and results['mapErrors']['count']==0, (errors,results['mapErrors'])
            for name in ['白热持续压制','白热重炮','实战180热像压制','实战1200热像压制']:
                assert results[name]['shots']>0, name
            for n in (180,1200):
                assert results[str(n)+'可见']['leaks']==0
            played={event['key'] for event in results['sounds'] if event['played']}
            assert {'SFX_VEH_AUTOCANNON_30mm_Bushmaster2_US','SFX_GENERIC_105mm_GenericUS',
                    'SFX_Explosion_30mm_RadioFuse','SFX_Expl_ROUND_SHELL_OBUS_80-105'} <= played, played
        except Exception:
            emit()
            snap('异常')
            raise
        finally:
            browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, type=Path)
    measure(parser.parse_args().output)
