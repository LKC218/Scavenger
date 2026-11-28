import * as THREE from 'three';
import {prepareClip, writeClipSample} from './归档与姿态契约.mjs';
import {createZombieMaterial} from './丧尸风格化材质.mjs';

const SPACING = 3.4;

function makeBatch(asset, capacity, envMap) {
  const geometry = asset.geometry.clone();
  const poseRows = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const hitFlash = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aPoseRows', poseRows);
  geometry.setAttribute('aHitFlash', hitFlash);
  const style = createZombieMaterial(asset, envMap);
  const mesh = new THREE.InstancedMesh(geometry, style.material, capacity);
  mesh.name = `${asset.role.id}:lod${asset.level}`;
  mesh.count = 0;
  mesh.visible = false;
  // 默认静姿包围盒不能覆盖整段动作，检视台固定绘制可见编队。
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return {mesh, style, poseRows, hitFlash, capacity};
}

function dropBatch(batch) {
  if (!batch) return;
  batch.mesh.removeFromParent();
  batch.mesh.dispose();
  batch.mesh.geometry.dispose();
  batch.style.dispose();
}

function populationByRole(roles, total, weights) {
  const fractions = roles.map(({role}) => {
    const weight = weights?.[role.id];
    return Number.isFinite(weight) && weight > 0 ? weight : 0;
  });
  const max = Math.max(...fractions);
  const shares = max ? fractions.map(weight => weight / max) : fractions.fill(1);
  const sum = shares.reduce((all, share) => all + share, 0);
  const quotas = shares.map(share => total * (share / sum));
  const counts = quotas.map(Math.floor);
  let unused = total - counts.reduce((all, count) => all + count, 0);
  const remainderOrder = quotas.map((_, index) => index)
    .sort((a, b) => (quotas[b] - counts[b]) - (quotas[a] - counts[a]) || a - b);
  for (const index of remainderOrder) {
    if (unused-- <= 0) break;
    counts[index]++;
  }
  return counts;
}

export class ZombieInstancedRenderer {
  constructor(scene, loader, {envMap} = {}) {
    this.scene = scene;
    this.loader = loader;
    this.envMap = envMap;
    this.roles = [];
    this.byId = new Map();
    this.matrix = new THREE.Matrix4();
    this.clipId = 'idle';
    this.startedAt = 0;
    this.disposed = false;
  }

  initialize() {
    if (this.disposed) throw new Error('丧尸实例渲染器已释放');
    this.initialization ??= this.initializeCore();
    return this.initialization;
  }

  async initializeCore() {
    const index = await this.loader.loadCore();
    if (this.disposed) return;
    const results = await Promise.allSettled(index.roles.map(role => this.loader.acquire(role.id, 2)));
    const failure = results.find(row => row.status === 'rejected');
    if (failure || this.disposed) {
      for (const row of results) if (row.status === 'fulfilled') row.value.release();
      if (failure && !this.disposed) throw failure.reason;
      return;
    }
    for (const {value: lease} of results) {
      const {asset} = lease;
      const role = asset.role;
      const clips = new Map(role.clips.map(clip => [clip.id, prepareClip(clip)]));
      const state = {
        role, clips, clip: clips.get('idle'), phases: new Float32Array(0), count: 0,
        coreLease: lease, core: null, detailLease: null, detail: null, detailRequest: 0,
      };
      this.roles.push(state);
      this.byId.set(role.id, state);
    }
    this.setClip(this.clipId, this.startedAt);
  }

  ensureCapacity(state, count) {
    if (state.core?.capacity >= count) return;
    const capacity = Math.max(1, 2 ** Math.ceil(Math.log2(Math.max(1, count))));
    const oldCore = state.core;
    const oldDetail = state.detail;
    const core = makeBatch(state.coreLease.asset, capacity, this.envMap);
    let detail = null;
    try {
      if (state.detailLease) detail = makeBatch(state.detailLease.asset, capacity, this.envMap);
    } catch (error) {
      dropBatch(core);
      throw error;
    }
    if (oldCore) core.hitFlash.array.set(oldCore.hitFlash.array);
    if (detail) detail.hitFlash.array.set(core.hitFlash.array);
    this.scene.add(core.mesh);
    if (detail) this.scene.add(detail.mesh);
    dropBatch(oldCore);
    dropBatch(oldDetail);
    state.core = core;
    state.detail = detail;
    state.phases = new Float32Array(capacity);
    for (let i = 1; i < capacity; i++) {
      // 第一个实例始终从首姿态起播，其余实例以稳定角色相位错开。
      const seed = Math.imul(i, 0x9e3779b1) ^ Math.imul(this.roles.indexOf(state) + 1, 0x85ebca6b);
      state.phases[i] = (seed >>> 0) / 0x100000000;
    }
  }

