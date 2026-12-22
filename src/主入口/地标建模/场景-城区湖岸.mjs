import * as T from 'three';
import {
  GeometryBatcher,
  m4,
  makeRoundRectPath,
  addExtruded,
  addMiteredPolylineWall,
  addSphericalMeridianRib,
  addLathePart,
  addRailing,
} from './结构构件库.mjs';
import {
  addModernTower,
  addBridgePier,
  createTowerCraneTop,
} from './建筑总成与现场白模.mjs';
import {
  PALETTE,
  createModelMaterial,
  createGlassMaterial,
  createSignalMaterial,
  createBeaconMaterial,
  createTerrainMesh,
  createWaterMirror,
  createCutIndicator,
} from './制图材质与地形.mjs';

/**
 * 03 · 东南湖岸天际（lakeside_skyline，V011-C 一体连续雕塑成型版，Airbase 坐标 [3150, 2950]）：
 * - 彻底根除多边形拼接与硬穿插：
 *   1. 滨湖折线亲水护岸采用 addMiteredPolylineWall 斜接一体成型，转角 100% 严密闭合零尖角外露；
 *   2. 双塔斜拉桥升级为航空流线斜腹板一体单箱梁 + 一体双门洞挖孔雕塑感 A 字主塔（桥箱梁从塔身下门洞穿过，零方棍穿模！）+ 圆端破冰承台；
 *   3. 48m 16 肋穹顶升级为同心圆滑阶梯石材台基 + 44 段丝滑穹顶 + 18 段共顶点经线连续放样弧肋；
 *   4. 全系高层塔楼升级为圆角回字形一体飘板环框 + 四角圆滑翼柱 + 圆柱外施工框架。
 */

function lakesideHeight(x, z) {
  const eastHeadland = 1.85 * T.MathUtils.smoothstep(x, 12.2, 18.8) * (1.0 - T.MathUtils.smoothstep(z, 9.2, 14.5));
  const shoreLine = -1.2 - 0.36 * x + Math.sin(x * 0.14) * 0.9;
  const distLand = shoreLine - z;
  const landMask = Math.max(
    T.MathUtils.smoothstep(distLand, -3.0, 2.0),
    T.MathUtils.smoothstep(eastHeadland, 0.15, 1.35),
  );
  const lakeBed = -2.6 + Math.sin(x * 0.08 + z * 0.09) * 0.25;
  const backHills = Math.max(0, (-z - 7.5) * 0.34) + Math.max(0, (x - 16.0) * 0.18);
  const cityTerrace = 1.15 + backHills + Math.sin(x * 0.09) * 0.22;
  return T.MathUtils.lerp(lakeBed, cityTerrace, landMask);
}

