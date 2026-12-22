import * as T from 'three';
import { SCVMapRangeClient } from '../程序化地图/平滑过渡与加载.mjs';

// 大厅三大原创程序化地标站点定义（对应 大厅展件引擎.mjs 中的 0 / 1 / 2 号展件，并精确映射到 Airbase 9×9km 真实坐标）。
export const LANDMARK_PRESETS = Object.freeze([
  {
    slug: 'airbase_hub',
    index: '01',
    label: '空军基地中枢',
    en: 'CENTRAL AIRBASE HUB',
    mapCoord: [-134, 100],
  },
  {
    slug: 'industrial_furnace',
    index: '02',
    label: '西南重工高炉',
    en: 'SW BLAST FURNACE COMPLEX',
    mapCoord: [-3800, 4450],
  },
  {
    slug: 'lakeside_skyline',
    index: '03',
    label: '东南湖岸天际',
    en: 'SE LAKESIDE SKYLINE',
    mapCoord: [3150, 2950],
  },
]);

let sharedSourcePromise = null;
let sharedManifestPromise = null;

export function getAirbaseSource() {
  if (!sharedSourcePromise) {
    sharedSourcePromise = (async () => {
      const source = new SCVMapRangeClient({ archiveBaseUrl: '/b4/', mode: 'archive' });
      await source.init();
      return source;
    })();
  }
  return sharedSourcePromise;
}

export function getBuildingManifest() {
  if (!sharedManifestPromise) {
    sharedManifestPromise = getAirbaseSource().then(src => src.fetchJSON('b3/模块化建筑与场景清单.json'));
  }
  return sharedManifestPromise;
}

// 读取正式地图归档的三个切片和建筑清单，用于全图总览与高程图纸。
async function sampleMap() {
  const source = await getAirbaseSource();
  const [elevation, buildings, manifest, tint] = await Promise.all([
    source.fetchBuffer('b1/heightfield/global-height-uint16.scvh', { cacheSlice: false }),
    source.fetchBuffer('b3/instances/buildings-spatial.scvb', { cacheSlice: false }),
    getBuildingManifest(),
    source.fetchBuffer('b1/splatmap/macro-tint.webp', { cacheSlice: false }),
  ]);
  const worker = new Worker(new URL('./机场地形采样.mjs', import.meta.url), { type: 'module' });
  try {
    const data = await new Promise((resolve, reject) => {
      worker.onerror = event => reject(new Error(event.message));
      worker.onmessage = ({ data: msg }) => (msg.error ? reject(new Error(msg.error)) : resolve(msg));
      worker.postMessage({ elevation, buildings, prototypes: manifest.building_prototypes }, [elevation, buildings]);
    });
    return { ...data, tint: await createImageBitmap(new Blob([tint])) };
  } finally {
    worker.terminate();
  }
}

function drawProfile(canvas, heights, n) {
  canvas.width = 700;
  canvas.height = 102;
  const ctx = canvas.getContext('2d');
  ctx.font = 'bold 16px monospace';
  ctx.fillText('A', 0, 98);
  ctx.fillText('A′', 670, 98);
  ctx.lineWidth = 1.35;
  for (const [i, color] of ['#5b6872', '#cc9178', '#7eabae', '#a0a9af'].entries()) {
    const row = Math.round(n * (0.26 + 0.1 * i));
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (let j = 0; j <= n; j++) ctx.lineTo(30 + (620 * j) / n, 66 - 7 * (3 - i) - heights[row * (n + 1) + j] * 0.32);
    ctx.stroke();
  }
  ctx.strokeStyle = '#252829';
  ctx.beginPath();
  ctx.moveTo(30, 78);
  ctx.lineTo(650, 78);
  ctx.stroke();
}

// 根据实际高程绘制首页纸面的等高线。
function drawPaper(canvas, heights, n) {
  canvas.width = 1680;
  canvas.height = 960;
  const ctx = canvas.getContext('2d');
  ctx.strokeStyle = '#57667428';
  ctx.beginPath();
  for (let y = 0; y < 960; y += 78) {
    for (let x = 0; x < 1680; x += 78) {
      ctx.moveTo(x - 3, y);
      ctx.lineTo(x + 3, y);
      ctx.moveTo(x, y - 3);
      ctx.lineTo(x, y + 3);
    }
  }
  ctx.stroke();
  const fade = ctx.createRadialGradient(30, 25, 0, 30, 25, 485);
  fade.addColorStop(0, '#46525b40');
  fade.addColorStop(1, '#46525b00');
  ctx.strokeStyle = fade;
  ctx.beginPath();
  for (let i = 0; i < 95; i++) {
    for (let j = 0; j < 95; j++) {
      const k = (n - 96 + i) * (n + 1) + j;
      const values = [heights[k], heights[k + 1], heights[k + n + 2], heights[k + n + 1]];
      for (let h = Math.ceil(Math.min(...values) / 4) * 4; h <= Math.max(...values); h += 4) {
        let first = true;
        for (let a = 0; a < 4; a++) {
          const b = (a + 1) % 4;
          const low = values[a];
          const high = values[b];
          if ((low < h) === (high < h)) continue;
          const t = (h - low) / (high - low);
          const x = 6 * (j + [t, 1, 1 - t, 0][a]);
          const y = 6 * (i + [0, t, 1, 1 - t][a]);
          if (first) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          first = !first;
        }
      }
    }
  }
  ctx.stroke();
}

