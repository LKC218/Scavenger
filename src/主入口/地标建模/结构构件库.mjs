import * as T from 'three';

const _vA = new T.Vector3();
const _vB = new T.Vector3();
const _vC = new T.Vector3();
const _up = new T.Vector3(0, 1, 0);
const _quat = new T.Quaternion();
const _nMat = new T.Matrix3();
const _col = new T.Color();

/** 快捷构造世界变换矩阵（先缩放，再 YXZ 欧拉旋转，最后平移）。 */
export function m4(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const q = new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz, 'YXZ'));
  return new T.Matrix4().compose(new T.Vector3(x, y, z), q, new T.Vector3(sx, sy, sz));
}

/** 构造将局部 +Y 轴对齐到两点 (a -> b) 方向的变换矩阵（长度映射到 sy）。 */
export function beamMatrix(a, b, sx = 1, sz = sx) {
  const dir = _vB.copy(b).sub(a);
  const len = dir.length();
  if (len < 1e-5) return null;
  const mid = _vA.copy(a).add(b).multiplyScalar(0.5);
  dir.divideScalar(len);
  if (Math.abs(dir.y) > 0.9995) {
    _quat.setFromAxisAngle(_vC.set(1, 0, 0), dir.y > 0 ? 0 : Math.PI);
  } else {
    _quat.setFromUnitVectors(_up, dir);
  }
  return new T.Matrix4().compose(mid.clone(), _quat.clone(), new T.Vector3(sx, len, sz));
}

/**
 * 按折角阈值（Crease Angle）焊接并平滑非索引几何体法线：
 * - 相邻面法线夹角 < creaseRad 时自动加权平滑，呈现 CNC 精雕连续曲面光泽；
 * - 夹角 >= creaseRad 时保留刀锋般锐利的建筑棱线，彻底告别多面体折面拼接感。
 */
export function computeCreasedNormals(nonIndexedGeom, creaseRad = 0.78) {
  const pos = nonIndexedGeom.attributes.position;
  const count = pos.count;
  const faceNormals = new Float32Array(count * 3);
  const p0 = new T.Vector3();
  const p1 = new T.Vector3();
  const p2 = new T.Vector3();
  const e1 = new T.Vector3();
  const e2 = new T.Vector3();
  const fn = new T.Vector3();

  for (let i = 0; i < count; i += 3) {
    p0.fromBufferAttribute(pos, i);
    p1.fromBufferAttribute(pos, i + 1);
    p2.fromBufferAttribute(pos, i + 2);
    e1.subVectors(p1, p0);
    e2.subVectors(p2, p0);
    fn.crossVectors(e1, e2);
    const len = fn.length();
    if (len > 1e-10) fn.divideScalar(len);
    for (let k = 0; k < 3; k++) {
      const idx = (i + k) * 3;
      faceNormals[idx] = fn.x;
      faceNormals[idx + 1] = fn.y;
      faceNormals[idx + 2] = fn.z;
    }
  }

  const buckets = new Map();
  for (let i = 0; i < count; i++) {
    const kx = Math.round(pos.getX(i) * 2000);
    const ky = Math.round(pos.getY(i) * 2000);
    const kz = Math.round(pos.getZ(i) * 2000);
    const key = `${kx},${ky},${kz}`;
    let arr = buckets.get(key);
    if (!arr) {
      arr = [];
      buckets.set(key, arr);
    }
    arr.push(i);
  }

  const cosThresh = Math.cos(creaseRad);
  const out = new Float32Array(count * 3);
  for (const arr of buckets.values()) {
    const len = arr.length;
    for (let a = 0; a < len; a++) {
      const ia = arr[a] * 3;
      const nax = faceNormals[ia];
      const nay = faceNormals[ia + 1];
      const naz = faceNormals[ia + 2];
      let sx = nax;
      let sy = nay;
      let sz = naz;
      for (let b = 0; b < len; b++) {
        if (a === b) continue;
        const ib = arr[b] * 3;
        const dot = nax * faceNormals[ib] + nay * faceNormals[ib + 1] + naz * faceNormals[ib + 2];
        if (dot >= cosThresh) {
          sx += faceNormals[ib];
          sy += faceNormals[ib + 1];
          sz += faceNormals[ib + 2];
        }
      }
      const inv = 1 / Math.max(1e-8, Math.hypot(sx, sy, sz));
      out[ia] = sx * inv;
      out[ia + 1] = sy * inv;
      out[ia + 2] = sz * inv;
    }
  }
  nonIndexedGeom.setAttribute('normal', new T.BufferAttribute(out, 3));
  return nonIndexedGeom;
}

