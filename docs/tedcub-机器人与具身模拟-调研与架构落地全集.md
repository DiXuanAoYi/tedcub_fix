# Tedcub 机器人与具身模拟（Robotics & Embodied AI Simulation）调研、架构设计与落地全集

> 生成日期：2027-01-02  
> 适用项目：Tedcub（`c:\Users\13727\Downloads\tedcub_fix-upgraded-v7`）  
> 范围：GitHub / Hugging Face / arXiv / X & StackOverflow 跨社区调研精华 + `/grill-me` 架构决策 + Tedcub 已落地代码与使用指南

---

## 一、跨社区技术调研全景（2025–2026 主流生态）

### 1. 浏览器零门槛物理与机器人可视化（GitHub / X / StackOverflow）

| 方向 | 代表开源项目 / 标准 | 核心能力与工程要点 |
| --- | --- | --- |
| **浏览器物理引擎** | `zalo/mujoco_wasm`、DeepMind 官方 `@mujoco/mujoco` | 将 MuJoCo 编译为 WebAssembly，在浏览器内零 GPU 跑真实刚体接触动力学；可直接读写类型化状态数组 `qpos` / `qvel` / `ctrl` 并施加外力。 |
| **虚拟文件系统 (VFS)** | Emscripten `mujoco.FS` | 浏览器无法直接访问本地目录，加载 `.xml`（MJCF）/ `.urdf` 及关联 `.stl` 网格时，需先写入内存 VFS（`mujoco.FS.writeFile`）再调用 `MjModel.loadFromXML()`。 |
| **URDF Web 可视化** | `gkjohnson/urdf-loaders`（NASA JPL 衍生）、`rapyuta-robotics/urdf-js`、`renarj/urdf-viewer`、`urdf-design` | 解析 URDF 运动学树、关节滑块（Joint Sliders）、碰撞体叠加与本地文件夹/ZIP 拖拽预览。 |
| **格式对比：URDF vs MJCF** | ROS URDF / MuJoCo MJCF | **URDF** 通用性强、ROS 生态普及，但高级接触动力学/闭环约束表达弱；**MJCF** 是 MuJoCo 原生格式，接触动力学与 `MjSpec` 程序化建模极强。现代工具链普遍双格式并存。 |

### 2. AI Agent 驱动仿真与安全防火墙（GitHub MCP 生态）

- **`sandraschi/mujoco-mcp` / `Rongxuan-Zhou/mujoco-mcp-server`**
  - 将“加载 URDF/MJCF 模型、单步/连续步进仿真、查询关节状态与接触力、录制轨迹、参数扫描”暴露为标准 **MCP (Model Context Protocol)** 工具。
  - 使 AI 编码 Agent 能够闭环执行：`写控制脚本 → 跑仿真 → 读取指标/多视角截图 → 自动调参迭代`。
- **`ros-claw/mjlab-mcp-server`（e-URDF 安全防火墙）**
  - 在 Agent 与仿真/真机之间加入结构化安全校验层：关节限位（`lower`/`upper`/`effort`/`velocity`）、质量/惯量正定性、无环运动学树校验与越界指令拦截。

### 3. 具身数据集、浏览器回放与 VLA 基座模型（Hugging Face）

- **LeRobot 生态与浏览器可视化器（`huggingface.co/spaces/lerobot/visualize_dataset`）**
  - 支持免本地安装、直接在浏览器内检查 **SO-100 / SO-101 桌面机械臂、双臂 OpenArms、Unitree G1 人形机器人** 等数据集（如 `lerobot/svla_so101_pickplace`）。
  - 核心交互三件套：
    1. **多视角视频帧同步播放**（腕部相机 + 第三视角相机）
    2. **关节/动作/速度/奖励时序曲线（Time-Series Telemetry）**
    3. **3D 机器人帧级动作回放与异常 Episode 过滤**
- **主流具身策略 / VLA 模型家族**
  - **SmolVLA（450M）**：Hugging Face 推出的轻量级 VLA，消费级硬件友好，适合在社区与个人数据集上快速微调。
  - **ACT (Action Chunking with Transformers)**：低成本双臂/单臂模仿学习经典基线。
  - **OpenVLA / $\pi_0$ (Physical Intelligence) / NVIDIA Isaac GR00T**：高容量通用具身基座模型，已逐步统一接入 LeRobot 数据与评测接口。

### 4. 前沿高性能 GPU 仿真与 Sim-to-Real 对比（arXiv 2025–2026）

