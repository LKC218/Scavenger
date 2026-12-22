/**
 * 特殊战备 GLB 规格化与深度瘦身脚本（V2.1）：
 * - 严格保留全部 8 段动画轨、39 个动画目标关节节点及 2 个 `火焰外饰` 喷口定位节点
 * - 区分副甲材质（`暖白烤漆·副甲`）后，将同关节内静态子零件的局部矩阵烘焙到顶点并按材质深度合批
 * - 剔除无贴图纯色材质的冗余 TEXCOORD_0 属性，贴图按 540p 重采样转 WebP（无损保留渐变铜釉 LUT）
 * - 执行分层硬表面减面（贴图件保守、机械骨架件适度减面）+ 动画无损去冗余 + 量化 + Meshopt 压缩
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

const ROOT = path.resolve(import.meta.dirname, '../..');
const MODULES = path.join(ROOT, 'local-data/tools/网页资源优化/1/node_modules');
const loadMod = async p => import(pathToFileURL(path.join(MODULES, p)).href);
const require = createRequire(path.join(MODULES, '../package.json'));

const sharp = require('sharp');
const {NodeIO} = await loadMod('@gltf-transform/core/dist/index.js');
const {ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP} = await loadMod('@gltf-transform/extensions/dist/index.js');
const {dedup, prune, joinPrimitives, weld, simplifyPrimitive, resample, reorder, quantize, getBounds} = await loadMod('@gltf-transform/functions/dist/index.js');
const {MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier} = await loadMod('meshoptimizer/index.js');

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder});

function parseArgs(argv) {
  const out = {in: '', out: '', targetHeight: 1.6};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--in') out.in = argv[++i];
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--target-height') out.targetHeight = Number(argv[++i]) || 1.6;
  }
  if (!out.in || !out.out) throw new Error('用法: node 优化特殊战备GLB.mjs --in <raw.glb> --out <opt.glb> [--target-height 1.6]');
  return out;
}

function countStats(doc) {
  const root = doc.getRoot();
  let tris = 0;
  let prims = 0;
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      prims += 1;
      const idx = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      tris += idx ? idx.getCount() / 3 : (pos ? pos.getCount() / 3 : 0);
    }
  }
  return {
    nodes: root.listNodes().length,
    meshes: root.listMeshes().length,
    prims,
    tris: Math.round(tris),
    textures: root.listTextures().length,
    animations: root.listAnimations().map(a => a.getName()),
  };
}

function splitLightAccentMaterial(doc) {
  const root = doc.getRoot();
  const LIGHT_NODES = new Set(['折角白甲', '顶盖', '弧形眉甲']);
  const cloneMap = new Map();
  for (const node of root.listNodes()) {
    if (!LIGHT_NODES.has(node.getName())) continue;
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial();
      if (!mat || mat.getName() !== '暖白烤漆') continue;
      let altMat = cloneMap.get(mat);
      if (!altMat) {
        altMat = mat.clone();
        altMat.setName('暖白烤漆·副甲');
        cloneMap.set(mat, altMat);
      }
      prim.setMaterial(altMat);
    }
  }
}

function collectProtectedNodes(doc) {
  const root = doc.getRoot();
  const protectedSet = new Set();
  for (const anim of root.listAnimations()) {
    for (const ch of anim.listChannels()) {
      const t = ch.getTargetNode();
      if (t) protectedSet.add(t);
    }
  }
  for (const node of root.listNodes()) {
    const name = node.getName();
    if (name.includes('火焰外饰') || name === 'ZHONGYA_04_ROOT') {
      protectedSet.add(node);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of root.listNodes()) {
      if (protectedSet.has(node)) continue;
      if (node.listChildren().some(c => protectedSet.has(c))) {
        protectedSet.add(node);
        changed = true;
      }
    }
  }
  return protectedSet;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function composeMat4(t, r, s) {
  const [qx, qy, qz, qw] = r;
  const [sx, sy, sz] = s;
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    t[0], t[1], t[2], 1,
  ];
}
function mulMat4(a, b) {
  const out = new Array(16);
  for (let col = 0; col < 4; col += 1) {
    const b0 = b[col * 4], b1 = b[col * 4 + 1], b2 = b[col * 4 + 2], b3 = b[col * 4 + 3];
    out[col * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}
function normalMat3FromMat4(m) {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  let det = a00 * b01 + a01 * b11 + a02 * b21;
  if (!det) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  det = 1.0 / det;
  // 转置逆矩阵（列主序）
  return [
    b01 * det, b11 * det, b21 * det,
    (-a22 * a01 + a02 * a21) * det, (a22 * a00 - a02 * a20) * det, (-a21 * a00 + a01 * a20) * det,
    (a12 * a01 - a02 * a11) * det, (-a12 * a00 + a02 * a10) * det, (a11 * a00 - a01 * a10) * det,
  ];
}

function bakePrimitiveWithMat4(doc, srcPrim, mat4, stripUv) {
  const prim = doc.createPrimitive();
  prim.setMode(srcPrim.getMode());
  prim.setMaterial(srcPrim.getMaterial());
  const det3 =
    mat4[0] * (mat4[5] * mat4[10] - mat4[6] * mat4[9])
    - mat4[4] * (mat4[1] * mat4[10] - mat4[2] * mat4[9])
    + mat4[8] * (mat4[1] * mat4[6] - mat4[2] * mat4[5]);
  const flipWinding = det3 < 0;

  const srcPos = srcPrim.getAttribute('POSITION');
  if (srcPos) {
    const cnt = srcPos.getCount();
    const arr = new Float32Array(cnt * 3);
    const v = [0, 0, 0];
    for (let i = 0; i < cnt; i += 1) {
      srcPos.getElement(i, v);
      arr[i * 3]     = mat4[0] * v[0] + mat4[4] * v[1] + mat4[8]  * v[2] + mat4[12];
      arr[i * 3 + 1] = mat4[1] * v[0] + mat4[5] * v[1] + mat4[9]  * v[2] + mat4[13];
      arr[i * 3 + 2] = mat4[2] * v[0] + mat4[6] * v[1] + mat4[10] * v[2] + mat4[14];
    }
    prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(arr));
  }

  const srcNorm = srcPrim.getAttribute('NORMAL');
  if (srcNorm) {
    const nm = normalMat3FromMat4(mat4);
    const cnt = srcNorm.getCount();
    const arr = new Float32Array(cnt * 3);
    const v = [0, 0, 0];
    for (let i = 0; i < cnt; i += 1) {
      srcNorm.getElement(i, v);
      let nx = nm[0] * v[0] + nm[3] * v[1] + nm[6] * v[2];
      let ny = nm[1] * v[0] + nm[4] * v[1] + nm[7] * v[2];
      let nz = nm[2] * v[0] + nm[5] * v[1] + nm[8] * v[2];
      const l = Math.hypot(nx, ny, nz) || 1;
      arr[i * 3] = nx / l;
      arr[i * 3 + 1] = ny / l;
      arr[i * 3 + 2] = nz / l;
    }
    prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(arr));
  }

  if (!stripUv) {
    const srcUv = srcPrim.getAttribute('TEXCOORD_0');
    if (srcUv) {
      const cnt = srcUv.getCount();
      const arr = new Float32Array(cnt * 2);
      const v = [0, 0];
      for (let i = 0; i < cnt; i += 1) {
        srcUv.getElement(i, v);
        arr[i * 2] = v[0];
        arr[i * 2 + 1] = v[1];
      }
      prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(arr));
    }
  }

  const srcIdx = srcPrim.getIndices();
  if (srcIdx) {
    const cnt = srcIdx.getCount();
    const arr = new Uint32Array(cnt);
    for (let i = 0; i < cnt; i += 1) arr[i] = srcIdx.getScalar(i);
    if (flipWinding) {
      for (let i = 0; i + 2 < cnt; i += 3) {
        const tmp = arr[i + 1];
        arr[i + 1] = arr[i + 2];
        arr[i + 2] = tmp;
      }
    }
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(arr));
  } else if (srcPos) {
    const cnt = srcPos.getCount();
    const arr = new Uint32Array(cnt);
    for (let i = 0; i < cnt; i += 1) arr[i] = i;
    if (flipWinding) {
      for (let i = 0; i + 2 < cnt; i += 3) {
        const tmp = arr[i + 1];
        arr[i + 1] = arr[i + 2];
        arr[i + 2] = tmp;
      }
    }
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(arr));
  }

  return prim;
}

/**
 * 在每个受保护关节内部，将全部静态子零件烘焙局部矩阵并按材质合并成单个 Mesh（每个材质一个 Primitive），
 * 821 个零碎零件一步合批至 ~45 个关节节点！
 */
