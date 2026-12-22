import * as T from 'three';
import {
  GeometryBatcher,
  m4,
  makeRoundRectPath,
  addExtruded,
  makeMonolithicArchShellShape,
  makeArchGableWallShape,
  addArchitecturalBlock,
  addLathePart,
  addSpaceTruss,
  addParabolicArchTruss,
  addRailing,
  addStairFlight,
} from './结构构件库.mjs';
import {
  addModernTower,
  addBridgePier,
  createRadarAssembly,
  mountFieldAircraftWhiteModels,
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
 * 01 · 空军基地中枢（airbase_hub，V011-C 一体连续曲面成型 + 现场真实战机白模版，Airbase 坐标 [-134, 100]）：
 * 机库屋面与主拱肋采用闭合抛物线截面一体拉伸，山墙真挖洞，空管塔台复合折面一体拉伸，并挂载 US_F22 / US_F35A 现场无贴图白模。
 */

function airbaseHeight(x, z) {
  const padX = T.MathUtils.smoothstep(x, -9.4, -5.2) * (1 - T.MathUtils.smoothstep(x, 27.5, 35.5));
  const padZ = T.MathUtils.smoothstep(z, -14.5, -9.8) * (1 - T.MathUtils.smoothstep(z, 10.6, 15.8));
  const apronMask = padX * padZ;

  const valley = -4.9 * (1 - T.MathUtils.smoothstep(x, -18.5, -5.6));
  const backRidge =
    4.6 * (1 - T.MathUtils.smoothstep(z, -22.5, -10.2)) *
    (0.68 + 0.32 * Math.sin(x * 0.13 + 0.5));
  const frontDrop = -2.2 * T.MathUtils.smoothstep(z, 11.2, 20.5);
  const undul =
    Math.sin(x * 0.10 + z * 0.09) * 0.55 +
    Math.cos(x * 0.08 - z * 0.12) * 0.42;

  return T.MathUtils.lerp(valley + backRidge + frontDrop + undul - 0.65, 0.0, apronMask);
}

/**
 * 构造一体成型抛物线双面拱壳巨型机库（0 瓦片拼缝、真挖洞山墙、一体梯形斜切扶壁）。
 */
function addMonolithicGiantHangar(solid, glass, sig, opts) {
  const { x, z, ry = 0, span = 10.8, length = 11.8, rise = 4.6, wallH = 2.55, primary = true } = opts;
  const base = m4(x, 0, z, 0, ry, 0);
  const putM = (lx, ly, lz, lrx = 0, lry = 0, lrz = 0) => base.clone().multiply(m4(lx, ly, lz, lrx, lry, lrz));

  const halfS = span * 0.5;
  const halfL = length * 0.5;

  // 1. 一体圆角混凝土台基（沉入地面防悬空）
  addExtruded(solid, makeRoundRectPath(span + 2.5, length + 2.2, 0.36, 0, 0, true), 0.36, putM(0, -0.26, 0, -Math.PI * 0.5, 0, 0), PALETTE.concreteMid, { centerZ: false, bevelSize: 0.03 });

  // 2. 一体成型主屋面双面抛物线拱壳
  const shellShape = makeMonolithicArchShellShape(span, wallH, rise, 0.32, 0.56);
  addExtruded(solid, shellShape, length - 0.24, base, PALETTE.concrete, { curveSegments: 44, bevelSize: 0.035, bevelThickness: 0.035, creaseAngle: 0.78 });

  // 3. 外露一体成型变截面巨型主拱肋 + 一体梯形抗爆扶壁（拱肋与扶壁同一截面族无缝融合）
  const ribCount = primary ? 6 : 5;
  const ribShape = makeMonolithicArchShellShape(span + 0.52, wallH + 0.04, rise + 0.34, 0.36, 0.34);
  const buttressShape = new T.Shape();
  buttressShape.moveTo(0, -0.1);
  buttressShape.lineTo(0.95, -0.1);
  buttressShape.lineTo(0.32, wallH + 0.12);
  buttressShape.lineTo(-0.1, wallH + 0.12);
  buttressShape.closePath();
  const buttressShapeL = new T.Shape();
  buttressShapeL.moveTo(0.1, wallH + 0.12);
  buttressShapeL.lineTo(-0.32, wallH + 0.12);
  buttressShapeL.lineTo(-0.95, -0.1);
  buttressShapeL.lineTo(0, -0.1);
  buttressShapeL.closePath();

  for (let r = 0; r < ribCount; r++) {
    const rz = -halfL + (r / (ribCount - 1)) * length;
    const isEnd = r === 0 || r === ribCount - 1;
    const ribDepth = isEnd ? 0.54 : 0.36;
    addExtruded(solid, ribShape, ribDepth, putM(0, 0, rz), PALETTE.plasterBright, {
      curveSegments: 44,
      bevelSize: 0.03,
      bevelThickness: 0.03,
      creaseAngle: 0.78,
    });
    addExtruded(solid, buttressShape, ribDepth * 1.06, putM(halfS + 0.12, 0, rz), PALETTE.concreteMid, { bevelSize: 0.025 });
    addExtruded(solid, buttressShapeL, ribDepth * 1.06, putM(-halfS - 0.12, 0, rz), PALETTE.concreteMid, { bevelSize: 0.025 });
  }

  // 屋脊通长流线型采光天窗（一体圆角压顶框 + 凹嵌玻璃脊）
  addExtruded(solid, makeRoundRectPath(1.76, length - 0.8, 0.24, 0, 0, true), 0.26, putM(0, wallH + rise + 0.22, 0, -Math.PI * 0.5, 0, 0), PALETTE.plasterBright, { centerZ: false, bevelSize: 0.03 });
  addExtruded(glass, makeRoundRectPath(1.36, length - 1.2, 0.16, 0, 0, true), 0.16, putM(0, wallH + rise + 0.36, 0, -Math.PI * 0.5, 0, 0), PALETTE.glassDeep, { centerZ: false, bevel: false });

  // 4. 背面山墙：一体真挖高位条窗洞口 + 附建圆角动力机房
  const backWall = makeArchGableWallShape(span - 0.3, wallH, rise - 0.1, 0, 0, false);
  backWall.holes.push(makeRoundRectPath(span * 0.64, 0.96, 0.14, 0, wallH + 0.62, false));
  addExtruded(solid, backWall, 0.48, putM(0, 0, -halfL + 0.18), PALETTE.concrete, { curveSegments: 36, bevelSize: 0.025 });
  glass.add(new T.BoxGeometry(span * 0.66, 1.04, 0.14), putM(0, wallH + 0.62, -halfL + 0.20), PALETTE.glassDeep);
  addArchitecturalBlock(solid, {
    x: x - Math.sin(ry) * (-halfL - 0.82), y: 0, z: z + Math.cos(ry) * (-halfL - 0.82),
    w: span * 0.48, h: 1.55, d: 1.35, ry, wallColor: PALETTE.concreteMid, trimColor: PALETTE.concreteDark,
  });

  // 5. 正面山墙：一体真挖矩形机库大门洞口与拱顶半月形高窗（0 重叠、0 共面闪烁！）
  const doorH = wallH + 1.48;
  const openSpan = span - 1.35;
  const frontGable = makeArchGableWallShape(span - 0.2, wallH, rise - 0.08, openSpan, doorH, true);
  addExtruded(solid, frontGable, 0.46, putM(0, 0, halfL - 0.16), PALETTE.concrete, { curveSegments: 40, bevelSize: 0.028 });

  // 拱顶半月高窗退进镶嵌整块弧面玻璃与一体竖向细格栅
  const lw = (span - 0.2) * 0.35;
  const ly0 = doorH + 0.42;
  const lRise = Math.max(0.65, wallH + rise - ly0 - 0.45);
  const glassLunette = new T.Shape();
  glassLunette.moveTo(-lw, ly0);
  glassLunette.quadraticCurveTo(0, ly0 + lRise * 1.88, lw, ly0);
  glassLunette.closePath();
  addExtruded(glass, glassLunette, 0.12, putM(0, 0, halfL - 0.22), PALETTE.glassDeep, { curveSegments: 28, bevel: false });
  for (const kx of [-0.55, -0.18, 0.18, 0.55]) {
    const mx = kx * lw;
    const mh = lRise * (1 - kx * kx) * 0.94;
    if (mh > 0.25) {
      solid.add(new T.BoxGeometry(0.11, mh, 0.22), putM(mx, ly0 + mh * 0.5, halfL - 0.18), PALETTE.plasterBright);
    }
  }

  // 一体悬挑重型龙门导轨过梁 + 信号黄净空警示带 + 叠收分段大门扇
  addExtruded(
    solid,
    makeRoundRectPath(span + 0.72, 0.42, 0.08, 0, 0, true),
    0.58,
    putM(0, doorH + 0.16, halfL + 0.10),
    PALETTE.steelDark,
    { bevelSize: 0.02 },
  );
  sig.add(new T.BoxGeometry(openSpan * 0.86, 0.12, 0.10), putM(0, doorH - 0.01, halfL + 0.36), PALETTE.signalYellow);

  const leafW = span * 0.122;
  for (const sx of [-1, 1]) {
    for (let leaf = 0; leaf < 3; leaf++) {
      const lx = sx * (openSpan * 0.5 - leafW * (0.48 + leaf * 0.34));
      const lz = halfL + 0.08 - leaf * 0.15;
      addExtruded(
        solid,
        makeRoundRectPath(leafW, doorH - 0.06, 0.04, 0, 0, true),
        0.11,
        putM(lx, (doorH - 0.06) * 0.5, lz),
        leaf === 2 ? PALETTE.steelLight : PALETTE.plasterBright,
        { bevelSize: 0.015 },
      );
    }
  }

  // 6. 机库内部圆管钢拱网架 + 信号黄桥式行车梁（C 键剖切与半开洞口展现精密工业内构）
  if (primary) {
    for (let i = 1; i <= 3; i++) {
      const az = -halfL + (i / 4) * length;
      addParabolicArchTruss(solid, putM(0, wallH - 0.32, az), {
        span: span - 1.25, rise: rise - 0.42, depth: 0.38, segments: 14,
        chord: 0.068, web: 0.046, color: PALETTE.steelMid, webColor: PALETTE.steelDark,
      });
    }
    for (const sx of [-1, 1]) {
      solid.add(new T.BoxGeometry(0.32, 0.38, length - 0.8), putM(sx * (halfS - 0.78), wallH + 0.25, 0), PALETTE.steelMid);
    }
    sig.add(new T.BoxGeometry(span - 1.6, 0.28, 0.22), putM(0, wallH + 0.58, -1.1), PALETTE.signalYellow);
    sig.add(new T.BoxGeometry(span - 1.6, 0.28, 0.22), putM(0, wallH + 0.58, -1.75), PALETTE.signalYellow);
    solid.add(new T.BoxGeometry(1.05, 0.38, 1.05), putM(-1.3, wallH + 0.74, -1.42), PALETTE.steelDark);
    // 地面中轴信号黄滑出引导线
    sig.add(new T.BoxGeometry(0.20, 0.035, length + 5.2), putM(0, 0.085, 2.4), PALETTE.signalYellow);
    sig.add(new T.BoxGeometry(3.2, 0.035, 0.20), putM(0, 0.085, 2.9), PALETTE.signalYellow);
  }
}

/**
 * 构造一体复合截面空管塔台（塔柱与双翼墙由单一闭合八边折面 Shape 垂直拉伸直通塔顶，0 穿插拼缝！）。
 */
function addMonolithicControlTower(solid, glass, sig, x, z) {
  const base = m4(x, 0, z);
  const tr = (lx, ly, lz) => new T.Vector3(lx, ly, lz).applyMatrix4(base);

  // 1. 底部一体圆角环框二层航管附楼 + 圆角悬挑雨篷
  addModernTower(solid, glass, {
    x: x - 1.45, y: 0, z: z - 0.55, w: 5.3, h: 2.55, d: 4.1,
    floors: 2, style: 'ribbon', crown: false,
    wallColor: PALETTE.plasterBright, slabColor: PALETTE.concreteMid,
  });
  addExtruded(
    solid,
    makeRoundRectPath(2.2, 1.25, 0.16, 0, 0, true),
    0.14,
    m4(x - 1.55, 1.32, z + 1.9, -Math.PI * 0.5, 0, 0),
    PALETTE.plasterBright,
    { centerZ: false, bevelSize: 0.02 },
  );

  // 2. 一体成型双翼折面带电梯凹槽核心塔柱（单一闭合水平截面垂直拉伸 10.45 单位！）
  const shaftH = 10.45;
  const shaftPlan = new T.Shape();
  // 顺滑对称折面轮廓：左右两侧自带外展剪力翼肋，正面带内退观景电梯凹槽，背面削角收腰
  const pts = [
    [-0.44, -1.32], [0.44, -1.32],
    [1.18, -1.32], [1.28, -1.10], [1.28, 1.15], [1.08, 1.34], [0.46, 1.34],
    [0.46, 0.92], [-0.46, 0.92], // 正面内退 0.42 深度的观景电梯玻璃槽！
    [-0.46, 1.34], [-1.08, 1.34], [-1.28, 1.15], [-1.28, -1.10], [-1.18, -1.32],
  ];
  // 注意 rotateX(-PI/2) 后局部 +Y 映射向世界 -Z，因此将 pz 取负使电梯槽朝向世界 +Z 正面
  shaftPlan.moveTo(pts[0][0], -pts[0][1]);
  for (let i = 1; i < pts.length; i++) shaftPlan.lineTo(pts[i][0], -pts[i][1]);
  shaftPlan.closePath();

  addExtruded(
    solid,
    shaftPlan,
    shaftH,
    m4(x, 0, z, -Math.PI * 0.5, 0, 0),
    PALETTE.plasterBright,
    { centerZ: false, bevelSize: 0.03, bevelThickness: 0.03, creaseAngle: 0.5 },
  );
  // 内嵌在真凹槽里的通高观景电梯玻璃幕墙（零表面贴片感）
  glass.add(new T.BoxGeometry(0.90, 8.2, 0.22), base.clone().multiply(m4(0, 5.65, 1.02)), PALETTE.glassDeep);
  // 塔柱上部嵌入式信号黄航站环带
  addExtruded(
    sig,
    makeRoundRectPath(2.64, 2.52, 0.16, 0, 0, true),
    0.22,
    m4(x, 8.85, z, -Math.PI * 0.5, 0, 0),
    PALETTE.signalYellow,
    { centerZ: false, bevelSize: 0.015 },
  );

  // 3. 侧面轻盈外部折跑消防钢梯
  const stairX = 1.44;
  addStairFlight(solid, tr(stairX, 0.2, 0.92), 3.1, -1.85, 0.46, 0, PALETTE.steelMid);
  addExtruded(solid, makeRoundRectPath(0.94, 0.94, 0.12, 0, 0, true), 0.13, m4(x + stairX + 0.05, 3.28, z - 1.02, -Math.PI * 0.5, 0, 0), PALETTE.steelLight, { centerZ: false, bevelSize: 0.015 });
  addStairFlight(solid, tr(stairX + 0.08, 3.35, -0.92), 3.1, 1.85, 0.46, 0, PALETTE.steelMid);
  addExtruded(solid, makeRoundRectPath(0.94, 0.94, 0.12, 0, 0, true), 0.13, m4(x + stairX + 0.05, 6.42, z + 1.02, -Math.PI * 0.5, 0, 0), PALETTE.steelLight, { centerZ: false, bevelSize: 0.015 });
  addStairFlight(solid, tr(stairX, 6.48, 0.92), 2.95, -1.85, 0.46, 0, PALETTE.steelMid);

  // 4. 36 段流线圆滑悬挑承托锥盘 + 环形检修廊与圆管护栏（彻底消除八角饼棱面！）
  const platY = 10.45;
  const platR = 2.12;
  addLathePart(
    solid,
    [[1.18, platY - 1.15], [1.45, platY - 0.48], [platR, platY - 0.08], [platR, platY + 0.14], [1.52, platY + 0.16]],
    36,
    base,
    PALETTE.concreteMid,
  );
  for (let i = 0; i < 12; i++) {
    const a0 = (i / 12) * Math.PI * 2;
    const a1 = ((i + 1) / 12) * Math.PI * 2;
    const rr = platR - 0.07;
    addRailing(
      solid,
      tr(Math.cos(a0) * rr, platY + 0.14, Math.sin(a0) * rr),
      tr(Math.cos(a1) * rr, platY + 0.14, Math.sin(a1) * rr),
      { height: 0.42, postGap: 1.4, radius: 0.036, color: PALETTE.steelDark },
    );
  }

  // 5. 高分段圆滑外倾全景玻璃管制室 + 刀锋流线飞碟挑檐（36 段丝滑连续曲面）
  const cabBotY = 10.55;
  const cabTopY = 12.68;
  const rBot = 1.56;
  const rTop = 2.18;
  addLathePart(glass, [[rBot - 0.06, cabBotY + 0.25], [rTop - 0.06, cabTopY - 0.04]], 36, base, PALETTE.glassDeep);
  addLathePart(solid, [[rBot - 0.12, cabBotY], [rBot + 0.08, cabBotY + 0.38], [rBot - 0.06, cabBotY + 0.40]], 36, base, PALETTE.plasterBright);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.15;
    solid.pipe(
      tr(Math.cos(a) * (rBot + 0.01), cabBotY + 0.35, Math.sin(a) * (rBot + 0.01)),
      tr(Math.cos(a) * (rTop + 0.01), cabTopY + 0.02, Math.sin(a) * (rTop + 0.01)),
      0.055,
      PALETTE.concrete,
      12,
    );
  }
  addLathePart(
    solid,
    [[rTop - 0.1, cabTopY - 0.02], [rTop + 0.48, cabTopY + 0.04], [rTop + 0.52, cabTopY + 0.16], [rTop + 0.05, cabTopY + 0.36], [0.65, cabTopY + 0.42], [0.02, cabTopY + 0.42]],
    36,
    base,
    PALETTE.plasterBright,
  );

  // 内部环形管制台与楼板（C 键剖切看点）
  addLathePart(solid, [[0.65, cabBotY + 0.2], [1.15, cabBotY + 0.2], [1.10, cabBotY + 0.72], [0.75, cabBotY + 0.72]], 28, base, PALETTE.concreteMid);
  sig.cyl(0.96, 0.96, 0.10, 28, x, cabBotY + 0.72, z, PALETTE.signalYellow);
  solid.cyl(0.32, 0.32, 2.05, 20, x, cabBotY + 0.1, z, PALETTE.steelMid);
  for (const ly of [3.4, 6.2, 8.6]) {
    solid.cyl(0.88, 0.88, 0.16, 20, x, ly, z, PALETTE.concreteDark);
  }

  // 顶部流线雷达圆台基座与双通信鞭状天线
  addLathePart(solid, [[0.72, cabTopY + 0.38], [0.56, cabTopY + 0.82], [0.46, cabTopY + 1.02], [0.02, cabTopY + 1.02]], 28, base, PALETTE.steelLight);
  solid.pipe(tr(-1.22, cabTopY + 0.34, -0.85), tr(-1.22, cabTopY + 2.48, -0.85), 0.038, PALETTE.steelDark, 10);
  solid.pipe(tr(1.28, cabTopY + 0.34, -0.80), tr(1.28, cabTopY + 1.88, -0.80), 0.036, PALETTE.steelDark, 10);

  return new T.Vector3(x, cabTopY + 1.0, z);
}

