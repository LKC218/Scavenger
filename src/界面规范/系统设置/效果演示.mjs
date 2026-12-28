import {getStandardAspectSpec,layoutAspectFrameBox} from '/src/程序化地图/渲染基线.mjs';

// 所有画幅都用宿主的完整视口计算。全景带按相同黑边比例显示局部构图。
export function createStage({frame,$,$$,state,pref,pc,pressed,icon,current,restart,view}){
function aim(){
 const w=$('#scvSet-world'),wide=pref('aspect')===2;
 const space=w.getBoundingClientRect(),scale=wide ? .85 : 1;
 const height=space.width*scale*9/16;
 if(!space.height)return;
 const pos=(p,x,y)=>{
  const style=$(p).style;
  style.left=pc((.5+(x/1920-.5)*scale)*100);style.top=pc(52+(y/1080-.52)*height*100/space.height);
 };
 pos('.beacon',691,271);pos('#scvSet-exhaust',951,797);
}
function video(){
 const a=pref('aspect'),b=pref('bloom'),d=pref('dof'),fire=!!state.scene,crop=$('#scvSet-crop');
 if(crop.dataset.scene!==String(state.scene))restart($('#scvSet-world'),'changing');
 crop.classList.toggle('wide',a===2);crop.dataset.scene=state.scene;crop.dataset.light=b;
 crop.style.setProperty('--blur',(d*.161)+'cqw');crop.style.setProperty('--depth',d?1:0);
 $('#scvSet-video').classList.toggle('dark',fire);$('#scvSet-video').classList.toggle('dim',a===2);
 $$('#scvSet-tools [data-scene]').forEach((el,i)=>pressed(el,i===state.scene));
 $('#scvSet-location').textContent=fire?'交火区':'空军基地中枢';$('#scvSet-station').textContent=fire?'SECTOR 09':'AIRBASE 01';
 pressed($('#scvSet-lock'),view.locked);$('#scvSet-lock').innerHTML=icon(view.locked?'lock':'unlock');
 $('#scvSet-lock').title=view.locked?'解除场景锁定':'锁定当前场景';$('#scvSet-lock').setAttribute('aria-label',$('#scvSet-lock').title);
 const width=frame.clientWidth,height=frame.clientHeight;
const spec=getStandardAspectSpec(['full','16:9','21:9'][a],width,height);
const box=a?layoutAspectFrameBox(spec.ratio,width,height):{width,height};
const photo=$('#scvSet-photo');
photo.style.width=pc(100*box.width/(width||1));
photo.style.height=pc(100*box.height/(height||1));
const value=view.selected==='bloom'?(b?'开启':'关闭'):view.selected==='dof'?['关闭','柔和','标准'][d]:[`自适应 · ${width}×${height}`,'16:9 · 标准','21:9 · 超宽'][a];
 $('#scvSet-metric').innerHTML=current().title+'<small>'+value+'</small>';
 $('#scvSet-remark').textContent=box.width<width?'固定画幅，左右保留黑边。':box.height<height?'固定画幅，上下保留黑边。':a?'当前窗口与画幅一致，画面铺满。':'自动匹配窗口，当前画面铺满。';
 if(view.selected==='dof'&&fire)$('#scvSet-remark').textContent='留意远处树冠和近处爆点的清晰度。';
 if(view.selected==='dof'&&!fire)$('#scvSet-remark').textContent=['塔台和飞机都保持清晰。','远处塔台边缘轻微虚化。','远处塔台虚化，近处飞机清晰。'][d];
 if(view.selected==='bloom'&&fire)$('#scvSet-remark').textContent=b?'爆点外沿泛起光晕，烟尘边缘更亮。':'观察火线与烟尘交界处的轮廓。';
 if(view.selected==='bloom'&&!fire)$('#scvSet-remark').textContent=b?'塔台信号灯和尾焰带有光晕。':'塔台信号灯和尾焰收窄。';
 $('#scvSet-expand').innerHTML=icon(view.expanded?'close':'frame');
 $('#scvSet-expand').title=view.expanded?'退出全幅 (Esc)':'查看全幅 (F)';$('#scvSet-expand').setAttribute('aria-label',$('#scvSet-expand').title);
 aim();
}
function hud(){
 const t=pref('map'),sz=pref('size');
 $('#scvSet-hud').style.fontSize=[.96,1.16,1.38][sz]+'cqw';
 $('#scvSet-hud').classList.toggle('solid',!!pref('glass'));
 const btn=$('#scvSet-mapOpen'),dyn=view.selected==='map';
 $('#scvSet-hud').dataset.focus=view.selected;
 $('#scvSet-replay').hidden=view.selected!=='motion'||view.mapOpen;
 btn.dataset.lit=String(dyn);
 const title=dyn?(t?['','地形样式','暗绿样式'][t]:'自动切换'):current().title;
 $('#scvSet-hudTitle').textContent=title;
 const details={size:['紧凑','标准','超大'][sz]+'　/　单位名牌与兵牌',motion:['弹力过渡','快速切换','减少动效'][pref('motion')],glass:pref('glass')?'不透明　/　遮挡后方场景':'磨砂　/　可见后方场景'};
 $('#scvSet-hudHint').innerHTML=dyn?'<span>小地图 · '+(t===2?'暗绿':'地形')+'</span><kbd>M</kbd>战术地图 · '+(t===1?'地形':'暗绿'):details[view.selected];btn.classList.toggle('open',view.mapOpen);
 btn.setAttribute('aria-expanded',view.mapOpen);btn.querySelector('.mini span').textContent=(view.mapOpen?'战术地图':'小地图')+' · '+(t===2||!t&&view.mapOpen?'暗绿':'地形');
 btn.querySelector('.map').classList.toggle('green',t===2||t===0&&view.mapOpen);
}

function device(){try{return Array.from(navigator.getGamepads?.()||[]).find(p=>p?.connected)}catch{return null}}
function drawKeys(){
 const lines=[['Esc','1','2','3','4','5','6','7','8','9','0','–','=','←'],['Tab','Q','W','E','R','T','Y','U','I','O','P','[',']','\\'],['Caps','A','S','D','F','G','H','J','K','L',';','’','Enter'],['Shift','Z','X','C','V','B','N','M',',','.','/','Shift'],['Ctrl','Alt','Space','Alt','Ctrl','←','↑','↓','→']];
 const widths=[[1,1,1,1,1,1,1,1,1,1,1,1,1,2],[1.5,...Array(12).fill(1),1.5],[1.8,...Array(11).fill(1),2.2],[2.2,...Array(10).fill(1),2.8],[1.3,1.3,5.8,1.3,1.3,1,1,1,1]];
 const keys=lines.map((line,i)=>{let x=324;return line.map((key,j)=>{
  const w=widths[i][j]*66-7,lit=['Enter','Esc'].includes(key),pos=x;x+=w+7;
  return '<g transform="translate('+pos+' '+(203+i*65)+')"><rect y="4" width="'+w+'" height="56" rx="7" fill="#080a0e"/><rect width="'+w+'" height="54" rx="6" stroke="#555c62" fill="'+(lit?'var(--ui-signal)':'url(#scvSet-body)')+'"/><text text-anchor="middle" x="'+w/2+'" y="34" style="fill:'+(lit?'var(--ui-ink)':'#fafafa')+'">'+key+'</text></g>';
 }).join('')}).join('');
 $('#scvSet-keyboard').innerHTML='<g filter="url(#scvSet-float)"><rect x="297" y="176" width="1038" height="377" rx="22" fill="url(#scvSet-body)"/>'+keys+'<rect x="1433" y="149" width="208" height="397" rx="100" fill="url(#scvSet-shell)" stroke="#9ba0a7" stroke-width="2"/><path d="M1434 303H1640M1537 149V303" stroke="#26292c" stroke-width="3"/><rect x="1520" y="202" width="34" height="79" rx="16" fill="#121519"/><rect x="1527" y="210" width="20" height="59" rx="10" fill="url(#scvSet-rubber)"/></g>';
}
function pad(){
 const real=device();
 const swap=pref('swap'),mode=pref('prompt'),hero=$('#scvSet-pad');
 const auto=real&&/xbox|xinput|045e/i.test(real.id)?3:2;
 const type=view.selected==='swap'||view.selected==='gyro'||view.selected==='trigger'?2:mode===1&&view.selected==='rumble'?auto:mode||auto;
 const xb=type===3,kb=type===1;
 hero.dataset.mode=type;
 $('#scvSet-padStatus').textContent=kb?'键盘与鼠标':xb?'Xbox':'DualSense';
 $('#scvSet-padHint').textContent=kb?'键位示意':(real?'已连接手柄':'未连接手柄')+'　/　'+(mode&&type!==mode?'功能示意':'按键示意');
 const ok=kb?'Enter':xb?'A':swap?'○':'×',back=kb?'Esc':xb?'B':swap?'×':'○';
 $('.keys').innerHTML='<span><kbd>'+ok+'</kbd>确认</span><span><kbd>'+back+'</kbd>返回</span>';
 const labels=xb?['Y','B','A','X']:['△','○','×','□'],coords=[[1229,182],[1292,245],[1229,308],[1166,245]];
 $('#scvSet-faceButtons').innerHTML=kb?'':coords.map(([x,y],i)=>{
  const lit=labels[i]===ok;
  const sym=['M-12 10L0-11 12 10Z','M12 0a12 12 0 1 1-24 0a12 12 0 1 1 24 0','M-10-10L10 10M-10 10L10-10','M-10-10h20v20h-20Z'][i];
  const content=xb?'<text text-anchor="middle" y="9" style="fill:'+(lit?'var(--ui-ink)':['#ffca28','#ff725e','#a4ed6a','#6fbeff'][i])+'">'+labels[i]+'</text>':'<path d="'+sym+'" stroke="'+(lit?'#15171a':'#535e69')+'" stroke-width="3.3" fill="none" stroke-linecap="round"/>';
  return '<g class="padkey '+(lit?'hit':'')+'" transform="translate('+x+' '+y+')"><circle r="30" cy="2" fill="#737a80" stroke="url(#scvSet-rim)" stroke-width="2"/><circle r="28" fill="#23262a"/><circle r="26" cy="-2" fill="'+(lit?'var(--ui-signal)':xb?'url(#scvSet-cap)':'url(#scvSet-glassKey)')+'"/><path d="M-21-10Q0-36 21-10Q0-3-21-10" fill="url(#scvSet-keyshine)"/>'+content+'</g>';
 }).join('');
 if(kb&&!$('#scvSet-keyboard').childElementCount)drawKeys();
 const points=kb?[]:[
  ['prompt',1332,213,1522,227,'按键图标',mode?['自动','键鼠','PS5','Xbox'][mode]:'自动'],
  ['rumble',615,473,382,444,'握把震动',pc(pref('rumble'))],
  ...(xb?[['confirm',1256,333,1533,405,'确认键','A']]:[
   ['trigger',1196,73,1489,105,'R2 扳机阻力',pc(pref('trigger'))],
   ['swap',swap?1316:1256,swap?271:334,1533,405,'PS5 确认键',swap?'○':'×'],
   ['gyro',806,65,407,203,'陀螺仪辅助',pref('gyro')?'已开启':'已关闭']
  ])
 ];
 $('#scvSet-annotations').innerHTML=points.map(([k,x,y,l,m,name,v])=>{
  const right=x<l,align=right?'start':'end',tx=l+(right?10:-10),elbow=l+(right?-80:80);
  const path=k==='gyro'?'M806 65H608L491 203H407':'M'+x+' '+y+'L'+elbow+' '+m+'H'+l;
  return '<g data-pointer="'+k+'" class="'+(view.selected===k?'focus':'')+'"><path class="leader" d="'+path+'"/><circle class="hot" cx="'+x+'" cy="'+y+'" r="6"/><text text-anchor="'+align+'" x="'+tx+'" y="'+(m+6)+'">'+name+'</text><text class="minor" text-anchor="'+align+'" x="'+tx+'" y="'+(m+37)+'">'+v+'</text></g>';
 }).join('');
 $('#scvSet-hardware .r2').classList.toggle('hit',view.selected==='trigger'&&!!pref('trigger'));
 $('#scvSet-hardware .r2').setAttribute('transform','translate(0 '+(view.selected==='trigger'?(100-pref('trigger'))*.13:0)+')');
 $('#scvSet-shake').style.opacity=view.selected==='rumble'?pref('rumble')/100:0;
 $('#scvSet-tilt').style.opacity=view.selected==='gyro'||pref('gyro')?1:.65;
}

function showInput(d){
 if($('#scvSet-pad').dataset.mode==='1')return;
    for(let i=0;i<2;i++)$(($('#scvSet-pad').dataset.mode==='3'?'#scvSet-xstick':'#scvSet-stick')+i).setAttribute('transform','translate('+((d?.axes[i*2]||0)*15)+' '+((d?.axes[i*2+1]||0)*15)+')');
   $$('.padkey').forEach((el,i)=>el.style.opacity=d?.buttons[[3,1,0,2][i]]?.pressed?.55:1);

}
return {video,hud,pad,device,showInput};
}
