import * as T from 'three';
import { PALETTE } from './制图材质与地形.mjs';
import { ProceduralVehicleLoader } from '../../程序化载具/载具流式加载器.mjs';
import {
  GeometryBatcher,
  m4,
  makeRoundRectPath,
  addExtruded,
  addLathePart,
  addSpaceTruss,
} from './结构构件库.mjs';

/**
 * 一体成型圆角环框现代幕墙塔楼（V011-C CNC 建筑事务所白模级重构）：
 * 每层挑檐采用圆角 Shape 一体连续拉伸，配合四角圆滑翼柱与退进曲面圆角玻璃幕墙核，
 * 彻底根除多块长方体贴玻璃盒的拼接痕迹。
 */
export function addModernTower(solidBatch, glassBatch, opts) {
  const {
    x = 0, y = 0, z = 0, w, h, d, ry = 0,
    floors = 9, style = 'ribbon',
    wallColor = 0xf0f2f5, slabColor = 0xd6dde5, finColor = 0xa3afbc,
    glassColor = 0x26384a, refugeFloor = -1, crown = true, coreOpening = null,
  } = opts;
  const cornerR = Math.min(0.42, Math.min(w, d) * 0.12);
  const floorM = ly => m4(x, y + ly, z, -Math.PI * 0.5, ry, 0);
  const base = m4(x, y, z, 0, ry, 0);

  const floorH = h / floors;
  const plinthH = coreOpening ? floorH : Math.min(1.8, floorH * 1.35);

  // 1. 一体圆角石材台基 + 通高弧角玻璃内核
  addExtruded(solidBatch, makeRoundRectPath(w + 0.28, d + 0.28, cornerR + 0.08, 0, 0, true), 0.26, floorM(0), slabColor, { centerZ: false, bevelSize: 0.025 });
  addExtruded(glassBatch, makeRoundRectPath(w - 0.32, d - 0.32, cornerR * 0.8, 0, 0, true), h - 0.3, floorM(0.24), glassColor, { centerZ: false, bevel: false });

  // 四隅连续圆柱通高收边（与圆角挑檐正切融合，零直棱突刺）
  const colOffX = w * 0.5 - cornerR * 0.72;
  const colOffZ = d * 0.5 - cornerR * 0.72;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const colG = new T.CylinderGeometry(cornerR * 0.48, cornerR * 0.52, h, 16);
      solidBatch.add(colG, base.clone().multiply(m4(sx * colOffX, h * 0.5, sz * colOffZ)), wallColor);
    }
  }

  // 2. 一体成型圆角层间板与外挑连续流线飘板（兼具真实室内楼板供 C 键剖切检视）
  for (let f = 1; f <= floors; f++) {
    const fy = f === 1 ? plinthH : f * floorH;
    const isTop = f === floors;
    const isRefuge = f === refugeFloor;
    const bandH = isTop ? 0.38 : isRefuge ? floorH * 0.56 : style === 'ribbon' ? Math.max(0.22, floorH * 0.32) : 0.16;
    const ext = isTop ? 0.24 : style === 'ribbon' || isRefuge || f === 1 ? 0.14 : 0.04;
    const slabShape = makeRoundRectPath(w + ext, d + ext, cornerR + ext * 0.4, 0, 0, true);
    if (coreOpening) slabShape.holes.push(coreOpening(0));
    addExtruded(
      solidBatch,
      slabShape,
      bandH,
      floorM(fy - bandH),
      isRefuge ? 0x677584 : isTop || f === 1 ? wallColor : slabColor,
      { centerZ: false, bevel: ext > 0.06, bevelSize: 0.02, bevelThickness: 0.02 },
    );
  }

  // 3. fins 模式：一体刀锋翼片嵌入顶底挑檐之间（上下端严格收在首层檐与顶檐之内）
  if (style === 'fins') {
    const bodyH = h - plinthH - 0.36;
    const midY = plinthH + bodyH * 0.5;
    const nx = Math.max(4, Math.round(w * 1.25));
    const nz = Math.max(3, Math.round(d * 1.25));
    for (let i = 1; i < nx; i++) {
      const lx = -w * 0.5 + (w * i) / nx;
      for (const sz of [-1, 1]) {
        solidBatch.add(new T.BoxGeometry(0.085, bodyH, 0.22), base.clone().multiply(m4(lx, midY, sz * (d * 0.5 - 0.05))), finColor);
      }
    }
    for (let j = 1; j < nz; j++) {
      const lz = -d * 0.5 + (d * j) / nz;
      for (const sx of [-1, 1]) {
        solidBatch.add(new T.BoxGeometry(0.22, bodyH, 0.085), base.clone().multiply(m4(sx * (w * 0.5 - 0.05), midY, lz)), finColor);
      }
    }
  }

  // 4. 一体圆角退台冠部
  if (crown && w > 2.0 && d > 2.0) {
    const ch = Math.min(1.35, floorH * 1.15);
    addExtruded(solidBatch, makeRoundRectPath(w * 0.72, d * 0.68, cornerR * 0.85, -w * 0.05, d * 0.04, true), ch, floorM(h), wallColor, { centerZ: false, bevelSize: 0.025 });
    addExtruded(solidBatch, makeRoundRectPath(w * 0.78, d * 0.74, cornerR * 0.9, -w * 0.05, d * 0.04, true), 0.14, floorM(h + ch), slabColor, { centerZ: false, bevelSize: 0.02 });
  }
}