/** 构造一体梯形护坡路基 09 主跑道端头 + 跨谷钢桁架 ALS 进近灯桥。 */
function addRunwayAndApproachBridge(solid, sig, zAxis) {
  const deckY = 0.08;
  // 1. 左侧跨谷 ALS 空间圆管钢桁架灯桥
  addSpaceTruss(solid, new T.Vector3(-29.0, deckY - 0.55, zAxis), new T.Vector3(-8.2, deckY - 0.55, zAxis), {
    width: 1.5, height: 0.92, bays: 10, chord: 0.105, web: 0.08,
    color: PALETTE.steelMid, webColor: PALETTE.steelDark, deck: true, deckColor: PALETTE.concrete,
  });
  for (const px of [-26.5, -21.8, -17.2, -12.6, -8.8]) {
    const gy = airbaseHeight(px, zAxis) - 0.5;
    addBridgePier(solid, px, gy, deckY - 0.92, zAxis, Math.PI * 0.5, 1.85, PALETTE.concreteMid);
  }
  const rabbitPositions = [];
  const barXs = [-23.4, -20.8, -18.2, -15.6, -13.0, -10.5, -8.8];
  barXs.forEach((bx, idx) => {
    const barW = idx === 4 ? 5.2 : 2.8;
    addExtruded(solid, makeRoundRectPath(0.18, barW, 0.06, 0, 0, true), 0.13, m4(bx, deckY + 0.16, zAxis, -Math.PI * 0.5, 0, 0), PALETTE.steelLight, { centerZ: false, bevelSize: 0.015 });
    solid.pipe(new T.Vector3(bx, deckY - 0.1, zAxis - barW * 0.35), new T.Vector3(bx, deckY + 0.2, zAxis - barW * 0.35), 0.042, PALETTE.steelDark, 8);
    solid.pipe(new T.Vector3(bx, deckY - 0.1, zAxis + barW * 0.35), new T.Vector3(bx, deckY + 0.2, zAxis + barW * 0.35), 0.042, PALETTE.steelDark, 8);
    const lamps = idx === 4 ? 7 : 3;
    for (let k = 0; k < lamps; k++) {
      const lz = zAxis + (k - (lamps - 1) * 0.5) * 0.72;
      solid.cyl(0.085, 0.095, 0.16, 12, bx, deckY + 0.28, lz, PALETTE.steelDark, 0, 0, Math.PI * 0.5);
      if (k !== Math.floor(lamps / 2)) {
        sig.cyl(0.065, 0.065, 0.05, 12, bx - 0.08, deckY + 0.34, lz, PALETTE.signalYellow, 0, 0, Math.PI * 0.5);
      }
    }
    rabbitPositions.push(new T.Vector3(bx, deckY + 0.40, zAxis));
  });

  // 2. 一体成型斜坡梯形路堤 09 主跑道（两侧 45° 混凝土护坡自然咬合台地，消除厚方砖感！）
  const rLen = 40.5;
  const rMidX = 12.0;
  const rW = 6.2;
  const embShape = new T.Shape();
  embShape.moveTo(-(rW * 0.5 + 1.45), -1.35);
  embShape.lineTo(-(rW * 0.5 + 0.42), deckY - 0.03);
  embShape.lineTo(rW * 0.5 + 0.42, deckY - 0.03);
  embShape.lineTo(rW * 0.5 + 1.45, -1.35);
  embShape.closePath();
  addExtruded(
    solid,
    embShape,
    rLen,
    m4(rMidX, 0, zAxis, 0, Math.PI * 0.5, 0),
    PALETTE.concreteMid,
    { bevelSize: 0.03, creaseAngle: 0.45 },
  );
  // 跑道端头一体圆角混凝土桥台胸墙
  addExtruded(
    solid,
    makeRoundRectPath(rW + 1.5, 1.75, 0.18, 0, -0.78, true),
    0.85,
    m4(-8.3, 0, zAxis, 0, Math.PI * 0.5, 0),
    PALETTE.concreteDark,
    { bevelSize: 0.03 },
  );
  // 沥青道面与清晰助航标线
  solid.box(rLen - 0.1, 0.09, rW, rMidX, deckY + 0.015, zAxis, PALETTE.asphalt);
  for (const sz of [-1, 1]) {
    solid.box(rLen - 0.6, 0.04, 0.22, rMidX, deckY + 0.065, zAxis + sz * (rW * 0.5 - 0.32), PALETTE.plasterBright);
  }
  for (let i = 0; i < 8; i++) {
    const pz = zAxis - 2.35 + (i / 7) * 4.7;
    if (Math.abs(pz - zAxis) < 0.28) continue;
    solid.box(2.15, 0.04, 0.30, -6.35, deckY + 0.065, pz, PALETTE.plasterBright);
  }
  sig.box(0.30, 0.045, rW - 0.8, -7.85, deckY + 0.068, zAxis, PALETTE.signalYellow);

  const d0x = -4.25;
  const d0z = zAxis - 0.75;
  solid.box(1.15, 0.04, 0.17, d0x, deckY + 0.068, d0z - 0.36, PALETTE.plasterBright);
  solid.box(1.15, 0.04, 0.17, d0x, deckY + 0.068, d0z + 0.36, PALETTE.plasterBright);
  solid.box(0.17, 0.04, 0.88, d0x - 0.48, deckY + 0.068, d0z, PALETTE.plasterBright);
  solid.box(0.17, 0.04, 0.88, d0x + 0.48, deckY + 0.068, d0z, PALETTE.plasterBright);
  const d9z = zAxis + 0.75;
  solid.box(1.15, 0.04, 0.17, d0x, deckY + 0.068, d9z + 0.36, PALETTE.plasterBright);
  solid.box(0.65, 0.04, 0.17, d0x + 0.25, deckY + 0.068, d9z - 0.36, PALETTE.plasterBright);
  solid.box(0.17, 0.04, 0.88, d0x + 0.48, deckY + 0.068, d9z, PALETTE.plasterBright);
  solid.box(0.17, 0.04, 0.88, d0x - 0.02, deckY + 0.068, d9z, PALETTE.plasterBright);
  solid.box(0.17, 0.04, 0.74, d0x - 0.48, deckY + 0.068, d9z + 0.06, PALETTE.plasterBright);

  for (let cx = -1.2; cx <= 29.0; cx += 3.2) {
    sig.box(1.65, 0.042, 0.20, cx, deckY + 0.068, zAxis, PALETTE.signalYellow);
  }
  // 宽阔一体圆角机库前停机坪与联络滑行道（自然衔接机库大门与 09 主跑道，彻底消除机库与跑道贴边挤压）
  addExtruded(
    solid,
    makeRoundRectPath(19.6, 5.4, 0.65, 0, 0, true),
    0.09,
    m4(11.8, deckY - 0.07, zAxis - 5.1, -Math.PI * 0.5, 0, 0),
    PALETTE.concreteDark,
    { centerZ: false, bevel: false },
  );
  sig.box(0.18, 0.035, 3.6, 17.6, deckY + 0.032, zAxis - 4.4, PALETTE.signalYellow, -0.35);

  return rabbitPositions;
}

