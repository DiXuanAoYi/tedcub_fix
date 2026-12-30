import React, { useEffect, useMemo, useState } from "react";
import { appConfirm } from "../utils/app-dialog";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Zap,
} from "lucide-react";
import { Agent2ApiCard } from "./Agent2ApiCard";
import type {
  ApiProtocol,
  ClientCompatibilityProfile,
  ModelMetadataEntry,
} from "@chat-sop/provider-plugins";

export interface StandaloneProviderItem {
  id: string;
  name: string;
  enabled: boolean;
  isBackup?: boolean;
  apiProtocol: ApiProtocol;
  apiVersion?: string;
  baseUrl: string;
  hasApiKey: boolean;
  defaultModel?: string;
  models?: string[];
  pinnedModels?: string[];
  clientCompatibility?: ClientCompatibilityProfile;
  headerNames?: string[];
  modelMetadata?: Record<string, ModelMetadataEntry>;
  isActive: boolean;
}

interface StandalonePreset {
  key: string;
  labelZh: string;
  labelEn: string;
  protocol: ApiProtocol;
  baseUrl: string;
  sampleModel: string;
  sampleModels?: string[];
  modelMetadata?: Record<string, ModelMetadataEntry>;
}

const STANDALONE_PRESETS: StandalonePreset[] = [
  { key: "custom", labelZh: "空白自定义", labelEn: "Blank Custom", protocol: "openai-completions", baseUrl: "", sampleModel: "" },
  {
    key: "deepseek",
    labelZh: "DeepSeek 官方",
    labelEn: "DeepSeek Official",
    protocol: "openai-completions",
    baseUrl: "https://api.deepseek.com/v1",
    sampleModel: "deepseek-chat",
    sampleModels: ["deepseek-chat", "deepseek-reasoner"],
    modelMetadata: {
      "deepseek-chat": { contextWindow: 128000, maxTokens: 8192, input: ["text"] },
      "deepseek-reasoner": { contextWindow: 128000, maxTokens: 32768, input: ["text"] },
    },
  },
  { key: "openrouter", labelZh: "OpenRouter 聚合", labelEn: "OpenRouter", protocol: "openai-completions", baseUrl: "https://openrouter.ai/api/v1", sampleModel: "anthropic/claude-sonnet-4" },
  {
    key: "siliconflow",
    labelZh: "硅基流动 SiliconFlow",
    labelEn: "SiliconFlow",
    protocol: "openai-completions",
    baseUrl: "https://api.siliconflow.cn/v1",
    sampleModel: "deepseek-ai/DeepSeek-V3",
    sampleModels: ["deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-R1"],
  },
  { key: "volcengine", labelZh: "火山方舟 / 豆包", labelEn: "Volcengine Ark", protocol: "openai-completions", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", sampleModel: "doubao-1-5-pro-32k" },
  { key: "anthropic", labelZh: "Anthropic 官方 / 兼容", labelEn: "Anthropic Messages", protocol: "anthropic-messages", baseUrl: "https://api.anthropic.com", sampleModel: "claude-sonnet-4-5" },
  { key: "gemini", labelZh: "Google Gemini 原生", labelEn: "Google Gemini Native", protocol: "google-generative-ai", baseUrl: "https://generativelanguage.googleapis.com/v1beta", sampleModel: "gemini-2.5-flash" },
  { key: "local", labelZh: "本地 Ollama / vLLM", labelEn: "Local Ollama / vLLM", protocol: "openai-completions", baseUrl: "http://127.0.0.1:11434/v1", sampleModel: "qwen2.5:14b" },
];

/** Mirrors runtime model defaults in model-gateway.ts for UI badges & placeholders. */
function inferUiModelDefaults(modelId: string): { contextWindow: number; maxTokens: number; vision: boolean } {
  const id = modelId.trim().toLowerCase();
  if (id.includes("deepseek")) {
    if (/(?:deepseek-v4|deepseek-flash)/i.test(id)) return { contextWindow: 1000000, maxTokens: 32768, vision: true };
    if (/(?:reasoner|\br1\b|deepseek-r1|thinking|speciale)/i.test(id)) return { contextWindow: 128000, maxTokens: 32768, vision: false };
    return { contextWindow: 128000, maxTokens: 8192, vision: false };
  }
  if (/\bclaude-(?:3-7|3\.7|sonnet-4|opus-4|haiku-4|4)/i.test(id)) return { contextWindow: 200000, maxTokens: 16384, vision: true };
  if (/\bgemini-(?:2\.5|3)/i.test(id)) return { contextWindow: 1000000, maxTokens: 32768, vision: true };
  if (/\b(?:gpt-5|o1|o3|o4|codex)/i.test(id)) return { contextWindow: 200000, maxTokens: 32768, vision: true };
  if (/\bgpt-4(?:\.1|o)/i.test(id)) return { contextWindow: 128000, maxTokens: 16384, vision: true };
  if (/\b(?:qwen3|qwq|kimi-k2|glm-4\.5|glm-5)/i.test(id)) return { contextWindow: 128000, maxTokens: 16384, vision: true };
  return { contextWindow: 128000, maxTokens: 8192, vision: true };
}

const PROTOCOL_OPTIONS: Array<{ id: ApiProtocol; short: string; label: string }> = [
  { id: "openai-completions", short: "Chat", label: "OpenAI Chat" },
  { id: "openai-responses", short: "Resp", label: "Responses" },
  { id: "anthropic-messages", short: "Claude", label: "Anthropic" },
  { id: "google-generative-ai", short: "Gemini", label: "Gemini" },
];

function previewNormalizedEndpoint(baseUrl: string, protocol: ApiProtocol): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) {
    if (protocol === "anthropic-messages") return "POST https://api.anthropic.com/v1/messages";
    if (protocol === "google-generative-ai") return "POST https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent";
    if (protocol === "openai-responses") return "POST https://api.openai.com/v1/responses";
    return "POST https://api.openai.com/v1/chat/completions";
  }
  try {
    const u = new URL(trimmed);
    let p = u.pathname.replace(/\/+$/, "");
    if (protocol === "openai-completions") {
      p = p.replace(/\/chat\/completions$/i, "") || "/v1";
      return `POST ${u.origin}${p}/chat/completions`;
    }
    if (protocol === "openai-responses") {
      p = p.replace(/\/responses$/i, "") || "/v1";
      return `POST ${u.origin}${p}/responses`;
    }
    if (protocol === "anthropic-messages") {
      p = p.replace(/\/v1\/messages$/i, "").replace(/\/messages$/i, "").replace(/\/v1$/i, "");
      return `POST ${u.origin}${p}/v1/messages`;
    }
    p = p || "/v1beta";
    return `POST ${u.origin}${p}/models/{model}:streamGenerateContent`;
  } catch {
    return "URL 格式无效，请输入 http:// 或 https:// 开头的地址";
  }
}

