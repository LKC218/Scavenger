# AV-8B 夜攻型 · 资料阅读指引

## 一、文件地图

| 文件 | 用途 | 适合查阅时机 |
|---|---|---|
| `百科.md` | 玩家图文、时间轴与术语 | 了解主要辨识点和游戏操作 |
| `档案.md`、`规格.json` | 九维说明与结构化记录 | 核实几何、任务边界和游戏映射 |
| `文献与媒体索引.json` | 公开资料、影像和游戏站点分组 | 回查型号、年份与取值口径 |
| `图库/*.webp`、`图库/来源清单.json` | 实拍、署名、来源与观察点 | 按图号取景或做形态比较 |
| `local-data/武器资料库/WPN-AIR-AV8BNA-鹞II夜攻型/原图/`、`local-data/武器资料库/WPN-AIR-AV8BNA-鹞II夜攻型/来源清单.json` | 公开 JPEG、逐图摘要与原始链接 | 核对细节、许可和版本 |
| `Agent阅读指引.md` | 资料使用说明 | 区分公开参数与运行配置 |

## 二、推荐阅读顺序

- 建模与动画先看图 01、02 和档案第二节，再对照模型测量值与 `src/程序化地图/固定翼挂架.mjs`。实拍可见机侧前后喷口。通用排气锚点无法代表四个喷口各自的转向。
- 数值先读游戏构型与统一倍率，随后核对模拟事件。主武器 70 发 Hydra 70，分组使用。副武器 GAU-12 以游戏脉冲计量。暂不开放悬停攻击或夜视加成。
- 音效先比对 `SFX_Harrier_A6_Turbine_New` 的飞行循环和武器事件，再看影像资料。图 03、05 中尾后背景呈现热扰动。四个真实喷口与模型排气锚点数须分开核对，悬停声和下洗未纳入本版。
- 涂装优先核对图号、部队和摄影环境。米拉马尔 23 号机的机背颜色较深，腹面较浅，垂尾可见 WE 与 MARINES。图 06 是另一架 40 号训练机，标徽和深色涂装只作对照。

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

**[美国海军陆战队《突击支援》AV-8B 机型表](https://www.marines.mil/Portals/1/Publications/MCWP%203-24%20Assault%20Support.pdf#page=35)** · 区分昼间、夜间与雷达型的感知设备。表内还列出 GAU-12 与多种火箭、导弹，不能据其确认游戏的具体弹数。

**[美国海军 AV-8B 标准特性表，第 2 至 5 页](https://www.history.navy.mil/content/dam/nhhc/research/histories/naval-aviation/naval-aircraft/current-aircraft-inventory/pdf/av-8b.pdf#page=2)** · 三视图、起落架、四个可转向喷口、挂点和炮舱。表中采用早期 F402-RR-406 发动机，不能直接代表后续改型。

**[邓斯福德机场历史学会的第二代鹞式回顾](https://dunsfoldairfield.org/harrier-part-3-of-3/)** · 辅助辨认机鼻上方的红外设备外罩和 Plus 的加长机鼻。其夜间攻击型服役年份和新造数量属于二手史料。

**[美国海军陆战队航空规划，AV-8B 装备页](https://www.aviation.marines.mil/Portals/11/Documents/2017%20Marine%20Aviation%20Plan.pdf?ver=2017-03-23-102943-260#page=234)** · 提供 F402-RR-408、重量、七个挂点及公开航电设备清单。所列包括机队内多种设备，单机装配因批次和任务而异。

## 五、核实状态

模型包围盒按宽 × 高 × 长为 9.2459 × 3.2716 × 14.2877 米。原模 45,290 面，LOD0、LOD1、LOD2 分别为 14,360、3,324、1,349 面，LOD0 为 4 次绘制。模型元数据有 2 处排气锚点。 家族三视图与游戏模型的起落架姿态和外部设备不同。模型长度略大，保留原始包围盒与实拍对照。已核对模型、音频清单和游戏配置。所列公开性能未经独立实测，不能用作项目倍率。实际飞行、手柄及弹着验收以本批实机报告为准。

## 六、本仓映射与待办

单位 `US_AV8B_NightAttack`。元数据 `public/assets/vehicles-v3/v2/meta/US_AV8B_NightAttack.json`。试飞入口 `/play?mode=air-lab&unit=US_AV8B_NightAttack`。配置、武器和声音分别见 `src/程序化地图/固定翼战术支援档案.mjs`、`src/程序化地图/战术支援武器工厂.mjs` 与 `src/程序化地图/载具空间音效.mjs`。

若另行制作悬停，先核对喷口动件与姿态，再分别检查机腹热扰动与声音。
