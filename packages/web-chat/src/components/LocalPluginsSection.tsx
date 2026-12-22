import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileCode2,
  FolderPlus,
  Loader2,
  Package,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  api,
  type InstalledLocalPlugin,
  type LocalPluginsListResponse,
  type LocalPluginValidationResult,
} from "../api";

const SAMPLE_MANIFEST = {
  manifestVersion: 1,
  id: "demo-release-checklist",
  name: "Release Checklist Helper",
  version: "1.0.0",
  description: "Sample Tedcub Plugin Manifest v1 package with a skill and a reusable workflow template.",
  author: "Tedcub",
  permissions: ["skills:read", "templates:contribute"],
  capabilities: {
    skills: [
      {
        id: "release-checklist",
        name: "Release Checklist",
        entry: "skills/release-checklist.md",
        description: "Pre-release verification checklist skill.",
      },
    ],
    templates: [
      {
        id: "release-review-room",
        name: "发版验收清单",
        kind: "direct",
        description: "快速发起一次发版前验收会话。",
        sopGoal: "逐项核对类型检查、单测、构建产物与变更说明。",
      },
    ],
  },
};

const SAMPLE_FILES: Record<string, string> = {
  "skills/release-checklist.md":
    "# Release Checklist\n\n1. Run typecheck\n2. Run unit tests\n3. Verify production bundles\n4. Check git diff and release notes\n",
};

