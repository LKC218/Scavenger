import * as T from 'three';
import {
  GeometryBatcher,
  m4,
  makeRoundRectPath,
  addExtruded,
  makeMonolithicArchShellShape,
  addArchitecturalBlock,
  addLathePart,
  addPipeRun,
  addFlangeCollar,
  addSpaceTruss,
  addRailing,
} from './结构构件库.mjs';
import {
  addModernTower,
  addBridgePier,
} from './建筑总成与现场白模.mjs';
import {
  PALETTE,
  createModelMaterial,
  createGlassMaterial,
  createSignalMaterial,
  createBeaconMaterial,
  createTerrainMesh,
  createCutIndicator,
} from './制图材质与地形.mjs';

/**
 * 02 · 西南重工高炉（industrial_furnace，V011-C 高分段连续曲面 + 一体镂空环廊 + 法兰收口版，Airbase 坐标 [-3800, 4450]）：
 * - 彻底消灭多面体棱柱与硬穿插拼接：
 *   1. 59m 高炉、重力除尘器、三联半球顶热风炉与烟囱升级至 40-44 段丝滑回转曲面；
 *   2. 四层高炉检修环廊与球罐赤道走道改用圆角外框挖中心圆孔（Shape.holes）单件一体拉伸，告别 4 根方条硬拼；
 *   3. 上升管/下降管与炉顶封头、热风支管与总管接口全数配齐铸钢法兰鞍座（Collar）包覆收口；
 *   4. 提升塔与右端转运站塔楼采用真挖圆角竖向采光槽洞一体拉伸，跨谷皮带廊加盖一体弧形防雨罩。
 */

function furnaceHeight(x, z) {
  const padX = T.MathUtils.smoothstep(x, -8.5, -4.5) * (1 - T.MathUtils.smoothstep(x, 20.0, 27.5));
  const padZ = T.MathUtils.smoothstep(z, -12.2, -7.8) * (1 - T.MathUtils.smoothstep(z, 8.2, 13.5));
  const plantMask = padX * padZ;

  const gorge = -5.4 * (1 - T.MathUtils.smoothstep(x, -18.5, -5.4));
  const hill = 4.3 * (1 - T.MathUtils.smoothstep(z, -20.5, -8.5)) * (0.72 + 0.28 * Math.cos(x * 0.12));
  const frontDrop = -2.4 * T.MathUtils.smoothstep(z, 9.2, 18.5);
  const undul = Math.sin(x * 0.10 + z * 0.09) * 0.58 + Math.cos(x * 0.08 - z * 0.12) * 0.42;
  return T.MathUtils.lerp(gorge + hill + frontDrop + undul - 0.65, 0.0, plantMask);
}

