import * as T from 'three';
import {
  GeometryBatcher,
  m4,
  makeRoundRectPath,
  addExtruded,
  addCurvedWing,
  addLathePart,
  addSpaceTruss,
} from './结构构件库.mjs';
import {
  addBridgePier,
  createRadarAssembly,
  mountFieldAircraftWhiteModels,
  createAnimatedAircraftWhiteModel,
} from './建筑总成与现场白模.mjs';
import {
  PALETTE,
  createModelMaterial,
  createGlassMaterial,
  createSignalMaterial,
  createBeaconMaterial,
  createTerrainMesh,
} from './制图材质与地形.mjs';

/**
 * 01 · 空军基地中枢（airbase_hub，V014，Airbase 坐标 [-134, 100]）：
 * 双跨薄壳、回转塔台和两架现场战机共用机坪标高。
 */
const APRON_Y = 0.12;
const RUNWAY_Y = 0.14;

function airbaseHeight(x, z) {
  const padX = T.MathUtils.smoothstep(x, -9.4, -5.2) * (1 - T.MathUtils.smoothstep(x, 27.5, 35.5));
  const padZ = T.MathUtils.smoothstep(z, -24.5, -20.8) * (1 - T.MathUtils.smoothstep(z, 10.6, 15.8));
  const apronMask = padX * padZ;

  const valley = -4.9 * (1 - T.MathUtils.smoothstep(x, -18.5, -5.6));
  const backRidge = 4.6 * (1 - T.MathUtils.smoothstep(z, -22.5, -10.2)) * (0.68 + 0.32 * Math.sin(x * 0.13 + 0.5));
  const frontDrop = -2.2 * T.MathUtils.smoothstep(z, 11.2, 20.5);
  const undul = Math.sin(x * 0.1 + z * 0.09) * 0.55 + Math.cos(x * 0.08 - z * 0.12) * 0.42;

  return T.MathUtils.lerp(valley + backRidge + frontDrop + undul - 0.65, 0.0, apronMask);
}

// 两跨的净半宽、拱高和门扇都在同一局部截面取值。纵向沿 -Z 进入机库。
const BAYS = [
  { x: 9.25, radius: 5.6, height: 5.25, front: 1.45 },
  { x: 20.0, radius: 4.45, height: 4.55, front: 0.3 },
];
const DEPTH = 11.4;

