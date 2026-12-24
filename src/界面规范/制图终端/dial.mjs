// 制图终端机械导航表盘（壳体交互基于 YHMX Field Terminal MIT 许可改编，中央视窗为 Scavenger 原创战术盘）。
import {$,$$,animate,beep,routes,cycle,p,popup,number,syncSettings,say,here,watchFieldMotion} from './适配.mjs'
import {createFieldNeedles,runner,nearestAngle,settle,snap} from './kinetics.mjs'
import {layPaper} from './stationery.mjs'
import {dialPlate} from './dial-plate.mjs'
import {encoder} from './encoder.mjs'
import {
  AIRBASE_SITES,
  createTacticalViewport,
  readStoredRoster,
  resolveTerminalLocation,
} from './战术视窗.mjs'
import {loadUiPrefs} from '../交互控件.mjs'

const radians=Math.PI/180
const point=(r,a)=>[r*Math.sin(a*radians),-r*Math.cos(a*radians)]
const vector=(r,a)=>point(r,a).map(x=>+x.toFixed(2)).join(',')
const arc=(r,a,b)=>'M'+vector(r,a)+'A'+r+' '+r+' 0 0 1 '+vector(r,b)
const degrees=a=>String(cycle(Math.round(a),360)).padStart(3,'0')+'°'

function scalePlate(bearings){
  let minute='',major='',labels='',spokes=''
  for(let a=0;a<360;a+=1.5){
    const tick='M'+vector(a%15===0?444:a%7.5===0?452:460,a)+'L'+vector(470,a)
    if(a%15===0)major+=tick
    else minute+=tick
    if(a%30===0){
      const [x,y]=point(418,a)
      labels+='<text x="'+x+'" y="'+(y+6)+'">'+([0,90,180,270].includes(a)?'NESW'[a/90]:a)+'</text>'
    }
  }
  for(const bearing of bearings){
    spokes+='<path d="'+arc(482,bearing-9,bearing+9)+'" stroke="#f2f5f7" stroke-width="8"/>'+
      '<path d="M'+vector(498,bearing)+'L'+vector(519,bearing)+'" stroke-width="2.2"/>'+
      '<circle cx="'+point(519,bearing)[0]+'" cy="'+point(519,bearing)[1]+'" r="4" fill="#ecf3ff"/>'
  }
  return '<svg viewBox="-500 -500 1000 1000" overflow="visible">'+
    '<g stroke="#e8eef5" fill="none" stroke-width="1.5"><circle r="493" opacity=".38"/>'+
    '<circle r="478" opacity=".73"/><circle r="439" opacity=".34"/><circle r="391" opacity=".3" stroke-dasharray="2 9"/>'+
    '<path d="'+minute+'" opacity=".81"/><path d="'+major+'" stroke-width="3"/>'+spokes+'</g>'+
    '<g font-size="17" font-weight="580" text-anchor="middle" fill="#eef3fd">'+labels+'</g></svg>'
}

