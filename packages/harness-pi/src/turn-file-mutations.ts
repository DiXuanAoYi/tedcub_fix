/**
 * P6-C: per-turn file mutation collector (pre-image records + external CLI fallback scan).
 *
 * Extracted from ChatSopEngine.sendMessage. Pure state: the kernel side-effect is injected as a
 * callback so the collector can be unit-tested without a kernel instance.
 */
import path from "node:path";
import {
  isMutatingToolName,
  type FileMutationRecord,
  type FileMutationSource,
} from "@chat-sop/sop-kernel";

export interface RawCliToolCall {
  toolName: string;
  paths?: string[];
}

export interface CollectTurnFileMutationsInput {
  cliSource?: FileMutationSource;
  rawToolCalls?: RawCliToolCall[];
  /** Wraps kernel.createTouchedFileRecord for absolute paths the CLI touched without a pre-image. */
  createTouched?: (
    absPath: string,
    source: FileMutationSource,
    toolName: string,
  ) => FileMutationRecord | null | undefined;
}

export class TurnFileMutationCollector {
  private readonly mutations: FileMutationRecord[] = [];
  private readonly captured = new Set<string>();

  hasCaptured(absPath: string): boolean {
    return this.captured.has(path.resolve(absPath));
  }

  record(rec: FileMutationRecord | null | undefined): void {
    if (!rec?.path) return;
    const abs = path.resolve(rec.path);
    if (this.captured.has(abs)) return;
    this.captured.add(abs);
    this.mutations.push({ ...rec, path: abs });
  }

  collect(input: CollectTurnFileMutationsInput = {}): FileMutationRecord[] {
    const { cliSource, rawToolCalls, createTouched } = input;
    const merged = [...this.mutations];
    const seen = new Set(this.captured);
    if (Array.isArray(rawToolCalls) && cliSource && createTouched) {
      for (const tc of rawToolCalls) {
        if (!isMutatingToolName(tc.toolName)) continue;
        for (const p of tc.paths || []) {
          if (!p || !path.isAbsolute(p)) continue;
          const abs = path.resolve(p);
          if (seen.has(abs)) continue;
          const touched = createTouched(abs, cliSource, tc.toolName);
          if (touched) {
            seen.add(abs);
            merged.push(touched);
          }
        }
      }
    }
    return merged;
  }
}