function addTwinVault(solid, glass, sig) {
  const [main, side] = BAYS;
  const valley = (main.x + main.radius + side.x - side.radius) / 2;
  const profile = new T.Shape();
  // 外拱脚水平收边，两侧曲线在屋谷相切。内侧两个椭圆留出的实体形成分叉墩。
  profile.moveTo(1.65, 0);
  profile.bezierCurveTo(4.2, 0.22, 3.65, 5.62, main.x, 5.62);
  profile.bezierCurveTo(12.15, 5.62, 12.85, 3.92, valley, 3.92);
  profile.bezierCurveTo(17.05, 3.92, 17.7, 4.92, side.x, 4.92);
  profile.bezierCurveTo(24.95, 4.92, 24.04, 0.3, 26.12, 0);
  for (const { x, radius, height } of [side, main]) {
    profile.lineTo(x + radius, 0);
    profile.absellipse(x, 0, radius, height, 0, Math.PI, false);
  }
  profile.closePath();
  const shell = new T.ExtrudeGeometry(profile, {
    depth: DEPTH,
    curveSegments: 24,
    bevelEnabled: true,
    bevelThickness: 0.038,
    bevelSize: 0.034,
    bevelSegments: 2,
  });
  const pos = shell.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    // 整个端面按同一个平面放坡，避免三角化后的门楣在屋谷出现折痕。
    const blend = (pos.getX(i) - main.x) / (side.x - main.x);
    const setback = (side.front - main.front) * blend;
    pos.setZ(i, pos.getZ(i) + setback);
  }
  solid.add(shell, m4(0, APRON_Y, main.front - DEPTH), PALETTE.plasterBright, { creaseAngle: 0.79 });

  for (const { x, radius: r, height: h, front } of BAYS) {
    const face = front - 0.8;
    const rear = front - DEPTH + 0.84;
    const doorH = h * 0.6;
    const halfW = r * 0.755;
    const wall = new T.Shape();
    wall.moveTo(-r, 0);
    wall.lineTo(-halfW, 0);
    wall.lineTo(-halfW, doorH);
    wall.lineTo(halfW, doorH);
    wall.lineTo(halfW, 0);
    wall.lineTo(r, 0);
    wall.absellipse(0, 0, r + 0.03, h + 0.03, 0, Math.PI, false);
    wall.closePath();
    const cap = (bottom, rx, ry) => {
      const a = Math.asin(bottom / ry);
      const path = new T.Shape();
      path.absellipse(0, 0, rx, ry, a, Math.PI - a, false);
      path.closePath();
      return path;
    };
    const sill = doorH + 0.17;
    wall.holes.push(cap(sill, r - 0.1, h - 0.1));
    addExtruded(solid, wall, 0.24, m4(x, APRON_Y, face), PALETTE.steelMid, { bevel: false, curveSegments: 22 });
    addExtruded(glass, cap(sill - 0.03, r - 0.06, h - 0.06), 0.07, m4(x, APRON_Y, face - 0.03), PALETTE.glassDeep, {
      bevel: false,
      curveSegments: 20,
    });
    for (let k = -4; k <= 4; k++) {
      const dx = k * r * 0.163;
      const top = h * Math.sqrt(1 - (dx / r) ** 2);
      solid.box(0.065, top - sill, 0.09, x + dx, APRON_Y + (top + sill) / 2, face + 0.05, PALETTE.steelDark);
    }
    // 后墙和内肋在两端退入外壳，剖切时保留实际厚度与暗部。
    addExtruded(solid, cap(0, r + 0.02, h + 0.02), 0.21, m4(x, APRON_Y, rear), PALETTE.concreteDark, {
      bevel: false,
      curveSegments: 24,
    });
    for (const dz of [2.4, 5.05, 7.7, 10.24]) {
      const rib = new T.Shape();
      rib.absellipse(0, 0, r + 0.02, h + 0.02, 0, Math.PI, false);
      rib.absellipse(0, 0, r - 0.16, h - 0.18, Math.PI, 0, true);
      rib.closePath();
      addExtruded(solid, rib, 0.11, m4(x, APRON_Y, front - dz), PALETTE.steelMid, { bevel: false, curveSegments: 16 });
    }
    for (const k of [-1, 1]) {
      for (let n = 0; n < 3; n++) {
        const width = r * 0.205;
        const dx = halfW - width / 2 - n * 0.11;
        solid.box(
          width,
          doorH,
          0.105,
          x + k * dx,
          APRON_Y + doorH / 2,
          face - 0.24 - n * 0.14,
          n === 2 ? PALETTE.steelMid : PALETTE.concreteDark,
        );
      }
      solid.box(0.055, h * 0.8, 0.07, x + k * r * 0.5, APRON_Y + h * 0.4, rear - 0.13, PALETTE.steelMid);
    }
    const taxi = new T.Path();
    taxi.moveTo(x, -5.8);
    taxi.lineTo(x, 2.9);
    taxi.bezierCurveTo(x, 5.7, x - 1.5, 7.4, x - 4.1, 7.4);
    const marks = taxi.getPoints(16);
    for (let j = 1; j < marks.length; j++) {
      const a = marks[j - 1],
        b = marks[j];
      sig.box(
        a.distanceTo(b) + 0.01,
        0.01,
        0.082,
        (a.x + b.x) / 2,
        RUNWAY_Y + 0.007,
        (a.y + b.y) / 2,
        PALETTE.signalYellow,
        Math.atan2(a.y - b.y, b.x - a.x),
      );
    }
  }
}

