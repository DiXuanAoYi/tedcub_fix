import type { Hono } from "hono";
import type { SopKernel, TrailSign } from "@chat-sop/sop-kernel";

export interface TrailsRouteDeps {
  kernel: SopKernel;
}

const VALID_TRAIL_SIGNS = new Set(["+", "-", "x", "~", "!"]);

/** Trails, Hot-Context & User Memory：/api/trails、/api/hot-context/*、/api/memory */
export function registerTrailsRoutes(app: Hono, deps: TrailsRouteDeps): void {
  const { kernel } = deps;

  app.get("/api/trails", (c) => {
    const q = c.req.query("q") || undefined;
    return c.json({ trails: kernel.smellTrails(q) });
  });

  app.post("/api/trails", async (c) => {
    const body = await c.req.json();
    const sign = String(body.sign || "+") as TrailSign;
    if (!VALID_TRAIL_SIGNS.has(sign)) {
      return c.json({ error: "Invalid trail sign" }, 400);
    }
    const target = String(body.target || "").trim();
    const note = String(body.note || "").trim();
    if (!target || !note) {
      return c.json({ error: "target and note are required" }, 400);
    }
    const res = kernel.appendTrailSafe(sign, target, note, {
      until: typeof body.until === "string" && body.until.trim() ? body.until.trim() : undefined,
      req: Array.isArray(body.req) ? body.req.map(String).filter(Boolean) : undefined,
      targetHub: Boolean(body.targetHub),
      roomId: typeof body.roomId === "string" && body.roomId.trim() ? body.roomId.trim() : undefined,
      force: body.force === true,
      allowLocalPaths: body.allowLocalPaths === true,
    });
    if (!res.ok || !res.entry) {
      return c.json({ error: res.error || "Blocked by trail governance", ruleId: res.ruleId }, 400);
    }
    return c.json({ entry: res.entry, trails: kernel.smellTrails() }, 201);
  });

  app.patch("/api/trails", async (c) => {
    const body = await c.req.json();
    const target = String(body.target || "").trim();
    if (!target) {
      return c.json({ error: "target is required" }, 400);
    }
    const matchSign =
      typeof body.matchSign === "string" && VALID_TRAIL_SIGNS.has(body.matchSign)
        ? (body.matchSign as TrailSign)
        : undefined;
    const nextSign =
      typeof body.sign === "string" && VALID_TRAIL_SIGNS.has(body.sign)
        ? (body.sign as TrailSign)
        : undefined;
    if (body.sign !== undefined && !nextSign) {
      return c.json({ error: "Invalid trail sign" }, 400);
    }
    const note = typeof body.note === "string" ? body.note.trim() : undefined;
    if (note !== undefined && !note) {
      return c.json({ error: "note cannot be empty" }, 400);
    }
    const source = body.source === "hub" || body.source === "local" ? body.source : undefined;
    const res = kernel.updateTrail(
      {
        target,
        sign: matchSign,
        timestamp: typeof body.timestamp === "string" && body.timestamp.trim() ? body.timestamp.trim() : undefined,
        source,
      },
      {
        sign: nextSign,
        note,
        until: typeof body.until === "string" ? body.until.trim() : undefined,
        req: Array.isArray(body.req) ? body.req.map(String).filter(Boolean) : undefined,
      },
    );
    if (!res.entry) {
      return c.json({ error: "Trail entry not found" }, 404);
    }
    return c.json({ entry: res.entry, trails: res.trails });
  });

  app.delete("/api/trails", async (c) => {
    let body: Record<string, unknown> = {};
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const target = String(body.target || c.req.query("target") || "").trim();
    if (!target) {
      return c.json({ error: "target is required" }, 400);
    }
    const rawSign = typeof body.sign === "string" ? body.sign : c.req.query("sign");
    const sign = rawSign && VALID_TRAIL_SIGNS.has(rawSign) ? (rawSign as TrailSign) : undefined;
    const timestamp =
      typeof body.timestamp === "string" && body.timestamp.trim()
        ? body.timestamp.trim()
        : c.req.query("timestamp") || undefined;
    const rawSource = typeof body.source === "string" ? body.source : c.req.query("source");
    const source = rawSource === "hub" || rawSource === "local" ? rawSource : undefined;
    const res = kernel.deleteTrail(target, { sign, timestamp, source });
    if (!res.removed) {
      return c.json({ error: "Trail entry not found", trails: res.trails }, 404);
    }
    return c.json({ removed: true, trails: res.trails });
  });

  app.get("/api/hot-context", (c) => {
    return c.json({
      path: kernel.getHotContextPath(),
      defaultWorkDir: kernel.resolveDefaultWorkDir(),
      hotContext: kernel.getHotContext(),
    });
  });

  app.post("/api/hot-context/pin", async (c) => {
    const body = await c.req.json();
    const rootPath = String(body.root || body.path || "").trim();
    if (!rootPath) {
      return c.json({ error: "root path is required" }, 400);
    }
    const project = kernel.pinHotProject(
      rootPath,
      typeof body.label === "string" ? body.label.trim() : undefined,
      typeof body.topic === "string" ? body.topic.trim() : undefined,
    );
    return c.json({ project, hotContext: kernel.getHotContext() }, 201);
  });

  app.post("/api/hot-context/unpin", async (c) => {
    const body = await c.req.json();
    const rootPath = String(body.root || body.path || "").trim();
    if (!rootPath) {
      return c.json({ error: "root path is required" }, 400);
    }
    const project = kernel.unpinHotProject(rootPath);
    if (!project) {
      return c.json({ error: "Project not found" }, 404);
    }
    return c.json({ project, hotContext: kernel.getHotContext() });
  });

  app.delete("/api/hot-context/project", async (c) => {
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const rootPath = String(body.root || body.path || c.req.query("root") || "").trim();
    if (!rootPath) {
      return c.json({ error: "root path is required" }, 400);
    }
    const removed = kernel.removeHotProject(rootPath);
    if (!removed) {
      return c.json({ error: "Project not found", hotContext: kernel.getHotContext() }, 404);
    }
    return c.json({ removed: true, hotContext: kernel.getHotContext() });
  });

  app.delete("/api/hot-context/decision", async (c) => {
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const decision = String(body.decision || "").trim();
    if (!decision) {
      return c.json({ error: "decision is required" }, 400);
    }
    const timestamp =
      typeof body.timestamp === "string" && body.timestamp.trim() ? body.timestamp.trim() : undefined;
    const removed = kernel.removeHotDecision(decision, timestamp);
    if (!removed) {
      return c.json({ error: "Decision not found", hotContext: kernel.getHotContext() }, 404);
    }
    return c.json({ removed: true, hotContext: kernel.getHotContext() });
  });

  app.delete("/api/hot-context/script", async (c) => {
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const scriptPath = String(body.path || c.req.query("path") || "").trim();
    if (!scriptPath) {
      return c.json({ error: "path is required" }, 400);
    }
    const removed = kernel.removeHotScript(scriptPath);
    if (!removed) {
      return c.json({ error: "Script not found", hotContext: kernel.getHotContext() }, 404);
    }
    return c.json({ removed: true, hotContext: kernel.getHotContext() });
  });

  app.get("/api/memory", (c) => {
    return c.json(kernel.getUserMemory());
  });

  app.put("/api/memory", async (c) => {
    const body = await c.req.json();
    if (typeof body.content !== "string") {
      return c.json({ error: "content must be a string" }, 400);
    }
    const res = kernel.saveUserMemory(body.content, {
      applyNow: body.applyNow === true,
      roomId: typeof body.roomId === "string" && body.roomId.trim() ? body.roomId.trim() : undefined,
    });
    if (!res.ok) {
      return c.json({ error: res.error || "Failed to save memory", maxChars: res.memory.maxChars }, 400);
    }
    return c.json(res);
  });
}
