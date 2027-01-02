/**
 * 4 Built-in Embodied Simulation Templates:
 * 1. SO-101 6-DOF Manipulation Arm (Pick-and-Place, LeRobot compatible)
 * 2. Unitree Go2-style Quadruped Locomotion (MJCF, 12-DOF gait + CoM/contact)
 * 3. Diff-Drive Mobile Robot with 2D LiDAR & Obstacles
 * 4. 3D Asset-to-Robot Starter (GLB/OBJ/STL articulated assembly)
 */
import { buildMeshToRobotUrdf } from "./robotics-kinematics";
import type { LeRobotEpisodeData, RobotTemplateId, RobotTemplateMeta } from "./robotics-types";

const SO101_URDF = `<?xml version="1.0"?>
<robot name="so101_follower_arm">
  <material name="carbon_dark"><color rgba="0.16 0.19 0.25 1.0"/></material>
  <material name="so101_orange"><color rgba="0.95 0.56 0.18 1.0"/></material>
  <material name="servo_silver"><color rgba="0.72 0.77 0.84 1.0"/></material>

  <link name="base_link">
    <inertial><origin xyz="0 0 0.03"/><mass value="1.4"/><inertia ixx="0.01" ixy="0" ixz="0" iyy="0.01" iyz="0" izz="0.015"/></inertial>
    <visual><origin xyz="0 0 0.03"/><geometry><cylinder radius="0.085" length="0.06"/></geometry><material name="carbon_dark"/></visual>
    <collision><origin xyz="0 0 0.03"/><geometry><cylinder radius="0.085" length="0.06"/></geometry></collision>
  </link>

  <link name="shoulder_pan_link">
    <inertial><origin xyz="0 0 0.05"/><mass value="0.45"/><inertia ixx="0.002" ixy="0" ixz="0" iyy="0.002" iyz="0" izz="0.002"/></inertial>
    <visual><origin xyz="0 0 0.045"/><geometry><box size="0.07 0.07 0.09"/></geometry><material name="so101_orange"/></visual>
    <collision><origin xyz="0 0 0.045"/><geometry><box size="0.07 0.07 0.09"/></geometry></collision>
  </link>

  <joint name="shoulder_pan" type="revolute">
    <parent link="base_link"/><child link="shoulder_pan_link"/>
    <origin xyz="0 0 0.06" rpy="0 0 0"/><axis xyz="0 0 1"/>
    <limit lower="-2.4" upper="2.4" effort="12" velocity="3.0"/>
  </joint>

  <link name="upper_arm_link">
    <inertial><origin xyz="0 0 0.11"/><mass value="0.38"/><inertia ixx="0.003" ixy="0" ixz="0" iyy="0.003" iyz="0" izz="0.001"/></inertial>
    <visual><origin xyz="0 0 0.11"/><geometry><box size="0.045 0.045 0.22"/></geometry><material name="servo_silver"/></visual>
    <collision><origin xyz="0 0 0.11"/><geometry><box size="0.045 0.045 0.22"/></geometry></collision>
  </link>

  <joint name="shoulder_lift" type="revolute">
    <parent link="shoulder_pan_link"/><child link="upper_arm_link"/>
    <origin xyz="0 0 0.09" rpy="0 0 0"/><axis xyz="0 1 0"/>
    <limit lower="-1.65" upper="1.65" effort="12" velocity="3.0"/>
  </joint>

  <link name="forearm_link">
    <inertial><origin xyz="0 0 0.095"/><mass value="0.30"/><inertia ixx="0.002" ixy="0" ixz="0" iyy="0.002" iyz="0" izz="0.001"/></inertial>
    <visual><origin xyz="0 0 0.095"/><geometry><box size="0.038 0.038 0.19"/></geometry><material name="so101_orange"/></visual>
    <collision><origin xyz="0 0 0.095"/><geometry><box size="0.038 0.038 0.19"/></geometry></collision>
  </link>

  <joint name="elbow_flex" type="revolute">
    <parent link="upper_arm_link"/><child link="forearm_link"/>
    <origin xyz="0 0 0.22" rpy="0 0 0"/><axis xyz="0 1 0"/>
    <limit lower="-2.1" upper="2.1" effort="10" velocity="3.2"/>
  </joint>

  <link name="wrist_link">
    <inertial><origin xyz="0 0 0.04"/><mass value="0.18"/><inertia ixx="0.001" ixy="0" ixz="0" iyy="0.001" iyz="0" izz="0.001"/></inertial>
    <visual><origin xyz="0 0 0.04"/><geometry><cylinder radius="0.024" length="0.08"/></geometry><material name="servo_silver"/></visual>
    <collision><origin xyz="0 0 0.04"/><geometry><cylinder radius="0.024" length="0.08"/></geometry></collision>
  </link>

  <joint name="wrist_flex" type="revolute">
    <parent link="forearm_link"/><child link="wrist_link"/>
    <origin xyz="0 0 0.19" rpy="0 0 0"/><axis xyz="0 1 0"/>
    <limit lower="-1.9" upper="1.9" effort="8" velocity="3.5"/>
  </joint>

  <link name="gripper_link">
    <inertial><origin xyz="0 0 0.035"/><mass value="0.12"/><inertia ixx="0.0005" ixy="0" ixz="0" iyy="0.0005" iyz="0" izz="0.0005"/></inertial>
    <visual><origin xyz="0 0 0.035"/><geometry><box size="0.065 0.026 0.07"/></geometry><material name="carbon_dark"/></visual>
    <collision><origin xyz="0 0 0.035"/><geometry><box size="0.065 0.026 0.07"/></geometry></collision>
  </link>

  <joint name="wrist_roll" type="revolute">
    <parent link="wrist_link"/><child link="gripper_link"/>
    <origin xyz="0 0 0.08" rpy="0 0 0"/><axis xyz="0 0 1"/>
    <limit lower="-3.14" upper="3.14" effort="6" velocity="4.0"/>
  </joint>

  <sensor name="wrist_cam" type="camera" link="wrist_link" fov="62" far="0.85">
    <origin xyz="0.04 0 0.03" rpy="0 0 0"/>
  </sensor>

  <obstacle name="target_cube" type="box" xyz="0.28 0.06 0.03" size="0.06 0.06 0.06" rgba="0.96 0.32 0.28 1.0"/>
  <obstacle name="drop_tray" type="box" xyz="0.18 -0.22 0.015" size="0.14 0.14 0.03" rgba="0.22 0.78 0.56 0.85"/>
</robot>`;