function addControlTower(solid, glass, x, z) {
  const base = m4(x, 0, z);
  addCurvedWing(solid, glass, {
    x: x + 0.6,
    z: z - 4.6,
    y: 0,
    inner: 2.6,
    outer: 5.1,
    from: 1.19,
    to: 2.9,
    height: 2.0,
    bays: 23,
    floors: 1,
  });
  // 双面回转薄壁与内楼层。收腰曲线在塔颈处连续变宽，直接承托玻璃管制室。
  const stem = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    const r = 1.04 + 0.72 * (1 - t) ** 3 + 0.94 * t ** 4;
    stem.push([r, t * 9.25]);
  }
  addLathePart(
    solid,
    [
      ...stem,
      ...stem
        .slice()
        .reverse()
        .map(([r, y]) => [r - 0.15, y]),
    ],
    48,
    base,
    PALETTE.plasterBright,
  );
  for (const floor of [0.12, 2, 4.3, 6.6, 8.45]) {
    const r = stem[Math.round((floor / 9.25) * 30)][0] - 0.06;
    solid.cyl(r, r, 0.09, 28, x, floor, z, PALETTE.concreteMid);
  }
  solid.cyl(1.99, 1.94, 0.12, 48, x, 9.18, z, PALETTE.concrete);
  addLathePart(
    glass,
    [
      [1.82, 9.3],
      [2.24, 10.96],
    ],
    18,
    base,
    0x354c62,
    { creaseAngle: 0.12 },
  );
  for (let i = 0; i < 18; i++) {
    const a = (i * Math.PI) / 9;
    const point = (r, y) => new T.Vector3(x + Math.sin(a) * r, y, z + Math.cos(a) * r);
    solid.strut(point(1.83, 9.28), point(2.26, 10.97), 0.084, PALETTE.steelDark);
  }
  addLathePart(
    solid,
    [
      [0.01, 10.94],
      [2.43, 10.94],
      [2.53, 11.01],
      [2.51, 11.15],
      [1.65, 11.26],
      [0.01, 11.26],
    ],
    48,
    base,
    PALETTE.plasterBright,
    { creaseAngle: 0.62 },
  );
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const p = (angle, h) => new T.Vector3(x + 1.46 * Math.cos(angle), h, z + 1.46 * Math.sin(angle));
    solid.pipe(p(a, 11.18), p(a, 11.66), 0.027, PALETTE.steelMid);
    solid.pipe(p(a, 11.66), p(a + Math.PI / 6, 11.66), 0.026, PALETTE.steelMid);
  }
  for (const [dx, dz, height] of [
    [-1.22, -0.85, 1.88],
    [1.17, 0.92, 1.3],
    [1.52, -0.27, 0.96],
  ]) {
    solid.cyl(0.024, 0.045, height + 0.08, 12, x + dx, 11.18, z + dz, PALETTE.steelDark);
  }
  return new T.Vector3(x, 11.26, z);
}

