/**
 * Scavenger 开发者测试面板 —— 5 类 Code SSOT V2.2 标准积木工厂。
 *
 * 严格约束：
 * - 零原生 <select>（使用 .ui-select + bindUiSelect 并接入 escStack）；
 * - 零 transform: scale()，零 backdrop-filter；
 * - 遥测读数强制使用 tabular-nums 等宽字体，并采用局部文本节点更新（零整页重绘）；
 * - 所有交互回调包裹独立安全执行器，自动回显状态并在异常时隔离上报。
 */

import { bindUiSelect } from '/ui/交互控件.mjs';

function el(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

/**
 * 创建带标题与可选右侧徽标的分组卡片容器。
 */
export function createSection(title, badgeText = '', badgeTone = '') {
  const sec = el('section', 'devp-sec');
  const head = el('div', 'devp-sec-head');
  const titleEl = el('span', 'ui-eyebrow devp-sec-title', title);
  head.appendChild(titleEl);
  if (badgeText) {
    const badge = el('span', 'ui-badge', badgeText);
    if (badgeTone) badge.dataset.tone = badgeTone;
    head.appendChild(badge);
  }
  sec.appendChild(head);
  return sec;
}

/**
 * 积木 1：场景一键卡网格（防连点 + 异常隔离 + 状态栏回显）。
 * items: [{ id, label, hint?, tone?, run: () => any | Promise<any> }]
 */
export function createScenarioGrid(items, ctx) {
  const grid = el('div', 'devp-scenario-grid');
  for (const item of items || []) {
    const btn = el('button', 'ui-btn ui-btn--sm devp-scenario-btn');
    btn.type = 'button';
    if (item.id) btn.dataset.actionId = item.id;
    if (item.tone) btn.dataset.tone = item.tone;
    const lbl = el('span', 'devp-scenario-lbl', item.label || item.id);
    btn.appendChild(lbl);
    if (item.hint) {
      btn.appendChild(el('span', 'devp-scenario-hint', item.hint));
    }
    btn.title = item.hint ? `${item.label || item.id} — ${item.hint}` : String(item.label || item.id);
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.classList.add('is-busy');
      try {
        const res = await item.run?.();
        const msg = typeof res === 'string' && res.trim()
          ? res.trim()
          : `已执行：${item.label || item.id}`;
        ctx?.setStatus?.(msg, 'safe');
        ctx?.requestRefresh?.();
      } catch (err) {
        const detail = err?.message || String(err);
        ctx?.setStatus?.(`执行失败（${item.label || item.id}）：${detail}`, 'danger');
      } finally {
        btn.disabled = false;
        btn.classList.remove('is-busy');
      }
    });
    grid.appendChild(btn);
  }
  return grid;
}

/**
 * 积木 2：开关条（复用 Code SSOT .ui-toggle）。
 */
export function createToggleRow({ id = '', label, desc = '', checked = false, onChange }, ctx) {
  const row = el('div', 'devp-row');
  const left = el('div', 'devp-row-meta');
  left.appendChild(el('span', 'devp-row-lbl', label));
  if (desc) left.appendChild(el('span', 'devp-row-desc', desc));

  const btn = el('button', 'ui-toggle');
  btn.type = 'button';
  btn.setAttribute('role', 'switch');
  btn.setAttribute('aria-checked', String(Boolean(checked)));
  btn.setAttribute('aria-label', label);
  if (id) btn.dataset.toggleId = id;

  const setChecked = val => {
    btn.setAttribute('aria-checked', String(Boolean(val)));
  };

  btn.addEventListener('click', async () => {
    const next = btn.getAttribute('aria-checked') !== 'true';
    try {
      const ret = await onChange?.(next);
      const finalState = typeof ret === 'boolean' ? ret : next;
      setChecked(finalState);
      ctx?.setStatus?.(`${label}：${finalState ? '已开启' : '已关闭'}`, 'select');
      ctx?.requestRefresh?.();
    } catch (err) {
      ctx?.setStatus?.(`切换失败（${label}）：${err?.message || err}`, 'danger');
    }
  });

  row.append(left, btn);
  return { el: row, button: btn, setChecked };
}

/**
 * 积木 3A：滑块行（复用 Code SSOT .ui-range + 等宽读数）。
 */
