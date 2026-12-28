import { head } from './头部.mjs';
import { shoulders } from './手掌与工装.mjs';
import { hand } from './掌面.mjs';
import { bakeOcclusion } from './顶点遮蔽.mjs';

// 建模过程完全在 CPU 内，既可在 Worker 中构建，也可由 Node 直接复核。
export function buildCrew() {
  const start = performance.now();
  const parts = { head: head(), body: shoulders().finish(), hand: hand() };
  const built = performance.now();
  for (const part of Object.values(parts)) bakeOcclusion(part);
  return { parts, buildMs: built - start, bakeMs: performance.now() - built };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  const result = buildCrew();
  const buffers = Object.values(result.parts).flatMap(part => Object.values(part).map(a=>a.buffer));
  self.postMessage(result, buffers);
}
