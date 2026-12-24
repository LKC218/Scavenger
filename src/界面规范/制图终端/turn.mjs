// 制图终端章节转场（壳体缓动改编自 YHMX Field Terminal MIT 许可，高程剖面与站点名使用 Scavenger Airbase 9×9km 原创数据）。
import { AIRBASE_SITES } from './适配.mjs';
import { glide } from './kinetics.mjs';

const $$ = (selector, root) => root.querySelectorAll(selector);
const $ = (selector, root) => root.querySelector(selector);

const fold = 'cubic-bezier(.39,.065,.33,.973)';
const press = 'cubic-bezier(.346,.06,.34,.94)';
const bind = (host, className, markup) => {
  const gate = document.createElement('div');
  gate.className = 'process-gate ' + className;
  gate.innerHTML = markup;
  host.append(gate);
  return gate;
};
const seq = (count, make) => Array.from({ length: count }, (_, i) => make(i)).join('');

function airbaseProfile(site, x) {
  const phase = AIRBASE_SITES[site].slug === 'lakeside_skyline' ? 2.3 : 0;
  const mesa = Math.exp(-Math.pow((x - 0.15) * 2.4, 2)) * 0.48;
  return (
    mesa
    + Math.sin(x * Math.PI * 2.1 + phase) * 0.24
    + Math.cos(x * Math.PI * 5.2 - phase * 0.7) * 0.12
    + Math.sin(x * Math.PI * 9.5 + phase) * 0.045
  );
}

// 一次采样同时驱动两套坐标。百分比裁开新页面，SVG 绘制 Airbase 等高线剖面窄带。
export function ridgeGate(play, host, target, duration) {
  const raw = Number(target.dataset.climate || '01') - 1;
  const site = raw >= 0 && raw < AIRBASE_SITES.length ? raw : 0;
  const profile = Array.from({ length: 101 }, (_, i) => airbaseProfile(site, i * 0.02 - 1));
  const min = Math.min(...profile);
  const max = Math.max(...profile);
  const scale = Math.min(1, (target.clientWidth / target.clientHeight) * 1.18);
  const heights = profile.map(v => +((0.5 - (v - min) / (max - min || 1)) * 16.8 * scale).toFixed(3));
  const path = (offset, width = 0) => 'M' + heights.map((v, i) => i * 10 + ',' + (offset + v * 10 + width)).join('L');
  const trench = (height, width) => path(height) + 'L' + heights.map((v, i) => i * 10 + ',' + (height + v * 10 + width)).reverse().join('L') + 'Z';
  const svg = '<svg viewBox="0 0 1000 1000" preserveAspectRatio="none">'
    + '<path d="' + trench(-37, 90) + '" fill="#161b20"/>'
    + '<path d="' + trench(-21, 53) + '" fill="#ffec00"/>'
    + seq(14, i => '<path d="' + path(-119 + i * 7.4) + '" vector-effect="non-scaling-stroke" fill="none" stroke="' + (i === 0 ? '#0ea3ad' : i === 2 ? '#ef5545' : i < 10 ? '#14191c' : '#f8f8f2') + '" stroke-width="' + (i % 5 === 0 ? 2.7 : 1) + '" opacity="' + (0.38 + i * 0.04) + '"/>')
    + seq(12, i => '<path d="' + path(59 + i * 7) + '" vector-effect="non-scaling-stroke" fill="none" stroke="' + (i === 0 ? '#e84934' : i === 1 ? '#29b5ba' : '#15191e') + '" stroke-width="' + (i % 4 === 0 ? 3 : 1) + '" opacity="' + (0.79 - i * 0.047) + '"/>')
    + '<path d="' + path(-7) + '" vector-effect="non-scaling-stroke" fill="none" stroke="#15171a" stroke-width="2" stroke-dasharray="1.5 6"/>'
    + seq(101, i => '<path d="M' + (i * 10) + ' ' + (heights[i] * 10 + 12) + 'v' + (i % 10 ? 9 : 28) + '" vector-effect="non-scaling-stroke" stroke="#181b20" stroke-width="1.2"/>')
    + '</svg>';
  const gate = bind(
    host,
    'drawing-gate',
    svg
      + '<strong style="--summit:' + heights[23] + '%">00 / INDEX</strong>'
      + '<b style="--summit:' + heights[76] + '%">' + AIRBASE_SITES[site].en + '</b>',
  );
  const edge = y => 'polygon(0% 100%,' + heights.map((v, i) => i + '% ' + (y + v) + '%').join(',') + ',100% 100%)';
  const bottom = parseFloat(getComputedStyle(target).bottom) || 0;
  const start = bottom ? 99 - (bottom * 100) / target.clientHeight - 8.4 * scale : 126;
  play(gate, [{ transform: 'translateY(' + start + '%)' }, { transform: 'translateY(-26%)' }], duration, 0, fold);
  return play(target, [{ clipPath: edge(start) }, { clipPath: edge(-26) }], duration, 0, fold);
}

// 三个挡片共用一条阶梯形裁剪线，纸、图、字各沿自己的部分显影。
export function printGate(play, host, target, direction, duration) {
  const up = direction < 0;
  const phases = up ? [2, 1, 0] : [0, 1, 2];
  const beg = phases.map(n => (up ? 122 + n * 18 : -22 - n * 18));
  const end = phases.map(n => (up ? -58 + n * 18 : 158 - n * 18));
  const polygon = v => {
    const edge = up ? 100 : 0;
    return 'polygon(0% ' + edge + '%,100% ' + edge + '%,100% ' + v[2] + '%,66.6667% ' + v[2] + '%,66.6667% ' + v[1] + '%,33.3333% ' + v[1] + '%,33.3333% ' + v[0] + '%,0% ' + v[0] + '%)';
  };
  const gate = bind(
    host,
    'printing-gate',
    ['PAPER', 'INK', 'TYPE'].map((word, i) =>
      '<div class="press-track"><div class="gate-proof"><i></i><strong>' + word + '</strong><span>' + ['底纸', '图形', '字版'][i] + '</span></div></div>',
    ).join(''),
  );
  $$('.press-track', gate).forEach((el, i) => {
    play(el, [{ transform: 'translateY(' + beg[i] + '%)' }, { transform: 'translateY(' + end[i] + '%)' }], duration, 0, press);
    play($('strong', el), [{ translate: '-25% 0' }, { translate: '8% 0' }], duration, 0, glide);
    play($('i', el), [{ rotate: '-37deg' }, { rotate: '135deg' }], duration, 0, press);
  });
  return play(target, [{ clipPath: polygon(beg) }, { clipPath: polygon(end) }], duration, 0, press);
}

// 纸带从下方穿过压纸条。让定位孔与纸边同速，短暂停顿再送出最后一段。
export function receiptGate(play, host, target, duration) {
  const band = bind(host, 'receipt-gate', '<div><i></i><b>03 / SETTINGS</b><span></span></div>');
  const clamp = 'cubic-bezier(.55,0,.21,1)';
  const stops = [{ offset: 0, y: 110 }, { offset: 0.55, y: 28 }, { offset: 0.65, y: 25 }, { offset: 1, y: -11 }];
  play(band, stops.map(({ offset, y }) => ({ offset, transform: 'translateY(' + y + '%)' })), duration, 0, clamp);
  return play(target, stops.map(({ offset, y }) => ({ offset, clipPath: 'inset(' + y + '% 0 0)' })), duration, 0, clamp);
}
