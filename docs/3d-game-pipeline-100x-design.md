# Tedcub 100X 全栈 3D 游戏美术、电影制作、粒子流体 VFX 与仿真训练全流程改造设计方案

> **视角**：高级技术美术（Senior TA） × 场景地编 × 3D 主美 × 高级灯光渲染师 × 电影摄影指导 × 绑定动画师 × 特效仿真工程师（FX/Sim TD）  
> **状态**：设计规划稿（未修改任何源码，待用户确认后分阶段实施）  
> **参考调研**：X 平台 Gemini 4 Neon 3D 案例合集（`@iamfakhrealam/status/2129496167524507917`）、GitHub Blender 开源生态（`OpenScatter`、`remi-blender-addon`、`remesh_with_mat`、`blender_sdf_node_addon`、`blender-mcp`、`sculpt.brush_stroke`、`Rigify`、`waylow/add_camera_rigs`、`open-stage/blender-dmx`、`Mantaflow`、`st-flip-blender`、`Continuum_Flow`、`Flexora`、`DLR-RM/BlenderProc`、`Infinigen`、`Isaac Sim/Lab`、`Genesis`）

---

## 一、现状诊断：为什么我们现在的 3D 产出“像积木、发灰、导出更丑”？

对照检查项目现有 3D 模块（`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`、`packages/web-chat/src/components/GlbPreviewViewport.tsx`、`packages/web-chat/src/utils/glb-viewer.ts`、`skills/blender-ai-studio/SKILL.md`），共存在 **5 个结构性断层**：

| 断层维度 | 当前项目现状 | AAA / 爆款 3D 工业标准 | 造成的直接后果 |
| :--- | :--- | :--- | :--- |
| **1. 几何与雕刻内核** | `tedcub_helpers` 无曲面放样、无体素雕塑、无硬表面倒角管线、无雕刻笔刷引擎 | 截面放样（Loft）+ 扫掠（Sweep）+ 细分折痕（SubD/Crease）+ 体素/SDF 融合 + 雕刻笔刷（Clay/Crease/Grab/Pinch/Alpha） | AI 只能堆叠 `Cube/Cylinder/Sphere`，异形与流线体直接退化成“乐高积木” |
| **2. 材质与 Lookdev** | `tc_make_material` 仅单色 Principled BSDF；`tc_add_studio_lighting` 仅灰底 + 3 盏普通面光 | 程序化 PBR（AO 缝隙压暗 + Pointiness 边缘磨损 + Bevel 边缘高光 + 微表面法线 + SSS）+ 展厅弯墙 + 条形灯带/HDRI + Glare 辉光 | 表面像廉价塑料，金属与车漆无环境反射，灯带不发光 |
| **3. 烘焙与游戏化交付** | `tc_optimize_asset` 仅做 Decimate + Smart UV；**无贴图烘焙**，导出 `.glb` 时 glTF 直接丢弃所有程序化节点 | High-to-Low 烘焙（Albedo / Normal / ORM / Emissive）+ LOD0/1/2 + `UCX_` 碰撞体 + 引擎规范 TA 质检 | Blender 里调好的材质一导出 `.glb` 变纯色灰泥，无法直接进 Unity/UE5/WebGL |
| **4. 实时预览视口** | `GlbPreviewViewport.tsx` + `glb-viewer.ts` 是手写 WebGL1 Blinn-Phong：**未解析 `gltf.nodes` 世界矩阵**，**完全忽略 UV 和所有 PBR 贴图** | 完整 glTF 2.0 节点矩阵 + 全部 PBR 贴图解析 + WebGL2 Cook-Torrance GGX + Studio IBL + ACES 色调映射 + TA 诊断通道 | 多部件 GLB 错位/塌陷，贴图不显示，光影灰暗廉价 |
| **5. 工具发现与外部生态** | `generate_3d`（Tripo/Meshy/Hunyuan3D）仅为占位返回 `ok: false`；AI 遇难题闭门造车 | **Search-First（先搜 GitHub/X 再自研）** + 图生 3D 异步闭环 + 强制 70/20/10 三阶段视觉自检 | 异形生物硬靠代码凑效果极差，重复造劣质轮子 |

---

## 二、GitHub & X 生态调研与「先搜后造（Search-First）」能力发现机制

### 2.1 本轮外部生态调研结论（哪些能复用/借鉴，哪些必须自研）

| 能力域 | GitHub / X 现有成熟方案 | 兼容性与评估 | 我们的采纳策略 |
| :--- | :--- | :--- | :--- |
| **程序化雕刻笔刷** | `bpy.ops.sculpt.brush_stroke(stroke=[...])`（需 `VIEW_3D` 上下文）；`remi-blender-addon`（Voxel Remesh + 重拓扑）；`remesh_with_mat.py`（KDTree 材质投影） | `sculpt.brush_stroke` 在 `--background` 无头模式会报上下文错误，**仅 Live Bridge GUI 模式可用**；KDTree 材质保留只需 Blender 内置 `mathutils.kdtree`，零外部依赖 | **双引擎自研 + 借鉴**：无头模式自研数学场雕刻内核（BMesh + Voxel Remesh + KDTree 材质投影 + Alpha 浮雕）；Live 模式接入原生 `sculpt.brush_stroke` 真实笔刷 |
| **SDF / 有机融合** | `hooyuser/blender_sdf_node_addon`（依赖 Taichi）；`williamchange/b3dsdf`（Shader SDF 节点） | Taichi 外部依赖重，容易在便携版 Blender 5.2 环境装不上 | **内置零依赖方案**：用 Blender 原生 `Metaball + Mesh-to-Volume + Volume-to-Mesh + Voxel Remesh + Smooth` 实现 100% 跨平台 SDF 级有机融合，同时允许用户可选挂接外部 SDF 插件 |
| **场景地编散布器** | `joseph-wardle/openscatter` / `GitMay3D/OpenScatter`（GScatter 开源继任者，基于 Geometry Nodes）；商业版 Geo-Scatter / BagaPie | OpenScatter 开源免费且支持现代 Blender，但未安装时脚本会断链 | **混合策略**：检测用户本机是否已装 OpenScatter/BagaPie；同时内置零依赖的 `tc_env_scatter_geonodes`（纯 Blender 5.2 原生 Geometry Nodes：泊松盘分布 + 坡度/高度/噪波遮罩 + 实例化零内存） |
| **有机/异形图生 3D** | X 平台主流爆款流：概念图 → `Hunyuan3D 2.1` / `TRELLIS 2`（ComfyUI 本地）或 `Tripo v2` / `Meshy v2` → Blender 雕刻精修 + 重拓扑 + 烘焙 | 解决“纯代码写写实生物/异形怪兽”的天花板问题 | **彻底打通** `blender-studio-plugin.ts` 的 `generate_3d` 异步任务提交/轮询/下载 → 自动回流 Blender 体检、雕刻精修、烘焙与展厅渲染 |
| **骨骼绑定与动画** | Blender 官方内置 **Rigify**（`rigify.utils.animation` / IK-FK 切换）+ `dcc-mcp-blender` 骨骼/约束/NLA 烘焙模式 | Rigify 内置且零第三方依赖，最适合标准人形；但异形多足/触手/变形机甲需要定制骨架与刚体约束 | **双轨制**：人形优先驱动内置 Rigify 自动生成控制器 + 自动权重；异形生物/四足/机械载具提供零变形刚体约束与 Spline IK/多足 IK 生成器 + NLA 动作烘焙 |
| **电影摄影与高级灯光** | `waylow/add_camera_rigs`（Dolly/Crane 摄影机绑定）、`open-stage/blender-dmx`（舞台/影视 DMX 灯光预演）、`ptrvilya/blendify`、Blender 4.2+/5.2 原生 **Light Linking** 与 **AgX** | `add_camera_rigs` 思路极佳；Blender 5.2 原生 Light Linking + Blackbody + Gobo 贴图投影 + Compositor Glare 已足够影视级 | **原生深度封装**：内置 Dolly/Crane/希区柯克变焦/路径追踪摄影机绑定、物理色温+Gobo 遮光片+Light Linking 灯光系统、多机位分镜 + FFmpeg 自动剪辑封装；复杂舞台预演按 Search-First 原则复用 `blender-dmx` |
| **粒子、流体与布料物理** | Blender 原生 **Mantaflow**（烟火/液体）+ **Geometry Nodes Simulation Zone**（粒子/动力学）；开源 GPU 扩展：`eric-rolph/st-flip-blender`（CUDA FLIP）、`lutzr2000/Continuum_Flow`（烟火）、`recode2025/Flexora`（布料撕裂） | Mantaflow + GeoNodes 原生零依赖且支持 `--background` 烘焙；超大规模流体可按需挂接 GPU 插件 | **原生封装 + 扩展路由**：内置 `tc_vfx_*` / `tc_phys_*` 封装粒子、烟火、液体、刚体破碎、布料、软体一键搭建与缓存烘焙；超高分辨率需求按 Search-First 引导接入 GPU 插件 |
| **仿真训练与合成数据** | `DLR-RM/BlenderProc`（CV 合成数据/6D Pose/分割/深度）、`princeton-vl/infinigen`（无限程序化场景）、`NVIDIA Isaac Sim/Lab` & `Genesis` & `MuJoCo`（URDF/MJCF/USD 机器人强化学习仿真） | Blender 原生支持 Cycles 多通道深度/法线/分割标注与 `wm.usd_export`；轻量 URDF/MJCF 导出只需纯 Python 即可生成 | **双轨闭环**：内置零依赖的 `tc_sim_generate_dataset`（域随机化 + RGB/Depth/Normal/Mask/6D-Pose COCO 标注）与 `tc_sim_export_robotics`（自动惯性张量 + 凸包碰撞体 + URDF/MJCF/USD 导出）；超大规模训练按 Search-First 对接 BlenderProc/Isaac/Genesis |

