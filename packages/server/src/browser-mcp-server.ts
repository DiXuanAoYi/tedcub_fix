import crypto from "node:crypto";
import { HOST_DEFAULT_ACCOUNT_ID, cliAccountManager, maskCliAccountProxyUrl } from "@chat-sop/harness-pi";
import { EXTERNAL_CLI_PLUGIN_IDS } from "@chat-sop/provider-plugins";
import type { BuiltinBrowserHub } from "./builtin-browser-hub.js";
import type { BrowserArchiveStore } from "./browser-archive-store.js";

export interface BrowserMcpDeps {
  builtinBrowserHub: BuiltinBrowserHub;
  archiveStore: BrowserArchiveStore;
}

export interface BrowserMcpSecurityState {
  readOnly: boolean;
  requireToken: boolean;
  token: string;
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface BrowserMcpCallMeta {
  clientName?: string;
  bearerToken?: string;
}

const READ_ONLY_MCP_TOOLS = new Set([
  "browser_list_tabs",
  "browser_extract_content",
  "browser_a11y_snapshot",
  "browser_screenshot",
  "browser_full_screenshot",
  "browser_network_har",
  "browser_list_profiles",
  "browser_search_archive",
  "browser_multi_tab_extract",
]);

const mcpSecurityState: BrowserMcpSecurityState = {
  readOnly: false,
  requireToken: false,
  token: `tcb_${crypto.randomBytes(12).toString("hex")}`,
};

export function getBrowserMcpSecurityState(): BrowserMcpSecurityState {
  return { ...mcpSecurityState };
}

export function updateBrowserMcpSecurityState(
  patch: Partial<{ readOnly: boolean; requireToken: boolean; rotateToken: boolean }>,
): BrowserMcpSecurityState {
  if (typeof patch.readOnly === "boolean") mcpSecurityState.readOnly = patch.readOnly;
  if (typeof patch.requireToken === "boolean") mcpSecurityState.requireToken = patch.requireToken;
  if (patch.rotateToken) {
    mcpSecurityState.token = `tcb_${crypto.randomBytes(12).toString("hex")}`;
  }
  return getBrowserMcpSecurityState();
}

export function verifyBrowserMcpAuth(bearerToken?: string): boolean {
  if (!mcpSecurityState.requireToken) return true;
  if (!bearerToken) return false;
  const cleaned = bearerToken.replace(/^Bearer\s+/i, "").trim();
  return Boolean(cleaned) && cleaned === mcpSecurityState.token;
}

export const BROWSER_MCP_TOOLS = [
  {
    name: "browser_list_tabs",
    description: "List all open tabs in the Tedcub Built-in Browser with id, title, url, active state, and profile.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "browser_open_url",
    description: "Open a URL in Tedcub Built-in Browser. Defaults to background Agent Workspace group without stealing user focus. Supports multi-account profileId routing.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "HTTP(S) URL to open" },
        background: { type: "boolean", description: "Open in background tab (default true)" },
        profileId: { type: "string", description: "Optional isolated account profileId (e.g. gemini-cli:acc-1)" },
        incognito: { type: "boolean", description: "Open in incognito mode" },
      },
      required: ["url"],
    },
  },
  {
    name: "browser_navigate",
    description: "Navigate an existing tab to a new URL.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        tabId: { type: "string" },
        profileId: { type: "string" },
      },
      required: ["url"],
    },
  },
  {
    name: "browser_close_tab",
    description: "Close a browser tab by tabId.",
    inputSchema: {
      type: "object",
      properties: { tabId: { type: "string" } },
      required: ["tabId"],
    },
  },
  {
    name: "browser_extract_content",
    description: "Extract readable Markdown/text content from the active or specified browser tab.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: { type: "string" },
        profileId: { type: "string" },
        maxChars: { type: "number" },
      },
    },
  },
  {
    name: "browser_a11y_snapshot",
    description: "Capture a compact CDP Accessibility Tree snapshot with stable [e1],[e2] semantic refs (80% fewer tokens than raw DOM).",
    inputSchema: {
      type: "object",
      properties: {
        tabId: { type: "string" },
        profileId: { type: "string" },
        maxNodes: { type: "number", description: "Max semantic nodes (default 200, max 600)" },
      },
    },
  },
  {
    name: "browser_click",
    description: "Click a visible DOM element matching a CSS selector or text query in the built-in browser.",
    inputSchema: {
      type: "object",
      properties: {
        selector: { type: "string" },
        text: { type: "string" },
        tabId: { type: "string" },
        profileId: { type: "string" },
      },
    },
  },
  {
    name: "browser_type",
    description: "Type text into an input/textarea in the built-in browser.",
    inputSchema: {
      type: "object",
      properties: {
        selector: { type: "string" },
        text: { type: "string" },
        tabId: { type: "string" },
        profileId: { type: "string" },
      },
      required: ["text"],
    },
  },
  {
    name: "browser_hover",
    description: "Hover over a DOM element matching selector or text to trigger dropdowns/tooltips.",
    inputSchema: {
      type: "object",
      properties: {
        selector: { type: "string" },
        text: { type: "string" },
        tabId: { type: "string" },
        profileId: { type: "string" },
      },
    },
  },
  {
    name: "browser_press_key",
    description: "Dispatch a keyboard shortcut or key press (e.g. Enter, Escape, Tab, Ctrl+A) on the target element.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string" },
        selector: { type: "string" },
        tabId: { type: "string" },
        profileId: { type: "string" },
      },
      required: ["key"],
    },
  },
  {
    name: "browser_upload_file",
    description: "Silently attach one or more local files to <input type='file'> via native WebView2 CDP DOM.setFileInputFiles (zero OS dialog blocking).",
    inputSchema: {
      type: "object",
      properties: {
        files: { type: "array", items: { type: "string" }, description: "Absolute local file paths" },
        selector: { type: "string", description: "Optional CSS selector (defaults to input[type='file'])" },
        tabId: { type: "string" },
        profileId: { type: "string" },
      },
      required: ["files"],
    },
  },
  {
    name: "browser_wait_for",
    description: "Wait until a CSS selector or text appears in the tab (up to timeoutMs).",
    inputSchema: {
      type: "object",
      properties: {
        selector: { type: "string" },
        text: { type: "string" },
        timeoutMs: { type: "number" },
        tabId: { type: "string" },
        profileId: { type: "string" },
      },
    },
  },
  {
    name: "browser_screenshot",
    description: "Capture a viewport screenshot of the active or specified built-in browser tab.",
    inputSchema: {
      type: "object",
      properties: { tabId: { type: "string" }, profileId: { type: "string" } },
    },
  },
  {
    name: "browser_full_screenshot",
    description: "Capture a full-page scrolling screenshot via native WebView2 CDP Page.captureScreenshot.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: { type: "string" },
        profileId: { type: "string" },
        format: { type: "string", enum: ["png", "jpeg"] },
      },
    },
  },
  {
    name: "browser_pdf_export",
    description: "Export the current page to a PDF file via native PrintToPdf.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: { type: "string" },
        profileId: { type: "string" },
        filePath: { type: "string" },
      },
    },
  },
  {
    name: "browser_network_har",
    description: "Control or export native CDP network waterfall capture (start, stop, list, clear, export_har).",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["start", "stop", "list", "clear", "export_har"] },
        tabId: { type: "string" },
        profileId: { type: "string" },
      },
    },
  },
  {
    name: "browser_list_profiles",
    description: "List isolated multi-account browser profiles (with proxy and storage isolation status) for parallel multi-profile routing.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "browser_multi_tab_extract",
    description: "Extract structured summaries across multiple open tabs for side-by-side comparison and synthesis.",
    inputSchema: {
      type: "object",
      properties: {
        tabIds: { type: "array", items: { type: "string" } },
        maxCharsPerTab: { type: "number" },
      },
    },
  },
  {
    name: "browser_search_archive",
    description: "Full-text search the Tedcub offline Read-Later permanent web snapshot archive (SQLite FTS5).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Full-text search query" },
        limit: { type: "number", description: "Max results (default 10)" },
      },
      required: ["query"],
    },
  },
] as const;

