# 多页响应式开发者测试面板（`src/调试面板/`）

本目录承接 `SCAV-40` 全站通用、默认零开销、按需懒加载的多页响应式开发者测试面板，遵循 [开发者测试面板规范](../../docs/开发者测试面板规范.md) 与 [全局 UI/UX 规范（Code SSOT V2.2）](../../docs/全局UI-UX规范.md)。

## 文件清单与职责

| 文件 | 职责 |
| --- | --- |
| [引导入口.mjs](引导入口.mjs) | 常驻极轻引导器（关闭态零 DOM / 零样式注入 / 零定时器 / 零 DrawCall）；监听 `F8` 与 `Ctrl+\``，接入 `createEscStack()`，`?dev=1` 时自动展开并挂载顶栏极简 `DEV` 徽标；暴露 `window.__SCV_DEV_PANEL__` |
| [注册表与契约.mjs](注册表与契约.mjs) | 零 DOM 纯规则分页注册表（`registerDevTab` / `unregisterDevTab` / `listDevTabs` / `resolveDevPanelLayout`），强制校验 `persistent` 与 `experimental`（必填 `ownerTask`）生命周期契约 |
| [标准积木.mjs](标准积木.mjs) | 5 类 Code SSOT V2.2 合规积木工厂（场景一键卡、`.ui-toggle` 开关、`.ui-range` 滑块/步进、`.ui-select` 定制下拉、4Hz 局部刷新遥测网格） |
| [面板外壳.mjs](面板外壳.mjs) | 懒加载响应式外壳（`wide / medium / compact` 三档自动切换 + 标题栏自由拖拽停靠/边界夹紧/双击与按钮一键复位 + 折叠胶囊 + 单分页 `try/catch` 故障隔离 + 一键复制诊断快照 JSON）；关闭时彻底销毁面板 DOM 与 4Hz 定时器 |
| [面板样式.css](面板样式.css) | 消费 `/ui/令牌.css` 与 `/ui/组件.css`，禁用 `backdrop-filter`、禁用容器 `transform: scale()`、锁定 `--ui-z-drawer`（`300`） |
| [默认分页装配.mjs](默认分页装配.mjs) | 首批 5 个核心 `persistent` 分页统一装配入口 |
| [分页/尸群攻防页.mjs](分页/尸群攻防页.mjs) | 对接 `window.__SCV_HORDE__`（200/500/1000 尸潮、引怪、试爆、迷雾透视覆盖、预算/尸体/残骸调节、4Hz 遥测） |
| [分页/载具空战页.mjs](分页/载具空战页.mjs) | 对接 `window.__SCV_MAP__` 与 `window.__SCV_HORDE__`（129 车快速部署、默认编队复位、战损、燃油、4 档曳光、重爆与 PiP；`/air-lab` 物理隔离提示） |
| [分页/迷雾态势页.mjs](分页/迷雾态势页.mjs) | 对接 `window.__SCV_MAP__` 迷雾与小地图 API（迷雾开关、镜头中心探针、1/3/9km 缩放、双态雷达主题） |
| [分页/渲染性能页.mjs](分页/渲染性能页.mjs) | 对接 `window.__SCV_MAP__`（680p 16:9/21:9/自适应画幅、Bloom/热浪/DoF/草丛、FPS/P95/DrawCalls/GPU 估算） |
| [分页/输入与玩法扩展页.mjs](分页/输入与玩法扩展页.mjs) | 对接 `window.__SCV_INTERACTION__` / `__SCV_DUALSENSE_LINK__` / `__SCV_APP__` 及 `SCAV-1/2` 玩法扩展槽 |

## 约束红线

- 严禁在主页面脚本内堆砌零散调试按钮或提前 `import('./面板外壳.mjs')`；
- 严禁在面板业务分页中直接访问未公开内部对象或使用原生 `<select>`；
- 所有临时实验分页（`lifecycle: 'experimental'`）必须声明 `ownerTask`，并在对应工作项结单前清理或正式转正为 `persistent`。
