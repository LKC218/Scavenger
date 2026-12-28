# MQ-1B 捕食者阅读指引

## 文件地图

| 文件 | 用途 |
| --- | --- |
| [百科](百科.md) | 读者视角与游戏操作 |
| [档案](档案.md) | 机型边界、实机资料和仓内映射 |
| [规格](规格.json) | 公开尺寸、载荷和模型绑定 |
| [文献与媒体索引](文献与媒体索引.json) | 按来源查证型号及沿革 |
| [图库清单](图库/来源清单.json)与 5 张 WebP | 核对外观、摄影者、许可与逐图说明 |
| `local-data/武器资料库/WPN-UAV-MQ1B-捕食者无人机/` | `原图/` 保存 DVIDS 公开提供的 2000w_q95 版 JPEG，`来源清单.json` 保存地址、尺寸和摘要 |

## 按任务阅读

- 建模时先读档案第二节和规格中的 `variants[0]`，再看 `scavengerMapping.models[0]`。资产名为 MQ-1，按单位编号对应 B 型。挂载和轮架状态可能影响外包围盒。
- 动画与涂装先看图 01 和档案第六节。浅灰机身与深色轮胎、金属部件有明显明暗差。图 05 的尾翼字母和色带属于拍摄单位。
- 数值查 `src/程序化地图/固定翼侦察与支援档案.mjs` 中的 `US_MQ1B`，再查 `src/程序化地图/无人机任务配置.mjs` 和 `src/程序化地图/数值基底与倍率规范.mjs`。实机资料只作外观与任务背景参考。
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

- SRC-01 [美国空军 MQ-1B Predator 资料表](https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104469/mq-1b-predator/)。核对动力和机体尺寸、多光谱设备、远程机组及两枚导弹的挂载上限。机队数量是历史快照。
- SRC-02 [美国空军空战司令部记录 MQ-1 退役典礼](https://www.acc.af.mil/News/Article-Display/Article/1464691/sun-setting-the-mq-1-predator-the-final-salute/)。核实 2018 年 3 月 9 日克里奇基地的典礼。时间仅指美国空军的 MQ-1。

资料在线查阅，本地没有 PDF 手册。

## 核实状态与待办

已核对 `US_MQ1B` 的 `public/assets/vehicles-v3/v2/meta/US_MQ1B.json`、编译汇总和声音清单。实测包围盒为 16.8745 × 2.4487 × 8.6296 m。核实前端探杆、机轮与天线是否计入公开尺寸。 公开性能未作实机测量。游戏操作见 `src/程序化地图/无人机巡逻.mjs` 和 固定翼试飞台 `/play?mode=air-lab&unit=US_MQ1B`，实战验收另由项目记录。
