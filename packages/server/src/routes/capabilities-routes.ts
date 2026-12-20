import { execFile } from "node:child_process";
import type { Context, Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import {
  handleTedcubMcpRequestAsync,
  type ChatSopEngine,
  type CoreCapabilitiesManager,
  type CoreCapabilityId,
  type IosSimulatorPluginManager,
  type TedcubToolSurfaceContext,
} from "@chat-sop/harness-pi";

export interface CapabilitiesRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  iosSimulatorPlugin: IosSimulatorPluginManager;
  coreCapabilities: CoreCapabilitiesManager;
  workspaceHost: TedcubToolSurfaceContext["workspaceHost"] | null;
  runtimeHost: TedcubToolSurfaceContext["runtimeHost"] | null;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

/** Built-in capabilities & MCP bridge: /api/mcp, /api/capabilities/* */
export function registerCapabilitiesRoutes(app: Hono, deps: CapabilitiesRouteDeps): void {
  const { kernel, engine, iosSimulatorPlugin, coreCapabilities, workspaceHost, runtimeHost, isLocalDesktopRequest } = deps;

// Streamable HTTP MCP endpoint for local `agy acp` / external agents (Bearer-token gated, localhost only)
app.post("/api/mcp", async (c) => {
  const authHeader = c.req.header("Authorization") || "";
  const bearerMatch = /^Bearer\s+(\S+)\s*$/i.exec(authHeader);
  const bearerToken = bearerMatch?.[1];
  // Per-room/per-persona tokens are bound at issuance. The legacy global service token
  // resolves to an empty (guest) binding. Unknown/absent tokens are rejected.
  const binding = bearerToken ? engine.resolveMcpBinding(bearerToken) : null;
  if (!binding) {
    return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized" } }, 401);
  }
  // NEVER trust caller-supplied identity headers: room/persona come only from the token binding.
  const defaultRoomId = binding.roomId || undefined;
  const defaultPersonaId = binding.personaId || undefined;
  let payload: unknown;
  try {
    payload = await c.req.json();
  } catch {
    return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  const res = await handleTedcubMcpRequestAsync(kernel, payload, {
    defaultRoomId,
    defaultPersonaId,
    iosSimulatorPlugin,
    coreCapabilities,
    workspaceHost,
    runtimeHost,
  });
  if (res.status === 202 || !res.body) {
    return c.body(null, 202);
  }
  return c.json(res.body, res.status as 200);
});

// ==================== Built-in Core Capabilities (Desktop & Chrome Control) ====================

app.get("/api/capabilities/status", async (c) => {
  const probe = c.req.query("probe") === "1";
  const status = await coreCapabilities.getStatus(probe);
  return c.json({ ok: true, status });
});

app.post("/api/capabilities/toggle", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    id?: string;
    enabled?: boolean;
  };
  const id = body.id;
  if ((id !== "desktop-control" && id !== "browser-control") || typeof body.enabled !== "boolean") {
    return c.json({ ok: false, error: "Invalid capability id or enabled flag" }, 400);
  }
  coreCapabilities.setEnabled(id as CoreCapabilityId, body.enabled);
  const status = await coreCapabilities.getStatus(true);
  return c.json({ ok: true, status });
});

app.post("/api/capabilities/agentlimb/prepare-extension", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { reveal?: boolean };
  const result = coreCapabilities.prepareAgentLimbExtension();
  if (result.ok && body.reveal && (!isLocalDesktopRequest || isLocalDesktopRequest(c))) {
    if (process.platform === "darwin") {
      execFile("open", ["-R", result.extensionDir], () => {});
    } else if (process.platform === "win32") {
      execFile("explorer.exe", [result.extensionDir], () => {});
    }
  }
  const status = await coreCapabilities.getStatus(true);
  return c.json({ ...result, status });
});

}
