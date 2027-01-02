import type { SopKernel } from "@chat-sop/sop-kernel";
import { tedcubGoalHostTool } from "./goal-plugin.js";
import {
  getCodeDiagnostics,
  getCodeOutline,
  getCodeReferences,
  getCodeSymbolCard,
} from "./code-graph.js";

/**
 * Tedcub Host Tool Registry — single source of truth for tools whose capability lives in the
 * Tedcub HOST (server/runtime), not in any particular model.
 *
 * Why: Tedcub is a black box that can drive any brain (external agents like agy/claude/codex via
 * the local MCP bridge, or model APIs via the in-process pi runtime). Host capabilities used to be
 * hand-written twice (mcp-bridge.ts + tools.ts) and new ones silently landed on only one channel
 * (e.g. `tedcub_restart_core` existed for agy but not for direct model APIs). Every host tool is now
 * declared ONCE here; both adapters enumerate this list automatically.
 *
 * Contract: a spec only describes + executes. Channel adapters own transport (JSON-RPC vs AgentTool).
 */

export interface BuiltinBrowserHost {
  /** Whether a desktop WebView renderer bridge is currently connected (or ready). */
  isAvailable(): boolean;
  /** Execute a controlled built-in browser action and return formatted result text. */
  execute(args: Record<string, unknown>, roomId?: string): Promise<{ ok: boolean; text: string }>;
}

export interface WebSearchHost {
  /** Whether an external web search provider is configured & enabled. */
  isAvailable(): boolean;
  /** Execute a structured web search via the configured provider. */
  search(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }>;
}

export interface BlenderStudioHost {
  /** Whether Blender AI Studio is enabled and a Blender binary is detected. */
  isAvailable(): boolean;
  /** Execute a headless or live-bridge Blender studio action. */
  execute(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }>;
}

export interface VisualReviewHost {
  /** Always available when the server annotation store is mounted. */
  isAvailable(): boolean;
  /** Inspect or update persisted visual/code review annotations. */
  execute(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }>;
}

export interface EvolutionHost {
  /** Always available when the server EvolutionStore is mounted. */
  isAvailable(): boolean;
  /** Query, record, resolve, verify, or run DreamEngine on the Self-Evolution Toolbox. */
  execute(args: Record<string, unknown>, roomId?: string): Promise<{ ok: boolean; text: string }>;
  /** Live turn/tool telemetry hook feeding FrustrationCircuitBreaker & EvolutionStore. */
  onToolOutcome?(params: {
    roomId: string;
    toolName: string;
    ok: boolean;
    errorSignature?: string;
  }): void;
  /** Live user message hook feeding FrustrationCircuitBreaker correction detection. */
  onUserMessage?(params: { roomId: string; text: string }): void;
}

export interface RuntimeHost {
  /** Pre-build the core bundle (refuse on errors) and restart once every room is idle. */
  requestRestartWhenIdle?(requestedByRoomId?: string): Promise<{ ok: boolean; text: string }>;
  /** Built-in native browser (WebView2 / WKWebView) bidirectional Agent bridge. */
  builtinBrowser?: BuiltinBrowserHost | null;
  /** Unified external web search fallback (xAI Grok Search / Tavily / Exa / SearXNG). */
  webSearch?: WebSearchHost | null;
  /** Built-in Blender AI Studio (headless bpy + optional live viewport bridge + 3D API slots). */
  blenderStudio?: BlenderStudioHost | null;
  /** Closed-loop visual/code annotation review store (get/list/mark_pending_review/resolve). */
  visualReview?: VisualReviewHost | null;
  /** Unified Full-Stack Self-Evolution Toolbox (proposals, verify, DreamEngine, Frustration hook). */
  evolution?: EvolutionHost | null;
}

export interface HostToolContext {
  kernel: SopKernel;
  roomId?: string;
  personaId?: string;
  runtimeHost?: RuntimeHost | null;
}

export interface HostToolResult {
  ok: boolean;
  text: string;
}

export interface HostToolSpec {
  name: string;
  /** Short Chinese label for timelines / capability panels. */
  label: string;
  description: string;
  /** Plain JSON Schema (shared verbatim by MCP `inputSchema` and pi `Type.Unsafe`). */
  inputSchema: Record<string, unknown>;
  /** Lowest pi tool profile that should carry this tool ("chat" < "work" < "full"). */
  minProfile: "chat" | "work" | "full";
  /** Hidden (zero tokens) when false. */
  isAvailable(ctx: HostToolContext): boolean;
  /** Message returned when a caller invokes the tool while unavailable. */
  unavailableText: string;
  execute(ctx: HostToolContext, args: Record<string, unknown>): Promise<HostToolResult>;
}

