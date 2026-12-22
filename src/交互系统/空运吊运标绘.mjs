/**
 * Scavenger 操作交互系统 —— 地面部署落点「方案 H · 融合立体可读」原生 DPR 2D 标绘模块。
 *
 * 设计定稿：docs/界面预览/部署界面重构/地面部署标记多方案对比预览-V003.html（方案 H + 精简标签）。
 * 适用于 DEPLOY 选点态与 PLAY 外部直拖甩牌态下的全部地面通道投送（CH-47 / CH-53K / V-22 吊运、
 * C-17 / C-130 伞降与 LAPES 直投），三层结构：
 * - 贴地层：边缘渐变停机垫 + 1.2s 接触脉冲 + 真实尺寸载具全息虚影（顶面扫描线、竖棱、炮塔炮管、车头楔形）；
 *   禁投时整块转为危险色并叠斜线警示纹。
 * - 功能层：V-22 28m 下洗边缘渐变 + 虚线边界（选点与直拖统一只由本 2D 层逐帧绘制，3D 下洗环已退役）；
 *   固定翼伞降 / LAPES 投送走廊 + 沿航向流动的 V 形箭头。
 * - 竖直信息层：带高度刻度的竖线锚针 + 六角单位剪影芯片（剪影与 /ui-spec 同源 getSilhouettePath2D）+ 大号秒数；
 *   仅在禁投 / 下洗时追加风险短词，批量投送显示 ×N 角标，远视距（span ≥ 420m）只保留芯片。
 * - 视野圈：落点引导组临时视野（drawLzVisionRing，半径与迷雾 lz_beacon 同源 80m），预览为淡白点线、下单在途为细实线。
 * 颜色只表达类型：旋翼 = heli 通道色，倾转旋翼 V-22 = warn，固定翼伞降 = plane 通道色，禁投 = danger。
 */

import {
  VEHICLE_SILHOUETTES,
  getSilhouettePath2D,
  colorWithAlpha,
} from '../界面规范/图标与标绘.mjs';
import { AIRDROP_DELIVERY_MODES } from '../程序化地图/运输机空投.mjs';
import { deriveLzBeaconVisionRadiusM } from '../程序化地图/数值基底与倍率规范.mjs';

const TAU = Math.PI * 2;
const OUTLINE = 'rgba(6, 9, 14, 0.82)';
/** 落点引导组临时视野半径（与迷雾 lz_beacon 侦察档同源派生，默认 80m）。 */
export const LZ_VISION_RADIUS_M = deriveLzBeaconVisionRadiusM();
const LZ_VISION_COLOR = 'rgba(226, 234, 244, 1)';
const V22_DOWNWASH_RADIUS_M = 28;
const PULSE_PERIOD_SEC = 1.2;
const FAR_SPAN_CHIP_ONLY = 420;
const GHOST_MIN_LENGTH_PX = 26;
const NUM_FONT = '"Cascadia Mono","Consolas","Microsoft YaHei UI",monospace';
const CJK_FONT = '"Microsoft YaHei UI","Cascadia Mono",sans-serif';

/** 真实车体占地（米）：长 L × 宽 W × 高 H，炮塔与炮管伸出长度。 */
const FOOTPRINTS = Object.freeze({
  mbt: Object.freeze({ L: 8.0, W: 3.7, H: 2.4, turret: true, barrel: 5.5 }),
  ifv: Object.freeze({ L: 6.5, W: 3.6, H: 2.9, turret: true, barrel: 2.6 }),
  recon: Object.freeze({ L: 5.2, W: 2.3, H: 2.0, turret: true, barrel: 1.2 }),
  arty: Object.freeze({ L: 7.6, W: 3.6, H: 2.9, turret: true, barrel: 6.0 }),
  aa: Object.freeze({ L: 6.6, W: 3.2, H: 2.8, turret: true, barrel: 2.2 }),
  atgm: Object.freeze({ L: 6.4, W: 2.8, H: 2.6, turret: true, barrel: 1.6 }),
  supply: Object.freeze({ L: 7.2, W: 2.5, H: 3.0, turret: false, barrel: 0 }),
});

