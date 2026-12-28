import React, { useEffect, useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  NetworkEnvironmentPanel,
  PaymentInspectionPanel,
} from "./InspectionGuidesPanel";
import {
  BUILTIN_PROMPT_GROUPS,
  BUILTIN_PROMPT_PRESETS,
  GENERAL_PROMPT_SUBCATEGORIES,
  buildOptimizedPrompt,
  createPromptGroup,
  createPromptPreset,
  getPresetBadge,
  getPresetHint,
  getPresetName,
  getPresetText,
  inferPromptModelFamily,
  loadPromptGroups,
  loadPromptLanguage,
  loadPromptPresets,
  PROMPT_MODIFIER_CHIPS,
  resetPromptGroups,
  resetPromptPresets,
  savePromptGroups,
  savePromptLanguage,
  savePromptPresets,
  type PromptLanguage,
  type PromptPresetGroup,
  type PromptPresetItem,
} from "../utils/prompt-presets";
import {
  BUILTIN_SAFEGUARD_WORDS,
  clearSafeguardAudit,
  defaultSafeguardConfig,
  getBatchWhitelistState,
  getDimensionDef,
  getEffectiveAction,
  getEffectiveProviderHighlights,
  getEffectiveWordBank,
  getSafeguardProviderLabel,
  isHitWhitelistable,
  isWorkspaceTainted,
  loadSafeguardAuditLog,
  SAFEGUARD_DIMENSIONS,
  SAFEGUARD_DOMAINS,
  SAFEGUARD_PROVIDER_POLICIES,
  saveSafeguardConfig,
  TAINTED_CLEANUP_COMMANDS,
  TAINTED_CLEANUP_STEPS_TEXT,
  type SafeguardAction,
  type SafeguardApplyScope,
  type SafeguardAuditEntry,
  type SafeguardConfig,
  type SafeguardDimId,
  type SafeguardDomainId,
  type SafeguardProviderFamily,
  type SafeguardScanResult,
  type SafeguardWordEntry,
} from "../utils/safeguard-engine";

interface PromptOptimizerPopoverProps {
  rawInput: string;
  mode?: string | null;
  model?: string | null;
  roomId?: string | null;
  isZh: boolean;
  presets?: PromptPresetItem[];
  onPresetsChange?: (next: PromptPresetItem[]) => void;
  defaultOpen?: boolean;
  onApplyOptimized: (optimizedText: string) => void;
  /** 「直接发送」：把最终文本填入输入框后立刻发出（不经过二次确认）。 */
  onSendOptimized?: (optimizedText: string) => void;
  onOpenConfigDrawer?: () => void;
}

/** 模型偶尔会把整段结果包在 ``` 围栏里，填入输入框前剥掉最外层围栏。 */
function stripOuterCodeFence(raw: string): string {
  const text = raw.trim();
  const matched = text.match(/^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/);
  return matched ? matched[1].trim() : text;
}

