import { createFieldNeedles, runner } from './kinetics.mjs';
import { playFieldGate } from './转场.mjs';
import { playFieldIris } from './光圈.mjs';
import { installFieldTactile } from './触感.mjs';
import { AIRBASE_SITES, p, watchFieldMotion } from './适配.mjs';

export function mountFieldManual() {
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