const ICON_ALIASES = Object.freeze({ tank: 'mbt', apc: 'ifv', truck: 'supply', logistics: 'supply' });

/** 纯规则：把部署卡的 iconKind / deployCategory 归一为可绘制的单位类型键（剪影与占地共用）。 */
export function resolveDeployUnitClass(dp) {
  const raw = String(dp?.iconKind || dp?.batchItems?.[0]?.iconKind || '').toLowerCase();
  const key = ICON_ALIASES[raw] || raw;
  if (FOOTPRINTS[key] && VEHICLE_SILHOUETTES[key]) return key;
  const cat = String(dp?.deployCategory || '').toLowerCase();
  if (cat === 'armor') return 'mbt';
  if (cat === 'supply' || cat === 'logistics') return 'supply';
  if (cat === 'recon') return 'recon';
  return 'ifv';
}

/** 纯规则：按投送机型解析 H 方案主色（只表达类型）。 */
export function resolveDeployMarkerAccent(model, pal) {
  if (!model?.isValid) return pal.danger;
  const tier = String(model.tier || '').toLowerCase();
  if (tier === 'v22' || model.aircraftClass === 'tiltrotor') return pal.warn;
  if (model.deliveryMode === AIRDROP_DELIVERY_MODES.PARACHUTE
    || model.deliveryMode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT) {
    return pal.plane;
  }
  return pal.heli;
}

function polyPath(ctx, poly) {
  poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
}

/** 深色描边 + 亮色主线：任何地表都保持对比。 */
function dualStroke(ctx, build, col, w = 2, ow = 4.4, dash = null) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  build();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = ow;
  ctx.stroke();
  ctx.strokeStyle = col;
  ctx.lineWidth = w;
  ctx.stroke();
  ctx.restore();
}

/** 投影地面圆为屏幕椭圆（取 8 向投影极值，兼容任意镜头偏航）。 */
function groundEllipse(projectFn, x, y, z, radiusM) {
  const c = projectFn(x, y, z);
  if (!c.visible) return null;
  let rx = 0;
  let ry = 0;
  for (let k = 0; k < 8; k += 1) {
    const a = (k / 8) * TAU;
    const p = projectFn(x + Math.cos(a) * radiusM, y, z + Math.sin(a) * radiusM);
    if (!p.visible) continue;
    rx = Math.max(rx, Math.abs(p.x - c.x));
    ry = Math.max(ry, Math.abs(p.y - c.y));
  }
  if (rx < 0.5) return null;
  return { x: c.x, y: c.y, rx, ry: Math.max(rx * 0.3, Math.min(rx, ry)), ppm: rx / radiusM };
}

function ellipsePath(ctx, e, scale = 1) {
  ctx.ellipse(e.x, e.y, e.rx * scale, e.ry * scale, 0, 0, TAU);
}