const restartCoreTool: HostToolSpec = {
  name: "tedcub_restart_core",
  label: "安全重启内核（自我迭代）",
  description:
    "Apply edits to Tedcub's own backend source safely (self-iteration). Pre-builds the server bundle first and REFUSES (returning the build error) if it fails, so the app can never be bricked; otherwise queues a core restart that happens automatically only after every room is idle (~5s after your turn ends). Call it as the LAST step after typecheck/tests pass, then give your final summary and end the turn. Never kill or relaunch Tedcub yourself.",
  inputSchema: {
    type: "object",
    properties: {
      reason: { type: "string", description: "One-line reason, e.g. which fix needs to go live" },
    },
  },
  minProfile: "work",
  isAvailable: (ctx) => Boolean(ctx.runtimeHost?.requestRestartWhenIdle),
  unavailableText:
    "当前核心不是由 Tedcub 桌面壳托管启动（例如 npm run dev），无法自动重启；请告知老板手动重启服务。",
  execute: async (ctx) => ctx.runtimeHost!.requestRestartWhenIdle!(ctx.roomId),
};

const builtinBrowserTool: HostToolSpec = {
  name: "tedcub_builtin_browser",
  label: "内置浏览器操控",
  description:
    "Control Tedcub's built-in native browser (isolated WebView2/WKWebView profile with persistent cookies for X/Twitter, GitHub, etc. — zero external Chrome extension required). Actions: status, tabs, open, navigate, close_tab, sleep_tab (light/deep to free memory), wake_tab, back, forward, reload, find_in_page, search_x, extract_content (returns Markdown + [ref=N] interactive elements incl. same-origin iframe/Shadow DOM), eval_js, click (ref/selector/x,y; in semi-auto co-driving mode high-impact buttons downgrade to draft highlight), type (ref/selector, text, submit; in semi-auto mode submit downgrades to draft-only fill), prepare_draft (fill draft text or highlight target element with custom badge & hand off to human for final confirmation), hover (ref/selector/x,y), select_option (ref/selector, value/text/index), press_key (key e.g. Enter/Escape/Tab/ArrowDown/Control+a, optional ref/selector), upload_file (ref/selector, filePath or filePaths absolute local paths, max 10MB), scroll (direction/amount/expandMore), wait (ms/selector/text), screenshot (saves PNG and returns path for read_file), get_logs (console errors/warnings + failed HTTP >=400 network requests), cookies_status (cookie counts per domain, never exposes raw values), request_handoff (pause tab & alert user to complete login/captcha/2FA/payment/draft before clicking Resume). Interactions briefly highlight the target element in the page.",
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [
          "status",
          "tabs",
          "open",
          "navigate",
          "close_tab",
          "sleep_tab",
          "wake_tab",
          "back",
          "forward",
          "reload",
          "find_in_page",
          "search_x",
          "extract_content",
          "eval_js",
          "click",
          "type",
          "prepare_draft",
          "hover",
          "select_option",
          "press_key",
          "upload_file",
          "scroll",
          "wait",
          "screenshot",
          "get_logs",
          "cookies_status",
          "request_handoff",
        ],
        description: "Built-in browser action to perform",
      },
      tabId: { type: "string", description: "Optional target tab ID (defaults to active tab)" },
      url: { type: "string", description: "Target URL for open/navigate" },
      incognito: { type: "boolean", description: "Use incognito isolated profile when opening a tab" },
      background: { type: "boolean", description: "Open tab without stealing focus" },
      level: {
        type: "string",
        enum: ["light", "deep"],
        description: "Sleep level for sleep_tab (light suspends renderer, deep closes controller to free max memory)",
      },
      forward: { type: "boolean", description: "Search direction for find_in_page (default true)" },
      query: { type: "string", description: "Search query for search_x or find_in_page" },
      mode: {
        type: "string",
        enum: ["live", "top"],
        description: "X search sort mode for search_x (default live)",
      },
      maxItems: { type: "number", description: "Max tweets/items to return for search_x (default 15, max 40)" },
      maxChars: { type: "number", description: "Max Markdown characters for extract_content (default 12000, max 40000)" },
      maxRefs: { type: "number", description: "Max interactive element refs for extract_content (default 120, max 200)" },
      script: { type: "string", description: "JavaScript expression/IIFE to execute for eval_js" },
      ref: { type: "number", description: "Interactive element ref number from extract_content for click/type/hover/select_option/press_key/upload_file" },
      selector: { type: "string", description: "CSS selector for click/type/hover/select_option/press_key/upload_file/wait" },
      text: { type: "string", description: "Text to type (for type), option label/value (for select_option), or text to wait for (for wait)" },
      value: { type: "string", description: "Option value or visible label for select_option" },
      index: { type: "number", description: "Zero-based option index for select_option" },
      key: { type: "string", description: "Key spec for press_key (e.g. Enter, Escape, Tab, ArrowDown, Control+a, Shift+Tab)" },
      filePath: { type: "string", description: "Absolute local file path for upload_file" },
      filePaths: {
        type: "array",
        items: { type: "string" },
        description: "Multiple absolute local file paths for upload_file",
      },
      x: { type: "number", description: "Viewport X coordinate for click/hover" },
      y: { type: "number", description: "Viewport Y coordinate for click/hover" },
      submit: { type: "boolean", description: "Press Enter / submit form after typing" },
      draftOnly: {
        type: "boolean",
        description: "Force draft-only semi-auto behavior (fill/highlight without submitting or clicking high-impact targets)",
      },
      badge: {
        type: "string",
        description: "Optional highlight badge label for prepare_draft (max 60 chars)",
      },
      direction: { type: "string", enum: ["down", "up", "top", "bottom"], description: "Scroll direction" },
      amount: { type: "number", description: "Scroll pixel delta (default 800)" },
      scrollRounds: { type: "number", description: "How many scroll+load rounds to run for search_x (default 2, max 6)" },
      expandMore: { type: "boolean", description: "Auto-click 'Show more' / '显示更多' buttons" },
      ms: { type: "number", description: "Wait duration in milliseconds (default 1000, max 15000)" },
      clear: { type: "boolean", description: "Clear buffered console/network logs after get_logs" },
      domain: { type: "string", description: "Optional domain filter for cookies_status (e.g. x.com)" },
      reason: {
        type: "string",
        enum: ["login", "captcha", "2fa", "payment", "draft", "manual", "custom"],
        description: "Reason for request_handoff when asking the user to intervene",
      },
      message: {
        type: "string",
        description: "Short user-facing instruction shown on the handoff banner",
      },
      wait: {
        type: "boolean",
        description: "If true, request_handoff blocks until the user clicks Resume or Take Over",
      },
      timeoutMs: {
        type: "number",
        description: "Optional wait timeout in ms for request_handoff (default 120000, max 300000)",
      },
    },
    required: ["action"],
  },
  minProfile: "chat",
  isAvailable: (ctx) => Boolean(ctx.runtimeHost?.builtinBrowser?.isAvailable()),
  unavailableText:
    "内置原生浏览器当前未连接（请确认在 Tedcub 桌面端运行且界面已打开）。如需操控外部 Chrome，请改用 tedcub_browser_control。",
  execute: async (ctx, args) => ctx.runtimeHost!.builtinBrowser!.execute(args, ctx.roomId),
};

