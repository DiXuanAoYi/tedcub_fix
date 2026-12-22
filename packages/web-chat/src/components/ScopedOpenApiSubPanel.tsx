import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCode2,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  api,
  type PublicScopedApiKey,
  type ScopedApiScope,
  type VirtualRoom,
} from "../api";

const SCOPE_LABELS: Record<ScopedApiScope, { zh: string; en: string }> = {
  "rooms:read": { zh: "读取会话列表/详情", en: "Read rooms" },
  "messages:read": { zh: "读取会话消息", en: "Read messages" },
  "messages:write": { zh: "写入会话消息", en: "Write messages" },
  "schedules:read": { zh: "读取定时任务", en: "Read schedules" },
  "schedules:write": { zh: "增改删定时任务", en: "Manage schedules" },
  "templates:read": { zh: "读取剧本模板", en: "Read templates" },
  "templates:write": { zh: "实例化剧本模板", en: "Instantiate templates" },
  "mission:read": { zh: "读取运行总览", en: "Read mission control" },
  "audit:read": { zh: "读取统一审计日志", en: "Read audit logs" },
  "plugins:read": { zh: "读取已装本地插件", en: "Read local plugins" },
};

export function ScopedOpenApiSubPanel({
  isEn,
  rooms = [],
}: {
  isEn: boolean;
  rooms?: VirtualRoom[];
}) {
  const [keys, setKeys] = useState<PublicScopedApiKey[]>([]);
  const [availableScopes, setAvailableScopes] = useState<ScopedApiScope[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create form
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<ScopedApiScope[]>([
    "rooms:read",
    "messages:read",
  ]);
  const [selectedRoomIds, setSelectedRoomIds] = useState<string[]>([]);
  const [rateLimit, setRateLimit] = useState(60);
  const [expiresDays, setExpiresDays] = useState("");
  const [creating, setCreating] = useState(false);

  // One-time revealed plaintext token banner
  const [revealedToken, setRevealedToken] = useState<{ label: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Spec viewer
  const [showSpec, setShowSpec] = useState(false);
  const [spec, setSpec] = useState<Record<string, unknown> | null>(null);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listScopedApiKeys();
      setKeys(res.keys);
      setAvailableScopes(res.scopes);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const toggleScope = (scope: ScopedApiScope) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const toggleRoom = (roomId: string) => {
    setSelectedRoomIds((prev) =>
      prev.includes(roomId) ? prev.filter((id) => id !== roomId) : [...prev, roomId],
    );
  };

  const handleCreate = async () => {
    if (!name.trim()) {
      toast.error(isEn ? "Key name is required" : "请填写 API Key 名称");
      return;
    }
    if (selectedScopes.length === 0) {
      toast.error(isEn ? "Select at least one scope" : "至少勾选 1 个权限 Scope");
      return;
    }
    setCreating(true);
    try {
      const days = Number(expiresDays);
      const expiresAt =
        expiresDays.trim() && Number.isFinite(days) && days > 0
          ? new Date(Date.now() + days * 86400 * 1000).toISOString()
          : null;
      const res = await api.createScopedApiKey({
        name: name.trim(),
        description: description.trim() || undefined,
        scopes: selectedScopes,
        roomIds: selectedRoomIds.length > 0 ? selectedRoomIds : undefined,
        rateLimitPerMin: rateLimit,
        expiresAt,
      });
      setRevealedToken({ label: res.key.name, token: res.token });
      setName("");
      setDescription("");
      setSelectedRoomIds([]);
      setExpiresDays("");
      toast.success(isEn ? "API key created" : "已创建 Scoped API Key");
      await loadKeys();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error(isEn ? "Copy failed" : "复制失败");
    }
  };

  const handleToggleEnabled = async (key: PublicScopedApiKey) => {
    setBusyId(key.id);
    try {
      await api.updateScopedApiKey(key.id, { enabled: !key.enabled });
      await loadKeys();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleRotate = async (key: PublicScopedApiKey) => {
    setBusyId(key.id);
    try {
      const res = await api.rotateScopedApiKey(key.id);
      setRevealedToken({ label: `${res.key.name} (rotated)`, token: res.token });
      toast.success(isEn ? "API key rotated" : "已轮换密钥，请立即复制新 Token");
      await loadKeys();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (key: PublicScopedApiKey) => {
    setBusyId(key.id);
    try {
      await api.deleteScopedApiKey(key.id);
      toast.success(isEn ? "API key deleted" : "已删除 API Key");
      await loadKeys();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleSpec = async () => {
    const next = !showSpec;
    setShowSpec(next);
    if (next && !spec) {
      try {
        const res = await api.getScopedOpenApiSpec();
        setSpec(res);
      } catch (err) {
        toast.error((err as Error).message);
      }
    }
  };

  const baseUrl = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:4310";

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4">
        <div>
          <div className="flex items-center gap-2">
            <KeyRound className="h-4.5 w-4.5 text-cyan-600" />
            <h2 className="text-[14.5px] font-semibold text-slate-900">
              {isEn ? "Scoped OpenAPI v1" : "Scoped OpenAPI 出口"}
            </h2>
            <span className="rounded-full bg-cyan-50 px-2 py-0.5 font-mono text-[10.5px] text-cyan-700">
              /api/v1/*
            </span>
          </div>
          <p className="mt-1 text-[12px] text-slate-500">
            {isEn
              ? "Issue SHA-256 hashed API keys with explicit scopes, rate limits, and optional room allowlists. Remote access remains disabled unless LAN access is enabled."
              : "为外部脚本与自动化平台签发 SHA-256 哈希存储的受限 API Key，支持细粒度 Scope、限流与会话白名单。默认仅允许本机访问（未开启局域网访问时远程请求会被拦截）。"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleSpec()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            <span>OpenAPI 3.1</span>
            {showSpec ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => void loadKeys()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12px] text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* One-time revealed token */}
      {revealedToken && (
        <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-amber-900">
              <ShieldCheck className="h-4 w-4" />
              <span>
                {isEn
                  ? `Copy your new API key now (${revealedToken.label}) — shown only once`
                  : `请立即复制新生成的 API Key（${revealedToken.label}）—— 明文仅展示这一次`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setRevealedToken(null)}
              className="text-[11.5px] text-amber-800 hover:underline"
            >
              {isEn ? "Dismiss" : "已知晓关闭"}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 overflow-x-auto rounded-lg border border-amber-200 bg-white px-3 py-2 font-mono text-[12px] text-slate-900">
              {revealedToken.token}
            </code>
            <button
              type="button"
              onClick={() => void handleCopy(revealedToken.token)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-600 px-3 py-2 text-[12px] font-medium text-white hover:bg-amber-700"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? (isEn ? "Copied" : "已复制") : isEn ? "Copy" : "复制"}</span>
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg bg-slate-900 px-3 py-2 font-mono text-[11px] text-slate-100">
            {`curl -H "Authorization: Bearer ${revealedToken.token}" "${baseUrl}/api/v1/meta"`}
          </pre>
        </div>
      )}

      {showSpec && (
        <pre className="max-h-72 overflow-auto rounded-2xl border border-slate-200 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-slate-100">
          {spec ? JSON.stringify(spec, null, 2) : isEn ? "Loading spec…" : "正在加载 OpenAPI 规范…"}
        </pre>
      )}

      {/* Create Key Form */}
      <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4">
        <h3 className="text-[13px] font-semibold text-slate-900">
          {isEn ? "Create Scoped API Key" : "新建 Scoped API Key"}
        </h3>
        <div className="grid gap-3 md:grid-cols-3">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={isEn ? "Key name (e.g. CI Bot)" : "名称（如：CI 自动化机器人）"}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px] outline-none focus:border-slate-400"
          />
          <input
            type="number"
            min={1}
            max={600}
            value={rateLimit}
            onChange={(e) => setRateLimit(Math.max(1, Number(e.target.value) || 60))}
            placeholder={isEn ? "Rate limit / min" : "每分钟限流"}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px] outline-none focus:border-slate-400"
          />
          <input
            type="number"
            min={1}
            value={expiresDays}
            onChange={(e) => setExpiresDays(e.target.value)}
            placeholder={isEn ? "Expires in days (empty = never)" : "有效天数（留空永不过期）"}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px] outline-none focus:border-slate-400"
          />
        </div>
        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={isEn ? "Optional description" : "备注用途（可选）"}
          className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px] outline-none focus:border-slate-400"
        />

        <div>
          <div className="mb-1.5 text-[11.5px] font-medium text-slate-600">
            {isEn ? "Permission Scopes" : "授权 Scopes"}
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {(availableScopes.length > 0 ? availableScopes : (Object.keys(SCOPE_LABELS) as ScopedApiScope[])).map(
              (scope) => {
                const checked = selectedScopes.includes(scope);
                const label = SCOPE_LABELS[scope];
                return (
                  <label
                    key={scope}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] transition ${
                      checked
                        ? "border-cyan-300 bg-cyan-50/70 text-cyan-900"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScope(scope)}
                      className="rounded"
                    />
                    <span className="truncate font-mono text-[10.5px]">{scope}</span>
                    <span className="ml-auto shrink-0 text-[10.5px] text-slate-500">
                      {label ? (isEn ? label.en : label.zh) : ""}
                    </span>
                  </label>
                );
              },
            )}
          </div>
        </div>

        {rooms.length > 0 && (
          <div>
            <div className="mb-1.5 text-[11.5px] font-medium text-slate-600">
              {isEn
                ? "Restrict to Rooms (optional — empty means all rooms)"
                : "限定可访问会话（可选，不勾选表示全部会话）"}
            </div>
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {rooms.map((r) => {
                const active = selectedRoomIds.includes(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => toggleRoom(r.id)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] transition ${
                      active
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {r.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={creating}
            onClick={() => void handleCreate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            <span>{isEn ? "Generate Key" : "签发 API Key"}</span>
          </button>
        </div>
      </div>

      {/* Existing Keys */}
      <div className="space-y-2.5">
        {loading && keys.length === 0 ? (
          <div className="flex items-center justify-center py-10 text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : keys.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white py-10 text-center text-[12px] text-slate-400">
            {isEn ? "No scoped API keys created yet." : "尚未签发任何 Scoped API Key"}
          </div>
        ) : (
          keys.map((key) => {
            const busy = busyId === key.id;
            return (
              <div
                key={key.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-slate-900">{key.name}</span>
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-700">
                      tcub_{key.prefix}_••••
                    </code>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        key.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {key.enabled ? (isEn ? "Active" : "已启用") : isEn ? "Disabled" : "已停用"}
                    </span>
                  </div>
                  {key.description && (
                    <p className="text-[11.5px] text-slate-500">{key.description}</p>
                  )}
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {key.scopes.map((s) => (
                      <span
                        key={s}
                        className="rounded bg-cyan-50 px-1.5 py-0.5 font-mono text-[10px] text-cyan-800"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-[10.5px] text-slate-400">
                    <span>
                      {isEn ? "Rate" : "限流"}: {key.rateLimitPerMin}/min
                    </span>
                    <span>
                      {isEn ? "Requests" : "调用"}: {key.requestCount}
                    </span>
                    <span>
                      {isEn ? "Rooms" : "会话"}:{" "}
                      {key.roomIds && key.roomIds.length > 0 ? key.roomIds.length : isEn ? "All" : "全部"}
                    </span>
                    {key.expiresAt && (
                      <span>
                        {isEn ? "Expires" : "过期"}: {new Date(key.expiresAt).toLocaleDateString()}
                      </span>
                    )}
                    {key.lastUsedAt && (
                      <span>
                        {isEn ? "Last used" : "最近调用"}:{" "}
                        {new Date(key.lastUsedAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleEnabled(key)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11.5px] text-slate-700 hover:bg-slate-50"
                  >
                    {key.enabled ? (isEn ? "Disable" : "停用") : isEn ? "Enable" : "启用"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRotate(key)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11.5px] text-slate-700 hover:bg-slate-50"
                    title={isEn ? "Rotate token" : "轮换密钥"}
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>{isEn ? "Rotate" : "轮换"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(key)}
                    className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                    title={isEn ? "Delete" : "删除"}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