/** 构造一体梯形护坡路基 09 主跑道端头 + 跨谷钢桁架 ALS 进近灯桥。 */
function addRunwayAndApproachBridge(solid, sig, zAxis) {
  const deckY = RUNWAY_Y - 0.06;
  // 1. 左侧跨谷 ALS 空间圆管钢桁架灯桥
  addSpaceTruss(solid, new T.Vector3(-29.0, deckY - 0.55, zAxis), new T.Vector3(-8.2, deckY - 0.55, zAxis), {
    width: 1.5,
    height: 0.92,
    bays: 10,
    chord: 0.105,
    web: 0.08,
    color: PALETTE.steelMid,
    webColor: PALETTE.steelDark,
    deck: true,
    deckColor: PALETTE.concrete,
  });
  for (const px of [-26.5, -21.8, -17.2, -12.6, -8.8]) {
    const gy = airbaseHeight(px, zAxis) - 0.5;
    addBridgePier(solid, px, gy, deckY - 0.92, zAxis, Math.PI * 0.5, 1.85, PALETTE.concreteMid);
  }
  const rabbitPositions = [];
  const barXs = [-23.4, -20.8, -18.2, -15.6, -13.0, -10.5, -8.8];
  barXs.forEach((bx, idx) => {
    const barW = idx === 4 ? 5.2 : 2.8;
    addExtruded(
      solid,
      makeRoundRectPath(0.18, barW, 0.06, 0, 0, true),
      0.13,
      m4(bx, deckY + 0.16, zAxis, -Math.PI * 0.5, 0, 0),
      PALETTE.steelLight,
      { centerZ: false, bevelSize: 0.015 },
    );
    solid.pipe(
      new T.Vector3(bx, deckY - 0.1, zAxis - barW * 0.35),
      new T.Vector3(bx, deckY + 0.2, zAxis - barW * 0.35),
      0.042,
      PALETTE.steelDark,
      8,
    );
    solid.pipe(
      new T.Vector3(bx, deckY - 0.1, zAxis + barW * 0.35),
      new T.Vector3(bx, deckY + 0.2, zAxis + barW * 0.35),
      0.042,
      PALETTE.steelDark,
      8,
    );
    const lamps = idx === 4 ? 7 : 3;
    for (let k = 0; k < lamps; k++) {
      const lz = zAxis + (k - (lamps - 1) * 0.5) * 0.72;
      solid.cyl(0.085, 0.095, 0.16, 12, bx, deckY + 0.28, lz, PALETTE.steelDark, 0, 0, Math.PI * 0.5);
      if (k !== Math.floor(lamps / 2)) {
        sig.cyl(0.065, 0.065, 0.05, 12, bx - 0.08, deckY + 0.34, lz, PALETTE.signalYellow, 0, 0, Math.PI * 0.5);
      }
    }
    rabbitPositions.push(new T.Vector3(bx, deckY + 0.4, zAxis));
  });

  // 跑道 09 两侧的混凝土护坡沿路堤截面拉伸。
  const rLen = 40.5;
  const rMidX = 12.0;
  const rW = 6.2;
  const embShape = new T.Shape();
  embShape.moveTo(-(rW * 0.5 + 1.45), -1.35);
  embShape.lineTo(-(rW * 0.5 + 0.42), deckY - 0.03);
  embShape.lineTo(rW * 0.5 + 0.42, deckY - 0.03);
  embShape.lineTo(rW * 0.5 + 1.45, -1.35);
  embShape.closePath();
  addExtruded(solid, embShape, rLen, m4(rMidX, 0, zAxis, 0, Math.PI * 0.5, 0), PALETTE.concreteMid, {
    bevelSize: 0.03,
    creaseAngle: 0.45,
  });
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
    solid.box(rLen - 0.6, 0.04, 0.115, rMidX, deckY + 0.065, zAxis + sz * (rW * 0.5 - 0.32), PALETTE.plasterBright);
  }
  for (let i = 0; i < 8; i++) {
    const pz = zAxis - 2.35 + (i / 7) * 4.7;
    if (Math.abs(pz - zAxis) < 0.28) continue;
    solid.box(2.15, 0.04, 0.3, -6.35, deckY + 0.065, pz, PALETTE.plasterBright);
  }
  sig.box(0.3, 0.045, rW - 0.8, -7.85, deckY + 0.068, zAxis, PALETTE.signalYellow);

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

  for (let cx = -1.3; cx <= 29.0; cx += 3.2) {
    sig.box(1.42, 0.012, 0.095, cx, RUNWAY_Y + 0.002, zAxis, PALETTE.signalYellow);
  }
  // 机坪与机库使用同一标高，前沿接入 09 主跑道。
  addExtruded(
    solid,
    makeRoundRectPath(25.8, 16.35, 1.8, 0, 0, true),
    0.09,
    m4(14.02, APRON_Y - 0.09, -3.79, -Math.PI * 0.5, 0, 0),
    0x929ba6,
    { centerZ: false, bevel: false },
  );

  return rabbitPositions;
}

