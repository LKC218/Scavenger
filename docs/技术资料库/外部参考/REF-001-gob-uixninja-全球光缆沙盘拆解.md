# REF-001 `gob.uixninja.com` 全球光缆沙盘整站拆解

- **分类**：外部参考
- **状态**：已沙盒验证
- **来源地址**：`https://gob.uixninja.com/`（Global Optical Backbone — Subsea & Terrestrial Fiber Atlas）
- **拆解日期**：2026-11-30
- **关联原子条目**：[SHD-001](../Shader与特效/SHD-001-单DrawCall流光航线与断链冲击波.md)、[SHD-002](../Shader与特效/SHD-002-圆角SDF光晕与雷达扫描基础沙盒.md)、[UX-001](../界面与微交互/UX-001-SVG动态分支线与三层渐进模糊.md)、[PERF-001](../算法与性能/PERF-001-网格分桶拾取加速.md)

## 1. 技术画像与定位

- **同代渲染底座**：基于 **Three.js 187**（WebGL2）+ React + Vite；地理几何全部离线编译为紧密二进制浮点/索引数组（`land-mesh.bin`、`lakes-mesh.bin`、`rivers-lines.bin`、`country-borders.bin`），零解析开销直接构造 `BufferAttribute`。
- **核心交互循环**：默认即运行“伦敦 `LON` ↔ 东京 `TYO`”的实况物理光速（$c/n \approx 204\text{k km/s}$）脉冲往返模拟，用户点击单缆剪刀或 7 种断缆灾难场景，即时触发 Dijkstra 重路由、镜头自动旋转构图、延迟与断连统计滚动及孤立节点告警。

## 2. 核心可借鉴亮点

1. **极简“无框呼吸”暗色 HUD**：四角信息面板去掉厚重卡片边框与遮罩，仅凭大字阶排印（`48px / 14px / 12px`）、等宽滚动数字（`tabular-nums`）与黑曜石/蓝宝石/朱红 3 通道语义色构成高可读界面；所有衍生表面均由 CSS `color-mix(in srgb, ...)` 统一派生。
2. **高质感微交互**：
   - `branched-menu`：纯 SVG 圆角分支线 + `strokeDashoffset` 实时伸缩高亮，精确指示脉冲当前经过的跳点。
   - `route-city-blur--1/2/3`：3 层递增模糊的 `backdrop-filter` + `mask-image` 渐进光学边缘羽化。
   - 异常态原位 Delta：在统计总数旁直接浮出红色差值（`-51`、`-30`），因果反馈一眼清晰。
3. **单 DrawCall 全网线缆 Shader 与 WebGLContext 治理**：
   - 714 条海缆 + 18 条陆缆合批为一个 `BufferGeometry`，靠顶点属性 `aProgress / aCableHash / aSevered / aKind` 驱动全 GPU 异步微光脉冲、地平线掠射消隐与 `0.56s` 双向断缆光学冲击波。
   - 锚定浮卡的微光画布 `dw-canvas` 采用按需创建 + 闲置超时自动 `dispose()` 回收机制，严格防 WebGL Context 泄漏，并响应 `prefers-reduced-motion` 与 `document.hidden`。
4. **O(1) 网格分桶拾取**：用 `18 × 36 = 648` 经纬网格桶替代原生全量 Raycast，高密度悬停拾取保持顺滑。

## 3. 对 Scavenger 的落地映射与取舍

- **直接吸收**：
  - 单 DrawCall 顶点属性流光与双向冲击波 → 适用于 `/play` 空袭航线、补给链、防空/电战警戒链（详见 `SHD-001`）。
  - SVG 动态分支线 + 3 层渐进模糊 + 原位 Delta → 适用于 `/armory` 129 车列表对比与 `/play` 出击队列（详见 `UX-001`）。
  - 网格分桶拾取 → 适用于 9km 地图高密度单位/航点拾取（详见 `PERF-001`）。
- **明确取舍（严守红线）**：
  - **不照搬冰蓝赛博配色**：移植到 Scavenger 时必须映射至 `Code SSOT V2.2` 的「A3 烟炭双金」与 7 维通道色体系。
  - **不滥用多 WebGL Context**：战场上绝不给普通 UI 卡片单独开 WebGL Context，继续坚持 680p 3D 层 × 原生 DPR 2D/DOM 层严格分离。
