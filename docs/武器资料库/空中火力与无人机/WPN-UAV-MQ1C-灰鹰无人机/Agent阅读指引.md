# MQ-1C 灰鹰阅读指引

## 文件地图

| 文件 | 用途 |
| --- | --- |
| [百科](百科.md) | 读者视角与游戏操作 |
| [档案](档案.md) | 机型边界、实机资料和仓内映射 |
| [规格](规格.json) | 公开尺寸、载荷和模型绑定 |
| [文献与媒体索引](文献与媒体索引.json) | 按来源查证型号及沿革 |
| [图库清单](图库/来源清单.json)与 7 张 WebP | 核对外观、摄影者、许可与逐图说明 |
| `local-data/武器资料库/WPN-UAV-MQ1C-灰鹰无人机/` | `原图/` 保存 DVIDS 公开提供的 2000w_q95 版 JPEG，`来源清单.json` 保存地址、尺寸和摘要 |

## 按任务阅读

- 建模时先读档案第二节和规格中的 `variants[0]`，再看 `scavengerMapping.models[0]`。采用 2014 年陆军基础型的英尺换算值。模型长度有差异，不能据此认定为增程型。
- 动画与涂装先看图 06 和档案第六节。浅灰机身与深色螺旋桨形成反差。图 01、04 的桨尖色带和图 03 的光电窗口反光受视角影响。
- 数值查 `src/程序化地图/固定翼侦察与支援档案.mjs` 中的 `US_MQ1C`，再查 `src/程序化地图/无人机任务配置.mjs` 和 `src/程序化地图/数值基底与倍率规范.mjs`。实机资料只作外观与任务背景参考。
- 声音按 `scavengerMapping.audioAssets[0].assetId` 回查 `public/assets/audio/runtime-audio-manifest.json`。轻型螺旋桨无人机共用飞行循环，仅核对正式声音清单，不作实机录音认定。

## 规格字段速查

| 路径 | 含义与单位 |
| --- | --- |
| `variants[0].wingspanM / heightM / lengthOverallM` | 公开翼展、机高和机长，单位为米。未列值不推算 |
| `loadoutSpec.stations` | 公开任务设备和游戏边界 |
| `scavengerMapping.models[0].measuredBoundsM` | 模型宽、高、长，单位为米 |
| `scavengerMapping.models[0].lod0Tris` | 近景三角形数 |
| `scavengerMapping.gameplayConfig` | 试飞入口、规则与数值来源 |

## 外部资料

- SRC-01 [美国陆军 MQ-1C Gray Eagle 系统资料](https://www.army.mil/article/137593/mq_1c_gray_eagle_unmanned_aircraft_system_uas)。核对基础型尺寸、重油发动机及侦察、通信中继和武器载荷。不要套用到后来的增程型。
- SRC-02 [美国陆军在塔吉试用 MQ-1C 的报道](https://www.army.mil/article/48677/army_unit_flies_new_unmanned_aircraft_in_iraq)。早期部队如何与航空旅协作。试用时间早于后续普遍列装。
- SRC-03 [美国陆军在阿拉斯加拍摄的灰鹰](https://www.dvidshub.net/image/2535867/gray-eagle)。核实飞行照片的时间地点。图 06 用于观察长翼及起落架布局。

资料在线查阅，本地没有 PDF 手册。

## 核实状态与待办

已核对 `US_MQ1C` 的 `public/assets/vehicles-v3/v2/meta/US_MQ1C.json`、编译汇总和声音清单。实测包围盒为 17.0229 × 2.4704 × 9.5525 m。核查模型前后伸出部件以及资产对应批次，保留实测值。 公开性能未作实机测量。游戏操作见 `src/程序化地图/无人机巡逻.mjs` 和 固定翼试飞台 `/play?mode=air-lab&unit=US_MQ1C`，实战验收另由项目记录。