/**
 * 一体成型门式混凝土桥墩（单件挖洞门架截面 ExtrudeGeometry + 圆端承台，彻底告别斜方棍拼桥墩）。
 */
export function addBridgePier(batch, x, groundY, deckY, z, ry = 0, spanW = 1.6, color = 0xd6dce3) {
  const h = deckY - groundY;
  if (h < 0.35) return;
  const pierM = m4(x, groundY, z, 0, ry, 0);
  const topHW = spanW * 0.5 + 0.24;
  const botHW = spanW * 0.62 + 0.22;

  addExtruded(
    batch,
    makeRoundRectPath(botHW * 2 + 0.5, 1.05, 0.42, 0, 0, true),
    0.95,
    m4(x, groundY - 0.72, z, -Math.PI * 0.5, ry, 0),
    0xc5cdd6,
    { centerZ: false, bevelSize: 0.03 },
  );

  const s = new T.Shape();
  s.moveTo(-botHW, 0);
  s.lineTo(-topHW + 0.14, h - 0.36);
  s.lineTo(-topHW, h - 0.30);
  s.lineTo(-topHW, h);
  s.lineTo(topHW, h);
  s.lineTo(topHW, h - 0.30);
  s.lineTo(topHW - 0.14, h - 0.36);
  s.lineTo(botHW, 0);
  s.closePath();

  if (h > 1.7 && spanW > 1.1) {
    const holeW = spanW * 0.32;
    const holeTop = h - 0.52;
    const holeBot = 0.25;
    if (holeTop - holeBot > 0.55) {
      const hole = new T.Path();
      hole.moveTo(-holeW * 1.12, holeBot);
      hole.lineTo(holeW * 1.12, holeBot);
      hole.lineTo(holeW * 0.85, holeTop - holeW * 0.45);
      hole.quadraticCurveTo(0, holeTop + holeW * 0.18, -holeW * 0.85, holeTop - holeW * 0.45);
      hole.closePath();
      s.holes.push(hole);
    }
  }
  addExtruded(batch, s, 0.58, pierM, color, { bevelSize: 0.03, bevelThickness: 0.03 });
}

/** 一体弧壳空管旋转雷达装配体（一体弧形拉伸反射罩 + SSR 二次敌我识别横梁）。 */
export function createRadarAssembly(solidMat, signalMat) {
  const group = new T.Group();
  const solid = new GeometryBatcher();
  const sig = new GeometryBatcher();

  // 回转座、双支臂、反射板和顶部横梁共用局部 Y 轴。最大水平半径约 1.02。
  addLathePart(solid, [[0.48, 0], [0.46, 0.16], [0.32, 0.24], [0.32, 0.34], [0.05, 0.34]],
    24, null, PALETTE.steelMid, { creaseAngle: 0.48 });
  solid.cyl(0.31, 0.31, 0.085, 24, 0, 0.34, 0, PALETTE.steelDark);
  solid.box(0.9, 0.12, 0.32, 0, 0.485, 0, PALETTE.concreteDark);
  const profile = new T.Shape();
  // 板面朝 +Z，前后两道抛物线围合反射板。
  const arc = x => 0.31 * x * x - 0.14;
  profile.moveTo(-0.96, -arc(-0.96));
  profile.quadraticCurveTo(0, 0.14 + 0.31 * 0.96 ** 2, 0.96, -arc(0.96));
  profile.lineTo(0.96, 0.12 - arc(0.96));
  profile.quadraticCurveTo(0, 0.26 + 0.31 * 0.96 ** 2, -0.96, 0.12 - arc(-0.96));
  profile.closePath();
  addExtruded(solid, profile, 0.71, m4(0, 0.71, 0, -Math.PI / 2), PALETTE.plasterBright,
    { centerZ: false, bevelSize: 0.017, bevelThickness: 0.018, curveSegments: 16 });
  for (const side of [-1, 1]) {
    solid.box(0.13, 0.16, 0.18, side * 0.35, 0.62, -0.064, PALETTE.steelDark);
    solid.box(0.067, 0.12, 0.07, side * 0.54, 1.49, arc(0.54) - 0.044, PALETTE.steelMid);
    for (const x of [side * 0.34, side * 0.81]) {
      solid.box(0.047, 0.66, 0.062, x, 1.065, arc(x) - 0.15, PALETTE.steelLight, -Math.atan(0.62 * x));
    }
    solid.pipe(new T.Vector3(side * 0.53, 0.82, arc(0.53)), new T.Vector3(0, 1.05, 0.73), 0.033, PALETTE.steelMid);
  }
  sig.pipe(new T.Vector3(0, 1.05, 0.68), new T.Vector3(0, 1.05, 0.88), 0.108, PALETTE.signalYellow, 12);
  addExtruded(solid, makeRoundRectPath(1.99, 0.13, 0.045, 0, 0, true), 0.16, m4(0, 1.61, -0.06),
    PALETTE.steelDark, { bevelSize: 0.012, bevelThickness: 0.012 });

  const meshA = new T.Mesh(solid.build(), solidMat);
  const meshB = new T.Mesh(sig.build(), signalMat);
  meshA.castShadow = meshA.receiveShadow = true;
  meshB.castShadow = true;
  group.add(meshA, meshB);
  return group;
}