### 2.2 写入系统协议的「Search-First（先搜后造）」工作流规则

在重写 `skills/blender-ai-studio/SKILL.md` 时，加入强制性的 **工具能力路由与检索协议**：

```mermaid
flowchart TD
  Start["收到 3D 建模 / 雕刻 / 地编 / 特效需求"] --> CheckBuiltIn{"内置 tedcub_helpers<br/>能否高质量完成？"}
  CheckBuiltIn -- 是 --> UseBuiltIn["直接调用内置高阶原语<br/>（放样/雕刻/PBR/地编/烘焙）"]
  CheckBuiltIn -- 否（缺专用笔刷/散布器/绑定/流体/毛发等） --> SearchEco["Step 1: 先去 GitHub & X 搜索<br/>成熟开源 Blender Addon / GeoNodes / 3D Skill"]
  SearchEco --> Eval{"是否有开源、兼容 Blender 4.x/5.2、<br/>代码可信的现成方案？"}
  Eval -- 有 --> Reuse["Step 2A: 优先复用/借鉴其核心算法<br/>或引导安装并接入 Live Bridge / Headless"]
  Eval -- 无 / 依赖过重 / 闭源收费 --> BuildCustom["Step 2B: 由 AI 基于 bpy/BMesh/GeoNodes<br/>自主构建专用工具，并沉淀复用"]
```

- **安全红线**：从 GitHub/X 找到的第三方脚本/插件必须先做**静态安全与兼容性检查**（只采纳 MIT/GPL/Apache 等明确协议的纯源码方案，不执行不明编译二进制，检查 Blender 4.2+/5.2 API 兼容性）。

---

## 三、12 大核心支柱详细架构设计

### 支柱 1：双引擎 3D 模型雕刻系统（`tc_sculpt_*` + `live_sculpt_stroke`）★ 新增核心
> **目标**：专门攻克“异形生物、有机装甲、怪兽头雕、风格化岩石、褶皱布料、曲面起伏雕塑”等传统多边形建模极难实现的资产。  
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

#### 1A. Engine A — Headless 无头数学雕刻引擎（100% 稳定，无需打开 Blender GUI）
纯基于 `BMesh` + `mathutils.kdtree` + Blender 原生 `REMESH(VOXEL)` / `MULTIRES` / `DISPLACE` 修饰器，提供完整的程序化雕塑笔刷原语：

1. **有机基底生成（Base Sculpt Mesh）**：
   - `tc_sculpt_metaball_base(name, primitives, resolution=0.05)`：用球/胶囊/椭球 Metaball 自动融合成无缝异形/生物躯干、四肢、触手基底，自动转 Mesh 并做 `Voxel Remesh` 均匀化拓扑；
   - `tc_sculpt_voxel_union(name, objs, voxel_size=0.02, smooth_iters=3, preserve_materials=True)`：合并多个子形体 → Voxel Remesh 无缝融合 → 拉普拉斯平滑 → **KDTree 材质索引回投（借鉴 `remesh_with_mat`）**，融合后依然保留装甲/肌肉/眼睛等不同材质分区！
2. **数学场程序化雕刻笔刷（`tc_sculpt_apply_strokes`）**：
   - 支持 **X/Y/Z 镜像对称（`symmetry="X"`）**、**衰减曲线（Smooth / Sharp / Sphere / Constant）**、**遮罩保护（Mask Vertex Group）**；
   - 内置 **9 种高频雕刻笔刷**：
     - `clay` / `clay_strips`：沿法向堆叠黏土肌理（隆起肌肉、甲壳骨板）；
     - `crease`：锐利凹槽 + 两侧微隆起（异形骨缝、眼窝、装甲刻线、嘴部裂口）；
     - `inflate` / `deflate`：膨胀/收缩（饱满生物体块、发光囊泡）；
     - `grab` / `snake_hook`：沿方向矢量拖拽拉伸（拉出异形尖角、尾巴、翼膜、流线鳍片）；
     - `pinch`：向路径中心捏合收锐（硬朗颧骨、锋利脊背、甲壳棱线）；
     - `scrape` / `flatten`：削平切面（风格化岩石切面、半有机半机械削面）；
     - `smooth`：局部拉普拉斯柔化（消除接缝与锯齿）；
     - `twist`：局部螺旋扭转（异形触角、能量藤蔓）。
3. **细节层与 Alpha 浮雕雕刻（`tc_sculpt_detail_pass`）**：
   - `tc_sculpt_alpha_stamp(obj, center, normal, radius, depth, pattern="scales"|"veins"|"cracks"|"hex"|"pores"|"image", image_path=None)`：基于程序化纹理或外部灰度 Alpha 图，在局部表面压印鳞片、脉络、裂纹、六边形蜂窝、皮肤毛孔；
   - 支持 `MULTIRES`（多级精度细分）与自动重新计算平滑法线。

#### 1B. Engine B — Live Viewport 原生真实雕刻笔刷（连接打开的 Blender GUI）
- 在 `tedcub_blender_bridge.py` 中新增 RPC 指令 `sculpt_stroke` 与 `sculpt_voxel_remesh`：
  - 自动定位 `VIEW_3D / WINDOW` 区域并用 `bpy.context.temp_override(...)` 切换 `SCULPT` 模式；
  - 支持直接驱动 Blender 原生笔刷库（`Clay Strips`、`Draw Sharp`、`Crease`、`Snake Hook`、`Elastic Deform`、`Cloth`、`Grab`、`Scrape`、`Pinch`），支持 `Dyntopo` 动态拓扑与压感曲线，用户可在 Blender 视口实时观摩 AI 雕刻全过程。

---

### 支柱 2：异形曲面与硬表面几何内核（`tc_geo_*`）
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`

- `tc_loft_sections(name, sections, closed=False, cap_ends=True, subsurf=2, crease_rings=None)`：多截面轮廓点集光滑放样（跑车车身、飞船流线壳体、机甲胸甲、武器枪身）；
- `tc_sweep_profile(name, path_pts, profile_pts, tilt=0.0, taper_fn=None)`：沿 3D 样条路径扫掠自定义截面（管道、线缆、骨骼肋条、装饰边条）；
- `tc_lathe_profile(name, profile_2d, steps=48, axis="Z")`：2D 轮廓 360° 旋转成型（轮毂、引擎喷口、柱头、炮管）；
- `tc_hardsurface_finish(obj, bevel_width=0.008, bevel_segs=3, angle_deg=30, weighted_normal=True, mirror_axis=None, solidify=0.0)`：硬表面一键工业级收口（Apply Scale → Mirror → Solidify → 角度 Bevel → Weighted Normal）；
- `tc_boolean_panel_cut(target, cutter, op="DIFFERENCE", seam_bevel=0.003)`：精确布尔挖孔/装甲分缝并自动清理 Cutter；
- `tc_radial_array(obj, count, axis="Z", center=(0,0,0))`：圆周阵列（轮毂辐条、涡轮叶片、机械关节）。

---

### 支柱 3：AAA 程序化 PBR 材质库与展厅 Lookdev 系统（`tc_mat_*` & `tc_stage_*`）
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`

1. **增强版程序化材质工厂 `tc_make_pbr_material(preset, overrides)`**：
   - 支持一键叠加 **TA 质感三件套**：`cavity_ao`（缝隙脏旧压暗）、`edge_wear`（`Pointiness + Noise` 边缘露底/磨白）、`bevel_radius`（Cycles 硬边微高光）、`micro_roughness`（微粗糙度扰动）；
   - 内置 **16 套行业级预设**：
     - **载具/硬表面**：`car_paint_metallic`、`carbon_fiber`、`anodized_titanium`、`worn_painted_metal`、`chrome_mirror`、`rubber_tire`；
     - **异形/生物/风格化**：`alien_chitin`（虹彩渐变甲壳+清漆）、`organic_skin_sss`（次表面散射）、`stylized_handpainted`（三色调渐变+AO手绘风）；
     - **建筑/自然/内饰**：`weathered_concrete`、`mossy_stone`（顶部法线 Z 遮罩自动长青苔）、`aged_wood_planks`、`quilted_leather`（菱格纹皮革）；
     - **自发光/科幻**：`neon_emissive_trim`、`hologram_fresnel`、`energy_crystal`。
