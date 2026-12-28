# 全局 UI/UX 共享规范源（Code SSOT V3.0）

战术侧射在[输入模式与焦点导航](控件/输入模式与焦点导航.mjs)按 `side_hold` 和 `side_point` 区分单发、点射、连射与装填。规范台的「侧射连发」「侧射单发」与[实战说明](../../docs/全局UI-UX规范.md#炮艇手柄侧射)共用提示条。

[输入模式与焦点导航](控件/输入模式与焦点导航.mjs) 的 `recon_point` 与 `recon_sweep` 分别提示观察区选点、航线侦察拖线。规范台和实战共用。见[全局 UI/UX 规范](../../docs/全局UI-UX规范.md#无人机手柄选点)。

V009 的 [watchFieldMotion](制图终端/适配.mjs) 统一响应系统减动、极简和电竞极速。短时动画结束或中断时释放订阅，光圈收尾仅交接一次。打开规范台首章「制图纹理与机械缓动参数」可看到当前动效状态。见[正式规范](../../docs/全局UI-UX规范.md)和[七档窗口回归](../../scripts/界面规范/README.md#制图终端收尾)。

设置中的「引擎与无线电」沿用 `vehicleAudioEnabled` 和 `vehicleAudioVolume`。镜头缩放只影响空间音效，详见[战场无线电验收](../../docs/音效与渲染/战场无线电首轮-实战验收.md)。

共享设置区分本页生效、写入成功和保存失败。活体示例位于 `/ui-spec#ui-copy`。 术语见[全局 UI 文案规范](../../docs/全局UI文案规范.md)。

本目录是项目所有运行期界面与交互的**单一样式、交互、动效与标绘数据源**，已按 [单端口整合与正式开发规范-实施计划](../../docs/单端口整合与正式开发规范-实施计划.md) 收口升级至 **V3.0（工业制图与机械终端 × 全套共享 UI 组件 × 540p 复古微缩基线）** 正式体系，对应规范说明见 [全局 UI/UX 规范](../../docs/全局UI-UX规范.md)。

## 制图终端

[大厅字标](大厅字标.mjs) 的 `createLobbyWordmark` 提供 SCAVENGER B1 V008 原稿。大厅与活体规范台第 03 区分别挂载一次，避免同页重复遮罩 ID。[转场](制图终端/转场.mjs) 读取分组的 `data-title-step`，保留 SVG 自身定位。左上秃鹫徽章和组合标继续由 [图标与标绘](图标与标绘.mjs) 提供。

[罗盘](制图终端/罗盘.mjs) 由导航入口一次安装。轻触或 T 保留完整转盘，长按、拖动或 N 打开五站快选。按下时捕获指针，取消、切页或失焦清除计时和动画。选站复用适配层的路由与宿主跳转函数。[触感](制图终端/触感.mjs) 在大厅与手册共用倾角和按压回弹，按钮离场可调用返回的复位函数。样式见[表盘](制图终端/表盘.css)。

[工作台](制图终端/工作台.mjs)加载编号导航和选中反馈，[样式](制图终端/工作台.css)按 data-sheet 分区。`setSheetFilter` 通过交互控件门面导出，复用 `bindUiSelect` 与浏览器顶层弹出机制。规范台首屏可以试选编号。业务页禁止复制表盘或另设快捷键监听器。

[光圈.mjs](制图终端/光圈.mjs) 的 `playFieldIris` 使用已有 aperture 几何与 YHMX 九叶绘制函数，负责普通实战入场及规范台光圈演示。取消、结束和后台超时均释放画布。业务层负责实际加载进度、暂停动作和交接时机。

[适配层的 `AIRBASE_SITES`](制图终端/适配.mjs)为大厅标尺、总览和导航转盘提供空军基地与湖岸两站的编号、名称和坐标。主入口通过 `installFieldTerminal` 的 `getPlayLabel` 与 `getContext` 提供当前对局按钮文字、大厅地标索引与出击编队。每次打开时读取，弧片、中心战术视窗与读屏提示使用同一份状态。导航组件不保存对局模式。

[入口](制图终端/入口.mjs) 管理快捷键与懒加载，[导航](制图终端/导航.mjs) 连接原生模态框、六项路由与焦点，[战术视窗](制图终端/战术视窗.mjs) 与 [机场浮雕数据](制图终端/机场浮雕数据.mjs) 以原生 WebGL2 绘制 Scavenger 原创 Airbase 9×9km 3D 立体微缩浮雕沙盘（真实高程场 `fwidth` 抗锯齿超细等高线 + 850 栋真建筑 3D 实体挤出 + 09/27 跑道 + 信号黄激光扫掠与六栏目光学聚焦，无 WebGL2 时自动降级 Canvas 2D Hillshade），[适配](制图终端/适配.mjs) 连接偏好与减动模式。[转场](制图终端/转场.mjs) 管理可打断的页面遮罩。[手册](制图终端/手册.mjs) 在 [/ui-spec](http://127.0.0.1:8800/ui-spec) 读取真实令牌和双指针算法。壳体交互来源、保留项和使用边界见 [REF-004](../../docs/技术资料库/外部参考/REF-004-YHMX工业制图与机械导航拆解.md) 与 [MIT 声明](制图终端/LICENSE.md)。

## 文件职责

| 文件 | 职责 | 消费端引用路由 |
| --- | --- | --- |
| `令牌.css` | 三层 制图与状态色阶（含 L1 轻烟炭毛玻璃表面与模糊令牌 `--ui-bg-pod`/`--ui-bg-pod-solid`/`--ui-bg-hud-glass`/`--ui-bg-obsidian`/`--ui-blur-hud`/`--ui-blur-overlay`/`--ui-rim-glass` 与 `[data-ui-glass="glass\|solid"]` / `prefers-reduced-transparency` 降级作用域）、7 维零撞色语义通道、C4 倒角、4px 栅格、V2.1 `[data-ui-size]` 原生三档物理尺码令牌组（`--ui-sz-*`）、5 级 Z-Index 与 **V3.0 机械导航与控件反馈令牌**（`--ui-motion-scale`、`--ui-dur-instant/micro/standard/panel/exit/cinematic`、`--ui-ease-enter/exit/flip/mech`、`--ui-motion-*` 及 `[data-ui-motion="spring\|esports\|reduced"]` / `[data-motion-tier="productive"]` 作用域） | `/ui/令牌.css` |
| `组件.css` | **两级毛玻璃规范容器**（L1 常驻 HUD 轻烟炭毛玻璃 `.ui-pod`/`.ui-vd-card`/`.ui-gp-context-bar`/`.ui-deploy-trigger`/`.ui-hud-toast` vs L2 菜单深景深毛玻璃 `.ui-overlay-glass`）、L1/L2/L3 按钮（彻底零 `scale()` 改垂直物理按压）、`.ui-select`（自动 `.is-dropup` + 弹力入场）、输入框 `.ui-input`/`.is-error`、开关 `.ui-toggle`、军工暗金极细滚动条 `.ui-scroll`、**双图集兵牌共享原语 `.ui-veh-sprite-stage` / `.ui-veh-sprite` / `.ui-veh-sprite.is-poster`**（优先全库 129 车（空 52 + 地 77）2:3 流派 B 海报单图集 `2880×3960` (12×11)，保留 3/4 银白战术微浮雕图集 `2016×1386` 作为兼容回退，零 `scale()` 与零 `drop-shadow` 实时滤镜）、方案 A 8 槽连续扇区军工仪表盘轮盘 `.ui-wheel`/`.ui-wheel-svg`/`.ui-wheel-slot`/`.ui-wheel-center`、跨页共享载具参数详情卡与兵牌悬停精简浮卡（`.ui-vd-card`/`.ui-vd-card--dossier`/`.ui-vd-hover`）、模态窗 `.ui-modal`（含 `.is-leaving` 快撤退场）、分级 Toast、空态/骨架屏、4C 三行安全区 HUD 骨架、V3.0 实战扩展基元、方案 II 主机手柄 HUD 基元、**制图仪表条（直边底板 / `.ui-topbar-notch` / `.ui-topbar-rail` / `.ui-topbar-ring` / `.ui-topbar-drawer` / `.ui-topbar-sat` / `.ui-topbar-arc-handle`）、信号黄切角增援钮（`.ui-deploy-trigger` / `.ui-deploy-trigger-dot`）、悬浮子岛倒计时 Toast（`.ui-hud-toast`）**与增援目录、操作指南（`.ui-pause-drawer` / `.ui-ctrl-grid`）、**V3.0 第 9 节共享物理弹力动效基元**（`.ui-flip-strip` / `.ui-flip-ink` / `.is-flip-enhanced` / `.ui-slot-roll` / `.ui-slot-roll-track` / `.ui-reticle-brackets` / `.ui-spotlight` / `.ui-motion-card` / `.ui-motion-drawer` / `.ui-motion-modal`）及 **第 15 节全站共享系统设置双刃工作区 `.ui-settings-shell`** | `/ui/组件.css` |
| [载具标注](制图终端/载具标注.mjs)、[样式](制图终端/载具标注.css) | 实战六角编号、图纸引注、顶部双箭头、碰撞避让与宽度自适应。在[规范台第 05 区](http://127.0.0.1:8800/ui-spec#vehicle-mark-controls)切换常态、选中和多状态 | [实战标注约定](../../docs/全局UI-UX规范.md#实战载具标注-v007) |
| `场内视觉.css` | 五层空间秩序、12 兵种通道着色、贴地双环、车底去框透视名牌、`540p` 复古微缩对照及三级碰撞原地降级态 | `/ui/场内视觉.css` |
| `交互控件.mjs`、`控件/*.mjs` | 共享 `交互控件.mjs` 纯具名聚合门面（完整保留全站 54 项导出）与 `src/界面规范/控件/` 下 8 个零循环依赖子模块（`常量与基础工具`、`基础控件与偏好`、`命令页签与轮盘`、`载具详情与悬停卡`、`输入模式与焦点导航`、`重型卡片与部署动效`、`弹力流体动效原语`、`立绘与海报图集`）：承载 `createEscStack`、`bindUiSelect`/`bindAllUiSelects`、`createUiSizeController`、双图集立绘原语、V3.0 `UI_MOTION_SPEC`/动效控制器/FLIIP 原语、`loadUiPrefs`/`saveUiPrefs`、全局输入模态与键帽切换器、手柄情景提示条、跨页二维焦点导航器、`createToastManager`、8 槽战术轮盘引擎与跨页载具详情组件 | `/ui/交互控件.mjs`、`/ui/控件/*.mjs` |
| `系统设置面板.mjs` 与 `系统设置/` | 全站共享 B2.1 全景底栏系统设置单源模块（`mountSystemSettingsPanel` / `resolveDualSenseDiagnosticState` / `SETTINGS_CAT_META`），由主入口 `/settings` 与 `/play` 战局暂停层 1:1 挂载，提供 4 分类偏好绑定、画面与 HUD 联动、真实声源试听、设备诊断、范围恢复和 `R` 键重置。取景、控件、试听、诊断分别拆入 `效果演示.mjs`、`偏好控件.mjs`、`声源试听.mjs`、`设备诊断.mjs`，样式集中于 `全景设置.css` | `/src/界面规范/系统设置面板.mjs` |
| `图标与标绘.mjs` | **6 大程序化矢量资产族**唯一源码：正式品牌标识（`BRAND_IDENTITY` / `BRAND_LOGO_LAYERS` 秃鹫 E V.02，`scavenger-vulture-v2`）、12 类武器库兵种剪影（含 `tank/heli/plane` 兼容别名）、固定 4 大通用武器剪影（`WEAPON_ICONS`）、4 枚 ISO 情景警示图标、28 枚 HUD 战术功能图标（含 `airdrop` 样式 2 分瓣实心战术空投伞）、**PS5 / Xbox 双套手柄矢量键标**、线框幽灵标绘、车底防叠字引擎、4 级视距 `span` 战术图标分层与簇聚合及固定翼贴地范围圈/35°转向虚弧 | `/ui/图标与标绘.mjs` |
| `favicon.svg` | 全站唯一浏览器标签图标单源（秃鹫 E V.02，`buildBrandFaviconSvgString()` 导出的墨黑底标签图标，由 `启动主服务.py` 等服务端动态读取分发） | `/favicon.svg`、`/ui/favicon.svg` |
| `index.html`、`规范页.css`、`规范页.mjs` | 统一主端口 `http://127.0.0.1:8800/ui-spec` 活体规范展示台（含 **01~09 全展区**：品牌标识、现行控件状态、540p 双层沙盒、4px 栅格/尺码安全区、08 实战扩展与 **09 V3.0 物理弹力流体动效实验室**） | `/ui-spec` |

## 约束边界

规范台只演示现用组件。第 7 节对照左上增援与右上雷达，第 8.2 节只展示攻击和机动两页，第 8.7 节使用直边仪表与系统抽屉，第 8.8 节保留增援分类、卡片速览、选点数量和发收牌，第 8.9 节展示操作指南、研发弹窗和共享设置入口。实战暂停的完整索引与转盘在 `/play` 按 Esc 查看。界面合成提示音保持静音，兼容导出只服务既有调用。停用组件时同步更新展示、就绪检查、[结构检查](../../scripts/检查项目结构.py)和[双浏览器回归](../../scripts/界面规范/README.md)。

- 任何已接入模块不得复制本目录下的颜色令牌或载具剪影路径，必须通过唯一主端口白名单静态路由 `/ui/*` 同源加载，由 [检查项目结构.py](../../scripts/检查项目结构.py) 自动校验。
- **三向同源防滞后铁律**：新增或修改语义令牌、组件基元、剪影/情景图标、标绘原语或偏好键后，必须在同一轮内同步更新核心源码、`/ui-spec` 活体规范台、[全局 UI/UX 规范](../../docs/全局UI-UX规范.md) 及 [检查项目结构.py](../../scripts/检查项目结构.py) 的同步门禁清单；禁止只改核心源码或业务页而遗漏 `/ui-spec`，禁止在正式模块使用原生 `<select>` 或对 HUD 容器施加 `transform: scale()`。
- 自动化验证证据保存在已忽略目录 `local-data/界面规范/`（或统一主服务 `local-data/主服务/V001-c7c1e6f7/`）。

规范台第 08 节以左舷盘旋演示 `drawGroundOrbitZone` 与 `drawAirTurnArc` 共用 `turnDir`。见[全局规范](../../docs/全局UI-UX规范.md)。
