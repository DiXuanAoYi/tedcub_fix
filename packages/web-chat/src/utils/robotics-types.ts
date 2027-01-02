/**
 * Unified Robotics & Embodied Simulation Intermediate Representation (IR) types.
 * Shared across URDF/MJCF parsers, pure-TS kinematics (Tier C), MuJoCo WASM (Tier B),
 * and external Python/GPU MCP bridges (Tier A).
 */

export type PhysicsEngineTier = "auto" | "ts-kinematics" | "mujoco-wasm" | "python-mcp";

export type RobotFormatKind = "urdf" | "mjcf" | "lerobot-episode";

export type RobotJointType = "revolute" | "continuous" | "prismatic" | "fixed" | "floating";

export type RobotGeomKind = "box" | "cylinder" | "sphere" | "capsule" | "plane" | "mesh";

export type Vec3 = [number, number, number];

export interface RobotPose {
  xyz: Vec3;
  rpy: Vec3; // roll, pitch, yaw in radians
}

export interface RobotGeomSpec {
  id: string;
  kind: RobotGeomKind;
  isCollision?: boolean;
  /** box: [sx, sy, sz], cylinder/capsule: [radius, length, 0], sphere: [radius, 0, 0], plane: [w, d, 0] */
  size: Vec3;
  origin: RobotPose;
  color: [number, number, number, number]; // RGBA 0..1
  meshUri?: string;
  name?: string;
}

export interface RobotInertialSpec {
  mass: number;
  origin: RobotPose;
  /** Diagonal inertia [ixx, iyy, izz] */
  inertia: Vec3;
}

export interface RobotLinkSpec {
  name: string;
  visuals: RobotGeomSpec[];
  collisions: RobotGeomSpec[];
  inertial?: RobotInertialSpec;
}

export interface RobotJointLimit {
  lower: number;
  upper: number;
  effort: number;
  velocity: number;
}

export interface RobotJointSpec {
  name: string;
  type: RobotJointType;
  parent: string;
  child: string;
  origin: RobotPose;
  axis: Vec3;
  limit?: RobotJointLimit;
  defaultValue: number;
}

export interface RobotSensorSpec {
  name: string;
  kind: "lidar2d" | "camera" | "imu" | "force";
  linkName: string;
  origin: RobotPose;
  /** For lidar2d: [rayCount, minAngleRad, maxAngleRad, maxRangeMeters] */
  lidarParams?: {
    rayCount: number;
    minAngle: number;
    maxAngle: number;
    maxRange: number;
  };
  /** For camera: [fovDeg, near, far, aspect] */
  cameraParams?: {
    fovDeg: number;
    near: number;
    far: number;
    aspect: number;
  };
}

export interface RobotObstacleSpec {
  id: string;
  name: string;
  kind: "box" | "cylinder" | "sphere";
  position: Vec3;
  size: Vec3;
  color: [number, number, number, number];
}

export interface RobotModelSpec {
  name: string;
  format: RobotFormatKind;
  rootLink: string;
  links: RobotLinkSpec[];
  joints: RobotJointSpec[];
  sensors: RobotSensorSpec[];
  obstacles: RobotObstacleSpec[];
  endEffectorLink?: string;
  rawSource?: string;
  warnings: string[];
}

export interface RobotSafetyIssue {
  id: string;
  severity: "error" | "warning" | "info";
  code:
    | "MISSING_JOINT_LIMIT"
    | "INVALID_JOINT_RANGE"
    | "MISSING_INERTIAL"
    | "NON_POSITIVE_MASS"
    | "ORPHAN_LINK"
    | "KINEMATIC_CYCLE"
    | "MISSING_COLLISION"
    | "JOINT_OUT_OF_BOUNDS";
  target: string;
  messageZh: string;
  messageEn: string;
  fixHintZh: string;
  fixHintEn: string;
}

export interface RobotSafetyAuditReport {
  robotName: string;
  format: RobotFormatKind;
  score: number; // 0..100
  passed: boolean;
  linkCount: number;
  actuatedJointCount: number;
  totalMassKg: number;
  issues: RobotSafetyIssue[];
}

export interface RobotLinkWorldTransform {
  linkName: string;
  /** Column-major 4x4 matrix */
  matrix: Float32Array;
  worldPosition: Vec3;
}

export interface LidarRayHit {
  angleRad: number;
  origin: Vec3;
  end: Vec3;
  distance: number;
  hit: boolean;
}

export interface RobotKinematicsState {
  jointValues: Record<string, number>;
  linkTransforms: Record<string, RobotLinkWorldTransform>;
  centerOfMass: Vec3;
  endEffectorPosition: Vec3 | null;
  lidarHits: LidarRayHit[];
  contactPoints: Array<{ linkName: string; position: Vec3; forceN: number }>;
}

export interface LeRobotEpisodeFrame {
  timestamp: number;
  /** Joint name -> value (rad or m) */
  state: Record<string, number>;
  action?: Record<string, number>;
  reward?: number;
  contactForce?: number;
}

export interface LeRobotEpisodeData {
  version: string;
  datasetId: string;
  episodeIndex: number;
  robotTemplateId?: string;
  robotName: string;
  fps: number;
  taskDescription: string;
  jointNames: string[];
  videoUrls?: Array<{ camera: string; url: string }>;
  frames: LeRobotEpisodeFrame[];
  urdfXml?: string;
  mjcfXml?: string;
}

export type RobotTemplateId =
  | "so101-pick-place"
  | "go2-quadruped-locomotion"
  | "diff-drive-lidar-nav"
  | "mesh-to-robot-starter";

export interface RobotTemplateMeta {
  id: RobotTemplateId;
  nameZh: string;
  nameEn: string;
  category: "manipulation" | "locomotion" | "navigation" | "custom-mesh";
  taglineZh: string;
  taglineEn: string;
  dof: number;
  primaryFormat: "urdf" | "mjcf";
  defaultFilename: string;
  sourceXml: string;
  sampleEpisode: LeRobotEpisodeData;
}
