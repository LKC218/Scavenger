# 操作交互系统（`src/交互系统/`）

DualSense 试验台使用 08 工作台，保留设备状态和手柄输入测试。 见[工作台与调试面板](../../docs/全局UI-UX规范.md#工作台与调试面板)。

[操作指南](操作指南.mjs)复用 `COMMAND_KEYS`。方向键左右切换编组，长按保存，L2 加左右键选择支援面板。 术语见[全局 UI 文案规范](../../docs/全局UI文案规范.md)。

本模块承载 Scavenger 正式主入口 `http://127.0.0.1:8800`（`/play`、`/editor` 及 `/armory` 编队联动）的 RTS/RTT 战术操作交互闭环，彻底解耦 [预览入口.html](../程序化地图/预览入口.html) 的内联键鼠与镜头状态机，并严格遵循 **Code SSOT V2.2**（`/ui/*` 单源）与 **680p 复古微缩 Stylized** 渲染基线。

## 模块结构与职责

| 文件 | 核心职责 |
| :--- | :--- |
| [契约与仲裁.mjs](契约与仲裁.mjs) | CQS 命令/结果契约、纯规则计划/调度器（支持 `plannedRows` 预览结果直传复用与地面多点 `attackGroundQueue` 追加/覆写/清空）、5 大分类独立部署配额（`DEPLOY_CATEGORY_QUOTAS` 合计 `MAX_HERO_UNITS = 50`）、模式仲裁（`play`/`editor`/`targeting`/`deploy`/`wheel`/`paused`）、5 级 LIFO `ESC` 优先级栈与 5 类战术光标 |
| [镜头控制.mjs](镜头控制.mjs) | 正交战术镜头平滑阻尼、`ResizeObserver` 宿主尺寸缓存与 `forcedAspect` 短路零回流、`projectAirAnchorToGroundFocus` 三维空中视线地面焦点投影、鼠标地面锚点缩放（`65m ~ 9000m`）、中键/`WASD`/小地图拖拽平移（支持 `onBeforeMinimapJump` 优先拾取小地图航标与 `targetSpan` 锁定切焦，持续跟随期间改用 `followOffset` 偏移叠加而绝不退出跟随）、`Q/E` 及 `Alt+拖` 旋转（实时保持跟随居中）、右键雷达跨区下令、可打断 320ms `flyTo`、`resetFollowOffset`（`F` 键归中）与 `setView` |
| [选区与编组.mjs](选区与编组.mjs) | 多选集合与主焦点、真实 3D 机身/名牌/L1~L3 图标与密集簇点选、`#scv-drag-box` 矩形框选、双击同类、`Shift` 增减、50ms 悬停同步（含空地外部实体悬停/点选委托）、`Tab` 重叠循环、`1~6` 出击编队槽位、`F` 空中三维投影居中聚焦并归零跟随偏移（支持外部追踪运输机归中）、`G` 持久跟随开关（支持外部运输机锁定保活、`G` 退锁及无选区兜底追踪）与 `Shift/Alt+1~9` 编组 |
| [指令与标绘层.mjs](指令与标绘层.mjs) | 原生 DPR 高清 2D 标绘层 `<canvas>`（无 540p/680p 滤镜；内部缓存语义调色盘 + `ResizeObserver` 脏标同步零热路径回流）、在途运输机悬停/锁定角括号与联吊虚线及状态铭牌（`setTransportOverlayProvider`）、SCAV-105 / SCAV-140 多机型落点预演标绘（`setDeployPreferredTier` 与 `computeDeployPreviewVisualModel` 联动 5 档机型，支持 `deploy` 选点态与 `play` 外部直拖甩牌预览及 `hideCanvasTag` 控标）、高空视距（`span >= 420m`）实时可见尸群零文字三档军标威胁菱形（`SCAV-43`，56px 疏朗聚合、小股单菱/中群双微点/大潮双层嵌套三微点）、方案 2A《Ebbtide》极细高清空间投影线（`1.0px` 淡白微点高度垂线、`1.25px` 渐隐珊瑚红 3D 攻击斜线、`1.25px` 淡紫蓝盘旋切线赶路路径线、`1.25px` 细红矩形杀伤盒 `drawEbbtideKillBox` 与微十字细红准星）、固定翼与地面攻地全队列编号靶环与 `1→2→3→4...` 串联虚线（`queuedStrikeMarkerCount`）及 `Shift` 悬停串联虚线+`已排/余弹` 微标、右键预览与朝向线框幽灵、`Shift` 多段移动队列、固定翼贴地主范围圈、`isFixedWingOrbiting` 绕圈态 35° 机头转向弧、4A 全武器射程双环、地对地三态投影圈、V2.2 方案 A 8 槽连续扇区 `.ui-wheel` 轮盘（按住 `Space` 无限外延甩选、轻按单击兼容、边角自动内推与按键原点防误触、冷却/禁用实时拦截） |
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
- **编队**：`1~6` 快选出击编队槽位（350ms 内连按居中聚焦）；`Shift+1~9` 保存快捷编组、`Alt+1~9` 召回编组并同步频道过滤。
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
