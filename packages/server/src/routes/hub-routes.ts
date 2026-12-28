import type { Context, Hono } from "hono";
import type { TemplateStore } from "../template-store.js";
import type { WorkflowStudioStore } from "../workflow-studio-store.js";
import {
  createTedcubBundle,
  getBuiltinHubCatalog,
  verifyTedcubBundle,
  type TedcubBundleV1,
} from "../tedcub-bundle.js";

export interface HubRouteDeps {
  templateStore: TemplateStore;
  workflowStore: WorkflowStudioStore;
  isLocalDesktopRequest: (c: Context) => boolean;
}

/**
 * Tedcub Hub & `.tedcub` Portable Bundle Ecosystem routes (NS-5).
 */
export function registerHubRoutes(app: Hono, deps: HubRouteDeps): void {
  const { templateStore, workflowStore, isLocalDesktopRequest } = deps;

  app.get("/api/hub/catalog", (c) => {
    const q = String(c.req.query("q") || "").trim().toLowerCase();
    const category = String(c.req.query("category") || "").trim().toLowerCase();
    let items = getBuiltinHubCatalog();
    if (category && category !== "all") {
      items = items.filter((b) => b.category === category);
    }
    if (q) {
      items = items.filter((b) =>
        [b.name, b.description, b.author, ...b.tags].join(" ").toLowerCase().includes(q),
      );
    }
    return c.json({ total: items.length, bundles: items });
  });

  app.post("/api/hub/verify", async (c) => {
    const body = await c.req.json().catch(() => null);
    const result = verifyTedcubBundle(body);
    return c.json(result, result.ok ? 200 : 400);
  });

  app.post("/api/hub/export", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "Only local desktop can export bundles" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as {
      id?: string;
      name?: string;
      version?: string;
      author?: string;
      category?: TedcubBundleV1["category"];
      description?: string;
      tags?: string[];
      workflowId?: string;
      sopMarkdown?: string;
      capabilities?: TedcubBundleV1["capabilities"];
    } | null;

    if (!body?.name) {
      return c.json({ error: "name is required" }, 400);
    }

    const wf = body.workflowId ? workflowStore.getById(body.workflowId) : null;
    const bundle = createTedcubBundle({
      id: body.id || `bundle-${Date.now().toString(36)}`,
      name: body.name,
      version: body.version || "1.0.0",
      author: body.author || "Local Author",
      category: body.category || "engineering",
      description: body.description || "",
      tags: Array.isArray(body.tags) ? body.tags : [],
      capabilities: body.capabilities || {},
      payload: {
        ...(body.sopMarkdown ? { sopMarkdown: body.sopMarkdown } : {}),
        ...(wf
          ? {
              workflow: {
                name: wf.name,
                description: wf.description,
                nodes: wf.nodes as unknown as Array<Record<string, unknown>>,
                edges: wf.edges as unknown as Array<Record<string, unknown>>,
              },
            }
          : {}),
      },
    });
    return c.json({ ok: true, bundle }, 201);
  });

  app.post("/api/hub/install", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "Only local desktop can install bundles" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as {
      bundleId?: string;
      bundle?: unknown;
    } | null;

    const rawBundle =
      body?.bundle ??
      (body?.bundleId ? getBuiltinHubCatalog().find((b) => b.id === body.bundleId) : null);

    const verified = verifyTedcubBundle(rawBundle);
    if (!verified.ok || !verified.bundle) {
      return c.json({ ok: false, errors: verified.errors }, 400);
    }

    const bundle = verified.bundle;
    const installedItems: string[] = [];

    // Install as reusable template in TemplateStore
    try {
      const tpl = templateStore.create({
        name: bundle.name,
        description: bundle.description,
        category: "custom",
        tags: [...bundle.tags, "tedcub-hub"],
        kind: "direct",
        kickoffPrompt: bundle.payload.sopMarkdown || `Execute bundle ${bundle.name}`,
        personas: [],
      });
      installedItems.push(`template:${tpl.id}`);
    } catch {
      // ignore duplicate template errors
    }

    return c.json(
      {
        ok: true,
        bundleId: bundle.id,
        name: bundle.name,
        version: bundle.version,
        highRiskCapabilities: verified.highRiskCapabilities,
        installedItems,
      },
      201,
    );
  });
}
