import { tacticalHardpoints } from './战术支援武器工厂.mjs';

// 生产归档的机体、挂载和挂架合并在 hull 中。按原生米制坐标识别整件，
// 即使翼梁或炮舱的局部落在包围盒内，也不得把它的三角面切开。
function filterBakedStores(T, mesh, hull, bounds, stations, replaceWingAdapters) {
  const geometry = mesh.geometry;
  const pos = geometry?.getAttribute('position'), index = geometry?.index?.array;
  if (!index || !pos || !(pos.array instanceof Int16Array)) return null;
  const material = mesh.material?.name || '';
  const exterior = material === 'm_ext_1';
  const merged = material === 'lod2_vertex_color';
  if (!exterior && !merged && !material.endsWith('_atlas') && !material.startsWith('m_glass')) return null;
  // 部分机型把联装座和旧弹体合并到 m_ext_1。其他机型保留该材质的翼下件。
  const boxes = exterior && !replaceWingAdapters ? bounds.filter(b => b[0] === 0) : bounds;
  if (!boxes.length) return null;
  const local = new T.Matrix4();
  for (let node = mesh; node && node !== hull.parent; node = node.parent) {
    if (node.matrixAutoUpdate) node.updateMatrix();
    local.premultiply(node.matrix);
  }
  const parent = new Int32Array(pos.count);
  const station = new Int8Array(pos.count);
  const find = i => {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const join = (i, j) => {
    const a = find(i), b = find(j);
    parent[b] = a;
    if (station[a] !== station[b]) station[a] = 0;
  };
  // 顶点在 UV 接缝和硬边处重复。按归档的三个有符号 16 位坐标精确合并，避免切掉机身细节。
  const seen = new Map();
  const point = new T.Vector3();
  const stride = pos.data?.stride ?? pos.itemSize, offset = pos.offset ?? 0;
  for (let i = 0; i < pos.count; i++) {
    const k = i * stride + offset;
    const key = (pos.array[k] * 65536 + pos.array[k + 1]) * 65536 + pos.array[k + 2];
    const previous = seen.get(key);
    if (previous !== undefined) { parent[i] = previous; continue; }
    seen.set(key, i);
    parent[i] = i;
    const { x, y, z } = point.fromBufferAttribute(pos, i).applyMatrix4(local);
    for (const box of boxes) {
      if (Math.abs(x) < box[0] || Math.abs(x) > box[1] || y < box[2] || y > box[3] || z < box[4] || z > box[5]) continue;
      station[i] = (bounds.indexOf(box) + 1) * (box[0] && x < 0 ? -1 : 1);
      break;
    }
  }
  for (let i = 0; i < index.length; i += 3) {
    join(index[i], index[i + 1]);
    join(index[i], index[i + 2]);
  }
  const keep = [];
  for (let i = 0; i < index.length; i += 3) {
    const group = station[find(index[i])];
    if (group) stations.add(group);
    else keep.push(index[i], index[i + 1], index[i + 2]);
  }
  return keep.length < index.length ? geometry.clone().setIndex(keep) : null;
}

function hideStock(T, rig, hardpoints) {
  const stock = [], modified = [], replacements = new Map(), stations = new Set();
  const { stockPylonPrefixes: prefixes, stockPylonBounds: bounds } = hardpoints;
  if (prefixes?.length) rig.rigBodyGroup.traverse(node => {
    if (node.visible && prefixes.some(prefix => node.name?.startsWith(prefix))) {
      stock.push(node);
      node.visible = false;
    }
  });
  let hiddenTriangles = 0;
  const hull = rig.hull;
  if (!stock.length && bounds?.length && hull?.name === 'hull') {
    hull.traverse(mesh => {
      if (!mesh.isMesh || mesh.userData.isStylizedOutline || replacements.has(mesh.geometry)) return;
      const filtered = filterBakedStores(T, mesh, hull, bounds, stations, hardpoints.replaceWingAdapters);
      if (!filtered) return;
      hiddenTriangles += (mesh.geometry.index.count - filtered.index.count) / 3;
      replacements.set(mesh.geometry, filtered);
    });
    // 描边与主网格共用替换索引，不修改加载器缓存或其他架次。
    hull.traverse(mesh => {
      const filtered = replacements.get(mesh.geometry);
      if (!filtered) return;
      modified.push([mesh, mesh.geometry]);
      mesh.geometry = filtered;
    });
  }
  return {
    hiddenStock: stock.length + stations.size, hiddenTriangles,
    restore() {
      for (const node of stock) node.visible = true;
      for (const [mesh, original] of modified) mesh.geometry = original;
      for (const geometry of replacements.values()) geometry.dispose();
    },
  };
}

export function buildTacticalDisplayPylons(THREE, rig, slug) {
  const hardpoints = tacticalHardpoints(slug);
  return hardpoints ? buildFixedWingPylonVisuals(THREE, { rig }, { hardpoints }) : null;
}

// 四个独立管口合到一个网格。打空后吊舱及管口留在机上。
function zuniFace(THREE) {
  const points = [];
  for (const x of [-0.087, 0.087]) for (const y of [-0.087, 0.087]) {
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, b = a + Math.PI / 4;
      points.push(x, y, 0, x + 0.072 * Math.cos(a), y + 0.072 * Math.sin(a), 0,
        x + 0.072 * Math.cos(b), y + 0.072 * Math.sin(b), 0);
    }
  }
  const face = new THREE.BufferGeometry();
  face.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  face.computeVertexNormals();
  return face;
}

