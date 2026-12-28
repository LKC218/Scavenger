/**
 * PS5 DualSense WebHID 双协议与驱动状态机纯规则单测（Node ESM，无 DOM 依赖）
 * 运行：node scripts/交互系统/验证DualSense协议.mjs
 */
import assert from 'node:assert/strict';
import {
  SONY_VENDOR_ID,
  DUALSENSE_PRODUCT_ID,
  DUALSENSE_EDGE_PRODUCT_ID,
  DUALSENSE_USB_REPORT_ID,
  DUALSENSE_BT_REPORT_ID,
  DUALSENSE_BT_FEATURE_UNLOCK_ID,
  DUALSENSE_TOUCHPAD_WIDTH,
  DUALSENSE_TOUCHPAD_HEIGHT,
  computeCrc32,
  computeDualSenseBtCrc32,
  verifyBluetoothOutputReportCrc,
  encodeTriggerEffect,
  encodePlayerLedsMask,
  buildUsbOutputReport,
  buildBluetoothOutputReport,
  buildZeroResetOutputReport,
  parseDualSenseInputReport,
  detectSteamInputHeuristic,
  createDualSenseDriver,
} from '../../src/交互系统/DualSense驱动.mjs';
import {
  TOUCHPAD_SQUARE_X_MIN,
  TOUCHPAD_SQUARE_X_MAX,
  mapTouchpadToCenteredSquare,
  resolveTouchpadClickZone,
  resolveCombatTriggerDecision,
  resolveCombatLightbarAndLeds,
  resolveHapticPulseSpec,
} from '../../src/交互系统/DualSense实战联动.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

async function testAsync(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('标准 IEEE CRC-32 测试向量 "123456789" === 0xCBF43926', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(computeCrc32(bytes), 0xcbf43926);
});

test('USB 0x02 输出报告长度为 47B，含扳机/灯条/白灯与 S6 音频使能预留位', () => {
  const rep = buildUsbOutputReport({
    motorLeft: 180,
    motorRight: 90,
    r2: { preset: 'missile', intensity: 1.0 },
    l2: { preset: 'light_queue', intensity: 0.8 },
    lightbar: '#b197fc',
    playerLeds: { mode: 'count', count: 3 },
    audioRouting: { enabled: true, headphoneVolume: 64, speakerVolume: 80, audioControl: 0x24 },
  });
  assert.equal(rep.reportId, DUALSENSE_USB_REPORT_ID);
  assert.equal(rep.data.length, 47);
  // validFlag0: rumble(0x03) | R2(0x04) | L2(0x08) | hpVol(0x10) | spkVol(0x20) | audioCtrl(0x80) = 0xBF
  assert.equal(rep.data[0], 0xbf);
  assert.equal(rep.data[2], 90);
  assert.equal(rep.data[3], 180);
  assert.equal(rep.data[4], 64);
  assert.equal(rep.data[5], 80);
  assert.equal(rep.data[7], 0x24);
  assert.equal(rep.data[10], 0x02); // missile section wall
  assert.equal(rep.data[11], 0x99); // ~60% start
  assert.equal(rep.data[12], 0xc0); // ~75% end
  assert.equal(rep.data[21], 0x01); // L2 light_queue continuous
  assert.equal(rep.data[43], 0x20 | 0x07); // immediate + 3 LEDs
  assert.equal(rep.data[44], 0xb1);
  assert.equal(rep.data[45], 0x97);
  assert.equal(rep.data[46], 0xfc);
});

