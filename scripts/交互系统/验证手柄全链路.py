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
