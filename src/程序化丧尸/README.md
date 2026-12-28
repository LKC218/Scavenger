# 程序化丧尸

09 检视台采用亮色表头和深色读数区，保留 540p 画布与检视热键。 见[工作台与调试面板](../../docs/全局UI-UX规范.md#工作台与调试面板)。

本模块消费 [`zombies-v1` 冻结契约](../../docs/尸群研究/程序化丧尸规格契约.md)，负责归档读取、LOD 租约、GPU 实例蒙皮和开发检视页。正式入口由主服务挂载为 `/dev/zombies-lab`，资产从 `/zombies-v1/` 读取。检视页从 `/healthz` 的 `effective_assets.zombies` 读取实际归档来源 `local` 或 `public`。

| 文件 | 职责 |
| --- | --- |
| [归档与姿态契约.mjs](归档与姿态契约.mjs) | SCVI、SCVZ、CRC32、zlib 和原生 Float32 帧时间 |
| [丧尸流式加载器.mjs](丧尸流式加载器.mjs) | Range、`scv-zom-archive-v1` Cache Storage 命名空间和外置贴图绑定 |
| [丧尸风格化材质.mjs](丧尸风格化材质.mjs) | 独立丧尸写实压暗材质（`light/standard/heavy` 三档零重编切换）、沙盘环境贴图和 DQ 时间插值后的四骨 LBS |
| [丧尸实例化渲染器.mjs](丧尸实例化渲染器.mjs) | 每款角色一个可见批次、错相播放、受击实例属性和 LOD 切换 |
| [index.html](index.html) | 共享 UI 控件与 540p 双画幅检视入口 |

## 检视

默认展示 14 款角色的核心 LOD2。界面可切换 500／1000 只和四种视角。选择单个角色可按需切换精细 LOD1。窗口句柄为 `window.zombieLab`。

- `ready` 在核心归档完成且首帧已提交后变为 `true`。`dispose()` 幂等释放渲染器、租约和归档会话。
- `setCount(0…1000)` 设置总量，`0` 保留最近的非空场相机取景以便像素对照。`setMix(weights)` 接受按角色 ID 设置的非负权重。空权重或全零权重恢复均匀混合。
- `setAspect('16:9'|'21:9')` 使用 `960×540`／`1280×540`，切幅保持垂直视野。[视觉与姿态检查](../../scripts/程序化丧尸/验证视觉与姿态.py)核对检视台回读的基线标识与尺寸，自测桩页不替代实机。`setView('front'|'back'|'side'|'iso')` 切换视角。
- `setClip(id)` 支持动作和别名，缺失时对应角色回退到 `idle`，单次动作保持末帧。`setRoleDetail(id, enabled)` 返回异步切档结果，可用于自动检查。
- `snapshot()` 返回 `renderBaseline`、`aspect`、`drawW`、`drawH`、`assetSource`、`activeBatches`、`lodCounts`、`bytesFetched`、`clip` 和 `view`。`bytesFetched` 累计索引和归档读取的响应负载，Range 合包携带的对齐字节也计入，Cache Storage 命中和索引 `304` 计 0。

## 资源生命周期

`ZombieArchiveLoader.loadCore()` 预热核心 LOD2、共享姿态和贴图。`acquire(roleId, level)` 返回 `{asset, release}`，消费者移除实例后释放租约。LOD1 默认最多缓存四个已完成条目，持有租约的资源可暂时超过预算。Loader 关闭后等待未结束的模型解析、纹理解码与现用租约，再释放共享 GPU 资源。

姿态纹理按内容键共享。贴图按内容键和颜色语义共享，ORM 的粗糙度、金属度、遮蔽共用同一张 Linear 纹理。索引借服务器验证标记重新确认，归档缓存再按完整索引摘要隔离。在 WebGL 预览中关闭实时阴影，材质继续使用共享暗部提亮和沙盘环境。

## 验证

```powershell
node --test src/程序化丧尸/自测.mjs
python -X utf8 -B scripts/检查项目结构.py
```

自测以内存 SCVI、SCVZ、GLB、KTX2 和模拟响应核对协议、资源所有权、帧采样与批次预算。真实资产画面和主服务路由归入后续集成验收。
