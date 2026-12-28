import * as T from 'three';
import { m4, makeRoundRectPath, addExtruded } from './结构构件库.mjs';
import { PALETTE } from './制图材质与地形.mjs';

// 每棵树由分叉树干和错层的植绒团簇组成。所有静态构件并入建筑批次，和建筑共用灯光、投影与倒影。
const leaves = [0x637f62, 0x78916a, 0x819b77, 0x597863, 0x93a679, 0x68866c];
function nursery(batch, seed) {
  const rand = () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296);
  const tuft = new T.IcosahedronGeometry(1, 0);
  const normals = tuft.attributes.normal;
  const branch = new T.Vector3();
  const vertex = new T.Vector3();
  for (let i = 0; i < normals.count; i++) {
    vertex.fromBufferAttribute(tuft.attributes.position, i);
    branch.fromBufferAttribute(normals, i).lerp(vertex, 0.66).normalize();
    normals.setXYZ(i, branch.x, branch.y, branch.z);
  }
  const trunk = new T.CylinderGeometry(0.62, 1, 1, 6);
  const tint = new T.Color();
  // 同一枝上的受光面略偏黄绿，内膛冷暗，细小枝叶不依赖透明贴图。
  function clump(x, y, z, r, h, color, light) {
    tint.setHex(color).multiplyScalar(light);
    batch.add(tuft, m4(x, y, z, rand(), rand() * 6, rand() * 0.48, r, h, r * (0.8 + rand() * 0.38)),
      tint, { keepSource: true, topBoost: 0.16, bottomAO: 0.26 });
  }

  function tree(x, z, y, h, slim = false) {
    const color = leaves[Math.floor(rand() * leaves.length)];
    const w = h * (slim ? 0.13 : 0.24 + 0.055 * rand());
    const r = h * 0.024;
    batch.add(trunk, m4(x, y + h * 0.27, z, 0, 0, 0, r, h * 0.64, r), 0x655d50, { keepSource: true });
    const start = rand() * 6.28;
    for (let i = 0; i < 3; i++) {
      const a = start + i * 2.094;
      batch.pipe(new T.Vector3(x, y + h * 0.27, z),
        new T.Vector3(x + Math.cos(a) * w * 0.63, y + h * 0.52, z + Math.sin(a) * w * 0.63), r * 0.5, 0x706554);
    }
    clump(x, y + h * 0.64, z, w * 0.82, h * 0.31, color, 0.79);
    for (let i = 0; i < 13; i++) {
      const a = start + i * 2.4;
      const k = i / 12;
      const d = w * (0.48 + 0.34 * rand()) * (1 - k ** 3);
      const sy = slim ? 0.39 + 0.49 * k : 0.51 + 0.34 * k;
      clump(x + d * Math.cos(a), y + h * (sy + rand() * 0.042), z + d * Math.sin(a),
        w * (0.42 + 0.22 * rand()), h * (0.12 + rand() * 0.084), color, 0.64 + 0.5 * k + rand() * 0.24);
    }
  }
  function hedge(x, z, y, length, radius, angle = 0) {
    const n = Math.ceil(length / (radius * 0.58));
    for (let i = 0; i <= n; i++) {
      const d = (i / n - 0.5) * length;
      const s = radius * (0.65 + rand() * 0.48);
      clump(x + d * Math.cos(angle), y + s * 0.38, z + d * Math.sin(angle) + (rand() - 0.5) * radius,
        s, s * 0.86, leaves[i % 3 + 1], 0.78 + rand() * 0.25);
    }
  }
  function bed(x, z, y, w, d, turn = 0) {
    for (const edge of [true, false]) {
      const trim = edge ? 0 : 0.18;
      const path = makeRoundRectPath(w - trim, d - trim, Math.min(0.48, (Math.min(w, d) - trim) * 0.46), 0, 0, true);
      addExtruded(batch, path, edge ? 0.14 : 0.18, m4(x, y - 0.025, z, -Math.PI / 2, -turn),
        edge ? PALETTE.concreteMid : 0xa3b48a, { centerZ: false, bevel: false, curveSegments: 3 });
    }
  }
  function grove(x, z, ground, n, stride, h) {
    for (let i = 0; i < n; i++) {
      const px = x + (i + (rand() - 0.5) * 0.46) * stride, pz = z + (rand() - 0.5) * 2.86;
      const py = ground(px, pz);
      tree(px, pz, py - 0.07, (0.56 + rand() * 0.62) * h, i % 4 === 1);
      if (i % 3 !== 1) hedge(px, pz + 0.35, ground(px, pz + 0.35), 0.64 + rand() * 1.25, 0.31 + rand() * 0.18, 0.3);
    }
  }
  return { tree, hedge, bed, grove };
}

