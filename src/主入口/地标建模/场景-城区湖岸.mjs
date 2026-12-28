import * as T from 'three';
import { plantLakeside } from './沙盘植被.mjs';
import { lakeStories } from './双站小剧场.mjs';
import {
  GeometryBatcher,
  m4,
  makeRoundRectPath,
  addExtruded,
  addCurvedWing,
  addSphericalMeridianRib,
  addLathePart,
  addRailing,
} from './结构构件库.mjs';
import { addBridgePier, createTowerCraneTop } from './建筑总成与现场白模.mjs';
import {
  PALETTE,
  createModelMaterial,
  createGlassMaterial,
  createSignalMaterial,
  createBeaconMaterial,
  createTerrainMesh,
  createWaterMirror,
  createVerticalSection,
} from './制图材质与地形.mjs';

/**
 * 02 · 东南湖岸天际（lakeside_skyline，V017，Airbase 坐标 [3150, 2950]）：
 * 单塔、弧形庭院、穹顶和两组桥塔共享分级滨水台地。
 */
// 湖面为 Y=0，弧岸顶部与三座建筑共用同一基准面。
const QUAY_Y = 1.32;
const BRIDGE_Z = 8.45;
const DECK_Y = 1.55;
const BUOYS = [
  [-16.2, 1.6],
  [-13.1, -2.8],
];
const TOWER = { x: 0.4, z: -2.55, radius: 3.54, floors: 15, closed: 12, pitch: 1.02 };

function lakesideHeight(x, z) {
  const rear = 1 - T.MathUtils.smoothstep(z + 1.65 * Math.sin(x * 0.23), -14, -10.6);
  const right = T.MathUtils.smoothstep(x, 12.7, 17.6) * (1 - T.MathUtils.smoothstep(z, 10.4, 15.5));
  const left = 1 - T.MathUtils.smoothstep(x + 2.3 * Math.sin((z - BRIDGE_Z) * 0.2), -22.5, -16.7);
  const hill = Math.max(0, -z - 15) * 0.28 + Math.max(0, x - 22) * 0.12;
  const bed = -2.5 + 0.22 * Math.sin(x * 0.09 + z * 0.11);
  return T.MathUtils.lerp(
    bed,
    1.09 + hill * T.MathUtils.smoothstep(Math.abs(z - BRIDGE_Z), 2.45, 6.4),
    Math.max(rear, right, left),
  );
}

function addWaterfront(solid) {
  // 台阶共用曲线控制点。下层向水中多伸出一段，沿同一岸线逐级收进。
  for (let i = 0; i < 6; i++) {
    const d = (5 - i) * 0.39;
    const shape = new T.Shape();
    shape.moveTo(-11, 14.6);
    shape.lineTo(21.6, 14.6);
    shape.lineTo(21.6, -5.3);
    shape.bezierCurveTo(17, -5.3, 12.3, -5.3, 10.4, -1.6 - 0.58 * d);
    shape.bezierCurveTo(8.4, 2.2 - d, 6.5, 0.65 - d, 4.1, -1.42 - d);
    shape.bezierCurveTo(1.45, -3.8 - d, -2.95, -2.52 - d, -5.04, 0.06 - d);
    shape.bezierCurveTo(-7.35, 2.95 - d, -11.0, 2.9 - d, -11.0, 6.45 - d);
    shape.closePath();
    const base = i === 0 ? -3.05 : (i * QUAY_Y) / 6;
    addExtruded(
      solid,
      shape,
      ((i + 1) * QUAY_Y) / 6 - base,
      m4(0, base, 0, -Math.PI / 2),
      i === 0 ? PALETTE.concreteDark : i === 5 ? PALETTE.concrete : PALETTE.plasterBright,
      { centerZ: false, bevel: false, curveSegments: 16 },
    );
  }
}

