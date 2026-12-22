// 运行方式见同目录说明。复用玩家界面的分派、状态与文案，避免测试维护第二套规则。
import assert from 'node:assert/strict';
import { createCommandPalette } from '../../src/百科全书/检索与横评.mjs';
import { resolveRosterKey } from '../../src/交互系统/契约与仲裁.mjs';
import { commandGuide } from '../../src/交互系统/操作指南.mjs';
import { createSelectionAndGroupController } from '../../src/交互系统/选区与编组.mjs';
import { createGamepadCombatController, GAMEPAD_BUTTON } from '../../src/交互系统/手柄控制.mjs';
import { createEconomyState, recordZombieKills, getEconomySnapshot } from '../../src/程序化地图/经济与增援规则.mjs';
import { loadUiPrefs, saveUiPrefs } from '../../src/界面规范/交互控件.mjs';

for (const n of [80, 1200, 5000]) {
  const state = createEconomyState({ initialTotalZombies: n });
  recordZombieKills(state, 37);
  assert.equal(getEconomySnapshot(state).killsRecorded, 37);
  recordZombieKills(state, n - 37);
  assert.ok(state.killBountyPoolRemaining < 1e-6);
  recordZombieKills(state, 7);
  assert.equal(getEconomySnapshot(state).killsRecorded, n + 7);
}

for (let i = 1; i <= 9; i++) {
  const code = 'Digit' + i;
  const digit = String(i);
  assert.deepEqual(resolveRosterKey({ code }), i <= 6 ? { action: 'slot', digit } : null);
  assert.deepEqual(resolveRosterKey({ code, shiftKey: true }), { action: 'save', digit });
  assert.deepEqual(resolveRosterKey({ code, altKey: true }), { action: 'recall', digit });
  assert.equal(resolveRosterKey({ code, altKey: true, shiftKey: true }), null);
  assert.equal(resolveRosterKey({ code, ctrlKey: true }), null);
}
assert.equal(resolveRosterKey({ code: 'F9' }).action, 'replace');
const guide = JSON.stringify(commandGuide());
for (const text of ['Shift+1–9', 'Alt+1–9', 'L1+R1', 'L2+←', 'F9']) assert.ok(guide.includes(text), text);
assert.ok(JSON.stringify(commandGuide({ psConfirmSwap: true })).includes('○ / A'));

const selection = createSelectionAndGroupController({
  adapter: { getUnits: () => [{ id: 'a', channel: 'ground', alive: true }] },
});
selection.setSelection(['a']);
assert.deepEqual(selection.saveControlGroup('9'), ['a']);
selection.setSelection([]);
assert.deepEqual(selection.saveControlGroup('9'), []);
assert.deepEqual(selection.recallControlGroup('9'), ['a']);

const events = [];
const pad = { id: 'Xbox', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: [] };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { getGamepads: () => [pad] } });
const ctrl = createGamepadCombatController({
  host: { clientWidth: 960, clientHeight: 540 }, state: {},
  inputModeCtrl: { getState: () => ({ mode: 'gamepad', style: 'xbox' }) },
  adapter: {}, cameraCtrl: {}, overlayLayer: { openWheel: () => events.push('wheel') },
  selectionCtrl: {
    saveControlGroup: n => events.push('save' + n),
    recallOrFocusGroupSlot: n => events.push('recall' + n),
    cycleDeckUnit: () => events.push('unit'),
    cycleClusterOrOverlap: () => events.push('cycle'),
  },
  cancelSelectedUnits: () => events.push('stop'),
  hudBridge: {
    toggleFixedWingSupport: kind => events.push(kind),
    toggleCmdPage: () => events.push('page'),
    invokeCmdSlot: () => events.push('cmd'),
    invokeUtilSlot: () => events.push('util'),
  },
});
let time = 1000;
function frame(ms, ...keys) {
  time += ms;
  pad.buttons = Array.from({ length: 18 }, (_, i) => {
    const pressed = keys.some(k => GAMEPAD_BUTTON[k] === i);
    return { pressed, value: Number(pressed) };
  });
  ctrl.step(16, time);
}
frame(16);
frame(16, 'DPAD_RIGHT');
frame(32);
frame(16, 'DPAD_LEFT');
frame(500, 'DPAD_LEFT');
frame(16);
for (const dir of ['DPAD_LEFT', 'DPAD_RIGHT']) {
  frame(16, 'L2', dir);
  frame(550, dir);
  frame(16);
}
frame(16, 'NORTH');
frame(16);
frame(16, 'NORTH');
frame(480, 'NORTH');
frame(16);
frame(16, 'R2', 'DPAD_RIGHT');
frame(16, 'DPAD_RIGHT');
frame(16);
frame(16, 'R2', 'NORTH');
frame(16, 'NORTH');
frame(16);
frame(16, 'R2', 'L1');
frame(16, 'L1');
frame(16);
frame(16, 'L1', 'R1');
frame(420, 'L1', 'R1');
frame(16);
assert.deepEqual(events, ['recall1', 'save1', 'c17', 'c130', 'cycle', 'stop', 'page', 'cmd', 'util', 'wheel']);

let stored = null;
let readOnly = true;
const outcomes = [];
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: () => stored,
  setItem: (_, value) => {
    if (readOnly) throw new Error('只读');
    stored = value;
  },
} });
const onPersist = ok => outcomes.push(ok);
saveUiPrefs({ uiSize: 'xl' }, { onPersist });
assert.equal(loadUiPrefs().uiSize, 'xl');
assert.equal(stored, null);
readOnly = false;
saveUiPrefs({ motionLevel: 'reduced' }, { onPersist });
assert.equal(JSON.parse(stored).uiSize, 'xl');
assert.equal(loadUiPrefs().motionLevel, 'reduced');
assert.deepEqual(outcomes, [false, true]);
// 乱序完成、关闭重开、部分失败时，都只能更新当前一轮的查询。
globalThis.HTMLElement = class {};
globalThis.document = { activeElement: null };
globalThis.requestAnimationFrame = callback => callback();
const entry = { id: 'test', title: '条目', codexSlug: 'test' };
const cache = new Map();
const modal = { hidden: true };
const input = { value: '', focus() {}, addEventListener() {} };
const list = { addEventListener() {}, setAttribute(k, v) { this[k] = v; } };
const palette = createCommandPalette({ modal, input, list, getEntries: () => [entry], getArticleCache: () => cache });
let finishOld;
palette.open('旧关键词', new Promise(resolve => { finishOld = resolve; }));
assert.match(list.innerHTML, /正在加载术语/);
palette.close();
let finishNew;
palette.open('', new Promise(resolve => { finishNew = resolve; }));
input.value = '回归词';
finishOld();
await Promise.resolve();
assert.equal(list['aria-busy'], 'true');
cache.set('test', { entry, doc: { glossary: [{ term: '回归词', desc: '测试释义' }] } });
finishNew();
await Promise.resolve();
assert.match(list.innerHTML, /测试释义/);
assert.equal(list['aria-busy'], 'false');
palette.close();
cache.clear();
palette.open('回归词', Promise.resolve());
await Promise.resolve();
assert.match(list.innerHTML, /部分术语未能加载/);
palette.close();
palette.open('回归词');
assert.match(list.innerHTML, /未找到/);
console.log('全局 UI 文案与行为验证通过 · 结算、键位、编组、手柄、设置恢复和百科检索');
