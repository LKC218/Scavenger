// 改编自 YHMX chapters.js（MIT）。导航取消、快速切换与返回共用同一清理路径。
import { accelerate, settle, snap } from './kinetics.mjs';
import { icon } from './icons.mjs';
import { ridgeGate, receiptGate, printGate } from './turn.mjs';
import { animate, p, $ } from './适配.mjs';

let cancelPrevious;
export function playFieldGate(target, route, enabled = true) {
  cancelPrevious?.();
  if (!target || !enabled || p.reduce) return;
  const curtain = document.createElement('div');
  curtain.className = 'ui-field-wipe wipe';
  curtain.setAttribute('aria-hidden','true');
  curtain.dataset.route = route === '/armory' ? 'projects' : 'home';
  if (route === '/armory') curtain.innerHTML = '<div class="cut-band"><div class="cut-symbol"></div><div class="cut-code"></div></div>';
  document.body.append(curtain);
  const motions = [];
  const play = (...args) => {
    const motion = animate(...args);
    if (motion) motions.push(motion);
    return motion;
  };
  function machineGate(target,dir,duration){
    const to=dir===1?100:0
    const mark=(value,skew)=>{
      const other=dir===1?100:0
      return 'polygon('+(value+skew)+'% 0,'+other+'% 0,'+other+'% 100%,'+(value-skew)+'% 100%)'
    }
    // 同一条斜向边界控制窗口与前导色带，避免两个图层在中途露出底色。
    const slope=dir
    const bias=Math.min(9,9*target.clientHeight/target.clientWidth)*slope
    const start=to+dir*(Math.abs(bias)+9),finish=100-to-dir*(Math.abs(bias)+9)
    const layer=play(target,[{clipPath:mark(start,bias)},{clipPath:mark(finish,bias)}],duration,0,accelerate)
    const tilt=Math.atan(2*bias*.01*target.clientWidth/target.clientHeight)*180/Math.PI
    curtain.style.setProperty('--slice',tilt+'deg')
    $('.cut-symbol',curtain).innerHTML=icon('projects')
    $('.cut-code',curtain).textContent='01 / ARMORY'
    play(curtain,[{transform:'translateX('+start+'%)'},{transform:'translateX('+finish+'%)'}],duration,0,accelerate)
    play($('.cut-band',curtain),[
      {scale:'.12 1',opacity:0},{scale:'.58 1',opacity:1,offset:.21},
      {scale:'1 1',opacity:1,offset:.49},{scale:'.75 1',opacity:1,offset:.73},
      {scale:'.1 1',opacity:0}
    ],duration,0,accelerate)
    play($('.cut-symbol',curtain),[{rotate:-dir*55+'deg'},{rotate:dir*33+'deg'}],duration)
    return layer
  }

  function clear() {
    for (const motion of motions) motion.cancel();
    curtain.remove();
    if (cancelPrevious === clear) cancelPrevious = undefined;
  }
  cancelPrevious = clear;
  const mask = route === '/armory' ? machineGate(target, 1, 485)
    : route === '/settings' ? receiptGate(play, curtain, target, 526)
    : route === '/ui-spec' ? printGate(play, curtain, target, 1, 535)
    : ridgeGate(play, curtain, target, 528);
  if (mask) mask.finished.then(clear, clear);
  else clear();
}

export function revealFieldTitle(title, launch) {
  if (!title || p.reduce) return;
  const text = title.textContent;
  title.setAttribute('aria-label', text);
  title.replaceChildren(...Array.from(text, (letter, i) => {
    const glyph = document.createElement('span');
    glyph.textContent = letter;
    glyph.setAttribute('aria-hidden','true');
    glyph.style.display = 'inline-block';
    animate(glyph, [{ transform:'translateY(110px) skewX(-9deg) scaleY(.72)' },
      { transform:'none' }], 565, 72 + i*39, settle);
    return glyph;
  }));
  if (launch) animate(launch, [{ opacity:0, translate:'-58px 0' }, { opacity:1, translate:'0 0' }], 540, 264, snap);
}