/** 柱脚在幕墙下方分叉，相邻两支共托一条竖肋。三层未封闭的楼板继续沿用同一柱网。 */
function addUnderConstructionTower(solid, glass) {
  const { x, z, radius, floors, closed, pitch } = TOWER;
  const y0 = QUAY_Y;
  const cx = x,
    cz = z;
  const coreW = 2.35,
    coreD = 2.12;
  const coreH = floors * pitch + 1.06;
  const facade = closed * pitch;
  const bays = 16;
  const step = (2 * Math.PI) / bays;
  const lobby = 2.95;
  const at = (a, r, h) => m4(x + r * Math.sin(a), y0 + h, z + r * Math.cos(a), 0, a);
  const coreShape = makeRoundRectPath(coreW, coreD, 0.16, 0, 0, true);
  coreShape.holes.push(makeRoundRectPath(0.84, coreD - 0.48, 0.06, -0.46, 0, false));
  coreShape.holes.push(makeRoundRectPath(0.84, coreD - 0.48, 0.06, 0.46, 0, false));
  addExtruded(solid, coreShape, coreH, m4(cx, y0, cz, -Math.PI * 0.5, 0, 0), PALETTE.concreteMid, {
    centerZ: false,
    bevelSize: 0.025,
  });

  const base = m4(x, y0, z);
  addLathePart(
    glass,
    [
      [radius - 0.64, 0],
      [radius - 0.64, lobby],
    ],
    48,
    base,
    PALETTE.glassDeep,
  );
  addLathePart(
    glass,
    [
      [radius, lobby - 0.07],
      [radius, facade],
    ],
    64,
    base,
    0x273c54,
  );
  const half = radius * Math.tan(step / 2);
  const fork = new T.Shape();
  fork.moveTo(-0.14, 0);
  fork.lineTo(0.14, 0);
  fork.lineTo(0.14, 1.16);
  fork.bezierCurveTo(0.14, 1.7, half - 0.12, 2.12, half + 0.025, lobby);
  fork.lineTo(half - 0.19, lobby + 0.04);
  fork.bezierCurveTo(half - 0.3, 2.51, 0.1, 2.07, 0, 1.97);
  fork.bezierCurveTo(-0.1, 2.07, -half + 0.3, 2.51, -half + 0.19, lobby + 0.04);
  fork.lineTo(-half - 0.025, lobby);
  fork.bezierCurveTo(-half + 0.12, 2.12, -0.14, 1.7, -0.14, 1.16);
  fork.closePath();
  for (let k = 0; k < bays; k++) {
    const angle = k * step;
    addExtruded(solid, fork, 0.32, at(angle, radius, 0), PALETTE.plasterBright, { bevel: false, curveSegments: 7 });
    const rib = angle + step / 2;
    solid.add(
      new T.BoxGeometry(0.169, facade - lobby + 0.18, 0.25),
      at(rib, radius + 0.06, (facade + lobby) / 2 - 0.04),
      PALETTE.plasterBright,
    );
    solid.add(new T.BoxGeometry(0.048, facade - lobby, 0.08), at(angle, radius, (lobby + facade) / 2), PALETTE.steelMid);
    const post = at(rib, radius - 0.32, facade);
    const length = (floors - closed) * pitch + 0.61;
    solid.add(new T.CylinderGeometry(0.073, 0.085, length, 10), post.multiply(m4(0, length / 2, 0)), PALETTE.concrete);
  }
  for (let f = 3; f <= floors; f++) {
    const level = f * pitch;
    const exposed = f >= closed;
    const slab = new T.Shape();
    slab.absarc(0, 0, radius + (exposed ? 0.07 : -0.04), 0, 2 * Math.PI, false);
    slab.holes.push(makeRoundRectPath(coreW + 0.06, coreD + 0.06, 0.16, 0, 0));
    addExtruded(solid, slab, 0.12, m4(x, y0 + level - 0.12, z, -Math.PI / 2), PALETTE.concrete, {
      centerZ: false,
      bevel: false,
      curveSegments: 20,
    });
    if (!exposed)
      addLathePart(
        solid,
        [
          [radius + 0.025, level - 0.13],
          [radius + 0.025, level],
        ],
        64,
        base,
        PALETTE.steelMid,
      );
  }

  const craneBaseY = y0 + coreH;
  const mastH = 1.86;
  const mastX = cx + 0.15;
  const mastZ = cz;
  const mR = 0.34;
  solid.cyl(0.58, 0.64, 0.24, 20, mastX, craneBaseY - 0.05, mastZ, PALETTE.steelDark);
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    solid.pipe(
      new T.Vector3(mastX + sx * mR, craneBaseY, mastZ + sz * mR),
      new T.Vector3(mastX + sx * mR, craneBaseY + mastH, mastZ + sz * mR),
      0.052,
      PALETTE.steelMid,
      10,
    );
  }
  for (let k = 0; k < 4; k++) {
    const ya = craneBaseY + (k / 4) * mastH;
    const yb = craneBaseY + ((k + 1) / 4) * mastH;
    const offset = k % 2 === 0 ? mR : -mR;
    for (const side of [-mR, mR]) {
      const x0 = mastX + side;
      const z0 = mastZ + side;
      solid.pipe(new T.Vector3(mastX - offset, ya, z0), new T.Vector3(mastX + offset, yb, z0), 0.038, PALETTE.steelDark);
      solid.pipe(new T.Vector3(x0, ya, mastZ - offset), new T.Vector3(x0, yb, mastZ + offset), 0.038, PALETTE.steelDark);
    }
  }

  return new T.Vector3(mastX, craneBaseY + mastH, mastZ);
}