2. **展厅级布光与后期（`tc_setup_lookdev_stage`）**：
   - 程序化 **无影弯墙（Cyclorama）+ 微粗糙镜面展台地盘**（自动贴合资产底部）；
   - 顶部与侧翼 **条形柔光灯带（Strip Softboxes）**，在异形曲面和车漆上拉出殿堂级流线高光；
   - `tc_set_hdri_world(hdri_path, rotation_deg=0, strength=1.0)`：一键挂载 PolyHaven HDRI 环境球；
   - 自动开启 Blender Compositor **`Glare (FOG_GLOW)`** 辉光节点，车灯/能量核心自带真实光晕。

---

### 支柱 4：场景地编与关卡白盒系统（`tc_env_*`）
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`

- **比例基准**：`tc_add_scale_mannequin(loc=(0,0,0), height=1.8)`（1.8m 标准游戏角色参考人偶，渲染最终图前可一键隐藏）；
- **程序化地形**：`tc_create_terrain(name, size=40, subdivs=128, height=6.0, style="hills"|"ridged"|"terrace"|"canyon", flat_center_radius=4.0)`（支持中心建筑/主角区自动压平，防悬空）；
- **智能资产散布器**：
  - `tc_env_scatter_geonodes(surface_obj, asset_collection, density=0.5, min_distance=0.8, max_slope_deg=35, min_height=None, max_height=None, scale_range=(0.75, 1.3), seed=42)`：基于 Blender 5.2 原生 **Geometry Nodes** 构建非破坏性泊松盘散布节点树（坡度遮罩 + 高度遮罩 + 实例化零内存开销），同时可无缝兼容用户已安装的 `OpenScatter`；
- **氛围三件套**：`tc_setup_atmosphere(preset="golden_hour"|"overcast"|"cyber_night"|"misty_forest", fog_density=0.012)`（Nishita 物理天空 + 体积雾盒拉出前/中/远景空气透视 + 35mm/50mm 景深）。

---

### 支柱 5：游戏引擎就绪（Game-Ready）烘焙、LOD 与 TA 质检管线（`tc_game_*`）
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

新增 `tedcub_blender` 工具动作 `game_export` 与 prelude 函数 `tc_bake_and_export_game_asset`：
1. **自动 UV 展开与纹素密度检查**（`smart_project` + 岛屿边距 + 越界检测）；
2. **Cycles 自动贴图烘焙（解决导出 GLB 变塑料的根本问题）**：
   - 将程序化材质烘焙为 `1024/2048` 的 `albedo.png`、`normal.png`、`roughness.png`、`metallic.png`、`ao.png`、`emissive.png`；
   - 自动合成 glTF 2.0 标准 **ORM 贴图（R=AO, G=Roughness, B=Metallic）** 并重建纯 Image-Texture Principled BSDF，确保 `.glb` / `.fbx` 在 UE5 / Unity / Godot / WebGL 里 100% 还原质感；
3. **自动 LOD 链导出**：一键生成 `LOD0 (100%)`、`LOD1 (45%)`、`LOD2 (18%)`；
4. **碰撞体自动生成**：可选生成凸包碰撞体（UE 命名 `UCX_<MeshName>` / 通用 `COL_<MeshName>`）；
5. **升级 TA 资产质检单（`tc_cleanup_and_audit`）**：
   - 新增非流形边（Non-manifold）计数、N-gon（>4 边面）占比、面数预算分档判定（Mobile / Indie / AAA Hero）、Pivot 底部居中校验。

---

### 支柱 6：打通「混合 AI 图生 3D + Blender 雕刻精修」异步闭环
> **改动文件**：`packages/server/src/blender-studio-plugin.ts`、`packages/server/src/routes/blender-studio-routes.ts`

- 将 `generateExternal3D` 从占位返回升级为**真正可执行的异步任务适配器**：
  - **本地 ComfyUI（`hunyuan3d_2_1` / `trellis_2`）**：上传参考图 → 提交标准 Workflow JSON → 轮询 `/history/{prompt_id}` → 下载 `.glb` 到 Job 目录；
  - **云端 Tripo v2 / Meshy v2**：提交 `text-to-3d` / `image-to-3d` → 轮询状态直至 `success` → 下载 `.glb`；
  - **自动后处理链（可选一键串联）**：下载完成后直接进 Blender 执行 `audit + sculpt_smooth/detail + lookdev_stage + game_export`，把“粗糙 AI 白模”变成“游戏级精修资产”。

---

### 支柱 7：展厅级实时 PBR 3D 预览视口（重写 `GlbPreviewViewport` + `glb-viewer`）
> **改动文件**：`packages/web-chat/src/utils/glb-viewer.ts`、`packages/web-chat/src/components/GlbPreviewViewport.tsx`、`packages/web-chat/src/components/BlenderStudioCard.tsx`

1. **完整 glTF 2.0 解析器（`glb-viewer.ts`）**：
   - 递归计算 `scenes → nodes → children` 的 **世界变换矩阵（TRS / Matrix4）与法线矩阵**，根治多部件模型错位；
   - 解析 `TEXCOORD_0`、`TANGENT`（缺失时实时计算切空间）；
   - 解码内嵌图片（`baseColorTexture`、`metallicRoughnessTexture`、`normalTexture`、`occlusionTexture`、`emissiveTexture` + `emissiveFactor`）。
2. **WebGL2 Cook-Torrance GGX PBR 展厅引擎（`GlbPreviewViewport.tsx`）**：
   - 真实 **GGX NDF + Schlick Fresnel + Smith 几何遮蔽**；
   - **程序化 Studio IBL 环境反射**（支持 4 套环境一键切换：暗黑钛金展厅 / 苹果白棚 / 日光外景 / 赛博霓虹）；
   - **ACES Filmic 色调映射 + sRGB 校正 + 地面柔和接触阴影与公制网格**；
   - **TA 诊断工具栏**：一键切换 `PBR` / `白模 Clay` / `线框` / `法线 Normal` / `粗糙度-金属度`，底部实时显示 **三角面数 / 顶点数 / 材质数 / 真实尺寸（m）**。

---

### 支柱 8：高级灯光师与电影级多通道渲染引擎（`tc_light_*` & `tc_render_*`）★ 新增核心
> **视角**：高级灯光师（Senior Lighting Artist） × Lookdev 渲染工程师  
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

1. **电影级布光语言库（`tc_light_setup_cinema`）**：
   - 不再是呆板的“三点平光”，而是按情绪与叙事驱动的 **7 套电影级灯光配方**：
     - `rembrandt`（伦勃朗三角光，强立体戏剧感，适合角色/异形头雕）；
     - `chiaroscuro`（黑色电影高对比剪影光 + 极暗阴影）；
     - `teal_orange`（好莱坞青橙冷暖互补，电影预告片黄金配色）；
     - `golden_hour_rim`（低角度暖金逆光 + 耶稣光体积光柱）；
     - `automotive_strip_tunnel`（弧形展厅条形灯带隧道，专出超跑/硬表面流动高光）；
     - `gobo_dramatic`（**Gobo 遮光片投影灯**——自动生成百叶窗/树影/工业格栅程序化遮罩，在角色和地面打出电影级斑驳光影）；
     - `sci_fi_practical`（实战场景发光体驱动：霓虹招牌/控制台/能量核心作主光源 + 极弱环境压底）。
   - **物理光学与精准控光原语**：
     - `tc_light_add_physical(name, ltype, loc, target, kelvin=5600, power=200, size=1.5, spread_deg=65, gobo=None)`：
       - 内置 **`ShaderNodeBlackbody` 物理色温**（2700K 烛光暖黄 → 5600K 日光 → 8500K 冷月光）；
       - 内置 **光束扩散角（`spread` 控光格栅）**，避免光斑漫射导致画面发灰；
       - 支持 **Light Linking（Blender 4.0+/5.2 原生光影链接）**：`include_objects` / `exclude_objects`，让主角主光/眼神光/轮廓光**只照亮主角、不把背景照亮发灰**；
     - `tc_light_tyndall_volume(bounds, density=0.015, anisotropy=0.72, noise_scale=2.5)`：**丁达尔光束专属局部体积盒**（内置前向散射各向异性 + 3D 噪波起伏，不遮挡远处太阳/HDRI）；
     - `tc_light_enable_caustics(light_obj, caster_objs, receiver_objs)`：一键开启 **Cycles MNEE 物理阴影焦散（Shadow Caustics）** 并支持低采样高性能 **Light Path 艺术焦散着色器**。
3. **影视级后期调色与分层渲染（Compositor & Multi-Pass AOV）**：
   - `tc_render_setup_cinema_comp(glare_type="FOG_GLOW"|"STREAKS", glare_threshold=1.2, vignette=0.18, chromatic_aberration=0.004, film_grain=0.03, color_grade="neutral"|"filmic_teal_orange"|"noir_high_contrast")`：
     - 自动构建 Blender 5.2 Compositor 节点树：变形宽银幕拉丝炫光（Streaks）或柔光辉光（Fog Glow）+ 轻微光学暗角 + 胶片微颗粒 + 微妙色散 + AgX Punchy 色调映射；
   - `tc_render_configure_passes(passes=("beauty","mist","ao","normal","emit","cryptomatte"), exr_multilayer=False, motion_blur=True, shutter=0.5)`：
     - 支持一键导出 **Multi-Layer EXR / 分层 PNG**（供 Nuke/DaVinci/AE 精修合成）；
     - 开启真实 **180° 快门运动模糊（Motion Blur）** 与 **OptiX Albedo+Normal 引导降噪**（高光与细节不糊）+ `Light Tree` 加速多灯采样；
     - 支持 **Shadow Catcher**（只渲染投影，直接合成到实拍视频/背景图上）。

---

### 支柱 9：电影制作、摄影机绑定、运镜与成片剪辑系统（`tc_cine_*`）★ 新增核心
> **视角**：电影摄影指导（DP / Cinematographer） × 预演剪辑师（Previs & Layout）  
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

1. **电影级摄影机与镜头组（`tc_cine_create_camera`）**：
   - 画幅预设：`scope_239`（2.39:1 变形宽银幕）、`flat_185`（1.85:1）、`hd_169`（16:9）、`vertical_916`（9:16 竖屏预告）；
   - 电影焦段与光学：`lens_mm`（24/35/50/85/135mm）+ 自动追踪目标空物体（`focus_target`）+ 真实光圈景深（`fstop=2.0`）+ **变形宽银幕椭圆散景（`aperture_ratio=2.0`）** + 可选 **手持摄影微抖动（Noise F-Curve Handheld Shake）**。
2. **6 大工业级运镜机位绑定（`tc_cine_animate_rig`，借鉴 `waylow/add_camera_rigs` 架构）**：
   - `dolly`（轨道推拉）、`truck_pan`（横移摇镜）、`crane_jib`（摇臂升降弧线）、`orbit_hero`（英雄 360° 环绕）、`dolly_zoom`（**希区柯克变焦**：推进同时联动改变焦距，保持主体大小不变而背景空间剧烈拉伸/压缩！）、`follow_path`（沿 3D 贝塞尔轨道穿越场景或追踪移动载具/角色）。
3. **动态分镜（Animatic）→ 多机位剪辑 → FFmpeg 成片输出**：
   - **极速分镜预演（`playblast` / EEVEE 低采样 24fps）**：先花几秒出灰模/低采动态分镜 MP4 给用户确认运镜、构图与剪辑节奏，确认后再切 Cycles 电影级精渲，节省 90% 算力；
   - **多机位时间轴切换（`tc_cine_build_sequence(shots)`）**：用 Blender `Timeline Markers` 在单场景内自动切换不同机位（远景建立镜头 → 中景叙事 → 特写细节 → 英雄环绕），自动调用本机 **FFmpeg** 合成带帧率（24fps/30fps/60fps）、淡入淡出、宽银幕黑边与可选音轨的 **H.264 MP4 电影成片**（新增 `tedcub_blender` 工具动作 `render_sequence`）。

---

### 支柱 10：骨骼绑定、蒙皮与程序化/游戏动画系统（`tc_rig_*` & `tc_anim_*`）★ 新增核心
> **视角**：资深绑定师（Rigger / Character TD） × 游戏动画师（Animator）  
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`、`packages/web-chat/src/utils/glb-viewer.ts`、`packages/web-chat/src/components/GlbPreviewViewport.tsx`

