import fs from "node:fs";
import path from "node:path";

let tmpSeq = 0;

/**
 * Atomically writes JSON to `filePath` via a unique temp file + `renameSync`.
 */
export function writeJsonAtomic(
  filePath: string,
  data: unknown,
  options?: { mode?: number; trailingNewline?: boolean },
): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  tmpSeq = (tmpSeq + 1) & 0x7fffffff;
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${tmpSeq}.tmp`;
  const text = `${JSON.stringify(data, null, 2)}${options?.trailingNewline ? "\n" : ""}`;
  fs.writeFileSync(tmpPath, text, {
    encoding: "utf8",
    ...(options?.mode !== undefined ? { mode: options.mode } : {}),
  });
  fs.renameSync(tmpPath, filePath);
}

/**
 * Reads and parses a JSON file safely (stripping UTF-8 BOM), returning `fallback` on
 * missing or malformed files.
 */
export function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class JsonFileStore<T> {
  constructor(
    readonly filePath: string,
    private readonly mode?: number,
  ) {}

  read(fallback: T): T {
    return readJsonSafe(this.filePath, fallback);
  }

  write(data: T): void {
    writeJsonAtomic(this.filePath, data, this.mode !== undefined ? { mode: this.mode } : undefined);
  }
}