| 仿真平台 | 核心引擎 / 后端 | 擅长场景 | 硬件要求 | 典型选型建议 |
| --- | --- | --- | --- | --- |
| **MuJoCo Playground** | MJX（MuJoCo in JAX） | 四足、人形、灵巧手快速 RL 原型与零样本 Sim-to-Real | 单张桌面 GPU 即可数分钟出策略；CPU 亦可跑原生 MuJoCo | 轻量化、可移植性最高，最适合快速迭代与 Agent 闭环 |
| **Genesis (`genesis-world`)** | Quadrants 编译器（CUDA / Vulkan / Metal / CPU） | **多物理场耦合**：刚体 + 柔体 FEM + MPM + 流体 SPH/PBD | 支持 CPU 调试，大规模并行需 GPU | 涉及软体抓取、流体、颗粒物交互的首选 |
| **ManiSkill3** | SAPIEN 并行渲染 + GPU 物理 | 高吞吐（数万 FPS）视觉操作 RL、点云/体素输入 | Linux + NVIDIA GPU 集群为主 | 专注接触密集型桌面抓取与大规模视觉策略训练 |
| **NVIDIA Isaac Lab** | Isaac Sim + PhysX / Newton + OpenUSD | 光追 RTX 传感器、OpenUSD 数字孪生、人形复杂场景 | 较高规格 NVIDIA RTX GPU | 需要影视级光追传感器、OpenUSD 与 NVIDIA 全家桶部署 |

### 5. Windows / 低配无 GPU 设备的社区实践痛点（StackOverflow & X）

1. **最大劝退点**：强制安装 Docker、WSL2 ROS2 桌面版或重型 Isaac Sim，导致普通 Windows 笔记本根本跑不起来。
2. **最佳实践路线**：
   - **前端（零门槛）**：浏览器内纯 TS 运动学 + 懒加载本地离线 MuJoCo WASM，零显卡秒开预览与交互。
   - **本机 CPU（轻量验证）**：通过 `uv pip install mujoco`（无需 Docker/ROS）在本地跑 CPU 刚体接触动力学与 MCP 桥接。
   - **云端/远程 GPU（重度训练）**：把 Isaac Lab / ManiSkill3 / Genesis 放在远程 GPU 机，通过 HTTP/SSH MCP 节点回传轨迹（`.lerobot.json`）与多视角视频到本地回放。

---

## 二、Tedcub 架构设计决策（`/grill-me` 对齐结论）

### 1. 全能双层架构（L1 + L2 融合）
- **L1 浏览器零 GPU 层（开箱即用）**：内置 URDF/MJCF/LeRobot 解析、3D 视口、关节滑块、正逆运动学 (FK/IK)、2D LiDAR 射线、质心/接触力显示与离线 MuJoCo WASM。
- **L2 本地/远程科研管线层（按需挂载）**：沿用 Tedcub `BlenderStudioCard`（Sculta/Bob）的一键探测/挂载 MCP 槽位范式，按需挂载 `MuJoCo Python`、`Genesis`、`LeRobot`、`ROS2` 与 `Remote GPU Sim Node`。

### 2. 面向 Harness 演进的界面形态：渐进融合 + 可展开工作台
- **为什么不做割裂式独立重型 IDE？**
  - Tedcub 的核心壁垒是 **Agent + Harness 闭环**（对话 → 生成/修改 → 自动安全体检与仿真验真 → 指标反馈 → 迭代）。独立重型 IDE 会割裂对话上下文、重复造 VS Code / Foxglove 的轮子。
- **最终落地方案**：
  - **平时（Harness 原生模式）**：Agent 生成或修改 `.urdf` / `.mjcf` / `.lerobot.json` 后，直接在右侧栏 `ArtifactPreviewDrawer` 交互检视；原有 3D 展台（`.glb`/`.obj`/`.stl`）右下角提供「🤖 装配为机器人」一键直达入口。
  - **深度调试时（一键全屏展开）**：点击「具身工作台」展开全屏 `RoboticsLabModal`，集中操作 4 类模板、3D 资产装配向导、运动学树与轨迹回放。

### 3. 三层自动级联物理内核（Auto-Cascade Physics Runtime）

