import {deriveSpecialUnitCombatProfile, SPECIAL_UNIT_RUNTIME_CAPS} from './特殊战备契约.mjs';

const PROFILE = deriveSpecialUnitCombatProfile();
const LIMITS = PROFILE.residualFire;
const TAU = Math.PI * 2;

function capacity(value, limit) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('火焰池容量须为非负整数');
  return Math.min(value, limit);
}

// 视图与行对象只创建一次。槽位会被复用，跨帧留证须自行复制标量。
export function createResidualFirePool({maxPatches = LIMITS.maxGlobalPatches, maxPerUnit = LIMITS.maxPatchesPerUnit} = {}) {
  const size = capacity(maxPatches, LIMITS.maxGlobalPatches);
  const perUnit = capacity(maxPerUnit, LIMITS.maxPatchesPerUnit);
  const columns = {
    x: new Float64Array(size), y: new Float64Array(size), z: new Float64Array(size),
    radiusM: new Float64Array(size), remainingSec: new Float64Array(size), durationSec: new Float64Array(size),
    dps: new Float64Array(size), slowFactor: new Float64Array(size),
    ownerUnitId: new Int32Array(size), active: new Uint8Array(size),
  };
  const patches = Object.freeze(Array.from({length: size}, (_, i) => {
    const row = {};
    for (const [key, column] of Object.entries(columns)) {
      Object.defineProperty(row, key, {enumerable: true, get: () => column[i]});
    }
    return Object.freeze(row);
  }));
  const sequence = new Float64Array(size);
  let count = 0, cursor = 0, serial = 0;
  const view = Object.freeze({patches, get activeCount() { return count; }});

  function spawnPatch({x, y = 0, z, radiusM = LIMITS.radiusM, durationSec = LIMITS.durationSec,
    dps = LIMITS.dps, slowFactor = LIMITS.slowFactor, ownerUnitId}) {
    if (!size || !perUnit || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) ||
        !Number.isInteger(ownerUnitId) || ownerUnitId <= 0 || ownerUnitId > 0x7fffffff ||
        !Number.isFinite(radiusM) || radiusM <= 0 || !Number.isFinite(durationSec) || durationSec <= 0 ||
        !Number.isFinite(dps) || dps < 0 || !Number.isFinite(slowFactor) || slowFactor < 0 || slowFactor > 1) return -1;
    let free = -1, oldest = -1, owned = 0, firstOwned = -1;
    for (let j = 0; j < size; j++) {
      const i = (cursor + j) % size;
      if (!columns.active[i]) {
        if (free < 0) free = i;
        continue;
      }
      if (oldest < 0 || sequence[i] < sequence[oldest]) oldest = i;
      if (columns.ownerUnitId[i] !== ownerUnitId) continue;
      owned++;
      if (firstOwned < 0 || sequence[i] < sequence[firstOwned]) firstOwned = i;
    }
    const slot = owned >= perUnit ? firstOwned : free >= 0 ? free : oldest;
    if (slot < 0) return -1;
    if (!columns.active[slot]) count++;
    columns.active[slot] = 1;
    columns.ownerUnitId[slot] = ownerUnitId;
    columns.x[slot] = x;
    columns.y[slot] = y;
    columns.z[slot] = z;
    columns.radiusM[slot] = radiusM;
    columns.remainingSec[slot] = columns.durationSec[slot] = durationSec;
    columns.dps[slot] = dps;
    columns.slowFactor[slot] = slowFactor;
    sequence[slot] = ++serial;
    cursor = (slot + 1) % size;
    return slot;
  }

  // 先用步初视图结算伤害，再推进一次寿命，表现层不推进共享池。
  function step(dt) {
    if (count && Number.isFinite(dt) && dt > 0) {
      for (let i = 0; i < size; i++) {
        if (!columns.active[i]) continue;
        if ((columns.remainingSec[i] -= dt) > 1e-9) continue;
        columns.remainingSec[i] = columns.active[i] = 0;
        count--;
      }
    }
    return view;
  }

  function clear() {
    columns.active.fill(0);
    columns.remainingSec.fill(0);
    count = cursor = serial = 0;
  }
  return Object.freeze({spawnPatch, step, clear, view, get activeCount() { return count; }});
}

