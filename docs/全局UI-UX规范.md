# 全局 UI/UX 规范 V3.0（工业制图与机械终端）

界面文字遵循[全局 UI 文案规范](全局UI文案规范.md)。玩家操作、状态反馈、键位及无障碍名称与 [规范台文案示例](http://127.0.0.1:8800/ui-spec#ui-copy) 同步。设置保存失败时，状态文字与指示点同时使用警告色，并保留原因提示。

> 本规范为项目所有运行期网页端三维界面与工具台的**唯一权威设计基准（Code SSOT V3.0）**，与源码目录 [src/界面规范/](../src/界面规范/README.md) 及唯一主服务活体规范台 `http://127.0.0.1:8800/ui-spec` 保持代码同源，由 [检查项目结构.py](../scripts/检查项目结构.py) 自动校验全仓一致性；架构整合路线见 [单端口整合与正式开发规范-实施计划](单端口整合与正式开发规范-实施计划.md)。

---

## 一、工业制图与机械终端

[watchFieldMotion](../src/界面规范/制图终端/适配.mjs) 统一监听系统减动和站内动效档位。转盘、罗盘、按钮、工作台入场、套印与光圈在切入减动时就地收束。光圈只交接一次，完成或主动取消须退订。恢复完整动效后不重播已结束的入场。机场和武器库在页面隐藏或模态导航打开时停止绘制，恢复可见后只重启当前场景。

全局以 [YHMX 3.0.1 拆解](技术资料库/外部参考/REF-004-YHMX工业制图与机械导航拆解.md) 和工程师确认的 [V001 六页样本](界面预览/工业制图与机械终端-V001-4dc72a/README.md) 为视觉基准。正式实现由 [令牌](../src/界面规范/令牌.css)、[组件](../src/界面规范/组件.css) 和 [制图终端](../src/界面规范/制图终端/入口.mjs) 共同提供。打开 [活体手册](http://127.0.0.1:8800/ui-spec#field-manual) 可核对实值、拖动指针和重播转场。

| 设计项 | 规则 |
|---|---|
| 表面 | `--ui-paper` 纸白 #F5F5F3 承载参数与档案，`--ui-ink` 墨黑 #171819 用于正文及暗面。浅底用墨字，深底用纸白字。 |
| 强调 | `--ui-signal` 信号黄 #FFEF00 标出主操作、当前指针和焦点。黄底配墨字。警告、敌我和通道色保留独立语义。`--ui-graphite` 中性灰 #777A7D 用于刻度和非关键线条。 |
| 排印 | Anybody 用于大标题，FieldSC 为 Noto Sans SC 中文子集，Martian Mono 用于仪表数字与编号。缺字回落系统中文字体。字体及 OFL 声明随 `public/assets/ui/field-terminal/` 提供。 |
| 分区 | 用留白、细线与编号组织信息。`--ui-dot-grid` 用于纸面，`--ui-registration` 用于定位斜纹，`--ui-cut-end` 用于主操作切角。表面圆角 3/4px，控件 2px，圆形留给仪表、开关和已有状态标识。 |
| 动效 | `--ui-ease-glide` 平移、`--ui-ease-shutter` 快门、`--ui-ease-blade` 弧片、`--ui-ease-lift` 提升、`--ui-ease-orbit` 转盘反馈。控件的弹力、FLIP 与按压仅用于局部响应。 |

### 导航、转场与保留项

- `installFieldTerminal` 绑定 `.ui-field-trigger` 与 T。大厅、武器库、设置的手柄菜单键同样可用。首次打开才挂载 `.ui-field-terminal`。方向键、滚轮、拖动和左摇杆切换，点击弧片或中心、按确认键进入。Esc 关闭并归还焦点。文本输入与已有模态优先。
- [installFieldCompass](../src/界面规范/制图终端/罗盘.mjs) 与完整转盘共用入口与路由。长按 286 ms、拖动 6 px 或按 N 打开 `.ui-field-compass`。站点间隔 34°，0 至 4 依次为大厅、武器库、百科、地图工坊和设置。方向键环绕、滚轮逐格、Enter 确认，拖回起点或 Esc 取消。松手只执行一次。出击保留在完整转盘和大厅。首次快选不挂载转盘地形。
- [installFieldTactile](../src/界面规范/制图终端/触感.mjs) 只用于稳定的按钮。两轴以 4.3 Hz、阻尼比 0.68 跟随指针。按下时独立 scale 通道在 112 ms 内到达 0.945，松手回弹 460 ms。触摸跳过倾斜，系统减动、极简和电竞极速跳过弹簧与按压缩放。可在 [规范台](http://127.0.0.1:8800/ui-spec#field-manual) 操作导航和「演示套印转场」复核。
- `dialDay` 仅保存转盘明暗，默认深色。中心地形是机场示意图。六项入口依次为武器库、作战、地图工坊、百科、设置、大厅。在同一主入口内，选择「自由演训」后，转盘的作战弧片和中心标签同步显示「进入演训」，确认进入 `/play?mode=sandbox`。工坊始终使用独立入口。实战沿用原有指令轮盘。关闭和页面隐藏时暂停地形刷新。
- `createFieldNeedles` 驱动指针与滞后针。`mountFieldManual` 复用该算法。`playFieldGate` 在大厅、武器库、设置和手册分别使用 528、485、526、535ms 的山脊、切片、纸带和套印。新转场先取消旧遮罩 `.ui-field-wipe`。系统减动、极简和电竞极速跳过整页动画。
- V005 的武器库采用偏轴展台、切角纸页和可收起目录。档案缩略图响应点击、方向键和滚轮。设置保留共享面板，分类编号与右栏预览同步。百科首页以取景框和胶片呈现现有封面，文章保留长卷阅读与两套主题。三页复用现有令牌、减动偏好与章节缓动。详见[主入口](../src/主入口/README.md)和[百科全书](../src/百科全书/README.md)。
- 大厅保留制图终端左空右重版式与顶部/底部机械交互壳，三维舞台升级为 100% 原创基于 Airbase 9×9km 真实大地图的 **程序化地标展件引擎**（`大厅展件引擎.mjs` 与 `src/主入口/地标建模/` 五大模块）：默认呈现 `01 空军基地中枢`（跨谷 ALS 脉冲助航灯桥、09 跑道端头、悬挑外倾空管塔台与双联双弦钢拱巨型机库），标尺可丝滑切换 `02 西南重工高炉`（跨谷管廊栈桥、59m 高炉与 45° 斜桥料车、三联热风炉、六联筒仓与球罐）与 `03 东南湖岸天际`（实时平面镜微漪倒影湖面、跨湖引桥、95m 摩天在建塔楼与回转平头塔吊、现代板楼与 48m 肋拱穹顶），支持等高线纸白融底、切景斜扫快门、真实内部构造 `C` 键工程剖切与 `L` 键线稿模式。停用原视频、条状玻璃与悬空飞机。展台独立于出击编队，保留模式滑块、Airbase 9km 战区总览和出击快门。全站 UI 点击与合成提示音效当前阶段统一退役静音（保留载具引擎、武器与无线电战场音频）。实战左下角手牌坞与左侧增援目录完整保留 2:3 流派 B 个性化彩色兵牌海报。三维画布遵循 [540p 渲染基线](渲染风格与分辨率基线规范.md)，高清 UI 独立合成。

### V006 实战制图与暂停

- `/play` 与自由演训采用 [制图界面](../src/程序化地图/实战/制图界面.css)。下文旧刘海、卫星圆钮、全彩海报与双刃暂停的说明保留为既有组件兼容记录，正式实战的外观以本节为准。常驻 HUD 使用短边框、纸面读数与信号黄焦点。保持原生高清层、540p 三维画布、指令轮盘和手柄提示层分离。战区加载完成前保留真实进度。
- [playFieldIris](../src/界面规范/制图终端/光圈.mjs) 复用九叶几何与非线性开度。总时长 548 ms，31.5% 收拢、34% 交接、37.6% 开启。只在普通入场或[规范台](http://127.0.0.1:8800/ui-spec#field-manual)点击「实战光圈」时分配临时画布，结束即释放。减动与电竞模式不绘制九叶光圈。
- 顶栏视向取自主镜头。名牌数字和单体兵牌对应当前可操作编队的 1 至 6 键，合并多单位的兵牌不标单一数字。点击、切页和部署不等待转场。小地图继续使用当前图层与坐标网，短屏按实际舞台高度排列右侧按钮。
- Esc 或点击时钟暂停。左侧五个动作和[暂停转盘](../src/程序化地图/实战/暂停转盘.mjs)共用同一组按钮。转盘显示暂停时的小地图快照，滚轮、拖动、方向键预选，中心或 Enter 确认。操作指南和设置先于暂停页退出。战报沿用游戏的结算快照。F8 → 实战制图只读检查画幅、入场状态和临时画布数量。

### 材质与路由

  - **材质性能分级（L1 / L2 两级毛玻璃规范）**：
    - **L1 轻烟炭毛玻璃（常驻 HUD）**：依托 `540p` 轻负载画布与 GPU 甜点半径，方案 3 顶栏 / 卫星圆钮 / 伴生增援钮 / 悬浮 Toast、左/中/右常驻 `.ui-pod` 舱、增援发牌桌、详情/悬停卡与手柄底条统一采用 `rgba(13, 15, 22, 0.74)` + `blur(10px) saturate(1.16)`（`--ui-blur-hud`）+ `1px` 顶部微光边（`--ui-rim-glass`）；支持全局偏好键 `hudGlassMode`（`'glass'` 默认毛玻璃 / `'solid'` 极速实底，对应 `[data-ui-glass]` 作用域）并自动遵循 `@media (prefers-reduced-transparency: reduce)` 降级为不透底实色；
    - **L2 深景深毛玻璃（全屏/模态浮层）**：暂停菜单、设置背景与模态确认弹窗保持 `blur(14px~22px)`（`--ui-blur-overlay` / `--ui-bg-overlay-glass`）拉开景深层次。
- **唯一活体规范路由**：
  - 统一主端口子路由：`http://127.0.0.1:8800/ui-spec`（由 [启动主服务.py](../scripts/启动主服务.py) 挂载），全部运行界面统一通过 `/ui/*` 同源引用。

---

### 工作台与调试面板

[工作台样式](../src/界面规范/制图终端/工作台.css)与[工作台交互](../src/界面规范/制图终端/工作台.mjs)共用 `.ui-sheet-index`。00 是规范台，01 至 08 是资料、音效和手柄工作台，09 至 11 是实时试验台。01 至 08 点击黄底编号或按 T 打开机械转盘。输入框、已展开的筛选列表、图片查看器、资产抽屉和调试面板优先处理自己的操作。场景页沿用原快捷键。

- 目录与正文使用纸白和墨黑，信号黄指示当前项。保留预览画布、音频表头、实时 HUD 和调试面板的深色读数区。栏目按 32 毫秒间隔入场，复用 `settle` 和 `snap`。减动或电竞模式下跳过这两段位移。
- `setSheetFilter` 用现有 `bindUiSelect` 生成 `.ui-sheet-filter`。外层值与 change 事件供业务查询，弹层避开滚动容器裁切。方向键移动，回车确认，Esc 先关列表，Tab 继续移动焦点。规范台首屏的工作台索引可直接试用。
- 编辑器与实验场共用实战制图样式。F8 保留按需挂载、拖动、折叠、分页与 Esc 退出，面板关闭后不绑定工作台动效。

## 二、三层全局语义色令牌（单一数据源注册表）

所有运行模块的语义颜色必须直接通过 `/ui/令牌.css` 引入，严禁在各模块 CSS/JS 中私自复制或重定义通道/状态颜色常量：

### 1. Tier 1 基础色阶与 Tier 2 表面／文字阶梯

| 令牌名 | 基准值 | 用途边界 |
| --- | --- | --- |
| `--ui-bg-canvas` | `#101417` | 暗面底层画布 |
| `--ui-bg-pod` / `--ui-bg-pod-solid` | `rgba(13, 15, 22, 0.74)` / `rgba(19, 20, 28, 0.94)` | 常驻 HUD 舱 L1 轻烟炭毛玻璃底色与 `solid` 极速实底回落 |
| `--ui-bg-pod-elevated` | `#1b2125` | 浮层卡片与下拉浮层不透底深烟炭实底 |
| `--ui-bg-hud-glass` / `--ui-bg-hud-glass-hover` / `--ui-bg-hud-glass-solid` | `rgba(13, 15, 22, 0.74)` / `0.84` / `rgba(16, 18, 26, 0.95)` | 顶栏、卫星圆钮、伴生增援钮、悬浮 Toast 与落点退避条 L1 玻璃态及悬停/实底令牌 |
| `--ui-blur-hud` / `--ui-blur-overlay` | `blur(10px) saturate(1.16)` / `blur(18px) saturate(1.16)` | L1 常驻 HUD 甜点半径与 L2 模态遮罩景深模糊（`solid` 与降透态自动归 `none`） |
| `--ui-bg-obsidian` / `--ui-line-obsidian` / `--ui-rim-glass` | `rgba(11, 13, 19, 0.76)` / `14%` 纯白透线 / 顶部 1px 13% 白高光 | 方案 3 贴顶刘海单层毛玻璃底面、轮廓描边与顶部微光棱边 |
| `--ui-bg-overlay-glass` | 斜向烟炭暖金渐变 | 暂停菜单、设置背景与模态确认浮层 L2 深景深毛玻璃底面 |
| `--ui-bg-slot` | `rgba(35, 37, 48, 0.88)` | 常规按钮、卡片、分段器与指令槽底色 |
| `--ui-line-subtle` / `--ui-line-base` / `--ui-line-strong` | `9%` / `19%` / `34%` 纯白透线 | 三级细边框阶梯（常规轮廓与悬停强化） |
| `--ui-text-primary` | `#f5f5f3` | 主标题、呼号与核心数值读数（AAA 对比度） |
| `--ui-text-secondary` | `#c6cace` | 副文本与说明信息 |
| `--ui-text-muted` | `#999fa4` | 辅助微标、键帽与静默注释 |
| `--ui-text-inverse` | `#171819` | 信号黄 CTA 与纯白扫光焦点条上的反色墨黑文字 |

### 2. Tier 3 七维零撞色全局语义通道与状态色注册表

| 语义层级 | 令牌名清单 | 主色值 | 适用范围 |
| --- | --- | --- | --- |
| **地面载具通道** | `--ui-ch-ground`、`--ui-ch-ground-inner`、`--ui-ch-ground-fill` | `#38e5c0` / `#9bf5e0` | 坦克/步战/侦察/火炮/防空/反坦克/补给车贴地双环、名牌、地面航路与卡片左标 |
| **旋翼直升机通道（30m）** | `--ui-ch-heli`、`--ui-ch-heli-inner`、`--ui-ch-heli-fill` | `#68c8ff` / `#bae4ff` | 武装与运输直升机贴地双环、30m 垂直虚线、空中幽灵与名牌 |
| **固定翼攻击机通道（234m）** | `--ui-ch-plane`、`--ui-ch-plane-inner`、`--ui-ch-plane-fill` | `#b197fc` / `#dcd0ff` | 攻击机/战机/无人机**贴地主范围圈**（起伏高程采样 + 中心 100% 透空 + 贴轮廓深紫内缘柔光带 + 双层虚线描边与像素自适应切线箭头）、地面圆心十字、垂足同步滑动跟踪点、机头 `35°` 空中转向导引虚弧、高空航路与名牌 |
| **特殊战备通道** | `--ui-ch-special`、`--ui-ch-special-inner`、`--ui-ch-special-fill` | `#ff8c38` / `#ffd0a6` | 特种无人战备（如 `ZHONGYA-04 喷火型`）武器库分类高亮、卡片左标与档案徽章 |
| **选中焦点与主激活** | `--ui-state-select`、`--ui-state-select-inner`、`--ui-state-select-fill` | `#ffef00` / `#fff78f` | 信号黄主 CTA、选中外环、高空机身四角锁定框与键盘焦点环 |
| **警戒 / 队列 / 待定** | `--ui-state-warn`、`--ui-state-warn-fill` | `#ffb800` | 工业琥珀黄：生化警戒灯、分区寻路准备路径与低弹药预警 |
| **敌对 / 拒收 / 高危** | `--ui-state-danger`、`--ui-state-danger-fill` | `#ff5266` | 尸潮红区、障碍拒收红色幽灵、危急脉冲与不可逆危险确认按钮 |
| **生化毒雾 / 洗消** | `--ui-state-toxic`、`--ui-state-toxic-fill` | `#a8f22c` | 酸蚀污染区、防毒面具警示与生化洗消专控按钮 |
| **安全 / 后勤就绪** | `--ui-state-safe`、`--ui-state-safe-fill` | `#3cd69f` | 补给走廊、安全区占领就绪与健康耐久基色 |

---

## 三、字体、4px 空间栅格、尺码、Z-Index 与动效令牌

- **字体栈与等宽铁律**：展示标题 `--ui-font-display`（窄体展示）、主正文 `--ui-font-sans`、遥测/键帽/倒计时 `--ui-font-mono`（强制启用 `font-variant-numeric: tabular-nums`，杜绝高频刷新抖动）。
- **字阶令牌**：`--ui-fs-2xl`（`26px`） / `--ui-fs-xl`（`20px`） / `--ui-fs-lg`（`16px`） / `--ui-fs-md`（`13.5px`） / `--ui-fs-sm`（`12px`） / `--ui-fs-xs`（`11px`） / `--ui-fs-2xs`（`10px`）。
- **4px 空间步长、三档控件高度与原生物理三档尺码令牌组（`--ui-sz-*`）**：`--ui-sp-1`（`4px`）～`--ui-sp-8`（`32px`）；基础控件高度 `--ui-h-compact: 28px` / `--ui-h-standard: 36px` / `--ui-h-primary: 44px`。在战斗 HUD 或高分屏桌面容器标记 `[data-ui-size="compact"|"lg"|"xl"]` 后，由 `/ui/令牌.css` 自动激活 `--ui-sz-*` 物理尺度变量（如 `--ui-sz-btn-h`: `28px / 36px / 40px`、`--ui-sz-select-h`: `25px / 32px / 36px`、`--ui-sz-cmd-cell-h`: `48px / 68px / 78px`、`--ui-sz-mm-w`: `206px / 292px / 336px`）；**严禁对整体 HUD 容器使用 `transform: scale()` 放大**，确保任何桌面尺寸均原生高清锐利，且进入 `16:9` / `21:9` 540p 小窗时自动降回 `compact`。
- **共享交互引擎与全套业务组件**：由 [交互控件.mjs](../src/界面规范/交互控件.mjs) 统一导出 `createEscStack`（严格 LIFO 回退栈）、`bindUiSelect`/`bindAllUiSelects`（`.is-dropup`＋键鼠导航）、`createUiSizeController`、`loadUiPrefs`/`saveUiPrefs`（含 `hudGlassMode` L1 轻烟炭毛玻璃/极速实底切换、独立 `vehicleAudioEnabled` / `vehicleAudioVolume` 载具空间引擎音偏好键、540p 仅远景 3D 深度自然景深偏好键 `dofMode`、战术雷达视觉风格偏好键 `minimapThemeMode`（`'auto'` 双态联动小窗军图微光 B+ ↔ `M` 键展开大地图暗 P31 磷光绿雷达 / `'military_glow'` / `'phosphor_radar'`）及 6 项手柄偏好键 `inputPromptMode` / `psConfirmSwap` / `dualsenseTriggerIntensity` / `dualsenseHapticIntensity` / `dualsenseGyroEnabled` / `dualsenseSpeakerEnabled`，与菜单 `sfxEnabled` 完全解耦）、**全局输入模态与 5 类键帽原语自动切换器**（`createInputModeController`、`applyInputKeycaps`，在 `body[data-input-mode="gamepad"]` 下自动放宽 540p 紧凑态复合键帽容积并驱动轮盘提示同步）、**主机手柄底部情景提示条引擎**（`resolveGamepadContextHints`、`renderGamepadContextBar`，与 `.ui-gp-context-bar` 联动输出 AoE IV 极简动态提示胶囊）、**跨页共享 DOM 二维焦点导航器**（`createFocusNavigator`，支持 `.ui-select`/`.ui-range`/`.ui-toggle` 与模态焦点陷阱，全程零提示音与零 `transform: scale()`，焦环样式 `.is-gp-focus`）、`createToastManager`、`syncCmdPagerIndicator`、`runCmdPageTransition`、**面板平滑高度收缩插值器**（`animatePanelHeight`，支持可中断展开/收起与分类/搜索高度过渡，严格遵守 `prefers-reduced-motion` 并自动维护 `hidden` 属性）、**炉石厚重感发收牌物理引擎**（`CARD_WEIGHT_PROFILES`、`resolveCardWeightProfile`、`createHeavyCardAnimator`，按重锤/装甲/空勤三级重量驱动 3D 离桌悬空投影、顶点扫光、重力砸槽微顿帧、整坞回弹、邻卡涟漪、火星粒子与离线 Web Audio 金属音效）、**方案 A 连续八扇区战术轮盘引擎**（`TACTICAL_WHEEL_CONFIG`、`resolveWheelSectorFromVector`、`clampWheelVisualCenter`、`canCommitWheelSlot`、`renderTacticalWheel`、`renderTacticalWheelRay`）、**跨页共享载具参数详情组件**（`renderVehicleDetailCard`、`renderVehicleHoverCard`、`attachDeckHoverCardController`）与 Web Audio `playUiSfx`；[组件.css](../src/界面规范/组件.css) 统一提供 `.ui-input`（含 `.is-error`）、`.ui-toggle`、`.ui-scroll`（5px 军工暗金极细自定义滚动条，彻底替代 Windows 原生亮白粗滑条）、`.ui-gp-glyph`、`.is-gp-focus`、**方案 II 主机手柄专属实战 HUD 基元**（`.ui-cmd-wep-grid.is-diamond` / `.ui-cmd-diamond-hub` 物理菱形 `△/○/□/×` 武器盘、`.ui-banner-card.is-gp-live-focal` 原生宽度焦点卡活化 Live PiP、`.ui-card-cg-badge` `[1]~[6]` 编组角标、`.ui-card-min-tick` 聚合最低血/油红刻线与 `.ui-gp-context-bar` 贴底极简情景提示条，统一 L1 毛玻璃与零 `transform: scale()`）、`.ui-wheel` / `.ui-wheel-svg` / `.ui-wheel-slot` / `.ui-wheel-center`（方案 A 8 槽连续扇区军工仪表盘轮盘：按住 `Space` / `L1+R1` 无限外延甩选 + 轻按单击兼容 + 中心死区与边角自动内推防裁切 + 激活绿弧/悬停金边/冷却弧/禁用斜纹/空槽退隐五态区分 + 零 UI 提示音）、`.ui-vd-card` / `.ui-vd-hover`（跨页共享载具详情卡与底部兵牌悬停精简浮卡，L1 毛玻璃且零 `transform: scale()`，`.ui-vd-card--dossier` 无框档案保持零模糊）、`.ui-modal` / `.ui-pause-grid`、`.ui-toast-stack`、`.ui-empty` / `.ui-skeleton` 与 `.ui-hud-grid` 4C 三行骨架（已彻底清退零消费的旧 `.ui-cat-rail`、`.ui-cmd-slot`、`.ui-command-list`、`.ui-capsule`、`.ui-drawer` 与 `.ui-cap-bar` 死样式）。
- **五级 Z-Index 架构**：`--ui-z-world: 100`（世界内标绘） → `--ui-z-hud: 200`（战斗常驻 HUD） → `--ui-z-drawer: 300`（抽屉/轮盘） → `--ui-z-overlay: 400`（全屏菜单/模态） → `--ui-z-system: 500`（Toast/系统警报）；严禁业务代码随意写 `z-index: 9999`。
- **V3.0 局部控件响应全局动效令牌、三场景分级与共享交互原语**：
  - **6 档非对称时长（受 `--ui-motion-scale` 统一驱动）**：`--ui-dur-instant: 90ms`（按压/瞬态回弹）、`--ui-dur-micro: 150ms`（悬停/微反馈）、`--ui-dur-standard: 290ms`（FLIP 滑块/下拉/Toast/卡片抬升）、`--ui-dur-panel: 420ms`（别名 `--ui-dur-overlay`，弹窗与抽屉入场）、`--ui-dur-exit: 185ms`（离场快撤约为入场的 45%~65%）、`--ui-dur-cinematic: 580ms`（主菜单/转场表达态）；兼容保留 `--ui-dur-fast` / `--ui-dur-mid`。
  - **4 条物理曲线与 5 项空间微位移令牌**：`--ui-ease-enter: cubic-bezier(0.22, 1.28, 0.36, 1)`（别名 `--ui-ease-out`，入场受控微过冲）、`--ui-ease-exit: cubic-bezier(0.42, 0, 0.72, 1)`（干净快撤）、`--ui-ease-flip: cubic-bezier(0.32, 1.32, 0.44, 1)`（共享元素滑块与开关）、`--ui-ease-mech: cubic-bezier(0.24, 1.18, 0.38, 1)`（大型抽屉与暂停子面板）；空间偏移限定为 `--ui-motion-hover-lift: -4px`、`--ui-motion-press-y: 2px`、`--ui-motion-nav-shift: 6px`、`--ui-motion-modal-offset: 28px`、`--ui-motion-menu-offset: -12px`（纯 `translate3d / opacity`，严禁对按钮或容器使用 `transform: scale()`）。
  - **三档动效偏好键 `motionLevel` 与实战零阻滞护栏**：`loadUiPrefs`/`saveUiPrefs` 新增 `motionLevel`（默认 `'spring'` 物理弹力；`'esports'` 电竞极速将 `--ui-motion-scale` 压至 `0.42` 并去过冲；`'reduced'` 极简无障碍与 `@media (prefers-reduced-motion: reduce)` 同步将时长压至 `0.01ms`），通过 `[data-ui-motion="spring|esports|reduced"]` 作用域生效；9km 实战高频操作区可声明 `[data-motion-tier="productive"]` 保持高频微操零阻滞。
  - **V3.0 共享 CSS 动效基元（[组件.css](../src/界面规范/组件.css) 第 9 节）**：`.ui-flip-strip` / `.ui-flip-ink`（共享元素 FLIP 弹力滑块）、`.is-flip-enhanced`（零侵入升级 `.ui-seg` / `.ui-size-seg` / `.ui-skew-tabs` 弹簧滑块修饰类）、`.ui-slot-roll` / `.ui-slot-roll-track`（主 CTA 双轨垂直滚轮文字）、`.ui-reticle-brackets`（纯 `translate3d` 四角弹簧锁框）、`.ui-spotlight`（鼠标跟随径向高光）、`.ui-motion-card`（弹力抬升卡）、`.ui-motion-drawer`（可中断侧滑抽屉）与 `.ui-motion-modal`（无裁切弹力居中模态）；既有 `.ui-btn` / `.ui-prompt-btn` / `.ui-toggle` / `.ui-select-menu` / `.ui-toast` / `.ui-modal` / `.ui-dev-modal` / `.ui-pause-blade` / `.ui-pause-drawer` 已同步接入 V3.0 曲线与 `.is-leaving` 快撤退场关键帧（`uiBackdropExit` / `uiModalExit` / `uiPauseBladeOut` / `uiPauseDrawerOut`），彻底清零 `.ui-btn:active` 遗留 `scale()`。
  - **V3.0 共享 JS 动效与材质原语（[交互控件.mjs](../src/界面规范/交互控件.mjs)）**：统一导出 `UI_MOTION_LABELS`、`UI_MOTION_SPEC`、`UI_GLASS_LABELS`、`createUiMotionController`、`createUiGlassController`（同步 `[data-ui-glass="glass|solid"]` 全局材质作用域并响应 `hudGlassMode` 偏好）、`toggleOverlayMotion`（可中断弹层/抽屉进退场生命周期管理）、`enhanceSegmentedFlip`（存量分段器与斜切页签零侵入 FLIP 升级器，自动联动 `createUiSizeController` / `createUiMotionController`）、`attachFlipIndicator`、`attachPointerSpotlight`、`animateNumberDelta` 与 `scrambleText`，已在 `/ui-spec`（09 动效实验室与 8.7 材质切换台）实操闭环，并按 `SCAV-81` 波次向业务路由全量推开。

---

## 四、品牌标识与 6 大程序化矢量资产族（唯一代码源）

所有品牌标识、兵种剪影、通用武器剪影、情景警示与 HUD 线性图标唯一由 [图标与标绘.mjs](../src/界面规范/图标与标绘.mjs) 与 [favicon.svg](../src/界面规范/favicon.svg) 导出，严禁在其他源码或后端脚本中重写 `UNIT_SYMBOLS`、私自复制品牌 SVG 或硬编码多份浏览器图标：

1. **品牌标识 `BRAND_IDENTITY` / `BRAND_LOGO_LAYERS`（Option B · 生化肃清三楔盾 `bio-purge-triad-shield`，零位图程序化分层）**：
   - **视觉寓意**：以军工护盾包裹 3 枚 120° 向心装甲生化楔片与菱形核心，同步隐喻「生化肃清」「三占领区」与「陆 / 旋翼 / 固定翼三域合围」。
   - **四级光学尺码（Optical LOD）与导出工厂**：
     - `createBrandLogoSvg({ variant, size, tone, animated })`：支持 `mark`（48px+ 多层主标，含 `a3` 墨黑与信号黄、`tridomain` 三域彩蛋、`toxic` 生化洗消与 `mono` 单色）、`sigil`（28~48px `currentColor` 负空间 `evenodd` 顶栏/HUD 徽章，已全站替换原 `focus` 临时占位）、`favicon`（16~24px 内置 `#171819` 暗底板与粗化几何精简版）及 `stencil`（保留 4 处结构桥接缺口的军工漏印版）；
     - `createBrandLockup` ＋ `.ui-brand-lockup`：标准化横/竖版组合标（`SCAVENGER` + `BIO-PURGE // 3-ZONE OPS`），严禁 `transform: scale()`；
     - `buildBrandFaviconSvgString` 与单源静态文件 [favicon.svg](../src/界面规范/favicon.svg)：唯一主服务 [启动主服务.py](../scripts/启动主服务.py)、独立规范路由与地图预览服务统一读取该文件分发 `/favicon.svg`；
     - `drawBrandLogoCanvas`：基于 `Path2D` 离屏缓存，供 2D 战术雷达底纹与 3D 停机坪/载具 `CanvasTexture` 漏印贴花零开销复用；加载锁定动效（`.is-brand-animated`）强制尊重 `prefers-reduced-motion`。
2. **`VEHICLE_SILHOUETTES`（12 大武器库兵种 ＋ 3 个兼容别名，`viewBox="0 0 24 24"`，`fill-rule="evenodd"`）**：
   - **地面 7 类（覆盖 77 款在库地面车型）**：`mbt`（主战坦克）、`ifv`（步战/装甲车）、`recon`（侦察/轻型突击）、`arty`（自行火炮/火箭）、`aa`（野战防空/导弹）、`atgm`（反坦克导弹车）、`supply`（后勤补给/工程）；
   - **空中 5 类（覆盖 52 款在库空中机型）**：`attack_heli`（武装直升机）、`trans_heli`（运输/倾转机）、`cas`（对地攻击/炮艇）、`fighter`（制空战斗/轰炸）、`uav`（侦察/察打无人机）；
   - **特殊战备 1 类**：`special_bot`（特种无人战备，如 `ZHONGYA-04 喷火型` 四足喷火战犬）；
   - **向下兼容别名**：`tank`（映射 `mbt`）、`heli`（映射 `attack_heli`）、`plane`（映射 `cas`）。
3. **`WEAPON_ICONS`（固定 4 大类通用武器剪影，`viewBox="0 0 24 24"`，`fill-rule="evenodd"`，由 `createWeaponIconSvg` / `resolveWeaponIconKind` 渲染）**：
   - `cannon`（机炮 / 火炮：三联弹链/膛口轮廓，覆盖 GAU-8/A、30mm 链炮、步战机炮、坦克主炮）；
   - `rocket`（火箭弹 / 火箭巢：双发斜跃无控火箭带尾焰，覆盖 Hydra 70、Zuni、M270 / HIMARS 齐射）；
   - `missile`（精确制导导弹：大翼面引导弹体+导引头分隔线，覆盖 AGM-65、地狱火、TOW、AIM 系列）；
   - `bomb`（航弹 / 制导炸弹：下坠水滴弹体+制导环带+尾翼箱，覆盖 GBU-31 JDAM、Mk-82、SDB、集束航弹）。
4. **`HAZARD_ICONS`（4 枚现实原型情景警示图标，由 `createHazardIconSvg` 渲染）**：
   - `biohazard`（ISO 7010 标准三环尖爪）、`radiation`（ISO 7010 标准三叶草）、`gasmask`（军用防毒面具）、`horde`（尸群高危骷髅警示）。
5. **`HUD_ICONS`（28 枚功能与战术图标，由 `createHudIconSvg` 渲染）**：
   - **通用基础与播放控制（21 枚）**：`move`、`attack`、`stop`（八角止动标+制动横杠）、`rally`、`airstrike`、`airdrop`（样式 2 分瓣实心战术空投伞+3 伞绳+补给箱，用于增援兵牌右上角即时空投）、`repair`、`shield`、`lock`、`alert`、`drawer`、`focus`（锐利四角取景+十字中心）、`eye`（视野跳转定位，用于底部载具卡片与展开气泡独立飞镜定位）、`soundOn`、`soundOff`、`pause`、`play`、`reset`、`layers`、`compass`、`copy`；
   - **命令面板专属语义（7 枚）**：`flare`（热诱弹抛洒）、`altitude`（高低空高度层切换）、`evacuate`（破界撤离战区 RTB）、`sprint`（加力高速直飞）、`autofire`（保留功能图标键，固定翼实战已取消自动开火并强制纯手操）、`follow`（目标框持续跟随）、`wheel`（8 槽战术轮盘）。
6. **`GAMEPAD_GLYPHS`（PS5 DualSense 与 Xbox/通用双套矢量键标，由 `resolveGamepadGlyphKey` / `createGamepadGlyphSvg` / `buildGamepadGlyphMarkup` / `resolveInputPromptLabel` 渲染）**：
   - **语义/物理双轨分治**：语义键标（`confirm` / `cancel`）在 PS5 模式下受日亚互换偏好 `psConfirmSwap` 控制（互换 `×`/`○`）；物理键标（`face_north` / `face_east` / `face_west` / `face_south` 与 `r2_north` / `r2_east` / `r2_west` / `r2_south`）永久锚定物理按键几何，绝不随互换开关翻转；
   - **5 类键帽原语自动无裁切切换**：覆写 `.ui-keycap`（含 `.ui-keycap--circle` 复合键帽自动胶囊化）、`.c-kbd`、`.ui-kbd`、`.scv-detail-kbd`/`.scv-mm-key-gold`/`.scv-drail-kbd` 与轮盘 SVG `.ui-wheel-keycap`。

---

## 五、按钮三档、游戏状态机、双画幅安全区与双层高清

1. **按钮三档与无底框外描边铁律**：
   - **L1 无底框硬黑外描边（`.ui-prompt-btn`）**：3D 边缘高频微操必须采用 `paint-order: stroke fill` 与 `--ui-outlined-stroke-w: 3.4px` 外扩黑描边，按钮与文本强制 `white-space: nowrap; flex-shrink: 0` 防止窄窗竖排折行，键帽 `.ui-keycap` 强制声明 `-webkit-text-stroke: 0; text-shadow: none` 防糊团；
   - **L2 微描边常规按钮（`.ui-btn`）** 与 **L3 唯一主 CTA（`.ui-btn--primary`）**：每屏/每弹窗限 1 个主 CTA。
2. **游戏专属与定制表单组件规范**：
   - 指令槽（`.ui-cmd-cell`）强制顶部预留 `>= 17px` 热键/充能角标安全区，确保任何尺码下 `.c-kbd` 与 `.c-ico`/`.c-txt` 物理不重叠；`/play` 实战命令栏已全面统一为**方案 B 全页等高分区结构**（`.ui-cmd-deck-b`：上区 2×2 宽幅深槽双行战术卡 `.ui-cmd-wep-grid` / `.ui-cmd-wep-card`，攻击页消费 `WEAPON_ICONS` 4 大通用剪影承接型号/弹药/大类/释放方式，机动页、地面/旋翼页及 0 单位待命态统一消费 `HUD_ICONS` 承接态势副文与动作标签，并支持 `.is-weapon-card` / `.is-neutral-cmd` / `.is-ground-cmd` / `.is-heli-cmd` / `.is-danger-cmd` / `.is-standby-slot` 语义修饰 ＋ 下区 2×1 扁平视角/辅助条 `.ui-cmd-util-bar` / `.ui-cmd-util-btn` 固定承接瞬发反制或聚焦/跟随；原 `.ui-cmd-cell` 3×2 格继续保留于物理尺码演示与兼容扩展），完整支持就绪、激活高亮（`.is-active-mode`）、扇形冷却遮罩（`.ui-cd-mask` ＋ 等宽倒计时）、充能低量预警（`.is-low`）、耗尽禁点（`.is-empty`）、未解锁斜纹暗幕（`.is-locked`）与紧急脉冲（`.is-alerting`）；
   - 耐久进度条支持受击延迟白条（`.ui-hp-trail`）、反应甲增益段（`.ui-hp-bonus`）与低血危急脉冲（`.is-critical`）；
   - **严禁直接裸用浏览器原生 `<select>` 或未定制样式的 `<input type="range">`**，所有下拉选择、开关与滑块必须消费单源 `.ui-select`（深烟炭不透底浮层＋信号黄选中左标与勾号＋LIFO `ESC` 优先收起）、`.ui-toggle` 与 `.ui-range`（垂直白棒滑块）；
   - 5 类离线 SVG 键鼠光标（`.ui-cur-default` / `.ui-cur-move` / `.ui-cur-attack` / `.ui-cur-invalid` / `.ui-cur-action`）与全局 `ESC` LIFO 逐层回退栈。
3. **默认 `full` 全屏自适应与 `16:9` / `21:9` 标准画幅安全区 + 双层分离高清渲染**：
   - 全局默认画幅偏好 `aspect` 默认锁定 **`full`（全屏自适应 540p 零黑边）**，同时支持在 `/settings` 或战局内 `U` 键切换至 `16:9`（`960×540`）与 `21:9`（`1280×540 Hor+`）标准比例框（旧版 `scavenger.ui.prefs.v2` 缓存的默认 `16:9` 首次读取自动平滑升级为 `full`，保留已选 `21:9`，升级后主动改选 `16:9` 忠实持久化）：中央 `60%` 严禁常驻实心面板，顶栏方案 3 贴顶刘海与全屏四象限保持统一安全贴边（`--scv-hud-inset-x: clamp(12px, 1.1vw, 16px)`、`--scv-hud-inset-bottom: clamp(10px, 1.1vh, 14px)`，含 `21:9` 超宽屏取消强制居中内缩，仅发牌桌与选点横幅限宽 `1680px` 居中收束）；
   - 底层 3D 画布独立施加 `pixelated` 与复古微缩暖滤镜，**外围 HUD、贴地双环 SVG、车底去框名牌与线框幽灵叠加层始终按屏幕原生 DPR 无滤镜矢量锐利渲染**，密集编队遵循 `GroundNameplateCollision` 原地降级与 `Tab` 循环规则。

---

## 六、单端口统一研发与清退历史冗余

- **正式项目单端口收口**：全项目统一由 [启动主服务.py](../scripts/启动主服务.py) 在 **`127.0.0.1:8800`** 对外提供服务；早先多端口并行试验期的旧版 UI/UX 离线原型目录已按「先沉淀进 Code SSOT V2.2、后彻底移除」完成清退，不再保留平行设计入口。
- **4 级视距 `span` 战术图标分层、密集簇聚合与半透柔边航路（Code SSOT 原语）**：[图标与标绘.mjs](../src/界面规范/图标与标绘.mjs) 统一导出 `resolveZoomIconTier`、`clusterScreenUnits`、`drawZoomTierUnitIcon`、`drawGroundOrbitZone` 与 `drawAirTurnArc`：
  - `L0 (span ≤ 260m)`：全量 DOM 贴身名牌（`GroundNameplateCollision` 防叠字），2D 标绘层**不绘制战术图标徽章**，完整保留 680p 复古微缩实景；
  - `L1 (260m < span ≤ 650m)`：2D 高清层绘制 `22×16px` 紧凑 12 类负空间剪影徽章（离屏 `Path2D` / Canvas 精灵预缓存），DOM 名牌仅保留选中或悬停单位呼号；
  - `L2 (650m < span ≤ 2200m)`：隐藏全部 DOM 名牌，2D 高清层绘制 `26×18px` 标准战术筹码 + 同通道 `< 18px` 且 `≥ 3` 辆密集簇聚合（带 `×N` 徽标与悬停放射提示）；
  - `L3 (span > 2200m)`：隐藏全部 DOM 名牌，2D 高清层绘制 `18×14px` 极简战略点标并延续同通道簇聚合；固定翼在全视距采用贴地主范围圈（中心 100% 透空 + 贴轮廓深紫内缘柔光带，双层虚线描边选中 `0.68` / 未选中 `0.26`）与地面垂足滑动光点，取消高空整圈遮挡；
  - **路径线透明化与稀疏柔边实心三角**：`resolveRouteStyle` 常规选中 `alpha: 0.62`、未选中 `0.28`、预览 `0.76`、追加队列 `0.48`、等待 `0.78`、拒收 `0.90`，配 `softOutline: rgba(8, 10, 16, 0.42)` 与 `24m` 步幅稀疏柔边实心三角 `drawRouteChevrons`；
  - **实战右上方案 A 军图雷达与四象限齐轨安全贴边宽绰双舱（`SCAV-93` + 方案 A 黄金瘦身手牌坞）**：`/play` 将 `1:1` 放大军图轮廓离屏烘焙雷达迁至 ROW 2 右上角（紧贴 `ESC` 仪表条下方，尺寸 `lg: 232px`、`xl/≥1920px: 256~272px`、`compact/≤1380px: 192px`），采用**方案 A 无顶栏精工军图 + 左侧 `26px` 微耳条**（仅置展开 `M`、焦段 `9K/3K`、航线、网格 4 枚精简图标），内配四角 `1px` 暗金 L 型微准星、左下动态比例尺、智能降噪指北针与 Hover 才淡出的实时坐标/缩放微钮（按 `P` 开编辑抽屉时自动左让，按 `M` 从右上向左下展开大号暗绿雷达）；底栏采用**四象限同轨安全贴边镜像双舱**（`--scv-hud-inset-x: clamp(12px, 1.1vw, 16px)`、`--scv-hud-inset-bottom: clamp(10px, 1.1vh, 14px)`，含 `21:9` 超宽屏取消强制居中内缩，仅发牌桌与选点横幅保持 `1680px` 上限，左下/右下严格与左上/右上垂直齐轨）——左下采用恢复完整 `12px` 四圆角与全周 `1px` 玻璃轮廓光的**方案 A 黄金瘦身全战手牌指挥台**（三档原生高度 `compact: 148px / lg: 176px / xl: 200px`，单卡理想宽 `72 / 84 / 96px`、弹性最小 `62 / 68 / 78px`，发牌桌态维持同轨完整 `12px` 四圆角并平滑压低至 `148 / 168 / 182px`；卡面采用「顶部 `17 / 19 / 21px` 精简战况帽檐［编组角标 + 清晰耐久/燃油条含 Bingo 红刻线 + 弹药条 + `×N`/状态 + 常态隐藏、仅悬停/选中显现的 `👁` 定位钮］＋中部 2:3 海报＋底部 `16~20px` 薄底半透渐层贴底型号条［含重名消歧与通道色点］」，键鼠收起态无横向溢出自动隐藏左右 `Q/E` 翼帽，支持 `translate3d` 抽牌微抬、多卡弹性收窄后滚轮横滑与 `×N` 上弹浮卡）配**正上方左缘齐平的 `5px`（`--ui-r-control`）四圆角水平紧凑编组悬浮胶囊**（无编组时零占屏，与手牌坞保持 `6px` 干净悬浮缝隙且出现/消失不横向推挤手牌坞；浮卡与悬停卡自动上避让）＋右下恢复完整 `12px` 四圆角与全周 `1px` 玻璃轮廓光的主选状态与竖向翻页分区指令舱（右舱宽度 `lg: 416px / ≥1920px·xl: 440px / compact·≤1380px: 356px`，全页锁定方案 B 等高，紧凑视口下 `I` 键单位详情卡自动贴至右舱左侧且底缘齐平、常规态与右舱同宽齐轨），轻反馈 Toast 置于顶栏中岛正下方净空带。
- **已纳管唯一设计权威**：[src/主入口/](../src/主入口/README.md)、[src/界面规范/](../src/界面规范/README.md)、[src/程序化地图/](../src/程序化地图/README.md)、[src/程序化载具/](../src/程序化载具/README.md) 与 [src/交互系统/](../src/交互系统/README.md) 全部通过 `/ui/*` 同源加载并由 [检查项目结构.py](../scripts/检查项目结构.py) 自动巡检，严禁在运行页面出现裸 `<select>`、通道色重定义或 `transform: scale()` 容器放大。
- **实战核心 HUD 扩展基元（沉淀于 [组件.css](../src/界面规范/组件.css) 第 7 节）**：
  - **全战竖长条兵牌（`.ui-banner-card`）与双图集立绘原语（`.ui-veh-sprite-stage` / `.ui-veh-sprite` / `.ui-veh-sprite.is-poster` ＋ `ensurePortraitAtlasLoaded` / `getPortraitAtlasState` / `getPosterAtlasState` / `createVehiclePortraitEl`）**：全站 `/armory`、`/play`、`/ui-spec` 优先以单张 `2880×3960`（`12×11` · 单格 `240×360` · 2:3 竖版）流派 B 高饱和兵牌海报单图集 `/portraits/posters/posters-atlas.webp` 全覆盖全库 129 车（空军 52 架 + 地面载具 77 辆，`.ui-veh-sprite.is-poster` 满幅铺底），并保留 `2016×1386`（`12×11` · 单格 `168×126` 紧裁留 `6px` 防串色槽）3/4 银白战术微浮雕单图集 `/portraits/atlas/portraits-atlas.webp` 作为兼容回退渲染层（各自 1 次 HTTP 请求、`immutable` 强缓存、并行 `img.decode()` 预热、后台解码完成后静默无缝升级、零 `drop-shadow` 实时滤镜、零容器 `scale()`，未就绪自动回退 `createSilhouetteSvg` 兵种剪影），叠加兵种通道语义渐变背板、顶部 2px 通道条、底部暗色渐层型号栏、血条/弹药微条及选中信号黄外发光框；
  - **10 格火力评定条（`.ui-rating-pips` / `.ui-rating-pip`）与跨页共享载具参数详情组件（`.ui-vd-card` / `.ui-vd-card--dossier` / `.ui-vd-hover`）**：统一覆盖 `/play` 右下主选舱上浮宽体详情卡（方案 A，同宽 `356 / 416 / 440px`、快捷键 `I`，彻底解放左半屏零撞顶栏）、`/play` 部署发牌桌右侧窄速览（`.is-narrow` 且支持 `{ hideHead: true }` 去双头与 `.ui-vd-caps` 三行横排 10 格条）、`/play` 底部兵牌悬停精简浮卡（`180ms` 防误闪 + 单机/聚合双态 + 单机列表互斥）与 `/armory` 4B 武器库右侧高可读无框档案卡（`.ui-vd-card--dossier`，去套娃边框、提级 Hero 造价、3 行横排 10 格战力评估与同型武器槽位编号去重）；分兵种差异化呈现（地面在武器库显 KE/CE 与武装套数、实战显主炮弹药；旋翼突出 30m 巡航高度与载荷；固定翼对接 `SCAV-6` 零血量改显战术燃油/工况油耗/动态 Bingo 红线与整备冷却），低频工程与基底参数默认折叠；
  - **右下角竖向翻页与方案 B 全页统一分区命令栏（`.ui-cmd-shell-paged` / `.ui-cmd-viewport` / `.ui-cmd-exit-layer` / `.ui-cmd-pager` / `.ui-cmd-pager-indicator` / `.ui-cmd-deck-b` / `.ui-cmd-wep-grid` / `.ui-cmd-wep-card` / `.ui-cmd-util-bar` / `.ui-cmd-util-btn`）**：对标《战锤 40K：战争黎明 4》，正式 `/play` 全兵种与空选待命态均统一使用方案 B 上 2×2 深槽双行卡 + 下 2×1 扁平视角/辅助条，配合就地滑块指示器（`syncCmdPagerIndicator`）与可中断 `translateY` 方向性切页过渡（`runCmdPageTransition`，仅位移与透明度，严格禁用 `scale()` 并尊重 `prefers-reduced-motion`）；固定翼全面取消自动开火模式选择（`#hud-fw-manual-badge` 只读徽条替代 ROE 下拉，机动页 4 卡统一为 `M 高速直飞 / X 停航待命 / R 视野复位 / T 撤离战区`）；`?mode=air-lab`（短路由 `/air-lab`）自动挂载独立可拖拽调试控制台；
  - **返回大厅**。工作台左上角使用 `.ui-back-home` 与矢量折角。实战、编辑器和实验场使用 `.ui-back-home--hud.ui-topbar-sat` 保留图标与无障碍名称。实战先打开暂停菜单，编辑器和实验场直返大厅。
  - **直边分段仪表**（`.ui-topbar-tri` / `.ui-topbar-notch` / `.ui-topbar-rail` / `.ui-topbar-ops` / `.ui-topbar-center` / `.ui-topbar-ring` / `.ui-zone-chip` / `.ui-topbar-sys` / `.ui-topbar-drawer` / `.ui-topbar-sat` / `.ui-topbar-arc-handle` / `.ui-fps-whisper` / `.ui-hud-toast`）。左侧返回，中央读数，右侧系统抽屉。底板使用直边和信号黄基准线，玻璃或实底均不使用遮罩与反圆角贴片。保留 `compact / lg / xl` 三档高度、微环状态、等宽计时与帧率提示。抽屉继续管理静音、全屏和隐藏界面，浮动提示保留倒计时、悬停暂停与关闭。
  - **方案 B 发牌桌专注模式、墨黑与信号黄发光空投伞胶囊增援钮、轻毛玻璃通透材质、180° 双面三楔盾卡背波浪入场、右侧自适应参数速览舱、多选空运待发舱、炉石厚重双向发收牌动效与地图选点退避条（`.ui-deploy-trigger` / `.ui-deploy-trigger-dot` / `.ui-deploy-tray` / `.ui-deploy-cat-pill` / `.ui-deploy-section-bar` / `.ui-portrait-card` / `.ui-portrait-info-btn` / `.ui-portrait-add-btn` / `.ui-portrait-cargo-stepper` / `.ui-deploy-cargo-bar` / `.ui-deploy-cargo-chip` / `.ui-deploy-inspect-pane` / `.ui-deploy-pick-banner` / `.ui-deploy-qty-seg` / `.ui-deploy-recall-veil` / `.ui-card-recall-btn` / `.ui-card-inbound-badge` / `.ui-scroll` + `animatePanelHeight` / `resolveCardWeightProfile` / `createHeavyCardAnimator` / `runDeployCardsFlipEntrance` / `animateDeployGridFlip` / `runDeployInspectPaneMotion`）**：彻底移除旧左侧 `112px` 常驻分类竖轨，收起态仅于左上角返回卫星钮下方保留单枚墨黑与信号黄发光毛玻璃空投增援胶囊（`.ui-deploy-trigger`，原生三档高度 `compact 38 / lg 44 / xl 50px`、`1.5px` 亮金描边 + 顶边金色扫光线 + 左侧亮金实心空投伞圆章 `.ui-deploy-trigger-dot` 复用单源 `createHudIconSvg('airdrop')` + 右侧金框立体键帽 `.ui-deploy-trigger-kbd`，兼容 `glass / solid` 材质切换与零 `transform: scale()`），左半战场视野零遮挡；展开后进入**发牌桌专注模式**（自动隐藏重复左上收起钮收回 `42px`、双底角雷达与状态舱平滑滑出让位；超宽屏 `21:9` 发牌桌与选点条/手牌坞居中限宽 `1680px`；托盘采用纯 GPU `translate3d + opacity` 瞬滑入场彻底消除逐帧 `height` 重排，按实时可用高度动态计算最大整数行、稀疏页签按内容行数紧贴收束杜绝空白底栏与半截裁切；无筛选「全部」页签按 `地面→旋翼→固定翼` 稳定排序并插入 `.ui-deploy-section-bar` 通道分区标题条；底部兵牌坞全宽单行铺开并浮现专属猩红 `×` 撤编钮 `.ui-card-recall-btn`，手牌右缘常驻 `.scv-deck-drop-slot` 拖放快投槽并在无横向溢出时隐去 `Q/E` 翻页翼，2:3 海报手牌隐去 `.scv-card-ico` 与 `.scv-card-eye-btn`）；展开与切换分类页签时由 `runDeployCardsFlipEntrance` 在 `DocumentFragment` 单遍建树阶段仅对**首屏可见卡片**挂载双面 3D 卡背（`.ui-portrait-flip-slot` / `.ui-portrait-face-back`，CSS Data-URI 三楔盾暗金纹零额外 SVG DOM）并沿左上→右下对角波浪以 `15ms` 错峰、`460ms` 单卡时长执行 `180°` 水平翻面揭示（配离线 Web Audio 轻拨片快扫音），翻完按 `8 张/帧` 分帧静默拆包还原裸 DOM，屏外卡启用 `content-visibility: auto`，`.ui-portrait-img` 用静态径向底影替代实时 `drop-shadow` 模糊，搜索过滤降级 `120ms` 轻淡入，动画途中零输入锁死；**2:3 流派 B 海报兵牌（`:has(.ui-veh-sprite-stage.is-poster)`）采用全幅贴顶图面（`align-content: start`）+ 上下双向压暗渐层遮罩、默认隐去顶部 `2px` 霓虹线（悬停/选点/速览/装舱态高亮显现）与卡面重量微标，彻底消除对角线斜切顶角文字压字并保留清晰武器/角色短标与重名消歧**；**移除发牌桌卡片鼠标悬浮弹窗**，改为每张兵牌右上角紧凑 `19×19px`（`compact: 18×18px`）微钮簇（地面卡片悬停显现 `+` 加舱钮 `.ui-portrait-add-btn` + 空投伞快投钮 `.ui-portrait-airdrop`（默认 `order: 1` 透明占位且不产生 `[+][ ][i]` 间隙，悬停/选点显现并保持可点击）+ 常显 `i` 速览钮 `.ui-portrait-info-btn`；已入舱卡片高亮金框并原地切换为紧凑 `- ×N +` 步进器 `.ui-portrait-cargo-stepper` 避免 `i` 钮溢裁，`compact` 尺码入舱态自动隐去左上兵种微标）；支持**纯 UI 点击发牌桌多选与跨车型混编同机装舱**：点击卡片 `+`（或已入舱后继续点卡面）将地面载具加入底栏动态空运待发舱 `.ui-deploy-cargo-bar`（实时显示 `C-17` 4 格 / `C-130` 3 格货舱填充进度条、可点 `×` 移出的载具筹码 `.ui-deploy-cargo-chip` 与直出「镜头快投 (N)」/「地图选点 (N)」双钮，空舱时回落提示随地面/空中页签动态切换与一键清空钮），彻底移除 `DEPLOY` 态数字键与 `-/=` 键盘数量交互；点击 `i` 由 `runDeployInspectPaneMotion` + `animateDeployGridFlip` 驱动方案 A 三态动效：入场时右侧 `336px`（`compact: 292px / xl: 368px`）速览舱（`.ui-deploy-inspect-pane`，顶部采用左 `66×99px` 2:3 海报 + 右侧 `.ui-deploy-inspect-hero-main` 标题/通道/造价单头结构，复用单源 `renderVehicleDetailCard(..., { narrow: true, hideHead: true })` 消除双头冗余 + 底部直出双钮 + LIFO `ESC` 优先收起）以 `230ms` 整舱滑轨错峰滑入，同步对左侧首屏可见卡执行单次 FLIP 丝滑收拢让位（仅 1 次 Layout、零逐帧宽度重排与零 `scale()`）；已开态切换其他载具时外框稳住不动、仅内部立绘/标题/参数做 `165ms` 双层微过渡；收起时速览舱瞬间脱离 Flex 占位锚定右缘以 `175ms` 整舱滑入右壁消隐、左侧首屏卡片同步反向 FLIP 铺回全宽（支持中途随时打断与轻触滑轨音效）；材质与性能采用**L1 轻烟炭毛玻璃统一材质 + 发牌桌态 3D 静态缓存协同策略（`.ui-deploy-tray`、全宽手牌坞与 `.ui-deploy-pick-banner` 统一消费 `--ui-blur-hud` 并响应 `hudGlassMode` 极速实底回落 + `contain: layout style`；发牌桌展开期间跳过已隐藏的 PiP、小地图与右下舱 140ms 轮询，静止态背后 3D 限频 `~30fps`，翻牌/飞卡/拖拽/速览进出场短窗内冻结背后 3D `0 FPS` 让毛玻璃 100% 命中静态 GPU 缓存，退出发牌桌或进入地图选点态下一帧立即恢复满帧）**；发/收牌动效全链路纯 GPU 合成化（`.ui-fly-shadow` 预烘焙径向渐变零动态 `filter: blur`，`.ui-slam-ring` 固定锚框纯 `transform: scale()` 零重排扩散，129 车配额刷新原地差量更新 `0` DOM 重建，飞卡与 3D GLB 加载错峰解耦，常驻 HUD 容器严守零 `transform: scale()`）；支持**双向 3D 弹簧悬空拖拽**与**三档重量级炉石厚重发收牌物理**；左键点卡或点待发舱「地图选点」进入地图落点模式时，上方托盘缩成 34px 顶部选点条（`.ui-deploy-pick-banner`）并**滑回右上 9km 战术雷达**（下沉 42px 避让选点横幅），地面单车落点内嵌纯鼠标点击步进条 `.ui-deploy-qty-seg`（`×1 / ×2 / ×3` 按吨位配额动态限幅；混编待发舱落点则展示承运机混编摘要，彻底废除旧 `Shift` 地图无限连刷与键盘数量快捷键），战场 2D 原生高清层按 `Ebbtide` 极简细线呈现三通道落点（地面沿航线一字排布的 N 格四角微缩框+运输机空投航线并随拖拽整条走廊旋转、旋翼垂直高度引导与靶标、固定翼紫色切线虚线盘旋环且零地面圈/零坐标黑框），支持左键瞬点呼叫或按住拖拽（≥12px）设定进场方向，滚轮 100% 保留给镜头缩放，右键拖拽取消或平滑退回发牌桌；发牌桌全部快捷入口同步废除原地瞬刷，地面统一经 `C-17 / C-130` 运输机从 9km 真实边界外低空伞降（单机多车连续拉伞 + 同时执飞 `2/2` 架次上限 + 窄走廊迷雾视野与小地图宽翼矢量标及 2.5s 快投脉冲圈）、空中统一从东/西/南/北真实战区边界切入飞抵，底部手牌坞同步显现带动态实时倒计时的「空投中 / 进场中」占位兵牌（`.ui-banner-card.is-inbound` / `.is-inbound-locked` / `.ui-card-inbound-badge`），触地解伞或飞抵就位后触发 `.is-just-arrived` 柔光解锁参战。

  - **方案 A 电影指挥刃、贴右实时态势刃、按需操作指南、研发弹窗与双端共享全屏系统设置双刃（`.ui-cmd-blade` / `.ui-pause-blade` / `.ui-pause-sitrep-blade` / `.ui-pause-drawer` / `.ui-ctrl-grid` / `.ui-dev-modal` / `.ui-settings-shell`，`SCAV-70`）**：面向 `/` 作战大厅与 `/play` 战局暂停（`ESC`）全屏遮罩态的统一 AAA 主流军事战术游戏布局单源——主菜单采用全屏战区实景底图 + 左侧无框渐隐指挥刃（`.ui-cmd-blade`，支持 `prefers-reduced-transparency` 实色降级，内含品牌徽标、3 模式切换、`开始作战 [ENTER]` 主 CTA 与武器库/地图工坊/系统设置），全部 10 项研发/测试台收折进左下触发的 `.ui-dev-modal` 模态窗；`/play` 暂停菜单 1:1 承袭主界面 V3.1 电影双刃语言：全屏微模糊冻结战场 + 左侧 `400px` 无框渐隐指挥刃（`.ui-pause-blade`，`30px` 标题裁切入场 + 阶梯滑入 + `.ui-slot-roll` 双轨滚轮 + `.ui-spotlight` 径向高光，去灰框与副标杂音）+ 右侧对称 `clamp(320px, 23vw, 392px)` 贴边渐隐实时态势刃（`.ui-pause-sitrep-blade`，消灭重复浮卡，`34px` 时钟 + 无框 A/B/C 三区进度条与 4 项兵力/尸群读数，≤1120px 窄屏自动收折为左刃单行紧凑摘要）+ 中央纯净冻结战场呼吸区（按需展开居中 `.ui-pause-drawer` 透底操作指南并同步淡出右刃让位，内含顶部细线无框 `.ui-ctrl-grid` 键鼠/PS5 双态图谱与 FLIP 切换）；点击暂停刃「系统设置」进入 `.ui-settings-shell`（单源实现位于 [系统设置面板.mjs](../src/界面规范/系统设置面板.mjs) 与 [组件.css](../src/界面规范/组件.css) 第 15 节），与主入口 `/settings` **1:1 共享 4 模块 16 项偏好（含 `hudGlassMode`）、贴右渐隐视觉预览刃、DualSense 五态硬件诊断、`R` 恢复默认与 `.ui-back-home` 返回键**，战局内修改实时生效（`onPrefsApplied` 同步 540p 画幅/Bloom/DoF/双态雷达/尺码/动效/HUD 材质/空间音频），严格维持四级 LIFO `ESC` 退栈（下拉选框 -> 全屏设置/操作指南/研发弹窗 -> 暂停主刃继续作战），实现常驻 HUD L1 轻毛玻璃与全屏菜单 L2 深景深毛玻璃的统一家族化体验。

---

## 七、后续同步更新与防滞后门禁（三向同源铁律）

为避免再次出现「核心样式/业务页已升级、活体规范台 `/ui-spec` 掉队」的脱节问题，后续任何涉及 UI/UX 设计系统的变更均须遵循**三向同源同步**：

1. **同一轮内四处齐步更新**：凡向 [src/界面规范/](../src/界面规范/README.md) 新增或重构语义令牌、共享组件基元、标绘原语或偏好键，必须在**同一开发轮次**内同步更新：
   - **核心共享源**：`令牌.css` / `组件.css` / `场内视觉.css` / `图标与标绘.mjs` / `交互控件.mjs`；
   - **活体规范台 `/ui-spec`**：`index.html` + `规范页.css` + `规范页.mjs`（补齐对应可交互演示与 `window.uiSpec` 就绪检查）；
   - **规范文档**：本文件（`docs/全局UI-UX规范.md`）与 [src/界面规范/README.md](../src/界面规范/README.md)；
   - **防滞后门禁**：将新增关键基元或原语键名追加到 [检查项目结构.py](../scripts/检查项目结构.py) 的 `check_ui_spec_sync` 同步清单中。
2. **业务样式回流审查**：在 `/play`（如 `src/程序化地图/实战HUD.css`）或 `/armory` 新增的可复用交互基元（如卡片、状态条、翻页签、弹窗），确认定型后应抽离沉淀至 `src/界面规范/组件.css` 并同步接入 `/ui-spec`，不得长期滞留于单一业务样式表。
3. **交付前强制双验**：修改 UI 规范源或新增基元后，交付前必须运行 `python -B scripts/检查项目结构.py`（静态三向一致性门禁）；若改动涉及 `/ui-spec` 交互逻辑，须在 `127.0.0.1:8800` 运行状态下执行 [验证界面规范.py](../scripts/界面规范/验证界面规范.py) 验证无报错通过。
