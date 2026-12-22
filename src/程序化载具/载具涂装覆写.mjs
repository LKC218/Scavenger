/**
 * Scavenger 载具角色专属涂装运行时覆写模块（零额外 DrawCall · 零二进制资源 · 实例级材质池隔离）。
 *
 * 设计目标：
 * - 让战区空运专机（CH-53K / CH-47F / MH-47G / MV-22B / CV-22B）与玩家普通部署常规载具在同屏一目了然区分；
 * - 复用原有 `.scvveh` 网格、KTX2 底色/法线贴图与 SHD-005 平滑法线描边，按 `(原材质 × 槽位 × 涂装ID)` 池化克隆材质，
 *   不修改底层流式加载缓存，支持实时无损切换与一键还原 `original`；
 * - 纯数据分区配置已抽离至 `./空运专机涂装配置.mjs`，本模块专注着色器注入、Canvas2D 双面非镜像丝印与材质池管理。
 */
import {
  AIRLIFT_LIVERY_OVERRIDE_OPTIONS,
  AIRLIFT_LIVERY_PROFILES,
  DEFAULT_AIRLIFT_LIVERY_ID,
  LIVERY_STYLE_HARMONY,
  VALID_OVERRIDE_IDS,
  VEHICLE_LIVERY_PRESETS,
  VEHICLE_LIVERY_PRESET_LIST,
} from './空运专机涂装配置.mjs';

export {
  AIRLIFT_LIVERY_OVERRIDE_OPTIONS,
  AIRLIFT_LIVERY_PROFILES,
  DEFAULT_AIRLIFT_LIVERY_ID,
  VEHICLE_LIVERY_PRESETS,
  VEHICLE_LIVERY_PRESET_LIST,
};

function resolveThree(THREEInst) {
  return THREEInst || (typeof globalThis !== 'undefined' ? globalThis.THREE : null);
}

// 模块级状态隔离 WeakMap（保证 Object3D.clone(true) 与 LRU 释放安全，绝不污染基础载具材质缓存）
const _origMeshMatMap = new WeakMap();
const _pooledLiveryMatMap = new WeakMap();
const _activeLiverySet = new Set();
const _decalTexCache = new Map();

export function normalizeVehicleSlug(slug) {
  return String(slug || '').trim().toUpperCase();
}

export function normalizeAirdropLiveryOverride(value) {
  const s = String(value || 'auto').trim();
  return VALID_OVERRIDE_IDS.has(s) ? s : 'auto';
}

export function getVehicleLiveryProfile(slug) {
  const key = normalizeVehicleSlug(slug);
  return AIRLIFT_LIVERY_PROFILES[key] || null;
}

export function hasVehicleLiverySupport(slug) {
  return Boolean(getVehicleLiveryProfile(slug));
}

export function resolveVehicleLiveryForAirdrop(slug, overrideId = 'auto') {
  const profile = getVehicleLiveryProfile(slug);
  if (!profile) return null;
  const norm = normalizeAirdropLiveryOverride(overrideId);
  if (norm === 'auto') return profile.defaultLiveryId || DEFAULT_AIRLIFT_LIVERY_ID;
  return norm;
}

/**
 * 纯几何矢量绘制标准三叶生化隔离标识（☣），零依赖系统字体，在任何操作系统与 540p 下均锐利清晰。
 */
function drawVectorBiohazard(ctx, cx, cy, radius, color) {
  if (!ctx || typeof document === 'undefined') return;
  const size = Math.max(64, Math.ceil(radius * 2.4));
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

  const lobeDist = R * 0.44;
  const lobeOuterR = R * 0.46;
  const lobeCutDist = R * 0.56;
  const lobeCutR = R * 0.36;
  for (let k = 0; k < 3; k += 1) {
    const a = -Math.PI * 0.5 + (k * Math.PI * 2) / 3;
    g.beginPath();
    g.arc(Math.cos(a) * lobeDist, Math.sin(a) * lobeDist, lobeOuterR, 0, Math.PI * 2);
    g.fill();
  }

  g.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 3; k += 1) {
    const a = -Math.PI * 0.5 + (k * Math.PI * 2) / 3;
    g.beginPath();
    g.arc(Math.cos(a) * lobeCutDist, Math.sin(a) * lobeCutDist, lobeCutR, 0, Math.PI * 2);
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

  g.beginPath();
  g.arc(0, 0, R * 0.145, 0, Math.PI * 2);
  g.fill();

  const slitW = R * 0.072;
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

/**
 * 生成 1024×512 工业丝印复合图集（按 slug + liveryId 全局复用，零额外 DrawCall）：
 * - 顶带 y[0..320] (1024×320, 3.20:1)：左右侧舷非镜像主丝印；
 * - 左下 x[16..208] y[320..512] (192×192, 1:1)：机背俯视高可视生化徽标；
 * - 右下 x[256..512] y[320..512] (256×192, 1.33:1)：垂尾/后塔座双侧机号与生化徽标。
 */
export function createVehicleLiveryDecalTexture(THREEInst = null, liveryId = DEFAULT_AIRLIFT_LIVERY_ID, profile = AIRLIFT_LIVERY_PROFILES.US_CH53K) {
  const T = resolveThree(THREEInst);
  if (!T) return null;
  const preset = VEHICLE_LIVERY_PRESETS[liveryId] || VEHICLE_LIVERY_PRESETS[DEFAULT_AIRLIFT_LIVERY_ID];
  const prof = profile || AIRLIFT_LIVERY_PROFILES.US_CH53K;
  const cacheKey = `${prof.slug}:${preset.id}`;
  if (_decalTexCache.has(cacheKey)) {
    return _decalTexCache.get(cacheKey);
  }

  if (typeof document === 'undefined') {
    const fallback = new T.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    fallback.needsUpdate = true;
    _decalTexCache.set(cacheKey, fallback);
    return fallback;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 1024, 512);
    const darkInk = '#161f1c';
    const creamInk = '#f7f3d4';
    const ochreDisc = '#e5b548';
    const ochreInk = '#dfad40';

    ctx.save();
    if (preset.decalMode === 'escort') {
      const cx = 160;
      const cy = 158;
      const r = 108;
      ctx.fillStyle = ochreDisc;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(22, 31, 28, 0.62)';
      ctx.lineWidth = 6;
      ctx.stroke();
      drawVectorBiohazard(ctx, cx, cy, 92, darkInk);

      const tx = 304;
      ctx.fillStyle = creamInk;
      ctx.strokeStyle = 'rgba(22, 31, 28, 0.72)';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.font = '900 124px "Bahnschrift", "DIN Alternate", "Arial Black", "Segoe UI", sans-serif';
      ctx.strokeText(prof.stencilTitle || 'CH-53K', tx, 132);
      ctx.fillText(prof.stencilTitle || 'CH-53K', tx, 132);

      ctx.font = '700 70px "Bahnschrift", "Arial", "Segoe UI", sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeText(prof.stencilSubEscort || 'ESCORT 01', tx + 4, 208);
      ctx.fillText(prof.stencilSubEscort || 'ESCORT 01', tx + 4, 208);

      ctx.fillStyle = ochreInk;
      ctx.fillRect(tx + 4, 226, 270, 9);

      ctx.strokeStyle = creamInk;
      ctx.fillStyle = creamInk;
      ctx.lineWidth = 5.5;
      const marks = ['+', '×', 'c'];
      for (let i = 0; i < marks.length; i += 1) {
        const mx = tx + 32 + i * 78;
        const my = 276;
        ctx.beginPath();
        ctx.arc(mx, my, 20, 0, Math.PI * 1.82);
        ctx.stroke();
        ctx.font = '700 30px "Arial", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(marks[i], mx, my + 1);
      }
    }
    ctx.restore();

    // 左下 192×192：机背俯视高可视徽标
    ctx.save();
    const topCx = 112;
    const topCy = 416;
    const topInk = darkInk;
    ctx.strokeStyle = topInk;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(topCx, topCy, 76, -Math.PI * 0.78, Math.PI * 0.22);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(topCx, topCy, 76, Math.PI * 0.28, Math.PI * 1.16);
    ctx.stroke();
    drawVectorBiohazard(ctx, topCx, topCy, 60, topInk);
    ctx.restore();

    // 右下 256×192：垂尾/后塔座双侧机号与生化徽标
    ctx.save();
    const finInk = darkInk;
    drawVectorBiohazard(ctx, 344, 412, 54, finInk);
    ctx.fillStyle = finInk;
    ctx.fillRect(410, 356, 8, 114);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '900 72px "Bahnschrift", "Arial Black", sans-serif';
    ctx.fillText(prof.stencilNum || '01', 428, 434);
    ctx.fillRect(284, 480, 200, 10);
    ctx.restore();
  }

  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.flipY = true;
  tex.wrapS = T.ClampToEdgeWrapping;
  tex.wrapT = T.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  _decalTexCache.set(cacheKey, tex);
  return tex;
}

