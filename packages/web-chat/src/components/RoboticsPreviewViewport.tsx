import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Bot,
  CheckCircle2,
  Cpu,
  Crosshair,
  Eye,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  StepForward,
} from "lucide-react";
import {
  buildDefaultJointValues,
  computeForwardKinematics,
  mat4FromPose,
  mat4Multiply,
  mat4TransformPoint,
  solveInverseKinematics,
} from "../utils/robotics-kinematics";
import { auditRobotSafety, parseRobotSourceAuto } from "../utils/robotics-parser";
import { getRobotTemplateById } from "../utils/robotics-templates";
import type {
  LeRobotEpisodeData,
  PhysicsEngineTier,
  RobotGeomSpec,
  RobotModelSpec,
  Vec3,
} from "../utils/robotics-types";
import {
  resolvePhysicsEngineTier,
  stepPdJointDynamics,
  type ActivePhysicsEngineInfo,
} from "../utils/robotics-wasm-runtime";

export interface RoboticsPreviewViewportProps {
  /** Raw URL to fetch (.urdf / .mjcf / .xml / .lerobot.json) */
  src?: string;
  /** Optional direct XML/JSON text (used by RoboticsLabModal) */
  sourceText?: string;
  /** Optional sample episode for timeline replay */
  initialEpisode?: LeRobotEpisodeData | null;
  name: string;
  isEn?: boolean;
  compact?: boolean;
  onExpandLab?: (payload: { sourceText: string; name: string; episode?: LeRobotEpisodeData | null }) => void;
  onFailed?: (reason: string) => void;
}

interface ProjectedPoly {
  points: Array<[number, number]>;
  depth: number;
  fill: string;
  stroke: string;
  lineWidth?: number;
}

function projectPoint(
  p: Vec3,
  yaw: number,
  pitch: number,
  dist: number,
  target: Vec3,
  width: number,
  height: number,
): { x: number; y: number; depth: number; visible: boolean } {
  // Z-up robotics coordinate system -> camera orbit
  const dx = p[0] - target[0];
  const dy = p[1] - target[1];
  const dz = p[2] - target[2];

  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  // Rotate around Z by -yaw
  const rx = cy * dx + sy * dy;
  const ry = -sy * dx + cy * dy;
  const rz = dz;

  // Tilt by pitch (camera looks from +X toward origin)
  const camX = ry;
  const camY = cp * rz - sp * rx;
  const camZ = dist - (cp * rx + sp * rz);

  const fovScale = Math.min(width, height) * 0.92;
  if (camZ <= 0.05) {
    return { x: width * 0.5, y: height * 0.5, depth: camZ, visible: false };
  }
  return {
    x: width * 0.5 + (camX / camZ) * fovScale,
    y: height * 0.5 - (camY / camZ) * fovScale,
    depth: camZ,
    visible: true,
  };
}

function buildBoxLocalCorners(sx: number, sy: number, sz: number): Vec3[] {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  return [
    [-hx, -hy, -hz],
    [hx, -hy, -hz],
    [hx, hy, -hz],
    [-hx, hy, -hz],
    [-hx, -hy, hz],
    [hx, -hy, hz],
    [hx, hy, hz],
    [-hx, hy, hz],
  ];
}

const BOX_FACES: Array<[number, number, number, number]> = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [2, 3, 7, 6],
  [1, 2, 6, 5],
  [3, 0, 4, 7],
];

function geomToApproxBoxSize(geom: RobotGeomSpec): Vec3 {
  if (geom.kind === "box") return geom.size;
  if (geom.kind === "cylinder" || geom.kind === "capsule") {
    const d = Math.max(0.02, geom.size[0] * 2);
    const l = Math.max(0.02, geom.size[1]);
    return [d, d, l];
  }
  if (geom.kind === "sphere") {
    const d = Math.max(0.03, geom.size[0] * 2);
    return [d, d, d];
  }
  return [
    Math.max(0.06, geom.size[0]),
    Math.max(0.06, geom.size[1]),
    Math.max(0.06, geom.size[2]),
  ];
}

