// 仅在首次暂停时装配。中心地图取自本局雷达，动作委托给原菜单，保留手柄、设置和退出栈。
import { dialPlate } from '/ui/制图终端/dial-plate.mjs';
import { createFieldNeedles, nearestAngle, runner, settle } from '/ui/制图终端/kinetics.mjs';
import { animate, p } from '/ui/制图终端/适配.mjs';

export function createPauseDial() {
  const stage = document.getElementById('pause-stage-center');
  const actions = [...document.querySelectorAll('#pause-nav-menu button, #pause-nav-menu a')];
  const labels = actions.map(button => button.querySelector('.ui-slot-roll-track > span').textContent.trim());
  const step = 360 / actions.length;
  const root = document.createElement('div');
  root.className = 'field-wheel';
  root.innerHTML = `
    <button type="button" class="field-knob" aria-describedby="field-knob-tip">
      <span class="field-bed"></span>
      <canvas width="384" height="384" aria-hidden="true"></canvas>
      <span class="field-axis"></span>
      <span class="field-lag"></span>
      <span class="field-hand"></span>
      <span class="field-index"></span>
      <span class="field-knob-label"><small></small><strong></strong></span>
    </button>
    <span id="field-knob-tip">拖动或滚轮选择　·　点按中心确认</span>`;
  const knob = root.querySelector('button');
  const hand = root.querySelector('.field-hand');
  const lag = root.querySelector('.field-lag');
  const canvas = root.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  dialPlate(knob,root.querySelector('.field-bed'),root.querySelector('.field-axis'),hand);
  const [needle,echo] = createFieldNeedles();
  const paint = () => {
    hand.style.rotate = needle.value + 'deg';
    lag.style.rotate = echo.value + 'deg';
  };
  const tick = runner(dt => {
    needle.step(dt);
    echo.target = needle.value;
    echo.step(dt);
    paint();
    return needle.moving || echo.moving;
  });
  let index = -1, drag = null, lastWheel = -Infinity;
  function choose(n, instant = false) {
    index = (n % actions.length + actions.length) % actions.length;
    actions.forEach((button,i) => button.classList.toggle('is-dial-current',i === index));
    root.querySelectorAll('.field-index i').forEach((mark,i) => mark.classList.toggle('current',i === index));
    root.querySelector('small').textContent = '0' + (index + 1) + '  /  0' + actions.length;
    root.querySelector('strong').textContent = labels[index];
    knob.setAttribute('aria-label','确认' + labels[index]);
    needle.target = nearestAngle(needle.value,index*step);
    if (p.reduce || instant) {
      tick.stop();
      needle.snap(needle.target);
      echo.snap(needle.value);
      paint();
    } else tick();
  }
  actions.forEach((button,i) => {
    const mark = document.createElement('i');
    mark.style.rotate = (i*step)+'deg';
    mark.innerHTML = '<b>0'+(i+1)+'</b>';
    mark.firstChild.style.rotate = (-i*step)+'deg';
    root.querySelector('.field-index').append(mark);
    button.addEventListener('focus', () => choose(i));
    button.addEventListener('pointerenter', () => { if (!drag) choose(i); });
  });
  knob.addEventListener('wheel', event => {
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const now = performance.now();
    if (now-lastWheel < 140) return;
    lastWheel = now;
    choose(index + Math.sign(event.deltaY || event.deltaX));
  }, {passive:false});
  knob.onkeydown = event => {
    const n = {ArrowLeft:index-1, ArrowUp:index-1, ArrowDown:index+1, ArrowRight:index+1, Home:0, End:actions.length-1}[event.key];
    if (n === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    choose(n);
  };
  function point(event) {
    const rect = knob.getBoundingClientRect();
    const x = event.clientX - rect.left - rect.width/2;
    const y = event.clientY - rect.top - rect.height/2;
    return {angle:Math.atan2(x,-y)*180/Math.PI,r:Math.hypot(x,y)/rect.width};
  }
  knob.onpointerdown = event => {
    if (event.button || !event.isPrimary) return;
    knob.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId, x:event.clientX, y:event.clientY, moved:false};
  };
  knob.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    if (Math.hypot(event.clientX-drag.x,event.clientY-drag.y)>6) drag.moved = true;
    const {angle,r} = point(event);
    if (drag.moved && r>.12) {
      const n = Math.round(angle/step);
      if ((n+actions.length)%actions.length !== index) choose(n);
    }
  };
  knob.onpointercancel = () => { drag = null; };
  knob.onpointerup = event => {
    if (drag?.id !== event.pointerId) return;
    const {angle,r} = point(event);
    const confirm = !drag.moved && r < .25;
    drag = null;
    if (confirm) actions[index].click();
    else if (r>=.25) choose(Math.round(angle/step));
  };
  knob.onclick = event => { if (event.detail === 0) actions[index].click(); };
  stage.prepend(root);
  return {
    show() {
      choose(0,true);
      const source = document.getElementById('hud-minimap-canvas');
      if (ctx && source?.width && source.height) {
        ctx.clearRect(0,0,384,384);
        ctx.drawImage(source,0,0,384,384);
      }
      if (!p.reduce) animate(knob,[{rotate:'-24deg',opacity:0},{rotate:'0deg',opacity:1}],485,0,settle);
    },
    hide() {
      tick.stop();
      drag = null;
      knob.getAnimations().forEach(a => a.cancel());
    },
  };
}

export function fieldHudTab() {
  return {
    id:'field-hud',title:'实战制图',routes:['play'],lifecycle:'persistent',order:14,
    render() {
      const el = document.createElement('pre');
      const app = window.__SCV_MAP__;
      const camera = app.getCameraState();
      const boot = app.getBootCurtainState();
      el.textContent = [
        '实战制图  /  V006','', '画布  '+camera.w+' × '+camera.h,
        '入场  '+boot.phase, '光圈画布  '+document.querySelectorAll('.ui-field-iris').length,
        '暂停  '+(app.getUiHudState().paused ? '是' : '否'),
        '视向  '+document.querySelector('#field-bearing b').textContent,
        '', 'Esc 暂停后在表盘上滚动或拖动', 'B 打开增援，M 切换地图',
      ].join('\n');
      return {el};
    },
  };
}