/**
 * 顶点色几何体合批器（V011-C 平滑曲面法线增强版）：
 * 完整保留高分段曲面与外部量化 GLB 模型的平滑顶点法线，支持 creaseAngle 自动折角平滑。
 */
export class GeometryBatcher {
  constructor() {
    this.chunks = [];
    this.totalVerts = 0;
  }

  add(geom, matrix = null, colorHex = 0xe9edf1, opts = {}) {
    if (!geom || !geom.attributes.position) return this;
    if (!geom.attributes.normal && geom.index) geom.computeVertexNormals();
    const g = geom.index ? geom.toNonIndexed() : geom.clone();
    if (opts.creaseAngle !== undefined) {
      computeCreasedNormals(g, opts.creaseAngle);
    } else if (!g.attributes.normal) {
      g.computeVertexNormals();
    }

    const posAttr = g.attributes.position;
    const nrmAttr = g.attributes.normal;
    const count = posAttr.count;
    const pos = new Float32Array(count * 3);
    const nrm = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);

    if (matrix) _nMat.getNormalMatrix(matrix);
    _col.set(colorHex);
    const topBoost = opts.topBoost ?? 0.04;
    const bottomAO = opts.bottomAO ?? 0.05;

    for (let i = 0; i < count; i++) {
      _vA.fromBufferAttribute(posAttr, i);
      _vB.fromBufferAttribute(nrmAttr, i);
      if (matrix) {
        _vA.applyMatrix4(matrix);
        _vB.applyMatrix3(_nMat).normalize();
      }
      const k = i * 3;
      pos[k] = _vA.x;
      pos[k + 1] = _vA.y;
      pos[k + 2] = _vA.z;
      nrm[k] = _vB.x;
      nrm[k + 1] = _vB.y;
      nrm[k + 2] = _vB.z;

      const ny = _vB.y;
      const shade = 1 + Math.max(0, ny) * topBoost - Math.max(0, -ny) * bottomAO;
      col[k] = Math.min(1, _col.r * shade);
      col[k + 1] = Math.min(1, _col.g * shade);
      col[k + 2] = Math.min(1, _col.b * shade);
    }

    this.chunks.push({ pos, nrm, col, count });
    this.totalVerts += count;
    g.dispose();
    if (!opts.keepSource) geom.dispose();
    return this;
  }

  box(w, h, d, x = 0, y = 0, z = 0, colorHex = 0xe9edf1, ry = 0, rx = 0, rz = 0) {
    if (w <= 0 || h <= 0 || d <= 0) return this;
    return this.add(new T.BoxGeometry(w, h, d), m4(x, y, z, rx, ry, rz), colorHex);
  }

  cyl(rTop, rBot, h, segs = 28, x = 0, y = 0, z = 0, colorHex = 0xe9edf1, ry = 0, rx = 0, rz = 0) {
    if (h <= 0) return this;
    return this.add(new T.CylinderGeometry(rTop, rBot, h, Math.max(12, segs)), m4(x, y + h * 0.5, z, rx, ry, rz), colorHex);
  }

  strut(a, b, thickness = 0.1, colorHex = 0x8f9ba8, depth = thickness) {
    const mat = beamMatrix(a, b, thickness, depth);
    if (!mat) return this;
    return this.add(new T.BoxGeometry(1, 1, 1), mat, colorHex);
  }

  pipe(a, b, radius = 0.085, colorHex = 0x8f9ba8, segs = 14) {
    const mat = beamMatrix(a, b, radius, radius);
    if (!mat) return this;
    // 540p 下细索与扶手通常只占一两个像素，保留端面供剖切和侧视。
    const sides = radius <= 0.06 ? 6 : Math.max(8, segs);
    return this.add(new T.CylinderGeometry(1, 1, 1, sides), mat, colorHex);
  }

  build() {
    const out = new T.BufferGeometry();
    const n = this.totalVerts;
    const pos = new Float32Array(n * 3);
    const nrm = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    let offset = 0;
    for (const c of this.chunks) {
      pos.set(c.pos, offset * 3);
      nrm.set(c.nrm, offset * 3);
      col.set(c.col, offset * 3);
      offset += c.count;
    }
    out.setAttribute('position', new T.BufferAttribute(pos, 3));
    out.setAttribute('normal', new T.BufferAttribute(nrm, 3));
    out.setAttribute('color', new T.BufferAttribute(col, 3));
    out.computeBoundingSphere();
    out.computeBoundingBox();
    this.chunks.length = 0;
    this.totalVerts = 0;
    return out;
  }
}

