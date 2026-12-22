// YHMX Field Terminal 3.0.1 · compass.js（MIT）。原始弧面与分度，许可见本目录 LICENSE.md。
import { Spring, runner, snap, settle, limit } from './kinetics.mjs';
import { animate, p, beep, routes, watchFieldMotion } from './适配.mjs';
import { icon } from './icons.mjs';

const R=172
const radians=a=>a*Math.PI/180
const point=(r,a)=>[r*Math.sin(radians(a)),r*Math.cos(radians(a))]
const q=(r,a)=>point(r,a).map(v=>v.toFixed(2)).join(',')
function disc(){
  const arc=(r,start,end)=>'M'+q(r,start)+'A'+r+','+r+' 0 0 0 '+q(r,end)
  const targets=Array.from({length:5},(_,i)=>-68+i*34)
  const face=arc(224,-86,86)+'L'+q(22,86)+'A22,22 0 0 1 '+q(22,-86)+'Z'
  const marks=Array.from({length:83},(_,i)=>{
    const t=(i-41)*2,major=i%5===1
    return '<path d="M'+q(major?115:120,t)+'L'+q(128,t)+'" stroke-width="'+(major?1.68:.8)+'"/>'
  }).join('')
  return '<path d="'+face+'" fill="#121517" opacity=".98"/>'+
    '<g stroke="#9da1a3" fill="none" stroke-width=".75">'+
    '<path opacity=".54" d="'+arc(216,-81,81)+arc(105,-79,79)+arc(77,-70,70)+'"/>'+
    '<path d="'+arc(38,-81,81)+'" stroke="var(--ui-signal)" stroke-width="2"/>'+
    '<path d="'+arc(109,-77,77)+'" stroke-dasharray=".6 4.2"/>'+marks+
    targets.map((t,i)=>'<path d="M'+q(134,t-17)+'L'+q(216,t-17)+'" opacity="'+(i?.55:0)+'"/>').join('')+
    '</g>'
}

// 快选沿用转盘路由。出击留在完整转盘，避免拖动时误入对局。
const stops = [
  [5,'home','大厅','HOME'], [0,'projects','武器库','ARMORY'],
  [3,'ideas','百科','CODEX'], [2,'overflight','工坊','EDITOR'], [4,'settings','设置','SYSTEM'],
];
const axis = i => i*34-68;
const current = () => Math.max(0,stops.findIndex(([id]) => routes[id] === location.pathname));
const triggerAt = target => target?.closest?.('button.ui-field-trigger:not(:disabled)');
const visibleTrigger = () => [...document.querySelectorAll('button.ui-field-trigger')].find(el =>
  el.getClientRects().length && !el.disabled && el.checkVisibility?.({visibilityProperty:true}) !== false);

