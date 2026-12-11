# A-10 雷电 II 攻击机 · Agent 阅读指引

本文件面向 AI Agent 与美术、动画、音效、数值考据人员。面向玩家的图文讲解见同目录 [百科.md](百科.md)（`/codex/a-10` 阅读页），本文件只说明考据资料放在哪、先读什么、哪些数据可信。

## 一、文件地图

| 文件 | 层级 | 内容 | 何时读取 |
| :--- | :--- | :--- | :--- |
| [规格.json](规格.json) | 资料层 · 结构化 | 5 型对比矩阵与列定义、GAU-8/A 全参数、11 挂架与 4 套典型挂载、航电防护、涂装色票、声学听感、本仓 `US_A10` 模型/音效/底座映射、5 项 Phase 2 待办 | 任何需要精确数值的任务首选 |
| [档案.md](档案.md) | 资料层 · 九维长文 | 研发史、围绕机炮的非对称外形、低空包线、武器挂载、钛浴缸与机械回退、涂装声学、图库导览、文献索引与本仓映射 | 需要背景推理或核对设计意图时 |
| [文献与媒体索引.json](文献与媒体索引.json) | 资料层 · 来源 | 2 份本地 NPS PDF、空军 `T.O. 1A-10A/C-1` 与 `1A-10C-34` 手册索引、USAF/GD-OTS 官方页、DVIDS/Commons 影像入口 | 需要追溯来源或查找更多影像 |
| [图库/来源清单.json](图库/来源清单.json) | 共用 | 22 张 WebP 的分桶、图注、观测点（callouts）、尺寸、SHA-256、许可、作者与原始页面 | 选图、核对许可、按观测点找参考图 |
| [百科.md](百科.md) | 读者层 | 白话图文讲解，不含工程参数 | 撰写玩家可见文案时参考口径 |
| `local-data/武器资料库/WPN-AIR-A10-雷电II攻击机/来源清单.json` | 本地原件（Git 忽略） | 21 张原图（含 1 张 SVG 结构线图）与 2 份 PDF 的逐文件 SHA-256、许可、下载地址 | 需要高清原图或 PDF 全文 |
| `local-data/武器资料库/WPN-AIR-A10-雷电II攻击机/原图/` | 本地原件 | 未压缩原图或官方 1280px 缩略图；`05` 为 SVG 矢量结构线图 | 建模比例、舱位与挂架位置核对 |
| `local-data/武器资料库/WPN-AIR-A10-雷电II攻击机/手册与附件/` | 本地原件 | 2 份 NPS 公有领域 PDF（1979 GAU-8 战损评估 + 1977 欧洲反装甲对比研究） | 机炮反装甲毁伤评估与低空战术背景 |

服务挂载：`/weapon-vault-docs/<相对路径>` 读取 docs 层，`/weapon-vault-local/<条目ID>/<相对路径>` 只读访问本地原件，`/api/weapon-vault/local-files?id=<条目ID>` 返回本地文件清单。研究档案页：`/dev/weapon-vault?id=WPN-AIR-A10-雷电II攻击机`。

## 二、按任务推荐阅读顺序

- **3D 建模 / 动件拆解**：`规格.json → scavengerMapping.models[0]`（本仓包围盒与 `hull` 单槽现状）→ `档案.md` 第二节（炮管偏左居中/前轮右偏、裂式副翼、半露起落架）→ 图库 `三视图与线图`（IMG-04/05，SVG 原件在 local-data）与 `关键细节`（IMG-14/15/16）。
- **武器 / 挂载动画**：`规格.json → loadoutSpec`（GAU-8 参数、11 挂架与 4 套典型挂载）→ `scavengerMapping.gameplayConfig.currentValues`（14 处实装挂架索引映射）→ 图库 `武器与挂载`（IMG-06/07/08/09/10/11）。
- **数值 / 玩法**：`规格.json → variants[]`、`loadoutSpec` 与 `scavengerMapping.gameplayConfig.currentValues`。修改实战数值须遵循 `ba-source-ssot-v1` 与 `src/程序化地图/数值基底与倍率规范.mjs`，注意先排查 `P2-A10-DATA-01`（Hydra 70 弹量 21 vs 42）。
- **音效**：`规格.json → paintAndAcoustics.acousticNotes[]`（TF34 高涵道啸叫、GAU-8 65 Hz "BRRRT"、音弹错位）与 `scavengerMapping.audioAssets[]`（留意 `P2-A10-AUDIO-01` 循环轨映射）。
- **涂装 / 材质**：`规格.json → paintAndAcoustics.paintSchemes[]`（欧洲一号、现役双色灰+假座舱盖、飞虎鲨鱼嘴 FS 595 色号）→ 图库 `历史谱系与涂装`（IMG-19/20/21）。

