import { runAgyAcpTurn } from "./agy-acp-client.js";
import { DEEPSEEK_HARNESS_DEFAULT_MODEL } from "./dsh-protocol.js";
import { resolveExternalCliBinary } from "./external-cli.js";
import type { AgyCliRunOptions, AgyCliRunResult } from "./gemini-cli.js";

export * from "./dsh-protocol.js";

function failedResult(error: string, opts: AgyCliRunOptions, resumed: boolean): AgyCliRunResult {
  return {
    ok: false,
    text: "",
    sessionId: opts.existingSessionId || "",
    resumed,
    ttftMs: null,
    durationMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    steps: [],
    error,
  };
}

/**
 * Runs one turn through the official DeepSeek Harness ACP stdio server
 * (`dsh --profile acp`). DSH uses the same Agent Client Protocol v1 chunk,
 * tool and permission updates as the existing ACP bridge, so the transport is
 * shared while DSH-specific launch/model/permission details are handled there.
 */
export async function runDeepSeekHarnessTurn(opts: AgyCliRunOptions): Promise<AgyCliRunResult> {
  const resumed = Boolean(opts.existingSessionId);
  const bin = resolveExternalCliBinary("deepseek-harness");
  if (!bin) {
    return failedResult(
      "未检测到 DeepSeek Harness CLI（dsh）。请确认已安装 DeepSeek Harness Desktop，或设置 DSH_CLI_BIN。",
      opts,
      resumed,
    );
  }
  const outcome = await runAgyAcpTurn(bin, {
    ...opts,
    model: opts.model?.trim() || DEEPSEEK_HARNESS_DEFAULT_MODEL,
    acpFlavor: "deepseek-harness",
  });
  return outcome.result;
}
