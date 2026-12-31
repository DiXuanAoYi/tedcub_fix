# Tedcub 100X 全栈 3D 游戏美术、电影制作、粒子流体 VFX 与仿真训练全流程改造设计方案（V3 最终定稿）

> **视角**：高级技术美术（Senior TA） × 场景地编 × 3D 主美 × 高级灯光渲染师 × 电影摄影指导 × 绑定动画师 × 特效仿真工程师（FX/Sim TD） × AI Agent 系统架构师\
> **状态**：**V3 最终定稿（已整合 14 项全网/游戏美术社区硬核增量，Phase 1–5 全面实施）**\
> **参考调研**：X 平台 Gemini 4 Neon 3D 案例合集（`@iamfakhrealam/status/2129496167524507917`）、GitHub Blender 5.2 & 3D AI 开源生态、以及知乎 / B 站 / YouTube / ArtStation / GGAC / 站酷 / 微元素（Element3DS）/ SurfCG / CGJoy 一线实战工艺经验

---

## 一、现状诊断：为什么我们现在的 3D 产出“像积木、发灰、导出更丑、跑不稳”？

对照检查项目现有 3D 模块（`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`、`packages/web-chat/src/components/GlbPreviewViewport.tsx`、`packages/web-chat/src/utils/glb-viewer.ts`、`skills/blender-ai-studio/SKILL.md`），共存在 **6 个结构性断层**：

| 断层维度 | 当前项目现状 | AAA / 爆款 3D 工业标准（2026 & Blender 5.2 LTS） | 造成的直接后果 |
| :--- | :--- | :--- | :--- |
| **0. 底层兼容与 Agent 工程护栏** | 沿用 3.x/4.x API 假设，无增量快照与空间穿模校验，AI 自由拼写大段 `bpy` 易静默报错 | **Blender 5.2 LTS 兼容抽象层**（Slotted Actions / Brush Type / 5.2 GeoNodes）+ **Typed 工具分层** + 增量 `.blend` Checkpoint 回滚 + AABB 穿模/悬空体检 + 开源资产库直连 | 脚本在 Blender 5.2 报错崩盘，多步修改“改一步毁全盘”，场景资产全靠手写效率低 |
| **1. 几何与雕刻内核** | `tedcub_helpers` 无曲面放样、无体素雕塑、无硬表面倒角管线、无雕刻笔刷引擎 | 截面放样（Loft）+ 扫掠（Sweep）+ 细分折痕（SubD/Crease）+ 体素/SDF 融合 + 雕刻笔刷（Clay/Crease/Grab/Pinch/Alpha） | AI 只能堆叠 `Cube/Cylinder/Sphere`，异形与流线体直接退化成“乐高积木” |
| **2. 材质与 Lookdev** | `tc_make_material` 仅单色 Principled BSDF；`tc_add_studio_lighting` 仅灰底 + 3 盏普通面光 | 程序化 PBR（AO 缝隙压暗 + Pointiness 边缘磨损 + Bevel 边缘高光 + 微表面法线 + SSS）+ AI 彩绘贴图（Hunyuan3D-Paint）+ 展厅弯墙 + 条形灯带/HDRI + Glare 辉光 | 表面像廉价塑料，金属与车漆无环境反射，灯带不发光，复杂图案画不出 |
| **3. 重拓扑、烘焙与游戏/仿真交付** | `tc_optimize_asset` 仅做 Decimate + Smart UV；**无四边面重拓扑、无贴图烘焙、无多凸包分解、无 VAT/Flipbook 桥接** | QuadriFlow 四边面重拓扑 + 曲率智能 UV/UDIM/纹素密度 + High-to-Low 烘焙（引擎差异通道自动映射）+ LOD0/1/2 + **CoACD 多凸包碰撞体** + **VAT/Flipbook VFX 导出** + **`UsdPhysics` 物理写入** | 导出 `.glb` 变纯色灰泥；凹面物体被单凸包封死；烟火破碎无法进游戏引擎；USD 进 Isaac Sim 缺物理属性 |
| **4. 实时预览视口** | `GlbPreviewViewport.tsx` + `glb-viewer.ts` 是手写 WebGL1 Blinn-Phong：**未解析 `gltf.nodes` 世界矩阵**，**完全忽略 UV 和所有 PBR 贴图** | 完整 glTF 2.0 节点矩阵 + 全部 PBR 贴图解析 + WebGL2 Cook-Torrance GGX + Studio IBL + ACES 色调映射 + TA 诊断通道 + 骨骼/形态键动画播放 | 多部件 GLB 错位/塌陷，贴图不显示，光影灰暗廉价 |
| **5. 工具发现与外部生态** | `generate_3d` 仅为占位返回 `ok: false`；缺毛发、表情口型、动捕与 3DGS 实景融合 | **Search-First（先搜 GitHub/X 再自研）** + TRELLIS.2/Hunyuan3D-2.1/PartPacker 异步闭环 + 3DGS Real-to-Sim + 强制 VLM 独立验收门禁 | 异形生物硬靠代码凑效果极差，角色无毛发无表情，重复造劣质轮子 |

---

## 二、GitHub & X 生态调研与「先搜后造（Search-First）」能力发现机制

### 2.1 本轮外部生态调研结论（哪些能复用/借鉴，哪些必须自研）

| 能力域 | GitHub / X 现有成熟方案 | 兼容性与评估 | 我们的采纳策略 |
| :--- | :--- | :--- | :--- |
| **Agent 工程护栏与 MCP 架构** | `dcc-mcp/dcc-mcp-blender`（原生适配 4.5 LTS & 5.2.1，200+ 类型化 Schema）；`ahujasid/mcp-for-blender`（多视角/线框/资产库）；`richard-guyunqi/BlenderGym-Open`（Generator+Verifier 独立 VLM 评审） | 纯 Python/TypeScript 架构模式，极易吸收进 Tedcub 现有插件 | **全面吸收架构**：建立 **支柱 0**（Blender 5.2 API 兼容层 + 类型化高阶工具 + Checkpoint 回滚 + AABB 穿模体检 + PolyHaven/ambientCG 资产直连 + 独立 VLM 验收） |
| **程序化雕刻笔刷** | `bpy.ops.sculpt.brush_stroke`（需 `VIEW_3D` 上下文）；`remi-blender-addon`；`remesh_with_mat.py`（KDTree 材质投影） | `sculpt.brush_stroke` 仅 Live GUI 可用；Blender 5.2 中 `brush.sculpt_tool` 已改名为 `brush.sculpt_brush_type` | **双引擎自研 + 借鉴**：无头模式自研数学场雕刻内核（BMesh + Voxel Remesh + KDTree 材质投影 + Alpha 浮雕）；Live 模式接入 5.2 原生 `sculpt.brush_stroke` |
| **重拓扑、智能 UV 与纹素密度** | Blender 内置 **QuadriFlow**；`PieroFra/intelligent_uv`（已在 Blender 5.2 LTS 通过 341 项无头测试，支持曲率拆缝/SLIM/UDIM）；`mrven/Blender-Texel-Density-Checker` | 均为纯开源成熟方案，完美解决 `Decimate + Smart UV` 的拓扑与接缝灾难 | **内置封装 + 可选集成**：默认内置 QuadriFlow + 曲率/角度拆缝 + 纹素密度归一化；按 Search-First 策略优先复用 `intelligent_uv` 与 `Texel-Density-Checker` |
| **非凸碰撞体分解（CoACD）** | `SarahWeiii/CoACD`、`tom-bourjala/blender-CoACD`、`olitheolix/blender-convex-decomposition` | 解决杯子、门框、夹爪、载具驾驶舱被单凸包封死的致命痛点 | **强制引入游戏与仿真管线**：支持调用 CoACD（未安装时自动降级为 BMesh 分块凸包）输出 `UCX_<Mesh>_01..N` 多凸包组 |
| **VFX 转游戏引擎（VAT / Flipbook）** | `voyager-so/physika`（Blender → UE5/Unity URP/Godot 4 的 VAT + 多通道 Flipbook）；`antzGames/Godot_VAT_Blender_Tool` | 填补“Blender 里烟火/破碎很帅，但 glTF 导不进游戏引擎”的断层 | **内置标准导出器**：在支柱 11 新增 `tc_vfx_export_vat`（EXR 顶点动画纹理 + JSON）与 `tc_vfx_export_flipbook`（Beauty + Normal + Motion Flow 序列帧） |
| **有机/异形/部件级图生 3D 与 AI 绘贴图** | `microsoft/TRELLIS.2`（4B O-Voxel，支持开放曲面与原生 PBR）；`Tencent-Hunyuan/Hunyuan3D-2.1`（含 **`Hunyuan3D-Paint-2.1`** 独立白模 PBR 绘贴图）；`smthemex/ComfyUI_PartPacker`（部件级生成）；云端 Tripo v2 / Meshy v2 | 全面覆盖“整模生成、部件级分件生成、已有白模 AI 画复杂 PBR 贴图”三大刚需 | **彻底打通** `generate_3d` 与 `paint_3d_texture` 异步任务闭环 → 自动回流 Blender 体检、QuadriFlow 重拓扑、雕刻精修与烘焙 |
| **3DGS / 4DGS 实景融合** | `Kiri-Innovation/3dgs-render-blender-addon`（已发版支持 Blender 5.2 LTS）；`mediastormDev/Blender-3DGS-4DGS-Viewer-Node` | 支持电影实景背景融合与机器人 Real-to-Sim 环境重建 | **接入支柱 6 & 12**：支持导入 `.ply` 高斯泼溅代理网格、运镜合成与 Real-to-Sim 场景搭建 |
| **毛发、面部表情、口型与视频动捕** | Blender 5.2 原生 **Hair Curves + XPBD Solver**；`ozcoco/HairDeck-Integrations`（风格化发片）；`DanielSWolf/rhubarb-lip-sync`（音频自动口型）；`squall01337/mixamo-llm-mocap`（GVHMR 视频动捕重定向） | 补齐“活角色”与“电影级角色表演”的最后一块短板 | **全面并入支柱 10**：支持 Groom 导出 / Hair Cards 转换、ARKit 52 形态键规范、Rhubarb 音频驱动口型与 GVHMR 视频动捕重定向 |
| **场景地编散布器** | `joseph-wardle/openscatter` / `GitMay3D/OpenScatter`（基于 Geometry Nodes）；商业版 Geo-Scatter / BagaPie | OpenScatter 开源免费，未安装时脚本易断链 | **混合策略**：检测本机是否安装 OpenScatter；同时内置零依赖的 `tc_env_scatter_geonodes`（纯 Blender 5.2 原生 Geometry Nodes 泊松盘散布） |
| **电影摄影、VSE 与高级灯光** | `waylow/add_camera_rigs`；`open-stage/blender-dmx`；Blender 5.2 原生 **Light Linking**、**AgX**、**VSE Mastering Kit & HDR Scopes** | 5.2 原生 VSE 已支持 Compositor 修饰器共享、字幕与多音轨，大幅简化剪辑链路 | **原生深度封装**：内置 6 大运镜绑定、物理色温/Gobo/Light Linking、时序防闪烁降噪、OCIO ACEScg 选项与 5.2 VSE + FFmpeg 成片输出 |
| **粒子、流体与布料物理** | Blender 5.2 原生 **Mantaflow** + **GeoNodes Simulation Zone** + **内置 XPBD Solver**；开源 GPU 扩展 `st-flip-blender`、`Continuum_Flow`、`Flexora` | 5.2 原生 XPBD Solver 大幅提升布料/毛发稳定性与速度 | **原生封装 + 扩展路由**：默认走 5.2 原生 Simulation Zone / XPBD / Mantaflow；超大规模按 Search-First 路由 GPU 插件 |
| **仿真训练与具身智能** | `DLR-RM/BlenderProc`、`princeton-vl/infinigen`、`dfki-ric/phobos`（URDF/SDF/SMURF 规范）、`NVIDIA Isaac Sim/Lab` & `Genesis` & `MuJoCo` | 原生 `wm.usd_export` 缺 `UsdPhysics` 物理属性，需后处理注入 | **双轨闭环**：内置 `tc_sim_generate_dataset`（域随机化 + 多通道 Ground-Truth）与 `tc_sim_export_robotics`（CoACD 碰撞体 + 惯性张量 + Phobos 规范 URDF/MJCF + `UsdPhysics` 注入） |