## 三、关键字段速查（`规格.json`）

| JSON 路径 | 含义 | 单位 |
| :--- | :--- | :--- |
| `headlineMetrics[]` | 六项核心指标（label/value/note） | 文本 |
| `variantColumns[]` / `variants[]` | 动态对比表列定义与 YA-10A/A-10A/OA-10A/YA-10B/A-10C 参数 | m、kg、km/h、km |
| `loadoutSpec.gun` | GAU-8/A 口径、射速、弹药配比、初速、后坐力、有效射程与偏置安装说明 | rpm、m/s、lbf、m |
| `loadoutSpec.hardpoints[]` | 1–11 号挂架位置、额定载重（未核 T.O.）与典型挂载 | lb |
| `loadoutSpec.typicalLoadouts[]` | 冷战/沙漠风暴/反恐 CAS/FAC-A 四套典型任务挂载 | 文本 |
| `paintAndAcoustics.paintSchemes[].swatches[]` | 涂装色号 code、名称 label、屏显近似 hex | — |
| `paintAndAcoustics.acousticNotes[]` | 固定翼声学、机炮基频与红外热特征条目列表 | 文本 |
| `scavengerMapping.models[].measuredBoundsM` | 本仓 `US_A10` 模型实测宽×高×长（收起落架构型） | m |
| `scavengerMapping.gameplayConfig.currentValues` | 固定翼底座实装参数（速度/高度/半径/燃油/机炮/导弹/炸弹） | km/h、m、s |
| `scavengerMapping.phase2Backlog[]` | 5 项数据/音频/模型/涂装观察台账（`P2-A10-*`） | — |

## 四、本地 PDF 与外部手册摘要

- **NPS《Combat Damage Assessment Team: A-10/GAU-8 Low Angle Firings versus Simulated Soviet Tank Company (Array 25)》**（1980-10）：1979 年 12 月实弹低角度扫射模拟苏军坦克连靶阵战损统计，可用于校验 GAU-8 对装甲目标的命中分布与穿深效果期待。
- **NPS《A Comparison of the USAF Projected A-10 Employment in Europe and the Luftwaffe Schlachtgeschwader Experience on the Eastern Front in World War Two》**（1977）：将冷战中欧 A-10 反坦克想定与二战东线德军对地攻击联队历史经验对比，说明低空防空火力威胁与战术出击剖面。
- **`T.O. 1A-10A-1` / `1A-10C-1` 与 `1A-10C-34`**（外部，未归档本地全文）：美军原始飞行操作与非核武器投放技术指令；当前 11 个挂架的额定载重仍来自公开二手资料，尚未逐项用 `-34` 手册核验。

## 五、核实状态

- **已与本仓实测对齐**：`US_A10` 模型包围盒、LOD 面数、DrawCall、挂架槽位与炮口/排气坐标（来自 `public/assets/vehicles-v3/v2/meta/US_A10.json`）；音频资产映射与固定翼底座/数值基底当前参数。
- **已核对官方一手页面**：A-10C 基本几何尺寸、MTOW（51,000 lb）、16,000 lb 外挂上限、TF34 推力、GAU-8 口径与典型射速（来自 USAF Fact Sheet 与 GD-OTS）。
- **外部二手资料、待进一步核验**：11 个外挂架的分站额定载重（`ratedLb`）、部分 FS 595 涂装色号与近似 hex；MTOW 不同来源在 46,000–51,000 lb 间存在差异。

## 六、本仓映射与待办

- 单位：`US_A10`（`/armory?unit=US_A10`），试飞入口 `/air-lab?unit=US_A10`。
- 相关源码：`src/程序化地图/固定翼底座.mjs`、`src/程序化地图/数值基底与倍率规范.mjs`、`src/程序化地图/载具空间音效.mjs`、`public/assets/vehicles-v3/v2/meta/US_A10.json`。
- 待办清单：见 `规格.json → scavengerMapping.phase2Backlog[]`（重点关注 P1 `P2-A10-DATA-01` Hydra 70 弹量 21 vs 42 不一致，以及 P2 `P2-A10-AUDIO-01` 发动机循环轨绑定）。
