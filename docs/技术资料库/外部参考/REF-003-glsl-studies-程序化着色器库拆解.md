# REF-003 `gokayfem/glsl-studies` 454 例程序化 GLSL 着色器库拆解

- **分类**：外部参考
- **状态**：待预研
- **来源地址**：`https://github.com/gokayfem/glsl-studies`（作者 Gökay Aydoğan / fal.ai Creative Engineering，MIT License）
- **拆解日期**：2026-12-01
- **关联原子条目**：[SHD-002](../Shader与特效/SHD-002-圆角SDF光晕与雷达扫描基础沙盒.md)、[SHD-003](../Shader与特效/SHD-003-写实爆炸V3体积云与软粒子基线.md)、[SHD-005](../Shader与特效/SHD-005-载具风格化材质与平滑法线描边.md)
- **对照项目源码**：[写实爆炸特效.mjs](../../../src/程序化地图/写实爆炸特效.mjs)、[载具风格化材质.mjs](../../../src/程序化载具/载具风格化材质.mjs)、[微缩沙盘调色.mjs](../../../src/程序化地图/微缩沙盘调色.mjs)、[渲染风格与分辨率基线规范.md](../../渲染风格与分辨率基线规范.md)

## 1. 技术画像与定位

- **规模与形态**：收录 **34 个专题合集、454 个纯程序化 GLSL ES 3.00 / WebGL2 片元着色器研究**（零外部贴图、零 Mesh、零 Cubemap），每个条目均配对源码 `<collection>/lib/NN_name.glsl` 与 4:3 渲染预览 `previews/<collection>/NN_name.jpg`。
- **双轨集成架构**：
  1. **函数模块库（4 个合集）**：`sculpt/`（28）、`materials/`（19）、`volumes/`（40）、`interfaces/`（10），由 `00_common.glsl`（Hoskins 无 `sin` 哈希、值噪声、fBM、Voronoi、SDF 基础原语）+ 编号功能模块拼接，公开 `*Spec` 结构体与构造函数。
  2. **独立全屏着色器（30 个合集）**：统一契约 `#version 300 es` + `uResolution / uTime / uOpen / uLightMode / uCamMode`，只需绘制全屏三角形即可独立运行，覆盖军事实战 VFX、热力学、金属工艺、磨损老化、城市铺装与地形地貌。
- **AI 协作与工程治理亮点**：仓库自带 `AGENTS.md`（Shader 编写与审校契约）、`prompt.md`（基于 Apple M4 ANGLE Metal 与 SwiftShader 实测总结的 WebGL2 优化与避坑手册）、`credit.md` 与 `THIRD_PARTY_NOTICES.md`（逐条记录物理/数学来源与第三方许可）。

## 2. 高价值专题索引（按 Scavenger 业务契合度）

| 优先级 | 目录与代表条目 | 核心算法与表现 | Scavenger 可引用设计场景 |
| :--- | :--- | :--- | :--- |
| **P0 军事实战 VFX** | `vfx_realistic/lib/`（10 例）：`01_fuel_air_fireball_explosion`（温压火球）、`02_muzzle_flash_supersonic_blast`（炮口焰与超音速冲击波）、`03_c4_shockwave_condensation_dome`（C4 凝结穹顶）、`04_napalm_ground_fire_wall`（凝固汽油火墙）、`05_smoke_grenade_volumetric_plume`（烟雾弹体积烟柱）、`06_thermite_molten_spark_shower`（铝热剂火花）、`07_artillery_dirt_geyser_impact`（炮击泥土喷泉）、`09_jet_afterburner_mach_diamonds`（喷气机马赫环）、`10_phosphorus_airburst_tendrils`（白磷空爆拖尾） | Beer-Lambert 体积步进 + 5 层 billow/ridged fBM 烟团 + curl 丝缕扰动 + 黑体辐射色温映射 + 解析冲击波壳层 | 补强 [SHD-003](../Shader与特效/SHD-003-写实爆炸V3体积云与软粒子基线.md) 爆炸、炮击落点、烟雾弹、凝固汽油、战机加力尾焰与白磷弹特效设计 |
| **P0 热浪与燃烧** | `thermal/lib/`（10 例）：`06_cooling_blackbody_ember_cracks`（冷却黑体余烬裂纹）、`07_thermal_schlieren_mirage_plume`（纹影热浪羽流）、`09_welding_arc_and_molten_slag_pool` | 黑体辐射降温曲线、折射率梯度热浪扭曲、高温余烬裂隙 | 半分辨率热浪后处理增强、燃烧残骸冷却裂纹、弹着点余烬 |
| **P1 载具战损与老化** | `wear/lib/`（16 例）：`01_directional_scuff_scratches`、`02_contact_wear_on_handled_high_spots`、`09_rain_cleaned_tracks_through_dust`、`10_soot_spreading_above_a_vent`（排气/炮口烟熏）、`12_rust_spread`（锈蚀蔓延，仅 132 行轻量 2D fBM）、`15_charring_front`（碳化前沿） | 2D/3D 噪声域扭曲、边缘高点磨损掩码、烟熏扩散梯度、锈蚀剥落边界 | 丰富 129 辆载具（[SHD-005](../Shader与特效/SHD-005-载具风格化材质与平滑法线描边.md)）的战损、炮口烟熏、积尘雨痕与锈蚀程序化细节 |
| **P1 城建与金属表面** | `urban/lib/`（10 例）：`01_asphalt_aggregate_and_tar_crack`、`02_board_formed_architectural_concrete`、`03_retroreflective_road_paint_beads`、`04_wet_asphalt_puddle_and_oil_slick`；`metals/lib/`（10 例）：`05_sand_cast_iron`、`06_powder_coat_orange_peel` | 多尺度 Voronoi 骨料/裂缝、薄膜干涉油膜、清水混凝土木纹模板、铸铁颗粒 | 9km 城市道路沥青、雨后油膜水洼、混凝土掩体与装甲表面贴图离线/启动期程序化烘焙 |
| **P2 大气与通用原语** | `volumes/lib/`（40 例，云雾与大气光学）、`terrain/lib/`（30 例）、`materials/lib/00_common.glsl` | 无 `sin` 哈希、Voronoi、SDF `smin`、散射相函数 | 供 `/dev/tech-vault` 片元沙盒（[SHD-002](../Shader与特效/SHD-002-圆角SDF光晕与雷达扫描基础沙盒.md)）及后续自定义 Shader 直接复用数学原语 |