const webSearchTool: HostToolSpec = {
  name: "tedcub_web_search",
  label: "增强联网检索",
  description:
    "Unified external web search fallback powered by the user's configured provider (xAI Grok Search, Tavily, Exa, or SearXNG). Reliable for complex OR/site: queries and X/Twitter posts without empty-summary failures. Returns structured Markdown results with titles, URLs, and snippets.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Search query (supports keywords, site:, quotes, OR)" },
      maxResults: { type: "number", description: "Max results to return (1-10, default 6)" },
      topic: {
        type: "string",
        enum: ["general", "news", "x"],
        description: "Search focus (use 'x' to prioritize X/Twitter posts & articles when supported)",
      },
      includeDomains: {
        type: "array",
        items: { type: "string" },
        description: "Optional whitelist of domains (e.g. ['x.com', 'github.com'])",
      },
      excludeDomains: {
        type: "array",
        items: { type: "string" },
        description: "Optional blacklist of domains",
      },
    },
    required: ["query"],
  },
  minProfile: "chat",
  isAvailable: (ctx) => Boolean(ctx.runtimeHost?.webSearch?.isAvailable()),
  unavailableText:
    "尚未配置增强联网检索源。请在「设置 → 通用 → 增强联网检索」填写 xAI / Tavily / Exa / SearXNG 配置后启用。",
  execute: async (ctx, args) => ctx.runtimeHost!.webSearch!.search(args),
};

