/**
 * Scavenger 特殊战备运行时生化涂装引擎（方案 A · 隔离护卫斜切双色）：
 * - 直接消费 `/src/程序化载具/空运专机涂装配置.mjs` 的 `airlift_bio_escort` 唯一色票，
 *   保持与 CH-53K / CH-47 / V-22 生化隔离护卫专机 100% 同源编制感；
 * - 保留 GLB 原版白甲材质作为零损耗备份，支持武器库实时在「隔离护卫 ↔ 原版白甲」间热切换；
 * - 精准对齐 ZHONGYA-04 既有圆柱/腿甲/漆面 UV（flipY = false），绘制斜切双色、黑黄防化警戒纹、
 *   标准矢量三叶生化徽标（☣）与工业漏印编号，并保留喷火口高温渐变铜釉卖点。
 */
import * as THREE from 'three';
import { VEHICLE_LIVERY_PRESETS } from '/src/程序化载具/空运专机涂装配置.mjs';

const ESCORT = VEHICLE_LIVERY_PRESETS.airlift_bio_escort;

const BIO_PALETTE = Object.freeze({
  primary: '#7d8a81',               // 清透隔离战地灰绿（提亮主甲，拒绝发黑）
  primaryHi: '#93a096',             // 顶面高光灰绿
  primaryMid: '#5f6c64',            // 中调军绿灰（替代原死黑暗区）
  primaryDark: '#4d5852',           // 副装甲中深灰绿（保留结构分层但不糊黑）
  belly: '#444e49',                 // 下裙甲军工灰绿
  ochre: '#e2ae3d',                 // 明快隔离赭黄（对齐 airlift_bio_escort 视觉重心）
  ochreBright: '#efc052',           // 徽标底盘亮赭黄
  trim: '#c4c5b6',                  // 战地暖灰白饰板（对应空运专机 trimHex 提亮档）
  trimSoft: '#a7aca0',              // 浅灰绿副甲
  seam: ESCORT.seamHex,             // #161f1c 接缝/丝印暗墨（仅用于细缝与矢量标识）
  cream: '#f7f3d4',                 // 工业漏印奶白
  amberEye: '#ffb800',              // 警戒琥珀独眼
  acidLed: '#a8f22c',               // 生化酸绿状态灯
  fuelRed: '#942e26',               // 工业耐热暗红管线
});

