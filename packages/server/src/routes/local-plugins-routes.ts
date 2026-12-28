import type { Context, Hono } from "hono";
import type { AuditTrailStore } from "../audit-webhooks.js";
import type { TemplateStore } from "../template-store.js";
import type { LocalPluginRuntime } from "../local-plugin-runtime.js";
import {
  getPluginManifestSchemaV1,
  validatePluginManifest,
  type LocalPluginManager,
} from "../local-plugin-manager.js";

export interface LocalPluginsRouteDeps {
  localPluginManager: LocalPluginManager;
  localPluginRuntime?: LocalPluginRuntime;
  templateStore: TemplateStore;
  auditStore?: AuditTrailStore;
  isLocalDesktopRequest: (c: Context) => boolean;
}

/**
 * Local Installable Plugin Protocol (Tedcub Plugin Manifest v1) routes:
 * - GET    /api/local-plugins
 * - GET    /api/local-plugins/manifest-schema
 * - POST   /api/local-plugins/validate
 * - POST   /api/local-plugins/install
 * - GET    /api/local-plugins/:id
 * - GET    /api/local-plugins/:id/skills/:skillId
 * - PATCH  /api/local-plugins/:id
 * - POST   /api/local-plugins/:id/reload
 * - POST   /api/local-plugins/:id/sync-templates
 * - DELETE /api/local-plugins/:id
 */
