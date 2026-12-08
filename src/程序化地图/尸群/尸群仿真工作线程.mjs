/**
 * Scavenger 万人尸海 Web Worker 异步仿真引擎与零拷贝桥接层（SCAV-50 · M3）。
 *
 * 双重角色（单文件 KISS 设计）：
 * 1. 当作为 Web Worker 入口加载（`new Worker(new URL('./尸群仿真工作线程.mjs', import.meta.url), { type: 'module' })`）时，
 *    在后台线程运行完整 `createHordeEngine`，通过 Transferable 乒乓缓冲零拷贝回传紧凑 SoA 位姿快照；
 * 2. 当在主线程导入 `createHordeWorkerClient` 时，提供简洁异步桥接与不支持 Worker 时的自动降级状态查询。
 */

import {
  FIXED_DT,
  createHordeClusterBuffer,
  createHordeState,
  validateHordeConfig,
} from './尸群契约.mjs';
import { createHordeEngine } from './流场与行为引擎.mjs';

const IS_WORKER_SCOPE = typeof self !== 'undefined' && typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope;

if (IS_WORKER_SCOPE) {
  let engine = null;
  let state = null;
  let clusters = null;
  let hf = null;
  let obbList = [];

  function sampleHfHeight(x, z) {
    if (!hf || !hf.qGrid) return 10;
    const { width, height, minX, minZ, stepX, stepZ, minH, scaleH, qGrid } = hf;
    const px = (x - minX) / stepX;
    const pz = (z - minZ) / stepZ;
    if (px < 0 || pz < 0 || px > width - 1 || pz > height - 1) return 10;
    const ix = Math.min(width - 2, Math.floor(px));
    const iz = Math.min(height - 2, Math.floor(pz));
    const ax = px - ix;
    const az = pz - iz;
    const i00 = iz * width + ix;
    const q00 = qGrid[i00], q10 = qGrid[i00 + 1], q01 = qGrid[i00 + width], q11 = qGrid[i00 + width + 1];
    if (q00 === 65535 || q10 === 65535 || q01 === 65535 || q11 === 65535) return 10;
    const h00 = minH + q00 * scaleH, h10 = minH + q10 * scaleH;
    const h01 = minH + q01 * scaleH, h11 = minH + q11 * scaleH;
    return (h00 * (1 - ax) + h10 * ax) * (1 - az) + (h01 * (1 - ax) + h11 * ax) * az;
  }

  function packSnapshot(recycleBuf = null) {
    const count = state ? state.count : 0;
    // 每个实体打包 20 字节：x, y, z, yaw (4×f32=16B) + flags, clipCode, behavior, roleIdx (4×u8=4B)
    const byteLen = Math.max(20, count * 20);
    const buf = (recycleBuf && recycleBuf.byteLength >= byteLen) ? recycleBuf : new ArrayBuffer(byteLen);
    const f32 = new Float32Array(buf, 0, count * 4);
    const u8 = new Uint8Array(buf, count * 16, count * 4);
    const { x, y, z, yaw, flags, clipCode, state: beh, roleIdx } = state;
    for (let i = 0; i < count; i++) {
      const f = i * 4;
      f32[f] = x[i];
      f32[f + 1] = y[i];
      f32[f + 2] = z[i];
      f32[f + 3] = yaw[i];
      u8[f] = flags[i];
      u8[f + 1] = clipCode[i];
      u8[f + 2] = beh[i];
      u8[f + 3] = roleIdx[i];
    }
    return buf;
  }

  self.onmessage = (ev) => {
    const msg = ev.data || {};
    const { type, reqId } = msg;
    try {
      if (type === 'init') {
        engine?.dispose();
        const cfg = validateHordeConfig(msg.config || {});
        state = createHordeState(cfg);
        clusters = createHordeClusterBuffer(cfg.maxClusters);
        hf = msg.heightfield || null;
        obbList = Array.isArray(msg.obbs) ? msg.obbs : [];
        engine = createHordeEngine({
          state,
          clusters,
          config: cfg,
          environment: {
            heightAt: sampleHfHeight,
            getObbsInBounds: () => obbList,
          },
        });
        self.postMessage({ type: 'ack', reqId, ok: true, capacity: cfg.capacity });
        return;
      }
      if (!engine) {
        self.postMessage({ type: 'ack', reqId, ok: false, error: 'worker engine not initialized' });
        return;
      }
      if (type === 'spawn') {
        const res = engine.initPreset(msg.options || {});
        const buf = packSnapshot(msg.recycleBuf);
        self.postMessage({
          type: 'frame',
          reqId,
          count: state.count,
          aliveCount: state.aliveCount,
          tick: state.tick,
          simTimeSec: state.simTimeSec,
          lastStepMs: engine.getStats().lastStepMs,
          spawnRes: res,
          buffer: buf,
        }, [buf]);
        return;
      }
      if (type === 'sound') {
        const ok = engine.emitSound(msg.event);
        self.postMessage({ type: 'ack', reqId, ok });
        return;
      }
      if (type === 'syncMudCraters') {
        const count = engine.syncMudCraters ? engine.syncMudCraters(msg.data, msg.count | 0, msg.version ?? -1) : 0;
        self.postMessage({ type: 'ack', reqId, ok: true, count });
        return;
      }
      if (type === 'step') {
        const steps = Math.max(1, Math.min(8, msg.steps | 0));
        let sumMs = 0;
        for (let s = 0; s < steps; s++) {
          engine.step(FIXED_DT, (state.tick + 1) * FIXED_DT);
          sumMs += engine.getStats().lastStepMs;
        }
        const buf = packSnapshot(msg.recycleBuf);
        self.postMessage({
          type: 'frame',
          reqId,
          count: state.count,
          aliveCount: state.aliveCount,
          tick: state.tick,
          simTimeSec: state.simTimeSec,
          lastStepMs: sumMs / steps,
          buffer: buf,
        }, [buf]);
        return;
      }
      if (type === 'dispose') {
        engine.dispose();
        engine = null;
        state = null;
        clusters = null;
        self.postMessage({ type: 'ack', reqId, ok: true });
      }
    } catch (err) {
      self.postMessage({ type: 'error', reqId, message: String(err?.message || err) });
    }
  };
}

