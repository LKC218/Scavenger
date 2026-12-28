# 操作交互系统（`src/交互系统/`）

[第八批](../../docs/地图与载具/固定翼第八批实施设计卡-V001.md)由[入口接入](入口接入.mjs)、[战场适配器](战场适配器.mjs)、[指令与标绘层](指令与标绘层.mjs)与[指令预览](固定翼指令预览.mjs)共享 `createStrikeFogQuery` 视野查询，保证预览、提交与发射复核一致；越界点击与拖线保留原始输入交由命令层整单拒绝，不覆写既有航线或预留。F-22 单枚重弹左键选点即提交，三武器沿用 `1/2/3`、八槽轮盘与手柄 `RT+Y/B/X`（DualSense `R2+△/○/□`）。

[第七批](../../docs/地图与载具/固定翼第七批实施设计卡-V001.md)在战术图保留数字编队。炮艇从攻击页或轮盘选炮，光电内用数字键或肩键切换。RQ-170 的[航线预览](固定翼指令预览.mjs)仅在松开时提交，不追加。瞄准暂停跟随，普通取消恢复跟随。返航与撤离时[入口](入口接入.mjs)通过 `releaseUnitFollow(id)` 同时核对当前目标和[暂存的跟随目标](手柄控制.mjs)，避免退出瞄准时跟回撤离飞机。

[第六批](../../docs/地图与载具/固定翼第六批实施设计卡-V001.md)按可用武器占用裸数字键。F-15EX 的 1、2、3 分别为轻弹、重弹、机炮，手柄第三项为 RT+X 或 R2+□。轮盘保留八槽，第三武器占跟随位置，G 仍可跟随。[指令与标绘层](指令与标绘层.mjs)在长队列保留编号和失锁提示，分趟显示弹种与时间。[镜头控制](镜头控制.mjs)与初始视口共用 `tacticalViewDistance`，正交投影窗保持原尺寸，近景也能完整显示 440 米飞行层。见[交互规则](../../scripts/交互系统/验证交互规则.mjs)。

[第五批](../../docs/地图与载具/固定翼第五批实施设计卡-V001.md)沿用主副武器操作。F-35B 的 1 和 2 分别为轻弹、重弹。[契约与仲裁](契约与仲裁.mjs)保留具体武器标识，[预览](固定翼指令预览.mjs)按该弹种计算余量，[标绘层](指令与标绘层.mjs)按整条任务标注弹种、顺序、覆盖范围和失锁状态。Shift 交替追加时，中间一点失锁不会导致后续编号前移。任务复现见[第五批实机](../../scripts/程序化地图/验证固定翼第五批实机.py)。

第四批 AV-8B 与 F-16 选中后可用 `1` / `2`、指令盘或战术轮盘选择主副武器。手柄从攻击页按右扳机加上方或右侧动作键选择，松开扳机后再瞄准。左扳机与 Shift 追加，取消键与 Esc 放弃编辑，X 停止既有任务。[固定翼指令预览](固定翼指令预览.mjs)读取实时余弹，复用[投弹规划](../程序化地图/固定翼投弹规划.mjs)显示落点、趟数及视野。多点提前提交使用右键、Enter、Space 或手柄上方动作键。提交失败保留草稿，已接单标记按原编号显示待投目标。试飞台浮窗按挂载能力列出操作，仅配有混编弹链的机炮展示曳光混编项。操作与回执检查见[交互规则](../../scripts/交互系统/验证交互规则.mjs)、[手柄规则](../../scripts/交互系统/验证手柄规则.mjs)和[DualSense 协议](../../scripts/交互系统/验证DualSense协议.mjs)。

固定翼无人机的移动由实战底座决定是否接收。仲裁不预写盘旋中心或地面队列，拒绝回执同步给界面与无线电。键鼠和手柄共用观察区点选，预览只绘制预计覆盖。原拖线耗弹计算独立至[固定翼指令预览](固定翼指令预览.mjs)，由标绘层保留原导出。见[第三批设计卡](../../docs/地图与载具/固定翼第三批实施设计卡-V001.md)。

