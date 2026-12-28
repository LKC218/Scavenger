# AV-8B Plus · 资料阅读指引

## 一、文件地图

| 文件 | 用途 | 适合查阅时机 |
|---|---|---|
| `百科.md` | 玩家图文、时间轴与术语 | 了解主要辨识点和游戏操作 |
| `档案.md`、`规格.json` | 九维说明与结构化记录 | 核实几何、任务边界和游戏映射 |
| `文献与媒体索引.json` | 公开资料、影像和游戏站点分组 | 回查型号、年份与取值口径 |
| `图库/*.webp`、`图库/来源清单.json` | 实拍、署名、来源与观察点 | 按图号取景或做形态比较 |
| `local-data/武器资料库/WPN-AIR-AV8BPLUS-鹞II增强型/原图/`、`local-data/武器资料库/WPN-AIR-AV8BPLUS-鹞II增强型/来源清单.json` | 公开 JPEG、逐图摘要与原始链接 | 核对细节、许可和版本 |
| `Agent阅读指引.md` | 资料使用说明 | 区分公开参数与运行配置 |

## 二、推荐阅读顺序

- 建模与动画先看图 01、02 和档案第二节，再对照模型测量值与 `src/程序化地图/固定翼挂架.mjs`。馆藏尺寸与模型的包围盒长度不同，挂载轮廓和鼻端基准尚未分离。
- 数值先读游戏构型与统一倍率，随后核对模拟事件。主武器 4 枚 AGM-65H，副武器 GAU-12。目标指示吊舱随构型配置，不额外扩大地面视野。
- 音效先比对 `SFX_Harrier_A6_Turbine_New` 的飞行循环和武器事件，再看影像资料。用图 04 同场影像观察场站环境与发动机声的相对变化。图 06 记录投放后烟尘，不能用它判定导弹爆炸声、具体弹种或装药量。
- 涂装优先核对图号、部队和摄影环境。图 01 的灰色机身和黑色机鼻与图 03 的逆光剪影可互证轮廓。图 04 的红绿亮斑来自场站和飞机照明，不用作漆色。图 02 可辨座舱下方姓名字样。

## 三、规格字段速查

| 路径 | 说明 | 单位 |
|---|---|---|
| `variants[0].lengthOverallM / wingspanM / heightM` | 公开尺寸，口径见 `variantDataNote` | 米 |
| `loadoutSpec.stations[]` | 设备、任务与安装范围 | 按项说明 |
| `scavengerMapping.models[0].measuredBoundsM` | 模型包围盒宽、高、长 | 米 |
| `scavengerMapping.models[0].lod0Tris / drawCallsLod0` | 最高运行细节下的模型开销 | 面、次 |
| `scavengerMapping.audioAssets[].previewUrl` | 主服务中的音频路由 | 相对 URL |
| `scavengerMapping.gameplayConfig.currentValues` | 游戏构型摘要，运行以源码为准 | 枚、发或脉冲 |

## 四、本地原件与外部手册

本地归档六张公开照片。PDF 和外部视频仅保留链接，详见文献与媒体索引。

**[波音航空史年表，第 71 页及 1992 至 1993 年条目](https://www.boeing.com/content/dam/boeing/v2/company/history/pdf/Boeing-Chronology.pdf#page=71)** · 记录夜间攻击构型与 Plus 的首飞日期，以及美国海军陆战队接收作战型 Plus 的时间。首飞、生产与交付分开统计。

**[NAVAIR 昼间型再制造项目记录](https://www.navair.navy.mil/node/3891)** · 记录 1994 年开始的再制造计划和 APG-65 来源。74 架是该项目涉及的旧机数量。

**[皮马航空航天博物馆的 AV-8B II+ 馆藏说明](https://pimaair.org/designation/av-8b/)** · 一架 1986 年服役的昼间攻击机在 2001 年接受改造。页面的长宽高用于馆藏参照，不代表所有批次精测结果。

**[美国海军陆战队航空规划，AV-8B 装备页](https://www.aviation.marines.mil/Portals/11/Documents/2017%20Marine%20Aviation%20Plan.pdf?ver=2017-03-23-102943-260#page=234)** · 提供 F402-RR-408、重量、七个挂点及公开航电设备清单。所列包括机队内多种设备，单机装配因批次和任务而异。

**[美国海军接收改进型 LITENING II 吊舱](https://www.navair.navy.mil/node/3881)** · 介绍吊舱的光电设备与夜间观测用途。吊舱为外部设备，与机鼻雷达分开记录。

**[美国海军 AV-8B 标准特性表，第 2 至 5 页](https://www.history.navy.mil/content/dam/nhhc/research/histories/naval-aviation/naval-aircraft/current-aircraft-inventory/pdf/av-8b.pdf#page=2)** · 三视图、起落架、四个可转向喷口、挂点和炮舱。表中采用早期 F402-RR-406 发动机，不能直接代表后续改型。

**[美国海军陆战队《突击支援》AV-8B 机型表](https://www.marines.mil/Portals/1/Publications/MCWP%203-24%20Assault%20Support.pdf#page=35)** · 区分昼间、夜间与雷达型的感知设备。表内还列出 GAU-12 与多种火箭、导弹，不能据其确认游戏的具体弹数。

## 五、核实状态

模型包围盒按宽 × 高 × 长为 9.2468 × 3.3121 × 14.555 米。原模 37,493 面，LOD0、LOD1、LOD2 分别为 13,968、2,986、1,331 面，LOD0 为 4 次绘制。模型元数据有 2 处排气锚点。 馆藏机页面未定义机鼻量取方式。优先保留本仓雷达罩外形，14.12 米只作馆藏数据对照。已核对模型、音频清单和游戏配置。所列公开性能未经独立实测，不能用作项目倍率。实际飞行、手柄及弹着验收以本批实机报告为准。

## 六、本仓映射与待办

单位 `US_AV8B_Plus`。元数据 `public/assets/vehicles-v3/v2/meta/US_AV8B_Plus.json`。试飞入口 `/play?mode=air-lab&unit=US_AV8B_Plus`。配置、武器和声音分别见 `src/程序化地图/固定翼战术支援档案.mjs`、`src/程序化地图/战术支援武器工厂.mjs` 与 `src/程序化地图/载具空间音效.mjs`。

在正侧视图中逐项核对雷达罩与外挂，另取有标注的增强型尺寸图后再评估。
