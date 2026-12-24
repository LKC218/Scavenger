import { installFieldCompass } from './罗盘.mjs';

// 只在打开导航时按需加载转盘模块。普通菜单、战场 HUD 不创建额外渲染循环。
export function installFieldTerminal({ navigate = url => location.assign(url), blocked = () => false, getPlayLabel, getContext } = {}) {
  const current = () => document.querySelector('dialog.ui-field-terminal[open]');
  let open, pending;
  const unavailable = () => blocked() || !!document.querySelector('dialog[open], .devp-root, .ui-select.is-open');
  const fan = installFieldCompass({
    navigate,
    blocked: () => pending || unavailable(),
  });
  function cancel() {
    fan.close();
    pending = null;
    current()?.close();
  }
  async function toggle() {
    if (fan.active() || current() || pending) return cancel();
    if (unavailable()) return;
    const request = pending = {};
    try {
      if (!open) {
        const { mountTerminal } = await import('./导航.mjs');
        if (pending !== request || document.hidden || unavailable()) return;
        open ??= mountTerminal(navigate, getContext);
      }
      open(getPlayLabel?.());
    } finally {
      if (pending === request) pending = null;
    }
  }
  window.addEventListener('pagehide', cancel);
  window.addEventListener('blur', () => { pending = null; });
  document.addEventListener('click', event => {
    if (event.target.closest('.ui-field-trigger')) toggle();
  });
  window.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target.closest?.('input, textarea, [contenteditable="true"]')) return;
    if (event.key.toLowerCase() === 't' && (current() || pending || !unavailable())) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) toggle();
    } else if (event.key === 'Escape' && (current() || pending)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    }
  }, true);
  return {
    cancel,
    isOpen: () => Boolean(fan.active() || pending || current()),
    handlePad(press, confirm, back, axes) {
      if (press(9)) { toggle(); return true; }
      if (fan.active()) {
        if (press(back)) cancel();
        else if (press(confirm)) fan.confirm();
        else if (press(12) || press(14)) fan.step(-1);
        else if (press(13) || press(15)) fan.step(1);
        return true;
      }
      if (!current() && !pending) return false;
      if (press(back)) cancel();
      else if (current()) {
        const focus = current().querySelector('.is-focus');
        if (press(confirm)) focus?.click();
        else {
          const direction = ['Up','Down','Left','Right'].findIndex((_, i) => press(12 + i));
          const [x, y] = axes;
          const stick = Math.max(Math.abs(x), Math.abs(y)) > .58
            ? Math.abs(x) > Math.abs(y) ? (x > 0 ? 3 : 2) : (y > 0 ? 1 : 0) : -1;
          const next = direction >= 0 ? direction : stick !== this.stick ? stick : -1;
          this.stick = stick;
          if (next >= 0) focus?.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Arrow' + ['Up','Down','Left','Right'][next], bubbles: true, cancelable: true,
          }));
        }
      }
      return true;
    },
  };
}
