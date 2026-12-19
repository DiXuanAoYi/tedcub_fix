import type { Hono } from "hono";
import type { SopKernel, TrailSign } from "@chat-sop/sop-kernel";

export interface TrailsRouteDeps {
  kernel: SopKernel;
}

/** Trails & Hot-Context：/api/trails、/api/hot-context/* */
export function registerTrailsRoutes(app: Hono, deps: TrailsRouteDeps): void {
  const { kernel } = deps;

  app.get("/api/trails", (c) => {
    const q = c.req.query("q") || undefined;
    return c.json({ trails: kernel.smellTrails(q) });
  });

  app.post("/api/trails", async (c) => {
    const body = await c.req.json();
    const sign = String(body.sign || "+") as TrailSign;
    if (!["+", "-", "x", "~", "!"].includes(sign)) {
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
}