/** 构造一体成型抛物线拱壳加固抗爆机堡 + 圆管格构通信雷达塔（36×24 光滑瓷白球罩）。 */
function addBunkerAndCommTower(solid, sig) {
  const bBase = m4(-4.8, 0, -6.2, 0, 0.28, 0);
  const bPut = (lx, ly, lz, lrx = 0, lry = 0, lrz = 0) => bBase.clone().multiply(m4(lx, ly, lz, lrx, lry, lrz));

  // 一体成型抗爆机堡拱壳 + 4 道一体弧形加强外肋 + 真挖门洞前山墙
  addExtruded(
    solid,
    makeRoundRectPath(6.1, 6.2, 0.28, 0, 0, true),
    0.26,
    bPut(0, -0.1, 0, -Math.PI * 0.5, 0, 0),
    PALETTE.concreteMid,
    { centerZ: false, bevelSize: 0.025 },
  );
  const bunkerShell = makeMonolithicArchShellShape(5.4, 0.15, 2.55, 0.34, 0.44);
  addExtruded(solid, bunkerShell, 5.5, bPut(0, 0.1, 0), PALETTE.concrete, { curveSegments: 40, bevelSize: 0.03 });
  const bunkerRib = makeMonolithicArchShellShape(5.72, 0.15, 2.72, 0.26, 0.28);
  for (const rz of [-1.95, -0.65, 0.65, 1.95]) {
    addExtruded(solid, bunkerRib, 0.26, bPut(0, 0.1, rz), PALETTE.concreteMid, { curveSegments: 40, bevelSize: 0.02 });
  }
  const bunkerFront = makeArchGableWallShape(5.45, 0.15, 2.58, 3.1, 1.98, false);
  addExtruded(solid, bunkerFront, 0.46, bPut(0, 0.1, 2.68), PALETTE.plasterBright, { curveSegments: 36, bevelSize: 0.025 });
  const bunkerBack = makeArchGableWallShape(5.45, 0.15, 2.58, 0, 0, false);
  addExtruded(solid, bunkerBack, 0.42, bPut(0, 0.1, -2.68), PALETTE.concrete, { curveSegments: 36, bevelSize: 0.025 });
  // 厚重装甲防爆推拉门与斜切梯形八字导流翼墙
  solid.add(new T.BoxGeometry(3.2, 2.02, 0.24), bPut(0, 1.12, 2.56), PALETTE.steelDark);
  sig.add(new T.BoxGeometry(3.15, 0.12, 0.10), bPut(0, 2.16, 2.94), PALETTE.signalYellow);
  const wingWall = new T.Shape();
  wingWall.moveTo(0, 0);
  wingWall.lineTo(1.35, 0);
  wingWall.lineTo(0.32, 2.25);
  wingWall.lineTo(0, 2.25);
  wingWall.closePath();
  for (const sx of [-1, 1]) {
    addExtruded(solid, wingWall, 0.34, bPut(sx * 2.55, 0.12, 2.86, 0, -Math.PI * 0.5, 0), PALETTE.concreteMid, { centerZ: true, bevelSize: 0.02 });
  }
  solid.add(new T.CylinderGeometry(0.18, 0.22, 0.88, 16), bPut(-0.82, 3.05, -0.4), PALETTE.steelMid);
  solid.add(new T.CylinderGeometry(0.18, 0.22, 0.88, 16), bPut(0.82, 3.05, -0.4), PALETTE.steelMid);

  // 2. 圆管格构通信雷达塔（圆管杆件 + 圆角平台 + 36×24 光滑瓷白球形雷达罩）
  const tx = -1.8;
  const tz = -10.5;
  const ty = airbaseHeight(tx, tz) - 0.2;
  const h = 11.4;
  const levels = 6;
  const corner = (t, i) => {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const r = T.MathUtils.lerp(1.52, 0.44, t);
    return new T.Vector3(tx + Math.cos(a) * r, ty + t * h, tz + Math.sin(a) * r);
  };
  addExtruded(solid, makeRoundRectPath(3.1, 3.1, 0.32, 0, 0, true), 1.05, m4(tx, ty - 0.45, tz, -Math.PI * 0.5, 0, 0), PALETTE.concreteMid, { centerZ: false, bevelSize: 0.03 });
  for (let i = 0; i < 4; i++) solid.pipe(corner(0, i), corner(1, i), 0.068, PALETTE.steelMid, 12);
  for (let k = 0; k < levels; k++) {
    const t0 = k / levels;
    const t1 = (k + 1) / levels;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      solid.pipe(corner(t1, i), corner(t1, j), 0.046, PALETTE.steelDark, 10);
      solid.pipe(corner(t0, i), corner(t1, j), 0.040, PALETTE.steelLight, 8);
      solid.pipe(corner(t0, j), corner(t1, i), 0.040, PALETTE.steelLight, 8);
    }
  }
  for (const [t, pr] of [[0.62, 1.15], [0.95, 0.92]]) {
    solid.cyl(pr, pr * 0.92, 0.16, 24, tx, ty + t * h, tz, PALETTE.plasterBright);
  }
  solid.add(new T.SphereGeometry(0.95, 36, 24), m4(tx, ty + h + 0.94, tz), PALETTE.plasterBright);
  sig.cyl(0.56, 0.56, 0.20, 24, tx, ty + h * 0.84, tz, PALETTE.signalYellow);
  solid.pipe(new T.Vector3(tx, ty + h + 1.85, tz), new T.Vector3(tx, ty + h + 3.25, tz), 0.040, PALETTE.steelDark, 10);
  return new T.Vector3(tx, ty + h + 3.3, tz);
}

