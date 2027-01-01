---
name: game-3d-pipeline
description: Stage-gated end-to-end 3D game production SOP (concept → blockout → hero asset → UV/bake → rig → export → engine playable prototype) with hard QA gates via tc_qa_audit and the platform budgets in game-asset-qa. Use when the user wants to build a 3D game, a game-ready asset set, or a playable 3D prototype.
---

# Game 3D Pipeline — 阶段闸门式全流程 SOP (V4)

Builds on `blender-ai-studio` (modeling kernel) and `threejs-precision-3d` (web playable). Never skip a gate; a failed gate loops back to its stage.

## 0. Intake（先问清再动手，最多 4 问）
平台(mobile/web/pc/console) · 引擎(Three.js/Unity/UE5/Godot) · 风格(写实/低多边形/手绘/NPR) · 玩法一句话。写入 `GAME_BRIEF.md`，后续所有预算引用它。

## 1. Gate 流程

| Stage | 产出 | 通过条件 |
|---|---|---|
| S1 Concept | 3 张风格板 + 比例表(米制) | 用户确认风格与角色身高/场景尺度 |
| S2 Blockout | 灰盒关卡 + 灰模资产(同一米制) | 可跑通核心玩法循环；碰撞可用 |
| S3 Hero Asset | 高模/AI 底模 + 材质 | 复杂角色必须走 AI 底模(见 blender-ai-studio §1)，不得纯代码拼 |
| S4 Game-Ready | 重拓扑 + UV + 烘焙 + LOD + 碰撞 | `tc_qa_audit_scene()` 全部 `pass` |
| S5 Rig/Anim | 骨骼 + idle/walk/action | 蒙皮无穿插；动画首尾帧循环 |
| S6 Export | GLB/FBX + 命名规范 | 目标引擎导入无报错、尺度正确 |
| S7 Playable | 可运行原型 + 帧率实测 | 达到平台帧率目标，见下 |

## 2. QA 闸门用法（S4 强制）
1. 在 Blender 里：`report = tc_qa_audit_scene()`，把 JSON 返回。
2. 用 `evaluateAssetAudit(asset, platform, role)`（`packages/server/src/game-asset-qa.ts`）评分；`blocker` 必修，总分 ≥ 80 才放行。
3. 每个 issue 自带 `fix`（对应 `tc_game_*` 函数）；修完重新审计，最多循环 3 轮，仍失败则向用户汇报具体原因而非硬过。

预算速查（三角面，prop 为 ×0.25，weapon ×0.6，vehicle ×1.5，env ×0.5，角色 ×1）：mobile 5k · web 15k · pc 60k · console 80k。贴图上限 1k/2k/4k/4k。

## 3. 命名与约定
`SM_`静态 · `SK_`骨骼 · `T_`贴图(`_BC/_N/_ORM`) · `M_`材质 · `UCX_`/`COL_`碰撞 · `_LOD0..2`。1 单位 = 1 米，Z 轴向上导出，缩放已应用，原点在底部中心或功能支点。

## 4. 复用与效率
- 先 Poly Haven/ambientCG；其次 trim sheet + 模块化拼装，而不是每件资产独立贴图。
- 相同几何用实例；平台 mobile/web 合并材质 ≤3。
- 每个 Stage 结束写一行进度到 `GAME_BRIEF.md`，支持中断续跑。

## 5. S7 可玩验证
- Web：用 `threejs-precision-3d` 搭场景，GLB 加载 + 简易控制器 + 碰撞；实测 FPS（目标 mobile 30 / 其余 60），记录 draw calls 与三角面总数。
- 交付前截图或录屏验证，不得只凭"应该能跑"汇报完成。

