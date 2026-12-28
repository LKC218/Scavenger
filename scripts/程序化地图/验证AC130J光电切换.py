"""在正式入口分别测量光电进出、极性切换和首次射击，独立采集主循环与浏览器帧间隔。"""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

PROBE = """(() => {
  // 仅在验收页观测，保留 animate 的真实时间戳和调用顺序，不在 GPU 上做同步读回。
  const audio=[], programs=[], frames=[], events=[], glEvents=[], long=[], raf=window.requestAnimationFrame.bind(window);
  let enabled=false;
  window.requestAnimationFrame=fn=>fn.name!=='animate' ? raf(fn) : raf(ts=>{
    if(!enabled) return fn(ts);
    const start=performance.now();
    fn(ts);
    frames.push([ts,start,performance.now()]);
  });
  for(const type of ['keydown','pointerdown']) window.addEventListener(type,e=>{
    if(enabled)events.push([e.code||'fire',performance.now(),e.timeStamp]);
  },true);
  // 首次手势会解锁声音，单独记录设备初始化和混响缓冲区的成本。
  const Context=window.AudioContext;
  window.AudioContext=class extends Context {
    constructor(...args){
      const t=performance.now();
      super(...args);
      audio.push(['context',t,performance.now()-t,this.sampleRate]);
    }
    createBuffer(...args){
      const t=performance.now(), buf=super.createBuffer(...args);
      if(args[1]>30000)audio.push(['buffer',t,performance.now()-t,args[1]]);
      return buf;
    }
    createConvolver(){
      const t=performance.now(), node=super.createConvolver();
      audio.push(['convolver',t,performance.now()-t]);
      return node;
    }
  };
  const proto=WebGL2RenderingContext.prototype, submit=proto.shaderSource;
  proto.shaderSource=function(shader,code){
    if(enabled)programs.push([performance.now(),code.match(/#define SHADER_NAME (.*)/)?.[1]||'unknown']);
    return submit.call(this,shader,code);
  };
  for(const name of ['compileShader','linkProgram','texImage2D','texStorage2D','renderbufferStorageMultisample','getProgramParameter','getShaderParameter','readPixels','getBufferSubData','texSubImage2D']){
    const gl=WebGL2RenderingContext.prototype,orig=gl[name];
    gl[name]=function(...args){
      if(!enabled)return orig.apply(this,args);
      const t=performance.now(), result=orig.apply(this,args);
      glEvents.push([t,name,performance.now()-t,name==='readPixels' ? typeof args[6] : null]);
      return result;
    };
  }
  new PerformanceObserver(list=>{for(const e of list.getEntries())if(enabled)
    long.push([e.startTime,e.duration,e.scripts.map(s=>[s.sourceFunctionName,s.duration,s.forcedStyleAndLayoutDuration])])
  }).observe({type:'long-animation-frame'});
  window.startTrace=()=>{enabled=true};
  window.stopTrace=()=>{enabled=false;return {frames,events,glEvents,long,audio,programs}};
})()"""


def summarize(trace):
    rows = []
    for key, t, event_time in trace['events']:
        if key not in ('KeyO','KeyN','Escape','fire'):
            continue
        frames = trace['frames']
        ix = next(i for i, frame in enumerate(frames) if frame[1] >= t)
        assert ix > 0
        seq = [frames[i] for i in range(ix, len(frames)) if frames[i][1] - t < 720 or i == ix]
        intervals = [frame[0] - frames[ix+i-1][0] for i, frame in enumerate(seq)]
        gl = [item for item in trace['glEvents'] if t <= item[0] < t+720]
        counts = {name:sum(e[1]==name for e in gl) for name in sorted({e[1] for e in gl})}
        row = dict(key=key,queue=t-event_time,first=seq[0][2]-t,main=seq[0][2]-seq[0][1],
                   peak3=max(intervals[:3]),peak=max(intervals),peakIndex=intervals.index(max(intervals)),
                   maxMain=max(b-a for _,a,b in seq),over50=sum(v>50.5 for v in intervals),
                   syncReads=sum(event[1]=='readPixels' and event[3]=='object' for event in gl),
                   gl=counts,glMax=max((e[2] for e in gl),default=0))
        rows.append({k:round(v,2) if isinstance(v,float) else v for k,v in row.items()})
    return rows