function listIsolatedProfiles(): Array<{
  profileId: string;
  provider: string;
  accountId: string;
  label: string;
  proxyConfigured: boolean;
  proxyDisplay?: string;
}> {
  const profiles: Array<{
    profileId: string;
    provider: string;
    accountId: string;
    label: string;
    proxyConfigured: boolean;
    proxyDisplay?: string;
  }> = [
    {
      profileId: "default",
      provider: "builtin",
      accountId: HOST_DEFAULT_ACCOUNT_ID,
      label: "默认主环境 (Default)",
      proxyConfigured: false,
    },
  ];
  for (const provider of EXTERNAL_CLI_PLUGIN_IDS) {
    const accounts = cliAccountManager.getSettings(provider).accounts;
    for (const acc of accounts) {
      if (acc.id === HOST_DEFAULT_ACCOUNT_ID) continue;
      const hasProxy = Boolean(acc.proxyUrl && acc.proxyUrl.trim());
      profiles.push({
        profileId: `${provider}:${acc.id}`,
        provider,
        accountId: acc.id,
        label: acc.label || acc.id,
        proxyConfigured: hasProxy,
        proxyDisplay: hasProxy ? maskCliAccountProxyUrl(acc.proxyUrl || "") : undefined,
      });
    }
  }
  return profiles;
}