const blenderStudioTool: HostToolSpec = {
  name: "tedcub_blender",
  label: "Blender AI 建模与渲染",
  description:
    "Full-stack 100X 3D Game Art, Cinema, Rigging, VFX & Robotics Simulation studio powered by local Blender 5.2 LTS. Actions: status, list_presets (6 studio + 7 cinema lighting + 16 AAA procedural PBR presets), run_script (pre-injected Pillars 0-12 helpers: tc_compat_*, tc_guard_*, tc_sculpt_*, tc_loft_sections, tc_sweep_profile, tc_lathe_profile, tc_hardsurface_finish, tc_geo_break_symmetry, tc_make_pbr_material, tc_npr_*, tc_setup_lookdev_stage, tc_env_*, tc_bake_and_export_game_asset, tc_light_*, tc_cine_*, tc_rig_*, tc_groom_*, tc_anim_*, tc_vfx_*, tc_phys_*, tc_sim_*), preset, render_views / import_and_render, gn_template (one-shot parametric GeoNodes: scatter_on_surface / instance_along_curve / array_grid / array_radial / wall_modular / wall_slab / stairs / fence; template=\"list\" returns the catalog; auto-creates host, probes, guards, exports blend+GLB), audit, qa_gate (V4 game-asset QA gate: scores tris/UV/manifold/scale/LOD/collision against platform budgets, pass>=80 with no blockers), turntable, diagnostics, optimize_asset, game_export (QuadriFlow + Smart UV + Cycles Explode/16bit/Metallic-Emit Bake + UE5/Unity/Godot packing + LODs + CoACD collision), render_sequence, vfx_export (VAT EXR / Flipbook), sim_dataset (SDG), sim_export_robotics (URDF/MJCF/UsdPhysics), breakdown_sheet, fetch_polyhaven, fetch_ambientcg, annotation_raycast, list_jobs, live_ping, live_scene_info, live_exec, live_screenshot, live_import, live_sculpt_stroke, live_sculpt_voxel_remesh, generate_3d (TRELLIS.2/Hunyuan3D-2.1/PartPacker/Tripo/Meshy), paint_3d_texture (Hunyuan3D-Paint-2.1).",
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [
          "status",
          "list_presets",
          "run_script",
          "preset",
          "render_views",
          "import_and_render",
          "audit",
          "qa_gate",
          "gn_template",
          "turntable",
          "diagnostics",
          "optimize_asset",
          "game_export",
          "render_sequence",
          "vfx_export",
          "sim_dataset",
          "sim_export_robotics",
          "breakdown_sheet",
          "fetch_polyhaven",
          "fetch_ambientcg",
          "annotation_raycast",
          "list_jobs",
          "live_ping",
          "live_scene_info",
          "live_exec",
          "live_screenshot",
          "live_import",
          "live_sculpt_stroke",
          "live_sculpt_voxel_remesh",
          "generate_3d",
          "paint_3d_texture",
        ],
      },
      template: { type: "string", description: "gn_template: template id (instance_along_curve, scatter_on_surface, array_grid, array_radial, wall_modular, wall_slab, stairs, fence) or \"list\" to get the catalog with all parameters/defaults" },
      hostObject: { type: "string", description: "gn_template: host object name (created if missing: curve/plane/anchor by template)" },
      instanceObjects: { type: "array", items: { type: "string" }, description: "gn_template: source object names to instance (several = random pick; missing ones become placeholder cubes)" },
      params: { type: "object", description: "gn_template: template parameters, see catalog (e.g. {density: 4, min_distance: 0.8})" },
      hostSize: { type: "number", description: "gn_template: size of auto-created surface plane (default 10)" },
      exportGlb: { type: "boolean", description: "gn_template: also export modifier-applied GLB (default true)" },
      platform: { type: "string", enum: ["mobile", "web", "pc", "console"], description: "qa_gate target platform budget (default pc)" },
      role: { type: "string", enum: ["prop", "hero_character", "environment_piece", "weapon", "vehicle"], description: "qa_gate asset role (default prop)" },
      script: { type: "string", description: "Python bpy script for run_script or live_exec" },
      title: { type: "string", description: "Short job title for run_script" },
      preset: {
        type: "string",
        enum: ["product_studio", "mech_part", "arch_room", "turntable_preview"],
      },
      lightingPreset: {
        type: "string",
        enum: ["ecommerce_white", "dark_rim", "apple_soft", "neon_cyber", "arch_daylight", "miniature_warm"],
      },
      passes: {
        type: "array",
        items: { type: "string", enum: ["clay", "wireframe", "ao", "normal"] },
      },
      frames: { type: "number", description: "Turntable frame count (4-36)" },
      targetTris: { type: "number", description: "Target triangle budget for optimize_asset" },
      assetId: { type: "string", description: "Poly Haven asset ID for fetch_polyhaven" },
      query: { type: "string", description: "Search keyword for fetch_polyhaven" },
      resolution: { type: "string", enum: ["1k", "2k", "4k"] },
      u: { type: "number", description: "Normalized horizontal coordinate [0..1] for annotation_raycast" },
      v: { type: "number", description: "Normalized vertical coordinate [0..1] for annotation_raycast" },
      blendPath: { type: "string", description: "Absolute path to an existing .blend file" },
      modelPath: { type: "string", description: "Absolute path to a .glb/.gltf/.fbx/.obj/.stl model" },
      outputPath: { type: "string", description: "Optional output PNG path for live_screenshot" },
      views: {
        type: "array",
        items: { type: "string" },
        description: "Camera view presets, e.g. ['hero','front','side','top']",
      },
      engine: { type: "string", enum: ["CYCLES", "EEVEE"] },
      device: { type: "string", enum: ["AUTO", "OPTIX", "CUDA", "CPU"] },
      samples: { type: "number", description: "Render samples (e.g. 32 preview, 96-160 final)" },
      width: { type: "number", description: "Render width in pixels" },
      height: { type: "number", description: "Render height in pixels" },
      timeoutMs: { type: "number", description: "Timeout in ms (10000-600000)" },
      provider: { type: "string", enum: ["tripo", "hunyuan3d", "meshy", "comfyui", "custom"] },
      workflow: { type: "string", enum: ["hunyuan3d_2_1", "trellis_2"] },
      mode: { type: "string", enum: ["text", "image", "search", "fetch"] },
      prompt: { type: "string", description: "Text prompt for external 3D slot" },
      imagePath: { type: "string", description: "Reference image path for image-to-3D slot" },
    },
    required: ["action"],
  },
  minProfile: "work",
  isAvailable: (ctx) => Boolean(ctx.runtimeHost?.blenderStudio?.isAvailable()),
  unavailableText:
    "Blender AI Studio 未启用或未检测到 Blender 可执行文件。请在「设置 → 插件与扩展 → Blender AI Studio」配置便携版路径并启用。",
  execute: async (ctx, args) => ctx.runtimeHost!.blenderStudio!.execute(args),
};