/**
 * 纯数值分区求值器（与 GLSL 片元着色器同源，覆盖单旋翼、纵列双旋翼与倾转旋翼三类布局，供 Node 规则单测校验）。
 */
export function evaluateHullLiveryZone(localPos, profile = AIRLIFT_LIVERY_PROFILES.US_CH53K, liveryId = DEFAULT_AIRLIFT_LIVERY_ID) {
  const preset = VEHICLE_LIVERY_PRESETS[liveryId];
  if (!preset || preset.patternCode === 0 || !profile) return 'original';
  const x = Number(localPos?.x ?? localPos?.[0]) || 0;
  const y = Number(localPos?.y ?? localPos?.[1]) || 0;
  const z = Number(localPos?.z ?? localPos?.[2]) || 0;
  const ax = Math.abs(x);
  const layout = profile.layoutType || 0;

  if (z < profile.probeCutZ) {
    if (layout === 1) {
      return (z > -9.20 && z < -8.60) ? 'accent' : 'nose';
    }
    return (z > -8.85 && z < -8.35) ? 'accent' : 'nose';
  }
  const noseSigned = z + (y - profile.noseRefY) * profile.noseSlopeY - profile.noseCutZ;
  if (noseSigned < 0) return 'nose';

  if (y < profile.bellyMaxY && ax < profile.bellyHalfX && z > profile.bellyMinZ && z < profile.bellyMaxZ) {
    return 'belly';
  }

  // 布局 0：CH-53K 单旋翼长尾梁 + 垂尾 + 单边平尾
  if (layout === 0) {
    if (z > profile.tailFinStartZ) {
      if (x > profile.horizStabX && y > profile.horizStabY) return 'secondary';
      return y >= profile.tailFinOchreY ? 'secondary' : 'nose';
    }
    if (z > profile.tailBoomStartZ) {
      const zSkew = z - (y - 3.2) * 0.48;
      const inBand1 = Math.abs(zSkew - profile.tailBand1CenterZ) < profile.tailBand1HalfW;
      const inBand2 = Math.abs(zSkew - profile.tailBand2CenterZ) < profile.tailBand2HalfW;
      return (inBand1 || inBand2) ? 'secondary' : 'primary';
    }
    if (y > 4.50 && ax < 0.92 && z > -1.85 && z < 1.35) return 'trim';
    if (y > 2.65 && ax > 1.32 && z > -4.35 && z < -3.05) return 'nose';
    if (y > 3.28 && ax > 1.52 && z > 0.65 && z < 1.85) return 'nose';
  }

  // 布局 1：CH-47 / MH-47 纵列前后双塔座 + 宽侧浮筒
  if (layout === 1) {
    if (z > profile.tailFinStartZ) {
      return y >= profile.tailFinOchreY ? 'secondary' : 'nose';
    }
    if (z > profile.tailBoomStartZ) {
      const zSkew = z - (y - 2.8) * 0.42;
      const inBand1 = Math.abs(zSkew - profile.tailBand1CenterZ) < profile.tailBand1HalfW;
      const inBand2 = Math.abs(zSkew - profile.tailBand2CenterZ) < profile.tailBand2HalfW;
      return (inBand1 || inBand2) ? 'secondary' : 'primary';
    }
    // 前桨塔座顶部勤务识别盖
    if (y > 3.65 && ax < 0.85 && z > -6.10 && z < -3.60) return 'trim';
    // 双 T55 涡轴后置短舱罩压石墨黑
    if (y > 2.55 && ax > 0.72 && z > 3.25 && z < 6.50) return 'nose';
  }

  // 布局 2：MV-22 / CV-22 上单翼 + 双垂尾水平尾翼
  if (layout === 2) {
    if (z > profile.tailFinStartZ) {
      if (ax > profile.horizStabX && y >= profile.tailFinOchreY) return 'secondary';
      return y >= profile.tailFinOchreY + 0.35 ? 'secondary' : 'nose';
    }
    if (z > profile.tailBoomStartZ) {
      const zSkew = z - (y - 2.4) * 0.45;
      const inBand1 = Math.abs(zSkew - profile.tailBand1CenterZ) < profile.tailBand1HalfW;
      const inBand2 = Math.abs(zSkew - profile.tailBand2CenterZ) < profile.tailBand2HalfW;
      return (inBand1 || inBand2) ? 'secondary' : 'primary';
    }
    // 高单翼（|X| > 1.80, Y > 3.20）
    if (ax > 1.80 && y > 3.20) {
      if (z < -1.05) return 'nose'; // 机翼前缘防冰石墨黑
      if (ax > 4.65) return 'secondary'; // 外翼段高可视赭黄识别区
      return 'primary';
    }
  }

  if (ax > profile.sponsonFrontMinX && y < profile.sponsonFrontMaxY
      && z > profile.sponsonFrontZMin && z < profile.sponsonFrontZMax) {
    return 'accent';
  }
  const diag = (z - profile.diagZ0) + (y - profile.diagY0) * profile.diagSlopeY
    + Math.max(0, ax - 1.55) * profile.diagSponsonBias;
  if (Math.abs(diag) < 0.085) return 'seam';
  return diag >= 0 ? 'secondary' : 'primary';
}

