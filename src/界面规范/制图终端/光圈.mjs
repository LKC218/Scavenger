// YHMX 3.0.1（MIT），iris-gate.js 的九叶轨迹与绘制，许可见同目录 LICENSE.md。
import {leaves,arc,blade,shutter,at} from './aperture.mjs'
import { p, watchFieldMotion } from './适配.mjs';

// 导航的光圈先完全闭拢，待相纸换好后在同一处张开。每片下沿压着下一片。
const colors=['#222831','#2d343d','#1b2128','#232932','#191e24','#2e343c','#212731','#292f38','#1b222b']
function paintGate(ctx,w,h,t,x,y){
  const {radius,fraction,size}=shutter(t,w,h,x,y)
  const parts=Array.from({length:leaves},(_,i)=>blade(radius,i))
  const bands=Math.min(w,h)/900
  ctx.clearRect(0,0,w,h)
  if(fraction>=1)return
  ctx.save()
  ctx.translate(x,y)
  const place=([u,v])=>[u*size,v*size]
  for(const [i,a] of parts.entries()){
    const b=parts[(i+1)%leaves]
    const from=place(a.tip),to=place(b.tip)
    ctx.beginPath()
    ctx.moveTo(...from)
    ctx.lineTo(...to)
    ctx.lineTo(...place(b.rim))
    ctx.arc(0,0,size,b.outer,a.outer,true)
    ctx.closePath()
    const d=a.angle+Math.PI/2
    const ink=ctx.createLinearGradient(...from,from[0]+Math.cos(d)*size*.47,from[1]+Math.sin(d)*size*.47)
    ink.addColorStop(0,'#111519');ink.addColorStop(.092,colors[i])
    ink.addColorStop(1,'#171c21')
    ctx.fillStyle=ink;ctx.fill()
    ctx.strokeStyle='#101317';ctx.lineWidth=1.85;ctx.stroke()
  }
  for(const [i,a] of parts.entries()){
    const b=parts[(i+1)%leaves],key=i%3===0
    const from=place(a.tip),to=place(b.tip)
    ctx.beginPath();ctx.moveTo(...from);ctx.lineTo(...place(a.rim))
    ctx.strokeStyle=key?'#c1cbd1b0':'#95b3bf63';ctx.lineWidth=1.23;ctx.stroke()
    ctx.beginPath();ctx.moveTo(...from);ctx.lineTo(...to)
    ctx.strokeStyle=key?'#ffec00':'#f6f5ee';ctx.lineWidth=key?2.6:1.7;ctx.stroke()
    ctx.save();ctx.translate(...from);ctx.rotate(a.angle)
    const k=Math.max(.64,Math.min(1.5,bands)),length=size*a.free
    ctx.beginPath();ctx.moveTo(29*k,9*k);ctx.lineTo(length*.75,9*k)
    ctx.strokeStyle=key?'#fff05d':'#d4e7f47d'
    ctx.setLineDash([1.55*k,5.6*k]);ctx.lineWidth=6*k;ctx.stroke()
    ctx.setLineDash([])
    if(key){
      ctx.beginPath();ctx.rect(18*k,6*k,6*k,6*k);ctx.fillStyle='#ffec00';ctx.fill()
    }
    ctx.restore()
  }
  ctx.rotate(parts[0].angle)
  const R=Math.max(72,Math.min(w,h)*.238)+radius*size*1.07
  ctx.strokeStyle='#daedff70';ctx.lineWidth=1.2
  ctx.beginPath();ctx.arc(0,0,R,0,2*Math.PI);ctx.stroke()
  ctx.strokeStyle='#ffec00';ctx.lineWidth=4
  for(let j=0;j<3;j++){
    ctx.beginPath();ctx.arc(0,0,R+9,3*arc*j+.07,3*arc*j+.64);ctx.stroke()
  }
  ctx.strokeStyle='#e4edf3';ctx.lineWidth=1.15;ctx.beginPath()
  for(let i=0;i<144;i++){
    const a=i*Math.PI/72
    ctx.moveTo(...at(a,R+9));ctx.lineTo(...at(a,R+(i%16?i%4?15:19:27)))
  }
  ctx.stroke()
  ctx.restore()
}

// 仅在转场期间分配屏幕画布。闭合帧切换底图，慢帧跳过闭合区间也只切换一次。
export function playFieldIris(onClosed, onDone) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx || p.reduce) {
    onClosed?.();
    onDone?.();
    return () => {};
  }
  canvas.className = 'ui-field-iris';
  canvas.setAttribute('aria-hidden','true');
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:10000';
  const w = innerWidth, h = innerHeight;
  const density = Math.min(1.5,devicePixelRatio,2160/Math.max(w,h));
  canvas.width = Math.round(w*density);
  canvas.height = Math.round(h*density);
  ctx.scale(density,density);
  document.body.append(canvas);
  const start = performance.now(), duration = 548;
  let frame, switched = false, disposed = false;
  const off = watchFieldMotion(still => { if (still) step(); });
  function dispose() {
    if (disposed) return;
    disposed = true;
    off();
    cancelAnimationFrame(frame);
    clearTimeout(fallback);
    canvas.remove();
    canvas.width = canvas.height = 1;
  }
  function step() {
    if (disposed) return;
    const t = p.reduce ? 1 : (performance.now()-start)/duration;
    if (t >= .34 && !switched) {
      switched = true;
      onClosed?.();
      if (disposed) return;
    }
    if (t >= 1) {
      dispose();
      onDone?.();
      return;
    }
    paintGate(ctx,w,h,t,w/2,h/2);
    frame = requestAnimationFrame(step);
  }
  // 标签页转到后台也要完成冷启动交接。
  const fallback = setTimeout(step,duration+50);
  step();
  return dispose;
}
