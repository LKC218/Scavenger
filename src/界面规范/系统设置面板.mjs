/**
 * 全景系统设置 · 大厅和暂停层共用。偏好仅由正式控件库读写，
 * 取景、试听和临时对比不进入游戏存档。
 */
import { DEFAULT_UI_PREFS, loadUiPrefs, saveUiPrefs, playUiSfx } from '/ui/交互控件.mjs';
import { panoramaMarkup, icon } from './系统设置/全景结构.mjs';
import { connectDiagnostics, diagnosticMarkup } from './系统设置/设备诊断.mjs';
import { createAudition } from './系统设置/声源试听.mjs';
import { createStage } from './系统设置/效果演示.mjs';
import { tabs,keys,decode,encode,defaultsFor,renderPanes } from './系统设置/偏好控件.mjs';
export {resolveDualSenseDiagnosticState} from './系统设置/设备诊断.mjs';
export const SETTINGS_CAT_META = Object.freeze({
  video: { eyebrow: '01 // VIDEO & OPTICS', title: '画面与视效', firstPreview: 'aspect' },
  hud: { eyebrow: '02 // HUD & SCALE', title: '界面与地图', firstPreview: 'radar' },
  audio: { eyebrow: '03 // AUDIO & MIX', title: '音频与混音', firstPreview: 'vehAudio' },
  gamepad: { eyebrow: '04 // INPUT & DUALSENSE', title: '操控与手柄', firstPreview: 'prompt' },
});

