import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
  Webhook,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import {
  api,
  type HookPhase,
  type LifecycleEventName,
  type LifecycleHookRule,
  type PublicWebhookRule,
} from "../api";

interface WebhooksHooksSubPanelProps {
  isEn: boolean;
}

const EVENT_LABELS: Record<LifecycleEventName, { zh: string; en: string }> = {
  "turn.started": { zh: "回合开始", en: "turn.started" },
  "turn.completed": { zh: "回合完成", en: "turn.completed" },
  "turn.failed": { zh: "回合失败", en: "turn.failed" },
  "turn.aborted": { zh: "回合中止", en: "turn.aborted" },
  "approval.requested": { zh: "等待审批", en: "approval.requested" },
  "template.instantiated": { zh: "模板实例化", en: "template.instantiated" },
};

const PHASE_LABELS: Record<HookPhase, { zh: string; en: string }> = {
  pre_turn: { zh: "回合前 (pre_turn)", en: "pre_turn" },
  post_turn: { zh: "回合后 (post_turn)", en: "post_turn" },
  pre_tool: { zh: "工具前 (pre_tool)", en: "pre_tool" },
  post_tool: { zh: "工具后 (post_tool)", en: "post_tool" },
  on_error: { zh: "失败时 (on_error)", en: "on_error" },
  on_abort: { zh: "中止时 (on_abort)", en: "on_abort" },
};

const DEFAULT_EVENTS: LifecycleEventName[] = [
  "turn.completed",
  "turn.failed",
  "turn.aborted",
  "approval.requested",
];

