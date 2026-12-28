import type { BuiltinBrowserHub } from "./builtin-browser-hub.js";
import type { BrowserArchiveStore } from "./browser-archive-store.js";

export interface BrowserMcpDeps {
  builtinBrowserHub: BuiltinBrowserHub;
  archiveStore: BrowserArchiveStore;
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export const BROWSER_MCP_TOOLS = [
  {
    name: "browser_list_tabs",
    description: "List all open tabs in the Tedcub Built-in Browser with their id, title, url, and active state.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "browser_open_url",
    description: "Open a URL in the Tedcub Built-in Browser (new tab or current tab).",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "HTTP(S) URL to open" },
        background: { type: "boolean", description: "Open in background tab without stealing focus" },
      },
      required: ["url"],
    },
  },
  {
    name: "browser_extract_content",
    description: "Extract readable Markdown/text content from the active or specified browser tab.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: { type: "string", description: "Optional tab ID (defaults to active tab)" },
        maxChars: { type: "number", description: "Maximum characters to return (default 12000)" },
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
      },
      required: ["text"],
    },
  },
  {
    name: "browser_screenshot",
    description: "Capture a screenshot of the active or specified built-in browser tab.",
    inputSchema: {
      type: "object",
      properties: { tabId: { type: "string" } },
    },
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

export async function handleBrowserMcpRpc(
  req: JsonRpcRequest,
  deps: BrowserMcpDeps,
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
        serverInfo: { name: "tedcub-builtin-browser-mcp", version: "1.3.0" },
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
      if (toolName === "browser_search_archive") {
        const hits = deps.archiveStore.search(
          String(args.query || ""),
          typeof args.limit === "number" ? args.limit : 10,
        );
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(hits, null, 2) }],
          },
        };
      }

      const hubMethodMap: Record<string, string> = {
        browser_list_tabs: "list_tabs",
        browser_open_url: "open_url",
        browser_extract_content: "extract_content",
        browser_click: "click",
        browser_type: "type",
        browser_screenshot: "screenshot",
        browser_multi_tab_extract: "multi_tab_extract",
      };
      const hubMethod = hubMethodMap[toolName];
      if (!hubMethod) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        };
      }

      if (!deps.builtinBrowserHub.isConnected()) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: "Built-in browser bridge is not currently connected. Open Tedcub Built-in Browser pane first.",
              },
            ],
          },
        };
      }

      const res = await deps.builtinBrowserHub.sendCommand(
        hubMethod as Parameters<BuiltinBrowserHub["sendCommand"]>[0],
        args,
        25_000,
      );
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: !res.ok,
          content: [
            {
              type: "text",
              text: JSON.stringify(res.ok ? res.data ?? { ok: true } : { ok: false, error: res.error }, null, 2),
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