  setPopulation(total, weights) {
    if (this.disposed || this.roles.length === 0) return {width: 0, depth: 0};
    if (!Number.isSafeInteger(total) || total < 0) throw new RangeError('丧尸数量必须为非负整数');
    const counts = populationByRole(this.roles, total, weights);
    const columns = Math.min(total, Math.ceil(Math.sqrt(total * 1.5)));
    const rows = Math.ceil(total / Math.max(1, columns));
    const width = Math.max(0, columns - 1) * SPACING;
    const depth = Math.max(0, rows - 1) * SPACING;
    const written = new Uint32Array(counts.length);
    for (let i = 0; i < counts.length; i++) {
      const state = this.roles[i];
      this.ensureCapacity(state, counts[i]);
      state.count = counts[i];
    }
    let position = 0;
    while (position < total) {
      for (let i = 0; i < counts.length; i++) {
        if (written[i] === counts[i]) continue;
        const state = this.roles[i];
        const column = position % columns;
        const row = Math.floor(position / columns);
        const rowWidth = (Math.min(columns, total - row * columns) - 1) * SPACING;
        this.matrix.makeTranslation(column * SPACING - rowWidth / 2, 0, row * SPACING - depth / 2);
        state.core.mesh.setMatrixAt(written[i], this.matrix);
        if (state.detail) state.detail.mesh.setMatrixAt(written[i], this.matrix);
        written[i]++;
        position++;
      }
    }
    for (const state of this.roles) {
      state.core.mesh.instanceMatrix.needsUpdate = true;
      if (state.detail) state.detail.mesh.instanceMatrix.needsUpdate = true;
      this.updateVisibility(state);
    }
    return {width, depth};
  }

  updateVisibility(state) {
    if (!state.core) return;
    const visible = state.detail || state.core;
    state.core.mesh.visible = visible === state.core && state.count > 0;
    state.core.mesh.count = state.count;
    if (state.detail) {
      state.detail.mesh.visible = state.count > 0;
      state.detail.mesh.count = state.count;
    }
  }

  async setRoleDetail(roleId, enabled) {
    const state = this.byId.get(roleId);
    if (!state || this.disposed) return false;
    const request = ++state.detailRequest;
    if (!enabled) {
      this.releaseDetail(state);
      this.updateVisibility(state);
      return true;
    }
    if (state.detail) return true;
    const lease = await this.loader.acquire(roleId, 1);
    if (this.disposed || request !== state.detailRequest) {
      lease.release();
      return false;
    }
    try {
      this.ensureCapacity(state, state.count);
      const detail = makeBatch(lease.asset, state.core.capacity, this.envMap);
      detail.mesh.instanceMatrix.array.set(state.core.mesh.instanceMatrix.array);
      detail.mesh.instanceMatrix.needsUpdate = true;
      detail.hitFlash.array.set(state.core.hitFlash.array);
      state.detail = detail;
      state.detailLease = lease;
      this.scene.add(detail.mesh);
      this.updateVisibility(state);
      return true;
    } catch (error) {
      lease.release();
      throw error;
    }
  }

  releaseDetail(state) {
    dropBatch(state.detail);
    state.detailLease?.release();
    state.detail = null;
    state.detailLease = null;
  }

  setClip(clipId, now) {
    this.clipId = clipId;
    this.startedAt = now;
    for (const state of this.roles) {
      const {aliases} = state.role;
      const resolved = Object.hasOwn(aliases, clipId) ? aliases[clipId] : clipId;
      state.clip = state.clips.get(resolved) || state.clips.get('idle');
    }
  }

  setHitFlash(roleId, instance, value) {
    const state = this.byId.get(roleId);
    if (!state?.core || !Number.isInteger(instance) || instance < 0 || instance >= state.count || !Number.isFinite(value)) return;
    const strength = Math.max(0, Math.min(value, 1));
    state.core.hitFlash.setX(instance, strength);
    state.core.hitFlash.needsUpdate = true;
    if (state.detail) {
      state.detail.hitFlash.setX(instance, strength);
      state.detail.hitFlash.needsUpdate = true;
    }
  }

  update(now) {
    const elapsed = now - this.startedAt;
    // 帧循环只改已有缓冲区，角色与片段切换在控制路径处理。
    for (let role = 0; role < this.roles.length; role++) {
      const state = this.roles[role];
      if (!state.count) continue;
      const batch = state.detail || state.core;
      const {clip, phases} = state;
      const values = batch.poseRows.array;
      for (let i = 0; i < state.count; i++) {
        const offset = phases[i] * clip.duration;
        const time = clip.loop ? elapsed + offset : elapsed - offset * 0.1;
        writeClipSample(clip, time, values, i * 3);
      }
      batch.poseRows.needsUpdate = true;
    }
  }

  snapshot() {
    let activeBatches = 0;
    let lod1 = 0;
    let lod2 = 0;
    for (const state of this.roles) {
      if (!state.count) continue;
      activeBatches++;
      if (state.detail) lod1 += state.count;
      else lod2 += state.count;
    }
    return {activeBatches, lodCounts: {lod1, lod2}};
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const state of this.roles) {
      this.releaseDetail(state);
      dropBatch(state.core);
      state.coreLease.release();
    }
    this.roles.length = 0;
    this.byId.clear();
  }
}