function buildExternalStores(THREE, spec, root, itemsByIndex) {
  const prefixes = spec.hardpoints.stockPylonPrefixes;
  const outlineMat = new THREE.MeshBasicMaterial({ color: 0x161a1d, side: THREE.BackSide });
  const makeOutlined = (geo, mat) => {
    const g = new THREE.Group();
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    const o = new THREE.Mesh(geo, outlineMat);
    o.scale.setScalar(1.09);
    o.userData.isStylizedOutline = true;
    o.castShadow = false;
    o.receiveShadow = false;
    o.renderOrder = -1;
    g.add(m, o);
    return g;
  };

  const matAgm = new THREE.MeshStandardMaterial({ color: 0xd9dde0, roughness: 0.55, metalness: 0.15 });
  const matSeeker = new THREE.MeshStandardMaterial({ color: 0x1a1e22, roughness: 0.25, metalness: 0.6 });
  const matBomb = new THREE.MeshStandardMaterial({ color: 0x4b5542, roughness: 0.68, metalness: 0.2 });
  const matYellowBand = new THREE.MeshStandardMaterial({ color: 0xe3b838, roughness: 0.45, metalness: 0.1 });
  const matPod = new THREE.MeshStandardMaterial({ color: 0x626b70, roughness: 0.6, metalness: 0.35 });
  const matEcm = new THREE.MeshStandardMaterial({ color: 0x525b61, roughness: 0.55, metalness: 0.3 });

  const agmBodyGeo = new THREE.CylinderGeometry(0.14, 0.15, 2.35, 8); agmBodyGeo.rotateX(Math.PI / 2);
  const agmNoseGeo = new THREE.SphereGeometry(0.14, 8, 6);
  const agmFinGeo = new THREE.BoxGeometry(0.72, 0.04, 0.55);
  const bombBodyGeo = new THREE.CylinderGeometry(0.21, 0.22, 2.75, 8); bombBodyGeo.rotateX(Math.PI / 2);
  const bombNoseGeo = new THREE.ConeGeometry(0.21, 0.72, 8); bombNoseGeo.rotateX(Math.PI / 2);
  const bombBandGeo = new THREE.CylinderGeometry(0.228, 0.228, 0.16, 8); bombBandGeo.rotateX(Math.PI / 2);
  const bombTailGeo = new THREE.BoxGeometry(0.68, 0.04, 0.52);
  const podGeo = new THREE.CylinderGeometry(0.23, 0.23, 1.85, 10); podGeo.rotateX(Math.PI / 2);
  const ecmGeo = new THREE.BoxGeometry(0.42, 0.36, 2.45);
  const { adapters } = spec.hardpoints;
  const adapterGeo = adapters ? new THREE.BoxGeometry(...adapters.size) : null;
  for (const pos of adapters?.positions ?? []) {
    const adapter = new THREE.Mesh(adapterGeo, matPod);
    adapter.name = 'pylon_adapter';
    adapter.position.set(...pos);
    adapter.castShadow = true;
    root.add(adapter);
  }

  const tubeFace = spec.hardpoints.pylons.some(p => p.ordnanceType === 'zuni_pod') ? zuniFace(THREE) : null;
  for (const p of spec.hardpoints.pylons) {
    if (p.internal) continue;
    const holder = itemsByIndex.get(p.index);
    if (p.ordnanceType === 'agm65') {
      const body = makeOutlined(agmBodyGeo, matAgm);
      const nose = new THREE.Mesh(agmNoseGeo, matSeeker); nose.position.z = 1.18;
      const finH = new THREE.Mesh(agmFinGeo, matAgm); finH.position.z = -0.78;
      const finV = new THREE.Mesh(agmFinGeo, matAgm); finV.rotation.z = Math.PI / 2; finV.position.z = -0.78;
      holder.add(body, nose, finH, finV);
    } else if (['gbu31', 'mk82se', 'mk84', 'gbu54', 'gbu55', 'gbu56'].includes(p.ordnanceType)) {
      const body = makeOutlined(bombBodyGeo, matBomb);
      const nose = makeOutlined(bombNoseGeo, matBomb); nose.position.z = 1.72;
      const band = new THREE.Mesh(bombBandGeo, matYellowBand); band.position.z = 0.85;
      const finH = new THREE.Mesh(bombTailGeo, matBomb); finH.position.z = -1.15;
      const finV = new THREE.Mesh(bombTailGeo, matBomb); finV.rotation.z = Math.PI / 2; finV.position.z = -1.15;
      holder.add(body, nose, band, finH, finV);
      if (['gbu54', 'gbu55', 'gbu56'].includes(p.ordnanceType)) {
        const seeker = new THREE.Mesh(agmNoseGeo, matSeeker);
        seeker.position.z = 2;
        const fin = new THREE.Mesh(agmFinGeo, matBomb);
        fin.position.z = 1;
        holder.add(seeker, fin);
      } else if (p.ordnanceType === 'mk82se') {
        const brake = new THREE.Mesh(bombBandGeo, matSeeker);
        brake.position.z = -1.22;
        holder.add(brake);
      }
      if (p.ordnanceType === 'gbu55') {
        holder.scale.set(0.8, 0.8, 0.88);
        finH.rotation.z = Math.PI / 4;
        finV.rotation.z = -Math.PI / 4;
      } else if (p.ordnanceType === 'mk84' || p.ordnanceType === 'gbu56') {
        finH.rotation.z = Math.PI / 4;
        finV.rotation.z = -Math.PI / 4;
      } else if (prefixes) holder.scale.set(0.6, 0.6, 0.72);
    } else if (p.ordnanceType === 'zuni_pod') {
      const tube = makeOutlined(podGeo, matPod);
      tube.scale.z = 2.97 / 1.85;
      tube.children[1].scale.z = 1.001;
      const face = new THREE.Mesh(tubeFace, matSeeker);
      face.position.z = 1.493;
      holder.add(tube, face);
    } else if (p.ordnanceType === 'rocket_pod') {
      const pod = makeOutlined(podGeo, matPod);
      const cap = new THREE.Mesh(agmNoseGeo, matSeeker); cap.scale.set(1.4, 1.4, 0.3); cap.position.z = 0.93;
      holder.add(pod, cap);
      if (prefixes) holder.scale.set(0.77, 0.77, 1);
    } else if (p.ordnanceType === 'pod') {
      const eye = new THREE.Mesh(agmNoseGeo, matSeeker);
      eye.position.z = 0.95;
      holder.add(makeOutlined(podGeo, matEcm), eye);
    } else {
      holder.add(makeOutlined(ecmGeo, matEcm));
    }
  }
  return () => {
    tubeFace?.dispose();
    adapterGeo?.dispose();
    for (const g of [agmBodyGeo, agmNoseGeo, agmFinGeo, bombBodyGeo, bombNoseGeo, bombBandGeo, bombTailGeo, podGeo, ecmGeo]) g.dispose();
    for (const m of [outlineMat, matAgm, matSeeker, matBomb, matYellowBand, matPod, matEcm]) m.dispose();
  };
}