// 以按钮中心为 SVG 的原点。文字永远正读，圆弧轮廓和可点区域一起旋转。
function blade(bearing,small,index){
  const half=small?15.16:17.48,inner=528,outer=774
  const [x,y]=point(651,bearing)
  const path='M'+vector(inner,-half)+'L'+vector(outer-30,-half)+
    'L'+vector(outer,-half+2.1)+'A'+outer+','+outer+' 0 0 1 '+vector(outer,half)+
    'L'+vector(inner+31,half)+'L'+vector(inner,half-3.2)+'A'+inner+','+inner+' 0 0 0 '+vector(inner,-half)+'Z'
  let marks=''
  for(let n=-6;n<=6;n++){
    const a=n*1.5
    marks+='M'+vector(n%3===0?742:749,a)+'L'+vector(757,a)
  }
  const tick='M-16 -529L0 -547L16 -529Z'
  const id='sector-'+index
  const a=bearing*radians,dx=2*Math.cos(a)+9*Math.sin(a),dy=9*Math.cos(a)-2*Math.sin(a)
  const shift=q=>'translate('+(q*dx).toFixed(3)+' '+(q*dy).toFixed(3)+')'
  const coating=(name,stop)=>'<linearGradient id="'+id+name+'" gradientTransform="rotate('+(-bearing)+' .5 .5)" x1="15%" y1="1%" x2="72%" y2="100%">'+
    stop.map(([u,tone,alpha])=>'<stop offset="'+u+'" stop-color="'+tone+'" stop-opacity="'+alpha+'"/>').join('')+'</linearGradient>'
  const defs='<defs><clipPath id="'+id+'cut"><path d="'+path+'"/></clipPath>'+
    coating('tint',[[0,'#ffffff',.32],[.18,'#f4fbff',.106],[.52,'#ccedff',.029],[.532,'#0d1c27',.064],[.92,'#071725',.08],[1,'#bbd8df',.26]])+
    coating('edge',[[0,'#ffffff',.97],[.34,'#eef5fb',.51],[.58,'#8fadb5',.1],[.78,'#e8f9ff',.08],[1,'#f5ffff',.88]])+
    coating('wall',[[0,'#141d25',.83],[.4,'#ffffff',.45],[.54,'#f9ffff',.8],[.73,'#667f89',.18],[1,'#0f141a',.82]])+'</defs>'
  const inlay='<g class="glass-top" clip-path="url(#'+id+'cut)">'+
    '<path d="'+path+'" fill="url(#'+id+'tint)"/>'+
    '<path d="'+path+'" fill="none" stroke="currentColor" stroke-width="14" opacity=".061"/>'+
    '<path d="'+path+'" fill="none" stroke="url(#'+id+'edge)" stroke-width="5.3"/>'+
    '<path d="'+arc(766,-half+4,half-3)+'" fill="none" stroke="url(#'+id+'edge)" stroke-width="1.4"/>'+
    '<g class="glass-reflex" transform="rotate('+(-bearing)+' 0 -630)">'+
      '<path d="M-360 -528L273 -890" stroke="#ffffff" stroke-width="34" stroke-opacity=".1"/>'+
      '<path d="M-360 -496L273 -858" stroke="#ffffff" stroke-width="4" stroke-opacity=".17"/>'+
    '</g></g>'
  return '<svg class="key-blade" aria-hidden="true" viewBox="'+(x-250)+' '+(y-250)+' 500 500">'+
    defs+'<g transform="rotate('+bearing+')">'+
      '<path class="key-shadow" d="'+path+'" transform="'+shift(1.64)+'"/>'+
      '<path class="key-riser" d="'+path+'" transform="'+shift(1.23)+'"/>'+
      '<path class="key-trim" d="'+path+'" transform="'+shift(.83)+'" fill="url(#'+id+'wall)"/>'+
      '<path class="key-felt" d="'+path+'" transform="'+shift(.55)+'"/>'+
      '<path class="key-plate" d="'+path+'"/>'+inlay+
      '<g class="key-detail" fill="none" stroke="currentColor" stroke-width="1.53">'+
        '<path d="'+arc(755,-half+4,-10.5)+arc(755,10.5,half-2)+'" stroke-width="5"/>'+
        '<path d="'+arc(539,-half+.8,-4)+arc(539,4,half-3)+'" stroke-width="2"/>'+
        '<path d="'+marks+'"/><path d="'+tick+'" fill="currentColor"/>'+
        '<circle cx="'+point(574,-half+2.85)[0]+'" cy="'+point(574,-half+2.85)[1]+'" r="5" fill="currentColor"/>'+
      '</g>'+
    '</g></svg>'
}

