# 武器研究档案前台模块（`src/武器资料库/`）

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