export function installFieldCompass({navigate, blocked}) {
  let panel, face, hand, needle, label, keys, origin, grip, timer, released;
  let selected = 0, lastStep = -Infinity, entrance = [], cancelledPointer;
  const angle = new Spring(-68,4.44,.595,.018);
  const active = () => Boolean(panel?.open);
  function draw() {
    hand.style.rotate = -angle.value+'deg';
    needle.style.rotate = (90 + origin.dir*(90-angle.value))+'deg';
  }
  const tick = runner(dt => {
    angle.step(dt);
    draw();
    return angle.moving;
  });
  function select(i, sound = false) {
    if (i !== selected && sound) beep();
    selected = i;
    keys.forEach((key,k) => {
      key.classList.toggle('armed', k === i);
      key.tabIndex = k === i ? 0 : -1;
    });
    label.textContent = stops[i][2];
    angle.target = axis(i);
    if (p.reduce || !angle.moving) { tick.stop(); angle.snap(); draw(); }
    else tick();
  }
  function reset() {
    clearTimeout(timer);
    if (grip) cancelledPointer = grip.id;
    grip = null;
    tick.stop();
    entrance.forEach(a => a?.cancel());
    entrance = [];
  }
  function close(restore = true) {
    reset();
    if (!active()) return;
    const btn = origin.btn;
    btn.removeAttribute('data-fan-covered');
    btn.setAttribute('aria-expanded','false');
    panel.close();
    if (restore && btn.isConnected) btn.focus({preventScroll:true});
  }
  function commit(i) {
    const url = routes[stops[i][0]];
    close();
    beep();
    if (location.pathname !== url) navigate(url);
  }
  function build() {
    panel = document.createElement('dialog');
    panel.className = 'ui-field-compass';
    panel.id = 'field-compass';
    panel.setAttribute('aria-label','快速导航');
    panel.innerHTML = `<div class="fan-origin">
      <div class="fan-face" aria-hidden="true">
        <svg viewBox="-230 -36 460 278">${disc()}</svg>
        <div class="fan-hand"><i></i></div>
      </div>
      <span class="fan-readout" aria-hidden="true"></span>
      <button class="fan-hub" type="button" aria-label="收起快速导航" title="收起 (Esc)"><i></i></button>
      ${stops.map(([,glyph,title,sub],i) => `<button class="fan-stop" type="button" aria-keyshortcuts="${i}" aria-label="${title}">
        ${icon(glyph)}<b>${title}</b><small aria-hidden="true">${i} / ${sub}</small></button>`).join('')}
    </div>`;
    document.body.append(panel);
    face = panel.querySelector('.fan-face');
    hand = panel.querySelector('.fan-hand');
    needle = panel.querySelector('.fan-hub i');
    label = panel.querySelector('.fan-readout');
    keys = [...panel.querySelectorAll('.fan-stop')];
    keys.forEach((el,i) => {
      el.onfocus = () => select(i);
      el.onclick = () => commit(i);
    });
    panel.addEventListener('pointermove', e => {
      if (grip || e.pointerType === 'touch' || !(e.movementX || e.movementY)) return;
      const i = keys.indexOf(e.target.closest('.fan-stop'));
      if (i >= 0 && i !== selected) move(i);
    });
    panel.addEventListener('click',e => {
      if (e.target === panel || e.target.closest('.fan-hub')) close();
    });
    panel.addEventListener('cancel', e => { e.preventDefault(); close(); });
    panel.addEventListener('wheel', e => {
      if (e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (grip || e.timeStamp-lastStep < 88) return;
      lastStep = e.timeStamp;
      move(limit(selected+Math.sign(e.deltaY || e.deltaX),0,4));
    },{passive:false});
  }
  function move(i) {
    select(i,true);
    keys[i].focus({preventScroll:true});
  }
  function show(btn,keyboard = false) {
    if (!btn || blocked() || active()) return;
    if (!panel) build();
    const b = btn.getBoundingClientRect();
    const w = innerWidth, h = innerHeight;
    const dir = b.top+b.height/2 > h/2 ? -1 : 1;
    const y = limit(b.top+b.height/2,24,h-24);
    const size = Math.min(510,w*.93,h*1.13,((dir>0 ? h-y : y)-8)*460/230);
    const x = limit(b.left+b.width/2,size/2,w-size/2);
    origin = {btn,x,y,dir,r:size/460};
    panel.dataset.side = dir > 0 ? 'down' : 'up';
    panel.style.setProperty('--fan-size',size+'px');
    panel.style.setProperty('--fan-left',x+'px');
    panel.style.setProperty('--fan-top',y+'px');
    lastStep = -Infinity;
    angle.snap(axis(current()));
    select(current());
    keys.forEach((el,i) => {
      const [dx,dy] = point(R*origin.r,axis(i));
      el.style.left = dx+'px';
      el.style.top = dy*dir+'px';
      if (routes[stops[i][0]] === location.pathname) el.setAttribute('aria-current','page');
      else el.removeAttribute('aria-current');
    });
    btn.toggleAttribute('data-fan-covered',Math.abs(x-b.left-b.width/2)<b.width/2+20);
    btn.setAttribute('aria-expanded','true');
    panel.showModal();
    if (keyboard) keys[selected].focus({preventScroll:true});
    beep();
    entrance = [animate(face,[{scale:'.23 .12',opacity:0},{scale:'1 1',opacity:1}],481,0,settle),
      ...keys.map((el,i) => {
        const [dx,dy] = point(R*origin.r,axis(i));
        return animate(el,[{opacity:0,translate:-dx*.855+'px '+(-dy*dir*.855)+'px',rotate:axis(i)*.5+'deg'},
          {opacity:1,translate:'0px 0px',rotate:'0deg'}],533,Math.abs(i-selected)*29,snap);
      })];
  }
  function pick(e) {
    const dx=e.clientX-origin.x, dy=(e.clientY-origin.y)*origin.dir;
    const span=Math.hypot(dx,dy);
    const deg=limit(Math.atan2(dx,Math.max(.01,dy))*180/Math.PI,-68,68);
    // 当贴边入口迫使轴心内移，手指仍在原按钮附近时也属于取消区。
    grip.chosen=Math.hypot(e.clientX-grip.x,e.clientY-grip.y)>origin.r*36 && span>origin.r*64 && span<origin.r*302 && dy>-5;
    select(grip.chosen ? Math.round((deg+68)/34) : current(),grip.chosen);
  }
  window.addEventListener('pointerdown',e => {
    released = null;
    cancelledPointer = undefined;
    const btn = triggerAt(e.target);
    if (!btn || e.button || !e.isPrimary || grip || blocked() || active()) return;
    grip = {id:e.pointerId,btn,x:e.clientX,y:e.clientY,moved:false};
    btn.setPointerCapture(e.pointerId);
    timer = setTimeout(() => { if (grip) show(btn); },286);
  },true);
  window.addEventListener('pointermove', e => {
    if (!grip || grip.id !== e.pointerId) return;
    if (!grip.moved && Math.hypot(e.clientX-grip.x,e.clientY-grip.y)<6) return;
    clearTimeout(timer);
    grip.moved = true;
    if (!active()) show(grip.btn);
    if (active()) pick(e);
  },true);
  function release(e) {
    // 按着鼠标按 Esc 或切页时，捕获仍可能把下一次 click 送给原入口。
    if (e.type === 'pointerup' && e.pointerId === cancelledPointer) {
      released = {x:e.clientX,y:e.clientY,time:e.timeStamp};
      cancelledPointer = undefined;
      return;
    }
    if (!grip || grip.id !== e.pointerId) return;
    clearTimeout(timer);
    if (e.type !== 'pointerup') {close();return;}
    if (active() && grip.moved) pick(e);
    const prev = grip;
    grip = null;
    if (!active()) return; // 普通轻点由原有 click 打开六站转盘。
    released = {x:e.clientX,y:e.clientY,time:e.timeStamp};
    if (prev.moved && prev.chosen) commit(selected);
    else if (prev.moved) close();
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) window.addEventListener(type,release,true);
  // 触控设备抬手后可能向新页面补发一次点击。仅吞掉同一位置、同一次手势的事件。
  window.addEventListener('click',e => {
    if (!released || !e.isTrusted || !e.detail) return;
    const last=released;
    released=null;
    if (e.timeStamp-last.time>700 || Math.hypot(e.clientX-last.x,e.clientY-last.y)>12) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  },true);
  window.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || e.keyCode===229 || e.altKey || e.ctrlKey || e.metaKey ||
        e.target.closest?.('input,textarea,[contenteditable=true]')) return;
    const k = e.key.toLowerCase();
    if (!active()) {
      if ((k !== 'n' && !(triggerAt(e.target) && ['arrowdown','arrowup'].includes(k))) || blocked()) return;
      const btn = triggerAt(e.target) || visibleTrigger();
      if (!btn) return;
      if (!e.repeat) show(btn,true);
    } else {
      const step = {arrowright:1,arrowdown:1,arrowleft:-1,arrowup:-1}[k];
      if (k==='escape' || k==='n') {if (!e.repeat) close();}
      else if (step) move((selected+step+5)%5);
      else if (k==='home' || k==='end') move(k==='home'?0:4);
      else if (/^[0-4]$/.test(k)) {if (!e.repeat) commit(Number(k));}
      else if (k==='t') {close();return;}
      else return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  },true);
  watchFieldMotion(() => {
    if (!active() || !p.reduce) return;
    entrance.forEach(a => a?.cancel());
    select(selected);
  });
  for (const type of ['pagehide','blur','resize','popstate']) window.addEventListener(type,() => close(false));
  return {active,close,confirm:()=>commit(selected),step:delta=>move((selected+delta+5)%5)};
}