interface StandaloneApiManagerPanelProps {
  isZh: boolean;
  onSyncComplete?: () => void | Promise<void>;
}

export function StandaloneApiManagerPanel({
  isZh,
  onSyncComplete,
}: StandaloneApiManagerPanelProps) {
  const [providers, setProviders] = useState<StandaloneProviderItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [testing, setTesting] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [manualModelInput, setManualModelInput] = useState("");
  const [statusMap, setStatusMap] = useState<Record<string, { ok: boolean; latencyMs?: number; msg?: string }>>({});
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [draftName, setDraftName] = useState("");
  const [draftProtocol, setDraftProtocol] = useState<ApiProtocol>("openai-completions");
  const [draftBaseUrl, setDraftBaseUrl] = useState("");
  const [draftApiKey, setDraftApiKey] = useState("");
  const [draftApiVersion, setDraftApiVersion] = useState("");
  const [draftDefaultModel, setDraftDefaultModel] = useState("");
  const [draftModels, setDraftModels] = useState<string[]>([]);
  const [draftPinned, setDraftPinned] = useState<string[]>([]);
  const [draftCompat, setDraftCompat] = useState<ClientCompatibilityProfile>("default");
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [draftIsBackup, setDraftIsBackup] = useState(false);
  const [draftHeaderRows, setDraftHeaderRows] = useState<Array<{ key: string; value: string }>>([]);
  const [draftModelMeta, setDraftModelMeta] = useState<Record<string, ModelMetadataEntry>>({});
  const [editingMetaModel, setEditingMetaModel] = useState<string | null>(null);

  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === selectedId) ?? null,
    [providers, selectedId],
  );

  const normalizeModelIdList = (raw: unknown): string[] => {
    if (!Array.isArray(raw)) return [];
    const ids = raw
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
          return (item as { id: string }).id.trim();
        }
        return "";
      })
      .filter(Boolean);
    return Array.from(new Set(ids));
  };

  const loadDraftFrom = (item: StandaloneProviderItem | null) => {
    if (!item) return;
    setDraftName(item.name);
    setDraftProtocol(item.apiProtocol);
    setDraftBaseUrl(item.baseUrl || "");
    setDraftApiKey("");
    setDraftApiVersion(item.apiVersion || "");
    setDraftDefaultModel(item.defaultModel || "");
    setDraftModels(normalizeModelIdList(item.models));
    setDraftPinned(normalizeModelIdList(item.pinnedModels));
    setDraftCompat(item.clientCompatibility ?? "default");
    setDraftEnabled(item.enabled);
    setDraftIsBackup(Boolean(item.isBackup));
    setDraftHeaderRows([]);
    setDraftModelMeta(item.modelMetadata ? { ...item.modelMetadata } : {});
    setEditingMetaModel(null);
    setShowKey(false);
  };

  const fetchList = async (keepSelectedId?: string | null) => {
    setLoading(true);
    try {
      const res = await fetch("/api/config/llm/standalone");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        providers: StandaloneProviderItem[];
        activeStandaloneProviderId: string | null;
      };
      const list = data.providers ?? [];
      setProviders(list);
      const nextId =
        (keepSelectedId && list.some((p) => p.id === keepSelectedId) ? keepSelectedId : null) ??
        data.activeStandaloneProviderId ??
        list[0]?.id ??
        null;
      setSelectedId(nextId);
      loadDraftFrom(list.find((p) => p.id === nextId) ?? null);
    } catch (err) {
      setNotice({
        kind: "err",
        text: (err as Error)?.message || (isZh ? "加载独立模型 API 列表失败" : "Failed to load standalone APIs"),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchList();
  }, []);

  const handleSelect = (item: StandaloneProviderItem) => {
    setSelectedId(item.id);
    loadDraftFrom(item);
    setNotice(null);
  };

  const handleAddPreset = async (preset: StandalonePreset) => {
    setPresetMenuOpen(false);
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/config/llm/standalone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: isZh ? preset.labelZh : preset.labelEn,
          enabled: true,
          apiProtocol: preset.protocol,
          baseUrl: preset.baseUrl,
          defaultModel: preset.sampleModel,
          models: preset.sampleModels ?? (preset.sampleModel ? [preset.sampleModel] : []),
          ...(preset.modelMetadata ? { modelMetadata: preset.modelMetadata } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      await fetchList(data.provider?.id);
      await onSyncComplete?.();
      setNotice({ kind: "ok", text: isZh ? "已新增独立模型 API 通道" : "Standalone API added" });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "添加失败" });
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (activate = false) => {
    if (!selectedId) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/config/llm/standalone/${encodeURIComponent(selectedId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: draftName.trim() || "独立模型 API",
          enabled: draftEnabled,
          isBackup: draftIsBackup,
          apiProtocol: draftProtocol,
          baseUrl: draftBaseUrl.trim(),
          ...(draftApiKey.trim() ? { apiKey: draftApiKey.trim() } : {}),
          apiVersion: draftApiVersion.trim() || undefined,
          defaultModel: draftDefaultModel.trim(),
          models: draftModels,
          pinnedModels: draftPinned,
          clientCompatibility: draftCompat,
          ...(draftHeaderRows.some((r) => r.key.trim())
            ? {
                headers: Object.fromEntries(
                  draftHeaderRows
                    .filter((r) => r.key.trim())
                    .map((r) => [r.key.trim(), r.value]),
                ),
              }
            : {}),
          modelMetadata: draftModelMeta,
          activate,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      await fetchList(selectedId);
      await onSyncComplete?.();
      setNotice({
        kind: "ok",
        text: activate
          ? isZh ? "已保存并设为当前主力独立 API" : "Saved and set as active standalone API"
          : isZh ? "配置已保存" : "Configuration saved",
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "保存失败" });
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (id: string) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/config/llm/standalone/${encodeURIComponent(id)}/duplicate`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      await fetchList(data.provider?.id);
      await onSyncComplete?.();
      setNotice({ kind: "ok", text: isZh ? "已复制独立 API 通道" : "Standalone API duplicated" });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "复制失败" });
    } finally {
      setSaving(false);
    }
  };

  const handleMoveOrder = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= providers.length) return;
    const reordered = [...providers];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    setProviders(reordered);
    try {
      await fetch("/api/config/llm/standalone/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: reordered.map((p) => p.id) }),
      });
    } catch {
      // ignore
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!(await appConfirm(isZh ? `确认删除独立 API「${name}」吗？` : `Delete "${name}"?`, { danger: true }))) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/config/llm/standalone/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await fetchList(null);
      await onSyncComplete?.();
      setNotice({ kind: "ok", text: isZh ? "已删除该通道" : "Provider deleted" });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "删除失败" });
    } finally {
      setSaving(false);
    }
  };

  const handleDiscover = async () => {
    if (!selectedId) return;
    setDiscovering(true);
    setNotice(null);
    const t0 = Date.now();
    try {
      const res = await fetch("/api/config/llm/models/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "openai-compatible",
          apiProtocol: draftProtocol,
          baseUrl: draftBaseUrl.trim(),
          ...(draftApiKey.trim() ? { apiKey: draftApiKey.trim() } : {}),
          apiVersion: draftApiVersion.trim() || undefined,
          clientCompatibility: draftCompat,
          standaloneProviderId: selectedId,
        }),
      });
      const data = await res.json();
      const latencyMs = Date.now() - t0;
      if (!res.ok || data.error) {
        setStatusMap((prev) => ({ ...prev, [selectedId]: { ok: false, latencyMs, msg: data.error || `HTTP ${res.status}` } }));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const discovered: string[] = normalizeModelIdList(data.models);
      const merged = Array.from(new Set([...draftModels, ...discovered]));
      setDraftModels(merged);
      if (Array.isArray(data.models)) {
        const discoveredMeta: Record<string, ModelMetadataEntry> = {};
        for (const item of data.models) {
          if (!item || typeof item !== "object") continue;
          const rec = item as { id?: unknown; contextWindow?: unknown; maxTokens?: unknown };
          const id = typeof rec.id === "string" ? rec.id.trim() : "";
          if (!id) continue;
          const entry: ModelMetadataEntry = {};
          if (typeof rec.contextWindow === "number" && rec.contextWindow > 0) entry.contextWindow = Math.floor(rec.contextWindow);
          if (typeof rec.maxTokens === "number" && rec.maxTokens > 0) entry.maxTokens = Math.floor(rec.maxTokens);
          if (Object.keys(entry).length > 0) discoveredMeta[id] = entry;
        }
        if (Object.keys(discoveredMeta).length > 0) {
          setDraftModelMeta((prev) => {
            const next = { ...prev };
            for (const [id, entry] of Object.entries(discoveredMeta)) {
              next[id] = { ...entry, ...prev[id] };
            }
            return next;
          });
        }
      }
      if (!draftDefaultModel && merged[0]) setDraftDefaultModel(merged[0]);
      setStatusMap((prev) => ({ ...prev, [selectedId]: { ok: true, latencyMs } }));
      setNotice({
        kind: "ok",
        text: isZh ? `拉取成功：发现 ${discovered.length} 个模型（${latencyMs}ms）` : `Discovered ${discovered.length} models (${latencyMs}ms)`,
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "拉取模型失败" });
    } finally {
      setDiscovering(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      await handleDiscover();
    } finally {
      setTesting(false);
    }
  };

  const handleAddManualModel = () => {
    const items = manualModelInput.split(/[,，\n]+/).map((s) => s.trim()).filter(Boolean);
    if (items.length === 0) return;
    const merged = Array.from(new Set([...draftModels, ...items]));
    setDraftModels(merged);
    if (!draftDefaultModel) setDraftDefaultModel(items[0]);
    setManualModelInput("");
  };

  const togglePin = (modelId: string) => {
    setDraftPinned((prev) => (prev.includes(modelId) ? prev.filter((m) => m !== modelId) : [...prev, modelId]));
  };

  const removeModel = (modelId: string) => {
    setDraftModels((prev) => prev.filter((m) => m !== modelId));
    setDraftPinned((prev) => prev.filter((m) => m !== modelId));
    if (draftDefaultModel === modelId) {
      setDraftDefaultModel(draftModels.find((m) => m !== modelId) ?? "");
    }
  };

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    const list = q ? draftModels.filter((m) => m.toLowerCase().includes(q)) : draftModels;
    return [...list].sort((a, b) => (draftPinned.includes(a) ? 0 : 1) - (draftPinned.includes(b) ? 0 : 1));
  }, [draftModels, draftPinned, modelSearch]);

  if (loading && providers.length === 0) {
    return (
      <div className="flex items-center justify-center py-8 text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        {isZh ? "正在加载独立模型 API 通道…" : "Loading standalone API providers…"}
      </div>
    );
  }

  return (
    <div className="space-y-3">
    <div className="grid grid-cols-1 gap-3 md:grid-cols-[232px_minmax(0,1fr)]">
      <div className="flex flex-col rounded-xl border border-slate-200/80 bg-slate-50/70 p-2">
        <div className="relative mb-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => setPresetMenuOpen((v) => !v)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-2 text-[12px] font-medium text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isZh ? "添加独立 API" : "Add Standalone API"}</span>
          </button>
          {presetMenuOpen && (
            <div className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
              {STANDALONE_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => void handleAddPreset(preset)}
                  className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[11.5px] text-slate-700 hover:bg-slate-50"
                >
                  <span className="truncate font-medium">{isZh ? preset.labelZh : preset.labelEn}</span>
                  <span className="ml-2 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                    {PROTOCOL_OPTIONS.find((o) => o.id === preset.protocol)?.short}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="max-h-[380px] space-y-1.5 overflow-y-auto pr-0.5">
          {providers.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 px-3 py-6 text-center text-[11px] text-slate-400">
              {isZh ? "暂无独立 API，点击上方按钮添加" : "No standalone APIs yet."}
            </div>
          ) : (
            providers.map((item, idx) => {
              const isSelected = item.id === selectedId;
              const st = statusMap[item.id];
              const protoBadge = PROTOCOL_OPTIONS.find((o) => o.id === item.apiProtocol)?.short ?? "Chat";
              return (
                <div
                  key={item.id}
                  onClick={() => handleSelect(item)}
                  className={`group cursor-pointer rounded-lg border px-2.5 py-2 transition ${
                    isSelected
                      ? "border-slate-900 bg-white shadow-xs"
                      : "border-transparent bg-white/60 hover:border-slate-200 hover:bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          st ? (st.ok ? "bg-emerald-500" : "bg-rose-500") : item.isActive ? "bg-emerald-500" : "bg-slate-300"
                        }`}
                      />
                      <span className="truncate text-[12px] font-medium text-slate-900">{item.name}</span>
                    </div>
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-600">
                      {protoBadge}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10.5px] text-slate-400">
                    <span className="truncate">
                      {item.isActive
                        ? isZh ? "当前主力" : "Active"
                        : item.isBackup
                          ? isZh ? "备用通道" : "Backup"
                          : st?.latencyMs
                          ? `${st.latencyMs}ms`
                          : item.defaultModel || (isZh ? "未选默认模型" : "No default")}
                    </span>
                    <div className="flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                      <button
                        type="button"
                        disabled={idx === 0}
                        title={isZh ? "上移" : "Move up"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleMoveOrder(idx, -1);
                        }}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === providers.length - 1}
                        title={isZh ? "下移" : "Move down"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleMoveOrder(idx, 1);
                        }}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title={isZh ? "复制通道" : "Duplicate"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDuplicate(item.id);
                        }}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title={isZh ? "删除通道" : "Delete"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDelete(item.id, item.name);
                        }}
                        className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {selectedProvider ? (
        <div className="space-y-3">
          {notice && (
            <div className={`rounded-lg px-3 py-2 text-[11.5px] ${notice.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>
              {notice.text}
            </div>
          )}

          <div className="space-y-2.5 rounded-xl border border-slate-200/80 bg-white p-3">
            <div className="flex items-center justify-between gap-2">
              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder={isZh ? "通道备注名称（如：主力中转站）" : "Provider Name"}
                className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12.5px] font-medium text-slate-900 outline-none focus:border-slate-400"
              />
              <label className="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-slate-600" title={isZh ? "主独立 API 遇到限流或断网时自动切到此通道" : "Auto-failover backup when primary standalone API fails"}>
                <input type="checkbox" checked={draftIsBackup} onChange={(e) => setDraftIsBackup(e.target.checked)} className="rounded border-slate-300" />
                <ShieldCheck className="h-3 w-3 text-amber-600" />
                {isZh ? "设为备用" : "Backup"}
              </label>
              <label className="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-slate-600">
                <input type="checkbox" checked={draftEnabled} onChange={(e) => setDraftEnabled(e.target.checked)} className="rounded border-slate-300" />
                {isZh ? "启用" : "Enabled"}
              </label>
            </div>

            <div>
              <div className="mb-1 text-[11px] font-medium text-slate-500">{isZh ? "接口协议" : "Wire Protocol"}</div>
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1">
                {PROTOCOL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDraftProtocol(opt.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      draftProtocol === opt.id ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 text-[11px] font-medium text-slate-500">Base URL</div>
              <input
                type="text"
                value={draftBaseUrl}
                onChange={(e) => setDraftBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px] text-slate-800 outline-none focus:border-slate-400"
              />
              <div className="mt-1 truncate font-mono text-[10px] text-slate-400">
                {previewNormalizedEndpoint(draftBaseUrl, draftProtocol)}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-500">API Key</span>
                {selectedProvider.hasApiKey && !draftApiKey && (
                  <span className="text-[10.5px] text-emerald-600">{isZh ? "已保存密钥（留空即保持不变）" : "Key saved (leave blank to keep)"}</span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <input
                    type={showKey ? "text" : "password"}
                    value={draftApiKey}
                    onChange={(e) => setDraftApiKey(e.target.value)}
                    placeholder={selectedProvider.hasApiKey ? "••••••••••••••••" : isZh ? "输入 API Key（本地模型可留空）" : "Enter API Key"}
                    className="w-full rounded-lg border border-slate-200 py-1.5 pl-2.5 pr-8 font-mono text-[11.5px] text-slate-800 outline-none focus:border-slate-400"
                  />
                  <button type="button" onClick={() => setShowKey((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                    {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={testing || discovering}
                  onClick={() => void handleTest()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                  {isZh ? "测试" : "Test"}
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200/80 bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold text-slate-800">{isZh ? `模型列表（${draftModels.length}）` : `Models (${draftModels.length})`}</span>
              <button
                type="button"
                disabled={discovering}
                onClick={() => void handleDiscover()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${discovering ? "animate-spin" : ""}`} />
                {isZh ? "一键拉取模型" : "Fetch Models"}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder={isZh ? "筛选模型…" : "Filter models…"}
                  className="w-full rounded-lg border border-slate-200 py-1 pl-7 pr-2 text-[11.5px] outline-none focus:border-slate-400"
                />
              </div>
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={manualModelInput}
                  onChange={(e) => setManualModelInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddManualModel();
                    }
                  }}
                  placeholder={isZh ? "手动添加模型名（逗号分隔）" : "Add model ID(s)…"}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 text-[11.5px] outline-none focus:border-slate-400"
                />
                <button type="button" onClick={handleAddManualModel} className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200">
                  {isZh ? "添加" : "Add"}
                </button>
              </div>
            </div>

            <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
              {filteredModels.length === 0 ? (
                <div className="py-3 text-center text-[11px] text-slate-400">{isZh ? "暂无模型，可点击「一键拉取」或手动添加" : "No models yet."}</div>
              ) : (
                filteredModels.map((m) => {
                  const isDefault = m === draftDefaultModel;
                  const isPinned = draftPinned.includes(m);
                  return (
                    <div key={m} className={`flex items-center justify-between rounded-lg border px-2 py-1 text-[11.5px] ${isDefault ? "border-emerald-300 bg-emerald-50/60" : "border-slate-100 bg-slate-50/50"}`}>
                      <button type="button" onClick={() => setDraftDefaultModel(m)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                        <span className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${isDefault ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300"}`}>
                          {isDefault && <Check className="h-2.5 w-2.5" />}
                        </span>
                        <span className="truncate font-mono text-slate-800">{m}</span>
                        {isDefault && <span className="shrink-0 rounded bg-emerald-100 px-1 text-[9.5px] text-emerald-700">{isZh ? "默认" : "Default"}</span>}
                        {(() => {
                          const inferred = inferUiModelDefaults(m);
                          const effOut = draftModelMeta[m]?.maxTokens ?? inferred.maxTokens;
                          return (
                            <span
                              title={isZh ? "单次最大输出 Token（点击右侧齿轮可覆盖）" : "Effective max output tokens (click gear to override)"}
                              className="shrink-0 rounded bg-slate-200/70 px-1 font-mono text-[9.5px] text-slate-500"
                            >
                              {effOut >= 1024 ? `${Math.round(effOut / 1024)}K out` : `${effOut} out`}
                            </span>
                          );
                        })()}
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setEditingMetaModel((cur) => (cur === m ? null : m))}
                          title={isZh ? "配置上下文窗口 / 最大输出 / 视觉能力" : "Configure contextWindow / maxTokens / vision"}
                          className={`rounded p-0.5 ${editingMetaModel === m || draftModelMeta[m] ? "text-blue-600" : "text-slate-300 hover:text-slate-600"}`}
                        >
                          <Settings2 className="h-3 w-3" />
                        </button>
                        <button type="button" onClick={() => togglePin(m)} title={isZh ? "置顶" : "Pin"} className={`rounded p-0.5 ${isPinned ? "text-amber-500" : "text-slate-300 hover:text-slate-500"}`}>
                          <Star className="h-3 w-3" fill={isPinned ? "currentColor" : "none"} />
                        </button>
                        <button type="button" onClick={() => removeModel(m)} className="rounded p-0.5 text-slate-300 hover:text-rose-500">
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            {editingMetaModel && (
              <div className="rounded-lg border border-blue-200/80 bg-blue-50/40 p-2.5 text-[11px]">
                <div className="mb-1.5 flex items-center justify-between font-medium text-slate-700">
                  <span className="truncate font-mono">
                    {isZh ? `单模型参数覆盖：${editingMetaModel}` : `Overrides: ${editingMetaModel}`}
                  </span>
                  <button type="button" onClick={() => setEditingMetaModel(null)} className="text-[10.5px] text-slate-400 hover:text-slate-700">
                    {isZh ? "收起" : "Close"}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-500">Context Window</span>
                    <input
                      type="number"
                      min={1024}
                      value={draftModelMeta[editingMetaModel]?.contextWindow ?? ""}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setDraftModelMeta((prev) => ({
                          ...prev,
                          [editingMetaModel]: {
                            ...prev[editingMetaModel],
                            contextWindow: val > 0 ? Math.floor(val) : undefined,
                          },
                        }));
                      }}
                      placeholder={String(inferUiModelDefaults(editingMetaModel).contextWindow)}
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-500">Max Tokens</span>
                    <input
                      type="number"
                      min={256}
                      value={draftModelMeta[editingMetaModel]?.maxTokens ?? ""}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setDraftModelMeta((prev) => ({
                          ...prev,
                          [editingMetaModel]: {
                            ...prev[editingMetaModel],
                            maxTokens: val > 0 ? Math.floor(val) : undefined,
                          },
                        }));
                      }}
                      placeholder={String(inferUiModelDefaults(editingMetaModel).maxTokens)}
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 pt-4 text-slate-700">
                    <input
                      type="checkbox"
                      checked={
                        draftModelMeta[editingMetaModel]?.input
                          ? draftModelMeta[editingMetaModel]!.input!.includes("image")
                          : inferUiModelDefaults(editingMetaModel).vision
                      }
                      onChange={(e) =>
                        setDraftModelMeta((prev) => ({
                          ...prev,
                          [editingMetaModel]: {
                            ...prev[editingMetaModel],
                            input: e.target.checked ? ["text", "image"] : ["text"],
                          },
                        }))
                      }
                    />
                    <span>{isZh ? "支持图片" : "Vision"}</span>
                  </label>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-white">
            <button type="button" onClick={() => setAdvancedOpen((v) => !v)} className="flex w-full items-center justify-between px-3 py-2 text-[11.5px] font-medium text-slate-600 hover:text-slate-900">
              <span>{isZh ? "高级选项（API Version / 客户端兼容 UA / 请求头）" : "Advanced Options"}</span>
              {advancedOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
            {advancedOpen && (
              <div className="grid grid-cols-1 gap-2.5 border-t border-slate-100 p-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 text-[10.5px] text-slate-500">API Version</div>
                  <input type="text" value={draftApiVersion} onChange={(e) => setDraftApiVersion(e.target.value)} placeholder="2023-06-01 / v1beta" className="w-full rounded-lg border border-slate-200 px-2 py-1 font-mono text-[11px]" />
                </div>
                <div>
                  <div className="mb-1 text-[10.5px] text-slate-500">{isZh ? "客户端兼容 UA" : "Client UA"}</div>
                  <select value={draftCompat} onChange={(e) => setDraftCompat(e.target.value as ClientCompatibilityProfile)} className="w-full rounded-lg border border-slate-200 px-2 py-1 text-[11px]">
                    <option value="default">Tedcub Default</option>
                    <option value="claude-code">Claude Code</option>
                    <option value="codex-cli">Codex CLI</option>
                    <option value="gemini-cli">Gemini CLI</option>
                  </select>
                </div>
                <div className="sm:col-span-2 space-y-1.5 border-t border-slate-100 pt-2">
                  <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                    <span>
                      {isZh ? "自定义请求头（Headers）" : "Custom Headers"}
                      {selectedProvider.headerNames?.length ? (
                        <span className="ml-1.5 text-emerald-600">
                          ({isZh ? "已保存：" : "Saved: "}
                          {selectedProvider.headerNames.join(", ")})
                        </span>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDraftHeaderRows((prev) => [...prev, { key: "", value: "" }])}
                      className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-50"
                    >
                      + {isZh ? "新增请求头" : "Add Header"}
                    </button>
                  </div>
                  {draftHeaderRows.map((row, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={row.key}
                        onChange={(e) =>
                          setDraftHeaderRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)),
                          )
                        }
                        placeholder="X-Custom-Header"
                        className="w-2/5 rounded border border-slate-200 px-2 py-1 font-mono text-[11px]"
                      />
                      <input
                        type="text"
                        value={row.value}
                        onChange={(e) =>
                          setDraftHeaderRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)),
                          )
                        }
                        placeholder="Header Value"
                        className="flex-1 rounded border border-slate-200 px-2 py-1 font-mono text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={() => setDraftHeaderRows((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded p-1 text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" disabled={saving} onClick={() => void handleSave(false)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              {isZh ? "保存配置" : "Save"}
            </button>
            <button type="button" disabled={saving} onClick={() => void handleSave(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[12px] font-medium text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50">
              <Sparkles className="h-3.5 w-3.5" />
              {isZh ? "保存并设为当前主力" : "Save & Activate"}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/40 p-8 text-center">
          <p className="text-[12.5px] font-medium text-slate-600">{isZh ? "支持同时管理多个独立模型 API（中转站 / DeepSeek / OpenRouter / 本地）" : "Manage multiple standalone model APIs"}</p>
          <p className="mt-1 text-[11px] text-slate-400">{isZh ? "点击左侧「添加独立 API」即可快速接入" : "Click Add Standalone API on the left to start"}</p>
        </div>
      )}
    </div>
    <Agent2ApiCard
      isZh={isZh}
      onAdapted={async () => {
        await fetchList(selectedId);
        await onSyncComplete?.();
      }}
    />
    </div>
  );
}
