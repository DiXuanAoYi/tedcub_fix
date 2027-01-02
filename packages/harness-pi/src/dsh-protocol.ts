import {
  DEEPSEEK_HARNESS_PRESET_MODELS,
  mapEffortForDeepSeekHarness,
} from "@chat-sop/provider-plugins";

export const DEEPSEEK_HARNESS_DEFAULT_MODEL =
  DEEPSEEK_HARNESS_PRESET_MODELS[0] || "deepseek-account/deepseek-flash";

export const DEEPSEEK_HARNESS_DEFAULT_PERMISSION_MODE = "workspace-write";

export interface DshAuthPolicyLike {
  preset?: string;
  sandboxMode?: string;
}

/**
 * Resolve DSH's `DSH_PERMISSION_MODE`.
 * - Respects explicit account or process env overrides first.
 * - When the room is authorized for `full-auto` or `danger-full-access`, maps to
 *   `danger-full-access` so `apply_patch` and shell commands targeting paths outside
 *   the session cwd (e.g. `%APPDATA%\Tedcub\data\plugins\blender-studio\jobs`) are not
 *   rejected by DSH's `workspace-write` sandbox or forced into `sandbox_permissions` escalation.
 * - When explicitly `read-only`, maps to `read-only`.
 * - Otherwise defaults to `workspace-write` (still routed through Tedcub's ACP approval gate).
 */
export function resolveDshPermissionMode(
  accountEnv?: Record<string, string | undefined>,
  processEnv: Record<string, string | undefined> = process.env,
  authPolicy?: DshAuthPolicyLike,
): string {
  const fromAccount = accountEnv?.DSH_PERMISSION_MODE?.trim();
  if (fromAccount) return fromAccount;
  const fromProcess = processEnv?.DSH_PERMISSION_MODE?.trim();
  if (fromProcess) return fromProcess;
  if (authPolicy?.preset === "full-auto" || authPolicy?.sandboxMode === "danger-full-access") {
    return "danger-full-access";
  }
  if (authPolicy?.sandboxMode === "read-only") {
    return "read-only";
  }
  return DEEPSEEK_HARNESS_DEFAULT_PERMISSION_MODE;
}

/**
 * DSH's official ACP `model` config option uses an opaque JSON tuple
 * `["<provider>", "<model>"]`. Tedcub's UI uses a readable `provider/model` id.
 */
export function toDshModelConfigValue(model: string): string | null {
  const raw = (model || "").trim();
  if (!raw) return null;
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        typeof parsed[0] === "string" &&
        typeof parsed[1] === "string" &&
        parsed[0].trim() &&
        parsed[1].trim()
      ) {
        return JSON.stringify([parsed[0], parsed[1]]);
      }
    } catch {
      // fall through to provider/model parsing
    }
    return null;
  }
  const slash = raw.indexOf("/");
  if (slash <= 0 || slash === raw.length - 1) return null;
  const provider = raw.slice(0, slash).trim();
  const modelId = raw.slice(slash + 1).trim();
  if (!provider || !modelId) return null;
  return JSON.stringify([provider, modelId]);
}

/**
 * DSH advertises reasoning choices `off`, `low`, `high`, `max`. Map Tedcub's
 * wider reasoning vocabulary onto the nearest offered level.
 */
export function mapDshReasoningEffort(effort?: string): string | undefined {
  return mapEffortForDeepSeekHarness(effort);
}
