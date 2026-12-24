import * as T from 'three';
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

  addLathePart(solid, [[0.44, 0], [0.42, 0.22], [0.28, 0.35], [0.26, 0.72], [0.02, 0.75]], 24, null, 0x707c88);
  const arcShape = new T.Shape();
  for (let i = 0; i <= 20; i++) {
    const a = -0.62 + (i / 20) * 1.24;
    const px = Math.sin(a) * 1.38;
    const py = -Math.cos(a) * 0.55 + 0.55;
    if (i === 0) arcShape.moveTo(px, py);
    else arcShape.lineTo(px, py);
  }
  for (let i = 20; i >= 0; i--) {
    const a = -0.62 + (i / 20) * 1.24;
    arcShape.lineTo(Math.sin(a) * 1.24, -Math.cos(a) * 0.52 + 0.42);
  }
  arcShape.closePath();
  addExtruded(solid, arcShape, 0.72, m4(0, 0.62, -0.1, -Math.PI * 0.5, 0, 0), 0xeaf0f5, { centerZ: false, bevelSize: 0.02 });

  solid.pipe(new T.Vector3(0, 0.88, 0.02), new T.Vector3(0, 0.96, 0.78), 0.055, 0x677380, 12);
  sig.cyl(0.11, 0.13, 0.22, 16, 0, 0.86, 0.82, 0xffef00, 0, Math.PI * 0.5, 0);
  addExtruded(solid, makeRoundRectPath(1.92, 0.16, 0.06, 0, 0, true), 0.16, m4(0, 1.54, -0.02), 0x5c6874, { bevelSize: 0.015 });
  solid.pipe(new T.Vector3(-0.48, 1.34, -0.02), new T.Vector3(-0.48, 1.50, -0.02), 0.045, 0x6d7985, 10);
  solid.pipe(new T.Vector3(0.48, 1.34, -0.02), new T.Vector3(0.48, 1.50, -0.02), 0.045, 0x6d7985, 10);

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
  tBatch.pipe(new T.Vector3(-0.11, jibY - 0.14, 0), new T.Vector3(-0.11, jibY - 2.85, 0), 0.032, 0x4f5a66, 8);
  tBatch.pipe(new T.Vector3(0.11, jibY - 0.14, 0), new T.Vector3(0.11, jibY - 2.85, 0), 0.032, 0x4f5a66, 8);
  tSig.cyl(0.22, 0.22, 0.38, 14, 0, jibY - 3.22, 0, 0xffef00);
  tBatch.cyl(0.08, 0.08, 0.32, 10, 0, jibY - 3.52, 0, 0x49535e);
  const tMesh = new T.Mesh(tBatch.build(), solidMat);
  const tsMesh = new T.Mesh(tSig.build(), signalMat);
  tMesh.castShadow = true;
  trolley.add(tMesh, tsMesh);
  trolley.position.x = jibLen * 0.56;
  root.add(trolley);

  return { group: root, trolley, jibLen };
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
