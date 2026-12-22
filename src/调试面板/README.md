# 多页响应式开发者测试面板（`src/调试面板/`）

F8 面板采用直边、可拖动的纸白标题栏和编号分组。视觉变化仅位于按需加载的面板样式内，保留原有键盘、分页、拖动与关闭流程。 见[工作台与调试面板](../../docs/全局UI-UX规范.md#工作台与调试面板)。

在 `/play` 按 F8，打开「载具与空战」底部的「4Hz 载具与特效遥测」。无线电的当前语句、队列长度、增益与最近处理结果取自 `__SCV_MAP__.getRadioState()`。逐项操作见[首轮实战验收](../../docs/音效与渲染/战场无线电首轮-实战验收.md)。

“经济与增援”页按[全局 UI 文案规范](../../docs/全局UI文案规范.md)区分累计击杀和剩余奖励。先模拟击杀 250 个目标，再模拟战败，可核对结算并重新开局。

本目录承接 `SCAV-40` 全站通用、默认零开销、按需懒加载的多页响应式开发者测试面板，遵循 [开发者测试面板规范](../../docs/开发者测试面板规范.md) 与 [全局 UI/UX 规范（Code SSOT V3.0）](../../docs/全局UI-UX规范.md)。

## 文件清单与职责

| 文件 | 职责 |
| --- | --- |
| [引导入口.mjs](引导入口.mjs) | 常驻极轻引导器（关闭态零 DOM / 零样式注入 / 零定时器 / 零 DrawCall）；监听 `F8` 与 `Ctrl+\``，接入 `createEscStack()`，`?dev=1` 时自动展开并挂载顶栏极简 `DEV` 徽标；暴露 `window.__SCV_DEV_PANEL__` |
| [注册表与契约.mjs](注册表与契约.mjs) | 零 DOM 纯规则分页注册表（`registerDevTab` / `unregisterDevTab` / `listDevTabs` / `resolveDevPanelLayout`），强制校验 `persistent` 与 `experimental`（必填 `ownerTask`）生命周期契约 |
| [标准积木.mjs](标准积木.mjs) | 5 类 Code SSOT V3.0 合规积木工厂（场景一键卡、`.ui-toggle` 开关、`.ui-range` 滑块/步进、`.ui-select` 定制下拉、4Hz 局部刷新遥测网格） |
| [面板外壳.mjs](面板外壳.mjs) | 懒加载响应式外壳（`wide / medium / compact` 三档自动切换 + 标题栏自由拖拽停靠/边界夹紧/双击与按钮一键复位 + 折叠胶囊 + 单分页 `try/catch` 故障隔离 + 一键复制诊断快照 JSON）；关闭时彻底销毁面板 DOM 与 4Hz 定时器 |
| [面板样式.css](面板样式.css) | 消费 `/ui/令牌.css` 与 `/ui/组件.css`，禁用 `backdrop-filter`、禁用容器 `transform: scale()`、锁定 `--ui-z-drawer`（`300`） |
| [默认分页装配.mjs](默认分页装配.mjs) | 首批 6 个核心 `persistent` 分页与 `/dev/airdrop-lab` 3 个专属空运审核调优分页统一装配入口 |
| [分页/尸群攻防页.mjs](分页/尸群攻防页.mjs) | 对接 `window.__SCV_HORDE__`（200/500/1000 尸潮、引怪、试爆、迷雾透视覆盖、预算/尸体/残骸调节、4Hz 遥测） |
| [分页/载具空战页.mjs](分页/载具空战页.mjs) | 对接 `window.__SCV_MAP__` 与 `window.__SCV_HORDE__`、`window.__SCV_VEHICLE_LIGHTS__`（129 车快速部署、默认编队复位、战损、燃油、4 档曳光、**`SCAV-129` 全库载具指示灯策略 `on/blackout`**、重爆与 PiP；SCAV-105/107 战区空运投送二期 9 组场景验测卡含 `CH-47F 双钩外挂` 与直达 `/dev/airdrop-lab?dev=1`、5/10 并发、5 档分机型余量、信标/吊索、空运引擎声部 `x/3` 及二期三路音效/下洗遥测；`/air-lab` 物理隔离提示） |
| [分页/空运导演台页.mjs](分页/空运导演台页.mjs) | `SCAV-107` `/dev/airdrop-lab` 专属（`routes: ['airdrop-lab']`）：对接 `window.__SCV_AIRDROP_LAB__`（6 机型编排与双变体/连投、5 机齐飞、时间倍率/单帧/三段快进、V-22 带载与制动角度提示、6 档审核镜头、3D 样条/高度标尺/空间音效开关与 4Hz 遥测） |
| [分页/空运飞行调优页.mjs](分页/空运飞行调优页.mjs) | `SCAV-107` `/dev/airdrop-lab` 专属（`routes: ['airdrop-lab']`）：按构型实时调节巡航与高度、俯仰姿态、旋翼转速与模糊圆盘、V-22 进离场倾转速率及压坡/甩尾拐头返航曲线（含强制左/右转） |
| [分页/空运投放视效页.mjs](分页/空运投放视效页.mjs) | `SCAV-107` `/dev/airdrop-lab` 专属（`routes: ['airdrop-lab']`）：按构型调节吊索长度/双钩间距/钟摆阻尼、MH-47G 尾跳板时序与尘浪、伞降风场/下洗/信标覆写，支持一键导出 Diff JSON 与还原默认基线 |
| [分页/迷雾态势页.mjs](分页/迷雾态势页.mjs) | 对接 `window.__SCV_MAP__` 迷雾与小地图 API（迷雾开关、镜头中心探针、1/3/9km 缩放、双态雷达主题） |
| [分页/渲染性能页.mjs](分页/渲染性能页.mjs) | 对接 `window.__SCV_MAP__` 与 `window.__SCV_VEHICLE_LIGHTS__`，从运行基线读取画幅规格，提供外围沙盘配色、浮球、休眠与边缘演示，以及载具指示灯策略、Bloom、热浪、DoF、草丛和性能遥测 |
| [分页/输入与玩法扩展页.mjs](分页/输入与玩法扩展页.mjs) | 对接 `window.__SCV_INTERACTION__` / `__SCV_DUALSENSE_LINK__` / `__SCV_APP__` 及 `SCAV-1/2` 玩法扩展槽 |
| [分页/经济与增援页.mjs](分页/经济与增援页.mjs) | `SCAV-114`（`E3A`）持久化经济沙盒页：对接 `window.__SCV_ECONOMY__` 与 `window.__SCV_MAP__`（无限点数开关、`+1000`/解锁三区池/击杀赏金/安全撤离退费/死局复盘验证与 4Hz 战区严格经济遥测） |

## 约束红线

- 严禁在主页面脚本内堆砌零散调试按钮或提前 `import('./面板外壳.mjs')`；
- 严禁在面板业务分页中直接访问未公开内部对象或使用原生 `<select>`；
- 所有临时实验分页（`lifecycle: 'experimental'`）必须声明 `ownerTask`，并在对应工作项结单前清理或正式转正为 `persistent`。