function addCommTower(solid, sig) {
  const tx = -4.55;
  const tz = -7.45;
  const ty = airbaseHeight(tx, tz) - 0.2;
  const h = 7.65;
  const levels = 6;
  const corner = (t, i) => {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const r = T.MathUtils.lerp(1.24, 0.85, t);
    return new T.Vector3(tx + Math.cos(a) * r, ty + t * h, tz + Math.sin(a) * r);
  };
  addExtruded(
    solid,
    makeRoundRectPath(3.1, 3.1, 0.32, 0, 0, true),
    1.05,
    m4(tx, ty - 0.45, tz, -Math.PI * 0.5, 0, 0),
    PALETTE.concreteMid,
    { centerZ: false, bevelSize: 0.03 },
  );
  for (let i = 0; i < 4; i++) solid.pipe(corner(0, i), corner(1, i), 0.068, PALETTE.steelMid, 12);
  for (let k = 0; k < levels; k++) {
    const t0 = k / levels;
    const t1 = (k + 1) / levels;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      solid.pipe(corner(t1, i), corner(t1, j), 0.046, PALETTE.steelDark, 10);
      solid.pipe(corner(t0, i), corner(t1, j), 0.04, PALETTE.steelLight, 8);
      solid.pipe(corner(t0, j), corner(t1, i), 0.04, PALETTE.steelLight, 8);
    }
  }
  // 球罩落在塔顶检修台，馈线立管贯穿中层和信号圈。
  const deck = ty + h;
  solid.cyl(1.15, 1.06, 0.16, 24, tx, ty + 0.62 * h, tz, PALETTE.plasterBright);
  solid.cyl(0.14, 0.18, h * 0.38, 12, tx, ty + h * 0.62, tz, PALETTE.steelMid);
  solid.cyl(1.38, 1.19, 0.22, 28, tx, deck - 0.14, tz, PALETTE.steelMid);
  solid.add(new T.TorusGeometry(1.32, 0.027, 5, 28), m4(tx, deck + 0.41, tz, Math.PI / 2), PALETTE.steelDark);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    const p = new T.Vector3(tx + Math.cos(a) * 1.32, deck + 0.06, tz + Math.sin(a) * 1.32);
    solid.pipe(p, p.clone().setY(deck + 0.41), 0.026, PALETTE.steelMid);
  }
  solid.add(new T.SphereGeometry(1.15, 32, 20), m4(tx, ty + h + 1.13, tz), PALETTE.plasterBright);
  sig.cyl(0.56, 0.56, 0.2, 24, tx, ty + h * 0.84, tz, PALETTE.signalYellow);
  solid.pipe(new T.Vector3(tx, ty + h + 2.2, tz), new T.Vector3(tx, ty + h + 2.65, tz), 0.04, PALETTE.steelDark, 10);
  return new T.Vector3(tx, ty + h + 2.65, tz);
}