export function PromptOptimizerPopover({
  rawInput,
  mode,
  model,
  roomId,
  isZh,
  presets: externalPresets,
  onPresetsChange: externalOnPresetsChange,
  defaultOpen = false,
  onApplyOptimized,
  onSendOptimized,
  onOpenConfigDrawer,
}: PromptOptimizerPopoverProps) {
  const [internalPresets, setInternalPresets] = useState<PromptPresetItem[]>(() =>
    externalPresets ?? loadPromptPresets(),
  );
  const presets = externalPresets ?? internalPresets;
  const onPresetsChange = externalOnPresetsChange ?? setInternalPresets;
  const [open, setOpen] = useState(defaultOpen);
  const [view, setView] = useState<"optimize" | "presets">("optimize");
  const [promptLang, setPromptLang] = useState<PromptLanguage>(() => loadPromptLanguage());
  const detectedFamily = inferPromptModelFamily(mode, model);
  const [groups, setGroups] = useState<PromptPresetGroup[]>(() => loadPromptGroups());
  const [selectedFamily, setSelectedFamily] = useState<string>(detectedFamily);
  const [selectedModifiers, setSelectedModifiers] = useState<string[]>(["conclusion-first"]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const initializedRef = useRef(false);

  const switchPromptLang = (next: PromptLanguage) => {
    setPromptLang(next);
    savePromptLanguage(next);
  };

  // 管理态：分组新增/重命名/删除、预设新增/删除（删除统一走两步确认）
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [groupError, setGroupError] = useState("");
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renamingGroupLabel, setRenamingGroupLabel] = useState("");
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null);
  const [addingToFamily, setAddingToFamily] = useState<string | null>(null);
  const [newPresetName, setNewPresetName] = useState("");
  const [newPresetNameEn, setNewPresetNameEn] = useState("");
  const [newPresetHint, setNewPresetHint] = useState("");
  const [newPresetHintEn, setNewPresetHintEn] = useState("");
  const [newPresetTemplate, setNewPresetTemplate] = useState("");
  const [newPresetTemplateEn, setNewPresetTemplateEn] = useState("");
  const [newPresetError, setNewPresetError] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [selectedSubcategory, setSelectedSubcategory] = useState<string>("all");

  const activeFamilyId = useMemo(() => {
    if (groups.some((g) => g.id === selectedFamily)) return selectedFamily;
    return groups[0]?.id || "";
  }, [groups, selectedFamily]);

  const familyPresets = useMemo(
    () => presets.filter((p) => p.family === activeFamilyId),
    [presets, activeFamilyId],
  );
  const visibleFamilyPresets = useMemo(() => {
    if (activeFamilyId !== "general" || selectedSubcategory === "all") return familyPresets;
    return familyPresets.filter((p) => p.subcategory === selectedSubcategory);
  }, [activeFamilyId, familyPresets, selectedSubcategory]);
  /** 只认“显式选中”的预设：清空或再点一次已选中的预设后为 null，不再自动兜底。 */
  const activePreset = useMemo(
    () => familyPresets.find((p) => p.id === selectedPresetId) || null,
    [familyPresets, selectedPresetId],
  );
  /** 预设默认不选中：切换分组只切列表，不自动挑任何预设。 */
  const pickFamily = (family: string) => {
    setSelectedFamily(family);
    setSelectedSubcategory("all");
    setSelectedPresetId("");
    setConfirmDeleteId(null);
    setConfirmDeleteGroupId(null);
  };

  const DEFAULT_MODIFIERS = ["conclusion-first"];
  const isModifiersDirty =
    selectedModifiers.length !== DEFAULT_MODIFIERS.length ||
    DEFAULT_MODIFIERS.some((id) => !selectedModifiers.includes(id));

  const [optStatus, setOptStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [optResult, setOptResult] = useState("");
  const [optError, setOptError] = useState("");
  const [optMeta, setOptMeta] = useState<{ model: string; truncated: boolean } | null>(null);
  const [optSig, setOptSig] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const activePresetHint = activePreset ? getPresetHint(activePreset, promptLang) : undefined;
  const activePresetText = activePreset ? getPresetText(activePreset, promptLang).trim() : "";
  const activePresetName = activePreset ? getPresetName(activePreset, promptLang) : "";
  const activePresetBadge = activePreset ? getPresetBadge(activePreset, promptLang) : undefined;

  const currentSig = `${promptLang}||${rawInput.trim()}||${activeFamilyId}||${activePreset?.id || ""}||${activePresetText}||${[...selectedModifiers].sort().join(",")}`;
  const isStale = optStatus === "done" && optSig !== currentSig;
  const isResetDirty = Boolean(activePreset) || isModifiersDirty || optStatus !== "idle";

  const previewText = useMemo(
    () =>
      buildOptimizedPrompt({
        rawInput,
        preset: activePreset,
        modifierIds: selectedModifiers,
        lang: promptLang,
      }),
    [rawInput, activePreset, selectedModifiers, promptLang],
  );

  /** 已勾选附加条件（用于预览区逐条展示 +结论先行 / +严禁省略代码 …）。 */
  const selectedModChips = useMemo(
    () => PROMPT_MODIFIER_CHIPS.filter((m) => selectedModifiers.includes(m.id)),
    [selectedModifiers],
  );
  /** 「填入输入框 / 直接发送」最终使用的文本：有新鲜优化结果用结果，否则默认直接套模板拼接预览。 */
  const sendableText = optStatus === "done" && !isStale && optResult.trim() ? optResult : previewText;
  const canFillComposer = Boolean(sendableText.trim()) && optStatus !== "loading";
  const canDirectSend = canFillComposer && Boolean(onSendOptimized);
  const directSendUsesOptimized = optStatus === "done" && !isStale && Boolean(optResult.trim());

  useEffect(() => {
    if (!open) abortRef.current?.abort();
  }, [open]);

  const runOptimize = async () => {
    const raw = rawInput.trim();
    if (!raw) {
      setOptStatus("error");
      setOptError(isZh ? "请先在输入框写下你的需求，再点「开始优化」" : "Type your request in the composer first");
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setOptStatus("loading");
    setOptError("");
    try {
      const res = await fetch("/api/prompt/optimize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          rawInput: raw,
          instruction: activePreset ? getPresetText(activePreset, promptLang) : "",
          instructionName: activePreset ? getPresetName(activePreset, promptLang) : "",
          modifiers: PROMPT_MODIFIER_CHIPS.filter((m) => selectedModifiers.includes(m.id)).map((m) =>
            promptLang === "en" ? m.snippetEn : m.snippet,
          ),
          roomId: roomId || undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; text?: string; error?: string; model?: string; truncated?: boolean }
        | null;
      if (!res.ok || !data?.ok || !data?.text) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      setOptResult(stripOuterCodeFence(String(data.text)));
      setOptMeta({ model: String(data.model || model || ""), truncated: Boolean(data.truncated) });
      setOptSig(currentSig);
      setOptStatus("done");
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setOptError((err as Error)?.message || (isZh ? "优化失败，请重试" : "Optimize failed"));
      setOptStatus("error");
    }
  };

  /** 重置：取消已选预设与附加要求、清掉优化结果，回到“原始输入”状态。 */
  const resetOptimize = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSelectedPresetId("");
    setSelectedModifiers(DEFAULT_MODIFIERS);
    setOptStatus("idle");
    setOptResult("");
    setOptError("");
    setOptMeta(null);
    setOptSig("");
  };

  const exportPresetsJson = () => {
    const blob = new Blob(
      [JSON.stringify({ groups, presets }, null, 2)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "tedcub-prompt-presets.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const patchPresets = (next: PromptPresetItem[]) => {
    onPresetsChange(next);
    savePromptPresets(next);
  };

  const patchGroups = (next: PromptPresetGroup[]) => {
    setGroups(next);
    savePromptGroups(next);
  };

  const setDefaultPreset = (item: PromptPresetItem) => {
    patchPresets(
      presets.map((p) => (p.family === item.family ? { ...p, isDefault: p.id === item.id } : p)),
    );
  };

  const updatePreset = (id: string, patch: Partial<PromptPresetItem>) => {
    patchPresets(presets.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const deletePreset = (item: PromptPresetItem) => {
    let next = presets.filter((p) => p.id !== item.id);
    // 删掉默认预设时，把同组第一套顶上，避免该组失去默认。
    if (item.isDefault) {
      const heir = next.find((p) => p.family === item.family);
      if (heir) next = next.map((p) => (p.id === heir.id ? { ...p, isDefault: true } : p));
    }
    patchPresets(next);
    if (selectedPresetId === item.id) setSelectedPresetId("");
    if (editingPresetId === item.id) setEditingPresetId(null);
    setConfirmDeleteId(null);
  };

  const submitNewPreset = (family: string) => {
    const name = newPresetName.trim();
    const template = newPresetTemplate.trim();
    if (!name) {
      setNewPresetError(isZh ? "请填写预设名称" : "Enter a preset name");
      return;
    }
    if (!template) {
      setNewPresetError(isZh ? "请填写提示词模板内容" : "Enter the template");
      return;
    }
    if (presets.some((p) => p.family === family && p.name.trim() === name)) {
      setNewPresetError(isZh ? "该分组下已有同名预设" : "A preset with this name already exists");
      return;
    }
    const item = createPromptPreset(family, name, template, {
      nameEn: newPresetNameEn,
      hint: newPresetHint,
      hintEn: newPresetHintEn,
      templateEn: newPresetTemplateEn,
    });
    patchPresets([...presets, item]);
    setAddingToFamily(null);
    setNewPresetName("");
    setNewPresetNameEn("");
    setNewPresetHint("");
    setNewPresetHintEn("");
    setNewPresetTemplate("");
    setNewPresetTemplateEn("");
    setNewPresetError("");
  };

  const submitNewGroup = () => {
    const label = newGroupName.trim();
    if (!label) {
      setGroupError(isZh ? "请输入分组名称" : "Enter a group name");
      return;
    }
    if (groups.some((g) => g.label.toLowerCase() === label.toLowerCase())) {
      setGroupError(isZh ? "已存在同名分组" : "A group with this name already exists");
      return;
    }
    const group = createPromptGroup(label, groups);
    patchGroups([...groups, group]);
    setAddingGroup(false);
    setNewGroupName("");
    setGroupError("");
  };

  const submitRenameGroup = (id: string) => {
    const label = renamingGroupLabel.trim();
    if (!label) {
      setRenamingGroupId(null);
      return;
    }
    patchGroups(groups.map((g) => (g.id === id ? { ...g, label } : g)));
    setRenamingGroupId(null);
  };

  const deleteGroup = (id: string) => {
    const nextGroups = groups.filter((g) => g.id !== id);
    const remainingPresets = presets.filter((p) => p.family !== id);
    patchGroups(nextGroups);
    patchPresets(remainingPresets);
    if (presets.some((p) => p.family === id && p.id === selectedPresetId)) setSelectedPresetId("");
    if (selectedFamily === id) {
      const fallback = nextGroups[0]?.id || "";
      setSelectedFamily(fallback);
      setSelectedPresetId("");
    }
    if (addingToFamily === id) setAddingToFamily(null);
    if (renamingGroupId === id) setRenamingGroupId(null);
    setConfirmDeleteGroupId(null);
  };

  const resetAllPresets = () => {
    const freshPresets = resetPromptPresets();
    onPresetsChange(freshPresets);
    const freshGroups = resetPromptGroups();
    setGroups(freshGroups);
    const nextFamily = freshGroups.some((g) => g.id === detectedFamily)
      ? detectedFamily
      : freshGroups[0]?.id || "";
    setSelectedFamily(nextFamily);
    setSelectedPresetId("");
    setEditingPresetId(null);
    setAddingToFamily(null);
    setAddingGroup(false);
    setRenamingGroupId(null);
    setConfirmDeleteId(null);
    setConfirmDeleteGroupId(null);
    setConfirmResetAll(false);
  };

  const tabCls = (active: boolean) =>
    `rounded-md px-2 py-1 text-[11px] font-medium transition ${
      active ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
    }`;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          // 预设默认不选中：首次打开只对齐当前模型族的分组，保留用户后续的手动选择。
          if (!initializedRef.current) {
            initializedRef.current = true;
            const openFamily = groups.some((g) => g.id === detectedFamily)
              ? detectedFamily
              : groups[0]?.id || "";
            setSelectedFamily(openFamily);
            setSelectedPresetId("");
          }
          if (optStatus === "error") setOptStatus("idle");
        }
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          title={isZh ? "提示词优化（调用当前通道模型真实改写，可一键还原原文）" : "Prompt optimizer (rewrites with your current channel model)"}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700"
        >
          <Sparkles className="h-3.5 w-3.5 text-blue-500" />
          <span>{isZh ? "优化" : "Optimize"}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={8}
          className="z-50 w-[460px] max-w-[94vw] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-900">
              <Sparkles className="h-3.5 w-3.5 text-blue-600" />
              <span>{isZh ? "提示词优化" : "Prompt Optimizer"}</span>
            </div>
            <div className="flex items-center gap-1">
              <div
                className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5"
                title={isZh ? "切换预设与附加要求语言（默认中文，不影响界面语言）" : "Switch preset language (defaults to Chinese)"}
              >
                <button
                  type="button"
                  onClick={() => switchPromptLang("zh")}
                  className={tabCls(promptLang === "zh")}
                  aria-pressed={promptLang === "zh"}
                >
                  中
                </button>
                <button
                  type="button"
                  onClick={() => switchPromptLang("en")}
                  className={tabCls(promptLang === "en")}
                  aria-pressed={promptLang === "en"}
                >
                  EN
                </button>
              </div>
              <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
                <button type="button" onClick={() => setView("optimize")} className={tabCls(view === "optimize")}>
                  {isZh ? "✨ 优化" : "✨ Optimize"}
                </button>
                <button type="button" onClick={() => setView("presets")} className={tabCls(view === "presets")}>
                  {isZh ? `预设管理 ${presets.length}` : `Presets ${presets.length}`}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                title={isZh ? "关闭（Esc）" : "Close (Esc)"}
                aria-label={isZh ? "关闭" : "Close"}
                className="ml-1 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
              >
                <X className="h-3.5 w-3.5" />
                <span>{isZh ? "关闭" : "Close"}</span>
              </button>
            </div>
          </div>

          <div className="max-h-[68vh] overflow-y-auto p-3.5 text-slate-800">
            {view === "optimize" ? (
              <>
                <div className="mb-2 flex items-center gap-0.5 overflow-x-auto rounded-lg bg-slate-100 p-0.5 text-[11px]">
                  {groups.map((group) => (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => pickFamily(group.id)}
                      className={`shrink-0 rounded-md px-2.5 py-1 font-medium transition ${
                        activeFamilyId === group.id
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      {group.label}
                    </button>
                  ))}
                </div>

                {groups.length === 0 && (
                  <div className="mb-2 rounded-lg border border-dashed border-slate-200 px-2.5 py-2 text-[11px] text-slate-500">
                    {isZh ? "还没有预设分组，去「预设管理」新建分组并添加预设。" : "No preset groups yet — create one in Presets."}
                  </div>
                )}

                {activeFamilyId === "general" && familyPresets.length > 0 && (
                  <div
                    data-testid="general-subcategory-bar"
                    className="mb-2 flex flex-wrap items-center gap-1 text-[10.5px]"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedSubcategory("all")}
                      className={`rounded-full px-2 py-0.5 font-medium transition ${
                        selectedSubcategory === "all"
                          ? "bg-slate-800 text-white"
                          : "border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      {isZh ? `全部 ${familyPresets.length}` : `All ${familyPresets.length}`}
                    </button>
                    {GENERAL_PROMPT_SUBCATEGORIES.map((sub) => {
                      const count = familyPresets.filter((p) => p.subcategory === sub.id).length;
                      if (count === 0) return null;
                      const active = selectedSubcategory === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => setSelectedSubcategory(sub.id)}
                          className={`rounded-full px-2 py-0.5 font-medium transition ${
                            active
                              ? "bg-blue-600 text-white"
                              : "border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                          }`}
                        >
                          {promptLang === "en" ? sub.labelEn : sub.label} {count}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="mb-2 flex flex-wrap gap-1">
                  {visibleFamilyPresets.map((p) => {
                    const active = activePreset?.id === p.id;
                    const pName = getPresetName(p, promptLang);
                    const pBadge = getPresetBadge(p, promptLang);
                    const pHint = getPresetHint(p, promptLang);
                    const tooltip = [pHint, active ? (isZh ? "再点一次取消该预设" : "Click again to deselect") : undefined]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={active}
                        title={tooltip || undefined}
                        onClick={() => setSelectedPresetId((prev) => (prev === p.id ? "" : p.id))}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                          active
                            ? "border-blue-500 bg-blue-50 text-blue-800"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        <span>{pName}</span>
                        {pBadge && (
                          <span className="rounded bg-blue-100 px-1 text-[9.5px] text-blue-700">{pBadge}</span>
                        )}
                        {p.builtin === false && (
                          <span className="rounded bg-slate-100 px-1 text-[9.5px] text-slate-500">
                            {isZh ? "自定义" : "custom"}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {groups.length > 0 && familyPresets.length === 0 && (
                    <span className="text-[11px] text-slate-400">
                      {isZh ? "该分组暂无预设，可在「预设管理」里添加。" : "No presets in this group yet."}
                    </span>
                  )}
                </div>

                {activePresetHint && (
                  <div
                    data-testid="preset-usage-hint"
                    className="mb-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-amber-800"
                  >
                    <span className="font-semibold">
                      {promptLang === "en" ? "Note: " : "作用提示："}
                    </span>
                    <span>{activePresetHint}</span>
                    <span className="ml-1.5 text-[9.5px] text-amber-600">
                      {promptLang === "en" ? "(UI only, not sent)" : "（仅界面提示，不发送给模型）"}
                    </span>
                  </div>
                )}

                <div className="mb-2 flex flex-wrap gap-1">
                  {PROMPT_MODIFIER_CHIPS.map((mod) => {
                    const on = selectedModifiers.includes(mod.id);
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() =>
                          setSelectedModifiers((prev) =>
                            prev.includes(mod.id) ? prev.filter((x) => x !== mod.id) : [...prev, mod.id],
                          )
                        }
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium transition ${
                          on
                            ? "bg-blue-600 text-white"
                            : "border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        {promptLang === "en" ? mod.labelEn : mod.label}
                      </button>
                    );
                  })}
                </div>

                <div
                  data-testid="optimize-source-box"
                  className={`mb-2 max-h-60 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] rounded-xl border p-2.5 transition ${
                    activePreset || selectedModChips.length > 0
                      ? "border-blue-200/80 bg-blue-50/40"
                      : "border-slate-200 bg-slate-50/80"
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] font-semibold text-slate-500">
                    <span>{isZh ? "最终效果预览 · 发出去的就是这段" : "Final prompt preview"}</span>
                    <span className="shrink-0 font-mono font-normal text-slate-400">
                      {previewText.length} {isZh ? "字" : "chars"}
                    </span>
                  </div>

                  {activePresetText ? (
                    <div className="mb-1.5 rounded-lg border border-blue-200/80 bg-blue-50/55 px-2 py-1.5">
                      <div className="mb-0.5 text-[10px] font-semibold text-blue-800">
                        {promptLang === "en"
                          ? `[Guidance · ${activePresetName}]`
                          : `【协作指引 · ${activePresetName}】`}
                        {activePresetBadge && (
                          <span className="ml-1 rounded bg-blue-100 px-1 text-[9.5px] font-medium text-blue-700">
                            {activePresetBadge}
                          </span>
                        )}
                      </div>
                      <div className="whitespace-pre-wrap break-words text-[10.5px] leading-relaxed text-slate-700">
                        {activePresetText}
                      </div>
                    </div>
                  ) : (
                    <div className="mb-1.5 text-[10px] text-slate-400">
                      {isZh ? "未选预设：只按下面的附加条件 + 原文拼装" : "No preset selected — modifiers + task only"}
                    </div>
                  )}

                  {selectedModChips.length > 0 && (
                    <div className="mb-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50/45 px-2 py-1.5">
                      <div className="mb-0.5 text-[10px] font-semibold text-emerald-800">
                        {promptLang === "en" ? "[Additional Requirements]" : "【附加要求】"}
                      </div>
                      <ul className="space-y-0.5">
                        {selectedModChips.map((mod) => (
                          <li key={mod.id} className="flex gap-1 text-[10.5px] leading-relaxed text-slate-700">
                            <span className="shrink-0 font-semibold text-emerald-700">
                              {promptLang === "en" ? mod.labelEn : mod.label}
                            </span>
                            <span>
                              {promptLang === "en" ? `: ${mod.snippetEn}` : `：${mod.snippet}`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="rounded-lg border border-slate-200/80 bg-white/70 px-2 py-1.5">
                    <div className="mb-0.5 text-[10px] font-semibold text-slate-600">
                      {promptLang === "en" ? "[Task]" : "【具体任务】"}
                    </div>
                    <div className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-700">
                      {rawInput.trim() || (isZh ? "（输入框为空，请先写下你的需求）" : "(Composer is empty)")}
                    </div>
                  </div>
                </div>

                {optStatus === "loading" && (
                  <div className="mb-2 flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 p-2.5 text-[11.5px] text-blue-800">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    <span>
                      {isZh ? `正在调用 ${model || "当前通道"} 改写提示词…` : "Rewriting with the current channel model…"}
                    </span>
                  </div>
                )}
                {optStatus === "error" && (
                  <div className="mb-2 rounded-xl border border-rose-200 bg-rose-50/70 p-2.5 text-[11.5px] leading-relaxed text-rose-800">
                    {optError}
                  </div>
                )}
                {optStatus === "done" && (
                  <div className="mb-2 rounded-xl border border-blue-200 bg-blue-50/40 p-2.5">
                    <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px] font-semibold text-blue-700">
                      <span>{isZh ? "优化结果" : "Optimized"}</span>
                      <span className="truncate font-normal text-blue-600/80">{optMeta?.model}</span>
                    </div>
                    {isStale && (
                      <div className="mb-1 text-[10.5px] text-amber-700">
                        {isZh ? "草稿或选项已改动，点「重新优化」可刷新结果" : "Draft changed — re-run to refresh"}
                      </div>
                    )}
                    {optMeta?.truncated && (
                      <div className="mb-1 text-[10.5px] text-amber-700">
                        {isZh ? "模型输出触达上限被截断，建议重试或调高 maxTokens" : "Model output was truncated"}
                      </div>
                    )}
                    <div className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-slate-800">
                      {optResult}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2">
                  <button
                    type="button"
                    disabled={!isResetDirty}
                    onClick={resetOptimize}
                    title={isZh ? "重置：取消已选预设与附加要求，回到原始输入" : "Reset to the original input"}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>{isZh ? "重置" : "Reset"}</span>
                  </button>

                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    <button
                      type="button"
                      disabled={optStatus === "loading" || !rawInput.trim()}
                      onClick={() => void runOptimize()}
                      title={
                        optStatus === "done"
                          ? isZh ? "重新调用模型改写提示词" : "Re-run model rewrite"
                          : isZh ? "调用当前通道模型改写优化" : "Rewrite with current channel model"
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 transition hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {optStatus === "loading" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" />
                      ) : optStatus === "done" ? (
                        <RotateCcw className="h-3.5 w-3.5 text-blue-500" />
                      ) : (
                        <Wand2 className="h-3.5 w-3.5 text-blue-500" />
                      )}
                      <span>
                        {optStatus === "loading"
                          ? isZh ? "优化中…" : "Optimizing…"
                          : optStatus === "done"
                            ? isZh ? "重新优化" : "Re-run"
                            : isZh ? "开始优化" : "Optimize"}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={!canFillComposer}
                      onClick={() => {
                        if (!canFillComposer) return;
                        onApplyOptimized(sendableText);
                        setOpen(false);
                      }}
                      title={
                        !canFillComposer
                          ? isZh
                            ? "请先选择预设、附加要求或写下需求"
                            : "Select a preset or write a request first"
                          : directSendUsesOptimized
                            ? isZh
                              ? "把模型优化后的结果填入输入框，发送前可再编辑"
                              : "Fill the optimized result into the composer"
                            : isZh
                              ? "直接套用当前预览（预设+附加要求+原文）填入输入框，无需等待模型"
                              : "Fill the merged template preview into the composer"
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1.5 text-[11.5px] font-semibold text-blue-700 transition hover:border-blue-400 hover:bg-blue-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{isZh ? "填入输入框" : "Fill Composer"}</span>
                    </button>

                    {onSendOptimized && (
                      <button
                        type="button"
                        disabled={!canDirectSend}
                        onClick={() => {
                          if (!canDirectSend) return;
                          onSendOptimized(sendableText);
                          setOpen(false);
                        }}
                        title={
                          !canDirectSend
                            ? isZh
                              ? "请先写下需求，等待优化完成或选好预设"
                              : "Write a request first"
                            : directSendUsesOptimized
                              ? isZh
                                ? "跳过核对：直接发送优化后的提示词"
                                : "Send the optimized prompt immediately"
                              : isZh
                                ? "跳过核对：直接把预览区这段（预设+附加要求+原文）发出去"
                                : "Send the previewed prompt immediately"
                        }
                        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold transition ${
                          canDirectSend
                            ? "bg-slate-900 text-white shadow-2xs hover:bg-slate-800"
                            : "cursor-not-allowed bg-slate-200 text-slate-400"
                        }`}
                      >
                        {optStatus === "loading" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>{isZh ? "直接发送" : "Send now"}</span>
                      </button>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-semibold text-slate-700">
                    {isZh
                      ? `共 ${presets.length} 套预设 · ${groups.length} 个分组`
                      : `${presets.length} presets · ${groups.length} groups`}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setAddingGroup(true);
                        setGroupError("");
                        setConfirmDeleteGroupId(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[10.5px] font-medium text-blue-700 hover:bg-blue-100"
                    >
                      <Plus className="h-3 w-3" />
                      {isZh ? "新建分组" : "New group"}
                    </button>
                    <button
                      type="button"
                      onClick={exportPresetsJson}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[10.5px] text-slate-600 hover:bg-slate-50"
                    >
                      <Download className="h-3 w-3" />
                      {isZh ? "导出 JSON" : "Export"}
                    </button>
                    {confirmResetAll ? (
                      <>
                        <button
                          type="button"
                          onClick={resetAllPresets}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 text-[10.5px] font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {isZh ? "确认恢复出厂？" : "Confirm reset?"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmResetAll(false)}
                          className="rounded-lg border border-slate-200 px-2 py-1 text-[10.5px] text-slate-600 hover:bg-slate-50"
                        >
                          {isZh ? "取消" : "Cancel"}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmResetAll(true)}
                        title={
                          isZh
                            ? `恢复到内置的 ${BUILTIN_PROMPT_PRESETS.length} 套预设与 ${BUILTIN_PROMPT_GROUPS.length} 个分组（自定义内容会清空）`
                            : "Restore built-in presets and groups"
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[10.5px] text-slate-600 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {isZh ? "恢复出厂" : "Reset"}
                      </button>
                    )}
                  </div>
                </div>

                {addingGroup && (
                  <div className="mb-2 rounded-xl border border-blue-200 bg-blue-50/50 p-2.5">
                    <div className="mb-1 text-[10.5px] font-semibold text-blue-800">
                      {isZh ? "新建预设分组（新建后可在该分组下添加预设）" : "New preset group"}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        autoFocus
                        value={newGroupName}
                        onChange={(e) => {
                          setNewGroupName(e.target.value);
                          if (groupError) setGroupError("");
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") submitNewGroup();
                          if (e.key === "Escape") {
                            setAddingGroup(false);
                            setNewGroupName("");
                            setGroupError("");
                          }
                        }}
                        placeholder={isZh ? "分组名称，如：Kimi / GLM / 团队规范" : "Group name"}
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none focus:border-blue-400"
                      />
                      <button
                        type="button"
                        onClick={submitNewGroup}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-blue-700"
                      >
                        <Check className="h-3 w-3" />
                        {isZh ? "添加" : "Add"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingGroup(false);
                          setNewGroupName("");
                          setGroupError("");
                        }}
                        className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10.5px] text-slate-600 hover:bg-slate-50"
                      >
                        {isZh ? "取消" : "Cancel"}
                      </button>
                    </div>
                    {groupError && <div className="mt-1 text-[10.5px] text-rose-600">{groupError}</div>}
                  </div>
                )}

                <div className="space-y-2">
                  {groups.map((group) => {
                    const groupPresets = presets.filter((p) => p.family === group.id);
                    const isRenaming = renamingGroupId === group.id;
                    const isConfirmingGroupDelete = confirmDeleteGroupId === group.id;
                    return (
                      <div key={group.id} className="space-y-1.5 rounded-xl border border-slate-200 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          {isRenaming ? (
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              <input
                                autoFocus
                                value={renamingGroupLabel}
                                onChange={(e) => setRenamingGroupLabel(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") submitRenameGroup(group.id);
                                  if (e.key === "Escape") setRenamingGroupId(null);
                                }}
                                className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold outline-none focus:border-blue-400"
                              />
                              <button
                                type="button"
                                onClick={() => submitRenameGroup(group.id)}
                                className="shrink-0 text-[10.5px] font-medium text-blue-600 hover:underline"
                              >
                                {isZh ? "保存" : "Save"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingGroupId(null)}
                                className="shrink-0 text-[10.5px] text-slate-500 hover:underline"
                              >
                                {isZh ? "取消" : "Cancel"}
                              </button>
                            </div>
                          ) : (
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-[11px] font-bold text-slate-900">{group.label}</span>
                              <span className="shrink-0 text-[10px] text-slate-400">
                                {isZh ? `${groupPresets.length} 套` : `${groupPresets.length}`}
                              </span>
                              {group.builtin === false && (
                                <span className="shrink-0 rounded bg-slate-100 px-1 text-[9.5px] text-slate-500">
                                  {isZh ? "自定义" : "custom"}
                                </span>
                              )}
                            </div>
                          )}
                          {!isRenaming && (
                            <div className="flex shrink-0 items-center gap-1.5 text-[10.5px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingToFamily(group.id);
                                  setNewPresetName("");
                                  setNewPresetNameEn("");
                                  setNewPresetHint("");
                                  setNewPresetHintEn("");
                                  setNewPresetTemplate("");
                                  setNewPresetTemplateEn("");
                                  setNewPresetError("");
                                  setConfirmDeleteGroupId(null);
                                }}
                                className="inline-flex items-center gap-0.5 text-blue-600 hover:underline"
                              >
                                <Plus className="h-3 w-3" />
                                {isZh ? "添加预设" : "Add preset"}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingGroupId(group.id);
                                  setRenamingGroupLabel(group.label);
                                }}
                                className="text-slate-600 hover:text-slate-900"
                              >
                                {isZh ? "重命名" : "Rename"}
                              </button>
                              {isConfirmingGroupDelete ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => deleteGroup(group.id)}
                                    className="font-semibold text-rose-600 hover:underline"
                                  >
                                    {groupPresets.length > 0
                                      ? isZh
                                        ? `确认删除（含 ${groupPresets.length} 套预设）`
                                        : `Confirm (removes ${groupPresets.length})`
                                      : isZh
                                        ? "确认删除分组"
                                        : "Confirm delete"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteGroupId(null)}
                                    className="text-slate-500 hover:underline"
                                  >
                                    {isZh ? "取消" : "Cancel"}
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteGroupId(group.id)}
                                  title={isZh ? "删除分组（连带该分组下的预设）" : "Delete group and its presets"}
                                  className="inline-flex items-center gap-0.5 text-slate-500 hover:text-rose-600"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  {isZh ? "删除分组" : "Delete"}
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {addingToFamily === group.id && (
                          <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-2">
                            <div className="mb-1 text-[10.5px] font-semibold text-blue-800">
                              {isZh ? `在「${group.label}」下添加预设` : `New preset in ${group.label}`}
                            </div>
                            <input
                              autoFocus
                              value={newPresetName}
                              onChange={(e) => {
                                setNewPresetName(e.target.value);
                                if (newPresetError) setNewPresetError("");
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  setAddingToFamily(null);
                                  setNewPresetError("");
                                }
                              }}
                              placeholder={isZh ? "中文名称（必填），如：极简交付" : "Chinese name (required)"}
                              className="mb-1.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none focus:border-blue-400"
                            />
                            <input
                              value={newPresetNameEn}
                              onChange={(e) => setNewPresetNameEn(e.target.value)}
                              placeholder={isZh ? "英文名称（选填），如：Minimal Delivery" : "English name (optional)"}
                              className="mb-1.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none focus:border-blue-400"
                            />
                            <input
                              value={newPresetHint}
                              onChange={(e) => setNewPresetHint(e.target.value)}
                              placeholder={isZh ? "作用提示（选填，仅界面显示，不发给模型）" : "Usage note (optional, UI only)"}
                              className="mb-1.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none focus:border-amber-400"
                            />
                            <input
                              value={newPresetHintEn}
                              onChange={(e) => setNewPresetHintEn(e.target.value)}
                              placeholder={isZh ? "英文作用提示（选填）" : "English usage note (optional)"}
                              className="mb-1.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none focus:border-amber-400"
                            />
                            <textarea
                              rows={3}
                              value={newPresetTemplate}
                              onChange={(e) => {
                                setNewPresetTemplate(e.target.value);
                                if (newPresetError) setNewPresetError("");
                              }}
                              placeholder={
                                isZh
                                  ? "中文提示词模板（必填，默认使用）"
                                  : "Chinese template text (required)"
                              }
                              className="w-full rounded-md border border-slate-200 bg-white p-2 text-[11px] leading-relaxed outline-none focus:border-blue-400"
                            />
                            <textarea
                              rows={3}
                              value={newPresetTemplateEn}
                              onChange={(e) => setNewPresetTemplateEn(e.target.value)}
                              placeholder={
                                isZh
                                  ? "英文提示词模板（选填，切到 EN 时使用）"
                                  : "English template text (optional, used in EN mode)"
                              }
                              className="mt-1.5 w-full rounded-md border border-slate-200 bg-white p-2 text-[11px] leading-relaxed outline-none focus:border-blue-400"
                            />
                            {newPresetError && <div className="mt-1 text-[10.5px] text-rose-600">{newPresetError}</div>}
                            <div className="mt-1.5 flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingToFamily(null);
                                  setNewPresetError("");
                                }}
                                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10.5px] text-slate-600 hover:bg-slate-50"
                              >
                                {isZh ? "取消" : "Cancel"}
                              </button>
                              <button
                                type="button"
                                onClick={() => submitNewPreset(group.id)}
                                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-blue-700"
                              >
                                <Check className="h-3 w-3" />
                                {isZh ? "保存预设" : "Save preset"}
                              </button>
                            </div>
                          </div>
                        )}

                        {groupPresets.length === 0 && addingToFamily !== group.id && (
                          <div className="rounded-lg border border-dashed border-slate-200 px-2 py-2 text-center text-[10.5px] text-slate-400">
                            {isZh ? "该分组还没有预设，点右上「添加预设」新建。" : "No presets in this group yet."}
                          </div>
                        )}

                        {groupPresets.map((item) => {
                          const isEditing = editingPresetId === item.id;
                          const isConfirmingDelete = confirmDeleteId === item.id;
                          const displayHint = getPresetHint(item, promptLang);
                          return (
                            <div key={item.id} className="rounded-lg border border-slate-100 bg-slate-50/70 p-2">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-800">
                                  {isEditing ? (
                                    <input
                                      autoFocus
                                      value={item.name}
                                      onChange={(e) => updatePreset(item.id, { name: e.target.value })}
                                      placeholder={isZh ? "中文名称" : "Chinese name"}
                                      className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold outline-none focus:border-blue-400"
                                    />
                                  ) : (
                                    <span className="truncate text-[11.5px]">{getPresetName(item, promptLang)}</span>
                                  )}
                                  {item.isDefault && (
                                    <span className="shrink-0 rounded bg-blue-100 px-1.5 py-0.5 text-[9.5px] text-blue-700">
                                      {promptLang === "en" ? "Default" : "默认"}
                                    </span>
                                  )}
                                  {item.builtin === false && (
                                    <span className="shrink-0 rounded bg-slate-100 px-1 text-[9.5px] text-slate-500">
                                      {promptLang === "en" ? "Custom" : "自定义"}
                                    </span>
                                  )}
                                  {!isEditing && item.templateEn?.trim() && (
                                    <span className="shrink-0 rounded bg-emerald-50 px-1 text-[9px] font-medium text-emerald-700">
                                      中/EN
                                    </span>
                                  )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5 text-[10.5px]">
                                  {!item.isDefault && !isEditing && (
                                    <button
                                      type="button"
                                      onClick={() => setDefaultPreset(item)}
                                      className="text-blue-600 hover:underline"
                                    >
                                      {isZh ? "设为默认" : "Set default"}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingPresetId(isEditing ? null : item.id);
                                      setConfirmDeleteId(null);
                                    }}
                                    className="text-slate-600 hover:text-slate-900"
                                  >
                                    {isEditing ? (isZh ? "完成" : "Done") : isZh ? "编辑" : "Edit"}
                                  </button>
                                  {isConfirmingDelete ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => deletePreset(item)}
                                        className="font-semibold text-rose-600 hover:underline"
                                      >
                                        {isZh ? "确认删除" : "Confirm"}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(null)}
                                        className="text-slate-500 hover:underline"
                                      >
                                        {isZh ? "取消" : "Cancel"}
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(item.id)}
                                      className="inline-flex items-center gap-0.5 text-slate-500 hover:text-rose-600"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      {isZh ? "删除" : "Delete"}
                                    </button>
                                  )}
                                </div>
                              </div>
                              {!isEditing && displayHint && (
                                <div className="mt-1 text-[10px] leading-relaxed text-amber-700/90">
                                  {promptLang === "en" ? `Note: ${displayHint}` : `作用提示：${displayHint}`}
                                </div>
                              )}
                              {isEditing && (
                                <div className="mt-1.5 space-y-1.5">
                                  <input
                                    value={item.nameEn || ""}
                                    onChange={(e) => updatePreset(item.id, { nameEn: e.target.value })}
                                    placeholder={isZh ? "英文名称（选填）" : "English name (optional)"}
                                    className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none focus:border-blue-400"
                                  />
                                  <input
                                    value={item.hint || ""}
                                    onChange={(e) => updatePreset(item.id, { hint: e.target.value })}
                                    placeholder={isZh ? "中文作用提示（仅界面显示，不发给模型）" : "Chinese usage note (UI only)"}
                                    className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-amber-400"
                                  />
                                  <input
                                    value={item.hintEn || ""}
                                    onChange={(e) => updatePreset(item.id, { hintEn: e.target.value })}
                                    placeholder={isZh ? "英文作用提示（选填，仅界面显示）" : "English usage note (UI only)"}
                                    className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-amber-400"
                                  />
                                  <textarea
                                    rows={4}
                                    value={item.template}
                                    onChange={(e) => updatePreset(item.id, { template: e.target.value })}
                                    placeholder={isZh ? "中文提示词模板（默认）" : "Chinese template (default)"}
                                    className="w-full rounded-lg border border-slate-200 bg-white p-2 text-[11px] leading-relaxed outline-none focus:border-blue-400"
                                  />
                                  <textarea
                                    rows={4}
                                    value={item.templateEn || ""}
                                    onChange={(e) => updatePreset(item.id, { templateEn: e.target.value })}
                                    placeholder={isZh ? "英文提示词模板（EN 模式）" : "English template (EN mode)"}
                                    className="w-full rounded-lg border border-slate-200 bg-white p-2 text-[11px] leading-relaxed outline-none focus:border-blue-400"
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
                {groups.length === 0 && (
                  <div className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-[11px] text-slate-400">
                    {isZh ? "还没有任何预设分组，点上方「新建分组」开始。" : "No groups yet — create one above."}
                  </div>
                )}
                {onOpenConfigDrawer && (
                  <div className="mt-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenConfigDrawer();
                      }}
                      className="text-[10.5px] font-medium text-slate-500 hover:text-slate-800 hover:underline"
                    >
                      {isZh ? "需要多模型防封安检配置？打开检验中心 →" : "Safeguard settings →"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface SafeguardInterceptModalProps {
  scan: SafeguardScanResult | null;
  isZh: boolean;
  targetFamilyLabel?: string;
  onClose: () => void;
  onApplySanitized: (cleanText: string, dropRiskyAttachments: boolean) => void;
  onForceSend: () => void;
  onRerouteNonClaude?: () => void;
  onAddWhitelist?: (word: string) => void;
  onAddWhitelistBatch?: (words: string[]) => void;
}

const ACTION_BADGE_MAP: Record<SafeguardAction, { label: string; cls: string }> = {
  block: { label: "强拦", cls: "bg-red-100 text-red-700 border-red-200" },
  warn: { label: "警示", cls: "bg-amber-100 text-amber-800 border-amber-200" },
  sanitize: { label: "脱敏", cls: "bg-sky-100 text-sky-700 border-sky-200" },
};

/** 渲染带命中高亮的原文片段预览（同时标记零宽隐形字符） */
function HighlightedPreviewText({ text, tokens }: { text: string; tokens: string[] }) {
  const safeText = text.replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, (ch) => {
    return `[ZW:${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}]`;
  });
  const escapedTokens = Array.from(
    new Set(
      tokens
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && !t.startsWith("共 ") && !t.startsWith("当前工作区")),
    ),
  )
    .sort((a, b) => b.length - a.length)
    .slice(0, 20)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

  if (escapedTokens.length === 0) {
    return <span className="whitespace-pre-wrap break-words">{safeText}</span>;
  }

  const rx = new RegExp(`(\\[ZW:[0-9A-F]{4}\\]|${escapedTokens.join("|")})`, "gi");
  const parts = safeText.split(rx);
  return (
    <span className="whitespace-pre-wrap break-words">
      {parts.map((part, i) => {
        if (!part) return null;
        if (/^\[ZW:[0-9A-F]{4}\]$/.test(part)) {
          return (
            <mark key={i} className="rounded bg-fuchsia-200/80 px-0.5 font-mono text-[10px] text-fuchsia-950">
              {part}
            </mark>
          );
        }
        const matched = escapedTokens.some((tok) => new RegExp(`^${tok}$`, "i").test(part));
        if (matched) {
          return (
            <mark key={i} className="rounded bg-red-200/80 px-0.5 font-semibold text-red-950">
              {part}
            </mark>
          );
        }
        return <React.Fragment key={i}>{part}</React.Fragment>;
      })}
    </span>
  );
}

export function SafeguardInterceptModal({
  scan,
  isZh,
  targetFamilyLabel,
  onClose,
  onApplySanitized,
  onForceSend,
  onRerouteNonClaude,
  onAddWhitelist,
  onAddWhitelistBatch,
}: SafeguardInterceptModalProps) {
  const [selectedHitKeys, setSelectedHitKeys] = useState<Set<string>>(() => new Set());
  const scanKey = useMemo(() => {
    if (!scan) return "";
    return [
      scan.hits.map((h, i) => `${h.dimId}:${i}:${h.matchedText}`).join("|"),
      scan.riskyAttachments.map((a) => a.name).join("|"),
      scan.hasCritical ? "1" : "0",
    ].join("::");
  }, [scan]);

  useEffect(() => {
    setSelectedHitKeys(new Set());
  }, [scanKey]);

  if (!scan) return null;
  const isBlocked = scan.level === "block";
  const highlightTokens = scan.hits.map((h) => h.matchedText);
  const whitelistState = getBatchWhitelistState(scan);
  const hasWhitelistHandler = Boolean(onAddWhitelistBatch || onAddWhitelist);

  const hitItems = scan.hits.map((h, i) => ({
    key: `${h.dimId}:${i}:${h.matchedText}`,
    hit: h,
    word: h.matchedText.trim(),
    canWhitelist: hasWhitelistHandler && isHitWhitelistable(h) && h.matchedText.trim().length > 0,
  }));
  const whitelistableItems = hitItems.filter((it) => it.canWhitelist);
  const selectedWords = Array.from(
    new Set(
      whitelistableItems
        .filter((it) => selectedHitKeys.has(it.key))
        .map((it) => it.word),
    ),
  );
  const allWhitelistableSelected =
    whitelistableItems.length > 0 &&
    whitelistableItems.every((it) => selectedHitKeys.has(it.key));

  const toggleHitSelection = (key: string) => {
    setSelectedHitKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const canBatchWhitelist = hasWhitelistHandler && selectedWords.length > 0;
  const showLockedIcon = whitelistableItems.length === 0;
  const batchWhitelistTooltip = isZh
    ? !hasWhitelistHandler
      ? "当前入口暂不支持直接写入白名单"
      : whitelistableItems.length === 0
        ? whitelistState.reason
        : "请先在上方勾选要豁免的规则词条（支持多选）"
    : !hasWhitelistHandler
      ? "Whitelist editing is unavailable here"
      : whitelistableItems.length === 0
        ? whitelistState.lockedCodes.length > 0 || scan.hasCritical
          ? "Contains locked redline rule(s) that cannot be whitelisted"
          : scan.riskyAttachments.length > 0
            ? "Contains risky attachment(s) that cannot be whitelisted"
            : "No whitelistable terms in current scan"
        : "Select one or more rule hits above first";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-red-200 bg-white shadow-2xl">
        <div
          className={`flex items-center justify-between px-4 py-3 ${
            isBlocked ? "bg-red-600 text-white" : "bg-amber-500 text-white"
          }`}
        >
          <div className="flex items-center gap-2 text-[13.5px] font-bold">
            <ShieldAlert className="h-4 w-4" />
            <span>
              {isBlocked
                ? isZh
                  ? `${targetFamilyLabel ? `${targetFamilyLabel} · ` : ""}多模型防封安检已拦截高危输入`
                  : `${targetFamilyLabel ? `${targetFamilyLabel} · ` : ""}Safeguard Blocked High-Risk Input`
                : isZh
                  ? `${targetFamilyLabel ? `${targetFamilyLabel} · ` : ""}多模型防封安检风险提醒`
                  : `${targetFamilyLabel ? `${targetFamilyLabel} · ` : ""}Safeguard Warning`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-black/20 px-2 py-0.5 font-mono text-[11px]">
              风险分 {scan.score}/100
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label={isZh ? "关闭拦截" : "Close"}
              className="inline-flex items-center gap-1 rounded-lg bg-black/20 px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-black/30"
            >
              <X className="h-3.5 w-3.5" />
              <span>{isZh ? "关闭拦截" : "Close"}</span>
            </button>
          </div>
        </div>

        <div className="max-h-[65vh] space-y-3 overflow-y-auto p-4 text-[12px]">
          {scan.watermarkCount > 0 && (
            <div className="rounded-xl border border-fuchsia-200 bg-fuchsia-50/70 p-2.5 text-fuchsia-950">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                <span>🔍 检测到 {scan.watermarkCount} 个隐形零宽水印字符</span>
                <span className="font-mono text-[10px] opacity-85">E1 自动净化目标</span>
              </div>
              {scan.watermarkDetails.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {scan.watermarkDetails.map((d) => (
                    <span
                      key={d.code}
                      className="rounded border border-fuchsia-200 bg-white/80 px-1.5 py-0.5 font-mono text-[10px] text-fuchsia-900"
                    >
                      {d.code} {d.label} ×{d.count}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {scan.hits.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2 font-semibold text-slate-500">
                  <span>
                    {isZh ? `命中 ${scan.hits.length} 项安检规则：` : `${scan.hits.length} rule hit(s):`}
                  </span>
                  {selectedWords.length > 0 && (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                      {isZh ? `已选 ${selectedWords.length} 项` : `${selectedWords.length} selected`}
                    </span>
                  )}
                </div>
                {whitelistableItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (allWhitelistableSelected) {
                        setSelectedHitKeys(new Set());
                      } else {
                        setSelectedHitKeys(new Set(whitelistableItems.map((it) => it.key)));
                      }
                    }}
                    className="text-[10.5px] font-medium text-emerald-700 hover:text-emerald-900 hover:underline"
                  >
                    {allWhitelistableSelected
                      ? isZh ? "取消全选" : "Clear all"
                      : isZh ? "全选可豁免项" : "Select all"}
                  </button>
                )}
              </div>
              {hitItems.map(({ key, hit: h, canWhitelist }) => {
                const isSelected = canWhitelist && selectedHitKeys.has(key);
                const showSingleWhitelist = Boolean(onAddWhitelist) && isHitWhitelistable(h);
                return (
                  <div
                    key={key}
                    className={`rounded-xl border p-2.5 transition-shadow ${
                      h.severity === "block"
                        ? "border-red-200 bg-red-50/80 text-red-950"
                        : h.severity === "warn"
                          ? "border-amber-200 bg-amber-50/80 text-amber-950"
                          : "border-sky-200 bg-sky-50/80 text-sky-950"
                    } ${isSelected ? "ring-2 ring-emerald-400/75" : ""}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-bold">
                      <label
                        className={`flex items-center gap-1.5 ${
                          canWhitelist ? "cursor-pointer select-none" : "cursor-not-allowed"
                        }`}
                        title={
                          canWhitelist
                            ? isZh
                              ? "勾选后可点击底部「加入合法技术白名单」"
                              : "Select to add to tech whitelist"
                            : isZh
                              ? "该项不可加入合法技术白名单"
                              : "Cannot be whitelisted"
                        }
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={!canWhitelist}
                          onChange={() => {
                            if (canWhitelist) toggleHitSelection(key);
                          }}
                          className="h-3.5 w-3.5 shrink-0 accent-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
                        />
                        <span>{h.label}</span>
                        {h.criticalNoWhitelist && (
                          <span
                            title="高危核心红线，不受技术白名单豁免"
                            className="inline-flex items-center gap-0.5 rounded bg-red-600/15 px-1 py-0.5 text-[9.5px] font-semibold text-red-800"
                          >
                            <Lock className="h-2.5 w-2.5" />
                            锁死
                          </span>
                        )}
                      </label>
                      <div className="flex items-center gap-1">
                        <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px]">
                          {h.matchedText}
                        </span>
                        {typeof h.replacement === "string" && (
                          <span className="font-mono text-[10px] opacity-80">
                            → {h.replacement || "(清除)"}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-1 flex items-end justify-between gap-2 pl-5">
                      <div className="text-[11px] opacity-85">{h.hint}</div>
                      {showSingleWhitelist && (
                        <button
                          type="button"
                          onClick={() => onAddWhitelist?.(h.matchedText)}
                          className="shrink-0 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 hover:bg-emerald-100"
                        >
                          + 白名单
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {scan.riskyAttachments.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-2.5">
              <div className="mb-1 text-[11px] font-bold text-red-800">
                {isZh ? "高危附件拦截（建议移除）：" : "Risky Attachments:"}
              </div>
              {scan.riskyAttachments.map((a, i) => (
                <div key={i} className="text-[11px] text-red-900">
                  • <span className="font-mono font-semibold">{a.name}</span> — {a.reason}
                </div>
              ))}
            </div>
          )}

          {scan.originalText.trim() && (
            <div className="rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="mb-1 text-[10.5px] font-semibold text-slate-500">
                {isZh ? "原文命中高亮预览：" : "Highlighted Original:"}
              </div>
              <div className="max-h-24 overflow-y-auto font-mono text-[11px] leading-relaxed text-slate-700">
                <HighlightedPreviewText text={scan.originalText} tokens={highlightTokens} />
              </div>
            </div>
          )}

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5">
            <div className="mb-1 text-[10.5px] font-semibold text-emerald-800">
              {isZh ? "一键净化脱敏预览（已清洗零宽水印、时间指纹与高敏词）：" : "Sanitized Preview:"}
            </div>
            <div className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] text-slate-800">
              {scan.sanitizedText || "（净化后为空，请改写需求）"}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-600 hover:bg-slate-100"
            >
              {isZh ? "返回修改" : "Edit Input"}
            </button>
            <span
              className={`group relative inline-flex ${canBatchWhitelist ? "" : "cursor-not-allowed"}`}
            >
              <button
                type="button"
                disabled={!canBatchWhitelist}
                onClick={() => {
                  if (!canBatchWhitelist) return;
                  if (onAddWhitelistBatch) {
                    onAddWhitelistBatch(selectedWords);
                  } else if (onAddWhitelist) {
                    selectedWords.forEach((w) => onAddWhitelist(w));
                  }
                  setSelectedHitKeys(new Set());
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                  canBatchWhitelist
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    : "pointer-events-none border-slate-200 bg-slate-100 text-slate-400"
                }`}
              >
                {showLockedIcon && <Lock className="h-3 w-3 shrink-0" />}
                <span>
                  {selectedWords.length > 0
                    ? isZh
                      ? `加入合法技术白名单 (${selectedWords.length})`
                      : `Add to Tech Whitelist (${selectedWords.length})`
                    : isZh
                      ? "加入合法技术白名单"
                      : "Add to Tech Whitelist"}
                </span>
              </button>
              {!canBatchWhitelist && (
                <span
                  role="tooltip"
                  className="pointer-events-none invisible absolute bottom-full left-0 z-20 mb-2 w-max max-w-[280px] rounded-lg bg-slate-800 px-2.5 py-1.5 text-[10.5px] font-normal leading-snug text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:visible group-hover:opacity-100"
                >
                  {batchWhitelistTooltip}
                </span>
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {onRerouteNonClaude && (
              <button
                type="button"
                onClick={onRerouteNonClaude}
                className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11.5px] font-semibold text-sky-800 hover:bg-sky-100"
              >
                {isZh ? "⇄ 切换其他模型通道" : "Switch Model"}
              </button>
            )}
            <button
              type="button"
              onClick={() => onApplySanitized(scan.sanitizedText, scan.riskyAttachments.length > 0)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11.5px] font-semibold text-white hover:bg-emerald-700"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{isZh ? "一键净化脱敏并填入" : "Sanitize & Fill"}</span>
            </button>
            {!isBlocked && !scan.hasCritical && (
              <button
                type="button"
                onClick={onForceSend}
                className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800"
              >
                {isZh ? "仍要发送" : "Send Anyway"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface SafeguardConfigDrawerProps {
  open: boolean;
  onClose: () => void;
  isZh: boolean;
  config: SafeguardConfig;
  onConfigChange: (next: SafeguardConfig) => void;
  workspaceRoot?: { name: string; path: string } | null;
}

export function SafeguardConfigDrawer({
  open,
  onClose,
  isZh,
  config,
  onConfigChange,
  workspaceRoot = null,
}: SafeguardConfigDrawerProps) {
  const [tab, setTab] = useState<"safeguard" | "payment" | "network" | "audit">("safeguard");
  const [policyTab, setPolicyTab] = useState<SafeguardProviderFamily>("general");
  const [newPolicyHighlight, setNewPolicyHighlight] = useState("");
  const [newPolicyWordDim, setNewPolicyWordDim] = useState<SafeguardDimId>("B2_POLICY_FIN");
  const [newPolicyWordText, setNewPolicyWordText] = useState("");
  const [newPolicyWordRep, setNewPolicyWordRep] = useState("[已脱敏]");
  const [expandedDomains, setExpandedDomains] = useState<Record<SafeguardDomainId, boolean>>({
    A: true,
    B: true,
    C: true,
    D: true,
    E: true,
  });
  const [wordBankOpen, setWordBankOpen] = useState(true);
  const [wordFilterDim, setWordFilterDim] = useState<"ALL" | SafeguardDimId>("ALL");
  const [wordSearch, setWordSearch] = useState("");
  const [newWordDim, setNewWordDim] = useState<SafeguardDimId>("B1_LEGAL");
  const [newWordText, setNewWordText] = useState("");
  const [newWordRep, setNewWordRep] = useState("[已脱敏]");
  const [editingWordId, setEditingWordId] = useState<string | null>(null);
  const [editingWordRep, setEditingWordRep] = useState("");
  const [whitelistInput, setWhitelistInput] = useState("");
  const [taintedInput, setTaintedInput] = useState("");
  const [showCleanupSteps, setShowCleanupSteps] = useState(false);
  const [copiedCleanup, setCopiedCleanup] = useState(false);
  const [copiedSteps, setCopiedSteps] = useState(false);
  const [auditLogs, setAuditLogs] = useState<SafeguardAuditEntry[]>(() => loadSafeguardAuditLog());

  if (!open) return null;

  const updateCfg = (patch: Partial<SafeguardConfig>) => {
    const next = { ...config, ...patch };
    onConfigChange(next);
    saveSafeguardConfig(next);
  };

  const effectiveWords = getEffectiveWordBank(config);
  const filteredWords = effectiveWords.filter((w) => {
    if (wordFilterDim !== "ALL" && w.dimId !== wordFilterDim) return false;
    const q = wordSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      w.word.toLowerCase().includes(q) ||
      w.replacement.toLowerCase().includes(q) ||
      getDimensionDef(w.dimId).label.toLowerCase().includes(q)
    );
  });

  const activeWordCountsByDim = new Map<SafeguardDimId, number>();
  for (const w of effectiveWords) {
    activeWordCountsByDim.set(w.dimId, (activeWordCountsByDim.get(w.dimId) ?? 0) + 1);
  }

  const workspaceTaintedNow = isWorkspaceTainted(config, workspaceRoot);
  const workspaceKey = workspaceRoot?.name?.trim() || workspaceRoot?.path?.trim() || "";
  const workspaceMatchedInList =
    Boolean(workspaceRoot) &&
    config.taintedProjects.some((p) => {
      const clean = p.trim().toLowerCase();
      if (!clean) return false;
      const target = `${workspaceRoot?.name || ""} ${workspaceRoot?.path || ""}`.toLowerCase();
      return target.includes(clean);
    });

  const handleToggleCurrentWorkspaceTainted = () => {
    if (workspaceRoot && workspaceKey) {
      if (workspaceMatchedInList || config.taintedWorkspaceFlag) {
        const nextList = config.taintedProjects.filter((p) => {
          const clean = p.trim().toLowerCase();
          const target = `${workspaceRoot.name} ${workspaceRoot.path}`.toLowerCase();
          return !(clean && target.includes(clean));
        });
        updateCfg({ taintedProjects: nextList, taintedWorkspaceFlag: false });
      } else {
        updateCfg({
          taintedProjects: Array.from(new Set([...config.taintedProjects, workspaceKey])),
        });
      }
      return;
    }
    updateCfg({ taintedWorkspaceFlag: !config.taintedWorkspaceFlag });
  };

  const handleAddWord = () => {
    const word = newWordText.trim();
    if (!word) return;
    const entry: SafeguardWordEntry = {
      id: `cw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      dimId: newWordDim,
      word,
      replacement: newWordRep,
      builtin: false,
    };
    updateCfg({
      customWords: [entry, ...(config.customWords || [])],
    });
    setNewWordText("");
  };

  const handleSaveWordReplacement = (entry: SafeguardWordEntry) => {
    if (entry.builtin) {
      updateCfg({
        wordReplacements: {
          ...(config.wordReplacements || {}),
          [entry.id]: editingWordRep,
        },
      });
    } else {
      updateCfg({
        customWords: (config.customWords || []).map((w) =>
          w.id === entry.id ? { ...w, replacement: editingWordRep } : w,
        ),
      });
    }
    setEditingWordId(null);
  };

  const handleDeleteWord = (entry: SafeguardWordEntry) => {
    if (entry.builtin) {
      updateCfg({
        disabledBuiltinWordIds: Array.from(new Set([...(config.disabledBuiltinWordIds || []), entry.id])),
      });
    } else {
      updateCfg({
        customWords: (config.customWords || []).filter((w) => w.id !== entry.id),
      });
    }
  };

  const disabledBuiltinCount = (config.disabledBuiltinWordIds || []).length;
  const overrideCount = Object.keys(config.wordReplacements || {}).length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-[680px] flex-col border-l border-slate-200 bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2 text-[13.5px] font-bold text-slate-900">
            <Shield className="h-4 w-4 text-emerald-600" />
            <span>{isZh ? "检验中心 · 13维安检 / 支付体检 / 网络环境 / 审计" : "Inspection Hub"}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid shrink-0 grid-cols-4 gap-1 border-b border-slate-100 bg-slate-50 px-3 py-2 text-[11px] font-medium">
          {[
            { id: "safeguard", label: isZh ? "🛡 13维安检" : "🛡 Safeguard" },
            { id: "payment", label: isZh ? "💳 支付体检" : "💳 Payment" },
            { id: "network", label: isZh ? "🌐 网络环境" : "🌐 Network" },
            { id: "audit", label: isZh ? "📋 审计日志" : "📋 Audit" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id as typeof tab);
                if (t.id === "audit") setAuditLogs(loadSafeguardAuditLog());
              }}
              className={`rounded-lg py-1.5 transition ${
                tab === t.id
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "text-slate-600 hover:bg-white hover:text-slate-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-[11.5px]">
          {tab === "safeguard" && (
            <>
              {/* 总开关、适用范围与自动剥离快捷选项 */}
              <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-emerald-950">发送前多模型通用安检（13维 · 含密码学研究强封）</div>
                    <div className="text-[10.5px] text-emerald-800">
                      默认覆盖通用 / DeepSeek / GPT Codex / Claude Code / Gemini / X grok，拦截高危内容、密码学研究、模型蒸馏、水印与染毒传染
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.enabled}
                    onChange={(e) => updateCfg({ enabled: e.target.checked })}
                    className="h-4 w-4 shrink-0 accent-emerald-600"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-emerald-200/70 pt-2 text-[10.5px] text-emerald-900">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={config.autoStripWatermarks}
                        onChange={(e) => updateCfg({ autoStripWatermarks: e.target.checked })}
                        className="h-3.5 w-3.5 accent-emerald-600"
                      />
                      <span>自动剥离 E1 零宽水印</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={config.autoStripTimeFingerprint}
                        onChange={(e) => updateCfg({ autoStripTimeFingerprint: e.target.checked })}
                        className="h-3.5 w-3.5 accent-emerald-600"
                      />
                      <span>自动脱敏 D3 时间/中文格式</span>
                    </label>
                  </div>
                  <select
                    value={config.applyScope}
                    onChange={(e) => updateCfg({ applyScope: e.target.value as SafeguardApplyScope })}
                    aria-label="安检适用模型范围"
                    className="rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-emerald-900 outline-none"
                  >
                    <option value="all">适用：全部模型（推荐）</option>
                    <option value="claude_only">仅 Claude Code</option>
                  </select>
                </div>
              </div>

              {/* 六大模型族独立 Tab：各官方限制要点（可编辑） + 对应安检维度 + 专属违禁词 */}
              {(() => {
                const activePolicy =
                  SAFEGUARD_PROVIDER_POLICIES.find((p) => p.family === policyTab) || SAFEGUARD_PROVIDER_POLICIES[0];
                const { builtinActive, added, disabled, note } = getEffectiveProviderHighlights(activePolicy, config);
                const totalHighlights = builtinActive.length + added.length;
                const providerWords = effectiveWords.filter((w) => {
                  if (policyTab === "general") {
                    return !w.builtin && (!w.providers || w.providers.length === 0 || w.providers.includes("general"));
                  }
                  return !w.builtin && Array.isArray(w.providers) && w.providers.includes(policyTab);
                });
                const updatePolicyOverride = (patch: {
                  addedHighlights?: string[];
                  disabledHighlights?: string[];
                  note?: string;
                }) => {
                  const cur = config.providerPolicyOverrides?.[activePolicy.family] || {
                    addedHighlights: [],
                    disabledHighlights: [],
                  };
                  updateCfg({
                    providerPolicyOverrides: {
                      ...(config.providerPolicyOverrides || {}),
                      [activePolicy.family]: {
                        addedHighlights: patch.addedHighlights ?? cur.addedHighlights ?? [],
                        disabledHighlights: patch.disabledHighlights ?? cur.disabledHighlights ?? [],
                        note: patch.note ?? cur.note,
                      },
                    },
                  });
                };
                const handleAddHighlight = () => {
                  const text = newPolicyHighlight.trim();
                  if (!text) return;
                  if (added.includes(text) || builtinActive.includes(text)) {
                    setNewPolicyHighlight("");
                    return;
                  }
                  updatePolicyOverride({ addedHighlights: [...added, text] });
                  setNewPolicyHighlight("");
                };
                const handleAddProviderWord = () => {
                  const word = newPolicyWordText.trim();
                  if (!word) return;
                  const entry: SafeguardWordEntry = {
                    id: `cw_${activePolicy.family}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                    dimId: newPolicyWordDim,
                    word,
                    replacement: newPolicyWordRep,
                    builtin: false,
                    providers: activePolicy.family === "general" ? undefined : [activePolicy.family],
                  };
                  updateCfg({
                    customWords: [entry, ...(config.customWords || [])],
                  });
                  setNewPolicyWordText("");
                };

                return (
                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/90 px-3 py-2">
                      <span className="text-[11px] font-semibold text-slate-800">
                        {isZh ? "六大官方政策与对应安检（按官方独立管理）" : "Official Provider Policies & Rules"}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {isZh ? "增删要点 / 专属词即时落盘生效" : "Auto-saved per provider"}
                      </span>
                    </div>

                    {/* 六个官方独立 Tab 栏 */}
                    <div className="flex flex-wrap gap-1 border-b border-slate-100 bg-slate-50/50 px-2.5 py-2">
                      {SAFEGUARD_PROVIDER_POLICIES.map((pol) => {
                        const eff = getEffectiveProviderHighlights(pol, config);
                        const customWordCnt = (config.customWords || []).filter((w) =>
                          pol.family === "general"
                            ? !w.providers || w.providers.length === 0 || w.providers.includes("general")
                            : Array.isArray(w.providers) && w.providers.includes(pol.family),
                        ).length;
                        const active = policyTab === pol.family;
                        return (
                          <button
                            key={pol.family}
                            type="button"
                            onClick={() => {
                              setPolicyTab(pol.family);
                              setNewPolicyHighlight("");
                              setNewPolicyWordText("");
                              setNewPolicyWordDim(pol.relatedDimIds[0] || "B2_POLICY_FIN");
                            }}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10.5px] font-medium transition ${
                              active
                                ? "border-slate-900 bg-slate-900 text-white shadow-2xs"
                                : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900"
                            }`}
                          >
                            <span>{isZh ? pol.label : pol.labelEn}</span>
                            <span
                              className={`rounded-full px-1 font-mono text-[9px] ${
                                active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
                              }`}
                            >
                              {eff.builtinActive.length + eff.added.length}
                              {customWordCnt > 0 ? `+${customWordCnt}` : ""}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* 当前官方 Tab 内容 */}
                    <div className="space-y-3 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[12px] font-bold text-slate-900">
                            <span>{isZh ? activePolicy.label : activePolicy.labelEn}</span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-600">
                              {totalHighlights} 条红线
                            </span>
                            {activePolicy.family === "general" && (
                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-700">
                                全局默认生效
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 font-mono text-[9.5px] text-slate-400">
                            {activePolicy.officialDocHint}
                          </div>
                        </div>
                        {(disabled.length > 0 || added.length > 0 || note) && (
                          <button
                            type="button"
                            onClick={() =>
                              updatePolicyOverride({
                                addedHighlights: [],
                                disabledHighlights: [],
                                note: "",
                              })
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-blue-600 hover:bg-blue-50"
                          >
                            <RotateCcw className="h-2.5 w-2.5" />
                            {isZh ? "恢复该官方默认" : "Reset"}
                          </button>
                        )}
                      </div>

                      {/* 1. 官方限制 / 违禁要点列表（可增删） */}
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold text-slate-600">
                          {isZh ? "限制 / 封禁要点（可逐条增删管理）" : "Policy Restrictions"}
                        </div>
                        <div className="space-y-1">
                          {builtinActive.map((item) => (
                            <div
                              key={`b_${item}`}
                              className="flex items-start justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-1.5 text-[10.5px] text-slate-700"
                            >
                              <span className="leading-snug">• {item}</span>
                              <button
                                type="button"
                                title={isZh ? "移除该条" : "Hide item"}
                                onClick={() =>
                                  updatePolicyOverride({
                                    disabledHighlights: Array.from(new Set([...disabled, item])),
                                  })
                                }
                                className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-rose-600"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          ))}
                          {added.map((item) => (
                            <div
                              key={`a_${item}`}
                              className="flex items-start justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-2.5 py-1.5 text-[10.5px] text-blue-900"
                            >
                              <span className="leading-snug">
                                <span className="mr-1 rounded bg-blue-100 px-1 text-[9px] font-semibold text-blue-700">
                                  自定义
                                </span>
                                {item}
                              </span>
                              <button
                                type="button"
                                title={isZh ? "删除该自定义要点" : "Delete"}
                                onClick={() =>
                                  updatePolicyOverride({
                                    addedHighlights: added.filter((x) => x !== item),
                                  })
                                }
                                className="shrink-0 rounded p-0.5 text-blue-400 hover:bg-blue-100 hover:text-rose-600"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          ))}
                          {totalHighlights === 0 && (
                            <div className="rounded-lg border border-dashed border-slate-200 py-2.5 text-center text-[10px] text-slate-400">
                              {isZh ? "暂无条目，可在下方新增或点「恢复该官方默认」" : "No items yet"}
                            </div>
                          )}
                        </div>
                        <div className="flex gap-1.5 pt-0.5">
                          <input
                            type="text"
                            value={newPolicyHighlight}
                            onChange={(e) => setNewPolicyHighlight(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleAddHighlight();
                            }}
                            placeholder={
                              isZh
                                ? `为 ${activePolicy.label} 新增一条限制 / 违禁要点…`
                                : `Add restriction for ${activePolicy.labelEn}…`
                            }
                            className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10.5px] outline-none focus:border-blue-400"
                          />
                          <button
                            type="button"
                            onClick={handleAddHighlight}
                            className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-slate-900 px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-slate-800"
                          >
                            <Plus className="h-3 w-3" />
                            {isZh ? "新增要点" : "Add"}
                          </button>
                        </div>
                      </div>

                      {/* 2. 该官方对应的安检维度（直连启停与动作） */}
                      <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
                        <div className="text-[10px] font-semibold text-slate-600">
                          {isZh ? `${activePolicy.label} 对应的核心安检维度（可直接启停与调策略）` : "Linked Safeguard Dimensions"}
                        </div>
                        <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/40 px-2">
                          {activePolicy.relatedDimIds.map((dimId) => {
                            const d = getDimensionDef(dimId);
                            const action = getEffectiveAction(d.id, config);
                            const badge = ACTION_BADGE_MAP[action];
                            const wordCount = activeWordCountsByDim.get(d.id) ?? 0;
                            return (
                              <div key={d.id} className="flex items-center justify-between gap-2 py-1.5">
                                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                                  <span className="truncate text-[10.5px] font-medium text-slate-800">{d.label}</span>
                                  <span className={`rounded border px-1 text-[8.5px] font-bold ${badge.cls}`}>
                                    {badge.label}
                                  </span>
                                  {d.criticalNoWhitelist && (
                                    <span className="inline-flex items-center gap-0.5 rounded bg-red-100 px-1 text-[8.5px] font-semibold text-red-700">
                                      <Lock className="h-2 w-2" />
                                      强封
                                    </span>
                                  )}
                                  {wordCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setWordBankOpen(true);
                                        setWordFilterDim(d.id);
                                      }}
                                      className="rounded bg-white px-1 font-mono text-[8.5px] text-slate-500 ring-1 ring-slate-200 hover:text-blue-700"
                                    >
                                      词库:{wordCount}
                                    </button>
                                  )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <select
                                    value={action}
                                    onChange={(e) =>
                                      updateCfg({
                                        dimActions: {
                                          ...config.dimActions,
                                          [d.id]: e.target.value as SafeguardAction,
                                        },
                                      })
                                    }
                                    aria-label={`${activePolicy.label} ${d.shortCode} 动作模式`}
                                    className="rounded border border-slate-200 bg-white px-1 py-0.5 text-[9.5px] text-slate-700 outline-none"
                                  >
                                    <option value="block">强拦</option>
                                    <option value="sanitize">脱敏</option>
                                    <option value="warn">警示</option>
                                  </select>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(config.dimEnabled[d.id])}
                                    onChange={(e) =>
                                      updateCfg({
                                        dimEnabled: { ...config.dimEnabled, [d.id]: e.target.checked },
                                      })
                                    }
                                    className="h-3.5 w-3.5 accent-slate-900"
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* 3. 该官方专属违禁词（真实生效于对应模型的发送前安检） */}
                      <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="font-semibold text-slate-600">
                            {activePolicy.family === "general"
                              ? "全局自定义违禁词（对全部模型生效）"
                              : `${activePolicy.label} 专属违禁词（仅切换至 ${activePolicy.label} 时拦截）`}
                          </span>
                          <span className="font-mono text-slate-400">{providerWords.length} 条</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <select
                            value={newPolicyWordDim}
                            onChange={(e) => setNewPolicyWordDim(e.target.value as SafeguardDimId)}
                            className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[10px] text-slate-700"
                          >
                            {SAFEGUARD_DIMENSIONS.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.shortCode} · {d.group}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={newPolicyWordText}
                            onChange={(e) => setNewPolicyWordText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleAddProviderWord();
                            }}
                            placeholder={isZh ? "新增触发词…" : "Trigger keyword…"}
                            className="min-w-[110px] flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] outline-none focus:border-blue-400"
                          />
                          <input
                            type="text"
                            value={newPolicyWordRep}
                            onChange={(e) => setNewPolicyWordRep(e.target.value)}
                            placeholder="替换为…"
                            className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[10px] outline-none focus:border-blue-400"
                          />
                          <button
                            type="button"
                            onClick={handleAddProviderWord}
                            className="inline-flex items-center gap-0.5 rounded-md bg-slate-900 px-2 py-1 text-[10px] font-medium text-white hover:bg-slate-800"
                          >
                            <Plus className="h-3 w-3" />
                            {isZh ? "添加" : "Add"}
                          </button>
                        </div>
                        {providerWords.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {providerWords.map((w) => (
                              <span
                                key={w.id}
                                className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] text-blue-900"
                              >
                                <span className="font-mono text-[8.5px] font-bold text-blue-600">
                                  {getDimensionDef(w.dimId).shortCode}
                                </span>
                                <span>{w.word}</span>
                                <span className="text-blue-400">→ {w.replacement || "清除"}</span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteWord(w)}
                                  className="text-blue-400 hover:text-rose-600"
                                >
                                  <X className="h-2.5 w-2.5" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* A–E 五大领域折叠分组 + 单维动作模式 */}
              <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                  <span>五大领域 · 13 维全域防封规则</span>
                  <button
                    type="button"
                    onClick={() => {
                      const def = defaultSafeguardConfig();
                      onConfigChange(def);
                      saveSafeguardConfig(def);
                    }}
                    className="inline-flex items-center gap-1 text-[10.5px] text-blue-600 hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" />
                    恢复全部默认
                  </button>
                </div>

                {SAFEGUARD_DOMAINS.map((domain) => {
                  const dims = domain.dimIds.map((id) => getDimensionDef(id));
                  const enabledCount = dims.filter((d) => config.dimEnabled[d.id]).length;
                  const isOpen = expandedDomains[domain.id];
                  return (
                    <div
                      key={domain.id}
                      className={`overflow-hidden rounded-lg border ${
                        domain.id === "E" ? "border-red-200 bg-red-50/25" : "border-slate-200"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDomains((prev) => ({ ...prev, [domain.id]: !prev[domain.id] }))
                        }
                        className={`flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-[11px] font-semibold transition ${
                          domain.id === "E"
                            ? "bg-red-50/70 text-red-900 hover:bg-red-50"
                            : "bg-slate-50/90 text-slate-800 hover:bg-slate-100/80"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
                          )}
                          <span className="truncate">{domain.name}</span>
                        </span>
                        <span className="shrink-0 rounded-full bg-white/80 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-slate-600">
                          {enabledCount}/{dims.length}
                        </span>
                      </button>

                      {isOpen && (
                        <div className="divide-y divide-slate-100 px-2 py-1">
                          {dims.map((d) => {
                            const action = getEffectiveAction(d.id, config);
                            const badge = ACTION_BADGE_MAP[action];
                            const wordCount = activeWordCountsByDim.get(d.id) ?? 0;
                            return (
                              <div key={d.id} className="flex items-start justify-between gap-2 py-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-800">
                                    <span className="text-[11px]">{d.label}</span>
                                    <span className={`rounded border px-1 text-[9px] font-bold ${badge.cls}`}>
                                      {badge.label}
                                    </span>
                                    {d.criticalNoWhitelist && (
                                      <span
                                        title="核心红线：不受技术白名单放行"
                                        className="inline-flex items-center gap-0.5 rounded bg-red-100 px-1 text-[9px] font-semibold text-red-700"
                                      >
                                        <Lock className="h-2.5 w-2.5" />
                                        禁白名单
                                      </span>
                                    )}
                                    {wordCount > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setWordBankOpen(true);
                                          setWordFilterDim(d.id);
                                        }}
                                        className="rounded bg-slate-100 px-1 text-[9px] font-mono text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                                      >
                                        词库:{wordCount}
                                      </button>
                                    )}
                                  </div>
                                  <div className="mt-0.5 text-[10px] leading-snug text-slate-500">
                                    {d.description}
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                                  <select
                                    value={action}
                                    onChange={(e) =>
                                      updateCfg({
                                        dimActions: {
                                          ...config.dimActions,
                                          [d.id]: e.target.value as SafeguardAction,
                                        },
                                      })
                                    }
                                    aria-label={`${d.shortCode} 动作模式`}
                                    className="rounded border border-slate-200 bg-white px-1 py-0.5 text-[10px] text-slate-700 outline-none focus:border-blue-400"
                                  >
                                    <option value="block">强拦</option>
                                    <option value="sanitize">脱敏</option>
                                    <option value="warn">警示</option>
                                  </select>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(config.dimEnabled[d.id])}
                                    onChange={(e) =>
                                      updateCfg({
                                        dimEnabled: { ...config.dimEnabled, [d.id]: e.target.checked },
                                      })
                                    }
                                    className="h-3.5 w-3.5 accent-slate-900"
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* ☢ 染毒 / 曾封号项目隔离表（E2）— 融合原型标记按钮与4步去污步骤 */}
              <div
                className={`space-y-2 rounded-xl border p-3 ${
                  workspaceTaintedNow ? "border-red-500 bg-red-50/75" : "border-red-200 bg-red-50/40"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-red-900">☢ 染毒 / 曾封号项目隔离表（E2）</div>
                  {workspaceTaintedNow && (
                    <span className="rounded-full bg-red-600 px-2 py-0.5 text-[9.5px] font-bold text-white">
                      当前工作区已隔离
                    </span>
                  )}
                </div>

                <div className="rounded-lg border border-red-200/80 bg-white/75 p-2 text-[10.5px] text-slate-700">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[10.5px] text-slate-800">
                        {workspaceRoot ? `当前工作区：${workspaceRoot.name}` : "当前会话未绑定物理工作区目录"}
                      </div>
                      {workspaceRoot?.path && (
                        <div className="truncate font-mono text-[9.5px] text-slate-500">{workspaceRoot.path}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleCurrentWorkspaceTainted}
                      className={`shrink-0 rounded-lg px-2.5 py-1 text-[10.5px] font-semibold transition ${
                        workspaceTaintedNow
                          ? "border border-red-300 bg-white text-red-700 hover:bg-red-50"
                          : "bg-red-600 text-white hover:bg-red-700"
                      }`}
                    >
                      {workspaceTaintedNow ? "解除当前工作区隔离" : "☢ 标记当前工作区为染毒项目"}
                    </button>
                  </div>
                </div>

                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={taintedInput}
                    onChange={(e) => setTaintedInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      const v = taintedInput.trim();
                      if (!v) return;
                      updateCfg({ taintedProjects: Array.from(new Set([...config.taintedProjects, v])) });
                      setTaintedInput("");
                    }}
                    placeholder="输入曾触发封号的项目名或目录片段…"
                    className="min-w-0 flex-1 rounded-lg border border-red-200 bg-white px-2 py-1 font-mono text-[11px] outline-none focus:border-red-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const v = taintedInput.trim();
                      if (!v) return;
                      updateCfg({ taintedProjects: Array.from(new Set([...config.taintedProjects, v])) });
                      setTaintedInput("");
                    }}
                    className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                  >
                    加入隔离
                  </button>
                </div>

                {config.taintedProjects.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {config.taintedProjects.map((p) => (
                      <span
                        key={p}
                        className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 font-mono text-[10.5px] text-red-800"
                      >
                        {p}
                        <button
                          type="button"
                          onClick={() =>
                            updateCfg({ taintedProjects: config.taintedProjects.filter((x) => x !== p) })
                          }
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowCleanupSteps((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[10.5px] font-medium text-amber-900 hover:bg-amber-100"
                  >
                    <span>🧹 {showCleanupSteps ? "收起去污清洗步骤" : "一键生成项目去污清洗步骤"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(TAINTED_CLEANUP_COMMANDS);
                        setCopiedCleanup(true);
                        window.setTimeout(() => setCopiedCleanup(false), 1800);
                      } catch {
                        // ignore
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[10.5px] font-medium text-red-700 hover:bg-red-50"
                  >
                    {copiedCleanup ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedCleanup ? "已复制 4 步命令" : "复制封号项目 4 步去污清洗命令"}</span>
                  </button>
                </div>

                {showCleanupSteps && (
                  <div className="rounded-lg border border-amber-200 bg-white/90 p-2.5">
                    <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-amber-900">
                      <span>4 步去污清洗操作清单（执行前请先备份）</span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(TAINTED_CLEANUP_STEPS_TEXT);
                            setCopiedSteps(true);
                            window.setTimeout(() => setCopiedSteps(false), 1800);
                          } catch {
                            // ignore
                          }
                        }}
                        className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                      >
                        {copiedSteps ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        <span>{copiedSteps ? "已复制" : "复制步骤"}</span>
                      </button>
                    </div>
                    <pre className="whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed text-slate-700">
                      {TAINTED_CLEANUP_STEPS_TEXT}
                    </pre>
                  </div>
                )}
              </div>

              {/* 全域敏感词库与技术白名单 */}
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setWordBankOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 bg-slate-50 px-3 py-2.5 text-left font-semibold text-slate-800 hover:bg-slate-100"
                >
                  <span className="flex items-center gap-1.5">
                    {wordBankOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    <span>全域敏感词库与技术白名单</span>
                  </span>
                  <span className="font-mono text-[10px] font-normal text-slate-500">
                    词条 {effectiveWords.length} · 白名单 {config.whitelistWords.length}
                  </span>
                </button>

                {wordBankOpen && (
                  <div className="space-y-3 p-3">
                    {/* 筛选栏：修复原型Bug，支持「全部」+ 按维度精确筛选 + 搜索 */}
                    <div className="flex flex-wrap gap-1.5">
                      <select
                        value={wordFilterDim}
                        onChange={(e) => setWordFilterDim(e.target.value as "ALL" | SafeguardDimId)}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none focus:border-blue-400"
                      >
                        <option value="ALL">全部维度 ({effectiveWords.length})</option>
                        {SAFEGUARD_DIMENSIONS.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.shortCode} · {d.label.replace(/^[A-E]\d\s*/, "")} ({activeWordCountsByDim.get(d.id) ?? 0})
                          </option>
                        ))}
                      </select>
                      <div className="relative min-w-[130px] flex-1">
                        <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={wordSearch}
                          onChange={(e) => setWordSearch(e.target.value)}
                          placeholder="搜索词条或替换词…"
                          className="w-full rounded-lg border border-slate-200 bg-white py-1 pl-6 pr-2 text-[11px] outline-none focus:border-blue-400"
                        />
                      </div>
                      {(disabledBuiltinCount > 0 || overrideCount > 0) && (
                        <button
                          type="button"
                          onClick={() =>
                            updateCfg({
                              disabledBuiltinWordIds: [],
                              wordReplacements: {},
                            })
                          }
                          title={`恢复 ${disabledBuiltinCount} 条已禁用内置词与 ${overrideCount} 条替换修改`}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] text-blue-600 hover:bg-blue-50"
                        >
                          重置内置词
                        </button>
                      )}
                    </div>

                    {/* 新增自定义词条（含维度 + 替换内容） */}
                    <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2">
                      <div className="text-[10px] font-semibold text-slate-600">新增自定义敏感词（支持指定维度与替换内容）</div>
                      <div className="flex flex-wrap gap-1.5">
                        <select
                          value={newWordDim}
                          onChange={(e) => setNewWordDim(e.target.value as SafeguardDimId)}
                          className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[10.5px] text-slate-700"
                        >
                          {SAFEGUARD_DIMENSIONS.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.shortCode} · {d.group}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={newWordText}
                          onChange={(e) => setNewWordText(e.target.value)}
                          placeholder="敏感词…"
                          className="min-w-[100px] flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-blue-400"
                        />
                        <input
                          type="text"
                          value={newWordRep}
                          onChange={(e) => setNewWordRep(e.target.value)}
                          placeholder="替换为（留空=清除）"
                          className="w-28 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px] outline-none focus:border-blue-400"
                        />
                        <button
                          type="button"
                          onClick={handleAddWord}
                          className="inline-flex items-center gap-0.5 rounded-md bg-slate-900 px-2 py-1 text-[10.5px] font-medium text-white hover:bg-slate-800"
                        >
                          <Plus className="h-3 w-3" />
                          添加
                        </button>
                      </div>
                    </div>

                    {/* 词条列表：显示所属维度、替换内容，支持行内修改替换词 */}
                    <div className="max-h-60 space-y-1 overflow-y-auto pr-0.5">
                      {filteredWords.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-slate-200 py-5 text-center text-[10.5px] text-slate-400">
                          当前筛选下无词条（内置总量 {BUILTIN_SAFEGUARD_WORDS.length} 条）
                        </div>
                      ) : (
                        filteredWords.map((entry) => {
                          const dim = getDimensionDef(entry.dimId);
                          const action = getEffectiveAction(entry.dimId, config);
                          const isEditing = editingWordId === entry.id;
                          return (
                            <div
                              key={entry.id}
                              className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[10.5px]"
                            >
                              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                                <span
                                  className={`shrink-0 rounded border px-1 py-0.5 font-mono text-[9px] font-bold ${ACTION_BADGE_MAP[action].cls}`}
                                >
                                  {dim.shortCode}
                                </span>
                                <span className="truncate font-medium text-slate-800">{entry.word}</span>
                                {!entry.builtin && (
                                  <span className="rounded bg-blue-50 px-1 text-[9px] text-blue-700">自定义</span>
                                )}
                                {Array.isArray(entry.providers) && entry.providers.length > 0 && (
                                  <span className="rounded bg-violet-50 px-1 text-[9px] font-medium text-violet-700">
                                    {entry.providers.map((p) => getSafeguardProviderLabel(p, isZh)).join("/")}
                                  </span>
                                )}
                                <span className="text-slate-300">→</span>
                                {isEditing ? (
                                  <input
                                    type="text"
                                    value={editingWordRep}
                                    onChange={(e) => setEditingWordRep(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") handleSaveWordReplacement(entry);
                                      if (e.key === "Escape") setEditingWordId(null);
                                    }}
                                    placeholder="留空=直接清除"
                                    autoFocus
                                    className="w-28 rounded border border-blue-400 bg-white px-1.5 py-0.5 font-mono text-[10px] outline-none"
                                  />
                                ) : (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9.5px] text-slate-600">
                                    {entry.replacement === "" ? "(清除)" : entry.replacement}
                                  </span>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                {isEditing ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleSaveWordReplacement(entry)}
                                      className="rounded bg-emerald-600 px-1.5 py-0.5 text-[9.5px] font-medium text-white"
                                    >
                                      保存
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingWordId(null)}
                                      className="rounded border border-slate-200 px-1.5 py-0.5 text-[9.5px] text-slate-600"
                                    >
                                      取消
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      title="修改替换内容"
                                      onClick={() => {
                                        setEditingWordId(entry.id);
                                        setEditingWordRep(entry.replacement);
                                      }}
                                      className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-blue-600"
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      title={entry.builtin ? "禁用此内置词" : "删除此自定义词"}
                                      onClick={() => handleDeleteWord(entry)}
                                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* 技术白名单 */}
                    <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <span className="font-semibold text-slate-800">技术白名单（放行正常工程词）</span>
                        <span className="inline-flex items-center gap-0.5 text-[9.5px] text-red-600">
                          <Lock className="h-2.5 w-2.5" />
                          {SAFEGUARD_DIMENSIONS.filter((d) => d.criticalNoWhitelist)
                            .map((d) => d.shortCode)
                            .join("/")}{" "}
                          不可豁免
                        </span>
                      </div>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={whitelistInput}
                          onChange={(e) => setWhitelistInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter") return;
                            const v = whitelistInput.trim();
                            if (!v) return;
                            updateCfg({ whitelistWords: Array.from(new Set([...config.whitelistWords, v])) });
                            setWhitelistInput("");
                          }}
                          placeholder="如：reverse proxy、penetration testing、kill process…"
                          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none focus:border-emerald-400"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const v = whitelistInput.trim();
                            if (!v) return;
                            updateCfg({ whitelistWords: Array.from(new Set([...config.whitelistWords, v])) });
                            setWhitelistInput("");
                          }}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700 hover:bg-slate-100"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {config.whitelistWords.map((w) => (
                          <span
                            key={w}
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] text-emerald-700"
                          >
                            {w}
                            <button
                              type="button"
                              onClick={() =>
                                updateCfg({ whitelistWords: config.whitelistWords.filter((x) => x !== w) })
                              }
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === "payment" && <PaymentInspectionPanel isZh={isZh} />}

          {tab === "network" && <NetworkEnvironmentPanel isZh={isZh} />}

          {tab === "audit" && (
            <>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">最近安检记录（{auditLogs.length}）</span>
                <button
                  type="button"
                  onClick={() => {
                    clearSafeguardAudit();
                    setAuditLogs([]);
                  }}
                  className="inline-flex items-center gap-1 text-[10.5px] text-slate-500 hover:text-rose-600"
                >
                  <Trash2 className="h-3 w-3" />
                  清空日志
                </button>
              </div>
              {auditLogs.length === 0 ? (
                <div className="py-10 text-center text-slate-400">暂无安检拦截或净化记录</div>
              ) : (
                <div className="space-y-1.5">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2 text-[11px]">
                      <div className="flex items-center justify-between text-[10px] text-slate-500">
                        <span className="font-mono">{log.ts} · {log.model}</span>
                        <span className="font-semibold uppercase">{log.decision} ({log.score})</span>
                      </div>
                      <div className="mt-0.5 text-slate-700">{log.summary}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export { SafeguardStatusPill } from "./SafeguardStatusPill";