### 2.2 写入系统协议的「Search-First（先搜后造）」工作流规则

在重写 `skills/blender-ai-studio/SKILL.md` 时，加入强制性的 **工具能力路由与检索协议**：

```mermaid
flowchart TD
  Start["收到 3D 建模 / 雕刻 / 地编 / 动画 / 特效 / 仿真需求"] --> CheckAsset{"是否需要通用背景道具 /<br/>标准 PBR 材质 / HDRI？"}
  CheckAsset -- 是 --> FetchLib["优先通过 PolyHaven / ambientCG 检索导入<br/>（避免手写低质轮子）"]
  CheckAsset -- 否 --> CheckBuiltIn{"内置 tedcub_helpers<br/>能否高质量完成？"}
  CheckBuiltIn -- 是 --> UseBuiltIn["直接调用内置类型化高阶原语<br/>（支柱 0~12）"]
  CheckBuiltIn -- 否（缺专用插件/节点/算法） --> SearchEco["Step 1: 先去 GitHub & X 搜索<br/>成熟开源 Blender 5.2 Addon / GeoNodes / 3D Skill"]
  SearchEco --> Eval{"是否有开源、兼容 Blender 5.2 LTS、<br/>代码可信的现成方案？"}
  Eval -- 有 --> Reuse["Step 2A: 优先复用/借鉴其核心算法<br/>或引导安装并接入 Live Bridge / Headless"]
  Eval -- 无 / 依赖过重 / 闭源收费 --> BuildCustom["Step 2B: 由 AI 基于 bpy/BMesh/GeoNodes<br/>自主构建专用工具，并沉淀复用"]
```

* **安全红线**：从 GitHub/X 找到的第三方脚本/插件必须先做**静态安全与兼容性检查**（只采纳 MIT/GPL/Apache 等明确协议的纯源码方案，不执行不明编译二进制，强制检查 Blender 5.2 LTS API 兼容性）。

---

## 三、13 大核心支柱详细架构设计（支柱 0 基座 + 支柱 1\~12 全链路）

### 支柱 0：Blender 5.2 LTS 兼容抽象层、Agent 工程护栏与开源资产库直连 ★ 新增底层基座

> **视角**：AI Agent 系统架构师 × 高级技术美术（Senior TA）\
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

1. **Blender 5.2 LTS API 破坏性变更兼容层（`tc_compat_*`）**：
   * **Slotted Actions 封装**：`tc_compat_get_fcurves(action)` 自动适配 Blender 5.0+ 的 `channelbag` API 与旧版 `action.fcurves`，彻底避免支柱 9/10 动画曲线操作报错；
   * **雕刻与渲染枚举封装**：自动映射 `brush.sculpt_brush_type`（5.2）vs `brush.sculpt_tool`（4.x）、`BLENDER_EEVEE`（5.2）vs `BLENDER_EEVEE_NEXT`（4.2），禁用已移除的 `bgl` 与 `paint.eraser_brush`；
   * **Geometry Nodes 5.2 Socket 适配**：封装 `Compare` / `Random Value` / Modifier 属性读写接口，确保跨小版本零断链。
2. **Agent 工程容错与空间体检护栏（`tc_guard_*`）**：
   * **Typed 工具优先分层**：将高频复杂操作封装为强类型参数 Schema 的 `tc_*` 函数，减少 AI 自由拼写大段脆弱 `bpy` 脚本的概率；
   * **增量 Checkpoint 快照与回滚**：`tc_guard_save_checkpoint(stage_name)` 在每个 Stage 通过前自动保存 `stage1_blockout.blend`、`stage2_lookdev.blend`、`stage3_rig_vfx.blend`，若 VLM 验收评分下降支持一键回滚；
   * **空间穿模与悬空物理体检**：`tc_guard_spatial_audit(objs, ground_z=0.0)` 基于世界空间 AABB/OBB 与射线检测，自动报告“物体异常重叠穿模”与“未接地悬空”列表；
   * **无头渲染看门狗与 VRAM 降级**：监测子进程超时与显存溢出（OOM），自动触发 `OPTIX/CUDA → CPU` 或降分辨率重试，防止任务卡死。
3. **开源资产库直连（`tc_asset_fetch_*`）**：
   * 内置轻量异步检索与本地缓存客户端，支持按关键词拉取 **Poly Haven（CC0 HDRI / PBR 材质 / 静态道具）** 与 **ambientCG（CC0 PBR 材质）**，让大场景地编拥有真实工业级素材库。

---

### 支柱 1：双引擎 3D 模型雕刻系统（`tc_sculpt_*` + `live_sculpt_stroke`）

> **目标**：专门攻克“异形生物、有机装甲、怪兽头雕、风格化岩石、褶皱布料、曲面起伏雕塑”等传统多边形建模极难实现的资产。\
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

#### 1A. Engine A — Headless 无头数学雕刻引擎（100% 稳定，无需打开 Blender GUI）

纯基于 `BMesh` + `mathutils.kdtree` + Blender 原生 `REMESH(VOXEL)` / `MULTIRES` / `DISPLACE` 修饰器，提供完整的程序化雕塑笔刷原语：

1. **有机基底生成（Base Sculpt Mesh）**：
   * `tc_sculpt_metaball_base(name, primitives, resolution=0.05)`：用球/胶囊/椭球 Metaball 自动融合成无缝异形/生物躯干、四肢、触手基底，自动转 Mesh 并做 `Voxel Remesh` 均匀化拓扑；
   * `tc_sculpt_voxel_union(name, objs, voxel_size=0.02, smooth_iters=3, preserve_materials=True)`：合并多个子形体 → Voxel Remesh 无缝融合 → 拉普拉斯平滑 → **KDTree 材质索引回投（借鉴 `remesh_with_mat`）**，融合后依然保留装甲/肌肉/眼睛等不同材质分区。
2. **数学场程序化雕刻笔刷（`tc_sculpt_apply_strokes`）**：
   * 支持 **X/Y/Z 镜像对称（`symmetry="X"`）**、**衰减曲线（Smooth / Sharp / Sphere / Constant）**、**遮罩保护（Mask Vertex Group）**；
   * 内置 **9 种高频雕刻笔刷**：`clay` / `clay_strips`、`crease`、`inflate` / `deflate`、`grab` / `snake_hook`、`pinch`、`scrape` / `flatten`、`smooth`、`twist`。