export function buildAirbaseScene({ sharedUniforms, requestRender }) {
  const group = new T.Group();

  const solidMat = createModelMaterial(sharedUniforms, { key: 'airbase' });
  const glassMat = createGlassMaterial();
  const sigMat = createSignalMaterial();

  const solid = new GeometryBatcher();
  const glass = new GeometryBatcher();
  const sig = new GeometryBatcher();

  const terrain = createTerrainMesh(airbaseHeight, {
    width: 118,
    depth: 90,
    segX: 140,
    segZ: 112,
    centerX: 0,
    centerZ: -1.5,
    fadeRx: 46,
    fadeRz: 35,
    minorStep: 0.65,
    majorStep: 2.6,
    benchY: -0.95,
    terraceBlend: 0.45,
  });
  group.add(terrain);

  const rabbitPositions = addRunwayAndApproachBridge(solid, sig, 7.4);
  const radarAnchor = addControlTower(solid, glass, -0.88, -0.64);
  addTwinVault(solid, glass, sig);
  const commTop = addCommTower(solid, sig);

  const solidMesh = new T.Mesh(solid.build(), solidMat);
  solidMesh.castShadow = solidMesh.receiveShadow = true;
  const glassMesh = new T.Mesh(glass.build(), glassMat);
  glassMesh.castShadow = glassMesh.receiveShadow = true;
  const sigMesh = new T.Mesh(sig.build(), sigMat);
  sigMesh.castShadow = true;
  group.add(solidMesh, glassMesh, sigMesh);

  // 静置机库战机白模（US_F22 猛禽停放于主机库滑出位）
  const aircraftGroup = new T.Group();
  group.add(aircraftGroup);
  const stand = new T.Vector3(BAYS[0].x, APRON_Y, BAYS[0].front - 2.04);
  mountFieldAircraftWhiteModels(
    aircraftGroup,
    [{ slug: 'US_F22', lod: 0, x: stand.x, y: stand.y, z: stand.z, ry: Math.PI, scale: 0.327, chocks: true }],
    { solidMat, glassMat, sigMat, onMounted: requestRender },
  ).catch((err) => {
    console.warn('大厅现场战机白模加载降级:', err);
  });

  // 09 主跑道起降战机（US_F35A：待命加力 → 加速抬轮起飞 → 爬升收轮离场 → ALS 进近下滑 → 拉平接地减速回位）
  const RUNWAY_Z = 7.4;
  const READY_X = 4.5;
  const f35 = createAnimatedAircraftWhiteModel({
    slug: 'US_F35A',
    lod: 0,
    scale: 0.354,
    solidMat,
    glassMat,
    onMounted: requestRender,
  });
  f35.root.position.set(READY_X, RUNWAY_Y, RUNWAY_Z);
  f35.root.rotation.set(0, -Math.PI * 0.5, 0);
  group.add(f35.root);

  // 28 秒闭环起降状态机（零瞬移：接地减速后恰好停稳在 READY_X 衔接下一轮起飞）
  const FLIGHT_CYCLE = 28.0;
  const smooth = (t, a, b) => T.MathUtils.smoothstep(t, a, b);
  function updateFlight(time) {
    const t = ((time % FLIGHT_CYCLE) + FLIGHT_CYCLE) % FLIGHT_CYCLE;
    const flicker = Math.sin(time * 43.0) * 0.6 + Math.cos(time * 67.0) * 0.4;
    let x = READY_X;
    let y = RUNWAY_Y;
    let z = RUNWAY_Z;
    let pitch = 0;
    let yaw = -Math.PI * 0.5;
    let roll = 0;
    let gear = 1;
    let thrust = 0;
    let visible = true;
    let approachBoost = 0;

    if (t < 1.8) {
      // 1. 跑道待命与推力建立
      thrust = smooth(t, 0.5, 1.75) * 0.85;
    } else if (t < 6.4) {
      // 2. 加速滑跑与抬轮（Vr，绕主起落架支点抬鼻防止机尾与尾焰下压穿地）
      const u = (t - 1.8) / 4.6;
      x = T.MathUtils.lerp(READY_X, 19.5, u * u * (0.35 + 0.65 * u));
      pitch = smooth(t, 5.0, 6.4) * 0.2;
      y = RUNWAY_Y + Math.sin(pitch) * 0.55;
      thrust = 0.92 + 0.08 * smooth(t, 1.8, 2.8);
    } else if (t < 12.2) {
      // 3. 离地爬升、收起起落架并轻压左翼离场
      const u = (t - 6.4) / 5.8;
      x = 19.5 + u * 29.0;
      y = RUNWAY_Y + Math.sin(0.2) * 0.55 + Math.pow(u, 1.38) * 16.2;
      const turn = smooth(u, 0.22, 1.0);
      z = RUNWAY_Z - turn * turn * 3.8;
      pitch = 0.2 + 0.04 * Math.sin(u * Math.PI);
      yaw = -Math.PI * 0.5 + turn * 0.14;
      roll = Math.sin(smooth(u, 0.18, 0.85) * Math.PI) * 0.18;
      gear = 1 - smooth(t, 7.0, 8.8);
      thrust = 1.0 - smooth(t, 10.6, 12.2) * 0.55;
    } else if (t < 15.0) {
      // 4. 空域留白间隔
      visible = false;
      approachBoost = smooth(t, 14.2, 15.0);
    } else if (t < 21.8) {
      // 5. ALS 进近下滑与拉平着陆
      const u = (t - 15.0) / 6.8;
      x = T.MathUtils.lerp(-36.0, -6.0, u);
      const flare = smooth(u, 0.78, 1.0);
      y = RUNWAY_Y + Math.pow(1 - u, 1.28) * 8.1 * (1 - flare * 0.15);
      pitch = 0.065 + flare * 0.065;
      gear = 1;
      thrust = 0.09;
      approachBoost = 1 - smooth(t, 20.6, 21.8);
    } else if (t < 26.2) {
      // 6. 接地减速滑跑至 READY_X
      const u = (t - 21.8) / 4.4;
      const decel = 1 - Math.pow(1 - u, 2.25);
      x = T.MathUtils.lerp(-6.0, READY_X, decel);
      pitch = 0.13 * (1 - smooth(t, 21.8, 23.0));
      y = RUNWAY_Y + Math.sin(pitch) * 0.55;
      gear = 1;
      thrust = 0;
    }

    f35.root.visible = visible;
    if (visible) {
      f35.root.position.set(x, y, z);
      f35.root.rotation.set(pitch, yaw, roll);
      f35.setFlightState(gear, thrust, flicker, time, Math.max(0, y - RUNWAY_Y), RUNWAY_Y);
    }
    return approachBoost;
  }

  // 塔台雷达围绕底座旋转。
  const radar = createRadarAssembly(solidMat, sigMat);
  radar.position.copy(radarAnchor);
  group.add(radar);

  // 所有进近灯共用一批实例。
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

  // 两座塔的航空障碍灯同步闪烁。
  const beaconMat = createBeaconMaterial(0xff5238, 0.95);
  const bGeo = new GeometryBatcher();
  bGeo.add(new T.SphereGeometry(0.17, 14, 10), m4(commTop.x, commTop.y, commTop.z), 0xffffff);
  bGeo.add(
    new T.SphereGeometry(0.14, 14, 10),
    m4(radarAnchor.x - 1.22, radarAnchor.y + 1.88, radarAnchor.z - 0.85),
    0xffffff,
  );
  group.add(new T.Mesh(bGeo.build(), beaconMat));

  return {
    group,
    fadeRadius: 46,
    fadeCenter: [0, -1.5],
    sunPos: new T.Vector3(-14, 39, 31),
    sunTarget: new T.Vector3(5, 1, -1),
    shadowSpan: 29,
    camera: {
      target: new T.Vector3(6.14, 3.6, -0.5),
      azimuth: -0.42,
      elevation: 0.295,
      distance: 53.6,
    },
    update(time, _dt, reduced) {
      const approachBoost = updateFlight(time);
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
      const rabbitSpeed = 4.4 + approachBoost * 3.0;
      const wave = (time * rabbitSpeed) % (rabbitPositions.length + 2.2);
      for (let i = 0; i < rabbitPositions.length; i++) {
        const d = Math.abs(wave - i);
        const glow = Math.min(1, Math.max(0.22 + approachBoost * 0.28, 1.0 - d * 0.72));
        _rMat.compose(rabbitPositions[i], _rQuat, _rScale.setScalar(0.82 + glow * (0.48 + approachBoost * 0.22)));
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
