# CH-53 海种马家族 · Agent 阅读指引

本文件面向 AI Agent 与美术、动画、数值考据人员。面向玩家的图文讲解见同目录 [百科.md](百科.md)（`/codex` 阅读页），本文件只说明考据资料放在哪、先读什么、哪些数据可信。

## 一、文件地图

| 文件 | 层级 | 内容 | 何时读取 |
| :--- | :--- | :--- | :--- |
| [规格.json](规格.json) | 资料层 · 结构化 | 六大子型号全参数、三挂钩额定值、吊运条令要点、武器航电、涂装色票、声学下洗、本仓模型/音效/空运参数映射、Phase 2 待办 | 任何需要精确数值的任务首选 |
| [档案.md](档案.md) | 资料层 · 九维长文 | 谱系、外形、动力、吊运、武器、涂装、图库导览、文献索引、本仓映射与待办进展 | 需要背景推理或核对设计意图时 |
| [文献与媒体索引.json](文献与媒体索引.json) | 资料层 · 来源 | 本地 PDF、美军吊运条令（TM 4-48.09/10/11）、NAVAIR 与制造商官方页、DVIDS/Commons 影像入口 | 需要追溯来源或查找更多影像 |
| [图库/来源清单.json](图库/来源清单.json) | 共用 | 23 张 WebP 的分桶、图注、观测点（callouts）、尺寸、SHA-256、许可、作者与原始页面 | 选图、核对许可、按观测点找参考图 |
| [百科.md](百科.md) | 读者层 | 白话图文讲解，不含工程参数 | 撰写玩家可见文案时参考口径 |
| `local-data/武器资料库/WPN-AIR-CH53-海种马家族/来源清单.json` | 本地原件（Git 忽略） | 21 张高清原图（含 2 张 SVG 矢量线图）与 2 份 PDF 的逐文件 SHA-256、许可、下载地址 | 需要高清原图或 PDF 全文 |
| `local-data/武器资料库/WPN-AIR-CH53-海种马家族/原图/` | 本地原件 | 未压缩原图；`06`、`07` 为 SVG 正交线图，可直接量取比例 | 建模比例核对 |
| `local-data/武器资料库/WPN-AIR-CH53-海种马家族/手册与附件/` | 本地原件 | 2 份 NPS 公有领域 PDF | 主桨毂结构、机队老化与 K 型立项依据 |

服务挂载：`/weapon-vault-docs/<相对路径>` 读取 docs 层，`/weapon-vault-local/<条目ID>/<相对路径>` 只读访问本地原件，`/api/weapon-vault/local-files?id=<条目ID>` 返回本地文件清单。研究档案页：`/dev/weapon-vault?id=WPN-AIR-CH53-海种马家族`。

## 二、按任务推荐阅读顺序

- **3D 建模 / LOD 审核**：`规格.json → scavengerMapping.models[]`（本仓实测包围盒与实机对照）→ `档案.md` 第二节「CH-53K 与 CH-53E 的 4 个核心外观区分点」→ 图库分桶 `三视图与线图`（IMG-05/06/07，原图 SVG 在 local-data）与 `外观全景`（IMG-02 俯视最清晰）。
- **吊运动画 / 吊索物理**：`规格.json → slingAndCargoSpec`（hooks[] 额定值、riggingReference 吊带材质与绑扎规则）→ 图库 `任务与吊运实拍`（IMG-04 双点吊悍马、IMG-08 单点吊 JLTV、IMG-09/10 双点吊 M777）→ `档案.md` 第四节。双机抬吊坦克为游戏化演绎，真实条令禁止。
- **数值 / 玩法**：`规格.json → variants[]`（速度、航程、外挂）与 `scavengerMapping.gameplayConfig.currentValues`（当前实装值）。修改实战数值须遵循 `ba-source-ssot-v1` 与 `src/程序化地图/数值基底与倍率规范.mjs`，不得直接把实机值写进业务模块。
- **音效**：`规格.json → paintAndAcoustics.acousticAndDownwash`（转速、桨叶通过频率、听感）与 `scavengerMapping.audioAssets[]`。
- **涂装 / 材质**：`规格.json → paintAndAcoustics.paintSchemes[]`（FS 595 / RAL 色号与 hex）→ 图库 `历史谱系与涂装`。

