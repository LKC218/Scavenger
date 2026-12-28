# F-16V 70批次 · 资料阅读指引

## 一、文件地图

| 文件 | 用途 | 适合查阅时机 |
|---|---|---|
| `百科.md` | 玩家图文、时间轴与术语 | 了解主要辨识点和游戏操作 |
| `档案.md`、`规格.json` | 九维说明与结构化记录 | 核实几何、任务边界和游戏映射 |
| `文献与媒体索引.json` | 公开资料、影像和游戏站点分组 | 回查型号、年份与取值口径 |
| `图库/*.webp`、`图库/来源清单.json` | 实拍、署名、来源与观察点 | 按图号取景或做形态比较 |
| `local-data/武器资料库/WPN-AIR-F16V70-战隼70批次/原图/`、`local-data/武器资料库/WPN-AIR-F16V70-战隼70批次/来源清单.json` | 公开 JPEG、逐图摘要与原始链接 | 核对细节、许可和版本 |
| `Agent阅读指引.md` | 资料使用说明 | 区分公开参数与运行配置 |

## 二、推荐阅读顺序

- 建模与动画先看图 01、02 和档案第二节，再对照模型测量值与 `src/程序化地图/固定翼挂架.mjs`。巴林和斯洛伐克的运营方标志、座舱及外挂未必符合游戏构型。
- 数值先读游戏构型与统一倍率，随后核对模拟事件。主武器 8 枚 GBU-54，副武器 M61，配目标指示吊舱。投放前逐点复核视野。
- 音效先比对 `US_F16_Turbine_New` 的飞行循环和武器事件，再看影像资料。飞行声与游戏内 Block 52 共用循环。图 03 至 06 供地面尺度、反光和遮挡参考，不能用静态照片推导发动机频谱或座舱音效。
- 涂装优先核对图号、部队和摄影环境。图 02 的巴林机带有垂尾旗帜、深浅灰白色块和编号。图 04 中斯洛伐克机的灰色舱身受棚内漫射光影响，不能混成同一套涂装。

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

**[F-16V 验证机首飞](https://news.lockheedmartin.com/2015-10-20-F-16V-Takes-Flight)** · 记录 APG-83 首次随 F-16 飞行。这个日期与新造 Block 70 首飞相隔七年多。

**[巴林首架新造 Block 70 在格林维尔首飞](https://investors.lockheedmartin.com/news-releases/news-release-details/lockheed-martin-announces-successful-first-flight-f-16-block-70/)** · 核对 2023 年 1 月 24 日首飞、地点和巴林首批 16 架的订单背景。

**[洛克希德·马丁 Block 70/72 产品卡](https://www.lockheedmartin.com/content/dam/lockheed-martin/aero/documents/F-16/25-00470_F-16%20Block70_72_Product%20Card_Jan%202025.pdf#page=2)** · 第 2 页给出 APG-83、中置显示屏、机身寿命和整机参数。使用厂商所列米制数值，70 和 72 共享产品表。

**[斯洛伐克 Block 70 抵达莫里斯基地](https://www.dvidshub.net/news/475397/morris-angb-receives-initial-delivery-slovak-f-16-block-70-aircraft)** · 说明美国本土基地培训盟国机组的背景。图 03 至 06 中飞机归斯洛伐克所有。

**[巴林 F-16V 采购意向公报 16-60](https://media.defense.gov/2024/Dec/11/2003606540/-1/-1/0/BAHRAIN_16-60.PDF)** · 列出 F110-GE-129 和 M61 等申请项目。此为采购意向，列项与数量不能用作最终交付证明。

**[美空军的 F-16 与 GBU-54 历史记录](https://www.afcent.af.mil/News/Article/221537/air-force-employs-first-combat-use-of-laser-joint-direct-attack-munition-in-iraq/)** · 说明 GBU-54 名称和 F-16 家族的历史关联，早于 Block 70，不能证明八枚同挂。

## 五、核实状态

模型包围盒按宽 × 高 × 长为 10.2433 × 4.7105 × 15.1006 米。原模 30,007 面，LOD0、LOD1、LOD2 分别为 14,521、2,384、1,334 面，LOD0 为 4 次绘制。模型元数据有 1 处排气锚点。 厂商尺寸为 70/72 产品表口径。本仓包围盒与 Block 52 近似，翼尖外挂和落地姿态未经单独剔除。已核对模型、音频清单和游戏配置。所列公开性能未经独立实测，不能用作项目倍率。实际飞行、手柄及弹着验收以本批实机报告为准。

## 六、本仓映射与待办

单位 `US_F16block70`。元数据 `public/assets/vehicles-v3/v2/meta/US_F16block70.json`。试飞入口 `/play?mode=air-lab&unit=US_F16block70`。配置、武器和声音分别见 `src/程序化地图/固定翼战术支援档案.mjs`、`src/程序化地图/战术支援武器工厂.mjs` 与 `src/程序化地图/载具空间音效.mjs`。

核对游戏机体的座舱分隔、翼尖附件和雷达罩，保留各国照片作为有明确身份的对照。
