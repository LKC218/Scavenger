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
- [installFieldCompass](../src/界面规范/制图终端/罗盘.mjs) 与完整转盘共用入口与路由。长按 286 ms、拖动 6 px 或按 N 打开 `.ui-field-compass`。站点间隔 34°，0 至 4 依次为大厅、武器库、百科、地图工坊和设置。方向键环绕、滚轮逐格、Enter 确认，拖回起点或 Esc 取消。松手只执行一次。出击保留在完整转盘和大厅。首次快选不挂载完整转盘模态。
- [installFieldTactile](../src/界面规范/制图终端/触感.mjs) 只用于稳定的按钮。两轴以 4.3 Hz、阻尼比 0.68 跟随指针。按下时独立 scale 通道在 112 ms 内到达 0.945，松手回弹 460 ms。触摸跳过倾斜，系统减动、极简和电竞极速跳过弹簧与按压缩放。可在 [规范台](http://127.0.0.1:8800/ui-spec#field-manual) 操作导航和「演示套印转场」复核。
- `dialDay` 仅保存转盘明暗，默认深色。中心表盘由 [战术视窗](../src/界面规范/制图终端/战术视窗.mjs) 与按需加载的 [机场浮雕数据](../src/界面规范/制图终端/机场浮雕数据.mjs) 以原生 WebGL2 绘制 Scavenger 原创 Airbase 9×9km 3D 立体微缩浮雕沙盘（真实高程双光源山影、`fwidth` 抗锯齿超细等高线、850 栋真建筑 3D 实体挤出、09/27 实体主跑道、沿地形起伏爬升的信号黄测绘激光与两个地标的实时 3D 投影锚点；无 WebGL2 环境自动降级 Canvas 2D Hillshade）。切换六项入口（武器库、作战、地图工坊、百科、设置、大厅）时保持克制仪器语义：通过平滑机位缩放、三区肃清等高环、纯雕版等高线稿滤镜与顶部精炼读数联动反馈；外圈齿轮、背景底纸与山脊转场均已彻底去除外来山海地形数据。在同一主入口内，选择「自由演训」后，转盘的作战弧片和中心标签同步显示「进入演训」，确认进入 `/play?mode=sandbox`。工坊始终使用独立入口。实战沿用原有指令轮盘。关闭和页面隐藏时暂停视窗刷新。
- `createFieldNeedles` 驱动指针与滞后针。`mountFieldManual` 复用该算法。`playFieldGate` 在大厅、武器库、设置和手册分别使用 528、485、526、535ms 的山脊、切片、纸带和套印。新转场先取消旧遮罩 `.ui-field-wipe`。系统减动、极简和电竞极速跳过整页动画。
- V005 的武器库采用偏轴展台、切角纸页和可收起目录。档案缩略图响应点击、方向键和滚轮。设置保留共享面板，分类编号与右栏预览同步。百科首页以取景框和胶片呈现现有封面，文章保留长卷阅读与两套主题。三页复用现有令牌、减动偏好与章节缓动。详见[主入口](../src/主入口/README.md)和[百科全书](../src/百科全书/README.md)。
- 大厅标尺、战区总览与转盘共用[适配层的 `AIRBASE_SITES`](../src/界面规范/制图终端/适配.mjs)的顺序、编号和坐标。默认站 `01 空军基地中枢` 展示双拱机库、管制塔、雷达和两架战机。`02 东南湖岸天际` 展示在建主塔、弧形裙楼、穹顶、斜拉桥和湖面倒影。按左右键在两站间循环，也可拖动标尺、滚轮换站或直接点选。点按微缩丧尸触发反应，指向它从默认视角滚轮放大可观察动作，R 复位，X 隐藏界面，P 暂停。停用原视频、条状玻璃与悬空飞机。展台独立于出击编队，保留模式滑块、Airbase 9km 战区总览和出击快门。全站 UI 点击与合成提示音效当前阶段统一退役静音（保留载具引擎、武器与无线电战场音频）。实战左下角手牌坞与左侧增援目录完整保留 2:3 流派 B 个性化彩色兵牌海报。三维画布遵循 [540p 渲染基线](渲染风格与分辨率基线规范.md)，高清 UI 独立合成。

### V006 实战制图与暂停

- `/play` 与自由演训采用 [制图界面](../src/程序化地图/实战/制图界面.css)。兵牌展示彩色海报，顶栏和系统抽屉使用直边。暂停页由纸白索引、转盘与实时态势区组成。常驻 HUD 使用短边框、纸面读数与信号黄焦点。保持原生高清层、540p 三维画布、指令轮盘和手柄提示层分离。战区加载完成前保留真实进度。
- [playFieldIris](../src/界面规范/制图终端/光圈.mjs) 复用九叶几何与非线性开度。总时长 548 ms，31.5% 收拢、34% 交接、37.6% 开启。只在普通入场或[规范台](http://127.0.0.1:8800/ui-spec#field-manual)点击「实战光圈」时分配临时画布，结束即释放。减动与电竞模式不绘制九叶光圈。
- 顶栏视向取自主镜头。名牌数字和单体兵牌对应当前可操作编队的 1 至 6 键，合并多单位的兵牌不标单一数字。点击、切页和部署不等待转场。小地图继续使用当前图层与坐标网，短屏按实际舞台高度排列右侧按钮。
- Esc 或点击时钟暂停。左侧五个动作和[暂停转盘](../src/程序化地图/实战/暂停转盘.mjs)共用同一组按钮。转盘显示暂停时的小地图快照，滚轮、拖动、方向键预选，中心或 Enter 确认。操作指南和设置先于暂停页退出。战报沿用游戏的结算快照。F8 → 实战制图只读检查画幅、入场状态和临时画布数量。

### 固定翼手柄布弹

`resolveGamepadContextHints` 读取 `airAction` 和 `airInputMode`。航弹（`bomb`）使用 `drag_line` 时，短按右扳机投一枚，按住拉线后松开提交。使用 `multi_point` 时，按确认键或右扳机标定落点，按上方动作键（△ / Y）提前提交。左扳机追加，取消键退出编辑。规范台的「拖线布弹」和「多点投弹」展示这两种操作。键鼠选中战术支援型 AV-8B 或 F-16 后，1 / 2 优先选择主副武器，空格在常规指挥时开轮盘、已选多点时提交，Esc 取消瞄准。提交成功表示飞机接单，实际投放还需经过入航与视野复核。

### 炮艇手柄侧射

战术侧射的手柄提示跟随武器变化。`side_hold` 按每次发射数量显示轻按点射或轻按单发，按住持续射击。`side_point` 只提示单发和独立装填。左扳机追加，取消键退出瞄准。规范台以「侧射连发」「侧射单发」演示。进入光电后使用肩键切炮与右扳机开火。

### 无人机手柄选点

观察区选点使用 `resolveGamepadContextHints` 的 `recon_point` 分支。移动准星后用确认键或深压右扳机指派观察区，取消键退出。预览圈只表示预计覆盖，标绘和制导许可读取当前迷雾。规范台的手柄上下文栏提供「观察区」示例。

单次航线侦察使用 `recon_sweep`。从「侦察」页或轮盘选择「航线侦察」，移动准星到起点后按住右扳机拉线，松开提交。取消键只退出编辑。沿线虚线表示计划，实线表示已飞过的航段，实时覆盖仍看光电圈。完成后自动回原区，途中可改派观察区。规范台的手柄上下文栏提供「航线侦察」示例。

### 实战载具标注 V007

- [标注原语](../src/界面规范/制图终端/载具标注.mjs)的 `createVehicleMark`、`planVehicleMark`、`placeVehicleMark`、`placeStackedMark`、`updateVehicleMark` 和 `drawVehicleMark` 由实战与[规范台第 05 区](http://127.0.0.1:8800/ui-spec#vehicle-mark-controls)共同调用。[载具标注.css](../src/界面规范/制图终端/载具标注.css)由场内视觉统一引入，第 06 区保留旧碰撞方案作对照。
- F 常态六角编号占 20 × 21 CSS 像素，前六槽沿用兵牌数字，其他单位使用通道剪影。异常增加叹号。选中或悬停时显示 G 折线、切角编号、描边型号与 02 顶部双箭头。双箭头位于模型投影上缘，采用双层金属箭头和暗色描边，车身四周保持留空。选中使用信号黄，悬停使用通道浅色。地面出现标注时收起车体双环，空中从投影下沿引出高度虚线，落地点与机身分开时保留旋翼投影圈。
- [实战排布](../src/程序化地图/实战/载具名牌.mjs)按模型部件包围盒和旋翼扫掠盘选取落点，排除邻车、已占位的标注与常驻仪表。主选优先，标签允许左右换侧和上下避让。若车体相叠，尝试从相邻轮廓边缘引出。无可用位置时先收紧为编号，必要时暂隐，仍可通过模型、兵牌或 Tab 选取。
- 型号和读数按字形实测宽度排布。告警先于任务和常规读数，主选最多两行，次选与悬停一行。低油、弹罄、战损、机动和高度读取战局状态。点击 `+N` 保持已有多选并将对应单位设为主选，打开原有详情卡。I 和 Esc 沿用现有开关。

### 材质与路由

  - **材质性能分级（L1 / L2 两级毛玻璃规范）**：
    - **L1 轻烟炭毛玻璃（常驻 HUD）**：依托 `540p` 轻负载画布与 GPU 甜点半径，共享仪表底板、系统抽屉、悬浮 Toast、`.ui-pod`、详情卡与手柄底条采用 `rgba(13, 15, 22, 0.74)` + `blur(10px) saturate(1.16)`（`--ui-blur-hud`）+ `1px` 顶部微光边（`--ui-rim-glass`）；支持全局偏好键 `hudGlassMode`（`'glass'` 默认毛玻璃 / `'solid'` 极速实底，对应 `[data-ui-glass]` 作用域）并自动遵循 `@media (prefers-reduced-transparency: reduce)` 降级为不透底实色；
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
| `--ui-bg-hud-glass` / `--ui-bg-hud-glass-hover` / `--ui-bg-hud-glass-solid` | `rgba(13, 15, 22, 0.74)` / `0.84` / `rgba(16, 18, 26, 0.95)` | 顶栏、系统抽屉快捷按钮、悬浮 Toast 与落点退避条 L1 玻璃态及悬停/实底令牌 |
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
- **共享交互引擎与全套业务组件**：由 [交互控件.mjs](../src/界面规范/交互控件.mjs) 统一导出 `createEscStack`（严格 LIFO 回退栈）、`bindUiSelect`/`bindAllUiSelects`（`.is-dropup`＋键鼠导航）、`createUiSizeController`、`loadUiPrefs`/`saveUiPrefs`（含 `hudGlassMode` L1 轻烟炭毛玻璃/极速实底切换、独立 `vehicleAudioEnabled` / `vehicleAudioVolume` 载具空间引擎音偏好键、540p 仅远景 3D 深度自然景深偏好键 `dofMode`、战术雷达视觉风格偏好键 `minimapThemeMode`（`'auto'` 双态联动小窗军图微光 B+ ↔ `M` 键展开大地图暗 P31 磷光绿雷达 / `'military_glow'` / `'phosphor_radar'`）及 6 项手柄偏好键 `inputPromptMode` / `psConfirmSwap` / `dualsenseTriggerIntensity` / `dualsenseHapticIntensity` / `dualsenseGyroEnabled` / `dualsenseSpeakerEnabled`）、**全局输入模态与 5 类键帽原语自动切换器**（`createInputModeController`、`applyInputKeycaps`，在 `body[data-input-mode="gamepad"]` 下自动放宽 540p 紧凑态复合键帽容积并驱动轮盘提示同步）、**主机手柄底部情景提示条引擎**（`resolveGamepadContextHints`、`renderGamepadContextBar`，与 `.ui-gp-context-bar` 联动输出 AoE IV 极简动态提示胶囊）、**跨页共享 DOM 二维焦点导航器**（`createFocusNavigator`，支持 `.ui-select`/`.ui-range`/`.ui-toggle` 与模态焦点陷阱，全程零提示音与零 `transform: scale()`，焦环样式 `.is-gp-focus`）、`createToastManager`、`syncCmdPagerIndicator`、`runCmdPageTransition`、**面板平滑高度收缩插值器**（`animatePanelHeight`，支持可中断展开/收起与分类/搜索高度过渡，严格遵守 `prefers-reduced-motion` 并自动维护 `hidden` 属性）、**炉石厚重感发收牌物理引擎**（`CARD_WEIGHT_PROFILES`、`resolveCardWeightProfile`、`createHeavyCardAnimator`，按重锤/装甲/空勤三级重量驱动 3D 离桌悬空投影、顶点扫光、重力砸槽微顿帧、整坞回弹、邻卡涟漪与火星粒子）、**方案 A 连续八扇区战术轮盘引擎**（`TACTICAL_WHEEL_CONFIG`、`resolveWheelSectorFromVector`、`clampWheelVisualCenter`、`canCommitWheelSlot`、`renderTacticalWheel`、`renderTacticalWheelRay`）、**跨页共享载具参数详情组件**（`renderVehicleDetailCard`、`renderVehicleHoverCard`、`attachDeckHoverCardController`）；[组件.css](../src/界面规范/组件.css) 统一提供 `.ui-input`（含 `.is-error`）、`.ui-toggle`、`.ui-scroll`（5px 军工暗金极细自定义滚动条，彻底替代 Windows 原生亮白粗滑条）、`.ui-gp-glyph`、`.is-gp-focus`、**方案 II 主机手柄专属实战 HUD 基元**（`.ui-cmd-wep-grid.is-diamond` / `.ui-cmd-diamond-hub` 物理菱形 `△/○/□/×` 武器盘、`.ui-banner-card.is-gp-live-focal` 原生宽度焦点卡活化 Live PiP、`.ui-card-cg-badge` `[1]~[6]` 编组角标、`.ui-card-min-tick` 聚合最低血/油红刻线与 `.ui-gp-context-bar` 贴底极简情景提示条，统一 L1 毛玻璃与零 `transform: scale()`）、`.ui-wheel` / `.ui-wheel-svg` / `.ui-wheel-slot` / `.ui-wheel-center`（方案 A 8 槽连续扇区军工仪表盘轮盘：按住 `Space` / `L1+R1` 无限外延甩选 + 轻按单击兼容 + 中心死区与边角自动内推防裁切 + 激活绿弧/悬停金边/冷却弧/禁用斜纹/空槽退隐五态区分 + 零 UI 提示音）、`.ui-vd-card` / `.ui-vd-hover`（跨页共享载具详情卡与底部兵牌悬停精简浮卡，L1 毛玻璃且零 `transform: scale()`，`.ui-vd-card--dossier` 无框档案保持零模糊）、`.ui-modal`、`.ui-toast-stack`、`.ui-empty` / `.ui-skeleton` 与 `.ui-hud-grid` 4C 三行骨架（已彻底清退零消费的旧 `.ui-cat-rail`、`.ui-cmd-slot`、`.ui-command-list`、`.ui-capsule`、`.ui-drawer` 与 `.ui-cap-bar` 死样式）。
- **五级 Z-Index 架构**：`--ui-z-world: 100`（世界内标绘） → `--ui-z-hud: 200`（战斗常驻 HUD） → `--ui-z-drawer: 300`（抽屉/轮盘） → `--ui-z-overlay: 400`（全屏菜单/模态） → `--ui-z-system: 500`（Toast/系统警报）；严禁业务代码随意写 `z-index: 9999`。
- **V3.0 局部控件响应全局动效令牌、三场景分级与共享交互原语**：
  - **6 档非对称时长（受 `--ui-motion-scale` 统一驱动）**：`--ui-dur-instant: 90ms`（按压/瞬态回弹）、`--ui-dur-micro: 150ms`（悬停/微反馈）、`--ui-dur-standard: 290ms`（FLIP 滑块/下拉/Toast/卡片抬升）、`--ui-dur-panel: 420ms`（别名 `--ui-dur-overlay`，弹窗与抽屉入场）、`--ui-dur-exit: 185ms`（离场快撤约为入场的 45%~65%）、`--ui-dur-cinematic: 580ms`（主菜单/转场表达态）；兼容保留 `--ui-dur-fast` / `--ui-dur-mid`。
  - **4 条物理曲线与 5 项空间微位移令牌**：`--ui-ease-enter: cubic-bezier(0.22, 1.28, 0.36, 1)`（别名 `--ui-ease-out`，入场受控微过冲）、`--ui-ease-exit: cubic-bezier(0.42, 0, 0.72, 1)`（干净快撤）、`--ui-ease-flip: cubic-bezier(0.32, 1.32, 0.44, 1)`（共享元素滑块与开关）、`--ui-ease-mech: cubic-bezier(0.24, 1.18, 0.38, 1)`（大型抽屉与暂停子面板）；空间偏移限定为 `--ui-motion-hover-lift: -4px`、`--ui-motion-press-y: 2px`、`--ui-motion-nav-shift: 6px`、`--ui-motion-modal-offset: 28px`、`--ui-motion-menu-offset: -12px`（纯 `translate3d / opacity`，严禁对按钮或容器使用 `transform: scale()`）。
  - **三档动效偏好键 `motionLevel` 与实战零阻滞护栏**：`loadUiPrefs`/`saveUiPrefs` 新增 `motionLevel`（默认 `'spring'` 物理弹力；`'esports'` 电竞极速将 `--ui-motion-scale` 压至 `0.42` 并去过冲；`'reduced'` 极简无障碍与 `@media (prefers-reduced-motion: reduce)` 同步将时长压至 `0.01ms`），通过 `[data-ui-motion="spring|esports|reduced"]` 作用域生效；9km 实战高频操作区可声明 `[data-motion-tier="productive"]` 保持高频微操零阻滞。
  - **V3.0 共享 CSS 动效基元（[组件.css](../src/界面规范/组件.css) 第 9 节）**：`.ui-flip-strip` / `.ui-flip-ink`（共享元素 FLIP 弹力滑块）、`.is-flip-enhanced`（零侵入升级 `.ui-seg` / `.ui-size-seg` / `.ui-skew-tabs` 弹簧滑块修饰类）、`.ui-slot-roll` / `.ui-slot-roll-track`（主 CTA 双轨垂直滚轮文字）、`.ui-reticle-brackets`（纯 `translate3d` 四角弹簧锁框）、`.ui-spotlight`（鼠标跟随径向高光）、`.ui-motion-card`（弹力抬升卡）、`.ui-motion-drawer`（可中断侧滑抽屉）与 `.ui-motion-modal`（无裁切弹力居中模态）；既有 `.ui-btn` / `.ui-prompt-btn` / `.ui-toggle` / `.ui-select-menu` / `.ui-toast` / `.ui-modal` / `.ui-dev-modal` / `.ui-pause-blade` / `.ui-pause-drawer` 已同步接入 V3.0 曲线与 `.is-leaving` 快撤退场关键帧（`uiBackdropExit` / `uiModalExit` / `uiPauseBladeOut` / `uiPauseDrawerOut`），彻底清零 `.ui-btn:active` 遗留 `scale()`。
  - **V3.0 共享 JS 动效与材质原语（[交互控件.mjs](../src/界面规范/交互控件.mjs)）**：统一导出 `UI_MOTION_LABELS`、`UI_MOTION_SPEC`、`UI_GLASS_LABELS`、`createUiMotionController`、`createUiGlassController`（同步 `[data-ui-glass="glass|solid"]` 全局材质作用域并响应 `hudGlassMode` 偏好）、`toggleOverlayMotion`（可中断弹层/抽屉进退场生命周期管理）、`enhanceSegmentedFlip`（存量分段器与斜切页签零侵入 FLIP 升级器，自动联动 `createUiSizeController` / `createUiMotionController`）、`attachFlipIndicator`、`attachPointerSpotlight`、`animateNumberDelta` 与 `scrambleText`，已在 `/ui-spec`（09 动效实验室与 8.7 材质切换台）实操闭环，并按 `SCAV-81` 波次向业务路由全量推开。

---

## 四、品牌标识与 6 大程序化矢量资产族（唯一代码源）

品牌徽章、兵种剪影、通用武器剪影、情景警示与 HUD 线性图标由 [图标与标绘.mjs](../src/界面规范/图标与标绘.mjs) 与 [favicon.svg](../src/界面规范/favicon.svg) 导出。大厅主字标单独由 [大厅字标.mjs](../src/界面规范/大厅字标.mjs) 提供。严禁在其他源码或后端脚本中重写 `UNIT_SYMBOLS`、私自复制品牌 SVG 或硬编码多份浏览器图标。

1. **正式品牌图标为方案 E「秃鹫」V.02**（`scavenger-vulture-v2`）。
   - `BRAND_IDENTITY` 登记品牌信息。`BRAND_LOGO_LAYERS.vulture` 保存 120 × 120 原始复合路径。钩喙与颈部构成 S，眼与喙上的开孔使用 `evenodd` 透出底色。保留 SCAVENGER 字标，不加盾形外框。
   - `createBrandLogoSvg({ variant, size, tone, animated })` 提供主标 `mark`、继承 `currentColor` 的顶栏及 HUD 徽章 `sigil`、带墨黑底的标签图标 `favicon` 与单色贴花 `stencil`。主标默认信号黄 `a3`，可选三域色带 `tridomain`、洗消色 `toxic` 和单色 `mono`。呼吸动效遵循 `prefers-reduced-motion`。
   - `createBrandLockup` 配合 `.ui-brand-lockup` 排列横竖组合标，保留 `SCAVENGER` 和 `BIO-PURGE // 3-ZONE OPS`。`drawBrandLogoCanvas` 复用缓存的 `Path2D` 绘制同一轮廓。
   - `createLobbyWordmark` 生成作战大厅主标题 B1 V008。双站及规范台第 03 区各使用同一份透明 SVG，固定墨黑、信号黄和咬痕暗红。等比缩放，保留上方装备空间和原副标题基线。坦克与 SC 共用遮罩，战机与 V 同时入场，减动时直接显示完整字标。顶栏徽章、组合标与标签图标继续使用原有接口。
   - `buildBrandFaviconSvgString()` 导出[全站标签图标](../src/界面规范/favicon.svg)，供主服务、规范台、地图预览、工作项看板和部署卡背复用。独立资料库随附同一导出文件。实战加载帷幕和 README 横幅须在模块加载前直接显示图标，结构检查对照原始路径校验这些静态位置。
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
   - **通用基础与播放控制（21 枚）**：`move`、`attack`、`stop`（八角止动标+制动横杠）、`rally`、`airstrike`、`airdrop`（样式 2 分瓣实心战术空投伞+3 伞绳+补给箱，用于呼叫增援入口）、`repair`、`shield`、`lock`、`alert`、`drawer`、`focus`（锐利四角取景+十字中心）、`eye`（视野跳转定位，用于底部载具卡片与展开气泡独立飞镜定位）、`soundOn`、`soundOff`、`pause`、`play`、`reset`、`layers`、`compass`、`copy`；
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
   - `/play` 实战命令栏已全面统一为**方案 B 全页等高分区结构**（`.ui-cmd-deck-b`：上区 2×2 宽幅深槽双行战术卡 `.ui-cmd-wep-grid` / `.ui-cmd-wep-card`，攻击页消费 `WEAPON_ICONS` 4 大通用剪影承接型号/弹药/大类/释放方式，机动页、地面/旋翼页及 0 单位待命态统一消费 `HUD_ICONS` 承接态势副文与动作标签，并支持 `.is-weapon-card` / `.is-neutral-cmd` / `.is-ground-cmd` / `.is-heli-cmd` / `.is-danger-cmd` / `.is-standby-slot` 语义修饰 ＋ 下区 2×1 扁平视角/辅助条 `.ui-cmd-util-bar` / `.ui-cmd-util-btn` 固定承接瞬发反制或聚焦/跟随），完整支持就绪、激活高亮（`.is-active-mode`）、扇形冷却遮罩（`.ui-cd-mask` ＋ 等宽倒计时）、充能低量预警（`.is-low`）、耗尽禁点（`.is-empty`）、未解锁斜纹暗幕（`.is-locked`）与紧急脉冲（`.is-alerting`）；
   - 耐久进度条支持受击延迟白条（`.ui-hp-trail`）、反应甲增益段（`.ui-hp-bonus`）与低血危急脉冲（`.is-critical`）；
   - **严禁直接裸用浏览器原生 `<select>` 或未定制样式的 `<input type="range">`**，所有下拉选择、开关与滑块必须消费单源 `.ui-select`（深烟炭不透底浮层＋信号黄选中左标与勾号＋LIFO `ESC` 优先收起）、`.ui-toggle` 与 `.ui-range`（垂直白棒滑块）；
   - 5 类离线 SVG 键鼠光标（`.ui-cur-default` / `.ui-cur-move` / `.ui-cur-attack` / `.ui-cur-invalid` / `.ui-cur-action`）与全局 `ESC` LIFO 逐层回退栈。
3. **默认 `full` 全屏自适应与 `16:9` / `21:9` 标准画幅安全区 + 双层分离高清渲染**：
   - 全局默认画幅偏好 `aspect` 默认锁定 **`full`（全屏自适应 540p 零黑边）**，同时支持在 `/settings` 或战局内 `U` 键切换至 `16:9`（`960×540`）与 `21:9`（`1280×540 Hor+`）标准比例框（旧版 `scavenger.ui.prefs.v2` 缓存的默认 `16:9` 首次读取自动平滑升级为 `full`，保留已选 `21:9`，升级后主动改选 `16:9` 忠实持久化）：中央 `60%` 严禁常驻实心面板，直边分段仪表与全屏四象限保持统一安全贴边（`--scv-hud-inset-x: clamp(12px, 1.1vw, 16px)`、`--scv-hud-inset-bottom: clamp(10px, 1.1vh, 14px)`，含 `21:9` 超宽屏取消强制居中内缩，增援入口在左上，战术雷达在右上，状态与命令卡在右下）；
   - 底层 3D 画布使用 `image-rendering: pixelated` 与 `filter: none`，**外围 HUD、贴地双环、载具标注与线框幽灵叠加层始终按屏幕原生 DPR 无滤镜矢量锐利渲染**。实战使用投影避让，规范台旧版试验保留 `GroundNameplateCollision`。

---

## 六、单端口统一研发与清退历史冗余

- **正式项目单端口收口**：全项目统一由 [启动主服务.py](../scripts/启动主服务.py) 在 **`127.0.0.1:8800`** 对外提供服务；早先多端口并行试验期的旧版 UI/UX 离线原型目录已按「先沉淀进 Code SSOT V2.2、后彻底移除」完成清退，不再保留平行设计入口。
- **4 级视距 `span` 战术图标分层、密集簇聚合与半透柔边航路（Code SSOT 原语）**：[图标与标绘.mjs](../src/界面规范/图标与标绘.mjs) 统一导出 `resolveZoomIconTier`、`clusterScreenUnits`、`drawZoomTierUnitIcon`、`drawGroundOrbitZone` 与 `drawAirTurnArc`：
  - `L0 (span ≤ 260m)`：F 六角编号，选中或悬停展开 G 图纸引注与 02 顶部双箭头，2D 标绘层**不绘制战术图标徽章**，完整保留 540p 微缩实景；
  - `L1 (260m < span ≤ 650m)`：2D 高清层绘制 `22×16px` 紧凑 12 类负空间剪影徽章（离屏 `Path2D` / Canvas 精灵预缓存），选中或悬停单位展开引注，并同步让出该单位的机身图标与图标热区；
  - `L2 (650m < span ≤ 2200m)`：隐藏全部 DOM 名牌，2D 高清层绘制 `26×18px` 标准战术筹码 + 同通道 `< 18px` 且 `≥ 3` 辆密集簇聚合（带 `×N` 徽标与悬停放射提示）；
  - `L3 (span > 2200m)`：隐藏全部 DOM 名牌，2D 高清层绘制 `18×14px` 极简战略点标并延续同通道簇聚合；固定翼在全视距采用贴地主范围圈（中心 100% 透空 + 贴轮廓深紫内缘柔光带，双层虚线描边选中 `0.68` / 未选中 `0.26`）与地面垂足滑动光点，取消高空整圈遮挡；
  - 固定翼的贴地圈、改令预览和高空转向弧共用 `turnDir`。默认值为 `1`，左舷向心盘旋用 `-1`。规范台第 08 节演示相位递减的左舷盘旋。
  - **路径线透明化与稀疏柔边实心三角**：`resolveRouteStyle` 常规选中 `alpha: 0.62`、未选中 `0.28`、预览 `0.76`、追加队列 `0.48`、等待 `0.78`、拒收 `0.90`，配 `softOutline: rgba(8, 10, 16, 0.42)` 与 `24m` 步幅稀疏柔边实心三角 `drawRouteChevrons`；
  - **实战右上方案 A 军图雷达与四象限齐轨安全贴边宽绰双舱（`SCAV-93` + 方案 A 黄金瘦身手牌坞）**：`/play` 将 `1:1` 放大军图轮廓离屏烘焙雷达迁至 ROW 2 右上角（紧贴 `ESC` 仪表条下方，尺寸 `lg: 232px`、`xl/≥1920px: 256~272px`、`compact/≤1380px: 192px`），采用**方案 A 无顶栏精工军图 + 左侧 `26px` 微耳条**（仅置展开 `M`、焦段 `9K/3K`、航线、网格 4 枚精简图标），内配四角 `1px` 暗金 L 型微准星、左下动态比例尺、智能降噪指北针与 Hover 才淡出的实时坐标/缩放微钮（按 `P` 开编辑抽屉时自动左让，按 `M` 从右上向左下展开大号暗绿雷达）；底栏采用**四象限同轨安全贴边镜像双舱**（`--scv-hud-inset-x: clamp(12px, 1.1vw, 16px)`、`--scv-hud-inset-bottom: clamp(10px, 1.1vh, 14px)`，含 `21:9` 超宽屏取消强制居中内缩，仅发牌桌与选点横幅保持 `1680px` 上限，左下/右下严格与左上/右上垂直齐轨）——左下采用恢复完整 `12px` 四圆角与全周 `1px` 玻璃轮廓光的**方案 A 黄金瘦身全战手牌指挥台**（三档原生高度 `compact: 148px / lg: 176px / xl: 200px`，单卡理想宽 `72 / 84 / 96px`、弹性最小 `62 / 68 / 78px`，发牌桌态维持同轨完整 `12px` 四圆角并平滑压低至 `148 / 168 / 182px`；卡面采用「顶部 `17 / 19 / 21px` 精简战况帽檐［编组角标 + 清晰耐久/燃油条含 Bingo 红刻线 + 弹药条 + `×N`/状态 + 常态隐藏、仅悬停/选中显现的 `👁` 定位钮］＋中部 2:3 海报＋底部 `16~20px` 薄底半透渐层贴底型号条［含重名消歧与通道色点］」，键鼠收起态无横向溢出自动隐藏左右 `Q/E` 翼帽，支持 `translate3d` 抽牌微抬、多卡弹性收窄后滚轮横滑与 `×N` 上弹浮卡）配**正上方左缘齐平的 `5px`（`--ui-r-control`）四圆角水平紧凑编组悬浮胶囊**（无编组时零占屏，与手牌坞保持 `6px` 干净悬浮缝隙且出现/消失不横向推挤手牌坞；浮卡与悬停卡自动上避让）＋右下恢复完整 `12px` 四圆角与全周 `1px` 玻璃轮廓光的主选状态与竖向翻页分区指令舱（右舱宽度 `lg: 416px / ≥1920px·xl: 440px / compact·≤1380px: 356px`，全页锁定方案 B 等高，紧凑视口下 `I` 键单位详情卡自动贴至右舱左侧且底缘齐平、常规态与右舱同宽齐轨），轻反馈 Toast 置于顶栏中岛正下方净空带。
- **已纳管唯一设计权威**：[src/主入口/](../src/主入口/README.md)、[src/界面规范/](../src/界面规范/README.md)、[src/程序化地图/](../src/程序化地图/README.md)、[src/程序化载具/](../src/程序化载具/README.md) 与 [src/交互系统/](../src/交互系统/README.md) 全部通过 `/ui/*` 同源加载并由 [检查项目结构.py](../scripts/检查项目结构.py) 自动巡检，严禁在运行页面出现裸 `<select>`、通道色重定义或 `transform: scale()` 容器放大。
- **实战核心 HUD 扩展基元（沉淀于 [组件.css](../src/界面规范/组件.css) 第 7 节）**：
  - **全战竖长条兵牌（`.ui-banner-card`）与双图集立绘原语（`.ui-veh-sprite-stage` / `.ui-veh-sprite` / `.ui-veh-sprite.is-poster` ＋ `ensurePortraitAtlasLoaded` / `getPortraitAtlasState` / `getPosterAtlasState` / `createVehiclePortraitEl`）**：全站 `/armory`、`/play`、`/ui-spec` 优先以单张 `2880×3960`（`12×11` · 单格 `240×360` · 2:3 竖版）流派 B 高饱和兵牌海报单图集 `/portraits/posters/posters-atlas.webp` 全覆盖全库 129 车（空军 52 架 + 地面载具 77 辆，`.ui-veh-sprite.is-poster` 满幅铺底），并保留 `2016×1386`（`12×11` · 单格 `168×126` 紧裁留 `6px` 防串色槽）3/4 银白战术微浮雕单图集 `/portraits/atlas/portraits-atlas.webp` 作为兼容回退渲染层（各自 1 次 HTTP 请求、`immutable` 强缓存、并行 `img.decode()` 预热、后台解码完成后静默无缝升级、零 `drop-shadow` 实时滤镜、零容器 `scale()`，未就绪自动回退 `createSilhouetteSvg` 兵种剪影），叠加兵种通道语义渐变背板、顶部 2px 通道条、底部暗色渐层型号栏、血条/弹药微条及选中信号黄外发光框；
  - **10 格火力评定条（`.ui-rating-pips` / `.ui-rating-pip`）与跨页共享载具参数详情组件（`.ui-vd-card` / `.ui-vd-card--dossier` / `.ui-vd-hover`）**：统一覆盖 `/play` 右下主选舱上浮宽体详情卡（方案 A，同宽 `356 / 416 / 440px`、快捷键 `I`，彻底解放左半屏零撞顶栏）、`/play` 部署发牌桌右侧窄速览（`.is-narrow` 且支持 `{ hideHead: true }` 去双头与 `.ui-vd-caps` 三行横排 10 格条）、`/play` 底部兵牌悬停精简浮卡（`180ms` 防误闪 + 单机/聚合双态 + 单机列表互斥）与 `/armory` 4B 武器库右侧高可读无框档案卡（`.ui-vd-card--dossier`，去套娃边框、提级 Hero 造价、3 行横排 10 格战力评估与同型武器槽位编号去重）；分兵种差异化呈现（地面在武器库显 KE/CE 与武装套数、实战显主炮弹药；旋翼突出 30m 巡航高度与载荷；固定翼对接 `SCAV-6` 零血量改显战术燃油/工况油耗/动态 Bingo 红线与整备冷却），低频工程与基底参数默认折叠；
  - **右下角竖向翻页与方案 B 全页统一分区命令栏（`.ui-cmd-shell-paged` / `.ui-cmd-viewport` / `.ui-cmd-exit-layer` / `.ui-cmd-pager` / `.ui-cmd-pager-indicator` / `.ui-cmd-deck-b` / `.ui-cmd-wep-grid` / `.ui-cmd-wep-card` / `.ui-cmd-util-bar` / `.ui-cmd-util-btn`）**：对标《战锤 40K：战争黎明 4》，正式 `/play` 与规范台命令栏仅有「攻击」和「机动」两页。全兵种与空选待命态均使用方案 B 上 2×2 深槽双行卡 + 下 2×1 扁平视角/辅助条，配合就地滑块指示器（`syncCmdPagerIndicator`）与可中断 `translateY` 方向性切页过渡（`runCmdPageTransition`，仅位移与透明度，严格禁用 `scale()` 并尊重 `prefers-reduced-motion`）；固定翼全面取消自动开火模式选择（`#hud-fw-manual-badge` 只读徽条替代 ROE 下拉，机动页 4 卡统一为 `M 高速直飞 / X 停航待命 / R 视野复位 / T 撤离战区`）；`?mode=air-lab`（短路由 `/air-lab`）自动挂载独立可拖拽调试控制台；
  - **返回大厅**。工作台左上角使用 `.ui-back-home` 与矢量折角。实战、编辑器和实验场使用 `.ui-back-home--hud.ui-topbar-sat` 保留图标与无障碍名称。实战先打开暂停菜单，编辑器和实验场直返大厅。
  - **直边分段仪表**（`.ui-topbar-tri` / `.ui-topbar-notch` / `.ui-topbar-rail` / `.ui-topbar-ops` / `.ui-topbar-center` / `.ui-topbar-ring` / `.ui-zone-chip` / `.ui-topbar-sys` / `.ui-topbar-drawer` / `.ui-topbar-sat` / `.ui-topbar-arc-handle` / `.ui-fps-whisper` / `.ui-hud-toast`）。左侧返回，中央读数，右侧系统抽屉。底板使用直边和信号黄基准线，玻璃或实底均不使用遮罩与反圆角贴片。保留 `compact / lg / xl` 三档高度、微环状态、等宽计时与帧率提示。抽屉继续管理静音、全屏和隐藏界面，浮动提示保留倒计时、悬停暂停与关闭。
  - **增援入口与分类**。左上 `.ui-deploy-trigger` 使用信号黄切角，`.ui-deploy-trigger-dot` 复用 `createHudIconSvg('airdrop')`，`.ui-deploy-trigger-kbd` 标出 B。按 B 打开或收起 `.ui-deploy-tray`。`.ui-deploy-cat-pill` 用于切换分类，`.ui-deploy-section-bar` 标识分组，列表使用 `.ui-scroll`。见[实战增援目录](../src/程序化地图/实战/部署发牌桌视图.mjs)。
  - **卡片与速览**。点 `.ui-portrait-card` 选择载具。卡片右上只保留 `.ui-portrait-info-btn`，点击后在 `.ui-deploy-inspect-pane` 打开参数速览。`renderVehicleDetailCard` 复用共享详情，底部提供「地图选点部署」。`runDeployInspectPaneMotion` 和 `animateDeployGridFlip` 负责开合及切换，Esc 优先关闭速览。
  - **投送与撤回**。地面运输方案由[实战运输栏](../src/程序化地图/预览入口.html)提供，固定翼支援有独立入口。地图选点条 `.ui-deploy-pick-banner` 根据实际运力和配额启用数量选项 `.ui-deploy-qty-seg`。左键确认，拖动指定方向，右键返回。`.ui-banner-card.is-inbound` 配合 `.ui-card-inbound-badge` 显示进场状态。`.ui-card-recall-btn` 和 `.ui-deploy-recall-veil` 提供撤回操作与拖动提示。
  - **动效**。规范台用 `animatePanelHeight` 演示目录开合。`runDeployCardsFlipEntrance` 仅为首屏可见卡片执行错峰翻面。`resolveCardWeightProfile` 与 `createHeavyCardAnimator` 控制发收牌重量、飞行和落槽反馈。动画不播放合成提示音。对应[增援示例](http://127.0.0.1:8800/ui-spec#v22-deploy-tray-card)。
  - **暂停与设置**。实战的 `.ui-pause-blade` 和 `.ui-pause-sitrep-blade` 分别承载左侧索引和实时态势，两者与[暂停转盘](../src/程序化地图/实战/暂停转盘.mjs)共同工作。完整布局在 `/play` 按 Esc 查看。[规范台](http://127.0.0.1:8800/ui-spec#spec-pause-panels)展示可复用的操作指南 `.ui-pause-drawer`、快捷键网格 `.ui-ctrl-grid`、研发弹窗 `.ui-dev-modal` 和设置入口 `.ui-settings-shell`。大厅 `/settings` 与暂停菜单共用[系统设置面板](../src/界面规范/系统设置面板.mjs)。Esc 按打开顺序逆序关闭下拉、面板和暂停页。

---

## 七、后续同步更新与防滞后门禁（三向同源铁律）

`/ui-spec` 只展示现行可复用的界面与交互。停用示例时，同步移除演示标记、事件、专用样式、文档推荐和就绪检查，并在结构检查中阻止重新引入。业务仍依赖的宿主与兼容接口保留在调用处。

1. **同一轮内四处齐步更新**：凡向 [src/界面规范/](../src/界面规范/README.md) 新增或重构语义令牌、共享组件基元、标绘原语或偏好键，必须在**同一开发轮次**内同步更新：
   - **核心共享源**：`令牌.css` / `组件.css` / `场内视觉.css` / `图标与标绘.mjs` / `交互控件.mjs`；
   - **活体规范台 `/ui-spec`**：`index.html` + `规范页.css` + `规范页.mjs`（补齐对应可交互演示与 `window.uiSpec` 就绪检查）；
   - **规范文档**：本文件（`docs/全局UI-UX规范.md`）与 [src/界面规范/README.md](../src/界面规范/README.md)；
   - **防滞后门禁**：将新增关键基元或原语键名追加到 [检查项目结构.py](../scripts/检查项目结构.py) 的 `check_ui_spec_sync` 同步清单中。
2. **业务样式回流审查**：在 `/play`（如 `src/程序化地图/实战HUD.css`）或 `/armory` 新增的可复用交互基元（如卡片、状态条、翻页签、弹窗），确认定型后应抽离沉淀至 `src/界面规范/组件.css` 并同步接入 `/ui-spec`，不得长期滞留于单一业务样式表。
3. **交付前强制双验**：修改 UI 规范源或新增基元后，交付前必须运行 `python -B scripts/检查项目结构.py`（静态三向一致性门禁）；若改动涉及 `/ui-spec` 交互逻辑，须在 `127.0.0.1:8800` 运行状态下执行 [验证界面规范.py](../scripts/界面规范/验证界面规范.py) 验证无报错通过。
