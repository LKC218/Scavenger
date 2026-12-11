# Scavenger 百科全书前台模块（`src/百科全书/`）

本模块为面向玩家与工程师的**装备图文百科全书阅读端**，通过统一主服务挂载于 `http://127.0.0.1:8800/codex` 与 `/codex/<codexSlug>`（同时支持主服务快捷入口 `codex`）。

## 文件清单与职责

- [`index.html`](index.html)：百科全书壳页，复用全局 `Code SSOT V2.3`（`/ui/令牌.css`、`/ui/组件.css`、`/ui/favicon.svg`），包含顶栏品牌回首页、即时搜索框与 `Ctrl+K` 面板触发器、暗夜/暖纸双主题切换钮、3D 武器库直达、阅读进度条、全库命令检索弹窗及图库灯箱。
- [`百科.css`](百科.css)：方案 B（编辑出版杂志长卷）双主题排版样式（`--cx-*` 局部变量，暗夜军刊与 `[data-cx-theme="paper"]` 暖纸印本、电影卷首与双主题浅雾/暗幕遮罩、左目录 + 中限宽 `680px` 正文 + 右双标签可滚粘性栏、三视图蓝图透明融底网格、`Ctrl+K` 面板、实拍↔3D 滑杆及跨装备横评台）。严格不新增/重定义 `--ui-ch-*`/`--ui-state-*` 全局语义令牌，无原生 `<select>` 与容器 `transform: scale()`。
- [`应用.mjs`](应用.mjs)：路由与交互控制器，拉取 `/weapon-vault-docs/索引.json`、各条目 `百科.md` 与 `图库/来源清单.json`，管理杂志刊物首页与已阅进度、电影卷首与三栏排版、底部触底兜底 `Scrollspy`、Marginalia 边缘旁注双向联动、脚注跳转自动展开来源折页、蓝图灯箱焦点归位与 `createEscStack()` ESC 栈管理（完整兼容 `__CODEX_OFFLINE__` 离线模式）。
- [`正文渲染.mjs`](正文渲染.mjs)：零 DOM 依赖的 `codex-md-v1` Markdown 解析与渲染器，自动裁剪空章节，将 `facts` 要点卡、`timeline` 型号时间轴、`glossary` 术语旁注编号与扩展表、`ingame` 游戏单位卡片与实拍/3D 对照、`> [!TIP]`/`> [!NOTE]` 杂志注记块及 `[^n]` 脚注转换为结构化 HTML，并透传 `isBlueprint` 蓝图标记。
- [`检索与横评.mjs`](检索与横评.mjs)：局部偏好管理（`scavenger.codex.theme.v1` / `scavenger.codex.read.v1`）、`Ctrl/Cmd+K` 全局命令检索控制器、按需「实拍 ↔ 本仓 3D」对比滑杆及基于实拉 `facts` 数据的动态多装备横评工作台。

## 读者层与资料层分工

- **只读输入契约**：本模块仅消费 `docs/武器资料库/索引.json`、各条目的读者层正文 `百科.md`、`图库/来源清单.json` 与 `图库/*.webp`；严禁将 SHA-256、内部 `WPN-` 编号、`local-data/` 本机路径或开发待办暴露到玩家正文界面。
- **局部阅读偏好**：仅使用 `scavenger.codex.theme.v1`（暗夜/暖纸主题）与 `scavenger.codex.read.v1`（已阅条目列表），与全站 `scavenger.ui.*` 规范键完全隔离。
- **关联考据档案与规范**：
  - 完整考据参数、Agent 阅读指引与本地 PDF 原件见 [研究档案前端](../武器资料库/README.md)（`127.0.0.1:8800/dev/weapon-vault`）
  - 写作语法与双层分工规范见 [武器资料库规范与模板](../../docs/武器资料库/规范与模板.md)
  - 方案 B 升级实施说明见 [百科全书方案B升级-实施计划](../../docs/武器资料库/百科全书方案B升级-实施计划.md)
  - 全站统一路由由 [启动主服务.py](../../scripts/启动主服务.py) 提供
