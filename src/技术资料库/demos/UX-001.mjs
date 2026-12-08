/**
 * UX-001：SVG 动态伸展树状分支线 + 三层渐进式光学边缘模糊 + 异常态原位 Delta 跳字
 * 全部样式局部作用域于 .ux1-root，严格消费 /ui/令牌.css 语义变量，零原生 <select>。
 */

const STYLE_ID = 'tv-ux-001-style';

const LOCAL_CSS = `
.ux1-root {
  display: grid;
  grid-template-columns: minmax(260px, 1.15fr) minmax(240px, 1fr);
  gap: 18px;
  height: 100%;
  align-items: start;
  --ux1-accent: var(--ui-state-select);
  --ux1-fault: var(--ui-state-danger);
}
.ux1-root[data-pal="reference"] {
  --ux1-accent: #52b2ff;
  --ux1-fault: #ff4260;
}
.ux1-panel {
  border-radius: var(--ui-r-surface);
  border: 1px solid var(--ui-line-subtle);
  background: rgba(13, 14, 19, 0.72);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.ux1-stats {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}
.ux1-stat {
  padding: 8px 10px;
  border-radius: var(--ui-r-control);
  border: 1px solid var(--ui-line-subtle);
  background: rgba(255, 255, 255, 0.02);
  font-variant-numeric: tabular-nums;
}
.ux1-stat-val {
  display: flex;
  align-items: baseline;
  gap: 6px;
  white-space: nowrap;
}
.ux1-stat-val strong {
  font-size: 19px;
  font-weight: 800;
  color: var(--ui-text-primary);
}
.ux1-delta {
  font-family: var(--ui-font-mono);
  font-size: 12px;
  font-weight: 700;
  color: var(--ux1-fault);
  opacity: 0;
  transition: opacity 180ms ease;
}
.ux1-delta.is-visible {
  opacity: 1;
}
.ux1-stat small {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  color: var(--ui-text-muted);
}
.ux1-tree-wrap {
  position: relative;
  padding-left: 26px;
}
.ux1-svg {
  position: absolute;
  left: 0;
  top: 0;
  pointer-events: none;
  overflow: visible;
}
.ux1-path-base {
  fill: none;
  stroke: rgba(255, 255, 255, 0.16);
  stroke-width: 1.5;
  stroke-linecap: round;
}
.ux1-path-reach {
  fill: none;
  stroke: var(--ux1-accent);
  stroke-width: 2;
  stroke-linecap: round;
  transition: stroke-dashoffset 280ms cubic-bezier(0.23, 1, 0.32, 1), stroke 180ms ease;
}
.ux1-path-reach[data-fault="true"] {
  stroke: var(--ux1-fault);
}
.ux1-row {
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ux1-row-btn {
  flex: 1 1 auto;
  height: 32px;
  padding: 0 10px;
  border-radius: var(--ui-r-control);
  border: 1px solid transparent;
  background: transparent;
  color: var(--ui-text-secondary);
  font-family: var(--ui-font-sans);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}
.ux1-row-btn:hover {
  background: rgba(255, 255, 255, 0.05);
  color: var(--ui-text-primary);
}
.ux1-row-btn.is-active {
  color: var(--ui-text-primary);
  font-weight: 700;
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.12);
}
.ux1-row-btn.is-fault {
  color: var(--ux1-fault);
  background: rgba(255, 82, 102, 0.10);
}
.ux1-ms {
  font-family: var(--ui-font-mono);
  font-size: 11.5px;
  opacity: 0.8;
}
.ux1-cut-btn {
  width: 28px;
  height: 28px;
  border-radius: var(--ui-r-sm);
  border: 1px solid var(--ui-line-subtle);
  background: var(--ui-bg-slot);
  color: var(--ui-text-secondary);
  cursor: pointer;
  font-size: 12px;
}
.ux1-cut-btn:hover {
  border-color: var(--ux1-fault);
  color: var(--ux1-fault);
}
/* 三层渐进式光学边缘模糊滚动列表 */
.ux1-scroll-box {
  position: relative;
  height: 290px;
  border-radius: var(--ui-r-control);
  border: 1px solid var(--ui-line-subtle);
  background: rgba(10, 11, 16, 0.85);
  overflow: hidden;
}
.ux1-scroll-list {
  height: 100%;
  overflow-y: auto;
  padding: 26px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  scrollbar-width: none;
}
.ux1-scroll-list::-webkit-scrollbar {
  display: none;
}
.ux1-blur {
  position: absolute;
  left: 0;
  right: 0;
  pointer-events: none;
  z-index: 2;
  transition: opacity 180ms ease;
}
.ux1-scroll-box[data-blur="off"] .ux1-blur {
  opacity: 0;
}
.ux1-blur--top { --ux1-dir: to bottom; top: 0; }
.ux1-blur--bot { --ux1-dir: to top; bottom: 0; }
.ux1-blur--1 {
  height: 36px;
  backdrop-filter: blur(1px);
  -webkit-backdrop-filter: blur(1px);
  mask-image: linear-gradient(var(--ux1-dir), #000 0%, #000 50%, transparent 100%);
  -webkit-mask-image: linear-gradient(var(--ux1-dir), #000 0%, #000 50%, transparent 100%);
}
.ux1-blur--2 {
  height: 22px;
  backdrop-filter: blur(2.2px);
  -webkit-backdrop-filter: blur(2.2px);
  mask-image: linear-gradient(var(--ux1-dir), #000 0%, #000 40%, transparent 100%);
  -webkit-mask-image: linear-gradient(var(--ux1-dir), #000 0%, #000 40%, transparent 100%);
}
.ux1-blur--3 {
  height: 12px;
  backdrop-filter: blur(4.5px);
  -webkit-backdrop-filter: blur(4.5px);
  mask-image: linear-gradient(var(--ux1-dir), #000 0%, #000 35%, transparent 100%);
  -webkit-mask-image: linear-gradient(var(--ux1-dir), #000 0%, #000 35%, transparent 100%);
}
.ux1-unit-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-radius: var(--ui-r-sm);
  border: 1px solid rgba(255, 255, 255, 0.06);
  background: rgba(255, 255, 255, 0.03);
  font-size: 12.5px;
}
.ux1-unit-row.is-isolated {
  border-color: rgba(255, 82, 102, 0.35);
  background: rgba(255, 82, 102, 0.08);
}
.ux1-code {
  font-family: var(--ui-font-mono);
  font-size: 11px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 3px;
  background: rgba(240, 211, 114, 0.14);
  color: var(--ux1-accent);
  margin-right: 8px;
}
.ux1-unit-row.is-isolated .ux1-code {
  background: rgba(255, 82, 102, 0.22);
  color: var(--ux1-fault);
}
.ux1-tag-iso {
  font-size: 11px;
  font-weight: 700;
  color: var(--ux1-fault);
}
@media (max-width: 780px) {
  .ux1-root { grid-template-columns: 1fr; }
}
`;