function addRibbedDomeLandmark(solid, glass, x, y0, z) {
  const base = m4(x, y0, z);
  const cornice = (profile) => addLathePart(solid, profile, 48, base, PALETTE.plasterBright, { creaseAngle: 0.42 });
  cornice([
    [4.12, -0.18],
    [4.12, 0.12],
    [3.94, 0.12],
    [3.94, 0.25],
    [3.76, 0.25],
    [3.76, 0.38],
    [0.01, 0.38],
  ]);
  const drumY = y0 + 3.32;
  const drumH = 1.2;
  addLathePart(
    glass,
    [
      [2.84, 0.37],
      [2.84, 3.1],
    ],
    48,
    base,
    0x30455b,
  );
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12;
    const dx = Math.cos(a),
      dz = Math.sin(a);
    addLathePart(
      solid,
      [
        [0.19, 0.36],
        [0.18, 0.51],
        [0.122, 0.57],
        [0.11, 2.9],
        [0.17, 2.98],
        [0.17, 3.12],
      ],
      16,
      m4(x + 3.42 * dx, y0, z + 3.42 * dz),
      PALETTE.plasterBright,
    );
    solid.cyl(0.11, 0.12, drumH + 0.05, 12, x + 2.86 * dx, drumY - 0.02, z + 2.86 * dz, PALETTE.concrete);
  }
  cornice([
    [0.01, 3.06],
    [3.72, 3.06],
    [3.77, 3.21],
    [3.73, 3.32],
    [2.68, 3.32],
  ]);
  addLathePart(
    glass,
    [
      [2.77, 3.31],
      [2.77, 4.52],
    ],
    48,
    base,
    PALETTE.glassDeep,
  );
  cornice([
    [2.68, 4.48],
    [3.09, 4.48],
    [3.09, 4.65],
    [2.88, 4.77],
    [2.65, 4.77],
  ]);
  // 窗下深色收边和穹顶檐口分开，远景也能读出鼓座的层次。
  addLathePart(solid, [[3.74, 3.18], [3.78, 3.22], [3.77, 3.27], [3.74, 3.28]], 48, base, PALETTE.concreteDark);
  addLathePart(solid, [[2.9, 4.68], [3.05, 4.72], [3.05, 4.78], [2.88, 4.81]], 48, base, PALETTE.concreteDark);
  const domeY = drumY + drumH + 0.25;
  const domeR = 2.91;
  const yScale = 0.93;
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
    addSphericalMeridianRib(solid, domeCenter, domeR, yScale, phi, 0.085, 0.065, 16, PALETTE.concreteDark);
  }

  // 采光亭下方的金属压圈包住肋条收头。
  const lanternY = domeY + domeR * yScale * 0.98;
  solid.cyl(0.575, 0.69, 0.115, 32, x, lanternY - 0.08, z, PALETTE.concreteDark);
  solid.cyl(0.47, 0.56, 0.23, 24, x, lanternY, z, PALETTE.concrete);
  glass.cyl(0.34, 0.34, 0.58, 24, x, lanternY + 0.22, z, PALETTE.glassDeep);
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    solid.cyl(0.042, 0.052, 0.61, 12, x + 0.37 * Math.cos(a), lanternY + 0.2, z + 0.37 * Math.sin(a), PALETTE.plasterBright);
  }
  addLathePart(
    solid,
    [
      [0.43, 0.78],
      [0.47, 0.88],
      [0.32, 1.1],
      [0.08, 1.19],
      [0.02, 2.25],
    ],
    24,
    m4(x, lanternY, z),
    PALETTE.concrete,
  );
}

