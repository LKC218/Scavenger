import { createFieldNeedles, runner } from './kinetics.mjs';
import { playFieldGate } from './转场.mjs';
import { playFieldIris } from './光圈.mjs';
import { installFieldTactile } from './触感.mjs';
import { AIRBASE_SITES, p, watchFieldMotion } from './适配.mjs';
import { drawCachedSilhouette, readSemanticPalette } from '../图标与标绘.mjs';
import {
  createVehicleMark, planVehicleMark, placeVehicleMark, placeStackedMark, updateVehicleMark, drawVehicleMark,
} from '/src/界面规范/制图终端/载具标注.mjs';

function mountVehicleMarkExamples() {
  const demo = document.getElementById('vehicle-mark-demo');
  const summary = document.getElementById('vehicle-mark-summary');
  const buttons = document.querySelectorAll('#vehicle-mark-controls [data-vm]');
  const examples = [
    ['ground','atgm','Stryker ATGM', [{kind:'task',icon:'route',text:'机动'}]],
    ['heli','trans_heli','MH-47G SOAR', [{kind:'info',icon:'height',text:'30m'}]],
    ['plane','cas','A-10C', [{kind:'task',text:'盘旋'},{kind:'info',icon:'fuel',text:'80%'},{kind:'info',icon:'height',text:'215m'}]],
  ];
  let mode = 'selected';
  const panels = examples.map(([channel,kind,name,states],i) => {
    const panel = document.createElement('div');
    const canvas = document.createElement('canvas');
    const el = createVehicleMark('spec-' + i, channel, kind);
    el.onclick = event => {
      if (event.target.closest('.more')) summary.textContent = el.getAttribute('aria-label');
      else setMode(mode === 'idle' ? 'selected' : 'idle');
    };
    panel.append(canvas,el);
    demo.append(panel);
    return {panel,canvas,el,channel,kind,name,states};
  });
  function draw() {
    const pal = readSemanticPalette();
    panels.forEach(({panel,canvas,el,channel,kind,name,states},i) => {
      const w = panel.clientWidth, h = panel.clientHeight, dpr = window.devicePixelRatio || 1;
      if (!w || !h) return;
      canvas.width = Math.round(w*dpr);
      canvas.height = Math.round(h*dpr);
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr,dpr);
      const x = mode === 'idle' ? w/2 : Math.max(44, w*.23);
      const rect = {l:x-29,t:17,r:x+29,b:75};
      drawCachedSilhouette(ctx,kind,x,46,54,pal[channel+'Inner']);
      const selected = mode !== 'idle';
      const busy = mode === 'busy';
      const items = busy ? [
        {kind:'danger',text:'起火',icon:'danger'}, {kind:'warn',text:'弹药不足'},
        {kind:'task',text:'撤离',icon:'route'}, {kind:'info',text:'耐久 26%'},
        {kind:'info',text:'请求支援'}, {kind:'info',text:'维修待命'},
      ] : states;
      const plan = planVehicleMark(name, items, Math.min(busy ? 144 : 214, w-x-48), true, !selected);
      const models = [rect];
      if (busy) {
        const rear = {l:x-38,t:13,r:x+20,b:71};
        models.push(rear);
        drawCachedSilhouette(ctx,kind,x-9,42,54,pal[channel+'Fill']);
      }
      const mark = (busy && placeStackedMark(rect,plan,models,models,w,h,selected)) ||
        placeVehicleMark(rect,plan,models,w,h,{locked:selected});
      el.style.display = mark ? 'inline-flex' : 'none';
      if (!mark) return;
      updateVehicleMark(el,plan,String(i+1),{selected,left:mark.left});
      el.style.transform = `translate3d(${mark.box.l}px,${mark.box.t}px,0)`;
      drawVehicleMark(ctx,mark,selected ? pal.select : pal[channel+'Inner'],pal.strokeHalo);
    });
  }
  function setMode(value) {
    mode = value;
    for (const button of buttons) {
      button.classList.toggle('active',button.dataset.vm === mode);
      button.setAttribute('aria-pressed',String(button.dataset.vm === mode));
    }
    summary.textContent = mode === 'busy'
      ? '折叠示例使用模拟状态，实战中点 +N 打开单位详情。'
      : mode === 'selected'
        ? '选中或悬停使用顶部双箭头，G 图纸引注继续沿模型边缘避让。'
        : '';
    draw();
  }
  for (const button of buttons) button.onclick = () => setMode(button.dataset.vm);
  new ResizeObserver(draw).observe(demo);
  document.fonts.ready.then(draw);
}

export function mountFieldManual() {
  mountVehicleMarkExamples();
  const page = document.getElementById('field-manual');
  page.querySelector('#field-landmarks').textContent = AIRBASE_SITES.map(site => site.code + ' ' + site.name).join('、');
  const style = getComputedStyle(document.documentElement);
  for (const [label, token] of [['信号黄','--ui-signal'],['墨黑','--ui-ink'],['纸白','--ui-paper'],['中性灰','--ui-graphite']]) {
    const swatch = document.createElement('span');
    const value = style.getPropertyValue(token).trim();
    swatch.style.backgroundColor = value;
    swatch.title = token;
    swatch.dataset.tokenName = token;
    swatch.dataset.tokenValue = value;
    swatch.textContent = label + '　' + value.toUpperCase();
    page.querySelector('.field-samples').append(swatch);
  }
  const recipes = page.querySelector('.field-recipes dl');
  for (const suffix of ['registration', 'dot-grid', 'cut-end', 'ease-glide', 'ease-shutter', 'ease-blade', 'ease-lift', 'ease-orbit']) {
    const name = document.createElement('dt');
    const value = document.createElement('dd');
    name.textContent = '--ui-' + suffix;
    value.textContent = style.getPropertyValue(name.textContent).trim();
    recipes.append(name, value);
  }
  const [hand, lag] = createFieldNeedles();
  const angle = page.querySelector('input');
  const tick = runner(dt => {
    p.reduce ? hand.snap() : hand.step(dt);
    lag.target = hand.value;
    p.reduce ? lag.snap() : lag.step(dt);
    page.querySelector('#field-hand').setAttribute('transform', 'rotate(' + hand.value + ')');
    page.querySelector('#field-lag').setAttribute('transform', 'rotate(' + lag.value + ')');
    return hand.moving || lag.moving;
  });
  function update() {
    hand.target = Number(angle.value);
    page.querySelector('#field-angle').value = angle.value + '°';
    tick();
  }
  angle.oninput = update;
  function syncMotion() {
    page.querySelector('#field-motion-mode').value = p.reduce ? '即时响应' : '机械动效';
    update();
  }
  watchFieldMotion(syncMotion);
  syncMotion();
  let stopIris;
  page.querySelector('#field-iris').onclick = () => {
    stopIris?.();
    stopIris = playFieldIris(() => {
      angle.value = Number(angle.value) > 0 ? -127 : 53;
      update();
    });
  };
  const replay = page.querySelector('#field-replay');
  installFieldTactile([replay]);
  replay.onclick = () => {
    if (p.reduce) {
      angle.value = Number(angle.value) > 0 ? -127 : 53;
      update();
    } else playFieldGate(page, '/ui-spec');
  };
}
