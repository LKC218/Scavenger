# SHD-001 单 DrawCall 流光航线与 0.56s 双向断链冲击波

- **分类**：Shader与特效
- **状态**：已沙盒验证
- **可视化入口**：`/dev/tech-vault?id=SHD-001`（`previewType: three`，支持实时改写 GLSL 与点击触发断链）
- **来源 / 关联**：源自 [REF-001](../外部参考/REF-001-gob-uixninja-全球光缆沙盘拆解.md)，配套 2D 入门沙盒见 [SHD-002](SHD-002-圆角SDF光晕与雷达扫描基础沙盒.md)

## 1. 效果与解决的问题

在战术沙盘中同时绘制数十至数百条空袭航线、补给链、雷达/电战连线时，如果每条线单独建网格并在 CPU 每帧循环更新动画，会迅速推高 DrawCall 与主线程开销。本配方将全部链路合批为 **1 个 DrawCall**，在片元着色器中完成双向异步流光、视角掠射消隐、选中高亮与**断链瞬间从断点向两端扫出的 0.56 秒光学冲击波**。

## 2. 核心原理与最小配方

- **顶点属性编码（每顶点仅 4 个轻标量）**：
  - `aProgress`（`0.0 ~ 1.0`）：沿链路归一化进度
  - `aCableHash`（`0.0 ~ 1.0`）：单条链路唯一哈希，用于 GPU 错峰随机与精确寻址
  - `aSevered`（`0.0` 正常 / `1.0` 断链）：断链时只局部刷新该链顶点区间，**零重建几何体**
  - `aKind`（`0.0` 主干 / `1.0` 支线）：区分层级亮度增益
- **核心光学微脉冲函数（高光尖峰 + 指数曳尾）**：

```glsl
vec2 opticalMicroPacket(float coord, float headPos, float tailLen) {
  float d = headPos - coord;
  float leadMask = smoothstep(-0.008, 0.003, d);
  float tail = exp(-max(d, 0.0) / tailLen)
             * (1.0 - smoothstep(0.0, tailLen * 3.2, d))
             * leadMask;
  float nose = exp(-pow(max(d, 0.0) / 0.014, 2.0)) * leadMask;
  return vec2(tail, nose);
}
```

- **0.56 秒双向断链冲击波**：传入 `uCutHash`、`uCutProgress`（断点位置）与 `uCutAge`（已过秒数），令波前 `cutFront = 1.08 * (1.0 - pow(1.0 - cutT, 2.6))` 向两侧扩散，未扫过区间维持原色，波前叠加亮白→朱红尖峰脉冲，扫过区间落入暗红故障态。

## 3. 性能与成本预算

- **DrawCall**：恒定 `1`（无论 20 条还是 500 条链路）。
- **CPU 开销**：常态仅更新 `uTime` 1 个浮点数；断链事件仅做一次 `Float32Array.fill` + `needsUpdate = true`。
- **GPU 成本**：纯解析指数运算，无纹理采样，当前 540p 下的耗时需单独实测。

## 4. Scavenger 适配与红线

- **配色映射**：可在 `/dev/tech-vault?id=SHD-001` 一键切换「参考冰蓝」与「Scavenger 烟炭双金（`#f0d372` / `#38e5c0` / `#ff5266`）」对照实机观感。
- **HDR Bloom 协同**：脉冲尖峰 `nose` 增益可推至 `1.45 ~ 2.0`，精确越过 `bloomThreshold: 1.35`（见 [渲染基线.mjs](../../../src/程序化地图/渲染基线.mjs)）触发轻柔辉光，底线亮度保持在 `0.25 ~ 0.65` 绝不误泛光。
- **540p 清晰度**：细线在 540p 下容易断像素，建议实战中使用屏幕宽度可控的薄带面片（Ribbon）或双层叠加，而非 1px `gl.LINES`。

## 5. 关联源码与演进记录

- 活体 Demo 源码：[SHD-001.mjs](../../../src/技术资料库/demos/SHD-001.mjs)
- 后续实装候选：`/play` 空袭航线、补给链与防空覆盖连线。
