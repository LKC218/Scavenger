# PERF-001 网格分桶空间拾取加速（`pickBuckets`）

- **分类**：算法与性能
- **状态**：已沙盒验证
- **可视化入口**：`/dev/tech-vault?id=PERF-001`（`previewType: dom`，鼠标滑过画布实时对比“全量遍历 vs 网格分桶”的候选测试数与微秒耗时）
- **来源 / 关联**：源自 [REF-001](../外部参考/REF-001-gob-uixninja-全球光缆沙盘拆解.md) 的 `18 × 36 = 648` 球面经纬桶设计

## 1. 效果与解决的问题

在 9km 大地图上存在数百条航线、大量建筑/单位或高密路网时，鼠标 `pointermove` 每次悬停若走全场景 `THREE.Raycaster` 遍历，容易在低配设备上引发主线程毛刺。通过预先将静态/低频线段或实体包围盒注册到固定步长的二维网格桶中，拾取时只需计算落点所在的 1 个中心桶及周围邻桶（最多 9 桶），将检测量压缩 95% 以上。

## 2. 核心原理与最小配方

- **构建阶段（一次性 / 脏块增量更新）**：按世界坐标步长（如 `cellSize = 250m` 或球面 `10° × 10°`）计算对象包围盒覆盖的 `[cx0..cx1] × [cy0..cy1]`，将对象 ID 推入 `buckets[cy * cols + cx]`。
- **查询阶段（`pointermove` 热路径）**：
  1. 用平面/地形交点直接算出 `(cx, cy)`；
  2. 只遍历 `3 × 3` 邻桶内候选对象，结合时间戳去重戳记 `stamp`（零 `Set` 堆分配！）执行精确点到线段距离判定。

```js
// 零 GC 去重查询核心思路
queryStamp += 1;
for (let dy = -1; dy <= 1; dy += 1) {
  for (let dx = -1; dx <= 1; dx += 1) {
    const bucket = buckets[idx(cx + dx, cy + dy)];
    for (let i = 0; i < bucket.length; i += 1) {
      const seg = bucket[i];
      if (seg.stamp === queryStamp) continue;
      seg.stamp = queryStamp;
      // 仅对极少数候选执行精确点-线段距离检测
    }
  }
}
```

## 3. 性能与成本预算

- **内存开销**：每条线段仅多存若干整数索引，千级对象占用不足 `200 KiB`。
- **热路径零分配**：用整型自增 `queryStamp` 替代临时 `new Set()`，彻底避免 `pointermove` 触发 GC。

## 4. Scavenger 适配与红线

- 非常适合 `/play` 的航线悬停高亮、路网/建筑点选以及 `/editor` 地图编辑器的高频笔刷命中检测。
- 动态移动单位（如载具/尸群）若接入分桶，需按帧或按 10Hz 节流更新所属桶，避免与固定静态桶混用。

## 5. 关联源码与演进记录

- 活体可视化对比 Demo：[PERF-001.mjs](../../../src/技术资料库/demos/PERF-001.mjs)
