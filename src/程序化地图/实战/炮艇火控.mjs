import { orderSideFire, releaseSideFire, sideWindow } from '../AC130J侧射.mjs';
import { createSensor } from './光电镜头.mjs';
import { createSight } from './炮艇标绘.mjs';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const isSide = spec => spec?.inputMode?.startsWith('side_');
const HOLD_MS = 180;

export function registerGunship(rt) {
  const { fixedWingBase: base, combatSystem: combat, host, state, escStack } = rt;
  const ia = rt.v.interaction;
  const abort = new AbortController();
  const listen = (el, type, fn, capture = false) => el.addEventListener(type, fn, { capture, signal:abort.signal });
  let sensor, sight, eo = null, selected = null, press = null, pan = null, hover = null, padPoint = null;
  let weaponIndex = 0, pipMode = 0, padTrigger = false, padLock = true, lastPad = [];
  function active() {
    const st = base.getUnitState(combat.selectedUnitId);
    if (!st?.side || st.crashed || st.evacuated || st.unit.alive === false || ['rtb','crashing'].includes(st.flightState)) return null;
    return st;
  }
  function ensure() {
    sensor ||= createSensor(rt);
    sight ||= createSight(host, sensor, act);
  }
  function weapon(st) {
    if (eo) return eo.st === st ? st.weapons[weaponIndex] : null;
    const spec = ia.getActiveAirStrikeSpec();
    return isSide(spec) ? st.weapons.find(w => w.id === spec.id) : null;
  }
  function orient() {
    sensor.orient(eo.st, eo.focus, eo.zoom, state.internalWidth / state.internalHeight);
  }
  function release() {
    if (press) releaseSideFire(press.st);
    press = null;
    pan = null;
    padTrigger = false;
    padLock = true;
  }
  function stop() {
    release();
    const st = active();
    if (st) base.triggerCommand(st.unit, 'stopFire');
    rt.fn.syncCombatHud();
  }
  function exit() {
    if (!eo) return;
    release();
    eo.st.side.focus = null;
    eo = null;
    combat.sensorView = null;
    host.classList.remove('is-gunship-view');
    combat.nameplateHost?.removeAttribute('data-gunship-hide');
    sight.root.classList.remove('is-sensor');
    sight.root.hidden = true;
    hover = null;
    // 主循环下一次战术帧更新卡组、指令与雷达，避免在 Esc 事件内重建整块部署栏。
    rt.v.gunshipHudDirty = true;
  }
  function open() {
    const st = active();
    if (!st || state.paused || state.bootCurtainActive || state.deployOpen || state.editorMode) return false;
    if (eo) return true;
    ensure();
    const w = weapon(st);
    weaponIndex = st.side.weaponIndex = w ? st.weapons.indexOf(w) : st.side.weaponIndex ?? 0;
    release();
    ia.exitToPlay();
    rt.fn.dismissHudToast();
    const focus = st.side.queue[0]?.target || st.orbitCenter;
    eo = { st, focus: { ...focus }, zoom: 1.5, mode: 0, x: 0.5, y: 0.5 };
    orient();
    st.side.focus = eo.focus;
    combat.sensorView = { camera: sensor.view, focus: eo.focus, span: 138 / eo.zoom };
    rt.pipCamCtrl.invalidateRead();
    host.classList.add('is-gunship-view');
    combat.nameplateHost?.setAttribute('data-gunship-hide', '');
    sight.root.classList.add('is-sensor');
    sight.root.hidden = false;
    return true;
  }
  function zoom(factor) {
    eo.zoom = clamp(eo.zoom * factor, 0.6, 8);
    orient();
  }
  function act(key) {
    if (!eo || state.paused) return;
    if (key === 'exit') exit();
    else if (key === 'stop') stop();
    else if (key === 'mode') eo.mode = (eo.mode + 1) % 3;
    else if (key === 'center') {
      Object.assign(eo.focus, eo.st.orbitCenter);
      eo.x = eo.y = 0.5;
      orient();
    } else if (/^\d+$/.test(key) && eo.st.weapons[Number(key)]) {
      release();
      weaponIndex = eo.st.side.weaponIndex = Number(key);
    }
  }
  function notify(result) {
    if (!result?.ok) rt.fn.pushHudToast('未下达火力命令', result?.reason || '落点无效', 'var(--ui-state-warn)');
    ia.emitHapticEvent?.({ type:result?.ok ? 'command_commit' : 'command_reject' });
  }
  function start(p, append, source = 'pointer', id = null) {
    const st = active(), w = st && weapon(st);
    if (!w || !p || press || state.paused) return;
    if (source === 'pointer') hover = p;
    if (rt.spatialAudio?.enabled) rt.spatialAudio.unlockByGesture?.();
    rt.airAudio?.preloadFixedWingAudio?.(st.unit.slug);
    if (append || w.inputMode === 'side_point') {
      notify(base.issueStrikeCommand(st.unit, { weaponId:w.id, targetPos:p, queue:append }));
      return;
    }
    press = { st, w, source, id, start:performance.now(), p: { ...p }, held:false };
  }
  function updatePress(p) {
    if (!press) return;
    const { st, w } = press;
    if (st !== active() || weapon(st) !== w || state.paused) { release(); return; }
    if (p) press.p = { ...p };
    if (!press.held && performance.now() - press.start >= HOLD_MS) {
      press.held = true;
      const result = orderSideFire(st, w, press.p, { hold:true });
      notify(result);
      if (!result.ok) release();
    }
    if (st.side.hold && p) st.side.hold.target = { x:p.x, z:p.z };
  }
  function finish(source, id = null) {
    if (!press || press.source !== source || press.id !== id) return;
    const { st, w, p, held } = press;
    if (!held && st === active() && weapon(st) === w && !state.paused) {
      notify(base.issueStrikeCommand(st.unit, { weaponId:w.id, targetPos:p }));
    }
    release();
  }
  function eoPoint() { return sensor.pick(eo.x, eo.y); }
  function setPointer(e) {
    const r = host.getBoundingClientRect();
    eo.x = clamp((e.clientX-r.left)/r.width, 0, 1);
    eo.y = clamp((e.clientY-r.top)/r.height, 0, 1);
  }
  function consume(e) { e.stopImmediatePropagation(); e.preventDefault(); }
  function keydown(e) {
    if (state.paused || e.ctrlKey || e.altKey || e.metaKey || e.target?.closest?.('input,textarea,[contenteditable=true]')) return;
    if (e.code === 'KeyO' && e.repeat) return consume(e);
    if (!eo && e.code === 'KeyO' && active()) {
      if (!e.repeat && open()) consume(e);
      return;
    }
    if (!eo || ['Escape','KeyC','KeyT','F8','ShiftLeft','ShiftRight'].includes(e.code)) return;
    consume(e);
    if (e.repeat) return;
    const digit = /^Digit([1-9])$/.exec(e.code);
    const key = digit ? String(Number(digit[1]) - 1) : {KeyX:'stop', KeyN:'mode', KeyR:'center', KeyO:'exit'}[e.code];
    if (key) act(key);
    if (e.code === 'Equal' || e.code === 'Minus') zoom(e.code === 'Equal' ? 1.25 : 0.8);
  }
  listen(window, 'keydown', keydown, true);
  listen(window, 'blur', release);
  listen(document, 'visibilitychange', release);
  listen(window, 'pointercancel', release, true);
  listen(host, 'pointerleave', () => { release(); hover = null; });
  listen(window, 'pointerup', e => {
    if (e.button === 0) {
      if (press && e.target.closest?.('button, .gs-instruments, #hud-grid')) release();
      else finish('pointer', e.pointerId);
    }
    if (e.button === 2) pan = null;
    if (eo && e.target === sight.root) consume(e);
  }, true);
  listen(host, 'pointerdown', e => {
    if (!eo || state.paused || !sight.root.contains(e.target)) return;
    ia.inputModeCtrl.setDetectedMode('kbm');
    if (e.target.closest('.gs-instruments')) { e.stopPropagation(); return; }
    consume(e);
    setPointer(e);
    if (e.button === 0) start(eoPoint(), e.shiftKey, 'pointer', e.pointerId);
    if (e.button === 2) pan = eoPoint();
  }, true);
  listen(host, 'pointermove', e => {
    if (press?.source === 'pointer' && !eo && e.target.closest('button, #hud-grid')) release();
    if (!eo || state.paused || !sight.root.contains(e.target)) return;
    if (ia.inputModeCtrl.getState().mode === 'gamepad' && (e.movementX || e.movementY)) {
      ia.inputModeCtrl.setDetectedMode('kbm');
      if (press?.source === 'pad') release();
    }
    if (e.target.closest('.gs-instruments')) { if (press) release(); return; }
    consume(e);
    setPointer(e);
    const p = eoPoint();
    if (p && pan) {
      eo.focus.x = clamp(eo.focus.x + pan.x - p.x, -4499, 4499);
      eo.focus.z = clamp(eo.focus.z + pan.z - p.z, -4499, 4499);
      orient();
    } else updatePress(p);
  }, true);
  listen(host, 'contextmenu', e => { if (eo) consume(e); }, true);
  listen(host, 'wheel', e => {
    if (!eo || state.paused) return;
    consume(e);
    zoom(e.deltaY < 0 ? 1.25 : 0.8);
  }, true);
  const esc = escStack.register('gunship-view', () => Boolean(eo && !state.paused), exit);

  // 在现有手柄仲裁之后读取物理扳机。进入镜头时必须先松开命令层的 R2。
  function gamepad(pad, dt, confirm, cancel) {
    if (!pad) {
      if (press?.source === 'pad') release();
      if (lastPad.length) lastPad = [];
      padPoint = null;
      padLock = true;
      return false;
    }
    if (!eo || state.paused) return false;
    const buttons = Array.from(pad.buttons, b => b.pressed || b.value > 0.55);
    const previous = lastPad;
    const edge = i => buttons[i] && !previous[i];
    lastPad = buttons;
    const axis = i => Math.abs(pad.axes[i] || 0) > 0.16 ? pad.axes[i] : 0;
    eo.x = clamp(eo.x + axis(0)*dt*0.65, 0, 1);
    eo.y = clamp(eo.y + axis(1)*dt*0.9, 0, 1);
    if (axis(3)) zoom(Math.exp(-axis(3)*dt*1.8));
    if (edge(9)) rt.fn.setPaused(true);
    else if (edge(cancel)) exit();
    else if (edge(4) || edge(5)) {
      const n = eo.st.weapons.length;
      act(String((weaponIndex + (edge(5) ? 1 : -1) + n) % n));
    }
    else if (edge(3)) act('mode');
    else if (edge(2)) act('stop');
    else padFire(eoPoint(), buttons[7], buttons[6], edge(confirm));
    return true;
  }
  function padFire(p, down, append, confirm) {
    padPoint = p;
    if (!down) padLock = false;
    if (confirm && !down) { start(p, append, 'pad'); finish('pad'); }
    if (down && !padTrigger && !padLock) start(p, append, 'pad');
    if (!down && padTrigger) finish('pad');
    padTrigger = down;
    if (down && press?.source === 'pad') updatePress(p);
  }

  function prepare() {
    const st = active();
    if (st !== selected) {
      release();
      if (selected) {
        releaseSideFire(selected);
        if (isSide(ia.getActiveAirStrikeSpec())) ia.exitToPlay();
      }
      if (eo && st !== eo.st) exit();
      selected = st;
      if (st) {
        rt.airAudio?.preloadFixedWingAudio?.(st.unit.slug);
        ensure();
        sensor.prepareThermal();
        sensor.prepareAirframe(st.unit.node);
      }
      pipMode = 0; hover = padPoint = null;
      rt.fn.syncPipModeUi?.();
    }
    if (!st || state.paused || state.bootCurtainActive || document.hidden) {
      release();
      if (sight && !eo && !sight.root.hidden) sight.root.hidden = true;
      return;
    }
    // 射线读取上一帧玩家看到的镜头，仿真推进后再更新下一帧视轴。
    if (eo) combat.sensorView.span = 138 / eo.zoom;
    const w = weapon(st);
    if (press?.source === 'pad' && ia.inputModeCtrl.getState().mode !== 'gamepad') release();
    const p = eo ? eoPoint() : ia.inputModeCtrl.getState().mode === 'gamepad' ? padPoint : hover;
    if (press && (!w || press.w !== w || !p)) release();
    if (w) {
      st.side.cursor = p || null;
      updatePress(p);
    } else st.side.cursor = null;
  }
  function draw() {
    const st = active();
    if (!st || state.paused || state.hudHidden && !eo) {
      if (sight && !sight.root.hidden) sight.root.hidden = true;
      return;
    }
    const c = st.side;
    const w = weapon(st) || c.queue[0]?.weapon;
    if (!w && !c.transfers.length) { if (sight && !sight.root.hidden) sight.root.hidden = true; return; }
    ensure();
    sight.draw(st, w || st.weapons[0], c.cursor || c.hold?.target || c.queue[0]?.target || st.orbitCenter, eo);
  }
  function snapshot() {
    const st = active();
    if (!st) return null;
    const c = st.side, w = weapon(st) || c.queue[0]?.weapon || st.weapons[c.weaponIndex ?? 0];
    const p = c.cursor || c.queue[0]?.target || st.orbitCenter;
    return { id:st.unit.id, slug:st.spec.slug, view:Boolean(eo), mode:eo?.mode, zoom:eo?.zoom, focus:eo && {...eo.focus},
      orientation:eo && { bearing:sensor.bearing(), upY:sensor.view.matrixWorld.elements[5],
        rightY:sensor.view.matrixWorld.elements[1] },
      weapon:w.id, status:sideWindow(st,w,p).label, held:Boolean(c.hold), queue:c.queue.length,
      transfers:c.transfers.length, shots:c.shots, lastShot:c.lastShot && {...c.lastShot},
      aim:{...c.aim}, cursor:c.cursor && {...c.cursor}, orbit:{...st.orbitCenter}, radius:st.orbitRadius,
      flight:st.flightState, bank:st.rollDeg, pip:pipMode, fuel:st.fuelPct, orbitAltitude:st.orbitAltitude,
      gunship:st.unit.rig?.gunshipRig?.snapshot(), impact:c.impact && {...c.impact},
      weapons:base.getWeaponsTelemetry(st.unit) };
  }
  rt.gunship = {
    prepare, draw, start, release, open, stop, snapshot, gamepad, padFire,
    hover(p) { hover = p; if (press?.source === 'pointer') updatePress(p); },
    get viewing() { return Boolean(eo); },
    get selected() { return Boolean(selected); },
    get pipLabel() { return active() ? ['跟拍','光电','弹着'][pipMode] : null; },
    cyclePip() {
      if (!active()) return false;
      rt.pipCamCtrl.invalidateRead();
      pipMode = (pipMode + 1) % 3;
      rt.fn.syncPipModeUi();
      return true;
    },
    renderPip(now, force) {
      if (eo) return true;
      const st = active();
      if (!st || !pipMode) return false;
      ensure();
      return sensor.pip(st, pipMode, now, force);
    },
    render() {
      if (!eo) return false;
      if (active() !== eo.st) { exit(); return false; }
      orient();
      sensor.render(eo.st, eo.mode);
      return true;
    },
    dispose() {
      release(); exit(); abort.abort(); esc?.();
      sensor?.dispose(); sight?.dispose();
    },
  };
}