export function plantAirbase(batch, ground) {
  const { tree, hedge, bed, grove } = nursery(batch, 3157);
  grove(-8.25, -11.5, ground, 6, 1.54, 3.2);
  grove(1.7, -13.8, ground, 6, 1.68, 3.7);
  grove(18.5, -14.5, ground, 8, 1.47, 3.4);
  grove(27.8, -4.6, ground, 3, 1.35, 2.7);
  // 塔台旁留下步道，低矮树篱在跑道边线内侧收头。
  bed(-4.89, 1.65, 0, 4.32, 2.7);
  tree(-6.54, 1.3, 0.13, 2.55);
  tree(-5.42, 1.65, 0.13, 2.05, true);
  tree(-4.45, 1.05, 0.13, 1.48);
  hedge(-4.6, 2.46, 0.16, 2.88, 0.4);
  hedge(-6.87, -1.42, ground(-6.87, -1.42), 2.08, 0.44, 0.1);
  bed(-1.17, 3.24, 0, 2.55, 0.95);
  hedge(-1.19, 3.25, 0.16, 1.8, 0.45);
  // 前坡草皮依照同一高程函数裁剪，避开进近灯和跑道护坡。
  for (const [x, length] of [[-5.8, 9.8], [4.4, 13.5], [18.3, 9.5]]) {
    const lawn = new T.PlaneGeometry(length, 1.75, 12, 5);
    lawn.rotateX(-Math.PI / 2).translate(x + length / 2, 0, 12.03);
    const p = lawn.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, ground(p.getX(i), p.getZ(i)) + 0.04);
    lawn.computeVertexNormals();
    batch.add(lawn, null, 0xa6b88d);
  }
}

export function plantLakeside(batch, ground, y) {
  const { tree, hedge, bed, grove } = nursery(batch, 911);
  // 左岸的树池逐级退台，给楼前弧形踏步和中央柱廊留白。
  bed(-8.92, -9.6, y, 3.62, 7.16);
  bed(-5.63, -5.55, y, 2.64, 6.45);
  for (const [x, z, h] of [[-9.9,-11.6,3.5],[-8.1,-10.9,4.25],[-9.2,-8.8,2.9],[-8.1,-7.4,2.35],
    [-6.15,-7.6,3.1],[-5.12,-5.7,2.45],[-5.95,-3.45,1.97]]) tree(x, z, y + 0.13, h);
  hedge(-10.25, -9.4, y + 0.16, 5.82, 0.42, Math.PI / 2);
  hedge(-6.5, -5.15, y + 0.16, 4.28, 0.36, Math.PI / 2);
  hedge(-4.58, -1.41, y, 2.42, 0.37, 0.56);
  bed(6.4, -3.3, y, 3.42, 4.25, 0.22);
  tree(5.88, -4.45, y + 0.13, 2.92);
  tree(7.26, -3.45, y + 0.13, 2.5, true);
  tree(5.54, -2.54, y + 0.13, 1.88);
  hedge(6.1, -1.89, y + 0.16, 2.38, 0.42, 0.22);
  // 穹顶的弧形绿篱沿半径布置，正门前断开。
  for (const a of [1.0, 2.18, 2.54, 2.9]) {
    hedge(16.55 + 4.65 * Math.cos(a), -0.34 + 4.65 * Math.sin(a), y, 1.55, 0.33, a + Math.PI / 2);
  }
  for (const [x, h] of [[9.52, 1.74], [10.52, 2.45], [11.53, 2.07]]) {
    tree(x, 1.88 - (x - 9.65) * 0.84, y, h, true);
  }
  grove(13.7, -8.2, () => y, 5, 1.55, 3.15);
  grove(22.6, 2.4, ground, 6, 1.64, 3.6);
  grove(-25.8, 3.65, ground, 3, 1.56, 2.55);
  grove(-4.2, -15.96, ground, 8, 1.57, 3.48);
}