# 独立录音模式在 Web Audio 最终输出并联录音，不与性能采样共跑。
RECORD = """(() => {
  const connect=AudioNode.prototype.connect, start=AudioBufferSourceNode.prototype.start;
  const sources=[], chunks=[];
  AudioNode.prototype.connect=function(dest,...args) {
    if(dest===this.context.destination){
      if(!window.rec){
        window.rec=this.context.createMediaStreamDestination();
        window.mic=new MediaRecorder(rec.stream,{mimeType:'audio/webm;codecs=opus'});
        mic.ondataavailable=e=>chunks.push(e.data);
      }
      connect.call(this,rec);
    }
    return connect.call(this,dest,...args);
  };
  AudioBufferSourceNode.prototype.start=function(...args){
    if(window.mic?.state==='recording')sources.push({args,len:this.buffer?.duration,rate:this.playbackRate.value});
    return start.apply(this,args);
  };
  window.saveMix=()=>new Promise(resolve=>{
    const reader=new FileReader();
    reader.onload=()=>resolve({audio:reader.result.split(',')[1],sources});
    mic.onstop=()=>reader.readAsDataURL(new Blob(chunks));
    mic.stop();
  });
})()"""


PRIMARY = {
    'US_AC130J': ('30mm', 'SFX_VEH_AUTOCANNON_30mm_Bushmaster2_US', 'SFX_Explosion_30mm_RadioFuse'),
    'US_AC130U': ('25mm', 'SFX_AIR_AAG_25mm_GAU12_US', 'SFX_Explosion_20-30mm_SupFAST_HE'),
}


