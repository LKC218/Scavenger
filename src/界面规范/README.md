# 全局 UI/UX 共享规范源（Code SSOT V2.3）

本目录是项目所有运行期界面与交互的**单一样式、交互、动效与标绘数据源**，已按 [单端口整合与正式开发规范-实施计划](../../docs/单端口整合与正式开发规范-实施计划.md) 收口升级至 **V2.3（A3 烟炭双金 × B2 战术微描边 × C4 外柔内锐 × M2 物理弹力流体 Kinetic Spring × 全套共享 UI 组件 × 540p 复古微缩基线）** 正式体系，对应规范说明见 [全局 UI/UX 规范](../../docs/全局UI-UX规范.md)。

## 文件职责

| 文件 | 职责 | 消费端引用路由 |
| --- | --- | --- |
| `令牌.css` | 三层 A3 烟炭双金色阶（含 L1 轻烟炭毛玻璃表面与模糊令牌 `--ui-bg-pod`/`--ui-bg-pod-solid`/`--ui-bg-hud-glass`/`--ui-bg-obsidian`/`--ui-blur-hud`/`--ui-blur-overlay`/`--ui-rim-glass` 与 `[data-ui-glass="glass\|solid"]` / `prefers-reduced-transparency` 降级作用域）、7 维零撞色语义通道、C4 倒角、4px 栅格、V2.1 `[data-ui-size]` 原生三档物理尺码令牌组（`--ui-sz-*`）、5 级 Z-Index 与 **V2.3 M2 物理弹力流体动效令牌**（`--ui-motion-scale`、`--ui-dur-instant/micro/standard/panel/exit/cinematic`、`--ui-ease-enter/exit/flip/mech`、`--ui-motion-*` 及 `[data-ui-motion="spring\|esports\|reduced"]` / `[data-motion-tier="productive"]` 作用域） | `/ui/令牌.css` |
| `组件.css` | **两级毛玻璃规范容器**（L1 常驻 HUD 轻烟炭毛玻璃 `.ui-pod`/`.ui-vd-card`/`.ui-gp-context-bar`/`.ui-deploy-trigger`/`.ui-hud-toast` vs L2 菜单深景深毛玻璃 `.ui-overlay-glass`）、L1/L2/L3 按钮（彻底零 `scale()` 改垂直物理按压）、`.ui-select`（自动 `.is-dropup` + 弹力入场）、输入框 `.ui-input`/`.is-error`、开关 `.ui-toggle`、军工暗金极细滚动条 `.ui-scroll`、**双图集兵牌共享原语 `.ui-veh-sprite-stage` / `.ui-veh-sprite` / `.ui-veh-sprite.is-poster`**（优先全库 129 车（空 52 + 地 77）2:3 流派 B 海报单图集 `2880×3960` (12×11)，保留 3/4 银白战术微浮雕图集 `2016×1386` 作为兼容回退，零 `scale()` 与零 `drop-shadow` 实时滤镜）、方案 A 8 槽连续扇区军工仪表盘轮盘 `.ui-wheel`/`.ui-wheel-svg`/`.ui-wheel-slot`/`.ui-wheel-center`、跨页共享载具参数详情卡与兵牌悬停精简浮卡（`.ui-vd-card`/`.ui-vd-card--dossier`/`.ui-vd-hover`）、模态窗/暂停 `.ui-modal`/`.ui-pause-grid`（含 `.is-leaving` 快撤退场）、分级 Toast、空态/骨架屏、4C 三行安全区 HUD 骨架、V2.2 实战扩展基元、方案 II 主机手柄 HUD 基元、**方案 3 贴顶居中超级灵动刘海顶栏（单层 `::before` + 6 段 `mask-image` 裁切无缝反圆角 / `.ui-topbar-notch` / `.ui-topbar-fillet` / `.ui-topbar-ring` / `.ui-topbar-drawer` / `.ui-topbar-sat` / `.ui-topbar-arc-handle`）、L1 毛玻璃伴生胶囊增援钮（`.ui-deploy-trigger` / `.ui-deploy-trigger-dot`）、悬浮子岛倒计时 Toast（`.ui-hud-toast`）**与增援发牌桌、方案 A 电影左右双刃（`.ui-cmd-blade` / `.ui-pause-blade` / `.ui-pause-sitrep-blade` / 无框 `.ui-ctrl-grid`）、**V2.3 第 9 节共享物理弹力动效基元**（`.ui-flip-strip` / `.ui-flip-ink` / `.is-flip-enhanced` / `.ui-slot-roll` / `.ui-slot-roll-track` / `.ui-reticle-brackets` / `.ui-spotlight` / `.ui-motion-card` / `.ui-motion-drawer` / `.ui-motion-modal`）及 **第 15 节全站共享系统设置双刃工作区 `.ui-settings-shell`** | `/ui/组件.css` |
| `场内视觉.css` | 五层空间秩序、12 兵种通道着色、贴地双环、车底去框透视名牌、`540p` 复古微缩对照及三级碰撞原地降级态 | `/ui/场内视觉.css` |
| `交互控件.mjs`、`控件/*.mjs` | 共享 `交互控件.mjs` 纯具名聚合门面（完整保留全站 54 项导出）与 `src/界面规范/控件/` 下 8 个零循环依赖子模块（`常量与基础工具`、`基础控件与偏好`、`命令页签与轮盘`、`载具详情与悬停卡`、`输入模式与焦点导航`、`重型卡片与部署动效`、`弹力流体动效原语`、`立绘与海报图集`）：承载 `createEscStack`、`bindUiSelect`/`bindAllUiSelects`、`createUiSizeController`、双图集立绘原语、V2.3 `UI_MOTION_SPEC`/动效控制器/FLIIP 原语、`loadUiPrefs`/`saveUiPrefs`、全局输入模态与键帽切换器、手柄情景提示条、跨页二维焦点导航器、`createToastManager`、8 槽战术轮盘引擎、跨页载具详情组件与 Web Audio `playUiSfx` | `/ui/交互控件.mjs`、`/ui/控件/*.mjs` |
| `系统设置面板.mjs` | 全站共享方案 A 系统设置双刃工作区单源模块（`mountSystemSettingsPanel` / `resolveDualSenseDiagnosticState` / `SETTINGS_CAT_META`），由主入口 `/settings` 与 `/play` 战局暂停层 1:1 挂载，提供 4 模块 16 项偏好绑定（含 `hudGlassMode`）、贴右渐隐视觉示意刃、DualSense WebHID 延迟按需加载与五态硬件诊断及 `R` 键重置（受 `isActive()` 门控） | `/src/界面规范/系统设置面板.mjs` |
| `图标与标绘.mjs` | **6 大程序化矢量资产族**唯一源码：正式品牌标识（`BRAND_IDENTITY` / `BRAND_LOGO_LAYERS` 生化肃清三楔盾）、12 类武器库兵种剪影（含 `tank/heli/plane` 兼容别名）、固定 4 大通用武器剪影（`WEAPON_ICONS`）、4 枚 ISO 情景警示图标、28 枚 HUD 战术功能图标（含 `airdrop` 样式 2 分瓣实心战术空投伞）、**PS5 / Xbox 双套手柄矢量键标**、线框幽灵标绘、车底防叠字引擎、4 级视距 `span` 战术图标分层与簇聚合及固定翼贴地范围圈/35°转向虚弧 | `/ui/图标与标绘.mjs` |
| `favicon.svg` | 全站唯一浏览器标签图标单源（生化肃清三楔盾 24×24 光学精简版，由 `启动主服务.py` 等服务端动态读取分发） | `/favicon.svg`、`/ui/favicon.svg` |
| `index.html`、`规范页.css`、`规范页.mjs` | 统一主端口 `http://127.0.0.1:8800/ui-spec` 活体规范展示台（含 **01~09 全展区**：品牌标识、V2.2 全组件状态机、540p 双层沙盒、4px 栅格/尺码安全区、08 实战扩展与 **09 V2.3 物理弹力流体动效实验室**） | `/ui-spec` |

## 约束边界

- 任何已接入模块不得复制本目录下的颜色令牌或载具剪影路径，必须通过唯一主端口白名单静态路由 `/ui/*` 同源加载，由 [检查项目结构.py](../../scripts/检查项目结构.py) 自动校验。
- **三向同源防滞后铁律**：新增或修改语义令牌、组件基元、剪影/情景图标、标绘原语或偏好键后，必须在同一轮内同步更新核心源码、`/ui-spec` 活体规范台、[全局 UI/UX 规范](../../docs/全局UI-UX规范.md) 及 [检查项目结构.py](../../scripts/检查项目结构.py) 的同步门禁清单；禁止只改核心源码或业务页而遗漏 `/ui-spec`，禁止在正式模块使用原生 `<select>` 或对 HUD 容器施加 `transform: scale()`。
- 自动化验证证据保存在已忽略目录 `local-data/界面规范/`（或统一主服务 `local-data/主服务/V001-c7c1e6f7/`）。