/** 全桁架圆管平头施工塔吊回转上部（圆管弦杆 + 圆角配重与驾驶舱，消除方棍尖角）。 */
export function createTowerCraneTop(solidMat, signalMat, opts = {}) {
  const { jibLen = 9.2, counterLen = 3.4 } = opts;
  const root = new T.Group();
  const solid = new GeometryBatcher();
  const sig = new GeometryBatcher();

  addLathePart(solid, [[0.50, 0], [0.48, 0.42], [0.36, 0.55], [0.02, 0.58]], 24, null, 0x626e7b);
  const capTop = new T.Vector3(0, 2.35, 0);
  for (const sx of [-0.35, 0.35]) {
    for (const sz of [-0.35, 0.35]) {
      solid.pipe(new T.Vector3(sx, 0.42, sz), capTop, 0.055, 0x7e8a97, 10);
    }
  }
  solid.cyl(0.20, 0.24, 0.32, 16, 0, 2.25, 0, 0x5e6975);

  addExtruded(sig, makeRoundRectPath(0.82, 0.90, 0.12, 0, 0, true), 0.66, m4(0.55, 0.75, 0.52), 0xffef00, { bevelSize: 0.02 });
  solid.box(0.54, 0.42, 0.70, 0.55, 0.84, 0.52, 0x26323f);

  const bays = 9;
  const jibY = 0.95;
  const jibH = 0.86;
  const jibW = 0.66;
  const pTop = t => new T.Vector3(t * jibLen, jibY + jibH * (1 - t * 0.24), 0);
  const pBot = (t, s) => new T.Vector3(t * jibLen, jibY, s * jibW * 0.5 * (1 - t * 0.2));
  solid.pipe(pTop(0), pTop(1), 0.055, 0xd8dfe6, 10);
  solid.pipe(pBot(0, -1), pBot(1, -1), 0.058, 0x8f9ba8, 10);
  solid.pipe(pBot(0, 1), pBot(1, 1), 0.058, 0x8f9ba8, 10);
  for (let i = 0; i <= bays; i++) {
    const t = i / bays;
    solid.pipe(pBot(t, -1), pBot(t, 1), 0.044, 0x75818e, 8);
    solid.pipe(pBot(t, -1), pTop(t), 0.044, 0x7d8996, 8);
    solid.pipe(pBot(t, 1), pTop(t), 0.044, 0x7d8996, 8);
    if (i < bays) {
      const t2 = (i + 1) / bays;
      solid.pipe(pBot(t, -1), pTop(t2), 0.04, 0x8793a0, 8);
      solid.pipe(pBot(t, 1), pTop(t2), 0.04, 0x8793a0, 8);
    }
  }
  solid.pipe(capTop, pTop(0.56), 0.045, 0x5c6773, 8);
  solid.pipe(capTop, new T.Vector3(-counterLen * 0.82, jibY + 0.35, 0), 0.045, 0x5c6773, 8);

  addSpaceTruss(solid, new T.Vector3(-counterLen, jibY + 0.22, 0), new T.Vector3(0, jibY + 0.22, 0), {
    width: 0.72, height: 0.50, bays: 3, chord: 0.085, web: 0.068, color: 0x85919e,
  });
  for (let i = 0; i < 4; i++) {
    addExtruded(solid, makeRoundRectPath(0.30, 1.05, 0.06, 0, 0, true), 0.92, m4(-counterLen + 0.38 + i * 0.38, jibY + 0.45, 0), 0xcad2db, { bevelSize: 0.015 });
  }
  sig.cyl(0.16, 0.18, 0.28, 12, jibLen, jibY + 0.12, 0, 0xffef00);

  const mainMesh = new T.Mesh(solid.build(), solidMat);
  const sigMesh = new T.Mesh(sig.build(), signalMat);
  mainMesh.castShadow = mainMesh.receiveShadow = true;
  sigMesh.castShadow = true;
  root.add(mainMesh, sigMesh);

  const trolley = new T.Group();
  const tBatch = new GeometryBatcher();
  const tSig = new GeometryBatcher();
  tBatch.box(0.62, 0.20, 0.68, 0, jibY - 0.05, 0, 0x5a6572);
  for (const dx of [-0.11, 0.11]) {
    tBatch.pipe(new T.Vector3(dx, jibY - 0.14, 0), new T.Vector3(dx, jibY - 2.96, 0), 0.032, 0x4f5a66, 8);
  }
  tSig.cyl(0.22, 0.22, 0.38, 14, 0, jibY - 3.22, 0, 0xffef00);
  tBatch.cyl(0.08, 0.08, 0.32, 10, 0, jibY - 3.52, 0, 0x49535e);
  const hookY = jibY - 3.84;
  tBatch.cyl(0.036, 0.032, 0.36, 8, 0, hookY, 0, 0x354557);
  const tMesh = new T.Mesh(tBatch.build(), solidMat);
  const tsMesh = new T.Mesh(tSig.build(), signalMat);
  tMesh.castShadow = true;
  trolley.add(tMesh, tsMesh);
  trolley.position.x = jibLen * 0.56;
  root.add(trolley);

  return { group: root, trolley, jibLen, hookY };
}

/* ====== 现场真实飞机无贴图白模流式加载与合批装配器 ====== */