3. **细节层与 Alpha 浮雕雕刻（`tc_sculpt_detail_pass`）**：
   * `tc_sculpt_alpha_stamp(obj, center, normal, radius, depth, pattern="scales"|"veins"|"cracks"|"hex"|"pores"|"image", image_path=None)`：基于程序化纹理或外部灰度 Alpha 图压印微观肌理；支持 `MULTIRES` 多级细分。

#### 1B. Engine B — Live Viewport 原生真实雕刻笔刷（连接打开的 Blender GUI）

* 在 `tedcub_blender_bridge.py` 中新增 RPC 指令 `sculpt_stroke` 与 `sculpt_voxel_remesh`：
  * 通过支柱 0 兼容层自动适配 Blender 5.2 `brush.sculpt_brush_type`，定位 `VIEW_3D / WINDOW` 并用 `bpy.context.temp_override(...)` 切换 `SCULPT` 模式，驱动原生笔刷库（`Clay Strips`、`Draw Sharp`、`Crease`、`Snake Hook`、`Elastic Deform`、`Cloth`、`Grab`、`Scrape`、`Pinch`）。

---

### 支柱 2：异形曲面与硬表面几何内核（`tc_geo_*`）

> **改动文件**：`packages/server/src/blender-bridge-addon.ts`

* `tc_loft_sections(name, sections, closed=False, cap_ends=True, subsurf=2, crease_rings=None)`：多截面轮廓点集光滑放样（跑车车身、飞船流线壳体、机甲胸甲、武器枪身）；
* `tc_sweep_profile(name, path_pts, profile_pts, tilt=0.0, taper_fn=None)`：沿 3D 样条路径扫掠自定义截面（管道、线缆、骨骼肋条、装饰边条）；
* `tc_lathe_profile(name, profile_2d, steps=48, axis="Z")`：2D 轮廓 360° 旋转成型（轮毂、引擎喷口、柱头、炮管）；
* `tc_hardsurface_finish(obj, bevel_width=0.008, bevel_segs=3, angle_deg=30, weighted_normal=True, mirror_axis=None, solidify=0.0)`：硬表面一键工业级收口（Apply Scale → Mirror → Solidify → 角度 Bevel → Weighted Normal）；
* `tc_boolean_panel_cut(target, cutter, op="DIFFERENCE", seam_bevel=0.003)`：精确布尔挖孔/装甲分缝并自动清理 Cutter；
* `tc_radial_array(obj, count, axis="Z", center=(0,0,0))`：圆周阵列（轮毂辐条、涡轮叶片、机械关节）；
* `tc_geo_break_symmetry(obj, dents=4, wear_seed=42, tilt_deg=1.5)` **★ V3 增量**：破除绝对镜像与机械对齐的“CG 塑料感”（随机微倾、局部战损凹痕、非对称饰件偏移），并配合地面接触处 AO/高度过渡带实现自然“落地感”。

---

### 支柱 3：AAA 程序化 PBR 材质库与展厅 Lookdev 系统（`tc_mat_*` & `tc_stage_*`）

> **改动文件**：`packages/server/src/blender-bridge-addon.ts`

1. **增强版程序化材质工厂 `tc_make_pbr_material(preset, overrides)`**：
   * 支持一键叠加 **TA 质感三件套**：`cavity_ao`（缝隙脏旧压暗）、`edge_wear`（`Pointiness + Noise` 边缘露底/磨白）、`bevel_radius`（Cycles 硬边微高光）、`micro_roughness`（微粗糙度扰动）；
   * 内置 **16 套行业级预设**：
     * **载具/硬表面**：`car_paint_metallic`、`carbon_fiber`、`anodized_titanium`、`worn_painted_metal`、`chrome_mirror`、`rubber_tire`；
     * **异形/生物/风格化**：`alien_chitin`（虹彩渐变甲壳+清漆）、`organic_skin_sss`（次表面散射）、`stylized_handpainted`（三色调渐变+AO手绘风）；
     * **建筑/自然/内饰**：`weathered_concrete`、`mossy_stone`（顶部法线 Z 遮罩自动长青苔）、`aged_wood_planks`、`quilted_leather`（菱格纹皮革）；
     * **自发光/科幻**：`neon_emissive_trim`、`hologram_fresnel`、`energy_crystal`。
   * **Trim Sheet 与 Mesh Decals 建筑/工业工作流**：新增 `tc_mat_apply_trim_sheet` 与 `tc_geo_add_decal_patch`（悬浮 1mm 贴花片，带法线与透明遮罩，专出螺钉/标语/磨损细节，大幅节省大型场景显存）；
   * **V3 硬核材质增强（Micro-Displacement + Height Lerp + RGB Mask ID + 3A 角色眼球/三色区皮肤 + 风格化 NPR）**：
     * **真置换微凹凸（`tc_mat_enable_micro_displacement`）**：特写镜头开启 Cycles Adaptive Subdivision + `Displacement`（Bump + Displacement），在剪影边缘产生真实立体凹凸；
     * **高度图锐利混合（`tc_mat_height_lerp`）**：以高度图 + `Smoothstep` 替代线性混合，砖缝先积泥/雪/苔，剥落漆面先露底漆，彻底杜绝脏糊模糊；
     * **RGB Mask ID 母材质（`tc_mat_rgb_mask_id`）**：单张 R/G/B 通道蒙版驱动 3 套独立材质/配色/磨损变体，显存极省；
     * **3A 角色/生物多层次眼球 + 泪腺条 + 厚度图 SSS + 三色区皮肤（`tc_mat_eye_multilayer` / `tc_mat_skin_three_zone`）**：内凹虹膜 + `Roughness≈0` 高光角膜外罩 + 湿润泪腺半月条 + 反 AO 厚度图驱动 SSS + 额黄/面颊红/下颌蓝灰冷暖三色区；
     * **二次元 / 风格化 NPR 管线（`tc_npr_cel_shader` / `tc_npr_transfer_face_normals` / `tc_npr_inverted_hull_outline`）**：EEVEE `Shader to RGB` 三阶赛璐璐 + 暗部冷偏色 + **球面/光滑法线 Data Transfer（根治二次元脸部怪异阴影）** + 背面翻转实体化外描边。
2. **展厅级布光与后期（`tc_setup_lookdev_stage`）**：
   * 程序化 **无影弯墙（Cyclorama）+ 微粗糙镜面展台地盘**（自动贴合资产底部）；
   * 顶部与侧翼 **条形柔光灯带（Strip Softboxes）**；
   * `tc_set_hdri_world(hdri_path, rotation_deg=0, strength=1.0)`：一键挂载 PolyHaven HDRI 环境球；
   * 自动开启 Blender Compositor **`Glare (FOG_GLOW)`** 辉光节点。

---

### 支柱 4：场景地编与关卡白盒系统（`tc_env_*`）

> **改动文件**：`packages/server/src/blender-bridge-addon.ts`

* **比例基准**：`tc_add_scale_mannequin(loc=(0,0,0), height=1.8)`（1.8m 标准游戏角色参考人偶，渲染最终图前可一键隐藏）；
* **程序化地形**：`tc_create_terrain(name, size=40, subdivs=128, height=6.0, style="hills"|"ridged"|"terrace"|"canyon", flat_center_radius=4.0)`（支持中心建筑/主角区自动压平，防悬空）；
* **智能资产散布器**：`tc_env_scatter_geonodes(...)` 基于 Blender 5.2 原生 **Geometry Nodes** 构建非破坏性泊松盘散布节点树（坡度遮罩 + 高度遮罩 + 实例化零内存开销），同时无缝兼容本机已安装的 `OpenScatter`；
* **V3 地编抗平铺与植被毛发法线转移**：
  * **环境去重复三件套（`tc_mat_triplanar_blend`）**：顶点色（Vertex Paint R/G/B）+ 高度混合（Height Lerp）+ 世界空间三平面投影（World-Aligned Tri-Planar），大面积地形/墙面彻底消除接缝与平铺感；
  * **植被/叶片法线转移（`tc_env_foliage_normal_transfer`）**：用包裹球体法线通过 `Data Transfer` 投影到扁平树叶面片 + 双面半透光（Translucency），告别黑面纸片树；
  * **玩法灯光引导与色彩脚本（Color Scripting）**：强对比暖光/冷光锚定路径与兴趣点，结合 `00_Reference` 三视图正交参考片（`tc_env_mount_reference`）校准剪影与比例；
* **氛围三件套**：`tc_setup_atmosphere(preset="golden_hour"|"overcast"|"cyber_night"|"misty_forest", fog_density=0.012)`（Nishita 物理天空 + 局部体积雾盒拉出前/中/远景空气透视 + 35mm/50mm 景深）。

---

### 支柱 5：游戏引擎就绪（Game-Ready）重拓扑、智能 UV、烘焙、CoACD 碰撞与 TA 质检管线（`tc_game_*`）★ 全面强化

> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

新增 `tedcub_blender` 工具动作 `game_export` 与 prelude 函数 `tc_bake_and_export_game_asset`：

1. **四边面自动重拓扑（`tc_game_quad_retopo`）**：
   * 在雕刻高模与最终游戏低模之间，优先调用 Blender 内置 **QuadriFlow**（`voxel_size` 预处理 → `quadriflow_remesh(target_faces=...)`）生成干净的四边面动画拓扑，仅在纯静态远景 LOD1/LOD2 才使用 `Decimate`。
