# 程序化大地图构建、打包与验证工具

## 固定翼第八批

[第八批规则](验证固定翼第八批规则.mjs)验证 F-15C（94 脉冲与空弹返航）、F-16CJ（51 脉冲与拒收非机炮/反辐射命令）、F-22（4 轻弹 + 1 重弹 + 48 脉冲机炮、失锁保弹与左右内舱）、全机型战区边界越界 1 米整单拒绝，以及 `createStrikeFogQuery` 统一视野许可。[构型与经济](验证战术支援配置与经济.mjs)与[第七批构型与经济](验证第七批构型与经济.mjs)覆盖全部 32 个注册标识、十五型战术支援构型与三档精度归档。[第八批实机](验证固定翼第八批实机.py)复用[实机环境](战术支援实机环境.py)，在 `127.0.0.1:8800/play` 覆盖双画幅、机炮扫射、混合内舱精投、越界与迷雾拒锁、八槽轮盘与虚拟手柄、尸群实弹与跟拍动图、独立性能采样与 `--package-audio` 仓内音频校验。[图鉴与试飞](验证战术支援图鉴实机.py)传入 `--batch 8` 核对武器库、增援实扣复飞、单机试飞与近景、在线/离线 `v0.10.0` 图鉴与三型玩家百科。

```powershell
node --test --test-concurrency=1 scripts/程序化地图/验证固定翼第八批规则.mjs scripts/程序化地图/验证战术支援配置与经济.mjs scripts/程序化地图/验证第七批构型与经济.mjs
node scripts/交互系统/验证交互规则.mjs
python -X utf8 -B scripts/程序化地图/验证固定翼第八批实机.py --out-dir tmp/本轮任务名/实战 --scenes strafe mixed bounds control combat film
python -X utf8 -B scripts/程序化地图/验证固定翼第八批实机.py --out-dir tmp/本轮任务名/性能 --scenes performance
python -X utf8 -B scripts/程序化地图/验证固定翼第八批实机.py --out-dir tmp/本轮任务名/声音 --package-audio
python -X utf8 -B scripts/程序化地图/验证战术支援图鉴实机.py --batch 8 --out-dir tmp/本轮任务名/图鉴
```

详见[第八批设计卡](../../docs/地图与载具/固定翼第八批实施设计卡-V001.md)与[第八批验收报告](../../reports/程序化地图/固定翼第八批实机验收-V001-261227-d3b6.md)。

## 固定翼第七批

[构型与经济](验证第七批构型与经济.mjs)对照所有注册标识、费用倍率与旧编队。[炮艇规则](验证第七批炮艇规则.mjs)读取生产归档，校验三档模型及三炮的库存、击发、音频与弹着。[航线规则](验证航线侦察规则.mjs)检查航线、取消、返回、视野与手柄。[实机场景](验证固定翼第七批实机.py)使用 8800 的正式主服务、V8 音效、Chrome、Python Playwright 和 Pillow。默认运行所有场景，也可用 `--scenes` 指定子集。按项目规则将示例输出路径换成本次已登记的新任务路径。

~~~powershell
node --test --test-concurrency=1 scripts/程序化地图/验证第七批构型与经济.mjs scripts/程序化地图/验证第七批炮艇规则.mjs scripts/程序化地图/验证航线侦察规则.mjs
python -X utf8 -B scripts/程序化地图/验证固定翼第七批实机.py --out-dir tmp/本轮任务名/第七批
python -X utf8 -B scripts/程序化地图/验证空战声学与火箭音效.py --out-dir tmp/本轮任务名/空战回归 --channel chrome --native-gpu
~~~