const visualReviewTool: HostToolSpec = {
  name: "tedcub_visual_review",
  label: "视觉批注闭环评审",
  description:
    "Read and update persisted visual/code review annotations created in Tedcub's right-pane Image, SVG, Diff, Video, or PDF viewers. Actions: list_files (find files with open/pending_review annotations), get_annotations (read coordinates, tags, comments, and stale version status for a file), mark_pending_review (after you edit code or re-render a Blender image, mark addressed pins as pending_review with a reviewNote so the user can verify them in A/B compare), resolve (mark pins resolved), reopen (reopen pins).",
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["list_files", "get_annotations", "mark_pending_review", "resolve", "reopen"],
      },
      path: { type: "string", description: "Absolute file path or /api/uploads/... URL" },
      kind: { type: "string", enum: ["image", "svg", "diff", "video", "pdf"] },
      ids: {
        type: "array",
        items: { type: "string" },
        description: "Optional annotation IDs to update (omit to update all annotations on the file)",
      },
      reviewNote: {
        type: "string",
        description: "Short note explaining what changed for pending_review/resolve",
      },
      onlyUnresolved: { type: "boolean", description: "Filter list_files to unresolved items only" },
    },
    required: ["action"],
  },
  minProfile: "work",
  isAvailable: (ctx) => Boolean(ctx.runtimeHost?.visualReview?.isAvailable()),
  unavailableText: "当前运行时未挂载视觉批注存储。",
  execute: async (ctx, args) => ctx.runtimeHost!.visualReview!.execute(args),
};