2. **智能 UV 拆缝、UDIM 与纹素密度归一化（`tc_game_smart_uv`）**：
   * 优先按 Search-First 路由调用 `intelligent_uv`（曲率聚类拆缝 + 防拉伸补切 + SLIM 展开 + UDIM 支持）；内置兜底方案为“硬边（≥70°）自动标记 Seam + Angle-Based Unwrap + 岛屿拉直”；
   * 集成 **纹素密度归一化（Texel Density）**，强制整套资产对齐目标标准（如主机 `10.24 px/cm`、手游 `5.12 px/cm`）。
3. **Cycles 自动贴图烘焙 + 3 大致命防翻车修复 + 多引擎通道自动映射（解决导出 GLB 变塑料、纯黑金属及法线色带）**：
   * **V3 烘焙 3 大必杀修复**：① **金属 Albedo 转临时 `Emission (EMIT)` 烘焙**（绕过 `DIFFUSE` 烘焙纯金属发黑的 Cycles 经典大坑）；② **自动爆炸烘焙（Explode Bake）**：烘焙前将配对高/低模部件按部件间距临时拆开 2.0m，避免紧密相邻部件互相投影渗透黑斑，烘焙后自动还原；③ **法线贴图强制 16-bit 浮点深度烘焙**（消除光滑金属/车漆上的 8-bit 阶梯色带）；
   * 将程序化材质烘焙为 `1024/2048/4096` 的 `albedo`、`normal`、`roughness`、`metallic`、`ao`、`emissive`；
   * 按目标引擎参数 `target_engine="gltf"|"ue5"|"unity"|"godot"` 自动打包贴图通道与法线方向：
     * **`gltf` / `ue5` / `godot`**：打包标准 **ORM（R=AO, G=Roughness, B=Metallic）**；`ue5` 模式自动将法线贴图绿通道翻转为 **DirectX (-Y)**，其余保持 **OpenGL (+Y)**；
     * **`unity`（URP/HDRP）**：自动打包 **Metallic(R) + Smoothness(A, 即 `1 - Roughness`)**，避免金属在 Unity 里变成磨砂塑料。
4. **自动 LOD 链与 CoACD 多凸包碰撞体（`tc_game_coacd_collision`）**：
   * 一键生成 `LOD0 (100%)`、`LOD1 (45%)`、`LOD2 (18%)`；
   * 集成 **CoACD（Approximate Convex Decomposition）**，将带凹腔的复杂物体（门框、杯子、载具舱体）自动拆解为多块低面数凸包并命名 `UCX_<MeshName>_01..N`，彻底解决单凸包封死凹洞的问题。
5. **升级 TA 资产质检单（`tc_cleanup_and_audit`）**：
   * 新增非流形边计数、N-gon 占比、面数预算分档判定（Mobile / Indie / AAA Hero）、纹素密度方差、Pivot 底部居中校验与 AABB 穿模检测。

---

### 支柱 6：混合 AI 图生 3D、部件级生成、AI 绘贴图与 3DGS 实景融合闭环 ★ 全面强化

> **改动文件**：`packages/server/src/blender-studio-plugin.ts`、`packages/server/src/routes/blender-studio-routes.ts`

1. **多引擎图生 3D 异步闭环（`generate_3d`）**：
   * **本地 ComfyUI 旗舰栈**：
     * **`microsoft/TRELLIS.2`（4B O-Voxel）**：支持开放曲面（衣物/树叶）、非流形与内部封闭结构，原生输出 **Base Color / Roughness / Metallic / Opacity 全通道 PBR**；
     * **`Tencent-Hunyuan/Hunyuan3D-2.1`**：高质量写实/风格化生物与角色生成；
     * **`smthemex/ComfyUI_PartPacker`**：**部件级（Part-level）3D 生成**，生成即分件，天然适配机械刚体绑定与多材质拆分；
   * **云端备选**：**Tripo v2 / Meshy v2** 异步提交与轮询下载。
2. **已有白模/自建模型 AI 物理 PBR 绘贴图（`paint_3d_texture`）**：
   * 接入 **`Hunyuan3D-Paint-2.1`**，将 Tedcub 在 Blender 里自建或雕刻好的白模导出 → 输入风格提示词/概念参考图 → 生成带复杂彩绘、涂鸦、生物花纹的物理 PBR 贴图 → 自动回贴回 Blender 资产，彻底打破纯程序化材质画不出复杂艺术图案的天花板。
3. **3DGS / 4DGS 实景融合（Real-to-Sim & 电影背景）**：
   * 对接 **`Kiri-Innovation/3dgs-render-blender-addon`**（原生支持 Blender 5.2 LTS）与 **`Blender-3DGS-4DGS-Viewer-Node`**，支持导入 `.ply` 高斯泼溅实景，用于电影实拍背景合成与机器人 Real-to-Sim 仿真场景搭建。

---

### 支柱 7：展厅级实时 PBR 3D 预览视口（重写 `GlbPreviewViewport` + `glb-viewer`）

> **改动文件**：`packages/web-chat/src/utils/glb-viewer.ts`、`packages/web-chat/src/components/GlbPreviewViewport.tsx`、`packages/web-chat/src/components/BlenderStudioCard.tsx`

1. **完整 glTF 2.0 解析器（`glb-viewer.ts`）**：
   * 递归计算 `scenes → nodes → children` 的 **世界变换矩阵（TRS / Matrix4）与法线矩阵**，根治多部件模型错位；
   * 解析 `TEXCOORD_0`、`TANGENT`（缺失时实时计算切空间）及全部内嵌 PBR 贴图（`baseColor`、`metallicRoughness`、`normal`、`occlusion`、`emissive`）。
2. **WebGL2 Cook-Torrance GGX PBR 展厅引擎（`GlbPreviewViewport.tsx`）**：
   * 真实 **GGX NDF + Schlick Fresnel + Smith 几何遮蔽** + **4 套程序化 Studio IBL**（暗黑钛金展厅 / 苹果白棚 / 日光外景 / 赛博霓虹）；
   * **ACES Filmic 色调映射 + sRGB 校正 + 地面柔和接触阴影与公制网格**；
   * **TA 诊断工具栏**：一键切换 `PBR` / `白模 Clay` / `线框` / `法线 Normal` / `粗糙度-金属度`，实时显示 **三角面数 / 顶点数 / 材质数 / 真实尺寸（m）**，并支持解析播放 glTF 节点与形态键动画。

---

### 支柱 8：高级灯光师与电影级多通道渲染引擎（`tc_light_*` & `tc_render_*`）★ 增强时序降噪与 OCIO

> **视角**：高级灯光师（Senior Lighting Artist） × Lookdev 渲染工程师\
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

1. **电影级布光语言库（`tc_light_setup_cinema`）**：
   * 内置 **7 套叙事灯光配方**：`rembrandt`、`chiaroscuro`、`teal_orange`、`golden_hour_rim`、`automotive_strip_tunnel`、`gobo_dramatic`（百叶窗/树影/工业格栅程序化遮光片投影）、`sci_fi_practical`；
   * **物理光学原语**：`tc_light_add_physical`（`ShaderNodeBlackbody` 物理色温 + `spread` 控光格栅 + Blender 5.2 原生 **Light Linking**）、`tc_light_add_indoor_portal`（室内窗洞 **`is_portal=True` 光线传送门**，Cycles 室内噪点直降 70%）、`tc_light_tyndall_volume`（局部丁达尔体积盒）、`tc_light_enable_caustics`（MNEE 物理焦散 + 高速艺术焦散）；
   * **Persistent Data 渲染加速**：自动开启 `scene.render.use_persistent_data = True`，多视角渲染与动画序列复用 BVH/贴图显存，提速 2\~4 倍；
   * **ArtStation 作品集四宫格 Breakdown 展示图生成器（`tc_render_breakdown_sheet`）★ V3 增量**：自动合成 Hero 最终大片 + 中性 Lookdev + 白模/线框 + UV/通道拆解四宫格作品集展示图。
2. **影视级后期调色、时序防闪烁降噪与分层渲染（Compositor & Multi-Pass AOV）**：
   * **动画时序降噪（防视频闪烁）**：面向支柱 9 动画渲染，自动开启 Cycles **`Vector`（运动矢量）通道** + 收紧 `Adaptive Sampling` 阈值 + 启用时序一致降噪策略，杜绝 24fps 视频暗部与反射面“沸腾闪烁”；
   * **工业色彩管线**：默认锁定 **`AgX`**，同时支持按需切换 **`OCIO / ACEScg`** 配置对接 Nuke / DaVinci Resolve；
   * `tc_render_setup_cinema_comp`（Streaks/Fog Glow 炫光 + 光学暗角 + 胶片微颗粒 + 微色散）与 `tc_render_configure_passes`（Multi-Layer EXR / Cryptomatte / 180° 快门运动模糊 / Shadow Catcher）。

---

### 支柱 9：电影制作、摄影机绑定、运镜与 VSE/FFmpeg 成片剪辑系统（`tc_cine_*`）★ 融合 Blender 5.2 VSE

> **视角**：电影摄影指导（DP / Cinematographer） × 预演剪辑师（Previs & Layout）\
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

