/**
 * 第一道自动闸门：静态二进制、扩展量化、节点清零、DrawCall、包围盒与轴心结构校验。
 * 用法：
 *   node scripts/程序化载具/验证静态结构.mjs --dir local-data/程序化载具/V001-b4570e71/V1-样本验证
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '../..');
const MODULES = path.join(ROOT, 'local-data/tools/网页资源优化/1/node_modules');
const loadMod = async p => import(pathToFileURL(path.join(MODULES, p)).href);

const {NodeIO} = await loadMod('@gltf-transform/core/dist/index.js');
const {ALL_EXTENSIONS} = await loadMod('@gltf-transform/extensions/dist/index.js');
const {MeshoptDecoder} = await loadMod('meshoptimizer/index.js');
await MeshoptDecoder.ready;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder': MeshoptDecoder});

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : d;
};
const targetDir = path.resolve(ROOT, opt('--dir', 'local-data/程序化载具/V001-b4570e71/V1-样本验证'));
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

function parseGlbJson(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const magic = buf.subarray(0, 4).toString('ascii');
  const version = dv.getUint32(4, true);
  const length = dv.getUint32(8, true);
  const jlen = dv.getUint32(12, true);
  if (magic !== 'glTF' || version !== 2 || length !== buf.length) {
    throw new Error(`GLB 头或长度非法: magic=${magic} ver=${version} len=${length}/${buf.length}`);
  }
  return JSON.parse(buf.subarray(20, 20 + jlen).toString('utf8'));
}

function detectExposedFloatingFragments(doc) {
  const hullVerts = [];
  const hullTris = [];
  const otherVerts = [];
  const tmp = [0, 0, 0];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const isHull = node.getName() === 'hull';
    const wm = node.getWorldMatrix();
    for (const pr of mesh.listPrimitives()) {
      const pa = pr.getAttribute('POSITION');
      const ia = pr.getIndices();
      if (!pa || !ia) continue;
      const hullBase = hullVerts.length / 3;
      for (let i = 0; i < pa.getCount(); i++) {
        pa.getElement(i, tmp);
        const wx = wm[0] * tmp[0] + wm[4] * tmp[1] + wm[8] * tmp[2] + wm[12];
        const wy = wm[1] * tmp[0] + wm[5] * tmp[1] + wm[9] * tmp[2] + wm[13];
        const wz = wm[2] * tmp[0] + wm[6] * tmp[1] + wm[10] * tmp[2] + wm[14];
        if (isHull) hullVerts.push(wx, wy, wz);
        else otherVerts.push(wx, wy, wz);
      }
      if (isHull) {
        const idx = ia.getArray();
        for (let i = 0; i < idx.length; i += 3) {
          hullTris.push(hullBase + idx[i], hullBase + idx[i + 1], hullBase + idx[i + 2]);
        }
      }
    }
  }
  const nH = hullVerts.length / 3;
  const nOther = otherVerts.length / 3;
  if (nH === 0) return [];

  const parent = new Int32Array(nH);
  for (let i = 0; i < nH; i++) parent[i] = i;
  const find = x => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const unite = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  // 以 12cm 空间网格与三角面邻接合并相互接触的机体部件，隔离断杆后外露悬空碎块
  const cellScale = 1 / 0.12;
  const cells = new Map();
  for (let i = 0; i < nH; i++) {
    const gx = Math.floor(hullVerts[i * 3] * cellScale);
    const gy = Math.floor(hullVerts[i * 3 + 1] * cellScale);
    const gz = Math.floor(hullVerts[i * 3 + 2] * cellScale);
    const key = `${gx},${gy},${gz}`;
    const first = cells.get(key);
    if (first === undefined) cells.set(key, i);
    else unite(i, first);
  }
  for (const [key, rep] of cells.entries()) {
    const [gx, gy, gz] = key.split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (dx === 0 && dy === 0 && dz === 0) continue;
          const nb = cells.get(`${gx + dx},${gy + dy},${gz + dz}`);
          if (nb !== undefined) unite(rep, nb);
        }
      }
    }
  }
  for (let i = 0; i < hullTris.length; i += 3) {
    unite(hullTris[i], hullTris[i + 1]);
    unite(hullTris[i + 1], hullTris[i + 2]);
  }

  const comps = new Map();
  for (let i = 0; i < nH; i++) {
    const r = find(i);
    let c = comps.get(r);
    if (!c) {
      c = {root: r, verts: 0, min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], vIdx: []};
      comps.set(r, c);
    }
    c.verts += 1;
    c.vIdx.push(i);
    const x = hullVerts[i * 3], y = hullVerts[i * 3 + 1], z = hullVerts[i * 3 + 2];
    if (x < c.min[0]) c.min[0] = x;
    if (y < c.min[1]) c.min[1] = y;
    if (z < c.min[2]) c.min[2] = z;
    if (x > c.max[0]) c.max[0] = x;
    if (y > c.max[1]) c.max[1] = y;
    if (z > c.max[2]) c.max[2] = z;
  }
  const allComps = [...comps.values()].sort((a, b) => b.verts - a.verts);
  const corePool = allComps.filter(c => c.verts >= 150);
  const usePool = corePool.length > 0 ? corePool : [allComps[0]];
  const coreMin = [1e9, 1e9, 1e9];
  const coreMax = [-1e9, -1e9, -1e9];
  for (const c of usePool) {
    for (let k = 0; k < 3; k++) {
      if (c.min[k] < coreMin[k]) coreMin[k] = c.min[k];
      if (c.max[k] > coreMax[k]) coreMax[k] = c.max[k];
    }
  }

  const hits = [];
  for (const c of allComps) {
    if (c.verts > 120) continue;
    const diag = Math.hypot(c.max[0] - c.min[0], c.max[1] - c.min[1], c.max[2] - c.min[2]);
    if (diag > 1.2) continue;
    const cx = (c.min[0] + c.max[0]) * 0.5;
    const cy = (c.min[1] + c.max[1]) * 0.5;
    const cz = (c.min[2] + c.max[2]) * 0.5;
    const outX = Math.max(0, coreMin[0] - cx, cx - coreMax[0]);
    const outZ = Math.max(0, coreMin[2] - cz, cz - coreMax[2]);
    if (outX <= 0.6 && outZ <= 0.6) continue;
    let minD2 = 1e9;
    for (const a of c.vIdx) {
      const ax = hullVerts[a * 3], ay = hullVerts[a * 3 + 1], az = hullVerts[a * 3 + 2];
      for (let b = 0; b < nH; b++) {
        if (find(b) === c.root) continue;
        const d2 = (ax - hullVerts[b * 3]) ** 2 + (ay - hullVerts[b * 3 + 1]) ** 2 + (az - hullVerts[b * 3 + 2]) ** 2;
        if (d2 < minD2) minD2 = d2;
      }
      for (let b = 0; b < nOther; b++) {
        const d2 = (ax - otherVerts[b * 3]) ** 2 + (ay - otherVerts[b * 3 + 1]) ** 2 + (az - otherVerts[b * 3 + 2]) ** 2;
        if (d2 < minD2) minD2 = d2;
      }
    }
    const minDist = Math.sqrt(minD2);
    if (minDist >= 1.2) {
      hits.push({verts: c.verts, diag, gapM: minDist, center: [cx, cy, cz]});
    }
  }
  return hits;
}

function checkRotorIntegrityGate(doc, meta, errors) {
  const mainSlot = (meta.slots || []).find(s => s.slot === 'main_rotor');
  const tailSlot = (meta.slots || []).find(s => s.slot === 'tail_rotor');
  const isSingleRotor = Boolean(mainSlot && tailSlot && tailSlot.axis === 'x');
  const slug = String(meta.slug || meta.id || '');
  const tmp = [0, 0, 0];

  let rMain = 0;
  let bladeMinY = Infinity;
  let bladeMaxY = -Infinity;

  if (mainSlot) {
    const mrNode = doc.getRoot().listNodes().find(n => n.getName() === 'main_rotor');
    if (mrNode && mrNode.getMesh()) {
      const wm = mrNode.getWorldMatrix();
      const [px, , pz] = mainSlot.pivot;
      let maxRx = 0, maxRzNeg = 0, maxRzPos = 0;
      const pts = [];
      for (const pr of mrNode.getMesh().listPrimitives()) {
        const pa = pr.getAttribute('POSITION');
        if (!pa) continue;
        const cnt = pa.getCount();
        for (let i = 0; i < cnt; i++) {
          pa.getElement(i, tmp);
          const wx = wm[0] * tmp[0] + wm[4] * tmp[1] + wm[8] * tmp[2] + wm[12];
          const wy = wm[1] * tmp[0] + wm[5] * tmp[1] + wm[9] * tmp[2] + wm[13];
          const wz = wm[2] * tmp[0] + wm[6] * tmp[1] + wm[10] * tmp[2] + wm[14];
          const dx = Math.abs(wx - px);
          if (dx > maxRx) maxRx = dx;
          const dz = wz - pz;
          if (dz < 0 && -dz > maxRzNeg) maxRzNeg = -dz;
          if (dz > 0 && dz > maxRzPos) maxRzPos = dz;
          const r = Math.hypot(wx - px, dz);
          if (r > rMain) rMain = r;
          pts.push([r, wy]);
        }
      }
      if (isSingleRotor) {
        const symRef = Math.max(maxRx, maxRzNeg);
        if (symRef > 1.0 && maxRzPos - symRef > 0.85) {
          errors.push(`lod0 主旋翼 main_rotor 尾部偏心超限(疑似误切平尾/尾梁): rz+=${maxRzPos.toFixed(2)}m vs ref=${symRef.toFixed(2)}m`);
        }
      }
      for (const [r, wy] of pts) {
        if (r >= rMain * 0.45) {
          if (wy < bladeMinY) bladeMinY = wy;
          if (wy > bladeMaxY) bladeMaxY = wy;
        }
      }
    }
  }

  // 1. 单旋翼尾桨完整性与防异侧误吸门禁
  if (isSingleRotor && !/^US_RAH66/i.test(slug)) {
    const trNode = doc.getRoot().listNodes().find(n => n.getName() === 'tail_rotor');
    if (trNode && trNode.getMesh()) {
      const wm = trNode.getWorldMatrix();
      const [, tpy, tpz] = tailSlot.pivot;
      let rTail = 0;
      let trMinX = Infinity, trMaxX = -Infinity;
      for (const pr of trNode.getMesh().listPrimitives()) {
        const pa = pr.getAttribute('POSITION');
        if (!pa) continue;
        for (let i = 0; i < pa.getCount(); i++) {
          pa.getElement(i, tmp);
          const wx = wm[0] * tmp[0] + wm[4] * tmp[1] + wm[8] * tmp[2] + wm[12];
          const wy = wm[1] * tmp[0] + wm[5] * tmp[1] + wm[9] * tmp[2] + wm[13];
          const wz = wm[2] * tmp[0] + wm[6] * tmp[1] + wm[10] * tmp[2] + wm[14];
          const rt = Math.hypot(wy - tpy, wz - tpz);
          if (rt > rTail) rTail = rt;
          if (wx < trMinX) trMinX = wx;
          if (wx > trMaxX) trMaxX = wx;
        }
      }
      if (rMain >= 10.0 && rTail < 2.20) {
        errors.push(`lod0 尾桨 tail_rotor 半径过小(疑似遗漏外段尾桨叶): rTail=${rTail.toFixed(2)}m < 2.20m`);
      }
      if (trMinX < -0.25 && trMaxX > 0.25) {
        errors.push(`lod0 尾桨 tail_rotor 横跨机身两侧(疑似错吸垂尾/天线/双端板): x=[${trMinX.toFixed(2)}, ${trMaxX.toFixed(2)}]`);
      }
    }
  }

  // 2. 重型主旋翼桨根折叠卡箍/连接件遗漏在 hull 的防回退门禁
  if (mainSlot && mainSlot.axis === 'y' && rMain >= 6.5 && bladeMinY < bladeMaxY) {
    const hullNode = doc.getRoot().listNodes().find(n => n.getName() === 'hull');
    if (hullNode && hullNode.getMesh()) {
      const wm = hullNode.getWorldMatrix();
      const [mpx, , mpz] = mainSlot.pivot;
      let residualCuffCount = 0;
      for (const pr of hullNode.getMesh().listPrimitives()) {
        const pa = pr.getAttribute('POSITION');
        const ia = pr.getIndices();
        if (!pa || !ia) continue;
        const vCount = pa.getCount();
        const wxArr = new Float32Array(vCount * 3);
        const grid = new Map();
        const rep = new Int32Array(vCount);
        for (let i = 0; i < vCount; i++) {
          pa.getElement(i, tmp);
          const wx = wm[0] * tmp[0] + wm[4] * tmp[1] + wm[8] * tmp[2] + wm[12];
          const wy = wm[1] * tmp[0] + wm[5] * tmp[1] + wm[9] * tmp[2] + wm[13];
          const wz = wm[2] * tmp[0] + wm[6] * tmp[1] + wm[10] * tmp[2] + wm[14];
          wxArr[i * 3] = wx; wxArr[i * 3 + 1] = wy; wxArr[i * 3 + 2] = wz;
          const k = `${Math.round(wx * 500)},${Math.round(wy * 500)},${Math.round(wz * 500)}`;
          const prev = grid.get(k);
          if (prev === undefined) { grid.set(k, i); rep[i] = i; } else rep[i] = prev;
        }
        const par = new Int32Array(vCount);
        for (let i = 0; i < vCount; i++) par[i] = rep[i];
        const find = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
        const idx = ia.getArray();
        const triCount = idx.length / 3;
        for (let t = 0; t < triCount; t++) {
          const a = rep[idx[t * 3]], b = rep[idx[t * 3 + 1]], c = rep[idx[t * 3 + 2]];
          const ra = find(a), rb = find(b), rc = find(c);
          if (ra !== rb) par[rb] = ra;
          if (find(ra) !== rc) par[rc] = find(ra);
        }
        const comps = new Map();
        for (let t = 0; t < triCount; t++) {
          const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
          const r = find(rep[a]);
          let comp = comps.get(r);
          if (!comp) {
            comp = { tris: 0, min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
            comps.set(r, comp);
          }
          comp.tris += 1;
          for (const vi of [a, b, c]) {
            for (let k = 0; k < 3; k++) {
              const v = wxArr[vi * 3 + k];
              if (v < comp.min[k]) comp.min[k] = v;
              if (v > comp.max[k]) comp.max[k] = v;
            }
          }
        }
        const hubMinY = Math.max(bladeMinY - 0.14, mainSlot.pivot[1] - 0.45);
        const hubMaxY = Math.min(bladeMaxY + 0.14, mainSlot.pivot[1] + 0.45);
        for (const comp of comps.values()) {
          if (comp.tris >= 120) continue;
          const sx = comp.max[0] - comp.min[0];
          const sy = comp.max[1] - comp.min[1];
          const sz = comp.max[2] - comp.min[2];
          const cx = (comp.min[0] + comp.max[0]) * 0.5;
          const cz = (comp.min[2] + comp.max[2]) * 0.5;
          const r = Math.hypot(cx - mpx, cz - mpz);
          if (
            r >= 1.25 &&
            r <= 1.90 &&
            comp.min[1] >= hubMinY &&
            comp.max[1] <= hubMaxY &&
            sy <= 0.50 &&
            Math.max(sx, sz) <= 1.60
          ) {
            residualCuffCount += 1;
          }
        }
      }
      if (residualCuffCount >= 6) {
        errors.push(`lod0 hull 在主桨叶片高度带内残留 ${residualCuffCount} 个外圈桨根卡箍(疑似未并入 main_rotor)`);
      }
    }
  }
}

const metaDir = path.join(targetDir, 'meta');
const metaFiles = fs.readdirSync(metaDir).filter(f => f.endsWith('.json')).sort();
const reports = [];
let passCount = 0;
let failCount = 0;

for (const mf of metaFiles) {
  const meta = JSON.parse(fs.readFileSync(path.join(metaDir, mf), 'utf8'));
  const errors = [];
  const warnings = [];

  for (const lodKey of ['lod0', 'lod1', 'lod2']) {
    const info = meta.lods[lodKey];
    const p = path.join(ROOT, info.path);
    if (!fs.existsSync(p)) {
      errors.push(`${lodKey} 文件不存在: ${info.path}`);
      continue;
    }
    const buf = fs.readFileSync(p);
    if (sha256(buf) !== info.sha256) {
      errors.push(`${lodKey} SHA256 与元数据不符`);
    }
    const gltf = parseGlbJson(buf);
    const exts = new Set(gltf.extensionsUsed || []);
    if (!exts.has('KHR_mesh_quantization')) errors.push(`${lodKey} 缺少 KHR_mesh_quantization`);
    if (!exts.has('EXT_meshopt_compression')) errors.push(`${lodKey} 缺少 EXT_meshopt_compression`);
    if (lodKey !== 'lod2' && (gltf.images || []).length > 0 && !exts.has('KHR_texture_basisu')) {
      errors.push(`${lodKey} 有贴图但缺少 KHR_texture_basisu`);
    }

    // 检查所有节点均有网格（0 废空节点）
    const emptyNodes = (gltf.nodes || []).filter(n => n.mesh === undefined);
    if (emptyNodes.length > 0) {
      errors.push(`${lodKey} 残留 ${emptyNodes.length} 个空节点`);
    }

    // 检查外置 KTX2 贴图存在且文件头为有效 KTX2
    for (const im of gltf.images || []) {
      if (!im.uri) {
        errors.push(`${lodKey} 存在未外置图像`);
      } else {
        const texFile = path.join(targetDir, im.uri);
        if (!fs.existsSync(texFile)) {
          errors.push(`${lodKey} 外置贴图缺失: ${im.uri}`);
        } else {
          const hdr = fs.readFileSync(texFile).subarray(0, 12);
          const magicKtx = Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
          if (!hdr.equals(magicKtx)) {
            errors.push(`${lodKey} 外置贴图非有效 KTX2 头: ${im.uri}`);
          }
        }
      }
    }

    // 检查 DrawCall（不透明材质数 <= 3，LOD2 单一合并壳）
    const prims = (gltf.meshes || []).reduce((a, m) => a + (m.primitives || []).length, 0);
    if (lodKey === 'lod2' && prims !== 1) {
      errors.push(`lod2 应为单一合并壳 (实际 prims=${prims})`);
    }
    if (lodKey === 'lod0' && meta.opaqueMaterialsCount > 3) {
      errors.push(`lod0 不透明材质数超限: ${meta.opaqueMaterialsCount} > 3`);
    }
    if (lodKey === 'lod0' && prims > 10) {
      errors.push(`lod0 DrawCall 过多: ${prims}`);
    }

    // 剥离外置图像引用后用 NodeIO 完整解码校验 Meshopt 与全部顶点坐标无 NaN/Inf
    try {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const jlen = dv.getUint32(12, true);
      const binTail = buf.subarray(20 + jlen);
      const stripped = JSON.parse(JSON.stringify(gltf));
      delete stripped.images;
      delete stripped.textures;
      for (const m of stripped.materials || []) {
        if (m.pbrMetallicRoughness) {
          delete m.pbrMetallicRoughness.baseColorTexture;
          delete m.pbrMetallicRoughness.metallicRoughnessTexture;
        }
        delete m.normalTexture;
        delete m.occlusionTexture;
        delete m.emissiveTexture;
      }
      if (Array.isArray(stripped.extensionsUsed)) {
        stripped.extensionsUsed = stripped.extensionsUsed.filter(x => x !== 'KHR_texture_basisu');
      }
      if (Array.isArray(stripped.extensionsRequired)) {
        stripped.extensionsRequired = stripped.extensionsRequired.filter(x => x !== 'KHR_texture_basisu');
      }
      const jb = Buffer.from(JSON.stringify(stripped), 'utf8');
      const pad = (4 - (jb.length % 4)) % 4;
      const pjb = pad ? Buffer.concat([jb, Buffer.alloc(pad, 0x20)]) : jb;
      const total = 20 + pjb.length + binTail.length;
      const cleanBuf = Buffer.alloc(total);
      cleanBuf.write('glTF', 0, 4, 'ascii');
      cleanBuf.writeUInt32LE(2, 4);
      cleanBuf.writeUInt32LE(total, 8);
      cleanBuf.writeUInt32LE(pjb.length, 12);
      cleanBuf.writeUInt32LE(0x4e4f534a, 16);
      pjb.copy(cleanBuf, 20);
      binTail.copy(cleanBuf, 20 + pjb.length);

      const doc = await io.readBinary(new Uint8Array(cleanBuf));
      for (const m of doc.getRoot().listMeshes()) {
        for (const pr of m.listPrimitives()) {
          const pa = pr.getAttribute('POSITION');
          if (!pa || pa.getCount() < 3) {
            errors.push(`${lodKey} 存在空几何 primitive`);
            continue;
          }
          const arr = pa.getArray();
          for (let i = 0; i < arr.length; i++) {
            if (!Number.isFinite(arr[i])) {
              errors.push(`${lodKey} 存在 NaN/Inf 顶点`);
              break;
            }
          }
        }
      }
      // 旋翼机外露孤立浮块门禁：防止细长受油管/支撑杆被减面截断形成悬浮端头
      if ((lodKey === 'lod0' || lodKey === 'lod1') && meta.role === 'rotorcraft') {
        const floatingHits = detectExposedFloatingFragments(doc);
        for (const fh of floatingHits) {
          errors.push(
            `${lodKey} hull 存在外露孤立浮块(verts=${fh.verts}, diag=${fh.diag.toFixed(2)}m, gap=${fh.gapM.toFixed(2)}m @ [${fh.center.map(v => v.toFixed(2)).join(',')}])`,
          );
        }
      }
      // 旋翼完整性、尾桨防错吸与主桨毂卡箍残留门禁
      if (lodKey === 'lod0' && meta.role === 'rotorcraft') {
        checkRotorIntegrityGate(doc, meta, errors);
      }
    } catch (e) {
      errors.push(`${lodKey} 解码回读异常: ${String(e.message || e)}`);
    }
  }

  // 检查 LOD 递增单调性与轴心范围
  if (meta.lods.lod1.triangles > meta.lods.lod0.triangles) {
    errors.push(`LOD1 面数(${meta.lods.lod1.triangles}) 大于 LOD0(${meta.lods.lod0.triangles})`);
  }
  if (meta.lods.lod2.triangles > meta.lods.lod1.triangles && meta.lods.lod1.triangles > 350) {
    warnings.push(`LOD2 面数(${meta.lods.lod2.triangles}) 偏高`);
  }
  const bMin = meta.bounds.min, bMax = meta.bounds.max;
  for (const s of meta.slots) {
    if (s.slot === 'hull') continue;
    const [px, py, pz] = s.pivot;
    const margin = 3.0;
    if (
      px < bMin[0] - margin || px > bMax[0] + margin ||
      py < bMin[1] - margin || py > bMax[1] + margin ||
      pz < bMin[2] - margin || pz > bMax[2] + margin
    ) {
      errors.push(`槽位 ${s.slot} 轴心越界: [${px},${py},${pz}]`);
    }
  }

  const passed = errors.length === 0;
  if (passed) passCount += 1;
  else failCount += 1;
  reports.push({id: meta.id, name: meta.name, passed, errors, warnings});
}

const outReport = {
  schema_version: 1,
  checked_at: new Date().toISOString(),
  target_dir: path.relative(ROOT, targetDir).replaceAll('\\', '/'),
  total: metaFiles.length,
  passed: passCount,
  failed: failCount,
  details: reports,
};
fs.writeFileSync(path.join(targetDir, '静态结构校验回执.json'), JSON.stringify(outReport, null, 2), 'utf8');
console.log(`[静态结构校验] 完成: ${passCount}/${metaFiles.length} 通过, ${failCount} 失败`);
for (const r of reports.filter(x => !x.passed)) {
  console.error(`  FAIL ${r.name}: ${r.errors.join(' ; ')}`);
}
if (failCount > 0) process.exit(1);