let _sharedUntexturedLoader = null;
function getUntexturedVehicleLoader() {
  if (!_sharedUntexturedLoader) {
    _sharedUntexturedLoader = new ProceduralVehicleLoader(null, {
      mode: 'archive',
      archiveBaseUrl: '/v3',
      baseUrl: '/v2',
      skipTextures: true,
    });
  }
  return _sharedUntexturedLoader;
}

/**
 * 异步加载内置现场真实战机（如 US_F22 / US_F35A）纯净无贴图几何流，
 * 剥离全部贴图后合批为大厅统一的哑光石膏白模 + 深蓝灰玻璃座舱盖 + 贴地精密起落架轮组与黄色轮挡。
 */
export async function mountFieldAircraftWhiteModels(targetGroup, placements, { solidMat, glassMat, sigMat, onMounted }) {
  const loader = getUntexturedVehicleLoader();
  const solidBatch = new GeometryBatcher();
  const glassBatch = new GeometryBatcher();
  const sigBatch = new GeometryBatcher();

  await Promise.all(
    placements.map(async item => {
      const { slug, lod = 0, x = 0, y = 0, z = 0, ry = Math.PI, scale = 0.31, chocks = true } = item;
      const sceneRoot = await loader.loadUntexturedScene(slug, lod);
      sceneRoot.updateMatrixWorld(true);
      const bbox = new T.Box3().setFromObject(sceneRoot);
      const gearH = 0.24;
      // 将收起起落架的原厂气动机身底部精确托起在起落架支撑高程上
      const liftY = y + gearH - bbox.min.y * scale;
      const placeMat = m4(x, liftY, z, 0, ry, 0, scale, scale, scale);

      sceneRoot.traverse(obj => {
        if (!obj.isMesh || !obj.geometry) return;
        const worldMat = placeMat.clone().multiply(obj.matrixWorld);
        const matName = (Array.isArray(obj.material) ? obj.material[0]?.name : obj.material?.name || '').toLowerCase();
        if (matName.includes('glass')) {
          glassBatch.add(obj.geometry, worldMat, 0x243648, { keepSource: true });
        } else if (matName.includes('ext_0')) {
          // 座舱内部座椅与仪表遮光罩采用深冷灰，透过蓝灰玻璃舱盖呈现真实内构层次
          solidBatch.add(obj.geometry, worldMat, 0x5c6875, { keepSource: true });
        } else {
          solidBatch.add(obj.geometry, worldMat, 0xf2f4f7, { keepSource: true });
        }
      });

      // 配齐与现场飞机比例严密咬合的一体液压起落架支柱、机轮与机务信号黄轮挡（稳稳贴地投出接触阴影）
      const poseMat = m4(x, y, z, 0, ry, 0);
      const tr = (lx, ly, lz) => new T.Vector3(lx, ly, lz).applyMatrix4(poseMat);
      const noseZ = -4.2 * scale; // 原模型机头朝 -Z
      const mainZ = 1.65 * scale;
      const mainX = 1.65 * scale;
      const wheelR = 0.105;
      const bodyAttachY = gearH + 0.22;

      solidBatch.pipe(tr(0, wheelR, noseZ), tr(0, bodyAttachY, noseZ), 0.044, 0x768392, 10);
      solidBatch.pipe(tr(0, wheelR + 0.05, noseZ), tr(0, bodyAttachY, noseZ + 0.24), 0.034, 0x8f9ba8, 8);
      for (const wx of [-0.065, 0.065]) {
        solidBatch.add(new T.CylinderGeometry(wheelR, wheelR, 0.06, 16), poseMat.clone().multiply(m4(wx, wheelR, noseZ, 0, 0, Math.PI * 0.5)), 0x3e4853);
      }
      if (chocks) {
        sigBatch.add(new T.BoxGeometry(0.24, 0.055, 0.07), poseMat.clone().multiply(m4(0, 0.03, noseZ - wheelR - 0.045)), 0xffef00);
        sigBatch.add(new T.BoxGeometry(0.24, 0.055, 0.07), poseMat.clone().multiply(m4(0, 0.03, noseZ + wheelR + 0.045)), 0xffef00);
      }
      for (const sx of [-1, 1]) {
        const gx = sx * mainX;
        solidBatch.pipe(tr(gx, wheelR + 0.015, mainZ), tr(gx * 0.72, bodyAttachY + 0.05, mainZ), 0.052, 0x768392, 10);
        solidBatch.add(new T.CylinderGeometry(wheelR * 1.18, wheelR * 1.18, 0.10, 18), poseMat.clone().multiply(m4(gx, wheelR * 1.18, mainZ, 0, 0, Math.PI * 0.5)), 0x3e4853);
        solidBatch.add(new T.BoxGeometry(0.045, 0.22, 0.38), poseMat.clone().multiply(m4(gx + sx * 0.09, gearH + 0.04, mainZ)), 0xe8edf2);
      }
    }),
  );

  if (!targetGroup.parent && targetGroup.userData.disposed) return;
  if (solidBatch.totalVerts > 0) {
    const m = new T.Mesh(solidBatch.build(), solidMat);
    m.castShadow = m.receiveShadow = true;
    targetGroup.add(m);
  }
  if (glassBatch.totalVerts > 0) {
    const m = new T.Mesh(glassBatch.build(), glassMat);
    m.castShadow = m.receiveShadow = true;
    targetGroup.add(m);
  }
  if (sigBatch.totalVerts > 0) {
    const m = new T.Mesh(sigBatch.build(), sigMat);
    m.castShadow = true;
    targetGroup.add(m);
  }
  onMounted?.();
}