/* ====== CAD 一体成型二维闭合截面与曲面拉伸原语 ====== */

/** 生成圆角矩形 Shape 或挖洞 Path（中心 cx, cy，宽 w，高 h，圆角 r）。 */
export function makeRoundRectPath(w, h, r = 0.18, cx = 0, cy = 0, asShape = false) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const cr = Math.max(0.001, Math.min(r, hw * 0.48, hh * 0.48));
  const p = asShape ? new T.Shape() : new T.Path();
  p.moveTo(cx - hw + cr, cy - hh);
  p.lineTo(cx + hw - cr, cy - hh);
  p.quadraticCurveTo(cx + hw, cy - hh, cx + hw, cy - hh + cr);
  p.lineTo(cx + hw, cy + hh - cr);
  p.quadraticCurveTo(cx + hw, cy + hh, cx + hw - cr, cy + hh);
  p.lineTo(cx - hw + cr, cy + hh);
  p.quadraticCurveTo(cx - hw, cy + hh, cx - hw, cy + hh - cr);
  p.lineTo(cx - hw, cy - hh + cr);
  p.quadraticCurveTo(cx - hw, cy - hh, cx - hw + cr, cy - hh);
  return p;
}

/** 一体成型拉伸构件（高曲线细分 + 建筑精雕微倒角 + 折角阈值平滑法线）。 */
export function addExtruded(batch, shape, depth, matrix, colorHex, opts = {}) {
  const {
    curveSegments = 5,
    bevel = true,
    bevelSize = 0.032,
    bevelThickness = 0.032,
    bevelSegments = 1,
    centerZ = true,
    creaseAngle = 0.72,
  } = opts;
  const geom = new T.ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    curveSegments,
    bevelEnabled: bevel,
    bevelSize: bevel ? bevelSize : 0,
    bevelThickness: bevel ? bevelThickness : 0,
    bevelSegments: bevel ? bevelSegments : 1,
  });
  if (centerZ) geom.translate(0, 0, -depth * 0.5);
  batch.add(geom, matrix, colorHex, { creaseAngle });
}

/** 生成一体成型抛物线双面拱壳截面（0 块拼接、0 瓦片折缝、带真实壳壁厚度）。 */
export function makeMonolithicArchShellShape(span, wallH, rise, shellThick = 0.36, wallThick = 0.62) {
  const hs = span * 0.5;
  const hi = hs - wallThick;
  const s = new T.Shape();
  if (wallH > 0.02) {
    s.moveTo(-hs, 0);
    s.lineTo(-hs, wallH);
    s.quadraticCurveTo(0, wallH + (rise + shellThick) * 2 - shellThick, hs, wallH);
    s.lineTo(hs, 0);
    s.lineTo(hi, 0);
    s.lineTo(hi, wallH - 0.05);
    s.quadraticCurveTo(0, wallH - 0.05 + rise * 2 - shellThick, -hi, wallH - 0.05);
    s.lineTo(-hi, 0);
  } else {
    s.moveTo(-hs, 0);
    s.quadraticCurveTo(0, (rise + shellThick) * 2, hs, 0);
    s.lineTo(hs - wallThick, 0);
    s.quadraticCurveTo(0, Math.max(0.2, rise * 2 - shellThick), -hs + wallThick, 0);
  }
  s.closePath();
  return s;
}

