# F-35B · 资料阅读指引

## 一、文件地图

| 文件 | 查阅用途 |
|---|---|
| `百科.md` | 玩家图文、时间轴、术语与游戏操作 |
| `档案.md`、`规格.json` | 九维说明和结构化尺寸、载荷、原型与运行配置 |
| `文献与媒体索引.json` | 军方和制造商资料、视频、实拍及游戏原站 |
| `图库/*.webp`、`图库/来源清单.json` | 图号、来源页、拍摄日期、作者、许可和重点观察位置 |
| `local-data/武器资料库/WPN-AIR-F35B-闪电II短距型/原图/`、`local-data/武器资料库/WPN-AIR-F35B-闪电II短距型/来源清单.json` | 本地高清 JPEG 与逐文件 SHA-256。通过 `files[].relPath` 与展示清单的 `localOriginalRel` 对照 |
| `Agent阅读指引.md` | 资料范围、版本与核对步骤 |

## 二、推荐阅读顺序

- 建模先读档案第二节和 `variantDataNote`。升力风扇舱盖位于座舱后方，图 02 和图 06 可辨认它升起时的形态。图 03 是关闭时的侧影，图 01 是武器舱打开时的机腹轮廓。三种状态分别记录，不能用机背装置代替机腹舱门。
- 动画核对 `loadoutSpec.stations`、第五批运行挂架和事件。图 01 实际释放的是 GBU-12。美国海军另有 BF-2 试飞机的非对称装载记录，左右两侧可有不同装具。两者都没有将本游戏的三轻一重选项确认为实机标准配置。[4]
- 数值取 [Broken Arrow Stats](https://brokenarrowstats.com/unit/f-35b-295/) 的游戏选项 1041、1044，随后核对 `src/程序化地图/固定翼战术支援档案.mjs` 和全局倍率。实机资料表不参与游戏费用和射程计算。
- 声音先查 `US_F35_Turbine_New`，再逐个查武器事件和可试听文件。单发巡航与垂直降落时的升力系统处于不同工作状态。游戏只实现常规飞行声，轻重弹分别映射哨音与弹着。
- 涂装以原图编号和拍摄单位为依据。图 01 试验机 BF-1 的彩绘垂尾仅用于辨认试验机。图 03 为 VMFA-121 的低对比灰色机体，图 06 的逆光主要用于观察轮廓。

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
- [F-35B 机型资料卡 · FG19-00608](https://www.f35.com/content/dam/lockheed-martin/aero/f35/documents/FG19-00608_002%20Product%20Card%20F-35B%20media.pdf#page=2)。列出该版内油、航程、短距起飞与垂直着陆指标。与 2021 年三型对照表分列。

## 五、核实状态

机体尺寸、空重及最大重量等级采用洛克希德·马丁 2021 年三型对照表。机高包含地面状态，运行机体的包围盒反映静态模型，起落架姿态会改变高度。 已回读本仓模型元数据、构型选项和音源路径。静态照片只供外形观察，飞行节拍、弹药扣减和声画同步需要通过实战事件验证。

## 六、本仓映射与待办

单位 `US_F35B`。先看 `public/assets/vehicles-v3/v2/meta/US_F35B.json`，再对照 `src/程序化地图/战术支援武器工厂.mjs` 和 `src/程序化地图/固定翼挂架.mjs`。在[试飞台](http://127.0.0.1:8800/play?mode=air-lab&unit=US_F35B)核对机体，在[正式战场](http://127.0.0.1:8800/play)验证任务。

左右两舱各有一种弹药。同一任务内两种武器都发出投弹指令，仅按指令种类无法区分库存。追加多个轻弹目标和一个重弹目标，核对连续编号、左右出口、失锁保弹和复飞恢复。
