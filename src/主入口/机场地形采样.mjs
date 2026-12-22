// 在短生命周期 Worker 中解码 B4，主线程只保留制图所需的采样点和建筑包围盒。
import { decodeSCVHHeightfield } from '../程序化地图/高度支撑.mjs';
import { decodeSCVBBuildingInstances } from '../程序化地图/自动物理派生.mjs';

self.onmessage = async ({ data: { elevation, buildings, prototypes } }) => {
  try {
    const hf = await decodeSCVHHeightfield(elevation);
    const { recordsView: view, totalInstances } = await decodeSCVBBuildingInstances(buildings);
    const step = 24, n = 375, side = n + 1;
    const heights = new Float32Array(side * side);
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        const q = hf.qGrid[Math.round(i * step / hf.stepZ) * hf.width + Math.round(j * step / hf.stepX)];
        heights[i * side + j] = q === 65535 ? 0 : hf.minH + q * (hf.maxH - hf.minH) / 65534;
      }
    }
    const boxes = [];
    for (let j = 0; j < totalInstances; j++) {
      const offset = j * 56;
      const p = prototypes[view.getUint16(offset, true)];
      if (!p?.enabled || p.category !== 'building') continue;
      const size = p.bounds_max.map((v, k) => v - p.bounds_min[k]);
      if (size[1] < 3.5 || size[0] * size[2] < 45) continue;
      const matrix = Array.from({length:12}, (_, k) => view.getFloat32(offset + 8 + 4*k, true));
      boxes.push({ matrix, size, min:p.bounds_min });
    }
    self.postMessage({ heights, n, step, x:hf.minX, z:hf.minZ, boxes }, [heights.buffer]);
  } catch (error) {
    self.postMessage({ error:String(error) });
  }
};