/** 59m 钢铁高炉主体（44 段丝滑车削炉体、一体圆孔环形走道平台、圆管主塔架与铸钢法兰收口管廊）。 */
function addBlastFurnace(solid, sig, x, z) {
  const base = m4(x, 0, z);
  const tr = (lx, ly, lz) => new T.Vector3(lx, ly, lz).applyMatrix4(base);

  // 一体圆角两级混凝土出铁场基座 + 斜坡出铁平台
  addExtruded(solid, makeRoundRectPath(7.8, 7.2, 0.45, 0, 0, true), 0.68, m4(x, -0.05, z, -Math.PI * 0.5, 0, 0), PALETTE.concreteMid, { centerZ: false, bevelSize: 0.03 });
  addExtruded(solid, makeRoundRectPath(6.4, 6.0, 0.38, 0, 0, true), 1.48, m4(x, 0.62, z, -Math.PI * 0.5, 0, 0), PALETTE.concrete, { centerZ: false, bevelSize: 0.03 });
  addExtruded(solid, makeRoundRectPath(5.5, 3.6, 0.24, 0, 0, true), 0.20, m4(x, 2.45, z + 3.55, -Math.PI * 0.5 + 0.1, 0, 0), PALETTE.steelMid, { centerZ: false, bevelSize: 0.02 });
  for (const sx of [-2.25, 2.25]) {
    solid.pipe(tr(sx, 0.3, 5.0), tr(sx, 2.32, 5.0), 0.11, PALETTE.steelDark, 14);
    solid.pipe(tr(sx, 0.3, 2.65), tr(sx, 2.52, 2.65), 0.11, PALETTE.steelDark, 14);
  }

  // 44 段平滑曲线车削高炉外壳与内部耐火炉膛（加密腰腹圆滑拐点，呈现铸造金属级连续曲面）
  const furnaceProfile = [
    [2.38, 1.8], [2.40, 3.0], [2.66, 3.9], [2.86, 4.65], [2.88, 5.3], [2.82, 5.95],
    [2.48, 7.8], [2.10, 9.8], [1.74, 11.1], [1.62, 11.6], [1.62, 12.55],
    [1.46, 12.88], [1.15, 13.12], [0.65, 13.24], [0.02, 13.28],
  ];
  addLathePart(solid, furnaceProfile, 44, base, PALETTE.steelMid);
  // 热风围管（Bustle Pipe：一体圆环 Torus 环抱炉腹，极具真实冶金高炉辨识度！）
  solid.add(new T.TorusGeometry(3.08, 0.28, 16, 40), m4(x, 3.85, z, Math.PI * 0.5, 0, 0), PALETTE.steelLight);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    solid.pipe(
      tr(Math.cos(a) * 3.06, 3.72, Math.sin(a) * 3.06),
      tr(Math.cos(a) * 2.52, 3.15, Math.sin(a) * 2.52),
      0.075,
      PALETTE.steelDark,
      10,
    );
  }

  // 内部耐火炉膛 + 炉喉大小料钟（C 键剖切看点）
  addLathePart(solid, [
    [1.68, 2.1], [1.74, 3.4], [2.06, 4.9], [1.52, 9.6], [1.08, 11.2], [1.08, 12.25],
  ], 36, base, PALETTE.concreteDark);
  addLathePart(sig, [[0.04, 11.6], [0.78, 10.65], [0.04, 10.65]], 28, base, PALETTE.signalYellow);
  addLathePart(solid, [[0.04, 12.35], [0.46, 11.85], [0.04, 11.85]], 24, base, PALETTE.plasterBright);
  solid.cyl(0.12, 0.12, 3.1, 16, x, 10.6, z, PALETTE.steelDark);
  sig.cyl(1.55, 1.55, 0.45, 32, x, 2.15, z, PALETTE.signalYellow);

  // 四根重型无缝圆钢管主塔架（配圆台混凝土柱靴）+ 四层一体挖圆孔圆角钢环廊平台！
  const towerH = 13.25;
  const rTower = 3.22;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (const [sx, sz] of corners) {
    solid.cyl(0.28, 0.34, 0.65, 18, x + sx * rTower, 1.9, z + sz * rTower, PALETTE.concreteDark);
    solid.pipe(tr(sx * rTower, 2.1, sz * rTower), tr(sx * (rTower * 0.86), towerH, sz * (rTower * 0.86)), 0.135, PALETTE.steelDark, 16);
  }

  const ringLevels = [
    { y: 3.65, holeR: 2.75 },
    { y: 6.45, holeR: 2.86 },
    { y: 9.25, holeR: 2.30 },
    { y: 12.05, holeR: 1.78 },
  ];
  ringLevels.forEach(({ y: ry, holeR }, idx) => {
    const t = (ry - 2.1) / (towerH - 2.1);
    const rr = T.MathUtils.lerp(rTower, rTower * 0.86, t);
    const span = rr * 2 + 0.56;
    const platShape = makeRoundRectPath(span, span, 0.34, 0, 0, true);
    const innerHole = new T.Path();
    innerHole.absarc(0, 0, holeR, 0, Math.PI * 2, true);
    platShape.holes.push(innerHole);

    addExtruded(
      solid,
      platShape,
      0.20,
      m4(x, ry - 0.1, z, -Math.PI * 0.5, 0, 0),
      PALETTE.concrete,
      { centerZ: false, curveSegments: 36, bevelSize: 0.02 },
    );
    // 四角立柱节点环形钢抱箍
    for (const [sx, sz] of corners) {
      solid.cyl(0.18, 0.18, 0.30, 16, x + sx * rr, ry - 0.15, z + sz * rr, PALETTE.steelMid);
    }

    const rRail = rr + 0.20;
    const p0 = tr(-rRail, ry + 0.10, rRail);
    const p1 = tr(rRail, ry + 0.10, rRail);
    const p2 = tr(rRail, ry + 0.10, -rRail);
    const p3 = tr(-rRail, ry + 0.10, -rRail);
    addRailing(solid, p0, p1, { height: 0.46, postGap: 1.55 });
    addRailing(solid, p1, p2, { height: 0.46, postGap: 1.55 });
    addRailing(solid, p2, p3, { height: 0.46, postGap: 1.55 });
    addRailing(solid, p3, p0, { height: 0.46, postGap: 1.55 });

    if (idx < ringLevels.length - 1) {
      const nextY = ringLevels[idx + 1].y;
      const nextR = T.MathUtils.lerp(rTower, rTower * 0.86, (nextY - 2.1) / (towerH - 2.1));
      solid.pipe(tr(-rr, ry, rr), tr(nextR, nextY, rr * 0.94), 0.052, PALETTE.steelLight, 10);
      solid.pipe(tr(rr, ry, -rr), tr(nextR, nextY, nextR), 0.052, PALETTE.steelLight, 10);
      solid.pipe(tr(-rr, ry, -rr), tr(-nextR, nextY, nextR), 0.052, PALETTE.steelLight, 10);
    }
  });

  // 炉顶一体圆角天车平台 + 信号黄安全横梁
  addExtruded(solid, makeRoundRectPath(4.85, 3.65, 0.26, 0, 0, true), 0.26, m4(x, 14.38, z, -Math.PI * 0.5, 0, 0), PALETTE.steelMid, { centerZ: false, bevelSize: 0.02 });
  for (const [sx, sz] of corners) {
    solid.pipe(tr(sx * 2.32, 12.05, sz * 1.72), tr(sx * 2.22, 14.45, sz * 1.62), 0.095, PALETTE.steelDark, 12);
  }
  addExtruded(sig, makeRoundRectPath(5.4, 0.38, 0.08, 0, 0, true), 0.24, m4(x, 14.66, z, -Math.PI * 0.5, 0, 0), PALETTE.signalYellow, { centerZ: false, bevelSize: 0.015 });

  // 40 段光滑车削重力除尘器 + 带法兰鞍座收口的双上升/下降鹅颈管廊
  const dustX = x + 4.85;
  const dustZ = z - 2.6;
  addLathePart(solid, [
    [0.22, 2.1], [0.85, 2.85], [1.46, 3.85], [1.46, 8.75],
    [1.22, 9.25], [0.72, 9.58], [0.02, 9.65],
  ], 40, m4(dustX, 0, dustZ), PALETTE.concreteMid);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const bx = dustX + Math.cos(a) * 1.44;
    const bz = dustZ + Math.sin(a) * 1.44;
    solid.cyl(0.20, 0.24, 0.35, 16, bx, 0, bz, PALETTE.concreteDark);
    solid.pipe(new T.Vector3(bx, 0.2, bz), new T.Vector3(dustX + Math.cos(a) * 1.34, 4.25, dustZ + Math.sin(a) * 1.34), 0.10, PALETTE.steelDark, 14);
  }
  addPipeRun(solid, [
    [x - 0.85, 12.65, z - 0.4], [x - 0.85, 15.85, z - 0.6],
    [x + 0.62, 16.65, z - 1.1], [dustX, 11.85, dustZ], [dustX, 9.45, dustZ],
  ], 0.45, PALETTE.steelLight, { tubularSegs: 40, radialSegs: 18, flanges: true, endCollars: true });
  addPipeRun(solid, [
    [x + 0.95, 12.65, z + 0.4], [x + 0.95, 15.65, z - 0.1], [x + 0.62, 16.5, z - 1.0],
  ], 0.41, PALETTE.steelLight, { tubularSegs: 28, radialSegs: 18, flanges: true, endCollars: true });

  // 45° 双轨倾斜上料桥圆管桁架 + 一体门式支墩
  const skipStart = new T.Vector3(x - 10.6, 1.2, z + 0.9);
  const skipEnd = new T.Vector3(x - 0.8, 12.8, z + 0.9);
  addSpaceTruss(solid, skipStart, skipEnd, {
    width: 1.85, height: 1.35, bays: 8, chord: 0.12, web: 0.085,
    color: PALETTE.steelMid, webColor: PALETTE.steelDark, deck: true, deckColor: PALETTE.concreteMid,
  });
  for (const t of [0.34, 0.66]) {
    const p = skipStart.clone().lerp(skipEnd, t);
    addBridgePier(solid, p.x, furnaceHeight(p.x, p.z) - 0.45, p.y - 0.62, p.z, Math.PI * 0.5, 1.95, PALETTE.steelMid);
  }
  addArchitecturalBlock(solid, {
    x: x - 11.4, y: furnaceHeight(x - 11.4, z + 0.9) - 0.3, z: z + 0.9,
    w: 3.4, h: 3.6, d: 3.8, cornerR: 0.24, wallColor: PALETTE.concrete, trimColor: PALETTE.concreteDark,
  });

  return { skipStart, skipEnd, topPos: new T.Vector3(x + 0.4, 15.2, z) };
}

