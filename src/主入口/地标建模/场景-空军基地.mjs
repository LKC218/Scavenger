import * as T from 'three';
import { plantAirbase } from './沙盘植被.mjs';
import { airbaseStories } from './双站小剧场.mjs';
import { createFollowMeTruck } from './机坪引导车.mjs';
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
 * 01 · 空军基地中枢（airbase_hub，V017，Airbase 坐标 [-134, 100]）：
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

// 三条独立滑轨。关闭时中缝对齐，前后错开的相邻门扇保留搭接量。
const DOOR_TRACKS = 3;
function hangarOpening(bay) {
  const half = bay.radius * 0.755;
  const height = bay.height * 0.6;
  const face = bay.front - 0.8;
  const pitch = half / DOOR_TRACKS;
  const width = pitch + 0.052;
  const tracks = Array.from({ length: DOOR_TRACKS }, (_, n) => ({
    z: face - 0.24 - n * 0.14,
    openDx: half - width / 2 - n * 0.11,
    closedDx: (DOOR_TRACKS - 1 - n) * pitch + width / 2,
  }));
  return { half, height, face, width, tracks };
}

function addDoorLeaf(batch, width, height, side, n, x, y, z) {
  const inner = n === DOOR_TRACKS - 1;
  batch.box(width, height, 0.105, x, y, z, inner ? PALETTE.steelMid : PALETTE.concreteDark);
  const edge = x - side * (width - 0.055) / 2;
  batch.box(0.055, height, 0.023, edge, y, z + 0.064, PALETTE.steelDark);
  for (const level of [-0.42, 0.25]) {
    batch.box(width - 0.12, 0.047, 0.02, x, y + level * height, z + 0.062, PALETTE.steelLight);
  }
  if (inner) batch.box(0.082, height * 0.44, 0.018, edge + side * 0.096, y - 0.1 * height, z + 0.061, PALETTE.signalYellow);
}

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

  // 壳体外侧三道建筑伸缩微肋（强化双跨薄壳在侧光下的体块韵律）
  for (const dz of [2.8, 6.0, 9.2]) {
    const seam = new T.ExtrudeGeometry(profile, { depth: 0.09, curveSegments: 24, bevelEnabled: false });
    const sp = seam.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const blend = (sp.getX(i) - main.x) / (side.x - main.x);
      const setback = (side.front - main.front) * blend;
      const cx = sp.getX(i);
      const cy = sp.getY(i);
      if (cy > 0.25) sp.setY(i, cy + 0.032);
      sp.setZ(i, sp.getZ(i) + setback);
    }
    solid.add(seam, m4(0, APRON_Y, main.front - dz), PALETTE.concrete, { creaseAngle: 0.75 });
  }

  BAYS.forEach((bay, bayIdx) => {
    const { x, radius: r, height: h, front } = bay;
    const { face, half: halfW, height: doorH, width, tracks } = hangarOpening(bay);
    const rear = front - DEPTH + 0.84;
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
    // 机库门楣钢轨滑槽与信号黄净空限高警示条
    solid.box(halfW * 2.04, 0.12, 0.22, x, APRON_Y + doorH + 0.07, face + 0.09, PALETTE.steelDark);
    sig.box(halfW * 1.96, 0.042, 0.04, x, APRON_Y + doorH + 0.04, face + 0.20, PALETTE.signalYellow);
    for (const track of tracks) {
      solid.box(2 * halfW + 0.14, 0.095, 0.12, x, APRON_Y + doorH + 0.0475, track.z, PALETTE.steelDark);
    }
    // 机库顶部暖白内照明灯槽（照亮拱顶内腔）
    for (const lz of [3.2, 6.8]) {
      sig.box(r * 0.72, 0.045, 0.16, x, APRON_Y + h * 0.84, front - lz, 0xfff4d2);
    }
    for (const k of [-1, 1]) {
      // 主机库（bayIdx === 0）门扇保持静态敞开展示 F-22；副机库（bayIdx === 1）改由独立电动门扇动态开合
      if (bayIdx === 0) {
        tracks.forEach(({ openDx, z }, n) => {
          addDoorLeaf(solid, width, doorH, k, n, x + k * openDx, APRON_Y + doorH / 2, z);
        });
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
  });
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
  // 弧形裙房屋顶空调机组（HVAC 散热箱体与管路）
  for (const ang of [2.32, 2.65]) {
    const hx = x + 0.6 + Math.cos(ang) * 3.85;
    const hz = z - 4.6 + Math.sin(ang) * 3.85;
    solid.box(1.03, 0.32, 0.71, hx, 2.16, hz, PALETTE.concrete, -ang);
    solid.box(0.84, 0.05, 0.52, hx, 2.345, hz, PALETTE.steelMid, -ang);
  }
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
  // 管制室内部环形操作控制台（透过蓝灰玻璃幕墙呈现真实内构层次）
  solid.cyl(1.48, 1.42, 0.46, 24, x, 9.52, z, PALETTE.steelDark);
  solid.cyl(1.56, 1.48, 0.08, 24, x, 9.78, z, PALETTE.concreteMid);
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
  // 旋转天线留在环栏内，气象设备、障碍灯和卫星碟各有独立支座。
  const roof = 11.26;
  const rail = 1.31;
  const rim = (a, h) => new T.Vector3(x + rail * Math.cos(a), roof + h, z + rail * Math.sin(a));
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    solid.pipe(rim(a, 0), rim(a, 0.36), 0.026, PALETTE.steelMid);
    solid.pipe(rim(a, 0.36), rim(a + Math.PI / 6, 0.36), 0.026, PALETTE.steelMid);
  }
  const beacon = new T.Vector3(x - 1.31, roof + 1.81, z - 0.84);
  const weather = new T.Vector3(x + 1.59, roof + 1.31, z - 0.28);
  for (const pole of [beacon, weather]) {
    solid.cyl(0.091, 0.135, 0.12, 12, pole.x, roof, pole.z, PALETTE.steelMid);
    solid.cyl(0.029, 0.051, pole.y - roof - 0.12, 12, pole.x, roof + 0.12, pole.z, PALETTE.steelDark);
  }
  const dish = new T.Vector3(x - 1.62, roof + 0.39, z + 0.84);
  solid.cyl(0.12, 0.19, 0.13, 16, dish.x, roof - 0.055, dish.z, PALETTE.steelMid);
  solid.cyl(0.075, 0.087, 0.32, 12, dish.x, roof + 0.075, dish.z, PALETTE.steelDark);
  const axis = new T.Vector3(-0.57, 0.7, 0.43).normalize();
  const tilt = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis);
  addLathePart(solid, [[0, -0.05], [0.18, 0], [0.33, 0.13], [0.33, 0.17], [0.17, 0.08], [0, 0.06]],
    20, new T.Matrix4().makeRotationFromQuaternion(tilt).setPosition(dish), PALETTE.concrete, { creaseAngle: 0.5 });
  solid.pipe(dish.clone().addScaledVector(axis, 0.06), dish.clone().addScaledVector(axis, 0.28), 0.034, PALETTE.steelMid);
  return { center: new T.Vector3(x, roof, z), beacon, weather };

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
    // 灯杆从纵向上弦落脚，横排加宽时向外挑撑。
    for (const side of [-1, 1]) {
      const foot = new T.Vector3(bx, deckY - 0.09, zAxis + side * 0.75);
      solid.pipe(foot, foot.clone().setY(deckY + 0.16), 0.051, PALETTE.steelDark);
      if (idx === 4) {
        solid.pipe(foot, new T.Vector3(bx, deckY + 0.16, zAxis + side * 2.1), 0.052, PALETTE.steelMid);
      }
    }
    const lamps = idx === 4 ? 7 : 3;
    for (let k = 0; k < lamps; k++) {
      const lz = zAxis + (k - (lamps - 1) * 0.5) * 0.72;
      const lamp = new T.Vector3(bx, deckY + 0.4, lz);
      solid.pipe(lamp.clone().setX(bx + 0.12), lamp, 0.103, PALETTE.steelDark, 12);
      if (k !== Math.floor(lamps / 2)) {
        sig.pipe(lamp, lamp.clone().setX(bx - 0.058), 0.08, PALETTE.signalYellow, 12);
      }
    }
    rabbitPositions.push(new T.Vector3(bx - 0.07, deckY + 0.4, zAxis));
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

