# RQ-4B 全球鹰阅读指引

## 文件地图

| 文件 | 用途 |
| --- | --- |
| [百科](百科.md) | 读者视角与游戏操作 |
| [档案](档案.md) | 机型边界、实机资料和仓内映射 |
| [规格](规格.json) | 公开尺寸、载荷和模型绑定 |
| [文献与媒体索引](文献与媒体索引.json) | 按来源查证型号及沿革 |
| [图库清单](图库/来源清单.json)与 6 张 WebP | 核对外观、摄影者、许可与逐图说明 |
| `local-data/武器资料库/WPN-UAV-RQ4B-全球鹰高空侦察机/` | `原图/` 保存 DVIDS 公开提供的 2000w_q95 版 JPEG，`来源清单.json` 保存地址、尺寸和摘要 |

## 按任务阅读

- 建模时先读档案第二节和规格中的 `variants[0]`，再看 `scavengerMapping.models[0]`。美国空军系列资料表用于尺寸参考，游戏单位未注明批次。
- 动画与涂装先看图 06 和档案第六节。灰色机身，侧光下机鼻与背部发动机形成两道凸起。夜间影像只作轮廓与灯位参考。
- 数值查 `src/程序化地图/固定翼侦察与支援档案.mjs` 中的 `US_RQ4B`，再查 `src/程序化地图/无人机任务配置.mjs` 和 `src/程序化地图/数值基底与倍率规范.mjs`。实机资料只作外观与任务背景参考。
- 声音按 `scavengerMapping.audioAssets[0].assetId` 回查 `public/assets/audio/runtime-audio-manifest.json`。全球鹰独立飞行循环，仅核对正式声音清单，不作实机录音认定。

## 规格字段速查

| 路径 | 含义与单位 |
| --- | --- |
| `variants[0].wingspanM / heightM / lengthOverallM` | 公开翼展、机高和机长，单位为米。未列值不推算 |
| `loadoutSpec.stations` | 公开任务设备和游戏边界 |
| `scavengerMapping.models[0].measuredBoundsM` | 模型宽、高、长，单位为米 |
| `scavengerMapping.models[0].lod0Tris` | 近景三角形数 |
| `scavengerMapping.gameplayConfig` | 试飞入口、规则与数值来源 |

## 外部资料

- SRC-01 [美国空军 RQ-4 Global Hawk 资料表](https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104516/rq-4-global-hawk/)。对照动力、尺寸、续航与远程机组分工。资料表跨多个批次，部分日期为当年计划。
- SRC-02 [美国空军 RQ-4B 调查报告第 11 页的机型介绍](https://www.afjag.af.mil/Portals/77/AIB-Reports/2021/6AUG21%20ACC%20RQ-4%20GFAFB%20AIB%20Report.pdf#page=11)。核对 RQ-4B 与 Block 40 的命名关系。仅引用机型介绍。
- SRC-03 [美国空军在关岛拍摄的 RQ-4B](https://www.dvidshub.net/image/8662164/unmanned-unmatched)。照片说明明确标注 B 型及其地面动目标指示能力。图 06 可核对起飞姿态。

资料在线查阅，本地没有 PDF 手册。

## 核实状态与待办

已核对 `US_RQ4B` 的 `public/assets/vehicles-v3/v2/meta/US_RQ4B.json`、编译汇总和声音清单。实测包围盒为 39.7729 × 4.2245 × 14.5729 m。核对起落架姿态及参考平面，再判断是否存在机高度量差。 公开性能未作实机测量。游戏操作见 `src/程序化地图/无人机巡逻.mjs` 和 固定翼试飞台 `/play?mode=air-lab&unit=US_RQ4B`，实战验收另由项目记录。