// 三批普通混合，避免多层叠加把炽白核心推过 Bloom 阈值。每个流槽代表一对喷口。
export function createFlamethrowerVfxSystem({THREE, scene, maxStreams = 12, maxPatches = LIMITS.maxGlobalPatches,
  sampleTerrainY = null, residualPool = null}) {
  const streamCount = capacity(maxStreams, 12);
  const patchCount = capacity(maxPatches, LIMITS.maxGlobalPatches);
  const pulses = SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField;
  const segments = 18;
  const streams = Array.from({length: streamCount}, () => ({
    active: false, x: 0, y: 0, z: 0, yaw: 0, range: 0, spread: 0, age: 0,
  }));
  const bursts = Array.from({length: pulses}, () => ({x: 0, y: 0, z: 0, r: 0, age: 1}));
  let nextBurst = 0, time = 0, disposed = false;
  const matrix = new THREE.Matrix4(), color = new THREE.Color();
  function batch(name, geometry, limit, opacity) {
    const material = new THREE.MeshBasicMaterial({transparent: opacity < 1, opacity, depthWrite: opacity === 1});
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, limit));
    mesh.name = name;
    mesh.frustumCulled = mesh.visible = false;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, color);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    return mesh;
  }
  const core = batch('ZY04-火芯与火星', new THREE.OctahedronGeometry(1), streamCount * segments * 2 + patchCount * 8 + pulses, 1);
  const cloud = batch('ZY04-外焰与烟', new THREE.IcosahedronGeometry(1), streamCount * (segments + 4) * 2 + patchCount * 4 + pulses * 7, 0.58);
  const marks = batch('ZY04-焦痕', new THREE.RingGeometry(0.08, 1, 16).rotateX(-Math.PI / 2), patchCount, 0.64);
  marks.renderOrder = 1;
  cloud.renderOrder = 2;
  const meshes = [core, cloud, marks];

  function put(mesh, x, y, z, w, h, length, yaw, r, g, b) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    matrix.set(c*w, 0, s*length, x, 0, h, 0, y, -s*w, 0, c*length, z, 0, 0, 0, 1);
    color.setRGB(Math.min(1.18, r), Math.min(1.18, g), Math.min(1.18, b));
    mesh.setMatrixAt(mesh.count, matrix);
    mesh.setColorAt(mesh.count++, color);
  }

  function setStream(slot, x, y, z, yawRad, rangeM = PROFILE.flamethrower.rangeM,
    halfAngle = PROFILE.flamethrower.coneHalfAngleRad) {
    const stream = streams[slot];
    if (disposed || !stream || !Number.isFinite(x + y + z + yawRad + rangeM + halfAngle) || rangeM <= 0) return false;
    if (!stream.active) stream.age = 0;
    stream.active = true;
    stream.x = x;
    stream.y = y;
    stream.z = z;
    stream.yaw = yawRad;
    stream.range = rangeM;
    stream.spread = halfAngle;
    return true;
  }

  function stopStream(slot) {
    if (streams[slot]) streams[slot].active = false;
  }

  function triggerCookOffFx(x, y, z, radiusM) {
    if (disposed || !Number.isFinite(x + y + z + radiusM) || radiusM <= 0) return;
    const burst = bursts[nextBurst];
    nextBurst = (nextBurst + 1) % pulses;
    burst.x = x;
    burst.y = y;
    burst.z = z;
    burst.r = radiusM;
    burst.age = 0;
  }

  function ground(x, z, fallback) {
    const h = sampleTerrainY?.(x, z);
    return Number.isFinite(h) ? h : fallback;
  }

  function drawJet(stream, side) {
    const yaw = stream.yaw, sin = Math.sin(yaw), cos = Math.cos(yaw);
    const ox = stream.x + side * cos * 0.43, oz = stream.z - side * sin * 0.43;
    const phase = time * 22 + side * 1.7;
    const front = Math.min(1, stream.age * 5);
    const stride = stream.range / segments;
    for (let i = 0; i < segments + 4; i++) {
      const t = (i + 0.5 + 0.3 * Math.sin(phase - i)) / segments;
      if (t > front && front < 1) break;
      const smoke = i >= segments;
      const a = yaw + side * stream.spread * (0.18 + 0.36 * t + 0.17 * Math.sin(time * 6 - t * 3));
      const d = t * stream.range;
      const x = ox + Math.sin(a) * d, z = oz + Math.cos(a) * d;
      const wave = Math.sin(phase - 9 * t);
      const y = Math.max(ground(x, z, stream.y - 1) + 0.32,
        stream.y + 0.65 * Math.sin(t * Math.PI) + wave * t * 0.27 - 0.6 * t);
      if (smoke) {
        const u = (i - segments + 1) / 4, r = 0.5 + u * 0.7;
        put(cloud, x, y + 3 * u + wave * 0.3, z, r, r, r, a, 0.055, 0.046, 0.041);
        continue;
      }
      const w = (0.1 + 1.55 * t) * (1 + 0.14 * wave) * Math.min(1, (1 - t) * 5);
      put(core, x, y, z, w * 0.62, w * 0.64, stride * 0.85, a, 1.18, 1.05 - t * 0.75, 0.52 * (1 - t));
      put(cloud, x, y, z, w * 1.48, w, stride, a, 1.12 - t * 0.3, 0.32 - t * 0.25, 0.012);
    }
  }

  function drawPatch(p, index) {
    const radius = p.radiusM * Math.min(1, p.remainingSec / p.durationSec * 4);
    put(marks, p.x, ground(p.x, p.z, p.y) + 0.055, p.z, radius, 1, radius, 0, 0.055, 0.032, 0.023);
    for (let j = 0; j < 4; j++) {
      const angle = index * 2.4 + j * 1.57, d = radius * (0.28 + j * 0.14);
      const x = p.x + Math.cos(angle) * d, z = p.z + Math.sin(angle) * d;
      const y = ground(x, z, p.y);
      const h = radius * (0.18 + 0.07 * Math.sin(time * 17 + angle));
      put(cloud, x, y + h * 0.55, z, h, h, h, angle, 0.94, 0.12, 0.008);
      put(core, x, y + h, z, h * 0.42, h, h * 0.4, angle, 1.16, 0.62, 0.049);
      const u = (time * 1.35 + angle) % 1, size = 0.065 * (1 - u);
      put(core, x + u * 0.38, y + h + u * 1.9, z, size, size * 2.5, size, 0, 1.18, 0.44, 0.06);
    }
  }

  function step(dt, pool = residualPool) {
    if (disposed) return;
    dt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    time += dt;
    core.count = cloud.count = marks.count = 0;
    for (let i = 0; i < streamCount; i++) {
      const stream = streams[i];
      if (!stream.active) continue;
      stream.age += dt;
      drawJet(stream, -1);
      drawJet(stream, 1);
    }
    const view = pool?.view ?? pool;
    if (view?.activeCount) {
      for (let i = 0; i < view.patches.length && marks.count < patchCount; i++) {
        const p = view.patches[i];
        if (p.active) drawPatch(p, i);
      }
    }
    for (let i = 0; i < pulses; i++) {
      const b = bursts[i];
      if (b.age >= 1 || (b.age += dt / 0.72) >= 1) continue;
      const t = b.age, r = b.r * Math.sin(Math.PI * Math.sqrt(t)) * 0.48;
      const y = b.y + b.r * (0.12 + 0.45 * t);
      put(core, b.x, y, b.z, r, r, r, 0, 1.18, 1.1 - t, 0.48 * (1 - t));
      for (let j = 0; j < 7; j++) {
        const a = TAU * j / 7;
        put(cloud, b.x + r * Math.cos(a), y + 0.36 * r * Math.sin(a * 3), b.z + r * Math.sin(a),
          r * 0.85, r, r, a, 1.16 - t, 0.42 * (1 - t), 0.024);
      }
    }
    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
  return {setStream, stopStream, triggerCookOffFx, step, dispose};
}