/** 生成一体真挖洞机库山墙截面（外抛物线山墙 + 真矩形大门洞口 + 可选拱顶半月玻璃洞口）。 */
export function makeArchGableWallShape(span, wallH, rise, doorW = 0, doorH = 0, lunette = false) {
  const hs = span * 0.5;
  const s = new T.Shape();
  s.moveTo(-hs, 0);
  if (wallH > 0.02) s.lineTo(-hs, wallH);
  s.quadraticCurveTo(0, wallH + rise * 2, hs, wallH);
  if (wallH > 0.02) s.lineTo(hs, 0);
  if (doorW > 0.1 && doorH > 0.1) {
    const dw = doorW * 0.5;
    s.lineTo(dw, 0);
    s.lineTo(dw, doorH);
    s.lineTo(-dw, doorH);
    s.lineTo(-dw, 0);
  }
  s.closePath();

  if (lunette && rise > 1.8) {
    const lw = span * 0.34;
    const ly0 = doorH + 0.48;
    const lRise = Math.max(0.6, wallH + rise - ly0 - 0.55);
    const hole = new T.Path();
    hole.moveTo(-lw, ly0);
    hole.quadraticCurveTo(0, ly0 + lRise * 1.85, lw, ly0);
    hole.closePath();
    s.holes.push(hole);
  }
  return s;
}

/** 斜接连续折线堤岸/挡墙一体成型器（沿 2D 折线精确角平分线斜接拉伸，零转角尖刺）。 */
export function addMiteredPolylineWall(batch, pts2D, width, height, yBase, colorHex, bevel = true) {
  if (!pts2D || pts2D.length < 2) return;
  const hw = width * 0.5;
  const leftPts = [];
  const rightPts = [];

  for (let i = 0; i < pts2D.length; i++) {
    const curr = new T.Vector2(pts2D[i][0], pts2D[i][1]);
    const nrm = new T.Vector2();
    if (i === 0) {
      const d = new T.Vector2(pts2D[1][0] - curr.x, pts2D[1][1] - curr.y).normalize();
      nrm.set(-d.y, d.x);
    } else if (i === pts2D.length - 1) {
      const d = new T.Vector2(curr.x - pts2D[i - 1][0], curr.y - pts2D[i - 1][1]).normalize();
      nrm.set(-d.y, d.x);
    } else {
      const d0 = new T.Vector2(curr.x - pts2D[i - 1][0], curr.y - pts2D[i - 1][1]).normalize();
      const d1 = new T.Vector2(pts2D[i + 1][0] - curr.x, pts2D[i + 1][1] - curr.y).normalize();
      const n0 = new T.Vector2(-d0.y, d0.x);
      const n1 = new T.Vector2(-d1.y, d1.x);
      const miter = n0.clone().add(n1);
      if (miter.lengthSq() < 1e-5) {
        nrm.copy(n0);
      } else {
        miter.normalize();
        const scale = 1 / Math.max(0.45, miter.dot(n0));
        nrm.copy(miter).multiplyScalar(scale);
      }
    }
    leftPts.push(new T.Vector2(curr.x + nrm.x * hw, -curr.y - nrm.y * hw));
    rightPts.push(new T.Vector2(curr.x - nrm.x * hw, -curr.y + nrm.y * hw));
  }

  const shape = new T.Shape();
  shape.moveTo(leftPts[0].x, leftPts[0].y);
  for (let i = 1; i < leftPts.length; i++) shape.lineTo(leftPts[i].x, leftPts[i].y);
  for (let i = rightPts.length - 1; i >= 0; i--) shape.lineTo(rightPts[i].x, rightPts[i].y);
  shape.closePath();

  const geom = new T.ExtrudeGeometry(shape, {
    depth: height,
    steps: 1,
    bevelEnabled: bevel,
    bevelSize: bevel ? 0.03 : 0,
    bevelThickness: bevel ? 0.03 : 0,
    bevelSegments: 2,
  });
  geom.rotateX(-Math.PI * 0.5);
  geom.translate(0, yBase, 0);
  batch.add(geom, null, colorHex, { creaseAngle: 0.55 });
}

