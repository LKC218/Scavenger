/**
 * 空运与脱钩音效对比试听台（Rotor + Tiltrotor + Fixed-Wing Airdrop）静态配置、实录资产索引与工况映射。
 * - 将原 旋翼运输音效对比试听.html 中的大数据表解耦为独立 ESM，满足 frontend-arch-v1 架构门禁。
 */

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, Number(v) || 0));
}

/**
 * 正式库实录衍生素材清单（全部经由 trimAudioBuffer 切除 FMOD 前置静音段后用于切片混编）。
 * inPublicManifest=true 表示已存在 public/assets/audio/runtime-audio-manifest.json（可直接随正式版发布）；
 * false 表示当前位于 local-data 正式库 revision 8（/media/<sha256>.ogg 可试听，若转正需同步进 manifest）。
 */
export const REAL_AUDIO_INGREDIENTS = Object.freeze({
  BA_DropBomb: {
    key: 'BA_DropBomb',
    label: 'BA_DropBomb · 投弹架重锁解脱',
    url: '/media/7edd062e56362a807bee12c9dadaf0547170429361404413523dc67ad6c62b6a.ogg',
    inPublicManifest: true,
    leadTrimSec: 0.171,
    activeDurSec: 0.718,
    sliceStartSec: 0.0,
    sliceDurSec: 0.34,
    note: '切掉 171ms 前置静音后，0.00s 起音即厚重炸弹挂架机械解扣“咔咚”+ 0.20s 二次回弹',
  },
  BA_Chaff_Trap: {
    key: 'BA_Chaff_Trap',
    label: 'BA_Chaff_Trap · 干脆气动弹出瞬态',
    url: '/media/593bd85aa489ec55b4a0bba92a0776a959072159395ce1c8e85e56e16dbee2be.ogg',
    inPublicManifest: true,
    leadTrimSec: 0.169,
    activeDurSec: 1.179,
    sliceStartSec: 0.0,
    sliceDurSec: 0.048,
    note: '仅截取前 48ms 弹出脆响（避开 150ms 后的火药嘶嘶尾音），适合做零正弦锁舌瞬态',
  },
  Turret_Impact_Light: {
    key: 'Turret_Impact_Light',
    label: 'Turret_Impact_Light · 重金属冲击咬合',
    url: '/media/3517335b6c125771a613444dace1a7b6920d0b56f7489fed6db433d075251193.ogg',
    inPublicManifest: false,
    leadTrimSec: 0.234,
    activeDurSec: 3.99,
    sliceStartSec: 0.0,
    sliceDurSec: 0.14,
    note: '截取前 140ms 金属冲击碰撞并经 LPF 2200Hz 修圆，赋予重型吊钩钢架重量感',
  },
  SFX_BulletShell_Drop: {
    key: 'SFX_BulletShell_Drop',
    label: 'SFX_BulletShell_Drop · 金属销轴清脆磕碰',
    url: '/media/a09a928f669bace68352ee533c85b18a838586cc699d11ac16fb2ff299d8c3da.ogg',
    inPublicManifest: false,
    leadTrimSec: 0.171,
    activeDurSec: 1.093,
    sliceStartSec: 0.0,
    sliceDurSec: 0.08,
    note: '真金属弹壳短敲击（+10dB 提亮增益），替代 V1 正弦高音提供真实钢销脱扣脆点',
  },
  BA_TurnHydraulic_Mechanic: {
    key: 'BA_TurnHydraulic_Mechanic',
    label: 'BA_TurnHydraulic_Mechanic · 液压伺服作动',
    url: '/media/7f60ae5d7144492f7df876a7368718bf5772b8a345ec5f8625c67fa24bd673cb.ogg',
    inPublicManifest: false,
    leadTrimSec: 0.211,
    activeDurSec: 8.024,
    sliceStartSec: 0.0,
    sliceDurSec: 1.65,
    note: '8s 稳定机械液压作动实录，供 V-22 短舱 1.85s 双向倾转与 MH-47G 尾舱液压滑轨复用',
  },
  SFX_Afterburner: {
    key: 'SFX_Afterburner',
    label: 'SFX_Afterburner · 加力/喷流扫频气浪',
    url: '/media/e9aaf2cbc9d51f67c0842f4fb296f49e07b55e52fbc04a2d33d10227eeb2b7fb.ogg',
    inPublicManifest: true,
    leadTrimSec: 0.369,
    activeDurSec: 6.802,
    sliceStartSec: 0.0,
    sliceDurSec: 1.45,
    note: '切掉 369ms 前置静音后，用于 V-22 喷流倾转呼啸与 C-17 拉起爬升气浪',
  },
  US_C17_Turbine_NPC_TakeOff: {
    key: 'US_C17_Turbine_NPC_TakeOff',
    label: 'US_C17_Turbine_NPC_TakeOff · C-17 起飞攀升涡扇',
    url: '/media/495abc550db1c112d1b9c108a087d4a2735dd27662f186d319a9b5d822d7c8b2.ogg',
    inPublicManifest: false,
    leadTrimSec: 0.21,
    activeDurSec: 8.065,
    sliceStartSec: 0.0,
    sliceDurSec: 3.2,
    note: '真实 C-17 重型四发涡扇爬升实录，用于 C-17 空投完成抛伞攀升（airdrop_egress）试听对照',
  },
});