// 为总览远景地图提供轻量化全图建筑实例。
function makeOverviewBlocks(count) {
  const mat = new T.MeshStandardMaterial({
    color: 0xd7dde3,
    roughness: 0.86,
    metalness: 0.04,
  });
  return new T.InstancedMesh(new T.BoxGeometry(), mat, count);
}

export async function buildAirbase(root) {
  const { heights, step, n, x, z, boxes, tint } = await sampleMap();
  drawProfile(root.querySelector('#air-profile'), heights, n);
  drawPaper(root.querySelector('#air-paper'), heights, n);

  const group = new T.Group();
  const span = step * n;
  const surface = new T.PlaneGeometry(span, span, n, n).rotateX(-Math.PI / 2);
  const pos = surface.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heights[i]);
  surface.computeVertexNormals();

  const chart = document.createElement('canvas');
  chart.width = chart.height = 2048;
  const ctx = chart.getContext('2d');
  ctx.filter = 'grayscale(1) contrast(2.2) brightness(1.12)';
  ctx.drawImage(tint, 0, 0, 2048, 2048);
  tint.close();
  ctx.filter = 'none';
  ctx.fillStyle = '#c3cfdb57';
  ctx.fillRect(0, 0, 2048, 2048);
  ctx.scale(chart.width / span, chart.height / span);
  ctx.translate(-x, -z);

  for (const { matrix: m, size: [w, h, d], min: [a, , c] } of boxes) {
    ctx.save();
    ctx.translate(h * 0.55, -h * 0.24);
    ctx.transform(m[0], m[2], m[6], m[8], m[9], m[11]);
    ctx.fillStyle = '#202c44a0';
    ctx.fillRect(a - 2, c - 2, w + 4, d + 4);
    ctx.restore();
  }

  // 强调经纬格网、主跑道与三大战区标定环
  ctx.strokeStyle = '#4e59632e';
  ctx.lineWidth = 3;
  for (let t = -4500; t <= 4500; t += 250) {
    ctx.beginPath();
    ctx.moveTo(-4500, t);
    ctx.lineTo(4500, t);
    ctx.moveTo(t, -4500);
    ctx.lineTo(t, 4500);
    ctx.stroke();
  }
  ctx.fillStyle = '#55606b';
  ctx.fillRect(-1280, 10, 2540, 56);
  ctx.fillStyle = 'white';
  for (let i = -1230; i < 1240; i += 80) ctx.fillRect(i, 34, 42, 8);
  ctx.strokeStyle = '#ffef00';
  ctx.lineWidth = 8;
  ctx.strokeRect(-1280, 10, 2540, 56);

  for (const lm of LANDMARK_PRESETS) {
    const [lx, lz] = lm.mapCoord;
    ctx.save();
    ctx.strokeStyle = '#ffef00';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.arc(lx, lz, 260, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#171819';
    ctx.fillRect(lx - 130, lz - 390, 260, 110);
    ctx.fillStyle = '#ffef00';
    ctx.font = 'bold 84px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lm.index, lx, lz - 335);
    ctx.restore();
  }

  const map = new T.CanvasTexture(chart);
  map.colorSpace = T.SRGBColorSpace;
  const ground = new T.Mesh(surface, new T.MeshStandardMaterial({ map, roughness: 1 }));
  ground.position.set(x + span / 2, 0, z + span / 2);
  group.add(ground);

  const blocks = makeOverviewBlocks(boxes.length);
  const matrix = new T.Matrix4();
  const local = new T.Matrix4();
  let count = 0;
  for (const { matrix: m, size: [w, h, d], min: [a, b, c] } of boxes) {
    matrix.fromArray([...m.slice(0, 3), 0, ...m.slice(3, 6), 0, ...m.slice(6, 9), 0, ...m.slice(9), 1]);
    if (!(matrix.determinant() > 0)) continue;
    local.makeScale(w, h + 3, d).setPosition(a + w / 2, b + h / 2 - 1.5, c + d / 2);
    blocks.setMatrixAt(count++, matrix.multiply(local));
  }
  blocks.count = count;
  group.add(blocks);

  const overview = { value: 0 };
  for (const obj of [ground, blocks]) {
    obj.material.transparent = true;
    obj.renderOrder = obj === ground ? 1 : 2;
    obj.material.onBeforeCompile = shader => {
      shader.uniforms.uOverview = overview;
      const shade = obj === ground ? 'outgoingLight *= mix(1.0, 0.56, uOverview);' : '';
      shader.fragmentShader =
        'uniform float uOverview;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `diffuseColor.a *= uOverview;
        ${shade}
        #include <opaque_fragment>`,
        );
    };
  }
  group.visible = false;
  return { group, count, samples: pos.count, overview, centerX: ground.position.x, centerZ: ground.position.z };
}