def record(page, out, unit='US_AC130J'):
    label, fire_key, impact_key = PRIMARY[unit]
    import base64
    page.keyboard.press('o')
    page.wait_for_function("j().view&&window.mic&&rec.context.state==='running'")
    page.wait_for_timeout(1000)
    page.evaluate('mic.start()')
    page.wait_for_timeout(300)
    page.mouse.down()
    page.wait_for_timeout(3500)
    page.mouse.up()
    page.wait_for_timeout(1600)
    result=page.evaluate('saveMix()')
    (out/f'{label}光电实机.webm').write_bytes(base64.b64decode(result.pop('audio')))
    result['events']=page.evaluate('a.getAirAudioTelemetry().recentEvents')
    result['shots']=page.evaluate('j().shots')
    (out/f'{label}录音事件.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
    fire=[ev for ev in result['events'] if ev['key']==fire_key]
    impact=[ev for ev in result['events'] if ev['key']==impact_key]
    assert result['shots']==len(fire)>0 and impact and result['sources']
    assert all(e['played'] and not e['subPunch'] and e['pitchRate']==1 for e in fire+impact)


def measure(out, cycles, sites, record_mix=False, rapid=False, unit='US_AC130J'):
    _, fire_key, impact_key = PRIMARY[unit]
    out.mkdir(exist_ok=True,parents=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True,args=['--use-gl=angle','--enable-webgl','--ignore-gpu-blocklist'])
        for site in sites:
            page=browser.new_page(viewport={'width':1440,'height':810})
            errors=[]
            page.on('pageerror',lambda exc:errors.append(str(exc)))
            page.on('console',lambda msg:errors.append(msg.text) if msg.type=='error' else None)
            page.add_init_script(RECORD if record_mix else PROBE)
            page.goto('http://127.0.0.1:8800/play'+(f'?mode=air-lab&unit={unit}' if site=='试飞' else ''),wait_until='domcontentloaded',timeout=80000)
            page.wait_for_function('window.__SCV_MAP__?.isCoreReady()',timeout=90000)
            page.evaluate("""async()=>{window.a=window.__SCV_MAP__;await a.waitForFullPrecision();await a.waitForBootCurtainDismissed();window.j=()=>a.getGunshipState()}""")
            page.wait_for_function('!a.isBootCurtainVisible()')
            if site=='试飞':
                if not record_mix:
                    page.locator('#btn-airlab-collapse').click()
            else:
                assert page.evaluate("unit=>a.deployVehicle(unit,{x:0,z:85})", unit).get('ok')
                page.wait_for_function("j()?.flight==='approach'")
                page.evaluate("""async()=>{
                  a.setManualLoop(true);
                  try{
                    for(let i=0;i<900;i++)a.stepSimAndRender(.05,performance.now()/1000,i===899);
                    const h=window.__SCV_HORDE__;
                    await h.waitForAssetsReady(20000);
                    for(const u of a.getHeroVehiclesState())if(u.role!=='fixed_wing')h.setHeroUnitRoe(u.id,'hold');
                    await h.spawnPreset({preset:'airbase_default',count:180,focusCenter:{x:25,z:85,radiusM:21}});
                  }finally{a.setManualLoop(false)}
                }""")
            page.wait_for_function("j()?.flight==='orbit'&&!j().view")
            page.mouse.move(720,405)
            page.wait_for_timeout(1500)
            assert page.evaluate("j().slug") == unit
            if record_mix:
                record(page,out,unit)
                assert not errors,errors
                page.close()
                break
            page.evaluate('startTrace()')
            page.wait_for_timeout(900)
            for i in range(cycles):
                leave='o' if rapid and i%2 else 'Escape'
                for key,mode in [('o',0),('n',1),('n',2),('n',0),(leave,None)]:
                    page.keyboard.press(key)
                    page.wait_for_timeout(115 if rapid else 820)
                    assert page.evaluate('m=>m===null?!j().view:j().view&&j().mode===m',mode), (key,page.evaluate('j()'))
                    if not rapid and i==0 and mode==1:
                        page.mouse.down()
                        page.wait_for_timeout(820)
                        page.mouse.up()
                        page.wait_for_timeout(650)
                        assert page.evaluate('j().shots>0&&!j().held')
            if rapid:
                page.wait_for_timeout(720)
            data=page.evaluate('stopTrace()')
            data.update(errors=errors,runtime=page.evaluate('a.getRuntimeFrameErrors()'),browser=browser.version,site=site,unit=unit)
            data['sound']=page.evaluate('a.getAudioState()')
            data['playback']=page.evaluate('keys=>a.getAirAudioTelemetry().recentEvents.filter(e=>keys.includes(e.key))',
                                           [fire_key,impact_key])
            data['rows']=summarize(data)
            if rapid:
                # 快速输入时多个 720 毫秒窗口重合，整段直接按原始帧统计，避免重复计数。
                start=data['events'][0][1]
                gaps=[b[0]-a[0] for a,b in zip(data['frames'],data['frames'][1:]) if b[1]>=start]
                first=sorted(r['first'] for r in data['rows'])
                data['rapid']=dict(keys=len(first),p95=first[int(.95*len(first))],worst=max(first),
                                   peak=round(max(gaps),2),over50=sum(d>50.5 for d in gaps))
                print(site,data['rapid'],flush=True)
            (out/(site+'.json')).write_text(json.dumps(data,ensure_ascii=False),encoding='utf8')
            for row in data['rows']:
                print(site,*[row[k] for k in ('key','first','main','peak3','peak','maxMain','over50','gl','glMax')],flush=True)
            assert data['sound']['unlocked'] and data['sound']['convolverCount']==1, data['sound']
            assert data['sound']['reverbReady'], data['sound']
            if not rapid:
                assert any(ev['played'] and ev['key']==fire_key for ev in data['playback'])
            assert not any(row['syncReads'] for row in data['rows']), '光电切换期间发生了同步读回'
            expected=cycles*5+(0 if rapid else 1)
            assert len(data['rows'])==expected and not errors and not data['runtime']['count'], (errors,data['runtime'])
            page.close()
        browser.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',required=True,type=Path)
    parser.add_argument('--unit', choices=list(PRIMARY), default='US_AC130J')
    parser.add_argument('--cycles',type=int,default=4)
    parser.add_argument('--sites',nargs='+',choices=['试飞','实战'],default=['试飞','实战'])
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--rapid',action='store_true',help='约 115 毫秒一键，轮流用 Esc 和 O 退出，不开火')
    mode.add_argument('--record',action='store_true',help='单独录制试飞场光电总线')
    args=parser.parse_args()
    measure(args.output,args.cycles,['试飞'] if args.record else args.sites,args.record,args.rapid,args.unit)