function formatTimeShort(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export const WebhooksHooksSubPanel = React.memo(function WebhooksHooksSubPanel({
  isEn,
}: WebhooksHooksSubPanelProps) {
  const [webhooks, setWebhooks] = useState<PublicWebhookRule[]>([]);
  const [availableEvents, setAvailableEvents] = useState<LifecycleEventName[]>(DEFAULT_EVENTS);
  const [hooks, setHooks] = useState<LifecycleHookRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lastTestOutput, setLastTestOutput] = useState<{ title: string; ok: boolean; text: string } | null>(null);

  // Webhook creation modal
  const [showWhForm, setShowWhForm] = useState(false);
  const [whName, setWhName] = useState("");
  const [whUrl, setWhUrl] = useState("");
  const [whSecret, setWhSecret] = useState("");
  const [whEvents, setWhEvents] = useState<LifecycleEventName[]>(["turn.completed", "turn.failed"]);
  const [whLoopback, setWhLoopback] = useState(false);
  const [whTimeout, setWhTimeout] = useState("5000");

  // Hook creation modal
  const [showHookForm, setShowHookForm] = useState(false);
  const [hookName, setHookName] = useState("");
  const [hookPhase, setHookPhase] = useState<HookPhase>("post_turn");
  const [hookCommand, setHookCommand] = useState("");
  const [hookArgs, setHookArgs] = useState("");
  const [hookCwd, setHookCwd] = useState("");
  const [hookTimeout, setHookTimeout] = useState("5000");
  const [hookEnabled, setHookEnabled] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [whRes, hkRes] = await Promise.all([api.listWebhooks(), api.listHooks()]);
      setWebhooks(whRes.webhooks || []);
      if (whRes.availableEvents?.length) setAvailableEvents(whRes.availableEvents);
      setHooks(hkRes.hooks || []);
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Failed to load rules" : "加载规则失败"));
    } finally {
      setLoading(false);
    }
  }, [isEn]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const toggleWhEvent = (ev: LifecycleEventName) => {
    setWhEvents((prev) => (prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev]));
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (whEvents.length === 0) {
      toast.error(isEn ? "Select at least one event" : "请至少选择一个触发事件");
      return;
    }
    setBusyId("wh:create");
    try {
      await api.createWebhook({
        name: whName.trim(),
        url: whUrl.trim(),
        secret: whSecret.trim() || undefined,
        events: whEvents,
        allowLoopback: whLoopback,
        timeoutMs: Number(whTimeout) || 5000,
        enabled: true,
      });
      toast.success(isEn ? "Webhook added" : "已添加出站 Webhook");
      setShowWhForm(false);
      setWhName("");
      setWhUrl("");
      setWhSecret("");
      setWhLoopback(false);
      await loadAll();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Create failed" : "创建失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleWebhook = async (wh: PublicWebhookRule) => {
    setBusyId(`wh:tog:${wh.id}`);
    try {
      await api.updateWebhook(wh.id, { enabled: !wh.enabled });
      await loadAll();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Update failed" : "更新失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    setBusyId(`wh:del:${id}`);
    try {
      await api.deleteWebhook(id);
      toast.success(isEn ? "Webhook deleted" : "已删除 Webhook");
      await loadAll();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Delete failed" : "删除失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleTestWebhook = async (wh: PublicWebhookRule) => {
    setBusyId(`wh:test:${wh.id}`);
    try {
      const res = await api.testWebhook(wh.id);
      setLastTestOutput({
        title: `Webhook · ${wh.name}`,
        ok: res.ok,
        text: `HTTP ${res.status ?? "ERR"} · ${res.durationMs}ms${res.error ? `\n${res.error}` : ""}`,
      });
      if (res.ok) toast.success(isEn ? `Test OK (${res.status}, ${res.durationMs}ms)` : `测试成功 (HTTP ${res.status}, ${res.durationMs}ms)`);
      else toast.error(res.error || (isEn ? "Webhook test failed" : "Webhook 测试失败"));
      await loadAll();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Test failed" : "测试失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateHook = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId("hk:create");
    try {
      const args = hookArgs
        .split(/\s+/)
        .map((x) => x.trim())
        .filter(Boolean);
      await api.createHook({
        name: hookName.trim(),
        phase: hookPhase,
        command: hookCommand.trim(),
        args,
        cwd: hookCwd.trim() || undefined,
        timeoutMs: Number(hookTimeout) || 5000,
        enabled: hookEnabled,
      });
      toast.success(isEn ? "Lifecycle hook added" : "已添加生命周期 Hook");
      setShowHookForm(false);
      setHookName("");
      setHookCommand("");
      setHookArgs("");
      setHookCwd("");
      setHookEnabled(false);
      await loadAll();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Create failed" : "创建失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleHook = async (hk: LifecycleHookRule) => {
    setBusyId(`hk:tog:${hk.id}`);
    try {
      await api.updateHook(hk.id, { enabled: !hk.enabled });
      await loadAll();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Update failed" : "更新失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteHook = async (id: string) => {
    setBusyId(`hk:del:${id}`);
    try {
      await api.deleteHook(id);
      toast.success(isEn ? "Hook deleted" : "已删除 Hook");
      await loadAll();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Delete failed" : "删除失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleTestHook = async (hk: LifecycleHookRule) => {
    setBusyId(`hk:test:${hk.id}`);
    try {
      const res = await api.testHook(hk.id);
      setLastTestOutput({
        title: `Hook · ${hk.name}`,
        ok: res.ok,
        text: `exit=${res.exitCode ?? "ERR"} · ${res.durationMs}ms${res.error ? `\n${res.error}` : ""}${res.output ? `\n${res.output}` : ""}`,
      });
      if (res.ok) toast.success(isEn ? `Hook exited 0 (${res.durationMs}ms)` : `Hook 测试通过 (${res.durationMs}ms)`);
      else toast.error(res.error || (isEn ? "Hook test failed" : "Hook 测试失败"));
      await loadAll();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Test failed" : "测试失败"));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Last test output banner */}
      {lastTestOutput && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-[12px] ${
            lastTestOutput.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-semibold">
              {lastTestOutput.ok ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : (
                <XCircle className="h-4 w-4 text-rose-600" />
              )}
              <span>{lastTestOutput.title}</span>
            </div>
            <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[11px] opacity-90">
              {lastTestOutput.text}
            </pre>
          </div>
          <button
            type="button"
            onClick={() => setLastTestOutput(null)}
            className="rounded p-1 opacity-60 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Outbound Webhooks Section */}
      <section className="rounded-xl border border-slate-200/80 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <Webhook className="h-4 w-4 text-indigo-600" />
            <h2 className="text-[13.5px] font-semibold text-slate-900">
              {isEn ? "Outbound Webhooks" : "出站 Webhook"}
            </h2>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600">
              {webhooks.length}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => setShowWhForm(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isEn ? "Add Webhook" : "新增 Webhook"}</span>
            </button>
          </div>
        </div>

        {webhooks.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12px] text-slate-400">
            {isEn
              ? "No outbound webhooks yet. Notify Slack, Feishu, DingTalk, or your backend on turn events."
              : "暂未配置出站 Webhook。可订阅回合完成、失败、中止、审批与模板启动事件（支持 HMAC-SHA256 签名）。"}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {webhooks.map((wh) => (
              <div key={wh.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-slate-900">{wh.name}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        wh.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {wh.enabled ? (isEn ? "Enabled" : "已启用") : isEn ? "Disabled" : "已停用"}
                    </span>
                    {wh.hasSecret && (
                      <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                        HMAC-SHA256
                      </span>
                    )}
                    {wh.allowLoopback && (
                      <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                        Loopback
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-[11px] text-slate-500">{wh.url}</div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                    {wh.events.map((ev) => (
                      <span key={ev} className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                        {isEn ? EVENT_LABELS[ev]?.en || ev : EVENT_LABELS[ev]?.zh || ev}
                      </span>
                    ))}
                    {wh.lastTriggeredAt && (
                      <span className="ml-1 text-slate-400">
                        {isEn ? "Last:" : "最近："} {formatTimeShort(wh.lastTriggeredAt)}
                        {wh.lastStatus != null ? ` (HTTP ${wh.lastStatus})` : ""}
                        {wh.lastError ? ` · ${wh.lastError}` : ""}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyId === `wh:test:${wh.id}`}
                    onClick={() => void handleTestWebhook(wh)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {busyId === `wh:test:${wh.id}` ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Play className="h-3 w-3" />
                    )}
                    <span>{isEn ? "Test" : "测试"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === `wh:tog:${wh.id}`}
                    onClick={() => void handleToggleWebhook(wh)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {wh.enabled ? (isEn ? "Disable" : "停用") : isEn ? "Enable" : "启用"}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === `wh:del:${wh.id}`}
                    onClick={() => void handleDeleteWebhook(wh.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Lifecycle Hooks Section */}
      <section className="rounded-xl border border-slate-200/80 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-emerald-600" />
            <h2 className="text-[13.5px] font-semibold text-slate-900">
              {isEn ? "Lifecycle Hooks (Local Commands)" : "轻量生命周期 Hooks（本地命令）"}
            </h2>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600">
              {hooks.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowHookForm(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-emerald-700"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isEn ? "Add Hook" : "新增 Hook"}</span>
          </button>
        </div>

        <div className="border-b border-amber-100 bg-amber-50/70 px-4 py-2 text-[11px] text-amber-800">
          {isEn
            ? "Security: Hooks run directly via execFile (no shell) and writes/tests are restricted to the local desktop."
            : "安全边界：Hook 通过 execFile 直接执行（无 shell 拼接），事件 JSON 通过 stdin/env 传入；仅本机桌面端允许增删改与测试。"}
        </div>

        {hooks.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12px] text-slate-400">
            {isEn
              ? "No lifecycle hooks configured (pre_turn / post_turn / on_error / on_abort)."
              : "暂未配置生命周期 Hook（支持 pre_turn / post_turn / on_error / on_abort）。"}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {hooks.map((hk) => (
              <div key={hk.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-slate-900">{hk.name}</span>
                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-indigo-700">
                      {isEn ? PHASE_LABELS[hk.phase]?.en || hk.phase : PHASE_LABELS[hk.phase]?.zh || hk.phase}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        hk.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {hk.enabled ? (isEn ? "Enabled" : "已启用") : isEn ? "Disabled" : "已停用"}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-slate-600">
                    {hk.command} {hk.args.join(" ")}
                    {hk.cwd ? <span className="ml-2 text-slate-400">@ {hk.cwd}</span> : null}
                  </div>
                  {hk.lastTriggeredAt && (
                    <div className="text-[10.5px] text-slate-400">
                      {isEn ? "Last:" : "最近："} {formatTimeShort(hk.lastTriggeredAt)}
                      {hk.lastExitCode != null ? ` (exit=${hk.lastExitCode})` : ""}
                      {hk.lastError ? ` · ${hk.lastError}` : ""}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyId === `hk:test:${hk.id}`}
                    onClick={() => void handleTestHook(hk)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {busyId === `hk:test:${hk.id}` ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Play className="h-3 w-3" />
                    )}
                    <span>{isEn ? "Test" : "测试"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === `hk:tog:${hk.id}`}
                    onClick={() => void handleToggleHook(hk)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {hk.enabled ? (isEn ? "Disable" : "停用") : isEn ? "Enable" : "启用"}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === `hk:del:${hk.id}`}
                    onClick={() => void handleDeleteHook(hk.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add Webhook Modal */}
      {showWhForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]">
          <form
            onSubmit={handleCreateWebhook}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-slate-900">
                {isEn ? "New Outbound Webhook" : "新增出站 Webhook"}
              </h3>
              <button
                type="button"
                onClick={() => setShowWhForm(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Name" : "名称"}
                <input
                  value={whName}
                  onChange={(e) => setWhName(e.target.value)}
                  placeholder={isEn ? "Feishu Alert Bot" : "飞书告警机器人"}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px]"
                  required
                />
              </label>
              <label className="block text-[12px] font-medium text-slate-700">
                URL
                <input
                  value={whUrl}
                  onChange={(e) => setWhUrl(e.target.value)}
                  placeholder="https://example.com/webhook"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-[12px]"
                  required
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-[12px] font-medium text-slate-700">
                  {isEn ? "HMAC Secret (optional)" : "签名密钥（可选）"}
                  <input
                    type="password"
                    value={whSecret}
                    onChange={(e) => setWhSecret(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12px]"
                  />
                </label>
                <label className="text-[12px] font-medium text-slate-700">
                  {isEn ? "Timeout (ms)" : "超时 (ms)"}
                  <input
                    type="number"
                    min={1000}
                    max={15000}
                    value={whTimeout}
                    onChange={(e) => setWhTimeout(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12px]"
                  />
                </label>
              </div>
              <div>
                <div className="text-[12px] font-medium text-slate-700">
                  {isEn ? "Events" : "订阅事件"}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {availableEvents.map((ev) => {
                    const checked = whEvents.includes(ev);
                    return (
                      <button
                        key={ev}
                        type="button"
                        onClick={() => toggleWhEvent(ev)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                          checked
                            ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {isEn ? EVENT_LABELS[ev]?.en || ev : EVENT_LABELS[ev]?.zh || ev}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="flex items-center gap-2 text-[11.5px] text-slate-600">
                <input
                  type="checkbox"
                  checked={whLoopback}
                  onChange={(e) => setWhLoopback(e.target.checked)}
                />
                <span>{isEn ? "Allow localhost / loopback address (desktop only)" : "允许回环地址 localhost（仅本机桌面端）"}</span>
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowWhForm(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
              >
                {isEn ? "Cancel" : "取消"}
              </button>
              <button
                type="submit"
                disabled={busyId === "wh:create"}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-[12px] font-medium text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {busyId === "wh:create" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isEn ? "Create" : "创建"}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Hook Modal */}
      {showHookForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]">
          <form
            onSubmit={handleCreateHook}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-slate-900">
                {isEn ? "New Lifecycle Hook" : "新增生命周期 Hook"}
              </h3>
              <button
                type="button"
                onClick={() => setShowHookForm(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Name" : "名称"}
                <input
                  value={hookName}
                  onChange={(e) => setHookName(e.target.value)}
                  placeholder={isEn ? "Post-turn notifier" : "回合结束通知脚本"}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12.5px]"
                  required
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-[12px] font-medium text-slate-700">
                  {isEn ? "Phase" : "触发时机"}
                  <select
                    value={hookPhase}
                    onChange={(e) => setHookPhase(e.target.value as HookPhase)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-[12px]"
                  >
                    {(Object.keys(PHASE_LABELS) as HookPhase[]).map((p) => (
                      <option key={p} value={p}>
                        {isEn ? PHASE_LABELS[p].en : PHASE_LABELS[p].zh}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-[12px] font-medium text-slate-700">
                  {isEn ? "Timeout (ms)" : "超时 (ms)"}
                  <input
                    type="number"
                    min={1000}
                    max={15000}
                    value={hookTimeout}
                    onChange={(e) => setHookTimeout(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-[12px]"
                  />
                </label>
              </div>
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Executable" : "可执行程序"}
                <input
                  value={hookCommand}
                  onChange={(e) => setHookCommand(e.target.value)}
                  placeholder="node"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-[12px]"
                  required
                />
              </label>
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Args (space separated)" : "参数（空格分隔）"}
                <input
                  value={hookArgs}
                  onChange={(e) => setHookArgs(e.target.value)}
                  placeholder="scripts/on-turn-done.mjs"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-[12px]"
                />
              </label>
              <label className="block text-[12px] font-medium text-slate-700">
                {isEn ? "Working Directory (optional)" : "工作目录（可选）"}
                <input
                  value={hookCwd}
                  onChange={(e) => setHookCwd(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-[12px]"
                />
              </label>
              <label className="flex items-center gap-2 text-[11.5px] text-slate-600">
                <input
                  type="checkbox"
                  checked={hookEnabled}
                  onChange={(e) => setHookEnabled(e.target.checked)}
                />
                <span>{isEn ? "Enable immediately after creation" : "创建后立即启用"}</span>
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowHookForm(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
              >
                {isEn ? "Cancel" : "取消"}
              </button>
              <button
                type="submit"
                disabled={busyId === "hk:create"}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-[12px] font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {busyId === "hk:create" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isEn ? "Create" : "创建"}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
});