export const MODELS = [
  { slug: 'US_CH53K', label: 'CH-53K', sub: '长索重吊', kind: 'heli', tier: 'ch53', deliveryMode: 'long_sling', isTilt: false, isFixedWing: false, sourceName: 'RU_CH53_Rotor' },
  { slug: 'US_CH53', label: 'CH-53E', sub: '长索重吊', kind: 'heli', tier: 'ch53', deliveryMode: 'long_sling', isTilt: false, isFixedWing: false, sourceName: 'RU_CH53_Rotor' },
  { slug: 'US_Ch47', label: 'CH-47F', sub: '双钩外挂', kind: 'heli', tier: 'ch47', deliveryMode: 'dual_hook_sling', isTilt: false, isFixedWing: false, sourceName: 'US_Chenook_Rotor' },
  { slug: 'US_MH47', label: 'MH-47G', sub: '特战机降', kind: 'heli', tier: 'ch47', deliveryMode: 'specops_ramp', isTilt: false, isFixedWing: false, sourceName: 'US_Chenook_Rotor' },
  { slug: 'US_MV-22_b', label: 'MV-22B', sub: '倾转旋翼', kind: 'heli', tier: 'v22', deliveryMode: 'tiltrotor_hover', isTilt: true, isFixedWing: false, sourceName: 'US_V-22_Osprey_Rotor' },
  { slug: 'US_CV-22_b', label: 'CV-22B', sub: '特战鱼鹰', kind: 'heli', tier: 'v22', deliveryMode: 'tiltrotor_hover', isTilt: true, isFixedWing: false, sourceName: 'US_V-22_Osprey_Rotor' },
  { slug: 'US_C17_GLOBEMASTER', label: 'C-17A', sub: '重型空投', kind: 'fixed_wing', tier: 'c17', deliveryMode: 'airdrop_heavy', isTilt: false, isFixedWing: true, sourceName: 'US_C17_Turbine' },
  { slug: 'US_C130_SuperHercules', label: 'C-130J', sub: '涡桨伞降', kind: 'fixed_wing', tier: 'c130', deliveryMode: 'airdrop_medium', isTilt: false, isFixedWing: true, sourceName: 'US_AC-130' },
];

export const ROTOR_STATES = [
  { id: 'rotor_approach', label: '进场巡航' },
  { id: 'rotor_flare', label: '拉平减速' },
  { id: 'rotor_hover_deliver', label: '悬停吊放' },
  { id: 'rotor_egress', label: '脱离拉起' },
];

export const TILT_STATES = [
  { id: 'tiltrotor_cruise', label: '涡桨平飞' },
  { id: 'tiltrotor_transition', label: '短舱倾转' },
  { id: 'tiltrotor_hover_deliver', label: '悬停投放' },
  { id: 'tiltrotor_egress', label: '加速脱离' },
];

export const FIXED_WING_STATES = [
  { id: 'airdrop_approach', label: '低空进场投送' },
  { id: 'airdrop_drop_pass', label: '开舱抛伞瞬间' },
  { id: 'airdrop_egress', label: '大推力爬升脱离' },
];