/**
 * 纯数值短舱着色分区求值器（针对 V-22 `tilt_nacelle_left/right` 局部坐标：鼻帽压暗、中段外侧高可视赭黄、尾喷罩暗墨）。
 */
export function evaluateNacelleLiveryZone(localPos, liveryId = DEFAULT_AIRLIFT_LIVERY_ID) {
  const preset = VEHICLE_LIVERY_PRESETS[liveryId];
  if (!preset || preset.patternCode === 0) return 'original';
  const y = Number(localPos?.y ?? localPos?.[1]) || 0;
  const z = Number(localPos?.z ?? localPos?.[2]) || 0;
  if (z < -0.95 || z > 1.65) return 'nose';
  return (y > -0.25 && z > -0.65 && z < 1.25) ? 'secondary' : 'primary';
}

/**
 * 纯数值丝印投影 UV 计算器（保证左舷/右舷文字均从左向右正向可读、绝不镜像反字，并限位不漏投到 V-22 机翼）。
 */
export function computeLiveryDecalUv(localPos, localNorm, profile = AIRLIFT_LIVERY_PROFILES.US_CH53K) {
  if (!profile) return { region: 'none', u: 0, v: 0, weight: 0 };
  const x = Number(localPos?.x ?? localPos?.[0]) || 0;
  const y = Number(localPos?.y ?? localPos?.[1]) || 0;
  const z = Number(localPos?.z ?? localPos?.[2]) || 0;
  const nx = Number(localNorm?.x ?? localNorm?.[0]) || 0;
  const ny = Number(localNorm?.y ?? localNorm?.[1]) || 0;
  const ax = Math.abs(x);
  const maxSideX = profile.sideDecalMaxAbsX || 9.0;

  if (ax >= profile.sideDecalMinAbsX && ax <= maxSideX && Math.abs(nx) > 0.52 && (x * nx) > 0) {
    const rawU = (z - profile.sideDecalMinZ) / Math.max(0.1, profile.sideDecalMaxZ - profile.sideDecalMinZ);
    const u = x < 0 ? rawU : (1.0 - rawU);
    const v = (y - profile.sideDecalMinY) / Math.max(0.1, profile.sideDecalMaxY - profile.sideDecalMinY);
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
      return { region: 'side', side: x < 0 ? 'port' : 'starboard', u, v, weight: Math.min(1, (Math.abs(nx) - 0.52) / 0.22) };
    }
  }

  if (ny > 0.58 && y >= profile.topDecalMinY) {
    const u = (x + profile.topDecalHalfX) / Math.max(0.1, profile.topDecalHalfX * 2);
    const v = 1.0 - (z - profile.topDecalMinZ) / Math.max(0.1, profile.topDecalMaxZ - profile.topDecalMinZ);
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
      return { region: 'top', side: 'dorsal', u, v, weight: Math.min(1, (ny - 0.58) / 0.20) };
    }
  }

  const finMinAbsX = profile.finDecalMinAbsX || 0;
  if (z >= profile.finDecalMinZ && z <= profile.finDecalMaxZ && ax >= finMinAbsX && Math.abs(nx) > 0.45
      && (finMinAbsX <= 0.5 || (x * nx) > 0)) {
    const rawU = (z - profile.finDecalMinZ) / Math.max(0.1, profile.finDecalMaxZ - profile.finDecalMinZ);
    const u = nx < 0 ? rawU : (1.0 - rawU);
    const v = (y - profile.finDecalMinY) / Math.max(0.1, profile.finDecalMaxY - profile.finDecalMinY);
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
      return { region: 'fin', side: nx < 0 ? 'port' : 'starboard', u, v, weight: Math.min(1, (Math.abs(nx) - 0.45) / 0.25) };
    }
  }

  return { region: 'none', u: 0, v: 0, weight: 0 };
}

function classifySlotKind(obj) {
  let cur = obj;
  while (cur) {
    const n = String(cur.name || '').toLowerCase();
    if (n === 'rotor_left' || n === 'pivot_rotor_left' || n === 'rotor_right' || n === 'pivot_rotor_right') return 'proprotor';
    if (n === 'tilt_nacelle_left' || n === 'pivot_tilt_nacelle_left') return 'nacelle_left';
    if (n === 'tilt_nacelle_right' || n === 'pivot_tilt_nacelle_right') return 'nacelle_right';
    if (n === 'main_rotor' || n === 'pivot_main_rotor' || n === 'tilt_main_rotor') return 'main_rotor';
    if (n === 'tail_rotor' || n === 'pivot_tail_rotor' || n === 'cant_tail_rotor' || n === 'tilt_tail_rotor') return 'tail_rotor';
    if (n === 'hull') return 'hull';
    cur = cur.parent;
  }
  return 'hull';
}

function findReferenceAncestor(obj, slotKind, fallbackRoot) {
  let cur = obj?.parent;
  const targets = {
    main_rotor: ['pivot_main_rotor', 'main_rotor'],
    tail_rotor: ['pivot_tail_rotor', 'tail_rotor'],
    nacelle_left: ['pivot_tilt_nacelle_left', 'tilt_nacelle_left'],
    nacelle_right: ['pivot_tilt_nacelle_right', 'tilt_nacelle_right'],
    proprotor: ['pivot_rotor_left', 'rotor_left', 'pivot_rotor_right', 'rotor_right'],
  }[slotKind] || ['modelAlignGroup'];

  while (cur) {
    if (targets.includes(cur.name)) return cur;
    cur = cur.parent;
  }
  return fallbackRoot;
}

function shouldRecolorMaterial(mat, profile = null) {
  if (!mat || !mat.isMeshStandardMaterial) return false;
  if (mat.transparent) return false;
  const name = String(mat.name || '').toLowerCase();
  if (name.includes('glass')) return false;
  if (Array.isArray(profile?.exteriorMatNames) && profile.exteriorMatNames.length > 0) {
    if (!profile.exteriorMatNames.some(prefix => name === prefix || name.startsWith(prefix))) return false;
    const maxAlpha = profile.allowMainAlphaTest ? 0.45 : 0.05;
    return !(mat.alphaTest > maxAlpha);
  }
  if (name.includes('ext_')) return false;
  const maxAlpha = (profile?.allowMainAlphaTest && name === 'm_main') ? 0.45 : 0.05;
  if (mat.alphaTest > maxAlpha) return false;
  return true;
}