[实战载具标注 V007](../../docs/全局UI-UX规范.md#实战载具标注-v007)在 `renderOverlay()` 内同步布局和标绘。点编号、型号或模型沿用点选、Shift 和双击同类，点击折叠计数则在多选内切换主选并打开详情。选中或悬停使用顶部双箭头，G 图纸引注继续按投影避让。中景展开引注时，[适配器](战场适配器.mjs)与[标绘层](指令与标绘层.mjs)同步去掉对应机身图标和热区。专项截帧见[验证实战载具名牌](../../scripts/交互系统/验证实战载具名牌.py)。

AC-130J 在既有瞄准模式下接收单点和按住压制。转场传递 Shift 追加标记，手柄按当前视角分派输入。见[操作与验收](../../docs/地图与载具/AC130J双炮与光电火控.md)。

DualSense 试验台使用 08 工作台，保留设备状态和手柄输入测试。 见[工作台与调试面板](../../docs/全局UI-UX规范.md#工作台与调试面板)。

[操作指南](操作指南.mjs)复用 `COMMAND_KEYS`。方向键左右切换编组，长按保存，L2 加左右键选择支援面板。 术语见[全局 UI 文案规范](../../docs/全局UI文案规范.md)。

本模块承载 Scavenger 正式主入口 `http://127.0.0.1:8800`（`/play`、`/editor` 及 `/armory` 编队联动）的 RTS/RTT 战术操作交互闭环，彻底解耦 [预览入口.html](../程序化地图/预览入口.html) 的内联键鼠与镜头状态机，并严格遵循 **Code SSOT V3.0**（`/ui/*` 单源）与 **540p A1 冷硬微缩沙盘 Stylized** 渲染基线。

## 模块结构与职责

| 文件 | 核心职责 |
| :--- | :--- |
| [契约与仲裁.mjs](契约与仲裁.mjs) | CQS 命令/结果契约、纯规则计划/调度器（支持 `plannedRows` 预览结果直传复用与地面多点 `attackGroundQueue` 追加/覆写/清空）、5 大分类独立部署配额（`DEPLOY_CATEGORY_QUOTAS` 合计 `MAX_HERO_UNITS = 50`）、模式仲裁（`play`/`editor`/`targeting`/`deploy`/`wheel`/`paused`）、5 级 LIFO `ESC` 优先级栈与 5 类战术光标 |
| [镜头控制.mjs](镜头控制.mjs) | 正交战术镜头平滑阻尼、`ResizeObserver` 宿主尺寸缓存与 `forcedAspect` 短路零回流、`projectAirAnchorToGroundFocus` 三维空中视线地面焦点投影、鼠标地面锚点缩放（`65m ~ 9000m`）、中键/`WASD`/小地图拖拽平移（支持 `onBeforeMinimapJump` 优先拾取小地图航标与 `targetSpan` 锁定切焦，持续跟随期间改用 `followOffset` 偏移叠加而绝不退出跟随）、`Q/E` 及 `Alt+拖` 旋转（实时保持跟随居中）、右键雷达跨区下令、可打断 320ms `flyTo`、`resetFollowOffset`（`F` 键归中）与 `setView` |
| [选区与编组.mjs](选区与编组.mjs) | 多选集合与主焦点、真实 3D 机身/名牌/L1~L3 图标与密集簇点选、`#scv-drag-box` 矩形框选、双击同类、`Shift` 增减、50ms 悬停同步（含空地外部实体悬停/点选委托）、`Tab` 重叠循环、`1~6` 出击编队槽位、`F` 空中三维投影居中聚焦并归零跟随偏移（支持外部追踪运输机归中）、`G` 持久跟随开关（支持外部运输机锁定保活、`G` 退锁及无选区兜底追踪）与 `Shift/Alt+1~9` 编组 |
| [指令与标绘层.mjs](指令与标绘层.mjs) | 原生 DPR 高清 2D 标绘层 `<canvas>`（不经过 3D 层滤镜；内部缓存语义调色盘 + `ResizeObserver` 脏标同步零热路径回流）、在途运输机悬停/锁定角括号与联吊虚线及状态铭牌（`setTransportOverlayProvider`）、SCAV-105 / SCAV-140 多机型落点预演标绘（`setDeployPreferredTier` 与 `computeDeployPreviewVisualModel` 联动 5 档机型，支持 `deploy` 选点态与 `play` 外部直拖甩牌预览及 `hideCanvasTag` 控标）、高空视距（`span >= 420m`）实时可见尸群零文字三档军标威胁菱形（`SCAV-43`，56px 疏朗聚合、小股单菱/中群双微点/大潮双层嵌套三微点）、方案 2A《Ebbtide》极细高清空间投影线（`1.0px` 淡白微点高度垂线、`1.25px` 渐隐珊瑚红 3D 攻击斜线、`1.25px` 淡紫蓝盘旋切线赶路路径线、`1.25px` 细红矩形杀伤盒 `drawEbbtideKillBox` 与微十字细红准星）、固定翼与地面攻地全队列编号靶环与 `1→2→3→4...` 串联虚线（`queuedStrikeMarkerCount`）及 `Shift` 悬停串联虚线+`已排/余弹` 微标、右键预览与朝向线框幽灵、`Shift` 多段移动队列、固定翼贴地主范围圈、`isFixedWingOrbiting` 绕圈态 35° 机头转向弧、4A 全武器射程双环、地对地三态投影圈、V2.2 方案 A 8 槽连续扇区 `.ui-wheel` 轮盘（按住 `Space` 无限外延甩选、轻按单击兼容、边角自动内推与按键原点防误触、冷却/禁用实时拦截） |
| [空运吊运标绘.mjs](空运吊运标绘.mjs) | 地面部署落点「方案 H · 融合立体可读」原生 DPR 2D 标绘模块（`drawGroundDeployHoloPreview`，定稿见 [V003 预览](../../docs/界面预览/部署界面重构/地面部署标记多方案对比预览-V003.html)）：覆盖 `CH-47 / CH-53K / V-22` 吊运、`C-17 / C-130` 伞降与 LAPES 全部地面通道的 `deploy` 选点与外部直拖预览。贴地层为边缘渐变停机垫、1.2s 接触脉冲与真实尺寸载具全息虚影（禁投转危险色加斜线纹）；功能层为 V-22 28m 下洗渐变与虚线边界（选点与直拖统一只由 2D 层逐帧绘制，3D 下洗环已退役）与伞降/LAPES 流动箭头走廊；竖直层为刻度锚针、六角单位剪影芯片（同源 `getSilhouettePath2D`）与秒数，禁投显示原因，V-22 有效落点标明“击退尸群”，批量显示 `×N`，`span ≥ 420m` 只留芯片；`drawLzVisionRing` 绘制落点引导组临时视野圈（半径与迷雾 `lz_beacon` 同源 `deriveLzBeaconVisionRadiusM`，选点/拖牌为淡白点线预告，下单在途为细实线；批量沿进场线的多落点合并为胶囊轮廓），`drawInboundLzVisionGroups` 把相距 ≤60m 的在途落点合并成一组，并在落点上方显示落地倒计时（最后 3s 闪烁，下降段显示「着陆」） |
| [战场适配器.mjs](战场适配器.mjs) | 对接 [场景运行.mjs](../程序化地图/场景运行.mjs) 窄接口，统一提供零回流 `ResizeObserver` 缓存 3D 投影、`getUnitFocus`/`getUnitAnchor`（含 `setExtraFocusProvider` 扩展空中运输机焦点）、`getInboundDropPoints`（已下单在途地面投送落点）、`pickUnits`、`queryGroundAt`、CQS 命令规划/调度与 `cancelUnits` |
| [入口接入.mjs](入口接入.mjs) | 统一导出 `createTacticalInteraction(...)`、`enterAirStrikeTargeting(weaponSpec)`、`getAirStrikePreview()`、`commitPendingMultiDrop()`、`screenClientToWorld`、`projectWorld`、`setExtraFocusProvider`、`setTransportOverlayProvider`、`setExternalDeployPreview`、`clearExternalDeployPreview` 与 `dispose()`，接管画布热区（`HUD_BLOCK_SELECTOR` 含 `.scv-airlift-flyout` / `.scv-deploy-hover-pop`）、外部拖牌期间抑制滚轮缩放并前置委托 `handleDeployOverlayKeydown`、固定翼全武器（`point_target`/`drag_line`/`multi_point`）与地面强制攻地（`K`）按住 `Shift` 连续加选排队/松开末点退出/右键 `Esc` 保留排队退出及实时 `shiftHeld` 同步、纯固定翼右键拖拽自定义盘旋半径、Q12-A `Space` 按住甩选/轻按单击/失焦安全取消与同源命令栏桥接、`I` 键详情卡、`B` 键部署面板与 `deploy`（选点态支持 `Tab`/`Shift+Tab` 轮切兼容运输机）、`U` 键三态画幅循环，并挂载 `window.__SCV_INTERACTION__` |
| [手柄控制.mjs](手柄控制.mjs) | Tier 1 通用标准手柄无冲突实战闭环控制器与纯仲裁规则导出（模态防抖、准星软磁吸、金色声呐刷选圈、R2 物理固定命令层与瞄准释放重装锁、覆盖层共享二维焦点导航、WebHID 震动静默仲裁） |
| [DualSense驱动.mjs](DualSense驱动.mjs) | PS5 DualSense / Edge WebHID 双协议底层驱动（Sony `0x054C` / `0x0CE6` & `0x0DF2`，USB `0x02` 47B / 蓝牙 `0x05` 解锁 + `0x31` 77B + `0xA2` IEEE CRC-32、4 类武器+硬锁+清零自适应扳机、RGB 灯条、5 白灯含 6 号槽首尾双灯 `1+5`、双指触控板/6 轴陀螺仪/电量解析、Steam Input 启发式诊断、单一节流合帧下发管线与 `pagehide` 清零） |
| [DualSense实战联动.mjs](DualSense实战联动.mjs) | `/play` 实战 WebHID 纯订阅硬件联动器（4 类空袭武器动态扳机与硬锁、居中 1:1 触控板跳镜/双指主镜头捏合/滑动>18px 静默按压与静止回滚三区路由、V2.2 语义灯条/5 白灯燃油与排弹/瞄准陀螺仪手腕微调及单一合帧马达脉冲） |
| [DualSense试验台.html](DualSense试验台.html) | 挂载于 `127.0.0.1:8800/dev/dualsense-lab` 的真机协议调试与无硬件降级预览台 |

## 核心键鼠映射与零冲突约定

- **选择**：左键单击（点选机身/名牌）、左键拖动 `> 5px`（屏幕框选）、左键双击 `< 350ms`（视口内同类）、`Shift` 增减、`Tab` / `Shift+Tab`（重叠单位正反向循环）。
- **指挥**：右键按住预览（拖动设朝向并展开横队，松开提交；`Shift+右键` 追加多段队列；`Esc` 取消未提交预览）、`X`（清空移动队列：地停/旋悬/固盘）、`Space`（按住呼出方案 A 8 槽轮盘并朝任意方向无限外延甩选、松开触发；轻按不越死区保留单击模式；回中心/`Esc`/失焦取消）、`K` 或 `Alt+A`（进入/退出强制攻地 `targeting` 态，彻底避开 `WASD` 左移冲突）。
- **镜头**：中键拖动 / `WASD` / 方向键平移（自动解除跟随）、`Q/E` / `Alt+左/中键` 旋转（保留跟随）、滚轮鼠标地面锚点缩放、小地图左键点击/按住拖动平移、`F` 单次聚焦、`G` 开关单车持续跟随、`R` 复位主跑道视角。
- **编队**：`1~6` 默认快选出击编队槽位（350ms 内连按居中聚焦），选中战术支援机后主副武器键优先；`Shift+1~9` 保存快捷编组、`Alt+1~9` 召回编组并同步频道过滤。
- **5 级 LIFO `ESC` 撤退**：`未提交预览/框选` → `攻地/编辑笔刷` → `战术轮盘/下拉菜单` → `右侧编辑/左侧名册抽屉` → `4A 二分暂停菜单`。

## 验证命令

```powershell
# 1. 纯规则单元测试（Node ESM，无 DOM / Three.js 依赖）
node scripts/交互系统/验证交互规则.mjs
node scripts/交互系统/验证手柄规则.mjs

# 2. 双浏览器端到端专项验证（Chrome + Edge，连接 http://127.0.0.1:8800）
python -X utf8 -B scripts/交互系统/验证操作交互.py --base-url http://127.0.0.1:8800 --channel both --run run-v001

# 3. 全仓规范门禁
python -X utf8 -B scripts/检查项目结构.py
```

- 交互层通过 `hudBridge` 通知主选变化、指令执行结果和主动停止。静默恢复、跟随变化和悬停不发点选回执。交互层不创建音频上下文，正式 `/play` 由[战场无线电](../程序化地图/战场无线电.mjs)调度报话。
