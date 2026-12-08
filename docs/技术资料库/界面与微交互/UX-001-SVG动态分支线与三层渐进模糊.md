# UX-001 SVG 动态伸展树状分支线、三层渐进模糊与原位 Delta

- **分类**：界面与微交互
- **状态**：已沙盒验证
- **可视化入口**：`/dev/tech-vault?id=UX-001`（`previewType: dom`，可直接点击节点、滚动列表与触发异常测试手感）
- **来源 / 关联**：源自 [REF-001](../外部参考/REF-001-gob-uixninja-全球光缆沙盘拆解.md)，已按 `Code SSOT V2.2` 烟炭双金重构适配

## 1. 效果与解决的问题

在战术出击队列、129 车检索列表、单位属性对比卡等高信息密度界面中，传统静态列表缺少“当前焦点推进感”，普通列表截断边缘生硬，而状态变化往往靠弹窗打断操作。本条目集成三项零依赖纯 CSS/SVG 微交互：
1. **SVG 动态伸展树状分支线**：高亮圆角路径沿主干平滑伸展至当前激活项或告警项。
2. **三层渐进式光学边缘模糊**：滚动列表上下边缘叠加 3 层递减高度与递增 `backdrop-filter: blur(1px / 2px / 4px)`，滚出内容呈柔和景深淡出。
3. **异常/对比态原位 Delta**：总指标旁直接叠加带语义色的差值（如 `+25.5 ms`、`-3`、`+120 m`），配合 `tabular-nums` 等宽零抖动。

## 2. 核心原理与最小配方

- **SVG 动态伸展线**：底线固定描边，高亮线提前计算每条折线长度 `L`，通过 `stroke-dasharray: L` + `stroke-dashoffset: active ? 0 : L` + CSS `transition` 实现丝滑推进。
- **三层渐进模糊遮罩**：

```css
.grad-blur { pointer-events: none; position: absolute; left: 0; right: 0; }
.grad-blur--1 { height: 32px; backdrop-filter: blur(1px); mask-image: linear-gradient(var(--dir), #000 0%, #000 50%, transparent 100%); }
.grad-blur--2 { height: 20px; backdrop-filter: blur(2px); mask-image: linear-gradient(var(--dir), #000 0%, #000 40%, transparent 100%); }
.grad-blur--3 { height: 12px; backdrop-filter: blur(4px); mask-image: linear-gradient(var(--dir), #000 0%, #000 35%, transparent 100%); }
```

## 3. 性能与成本预算

- **零 WebGL 开销**：纯 GPU 合成层动画（`stroke-dashoffset`、`opacity`）。
- **实战 HUD 注意**：`backdrop-filter` 仅限用于菜单、武器库、详情抽屉等低频浮层；`/play` 常驻 60FPS 战斗 HUD 严守 [全局UI-UX规范](../../全局UI-UX规范.md) 的实底无模糊原则，仅复用 SVG 分支线与原位 Delta。

## 4. Scavenger 适配与红线

- 严格消费 [令牌.css](../../../src/界面规范/令牌.css) 的 `--ui-state-select`、`--ui-state-danger`、`--ui-ch-ground` 等语义令牌，绝不私自写死色值或原生 `<select>`。

## 5. 关联源码与演进记录

- 活体 Demo 源码：[UX-001.mjs](../../../src/技术资料库/demos/UX-001.mjs)
- 规范体系基线：[令牌.css](../../../src/界面规范/令牌.css)、[组件.css](../../../src/界面规范/组件.css)
