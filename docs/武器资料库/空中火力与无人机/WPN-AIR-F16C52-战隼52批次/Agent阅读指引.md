# F-16C 52批次 · 资料阅读指引

## 一、文件地图

| 文件 | 用途 | 适合查阅时机 |
|---|---|---|
| `百科.md` | 玩家图文、时间轴与术语 | 了解主要辨识点和游戏操作 |
| `档案.md`、`规格.json` | 九维说明与结构化记录 | 核实几何、任务边界和游戏映射 |
| `文献与媒体索引.json` | 公开资料、影像和游戏站点分组 | 回查型号、年份与取值口径 |
| `图库/*.webp`、`图库/来源清单.json` | 实拍、署名、来源与观察点 | 按图号取景或做形态比较 |
| `local-data/武器资料库/WPN-AIR-F16C52-战隼52批次/原图/`、`local-data/武器资料库/WPN-AIR-F16C52-战隼52批次/来源清单.json` | 公开 JPEG、逐图摘要与原始链接 | 核对细节、许可和版本 |
| `Agent阅读指引.md` | 资料使用说明 | 区分公开参数与运行配置 |

## 二、推荐阅读顺序

- 建模与动画先看图 01、02 和档案第二节，再对照模型测量值与 `src/程序化地图/固定翼挂架.mjs`。战隼两型的游戏模型外包络接近，翼下原始静态挂载和当前任务的弹种、数量可能不同。
- 数值先读游戏构型与统一倍率，随后核对模拟事件。主武器 12 枚 Mk.82 SnakeEye，副武器 M61。拖线生成落点，坐标盲投不授予目标视野。
- 音效先比对 `US_F16_Turbine_New` 的飞行循环和武器事件，再看影像资料。夜间起飞的单股亮焰可参考图 05。机炮、投放和空中哨音按游戏事件分轨，勿将起飞录像的环境混响当作机身固有声音。
- 涂装优先核对图号、部队和摄影环境。对照图 02、03 可定位垂尾上的 SOUTH CAROLINA、169 FW 与机号。两种深浅灰色随光线变化，照片里的深色字带是单位标志。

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

**[美国空军国民警卫队第 138 联队 F-16 资料卡](https://www.138fw.ang.af.mil/Portals/34/documents/F-16%20Fact%20Sheet%20Small.pdf#page=2)** · 美国空军通用尺寸、单座与双座、动力选项、装备及批次节点。机体尺寸按该页英制原值换算，数据未限定某国采购构型。

**[希腊 Block 52 Advanced 交接与发动机构型](https://news.lockheedmartin.com/2009-03-19-Lockheed-Martin-Hellenic-Air-Force-Celebrate-Inauguration-of-Newest-Advanced-F-16-Fighter)** · 区分早期批次、52+ 与 Advanced，并列出后者的单座、双座和发动机选择。此处订单不计作美国装备数量。

**[普惠 F100 发动机产品资料](https://www.rtx.com/en/prattwhitney/products/military-engines/f100)** · F100-PW-229 额定推力与发动机谱系。推力来自发动机产品页，与整机规格中的概括值分列。

## 五、核实状态

模型包围盒按宽 × 高 × 长为 10.2433 × 4.7108 × 15.1006 米。原模 46,205 面，LOD0、LOD1、LOD2 分别为 14,529、2,915、1,310 面，LOD0 为 4 次绘制。模型元数据有 1 处排气锚点。 官方资料卡英制与米制数值有舍入差异。模型含翼尖附件，不能直接由总宽反推机翼缩放比。已核对模型、音频清单和游戏配置。所列公开性能未经独立实测，不能用作项目倍率。实际飞行、手柄及弹着验收以本批实机报告为准。

## 六、本仓映射与待办

单位 `US_F16block52`。元数据 `public/assets/vehicles-v3/v2/meta/US_F16block52.json`。试飞入口 `/play?mode=air-lab&unit=US_F16block52`。配置、武器和声音分别见 `src/程序化地图/固定翼战术支援档案.mjs`、`src/程序化地图/战术支援武器工厂.mjs` 与 `src/程序化地图/载具空间音效.mjs`。

对照挂架模块的运行时可见部件与离架事件，避免把油箱或吊舱误当剩余航弹。
