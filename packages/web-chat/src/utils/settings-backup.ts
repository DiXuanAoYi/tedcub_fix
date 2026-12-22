import { loadBrowserSettings, saveBrowserSettings, type BuiltinBrowserSettings } from "./browser-settings";
import { loadSafeguardConfig, saveSafeguardConfig, type SafeguardConfig } from "./safeguard-engine";
import {
  loadPromptGroups,
  loadPromptLanguage,
  loadPromptPresets,
  savePromptGroups,
  savePromptLanguage,
  savePromptPresets,
  type PromptLanguage,
  type PromptPresetGroup,
  type PromptPresetItem,
} from "./prompt-presets";

export interface ClientPreferencesBackup {
  browserSettings?: BuiltinBrowserSettings;
  safeguardConfig?: SafeguardConfig;
  promptPresets?: PromptPresetItem[];
  promptGroups?: PromptPresetGroup[];
  promptLang?: PromptLanguage;
}

export function collectClientPreferencesBackup(): ClientPreferencesBackup {
  return {
    browserSettings: loadBrowserSettings(),
    safeguardConfig: loadSafeguardConfig(),
    promptPresets: loadPromptPresets(),
    promptGroups: loadPromptGroups(),
    promptLang: loadPromptLanguage(),
  };
}

export function restoreClientPreferencesBackup(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as Record<string, unknown>;
  const restored: string[] = [];

  if (data.browserSettings && typeof data.browserSettings === "object") {
    saveBrowserSettings(data.browserSettings as BuiltinBrowserSettings);
    restored.push("内置浏览器设置");
  }
  if (data.safeguardConfig && typeof data.safeguardConfig === "object") {
    saveSafeguardConfig(data.safeguardConfig as SafeguardConfig);
    restored.push("多模型安检策略与词库");
  }
  if (Array.isArray(data.promptPresets)) {
    savePromptPresets(data.promptPresets as PromptPresetItem[]);
    restored.push(`提示词预设（${data.promptPresets.length} 条）`);
  }
  if (Array.isArray(data.promptGroups)) {
    savePromptGroups(data.promptGroups as PromptPresetGroup[]);
    restored.push("提示词分组");
  }
  if (data.promptLang === "zh" || data.promptLang === "en") {
    savePromptLanguage(data.promptLang);
    restored.push("提示词语言偏好");
  }
  return restored;
}

/**
 * Downloads a unified redacted backup JSON containing both server-side configs
 * (providers, ASR, GitHub mirrors, contextConfig, webSearch — API keys masked/omitted)
 * and client-side preferences (browserSettings, safeguardConfig, promptPresets/Groups/Lang).
 */
export async function exportFullSettingsBackup(): Promise<{ ok: boolean; fileName?: string; error?: string }> {
  try {
    const res = await fetch("/api/settings/backup", { cache: "no-store" });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const serverBackup = (await res.json()) as Record<string, unknown>;
    const merged = {
      ...serverBackup,
      schema: "tedcub-settings-backup-v2",
      exportedAt: new Date().toISOString(),
      clientPreferences: collectClientPreferencesBackup(),
    };
    const fileName = `tedcub-settings-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([JSON.stringify(merged, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true, fileName };
  } catch (err) {
    return { ok: false, error: (err as Error)?.message || "导出失败" };
  }
}

export async function restoreFullSettingsBackup(rawText: string): Promise<{
  ok: boolean;
  restored: string[];
  warnings?: string[];
  error?: string;
}> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return { ok: false, restored: [], error: "备份文件 JSON 解析失败" };
  }
  const res = await fetch("/api/settings/backup/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: rawText,
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    restored?: string[];
    warnings?: string[];
    error?: string;
  };
  if (!res.ok || !data.ok) {
    return { ok: false, restored: [], error: data.error || "恢复失败" };
  }
  const clientRestored = restoreClientPreferencesBackup(parsed.clientPreferences);
  return {
    ok: true,
    restored: [...(Array.isArray(data.restored) ? data.restored : []), ...clientRestored],
    ...(Array.isArray(data.warnings) && data.warnings.length > 0 ? { warnings: data.warnings } : {}),
  };
}

function triggerJsonDownload(payload: unknown, fileName: string): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Exports a passphrase-encrypted settings backup vault (AES-256-GCM + scrypt)
 * including optional API keys and client-side preferences.
 */
export async function exportEncryptedSettingsBackup(
  passphrase: string,
  includeSecrets = true,
): Promise<{ ok: boolean; fileName?: string; error?: string }> {
  try {
    const res = await fetch("/api/settings/backup/export-encrypted", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        passphrase,
        includeSecrets,
        clientPreferences: collectClientPreferencesBackup(),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      envelope?: unknown;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.envelope) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    const fileName = `tedcub-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
    triggerJsonDownload(data.envelope, fileName);
    return { ok: true, fileName };
  } catch (err) {
    return { ok: false, error: (err as Error)?.message || "加密导出失败" };
  }
}

/**
 * Restores a passphrase-encrypted settings backup vault (including secrets when present).
 */
export async function restoreEncryptedSettingsBackup(
  rawText: string,
  passphrase: string,
): Promise<{
  ok: boolean;
  restored: string[];
  includesSecrets?: boolean;
  warnings?: string[];
  error?: string;
}> {
  let envelope: unknown;
  try {
    envelope = JSON.parse(rawText);
  } catch {
    return { ok: false, restored: [], error: "加密备份文件 JSON 解析失败" };
  }
  const res = await fetch("/api/settings/backup/restore-encrypted", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ passphrase, envelope }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    restored?: string[];
    includesSecrets?: boolean;
    clientPreferences?: unknown;
    warnings?: string[];
    error?: string;
  };
  if (!res.ok || !data.ok) {
    return { ok: false, restored: [], error: data.error || "解密或恢复失败" };
  }
  const clientRestored = restoreClientPreferencesBackup(data.clientPreferences);
  return {
    ok: true,
    restored: [...(Array.isArray(data.restored) ? data.restored : []), ...clientRestored],
    includesSecrets: data.includesSecrets,
    ...(Array.isArray(data.warnings) && data.warnings.length > 0 ? { warnings: data.warnings } : {}),
  };
}
