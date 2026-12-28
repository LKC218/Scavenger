import * as T from 'three';
import { GeometryBatcher, addExtruded, m4, makeRoundRectPath } from './结构构件库.mjs';
import { PALETTE, createBeaconMaterial } from './制图材质与地形.mjs';

// 机场追车彩蛋的原创短轴距地勤皮卡。车头指向局部 +X，轮轴沿 Z，接地面为 Y=0。
const AXLE = 0.595;
const TRACK = 0.362;
const TIRE = 0.191;
const PAINT = PALETTE.signalYellow;
const TRIM = 0x202937;
const RUBBER = 0x171c24;
const ALLOY = 0xb9c5ca;
const LENS = 0xff920e;
const bevel = { curveSegments: 3, bevelSize: 0.009, bevelThickness: 0.009 };

// 车侧下沿直接切出两个轮拱，轮胎与翼子板之间保留一圈暗缝。
function chassis(body) {
  const side = new T.Shape();
  side.moveTo(-0.92, 0.205);
  for (const x of [-AXLE, AXLE]) {
    side.lineTo(x - 0.223, 0.205);
    side.absarc(x, 0.205, 0.223, Math.PI, 0, true);
  }
  side.lineTo(0.915, 0.205);
  side.lineTo(0.914, 0.423);
  side.lineTo(0.826, 0.473);
  side.lineTo(0.429, 0.502);
  side.lineTo(-0.31, 0.502);
  side.lineTo(-0.36, 0.45);
  side.lineTo(-0.92, 0.45);
  side.closePath();
  addExtruded(body, side, 0.774, m4(), PAINT, { ...bevel, curveSegments: 6 });
  body.box(1.69, 0.234, 0.548, 0, 0.255, 0, TRIM);
  for (const sign of [-1, 1]) {
    const anvil = makeRoundRectPath(0.154, 0.853, 0.042, 0, 0, true);
    addExtruded(body, anvil, 0.083, m4(sign * 0.884, 0.212, 0, -Math.PI / 2), TRIM, bevel);
    body.box(0.68, 0.057, 0.085, 0, 0.174, sign * 0.393, TRIM);
    body.box(0.58, 0.019, 0.077, 0, 0.207, sign * 0.402, ALLOY);
    // 轮眉包边，半圆截面在正侧视仍然能看出轮胎的独立轮廓。
    for (const x of [-AXLE, AXLE]) {
      const arch = new T.RingGeometry(0.217, 0.249, 12, 1, 0, Math.PI);
      body.add(arch, m4(x, 0.205, sign * 0.398), TRIM);
    }
    for (let j = 0; j < 7; j++) {
      body.box(0.092, 0.09, 0.009, (j - 3) * 0.093, j % 2 ? 0.282 : 0.372, sign * 0.4, TRIM);
    }
    body.box(0.1, 0.026, 0.026, -0.202, 0.457, sign * 0.4, TRIM);
    body.box(0.024, 0.274, 0.008, -0.32, 0.353, sign * 0.4, 0x947923);
  }
  // 前格栅、独立车灯、拖钩护板与后灯组。
  body.box(0.03, 0.139, 0.459, 0.923, 0.356, 0, TRIM);
  for (const y of [0.334, 0.382]) body.box(0.009, 0.012, 0.38, 0.94, y, 0, ALLOY);
  body.box(0.04, 0.068, 0.345, 0.955, 0.196, 0, PALETTE.steelMid);
  for (const s of [-1, 1]) {
    body.box(0.052, 0.112, 0.153, 0.907, 0.372, s * 0.295, TRIM);
    body.box(0.045, 0.078, 0.116, 0.919, 0.373, s * 0.293, 0xffffeb);
    body.box(0.055, 0.155, 0.1, -0.915, 0.355, s * 0.34, 0xc43624);
    body.box(0.061, 0.037, 0.1, -0.916, 0.315, s * 0.34, 0xffede1);
  }
}