test('蓝牙 0x31 输出报告长度为 77B，tag 0x02 与 0xA2 种子 IEEE CRC-32 校验通过', () => {
  const rep = buildBluetoothOutputReport({
    motorLeft: 120,
    motorRight: 60,
    r2: { preset: 'cannon', progress: 0.5, intensity: 0.9 },
    lightbar: [56, 229, 192],
    playerLeds: { mode: 'group', groupSlot: 6 },
  }, 5);
  assert.equal(rep.reportId, DUALSENSE_BT_REPORT_ID);
  assert.equal(rep.data.length, 77);
  assert.equal(rep.data[0], (5 << 4) | 0x02);
  assert.equal(rep.data[1 + 43], 0x20 | 0x11); // 6号槽首尾双灯 1+5
  assert.equal(rep.data[1 + 44], 56);
  assert.equal(rep.data[1 + 45], 229);
  assert.equal(rep.data[1 + 46], 192);
  assert.equal(verifyBluetoothOutputReportCrc(rep.data), true);
  // 篡改任一字节后 CRC 立即失败
  const tampered = new Uint8Array(rep.data);
  tampered[10] ^= 0x01;
  assert.equal(verifyBluetoothOutputReportCrc(tampered), false);
  assert.equal(computeDualSenseBtCrc32(rep.data) !== computeDualSenseBtCrc32(tampered), true);
});

test('自适应扳机 6 类预设编码正确且 intensity=0 安全清零', () => {
  const off = encodeTriggerEffect('off');
  assert.equal(off[0], 0x05);

  const cannon = encodeTriggerEffect('cannon', { progress: 1.0, intensity: 1.0 });
  assert.equal(cannon[0], 0x06);
  assert.ok(cannon[3] >= 35 && cannon[3] <= 45, `cannon freq=${cannon[3]}`);

  const rocket = encodeTriggerEffect('rocket', { intensity: 1.0 });
  assert.equal(rocket[0], 0x21);
  assert.equal(rocket[1], 0xff);
  assert.equal(rocket[2], 0x03);
  assert.ok(rocket[3] !== 0 || rocket[4] !== 0);

  const missile = encodeTriggerEffect('missile', { intensity: 1.0 });
  assert.equal(missile[0], 0x02);
  assert.equal(missile[1], 0x99);
  assert.equal(missile[2], 0xc0);

  const bomb = encodeTriggerEffect('bomb', { intensity: 1.0 });
  assert.equal(bomb[0], 0x02);
  assert.ok(bomb[3] >= 240);

  const lock = encodeTriggerEffect('hard_lock', { intensity: 1.0 });
  assert.equal(lock[0], 0x01);
  assert.equal(lock[1], 0x00);
  assert.equal(lock[2], 255);

  const mutedLock = encodeTriggerEffect('hard_lock', { intensity: 0 });
  assert.equal(mutedLock[0], 0x05);
});

test('5 白灯 Player LED 编码覆盖燃油/排弹与 1~6 号编组槽（6 号槽为首尾双灯 1+5）', () => {
  assert.equal(encodePlayerLedsMask({ mode: 'count', count: 0 }), 0x20);
  assert.equal(encodePlayerLedsMask({ mode: 'count', count: 4 }), 0x2f);
  assert.equal(encodePlayerLedsMask({ mode: 'count', count: 1, blinkOn: false }), 0x20);
  assert.equal(encodePlayerLedsMask({ mode: 'group', groupSlot: 1 }), 0x21);
  assert.equal(encodePlayerLedsMask({ mode: 'group', groupSlot: 5 }), 0x30);
  assert.equal(encodePlayerLedsMask({ mode: 'group', groupSlot: 6 }), 0x31); // 0x20 | 0x01 | 0x10
});

test('pagehide 归零报文在 USB/蓝牙下均强制将 L2/R2 置为 0x05 且震动清零', () => {
  const usbZero = buildZeroResetOutputReport('usb');
  assert.equal(usbZero.reportId, 0x02);
  assert.equal(usbZero.data[2], 0);
  assert.equal(usbZero.data[3], 0);
  assert.equal(usbZero.data[10], 0x05);
  assert.equal(usbZero.data[21], 0x05);

  const btZero = buildZeroResetOutputReport('bluetooth', 2);
  assert.equal(btZero.reportId, 0x31);
  assert.equal(btZero.data[1 + 10], 0x05);
  assert.equal(btZero.data[1 + 21], 0x05);
  assert.equal(verifyBluetoothOutputReportCrc(btZero.data), true);
});

