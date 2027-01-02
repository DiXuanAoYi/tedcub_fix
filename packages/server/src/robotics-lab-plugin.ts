/**
 * Tedcub Robotics & Embodied Simulation Lab Server Plugin:
 * - Manages 5 optional external simulation MCP slots (MuJoCo / Genesis / LeRobot / ROS2 / Remote GPU Node)
 * - Scaffolds the 4 built-in embodied templates into the workspace
 * - Assembles existing 3D assets (.glb/.obj/.stl) into articulated URDF files
 * - Runs deterministic server-side e-URDF / MJCF safety audits
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type RoboticsSlotId =
  | "mujoco-mcp"
  | "genesis-mcp"
  | "lerobot-mcp"
  | "ros2-mcp"
  | "remote-sim-node";

export type RoboticsTemplateId =
  | "so101-pick-place"
  | "go2-quadruped-locomotion"
  | "diff-drive-lidar-nav"
  | "mesh-to-robot-starter";

export interface RoboticsSlotUserConfig {
  customPath?: string;
  endpoint?: string;
  apiKey?: string;
}

export interface RoboticsLabConfig {
  slots: Partial<Record<RoboticsSlotId, RoboticsSlotUserConfig>>;
  workspaceOutputSubdir: string;
}

export interface RoboticsSlotStatus {
  id: RoboticsSlotId;
  pluginId: string;
  label: string;
  taglineZh: string;
  taglineEn: string;
  requiresGpu: boolean;
  repoUrl: string;
  installCmdWin: string;
  installCmdUnix: string;
  detected: boolean;
  detectionMode: "native" | "uvx" | "remote" | "missing";
  detectedDetail: string;
  customPath: string | null;
  endpoint: string | null;
  mcpMounted: boolean;
  mcpEnabled: boolean;
  mcpCommand?: string;
  mcpArgs?: string[];
  mcpEnv?: Record<string, string>;
}

export interface ServerRobotAuditIssue {
  severity: "error" | "warning" | "info";
  code: string;
  target: string;
  message: string;
}

export interface ServerRobotAuditResult {
  format: "urdf" | "mjcf" | "unknown";
  robotName: string;
  score: number;
  passed: boolean;
  linkCount: number;
  jointCount: number;
  issues: ServerRobotAuditIssue[];
}

const DEFAULT_CONFIG: RoboticsLabConfig = {
  slots: {},
  workspaceOutputSubdir: "robotics_lab",
};

interface SlotDefinition {
  id: RoboticsSlotId;
  pluginId: string;
  label: string;
  taglineZh: string;
  taglineEn: string;
  requiresGpu: boolean;
  repoUrl: string;
  installCmdWin: string;
  installCmdUnix: string;
  pythonImport?: string;
  uvxPackage?: string;
}

const SLOT_DEFINITIONS: SlotDefinition[] = [
  {
    id: "mujoco-mcp",
    pluginId: "tedcub-mujoco-mcp",
    label: "MuJoCo Python MCP",
    taglineZh: "轻量 CPU/GPU 刚体接触动力学仿真（Windows 友好，无需 Docker/ROS）",
    taglineEn: "Lightweight CPU/GPU rigid-body dynamics via MuJoCo Python MCP",
    requiresGpu: false,
    repoUrl: "https://github.com/google-deepmind/mujoco",
    installCmdWin: "uv pip install mujoco mujoco-mcp",
    installCmdUnix: "uv pip install mujoco mujoco-mcp",
    pythonImport: "mujoco",
    uvxPackage: "mujoco-mcp",
  },
  {
    id: "genesis-mcp",
    pluginId: "tedcub-genesis-mcp",
    label: "Genesis Multi-Physics MCP",
    taglineZh: "统一刚体 / 柔体 FEM / MPM / 流体多物理场（支持 CUDA/Vulkan/CPU）",
    taglineEn: "Unified rigid/FEM/MPM/fluid physics simulator (CUDA/Vulkan/CPU)",
    requiresGpu: true,
    repoUrl: "https://github.com/Genesis-Embodied-AI/Genesis",
    installCmdWin: "uv pip install genesis-world",
    installCmdUnix: "uv pip install genesis-world",
    pythonImport: "genesis",
    uvxPackage: "genesis-world",
  },
  {
    id: "lerobot-mcp",
    pluginId: "tedcub-lerobot-mcp",
    label: "Hugging Face LeRobot MCP",
    taglineZh: "SO-100/SO-101 机械臂、SmolVLA / ACT / π0 策略评测与数据集回放",
    taglineEn: "SO-101 arm, SmolVLA / ACT / Pi0 evaluation & LeRobot datasets",
    requiresGpu: false,
    repoUrl: "https://github.com/huggingface/lerobot",
    installCmdWin: "uv pip install lerobot",
    installCmdUnix: "uv pip install lerobot",
    pythonImport: "lerobot",
    uvxPackage: "lerobot",
  },
  {
    id: "ros2-mcp",
    pluginId: "tedcub-ros2-mcp",
    label: "ROS2 / e-URDF Safety MCP",
    taglineZh: "ROS2 话题桥接、URDF 安全限位防火墙与运动学校验",
    taglineEn: "ROS2 topic bridge & e-URDF safety firewall validation",
    requiresGpu: false,
    repoUrl: "https://github.com/ros2/ros2",
    installCmdWin: "choco install ros-jazzy-desktop  # 或使用 WSL2 Ubuntu",
    installCmdUnix: "sudo apt install ros-jazzy-desktop",
  },
  {
    id: "remote-sim-node",
    pluginId: "tedcub-remote-sim-mcp",
    label: "Remote GPU Sim Node (Isaac Lab / ManiSkill3 / MJX)",
    taglineZh: "连接云端/局域网 GPU 服务器运行 Isaac Lab、ManiSkill3 或 MuJoCo Playground",
    taglineEn: "Connect remote GPU host for Isaac Lab, ManiSkill3, or MuJoCo Playground",
    requiresGpu: true,
    repoUrl: "https://github.com/isaac-sim/IsaacLab",
    installCmdWin: "在远程 GPU 机启动 HTTP/MCP 桥接，并填入下方 Endpoint URL",
    installCmdUnix: "Start remote GPU sim bridge and configure Endpoint URL below",
  },
];

async function commandExists(cmd: string, args: string[] = ["--version"]): Promise<boolean> {
  try {
    await execFileAsync(cmd, args, { timeout: 2500, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

async function pythonHasModule(pythonCmd: string, moduleName: string): Promise<boolean> {
  try {
    await execFileAsync(pythonCmd, ["-c", `import ${moduleName}`], {
      timeout: 3500,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

export class RoboticsLabPluginManager {
  private readonly configPath: string;
  private readonly workspaceRoot: string;

  constructor(opts: { dataDir: string; workspaceRoot: string }) {
    this.configPath = path.join(opts.dataDir, "robotics-lab-config.json");
    this.workspaceRoot = opts.workspaceRoot;
  }

  readConfig(): RoboticsLabConfig {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = JSON.parse(fs.readFileSync(this.configPath, "utf8")) as Partial<RoboticsLabConfig>;
        return {
          slots: raw.slots && typeof raw.slots === "object" ? raw.slots : {},
          workspaceOutputSubdir: raw.workspaceOutputSubdir || DEFAULT_CONFIG.workspaceOutputSubdir,
        };
      }
    } catch {
      // ignore corrupted config and fall back to default
    }
    return { ...DEFAULT_CONFIG, slots: {} };
  }

  updateConfig(patch: Partial<RoboticsLabConfig>): RoboticsLabConfig {
    const cur = this.readConfig();
    const next: RoboticsLabConfig = {
      workspaceOutputSubdir: patch.workspaceOutputSubdir || cur.workspaceOutputSubdir,
      slots: {
        ...cur.slots,
        ...(patch.slots || {}),
      },
    };
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(next, null, 2), "utf8");
    return next;
  }

  async detectSlot(
    id: RoboticsSlotId,
    opts?: { mountedState?: { mounted: boolean; enabled: boolean } },
  ): Promise<RoboticsSlotStatus> {
    const def = SLOT_DEFINITIONS.find((s) => s.id === id) || SLOT_DEFINITIONS[0];
    const cfg = this.readConfig();
    const userCfg = cfg.slots[id] || {};
    const mounted = Boolean(opts?.mountedState?.mounted);
    const enabled = Boolean(opts?.mountedState?.enabled);

    if (id === "remote-sim-node") {
      const endpoint = userCfg.endpoint?.trim() || null;
      const valid = Boolean(endpoint && /^https?:\/\//i.test(endpoint));
      return {
        ...def,
        detected: valid,
        detectionMode: valid ? "remote" : "missing",
        detectedDetail: valid ? `Endpoint configured: ${endpoint}` : "未配置远程 GPU 节点 URL",
        customPath: userCfg.customPath || null,
        endpoint,
        mcpMounted: mounted,
        mcpEnabled: enabled,
        mcpCommand: valid ? "npx" : undefined,
        mcpArgs: valid ? ["-y", "mcp-remote", endpoint!] : undefined,
        mcpEnv: userCfg.apiKey ? { TEDCUB_REMOTE_SIM_TOKEN: userCfg.apiKey } : undefined,
      };
    }

    if (userCfg.customPath && fs.existsSync(userCfg.customPath)) {
      const isPy = userCfg.customPath.toLowerCase().endsWith(".py");
      return {
        ...def,
        detected: true,
        detectionMode: "native",
        detectedDetail: `Custom path: ${userCfg.customPath}`,
        customPath: userCfg.customPath,
        endpoint: null,
        mcpMounted: mounted,
        mcpEnabled: enabled,
        mcpCommand: isPy ? "python" : userCfg.customPath,
        mcpArgs: isPy ? [userCfg.customPath] : [],
      };
    }

    if (id === "ros2-mcp") {
      const hasRos2 = await commandExists("ros2", ["--help"]);
      return {
        ...def,
        detected: hasRos2,
        detectionMode: hasRos2 ? "native" : "missing",
        detectedDetail: hasRos2 ? "检测到本机 ros2 CLI" : "未检测到 ros2 CLI（可填自定义桥接脚本路径）",
        customPath: userCfg.customPath || null,
        endpoint: null,
        mcpMounted: mounted,
        mcpEnabled: enabled,
        mcpCommand: hasRos2 ? "ros2" : undefined,
        mcpArgs: hasRos2 ? ["run", "ros_mcp_server", "server"] : undefined,
      };
    }

    // Python-based simulators (mujoco / genesis / lerobot)
    const pyCmd = (await commandExists("python", ["--version"]))
      ? "python"
      : (await commandExists("python3", ["--version"]))
        ? "python3"
        : null;
    const hasUvx = await commandExists("uvx", ["--version"]);

    if (pyCmd && def.pythonImport && (await pythonHasModule(pyCmd, def.pythonImport))) {
      return {
        ...def,
        detected: true,
        detectionMode: "native",
        detectedDetail: `Python (${pyCmd}) 已安装 ${def.pythonImport}`,
        customPath: userCfg.customPath || null,
        endpoint: null,
        mcpMounted: mounted,
        mcpEnabled: enabled,
        mcpCommand: hasUvx && def.uvxPackage ? "uvx" : pyCmd,
        mcpArgs: hasUvx && def.uvxPackage ? [def.uvxPackage] : ["-m", def.pythonImport],
      };
    }

    if (hasUvx && def.uvxPackage) {
      return {
        ...def,
        detected: true,
        detectionMode: "uvx",
        detectedDetail: `检测到 uvx，可按需拉起 ${def.uvxPackage}`,
        customPath: userCfg.customPath || null,
        endpoint: null,
        mcpMounted: mounted,
        mcpEnabled: enabled,
        mcpCommand: "uvx",
        mcpArgs: [def.uvxPackage],
      };
    }

    return {
      ...def,
      detected: false,
      detectionMode: "missing",
      detectedDetail: pyCmd
        ? `已找到 ${pyCmd}，但未安装 ${def.pythonImport || def.id}`
        : "未检测到 Python / uvx（浏览器内置 TS/WASM 仿真仍可正常使用）",
      customPath: userCfg.customPath || null,
      endpoint: null,
      mcpMounted: mounted,
      mcpEnabled: enabled,
    };
  }

  async getAllSlotsStatus(
    getMountedState?: (pluginId: string) => { mounted: boolean; enabled: boolean },
  ): Promise<RoboticsSlotStatus[]> {
    return Promise.all(
      SLOT_DEFINITIONS.map((def) =>
        this.detectSlot(def.id, {
          mountedState: getMountedState ? getMountedState(def.pluginId) : undefined,
        }),
      ),
    );
  }

  buildSlotMcpManifest(status: RoboticsSlotStatus): Record<string, unknown> {
    if (!status.detected || !status.mcpCommand) {
      throw new Error(
        `尚未检测到可用的 ${status.label} 运行环境：${status.detectedDetail}`,
      );
    }
    return {
      manifestVersion: 1,
      id: status.pluginId,
      name: status.label,
      version: "1.0.0",
      description: status.taglineZh,
      author: "Tedcub Robotics Lab",
      homepage: status.repoUrl,
      permissions: ["mcp:stdio"],
      capabilities: {
        mcpServers: [
          {
            id: status.id,
            label: status.label,
            description: status.taglineZh,
            transport: "stdio",
            command: status.mcpCommand,
            args: status.mcpArgs || [],
            ...(status.mcpEnv ? { env: status.mcpEnv } : {}),
          },
        ],
      },
    };
  }

  scaffoldTemplateToWorkspace(
    templateId: RoboticsTemplateId,
    customDir?: string,
  ): { targetDir: string; files: string[] } {
    const cfg = this.readConfig();
    const baseDir = customDir
      ? path.resolve(customDir)
      : path.join(this.workspaceRoot, cfg.workspaceOutputSubdir, templateId);
    fs.mkdirSync(baseDir, { recursive: true });

    const files: string[] = [];
    const write = (rel: string, content: string) => {
      const full = path.join(baseDir, rel);
      fs.writeFileSync(full, content, "utf8");
      files.push(full);
    };

    if (templateId === "go2-quadruped-locomotion") {
      write(
        "unitree_go2_trot.mjcf",
        `<mujoco model="unitree_go2_quadruped">
  <compiler angle="radian"/>
  <option timestep="0.002" gravity="0 0 -9.81"/>
  <worldbody>
    <geom name="floor" type="plane" size="4 4 0.05" rgba="0.15 0.18 0.24 1"/>
    <body name="trunk" pos="0 0 0.34">
      <inertial pos="0 0 0" mass="6.2" diaginertia="0.04 0.09 0.10"/>
      <geom name="trunk_body" type="box" size="0.19 0.095 0.055" rgba="0.22 0.26 0.34 1"/>
      <body name="fl_thigh" pos="0.15 0.11 -0.02">
        <joint name="fl_hip" type="hinge" axis="0 1 0" range="-1.2 1.2"/>
        <geom name="fl_thigh_g" type="capsule" fromto="0 0 0 0 0 -0.17" size="0.024" mass="0.65" rgba="0.32 0.74 0.96 1"/>
      </body>
      <body name="fr_thigh" pos="0.15 -0.11 -0.02">
        <joint name="fr_hip" type="hinge" axis="0 1 0" range="-1.2 1.2"/>
        <geom name="fr_thigh_g" type="capsule" fromto="0 0 0 0 0 -0.17" size="0.024" mass="0.65" rgba="0.32 0.74 0.96 1"/>
      </body>
    </body>
  </worldbody>
</mujoco>\n`,
      );
    } else if (templateId === "diff-drive-lidar-nav") {
      write(
        "tedcub_lidar_rover.urdf",
        `<?xml version="1.0"?>
<robot name="tedcub_rover_lidar">
  <link name="base_link">
    <inertial><origin xyz="0 0 0.08"/><mass value="4.2"/><inertia ixx="0.04" ixy="0" ixz="0" iyy="0.05" iyz="0" izz="0.06"/></inertial>
    <visual><origin xyz="0 0 0.08"/><geometry><box size="0.34 0.24 0.10"/></geometry><material name="slate"><color rgba="0.20 0.25 0.34 1"/></material></visual>
    <collision><origin xyz="0 0 0.08"/><geometry><box size="0.34 0.24 0.10"/></geometry></collision>
  </link>
  <link name="lidar_turret_link">
    <inertial><origin xyz="0 0 0.03"/><mass value="0.25"/><inertia ixx="0.001" ixy="0" ixz="0" iyy="0.001" iyz="0" izz="0.001"/></inertial>
    <visual><origin xyz="0 0 0.03"/><geometry><cylinder radius="0.045" length="0.06"/></geometry><material name="cyan"><color rgba="0.18 0.86 0.92 1"/></material></visual>
    <collision><origin xyz="0 0 0.03"/><geometry><cylinder radius="0.045" length="0.06"/></geometry></collision>
  </link>
  <joint name="lidar_yaw" type="revolute">
    <parent link="base_link"/><child link="lidar_turret_link"/>
    <origin xyz="0.06 0 0.13"/><axis xyz="0 0 1"/>
    <limit lower="-3.1416" upper="3.1416" effort="4" velocity="6.0"/>
  </joint>
  <sensor name="lidar_2d" type="lidar2d" link="lidar_turret_link" rays="32" min_angle="-2.356" max_angle="2.356" max_range="2.4"><origin xyz="0 0 0.04"/></sensor>
  <obstacle name="pillar_front" type="box" xyz="0.85 0.25 0.18" size="0.22 0.22 0.36" rgba="0.95 0.48 0.24 0.9"/>
</robot>\n`,
      );
    } else if (templateId === "mesh-to-robot-starter") {
      write(
        "custom_mesh_robot.urdf",
        this.buildMeshUrdfXml({ robotName: "tedcub_3d_asset_robot", meshUri: "./model.glb" }),
      );
    } else {
      write(
        "so101_pick_place.urdf",
        `<?xml version="1.0"?>
<robot name="so101_follower_arm">
  <link name="base_link">
    <inertial><origin xyz="0 0 0.03"/><mass value="1.4"/><inertia ixx="0.01" ixy="0" ixz="0" iyy="0.01" iyz="0" izz="0.015"/></inertial>
    <visual><origin xyz="0 0 0.03"/><geometry><cylinder radius="0.085" length="0.06"/></geometry><material name="dark"><color rgba="0.16 0.19 0.25 1"/></material></visual>
    <collision><origin xyz="0 0 0.03"/><geometry><cylinder radius="0.085" length="0.06"/></geometry></collision>
  </link>
  <link name="shoulder_link">
    <inertial><origin xyz="0 0 0.10"/><mass value="0.45"/><inertia ixx="0.003" ixy="0" ixz="0" iyy="0.003" iyz="0" izz="0.001"/></inertial>
    <visual><origin xyz="0 0 0.10"/><geometry><box size="0.05 0.05 0.20"/></geometry><material name="orange"><color rgba="0.95 0.56 0.18 1"/></material></visual>
    <collision><origin xyz="0 0 0.10"/><geometry><box size="0.05 0.05 0.20"/></geometry></collision>
  </link>
  <joint name="shoulder_lift" type="revolute">
    <parent link="base_link"/><child link="shoulder_link"/>
    <origin xyz="0 0 0.06"/><axis xyz="0 1 0"/>
    <limit lower="-1.65" upper="1.65" effort="12" velocity="3.0"/>
  </joint>
</robot>\n`,
      );
    }

    write(
      "sample_episode.lerobot.json",
      JSON.stringify(
        {
          version: "lerobot/v2.1",
          datasetId: `tedcub/${templateId}`,
          episodeIndex: 0,
          robotTemplateId: templateId,
          robotName: templateId,
          fps: 20,
          taskDescription: `Scaffolded Tedcub Robotics Lab episode (${templateId})`,
          jointNames: ["shoulder_lift"],
          frames: [
            { timestamp: 0, state: { shoulder_lift: 0 }, reward: 0.2 },
            { timestamp: 0.5, state: { shoulder_lift: 0.6 }, reward: 0.7 },
            { timestamp: 1.0, state: { shoulder_lift: 0.2 }, reward: 1.0 },
          ],
        },
        null,
        2,
      ),
    );

    return { targetDir: baseDir, files };
  }

  buildMeshUrdfXml(params: { robotName: string; meshUri: string; scale?: number; massKg?: number }): string {
    const safeName = params.robotName.replace(/[^a-zA-Z0-9_-]/g, "_") || "custom_mesh_robot";
    const scale = Number.isFinite(params.scale) && (params.scale || 0) > 0 ? Number(params.scale) : 0.25;
    const mass = Number.isFinite(params.massKg) && (params.massKg || 0) > 0 ? Number(params.massKg) : 1.2;
    return `<?xml version="1.0"?>
<robot name="${safeName}">
  <link name="base_link">
    <inertial><origin xyz="0 0 0.04"/><mass value="2.5"/><inertia ixx="0.02" ixy="0" ixz="0" iyy="0.02" iyz="0" izz="0.03"/></inertial>
    <visual><origin xyz="0 0 0.04"/><geometry><cylinder radius="0.14" length="0.08"/></geometry><material name="dark"><color rgba="0.18 0.22 0.28 1"/></material></visual>
    <collision><origin xyz="0 0 0.04"/><geometry><cylinder radius="0.14" length="0.08"/></geometry></collision>
  </link>
  <link name="mesh_payload_link">
    <inertial><origin xyz="0 0 0.12"/><mass value="${mass}"/><inertia ixx="0.01" ixy="0" ixz="0" iyy="0.01" iyz="0" izz="0.01"/></inertial>
    <visual><origin xyz="0 0 0.12"/><geometry><mesh filename="${params.meshUri}" scale="${scale} ${scale} ${scale}"/></geometry><material name="gold"><color rgba="0.92 0.62 0.22 1"/></material></visual>
    <collision><origin xyz="0 0 0.12"/><geometry><box size="${scale} ${scale} ${scale}"/></geometry></collision>
  </link>
  <joint name="payload_yaw" type="revolute">
    <parent link="base_link"/><child link="mesh_payload_link"/>
    <origin xyz="0 0 0.08"/><axis xyz="0 0 1"/>
    <limit lower="-3.1416" upper="3.1416" effort="20" velocity="2.5"/>
  </joint>
</robot>\n`;
  }

  assembleMeshToUrdfFile(params: {
    robotName: string;
    meshUri: string;
    scale?: number;
    massKg?: number;
    outputPath?: string;
  }): { urdfPath: string; urdfXml: string } {
    const urdfXml = this.buildMeshUrdfXml(params);
    const cfg = this.readConfig();
    const safeName = params.robotName.replace(/[^a-zA-Z0-9_-]/g, "_") || "custom_mesh_robot";
    const urdfPath = params.outputPath
      ? path.resolve(params.outputPath)
      : path.join(this.workspaceRoot, cfg.workspaceOutputSubdir, "assembled", `${safeName}.urdf`);
    fs.mkdirSync(path.dirname(urdfPath), { recursive: true });
    fs.writeFileSync(urdfPath, urdfXml, "utf8");
    return { urdfPath, urdfXml };
  }

  auditRobotXmlSource(xmlText: string): ServerRobotAuditResult {
    const trimmed = xmlText.trim();
    const isUrdf = /<robot[\s>]/i.test(trimmed);
    const isMjcf = /<mujoco[\s>]/i.test(trimmed);
    const format: "urdf" | "mjcf" | "unknown" = isUrdf ? "urdf" : isMjcf ? "mjcf" : "unknown";
    const issues: ServerRobotAuditIssue[] = [];

    if (format === "unknown") {
      return {
        format,
        robotName: "unknown",
        score: 0,
        passed: false,
        linkCount: 0,
        jointCount: 0,
        issues: [
          {
            severity: "error",
            code: "UNRECOGNIZED_FORMAT",
            target: "root",
            message: "未识别为 URDF (<robot>) 或 MJCF (<mujoco>) 格式。",
          },
        ],
      };
    }

    const nameMatch = trimmed.match(/<(?:robot|mujoco)[^>]*?(?:name|model)\s*=\s*["']([^"']+)["']/i);
    const robotName = nameMatch?.[1] || `${format}_robot`;
    const linkMatches = isUrdf ? trimmed.match(/<link\b/gi) || [] : trimmed.match(/<body\b/gi) || [];
    const jointMatches = trimmed.match(/<joint\b[^>]*>/gi) || [];

    if (linkMatches.length === 0) {
      issues.push({
        severity: "error",
        code: "NO_LINKS",
        target: robotName,
        message: "机器人模型不包含任何连杆 (<link> / <body>)。",
      });
    }

    if (isUrdf) {
      const inertialCount = (trimmed.match(/<inertial\b/gi) || []).length;
      if (inertialCount < linkMatches.length) {
        issues.push({
          severity: "warning",
          code: "MISSING_INERTIAL",
          target: robotName,
          message: `${linkMatches.length - inertialCount} 个连杆缺少 <inertial> 质量/惯量定义。`,
        });
      }
      const collisionCount = (trimmed.match(/<collision\b/gi) || []).length;
      if (collisionCount === 0) {
        issues.push({
          severity: "info",
          code: "MISSING_COLLISION",
          target: robotName,
          message: "未检测到 <collision> 碰撞体，建议补充简化碰撞几何。",
        });
      }
      const limitCount = (trimmed.match(/<limit\b/gi) || []).length;
      const revoluteOrPrismatic = jointMatches.filter((j) =>
        /type\s*=\s*["'](?:revolute|prismatic)["']/i.test(j),
      ).length;
      if (limitCount < revoluteOrPrismatic) {
        issues.push({
          severity: "warning",
          code: "MISSING_JOINT_LIMIT",
          target: robotName,
          message: "存在 revolute/prismatic 关节未声明 <limit> 安全限位。",
        });
      }
    }

    const errors = issues.filter((i) => i.severity === "error").length;
    const warns = issues.filter((i) => i.severity === "warning").length;
    const infos = issues.filter((i) => i.severity === "info").length;
    const score = Math.max(0, Math.min(100, 100 - errors * 25 - warns * 10 - infos * 3));

    return {
      format,
      robotName,
      score,
      passed: errors === 0,
      linkCount: linkMatches.length,
      jointCount: jointMatches.length,
      issues,
    };
  }
}