function escapeAttr(val) {
  return String(val ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildSettingsIds(idPrefix = 'set', idOverrides = {}) {
  const p = String(idPrefix || 'set');
  return {
    workspace: idOverrides.workspace ?? (p === 'set' ? 'settings-workspace' : `${p}-workspace`),
    gamepadPane: idOverrides.gamepadPane ?? (p === 'set' ? 'settings-gamepad-pod' : `${p}-gamepad-pod`),
    backBtn: idOverrides.backBtn ?? `${p}-back-btn`,
    resetPrefs: idOverrides.resetPrefs ?? `${p}-reset-prefs`,
    catNav: idOverrides.catNav ?? `${p}-cat-nav`,
    aspectSelect: idOverrides.aspectSelect ?? `${p}-aspect-select`,
    bloomToggle: idOverrides.bloomToggle ?? `${p}-bloom-toggle`,
    dofSeg: idOverrides.dofSeg ?? `${p}-dof-seg`,
    minimapThemeSeg: idOverrides.minimapThemeSeg ?? `${p}-minimap-theme-seg`,
    sizeSeg: idOverrides.sizeSeg ?? `${p}-size-seg`,
    motionSeg: idOverrides.motionSeg ?? `${p}-motion-seg`,
    hudGlassSeg: idOverrides.hudGlassSeg ?? `${p}-hud-glass-seg`,
    vehAudioToggle: idOverrides.vehAudioToggle ?? `${p}-veh-audio-toggle`,
    vehVolRange: idOverrides.vehVolRange ?? `${p}-veh-vol-range`,
    vehVolTxt: idOverrides.vehVolTxt ?? `${p}-veh-vol-txt`,
    dsDiagCard: idOverrides.dsDiagCard ?? `${p}-ds-diag-card`,
    dsDiagTitle: idOverrides.dsDiagTitle ?? `${p}-ds-diag-title`,
    dsStateBadge: idOverrides.dsStateBadge ?? `${p}-ds-state-badge`,
    dsDiagDesc: idOverrides.dsDiagDesc ?? `${p}-ds-diag-desc`,
    dsTransport: idOverrides.dsTransport ?? `${p}-ds-transport`,
    dsBattery: idOverrides.dsBattery ?? `${p}-ds-battery`,
    dsPadName: idOverrides.dsPadName ?? `${p}-ds-pad-name`,
    dsFeat05: idOverrides.dsFeat05 ?? `${p}-ds-feat05`,
    dsSteamGuide: idOverrides.dsSteamGuide ?? `${p}-ds-steam-guide`,
    dsAuth: idOverrides.dsAuth ?? `${p}-ds-auth`,
    dsReconnect: idOverrides.dsReconnect ?? `${p}-ds-reconnect`,
    dsZero: idOverrides.dsZero ?? `${p}-ds-zero`,
    inputPromptSelect: idOverrides.inputPromptSelect ?? `${p}-input-prompt-select`,
    psSwapToggle: idOverrides.psSwapToggle ?? `${p}-ps-swap-toggle`,
    dsTriggerRange: idOverrides.dsTriggerRange ?? `${p}-ds-trigger-range`,
    dsTriggerTxt: idOverrides.dsTriggerTxt ?? `${p}-ds-trigger-txt`,
    dsHapticRange: idOverrides.dsHapticRange ?? `${p}-ds-haptic-range`,
    dsHapticTxt: idOverrides.dsHapticTxt ?? `${p}-ds-haptic-txt`,
    dsGyroToggle: idOverrides.dsGyroToggle ?? `${p}-ds-gyro-toggle`,
    expFold: idOverrides.expFold ?? `${p}-exp-fold`,
    dsSpeakerToggle: idOverrides.dsSpeakerToggle ?? `${p}-ds-speaker-toggle`,
  };
}


const categories=Object.keys(SETTINGS_CAT_META);
export function mountSystemSettingsPanel(containerEl, options = {}) {
  if (!containerEl) return null;

  const {
    mode = 'shell',
    idPrefix = 'set',
    idOverrides = {},
    backLabel = '返回大厅',
    backTitle = '返回作战大厅',
    backGoto = null,
    headerNavHtml = '',
    escStack = null,
    sizeCtrl = null,
    motionCtrl = null,
    glassCtrl = null,
    dualsenseDriver = null,
    dualsenseLabUrl = '/dev/dualsense-lab',
    isActive = () => true,
    notify = null,
    onBack = null,
    onPrefsApplied = null,
} = options;

const ids=buildSettingsIds(idPrefix,idOverrides);
const ac=new AbortController();
const {signal}=ac;
const $=s=>containerEl.querySelector(s);
const $$=s=>Array.from(containerEl.querySelectorAll(s));
const byId=id=>$('#'+CSS.escape(id));
containerEl.classList.add('ui-settings-shell');
containerEl.innerHTML=panoramaMarkup({
 ids,backLabel:escapeAttr(backLabel),backTitle:escapeAttr(backTitle),headerNavHtml,
 diagnostics:diagnosticMarkup(ids,escapeAttr(dualsenseLabUrl))
});
const frame=$('.ui-settings-panorama'),stage=$('#scvSet-stage'),deck=$('#scvSet-deck'),toast=$('#scvSet-toast'),veil=$('#scvSet-veil'),nav=byId(ids.catNav);
const back=byId(ids.backBtn);
if(backGoto)back.dataset.goto=backGoto;
if(onBack)back.addEventListener('click',onBack,{signal});
nav.insertAdjacentHTML('beforeend',categories.map((key,i)=>`<button role="tab" class="set-cat-btn" data-cat="${key}" id="${ids.catNav}-${i}" aria-controls="${i===3?ids.gamepadPane:ids.workspace+'-'+i}"><small>0${i+1}</small>${SETTINGS_CAT_META[key].title}</button>`).join(''));
deck.innerHTML=renderPanes(ids,categories);
$$('[data-ic]').forEach(el=>el.outerHTML=icon(el.dataset.ic));
$('#scvSet-speaker').innerHTML=Array.from({length:21},(_,i)=>'<circle r="2" cx="'+(930+i%7*10)+'" cy="'+(313+Math.floor(i/7)*8)+'"/>').join('');
const base=decode(loadUiPrefs());
const state={...base,tab:0,scene:0,distance:35,sample:0};
const view={locked:false,selected:'aspect',expanded:false,mapOpen:false};
let opened=false,comparing=false,persisted=null,writing=false,scope=0,restoreTarget=null,toastTimer,diagTimer;
const active=()=>opened&&isActive()&&!signal.aborted;
const blocked=()=>options.blocked?.()||!!document.querySelector('.devp-root,dialog[open]');
const pref=k=>(comparing?base:state)[k];
const list=()=>tabs[state.tab],current=()=>list().find(x=>x.key===view.selected);
const pressed=(el,on)=>el.setAttribute(el.getAttribute('role')==='switch'?'aria-checked':'aria-pressed',String(!!on));
const pc=n=>n+'%';
const {refreshDiagnostics,getDiagnosticsSnapshot,ensureDualSenseModule}=connectDiagnostics({
 ids,byId,dualsenseDriver,signal,notify,isActive:active
});
const helpers={frame,$,$$,state,pref,pc,pressed,icon};
const scene=createStage({...helpers,current,restart,view});
const audio=createAudition({...helpers,slider,notice});
const panes=$$('.set-cat-pane'),buttons=$$('.set-cat-btn');
const rows=new Map($$('.group').map(row=>[row.dataset.key,row]));
const draw=()=>[scene.video,scene.hud,audio.mix,scene.pad][state.tab]();
function notice(text){
 clearTimeout(toastTimer);toast.textContent=text;toast.hidden=false;
 toastTimer=setTimeout(()=>toast.hidden=true,1900);
}
function restart(el,cls){el.classList.remove(cls);void el.offsetHeight;el.classList.add(cls)}
function slider(el,value){
 el.value=value;el.style.setProperty('--val',pc(value));
 const out=el.parentElement.querySelector('output');
 if(out)out.textContent=pc(value);
}
function mark(el,anchor){
 if(!anchor||!el.parentElement.clientWidth)return;
 const par=el.parentElement.getBoundingClientRect(),r=anchor.getBoundingClientRect();
 el.style.left=pc(100*(r.left-par.left)/par.width);el.style.width=pc(100*r.width/par.width);
}
function layout(){
 if(!active()||view.expanded)return;
 mark($('#scvSet-navMark'),buttons[state.tab]);
 mark($('#scvSet-focusLine'),rows.get(view.selected));
 panes[state.tab].querySelectorAll('.shoe').forEach(el=>mark(el,el.parentElement.querySelector('[aria-pressed=true]')));
}
function focusItem(key,scroll=false){
 if(!list().some(x=>x.key===key))return;
 rows.get(view.selected)?.classList.remove('active');
 view.selected=key;
 const row=rows.get(key);
 row.classList.add('active');
 if(scroll)row.scrollIntoView({block:'nearest',inline:'nearest'});
 mark($('#scvSet-focusLine'),row);
}
function sync(){
 frame.dataset.tab=state.tab;frame.dataset.motion=pref('motion');
 $$('.view').forEach((v,i)=>v.hidden=i!==state.tab);
 buttons.forEach((b,i)=>{
   const hit=i===state.tab;
   b.setAttribute('aria-selected',String(hit));b.tabIndex=hit?0:-1;
   b.classList.toggle('is-active',hit);
   panes[i].hidden=!hit;
 });
 $('.sheet-number').textContent='0'+(state.tab+1);
 $$('#scvSet-deck button').forEach(b=>{
   const v=state[b.dataset.set];
   pressed(b,b.dataset.v===undefined?v:v===+b.dataset.v);
   if(b.classList.contains('switch'))b.querySelector('span').textContent=v?'开启':'关闭';
 });
 $$('[data-range]').forEach(el=>slider(el,state[el.dataset.range]));
 focusItem(view.selected);
 $('#scvSet-lock').hidden=state.tab!==0;
 $('#scvSet-tools .toolbar').hidden=state.tab!==0;
 $('#scvSet-replay').hidden=state.tab!==1||view.selected!=='motion';
 $('#scvSet-diag').hidden=state.tab!==3;
 $('#scvSet-expand').hidden=state.tab!==0;
 $('.saved').textContent=persisted===false?'未保存 · 仅本页有效':persisted?'已保存':'自动保存';
 $('.signal').classList.toggle('changed',persisted===true);
 $('.signal').classList.toggle('is-unsaved',persisted===false);
 if(opened){layout();draw()}
}
function syncFromPrefs(next=loadUiPrefs()){
 if(writing||!opened)return;
 const values=decode(next);
 if(keys.every(k=>state[k]===values[k]))return;
 Object.assign(state,values);
 if(!state.engine)audio.stopSound();
 sync();
}
function apply(patch){
 // saveUiPrefs 同步发出通知。屏蔽自身回声，防止滑块输入触发重复绘制。
 let next;
 writing=true;
 try{
 next=saveUiPrefs(patch,{onPersist(ok){
   if(!ok&&persisted!==false)notify?.('设置已生效，未能保存','请允许浏览器保存网站数据，再调整一次设置。','warn');
   persisted=ok;
 }});
 if('uiSize' in patch)sizeCtrl?.setSize?.(next.uiSize,{silent:true,isAuto:false});
 if('motionLevel' in patch)motionCtrl?.setLevel?.(next.motionLevel,{silent:true});
 if('hudGlassMode' in patch)glassCtrl?.setMode?.(next.hudGlassMode,{silent:true});
 onPrefsApplied?.(Object.keys(patch),next);
 }finally{writing=false}
 Object.assign(state,decode(next));
 if(!state.engine)audio.stopSound();
 sync();
}
function switchCategory(cat,{silent=false}={}){
 const index=categories.indexOf(cat);
 if(index<0||!veil.hidden||view.expanded||comparing)return;
 if(index!==state.tab){
   audio.stopSound();
   view.mapOpen=false;
   state.tab=index;
   focusItem(list()[0].key);
   panes[index].scrollTop=panes[index].scrollLeft=0;
   sync();
   if(!silent)playUiSfx('toggle',{resume:true});
   restart($('#scvSet-shutter'),'swipe');
   if(index===1)restart($('#scvSet-hud'),'showHUD');
   if(index===3){refreshDiagnostics();ensureDualSenseModule();updateInput()}
 }
}
function changeTab(i){switchCategory(categories[(i+tabs.length)%tabs.length])}
function set(k,v){
 if(comparing||!veil.hidden)return;
 focusItem(k);
 if(k==='sample'){
  if(state.sample!==v){state.sample=v;audio.selectSource(v)}
  sync();return
 }
 if(k!=='map')view.mapOpen=false;
 if(!view.locked&&['bloom','dof'].includes(k))state.scene=k==='bloom'?1:0;
 if(state[k]===v)draw();
 else {
  apply(encode(k,v));
  if(current().control!=='range')playUiSfx('toggle',{resume:true});
 }
 if(k==='motion')restart($('#scvSet-hud'),'showHUD');
}
function compare(on){
 if(comparing===on||on&&!veil.hidden)return;
 comparing=on;frame.dataset.motion=pref('motion');frame.classList.toggle('comparing',on);$('.compareFlag').hidden=!on;
 draw();if(view.selected==='motion')restart($('#scvSet-hud'),'showHUD');
}
function zoom(){
 if(state.tab!==0)return;
 view.expanded=!view.expanded;frame.classList.toggle('expanded',view.expanded);
 for(const el of [deck,$('header'),$('footer')])el.inert=view.expanded;
 scene.video();if(view.expanded)$('#scvSet-expand').focus({preventScroll:true});else layout()
}
function switchMap(){view.mapOpen=!view.mapOpen;if(view.mapOpen)focusItem('map');scene.hud()}
function modal(type){
 const reset=type==='reset';
 scope=0;compare(false);restoreTarget=document.activeElement;veil.hidden=false;
 $('#scvSet-dialogTitle').textContent=reset?'恢复默认设置':'设备诊断';
 $('#scvSet-detail').hidden=!reset;$('.diagnostics').hidden=reset;
 $$('[data-scope]').forEach(el=>pressed(el,el.dataset.scope==='0'));
 if(!reset){
   refreshDiagnostics();ensureDualSenseModule();
   diagTimer=setInterval(refreshDiagnostics,800);
 }
 for(const el of [deck,stage,$('header'),$('footer')])el.inert=true;
 $(reset?'#scvSet-cancel':'#scvSet-close').focus({preventScroll:true});
}
function closeModal(){
 clearInterval(diagTimer);veil.hidden=true;
 for(const el of [deck,stage,$('header'),$('footer')])el.inert=false;
 if(active())restoreTarget?.focus({preventScroll:true});
 restoreTarget=null;
}
function resetItems(selection,all=false){
 if(selection.includes('sample')){audio.stopSound();audio.selectSource(0);state.sample=0;state.distance=35}
 if(selection.includes('aspect')&&selection.includes('bloom')){state.scene=0;view.locked=false}
 const patch=all?{...DEFAULT_UI_PREFS}:defaultsFor(selection);
 if(Object.keys(patch).length)apply(patch);else sync();
 if(persisted!==false)notice(selection.length===1?current().title+'已恢复默认':'已恢复所选范围');
}
const resetDefaults=()=>resetItems(tabs.flat().map(it=>it.key),true);
function adjust(delta){
 const {key:k,control:opts}=current(),v=state[k];
 set(k,opts==='range'?Math.min(100,Math.max(0,v+delta*5)):opts==='toggle'?1-v:(v+delta+opts.length)%opts.length);
 const row=rows.get(k);
 if(row.contains(document.activeElement))row.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
}
function moveFocus(delta){
 const arr=list(),i=arr.indexOf(current());focusItem(arr[(i+delta+arr.length)%arr.length].key,true);
 const row=rows.get(view.selected);
 (row.querySelector('[aria-pressed=true],input')||row.querySelector('button')).focus({preventScroll:true});
 draw();
}

frame.addEventListener('click',e=>{
 const b=e.target.closest('button'),row=e.target.closest('.group');
 if(comparing)return;
 if(row)focusItem(row.dataset.key);
 if(!b){if(e.target===veil)closeModal();else if(row)draw();return}
 const q=b.dataset;
 if(q.cat){switchCategory(q.cat);return}
 if(q.set){set(q.set,q.v===undefined?1-state[q.set]:+q.v);return}
 if(q.scene!==undefined){state.scene=+q.scene;scene.video();return}
 if(q.audio!==undefined){set('sample',+q.audio);return}
 if(q.scope!==undefined){scope=+q.scope;$$('[data-scope]').forEach(x=>pressed(x,b===x));return}
 if(q.action==='reset'){modal('reset');return}
 switch(b.id){
  case 'scvSet-resetOne':resetItems([view.selected]);break;
  case 'scvSet-close':case 'scvSet-cancel':closeModal();break;
  case 'scvSet-ok':closeModal();if(scope)resetDefaults();else resetItems(list().map(it=>it.key));break;
  case 'scvSet-diag':modal('diag');break;
  case 'scvSet-expand':zoom();break;
  case 'scvSet-lock':view.locked=!view.locked;scene.video();notice(view.locked?'已锁定场景，调节参数时保持当前取景':'已恢复场景联动');break;
  case 'scvSet-replay':restart($('#scvSet-hud'),'showHUD');if(pref('motion')===2)notice('已开启减少动效');break;
  case 'scvSet-mapOpen':switchMap();break;
  case 'scvSet-play':audio.playSound();break;
 }
},{signal});
deck.addEventListener('focusin',e=>{
 const row=e.target.closest('.group');
 if(row&&row.dataset.key!==view.selected){focusItem(row.dataset.key);draw()}
},{signal});
frame.addEventListener('input',e=>{
 const r=e.target;
 if(r.dataset.range)set(r.dataset.range,+r.value);
 if(r.id==='scvSet-distance'){state.distance=+r.value;audio.mix()}
},{signal});
const compareButton=$('#scvSet-compare');
compareButton.addEventListener('pointerdown',e=>{
 if(e.button!==0)return;
 e.currentTarget.setPointerCapture(e.pointerId);compare(true)
},{signal});
for(const event of ['pointerup','pointercancel','lostpointercapture'])compareButton.addEventListener(event,()=>compare(false),{signal});
function release(){if(opened){compare(false);audio.stopSound()}}
window.addEventListener('blur',release,{signal});
document.addEventListener('visibilitychange',()=>{if(document.hidden)release()},{signal});
function popLayer(){
 if(!veil.hidden)closeModal();
 else if(comparing)compare(false);
 else if(view.expanded)zoom();
 else if(view.mapOpen)switchMap();
 else return false;
 return true
}
const hasLayer=()=>!veil.hidden||comparing||view.expanded||view.mapOpen;
if(mode==='shell')escStack?.register(idPrefix+'-return',active,()=>back.click());
escStack?.register(idPrefix+'-layer',()=>active()&&hasLayer(),popLayer);
function cycleDialog(delta){
 const opts=$$('#scvSet-veil :is(button:not(:disabled),a,summary)').filter(el=>el.getClientRects().length);
 const idx=opts.indexOf(document.activeElement);
 opts[(idx+delta+opts.length)%opts.length]?.focus();
}
function handleKey(e){
 if(!active()||blocked()||e.defaultPrevented||e.altKey||e.metaKey||e.ctrlKey||e.isComposing)return;
 const key=e.key.toLowerCase();
 if(key==='escape')return;
 if(!veil.hidden){
  if(key==='tab'){e.preventDefault();cycleDialog(e.shiftKey?-1:1)}
  return
 }
 if(e.code==='Space'){e.preventDefault();compare(true);return}
 if(comparing){e.preventDefault();return}
 if(key==='f'&&state.tab===0){e.preventDefault();if(!e.repeat)zoom();return}
 if(view.expanded)return;
 if(key==='r'){e.preventDefault();if(!e.repeat)modal('reset');return}
 if(key==='m'&&state.tab===1){e.preventDefault();if(!e.repeat)switchMap();return}
 if(['q','e'].includes(key)||/^[1-4]$/.test(key)){
  e.preventDefault();
  if(!e.repeat)changeTab(key==='q'?state.tab-1:key==='e'?state.tab+1:+key-1);
  if(nav.contains(e.target))buttons[state.tab].focus({preventScroll:true});
  return
 }
 if(nav.contains(e.target)){
  const idx={arrowup:state.tab-1,arrowdown:state.tab+1,arrowleft:state.tab-1,arrowright:state.tab+1,home:0,end:3}[key];
  if(idx!==undefined){e.preventDefault();changeTab(idx);buttons[state.tab].focus({preventScroll:true})}
  return
 }
 if(!key.startsWith('arrow'))return;
 if(e.target.type==='range'&&['arrowleft','arrowright'].includes(key))return;
 e.preventDefault();
 if(key==='arrowup'||key==='arrowdown')moveFocus(key==='arrowdown'?1:-1);else adjust(key==='arrowleft'?-1:1);
}
window.addEventListener('keydown',handleKey,{signal});
window.addEventListener('keyup',e=>{if(e.code==='Space'&&opened)compare(false)},{signal});

// 使用大厅与战局既有手柄循环，避免同一次按键同时切换路由和设置分类。
function handlePad(pad,edge,confirm,cancel){
 if(!active()||blocked())return false;
 if(state.tab===3)scene.showInput(pad);
 if(edge(cancel)){if(!popLayer())back.click();return true}
 if(!veil.hidden){
   if(edge(12)||edge(14))cycleDialog(-1);
   if(edge(13)||edge(15))cycleDialog(1);
   if(edge(confirm)&&veil.contains(document.activeElement))document.activeElement.click();
 }else if(view.expanded){if(edge(confirm))zoom()}
 else if(!comparing){
   if(edge(4)||edge(5))changeTab(state.tab+(edge(4)?-1:1));
   else if(edge(12)||edge(13))moveFocus(edge(12)?-1:1);
   else if(edge(14)||edge(15))adjust(edge(14)?-1:1);
   else if(edge(3))modal('reset');
   else if(edge(confirm)){
    if(state.tab===2)audio.playSound();
    else if(state.tab===3)modal('diag');
    else if(state.tab===0)zoom();
    else switchMap()
   }
 }
 return true
}
function updateInput(){
 if(!active()||state.tab!==3)return;
 scene.pad();scene.showInput(scene.device());refreshDiagnostics();
}
for(const evt of ['gamepadconnected','gamepaddisconnected'])window.addEventListener(evt,updateInput,{signal});
function resize(){if(active()){layout();if(state.tab===0)scene.video()}}
const observer=new ResizeObserver(resize);
function open(){
 if(!opened){
  opened=true;Object.assign(base,decode(loadUiPrefs()));Object.assign(state,base);
  observer.observe(frame);
 }
 sync();updateInput();
 document.fonts.ready.then(resize);
}
function close(){
 if(!opened)return;
 opened=false;observer.disconnect();
 clearTimeout(toastTimer);toast.hidden=true;
 if(!veil.hidden)closeModal();
 if(comparing)compare(false);
 if(view.expanded)zoom();
 view.mapOpen=false;
 audio.close();
}
return Object.freeze({
 open,close,syncFromPrefs,switchCategory,getCategory:()=>categories[state.tab],
 refreshDiagnostics,getDiagnosticsSnapshot,resetDefaults,syncFlips:resize,handlePad,hasLayer,
 dispose(){
  close();ac.abort();escStack?.unregister(idPrefix+'-layer');
  if(mode==='shell')escStack?.unregister(idPrefix+'-return');
  containerEl.replaceChildren();
 }
});
}