const NODES = [
  { id: 'n0', label: 'A区前沿雷达哨所', ms: '8.2 ms', dropUnits: 2 },
  { id: 'n1', label: '机场北跑道补给干线', ms: '34.6 ms', dropUnits: 5 },
  { id: 'n2', label: '防空导弹中继链路', ms: '71.4 ms', dropUnits: 3 },
  { id: 'n3', label: '固定翼 A-10C 空地协同网', ms: '102.1 ms', dropUnits: 4 },
  { id: 'n4', label: '指挥所终端回传', ms: '116.8 ms', dropUnits: 1 },
];

const UNITS = [
  { code: 'MBT', name: 'M1A2 SEPv3 主战坦克', role: '重装甲突击' },
  { code: 'IFV', name: 'M2A3 布雷德利步战', role: '伴随反步兵' },
  { code: 'SHORAD', name: 'M-SHORAD 防空车', role: '低空野战防空' },
  { code: 'CAS', name: 'A-10C 雷电 II 攻击机', role: '近距空中支援' },
  { code: 'HELI', name: 'AH-64D 长弓阿帕奇', role: '低空反装甲' },
  { code: 'ARTY', name: 'M109A7 自行榴弹炮', role: '远程压制火力' },
  { code: 'LOGI', name: 'M548A3 履带补给车', role: '前线弹药补给' },
  { code: 'RECON', name: 'RQ-170 高空侦察机', role: '纵深视野破雾' },
  { code: 'SAM', name: 'MIM-104 爱国者防空', role: '区域远程防空' },
  { code: 'EW', name: 'EA-18G 咆哮者电战机', role: '电子干扰压制' },
  { code: 'MLRS', name: 'M142 海马斯火箭炮', role: '精确纵深打击' },
  { code: 'TRANS', name: 'CH-47F 支奴干运输机', role: '重型空运投送' },
];

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = LOCAL_CSS;
  document.head.appendChild(style);
}