/** 40 段光滑半球顶三联热风炉 + 高耸航空警示烟囱（配法兰 T 型三通汇管）。 */
function addHotStovesAndChimney(solid, sig, sx, sz) {
  for (let i = 0; i < 3; i++) {
    const cx = sx + i * 2.88;
    const stovePts = [[1.32, 0], [1.24, 0.45], [1.22, 8.2]];
    for (let k = 1; k <= 8; k++) {
      const a = (k / 8) * Math.PI * 0.5;
      stovePts.push([Math.max(0.02, Math.cos(a) * 1.22), 8.2 + Math.sin(a) * 1.48]);
    }
    addLathePart(solid, stovePts, 40, m4(cx, 0, sz), i === 1 ? PALETTE.plasterBright : PALETTE.concrete);
    solid.cyl(1.27, 1.27, 0.22, 36, cx, 7.95, sz, PALETTE.steelDark);
    solid.cyl(1.27, 1.27, 0.20, 36, cx, 4.2, sz, PALETTE.steelMid);
    addPipeRun(solid, [[cx, 8.55, sz + 1.05], [cx, 8.55, sz + 1.85], [cx, 2.6, sz + 1.85]], 0.27, PALETTE.steelMid, {
      tubularSegs: 22, radialSegs: 14, endCollars: true,
    });
  }
  // 热风总管（接入高炉围管）
  addPipeRun(solid, [[sx - 3.4, 3.85, -0.6], [sx - 2.2, 2.6, sz + 1.85], [sx + 6.4, 2.6, sz + 1.85]], 0.36, PALETTE.steelLight, {
    tubularSegs: 26, radialSegs: 16, flanges: true, endCollars: true,
  });
  addExtruded(solid, makeRoundRectPath(6.8, 1.15, 0.18, 0, 0, true), 0.18, m4(sx + 2.88, 8.28, sz - 0.6, -Math.PI * 0.5, 0, 0), PALETTE.steelMid, { centerZ: false, bevelSize: 0.015 });
  addRailing(solid, new T.Vector3(sx - 0.45, 8.46, sz - 1.12), new T.Vector3(sx + 6.2, 8.46, sz - 1.12), { height: 0.45 });

  const chX = sx + 5.8;
  const chZ = sz - 4.6;
  const chY = furnaceHeight(chX, chZ) - 0.35;
  const chH = 16.6;
  addLathePart(solid, [
    [1.56, 0], [1.36, 0.8], [1.24, 2.6], [0.76, 13.5], [0.62, chH], [0.72, chH + 0.15], [0.54, chH + 0.18],
  ], 40, m4(chX, chY, chZ), PALETTE.plasterBright);
  sig.cyl(0.68, 0.72, 0.82, 36, chX, chY + chH - 2.2, chZ, PALETTE.signalYellow);
  sig.cyl(0.75, 0.79, 0.72, 36, chX, chY + chH - 4.4, chZ, PALETTE.signalYellow);
  // 烟道连管收口接入烟囱根部
  addPipeRun(solid, [[sx + 5.2, 1.4, sz], [chX - 0.9, chY + 1.5, chZ + 0.5], [chX, chY + 1.5, chZ]], 0.48, PALETTE.concreteMid, {
    tubularSegs: 18, radialSegs: 16, endCollars: true,
  });
  return new T.Vector3(chX, chY + chH + 0.3, chZ);
}