/**
 * 构建 F-35A F135 日间实拍风格多层次程序化 GLSL 加力尾焰装配体（沿 +Z 喷射，零外部贴图）：
 * 1. 喷口内膛炽热核心（紧密嵌入真实喷管口内部，带微弱锯齿收敛瓣放射纹，呈白热→暖橙金黑体辐射）；
 * 2. 外层超音速半透明羽流（Lathe 流线轮廓 + 菲涅尔柔边 + 日间克制透明度 + 玫瑰紫/淡洋红剪切层 + FBM 湍流碎裂）；
 * 3. 内层柔和马赫环核芯（淡桃橙/暖白激波菱形，紧贴喷口自然衔接、无断层留空）；
 * 4. 交叉轴向激波菱形片（等轴测视角下呈现细腻半透明 <><><> 激波结构）；
 * 5. 世界空间跑道防穿模偏转（顶点着色器对 worldPos.y >= uGroundY 软限位，起飞抬前轮时尾流贴跑道掠过绝不穿模）。
 */
function createAfterburnerAssembly() {
  const group = new T.Group();
  group.visible = false;

  const uniforms = {
    uTime: { value: 0 },
    uThrust: { value: 0 },
    uFlicker: { value: 0 },
    uGroundY: { value: 0.17 },
  };

  function buildPlumeLathe(baseR, length, radialSegs = 28, axialSegs = 30) {
    const pts = [];
    for (let i = 0; i <= axialSegs; i++) {
      const t = i / axialSegs;
      // 喷口出口处贴合管径，随后平缓微张再自然收细
      const swell = 1.0 + 0.06 * Math.sin(Math.min(t * 4.2, Math.PI));
      const taper = Math.pow(Math.max(0, 1.0 - t), 0.65);
      const r = Math.max(0.002, baseR * swell * taper);
      pts.push(new T.Vector2(r, t * length));
    }
    const geo = new T.LatheGeometry(pts, radialSegs);
    geo.rotateX(Math.PI * 0.5);
    return geo;
  }

  const GLSL_NOISE_AND_MACH = /* glsl */ `
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.0;
      float amp = 0.55;
      for (int i = 0; i < 3; i++) {
        v += amp * vnoise(p);
        p = p * 2.07 + vec2(13.1, 7.7);
        amp *= 0.48;
      }
      return v;
    }
    // 紧贴喷口展开的 4 节细腻马赫环（自然衔接，无刻意空白断层）
    float machDiamonds(float t, float time) {
      float jitter = sin(time * 52.0 + t * 14.0) * 0.007;
      float d = 0.0;
      d += exp(-pow((t - (0.075 + jitter)) / 0.052, 2.0)) * 0.95;
      d += exp(-pow((t - (0.235 - jitter * 0.8)) / 0.058, 2.0)) * 0.82;
      d += exp(-pow((t - (0.425 + jitter * 0.7)) / 0.068, 2.0)) * 0.62;
      d += exp(-pow((t - (0.645 - jitter * 0.6)) / 0.080, 2.0)) * 0.36;
      return d;
    }
  `;

  // 1) 喷口内膛炽热核心（紧密贴合 F-35A 喷口圆环，最聚焦的暖橙金光源）
  const throatGeo = new T.CircleGeometry(0.155, 24);
  const throatMat = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uThrust;
      uniform float uFlicker;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);
        // 细微的 F135 收敛喷口叶片放射明暗纹
        float petals = 0.92 + 0.08 * cos(ang * 15.0);
        float core = exp(-r * r * 2.1);
        float ring = smoothstep(1.0, 0.35, r);
        float pulse = 0.94 + 0.06 * sin(uTime * 46.0) + uFlicker * 0.04;
        vec3 col = mix(vec3(0.98, 0.42, 0.08), vec3(1.0, 0.84, 0.38), core) * petals;
        col = mix(col, vec3(1.0, 0.97, 0.86), pow(core, 2.6) * smoothstep(0.2, 0.95, uThrust));
        float alpha = ring * smoothstep(0.03, 0.38, uThrust) * 0.92 * pulse;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
  const throatMesh = new T.Mesh(throatGeo, throatMat);
  throatMesh.position.z = 0.01;
  throatMesh.renderOrder = 10;

  // 2) 外层超音速半透明羽流（参考真实日间实拍：通透克制、淡玫瑰紫外缘 + 柔桃橙马赫环）
  const outerLen = 1.85;
  const outerGeo = buildPlumeLathe(0.152, outerLen, 28, 30);
  const outerMat = new T.ShaderMaterial({
    uniforms: {
      ...uniforms,
      uLength: { value: outerLen },
    },
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.NormalBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uThrust;
      uniform float uLength;
      uniform float uGroundY;
      varying float vAxial;
      varying float vAngle;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vec3 pos = position;
        float t = clamp(pos.z / uLength, 0.0, 1.0);
        float machPinch = 1.0 + 0.065 * sin(t * 24.0 - uTime * 34.0) * smoothstep(0.04, 0.28, t) * (1.0 - t * 0.4);
        pos.xy *= machPinch;
        pos.x += sin(uTime * 27.0 + t * 8.5) * 0.014 * t * t * uThrust;
        pos.y += cos(uTime * 31.0 + t * 7.5) * 0.012 * t * t * uThrust;

        // 世界空间跑道防穿模偏转：抬轮时尾流平滑贴跑道面掠过，绝不刺穿沥青
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        worldPos.y = max(worldPos.y, uGroundY);

        vec4 mvPos = viewMatrix * worldPos;
        vAxial = t;
        vAngle = atan(position.y, position.x);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uThrust;
      uniform float uFlicker;
      varying float vAxial;
      varying float vAngle;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      ${GLSL_NOISE_AND_MACH}
      void main() {
        float t = vAxial;
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float fresnel = pow(ndv, 1.45);
        float coreAxis = pow(ndv, 2.4);

        vec2 flowUv = vec2(vAngle * 1.8 + sin(t * 5.0) * 0.2, t * 4.8 - uTime * 16.0);
        float n1 = fbm(flowUv);
        float n2 = vnoise(vec2(vAngle * 3.2, t * 11.0 - uTime * 27.0));
        float turb = mix(n1, n2, 0.38);

        float diamonds = machDiamonds(t, uTime) * smoothstep(0.22, 0.9, uThrust);
        // 紧贴喷口即开始渐显，尾部靠湍流自然羽化消散
        float mouthFade = smoothstep(0.0, 0.018, t);
        float tailBreakup = smoothstep(1.0, 0.22 + turb * 0.36, t);
        float env = mouthFade * tailBreakup;

        // 参考 F-35A 日间实拍色彩：淡紫罗兰/玫瑰雾外层 + 暖桃橙马赫环 + 喷口近端柔金白
        vec3 violetHaze = vec3(0.58, 0.40, 0.80);
        vec3 peachCoral = vec3(0.98, 0.50, 0.32);
        vec3 warmAmber  = vec3(1.00, 0.76, 0.38);
        vec3 warmWhite  = vec3(1.00, 0.95, 0.86);

        float heat = clamp(coreAxis * 0.62 + (1.0 - t) * 0.44 + diamonds * 0.68 + (turb - 0.5) * 0.20, 0.0, 1.3);
        vec3 col = mix(violetHaze, peachCoral, smoothstep(0.16, 0.52, heat));
        col = mix(col, warmAmber, smoothstep(0.52, 0.88, heat));
        col = mix(col, warmWhite, smoothstep(0.88, 1.24, heat));

        // 尾段轻柔的粉紫电离雾气
        col = mix(col, vec3(0.68, 0.44, 0.76), smoothstep(0.42, 0.95, t) * (1.0 - coreAxis * 0.7) * 0.52);

        float thrustMask = smoothstep(0.12, 0.70, uThrust);
        // 日间克制透明度（约 0.22 ~ 0.46），轻盈通透不抢主体白模风头
        float alpha = env * fresnel * (0.24 + diamonds * 0.34 + (1.0 - t) * 0.16) * (0.72 + turb * 0.42);
        alpha *= thrustMask * (0.94 + uFlicker * 0.06);
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.50));
      }
    `,
  });
  const outerMesh = new T.Mesh(outerGeo, outerMat);
  outerMesh.renderOrder = 11;

  // 3) 内层柔和马赫环核芯（紧贴喷口、轻盈发光）
  const innerLen = 1.45;
  const innerGeo = buildPlumeLathe(0.088, innerLen, 20, 24);
  const innerMat = new T.ShaderMaterial({
    uniforms: {
      ...uniforms,
      uLength: { value: innerLen },
    },
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uLength;
      uniform float uGroundY;
      varying float vAxial;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vec3 pos = position;
        float t = clamp(pos.z / uLength, 0.0, 1.0);
        pos.xy *= 1.0 + 0.10 * sin(t * 24.0 - uTime * 34.0) * smoothstep(0.03, 0.2, t);
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        worldPos.y = max(worldPos.y, uGroundY);
        vec4 mvPos = viewMatrix * worldPos;
        vAxial = t;
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uThrust;
      uniform float uFlicker;
      varying float vAxial;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      ${GLSL_NOISE_AND_MACH}
      void main() {
        float t = vAxial;
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float core = pow(ndv, 1.7);
        float diamonds = machDiamonds(t * 0.88, uTime);
        float throatBoost = exp(-t * 8.0) * 0.72;
        float tailFade = smoothstep(1.0, 0.22, t);
        float intensity = (throatBoost + diamonds * 0.62) * core * tailFade;
        intensity *= smoothstep(0.20, 0.88, uThrust) * (0.93 + uFlicker * 0.07);
        vec3 col = mix(vec3(1.0, 0.56, 0.28), vec3(1.0, 0.92, 0.72), clamp(diamonds * 0.7 + throatBoost * 0.6, 0.0, 1.0));
        gl_FragColor = vec4(col * intensity * 0.45, clamp(intensity * 0.55, 0.0, 0.65));
      }
    `,
  });
  const innerMesh = new T.Mesh(innerGeo, innerMat);
  innerMesh.renderOrder = 12;

  // 4) 三向交叉轴向马赫菱形片（柔和半透明，呈现真实斜激波菱形结构且不生硬）
  const finLen = 1.65;
  const finW = 0.26;
  const finGeo = new T.PlaneGeometry(finLen, finW, 12, 1);
  finGeo.rotateY(-Math.PI * 0.5);
  finGeo.translate(0, 0, finLen * 0.5);
  const finMat = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.NormalBlending,
    vertexShader: /* glsl */ `
      uniform float uGroundY;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        worldPos.y = max(worldPos.y, uGroundY);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uThrust;
      varying vec2 vUv;
      ${GLSL_NOISE_AND_MACH}
      void main() {
        float t = vUv.x;
        float r = abs(vUv.y - 0.5) * 2.0;
        float envelope = max(0.10, pow(max(0.0, 1.0 - t), 0.72));
        float nr = r / envelope;
        if (nr > 1.0) discard;

        float d = 0.0;
        float centers[4];
        centers[0] = 0.08; centers[1] = 0.24; centers[2] = 0.43; centers[3] = 0.65;
        float amps[4];
        amps[0] = 0.95; amps[1] = 0.80; amps[2] = 0.60; amps[3] = 0.36;
        float jitter = sin(uTime * 54.0 + t * 12.0) * 0.006;
        for (int i = 0; i < 4; i++) {
          float dx = abs(t - (centers[i] + jitter)) / (0.058 + float(i) * 0.009);
          float dy = nr * 1.35;
          float diamond = exp(-pow(dx + dy, 2.0) * 1.55);
          d += diamond * amps[i];
        }

        float spine = exp(-nr * nr * 4.5) * smoothstep(1.0, 0.14, t) * 0.24;
        float val = (d * 0.85 + spine) * smoothstep(0.0, 0.02, t) * smoothstep(0.28, 0.92, uThrust);
        if (val < 0.015) discard;

        vec3 col = mix(vec3(0.98, 0.48, 0.34), vec3(1.0, 0.88, 0.64), clamp(d * 0.85, 0.0, 1.0));
        gl_FragColor = vec4(col, clamp(val * 0.42, 0.0, 0.46));
      }
    `,
  });
  for (let i = 0; i < 3; i++) {
    const fin = new T.Mesh(finGeo, finMat);
    fin.rotation.z = (i * Math.PI) / 3;
    fin.renderOrder = 13;
    group.add(fin);
  }

  group.add(throatMesh, outerMesh, innerMesh);

  return {
    group,
    update(thrust, flicker, time, _altitude, groundY = 0.14) {
      const th = T.MathUtils.clamp(thrust, 0, 1);
      uniforms.uTime.value = time;
      uniforms.uThrust.value = th;
      uniforms.uFlicker.value = flicker;
      uniforms.uGroundY.value = groundY + 0.035;

      group.visible = th > 0.03;
      if (group.visible) {
        const pulse = 1.0 + flicker * 0.055;
        const radScale = 0.82 + th * 0.20;
        const lenScale = (0.50 + th * 0.65) * pulse;
        group.scale.set(radScale, radScale, lenScale);
      }
    },
  };
}

