# AC-130J 阅读指引

| 文件 | 用途与时机 |
| --- | --- |
| 百科.md | 玩家入口与按键说明 |
| 档案.md | 美术、机型沿革、实现边界 |
| 规格.json | 尺寸和仓内绑定 |
| 图库/来源清单.json 与五张 WebP | 动件和涂装核对 |
| 文献与媒体索引.json | 复核机型和任务配置 |
| local-data/武器资料库/WPN-AIR-AC130J-幽灵骑士炮艇机/ | 原图、来源与校验信息 |

建模先看 variants[0] 的 lengthOverallM、wingspanM、heightM（米），再看 scavengerMapping.models[0].measuredBoundsM（米）。动画与涂装先看 05、03，再核对档案二、六。声音按 scavengerMapping.audioAssets 的键查库。游戏数值查 scavengerMapping.gameplayConfig.module。严禁用动画行程反推数值。

无本地 PDF。文献 SRC-01 列示机组与设备，适合辨认炮艇型。C-130 系列资料只作动力与桨型对照。更新时同步规格、图库、版本和总索引。

## 第七批核对

`scavengerMapping.models` 分别列出 J 型与 Base 旧机体。两者保留各自的模型边界与炮口，默认双炮、出动价格与整备资格统一。核对 `src/程序化地图/固定翼炮艇构型.mjs` 和 `固定翼炮艇档案.mjs`，在光电模式测试数字键，地图编队另测。三炮机身 2072 见 [AC-130U 档案](../WPN-AIR-AC130U-幽灵II炮艇机/档案.md)。五张原图已按原摘要核对，未替换。独立包只有家族循环声，击发和弹着仍依赖正式库。