/** 36 段光滑联体六联筒仓 + 真挖窗洞一体提升塔 + 40×28 真圆球罐（一体圆环走道）。 */
function addSilosAndSpheres(solid, glass, sig) {
  const sx = 13.4;
  const sz = 1.6;
  addExtruded(solid, makeRoundRectPath(7.8, 5.2, 0.42, 0, 0, true), 0.65, m4(sx, -0.1, sz, -Math.PI * 0.5, 0, 0), PALETTE.concreteDark, { centerZ: false, bevelSize: 0.03 });

  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const cx = sx - 2.15 + c * 2.15;
      const cz = sz - 1.08 + r * 2.16;
      // 36 段光滑混凝土筒仓 + 圆滑钢环箍 + 内部卸料锥斗（无外贴生硬小方条！）
      solid.cyl(1.08, 1.08, 7.85, 36, cx, 0.5, cz, (r + c) % 2 === 0 ? PALETTE.plasterBright : PALETTE.concrete);
      solid.cyl(1.12, 1.12, 0.16, 36, cx, 7.65, cz, PALETTE.steelMid);
      solid.cyl(1.12, 1.12, 0.16, 36, cx, 5.3, cz, PALETTE.concreteMid);
      solid.cyl(1.12, 1.12, 0.16, 36, cx, 2.9, cz, PALETTE.concreteMid);
      solid.cyl(0.94, 0.24, 1.5, 24, cx, 0.65, cz, PALETTE.concreteMid);
    }
  }
  // 一体圆角联体筒仓顶盖板与封闭皮带机房
  addExtruded(solid, makeRoundRectPath(7.0, 4.7, 0.55, 0, 0, true), 0.24, m4(sx, 8.28, sz, -Math.PI * 0.5, 0, 0), PALETTE.concreteMid, { centerZ: false, bevelSize: 0.025 });
  addArchitecturalBlock(solid, {
    x: sx, y: 8.5, z: sz, w: 6.5, h: 1.45, d: 2.25, cornerR: 0.22,
    wallColor: PALETTE.concrete, trimColor: PALETTE.steelMid, plinthH: 0.14, parapetH: 0.16,
  });
  addSpaceTruss(solid, new T.Vector3(sx - 3.25, 9.1, sz), new T.Vector3(4.2, 9.25, -0.4), {
    width: 0.95, height: 0.85, bays: 5, chord: 0.088, web: 0.07, color: PALETTE.steelMid,
  });

  // 末端工业提升塔：采用真挖双条圆角竖向采光槽洞一体拉伸正面外墙，内退嵌深蓝灰玻璃！
  const tx = sx + 4.35;
  const tw = 2.65;
  const th = 11.4;
  const td = 2.6;
  // 底座与顶压檐
  addExtruded(solid, makeRoundRectPath(tw + 0.24, td + 0.24, 0.22, 0, 0, true), 0.45, m4(tx, 0, sz - 0.15, -Math.PI * 0.5, 0, 0), PALETTE.concreteMid, { centerZ: false, bevelSize: 0.025 });
  // 正面真开洞墙体 + 背侧一体包壳
  const frontFace = makeRoundRectPath(tw, th - 0.7, 0.14, 0, (th - 0.7) * 0.5, true);
  frontFace.holes.push(makeRoundRectPath(0.38, 7.6, 0.12, -0.54, 5.8, false));
  frontFace.holes.push(makeRoundRectPath(0.38, 7.6, 0.12, 0.54, 5.8, false));
  addExtruded(solid, frontFace, 0.36, m4(tx, 0.44, sz - 0.15 + td * 0.5 - 0.18), PALETTE.plasterBright, { bevelSize: 0.02 });
  glass.box(1.75, 7.8, 0.12, tx, 6.24, sz - 0.15 + td * 0.5 - 0.30, PALETTE.glassDeep);
  addExtruded(solid, makeRoundRectPath(tw, td - 0.32, 0.18, 0, 0, true), th - 0.7, m4(tx, 0.44, sz - 0.31, -Math.PI * 0.5, 0, 0), PALETTE.plasterBright, { centerZ: false, bevel: false });
  addExtruded(solid, makeRoundRectPath(tw + 0.22, td + 0.22, 0.22, 0, 0, true), 0.28, m4(tx, th - 0.26, sz - 0.15, -Math.PI * 0.5, 0, 0), PALETTE.concreteMid, { centerZ: false, bevelSize: 0.025 });

  // 屋顶 28 段光滑双旋风除尘器（严格置于剖切面后侧使剖面干净无悬空残片）
  for (const ox of [-0.52, 0.42]) {
    addLathePart(solid, [[0.10, 0], [0.44, 0.72], [0.44, 1.65], [0.22, 2.0], [0.02, 2.02]], 28, m4(tx + ox, th, sz - 1.35), PALETTE.steelLight);
  }
  solid.cyl(0.18, 0.18, 2.35, 20, tx + 0.85, th, sz - 1.35, PALETTE.steelDark);

  // 40×28 真圆光滑双联球形压力气罐 + 一体圆环孔赤道检修走道 + 弧面法兰支柱
  const spheres = [
    { x: -4.4, z: -5.2, r: 2.18 },
    { x: -9.5, z: -6.4, r: 1.76 },
  ];
  for (const sp of spheres) {
    const gy = furnaceHeight(sp.x, sp.z) - 0.2;
    const cy = gy + sp.r + 1.55;
    solid.add(new T.SphereGeometry(sp.r, 40, 28), m4(sp.x, cy, sp.z), PALETTE.plasterBright);

    // 真圆环孔赤道走道（外圆减内圆 hole 一体拉伸，绝不穿透球体内部！）
    const ringOuter = sp.r + 0.44;
    const ringShape = new T.Shape();
    ringShape.absarc(0, 0, ringOuter, 0, Math.PI * 2, false);
    const ringHole = new T.Path();
    ringHole.absarc(0, 0, sp.r - 0.04, 0, Math.PI * 2, true);
    ringShape.holes.push(ringHole);
    addExtruded(solid, ringShape, 0.12, m4(sp.x, cy - 0.06, sp.z, -Math.PI * 0.5, 0, 0), PALETTE.steelMid, {
      centerZ: false, curveSegments: 40, bevelSize: 0.015,
    });

    for (let i = 0; i < 14; i++) {
      const a0 = (i / 14) * Math.PI * 2;
      const a1 = ((i + 1) / 14) * Math.PI * 2;
      const rr = ringOuter - 0.05;
      addRailing(
        solid,
        new T.Vector3(sp.x + Math.cos(a0) * rr, cy + 0.06, sp.z + Math.sin(a0) * rr),
        new T.Vector3(sp.x + Math.cos(a1) * rr, cy + 0.06, sp.z + Math.sin(a1) * rr),
        { height: 0.42, postGap: 1.6, radius: 0.036, color: PALETTE.steelDark },
      );
    }

    addLathePart(solid, [[0.42, 0], [0.34, 0.25], [0.28, 0.62], [0.02, 0.65]], 24, m4(sp.x, cy + sp.r - 0.06, sp.z), PALETTE.steelMid);
    sig.cyl(0.32, 0.32, 0.15, 24, sp.x, cy + sp.r + 0.28, sp.z, PALETTE.signalYellow);
    solid.cyl(0.09, 0.09, 0.85, 14, sp.x, cy + sp.r + 0.48, sp.z, PALETTE.steelDark);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const topP = new T.Vector3(sp.x + Math.cos(a) * (sp.r - 0.03), cy - 0.04, sp.z + Math.sin(a) * (sp.r - 0.03));
      const botP = new T.Vector3(sp.x + Math.cos(a) * (sp.r + 0.42), gy - 0.15, sp.z + Math.sin(a) * (sp.r + 0.42));
      solid.cyl(0.18, 0.22, 0.4, 14, botP.x, gy - 0.35, botP.z, PALETTE.concreteDark);
      solid.pipe(botP, topP, 0.075, PALETTE.steelDark, 12);
      const a2 = ((i + 1) / 8) * Math.PI * 2;
      const midA = botP.clone().lerp(topP, 0.42);
      const midB = new T.Vector3(sp.x + Math.cos(a2) * (sp.r + 0.22), midA.y, sp.z + Math.sin(a2) * (sp.r + 0.22));
      solid.pipe(midA, midB, 0.040, PALETTE.steelLight, 8);
    }
    addPipeRun(solid, [
      [sp.x, cy - sp.r + 0.08, sp.z],
      [sp.x, gy + 0.65, sp.z],
      [sp.x + 2.4, gy + 0.65, sp.z + 2.2],
    ], 0.21, PALETTE.steelLight, { tubularSegs: 18, radialSegs: 14, endCollars: true });
  }
}