## 三、关键字段速查（`规格.json`）

| JSON 路径 | 含义 | 单位 |
| :--- | :--- | :--- |
| `headlineMetrics[]` | 六项核心指标（label/value/note） | 文本 |
| `variants[].code` | 子型号代号（CH-53D、HH-53C/MH-53J/M、CH-53G、CH-53E、MH-53E、CH-53K） | — |
| `variants[].lengthOverallM` / `fuselageLengthM` / `heightM` | 含旋翼全长 / 机身长 / 高 | m |
| `variants[].emptyWeightKg` / `mtowKg` / `maxExternalLiftKg` | 空重 / 最大起飞重量 / 最大外挂 | kg |
| `variants[].cruiseSpeedKmh` / `rangeKm` / `ceilingM` | 巡航速度 / 航程 / 升限 | km/h、km、m |
| `slingAndCargoSpec.hooks[]` | 三挂钩位置、额定 lb/kg、用途 | lb、kg |
| `slingAndCargoSpec.riggingReference` | 条令编号、吊带规格、接地与绑扎规则、双机抬吊说明 | 文本 |
| `paintAndAcoustics.paintSchemes[].swatches[]` | 色号 code、名称 label、近似 hex | — |
| `scavengerMapping.models[].measuredBoundsM` / `realWorldRefM` | 本仓模型实测 / 实机参考的宽高长 | m |
| `scavengerMapping.gameplayConfig.currentValues` | 当前空运规则实装值（巡航、投送速度、悬停高度、吊索长度等） | km/h、m |
| `scavengerMapping.phase2Backlog[]` | 已知模型与吊运问题（id/priority/location/evidence/plannedFix） | — |

## 四、本地 PDF 与外部手册摘要

- **NPS《CH-53E Main Rotor Head Logistics Sustainment Strategy》**（2010）：CH-53E 七叶钛合金弹性轴承主桨毂的结构、关键部件故障模式与舰载盐雾环境维护。用于主桨毂建模细节与桨毂旋转件拆分。
- **NPS《Acquisition Strategies for Aging Aircraft: Modernizing the Marine Corps' CH-53E》**（2006）：CH-53E 机队寿命问题、高温高原载荷衰减数据，以及放弃延寿、改为研制 CH-53K 的论证。用于理解 E/K 代差与数值差距的依据。
- **TM 4-48.09 / 4-48.10 / 4-48.11**（外部，armypubs.army.mil）：吊运基础规范、单点与双点绑扎图。吊带长度、汇流环与车辆吊耳位置以此为准。

## 五、核实状态

- **已与本仓实测对齐**：`US_CH53K`、`US_CH53` 的包围盒、三角面、动件拆分与排气挂点（来自 `public/assets/vehicles-v3/v2/meta/*.json`）；RU_CH53_Rotor 音效绑定；空运规则当前值（来自 `src/程序化地图/空投编组规则.mjs`、`旋翼吊运渲染.mjs`）。
- **外部公开资料、未经本仓实测**：各型号重量、速度、航程、升限、挂钩额定值、色号 hex（色号为近似换算，非官方 hex）。不同公开来源的空重与航程存在 5% 左右出入，采用时注明来源。
- **游戏化演绎**：双机协同吊运主战坦克。

## 六、本仓映射与待办

- 单位：`US_CH53K`（`/armory?unit=US_CH53K`）、`US_CH53`（`/armory?unit=US_CH53`）。
- 相关源码：`src/程序化地图/空投编组规则.mjs`、`src/程序化地图/旋翼吊运渲染.mjs`、`src/程序化地图/吊具几何与柔性绳索.mjs`、`scripts/程序化载具/编译载具.mjs`（旋翼动件拆分）。
- 待办与进展：见 `规格.json → scavengerMapping.phase2Backlog[]` 与 `档案.md` 第九节（吊索柔性化、车体吊耳锚点、主桨误吞平尾问题由 SCAV-121 跟进）。