## 3. 可直接复用的 WebGL2 / GLSL ES 3.00 优化与避坑清单（摘自 `prompt.md`）

1. **消除局部大数组防寄存器溢出（最高收益，实测最高 2.01× 加速）**：禁止在片元函数内声明 `vec3 S[81]` 类大局部数组，改用标量/小向量维护 Top-K 并在需要时按需重算轻量哈希。
2. **解析包围盒截断 + 透射率早退**：体积渲染先求射线与紧密球/盒/锥 `[tNear, tFar]` 交点，并用 `tFar = min(tFar, tSolidHit)` 避免穿透实体与空步进；Beer-Lambert 累积中 `transmittance < 0.02` 立即退出。
3. **规避 GLSL ES 3.00 / SwiftShader 致命坑**：
   - `pow(negative, 2.0)` 在 GLSL ES 3.00 下未定义，会产出全黑 `NaN` 环；平方一律写 `d * d`，任意幂写 `pow(max(x, 1e-6), y)`。
   - 四面体 SDF 法线使用单位符号权重 `const vec2 k = vec2(1.0, -1.0)`，切勿对 `e` 二次相乘导致 `eps^2` 下溢。
   - 避免对大 `dt` 体积步进叠加高幅度棋盘/IGN 抖动（边缘会出现半调网点噪点），改用细步长零抖动中点步进或 `< 0.35 * dt` 微抖动。
   - 无缝循环特效使用 `float phase = fract(uTime / T);` 配合 `TAU * phase` 整数倍谐波驱动，消除循环跳变。
4. **双模 QA 审校法（值得引入 `/dev/tech-vault`）**：
   - `uLightMode == 1`（中性灰阶）：关闭自发光与色偏、强制 `R == G == B`，专门检验 SDF 剪影、体量感与体积自阴影层次。
   - `uCamMode == 1`（2.5× 微距特写）：相机置于高密加性火焰/雾体积之外，检验近景锐度与防发白过曝。

## 4. 对 Scavenger 的落地边界与转换策略

- **严禁整段照搬全屏 Raymarch**：仓库中多数 standalone 研究（如 `vfx_realistic/01` 813 行 64 步体积步进、`urban/01` 871 行多层 3×3×3 Voronoi）面向单物体特写/静态展示，直接跑在 9km 多单位实时战场上会严重超支帧预算，与 Scavenger **`540p + A1 冷硬微缩沙盘` + 主 `vfxRoot <= 6 DrawCall`** 基线冲突。
- **推荐三条低开销落地路径**：
  1. **离线烘焙 8×8 Flipbook / 静态 PBR 贴图**：用 `vfx_realistic` / `urban` / `metals` 的高精度程序化着色器在工具页离线烘焙序列帧或无缝平铺贴图，再接入现役 `SHD-003` 软粒子管线或建筑/地面材质，零运行时 Raymarch 开销。
  2. **算法降维抽取**：抽取其中的**黑体辐射曲线、凝结穹顶解析壳层、马赫环密度函数、纹影热浪偏移公式**，改写为轻量 2D 公告牌或单 Pass 网格 Shader。
  3. **轻量 2D 片段直入 `onBeforeCompile`**：仅将 `wear/12_rust_spread` 这类 ~130 行、单 4 层 fBM 的轻量函数精简后注入 [载具风格化材质.mjs](../../../src/程序化载具/载具风格化材质.mjs) 或 `/dev/tech-vault` 沙盒实验。
- **协议合规**：源仓库为 MIT License，复用其中改编自 David Hoskins（Hash without Sine）、Inigo Quilez（SDF/Voronoi）或 ACES 拟合公式的代码片段时，在源码头保留对应 MIT/作者归属注释即可。