/** 横贯跨谷架空工业管廊栈桥（一体弧形防雨顶罩 + 一体门式桥墩 + 右端圆角转运站收口）。 */
function addPipeGalleryBridge(solid, glass, sig, zAxis) {
  const yDeck = 2.85;
  const endX = 16.8;
  const totalLen = endX - -29.5;
  const midX = (-29.5 + endX) * 0.5;

  addSpaceTruss(solid, new T.Vector3(-29.5, yDeck, zAxis), new T.Vector3(endX, yDeck, zAxis), {
    width: 1.72, height: 1.40, bays: 18, chord: 0.11, web: 0.08,
    color: PALETTE.steelMid, webColor: PALETTE.steelDark, deck: true, deckColor: PALETTE.concrete,
  });
  // 一体成型抛物线弧形皮带廊防雨拱罩（替代呆板平顶薄板！）
  const hoodShape = makeMonolithicArchShellShape(1.96, 0.08, 0.36, 0.10, 0.12);
  addExtruded(solid, hoodShape, totalLen, m4(midX, yDeck + 0.66, zAxis, 0, Math.PI * 0.5, 0), PALETTE.plasterBright, {
    curveSegments: 24, bevelSize: 0.015,
  });

  solid.pipe(new T.Vector3(-29.5, yDeck - 1.05, zAxis - 0.42), new T.Vector3(endX, yDeck - 1.05, zAxis - 0.42), 0.33, PALETTE.steelLight, 18);
  solid.pipe(new T.Vector3(-29.5, yDeck - 1.05, zAxis + 0.42), new T.Vector3(endX, yDeck - 1.05, zAxis + 0.42), 0.27, PALETTE.concreteMid, 18);

  // 右端一体圆角工业皮带转运站塔楼（含带窗层与斜升连廊平滑衔接收口）
  const thX = endX + 1.5;
  const thY = furnaceHeight(thX, zAxis) - 0.25;
  addModernTower(solid, glass, {
    x: thX, y: thY, z: zAxis, w: 3.15, h: 6.15, d: 3.25,
    floors: 3, style: 'ribbon', crown: false,
    wallColor: PALETTE.concrete, slabColor: PALETTE.concreteDark,
  });
  sig.box(2.8, 0.16, 0.12, thX, thY + 4.45, zAxis + 1.66, PALETTE.signalYellow);
  addSpaceTruss(solid, new T.Vector3(thX - 0.2, thY + 4.5, zAxis - 1.2), new T.Vector3(17.7, 8.6, 2.8), {
    width: 1.05, height: 0.9, bays: 4, chord: 0.09, web: 0.072, color: PALETTE.steelMid, deck: true, deckColor: PALETTE.concreteMid,
  });

  const pierXs = [-26.2, -20.5, -14.8, -9.2, -3.5, 2.2, 8.2, 13.8];
  const nodePositions = [];
  for (const px of pierXs) {
    const gy = furnaceHeight(px, zAxis) - 0.55;
    addBridgePier(solid, px, gy, yDeck - 0.70, zAxis, Math.PI * 0.5, 2.15, PALETTE.concreteMid);
    // 桥墩位置管道环形托箍
    solid.cyl(0.40, 0.40, 0.22, 18, px, yDeck - 1.05, zAxis - 0.42, PALETTE.steelDark, 0, 0, Math.PI * 0.5);
    solid.cyl(0.34, 0.34, 0.22, 18, px, yDeck - 1.05, zAxis + 0.42, PALETTE.steelDark, 0, 0, Math.PI * 0.5);
    if (px >= -21) {
      sig.cyl(0.14, 0.16, 0.14, 14, px, yDeck + 0.80, zAxis + 0.90, PALETTE.signalYellow);
      nodePositions.push(new T.Vector3(px, yDeck + 0.98, zAxis + 0.90));
    }
  }
  return nodePositions;
}

