import { COMMAND_KEYS as keys } from './契约与仲裁.mjs';

// 只描述常规指挥状态。选点、长按和覆盖层的局部操作由情景提示补充。
export function commandGuide({ psConfirmSwap = false } = {}) {
  const digits = `1–${keys.groups}`;
  const face = { NORTH: '△ / Y', WEST: '□ / X' };
  return {
    kbm: [
      ['镜头', ['WASD / 中键拖动', '移动视野'], ['滚轮', '缩放'], ['Q / E', '旋转镜头'], ['F / G / R', '定位 / 跟随 / 复位']],
      ['选择与编组', ['左键 / 双击', '选择 / 选择同型'], [`1–${keys.slots}`, '选择出击槽位，武器键优先'],
        [`${keys.save}+${digits}`, '保存或覆盖快捷编组'], [`${keys.recall}+${digits}`, '选中快捷编组']],
      ['指挥', ['右键拖动', '移动并设置朝向'], ['Shift+右键', '追加路径'], ['空格', '指令轮盘 / 提交多点计划'], ['Tab / X', '切换重叠单位 / 停止']],
      ['增援与系统', ['B / M', '增援面板 / 战术地图'], ['U / P', '切换画面比例 / 编辑地图'],
        [keys.replace, '替换编队（再次确认）'], ['F5 / Esc', '隐藏界面 / 返回或暂停']],
    ],
    gamepad: [
      ['镜头', ['左摇杆', '移动视野'], ['右摇杆', '旋转 / 缩放'], ['↑ / ↓', '切换视距'], ['L3 / R3', '定位 / 复位']],
      ['选择与编组', [psConfirmSwap ? '○ / A' : '× / A', '点选，长按多选'], [psConfirmSwap ? '× / B' : '○ / B', '取消或返回'],
        ['← / →', '切换编组 1–6，长按保存'], ['L1 / R1', '切换单位']],
      ['指挥', [`按住 ${keys.wheel.join('+')}`, '打开指令轮盘'], ['□ / X', '移动，长按设朝向'],
        [face[keys.cycle], '切换重叠单位，长按停止'], ['按住 R2 / RT', '打开指令菜单']],
      ['增援与菜单', [`${keys.support}+← / →`, '打开支援面板'], ['Create / View', '打开增援面板'],
        ['长按 Create / View', '隐藏或显示界面'], ['Options / Menu', '暂停或继续']],
    ],
  };
}

export function renderCommandGuide(root, prefs) {
  for (const [mode, sections] of Object.entries(commandGuide(prefs))) {
    const grid = root.querySelector(`#pause-ctrl-${mode}`);
    if (!grid) continue;
    const make = (tag, cls, text = '') => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      node.textContent = text;
      return node;
    };
    grid.replaceChildren(...sections.map(([title, ...rows]) => {
      const box = make('div', 'ui-ctrl-box');
      box.append(make('h4', '', title));
      for (const [key, detail] of rows) {
        const row = make('div', 'ui-ctrl-line');
        row.append(make('kbd', 'ui-kbd', key), make('span', '', detail));
        box.append(row);
      }
      return box;
    }));
  }
}