/**
 * 构建紧贴机身 rigBodyGroup 的外挂挂架实装弹体（支持随发射可见隐藏与 Live PiP 观察）。
 */
export function buildFixedWingPylonVisuals(THREE, unit, spec) {
  if (!THREE || !unit?.rig?.rigBodyGroup || !spec?.hardpoints?.pylons?.length) return null;
  const existing = unit.rig.rigBodyGroup.getObjectByName?.('fixed_wing_pylons_root');
  if (existing) {
    existing.userData?.disposePylons?.();
    existing.removeFromParent();
  }

  // 原库默认装配与本次出动构型可能不同，只操作当前实例的挂载节点。
  let stock = hideStock(THREE, unit.rig, spec.hardpoints);
  const root = new THREE.Group();
  root.name = 'fixed_wing_pylons_root';
  const itemsByIndex = new Map();
  for (const p of spec.hardpoints.pylons) {
    const holder = new THREE.Group();
    holder.name = `pylon_${p.index}_${p.ordnanceType}`;
    holder.position.set(p.pos[0], p.pos[1], p.pos[2]);
    // 内置弹只用空节点记录装填与离架，换模后仍由同一索引管理，绝不绘制机外挂弹。
    holder.userData.internal = !!p.internal;
    root.add(holder);
    itemsByIndex.set(p.index, holder);
  }
  const releaseStores = spec.hardpoints.pylons.some(p => !p.internal)
    ? buildExternalStores(THREE, spec, root, itemsByIndex) : null;
  unit.rig.rigBodyGroup.add(root);
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    stock.restore();
    root.removeFromParent();
    releaseStores?.();
  };
  root.userData.disposePylons = dispose;
  root.userData.bindStock = rig => {
    if (disposed) return;
    stock.restore();
    stock = hideStock(THREE, rig, spec.hardpoints);
  };
  return {
    root,
    itemsByIndex,
    get hiddenStock() { return stock.hiddenStock; },
    get hiddenTriangles() { return stock.hiddenTriangles; },
    snapshot() {
      const mounts = spec.hardpoints.pylons.filter(p => p.ordnanceType !== 'pod' && itemsByIndex.get(p.index)?.visible).length;
      return { hiddenStock: stock.hiddenStock, hiddenTriangles: stock.hiddenTriangles, mounts };
    },
    setPylonVisible(index, visible) {
      const node = itemsByIndex.get(index);
      if (node) node.visible = Boolean(visible);
    },
    resetAllVisible() {
      for (const node of itemsByIndex.values()) node.visible = true;
    },
    dispose,
  };
}