export function buildFurnaceScene({ sharedUniforms, clipPlane }) {
  const group = new T.Group();
  const planes = [clipPlane];

  const solidMat = createModelMaterial(sharedUniforms, { clippingPlanes: planes, key: 'furnace' });
  const glassMat = createGlassMaterial({ clippingPlanes: planes });
  const sigMat = createSignalMaterial({ clippingPlanes: planes });

  const solid = new GeometryBatcher();
  const glass = new GeometryBatcher();
  const sig = new GeometryBatcher();

  const terrain = createTerrainMesh(furnaceHeight, {
    width: 118, depth: 90, segX: 140, segZ: 112,
    centerX: 0, centerZ: -1.2, fadeRx: 46, fadeRz: 35,
    minorStep: 0.68, majorStep: 2.72, benchY: -1.35, terraceBlend: 0.48,
    clippingPlanes: planes,
  });
  group.add(terrain);

  const nodePositions = addPipeGalleryBridge(solid, glass, sig, 6.4);
  const { skipStart, skipEnd, topPos } = addBlastFurnace(solid, sig, 1.2, -0.6);
  const chimneyTop = addHotStovesAndChimney(solid, sig, 7.6, -3.4);
  addSilosAndSpheres(solid, glass, sig);

  const solidMesh = new T.Mesh(solid.build(), solidMat);
  solidMesh.castShadow = solidMesh.receiveShadow = true;
  const glassMesh = new T.Mesh(glass.build(), glassMat);
  glassMesh.castShadow = glassMesh.receiveShadow = true;
  const sigMesh = new T.Mesh(sig.build(), sigMat);
  sigMesh.castShadow = true;
  group.add(solidMesh, glassMesh, sigMesh);

  // 动态装配体 1：45° 斜桥圆滑鼓形信号黄矿料车
  const skipDir = skipEnd.clone().sub(skipStart);
  const skipPitch = Math.atan2(skipDir.y, Math.hypot(skipDir.x, skipDir.z));
  const makeSkipCar = zOff => {
    const g = new T.Group();
    const b = new GeometryBatcher();
    const s = new GeometryBatcher();
    s.cyl(0.32, 0.32, 1.08, 18, 0, 0.42, 0, PALETTE.signalYellow, 0, 0, Math.PI * 0.5);
    addExtruded(b, makeRoundRectPath(1.24, 0.68, 0.1, 0, 0, true), 0.18, m4(0, 0.04, 0, -Math.PI * 0.5, 0, 0), PALETTE.steelDark, { centerZ: false, bevelSize: 0.015 });
    const m1 = new T.Mesh(b.build(), solidMat);
    const m2 = new T.Mesh(s.build(), sigMat);
    m1.castShadow = m2.castShadow = true;
    g.add(m1, m2);
    g.rotation.z = skipPitch;
    g.userData.zOff = zOff;
    group.add(g);
    return g;
  };
  const skipCarA = makeSkipCar(-0.42);
  const skipCarB = makeSkipCar(0.42);

  // 动态装配体 2：光滑圆润轻烟椭球
  const steamMat = new T.MeshStandardMaterial({ color: 0xe6ecf2, roughness: 1, transparent: true, opacity: 0.13, depthWrite: false });
  const steamPuffs = Array.from({ length: 3 }, (_, i) => {
    const m = new T.Mesh(new T.SphereGeometry(0.50, 20, 14), steamMat.clone());
    m.userData = { origin: i < 2 ? topPos : chimneyTop, phase: i * 0.33 };
    group.add(m);
    return m;
  });

  // 动态装配体 3：障碍灯与管廊脉动灯
  const beaconMat = createBeaconMaterial(0xff5238, 0.9);
  const chimneyBeacon = new T.Mesh(new T.SphereGeometry(0.19, 14, 10), beaconMat);
  chimneyBeacon.position.copy(chimneyTop);
  group.add(chimneyBeacon);

  const pulseMat = createBeaconMaterial(PALETTE.signalYellow, 0.7);
  const pulseGeo = new GeometryBatcher();
  for (const p of nodePositions) pulseGeo.add(new T.SphereGeometry(0.11, 12, 8), m4(p.x, p.y, p.z), PALETTE.signalYellow);
  group.add(new T.Mesh(pulseGeo.build(), pulseMat));

  const cutIndicator = createCutIndicator(26, 16.2);
  cutIndicator.position.set(5.5, 0, 0.55);
  group.add(cutIndicator);

  return {
    group,
    cutIndicator,
    cutPlane: { normal: new T.Vector3(0, 0, -1), constant: 0.55 },
    fadeRadius: 46,
    fadeCenter: [0, -1.2],
    sunPos: new T.Vector3(-26, 33, 22),
    sunTarget: new T.Vector3(4, 3, -1),
    shadowSpan: 29,
    camera: {
      target: new T.Vector3(2.8, 5.4, -0.5),
      azimuth: -0.42,
      elevation: 0.28,
      distance: 51.5,
    },
    cutCamera: {
      target: new T.Vector3(5.2, 5.6, -0.8),
      azimuth: -0.14,
      elevation: 0.22,
      distance: 46.5,
    },
    update(time, _dt, reduced) {
      const phase = reduced ? 0.35 : (time * 0.14) % 1;
      const tri = phase < 0.5 ? phase * 2 : (1 - phase) * 2;
      const smooth = tri * tri * (3 - 2 * tri);
      skipCarA.position.lerpVectors(skipStart, skipEnd, 0.08 + smooth * 0.84);
      skipCarA.position.y += 0.22;
      skipCarA.position.z += skipCarA.userData.zOff;
      skipCarB.position.lerpVectors(skipStart, skipEnd, 0.08 + (1 - smooth) * 0.84);
      skipCarB.position.y += 0.22;
      skipCarB.position.z += skipCarB.userData.zOff;

      for (const puff of steamPuffs) {
        const u = reduced ? 0.35 : (time * 0.22 + puff.userData.phase) % 1;
        const o = puff.userData.origin;
        puff.position.set(o.x + u * 1.1, o.y + 0.15 + u * 1.55, o.z - u * 0.35);
        puff.scale.set(0.75 + u * 1.0, 0.34 + u * 0.42, 0.72 + u * 0.85);
        puff.material.opacity = Math.sin(u * Math.PI) * 0.13;
      }
      beaconMat.opacity = reduced ? 0.85 : 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(time * 2.2), 2);
      pulseMat.opacity = reduced ? 0.75 : 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(time * 3.1));
    },
  };
}