export function buildAirbaseScene({ sharedUniforms, clipPlane, requestRender }) {
  const group = new T.Group();
  const planes = [clipPlane];

  const solidMat = createModelMaterial(sharedUniforms, { clippingPlanes: planes, key: 'airbase' });
  const glassMat = createGlassMaterial({ clippingPlanes: planes });
  const sigMat = createSignalMaterial({ clippingPlanes: planes });

  const solid = new GeometryBatcher();
  const glass = new GeometryBatcher();
  const sig = new GeometryBatcher();

  const terrain = createTerrainMesh(airbaseHeight, {
    width: 118, depth: 90, segX: 140, segZ: 112,
    centerX: 0, centerZ: -1.5, fadeRx: 46, fadeRz: 35,
    minorStep: 0.65, majorStep: 2.6, benchY: -0.95, terraceBlend: 0.45,
    clippingPlanes: planes,
  });
  group.add(terrain);

  const rabbitPositions = addRunwayAndApproachBridge(solid, sig, 7.4);
  const radarAnchor = addMonolithicControlTower(solid, glass, sig, 0.6, -1.5);

  // 一体连续曲面双联巨型机库（与 09 跑道之间留出开阔混凝土滑出机坪）
  addMonolithicGiantHangar(solid, glass, sig, { x: 11.0, z: -3.5, ry: -0.04, span: 10.8, length: 11.4, rise: 4.55, wallH: 2.55, primary: true });
  addMonolithicGiantHangar(solid, glass, sig, { x: 17.2, z: -12.4, ry: -0.15, span: 8.8, length: 9.2, rise: 3.9, wallH: 2.15, primary: false });

  const commTop = addBunkerAndCommTower(solid, sig);

  // 停机坪辅助细节：后侧机务保障楼 + 圆管高杆投光灯 + 车削风向袋
  addArchitecturalBlock(solid, { x: 21.0, y: 0, z: -4.6, w: 3.2, h: 1.85, d: 2.6, ry: -0.04 });
  for (const [lx, lz] of [[4.3, 1.5], [19.2, 2.2]]) {
    solid.pipe(new T.Vector3(lx, 0, lz), new T.Vector3(lx, 5.2, lz), 0.055, PALETTE.steelMid, 12);
    addExtruded(solid, makeRoundRectPath(1.05, 0.30, 0.08, 0, 0, true), 0.18, m4(lx, 5.22, lz, -Math.PI * 0.5, 0, 0), PALETTE.steelDark, { centerZ: false, bevelSize: 0.015 });
  }
  solid.pipe(new T.Vector3(-6.4, 0, 2.6), new T.Vector3(-6.4, 2.75, 2.6), 0.042, PALETTE.steelMid, 10);
  sig.cyl(0.08, 0.18, 0.85, 18, -5.96, 2.62, 2.6, PALETTE.signalYellow, 0, 0, Math.PI * 0.46);

  const solidMesh = new T.Mesh(solid.build(), solidMat);
  solidMesh.castShadow = solidMesh.receiveShadow = true;
  const glassMesh = new T.Mesh(glass.build(), glassMat);
  glassMesh.castShadow = glassMesh.receiveShadow = true;
  const sigMesh = new T.Mesh(sig.build(), sigMat);
  sigMesh.castShadow = true;
  group.add(solidMesh, glassMesh, sigMesh);

  // 异步流式挂载内置现场真实战机白模（US_F22 猛禽滑出主机库口 + US_F35A 对齐 09 主跑道起飞线）
  const aircraftGroup = new T.Group();
  group.add(aircraftGroup);
  mountFieldAircraftWhiteModels(
    aircraftGroup,
    [
      { slug: 'US_F22', lod: 0, x: 11.10, y: 0.03, z: 2.10, ry: Math.PI - 0.04, scale: 0.305, chocks: true },
      { slug: 'US_F35A', lod: 0, x: 3.4, y: 0.125, z: 7.4, ry: -Math.PI * 0.5, scale: 0.29, chocks: false },
    ],
    { solidMat, glassMat, sigMat, onMounted: requestRender },
  ).catch(err => {
    console.warn('大厅现场战机白模加载降级:', err);
  });

  // 动态装配体 1：一体弧罩空管旋转雷达
  const radar = createRadarAssembly(solidMat, sigMat);
  radar.position.copy(radarAnchor);
  group.add(radar);

  // 动态装配体 2：单次 DrawCall 合批实例化 ALS 进近跑马灯（7 盏灯合为 1 个 InstancedMesh，总场景 DrawCall 压至 19）
  const rabbitGeom = new T.CylinderGeometry(0.11, 0.11, 0.14, 12);
  rabbitGeom.rotateZ(Math.PI * 0.5);
  const rabbitMat = new T.MeshBasicMaterial({ color: 0xffffff });
  const rabbitInst = new T.InstancedMesh(rabbitGeom, rabbitMat, rabbitPositions.length);
  const _rMat = new T.Matrix4();
  const _rQuat = new T.Quaternion();
  const _rScale = new T.Vector3(1, 1, 1);
  const _rColor = new T.Color();
  rabbitPositions.forEach((pos, idx) => {
    _rMat.compose(pos, _rQuat, _rScale);
    rabbitInst.setMatrixAt(idx, _rMat);
    rabbitInst.setColorAt(idx, _rColor.setHex(PALETTE.signalYellow));
  });
  group.add(rabbitInst);

  // 动态装配体 3：合批双航空障碍灯
  const beaconMat = createBeaconMaterial(0xff5238, 0.95);
  const bGeo = new GeometryBatcher();
  bGeo.add(new T.SphereGeometry(0.17, 14, 10), m4(commTop.x, commTop.y, commTop.z), 0xffffff);
  bGeo.add(new T.SphereGeometry(0.14, 14, 10), m4(radarAnchor.x - 1.22, radarAnchor.y + 1.88, radarAnchor.z - 0.85), 0xffffff);
  group.add(new T.Mesh(bGeo.build(), beaconMat));

  // 微斜 11.3° 剖切平面：同时精准剖开左侧空管塔台管制室与右侧主机库穹拱 + 机库口 US_F22 战机白模！
  const cutSlope = 0.20;
  const cutOffset = -1.07;
  const cutNrm = new T.Vector3(cutSlope, 0, -1).normalize();
  const cutConst = cutOffset / Math.hypot(cutSlope, 1);
  const cutIndicator = createCutIndicator(25.5, 14.8);
  cutIndicator.position.set(6.5, 0, cutSlope * 6.5 + cutOffset);
  cutIndicator.rotation.y = Math.atan(cutSlope);
  group.add(cutIndicator);

  return {
    group,
    cutIndicator,
    cutPlane: { normal: cutNrm, constant: cutConst },
    fadeRadius: 46,
    fadeCenter: [0, -1.5],
    sunPos: new T.Vector3(-26, 32, 22),
    sunTarget: new T.Vector3(5, 1, -1),
    shadowSpan: 29,
    camera: {
      target: new T.Vector3(2.0, 4.3, 0.1),
      azimuth: -0.44,
      elevation: 0.30,
      distance: 49.5,
    },
    cutCamera: {
      target: new T.Vector3(5.0, 5.0, -1.6),
      azimuth: -0.18,
      elevation: 0.24,
      distance: 45.5,
    },
    update(time, _dt, reduced) {
      if (reduced) {
        radar.rotation.y = 0.6;
        for (let i = 0; i < rabbitPositions.length; i++) {
          const s = i === 4 ? 1.15 : 0.85;
          _rMat.compose(rabbitPositions[i], _rQuat, _rScale.setScalar(s));
          rabbitInst.setMatrixAt(i, _rMat);
          rabbitInst.setColorAt(i, _rColor.setHex(i === 4 ? 0xffef00 : 0x8f8838));
        }
        rabbitInst.instanceMatrix.needsUpdate = true;
        if (rabbitInst.instanceColor) rabbitInst.instanceColor.needsUpdate = true;
        beaconMat.opacity = 0.85;
        return;
      }
      radar.rotation.y = time * 0.85;
      const wave = (time * 4.4) % (rabbitPositions.length + 2.2);
      for (let i = 0; i < rabbitPositions.length; i++) {
        const d = Math.abs(wave - i);
        const glow = Math.max(0.22, 1.0 - d * 0.72);
        _rMat.compose(rabbitPositions[i], _rQuat, _rScale.setScalar(0.82 + glow * 0.48));
        rabbitInst.setMatrixAt(i, _rMat);
        _rColor.setRGB(0.52 + 0.48 * glow, 0.48 + 0.46 * glow, 0.12 * (1 - glow));
        rabbitInst.setColorAt(i, _rColor);
      }
      rabbitInst.instanceMatrix.needsUpdate = true;
      if (rabbitInst.instanceColor) rabbitInst.instanceColor.needsUpdate = true;
      beaconMat.opacity = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(time * 2.4), 2);
    },
  };
}
