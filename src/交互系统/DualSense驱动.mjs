/**
 * Scavenger PS5 DualSense / DualSense Edge WebHID 双协议底层驱动（SCAV-19）
 *
 * 职责边界：
 * - 纯协议层（零 DOM 依赖，供 Node 单测与浏览器共同复用）：
 *   USB 输出报告 0x02 (47B)、蓝牙输出报告 0x31 (77B + 0xA2 种子 IEEE CRC-32)、
 *   自适应扳机编码（off / cannon / rocket / missile / bomb / hard_lock / light_queue / ground_cannon）、
 *   5 白灯 Player LED 编码（含地面/旋翼 6 号槽首尾双灯 1+5）、
 *   USB(0x01) / 蓝牙完整(0x31) 输入报文解析（双指 1920×943 触控板、6 轴陀螺仪、电量）与
 *   Steam Input 启发式接管检测。
 * - 浏览器运行时层：
 *   同源 getDevices() 静默重连、显式 requestDevice() 授权、蓝牙自动读取 Feature Report 0x05 切完整 0x31 模式、
 *   单一脏标节流合帧下发管线（预留 S6 音频使能位）、pagehide / disconnect 强制清零扳机防止硬件残留硬锁。
 */

export const SONY_VENDOR_ID = 0x054c;
export const DUALSENSE_PRODUCT_ID = 0x0ce6;
export const DUALSENSE_EDGE_PRODUCT_ID = 0x0df2;
export const DUALSENSE_USB_REPORT_ID = 0x02;
export const DUALSENSE_BT_REPORT_ID = 0x31;
export const DUALSENSE_BT_FEATURE_UNLOCK_ID = 0x05;
export const DUALSENSE_BT_CRC_SEED = 0xa2;
export const DUALSENSE_TOUCHPAD_WIDTH = 1920;
export const DUALSENSE_TOUCHPAD_HEIGHT = 943;

export const DUALSENSE_HID_FILTERS = Object.freeze([
  Object.freeze({ vendorId: SONY_VENDOR_ID, productId: DUALSENSE_PRODUCT_ID }),
  Object.freeze({ vendorId: SONY_VENDOR_ID, productId: DUALSENSE_EDGE_PRODUCT_ID }),
]);

export const TRIGGER_PRESET_NAMES = Object.freeze([
  'off',
  'cannon',
  'rocket',
  'missile',
  'bomb',
  'hard_lock',
  'light_queue',
  'ground_cannon',
]);