/** 构造 95m 摩天在建塔楼（一体圆角幕墙下段 + 一体挖孔圆角楼板与圆柱结构网上段 + 一体空心核心筒）。 */
function addUnderConstructionTower(solid, glass, sig, x, y0, z) {
  const w = 6.0;
  const d = 5.0;
  const totalFloors = 11;
  const sealedFloors = 6;
  const floorH = 1.02;
  const fullH = totalFloors * floorH;
  const sealedH = sealedFloors * floorH;

  // 1. 下部已封一体圆角幕墙段
  addModernTower(solid, glass, {
    x, y: y0, z, w, h: sealedH, d,
    floors: sealedFloors, style: 'fins', crown: false, refugeFloor: 2,
    wallColor: PALETTE.plasterBright, finColor: PALETTE.steelLight,
  });

  // 2. 一体成型回字形空心剪力墙核心筒（外圆角矩形挖双电梯井道 holes，一次垂直拉伸直通塔顶，0 墙板拼缝！）
  const coreW = 2.34;
  const coreD = 2.04;
  const coreH = fullH + 1.32;
  const cx = x - 0.35;
  const cz = z - 0.35;
  const coreShape = makeRoundRectPath(coreW, coreD, 0.16, 0, 0, true);
  coreShape.holes.push(makeRoundRectPath(0.84, coreD - 0.48, 0.06, -0.46, 0, false));
  coreShape.holes.push(makeRoundRectPath(0.84, coreD - 0.48, 0.06, 0.46, 0, false));
  addExtruded(
    solid,
    coreShape,
    coreH,
    m4(cx, y0, cz, -Math.PI * 0.5, 0, 0),
    PALETTE.concreteMid,
    { centerZ: false, bevelSize: 0.025 },
  );

  // 3. 逐层一体圆角贯通楼板（挖掉核心筒孔位防共面）+ 上部圆滑圆柱外框结构网
  for (let f = 1; f <= totalFloors; f++) {
    const fy = y0 + f * floorH;
    const stepW = f >= totalFloors - 1 ? w * (f === totalFloors ? 0.62 : 0.84) : w;
    const stepOffX = f >= totalFloors - 1 ? -(w - stepW) * 0.45 : 0;
    const slabcx = x + stepOffX;
    const slabShape = makeRoundRectPath(stepW, d, 0.30, 0, 0, true);
    addExtruded(
      solid,
      slabShape,
      0.16,
      m4(slabcx, fy - 0.16, z, -Math.PI * 0.5, 0, 0),
      f > sealedFloors ? PALETTE.plasterBright : PALETTE.concreteMid,
      { centerZ: false, bevelSize: 0.018 },
    );

    if (f > sealedFloors) {
      if (f === sealedFloors + 1 || f === totalFloors - 1) {
        sig.box(stepW - 0.35, 0.10, 0.08, slabcx, fy + 0.32, z + d * 0.5 - 0.04, PALETTE.signalYellow);
      }
      const cols = f === totalFloors ? 3 : 4;
      for (let i = 0; i <= cols; i++) {
        const px = slabcx - stepW * 0.5 + 0.28 + (i / cols) * (stepW - 0.56);
        for (const sz of [-1, 1]) {
          solid.cyl(0.125, 0.125, floorH, 16, px, fy - floorH, z + sz * (d * 0.5 - 0.26), PALETTE.concrete);
        }
      }
      for (const sx of [-1, 1]) {
        solid.cyl(0.125, 0.125, floorH, 16, slabcx + sx * (stepW * 0.5 - 0.28), fy - floorH, z, PALETTE.concrete);
      }
    }
  }

  // 4. 外附圆管施工升降机导轨架与圆角信号黄吊笼
  const hoistX = x - w * 0.5 - 0.48;
  const hoistH = fullH - 1.0;
  for (const sz of [-0.36, 0.36]) {
    solid.pipe(new T.Vector3(hoistX, y0, z + sz), new T.Vector3(hoistX, y0 + hoistH, z + sz), 0.048, PALETTE.steelDark, 10);
  }
  for (let hy = y0 + 1.0; hy < y0 + hoistH; hy += 1.35) {
    solid.pipe(new T.Vector3(hoistX, hy, z - 0.36), new T.Vector3(hoistX, hy + 1.15, z + 0.36), 0.038, PALETTE.steelMid, 8);
    solid.pipe(new T.Vector3(hoistX, hy, z), new T.Vector3(x - w * 0.5 + 0.1, hy, z), 0.042, PALETTE.steelLight, 8);
  }
  addExtruded(sig, makeRoundRectPath(0.66, 0.90, 0.10, 0, 0, true), 0.84, m4(hoistX - 0.08, y0 + 7.1, z), PALETTE.signalYellow, { bevelSize: 0.018 });

  // 5. 顶置平头塔吊圆管标准节塔身
  const craneBaseY = y0 + coreH;
  const mastH = 2.45;
  const mastX = cx + 0.15;
  const mastZ = cz;
  const mR = 0.34;
  solid.cyl(0.58, 0.64, 0.24, 20, mastX, craneBaseY - 0.05, mastZ, PALETTE.steelDark);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    solid.pipe(new T.Vector3(mastX + sx * mR, craneBaseY, mastZ + sz * mR), new T.Vector3(mastX + sx * mR, craneBaseY + mastH, mastZ + sz * mR), 0.052, PALETTE.steelMid, 10);
  }
  for (let k = 0; k < 4; k++) {
    const ya = craneBaseY + (k / 4) * mastH;
    const yb = craneBaseY + ((k + 1) / 4) * mastH;
    solid.pipe(new T.Vector3(mastX - mR, ya, mastZ + mR), new T.Vector3(mastX + mR, yb, mastZ + mR), 0.038, PALETTE.steelDark, 8);
    solid.pipe(new T.Vector3(mastX + mR, ya, mastZ - mR), new T.Vector3(mastX + mR, yb, mastZ + mR), 0.038, PALETTE.steelDark, 8);
  }

  return new T.Vector3(mastX, craneBaseY + mastH, mastZ);
}

