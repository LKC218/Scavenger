// 改编自 YHMX 3.0.1 tactile.js（MIT），许可见本目录 LICENSE.md。
import { Spring, runner, limit, settle, bounce } from './kinetics.mjs';
import { animate, p, watchFieldMotion } from './适配.mjs';

// 仅挂到稳定的按钮。按压独占 scale 通道，倾角独占 transform，位移留给切页动画。
export function installFieldTactile(buttons, still = () => p.reduce) {
  let held, pointer, key;
  const states = [...buttons].map(button => {
    const x = new Spring(0,4.3,.68,.002), y = new Spring(0,4.3,.68,.002);
    let hovering = false, tap;
    const tick = runner(dt => {
      if (still() || !button.offsetWidth) { clearTilt(); return false; }
      const u = x.step(dt), v = y.step(dt);
      if (!hovering && !x.moving && !y.moving) { clearTilt(); return false; }
      button.style.transform = 'perspective(680px) rotateX('+(-v*9)+'deg) rotateY('+(u*8)+'deg)';
      button.style.setProperty('--shine',50+u*52+'%');
      button.style.setProperty('--pitch',50+v*65+'%');
      return x.moving || y.moving;
    });
    function clearTilt() {
      tick.stop();
      hovering = false;
      x.snap(0);
      y.snap(0);
      for (const prop of ['transform','--shine','--pitch']) button.style.removeProperty(prop);
    }
    function press(down) {
      const before = parseFloat(getComputedStyle(button).scale) || 1;
      tap?.cancel();
      if (still() || !button.offsetWidth || button.disabled) return;
      tap = down
        ? animate(button,[{scale:String(before)},{scale:'.945'}],112,0,settle)
        : animate(button,[{scale:String(Math.min(.975,before))},{scale:'1'}],460,0,bounce);
      if (down) tap?.effect.updateTiming({fill:'forwards'});
    }
    button.addEventListener('pointermove', e => {
      if (e.pointerType === 'touch' || e.buttons || still() || button.disabled) return;
      const b = button.getBoundingClientRect();
      hovering = true;
      x.target = limit(2*(e.clientX-b.left)/b.width-1,-1,1);
      y.target = limit(2*(e.clientY-b.top)/b.height-1,-1,1);
      tick();
    });
    button.addEventListener('pointerleave', () => {
      if (!hovering) return;
      hovering = false;
      x.target = y.target = 0;
      tick();
    });
    button.addEventListener('pointerdown', e => {
      if (e.button || !e.isPrimary || held || still()) return;
      pointer = e.pointerId;
      held = press;
      press(true);
    });
    button.addEventListener('keydown', e => {
      if (e.repeat || held || !['Enter',' '].includes(e.key) || still()) return;
      key = e.key;
      held = press;
      press(true);
    });
    return () => { clearTilt(); tap?.cancel(); };
  });
  function release() {
    held?.(false);
    held = pointer = key = undefined;
  }
  function reset() {
    held = pointer = key = undefined;
    states.forEach(clear => clear());
  }
  for (const name of ['pointerup','pointercancel']) {
    window.addEventListener(name, e => { if (pointer === e.pointerId) release(); },true);
  }
  window.addEventListener('keyup', e => { if (key === e.key) release(); },true);
  window.addEventListener('blur',reset);
  window.addEventListener('pagehide',reset);
  watchFieldMotion(reset);
  return reset;
}