`performance` 独立测战术、首次光电、白热、开火、停火、退出。`follow` 检查瞄准期间取消、返航和低油。`lab armory economy` 对照试飞、武器库与实扣。`sortie` 用增援面板完成首购、飞离、整备拒收和复飞，检查战场累计支出。`scout gunnery` 走玩家输入。`film` 从战场逐帧录制动图，`vault` 核对在线和离线资料、百科与手柄规范，`audio` 在独立页面复用[光电录音探针](验证AC130J光电切换.py)并联录取 WebM。场景回执为 `检查记录.json`。[光电切换采样](验证AC130J光电切换.py)默认使用 J 型，传入 `--unit US_AC130U` 可在同一探针下比较 U 型，`--rapid` 记录快速往返时去重的长帧，`--record` 录取所选机型第一门炮。A-10C 回归默认保留 SwiftShader，`--native-gpu` 交给浏览器选择 ANGLE 设备。等待加载帷幕退出后再操作。性能与迷雾耗时检查应串行执行。见[第七批报告](../../reports/程序化地图/固定翼第七批实机验收-V001-261227-d3b6.md)。

## 固定翼第六批

[规则检查](验证固定翼第六批规则.mjs)验证 63 枚长线、不同帧长、余弹复位、投前失锁与第三武器。[构型与经济](验证战术支援配置与经济.mjs)读取十二型、三档产物与仓内音源。[正式场景](验证固定翼第六批实机.py)与第四、五批共用[实机环境](战术支援实机环境.py)。`full` 用鼠标提交全图两条反向线，`film` 录制翼下重弹，`performance` 单独运行避免互相争用。传入已保护任务的独立空输出路径，使用已有 8800 主服务、Chrome、Playwright 和 imageio-ffmpeg。

```powershell
node --test --test-concurrency=1 scripts/程序化地图/验证固定翼第六批规则.mjs scripts/程序化地图/验证战术支援配置与经济.mjs
python -X utf8 -B scripts/程序化地图/验证固定翼第六批实机.py --out-dir tmp/本轮任务/实战 --scenes line full guided control combat film
python -X utf8 -B scripts/程序化地图/验证固定翼第六批实机.py --out-dir tmp/本轮任务/性能 --scenes performance
python -X utf8 -B scripts/程序化地图/验证固定翼第六批实机.py --out-dir tmp/本轮任务/声音 --package-audio
python -X utf8 -B scripts/程序化地图/验证战术支援图鉴实机.py --batch 6 --out-dir tmp/本轮任务/图鉴
```

[图鉴与试飞](验证战术支援图鉴实机.py)还会核对增援实扣、复飞、试飞快捷键、在线图鉴、离线 v0.8.0 和四个玩家百科页面。

## 固定翼第五批

[战术支援实机环境.py](战术支援实机环境.py)供第四至六批共用。[飞行模拟](战术支援飞行模拟.mjs)按仿真时间推进，[第五批规则](验证固定翼第五批规则.mjs)核对武器预留、指令序号与失锁，[第五批实机](验证固定翼第五批实机.py)记录正式场景采样。规则通过不代替实机验收。

在项目根目录使用已有主服务、Chrome、Playwright 和 imageio-ffmpeg。以下路径用已保护的新任务名替换，每次采样单独输出。图鉴脚本省略 `--batch` 时回归第四批。

```powershell
node scripts/程序化地图/验证战术支援配置与经济.mjs
node scripts/程序化地图/验证固定翼第五批规则.mjs
node scripts/程序化地图/验证经济运行器集成.mjs
python -X utf8 -B scripts/程序化地图/验证战术支援图鉴实机.py --batch 5 --out-dir tmp/本轮名/图鉴
python -X utf8 -B scripts/程序化地图/验证固定翼第五批实机.py --out-dir tmp/本轮名/交互 --scenes mixed hornet control
python -X utf8 -B scripts/程序化地图/验证固定翼第五批实机.py --out-dir tmp/本轮名/实弹 --scenes combat
python -X utf8 -B scripts/程序化地图/验证固定翼第五批实机.py --out-dir tmp/本轮名/仓内音效 --package-audio
python -X utf8 -B scripts/程序化地图/验证固定翼第五批实机.py --out-dir tmp/本轮名/跟拍 --scenes film
python -X utf8 -B scripts/程序化地图/验证固定翼第五批实机.py --out-dir tmp/本轮名/切换 --scenes switch
python -X utf8 -B scripts/程序化地图/验证固定翼第五批实机.py --out-dir tmp/本轮名/性能 --scenes performance
```