export async function callBrowserTool(
  toolName: string,
  args: Record<string, unknown>,
  deps: BrowserMcpDeps,
  meta: BrowserMcpCallMeta = {},
): Promise<{ ok: boolean; data?: unknown; error?: string; statusCode?: number }> {
  if (!verifyBrowserMcpAuth(meta.bearerToken)) {
    return { ok: false, error: "Unauthorized: invalid or missing Bearer token for Browser MCP", statusCode: 401 };
  }

  if (mcpSecurityState.readOnly && !READ_ONLY_MCP_TOOLS.has(toolName)) {
    return {
      ok: false,
      error: `Browser MCP is currently in Read-Only Safety Mode; mutating tool "${toolName}" is blocked.`,
      statusCode: 403,
    };
  }

  const profileId = typeof args.profileId === "string" ? args.profileId.trim() : "";
  let targetTabId = typeof args.tabId === "string" ? args.tabId.trim() : "";
  if (!targetTabId && profileId) {
    targetTabId = deps.builtinBrowserHub.findTabByProfile?.(profileId) || "";
  }

  deps.builtinBrowserHub.recordExternalClientActivity?.({
    clientName: meta.clientName || "external-mcp",
    action: toolName,
    tabId: targetTabId || undefined,
    profileId: profileId || undefined,
  });

  if (toolName === "browser_search_archive") {
    const hits = deps.archiveStore.search(
      String(args.query || ""),
      typeof args.limit === "number" ? args.limit : 10,
    );
    return { ok: true, data: hits };
  }

  if (toolName === "browser_list_profiles") {
    return { ok: true, data: { profiles: listIsolatedProfiles() } };
  }

  if (!deps.builtinBrowserHub.isConnected()) {
    return {
      ok: false,
      error: "Built-in browser bridge is not currently connected. Open Tedcub Built-in Browser pane first.",
      statusCode: 503,
    };
  }

  if (toolName === "browser_list_tabs") {
    const res = await deps.builtinBrowserHub.sendCommand("listTabs", {}, 15_000);
    return res;
  }

  if (toolName === "browser_open_url") {
    const url = String(args.url || "").trim();
    const res = await deps.builtinBrowserHub.sendCommand(
      "ensureTab",
      {
        url,
        createNew: true,
        background: args.background !== false,
        incognito: Boolean(args.incognito),
        agentWorkspace: true,
        profileId: profileId || undefined,
      },
      25_000,
    );
    if (res.ok && res.data && typeof res.data === "object") {
      const openedId = (res.data as { tabId?: string }).tabId;
      if (openedId && profileId) {
        deps.builtinBrowserHub.bindTabProfile(openedId, profileId);
      }
    }
    return res;
  }

  if (toolName === "browser_navigate") {
    return deps.builtinBrowserHub.sendCommand(
      "navigate",
      { tabId: targetTabId || undefined, url: String(args.url || "").trim() },
      25_000,
    );
  }

  if (toolName === "browser_close_tab") {
    return deps.builtinBrowserHub.sendCommand("closeTab", { tabId: targetTabId }, 15_000);
  }

  if (toolName === "browser_a11y_snapshot") {
    const res = await deps.builtinBrowserHub.sendCommand(
      "getA11yTree",
      { tabId: targetTabId || undefined, maxNodes: typeof args.maxNodes === "number" ? args.maxNodes : 200 },
      25_000,
    );
    return res;
  }

  if (toolName === "browser_upload_file") {
    const files = Array.isArray(args.files)
      ? args.files.filter((x): x is string => typeof x === "string" && Boolean(x.trim()))
      : [];
    if (files.length === 0) {
      return { ok: false, error: "Missing files array for browser_upload_file", statusCode: 400 };
    }
    return deps.builtinBrowserHub.sendCommand(
      "setFileInputFiles",
      {
        tabId: targetTabId || undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        files,
      },
      25_000,
    );
  }

  if (toolName === "browser_screenshot") {
    return deps.builtinBrowserHub.sendCommand(
      "captureScreenshot",
      { tabId: targetTabId || undefined },
      25_000,
    );
  }

  if (toolName === "browser_full_screenshot") {
    return deps.builtinBrowserHub.sendCommand(
      "captureFullScreenshot",
      {
        tabId: targetTabId || undefined,
        format: args.format === "jpeg" ? "jpeg" : "png",
      },
      30_000,
    );
  }

  if (toolName === "browser_pdf_export") {
    return deps.builtinBrowserHub.sendCommand(
      "printToPdf",
      {
        tabId: targetTabId || undefined,
        filePath: typeof args.filePath === "string" ? args.filePath : undefined,
      },
      30_000,
    );
  }

  if (toolName === "browser_network_har") {
    return deps.builtinBrowserHub.sendCommand(
      "networkCapture",
      {
        tabId: targetTabId || undefined,
        action: typeof args.action === "string" ? args.action : "list",
      },
      20_000,
    );
  }

  // DOM interaction & extraction tools via BuiltinBrowserHub.executeTool
  const hubToolMap: Record<string, string> = {
    browser_extract_content: "extract_content",
    browser_click: "click",
    browser_type: "type",
    browser_hover: "hover",
    browser_press_key: "press_key",
    browser_wait_for: "wait",
    browser_multi_tab_extract: "extract_content",
  };
  const mappedAction = hubToolMap[toolName];
  if (!mappedAction) {
    return { ok: false, error: `Unknown tool: ${toolName}`, statusCode: 404 };
  }

  const toolResult = await deps.builtinBrowserHub.executeTool(
    {
      action: mappedAction,
      tabId: targetTabId || undefined,
      selector: typeof args.selector === "string" ? args.selector : undefined,
      text: typeof args.text === "string" ? args.text : undefined,
      key: typeof args.key === "string" ? args.key : undefined,
      timeoutMs: typeof args.timeoutMs === "number" ? args.timeoutMs : undefined,
      maxChars: typeof args.maxChars === "number" ? args.maxChars : undefined,
    },
    { roomId: `mcp:${meta.clientName || "external"}`, roomName: meta.clientName || "External MCP" },
  );

  return {
    ok: Boolean(toolResult.ok),
    data: toolResult.text,
    error: toolResult.ok ? undefined : toolResult.text,
  };
}

export async function handleBrowserMcpRpc(
  req: JsonRpcRequest,
  deps: BrowserMcpDeps,
  meta: BrowserMcpCallMeta = {},
): Promise<Record<string, unknown>> {
  const id = req.id ?? null;
  const method = String(req.method || "");
  const params = (req.params && typeof req.params === "object" ? req.params : {}) as Record<string, unknown>;

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "tedcub-builtin-browser-mcp", version: "2.0.0" },
        capabilities: { tools: {} },
      },
    };
  }

  if (method === "notifications/initialized" || method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: BROWSER_MCP_TOOLS },
    };
  }

  if (method === "tools/call") {
    const toolName = String(params.name || "");
    const args = (params.arguments && typeof params.arguments === "object"
      ? params.arguments
      : {}) as Record<string, unknown>;

    try {
      const res = await callBrowserTool(toolName, args, deps, meta);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: !res.ok,
          content: [
            {
              type: "text",
              text:
                typeof res.data === "string"
                  ? res.data
                  : JSON.stringify(res.ok ? res.data ?? { ok: true } : { ok: false, error: res.error }, null, 2),
            },
          ],
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}