test('USB(0x01) 与蓝牙完整(0x31) 输入报告解析双指 1920×943 触控板、6 轴陀螺仪与电量', () => {
  const buildMockInput = (isBt) => {
    const base = isBt ? 1 : 0;
    const raw = new Uint8Array(isBt ? 77 : 63);
    const dv = new DataView(raw.buffer);
    raw[base + 0] = 128; // lx = 0
    raw[base + 1] = 0;   // ly = -1
    raw[base + 4] = 128; // l2 ~ 0.5
    raw[base + 5] = 255; // r2 = 1
    raw[base + 7] = 0x20 | 0x02; // Cross + Dpad Right
    raw[base + 9] = 0x02; // Touchpad click
    dv.setInt16(base + 15, 512, true);  // gx
    dv.setInt16(base + 17, -1024, true); // gy
    dv.setInt16(base + 19, 256, true);  // gz
    // Touch 0: active (bit7=0), id=7, x=960 (0x3C0), y=471 (0x1D7)
    raw[base + 32] = 0x07;
    raw[base + 33] = 960 & 0xff;
    raw[base + 34] = ((960 >> 8) & 0x0f) | ((471 & 0x0f) << 4);
    raw[base + 35] = (471 >> 4) & 0xff;
    // Touch 1: active, id=8, x=1500, y=600
    raw[base + 36] = 0x08;
    raw[base + 37] = 1500 & 0xff;
    raw[base + 38] = ((1500 >> 8) & 0x0f) | ((600 & 0x0f) << 4);
    raw[base + 39] = (600 >> 4) & 0xff;
    // Battery: charging (0x10) + level 8 (85%)
    raw[base + 52] = 0x18;
    return raw;
  };

  for (const isBt of [false, true]) {
    const parsed = parseDualSenseInputReport(isBt ? 0x31 : 0x01, buildMockInput(isBt));
    assert.equal(parsed.transport, isBt ? 'bluetooth' : 'usb');
    assert.equal(parsed.fullReport, true);
    assert.equal(parsed.buttons.cross, true);
    assert.equal(parsed.buttons.dpad.right, true);
    assert.equal(parsed.buttons.touchpadClick, true);
    assert.equal(parsed.touches[0].active, true);
    assert.equal(parsed.touches[0].x, 960);
    assert.equal(parsed.touches[0].y, 471);
    assert.ok(Math.abs(parsed.touches[0].normX - 960 / DUALSENSE_TOUCHPAD_WIDTH) < 1e-4);
    assert.ok(Math.abs(parsed.touches[0].normY - 471 / DUALSENSE_TOUCHPAD_HEIGHT) < 1e-4);
    assert.equal(parsed.touches[1].active, true);
    assert.equal(parsed.touches[1].x, 1500);
    assert.equal(parsed.touches[1].y, 600);
    assert.equal(parsed.gyro.x, 512);
    assert.equal(parsed.gyro.y, -1024);
    assert.equal(parsed.battery.levelPct, 85);
    assert.equal(parsed.battery.charging, true);
  }

  // 蓝牙精简 9B 报告触发 needsFeatureReport05
  const basic = parseDualSenseInputReport(0x01, new Uint8Array(9));
  assert.equal(basic.needsFeatureReport05, true);
});