const GO2_MJCF = `<mujoco model="unitree_go2_quadruped">
  <compiler angle="radian"/>
  <option timestep="0.002" gravity="0 0 -9.81"/>
  <worldbody>
    <geom name="floor" type="plane" size="4 4 0.05" rgba="0.15 0.18 0.24 1"/>
    <body name="trunk" pos="0 0 0.34">
      <inertial pos="0 0 0" mass="6.2" diaginertia="0.04 0.09 0.10"/>
      <geom name="trunk_body" type="box" size="0.19 0.095 0.055" rgba="0.22 0.26 0.34 1"/>
      <camera name="front_ego" pos="0.21 0 0.02" fovy="65"/>

      <body name="fl_thigh" pos="0.15 0.11 -0.02">
        <joint name="fl_hip" type="hinge" axis="0 1 0" range="-1.2 1.2"/>
        <geom name="fl_thigh_g" type="capsule" fromto="0 0 0 0 0 -0.17" size="0.024" mass="0.65" rgba="0.32 0.74 0.96 1"/>
        <body name="fl_calf" pos="0 0 -0.17">
          <joint name="fl_knee" type="hinge" axis="0 1 0" range="-2.1 -0.3"/>
          <geom name="fl_calf_g" type="capsule" fromto="0 0 0 0 0 -0.15" size="0.018" mass="0.35" rgba="0.82 0.87 0.94 1"/>
        </body>
      </body>

      <body name="fr_thigh" pos="0.15 -0.11 -0.02">
        <joint name="fr_hip" type="hinge" axis="0 1 0" range="-1.2 1.2"/>
        <geom name="fr_thigh_g" type="capsule" fromto="0 0 0 0 0 -0.17" size="0.024" mass="0.65" rgba="0.32 0.74 0.96 1"/>
        <body name="fr_calf" pos="0 0 -0.17">
          <joint name="fr_knee" type="hinge" axis="0 1 0" range="-2.1 -0.3"/>
          <geom name="fr_calf_g" type="capsule" fromto="0 0 0 0 0 -0.15" size="0.018" mass="0.35" rgba="0.82 0.87 0.94 1"/>
        </body>
      </body>

      <body name="rl_thigh" pos="-0.15 0.11 -0.02">
        <joint name="rl_hip" type="hinge" axis="0 1 0" range="-1.2 1.2"/>
        <geom name="rl_thigh_g" type="capsule" fromto="0 0 0 0 0 -0.17" size="0.024" mass="0.65" rgba="0.95 0.56 0.22 1"/>
        <body name="rl_calf" pos="0 0 -0.17">
          <joint name="rl_knee" type="hinge" axis="0 1 0" range="-2.1 -0.3"/>
          <geom name="rl_calf_g" type="capsule" fromto="0 0 0 0 0 -0.15" size="0.018" mass="0.35" rgba="0.82 0.87 0.94 1"/>
        </body>
      </body>

      <body name="rr_thigh" pos="-0.15 -0.11 -0.02">
        <joint name="rr_hip" type="hinge" axis="0 1 0" range="-1.2 1.2"/>
        <geom name="rr_thigh_g" type="capsule" fromto="0 0 0 0 0 -0.17" size="0.024" mass="0.65" rgba="0.95 0.56 0.22 1"/>
        <body name="rr_calf" pos="0 0 -0.17">
          <joint name="rr_knee" type="hinge" axis="0 1 0" range="-2.1 -0.3"/>
          <geom name="rr_calf_g" type="capsule" fromto="0 0 0 0 0 -0.15" size="0.018" mass="0.35" rgba="0.82 0.87 0.94 1"/>
        </body>
      </body>
    </body>
  </worldbody>
</mujoco>`;

