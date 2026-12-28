// 声音仅在用户试听时请求。输出波形在音量和距离衰减之后采样。
const clips=[
 '/public/assets/audio/media/106e04f24fb8ef3c2c732750e1e97c545a03c9d57b72db595c692fb5bc001cd1.ogg',
 '/public/assets/audio/media/8af904deabeebe51a0df37c7c20a574e8cc75f1ff05e6c507579bc46824edff7.ogg',
 '/public/assets/radio/v002/1e1d4a188d7a415cea9115751a3879ec288face9373ad0dde94cd27e67e93bc4.wav'
];
export function createAudition({frame,$,$$,state,pref,pc,pressed,icon,slider,notice}){
 let controller;
 const cache=[];
 let ctx,gain,analyser,buffer,raf,voice=null,source=0,token=0,loading=false;
function gainLevel(){return pref('engine')*pref('volume')/100*(source===2?1:1-.9*state.distance/100)}
function trace(){
 const c=$('#scvSet-stream'),p=c.getContext('2d'),w=c.width,h=c.height;
 p.clearRect(0,0,w,h);p.lineWidth=2;p.strokeStyle='#888f96';
 for(let x=0;x<w;x+=16)p.fillStyle='#ffffff56',p.fillRect(x,38,2,4);
 if(!voice){$('.meter i').style.setProperty('--db','0%');$('#scvSet-readout').textContent=loading?'加载中':pref('engine')?'待试听':'已关闭';return;}
 analyser.getFloatTimeDomainData(buffer);
 p.beginPath();let peak=0;
 for(let i=0;i<buffer.length;i++){
  const n=buffer[i];peak=Math.max(peak,Math.abs(n));
  p.lineTo(i*w/buffer.length,40-Math.min(38,Math.max(-38,n*190)));
 }
 p.strokeStyle=getComputedStyle(frame).getPropertyValue('--ui-signal').trim();p.stroke();
 const visual=Math.min(1,Math.sqrt(peak)*1.8);
 $('.meter i').style.setProperty('--db',pc(visual*100));
 if(source!==2){
  const progress=frame.dataset.motion==='2'||matchMedia('(prefers-reduced-motion: reduce)').matches?0:(ctx.currentTime*.67)%1;
  const curve=$('#scvSet-link'),len=curve.getTotalLength();
  $$('#scvSet-pulses circle').forEach((p,i)=>{
   const point=curve.getPointAtLength(len*((progress+i/3)%1));
   p.setAttribute('cx',point.x);p.setAttribute('cy',point.y);p.setAttribute('r',2+visual*5);
  });
  $('#scvSet-pulses').style.opacity=visual;
 }
 $('#scvSet-readout').textContent=peak>.0001?Math.round(20*Math.log10(peak))+' dBFS':'−∞ dBFS';
 raf=requestAnimationFrame(trace);
}
function mix(){
 const radio=source===2,value=state.distance,dist=$('#scvSet-distance');
 slider(dist,value);dist.disabled=radio;$('#scvSet-sound').dataset.sound=source;
 $('#scvSet-rangeBox').hidden=radio;$('#scvSet-radioText').hidden=!radio;
 $('.mix h2').textContent=radio?'无线电报话':'试听距离';
 $('#scvSet-meters').textContent=10+value*4+' m';
 dist.setAttribute('aria-valuetext',10+value*4+' 米');
 $('.track strong').textContent=['Stryker ATGM','MH-47G','地面车长'][source];
 $('.track small').textContent=['地面引擎','直升机旋翼','无线电'][source]+'  /  '+(voice?'播放中':pref('engine')?'待试听':'已关闭');
 $('#scvSet-pulses').innerHTML=voice&&!radio?'<circle/><circle/><circle/>':'';
 if(!radio){
  const sx=source?1290:591,sy=source?246:386,r=source?200:100,dir=source?-1:1;
  const lx=sx+dir*(r+116+value*(source?1.84:2.76)),ly=sy+(source?70:16)+value*(source?1.4:.55);
  $('#scvSet-listener').style.left=pc(lx/19.2);$('#scvSet-listener').style.top=pc(ly/7.02);
  const slope=(ly-sy)/Math.abs(lx-sx);
  const edge=r/Math.hypot(1,slope*r/(source?107:60));
  const d='M'+(sx+dir*edge)+' '+(sy+slope*edge)+'L'+lx+' '+ly;
  for(const path of $$('#scvSet-link,#scvSet-linkBack'))path.setAttribute('d',d);
 }
 pressed($('#scvSet-play'),!!voice);
 $('#scvSet-sound').classList.toggle('muted',!pref('engine')||!pref('volume'));
 $$('[data-audio]').forEach(b=>{pressed(b,+b.dataset.audio===source);b.classList.toggle('playing',!!voice&&+b.dataset.audio===source)});
 $('#scvSet-play').innerHTML=icon(voice?'stop':'play')+(voice?'停止试听':loading?'取消加载':pref('engine')?'开始试听':'声音已关');$('#scvSet-play').disabled=!pref('engine');
 if(gain)gain.gain.setTargetAtTime(gainLevel(),ctx.currentTime,.018);
 cancelAnimationFrame(raf);trace();
}
function stopSound(){
 token++;loading=false;controller?.abort();controller=null;
 if(voice){voice.onended=null;voice.stop();voice.disconnect();voice=null}
 cancelAnimationFrame(raf);if(state.tab===2)mix();
}
async function playSound(){
 if(loading||voice){stopSound();return}
 if(!pref('engine'))return;
 const seq=++token;loading=true;controller=new AbortController();const signal=controller.signal;mix();
 try{
  if(!ctx){
   ctx=new AudioContext();gain=ctx.createGain();analyser=ctx.createAnalyser();analyser.fftSize=1024;
   buffer=new Float32Array(analyser.fftSize);gain.connect(analyser);analyser.connect(ctx.destination);
  }
  await ctx.resume();
  const response=await fetch(clips[source],{signal});
  if(!response.ok)throw new Error('audio-fetch-'+response.status);
  const data=await response.arrayBuffer();
  const clip=await ctx.decodeAudioData(data);
  if(seq!==token)return;
  voice=ctx.createBufferSource();voice.buffer=clip;voice.loop=source!==2;voice.connect(gain);
  voice.onended=()=>{if(seq===token){voice.disconnect();voice=null;mix()}};
  gain.gain.cancelScheduledValues(ctx.currentTime);gain.gain.value=gainLevel();voice.start();loading=false;controller=null;mix();
 }catch(e){
  if(seq!==token||e?.name==='AbortError')return;
  controller=null;stopSound();notice('当前浏览器无法播放该样本。')
 }
}

 function selectSource(index){
   const resume=!!voice||loading;
   stopSound();source=index;
   if(resume&&pref('engine'))playSound();
 }
 function close(){
  stopSound();
  if(ctx){ctx.close().catch(()=>{});ctx=gain=analyser=buffer=null}
 }
 return {selectSource,playSound,stopSound,mix,close};
}