/** 连续球面经线弧形放样肋拱（用于湖岸穹顶 16 肋，共顶点平滑过渡，内缘微嵌壳体零脱节）。 */
export function addSphericalMeridianRib(batch, center, domeR, yScale, phi, ribW, ribH, segs, colorHex) {
  const positions = [];
  const indices = [];
  const hw = ribW * 0.5;
  const rIn = domeR - 0.04;
  const rOut = domeR + ribH;
  const tx = -Math.sin(phi) * hw;
  const tz = Math.cos(phi) * hw;
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);

  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 0.475;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const ix = center.x + cp * ca * rIn;
    const iy = center.y + sa * rIn * yScale;
    const iz = center.z + sp * ca * rIn;
    const ox = center.x + cp * ca * rOut;
    const oy = center.y + sa * rOut * yScale;
    const oz = center.z + sp * ca * rOut;
    positions.push(
      ix - tx, iy, iz - tz,
      ix + tx, iy, iz + tz,
      ox + tx * 0.86, oy, oz + tz * 0.86,
      ox - tx * 0.86, oy, oz - tz * 0.86,
    );
    if (i < segs) {
      const b = i * 4;
      const n = (i + 1) * 4;
      indices.push(b + 3, b + 2, n + 2, b + 3, n + 2, n + 3);
      indices.push(b + 1, n + 1, n + 2, b + 1, n + 2, b + 2);
      indices.push(b + 0, b + 3, n + 3, b + 0, n + 3, n + 0);
    }
  }
  const geom = new T.BufferGeometry();
  geom.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  batch.add(geom, null, colorHex, { creaseAngle: 0.72 });
}

/** 高分段平滑车削回转体（默认 36 段圆周，表面丝滑连续）。 */
export function addLathePart(batch, points, segs = 36, matrix = null, colorHex = 0xe9edf1, opts = {}) {
  const vecs = points.map(([r, y]) => new T.Vector2(Math.max(0.001, r), y));
  const geom = new T.LatheGeometry(vecs, Math.max(16, segs));
  batch.add(geom, matrix, colorHex, opts);
}

/** 一体圆角带压顶檐口的现代工业附属体块（单件圆角截面拉伸 + 凹进屋面，零方块拼缝）。 */
export function addArchitecturalBlock(batch, opts) {
  const {
    x = 0, y = 0, z = 0, w, h, d, ry = 0,
    wallColor = 0xeceff2, trimColor = 0xd2d8df,
    cornerR = 0.18, plinthH = 0.28, parapetH = 0.22,
  } = opts;
  const rotM = sz => m4(x, y + sz, z, -Math.PI * 0.5, ry, 0);
  if (plinthH > 0) {
    addExtruded(batch, makeRoundRectPath(w + 0.2, d + 0.2, cornerR + 0.05, 0, 0, true), plinthH, rotM(0), trimColor, { centerZ: false, bevelSize: 0.025 });
  }
  const bodyH = Math.max(0.2, h - plinthH - parapetH);
  addExtruded(batch, makeRoundRectPath(w, d, cornerR, 0, 0, true), bodyH, rotM(plinthH), wallColor, { centerZ: false, bevel: false });
  if (parapetH > 0) {
    const ring = makeRoundRectPath(w + 0.18, d + 0.18, cornerR + 0.04, 0, 0, true);
    if (w > 1.4 && d > 1.4) {
      ring.holes.push(makeRoundRectPath(w - 0.36, d - 0.36, Math.max(0.05, cornerR - 0.06)));
      addExtruded(batch, makeRoundRectPath(w - 0.32, d - 0.32, cornerR, 0, 0, true), parapetH * 0.55, rotM(h - parapetH), trimColor, { centerZ: false, bevel: false });
    }
    addExtruded(batch, ring, parapetH, rotM(h - parapetH), trimColor, { centerZ: false, bevelSize: 0.025 });
  }
}