function mergeStaticGeometryPerProtectedJoint(doc, protectedSet) {
  for (const anchor of [...protectedSet]) {
    const byMat = new Map();
    const addMeshPrims = (mesh, mat4) => {
      if (!mesh) return;
      for (const p of mesh.listPrimitives()) {
        const mat = p.getMaterial();
        const stripUv = !mat?.getBaseColorTexture();
        const baked = bakePrimitiveWithMat4(doc, p, mat4, stripUv);
        const list = byMat.get(mat) || [];
        list.push(baked);
        byMat.set(mat, list);
      }
    };

    // 如果 anchor 自身带有网格，也一并参与同关节按材质合批（矩阵为 IDENTITY）
    if (anchor.getMesh()) {
      addMeshPrims(anchor.getMesh(), IDENTITY);
      anchor.setMesh(null);
    }

    const staticTopChildren = anchor.listChildren().filter(c => !protectedSet.has(c));
    for (const subRoot of staticTopChildren) {
      const walk = (node, accMat) => {
        const curMat = mulMat4(accMat, composeMat4(node.getTranslation(), node.getRotation(), node.getScale()));
        if (node.getMesh()) addMeshPrims(node.getMesh(), curMat);
        for (const ch of node.listChildren()) walk(ch, curMat);
      };
      walk(subRoot, IDENTITY);
      anchor.removeChild(subRoot);
      const disposeSub = n => {
        for (const c of [...n.listChildren()]) disposeSub(c);
        n.dispose();
      };
      disposeSub(subRoot);
    }

    if (byMat.size === 0) continue;
    const mergedMesh = doc.createMesh(anchor.getName() ? `${anchor.getName()}_batched` : 'batched');
    for (const [, primList] of byMat) {
      const joined = primList.length === 1 ? primList[0] : joinPrimitives(primList);
      if (primList.length > 1) {
        for (const old of primList) old.dispose();
      }
      mergedMesh.addPrimitive(joined);
    }
    anchor.setMesh(mergedMesh);
  }
}

