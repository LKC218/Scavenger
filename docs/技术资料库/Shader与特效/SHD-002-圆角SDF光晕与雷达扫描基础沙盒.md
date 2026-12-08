# SHD-002 圆角卡片 SDF 光晕与雷达扫描基础沙盒

- **分类**：Shader与特效
- **状态**：已沙盒验证
- **可视化入口**：`/dev/tech-vault?id=SHD-002`（`previewType: fragment`，内置在线 GLSL 编辑与热编译）
- **来源 / 关联**：提炼自 [REF-001](../外部参考/REF-001-gob-uixninja-全球光缆沙盘拆解.md) 的 `dw-canvas` 原理，兼任 Scavenger 2D 片元 Shader 入门练功模板

## 1. 效果与解决的问题

零贴图、纯数学实现两个高频基础特效并在同一沙盒自由切换/叠加：
1. **圆角矩形 SDF 呼吸边缘光晕**：精确裁切圆角边界，并用边缘指数衰减 + `dither()` 消除暗色渐变色带。
2. **极坐标雷达扫描与扩散脉冲环**：用 `atan(p.y, p.x)` 生成顺时针扫频扇区，叠加周期性 `fract()` 脉冲波纹与同心标尺环。

## 2. 核心原理与最小配方

- **圆角矩形有向距离场（Signed Distance Field）**：

```glsl
float roundRectSDF(vec2 p, vec2 halfSize, float radius) {
  float r = min(radius, min(halfSize.x, halfSize.y));
  vec2 q = abs(p) - (halfSize - r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
```

- **去色带微抖动（暗色界面必备）**：

```glsl
float dither(vec2 fragCoord) {
  return fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715)))) - 0.5;
}
```

- **极坐标扫频扇区**：计算像素相对中心角度 `ang = atan(p.y, p.x)` 与旋转扫线角的有向差 `diff = mod(sweepAng - ang, 6.2831853)`，用 `exp(-diff * falloff)` 得到顺滑余辉尾迹。

## 3. 性能与成本预算

- **DrawCall**：`1`（单全屏三角形/四边形）。
- **Context 预算红线**：切忌在业务页面为多个小 UI 卡片分别创建独立 WebGL Context；若用于弹窗微效，必须像 `dw-canvas` 一样采用“闲置超时自动 `dispose()`”策略，或优先收口至共享 2D/HUD 渲染层。

## 4. Scavenger 适配与红线

- **学习演练用法**：打开 `/dev/tech-vault?id=SHD-002`，展开右侧 GLSL 编辑器，尝试修改 `uRingCount`、`falloff` 或把 `exp()` 换成 `pow()`，可实时热编译观察屏幕曲线变化。
- **双色系对照**：默认支持「Scavenger 烟炭双金 + 磷光雷达绿（`#38e5c0` / `#f0d372`）」与「参考冰蓝」一键对比，且可切 `680p` 检视像素化锯齿边界。

## 5. 关联源码与演进记录

- 活体 Demo 源码：[SHD-002.mjs](../../../src/技术资料库/demos/SHD-002.mjs)
