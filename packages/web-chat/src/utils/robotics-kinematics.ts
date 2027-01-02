/**
 * Tier C Built-in Pure-TS Kinematics & Lightweight Physics Kernel:
 * - Recursive Forward Kinematics (FK) in 3D (column-major 4x4 matrices)
 * - Damped Least Squares Numerical Inverse Kinematics (DLS-IK) with joint limit clamping
 * - Center of Mass (CoM) & foot/ground contact estimation
 * - 2D LiDAR raycasting against scene obstacles
 */
import type {
  LidarRayHit,
  RobotKinematicsState,
  RobotLinkWorldTransform,
  RobotModelSpec,
  RobotObstacleSpec,
  RobotPose,
  Vec3,
} from "./robotics-types";

export function mat4Identity(): Float32Array {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

export function mat4Multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

export function mat4FromPose(pose: RobotPose): Float32Array {
  const [x, y, z] = pose.xyz;
  const [roll, pitch, yaw] = pose.rpy;
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);

  // R = Rz(yaw) * Ry(pitch) * Rx(roll)
  const m = new Float32Array(16);
  m[0] = cy * cp;
  m[1] = sy * cp;
  m[2] = -sp;
  m[3] = 0;

  m[4] = cy * sp * sr - sy * cr;
  m[5] = sy * sp * sr + cy * cr;
  m[6] = cp * sr;
  m[7] = 0;

  m[8] = cy * sp * cr + sy * sr;
  m[9] = sy * sp * cr - cy * sr;
  m[10] = cp * cr;
  m[11] = 0;

  m[12] = x;
  m[13] = y;
  m[14] = z;
  m[15] = 1;
  return m;
}

export function mat4FromAxisAngle(axis: Vec3, angleRad: number): Float32Array {
  const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const ux = axis[0] / len;
  const uy = axis[1] / len;
  const uz = axis[2] / len;
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const t = 1 - c;

  const m = new Float32Array(16);
  m[0] = t * ux * ux + c;
  m[1] = t * ux * uy + s * uz;
  m[2] = t * ux * uz - s * uy;
  m[3] = 0;

  m[4] = t * ux * uy - s * uz;
  m[5] = t * uy * uy + c;
  m[6] = t * uy * uz + s * ux;
  m[7] = 0;

  m[8] = t * ux * uz + s * uy;
  m[9] = t * uy * uz - s * ux;
  m[10] = t * uz * uz + c;
  m[11] = 0;

  m[15] = 1;
  return m;
}

export function mat4TransformPoint(m: Float32Array, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

export function buildDefaultJointValues(model: RobotModelSpec): Record<string, number> {
  const values: Record<string, number> = {};
  for (const j of model.joints) {
    if (j.type !== "fixed") {
      values[j.name] = j.defaultValue;
    }
  }
  return values;
}

function rayIntersectAabb2D(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): number | null {
  let tmin = -Infinity;
  let tmax = Infinity;

  if (Math.abs(dx) > 1e-8) {
    const tx1 = (minX - ox) / dx;
    const tx2 = (maxX - ox) / dx;
    tmin = Math.max(tmin, Math.min(tx1, tx2));
    tmax = Math.min(tmax, Math.max(tx1, tx2));
  } else if (ox < minX || ox > maxX) {
    return null;
  }

  if (Math.abs(dy) > 1e-8) {
    const ty1 = (minY - oy) / dy;
    const ty2 = (maxY - oy) / dy;
    tmin = Math.max(tmin, Math.min(ty1, ty2));
    tmax = Math.min(tmax, Math.max(ty1, ty2));
  } else if (oy < minY || oy > maxY) {
    return null;
  }

  if (tmax < 0 || tmin > tmax) return null;
  return tmin >= 0 ? tmin : tmax;
}

export function computeLidarHits(
  origin: Vec3,
  yawRad: number,
  rayCount: number,
  minAngle: number,
  maxAngle: number,
  maxRange: number,
  obstacles: RobotObstacleSpec[],
): LidarRayHit[] {
  const hits: LidarRayHit[] = [];
  const count = Math.max(4, rayCount);
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const localAngle = minAngle + t * (maxAngle - minAngle);
    const worldAngle = yawRad + localAngle;
    const dx = Math.cos(worldAngle);
    const dy = Math.sin(worldAngle);

    let bestDist = maxRange;
    let hit = false;
    for (const obs of obstacles) {
      const halfX = obs.kind === "box" ? obs.size[0] * 0.5 : obs.size[0];
      const halfY = obs.kind === "box" ? obs.size[1] * 0.5 : obs.size[0];
      const d = rayIntersectAabb2D(
        origin[0],
        origin[1],
        dx,
        dy,
        obs.position[0] - halfX,
        obs.position[0] + halfX,
        obs.position[1] - halfY,
        obs.position[1] + halfY,
      );
      if (d !== null && d >= 0 && d < bestDist) {
        bestDist = d;
        hit = true;
      }
    }

    hits.push({
      angleRad: localAngle,
      origin,
      end: [origin[0] + dx * bestDist, origin[1] + dy * bestDist, origin[2]],
      distance: Number(bestDist.toFixed(3)),
      hit,
    });
  }
  return hits;
}