const codeOutlineTool: HostToolSpec = {
  name: "code_outline",
  label: "代码符号骨架 (LSP+)",
  description:
    "Return the AST symbol skeleton (classes, interfaces, functions, methods, exported constants + line ranges) of a source file without reading the entire file. Strictly 0-Token local analysis.",
  inputSchema: {
    type: "object",
    properties: {
      file: { type: "string", description: "Absolute or workspace-relative file path" },
    },
    required: ["file"],
  },
  minProfile: "work",
  isAvailable: () => true,
  unavailableText: "语义代码图谱引擎不可用。",
  execute: async (_ctx, args) => {
    const file = String(args.file || "").trim();
    if (!file) return { ok: false, text: "缺少必填参数 file" };
    const res = getCodeOutline(file);
    return { ok: true, text: JSON.stringify(res, null, 2) };
  },
};

const codeDiagnosticsTool: HostToolSpec = {
  name: "code_diagnostics",
  label: "增量语义诊断 (LSP+)",
  description:
    "Run millisecond syntactic & semantic TypeScript diagnostics on specific touched files instead of running full tsc. Strictly 0-Token.",
  inputSchema: {
    type: "object",
    properties: {
      paths: {
        type: "array",
        items: { type: "string" },
        description: "List of file paths to diagnose",
      },
      workspaceRoot: { type: "string", description: "Optional workspace root directory" },
    },
    required: ["paths"],
  },
  minProfile: "work",
  isAvailable: () => true,
  unavailableText: "语义代码图谱引擎不可用。",
  execute: async (_ctx, args) => {
    const paths = Array.isArray(args.paths) ? args.paths.map(String).filter(Boolean) : [];
    if (paths.length === 0) return { ok: false, text: "缺少必填参数 paths" };
    const res = getCodeDiagnostics({
      paths,
      workspaceRoot: typeof args.workspaceRoot === "string" ? args.workspaceRoot : undefined,
    });
    return { ok: true, text: JSON.stringify({ count: res.length, diagnostics: res }, null, 2) };
  },
};

const codeReferencesTool: HostToolSpec = {
  name: "code_references",
  label: "跨文件调用链 (LSP+)",
  description:
    "Find cross-file callers and references for the symbol at a given 1-indexed file line and column. Strictly 0-Token.",
  inputSchema: {
    type: "object",
    properties: {
      file: { type: "string", description: "File path" },
      line: { type: "number", description: "1-indexed line number" },
      column: { type: "number", description: "Optional 1-indexed column number" },
      workspaceRoot: { type: "string", description: "Optional workspace root directory" },
      limit: { type: "number", description: "Max references to return (default 30)" },
    },
    required: ["file", "line"],
  },
  minProfile: "work",
  isAvailable: () => true,
  unavailableText: "语义代码图谱引擎不可用。",
  execute: async (_ctx, args) => {
    const file = String(args.file || "").trim();
    const line = Number(args.line);
    if (!file || !Number.isFinite(line)) return { ok: false, text: "缺少有效参数 file / line" };
    const res = getCodeReferences({
      filePath: file,
      line,
      column: typeof args.column === "number" ? args.column : undefined,
      workspaceRoot: typeof args.workspaceRoot === "string" ? args.workspaceRoot : undefined,
      limit: typeof args.limit === "number" ? args.limit : undefined,
    });
    return { ok: true, text: JSON.stringify({ count: res.length, references: res }, null, 2) };
  },
};

