# F-35A · 资料阅读指引

## 一、文件地图

| 文件 | 查阅用途 |
|---|---|
| `百科.md` | 玩家图文、时间轴、术语与游戏操作 |
| `档案.md`、`规格.json` | 九维说明和结构化尺寸、载荷、原型与运行配置 |
| `文献与媒体索引.json` | 军方和制造商资料、视频、实拍及游戏原站 |
| `图库/*.webp`、`图库/来源清单.json` | 图号、来源页、拍摄日期、作者、许可和重点观察位置 |
| `local-data/武器资料库/WPN-AIR-F35A-闪电II常规型/原图/`、`local-data/武器资料库/WPN-AIR-F35A-闪电II常规型/来源清单.json` | 本地高清 JPEG 与逐文件 SHA-256。通过 `files[].relPath` 与展示清单的 `localOriginalRel` 对照 |
| `Agent阅读指引.md` | 资料范围、版本与核对步骤 |

## 二、推荐阅读顺序

- 建模先读档案第二节和 `variantDataNote`。对照图 01 机背与图 05 斜后方，双垂尾之间只有一处发动机喷口。图 04、05 展示地面装载与空中开舱的不同姿态，适合核对释放点。图 06 是展开起落架后的前向参照。
- 动画核对 `loadoutSpec.stations`、第五批运行挂架和事件。图 04 的埃格林基地飞机同时使用内部与外部装载，图 05 只证明舱门在飞行展示中打开。八枚小直径弹来自游戏两组选项，实拍没有确认这个组合的认证或使用情况。
- 数值取 [Broken Arrow Stats](https://brokenarrowstats.com/unit/f-35a-294/) 的游戏选项 1031、1036，随后核对 `src/程序化地图/固定翼战术支援档案.mjs` 和全局倍率。实机资料表不参与游戏费用和射程计算。
- 声音先查 `US_F35_Turbine_New`，再逐个查武器事件和可试听文件。图 02 只有一个发动机亮点。游戏机炮借用已有 GAU-12 声音，射击节奏与弹量按 GAU-22 的游戏配置给出，未采到其专用录音。
- 涂装以原图编号和拍摄单位为依据。图 01 的深灰机背、图 03 的浅色警示三角与图 06 进气口周围的明暗差可供对照。表演队与空军国民警卫队涂装来自不同单位。

## 三、规格字段速查

| 字段 | 内容 | 单位 |
|---|---|---|
| `variants[0].lengthOverallM / wingspanM / heightM` | 实机长、翼展、高 | 米 |
| `loadoutSpec.stations[]` | 安装位置和证据范围 | 逐项说明 |
| `scavengerMapping.models[0].measuredBoundsM` | 游戏机体宽、高、长 | 米 |
| `scavengerMapping.models[0].lod0Tris / drawCallsLod0` | 归档 LOD0 面数和绘制次数 | 三角面、次 |
| `scavengerMapping.gameplayConfig.currentValues` | 主副武器、视野要求与费用 | 枚、游戏脉冲、点 |
| `scavengerMapping.audioAssets[]` | 事件名、试听地址与替代关系 | 游戏音源 |

## 四、本地 PDF 与外部文献

本次保留原图和在线文献链接。没有本地 PDF，以下资料按原发布单位的版次查阅。

- [F-35 三型对照表 · 2021 年版](https://www.f35.com/content/dam/lockheed-martin/aero/f35/documents/FG21-00000_001F35FastFacts2_2021.pdf#page=2)。同一版图表按 A、B、C 三列列出机高、空重和推力等级。生产批次或后续数据卡有改动时需注明资料年份。
- [F-35A 机型资料卡](https://www.f35.com/content/dam/lockheed-martin/aero/f35/documents/F-35A%20Product%20Card.pdf#page=2)。对照 F135-PW-100、机内燃油和载重，区分全机武器载荷与内埋数量。
- [F-35 任务系统设计与验证](https://www.f35.com/content/dam/lockheed-martin/eo/documents/webt/F-35_Mission_Systems_Design_Development_and_Verification.pdf#page=13)。从第三代头盔显示系统图识别显示组件。试验论文与不同机队的装机记录分别核对。

## 五、核实状态

机体尺寸、空重及最大重量等级采用洛克希德·马丁 2021 年三型对照表。机高包含地面状态，运行机体的包围盒反映静态模型，起落架姿态会改变高度。 已回读本仓模型元数据、构型选项和音源路径。静态照片只供外形观察，飞行节拍、弹药扣减和声画同步需要通过实战事件验证。

## 六、本仓映射与待办

单位 `US_F35A`。先看 `public/assets/vehicles-v3/v2/meta/US_F35A.json`，再对照 `src/程序化地图/战术支援武器工厂.mjs` 和 `src/程序化地图/固定翼挂架.mjs`。在[试飞台](http://127.0.0.1:8800/play?mode=air-lab&unit=US_F35A)核对机体，在[正式战场](http://127.0.0.1:8800/play)验证任务。

机体版的翼下外观无法反映舱内余量。照片中的舱门运动不属于已验证的模型动画。分左右出口检查离架事件，复核机炮声音替代标注，以及换模后已投弹药不回填。
