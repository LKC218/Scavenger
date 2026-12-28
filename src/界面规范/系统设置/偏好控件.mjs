import { icon } from './全景结构.mjs';
import { DEFAULT_UI_PREFS } from '/ui/交互控件.mjs';

const item=(key,title,ic,desc,control,tag='')=>({key,title,ic,desc,control,tag});
export const tabs=[
 [item('aspect','画面比例','screen','按 F 展开全幅，检查两侧可见范围。',['自适应','16:9','21:9'],'取景'),item('bloom','辉光','sun','在交火区观察火光边缘。',['关闭','开启'],'效果'),item('dof','远景景深','lens','虚化远处塔台，保留近处飞机的细节。',['关闭','柔和','标准'],'效果')],
 [item('map','地图样式','map','自动模式下，小地图用地形，大地图用暗绿。',['自动','地形','暗绿'],'地图'),item('size','界面大小','size','比较单位名牌、兵牌和面板的尺寸。',['紧凑','标准','超大'],'HUD'),item('motion','动效档位','speed','选择界面出现和切换的速度。',['弹力','快速','减少动效'],'动效'),item('glass','界面背景','glass','观察右下方指令面板的透光程度。',['磨砂','不透明'],'HUD')],
 [item('engine','引擎与无线电','sound','关闭声音后保留音量设置。','toggle'),item('volume','混音音量','mix','同时调整载具引擎、旋翼和无线电音量。','range'),item('sample','试听声源','wave','选择样本，播放时可直接切换。',['地面引擎','直升机旋翼','无线电'])],
 [item('prompt','按键图标','pad','图标跟随输入设备或指定平台。',['自动','键鼠','PS5','Xbox'],'输入'),item('swap','○ / × 确认互换','swap','只影响 PS5 的确认和返回键。','toggle','输入'),item('trigger','扳机阻力','trigger','设置右扳机的阻力。','range','反馈'),item('rumble','手柄震动','rumble','调整左右握把的震动强度。','range','反馈'),item('gyro','陀螺仪辅助','gyro','倾斜手柄微调空袭落点。','toggle','反馈')]
];

// 显示档位只在视图内使用，偏好存储和运行时保持正式键与类型。
const fields = {
 aspect:['aspect',['full','16:9','21:9'],'aspectSelect','data-val'],
 bloom:['bloomEnabled',[false,true],'bloomToggle'],
 dof:['dofMode',['off','soft','standard'],'dofSeg','data-dof'],
 map:['minimapThemeMode',['auto','military_glow','phosphor_radar'],'minimapThemeSeg','data-mm-theme'],
 size:['uiSize',['compact','lg','xl'],'sizeSeg','data-size'],
 motion:['motionLevel',['spring','esports','reduced'],'motionSeg','data-motion'],
 glass:['hudGlassMode',['glass','solid'],'hudGlassSeg','data-glass'],
 engine:['vehicleAudioEnabled',[false,true],'vehAudioToggle'],
 volume:['vehicleAudioVolume',null,'vehVolRange','vehVolTxt'],
 prompt:['inputPromptMode',['auto','kbm','ps5','xbox'],'inputPromptSelect','data-val'],
 swap:['psConfirmSwap',[false,true],'psSwapToggle'],
 trigger:['dualsenseTriggerIntensity',null,'dsTriggerRange','dsTriggerTxt'],
 rumble:['dualsenseHapticIntensity',null,'dsHapticRange','dsHapticTxt'],
 gyro:['dualsenseGyroEnabled',[false,true],'dsGyroToggle']
};
export const keys=Object.keys(fields);
export function decode(prefs){
 const values={};
 for(const [key,[name,choices]] of Object.entries(fields)){
  const value=prefs[name]??DEFAULT_UI_PREFS[name];
  values[key]=choices?Math.max(0,choices.indexOf(value)):Math.round(value*100);
 }
 return values;
}
export function encode(key,value){
 const [name,choices]=fields[key];
 return {[name]:choices?choices[value]:value/100};
}
export function defaultsFor(selection){
 return Object.fromEntries(selection.filter(k=>fields[k]).map(k=>{const [name]=fields[k];return [name,DEFAULT_UI_PREFS[name]]}));
}
function thumb(k,i){
 if(k==='aspect')return '<i class="thumb angle"><i class="ratio" data-v="'+i+'"></i></i>';
 if(k==='dof')return '<i class="thumb sc" style="--b:'+i*.098+'cqw"></i>';
 if(k==='bloom')return '<i class="thumb fl '+(i?'lit':'')+'"></i>';
 return '';
}

function buttons(it,ids){
 const k=it.key,opts=it.control;
 const [,values,control,attr]=fields[k]||[];
 const id=control?'id="'+ids[control]+'"':'';
 if(opts==='toggle')return `<button ${id} class="switch" role="switch" aria-label="${it.title}" data-set="${k}"><span></span><i></i></button>`;
 if(opts==='range')return `<div class="rail"><input type="range" ${id} min="0" max="100" data-range="${k}" aria-label="${it.title}"><output id="${ids[attr]}" for="${ids[control]}"></output></div>`;
 return `<div ${id} class="choices" role="group" aria-label="${it.title}">${thumb(k,0)?'':'<i class="shoe"></i>'}${opts.map((label,i)=>`<button data-set="${k}" data-v="${i}" ${attr?attr+'="'+values[i]+'"':''}>${thumb(k,i)}<span>${label}</span></button>`).join('')}</div>`
}
export function renderPanes(ids,categories){
 const aliases={map:'radar',glass:'hudGlass',engine:'vehAudio',volume:'vehVol',swap:'psSwap',rumble:'haptic'};
 return '<div id="scvSet-focusLine"></div>'+tabs.map((items,i)=>`
  <section role="tabpanel" aria-labelledby="${ids.catNav}-${i}" class="set-cat-pane" data-pane="${categories[i]}" id="${i===3?ids.gamepadPane:ids.workspace+'-'+i}" hidden>
  ${items.map(it=>`<article class="group set-row" data-preview="${aliases[it.key]||it.key}" data-key="${it.key}" tabindex="-1">
    <div class="title">${icon(it.ic)}<span>${it.title}</span></div><p>${it.desc}</p>${buttons(it,ids)}</article>`).join('')}</section>`).join('')
}