test('Steam Input 启发式接管检测：Sony + 虚拟 XInput 并发或合成键鼠触发告警', () => {
  const clean = detectSteamInputHeuristic({
    gamepads: [{ id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', connected: true }],
    hidConnected: true,
  });
  assert.equal(clean.suspected, false);

  const conflict = detectSteamInputHeuristic({
    gamepads: [
      { id: 'DualSense Wireless Controller (Vendor: 054c Product: 0ce6)', connected: true },
      { id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', connected: true },
    ],
    hidConnected: false,
  });
  assert.equal(conflict.suspected, true);
  assert.ok(conflict.reasons.length >= 1);
});

await testAsync('驱动蓝牙连接自动调用 Feature Report 0x05 且 pagehide 强制发送清零报文', async () => {
  const sent = [];
  const features = [];
  const winListeners = new Map();
  const mockDevice = {
    vendorId: SONY_VENDOR_ID,
    productId: DUALSENSE_PRODUCT_ID,
    productName: 'DualSense Wireless Controller (Mock BT)',
    opened: false,
    collections: [{ outputReports: [{ reportId: DUALSENSE_BT_REPORT_ID }], inputReports: [{ reportId: DUALSENSE_BT_REPORT_ID }] }],
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    async receiveFeatureReport(id) { features.push(id); return new DataView(new ArrayBuffer(41)); },
    async sendReport(id, data) { sent.push({ id, data: new Uint8Array(data) }); },
    addEventListener() {},
    removeEventListener() {},
  };
  const mockHid = {
    async requestDevice() { return [mockDevice]; },
    async getDevices() { return [mockDevice]; },
    addEventListener() {},
    removeEventListener() {},
  };
  const mockWindow = {
    addEventListener(type, fn) { winListeners.set(type, fn); },
    removeEventListener(type) { winListeners.delete(type); },
  };

  const drv = createDualSenseDriver({ hid: mockHid, targetWindow: mockWindow, getGamepads: () => [], minFlushIntervalMs: 8 });
  const ok = await drv.requestConnect();
  assert.equal(ok, true);
  assert.deepEqual(features, [DUALSENSE_BT_FEATURE_UNLOCK_ID]);
  assert.equal(drv.getDiagnostics().tier, 'tier2_bt');

  drv.setR2Trigger({ preset: 'hard_lock', intensity: 1 });
  await drv.flushNow();
  const lockPkt = sent[sent.length - 1];
  assert.equal(lockPkt.id, DUALSENSE_BT_REPORT_ID);
  assert.equal(lockPkt.data[1 + 10], 0x01); // hard lock
  assert.equal(verifyBluetoothOutputReportCrc(lockPkt.data), true);

  // 触发 pagehide -> 必须发送 0x05 清零报文
  winListeners.get('pagehide')?.();
  const zeroPkt = sent[sent.length - 1];
  assert.equal(zeroPkt.id, DUALSENSE_BT_REPORT_ID);
  assert.equal(zeroPkt.data[1 + 10], 0x05);
  assert.equal(zeroPkt.data[1 + 21], 0x05);
  assert.equal(verifyBluetoothOutputReportCrc(zeroPkt.data), true);

  drv.destroy();
  assert.equal(DUALSENSE_EDGE_PRODUCT_ID, 0x0df2);
});

test('SCAV-22 触控板 1920×943 居中 1:1 有效区、掌缘死区与静态按压三区路由', () => {
  const leftDead = mapTouchpadToCenteredSquare(200, 471);
  assert.equal(leftDead.inSquare, false);
  assert.equal(leftDead.zone, 'left_deadzone');

  const rightDead = mapTouchpadToCenteredSquare(1750, 471);
  assert.equal(rightDead.inSquare, false);
  assert.equal(rightDead.zone, 'right_deadzone');

  const center = mapTouchpadToCenteredSquare(960, 471.5);
  assert.equal(center.inSquare, true);
  assert.ok(Math.abs(center.nx - 0.5) < 0.01 && Math.abs(center.ny - 0.5) < 0.01);
  assert.ok(TOUCHPAD_SQUARE_X_MIN > 480 && TOUCHPAD_SQUARE_X_MAX < 1440);

  assert.equal(resolveTouchpadClickZone(600), 'deploy');
  assert.equal(resolveTouchpadClickZone(960), 'minimap');
  assert.equal(resolveTouchpadClickZone(1200), 'detail');
});

test('SCAV-22 动态扳机 4 类空袭武器 + 硬锁映射，且不挂未实装地面主炮预设', () => {
  const mkTele = (targeting) => ({
    mode: targeting.active ? 'targeting' : 'play',
    selectedCount: 1,
    dominantChannel: 'plane',
    targeting,
  });
  assert.equal(resolveCombatTriggerDecision(mkTele({ active: true, weaponIconKind: 'cannon', dragLengthNorm: 0.6, ammoRemain: 100, maxAmmo: 100 })).r2.preset, 'cannon');
  assert.equal(resolveCombatTriggerDecision(mkTele({ active: true, weaponIconKind: 'rocket', ammoRemain: 14, maxAmmo: 14 })).r2.preset, 'rocket');
  assert.equal(resolveCombatTriggerDecision(mkTele({ active: true, weaponIconKind: 'missile', ammoRemain: 6, maxAmmo: 6 })).r2.preset, 'missile');
  assert.equal(resolveCombatTriggerDecision(mkTele({ active: true, weaponIconKind: 'bomb', ammoRemain: 4, maxAmmo: 4 })).r2.preset, 'bomb');
  assert.equal(resolveCombatTriggerDecision(mkTele({ active: true, weaponIconKind: 'missile', rangeState: 'out_of_range', ammoRemain: 6, maxAmmo: 6 })).r2.preset, 'hard_lock');
  assert.equal(resolveCombatTriggerDecision(mkTele({ active: true, weaponIconKind: 'bomb', ammoRemain: 0, maxAmmo: 4 })).r2.preset, 'hard_lock');
  // 地面强制攻地不接入未实装地面主炮 40Hz 预设
  assert.equal(resolveCombatTriggerDecision(mkTele({ active: true, weaponIconKind: 'ground_cannon', ammoRemain: 0, maxAmmo: 0, rejected: false })).r2.preset, 'off');
  // 非瞄准态 R2 归零不阻碍命令层，L2 保持轻队列阻尼
  // 需要先入航的打击可以提前下令，禁止瞄准仅取决于此次实际能否提交。
  const plan = { active: true, weaponIconKind: 'bomb', deferredRelease: true, rangeState: 'out_of_range', cooldownSec: 1, ammoRemain: 2, maxAmmo: 8 };
  assert.equal(resolveCombatTriggerDecision(mkTele(plan)).r2.preset, 'bomb');
  assert.equal(resolveCombatTriggerDecision(mkTele({ ...plan, rejected: true })).r2.preset, 'hard_lock');

  const playDec = resolveCombatTriggerDecision(mkTele({ active: false }));
  assert.equal(playDec.r2.preset, 'off');
  assert.equal(playDec.l2.preset, 'light_queue');
});

test('SCAV-22 声光电灯条语义色、Bingo 闪烁与 5 白灯优先级映射', () => {
  const pal = { ground: '#38e5c0', heli: '#68c8ff', plane: '#b197fc', select: '#f0d372', warn: '#ffb800', danger: '#ff5266' };
  const grp6 = resolveCombatLightbarAndLeds({ dominantChannel: 'ground', activeGroupSlot: 6, targeting: { active: false }, fuel: { usesFuel: false } }, pal, 0);
  assert.equal(grp6.lightbar, '#38e5c0');
  assert.deepEqual(grp6.playerLeds, { mode: 'group', groupSlot: 6 });

  const bingo0 = resolveCombatLightbarAndLeds({ dominantChannel: 'plane', targeting: { active: false }, fuel: { usesFuel: true, pct: 12, bingoState: 'bingo' } }, pal, 0);
  const bingo1 = resolveCombatLightbarAndLeds({ dominantChannel: 'plane', targeting: { active: false }, fuel: { usesFuel: true, pct: 12, bingoState: 'bingo' } }, pal, 200);
  assert.equal(bingo0.lightbar, '#ff5266');
  assert.equal(bingo1.lightbar, '#ffb800');
  assert.equal(bingo0.playerLeds.count, 1);
  assert.notEqual(bingo0.playerLeds.blinkOn, bingo1.playerLeds.blinkOn);

  const bombQ = resolveCombatLightbarAndLeds({ dominantChannel: 'plane', targeting: { active: true, releaseMode: 'multi_point', queuedCount: 3 }, fuel: { usesFuel: true, pct: 90, bingoState: 'nominal' } }, pal, 0);
  assert.equal(bombQ.lightbar, '#ff5266');
  assert.equal(bombQ.playerLeds.count, 3);

  const pulse = resolveHapticPulseSpec({ type: 'air_explosion' }, 0.5);
  assert.ok(pulse && pulse.motorLeft > 100 && pulse.durationMs >= 150);
  assert.equal(resolveHapticPulseSpec({ type: 'air_explosion' }, 0), null);
});

console.log(`\nALL ${passed} DUALSENSE PROTOCOL TESTS PASSED.`);