export const MISSIONS = [
  {
    id: 'mission_ch53k',
    slug: 'US_CH53K',
    kind: 'heli',
    title: 'CH-53K · 18m 长索重吊（接地 + 脱钩）',
    sub: '进场(2.6s) → 拉平(2.2s) → 悬停降落(接地沉顿 + 弹脱)(4.6s) → 脱离(3.2s)',
    totalSec: 12.6,
    stages: [
      { start: 0.0, end: 2.6, fs: 'rotor_approach', label: '进场巡航', throttle: 0.78, downwash: 0.15, tiltDeg: 0 },
      { start: 2.6, end: 4.8, fs: 'rotor_flare', label: '抬头拉平', throttle: 0.62, downwash: 0.60, tiltDeg: 0 },
      {
        start: 4.8,
        end: 9.4,
        fs: 'rotor_hover_deliver',
        label: '悬停贴地 → 接地沉顿 → 弹脱',
        throttle: 0.68,
        downwash: 0.94,
        tiltDeg: 0,
        events: [
          { at: 6.2, type: 'touchdown_heavy' },
          { at: 6.95, type: 'sling_ch53' },
        ],
      },
      { start: 9.4, end: 12.6, fs: 'rotor_egress', label: '甩尾脱离', throttle: 0.95, downwash: 0.12, tiltDeg: 0 },
    ],
  },
  {
    id: 'mission_ch47f',
    slug: 'US_Ch47',
    kind: 'heli',
    title: 'CH-47F · 双钩依次接地与连脱',
    sub: '进场(2.4s) → 拉平(2.2s) → 悬停双车着地 + 双钩连脱(5.0s) → 脱离(3.0s)',
    totalSec: 12.6,
    stages: [
      { start: 0.0, end: 2.4, fs: 'rotor_approach', label: '进场巡航', throttle: 0.76, downwash: 0.12, tiltDeg: 0 },
      { start: 2.4, end: 4.6, fs: 'rotor_flare', label: '抬头拉平', throttle: 0.60, downwash: 0.56, tiltDeg: 0 },
      {
        start: 4.6,
        end: 9.6,
        fs: 'rotor_hover_deliver',
        label: '前车着地解钩 + 后车着地解钩',
        throttle: 0.66,
        downwash: 0.88,
        tiltDeg: 0,
        events: [
          { at: 5.9, type: 'touchdown_medium' },
          { at: 6.45, type: 'sling_ch47_double' },
        ],
      },
      { start: 9.6, end: 12.6, fs: 'rotor_egress', label: '拉起脱离', throttle: 0.94, downwash: 0.10, tiltDeg: 0 },
    ],
  },
  {
    id: 'mission_mh47g',
    slug: 'US_MH47',
    kind: 'heli',
    title: 'MH-47G · 特战贴地机降（液压尾舱）',
    sub: '突入(2.4s) → 拉平(2.0s) → 放尾舱 + 前后轮双顿(4.4s) → 脱离(2.8s)',
    totalSec: 11.6,
    stages: [
      { start: 0.0, end: 2.4, fs: 'rotor_approach', label: '低空突入', throttle: 0.80, downwash: 0.18, tiltDeg: 0 },
      { start: 2.4, end: 4.4, fs: 'rotor_flare', label: '贴地拉平', throttle: 0.58, downwash: 0.65, tiltDeg: 0 },
      {
        start: 4.4,
        end: 8.8,
        fs: 'rotor_hover_deliver',
        label: '贴地悬停 + 液压尾舱放车',
        throttle: 0.64,
        downwash: 0.96,
        tiltDeg: 0,
        events: [{ at: 5.7, type: 'ramp_mh47' }],
      },
      { start: 8.8, end: 11.6, fs: 'rotor_egress', label: '极速脱离', throttle: 0.96, downwash: 0.14, tiltDeg: 0 },
    ],
  },
  {
    id: 'mission_mv22',
    slug: 'US_MV-22_b',
    kind: 'heli',
    title: 'MV-22B · 鱼鹰双向倾转投放',
    sub: '涡桨平飞(2.2s) → 0°→90°倾转(2.6s) → 接地脱钩(4.0s) → 90°→0°加速(4.0s)',
    totalSec: 12.8,
    stages: [
      { start: 0.0, end: 2.2, fs: 'tiltrotor_cruise', label: '高速涡桨平飞', throttle: 0.88, downwash: 0.0, tiltDeg: 0 },
      {
        start: 2.2,
        end: 4.8,
        fs: 'tiltrotor_transition',
        label: '短舱倾转 0°→90°',
        throttle: 0.72,
        downwash: 0.45,
        tiltDeg: 58,
        events: [{ at: 2.3, type: 'tilt_to_hover' }],
      },
      {
        start: 4.8,
        end: 8.8,
        fs: 'tiltrotor_hover_deliver',
        label: '垂直悬停 + 接地脱钩',
        throttle: 0.64,
        downwash: 0.90,
        tiltDeg: 90,
        events: [
          { at: 6.0, type: 'touchdown_medium' },
          { at: 6.65, type: 'sling_v22' },
        ],
      },
      {
        start: 8.8,
        end: 12.8,
        fs: 'tiltrotor_egress',
        label: '回转 90°→0° 加速脱离',
        throttle: 0.96,
        downwash: 0.15,
        tiltDeg: 18,
        events: [{ at: 8.9, type: 'tilt_to_cruise' }],
      },
    ],
  },
  {
    id: 'mission_c17',
    slug: 'US_C17_GLOBEMASTER',
    kind: 'fixed_wing',
    title: 'C-17A · 重型低空伞降 + 起飞推力脱离',
    sub: '低空进场(3.0s) → 货盘脱钩开伞(3.2s) → 反推/重砸着陆(2.2s) → 满推爬升(3.6s)',
    totalSec: 12.0,
    stages: [
      { start: 0.0, end: 3.0, fs: 'airdrop_approach', label: '低空平稳进场', throttle: 0.65, downwash: 0, tiltDeg: 0 },
      {
        start: 3.0,
        end: 6.2,
        fs: 'airdrop_drop_pass',
        label: '货盘滑出 → 开主伞',
        throttle: 0.72,
        downwash: 0,
        tiltDeg: 0,
        events: [{ at: 3.2, type: 'airdrop_release_c17' }],
      },
      {
        start: 6.2,
        end: 8.4,
        fs: 'airdrop_drop_pass',
        label: '反推扫尘 + 货盘着陆切伞',
        throttle: 0.80,
        downwash: 0,
        tiltDeg: 0,
        events: [{ at: 6.4, type: 'touchdown_heavy' }],
      },
      {
        start: 8.4,
        end: 12.0,
        fs: 'airdrop_egress',
        label: '满推爬升脱离 (NPC_TakeOff)',
        throttle: 0.96,
        downwash: 0,
        tiltDeg: 0,
        events: [{ at: 8.45, type: 'c17_takeoff_climb' }],
      },
    ],
  },
  {
    id: 'mission_c130',
    slug: 'US_C130_SuperHercules',
    kind: 'fixed_wing',
    title: 'C-130J · 涡桨连投伞降流程',
    sub: '涡桨巡航(2.6s) → 双件连投脱钩(3.2s) → 接地切伞(2.0s) → 爬升脱离(3.2s)',
    totalSec: 11.0,
    stages: [
      { start: 0.0, end: 2.6, fs: 'airdrop_approach', label: '涡桨低空进入', throttle: 0.68, downwash: 0, tiltDeg: 0 },
      {
        start: 2.6,
        end: 5.8,
        fs: 'airdrop_drop_pass',
        label: '双件连投 + 主伞充气',
        throttle: 0.74,
        downwash: 0,
        tiltDeg: 0,
        events: [{ at: 2.8, type: 'airdrop_release_c130' }],
      },
      {
        start: 5.8,
        end: 7.8,
        fs: 'airdrop_drop_pass',
        label: '载具落地沉顿',
        throttle: 0.80,
        downwash: 0,
        tiltDeg: 0,
        events: [{ at: 6.0, type: 'touchdown_medium' }],
      },
      { start: 7.8, end: 11.0, fs: 'airdrop_egress', label: '涡桨增距爬升', throttle: 0.96, downwash: 0, tiltDeg: 0 },
    ],
  },
];