`mixed` 和 `hornet` 调离观察机后读回实际落点的迷雾状态。`control` 用模拟手柄与轮盘，`combat` 让各武器在尸群上命中。仓内音效只替换当前测试页的音频映射和媒体响应，其他主服务资源保持原样。`film` 按仿真步长录制，帧时间由 `switch` 与 `performance` 分别测量。详见[第五批设计卡](../../docs/地图与载具/固定翼第五批实施设计卡-V001.md)和[验收记录](../../reports/程序化地图/固定翼第五批实机验收-V001-261226-d3b6.md)。

## 固定翼第四批

在项目根目录执行。实机使用已有的 `127.0.0.1:8800` 主服务、Python Playwright 和本机 Chrome。录像通过 `imageio-ffmpeg` 编码。将示例中的“本轮名”换成已保护的独立任务目录。

- `node scripts/程序化地图/验证战术支援配置与经济.mjs` 核对原值、倍率、复飞、武器库与正式模型三个精度级的挂架。
- `node scripts/程序化地图/验证固定翼第四批规则.mjs` 覆盖拖线、预留、分趟、逐点复核、挂点消耗、改派和在途结算。
- `python -X utf8 -B scripts/程序化地图/验证战术支援图鉴实机.py --out-dir tmp/本轮名/图鉴` 验证武器库、增援、复飞、试飞台、在线与离线图鉴、规范台及 A-10C 对照。可用 `--scenes armory deploy lab vault spec` 选取场景。
- `python -X utf8 -B scripts/程序化地图/验证固定翼第四批实机.py --out-dir tmp/本轮名/实战 --scenes line guided lock control combat film` 依次检查双画幅布弹、逐点制导、导弹失锁、轮盘与虚拟手柄、正式战场伤害及声音、连续投弹逐帧记录。省略场景参数会连同性能一起运行。
- `python -X utf8 -B scripts/程序化地图/验证固定翼第四批实机.py --out-dir tmp/本轮名/仓内音效 --package-audio` 复跑六种武器。只在当前浏览器中从仓内清单供应载具声音映射和音频文件，缺失时记录失败，保持共享主服务配置不变。
- `python -X utf8 -B scripts/程序化地图/验证固定翼第四批实机.py --out-dir tmp/本轮名/性能 --scenes performance` 单独测浏览器帧间隔，记录首次出动、入航、离架、弹着及撤离恢复。避免并行运行压力测试。
- 涉及迷雾边缘时，补跑 `python -X utf8 -B scripts/程序化地图/验证尸群实战渲染.py --base-url http://127.0.0.1:8800 --channel chrome --out tmp/本轮名/尸群`。仅绘制对照段设 400 近景预算并清空地表血迹，保留远景 1–2 次绘制门槛，结束后恢复默认预算。

[任务设计](../../docs/地图与载具/固定翼第四批实施设计卡-V001.md)与[验收记录](../../reports/程序化地图/固定翼第四批实机验收-V001-261226-d3b6.md)保留已验证的条件。

## 固定翼第三批

- `node scripts/程序化地图/验证无人机配置与经济.mjs` 核对六型配置、全局倍率、支援机空挂载、费用和名额。 `node scripts/程序化地图/验证无人机巡逻规则.mjs` 检查转弯、往返、改令、实际迷雾、失锁、弹罄和返航。
- `python -X utf8 -B scripts/程序化地图/验证无人机图鉴实机.py --out-dir tmp/本轮名/图鉴` 在武器库、增援和试飞台检查报价与挂载。复飞资格由公开经济接口登记。
- `python -X utf8 -B scripts/程序化地图/验证固定翼第三批实机.py --out-dir tmp/本轮名/实战` 使用 Playwright 和 `imageio-ffmpeg`，在 8800 的开迷雾战场验收观察区、双区巡逻、离场冷却、手柄、实弹、EA-6B 与规范台。导出 JSON、截图和加速 GIF。正式尸群命中用单独的非快启战场。追加参数 `--performance-only` 独立测量基线、单区、双区、换区、取消和离场后的帧间隔。复跑前保护新的独立输出路径，保留[验收记录](../../reports/程序化地图/固定翼第三批实机验收-V001-261226-d3b6.md)。

