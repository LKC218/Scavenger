# Scavenger 正式游戏统一主入口

本模块是全项目唯一正式入口 `http://127.0.0.1:8800/`（与 `/armory`、`/settings`）的前端应用壳，消费唯一全局 UI/UX 代码单源 [界面规范](../界面规范/README.md)（Code SSOT V2.3 · M2 物理弹力流体动效，路由 `/ui/*`）与唯一渲染基线 [渲染基线.mjs](../程序化地图/渲染基线.mjs)（`stylized-680p-v1`）。

## 文件职责

| 文件 | 职责说明 |
| --- | --- |
| [index.html](index.html) | 正式主壳页面骨架（`/` 4A 作战大厅 **V3.1 极净无框电影版**：共享 `#shell-optical-backdrop` 全屏 WebGL2 18 柱液态长虹棱镜玻璃画布、左侧无框电影渐隐暗幕指挥刃含 Hero 标题、FLIP 滑动模式器与极净无副标双轨滚轮文字导航（含「百科全书」`/codex` 入口）、出击快门转场遮罩，以及左下弹窗收折的 12 项研发/测试工作台含 `/dev/weapon-vault` 研究档案，右半屏 100% 释放为纯净动态舞台；`/armory` 4B 129 车武器库 **方案 A 电影指挥刃无框沉浸机库 + 方案 B 双列立绘图鉴**：全视口零黑边 540p 默认机库夜光与沙盘日光双模展台、顶部无框轻浮层导航（接入 `/ui/组件.css` 方案 B `.ui-back-home` 返回键、`/codex` 百科入口并去除冗余品牌盾标）、左渐隐暗幕 `348px` 双列立绘图鉴目录刃（支持二级兵种微胶囊快筛、6 档排序与 `★ 编队` 开关）、右渐隐暗幕高可读无框战术档案刃（Hero 造价提级、`.ui-vd-card--dossier` 无框档案、按当前载具动态显隐的「装备百科」直达钮与克制型编队切换钮）、底部极细微控条 + 横向 6 槽立绘出击坞，支持 `?unit=<slug>` 深链与 `H/L/1~3/Enter` 快捷键；`/settings` **方案 A 全站共享系统设置双刃宿主**：复用共享光学底幕与柔暗帷幕，由 [系统设置面板.mjs](../界面规范/系统设置面板.mjs)（`.ui-settings-shell`）1:1 动态挂载无框轻浮层导航（含 `/codex` 切页）、4 模块 15 项偏好透底行、贴右渐隐暗幕实时预览刃及 DualSense 五态诊断，与 `/play` 战局暂停设置单源同构） |
| [主入口.css](主入口.css) | 正式主壳页面布局样式表，严格仅引用 `/ui/令牌.css` 与 `/ui/组件.css` 语义变量和组件类（含 `.ui-back-home`、`.ui-dev-modal`、`.ui-settings-shell`）；含 `/` 与 `/settings` 共享 `#shell-optical-backdrop` 与 `.shell-optical-veil.is-settings-veil` 柔暗帷幕、V3 极净电影主菜单无框暗幕、FLIP 滑动模式器、双轨滚轮文字、鼠标径向高光、出击快门转场、`/armory` 方案 A 无框沉浸机库双指挥刃（方案 B 双列立绘图鉴网格 `.armory-grid-card`、二级兵种快筛与右侧无框档案 Hero 及 `.armory-codex-btn`）与 6 槽立绘出击坞（系统设置双刃工作区与 DualSense 诊断卡样式已上收至 `/ui/组件.css` 第 15 节 `.ui-settings-shell`） |
| [百科入口联动.mjs](百科入口联动.mjs) | 懒加载 `/weapon-vault-docs/索引.json` 建立 `scavengerUnitIds -> /codex/<slug>` 映射，为 `/armory` 右刃按选定载具动态同步「装备百科」按钮（无关联条目时自动隐藏，支持请求失效静默降级） |
| [主菜单光学背景.mjs](主菜单光学背景.mjs) | `/` 与 `/settings` 共享 WebGL2 光学背景引擎（V3.1 工程师锁定方案 B：4-Pass Dual-Kawase 金字塔 + 全屏 18 柱竖向长虹液态棱镜玻璃 + 烟炭双金液态丝绸与 A-10C 20s 实机循环视频 `V003` 双源融合 + 抑制荧光绿物理微色散 + 柱面菲涅尔棱边高光 + 左侧阅读安全衰减、鼠标清晰透视窗与首尾无缝循环淡化，`refract: 0.05` / `liquid: 0.4` / `ascii: 0`；以 `战区实景底图.jpg` 零黑屏兜底；`/armory` 自动隐藏停帧，`/settings` 在减动效档位下自动暂停） |
| [战区实景底图.jpg](战区实景底图.jpg) | `/` 与 `/settings` 共享光学底幕的零黑屏兜底与无 WebGL2 降级实景底图（源自 9km Airbase 540p 无 HUD 实景采集） |
| [武器库沙盘环境.mjs](武器库沙盘环境.mjs) | 武器库 3D 展台环境模块（默认微冷深烟炭「机库夜光」高反差棚拍模式，一键可切与 4C 9km 战场同源的「沙盘日光」风格：天蓝暖米梯度天空球、远距柔雾、混凝土停机坪、远景拱形机库/油桶栈板/松树丛及动态阴影视锥收紧） |
| [主入口.mjs](主入口.mjs) | 路由同步（`pushState` / `popstate` 含 `?unit=<slug>`、`.is-lobby` / `.is-armory` / `.is-settings` 全屏无框态与 `syncSharedOpticalBackdrop` 共享底幕/停帧联动）、主菜单 V3.1 入场解码/FLIP 模式切换与快门出击（出击 `/play` 与 `/editor` 时写入 `sessionStorage('scv.boot.handoff')` 与 `#0d0e13` 加载帷幕无缝交接）、研发工作台模态窗与 LIFO `ESC` 栈（仅 `/armory` 支持 `ESC` 直返大厅，`/settings` 保留 `ESC` 收起弹窗/下拉框并委托共享 `mountSystemSettingsPanel` 管理 `R` 重置与 4 模块交互）、全区共享 `createFocusNavigator` 手柄导航与 `L1/R1` 切页、540p `full` 满幅 Three.js + `ProceduralVehicleLoader` 流式 3D 武器库展台（双列 3/4 银白微浮雕单图集图鉴 `ensurePortraitAtlasLoaded` / `createVehiclePortraitEl`、二级兵种快筛、6 档排序、原地选态同步与自动滚入视口、高可读 `.ui-vd-card--dossier` 档案与复用单源 `resolveVehicleKindFromRecord`），并将 `/settings` 页面构建与 DualSense 五态诊断统一委托至 `mountSystemSettingsPanel` |

## 约束边界

- 严禁在本模块内部使用原生 `<select>`、重定义 `--ui-ch-*`/`--ui-state-*`、硬编码载具剪影路径或使用容器 `transform: scale()`；
- 全部分发资产通过唯一主服务 [启动主服务.py](../../scripts/启动主服务.py) 同源路由加载。
