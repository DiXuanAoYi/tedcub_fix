# Tedcub 3D 行业核心工艺经验库与实操细节手册（Craft Playbook V3）

> 本手册沉淀自 Senior TA、主美、高级灯光师、CG 摄影指导、绑定动画师与特效仿真工程师的一线实战经验，并与 `tedcub_helpers` 代码护栏一一对应。

## 1. 项目初始化与 Blender 5.2 LTS 避坑铁律
- **公制真实尺度**：`tc_compat_set_metric_scene()` 强制 `METRIC / 1.0 / METERS`（人高 1.75–1.80m、门洞 2.1–2.4m、超跑长 4.5–4.8m）。
- **Pivot 与变换归零**：导出/雕刻/加修改器前必须 `Apply Scale`；静态道具原点放底部中心 `Z=0`，活动部件放真实轴心。
- **色彩与裁剪面**：`clip_start=0.05m`、`clip_end=500m` 防 Z-Fighting；锁定 **`AgX`**（影视合成可选 `ACEScg`）；强制开启 `scene.render.use_persistent_data = True` 提速 2–4x。
- **集合分层**：`00_Reference` → `01_Hero_Asset` → `02_Environment` → `03_Rig_Anim` → `04_Lighting_Cam` → `05_VFX_Sim`。
- **Blender 5.2 LTS 必避 5 坑**：
  1. 动画曲线统一走 `tc_compat_get_fcurves(action, obj)`（5.0+ Slotted Actions `channelbag`）；
  2. 雕刻笔刷属性用 `brush.sculpt_brush_type`（兼容 4.x `sculpt_tool`）；
  3. EEVEE 标识符通过 `tc_compat_eevee_engine()` 自动探测 `BLENDER_EEVEE` / `BLENDER_EEVEE_NEXT`；
  4. 禁用已移除的 `bgl` 与 `paint.eraser_brush`；
  5. 布料/毛发优先使用 5.2 原生 XPBD Solver。

## 2. 硬表面与 SubD 拓扑、破对称与接地融合
- **修改器栈顺序铁律**：`Mirror (Clipping)` → `Boolean (Exact)` → `Array` → `Solidify (Even)` → `Bevel (Angle)` → `Subsurf` 或 `Weighted Normal` 压底（调用 `tc_hardsurface_finish`）。
- **破除 CG 塑料感（Break Symmetry）**：调用 `tc_geo_break_symmetry` 引入细微倾角、局部凹痕与非对称细节；物体落地处叠加 AO/高度过渡带（积灰/潮湿/碎石）；拒绝无逻辑的全局均匀脏旧（反“Dirty Trap”）。

## 3. 雕刻前布线与笔刷配伍
- **起手基底**：严禁用 `UV Sphere`（极点扭曲），必用 `tc_sculpt_metaball_base` 或 Subdivided Cube + `Voxel Remesh`；多件合并走 `tc_sculpt_voxel_union`（KDTree 保留材质分区）。
- **硬表面 8 笔刷**：`Clay Strips`、`Scrape`、`Multiplane Scrape`、`Flatten`、`Crease`、`Pinch`、`Trim`、`Mask Extract`。
- **有机生物 7 笔刷**：`Grab`、`Snake Hook`、`Clay`、`Inflate`、`Crease`、`Smooth`（低强度 `0.15–0.3`，严禁刷成融蜡）、`Alpha Stamp`（最后 10% 压印鳞片/毛孔/脉络）。

## 4. Lookdev 质感、7 大光学杀手锏与社区 6 大专项工艺
- **物理 Albedo 红线**：最黑 `0.02–0.04`，最白 `≤0.85`；非金属 `Metallic=0`，纯金属 `Metallic=1`。
- **Micro-Displacement + Height Lerp**：特写开启 `tc_mat_enable_micro_displacement`（真置换剪影）；材质混合用 `tc_mat_height_lerp`（砖缝先积泥/雪，漆面先露底漆）。
- **RGB Mask ID 母材质**：用 `tc_mat_rgb_mask_id` 单张蒙版驱动 3 套材质变体，极致省显存。
- **3A 角色眼球与三色区皮肤**：`tc_mat_eye_multilayer`（内凹虹膜 + 高光角膜 + 湿润泪腺条）+ `tc_mat_skin_three_zone`（反 AO 厚度图驱动 SSS + 额黄/颊红/颌冷）。
- **二次元 / 风格化 NPR**：`tc_npr_cel_shader` + `tc_npr_transfer_face_normals`（根治脸部怪异阴影）+ `tc_npr_inverted_hull_outline`。
- **植被/发片法线转移**：`tc_env_foliage_normal_transfer` / `tc_groom_curves_to_cards` 投影包裹球法线，告别黑面纸片。
- **7 大光学**：局部体积盒丁达尔（`Anisotropy=0.55–0.85`，严禁全局 World Volume）、MNEE/Light-Path 焦散、菲涅尔/清漆/绒毛、逆光 SSS、各向异性拉丝、薄膜干涉虹彩、光学色散。
- **室内降噪杀手锏**：窗洞必加 `tc_light_add_indoor_portal`（`is_portal=True`，噪点直降 70%）。

## 5. Cycles 烘焙 3 大致命防翻车修复与多引擎通道差异
- **3 大必杀修复**（已内置于 `tc_bake_and_export_game_asset`）：
  1. **Metallic=1 Albedo 转临时 `Emission (EMIT)` 烘焙**（防止纯金属在 Cycles `DIFFUSE` 通道烘成纯黑）；
  2. **自动爆炸烘焙（Explode Bake）**：烘焙前将紧密相邻的高/低模部件拆开 2.0m 防止互相投影黑斑，烘完自动还原；
  3. **16-bit Normal Map 烘焙**：消除光滑车漆/金属上的 8-bit 阶梯色带。
- **多引擎自动打包规范**：
  - `gltf` / `godot`：ORM（R=AO, G=Roughness, B=Metallic）+ **OpenGL (+Y)** 法线；
  - `ue5`：ORM + **DirectX (-Y，自动翻转绿通道)** + `UCX_<Name>_01..N`（CoACD 多凸包）；
  - `unity`：**Metallic(R) + Smoothness(A = 1 - Roughness)** + OpenGL (+Y) 法线。

## 6. 电影构图、实时游戏 VFX 与仿真训练要点
- **电影构图**：建筑用 `tc_cine_compose_shot(..., style="arch_tilt_shift", shift_y=0.12)` 垂直矫正；24fps 动画必开 `Vector` 通道防闪烁时序降噪；出作品集调用 `tc_render_breakdown_sheet` 生成 ArtStation 四宫格拆解图。
- **CGJoy 实时游戏 VFX**：严守三拍节奏（蓄力 → 命中帧爆发 → 消散余韵），用 `tc_vfx_mesh_trail` 做 UV 流动刀光、`tc_vfx_dissolve_rim` 做灼烧溶解边缘，并用 `vfx_export` 输出 VAT EXR 或多通道 Flipbook。
- **仿真与具身智能**：`sim_export_robotics` 自动计算质量/正定惯性张量 + CoACD 多凸包 + Phobos URDF / MuJoCo MJCF / Isaac Sim `UsdPhysics` 覆盖层。