/**
 * Compute full Forward Kinematics, Center of Mass, End-Effector position, LiDAR hits, and ground contacts.
 */
export function computeForwardKinematics(
  model: RobotModelSpec,
  jointValues: Record<string, number>,
): RobotKinematicsState {
  const linkTransforms: Record<string, RobotLinkWorldTransform> = {};
  const childrenByParent = new Map<string, typeof model.joints>();

  for (const joint of model.joints) {
    const list = childrenByParent.get(joint.parent) || [];
    list.push(joint);
    childrenByParent.set(joint.parent, list);
  }

  const rootMat = mat4Identity();
  linkTransforms[model.rootLink] = {
    linkName: model.rootLink,
    matrix: rootMat,
    worldPosition: [0, 0, 0],
  };

  const queue: string[] = [model.rootLink];
  const visited = new Set<string>([model.rootLink]);

  while (queue.length > 0) {
    const parentName = queue.shift()!;
    const parentMat = linkTransforms[parentName].matrix;
    const outgoing = childrenByParent.get(parentName) || [];

    for (const joint of outgoing) {
      if (visited.has(joint.child)) continue;
      visited.add(joint.child);

      const originMat = mat4FromPose(joint.origin);
      let motionMat = mat4Identity();
      const rawVal = jointValues[joint.name] ?? joint.defaultValue;
      const clampedVal = joint.limit
        ? Math.max(joint.limit.lower, Math.min(joint.limit.upper, rawVal))
        : rawVal;

      if (joint.type === "revolute" || joint.type === "continuous") {
        motionMat = mat4FromAxisAngle(joint.axis, clampedVal);
      } else if (joint.type === "prismatic") {
        const len = Math.hypot(joint.axis[0], joint.axis[1], joint.axis[2]) || 1;
        motionMat[12] = (joint.axis[0] / len) * clampedVal;
        motionMat[13] = (joint.axis[1] / len) * clampedVal;
        motionMat[14] = (joint.axis[2] / len) * clampedVal;
      }

      const childMat = mat4Multiply(mat4Multiply(parentMat, originMat), motionMat);
      linkTransforms[joint.child] = {
        linkName: joint.child,
        matrix: childMat,
        worldPosition: [childMat[12], childMat[13], childMat[14]],
      };
      queue.push(joint.child);
    }
  }

  // Ensure any unvisited links still get an identity transform
  for (const link of model.links) {
    if (!linkTransforms[link.name]) {
      linkTransforms[link.name] = {
        linkName: link.name,
        matrix: mat4Identity(),
        worldPosition: [0, 0, 0],
      };
    }
  }

  // Center of Mass (weighted by inertial mass)
  let totalMass = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  const contactPoints: Array<{ linkName: string; position: Vec3; forceN: number }> = [];

  for (const link of model.links) {
    if (link.name === "world") continue;
    const tf = linkTransforms[link.name];
    const mass = link.inertial?.mass ?? 0.5;
    const localCom = link.inertial?.origin.xyz ?? [0, 0, 0];
    const worldCom = mat4TransformPoint(tf.matrix, localCom);
    cx += worldCom[0] * mass;
    cy += worldCom[1] * mass;
    cz += worldCom[2] * mass;
    totalMass += mass;

    // Ground contact estimation (links near z <= 0.04m)
    if (tf.worldPosition[2] <= 0.045) {
      contactPoints.push({
        linkName: link.name,
        position: [tf.worldPosition[0], tf.worldPosition[1], Math.max(0, tf.worldPosition[2])],
        forceN: Number((mass * 9.81 * 1.4).toFixed(2)),
      });
    }
  }

  const centerOfMass: Vec3 =
    totalMass > 0 ? [cx / totalMass, cy / totalMass, cz / totalMass] : [0, 0, 0];

  const eeName = model.endEffectorLink;
  const endEffectorPosition = eeName && linkTransforms[eeName] ? linkTransforms[eeName].worldPosition : null;

  // Compute 2D LiDAR sensor hits if present
  let lidarHits: LidarRayHit[] = [];
  const lidarSensor = model.sensors.find((s) => s.kind === "lidar2d" && s.lidarParams);
  if (lidarSensor && lidarSensor.lidarParams && linkTransforms[lidarSensor.linkName]) {
    const linkMat = linkTransforms[lidarSensor.linkName].matrix;
    const sensorOrigin = mat4TransformPoint(linkMat, lidarSensor.origin.xyz);
    const yaw = Math.atan2(linkMat[1], linkMat[0]) + lidarSensor.origin.rpy[2];
    lidarHits = computeLidarHits(
      sensorOrigin,
      yaw,
      lidarSensor.lidarParams.rayCount,
      lidarSensor.lidarParams.minAngle,
      lidarSensor.lidarParams.maxAngle,
      lidarSensor.lidarParams.maxRange,
      model.obstacles,
    );
  }

  return {
    jointValues: { ...jointValues },
    linkTransforms,
    centerOfMass,
    endEffectorPosition,
    lidarHits,
    contactPoints,
  };
}