[验证AC130J光电切换.py](验证AC130J光电切换.py)使用 Playwright 与 Chrome，通过正式 8800 服务分别测量 O、N、Esc 和首次压制，检查音频解锁、GPU 回读、链接与帧间隔。用 `--output` 指定本轮独立目录，`--cycles` 设置轮数，`--sites 实战 试飞` 指定入口和顺序。传入 `--rapid --cycles 12 --sites 实战` 连续切换 60 键并校验每步状态。传入 `--record` 单独录制光电机炮混音。逐帧拍摄可指定 `--tracer-only` 单独验收斜射。

[拍摄AC130J动件与弹着.py](拍摄AC130J动件与弹着.py)使用 Playwright、Chrome 和 imageio-ffmpeg，从武器库与试飞场采集六叶桨、光电球、双炮后坐与弹着回放。[验证AC130J性能.py](验证AC130J性能.py)用 Playwright 和 Chrome 在相同入口以及实战采集浏览器帧间隔、绘制次数、长任务与音频事件。两者均用 `--output` 指定本轮受保护目录。一次只运行一个采样进程，逐帧拍摄与帧时间统计分开执行。

为拍摄脚本传入 `--plumes`，按每次首次弹着对齐时标，导出双炮光电 4 秒 GIF、同帧光学和双热像截图、同视距战术双炮与 A-10 航弹对照、`弹着采样.json`。检查镜头状态、击发数、深度、特效池绘制次数和动态灯。该选项与 `--tracer-only` 互斥。