/** 空间四弦圆管钢桁架（圆管腹杆节点精确收进弦杆中心，杜绝角点外刺穿模）。 */
export function addSpaceTruss(batch, start, end, opts = {}) {
  const {
    width = 1.2, height = 1.1, bays = 6,
    chord = 0.115, web = 0.082, color = 0x8c97a4, webColor = 0x768290,
    deck = false, deckColor = 0xd7dde3,
  } = opts;
  const dir = end.clone().sub(start);
  const len = dir.length();
  if (len < 0.1) return;
  const fwd = dir.clone().divideScalar(len);
  const refUp = Math.abs(fwd.y) > 0.92 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0);
  const right = new T.Vector3().crossVectors(fwd, refUp).normalize();
  const up = new T.Vector3().crossVectors(right, fwd).normalize();

  const hw = width * 0.5;
  const hh = height * 0.5;
  const corner = (t, sx, sy) =>
    start.clone().addScaledVector(fwd, t * len).addScaledVector(right, sx * hw).addScaledVector(up, sy * hh);

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      batch.pipe(corner(0, sx, sy), corner(1, sx, sy), chord * 0.58, color, 10);
    }
  }
  for (let i = 0; i <= bays; i++) {
    const t = i / bays;
    const bl = corner(t, -1, -1);
    const br = corner(t, 1, -1);
    const tl = corner(t, -1, 1);
    const tr = corner(t, 1, 1);
    batch.pipe(bl, br, web * 0.52, webColor, 8);
    batch.pipe(tl, tr, web * 0.52, webColor, 8);
    batch.pipe(bl, tl, web * 0.52, webColor, 8);
    batch.pipe(br, tr, web * 0.52, webColor, 8);
    if (i < bays) {
      const t2 = (i + 1) / bays;
      const flip = i % 2 === 0;
      for (const sx of [-1, 1]) {
        batch.pipe(corner(flip ? t : t2, sx, -1), corner(flip ? t2 : t, sx, 1), web * 0.48, webColor, 8);
      }
      batch.pipe(corner(t, -1, 1), corner(t2, 1, 1), web * 0.45, webColor, 8);
    }
  }
  if (deck) {
    const deckMid = start.clone().add(end).multiplyScalar(0.5).addScaledVector(up, -hh + 0.08);
    const basis = new T.Matrix4().makeBasis(right, up, fwd.clone().negate());
    const m = new T.Matrix4().makeTranslation(deckMid.x, deckMid.y, deckMid.z).multiply(basis);
    batch.add(new T.BoxGeometry(width + 0.22, 0.15, len), m, deckColor);
  }
}

/** 内部抛物线圆管钢拱桁架（圆管弦杆+腹杆，交汇自然圆滑不露尖角）。 */
export function addParabolicArchTruss(batch, matrix, opts = {}) {
  const {
    span = 11.2, rise = 4.4, depth = 0.48, segments = 14,
    chord = 0.075, web = 0.052, color = 0x7e8a97, webColor = 0x677380,
  } = opts;
  const pt = (u, rOff) => {
    const x = (u - 0.5) * span;
    const norm = (u - 0.5) * 2;
    const y = rise * (1 - norm * norm);
    const dydx = (-4 * rise * norm) / span;
    const inv = 1 / Math.hypot(1, dydx);
    return new T.Vector3(x - dydx * inv * rOff, y + inv * rOff, 0).applyMatrix4(matrix);
  };
  for (let i = 0; i < segments; i++) {
    const u0 = i / segments;
    const u1 = (i + 1) / segments;
    const i0 = pt(u0, 0);
    const i1 = pt(u1, 0);
    const o0 = pt(u0, depth);
    const o1 = pt(u1, depth);
    batch.pipe(i0, i1, chord, color, 10);
    batch.pipe(o0, o1, chord * 1.05, color, 10);
    batch.pipe(i0, o0, web, webColor, 8);
    batch.pipe(i % 2 === 0 ? i0 : o0, i % 2 === 0 ? o1 : i1, web, webColor, 8);
    if (i === segments - 1) batch.pipe(i1, o1, web, webColor, 8);
  }
}

