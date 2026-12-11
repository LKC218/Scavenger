# 程序化载具编译、归档与视觉验收工具

本目录维护全部 129 款美军空地载具从 V0 基线冻结、V1 样本闭环、V2 全库批编译与视觉自修、V3 `.scvveh` HTTP Range 归档到 V6 兵牌插画批拍的完整自动化工具链。早期 V5 独立单车展示台与 `验证V5全矩阵.py` 已正式移除；129 车武器库（`/armory`）与混编演训场（`/dev/battlefield`）已全面升级并统一收口至主服务 **`http://127.0.0.1:8800`**，全链路双浏览器验收统一使用 [验证主服务全链路.py](../验证主服务全链路.py)。

## 脚本清单与职责

| 脚本 | 阶段 | 依赖 | 核心行为 |
| --- | --- | --- | --- |
| [公共配置.py](公共配置.py) | 公共 | Python 标准库 | 维护批次路径、129 车正式库只读加载、角色分类、黄金/痛点样本与受保护端口清单 |
| [冻结基线与盘点.py](冻结基线与盘点.py) | V0 | Python、固定 `7za.exe` | 一次性从 `模型.7z` 恢复 129 份原件至临时缓存并核验 SHA256，产出 `基线凭证.json`、`vehicle-rig-rules.json` 与 `全库贴图哈希表.json` |
| [编译载具.mjs](编译载具.mjs) | V1/V2 | Node 22、`@gltf-transform`、`meshoptimizer`、`sharp`、`ktx2-encoder` | 离线语义拆分（含旋翼连通分量剥离、MV-22B/CV-22B 倾转短舱 `tilt_nacelle_left/right` + 双旋翼 `rotor_left/right` 精确锚点拆分与黄金装配复用）、支持 `--orig-dir`/`--tex-cache` 原件直编、防花屏 1024/384 KTX2 图集与跨车共享去重、14/12-bit 量化同源 LOD0/1/2 及 OBB/轮距/名牌包络自动派生 |
| [验证静态结构.mjs](验证静态结构.mjs) | V1/V2 | Node 22、`@gltf-transform`、`meshoptimizer` | 逐车逐档校验 GLB 魔数、量化/Meshopt/KTX2 扩展、零空节点、外置贴图头与 Meshopt 解码零 NaN |
| [验证鱼鹰倾转动效规则.mjs](验证鱼鹰倾转动效规则.mjs) | SCAV-102 | Node 22 | `US_MV-22_b`/`US_CV-22_b` 5 槽位枢轴与包围盒、倾转短舱 `0°↔90°`、双旋翼异向防频闪圆盘及 6 款运输旋翼机挂载规则纯脚本单测 |
| [验证载具指示灯系统.mjs](验证载具指示灯系统.mjs) | SCAV-129 | Node 22 | 全库 129 车实测三维灯位（20 旋翼/倾转含 9 运输/通用直升机机鼻着陆灯 + 32 固定翼/无人机全系翼尖白闪 + 77 地面载具）车体逆矩阵边带求解、屏幕自适应 Billboard、`on/blackout` 全局灯控策略与外晕 `1.22` / 灯芯 `1.72` Bloom 分级纯脚本单测 |
| [验证载具涂装覆写.mjs](验证载具涂装覆写.mjs) | 涂装覆写 | Node 22 | `US_CH53K` / `US_Ch47` / `US_MH47` / `US_MV-22_b` / `US_CV-22_b` 五大空运专机统一默认方案 A（隔离护卫·斜切双色）、方案 B / 全甲勤务已移除收口二态与旧键兼容回落、纵列/倾转 3D 分区求值、防裁剪左右双舷与 H 双垂尾外侧非镜像丝印 UV 及普通部署机 vs 空运专机同屏材质池隔离与无损还原纯脚本单测 |
| [验证全库视觉.py](验证全库视觉.py) | V1/V2 | Playwright、可见 Chrome、`numpy`、`Pillow` | 全自动六视角双盲白色剪影 IoU、感知前景 SSIM、跨级色差、法线翻转黑面检测、可动部件旋转差图验真与最多 2 轮自动收敛自修 |
| [打包载具归档.py](打包载具归档.py) | V3 | Python 标准库 | 封装 3 个 8 字节对齐 `.scvveh` 分层归档包与 `≤ 64 KiB` 定长二进制索引 `vehicles-index.scvi` |
| [验证归档回读.py](验证归档回读.py) | V3 | Python 标准库 | 发起真实 HTTP `206 Partial Content` Range 请求逐条核验全部归档条目字节长度与 SHA256 |
| [预览服务.py](预览服务.py) | 内部工具 | Python 标准库 | 仅作为 V1–V3 离线编译/回读脚本的临时内部 Range 回环辅助模块（日常武器库与混编场请统一访问 `127.0.0.1:8800`） |
| [生成验收报告.py](生成验收报告.py) | 报告 | Python 标准库 | 汇总归档与最差 Top 15 联系表，生成离线自包含 HTML 与 Markdown 验收报告 |
| [运行全流程.py](运行全流程.py) | V0–V3 | Python 标准库 | 一键按阶段串行调度编译、归档、静态校验与六视角视觉闭环 |
| [生成兵牌插画.py](生成兵牌插画.py) | V6–V7 | Playwright、可见 Chrome、Pillow | 复用 `.scvveh` 与 `miniature_sand` 材质离线批拍全部 129 车前斜 3/4 透明底兵牌特写 WebP（`192×264`）并合成 V7 银白微浮雕兼容图集（`2016×1386` WebP），经 `/portraits/<slug>.webp` 与 `/portraits/atlas/*` 分发 |
| [合成海报图集.py](合成海报图集.py) | V10 | Python、Pillow | 将 V8 固定翼 32 + V9 旋翼 20 + V11 地面 77 合并合成为全库 129 车 2:3 流派 B 兵牌海报单图集（`2880×3960` WebP，`12×11` · 单格 `240×360`），双写至 `V10-流派B海报图集/` 与 `public/assets/vehicles-v3/posters-atlas/` |

## 常用命令

```powershell
# 一键从 V0 执行至 V3 离线编译与归档核验
python -X utf8 -B scripts/程序化载具/运行全流程.py --from-stage V0 --to-stage V3

# 启动唯一正式主服务浏览 129 车新版武器库（http://127.0.0.1:8800/armory）与混编场（/dev/battlefield）
python -X utf8 -B scripts/启动主服务.py --open
```