export function createRangeRow({
  id = '',
  label,
  min = 0,
  max = 100,
  step = 1,
  value = 0,
  format = v => String(v),
  onChange,
  commitOnChange = false,
}, ctx) {
  const row = el('div', 'devp-row devp-row--range');
  const head = el('div', 'devp-range-head');
  head.appendChild(el('span', 'devp-row-lbl', label));
  const valEl = el('b', 'ui-mono devp-range-val', format(value));
  head.appendChild(valEl);

  const input = el('input', 'ui-range devp-range-input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.setAttribute('aria-label', label);
  if (id) input.dataset.rangeId = id;

  const applyValue = v => {
    const num = Number(v);
    valEl.textContent = format(num);
    try {
      onChange?.(num);
      ctx?.setStatus?.(`${label} = ${format(num)}`, 'select');
    } catch (err) {
      ctx?.setStatus?.(`调节失败（${label}）：${err?.message || err}`, 'danger');
    }
  };

  input.addEventListener('input', () => {
    const num = Number(input.value);
    valEl.textContent = format(num);
    if (!commitOnChange) applyValue(num);
  });
  if (commitOnChange) {
    input.addEventListener('change', () => applyValue(Number(input.value)));
  }

  row.append(head, input);
  return {
    el: row,
    input,
    setValue: v => {
      input.value = String(v);
      valEl.textContent = format(Number(v));
    },
  };
}

/**
 * 积木 3B：步进器行（- / 数值 / +，适合档位、TTL 等离散整数调节）。
 */
export function createStepperRow({
  id = '',
  label,
  min = 0,
  max = 1000,
  step = 10,
  value = 0,
  format = v => String(v),
  onChange,
}, ctx) {
  let cur = Number(value);
  const row = el('div', 'devp-row');
  row.appendChild(el('span', 'devp-row-lbl', label));

  const ctrl = el('div', 'devp-stepper');
  const btnDec = el('button', 'ui-btn ui-btn--sm devp-step-btn', '−');
  btnDec.type = 'button';
  btnDec.setAttribute('aria-label', `减少 ${label}`);
  const valEl = el('span', 'ui-mono devp-step-val', format(cur));
  const btnInc = el('button', 'ui-btn ui-btn--sm devp-step-btn', '+');
  btnInc.type = 'button';
  btnInc.setAttribute('aria-label', `增加 ${label}`);
  if (id) ctrl.dataset.stepperId = id;

  const commit = nextVal => {
    const clamped = Math.max(min, Math.min(max, nextVal));
    cur = clamped;
    valEl.textContent = format(cur);
    try {
      onChange?.(cur);
      ctx?.setStatus?.(`${label} = ${format(cur)}`, 'select');
      ctx?.requestRefresh?.();
    } catch (err) {
      ctx?.setStatus?.(`调整失败（${label}）：${err?.message || err}`, 'danger');
    }
  };

  btnDec.addEventListener('click', () => commit(cur - step));
  btnInc.addEventListener('click', () => commit(cur + step));

  ctrl.append(btnDec, valEl, btnInc);
  row.appendChild(ctrl);
  return {
    el: row,
    setValue: v => {
      cur = Math.max(min, Math.min(max, Number(v)));
      valEl.textContent = format(cur);
    },
  };
}

/**
 * 积木 3C：Code SSOT 定制下拉行（使用 .ui-select + bindUiSelect，严禁原生 <select>）。
 */
export function createSelectRow({ id = '', label, options = [], value = '', onChange }, ctx) {
  const row = el('div', 'devp-row');
  row.appendChild(el('span', 'devp-row-lbl', label));

  const wrap = el('div', 'ui-select devp-select');
  if (id) wrap.id = `devp-sel-${id}`;
  wrap.dataset.value = String(value || options[0]?.value || '');

  const firstOpt = options.find(o => String(o.value) === wrap.dataset.value) || options[0] || { value: '', label: '-' };

  const trig = el('button', 'ui-select-trigger');
  trig.type = 'button';
  trig.setAttribute('role', 'combobox');
  trig.setAttribute('aria-haspopup', 'listbox');
  trig.setAttribute('aria-expanded', 'false');
  trig.setAttribute('aria-label', label);

  const valSpan = el('span', 'ui-select-val');
  const txtSpan = el('span', 'ui-select-txt', firstOpt.label);
  valSpan.appendChild(txtSpan);
  const caret = el('span', 'ui-select-caret', '▾');
  caret.setAttribute('aria-hidden', 'true');
  trig.append(valSpan, caret);

  const menu = el('div', 'ui-select-menu');
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;

  for (const opt of options) {
    const optBtn = el('button', 'ui-select-option');
    optBtn.type = 'button';
    optBtn.setAttribute('role', 'option');
    optBtn.dataset.val = String(opt.value);
    optBtn.setAttribute('aria-selected', String(String(opt.value) === wrap.dataset.value));
    optBtn.appendChild(el('span', 'ui-select-option-title', opt.label));
    menu.appendChild(optBtn);
  }

  wrap.append(trig, menu);
  row.appendChild(wrap);

  const api = bindUiSelect(wrap, {
    escStack: ctx?.escStack || null,
    escId: id ? `devp-select-${id}` : null,
    dropupThreshold: 170,
    onChange: (nextVal, nextLbl) => {
      try {
        onChange?.(nextVal, nextLbl);
        ctx?.setStatus?.(`${label} → ${nextLbl}`, 'select');
        ctx?.requestRefresh?.();
      } catch (err) {
        ctx?.setStatus?.(`切换失败（${label}）：${err?.message || err}`, 'danger');
      }
    },
  });

  return {
    el: row,
    api,
    setValue: v => api?.setValue?.(v, false),
  };
}

/**
 * 积木 4：4Hz 只读遥测网格（局部文本节点更新，避免高频 DOM 抖动）。
 * fields: [{ key, label, initial? }]
 */
export function createTelemetryGrid(fields) {
  const grid = el('div', 'devp-tele-grid');
  const valueMap = new Map();
  for (const f of fields || []) {
    const card = el('div', 'devp-tele-card');
    card.dataset.teleKey = f.key;
    card.appendChild(el('div', 'devp-tele-k', f.label));
    const vEl = el('div', 'ui-mono devp-tele-v', f.initial ?? '--');
    card.appendChild(vEl);
    grid.appendChild(card);
    valueMap.set(f.key, vEl);
  }
  return {
    el: grid,
    update(values = {}) {
      for (const [k, v] of Object.entries(values)) {
        const node = valueMap.get(k);
        if (!node) continue;
        const text = v === null || v === undefined ? '--' : String(v);
        if (node.textContent !== text) node.textContent = text;
      }
    },
  };
}

/**
 * 积木 5：通用提示块 / 空态占位块。
 */
export function createInfoNote(text, tone = 'muted') {
  const box = el('div', `devp-note devp-note--${tone}`, text);
  return box;
}
