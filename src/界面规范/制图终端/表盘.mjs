// 按需创建唯一模态框，所有键位共享同一份入口顺序。
export const dialMarkup = `<dialog id="terminal" class="ui-field-terminal" aria-label="栏目导航">
    <canvas class="terminal-background" aria-hidden="true"></canvas>
    <div class="terminal-bar">
      <b><i data-icon="terminal"></i>栏目导航<small aria-hidden="true">NAVIGATION</small></b>
      <button class="dial-light" type="button" role="switch" aria-label="浅色导航" aria-checked="false" title="切换到浅色导航">
        <span class="light-trackpad" aria-hidden="true">
          <span class="light-orb"></span>
          <svg viewBox="0 0 24 24"><path fill="currentColor" d="M20.6 14.3a8.9 8.9 0 0 1-10.9-11A9 9 0 1 0 20.6 14.3Z"/><path fill="currentColor" d="m16 3 .98 2.95L20 7l-3.02.99L16 11l-1-3.01L12 7l3-1.05Z"/></svg>
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.8" fill="currentColor"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4.2 4.2l2.15 2.15m11.3 11.3 2.15 2.15m0-15.6-2.15 2.15m-11.3 11.3-2.15 2.15" stroke-width="2" stroke="currentColor"/></svg>
        </span>
      </button>
      <button data-close aria-label="关闭栏目导航" class="close"><i data-icon="cross"></i></button>
    </div>
    <div class="terminal-space">
      <div class="terminal-world">
        <div class="dial" role="button" tabindex="0" aria-describedby="dial-instruction">
          <div class="dial-bed" aria-hidden="true"></div>
          <div class="dial-axis" aria-hidden="true"></div>
          <div class="dial-chart" aria-hidden="true"></div>
          <div class="dial-peak" aria-hidden="true"></div>
          <div class="cover-glass" aria-hidden="true"></div>
          <div class="dial-location" aria-hidden="true"></div>
          <div class="dial-marks" aria-hidden="true"></div>
          <div class="bearing" aria-hidden="true"><i></i></div>
          <div class="dial-course" aria-hidden="true"><i></i><span></span><i></i></div>
          <div class="dial-label"><strong>首页</strong><small aria-hidden="true">HOME</small></div>
        </div>
        <div class="orbit left-orbit">
          <button data-place="0"><i data-icon="projects"></i><b>武器库</b></button>
          <button data-place="1"><i data-icon="play"></i><b>开始作战</b></button>
          <button data-place="2"><i data-icon="overflight"></i><b>地图工坊</b></button>
        </div>
        <div class="orbit right-orbit">
          <button data-place="3"><i data-icon="ideas"></i><b>百科全书</b></button>
          <button data-place="4"><i data-icon="settings"></i><b>系统设置</b></button>
          <button data-place="5"><i data-icon="home"></i><b>作战大厅</b></button>
        </div>
      </div>
    </div>
    <div id="dial-instruction"><i data-icon="orbit"></i><span>拖动转盘切换</span><i></i><span>点按中心进入</span></div>
    <div class="terminal-foot"><span class="terminal-sig"><strong>SCAVENGER</strong>FIELD TERMINAL</span><div class="keys"><span><kbd>←</kbd><kbd>↑</kbd><kbd>↓</kbd><kbd>→</kbd> 选择</span><span><kbd>Enter</kbd> 确认</span><span><kbd>Esc</kbd> 返回</span></div></div>
  </dialog>`;