// 球罩采用测地线分片，混合面法线和球面法线，缩小时仍能读出柔和的折面。
function addRadome(solid, x, deck, z) {
  const radius = 1.22;
  const flange = deck + 0.45;
  const rimY = -0.81;
  const center = flange - rimY;
  const shell = new T.IcosahedronGeometry(radius, 2);
  shell.rotateZ(Math.atan(2 / (1 + Math.sqrt(5))));
  // 去掉法兰以下的面，将最后一圈顶点收在同一平面，剖视时也没有藏入基座的下半球。
  const { position, normal } = shell.attributes;
  const panels = [];
  const rimRadius = Math.sqrt(radius * radius - rimY * rimY);
  for (let i = 0; i < position.count; i += 3) {
    if (Math.max(position.getY(i), position.getY(i + 1), position.getY(i + 2)) <= rimY) continue;
    panels.push(i, i + 1, i + 2);
    for (let j = i; j < i + 3; j++) {
      if (position.getY(j) >= rimY) continue;
      const angle = Math.atan2(position.getZ(j), position.getX(j));
      position.setXYZ(j, rimRadius * Math.cos(angle), rimY, rimRadius * Math.sin(angle));
    }
  }
  shell.computeVertexNormals();
  shell.setIndex(panels);
  const face = new T.Vector3(), radial = new T.Vector3();
  for (let i = 0; i < position.count; i++) {
    radial.fromBufferAttribute(position, i).normalize();
    face.fromBufferAttribute(normal, i).lerp(radial, 0.38).normalize();
    normal.setXYZ(i, face.x, face.y, face.z);
  }
  solid.add(shell, m4(x, center, z), PALETTE.plasterBright);
  const top = center + radius;
  solid.cyl(0.105, 0.17, 0.09, 12, x, top - 0.04, z, PALETTE.steelMid);
  solid.cyl(0.045, 0.055, 0.21, 12, x, top + 0.05, z, PALETTE.steelDark);
  return new T.Vector3(x, top + 0.31, z);
}

