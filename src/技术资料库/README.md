# Scavenger 技术资料库与 Shader 活体可视化预览台

01 工作台使用纸面目录和深色预览区。着色器输入区保留原有编辑快捷键。 见[工作台与调试面板](../../docs/全局UI-UX规范.md#工作台与调试面板)。

沙盘预览从 `RENDER_STYLE_BASELINE.verticalHeight` 读取渲染高度，保留原生高清对照。 术语见[全局 UI 文案规范](../../docs/全局UI文案规范.md)。

本模块承载唯一主服务路由 **`http://127.0.0.1:8800/dev/tech-vault`**，与 [docs/技术资料库/](../../docs/技术资料库/README.md) 保持单一真源同源（直读 `/tech-vault-docs/索引.json` 及对应 Markdown 卡片）。

## 核心职责

- **零构建原生 ESM 三栏工作台**：左栏按分类/状态/关键词检索；中栏活体画布支持 **`原生 HD ↔ Scavenger 540p`**、**`烟炭双金 ↔ 参考冰蓝`**、底景与 Bloom 模拟切换及实时性能角标；右栏提供自动参数滑块、事件触发、**GLSL 在线热编译**与归档说明渲染。
- **单 WebGL Context 严格治理**：全局终身复用 1 个 `THREE.WebGLRenderer` 实例，切卡自动调用 `dispose()` 回收几何体与材质，防止 Context 泄漏。
- **四档声明式 Demo 接入**：支持 `none` / `fragment` / `three` / `dom` 四种模式，新增 2D 片元配方仅需导出数十行配置即可自动接入滑块与热编译。

## 文件组成

- `index.html` / `样式.css` / `应用.mjs`：预览台外壳、Code SSOT V2.3 样式与单 Context 宿主框架。
- `demos/SHD-001.mjs`：单 DrawCall 3D 流光航线与 `0.56s` 双向断链光学冲击波。
- `demos/SHD-002.mjs`：圆角卡片 SDF 呼吸光晕与极坐标雷达扫描 2D 片元沙盒。
- `demos/UX-001.mjs`：SVG 动态伸展树状分支线、三层渐进模糊滚动列表与原位 Delta 跳字。
- `demos/PERF-001.mjs`：网格分桶空间拾取（`pickBuckets`）实时可视化与全量遍历对比。