export const SCHEME_LABELS = {
  '0': '0 现役 V1 基线',
  A: 'A 实录重装机械混编 (推荐)',
  B: 'B 重工双顿震撼增强',
  C: 'C 干脆战术短扣 (纯公共资产保底)',
};

export const EVENT_CARDS = [
  {
    id: 'sling',
    title: '1. 吊钩弹脱（零正弦门铃味 + 接地沉顿两段式）',
    note: '0 现役：纯正弦高音门铃感 + 无接地音 ｜ A/B/C：先接地沉顿，再以去静音实录 BA_DropBomb + 金属销轴/卡扣瞬态完成零音调机械弹脱',
    variants: [
      { k: 'primary', label: 'CH-53 接地→单重钩' },
      { k: 'double', label: 'CH-47 接地→双钩连脱' },
      { k: 'unhook_only', label: '仅听纯脱钩瞬间' },
    ],
  },
  {
    id: 'touchdown',
    title: '2. 载具接地沉顿（修复 slack 阶段静音空洞）',
    note: '0 现役：零音效（静默落尘） ｜ A/B/C：低频轮胎/履带悬挂压缩 + 沙土颗粒闷响（无正弦音调）',
    variants: [
      { k: 'heavy', label: '重装坦克/步战着地' },
      { k: 'medium', label: '轻车双顿弹跳' },
    ],
  },
  {
    id: 'ramp',
    title: '3. MH-47G 尾舱液压放车',
    note: '0 现役：180Hz 正弦导轨 + 单顿 ｜ A/B/C：实录 BA_TurnHydraulic_Mechanic 液压滑道 + 低通锁扣 + 前后轮双顿着地',
    variants: [{ k: 'primary', label: '贴地液压放车' }],
  },
  {
    id: 'tilt',
    title: '4. V-22 鱼鹰短舱双向倾转切态',
    note: '0 现役：截 0.23s 太短促且方向参数错配 ｜ A/B/C：1.85s 实录液压伺服上下扫频 + 喷流切角 + 机械锁止（切悬停 vs 切平飞听感分明）',
    variants: [
      { k: 'to_hover', label: '0°→90° 切悬停' },
      { k: 'to_cruise', label: '90°→0° 切平飞' },
    ],
  },
  {
    id: 'downwash',
    title: '5. 旋翼贴地扫尘下洗气流循环',
    note: '0 现役：5Hz 机械脉动统一音色 ｜ A/B/C：CH-53(14Hz) / CH-47(11Hz) / V-22(22Hz) 差异脉动与非周期阵风',
    variants: [
      { k: 'ch53', label: 'CH-53 重型下洗' },
      { k: 'ch47', label: 'CH-47 双旋翼' },
      { k: 'v22', label: 'V-22 高速喷流' },
    ],
  },
  {
    id: 'airdrop_fw',
    title: '6. C-17A / C-130J 固定翼空投抛伞与爬升推力',
    note: '0 现役：仅循环倍速微调 ｜ A/B/C：叠入 C-17 起飞推力实录 (US_C17_Turbine_NPC_TakeOff) 与去静音抛伞机械释放',
    variants: [
      { k: 'c17_drop', label: 'C-17 开舱抛伞 + 爬升' },
      { k: 'c130_drop', label: 'C-130 涡桨连投' },
    ],
  },
];