/** 圆管工业平台钢护栏（圆管扶手与立柱，顺滑无方棱锯齿）。 */
export function addRailing(batch, a, b, opts = {}) {
  const { height = 0.50, postGap = 1.25, radius = 0.042, color = 0x778390 } = opts;
  const dist = a.distanceTo(b);
  if (dist < 0.15) return;
  const steps = Math.max(1, Math.round(dist / postGap));
  const upH = new T.Vector3(0, height, 0);
  const midH = new T.Vector3(0, height * 0.52, 0);
  batch.pipe(a.clone().add(upH), b.clone().add(upH), radius, color, 8);
  batch.pipe(a.clone().add(midH), b.clone().add(midH), radius * 0.85, color, 8);
  for (let i = 0; i <= steps; i++) {
    const p = a.clone().lerp(b, i / steps);
    batch.pipe(p, p.clone().add(upH), radius * 0.9, color, 8);
  }
}

/** 外部工业钢梯。 */
export function addStairFlight(batch, basePos, rise, run, width = 0.55, ry = 0, color = 0x788492) {
  const m = m4(basePos.x, basePos.y, basePos.z, 0, ry, 0);
  const tr = (lx, ly, lz) => new T.Vector3(lx, ly, lz).applyMatrix4(m);
  const hw = width * 0.5;
  batch.pipe(tr(-hw, 0, 0), tr(-hw, rise, run), 0.048, color, 8);
  batch.pipe(tr(hw, 0, 0), tr(hw, rise, run), 0.048, color, 8);
  const steps = Math.max(4, Math.round(rise / 0.34));
  for (let i = 1; i <= steps; i++) {
    const t = i / (steps + 0.5);
    batch.add(new T.BoxGeometry(width, 0.055, run / steps + 0.05), m.clone().multiply(m4(0, rise * t, run * t)), 0x9aa6b2);
  }
}

/** 内外弧和两个半圆端盖共用中心线，门厅和裙楼从任一方向都能看到连续玻璃。 */
export function addCurvedWing(solid, glass, { x, z, y, inner, outer, from, to, height, bays, floors }) {
  const center = (inner + outer) / 2;
  const width = (outer - inner) / 2;
  const band = (batch, overhang, base, h, color) => {
    const section = new T.Shape();
    const r = width + overhang;
    section.absarc(0, 0, center + r, -from, -to, true);
    section.absarc(center * Math.cos(to), -center * Math.sin(to), r, -to, -to - Math.PI, true);
    section.absarc(0, 0, center - r, -to, -from, false);
    section.absarc(center * Math.cos(from), -center * Math.sin(from), r, Math.PI - from, -from, true);
    section.closePath();
    addExtruded(batch, section, h, m4(x, y + base, z, -Math.PI / 2), color,
      { centerZ: false, bevel: false, curveSegments: 15 });
  };
  band(solid, 0.12, -0.15, 0.38, 0xcfd7e0);
  const pitch = (height - 0.23) / floors;
  for (let level = 0; level < floors; level++) {
    const base = 0.23 + level * pitch;
    const trim = level === floors - 1 ? 0.24 : 0.12;
    band(glass, 0, base, pitch - trim, 0x283d54);
    band(solid, trim, base + pitch - trim, trim, 0xf3f5f7);
  }
  function mullion(angle, normal) {
    const px = x + Math.cos(angle) * center + Math.cos(normal) * width;
    const pz = z + Math.sin(angle) * center + Math.sin(normal) * width;
    solid.box(0.12, height - 0.38, 0.07, px, y + height / 2 + 0.02, pz, 0x768392, -normal);
  }
  for (let i = 0; i <= bays; i++) {
    const angle = T.MathUtils.lerp(from, to, i / bays);
    mullion(angle, angle);
    mullion(angle, angle + Math.PI);
  }
  for (let k = 1; k < 6; k++) {
    mullion(from, from - Math.PI * k / 6);
    mullion(to, to + Math.PI * k / 6);
  }
}
