# 喷火特效离线烘焙体积序列帧图集（ZHONGYA-04）

本目录存放由 `scripts/特殊战备/烘焙喷火体积图集.py` 确定性离线烘焙的 8×8（64 帧）写实凝固汽油体积火焰序列帧图集，配合 `public/assets/vfx-explosion/` 的 8×8 体积烟云双图集，共同驱动 `src/程序化地图/喷火特效与残火.mjs` 的三批次零分配实例化渲染。

## 资产清单

- `napalm_flame_atlas.png`（`1024×1024` 8-bit RGBA PNG，`8×8 = 64` 帧，`128×128`/帧，严格 64 帧时间周期无缝循环）：
  - `R`：`Heat ∈ [0, 1]`，3D 光线步进积分黑体核心热度与无散度 Curl 剪切炽热细丝。
  - `G`：`Soot ∈ [0, 1]`，外缘未燃凝油炭烟丝带密度，用于在片元阶段叠加暗红/黑烟反差。
  - `B`：`Wispy ∈ [0, 1]`，高频脊状拉丝溶解掩码，用于火舌边缘撕裂与消散。
  - `A`：`Alpha ∈ [0, 1]`，体积光学透射率（四周留白 `>= 8px`，零方框边界裁切）。

## Three.js 采样约定

- `flipY = true`、`colorSpace = THREE.NoColorSpace`、`premultiplyAlpha = false`、`generateMipmaps = false`、`minFilter = magFilter = THREE.LinearFilter`、`wrapS = wrapT = THREE.ClampToEdgeWrapping`。
- 帧序号 `frame ∈ [0, 63]`，列 `col = mod(frame, 8)`、行 `row = floor(frame / 8)`（自顶向下）；UV 映射与 `写实爆炸特效.mjs` 保持完全一致。

## 重烘焙命令

```bash
python scripts/特殊战备/烘焙喷火体积图集.py
```