/** 构造同心圆滑阶梯基座 + 44 段丝滑穹顶 + 18 段连续经线弧肋的 48m 穹顶地标。 */
function addRibbedDomeLandmark(solid, glass, sig, x, y0, z) {
  const base = m4(x, y0, z);

  // 同心圆滑三级古典现代阶梯石材台基（告别生硬三层大方砖！）
  addLathePart(solid, [
    [5.15, -0.95], [4.95, 0.35], [4.35, 0.38],
    [4.28, 0.82], [3.75, 0.85], [3.68, 1.25], [0.02, 1.25],
  ], 44, base, PALETTE.concreteMid);
  solid.cyl(4.32, 4.38, 0.14, 44, x, y0 + 0.72, z, PALETTE.plasterBright);

  // 44 段透亮圆柱主殿 + 16 根带柱础与柱头收分的一体车削圆立柱
  const hallY = y0 + 1.25;
  const hallH = 3.2;
  addLathePart(solid, [[2.66, 1.25], [2.66, 1.58], [2.52, 1.58]], 44, base, PALETTE.concrete);
  addLathePart(glass, [[2.58, 1.55], [2.58, 4.20]], 44, base, PALETTE.glassDeep);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const colM = m4(x + Math.cos(a) * 3.18, hallY, z + Math.sin(a) * 3.18);
    addLathePart(solid, [
      [0.24, 0], [0.22, 0.18], [0.165, 0.24], [0.14, hallH - 0.22], [0.21, hallH - 0.12], [0.23, hallH],
    ], 18, colM, PALETTE.plasterBright);
  }
  addLathePart(solid, [[2.55, 4.42], [3.50, 4.42], [3.54, 4.62], [3.38, 4.78], [2.42, 4.80]], 44, base, PALETTE.plasterBright);

  // 44 段修长采光鼓座（圆润壁柱）
  const drumY = hallY + hallH + 0.34;
  const drumH = 2.02;
  addLathePart(glass, [[2.30, drumY - y0], [2.30, drumY + drumH - y0]], 44, base, PALETTE.glassDeep);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    solid.cyl(0.10, 0.11, drumH + 0.06, 14, x + Math.cos(a) * 2.38, drumY - 0.02, z + Math.sin(a) * 2.38, PALETTE.plasterBright);
  }
  addLathePart(solid, [[2.26, drumY + drumH - y0], [2.62, drumY + drumH - y0], [2.52, drumY + drumH + 0.26 - y0], [2.34, drumY + drumH + 0.28 - y0]], 44, base, PALETTE.concrete);

  // 44 段丝滑穹顶 + 16 条连续球面经线弧肋（18 段共顶点放样，0 折棍脱节！）
  const domeY = drumY + drumH + 0.25;
  const domeR = 2.38;
  const yScale = 1.24;
  const domePts = [];
  for (let i = 0; i <= 20; i++) {
    const a = (i / 20) * Math.PI * 0.485;
    domePts.push([Math.cos(a) * domeR, domeY - y0 + Math.sin(a) * domeR * yScale]);
  }
  // 内壁厚度形成优雅中空剖面壳体
  for (let i = 20; i >= 0; i--) {
    const a = (i / 20) * Math.PI * 0.485;
    domePts.push([Math.max(0.18, Math.cos(a) * (domeR - 0.22)), domeY - y0 + Math.sin(a) * (domeR - 0.22) * yScale]);
  }
  addLathePart(solid, domePts, 44, base, PALETTE.plasterBright);

  const domeCenter = new T.Vector3(x, domeY, z);
  for (let r = 0; r < 16; r++) {
    const phi = (r / 16) * Math.PI * 2;
    addSphericalMeridianRib(solid, domeCenter, domeR, yScale, phi, 0.095, 0.075, 18, PALETTE.steelLight);
  }

  // 顶部连续车削采光灯笼亭与针状尖顶
  const lanternY = domeY + domeR * yScale * 0.985;
  addLathePart(solid, [
    [0.62, 0], [0.54, 0.25], [0.46, 0.88], [0.54, 0.98], [0.32, 1.15], [0.16, 1.55], [0.03, 3.65],
  ], 32, m4(x, lanternY, z), PALETTE.concreteMid);
  sig.cyl(0.53, 0.53, 0.16, 32, x, lanternY + 0.88, z, PALETTE.signalYellow);
}