const DIFF_DRIVE_URDF = `<?xml version="1.0"?>
<robot name="tedcub_rover_lidar">
  <material name="chassis_slate"><color rgba="0.20 0.25 0.34 1.0"/></material>
  <material name="wheel_rubber"><color rgba="0.10 0.11 0.14 1.0"/></material>
  <material name="lidar_cyan"><color rgba="0.18 0.86 0.92 1.0"/></material>

  <link name="base_link">
    <inertial><origin xyz="0 0 0.08"/><mass value="4.2"/><inertia ixx="0.04" ixy="0" ixz="0" iyy="0.05" iyz="0" izz="0.06"/></inertial>
    <visual><origin xyz="0 0 0.08"/><geometry><box size="0.34 0.24 0.10"/></geometry><material name="chassis_slate"/></visual>
    <collision><origin xyz="0 0 0.08"/><geometry><box size="0.34 0.24 0.10"/></geometry></collision>
  </link>

  <link name="left_wheel_link">
    <inertial><origin xyz="0 0 0"/><mass value="0.5"/><inertia ixx="0.002" ixy="0" ixz="0" iyy="0.002" iyz="0" izz="0.002"/></inertial>
    <visual><origin xyz="0 0 0" rpy="1.5708 0 0"/><geometry><cylinder radius="0.065" length="0.04"/></geometry><material name="wheel_rubber"/></visual>
    <collision><origin xyz="0 0 0" rpy="1.5708 0 0"/><geometry><cylinder radius="0.065" length="0.04"/></geometry></collision>
  </link>

  <joint name="left_wheel_joint" type="continuous">
    <parent link="base_link"/><child link="left_wheel_link"/>
    <origin xyz="0 0.14 0.065" rpy="0 0 0"/><axis xyz="0 1 0"/>
  </joint>

  <link name="right_wheel_link">
    <inertial><origin xyz="0 0 0"/><mass value="0.5"/><inertia ixx="0.002" ixy="0" ixz="0" iyy="0.002" iyz="0" izz="0.002"/></inertial>
    <visual><origin xyz="0 0 0" rpy="1.5708 0 0"/><geometry><cylinder radius="0.065" length="0.04"/></geometry><material name="wheel_rubber"/></visual>
    <collision><origin xyz="0 0 0" rpy="1.5708 0 0"/><geometry><cylinder radius="0.065" length="0.04"/></geometry></collision>
  </link>

  <joint name="right_wheel_joint" type="continuous">
    <parent link="base_link"/><child link="right_wheel_link"/>
    <origin xyz="0 -0.14 0.065" rpy="0 0 0"/><axis xyz="0 1 0"/>
  </joint>

  <link name="lidar_turret_link">
    <inertial><origin xyz="0 0 0.03"/><mass value="0.25"/><inertia ixx="0.001" ixy="0" ixz="0" iyy="0.001" iyz="0" izz="0.001"/></inertial>
    <visual><origin xyz="0 0 0.03"/><geometry><cylinder radius="0.045" length="0.06"/></geometry><material name="lidar_cyan"/></visual>
    <collision><origin xyz="0 0 0.03"/><geometry><cylinder radius="0.045" length="0.06"/></geometry></collision>
  </link>

  <joint name="lidar_yaw" type="revolute">
    <parent link="base_link"/><child link="lidar_turret_link"/>
    <origin xyz="0.06 0 0.13" rpy="0 0 0"/><axis xyz="0 0 1"/>
    <limit lower="-3.1416" upper="3.1416" effort="4" velocity="6.0"/>
  </joint>

  <sensor name="lidar_2d" type="lidar2d" link="lidar_turret_link" rays="32" min_angle="-2.356" max_angle="2.356" max_range="2.4">
    <origin xyz="0 0 0.04" rpy="0 0 0"/>
  </sensor>

  <obstacle name="pillar_front" type="box" xyz="0.85 0.25 0.18" size="0.22 0.22 0.36" rgba="0.95 0.48 0.24 0.9"/>
  <obstacle name="wall_right" type="box" xyz="0.55 -0.68 0.18" size="0.90 0.14 0.36" rgba="0.45 0.56 0.72 0.88"/>
  <obstacle name="crate_left" type="box" xyz="-0.45 0.72 0.14" size="0.28 0.28 0.28" rgba="0.34 0.76 0.58 0.88"/>
</robot>`;

