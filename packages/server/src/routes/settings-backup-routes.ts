import type { Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import { probeGithubMirrors, type GithubMirrorConfigStore } from "@chat-sop/harness-pi";
import type { AsrConfigStore } from "../asr-config.js";
import { testAsrProviderConnection } from "../asr-proxy.js";
import type { StandaloneProviderManager } from "../standalone-providers.js";

export interface SettingsBackupRouteDeps {
  kernel: SopKernel;
  standaloneProviders: StandaloneProviderManager;
  asrConfigStore: AsrConfigStore;
  githubMirrorStore: GithubMirrorConfigStore;
}

/** 设置备份与恢复：/api/settings/backup* */
export function registerSettingsBackupRoutes(app: Hono, deps: SettingsBackupRouteDeps): void {
  const { kernel, standaloneProviders, asrConfigStore, githubMirrorStore } = deps;

  app.get("/api/settings/backup", (c) => {
    const backup = {
      schema: "tedcub-settings-backup-v1",
      exportedAt: new Date().toISOString(),
      standaloneProviders: standaloneProviders.listPublic(),
      asr: asrConfigStore.getPublic(),
      githubMirrors: githubMirrorStore.load(),
      contextConfig: kernel.getContextConfig(),
    };
    c.header("Content-Disposition", `attachment; filename="tedcub-settings-backup-${Date.now()}.json"`);
    return c.json(backup);
  });

  app.post("/api/settings/backup/restore", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, any> | null;
    if (!body || body.schema !== "tedcub-settings-backup-v1") {
      return c.json({ ok: false, error: "无效的备份文件格式（需要 tedcub-settings-backup-v1）" }, 400);
    }
    const restored: string[] = [];
    if (body.githubMirrors && typeof body.githubMirrors === "object") {
      githubMirrorStore.save(body.githubMirrors);
      restored.push("GitHub 加速镜像");
    }
    if (body.asr && typeof body.asr === "object") {
      asrConfigStore.save({
        activeProvider: body.asr.activeProvider,
        triggerMode: body.asr.triggerMode,
        hotwords: body.asr.hotwords,
        autoStopSilenceSec: body.asr.autoStopSilenceSec,
        autoSendOnFinish: body.asr.autoSendOnFinish,
      });
      restored.push("语音识别偏好");
    }
    if (Array.isArray(body.standaloneProviders?.providers)) {
      for (const item of body.standaloneProviders.providers) {
        if (item && typeof item.id === "string" && typeof item.baseUrl === "string") {
          standaloneProviders.upsert({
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
            reasoningLevel: item.reasoningLevel,
            modelMetadata: item.modelMetadata,
          });
        }
      }
      restored.push(`独立 API 结构（${body.standaloneProviders.providers.length} 项，密钥需按需补填）`);
    }
    return c.json({ ok: true, restored });
  });

  app.get("/api/settings/github-mirrors", (c) => {
    return c.json(githubMirrorStore.load());
  });

  app.put("/api/settings/github-mirrors", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const saved = githubMirrorStore.save(body);
    return c.json({ ok: true, config: saved });
  });

  app.post("/api/settings/github-mirrors/test", async (c) => {
    const results = await probeGithubMirrors(githubMirrorStore.load());
    return c.json({ ok: true, results });
  });

  app.get("/api/settings/asr", (c) => {
    return c.json(asrConfigStore.getPublic());
  });

  app.put("/api/settings/asr", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const updated = asrConfigStore.save(body);
    return c.json({ ok: true, config: updated });
  });

  app.post("/api/settings/asr/test", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { provider?: string };
    const raw = body.provider || asrConfigStore.load().activeProvider;
    const provider =
      raw === "tencent" || raw === "xfyun" || raw === "doubao" || raw === "browser" ? raw : "browser";
    const result = await testAsrProviderConnection(provider, asrConfigStore);
    return c.json(result, result.ok ? 200 : 400);
  });
}