function quantizeMatrixSig(m) {
  const e = m.elements;
  return `${Math.round(e[0] * 100)},${Math.round(e[5] * 100)},${Math.round(e[10] * 100)},${Math.round(e[12] * 100)},${Math.round(e[13] * 100)},${Math.round(e[14] * 100)}`;
}

function buildLiveryShaderHook(slotKind, preset, profile, relMat, decalTex, THREEInst) {
  const T = resolveThree(THREEInst);
  const style = LIVERY_STYLE_HARMONY;
  const colPrimary = new T.Color(preset.primaryHex);
  const colSecondary = new T.Color(preset.secondaryHex);
  const colAccent = new T.Color(preset.accentHex);
  const colNose = new T.Color(preset.noseHex);
  const colBelly = new T.Color(preset.bellyHex);
  const colTrim = new T.Color(preset.trimHex);
  const colSeam = new T.Color(preset.seamHex);
  const colRotorBody = new T.Color(preset.rotorBodyHex);
  const colRotorTip = new T.Color(preset.rotorTipHex);
  const boundsY = new T.Vector2(profile.boundsY[0], profile.boundsY[1]);
  const warmTint = new T.Vector3(...style.warmTint);
  const rimColor = new T.Color(...style.rimColor);
  const relMatClone = relMat.clone();
  const isHull = slotKind === 'hull';
  const isNacelle = slotKind === 'nacelle_left' || slotKind === 'nacelle_right';
  const isProprotor = slotKind === 'proprotor';
  const isMainRotor = slotKind === 'main_rotor';
  const isHorizontalTail = slotKind === 'tail_rotor' && Boolean(profile.isTandemRotor);
  const layoutType = profile.layoutType || 0;

  return shader => {
    shader.uniforms.uLiveryRelMat = { value: relMatClone };
    shader.uniforms.uVehBoundsY = { value: boundsY };
    shader.uniforms.uHeightLow = { value: style.heightGradLow };
    shader.uniforms.uHeightHigh = { value: style.heightGradHigh };
    shader.uniforms.uWarmTint = { value: warmTint };
    shader.uniforms.uShadowFloor = { value: style.shadowFloor };
    shader.uniforms.uRimStrength = { value: style.rimStrength };
    shader.uniforms.uRimColor = { value: rimColor };
    shader.uniforms.uLiveryBaseLum = { value: profile.baseLum };
    shader.uniforms.uLivLayoutType = { value: layoutType };
    shader.uniforms.uLivPrimary = { value: colPrimary };
    shader.uniforms.uLivSecondary = { value: colSecondary };
    shader.uniforms.uLivAccent = { value: colAccent };
    shader.uniforms.uLivNose = { value: colNose };
    shader.uniforms.uLivBelly = { value: colBelly };
    shader.uniforms.uLivTrim = { value: colTrim };
    shader.uniforms.uLivSeam = { value: colSeam };
    shader.uniforms.uLivRotorBody = { value: colRotorBody };
    shader.uniforms.uLivRotorTip = { value: colRotorTip };
    shader.uniforms.uLivRotorRadius = { value: (isMainRotor || isProprotor) ? profile.mainRotorRadius : profile.tailRotorRadius };
    if (isHull) {
      shader.uniforms.uLiveryDecalMap = { value: decalTex };
      shader.uniforms.uLivDiag = { value: new T.Vector4(profile.diagZ0, profile.diagY0, profile.diagSlopeY, profile.diagSponsonBias) };
      shader.uniforms.uLivNoseParams = { value: new T.Vector4(profile.noseCutZ, profile.noseSlopeY, profile.noseRefY, profile.probeCutZ) };
      shader.uniforms.uLivTailParams = { value: new T.Vector4(profile.tailBoomStartZ, profile.tailFinStartZ, profile.tailFinOchreY, profile.horizStabX) };
      shader.uniforms.uLivTailBands = { value: new T.Vector4(profile.tailBand1CenterZ, profile.tailBand1HalfW, profile.tailBand2CenterZ, profile.tailBand2HalfW) };
      shader.uniforms.uLivSponsonFront = { value: new T.Vector4(profile.sponsonFrontMinX, profile.sponsonFrontZMin, profile.sponsonFrontZMax, profile.sponsonFrontMaxY) };
      shader.uniforms.uLivBellyBox = { value: new T.Vector4(profile.bellyMaxY, profile.bellyHalfX, profile.bellyMinZ, profile.bellyMaxZ) };
      shader.uniforms.uLivSideBox = { value: new T.Vector4(profile.sideDecalMinZ, profile.sideDecalMaxZ, profile.sideDecalMinY, profile.sideDecalMaxY) };
      shader.uniforms.uLivSideX = { value: new T.Vector2(profile.sideDecalMinAbsX, profile.sideDecalMaxAbsX || 9.0) };
      shader.uniforms.uLivTopBox = { value: new T.Vector4(profile.topDecalHalfX, profile.topDecalMinZ, profile.topDecalMaxZ, profile.topDecalMinY) };
      shader.uniforms.uLivFinBox = { value: new T.Vector4(profile.finDecalMinZ, profile.finDecalMaxZ, profile.finDecalMinY, profile.finDecalMaxY) };
      shader.uniforms.uLivFinExtras = { value: new T.Vector2(profile.finDecalMinAbsX || 0.0, profile.horizStabY || 5.45) };
    }

    shader.vertexShader =
      `
      uniform mat4 uLiveryRelMat;
      uniform vec2 uVehBoundsY;
      varying vec3 vLiveryLocalPos;
      varying vec3 vLiveryLocalNorm;
      varying float vVehHeightFrac;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec3 livPos = (uLiveryRelMat * vec4(transformed, 1.0)).xyz;
      vLiveryLocalPos = livPos;
      vLiveryLocalNorm = normalize(mat3(uLiveryRelMat) * objectNormal);
      vVehHeightFrac = ${isHull ? 'clamp((livPos.y - uVehBoundsY.x) / max(0.25, uVehBoundsY.y), 0.0, 1.0)' : '0.95'};
      `,
    );

    const fragUniforms = `
      uniform float uHeightLow;
      uniform float uHeightHigh;
      uniform vec3 uWarmTint;
      uniform float uShadowFloor;
      uniform float uRimStrength;
      uniform vec3 uRimColor;
      uniform float uLiveryBaseLum;
      uniform float uLivLayoutType;
      uniform vec3 uLivPrimary;
      uniform vec3 uLivSecondary;
      uniform vec3 uLivAccent;
      uniform vec3 uLivNose;
      uniform vec3 uLivBelly;
      uniform vec3 uLivTrim;
      uniform vec3 uLivSeam;
      uniform vec3 uLivRotorBody;
      uniform vec3 uLivRotorTip;
      uniform float uLivRotorRadius;
      varying vec3 vLiveryLocalPos;
      varying vec3 vLiveryLocalNorm;
      varying float vVehHeightFrac;
      ${isHull ? `
      uniform sampler2D uLiveryDecalMap;
      uniform vec4 uLivDiag;
      uniform vec4 uLivNoseParams;
      uniform vec4 uLivTailParams;
      uniform vec4 uLivTailBands;
      uniform vec4 uLivSponsonFront;
      uniform vec4 uLivBellyBox;
      uniform vec4 uLivSideBox;
      uniform vec2 uLivSideX;
      uniform vec4 uLivTopBox;
      uniform vec4 uLivFinBox;
      uniform vec2 uLivFinExtras;
      ` : ''}
    `;

    shader.fragmentShader = fragUniforms + shader.fragmentShader;

    const mapPatch = isHull
      ? `#include <map_fragment>
      vec3 livOrigLin = max(diffuseColor.rgb, vec3(0.0));
      float livOrigLum = dot(livOrigLin, vec3(0.2126, 0.7152, 0.0722));
      float livRelDetail = clamp(livOrigLum / max(0.04, uLiveryBaseLum), 0.28, 1.38);
      float livDetailGain = mix(1.0, livRelDetail, 0.58);

      vec3 lp = vLiveryLocalPos;
      vec3 ln = normalize(vLiveryLocalNorm);
      float ax = abs(lp.x);
      vec3 paintCol = uLivPrimary;
      float seamDark = 0.0;

      // 1. 主体构图（隔离护卫斜切双色）
      float diag = (lp.z - uLivDiag.x) + (lp.y - uLivDiag.y) * uLivDiag.z + max(0.0, ax - 1.55) * uLivDiag.w;
      float splitMask = smoothstep(-0.045, 0.045, diag);
      paintCol = mix(uLivPrimary, uLivSecondary, splitMask);
      seamDark = max(seamDark, 1.0 - smoothstep(0.025, 0.095, abs(diag)));
      float spFront = step(uLivSponsonFront.x, ax) * (1.0 - smoothstep(uLivSponsonFront.w - 0.08, uLivSponsonFront.w + 0.08, lp.y))
        * smoothstep(uLivSponsonFront.y - 0.06, uLivSponsonFront.y + 0.06, lp.z)
        * (1.0 - smoothstep(uLivSponsonFront.z - 0.06, uLivSponsonFront.z + 0.06, lp.z));
      paintCol = mix(paintCol, uLivAccent, spFront);
      float spEdge = step(uLivSponsonFront.x, ax) * (1.0 - smoothstep(uLivSponsonFront.w - 0.08, uLivSponsonFront.w + 0.08, lp.y))
        * (1.0 - smoothstep(0.02, 0.075, abs(lp.z - uLivSponsonFront.z)));
      seamDark = max(seamDark, spEdge * 0.7);

      // 2. 分布局结构区块（0=CH-53K / 1=纵列CH-47 / 2=高单翼V-22）
      if (uLivLayoutType < 0.5) {
        float dorsalTrim = smoothstep(4.44, 4.56, lp.y) * (1.0 - smoothstep(0.84, 0.98, ax))
          * smoothstep(-1.90, -1.78, lp.z) * (1.0 - smoothstep(1.28, 1.42, lp.z));
        paintCol = mix(paintCol, uLivTrim, dorsalTrim * 0.92);
        float intakeMask = smoothstep(2.60, 2.74, lp.y) * smoothstep(1.28, 1.40, ax)
          * smoothstep(-4.40, -4.25, lp.z) * (1.0 - smoothstep(-3.12, -2.98, lp.z));
        float exhaustMask = smoothstep(3.24, 3.36, lp.y) * smoothstep(1.48, 1.62, ax)
          * smoothstep(0.58, 0.72, lp.z) * (1.0 - smoothstep(1.78, 1.92, lp.z));
        paintCol = mix(paintCol, uLivNose, max(intakeMask, exhaustMask));
      } else if (uLivLayoutType < 1.5) {
        float fwdPylonCap = smoothstep(3.55, 3.72, lp.y) * (1.0 - smoothstep(0.76, 0.92, ax))
          * smoothstep(-6.15, -5.95, lp.z) * (1.0 - smoothstep(-3.65, -3.45, lp.z));
        paintCol = mix(paintCol, uLivTrim, fwdPylonCap * 0.92);
        float t55PodMask = smoothstep(2.45, 2.65, lp.y) * smoothstep(0.66, 0.82, ax)
          * smoothstep(3.15, 3.35, lp.z) * (1.0 - smoothstep(6.35, 6.60, lp.z));
        paintCol = mix(paintCol, uLivNose, t55PodMask);
      } else {
        float isWing = smoothstep(1.72, 1.92, ax) * smoothstep(3.12, 3.32, lp.y)
          * (1.0 - smoothstep(uLivTailParams.y - 0.25, uLivTailParams.y, lp.z));
        if (isWing > 0.001) {
          float leadEdge = 1.0 - smoothstep(-1.12, -0.96, lp.z);
          float tipPatch = smoothstep(4.55, 4.78, ax);
          vec3 wingCol = mix(uLivPrimary, uLivSecondary, tipPatch);
          wingCol = mix(wingCol, uLivNose, leadEdge);
          paintCol = mix(paintCol, wingCol, isWing);
          seamDark = max(seamDark, isWing * (1.0 - smoothstep(0.02, 0.08, abs(ax - 4.65))) * 0.7);
        }
      }

      // 3. 尾梁/后机身双道战术斜带
      float isTailBoom = smoothstep(uLivTailParams.x - 0.12, uLivTailParams.x + 0.12, lp.z)
        * (1.0 - smoothstep(uLivTailParams.y - 0.15, uLivTailParams.y + 0.10, lp.z));
      if (isTailBoom > 0.001) {
        vec3 boomBase = uLivPrimary * 0.92;
        vec3 boomStripe = uLivSecondary;
        float refY = uLivLayoutType < 0.5 ? 3.20 : 2.65;
        float zSkew = lp.z - (lp.y - refY) * 0.45;
        float tb1 = 1.0 - smoothstep(uLivTailBands.y - 0.04, uLivTailBands.y + 0.04, abs(zSkew - uLivTailBands.x));
        float tb2 = 1.0 - smoothstep(uLivTailBands.w - 0.03, uLivTailBands.w + 0.03, abs(zSkew - uLivTailBands.z));
        paintCol = mix(paintCol, mix(boomBase, boomStripe, max(tb1, tb2)), isTailBoom);
        seamDark = max(seamDark, isTailBoom * (1.0 - smoothstep(0.02, 0.09, abs(lp.z - uLivTailParams.x))) * 0.65);
      }

      // 4. 垂尾/后塔座/双垂尾与平尾高可视识别块
      float isTailFin = smoothstep(uLivTailParams.y - 0.10, uLivTailParams.y + 0.10, lp.z);
      if (isTailFin > 0.001) {
        float finThresh = uLivLayoutType > 1.5 ? (uLivTailParams.z + 0.35) : uLivTailParams.z;
        float upperFin = smoothstep(finThresh - 0.06, finThresh + 0.06, lp.y);
        float hStabTip = uLivLayoutType < 0.5
          ? (smoothstep(uLivTailParams.w - 0.06, uLivTailParams.w + 0.06, lp.x) * smoothstep(uLivFinExtras.y - 0.07, uLivFinExtras.y + 0.07, lp.y))
          : (uLivLayoutType > 1.5 ? (smoothstep(uLivTailParams.w - 0.06, uLivTailParams.w + 0.06, ax) * smoothstep(uLivTailParams.z - 0.06, uLivTailParams.z + 0.06, lp.y)) : 0.0);
        paintCol = mix(paintCol, mix(uLivNose, uLivSecondary, max(upperFin, hStabTip)), isTailFin);
        seamDark = max(seamDark, isTailFin * (1.0 - smoothstep(0.02, 0.075, abs(lp.y - finThresh))) * 0.8);
      }

      // 5. 机腹底盘裙边压石墨黑
      float bellyMask = (1.0 - smoothstep(uLivBellyBox.x - 0.06, uLivBellyBox.x + 0.06, lp.y))
        * (1.0 - smoothstep(uLivBellyBox.y - 0.08, uLivBellyBox.y + 0.08, ax))
        * smoothstep(uLivBellyBox.z - 0.10, uLivBellyBox.z + 0.10, lp.z)
        * (1.0 - smoothstep(uLivBellyBox.w - 0.10, uLivBellyBox.w + 0.10, lp.z));
      paintCol = mix(paintCol, uLivBelly, bellyMask);

      // 6. 机鼻雷达罩、驾驶舱下巴与空中受油探管
      float noseSigned = lp.z + (lp.y - uLivNoseParams.z) * uLivNoseParams.y - uLivNoseParams.x;
      float noseMask = 1.0 - smoothstep(-0.04, 0.04, noseSigned);
      float noseCollar = (1.0 - smoothstep(0.03, 0.14, abs(noseSigned - 0.09))) * step(uLivNoseParams.w + 0.15, lp.z);
      paintCol = mix(paintCol, uLivSecondary, noseCollar * 0.88);
      paintCol = mix(paintCol, uLivNose, noseMask);
      float probeBand = step(lp.z, uLivNoseParams.w)
        * smoothstep(-9.05, -8.98, lp.z) * (1.0 - smoothstep(-8.40, -8.32, lp.z));
      paintCol = mix(paintCol, uLivSecondary, probeBand);

      // 7. 切线暗缝刻线与微磨砂漆面肌理
      paintCol = mix(paintCol, uLivSeam, seamDark * 0.65);
      float microGrit = 0.972 + 0.056 * fract(sin(dot(floor(lp.xz * 26.0 + lp.y * 17.0), vec2(12.9898, 78.233))) * 43758.5453);
      vec3 livCol = paintCol * livDetailGain * microGrit;

      // 8. 三区零额外 DrawCall 局部坐标丝印投影
      float sideRawU = (lp.z - uLivSideBox.x) / max(0.1, uLivSideBox.y - uLivSideBox.x);
      float sideU = lp.x < 0.0 ? sideRawU : (1.0 - sideRawU);
      float sideV = (lp.y - uLivSideBox.z) / max(0.1, uLivSideBox.w - uLivSideBox.z);
      float sideIn = step(0.005, sideU) * step(sideU, 0.995) * step(0.005, sideV) * step(sideV, 0.995)
        * smoothstep(uLivSideX.x - 0.06, uLivSideX.x + 0.06, ax)
        * (1.0 - smoothstep(uLivSideX.y - 0.08, uLivSideX.y + 0.08, ax))
        * smoothstep(0.50, 0.72, abs(ln.x))
        * step(0.0, lp.x * ln.x);
      vec2 sideAtlasUv = vec2(clamp(sideU, 0.004, 0.996), mix(0.378, 0.996, clamp(sideV, 0.004, 0.996)));
      vec4 sideSample = texture2D(uLiveryDecalMap, sideAtlasUv);
      float sideAlpha = smoothstep(0.06, 0.88, sideSample.a) * sideIn;

      float topU = (lp.x + uLivTopBox.x) / max(0.1, uLivTopBox.x * 2.0);
      float topV = 1.0 - (lp.z - uLivTopBox.y) / max(0.1, uLivTopBox.z - uLivTopBox.y);
      float topIn = step(0.01, topU) * step(topU, 0.99) * step(0.01, topV) * step(topV, 0.99)
        * smoothstep(uLivTopBox.w - 0.12, uLivTopBox.w + 0.08, lp.y)
        * smoothstep(0.56, 0.78, ln.y);
      vec2 topAtlasUv = vec2(mix(0.018, 0.200, clamp(topU, 0.01, 0.99)), mix(0.006, 0.368, clamp(topV, 0.01, 0.99)));
      vec4 topSample = texture2D(uLiveryDecalMap, topAtlasUv);
      float topAlpha = smoothstep(0.06, 0.88, topSample.a) * topIn;

      float finRawU = (lp.z - uLivFinBox.x) / max(0.1, uLivFinBox.y - uLivFinBox.x);
      float finU = ln.x < 0.0 ? finRawU : (1.0 - finRawU);
      float finV = (lp.y - uLivFinBox.z) / max(0.1, uLivFinBox.w - uLivFinBox.z);
      float finOuterOk = uLivFinExtras.x < 0.5 ? 1.0 : step(0.0, lp.x * ln.x);
      float finIn = step(0.01, finU) * step(finU, 0.99) * step(0.01, finV) * step(finV, 0.99)
        * smoothstep(max(0.0, uLivFinExtras.x - 0.08), uLivFinExtras.x + 0.08, ax)
        * finOuterOk
        * smoothstep(0.42, 0.68, abs(ln.x))
        * smoothstep(uLivTailParams.y - 0.40, uLivTailParams.y + 0.25, lp.z);
      vec2 finAtlasUv = vec2(mix(0.254, 0.496, clamp(finU, 0.01, 0.99)), mix(0.006, 0.368, clamp(finV, 0.01, 0.99)));
      vec4 finSample = texture2D(uLiveryDecalMap, finAtlasUv);
      float finAlpha = smoothstep(0.06, 0.88, finSample.a) * finIn;

      float seamMod = mix(1.0, livDetailGain, 0.32);
      livCol = mix(livCol, sideSample.rgb * seamMod, sideAlpha);
      livCol = mix(livCol, topSample.rgb * seamMod, topAlpha);
      livCol = mix(livCol, finSample.rgb * seamMod, finAlpha);

      livCol *= mix(uHeightLow, uHeightHigh, clamp(vVehHeightFrac, 0.0, 1.0));
      livCol *= mix(vec3(1.0), uWarmTint, 0.36);
      diffuseColor.rgb = clamp(livCol, 0.0, 0.92);
      `
      : isNacelle
        ? `#include <map_fragment>
      vec3 livOrigLin = max(diffuseColor.rgb, vec3(0.0));
      float livOrigLum = dot(livOrigLin, vec3(0.2126, 0.7152, 0.0722));
      float livDetailGain = mix(1.0, clamp(livOrigLum / max(0.04, uLiveryBaseLum), 0.32, 1.36), 0.54);
      vec3 np = vLiveryLocalPos;
      float midCrown = smoothstep(-0.30, -0.15, np.y) * smoothstep(-0.72, -0.56, np.z) * (1.0 - smoothstep(1.18, 1.32, np.z));
      vec3 nCol = mix(uLivPrimary, uLivSecondary, midCrown);
      float nSeam = 1.0 - smoothstep(0.02, 0.07, abs(np.z - 1.25));
      float cowlingMask = max(1.0 - smoothstep(-1.02, -0.88, np.z), smoothstep(1.58, 1.72, np.z));
      nCol = mix(nCol, uLivNose, cowlingMask);
      nCol = mix(nCol, uLivSeam, nSeam * 0.65);
      nCol *= livDetailGain * mix(vec3(1.0), uWarmTint, 0.34);
      diffuseColor.rgb = clamp(nCol, 0.0, 0.92);
      `
        : `#include <map_fragment>
      vec3 livOrigLin = max(diffuseColor.rgb, vec3(0.0));
      float livOrigLum = dot(livOrigLin, vec3(0.2126, 0.7152, 0.0722));
      float livDetailGain = mix(1.0, clamp(livOrigLum / max(0.04, uLiveryBaseLum), 0.35, 1.32), 0.50);
      float rotorR = ${isProprotor ? 'length(vLiveryLocalPos.xy)' : ((isMainRotor || isHorizontalTail) ? 'length(vLiveryLocalPos.xz)' : 'length(vLiveryLocalPos)')};
      float rFrac = clamp(rotorR / max(0.5, uLivRotorRadius), 0.0, 1.0);
      float tipBand = smoothstep(0.84, 0.855, rFrac) * (1.0 - smoothstep(0.955, 0.97, rFrac));
      float innerBand = ${(isMainRotor || isHorizontalTail || isProprotor) ? 'smoothstep(0.775, 0.785, rFrac) * (1.0 - smoothstep(0.805, 0.815, rFrac))' : '0.0'};
      vec3 rCol = mix(uLivRotorBody, uLivRotorTip, max(tipBand, innerBand));
      rCol *= livDetailGain * mix(vec3(1.0), uWarmTint, 0.30);
      diffuseColor.rgb = clamp(rCol, 0.0, 0.92);
      `;

    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', mapPatch);

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      vec3 scvViewDir = normalize(vViewPosition);
      vec3 scvViewNorm = normalize(normal);
      float scvNdotV = clamp(abs(dot(scvViewNorm, scvViewDir)), 0.0, 1.0);
      float scvGrazing = 1.0 - scvNdotV;
      float scvDiffLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      float scvShadowMask = (1.0 - smoothstep(0.14, 0.56, scvDiffLum)) * mix(1.18, 0.72, clamp(vVehHeightFrac, 0.0, 1.0));
      totalEmissiveRadiance += diffuseColor.rgb * (uShadowFloor * scvShadowMask);
      float scvDryBrush = smoothstep(0.32, 0.76, scvGrazing) * (0.50 + 0.50 * vVehHeightFrac) * (1.0 - 0.55 * smoothstep(0.32, 0.75, scvDiffLum));
      totalEmissiveRadiance += mix(diffuseColor.rgb, uRimColor, 0.48) * (uRimStrength * scvDryBrush);
      `,
    );
  };
}

function getOrCreatePooledLiveryMaterial(origMat, slotKind, preset, profile, relMat, THREEInst) {
  let matMap = _pooledLiveryMatMap.get(origMat);
  if (!matMap) {
    matMap = new Map();
    _pooledLiveryMatMap.set(origMat, matMap);
  }
  const poolKey = `${profile.slug}:${slotKind}:${preset.id}:${quantizeMatrixSig(relMat)}`;
  const existing = matMap.get(poolKey);
  if (existing) {
    if (existing.envMap !== origMat.envMap) {
      existing.envMap = origMat.envMap;
      existing.needsUpdate = true;
    }
    return existing;
  }

  const cloned = origMat.clone();
  cloned.name = `${origMat.name || 'm_main'}_${preset.id}_${slotKind}`;
  cloned.metalness = Math.min(0.14, Number.isFinite(origMat.metalness) ? origMat.metalness : 0.10);
  cloned.roughness = Math.max(0.58, Math.min(0.84, Number.isFinite(origMat.roughness) ? origMat.roughness : 0.70));
  const decalTex = slotKind === 'hull' ? createVehicleLiveryDecalTexture(THREEInst, preset.id, profile) : null;
  const cacheKey = `scv-veh-livery-v2-${slotKind}-${profile.layoutType || 0}-${preset.patternCode}`;
  cloned.customProgramCacheKey = () => cacheKey;
  cloned.onBeforeCompile = buildLiveryShaderHook(slotKind, preset, profile, relMat, decalTex, THREEInst);
  cloned.userData = {
    ...(cloned.userData || {}),
    isVehicleLiveryMaterial: true,
    liveryId: preset.id,
    liverySlug: profile.slug,
    liverySlot: slotKind,
  };
  cloned.needsUpdate = true;
  matMap.set(poolKey, cloned);
  _activeLiverySet.add(cloned);
  return cloned;
}

/**
 * 将指定涂装方案应用到克隆后的载具模型实例上（不影响同型普通部署单位与底层共享材质池）。
 * - 传入 `liveryId = 'original'` 或 `null` 时无损还原为原版常规军涂；
 * - 仅替换主体漆面材质（保留玻璃、格栅 AlphaTest 配件与平滑法线描边），零新增 DrawCall。
 */
export function applyVehicleLiveryOverride(root, { slug = '', liveryId = DEFAULT_AIRLIFT_LIVERY_ID, THREE: THREEInst = null } = {}) {
  if (!root || typeof root.traverse !== 'function') {
    return { applied: false, liveryId: 'original', slug: normalizeVehicleSlug(slug), replacedMeshCount: 0, slots: [] };
  }
  const T = resolveThree(THREEInst);
  const profile = getVehicleLiveryProfile(slug);
  const normSlug = normalizeVehicleSlug(slug);
  const explicitRestore = !liveryId || liveryId === 'original';
  const resolvedId = explicitRestore
    ? 'original'
    : (Object.hasOwn(VEHICLE_LIVERY_PRESETS, liveryId) ? liveryId : (profile?.defaultLiveryId || DEFAULT_AIRLIFT_LIVERY_ID));
  const preset = VEHICLE_LIVERY_PRESETS[resolvedId] || VEHICLE_LIVERY_PRESETS.original;
  const wantRestore = !profile || !preset || preset.patternCode === 0;
  if (!wantRestore && !T) {
    return { applied: false, liveryId: 'original', slug: normSlug, replacedMeshCount: 0, slots: [] };
  }

  root.updateMatrixWorld?.(true);
  const invCache = new Map();
  const getInvMatrix = refNode => {
    let inv = invCache.get(refNode);
    if (!inv) {
      inv = refNode.matrixWorld.clone().invert();
      invCache.set(refNode, inv);
    }
    return inv;
  };

  let replacedMeshCount = 0;
  const touchedSlots = new Set();

  root.traverse(obj => {
    if (!obj?.isMesh || obj.userData?.isStylizedOutline || obj.userData?.ownsGeoMat) return;
    if (!_origMeshMatMap.has(obj)) {
      _origMeshMatMap.set(obj, obj.material);
    }
    const origEntry = _origMeshMatMap.get(obj);
    if (!origEntry) return;

    if (wantRestore) {
      if (obj.material !== origEntry) {
        obj.material = origEntry;
        replacedMeshCount += 1;
      }
      return;
    }

    const slotKind = classifySlotKind(obj);
    const refNode = findReferenceAncestor(obj, slotKind, root);
    const relMat = getInvMatrix(refNode).clone().multiply(obj.matrixWorld);
    const origList = Array.isArray(origEntry) ? origEntry : [origEntry];
    let changed = false;
    const nextList = origList.map(origMat => {
      if (!shouldRecolorMaterial(origMat, profile)) return origMat;
      changed = true;
      return getOrCreatePooledLiveryMaterial(origMat, slotKind, preset, profile, relMat, T);
    });
    if (changed) {
      obj.material = Array.isArray(origEntry) ? nextList : nextList[0];
      replacedMeshCount += 1;
      touchedSlots.add(slotKind);
    }
  });

  if (root.userData && typeof root.userData === 'object') {
    root.userData.activeVehicleLiveryId = wantRestore ? 'original' : preset.id;
  }

  return {
    applied: !wantRestore && replacedMeshCount > 0,
    liveryId: wantRestore ? 'original' : preset.id,
    slug: normSlug,
    replacedMeshCount,
    slots: [...touchedSlots],
  };
}

export function syncVehicleLiveryEnvMap(envMap) {
  const target = envMap || null;
  for (const mat of _activeLiverySet) {
    if (mat && mat.isMeshStandardMaterial && mat.envMap !== target) {
      mat.envMap = target;
      mat.needsUpdate = true;
    }
  }
}

export function disposeVehicleLiveryCache() {
  for (const mat of _activeLiverySet) {
    mat?.dispose?.();
  }
  _activeLiverySet.clear();
  for (const tex of _decalTexCache.values()) {
    tex?.dispose?.();
  }
  _decalTexCache.clear();
}

const ARMORY_PREVIEW_CYCLE = Object.freeze([
  'original',
  'airlift_bio_escort',
]);

/**
 * 武器库（/armory）轻量涂装对照预览控制器：
 * - 支持全部 5 款空运专机（US_CH53K / US_Ch47 / US_MH47 / US_MV-22_b / US_CV-22_b）实时预览切换；
 * - 默认展示原版常规部署涂装，点击可在「常规 ↔ 空运·隔离护卫」二态间即时无重载切换。
 */
export function createArmoryLiveryController({ button = null, THREE: THREEInst = null, onToggle = null } = {}) {
  let activeSlug = '';
  let activeRoot = null;
  let activeLiveryId = 'original';
  let customAdapter = null;

  function syncButton() {
    if (!button) return;
    if (customAdapter) {
      button.hidden = false;
      const isSpecial = activeLiveryId !== 'original';
      button.textContent = isSpecial ? '涂装 · 隔离护卫' : '涂装 · 原版白甲';
      button.classList.toggle('is-active', isSpecial);
      button.setAttribute('aria-pressed', String(isSpecial));
      button.title = isSpecial ? '当前：方案 A 隔离护卫生化涂装（点击切换原版白甲对照）' : '当前：原版白甲（点击切换方案 A 隔离护卫生化涂装）';
      return;
    }
    const supported = hasVehicleLiverySupport(activeSlug);
    button.hidden = !supported;
    if (!supported) return;
    const preset = VEHICLE_LIVERY_PRESETS[activeLiveryId] || VEHICLE_LIVERY_PRESETS.original;
    const isSpecial = preset.id !== 'original';
    button.textContent = isSpecial ? `空运 · ${preset.shortLabel}` : '涂装 · 常规';
    button.classList.toggle('is-active', isSpecial);
    button.setAttribute('aria-pressed', String(isSpecial));
    button.title = `当前：${preset.name}（点击切换常规部署 / 空运专机涂装预览）`;
  }

  function applyMode(nextId) {
    if (customAdapter) {
      activeLiveryId = customAdapter.setMode(nextId);
      syncButton();
      return activeLiveryId;
    }
    const supported = hasVehicleLiverySupport(activeSlug);
    const resolved = supported && Object.hasOwn(VEHICLE_LIVERY_PRESETS, nextId) ? nextId : 'original';
    activeLiveryId = resolved;
    if (activeRoot && supported) {
      applyVehicleLiveryOverride(activeRoot, { slug: activeSlug, liveryId: resolved, THREE: THREEInst });
    }
    syncButton();
    return activeLiveryId;
  }

  button?.addEventListener?.('click', () => {
    if (!customAdapter && !hasVehicleLiverySupport(activeSlug)) return;
    const idx = ARMORY_PREVIEW_CYCLE.indexOf(activeLiveryId);
    const nextId = ARMORY_PREVIEW_CYCLE[(idx + 1) % ARMORY_PREVIEW_CYCLE.length];
    applyMode(nextId);
    onToggle?.(activeLiveryId);
  });

  syncButton();

  return Object.freeze({
    bindVehicle(slug, root, initialLiveryId = 'original') {
      customAdapter = null;
      activeSlug = normalizeVehicleSlug(slug);
      activeRoot = root || null;
      return applyMode(initialLiveryId);
    },
    bindCustom(adapter, initialLiveryId = 'airlift_bio_escort') {
      customAdapter = adapter || null;
      activeSlug = '';
      activeRoot = null;
      return applyMode(initialLiveryId);
    },
    setMode(liveryId) {
      return applyMode(liveryId);
    },
    getMode: () => activeLiveryId,
    syncEnvMap: envMap => syncVehicleLiveryEnvMap(envMap),
    clear() {
      customAdapter = null;
      activeRoot = null;
    },
  });
}
