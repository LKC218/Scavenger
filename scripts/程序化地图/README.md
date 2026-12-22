# 程序化大地图构建、打包与验证工具

验证实战HUD.py 在 8800 的 /play 检查 V3.0 直边仪表条、四处制图面板与其余玻璃浮层，并复查三档尺码和双画幅。

本目录维护程序化大地图重建（路线 B，V001）从 B0 基线冻结、B1 地形与道路构建、B2 立体植被与草丛生成、B3 模块化建筑库与增量编译、B4 `.scvmap` Range 单包归档到 B5 双浏览器全矩阵实测的完整离线与验证工具链。

## 脚本清单与职责

| 脚本 | 阶段 | 输入与依赖 | 行为与输出 |
| --- | --- | --- | --- |
| [制作战场无线电.py](制作战场无线电.py) | 离线混音 | Python 3.11+、NumPy、SciPy、仓内无线电音频库 | 只读校验干声、规范与混音参数，复用 `scavenger-synth-v2` 权威波形生成 `v002` 运行包。支持 `--version v001\|v002` 与 `--check` 只读复算，`--library` 可显式指定外部库根目录 |
| [验证战场无线电.mjs](验证战场无线电.mjs) | 运行验收 | Node.js 22、运行清单、WAV 与 `电台混音引擎.mjs` | 校验 `v002` 十二句与 `v001` 冻结基线、`applySosFiltFilt` 3 阶 SOS 零相位带通、调度、合报、告警、取消和异常恢复，见[实战验收](../../docs/音效与渲染/战场无线电首轮-实战验收.md) |
| [冻结基线.py](冻结基线.py) | B0 | Python 标准库；只读核验源全图高度、实例分页、植被图集与 G01 载具资产 | 输出 `B0-基线冻结/基线凭证.json`，确认既有端口与 `revision 7` 零改动 |
| [构建地形与道路.py](构建地形与道路.py) | B1 | Python、`numpy`、`Pillow`；源 BVH 高度页、Splat 控制图与全图表面 | 生成 `height-2m.scvh`、`multilayer-patches.scvp`、`splat-control.scvs`、材质图集与道路水面 GLB（合计 `33.271 MiB <= 35 MiB`） |
| [验证地形与道路.py](验证地形与道路.py) | B1 | Node.js、Playwright、可见 Chrome | 核验 60,237 点高度与多层支撑零状态不匹配、81 处连续射线误差 `<= 0.01m` 及双分辨率 60 FPS 门限 |
| [构建植被与草丛.py](构建植被与草丛.py) | B2 | Python、`numpy`、`Pillow` | 生成 8 种层叠松枝云杉/多球心碎叶阔叶树与野灌木 GLB（KTX2 编码前 4 轮透明边缘 Color Dilation 防黑渗）、8 种全不透明实心微缩中景代理 GLB、10m 精准实心 3D 远景集群林冠壳（硬抠除建筑占地）、草丛图集与 343,234 棵树空间索引（合计 `4.495 MiB <= 12 MiB`） |
| [验证植被与草丛.py](验证植被与草丛.py) | B2 | Playwright、可见 Chrome | 核验五方向 + 48° 俯角实时阴影联系表、近景 `>= 1,500` 棵 3D 树 + 12,000 簇 GPU 草丛、500m–9000m 林冠连续性与双分辨率帧率 |
| [构建模块化建筑与场景.py](构建模块化建筑与场景.py) | B3 | Python、`numpy`、Blender 5.2 后台、Node `gltf-transform`（Meshopt + 量化） | 构建 125 种近/远景模块化建筑库（支持双插槽替换；烘焙负行列式/非均匀节点变换、修正正面绕序及 `MeshoptSimplifier` 保拓扑减面）、93,008 实例空间分块、碰撞越障包、`scene-source.json` 与 Blender 模板（合计 `33.859 MiB <= 35 MiB`） |
| [增量编译地图.py](增量编译地图.py) | B3 | Python 标准库、`numpy` | 十秒级增量打包 CLI（实测 `0.003s`），从 `scene-source.json` 自动重算旋转建筑凸包碰撞、4m 寻路网格与直升机 30m 越障高度包络 |
| [验证建筑与编辑器.py](验证建筑与编辑器.py) | B3 | Playwright、可见 Chrome | 核验 `?mode=editor` 新增/旋转/删除建筑、0.1ms 自动物理派生、M1A2 4m 寻路绕行、AH-64D 30m 提前拉升越障及地形笔刷 |
| [检查建筑外观.py](检查建筑外观.py) | B3/B5 | Playwright、Chrome、Node `gltf-transform`、Pillow | 使用与主场景同源的 `InstancedMesh` + `enhanceBuildingMaterial` + RTS 光照渲染全量 125 栋建筑原型，输出 `5×5` 高清联系表、纯黑/反绕/面数汇总及 `8820` 真实坐标实景复拍 |
| [打包归档.py](打包归档.py) | B4 | Python 标准库 | 按 Morton (Z-order) 空间局部性将全图资产封装为 3 个 `.scvmap` 归档包（`72.930 MiB <= 90 MiB`，核心启动段 `5.555 MiB <= 6 MiB`）与 `29.486 KB` 定长二进制索引 `spatial-index.scvi` |
| [预览服务.py](预览服务.py) | B4/B5/阶段5 | Python 标准库 | 独立只读回环 HTTP 服务（默认 `127.0.0.1:8820`，可通过 `--port 8821` 并行验证），支持 `HTTP Range`（`206 Partial Content`）、`ETag` 缓存、G01 载具路由及同源 `/ui/*` 与 `/ui-spec` 白名单挂载 |
| [验证平滑过渡与归档.py](验证平滑过渡与归档.py) | B4 | Playwright、可见 Chrome | 核验 `70m -> 9000m -> 70m` 连续缩放 0 次回退闪屏、0 次整屏跳变、地面射线 0 空洞与 Range 按需加载 |
| [验证B5全矩阵.py](验证B5全矩阵.py) | B5 | Playwright、原生可见 Chrome 与 Edge | 单进程串行实测唯一 `680p + 复古微缩 Stylized` 基线双画幅（`16:9 1208×680` & `21:9 1588×680`）× 六类负载帧率、双层分离合规校验、5 圈回访零泄漏、20 Mbps 限速启动与 G01 回归 |
| [验证实战HUD.py](验证实战HUD.py) | 阶段5 | Playwright、原生可见 Chrome 与 Edge | 端到端实测真 3D 实装版 Code SSOT V2.1 实战 HUD（`/ui/*` 白名单 HTTP 200、16:9 与 2560×1080 21:9 安全区、三档大尺码切换、右抽屉实时建楼、按 `2` 选车+雷达跳镜+`.is-dropup` 与 LIFO ESC 4A 暂停菜单） |
| [烘焙爆炸体积云图集.py](烘焙爆炸体积云图集.py) | P0 体积云 | Python 3.12、`numpy`、`scipy`、`Pillow` | 离线确定性烘焙 `8×8`（`1024×1024`）多通道体积烟云图集至 `public/assets/vfx-explosion/` 并提供 `--verify` 通道/边距校验 |
| [验证写实爆炸特效.py](验证写实爆炸特效.py) | V3.0 验收 | Playwright、Chrome、`127.0.0.1:8800` 主服务 | 自动覆盖 GBU-31 四阶段关键帧、30mm 红/绿/混/无曳光与接地溅射、Hydra 70、AGM-65、热诱弹、坠毁斜风黑烟明火、21:9/高空 950m/关闭 Bloom 直渲、US_B1B 凝结尾迹及常规 `/play` Live PiP 隔离验证，输出截图与遥测 JSON 至 `tmp/vfx-explosion-v001-7e8ac44c/` |
| [验证空战声学与火箭音效.py](验证空战声学与火箭音效.py) | 声学与火箭验收 | Playwright、Edge、`127.0.0.1:8800` 主服务 | 端到端实测试听台 V2 兼容、核心 `.ogg` HTTP 200、全局唯一 `AudioContext` 与共享 `ConvolverNode`、Near/Mid/Far 三档分桶与 5 档静态声像路由（运行期 0 新建 Panner）、干声直入 Sub-Punch、相机右向量旋转声像与四档声压无断崖衰减、RTS 虚拟监听点、现实声学 V3（喷气引擎连续多普勒与前后半球指向性、超远距对数延迟、航弹下落呼啸追踪、重爆 `engineDuckBus` 超压闪避、坠机动态呼啸推进与释放）、A-10C GAU-8 V2 实时多普勒/停火拖尾与零削波峰值（`<= 1.0`）、Hydra 70 R1 7 连发无叠爆、`dispose()` 断开释放及常规 `/play` 零报错 |
| [验证空运音效试听.py](验证空运音效试听.py) | 空运试听台与 3D 试验台实装验收 | Playwright、Edge/Chrome、`127.0.0.1:8800` 主服务 | 端到端实测 `/dev/audio/旋翼运输音效对比试听.html` DOM 完整性、7 条底层实录 `trimAudioBuffer` 前置静音切除与瞬态峰值、6 类事件 × `0/A/B/C` 盲听峰值、6 流程任务演练，并实机跑通 `/dev/airdrop-lab` 真 3D 场景下方案 A（`A_real_mech_v3`）落地：CH-53/MH-47/V-22/C-17 全事件统计、运行期 `biquadFilters=0`、无削波峰值与零报错截图归档 |
| [验证空运音效规则.mjs](验证空运音效规则.mjs) | 方案 A 空运与脱钩音效实装单测（5 项） | Node.js ESM + Mock AudioContext（无浏览器硬依赖） | 校验 65 条公共包音频落地、方案 A 恒转速引擎/倾转/C-17 状态机、V3 零正弦缓冲与衍生切片 DSP 边界、运行期零 BiquadFilter 约束、`cargo_touchdown` / 双钩 / 双向 1.85s 倾转 / C-17 爬升与三型差分下洗闭环 |
| [验证固定翼底座规则.mjs](验证固定翼底座规则.mjs) | 固定翼底座与防 NaN 纯规则单测（23 项） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 `computeEngineMotionState` 油门/加力联动、`computeL1OrbitCommand` 收敛与协调坡度、能量机动、Hydra 70 三挂点空巢保留、`2+2+2` 热诱弹、坠毁渐增滚转与弹射弧/拖痕触发、`approachCurve` 与拖线耗弹估算、Winchester 自动 RTB 与可召回、三点地形前瞻防撞，以及 `HybridTerrainSupport.safeHeightAt` 边界钳位、越界 `NaN` 地形四向进场/RTB/坠毁自愈与空间音频非有限坐标隔离 |
| [验证空投编组规则.mjs](验证空投编组规则.mjs) | 战区空运按架次全匹配、双机协同、LAPES 隔离、5 架并发与折返纯规则单测（12 项 · SCAV-101 / SCAV-109） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 5 档 8 款运输机与 77 款真实地面载具 × 5 档 100% 全匹配运载比/运费、固定翼整数权重混编（`C-17=12 / C-130=6`）、`C-130 LAPES` 隔离、MH-47G 中/重车切外挂、双机 `28/30/34m` 防穿模偏置与原子 2 槽门禁、`ba-source-ssot-v1` 航速/视野/`costScale` 派生、一期 ETA 兼容及四边四角 C1 防越界收敛 |
| [验证空运动画调优.mjs](验证空运动画调优.mjs) | 空运审核台动画调优与重置回归（SCAV-107 / SCAV-115） | Node.js、仓内 Three.js，无需浏览器 | 在项目根目录运行 `node --test scripts/程序化地图/验证空运动画调优.mjs`。按首帧实际水平距离校验近距减速，独立检查远距巡航与恢复默认值，覆盖机型映射、折返、倾转、卸载与清场。 |
| [验证V004空运与特种支援规则.mjs](验证V004空运与特种支援规则.mjs) | V004 旋翼三档比例理财、8 槽空域、固定翼特种支援与撤单纯规则单测（8 项 · SCAV-123） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 CH-47 0% / CH-53K +15% / V-22 +35% 比例运费与 `2×M1A2 -> 4×V-22` 原子 4/8 槽、固定翼不占旋翼槽、C-17 12 权重限 1 重甲与 3 套预设、C-130 补给箱/诱饵舱（上限 2）/LAPES +45% 严高于 V-22、在途撤单退车价不退运费与券及 LAPES 120m 走廊 ±30° 自动磁吸 |
| [验证吊具几何与柔性绳索.mjs](验证吊具几何与柔性绳索.mjs) | 旋翼吊运分级防悬空吊具、CH-47 双钩、V-22 短索与三态柔性绳索纯规则单测（11 项 · SCAV-121 / SCAV-133 / SCAV-134） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 M1A2/LAV-25/IFAV 覆写表与未知高天线/长炮管车体实锚防虚高、三态柔性绳索（悬链迎风弓 / `tension01=0.15` 触地松弛弯折 / 脱钩衰减行波甩尾）、4 模式 Batch 1/2 顶点预算零溢出、CH-47 `±2.0m` 双钩（含重型履带兜底托带及脱钩保留双黄钩甩尾）、V-22 紧凑双井短索与 `RotorSlingDeliveryVfxSystem` 无头闭环 |
| [验证旋翼机动节奏.mjs](验证旋翼机动节奏.mjs) | 旋翼五段式机动节奏、MH-47G 尾舱快卸与 V-22 四段倾转走廊与控制器单测（12 项 · SCAV-121 / SCAV-133 / SCAV-134） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验远快近重初速包络、柔和制动与五段式悬停交付、C2 连续离场、MH-47G Pinnacle 微仰与三段非线性尾舱冲出、V-22 选型 V1 首帧带载与四段倾转走廊（`52°→74°→96.2°→90°→65°→0°`）全流程无头演进，覆盖首帧定位、迟加载、跨帧率双机吊点与下洗同步、巡航撤单、进场倾转调速与复位、模板加载失败恢复 |
| [验证经济与增援规则.mjs](验证经济与增援规则.mjs) | 战区严格经济与增援点数数学不变量纯规则单测（10 项 · SCAV-110） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 12 类原站造价与 4 款标杆覆写及 `costScale` 联动、批发/零售/双机/LAPES/空军 0 运费双段计价、原子拒单零负钱、维护税滑尺保底 `25%`、阶段池挂机 `10000s` 零误差封顶 `600`、A/B/C 首占防重、不同尸海总赏金封顶 `1,000`、退车 `85%` 防刷循环、固定翼 `22%` 挂弹费与前线补给闭环、死局判负及 F8 沙盒开关 |
| [验证经济运行器集成.mjs](验证经济运行器集成.mjs) | 战区经济运行时中枢集成验证套件（8 项 · SCAV-112） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 `BattlefieldEconomyRunner` 常规与双段扣费、固定翼 `100%` 首购 / RTB 入库 / `22%` 复飞 / 战毁重置、空运在途与 RTB 维持税豁免、连续滴答与击杀归一化及 A/B/C 首占幂等、补给车 `120m` 内 `0.5s` 脉冲定量修血补弹、安全撤离折旧退费与战毁 0 退费、增援枯竭软死锁判定及 F8 沙盒/订阅快照 |
| [验证空运重构与经济实战.py](验证空运重构与经济实战.py) | V004 旋翼三档、固定翼双胶囊特种支援与严格经济系统 Playwright 端到端实机验收（SCAV-114 / SCAV-128 / SCAV-134） | Playwright、Chrome/Edge WebGL、`127.0.0.1:8800` 主服务 | 校验 `/play` 顶栏经济胶囊与 `0/8` 8 槽旋翼空域点阵、三种运输方案的费用、送达时间和 V-22 落地提示，桌面侧栏选机退场首帧的栏宽、卡高与旧底栏隐藏状态、540p 瘦身选点条（`<=600px`）内的操作提示、“本次”运输方案标记、总价和返回按钮可见性、4×V-22 吊 2×M1A2 与在途撤单退车价、`16:9 (960×540)` / `21:9 (1280×540)` 双画幅小地图下方 `[F1] C-17A` / `[F2] C-130J` 双胶囊与零重叠校验、C-17 限 1 重甲与整排起飞、C-130 补给箱/诱饵舱/LAPES、F8 `经济与增援` 分页与零关闭开销，V-22 单次下洗结算及 `/dev/airdrop-lab` 暂停首帧、撤单、清场与 Esc 逐层退出下拉菜单、面板和选点模式的回归 |
| [验证运输机镜头锁定.py](验证运输机镜头锁定.py) | 运输机四路镜头锁定追踪与着陆移交/出界释放及地面部署标记多方案 HTML 预览端到端验收 | Playwright、Chrome WebGL、`127.0.0.1:8800` 主服务与离线 HTML 预览 | 校验 `/play` 底坞在途兵牌 `👁` 锁机 + `Q/E/F` 联动 + 落地无缝移交地面载具、`G` 键退出与空选兜底、3D 运输机直接点选与飞离边界自动解锁、小地图航标点击锁定、侧栏「自动追踪」按钮与无错误截图验证，以及 `地面部署标记多方案对比预览-V001.html` 多方案多场景零报错渲染 |
| [验证越界进场与防卡死.py](验证越界进场与防卡死.py) | 9km 越界进场与真音频解锁防卡死 E2E（SCAV-75） | Playwright、Chrome 硬件 WebGL + WebAudio、`127.0.0.1:8800` 主服务 | 在 `/play` 上通过真实玩家 UI 手势部署 `US_AC130_Base`/`US_F16block52`/`US_AH64D` 并解锁 `AudioContext`，核对在途进场坐标有限、切入北侧越界 fixed-wing `< 700m` 空间音频半径并连续中键拖拽视角 `2.5s`，校验 0 报错、`runtimeFrameErrors.count == 0`、主渲染帧递增与镜头自由可动 |
| [验证网页性能基线.py](验证网页性能基线.py) | 网页性能基线、Phase 1/3 门禁与内存显存摸底 | Playwright、Edge/Chrome 硬件 WebGL、`127.0.0.1:8800` 主服务 | 只读采集单次正常冷启动/全精度升级 LongTask 与 JS 堆峰值（`--check-phase3` 强制校验 `postCoreMaxLongTaskMs <= 60ms` 与 `peakJsHeapMiB <= 380MiB`）、`waitForFullPrecision` 单例锁与道面单次提交、热路径强制回流/CSS 查询/静止名牌写 DOM 归零、正式 50 车满编与 100 混编 10Hz 模拟耗时及帧率、`/editor` 放楼/删楼/地形笔刷迷雾实时失效闭环，以及 `--memory-audit` 四阶段浏览器进程树 OS 内存/WebGL 显存分类账/V8 大缓冲归属只读摸底（SCAV-52） |
| [验证尸群流场规则.mjs](验证尸群流场规则.mjs) | 9km 尸群流场与行为单测（SCAV-33） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 `horde-v1` 契约守恒、连续贴地/拒水拒峭坡、四级声源抢占与返乡闭环、跨 125m 块旋转薄墙 OBB 扫掠绕障与动态增删失效、1000 只热态 P95 `< 1.5 ms` 及仓内真实 `SCVI/SCVC/SCVH/zombies-v1` 抽样 |
| [验证尸群实战渲染.py](验证尸群实战渲染.py) | 9km 尸群 680p 实战验收（SCAV-34 / S5） | Node.js、Playwright、Edge/Chrome 硬件 WebGL、临时端口 0 或 `--base-url` | 支持 `--static` 运行 11+ 项 Node 敌对边界单测，完整模式执行 `16:9 / 21:9` 680p 双画幅、`500/1000/0` 实数与 WebGL DrawCall 净增（`≤+16 DC` / 远景 `1–2 DC`）、受控延迟 LOD1 租约生命周期、战争迷雾零泄露与同簇底纹收缩、`404` 优雅降级、`100_mixed_combat` 与 `air-lab / editor / fastboot` 隔离及 1000 只帧率耗时采集 |
| [验证尸群攻防规则.mjs](验证尸群攻防规则.mjs) | 9km 尸群双向攻防与尸体池纯规则单测（SCAV-36） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 3D 胶囊直击、溅射衰减与墙体遮挡、非 `1.0×` 倍率派生、防幽灵反咬、独立车损通道、`SMOKE→FIRE→DESTROYED` 分级、FIFO 尸体/残骸池与 `clearWrecks`、旋转 OBB 履带碾压及 1000 只联合 P95 `< 0.5 ms` |
| [验证尸群攻防实战.py](验证尸群攻防实战.py) | 9km 实战全武器攻防、残骸防死锁与 680p 验收（SCAV-38） | Node.js、Playwright、Edge/Chrome 硬件 WebGL、临时端口 0 或 `--base-url` | 支持 `--static` 语法/挂载审计与全量 Node 规则回归；完整模式覆盖地/旋/固定翼真实清群与迷雾防盲射、血雾与 VFX `≤6 DC`/0 光源（`bloom=1/0`）、尸体池 FIFO/TTL、近战损毁→焦黑残骸→全灭清空→66 连毁槽位回收、重型履带碾压、弹丸寿命与地形遮挡/`return` ROE/桥面零分配采样、2 轮零 GPU 泄漏、1000 只 16:9+21:9 双画幅性能、四模式严格隔离及 `fallback_sim` 降级双向攻防闭环 |
| [验证尸群错相与群声规则.mjs](验证尸群错相与群声规则.mjs) | 9km 尸群动作错相与 3D 空间群声纯规则单测（SCAV-5） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 500 只个体错相/速率/攻死微扰分布与跨剪辑过渡表、64 团簇 `≤4` 路持续槽与 `1/√n` 并发响度守恒、对数规模与相机旋转声像随动、迷雾内模糊方位与 2 档人数脱敏、瞬态防抖/4 路硬上限、静音与引怪解耦及 1000 只调度 P95 `< 0.25 ms` |
| [验证尸群错相与群声实战.py](验证尸群错相与群声实战.py) | 9km 尸群错相动画与 3D 群声有声长测验收（SCAV-5） | Node.js、Playwright、Edge/Chrome 硬件 WebGL + WebAudio、临时端口 0 或 `--base-url` | 支持 `--static` 全量语法与 4 套 Node 单测回归；完整模式校验 `/api/horde-audio-manifest` 与 `/horde-audio/*` 白名单防穿越、680p 近景错相与跨剪辑过渡/0 新增 DC、有声长测零爆音（`peak <= 0.98`）/镜头旋转声像随动、迷雾内脱敏方位、`/settings` 音量开关与底层引怪解耦、1000 只性能及四模式零请求隔离 |
| [验证尸群实验室.py](验证尸群实验室.py) | 9km 尸群模拟实验室与主页入口专项验收（SCAV-42） | Node.js、Playwright、Edge/Chrome 硬件 WebGL、临时端口 0 | 支持 `--static` 语法/路由重定向/主页入口与 4 套 Node 单测回归；完整模式实测主页左侧与工作台直达 `/horde-lab` 与 `/air-lab`、0 载具冷启与 HUD 瘦身、默认街区 500 只全图透视实绘、沙盘诱饵/诱敌桩/追加刷群/试爆/慢放/叠层/模拟迷雾全闭环及常规 `/play` 零回归 |
| [验证外围算力沙盘.mjs](验证外围算力沙盘.mjs) | 外围沙盘纯规则与状态机 | Node.js ESM | 验证山脊网格、旋转视锥、双画幅、变焦分级、调速相位、配色、尾波与回收 |
| [验证外围算力沙盘实景.py](验证外围算力沙盘实景.py) | 主服务 `/play` 外围渲染回归 | Playwright、Pillow、Edge 或 Chrome | `--channel msedge`（默认）或 `--channel chrome`，检查斜角亮簇分布与回放，固定时刻比较南缘 A/C 像素，核对西缘雾色、F8、四角、变焦、单步与休眠，不写截图 |
| [验证外围沙盘GPU计时.py](验证外围沙盘GPU计时.py) | 主服务 `/play` 外围三次绘制的异步 GPU 计时、分层峰值和空负载对照 | Playwright、Edge 或 Chrome、WebGL2 计时扩展 | `--channel msedge` 或 `--channel chrome`，每种画幅每组默认 `--frames 360`。只在独立无头页面运行，结果输出到终端。方法与限制见 [SHD-010](../../docs/技术资料库/Shader与特效/SHD-010-正交视口黑曜石珠粒与浮球分级过渡.md) |

## 常用命令

```powershell
# 启动独立 8820 预览与编辑器服务
python -X utf8 -B scripts/程序化地图/预览服务.py --port 8820

# 十秒级增量编译场景源文件
python -X utf8 -B scripts/程序化地图/增量编译地图.py --source local-data/程序化地图/V001-fcf46de3/B3-建筑与编辑器/scene-source.json

# 重新打包 .scvmap 空间归档与二进制索引
python -X utf8 -B scripts/程序化地图/打包归档.py

# 全量 125 栋模块化建筑真机 WebGL 外观体检与实景复拍
python -X utf8 -B scripts/程序化地图/检查建筑外观.py --phase after --shoot-world

# 运行 B5 双浏览器全矩阵实测
python -X utf8 -B scripts/程序化地图/验证B5全矩阵.py

# 离线确定性烘焙与校验 P0 8×8 爆炸体积云图集
python -X utf8 -B scripts/程序化地图/烘焙爆炸体积云图集.py --verify
```