export const MIX_LEGACY_VOICES = [
  { label: 'CH-53K #1 (运输)', slug: 'US_CH53K', gain: 0.44, lpf: 2400, color: '#f06565' },
  { label: 'CH-47F #2 (运输)', slug: 'US_Ch47', gain: 0.42, lpf: 4200, color: '#f06565' },
  { label: 'MV-22B #3 (运输)', slug: 'US_MV-22_b', gain: 0.42, lpf: 5600, color: '#f06565' },
  { label: 'C-17 #4 (重型伞降)', slug: 'US_C17_GLOBEMASTER', gain: 0.4, lpf: 3600, color: '#f06565' },
  { label: 'C-130 #5 (涡桨伞降)', slug: 'US_C130_SuperHercules', gain: 0.38, lpf: 3400, color: '#f06565' },
  { label: 'M1A2 / AH-64 / F-16', slug: null, gain: 0.0, lpf: 0, color: '#465063' },
];

export function getModelMeta(slug) {
  return MODELS.find((m) => m.slug === slug) || MODELS[0];
}

function computeV1BaselineMotion(slug, fs, { tiltDeg, throttle, downwash, meta }) {
  const isCh53 = meta.tier === 'ch53';
  const isMh47 = slug === 'US_MH47';
  const isCv22 = slug === 'US_CV-22_b';
  const rateMul = isCh53 ? 0.98 : isMh47 ? 1.01 : 1.0;
  const lpfOff = isCh53 ? -450 : isMh47 ? 200 : 0;
  const gainB = isCh53 ? 0.02 : isMh47 ? 0.01 : 0;
  if (meta.isFixedWing) {
    if (fs === 'airdrop_egress') return { name: '抛伞爬升(V1)', gain: 0.56, rate: 1.13, filterHz: 4950, downwashMix: 0 };
    return { name: '低空投送(V1)', gain: 0.37, rate: 0.98, filterHz: 3100, downwashMix: 0 };
  }
  const dwMix = fs.includes('hover') ? 0.78 : fs.includes('flare') ? 0.42 : 0.0;
  if (fs === 'rotor_approach') return { name: '旋翼进场(V1)', gain: 0.41 + gainB, rate: 1.01 * rateMul, filterHz: 8600 + lpfOff, downwashMix: dwMix };
  if (fs === 'rotor_flare') return { name: '旋翼拉平(V1)', gain: 0.50 + gainB + downwash * 0.04, rate: (0.94 - downwash * 0.03) * rateMul, filterHz: 4600 + lpfOff - downwash * 500, downwashMix: dwMix };
  if (fs === 'rotor_hover_deliver') return { name: '悬停吊放(V1)', gain: 0.56 + gainB + downwash * 0.06, rate: (0.90 + (throttle - 0.5) * 0.04) * rateMul, filterHz: 2850 + lpfOff - downwash * 450, downwashMix: dwMix };
  if (fs === 'rotor_egress') return { name: '旋翼脱离(V1)', gain: 0.48 + gainB, rate: 1.09 * rateMul, filterHz: 9800 + lpfOff, downwashMix: dwMix };
  const tNorm = clamp(tiltDeg / 90, 0, 1);
  if (fs === 'tiltrotor_cruise') return { name: '倾转平飞(V1)', gain: 0.43 + (isCv22 ? 0.01 : 0), rate: 1.12 - tNorm * 0.08, filterHz: 10800 - tNorm * 3200, downwashMix: dwMix };
  if (fs === 'tiltrotor_transition') return { name: '倾转切态(V1)', gain: 0.46 + tNorm * 0.08, rate: 1.08 - tNorm * 0.14, filterHz: 9200 - tNorm * 5400, downwashMix: dwMix };
  if (fs === 'tiltrotor_hover_deliver') return { name: '倾转悬停(V1)', gain: 0.55 + downwash * 0.06, rate: 0.91 - downwash * 0.03 + (1 - tNorm) * 0.08, filterHz: 3100 - downwash * 500 + (1 - tNorm) * 1800, downwashMix: dwMix };
  return { name: '倾转脱离(V1)', gain: 0.51 + (isCv22 ? 0.01 : 0), rate: 1.14 - tNorm * 0.07, filterHz: 10400 - tNorm * 2200, downwashMix: dwMix };
}

