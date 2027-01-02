/**
 * Auto-Cascade 3-Tier Physics Runtime for Tedcub Robotics Lab:
 * - Tier A: Local / Remote Python MCP bridge (MuJoCo Python / Genesis / LeRobot / ROS2)
 * - Tier B: Lazy-loaded Local Offline MuJoCo WASM (zero startup cost, offline-capable)
 * - Tier C: Built-in Pure-TS Kinematics & PD-Controlled Dynamics Fallback (always available)
 */
import { computeForwardKinematics } from "./robotics-kinematics";
import type { PhysicsEngineTier, RobotKinematicsState, RobotModelSpec } from "./robotics-types";

export interface ActivePhysicsEngineInfo {
  requestedTier: PhysicsEngineTier;
  resolvedTier: Exclude<PhysicsEngineTier, "auto">;
  wasmAvailable: boolean;
  pythonMcpAvailable: boolean;
  pythonMcpLabel?: string;
  detailZh: string;
  detailEn: string;
}

interface MujocoWasmModuleLike {
  FS?: {
    mkdir?: (path: string) => void;
    writeFile?: (path: string, data: string | Uint8Array) => void;
  };
  MjModel?: {
    loadFromXML: (path: string) => { nq: number; nv: number; nu: number; delete?: () => void };
  };
  MjData?: new (model: unknown) => {
    qpos: Float64Array;
    qvel: Float64Array;
    ctrl: Float64Array;
    delete?: () => void;
  };
  mj_step?: (model: unknown, data: unknown) => void;
}

let cachedWasmProbe: { checked: boolean; available: boolean; mod: MujocoWasmModuleLike | null } = {
  checked: false,
  available: false,
  mod: null,
};

/**
 * Lazily probes for a locally bundled offline MuJoCo WASM asset (e.g. `/robotics/mujoco_wasm.js`).
 * Never blocks app startup and never requires internet access.
 */
export async function probeLocalMujocoWasm(): Promise<{ available: boolean; mod: MujocoWasmModuleLike | null }> {
  if (cachedWasmProbe.checked) {
    return { available: cachedWasmProbe.available, mod: cachedWasmProbe.mod };
  }
  cachedWasmProbe.checked = true;
  if (typeof window === "undefined") {
    return { available: false, mod: null };
  }
  try {
    const res = await fetch("/robotics/mujoco_wasm.js", { method: "HEAD" });
    if (!res.ok) {
      return { available: false, mod: null };
    }
    // Dynamic runtime import from local static asset (kept out of Vite main bundle)
    const dynamicImport = new Function("u", "return import(u)") as (u: string) => Promise<{
      default?: () => Promise<MujocoWasmModuleLike>;
    }>;
    const factoryMod = await dynamicImport("/robotics/mujoco_wasm.js");
    if (typeof factoryMod?.default === "function") {
      const instance = await factoryMod.default();
      cachedWasmProbe = { checked: true, available: true, mod: instance };
      return { available: true, mod: instance };
    }
  } catch {
    // Graceful fallback to Tier C
  }
  return { available: false, mod: null };
}

export async function probePythonRoboticsMcp(): Promise<{ available: boolean; label?: string }> {
  if (typeof window === "undefined") return { available: false };
  try {
    const res = await fetch("/api/robotics/status");
    if (!res.ok) return { available: false };
    const data = (await res.json()) as {
      slots?: Array<{ id: string; label: string; detected: boolean; mcpMounted: boolean }>;
    };
    const active = data.slots?.find((s) => s.mcpMounted && s.detected) || data.slots?.find((s) => s.detected);
    if (active) {
      return { available: true, label: active.label };
    }
  } catch {
    // Server offline or not configured
  }
  return { available: false };
}

export async function resolvePhysicsEngineTier(
  requested: PhysicsEngineTier,
): Promise<ActivePhysicsEngineInfo> {
  const [wasm, py] = await Promise.all([probeLocalMujocoWasm(), probePythonRoboticsMcp()]);

  let resolved: Exclude<PhysicsEngineTier, "auto"> = "ts-kinematics";
  if (requested === "python-mcp") {
    resolved = py.available ? "python-mcp" : wasm.available ? "mujoco-wasm" : "ts-kinematics";
  } else if (requested === "mujoco-wasm") {
    resolved = wasm.available ? "mujoco-wasm" : "ts-kinematics";
  } else if (requested === "ts-kinematics") {
    resolved = "ts-kinematics";
  } else {
    // Auto cascade: prefer local WASM for real-time interactive 60fps physics, else TS kinematics;
    // Python MCP is highlighted as available for heavy/multi-physics runs.
    if (wasm.available) {
      resolved = "mujoco-wasm";
    } else if (py.available) {
      resolved = "python-mcp";
    } else {
      resolved = "ts-kinematics";
    }
  }

  const detailZh =
    resolved === "mujoco-wasm"
      ? "本地离线 MuJoCo WASM 实时刚体动力学"
      : resolved === "python-mcp"
        ? `已连接本地/远程 Python 仿真槽位 (${py.label || "MuJoCo/Genesis"})`
        : "内置纯 TS 运动学与 PD 动力学核（零 GPU 秒开）";

  const detailEn =
    resolved === "mujoco-wasm"
      ? "Offline MuJoCo WASM rigid-body dynamics"
      : resolved === "python-mcp"
        ? `Connected Python MCP engine (${py.label || "MuJoCo/Genesis"})`
        : "Built-in Pure-TS Kinematics & PD Dynamics (zero-GPU)";

  return {
    requestedTier: requested,
    resolvedTier: resolved,
    wasmAvailable: wasm.available,
    pythonMcpAvailable: py.available,
    pythonMcpLabel: py.label,
    detailZh,
    detailEn,
  };
}

/**
 * Steps joint state smoothly toward target values using critically-damped PD control
 * (used in Tier C real-time simulation loop and as fallback when WASM/MCP is absent).
 */
export function stepPdJointDynamics(
  model: RobotModelSpec,
  currentJoints: Record<string, number>,
  targetJoints: Record<string, number>,
  velocities: Record<string, number>,
  dt = 1 / 60,
): {
  nextJoints: Record<string, number>;
  nextVelocities: Record<string, number>;
  kinematics: RobotKinematicsState;
} {
  const nextJoints: Record<string, number> = { ...currentJoints };
  const nextVelocities: Record<string, number> = { ...velocities };
  const kp = 36;
  const kd = 10.5;

  for (const joint of model.joints) {
    if (joint.type === "fixed") continue;
    const q = currentJoints[joint.name] ?? joint.defaultValue;
    const qTarget = targetJoints[joint.name] ?? q;
    const v = velocities[joint.name] ?? 0;
    const maxVel = joint.limit?.velocity ?? 4.0;
    const acc = kp * (qTarget - q) - kd * v;
    let vNext = Math.max(-maxVel, Math.min(maxVel, v + acc * dt));
    let qNext = q + vNext * dt;
    if (joint.limit) {
      if (qNext < joint.limit.lower) {
        qNext = joint.limit.lower;
        vNext = 0;
      } else if (qNext > joint.limit.upper) {
        qNext = joint.limit.upper;
        vNext = 0;
      }
    }
    nextJoints[joint.name] = qNext;
    nextVelocities[joint.name] = vNext;
  }

  return {
    nextJoints,
    nextVelocities,
    kinematics: computeForwardKinematics(model, nextJoints),
  };
}
