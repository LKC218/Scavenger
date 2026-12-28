# RQ-7 影子阅读指引

## 文件地图

| 文件 | 用途 |
| --- | --- |
| [百科](百科.md) | 读者视角与游戏操作 |
| [档案](档案.md) | 机型边界、实机资料和仓内映射 |
| [规格](规格.json) | 公开尺寸、载荷和模型绑定 |
| [文献与媒体索引](文献与媒体索引.json) | 按来源查证型号及沿革 |
| [图库清单](图库/来源清单.json)与 7 张 WebP | 核对外观、摄影者、许可与逐图说明 |
| `local-data/武器资料库/WPN-UAV-RQ7-影子战术无人机/` | `原图/` 保存 DVIDS 公开提供的 2000w_q95 版 JPEG，`来源清单.json` 保存地址、尺寸和摘要 |

## 按任务阅读

- 建模时先读档案第二节和规格中的 `variants[0]`，再看 `scavengerMapping.models[0]`。单位编号未区分子型。尺寸仅与 TC 3-01.80 图示 B 型对读。
- 动画与涂装先看图 06 和档案第六节。浅色机身、较暗的桨盘和金属发射架。图 06 中的红色地面标记不能转作常驻机身标徽。
- 数值查 `src/程序化地图/固定翼侦察与支援档案.mjs` 中的 `US_RQ7`，再查 `src/程序化地图/无人机任务配置.mjs` 和 `src/程序化地图/数值基底与倍率规范.mjs`。实机资料只作外观与任务背景参考。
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

- SRC-01 [美国陆军 TC 3-01.80，附录 F 图 F-15](https://rdl.train.army.mil/catalog-ws/view/100.ATSC/9132D7F5-95A6-4723-A29E-B1D4B6F8E3CE-1456490341914/tc3_01x80.pdf#page=144)。对照 RQ-7B 的机长、翼展、尾撑与推式螺旋桨。识别图只对应图示构型。
- SRC-02 [美国陆军 ODIN 装备库的 RQ-7 Shadow 条目](https://odin.t2com.army.mil/WEG/Asset/af916751d5431b1a01f69e123a942f80)。区分 A 型早期交付和 B 型开始生产的时间。核对稳定式光电设备与视频回传。
- SRC-03 [美国陆军在 Maple Resolve 14 演习中的影子分队](https://www.army.mil/article/126776/buzzards_provide_eyes_in_the_sky_at_maple_resolve_14)。说明地面分队怎样配合无人机。观察发射架与拦阻回收设备的不同作用。
- SRC-04 [美国陆军第 13 航空团第 2 营告别影子系统](https://www.army.mil/article/275946/shadow_uas_retires_after_decades_of_service)。记录该单位的最后一次飞行和老兵回忆。该日期限于报道中的单位。

资料在线查阅，本地没有 PDF 手册。

## 核实状态与待办

已核对 `US_RQ7` 的 `public/assets/vehicles-v3/v2/meta/US_RQ7.json`、编译汇总和声音清单。实测包围盒为 4.1446 × 0.941 × 3.4003 m。取得带子型的来源后再评估翼展与尾部几何差异。 公开性能未作实机测量。游戏操作见 `src/程序化地图/无人机巡逻.mjs` 和 固定翼试飞台 `/play?mode=air-lab&unit=US_RQ7`，实战验收另由项目记录。