function addCableStayedCauseway(solid, sig, zAxis) {
  const deckY = DECK_Y;
  const bridgeStartX = -31.0;
  const bridgeEndX = 40.0;
  const len = bridgeEndX - bridgeStartX;
  const midX = (bridgeStartX + bridgeEndX) * 0.5;
  const w = 2.74;

  // 梁体从两端桥台间连续拉伸，斜腹板收至底板。
  const hw = (w + 0.52) * 0.5;
  const girderShape = new T.Shape();
  girderShape.moveTo(-hw, 0.04);
  girderShape.lineTo(hw, 0.04);
  girderShape.lineTo(hw + 0.06, -0.08);
  girderShape.lineTo(hw - 0.58, -0.54);
  girderShape.lineTo(-(hw - 0.58), -0.54);
  girderShape.lineTo(-(hw + 0.06), -0.08);
  girderShape.closePath();
  addExtruded(solid, girderShape, len, m4(midX, deckY, zAxis, 0, Math.PI * 0.5, 0), PALETTE.plasterBright, {
    bevelSize: 0.025,
    creaseAngle: 0.5,
  });
  solid.box(len - 0.1, 0.06, w - 0.34, midX, deckY + 0.055, zAxis, 0x788490);
  // 分隔带托住单排索锚，两侧路面净空留给巡桥人偶。
  const towers = [-9.6, 6.25];
  const reaches = [2.18, 3.91, 5.64, 7.37];
  const outer = reaches[reaches.length - 1];
  const medianMin = towers[0] - outer - 0.36, medianMax = towers[1] + outer + 0.36;
  solid.box(medianMax - medianMin, 0.105, 0.21, (medianMin + medianMax) / 2,
    deckY + 0.1375, zAxis, PALETTE.concreteMid);
  for (let cx = bridgeStartX + 1.5; cx < bridgeEndX - 1.0; cx += 3.0) {
    if (cx + 0.73 < medianMin || cx - 0.73 > medianMax) {
      sig.box(1.45, 0.025, 0.082, cx, deckY + 0.0975, zAxis, PALETTE.signalYellow);
    }
  }
  for (const side of [-1, 1]) {
    const curb = zAxis + side * 1.265;
    solid.box(len, 0.11, 0.13, midX, deckY + 0.095, curb, PALETTE.concreteMid);
    solid.box(len - 0.16, 0.014, 0.047, midX, deckY + 0.092, zAxis + side * 1.085, PALETTE.concrete);
    addRailing(solid, new T.Vector3(bridgeStartX, deckY + 0.15, curb),
      new T.Vector3(bridgeEndX, deckY + 0.15, curb), { height: 0.245, postGap: 2.36, radius: 0.024 });
  }

  // 双腿在路面上方汇成一道塔头，前后两排索合为中央扇索，斜视时仍能辨认各根拉索。
  const fork = new T.Shape();
  fork.moveTo(-1.91, 0);
  fork.lineTo(-0.23, 3.91);
  fork.lineTo(0.23, 3.91);
  fork.lineTo(1.91, 0);
  fork.lineTo(1.5, 0);
  fork.lineTo(0.21, 3.17);
  fork.quadraticCurveTo(0, 3.58, -0.21, 3.17);
  fork.lineTo(-1.5, 0);
  fork.closePath();
  for (const px of towers) {
    const foot = lakesideHeight(px, zAxis) - 0.26;
    addExtruded(solid, makeRoundRectPath(1.45, 4.6, 0.66, 0, 0, true),
      0.36 - foot, m4(px, foot, zAxis, -Math.PI / 2), PALETTE.concreteMid,
      { centerZ: false, curveSegments: 8 });
    solid.box(0.92, deckY - 0.88, 4.08, px, (deckY - 0.16) / 2, zAxis, PALETTE.concreteMid);
    for (const side of [-1, 1]) {
      solid.box(0.78, 0.66, 0.57, px, deckY - 0.21, zAxis + side * 1.73, PALETTE.concrete);
    }
    addExtruded(solid, fork, 0.44, m4(px, deckY + 0.12, zAxis, 0, Math.PI / 2),
      PALETTE.plasterBright, { bevelSize: 0.025, bevelThickness: 0.022, curveSegments: 6 });
    const head = deckY + 4.03;
    solid.box(0.43, 1.34, 0.43, px, head + 0.67, zAxis, PALETTE.concrete);
    sig.box(0.46, 0.18, 0.46, px, head + 1.43, zAxis, PALETTE.signalYellow);
    solid.box(0.455, 0.055, 0.455, px, head + 1.5475, zAxis, PALETTE.steelMid);
    reaches.forEach((run, k) => {
      const y = head + 0.16 + k * 0.34;
      for (const dir of [-1, 1]) {
        const anchor = new T.Vector3(px + dir * 0.215, y, zAxis);
        const end = new T.Vector3(px + dir * run, deckY + 0.295, zAxis);
        solid.pipe(anchor, end, 0.042, PALETTE.steelMid);
        solid.box(0.31, 0.17, 0.23, end.x, deckY + 0.275, zAxis, PALETTE.steelDark);
        solid.pipe(end, end.clone().lerp(anchor, 0.055), 0.071, PALETTE.concreteDark, 8);
      }
    });
  }
  for (const px of [-18.25, 14.1]) {
    const floor = lakesideHeight(px, zAxis) - 0.68;
    addBridgePier(solid, px, floor, deckY - 0.5, zAxis, Math.PI / 2, 2.12, PALETTE.concreteMid);
  }
  for (const [a, b] of [
    [bridgeStartX, -19.46],
    [15.35, bridgeEndX],
  ]) {
    const bank = new T.Shape();
    bank.moveTo(-3.35, -2.71);
    bank.lineTo(-1.89, deckY - 0.08);
    bank.lineTo(1.89, deckY - 0.08);
    bank.lineTo(3.35, -2.71);
    bank.closePath();
    addExtruded(solid, bank, b - a, m4((a + b) / 2, 0, zAxis, 0, Math.PI / 2), PALETTE.concreteMid);
  }
}