/** 边缘亮、中心淡的径向渐变（范围清楚又不糊住中间地面）。 */
function edgeFill(ctx, e, col, edgeA, innerStop = 0.5) {
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.scale(1, e.ry / e.rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, e.rx);
  g.addColorStop(0, colorWithAlpha(col, 0.03));
  g.addColorStop(innerStop, colorWithAlpha(col, 0.04));
  g.addColorStop(0.9, colorWithAlpha(col, edgeA));
  g.addColorStop(1, colorWithAlpha(col, edgeA * 0.7));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, e.rx, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function pulseRing(ctx, e, col, nowSec) {
  for (let k = 0; k < 2; k += 1) {
    const t = ((nowSec / PULSE_PERIOD_SEC) + k * 0.5) % 1;
    const s = 0.55 + 0.75 * t;
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.85;
    dualStroke(ctx, () => ellipsePath(ctx, e, s), col, 1.8, 3.6);
    ctx.restore();
  }
}

function hatchPoly(ctx, poly, col) {
  const xs = poly.map(q => q.x);
  const ys = poly.map(q => q.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const h = Math.max(4, y1 - y0);
  ctx.save();
  ctx.beginPath();
  polyPath(ctx, poly);
  ctx.clip();
  ctx.strokeStyle = colorWithAlpha(col, 0.6);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let x = x0 - h; x < x1; x += 6) {
    ctx.moveTo(x, y1);
    ctx.lineTo(x + h, y0);
  }
  ctx.stroke();
  ctx.restore();
}

/** 构建单个落点的全息虚影几何（远视距自动放大到最小可读长度）。 */
function buildGhost(projectFn, p, baseY, fx, fz, fp, ppm) {
  const s = Math.max(1, GHOST_MIN_LENGTH_PX / Math.max(1e-3, fp.L * ppm));
  const L = (fp.L * s) / 2;
  const W = (fp.W * s) / 2;
  const Hm = fp.H * s;
  const rx = -fz;
  const rz = fx;
  const at = (a, b, alt) => projectFn(p.x + fx * a + rx * b, baseY + alt, p.z + fz * a + rz * b);
  const base = [at(L, -W, 0), at(L, W, 0), at(-L, W, 0), at(-L, -W, 0)];
  const top = [at(L, -W, Hm), at(L, W, Hm), at(-L, W, Hm), at(-L, -W, Hm)];
  const visible = base.every(q => q.visible) && top.every(q => q.visible);
  return { s, L, W, Hm, at, base, top, visible, topCenter: at(0, 0, Hm) };
}

function drawGhost(ctx, g, fp, col, nowSec, isValid, ppm, squash) {
  if (!g.visible) return;
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.beginPath();
  polyPath(ctx, g.base.map(q => ({ x: q.x + 2, y: q.y + 3 })));
  ctx.fill();
  for (let k = 0; k < 4; k += 1) {
    const k2 = (k + 1) % 4;
    ctx.beginPath();
    polyPath(ctx, [g.base[k], g.base[k2], g.top[k2], g.top[k]]);
    ctx.fillStyle = colorWithAlpha(col, 0.16);
    ctx.fill();
  }
  ctx.fillStyle = colorWithAlpha(col, 0.26 + 0.06 * Math.sin(nowSec * 3));
  ctx.beginPath();
  polyPath(ctx, g.top);
  ctx.fill();
  // 顶面缓慢流动的全息扫描线
  ctx.clip();
  const ys = g.top.map(q => q.y);
  const xs = g.top.map(q => q.x);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let y = yMin + ((nowSec * 8) % 3); y < yMax; y += 3) {
    ctx.moveTo(xMin, y);
    ctx.lineTo(xMax, y);
  }
  ctx.stroke();
  ctx.restore();

  if (!isValid) hatchPoly(ctx, g.top, col);

  ctx.save();
  ctx.strokeStyle = colorWithAlpha(col, 0.7);
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = 0; k < 4; k += 1) {
    ctx.moveTo(g.base[k].x, g.base[k].y);
    ctx.lineTo(g.top[k].x, g.top[k].y);
  }
  ctx.stroke();
  ctx.restore();
  dualStroke(ctx, () => polyPath(ctx, g.top), col, 1.8, 4);

  if (fp.turret) {
    const tc = g.at(-g.L * 0.1, 0, g.Hm);
    const muzzle = g.at(g.L + fp.barrel * g.s * 0.5, 0, g.Hm);
    const tr = g.W * 0.55 * ppm;
    if (tc.visible && muzzle.visible) {
      dualStroke(ctx, () => { ctx.moveTo(tc.x, tc.y); ctx.lineTo(muzzle.x, muzzle.y); }, col, 2, 4);
      dualStroke(ctx, () => ctx.ellipse(tc.x, tc.y, tr, tr * squash, 0, 0, TAU), col, 1.6, 3.6);
    }
  }
  // 车头楔形：朝向一眼可读
  const tip = g.at(g.L + 1.8 * g.s, 0, g.Hm);
  const l = g.at(g.L - 0.3 * g.s, -g.W * 0.6, g.Hm);
  const r = g.at(g.L - 0.3 * g.s, g.W * 0.6, g.Hm);
  if (tip.visible && l.visible && r.visible) {
    ctx.save();
    ctx.beginPath();
    polyPath(ctx, [tip, l, r]);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.fill();
    ctx.restore();
  }
}