/**
 * 主线程异步 Worker 客户端（支持零拷贝 Transferable 乒乓缓冲与优雅回退检测）。
 */
export function createHordeWorkerClient() {
  const supported = typeof Worker === 'function' && typeof URL === 'function';
  let worker = null;
  let reqSeq = 0;
  let disposed = false;
  let recycleBuf = null;
  const pending = new Map();
  const stats = {
    supported,
    active: false,
    framesReceived: 0,
    lastWorkerStepMs: 0,
    lastCount: 0,
  };

  function ensureWorker() {
    if (!supported || disposed) return null;
    if (!worker) {
      worker = new Worker(new URL('./尸群仿真工作线程.mjs', import.meta.url), { type: 'module' });
      stats.active = true;
      worker.onmessage = (ev) => {
        const msg = ev.data || {};
        if (msg.type === 'frame' && msg.buffer) {
          stats.framesReceived++;
          stats.lastWorkerStepMs = Number(msg.lastStepMs) || 0;
          stats.lastCount = msg.count | 0;
        }
        const entry = pending.get(msg.reqId);
        if (entry) {
          pending.delete(msg.reqId);
          if (msg.type === 'error') entry.reject(new Error(msg.message || 'horde worker error'));
          else entry.resolve(msg);
        }
      };
      worker.onerror = (err) => {
        for (const entry of pending.values()) entry.reject(err);
        pending.clear();
      };
    }
    return worker;
  }

  function call(payload, transfer = []) {
    const w = ensureWorker();
    if (!w) return Promise.reject(new Error('Web Worker 不可用'));
    const reqId = ++reqSeq;
    return new Promise((resolve, reject) => {
      pending.set(reqId, { resolve, reject });
      w.postMessage({ ...payload, reqId }, transfer);
    });
  }

  return {
    get supported() { return supported; },
    getStats() { return { ...stats }; },
    init(config, heightfield = null, obbs = []) {
      return call({ type: 'init', config, heightfield, obbs });
    },
    async spawn(options) {
      const xfer = recycleBuf ? [recycleBuf] : [];
      const buf = recycleBuf;
      recycleBuf = null;
      const res = await call({ type: 'spawn', options, recycleBuf: buf }, xfer);
      if (res.buffer) recycleBuf = res.buffer;
      return res;
    },
    emitSound(event) {
      return call({ type: 'sound', event });
    },
    syncMudCraters(data, count = 0, version = -1) {
      const payload = data ? new Float32Array(data.subarray ? data.subarray(0, (count | 0) * 5) : data) : null;
      return call({ type: 'syncMudCraters', data: payload, count: count | 0, version }, payload ? [payload.buffer] : []);
    },
    async step(steps = 1) {
      const xfer = recycleBuf ? [recycleBuf] : [];
      const buf = recycleBuf;
      recycleBuf = null;
      const res = await call({ type: 'step', steps, recycleBuf: buf }, xfer);
      if (res.buffer) recycleBuf = res.buffer;
      return res;
    },
    applyFrameToState(frame, targetState) {
      if (!frame?.buffer || !targetState) return 0;
      const count = Math.min(frame.count | 0, targetState.capacity);
      const f32 = new Float32Array(frame.buffer, 0, count * 4);
      const u8 = new Uint8Array(frame.buffer, count * 16, count * 4);
      for (let i = 0; i < count; i++) {
        const f = i * 4;
        targetState.prevX[i] = targetState.x[i];
        targetState.prevY[i] = targetState.y[i];
        targetState.prevZ[i] = targetState.z[i];
        targetState.x[i] = f32[f];
        targetState.y[i] = f32[f + 1];
        targetState.z[i] = f32[f + 2];
        targetState.yaw[i] = f32[f + 3];
        targetState.flags[i] = u8[f];
        targetState.clipCode[i] = u8[f + 1];
        targetState.state[i] = u8[f + 2];
        targetState.roleIdx[i] = u8[f + 3];
      }
      targetState.count = count;
      targetState.aliveCount = frame.aliveCount | 0;
      targetState.tick = frame.tick | 0;
      targetState.simTimeSec = Number(frame.simTimeSec) || 0;
      return count;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stats.active = false;
      for (const entry of pending.values()) entry.reject(new Error('worker client disposed'));
      pending.clear();
      if (worker) {
        worker.terminate();
        worker = null;
      }
      recycleBuf = null;
    },
  };
}