/**
 * 构建可独立执行起飞/降落动效的现场战机白模装配体（局部坐标系：机头朝 -Z、机尾朝 +Z、地面 y = 0）：
 * - 机身与玻璃座舱合批到 airframe；
 * - 起落架独立编组到 gearGroup（绕机腹挂点收缩，实现离地收轮 / 进近放轮）；
 * - 尾喷口精确扫描机尾中轴喷管顶点位置，嵌入日间写实风格程序化 GLSL 马赫环尾焰。
 */
export function createAnimatedAircraftWhiteModel({
  slug = 'US_F35A',
  lod = 0,
  scale = 0.354,
  solidMat,
  glassMat,
  onMounted,
}) {
  const root = new T.Group();
  root.rotation.order = 'YXZ';

  const airframe = new T.Group();
  const gearGroup = new T.Group();
  const gearH = 0.24;
  const bodyAttachY = gearH + 0.22;
  gearGroup.position.y = bodyAttachY;

  const ab = createAfterburnerAssembly();
  const afterburner = ab.group;
  afterburner.position.set(0, bodyAttachY + 0.14, 4.4 * scale);

  root.add(airframe, gearGroup, afterburner);

  const loader = getUntexturedVehicleLoader();
  loader
    .loadUntexturedScene(slug, lod)
    .then(sceneRoot => {
      if (root.userData.disposed) return;
      sceneRoot.updateMatrixWorld(true);
      const bbox = new T.Box3().setFromObject(sceneRoot);
      const liftY = gearH - bbox.min.y * scale;
      const placeMat = m4(0, liftY, 0, 0, 0, 0, scale, scale, scale);

      const solidBatch = new GeometryBatcher();
      const glassBatch = new GeometryBatcher();
      // 扫描中轴尾喷口几何顶点（排除左右突出更靠后的水平平尾与高耸垂尾），精确锁定 F135 喷口端面坐标
      let nozzleMaxZ = -Infinity;
      let nozzleYMin = Infinity;
      let nozzleYMax = -Infinity;
      const vTmp = new T.Vector3();

      sceneRoot.traverse(obj => {
        if (!obj.isMesh || !obj.geometry) return;
        const worldMat = placeMat.clone().multiply(obj.matrixWorld);
        const posAttr = obj.geometry.attributes?.position;
        if (posAttr) {
          for (let i = 0; i < posAttr.count; i++) {
            vTmp.fromBufferAttribute(posAttr, i).applyMatrix4(worldMat);
            // 中轴窄带 |x| < 0.24（喷口半径约 0.18，完全避开外侧平尾与双垂尾）
            if (Math.abs(vTmp.x) < 0.24 && vTmp.z > 0.8 && vTmp.y < liftY + (bbox.min.y * 0.3 + bbox.max.y * 0.7) * scale) {
              if (vTmp.z > nozzleMaxZ) nozzleMaxZ = vTmp.z;
            }
          }
        }
        const matName = (Array.isArray(obj.material) ? obj.material[0]?.name : obj.material?.name || '').toLowerCase();
        if (matName.includes('glass')) {
          glassBatch.add(obj.geometry, worldMat, 0x243648, { keepSource: true });
        } else if (matName.includes('ext_0')) {
          solidBatch.add(obj.geometry, worldMat, 0x5c6875, { keepSource: true });
        } else {
          solidBatch.add(obj.geometry, worldMat, 0xf2f4f7, { keepSource: true });
        }
      });

      // 第二遍：在已锁定的喷口端面附近（nozzleMaxZ - 0.18 ~ nozzleMaxZ）精确求取喷管中心高度 Y
      if (Number.isFinite(nozzleMaxZ)) {
        sceneRoot.traverse(obj => {
          if (!obj.isMesh || !obj.geometry) return;
          const worldMat = placeMat.clone().multiply(obj.matrixWorld);
          const posAttr = obj.geometry.attributes?.position;
          if (!posAttr) return;
          for (let i = 0; i < posAttr.count; i++) {
            vTmp.fromBufferAttribute(posAttr, i).applyMatrix4(worldMat);
            if (Math.abs(vTmp.x) < 0.22 && vTmp.z >= nozzleMaxZ - 0.18) {
              if (vTmp.y < nozzleYMin) nozzleYMin = vTmp.y;
              if (vTmp.y > nozzleYMax) nozzleYMax = vTmp.y;
            }
          }
        });
      }

      if (solidBatch.totalVerts > 0) {
        const m = new T.Mesh(solidBatch.build(), solidMat);
        m.castShadow = m.receiveShadow = true;
        airframe.add(m);
      }
      if (glassBatch.totalVerts > 0) {
        const m = new T.Mesh(glassBatch.build(), glassMat);
        m.castShadow = m.receiveShadow = true;
        airframe.add(m);
      }

      // 将尾焰内膛略微缩进喷口端面 0.06，实现与喷口严丝合缝的贴合
      const exhaustY = Number.isFinite(nozzleYMin) && Number.isFinite(nozzleYMax)
        ? (nozzleYMin + nozzleYMax) * 0.5
        : liftY + (bbox.min.y * 0.62 + bbox.max.y * 0.38) * scale;
      const exhaustZ = Number.isFinite(nozzleMaxZ) ? nozzleMaxZ - 0.06 : bbox.max.z * scale - 0.45;
      afterburner.position.set(0, exhaustY, exhaustZ);

      // 起落架以机腹挂点 y = 0（世界 bodyAttachY）为原点构建，收轮时沿 Y 轴向机腹平滑缩起
      const gearBatch = new GeometryBatcher();
      const noseZ = -4.2 * scale;
      const mainZ = 1.65 * scale;
      const mainX = 1.65 * scale;
      const wheelR = 0.105;
      const yOff = -bodyAttachY;

      gearBatch.pipe(new T.Vector3(0, yOff + wheelR, noseZ), new T.Vector3(0, 0, noseZ), 0.044, 0x768392, 10);
      gearBatch.pipe(new T.Vector3(0, yOff + wheelR + 0.05, noseZ), new T.Vector3(0, 0, noseZ + 0.24), 0.034, 0x8f9ba8, 8);
      for (const wx of [-0.065, 0.065]) {
        gearBatch.add(
          new T.CylinderGeometry(wheelR, wheelR, 0.06, 16),
          m4(wx, yOff + wheelR, noseZ, 0, 0, Math.PI * 0.5),
          0x3e4853,
        );
      }
      for (const sx of [-1, 1]) {
        const gx = sx * mainX;
        gearBatch.pipe(new T.Vector3(gx, yOff + wheelR + 0.015, mainZ), new T.Vector3(gx * 0.72, 0.05, mainZ), 0.052, 0x768392, 10);
        gearBatch.add(
          new T.CylinderGeometry(wheelR * 1.18, wheelR * 1.18, 0.1, 18),
          m4(gx, yOff + wheelR * 1.18, mainZ, 0, 0, Math.PI * 0.5),
          0x3e4853,
        );
        gearBatch.add(new T.BoxGeometry(0.045, 0.22, 0.38), m4(gx + sx * 0.09, yOff + gearH + 0.04, mainZ), 0xe8edf2);
      }
      const gearMesh = new T.Mesh(gearBatch.build(), solidMat);
      gearMesh.castShadow = gearMesh.receiveShadow = true;
      gearGroup.add(gearMesh);

      onMounted?.();
    })
    .catch(err => {
      console.warn('大厅起降战机白模加载降级:', err);
    });

  return {
    root,
    setFlightState(gear = 1, thrust = 0, flicker = 0, time = 0, altitude = 0, groundY = 0.14) {
      const g = T.MathUtils.clamp(gear, 0, 1);
      gearGroup.visible = g > 0.02;
      gearGroup.scale.set(1, Math.max(0.01, g), 1);
      ab.update(thrust, flicker, time, altitude, groundY);
    },
  };
}
