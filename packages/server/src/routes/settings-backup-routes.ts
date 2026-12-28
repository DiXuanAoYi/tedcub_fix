import fs from "node:fs";
import path from "node:path";
import type { Context, Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import type { ExternalCliPluginId } from "@chat-sop/provider-plugins";
import { cliAccountManager, ensureCliAccountDirs, probeGithubMirrors, type GithubMirrorConfigStore } from "@chat-sop/harness-pi";
import type { AsrConfigStore } from "../asr-config.js";
import { testAsrProviderConnection } from "../asr-proxy.js";
import {
  decryptSettingsVault,
  encryptSettingsVault,
  isEncryptedSettingsVault,
} from "../backup-crypto.js";
import { normalizePersistedLlmConfig, type LlmConfigStore } from "../llm-config.js";
import type { StandaloneProviderManager } from "../standalone-providers.js";
import type { WebSearchService } from "../web-search-service.js";

export interface SettingsBackupRouteDeps {
  kernel: SopKernel;
  dataDir?: string;
  llmConfigStore?: LlmConfigStore;
  standaloneProviders: StandaloneProviderManager;
  asrConfigStore: AsrConfigStore;
  githubMirrorStore: GithubMirrorConfigStore;
  webSearchService?: WebSearchService;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

/** 设置备份与恢复：/api/settings/backup* */
export function registerSettingsBackupRoutes(app: Hono, deps: SettingsBackupRouteDeps): void {
  const { kernel, dataDir, llmConfigStore, standaloneProviders, asrConfigStore, githubMirrorStore, webSearchService, isLocalDesktopRequest } = deps;

  const uiPrefsPath = dataDir ? path.join(dataDir, "ui-preferences.json") : null;
  const loadUiPreferences = (): Record<string, unknown> => {
    if (!uiPrefsPath) return {};
    try {
      if (!fs.existsSync(uiPrefsPath)) return {};
      const parsed = JSON.parse(fs.readFileSync(uiPrefsPath, "utf8"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };
  const saveUiPreferences = (patch: Record<string, unknown>): Record<string, unknown> => {
    const merged = { ...loadUiPreferences(), ...patch, updatedAt: new Date().toISOString() };
    if (uiPrefsPath) {
      try {
        fs.mkdirSync(path.dirname(uiPrefsPath), { recursive: true });
        fs.writeFileSync(uiPrefsPath, JSON.stringify(merged, null, 2), "utf8");
      } catch {
        // ignore write failure
      }
    }
    return merged;
  };

  const denyIfNotLocal = (c: Context): Response | null => {
    if (isLocalDesktopRequest && !isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端访问或修改系统配置备份" }, 403);
    }
    return null;
  };

  /** Restore non-secret CLI account metadata; imported accounts start with empty isolated dirs (= needs login). */
  const restoreCliAccounts = (raw: unknown, restored: string[], warnings: string[]) => {
    if (!raw || typeof raw !== "object") return;
    const norm = normalizePersistedLlmConfig({ cliAccounts: raw })?.cliAccounts;
    if (!norm) return;
    let count = 0;
    for (const [provider, settings] of Object.entries(norm)) {
      if (!settings) continue;
      cliAccountManager.setSettings(provider as ExternalCliPluginId, settings);
      for (const a of settings.accounts) {
        if (a.isDefaultHost) continue;
        try {
          ensureCliAccountDirs(provider as ExternalCliPluginId, a.id, undefined, a.proxyUrl, {
            isolationMode: a.isolationMode,
            sandboxConfig: a.sandboxConfig,
          });
        } catch {
          warnings.push(`CLI 账号目录创建失败：${provider}/${a.id}`);
        }
        count += 1;
      }
    }
    llmConfigStore?.save({ cliAccounts: cliAccountManager.exportSettings() });
    restored.push(`外接 CLI 多账号元数据（${count} 个隔离账号，需在本机重新登录）`);
  };

  const applySettingsBackupBody = (
    body: Record<string, any>,
    options: { includeSecrets: boolean },
  ): { restored: string[]; warnings: string[] } => {
    const restored: string[] = [];
    const warnings: string[] = [];
    restoreCliAccounts(body.cliAccounts, restored, warnings);
    if (body.githubMirrors && typeof body.githubMirrors === "object") {
      githubMirrorStore.save(body.githubMirrors);
      restored.push("GitHub 加速镜像");
    }
    if (body.asr && typeof body.asr === "object") {
      const asrPatch: Record<string, unknown> = {
        activeProvider: body.asr.activeProvider,
        triggerMode: body.asr.triggerMode,
        hotwords: body.asr.hotwords,
        autoStopSilenceSec: body.asr.autoStopSilenceSec,
        autoSendOnFinish: body.asr.autoSendOnFinish,
      };
      if (options.includeSecrets) {
        if (body.asr.tencent && typeof body.asr.tencent === "object") asrPatch.tencent = body.asr.tencent;
        if (body.asr.xfyun && typeof body.asr.xfyun === "object") asrPatch.xfyun = body.asr.xfyun;
        if (body.asr.doubao && typeof body.asr.doubao === "object") asrPatch.doubao = body.asr.doubao;
      }
      asrConfigStore.save(asrPatch);
      restored.push(options.includeSecrets ? "语音识别配置与密钥" : "语音识别偏好");
    }
    if (body.contextConfig && typeof body.contextConfig === "object") {
      const cc = body.contextConfig as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      if (typeof cc.rolloverSoftTokenLimit === "number" && Number.isFinite(cc.rolloverSoftTokenLimit)) {
        patch.rolloverSoftTokenLimit = cc.rolloverSoftTokenLimit;
      }
      if (cc.rolloverSoftTokenMode === "auto" || cc.rolloverSoftTokenMode === "manual") {
        patch.rolloverSoftTokenMode = cc.rolloverSoftTokenMode;
      }
      if (typeof cc.rolloverCarryoverTurns === "number" && Number.isFinite(cc.rolloverCarryoverTurns)) {
        patch.rolloverCarryoverTurns = cc.rolloverCarryoverTurns;
      }
      if (typeof cc.rolloverWindowTurns === "number" && Number.isFinite(cc.rolloverWindowTurns)) {
        patch.rolloverWindowTurns = cc.rolloverWindowTurns;
      }
      if (typeof cc.autoRolloverBaton === "boolean") {
        patch.autoRolloverBaton = cc.autoRolloverBaton;
      }
      if (cc.modelTokenOverrides && typeof cc.modelTokenOverrides === "object" && !Array.isArray(cc.modelTokenOverrides)) {
        patch.modelTokenOverrides = cc.modelTokenOverrides;
      }
      if (Object.keys(patch).length > 0) {
        kernel.updateContextConfig(patch);
        restored.push("上下文切段配置");
      }
    }
    if (Array.isArray(body.standaloneProviders?.providers)) {
      let okCount = 0;
      for (const item of body.standaloneProviders.providers) {
        if (item && typeof item.id === "string" && typeof item.baseUrl === "string") {
          const res = standaloneProviders.upsert({
            id: item.id,
            name: item.name,
            enabled: item.enabled,
            isBackup: item.isBackup,
            apiProtocol: item.apiProtocol,
            apiVersion: item.apiVersion,
            baseUrl: item.baseUrl,
            defaultModel: item.defaultModel,
            models: item.models,
            pinnedModels: item.pinnedModels,
            clientCompatibility: item.clientCompatibility,
            modelMetadata: item.modelMetadata,
            ...(options.includeSecrets && typeof item.apiKey === "string" && item.apiKey.trim()
              ? { apiKey: item.apiKey }
              : {}),
            ...(options.includeSecrets && item.customHeaders && typeof item.customHeaders === "object"
              ? { customHeaders: item.customHeaders }
              : {}),
          });
          if (res.error) {
            warnings.push(`独立 API「${item.name || item.id}」恢复失败：${res.error}`);
          } else {
            okCount += 1;
          }
        }
      }
      if (okCount > 0) {
        restored.push(
          options.includeSecrets
            ? `独立 API 及密钥（${okCount} 项）`
            : `独立 API 结构（${okCount} 项，密钥需按需补填）`,
        );
      }
    }
    if (webSearchService && body.webSearch && typeof body.webSearch === "object") {
      const ws = body.webSearch as Record<string, unknown>;
      webSearchService.updateConfig({
        provider:
          ws.provider === "xai" ||
          ws.provider === "tavily" ||
          ws.provider === "exa" ||
          ws.provider === "searxng" ||
          ws.provider === "none"
            ? ws.provider
            : undefined,
        baseUrl: typeof ws.baseUrl === "string" ? ws.baseUrl : undefined,
        model: typeof ws.model === "string" ? ws.model : undefined,
        maxResults:
          typeof ws.maxResults === "number" && Number.isFinite(ws.maxResults)
            ? ws.maxResults
            : undefined,
        ...(options.includeSecrets && typeof ws.apiKey === "string" && ws.apiKey.trim()
          ? { apiKey: ws.apiKey }
          : {}),
      });
      restored.push(options.includeSecrets ? "增强联网检索设置与密钥" : "增强联网检索设置（API Key 需按需补填）");
    }
    if (body.uiPreferences && typeof body.uiPreferences === "object" && !Array.isArray(body.uiPreferences)) {
      saveUiPreferences(body.uiPreferences as Record<string, unknown>);
      restored.push("统一 UI 偏好与布局配置");
    }
    return { restored, warnings };
  };

  app.get("/api/settings/backup", (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const backup = {
      schema: "tedcub-settings-backup-v2",
      exportedAt: new Date().toISOString(),
      standaloneProviders: standaloneProviders.listPublic(),
      cliAccounts: cliAccountManager.exportPublicSettings(),
      asr: asrConfigStore.getPublic(),
      githubMirrors: githubMirrorStore.load(),
      contextConfig: kernel.getContextConfig(),
      uiPreferences: loadUiPreferences(),
      ...(webSearchService ? { webSearch: webSearchService.getPublicConfig() } : {}),
    };
    c.header("Content-Disposition", `attachment; filename="tedcub-settings-backup-${Date.now()}.json"`);
    return c.json(backup);
  });

  app.post("/api/settings/backup/restore", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => null)) as Record<string, any> | null;
    if (
      !body ||
      (body.schema !== "tedcub-settings-backup-v1" && body.schema !== "tedcub-settings-backup-v2")
    ) {
      return c.json(
        { ok: false, error: "无效的备份文件格式（需要 tedcub-settings-backup-v1 或 v2）" },
        400,
      );
    }
    const { restored, warnings } = applySettingsBackupBody(body, { includeSecrets: false });
    return c.json({ ok: true, restored, ...(warnings.length > 0 ? { warnings } : {}) });
  });

  app.post("/api/settings/backup/export-encrypted", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const passphrase = typeof body?.passphrase === "string" ? body.passphrase : "";
    const includeSecrets = body?.includeSecrets !== false;
    const clientPreferences =
      body?.clientPreferences && typeof body.clientPreferences === "object"
        ? body.clientPreferences
        : undefined;

    const payload: Record<string, unknown> = {
      schema: "tedcub-settings-backup-v2",
      exportedAt: new Date().toISOString(),
      includesSecrets: includeSecrets,
      standaloneProviders: includeSecrets ? standaloneProviders.list() : standaloneProviders.listPublic(),
      cliAccounts: includeSecrets ? cliAccountManager.exportSettings() : cliAccountManager.exportPublicSettings(),
      asr: includeSecrets ? asrConfigStore.load() : asrConfigStore.getPublic(),
      githubMirrors: githubMirrorStore.load(),
      contextConfig: kernel.getContextConfig(),
      ...(webSearchService
        ? {
            webSearch: includeSecrets
              ? webSearchService.getConfigForVaultExport()
              : webSearchService.getPublicConfig(),
          }
        : {}),
      ...(clientPreferences ? { clientPreferences } : {}),
    };

    try {
      const envelope = encryptSettingsVault(payload, passphrase, { includesSecrets: includeSecrets });
      return c.json({ ok: true, envelope });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "加密导出失败" }, 400);
    }
  });

  app.post("/api/settings/backup/restore-encrypted", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const passphrase = typeof body?.passphrase === "string" ? body.passphrase : "";
    const envelope = body?.envelope ?? body;
    if (!isEncryptedSettingsVault(envelope)) {
      return c.json(
        { ok: false, error: "无效的加密备份文件（需要 tedcub-settings-backup-encrypted-v1）" },
        400,
      );
    }
    let decrypted: Record<string, unknown>;
    try {
      decrypted = decryptSettingsVault(envelope, passphrase);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "解密失败" }, 400);
    }
    const includeSecrets = decrypted.includesSecrets !== false && envelope.includesSecrets !== false;
    const { restored, warnings } = applySettingsBackupBody(decrypted, { includeSecrets });
    return c.json({
      ok: true,
      restored,
      includesSecrets: includeSecrets,
      clientPreferences: decrypted.clientPreferences,
      ...(warnings.length > 0 ? { warnings } : {}),
    });
  });

  app.get("/api/settings/github-mirrors", (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    return c.json(githubMirrorStore.load());
  });

  app.put("/api/settings/github-mirrors", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const saved = githubMirrorStore.save(body);
    return c.json({ ok: true, config: saved });
  });

  app.post("/api/settings/github-mirrors/test", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const results = await probeGithubMirrors(githubMirrorStore.load());
    return c.json({ ok: true, results });
  });

  app.get("/api/settings/asr", (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    return c.json(asrConfigStore.getPublic());
  });

  app.put("/api/settings/asr", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const updated = asrConfigStore.save(body);
    return c.json({ ok: true, config: updated });
  });

  app.post("/api/settings/asr/test", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { provider?: string };
    const raw = body.provider || asrConfigStore.load().activeProvider;
    const provider =
      raw === "tencent" || raw === "xfyun" || raw === "doubao" || raw === "browser" ? raw : "browser";
    const result = await testAsrProviderConnection(provider, asrConfigStore);
    return c.json(result, result.ok ? 200 : 400);
  });
}
