<div align="center">

<img src="docs/assets/readme/banner-scavenger.svg" alt="SCAVENGER — 9KM Airbase WebGL Tactical RTS" width="100%" />

<br />

![Three.js WebGL](https://img.shields.io/badge/Engine-Three.js_WebGL-0d0e13?style=for-the-badge&logo=threedotjs&logoColor=f0d372)
![Render Baseline](https://img.shields.io/badge/Render-540p_A1_Diorama-1a1e29?style=for-the-badge&labelColor=0d0e13&color=f0d372)
![Map Scale](https://img.shields.io/badge/Battlefield-9km_%C3%97_9km_Airbase-1a1e29?style=for-the-badge&labelColor=0d0e13&color=ffb800)
![Vehicles](https://img.shields.io/badge/Armory-129_Vehicles_+_14_Zombies-1a1e29?style=for-the-badge&labelColor=0d0e13&color=5cc8a1)
![UI Spec](https://img.shields.io/badge/UI%2FUX-Code_SSOT_V3.0-1a1e29?style=for-the-badge&labelColor=0d0e13&color=7fb3ff)
![Unified Port](https://img.shields.io/badge/Entry-127.0.0.1%3A8800-1a1e29?style=for-the-badge&labelColor=0d0e13&color=f0d372)

<p>
  <strong>基于 Three.js 构建的网页端 9km × 9km 现代陆空协同战术 RTS / 尸潮沙盘研发主干</strong><br />
  统一单端口 <code>127.0.0.1:8800</code> · 零前端打包构建 · 540p 冷硬微缩沙盘 3D × Code SSOT V3.0 原生高清双层 UI
</p>

[实机画廊](#-9km-实战主场景实机画廊) · [大厅与武器库](#-4a-作战大厅与-4b-全景沉浸武器库) · [百科与资料库](#-装备百科全书与双资料库生态) · [AI 协作看板](#-多-ai-agent-本地工作项看板) · [项目特色](#-项目核心特色) · [系统架构](#-系统架构与统一路由) · [项目结构](#-项目结构) · [快速启动](#-快速启动与校验)

</div>

---

## 🎯 项目概览

**Scavenger** 是一款面向桌面端浏览器（Chrome / Edge）的现代陆空协同战术即时战略（RTS / RTT）三维游戏与全栈工程项目。项目以 **9km × 9km Airbase 程序化大地图** 与 **540p A1 冷硬微缩沙盘（`stylized-540p-v1`）** 为视觉底座，集成 **129 型现代陆/旋翼/固定翼载具**、**14 款 GPU 合批丧尸万人尸海**、**V004 战区空运吊运与严格经济系统**、**双通道战争迷雾**、**写实爆炸 V3.0 与四层立体弹坑**、**PS5 DualSense WebHID 手柄深度联动** 以及 **多 AI Agent 协同研发工具链**，全部业务页面与研发台统一收口至唯一正式端口 **`http://127.0.0.1:8800/`**。

<div align="center">
  <img src="docs/assets/readme/play-hud-v006-b116a3.webp" alt="Scavenger 9km 实战主场景与 V006 制图仪表" width="100%" />
  <sub>▲ <b>9km 实战主场景 V006（<code>127.0.0.1:8800/play</code>）</b> 使用 540p A1 三维画布和原生高清 HUD。顶栏集中显示战区读数，左下兵牌编号对应数字键。按 <code>Esc</code> 打开<a href="docs/assets/readme/play-pause-v006-b116a3.webp">暂停转盘</a>，按 <code>B</code> 查看<a href="docs/assets/readme/play-reinforcement-v006-b116a3.webp">增援目录</a>。</sub>
</div>

---

## 🖼️ 9km 实战主场景实机画廊

以下画廊保留历次 `/play` 实机截图。当前界面见上方 V006 及[验收记录](docs/技术资料库/外部参考/REF-004-YHMX工业制图与机械导航拆解.md)。

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/play-airdrop-v004.webp" alt="V004 战区空运重构、旋翼双机吊运与 M18 信号烟柱" width="100%" />
      <br />
      <strong>🚁 V004 战区空运、双机吊运与三档理财侧栏</strong><br />
      <sub>桌面路线 A 左上双层发牌侧栏与 3 机真素模选运力浮盘（CH-47 双钩经济免运 / CH-53K 双机重吊 / V-22 倾转极速 28m 下洗），联动双机 V-22 柔索外挂吊运、<code>M18</code> 彩色信号烟柱信标、<code>G-11B</code> 伞降反推火箭、<code>C-17A</code> 整排空降与 <code>C-130J LAPES</code> 低空滑橇投放。</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/play-horde-combat.webp" alt="万人尸海攻防、写实爆炸 V3.0 与四层立体弹坑" width="100%" />
      <br />
      <strong>💥 万人尸海攻防、写实爆炸 V3.0 与立体弹坑</strong><br />
      <sub>14 款《断箭》丧尸流式归档 + 流场绕障与血海画布，接入 <code>ba-source-ssot-v1</code> 双向攻防、落点尸群高危预警、<code>8×8</code> 体积云写实爆炸 V3.0、四层复合微缩沙盘立体弹坑（POM 视差 + 碎沥青板 + 泥泞减速）与三层克制 3D 群声总线。</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/play-macro-sandbox.webp" alt="9km 宏观视距、双通道战争迷雾与外围黑曜石算力沙盘" width="100%" />
      <br />
      <strong>🗺️ 9km 宏观视距、战争迷雾与外围黑曜石算力沙盘</strong><br />
      <sub>四级 CDLOD 地形 + <code>.scvmap</code> HTTP 206 Range 流式加载与同锚点平滑交接。拉高视距可见固定翼窄走廊双通道战争迷雾（<code>fog-of-war-v1</code>）和外围黑曜石珠粒沙盘，按 <code>M</code> 展开 <code>P31</code> 磷光绿战术大雷达。</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/play-command-hud.webp" alt="Code SSOT V2.3 双层高清指挥：8 槽战术轮盘与单位详情卡" width="100%" />
      <br />
      <strong>🧭 双层原生高清指挥：8 槽战术轮盘与详情参数卡</strong><br />
      <sub>3D 场景锁定 <code>540p</code> 复古微缩像素质感，2D 航线/射程标绘、<code>Space</code> 连续八扇区战术轮盘、<code>I</code> 键《全战》风单位详情卡与全战兵牌独立运行于原生高清毛玻璃层；完整支持键鼠 RTS 微操与 PS5 DualSense / Xbox 双套手柄无缝热切换。</sub>
    </td>
  </tr>
</table>

---

## 🎬 4A 作战大厅与 4B 全景沉浸武器库

主入口采用 **Code SSOT V3.0（机械导航与控件弹力反馈）** 与 YHMX 工业制图布局，并将 **`/` 作战大厅**、**`/armory` 129 车武器库** 与 **`/codex` 装备百科** 打通闭环：

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="reports/首页双站全局精修-V017-79bfea02/机场首页1920.jpg" alt="Scavenger 4A 机场大厅与三维展件" width="100%" />
      <br />
      <strong>✈️ 4A 机场大厅 V017（<code>127.0.0.1:8800/</code>）</strong><br />
      <sub>两座植绒树景观沙盘各藏着四只丧尸。指向人偶滚轮放大，按 R 复位。底部切换空军基地与湖岸，左下查看战区总览，右下打开模型工具。左侧出击模式与武器库编队保持独立。</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/armory-v005-b116a3.webp" alt="Scavenger 4B 129 车全景沉浸机库武器库" width="100%" />
      <br />
      <strong>🛡️ 4B 129 车沉浸机库武器库（<code>127.0.0.1:8800/armory</code>）</strong><br />
      <sub>V005 纸白档案与三维展台。按 H 打开完整目录，滚动缩略图切换展件。保留「机库夜光 / 沙盘日光」双模 540p 展台、37 车机械部件演示、直达 <code>/codex</code> 的「装备百科」联动钮与 6 槽海报出击坞直通 <code>/play</code>。</sub>
    </td>
  </tr>
</table>

---

## 📖 装备百科全书与双资料库生态

项目围绕武器考据与图形/交互技术沉淀构建了同源双层资料库体系，玩家与 AI Agent 共用同一套可验证事实源：

<div align="center">
  <img src="docs/assets/readme/codex-v005-b116a3.webp" alt="Scavenger 百科全书取景器与胶片" width="100%" />
  <sub>▲ <b>军事装备百科全书（<code>127.0.0.1:8800/codex</code>）</b>：基于 <code>weapon-vault-v1</code>（<code>v0.3.0</code>）构建的图文读者层，已完整收录 <code>CH-53</code>、<code>CH-47</code>、<code>V-22</code> 与 <code>A-10</code> 家族档案，首页可横划选片、点击阅读，支持 <code>Ctrl+K</code> 全文检索、边缘旁注、暖纸印本切换与一键跳转 3D 武器库。</sub>
</div>

- **武器资料库与百科（`weapon-vault-v1`）**：轻量化图文索引位于 [docs/武器资料库/](docs/武器资料库/README.md)，挂载 `/codex`（玩家百科）与 `/dev/weapon-vault`（Agent 研究档案），并支持离线单文件 HTML 图鉴导出。
- **技术资料库（`tech-vault-v1`）**：汇聚可复用 GLSL Shader、微交互、性能优化与外部参考拆解，位于 [docs/技术资料库/](docs/技术资料库/README.md) 与 `/dev/tech-vault`（支持在线 GLSL 热编译与 540p 对比）。
- **多页响应式开发者测试面板（`dev-panel-v1`）**：默认关闭态零 DOM / 零定时器 / 零 DrawCall，按 `F8` / `Ctrl+\`` 懒加载唤醒，收口渲染、尸群、空运、经济与空战等全部后台实验调控。

---

## 🤖 多 AI Agent 本地工作项看板

项目内置独立运行的本地 / 局域网多 AI Agent 协作看板（专属端口 **`http://127.0.0.1:18800/`**，与 `8800` 游戏主服进程彻底隔离，零第三方依赖，基于 Python 3.11+ 标准库 + SQLite WAL + SSE），支持 **Code SSOT** 统一视觉与 **2 层父子工作项拆单与前置阻塞管理**：

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/workboard-18800-kanban.webp" alt="Scavenger 18800 工作任务看板主视图" width="100%" />
      <br />
      <strong>🧩 烟炭双金看板与推进态势</strong><br />
      <sub>只读复用 <code>/ui/*</code> 唯一设计令牌与秃鹫品牌图标；左侧推进态势卡实时快筛待审 / 待测 / 冲突项，8 列人机双闸门自动折叠空列且支持跨列拖拽流转，聚合父单进度、子单父标与前置阻塞状态。</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/readme/workboard-18800-drawer.webp" alt="Scavenger 18800 工作项双栏详情抽屉与父子拆单" width="100%" />
      <br />
      <strong>🗂️ 双栏详情抽屉、2 层父子拆单与前置阻塞</strong><br />
      <sub>左主栏专注需求（What）、方案（Plan）、子工作项列表与模块上下文包；右 <code>276px</code> 固定属性栏统一维护 2 层防成环父子约束、前置阻塞（<code>blocked_by</code>）、AI 执行槽位、Worktree 分支与作用域路径。</sub>
    </td>
  </tr>
</table>

- **多视图与人机双闸门**：支持看板 / 列表一键切换、四向分组与 5 类建单模板；配套 CLI（`看板工具.py`）与项目技能（`workboard-item-create` / `workboard-item-exec`），自动扫描并行 Agent 作用域路径冲突。
- **单人 / 局域网双模式**：本机默认 `127.0.0.1:18800` 免登录，一键 `--lan` 切换局域网成员 PIN + Agent Token 鉴权；详细说明见 [src/工作项看板/](src/工作项看板/README.md) 与 [scripts/工作项看板/](scripts/工作项看板/README.md)。

---

## ✨ 项目核心特色

| 维度 | 核心亮点 | 代码单源 / 规范文档 |
| --- | --- | --- |
| **🎨 540p A1 微缩沙盘** | 锁定 `stylized-540p-v1` / `a1-tactical-diorama-v2`（`full` 全屏自适应 + `16:9 960×540` / `21:9 1280×540` Hor+），结合 `HalfFloat MSAA 2×` HDR Bloom、`TacticalDioramaGradePass` 冷影暖阳立体调色与按需远景移轴景深；HUD 与标绘保持原生高清层。 | [渲染基线.mjs](src/程序化地图/渲染基线.mjs) · [渲染基线规范](docs/渲染风格与分辨率基线规范.md) |
| **🌍 9km 地图与算力沙盘** | 四级 CDLOD 地形、`2m` 主高度场 + 81 处立体双层补丁、Web Worker 异步解码、`.scvmap` HTTP 206 Range 流式加载、同锚点实体无缝交接，以及外围程序化黑曜石珠粒与 `96×96` 候选浮球网格。 | [src/程序化地图/](src/程序化地图/README.md) · [外围算力沙盘.mjs](src/程序化地图/外围算力沙盘.mjs) |
| **🚁 129 车与 V004 空运** | 129 型现代陆空载具流式 `.scvveh` 归档 + 37 车机械枢轴与全车指示灯/旋翼模糊盘；V004 战区空运三档理财（CH-47 双钩 / CH-53K / V-22 倾转）、C-17A 整排空降、C-130J LAPES/补给/诱饵、M18 信号烟柱与严格战区经济。 | [src/程序化载具/](src/程序化载具/README.md) · [空运与经济计划](docs/地图与载具/战区空运重构与严格经济系统-实施计划.md) |
| **🧟 万人尸海与立体弹坑** | 14 款《断箭》丧尸流式归档与 GPU 合批渲染、斜向流场绕障与血海画布、双向攻防与三层克制 3D 群声；搭配四层复合微缩沙盘立体弹坑（POM 视差 + 碎沥青板 + 泥泞减速）与写实爆炸 V3.0。 | [src/程序化丧尸/](src/程序化丧尸/README.md) · [立体弹坑系统.mjs](src/程序化地图/立体弹坑系统.mjs) |
| **🎮 双模手柄与 V3.0 UI** | **Code SSOT V3.0**（纸白、墨黑、信号黄与机械导航），L1/L2 两级毛玻璃与 `/ui-spec` 活体台；完整支持 **PS5 DualSense WebHID**（扳机/触控板/声光电/陀螺仪）与 **Xbox** 双套矢量键标闭环。 | [src/界面规范/](src/界面规范/README.md) · [全局UI-UX规范](docs/全局UI-UX规范.md) |
| **🔊 战场物理声学总线** | 通用物理声学传播总线（近/中/远三档分桶、对数声速延迟、重爆超压闪避、固定翼多普勒）+ 方案 A 实录重装机械混编空运声学状态机（`MAX_TRANSPORT_ENGINE_VOICES=3`、涡轴/倾转/接地/双钩脱钩音效）。 | [载具空间音效.mjs](src/程序化地图/载具空间音效.mjs) · [空运声学模块.mjs](src/程序化地图/空运声学模块.mjs) |
| **📖 双资料库与百科全书** | `weapon-vault-v1`（`/codex` 玩家图文百科 + `/dev/weapon-vault` Agent 研究档案）与 `tech-vault-v1`（`/dev/tech-vault` 15 项 Shader/交互/性能配方库），保持玩家展示与研发考据同源同步。 | [src/百科全书/](src/百科全书/README.md) · [src/技术资料库/](src/技术资料库/README.md) |
| **🤖 AI 看板与 ESM 门禁** | 独立 `18800` 工作项看板（SQLite WAL + SSE + 2 层父子拆单与冲突雷达）、每日开发可视化看板、`dev-panel-v1`（`F8` 调试面板）与 `frontend-arch-v1` 零环依赖/行数水位门禁。 | [前端架构规范](docs/前端代码与模块架构规范.md) · [每日开发看板](reports/开发日志/每日开发看板.html) |

---

## 🏗️ 系统架构与统一路由

全项目所有游戏视图、百科与研发调试工具均收敛至单一正式端口 **`127.0.0.1:8800`**，研发任务协作则独立运行于 **`127.0.0.1:18800`**：

```mermaid
flowchart LR
    CMD["启动Scavenger.cmd\n唯一主服务 127.0.0.1:8800"]
    CMD --> Lobby["/ 作战大厅 (4A)\n机场展台 · 编队与入口"]
    CMD --> Armory["/armory 武器库 (4B)\n129 车沉浸机库 · 图鉴"]
    CMD --> Play["/play 9km 实战 (4C)\n540p 战场 · 空运 · 尸潮"]
    CMD --> Codex["/codex 装备百科\n图文考据 · 3D 联动"]
    CMD --> Editor["/editor · /air-lab · /horde-lab\n地图编辑 · 试飞 · 尸群实验室"]
    CMD --> UiSpec["/ui-spec · /settings\nSSOT V3.0 · DualSense 诊断"]
    CMD --> Dev["/dev/* 研发工作台\nairdrop/zombies/tech/weapon-vault"]

    BoardCMD["启动工作任务看板.cmd\n协作服务 127.0.0.1:18800"] --> Kanban["多 AI Agent 任务看板\n父子拆单 · 前置阻塞 · 冲突雷达"]
```

---

## 📂 项目结构

```text
Scavenger/
├─ 启动Scavenger.cmd                 # 全项目唯一正式主服务一键入口 (127.0.0.1:8800)
├─ 启动工作任务看板.cmd               # 独立多 AI Agent 协作看板一键入口 (127.0.0.1:18800)
├─ AGENTS.md                         # 项目协作规则、跨会话保护与全仓质量门禁总纲
├─ src/                              # 正式运行时与前端核心源码（原生 ES Modules，零构建）
│  ├─ 主入口/                        # 4A 作战大厅 (/)、4B 沉浸机库武器库 (/armory)、/settings
│  ├─ 程序化地图/                    # 4C 9km 实战总线（18 子模块）、渲染基线、V004 空运/经济、迷雾、尸群、弹坑与爆炸
│  ├─ 程序化载具/ & 程序化丧尸/      # 129 车 .scvveh 与 14 款丧尸流式加载、风格化材质与检视台
│  ├─ 交互系统/                      # RTS/RTT 键鼠仲裁、编组队列、8 槽轮盘、高清标绘与 DualSense WebHID 驱动
│  ├─ 界面规范/                      # Code SSOT V3.0 令牌、8 子模块控件、共享系统设置、矢量剪影与 /ui-spec 台
│  ├─ 百科全书/ & 武器资料库/ & 技术资料库/  # /codex、/dev/weapon-vault 与 /dev/tech-vault 前台模块
│  ├─ 调试面板/                      # dev-panel-v1 多页响应式开发者测试面板（F8 / Ctrl+` 按需懒加载）
│  ├─ 工作项看板/                    # 18800 多 Agent 协作看板前端（2 层父子拆单 · 前置阻塞）
│  └─ 资料库 / 音效索引 / 战术演训 / 原作群尸 / 载具靶场 / ...   # 研发资产工具台与只读对照区
├─ scripts/                          # Python 主服务、双浏览器验收、资产离线编译流水线与结构门禁
│  ├─ 启动主服务.py                  # 127.0.0.1:8800 统一路由与 HTTP 206 Range / Gzip 分发服务
│  ├─ 验证主服务全链路.py            # Chrome / Edge 双浏览器全路由端到端验收
│  ├─ 检查项目结构.py / 检查代码规范.py / 检查报告.py  # 目录边界、三大 SSOT 与 frontend-arch-v1 门禁
│  ├─ 程序化地图/ & 程序化载具/ & 程序化丧尸/  # 地图/载具/丧尸离线编译、空运经济与尸群攻防验收脚本
│  ├─ 武器资料库/ & 工作项看板/ & 维护清理/    # 离线图鉴导出、18800 看板校验与安全版本退役工具
│  └─ 断箭/ / 资源库/ / 资源优化/    # 资产解析、统一库查询与压缩归档工具
├─ docs/                             # 正式策划、规范（UI/渲染/数值/架构/面板）、武器与技术资料库、界面预览
├─ reports/                          # 离线自包含 HTML 验证报告、武器离线图鉴与每日开发看板
├─ research/                         # 来源台账、观察记录与核验元数据（不作为运行时依赖）
├─ public/assets/                    # 内置可玩运行资产包（9km 地图 B4、129 车 V3、14 丧尸、音效与特效图集）
├─ .agents/skills/                   # 项目级 AI 技能（fixed-wing-design、workboard-item-*、daily-dev-log）
└─ local-data/  (Git 忽略)           # 本机原始大体积提取批次、离线重编工程、高清档案与运行缓存
```

完整源码与工具索引见 [docs/apps-code-map.md](docs/apps-code-map.md)。

---

## 🚀 快速启动与校验

### 1. 一键启动主服务（推荐）
双击根目录 [启动Scavenger.cmd](启动Scavenger.cmd)，或在终端运行：

```powershell
# 启动唯一正式主服务并自动打开浏览器（http://127.0.0.1:8800/）
python -X utf8 -B scripts/启动主服务.py --open

# 可选：直达指定路由（play / armory / codex / editor / air-lab / airdrop-lab / horde-lab / ui-spec / settings）
python -X utf8 -B scripts/启动主服务.py play --open

# 启动独立多 AI Agent 本地工作项看板（http://127.0.0.1:18800/，可追加 --lan 开启局域网模式）
.\启动工作任务看板.cmd
python -X utf8 -B scripts/工作项看板/启动看板服务.py serve --open --panel
```

> **开箱即玩说明**：仓库 `public/assets/` 已内置完整可玩运行时资产（9km 地图 B4 归档 `72.9 MiB`、129 车 V3 流式归档与兵牌 `82.2 MiB`、14 款丧尸与广告牌 `10.0 MiB`、精简 Three.js 0.187.0、67 个原样音频与爆炸体积云图集，详见[运行资产清单](public/assets/runtime-assets-manifest.json)）。仅需 **Python 3.11+**（零 `npm install`、零前端构建），`git clone` 后直接运行上方命令即可完整体验 `/play`、`/armory`、`/codex`、`/editor`、`/settings`、`/ui-spec` 与全部 `/dev/*` 试验台；主服务默认优先读取 `local-data/` 研发产物，缺失时自动回退 `public/assets/`（可用 `--assets-source public` 强制纯净模式）。如需参与离线大地图/载具重编，再参阅 [多人协作方案](docs/多人协作方案.md)。

历史大厅视频只在原验收环境中留存，Git 不分发该文件。复核制图终端 V009 的旧视频链接需要原凭证，当前大厅不加载它。

### 2. 日常结构门禁与验收命令

```powershell
# 全仓目录边界、相对链接与 UI/渲染/数值/资料库全套 SSOT 防漂移门禁
python -X utf8 -B scripts/检查项目结构.py

# frontend-arch-v1 原生 ESM 模块粒度、零环依赖与行数水位基线门禁
python -X utf8 -B scripts/检查代码规范.py

# 规范检查正反例，使用内存样例，不写回行数基线
python -X utf8 -B scripts/验证规范检查.py

# 跨机交接提示。Git 不在 PATH 时通过 --git 指定本机 Git 可执行文件
python -X utf8 -B scripts/检查协作交接.py

# RESTAND 专题报告完整性检查
python -X utf8 -B scripts/检查报告.py

# Chrome / Edge 双浏览器 8800 主服务全链路验收（含 4A / 4B / 4C / 编辑器 / UI 规范台）
python -X utf8 -B scripts/验证主服务全链路.py

# 18800 工作项看板闭环验证（含父子拆单、前置阻塞与前端门禁）
python -X utf8 -B scripts/工作项看板/验证看板闭环.py

# 本地存储轻量化只读防堆积体检
python -X utf8 -B scripts/维护清理/清理工具.py audit --no-write
```

---

## 📚 文档导航与历史归档

| 主题 | 核心入口 |
| --- | --- |
| **策划与开发总览** | [文档阅读导航](docs/README.md) · [大地图肃清-正式策划书](docs/大地图肃清-正式策划书.md) · [开发目标与人工验收](docs/大地图肃清-开发目标与人工验收.md) · [项目简报 V003](reports/大地图肃清/大地图肃清项目介绍-V003-01a1e39c/大地图肃清-项目介绍.html) |
| **核心工程规范（SSOT）** | [单端口整合与正式开发规范](docs/单端口整合与正式开发规范-实施计划.md) · [全局UI-UX规范 V3.0](docs/全局UI-UX规范.md) · [渲染风格与分辨率基线规范](docs/渲染风格与分辨率基线规范.md) · [数值基底与全局倍率规范](docs/地图与载具/数值基底与全局倍率规范.md) · [前端架构规范](docs/前端代码与模块架构规范.md) · [开发者测试面板规范](docs/开发者测试面板规范.md) |
| **制图终端 V009** | 工程师于 2026-12-15 确认 V009 通过，YHMX 全局界面重构 P8 结项。保留验收前冻结的[技术报告与截图](reports/制图终端-V009-b116a3/验收记录.md)和[文件摘要](reports/制图终端-V009-b116a3/文件摘要.json)。 |
| **资料库与协作维护** | [武器资料库](docs/武器资料库/README.md) · [技术资料库](docs/技术资料库/README.md) · [项目结构与开发约定](docs/项目结构与开发约定.md) · [网页端性能优化实施计划](docs/网页端性能优化-实施计划.md) · [版本退役与缓存清理规则](docs/版本退役与缓存清理规则.md) · [脚本维护说明](scripts/脚本维护说明.md) |

<details>
<summary>🗂️ 展开历史阶段、早期试验端口（8767–8814）与资料提取归档说明</summary>

- 原根 `README.md` 中的早期试验端口（`8767`/`8768`/`8769`/`8780`/`8781`/`8784`/`8794`/`8797`/`8798`/`8809–8814`）、历史批次验收边界、十三款丧尸分享包与 `BA-26273833-001`–`009` 音频/模型提取记录已无损归档至 **[docs/历史里程碑与原型归档.md](docs/历史里程碑与原型归档.md)**。
- 资产与性能专题报告仍保留在 [reports/](reports/报告维护说明.md) 目录中，包括 [程序化大地图验证报告](reports/程序化地图/程序化大地图重建与平滑过渡验证报告-V001.md)、[程序化载具验收报告](reports/程序化载具/程序化载具优化与视觉验收报告-V001.md)、[RESTAND 玩法交互研究](reports/RESTAND玩法交互研究.html) 与 [每日开发看板](reports/开发日志/每日开发看板.html)。

</details>