## 6. 社区实践补充（V4.1，源自 GitHub / X 调研，已在 Blender 5.2.2 实测）
- **AI 底模三角面汤先清理再重拓扑**：`tc_clean_ai_mesh(obj)` 合并重复点、删除面积占比 <1% 的漂浮碎壳、重算法线；之后再 `tc_game_quad_retopo`。社区同类工具可参考 CurioMesh（开源自动四边面重拓扑）、UVgami/xatlas（自动 UV）、polypulse（LOD/碰撞），使用前须核对许可证与 Blender 5.2 兼容性，不得盲装。
- **Trim sheet / 图集**：`tc_uv_snap_to_trim(obj, (u0,v0,u1,v1))` 把 UV 线性映射进指定条带，减少材质数与贴图数。
- **Bind-then-Probe 闭环**：任何程序化 / GeoNodes 改动后必须 `tc_probe_scene()`，核对包围盒、求值后三角面、修改器栈、实例数，再渲染一帧确认；不能只看渲染图（漂亮的图可能掩盖坏几何）。
- **GeoNodes 优先**：能参数化的（栏杆、管线、散布）让 agent 建 GeoNodes 修改器树，而不是手拼静态网格；连接插槽用名称而非索引（跨版本更稳）。
- **破坏性操作护栏**：大量细分/散布前跑 `tc_guard_modifier_budget()`；工作限定在独立 Collection 内，出错只删该 Collection，不重置整个文件。
- **GeoNodes 一键封装**：`tc_gn_instance_along_curve(curve, instance_obj, count=10)` 按插槽名建「曲线重采样→沿线实例化(可对齐切线)」修改器；用 `tc_gn_set_input(mod, "Count", 12)` 按名改参数（Blender 5.2 走 `modifier.properties.inputs[id]["value"]`，旧版自动回退）。
- **QA 已计入漂浮碎壳**：`FLOATING_SHELLS`（major），修复用 `tc_clean_ai_mesh`。

## 7. GeoNodes 模板库（支柱 15，Blender 5.2.2 实测）
全部按插槽「名称+类型」连线，关键参数暴露为修改器输入，用 `tc_gn_set_input(mod, "名称", 值)` 修改；`tc_gn_list_templates()` 列出全部，`tc_gn_apply_template(name, ...)` 按名分发。多个源物体（list）会自动建 Collection 并随机挑选，源物体默认隐藏。

| 模板 | 用途 | 暴露参数 |
|---|---|---|
| `tc_gn_instance_along_curve` | 沿曲线排布（栏杆柱/路灯/管卡），支持按长度等距 | Count, Spacing Length, Scale, Scale Jitter, Yaw Jitter, Seed |
| `tc_gn_scatter_on_surface` | 地表散布（草/石/树），随机或泊松盘（min_distance>0），贴法线 | Density, Seed, Scale, Scale Jitter, Yaw/Tilt Jitter, Min Distance |
| `tc_gn_array_grid` | 3D 网格阵列 | Count X/Y/Z, Spacing X/Y/Z |
| `tc_gn_array_radial` | 环形阵列（柱廊/齿轮齿/灯环） | Count, Radius, Rotate Offset |
| `tc_gn_wall_modular` | 沿曲线砌墙，多行、错缝（running bond） | Module Length, Module Height（rows 为建树时参数） |
| `tc_gn_wall_slab` | 整体墙体 + 等距门窗洞（布尔） | Length, Height, Thickness, Openings, Opening W/H, Sill Height |
| `tc_gn_stairs` | 实心台阶 | Steps, Rise, Run, Width |
| `tc_gn_fence` | 沿曲线围栏：立柱 + N 道横栏 | Post Count, Height, Rail Size |

使用后务必 `tc_probe_scene()` 核对实例数与包围盒；大量散布先 `tc_guard_modifier_budget()`。

### 7.1 一键调用（免写脚本）
`tedcub_blender(action="gn_template", template="list")` 取目录与全部参数默认值；然后例如：
`tedcub_blender(action="gn_template", template="scatter_on_surface", hostObject="Ground", instanceObjects=["Rock_A","Rock_B"], params={"density":4,"min_distance":0.8}, blendPath="…/scene.blend")`
- 不给 `blendPath` 则新建场景；宿主/源物体不存在会自动补（曲线/平面/占位立方体），占位物体名在返回的 `placeholders` 里——**若出现占位，说明没用到真实资产，需要换成真实模型再跑**。
- 返回 `probe`（实例数、包围盒、求值面数）+ `guard`（是否过重）+ 导出的 `.blend` 与应用修改器后的 `.glb`。参数名只能用目录里列出的，非法参数会被拒绝并提示可用项。
- HTTP 入口：`POST /api/plugins/blender-studio/gn-template`。