function buildSo101SampleEpisode(): LeRobotEpisodeData {
  const frames = [];
  const total = 48;
  for (let i = 0; i < total; i++) {
    const p = i / (total - 1);
    const wave = Math.sin(p * Math.PI * 2);
    frames.push({
      timestamp: Number((i / 20).toFixed(3)),
      state: {
        shoulder_pan: Number((0.45 * Math.sin(p * Math.PI)).toFixed(3)),
        shoulder_lift: Number((0.55 * Math.sin(p * Math.PI * 1.2)).toFixed(3)),
        elbow_flex: Number((0.75 * Math.sin(p * Math.PI * 1.4)).toFixed(3)),
        wrist_flex: Number((-0.4 * wave).toFixed(3)),
        wrist_roll: Number((0.8 * wave).toFixed(3)),
      },
      reward: Number((p > 0.7 ? 1.0 : p * 0.6).toFixed(3)),
      contactForce: p > 0.35 && p < 0.75 ? 4.2 : 0.2,
    });
  }
  return {
    version: "lerobot/v2.1",
    datasetId: "tedcub/so101_pick_place_demo",
    episodeIndex: 0,
    robotTemplateId: "so101-pick-place",
    robotName: "SO-101 Follower Arm",
    fps: 20,
    taskDescription: "Pick target cube from tabletop and place onto green tray",
    jointNames: ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll"],
    frames,
    urdfXml: SO101_URDF,
  };
}