export function LocalPluginsSection({ isZh }: { isZh: boolean }) {
  const [data, setData] = useState<LocalPluginsListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [dirPath, setDirPath] = useState("");
  const [manifestJson, setManifestJson] = useState("");
  const [showJsonInput, setShowJsonInput] = useState(false);
  const [validation, setValidation] = useState<LocalPluginValidationResult | null>(null);
  const [installing, setInstalling] = useState(false);

  const [showSchema, setShowSchema] = useState(false);
  const [schema, setSchema] = useState<Record<string, unknown> | null>(null);
  const [skillPreview, setSkillPreview] = useState<{ title: string; content: string } | null>(null);

  const loadPlugins = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listLocalPlugins();
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlugins();
  }, [loadPlugins]);

  const handleValidate = async () => {
    setError(null);
    setNotice(null);
    setValidation(null);
    try {
      if (showJsonInput && manifestJson.trim()) {
        const parsed = JSON.parse(manifestJson) as unknown;
        const res = await api.validateLocalPlugin({ manifest: parsed });
        setValidation(res);
      } else if (dirPath.trim()) {
        const res = await api.validateLocalPlugin({ dirPath: dirPath.trim() });
        setValidation(res);
      } else {
        setError(isZh ? "请先填写本地插件目录路径或展开 JSON 清单。" : "Enter a local plugin directory path or JSON manifest.");
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleInstallDir = async () => {
    if (!dirPath.trim()) return;
    setInstalling(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.installLocalPlugin({ dirPath: dirPath.trim(), enableIfSafe: true });
      setDirPath("");
      setValidation(null);
      setNotice(
        res.plugin.requiresReview
          ? isZh
            ? `已安装「${res.plugin.manifest.name}」（含高权限 Hook，已默认停用待审核）`
            : `Installed "${res.plugin.manifest.name}" (disabled pending review due to hooks)`
          : isZh
            ? `已安装本地插件「${res.plugin.manifest.name}」`
            : `Installed local plugin "${res.plugin.manifest.name}"`,
      );
      await loadPlugins();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setInstalling(false);
    }
  };

  const handleInstallManifestJson = async () => {
    if (!manifestJson.trim()) return;
    setInstalling(true);
    setError(null);
    setNotice(null);
    try {
      const parsed = JSON.parse(manifestJson) as unknown;
      const res = await api.installLocalPlugin({ manifest: parsed, enableIfSafe: true });
      setManifestJson("");
      setValidation(null);
      setNotice(
        isZh
          ? `已从 Manifest 安装「${res.plugin.manifest.name}」`
          : `Installed "${res.plugin.manifest.name}" from manifest JSON`,
      );
      await loadPlugins();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setInstalling(false);
    }
  };

  const handleInstallSample = async () => {
    setInstalling(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.installLocalPlugin({
        manifest: SAMPLE_MANIFEST,
        files: SAMPLE_FILES,
        enableIfSafe: true,
      });
      setNotice(
        isZh
          ? `已安装示例插件「${res.plugin.manifest.name}」`
          : `Installed sample plugin "${res.plugin.manifest.name}"`,
      );
      await loadPlugins();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setInstalling(false);
    }
  };

  const handleToggle = async (plugin: InstalledLocalPlugin) => {
    setBusyId(plugin.id);
    setError(null);
    try {
      await api.setLocalPluginEnabled(plugin.id, !plugin.enabled);
      await loadPlugins();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleReload = async (plugin: InstalledLocalPlugin) => {
    setBusyId(plugin.id);
    setError(null);
    setNotice(null);
    try {
      await api.reloadLocalPlugin(plugin.id);
      setNotice(isZh ? `已重新加载「${plugin.manifest.name}」` : `Reloaded "${plugin.manifest.name}"`);
      await loadPlugins();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncTemplates = async (plugin: InstalledLocalPlugin) => {
    setBusyId(plugin.id);
    setError(null);
    setNotice(null);
    try {
      const res = await api.syncLocalPluginTemplates(plugin.id);
      setNotice(
        isZh
          ? `模板同步完成：新增 ${res.createdCount} 个，跳过重复 ${res.skippedCount} 个`
          : `Templates synced: ${res.createdCount} created, ${res.skippedCount} skipped`,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleUninstall = async (plugin: InstalledLocalPlugin) => {
    setBusyId(plugin.id);
    setError(null);
    setNotice(null);
    try {
      await api.uninstallLocalPlugin(plugin.id);
      setNotice(isZh ? `已卸载「${plugin.manifest.name}」` : `Uninstalled "${plugin.manifest.name}"`);
      await loadPlugins();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleSchema = async () => {
    const next = !showSchema;
    setShowSchema(next);
    if (next && !schema) {
      try {
        const s = await api.getLocalPluginManifestSchema();
        setSchema(s);
      } catch (err) {
        setError((err as Error).message);
      }
    }
  };

  const handlePreviewSkill = async (pluginId: string, skillId: string, skillName: string) => {
    setError(null);
    try {
      const res = await api.readLocalPluginSkill(pluginId, skillId);
      setSkillPreview({ title: `${pluginId} / ${skillName}`, content: res.content });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-teal-600" />
            <h3 className="text-[13.5px] font-semibold text-slate-900">
              {isZh ? "本地插件协议 (Manifest v1)" : "Local Plugins (Manifest v1)"}
            </h3>
            {data && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600">
                {data.summary.enabled}/{data.summary.total} {isZh ? "已启用" : "enabled"}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11.5px] text-slate-500">
            {isZh
              ? "安装遵循 tedcub-plugin.json v1 规范的本地扩展包（支持 Skills / MCP / Templates / Hooks；含执行 Hook 的插件默认停用待审核）。"
              : "Install local packages following tedcub-plugin.json v1 (Skills / MCP / Templates / Hooks; plugins with hooks start disabled pending review)."}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleToggleSchema()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            <span>{isZh ? "规范 Schema" : "Schema"}</span>
            {showSchema ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={() => void loadPlugins()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
            title={isZh ? "刷新" : "Refresh"}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11.5px] text-emerald-700">
          {notice}
        </div>
      )}

      {/* Install Controls */}
      <div className="space-y-2 rounded-xl border border-slate-200/70 bg-slate-50/70 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={dirPath}
            onChange={(e) => setDirPath(e.target.value)}
            placeholder={
              isZh
                ? "输入含 tedcub-plugin.json 的本地目录绝对路径…"
                : "Absolute path to folder containing tedcub-plugin.json…"
            }
            className="min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-800 outline-none focus:border-slate-400"
          />
          <button
            type="button"
            onClick={() => void handleValidate()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-100"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{isZh ? "预检校验" : "Validate"}</span>
          </button>
          <button
            type="button"
            disabled={installing || !dirPath.trim()}
            onClick={() => void handleInstallDir()}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {installing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderPlus className="h-3.5 w-3.5" />}
            <span>{isZh ? "安装目录" : "Install Dir"}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => setShowJsonInput((v) => !v)}
            className="text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline"
          >
            {showJsonInput
              ? isZh
                ? "收起 JSON 清单安装"
                : "Hide JSON manifest install"
              : isZh
                ? "改为粘贴 Manifest v1 JSON"
                : "Or paste Manifest v1 JSON"}
          </button>
          <button
            type="button"
            disabled={installing}
            onClick={() => void handleInstallSample()}
            className="inline-flex items-center gap-1 font-medium text-teal-700 hover:text-teal-900 disabled:opacity-50"
          >
            <Sparkles className="h-3 w-3" />
            <span>{isZh ? "安装示例插件" : "Install Sample"}</span>
          </button>
        </div>

        {showJsonInput && (
          <div className="space-y-2 pt-1">
            <textarea
              value={manifestJson}
              onChange={(e) => setManifestJson(e.target.value)}
              rows={5}
              placeholder={JSON.stringify({ manifestVersion: 1, id: "my-plugin", name: "My Plugin", version: "1.0.0" }, null, 2)}
              className="w-full rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11px] text-slate-800 outline-none focus:border-slate-400"
            />
            <button
              type="button"
              disabled={installing || !manifestJson.trim()}
              onClick={() => void handleInstallManifestJson()}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <span>{isZh ? "从 JSON 安装" : "Install JSON"}</span>
            </button>
          </div>
        )}

        {validation && (
          <div
            className={`rounded-lg border px-3 py-2 text-[11.5px] ${
              validation.ok
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {validation.ok ? (
              <div>
                <div className="font-medium">
                  {isZh ? "校验通过" : "Manifest valid"}: {validation.manifest?.name} ({validation.manifest?.id}@{validation.manifest?.version})
                </div>
                {validation.requiresReview && (
                  <div className="mt-0.5 text-amber-700">
                    {isZh ? "提示：包含执行 Hook，安装后将默认停用等待人工启用。" : "Note: Contains hooks; will start disabled pending review."}
                  </div>
                )}
              </div>
            ) : (
              <ul className="list-disc space-y-0.5 pl-4">
                {(validation.errors || [validation.error || "Invalid manifest"]).map((msg, i) => (
                  <li key={i}>{msg}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {showSchema && (
        <pre className="max-h-60 overflow-auto rounded-xl border border-slate-200 bg-slate-950 p-3 font-mono text-[10.5px] leading-relaxed text-slate-100">
          {schema ? JSON.stringify(schema, null, 2) : isZh ? "加载 Schema 中…" : "Loading schema…"}
        </pre>
      )}

      {skillPreview && (
        <div className="space-y-1.5 rounded-xl border border-teal-200 bg-teal-50/50 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] font-semibold text-teal-900">{skillPreview.title}</span>
            <button
              type="button"
              onClick={() => setSkillPreview(null)}
              className="text-[11px] text-teal-700 hover:underline"
            >
              {isZh ? "关闭" : "Close"}
            </button>
          </div>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-2 font-mono text-[11px] text-slate-700">
            {skillPreview.content}
          </pre>
        </div>
      )}

      {/* Installed list */}
      <div className="space-y-2">
        {data && data.plugins.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-[11.5px] text-slate-400">
            {isZh ? "尚未安装任何本地 Manifest v1 插件" : "No local Manifest v1 plugins installed yet"}
          </div>
        ) : (
          (data?.plugins || []).map((plugin) => {
            const caps = plugin.manifest.capabilities;
            const busy = busyId === plugin.id;
            return (
              <div
                key={plugin.id}
                className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[12.5px] font-semibold text-slate-900">
                        {plugin.manifest.name}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                        {plugin.id}@{plugin.manifest.version}
                      </span>
                      {plugin.requiresReview && !plugin.enabled && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                          <ShieldAlert className="h-3 w-3" />
                          {isZh ? "待审核启用" : "Needs review"}
                        </span>
                      )}
                    </div>
                    {plugin.manifest.description && (
                      <p className="mt-0.5 text-[11.5px] text-slate-500">
                        {plugin.manifest.description}
                      </p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-600">
                      {caps?.skills?.map((sk) => (
                        <button
                          key={sk.id}
                          type="button"
                          onClick={() => void handlePreviewSkill(plugin.id, sk.id, sk.name)}
                          className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-teal-700 hover:bg-teal-100"
                        >
                          Skill: {sk.name}
                        </button>
                      ))}
                      {caps?.templates && caps.templates.length > 0 && (
                        <span className="rounded bg-violet-50 px-1.5 py-0.5 text-violet-700">
                          Templates: {caps.templates.length}
                        </span>
                      )}
                      {caps?.mcpServers && caps.mcpServers.length > 0 && (
                        <span className="rounded bg-sky-50 px-1.5 py-0.5 text-sky-700">
                          MCP: {caps.mcpServers.length}
                        </span>
                      )}
                      {caps?.hooks && caps.hooks.length > 0 && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-700">
                          Hooks: {caps.hooks.length}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggle(plugin)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                        plugin.enabled
                          ? "bg-emerald-600 text-white hover:bg-emerald-700"
                          : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {plugin.enabled ? (isZh ? "已启用" : "Enabled") : isZh ? "启用" : "Enable"}
                    </button>
                    {caps?.templates && caps.templates.length > 0 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSyncTemplates(plugin)}
                        className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                      >
                        {isZh ? "同步模板" : "Sync Tpl"}
                      </button>
                    )}
                    {plugin.source === "directory" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReload(plugin)}
                        className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
                        title={isZh ? "重载" : "Reload"}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleUninstall(plugin)}
                      className="rounded-lg border border-rose-200 p-1 text-rose-600 hover:bg-rose-50"
                      title={isZh ? "卸载" : "Uninstall"}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
