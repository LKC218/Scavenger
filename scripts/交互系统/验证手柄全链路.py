"""Chrome / Edge 双浏览器虚拟手柄与 Mock WebHID 全链路自动化验证（支持 wave1 / wave2 / wave3 / all）。"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BASE_URL = "http://127.0.0.1:8800"
DEFAULT_OUT_ROOT = ROOT / "local-data" / "PS5手柄验证-V001-225326b8" / "e2e"

MOCK_WEBHID_AND_GAMEPAD_INIT_JS = r"""
(() => {
  // 1. 虚拟标准手柄控制器（可通过 window.__MOCK_GP__ 实时驱动摇杆与按键）
  const makeButtons = () => Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
  const gpState = {
    connected: false,
    id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
    index: 0,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: makeButtons(),
    timestamp: performance.now(),
    extraSteamClone: false,
    rumbleCalls: [],
  };

  const makePadObj = () => ({
    id: gpState.id,
    index: 0,
    connected: true,
    timestamp: gpState.timestamp,
    mapping: 'standard',
    axes: [...gpState.axes],
    buttons: gpState.buttons.map(b => ({ pressed: b.pressed, touched: b.touched, value: b.value })),
    vibrationActuator: {
      type: 'dual-rumble',
      playEffect: async (type, params) => {
        gpState.rumbleCalls.push({ type, params, ts: performance.now() });
        return 'complete';
      },
    },
  });

  const makeSteamCloneObj = () => ({
    id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD Vendor: 045e Product: 028e)',
    index: 1,
    connected: true,
    timestamp: gpState.timestamp,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: makeButtons(),
  });

  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => {
      if (!gpState.connected) return [null, null, null, null];
      return gpState.extraSteamClone
        ? [makePadObj(), makeSteamCloneObj(), null, null]
        : [makePadObj(), null, null, null];
    },
  });

  window.__MOCK_GP__ = {
    connect(style = 'ps5', extraSteamClone = false) {
      gpState.connected = true;
      gpState.extraSteamClone = Boolean(extraSteamClone);
      gpState.id = style === 'xbox'
        ? 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)'
        : 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)';
      gpState.timestamp = performance.now();
    },
    disconnect() {
      gpState.connected = false;
      gpState.extraSteamClone = false;
      gpState.axes = [0, 0, 0, 0];
      gpState.buttons = makeButtons();
    },
    setAxis(idx, val) {
      gpState.axes[idx] = val;
      gpState.timestamp = performance.now();
    },
    setButton(idx, pressed, value = undefined) {
      const v = value !== undefined ? value : (pressed ? 1 : 0);
      gpState.buttons[idx] = { pressed: Boolean(pressed), touched: Boolean(pressed || v > 0.05), value: v };
      gpState.timestamp = performance.now();
    },
    resetInputs() {
      gpState.axes = [0, 0, 0, 0];
      gpState.buttons = makeButtons();
      gpState.timestamp = performance.now();
    },
    getRumbleCalls() {
      return [...gpState.rumbleCalls];
    },
    clearRumbleCalls() {
      gpState.rumbleCalls.length = 0;
    },
  };

  // 2. Mock WebHID DualSense 设备（可通过 window.__MOCK_HID__ 切换 USB/BT、拦截报文与注入触控板/陀螺仪输入）
  const hidLog = {
    enabled: false,
    transport: 'usb',
    authorized: false,
    opened: false,
    featureReports: [],
    sentReports: [],
    listeners: new Set(),
    globalListeners: new Map(),
  };

  const mockDevice = {
    vendorId: 0x054c,
    productId: 0x0ce6,
    productName: 'DualSense Wireless Controller (Mock WebHID)',
    get opened() { return hidLog.opened; },
    get _mockTransport() { return hidLog.transport; },
    get collections() {
      if (hidLog.transport === 'bluetooth') {
        return [{ outputReports: [{ reportId: 0x31 }], inputReports: [{ reportId: 0x31 }] }];
      }
      return [{ outputReports: [{ reportId: 0x02 }], inputReports: [{ reportId: 0x01 }] }];
    },
    async open() { hidLog.opened = true; },
    async close() { hidLog.opened = false; },
    async receiveFeatureReport(reportId) {
      hidLog.featureReports.push(reportId);
      return new DataView(new ArrayBuffer(41));
    },
    async sendReport(reportId, data) {
      const bytes = Array.from(new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength || data.length));
      hidLog.sentReports.push({ reportId, length: bytes.length, bytes, ts: performance.now() });
    },
    addEventListener(type, fn) {
      if (type === 'inputreport') hidLog.listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'inputreport') hidLog.listeners.delete(fn);
    },
  };

  const mockHid = {
    async requestDevice() {
      if (!hidLog.enabled) return [];
      hidLog.authorized = true;
      return [mockDevice];
    },
    async getDevices() {
      return (hidLog.enabled && hidLog.authorized) ? [mockDevice] : [];
    },
    addEventListener(type, fn) {
      if (!hidLog.globalListeners.has(type)) hidLog.globalListeners.set(type, new Set());
      hidLog.globalListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      hidLog.globalListeners.get(type)?.delete(fn);
    },
  };

  Object.defineProperty(navigator, 'hid', {
    configurable: true,
    value: mockHid,
  });

  window.__MOCK_HID__ = {
    enable(transport = 'usb', preAuthorized = false) {
      hidLog.enabled = true;
      hidLog.transport = transport;
      hidLog.authorized = Boolean(preAuthorized);
      hidLog.sentReports.length = 0;
      hidLog.featureReports.length = 0;
    },
    disable() {
      hidLog.enabled = false;
      hidLog.authorized = false;
      hidLog.opened = false;
    },
    getSentReports() {
      return hidLog.sentReports.map(r => ({ reportId: r.reportId, length: r.length, bytes: r.bytes }));
    },
    clearSentReports() {
      hidLog.sentReports.length = 0;
    },
    getFeatureReports() {
      return [...hidLog.featureReports];
    },
    emitInput({ touches = [], touchClick = false, gyro = [0, 0, 0], batteryPct = 85, charging = false } = {}) {
      const isBt = hidLog.transport === 'bluetooth';
      const base = isBt ? 1 : 0;
      const raw = new Uint8Array(isBt ? 77 : 63);
      const dv = new DataView(raw.buffer);
      raw[base + 0] = 128;
      raw[base + 1] = 128;
      raw[base + 2] = 128;
      raw[base + 3] = 128;
      if (touchClick) raw[base + 9] |= 0x02;
      dv.setInt16(base + 15, gyro[0] || 0, true);
      dv.setInt16(base + 17, gyro[1] || 0, true);
      dv.setInt16(base + 19, gyro[2] || 0, true);
      for (let i = 0; i < 2; i += 1) {
        const tp = touches[i];
        const off = base + 32 + i * 4;
        if (tp && tp.active) {
          const x = Math.max(0, Math.min(1919, Math.round(tp.x)));
          const y = Math.max(0, Math.min(942, Math.round(tp.y)));
          raw[off] = (tp.id ?? i) & 0x7f;
          raw[off + 1] = x & 0xff;
          raw[off + 2] = ((x >> 8) & 0x0f) | ((y & 0x0f) << 4);
          raw[off + 3] = (y >> 4) & 0xff;
        } else {
          raw[off] = 0x80; // inactive
        }
      }
      const lvl = Math.max(0, Math.min(9, Math.floor(batteryPct / 10)));
      raw[base + 52] = (charging ? 0x10 : 0x00) | lvl;
      const evt = { device: mockDevice, reportId: isBt ? 0x31 : 0x01, data: dv };
      for (const fn of hidLog.listeners) fn(evt);
    },
  };
})();
"""


def verify_wave1(page, base_url: str, out_dir: Path, record) -> None:
    # 1. 验证 /ui-spec Section 8.6（SCAV-18：双套键标、语义/物理双轨、5类原语680p无裁切、共享焦点导航）
    page.goto(f"{base_url}/ui-spec", wait_until="domcontentloaded", timeout=30000)
    page.wait_for_function("window.uiSpec?.ready === true && window.uiSpec.getV22ComponentsReady() === true", timeout=15000)
    page.locator("#v22-gamepad-spec-card").scroll_into_view_if_needed()
    page.wait_for_timeout(120)

    # 切 PS5
    page.locator('#v22-gp-mode-seg button[data-gp-mode="ps5"]').click()
    page.wait_for_timeout(80)
    ps5_m = page.evaluate("window.uiSpec.getGamepadSpecMetrics()")
    page.screenshot(path=str(out_dir / "scav18-uispec-ps5.png"))

    # 开启日亚 ×/○ 互换：confirm 必须从 face_south 变为 face_east，而物理 r2_north 永不翻转
    page.locator("#v22-gp-swap-toggle").click()
    page.wait_for_timeout(80)
    ps5_swap_m = page.evaluate("window.uiSpec.getGamepadSpecMetrics()")
    page.locator("#v22-gp-swap-toggle").click()
    page.wait_for_timeout(60)

    # 切 Xbox
    page.locator('#v22-gp-mode-seg button[data-gp-mode="xbox"]').click()
    page.wait_for_timeout(80)
    xbox_m = page.evaluate("window.uiSpec.getGamepadSpecMetrics()")
    page.screenshot(path=str(out_dir / "scav18-uispec-xbox.png"))

    # 切回 KBM 并验证焦点导航器：移动、滑块步进与 .ui-select 展开/选择
    page.locator('#v22-gp-mode-seg button[data-gp-mode="kbm"]').click()
    page.wait_for_timeout(60)
    focus_res = page.evaluate(
        """() => {
            const nav = window.uiSpec.getFocusNavigator();
            nav.focusElement(document.getElementById('v22-fn-a'));
            const f1 = nav.getFocused()?.id;
            nav.move('right');
            const f2 = nav.getFocused()?.id;
            const rangeEl = document.getElementById('v22-fn-range');
            nav.focusElement(rangeEl);
            const rBefore = Number(rangeEl.value);
            nav.move('right');
            const rAfter = Number(rangeEl.value);
            const selTrig = document.querySelector('#v22-fn-select .ui-select-trigger');
            nav.focusElement(selTrig);
            nav.confirm();
            const selOpened = document.getElementById('v22-fn-select').classList.contains('is-open');
            nav.move('down');
            nav.confirm();
            const selVal = document.getElementById('v22-fn-select').value;
            const selClosed = !document.getElementById('v22-fn-select').classList.contains('is-open');
            return { f1, f2, rBefore, rAfter, selOpened, selVal, selClosed };
        }"""
    )

    ok_s18 = (
        ps5_m["inputMode"] == "gamepad"
        and ps5_m["gamepadStyle"] == "ps5"
        and ps5_m["confirmGlyph"] == "face_south"
        and ps5_m["r2nGlyph"] == "r2_north"
        and ps5_m["wheelCapClipped"] is False
        and ps5_m["compactBoxTransform"] == "none"
        and ps5_m["prefsKeysOk"] is True
        and ps5_m["glyphCount"] >= 20
        and ps5_swap_m["confirmGlyph"] == "face_east"
        and ps5_swap_m["r2nGlyph"] == "r2_north"
        and xbox_m["gamepadStyle"] == "xbox"
        and xbox_m["wheelCapClipped"] is False
        and focus_res["f1"] == "v22-fn-a"
        and focus_res["f2"] == "v22-fn-b"
        and focus_res["rAfter"] > focus_res["rBefore"]
        and focus_res["selOpened"] is True
        and focus_res["selVal"] == "ps5"
        and focus_res["selClosed"] is True
    )
    record("SCAV-18: /ui-spec 双套矢量键标、双轨互换隔离、680p无裁切与二维焦点导航", ok_s18, {
        "ps5": ps5_m, "ps5_swap": ps5_swap_m, "xbox": xbox_m, "focus": focus_res,
    })

    # 2. 验证 /dev/dualsense-lab（SCAV-19：无硬件降级 + Mock WebHID USB/BT 报文、扳机/灯条/5白灯/触控板/陀螺仪）
    page.goto(f"{base_url}/dev/dualsense-lab", wait_until="domcontentloaded", timeout=30000)
    page.wait_for_function("window.__DS_LAB__?.ready === true", timeout=15000)
    offline_hex_usb = page.evaluate("window.__DS_LAB__.getInspectorHex()")
    page.locator('#ds-preview-proto-seg button[data-proto="bluetooth"]').click()
    page.wait_for_timeout(40)
    offline_hex_bt = page.evaluate("window.__DS_LAB__.getInspectorHex()")
    page.screenshot(path=str(out_dir / "scav19-lab-offline.png"), full_page=True)

    # 开启 Mock WebHID 蓝牙连接并实测 4 类扳机 + 6 号槽白灯 + 触控板/陀螺仪输入
    page.evaluate("window.__MOCK_HID__.enable('bluetooth', false)")
    page.locator("#btn-ds-connect").click()
    page.wait_for_timeout(100)
    for preset in ("cannon", "rocket", "missile", "bomb", "hard_lock"):
        page.locator(f'#ds-r2-presets button[data-r2="{preset}"]').click()
        page.wait_for_timeout(40)
    page.locator('#ds-lightbar-presets button[data-color-key="plane"]').click()
    page.locator('#ds-led-group-seg button[data-group="6"]').click()
    page.evaluate("window.__DS_LAB__.driver.flushNow()")
    page.wait_for_timeout(60)
    page.evaluate(
        """() => {
            window.__MOCK_HID__.emitInput({
                touches: [{ active: true, id: 1, x: 960, y: 471 }, { active: true, id: 2, x: 1440, y: 520 }],
                gyro: [320, -640, 128],
                batteryPct: 80,
                charging: true,
            });
        }"""
    )
    page.wait_for_timeout(80)
    lab_live = page.evaluate(
        """() => {
            const st = window.__DS_LAB__.getState();
            const reps = window.__MOCK_HID__.getSentReports();
            const feats = window.__MOCK_HID__.getFeatureReports();
            const lastRep = reps[reps.length - 1] || null;
            return {
                tier: st.tier,
                transport: st.transport,
                feature05Unlocked: st.feature05Unlocked,
                feats,
                txCount: reps.length,
                lastReportId: lastRep?.reportId,
                lastLength: lastRep?.length,
                lastR2Mode: lastRep?.bytes?.[1 + 10],
                lastPlayerLeds: lastRep?.bytes?.[1 + 43],
                lastRgb: lastRep ? [lastRep.bytes[1 + 44], lastRep.bytes[1 + 45], lastRep.bytes[1 + 46]] : null,
                touchText: document.getElementById('ds-touch-coords')?.textContent || '',
                gyroText: document.getElementById('ds-gyro-readout')?.textContent || '',
                batteryText: document.getElementById('ds-kpi-battery')?.textContent || '',
            };
        }"""
    )
    page.screenshot(path=str(out_dir / "scav19-lab-mock-bt-live.png"), full_page=True)

    # 清零验证
    page.locator("#btn-ds-clear").click()
    page.wait_for_timeout(80)
    cleared_mode = page.evaluate(
        """() => {
            const reps = window.__MOCK_HID__.getSentReports();
            const lastRep = reps[reps.length - 1];
            return lastRep?.bytes?.[1 + 10];
        }"""
    )

    ok_s19 = (
        "0x02 · 47B" in offline_hex_usb
        and "0x31 · 77B · CRC32校验=OK" in offline_hex_bt
        and lab_live["tier"] == "tier2_bt"
        and lab_live["feats"] == [0x05]
        and lab_live["lastReportId"] == 0x31
        and lab_live["lastLength"] == 77
        and lab_live["lastR2Mode"] == 0x01  # hard_lock
        and lab_live["lastPlayerLeds"] == (0x20 | 0x11)  # 6号槽首尾双灯 1+5
        and lab_live["lastRgb"] == [177, 151, 252]  # --ui-ch-plane #b197fc
        and "T0(960,471)" in lab_live["touchText"]
        and "320 / -640 / 128" in lab_live["gyroText"]
        and "85%" in lab_live["batteryText"]
        and cleared_mode == 0x05
    )
    record("SCAV-19: /dev/dualsense-lab 离线降级与 Mock WebHID 蓝牙0x31全报文闭环", ok_s19, {
        "offline_usb": offline_hex_usb[:60],
        "offline_bt": offline_hex_bt[:60],
        "live": lab_live,
        "cleared_mode": cleared_mode,
    })


def verify_wave2(page, base_url: str, out_dir: Path, record) -> None:
    # 1. 验证 SCAV-21：/settings 五态诊断与 6 项冻结手柄偏好持久化
    page.goto(f"{base_url}/settings", wait_until="domcontentloaded", timeout=30000)
    page.wait_for_function("window.__SCV_APP__?.ready === true && window.__SCV_APP__.getView() === '/settings'", timeout=15000)
    page.locator('#set-cat-nav button[data-cat="gamepad"]').click()
    page.wait_for_timeout(120)

    # 状态 1: none
    st_none = page.evaluate("window.__SCV_APP__.refreshGamepadDiagnostics().state")
    # 状态 2: tier1_pending_hid
    page.evaluate("window.__MOCK_GP__.connect('ps5', false)")
    st_t1 = page.evaluate("window.__SCV_APP__.refreshGamepadDiagnostics().state")
    # 状态 3: steam_conflict（Sony + 虚拟 XInput 并发）
    page.evaluate("window.__MOCK_GP__.connect('ps5', true)")
    st_steam = page.evaluate("window.__SCV_APP__.refreshGamepadDiagnostics().state")
    steam_guide_visible = page.locator("#set-ds-steam-guide").is_visible()
    page.screenshot(path=str(out_dir / "scav21-settings-steam-conflict.png"), full_page=True)

    # 状态 4: tier2_bt（Mock WebHID 蓝牙授权 + 电量解析）
    page.evaluate("window.__MOCK_GP__.connect('ps5', false); window.__MOCK_HID__.enable('bluetooth', false)")
    page.locator("#set-ds-auth").click()
    page.wait_for_timeout(120)
    page.evaluate("window.__MOCK_HID__.emitInput({ batteryPct: 80, charging: true })")
    page.wait_for_timeout(80)
    st_bt = page.evaluate("window.__SCV_APP__.refreshGamepadDiagnostics()")
    page.screenshot(path=str(out_dir / "scav21-settings-tier2-bt.png"), full_page=True)

    # 5 项已开放偏好修改 + 刷新持久化验证 + 未开放扬声器禁用态 + 零原生 <select>
    page.locator("#set-input-prompt-select .ui-select-trigger").click()
    page.locator('#set-input-prompt-select .ui-select-option[data-val="ps5"]').click()
    page.locator("#set-ps-swap-toggle").click()
    page.locator("#set-ds-gyro-toggle").click()
    page.locator("#set-exp-fold summary").click()
    spk_disabled_before = page.locator("#set-ds-speaker-toggle").is_disabled()
    page.evaluate(
        """() => {
            const setRange = (id, val) => {
                const el = document.getElementById(id);
                el.value = String(val);
                el.dispatchEvent(new Event('input', { bubbles: true }));
            };
            setRange('set-ds-trigger-range', 65);
            setRange('set-ds-haptic-range', 55);
        }"""
    )
    page.wait_for_timeout(80)
    page.reload(wait_until="domcontentloaded", timeout=30000)
    page.wait_for_function("window.__SCV_APP__?.ready === true", timeout=15000)
    persisted = page.evaluate(
        """() => ({
            prefs: window.__SCV_APP__.getPrefs(),
            rawSelectCount: document.querySelectorAll('select').length,
            swapChecked: document.getElementById('set-ps-swap-toggle')?.getAttribute('aria-checked'),
            gyroChecked: document.getElementById('set-ds-gyro-toggle')?.getAttribute('aria-checked'),
            spkChecked: document.getElementById('set-ds-speaker-toggle')?.getAttribute('aria-checked'),
            spkDisabled: document.getElementById('set-ds-speaker-toggle')?.disabled === true,
            trigTxt: document.getElementById('set-ds-trigger-txt')?.textContent,
            hapTxt: document.getElementById('set-ds-haptic-txt')?.textContent,
        })"""
    )
    # 恢复默认设置，避免污染后续 /play 键位默认检查
    page.locator("#set-reset-prefs").click()
    page.wait_for_timeout(80)
    reset_prefs = page.evaluate("window.__SCV_APP__.getPrefs()")
    page.evaluate("window.__MOCK_HID__.disable(); window.__MOCK_GP__.disconnect()")

    ok_s21 = (
        st_none == "none"
        and st_t1 == "tier1_pending_hid"
        and st_steam == "steam_conflict"
        and steam_guide_visible is True
        and st_bt["state"] == "tier2_bt"
        and st_bt["driverState"]["feature05Unlocked"] is True
        and persisted["rawSelectCount"] == 0
        and persisted["prefs"]["inputPromptMode"] == "ps5"
        and persisted["prefs"]["psConfirmSwap"] is True
        and abs(persisted["prefs"]["dualsenseTriggerIntensity"] - 0.65) < 0.02
        and abs(persisted["prefs"]["dualsenseHapticIntensity"] - 0.55) < 0.02
        and persisted["prefs"]["dualsenseGyroEnabled"] is False
        and spk_disabled_before is True
        and persisted["spkDisabled"] is True
        and persisted["spkChecked"] == "false"
        and persisted["swapChecked"] == "true"
        and persisted["gyroChecked"] == "false"
        and persisted["trigTxt"] == "65%"
        and persisted["hapTxt"] == "55%"
        and reset_prefs["inputPromptMode"] == "auto"
        and reset_prefs["psConfirmSwap"] is False
        and reset_prefs["dualsenseGyroEnabled"] is True
    )
    record("SCAV-21: /settings 五态诊断切换、Steam冲突指引与偏好持久化（含未开放扬声器禁用态）", ok_s21, {
        "states": [st_none, st_t1, st_steam, st_bt["state"]],
        "steam_guide_visible": steam_guide_visible,
        "persisted": persisted,
    })

    # 2. 验证 SCAV-20：/play 16:9 与 21:9 Tier 1 通用手柄完整操作闭环
    page.goto(f"{base_url}/play?aspect=16:9", wait_until="domcontentloaded", timeout=60000)
    page.wait_for_function("window.__SCV_MAP__?.isCoreReady?.() === true && Boolean(window.__SCV_INTERACTION__)", timeout=45000)
    page.wait_for_timeout(350)

    # 2.1 键鼠默认态：准星隐藏，零报错
    init_st = page.evaluate("window.__SCV_INTERACTION__.getState()")
    # 2.2 接入虚拟 PS5 手柄并推 LS 平移 -> 切至 gamepad 模式、准星可见、相机平移
    cam_before = init_st["view"]["focus"]
    page.evaluate("window.__MOCK_GP__.connect('ps5', false); window.__MOCK_GP__.setAxis(0, 0.85)")
    page.wait_for_timeout(240)
    page.evaluate("window.__MOCK_GP__.setAxis(0, 0)")
    page.wait_for_timeout(120)
    after_pan = page.evaluate("window.__SCV_INTERACTION__.getState()")
    pan_moved = abs(after_pan["view"]["focus"]["x"] - cam_before["x"]) > 1.5

    # 2.3 鼠标大幅移动 (>12px) 回切 kbm 隐藏准星；再按一下方向键回切 gamepad
    page.mouse.move(320, 320)
    page.wait_for_timeout(50)
    page.mouse.move(390, 340)
    page.wait_for_timeout(120)
    kbm_back = page.evaluate("window.__SCV_INTERACTION__.getState()")
    page.evaluate("window.__MOCK_GP__.setAxis(0, -0.5)")
    page.wait_for_timeout(120)
    page.evaluate("window.__MOCK_GP__.setAxis(0, 0)")
    page.wait_for_timeout(80)
    gp_again = page.evaluate("window.__SCV_INTERACTION__.getState()")

    # 2.4 D-pad Down 原地 3 档缩放（135 -> 460 -> 115）
    page.evaluate("window.__MOCK_GP__.setButton(13, true)")
    page.wait_for_timeout(90)
    page.evaluate("window.__MOCK_GP__.setButton(13, false)")
    page.wait_for_timeout(180)
    span_mid = page.evaluate("window.__SCV_INTERACTION__.getState().view.target.span")
    page.evaluate("window.__MOCK_GP__.setButton(12, true)")
    page.wait_for_timeout(90)
    page.evaluate("window.__MOCK_GP__.setButton(12, false)")
    page.wait_for_timeout(180)
    span_near = page.evaluate("window.__SCV_INTERACTION__.getState().view.target.span")

    # 2.5 长按确认键 × (button 0) 420ms -> 金色声呐圈激活
    page.evaluate("window.__MOCK_GP__.setButton(0, true)")
    page.wait_for_timeout(420)
    sonar_live = page.evaluate("window.__SCV_INTERACTION__.getState()")
    page.evaluate("window.__MOCK_GP__.setButton(0, false)")
    page.wait_for_timeout(120)

    # 2.6 切选 A-10C 并按住 R2 点亮物理 2×2 指令层，按 R2+△ 进 GAU-8 扫射瞄准态并验证 R2 重装锁
    page.evaluate(
        """() => {
            const units = window.__SCV_INTERACTION__.adapter.getUnits();
            const a10 = units.find(u => u.role === 'fixed_wing');
            if (a10) window.__SCV_INTERACTION__.setSelection([a10.id]);
        }"""
    )
    page.wait_for_timeout(100)
    page.evaluate("window.__MOCK_GP__.setButton(7, true, 0.92)")
    page.wait_for_timeout(140)
    r2_layer_info = page.evaluate(
        """() => ({
            r2Held: window.__SCV_INTERACTION__.getState().gamepad.r2LayerHeld,
            shellActive: document.getElementById('hud-cmd-paged')?.classList.contains('is-r2-layer-active'),
            glyphCount: document.querySelectorAll('#hud-cmd-grid .ui-gp-glyph').length,
        })"""
    )
    page.screenshot(path=str(out_dir / "scav20-play-16x9-gamepad.png"))

    # 按物理 △ (btn 3) 进入 GAU-8 扫射瞄准态，同时 R2 仍压住 -> 必须触发 R2 重装锁
    page.evaluate("window.__MOCK_GP__.setButton(3, true)")
    page.wait_for_timeout(100)
    page.evaluate("window.__MOCK_GP__.setButton(3, false)")
    page.wait_for_timeout(100)
    lock_check_held = page.evaluate(
        """() => ({
            mode: window.__SCV_INTERACTION__.getState().mode,
            locked: window.__SCV_INTERACTION__.getState().gamepad.r2ReloadLocked,
            tele: window.__SCV_INTERACTION__.getTelemetrySnapshot(),
        })"""
    )
    # 松开 R2 解锁
    page.evaluate("window.__MOCK_GP__.setButton(7, false, 0)")
    page.wait_for_timeout(100)
    lock_check_released = page.evaluate("window.__SCV_INTERACTION__.getState().gamepad.r2ReloadLocked")
    # 再按 ○ 退出瞄准态
    page.evaluate("window.__MOCK_GP__.setButton(1, true)")
    page.wait_for_timeout(90)
    page.evaluate("window.__MOCK_GP__.setButton(1, false)")
    page.wait_for_timeout(100)

    # 2.7 长按 L1+R1 展开 8 槽战术轮盘，松开关闭
    page.evaluate("window.__MOCK_GP__.setButton(4, true); window.__MOCK_GP__.setButton(5, true)")
    page.wait_for_timeout(260)
    wheel_open_state = page.evaluate("window.__SCV_INTERACTION__.getState().wheelOpen")
    page.evaluate("window.__MOCK_GP__.setButton(4, false); window.__MOCK_GP__.setButton(5, false)")
    page.wait_for_timeout(120)

    # 2.8 PLAY 态连续按 ○：清选区，绝不弹暂停菜单
    page.evaluate("window.__MOCK_GP__.setButton(1, true)")
    page.wait_for_timeout(80)
    page.evaluate("window.__MOCK_GP__.setButton(1, false)")
    page.wait_for_timeout(80)
    page.evaluate("window.__MOCK_GP__.setButton(1, true)")
    page.wait_for_timeout(80)
    page.evaluate("window.__MOCK_GP__.setButton(1, false)")
    page.wait_for_timeout(80)
    circle_no_pause = page.evaluate(
        """() => ({
            selectedCount: window.__SCV_INTERACTION__.getState().selectedIds.length,
            pauseHidden: document.getElementById('pause-overlay')?.hidden === true,
        })"""
    )

    # 2.9 Create 打开部署抽屉 + 覆盖层焦点激活；Options 打开/关闭暂停菜单
    page.evaluate("window.__MOCK_GP__.setButton(8, true)")
    page.wait_for_timeout(80)
    page.evaluate("window.__MOCK_GP__.setButton(8, false)")
    page.wait_for_timeout(160)
    deploy_focus_ok = page.evaluate(
        """() => ({
            deployOpen: document.getElementById('deploy-drawer')?.hidden === false,
            focusActive: window.__SCV_INTERACTION__.getState().gamepad.overlayFocusActive,
        })"""
    )
    # ○ 关部署抽屉
    page.evaluate("window.__MOCK_GP__.setButton(1, true)")
    page.wait_for_timeout(80)
    page.evaluate("window.__MOCK_GP__.setButton(1, false)")
    page.wait_for_timeout(120)
    # Options 开关暂停菜单
    page.evaluate("window.__MOCK_GP__.setButton(9, true)")
    page.wait_for_timeout(80)
    page.evaluate("window.__MOCK_GP__.setButton(9, false)")
    page.wait_for_timeout(120)
    pause_opened = page.evaluate("document.getElementById('pause-overlay')?.hidden === false && Boolean(document.getElementById('pause-dualsense-auth'))")
    page.evaluate("window.__MOCK_GP__.setButton(9, true)")
    page.wait_for_timeout(80)
    page.evaluate("window.__MOCK_GP__.setButton(9, false)")
    page.wait_for_timeout(100)

    # 2.10 验证冻结 Wave 2 -> Wave 3 硬件控制契约完整性
    hw_keys_ok = page.evaluate(
        """() => {
            const api = window.__SCV_INTERACTION__.getHardwareControlApi();
            const need = ['focusWorldPoint', 'rollbackLastTouchJump', 'zoomCameraByFactor', 'nudgeAimReticle', 'touchpadDrawBegin', 'touchpadDrawMove', 'touchpadDrawEnd', 'toggleDeployDrawer', 'toggleDetailCard', 'toggleMinimapExpand', 'setWebHidActive', 'getMinimapEngine'];
            return need.every(k => typeof api[k] === 'function') && typeof window.__SCV_INTERACTION__.onHapticEvent === 'function';
        }"""
    )

    # 2.11 21:9 画幅手柄唤醒验证与截图
    page.goto(f"{base_url}/play?aspect=21:9", wait_until="domcontentloaded", timeout=60000)
    page.wait_for_function("window.__SCV_MAP__?.isCoreReady?.() === true && Boolean(window.__SCV_INTERACTION__)", timeout=45000)
    page.evaluate("window.__MOCK_GP__.connect('ps5', false); window.__MOCK_GP__.setAxis(0, 0.4)")
    page.wait_for_timeout(160)
    page.evaluate("window.__MOCK_GP__.setAxis(0, 0)")
    page.wait_for_timeout(120)
    st_21x9 = page.evaluate("window.__SCV_INTERACTION__.getState()")
    page.screenshot(path=str(out_dir / "scav20-play-21x9-gamepad.png"))
    page.evaluate("window.__MOCK_GP__.disconnect()")

    ok_s20 = (
        init_st["overlay"]["gamepadReticleVisible"] is False
        and after_pan["inputMode"] == "gamepad"
        and after_pan["overlay"]["gamepadReticleVisible"] is True
        and pan_moved is True
        and kbm_back["inputMode"] == "kbm"
        and kbm_back["overlay"]["gamepadReticleVisible"] is False
        and gp_again["inputMode"] == "gamepad"
        and abs(span_mid - 460) < 5
        and abs(span_near - 115) < 5
        and sonar_live["overlay"]["sonarActive"] is True
        and r2_layer_info["r2Held"] is True
        and r2_layer_info["shellActive"] is True
        and r2_layer_info["glyphCount"] >= 6
        and lock_check_held["mode"] == "targeting"
        and lock_check_held["locked"] is True
        and lock_check_held["tele"]["targeting"]["active"] is True
        and lock_check_released is False
        and wheel_open_state is True
        and circle_no_pause["selectedCount"] == 0
        and circle_no_pause["pauseHidden"] is True
        and deploy_focus_ok["deployOpen"] is True
        and deploy_focus_ok["focusActive"] is True
        and pause_opened is True
        and hw_keys_ok is True
        and st_21x9["inputMode"] == "gamepad"
        and st_21x9["overlay"]["gamepadReticleVisible"] is True
    )
    record("SCAV-20: /play 16:9+21:9 通用手柄全闭环（声呐/缩放/R2重装锁/轮盘/焦点/○不暂停）", ok_s20, {
        "pan_moved": pan_moved,
        "spans": [span_mid, span_near],
        "r2_layer": r2_layer_info,
        "lock_held": lock_check_held["locked"],
        "lock_released": lock_check_released,
        "wheel_open": wheel_open_state,
        "circle_no_pause": circle_no_pause,
        "deploy_focus": deploy_focus_ok,
        "pause_opened": pause_opened,
        "hw_keys_ok": hw_keys_ok,
    })


def verify_wave3(page, base_url: str, out_dir: Path, record) -> None:
    # 1. 验证 SCAV-22：/play DualSense WebHID 硬件深度联动（动态 4 武器扳机、触控板死区/捏合/按压回滚三区、陀螺仪微调、静默标准震动）
    page.goto(f"{base_url}/play?aspect=16:9", wait_until="domcontentloaded", timeout=60000)
    page.wait_for_function("window.__SCV_MAP__?.isCoreReady?.() === true && Boolean(window.__SCV_DUALSENSE_LINK__)", timeout=45000)
    page.wait_for_timeout(200)

    # 激活 Mock WebHID 蓝牙并连接（与虚拟手柄同时在线，验证 WebHID 接管时静默标准 vibrationActuator）
    page.evaluate(
        """async () => {
            window.__MOCK_GP__.connect('ps5', false);
            window.__MOCK_GP__.clearRumbleCalls();
            window.__MOCK_HID__.enable('bluetooth', false);
            await window.__SCV_DUALSENSE_LINK__.driver.requestConnect();
            window.__SCV_INTERACTION__.inputModeCtrl.setDetectedMode('gamepad', 'ps5');
            window.__SCV_INTERACTION__.emitHapticEvent({ type: 'air_explosion', gain: 0.9 });
            window.__SCV_DUALSENSE_LINK__.syncNow();
            await window.__SCV_DUALSENSE_LINK__.driver.flushNow();
        }"""
    )
    page.wait_for_timeout(120)

    # 切选 A-10C 并遍历测试 4 类武器动态扳机模式字节（cannon 0x06 / rocket 0x21 / missile 0x02 / bomb 0x02）
    weapon_trigger_modes = page.evaluate(
        """async () => {
            const inter = window.__SCV_INTERACTION__;
            const link = window.__SCV_DUALSENSE_LINK__;
            const a10 = inter.adapter.getUnits().find(u => u.role === 'fixed_wing');
            inter.setSelection([a10.id]);
            const results = {};
            const specs = [
                { key: 'cannon', spec: { id: 'w_gun', name: 'GAU-8', kind: 'autocannon', actionCmd: 'strafe', inputMode: 'drag_line', minRangeM: 60, maxRangeM: 9000, ammo: 500, maxAmmo: 500 } },
                { key: 'rocket', spec: { id: 'w_rkt', name: 'Hydra-70', kind: 'rocket', actionCmd: 'rocket', inputMode: 'drag_line', minRangeM: 60, maxRangeM: 9000, ammo: 14, maxAmmo: 14 } },
                { key: 'missile', spec: { id: 'w_agm', name: 'AGM-65E2', kind: 'missile', actionCmd: 'missile', inputMode: 'point_target', minRangeM: 60, maxRangeM: 9000, ammo: 6, maxAmmo: 6 } },
                { key: 'bomb', spec: { id: 'w_gbu', name: 'GBU-31', kind: 'bomb', actionCmd: 'bomb', inputMode: 'multi_point', minRangeM: 60, maxRangeM: 9000, ammo: 4, maxAmmo: 4 } },
                { key: 'lock_empty', spec: { id: 'w_empty', name: 'Empty', kind: 'bomb', actionCmd: 'bomb', inputMode: 'multi_point', minRangeM: 60, maxRangeM: 9000, ammo: 0, maxAmmo: 4 } },
            ];
            for (const item of specs) {
                inter.enterAirStrikeTargeting(item.spec);
                link.syncNow();
                await link.driver.flushNow();
                const reps = window.__MOCK_HID__.getSentReports();
                const last = reps[reps.length - 1];
                results[item.key] = last ? last.bytes[1 + 10] : null;
            }
            // 在瞄准态测试陀螺仪手腕微调（注入 gyro 角速度 -> aimReticleOffsetPx 偏移）
            inter.enterAirStrikeTargeting(specs[2].spec);
            window.__MOCK_HID__.emitInput({ gyro: [520, -640, 0] });
            const aimOff = inter.getState().gamepad.aimReticleOffsetPx;
            inter.exitToPlay();
            return { results, aimOff, webHidActive: inter.getState().gamepad.webHidActive, rumbleCalls: window.__MOCK_GP__.getRumbleCalls().length };
        }"""
    )

    # 触控板 4 项验证：左掌缘死区无跳镜 / 居中滑动跳镜 + 滑动中按压静默 / 双指捏合缩放主3D视距 / 静止右按开详情卡 & 左按开部署抽屉
    touchpad_res = page.evaluate(
        """() => {
            const inter = window.__SCV_INTERACTION__;
            const link = window.__SCV_DUALSENSE_LINK__;
            const span0 = inter.getState().view.target.span;
            const c0 = { ...inter.getState().view.focus };

            // (a) 左掌缘死区 x=160 滑动不应跳镜
            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 1, x: 160, y: 400 }] });
            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 1, x: 220, y: 430 }] });
            window.__MOCK_HID__.emitInput({ touches: [] });
            const jumpsAfterDeadzone = link.getStats().touchJumps;

            // (b) 居中 1:1 区滑动 (>18px) 触发跳镜，随后按压微动必须被静默拦截
            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 2, x: 960, y: 470 }] });
            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 2, x: 1180, y: 520 }] });
            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 2, x: 1185, y: 522 }], touchClick: true });
            window.__MOCK_HID__.emitInput({ touches: [], touchClick: false });
            const stAfterSlide = link.getStats();

            // (c) 双指捏合直接驱动主 3D 视距 span（不受小地图 1000m 下限限制）
            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 3, x: 800, y: 470 }, { active: true, id: 4, x: 1040, y: 470 }] });
            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 3, x: 640, y: 470 }, { active: true, id: 4, x: 1200, y: 470 }] });
            window.__MOCK_HID__.emitInput({ touches: [] });
            const spanAfterPinch = inter.getState().view.target.span;

            // (d) 静止右区按压 (x=1240) -> 展开详情卡；静止左区按压 (x=660) -> 展开部署抽屉
            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 5, x: 1240, y: 470 }] });
            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 5, x: 1240, y: 470 }], touchClick: true });
            window.__MOCK_HID__.emitInput({ touches: [], touchClick: false });
            const detailOpened = document.getElementById('unit-detail-card')?.hidden === false;

            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 6, x: 660, y: 470 }] });
            window.__MOCK_HID__.emitInput({ touches: [{ active: true, id: 6, x: 660, y: 470 }], touchClick: true });
            window.__MOCK_HID__.emitInput({ touches: [], touchClick: false });
            const deployOpened = document.getElementById('deploy-drawer')?.hidden === false;

            return {
                c0,
                jumpsAfterDeadzone,
                slideJumps: stAfterSlide.touchJumps,
                suppressedClicks: stAfterSlide.touchClicksSuppressed,
                span0,
                spanAfterPinch,
                pinches: link.getStats().touchPinches,
                detailOpened,
                deployOpened,
                hapticsForwarded: link.getStats().hapticsForwarded,
                gyroNudges: link.getStats().gyroNudges,
            };
        }"""
    )
    page.screenshot(path=str(out_dir / "scav22-play-dualsense-link.png"))
    page.evaluate("window.__MOCK_HID__.disable(); window.__MOCK_GP__.disconnect()")

    wm = weapon_trigger_modes["results"]
    ok_s22 = (
        weapon_trigger_modes["webHidActive"] is True
        and weapon_trigger_modes["rumbleCalls"] == 0
        and wm["cannon"] == 0x06
        and wm["rocket"] == 0x21
        and wm["missile"] == 0x02
        and wm["bomb"] == 0x02
        and wm["lock_empty"] == 0x01
        and (abs(weapon_trigger_modes["aimOff"]["x"]) > 0.5 or abs(weapon_trigger_modes["aimOff"]["y"]) > 0.5)
        and touchpad_res["jumpsAfterDeadzone"] == 0
        and touchpad_res["slideJumps"] >= 1
        and touchpad_res["suppressedClicks"] >= 1
        and touchpad_res["pinches"] >= 1
        and touchpad_res["spanAfterPinch"] < touchpad_res["span0"]
        and touchpad_res["detailOpened"] is True
        and touchpad_res["deployOpened"] is True
        and touchpad_res["hapticsForwarded"] >= 1
    )
    record("SCAV-22: /play DualSense 动态4武器扳机、触控板防误触/捏合/三区路由与陀螺仪微调", ok_s22, {
        "weapons": weapon_trigger_modes,
        "touchpad": touchpad_res,
    })

    # 2. 验证 SCAV-23：/ 作战大厅与 /armory 129 车武器库手柄导航、RS 360° 环视缩放、R2 机械演示与陀螺仪微视差
    page.goto(f"{base_url}/", wait_until="domcontentloaded", timeout=30000)
    page.wait_for_function("window.__SCV_APP__?.ready === true", timeout=15000)
    page.wait_for_timeout(120)

    # 大厅接入虚拟手柄 + D-pad 下移焦点
    page.evaluate("window.__MOCK_GP__.connect('ps5', false); window.__MOCK_GP__.setButton(13, true)")
    page.wait_for_timeout(100)
    page.evaluate("window.__MOCK_GP__.setButton(13, false)")
    page.wait_for_timeout(120)
    lobby_gp = page.evaluate(
        """() => ({
            shell: window.__SCV_APP__.getGamepadShellState(),
            labCardPresent: Boolean(document.querySelector('a[href="/dev/dualsense-lab"]')),
            navHintsVisible: getComputedStyle(document.getElementById('nav-gp-l1')).display !== 'none',
        })"""
    )
    page.screenshot(path=str(out_dir / "scav23-lobby-gamepad.png"), full_page=True)

    # 按 R1 (btn 5) 切换至 /armory 武器库
    page.evaluate("window.__MOCK_GP__.setButton(5, true)")
    page.wait_for_timeout(90)
    page.evaluate("window.__MOCK_GP__.setButton(5, false)")
    page.wait_for_function("window.__SCV_APP__.getView() === '/armory' && window.__SCV_APP__.getArmoryState().stage.meshCount > 0", timeout=30000)
    page.wait_for_timeout(200)

    # 测 RS-X 360° 旋转与 RS-Y 缩放
    sph_before = page.evaluate("window.__SCV_APP__.getArmoryCameraSpherical()")
    page.evaluate("window.__MOCK_GP__.setAxis(2, 0.85); window.__MOCK_GP__.setAxis(3, -0.75)")
    page.wait_for_timeout(260)
    page.evaluate("window.__MOCK_GP__.setAxis(2, 0); window.__MOCK_GP__.setAxis(3, 0)")
    page.wait_for_timeout(120)
    sph_after = page.evaluate("window.__SCV_APP__.getArmoryCameraSpherical()")

    # 测 R2 开启机械演示（当前默认 US_M1A2 含炮塔/炮管活动件）
    page.evaluate("window.__MOCK_GP__.setButton(7, true, 0.9)")
    page.wait_for_timeout(100)
    page.evaluate("window.__MOCK_GP__.setButton(7, false, 0)")
    page.wait_for_timeout(120)
    demo_after_r2 = page.evaluate("window.__SCV_APP__.getArmoryState().stage.demoEnabled")

    # 测 Mock WebHID 陀螺仪微视差（武器库轻幅平滑倾斜）
    page.evaluate(
        """async () => {
            window.__MOCK_HID__.enable('usb', false);
            await window.__SCV_APP__.getDualSenseDriver().requestConnect();
            for (let i = 0; i < 6; i += 1) {
                window.__MOCK_HID__.emitInput({ gyro: [420, -680, 0] });
            }
        }"""
    )
    page.wait_for_timeout(140)
    sph_gyro = page.evaluate("window.__SCV_APP__.getArmoryCameraSpherical()")
    page.screenshot(path=str(out_dir / "scav23-armory-gamepad.png"))
    page.evaluate("window.__MOCK_HID__.disable(); window.__MOCK_GP__.disconnect()")

    ok_s23 = (
        lobby_gp["shell"]["mode"] == "gamepad"
        and lobby_gp["shell"]["focusActive"] is True
        and lobby_gp["labCardPresent"] is True
        and lobby_gp["navHintsVisible"] is True
        and sph_before is not None
        and sph_after is not None
        and abs(sph_after["theta"] - sph_before["theta"]) > 0.12
        and sph_after["radius"] < sph_before["radius"]
        and demo_after_r2 is True
        and abs(sph_gyro["gyroYaw"]) > 0.002
    )
    record("SCAV-23: / 大厅与 /armory 武器库手柄导航、RS 环视缩放、R2 机械演示与陀螺仪微视差", ok_s23, {
        "lobby": lobby_gp,
        "sph_before": sph_before,
        "sph_after": sph_after,
        "demo_after_r2": demo_after_r2,
        "sph_gyro": sph_gyro,
    })


def run_browser(channel: str, stage: str, base_url: str, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    report = {
        "channel": channel,
        "stage": stage,
        "base_url": base_url,
        "checks": [],
        "errors": [],
        "started_at": time.time(),
    }

    def record(name: str, passed: bool, details=None) -> None:
        report["checks"].append({"name": name, "passed": bool(passed), "details": details})
        print(json.dumps({"channel": channel, "check": name, "passed": bool(passed)}, ensure_ascii=False), flush=True)
        if not passed:
            raise AssertionError(f"[{channel}] 校验未通过：{name} -> {details}")

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=channel, headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        context.add_init_script(MOCK_WEBHID_AND_GAMEPAD_INIT_JS)
        page = context.new_page()
        page.on("pageerror", lambda err: report["errors"].append(f"pageerror: {err}"))
        page.on("console", lambda msg: report["errors"].append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)
        try:
            if stage in ("wave1", "all"):
                verify_wave1(page, base_url, out_dir, record)
            if stage in ("wave2", "all"):
                verify_wave2(page, base_url, out_dir, record)
            if stage in ("wave3", "all"):
                verify_wave3(page, base_url, out_dir, record)
            record("控制台与页面零报错", len(report["errors"]) == 0, report["errors"])
            report["passed"] = True
        except Exception as exc:
            report["passed"] = False
            report["failure"] = repr(exc)
            page.screenshot(path=str(out_dir / "失败现场.png"))
            raise
        finally:
            report["finished_at"] = time.time()
            (out_dir / "验证结果.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            browser.close()
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL)
    parser.add_argument("--stage", choices=["wave1", "wave2", "wave3", "all"], default="wave1")
    parser.add_argument("--channel", choices=["chrome", "msedge", "both"], default="both")
    parser.add_argument("--out-base", default=str(DEFAULT_OUT_ROOT))
    parser.add_argument("--run", required=True)
    args = parser.parse_args()

    out_base = Path(args.out_base)
    if not out_base.is_absolute():
        out_base = ROOT / out_base
    run_root = out_base / args.run
    channels = ["chrome", "msedge"] if args.channel == "both" else [args.channel]
    summary = {"run": args.run, "stage": args.stage, "channels": {}}
    for ch in channels:
        rep = run_browser(ch, args.stage, args.base_url.rstrip("/"), run_root / ch)
        summary["channels"][ch] = {"passed": rep["passed"], "checks": len(rep["checks"])}
    (run_root / "汇总摘要.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