function drawVectorBiohazard(ctx, cx, cy, radius, color) {
  const size = Math.max(64, Math.ceil(radius * 2.5));
  const sc = document.createElement('canvas');
  sc.width = size;
  sc.height = size;
  const g = sc.getContext('2d');
  if (!g) return;
  const h = size * 0.5;
  const R = radius;
  g.save();
  g.translate(h, h);
  g.fillStyle = color;
  for (let k = 0; k < 3; k += 1) {
    const a = -Math.PI * 0.5 + (k * Math.PI * 2) / 3;
    g.beginPath();
    g.arc(Math.cos(a) * R * 0.44, Math.sin(a) * R * 0.44, R * 0.46, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 3; k += 1) {
    const a = -Math.PI * 0.5 + (k * Math.PI * 2) / 3;
    g.beginPath();
    g.arc(Math.cos(a) * R * 0.56, Math.sin(a) * R * 0.56, R * 0.36, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  g.beginPath();
  g.arc(0, 0, R * 0.33, 0, Math.PI * 2);
  g.fill();
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.arc(0, 0, R * 0.21, 0, Math.PI * 2);
  g.fill();
  const slitW = R * 0.075;
  for (let k = 0; k < 3; k += 1) {
    const a = Math.PI * 0.5 + (k * Math.PI * 2) / 3;
    g.save();
    g.rotate(a);
    g.fillRect(-slitW * 0.5, 0, slitW, R * 0.46);
    g.restore();
  }
  g.restore();
  ctx.drawImage(sc, cx - h, cy - h);
}

function addFinePaintGrain(ctx, w, h, seed = 1337, alpha = 0.045) {
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const count = Math.min(24000, Math.floor((w * h) / 60));
  for (let i = 0; i < count; i += 1) {
    const x = Math.floor(rand() * w);
    const y = Math.floor(rand() * h);
    const light = rand() > 0.5;
    ctx.fillStyle = light ? `rgba(247,243,212,${(alpha * 0.75).toFixed(3)})` : `rgba(14,20,18,${alpha.toFixed(3)})`;
    ctx.fillRect(x, y, 2, 2);
  }
}

function configureColorTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 重绘机身主圆柱外壳贴图（对应原 4096x1408 `环带与编号`，UV 纵向倒置：y=0 为机身底、y=1 为机身顶，x=0.5 为正面独眼中心）。
 */
function buildHullEscortTexture() {
  const W = 2048;
  const H = 704;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // 1. 清透隔离战地灰绿主装甲底漆（通透明亮，机库/日光均不发黑）
  const baseGrad = ctx.createLinearGradient(0, 0, 0, H);
  baseGrad.addColorStop(0.0, BIO_PALETTE.primaryMid);
  baseGrad.addColorStop(0.24, BIO_PALETTE.primary);
  baseGrad.addColorStop(0.65, BIO_PALETTE.primaryHi);
  baseGrad.addColorStop(1.0, BIO_PALETTE.trimSoft);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. 后背与斜切双色军绿灰分区（中调军绿灰，不再死黑）
  ctx.fillStyle = BIO_PALETTE.primaryMid;
  ctx.fillRect(0, 0, W * 0.186, H);
  ctx.fillRect(W * 0.814, 0, W * 0.186, H);
  // 下裙甲中深灰绿护边
  ctx.fillStyle = BIO_PALETTE.primaryDark;
  ctx.fillRect(0, 0, W, H * 0.12);

  // 顶部浅暖灰白隔离装甲饰带（提亮上半身视觉轮廓）
  ctx.fillStyle = BIO_PALETTE.trim;
  ctx.fillRect(W * 0.186, H * 0.78, W * 0.628, H * 0.14);

  // 斜切分色角块（D350 隔离护卫斜切过渡）
  ctx.fillStyle = BIO_PALETTE.primaryMid;
  ctx.beginPath();
  ctx.moveTo(W * 0.186, 0);
  ctx.lineTo(W * 0.34, 0);
  ctx.lineTo(W * 0.24, H * 0.34);
  ctx.lineTo(W * 0.186, H * 0.34);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(W * 0.814, 0);
  ctx.lineTo(W * 0.66, 0);
  ctx.lineTo(W * 0.76, H * 0.34);
  ctx.lineTo(W * 0.814, H * 0.34);
  ctx.closePath();
  ctx.fill();

  // 3. 中腰隔离赭黄主环带（保留正面独眼圆形弧口避让）
  const bandY0 = H * 0.34;
  const bandY1 = H * 0.62;
  const bandH = bandY1 - bandY0;
  ctx.save();
  ctx.beginPath();
  ctx.rect(W * 0.148, bandY0, W * 0.704, bandH);
  ctx.clip();

  // 扣除正面独眼圆形区
  ctx.fillStyle = BIO_PALETTE.ochre;
  ctx.fillRect(W * 0.148, bandY0, W * 0.704, bandH);

  // 环带内上下精细暗墨嵌线
  ctx.fillStyle = BIO_PALETTE.seam;
  ctx.fillRect(W * 0.148, bandY0, W * 0.704, 6);
  ctx.fillRect(W * 0.148, bandY1 - 6, W * 0.704, 6);

  // 环带下缘（贴图上方 y∈[0.34, 0.39] 对应 3D 环带下沿）黑黄防化斜切警戒纹
  const stripeH = Math.round(bandH * 0.18);
  ctx.save();
  ctx.beginPath();
  ctx.rect(W * 0.148, bandY0 + 6, W * 0.704, stripeH);
  ctx.clip();
  ctx.fillStyle = BIO_PALETTE.seam;
  const step = 30;
  for (let x = W * 0.12; x < W * 0.88; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, bandY0 + 6);
    ctx.lineTo(x + 14, bandY0 + 6);
    ctx.lineTo(x + 2, bandY0 + 6 + stripeH);
    ctx.lineTo(x - 12, bandY0 + 6 + stripeH);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // 用主底色裁出独眼圆形开口（与原贴图弧度吻合）
  ctx.fillStyle = BIO_PALETTE.primary;
  ctx.beginPath();
  ctx.arc(W * 0.5, H * 0.515, W * 0.084, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 环带外侧浅灰绿结构细边（空运专机同源 trimHex）
  ctx.fillStyle = BIO_PALETTE.trim;
  ctx.fillRect(W * 0.148, bandY1 + 2, W * 0.27, 4);
  ctx.fillRect(W * 0.582, bandY1 + 2, W * 0.27, 4);

  // 4. 正脸左右宽敞赭黄环带内标准矢量三叶生化标识（☣）—— 避开肩关节舱（0.25/0.75），落于 3/4 视角的无遮挡展面
  for (const cx of [W * 0.375, W * 0.628]) {
    const cy = H * 0.502;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, -1);
    ctx.fillStyle = BIO_PALETTE.ochreBright;
    ctx.beginPath();
    ctx.arc(0, 0, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = BIO_PALETTE.seam;
    ctx.lineWidth = 6;
    ctx.stroke();
    drawVectorBiohazard(ctx, 0, 0, 48, BIO_PALETTE.seam);
    ctx.restore();
  }

  // 后背中央大号警戒生化圆标（跨越 0/1 接缝两侧，确保正后视角清晰完整）
  for (const cx of [W * 0.088, W * 0.912]) {
    const cy = H * 0.48;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, -1);
    ctx.fillStyle = BIO_PALETTE.ochreBright;
    ctx.beginPath();
    ctx.arc(0, 0, 50, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = BIO_PALETTE.seam;
    ctx.lineWidth = 5;
    ctx.stroke();
    drawVectorBiohazard(ctx, 0, 0, 40, BIO_PALETTE.seam);
    ctx.restore();
  }

  // 5. 正面右下方工业漏印编号 `04` + `BIO-PURGE`（对应原贴图 04 区，局部 Y 翻转正立）
  ctx.save();
  ctx.translate(W * 0.625, H * 0.235);
  ctx.scale(1, -1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 108px "Bahnschrift Condensed", "Impact", "Arial Narrow", sans-serif';
  ctx.lineWidth = 6;
  ctx.strokeStyle = BIO_PALETTE.seam;
  ctx.fillStyle = BIO_PALETTE.cream;
  ctx.strokeText('04', 0, -6);
  ctx.fillText('04', 0, -6);
  ctx.font = '700 22px "Bahnschrift", "Consolas", monospace';
  ctx.fillStyle = BIO_PALETTE.ochre;
  ctx.fillText('BIO-ESCORT', 0, 52);
  ctx.restore();

  // 正面左下小三角警示（原贴图独眼下方呼应）
  ctx.save();
  ctx.translate(W * 0.50, H * 0.745);
  ctx.scale(1, -1);
  ctx.fillStyle = BIO_PALETTE.ochre;
  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.lineTo(15, 12);
  ctx.lineTo(-15, 12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 6. 装甲拼缝暗墨线（对齐原圆柱面板分缝）
  ctx.fillStyle = BIO_PALETTE.seam;
  for (const sx of [0.186, 0.313, 0.686, 0.814]) {
    ctx.fillRect(Math.round(W * sx) - 2, 0, 4, H);
  }
  ctx.fillRect(0, Math.round(H * 0.598), Math.round(W * 0.186), 4);
  ctx.fillRect(Math.round(W * 0.814), Math.round(H * 0.598), Math.round(W * 0.186), 4);

  addFinePaintGrain(ctx, W, H, 4041, 0.042);
  return configureColorTexture(canvas);
}

/**
 * 顶盖/眉甲/喷火护罩军工哑光漆面贴图（替代原 768x768 暖白烤漆）。
 */
function buildArmorMatteTexture(baseHex = BIO_PALETTE.primary, seed = 2026) {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, S, S);
  addFinePaintGrain(ctx, S, S, seed, 0.048);
  return configureColorTexture(canvas);
}

/**
 * 四足腿甲贴图（对应原 1024x1536 `护腿金色标记`，UV 纵向倒置：中间倒 V 在 3D 腿甲上呈正向 V 徽记）。
 */
function buildLegArmorEscortTexture() {
  const W = 512;
  const H = 768;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // 军工浅灰绿上甲 → 中调军绿灰下甲（保留明暗层次且四足轮廓清晰不发黑）
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, BIO_PALETTE.primaryMid);
  grad.addColorStop(0.32, BIO_PALETTE.primary);
  grad.addColorStop(0.65, BIO_PALETTE.primaryHi);
  grad.addColorStop(1.0, BIO_PALETTE.trim);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 下方（贴图偏上）浅灰绿斜切饰条
  ctx.fillStyle = BIO_PALETTE.seam;
  ctx.fillRect(0, H * 0.28, W, 6);
  ctx.fillStyle = BIO_PALETTE.trim;
  ctx.fillRect(0, H * 0.292, W, 5);

  // 中央膝甲隔离赭黄 V 型斜切徽记（与原图倒 V 坐标对齐）
  ctx.fillStyle = BIO_PALETTE.ochre;
  ctx.strokeStyle = BIO_PALETTE.seam;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(W * 0.175, H * 0.635);
  ctx.lineTo(W * 0.465, H * 0.375);
  ctx.lineTo(W * 0.535, H * 0.375);
  ctx.lineTo(W * 0.825, H * 0.635);
  ctx.lineTo(W * 0.745, H * 0.665);
  ctx.lineTo(W * 0.50, H * 0.495);
  ctx.lineTo(W * 0.255, H * 0.665);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  addFinePaintGrain(ctx, W, H, 9088, 0.045);
  return configureColorTexture(canvas);
}

let _sharedTextures = null;
function getSharedEscortTextures() {
  if (!_sharedTextures) {
    _sharedTextures = {
      hull: buildHullEscortTexture(),
      armorPrimary: buildArmorMatteTexture(BIO_PALETTE.primaryHi, 2026),
      armorLight: buildArmorMatteTexture(BIO_PALETTE.trim, 3037),
      leg: buildLegArmorEscortTexture(),
    };
  }
  return _sharedTextures;
}

const LIGHT_ACCENT_NODES = new Set(['折角白甲', '顶盖', '弧形眉甲']);

function createEscortMaterialClone(origMat, nodeName, texSet) {
  const mat = origMat.clone();
  const name = String(origMat.name || '').trim();

  if (name === '环带与编号') {
    mat.map = texSet.hull;
    mat.color.set('#ffffff');
    mat.roughness = 0.48;
    mat.metalness = 0.12;
  } else if (name === '暖白烤漆·副甲') {
    mat.map = texSet.armorLight;
    mat.color.set('#ffffff');
    mat.roughness = 0.46;
    mat.metalness = 0.14;
  } else if (name === '暖白烤漆') {
    // 顶盖/眉甲/喷火护罩折角甲采用战地暖灰白，其余采用清透灰绿，大幅减少沉黑感
    mat.map = LIGHT_ACCENT_NODES.has(nodeName) ? texSet.armorLight : texSet.armorPrimary;
    mat.color.set('#ffffff');
    mat.roughness = 0.46;
    mat.metalness = 0.14;
  } else if (name === '护腿金色标记') {
    mat.map = texSet.leg;
    mat.color.set('#ffffff');
    mat.roughness = 0.48;
    mat.metalness = 0.14;
  } else if (name === '雾面瓷白') {
    mat.color.set(BIO_PALETTE.trim);
    mat.roughness = 0.48;
    mat.metalness = 0.14;
  } else if (name === '赭金烤漆') {
    mat.color.set(BIO_PALETTE.ochre);
    mat.roughness = 0.40;
    mat.metalness = 0.20;
  } else if (name === '琥珀旗片') {
    mat.color.set(BIO_PALETTE.ochre);
    mat.emissive.set('#4a3106');
    mat.roughness = 0.36;
    mat.metalness = 0.18;
  } else if (name === '金色反光边') {
    mat.color.set(BIO_PALETTE.ochreBright);
    mat.emissive.set('#5a3b08');
    mat.roughness = 0.32;
    mat.metalness = 0.24;
  } else if (name === '青色光环') {
    mat.color.set(BIO_PALETTE.amberEye);
    mat.emissive.set('#d48600');
    mat.roughness = 0.24;
    mat.metalness = 0.08;
  } else if (name === '薄荷绿灯') {
    mat.color.set(BIO_PALETTE.acidLed);
    mat.emissive.set('#4f8f0e');
    mat.roughness = 0.28;
    mat.metalness = 0.06;
  } else if (name === '绛红胶皮') {
    mat.color.set(BIO_PALETTE.fuelRed);
    mat.roughness = 0.44;
    mat.metalness = 0.16;
  } else if (name === '深色钛合金') {
    // 大幅提亮机械骨架为哑光军工钛灰，告别下半身发黑
    mat.color.set('#5d6863');
    mat.roughness = 0.42;
    mat.metalness = 0.42;
  } else if (name === '深石墨') {
    mat.color.set('#434c48');
    mat.roughness = 0.44;
    mat.metalness = 0.36;
  } else if (name === '磨砂钢') {
    mat.color.set('#84908a');
    mat.roughness = 0.36;
    mat.metalness = 0.56;
  } else if (name === '钛灰衬板') {
    mat.color.set('#9ba39a');
    mat.roughness = 0.48;
    mat.metalness = 0.24;
  } else if (name === '接缝与内衬') {
    mat.color.set('#2c3531');
    mat.roughness = 0.56;
    mat.metalness = 0.12;
  }
  // 保留 `渐变铜釉`、`暖铜`、`暗红镜片` 原有金属与高温烤蓝质感

  mat.needsUpdate = true;
  return mat;
}

/**
 * 为已加载并套用风格化材质的特殊战备根对象创建双态涂装控制器：
 * - 支持 `airlift_bio_escort`（方案 A · 隔离护卫，默认）与 `original`（原版白甲）实时零开销切换。
 */
export function attachSpecialBioLivery(rootGroup, { initialMode = 'airlift_bio_escort' } = {}) {
  const texSet = getSharedEscortTextures();
  const entries = [];
  const matCache = new Map();

  rootGroup.traverse(obj => {
    if (!obj.isMesh || obj.userData?.isStylizedOutline || obj.name === '__special_flame_fx__') return;
    if (obj.parent?.name === '__special_flame_fx__') return;
    const origMat = obj.material;
    if (!origMat || Array.isArray(origMat) || !origMat.isMeshStandardMaterial) return;
    const nodeName = String(obj.name || '');
    const cacheKey = `${origMat.uuid}:${LIGHT_ACCENT_NODES.has(nodeName) ? 'light' : 'std'}`;
    let bioMat = matCache.get(cacheKey);
    if (!bioMat) {
      bioMat = createEscortMaterialClone(origMat, nodeName, texSet);
      matCache.set(cacheKey, bioMat);
    }
    entries.push({ mesh: obj, origMat, bioMat });
  });

  let currentMode = 'original';

  function setMode(mode) {
    const next = mode === 'original' ? 'original' : 'airlift_bio_escort';
    currentMode = next;
    for (const e of entries) {
      e.mesh.material = next === 'original' ? e.origMat : e.bioMat;
    }
    return currentMode;
  }

  function syncEnvMap(envMap) {
    for (const mat of matCache.values()) {
      if (mat.envMap !== envMap) {
        mat.envMap = envMap;
        mat.needsUpdate = true;
      }
    }
  }

  function dispose() {
    setMode('original');
    for (const mat of matCache.values()) {
      mat.dispose();
    }
    matCache.clear();
  }

  setMode(initialMode);

  return {
    setMode,
    getMode: () => currentMode,
    syncEnvMap,
    dispose,
  };
}