/**
 * 构造航空流线一体箱梁 + 一体双门洞雕塑感 A 字主塔斜拉桥 + 斜接连续折线石材亲水护岸。
 */
function addCableStayedCauseway(solid, sig, zAxis) {
  const deckY = 1.55;
  const bridgeStartX = -31.0;
  const bridgeEndX = 28.0;
  const len = bridgeEndX - bridgeStartX;
  const midX = (bridgeStartX + bridgeEndX) * 0.5;
  const w = 3.65;

  // 1. 航空级斜腹板流线倒梯形一体单箱梁（单件闭合截面沿全桥长 ExtrudeGeometry 拉伸！）
  const hw = (w + 0.52) * 0.5;
  const girderShape = new T.Shape();
  girderShape.moveTo(-hw, 0.04);
  girderShape.lineTo(hw, 0.04);
  girderShape.lineTo(hw + 0.06, -0.08);
  girderShape.lineTo(hw - 0.58, -0.54);
  girderShape.lineTo(-(hw - 0.58), -0.54);
  girderShape.lineTo(-(hw + 0.06), -0.08);
  girderShape.closePath();
  addExtruded(
    solid,
    girderShape,
    len,
    m4(midX, deckY, zAxis, 0, Math.PI * 0.5, 0),
    PALETTE.plasterBright,
    { bevelSize: 0.025, creaseAngle: 0.5 },
  );
  solid.box(len - 0.1, 0.06, w - 0.34, midX, deckY + 0.055, zAxis, PALETTE.asphalt);
  for (let cx = bridgeStartX + 1.5; cx < bridgeEndX - 1.0; cx += 3.0) {
    sig.box(1.45, 0.04, 0.14, cx, deckY + 0.095, zAxis, PALETTE.signalYellow);
  }
  addRailing(solid, new T.Vector3(bridgeStartX, deckY + 0.07, zAxis - w * 0.5), new T.Vector3(bridgeEndX, deckY + 0.07, zAxis - w * 0.5), { height: 0.38, postGap: 2.2, radius: 0.036 });
  addRailing(solid, new T.Vector3(bridgeStartX, deckY + 0.07, zAxis + w * 0.5), new T.Vector3(bridgeEndX, deckY + 0.07, zAxis + w * 0.5), { height: 0.38, postGap: 2.2, radius: 0.036 });

  // 2. 双座一体成型镂空 A 字门式雕塑主塔（圆端流线破冰承台 + 单一挖双门洞 Shape 一体拉伸，零方棍穿桥！）
  for (const px of [-11.5, 3.5]) {
    const gy = lakesideHeight(px, zAxis) - 0.55;
    const capTopY = 0.42;
    const pylonH = 8.05; // 从承台顶 0.42 直达塔尖 8.47

    // 圆端跑道形破冰混凝土承台
    addExtruded(
      solid,
      makeRoundRectPath(2.05, w + 2.3, 0.98, 0, 0, true),
      capTopY - gy,
      m4(px, gy, zAxis, -Math.PI * 0.5, 0, 0),
      PALETTE.concreteMid,
      { centerZ: false, curveSegments: 28, bevelSize: 0.035 },
    );

    // 一体成型 A 字门式桥塔截面（局部 X 对应世界 Z 横桥向，局部 Y 对应高度）
    const botSpan = w * 0.5 + 0.72;
    const topSpan = 0.44;
    const deckRelBot = deckY - 0.56 - capTopY; // 箱梁底面高度
    const pylonShape = new T.Shape();
    pylonShape.moveTo(-botSpan, 0);
    pylonShape.lineTo(-topSpan, pylonH);
    pylonShape.lineTo(topSpan, pylonH);
    pylonShape.lineTo(botSpan, 0);
    pylonShape.closePath();

    // 下门洞（承台顶至箱梁底横系梁，稳稳托起箱梁）
    if (deckRelBot > 0.28) {
      const lowHole = new T.Path();
      lowHole.moveTo(-(botSpan - 0.52), 0.02);
      lowHole.lineTo(botSpan - 0.52, 0.02);
      lowHole.lineTo(botSpan - 0.68, deckRelBot - 0.24);
      lowHole.lineTo(-(botSpan - 0.68), deckRelBot - 0.24);
      lowHole.closePath();
      pylonShape.holes.push(lowHole);
    }
    // 中主门洞（桥面净空通行门洞，箱梁严丝合缝从该门洞底部横梁穿过！）
    const passBot = deckY - 0.04 - capTopY;
    const passTop = pylonH - 2.35;
    const wAt = yRel => T.MathUtils.lerp(botSpan, topSpan, yRel / pylonH) - 0.44;
    const mainHole = new T.Path();
    mainHole.moveTo(-wAt(passBot), passBot);
    mainHole.lineTo(wAt(passBot), passBot);
    mainHole.lineTo(wAt(passTop), passTop - 0.25);
    mainHole.quadraticCurveTo(0, passTop + 0.16, -wAt(passTop), passTop - 0.25);
    mainHole.closePath();
    pylonShape.holes.push(mainHole);

    // 上塔冠镂空细窗洞
    const crownBot = passTop + 0.42;
    const crownTop = pylonH - 0.55;
    if (crownTop - crownBot > 0.45) {
      const topHole = new T.Path();
      topHole.moveTo(-Math.max(0.14, wAt(crownBot) * 0.72), crownBot);
      topHole.lineTo(Math.max(0.14, wAt(crownBot) * 0.72), crownBot);
      topHole.lineTo(0.11, crownTop);
      topHole.lineTo(-0.11, crownTop);
      topHole.closePath();
      pylonShape.holes.push(topHole);
    }

    addExtruded(
      solid,
      pylonShape,
      0.56,
      m4(px, capTopY, zAxis, 0, Math.PI * 0.5, 0),
      PALETTE.plasterBright,
      { bevelSize: 0.03, bevelThickness: 0.03, creaseAngle: 0.5 },
    );
    // 塔顶一体圆角信号黄航标冠帽
    addExtruded(
      sig,
      makeRoundRectPath(0.60, 0.90, 0.12, 0, 0, true),
      0.22,
      m4(px, capTopY + pylonH, zAxis, -Math.PI * 0.5, 0, 0),
      PALETTE.signalYellow,
      { centerZ: false, bevelSize: 0.02 },
    );

    // 圆滑钢斜拉索（配桥缘圆台锚固靴）
    const topY = capTopY + pylonH;
    for (let k = 1; k <= 3; k++) {
      const anchorY = topY - 0.55 - k * 0.65;
      const anchorZ = T.MathUtils.lerp(botSpan, topSpan, (anchorY - capTopY) / pylonH) * 0.52;
      const reach = 1.95 + k * 1.95;
      for (const dir of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const deckPt = new T.Vector3(px + dir * reach, deckY + 0.04, zAxis + sz * (w * 0.50));
          solid.pipe(new T.Vector3(px, anchorY, zAxis + sz * anchorZ), deckPt, 0.038, PALETTE.steelLight, 10);
          solid.cyl(0.08, 0.10, 0.14, 10, deckPt.x, deckY + 0.02, deckPt.z, PALETTE.steelMid);
        }
      }
    }
  }

  // 3. 引桥一体门式桥墩 + 东岸圆角包覆接岸桥台与斜坡路堤
  for (const px of [-24.5, -18.5, -4.0, 10.5]) {
    const gy = Math.min(-0.8, lakesideHeight(px, zAxis) - 0.45);
    addBridgePier(solid, px, gy, deckY - 0.52, zAxis, Math.PI * 0.5, 2.55, PALETTE.concreteMid);
  }
  const abutShape = new T.Shape();
  abutShape.moveTo(-(w * 0.5 + 2.2), -1.25);
  abutShape.lineTo(-(w * 0.5 + 0.75), deckY - 0.06);
  abutShape.lineTo(w * 0.5 + 0.75, deckY - 0.06);
  abutShape.lineTo(w * 0.5 + 2.2, -1.25);
  abutShape.closePath();
  addExtruded(solid, abutShape, 15.2, m4(21.9, 0, zAxis, 0, Math.PI * 0.5, 0), PALETTE.concreteMid, { bevelSize: 0.03, creaseAngle: 0.45 });
  addExtruded(solid, makeRoundRectPath(1.45, w + 2.4, 0.28, 0, 0, true), 2.65, m4(14.4, -1.08, zAxis, -Math.PI * 0.5, 0, 0), PALETTE.concreteDark, { centerZ: false, bevelSize: 0.03 });

  // 4. 斜接连续折线二级花岗岩亲水防波堤护岸（100% 严密斜接闭合，彻底消灭转角交叉尖角！）
  const quayPts = [[-5.2, 2.75], [2.4, 1.32], [9.6, 2.58], [18.2, 3.85]];
  addMiteredPolylineWall(solid, quayPts, 2.45, 1.05, -0.58, PALETTE.concreteMid, true);
  addMiteredPolylineWall(solid, quayPts, 1.48, 1.68, -0.45, PALETTE.plasterBright, true);
}