1. **三大类资产自动绑定内核（`tc_rig_*`）**：
   - **人形/类人角色（`tc_rig_humanoid`）**：自动检测并启用 Blender 官方 **Rigify**，按角色包围盒/关节点自动对齐 `basic_human` / `human` 元骨架 → 生成完整 **IK/FK 控制器 + 极向量（Pole Target）** → `ARMATURE_AUTO` 自动权重蒙皮 + 权重归一化清理；
   - **异形生物 / 四足 / 触手 / 翅膀（`tc_rig_creature`）**：按声明式骨骼树 JSON 自动构建 Armature → 自动装配 **肢体 IK 链 + 旋转限位（`LIMIT_ROTATION`）+ 尾巴/触手/颈部 Spline IK 曲线链** → 自动热力权重蒙皮（彻底解决异形多肢体/触手绑定难题）；
   - **硬表面机械 / 载具 / 变形机甲（`tc_rig_mechanical`）**：采用 **纯刚体骨骼父级（Bone Parenting，零蒙皮拉扯变形）**，内置工业约束原语：
     - 车轮滚动联动（`TRANSFORMATION`：位移距离自动换算车轮滚动角）；
     - 液压活塞双向对准（`DAMPED_TRACK`）；
     - 炮塔/舱门/机械臂/折叠翼枢轴限位（支持百级零件机械联动与变形动画）。
2. **动画十二法则与程序化动作生成器（`tc_anim_*`）**：
   - 自动曲线润色：贝塞尔缓入缓出（Ease In/Out）、**跟随与重叠相位延迟（Overlap / Secondary Motion，让触手、尾巴、天线比躯干慢半拍自然摆动）**、循环无缝修饰器（`CYCLES`）；
   - **内置 6 套高频程序化动作**：`idle_breathe`（呼吸待机）、`walk_cycle`（步态循环）、`creature_tentacle_wave`（异形触手/尾翼波浪）、`mech_transform`（机械展开/变形序列）、`vehicle_drive`（沿路径行驶+转向+悬架颠簸）、`turntable_showcase`（展台缓动旋转）。
3. **游戏引擎动画烘焙与 GLB 播放闭环（NLA + Action Baking）**：
   - `tc_anim_bake_and_export_nla(armature_obj, actions, export_glb=True, export_fbx=True)`：
     - 调用 `bpy.ops.nla.bake` 将所有 IK / Spline IK / 机械约束**烘焙为纯骨骼 FK 关键帧**，把多条动作（`Idle` / `Walk` / `Attack` / `Transform`）规范压入 **NLA Tracks**；
     - 导出标准带骨骼动画的 `.glb` / `.fbx`，直接拖进 Unity / UE5 / Godot / Three.js 即可播；
   - **预览视口同步升级**：在 `GlbPreviewViewport` 中支持解析 glTF `animations`（基础节点 TRS 动画与播放/暂停/动作切换控件），导出后直接在 Tedcub 右侧栏就能看动起来的 3D 资产！

---

### 支柱 11：粒子 VFX、流体火焰烟雾与物理动力学系统（`tc_vfx_*` & `tc_phys_*`）★ 新增核心
> **视角**：影视/游戏特效师（FX Artist / Simulation TD）  
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

1. **粒子与程序化特效（`tc_vfx_particles`）**：
   - 基于 Blender 5.2 原生 **Geometry Nodes Simulation Zone** + 粒子系统，内置 **8 套高频 VFX 预设**：
     - `sparks`（金属焊接/碰撞火花 + 速度拉丝运动模糊）、`embers`（火星余烬上升）、`leaves`（飘浮/旋风落叶，如超跑展厅动态落叶氛围）、`dust_motes`（丁达尔光束空气浮尘）、`rain` / `snow`（天气降水）、`magic_orb`（能量环绕粒子流）、`debris`（爆炸碎屑）；
   - 支持风场/湍流力场（`WIND` / `TURBULENCE` / `VORTEX`）自动挂接与发光着色器。
2. **流体、烟雾与火焰仿真（Mantaflow 自动化封装）**：
   - `tc_vfx_fluid_smoke(domain_bounds, flow_objs, mode="smoke"|"fire"|"fire_smoke"|"explosion", resolution=64, temp_diff=2.0, vorticity=0.5, bake=True)`：
     - 一键搭建 Mantaflow `FLUID (DOMAIN/GAS)` + `FLOW` + 物理体积着色器（`Principled Volume` 绑定火焰黑体温度 `Blackbody Intensity/Temperature` + 烟雾密度与散射）；
   - `tc_vfx_fluid_liquid(domain_bounds, flow_objs, effectors=None, resolution=64, viscosity=0.0, surface_type="water"|"lava"|"slime", bake=True)`：
     - 一键搭建 Mantaflow `FLUID (DOMAIN/LIQUID)` + FLIP 液面网格重构（`use_mesh=True`）+ 自动碰撞体 Effector + 对应材质（清澈折射水、自发光岩浆、异形半透黏液）；
   - 支持在无头模式自动执行 `fluid.bake_all` 并可导出 Alembic（`.abc`）/ OpenVDB（`.vdb`）缓存。