/* ==========================================================================
   1. IEEE 802.3 CRC-32（蓝牙 0x31 报告以 [0xA2, 0x31, ...payload73] 计算）
   ========================================================================== */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes, seed = 0xffffffff) {
  let crc = seed >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function computeDualSenseBtCrc32(payload77) {
  if (!(payload77 instanceof Uint8Array) || payload77.length < 73) {
    throw new RangeError('蓝牙 0x31 载荷长度不足（至少需 73 字节前置数据）');
  }
  const buf = new Uint8Array(75);
  buf[0] = DUALSENSE_BT_CRC_SEED;
  buf[1] = DUALSENSE_BT_REPORT_ID;
  buf.set(payload77.subarray(0, 73), 2);
  return computeCrc32(buf);
}

export function verifyBluetoothOutputReportCrc(payload77) {
  if (!(payload77 instanceof Uint8Array) || payload77.length !== 77) return false;
  const expected = computeDualSenseBtCrc32(payload77);
  const actual = (
    payload77[73]
    | (payload77[74] << 8)
    | (payload77[75] << 16)
    | (payload77[76] << 24)
  ) >>> 0;
  return expected === actual;
}

/* ==========================================================================
   2. 辅助工具与色彩/白灯/扳机编码器
   ========================================================================== */
function clampInt(val, min, max) {
  const n = Math.round(Number(val) || 0);
  return Math.max(min, Math.min(max, n));
}

function clamp01(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function parseHexRgb(hex, fallback = [240, 211, 114]) {
  const s = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(s)) {
    return [
      parseInt(s.slice(0, 2), 16),
      parseInt(s.slice(2, 4), 16),
      parseInt(s.slice(4, 6), 16),
    ];
  }
  if (/^[0-9a-f]{3}$/i.test(s)) {
    return [
      parseInt(s[0] + s[0], 16),
      parseInt(s[1] + s[1], 16),
      parseInt(s[2] + s[2], 16),
    ];
  }
  return [...fallback];
}

export function bytesToHex(bytes, maxLen = 96) {
  if (!bytes || !bytes.length) return '';
  const limit = Math.min(bytes.length, maxLen);
  const out = [];
  for (let i = 0; i < limit; i += 1) {
    out.push(bytes[i].toString(16).padStart(2, '0').toUpperCase());
  }
  return out.join(' ');
}

/**
 * 编码 5 颗白灯 Player LED 掩码（bit0..bit4 = 左至右 5 颗灯，bit5 = 0x20 立即生效无淡入）。
 * 约定：地面/旋翼 6 号编组槽采用首尾双灯（1+5 -> 0x11）组合表示。
 */
export function encodePlayerLedsMask(spec = {}) {
  const immediateBit = spec.immediate === false ? 0x00 : 0x20;
  if (typeof spec === 'number') {
    return (spec & 0x1f) | immediateBit;
  }
  const mode = spec.mode || 'count';
  if (mode === 'mask') {
    return (clampInt(spec.mask, 0, 0x1f) & 0x1f) | immediateBit;
  }
  if (mode === 'group') {
    const slot = clampInt(spec.groupSlot ?? spec.slot ?? 0, 0, 6);
    if (slot <= 0) return immediateBit;
    if (slot === 6) return (0x01 | 0x10) | immediateBit; // 6 号槽：首尾双灯 1+5
    return (1 << (slot - 1)) | immediateBit;
  }
  // mode === 'count'（固定翼燃油格数 0..5 或已排 GBU-31 枚数 0..4）
  const count = clampInt(spec.count ?? 0, 0, 5);
  if (count <= 0) return immediateBit;
  if (count === 1 && spec.blinkOn === false) return immediateBit;
  let mask = 0;
  for (let i = 0; i < count; i += 1) {
    mask |= (1 << i);
  }
  return mask | immediateBit;
}

/**
 * 将 10 个区段（0..9）的 3-bit 阻尼力（0..7）打包进 DualSense 0x21 扩展模式字节。
 */
function pack10ZoneStrengths(zones) {
  let packed = 0;
  for (let i = 0; i < 10; i += 1) {
    const s = clampInt(zones[i] ?? 0, 0, 7);
    packed |= (s << (i * 3));
  }
  return [
    packed & 0xff,
    (packed >>> 8) & 0xff,
    (packed >>> 16) & 0xff,
    (packed >>> 24) & 0xff,
  ];
}

/**
 * 编码 11 字节 DualSense 自适应扳机参数。
 * 预设覆盖：off、cannon（机炮斜坡+35~45Hz震颤）、rocket（10段多棘轮顿挫）、
 * missile（60%阻力壁+75%扣穿）、bomb（沉稳高阻尼脱锁）、hard_lock（越界/弹罄/拒收硬锁）、
 * light_queue（L2顺滑轻阻尼）、ground_cannon（试验台40Hz预留预设）。
 */
export function encodeTriggerEffect(presetOrSpec = 'off', options = {}) {
  const out = new Uint8Array(11);
  const spec = typeof presetOrSpec === 'string'
    ? { preset: presetOrSpec, ...options }
    : { ...(presetOrSpec || {}), ...options };

  const preset = String(spec.preset || 'off').toLowerCase();
  const intensity = clamp01(spec.intensity ?? 1);

  if (preset === 'off' || intensity <= 0.01) {
    out[0] = 0x05; // Off / Release
    return out;
  }

  if (preset === 'hard_lock') {
    out[0] = 0x01; // Continuous resistance
    out[1] = clampInt(spec.startPos ?? 0x00, 0, 255);
    out[2] = clampInt((spec.force ?? 255) * Math.max(0.45, intensity), 60, 255);
    return out;
  }

  if (preset === 'light_queue') {
    out[0] = 0x01; // Smooth light continuous resistance for L2
    out[1] = clampInt(spec.startPos ?? 0x18, 0, 255);
    out[2] = clampInt((spec.force ?? 56) * intensity, 8, 120);
    return out;
  }

  if (preset === 'cannon') {
    // 机炮 GAU-8/A：随扫射长度递增阻力 + 35~45Hz 震颤
    const progress = clamp01(spec.progress ?? 0.35);
    const firingBoost = spec.firing ? 1.15 : 1.0;
    const startPos = clampInt(spec.startPos ?? (0x2a - progress * 0x18), 0x08, 0x70);
    const amplitude = clampInt((spec.amplitude ?? (135 + progress * 105)) * intensity * firingBoost, 24, 255);
    const freqHz = clampInt(spec.frequency ?? (35 + progress * 10), 35, 45);
    out[0] = 0x06; // Vibration / Tremor
    out[1] = startPos;
    out[2] = amplitude;
    out[3] = freqHz;
    return out;
  }

  if (preset === 'rocket') {
    // 火箭 Hydra 70：Multi-Detent 多段机械棘轮顿挫（0x21 10段力位编码）
    const baseZones = [6, 1, 7, 1, 7, 1, 7, 1, 7, 2];
    const scaledZones = baseZones.map(z => clampInt(Math.round(z * intensity), z > 2 ? 1 : 0, 7));
    const packed = pack10ZoneStrengths(scaledZones);
    out[0] = 0x21; // Feedback 10-zone multi-detent
    out[1] = 0xff; // Active zone bitmask low (zones 0..7)
    out[2] = 0x03; // Active zone bitmask high (zones 8..9)
    out[3] = packed[0];
    out[4] = packed[1];
    out[5] = packed[2];
    out[6] = packed[3];
    return out;
  }

  if (preset === 'missile') {
    // 导弹 AGM-65E2：0~55% 轻行程射程高亮 + 60% 阻力壁 + 75% 扣穿击发
    out[0] = 0x02; // Section / Weapon two-stage wall
    out[1] = clampInt(spec.startPos ?? 0x99, 0x20, 0xd0); // ~60%
    out[2] = clampInt(spec.endPos ?? 0xc0, 0x40, 0xf2);   // ~75%
    out[3] = clampInt((spec.force ?? 224) * intensity, 28, 255);
    return out;
  }

  if (preset === 'bomb') {
    // 航弹 GBU-31 JDAM：沉稳高阻尼脱锁感
    out[0] = 0x02; // Section heavy release
    out[1] = clampInt(spec.startPos ?? 0x48, 0x18, 0xb0);
    out[2] = clampInt(spec.endPos ?? 0x96, 0x38, 0xe8);
    out[3] = clampInt((spec.force ?? 248) * intensity, 36, 255);
    return out;
  }

  if (preset === 'ground_cannon') {
    // 试验台预留：地面主炮 40Hz 冲击预设（不绑定未实装地面实弹）
    out[0] = 0x06;
    out[1] = clampInt(spec.startPos ?? 0x18, 0x04, 0x60);
    out[2] = clampInt((spec.amplitude ?? 232) * intensity, 32, 255);
    out[3] = clampInt(spec.frequency ?? 40, 20, 60);
    return out;
  }

  if (preset === 'custom') {
    out[0] = clampInt(spec.mode ?? 0x05, 0, 255);
    const params = Array.isArray(spec.params) ? spec.params : [];
    for (let i = 0; i < 10; i += 1) {
      out[1 + i] = clampInt(params[i] ?? 0, 0, 255);
    }
    return out;
  }

  out[0] = 0x05;
  return out;
}

/* ==========================================================================
   3. USB (0x02) 与 蓝牙 (0x31) 输出报告构造器
   ========================================================================== */
export function buildCommonOutputPayload(state = {}) {
  const common = new Uint8Array(47);
  const enableRumble = state.enableRumble !== false;
  const enableR2 = state.enableR2 !== false;
  const enableL2 = state.enableL2 !== false;
  const enableLightbar = state.enableLightbar !== false;
  const enablePlayerLeds = state.enablePlayerLeds !== false;
  const audio = state.audioRouting || null;

  let validFlag0 = 0;
  if (enableRumble) validFlag0 |= 0x03; // bit0 compatible vibration + bit1 haptics select
  if (enableR2) validFlag0 |= 0x04;
  if (enableL2) validFlag0 |= 0x08;
  // 预留远期 S6（USB 0x02 音频通道与扬声器音量使能位）
  if (audio?.enabled) {
    if (Number.isFinite(audio.headphoneVolume)) validFlag0 |= 0x10;
    if (Number.isFinite(audio.speakerVolume)) validFlag0 |= 0x20;
    if (Number.isFinite(audio.audioControl)) validFlag0 |= 0x80;
  }

  let validFlag1 = 0;
  if (enableLightbar) validFlag1 |= 0x04;
  if (enablePlayerLeds) validFlag1 |= 0x10;
  if (state.muteLed !== undefined && state.muteLed !== null) validFlag1 |= 0x01;

  common[0] = validFlag0;
  common[1] = validFlag1;
  common[2] = clampInt((state.motorRight ?? 0) * (state.motorRight <= 1 && state.normalizedMotors ? 255 : 1), 0, 255);
  common[3] = clampInt((state.motorLeft ?? 0) * (state.motorLeft <= 1 && state.normalizedMotors ? 255 : 1), 0, 255);

  if (audio?.enabled) {
    common[4] = clampInt(audio.headphoneVolume ?? 0, 0, 127);
    common[5] = clampInt(audio.speakerVolume ?? 0, 0, 100);
    common[7] = clampInt(audio.audioControl ?? 0, 0, 255);
  }
  if (state.muteLed !== undefined && state.muteLed !== null) {
    common[8] = clampInt(state.muteLed, 0, 2);
  }

  const r2Bytes = state.r2Bytes instanceof Uint8Array && state.r2Bytes.length === 11
    ? state.r2Bytes
    : encodeTriggerEffect(state.r2 ?? 'off');
  const l2Bytes = state.l2Bytes instanceof Uint8Array && state.l2Bytes.length === 11
    ? state.l2Bytes
    : encodeTriggerEffect(state.l2 ?? 'off');
  common.set(r2Bytes, 10); // common[10..20]
  common.set(l2Bytes, 21); // common[21..31]

  common[37] = enableLightbar ? 0x02 : 0x00; // validFlag2: lightbar setup
  common[41] = enableLightbar ? 0x02 : 0x00; // lightbarSetup: direct control
  common[42] = clampInt(state.ledBrightness ?? 0x00, 0, 2); // 0=high, 1=mid, 2=low
  common[43] = typeof state.playerLedsMask === 'number'
    ? (state.playerLedsMask & 0x3f)
    : encodePlayerLedsMask(state.playerLeds ?? { mode: 'count', count: 0 });

  const rgb = Array.isArray(state.lightbar)
    ? state.lightbar
    : (typeof state.lightbar === 'string' ? parseHexRgb(state.lightbar) : [240, 211, 114]);
  common[44] = clampInt(rgb[0], 0, 255);
  common[45] = clampInt(rgb[1], 0, 255);
  common[46] = clampInt(rgb[2], 0, 255);

  return common;
}

export function buildUsbOutputReport(state = {}) {
  return {
    reportId: DUALSENSE_USB_REPORT_ID,
    data: buildCommonOutputPayload(state),
  };
}

export function buildBluetoothOutputReport(state = {}, seq = 0) {
  const payload = new Uint8Array(77);
  payload[0] = ((seq & 0x0f) << 4) | 0x02; // DualSense BT seq + DS5 tag bit
  const common = buildCommonOutputPayload(state);
  payload.set(common, 1); // payload[1..47]
  const crc = computeDualSenseBtCrc32(payload);
  payload[73] = crc & 0xff;
  payload[74] = (crc >>> 8) & 0xff;
  payload[75] = (crc >>> 16) & 0xff;
  payload[76] = (crc >>> 24) & 0xff;
  return {
    reportId: DUALSENSE_BT_REPORT_ID,
    data: payload,
  };
}

export function buildZeroResetOutputReport(transport = 'usb', seq = 0) {
  const resetState = {
    motorLeft: 0,
    motorRight: 0,
    r2: 'off',
    l2: 'off',
    lightbar: [0, 0, 0],
    playerLeds: { mode: 'count', count: 0, immediate: true },
  };
  return transport === 'bluetooth'
    ? buildBluetoothOutputReport(resetState, seq)
    : buildUsbOutputReport(resetState);
}

/* ==========================================================================
   4. USB (0x01) / 蓝牙 (0x31) 输入报告解析器
   ========================================================================== */
function toDataView(raw) {
  if (raw instanceof DataView) return raw;
  if (raw instanceof Uint8Array) return new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (raw instanceof ArrayBuffer) return new DataView(raw);
  throw new TypeError('不支持的输入报文缓冲区类型');
}

function normAxisByte(b) {
  const v = (b - 128) / 128;
  return Math.max(-1, Math.min(1, v));
}

function parseDpadHat(hat) {
  const h = hat & 0x0f;
  return {
    up: h === 0 || h === 1 || h === 7,
    right: h === 1 || h === 2 || h === 3,
    down: h === 3 || h === 4 || h === 5,
    left: h === 5 || h === 6 || h === 7,
    raw: h,
  };
}

function parseTouchPoint(view, offset) {
  const contact = view.getUint8(offset);
  const active = (contact & 0x80) === 0;
  const id = contact & 0x7f;
  const b1 = view.getUint8(offset + 1);
  const b2 = view.getUint8(offset + 2);
  const b3 = view.getUint8(offset + 3);
  const x = b1 | ((b2 & 0x0f) << 8);
  const y = ((b2 & 0xf0) >> 4) | (b3 << 4);
  return {
    active,
    id,
    x,
    y,
    normX: Math.max(0, Math.min(1, x / DUALSENSE_TOUCHPAD_WIDTH)),
    normY: Math.max(0, Math.min(1, y / DUALSENSE_TOUCHPAD_HEIGHT)),
  };
}

export function parseDualSenseInputReport(reportId, rawBuffer) {
  const view = toDataView(rawBuffer);
  const isBtFull = reportId === DUALSENSE_BT_REPORT_ID && view.byteLength >= 77;
  const isUsbFull = reportId === 0x01 && view.byteLength >= 63;

  if (!isBtFull && !isUsbFull) {
    // 蓝牙未执行 Feature Report 0x05 前仅发 9 字节精简 0x01 报文
    if (reportId === 0x01 && view.byteLength >= 9) {
      const b0 = view.getUint8(4);
      const b1 = view.getUint8(5);
      const b2 = view.getUint8(6);
      return {
        transport: 'bluetooth',
        fullReport: false,
        needsFeatureReport05: true,
        sticks: {
          lx: normAxisByte(view.getUint8(0)),
          ly: normAxisByte(view.getUint8(1)),
          rx: normAxisByte(view.getUint8(2)),
          ry: normAxisByte(view.getUint8(3)),
        },
        triggers: {
          l2: view.getUint8(7) / 255,
          r2: view.getUint8(8) / 255,
        },
        buttons: {
          dpad: parseDpadHat(b0 & 0x0f),
          square: (b0 & 0x10) !== 0,
          cross: (b0 & 0x20) !== 0,
          circle: (b0 & 0x40) !== 0,
          triangle: (b0 & 0x80) !== 0,
          l1: (b1 & 0x01) !== 0,
          r1: (b1 & 0x02) !== 0,
          l2Btn: (b1 & 0x04) !== 0,
          r2Btn: (b1 & 0x08) !== 0,
          create: (b1 & 0x10) !== 0,
          options: (b1 & 0x20) !== 0,
          l3: (b1 & 0x40) !== 0,
          r3: (b1 & 0x80) !== 0,
          ps: (b2 & 0x01) !== 0,
          touchpadClick: (b2 & 0x02) !== 0,
          mute: (b2 & 0x04) !== 0,
        },
        gyro: { x: 0, y: 0, z: 0, pitchRate: 0, yawRate: 0, rollRate: 0 },
        accel: { x: 0, y: 0, z: 0 },
        touches: [
          { active: false, id: 0, x: 0, y: 0, normX: 0, normY: 0 },
          { active: false, id: 0, x: 0, y: 0, normX: 0, normY: 0 },
        ],
        battery: { levelPct: null, charging: false, full: false, rawState: 0 },
      };
    }
    return null;
  }

  const base = isBtFull ? 1 : 0;
  const b0 = view.getUint8(base + 7);
  const b1 = view.getUint8(base + 8);
  const b2 = view.getUint8(base + 9);

  const gx = view.getInt16(base + 15, true);
  const gy = view.getInt16(base + 17, true);
  const gz = view.getInt16(base + 19, true);
  const ax = view.getInt16(base + 21, true);
  const ay = view.getInt16(base + 23, true);
  const az = view.getInt16(base + 25, true);

  const touch0 = parseTouchPoint(view, base + 32);
  const touch1 = parseTouchPoint(view, base + 36);

  const batByte = view.getUint8(base + 52);
  const rawLevel = batByte & 0x0f;
  const rawState = (batByte >>> 4) & 0x0f;
  const full = rawState === 0x02;
  const charging = rawState === 0x01 || full;
  const levelPct = full ? 100 : Math.min(100, rawLevel * 10 + 5);

  return {
    transport: isBtFull ? 'bluetooth' : 'usb',
    fullReport: true,
    needsFeatureReport05: false,
    sticks: {
      lx: normAxisByte(view.getUint8(base + 0)),
      ly: normAxisByte(view.getUint8(base + 1)),
      rx: normAxisByte(view.getUint8(base + 2)),
      ry: normAxisByte(view.getUint8(base + 3)),
    },
    triggers: {
      l2: view.getUint8(base + 4) / 255,
      r2: view.getUint8(base + 5) / 255,
    },
    buttons: {
      dpad: parseDpadHat(b0 & 0x0f),
      square: (b0 & 0x10) !== 0,
      cross: (b0 & 0x20) !== 0,
      circle: (b0 & 0x40) !== 0,
      triangle: (b0 & 0x80) !== 0,
      l1: (b1 & 0x01) !== 0,
      r1: (b1 & 0x02) !== 0,
      l2Btn: (b1 & 0x04) !== 0,
      r2Btn: (b1 & 0x08) !== 0,
      create: (b1 & 0x10) !== 0,
      options: (b1 & 0x20) !== 0,
      l3: (b1 & 0x40) !== 0,
      r3: (b1 & 0x80) !== 0,
      ps: (b2 & 0x01) !== 0,
      touchpadClick: (b2 & 0x02) !== 0,
      mute: (b2 & 0x04) !== 0,
    },
    gyro: {
      x: gx,
      y: gy,
      z: gz,
      pitchRate: gx / 1024,
      yawRate: gy / 1024,
      rollRate: gz / 1024,
    },
    accel: { x: ax, y: ay, z: az },
    touches: [touch0, touch1],
    battery: { levelPct, charging, full, rawState },
  };
}

/* ==========================================================================
   5. Steam Input 启发式接管诊断（零私自杀进程，只提示排查指引）
   ========================================================================== */
export function isSonyGamepadId(idStr) {
  const s = String(idStr || '').toLowerCase();
  return s.includes('054c') || s.includes('dualsense') || s.includes('wireless controller') || s.includes('0ce6') || s.includes('0df2');
}

export function isVirtualXInputId(idStr) {
  const s = String(idStr || '').toLowerCase();
  return s.includes('xinput') || s.includes('xbox 360') || s.includes('045e') || s.includes('steam virtual');
}

export function detectSteamInputHeuristic({
  gamepads = [],
  hidConnected = false,
  recentSyntheticKbmCount = 0,
} = {}) {
  const active = Array.from(gamepads || []).filter(g => g && g.connected !== false);
  const hasSonyGamepad = active.some(g => isSonyGamepadId(g.id));
  const hasVirtualXInput = active.some(g => isVirtualXInputId(g.id));
  const reasons = [];

  if ((hasSonyGamepad || hidConnected) && hasVirtualXInput) {
    reasons.push('检测到 DualSense 与虚拟 XInput/Xbox 360 控制器并发映射（疑似 Steam Input 桌面/游戏配置接管）');
  }
  if (recentSyntheticKbmCount >= 2) {
    reasons.push('检测到手柄操作期间同步出现合成键鼠输入（疑似 Steam 桌面布局映射）');
  }

  return {
    suspected: reasons.length > 0,
    reasons,
    gamepadCount: active.length,
    hasSonyGamepad,
    hasVirtualXInput,
  };
}

export function detectHidTransport(device) {
  if (!device) return 'usb';
  if (device._mockTransport === 'bluetooth' || device._mockTransport === 'usb') {
    return device._mockTransport;
  }
  const collections = Array.isArray(device.collections) ? device.collections : [];
  for (const col of collections) {
    const outs = Array.isArray(col?.outputReports) ? col.outputReports : [];
    const ins = Array.isArray(col?.inputReports) ? col.inputReports : [];
    if (outs.some(r => r?.reportId === DUALSENSE_BT_REPORT_ID) || ins.some(r => r?.reportId === DUALSENSE_BT_REPORT_ID)) {
      return 'bluetooth';
    }
  }
  return 'usb';
}

/* ==========================================================================
   6. 浏览器 WebHID 驱动实例（单一合帧节流管线 + pagehide 清零）
   ========================================================================== */
export function createDualSenseDriver(options = {}) {
  const hidApi = options.hid !== undefined ? options.hid : (typeof navigator !== 'undefined' ? navigator.hid : null);
  const getGamepadsFn = options.getGamepads || (() => (typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : []));
  const targetWindow = options.targetWindow !== undefined ? options.targetWindow : (typeof window !== 'undefined' ? window : null);
  const minFlushIntervalMs = Math.max(8, Number(options.minFlushIntervalMs) || 16);

  let device = null;
  let transport = 'usb';
  let btSeq = 0;
  let dirty = false;
  let flushTimer = 0;
  let lastFlushTs = 0;
  let rumbleStopTimer = 0;
  let txCount = 0;
  let rxCount = 0;
  let lastTxReportId = null;
  let lastTxHex = '';
  let lastError = '';
  let feature05Unlocked = false;
  let lastInput = null;
  let recentSyntheticKbmCount = 0;
  let lastGamepadEventTs = 0;

  const outputState = {
    motorLeft: 0,
    motorRight: 0,
    r2: { preset: 'off', intensity: 1 },
    l2: { preset: 'off', intensity: 1 },
    lightbar: [240, 211, 114],
    playerLeds: { mode: 'count', count: 0, immediate: true },
    audioRouting: { enabled: false, headphoneVolume: 0, speakerVolume: 0, audioControl: 0 },
  };

  const inputListeners = new Set();
  const stateListeners = new Set();

  const isSupported = () => Boolean(hidApi && typeof hidApi.requestDevice === 'function');
  const isConnected = () => Boolean(device && device.opened);

  const emitState = () => {
    const snap = getState();
    for (const fn of stateListeners) {
      try { fn(snap); } catch { /* 隔离订阅者异常 */ }
    }
  };

  const handleInputReport = (event) => {
    rxCount += 1;
    lastGamepadEventTs = performance.now();
    const parsed = parseDualSenseInputReport(event.reportId, event.data);
    if (!parsed) return;
    if (parsed.needsFeatureReport05 && device?.opened && !feature05Unlocked) {
      feature05Unlocked = true;
      device.receiveFeatureReport?.(DUALSENSE_BT_FEATURE_UNLOCK_ID).catch(() => {});
    }
    lastInput = parsed;
    for (const fn of inputListeners) {
      try { fn(parsed); } catch { /* 隔离订阅者异常 */ }
    }
  };

  const sendPayload = async (reportObj) => {
    if (!device || !device.opened) return false;
    try {
      await device.sendReport(reportObj.reportId, reportObj.data);
      txCount += 1;
      lastTxReportId = reportObj.reportId;
      lastTxHex = bytesToHex(reportObj.data);
      lastFlushTs = performance.now();
      return true;
    } catch (err) {
      lastError = String(err?.message || err || 'sendReport failed');
      return false;
    }
  };

  const flushNow = async () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = 0;
    }
    if (!device || !device.opened) {
      dirty = false;
      return false;
    }
    dirty = false;
    const report = transport === 'bluetooth'
      ? buildBluetoothOutputReport(outputState, btSeq++)
      : buildUsbOutputReport(outputState);
    return sendPayload(report);
  };

  const scheduleFlush = () => {
    dirty = true;
    if (!device || !device.opened) return;
    const now = performance.now();
    const elapsed = now - lastFlushTs;
    if (elapsed >= minFlushIntervalMs && !flushTimer) {
      flushNow();
      return;
    }
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = 0;
        if (dirty) flushNow();
      }, Math.max(2, minFlushIntervalMs - elapsed));
    }
  };

  const clearAllEffects = async () => {
    if (rumbleStopTimer) {
      clearTimeout(rumbleStopTimer);
      rumbleStopTimer = 0;
    }
    outputState.motorLeft = 0;
    outputState.motorRight = 0;
    outputState.r2 = { preset: 'off', intensity: 1 };
    outputState.l2 = { preset: 'off', intensity: 1 };
    outputState.playerLeds = { mode: 'count', count: 0, immediate: true };
    if (!device || !device.opened) return false;
    const zeroReport = buildZeroResetOutputReport(transport, btSeq++);
    return sendPayload(zeroReport);
  };

  const attachDevice = async (dev) => {
    if (!dev) return false;
    if (device && device !== dev) {
      await disconnect();
    }
    device = dev;
    transport = detectHidTransport(dev);
    feature05Unlocked = false;
    lastError = '';
    if (!dev.opened) {
      await dev.open();
    }
    if (transport === 'bluetooth' && typeof dev.receiveFeatureReport === 'function') {
      try {
        await dev.receiveFeatureReport(DUALSENSE_BT_FEATURE_UNLOCK_ID);
        feature05Unlocked = true;
      } catch {
        // 部分浏览器或虚拟蓝牙句柄不支持 feature report 时保持兼容降级
      }
    }
    dev.addEventListener?.('inputreport', handleInputReport);
    emitState();
    await flushNow();
    return true;
  };

  const requestConnect = async () => {
    if (!isSupported()) {
      lastError = '当前浏览器不支持 WebHID API';
      emitState();
      return false;
    }
    try {
      const devices = await hidApi.requestDevice({ filters: DUALSENSE_HID_FILTERS });
      if (!devices || !devices.length) return false;
      return await attachDevice(devices[0]);
    } catch (err) {
      lastError = String(err?.message || err || 'WebHID 授权已取消');
      emitState();
      return false;
    }
  };

  const tryReconnect = async () => {
    if (!isSupported() || typeof hidApi.getDevices !== 'function') return false;
    try {
      const devices = await hidApi.getDevices();
      const matched = (devices || []).find(
        d => d && d.vendorId === SONY_VENDOR_ID && (d.productId === DUALSENSE_PRODUCT_ID || d.productId === DUALSENSE_EDGE_PRODUCT_ID),
      );
      if (!matched) return false;
      return await attachDevice(matched);
    } catch (err) {
      lastError = String(err?.message || err || '静默重连失败');
      return false;
    }
  };

  const disconnect = async () => {
    if (!device) return;
    const prev = device;
    try {
      await clearAllEffects();
    } catch {
      // 忽略断开瞬间清零异常
    }
    prev.removeEventListener?.('inputreport', handleInputReport);
    try {
      if (prev.opened) await prev.close();
    } catch {
      // 忽略关闭异常
    }
    device = null;
    lastInput = null;
    emitState();
  };

  const onHidDisconnect = (e) => {
    if (e?.device && e.device === device) {
      device.removeEventListener?.('inputreport', handleInputReport);
      device = null;
      lastInput = null;
      emitState();
    }
  };

  const onPageHide = () => {
    // 同步触发离页清零，避免手柄残留上局扳机硬锁
    if (device && device.opened) {
      const zeroReport = buildZeroResetOutputReport(transport, btSeq++);
      try {
        device.sendReport(zeroReport.reportId, zeroReport.data);
      } catch {
        // 离页静默兜底
      }
    }
  };

  const onSyntheticKbmProbe = () => {
    if (lastGamepadEventTs > 0 && performance.now() - lastGamepadEventTs < 40) {
      recentSyntheticKbmCount = Math.min(10, recentSyntheticKbmCount + 1);
    }
  };

  hidApi?.addEventListener?.('disconnect', onHidDisconnect);
  targetWindow?.addEventListener?.('pagehide', onPageHide);
  targetWindow?.addEventListener?.('beforeunload', onPageHide);
  targetWindow?.addEventListener?.('keydown', onSyntheticKbmProbe, { passive: true });

  const setR2Trigger = (spec) => {
    outputState.r2 = typeof spec === 'string' ? { preset: spec, intensity: 1 } : { ...(spec || { preset: 'off' }) };
    scheduleFlush();
  };

  const setL2Trigger = (spec) => {
    outputState.l2 = typeof spec === 'string' ? { preset: spec, intensity: 1 } : { ...(spec || { preset: 'off' }) };
    scheduleFlush();
  };

  const setLightbar = (r, g, b) => {
    if (typeof r === 'string') {
      outputState.lightbar = parseHexRgb(r);
    } else {
      outputState.lightbar = [clampInt(r, 0, 255), clampInt(g, 0, 255), clampInt(b, 0, 255)];
    }
    scheduleFlush();
  };

  const setPlayerLeds = (spec) => {
    outputState.playerLeds = typeof spec === 'number'
      ? { mode: 'mask', mask: spec, immediate: true }
      : { ...(spec || { mode: 'count', count: 0 }) };
    scheduleFlush();
  };

  const setRumble = (left, right, durationMs = 0) => {
    if (rumbleStopTimer) {
      clearTimeout(rumbleStopTimer);
      rumbleStopTimer = 0;
    }
    outputState.motorLeft = clampInt(left <= 1 && left > 0 ? left * 255 : left, 0, 255);
    outputState.motorRight = clampInt(right <= 1 && right > 0 ? right * 255 : right, 0, 255);
    scheduleFlush();
    if (durationMs > 0 && (outputState.motorLeft > 0 || outputState.motorRight > 0)) {
      rumbleStopTimer = setTimeout(() => {
        rumbleStopTimer = 0;
        outputState.motorLeft = 0;
        outputState.motorRight = 0;
        scheduleFlush();
      }, durationMs);
    }
  };

  const pulseRumble = (left, right, durationMs = 95) => {
    setRumble(left, right, Math.max(25, Number(durationMs) || 95));
  };

  const setAudioRouting = (spec = {}) => {
    outputState.audioRouting = {
      enabled: Boolean(spec.enabled),
      headphoneVolume: clampInt(spec.headphoneVolume ?? 0, 0, 127),
      speakerVolume: clampInt(spec.speakerVolume ?? 0, 0, 100),
      audioControl: clampInt(spec.audioControl ?? 0, 0, 255),
    };
    scheduleFlush();
  };

  function getDiagnostics() {
    const gamepads = getGamepadsFn() || [];
    const steam = detectSteamInputHeuristic({
      gamepads,
      hidConnected: isConnected(),
      recentSyntheticKbmCount,
    });
    const connected = isConnected();
    const hasAnyGamepad = steam.gamepadCount > 0;

    let tier = 'none';
    if (steam.suspected && !connected) {
      tier = 'steam_conflict';
    } else if (connected && transport === 'bluetooth') {
      tier = 'tier2_bt';
    } else if (connected) {
      tier = 'tier2_usb';
    } else if (steam.suspected) {
      tier = 'steam_conflict';
    } else if (hasAnyGamepad) {
      tier = 'tier1_pending_hid';
    }

    return {
      supported: isSupported(),
      connected,
      tier,
      transport: connected ? transport : 'none',
      productName: device?.productName || '',
      productId: device?.productId ?? null,
      isEdge: device?.productId === DUALSENSE_EDGE_PRODUCT_ID,
      feature05Unlocked,
      battery: lastInput?.battery || { levelPct: null, charging: false, full: false, rawState: 0 },
      steam,
      txCount,
      rxCount,
      lastTxReportId,
      lastTxHex,
      lastError,
    };
  }

  function getState() {
    return {
      ...getDiagnostics(),
      output: {
        motorLeft: outputState.motorLeft,
        motorRight: outputState.motorRight,
        r2: { ...outputState.r2 },
        l2: { ...outputState.l2 },
        lightbar: [...outputState.lightbar],
        playerLeds: { ...outputState.playerLeds },
      },
      lastInput,
    };
  }

  const destroy = () => {
    if (flushTimer) clearTimeout(flushTimer);
    if (rumbleStopTimer) clearTimeout(rumbleStopTimer);
    onPageHide();
    hidApi?.removeEventListener?.('disconnect', onHidDisconnect);
    targetWindow?.removeEventListener?.('pagehide', onPageHide);
    targetWindow?.removeEventListener?.('beforeunload', onPageHide);
    targetWindow?.removeEventListener?.('keydown', onSyntheticKbmProbe);
    device?.removeEventListener?.('inputreport', handleInputReport);
    inputListeners.clear();
    stateListeners.clear();
  };

  return Object.freeze({
    isSupported,
    isConnected,
    requestConnect,
    tryReconnect,
    disconnect,
    setR2Trigger,
    setL2Trigger,
    setLightbar,
    setPlayerLeds,
    setRumble,
    pulseRumble,
    setAudioRouting,
    clearAllEffects,
    flushNow,
    getState,
    getDiagnostics,
    onInput: (fn) => {
      if (typeof fn === 'function') inputListeners.add(fn);
      return () => inputListeners.delete(fn);
    },
    onStateChange: (fn) => {
      if (typeof fn === 'function') stateListeners.add(fn);
      return () => stateListeners.delete(fn);
    },
    destroy,
  });
}

let sharedDriverSingleton = null;

export function getSharedDualSenseDriver() {
  if (!sharedDriverSingleton) {
    sharedDriverSingleton = createDualSenseDriver();
  }
  return sharedDriverSingleton;
}
