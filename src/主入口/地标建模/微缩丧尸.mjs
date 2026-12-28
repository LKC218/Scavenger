import * as T from 'three';

// 沙盘专用的人偶约一米制图单位高。局部 +Z 朝前，骨链只负责关节矩阵，整站只提交一批实例。
const ink = 0x25323b;
const skin = 0x94ac85;
const boots = 0x302e30;
const uniforms = {
  crew: [0xe77528, 0x354655, 0xffcf36],
  civil: [0x627c89, 0x333e48, null],
  works: [0xd69730, 0x374755, 0xe9edf0],
  guard: [0x637456, 0x3a4940, null],
};
const { clamp, smoothstep } = T.MathUtils;
const { sin, cos } = Math;

function joint(parent, x, y, z) {
  const node = new T.Object3D();
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function makePuppet(parts, [name, uniform, size], index) {
  const [coat, pants, helmet] = uniforms[uniform];
  const root = new T.Object3D();
  root.scale.setScalar(size);
  const torso = joint(root, 0, 0, 0);
  const head = joint(torso, 0, 0.286, 0.055);
  const hips = [], knees = [], arms = [], elbows = [];
  const start = parts.length;
  function piece(parent, color, x, y, z, w, h, d) {
    const part = joint(parent, x, y, z);
    part.scale.set(w, h, d);
    parts.push({ part, color });
  }
  piece(root, pants, 0, 0, 0, 0.221, 0.144, 0.169);
  piece(torso, coat, 0, 0.162, 0, 0.265, 0.318, 0.19);
  piece(torso, ink, 0, 0.049, 0, 0.25, 0.042, 0.206);
  if (helmet) piece(torso, 0xfbf2bd, 0, 0.166, 0, 0.272, 0.045, 0.207);
  piece(head, skin, 0, 0.109, 0.024, 0.206, 0.216, 0.208);
  piece(head, 0x485548, 0, 0.054, 0.114, 0.107, 0.063, 0.054);
  piece(head, helmet || ink, 0, 0.197, 0.011, 0.229, 0.101, 0.226);
  if (helmet) piece(head, helmet, 0, 0.168, 0.059, 0.25, 0.036, 0.26);
  for (const side of [-1, 1]) {
    piece(head, ink, side * 0.049, 0.123, 0.129, 0.046, 0.043, 0.028);
    const hip = joint(root, side * 0.067, 0, 0);
    const knee = joint(hip, 0, -0.21, 0);
    hips.push(hip);
    knees.push(knee);
    piece(hip, pants, 0, -0.1, 0, 0.109, 0.24, 0.118);
    piece(knee, pants, 0, -0.089, 0, 0.087, 0.201, 0.098);
    piece(knee, boots, 0, -0.185, 0.035, 0.104, 0.094, 0.176);
    const arm = joint(torso, side * 0.151, 0.249, 0);
    const elbow = joint(arm, 0, -0.188, 0);
    arms.push(arm);
    elbows.push(elbow);
    piece(arm, coat, 0, -0.081, 0, 0.103, 0.22, 0.117);
    piece(elbow, uniform === 'guard' ? coat : skin, 0, -0.084, 0, 0.078, 0.18, 0.078);
    piece(elbow, skin, 0, -0.191, 0.02, 0.093, 0.105, 0.1);
  }
  const end = parts.length;
  const center = new T.Vector3();
  const temp = new T.Vector3();
  const offset = index * 1.76;
  // 以脚下地面或悬挂点裁定根节点高度。翻滚时取所有肢段包围盒的最低点，防止头手钻入地面。
  function pose(p, time, gaze, surprise, camera) {
    const {
      x, y, z, yaw, phase = time * 4 + offset, pace = 0, bend = 0, roll = 0,
      lean = 0.24, kick = 0, reach = 0, hook = false, swim = false, crouch = 0,
    } = p;
    const sway = sin(time * 2.4 + offset);
    root.position.set(x, y, z);
    root.rotation.set(bend, yaw, roll + 0.046 * sway + 0.15 * surprise, 'YXZ');
    torso.rotation.set(lean + 0.036 * sway + 0.49 * crouch - surprise * 0.57, 0.125 * pace * sin(phase), 0);
    const aim = Math.atan2(camera.x - x, camera.z - z) - yaw;
    head.rotation.set(0.06 - gaze * 0.67 - 0.28 * surprise,
      0.13 * sway + clamp(Math.atan2(sin(aim), cos(aim)), -1.37, 1.37) * gaze,
      -0.19 + 0.15 * sway + 0.48 * gaze);
    for (let i = 0; i < 2; i++) {
      const side = i * 2 - 1;
      const step = sin(phase) * side;
      const stride = pace * step;
      hips[i].rotation.set(-0.13 - 0.61 * stride - crouch * 0.78 + kick * step * 0.84, 0, side * (0.13 + kick * 0.27));
      knees[i].rotation.x = 0.22 + pace * Math.max(0, -side * cos(phase)) * 0.71 + crouch * 1.16 + kick * (0.65 - step * 0.55);
      const stretch = Math.min(i === 0 ? reach : reach * 0.42, swim ? 0.18 : 1.36);
      arms[i].rotation.set(
        (swim ? -1.92 : hook ? -0.68 : -1.13) + 0.35 * stride + 0.17 * sway + side * 0.27
          - 0.87 * stretch - 0.47 * gaze - 0.6 * surprise + kick * step * 0.49,
        0, side * (0.19 + surprise * 0.87 + kick * 0.56));
      elbows[i].rotation.set(-0.33 - 0.2 * side + 0.21 * sway - (swim ? 0.37 : 0), side * 0.34, 0);
    }
    root.updateMatrixWorld(true);
    if (hook) {
      // 工装后领固定在吊钩下端，四肢绕这个点摆动。
      temp.set(0, 0.288, -0.078).applyMatrix4(torso.matrixWorld);
      root.position.set(2 * x - temp.x, 2 * y - temp.y, 2 * z - temp.z);
    } else if (!swim) {
      let minY = Infinity;
      for (let i = start; i < end; i++) {
        const m = parts[i].part.matrixWorld.elements;
        minY = Math.min(minY, m[13] - (Math.abs(m[1]) + Math.abs(m[5]) + Math.abs(m[9])) * 0.5);
      }
      root.position.y += y - minY;
    }
    root.updateMatrixWorld(true);
    center.set(0, 0.12, 0).applyMatrix4(torso.matrixWorld);
  }
  return { name, center, pose, size };
}

export function createPuppets(group, profiles) {
  const parts = [];
  const actors = profiles.map((profile, i) => makePuppet(parts, profile, i));
  // 轻磨圆的方形截面在低分辨率下保留袖口、反光背心和安全帽的色块。
  const geom = new T.BoxGeometry(1, 1, 1, 2, 2, 2);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const bevel = Math.hypot(x, y, z) > 0.8 ? 0.82 : 1;
    pos.setXYZ(i, x * bevel, y * bevel, z * bevel);
  }
  geom.computeVertexNormals();
  const mesh = new T.InstancedMesh(geom, new T.MeshStandardMaterial({ roughness: 0.92 }), parts.length);
  mesh.name = '地标微缩人偶';
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const tint = new T.Color();
  parts.forEach(({ color }, i) => mesh.setColorAt(i, tint.setHex(color)));
  group.add(mesh);
  return {
    actors,
    flush() {
      for (let i = 0; i < parts.length; i++) mesh.setMatrixAt(i, parts[i].part.matrixWorld);
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