export function initTerminal(getContext){
  const dialog=$('#terminal'),world=$('.terminal-world'),dial=$('.dial')
  const targets=$$('.orbit [data-place]'),ink=$('.dial-chart'),peak=$('.dial-peak')
  const label=$('.dial-label'),course=$('.dial-course span'),arm=$('.bearing'),axis=$('.dial-axis')
  const locationEl=$('.dial-location')
  const names=targets.map(el=>$('b',el))
  const titles=["ARMORY", "FIELD", "EDITOR", "CODEX", "SETTINGS", "HOME"]
  const [position,lag]=createFieldNeedles()
  const gear=encoder(world),light=$('.dial-light',dialog)
  function lightControl(){
    const day=p.dialDay
    dialog.dataset.light=day?'day':'night'
    light.setAttribute('aria-checked',String(day))
    light.title=day?'切换到深色导航':'切换到浅色导航'
  }
  light.onclick=()=>{
    p.dialDay=!p.dialDay
    lightControl();syncSettings(true);refresh()
    say(p.dialDay?'浅色导航':'深色导航')
  }
  const desktop=[-53,-90,-127,53,90,127],portrait=[-32,0,32,-148,180,148]
  let bearings=desktop,chosen=-1,grip=null,block=false,viewport=null,size=0,site=0,angle=0
  let active=false,dirty=false,last=0,clock=0,motions=[],labelMotion=null,paperTimer
  let snapshot={siteIndex:0,playMode:'clearance',rosterSlugs:readStoredRoster(),prefs:loadUiPrefs()}
  const compact=()=>getComputedStyle(world).getPropertyValue('--polar').trim()==='1'
  addEventListener('drawingpaper',()=>{
    if(window.requestIdleCallback)requestIdleCallback(layPaper,{timeout:3100})
    else setTimeout(layPaper,1200)
  },{once:true})
  const pins=AIRBASE_SITES.map(s=>{
    const el=document.createElement('span')
    el.className='pin-dial'
    el.innerHTML='<i></i><em>'+s.code+'</em>'
    peak.append(el)
    return el
  })
  function readContext(){
    const custom=typeof getContext==='function'?(getContext()||{}):{}
    const rawSite=Number.isInteger(custom.siteIndex)?custom.siteIndex:here()
    const siteIndex=rawSite>=0&&rawSite<AIRBASE_SITES.length?rawSite:0
    snapshot={
      siteIndex,
      playMode:custom.playMode==='sandbox'?'sandbox':'clearance',
      rosterSlugs:Array.isArray(custom.rosterSlugs)?custom.rosterSlugs:readStoredRoster(),
      prefs:loadUiPrefs(),
    }
    return snapshot
  }
  function applyPins(points){
    if(!size||!points)return
    if(ink.dataset.layout!=='tactical')ink.dataset.layout='tactical'
    for(const [i,node] of pins.entries()){
      const pt=points[i]
      if(pt)node.style.transform='translate3d('+(pt.x*size).toFixed(2)+'px,'+(pt.y*size).toFixed(2)+'px,21px)'
    }
  }
  function syncLocationText(){
    const text=resolveTerminalLocation(chosen>=0?chosen:5,snapshot)
    if(locationEl.textContent!==text)locationEl.textContent=text
  }
  function paint(){
    if(!viewport||!size)return
    const points=viewport.paint({
      place:chosen>=0?chosen:5,
      siteIndex:site,
      playMode:snapshot.playMode,
      rosterSlugs:snapshot.rosterSlugs,
      prefs:snapshot.prefs,
      angle,
      day:p.dialDay,
      reduce:p.reduce,
      time:clock,
    },size)
    applyPins(points)
  }
  function setAngle(deg){
    angle=lag.target=deg
    arm.style.rotate=deg.toFixed(2)+'deg'
    axis.style.rotate=(-deg*.45).toFixed(2)+'deg'
    const text=degrees(deg)
    if(course.textContent!==text)course.textContent=text
  }
  const tick=runner((dt,now)=>{
    if(!active||!size)return false
    const changes=position.moving||lag.moving
    if(p.reduce){
      position.snap()
      setAngle(position.value);gear(site,angle,lag.snap());paint()
      return false
    }
    clock+=dt
    if(position.moving)setAngle(position.step(dt))
    if(lag.moving||changes||dirty)gear(site,angle,lag.step(dt))
    const delay=changes||dirty||grip?16:34
    if(now-last>=delay||dirty){
      paint()
      last=now;dirty=false
    }
    return true
  })
  function refresh(){
    dirty=true
    if(active)tick()
  }
  function resetLayout(){
    if(!dialog.open)return
    const small=compact(),set=small?portrait:desktop
    size=dial.clientWidth
    if(!size)return
    if(bearings!==set||!$('.dial-marks svg')){
      if(!axis.firstElementChild)dialPlate(world,$('.dial-bed'),axis,arm)
      bearings=set
      $('.dial-marks').innerHTML=scalePlate(bearings)
      targets.forEach((el,n)=>{
        $('.key-blade',el)?.remove()
        el.insertAdjacentHTML('afterbegin',blade(bearings[n],small,n))
      })
      if(chosen>=0){grip=null;dial.classList.remove('turning');setAngle(position.snap(bearings[chosen]))}
    }
    for(const [n,el] of targets.entries()){
      const [x,y]=point(.651,bearings[n])
      el.style.setProperty('--ax',x.toFixed(4))
      el.style.setProperty('--ay',y.toFixed(4))
    }
    refresh()
  }
  function select(next,{focus=false,free=false,sound=false,force=false}={}){
    const dest=cycle(next,6),changed=chosen!==dest
    chosen=dest
    if(!free){
      position.target=nearestAngle(position.value,bearings[chosen])
      if(p.reduce)setAngle(position.snap())
      refresh()
    }
    if(changed||force){
      if(changed&&sound)beep('hover')
      targets.forEach((el,n)=>el.classList.toggle('is-focus',n===chosen))
      ink.dataset.place=String(chosen)
      $('strong',label).textContent=names[chosen].textContent
      $('small',label).textContent=titles[chosen]
      syncLocationText()
      dial.setAttribute('aria-label',names[chosen].textContent+'，当前战区 '+AIRBASE_SITES[site].name)
      labelMotion?.cancel()
      labelMotion=animate(label,[{opacity:.48,translate:'0 4px'},{opacity:1,translate:'0 0'}],227,0,settle)
      refresh()
    }
    if(focus)targets[chosen].focus({preventScroll:true})
  }
  for(const [n,el] of targets.entries()){
    const key=document.createElement('small')
    key.setAttribute('aria-hidden','true')
    key.textContent=number(n+1)+' / '+titles[n]
    el.append(key)
    el.draggable=false
    el.addEventListener('pointermove',e=>{
      if(!grip&&chosen!==n&&e.pointerType!=='touch'&&(e.movementX||e.movementY))select(n,{sound:true})
    })
    el.addEventListener('focus',()=>{if(!grip&&chosen!==n)select(n)})
    el.addEventListener('click',()=>select(n,{focus:true}))
  }
  function sample(e){
    const x=e.clientX-grip.x,y=e.clientY-grip.y
    return {degree:Math.atan2(x,-y)/radians,r:Math.hypot(x,y)/size}
  }
  function nearest(a){
    let best=chosen,distance=Infinity
    bearings.forEach((b,n)=>{
      const d=Math.abs(nearestAngle(a,b)-a)
      if(d<distance){best=n;distance=d}
    })
    return best
  }
  dial.onpointerdown=e=>{
    if(e.button||!e.isPrimary||grip)return
    const rect=dial.getBoundingClientRect()
    grip={id:e.pointerId,x:rect.left+rect.width/2,y:rect.top+rect.height/2,
      downX:e.clientX,downY:e.clientY,moved:false}
    block=false
    dial.setPointerCapture(e.pointerId)
  }
  dial.onpointermove=e=>{
    if(!grip||grip.id!==e.pointerId)return
    if(!grip.moved&&Math.hypot(e.clientX-grip.downX,e.clientY-grip.downY)<5)return
    grip.moved=true
    dial.classList.add('turning')
    const {degree,r}=sample(e)
    if(r<.069)return
    setAngle(position.snap(nearestAngle(position.value,degree)))
    select(nearest(position.value),{free:true,sound:true})
    refresh()
  }
  function release(e){
    if(!grip||e.pointerId!==grip.id)return
    const {degree,r}=sample(e),moved=grip.moved
    grip=null
    dial.classList.remove('turning')
    block=moved||r>.35||e.type!=='pointerup'
    if(block){
      const n=e.type==='pointerup'&&r>=.069?nearest(degree):chosen
      select(n,{focus:true,sound:true})
    }
  }
  dial.onpointercancel=dial.onpointerup=dial.onlostpointercapture=release
  dial.onclick=e=>{
    e.stopPropagation()
    if(!e.detail||!block)targets[chosen].click()
    block=false
  }
  let wheel=0,when=0,stop=0
  dialog.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.metaKey||!active||grip)return
    e.preventDefault();e.stopPropagation()
    const now=e.timeStamp,delta=Math.abs(e.deltaY)>Math.abs(e.deltaX)?e.deltaY:e.deltaX
    if(now-when>156||Math.sign(delta)!==Math.sign(wheel))wheel=0
    when=now
    if(now<stop)return
    wheel+=delta*(e.deltaMode?32:1)
    if(Math.abs(wheel)<43)return
    const sequence=bearings===desktop?[0,1,2,5,4,3]:[0,1,2,3,4,5]
    select(sequence[cycle(sequence.indexOf(chosen)+Math.sign(wheel),6)],{focus:true,sound:true})
    wheel=0;stop=now+119
  },{passive:false})
  dialog.addEventListener('keydown',e=>{
    if(e.metaKey||e.ctrlKey||e.altKey||!active)return
    if((e.key==='Enter'||e.key===' ')&&e.target.closest('[data-place],.dial')){
      e.preventDefault();targets[chosen].click();return
    }
    if(!e.key.startsWith('Arrow'))return
    e.preventDefault();e.stopPropagation()
    const horizontal=e.key==='ArrowLeft'||e.key==='ArrowRight'
    const across=bearings===desktop?horizontal:!horizontal
    const step=e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:1
    const next=across?(chosen+3)%6:Math.floor(chosen/3)*3+cycle(chosen+step,3)
    select(next,{focus:true,sound:true})
  })
  function updateLocation(){
    readContext()
    site=snapshot.siteIndex
    for(const [i,node] of pins.entries())node.classList.toggle('here',i===site)
    syncLocationText()
    if(chosen>=0)dial.setAttribute('aria-label',names[chosen].textContent+'，当前战区 '+AIRBASE_SITES[site].name)
  }
  function clearEntrance(){
    clearTimeout(paperTimer)
    for(const motion of motions)motion.cancel()
    motions=[]
    labelMotion?.cancel()
  }
  function sync(){
    active=dialog.open&&popup()===dialog&&!document.hidden
    if(!active){
      clearEntrance()
      tick.stop()
      grip=null;dial.classList.remove('turning')
      return
    }
    updateLocation()
    refresh()
  }
  new ResizeObserver(resetLayout).observe(dial)
  dialog.addEventListener('fieldstate',sync)
  document.addEventListener('visibilitychange',sync)
  watchFieldMotion(refresh)
  return ()=>{
    clearEntrance()
    block=false;stop=when=wheel=clock=0
    updateLocation()
    paperTimer=setTimeout(()=>{if(dialog.open)layPaper()},320)
    if(!viewport)viewport=createTacticalViewport(ink)
    resetLayout()
    const entry=Math.max(0,routes.indexOf(location.pathname))
    setAngle(position.snap(bearings[entry]-(p.reduce?0:72)))
    lag.snap(position.value);gear(site,angle,lag.value)
    lightControl()
    select(entry,{focus:true,force:true})
    const act=(...args)=>{const a=animate(...args);if(a)motions.push(a)}
    act($('.terminal-space'),[{opacity:.15},{opacity:1}],296)
    act(world,[{translate:'0 8px -469px',rotate:'-8deg'},{translate:'0 0 0',rotate:'0deg'}],652,0,settle)
    act($('.dial-marks'),[{rotate:'-74deg',opacity:.07},{rotate:'0deg',opacity:1}],754,0,settle)
    targets.forEach((el,n)=>{
      const [x,y]=point(size*.156,bearings[n])
      act(el,[{opacity:0,translate:-x+'px '+-y+'px',scale:'.57'},{opacity:1,translate:'0 0',scale:'1'}],518,65+(n%3)*40,snap)
    })
  }
}