function hexPoly(x, y, r) {
  const hex = [];
  for (let k = 0; k < 6; k += 1) {
    const a = Math.PI / 6 + (k * Math.PI) / 3;
    hex.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r });
  }
  return hex;
}

function drawHexBase(ctx, x, y, r, col, alarm) {
  const hex = hexPoly(x, y, r);
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.beginPath();
  polyPath(ctx, hex.map(q => ({ x: q.x + 1.5, y: q.y + 2 })));
  ctx.fill();
  ctx.beginPath();
  polyPath(ctx, hex);
  ctx.fillStyle = alarm ? 'rgba(70, 12, 20, 0.95)' : 'rgba(9, 11, 16, 0.95)';
  ctx.fill();
  ctx.restore();
  dualStroke(ctx, () => polyPath(ctx, hex), col, 2, 4.2);
}

/** 六角单位剪影芯片（剪影与 /ui-spec 同源）。 */
function drawSilhouetteChip(ctx, x, y, r, unitClass, col, alarm) {
  drawHexBase(ctx, x, y, r, col, alarm);
  const p2d = getSilhouettePath2D(unitClass);
  if (!p2d) return;
  const size = r * 1.72;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = col;
  ctx.fill(p2d, 'evenodd');
  ctx.restore();
}

function drawIndexChip(ctx, x, y, r, text, col, alarm) {
  drawHexBase(ctx, x, y, r, col, alarm);
  ctx.save();
  ctx.fillStyle = col;
  ctx.font = `900 9px ${NUM_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function outlinedText(ctx, text, x, y, font, fill) {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(6, 8, 12, 0.92)';
  ctx.lineWidth = 4;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
  const w = ctx.measureText(text).width;
  ctx.restore();
  return w;
}

function drawBatchBadge(ctx, x, y, n, col) {
  const t = `×${n}`;
  ctx.save();
  ctx.font = `900 9px ${NUM_FONT}`;
  const w = ctx.measureText(t).width + 7;
  ctx.fillStyle = col;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 6, w, 12, 6);
  ctx.stroke();
  ctx.fill();
  ctx.fillStyle = '#0a0d12';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(t, x, y + 0.5);
  ctx.restore();
}

function drawRiskWord(ctx, x, y, text, col) {
  ctx.save();
  ctx.font = `800 10px ${CJK_FONT}`;
  const w = ctx.measureText(text).width + 10;
  ctx.fillStyle = colorWithAlpha(col, 0.22);
  ctx.strokeStyle = col;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(x, y - 8, w, 16, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + 0.5);
  ctx.restore();
  return w;
}

/** 竖线锚针：主落点带高度刻度并挂剪影芯片 + 精简信息；子落点只挂序号芯片。 */
function drawAnchorPin(ctx, from, ppm, isMain, idx, info) {
  const H = isMain ? Math.max(48, Math.min(78, 17 * ppm)) : 26;
  const yStart = from.y - 2;
  const yTop = yStart - H;
  dualStroke(ctx, () => { ctx.moveTo(from.x, yStart); ctx.lineTo(from.x, yTop); }, '#f4f7fc', 1.6, 3.8);
  if (!isMain) {
    drawIndexChip(ctx, from.x, yTop - 8, 9, String(idx + 1), info.col, !info.isValid);
    return;
  }
  for (let y = yStart - 10; y > yTop + 6; y -= 10) {
    dualStroke(ctx, () => { ctx.moveTo(from.x - 3, y); ctx.lineTo(from.x + 3, y); }, 'rgba(244, 247, 252, 0.7)', 1.2, 3);
  }
  const r = 15;
  const cy = Math.max(r + 6, yTop - r + 1);
  drawSilhouetteChip(ctx, from.x, cy, r, info.unitClass, info.col, !info.isValid);
  if (info.count > 1) drawBatchBadge(ctx, from.x + r * 0.9, cy - r * 0.8, info.count, info.col);

  let x = from.x + r + 5;
  if (info.isValid && !info.isFar && info.showEta && info.etaSec > 0) {
    x += outlinedText(ctx, `${info.etaSec}s`, x, cy + 0.5, `900 15px ${NUM_FONT}`, '#f4f7fc') + 5;
  }
  if (info.risk) {
    x += drawRiskWord(ctx, x, cy, info.risk.text, info.risk.col) + 5;
    if (!info.isValid && info.reason && info.showEta) {
      outlinedText(ctx, info.reason, x, cy + 0.5, `700 10px ${CJK_FONT}`, '#fecaca');
    }
  }
}

/** 固定翼伞降 / LAPES 投送走廊：边线 + 渐变底 + 沿航向流动的 V 形箭头。 */
function drawDeliveryCorridor(ctx, projectFn, c, baseY, dirX, dirZ, halfLenM, halfWidthM, col, nowSec, dashed) {
  const rx = -dirZ;
  const rz = dirX;
  const at = (a, b) => projectFn(c.x + dirX * a + rx * b, baseY, c.z + dirZ * a + rz * b);
  // 走廊常长于近视距画幅：只要求中心可见，越界部分交给画布自然裁剪（正交镜头投影始终有效）
  if (!projectFn(c.x, baseY, c.z).visible) return;
  const q = [at(-halfLenM, -halfWidthM), at(halfLenM, -halfWidthM), at(halfLenM, halfWidthM), at(-halfLenM, halfWidthM)];
  const s = at(-halfLenM, 0);
  const e = at(halfLenM, 0);
  ctx.save();
  const g = ctx.createLinearGradient(s.x, s.y, e.x, e.y);
  g.addColorStop(0, colorWithAlpha(col, 0.02));
  g.addColorStop(1, colorWithAlpha(col, 0.2));
  ctx.fillStyle = g;
  ctx.beginPath();
  polyPath(ctx, q);
  ctx.fill();
  ctx.restore();
  dualStroke(ctx, () => {
    ctx.moveTo(q[0].x, q[0].y); ctx.lineTo(q[1].x, q[1].y);
    ctx.moveTo(q[3].x, q[3].y); ctx.lineTo(q[2].x, q[2].y);
  }, colorWithAlpha(col, 0.85), 1.5, 3.4, dashed ? [10, 7] : null);
  // V 形箭头按屏幕像素封顶（半宽 ≤ 12px），近视距下不至于铺满整条走廊
  const c0 = at(0, 0);
  const c1 = at(0, 1);
  const ppm = Math.max(0.05, Math.hypot(c1.x - c0.x, c1.y - c0.y));
  const chevHalfW = Math.min(halfWidthM * 0.35, 12 / ppm);
  for (let i = 0; i < 5; i += 1) {
    const t = (nowSec * 0.5 + i / 5) % 1;
    const a = -halfLenM + 2 * halfLenM * t;
    const tip = at(a + chevHalfW * 0.8, 0);
    const l = at(a, chevHalfW);
    const r = at(a, -chevHalfW);
    ctx.save();
    ctx.globalAlpha = Math.sin(t * Math.PI) * 0.85;
    dualStroke(ctx, () => { ctx.moveTo(l.x, l.y); ctx.lineTo(tip.x, tip.y); ctx.lineTo(r.x, r.y); }, col, 1.8, 3.8);
    ctx.restore();
  }
}

/**
 * 落点引导组临时视野轮廓：单落点为圆，批量沿进场线排布的多落点为「胶囊」（= 各 80m 圆的并集外缘），
 * 中性淡白只表达「能看到的范围」，不占用类型色：
 * - committed = false：选点 / 拖牌预览，稀疏点线，提示下单后揭示的范围（此时不揭示真实迷雾）；
 * - committed = true：已下单在途，细实线；可附落地倒计时（最后 3s 闪烁，下降段显示「着陆」）。
 * 半径与迷雾 lz_beacon 侦察档同源（deriveLzBeaconVisionRadiusM）。
 */
const CAPSULE_SEGMENTS = 18;
const capsuleScratch = [];
export function drawLzVisionRing(ctx, {
  x, z, toX = x, toZ = z, gy = 0, projectFn, groundHeightFn, committed = false,
  remainSec = null, landing = false, nowSec = 0,
}) {
  const cx = (x + toX) * 0.5;
  const cz = (z + toZ) * 0.5;
  const h = groundHeightFn ? groundHeightFn(cx, cz) : gy;
  const y = (Number.isFinite(h) ? h : gy) + 0.18;
  const R = LZ_VISION_RADIUS_M;
  let dx = toX - x;
  let dz = toZ - z;
  const len = Math.hypot(dx, dz);
  if (len > 1e-3) { dx /= len; dz /= len; } else { dx = 0; dz = 1; }
  const baseAng = Math.atan2(dz, dx);
  const pts = capsuleScratch;
  pts.length = 0;
  // 远端半圆（toX,toZ）→ 近端半圆（x,z），len≈0 时退化为整圆
  for (let half = 0; half < 2; half += 1) {
    const ox = half === 0 ? toX : x;
    const oz = half === 0 ? toZ : z;
    const a0 = baseAng - Math.PI / 2 + half * Math.PI;
    for (let k = 0; k <= CAPSULE_SEGMENTS; k += 1) {
      const a = a0 + (k / CAPSULE_SEGMENTS) * Math.PI;
      const p = projectFn(ox + Math.cos(a) * R, y, oz + Math.sin(a) * R);
      if (!p.visible) return false;
      pts.push(p);
    }
  }
  ctx.save();
  if (committed) {
    ctx.globalAlpha = 0.72;
    dualStroke(ctx, () => polyPath(ctx, pts), LZ_VISION_COLOR, 1.3, 3.2);
  } else {
    ctx.globalAlpha = 0.42;
    dualStroke(ctx, () => polyPath(ctx, pts), LZ_VISION_COLOR, 1.1, 2.8, [2, 7]);
  }
  ctx.restore();
  if (committed && (landing || Number.isFinite(remainSec))) {
    // 倒计时挂在落点中心正上方（轮廓顶端近视距下常被顶栏 / 战况浮窗压住）
    const c = projectFn(cx, y, cz);
    if (!c.visible) return true;
    const sec = Math.max(0, Math.ceil(Number(remainSec) || 0));
    const isLanding = landing || sec <= 0;
    const text = isLanding ? '着陆' : `${sec}s`;
    const blink = !isLanding && sec <= 3 ? (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(nowSec * 9))) : 1;
    ctx.save();
    ctx.globalAlpha = blink;
    ctx.font = isLanding ? `800 11px ${CJK_FONT}` : `900 12px ${NUM_FONT}`;
    const w = ctx.measureText(text).width;
    outlinedText(ctx, text, c.x - w / 2, c.y - 24, ctx.font, isLanding ? '#fde68a' : '#f4f7fc');
    ctx.restore();
  }
  return true;
}

/**
 * 已下单在途落点分组绘制：同一批（相距 ≤ 60m 链式相连）合并为一条胶囊轮廓，组内取最短剩余秒数。
 * @param {Array<{x:number,z:number,remainSec:number,phase:string}>} points
 */
const groupScratch = [];
const usedScratch = [];
export function drawInboundLzVisionGroups(ctx, points, { projectFn, groundHeightFn, nowSec = 0 }) {
  const n = points.length;
  if (!n) return 0;
  usedScratch.length = n;
  usedScratch.fill(false);
  let drawn = 0;
  for (let i = 0; i < n; i += 1) {
    if (usedScratch[i]) continue;
    groupScratch.length = 0;
    groupScratch.push(points[i]);
    usedScratch[i] = true;
    for (let g = 0; g < groupScratch.length; g += 1) {
      const a = groupScratch[g];
      for (let j = 0; j < n; j += 1) {
        if (usedScratch[j]) continue;
        if (Math.hypot(points[j].x - a.x, points[j].z - a.z) <= 60) {
          usedScratch[j] = true;
          groupScratch.push(points[j]);
        }
      }
    }
    let ea = groupScratch[0];
    let eb = groupScratch[0];
    let best = 0;
    let remain = Infinity;
    let landing = false;
    for (let p = 0; p < groupScratch.length; p += 1) {
      const P = groupScratch[p];
      remain = Math.min(remain, Number(P.remainSec) || 0);
      if (P.phase === 'descending') landing = true;
      for (let q = p + 1; q < groupScratch.length; q += 1) {
        const Q = groupScratch[q];
        const d = Math.hypot(P.x - Q.x, P.z - Q.z);
        if (d > best) { best = d; ea = P; eb = Q; }
      }
    }
    if (drawLzVisionRing(ctx, {
      x: ea.x, z: ea.z, toX: eb.x, toZ: eb.z, projectFn, groundHeightFn, committed: true,
      remainSec: Number.isFinite(remain) ? remain : null, landing, nowSec,
    })) drawn += 1;
  }
  return drawn;
}

/**
 * 绘制地面通道部署落点 H 方案预览（单车 / 批量 ×N / 双机联吊 / V-22 下洗 / 伞降走廊 / LAPES / 禁投）。
 */
export function drawGroundDeployHoloPreview(ctx, {
  dp,
  model,
  gy,
  pal,
  projectFn,
  groundHeightFn,
  currentSpan = 135,
}) {
  const nowSec = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
  const col = resolveDeployMarkerAccent(model, pal);
  const inb = model.inbound || { dirX: 0, dirZ: 1 };
  const yaw = Number(model.facingYaw);
  const fx = Number.isFinite(yaw) ? Math.sin(yaw) : inb.dirX;
  const fz = Number.isFinite(yaw) ? Math.cos(yaw) : inb.dirZ;
  const unitClass = resolveDeployUnitClass(dp);
  const fp = FOOTPRINTS[unitClass] || FOOTPRINTS.ifv;
  const tier = String(model.tier || '').toLowerCase();
  const isV22 = tier === 'v22' || model.aircraftClass === 'tiltrotor';
  const isParachute = model.deliveryMode === AIRDROP_DELIVERY_MODES.PARACHUTE;
  const isLapes = model.deliveryMode === AIRDROP_DELIVERY_MODES.LAPES_EXTRACT;

  const dropPts = Array.isArray(model.dropPoints) && model.dropPoints.length > 0
    ? model.dropPoints
    : [{ index: 0, offsetM: 0, x: Number(dp?.point?.x) || 0, z: Number(dp?.point?.z) || 0 }];
  const baseYOf = (pt) => {
    const h = groundHeightFn(pt.x, pt.z);
    return (Number.isFinite(h) ? h : gy) + 0.18;
  };
  const ci = Math.floor(dropPts.length / 2);
  const cPt = dropPts[ci];
  const cBaseY = baseYOf(cPt);

  // 1) 功能层：视野预告圈 + 走廊与下洗（铺在最底，避免压住虚影）
  if (model.isValid) {
    const lzA = dropPts[0];
    const lzB = dropPts[dropPts.length - 1];
    drawLzVisionRing(ctx, { x: lzA.x, z: lzA.z, toX: lzB.x, toZ: lzB.z, gy, projectFn, groundHeightFn, committed: false });
  }
  if (isParachute || isLapes) {
    const halfLenM = isLapes ? 60 : 110;
    const halfWidthM = isLapes ? 14 : 24;
    drawDeliveryCorridor(ctx, projectFn, cPt, cBaseY, inb.dirX, inb.dirZ, halfLenM, halfWidthM, col, nowSec, isParachute);
  }
  if (isV22) {
    const washCol = model.isValid ? pal.warn : col;
    const we = groundEllipse(projectFn, cPt.x, cBaseY, cPt.z, V22_DOWNWASH_RADIUS_M);
    if (we) {
      edgeFill(ctx, we, washCol, 0.22, 0.62);
      dualStroke(ctx, () => ellipsePath(ctx, we), washCol, 2, 4.4, [9, 6]);
    }
  }
  if (dropPts.length > 1) {
    const a = projectFn(dropPts[0].x, baseYOf(dropPts[0]), dropPts[0].z);
    const b = projectFn(dropPts[dropPts.length - 1].x, baseYOf(dropPts[dropPts.length - 1]), dropPts[dropPts.length - 1].z);
    if (a.visible && b.visible) {
      dualStroke(ctx, () => { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }, colorWithAlpha(col, 0.8), 1.6, 3.6, [4, 4]);
    }
  }

  // 2) 贴地层：停机垫渐变 + 接触脉冲 + 全息虚影
  const ghosts = dropPts.map((pt) => {
    const baseY = baseYOf(pt);
    const unit = groundEllipse(projectFn, pt.x, baseY, pt.z, 1);
    if (!unit) return null;
    const ppm = unit.ppm;
    const squash = unit.ry / unit.rx;
    const padR = Math.max(14, Math.min(30, 7 * ppm)) * 1.1;
    const pad = { x: unit.x, y: unit.y, rx: padR, ry: padR * squash };
    edgeFill(ctx, pad, col, 0.3, 0.5);
    pulseRing(ctx, pad, col, nowSec);
    const g = buildGhost(projectFn, pt, baseY, fx, fz, fp, ppm);
    drawGhost(ctx, g, fp, col, nowSec, model.isValid, ppm, squash);
    return { g, ppm, ground: unit };
  });

  // 3) 竖直信息层：锚针 + 剪影芯片 + 精简信息
  // 批量投送时主芯片挂在屏幕最靠上的落点，长锚针向上伸入空白区，不再穿过相邻虚影
  let mainIdx = -1;
  let mainY = Infinity;
  ghosts.forEach((item, idx) => {
    if (!item) return;
    const y = item.g.visible ? item.g.topCenter.y : item.ground.y;
    if (y < mainY) { mainY = y; mainIdx = idx; }
  });
  let risk = null;
  if (!model.isValid) risk = { text: '禁投', col: pal.danger };
  else if (isV22) risk = { text: '击退尸群', col: pal.warn };
  const info = {
    col,
    unitClass,
    isValid: model.isValid,
    count: dropPts.length,
    etaSec: Math.max(0, Math.round(Number(model.etaSec) || 0)),
    isFar: currentSpan >= FAR_SPAN_CHIP_ONLY,
    showEta: !dp?.hideCanvasTag,
    risk,
    reason: dp?.reason || '',
  };
  ghosts.forEach((item, idx) => {
    if (!item) return;
    const from = item.g.visible ? item.g.topCenter : item.ground;
    drawAnchorPin(ctx, from, item.ppm, idx === mainIdx, idx, info);
  });
}