function cab(body, glass, beacon) {
  // 一体斜风挡与后窗，立柱贴着玻璃侧边，避免把驾驶室包进不透明的黄壳里。
  const profile = new T.Shape();
  profile.moveTo(-0.312, 0.503);
  profile.lineTo(0.452, 0.503);
  profile.lineTo(0.244, 0.806);
  profile.lineTo(-0.266, 0.806);
  profile.closePath();
  addExtruded(glass, profile, 0.698, m4(), 0x263e55, bevel);
  for (const s of [-1, 1]) {
    const z = s * 0.36;
    body.strut(new T.Vector3(0.452, 0.496, z), new T.Vector3(0.244, 0.82, z), 0.044, PAINT);
    body.strut(new T.Vector3(-0.312, 0.49, z), new T.Vector3(-0.266, 0.82, z), 0.069, PAINT);
    body.box(0.043, 0.29, 0.024, -0.103, 0.65, z, TRIM);
    body.box(0.753, 0.029, 0.048, 0.065, 0.51, z, TRIM);
    body.box(0.042, 0.038, 0.13, 0.345, 0.558, s * 0.415, TRIM);
    body.box(0.063, 0.106, 0.079, 0.339, 0.599, s * 0.478, TRIM);
    body.box(0.011, 0.077, 0.056, 0.306, 0.599, s * 0.478, ALLOY);
  }
  const roof = makeRoundRectPath(0.623, 0.773, 0.085, 0, 0, true);
  addExtruded(body, roof, 0.055, m4(-0.008, 0.828, 0, -Math.PI / 2), PAINT, bevel);
  body.box(0.14, 0.039, 0.578, 0.02, 0.875, 0, TRIM);
  body.box(0.119, 0.073, 0.533, 0.02, 0.922, 0, LENS);
  for (const s of [-1, 1]) beacon.box(0.128, 0.084, 0.19, 0.02, 0.924, s * 0.174, 0xffffff);

  // 下沉工具斗和两侧防撞边，后方高对比格纹板在首页缩略尺寸下仍可辨认。
  body.box(0.488, 0.015, 0.644, -0.621, 0.468, 0, PALETTE.steelDark);
  for (const s of [-1, 1]) {
    body.box(0.56, 0.062, 0.065, -0.637, 0.49, s * 0.351, PAINT);
    body.box(0.105, 0.083, 0.557, -0.61 + s * 0.104, 0.506, 0, 0x72818a);
    body.box(0.04, 0.178, 0.04, -0.383, 0.545, s * 0.287, TRIM);
  }
  body.box(0.064, 0.191, 0.675, -0.394, 0.657, 0, TRIM);
  for (let i = 0; i < 7; i++) {
    body.box(0.012, 0.087, 0.089, -0.431, 0.657 + (i % 2 ? -0.044 : 0.044), (i - 3) * 0.093, PAINT);
  }
}

function createWheels() {
  const wheel = new GeometryBatcher();
  // 轮轴沿局部 Z。柱体默认沿 Y，直接用中心矩阵旋转，避免贴地时多出半个轴宽。
  function disc(r, depth, z, color) {
    wheel.add(new T.CylinderGeometry(r, r, depth, 16), m4(0, 0, z, Math.PI / 2), color);
  }
  disc(TIRE, 0.14, 0, RUBBER);
  disc(0.111, 0.016, 0.073, ALLOY);
  disc(0.078, 0.018, 0.082, TRIM);
  disc(0.037, 0.022, 0.094, PALETTE.steelLight);
  for (let i = 0; i < 3; i++) wheel.box(0.17, 0.022, 0.012, 0, 0, 0.093, ALLOY, 0, 0, i * Math.PI / 3);
  const mesh = new T.InstancedMesh(wheel.build(), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.81 }), 4);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  return mesh;
}

export function createFollowMeTruck(solidMat, glassMat) {
  const group = new T.Group();
  group.name = '机场引导车';
  const body = new GeometryBatcher(), glass = new GeometryBatcher(), beacon = new GeometryBatcher();
  chassis(body);
  cab(body, glass, beacon);
  const shell = new T.Mesh(body.build(), solidMat);
  const windows = new T.Mesh(glass.build(), glassMat);
  const amber = createBeaconMaterial(0xffb120);
  const lamp = new T.Mesh(beacon.build(), amber);
  const wheels = createWheels();
  shell.castShadow = shell.receiveShadow = true;
  group.add(shell, windows, lamp, wheels);

  const matrix = new T.Matrix4();
  function roll(distance, heading) {
    let i = 0;
    for (const side of [-1, 1]) {
      // 两侧轮沿弯道内外弧分别滚转，车轮外表面始终朝车身外侧。
      const angle = -(distance + side * TRACK * heading) / TIRE;
      matrix.makeRotationZ(angle);
      if (side < 0) matrix.multiply(flip);
      for (const x of [-AXLE, AXLE]) {
        matrix.setPosition(x, TIRE, side * TRACK);
        wheels.setMatrixAt(i++, matrix);
      }
    }
    wheels.instanceMatrix.needsUpdate = true;
  }
  const flip = new T.Matrix4().makeRotationY(Math.PI);
  roll(0, 0);
  return { group, shell, windows, amber, roll };
}

