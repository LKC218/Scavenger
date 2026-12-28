// 全景舞台与控制区共用同一组分类定义，图片来自正式运行资源。
const paths={
 lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',unlock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0M12 14v3',
 phones:'M3 14v-2a9 9 0 1 1 18 0v2M3 13h4v8H5a2 2 0 0 1-2-2zM21 13h-4v8h2a2 2 0 0 0 2-2z',
 mix:'M3 7h5m4 0h9M3 17h9m4 0h5M8 4h4v6H8zM12 14h4v6h-4z',
 wave:'M2 11v2m4-6v10m4-14v18m4-15v12m4-9v6m4-4v2',
 rumble:'M8 5h8v14H8zM5 8q-2 4 0 8m14-8q2 4 0 8M2 6q-3 6 0 12M22 6q3 6 0 12',
 trigger:'M4 15V9Q6 4 16 4h4v6l-6 2-3 7H7zM7 9l9-2',
 reset:'M4 6v5h5M4 11a8 8 0 1 1 2.5 7',close:'M5 5l14 14M19 5L5 19',
 screen:'M3 4h18v13H3zM8 21h8M12 17v4',map:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15',
 sound:'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14',pad:'M8 6h8Q20 6 21 11l1 7q0 4-4 1l-3-3H9l-3 3q-4 3-4-1l1-7Q4 6 8 6zM6 11h4M8 9v4M15 12h.1M18 10h.1',
 frame:'M3 8V4h5M16 4h5v4M21 16v4h-5M8 20H3v-4M6 8h12v8H6z',pin:'M12 21s7-6.3 7-11A7 7 0 0 0 5 10c0 4.7 7 11 7 11zM9.5 10a2.5 2.5 0 1 0 5 0a2.5 2.5 0 0 0-5 0z',target:'M12 2v20M2 12h20M20 12a8 8 0 1 1-16 0a8 8 0 0 1 16 0z',sun:'M16 12a4 4 0 1 1-8 0a4 4 0 0 1 8 0zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',lens:'M22 12a10 10 0 1 1-20 0a10 10 0 0 1 20 0zM7 3.5l5 8.5m4-9-4 9m10-1-10 1m5 8-5-8m-5 8 5-8m-10 0h10',size:'M3 5h13M9.5 5v15M13 11h8M17 11v9',speed:'M3 8l4 4-4 4M9 6l6 6-6 6M15 6l6 6-6 6',glass:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',swap:'M3 8h17l-5-5M21 16H4l5 5',gyro:'M12 2v20M2 12h20M20 12a8 8 0 1 1-16 0a8 8 0 0 1 16 0z',play:'M7 4l13 8-13 8z',stop:'M5 5h14v14H5z'};
export const icon=k=>'<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="'+(paths[k]||paths.screen)+'"/></svg>';

export function panoramaMarkup({ids,backLabel,backTitle,headerNavHtml,diagnostics}){return `<section id="scvSet-frame" class="ui-settings-panorama" data-tab="0" data-motion="0" aria-label="系统设置">
<header><div class="word"><button class="back" id="${ids.backBtn}" title="${backTitle}" aria-label="${backLabel}"><span aria-hidden="true">‹</span>系统设置</button>${headerNavHtml}</div>
<nav class="set-cat-nav" id="${ids.catNav}" role="tablist" aria-label="设置分类"><div id="scvSet-navMark"></div></nav>
<button class="short" id="${ids.resetPrefs}" data-action="reset" aria-haspopup="dialog"><i data-ic="reset"></i>恢复默认 <kbd>R</kbd></button></header>
<div id="scvSet-stage">
 <div class="view" id="scvSet-video">
  <div id="scvSet-crop" data-scene="0" data-light="1">
   <div id="scvSet-photo">
    <div id="scvSet-world"><div class="landscape"></div><div class="airport maskBtn"></div><div class="beacon airport"></div><div id="scvSet-exhaust" class="airport"></div><div id="scvSet-flare"></div></div>
    <div class="guide"></div>
    <div class="locator"><i data-ic="pin"></i><b id="scvSet-location"></b><span id="scvSet-station"></span></div>
   </div>
  </div>
  <div id="scvSet-videoInfo" class="onlySmall"><div id="scvSet-kicker" class="kicker">01 / DISPLAY</div><h2>画面与视效</h2><div id="scvSet-metric"></div><p id="scvSet-remark"></p></div>
 </div>
 <div id="scvSet-hud" class="view" hidden>
  <div class="hudTop"><span>AIRBASE</span><small>在场编制　<b>4 / 50</b></small><span>增援点数　<strong>1,001</strong></span><b>02:47</b></div>
  <div class="unit" style="left:17.7%;top:52%"><b>2</b>AH-64D</div><div class="unit sel" style="left:51.3%;top:66%"><b>1</b>Stryker ATGM</div><div class="unit" style="left:72.2%;top:61%"><b>3</b>MH-47G</div><div class="unit" style="left:32.2%;top:66%"><b>4</b>M1A2</div>
  <div class="hudCards"><div style="--x:45.4545%;--z:50%"><b>1</b></div><div style="--x:72.7273%;--z:20%"><b>2</b></div><div style="--x:72.7273%;--z:30%"><b>3</b></div><div style="--x:63.6364%;--z:40%"><b>4</b></div></div>
  <div class="command"><div><b>Stryker ATGM</b><small>待命</small></div><div class="slab">武器状态<span>自由开火</span></div></div>
  <div class="hudInfo"><div class="kicker">02 / INTERFACE</div><h2 id="scvSet-hudTitle"></h2><div id="scvSet-hudHint"></div></div>
  <button class="hudMap" id="scvSet-mapOpen" aria-expanded="false"><div class="map"></div><div class="mini"><span></span><kbd>M</kbd></div></button>
 </div>
 <div id="scvSet-sound" class="view" hidden>
  <div class="mix"><div class="kicker">03 / SPATIAL AUDIO</div><h2>试听距离</h2><div id="scvSet-rangeBox"><div class="rail"><input id="scvSet-distance" type="range" aria-label="试听距离" value="25" min="0" max="100"></div><div class="labels"><span>近处</span><output id="scvSet-meters"></output><span>远处</span></div></div><div id="scvSet-radioText" hidden>地面车长　/　准备接令。<br><span lang="en">Ready for orders.</span></div></div>
  <svg id="scvSet-waves" preserveAspectRatio="none" aria-hidden="true" viewBox="0 0 1920 702"><path id="scvSet-linkBack"/><path id="scvSet-link"/><g id="scvSet-pulses"></g></svg>
  <div id="scvSet-listener"><i data-ic="phones"></i><span>监听点</span></div>
  <button class="source" data-audio="0" aria-label="选取地面引擎" style="left:30.8%;top:55%"><b><i data-ic="sound"></i>Stryker ATGM</b></button>
  <button class="source" data-audio="1" aria-label="选取直升机旋翼" style="left:67.2%;top:35%"><b><i data-ic="sound"></i>MH-47G</b></button>
  <div class="bottom"><button id="scvSet-play"></button><div class="track"><strong></strong><small></small></div><canvas id="scvSet-stream" width="1220" height="80" aria-label="试听波形"></canvas><div class="meter"><span>输出电平</span><i></i></div><output id="scvSet-readout"></output></div>
 </div>
 <div id="scvSet-pad" class="view" hidden>
  <div class="kicker">04 / INPUT</div><h2 id="scvSet-padStatus"></h2><div id="scvSet-padHint"></div>
  <svg class="padArt" viewBox="0 0 1920 702" aria-label="手柄功能示意图">
<defs>
 <linearGradient id="scvSet-shell" x1=".1" y1="0" x2=".42" y2="1"><stop stop-color="#ffffff"/><stop offset=".43" stop-color="#e1e3e5"/><stop offset=".8" stop-color="#c6cacd"/><stop offset="1" stop-color="#92999f"/></linearGradient>
 <linearGradient id="scvSet-body" x2=".2" y2="1"><stop stop-color="#44484c"/><stop offset=".48" stop-color="#232830"/><stop offset="1" stop-color="#0e1115"/></linearGradient>
 <radialGradient id="scvSet-rubber" cx=".44" cy=".31" r=".74"><stop stop-color="#33383c"/><stop offset=".71" stop-color="#131619"/><stop offset=".77" stop-color="#373c42"/><stop offset=".92" stop-color="#191b21"/><stop offset="1" stop-color="#090a0f"/></radialGradient>
 <radialGradient id="scvSet-ground"><stop stop-color="#15181b" stop-opacity=".36"/><stop offset="1" stop-color="#15181b" stop-opacity="0"/></radialGradient>
 <pattern id="scvSet-dots" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#000" opacity=".22"/></pattern>
 <linearGradient id="scvSet-rim" x2=".15" y2="1"><stop stop-color="#ffffff"/><stop offset=".45" stop-color="#c8ccd0"/><stop offset=".96" stop-color="#555b62"/></linearGradient>
 <linearGradient id="scvSet-triggerShell" x2="0" y2="1"><stop stop-color="#707780"/><stop offset=".22" stop-color="#34383d"/><stop offset=".65" stop-color="#101419"/><stop offset=".73" stop-color="#363b41"/><stop offset="1" stop-color="#0c1014"/></linearGradient>
 <radialGradient id="scvSet-glassKey" cx=".38" cy=".3" r=".71"><stop stop-color="#fff"/><stop offset=".75" stop-color="#e2e6e8"/><stop offset=".92" stop-color="#c5c9cd"/><stop offset="1" stop-color="#a0a5ab"/></radialGradient>
 <linearGradient id="scvSet-keyshine" x2="0" y2="1"><stop stop-color="#ffffff" stop-opacity=".84"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>
 <radialGradient id="scvSet-cap" cx=".54" cy=".55" r=".6"><stop stop-color="#26292e"/><stop offset=".72" stop-color="#1b1d21"/><stop offset="1" stop-color="#090b0f"/></radialGradient>
 <pattern id="scvSet-grain" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".72" fill="#8e9297" opacity=".28"/></pattern>
 <linearGradient id="scvSet-touch" x2=".08" y2="1"><stop stop-color="#f6f7f9"/><stop offset=".58" stop-color="#dbdfe3"/><stop offset="1" stop-color="#acb1b6"/></linearGradient>
 <filter id="scvSet-shadow" x="-.5" y="-.5" width="2" height="2" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="6" stdDeviation="4" flood-opacity=".46"/></filter>
 <filter id="scvSet-float" x="-.3" y="-.3" width="1.6" height="1.8" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="14" stdDeviation="12" flood-color="#101316" flood-opacity=".18"/></filter>
 <g id="scvSet-wing">
  <path d="M654 140Q646 79 691 70L756 67Q799 65 798 115Z" fill="url(#scvSet-triggerShell)" stroke="#22272b" stroke-width="4"/>
  <path d="M662 104Q696 84 791 90" fill="none" stroke="#90979f" opacity=".53" stroke-width="2"/>
  <path d="M874 143Q777 58 671 120Q596 160 543 374Q504 560 556 597Q610 638 718 486L853 378Z" fill="url(#scvSet-shell)" stroke="url(#scvSet-rim)" stroke-width="5"/>
  <path d="M658 132Q558 206 530 476Q527 580 570 596" fill="none" stroke="#fff" stroke-width="5" opacity=".64"/>
  <path d="M540 541C572 652 650 534 704 459" fill="none" stroke="#8b9197" opacity=".75" stroke-width="2"/>
    <path d="M576 358Q589 304 620 299Q734 280 786 308L710 485Q602 622 568 574Q533 540 576 358Z" fill="url(#scvSet-grain)" opacity=".77"/>
 </g>
 <g id="scvSet-sock"><circle r="83" fill="#101217" stroke="#373c42" stroke-width="6"/><circle r="72" fill="url(#scvSet-body)" stroke="#06090d" stroke-width="3"/></g>
 <g id="scvSet-thumb" filter="url(#scvSet-shadow)"><circle cy="5" r="58" fill="#0a0c10"/><circle r="57" fill="url(#scvSet-rubber)" stroke="#4f535a" stroke-width="2"/><circle r="41" fill="url(#scvSet-cap)" stroke="#41454a"/><circle r="40" fill="url(#scvSet-grain)"/><circle r="50" fill="none" stroke="#ffffff45" stroke-dasharray="1.5 3.05" stroke-width="4"/></g>
 <path id="scvSet-arrow" d="M-20 -22L0 -7L20 -22V-62Q0 -69 -20 -62Z" fill="url(#scvSet-glassKey)" stroke="#9299a0" stroke-width="2"/>
</defs>
<ellipse cx="960" cy="574" rx="541" ry="68" fill="url(#scvSet-ground)"/>
<g id="scvSet-hardware" filter="url(#scvSet-float)">
 <use href="#scvSet-wing"/><use href="#scvSet-wing" transform="translate(1920 0) scale(-1 1)"/>
 <path class="r2" d="M1127 94Q1130 63 1164 67L1228 71Q1260 75 1265 107Q1198 91 1127 94Z" fill="url(#scvSet-triggerShell)" stroke="#24272d" stroke-width="2"/>
 <path d="M1136 78Q1154 66 1221 76" stroke="#acb4bd" stroke-width="2" fill="none"/>
 <path d="M700 350Q774 340 794 148L792 107L1128 107L1126 148Q1146 340 1220 350Q1247 437 1287 525Q1220 455 1186 451L1136 430H784L734 451Q700 455 633 525Q674 431 700 350Z" fill="url(#scvSet-body)" stroke="#1d2024" stroke-width="4"/>
 <path d="M779 106Q960 88 1141 106L1102 264Q1094 293 1068 294H852Q826 293 818 264Z" fill="url(#scvSet-touch)" stroke="#696f77" stroke-width="3"/>
 <path d="M787 112Q960 99 1133 112L1090 279H830Z" fill="url(#scvSet-grain)"/>
 <path d="M765 128L808 272Q812 286 830 295 M1155 128L1112 272Q1108 286 1090 295" stroke="#91cdff" stroke-width="4" fill="none"/>
 <g transform="translate(691 245)" filter="url(#scvSet-shadow)"><circle r="70" fill="#b5babd" opacity=".38"/><use href="#scvSet-arrow"/><use href="#scvSet-arrow" transform="rotate(90)"/><use href="#scvSet-arrow" transform="rotate(180)"/><use href="#scvSet-arrow" transform="rotate(270)"/></g>

 <g transform="translate(816 389)"><use href="#scvSet-sock"/><g class="stick" id="scvSet-stick0"><use href="#scvSet-thumb"/></g></g>
 <g transform="translate(1104 389)"><use href="#scvSet-sock"/><g class="stick" id="scvSet-stick1"><use href="#scvSet-thumb"/></g></g>
 <g fill="#080b11" id="scvSet-speaker"></g><rect x="936" y="402" width="48" height="9" rx="4.5" fill="#abaeb0"/>
 <circle cx="960" cy="373" r="15" fill="#111" stroke="#555" stroke-width="2"/>
 <rect x="748" y="132" width="12" height="38" rx="6" fill="#3c4146" transform="rotate(-17 754 151)"/><rect x="1160" y="132" width="12" height="38" rx="6" fill="#3c4146" transform="rotate(17 1166 151)"/>
 </g>
 <g id="scvSet-xbox" filter="url(#scvSet-float)">
 <path fill="url(#scvSet-body)" stroke="#161a1f" stroke-width="5" d="M546 501Q550 315 608 192Q650 92 772 105Q997 118 1148 105Q1270 92 1312 192Q1370 316 1374 501Q1374 634 1282 576L1110 443Q960 424 810 443L638 576Q546 634 546 501Z"/>
 <path d="M644 146Q690 96 811 128L1122 128Q1261 95 1316 225Q1249 185 1189 284Q1103 424 1059 432H862Q811 424 732 284Q673 194 603 226Z" fill="url(#scvSet-body)" stroke="#5d636a" stroke-width="2"/>
 <path d="M604 245L559 472Q548 619 632 564L762 462M1316 245L1361 472Q1372 619 1288 564L1158 462" fill="url(#scvSet-grain)"/>
 <path d="M676 124Q683 83 722 81H803L811 119Z" fill="url(#scvSet-triggerShell)"/><path class="r2" d="M1109 119L1117 81H1198Q1237 83 1244 124Z" fill="url(#scvSet-triggerShell)"/>
 <g transform="translate(699 239)"><use href="#scvSet-sock"/><g id="scvSet-xstick0"><use href="#scvSet-thumb"/></g></g>
 <g transform="translate(1096 375)"><use href="#scvSet-sock"/><g id="scvSet-xstick1"><use href="#scvSet-thumb"/></g></g>
 <g transform="translate(822 374)"><circle r="77" fill="#0b0d0f"/><path fill="url(#scvSet-body)" stroke="#82878c" stroke-width="2" d="M-60-27L-27-60H27L60-27V27L27 60H-27L-60 27Z"/><path d="M-22-56H22V-22H56V22H22V56H-22V22H-56V-22H-22Z" fill="#45484a"/></g>
 <circle cx="960" cy="185" r="31" fill="url(#scvSet-glassKey)"/><path d="M943 168L977 202M977 168L943 202" stroke="#17191b" stroke-width="7" stroke-linecap="round"/>
 <g fill="url(#scvSet-body)" stroke="#777" stroke-width="2"><circle cx="899" cy="259" r="20"/><circle cx="1021" cy="259" r="20"/><rect x="939" y="306" width="42" height="22" rx="11"/></g>
 <path stroke="white" fill="none" stroke-width="2" d="M1012 254h18m-18 5h18m-18 5h18M891 254h12v9h-12ZM896 251h11v8"/>
 </g>
 <g id="scvSet-faceButtons"></g><g id="scvSet-keyboard"></g>
 <g id="scvSet-shake" stroke="#17191b" fill="none" stroke-width="4"><path d="M517 395q-29 87-7 165m-19-177q-35 97-9 189m921-177q29 87 7 165m19-177q35 97 9 189"/></g>
 <g id="scvSet-tilt" stroke="#434950" stroke-width="2.5" fill="none"><path d="M802 65Q960 8 1118 65M817 43l-15 22 26 5M1103 43l15 22-26 5"/><path d="M960 22V56" stroke-dasharray="4 4"/></g>
<g id="scvSet-annotations"></g></svg>
  <div class="keys"></div>
 </div>
 <div id="scvSet-tools"><div class="toolbar"><button data-scene="0">机场</button><button data-scene="1">交火区</button></div>
  <button id="scvSet-lock" title="锁定场景" aria-label="锁定场景" aria-pressed="false"></button>
  <button id="scvSet-replay" hidden><i data-ic="reset"></i>重播动效</button>
  <button id="scvSet-diag" aria-haspopup="dialog" hidden><i data-ic="pad"></i>设备诊断</button>
  <button id="scvSet-expand" aria-label="展开全幅预览" title="展开全幅预览 (F)"><i data-ic="frame"></i></button>
 </div>
 <div id="scvSet-shutter"></div>
 <div class="compareFlag" hidden>调整前</div>
</div>
<div id="scvSet-deck"></div>
<footer><div class="shortcut"><span><kbd>Q</kbd><kbd>E</kbd>分类</span><span><kbd>↑</kbd><kbd>↓</kbd>选项</span><span><kbd>←</kbd><kbd>→</kbd>调节</span><button id="scvSet-compare"><kbd>Space</kbd> 按住对比</button><button id="scvSet-resetOne"><i data-ic="reset"></i>单项恢复</button></div><div class="signal" role="status"><b><span class="sheet-number" aria-hidden="true">01</span> / 04</b><i></i><span class="saved">自动保存</span></div></footer>
<div id="scvSet-toast" role="status" hidden></div>
<div id="scvSet-veil" hidden><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="scvSet-dialogTitle"><div class="title"><h2 id="scvSet-dialogTitle"></h2><button aria-label="关闭" id="scvSet-close"><i data-ic="close"></i></button></div><div id="scvSet-detail" hidden><p>选择要恢复的范围，确认后自动保存。</p><div class="choices"><button data-scope="0" aria-pressed="true">当前分类</button><button data-scope="1" aria-pressed="false">全部设置</button></div><div class="buttons"><button id="scvSet-cancel">取消</button><button class="primary" id="scvSet-ok">确认恢复</button></div></div>
<div class="diagnostics" hidden>${diagnostics}</div></section></div>
</section>
`}