/**
 * Damped Least Squares / Coordinate-Descent Numerical Inverse Kinematics (IK)
 * Moves the end-effector toward `targetWorld` while strictly clamping all joint limits.
 */
export function solveInverseKinematics(
  model: RobotModelSpec,
  initialJointValues: Record<string, number>,
  targetWorld: Vec3,
  options?: { iterations?: number; stepSize?: number; tolerance?: number },
): { jointValues: Record<string, number>; errorMeters: number; converged: boolean } {
  const eeLink = model.endEffectorLink;
  const values = { ...initialJointValues };
  if (!eeLink) {
    return { jointValues: values, errorMeters: 0, converged: true };
  }

  const actuated = model.joints.filter((j) => j.type === "revolute" || j.type === "continuous" || j.type === "prismatic");
  if (actuated.length === 0) {
    return { jointValues: values, errorMeters: 0, converged: true };
  }

  const iterations = options?.iterations ?? 40;
  const stepSize = options?.stepSize ?? 0.65;
  const tolerance = options?.tolerance ?? 0.008;
  const eps = 1e-3;
  const damping = 0.04;

  let lastError = Infinity;

  for (let iter = 0; iter < iterations; iter++) {
    let cur = computeForwardKinematics(model, values).endEffectorPosition;
    if (!cur) break;
    lastError = Math.hypot(targetWorld[0] - cur[0], targetWorld[1] - cur[1], targetWorld[2] - cur[2]);
    if (lastError <= tolerance) {
      return { jointValues: values, errorMeters: Number(lastError.toFixed(4)), converged: true };
    }

    // Coordinate-descent damped Gauss-Newton (re-evaluates cur per joint to break vertical singularities cleanly)
    for (const joint of actuated) {
      cur = computeForwardKinematics(model, values).endEffectorPosition;
      if (!cur) break;
      const ex = targetWorld[0] - cur[0];
      const ey = targetWorld[1] - cur[1];
      const ez = targetWorld[2] - cur[2];

      const orig = values[joint.name] ?? joint.defaultValue;
      values[joint.name] = orig + eps;
      const perturbed = computeForwardKinematics(model, values).endEffectorPosition;
      values[joint.name] = orig;
      if (!perturbed) continue;

      const jx = (perturbed[0] - cur[0]) / eps;
      const jy = (perturbed[1] - cur[1]) / eps;
      const jz = (perturbed[2] - cur[2]) / eps;
      const gradSq = jx * jx + jy * jy + jz * jz;
      if (gradSq < 1e-8 && iter === 0) {
        // Tiny nudge out of straight-up singularity
        const nudge = orig + 0.05;
        values[joint.name] = joint.limit
          ? Math.max(joint.limit.lower, Math.min(joint.limit.upper, nudge))
          : nudge;
        continue;
      }
      const normSq = gradSq + damping * damping;
      const delta = ((jx * ex + jy * ey + jz * ez) / normSq) * stepSize;

      let next = orig + delta;
      if (joint.limit) {
        next = Math.max(joint.limit.lower, Math.min(joint.limit.upper, next));
      }
      values[joint.name] = next;
    }
  }

  const finalPos = computeForwardKinematics(model, values).endEffectorPosition;
  if (finalPos) {
    lastError = Math.hypot(
      targetWorld[0] - finalPos[0],
      targetWorld[1] - finalPos[1],
      targetWorld[2] - finalPos[2],
    );
  }
  return {
    jointValues: values,
    errorMeters: Number(lastError.toFixed(4)),
    converged: lastError <= tolerance,
  };
}