3. **刚体破碎、布料与软体物理（`tc_phys_*`）**：
   - `tc_phys_rigid_body(objs, body_type="ACTIVE"|"PASSIVE", shape="CONVEX_HULL"|"MESH", mass=1.0, friction=0.5, bounciness=0.2)` + 自动烘焙物理缓存；
   - `tc_phys_fracture_simple(obj, shards=24, noise=0.15)`：程序化切片/Voronoi 破碎并自动赋予刚体，实现建筑倒塌、护甲崩裂效果；
   - `tc_phys_cloth(obj, pin_group=None, preset="silk"|"denim"|"leather"|"flag", wind_strength=0.0)`：角色披风、旗帜、战袍、异形翼膜真实飘动；
   - `tc_phys_soft_body(obj, stiffness=0.4, damping=0.2)`：果冻、软体生物囊泡、弹性碰撞挤压（支持烘焙为变形网格或 Shape Keys）。

---

### 支柱 12：仿真训练、合成数据生成与具身智能导出（`tc_sim_*`）★ 新增核心
> **视角**：Sim-to-Real 算法/仿真工程师 × 具身智能（Embodied AI / Robotics）资产管线架构师  
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`、`packages/server/src/routes/blender-studio-routes.ts`

覆盖“仿真训练”的两大核心工业场景：

1. **视觉/多模态 AI 合成训练数据引擎（SDG & 域随机化 — `tc_sim_generate_dataset`，借鉴 `BlenderProc`）**：
   - **域随机化（Domain Randomization）**：自动按种子随机化目标 6D 位姿、球面/半球相机视点、HDRI/色温/光照强度、表面材质粗糙度与颜色微扰、随机背景与干扰物（Distractors）；
   - **全量 Ground-Truth 标注同步输出**（每张样本自动生成配对文件）：
     - `rgb_XXXX.png`（Cycles 真实感图像）；
     - `depth_XXXX.exr` / `depth_XXXX.png`（真实公制深度图）；
     - `normal_XXXX.png`（世界/相机空间表面法线图）；
     - `mask_XXXX.png`（基于 `pass_index` 的实例分割与语义分割掩码）；
     - `annotations.json`（COCO / YOLO 格式 **2D BBox + 3D Oriented BBox + 6D Pose `[R|t]` + 相机内参矩阵 `K`**）；
   - 新增 `tedcub_blender` 工具动作 `sim_dataset`，一句话即可为自定义 3D 模型生成可直接喂给 YOLO / SAM / Depth / 6D Pose 模型训练的高质量合成数据集！
2. **具身智能 / 机器人强化学习物理仿真导出（`tc_sim_export_robotics`）**：
   - **自动质量与惯性张量计算**：基于网格体积与设定密度/质量，自动计算质心（CoM）与 3×3 惯性张量（Inertia Tensor）；
   - **视觉与碰撞网格分离**：自动为每个刚体/连杆生成轻量化凸包碰撞体（`collision_*.obj/.stl`）与视觉网格（`visual_*.glb/.dae`）；
   - **三大主流物理仿真引擎格式一键导出**（新增 `tedcub_blender` 工具动作 `sim_export_robotics`）：
     - **URDF（`.urdf`）**：自动把支柱 10 的机械/机器人骨架关节（`revolute` / `prismatic` / `continuous` / `fixed`）+ 限位 + 视觉/碰撞网格 + 质量惯性打包为标准 ROS2 / PyBullet / Isaac Sim / Genesis 可直接加载的资产包；
     - **MJCF（`.xml`）**：生成 **MuJoCo / Genesis** 兼容 XML 场景与关节驱动定义；
     - **USD（`.usd/.usdc`）**：调用 Blender 原生 `bpy.ops.wm.usd_export` 导出 **NVIDIA Isaac Sim / Isaac Lab / Omniverse** 场景资产，实现“Tedcub 造高保真 3D 资产与场景 → 一键送入仿真器做强化学习/模仿学习训练”的完整闭环！

---

## 四、重写 AAA 游戏美术与电影级全流程 SOP（`skills/blender-ai-studio/SKILL.md`）

1. **Search-First（先搜后造）铁律**：内置工具不足时，先检索 GitHub & X 的 Blender 开源插件/GeoNodes/笔刷/技能，评估兼容后复用；无合适轮子再自研。
2. **资产类型自动路由**：
   - 硬表面载具 / 武器 / 建筑 / 机甲 → **支柱 2（曲面放样+硬表面）+ 支柱 3（PBR/展厅）+ 支柱 10（刚体机械绑定）**；
   - 异形生物 / 怪兽 / 角色 / 风格化有机体 → **支柱 1（双引擎雕刻 + Voxel Remesh）** 或 **支柱 6（概念图 → 图生 3D → Blender 雕刻精修）+ 支柱 10（Rigify / 异形骨骼绑定）**；
   - 完整场景 / 关卡沙盘 → **支柱 4（比例人偶 + 地形 + 模块化白盒 + 泊松散布 + 体积雾）+ 支柱 8（电影级灯光/Gobo/Light Linking）**；
   - 预告片 / 展示短片 / 运镜分镜 → **支柱 9（先出 EEVEE 极速动态分镜 Animatic 验收运镜节奏 → 再切 Cycles 多机位精渲 + FFmpeg 封装 MP4）**；
   - 火花 / 落叶 / 烟火 / 液体 / 破碎 / 布料特效 → **支柱 11（Geometry Nodes 粒子 + Mantaflow 烟火液体 + 刚体/布料/软体缓存烘焙）**；
   - AI 视觉训练集 / 机器人仿真资产 → **支柱 12（域随机化 SDG 生成 RGB+Depth+Normal+Mask+6D-Pose 数据集，或导出带惯性张量与凸包碰撞体的 URDF/MJCF/USD 资产包）**。
3. **硬性美术红线（禁止偷懒）**：
   - 严禁直接用未倒角、未细分的 Cube/Cylinder 堆砌主形体；
   - 严格遵守 **70% 大型剪影 / 20% 中型结构 / 10% 微型细节** 层次律。
4. **强制 3 阶段视觉自检门禁（Visual QA Gate）**：
   - **Stage 1（白模剪影关）**：渲染 `clay` 多视图 → `read_file` 审图验收比例、剪影、落地；
   - **Stage 2（雕刻/细节 + Lookdev 关）**：挂 PBR 材质 + 展厅布光/HDRI + Glare → `read_file` 审图修穿模、塑料感与曝光；
   - **Stage 3（游戏交付关）**：按需执行 `game_export`（PBR 贴图烘焙 + LOD + 碰撞体 + TA 质检）→ 交付 `.blend` / `.glb` / 展厅成片。

---

## 五、分阶段实施计划与验收标准

| 阶段 | 范围 | 涉及文件 | 实证验收标准 |
| :--- | :--- | :--- | :--- |
| **Phase 1：雕刻 + 曲面 + PBR + 地编内核 + SOP + 工艺手册** | 支柱 1（双引擎雕刻）、支柱 2（曲面/硬表面）、支柱 3（16 套 PBR + 展厅 + Glare）、支柱 4（地编地形/散布/雾）、重写 `SKILL.md`（含 Search-First 规则）+ 沉淀 `references/craft-playbook.md` 行业工艺避坑手册 + 代码级自动前置检查 | `packages/server/src/blender-bridge-addon.ts`<br>`skills/blender-ai-studio/SKILL.md`<br>`skills/blender-ai-studio/references/craft-playbook.md` | 单元测试全绿；本地 Blender 5.2 实跑一个高难度异形雕刻/流线资产，Cycles 渲染图具备明显有机曲面、肌理细节与展厅反射 |
| **Phase 2：游戏烘焙 + LOD + 混合图生 3D** | 支柱 5（`game_export` 烘焙 ORM/Normal/Albedo + LOD 链 + 碰撞体 + TA 质检）、支柱 6（打通 ComfyUI/Tripo/Meshy 异步闭环） | `packages/server/src/blender-bridge-addon.ts`<br>`packages/server/src/blender-studio-plugin.ts`<br>`packages/server/src/routes/blender-studio-routes.ts`<br>`packages/server/src/blender-studio.test.ts` | 烘焙后导出的 `.glb` 内嵌完整贴图（文件体积与 glTF JSON `images/textures` 非空验证），LOD0/1/2 面数递减正确，测试全绿 |
| **Phase 3：展厅级实时 PBR 预览视口** | 支柱 7（完整 glTF2 节点矩阵与贴图解析 + WebGL2 GGX PBR + Studio IBL + TA 诊断通道 + 基础动画播放） | `packages/web-chat/src/utils/glb-viewer.ts`<br>`packages/web-chat/src/components/GlbPreviewViewport.tsx`<br>`packages/web-chat/src/components/BlenderStudioCard.tsx` | TypeScript 类型检查 + 单元测试全绿；多部件带贴图 `.glb` 在预览窗中位置精准、法线/金属度/自发光/环境反射清晰、诊断通道切换与动画播放无报错 |
| **Phase 4：高级灯光、电影制作与骨骼绑定动画** | 支柱 8（7 套电影布光/物理色温/Gobo/Light Linking/Compositor/AOV EXR）、支柱 9（电影镜头/6 大运镜/希区柯克变焦/动态分镜/多机位 FFmpeg 成片）、支柱 10（Rigify 人形 + 异形 Spline IK + 机械刚体约束 + 6 套程序化动作 + NLA 烘焙） | `packages/server/src/blender-bridge-addon.ts`<br>`packages/server/src/blender-studio-plugin.ts`<br>`packages/server/src/routes/blender-studio-routes.ts`<br>`packages/server/src/blender-studio.test.ts`<br>`skills/blender-ai-studio/SKILL.md` | 单元测试全绿；本地 Blender 5.2 实跑一个带骨骼动画 + 电影级 Gobo/逆光布光 + 多机位运镜的短片，输出可直接播放的 24fps MP4 成片与带 NLA 动画的 `.glb` |
| **Phase 5：粒子流体 VFX 与仿真训练闭环** | 支柱 11（8 套粒子 VFX + Mantaflow 烟火/液体 + 刚体破碎/布料/软体物理）、支柱 12（域随机化 SDG 合成数据集 RGB/Depth/Normal/Mask/6D-Pose + 物理惯性/碰撞体 + URDF/MJCF/USD 仿真资产导出） | `packages/server/src/blender-bridge-addon.ts`<br>`packages/server/src/blender-studio-plugin.ts`<br>`packages/server/src/routes/blender-studio-routes.ts`<br>`packages/server/src/blender-studio.test.ts`<br>`skills/blender-ai-studio/SKILL.md` | 单元测试全绿；实测生成一组带 `rgb/depth/normal/mask/annotations.json` 的合成训练数据 + 一份结构合法的 `.urdf`/`.xml`/`.usd` 机器人仿真包 + 粒子/烟雾渲染图 |

---

## 六、3D 行业核心工艺经验库与实操细节手册（Craft Playbook）

> **核心原则**：工具函数只是“笔”，决定成片是“工业级大片”还是“新手积木”的，是行业沉淀下来的**基础规范、拓扑内功、笔刷配伍、Lookdev 物理校准、烘焙排雷与灯光法则**。本章节内容在实施阶段将同时落地为两层保障：
> 1. **知识层**：写入 `skills/blender-ai-studio/references/craft-playbook.md`，供 AI 按任务类型按需加载；
> 2. **代码护栏层**：直接固化进 `tedcub_helpers`（例如 `tc_clear_scene()` 自动锁死公制单位/裁剪面/AgX/集合层级，雕刻前自动 Apply Scale + 查法线，烘焙前自动锁 `Non-Color` 与 Padding）。

---

### 6.0 项目初始化：统一场景单位、坐标系、裁剪面与命名规范（第一步决定成败）

很多新手和 AI 脚本做出来的模型“景深全糊、灯光过曝/全黑、流体像慢动作糖浆、导进引擎大 100 倍或躺倒在地”，根源全是**场景初始化没做规范**：

1. **统一公制单位与真实世界尺度（强制固化进 `tc_clear_scene()`）**：
   - `Unit System = METRIC`、`Unit Scale = 1.0`、`Length = METERS`；
   - **必须按真实世界米制尺寸建模**：标准人高 `1.75~1.80m`、门洞 `2.1~2.4m`、桌面高 `0.75m`、超跑长 `4.5~4.8m / 宽 2.0m`。物理灯光平方反比衰减、相机景深光圈、Mantaflow 流体速度、刚体质量与机器人 URDF 全部严格依赖真实米制尺度！
2. **坐标轴朝向、变换归零与 Pivot/Origin 规范**：
   - **变换归零**：导出/雕刻/加修改器前必须 `Ctrl + A` → **Apply Scale**，确保物体 `Scale = (1.0, 1.0, 1.0)`；
   - **Pivot（原点）铁律**：
     - 道具/建筑/载具：原点置于**底部几何中心（Z = 0 严丝合缝贴地）**；
     - 角色/骨骼网格：原点置于**双脚中间地面 `(0, 0, 0)`**，与 Root Bone 对齐；
     - 活动部件（车轮/炮塔/舱门/机械臂）：原点严格置于**真实机械旋转轴心**；
   - **引擎导出轴向对齐**：Blender 原生 `Z-Up, -Y Forward`；导出 **glTF/GLB** 自动转 `Y-Up, -Z Forward`（原生适配 Three.js / Godot / Unity glTFast / UE5）；导出 **FBX** 时开启 `Apply Scalings = FBX_ALL` 并显式指定目标引擎 Forward/Up。
3. **相机与视口裁剪面（防 Z-Fighting 深度缓冲闪烁）**：
   - 视口与相机 `clip_start` 设为 **`0.05m ~ 0.1m`**，`clip_end` 按场景大小设 `200m ~ 1000m`；切忌把 `clip_start` 设成 `0.001m` 又配超大 `clip_end`，会直接打爆 24-bit 深度缓冲精度导致画面疯狂闪烁；
   - 清理所有重叠共面（Coincident Faces）与内部不可见废面（Interior Faces）。
4. **工业级命名与集合分层（杜绝 `Cube.001` 地狱）**：
   - 资产命名前缀：`SM_`（静态网格）、`SK_`（骨骼网格）、`M_` / `MI_`（材质）、`T_<Name>_BC / _N / _ORM / _E`（贴图）、`UCX_`（碰撞体）、`Anim_`（动画剪辑）、`CAM_`（机位）、`LGT_`（灯光）；
   - 大纲集合固定分层：`00_Reference`（1.8m 人偶/蓝图，渲染隐藏）→ `01_Hero_Asset` → `02_Environment` → `03_Rig_Anim` → `04_Lighting_Cam` → `05_VFX_Sim`。
5. **色彩管理基线**：
   - 建场即锁定 **`AgX`**（兜底 `Filmic`），严禁在默认 `Standard` 空间下调材质和打光（高光直接死白裁切、色相偏移）。

---

### 6.1 硬表面与细分曲面（SubD）拓扑、极点、卡线与修改器栈铁律

1. **四边面与极点（Poles）规则**：
   - 曲面区域严禁出现 **N-gon（>4 边面）**，Catmull-Clark 细分遇到 N-gon 必现放射状捏皱黑斑；
   - **3-Pole / 5-Pole 极点必须推到平坦面上**，绝不放在倒角棱线、圆柱曲率变化处或高光反射主路径上。
2. **卡线（Holding Edges）vs 加权法线（Weighted Normals）双路线**：
   - **影视高模 SubD 路线**：采用 **3-Loop System**（主折角边 + 两侧紧贴的支撑卡线），卡线间距决定倒角锐度，且卡线需在平坦区安全终止（不可无脑绕满全模浪费面数）；
   - **游戏硬表面中低模路线**：用 **单段/双段倒角 + `Weighted Normal` 修改器**，强制顶点法线贴合大平面法向——无需大量卡线也能在极低面数下获得镜面级平直反射、彻底消灭曲面渐变发黑！
3. **修改器栈绝对顺序铁律（顺序错一步全盘崩）**：
   - 标准顺序：**`Mirror`（必开 Clipping） → `Boolean`（Exact） → `Array` → `Solidify`（必开 Even Thickness + High Quality Normals） → `Bevel`（Limit=Weight/Angle） → `Subdivision Surface`（永远压底）或 `Weighted Normal`（非 SubD 硬表面压底）**。
4. **细分/导出前 5 项 Pre-Flight 体检**：
   - [ ] Face Orientation 全蓝（法线全部朝外，无红面翻转）；
   - [ ] `Merge by Distance` 清除重影顶点；
   - [ ] 清除 `Loose Geometry`（悬空孤立点/线）；
   - [ ] `Scale = (1, 1, 1)` 已应用；
   - [ ] `Shade Smooth` 已开启（配合 Weighted Normal 或 SubD）。

---

### 6.2 雕刻前模型布线与拓扑预处理铁律（为什么不预处理一雕就崩？）

1. **必须先应用缩放（`Apply Scale`）**：
   - 未应用非均匀缩放（如 `scale=(2, 0.5, 1)`）时，雕刻笔刷会变成椭圆拉扯，Voxel Remesh 的体素尺寸会严重失真，Bevel 倒角也会一边宽一边窄。
   - **护栏**：`tc_sculpt_*` 入口强制自动执行 `transform_apply(scale=True)`。
2. **严禁用 `UV Sphere` 做雕刻基底，布线必须“近似正方形且密度均匀”**：
   - `UV Sphere` 上下两极有高极点（Pole）和密集细长三角形，一刷就出现放射状星形褶皱与夹捏；长条形拉伸面也会导致笔刷在不同方向分辨率不一致。
   - **正确做法**：用 **细分立方体（Subdivided Cube → Cast Sphere）**、**IcoSphere** 或 **Metaball 转网格** 起手，并执行 **Voxel Remesh** 将全模型统一为均匀四边面网格。
3. **封闭流形与统一法线**：
   - 存在破洞、重叠双面或翻转法线的网格在 Voxel Remesh 时会炸裂成空壳或内外穿插。
   - **护栏**：雕刻/体素融合前强制自动执行 `remove_doubles` → `fill_holes` → `recalc_face_normals(outside)`。
4. **体素密度“阶梯式迭代法”（严禁一开始就拉到百万面，硬表面严禁开 Dyntopo）**：
   - **Dyntopo（动态拓扑）** 只适合有机生物拉出细长触手/尖刺等拓扑剧烈拉伸的局部，它产生的不规则三角面会让硬表面直线和倒角充满锯齿；
   - **硬表面与常规雕刻标准节奏（Voxel Cycle）**：
     - **Stage 1（粗大型）**：大 `voxel_size`（低面数），用 `Grab / Clay Strips / Flatten` 定大剪影与大转折面，画面最干净、绝无波浪感；
     - **Stage 2（中级结构）**：`voxel_size` 减半重拓扑，削出清晰倒角、装甲分块与肌肉起止点；
     - **Stage 3（高频细节）**：再降 `voxel_size` 或切 `Multires`，刻面板缝、铆钉、鳞片、毛孔。

---

### 6.3 硬表面雕刻 vs 有机生物雕刻：常用笔刷配伍与效果速查

#### A. 硬表面雕刻核心 8 笔刷（机甲 / 载具 / 科幻武器 / 工业件）

| 笔刷 | 真实效果与视觉特征 | 典型用途 | 老手秘诀（Falloff & 参数） |
| :--- | :--- | :--- | :--- |
| **`Clay Strips`** | 铺设方形平头黏土块，自带硬朗边界 | 快速堆叠厚重装甲板、加强筋、凸起结构 | 方形衰减 + 适度间距，比圆头 `Clay` 快 3 倍出硬块面 |
| **`Scrape`（刮平）** | 只削平高于参考平面的凸起，保留凹槽 | 削出硬表面切面、清理交接处鼓包 | **Falloff 必须改 Sharp/Box**，否则边缘发圆 |
| **`Multiplane Scrape`** | **硬表面灵魂笔刷**：同时采样两个相交平面 | 一笔削出极度锐利的 90° 棱线、外倒角与内折角 | 机甲棱角与装甲切面必用，配合高光 Matcap 检验直度 |
| **`Flatten`（拍平）** | 把笔刷范围内的起伏拉向同一平均平面 | 消除装甲板的“枕头感/软塌鼓包” | 大半径低强度多扫两遍，得到绝对平整工业面 |
| **`Crease` / `Draw Sharp`** | 压出锐利窄沟槽并向中心轻微收紧 | 装甲分缝（Panel Line）、机械接缝、散热槽 | 必开 **Stabilize Stroke（延迟平滑）** 杜绝手抖锯齿 |
| **`Pinch`（捏合）** | 把周边顶点向笔触中心线拉拢收锐 | 在 `Scrape` 之后沿棱线补一笔，让高光边如刀锋 | 强度不宜过高（`0.25~0.4`），防顶点叠死 |
| **`Box / Lasso Trim`** | 实时布尔切刀，沿视角直线/套索切掉体积 | 一刀切出笔直斜面、通孔、削平底座 | 切完配合 `Voxel Remesh` 均匀化切口布线 |
| **`Mask + Mask Extract`** | 遮罩保护 + 一键提取带厚度的独立新物体 | 在曲面主体上直接长出贴合的外挂护甲、绑带、徽章 | 提取后自动 `Solidify` + `Bevel`，零穿模且层次拉满 |

> **硬表面自检秘诀**：验收硬表面是否“像揉烂的橡皮泥”，**绝不能只看哑光灰模**——必须切到**高光红蜡/镀铬反射材质（Shiny Matcap / Strip Softbox）**，只要曲面上的高光条纹扭曲呈波浪状，就说明平整度不过关，需要用 `Flatten / Smooth Mesh Filter` 返工。

#### B. 有机生物 / 异形雕刻核心 7 笔刷（怪兽 / 角色 / 岩石 / 植物）

| 笔刷 | 真实效果与视觉特征 | 典型用途 | 老手秘诀 |
| :--- | :--- | :--- | :--- |
| **`Grab` / `Elastic Deform`** | 整体拖拽形体；`Elastic` 保持体积不拉扯 | 第一步调剪影比例、拉颌骨/肩宽/流线弧度 | 先大笔刷调准剪影，剪影不对细节全白费 |
| **`Snake Hook`** | 像拉麦芽糖一样把表面拽出长条分支 | 异形触手、角、尾巴、翼刺、树根 | 拽长后必补一次 `Voxel Remesh` 防止拉伸面过稀 |
| **`Clay` / `Clay Strips`** | 沿解剖/肌理方向堆叠体积 | 肌肉群、骨骼隆起、异形甲壳层叠 | 笔触顺着肌肉走向画，不要乱涂 |
| **`Inflate`（膨胀）** | 沿顶点法线向外鼓胀（反相为收缩） | 饱满眼睑、发光囊泡、嘴唇、指节、软体生物 | 配合局部遮罩做出紧绷的皮囊张力 |
| **`Crease`（折痕）** | 压出锐利深沟与两侧微隆起 | 眼窝、嘴裂、骨缝、关节褶皱、岩石裂隙 | 沟槽处后续叠加 AO 压暗，立体感翻倍 |
| **`Smooth`（平滑）** | 拉普拉斯柔化凹凸过渡 | 衔接肌肉块面、消除体素阶梯感 | **大忌：猛刷 Smooth！** 会把所有体块刷成“融化的蜡烛”，始终保持低强度（`0.15~0.3`） |
| **`Alpha Stamp`（图章）** | 灰度高度图局部压印高频微观肌理 | 鳞片、毛孔、血管、岩石风化裂纹、蜂窝纹 | 只在最后 10% 高频细节阶段做，且留出“呼吸区”（疏密对比，不要全身涂满） |

---

### 6.4 拉开“业余 vs 专业大片”差距的 6 大 Lookdev 与质感细节

| 维度 | 业余/AI 常见毛病 | 专业主美/TA 工业做法 |
| :--- | :--- | :--- |
| **1. 边缘倒角（Micro-Bevel）** | 数学级 90° 锐边，完全抓不到边缘高光 | 现实世界不存在绝对 90° 刀刃边！所有硬边必须带微小几何倒角或 Shader `Bevel` 节点，让光线沿边缘拉出细亮高光条 |
| **2. 粗糙度变化（Roughness Variation）** | 给 BSDF 填死一个单一数字（如 `Roughness=0.2`），像假塑料 | **粗糙度是真实感第一灵魂**：必须用多层 `Noise + ColorRamp` 模拟指纹、微划痕、油污、磨光区与积灰区的微妙反光差异 |
| **3. 物理反照率校准（PBR Albedo）** | 纯黑 `0.0` 或纯白 `1.0`；随意填 `Metallic=0.4` | 现实无纯黑纯白：最黑炭漆/橡胶 Albedo 保持 `0.02~0.04`，最白雪/纸不超过 `0.80~0.85`；非金属 `Metallic=0`、纯金属 `Metallic=1`（过渡区仅限锈蚀/漆面剥落遮罩） |
| **4. 统一纹素密度（Texel Density）** | 大面板糊成马赛克，小螺丝反而占半张 2K 图 | 整套资产强制统一纹素密度（如主机游戏 `10.24 px/cm`），用 UV 棋盘格校验每个部件格子大小一致 |
| **5. 中性 Lookdev + `False Color` 检曝** | 一上来就打花哨彩灯盲调材质，曝光靠猜 | 先在**中灰中性棚 + 多组标准 HDRI**下调准材质，再切 **`False Color` 伪彩色视图**检查曝光（确认无大片红色过曝死白、无大片紫色死黑压垮细节），最后才进电影风格布光 |
| **6. 视觉呼吸区（Areas of Rest）** | 全身上下糊满噪波、铆钉、鳞片，脏乱没重点 | 严格执行 **70/20/10 疏密对比**：高频细节只聚集在结构转折、接缝与视觉焦点，大块主平面必须留出干净的反射呼吸区 |

#### 6.4.2 殿堂级光学现象实战规范（丁达尔 / 焦散 / 菲涅尔 / SSS / 各向异性 / 薄膜干涉 / 色散）

这是让 3D 画面从“看得过去”一跃跨进“电影/次时代大作”的 **7 大光学杀手锏**：

| 光学现象 | 视觉作用（为什么瞬间高级） | Blender 5.2 Cycles 正确工程参数与避坑细节 |
| :--- | :--- | :--- |
| **1. 丁达尔效应（Tyndall / 体积耶稣光）** | 光柱穿透窗缝/树冠/烟尘形成可见体积光束，空间纵深与史诗感拉满 | **严禁直接给全局 World 加 Volume**（会挡死无限远太阳/HDRI 导致全黑！）；必须建**局部体积盒**挂 `Principled Volume`：低 `Density (0.005~0.03)` + **灵魂参数 `Anisotropy = 0.55~0.85`（强前向散射）** + 3D Noise 密度起伏 + 窄 `Spread` 聚光/Gobo 切出光柱；渲染设 `Volume Bounces = 0~1`、`Step Rate = 2~4` 防噪点爆炸 |
| **2. 焦散（Caustics：折射/反射光斑）** | 玻璃杯底水纹光斑、泳池底光网、水晶/金属内壁聚焦亮斑，消除玻璃阴影“死黑” | **双路线**：① **物理 MNEE 焦散**（光源开 `Shadow Caustics` + 折射体开 `Cast Shadow Caustics` + 受光面开 `Receive Shadow Caustics`，无需万级采样）；② **高速艺术焦散**（用 `Light Path: Is Shadow Ray` 混合 `Glass` 与带 Voronoi 波纹的 `Transparent BSDF`，64 采样秒出通透光斑且彻底干掉玻璃黑影） |
| **3. 菲涅尔效应（Fresnel & Grazing）** | 物体在掠射角（边缘切线方向）反射骤增，让曲面轮廓自带真实通透反光 | 按物理设置精准 **IOR**（水 `1.333`、玻璃 `1.50`、清漆/皮肤 `1.46`、钻石 `2.417`）；车漆/甲壳叠 **双层清漆 `Coat Weight + Coat IOR`**；布料/丝绒/皮肤开 **`Sheen Weight` 绒毛掠射泛白**；全息/能量护盾用 `Layer Weight (Fresnel)` 做中心透明、边缘发光 |
| **4. 次表面散射（SSS）** | 光线穿透表皮在内部散射透出红/绿温润光，彻底告别“实心石膏像/塑料人” | 皮肤/耳朵/玉石/蜡烛/异形半透囊泡必开 `Subsurface Weight` + 精准 `Subsurface Radius`（皮肤偏红 `(1.0, 0.2, 0.1)`、玉石偏翠绿），配合强逆光立刻出通透生物质感 |
| **5. 各向异性拉丝高光（Anisotropic）** | 拉丝钛金、不锈钢锅底、唱片、头发、碳纤维呈现标志性“扇形/圆弧金属高光” | 启用 `Anisotropic (0.6~0.9)` + 切向/径向 `Anisotropic Rotation`（配合 UV 或径向 Tangent 节点），彻底区别于廉价的圆形点状高光 |
| **6. 薄膜干涉虹彩（Thin-Film Iridescence）** | 烧蓝钛合金排气、油膜、肥皂泡、异形甲壳随视角呈现紫→蓝→青→金渐变 | 用 `Layer Weight (Facing/Fresnel)` 驱动 `ColorRamp (B-Spline/HSV)` 混合清漆反射色或金属底色，旋转相机时色彩自然流转 |
| **7. 光学色散（Dispersion）** | 水晶、宝石、厚玻璃边缘按波长析出微妙的彩虹棱镜色边 | 玻璃/水晶材质按需开启色散（或轻微拆分 R/G/B 三个不同 IOR 如 `1.51 / 1.52 / 1.53` 的 Glass BSDF 叠加 `Add Shader`），特写镜头质感直接拉满 |

---

### 6.5 重拓扑、UV 拆缝与法线烘焙避坑铁律（High-to-Low 必背）

1. **UV 拆缝与硬边黄金法则**：
   - **凡是标记为硬边（Sharp Edge / 夹角 ≥ 70° 折角）的边，必须切 UV Seam！**（反之，UV Seam 处不必强制硬边）；
   - 若 90° 硬折角不拆 UV 强行全平滑烘焙，法线贴图被迫用剧烈色彩渐变去补偿，进游戏引擎后必现发黑、接缝白线与 Mipmap 闪烁。
2. **低模重拓扑“剪影优先”**：
   - 省面要省在平坦区域，**严禁在轮廓转折（轮拱、肩部、曲面边缘）过度减面**导致剪影发锯齿；
   - 变形关节（肘、膝、指、颈）必须保留至少 **3 条环形循环边（3-Loop Joint Topology）** 支撑弯曲不塌陷。
3. **UV 排布与 Padding**：
   - 硬表面 UV 岛尽量横平竖直拉直（减少斜线像素锯齿）；
   - 岛屿间距与烘焙 **Margin/Padding 必须 ≥ 16px（2K 图建议 16~32px）**，防止游戏引擎远距离 Mipmap 采样渗入背景黑边。
4. **烘焙 Cage（笼体）与色彩空间**：
   - 复杂凹槽高模烘低模时，优先沿顶点法线外推生成 Cage（避免均匀整体缩放导致射线斜射扭曲细节）；
   - **致命红线**：`Normal`、`Roughness`、`Metallic`、`AO` 贴图节点色彩空间必须设为 **`Non-Color`**，只有 `BaseColor` 和 `Emissive` 用 `sRGB`！

---

### 6.6 地编、高级灯光、绑定动画与仿真训练避坑要点

- **场景地编**：
  - 始终以 **1.8m 人偶标尺** 校准门窗/台阶/载具尺寸；
  - 散布植物与岩石必须有 **随机偏航 + `0.75~1.35` 缩放抖动 + 坡度遮罩 + 微嵌地面 1~3cm**（严禁悬空、严禁“军训排队式”等距排列）；
  - 镜头必须构建 **前景（遮挡/框景）→ 中景（主体）→ 远景（轮廓+空气透视雾）** 三层纵深。
- **高级灯光师**：
  - **“减法布光”高于“加法布光”**：先压暗世界环境底光，再放主光确立阴影方向与明暗比，最后用窄 `Spread` 轮廓光抠出剪影；
  - 善用 **色温冷暖对比**（如 3200K 暖主光 + 7500K 冷辅光）与 **Light Linking**（主角光只打主角，背景不发灰）；
  - 避免“平光死白”与“全黑死角”，暗部靠环境反射保留层次。
- **骨骼绑定与动画**：
  - 硬表面机甲/载具严禁自动权重蒙皮（会拉丝扭曲装甲），必须使用 **纯刚体 Bone Parenting**；
  - 动画严禁线性匀速直线（Linear）：必须有 **缓入缓出（Ease In/Out）**、**预备动作（Anticipation）** 与 **延迟跟随（尾巴/触手/披风比躯干晚 2~4 帧）**；
  - 导出给游戏引擎前必须执行 **NLA Bake**，把 IK/约束全部烘焙为纯 FK 关键帧。
- **粒子流体与仿真训练**：
  - Mantaflow 流体 Domain 必须紧贴实际运动包围盒（域边长多 2 倍，体素计算量暴涨 8 倍）；
  - 导出 URDF/MJCF 给 Isaac Sim / MuJoCo / Genesis 前，必须保证单位为公制米（m）、质量 > 0、惯性张量正定、碰撞体采用轻量化凸包（Convex Hull）而非十万面渲染高模。

---

## 七、待确认决策项

1. **实施范围**：是否 **Phase 1 ~ Phase 5 一次性全部实施**？
2. **实测验证样本**：全部实现完成后，你想用哪类项目做本地 Blender 5.2 的首轮 100X 全流程实测？
   - **选项 A**：异形生物/科幻怪兽（主测 **雕刻 + Alpha 鳞片 + SSS/虹彩甲壳 + 异形骨骼/触手动画 + 烟雾/浮尘粒子 + 伦勃朗电影短片**）
   - **选项 B**：流线型概念超跑/变形机甲（主测 **曲面放样 + 机械刚体绑定 + 飘浮落叶/火花粒子 + 展厅条形灯带反射 + 多机位运镜预告片 + URDF 导出**）
   - **选项 C**：微缩奇幻/科幻关卡沙盘（主测 **地形 + 泊松散布 + 液体/烟火 + Gobo/体积雾 + 摇臂穿越运镜 + 合成训练数据集 SDG 输出**）
