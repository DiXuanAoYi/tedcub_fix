import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Copy,
  Edit3,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  api,
  isConflictError,
  type TemplatePersonaSpec,
  type VirtualRoom,
  type WorkflowTemplate,
  type WorkflowTemplateCategory,
} from "../api";

interface TemplatesSubPanelProps {
  isEn: boolean;
  rooms: VirtualRoom[];
  onInstantiated: (roomId: string, kickoffPrompt?: string) => Promise<void> | void;
}

const CATEGORY_OPTIONS: { value: WorkflowTemplateCategory | "all"; zh: string; en: string }[] = [
  { value: "all", zh: "全部", en: "All" },
  { value: "engineering", zh: "工程交付", en: "Engineering" },
  { value: "debugging", zh: "排障修复", en: "Debugging" },
  { value: "audit", zh: "审查审计", en: "Audit" },
  { value: "content", zh: "内容宣发", en: "Content" },
  { value: "research", zh: "调研分析", en: "Research" },
  { value: "custom", zh: "自定义", en: "Custom" },
];

function categoryLabel(cat: WorkflowTemplateCategory, isEn: boolean): string {
  const found = CATEGORY_OPTIONS.find((item) => item.value === cat);
  return found ? (isEn ? found.en : found.zh) : cat;
}

const DEFAULT_PERSONA: TemplatePersonaSpec = {
  name: "主责搭档",
  avatar: "🤖",
  role: "执行与协同",
  bio: "",
  systemPrompt: "你是务实高效的协作搭档，先摸底现状再给出最小侵入方案并验证。",
  accentColor: "#2563eb",
};

interface TemplateFormState {
  editingId: string | null;
  expectedUpdatedAt?: string;
  name: string;
  description: string;
  category: WorkflowTemplateCategory;
  kind: "direct" | "group";
  icon: string;
  tagsText: string;
  sopName: string;
  sopGoal: string;
  kickoffPrompt: string;
  personas: TemplatePersonaSpec[];
}

function emptyForm(): TemplateFormState {
  return {
    editingId: null,
    name: "",
    description: "",
    category: "custom",
    kind: "group",
    icon: "🧩",
    tagsText: "",
    sopName: "general-semantic-flow.sop",
    sopGoal: "",
    kickoffPrompt: "",
    personas: [{ ...DEFAULT_PERSONA }],
  };
}