```mermaid
flowchart LR
    Request["用户/Agent 触发仿真 (Auto)"] --> CheckA{"Tier A: 本地/远程 Python MCP\n(MuJoCo / Genesis / LeRobot)"}
    CheckA -- "重度/多物理场任务" --> TierA["Python / GPU MCP 执行\n回流轨迹与视频"]
    CheckA -- "实时交互预览" --> CheckB{"Tier B: 本地离线 MuJoCo WASM\n(/robotics/mujoco_wasm.js)"}
    CheckB -- "已就绪" --> TierB["浏览器零 GPU 真实刚体动力学\n(启动 0 体积开销 · 支持离线)"]
    CheckB -- "未安装/受限环境" --> TierC["Tier C: 纯 TS 运动学与 PD 动力学核\n(FK / DLS-IK / LiDAR / 轨迹回放)"]
```

---

## 三、Tedcub 已落地模块与源码索引

### 1. 前端核心引擎与 UI（`packages/web-chat`）

| 文件 | 职责说明 |
| --- | --- |
| `packages/web-chat/src/utils/robotics-types.ts` | 统一机器人 IR（`RobotModelSpec`、`RobotSafetyAuditReport`、`LeRobotEpisodeData`、`PhysicsEngineTier` 等）。 |
| `packages/web-chat/src/utils/robotics-parser.ts` | 零依赖 XML 解析器，支持 URDF / MJCF / LeRobot JSON 解析及 **e-URDF 静态与运行时安全体检**。 |
| `packages/web-chat/src/utils/robotics-kinematics.ts` | Tier C 纯 TS 内核：3D 递归正向运动学（FK）、坐标下降阻尼数值逆运动学（DLS-IK，含奇异位姿破缺与限位钳位）、CoM/接触力计算、2D LiDAR 射线碰撞与 `buildMeshToRobotUrdf()`。 |
| `packages/web-chat/src/utils/robotics-templates.ts` | 4 套内置具身模板 + 示例 LeRobot Episode：`so101-pick-place`、`go2-quadruped-locomotion`、`diff-drive-lidar-nav`、`mesh-to-robot-starter`。 |
| `packages/web-chat/src/utils/robotics-wasm-runtime.ts` | 三层自动级联物理内核探测与切换、懒加载离线 MuJoCo WASM 入口与 PD 动力学步进。 |
| `packages/web-chat/src/components/RoboticsPreviewViewport.tsx` | 右侧栏机器人 3D 视口：实体/碰撞体线框、RGB 关节轴、CoM 投影、接触力矢量、LiDAR 射线、关节滑块、IK 目标求解、引擎切换徽章、安全体检浮层、LeRobot 时间轴与 SVG 时序曲线。 |
| `packages/web-chat/src/components/RoboticsLabModal.tsx` | 可全屏展开的「具身仿真工作台」（4 类模板切换、导出工作区、3D 模型转 URDF 装配向导、运动学树）。 |
| `packages/web-chat/src/components/RoboticsLabCard.tsx` | 挂载在「设置 → 插件与能力中心」的具身工作台卡片与 5 个外部 MCP 槽位管理面板。 |
| `packages/web-chat/src/components/ArtifactPreviewDrawer.tsx` | 接入 `previewKind === "robotics"` 视口渲染，并在 `model3d` 展台新增「🤖 装配为机器人」按钮。 |

### 2. 服务端引擎、REST API 与专家 SOP（`packages/server`）

| 文件 | 职责说明 |
| --- | --- |
| `packages/server/src/robotics-lab-plugin.ts` | `RoboticsLabPluginManager`：配置持久化、5 个外部 MCP 槽位自动探测与 Manifest 生成、4 套模板脚手架导出、3D 网格转 URDF 文件生成、服务端 e-URDF/MJCF 安全审计。 |
| `packages/server/src/routes/robotics-lab-routes.ts` | REST 路由：`GET /api/robotics/status`、`POST /api/robotics/config`、`POST /api/robotics/slots/:id/mount`、`POST /api/robotics/templates/scaffold`、`POST /api/robotics/assemble-mesh`、`POST /api/robotics/audit`。 |
| `packages/server/src/artifact-preview-paths.ts` | 新增 `.urdf` / `.mjcf` MIME，并将 `.urdf` / `.mjcf` / `.lerobot.json` / `.mjcf.xml` / `.urdf.xml` 分类为 `robotics`。 |
| `packages/server/src/template-store.ts` | 新增内置专家模板 `builtin_embodied_robotics_lab`（**具身仿真与机器人控制小队**，含「具身仿真架构师」与「控制策略与安全守门员」及完整 SOP）。 |

### 3. 5 个可选外部仿真 MCP 槽位速查