export default {
  type: 'dom',
  caption: 'UX-001 · 点击左侧节点或剪刀图标体验 SVG 分支伸展与原位 Delta；上下滚动右侧列表观察三层渐进模糊',
  actions: [
    { id: 'toggle-cycle', label: '切换自动巡航推进', primary: true },
    { id: 'fault-demo', label: '模拟干线中断' },
    { id: 'restore', label: '恢复全部正常' },
  ],
  controls: [
    { key: 'blurOn', label: '三层渐进光学模糊（0关 / 1开）', min: 0, max: 1, step: 1, defaultValue: 1, precision: 0 },
    { key: 'cycleInterval', label: '自动推进间隔', min: 0.4, max: 2.5, step: 0.1, defaultValue: 1.1, precision: 1, unit: ' s' },
  ],
  mount(container, { getState }) {
    ensureStyle();
    let activeIdx = 1;
    const faultSet = new Set();
    let autoCycle = true;
    let cycleAcc = 0;

    const root = document.createElement('div');
    root.className = 'ux1-root';
    root.dataset.pal = getState().paletteKey;

    const rowH = 40;
    const treeH = NODES.length * rowH;

    const makeBranchPath = (idx) => {
      const y = idx * rowH + rowH * 0.5;
      return `M 8 0 V ${Math.max(6, y - 8)} Q 8 ${y} 16 ${y} H 24`;
    };

    root.innerHTML = `
      <div class="ux1-panel">
        <div class="ux1-stats">
          <div class="ux1-stat">
            <div class="ux1-stat-val"><strong id="ux1-total-units">129</strong><span class="ux1-delta" id="ux1-delta-units"></span></div>
            <small>在线编队节点 · 原位 Delta</small>
          </div>
          <div class="ux1-stat">
            <div class="ux1-stat-val"><strong id="ux1-rtt">116.8 ms</strong><span class="ux1-delta" id="ux1-delta-rtt"></span></div>
            <small>链路响应时延 · 重路由增量</small>
          </div>
        </div>
        <div class="ux1-tree-wrap" style="height:${treeH}px">
          <svg class="ux1-svg" width="26" height="${treeH}" aria-hidden="true">
            <path class="ux1-path-base" d="M 8 0 V ${treeH - rowH * 0.5 - 8}"></path>
            ${NODES.map((_, i) => `<path class="ux1-path-base" d="${makeBranchPath(i)}"></path>`).join('')}
            ${NODES.map((_, i) => `<path class="ux1-path-reach" data-idx="${i}" d="${makeBranchPath(i)}"></path>`).join('')}
          </svg>
          ${NODES.map((n, i) => `
            <div class="ux1-row">
              <button type="button" class="ux1-row-btn" data-node-idx="${i}">
                <span>${n.label}</span>
                <span class="ux1-ms" data-ms-idx="${i}">${n.ms}</span>
              </button>
              <button type="button" class="ux1-cut-btn" data-cut-idx="${i}" title="模拟切断/恢复该段">✂</button>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="ux1-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="ui-eyebrow">三层渐进式光学边缘模糊滚动列表</span>
          <span style="font-size:11px;color:var(--ui-text-muted)" id="ux1-blur-label">blur(1 / 2.2 / 4.5px) 开启</span>
        </div>
        <div class="ux1-scroll-box" id="ux1-scroll-box" data-blur="on">
          <div class="ux1-blur ux1-blur--top ux1-blur--1"></div>
          <div class="ux1-blur ux1-blur--top ux1-blur--2"></div>
          <div class="ux1-blur ux1-blur--top ux1-blur--3"></div>
          <div class="ux1-scroll-list" id="ux1-scroll-list">
            ${UNITS.map((u, i) => `
              <div class="ux1-unit-row" data-unit-idx="${i}">
                <div><span class="ux1-code">${u.code}</span><strong>${u.name}</strong></div>
                <span class="ux1-role" style="font-size:11px;color:var(--ui-text-muted)">${u.role}</span>
              </div>
            `).join('')}
          </div>
          <div class="ux1-blur ux1-blur--bot ux1-blur--1"></div>
          <div class="ux1-blur ux1-blur--bot ux1-blur--2"></div>
          <div class="ux1-blur ux1-blur--bot ux1-blur--3"></div>
        </div>
      </div>
    `;
    container.appendChild(root);

    const reachPaths = Array.from(root.querySelectorAll('.ux1-path-reach'));
    const pathLengths = reachPaths.map((p) => {
      const len = Math.ceil(p.getTotalLength());
      p.style.strokeDasharray = String(len);
      return len;
    });

    const syncUI = () => {
      let dropped = 0;
      for (const idx of faultSet) dropped += NODES[idx].dropUnits;

      const deltaUnitsEl = root.querySelector('#ux1-delta-units');
      const deltaRttEl = root.querySelector('#ux1-delta-rtt');
      const rttEl = root.querySelector('#ux1-rtt');
      if (dropped > 0) {
        deltaUnitsEl.textContent = `-${dropped}`;
        deltaUnitsEl.classList.add('is-visible');
        deltaRttEl.textContent = `+${(dropped * 6.4).toFixed(1)} ms`;
        deltaRttEl.classList.add('is-visible');
        rttEl.textContent = `${(116.8 + dropped * 6.4).toFixed(1)} ms`;
      } else {
        deltaUnitsEl.classList.remove('is-visible');
        deltaRttEl.classList.remove('is-visible');
        rttEl.textContent = '116.8 ms';
      }

      reachPaths.forEach((p, i) => {
        const isFault = faultSet.has(i);
        const isOn = i === activeIdx || isFault;
        p.dataset.fault = String(isFault);
        p.style.strokeDashoffset = isOn ? '0' : String(pathLengths[i]);
      });

      root.querySelectorAll('.ux1-row-btn').forEach((btn, i) => {
        const isFault = faultSet.has(i);
        btn.classList.toggle('is-active', i === activeIdx && !isFault);
        btn.classList.toggle('is-fault', isFault);
        const msEl = root.querySelector(`[data-ms-idx="${i}"]`);
        if (msEl) msEl.textContent = isFault ? 'FAULT' : NODES[i].ms;
      });

      root.querySelectorAll('.ux1-unit-row').forEach((row, i) => {
        const iso = dropped > 0 && i < Math.min(4, dropped);
        row.classList.toggle('is-isolated', iso);
        const roleEl = row.querySelector('.ux1-role');
        if (roleEl) {
          roleEl.textContent = iso ? 'Isolated 失联' : UNITS[i].role;
          roleEl.className = iso ? 'ux1-role ux1-tag-iso' : 'ux1-role';
        }
      });
    };

    const onClick = (ev) => {
      const nodeBtn = ev.target.closest('[data-node-idx]');
      if (nodeBtn) {
        activeIdx = Number(nodeBtn.dataset.nodeIdx);
        autoCycle = false;
        syncUI();
        return;
      }
      const cutBtn = ev.target.closest('[data-cut-idx]');
      if (cutBtn) {
        const idx = Number(cutBtn.dataset.cutIdx);
        if (faultSet.has(idx)) faultSet.delete(idx);
        else faultSet.add(idx);
        syncUI();
      }
    };
    root.addEventListener('click', onClick);
    syncUI();

    return {
      update(dt, currentState) {
        root.dataset.pal = currentState.paletteKey;
        const blurOn = (currentState.paramValues.blurOn ?? 1) >= 0.5;
        const box = root.querySelector('#ux1-scroll-box');
        const label = root.querySelector('#ux1-blur-label');
        if (box) box.dataset.blur = blurOn ? 'on' : 'off';
        if (label) label.textContent = blurOn ? 'blur(1 / 2.2 / 4.5px) 开启' : '已关闭（硬切边缘对照）';

        if (autoCycle) {
          cycleAcc += dt;
          const interval = currentState.paramValues.cycleInterval ?? 1.1;
          if (cycleAcc >= interval) {
            cycleAcc = 0;
            activeIdx = (activeIdx + 1) % NODES.length;
            syncUI();
          }
        }
      },
      onAction(actionId) {
        if (actionId === 'toggle-cycle') {
          autoCycle = !autoCycle;
        } else if (actionId === 'fault-demo') {
          faultSet.add(1);
          faultSet.add(2);
          syncUI();
        } else if (actionId === 'restore') {
          faultSet.clear();
          syncUI();
        }
      },
      getStats() {
        return { drawCalls: 0 };
      },
      dispose() {
        root.removeEventListener('click', onClick);
      },
    };
  },
};
