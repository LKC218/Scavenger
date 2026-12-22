# 无线电音频库前台模块（`src/无线电音频库/`）

03 工作台采用纸面双栏索引，保留队列、播放指示与筛选逻辑。 见[工作台与调试面板](../../docs/全局UI-UX规范.md#工作台与调试面板)。

本模块为 `docs/无线电音频库/`（`radio-vault-v1`）面向研发与听审的**仓内无线电母本检视与电台试听工作台**，统一挂载于 `http://127.0.0.1:8800/dev/radio-vault`。

## 文件清单与职责

- [`index.html`](index.html)：试听工作台壳页，复用全局 `Code SSOT V2.3`（`/ui/令牌.css`、`/ui/组件.css`、`.ui-select`），零内联脚本与零原生 `<select>`。
- [`样式.css`](样式.css)：双栏响应式母本检视与试听卡片样式（遵循零硬编码贝塞尔与零容器 `scale()` 约束）。
- [`应用.mjs`](应用.mjs)：前端视图控制，读取 `/radio-vault-docs/索引.json` 与 `/api/radio-vault/status`，支持三视图切换（50 条报话、5 套声线母版、5 项 `scavenger-synth-v2` 自研电台效果与混音配方）、批次/分类/声线/审核状态筛选、A/B `v001`/`v002` 切换（含线上 `v002` 与冻结基线 `v001` 成片对比）与连续试听队列。
- [`电台混音引擎.mjs`](电台混音引擎.mjs)：基于 Web Audio API 的单通道试听与实时电台混音引擎，支持干声直放、`public/assets/radio/v002/` 线上与 `v001/` 对照成片直放，以及基于 `scavenger-synth-v2` 与 `applySosFiltFilt`（48 kHz 3 阶 SOS 双向零相位带通滤波 + `normalizeVoiceSamples` 归一化）的浏览器实时多轨时序混音。

## 关联文档与工具

- 总库规范与索引：[docs/无线电音频库/README.md](../../docs/无线电音频库/README.md)、[docs/无线电音频库/索引.json](../../docs/无线电音频库/索引.json)
- 台词语义真源：[docs/音效与渲染/无线电报话规范.md](../../docs/音效与渲染/无线电报话规范.md)
- 维护脚本：[scripts/无线电音频库/整理无线电音频库.py](../../scripts/无线电音频库/整理无线电音频库.py)、[scripts/程序化地图/制作战场无线电.py](../../scripts/程序化地图/制作战场无线电.py)
- 统一服务挂载：[scripts/启动主服务.py](../../scripts/启动主服务.py)