function buildGo2SampleEpisode(): LeRobotEpisodeData {
  const frames = [];
  const total = 48;
  for (let i = 0; i < total; i++) {
    const phi = (i / total) * Math.PI * 4;
    const s1 = Math.sin(phi);
    const s2 = Math.sin(phi + Math.PI);
    frames.push({
      timestamp: Number((i / 24).toFixed(3)),
      state: {
        fl_hip: Number((0.35 * s1).toFixed(3)),
        fl_knee: Number((-0.95 + 0.32 * Math.max(0, s1)).toFixed(3)),
        fr_hip: Number((0.35 * s2).toFixed(3)),
        fr_knee: Number((-0.95 + 0.32 * Math.max(0, s2)).toFixed(3)),
        rl_hip: Number((0.35 * s2).toFixed(3)),
        rl_knee: Number((-0.95 + 0.32 * Math.max(0, s2)).toFixed(3)),
        rr_hip: Number((0.35 * s1).toFixed(3)),
        rr_knee: Number((-0.95 + 0.32 * Math.max(0, s1)).toFixed(3)),
      },
      reward: Number((0.85 + 0.1 * Math.cos(phi)).toFixed(3)),
      contactForce: Number((28 + 8 * Math.abs(s1)).toFixed(2)),
    });
  }
  return {
    version: "lerobot/v2.1",
    datasetId: "tedcub/go2_trot_gait_demo",
    episodeIndex: 0,
    robotTemplateId: "go2-quadruped-locomotion",
    robotName: "Unitree Go2 Quadruped",
    fps: 24,
    taskDescription: "Diagonal trot locomotion gait with CoM stability tracking",
    jointNames: ["fl_hip", "fl_knee", "fr_hip", "fr_knee", "rl_hip", "rl_knee", "rr_hip", "rr_knee"],
    frames,
    mjcfXml: GO2_MJCF,
  };
}

function buildRoverSampleEpisode(): LeRobotEpisodeData {
  const frames = [];
  const total = 40;
  for (let i = 0; i < total; i++) {
    const p = i / (total - 1);
    frames.push({
      timestamp: Number((i / 20).toFixed(3)),
      state: {
        left_wheel_joint: Number((p * Math.PI * 4).toFixed(3)),
        right_wheel_joint: Number((p * Math.PI * 3.6).toFixed(3)),
        lidar_yaw: Number((Math.sin(p * Math.PI * 2) * 0.9).toFixed(3)),
      },
      reward: Number((0.5 + 0.5 * p).toFixed(3)),
      contactForce: 41.2,
    });
  }
  return {
    version: "lerobot/v2.1",
    datasetId: "tedcub/rover_lidar_nav_demo",
    episodeIndex: 0,
    robotTemplateId: "diff-drive-lidar-nav",
    robotName: "Tedcub LiDAR Rover",
    fps: 20,
    taskDescription: "2D LiDAR sweep and obstacle clearance navigation",
    jointNames: ["left_wheel_joint", "right_wheel_joint", "lidar_yaw"],
    frames,
    urdfXml: DIFF_DRIVE_URDF,
  };
}

const MESH_STARTER_URDF = buildMeshToRobotUrdf({
  robotName: "tedcub_3d_asset_robot",
  meshUri: "./model.glb",
  scale: 0.24,
  massKg: 1.2,
});

