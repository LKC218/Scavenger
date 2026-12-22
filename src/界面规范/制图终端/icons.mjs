// YHMX · Field Terminal 3.0.1（MIT），改编说明与许可见本模块 README。
// 单色几何图标。图形和文字共用当前操作的前景色。
import {irisMark,keyPlate} from './iris-symbol.mjs'
const shapes = {
 overflight:'<g fill="none" stroke="currentColor" stroke-width="2.25"><path d="M3 10V3h7M22 3h7v7M3 22v7h7m19-7v7h-7"/><ellipse rx="12" ry="4.5" cx="16" cy="16" transform="rotate(-36 16 16)"/><circle cx="16" cy="16" r="5.5"/></g><circle fill="currentColor" cx="26" cy="10" r="2.7"/>',
 lock:'M8 13V9a8 8 0 0 1 16 0v4M5 13h22v16H5zm11 5v6',
 search:'M23 13a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM20 20l9 9',
 edit:'m21 5 6 6M5 20 23 3l6 6-18 17-8 2z',
 remove:'M3 8h26M11 8V3h10v5M7 8l1 21h16l1-21m-12 6v9m6-9v9',
 reveal:'M2 16c9-14 19-14 28 0C21 30 11 30 2 16ZM21 16a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z',
 database:'M4 6c0-6 24-6 24 0s-24 6-24 0ZM4 6v20c0 5 24 5 24 0V6M4 16c0 5 24 5 24 0',
 rant:'<path fill-rule="evenodd" d="M2 4h28v20H16l-8 6v-6H2ZM7 12v3h3v-3zm7 0v3h3v-3zm7 0v3h3v-3z"/>',
 log:'<path fill-rule="evenodd" d="M1 4H31V24L27 28H1ZM7 10L13 16L7 22H11L17 16L11 10ZM16 19V22H25V19Z"/>',
 split:'<path fill-rule="evenodd" d="M1 5h30v22H1zm3 3v16h11V8zm16 3 5 5-5 5zM11 11l-5 5 5 5z"/>',
 aperture:irisMark(),
 exposure:keyPlate(),
 contacts:'<path fill-rule="evenodd" d="M8 5h23v22H8zM11 8v12h17V8zM1 8h4v16H1z"/><path d="M11 19l5-6 4 4 3-4 5 6z"/>',
 solid:'<path d="M16 1 30 8 16 15 2 8zM2 10l13 6.6V31L2 24zm28 0v14l-13 7V16.6z"/>',
 drawing:'<path d="M2 9 16 2 30 9v14l-14 7-14-7zM2 9l14 7 14-7M16 16v14M2 23l14-7 14 7M16 2v14" style="fill:none;stroke:currentColor;stroke-width:2.4;stroke-linejoin:round"/>',
 orbit:'M10 10C-2 12 0 22 16 22c17 0 18-10 7-12M7 16l5-6-6-4m14 10-5 6 6 5',
 contour:'<g fill="none" stroke="currentColor" stroke-width="2.1"><path d="M2 19C2 10 10 2 18 2s7 6 10 10 3 10-2 11-5 7-13 7S2 24 2 19Z"/><path d="M6.6 18c1-6 5-11 10-11s5 4 8 8-3 5-5 7c-5 6-14 3-13-4Z"/><path d="M11.6 17c0-3 4-7 6-5s4 4 1 6-7 3-7-1Z"/></g>',
 home:'<path d="M16 1 29 9v14l-13 8-13-8V9zm0 5L8 11l8 5 8-5zm-9 8v7l7 4.5v-7zm18 0-7 4.5v7l7-4.5z" fill-rule="evenodd"/>',
 projects:'<path d="M2 8h10l3-4h10l4 4v3H8L2 23zM9 13h22l-6 15H2z"/><path fill="var(--cut,white)" d="m14 16 3 2-4 3 2 3h-3l-2-4zm5 0h3l2 4-5 4-2-2 4-3z"/>',
 ideas:'<path d="m16 0 3.6 11.9L31 16l-11.4 4L16 32l-4-12L1 16l11-4zM5 2l1.5 4L10 7.5 6.5 9 5 13 3.5 9 0 7.5 3.5 6zm21 19 1.5 4 3.5 1.5-3.5 1.5-1.5 4-1.5-4-3.5-1.5 3.5-1.5z"/>',
 artfilm:'<path fill-rule="evenodd" d="M2 4h28v24H2zM5 7v16l6-8 4 4 5-8 7 10V7zm3 5a2.4 2.4 0 1 0 4.8 0A2.4 2.4 0 0 0 8 12"/>',
 gallery:'<path fill-rule="evenodd" d="M1 9h7l3-4h11l3 4h6v18H1zm15 2a6.9 6.9 0 1 0 0 13.8A6.9 6.9 0 1 0 16 11m0 3a3.9 3.9 0 1 0 0 7.8 3.9 3.9 0 0 0 0-7.8M25 12h3v2h-3z"/>',
 user:'<path fill-rule="evenodd" d="M1 5h30v22H1zm9 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8m-6 14h12c0-6-12-6-12 0m15-13v2h9v-2zm0 5v2h6v-2zm0 5v2h8v-2z"/>',
 terminal:'<path d="M3 2h11v11H3zm15 0h11v11H18zM3 17h11v11H3zM23.5 15 31 22.5 23.5 30 16 22.5z"/>',
 hub:'<path d="M16 2 30 16 16 30 2 16zM8 16l8 8 8-8-8-8zm8-5 5 5-5 5-5-5z" fill-rule="evenodd"/>',
 sound:'<path d="M1 14h3v6H1zm6-6h3v16H7zm6-5h3v26h-3zm6 7h3v13h-3zm6-3h3v18h-3z"/>',
 muted:'<path d="M2 12h6l8-7v22l-8-7H2zm17 0 2-2 4 4 4-4 2 2-4 4 4 4-2 2-4-4-4 4-2-2 4-4z"/>',
 settings:'<path d="M13 1h6l.9 4.4L24 7l3.8-1.9 3 5.1-3.5 3.1v5.4l3.5 3.1-3 5.1-4.1-2.1-3.8 1.8L19 31h-6l-.9-4.4-3.8-1.8-4.1 2.1-3-5.1 3.5-3.1v-5.4l-3.5-3.1 3-5.1L8 7l4.1-1.6zM16 10a6 6 0 1 0 0 12 6 6 0 0 0 0-12" fill-rule="evenodd"/>',
 full:'<path d="M3 3h10v3H6v7H3zm16 0h10v10h-3V6h-7zM3 19h3v7h7v3H3zm23 0h3v10H19v-3h7z"/>',
 exitfull:'<path d="M3 10h7V3h3v10H3zm16-7h3v7h7v3H19zM3 19h10v10h-3v-7H3zm16 0h10v3h-7v7h-3z"/>',
 arrow:'M4 16h23m-9-9 9 9-9 9',
 next:'M11 6l10 10-10 10',
 prev:'M21 6 11 16l10 10',
 fast:'M6 7l9 9-9 9M17 7l9 9-9 9',
 cross:'M7 7l18 18M7 25 25 7',
 reset:'M6 16a10 10 0 1 1 3 7M6 16l-1-8m1 8 8-2',
 eye:'M2 16Q16-5 30 16 16 37 2 16Zm9 0a5 5 0 1 0 10 0 5 5 0 0 0-10 0Z',
 hide:'M5 4l22 24M10 9q-5 2-8 7 7 10 17 8m-6-16q10-3 17 8l-4 5M12 13q-2 7 6 7',
 focus:'M3 10V3h7m12 0h7v7m0 12v7h-7m-12 0H3v-7M11 16h10M16 11v10',
 layers:'<path d="m16 1 15 8-15 8L1 9zm-12 13 12 6 12-6 3 2-15 8-15-8zm0 7 12 6 12-6 3 2-15 8-15-8z"/>',
 cloud:'<g>' + [[3,3],[11,3],[19,3],[27,3],[3,11],[11,11],[19,11],[27,11],[3,19],[11,19],[19,19],[27,19],[3,27],[11,27],[19,27],[27,27]].map(([x,y])=>'<circle cx="'+x+'" cy="'+y+'" r="'+(1.1+(x+y)/40)+'"/>').join('')+'</g>',
 spin:'M13 9C-3 10-2 21 13 22s22-9 10-12m-12-5 5 4-5 5M16 19v7',
 pin:'<path d="M16 1a11 11 0 0 0-11 11c0 6 11 19 11 19s11-13 11-19A11 11 0 0 0 16 1m0 6a5 5 0 1 0 0 10 5 5 0 0 0 0-10" fill-rule="evenodd"/>',
 sun:'M16 2v5m0 18v5M2 16h5m18 0h5M6 6l4 4m12 12 4 4M6 26l4-4m12-12 4-4m-4 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0',
 clock:'M29 16a13 13 0 1 1-26 0 13 13 0 1 1 26 0M16 8v9l6 3',
 grid:'M4 4h24v24H4zm8 0v24m8 0v24M4 12h24M4 20h24',
 add:'M6 16h20M16 6v20',
 minus:'M6 16h20',
 down:'M6 11l10 10 10-10',
 expand:'M7 6h19v19M6 26 26 6',
 save:'M16 2v17m-7-7 7 7 7-7M5 19v9h22v-9',
 magnifier:'M23 13a10 10 0 1 1-20 0 10 10 0 1 1 20 0Zm-3 7 9 9M8 13h10m-5-5v10',
 pause:'<path d="M6 5h7v22H6zm13 0h7v22h-7z"/>',
 play:'<path d="M8 4v24l20-12z"/>',
 check:'M4 17l8 8L28 7',
}
export function icon(name) {
  const path=shapes[name] || shapes.hub
  return '<svg class="icon" aria-hidden="true" width="32" height="32" fill="currentColor" viewBox="0 0 32 32">' +
    (path.startsWith('<') ? path : '<path stroke="currentColor" stroke-width="2.7" fill="none" d="'+path+'"/>') + '</svg>'
}
export function fillIcons(root=document) {
  for (const target of root.querySelectorAll('[data-icon]')) target.innerHTML = icon(target.dataset.icon)
}