/**
 * 对比 0 (现役 V1) 与 A/B/C 优化方案的引擎参数计算器（覆盖旋翼、倾转旋翼与固定翼空运）。
 */
export function computeCandidateMotion(scheme, slug, fs, opts = {}) {
  const meta = getModelMeta(slug);
  const tiltDeg = Number.isFinite(opts.tiltDeg)
    ? clamp(opts.tiltDeg, 0, 90)
    : (fs === 'tiltrotor_cruise' ? 0 : fs === 'tiltrotor_hover_deliver' ? 90 : fs === 'tiltrotor_egress' ? 18 : 45);
  const tiltNorm = clamp(tiltDeg / 90, 0, 1);
  const throttle = Number.isFinite(opts.throttle)
    ? clamp(opts.throttle, 0, 1)
    : (fs.includes('egress') ? 0.95 : fs.includes('cruise') ? 0.85 : fs.includes('hover') ? 0.65 : 0.72);
  const downwash = Number.isFinite(opts.downwash)
    ? clamp(opts.downwash, 0, 1)
    : (fs.includes('hover') ? 0.88 : fs.includes('flare') ? 0.55 : fs.includes('transition') ? 0.42 : 0.12);

  if (scheme === '0') {
    return computeV1BaselineMotion(slug, fs, { tiltDeg, throttle, downwash, meta });
  }

  const gainMul = scheme === 'B' ? 1.12 : scheme === 'C' ? 0.84 : 1.0;
  const lpfMul = scheme === 'B' ? 0.88 : scheme === 'C' ? 1.14 : 1.0;
  const dwMul = scheme === 'B' ? 1.35 : scheme === 'C' ? 0.58 : 1.0;

  if (meta.isFixedWing) {
    const isC17 = meta.tier === 'c17';
    let name = '低空空投进场';
    let gain = isC17 ? 0.42 : 0.39;
    let rate = 1.0;
    let filterHz = isC17 ? 4200 : 4600;

    if (fs === 'airdrop_drop_pass') {
      name = '开舱抛伞投送';
      gain = isC17 ? 0.48 : 0.45;
      rate = 0.97 + (throttle - 0.6) * 0.08;
      filterHz = isC17 ? 5100 : 5400;
    } else if (fs === 'airdrop_egress') {
      name = '满推爬升脱离';
      gain = isC17 ? 0.58 : 0.54;
      rate = 1.12;
      filterHz = isC17 ? 6400 : 6200;
    }
    return {
      name,
      gain: Number(clamp(gain * gainMul, 0.12, 0.78).toFixed(3)),
      rate: Number(clamp(rate, 0.8, 1.24).toFixed(3)),
      filterHz: Math.round(clamp(filterHz * lpfMul, 1500, 14000)),
      downwashMix: 0,
    };
  }

  const isCh53 = meta.tier === 'ch53';
  const isMh47 = slug === 'US_MH47';
  const isCv22 = slug === 'US_CV-22_b';
  const lpfShift = isCh53 ? -380 : isMh47 ? 260 : isCv22 ? 220 : 0;
  const rateShift = isCh53 ? -0.015 : isMh47 ? 0.012 : isCv22 ? 0.01 : 0;

  let name = '悬停吊放';
  let gain = 0.56;
  let rate = 0.98;
  let filterHz = 5200;
  let dwTarget = downwash;

  if (fs === 'rotor_approach') {
    name = '旋翼进场';
    gain = 0.44 + (isCh53 ? 0.02 : 0);
    rate = 1.0 + (throttle - 0.5) * 0.03 + rateShift;
    filterHz = 9100 + lpfShift;
    dwTarget = 0.1;
  } else if (fs === 'rotor_flare') {
    name = 'BVI 拉平拍击';
    gain = 0.57 + (isCh53 ? 0.02 : 0);
    rate = 0.985 + rateShift;
    filterHz = 7100 + lpfShift;
    dwTarget = 0.55;
  } else if (fs === 'rotor_hover_deliver') {
    name = '悬停重吊/机降';
    gain = 0.6 + (isCh53 ? 0.02 : 0);
    rate = 0.97 + rateShift;
    filterHz = 5050 + lpfShift;
    dwTarget = 0.92;
  } else if (fs === 'rotor_egress') {
    name = '甩尾拉起脱离';
    gain = 0.51;
    rate = 1.065 + rateShift;
    filterHz = 10900 + lpfShift;
    dwTarget = 0.08;
  } else if (fs === 'tiltrotor_cruise') {
    name = '涡桨高速平飞';
    gain = 0.44 + (isCv22 ? 0.01 : 0);
    rate = 1.1 - tiltNorm * 0.06 + rateShift;
    filterHz = 11200 - tiltNorm * 2600 + lpfShift;
    dwTarget = 0.0;
  } else if (fs === 'tiltrotor_transition') {
    name = '短舱倾转切态';
    gain = 0.49 + tiltNorm * 0.08;
    rate = 1.09 - tiltNorm * 0.12 + rateShift;
    filterHz = 10600 - tiltNorm * 5400 + lpfShift;
    dwTarget = tiltNorm * 0.68;
  } else if (fs === 'tiltrotor_hover_deliver') {
    name = '垂直悬停投放';
    gain = 0.58;
    rate = 0.96 + (1 - tiltNorm) * 0.07 + rateShift;
    filterHz = 4900 + (1 - tiltNorm) * 2400 + lpfShift;
    dwTarget = 0.88;
  } else if (fs === 'tiltrotor_egress') {
    name = '收舱加速脱离';
    gain = 0.52 + (isCv22 ? 0.01 : 0);
    rate = 1.11 - tiltNorm * 0.06 + rateShift;
    filterHz = 10800 - tiltNorm * 1800 + lpfShift;
    dwTarget = 0.12;
  }

  return {
    name,
    gain: Number(clamp(gain * gainMul, 0.12, 0.78).toFixed(3)),
    rate: Number(clamp(rate, 0.8, 1.22).toFixed(3)),
    filterHz: Math.round(clamp(filterHz * lpfMul, 1500, 14000)),
    downwashMix: Number(clamp(dwTarget * dwMul, 0, 1).toFixed(3)),
  };
}