function buildMeshStarterEpisode(): LeRobotEpisodeData {
  const frames = [];
  for (let i = 0; i < 36; i++) {
    const p = i / 35;
    frames.push({
      timestamp: Number((i / 20).toFixed(3)),
      state: {
        base_yaw: Number((Math.sin(p * Math.PI * 2) * 1.4).toFixed(3)),
        payload_pitch: Number((Math.sin(p * Math.PI * 4) * 0.55).toFixed(3)),
      },
      reward: 1.0,
      contactForce: 24.5,
    });
  }
  return {
    version: "lerobot/v2.1",
    datasetId: "tedcub/mesh_to_robot_demo",
    episodeIndex: 0,
    robotTemplateId: "mesh-to-robot-starter",
    robotName: "3D Asset Articulated Robot",
    fps: 20,
    taskDescription: "Articulated pan-tilt inspection of imported 3D asset",
    jointNames: ["base_yaw", "payload_pitch"],
    frames,
    urdfXml: MESH_STARTER_URDF,
  };
}

export const BUILTIN_ROBOT_TEMPLATES: RobotTemplateMeta[] = [
  {
    id: "so101-pick-place",
    nameZh: "SO-101 机械臂抓取（LeRobot）",
    nameEn: "SO-101 Pick & Place Arm",
    category: "manipulation",
    taglineZh: "5+1 自由度桌面机械臂、正逆运动学 (IK) 与 LeRobot 轨迹回放",
    taglineEn: "5+1 DOF tabletop arm with DLS-IK & LeRobot episode replay",
    dof: 5,
    primaryFormat: "urdf",
    defaultFilename: "so101_pick_place.urdf",
    sourceXml: SO101_URDF,
    sampleEpisode: buildSo101SampleEpisode(),
  },
  {
    id: "go2-quadruped-locomotion",
    nameZh: "Go2 四足步态仿真（MJCF）",
    nameEn: "Go2 Quadruped Locomotion",
    category: "locomotion",
    taglineZh: "MuJoCo XML 四足骨架、对角小跑步态、重心投影与足端接触力",
    taglineEn: "MuJoCo MJCF quadruped trot gait with CoM & ground contacts",
    dof: 8,
    primaryFormat: "mjcf",
    defaultFilename: "unitree_go2_trot.mjcf",
    sourceXml: GO2_MJCF,
    sampleEpisode: buildGo2SampleEpisode(),
  },
  {
    id: "diff-drive-lidar-nav",
    nameZh: "差速底盘 + 2D LiDAR 导航",
    nameEn: "Diff-Drive LiDAR Rover",
    category: "navigation",
    taglineZh: "双轮差速小车、32 线实时 LiDAR 射线扇区与障碍物避障",
    taglineEn: "Differential drive rover with 32-ray 2D LiDAR & obstacle sensing",
    dof: 3,
    primaryFormat: "urdf",
    defaultFilename: "tedcub_lidar_rover.urdf",
    sourceXml: DIFF_DRIVE_URDF,
    sampleEpisode: buildRoverSampleEpisode(),
  },
  {
    id: "mesh-to-robot-starter",
    nameZh: "3D 模型资产转机器人（URDF）",
    nameEn: "3D Mesh to Robot Starter",
    category: "custom-mesh",
    taglineZh: "将 Tedcub 3D 展台生成的 GLB/OBJ/STL 模型直接装配为可动连杆与碰撞体",
    taglineEn: "Wrap any GLB/OBJ/STL asset into an articulated URDF robot",
    dof: 2,
    primaryFormat: "urdf",
    defaultFilename: "custom_mesh_robot.urdf",
    sourceXml: MESH_STARTER_URDF,
    sampleEpisode: buildMeshStarterEpisode(),
  },
];

export function getRobotTemplateById(id: string | undefined): RobotTemplateMeta | undefined {
  return BUILTIN_ROBOT_TEMPLATES.find((t) => t.id === id);
}