[验证AC130J侧射.mjs](验证AC130J侧射.mjs)用 Node.js 验证驻区、队列、弹道、双画幅全方位光电正立和拾取方向，也检查双炮扬尘方向、烟柱与尘浪的相对位置、视距降级、满池和回收。[验证AC130J光电火控.py](验证AC130J光电火控.py)使用 Playwright、Chrome 和 Pillow 连接 8800 服务，传入 `--output` 指定已保护的独立验收目录，输出截图、GIF 与核验结果。见[操作说明](../../docs/地图与载具/AC130J双炮与光电火控.md)。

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
| [验证B5全矩阵.py](验证B5全矩阵.py) | B5 | Playwright、原生可见 Chrome 与 Edge | 历史 V001 专用，不能用于现行验收。当时单进程串行实测 `680p + 复古微缩 Stylized` 基线双画幅（`16:9 1208×680` & `21:9 1588×680`）× 六类负载帧率、双层分离合规校验、5 圈回访零泄漏、20 Mbps 限速启动与 G01 回归 |
| [验证实战HUD.py](验证实战HUD.py) | 阶段5 | Playwright、原生可见 Chrome 与 Edge | 端到端实测真 3D 实装版 Code SSOT V2.1 实战 HUD（`/ui/*` 白名单 HTTP 200、16:9 与 2560×1080 21:9 安全区、三档大尺码切换、右抽屉实时建楼、按 `2` 选车+雷达跳镜+`.is-dropup` 与 LIFO ESC 4A 暂停菜单） |
| [烘焙爆炸体积云图集.py](烘焙爆炸体积云图集.py) | P0 体积云 | Python 3.12、`numpy`、`scipy`、`Pillow` | 离线确定性烘焙 `8×8`（`1024×1024`）多通道体积烟云图集至 `public/assets/vfx-explosion/` 并提供 `--verify` 通道/边距校验 |
| [验证写实爆炸特效.py](验证写实爆炸特效.py) | V3.0 验收 | Playwright、Chrome、`127.0.0.1:8800` 主服务 | 自动覆盖 GBU-31 四阶段关键帧、30mm 红/绿/混/无曳光与接地溅射、Hydra 70、AGM-65、热诱弹、坠毁斜风黑烟明火、21:9/高空 950m/关闭 Bloom 直渲、US_B1B 凝结尾迹及常规 `/play` Live PiP 隔离验证，输出截图与遥测 JSON 至 `tmp/vfx-explosion-v001-7e8ac44c/` |
| [验证空战声学与火箭音效.py](验证空战声学与火箭音效.py) | 声学与火箭验收 | Playwright、Edge、`127.0.0.1:8800` 主服务 | 端到端实测试听台 V2 兼容、核心 `.ogg` HTTP 200、全局唯一 `AudioContext` 与共享 `ConvolverNode`、Near/Mid/Far 三档分桶与 5 档静态声像路由（运行期 0 新建 Panner）、干声直入 Sub-Punch、相机右向量旋转声像与四档声压无断崖衰减、RTS 虚拟监听点、现实声学 V3（喷气引擎连续多普勒与前后半球指向性、超远距对数延迟、航弹下落呼啸追踪、重爆 `engineDuckBus` 超压闪避、坠机动态呼啸推进与释放）、A-10C GAU-8 V2 实时多普勒/停火拖尾与零削波峰值（`<= 1.0`）、Hydra 70 R1 7 连发无叠爆、`dispose()` 断开释放及常规 `/play` 零报错 |
| [验证空运音效试听.py](验证空运音效试听.py) | 空运试听台与 3D 试验台实装验收 | Playwright、Edge/Chrome、`127.0.0.1:8800` 主服务 | 端到端实测 `/dev/audio/旋翼运输音效对比试听.html` DOM 完整性、7 条底层实录 `trimAudioBuffer` 前置静音切除与瞬态峰值、6 类事件 × `0/A/B/C` 盲听峰值、6 流程任务演练，并实机跑通 `/dev/airdrop-lab` 真 3D 场景下方案 A（`A_real_mech_v3`）落地：CH-53/MH-47/V-22/C-17 全事件统计、运行期 `biquadFilters=0`、无削波峰值与零报错截图归档 |
| [验证空运音效规则.mjs](验证空运音效规则.mjs) | 方案 A 空运与脱钩音效实装单测（5 项） | Node.js ESM + Mock AudioContext（无浏览器硬依赖） | 校验 65 条公共包音频落地、方案 A 恒转速引擎/倾转/C-17 状态机、V3 零正弦缓冲与衍生切片 DSP 边界、运行期零 BiquadFilter 约束、`cargo_touchdown` / 双钩 / 双向 1.85s 倾转 / C-17 爬升与三型差分下洗闭环 |
| [验证固定翼底座规则.mjs](验证固定翼底座规则.mjs) | 固定翼底座与首批机型契约纯规则单测（24 项） | Node.js ESM（无 Three.js/DOM 硬依赖） | 除既有飞行、武器、燃油、迷雾、越界与空间音频边界外，新增校验 F-15E、MQ-9、C-17、C-130J、B-1B 的任务族、专用载荷工厂、支援服务边界、UAV 视野锁定和严格注册判定 |
| [验证固定翼第二批支援规则.mjs](验证固定翼第二批支援规则.mjs) | KC-130J、MC-130H、EA-6B 服务契约纯规则验收 | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验三型严格注册、任务族、`supportService`、空挂载、110/130/90 点订单、独立冷却、余额不足拒绝和快照字段 |
| [验证固定翼第二批实机.py](验证固定翼第二批实机.py) | KC-130J、MC-130H、EA-6B 支援服务 Playwright 实机验收 | Playwright、Chrome WebGL、`127.0.0.1:8800` 主服务 | 逐机检查 Air-Lab 任务身份、支援服务与空挂载，核验 F2 三服务卡，以及 KC-130 补给实体、MC-130 HMMWV 投送、EA-6B 电战脉冲和截图像素健康、零浏览器错误 |
| [验证空投编组规则.mjs](验证空投编组规则.mjs) | 战区空运按架次全匹配、双机协同、LAPES 隔离、5 架并发与折返纯规则单测（14 项 · SCAV-101 / SCAV-109） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 5 档 8 款运输机与 77 款真实地面载具 × 5 档 100% 全匹配运载比/运费、固定翼整数权重混编（`C-17=12 / C-130=6`）、`C-130 LAPES` 隔离、MH-47G 中/重车切外挂、双机 `28/30/34m` 防穿模偏置与原子 2 槽门禁、`ba-source-ssot-v1` 航速/视野/`costScale` 派生、一期 ETA 兼容、四边四角 C1 防越界收敛、公开显示名称及贴边指定转向时的半径收缩 |
| [验证空运动画调优.mjs](验证空运动画调优.mjs) | 空运审核台动画调优与重置回归（SCAV-107 / SCAV-115） | Node.js、仓内 Three.js，无需浏览器 | 在项目根目录运行 `node --test scripts/程序化地图/验证空运动画调优.mjs`。按首帧实际水平距离校验近距减速，独立检查远距巡航与恢复默认值，覆盖机型映射、折返、倾转、卸载与清场。 |
| [验证V004空运与特种支援规则.mjs](验证V004空运与特种支援规则.mjs) | V004 旋翼三档比例理财、8 槽空域、固定翼特种支援与撤单纯规则单测（8 项 · SCAV-123） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 CH-47 0% / CH-53K +15% / V-22 +35% 比例运费与 `2×M1A2 -> 4×V-22` 原子 4/8 槽、固定翼不占旋翼槽、C-17 12 权重限 1 重甲与 3 套预设、C-130 补给箱/诱饵舱（上限 2）/LAPES +45% 严高于 V-22、在途撤单退车价不退运费与券及 LAPES 120m 走廊 ±30° 自动磁吸 |
| [验证吊具几何与柔性绳索.mjs](验证吊具几何与柔性绳索.mjs) | 旋翼吊运分级防悬空吊具、CH-47 双钩、V-22 短索与三态柔性绳索纯规则单测（11 项 · SCAV-121 / SCAV-133 / SCAV-134） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 M1A2/LAV-25/IFAV 覆写表与未知高天线/长炮管车体实锚防虚高、三态柔性绳索（悬链迎风弓 / `tension01=0.15` 触地松弛弯折 / 脱钩衰减行波甩尾）、4 模式 Batch 1/2 顶点预算零溢出、CH-47 `±2.0m` 双钩（含重型履带兜底托带及脱钩保留双黄钩甩尾）、V-22 紧凑双井短索与 `RotorSlingDeliveryVfxSystem` 无头闭环 |
| [验证旋翼机动节奏.mjs](验证旋翼机动节奏.mjs) | 旋翼五段式机动节奏、MH-47G 尾舱快卸与 V-22 四段倾转走廊与控制器单测（12 项 · SCAV-121 / SCAV-133 / SCAV-134） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验远快近重初速包络、柔和制动与五段式悬停交付、C2 连续离场、MH-47G Pinnacle 微仰与三段非线性尾舱冲出、V-22 选型 V1 首帧带载与四段倾转走廊（`52°→74°→96.2°→90°→65°→0°`）全流程无头演进，覆盖首帧定位、迟加载、跨帧率双机吊点与下洗同步、巡航撤单、进场倾转调速与复位、模板加载失败恢复 |
| [验证经济与增援规则.mjs](验证经济与增援规则.mjs) | 战区严格经济与增援点数数学不变量纯规则单测（10 项 · SCAV-110） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 12 类原站造价与 4 款标杆覆写及 `costScale` 联动、批发/零售/双机/LAPES/空军 0 运费双段计价、原子拒单零负钱、维护税滑尺保底 `25%`、阶段池挂机 `10000s` 零误差封顶 `600`、A/B/C 首占防重、不同尸海总赏金封顶 `1,000`、退车 `85%` 防刷循环、固定翼 `22%` 挂弹费与前线补给闭环、死局判负及 F8 沙盒开关 |
| [验证经济运行器集成.mjs](验证经济运行器集成.mjs) | 战区经济运行器集成验证（10 项 · SCAV-112） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 `BattlefieldEconomyRunner` 常规与双段扣费、固定翼 `100%` 首购 / RTB 入库 / `22%` 复飞 / 战毁重置、空运在途与 RTB 维持税豁免、连续滴答与击杀归一化及 A/B/C 首占幂等、补给车 `120m` 内 `0.5s` 脉冲定量修血补弹、安全撤离折旧退费与战毁 0 退费、增援枯竭软死锁判定及 F8 沙盒/订阅快照。第 9 项覆盖 C-17 与 C-130J，第 10 项核对 KC-130J、EA-6B、MC-130H 各自的冷却时间，验证提前下单不扣费、到期后可再次购买。 |
| [验证空运重构与经济实战.py](验证空运重构与经济实战.py) | V004 旋翼三档、固定翼双胶囊特种支援与严格经济系统 Playwright 端到端实机验收（SCAV-114 / SCAV-128 / SCAV-134） | Playwright、Chrome/Edge WebGL、`127.0.0.1:8800` 主服务 | 校验 `/play` 顶栏经济胶囊与 `0/8` 8 槽旋翼空域点阵、三种运输方案的费用、送达时间和 V-22 落地提示，桌面侧栏选机退场首帧的栏宽、卡高与旧底栏隐藏状态、540p 瘦身选点条（`<=600px`）内的操作提示、“本次”运输方案标记、总价和返回按钮可见性、4×V-22 吊 2×M1A2 与在途撤单退车价、`16:9 (960×540)` / `21:9 (1280×540)` 双画幅小地图下方 `[F1] C-17A` / `[F2] C-130J` 双胶囊与零重叠校验、C-17 限 1 重甲与整排起飞、C-130 补给箱/诱饵舱/LAPES、F8 `经济与增援` 分页与零关闭开销，V-22 单次下洗结算及 `/dev/airdrop-lab` 暂停首帧、撤单、清场与 Esc 逐层退出下拉菜单、面板和选点模式的回归。A2b 在浮层入场动画结束后再采集首行 rect，排除入场位移造成的时序误判 |
| [验证固定翼首批实机.py](验证固定翼首批实机.py) | 首批 F-15E、MQ-9、C-17、C-130J 与 B-1B Air-Lab 实机验收 | Playwright、Chrome/Edge WebGL、`127.0.0.1:8800` 主服务 | 逐机检查 `fixed_wing` 任务身份、任务族、飞行状态、燃油状态、专用挂载或支援机空挂载契约、特效图集就绪、截图像素健康与零 `console.error` / `pageerror`，输出独立 JSON 和五张截图 |
| [验证运输机镜头锁定.py](验证运输机镜头锁定.py) | 运输机四路镜头锁定追踪与着陆移交/出界释放及地面部署标记多方案 HTML 预览端到端验收 | Playwright、Chrome WebGL、`127.0.0.1:8800` 主服务与离线 HTML 预览 | 校验 `/play` 底坞在途兵牌 `👁` 锁机 + `Q/E/F` 联动 + 落地无缝移交地面载具、`G` 键退出与空选兜底、3D 运输机直接点选与飞离边界自动解锁、小地图航标点击锁定、侧栏「自动追踪」按钮与无错误截图验证，以及 `地面部署标记多方案对比预览-V001.html` 多方案多场景零报错渲染 |
| [验证越界进场与防卡死.py](验证越界进场与防卡死.py) | 9km 越界进场与真音频解锁防卡死 E2E（SCAV-75） | Playwright、Chrome 硬件 WebGL + WebAudio、`127.0.0.1:8800` 主服务 | 在 `/play` 上通过真实玩家 UI 手势部署 `US_AC130_Base`/`US_F16block52`/`US_AH64D` 并解锁 `AudioContext`，核对在途进场坐标有限、切入北侧越界 fixed-wing `< 700m` 空间音频半径并连续中键拖拽视角 `2.5s`，校验 0 报错、`runtimeFrameErrors.count == 0`、主渲染帧递增与镜头自由可动 |
| [验证网页性能基线.py](验证网页性能基线.py) | 网页性能基线、Phase 1/3 门禁与内存显存摸底 | Playwright、Edge/Chrome 硬件 WebGL、`127.0.0.1:8800` 主服务 | 只读采集单次正常冷启动/全精度升级 LongTask 与 JS 堆峰值（`--check-phase3` 强制校验 `postCoreMaxLongTaskMs <= 60ms` 与 `peakJsHeapMiB <= 380MiB`）、`waitForFullPrecision` 单例锁与道面单次提交、热路径强制回流/CSS 查询/静止名牌写 DOM 归零、正式 50 车满编与 100 混编 10Hz 模拟耗时及帧率、`/editor` 放楼/删楼/地形笔刷迷雾实时失效闭环，以及 `--memory-audit` 四阶段浏览器进程树 OS 内存/WebGL 显存分类账/V8 大缓冲归属只读摸底（SCAV-52） |
| [验证尸群流场规则.mjs](验证尸群流场规则.mjs) | 9km 尸群流场与行为单测（SCAV-33） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 `horde-v1` 契约守恒、连续贴地/拒水拒峭坡、四级声源抢占与返乡闭环、跨 125m 块旋转薄墙 OBB 扫掠绕障与动态增删失效、1000 只热态 P95 `< 1.5 ms` 及仓内真实 `SCVI/SCVC/SCVH/zombies-v1` 抽样 |
| [验证尸群实战渲染.py](验证尸群实战渲染.py) | 9km 尸群 540p 实战验收（SCAV-34 / S5） | Node.js、Playwright、Edge/Chrome 硬件 WebGL、临时端口 0 或 `--base-url` | 支持 `--static` 运行 11+ 项 Node 敌对边界单测，完整模式执行 `16:9 / 21:9` 540p 双画幅、`500/1000/0` 实数与 WebGL DrawCall 净增（`≤+16 DC` / 远景 `1–2 DC`）、受控延迟 LOD1 租约生命周期、战争迷雾零泄露与同簇底纹收缩、`404` 优雅降级、`100_mixed_combat` 与 `air-lab / editor / fastboot` 隔离及 1000 只帧率耗时采集 |
| [验证尸群攻防规则.mjs](验证尸群攻防规则.mjs) | 9km 尸群双向攻防、尸体池和地表痕迹单测（SCAV-36） | Node.js ESM 与项目内 Three.js | 校验首块材质预热、按需分配与释放、焦痕覆盖和老化、 3D 胶囊直击、溅射衰减与墙体遮挡、非 `1.0×` 倍率派生、防幽灵反咬、独立车损通道、`SMOKE→FIRE→DESTROYED` 分级、FIFO 尸体/残骸池与 `clearWrecks`、旋转 OBB 履带碾压及 1000 只联合 P95 `< 0.5 ms` |
| [验证尸群攻防实战.py](验证尸群攻防实战.py) | 9km 实战全武器攻防、残骸防死锁与 540p 验收（SCAV-38） | Node.js、Playwright、Edge/Chrome 硬件 WebGL、临时端口 0 或 `--base-url` | 支持 `--static` 语法/挂载审计与全量 Node 规则回归；完整模式覆盖地/旋/固定翼真实清群与迷雾防盲射、血雾与 VFX `≤6 DC`/0 光源（`bloom=1/0`）、尸体池 FIFO/TTL、近战损毁→焦黑残骸→全灭清空→66 连毁槽位回收、重型履带碾压、弹丸寿命与地形遮挡/`return` ROE/桥面零分配采样、2 轮零 GPU 泄漏、1000 只 16:9+21:9 双画幅性能、四模式严格隔离及 `fallback_sim` 降级双向攻防闭环 |
| [验证尸群错相与群声规则.mjs](验证尸群错相与群声规则.mjs) | 9km 尸群动作错相与 3D 空间群声纯规则单测（SCAV-5） | Node.js ESM（无 Three.js/DOM 硬依赖） | 校验 500 只个体错相/速率/攻死微扰分布与跨剪辑过渡表、64 团簇 `≤4` 路持续槽与 `1/√n` 并发响度守恒、对数规模与相机旋转声像随动、迷雾内模糊方位与 2 档人数脱敏、瞬态防抖/4 路硬上限、静音与引怪解耦及 1000 只调度 P95 `< 0.25 ms` |
| [验证尸群错相与群声实战.py](验证尸群错相与群声实战.py) | 9km 尸群错相动画与 3D 群声有声长测验收（SCAV-5） | Node.js、Playwright、Edge/Chrome 硬件 WebGL + WebAudio、临时端口 0 或 `--base-url` | 支持 `--static` 全量语法与 4 套 Node 单测回归；完整模式校验 `/api/horde-audio-manifest` 与 `/horde-audio/*` 白名单防穿越、540p 近景错相与跨剪辑过渡/0 新增 DC、有声长测零爆音（`peak <= 0.98`）/镜头旋转声像随动、迷雾内脱敏方位、`/settings` 音量开关与底层引怪解耦、1000 只性能及四模式零请求隔离 |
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