export function buildLakesideScene({ sharedUniforms, clipPlane }) {
  const group = new T.Group();
  const planes = [clipPlane];

  const solidMat = createModelMaterial(sharedUniforms, { clippingPlanes: planes, key: 'lakeside' });
  const glassMat = createGlassMaterial({ clippingPlanes: planes });
  const sigMat = createSignalMaterial({ clippingPlanes: planes });

  const solid = new GeometryBatcher();
  const glass = new GeometryBatcher();
  const sig = new GeometryBatcher();

  const terrain = createTerrainMesh(lakesideHeight, {
    width: 118, depth: 90, segX: 140, segZ: 112,
    centerX: 0, centerZ: -0.8, fadeRx: 46, fadeRz: 36,
    minorStep: 0.65, majorStep: 2.6, benchY: 0.45, terraceBlend: 0.42,
    waterCutY: 0.0,
    clippingPlanes: planes,
  });
  group.add(terrain);

  const water = createWaterMirror({
    width: 116, depth: 90, waterY: 0.0,
    centerX: -2.0, centerZ: 1.8, fadeRx: 47, fadeRz: 37,
    rtWidth: 960, rtHeight: 540,
  });
  group.add(water.mesh);

  addCableStayedCauseway(solid, sig, 6.2);
  const craneAnchor = addUnderConstructionTower(solid, glass, sig, 3.6, 1.08, -2.0);

  // 三栋一体圆角环框现代幕墙高层
  addModernTower(solid, glass, {
    x: -2.6, y: 1.0, z: -4.2, w: 4.5, h: 7.5, d: 3.3, ry: 0.08,
    floors: 7, style: 'ribbon', refugeFloor: 4,
    wallColor: PALETTE.plasterBright, slabColor: PALETTE.concreteMid,
  });
  addModernTower(solid, glass, {
    x: 9.6, y: 1.25, z: -7.0, w: 5.0, h: 10.2, d: 3.4, ry: -0.06,
    floors: 9, style: 'ribbon', refugeFloor: 5,
    wallColor: PALETTE.concrete, slabColor: PALETTE.concreteDark,
  });
  addModernTower(solid, glass, {
    x: 4.2, y: 1.4, z: -9.0, w: 4.8, h: 11.4, d: 3.4, ry: 0.02,
    floors: 10, style: 'fins', refugeFloor: 6,
    wallColor: PALETTE.plasterBright, finColor: PALETTE.steelLight,
  });

  // 48m 16 肋穹顶地标（中心置于 z = -1.55，使常规视图与湖面倒影呼应，C 键剖切时完整剖出双层中空穹顶与柱廊大殿！）
  addRibbedDomeLandmark(solid, glass, sig, 13.0, 1.05, -1.55);

  for (const [bx, bz] of [[-16.2, 1.6], [-21.5, -1.0]]) {
    solid.cyl(0.42, 0.52, 0.34, 20, bx, -0.08, bz, PALETTE.steelDark);
  }

  const solidMesh = new T.Mesh(solid.build(), solidMat);
  solidMesh.castShadow = solidMesh.receiveShadow = true;
  const glassMesh = new T.Mesh(glass.build(), glassMat);
  glassMesh.castShadow = glassMesh.receiveShadow = true;
  const sigMesh = new T.Mesh(sig.build(), sigMat);
  sigMesh.castShadow = true;
  group.add(solidMesh, glassMesh, sigMesh);

  const craneTop = createTowerCraneTop(solidMat, sigMat, { jibLen: 9.0, counterLen: 3.3 });
  craneTop.group.position.copy(craneAnchor);
  group.add(craneTop.group);

  const buoyGroup = new T.Group();
  const buoySig = new GeometryBatcher();
  for (const [bx, bz] of [[-16.2, 1.6], [-21.5, -1.0]]) {
    addLathePart(buoySig, [[0.36, 0], [0.34, 0.35], [0.16, 0.80], [0.02, 0.84]], 20, m4(bx, 0.18, bz), PALETTE.signalYellow);
  }
  buoyGroup.add(new T.Mesh(buoySig.build(), sigMat));
  group.add(buoyGroup);

  const beaconMat = createBeaconMaterial(0xff5238, 0.92);
  const bGeo = new GeometryBatcher();
  bGeo.add(new T.SphereGeometry(0.16, 14, 10), m4(craneAnchor.x, craneAnchor.y + 2.52, craneAnchor.z), 0xffffff);
  bGeo.add(new T.SphereGeometry(0.14, 14, 10), m4(4.2, 14.3, -9.0), 0xffffff);
  bGeo.add(new T.SphereGeometry(0.14, 14, 10), m4(9.6, 12.9, -7.0), 0xffffff);
  const beaconMesh = new T.Mesh(bGeo.build(), beaconMat);
  group.add(beaconMesh);

  const cutIndicator = createCutIndicator(25, 18.2);
  cutIndicator.position.set(7.2, 0, -1.85);
  group.add(cutIndicator);

  return {
    group,
    water,
    hideInReflection: [terrain, cutIndicator, beaconMesh, buoyGroup],
    cutIndicator,
    cutPlane: { normal: new T.Vector3(0, 0, -1), constant: -1.85 },
    fadeRadius: 47,
    fadeCenter: [-1.0, 0.2],
    sunPos: new T.Vector3(-26, 33, 24),
    sunTarget: new T.Vector3(5, 3, -2),
    shadowSpan: 31,
    camera: {
      target: new T.Vector3(2.4, 5.2, -0.5),
      azimuth: -0.45,
      elevation: 0.24,
      distance: 56.5,
    },
    cutCamera: {
      target: new T.Vector3(6.0, 6.2, -1.6),
      azimuth: -0.14,
      elevation: 0.22,
      distance: 51.0,
    },
    update(time, _dt, reduced) {
      if (reduced) {
        craneTop.group.rotation.y = 0.42;
        craneTop.trolley.position.x = craneTop.jibLen * 0.56;
        beaconMat.opacity = 0.85;
        return;
      }
      craneTop.group.rotation.y = 0.25 + Math.sin(time * 0.22) * 0.52;
      craneTop.trolley.position.x = craneTop.jibLen * (0.54 + 0.16 * Math.sin(time * 0.34));
      buoyGroup.position.y = Math.sin(time * 1.85) * 0.05;
      beaconMat.opacity = 0.32 + 0.68 * Math.pow(0.5 + 0.5 * Math.sin(time * 2.5), 2);
    },
  };
}