export function registerLocalPluginsRoutes(app: Hono, deps: LocalPluginsRouteDeps): void {
  const { localPluginManager, localPluginRuntime, templateStore, auditStore, isLocalDesktopRequest } = deps;

  app.get("/api/local-plugins/runtime-status", (c) => {
    c.header("Cache-Control", "no-store");
    if (!localPluginRuntime) {
      return c.json({
        activeSkillCount: 0,
        activeHookCount: 0,
        activeMcpCount: 0,
        skillPromptBytes: 0,
        recentHookRuns: [],
      });
    }
    return c.json(localPluginRuntime.getRuntimeSnapshot());
  });

  app.post("/api/local-plugins/dispatch-hook", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端触发插件 Hook 测试" }, 403);
    }
    if (!localPluginRuntime) {
      return c.json({ ok: false, error: "Plugin runtime unavailable" }, 503);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      event?: string;
      payload?: Record<string, unknown>;
    };
    const event = typeof body.event === "string" ? body.event.trim() : "";
    if (!event) {
      return c.json({ ok: false, error: "event is required" }, 400);
    }
    const results = await localPluginRuntime.dispatchEventHooks(event, body.payload || {});
    return c.json({ ok: true, event, results });
  });

  app.get("/api/local-plugins", (c) => {
    c.header("Cache-Control", "no-store");
    const plugins = localPluginManager.list();
    const contributions = localPluginManager.getActiveContributions();
    return c.json({
      manifestVersion: 1,
      pluginsDir: localPluginManager.pluginsDir,
      plugins,
      summary: {
        total: plugins.length,
        enabled: plugins.filter((p) => p.enabled).length,
        activeMcpServers: contributions.mcpServers.length,
        activeSkills: contributions.skills.length,
        activeHooks: contributions.hooks.length,
        activeTemplates: contributions.templates.length,
      },
    });
  });

  app.get("/api/local-plugins/manifest-schema", (c) => {
    return c.json(getPluginManifestSchemaV1());
  });

  app.post("/api/local-plugins/validate", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      dirPath?: string;
      manifest?: unknown;
    };
    if (typeof body.dirPath === "string" && body.dirPath.trim()) {
      if (!isLocalDesktopRequest(c)) {
        return c.json({ ok: false, error: "仅允许本机桌面端校验本地目录" }, 403);
      }
      const res = localPluginManager.validateDirectory(body.dirPath);
      return c.json(res, res.ok ? 200 : 400);
    }
    if (body.manifest !== undefined) {
      const res = validatePluginManifest(body.manifest);
      return c.json(res, res.ok ? 200 : 400);
    }
    return c.json({ ok: false, errors: ["请提供 dirPath 或 manifest"] }, 400);
  });

  app.post("/api/local-plugins/install", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端安装本地插件" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      dirPath?: string;
      manifest?: unknown;
      files?: Record<string, string>;
      enableIfSafe?: boolean;
    };
    try {
      const result =
        typeof body.dirPath === "string" && body.dirPath.trim()
          ? localPluginManager.installFromPath(body.dirPath, {
              enableIfSafe: body.enableIfSafe !== false,
            })
          : body.manifest !== undefined
            ? localPluginManager.installFromManifest(body.manifest, {
                files: body.files,
                enableIfSafe: body.enableIfSafe !== false,
              })
            : null;
      if (!result) {
        return c.json({ error: "请提供 dirPath 或 manifest" }, 400);
      }
      auditStore?.record({
        category: "plugin",
        action: "plugin.installed",
        outcome: "ok",
        title: `安装本地插件：${result.plugin.manifest.name} (${result.plugin.manifest.version})`,
        detail: result.plugin.requiresReview
          ? `id=${result.plugin.id} · 含高权限能力，已默认停用待人工启用`
          : `id=${result.plugin.id} · ${result.plugin.enabled ? "已启用" : "已停用"}`,
      });
      return c.json(result, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post("/api/local-plugins/install-git", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端从 Git 仓库安装插件" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      repoUrl?: string;
      ref?: string;
      enableIfSafe?: boolean;
    };
    const repoUrl = typeof body.repoUrl === "string" ? body.repoUrl.trim() : "";
    if (!repoUrl) {
      return c.json({ error: "请提供 https:// Git 仓库地址" }, 400);
    }
    try {
      const result = await localPluginManager.installFromGitUrl(repoUrl, {
        ref: typeof body.ref === "string" ? body.ref : undefined,
        enableIfSafe: body.enableIfSafe !== false,
      });
      auditStore?.record({
        category: "plugin",
        action: "plugin.installed_git",
        outcome: "ok",
        title: `从 Git 安装插件：${result.plugin.manifest.name} (${result.plugin.manifest.version})`,
        detail: `${repoUrl}${result.permissionDiff.escalated ? " · 检测到权限升级，已默认停用待确认" : ""}`,
      });
      return c.json(result, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.get("/api/local-plugins/:id", (c) => {
    const plugin = localPluginManager.get(c.req.param("id"));
    if (!plugin) return c.json({ error: "本地插件不存在" }, 404);
    return c.json({ plugin });
  });

  app.get("/api/local-plugins/:id/skills/:skillId", (c) => {
    try {
      const res = localPluginManager.readSkillContent(c.req.param("id"), c.req.param("skillId"));
      return c.json({
        skill: res.skill,
        content: res.content,
      });
    } catch (err) {
      const msg = (err as Error).message;
      const status = msg.includes("越权") ? 403 : msg.includes("不存在") ? 404 : 400;
      return c.json({ error: msg }, status);
    }
  });

  app.patch("/api/local-plugins/:id", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端切换插件状态" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };
    if (typeof body.enabled !== "boolean") {
      return c.json({ error: "缺少 boolean 类型的 enabled 字段" }, 400);
    }
    try {
      const plugin = localPluginManager.setEnabled(c.req.param("id"), body.enabled);
      auditStore?.record({
        category: "plugin",
        action: body.enabled ? "plugin.enabled" : "plugin.disabled",
        outcome: "info",
        title: `${body.enabled ? "启用" : "停用"}本地插件：${plugin.manifest.name}`,
        detail: `id=${plugin.id} · v${plugin.manifest.version}`,
      });
      return c.json({ plugin });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });

  app.post("/api/local-plugins/:id/reload", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端重新加载插件" }, 403);
    }
    try {
      const result = localPluginManager.reload(c.req.param("id"));
      auditStore?.record({
        category: "plugin",
        action: "plugin.reloaded",
        outcome: "ok",
        title: `重新加载本地插件：${result.plugin.manifest.name}`,
        detail: `id=${result.plugin.id} · v${result.plugin.manifest.version}`,
      });
      return c.json(result);
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("不存在") ? 404 : 400);
    }
  });

  app.post("/api/local-plugins/:id/sync-templates", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端同步插件模板" }, 403);
    }
    const id = c.req.param("id");
    try {
      const res = localPluginManager.syncTemplatesToStore(id, templateStore);
      auditStore?.record({
        category: "plugin",
        action: "plugin.templates_synced",
        outcome: "info",
        title: `同步插件模板：${id}`,
        detail: `新增 ${res.createdCount} 个，跳过重复 ${res.skippedCount} 个`,
      });
      return c.json({ ok: true, ...res });
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("不存在") ? 404 : 400);
    }
  });

  app.delete("/api/local-plugins/:id", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端卸载本地插件" }, 403);
    }
    const id = c.req.param("id");
    const removed = localPluginManager.uninstall(id);
    if (!removed) return c.json({ error: "本地插件不存在" }, 404);
    auditStore?.record({
      category: "plugin",
      action: "plugin.uninstalled",
      outcome: "info",
      title: `卸载本地插件：${id}`,
    });
    return c.json({ ok: true, id });
  });
}