export function buildLakesideScene({ sharedUniforms }) {
  const group = new T.Group();

  const solidMat = createModelMaterial(sharedUniforms, { key: 'lakeside' });
  const glassMat = createGlassMaterial();
  const sigMat = createSignalMaterial();

  const solid = new GeometryBatcher();
  const glass = new GeometryBatcher();
  const sig = new GeometryBatcher();

  const terrain = createTerrainMesh(lakesideHeight, {
    width: 118,
    depth: 90,
    segX: 120,
    segZ: 96,
    centerX: 0,
    centerZ: -0.8,
    fadeRx: 46,
    fadeRz: 36,
    minorStep: 0.65,
    majorStep: 2.6,
    benchY: 0.45,
    terraceBlend: 0.42,
    waterCutY: 0.0,
  });
  group.add(terrain);

  const water = createWaterMirror({
    width: 116,
    depth: 90,
    waterY: 0.0,
    centerX: -2.0,
    centerZ: 1.8,
    fadeRx: 47,
    fadeRz: 37,
  });
  group.add(water.mesh);

  addWaterfront(solid);
  addCableStayedCauseway(solid, sig, BRIDGE_Z);
  const craneAnchor = addUnderConstructionTower(solid, glass);
  addCurvedWing(solid, glass, {
    x: 3.7,
    z: -2.28,
    y: QUAY_Y,
    inner: 6.38,
    outer: 9.05,
    from: -2.45,
    to: -0.18,
    height: 3.38,
    bays: 27,
    floors: 2,
  });
  addRibbedDomeLandmark(solid, glass, 16.55, QUAY_Y, -0.34);
  plantLakeside(solid, lakesideHeight, QUAY_Y);

  for (const [bx, bz] of BUOYS) {
    solid.cyl(0.42, 0.52, 0.34, 20, bx, -0.08, bz, PALETTE.steelDark);
  }

  const solidMesh = new T.Mesh(solid.build(), solidMat);
  solidMesh.castShadow = solidMesh.receiveShadow = true;
  const glassMesh = new T.Mesh(glass.build(), glassMat);
  glassMesh.castShadow = glassMesh.receiveShadow = true;
  const sigMesh = new T.Mesh(sig.build(), sigMat);
  sigMesh.castShadow = true;
  group.add(solidMesh, glassMesh, sigMesh);

  const craneTop = createTowerCraneTop(solidMat, sigMat, { jibLen: 11.75, counterLen: 4.45 });
  craneTop.group.position.copy(craneAnchor);
  group.add(craneTop.group);

  const buoyGroup = new T.Group();
  const buoySig = new GeometryBatcher();
  for (const [bx, bz] of BUOYS) {
    addLathePart(
      buoySig,
      [
        [0.36, 0],
        [0.34, 0.35],
        [0.16, 0.8],
        [0.02, 0.84],
      ],
      20,
      m4(bx, 0.18, bz),
      PALETTE.signalYellow,
    );
  }
  buoyGroup.add(new T.Mesh(buoySig.build(), sigMat));
  group.add(buoyGroup);

  const beaconMat = createBeaconMaterial(0xff5238, 0.92);
  const bGeo = new GeometryBatcher();
  bGeo.add(new T.SphereGeometry(0.16, 14, 10), m4(craneAnchor.x, craneAnchor.y + 2.52, craneAnchor.z), 0xffffff);
  const beaconMesh = new T.Mesh(bGeo.build(), beaconMat);
  group.add(beaconMesh);

  return {
    group,
    stories: lakeStories(group, craneTop, buoyGroup, BUOYS[1], BRIDGE_Z, DECK_Y + 0.085, [solidMesh, glassMesh]),
    water,
    hideInReflection: [terrain, beaconMesh],
    fadeRadius: 47,
    fadeCenter: [-1.0, 0.2],
    sunPos: new T.Vector3(-26, 33, 24),
    sunTarget: new T.Vector3(5, 3, -2),
    shadowSpan: 31,
    camera: {
      target: new T.Vector3(3.35, 7.88, -0.5),
      azimuth: -0.435,
      elevation: 0.295,
      distance: 66.5,
    },
    update(time, _dt, reduced) {
      craneTop.group.rotation.y = -0.26 + (reduced ? 0 : Math.sin(time * 0.22) * 0.34);
      if (reduced) {
        craneTop.trolley.position.x = craneTop.jibLen * 0.56;
        buoyGroup.position.y = 0;
        beaconMat.opacity = 0.85;
        return;
      }
      craneTop.trolley.position.x = craneTop.jibLen * (0.54 + 0.16 * Math.sin(time * 0.34));
      buoyGroup.position.y = Math.sin(time * 1.85) * 0.05;
      beaconMat.opacity = 0.32 + 0.68 * Math.pow(0.5 + 0.5 * Math.sin(time * 2.5), 2);
    },
  };
}