1. **电影级摄影机与镜头组（`tc_cine_create_camera` & `tc_cine_compose_shot`）**：
   * 画幅预设（`2.39:1` / `1.85:1` / `16:9` / `9:16`）+ 电影焦段（24\~135mm）+ 自动追焦 + 真实景深 + 变形宽银幕椭圆散景（`aperture_ratio=2.0`）+ 手持微抖动（通过支柱 0 兼容层写入 5.2 Slotted Actions）；
   * **V3 电影构图与明度分组**：支持建筑垂直透视校正移轴（`camera.data.shift_y`）、英雄仰拍压迫感构图、前景虚化框景（Foreground Framing），以及自动输出灰度明度分组剪影检查（Value Grouping）。
2. **6 大工业级运镜机位绑定（`tc_cine_animate_rig`，借鉴 `waylow/add_camera_rigs`）**：
   * `dolly`、`truck_pan`、`crane_jib`、`orbit_hero`、`dolly_zoom`（**希区柯克变焦**）、`follow_path`。
3. **动态分镜（Animatic）→ Blender 5.2 VSE 多机位剪辑 → FFmpeg 音画成片**：
   * **极速分镜预演**：先用 `BLENDER_EEVEE` 低采样 24fps 秒出动态分镜 MP4 验收运镜与节奏，再切 Cycles 精渲；
   * **Blender 5.2 VSE Mastering Kit + 音轨对齐**：利用 5.2 原生 VSE 共享 Compositor 修饰器、字幕样式、HDR 示波器与多音轨混音（支持挂载配音/音效/BGM 并做响度归一化），通过 `Timeline Markers` 自动切换机位，最终由 FFmpeg 输出 H.264 MP4 成片（工具动作 `render_sequence`）。

---

### 支柱 10：骨骼绑定、毛发系统、面部口型与视频动捕动画系统（`tc_rig_*` & `tc_anim_*`）★ 全面强化

> **视角**：资深绑定师（Rigger / Character TD） × 游戏动画师（Animator）\
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

1. **三大类资产自动绑定内核（`tc_rig_*`）**：
   * **人形角色（`tc_rig_humanoid`）**：驱动内置 **Rigify** 生成 IK/FK 控制器 + 极向量 + 自动权重与归一化清理；
   * **异形生物 / 四足 / 触手（`tc_rig_creature`）**：声明式骨骼树 + 肢体 IK + 旋转限位 + 触手/尾巴 **Spline IK**；
   * **硬表面机械 / 载具 / 变形机甲（`tc_rig_mechanical`）**：纯刚体 **Bone Parenting（零蒙皮变形）** + 车轮滚动联动、液压活塞双向对准、枢轴限位。
2. **毛发、皮毛与游戏发片系统（`tc_groom_*`）★ 新增**：
   * **影视高精度路线**：使用 Blender 5.2 原生 **Hair Curves（Geometry Nodes）+ XPBD Solver** 生成可解算发丝/皮毛，支持导出 UE5 Alembic Groom（`.abc`）；
   * **实时游戏路线**：内置 **Hair Curves → Hair Cards（发片网格 + Alpha/ID/Flow/Root 贴图烘焙）** 转换器；风格化角色可按 Search-First 路由接入 **`ozcoco/HairDeck-Integrations`** 单图生成发片。
3. **面部表情（ARKit 52）、音频自动口型与视频动捕重定向（`tc_anim_*`）★ 新增**：
   * **面部表演**：内置 **ARKit 52 表情通道 + Oculus Viseme 口型** Shape Keys 标准命名模板与驱动器；
   * **音频自动口型（`tc_anim_lipsync_audio`）**：集成开源命令行 **`DanielSWolf/rhubarb-lip-sync`**，输入配音 `.wav` 自动生成音素时间戳并批量写入 Shape Keys 关键帧；
   * **视频直出 3D 动捕（`tc_anim_video_mocap`）**：借鉴 `squall01337/mixamo-llm-mocap` 接入 **GVHMR**，从参考视频提取人体 3D 动作 → 重定向至 Rigify 骨架 → 烘焙为纯 FK 关键帧；
   * **程序化动作与 NLA 烘焙**：保留 6 套程序化动作（`idle_breathe` / `walk_cycle` / `creature_tentacle_wave` / `mech_transform` / `vehicle_drive` / `turntable_showcase`），通过支柱 0 兼容层烘焙至 NLA Tracks 并导出 `.glb` / `.fbx`。

---

### 支柱 11：粒子 VFX、流体火焰烟雾、5.2 XPBD 物理与游戏引擎 VAT/Flipbook 桥接（`tc_vfx_*` & `tc_phys_*`）★ 全面强化

