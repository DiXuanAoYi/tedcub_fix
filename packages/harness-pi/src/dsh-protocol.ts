import { DEEPSEEK_HARNESS_PRESET_MODELS } from "@chat-sop/provider-plugins";

export const DEEPSEEK_HARNESS_DEFAULT_MODEL =
  DEEPSEEK_HARNESS_PRESET_MODELS[0] || "deepseek-account/deepseek-flash";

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
  const value = (effort || "").trim().toLowerCase();
  if (!value) return undefined;
  if (value === "off" || value === "low" || value === "high" || value === "max") return value;
  if (value === "medium") return "high";
  if (value === "xhigh") return "max";
  return undefined;
}