function addCommTower(solid, sig) {
  const x = -7.05, z = -3.45;
  const foot = 0.22, floor = 4.68, ceiling = 6.03, deck = 7.56;
  const platform = (width, bottom, top, color) => addExtruded(
    solid, makeRoundRectPath(width, width, 0.19, 0, 0, true), top - bottom,
    m4(x, bottom, z, -Math.PI / 2), color, { centerZ: false, bevel: false, curveSegments: 3 },
  );
  // 西侧基础落在坡面上，埋深取外沿低点。四个柱脚在同一标高。
  const base = Math.min(airbaseHeight(x - 1.42, z - 1.42), airbaseHeight(x - 1.42, z + 1.42));
  platform(2.84, base - 0.36, foot, PALETTE.concreteMid);
  const corner = (y, i) => {
    const w = T.MathUtils.lerp(0.92, 0.62, (y - foot) / (deck - foot));
    return new T.Vector3(x + (i % 3 === 0 ? w : -w), y, z + (i < 2 ? w : -w));
  };
  // 每跨只设一根斜杆，设备层净空。平台下方收杆，平台上方另起柱。
  const frame = (start, end, bays) => {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      solid.pipe(corner(start, i), corner(end, i), 0.083, PALETTE.steelMid, 8);
      for (let k = 0; k < bays; k++) {
        const a = T.MathUtils.lerp(start, end, k / bays);
        const b = T.MathUtils.lerp(start, end, (k + 1) / bays);
        const flip = (i + k) % 2;
        solid.pipe(corner(a, flip ? j : i), corner(b, flip ? i : j), 0.052, PALETTE.steelLight);
        if (k) solid.pipe(corner(a, i), corner(a, j), 0.05, PALETTE.steelMid);
      }
    }
  };
  for (let i = 0; i < 4; i++) {
    const p = corner(foot, i);
    solid.box(0.43, 0.21, 0.43, p.x, foot + 0.105, p.z, PALETTE.concrete);
    solid.box(0.34, 0.06, 0.34, p.x, foot + 0.24, p.z, PALETTE.steelDark);
  }
  frame(foot + 0.27, floor - 0.18, 3);
  platform(2.24, floor - 0.18, floor - 0.06, PALETTE.steelMid);
  platform(2.32, floor - 0.06, floor, PALETTE.concrete);
  frame(floor, ceiling, 0);
  platform(1.84, ceiling, ceiling + 0.12, PALETTE.steelMid);
  frame(ceiling + 0.12, deck - 0.24, 1);
  // 支臂连接设备柜和侧向微波天线，鼓面位于立柱外侧。
  solid.box(0.83, ceiling - floor, 0.76, x, (floor + ceiling) / 2, z, PALETTE.concreteDark);
  solid.box(0.63, 0.82, 0.05, x, floor + 0.63, z + 0.4, PALETTE.steelMid);
  sig.box(0.36, 0.14, 0.04, x, floor + 0.86, z + 0.44, PALETTE.signalYellow);
  for (const side of [-1, 1]) {
    const y = floor + 0.68;
    const arm = new T.Vector3(x + side * 1.18, y, z + 0.14);
    const axis = new T.Vector3(side * 0.82, 0.12, 0.56).normalize();
    solid.pipe(new T.Vector3(x + side * 0.4, y, arm.z), arm, 0.067, PALETTE.steelDark, 8);
    solid.pipe(new T.Vector3(x + side * 0.86, floor, arm.z), arm, 0.045, PALETTE.steelMid);
    const hub = arm.clone().addScaledVector(axis, 0.1);
    const rim = hub.clone().addScaledVector(axis, 0.19);
    solid.pipe(arm, hub, 0.14, PALETTE.steelDark);
    solid.pipe(hub, rim, 0.33, PALETTE.steelLight, 16);
    solid.pipe(rim, rim.clone().addScaledVector(axis, 0.045), 0.31, PALETTE.plasterBright, 16);
  }
  // 圆形猫道、环形踢脚和承托球罩的收口法兰。
  solid.cyl(1.45, 1.09, 0.18, 32, x, deck - 0.24, z, PALETTE.steelMid);
  solid.cyl(1.45, 1.45, 0.06, 32, x, deck - 0.06, z, PALETTE.concrete);
  solid.cyl(0.91, 1.0, 0.26, 32, x, deck, z, PALETTE.steelDark);
  sig.cyl(0.92, 0.92, 0.085, 32, x, deck + 0.26, z, PALETTE.signalYellow);
  solid.cyl(0.97, 0.97, 0.105, 32, x, deck + 0.345, z, PALETTE.concreteDark);
  solid.add(new T.TorusGeometry(1.39, 0.029, 5, 32), m4(x, deck + 0.43, z, Math.PI / 2), PALETTE.steelMid);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    const p = new T.Vector3(x + Math.cos(a) * 1.39, deck, z + Math.sin(a) * 1.39);
    solid.pipe(p, p.clone().setY(deck + 0.43), 0.027, PALETTE.steelMid);
  }
  return addRadome(solid, x, deck, z);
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
  const { center: radarAnchor, weather: wxMastPos, beacon: towerBeaconPos } = addControlTower(solid, glass, -0.88, -0.64);
  addTwinVault(solid, glass, sig);
  const commTop = addCommTower(solid, sig);
  plantAirbase(solid, airbaseHeight);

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

  // 三杯风速仪与下方风向标共用同一根气象桅杆。
  const anemometer = new T.Group();
  anemometer.position.copy(wxMastPos);
  const anemSolid = new GeometryBatcher();
  const anemSig = new GeometryBatcher();
  // 精密轴承套筒与顶盖（严密咬合桅杆顶端）
  anemSolid.cyl(0.038, 0.044, 0.11, 14, 0, -0.05, 0, PALETTE.steelDark);
  anemSolid.cyl(0.048, 0.048, 0.035, 14, 0, 0.045, 0, PALETTE.steelMid);
  anemSig.cyl(0.034, 0.042, 0.028, 14, 0, 0.08, 0, PALETTE.signalYellow);
  // 3 支细支臂 + 真实开口半球形迎风杯（沿切线方向排布，取代粗陋圆球）
  const cupArmR = 0.185;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    const tip = new T.Vector3(Math.cos(a) * cupArmR, 0.06, Math.sin(a) * cupArmR);
    anemSolid.pipe(new T.Vector3(0, 0.06, 0), tip, 0.011, PALETTE.steelLight, 6);
    const cupGeo = new T.SphereGeometry(0.046, 12, 8, 0, Math.PI);
    // 令半球杯口沿切线方向迎风，内外交错增强旋转读感
    anemSolid.add(cupGeo, m4(tip.x, 0.06, tip.z, 0, -a, 0), PALETTE.plasterBright);
    anemSolid.add(new T.TorusGeometry(0.045, 0.006, 6, 14), m4(tip.x, 0.06, tip.z, 0, -a, 0), PALETTE.steelDark);
  }
  const anemMesh = new T.Mesh(anemSolid.build(), solidMat);
  const anemCapMesh = new T.Mesh(anemSig.build(), sigMat);
  anemMesh.castShadow = true;
  anemometer.add(anemMesh, anemCapMesh);
  group.add(anemometer);

  // 下层同轴风向标（独立随风微摆，配重鼻锥 + 梯形尾翼）
  const windVane = new T.Group();
  windVane.position.set(wxMastPos.x, wxMastPos.y - 0.20, wxMastPos.z);
  const vaneBatch = new GeometryBatcher();
  vaneBatch.cyl(0.040, 0.042, 0.06, 12, 0, -0.03, 0, PALETTE.steelDark);
  vaneBatch.pipe(new T.Vector3(-0.14, 0, 0), new T.Vector3(0.20, 0, 0), 0.010, PALETTE.steelLight, 6);
  vaneBatch.add(new T.ConeGeometry(0.024, 0.075, 10), m4(-0.165, 0, 0, 0, 0, Math.PI * 0.5), PALETTE.steelDark);
  vaneBatch.box(0.095, 0.075, 0.012, 0.165, 0.012, 0, PALETTE.plasterBright);
  const vaneMesh = new T.Mesh(vaneBatch.build(), solidMat);
  vaneMesh.castShadow = true;
  windVane.add(vaneMesh);
  group.add(windVane);

  // 塔台管制室内部微光雷达监测屏带（透过蓝灰玻璃可见柔和呼吸微光）
  const cabDisplayMat = createBeaconMaterial(0x7be0ff, 0.55);
  const cabDisplayGeo = new T.CylinderGeometry(1.53, 1.50, 0.14, 24, 1, true);
  const cabDisplay = new T.Mesh(cabDisplayGeo, cabDisplayMat);
  cabDisplay.position.set(radarAnchor.x, 9.90, radarAnchor.z);
  group.add(cabDisplay);

  // 副机库（Bay 1）电动伸缩大门（6 扇错层钢制推拉门，随 28s 周期缓慢开合）
  const bay1 = BAYS[1];
  const door = hangarOpening(bay1);
  const bay1DoorLeaves = [];
  for (const side of [-1, 1]) {
    door.tracks.forEach(({ openDx, closedDx, z }, n) => {
      const leafBatch = new GeometryBatcher();
      addDoorLeaf(leafBatch, door.width, door.height, side, n, 0, 0, 0);
      const mesh = new T.Mesh(leafBatch.build(), solidMat);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.position.set(bay1.x + side * openDx, APRON_Y + door.height / 2, z);
      group.add(mesh);
      bay1DoorLeaves.push({ mesh, side, openDx, closedDx });
    });
  }


  // 机坪航空风向袋（位于塔台与跑道间绿缘安全区，随风柔和摆动并响应起飞喷流扰动）
  const windsockRoot = new T.Group();
  windsockRoot.position.set(2.55, APRON_Y, 2.85);
  const poleBatch = new GeometryBatcher();
  const pivotY = 2.08;
  poleBatch.cyl(0.16, 0.21, 0.105, 16, 0, 0, 0, PALETTE.concrete);
  poleBatch.cyl(0.085, 0.12, 0.085, 12, 0, 0.105, 0, PALETTE.steelDark);
  poleBatch.cyl(0.034, 0.051, pivotY - 0.19, 12, 0, 0.19, 0, PALETTE.steelMid);
  poleBatch.cyl(0.064, 0.064, 0.13, 12, 0, pivotY - 0.06, 0, PALETTE.steelDark);
  const poleMesh = new T.Mesh(poleBatch.build(), solidMat);
  poleMesh.castShadow = true;
  windsockRoot.add(poleMesh);
  const sockPivot = new T.Group();
  sockPivot.position.set(0, pivotY, 0);
  windsockRoot.add(sockPivot);
  const sockSegs = [];
  let parentNode = sockPivot;
  const segLen = 0.24, bridle = 0.19;
  for (let s = 0; s < 4; s++) {
    const segGroup = new T.Group();
    if (s > 0) segGroup.position.set(segLen + (s === 1 ? bridle : 0), 0, 0);
    const r1 = 0.132 - s * 0.019;
    const r2 = r1 - 0.019;
    const coneGeo = new T.CylinderGeometry(r2, r1, segLen, 12, 1, true);
    coneGeo.rotateZ(-Math.PI * 0.5);
    coneGeo.translate(segLen * 0.5 + (s ? 0 : bridle), 0, 0);
    const segMat = s % 2 === 0 ? sigMat : solidMat;
    const segBatch = new GeometryBatcher();
    segBatch.add(coneGeo, new T.Matrix4(), s % 2 === 0 ? PALETTE.signalYellow : PALETTE.plasterBright);
    if (s === 0) {
      // 拉绳随袋口一起转动，根部固定在轴套上。
      for (const sign of [-1, 1]) {
        segBatch.pipe(new T.Vector3(), new T.Vector3(bridle, sign * r1, 0), 0.018, PALETTE.steelDark);
      }
      segBatch.add(new T.TorusGeometry(r1, 0.02, 5, 12), m4(bridle, 0, 0, 0, Math.PI / 2), PALETTE.steelMid);
    }
    const segMesh = new T.Mesh(segBatch.build(), segMat);
    segMesh.castShadow = true;
    segGroup.add(segMesh);
    parentNode.add(segGroup);
    sockSegs.push(segGroup);
    parentNode = segGroup;
  }
  group.add(windsockRoot);

  // 机坪信号黄地勤引导车（Follow-Me Patrol：沿机库前沿安全通道巡航，起飞加力阶段礼让待命）
  const patrolStart = 13.8, patrolEnd = 22.4;
  const truck = createFollowMeTruck(solidMat, glassMat);
  const followMe = truck.group;
  followMe.position.set(patrolStart, APRON_Y, 2.55);
  group.add(followMe);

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

  // 两座塔的航空障碍灯（独立材质 + 异步双脉冲频闪 + 柔和外光晕）
  const commBeaconMat = createBeaconMaterial(0xff4a32, 0.95);
  const towerBeaconMat = createBeaconMaterial(0xff4a32, 0.95);
  const commHaloMat = createBeaconMaterial(0xff6b4a, 0.32);
  const towerHaloMat = createBeaconMaterial(0xff6b4a, 0.32);
  const commBeacon = new T.Mesh(new T.SphereGeometry(0.16, 14, 10), commBeaconMat);
  commBeacon.position.copy(commTop);
  const commHalo = new T.Mesh(new T.SphereGeometry(0.32, 12, 8), commHaloMat);
  commHalo.position.copy(commTop);

  const towerBeacon = new T.Mesh(new T.SphereGeometry(0.135, 14, 10), towerBeaconMat);
  towerBeacon.position.copy(towerBeaconPos);
  const towerHalo = new T.Mesh(new T.SphereGeometry(0.27, 12, 8), towerHaloMat);
  towerHalo.position.copy(towerBeaconPos);
  group.add(commBeacon, commHalo, towerBeacon, towerHalo);

  // 真实航空障碍灯双脉冲频闪曲线（短促双闪 + 暗歇）
  function doubleStrobe(t, period = 2.6) {
    const p = ((t % period) + period) % period;
    const p1 = Math.exp(-Math.pow((p - 0.28) / 0.085, 2));
    const p2 = Math.exp(-Math.pow((p - 0.62) / 0.085, 2));
    return Math.min(1, 0.18 + Math.max(p1, p2) * 0.82);
  }

  function applyMicroAnimations(time, reduced) {
    const t = ((time % FLIGHT_CYCLE) + FLIGHT_CYCLE) % FLIGHT_CYCLE;
    if (reduced) {
      radar.rotation.y = 0.6;
      anemometer.rotation.y = 0.4;
      windVane.rotation.y = 0.18;
      cabDisplayMat.opacity = 0.45;
      for (const leaf of bay1DoorLeaves) {
        leaf.mesh.position.x = bay1.x + leaf.side * T.MathUtils.lerp(leaf.closedDx, leaf.openDx, 0.65);
      }
      sockPivot.rotation.set(0, 0.15, -0.22);
      sockSegs.forEach((sg, i) => sg.rotation.set(0, 0, i === 0 ? 0 : -0.06));
      followMe.position.x = 15.2;
      followMe.rotation.y = 0;
      truck.amber.opacity = 0.7;
      truck.roll(0, 0);
      commBeaconMat.opacity = towerBeaconMat.opacity = 0.85;
      commHaloMat.opacity = towerHaloMat.opacity = 0.22;
      return;
    }

    // 1. 塔台主雷达匀速扫描 + 外缘三杯风速仪高速旋转 + 同轴风向标随风微摆
    radar.rotation.y = time * 0.85;
    anemometer.rotation.y = time * 5.2;
    windVane.rotation.y = 0.22 + Math.sin(time * 1.15) * 0.18;
    cabDisplayMat.opacity = 0.34 + 0.22 * (0.5 + 0.5 * Math.sin(time * 1.4));

    // 2. 副机库（Bay 1）电动伸缩门缓慢开合
    const doorOpen = smooth(t, 1.5, 7.5) * (1 - smooth(t, 16.5, 22.8));
    for (const leaf of bay1DoorLeaves) {
      leaf.mesh.position.x = bay1.x + leaf.side * T.MathUtils.lerp(leaf.closedDx, leaf.openDx, doorOpen);
    }

    // 3. 航空风向袋随风柔和摇曳（叠加 F-35A 起飞加力经过时的短暂尾流吹拂）
    const jetWash = smooth(t, 1.8, 3.6) * (1 - smooth(t, 5.2, 7.8));
    sockPivot.rotation.y = 0.18 + Math.sin(time * 1.35) * 0.14 + jetWash * 0.12;
    const droop = -0.26 + jetWash * 0.22 + Math.sin(time * 2.6) * 0.04;
    sockSegs.forEach((sg, idx) => {
      if (idx === 0) {
        sg.rotation.z = droop;
      } else {
        sg.rotation.y = Math.sin(time * (3.4 + jetWash * 4.0) - idx * 0.9) * (0.07 + jetWash * 0.06);
        sg.rotation.z = -0.04 + Math.cos(time * 2.9 - idx * 0.8) * 0.03;
      }
    });

    // 4. 机坪地勤引导车沿机库前沿巡航（起飞加力阶段在 13.8 礼让待命，随后巡航至副机库前）
    let fmX = patrolStart;
    let fmHeading = 0;
    let fmWaiting = true;
    if (t >= 4.2 && t < 13.2) {
      const u = smooth(t, 4.2, 13.2);
      fmX = T.MathUtils.lerp(patrolStart, patrolEnd, u);
      fmHeading = 0;
      fmWaiting = false;
    } else if (t >= 13.2 && t < 16.4) {
      fmX = patrolEnd;
      fmHeading = smooth(t, 15.2, 16.4) * Math.PI;
      fmWaiting = true;
    } else if (t >= 16.4 && t < 25.0) {
      const u = smooth(t, 16.4, 25.0);
      fmX = T.MathUtils.lerp(patrolEnd, patrolStart, u);
      fmHeading = Math.PI;
      fmWaiting = false;
    } else if (t >= 25.0) {
      fmX = patrolStart;
      fmHeading = Math.PI * (1 - smooth(t, 25.2, 26.5));
      fmWaiting = true;
    }
    followMe.position.x = fmX;
    followMe.rotation.y = fmHeading;
    const span = patrolEnd - patrolStart;
    const travel = t < 16.4 ? fmX - patrolStart : span + patrolEnd - fmX;
    truck.roll(Math.floor(time / FLIGHT_CYCLE) * 2 * span + travel, fmHeading);
    const strobeFreq = fmWaiting ? 6.8 : 4.2;
    truck.amber.opacity = 0.22 + 0.78 * Math.pow(0.5 + 0.5 * Math.sin(time * strobeFreq), 3);

    // 5. 双塔异步双脉冲航空障碍灯
    const cb = doubleStrobe(time, 2.6);
    const tb = doubleStrobe(time + 1.15, 2.6);
    commBeaconMat.opacity = cb;
    commHaloMat.opacity = cb * 0.34;
    commHalo.scale.setScalar(0.85 + cb * 0.38);
    towerBeaconMat.opacity = tb;
    towerHaloMat.opacity = tb * 0.34;
    towerHalo.scale.setScalar(0.85 + tb * 0.38);
  }

  return {
    group,
    stories: airbaseStories(group, followMe, APRON_Y, FLIGHT_CYCLE, [solidMesh, glassMesh, truck.shell, truck.windows]),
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
      applyMicroAnimations(time, reduced);
      if (reduced) {
        for (let i = 0; i < rabbitPositions.length; i++) {
          const s = i === 4 ? 1.15 : 0.85;
          _rMat.compose(rabbitPositions[i], _rQuat, _rScale.setScalar(s));
          rabbitInst.setMatrixAt(i, _rMat);
          rabbitInst.setColorAt(i, _rColor.setHex(i === 4 ? 0xffef00 : 0x8f8838));
        }
        rabbitInst.instanceMatrix.needsUpdate = true;
        if (rabbitInst.instanceColor) rabbitInst.instanceColor.needsUpdate = true;
        return;
      }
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
    },
  };
}