> **视角**：影视/游戏特效师（FX Artist / Simulation TD）\
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`

1. **粒子与程序化特效（`tc_vfx_particles`）**：
   * 基于 Blender 5.2 原生 **Geometry Nodes Simulation Zone**，内置 **8 套高频预设**（`sparks`、`embers`、`leaves`、`dust_motes`、`rain`、`snow`、`magic_orb`、`debris`）及风场/湍流/漩涡力场挂接。
2. **流体、烟雾与火焰仿真（Mantaflow 自动化封装）**：
   * `tc_vfx_fluid_smoke`（烟/火/爆炸 + 黑体温度体积着色器）与 `tc_vfx_fluid_liquid`（FLIP 液体/水/岩浆/黏液 + 液面网格重构），支持无头烘焙与 `.abc` / `.vdb` 导出。
3. **刚体破碎、Blender 5.2 XPBD 布料/毛发与软体物理（`tc_phys_*`）**：
   * `tc_phys_rigid_body` + `tc_phys_fracture_simple`（Voronoi 破碎）；
   * `tc_phys_cloth` **优先使用 Blender 5.2 原生 Geometry Nodes XPBD Solver**（稳定性与解算速度远超旧版布料修改器，旧版作为备选）；`tc_phys_soft_body` 软体弹性碰撞。
4. **VFX → 游戏引擎实时资产转换桥与 CGJoy 实时游戏特效原语（`tc_vfx_export_vat` / `tc_vfx_export_flipbook` / `tc_vfx_mesh_trail` / `tc_vfx_dissolve_rim`）★ V3 强化**：
   * **CGJoy 实时游戏特效三件套**：三拍节奏（蓄力 Anticipation → 命中帧精准爆发 Impact → 消散余韵 Follow-through）、**刀光/拖尾网格（`tc_vfx_mesh_trail`，带 UV 流动与噪波扭曲）**、**边缘灼烧溶解着色器（`tc_vfx_dissolve_rim`，支持发光熔融边缘）** 与 Additive/Alpha-Blend 分层叠加规范；
   * **VAT（Vertex Animation Textures）**：将刚体破碎、布料飘动与流体网格动画烘焙为 **EXR 顶点位移/法线贴图 + JSON 元数据**，直接供 UE5 / Unity URP / Godot 4 顶点着色器高效播放；
   * **多通道 Flipbook 序列帧**：将 Mantaflow 烟火/爆炸/尘雾渲染为网格序列帧图集，除 `beauty` 外同步输出 **法线图（Normal，用于引擎动态重打光）** 与 **双向光流速度图（Motion Flow Vector，用于帧间平滑插值防卡顿）**。

---

### 支柱 12：仿真训练、合成数据生成与具身智能导出（`tc_sim_*`）★ 强化 CoACD 与 UsdPhysics

> **视角**：Sim-to-Real 算法/仿真工程师 × 具身智能（Embodied AI / Robotics）资产管线架构师\
> **改动文件**：`packages/server/src/blender-bridge-addon.ts`、`packages/server/src/blender-studio-plugin.ts`、`packages/server/src/routes/blender-studio-routes.ts`

1. **视觉/多模态 AI 合成训练数据引擎（SDG & 域随机化 — `tc_sim_generate_dataset`，借鉴 `BlenderProc`）**：
   * 随机化目标 6D 位姿、视点、HDRI/色温/光照、材质微扰与干扰物（Distractors），同步输出 `rgb_XXXX.png`、`depth_XXXX.exr/.png`、`normal_XXXX.png`、`mask_XXXX.png` 及 COCO/YOLO 格式 `annotations.json`（2D/3D BBox + 6D Pose `[R|t]` + 相机内参 `K`）。
2. **具身智能 / 机器人强化学习物理仿真导出（`tc_sim_export_robotics`）**：
   * **自动质量与惯性张量计算**：基于体积与密度计算质心（CoM）与正定 3×3 惯性张量；
   * **CoACD 多凸包碰撞体分离**：调用支柱 5 的 **CoACD** 为带凹腔的连杆、夹爪与交互物体生成精准多凸包碰撞网格（`collision_*.obj/.stl`），彻底告别单凸包封死凹腔；
   * **三大物理引擎工业级规范导出**：
     * **URDF（`.urdf`，对齐 `dfki-ric/phobos` 规范）**：完整导出连杆、关节类型（`revolute` / `prismatic` / `continuous` / `fixed`）、关节限位/阻尼/摩擦、传感器与电机定义；
     * **MJCF（`.xml`）**：生成 **MuJoCo / Genesis** 兼容 XML 场景与执行器定义；
     * **USD + `UsdPhysics` Schema 注入（`.usd/.usdc`）**：先调用 Blender 原生 `bpy.ops.wm.usd_export` 导出视觉资产，再通过轻量 Python 后处理脚本自动写入 **NVIDIA Isaac Sim / Isaac Lab** 必需的 **`UsdPhysics` 属性（`RigidBodyAPI`、`CollisionAPI`、`ArticulationRootAPI`、质量惯性与物理材质摩擦/弹性）**，真正实现一键拖入仿真器开训！

---

## 四、重写 AAA 游戏美术与电影级全流程 SOP（`skills/blender-ai-studio/SKILL.md`）

1. **Search-First 与资产库优先铁律**：通用背景道具/标准 HDRI/PBR 先检索 PolyHaven/ambientCG；内置工具不足时，先检索 GitHub & X 的 Blender 5.2 开源插件/GeoNodes/笔刷，安全校验后复用；无合适轮子再自研。
2. **资产类型自动路由**：
   * 硬表面载具 / 武器 / 建筑 / 机甲 → **支柱 2（曲面放样+硬表面）+ 支柱 3（PBR/Trim Sheet/展厅）+ 支柱 5（CoACD/多引擎烘焙）+ 支柱 10（刚体机械绑定）**；
   * 异形生物 / 怪兽 / 角色 → **支柱 1（双引擎雕刻）** 或 **支柱 6（TRELLIS.2 / Hunyuan3D-2.1 / Hunyuan3D-Paint-2.1）+ 支柱 5（QuadriFlow 四边面重拓扑）+ 支柱 10（Rigify/异形绑定 + 毛发 + ARKit 52/口型/动捕）**；
   * 完整场景 / 关卡沙盘 → **支柱 0（PolyHaven 资产库 + 空间体检）+ 支柱 4（人偶+地形+泊松散布+体积雾）+ 支柱 6（可选 3DGS 实景融合）+ 支柱 8（电影级灯光）**；
   * 预告片 / 电影短片 → **支柱 9（EEVEE 动态分镜 Animatic 验收 → Cycles 时序降噪精渲 + 5.2 VSE/FFmpeg 音画成片）**；
   * 实时游戏特效 → **支柱 11（Simulation Zone / XPBD / Mantaflow → VAT + 多通道 Flipbook 导出）**；
   * AI 视觉训练集 / 机器人仿真 → **支柱 12（域随机化 SDG 数据集，或 CoACD + Phobos URDF / MJCF / `UsdPhysics` USD 资产包）**。
3. **硬性美术红线（禁止偷懒）**：严禁未倒角/未细分的 Cube/Cylinder 堆砌主形体；严格遵守 **70% 大型剪影 / 20% 中型结构 / 10% 微型细节** 层次律。
4. **强制 3 阶段 VLM 独立验收门禁、增量补丁模式与 Checkpoint 回滚（借鉴 `BlenderGym-Open`）**：
   * **Reference-First 对齐**：有概念图/三视图时先挂载至 `00_Reference` 正交参考片校准比例；
   * **增量补丁模式（Incremental Patch Mode）**：小改材质/灯光/局部形体时，强制基于 `blendPath` 加载现成 `.blend` 做精准补丁，禁止每次重写全套建模脚本浪费算力或破坏已过审资产；
   * **Stage 1（白模剪影关）**：渲染多视角 `clay` + `wireframe` + 灰度 Value Grouping → 空间穿模/悬空体检 → 独立 VLM 审图验收 → 保存 `stage1_blockout.blend`；
   * **Stage 2（雕刻/细节 + Lookdev 关）**：破对称 + 接地融合 + 挂 PBR/AI/NPR 贴图 + 展厅/动机布光 + Glare → 独立 VLM 审图修穿模、塑料感与“脏旧陷阱” → 保存 `stage2_lookdev.blend`；
   * **Stage 3（游戏/电影/仿真交付关）**：按需执行 `game_export` / `render_sequence` / `vfx_export` / `sim_export_robotics` / `breakdown_sheet` → 最终质检交付（若评分下降自动回滚上一 Checkpoint）。

---

## 五、分阶段实施计划与验收标准

| 阶段 | 范围 | 涉及文件 | 实证验收标准 |
| :--- | :--- | :--- | :--- |
| **Phase 1：5.2 兼容基座 + 雕刻 + 曲面 + PBR + 地编 + SOP + 工艺手册** | **支柱 0**（5.2 API 兼容层/Checkpoint/空间体检/PolyHaven 直连）、支柱 1\~4、重写 `SKILL.md` + 沉淀 `references/craft-playbook.md` | `packages/server/src/blender-bridge-addon.ts`<br>`skills/blender-ai-studio/SKILL.md`<br>`skills/blender-ai-studio/references/craft-playbook.md` | 单元测试全绿；Blender 5.2 LTS 无报错实跑高难度异形雕刻/流线资产，Cycles 渲染图具备明显有机曲面、肌理细节与展厅反射，无穿模/悬空告警 |
| **Phase 2：四边面重拓扑 + 智能 UV + 多引擎烘焙 + CoACD + 混合 AI 3D/绘贴图** | 支柱 5（QuadriFlow / 智能 UV / 纹素密度 / UE5-Unity-Godot 通道映射 / LOD / **CoACD 多凸包**）、支柱 6（**TRELLIS.2 / Hunyuan3D-2.1 / Hunyuan3D-Paint-2.1 / PartPacker / 3DGS** 异步闭环） | `packages/server/src/blender-bridge-addon.ts`<br>`packages/server/src/blender-studio-plugin.ts`<br>`packages/server/src/routes/blender-studio-routes.ts`<br>`packages/server/src/blender-studio.test.ts` | 烘焙后 `.glb` 内嵌完整贴图（含 UE5/Unity 通道切换测试），凹面物体成功生成多块 `UCX_*` 凸包，LOD0/1/2 面数递减正确，测试全绿 |
| **Phase 3：展厅级实时 PBR 预览视口** | 支柱 7（完整 glTF2 节点矩阵与贴图解析 + WebGL2 GGX PBR + Studio IBL + TA 诊断通道 + 骨骼/形态键动画播放） | `packages/web-chat/src/utils/glb-viewer.ts`<br>`packages/web-chat/src/components/GlbPreviewViewport.tsx`<br>`packages/web-chat/src/components/BlenderStudioCard.tsx` | TypeScript 类型检查 + 单元测试全绿；多部件带贴图 `.glb` 在预览窗中位置精准、法线/金属度/自发光/环境反射清晰、诊断通道与动画播放无报错 |
| **Phase 4：高级灯光、5.2 VSE 电影制作与全能绑定表演（含毛发/口型/动捕）** | 支柱 8（7 套电影布光/物理色温/Gobo/Light Linking/**时序防闪烁降噪**/OCIO）、支柱 9（电影镜头/6 大运镜/**5.2 VSE + FFmpeg 音画成片**）、支柱 10（Rigify/异形/机械绑定 + **毛发 Groom/Cards** + **ARKit 52/Rhubarb 口型/GVHMR 动捕** + NLA 烘焙） | `packages/server/src/blender-bridge-addon.ts`<br>`packages/server/src/blender-studio-plugin.ts`<br>`packages/server/src/routes/blender-studio-routes.ts`<br>`packages/server/src/blender-studio.test.ts`<br>`skills/blender-ai-studio/SKILL.md` | 单元测试全绿；Blender 5.2 实跑带骨骼/口型动画 + 电影级 Gobo/逆光布光 + 多机位运镜的短片，输出无闪烁 24fps 音画 MP4 成片与带 NLA 动画的 `.glb` |
| **Phase 5：5.2 XPBD/VFX 游戏桥接与仿真训练闭环** | 支柱 11（粒子/Mantaflow/**5.2 XPBD 布料** + **VAT EXR & 多通道 Flipbook 游戏引擎导出**）、支柱 12（域随机化 SDG 数据集 + **CoACD + Phobos URDF / MJCF / `UsdPhysics` USD 导出**） | `packages/server/src/blender-bridge-addon.ts`<br>`packages/server/src/blender-studio-plugin.ts`<br>`packages/server/src/routes/blender-studio-routes.ts`<br>`packages/server/src/blender-studio.test.ts`<br>`skills/blender-ai-studio/SKILL.md` | 单元测试全绿；实测生成带 `rgb/depth/normal/mask/annotations.json` 的合成数据集 + 含 `UsdPhysics` 的 `.usd` 与结构合法的 `.urdf`/`.xml` 机器人包 + VAT EXR/Flipbook 图集 |

---

## 六、3D 行业核心工艺经验库与实操细节手册（Craft Playbook）

> **核心原则**：工具函数只是“笔”，决定成片是“工业级大片”还是“新手积木”的，是行业沉淀下来的**基础规范、拓扑内功、笔刷配伍、Lookdev 物理校准、烘焙排雷、多引擎差异与 Blender 5.2 避坑铁律**。本章节将同时落地为 `skills/blender-ai-studio/references/craft-playbook.md`（知识层）与 `tedcub_helpers` 自动护栏（代码层）。

### 6.0 项目初始化与 Blender 5.2 LTS 避坑铁律

1. **统一公制单位与真实世界尺度**：`Unit System = METRIC`、`Unit Scale = 1.0`、`Length = METERS`，严格按真实米制建模（人高 `1.75~1.80m`、门洞 `2.1~2.4m`、超跑长 `4.5~4.8m`）。
2. **坐标轴、变换归零与 Pivot 规范**：导出/雕刻/加修改器前必须 `Apply Scale`；道具/建筑/载具原点置于底部几何中心 `Z = 0`；活动部件原点置于真实机械轴心。
3. **裁剪面与色彩管理**：`clip_start = 0.05~0.1m`、`clip_end = 200~1000m` 防 Z-Fighting；建场即锁定 **`AgX`**（影视合成可选 `ACEScg`）。
4. **命名与集合分层**：资产前缀 `SM_` / `SK_` / `M_` / `T_*_BC/_N/_ORM/_E` / `UCX_` / `Anim_` / `CAM_` / `LGT_`；大纲固定分层 `00_Reference` → `01_Hero_Asset` → `02_Environment` → `03_Rig_Anim` → `04_Lighting_Cam` → `05_VFX_Sim`。
5. **Blender 5.2 LTS API 必避 5 坑**：
   * 严禁直接访问已废弃的 `action.fcurves`，一律走 `tc_compat_get_fcurves`（Slotted Actions `channelbag`）；
   * 雕刻笔刷类型属性使用 `brush.sculpt_brush_type` 而非 `sculpt_tool`；
   * 实时渲染引擎标识符为 `BLENDER_EEVEE`（不再是 `BLENDER_EEVEE_NEXT`）；
   * 严禁导入已移除的 `bgl` 模块或调用 `paint.eraser_brush`；
   * 布料与毛发动力学优先调用 5.2 原生 Geometry Nodes **XPBD Solver**。

### 6.1 硬表面与细分曲面（SubD）拓扑、极点、卡线与修改器栈铁律

1. **四边面与极点**：曲面区严禁 N-gon；3-Pole / 5-Pole 极点必须推到平坦面。
2. **双路线**：影视高模用 **3-Loop 卡线 + SubD**；游戏硬表面中低模用 **单/双段倒角 + `Weighted Normal`**。
3. **修改器栈顺序铁律**：`Mirror (Clipping)` → `Boolean (Exact)` → `Array` → `Solidify (Even Thickness)` → `Bevel` → `Subdivision Surface` 或 `Weighted Normal` 压底。
4. **Pre-Flight 5 项体检**：法线全朝外、`Merge by Distance`、清 `Loose Geometry`、`Scale=(1,1,1)`、`Shade Smooth`。

### 6.2 雕刻前模型布线与拓扑预处理铁律

1. 入口强制 `Apply Scale`；
2. 严禁用 `UV Sphere` 起手（极点扭曲），必须用 **Subdivided Cube → Cast Sphere / IcoSphere / Metaball + Voxel Remesh**；
3. 雕刻前强制 `remove_doubles` → `fill_holes` → `recalc_face_normals(outside)`；
4. **体素密度阶梯迭代**：粗大型（大 `voxel_size`）→ 中级结构（减半）→ 高频细节（再降或切 `Multires`）；硬表面严禁开 Dyntopo。

### 6.3 硬表面雕刻 vs 有机生物雕刻：常用笔刷配伍速查

* **硬表面核心 8 笔刷**：`Clay Strips`（方形衰减铺装甲）、`Scrape`（Sharp/Box 衰减刮平）、`Multiplane Scrape`（双面采样削 90° 锐棱）、`Flatten`（消鼓包）、`Crease / Draw Sharp`（开延迟平滑刻分缝）、`Pinch`（收锐高光棱线）、`Box / Lasso Trim`（布尔切刀）、`Mask + Mask Extract`（贴合提取外挂护甲）。验收必须切 **高光红蜡/镀铬反射材质** 查高光条纹是否平直。
* **有机生物核心 7 笔刷**：`Grab / Elastic Deform`（定大剪影）、`Snake Hook`（拉触手/尖角后补 Voxel Remesh）、`Clay / Clay Strips`（顺肌肉走向堆体积）、`Inflate`（饱满囊泡/眼睑）、`Crease`（深沟骨缝）、`Smooth`（低强度 `0.15~0.3`，严禁猛刷成融蜡）、`Alpha Stamp`（最后 10% 压印鳞片/毛孔并留呼吸区）。

### 6.4 Lookdev 质感细节与 7 大光学杀手锏

* **6 大质感基准**：微倒角抓高光；多层 Noise 驱动粗糙度变化；物理 Albedo（最黑 `0.02~0.04`、最白 `≤0.85`、非金属 `Metallic=0` / 纯金属 `1`）；统一纹素密度；中性棚 + `False Color` 检曝；70/20/10 视觉呼吸区。
* **7 大光学现象**：
  1. **丁达尔体积光**：严禁全局 World 加 Volume，必须用局部体积盒 + `Anisotropy=0.55~0.85` + 3D Noise；
  2. **焦散**：MNEE 物理焦散或 `Light Path (Is Shadow Ray)` 高速艺术焦散；
  3. **菲涅尔与清漆/绒毛**：精准 IOR + `Coat Weight` + `Sheen Weight`；
  4. **次表面散射（SSS）**：皮肤/玉石/生物囊泡配合逆光；
  5. **各向异性（Anisotropic）**：拉丝金属/碳纤维/头发；
  6. **薄膜干涉虹彩**：`Layer Weight` 驱动 `ColorRamp`；
  7. **光学色散**：水晶/宝石特写按波长拆分 IOR。

### 6.5 重拓扑、UV 拆缝、烘焙与三大游戏引擎通道差异表

1. **黄金法则**：凡硬边（≥70°）必切 UV Seam；变形关节保留 3-Loop 循环边；UV 岛横平竖直、Margin/Padding ≥ 16px；法线外推 Cage；`Normal / Roughness / Metallic / AO` 必设 **`Non-Color`**，仅 `BaseColor / Emissive` 用 `sRGB`。
2. **三大主流引擎导出通道对照表（代码层自动映射）**：

| 目标引擎 / 格式 | 打包贴图通道 | 法线贴图绿通道（Y） | 碰撞体命名规范 | 特效实时资产格式 |
| :--- | :--- | :--- | :--- | :--- |
| **glTF 2.0 / Godot 4 / Three.js** | `ORM`（R=AO, G=Roughness, B=Metallic） | **OpenGL (+Y)** | `-col` / `COL_<Name>` | VAT (EXR+JSON) + Flipbook |
| **Unreal Engine 5 (UE5)** | `ORM`（R=AO, G=Roughness, B=Metallic） | **DirectX (-Y，自动翻转 G 通道)** | `UCX_<Name>_01..N`（CoACD 多凸包） | VAT + 多通道 Flipbook + Alembic Groom |
| **Unity (URP / HDRP)** | `Metallic(R) + Smoothness(A = 1-Roughness)` | **OpenGL (+Y)** | `COL_<Name>_01..N`（CoACD 多凸包） | VAT + 多通道 Flipbook |

### 6.6 地编、灯光、动画、VFX 与仿真训练避坑要点

* **场景地编**：1.8m 人偶标尺；散布带随机偏航 + `0.75~1.35` 缩放 + 微嵌地面 1\~3cm；前景/中景/远景三层纵深。
* **高级灯光与电影**：减法布光 + 冷暖色温对比 + Light Linking；24fps 动画必开时序防闪烁降噪；先出 EEVEE 分镜再切 Cycles 精渲。
* **绑定与动画**：机械载具严禁自动权重（必用刚体 Bone Parenting）；动画必加缓入缓出、预备动作与延迟跟随；导出前必做 NLA Bake。
* **VFX 与仿真训练**：Mantaflow Domain 紧贴运动包围盒；URDF/MJCF/USD 必须米制单位、质量 > 0、惯性张量正定、碰撞体走 CoACD 多凸包且 USD 必注 `UsdPhysics` 属性。

---

## 七、14 项全网与一线游戏美术社区硬核增量汇总（V3 已全部合入并实施）

| # | 来源社区 | 硬核增量项 | 落地模块 / 函数 |
| :---: | :--- | :--- | :--- |
| 1 | 知乎 / B站 / YouTube | Cycles 烘焙 3 大防翻车修复（金属 Albedo→Emission、Explode Bake、16-bit Normal） | 支柱 5 `tc_bake_and_export_game_asset` |
| 2 | 知乎 / ArtStation | 破除绝对对称 + 地面接触融合 + 反“脏旧陷阱”叙事磨损 | 支柱 2 `tc_geo_break_symmetry` + Playbook |
| 3 | YouTube / 电影摄影 | 建筑移轴 `shift_y`、前景虚化框景、英雄仰拍与灰度明度分组（Value Grouping） | 支柱 9 `tc_cine_compose_shot` |
| 4 | B站 / ArtStation | Reference-First 三视图正交参考片挂载 | 支柱 4 `tc_env_mount_reference` + `SKILL.md` |
| 5 | YouTube / Cycles TD | 动机布光 + 室内窗洞 `Light Portal`（降噪 70%）+ `Persistent Data` 渲染加速 | 支柱 8 `tc_light_add_indoor_portal` + `tc_set_engine` |
| 6 | ArtStation / 知乎 | Micro-Displacement 真置换微凹凸 + Height Lerp 高度图锐利混合 | 支柱 3 `tc_mat_enable_micro_displacement` / `tc_mat_height_lerp` |
| 7 | B站 / GitHub | 二次元/风格化 NPR 管线（`Shader to RGB` + 脸部球面法线转移 + Inverted Hull 描边） | 支柱 3 `tc_npr_*` |
| 8 | GitHub / Agent 实践 | 增量补丁模式（`blendPath` 精准修改，禁止整脚本重写）与配方记忆 | `SKILL.md` + `craft-playbook.md` |
| 9 | ArtStation / GGAC | 3A 角色多层次眼球 + 泪腺条 + 厚度图 SSS + 皮肤三色区 | 支柱 3 `tc_mat_eye_multilayer` / `tc_mat_skin_three_zone` |
| 10 | ArtStation / 微元素 | 植被与发片法线转移（包裹球 `Data Transfer` + 双面透光） | 支柱 4 `tc_env_foliage_normal_transfer` / 支柱 10 `tc_groom_curves_to_cards` |
| 11 | GGAC / 站酷 / SurfCG | 地编去重复三件套（Vertex Paint + Height Lerp + Tri-Planar）与玩法灯光引导 | 支柱 4 `tc_mat_triplanar_blend` + Playbook |
| 12 | CGJoy | 实时游戏 VFX 三拍节奏 + Mesh Trail 刀光 + Dissolve 灼烧溶解边缘 | 支柱 11 `tc_vfx_mesh_trail` / `tc_vfx_dissolve_rim` |
| 13 | SurfCG / 微元素 | RGB Mask ID 母材质（单图驱动多材质配色与磨损变体） | 支柱 3 `tc_mat_rgb_mask_id` |
| 14 | ArtStation / 站酷 | 作品集四宫格 Breakdown 展示图自动合成器 | 支柱 8 `tc_render_breakdown_sheet` |

> **实施确认**：用户已确认 V3 最终定稿，**Phase 1 \~ Phase 5 一次性全部实施**；并已于 V3.1 补齐 **Sculta（原 Forma）/ Bob 可选无头 MCP 槽位、外部 3D API 新人 1 分钟向导、Three.js 高精度程序化/物理公式工作流、以及多格式 3D 展览台**。

---

## 八、V3.1 增补：Sculta（原 Forma）& Bob 深度工程分析、四引擎分流与 3D 展览台升级

### 8.1 Sculta（原 Forma）与 Bob 工程调研结论

在完成 Blender 5.2 AI Studio V3 与云端图生 3D 接入后，我们针对 2026 年社区热议的轻量级 AI-Native 无头 3D 引擎（**Sculta / Forma** 与 **Bob**）进行了专项调研与架构评估：

> **重要事实核查**：`Forma` 与 `Sculta` 是**同一个项目**——开源仓库 `wrong-nebula/sculta` 早期曾命名为 `Forma`（`forma-3d`），后正式更名为 **Sculta**（npm 包名 `sculta-3d`）。因此只需评估 **Sculta** 与 **Bob（`bndrwe/bob`）** 两套独立引擎。

| 评估维度 | **Sculta（原 Forma，`wrong-nebula/sculta`）** | **Bob（`bndrwe/bob`）** | **结论与定位** |
| :--- | :--- | :--- | :--- |
| **体积与硬件门槛** | ~1.5 MB 纯 Rust 无头二进制，**0 显卡依赖**，毫秒级冷启动 | ~1.2 MB 单文件纯无头二进制，**0 显卡依赖**，极速启动 | 完美适配低配/无独显机器，不抢占 Blender 内存与显存 |
| **建模范式与 AI 友好度** | `Sculta-Pipe` 链式声明语法 + 语义选边（如 `top.edges` 倒角）+ 自动水密/流形（Watertight/Manifold）校验 | 内置建模内核 + **内置无头路径追踪渲染器** + 自动几何诊断自纠错反馈闭环 | AI 写 Sculta/Bob 指令的 token 消耗和语法出错率远低于裸写长段 `bpy` |
| **原生 MCP 接入** | 原生 `sculta-mcp`（支持 `npx -y -p sculta-3d sculta-mcp` 零安装启动或本地二进制） | 通过 Python stdio 桥接脚本（`bob-mcp.py`）接入 MCP | 均可通过 Tedcub `LocalPluginManager` 封装为**可选独立 MCP 槽位** |
| **输出格式** | `STEP` / `STL` / `3MF` / `GLB` / `SVG` | `GLB` / `OBJ` / `STL` + 内置多视角渲染图 | 无缝回流 Tedcub 3D 展览台预览，或导回 Blender 做 Lookdev / 绑定 |
| **擅长场景（甜点区）** | 参数化硬表面零件、机械外壳、工业 CAD、3D 打印可打印件、毫秒级结构原型 | 轻量无头几何建模 + 不依赖 Blender 的纯命令行视觉自检与快速概念体块 | 补齐“无独显/无需开 Blender 时的极速硬表面与原型闭环” |
| **明确边界（不能替代什么）** | ❌ **不能替代云端图生 3D**（Tripo / Meshy / 混元 3D）做复杂三视图有机生物、写实角色/龙将雕塑 | ❌ **不能替代 Blender 5.2** 做 3A 写实材质 Lookdev、骨骼绑定动画、电影运镜与粒子/流体仿真 | 严禁把复杂生物/三视图角色错误分流给 Sculta/Bob，否则同样会退化成几何块 |

### 8.2 四引擎智能分流架构（已落地）

为避免“一把锤子敲所有钉子”，我们在 `skills/blender-ai-studio/SKILL.md` 与后端插件槽位中确立了 **四引擎自动分流协议**：

1. **云端图生 3D / 文生 3D API（Tripo / Meshy / 混元 3D / 本地 ComfyUI）**：
   * **适用**：用户提供了三视图/原画参考图，或需求涉及复杂有机生物、角色、雕像、写实异形资产。
   * **铁律**：优先走云端 API 生成高精度基础网格（Base Mesh，**本机 0 显卡门槛**），再回流 Blender 做比例精修、QuadriFlow 重拓扑、材质 Lookdev 与展台导出。
2. **可选无头 MCP 槽位（Sculta / Bob）**：
   * **适用**：硬表面机械零件、CAD/3D 打印水密件、低配机极速体块原型与无需启动 Blender 的轻量化造型任务。
   * **实现**：在 `packages/server/src/blender-studio-plugin.ts` 与 `packages/server/src/routes/blender-studio-routes.ts` 中新增 `detectHeadless3DEngine("sculta" | "bob")`、`/headless-3d/detect` 与 `/headless-3d/mount` 路由，支持一键检测本机二进制 / `npx` 零安装通道，并通过 `LocalPluginManager` 按需挂载、启停与卸载；在 `BlenderStudioCard.tsx` 提供折叠式 **Mode C** 管理面板。
3. **Three.js 高精度程序化与物理公式工作流（`skills/threejs-precision-3d`）**：
   * **适用**：渐开线齿轮、NACA 翼型、悬链线、螺旋弹簧等需要**精确数学/物理公式**建模，或需要可交互实时 WebGL 展示与一键导出 `.glb` 的工程/科普/产品可视化任务。
   * **实现**：沉淀 `skills/threejs-precision-3d/SKILL.md` 与 `references/math-physics-recipes.md`，内置 `RoomEnvironment` + `ACESFilmicToneMapping` + 相机预设 + `GLTFExporter` 完整工作室 HTML 模板。
4. **Blender 5.2 AI Studio（全栈主控台）**：
   * **适用**：最终写实 PBR Lookdev、多视图精修、雕刻、骨骼绑定、动画、粒子/流体 VFX、电影摄影机运镜、UE5/Unity/Godot 烘焙导出与仿真数据集生成。

### 8.3 外部 3D API 新人 1 分钟向导与一键连通性探测（已落地）

* 将原外部 3D API 配置重做为 **云端免显卡（推荐：Tripo / Meshy / 混元 3D）** 与 **本机高配显卡（ComfyUI 3D）** 两组，隐藏默认高阶 Endpoint 参数，提供**三步新人引导**（注册取 Key → 粘贴 Key → 一键测试并保存）。
* 新增后端真实探针 `POST /api/plugins/blender-studio/external-3d/test`：Tripo 实时查询余额与凭证状态、Meshy 校验鉴权头、ComfyUI 探测 `/system_stats` 显存/GPU 信息，帮助新人秒级定位配置问题。

### 8.4 内置 3D 展览台（Showroom）全面升级（已落地）

针对 `packages/web-chat/src/utils/glb-viewer.ts`、`GlbPreviewViewport.tsx` 与 `artifact-preview-paths.ts` 完成全栈升级：

* **多格式原生支持**：除 `.glb` 外，新增 `.gltf`（含内嵌 Data URI）、`.obj`（保留原生四边面拓扑边）、`.stl`（Binary & ASCII）、`.ply`（ASCII & Binary LE，保留原生四边面）、`.off`（保留原生四边面）共 **6 种常见 3D 格式**。
* **专业影棚展台切换**：新增 **地面展台**、**L 型圆角无影展台（24 段平滑曲面 Cyclorama）** 与 **无展台** 一键切换，并配备展台表面解析软阴影（Contact Shadow）。
* **模型 + 线框同屏叠显与仅四边面开关**：支持实体着色的同时叠加高精度线框（`POLYGON_OFFSET_FILL` 防 Z-Fighting 闪烁），并新增 **「仅四边面」线框开关**——对 `.obj`/`.ply`/`.off` 直接渲染原生四边面边界，对已三角化的 `.glb`/`.stl` 自动执行共面四边对角线抑制，方便主美与 TA 直观检视布线质量。