export const TemplatesSubPanel = React.memo(function TemplatesSubPanel({
  isEn,
  rooms,
  onInstantiated,
}: TemplatesSubPanelProps) {
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<WorkflowTemplateCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Create / Edit modal state
  const [showEditor, setShowEditor] = useState(false);
  const [form, setForm] = useState<TemplateFormState>(emptyForm);
  const [saving, setSaving] = useState(false);

  // Save from room modal state
  const [showSaveFromRoom, setShowSaveFromRoom] = useState(false);
  const [sourceRoomId, setSourceRoomId] = useState("");
  const [saveRoomName, setSaveRoomName] = useState("");
  const [saveRoomCategory, setSaveRoomCategory] = useState<WorkflowTemplateCategory>("custom");
  const [saveRoomKickoff, setSaveRoomKickoff] = useState("");

  // Instantiate modal state
  const [launchingTpl, setLaunchingTpl] = useState<WorkflowTemplate | null>(null);
  const [launchName, setLaunchName] = useState("");
  const [launchGoal, setLaunchGoal] = useState("");

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listTemplates();
      setTemplates(res.templates || []);
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Failed to load templates" : "加载模板失败"));
    } finally {
      setLoading(false);
    }
  }, [isEn]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return templates.filter((tpl) => {
      if (category !== "all" && tpl.category !== category) return false;
      if (!q) return true;
      const hay = [
        tpl.name,
        tpl.nameEn,
        tpl.description,
        tpl.descriptionEn,
        tpl.sopGoal,
        tpl.tags.join(" "),
        ...tpl.personas.map((p) => `${p.name} ${p.role}`),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [templates, category, query]);

  const openCreate = () => {
    setForm(emptyForm());
    setShowEditor(true);
  };

  const openEdit = (tpl: WorkflowTemplate) => {
    setForm({
      editingId: tpl.id,
      expectedUpdatedAt: tpl.updatedAt,
      name: tpl.name,
      description: tpl.description,
      category: tpl.category,
      kind: tpl.kind,
      icon: tpl.icon || "🧩",
      tagsText: tpl.tags.join(", "),
      sopName: tpl.sopName || "",
      sopGoal: tpl.sopGoal || "",
      kickoffPrompt: tpl.kickoffPrompt || "",
      personas: tpl.personas.length > 0 ? tpl.personas.map((p) => ({ ...p })) : [{ ...DEFAULT_PERSONA }],
    });
    setShowEditor(true);
  };

  const openDuplicate = (tpl: WorkflowTemplate) => {
    setForm({
      editingId: null,
      name: `${tpl.name} (${isEn ? "Copy" : "副本"})`,
      description: tpl.description,
      category: tpl.category,
      kind: tpl.kind,
      icon: tpl.icon || "🧩",
      tagsText: tpl.tags.join(", "),
      sopName: tpl.sopName || "",
      sopGoal: tpl.sopGoal || "",
      kickoffPrompt: tpl.kickoffPrompt || "",
      personas: tpl.personas.map((p) => ({ ...p })),
    });
    setShowEditor(true);
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = form.name.trim();
    if (!name) {
      toast.error(isEn ? "Template name is required" : "请填写模板名称");
      return;
    }
    const validPersonas = form.personas.filter((p) => p.name.trim());
    if (validPersonas.length === 0) {
      toast.error(isEn ? "Add at least one member persona" : "请至少保留一位小队成员");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name,
        description: form.description.trim(),
        category: form.category,
        kind: (validPersonas.length > 1 ? "group" : form.kind) as "direct" | "group",
        icon: form.icon.trim() || "🧩",
        tags: form.tagsText
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
        sopName: form.sopName.trim() || undefined,
        sopGoal: form.sopGoal.trim(),
        kickoffPrompt: form.kickoffPrompt.trim(),
        personas: validPersonas.map((p) => ({
          ...p,
          name: p.name.trim(),
          avatar: p.avatar.trim() || "🤖",
          role: p.role.trim() || (isEn ? "Collaborator" : "协作搭档"),
          systemPrompt: p.systemPrompt.trim(),
        })),
      };
      if (form.editingId) {
        await api.updateTemplate(form.editingId, {
          ...payload,
          ...(form.expectedUpdatedAt ? { expectedUpdatedAt: form.expectedUpdatedAt } : {}),
        });
        toast.success(isEn ? "Template updated" : "模板已更新");
      } else {
        await api.createTemplate(payload);
        toast.success(isEn ? "Template created" : "模板已创建");
      }
      setShowEditor(false);
      await loadTemplates();
    } catch (err) {
      if (isConflictError(err)) {
        toast.error(
          isEn
            ? "Template was updated in another window — list refreshed. Review and save again."
            : "该模板已被其他窗口修改，已刷新最新列表；你的编辑已保留，请核对后重试",
        );
        void loadTemplates();
      } else {
        toast.error((err as Error)?.message || (isEn ? "Save failed" : "保存失败"));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(`del:${id}`);
    try {
      await api.deleteTemplate(id);
      setConfirmDeleteId(null);
      toast.success(isEn ? "Template deleted" : "已删除模板");
      await loadTemplates();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Delete failed" : "删除失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveFromRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceRoomId) {
      toast.error(isEn ? "Please select a room" : "请选择源会话");
      return;
    }
    setSaving(true);
    try {
      const res = await api.saveTemplateFromRoom(sourceRoomId, {
        name: saveRoomName.trim() || undefined,
        category: saveRoomCategory,
        kickoffPrompt: saveRoomKickoff.trim() || undefined,
      });
      toast.success(isEn ? `Saved "${res.template.name}"` : `已保存模板「${res.template.name}」`);
      setShowSaveFromRoom(false);
      setSaveRoomName("");
      setSaveRoomKickoff("");
      await loadTemplates();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Save failed" : "保存失败"));
    } finally {
      setSaving(false);
    }
  };

  const openLaunch = (tpl: WorkflowTemplate) => {
    setLaunchingTpl(tpl);
    setLaunchName(isEn ? tpl.nameEn || tpl.name : tpl.name);
    setLaunchGoal(tpl.sopGoal || "");
  };

  const handleConfirmLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!launchingTpl) return;
    setBusyId(`run:${launchingTpl.id}`);
    try {
      const res = await api.instantiateTemplate(launchingTpl.id, {
        name: launchName.trim() || undefined,
        goal: launchGoal.trim() || undefined,
      });
      if (res.kickoffPrompt) {
        try {
          await navigator.clipboard?.writeText(res.kickoffPrompt);
          toast.success(
            isEn
              ? `Created "${res.room.name}" — kickoff prompt copied to clipboard`
              : `已创建「${res.room.name}」，开场引导词已复制到剪贴板`,
          );
        } catch {
          toast.success(isEn ? `Created "${res.room.name}"` : `已创建「${res.room.name}」`);
        }
      } else {
        toast.success(isEn ? `Created "${res.room.name}"` : `已创建「${res.room.name}」`);
      }
      setLaunchingTpl(null);
      await onInstantiated(res.room.id, res.kickoffPrompt);
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Failed to launch template" : "实例化失败"));
    } finally {
      setBusyId(null);
    }
  };

  const updatePersonaField = (index: number, patch: Partial<TemplatePersonaSpec>) => {
    setForm((prev) => ({
      ...prev,
      personas: prev.personas.map((p, i) => (i === index ? { ...p, ...patch } : p)),
    }));
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-white p-3 shadow-xs">
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5">
          <Search className="h-3.5 w-3.5 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isEn ? "Search playbooks, roles, tags…" : "搜索剧本、角色、标签…"}
            className="w-full bg-transparent text-[12.5px] text-slate-800 placeholder:text-slate-400 focus:outline-none"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} className="text-slate-400 hover:text-slate-600">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSourceRoomId(rooms[0]?.id || "");
              setShowSaveFromRoom(true);
            }}
            disabled={rooms.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{isEn ? "Save from Room" : "从会话另存"}</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[12px] font-medium text-white transition hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isEn ? "New Template" : "新建模板"}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadTemplates()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50"
            title={isEn ? "Refresh" : "刷新"}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Category Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {CATEGORY_OPTIONS.map((opt) => {
          const active = category === opt.value;
          const count =
            opt.value === "all"
              ? templates.length
              : templates.filter((t) => t.category === opt.value).length;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => setCategory(opt.value)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-medium transition ${
                active
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              <span>{isEn ? opt.en : opt.zh}</span>
              <span className={`text-[10px] ${active ? "text-slate-300" : "text-slate-400"}`}>{count}</span>
            </button>
          );
        })}
      </div>

      {/* Grid */}
      {loading && templates.length === 0 ? (
        <div className="flex h-48 items-center justify-center gap-2 text-slate-500">
          <Loader2 className="h-4.5 w-4.5 animate-spin" />
          <span className="text-[12.5px]">{isEn ? "Loading templates…" : "正在加载剧本模板…"}</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <Sparkles className="mx-auto h-6 w-6 text-slate-300" />
          <p className="mt-2 text-[13px] font-medium text-slate-700">
            {isEn ? "No matching templates" : "没有匹配的剧本模板"}
          </p>
          <p className="mt-1 text-[12px] text-slate-400">
            {isEn ? "Try another keyword or create a custom squad playbook." : "换个关键词筛选，或点击右上角新建自定义小队剧本。"}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((tpl) => {
            const title = isEn ? tpl.nameEn || tpl.name : tpl.name;
            const desc = isEn ? tpl.descriptionEn || tpl.description : tpl.description;
            return (
              <div
                key={tpl.id}
                className="flex flex-col rounded-xl border border-slate-200/80 bg-white p-4 shadow-xs transition hover:border-slate-300"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[18px]">
                      {tpl.icon || "🧩"}
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-[13.5px] font-semibold text-slate-900">{title}</h3>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                          {categoryLabel(tpl.category, isEn)}
                        </span>
                        <span className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                          <Users className="h-2.5 w-2.5" />
                          {tpl.personas.length} {tpl.kind === "group" ? (isEn ? "Squad" : "小队") : isEn ? "Direct" : "专属"}
                        </span>
                        {tpl.builtin && (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">
                            {isEn ? "Built-in" : "内置"}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <p className="mt-2.5 line-clamp-2 text-[12px] leading-relaxed text-slate-600">
                  {desc || (isEn ? "No description" : "暂无描述")}
                </p>

                {/* Personas chips */}
                <div className="mt-2.5 flex flex-wrap gap-1">
                  {tpl.personas.slice(0, 4).map((p, idx) => (
                    <span
                      key={`${tpl.id}-p-${idx}`}
                      className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] text-slate-700"
                    >
                      <span>{p.avatar || "🤖"}</span>
                      <span className="max-w-[110px] truncate">{p.name}</span>
                    </span>
                  ))}
                  {tpl.personas.length > 4 && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] text-slate-500">
                      +{tpl.personas.length - 4}
                    </span>
                  )}
                </div>

                {tpl.sopGoal && (
                  <div className="mt-2.5 line-clamp-1 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-500">
                    <span className="font-medium text-slate-600">{isEn ? "Goal: " : "目标："}</span>
                    {tpl.sopGoal}
                  </div>
                )}

                <div className="mt-auto flex items-center justify-between gap-2 pt-3.5">
                  <div className="flex items-center gap-1">
                    {tpl.builtin ? (
                      <button
                        type="button"
                        onClick={() => openDuplicate(tpl)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                        title={isEn ? "Clone to edit" : "复制为自定义模板"}
                      >
                        <Copy className="h-3 w-3" />
                        <span>{isEn ? "Clone" : "复制"}</span>
                      </button>
                    ) : confirmDeleteId === tpl.id ? (
                      <div className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-1.5 py-0.5">
                        <button
                          type="button"
                          disabled={busyId === `del:${tpl.id}`}
                          onClick={() => void handleDelete(tpl.id)}
                          className="rounded bg-rose-600 px-1.5 py-0.5 text-[10.5px] font-medium text-white hover:bg-rose-700"
                        >
                          {isEn ? "Delete" : "确认删"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-slate-500 hover:text-slate-700"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => openEdit(tpl)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                          title={isEn ? "Edit" : "编辑"}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(tpl.id)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-rose-600 hover:bg-rose-50"
                          title={isEn ? "Delete" : "删除"}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => openLaunch(tpl)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-indigo-700"
                  >
                    <Play className="h-3 w-3" />
                    <span>{isEn ? "Launch" : "一键启动"}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Launch Modal */}
      {launchingTpl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]">
          <form
            onSubmit={handleConfirmLaunch}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold text-slate-900">
                  {launchingTpl.icon} {isEn ? "Launch Playbook" : "启动剧本小队"}
                </h3>
                <p className="mt-0.5 text-[12px] text-slate-500">
                  {isEn
                    ? `Creates a new ${launchingTpl.kind} room with ${launchingTpl.personas.length} persona(s).`
                    : `将创建包含 ${launchingTpl.personas.length} 位成员的新${launchingTpl.kind === "group" ? "群聊小队" : "专属会话"}。`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLaunchingTpl(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Room Name" : "会话名称"}
                <input
                  value={launchName}
                  onChange={(e) => setLaunchName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px] focus:border-indigo-500 focus:outline-none"
                  required
                />
              </label>
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "SOP Goal" : "目标锚点"}
                <textarea
                  value={launchGoal}
                  onChange={(e) => setLaunchGoal(e.target.value)}
                  rows={2}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px] focus:border-indigo-500 focus:outline-none"
                />
              </label>
              {launchingTpl.kickoffPrompt && (
                <div className="rounded-lg border border-indigo-100 bg-indigo-50/70 p-2.5 text-[11px] text-indigo-800">
                  <div className="font-semibold">
                    {isEn ? "Kickoff prompt (auto-copied on launch):" : "开场引导词（启动后自动复制）："}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-indigo-700 line-clamp-4">
                    {launchingTpl.kickoffPrompt}
                  </p>
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLaunchingTpl(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
              >
                {isEn ? "Cancel" : "取消"}
              </button>
              <button
                type="submit"
                disabled={busyId === `run:${launchingTpl.id}`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {busyId === `run:${launchingTpl.id}` && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isEn ? "Create & Open" : "创建并进入"}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Save From Room Modal */}
      {showSaveFromRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]">
          <form
            onSubmit={handleSaveFromRoom}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-start justify-between">
              <h3 className="text-[15px] font-semibold text-slate-900">
                {isEn ? "Save Room as Template" : "从现有会话另存为模板"}
              </h3>
              <button
                type="button"
                onClick={() => setShowSaveFromRoom(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Source Room" : "源会话"}
                <select
                  value={sourceRoomId}
                  onChange={(e) => setSourceRoomId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px] focus:border-indigo-500 focus:outline-none"
                  required
                >
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.icon || "💬"} {r.name} ({r.personas.length})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Template Name (optional)" : "模板名称（留空沿用会话名）"}
                <input
                  value={saveRoomName}
                  onChange={(e) => setSaveRoomName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px] focus:border-indigo-500 focus:outline-none"
                />
              </label>
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Category" : "分类"}
                <select
                  value={saveRoomCategory}
                  onChange={(e) => setSaveRoomCategory(e.target.value as WorkflowTemplateCategory)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px] focus:border-indigo-500 focus:outline-none"
                >
                  {CATEGORY_OPTIONS.filter((c) => c.value !== "all").map((c) => (
                    <option key={c.value} value={c.value}>
                      {isEn ? c.en : c.zh}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Kickoff Prompt (optional)" : "开场引导词（可选）"}
                <textarea
                  value={saveRoomKickoff}
                  onChange={(e) => setSaveRoomKickoff(e.target.value)}
                  rows={2}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px] focus:border-indigo-500 focus:outline-none"
                />
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSaveFromRoom(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
              >
                {isEn ? "Cancel" : "取消"}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-[12px] font-medium text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isEn ? "Save Template" : "保存模板"}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Template Modal */}
      {showEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]">
          <form
            onSubmit={handleSaveTemplate}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <h3 className="text-[15px] font-semibold text-slate-900">
                {form.editingId
                  ? isEn ? "Edit Template" : "编辑剧本模板"
                  : isEn ? "New Workflow Template" : "新建剧本与小队模板"}
              </h3>
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                <label className="text-[12px] font-medium text-slate-700 sm:col-span-1">
                  {isEn ? "Icon" : "图标"}
                  <input
                    value={form.icon}
                    onChange={(e) => setForm((p) => ({ ...p, icon: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-center text-[15px]"
                  />
                </label>
                <label className="text-[12px] font-medium text-slate-700 sm:col-span-3">
                  {isEn ? "Name" : "模板名称"}
                  <input
                    value={form.name}
                    onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px]"
                    required
                  />
                </label>
                <label className="text-[12px] font-medium text-slate-700 sm:col-span-2">
                  {isEn ? "Category" : "分类"}
                  <select
                    value={form.category}
                    onChange={(e) => setForm((p) => ({ ...p, category: e.target.value as WorkflowTemplateCategory }))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-[12.5px]"
                  >
                    {CATEGORY_OPTIONS.filter((c) => c.value !== "all").map((c) => (
                      <option key={c.value} value={c.value}>
                        {isEn ? c.en : c.zh}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Description" : "适用场景说明"}
                <input
                  value={form.description}
                  onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px]"
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-[12px] font-medium text-slate-700">
                  {isEn ? "Tags (comma separated)" : "标签（逗号分隔）"}
                  <input
                    value={form.tagsText}
                    onChange={(e) => setForm((p) => ({ ...p, tagsText: e.target.value }))}
                    placeholder="squad, review, hotfix"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px]"
                  />
                </label>
                <label className="text-[12px] font-medium text-slate-700">
                  {isEn ? "SOP Name" : "SOP 文件名"}
                  <input
                    value={form.sopName}
                    onChange={(e) => setForm((p) => ({ ...p, sopName: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px] font-mono"
                  />
                </label>
              </div>

              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Default SOP Goal" : "默认目标锚点"}
                <input
                  value={form.sopGoal}
                  onChange={(e) => setForm((p) => ({ ...p, sopGoal: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px]"
                />
              </label>

              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Kickoff Prompt" : "开场引导词"}
                <textarea
                  value={form.kickoffPrompt}
                  onChange={(e) => setForm((p) => ({ ...p, kickoffPrompt: e.target.value }))}
                  rows={3}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px]"
                />
              </label>

              {/* Personas Editor */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-slate-800">
                    {isEn ? `Squad Members (${form.personas.length})` : `小队成员 (${form.personas.length})`}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        kind: "group",
                        personas: [...p.personas, { ...DEFAULT_PERSONA, name: `成员 ${p.personas.length + 1}` }],
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{isEn ? "Add Member" : "添加成员"}</span>
                  </button>
                </div>

                {form.personas.map((p, idx) => (
                  <div key={idx} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <div className="flex items-center gap-2">
                      <input
                        value={p.avatar}
                        onChange={(e) => updatePersonaField(idx, { avatar: e.target.value })}
                        className="w-10 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-center text-[14px]"
                      />
                      <input
                        value={p.name}
                        onChange={(e) => updatePersonaField(idx, { name: e.target.value })}
                        placeholder={isEn ? "Persona Name" : "角色名称"}
                        className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[12px]"
                        required
                      />
                      <input
                        value={p.role}
                        onChange={(e) => updatePersonaField(idx, { role: e.target.value })}
                        placeholder={isEn ? "Role" : "职责定位"}
                        className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[12px]"
                      />
                      {form.personas.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              personas: prev.personas.filter((_, i) => i !== idx),
                            }))
                          }
                          className="rounded-lg p-1 text-rose-500 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <textarea
                      value={p.systemPrompt}
                      onChange={(e) => updatePersonaField(idx, { systemPrompt: e.target.value })}
                      rows={2}
                      placeholder={isEn ? "System prompt / instructions" : "系统提示词 / 行为准则"}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px]"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex shrink-0 justify-end gap-2 border-t border-slate-100 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
              >
                {isEn ? "Cancel" : "取消"}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-[12px] font-medium text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{form.editingId ? (isEn ? "Save Changes" : "保存修改") : isEn ? "Create" : "创建模板"}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
});
