import React, { useEffect, useState } from "react";
import { Check, Globe2, Loader2, Save, Zap } from "lucide-react";
import { useAppPreferences } from "../preferences";

interface MirrorItem {
  id: string;
  label: string;
  prefix: string;
  enabled: boolean;
  builtin?: boolean;
}

interface GithubMirrorsConfig {
  preferredMirrorId: string;
  customPrefix?: string;
  mirrors: MirrorItem[];
}

export function GithubMirrorsSettingsSection() {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";

  const [cfg, setCfg] = useState<GithubMirrorsConfig | null>(null);
  const [customPrefix, setCustomPrefix] = useState("");
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResults, setProbeResults] = useState<
    Record<string, { ok: boolean; latencyMs: number; status?: number }>
  >({});
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/settings/github-mirrors")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: GithubMirrorsConfig | null) => {
        if (!data) return;
        setCfg(data);
        setCustomPrefix(data.customPrefix || "");
      })
      .catch(() => {});
  }, []);

  const handleSave = async () => {
    if (!cfg) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/settings/github-mirrors", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preferredMirrorId: cfg.preferredMirrorId,
          customPrefix: customPrefix.trim(),
          mirrors: cfg.mirrors,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.config) {
        setCfg(data.config);
        setCustomPrefix(data.config.customPrefix || "");
      }
      setNotice({
        kind: "ok",
        text: isZh
          ? "全局 GitHub 加速镜像配置已保存（对 Agent2API、插件仓库克隆与版本检查均生效）"
          : "Global GitHub mirrors saved (applies to Agent2API, plugin clones, and updates)",
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "保存失败" });
    } finally {
      setSaving(false);
    }
  };

  const handleProbe = async () => {
    setProbing(true);
    setNotice(null);
    try {
      await handleSave();
      const res = await fetch("/api/settings/github-mirrors/test", { method: "POST" });
      const data = await res.json();
      if (Array.isArray(data.results)) {
        const map: Record<string, { ok: boolean; latencyMs: number; status?: number }> = {};
        for (const r of data.results) {
          map[r.id] = { ok: Boolean(r.ok), latencyMs: Number(r.latencyMs || 0), status: r.status };
        }
        setProbeResults(map);
      }
    } catch {
      setNotice({ kind: "err", text: isZh ? "测速请求失败" : "Mirror probe failed" });
    } finally {
      setProbing(false);
    }
  };

  if (!cfg) return null;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-900">
            <Globe2 className="h-4 w-4 text-slate-500" />
            {isZh ? "GitHub 加速镜像源（全局生效）" : "Global GitHub Download Mirrors"}
          </h3>
          <p className="mt-0.5 text-[11.5px] text-slate-500">
            {isZh
              ? "默认优先使用 GitHub 官方直连（适配代理环境）；当直连网络异常或超时时，自动并发测速并优先切换至最快的加速镜像源，若单源无资源或下载中断则顺次切换下一个。"
              : "Defaults to GitHub Direct (proxy-friendly). On network issues, auto-benchmarks mirrors and switches to the fastest available source with sequential failover."}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={probing || saving}
            onClick={() => void handleProbe()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {probing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
            {isZh ? "一键测速" : "Test Speed"}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {isZh ? "保存" : "Save"}
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-lg px-3 py-2 text-[11.5px] ${
            notice.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="space-y-1.5 rounded-xl border border-slate-200/80 bg-white p-3">
        {cfg.mirrors.map((m) => {
          const isPref = cfg.preferredMirrorId === m.id;
          const probe = probeResults[m.id];
          return (
            <div
              key={m.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-2.5 py-1.5 text-[11.5px]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <input
                  type="checkbox"
                  checked={m.enabled}
                  onChange={(e) =>
                    setCfg((prev) =>
                      prev
                        ? {
                            ...prev,
                            mirrors: prev.mirrors.map((item) =>
                              item.id === m.id ? { ...item, enabled: e.target.checked } : item,
                            ),
                          }
                        : prev,
                    )
                  }
                  className="rounded border-slate-300"
                />
                <span className="font-medium text-slate-800">{m.label}</span>
                {m.prefix && <span className="truncate font-mono text-[10.5px] text-slate-400">{m.prefix}</span>}
              </div>
              <div className="flex items-center gap-2">
                {probe && (
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                      probe.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-600"
                    }`}
                  >
                    {probe.ok ? `${probe.latencyMs}ms` : isZh ? "不可达" : "Timeout"}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setCfg((prev) => (prev ? { ...prev, preferredMirrorId: m.id } : prev))}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition ${
                    isPref
                      ? "bg-slate-900 text-white"
                      : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {isPref && <Check className="h-3 w-3" />}
                  {isPref ? (isZh ? "首选" : "Primary") : isZh ? "设为首选" : "Set Primary"}
                </button>
              </div>
            </div>
          );
        })}

        <div className="pt-2">
          <div className="mb-1 text-[11px] font-medium text-slate-500">
            {isZh ? "自定义镜像前缀（可选，支持自建 Cloudflare Worker 加速域名）" : "Custom Mirror Prefix (optional)"}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={customPrefix}
              onChange={(e) => setCustomPrefix(e.target.value)}
              placeholder="https://your-gh-mirror.example.com/"
              className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-slate-400"
            />
            {customPrefix.trim() && (
              <button
                type="button"
                onClick={() => setCfg((prev) => (prev ? { ...prev, preferredMirrorId: "custom" } : prev))}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${
                  cfg.preferredMirrorId === "custom"
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {cfg.preferredMirrorId === "custom" ? (isZh ? "当前首选" : "Primary") : isZh ? "优先使用" : "Prefer"}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
