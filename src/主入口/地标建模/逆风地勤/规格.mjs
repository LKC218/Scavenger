// 本地单位取五指版正视图的像素。建模用右、下、前，上传时翻转 Y 与绕序转到 Three.js 右手系。
export const SPEC = Object.freeze({
  originY: 250,
  reference: { frontX: 286, sideX: 738, top: 47, jaw: 383 },
  eyes: [
    { x: -30, y: 253, z: 111, r: 45 },
    { x: 70, y: 265, z: 102, r: 33 },
  ],
  // 从右手腕向上是掌、指。五指以张开的掌心为基准，胸像与手掌检视用同一份几何。
  palm: [-237, 340, 200],
  fingers: [
    [-48,-22,-91,-91,14], [-22,-33,-42,-133,16],
    [9,-35,14,-151,17], [39,-31,68,-126,16], [37,19,96,-31,18],
  ],
  headPivot: [0, 276, 0],
  smileTilt: -0.32,
  // 构图均用正交投影，避免近手被广角镜头额外放大。
  views: {
    smile: { yaw: 0, pitch: 0, span: 506, x: -64, y: 254 },
    front: { yaw: 0, pitch: 0, span: 600, x: -64, y: 288 },
    side: { yaw: Math.PI / 2, pitch: 0, span: 600, x: 36, y: 288 },
    back: { yaw: Math.PI, pitch: 0, span: 600, x: 64, y: 288 },
    hand: { yaw: 0, pitch: 0, span: 360, x: 4, y: -32 },
  },
});

export const SURFACE = Object.freeze({
  resin: 0, skin: 1, eye: 2, shell: 3, foam: 4, textile: 5, metal: 6,
  enamel: 7, hair: 8, cheek: 9, finger: 10, nail: 11, leather: 12,
  lid: 13, lash: 14, nose: 15, tongue: 16, forearm: 17, vest: 18, lower: 19,
});

// 顺序同时供形态目标打包和动画采样使用。笑脸为基准形态，其他五种只存差量。
export const SHAPES = Object.freeze(['sleep', 'notice', 'pout', 'press', 'slip']);
