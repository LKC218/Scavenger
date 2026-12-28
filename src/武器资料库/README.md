# 武器研究档案前台模块（`src/武器资料库/`）

第七批新增 [AC-130U](../../docs/武器资料库/空中火力与无人机/WPN-AIR-AC130U-幽灵II炮艇机/档案.md) 和 [RQ-170](../../docs/武器资料库/空中火力与无人机/WPN-UAV-RQ170-哨兵无人侦察机/档案.md)。AC-130J 同列 Base 旧机体。核对机身选项 2071 和 2072 的炮位与整备费，核对哨兵图 01 的美空军实拍和图 05 的游戏航线。原图入口读取本地清单的 `files[].relPath`。三型分别有 7、5、5 张图。

第六批 B-52H、B-2、F-117 和 F-15EX 各有五张带来源的实拍。按 `scavengerMapping.gameplayConfig.optionIds` 核对游戏构型，按 `variants` 查实机尺寸。[第六批设计卡](../../docs/地图与载具/固定翼第六批实施设计卡-V001.md)说明游戏视野和固定挂载。[图鉴实机脚本](../../scripts/程序化地图/验证战术支援图鉴实机.py)以 `--batch 6` 核验本版在线、离线和百科图片。

第五批大黄蜂与闪电 II 各含两份档案。查看 F-35B 时，按图 01 的武器舱、图 02 的升力风扇开口和图 04 的翼下外挂分别核对。`scavengerMapping.gameplayConfig.optionIds` 记录游戏槽位。F-35A 机炮使用 GAU-12 声音代替，试听说明中标明音源。

固定翼的装备清单可在 `loadoutSpec.stations` 中按安装位置描述。音频映射可用 `previewUrl` 指定本地单条声源，缺省时沿用机型声源。

第四批的鹞式与战隼分四份档案。核对实物时先读 `variantDataNote`、图库的 `variant` 与图注，再看「本仓映射」中的游戏构型。机炮余量按游戏脉冲计。飞行、武器和弹着音源各有独立预览。高清照片通过 `/api/weapon-vault/local-files` 读取本地清单的 `files[].relPath`，与图库的 `localOriginalRel` 一一对应。

02 工作台使用纸面目录和编号导航。打开图片查看器时暂停导航快捷键。 见[工作台与调试面板](../../docs/全局UI-UX规范.md#工作台与调试面板)。

本模块为 `docs/武器资料库/`（`weapon-vault-v1`）面向 AI Agent 与研发考据的**活体研究档案工作台**，统一挂载于 `http://127.0.0.1:8800/dev/weapon-vault`（面向玩家的图文阅读端见 [百科全书](../百科全书/README.md) `http://127.0.0.1:8800/codex`）。

## 文件清单与职责

- [`index.html`](index.html)：研究档案壳页，复用全局 `Code SSOT V2.3`（`/ui/令牌.css`、`/ui/组件.css`），提供跳转玩家百科全书、技术资料库、空运试验台与 3D 武器库入口，零内联脚本与零原生 `<select>`。
- [`样式.css`](样式.css)：双栏响应式工作台、型号对比表、涂装色票、分类实拍图库与全屏灯箱样式（严格遵循 V2.3 动效令牌与零容器 `scale()` 约束）。
- [`应用.mjs`](应用.mjs)：前端逻辑入口，加载 `/weapon-vault-docs/索引.json` 与单武器 `规格.json` / `文献与媒体索引.json` / `图库/来源清单.json` / `档案.md` / `Agent阅读指引.md`，支持旋翼吊运（`slingAndCargoSpec`）与固定翼武器挂载（`loadoutSpec`、`variantColumns`、`acousticNotes`）双模泛化渲染，自动探测 `/api/weapon-vault/local-files` 挂载的 `local-data` 高清原图与公有领域 PDF，并接入 `/api/vehicle-audio-map`、`/armory?unit=...` 与 `/codex/<slug>` 互通跳转。

## 关联文档与工具

- 总库索引与分工规范：[docs/武器资料库/README.md](../../docs/武器资料库/README.md)、[docs/武器资料库/规范与模板.md](../../docs/武器资料库/规范与模板.md)
- 玩家百科全书前台：[src/百科全书/README.md](../百科全书/README.md)
- 离线单文件导出：[scripts/武器资料库/导出离线图鉴.py](../../scripts/武器资料库/导出离线图鉴.py)
- 统一服务挂载：[scripts/启动主服务.py](../../scripts/启动主服务.py)
