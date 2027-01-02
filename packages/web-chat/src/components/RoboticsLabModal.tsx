import React, { useMemo, useState } from "react";
import { Bot, Box, Cpu, FolderPlus, Layers, Plug, ShieldCheck, Wrench, X } from "lucide-react";
import { buildMeshToRobotUrdf } from "../utils/robotics-kinematics";
import { auditRobotSafety, parseRobotSourceAuto } from "../utils/robotics-parser";
import { BUILTIN_ROBOT_TEMPLATES } from "../utils/robotics-templates";
import type { LeRobotEpisodeData, RobotTemplateId } from "../utils/robotics-types";
import { RoboticsPreviewViewport } from "./RoboticsPreviewViewport";

export interface RoboticsLabModalProps {
  open: boolean;
  onClose: () => void;
  isZh?: boolean;
  initialSourceText?: string;
  initialName?: string;
  initialEpisode?: LeRobotEpisodeData | null;
  initialMeshUri?: string;
}

export const RoboticsLabModal: React.FC<RoboticsLabModalProps> = ({
  open,
  onClose,
  isZh = true,
  initialSourceText,
  initialName,
  initialEpisode = null,
  initialMeshUri,
}) => {
  const defaultTemplate = BUILTIN_ROBOT_TEMPLATES[0];
  const [activeTemplateId, setActiveTemplateId] = useState<RobotTemplateId>(defaultTemplate.id);
  const [sourceText, setSourceText] = useState<string>(
    initialSourceText ||
      (initialMeshUri
        ? buildMeshToRobotUrdf({ robotName: "tedcub_mesh_robot", meshUri: initialMeshUri })
        : defaultTemplate.sourceXml),
  );
  const [sceneName, setSceneName] = useState<string>(
    initialName || (initialMeshUri ? "assembled_mesh_robot.urdf" : defaultTemplate.defaultFilename),
  );
  const [episode, setEpisode] = useState<LeRobotEpisodeData | null>(
    initialEpisode || (initialSourceText ? null : defaultTemplate.sampleEpisode),
  );
  const [meshUriInput, setMeshUriInput] = useState<string>(initialMeshUri || "./model.glb");
  const [meshRobotName, setMeshRobotName] = useState<string>("tedcub_custom_robot");
  const [meshScale, setMeshScale] = useState<number>(0.25);
  const [scaffoldStatus, setScaffoldStatus] = useState<string | null>(null);

  const parsedModel = useMemo(() => {
    try {
      return parseRobotSourceAuto(sourceText, sceneName).model;
    } catch {
      return null;
    }
  }, [sourceText, sceneName]);

  const audit = useMemo(() => (parsedModel ? auditRobotSafety(parsedModel) : null), [parsedModel]);

  if (!open) return null;

  const handleSelectTemplate = (tplId: RobotTemplateId) => {
    const tpl = BUILTIN_ROBOT_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    setActiveTemplateId(tpl.id);
    setSourceText(tpl.sourceXml);
    setSceneName(tpl.defaultFilename);
    setEpisode(tpl.sampleEpisode);
    setScaffoldStatus(null);
  };

  const handleAssembleMesh = () => {
    const urdf = buildMeshToRobotUrdf({
      robotName: meshRobotName,
      meshUri: meshUriInput.trim() || "./model.glb",
      scale: meshScale,
      massKg: 1.2,
    });
    setSourceText(urdf);
    setSceneName(`${meshRobotName || "custom_robot"}.urdf`);
    setEpisode(null);
    setScaffoldStatus(isZh ? "已生成可动连杆 URDF 预览" : "Generated articulated URDF preview");
  };

  const handleScaffoldToWorkspace = async () => {
    setScaffoldStatus(isZh ? "正在写入工作区..." : "Scaffolding to workspace...");
    try {
      const res = await fetch("/api/robotics/templates/scaffold", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateId: activeTemplateId }),
      });
      const data = (await res.json()) as { ok?: boolean; targetDir?: string; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setScaffoldStatus(
        isZh ? `已生成到工作区：${data.targetDir}` : `Scaffolded into: ${data.targetDir}`,
      );
    } catch (err) {
      setScaffoldStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex h-[90vh] w-[94vw] max-w-[1440px] flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0b101b] text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-[#0f1626] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-100">
                {isZh ? "Tedcub 具身仿真工作台 · Robotics Lab" : "Tedcub Robotics & Embodied Simulation Lab"}
              </div>
              <div className="text-[11px] text-slate-400">
                {isZh
                  ? "三层自动级联物理内核（纯 TS FK/IK · 离线 MuJoCo WASM · Python/GPU MCP）+ LeRobot 轨迹回放"
                  : "Auto-Cascade Physics (TS FK/IK · Offline MuJoCo WASM · Python/GPU MCP) + LeRobot Replay"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleScaffoldToWorkspace}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/25"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              {isZh ? "导出模板到工作区" : "Scaffold to Workspace"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 bg-slate-800/80 p-1.5 text-slate-300 hover:bg-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {scaffoldStatus && (
          <div className="border-b border-cyan-500/30 bg-cyan-500/10 px-4 py-1.5 text-xs text-cyan-200">
            {scaffoldStatus}
          </div>
        )}

        {/* Body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Panel: Templates + Scene Tree + 3D Mesh Assembler */}
          <div className="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-r border-slate-800 bg-[#0d1322] p-3 text-xs">
            <div>
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-slate-200">
                <Layers className="h-3.5 w-3.5 text-cyan-400" />
                {isZh ? "4 类内置具身场景模板" : "Built-in Robot Templates"}
              </div>
              <div className="space-y-1.5">
                {BUILTIN_ROBOT_TEMPLATES.map((tpl) => {
                  const active = tpl.id === activeTemplateId;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleSelectTemplate(tpl.id)}
                      className={`w-full rounded-lg border p-2 text-left transition ${
                        active
                          ? "border-cyan-500/60 bg-cyan-500/15 text-cyan-100"
                          : "border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <div className="flex items-center justify-between font-medium">
                        <span>{isZh ? tpl.nameZh : tpl.nameEn}</span>
                        <span className="rounded bg-slate-800 px-1 py-0.5 text-[10px] uppercase text-slate-300">
                          {tpl.primaryFormat}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400">
                        {isZh ? tpl.taglineZh : tpl.taglineEn}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3D Asset -> Robot Assembler */}
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-amber-300">
                <Wrench className="h-3.5 w-3.5" />
                {isZh ? "3D 资产转机器人装配" : "3D Asset to Robot"}
              </div>
              <div className="space-y-1.5">
                <input
                  type="text"
                  value={meshRobotName}
                  onChange={(e) => setMeshRobotName(e.target.value)}
                  placeholder="robot_name"
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100"
                />
                <input
                  type="text"
                  value={meshUriInput}
                  onChange={(e) => setMeshUriInput(e.target.value)}
                  placeholder="./model.glb"
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-100"
                />
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>{isZh ? "缩放比例 (m)" : "Scale (m)"}</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0.05}
                    max={2}
                    value={meshScale}
                    onChange={(e) => setMeshScale(Number(e.target.value) || 0.25)}
                    className="w-20 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAssembleMesh}
                  className="w-full rounded bg-amber-500/20 px-2 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/30"
                >
                  <Box className="mr-1 inline h-3.5 w-3.5" />
                  {isZh ? "一键装配为可动 URDF" : "Assemble Articulated URDF"}
                </button>
              </div>
            </div>

            {/* Scene Tree Summary */}
            {parsedModel && (
              <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-2.5">
                <div className="mb-1.5 flex items-center justify-between font-semibold text-slate-200">
                  <span className="flex items-center gap-1">
                    <Cpu className="h-3.5 w-3.5 text-emerald-400" />
                    {isZh ? "运动学树" : "Kinematic Tree"}
                  </span>
                  {audit && (
                    <span className="flex items-center gap-1 text-[10px] text-emerald-300">
                      <ShieldCheck className="h-3 w-3" /> {audit.score}/100
                    </span>
                  )}
                </div>
                <div className="max-h-40 space-y-1 overflow-y-auto font-mono text-[10px] text-slate-300">
                  {parsedModel.links.map((l) => (
                    <div key={l.name} className="flex items-center justify-between rounded bg-slate-950/60 px-1.5 py-0.5">
                      <span>{l.name}</span>
                      <span className="text-slate-500">{l.inertial ? `${l.inertial.mass}kg` : "-"}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-auto rounded-lg border border-slate-800/80 bg-slate-900/40 p-2 text-[10px] text-slate-400">
              <Plug className="mr-1 inline h-3 w-3 text-cyan-400" />
              {isZh
                ? "如需挂载本地/远程 MuJoCo、Genesis、LeRobot 或 ROS2 MCP，请前往「设置 → 插件与能力中心 → 具身仿真引擎槽位」。"
                : "Configure optional MuJoCo / Genesis / LeRobot / ROS2 MCP slots in Settings → Plugins."}
            </div>
          </div>

          {/* Center: Full Interactive Robotics Viewport */}
          <div className="min-w-0 flex-1">
            <RoboticsPreviewViewport
              sourceText={sourceText}
              initialEpisode={episode}
              name={sceneName}
              isEn={!isZh}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