| 槽位 ID | 引擎 | 硬件需求 | Windows / Unix 推荐安装命令 |
| --- | --- | --- | --- |
| `mujoco-mcp` | MuJoCo Python MCP | **CPU OK** | `uv pip install mujoco mujoco-mcp` |
| `genesis-mcp` | Genesis Multi-Physics MCP | GPU / Remote（支持 CPU 调试） | `uv pip install genesis-world` |
| `lerobot-mcp` | Hugging Face LeRobot MCP | **CPU OK**（训练建议 GPU） | `uv pip install lerobot` |
| `ros2-mcp` | ROS2 / e-URDF Safety MCP | **CPU OK** | Windows: `choco install ros-jazzy-desktop` 或 WSL2；Linux: `sudo apt install ros-jazzy-desktop` |
| `remote-sim-node` | Remote GPU Sim Node (Isaac Lab / ManiSkill3 / MJX) | 云端 / 局域网 GPU | 远程机启动 HTTP/MCP 桥接后填入 Endpoint URL |

---

## 四、单元测试与验证状态

- **前端单测**：`packages/web-chat/src/utils/robotics-sim.test.ts`（覆盖 4 类模板解析与安全审计、SO-101 FK/DLS-IK 收敛与限位钳位、LiDAR 射线障碍物检测、违规 URDF 体检、LeRobot Episode 与 3D 资产转 URDF）。
- **服务端单测**：`packages/server/src/robotics-lab.test.ts`（覆盖预览分类、远程槽位配置与 MCP Manifest、模板脚手架生成、网格装配 URDF、服务端安全审计）。
- **全量校验**：`npm run typecheck`、`9/9` 单元测试、`npm run build:server`、`npm run build:web` 均已通过。


---

## 五、主流机器人与具身仿真框架深度细则

以下按「浏览器零 GPU → 本地 CPU → 单卡/多物理场 → 集群级 GPU / ROS2」的梯度，补充各仿真框架的核心原理、安装配置、关键参数、典型代码骨架、Windows 踩坑点以及与 Tedcub 的对接方式。

---

### 1. MuJoCo & MuJoCo WASM（浏览器零 GPU + 本地 CPU 黄金基线）

#### 1.1 核心定位与技术特点
- **开发者**：Google DeepMind（Apache 2.0 开源）。
- **核心优势**：广义坐标（Generalized Coordinates）动力学求解器，接触力/摩擦力/关节阻尼数值稳定性极高；单核 CPU 即可跑数千 FPS；**原生支持编译为 WebAssembly（`@mujoco/mujoco` / `zalo/mujoco_wasm`）**。
- **核心概念**：
  - `MjModel`：静态模型定义（质量、惯量、几何体、关节限位、执行器、传感器）。
  - `MjData`：动态仿真状态（`qpos` 广义位置、`qvel` 广义速度、`ctrl` 控制输入、`sensordata` 传感器读数、`cfrc_ext` 外部接触力）。
  - `MjSpec`（MuJoCo 3.2+）：Python 端程序化装配场景 API，可直接动态拼接机器人与物体并导出标准 MJCF。