/**
 * Generates a URDF wrapping an existing 3D mesh (.glb / .obj / .stl) from Tedcub's 3D pipeline
 * into a 2-DOF articulated turret/arm with proper inertial and collision primitives.
 */
export function buildMeshToRobotUrdf(params: {
  robotName: string;
  meshUri: string;
  scale?: number;
  massKg?: number;
}): string {
  const safeName = params.robotName.replace(/[^a-zA-Z0-9_-]/g, "_") || "custom_mesh_robot";
  const scale = Number.isFinite(params.scale) && (params.scale || 0) > 0 ? Number(params.scale) : 0.25;
  const mass = Number.isFinite(params.massKg) && (params.massKg || 0) > 0 ? Number(params.massKg) : 1.2;

  return `<?xml version="1.0"?>
<robot name="${safeName}">
  <material name="pedestal_dark">
    <color rgba="0.18 0.22 0.28 1.0"/>
  </material>
  <material name="mesh_accent">
    <color rgba="0.92 0.62 0.22 1.0"/>
  </material>

  <link name="base_link">
    <inertial>
      <origin xyz="0 0 0.04" rpy="0 0 0"/>
      <mass value="2.5"/>
      <inertia ixx="0.02" ixy="0" ixz="0" iyy="0.02" iyz="0" izz="0.03"/>
    </inertial>
    <visual>
      <origin xyz="0 0 0.04" rpy="0 0 0"/>
      <geometry><cylinder radius="0.14" length="0.08"/></geometry>
      <material name="pedestal_dark"/>
    </visual>
    <collision>
      <origin xyz="0 0 0.04" rpy="0 0 0"/>
      <geometry><cylinder radius="0.14" length="0.08"/></geometry>
    </collision>
  </link>

  <link name="turret_yaw_link">
    <inertial>
      <origin xyz="0 0 0.08" rpy="0 0 0"/>
      <mass value="0.8"/>
      <inertia ixx="0.005" ixy="0" ixz="0" iyy="0.005" iyz="0" izz="0.006"/>
    </inertial>
    <visual>
      <origin xyz="0 0 0.08" rpy="0 0 0"/>
      <geometry><box size="0.10 0.10 0.16"/></geometry>
      <material name="pedestal_dark"/>
    </visual>
    <collision>
      <origin xyz="0 0 0.08" rpy="0 0 0"/>
      <geometry><box size="0.10 0.10 0.16"/></geometry>
    </collision>
  </link>

  <joint name="base_yaw" type="revolute">
    <parent link="base_link"/>
    <child link="turret_yaw_link"/>
    <origin xyz="0 0 0.08" rpy="0 0 0"/>
    <axis xyz="0 0 1"/>
    <limit lower="-3.1416" upper="3.1416" effort="25" velocity="2.5"/>
  </joint>

  <link name="mesh_payload_link">
    <inertial>
      <origin xyz="0 0 0.12" rpy="0 0 0"/>
      <mass value="${mass}"/>
      <inertia ixx="0.01" ixy="0" ixz="0" iyy="0.01" iyz="0" izz="0.01"/>
    </inertial>
    <visual>
      <origin xyz="0 0 0.12" rpy="0 0 0"/>
      <geometry><mesh filename="${params.meshUri}" scale="${scale} ${scale} ${scale}"/></geometry>
      <material name="mesh_accent"/>
    </visual>
    <collision>
      <origin xyz="0 0 0.12" rpy="0 0 0"/>
      <geometry><box size="${scale} ${scale} ${scale}"/></geometry>
    </collision>
  </link>

  <joint name="payload_pitch" type="revolute">
    <parent link="turret_yaw_link"/>
    <child link="mesh_payload_link"/>
    <origin xyz="0 0 0.16" rpy="0 0 0"/>
    <axis xyz="0 1 0"/>
    <limit lower="-1.4" upper="1.4" effort="18" velocity="2.0"/>
  </joint>
</robot>
`;
}