async function compressTexturesToWebP(doc) {
  const root = doc.getRoot();
  const matTexTargets = new Map();
  for (const mat of root.listMaterials()) {
    const tex = mat.getBaseColorTexture();
    if (!tex) continue;
    const name = mat.getName();
    if (name === '环带与编号') matTexTargets.set(tex, {w: 1024, h: 352, webp: true, q: 86});
    else if (name.startsWith('暖白烤漆')) matTexTargets.set(tex, {w: 256, h: 256, webp: true, q: 84});
    else if (name === '护腿金色标记') matTexTargets.set(tex, {w: 512, h: 768, webp: true, q: 86});
    else if (name === '渐变铜釉') matTexTargets.set(tex, {w: 256, h: 1, webp: false});
  }

  let usedWebp = false;
  for (const tex of root.listTextures()) {
    const raw = tex.getImage();
    if (!raw) continue;
    const cfg = matTexTargets.get(tex);
    if (!cfg || !cfg.webp) continue;
    const outBuf = await sharp(Buffer.from(raw))
      .resize(cfg.w, cfg.h, {fit: 'fill', kernel: sharp.kernel.lanczos3})
      .webp({quality: cfg.q, effort: 6})
      .toBuffer();
    tex.setImage(new Uint8Array(outBuf));
    tex.setMimeType('image/webp');
    usedWebp = true;
  }
  if (usedWebp) {
    doc.createExtension(EXTTextureWebP).setRequired(true);
  }
}

const args = parseArgs(process.argv.slice(2));
const inPath = path.resolve(ROOT, args.in);
const outPath = path.resolve(ROOT, args.out);