#### 1.2 本地离线 MuJoCo WASM 部署到 Tedcub（Tier B 启用细则）
Tedcub 前端 [robotics-wasm-runtime.ts](file:///c:/Users/13727/Downloads/tedcub_fix-upgraded-v7/packages/web-chat/src/utils/robotics-wasm-runtime.ts) 默认探测 `/robotics/mujoco_wasm.js`，按需懒加载且完全离线：
1. 获取构建产物：`mujoco_wasm.js` 与 `mujoco_wasm.wasm`（来自 `mujoco-js` npm 包或 `zalo/mujoco_wasm` release）。
2. 放置到前端静态目录：`packages/web-chat/public/robotics/mujoco_wasm.js` 和 `packages/web-chat/public/robotics/mujoco_wasm.wasm`。
3. 虚拟文件系统（VFS）挂载流程：
   ```ts
   // 1. 挂载 XML 与关联 STL/OBJ 网格到 Emscripten 内存文件系统
   mujoco.FS.mkdir("/working");
   mujoco.FS.writeFile("/working/scene.xml", mjcfXmlText);
   // 2. 加载模型与状态缓冲
   const model = mujoco.MjModel.loadFromXML("/working/scene.xml");
   const data = new mujoco.MjData(model);
   // 3. 每帧步进（例如 dt=0.002s，60Hz 画面每帧步进 8 次）
   for (let i = 0; i < 8; i++) mujoco.mj_step(model, data);
   // 4. 读取 qpos / qvel 回写到 3D 视口
   ```
4. **常见问题**：
   - 若 XML 中 `<mesh file="arm.stl"/>` 引用了外部网格，必须先把对应二进制 `Uint8Array` 写入 VFS 同名路径，否则 `loadFromXML` 会报找不到文件。
   - 若未放置 WASM 文件，Tedcub 自动静默降级到 **Tier C 纯 TS 核**，不报错、不卡首屏。

#### 1.3 本地 CPU Python + `mujoco-mcp` 对接细则
- **Windows 一键安装（无需 Docker / 无需显卡）**：
  ```powershell
  uv pip install mujoco mujoco-mcp
  python -c "import mujoco; print(mujoco.__version__)"
  ```
- **典型最小闭环脚本（Python CPU 仿真 + 导出 Tedcub `.lerobot.json`）**：
  ```python
  import json, mujoco, numpy as np

  model = mujoco.MjModel.from_xml_path("unitree_go2_trot.mjcf")
  data = mujoco.MjData(model)
  frames = []

  for step in range(200):
      data.ctrl[:] = 0.25 * np.sin(step * 0.08) if model.nu > 0 else []
      mujoco.mj_step(model, data)
      if step % 4 == 0:
          frames.append({
              "timestamp": round(float(data.time), 3),
              "state": {f"q{i}": round(float(data.qpos[i]), 4) for i in range(min(8, model.nq))},
              "contactForce": round(float(data.ncon), 2),
          })

  with open("run_output.lerobot.json", "w", encoding="utf-8") as f:
      json.dump({"version": "lerobot/v2.1", "datasetId": "local/mujoco", "fps": 25, "frames": frames}, f, indent=2)
  ```
- **Tedcub 挂载**：设置 → 插件与能力中心 → 具身仿真工作台 → `MuJoCo Python MCP` → 点击「一键挂载 MCP」。

---

### 2. MuJoCo Playground & MJX（JAX GPU 极速并行 RL）

#### 2.1 核心定位与技术特点
- **开发者**：Google DeepMind + UC Berkeley。
- **核心优势**：把 MuJoCo 求解器重写为纯 JAX 算子（**MJX**），可在单张消费级 GPU 上同时并行跑 **2,048–8,192 个仿真环境**，数分钟完成四足/人形步态或灵巧手策略训练，并已在多个基准中验证 **零样本 Sim-to-Real**。
- **内置环境库**：
  - Locomotion：Unitree Go1 / Go2、Boston Dynamics Spot、Unitree G1 / H1、Berkeley Humanoid、OP3。
  - Manipulation：Franka Panda、Leap Hand 灵巧手旋转魔方、Aloha 双臂。
  - DM Control Suite：全部经典连续控制任务。

#### 2.2 安装与硬件边界
- **硬件要求**：训练建议 Linux/WSL2 + NVIDIA GPU（CUDA 12+，8GB+ 显存即可起步）；CPU 仅适合调试环境代码。
- **安装命令**：
  ```bash
  uv pip install "jax[cuda12]" mujoco mujoco-mjx playground
  ```
- **关键调参细节（避坑）**：
  - MJX 为追求 GPU 吞吐，默认简化了复杂网格碰撞（优先使用 `capsule` / `sphere` / `box` 近似碰撞体，避免高面数 `.stl` 参与接触计算）。
  - `iterations`（求解器迭代次数）与 `ls_iterations`（线搜索次数）通常设为 `1~4`，过大会显著拖慢 GPU 步进速度。
- **Tedcub 联动**：在云端/WSL2 跑完策略 rollout 后，将 `.mjcf` 与导出的 `.lerobot.json` 放回工作区，直接在 Tedcub 右侧栏逐帧检查步态与 CoM 稳定性。

---

### 3. Genesis（`genesis-world`，新一代统一多物理场仿真）

#### 3.1 核心定位与技术特点
- **开发者**：Genesis Embodied AI 开源社区（CMU / MIT / 清华 / 斯坦福等合作发起）。
- **核心差异化**：把多种原本割裂的物理求解器统一在同一个可微分、跨平台架构下：
  - **Rigid（刚体）**：机械臂、四足、人形关节动力学。
  - **FEM（有限元）**：弹性软体、硅胶夹爪、可形变器官/布料。
  - **MPM（物质点法）**：橡皮泥、雪、沙粒、半固态食物。
  - **SPH / PBD（流体与颗粒）**：倒水、液体搅拌、颗粒搬运。
- **跨平台编译器（Quadrants）**：一套 Python 代码自动编译到 **CUDA（NVIDIA）/ Vulkan（通用独显/集显）/ Metal（macOS）/ CPU**。

#### 3.2 安装、配置与踩坑细节
- **安装命令**：
  ```powershell
  uv pip install torch genesis-world
  ```
- **最小多物理场示例**：
  ```python
  import genesis as gs

  # 无 NVIDIA 显卡时可切为 gs.cpu 或 gs.vulkan
  gs.init(backend=gs.cpu)
  scene = gs.Scene(show_viewer=False)
  scene.add_entity(gs.morphs.Plane())
  franka = scene.add_entity(gs.morphs.MJCF(file="xml/franka_emika_panda/panda.xml"))
  scene.build()

  for _ in range(120):
      scene.step()
  ```
- **社区实测避坑点**：
  - **首次 JIT 编译慢**：Genesis 首次构建场景时会做内核编译（几十秒属正常），二次运行走缓存很快。
  - **接触稳定性调优**：在高精度硬表面抓取场景中，建议调小 `dt`（如 `0.002`~`0.004`）并适当提高 `substeps`（如 `2`~`4`），防止细小物体穿透夹爪。
  - **Windows 显存注意**：无独显或显存 < 6GB 时，强制 `gs.init(backend=gs.cpu)` 做逻辑验证，大规模并行训练交给远程 GPU 节点。

---

### 4. Hugging Face LeRobot（低成本具身硬件 + 数据集 + VLA 全栈）

#### 4.1 核心定位与技术特点
- **开发者**：Hugging Face Robotics 团队。
- **核心定位**：把机器人模仿学习与 VLA 做到像 `transformers` 一样开箱即用，打通 **遥操作采集 → 标准化数据集（Parquet + MP4）→ 策略训练 → 仿真评测 → 真机部署**。
- **主流开源低成本硬件**：
  - **SO-100 / SO-101**：千元级 3D 打印 6-DOF 桌面机械臂（Leader/Follower 双臂遥操作），社区数据集最丰富。
  - **LeKiwi**：带全向轮底盘的移动版 SO-100。
  - **ALOHA / Koch / OpenArms / Unitree G1**：覆盖桌面双臂到开源人形。

#### 4.2 数据集格式（LeRobot v2.1）与浏览器回放
- **磁盘结构**：
  - `meta/info.json`：FPS、关节名称、相机分辨率、特征维度。
  - `data/chunk-000/episode_000000.parquet`：每帧 `observation.state`、`action`、`timestamp`、`next.reward`、`next.done`。
  - `videos/chunk-000/observation.images.top/episode_000000.mp4`：同步多视角视频。
- **免安装浏览器回放**：直接访问 `https://huggingface.co/spaces/lerobot/visualize_dataset`，输入任意数据集 ID（如 `lerobot/svla_so101_pickplace`）即可检查帧级动作与视频。
- **Tedcub 兼容格式（`.lerobot.json`）**：Tedcub 右侧栏原生支持将 Episode 导出为轻量 JSON（含 `fps`、`jointNames`、`frames[].state/action/reward/contactForce` 及可选 `urdfXml`/`mjcfXml`），离线零网络即可拖动时间轴 + 看 SVG 时序曲线 + 驱动 3D 机器人同步回放。

#### 4.3 内置策略与 VLA 模型选型细则
| 模型 | 参数量级 | 硬件门槛 | 适用场景 |
| --- | --- | --- | --- |
| **ACT** | ~80M | 单卡 8GB / 甚至 CPU 推理 | 单任务高精度桌面抓取、叠衣、插拔（最稳基线） |
| **Diffusion Policy** | ~100M–250M | 单卡 12GB | 多模态轨迹分布（绕障、推箱、多解路径） |
| **SmolVLA** | **450M** | 消费级单卡（12–16GB 微调，CPU/端侧可推理） | 开源轻量语言指令泛化 VLA，个人开发者首选 |
| **OpenVLA / $\pi_0$ / GR00T** | 3B–7B+ | A100 / H100 / 24GB+ LoRA | 多任务跨本体通用具身基座模型 |

- **安装与常用命令**：
  ```bash
  uv pip install lerobot
  # 在线/离线评测策略示例（需对应仿真环境如 gym-pusht / gym-aloha）
  lerobot-eval --policy.path=lerobot/act_aloha_sim_insertion_human --env.type=aloha
  ```

---

### 5. NVIDIA Isaac Lab & Isaac Sim（工业级 OpenUSD + 光追仿真）

#### 5.1 核心定位与技术特点
- **开发者**：NVIDIA（基于 Omniverse / OpenUSD / PhysX 5，并逐步引入与 DeepMind/Disney 联合推进的 **Newton** 物理引擎）。
- **核心优势**：
  - **OpenUSD 工业管线**：无缝衔接 Blender / Maya / SolidWorks / CAD 资产，支持大型工厂/家庭/仓储数字孪生场景。
  - **RTX 路径追踪传感器**：高保真 RGB、深度相机、鱼眼、LiDAR、事件相机与域随机化（材质/光照/纹理随机化），大幅缩小视觉 Sim-to-Real Gap。
  - **GPU Tensor API**：支持上万并行环境与 `rsl_rl` / `skrl` / `rl_games` 直接零拷贝训练。

#### 5.2 硬件门槛与 Tedcub 远程节点对接细则
- **硬件门槛（高）**：必须 **NVIDIA RTX 显卡**（官方最低 8GB 显存起步，流畅跑视觉 RL 建议 16GB–24GB+，推荐 Ubuntu 22.04/24.04 或 Windows 11 + 最新驱动）。**普通核显/低配本不要本地强装。**
- **推荐架构（与 Tedcub `remote-sim-node` 槽位配合）**：
  1. 在云端 GPU（AutoDL / RunPod / 实验室服务器）部署 Isaac Lab。
  2. 在远程机启动轻量 HTTP/MCP 桥接服务（接收场景参数、启动 headless 训练/评测、回传 `.mp4` 渲染视频与 `.lerobot.json` 轨迹）。
  3. 在 Tedcub「设置 → 插件与能力中心 → 具身仿真工作台 → `Remote GPU Sim Node`」填入 `https://<gpu-host>:8765/mcp` 一键挂载。

---

### 6. ManiSkill3（SAPIEN 高吞吐视觉操作 RL 基准）

#### 6.1 核心定位与技术特点
- **开发者**：UC San Diego（苏昊团队，基于 SAPIEN 引擎）。
- **核心优势**：
  - **极高视觉吞吐**：通过 GPU 并行渲染（Parallel Rendering），在单卡上渲染数千个 RGB-D / 点云 / 分割掩码环境，速度比传统串行渲染快 10–100 倍。
  - **任务覆盖面极广**：内置 50+ 标准化操作与移动操作任务（插孔、开门、抽屉、叠方块、工具使用、人形双臂操作、软体/可 Articulated 家具交互）。
  - **原生 PyTorch 零拷贝**：观测与动作直接留在 GPU Tensor，无 CPU-GPU 拷贝瓶颈。

#### 6.2 安装与避坑
- **安装命令**：
  ```bash
  uv pip install mani-skill torch
  ```
- **平台注意**：ManiSkill3 的 GPU 并行渲染对 **Linux + Vulkan/CUDA** 支持最完整；Windows 上仅适合轻量 CPU 单环境测试，重度训练建议 WSL2 或云端 Linux GPU。

---

### 7. ROS2 + Gazebo / e-URDF 安全防火墙（真机中间件与工程标准）

#### 7.1 核心定位与技术特点
- **ROS2（Humble / Jazzy）**：机器人行业事实标准通信中间件（DDS 话题/服务/动作、TF2 坐标树、Nav2 导航栈、MoveIt2 运动规划）。
- **Gazebo Harmonic / Ignition**：与 ROS2 深度绑定的仿真器，擅长轮式导航、SLAM（LiDAR + IMU + 里程计）与多机编队。
- **e-URDF 安全防火墙理念（`mjlab-mcp-server` 参考）**：
  - Agent 生成或修改 URDF/控制指令前，必须过静态与运行时安全门禁：
    1. 每个驱动关节（`revolute` / `prismatic`）必须声明 `<limit lower upper effort velocity/>` 且 `lower <= upper`。
    2. 每个非世界连杆必须具备正定 `<mass>` 与合理对角惯量 `<inertia>`。
    3. 必须为无环树结构（URDF 不允许运动学闭环）。
    4. 视觉几何应配简化 `<collision>`（Box/Cylinder/Capsule），避免直接拿几万面 `.stl` 跑实时碰撞。
  - Tedcub 已将上述 e-URDF 安全体检直接内置在 **前后端双端**（[robotics-parser.ts](file:///c:/Users/13727/Downloads/tedcub_fix-upgraded-v7/packages/web-chat/src/utils/robotics-parser.ts) 与 `POST /api/robotics/audit`）。

#### 7.2 Windows 避坑建议
- 原生 Windows 装 ROS2 编译依赖复杂，**强烈建议用 WSL2（Ubuntu 22.04/24.04）安装 ROS2 Jazzy/Humble**，或在 Tedcub 中直接通过 `ros2-mcp` 槽位填自定义桥接脚本路径。

---

### 8. PyBullet & Webots（经典轻量 CPU 基线参考）

| 框架 | 特点 | 适用定位 | 局限性 |
| --- | --- | --- | --- |
| **PyBullet** | `pip install pybullet` 极简纯 CPU 刚体仿真，URDF/SDF 支持成熟，历史论文代码极多 | 教学、经典 RL/运动规划复现、无 GPU 快速验证 | 渲染画质较旧、不支持大规模 GPU 并行、接触求解精度弱于 MuJoCo |
| **Webots** | 开源跨平台（Win/Mac/Linux 原生 GUI 极友好），内置大量现成机器人与传感器模型 | 轮式小车/无人机/教学竞赛开箱即用 | 与现代大规模 GPU RL / VLA 训练管线衔接较弱 |

---

## 六、全框架选型决策矩阵与 Tedcub 实战路径

### 1. 一张表决定用哪个框架

| 你的当前条件 / 任务目标 | 推荐主引擎 | Tedcub 对应层 |
| --- | --- | --- |
| **普通 Windows 电脑（无独显）**，快速看 URDF/MJCF、调关节、试 IK、回放 LeRobot 轨迹 | **Tedcub 内置纯 TS 核 + 离线 MuJoCo WASM** | **Tier C / Tier B（开箱即用）** |
| **普通 Windows 电脑（无独显）**，需要真实接触动力学脚本验证与 Agent 自动调参 | **本地 CPU Python `mujoco` + `mujoco-mcp`** | **Tier A（`mujoco-mcp` 槽位）** |
| **有桌面单张 NVIDIA GPU（8–24GB）**，训练机械臂抓取 / 四足步态 | **MuJoCo Playground (MJX) / LeRobot (ACT, SmolVLA)** | **Tier A（`mujoco-mcp` + `lerobot-mcp`）** |
| **涉及软体/布料/流体/颗粒物**等多物理场抓取与交互 | **Genesis (`genesis-world`)** | **Tier A（`genesis-mcp` 槽位）** |
| **高吞吐视觉操作 RL（RGB-D / 点云）** | **ManiSkill3** | **Tier A（`remote-sim-node`）** |
| **光追传感器 / OpenUSD 工厂数字孪生 / 大规模人形** | **NVIDIA Isaac Lab（云端 GPU）** | **Tier A（`remote-sim-node`）** |
| **对接真机硬件（SLAM / MoveIt2 / 话题控制）** | **ROS2 + e-URDF 安全防火墙** | **Tier A（`ros2-mcp` 槽位）** |

### 2. Tedcub 端到端标准工作流（可直接照做）

1. **零配置上手**：
   - 打开「设置 → 插件与能力中心 → 具身仿真工作台（Robotics Lab）」→ 点击「打开具身仿真工作台」。
   - 切换 4 套内置模板（SO-101 / Go2 / LiDAR Rover / 3D 资产转机器人），点击「仿真」观察动作、拖动关节滑块、测试 DLS-IK 求解、点击右上角盾牌图标查看 e-URDF 安全体检得分。
2. **把现有 3D 作品变成可动机器人**：
   - 在 Tedcub 右侧栏打开任意 `.glb` / `.obj` / `.stl` 3D 模型 → 点击右下角 **「🤖 装配为机器人」** → 设置机器人名称与缩放 → 一键生成含基座、偏航/俯仰关节、惯量与碰撞体的 `.urdf` 并实时试动。
3. **Agent + Harness 闭环研发**：
   - 新建房间选择内置模板 **「具身仿真与机器人控制小队」** → 描述目标任务（如“给 SO-101 增加双指平行夹爪并生成桌面抓取轨迹”）→ Agent 自动生成 `.urdf` / `.mjcf` 与 `.lerobot.json` → 自动过 `/api/robotics/audit` 安全门禁 → 右侧栏实时检视并迭代。
4. **按需升级算力**：
   - 本机装好 `uv pip install mujoco mujoco-mcp` 后，在 `RoboticsLabCard` 点一次「重新探测 → 一键挂载 MCP」，无需改任何前端代码即可解锁 Tier A 物理仿真。