export const RoboticsPreviewViewport: React.FC<RoboticsPreviewViewportProps> = ({
  src,
  sourceText: propSourceText,
  initialEpisode = null,
  name,
  isEn = false,
  compact = false,
  onExpandLab,
  onFailed,
}) => {
  const [rawText, setRawText] = useState<string>(propSourceText || "");
  const [loading, setLoading] = useState<boolean>(Boolean(src && !propSourceText));
  const [parseError, setParseError] = useState<string | null>(null);
  const [model, setModel] = useState<RobotModelSpec | null>(null);
  const [episode, setEpisode] = useState<LeRobotEpisodeData | null>(initialEpisode);

  // Simulation controls
  const [jointValues, setJointValues] = useState<Record<string, number>>({});
  const [targetJoints, setTargetJoints] = useState<Record<string, number>>({});
  const velocitiesRef = useRef<Record<string, number>>({});
  const [playing, setPlaying] = useState<boolean>(false);
  const [frameIdx, setFrameIdx] = useState<number>(0);
  const [showCollisions, setShowCollisions] = useState<boolean>(false);
  const [showAxes, setShowAxes] = useState<boolean>(true);
  const [showSensors, setShowSensors] = useState<boolean>(true);
  const [showSliders, setShowSliders] = useState<boolean>(!compact);
  const [showAudit, setShowAudit] = useState<boolean>(false);
  const [requestedTier, setRequestedTier] = useState<PhysicsEngineTier>("auto");
  const [engineInfo, setEngineInfo] = useState<ActivePhysicsEngineInfo | null>(null);

  // IK target state
  const [ikTarget, setIkTarget] = useState<Vec3>([0.25, 0.05, 0.22]);
  const [ikError, setIkError] = useState<number | null>(null);

  // Orbit camera state
  const [camera, setCamera] = useState({ yaw: 0.78, pitch: 0.42, dist: 1.45, target: [0, 0, 0.22] as Vec3 });
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Load source text from URL or prop
  useEffect(() => {
    if (propSourceText !== undefined) {
      setRawText(propSourceText);
      setLoading(false);
      return;
    }
    if (!src) return;
    let cancelled = false;
    setLoading(true);
    fetch(src)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((txt) => {
        if (!cancelled) {
          setRawText(txt);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err);
          setParseError(msg);
          setLoading(false);
          onFailed?.(msg);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [src, propSourceText, onFailed]);

  // Parse URDF / MJCF / LeRobot JSON
  useEffect(() => {
    if (!rawText.trim()) return;
    try {
      const parsed = parseRobotSourceAuto(rawText, name);
      let resolvedModel = parsed.model;
      const resolvedEp = parsed.episode || initialEpisode;
      if (!resolvedModel && resolvedEp?.robotTemplateId) {
        const tpl = getRobotTemplateById(resolvedEp.robotTemplateId);
        if (tpl) {
          resolvedModel = parseRobotSourceAuto(tpl.sourceXml, tpl.defaultFilename).model;
        }
      }
      if (!resolvedModel) {
        throw new Error(isEn ? "No robot model geometry found in file." : "文件中未找到机器人运动学定义。");
      }
      setModel(resolvedModel);
      setEpisode(resolvedEp);
      const defaults = buildDefaultJointValues(resolvedModel);
      setJointValues(defaults);
      setTargetJoints(defaults);
      velocitiesRef.current = {};
      setFrameIdx(0);
      setParseError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setParseError(msg);
      onFailed?.(msg);
    }
  }, [rawText, name, initialEpisode, isEn, onFailed]);

  // Resolve physics engine tier
  useEffect(() => {
    let active = true;
    resolvePhysicsEngineTier(requestedTier).then((info) => {
      if (active) setEngineInfo(info);
    });
    return () => {
      active = false;
    };
  }, [requestedTier]);

  // Real-time simulation / episode playback loop
  useEffect(() => {
    if (!playing || !model) return;
    let rafId = 0;
    let lastTs = performance.now();
    let accumSec = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      if (episode && episode.frames.length > 1) {
        accumSec += dt;
        const stepSec = 1 / Math.max(1, episode.fps);
        if (accumSec >= stepSec) {
          accumSec = 0;
          setFrameIdx((prev) => {
            const next = (prev + 1) % episode.frames.length;
            const frameState = episode.frames[next]?.state || {};
            setJointValues((cur) => ({ ...cur, ...frameState }));
            setTargetJoints((cur) => ({ ...cur, ...frameState }));
            return next;
          });
        }
      } else {
        setJointValues((cur) => {
          const stepped = stepPdJointDynamics(model, cur, targetJoints, velocitiesRef.current, dt);
          velocitiesRef.current = stepped.nextVelocities;
          return stepped.nextJoints;
        });
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, model, episode, targetJoints]);

  const kinematics = useMemo(() => {
    if (!model) return null;
    return computeForwardKinematics(model, jointValues);
  }, [model, jointValues]);

  const auditReport = useMemo(() => {
    if (!model) return null;
    return auditRobotSafety(model, jointValues);
  }, [model, jointValues]);

  const actuatedJoints = useMemo(
    () => (model ? model.joints.filter((j) => j.type !== "fixed") : []),
    [model],
  );

  // Canvas 3D renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !model || !kinematics) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(240, Math.floor(rect.width));
    const height = Math.max(220, Math.floor(rect.height));
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background obsidian gradient
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, "#0b101b");
    bg.addColorStop(1, "#121a2a");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const proj = (p: Vec3) => projectPoint(p, camera.yaw, camera.pitch, camera.dist, camera.target, width, height);

    // Ground grid (Z=0)
    ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
    ctx.lineWidth = 1;
    const gridExtent = 1.6;
    const step = 0.2;
    for (let g = -gridExtent; g <= gridExtent + 1e-4; g += step) {
      const a = proj([g, -gridExtent, 0]);
      const b = proj([g, gridExtent, 0]);
      if (a.visible && b.visible) {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      const c = proj([-gridExtent, g, 0]);
      const d = proj([gridExtent, g, 0]);
      if (c.visible && d.visible) {
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.stroke();
      }
    }

    const polys: ProjectedPoly[] = [];

    const pushBoxFaces = (
      worldMat: Float32Array,
      size: Vec3,
      rgba: [number, number, number, number],
      isWireframe = false,
    ) => {
      const corners = buildBoxLocalCorners(size[0], size[1], size[2]).map((c) => mat4TransformPoint(worldMat, c));
      const projected = corners.map(proj);
      for (let f = 0; f < BOX_FACES.length; f++) {
        const [i0, i1, i2, i3] = BOX_FACES[f];
        const pts = [projected[i0], projected[i1], projected[i2], projected[i3]];
        if (pts.some((pt) => !pt.visible)) continue;
        const depth = (pts[0].depth + pts[1].depth + pts[2].depth + pts[3].depth) * 0.25;
        const shade = 0.72 + (f % 3) * 0.12;
        const r = Math.min(255, Math.round(rgba[0] * 255 * shade));
        const g = Math.min(255, Math.round(rgba[1] * 255 * shade));
        const b = Math.min(255, Math.round(rgba[2] * 255 * shade));
        polys.push({
          points: pts.map((pt) => [pt.x, pt.y]),
          depth,
          fill: isWireframe ? "rgba(34, 211, 238, 0.08)" : `rgba(${r},${g},${b},${rgba[3]})`,
          stroke: isWireframe ? "rgba(56, 232, 176, 0.72)" : "rgba(15, 23, 42, 0.55)",
          lineWidth: isWireframe ? 1 : 0.85,
        });
      }
    };

    // Obstacles
    for (const obs of model.obstacles) {
      const m = mat4FromPose({ xyz: obs.position, rpy: [0, 0, 0] });
      pushBoxFaces(m, obs.size, obs.color, false);
    }

    // Robot links
    for (const link of model.links) {
      const tf = kinematics.linkTransforms[link.name];
      if (!tf) continue;
      for (const vis of link.visuals) {
        if (vis.kind === "plane") continue;
        const gMat = mat4Multiply(tf.matrix, mat4FromPose(vis.origin));
        pushBoxFaces(gMat, geomToApproxBoxSize(vis), vis.color, false);
      }
      if (showCollisions) {
        for (const col of link.collisions) {
          const gMat = mat4Multiply(tf.matrix, mat4FromPose(col.origin));
          pushBoxFaces(gMat, geomToApproxBoxSize(col), [0.2, 0.9, 0.65, 0.25], true);
        }
      }
    }

    // Painter's algorithm sort (far -> near)
    polys.sort((a, b) => b.depth - a.depth);
    for (const poly of polys) {
      ctx.beginPath();
      ctx.moveTo(poly.points[0][0], poly.points[0][1]);
      for (let i = 1; i < poly.points.length; i++) {
        ctx.lineTo(poly.points[i][0], poly.points[i][1]);
      }
      ctx.closePath();
      ctx.fillStyle = poly.fill;
      ctx.fill();
      ctx.strokeStyle = poly.stroke;
      ctx.lineWidth = poly.lineWidth || 1;
      ctx.stroke();
    }

    // LiDAR rays
    if (showSensors && kinematics.lidarHits.length > 0) {
      for (const ray of kinematics.lidarHits) {
        const p0 = proj(ray.origin);
        const p1 = proj(ray.end);
        if (!p0.visible || !p1.visible) continue;
        ctx.strokeStyle = ray.hit ? "rgba(251, 113, 133, 0.78)" : "rgba(34, 211, 238, 0.35)";
        ctx.lineWidth = ray.hit ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        if (ray.hit) {
          ctx.fillStyle = "#fb7185";
          ctx.beginPath();
          ctx.arc(p1.x, p1.y, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Joint RGB Triads
    if (showAxes) {
      const axisLen = 0.065;
      for (const joint of model.joints) {
        if (joint.type === "fixed") continue;
        const tf = kinematics.linkTransforms[joint.child];
        if (!tf) continue;
        const o = proj(tf.worldPosition);
        const ax = proj(mat4TransformPoint(tf.matrix, [axisLen, 0, 0]));
        const ay = proj(mat4TransformPoint(tf.matrix, [0, axisLen, 0]));
        const az = proj(mat4TransformPoint(tf.matrix, [0, 0, axisLen]));
        if (!o.visible) continue;
        const drawAxis = (end: { x: number; y: number; visible: boolean }, color: string) => {
          if (!end.visible) return;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(o.x, o.y);
          ctx.lineTo(end.x, end.y);
          ctx.stroke();
        };
        drawAxis(ax, "#ef4444");
        drawAxis(ay, "#22c55e");
        drawAxis(az, "#3b82f6");
      }
    }

    // Center of Mass (CoM) & Ground Projection
    const comPt = proj(kinematics.centerOfMass);
    const comFloor = proj([kinematics.centerOfMass[0], kinematics.centerOfMass[1], 0]);
    if (comPt.visible && comFloor.visible) {
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = "rgba(250, 204, 21, 0.7)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(comPt.x, comPt.y);
      ctx.lineTo(comFloor.x, comFloor.y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(comPt.x, comPt.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(comFloor.x, comFloor.y, 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Contact force arrows
    for (const cp of kinematics.contactPoints) {
      const p0 = proj(cp.position);
      const p1 = proj([cp.position[0], cp.position[1], cp.position[2] + Math.min(0.22, cp.forceN * 0.006)]);
      if (p0.visible && p1.visible) {
        ctx.strokeStyle = "#34d399";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }
  }, [model, kinematics, camera, showCollisions, showAxes, showSensors]);

  const handleStepOnce = () => {
    if (!model) return;
    if (episode && episode.frames.length > 0) {
      const next = (frameIdx + 1) % episode.frames.length;
      setFrameIdx(next);
      const frameState = episode.frames[next]?.state || {};
      setJointValues((cur) => ({ ...cur, ...frameState }));
      setTargetJoints((cur) => ({ ...cur, ...frameState }));
    } else {
      const stepped = stepPdJointDynamics(model, jointValues, targetJoints, velocitiesRef.current, 1 / 30);
      velocitiesRef.current = stepped.nextVelocities;
      setJointValues(stepped.nextJoints);
    }
  };

  const handleReset = () => {
    if (!model) return;
    setPlaying(false);
    const defaults = buildDefaultJointValues(model);
    setJointValues(defaults);
    setTargetJoints(defaults);
    velocitiesRef.current = {};
    setFrameIdx(0);
    setIkError(null);
  };

  const handleSolveIk = () => {
    if (!model) return;
    const res = solveInverseKinematics(model, jointValues, ikTarget);
    setTargetJoints(res.jointValues);
    setJointValues(res.jointValues);
    setIkError(res.errorMeters);
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-[#0b101b] text-xs text-slate-300">
        {isEn ? "Loading robotics model..." : "正在解析机器人模型..."}
      </div>
    );
  }

  if (parseError || !model) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 bg-[#0b101b] p-6 text-center text-xs text-rose-300">
        <ShieldAlert className="h-6 w-6 text-rose-400" />
        <div className="font-medium">{isEn ? "Failed to parse robotics file" : "机器人模型解析失败"}</div>
        <div className="max-w-md text-slate-400">{parseError || "Unknown error"}</div>
      </div>
    );
  }

  const telemetryJoint = episode?.jointNames[0];

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#0b101b] text-slate-100">
      {/* Top Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0f1626] px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-cyan-400" />
          <span className="font-semibold text-slate-100">{model.name}</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-cyan-300">
            {model.format}
          </span>
          <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-300">
            {actuatedJoints.length} DOF
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Engine Tier Switcher */}
          <label className="flex items-center gap-1 rounded border border-slate-700/80 bg-slate-900/90 px-2 py-1 text-[11px] text-slate-200">
            <Cpu className="h-3.5 w-3.5 text-amber-400" />
            <select
              value={requestedTier}
              onChange={(e) => setRequestedTier(e.target.value as PhysicsEngineTier)}
              className="bg-transparent text-[11px] text-slate-100 outline-none"
              title={isEn ? engineInfo?.detailEn : engineInfo?.detailZh}
            >
              <option value="auto" className="bg-slate-900">
                Auto ({engineInfo?.resolvedTier || "ts-kinematics"})
              </option>
              <option value="ts-kinematics" className="bg-slate-900">
                TS Kinematics
              </option>
              <option value="mujoco-wasm" className="bg-slate-900">
                MuJoCo WASM {engineInfo?.wasmAvailable ? "✓" : "(fallback)"}
              </option>
              <option value="python-mcp" className="bg-slate-900">
                Python MCP {engineInfo?.pythonMcpAvailable ? "✓" : "(offline)"}
              </option>
            </select>
          </label>

          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            className="inline-flex items-center gap-1 rounded bg-cyan-600/90 px-2 py-1 text-[11px] font-medium text-white hover:bg-cyan-500"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {playing ? (isEn ? "Pause" : "暂停") : isEn ? "Run" : "仿真"}
          </button>

          <button
            type="button"
            onClick={handleStepOnce}
            className="rounded border border-slate-700 bg-slate-800/80 p-1 text-slate-200 hover:bg-slate-700"
            title={isEn ? "Step once" : "单步仿真"}
          >
            <StepForward className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handleReset}
            className="rounded border border-slate-700 bg-slate-800/80 p-1 text-slate-200 hover:bg-slate-700"
            title={isEn ? "Reset pose" : "重置姿态"}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setShowCollisions((v) => !v)}
            className={`rounded border px-2 py-1 text-[11px] ${
              showCollisions
                ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-300"
                : "border-slate-700 bg-slate-800/80 text-slate-300"
            }`}
          >
            <Eye className="mr-1 inline h-3 w-3" />
            {isEn ? "Colliders" : "碰撞体"}
          </button>

          <button
            type="button"
            onClick={() => setShowSliders((v) => !v)}
            className={`rounded border px-2 py-1 text-[11px] ${
              showSliders
                ? "border-cyan-500/60 bg-cyan-500/20 text-cyan-200"
                : "border-slate-700 bg-slate-800/80 text-slate-300"
            }`}
          >
            <Sliders className="mr-1 inline h-3 w-3" />
            {isEn ? "Joints" : "关节"}
          </button>

          {auditReport && (
            <button
              type="button"
              onClick={() => setShowAudit((v) => !v)}
              className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] ${
                auditReport.passed
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                  : "border-amber-500/60 bg-amber-500/15 text-amber-300"
              }`}
              title={isEn ? "e-URDF Safety Audit" : "e-URDF 安全体检"}
            >
              {auditReport.passed ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
              {auditReport.score}
            </button>
          )}

          {onExpandLab && (
            <button
              type="button"
              onClick={() => onExpandLab({ sourceText: rawText, name, episode })}
              className="inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-500/15 px-2 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              {isEn ? "Robotics Lab" : "具身工作台"}
            </button>
          )}
        </div>
      </div>

      {/* Main Viewport + Optional Side Drawer */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex-1 overflow-hidden">
          <canvas
            ref={canvasRef}
            className="h-full w-full cursor-grab active:cursor-grabbing"
            onMouseDown={(e) => {
              dragRef.current = { active: true, x: e.clientX, y: e.clientY };
            }}
            onMouseMove={(e) => {
              if (!dragRef.current.active) return;
              const dx = e.clientX - dragRef.current.x;
              const dy = e.clientY - dragRef.current.y;
              dragRef.current = { active: true, x: e.clientX, y: e.clientY };
              setCamera((c) => ({
                ...c,
                yaw: c.yaw + dx * 0.008,
                pitch: Math.max(-1.2, Math.min(1.45, c.pitch + dy * 0.008)),
              }));
            }}
            onMouseUp={() => {
              dragRef.current.active = false;
            }}
            onMouseLeave={() => {
              dragRef.current.active = false;
            }}
            onWheel={(e) => {
              e.preventDefault();
              setCamera((c) => ({
                ...c,
                dist: Math.max(0.45, Math.min(4.8, c.dist + e.deltaY * 0.0012)),
              }));
            }}
          />

          {/* Telemetry HUD */}
          {kinematics && (
            <div className="pointer-events-none absolute bottom-2.5 left-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-slate-700/60 bg-slate-950/75 px-2.5 py-1.5 text-[10px] text-slate-300 backdrop-blur">
              <span>
                CoM: [{kinematics.centerOfMass.map((v) => v.toFixed(2)).join(", ")}]
              </span>
              {kinematics.endEffectorPosition && (
                <span className="text-cyan-300">
                  EE: [{kinematics.endEffectorPosition.map((v) => v.toFixed(2)).join(", ")}]
                </span>
              )}
              {kinematics.lidarHits.length > 0 && (
                <span className="text-rose-300">
                  LiDAR: {kinematics.lidarHits.filter((h) => h.hit).length}/{kinematics.lidarHits.length} hits
                </span>
              )}
              <span className="text-slate-400">
                {isEn ? "Drag orbit · Scroll zoom" : "拖拽旋转 · 滚轮缩放"}
              </span>
            </div>
          )}

          {/* Safety Audit Overlay */}
          {showAudit && auditReport && (
            <div className="absolute right-2.5 top-2.5 z-10 max-h-[75%] w-72 overflow-y-auto rounded-lg border border-slate-700 bg-slate-950/95 p-3 text-xs shadow-xl">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  {isEn ? "e-URDF Safety Audit" : "e-URDF 安全体检"} ({auditReport.score}/100)
                </div>
                <button
                  type="button"
                  onClick={() => setShowAudit(false)}
                  className="text-slate-400 hover:text-slate-200"
                >
                  ✕
                </button>
              </div>
              <div className="mb-2 grid grid-cols-3 gap-1 text-center text-[10px] text-slate-300">
                <div className="rounded bg-slate-900 p-1">Links: {auditReport.linkCount}</div>
                <div className="rounded bg-slate-900 p-1">DOF: {auditReport.actuatedJointCount}</div>
                <div className="rounded bg-slate-900 p-1">{auditReport.totalMassKg} kg</div>
              </div>
              {auditReport.issues.length === 0 ? (
                <div className="rounded bg-emerald-500/15 p-2 text-[11px] text-emerald-300">
                  {isEn ? "All kinematic, inertial & limit checks passed." : "所有限位、惯量与运动学树校验均已通过。"}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {auditReport.issues.map((issue) => (
                    <div
                      key={issue.id}
                      className={`rounded border p-2 text-[11px] ${
                        issue.severity === "error"
                          ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                          : issue.severity === "warning"
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                            : "border-slate-700 bg-slate-900/80 text-slate-300"
                      }`}
                    >
                      <div className="font-medium">{isEn ? issue.messageEn : issue.messageZh}</div>
                      <div className="mt-0.5 text-[10px] opacity-80">
                        {isEn ? issue.fixHintEn : issue.fixHintZh}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Joint & IK Drawer */}
        {showSliders && (
          <div className="flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-l border-slate-800/80 bg-[#0d1322] p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200">{isEn ? "Joint Controls" : "关节控制"}</span>
              <div className="flex items-center gap-1.5 text-[10px]">
                <label className="flex items-center gap-1 text-slate-400">
                  <input type="checkbox" checked={showAxes} onChange={(e) => setShowAxes(e.target.checked)} />
                  {isEn ? "Axes" : "坐标轴"}
                </label>
                <label className="flex items-center gap-1 text-slate-400">
                  <input type="checkbox" checked={showSensors} onChange={(e) => setShowSensors(e.target.checked)} />
                  {isEn ? "Sensors" : "传感器"}
                </label>
              </div>
            </div>

            <div className="space-y-2">
              {actuatedJoints.map((j) => {
                const min = j.limit?.lower ?? -3.14;
                const max = j.limit?.upper ?? 3.14;
                const val = jointValues[j.name] ?? j.defaultValue;
                return (
                  <div key={j.name} className="space-y-0.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="truncate font-mono text-slate-300" title={j.name}>
                        {j.name}
                      </span>
                      <span className="font-mono text-cyan-300">{val.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={0.01}
                      value={val}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        setJointValues((cur) => ({ ...cur, [j.name]: next }));
                        setTargetJoints((cur) => ({ ...cur, [j.name]: next }));
                      }}
                      className="h-1.5 w-full accent-cyan-400"
                    />
                  </div>
                );
              })}
            </div>

            {/* DLS-IK Target Solver */}
            {model.endEffectorLink && actuatedJoints.length > 0 && (
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-amber-300">
                  <span className="flex items-center gap-1">
                    <Crosshair className="h-3.5 w-3.5" />
                    {isEn ? "IK Target (XYZ)" : "逆运动学 IK 目标"}
                  </span>
                  {ikError !== null && (
                    <span className="font-mono text-[10px] text-emerald-300">err {ikError}m</span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(["X", "Y", "Z"] as const).map((axis, idx) => (
                    <label key={axis} className="flex flex-col text-[10px] text-slate-400">
                      {axis}
                      <input
                        type="number"
                        step={0.02}
                        value={ikTarget[idx]}
                        onChange={(e) => {
                          const next = [...ikTarget] as Vec3;
                          next[idx] = Number(e.target.value) || 0;
                          setIkTarget(next);
                        }}
                        className="mt-0.5 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-100"
                      />
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleSolveIk}
                  className="mt-2 w-full rounded bg-amber-500/20 px-2 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/30"
                >
                  {isEn ? "Solve DLS-IK" : "求解末端 IK"}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom LeRobot Episode Timeline & SVG Telemetry Bar */}
      {episode && episode.frames.length > 0 && (
        <div className="border-t border-slate-800/80 bg-[#0d1424] px-3 py-2 text-[11px]">
          <div className="mb-1 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-slate-300">
              <Activity className="h-3.5 w-3.5 text-emerald-400" />
              <span className="font-medium text-slate-100">{episode.datasetId}</span>
              <span className="text-slate-400">
                Frame {frameIdx + 1}/{episode.frames.length} · {episode.fps} FPS
              </span>
            </div>
            {telemetryJoint && (
              <svg width="160" height="22" className="overflow-visible">
                <polyline
                  fill="none"
                  stroke="#22d3ee"
                  strokeWidth="1.5"
                  points={episode.frames
                    .map((fr, idx) => {
                      const x = (idx / Math.max(1, episode.frames.length - 1)) * 160;
                      const v = fr.state[telemetryJoint] ?? 0;
                      const y = 11 - Math.max(-1, Math.min(1, v / 2.5)) * 9;
                      return `${x.toFixed(1)},${y.toFixed(1)}`;
                    })
                    .join(" ")}
                />
              </svg>
            )}
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0, episode.frames.length - 1)}
            value={frameIdx}
            onChange={(e) => {
              const idx = Number(e.target.value);
              setFrameIdx(idx);
              const frameState = episode.frames[idx]?.state || {};
              setJointValues((cur) => ({ ...cur, ...frameState }));
              setTargetJoints((cur) => ({ ...cur, ...frameState }));
            }}
            className="h-1.5 w-full accent-emerald-400"
          />
        </div>
      )}
    </div>
  );
};