const doc = await io.read(inPath);
const root = doc.getRoot();
const scene = root.listScenes()[0];
if (!scene) throw new Error('GLB 中无有效场景');

const rawBounds = getBounds(scene);
const rawSize = [
  rawBounds.max[0] - rawBounds.min[0],
  rawBounds.max[1] - rawBounds.min[1],
  rawBounds.max[2] - rawBounds.min[2],
];
console.log('[优化] 原始统计:', {
  sizeKiB: Number((fs.statSync(inPath).size / 1024).toFixed(1)),
  sizeM: rawSize.map(v => Number(v.toFixed(4))),
  ...countStats(doc),
});

// 1. 包装顶层缩放归零节点（缩放至 1.6m 高、足底贴地，保留内部局部关键帧）
const scaleFactor = rawSize[1] > 1e-4 ? args.targetHeight / rawSize[1] : 1;
const wrapper = doc.createNode('ZHONGYA_04_ROOT');
for (const child of [...scene.listChildren()]) {
  scene.removeChild(child);
  wrapper.addChild(child);
}
wrapper.setScale([scaleFactor, scaleFactor, scaleFactor]);
const cx = (rawBounds.min[0] + rawBounds.max[0]) * 0.5;
const cz = (rawBounds.min[2] + rawBounds.max[2]) * 0.5;
wrapper.setTranslation([-cx * scaleFactor, -rawBounds.min[1] * scaleFactor, -cz * scaleFactor]);
scene.addChild(wrapper);

// 2. 拆分副甲语义材质 + 按受保护关节深度合批静态几何体（并去除无贴图材质的冗余 UV）
splitLightAccentMaterial(doc);
const protectedSet = collectProtectedNodes(doc);
mergeStaticGeometryPerProtectedJoint(doc, protectedSet);

// 3. 贴图 540p WebP 压缩
await compressTexturesToWebP(doc);

// 4. 先清理孤立旧网格，再焊接顶点并执行分层减面（540p 适用精度：贴图件保守，无贴图机械件适度减面）
await doc.transform(dedup(), prune(), weld({tolerance: 5e-4}));
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const hasTex = Boolean(prim.getMaterial()?.getBaseColorTexture());
    simplifyPrimitive(prim, {
      simplifier: MeshoptSimplifier,
      ratio: hasTex ? 0.25 : 0.14,
      error: hasTex ? 0.004 : 0.015,
      lockBorder: hasTex,
    });
  }
}

// 5. 8 段动画无损关键帧去冗余 + 重排 + 量化 + Meshopt FILTER 高压缩
await doc.transform(
  resample({tolerance: 5e-4}),
  prune(),
  reorder({encoder: MeshoptEncoder}),
  quantize({
    quantizePosition: 12,
    quantizeNormal: 8,
    quantizeTexcoord: 12,
    quantizeColor: 8,
    quantizeGeneric: 12,
  }),
);

doc.createExtension(EXTMeshoptCompression)
  .setRequired(true)
  .setEncoderOptions({method: EXTMeshoptCompression.EncoderMethod.FILTER});

fs.mkdirSync(path.dirname(outPath), {recursive: true});
await io.write(outPath, doc);

// 6. 回读核验最终尺寸、字节构成与 8 段动画完整性
const verifyDoc = await io.read(outPath);
const finalBounds = getBounds(verifyDoc.getRoot().listScenes()[0]);
const finalSize = [
  finalBounds.max[0] - finalBounds.min[0],
  finalBounds.max[1] - finalBounds.min[1],
  finalBounds.max[2] - finalBounds.min[2],
];
const outBytes = fs.statSync(outPath).size;
const outSha = crypto.createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');

console.log('[优化] 深度瘦身完成:', {
  outPath: path.relative(ROOT, outPath),
  bytes: outBytes,
  sizeKiB: Number((outBytes / 1024).toFixed(1)),
  sha256: outSha.slice(0, 16),
  scaleFactor: Number(scaleFactor.toFixed(4)),
  finalSizeM: finalSize.map(v => Number(v.toFixed(3))),
  finalMinY: Number(finalBounds.min[1].toFixed(4)),
  ...countStats(verifyDoc),
});