const codeSymbolCardTool: HostToolSpec = {
  name: "code_symbol_card",
  label: "一跳语义名片 (LSP+)",
  description:
    "One-hop compound semantic lookup: returns signature, definition snippet, callers grouped by directory, and file diagnostics in a single tool call (cuts 4-round exploration to 1 round). Strictly 0-Token.",
  inputSchema: {
    type: "object",
    properties: {
      file: { type: "string", description: "File path" },
      symbolOrLine: {
        description: "Symbol name (string) or 1-indexed line number (number)",
      },
      workspaceRoot: { type: "string", description: "Optional workspace root directory" },
      callerLimit: { type: "number", description: "Max callers to include (default 25)" },
    },
    required: ["file", "symbolOrLine"],
  },
  minProfile: "work",
  isAvailable: () => true,
  unavailableText: "语义代码图谱引擎不可用。",
  execute: async (_ctx, args) => {
    const file = String(args.file || "").trim();
    const sym = args.symbolOrLine;
    if (!file || (typeof sym !== "string" && typeof sym !== "number")) {
      return { ok: false, text: "缺少有效参数 file / symbolOrLine" };
    }
    const res = getCodeSymbolCard({
      filePath: file,
      symbolOrLine: sym,
      workspaceRoot: typeof args.workspaceRoot === "string" ? args.workspaceRoot : undefined,
      callerLimit: typeof args.callerLimit === "number" ? args.callerLimit : undefined,
    });
    return { ok: true, text: JSON.stringify(res, null, 2) };
  },
};

const evolutionToolboxTool: HostToolSpec = {
  name: "tedcub_evolution",
  label: "自进化工具箱",
  description:
    "Inspect and update Tedcub's Runtime Self-Evolution Toolbox (unified frontend probes, backend anomalies, Frustration circuit-breaker incidents, and DreamEngine memory conflicts). Actions: status (health score & counts), list (filter by status/category/severity/q), get (by id), record (log a new self-evolution proposal), resolve (mark fixed with resolutionNote), verify (mark regression-verified), reopen (reopen to open), run_dream (run DreamEngine memory consolidation & sync conflicts).",
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["status", "list", "get", "record", "resolve", "verify", "reopen", "run_dream"],
      },
      id: { type: "string", description: "Proposal ID for get/resolve/verify/reopen" },
      status: {
        type: "string",
        enum: ["all", "open", "dispatched", "resolved", "verified", "regressed", "ignored"],
      },
      category: {
        type: "string",
        enum: ["all", "theme", "perf", "error", "ux", "backend", "memory", "agent"],
      },
      severity: { type: "string", enum: ["all", "P0", "P1", "P2"] },
      q: { type: "string", description: "Search keyword for list" },
      limit: { type: "number", description: "Max items to return (default 20)" },
      resolutionNote: { type: "string", description: "Summary of fix applied for resolve/verify" },
      fingerprint: { type: "string", description: "Deduplication fingerprint for record" },
      title: { type: "string", description: "Short title for record" },
      evidence: { type: "string", description: "Diagnostic evidence for record" },
      recommendation: { type: "string", description: "Suggested fix for record" },
    },
    required: ["action"],
  },
  minProfile: "work",
  isAvailable: (ctx) => Boolean(ctx.runtimeHost?.evolution?.isAvailable()),
  unavailableText: "自进化工具箱存储尚未挂载。",
  execute: async (ctx, args) => ctx.runtimeHost!.evolution!.execute(args, ctx.roomId),
};

export const HOST_TOOLS: readonly HostToolSpec[] = [
  restartCoreTool,
  tedcubGoalHostTool,
  builtinBrowserTool,
  webSearchTool,
  blenderStudioTool,
  visualReviewTool,
  evolutionToolboxTool,
  codeSymbolCardTool,
  codeReferencesTool,
  codeDiagnosticsTool,
  codeOutlineTool,
];

const PROFILE_RANK = { chat: 0, work: 1, full: 2 } as const;

export function listHostTools(ctx: HostToolContext, profile: "chat" | "work" | "full" = "full"): HostToolSpec[] {
  return HOST_TOOLS.filter(
    (t) => PROFILE_RANK[t.minProfile] <= PROFILE_RANK[profile] && t.isAvailable(ctx),
  );
}

/** Returns null when `name` is not a host tool (caller falls through to its own tools). */
export async function executeHostTool(
  name: string,
  ctx: HostToolContext,
  args: Record<string, unknown>,
): Promise<HostToolResult | null> {
  const spec = HOST_TOOLS.find((t) => t.name === name);
  if (!spec) return null;
  if (!spec.isAvailable(ctx)) return { ok: false, text: spec.unavailableText };
  try {
    return await spec.execute(ctx, args);
  } catch (err) {
    return { ok: false, text: (err as Error).message || String(err) };
  }
}

